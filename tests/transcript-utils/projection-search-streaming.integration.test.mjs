import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IncrementalProjector } from '../../packages/transcript-utils/incremental-projection.ts'
import { projectTranscript } from '../../packages/transcript-utils/projection.ts'
import { createProjectionSearch, searchProjection } from '../../apps/desktop/src/projection-search.ts'

const segment = (id, text) => ({ id, startMs: Number(id) * 200, endMs: Number(id) * 200 + 100, words: [{ id: `w${id}`, text, startMs: Number(id) * 200, endMs: Number(id) * 200 + 100 }] })
const entry = { id: 'gh', spoken: 'گیت هاب', replacement: 'GitHub', language: 'mixed', enabled: true, caseSensitive: false }
const queries = ['گیت', 'هاب', 'github', 'manual', 'دیگر', 'café', ' ', 'missing']

test('cached search follows immutable incremental streaming snapshots and revisions', () => {
  const projector = new IncrementalProjector()
  let segments = Array.from({ length: 40 }, (_, i) => segment(String(i), i === 0 ? 'CAFE\u0301' : 'سلام'))
  let config = { normalization: true, dictionary: true, options: { mode: 'general', digits: 'preserve' }, entries: [entry], edits: [] }
  let revision = 1
  const project = () => projector.project({ segments }, 'edited', config, revision)
  const verify = projection => {
    const search = createProjectionSearch(projection)
    const fresh = projectTranscript({ segments }, 'edited', config)
    for (const query of queries) assert.deepEqual(search(query), searchProjection(fresh, query), query)
    return search
  }
  segments = [...segments, segment('40', 'گیت')]
  const before = project(), oldSearch = verify(before)
  assert.deepEqual(oldSearch('گیت').map(s => s.id), ['40'])
  segments = [...segments, segment('41', 'هاب')]
  const joined = project(), joinedSearch = verify(joined)
  assert.notEqual(joined, before)
  assert.equal(joined.segments[0], before.segments[0])
  assert.deepEqual(joinedSearch('github').map(s => s.id), ['40'])
  assert.deepEqual(oldSearch('گیت').map(s => s.id), ['40'])
  assert.deepEqual(oldSearch('github'), [])
  segments = [...segments.slice(0, -1), segment('41', 'دیگر')]
  verify(project())
  assert.deepEqual(joinedSearch('github').map(s => s.id), ['40'])
  segments = [...segments.slice(0, -1), segment('41', 'هاب')]
  config = { ...config, entries: [] }; revision++
  assert.deepEqual(verify(project())('github'), [])
  config = { ...config, entries: [entry], edits: [{ sourceIds: ['w40', 'w41'], text: 'manual' }] }; revision++
  const editedSearch = verify(project())
  assert.deepEqual(editedSearch('manual').map(s => s.id), ['40'])
  assert.deepEqual(editedSearch('github'), [])
  config = { ...config, edits: [] }; revision++
  assert.deepEqual(verify(project())('github').map(s => s.id), ['40'])
})
