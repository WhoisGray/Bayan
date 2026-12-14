import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

// Exercises the actual store and PcmPlayer, with native IPC and Web Audio replaced.
test('session replacement and pause discard late PCM success and rejection', async () => {
  const previous = { localStorage: globalThis.localStorage, document: globalThis.document, window: globalThis.window, AudioContext: globalThis.AudioContext, __sttbanPlaybackMock: globalThis.__sttbanPlaybackMock }
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  globalThis.document = { documentElement: { style: { setProperty() {} } } }
  globalThis.window = {}
  const nodes = [], reads = [], channels = []
  class FakeAudioContext {
    currentTime = 0
    destination = {}
    async resume() {}
    createBuffer(_channels, length, rate) { const data = new Float32Array(length); return { duration: length / rate, getChannelData: () => data, data } }
    createBufferSource() {
      const node = { playbackRate: { value: 1 }, connect() {}, disconnect() { this.disconnected = true }, stop() { this.stopped = true }, start() { this.started = true } }
      nodes.push(node); return node
    }
  }
  globalThis.AudioContext = FakeAudioContext
  globalThis.__sttbanPlaybackMock = { invoke: async (name, args) => {
    if (name === 'session_audio') return new Promise((resolve, reject) => reads.push({ start: args.start, resolve, reject }))
    if (args?.channel && name !== 'caption_register') channels.push(args.channel)
    return {}
  } }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true, include: [] }, ssr: { noExternal: ['@tauri-apps/api'] }, plugins: [{
    name: 'playback-test-tauri', enforce: 'pre', resolveId(id) { if (id === '@tauri-apps/api/core') return '\0playback-test-core' },
    load(id) { if (id === '\0playback-test-core') return 'export class Channel { onmessage = () => {} }; export const isTauri = () => true; export const invoke = (...args) => globalThis.__sttbanPlaybackMock.invoke(...args)' }
  }] })
  const tick = () => new Promise(resolve => setImmediate(resolve))
  try {
    const store = await server.ssrLoadModule('/src/store.ts')
    const { subscribe } = await server.ssrLoadModule('/src/react-store.ts')
    subscribe(() => { if (store.question.open) store.answerQuestion(true) })
    await store.start()
    await store.action('transcribe_file')
    const first = channels.at(-1)
    const begin = channel => { channel.onmessage({ type: 'start', payload: { kind: 'file' } }); channel.onmessage({ type: 'audio', payload: { seconds: 5, growing: false, truncated: false, peaks: [] } }) }
    begin(first)
    store.seek(1, true)
    await tick()
    assert.equal(reads[0].start, 16000)
    await store.action('transcribe_file')
    const second = channels.at(-1)
    begin(second)
    assert.equal(store.audio.playing, false)
    store.seek(2, true)
    await tick()
    assert.equal(reads[1].start, 32000)
    reads[1].resolve(new Int16Array([16384, -16384]).buffer)
    await tick()
    assert.equal(nodes.length, 1)
    assert.equal(nodes[0].started, true)
    reads[0].resolve(new Int16Array([32767]).buffer)
    await tick()
    assert.equal(nodes.length, 1, 'old session must not schedule PCM')
    assert.equal(store.audio.playing, true)
    assert.equal(store.audio.time, 2)
    assert.equal(store.notice.value, '')

    store.seek(3, true)
    await tick()
    assert.equal(nodes[0].stopped, true)
    assert.equal(reads[2].start, 48000)
    store.togglePlay()
    reads[2].reject(new Error('late IPC failure'))
    await tick()
    assert.equal(store.audio.playing, false)
    assert.equal(store.audio.time, 3)
    assert.equal(store.notice.value, '')
    assert.equal(nodes.length, 1)
    store.stop()
    store.resetAudio()
  } finally {
    await server.close()
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value }
  }
})
