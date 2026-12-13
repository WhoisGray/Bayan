import type { Segment, Transcript, Word } from './index.ts'

export interface Speaker { name: string; /** `#rrggbb` */ color: string }
export type Speakers = Record<string, Speaker>
/** Speech of one person, as found in the audio. `speaker` numbers the people from 0. */
export interface Turn { startMs: number; endMs: number; speaker: number }

const COLORS = ['#7cc7ff', '#ffb86b', '#b8e986', '#ff9ecb', '#c9b1ff', '#ffe27a', '#6fe3d2', '#ff9d8a']
export const MAX_SPEAKERS = 100
export const MAX_SPEAKER_NAME = 60
const ID = /^sp[1-9]\d{0,5}$/

export const speakerId = (number: number) => `sp${number + 1}`
export const speakerColor = (number: number) => COLORS[number % COLORS.length]
/** One line of visible text, so a name cannot break a subtitle cue or a table row. Empty when nothing is left. */
export function cleanSpeakerName(name: string): string {
  return [...name.replace(/[\p{Cc}\s]+/gu, ' ').trim()].slice(0, MAX_SPEAKER_NAME).join('').trim()
}
export function speakerOf(speakers: Speakers | undefined, id: string | undefined): Speaker | undefined {
  return speakers && id !== undefined && Object.hasOwn(speakers, id) ? speakers[id] : undefined
}
/** Text exports put the name before the text. */
export function speakerPrefix(transcript: Transcript, id: string | undefined): string {
  const name = speakerOf(transcript.speakers, id)?.name
  return name ? `${name}: ` : ''
}

/** Checks a stored speaker map. */
export function parseSpeakers(value: unknown): Speakers {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid speakers')
  const entries = Object.entries(value)
  if (entries.length > MAX_SPEAKERS) throw new Error('Too many speakers')
  return Object.fromEntries(entries.map(([id, speaker]) => {
    if (!ID.test(id) || typeof speaker?.name !== 'string' || !speaker.name || cleanSpeakerName(speaker.name) !== speaker.name || typeof speaker.color !== 'string' || !/^#[0-9a-f]{6}$/.test(speaker.color)) throw new Error('Invalid speaker')
    return [id, { name: speaker.name, color: speaker.color }]
  }))
}

/**
 * Gives every word to the person who speaks during most of it, and splits a segment where
 * the speaker changes. Words outside every turn go to the nearest one. Words keep their
 * IDs, text and times, and a word joined to the previous one is never separated from it.
 */
export function assignSpeakers(segments: readonly Segment[], turns: readonly Turn[]): Segment[] {
  if (!turns.length) return [...segments]
  const sorted = [...turns].sort((a, b) => a.startMs - b.startMs)
  // The turn that ends last among the first i + 1. Its end never decreases, so it can be searched.
  const latest: Turn[] = []
  for (const turn of sorted) { const before = latest.at(-1); latest.push(before && before.endMs >= turn.endMs ? before : turn) }
  function speakerAt(start: number, end: number, previous: number | undefined): number {
    let low = 0, high = sorted.length
    while (low < high) { const middle = (low + high) >>> 1; if (latest[middle].endMs <= start) low = middle + 1; else high = middle }
    const heard = new Map<number, number>()
    let next = low
    for (; next < sorted.length && sorted[next].startMs < end; next++) {
      const overlap = Math.min(end, sorted[next].endMs) - Math.max(start, sorted[next].startMs)
      if (overlap > 0) heard.set(sorted[next].speaker, (heard.get(sorted[next].speaker) ?? 0) + overlap)
    }
    if (heard.size) {
      const most = Math.max(...heard.values())
      // While two people speak at once, the one who was speaking keeps the word.
      if (previous !== undefined && heard.get(previous) === most) return previous
      return [...heard].find(([, overlap]) => overlap === most)![0]
    }
    const before = latest[low - 1], after = sorted[next]
    return !after || (before && start - before.endMs <= after.startMs - end) ? before.speaker : after.speaker
  }
  let previous: number | undefined
  return segments.flatMap(segment => {
    const pieces: { speaker: number; words: Word[] }[] = []
    for (let i = 0; i < segment.words.length;) {
      let end = i + 1
      while (segment.words[end]?.join) end++
      const words = segment.words.slice(i, end)
      const speaker = speakerAt(words[0].startMs, Math.max(...words.map(word => word.endMs)), previous)
      if (pieces.at(-1)?.speaker === speaker) pieces.at(-1)!.words.push(...words)
      else pieces.push({ speaker, words })
      previous = speaker
      i = end
    }
    return pieces.map(({ speaker, words }, i) => ({
      // The first word names a split piece, so its ID stays unique however often a segment is split.
      id: i ? `${words[0].id}:split` : segment.id,
      startMs: i ? words[0].startMs : segment.startMs,
      endMs: i === pieces.length - 1 ? segment.endMs : Math.max(...words.map(word => word.endMs)),
      words, speakerId: speakerId(speaker),
    }))
  })
}
