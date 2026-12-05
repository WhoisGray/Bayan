import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('Smart Text preferences and dictionary survive a fresh store load', async () => {
  const previousStorage = globalThis.localStorage, previousDocument = globalThis.document
  const values = new Map()
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) }
  const load = () => createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  let server = await load()
  try {
    const first = await server.ssrLoadModule('/src/store.ts')
    globalThis.document = { documentElement: { style: { setProperty() {} } } }
    first.settings.writingMode = 'developer'; first.settings.digits = 'persian'; first.settings.dictionaryEnabled = false
    first.settings.glassMode = 'clear'
    first.replaceDictionary([{ id: 'a', spoken: 'گیت هاب', replacement: 'GitHub', language: 'mixed', enabled: true, caseSensitive: false }])
    await new Promise(resolve => setImmediate(resolve))
    await server.close()
    server = await load()
    const second = await server.ssrLoadModule('/src/store.ts')
    assert.equal(second.settings.writingMode, 'developer')
    assert.equal(second.settings.digits, 'persian')
    assert.equal(second.settings.dictionaryEnabled, false)
    assert.equal(second.settings.glassMode, 'clear')
    assert.equal(second.dictionaryEntries.value[0].replacement, 'GitHub')
  } finally {
    await server.close()
    if (previousStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = previousStorage
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument
  }
})
