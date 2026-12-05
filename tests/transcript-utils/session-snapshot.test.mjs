import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

test('session snapshot retains raw, edits, committed projections and provisional words independently', async () => {
  const oldStorage = globalThis.localStorage, oldDocument = globalThis.document
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  globalThis.document = { documentElement: { style: { setProperty() {} } } }
  const server = await createServer({ configFile: 'apps/desktop/vite.config.ts', server: { middlewareMode: true }, optimizeDeps: { noDiscovery: true, include: [] } })
  try {
    const s = await server.ssrLoadModule('/src/store.ts')
    s.source.value = 'file'
    s.fileName.value = '/private/example.wav'
    s.handleEvent({ type: 'commit', words: [{ text: 'سلام', start: 0, end: 0.5, join: false }] })
    s.setDisplayEdit(s.projectionFor('original').segments[0].units[0], 'درود')
    s.handleEvent({ type: 'partial', open: [{ text: 'later', start: 0.5, end: 1, join: false }], tail: [] })
    s.settings.textVersion = 'original'
    const json = s.exportSessionSnapshot(), snapshot = JSON.parse(json)
    const { parseSessionSnapshot } = await server.ssrLoadModule('/../../packages/transcript-utils/snapshot-import.ts')
    const imported = parseSessionSnapshot(json)
    assert.equal(imported.segments[0].words[0].text, 'سلام')
    assert.equal(imported.edits.s1w1, 'درود')
    for (const mutate of [
      x => { x.version = 2 },
      x => { x.committed.segments[0].words[0].startMs = -1 },
      x => { x.edits[0].sourceIds = ['missing'] },
      x => { x.committed.segments[0].words[0].id = '__proto__' },
      x => { x.committed.segments[0].words.push({ ...x.committed.segments[0].words[0] }) },
      x => { x.edits = Array(101).fill(x.edits[0]) },
    ]) { const bad = structuredClone(snapshot); mutate(bad); assert.throws(() => parseSessionSnapshot(JSON.stringify(bad))) }
    assert.throws(() => parseSessionSnapshot('x'.repeat(16 * 1024 * 1024 + 1)))
    assert.equal(snapshot.format, 'bayan-session-snapshot')
    assert.equal(snapshot.version, 1)
    assert.equal(snapshot.timeUnit, 'milliseconds')
    assert.equal(snapshot.committed.segments[0].words[0].text, 'سلام')
    assert.deepEqual(snapshot.edits, [{ sourceIds: ['s1w1'], text: 'درود' }])
    assert.equal(snapshot.projections.edited.segments[0].units[0].text, 'درود')
    assert.equal(snapshot.projections.normalized.segments[0].units[0].text, 'سلام')
    assert.equal(snapshot.provisional.timeUnit, 'seconds')
    assert.equal(snapshot.provisional.timing, 'estimated')
    assert.equal(snapshot.provisional.words[0].text, 'later')
    assert.equal(snapshot.projections.edited.segments.length, 1)
    assert.ok(!json.includes('/private/example.wav'))
    assert.equal(JSON.parse(s.exportSelected('json', 'original')).projection, undefined)
    s.clearTranscript()
    s.handleEvent({ type: 'partial', open: [{ text: 'only partial', start: 0, end: 1, join: false }], tail: [] })
    const partialOnly = JSON.parse(s.exportSessionSnapshot())
    assert.deepEqual(partialOnly.committed.segments, [])
    assert.equal(partialOnly.provisional.words[0].text, 'only partial')
    for (const [start, end] of [[NaN, 1], [0, Infinity], [-1, 1], [2, 1]]) {
      s.partial.value = [{ text: 'invalid', start, end, join: false }]
      assert.throws(() => s.exportSessionSnapshot(), /Invalid provisional/)
    }
    s.partial.value = [{ text: 'zero duration', start: 1, end: 1, join: false }]
    assert.equal(JSON.parse(s.exportSessionSnapshot()).provisional.words[0].start, 1)
  } finally {
    await server.close()
    if (oldStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = oldStorage
    if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument
  }
})
