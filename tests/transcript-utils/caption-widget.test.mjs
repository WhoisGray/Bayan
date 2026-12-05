import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('captions bypass translation only when target and all letters match the speech script', async () => {
  const previous = globalThis.localStorage
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const { captionTranslationTarget } = await server.ssrLoadModule('/src/views/CaptionWidget.tsx')
    const state = { text: 'سلام دنیا', committed: '', target: 'fa', speechLanguage: 'fa' }
    assert.equal(captionTranslationTarget(state), 'original')
    assert.equal(captionTranslationTarget({ ...state, text: 'سلام Docker' }), 'fa')
    assert.equal(captionTranslationTarget({ ...state, target: 'en' }), 'en')
    assert.equal(captionTranslationTarget({ ...state, text: 'Hello', target: 'en', speechLanguage: 'en' }), 'original')
    assert.equal(captionTranslationTarget(undefined), 'original')
  } finally {
    await server.close()
    if (previous === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previous
  }
})
