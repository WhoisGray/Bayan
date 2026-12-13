import { speakerOf, speakerPrefix, type Speakers } from './speakers.ts'

/** The raw recognized text is retained even after normalization or editing. */
export interface Word {
  id: string
  text: string
  startMs: number
  endMs: number
  /** When true, concatenate this word to the preceding word without a space. */
  join?: boolean
  editedText?: string
  /** An edited word retains the original audio interval, but its alignment needs review. */
  timingStatus?: 'original' | 'needs-review'
}

export interface Segment {
  id: string
  startMs: number
  endMs: number
  words: Word[]
  /** Key in `Transcript.speakers`. */
  speakerId?: string
}

export interface Transcript {
  segments: Segment[]
  speakers?: Speakers
}

export type TextVersion = 'original' | 'normalized' | 'edited'
export type ExportFormat = 'txt' | 'json' | 'csv' | 'tsv' | 'md' | 'srt' | 'vtt'

/** A deliberately conservative character substitution; it does not infer spelling or punctuation. */
export function normalizePersian(text: string): string {
  return text.normalize('NFC').replace(/\u064a/g, '\u06cc').replace(/\u0643/g, '\u06a9')
}

export function wordText(word: Word, version: TextVersion): string {
  if (version === 'normalized') return normalizePersian(word.text)
  if (version === 'edited') return word.editedText ?? word.text
  return word.text
}

export function editWord(transcript: Transcript, id: string, text: string): Transcript {
  let matches = 0
  const segments = transcript.segments.map(segment => ({
    ...segment,
    words: segment.words.map(word => {
      if (word.id !== id) return word
      matches++
      return { ...word, editedText: text, timingStatus: 'needs-review' as const }
    }),
  }))
  if (matches !== 1) throw new Error(`Expected one word with id ${id}; found ${matches}`)
  return { ...transcript, segments }
}

function validateTime(start: number, end: number): void {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
    throw new Error('Times must be nonnegative integer milliseconds with end after start')
  }
}

/** Reject invalid alignments instead of inventing or silently adjusting timestamps. */
export function validateTranscript(transcript: Transcript): void {
  const ids = new Set<string>()
  let previous: Segment | undefined
  // People talk over each other, so segments may overlap once their speakers are known.
  let previousEnd = 0, knownEnd = 0
  for (const segment of transcript.segments) {
    validateTime(segment.startMs, segment.endMs)
    const limit = segment.speakerId === undefined ? Math.max(previousEnd, knownEnd) : previousEnd
    if (segment.startMs < limit || segment.startMs < (previous?.startMs ?? 0)) throw new Error('Segments must be ordered and non-overlapping')
    if (segment.speakerId === undefined) previousEnd = Math.max(previousEnd, segment.endMs); else knownEnd = Math.max(knownEnd, segment.endMs)
    previous = segment
    if (!segment.id || ids.has(segment.id)) throw new Error('Segment and word IDs must be unique and nonempty')
    ids.add(segment.id)
    let previousWordStart = segment.startMs
    for (const word of segment.words) {
      validateTime(word.startMs, word.endMs)
      if (!word.id || ids.has(word.id)) throw new Error('Segment and word IDs must be unique and nonempty')
      ids.add(word.id)
      if (word.startMs < previousWordStart || word.startMs < segment.startMs || word.endMs > segment.endMs) {
        throw new Error('Words must be ordered and contained in their segment')
      }
      previousWordStart = word.startMs
    }
  }
}

export function segmentText(segment: Segment, version: TextVersion): string {
  return segment.words.map((word, index) => `${index && !word.join ? ' ' : ''}${wordText(word, version)}`).join('')
}

function formatTime(ms: number, separator: string): string {
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor(ms / 60_000) % 60
  const seconds = Math.floor(ms / 1_000) % 60
  const milliseconds = ms % 1_000
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}${separator}${String(milliseconds).padStart(3, '0')}`
}

function escapeCell(value: string | number, delimiter: string): string {
  const text = String(value)
  return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** Keep transcript text literal in WebVTT cue markup. */
export function escapeVttText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function vttVoice(transcript: Transcript, id: string | undefined): string {
  const name = speakerOf(transcript.speakers, id)?.name
  return name ? `<v ${escapeVttText(name)}>` : ''
}
/** JSON keeps the speaker map and also names the speaker on each segment. */
export function namedSegments(transcript: Transcript): (Segment & { speaker?: string })[] {
  return transcript.segments.map(segment => {
    const speaker = speakerOf(transcript.speakers, segment.speakerId)?.name
    return speaker ? { ...segment, speaker } : segment
  })
}

export function exportTranscript(transcript: Transcript, format: ExportFormat, version: TextVersion = 'original'): string {
  validateTranscript(transcript)
  const segments = transcript.segments
  if (format === 'json') return JSON.stringify({ ...transcript, segments: namedSegments(transcript), textVersion: version }, null, 2) + '\n'
  if (format === 'csv' || format === 'tsv') {
    const delimiter = format === 'csv' ? ',' : '\t'
    const rows: (string | number)[][] = [['segment_id', 'word_id', 'start_ms', 'end_ms', 'text', 'timing_status', 'join', 'speaker']]
    for (const segment of segments) for (const word of segment.words) {
      rows.push([segment.id, word.id, word.startMs, word.endMs, wordText(word, version), word.timingStatus ?? 'original', String(word.join ?? false), speakerOf(transcript.speakers, segment.speakerId)?.name ?? ''])
    }
    return rows.map(row => row.map(value => escapeCell(value, delimiter)).join(delimiter)).join('\r\n') + '\r\n'
  }
  if (format === 'srt' || format === 'vtt') {
    const separator = format === 'srt' ? ',' : '.'
    const cues = segments.map((segment, index) => {
      // Embedded blank lines would terminate a cue early.
      const content = segmentText(segment, version).replace(/[\r\n]+/g, ' ')
      if (!content.trim()) throw new Error('Subtitle cues must contain text')
      const time = `${formatTime(segment.startMs, separator)} --> ${formatTime(segment.endMs, separator)}`
      return format === 'srt' ? `${index + 1}\n${time}\n${speakerPrefix(transcript, segment.speakerId)}${content}` : `${time}\n${vttVoice(transcript, segment.speakerId)}${escapeVttText(content)}`
    })
    return (format === 'vtt' ? 'WEBVTT\n\n' : '') + cues.join('\n\n') + (cues.length ? '\n' : '')
  }
  if (format === 'txt' || format === 'md') return segments.map(segment => speakerPrefix(transcript, segment.speakerId) + segmentText(segment, version)).join('\n\n') + (segments.length ? '\n' : '')
  throw new Error(`Unsupported export format: ${String(format)}`)
}

export type TextDirection = 'rtl' | 'ltr'

export interface TextProfile {
  /** Direction for laying out the text: right-to-left when Arabic-script letters dominate. */
  direction: TextDirection
  /** True when the text is mainly Arabic-script (Persian) and should use a Persian font. */
  persian: boolean
  /** Counts of letters (digits and punctuation do not vote). */
  arabicLetters: number
  latinLetters: number
}

// Plain `u` flag only: the `v` flag needs a newer WebKit than the oldest supported macOS ships.
const LETTER = /^\p{L}$/u
const ARABIC_SCRIPT = /^\p{Script=Arabic}$/u
const LATIN_SCRIPT = /^\p{Script=Latin}$/u

/**
 * Chooses layout direction and font family for a piece of text by counting letters.
 * Digits, spaces and punctuation are neutral. Ties go to Arabic script, and text with no
 * letters at all returns `fallback`, so a number alone does not flip a Persian interface.
 */
export function analyzeText(text: string, fallback: TextDirection = 'ltr'): TextProfile {
  let arabicLetters = 0
  let latinLetters = 0
  for (const char of text) {
    if (!LETTER.test(char)) continue
    if (ARABIC_SCRIPT.test(char)) arabicLetters++
    else if (LATIN_SCRIPT.test(char)) latinLetters++
  }
  const persian = arabicLetters > 0 ? arabicLetters >= latinLetters : arabicLetters + latinLetters === 0 && fallback === 'rtl'
  return { direction: persian ? 'rtl' : arabicLetters + latinLetters === 0 ? fallback : 'ltr', persian, arabicLetters, latinLetters }
}

/** Text of a segment's words using the engine's join flags. */
export function segmentPlainText(words: { text: string; join?: boolean }[]): string {
  return words.map((word, index) => `${index && !word.join ? ' ' : ''}${word.text}`).join('')
}

export interface RawWord {
  text: string
  /** Seconds, as estimated by the recognition engine. */
  start: number
  end: number
  join?: boolean
}

/**
 * Builds a valid `Transcript` from committed engine words, one segment per commit.
 * Engine word times are estimates and can overlap or repeat, so this makes the minimum
 * repair needed to satisfy `validateTranscript`: times are rounded to whole milliseconds,
 * starts never go backwards, every word lasts at least 1 ms, and a segment never starts
 * before the previous one ended. Text and word order are never changed.
 *
 * With a `speakerId`, several people are recognized at once: only their own previous segment
 * limits the start, and the new segment is inserted by start time.
 */
export function appendCommit(segments: Segment[], commit: RawWord[], speakerId?: string): void {
  let last = segments.length - 1
  while (speakerId !== undefined && last >= 0 && segments[last].speakerId !== speakerId) last--
  const previousEnd = segments[last]?.endMs ?? 0
  const words = commit.filter(word => word.text.trim() !== '')
  if (!words.length) return
  const toMs = (seconds: number) => (Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : 0)
  const segmentId = `s${segments.length + 1}`
  const firstStart = words.reduce((start, word) => Math.min(start, toMs(word.start)), Infinity)
  const segmentStart = Math.max(previousEnd, firstStart)
  let cursor = segmentStart
  let segmentEnd = segmentStart + 1
  const built: Word[] = words.map((word, index) => {
    const startMs = Math.max(cursor, toMs(word.start))
    const endMs = Math.max(startMs + 1, toMs(word.end))
    cursor = startMs
    segmentEnd = Math.max(segmentEnd, endMs)
    return { id: `${segmentId}w${index + 1}`, text: word.text, startMs, endMs, ...(word.join ? { join: true } : {}) }
  })
  const segment: Segment = { id: segmentId, startMs: segmentStart, endMs: segmentEnd, words: built, ...(speakerId === undefined ? {} : { speakerId }) }
  let position = segments.length
  while (speakerId !== undefined && position > 0 && segments[position - 1].startMs > segmentStart) position--
  segments.splice(position, 0, segment)
}

export function buildTranscript(commits: RawWord[][]): Transcript {
  const segments: Segment[] = []
  for (const commit of commits) appendCommit(segments, commit)
  return { segments }
}
