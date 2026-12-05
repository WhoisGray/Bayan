import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('edit history preserves raw words, supports reset and is scoped to the session', async () => {
  const previous = globalThis.localStorage
  const previousDocument = globalThis.document
  globalThis.document = { documentElement: { style: { setProperty() {} } } }
  globalThis.localStorage = { getItem: () => null, setItem: () => {} }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const s = await server.ssrLoadModule('/src/store.ts')
    s.handleEvent({ type: 'commit', words: [{ text: 'hello', start: 0, end: 0.5, join: false }, { text: 'world', start: 0.5, end: 1, join: false }] })
    const original = s.exportSelected('txt', 'original')
    const units = s.projectionFor('original').segments[0].units
    s.setDisplayEdit(units[0], 'first')
    s.setDisplayEdit(units[1], 'second')
    s.handleEvent({ type: 'commit', words: [{ text: 'later', start: 1, end: 1.5, join: false }] })
    s.settings.normalizationEnabled = !s.settings.normalizationEnabled
    s.dictionaryEntries.value = []
    assert.equal(s.canUndoEdit.value, true)
    s.undoDisplayEdit()
    assert.equal(Object.values(s.edits.value).join(), 'first')
    s.redoDisplayEdit()
    assert.deepEqual(Object.values(s.edits.value), ['first', 'second'])
    s.clearDisplayEdits()
    assert.deepEqual(Object.keys(s.edits.value), [])
    s.undoDisplayEdit()
    assert.deepEqual(Object.values(s.edits.value), ['first', 'second'])
    s.undoDisplayEdit()
    s.setDisplayEdit(units[1], 'new')
    assert.equal(s.canRedoEdit.value, false)
    assert.ok(s.exportSelected('txt', 'original').startsWith(original.trim()))
    assert.match(s.exportSelected('txt', 'original'), /later/)
    s.clearTranscript()
    assert.equal(s.canUndoEdit.value, false)
    assert.equal(s.canRedoEdit.value, false)
    s.undoDisplayEdit()
    assert.deepEqual(Object.keys(s.edits.value), [])
  } finally {
    await server.close()
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
    if (previous === undefined) delete globalThis.localStorage
    else globalThis.localStorage = previous
  }
})
