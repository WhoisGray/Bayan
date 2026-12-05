import { test } from 'node:test'
import assert from 'node:assert/strict'
import { searchTranscript } from '../../packages/transcript-utils/search.ts'

const transcript = { segments: [
  { id: 's1', startMs: 10, endMs: 500, words: [
    { id: 'w1', text: 'سلام', startMs: 10, endMs: 200 },
    { id: 'w2', text: 'World', editedText: 'جهان', startMs: 200, endMs: 500 },
  ] },
  { id: 's2', startMs: 600, endMs: 900, words: [
    { id: 'w3', text: 'CAFE\u0301', startMs: 600, endMs: 900 },
  ] },
  { id: 's3', startMs: 1000, endMs: 1500, words: [
    { id: 'w4', text: 'world', startMs: 1000, endMs: 1500 },
  ] },
] }

test('search returns literal matching segments and source times in order', () => {
  assert.deepEqual(searchTranscript(transcript, ' WORLD '), [
    { segmentId: 's1', startMs: 10, endMs: 500, text: 'سلام World' },
    { segmentId: 's3', startMs: 1000, endMs: 1500, text: 'world' },
  ])
  assert.equal(searchTranscript(transcript, 'world', { limit: 1 }).length, 1)
  assert.deepEqual(searchTranscript(transcript, '.*'), [])
  assert.deepEqual(searchTranscript(transcript, '   '), [])
  assert.deepEqual(searchTranscript(transcript, 'World CAFE'), [])
})

test('search handles Unicode canonical forms and selected text version', () => {
  assert.equal(searchTranscript(transcript, 'café')[0].segmentId, 's2')
  assert.equal(searchTranscript(transcript, 'جهان', { version: 'edited' })[0].text, 'سلام جهان')
  assert.deepEqual(searchTranscript(transcript, 'جهان'), [])
})

test('search rejects invalid limits', () => {
  for (const limit of [0, -1, 1.2, Infinity, 1001]) {
    assert.throws(() => searchTranscript(transcript, 'world', { limit }), RangeError)
  }
})
