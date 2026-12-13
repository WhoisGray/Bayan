import type { Transcript, TextVersion, Word } from './index.ts'
import { findDictionaryMatches, type DictionaryEntry } from './dictionary.ts'
import { normalizeText, NORMALIZATION_VERSION, type NormalizationOptions } from './normalization.ts'

export interface DisplayUnit {
  id: string
  text: string
  sourceIds: string[]
  startMs: number
  endMs: number
  join: boolean
  edited: boolean
  provenance: 'original' | 'normalized' | 'dictionary'
  entryId?: string
}
export interface DisplaySegment { id: string; startMs: number; endMs: number; units: DisplayUnit[]; speakerId?: string }
export interface DisplayProjection { segments: DisplaySegment[]; normalizationVersion: number }
export interface DisplayEdit { sourceIds: string[]; text: string }
export interface ProjectionOptions { normalization: boolean; dictionary: boolean; options: NormalizationOptions; entries: readonly DictionaryEntry[]; edits: readonly DisplayEdit[] }

const technical = /(?:https?:\/\/|www\.|@|\/|\\|`|\b(?:\d{1,3}\.){3}\d{1,3}\b|[A-Za-z][\w-]*[._][\w.-]*)/u

/** Derive display units without changing the recognizer's words or timing. */
export function projectTranscript(transcript: Transcript, version: TextVersion, config: ProjectionOptions): DisplayProjection {
  const segments: DisplaySegment[] = transcript.segments.map(s => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, units: [], ...(s.speakerId === undefined ? {} : { speakerId: s.speakerId }) }))
  const flattened = transcript.segments.flatMap((s, segment) => s.words.map(word => ({ word, segment })))
  const indexById = new Map(flattened.map((item, i) => [item.word.id, i]))
  const edits = new Map<number, { end: number; text: string }>()
  if (version === 'edited') for (const edit of config.edits) {
    const start = indexById.get(edit.sourceIds[0]); if (start === undefined) continue
    if (edit.sourceIds.every((id, offset) => flattened[start + offset]?.word.id === id)) edits.set(start, { end: start + edit.sourceIds.length, text: edit.text })
  }
  const dictionaryMatches = new Map<number, { end: number; text: string; entryId: string }>()
  if (version !== 'original' && config.dictionary && config.entries.length) {
    const normalizedEntries = config.entries.map(entry => ({ ...entry, spoken: config.normalization ? normalizeText(entry.spoken, { ...config.options, digits: 'preserve', mode: 'developer' }) : entry.spoken }))
    let groupStart = 0
    while (groupStart < flattened.length) {
      let groupEnd = groupStart + 1
      while (groupEnd < flattened.length) {
        const prev = flattened[groupEnd - 1], next = flattened[groupEnd]
        if (/[.!?؟\n]$/.test(prev.word.text) || (next.segment !== prev.segment && (next.word.startMs - prev.word.endMs > 1000 || transcript.segments[next.segment].speakerId !== transcript.segments[prev.segment].speakerId))) break
        groupEnd++
      }
      const words = flattened.slice(groupStart, groupEnd).map(item => config.normalization ? normalizeText(item.word.text, config.options) : item.word.text)
      const offsets: { start: number; end: number }[] = []
      let text = ''
      words.forEach((word, i) => { if (i && !flattened[groupStart + i].word.join) text += ' '; const start = text.length; text += word; offsets.push({ start, end: text.length }) })
      const locate = (position: number) => {
        let low = 0, high = offsets.length
        while (low < high) { const mid = (low + high) >>> 1; if (offsets[mid].end <= position) low = mid + 1; else high = mid }
        return low < offsets.length && offsets[low].start <= position ? low : -1
      }
      for (const match of findDictionaryMatches(text, normalizedEntries)) {
        const first = locate(match.start)
        const last = locate(match.end - 1)
        if (first < 0 || last < first || words.slice(first, last + 1).some(word => technical.test(word))) continue
        const start = groupStart + first, end = groupStart + last + 1
        if ([...edits].some(([i, edit]) => i < end && edit.end > start)) continue
        dictionaryMatches.set(start, { end, text: text.slice(offsets[first].start, match.start) + match.replacement + text.slice(match.end, offsets[last].end), entryId: match.entryId })
      }
      groupStart = groupEnd
    }
  }
  for (let i = 0; i < flattened.length;) {
    const item = flattened[i], edit = edits.get(i), match = edit ? undefined : dictionaryMatches.get(i)
    const end = edit?.end ?? match?.end ?? i + 1
    const source = flattened.slice(i, end).map(entry => entry.word)
    const raw = item.word.text
    const text = edit?.text ?? match?.text ?? (version !== 'original' && config.normalization ? normalizeText(raw, config.options) : raw)
    const unit: DisplayUnit = { id: JSON.stringify(source.map((word: Word) => word.id)), text, sourceIds: source.map(word => word.id), startMs: Math.min(...source.map(word => word.startMs)), endMs: Math.max(...source.map(word => word.endMs)), join: !!item.word.join || (version !== 'original' && config.normalization && /^[,،;؛.!?؟]/u.test(text)), edited: !!edit, provenance: match ? 'dictionary' : version !== 'original' && config.normalization ? 'normalized' : 'original', ...(match ? { entryId: match.entryId } : {}) }
    segments[item.segment].units.push(unit)
    i = end
  }
  return { segments, normalizationVersion: NORMALIZATION_VERSION }
}

export function displaySegmentText(segment: DisplaySegment): string {
  return segment.units.map((unit, index) => `${index && !unit.join ? ' ' : ''}${unit.text}`).join('')
}
