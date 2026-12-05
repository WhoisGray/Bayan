import { test } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeText, buildTranscript, editWord, exportTranscript, normalizePersian, segmentPlainText, segmentText, validateTranscript, wordText } from '../../packages/transcript-utils/index.ts'

const sample = () => ({ segments: [
  { id: 's1', startMs: 1000, endMs: 2800, words: [
    { id: 'w1', text: 'كتاب', startMs: 1100, endMs: 1600 },
    { id: 'w2', text: 'می‌روم', startMs: 1700, endMs: 2700 },
  ] },
  { id: 's2', startMs: 3000, endMs: 4000, words: [
    { id: 'w3', text: 'Hello, "world"', startMs: 3100, endMs: 3900 },
  ] },
] })

test('normalization is optional and retains Persian half-spaces', () => {
  assert.equal(normalizePersian('كتاب يک می‌روم'), 'کتاب یک می‌روم')
  assert.match(exportTranscript(sample(), 'txt', 'original'), /كتاب/)
  assert.match(exportTranscript(sample(), 'txt', 'normalized'), /کتاب/)
})

test('editing retains original text and timing and flags alignment', () => {
  const original = sample()
  const edited = editWord(original, 'w1', 'دفتر')
  assert.deepEqual(edited.segments[0].words[0], { ...original.segments[0].words[0], editedText: 'دفتر', timingStatus: 'needs-review' })
  assert.equal(original.segments[0].words[0].editedText, undefined)
  assert.match(exportTranscript(edited, 'txt', 'edited'), /دفتر/)
  assert.match(exportTranscript(edited, 'txt', 'original'), /كتاب/)
  assert.throws(() => editWord(original, 'missing', 'x'))
})

test('normalized text is derived from original independently of edits', () => {
  const edited = editWord(sample(), 'w1', 'دفتر')
  const word = edited.segments[0].words[0]
  assert.equal(wordText(word, 'original'), 'كتاب')
  assert.equal(wordText(word, 'normalized'), 'کتاب')
  assert.equal(wordText(word, 'edited'), 'دفتر')
  assert.equal(segmentText(edited.segments[0], 'normalized'), 'کتاب می‌روم')
  assert.match(exportTranscript(edited, 'txt', 'normalized'), /^کتاب می‌روم/)
})

test('subtitle export uses ordered actual segment times', () => {
  const srt = exportTranscript(sample(), 'srt')
  assert.match(srt, /^1\n00:00:01,000 --> 00:00:02,800\n/)
  assert.match(srt, /2\n00:00:03,000 --> 00:00:04,000/)
  assert.match(exportTranscript(sample(), 'vtt'), /^WEBVTT\n\n00:00:01\.000 --> 00:00:02\.800/)
})

test('joined words do not gain spaces in text or subtitle exports', () => {
  const transcript = sample()
  transcript.segments[0].words[1].join = true
  const expected = 'كتابمی‌روم'
  assert.match(exportTranscript(transcript, 'txt'), new RegExp(`^${expected}\\n`))
  assert.match(exportTranscript(transcript, 'srt'), new RegExp(expected))
  assert.equal(JSON.parse(exportTranscript(transcript, 'json')).segments[0].words[1].join, true)
  assert.match(exportTranscript(transcript, 'csv'), /w2,1700,2700,می‌روم,original,true/)
  const edited = editWord(transcript, 'w2', 'ها')
  assert.match(exportTranscript(edited, 'txt', 'edited'), /^كتابها/)
})

test('tabular exports quote delimiters and preserve timing', () => {
  assert.match(exportTranscript(sample(), 'csv'), /s2,w3,3100,3900,"Hello, ""world""",original/)
  assert.match(exportTranscript(sample(), 'tsv'), /s2\tw3\t3100\t3900\t/)
  assert.deepEqual(JSON.parse(exportTranscript(sample(), 'json')).segments, sample().segments)
})

test('rejects invalid timing rather than producing misleading subtitles', () => {
  const invalid = sample()
  invalid.segments[1].startMs = 2000
  assert.throws(() => validateTranscript(invalid), /non-overlapping/)
  invalid.segments[1].startMs = 3000
  invalid.segments[1].words[0].endMs = 4100
  assert.throws(() => exportTranscript(invalid, 'srt'), /contained/)
})

test('text analysis picks direction and Persian font by dominant script', () => {
  assert.deepEqual(
    [analyzeText('سلام به همگی').direction, analyzeText('سلام به همگی').persian],
    ['rtl', true],
  )
  assert.deepEqual([analyzeText('Hello everyone').direction, analyzeText('Hello everyone').persian], ['ltr', false])
  // Mixed text follows whichever script has more letters.
  assert.equal(analyzeText('و ببینیم چطور می‌توانیم Docker containers را به همراه').direction, 'rtl')
  assert.equal(analyzeText('We deploy it with Docker و بعد').direction, 'ltr')
  // Digits and punctuation are neutral, so they inherit the interface direction.
  assert.equal(analyzeText('12:30 - 45', 'rtl').direction, 'rtl')
  assert.equal(analyzeText('12:30 - 45', 'ltr').direction, 'ltr')
  assert.equal(analyzeText('', 'rtl').persian, true)
  assert.equal(analyzeText('۱۲۳ abc', 'rtl').persian, false)
  // Arabic-Indic and Persian digits are not letters.
  assert.equal(analyzeText('۱۲۳').arabicLetters, 0)
})

test('buildTranscript repairs only estimated timing and keeps text order', () => {
  const transcript = buildTranscript([
    [
      { text: 'سلام', start: 1.0004, end: 1.5 },
      { text: 'دنیا', start: 0.9, end: 0.9, join: true },
      { text: '  ', start: 2, end: 3 },
    ],
    [{ text: 'Hello', start: 1.2, end: 2.0 }],
    [],
  ])
  validateTranscript(transcript)
  assert.equal(transcript.segments.length, 2)
  const [first, second] = transcript.segments
  assert.deepEqual(first.words.map(word => word.text), ['سلام', 'دنیا'])
  assert.equal(first.words[0].startMs, 1000)
  assert.ok(first.words[1].startMs >= first.words[0].startMs)
  assert.equal(first.words[1].join, true)
  assert.ok(second.startMs >= first.endMs)
  assert.equal(segmentPlainText(first.words), 'سلامدنیا')
  assert.match(exportTranscript(transcript, 'srt'), /00:00:00,900 --> 00:00:01,500/)
  assert.deepEqual(buildTranscript([]).segments, [])
})
