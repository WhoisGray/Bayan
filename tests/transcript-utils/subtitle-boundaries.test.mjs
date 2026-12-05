import { test } from 'node:test'
import assert from 'node:assert/strict'
import { exportTranscript } from '../../packages/transcript-utils/index.ts'
import { projectTranscript } from '../../packages/transcript-utils/projection.ts'
import { exportProjection } from '../../packages/transcript-utils/projection-export.ts'

const config = { normalization: false, dictionary: false, options: { mode: 'general', digits: 'preserve' }, entries: [], edits: [] }
const word = (id, startMs, endMs) => ({ id, text: id, startMs, endMs })
const exportEdited = (raw, edits, format) => exportProjection(raw, projectTranscript(raw, 'edited', { ...config, edits }), format, 'edited')

for (const format of ['srt', 'vtt']) {
  const separator = format === 'srt' ? ',' : '.'
  const timing = (start, end) => `00:00:00${separator}${start} --> 00:00:00${separator}${end}`
  test(`${format}: overlapping source words retain overlapping projected cues without fabricating times`, () => {
    const raw = { segments: [
      { id: 's1', startMs: 0, endMs: 200, words: [word('a', 50, 150)] },
      { id: 's2', startMs: 200, endMs: 600, words: [word('b', 200, 500), word('c', 300, 600)] },
    ] }
    const before = structuredClone(raw)
    const output = exportEdited(raw, [{ sourceIds: ['a', 'b'], text: 'AB' }], format)
    assert.ok(output.includes(`${timing('000', '500')}\nAB`))
    assert.ok(output.includes(`${timing('300', '600')}\nc`))
    assert.deepEqual(raw, before)
  })
  test(`${format}: cross-segment edit skips wholly consumed segments and retains final cue boundary`, () => {
    const raw = { segments: [
      { id: 's1', startMs: 0, endMs: 100, words: [word('a', 10, 90)] },
      { id: 's2', startMs: 100, endMs: 200, words: [word('b', 110, 190)] },
      { id: 's3', startMs: 200, endMs: 400, words: [word('c', 210, 250), word('d', 300, 350)] },
    ] }
    const output = exportEdited(raw, [{ sourceIds: ['a', 'b', 'c'], text: 'ABC' }], format)
    assert.ok(output.includes(`${timing('000', '250')}\nABC`))
    assert.ok(output.includes(`${timing('300', '400')}\nd`))
    assert.equal((output.match(/ --> /g) ?? []).length, 2)
  })
  test(`${format}: rejects invalid source timing and empty subtitle content`, () => {
    const invalid = { segments: [{ id: 's', startMs: 0, endMs: 100, words: [word('a', 0, 101)] }] }
    assert.throws(() => exportTranscript(invalid, format), /contained/)
    const raw = { segments: [{ id: 's', startMs: 0, endMs: 100, words: [word('a', 0, 100)] }] }
    assert.throws(() => exportEdited(raw, [{ sourceIds: ['a'], text: ' \n ' }], format), /contain text/)
    assert.equal(exportTranscript({ segments: [] }, format), format === 'vtt' ? 'WEBVTT\n\n' : '')
  })
}
