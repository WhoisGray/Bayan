import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectTranscript, displaySegmentText } from '../../packages/transcript-utils/projection.ts'
import { exportProjection } from '../../packages/transcript-utils/projection-export.ts'

const entries = [{ id: 'gh', spoken: 'گیت هاب', replacement: 'GitHub', enabled: true, language: 'mixed', caseSensitive: false }]
const config = { normalization: true, dictionary: true, options: { mode: 'general', digits: 'preserve' }, entries, edits: [] }
const raw = () => ({ segments: [
  { id: 's1', startMs: 100, endMs: 300, words: [{ id: 'w1', text: 'گیت', startMs: 100, endMs: 300 }] },
  { id: 's2', startMs: 350, endMs: 600, words: [{ id: 'w2', text: 'هاب', startMs: 350, endMs: 600 }] },
] })

test('phrase projection retains both source intervals and independent edits', () => {
  const original = raw(), before = structuredClone(original)
  const projected = projectTranscript(original, 'normalized', config)
  const unit = projected.segments[0].units[0]
  assert.deepEqual([unit.text, unit.sourceIds, unit.startMs, unit.endMs, unit.entryId], ['GitHub', ['w1', 'w2'], 100, 600, 'gh'])
  assert.deepEqual(original, before)
  const editedConfig = { ...config, edits: [{ sourceIds: unit.sourceIds, text: 'My GitHub' }], entries: [] }
  const edited = projectTranscript(original, 'edited', editedConfig)
  assert.equal(displaySegmentText(edited.segments[0]), 'My GitHub')
  assert.equal(displaySegmentText(projectTranscript(original, 'original', editedConfig).segments[0]), 'گیت')
  for (const format of ['txt', 'srt', 'vtt', 'csv', 'tsv', 'json']) assert.match(exportProjection(original, edited, format, 'edited'), /My GitHub/)
})

test('phrases do not cross pauses, sentence boundaries or protected addresses', () => {
  const paused = raw(); paused.segments[1].startMs = 2000; paused.segments[1].words[0].startMs = 2000; paused.segments[1].words[0].endMs = 2200; paused.segments[1].endMs = 2200
  assert.equal(projectTranscript(paused, 'normalized', config).segments[0].units[0].text, 'گیت')
  const sentence = raw(); sentence.segments[0].words[0].text = 'گیت.'
  assert.equal(projectTranscript(sentence, 'normalized', config).segments[0].units[0].text, 'گیت.')
})

test('subtitles begin after consumed cross-segment words without overlapping', () => {
  const transcript = raw()
  transcript.segments[1].endMs = 900
  transcript.segments[1].words.push({ id: 'w3', text: 'سلام', startMs: 700, endMs: 900 })
  const output = exportProjection(transcript, projectTranscript(transcript, 'normalized', config), 'srt', 'normalized')
  assert.match(output, /00:00:00,100 --> 00:00:00,600\nGitHub/)
  assert.match(output, /00:00:00,700 --> 00:00:00,900\nسلام/)
})

test('unchanged projection preserves subtitle segment boundaries and source times', () => {
  const transcript = { segments: [{ id: 's', startMs: 100, endMs: 900, words: [{ id: 'w', text: 'سلام', startMs: 250, endMs: 700 }] }] }
  const before = structuredClone(transcript)
  for (const version of ['normalized', 'edited']) for (const format of ['srt', 'vtt']) {
    const output = exportProjection(transcript, projectTranscript(transcript, version, config), format, version)
    const separator = format === 'srt' ? ',' : '.'
    assert.ok(output.includes(`00:00:00${separator}100 --> 00:00:00${separator}900`))
  }
  assert.deepEqual(transcript, before)
})

test('punctuation spacing changes only the derived representation', () => {
  const transcript = { segments: [{ id: 's', startMs: 0, endMs: 20, words: [{ id: 'a', text: 'سلام', startMs: 0, endMs: 10 }, { id: 'b', text: '،', startMs: 10, endMs: 20 }] }] }
  assert.equal(displaySegmentText(projectTranscript(transcript, 'normalized', config).segments[0]), 'سلام،')
  assert.equal(displaySegmentText(projectTranscript(transcript, 'original', config).segments[0]), 'سلام ،')
})

test('multiple Persian phrases and mixed English preserve ordering', () => {
  const words = ['تایپ', 'اسکریپت', 'و', 'گیت', 'هاب', 'API'].map((text, i) => ({ id: `w${i}`, text, startMs: i * 100, endMs: (i + 1) * 100 }))
  const transcript = { segments: [{ id: 's', startMs: 0, endMs: 600, words }] }
  const options = { ...config, entries: [...entries, { id: 'ts', spoken: 'تایپ اسکریپت', replacement: 'TypeScript', enabled: true, language: 'mixed', caseSensitive: false }] }
  assert.equal(displaySegmentText(projectTranscript(transcript, 'normalized', options).segments[0]), 'TypeScript و GitHub API')
  assert.equal(displaySegmentText(projectTranscript(transcript, 'edited', { ...options, dictionary: false }).segments[0]), 'تایپ اسکریپت و گیت هاب API')
})
