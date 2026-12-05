import { segmentText, type TextVersion, type Transcript } from './index.ts'

export interface TranscriptSearchResult {
  segmentId: string
  startMs: number
  endMs: number
  text: string
}

/**
 * Find matching segments in transcript order, retaining their original audio intervals.
 * Matching is literal, Unicode-normalized and case-insensitive; it does not span segments.
 * The returned text is unchanged and corresponds to the requested text version.
 */
export function searchTranscript(
  transcript: Transcript,
  query: string,
  options: { version?: TextVersion; limit?: number } = {},
): TranscriptSearchResult[] {
  const limit = options.limit ?? 100
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new RangeError('Search limit must be an integer between 1 and 1000')
  }
  const needle = query.trim().normalize('NFC').toLowerCase()
  if (!needle) return []
  const results: TranscriptSearchResult[] = []
  for (const segment of transcript.segments) {
    const text = segmentText(segment, options.version ?? 'original')
    if (text.normalize('NFC').toLowerCase().includes(needle)) {
      results.push({ segmentId: segment.id, startMs: segment.startMs, endMs: segment.endMs, text })
      if (results.length === limit) break
    }
  }
  return results
}
