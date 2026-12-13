import { invoke } from '@tauri-apps/api/core'
import { parseSessionParts } from '../../../packages/transcript-utils/snapshot-import.ts'
import { validateTranscript, type Segment } from '../../../packages/transcript-utils/index.ts'
import { summary } from './ai'
import { reactive, subscribe } from './react-store'
import { active, audio, committed, currentLanguage, displayEdits, edits, exportSelected, fileName, hasTranscript, isDesktop, language, restoreTranscript, sessionId, source, speakers, view, type Source } from './store'
import { t, type Key } from './i18n'

export type HistoryEntry = { id: string; title: string; source: Source | null; language: string | null; createdAtMs: number | null; durationMs: number | null; edited: boolean; summarized: boolean; excerpt: string }
type Summary = { text: string; truncated: boolean }
type SavedSession = { id: string; title: string; source: Source | null; language: string | null; segments: unknown; edits: unknown; speakers: unknown; summary: Summary | null }

const errors = {
  invalid_input: 'history_error_invalid_input', too_large: 'history_error_too_large', disabled: 'history_error_disabled', not_found: 'history_error_not_found',
  unsafe_location: 'history_error_unsafe_location', newer_version: 'history_error_newer_version', busy: 'history_error_busy', settings_failed: 'history_error_settings_failed',
  active: 'history_error_active',
} as const satisfies Record<string, Key>
export function historyErrorKey(error: unknown): Key {
  return typeof error === 'string' && Object.hasOwn(errors, error) ? errors[error as keyof typeof errors] : 'history_error_storage_failed'
}

/** `savedId` is the session on screen once it is in the database; `restored` means it was opened from there. */
export const history = reactive({ enabled: false, savedId: '', restored: false, error: '' as Key | '' })
export const PAGE = 50

const DELAY = 300
let seen = ''
/** The session to save when it finishes: only one that began while history was on. */
let wanted = ''
let inserting = ''
// What the last built update contained.
let savedEdits: object | undefined
let savedSpeakers: object | undefined
// The segments in the database. They are sent again only after a split or a change of speaker.
let savedSegments: object | undefined
let builtSegments: object | undefined
let savedSummary = ''
let pending: { id: string; revision: { segments: Segment[] | null } & Record<string, unknown> } | undefined
let timer: ReturnType<typeof setTimeout> | undefined
// One request at a time, so an update can never overtake the insert or a later update.
let queue: Promise<unknown> = Promise.resolve()
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work)
  queue = result.catch(() => {})
  return result
}

export async function loadHistory() {
  if (!isDesktop) return
  try { history.enabled = await invoke<boolean>('history_enabled') } catch { /* stays off */ }
}
export async function setHistoryEnabled(enabled: boolean) {
  await flush()
  await enqueue(() => invoke('history_set_enabled', { enabled }))
  history.enabled = enabled
}

function report(id: string, error: unknown) {
  if (sessionId.value !== id) return
  // Deleted elsewhere: keep the text on screen, but do not try to save it again.
  if (error === 'not_found') { history.savedId = ''; wanted = '' }
  history.error = historyErrorKey(error)
}

async function insert(id: string) {
  inserting = id
  try {
    // The same rule as when opening it again, so nothing is saved that could not be read back.
    const segments = committed.value
    validateTranscript({ segments })
    const spoken = [currentLanguage.value, language.value].find(value => value === 'fa' || value === 'en') ?? ''
    const session = {
      id, title: [...fileName.value.replace(/\p{Cc}/gu, ' ')].slice(0, 200).join(''), source: source.value, language: spoken,
      durationMs: Math.round(Math.max(audio.seconds * 1000, segments.reduce((end, segment) => Math.max(end, segment.endMs), 0))), segments, speakers: speakers.value,
    }
    await enqueue(() => invoke('history_save', { session }))
    if (sessionId.value === id) { savedEdits = undefined; savedSegments = builtSegments = segments; savedSummary = ''; history.error = ''; history.savedId = id }
  } catch (error) { wanted = ''; report(id, error) } finally { if (inserting === id) inserting = '' }
}

/** Saves a dictation as its own entry, apart from the session on screen. Rust also refuses while history is off. */
export async function saveDictation(segments: Segment[]) {
  if (!history.enabled || !segments.length) return
  validateTranscript({ segments })
  const session = { id: crypto.randomUUID(), title: t('dictation_history_title'), source: 'live', language: '', durationMs: segments.at(-1)!.endMs, segments }
  await enqueue(() => invoke('history_save', { session }))
}

function send() {
  clearTimeout(timer)
  timer = undefined
  const next = pending
  pending = undefined
  if (!next) return
  const { segments } = next.revision
  if (segments) savedSegments = segments
  void enqueue(() => invoke('history_update', next)).then(() => { if (sessionId.value === next.id) history.error = '' }, error => {
    if (segments && savedSegments === segments) savedSegments = undefined
    report(next.id, error)
  })
}
/** Writes waiting edits now and waits for every request. */
async function flush() { send(); await queue }

/** Runs after every store change: saves a finished session once, then its later edits and summaries. */
subscribe(() => {
  const id = sessionId.value
  if (id !== seen) { send(); seen = id; wanted = history.enabled ? id : ''; history.savedId = ''; history.restored = false; history.error = '' }
  if (!id || !history.enabled) return
  if (history.savedId !== id) {
    if (wanted === id && inserting !== id && !active.value && committed.value.length) void insert(id)
    return
  }
  const text = summary.id ? savedSummary : summary.text
  if (edits.value === savedEdits && speakers.value === savedSpeakers && committed.value === builtSegments && text === savedSummary) return
  savedEdits = edits.value; savedSpeakers = speakers.value; builtSegments = committed.value; savedSummary = text
  try {
    // The payload is built now, because a new session may replace the text before it is sent.
    pending = { id, revision: { edits: displayEdits(), editedText: exportSelected('txt', 'edited').trimEnd(), summary: text ? { text, truncated: summary.truncated } : null, segments: committed.value === savedSegments ? null : committed.value, speakers: speakers.value } }
  } catch (error) { report(id, error); return }
  clearTimeout(timer)
  timer = setTimeout(send, DELAY)
})

/** Tries again after an error, for the session on screen. */
export function retrySave() {
  history.error = ''
  savedEdits = undefined
  if (history.savedId !== sessionId.value) wanted = sessionId.value
}

export async function listHistory(query: string, offset: number): Promise<HistoryEntry[]> {
  await flush()
  return invoke<HistoryEntry[]>('history_list', { query, offset, limit: PAGE })
}

/** Shows a saved session in the editor. `confirmReplace` is asked when the current text would be lost. */
export async function openSession(id: string, confirmReplace: () => boolean | Promise<boolean>) {
  if (active.value) throw 'active'
  await flush()
  if (history.savedId !== id) {
    const kept = history.enabled && history.savedId !== '' && !history.error
    if (hasTranscript.value && !kept && !await confirmReplace()) return
    const saved = await invoke<SavedSession>('history_get', { id })
    const parts = parseSessionParts(saved.segments, saved.edits, saved.speakers)
    if (!parts.segments.length) throw 'storage_failed'
    if (active.value) throw 'active'
    restoreTranscript({ ...parts, id, source: saved.source, name: saved.title, language: saved.language ?? '' })
    if (saved.summary) Object.assign(summary, saved.summary)
    seen = id; wanted = ''; savedEdits = edits.value; savedSpeakers = speakers.value; savedSegments = builtSegments = committed.value; savedSummary = summary.text
    Object.assign(history, { savedId: id, restored: true, error: '' })
  }
  view.value = 'editor'
}
export async function renameSession(id: string, title: string) {
  await enqueue(() => invoke('history_rename', { id, title }))
}
export async function deleteSession(id: string) {
  await flush()
  await enqueue(() => invoke('history_delete', { id }))
  // The text stays on screen as an unsaved session that is not written back.
  if (history.savedId === id) { history.savedId = ''; wanted = '' }
}
