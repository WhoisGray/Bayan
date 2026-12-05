// Isolated Chromium TextTrack test. Requires Node 22.6+, Chrome and ffmpeg with libvpx.
// CHROME can override the macOS default; all media and browser data are temporary.
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { exportTranscript } from '../packages/transcript-utils/index.ts'
import { projectTranscript } from '../packages/transcript-utils/projection.ts'
import { exportProjection } from '../packages/transcript-utils/projection-export.ts'

const temp = await mkdtemp(path.join(tmpdir(), 'bayan-vtt-'))
let server, chrome, socket
try {
  const transcript = { segments: [
    { id: 's1', startMs: 250, endMs: 1250, words: [{ id: 'w1', startMs: 400, endMs: 1100, text: '<b>سلام &amp; hello</b>' }] },
    { id: 's2', startMs: 1750, endMs: 2750, words: [{ id: 'w2', startMs: 1800, endMs: 2600, text: 'فارسی & English <tag>' }] },
  ] }
  const config = { normalization: true, dictionary: false, options: { mode: 'general', digits: 'preserve' }, entries: [], edits: [] }
  const exports = { raw: exportTranscript(transcript, 'vtt') }
  for (const version of ['original', 'normalized', 'edited']) exports[version] = exportProjection(transcript, projectTranscript(transcript, version, config), 'vtt', version)
  // Three seconds of synthetic black video generated in the temporary directory.
  const generated = spawnSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=10:d=3', '-c:v', 'libvpx', '-an', path.join(temp, 'fixture.webm')])
  assert.equal(generated.status, 0, `ffmpeg failed: ${generated.stderr?.toString() || generated.error}`)
  const video = await readFile(path.join(temp, 'fixture.webm'))
  server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname
    if (pathname === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end('<!doctype html><meta charset="utf-8"><video controls src="/fixture.webm"><track kind="subtitles" srclang="en" default></video>') }
    else if (pathname === '/fixture.webm') {
      res.setHeader('Content-Type', 'video/webm'); res.setHeader('Accept-Ranges', 'bytes')
      const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
      if (match) { const start = Number(match[1]), end = match[2] ? Math.min(Number(match[2]), video.length - 1) : video.length - 1; res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${video.length}`, 'Content-Length': end - start + 1 }); res.end(video.subarray(start, end + 1)) }
      else { res.setHeader('Content-Length', video.length); res.end(video) }
    }
    else if (pathname.endsWith('.vtt') && Object.hasOwn(exports, pathname.slice(1, -4))) { res.setHeader('Content-Type', 'text/vtt; charset=utf-8'); res.end(exports[pathname.slice(1, -4)]) }
    else { res.statusCode = 404; res.end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${server.address().port}/`
  chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--user-data-dir=${path.join(temp, 'profile')}`, '--remote-debugging-port=0', '--autoplay-policy=no-user-gesture-required', '--no-first-run', 'about:blank'], { stdio: 'ignore' })
  let spawnError; chrome.on('error', error => { spawnError = error })
  let port
  for (let i = 0; i < 100; i++) { if (spawnError) throw spawnError; try { port = Number((await readFile(path.join(temp, 'profile/DevToolsActivePort'), 'utf8')).split('\n')[0]); break } catch { await new Promise(r => setTimeout(r, 100)) } }
  assert.ok(port, 'Chrome CDP port unavailable')
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json()
  socket = new WebSocket(target.webSocketDebuggerUrl); await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let id = 0; const pending = new Map()
  socket.onmessage = ({ data }) => { const m = JSON.parse(data), p = pending.get(m.id); if (p) { pending.delete(m.id); m.error ? p.reject(Error(JSON.stringify(m.error))) : p.resolve(m.result) } }
  const evaluate = expression => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve: result => result.exceptionDetails ? reject(Error(JSON.stringify(result.exceptionDetails))) : resolve(result.result.value), reject }); socket.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })) })
  for (let i = 0; i < 100 && !(await evaluate('document.querySelector("video")?.readyState >= 1')); i++) await new Promise(r => setTimeout(r, 100))
  assert.equal(await evaluate('document.querySelector("video")?.readyState >= 1'), true, 'media metadata unavailable')
  for (const name of Object.keys(exports)) {
    const result = await evaluate(`(async () => {
      const audio = document.querySelector('video'), element = audio.querySelector('track');
      element.src = '/${name}.vtt'; element.track.mode = 'hidden';
      await Promise.race([new Promise((resolve, reject) => { element.onload = resolve; element.onerror = () => reject(Error('track load failed')); }), new Promise((_, reject) => setTimeout(() => reject(Error('track timeout')), 5000))]);
      const track = element.track; track.mode = 'hidden';
      audio.muted = true; await audio.play();
      const cues = Array.from(track.cues, c => ({start:c.startTime,end:c.endTime,text:c.text,literal:c.getCueAsHTML().textContent,children:c.getCueAsHTML().children.length}));
      const active = [];
      for (const time of [0.1, 0.5, 1.5, 2, 2.9]) {
        audio.currentTime = time;
        await Promise.race([new Promise(resolve => audio.addEventListener('seeked', resolve, {once:true})), new Promise((_, reject) => setTimeout(() => reject(Error('seek timeout')), 5000))]);
        await new Promise(resolve => setTimeout(resolve, 100)); // TextTrack activation follows seeked asynchronously.
        active.push({time:audio.currentTime, mode:track.mode, paused:audio.paused, texts:Array.from(track.activeCues, c => c.getCueAsHTML().textContent)});
      }
      return {cues,active,duration:audio.duration};
    })()`)
    assert.equal(result.duration, 3)
    assert.deepEqual(result.cues.map(({ start, end }) => [start, end]), [[0.25, 1.25], [1.75, 2.75]], name)
    assert.deepEqual(result.cues.map(c => c.literal), ['<b>سلام &amp; hello</b>', 'فارسی & English <tag>'], name)
    assert.deepEqual(result.cues.map(c => c.children), [0, 0], name + ' must contain no interpreted markup')
    assert.deepEqual(result.active.map(sample => sample.texts), [[], ['<b>سلام &amp; hello</b>'], [], ['فارسی & English <tag>'], []], name)
    console.log(`${name}: parsed cue timing, literal text and seek activation passed`)
  }
} finally {
  socket?.close()
  if (chrome && chrome.pid) { chrome.kill('SIGTERM'); await new Promise(resolve => { if (chrome.exitCode !== null || chrome.signalCode !== null) resolve(); else chrome.once('exit', resolve) }) }
  if (server) await new Promise(resolve => server.close(resolve))
  await rm(temp, { recursive: true, force: true })
}
