import type { Segment, TextVersion, Transcript } from './index.ts'
import { projectTranscript, type DisplayProjection, type ProjectionOptions } from './projection.ts'

type Snapshot = { source: Segment; id: string; start: number; end: number; length: number; first: string | undefined; last: string | undefined }

/**
 * Reuses an unchanged prefix of append-only ASR segments. `revision` must change
 * whenever dictionary, options or edits change. Previously committed segment
 * objects and words must not be mutated; replacing a segment is supported.
 */
export class IncrementalProjector {
  private snapshots: Snapshot[] = []
  private result: DisplayProjection | undefined
  private version: TextVersion | undefined
  private revision: unknown

  clear(): void { this.snapshots = []; this.result = undefined; this.version = undefined; this.revision = undefined }

  project(transcript: Transcript, version: TextVersion, config: ProjectionOptions, revision: unknown): DisplayProjection {
    const segments = transcript.segments
    const old = this.result
    let common = 0
    if (old && this.version === version && Object.is(this.revision, revision)) {
      while (common < segments.length && common < this.snapshots.length) {
        const segment = segments[common], saved = this.snapshots[common]
        if (segment !== saved.source || segment.id !== saved.id || segment.startMs !== saved.start || segment.endMs !== saved.end || segment.words.length !== saved.length || segment.words[0]?.id !== saved.first || segment.words.at(-1)?.id !== saved.last) break
        common++
      }
      if (common === segments.length && common === this.snapshots.length) return old
    }

    let result: DisplayProjection
    if (!old || common === 0) result = projectTranscript(transcript, version, config)
    else {
      // A new phrase can only reach back as far as its spoken string, plus a
      // boundary character. Fourfold slack covers conservative normalization.
      const lookback = config.dictionary && version !== 'original'
        ? 4 * Math.max(0, ...config.entries.filter(entry => entry.enabled).map(entry => entry.spoken.length)) + 4 : 1
      let cutSegment = common - 1, cutWord = segments[cutSegment].words.length, chars = 0
      while (cutSegment >= 0 && chars < lookback) {
        if (cutWord === 0) { cutSegment--; if (cutSegment >= 0) cutWord = segments[cutSegment].words.length; continue }
        const word = segments[cutSegment].words[--cutWord]
        chars += word.text.length + (word.join ? 0 : 1)
      }
      if (cutSegment < 0) { cutSegment = 0; cutWord = 0 }
      // Begin at a prior display-unit boundary so a previously selected phrase
      // or manual edit cannot be split. Also keep joined source words together.
      let moved: boolean
      do {
        const beforeSegment = cutSegment, beforeWord = cutWord
        const precedingIds = new Set<string>()
        for (let s = 0; s <= cutSegment; s++) for (let w = 0; w < (s === cutSegment ? cutWord : segments[s].words.length); w++) precedingIds.add(segments[s].words[w].id)
        for (const segment of old.segments) for (const unit of segment.units) {
          if (unit.sourceIds.some(id => precedingIds.has(id)) && unit.sourceIds.some(id => !precedingIds.has(id))) {
            const first = unit.sourceIds[0]
            for (let s = 0; s <= cutSegment; s++) { const w = segments[s].words.findIndex(word => word.id === first); if (w >= 0) { cutSegment = s; cutWord = w; break } }
          }
        }
        while (segments[cutSegment].words[cutWord]?.join && (cutWord > 0 || cutSegment > 0)) {
          if (cutWord > 0) cutWord--
          else { cutSegment--; cutWord = segments[cutSegment].words.length; if (cutWord) cutWord-- }
        }
        moved = cutSegment !== beforeSegment || cutWord !== beforeWord
      } while (moved)
      const tail = segments.slice(cutSegment).map((segment, index) => index ? segment : { ...segment, words: segment.words.slice(cutWord) })
      const projected = projectTranscript({ segments: tail }, version, config)
      const keptIds = new Set(segments[cutSegment].words.slice(0, cutWord).map(word => word.id))
      const prefixUnits = old.segments[cutSegment].units.filter(unit => unit.sourceIds.every(id => keptIds.has(id)))
      projected.segments[0] = { ...projected.segments[0], units: [...prefixUnits, ...projected.segments[0].units] }
      result = { ...projected, segments: [...old.segments.slice(0, cutSegment), ...projected.segments] }
    }
    this.snapshots = segments.map(segment => ({ source: segment, id: segment.id, start: segment.startMs, end: segment.endMs, length: segment.words.length, first: segment.words[0]?.id, last: segment.words.at(-1)?.id }))
    this.result = result; this.version = version; this.revision = revision
    return result
  }
}
