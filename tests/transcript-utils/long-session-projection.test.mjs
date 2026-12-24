import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('a long transcript keeps its projected rows stable across unrelated status and playback updates', async () => {
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const store = await server.ssrLoadModule('/src/store.ts')
    const { default: TranscriptPanel } = await server.ssrLoadModule('/src/components/TranscriptPanel.tsx')
    const { default: EditorView } = await server.ssrLoadModule('/src/views/EditorView.tsx')
    store.committed.value = Array.from({ length: 600 }, (_, i) => ({
      id: `s${i}`, startMs: i * 2000, endMs: i * 2000 + 500,
      words: [{ id: `w${i}`, text: `line${i}`, startMs: i * 2000, endMs: i * 2000 + 500 }],
    }))
    const before = store.liveProjection('original')
    store.status.value = { state: 'processing' }
    store.audio.time = 80
    assert.equal(store.liveProjection('original'), before)
    const transcript = renderToStaticMarkup(createElement(TranscriptPanel, { emptyText: 'empty' }))
    const editor = renderToStaticMarkup(createElement(EditorView))
    assert.match(transcript, /line0/)
    assert.match(transcript, /line599/)
    assert.match(editor, /line0/)
    assert.match(editor, /line599/)
    store.handleEvent({ type: 'partial', open: [{ id: 'partial', text: 'pending', start: 1200, end: 1200.5 }], tail: [] })
    const partial = store.liveProjection('original')
    assert.notEqual(partial, before)
    assert.equal(store.liveProjection('original'), partial)
    store.handleEvent({ type: 'commit', words: [{ id: 'committed', text: 'finished', start: 1200, end: 1200.5 }] })
    assert.notEqual(store.liveProjection('original'), partial)
    assert.match(renderToStaticMarkup(createElement(TranscriptPanel, { emptyText: 'empty' })), /finished/)
  } finally { await server.close() }
})
