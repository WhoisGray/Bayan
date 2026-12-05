import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('React transcript and waveform retain timed words and controls', async () => {
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const store = await server.ssrLoadModule('/src/store.ts')
    const { default: TranscriptPanel } = await server.ssrLoadModule('/src/components/TranscriptPanel.tsx')
    store.committed.value = [{ id: 's1', startMs: 1000, endMs: 2000, words: [{ id: 'w1', text: 'سلام', startMs: 1000, endMs: 1500 }, { id: 'w2', text: 'ها', startMs: 1500, endMs: 2000, join: true }] }]
    store.audio.seconds = 2
    store.audio.peaks = [0.1, 0.5, 0.2]
    const html = renderToStaticMarkup(createElement(TranscriptPanel, { emptyText: 'empty' }))
    assert.match(html, /سلام/)
    assert.match(html, /ها/)
    assert.match(html, /dir="rtl"/)
    assert.match(html, /role="slider"/)
    assert.match(html, /aria-valuemax="2"/)
    assert.match(html, /<rect/)
    assert.match(html, /TXT/)
  } finally { await server.close() }
})
