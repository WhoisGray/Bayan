// Run after `npm run build`: node --expose-gc scripts/benchmark-transcript.mjs
// Timings are server-render and store measurements, not browser frame timings.
import { performance } from 'node:perf_hooks'
import { readdir, readFile } from 'node:fs/promises'
import { gzipSync, brotliCompressSync } from 'node:zlib'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

globalThis.localStorage = { getItem: () => null, setItem: () => {} }
const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
const round = n => Math.round(n * 100) / 100
function timed(fn) { const start = performance.now(); const result = fn(); return { ms: round(performance.now() - start), result } }
function heap() { globalThis.gc?.(); return round(process.memoryUsage().heapUsed / 1024 / 1024) }

try {
  const s = await server.ssrLoadModule('/src/store.ts')
  const { default: EditorView } = await server.ssrLoadModule('/src/views/EditorView.tsx')
  const sizes = [1000, 5000, 10000, 20000]
  const results = []
  for (const size of sizes) {
    s.clearTranscript()
    const baseHeap = heap()
    s.committed.value = Array.from({ length: size }, (_, i) => ({ id: `s${i}`, startMs: i * 1000, endMs: i * 1000 + 900, words: [{ id: `w${i}`, text: i % 2 ? 'hello' : 'سلام', startMs: i * 1000, endMs: i * 1000 + 900 }] }))
    s.audio.seconds = size
    const constructedHeap = heap()
    let initialBytes = 0
    const initial = timed(() => { initialBytes = Buffer.byteLength(renderToStaticMarkup(createElement(EditorView))) })
    const renderedHeap = heap()
    const cached = timed(() => { for (let i = 0; i < 1000; i++) void s.transcript.value })
    s.edits.value = { w0: 'edited' }
    const oneEdit = timed(() => { void s.transcript.value })
    s.edits.value = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`w${i}`, 'edited']))
    const tenEdits = timed(() => { void s.transcript.value })
    const rerender = timed(() => { void renderToStaticMarkup(createElement(EditorView)) })
    const afterEditHeap = heap()
    s.clearTranscript()
    const clearedHeap = heap()
    results.push({ segments: size, initialSsrMs: initial.ms, markupBytes: initialBytes, cachedRead1000Ms: cached.ms, oneEditDerivationMs: oneEdit.ms, tenEditDerivationMs: tenEdits.ms, fullSsrAfterEditMs: rerender.ms, heapDeltaConstructedMiB: round(constructedHeap - baseHeap), heapDeltaRenderedMiB: round(renderedHeap - baseHeap), heapDeltaAfterEditMiB: round(afterEditHeap - baseHeap), heapDeltaAfterClearMiB: round(clearedHeap - baseHeap) })
    console.log(JSON.stringify(results.at(-1)))
  }
  const files = (await readdir('dist/assets')).filter(f => f.endsWith('.js')).sort()
  const chunks = await Promise.all(files.map(async file => { const b = await readFile(`dist/assets/${file}`); return { file, raw: b.length, gzip: gzipSync(b).length, brotli: brotliCompressSync(b).length } }))
  console.log(JSON.stringify({ chunks, totals: chunks.reduce((a, c) => ({ raw: a.raw + c.raw, gzip: a.gzip + c.gzip, brotli: a.brotli + c.brotli }), { raw: 0, gzip: 0, brotli: 0 }) }))
} finally { await server.close() }
