import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('editor retains a display edit across playback updates and exposes original separately', async () => {
  const previousStorage = globalThis.localStorage
  const previousDocument = globalThis.document
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { default: Editor } = await server.ssrLoadModule('/src/views/EditorView.tsx')
    const store = await server.ssrLoadModule('/src/store.ts')
    globalThis.document = { documentElement: { style: { setProperty() {} } } }
    store.committed.value = [{ id: 's1', startMs: 1000, endMs: 2000, words: [{ id: 'w1', text: 'كتاب', startMs: 1000, endMs: 2000 }] }]
    const unit = store.projectionFor('normalized').segments[0].units[0]
    store.setDisplayEdit(unit, 'دفتر')
    store.settings.textVersion = 'edited'
    assert.match(renderToStaticMarkup(createElement(Editor)), /دفتر/)
    store.audio.seconds = 3
    store.audio.time = 1.5
    assert.match(renderToStaticMarkup(createElement(Editor)), /دفتر/)
    store.settings.textVersion = 'original'
    const original = renderToStaticMarkup(createElement(Editor))
    assert.match(original, /كتاب/)
    assert.doesNotMatch(original, /<bdi>دفتر<\/bdi>/)
    store.clearDisplayEdits()
    store.clearTranscript()
    store.replaceDictionary([{ id: 'gh', spoken: 'گیت هاب', replacement: 'GitHub', language: 'mixed', enabled: true, caseSensitive: false }])
    store.handleEvent({ type: 'commit', words: [{ text: 'گیت', start: 1, end: 1.3, join: false }] })
    store.handleEvent({ type: 'partial', open: [{ text: 'هاب', start: 1.35, end: 1.7, join: false }], tail: [] })
    assert.equal(store.liveProjection('normalized').segments[0].units[0].text, 'GitHub')
    assert.equal(store.committed.value[0].words[0].text, 'گیت')
    store.handleEvent({ type: 'partial', open: [{ text: 'دیگر', start: 1.35, end: 1.7, join: false }], tail: [] })
    assert.equal(store.liveProjection('normalized').segments[0].units[0].text, 'گیت')
    store.handleEvent({ type: 'commit', words: [{ text: 'هاب', start: 1.35, end: 1.7, join: false }] })
    assert.equal(store.partial.value.length, 0)
    assert.equal(store.liveProjection('normalized').segments[0].units[0].text, 'GitHub')
    await new Promise(resolve => setImmediate(resolve))
  } finally {
    await server.close()
    if (previousStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previousStorage
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
})
