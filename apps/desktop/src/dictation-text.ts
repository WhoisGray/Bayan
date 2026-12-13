import { buildTranscript, type RawWord, type Segment } from '../../../packages/transcript-utils/index.ts'
import { displaySegmentText, projectTranscript, type ProjectionOptions } from '../../../packages/transcript-utils/projection.ts'

/** Applies Smart Text and the dictionary. Segments share one line, because a line break can submit a form. */
export function dictationText(groups: RawWord[][], options: Omit<ProjectionOptions, 'edits'>): { text: string; segments: Segment[] } {
  const transcript = buildTranscript(groups)
  const projection = projectTranscript(transcript, 'normalized', { ...options, edits: [] })
  return { segments: transcript.segments, text: projection.segments.map(displaySegmentText).filter(Boolean).join(' ') }
}

const MODIFIER_KEYS = ['Control', 'Alt', 'Shift', 'Meta']
type Keys = Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>
/** The pressed combination in the form Rust parses, or undefined while only modifiers are down. */
export function shortcutFromKeys(event: Keys): string | undefined {
  if (!event.code || MODIFIER_KEYS.includes(event.key)) return
  return [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Super', event.code].filter(Boolean).join('+')
}
export function shortcutLabel(shortcut: string, mac: boolean): string {
  const names: Record<string, string> = mac ? { Control: '⌃', Alt: '⌥', Shift: '⇧', Super: '⌘' } : { Control: 'Ctrl', Super: 'Super' }
  return shortcut.split('+').map(part => names[part] ?? part.replace(/^(?:Key|Digit)(?=.$)/, '')).join(mac ? ' ' : ' + ')
}
