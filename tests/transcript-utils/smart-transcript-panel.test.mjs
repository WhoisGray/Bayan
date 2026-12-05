import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('a cross-segment phrase keeps its combined playback interval in the transcript', async () => {
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const store = await server.ssrLoadModule('/src/store.ts')
    const { default: SegmentCard } = await server.ssrLoadModule('/src/components/SegmentCard.tsx')
    store.audio.seconds = 3
    store.audio.time = 1.6
    const segment = { id: 's1', startMs: 1000, endMs: 1350, units: [
      { id: 'w1:w2', text: 'GitHub', sourceIds: ['w1', 'w2'], startMs: 1100, endMs: 1700, join: false, edited: false, provenance: 'dictionary', entryId: 'github' },
    ] }
    const html = renderToStaticMarkup(createElement(SegmentCard, { segment, startMs: segment.startMs, endMs: segment.endMs, showTime: true }))
    assert.match(html, /GitHub/)
    assert.match(html, /spoken now/)
    assert.match(html, /seg current/)
    assert.match(html, /dir="ltr"/)
  } finally { await server.close() }
})
