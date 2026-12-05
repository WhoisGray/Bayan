import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('recovery controls replace the editable dictionary in English and Persian', async () => {
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { default: Settings } = await server.ssrLoadModule('/src/components/SmartTextSettings.tsx')
    const base = { options: { mode: 'general', digits: 'preserve', normalizationEnabled: true, dictionaryEnabled: true }, entries: [], recovery: { kind: 'unreadable', raw: '{broken', backupAvailable: true }, onOptionsChange() {}, onSave() {}, onDelete() {}, onImport() {}, onExport() {}, onRetry() {}, onRecover() {}, onExportDamaged() {} }
    const en = renderToStaticMarkup(createElement(Settings, { ...base, locale: 'en' }))
    assert.match(en, /Dictionary needs recovery/)
    assert.match(en, /Restore previous version/)
    assert.match(en, /Export damaged data/)
    assert.doesNotMatch(en, /Add entry/)
    const fa = renderToStaticMarkup(createElement(Settings, { ...base, locale: 'fa' }))
    assert.match(fa, /واژه‌نامه به بازیابی نیاز دارد/)
    assert.match(fa, /بازیابی نسخه قبلی/)
  } finally { await server.close() }
})
