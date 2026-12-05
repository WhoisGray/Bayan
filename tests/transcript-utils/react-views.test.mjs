import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('transcription views render their existing actions and empty states', async () => {
  const prior = globalThis.localStorage
  const oldDocument = globalThis.document
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const live = await server.ssrLoadModule('/src/views/LiveView.tsx')
    const files = await server.ssrLoadModule('/src/views/FilesView.tsx')
    const editor = await server.ssrLoadModule('/src/views/EditorView.tsx')
    assert.match(renderToStaticMarkup(createElement(live.default)), /Start recording/)
    const filesEnglish = renderToStaticMarkup(createElement(files.default))
    assert.match(filesEnglish, /Choose a file/)
    assert.match(filesEnglish, /only the ogg, matroska and ac3 demuxers/)
    assert.match(filesEnglish, /not a complete security boundary/)
    assert.match(filesEnglish, /Some WMA files may not open/)
    assert.doesNotMatch(filesEnglish, /This WMA file could not be processed/)
    assert.doesNotMatch(filesEnglish, />WMA<|>DTS<|>AVI</)
    assert.match(renderToStaticMarkup(createElement(editor.default)), /There is no transcript to edit yet/)
    const store = await server.ssrLoadModule('/src/store.ts')
    globalThis.document = { documentElement: { style: { setProperty() {} } } }
    store.source.value = 'file'
    store.fileName.value = 'sample.WMA'
    store.status.value = { state: 'error', message: 'decode failed' }
    assert.match(renderToStaticMarkup(createElement(files.default)), /This WMA file could not be processed/)
    store.fileName.value = 'sample.wav'
    assert.doesNotMatch(renderToStaticMarkup(createElement(files.default)), /This WMA file could not be processed/)
    store.fileName.value = 'sample.wma'
    store.status.value = { state: 'processing' }
    assert.doesNotMatch(renderToStaticMarkup(createElement(files.default)), /This WMA file could not be processed/)
    store.status.value = { state: 'error' }
    store.source.value = 'live'
    assert.doesNotMatch(renderToStaticMarkup(createElement(files.default)), /This WMA file could not be processed/)
    store.source.value = 'file'
    store.committed.value = [{ id: 's1', startMs: 1000, endMs: 2000, words: [{ id: 'w1', text: 'كتاب', startMs: 1000, endMs: 1400 }, { id: 'w2', text: 'ها', startMs: 1400, endMs: 2000, join: true }] }]
    store.edits.value = { w1: 'دفتر' }
    store.settings.textVersion = 'normalized'
    const normalized = renderToStaticMarkup(createElement(editor.default))
    assert.match(normalized, /کتاب/)
    assert.doesNotMatch(normalized, /دفتر/)
    assert.match(normalized, /00:01/)
    assert.match(normalized, /aria-describedby="editor-search-shortcut editor-search-status"/)
    assert.match(normalized, /id="editor-search-status" role="status" aria-live="polite"/)
    assert.match(normalized, /Next result: Enter; previous result: Shift\+Enter/)
    store.settings.locale = 'fa'
    const filesPersian = renderToStaticMarkup(createElement(files.default))
    assert.match(filesPersian, /فقط demuxerهای ogg، matroska و ac3/)
    assert.match(filesPersian, /مرز امنیتی کامل نیست/)
    assert.match(filesPersian, /ممکن است بعضی فایل‌های WMA باز نشوند/)
    assert.match(filesPersian, /پردازش این فایل WMA ممکن نشد/)
    const persian = renderToStaticMarkup(createElement(editor.default))
    assert.match(persian, /نتیجهٔ بعدی: Enter؛ نتیجهٔ قبلی: Shift\+Enter/)
    assert.match(persian, /aria-describedby="editor-search-shortcut editor-search-status"/)
    store.settings.textVersion = 'edited'
    assert.match(renderToStaticMarkup(createElement(editor.default)), /دفتر/)
    await new Promise(resolve => setImmediate(resolve))
  } finally {
    await server.close()
    if (prior === undefined) delete globalThis.localStorage
    else globalThis.localStorage = prior
    if (oldDocument === undefined) delete globalThis.document
    else globalThis.document = oldDocument
  }
})
