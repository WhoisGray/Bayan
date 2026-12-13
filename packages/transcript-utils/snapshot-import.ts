import { validateTranscript, type Segment } from './index.ts'
import { parseSpeakers, speakerOf, type Speakers } from './speakers.ts'

const MAX_BYTES = 16 * 1024 * 1024
const MAX_ITEMS = 100_000
const MAX_TEXT = 16_384
const MAX_ID = 256
// The current transcript compatibility path applies each edit over the whole transcript.
const MAX_EDITS = 100
const safeId = (v: unknown): v is string => {
  if (!text(v, MAX_ID) || v === '__proto__') return false
  try { return !Array.isArray(JSON.parse(v)) } catch { return true }
}
const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, limit: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= limit

/** Import only committed raw words and associated edits, never saved projections or audio. */
export function parseSessionSnapshot(json: string): { segments: Segment[]; edits: Record<string, string>; speakers: Speakers } {
  if (json.length > MAX_BYTES || new TextEncoder().encode(json).length > MAX_BYTES) throw new Error('Snapshot exceeds 16 MiB')
  const data: unknown = JSON.parse(json)
  if (!record(data) || data.format !== 'bayan-session-snapshot' || data.version !== 1 || data.timing !== 'estimated' || data.timeUnit !== 'milliseconds' || !record(data.committed) || !Array.isArray(data.committed.segments) || !Array.isArray(data.edits)) throw new Error('Invalid snapshot schema')
  if (data.edits.length > MAX_EDITS) throw new Error('Snapshot has too many items')
  return parseSessionParts(data.committed.segments, data.edits, data.committed.speakers)
}

/** Checks raw words and the edits that refer to them, wherever they were stored. */
export function parseSessionParts(rawSegments: unknown, rawEdits: unknown, rawSpeakers?: unknown): { segments: Segment[]; edits: Record<string, string>; speakers: Speakers } {
  if (!Array.isArray(rawSegments) || !Array.isArray(rawEdits)) throw new Error('Invalid session')
  if (rawSegments.length > MAX_ITEMS || rawEdits.length > MAX_ITEMS) throw new Error('Session has too many items')
  const speakers = parseSpeakers(rawSpeakers)
  const ids = new Map<string, number>()
  let count = 0
  const segments: Segment[] = rawSegments.map((s: unknown) => {
    if (!record(s) || !text(s.id, MAX_ID) || !Array.isArray(s.words) || !s.words.length || typeof s.startMs !== 'number' || typeof s.endMs !== 'number') throw new Error('Invalid segment')
    const words = s.words.map((w: unknown) => {
      if (++count > MAX_ITEMS || !record(w) || !safeId(w.id) || !text(w.text, MAX_TEXT) || typeof w.startMs !== 'number' || typeof w.endMs !== 'number' || (w.join !== undefined && typeof w.join !== 'boolean')) throw new Error('Invalid word')
      ids.set(w.id, count - 1)
      return { id: w.id, text: w.text, startMs: w.startMs, endMs: w.endMs, ...(w.join === undefined ? {} : { join: w.join }) }
    })
    if (s.speakerId !== undefined && (typeof s.speakerId !== 'string' || !speakerOf(speakers, s.speakerId))) throw new Error('Invalid speaker reference')
    return { id: s.id, startMs: s.startMs, endMs: s.endMs, words, ...(s.speakerId === undefined ? {} : { speakerId: s.speakerId }) }
  })
  validateTranscript({ segments })
  const edits: Record<string, string> = Object.create(null)
  const used = new Set<string>()
  for (const edit of rawEdits) {
    if (!record(edit) || !Array.isArray(edit.sourceIds) || !edit.sourceIds.length || edit.sourceIds.length > MAX_ITEMS || !text(edit.text, MAX_TEXT) || !edit.text.trim()) throw new Error('Invalid edit')
    let previous = -1
    for (const id of edit.sourceIds) {
      if (!text(id, MAX_ID) || !ids.has(id) || used.has(id) || (previous !== -1 && ids.get(id)! !== previous + 1)) throw new Error('Invalid edit association')
      used.add(id); previous = ids.get(id)!
    }
    const key = edit.sourceIds.length === 1 ? edit.sourceIds[0] : JSON.stringify(edit.sourceIds)
    edits[key] = edit.text
  }
  return { segments, edits, speakers }
}

export const snapshotImportMaxBytes = MAX_BYTES
