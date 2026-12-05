import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('streaming partials replace, commits append and edits preserve the original', async () => {
  const previous = globalThis.localStorage
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const s = await server.ssrLoadModule('/src/store.ts')
    const word = (text, start) => ({ text, start, end: start + 0.5, join: false })
    s.handleEvent({ type: 'partial', open: [word('first', 0)], tail: [] })
    s.handleEvent({ type: 'partial', open: [word('second', 0)], tail: [] })
    assert.equal(s.partial.value[0].text, 'second')
    s.handleEvent({ type: 'commit', words: [word('كتاب', 0)] })
    s.handleEvent({ type: 'commit', words: [word('hello', 1)] })
    assert.equal(s.partial.value.length, 0)
    assert.equal(s.transcript.value.segments.length, 2)
    const before = s.transcript.value
    assert.equal(s.transcript.value, before)
    s.edits.value = { [before.segments[0].words[0].id]: 'دفتر' }
    assert.equal(s.transcript.value.segments[0].words[0].text, 'كتاب')
    assert.equal(s.transcript.value.segments[0].words[0].editedText, 'دفتر')
    s.clearTranscript()
    assert.equal(s.transcript.value.segments.length, 0)
  } finally {
    await server.close()
    if (previous === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previous
  }
})
