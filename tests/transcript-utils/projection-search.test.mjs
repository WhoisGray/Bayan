import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectTranscript } from '../../packages/transcript-utils/projection.ts'
import { createProjectionSearch, searchProjection } from '../../apps/desktop/src/projection-search.ts'

const transcript = { segments: [
  { id: 'a', startMs: 10, endMs: 400, words: [{ id: '1', text: 'hello', startMs: 10, endMs: 200 }, { id: '2', text: 'world', startMs: 200, endMs: 400 }] },
  { id: 'b', startMs: 500, endMs: 900, words: [{ id: '3', text: 'CAFE\u0301', startMs: 500, endMs: 900 }] },
] }
const config = { normalization: false, dictionary: false, options: {}, entries: [], edits: [{ sourceIds: ['1', '2'], text: 'سلام دنیا' }] }

test('search uses selected projection and preserves segment times', () => {
  const original = projectTranscript(transcript, 'original', config)
  const edited = projectTranscript(transcript, 'edited', config)
  assert.equal(searchProjection(original, 'سلام').length, 0)
  assert.deepEqual(searchProjection(edited, 'سلام دنیا').map(({ id, startMs, endMs }) => ({ id, startMs, endMs })), [{ id: 'a', startMs: 10, endMs: 400 }])
  assert.equal(searchProjection(original, ' HELLO WORLD ')[0].id, 'a')
  assert.equal(searchProjection(original, 'café')[0].id, 'b')
  assert.deepEqual(searchProjection(original, 'world café'), [])
  assert.deepEqual(searchProjection(original, '   '), [])
})

test('cached search matches uncached search and respects projection replacement', () => {
  const original = projectTranscript(transcript, 'original', config)
  const edited = projectTranscript(transcript, 'edited', config)
  const search = createProjectionSearch(original)
  for (const query of [' ', 'HELLO', 'world café', 'café', 'سلام', 'hello world']) {
    assert.deepEqual(search(query), searchProjection(original, query))
  }
  assert.deepEqual(createProjectionSearch(edited)('سلام').map(segment => segment.id), ['a'])
  assert.deepEqual(search('سلام'), [])
})
