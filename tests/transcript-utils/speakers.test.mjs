import test from 'node:test'
import assert from 'node:assert/strict'
import { appendCommit, exportTranscript, validateTranscript } from '../../packages/transcript-utils/index.ts'
import { projectTranscript } from '../../packages/transcript-utils/projection.ts'
import { exportProjection } from '../../packages/transcript-utils/projection-export.ts'
import { IncrementalProjector } from '../../packages/transcript-utils/incremental-projection.ts'
import { parseSessionParts, parseSessionSnapshot } from '../../packages/transcript-utils/snapshot-import.ts'
import { assignSpeakers, cleanSpeakerName, parseSpeakers } from '../../packages/transcript-utils/speakers.ts'

const word = (id, text, startMs, endMs, join) => ({ id, text, startMs, endMs, ...(join ? { join } : {}) })
const speakers = { sp1: { name: 'Sara', color: '#7cc7ff' }, sp2: { name: 'علی & <b>', color: '#ffb86b' } }
const talk = { speakers, segments: [
  { id: 's1', startMs: 0, endMs: 2000, speakerId: 'sp1', words: [word('a', 'hello', 0, 900), word('b', 'there', 900, 2000)] },
  { id: 's2', startMs: 1500, endMs: 3000, speakerId: 'sp2', words: [word('c', 'سلام', 1500, 3000)] },
  { id: 's3', startMs: 3000, endMs: 4000, words: [word('d', 'noise', 3000, 4000)] },
] }
const options = { normalization: false, dictionary: false, options: { mode: 'general', digits: 'preserve' }, entries: [], edits: [] }
const exported = (format, version = 'original', transcript = talk) => exportProjection(transcript, projectTranscript(transcript, version, options), format, version)

test('every export names the speaker, in the original and the edited version', () => {
  for (const version of ['original', 'edited']) {
    for (const format of ['txt', 'md']) assert.equal(exported(format, version), 'Sara: hello there\n\nعلی & <b>: سلام\n\nnoise\n')
    assert.match(exported('vtt', version), /00:00:00\.000 --> 00:00:02\.000\n<v Sara>hello there\n\n.*\n<v علی &amp; &lt;b&gt;>سلام\n\n.*\nnoise\n$/)
    assert.match(exported('srt', version), /1\n.*\nSara: hello there\n\n2\n.*\nعلی & <b>: سلام\n\n3\n.*\nnoise\n$/)
    for (const [format, delimiter] of [['csv', ','], ['tsv', '\t']]) {
      const rows = exported(format, version).replace(/\r\n$/, '').split('\r\n').map(row => row.split(delimiter).at(-1))
      assert.deepEqual(rows, ['speaker', 'Sara', 'Sara', 'علی & <b>', ''])
    }
    const json = JSON.parse(exported('json', version))
    assert.deepEqual([json.speakers, json.segments.map(({ speakerId, speaker }) => [speakerId, speaker])], [speakers, [['sp1', 'Sara'], ['sp2', 'علی & <b>'], [undefined, undefined]]])
  }
  // Without speakers nothing but the empty column is added.
  const plain = { segments: [talk.segments[2]] }
  assert.deepEqual(['txt', 'vtt'].map(format => exportTranscript(plain, format)), ['noise\n', 'WEBVTT\n\n00:00:03.000 --> 00:00:04.000\nnoise\n'])
})

test('only segments with a known speaker may overlap', () => {
  const check = (...segments) => () => validateTranscript({ segments: segments.map(([startMs, endMs, speakerId], i) => ({ id: `s${i}`, startMs, endMs, words: [], ...(speakerId ? { speakerId } : {}) })) })
  assert.doesNotThrow(check([0, 9, 'sp1'], [5, 12, 'sp2'], [6, 7, 'sp1'], [12, 13]))
  for (const bad of [[[0, 9], [5, 12]], [[0, 9], [5, 12, 'sp1']], [[0, 9, 'sp1'], [5, 12]], [[5, 9, 'sp1'], [0, 4, 'sp2']]]) assert.throws(check(...bad), /ordered/)
})

test('commits of two people are ordered by start time and keep unique IDs', () => {
  const segments = []
  const say = (text, start, end, speaker) => appendCommit(segments, [{ text, start, end }], speaker)
  say('first', 0, 1, 'sp1'); say('third', 4, 5, 'sp1'); say('second', 0.5, 4.5, 'sp2'); say('fourth', 4.2, 6, 'sp2'); say('late', 4.1, 5.5, 'sp1')
  assert.deepEqual(segments.map(({ words, startMs }) => [words[0].text, startMs]), [['first', 0], ['second', 500], ['third', 4000], ['fourth', 4500], ['late', 5000]])
  assert.doesNotThrow(() => validateTranscript({ segments }))
})

test('words go to the person who speaks during most of them and segments split there', () => {
  const segments = [{ id: 's1', startMs: 0, endMs: 5000, words: [
    word('a', 'one', 0, 1000), word('b', 'two', 900, 2100), word('c', 'three', 2100, 3000), word('d', '.', 3000, 3100, true), word('e', 'four', 3200, 4900),
  ] }, { id: 's2', startMs: 5000, endMs: 9000, words: [word('f', 'five', 5000, 6000), word('g', 'six', 8000, 9000)] }]
  const before = structuredClone(segments)
  const turns = [{ startMs: 3050, endMs: 6000, speaker: 0 }, { startMs: 0, endMs: 1800, speaker: 0 }, { startMs: 1500, endMs: 3000, speaker: 1 }]
  const result = assignSpeakers(segments, turns)
  // "." stays with its word; "six" is outside every turn and goes to the nearest one.
  assert.deepEqual(result.map(s => [s.id, s.startMs, s.endMs, s.speakerId, s.words.map(w => w.id).join('')]), [
    ['s1', 0, 2100, 'sp1', 'ab'], ['c:split', 2100, 3100, 'sp2', 'cd'], ['e:split', 3200, 5000, 'sp1', 'e'], ['s2', 5000, 9000, 'sp1', 'fg'],
  ])
  assert.deepEqual(segments, before)
  assert.deepEqual(result.flatMap(s => s.words), segments.flatMap(s => s.words))
  validateTranscript({ segments: result })
  // Running it again on split segments still gives valid, unique IDs.
  const again = assignSpeakers(result, [{ startMs: 0, endMs: 950, speaker: 1 }, { startMs: 950, endMs: 9000, speaker: 0 }])
  validateTranscript({ segments: again })
  assert.deepEqual(again.map(s => s.id), ['s1', 'b:split', 'c:split', 'e:split', 's2'])
  assert.deepEqual(assignSpeakers(segments, []), segments)
})

test('when two people speak at once, the current speaker keeps the word', () => {
  const segments = [{ id: 's', startMs: 0, endMs: 3000, words: [word('a', 'a', 0, 1000), word('b', 'b', 1000, 2000), word('c', 'c', 2000, 3000)] }]
  const turns = [{ startMs: 0, endMs: 2000, speaker: 4 }, { startMs: 900, endMs: 3000, speaker: 2 }]
  assert.deepEqual(assignSpeakers(segments, turns).map(s => [s.speakerId, s.words.length]), [['sp5', 2], ['sp3', 1]])
})

test('a dictionary phrase is not joined across two speakers, and the live cache notices a new speaker', () => {
  const config = { ...options, dictionary: true, entries: [{ id: 'x', spoken: 'new york', replacement: 'NYC', language: 'en', enabled: true }] }
  const segments = [{ id: 's1', startMs: 0, endMs: 10, speakerId: 'sp1', words: [word('a', 'new', 0, 10)] }, { id: 's2', startMs: 10, endMs: 20, speakerId: 'sp1', words: [word('b', 'york', 10, 20)] }]
  const texts = projection => projection.segments.map(s => s.units.map(u => u.text).join(' '))
  const projector = new IncrementalProjector()
  assert.deepEqual(texts(projector.project({ segments }, 'normalized', config, 1)), ['NYC', ''])
  const changed = [segments[0], { ...segments[1], speakerId: 'sp2' }]
  const updated = projector.project({ segments: changed }, 'normalized', config, 1)
  assert.deepEqual(texts(updated), ['new', 'york'])
  assert.deepEqual(updated, projectTranscript({ segments: changed }, 'normalized', config))
})

test('names become one short line and stored speakers are checked', () => {
  assert.equal(cleanSpeakerName('  Sara\r\n\t Lee\u0007 '), 'Sara Lee')
  assert.equal(cleanSpeakerName('مه‌سا'), 'مه‌سا')
  assert.equal([...cleanSpeakerName('😀'.repeat(80))].length, 60)
  assert.deepEqual(parseSpeakers(speakers), speakers)
  assert.deepEqual([parseSpeakers(undefined), parseSpeakers(null)], [{}, {}])
  const color = '#7cc7ff'
  for (const bad of [[], 'x', { constructor: { name: 'a', color } }, JSON.parse('{"__proto__":{"name":"a","color":"#7cc7ff"}}'), { sp0: { name: 'a', color } }, { sp1: null }, { sp1: { name: '', color } }, { sp1: { name: 'a\nb', color } }, { sp1: { name: 'a', color: 'red;x' } },
    Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`sp${i + 1}`, { name: 'a', color }]))]) assert.throws(() => parseSpeakers(bad), JSON.stringify(bad))
})

test('saved sessions and snapshots keep speakers and reject unknown ones', () => {
  const parts = parseSessionParts(talk.segments, [], speakers)
  assert.deepEqual([parts.segments, parts.speakers], [talk.segments, speakers])
  assert.throws(() => parseSessionParts(talk.segments, [], { sp1: speakers.sp1 }), /speaker/)
  assert.throws(() => parseSessionParts([{ ...talk.segments[0], speakerId: 'toString' }], [], speakers), /speaker/)
  const snapshot = { format: 'bayan-session-snapshot', version: 1, timing: 'estimated', timeUnit: 'milliseconds', committed: talk, edits: [] }
  assert.deepEqual(parseSessionSnapshot(JSON.stringify(snapshot)).speakers, speakers)
})
