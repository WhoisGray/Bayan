import { computed, reactive, ref, subscribe } from './react-store'
import { PcmPlayer } from './pcm-player'
import { resetSummary } from './ai'
import { createCaptionPublisher } from './caption-publisher'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { appendCommit, editWord, segmentPlainText, validateTranscript, type Segment, type TextVersion, type Transcript, type ExportFormat } from '../../../packages/transcript-utils/index.ts'
import { projectTranscript, type DisplayEdit, type DisplayUnit, type DisplayProjection } from '../../../packages/transcript-utils/projection.ts'
import { IncrementalProjector } from '../../../packages/transcript-utils/incremental-projection.ts'
import { exportProjection } from '../../../packages/transcript-utils/projection-export.ts'
import { assignSpeakers, cleanSpeakerName, MAX_SPEAKERS, speakerColor, speakerId, speakerOf, type Speakers, type Turn } from '../../../packages/transcript-utils/speakers.ts'
import { type DictionaryEntry } from '../../../packages/transcript-utils/dictionary.ts'
import { inspectDictionary, recoverDictionary, writeDictionary } from '../../../packages/transcript-utils/dictionary-recovery.ts'
import { normalizeText, type NormalizationOptions } from '../../../packages/transcript-utils/normalization.ts'
import { formatNumber, t } from './i18n'

export type Source = 'live' | 'system' | 'meeting' | 'file'
export type Word = { text: string; start: number; end: number; join: boolean; speakerId?: string }
type AsrEvent =
  | { type: 'commit'; words: Word[] }
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'language'; lang: string }
  | { type: 'eou'; at: number; p: number }
export type AsrStatus = { state: string; code?: string; message?: string }
type AsrMessage =
  | { type: 'start'; payload: { kind: Source; name?: string } }
  // `speaker` numbers the channels when each one is a person.
  | { type: 'event'; payload: AsrEvent; speaker?: number }
  | { type: 'notice'; payload: 'channels_joined' }
  | { type: 'status'; payload: AsrStatus }
  | { type: 'audio'; payload: { seconds: number; truncated: boolean; peaks: number[]; growing: boolean } }
  | { type: 'stats'; payload: RunStats }

/** A Fast mode run. `seconds` includes model loading and decoding. */
export type RunStats = { workers: number; seconds: number; audioSeconds: number; audioComplete: boolean }

function handleAsrMessage(message: AsrMessage) {
  if (message.type === 'start') {
    clearTranscript()
    sessionId.value = crypto.randomUUID()
    lastRun.value = null
    source.value = message.payload.kind
    fileName.value = message.payload.name ?? ''
  } else if (message.type === 'event') handleEvent(message.payload, message.speaker)
  else if (message.type === 'notice') notice.value = t('channels_joined')
  else if (message.type === 'status') status.value = message.payload
  else if (message.type === 'stats') lastRun.value = message.payload
  else if (message.type === 'audio') {
    if (message.payload.seconds > 0) Object.assign(audio, message.payload)
    else resetAudio()
  }
}
export type RuntimeInfo = { os: string; architecture: string; logicalCores: number; engineReady: boolean }
export type FfmpegStatus = { available: boolean; version: string | null }
export type View = 'home' | 'live' | 'files' | 'editor' | 'history' | 'settings' | 'about'

export type PersianFontId = 'vazirmatn' | 'estedad' | 'sahel' | 'shabnam' | 'samim' | 'parastoo' | 'gandom' | 'naskh'
/** `family` is the CSS family name declared in fonts.css. */
export const persianFonts: { id: PersianFontId; label: { fa: string; en: string }; family: string }[] = [
  { id: 'vazirmatn', label: { fa: 'وزیرمتن', en: 'Vazirmatn' }, family: 'Vazirmatn Variable' },
  { id: 'estedad', label: { fa: 'استعداد', en: 'Estedad' }, family: 'Estedad Variable' },
  { id: 'sahel', label: { fa: 'ساحل', en: 'Sahel' }, family: 'Sahel' },
  { id: 'shabnam', label: { fa: 'شبنم', en: 'Shabnam' }, family: 'Shabnam' },
  { id: 'samim', label: { fa: 'صمیم', en: 'Samim' }, family: 'Samim' },
  { id: 'parastoo', label: { fa: 'پرستو', en: 'Parastoo' }, family: 'Parastoo' },
  { id: 'gandom', label: { fa: 'گندم', en: 'Gandom' }, family: 'Gandom' },
  { id: 'naskh', label: { fa: 'نسخ (Noto Naskh Arabic)', en: 'Noto Naskh Arabic' }, family: 'Noto Naskh Arabic' },
]

type Settings = { glassMode: 'regular' | 'clear'; locale: 'fa' | 'en'; persianFont: PersianFontId; fontSize: number; textVersion: TextVersion; normalizationEnabled: boolean; dictionaryEnabled: boolean; writingMode: NormalizationOptions['mode']; digits: NormalizationOptions['digits']; fastFiles: boolean; fastWorkers: number; noiseReduction: boolean; onClose: 'ask' | 'background' | 'quit' }
/** Fast mode always has a worker count; the native side also limits it to the processor cores. */
const MAX_FAST_WORKERS = 64
const STORAGE_KEY = 'sttban.settings.v1'

function loadSettings(): Settings {
  const defaults: Settings = {
    locale: typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('fa') ? 'fa' : 'en',
    glassMode: 'regular', persianFont: 'vazirmatn', fontSize: 18, textVersion: 'edited', normalizationEnabled: true, dictionaryEnabled: true, writingMode: 'general', digits: 'preserve', fastFiles: true, fastWorkers: 4, noiseReduction: false, onClose: 'ask',
  }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return {
      glassMode: saved.glassMode === 'clear' ? 'clear' : defaults.glassMode,
      locale: saved.locale === 'fa' || saved.locale === 'en' ? saved.locale : defaults.locale,
      persianFont: persianFonts.some(font => font.id === saved.persianFont) ? saved.persianFont : defaults.persianFont,
      fontSize: Number.isFinite(saved.fontSize) ? Math.min(32, Math.max(14, Math.round(saved.fontSize))) : defaults.fontSize,
      textVersion: ['original', 'normalized', 'edited'].includes(saved.textVersion) ? saved.textVersion : defaults.textVersion,
      normalizationEnabled: typeof saved.normalizationEnabled === 'boolean' ? saved.normalizationEnabled : defaults.normalizationEnabled,
      dictionaryEnabled: typeof saved.dictionaryEnabled === 'boolean' ? saved.dictionaryEnabled : defaults.dictionaryEnabled,
      writingMode: ['general', 'chat', 'formal', 'developer'].includes(saved.writingMode) ? saved.writingMode : defaults.writingMode,
      digits: ['preserve', 'persian', 'english'].includes(saved.digits) ? saved.digits : defaults.digits,
      fastFiles: typeof saved.fastFiles === 'boolean' ? saved.fastFiles : defaults.fastFiles,
      fastWorkers: Number.isInteger(saved.fastWorkers) && saved.fastWorkers >= 1 && saved.fastWorkers <= MAX_FAST_WORKERS ? saved.fastWorkers : defaults.fastWorkers,
      noiseReduction: typeof saved.noiseReduction === 'boolean' ? saved.noiseReduction : defaults.noiseReduction,
      onClose: ['ask', 'background', 'quit'].includes(saved.onClose) ? saved.onClose : defaults.onClose,
    }
  } catch { return defaults }
}

export const settings = reactive<Settings>(loadSettings())
const dictionaryStorage = { getItem: (key: string) => localStorage.getItem(key), setItem: (key: string, value: string) => localStorage.setItem(key, value) }
export const dictionaryRecovery = ref(inspectDictionary(dictionaryStorage))
export const dictionaryEntries = ref<DictionaryEntry[]>(dictionaryRecovery.value.kind === 'ready' ? dictionaryRecovery.value.entries : [])
export function replaceDictionary(entries: DictionaryEntry[]) {
  if (dictionaryRecovery.value.kind !== 'ready') throw new Error('Saved dictionary could not be read; restore it before making changes')
  const valid = writeDictionary(dictionaryStorage, entries)
  dictionaryEntries.value = valid
  dictionaryRecovery.value = { kind: 'ready', entries: valid }
}
export function retryDictionary() {
  const state = inspectDictionary(dictionaryStorage)
  dictionaryRecovery.value = state
  if (state.kind !== 'ready') throw new Error('Saved dictionary could not be read')
  dictionaryEntries.value = state.entries
}
export function recoverSavedDictionary(mode: 'import' | 'backup' | 'reset', json?: string) {
  const valid = recoverDictionary(dictionaryStorage, dictionaryRecovery.value, mode, json)
  dictionaryEntries.value = valid
  dictionaryRecovery.value = { kind: 'ready', entries: valid }
}

/** Applies locale, direction and the chosen Persian font to the document. */
export function applySettings() {
  const root = document.documentElement
  root.lang = settings.locale
  root.dir = settings.locale === 'fa' ? 'rtl' : 'ltr'
  const font = persianFonts.find(item => item.id === settings.persianFont) ?? persianFonts[0]
  root.style.setProperty('--font-fa', `'${font.family}'`)
  root.style.setProperty('--transcript-size', `${settings.fontSize}px`)
}
let settingsSnapshot = JSON.stringify(settings)
subscribe(() => {
  const next = JSON.stringify(settings)
  if (next === settingsSnapshot) return
  settingsSnapshot = next
  applySettings()
  try { localStorage.setItem(STORAGE_KEY, next) } catch { /* storage may be unavailable */ }
})

export const view = ref<View>('home')
export const isDesktop = isTauri()
/** Tells the native side, which keeps this setting because dictation starts there from the shortcut. */
export function syncNoiseReduction() {
  let sent: boolean | undefined
  const send = () => {
    if (!isDesktop || sent === settings.noiseReduction) return
    sent = settings.noiseReduction
    invoke('set_noise_reduction', { enabled: sent }).catch(error => console.error('Noise reduction could not be set:', error))
  }
  send()
  return subscribe(send)
}

export const language = ref('auto')
/** Transcribe each channel of a stereo file as one person. */
export const channelSpeakers = ref(false)
/** How the last Fast mode file ran, until another session starts. */
export const lastRun = ref<RunStats | null>(null)
export const runtime = ref<RuntimeInfo | null>(null)
export const ffmpeg = ref<FfmpegStatus | null>(null)
export const status = ref<AsrStatus>({ state: 'idle' })
export const operation = ref(false)
export const notice = ref('')
export const currentLanguage = ref('')
export const committed = ref<Segment[]>([])
export const partial = ref<Word[]>([])
export const fileName = ref('')
export const source = ref<Source | null>(null)
/** The kind of session `status` is about. It differs from `source` until a new session replaces the transcript. */
const statusSource = ref<Source | null>(null)
export const statusOwner = computed(() => statusSource.value ?? source.value)
/** Identifies the transcript on screen from its start until it is cleared or replaced. */
export const sessionId = ref('')
/** Corrections made in the editor, keyed by word id. The original words are never modified. */
export const edits = ref<Record<string, string>>({})
/** Names and colors by speaker ID. Segments refer to them, so a rename changes one entry. */
export const speakers = ref<Speakers>({})
/** True when the speakers come from separate channels, so there is nothing to detect. */
export const separateChannels = ref(false)
// A snapshot holds only what one step changed: corrections, or speakers and the segments
// that refer to them. It never changes the underlying ASR words.
type Snapshot = { edits?: Record<string, string>; speakers?: Speakers; segments?: Segment[] }
const EDIT_HISTORY_LIMIT = 50
let undoEdits: Snapshot[] = []
let redoEdits: Snapshot[] = []
export const canUndoEdit = ref(false)
export const canRedoEdit = ref(false)
function updateEditHistoryFlags() {
  canUndoEdit.value = undoEdits.length > 0
  canRedoEdit.value = redoEdits.length > 0
}
function applyEditSnapshot(next: Record<string, string>) {
  const current = edits.value
  const keys = Object.keys(current)
  if (keys.length === Object.keys(next).length && keys.every(key => current[key] === next[key])) return
  change({ edits: next })
}
/** Applies a snapshot and returns the one that reverses it. */
function swap(next: Snapshot): Snapshot {
  const previous: Snapshot = {}
  if (next.edits) { previous.edits = { ...edits.value }; edits.value = next.edits }
  if (next.speakers) { previous.speakers = speakers.value; speakers.value = next.speakers }
  if (next.segments) { previous.segments = committed.value; committed.value = next.segments }
  return previous
}
function change(next: Snapshot) {
  undoEdits.push(swap(next))
  if (undoEdits.length > EDIT_HISTORY_LIMIT) undoEdits.shift()
  redoEdits = []
  updateEditHistoryFlags()
}
export function undoDisplayEdit() {
  const previous = undoEdits.pop()
  if (previous) redoEdits.push(swap(previous))
  updateEditHistoryFlags()
}
export function redoDisplayEdit() {
  const next = redoEdits.pop()
  if (next) undoEdits.push(swap(next))
  updateEditHistoryFlags()
}

// Speakers change only between recordings: new words are added to the same list meanwhile.
export function renameSpeaker(id: string, name: string) {
  const speaker = speakerOf(speakers.value, id), clean = cleanSpeakerName(name)
  if (active.value || !speaker || !clean || clean === speaker.name) return
  change({ speakers: { ...speakers.value, [id]: { ...speaker, name: clean } } })
}
const newSpeaker = (number: number) => ({ name: `${t('speaker')} ${formatNumber(number + 1)}`, color: speakerColor(number) })
/** Gives one segment to another speaker, or to a new one without `id`. */
export function setSegmentSpeaker(segmentId: string, id?: string) {
  let next = speakers.value
  if (id === undefined) {
    let number = 0
    while (speakerOf(next, speakerId(number))) number++
    if (number >= MAX_SPEAKERS) return
    id = speakerId(number)
    next = { ...next, [id]: newSpeaker(number) }
  }
  if (active.value || !speakerOf(next, id) || !committed.value.some(segment => segment.id === segmentId && segment.speakerId !== id)) return
  change({ speakers: next, segments: committed.value.map(segment => segment.id === segmentId ? { ...segment, speakerId: id } : segment) })
}
/** Gives everything `from` said to `into` and removes `from`. */
export function mergeSpeakers(from: string, into: string) {
  if (active.value || from === into || !speakerOf(speakers.value, from) || !speakerOf(speakers.value, into)) return
  const { [from]: _, ...rest } = speakers.value
  change({ speakers: rest, segments: committed.value.map(segment => segment.speakerId === from ? { ...segment, speakerId: into } : segment) })
}
/** Replaces all speakers with the ones found in the audio. */
export function applyTurns(turns: readonly Turn[]) {
  if (active.value || !turns.length || !committed.value.length) return
  const segments = assignSpeakers(committed.value, turns)
  const found = [...new Set(turns.map(turn => turn.speaker))].filter(number => segments.some(segment => segment.speakerId === speakerId(number)))
  change({ speakers: Object.fromEntries(found.map(number => [speakerId(number), newSpeaker(number)])), segments })
}

export const active = computed(() => operation.value || ['loading', 'recording', 'processing', 'stopping'].includes(status.value.state))
export const isRecording = computed(() => status.value.state === 'recording')

/** The committed transcript as validated, timed segments, with the user's edits applied. */
let cachedSegments: Segment[] | undefined
let cachedCount = -1
let cachedEdits: Record<string, string> | undefined
let cachedTranscript: Transcript = { segments: [] }
export const transcript = computed<Transcript>(() => {
  if (cachedSegments === committed.value && cachedCount === committed.value.length && cachedEdits === edits.value) return cachedTranscript
  cachedSegments = committed.value
  cachedCount = committed.value.length
  cachedEdits = edits.value
  let built: Transcript = { segments: committed.value }
  for (const [id, text] of Object.entries(edits.value)) {
    try { built = editWord(built, id, text) } catch { /* the word no longer exists */ }
  }
  cachedTranscript = built
  return cachedTranscript
})

export function displayEdits(): DisplayEdit[] {
  return Object.entries(edits.value).map(([id, text]) => {
    let sourceIds = [id]
    try { const parsed = JSON.parse(id); if (Array.isArray(parsed) && parsed.every(value => typeof value === 'string')) sourceIds = parsed } catch { /* legacy word id */ }
    return { sourceIds, text }
  })
}
function projectionOptions() {
  return { normalization: settings.normalizationEnabled, dictionary: settings.dictionaryEnabled, options: { mode: settings.writingMode, digits: settings.digits }, entries: dictionaryEntries.value, edits: displayEdits() }
}
let projectedKey = ''
let projectedSegments: Segment[] | undefined
let projectedEdits: Record<string, string> | undefined
let projectedEntries: DictionaryEntry[] | undefined
let projectionCache = new Map<TextVersion, DisplayProjection>()
let projectionRevision = 0
const projectors = new Map<TextVersion, IncrementalProjector>()
const liveProjectors = new Map<TextVersion, IncrementalProjector>()
function projectorFor(map: Map<TextVersion, IncrementalProjector>, version: TextVersion) {
  let projector = map.get(version)
  if (!projector) { projector = new IncrementalProjector(); map.set(version, projector) }
  return projector
}
export function projectionFor(version: TextVersion): DisplayProjection {
  const key = `${settings.normalizationEnabled}:${settings.dictionaryEnabled}:${settings.writingMode}:${settings.digits}`
  if (projectedKey !== key || projectedSegments !== committed.value || projectedEdits !== edits.value || projectedEntries !== dictionaryEntries.value) {
    projectedKey = key; projectedSegments = committed.value; projectedEdits = edits.value; projectedEntries = dictionaryEntries.value; projectionCache = new Map(); projectionRevision++
  }
  const result = projectorFor(projectors, version).project({ segments: committed.value }, version, projectionOptions(), projectionRevision)
  projectionCache.set(version, result)
  return result
}
export function setDisplayEdit(unit: DisplayUnit, text: string) {
  const next = { ...edits.value }
  const key = unit.sourceIds.length === 1 ? unit.sourceIds[0] : JSON.stringify(unit.sourceIds)
  for (const oldKey of Object.keys(next)) {
    let ids = [oldKey]
    try { const parsed = JSON.parse(oldKey); if (Array.isArray(parsed)) ids = parsed } catch { /* legacy word id */ }
    if (ids.some(id => unit.sourceIds.includes(id))) delete next[oldKey]
  }
  if (text.trim()) next[key] = text.trim(); else delete next[key]
  applyEditSnapshot(next)
}
export function clearDisplayEdits() { applyEditSnapshot({}) }
export function projectedPartial(): string {
  const text = segmentPlainText(partial.value)
  return settings.textVersion !== 'original' && settings.normalizationEnabled ? normalizeText(text, { mode: settings.writingMode, digits: settings.digits }) : text
}
/** Provisional words are projected together with committed words without altering either. */
let liveBase: DisplayProjection | undefined
let livePartial: Word[] | undefined
let liveResult: DisplayProjection | undefined
export function liveProjection(version: TextVersion): DisplayProjection {
  const base = projectionFor(version)
  if (!partial.value.length) { liveBase = undefined; livePartial = undefined; liveResult = undefined; return base }
  if (base === liveBase && partial.value === livePartial && liveResult) return liveResult
  const raw = { segments: withPartial() }
  liveBase = base; livePartial = partial.value
  return liveResult = projectorFor(liveProjectors, version).project(raw, version, projectionOptions(), projectionRevision)
}
/** Committed segments followed by the provisional words of each speaker. */
function withPartial(): Segment[] {
  const segments = [...committed.value]
  for (const id of new Set(partial.value.map(word => word.speakerId))) appendCommit(segments, partial.value.filter(word => word.speakerId === id), id)
  return segments
}
const transcriptOf = (segments: Segment[]): Transcript => Object.keys(speakers.value).length ? { segments, speakers: speakers.value } : { segments }
export function exportSelected(format: ExportFormat, version: TextVersion, includePartial = false): string {
  if (!includePartial || !partial.value.length) return exportProjection(transcriptOf(committed.value), projectionFor(version), format, version)
  const raw = transcriptOf(withPartial())
  return exportProjection(raw, projectTranscript(raw, version, projectionOptions()), format, version)
}
/** Export a text snapshot, not a restorable project or audio backup. */
export function exportSessionSnapshot(): string {
  const raw = transcriptOf(committed.value)
  // Validate the committed timeline with the same rules as other exports.
  validateTranscript(raw)
  // JSON would silently turn NaN and Infinity into null, corrupting the saved timeline.
  // Keep provisional words separate and reject malformed estimates rather than repairing them.
  for (const word of partial.value) {
    if (typeof word.text !== 'string' || typeof word.join !== 'boolean' ||
        !Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start < 0 || word.end < word.start) {
      throw new Error('Invalid provisional word or estimated timing')
    }
  }
  return JSON.stringify({
    format: 'bayan-session-snapshot', version: 1,
    timing: 'estimated', timeUnit: 'milliseconds',
    source: source.value,
    committed: raw,
    edits: projectionOptions().edits,
    projections: { normalized: projectionFor('normalized'), edited: projectionFor('edited') },
    provisional: { timeUnit: 'seconds', timing: 'estimated', words: partial.value },
  }, null, 2) + '\n'
}
export const hasTranscript = computed(() => committed.value.length > 0 || partial.value.length > 0)

/** Playback of the audio the recognizer heard; its timeline matches the word times. */
export const audio = reactive({ seconds: 0, growing: false, truncated: false, peaks: [] as number[], playing: false, time: 0, rate: 1 })
const player = new PcmPlayer(start => invoke<ArrayBuffer>('session_audio', { start }),
  () => audio.seconds, () => audio.growing, time => { audio.time = time }, error => {
    audio.playing = false
    player.stop()
    if (error) notice.value = String(error)
  })

export function resetAudio() {
  player.stop()
  Object.assign(audio, { seconds: 0, growing: false, truncated: false, peaks: [], playing: false, time: 0 })
}

export function togglePlay() {
  if (!audio.seconds) return
  if (audio.playing) { player.stop(); audio.playing = false }
  else seek(audio.time >= audio.seconds ? 0 : audio.time, true)
}
export function seek(seconds: number, play = false) {
  if (!audio.seconds) return
  audio.time = Math.min(Math.max(0, seconds), audio.seconds)
  if (play || audio.playing) {
    audio.playing = true
    void player.play(audio.time, audio.rate)
  }
}
export function setRate(rate: number) {
  audio.rate = rate
  if (audio.playing) seek(audio.time)
}
/** True while playback is inside [startMs, endMs). */
export function isPlayingAt(startMs: number, endMs: number) {
  const ms = audio.time * 1000
  return audio.seconds > 0 && ms >= startMs && ms < endMs
}

export function clearTranscript() {
  sessionId.value = ''
  committed.value = []; partial.value = []; edits.value = {}; speakers.value = {}; separateChannels.value = false; currentLanguage.value = ''; notice.value = ''
  undoEdits = []; redoEdits = []; updateEditHistoryFlags()
  cachedSegments = undefined; cachedCount = -1; cachedEdits = undefined; cachedTranscript = { segments: [] }
  projectedSegments = undefined; projectedEdits = undefined; projectedEntries = undefined; projectionCache.clear()
  for (const projector of [...projectors.values(), ...liveProjectors.values()]) projector.clear()
  projectors.clear(); liveProjectors.clear()
  liveBase = undefined; livePartial = undefined; liveResult = undefined
  resetAudio()
  resetSummary()
}

/** Shows a saved transcript. Its audio was never stored, so there is no playback. */
export function restoreTranscript(saved: { id: string; source: Source | null; name: string; language: string; segments: Segment[]; edits: Record<string, string>; speakers: Speakers }) {
  clearTranscript()
  sessionId.value = saved.id; source.value = saved.source; fileName.value = saved.name; currentLanguage.value = saved.language
  committed.value = saved.segments; edits.value = saved.edits; speakers.value = saved.speakers
}

export function handleEvent(event: AsrEvent, speaker?: number) {
  const id = speaker === undefined ? undefined : speakerId(speaker)
  if (event.type === 'commit') {
    if (id !== undefined && !speakerOf(speakers.value, id)) {
      separateChannels.value = true
      speakers.value = { ...speakers.value, [id]: { ...newSpeaker(speaker!), ...(source.value === 'meeting' ? { name: t(speaker ? 'speaker_others' : 'speaker_me') } : {}) } }
    }
    appendCommit(committed.value, event.words, id)
    partial.value = id === undefined ? [] : partial.value.filter(word => word.speakerId !== id)
  } else if (event.type === 'partial') {
    const words = [...event.open, ...event.tail]
    partial.value = id === undefined ? words : [...partial.value.filter(word => word.speakerId !== id), ...words.map(word => ({ ...word, speakerId: id }))]
  }
  else if (event.type === 'language') currentLanguage.value = event.lang
}

export const question = reactive({ open: false, title: '', message: '', yes: '', no: '' })
let resolveQuestion = (_yes: boolean) => {}
/**
 * Asks in the app's own dialog (App.tsx). `window.confirm` answers false at once in the macOS webview,
 * and the system pop-up reported OK for a cancelled question. The app keeps running while the question
 * is open, so callers check `active` again after the answer.
 */
export function ask(title: string, message: string, yes = '', no = ''): Promise<boolean> {
  answerQuestion(false)
  return new Promise(resolve => {
    resolveQuestion = resolve
    Object.assign(question, { open: true, title, message, yes, no })
  })
}
export function answerQuestion(yes: boolean) {
  question.open = false
  resolveQuestion(yes)
}

/** The window's close button: quit, or keep running behind the menu-bar or tray icon. Escape keeps it running. */
export async function closeRequested() {
  const quit = settings.onClose === 'ask' ? await ask(t('close_title'), t('close_body'), t('tray_quit'), t('close_background')) : settings.onClose === 'quit'
  await invoke('close_main', { quit })
}

/** Clears the transcript on screen after the user agrees. */
export async function askToClear() {
  if (await ask(t('clear_title'), t('clear_confirm')) && !active.value) clearTranscript()
}

function confirmReplace(file: boolean): Promise<boolean> {
  if (!file) return ask(t('replace_title'), t('replace_confirm'))
  const fa = settings.locale === 'fa'
  return ask(fa ? 'فایل جدید' : 'New file', fa
    ? 'با انتخاب فایل جدید، متن، ویرایش‌ها و صدای جلسهٔ فعلی پاک می‌شوند. پیش از ادامه خروجی بگیرید. اگر انتخاب فایل را لغو کنید، جلسهٔ فعلی باقی می‌ماند. ادامه می‌دهید؟'
    : 'Selecting a new file will replace the current transcript, edits and session audio. Export anything you need first. Cancelling the file picker keeps the current session. Continue?')
}

const sources = { start_recording: 'live', start_system: 'system', start_meeting: 'meeting', transcribe_file: 'file' } as const
export async function action(command: 'start_recording' | 'start_system' | 'start_meeting' | 'stop_recording' | 'transcribe_file') {
  if (!isDesktop || operation.value) return
  if (!listenersReady) {
    if (!started && status.value.state === 'error') await start()
    if (!listenersReady || operation.value) return
  }
  if (command !== 'stop_recording') {
    if (active.value) return
    if ((hasTranscript.value || audio.seconds > 0) && !await confirmReplace(command === 'transcribe_file')) return
    // A second click or a dictation can start something while the question is open.
    if (operation.value || active.value) return
    statusSource.value = sources[command]
  }
  notice.value = ''
  operation.value = true
  try {
    if (command === 'start_system') widgetPending.value = true
    if (command === 'stop_recording') await invoke(command)
    else {
      const current = generation
      const sequence = ++channelSequence
      const channel = new Channel<AsrMessage>()
      let activated = false
      channel.onmessage = message => {
        if (generation !== current || sequence < activeChannelSequence) return
        if (message.type === 'start') { activeChannelSequence = sequence; activated = true }
        if (activated || message.type === 'status') handleAsrMessage(message)
      }
      await invoke(command, { language: language.value, channel, ...(command === 'transcribe_file' ? { channels: channelSpeakers.value, workers: settings.fastFiles ? settings.fastWorkers : 0 } : {}) })
    }
  } catch (error) {
    status.value = { state: 'error', code: 'error', message: String(error) }
  } finally { operation.value = false; widgetPending.value = false }
}

export type Target = 'original' | 'fa' | 'en'
function savedTarget(): Target {
  try {
    const value = localStorage.getItem('sttban.caption.target')
    return value === 'en' || value === 'fa' ? value : 'original'
  } catch { return 'original' }
}
export const captionTarget = ref<Target>(savedTarget())
let savedCaptionTarget = captionTarget.value
subscribe(() => {
  if (captionTarget.value === savedCaptionTarget) return
  savedCaptionTarget = captionTarget.value
  try { localStorage.setItem('sttban.caption.target', savedCaptionTarget) } catch { /* storage may be unavailable */ }
})
const widgetPending = ref(false)
const captionState = computed(() => ({
  text: source.value === 'system' ? segmentPlainText(partial.value).slice(-1800) : '',
  committed: source.value === 'system' ? segmentPlainText(committed.value.at(-1)?.words ?? []).slice(-1800) : '',
  speechLanguage: currentLanguage.value || language.value, target: captionTarget.value, status: status.value, locale: settings.locale, font: settings.persianFont,
}))
export type CaptionState = typeof captionState.value
export const captionPublishFailed = ref(false)
const captionPublisher = createCaptionPublisher<CaptionState>({
  publish: (snapshot, revision) => invoke('caption_publish', { snapshot, revision, id: captionRegistration }),
  onError: error => { console.error('Caption snapshot publication failed or timed out:', error); captionPublishFailed.value = true },
  onSuccess: () => { captionPublishFailed.value = false },
})
function sendCaption() { captionPublisher.enqueue(captionState.value) }
/** Retry the current snapshot; retain the warning until publication succeeds. */
export function retryCaptionPublish() { if (captionPublishFailed.value) sendCaption() }
let lastCaption = JSON.stringify(captionState.value)
subscribe(() => {
  const next = JSON.stringify(captionState.value)
  if (next !== lastCaption) { lastCaption = next; sendCaption() }
})

let captionRegistration: string | undefined
// Serialize registration across stop/start so a delayed old invoke cannot replace a new channel.
let captionRegistrationQueue: Promise<void> = Promise.resolve()
let started = false
let generation = 0
let listenersReady = false
let channelSequence = 0
let activeChannelSequence = 0

/** Connects to the native backend once. */
export async function start() {
  if (started) return
  started = true
  statusSource.value = null
  const current = ++generation
  applySettings()
  if (!isDesktop) { status.value = { state: 'error', code: 'desktop_only' }; return }
  status.value = { state: 'loading' }
  try {
    const id = crypto.randomUUID()
    const channel = new Channel<{ type: 'ready' | 'use-original' }>()
    channel.onmessage = message => {
      if (generation !== current) return
      if (message.type === 'ready') sendCaption()
      else if (message.type === 'use-original') captionTarget.value = 'original'
    }
    const registration = captionRegistrationQueue.then(async () => {
      if (generation !== current) return
      await invoke('caption_register', { id, channel })
      if (generation !== current) { await invoke('caption_unregister', { id }).catch(() => {}); return }
      captionRegistration = id
      captionPublisher.start()
      sendCaption()
    })
    captionRegistrationQueue = registration.catch(() => {})
    await registration
    if (generation !== current) return
    const info = await invoke<RuntimeInfo>('runtime_info')
    if (generation !== current) return
    runtime.value = info
    const converter = await invoke<FfmpegStatus>('ffmpeg_status')
    if (generation === current) {
      ffmpeg.value = converter
      listenersReady = true
      if (status.value.state === 'loading') status.value = { state: 'idle' }
    }
  } catch (error) { if (generation === current) { stop(); status.value = { state: 'error', code: 'error', message: String(error) } } }
}

export function stop() { captionPublisher.stop(); captionPublishFailed.value = false; generation++; listenersReady = false; const id = captionRegistration; captionRegistration = undefined; if (id) void invoke('caption_unregister', { id }).catch(() => {}); started = false }
