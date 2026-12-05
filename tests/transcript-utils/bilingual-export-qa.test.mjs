import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTranscript, editWord, exportTranscript } from '../../packages/transcript-utils/index.ts'

test('bilingual exports retain edits, joined words and timing across all supported formats', () => {
  const original = buildTranscript([
    [{ text: 'كتاب', start: 0.1, end: 0.4 }, { text: 'ها', start: 0.4, end: 0.8, join: true }],
    [{ text: 'Hello, world', start: 1, end: 1.9 }],
  ])
  const edited = editWord(original, original.segments[0].words[0].id, 'دفتر')
  for (const format of ['txt', 'md', 'srt', 'vtt']) {
    const output = exportTranscript(edited, format, 'edited')
    assert.match(output, /دفترها/)
    assert.match(output, /Hello, world/)
    assert.doesNotMatch(output, /كتاب/)
  }
  assert.match(exportTranscript(edited, 'srt', 'original'), /00:00:00,100 --> 00:00:00,800\nكتابها/)
  assert.match(exportTranscript(edited, 'vtt', 'normalized'), /00:00:00\.100 --> 00:00:00\.800\nکتابها/)
  for (const format of ['csv', 'tsv']) {
    const output = exportTranscript(edited, format, 'edited')
    assert.match(output, /دفتر/)
    assert.match(output, /needs-review/)
    assert.match(output, /true/)
  }
  const json = JSON.parse(exportTranscript(edited, 'json', 'edited'))
  assert.equal(json.segments[0].words[0].text, 'كتاب')
  assert.equal(json.segments[0].words[0].editedText, 'دفتر')
  assert.equal(json.segments[0].words[1].join, true)
})
