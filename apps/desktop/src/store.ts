import { computed, reactive, ref, subscribe } from './react-store'
import { PcmPlayer } from './pcm-player'
import { resetSummary } from './ai'
import { createCaptionPublisher } from './caption-publisher'
import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { appendCommit, editWord, segmentPlainText, validateTranscript, type Segment, type TextVersion, type Transcript, type ExportFormat } from '../../../packages/transcript-utils/index.ts'
import { projectTranscript, type DisplayEdit, type DisplayUnit, type DisplayProjection } from '../../../packages/transcript-utils/projection.ts'
import { IncrementalProjector } from '../../../packages/transcript-utils/incremental-projection.ts'
import { exportProjection } from '../../../packages/transcript-utils/projection-export.ts'
import { type DictionaryEntry } from '../../../packages/transcript-utils/dictionary.ts'
import { inspectDictionary, recoverDictionary, writeDictionary } from '../../../packages/transcript-utils/dictionary-recovery.ts'
import { normalizeText, type NormalizationOptions } from '../../../packages/transcript-utils/normalization.ts'

export type Word = { text: string; start: number; end: number; join: boolean }
type AsrEvent =
  | { type: 'commit'; words: Word[] }
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'language'; lang: string }
  | { type: 'eou'; at: number; p: number }
export type AsrStatus = { state: string; code?: string; message?: string }
type AsrMessage =
  | { type: 'start'; payload: { kind: 'live' | 'file' | 'system'; name?: string } }
  | { type: 'event'; payload: AsrEvent }
  | { type: 'status'; payload: AsrStatus }
  | { type: 'audio'; payload: { seconds: number; truncated: boolean; peaks: number[]; growing: boolean } }
  | { type: 'stats'; payload: RunStats }

/** How the last file transcription ran. `seconds` includes model loading and decoding. */
export type RunStats = { workers: number; seconds: number; audioSeconds: number; audioComplete: boolean; offline: boolean }

function handleAsrMessage(message: AsrMessage) {
  if (message.type === 'start') {
    clearTranscript()
    sessionId.value = crypto.randomUUID()
    lastRun.value = null
    source.value = message.payload.kind
    fileName.value = message.payload.name ?? ''
  } else if (message.type === 'event') handleEvent(message.payload)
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

type Settings = { glassMode: 'regular' | 'clear'; locale: 'fa' | 'en'; persianFont: PersianFontId; fontSize: number; textVersion: TextVersion; normalizationEnabled: boolean; dictionaryEnabled: boolean; writingMode: NormalizationOptions['mode']; digits: NormalizationOptions['digits'] }
const STORAGE_KEY = 'sttban.settings.v1'

function loadSettings(): Settings {
  const defaults: Settings = {
    locale: typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('fa') ? 'fa' : 'en',
    glassMode: 'regular', persianFont: 'vazirmatn', fontSize: 18, textVersion: 'edited', normalizationEnabled: true, dictionaryEnabled: true, writingMode: 'general', digits: 'preserve',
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

export const language = ref('auto')
/** Workers for file transcription; 0 lets the app use one per processor core. */
export const workers = ref(0)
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
export const source = ref<'live' | 'system' | 'file' | null>(null)
/** Identifies the transcript on screen from its start until it is cleared or replaced. */
export const sessionId = ref('')
/** Corrections made in the editor, keyed by word id. The original words are never modified. */
export const edits = ref<Record<string, string>>({})
// Session-local snapshots contain corrections only, never the underlying ASR words.
const EDIT_HISTORY_LIMIT = 50
let undoEdits: Record<string, string>[] = []
let redoEdits: Record<string, string>[] = []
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
  undoEdits.push({ ...current })
  if (undoEdits.length > EDIT_HISTORY_LIMIT) undoEdits.shift()
  redoEdits = []
  edits.value = next
  updateEditHistoryFlags()
}
export function undoDisplayEdit() {
  const previous = undoEdits.pop()
  if (!previous) return
  redoEdits.push({ ...edits.value })
  edits.value = previous
  updateEditHistoryFlags()
}
export function redoDisplayEdit() {
  const next = redoEdits.pop()
  if (!next) return
  undoEdits.push({ ...edits.value })
  edits.value = next
  updateEditHistoryFlags()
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
  const raw = { segments: [...committed.value] }
  appendCommit(raw.segments, partial.value)
  liveBase = base; livePartial = partial.value
  return liveResult = projectorFor(liveProjectors, version).project(raw, version, projectionOptions(), projectionRevision)
}
export function exportSelected(format: ExportFormat, version: TextVersion, includePartial = false): string {
  if (!includePartial || !partial.value.length) return exportProjection({ segments: committed.value }, projectionFor(version), format, version)
  const raw = { segments: [...committed.value] }
  appendCommit(raw.segments, partial.value)
  return exportProjection(raw, projectTranscript(raw, version, projectionOptions()), format, version)
}
/** Export a text snapshot, not a restorable project or audio backup. */
export function exportSessionSnapshot(): string {
  const raw = { segments: committed.value }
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
  committed.value = []; partial.value = []; edits.value = {}; currentLanguage.value = ''; notice.value = ''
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
export function restoreTranscript(saved: { id: string; source: 'live' | 'system' | 'file' | null; name: string; language: string; segments: Segment[]; edits: Record<string, string> }) {
  clearTranscript()
  sessionId.value = saved.id; source.value = saved.source; fileName.value = saved.name; currentLanguage.value = saved.language
  committed.value = saved.segments; edits.value = saved.edits
}

export function handleEvent(event: AsrEvent) {
  if (event.type === 'commit') { appendCommit(committed.value, event.words); partial.value = [] }
  else if (event.type === 'partial') partial.value = [...event.open, ...event.tail]
  else if (event.type === 'language') currentLanguage.value = event.lang
}

/**
 * Asks in a native dialog. `window.confirm` answers false at once in the macOS webview,
 * which silently blocked every file after the first.
 */
export async function nativeConfirm(title: string, message: string): Promise<boolean> {
  try {
    return await invoke<boolean>('confirm_replace', { title, message })
  } catch (error) {
    notice.value = String(error)
    return false
  }
}

function confirmReplace(): Promise<boolean> {
  const fa = settings.locale === 'fa'
  return nativeConfirm(fa ? 'فایل جدید' : 'New file', fa
    ? 'با انتخاب فایل جدید، متن، ویرایش‌ها و صدای جلسهٔ فعلی پاک می‌شوند. پیش از ادامه خروجی بگیرید. اگر انتخاب فایل را لغو کنید، جلسهٔ فعلی باقی می‌ماند. ادامه می‌دهید؟'
    : 'Selecting a new file will replace the current transcript, edits and session audio. Export anything you need first. Cancelling the file picker keeps the current session. Continue?')
}

export async function action(command: 'start_recording' | 'start_system' | 'stop_recording' | 'transcribe_file') {
  if (!isDesktop || operation.value) return
  if (!listenersReady) {
    if (!started && status.value.state === 'error') await start()
    if (!listenersReady || operation.value) return
  }
  if (command === 'transcribe_file') {
    if (active.value) return
    if ((hasTranscript.value || audio.seconds > 0) && !await confirmReplace()) return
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
      await invoke(command, { language: language.value, channel, ...(command === 'transcribe_file' ? { workers: workers.value } : {}) })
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
