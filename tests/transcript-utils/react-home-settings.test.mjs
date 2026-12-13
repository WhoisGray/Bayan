import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('React home and settings render current language, transcript and preferences', async () => {
  const oldStorage = globalThis.localStorage
  const oldDocument = globalThis.document
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { default: Home } = await server.ssrLoadModule('/src/views/HomeReact.tsx')
    const { default: Settings } = await server.ssrLoadModule('/src/views/SettingsReact.tsx')
    const store = await server.ssrLoadModule('/src/store.ts')
    globalThis.document = { documentElement: { style: { setProperty() {} } } }
    store.settings.locale = 'en'
    store.settings.fontSize = 24
    store.committed.value = [{ id: 's', startMs: 0, endMs: 500, words: [{ id: 'w', text: 'hello', startMs: 0, endMs: 500 }] }]
    let html = renderToStaticMarkup(createElement(Home))
    assert.match(html, /hello/)
    assert.match(html, /Transcribe a file/)
    assert.match(html, /data-variant="regular"/)
    html = renderToStaticMarkup(createElement(Settings))
    assert.match(html, /24px/)
    assert.match(html, /Interface language/)
    assert.match(html, /Glass appearance/)
    assert.match(html, /type="range"[^>]*min="14"[^>]*max="32"[^>]*step="1"[^>]*dir="ltr"[^>]*aria-label="Transcript text size"[^>]*value="24"/)
    assert.match(html, />Frosted<.*>Clear</)
    store.settings.locale = 'fa'
    store.settings.fontSize = 32
    store.settings.glassMode = 'clear'
    html = renderToStaticMarkup(createElement(Home))
    assert.match(html, /تبدیل یک فایل/)
    assert.match(html, /data-variant="clear"/)
    html = renderToStaticMarkup(createElement(Settings))
    assert.match(html, /زبان رابط/)
    assert.match(html, /ظاهر شیشه‌ای/)
    assert.match(html, /type="range"[^>]*min="14"[^>]*max="32"[^>]*step="1"[^>]*dir="ltr"[^>]*aria-label="اندازه متن"[^>]*value="32"/)
    assert.match(html, />شفاف<.*>مات</)
    assert.match(html, /role="switch"[^>]*dir="ltr"/)
    await Promise.resolve()
  } finally {
    await server.close()
    if (oldStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = oldStorage
    if (oldDocument === undefined) delete globalThis.document
    else globalThis.document = oldDocument
  }
})
