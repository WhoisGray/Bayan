import { escapeVttText, exportTranscript, namedSegments, validateTranscript, vttVoice, type ExportFormat, type TextVersion, type Transcript } from './index.ts'
import { displaySegmentText, type DisplayProjection } from './projection.ts'
import { speakerOf, speakerPrefix } from './speakers.ts'

const time = (ms: number, separator: string) => {
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${separator}${String(ms % 1000).padStart(3, '0')}`
}
const cell = (value: string | number, delimiter: string) => {
  const text = String(value)
  return text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function exportProjection(raw: Transcript, projection: DisplayProjection, format: ExportFormat, version: TextVersion): string {
  validateTranscript(raw)
  if (version === 'original') return exportTranscript(raw, format, version)
  const segments = projection.segments.filter(segment => segment.units.length)
  if (format === 'json') return JSON.stringify({ ...raw, segments: namedSegments(raw), textVersion: version, projection }, null, 2) + '\n'
  if (format === 'csv' || format === 'tsv') {
    const delimiter = format === 'csv' ? ',' : '\t'
    const rows: (string | number)[][] = [['segment_id', 'word_id', 'start_ms', 'end_ms', 'text', 'timing_status', 'join', 'source_word_ids', 'provenance', 'dictionary_entry_id', 'speaker']]
    for (const segment of segments) for (const unit of segment.units) rows.push([segment.id, unit.id, unit.startMs, unit.endMs, unit.text, unit.edited ? 'needs-review' : 'original', String(unit.join), JSON.stringify(unit.sourceIds), unit.provenance, unit.entryId ?? '', speakerOf(raw.speakers, segment.speakerId)?.name ?? ''])
    return rows.map(row => row.map(value => cell(value, delimiter)).join(delimiter)).join('\r\n') + '\r\n'
  }
  if (format === 'txt' || format === 'md') return segments.map(segment => speakerPrefix(raw, segment.speakerId) + displaySegmentText(segment)).join('\n\n') + (segments.length ? '\n' : '')
  if (format === 'srt' || format === 'vtt') {
    const rawSegments = new Map(raw.segments.map(segment => [segment.id, segment]))
    const separator = format === 'srt' ? ',' : '.'
    const cues = segments.map((segment, i) => {
      const content = displaySegmentText(segment).replace(/[\r\n]+/g, ' ')
      if (!content.trim()) throw new Error('Subtitle cues must contain text')
      const end = Math.max(segment.endMs, ...segment.units.map(unit => unit.endMs))
      // Preserve the segment's original cue boundary unless earlier words were
      // consumed by a projection unit belonging to a previous segment.
      const rawSegment = rawSegments.get(segment.id)
      const firstWordRetained = rawSegment?.words[0] && segment.units[0].sourceIds.includes(rawSegment.words[0].id)
      const start = firstWordRetained ? segment.startMs : Math.max(segment.startMs, segment.units[0].startMs)
      const timing = `${time(start, separator)} --> ${time(end, separator)}`
      return format === 'srt' ? `${i + 1}\n${timing}\n${speakerPrefix(raw, segment.speakerId)}${content}` : `${timing}\n${vttVoice(raw, segment.speakerId)}${escapeVttText(content)}`
    })
    return (format === 'vtt' ? 'WEBVTT\n\n' : '') + cues.join('\n\n') + (cues.length ? '\n' : '')
  }
  throw new Error(`Unsupported export format: ${String(format)}`)
}
