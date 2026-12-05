import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('an unreadable saved dictionary is not overwritten by a later edit', async () => {
  const previous = globalThis.localStorage
  let writes = 0
  globalThis.localStorage = { getItem: key => key === 'sttban.dictionary.v1' ? '{broken' : null, setItem: () => { writes++ } }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const store = await server.ssrLoadModule('/src/store.ts')
    assert.throws(() => store.replaceDictionary([]), /could not be read/)
    assert.equal(writes, 0)
  } finally {
    await server.close()
    if (previous === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previous
  }
})
