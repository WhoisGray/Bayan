import { computed, reactive, ref, watch } from 'vue'
import { PcmPlayer } from './pcm-player'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { emitTo, listen, type UnlistenFn } from '@tauri-apps/api/event'
import { buildTranscript, editWord, segmentPlainText, type TextVersion, type Transcript } from '../../../packages/transcript-utils/index.ts'

export type Word = { text: string; start: number; end: number; join: boolean }
type AsrEvent =
  | { type: 'commit'; words: Word[] }
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'language'; lang: string }
  | { type: 'eou'; at: number; p: number }
export type AsrStatus = { state: string; code?: string; message?: string }
export type RuntimeInfo = { os: string; architecture: string; logicalCores: number; engineReady: boolean }
export type FfmpegStatus = { available: boolean; version: string | null }
export type View = 'home' | 'live' | 'files' | 'editor' | 'settings' | 'about'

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

type Settings = { locale: 'fa' | 'en'; persianFont: PersianFontId; fontSize: number; textVersion: TextVersion }
const STORAGE_KEY = 'sttban.settings.v1'

function loadSettings(): Settings {
  const defaults: Settings = {
    locale: typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('fa') ? 'fa' : 'en',
    persianFont: 'vazirmatn', fontSize: 18, textVersion: 'edited',
  }
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return {
      locale: saved.locale === 'fa' || saved.locale === 'en' ? saved.locale : defaults.locale,
      persianFont: persianFonts.some(font => font.id === saved.persianFont) ? saved.persianFont : defaults.persianFont,
      fontSize: Number.isFinite(saved.fontSize) ? Math.min(32, Math.max(14, Math.round(saved.fontSize))) : defaults.fontSize,
      textVersion: ['original', 'normalized', 'edited'].includes(saved.textVersion) ? saved.textVersion : defaults.textVersion,
    }
  } catch { return defaults }
}

export const settings = reactive<Settings>(loadSettings())

/** Applies locale, direction and the chosen Persian font to the document. */
export function applySettings() {
  const root = document.documentElement
  root.lang = settings.locale
  root.dir = settings.locale === 'fa' ? 'rtl' : 'ltr'
  const font = persianFonts.find(item => item.id === settings.persianFont) ?? persianFonts[0]
  root.style.setProperty('--font-fa', `'${font.family}'`)
  root.style.setProperty('--transcript-size', `${settings.fontSize}px`)
}
watch(settings, () => {
  applySettings()
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)) } catch { /* storage may be unavailable */ }
}, { deep: true })

export const view = ref<View>('home')
export const isDesktop = isTauri()

export const language = ref('auto')
export const runtime = ref<RuntimeInfo | null>(null)
export const ffmpeg = ref<FfmpegStatus | null>(null)
export const status = ref<AsrStatus>({ state: 'idle' })
export const operation = ref(false)
export const notice = ref('')
export const currentLanguage = ref('')
/** Committed segments: one array of words per commit event from the engine. */
export const committed = ref<Word[][]>([])
export const partial = ref<Word[]>([])
export const fileName = ref('')
export const source = ref<'live' | 'system' | 'file' | null>(null)
/** Corrections made in the editor, keyed by word id. The original words are never modified. */
export const edits = ref<Record<string, string>>({})

export const active = computed(() => operation.value || ['loading', 'recording', 'processing', 'stopping'].includes(status.value.state))
export const isRecording = computed(() => status.value.state === 'recording')

/** The committed transcript as validated, timed segments, with the user's edits applied. */
export const transcript = computed<Transcript>(() => {
  let built = buildTranscript(committed.value)
  for (const [id, text] of Object.entries(edits.value)) {
    try { built = editWord(built, id, text) } catch { /* the word no longer exists */ }
  }
  return built
})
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
  committed.value = []; partial.value = []; edits.value = {}; currentLanguage.value = ''; notice.value = ''
  resetAudio()
}

function handleEvent(event: AsrEvent) {
  if (event.type === 'commit') { committed.value.push(event.words); partial.value = [] }
  else if (event.type === 'partial') partial.value = [...event.open, ...event.tail]
  else if (event.type === 'language') currentLanguage.value = event.lang
}

export async function action(command: 'start_recording' | 'start_system' | 'stop_recording' | 'transcribe_file') {
  if (!isDesktop || operation.value) return
  notice.value = ''
  operation.value = true
  try {
    if (command === 'start_system') widgetPending.value = true
    await invoke(command, command === 'stop_recording' ? {} : { language: language.value })
  } catch (error) {
    status.value = { state: 'error', code: 'error', message: String(error) }
  } finally { operation.value = false; widgetPending.value = false }
}

export type Target = 'original' | 'fa' | 'en'
function savedTarget(): Target {
  const value = localStorage.getItem('sttban.caption.target')
  return value === 'en' || value === 'fa' ? value : 'original'
}
export const captionTarget = ref<Target>(savedTarget())
watch(captionTarget, value => localStorage.setItem('sttban.caption.target', value))
const widgetPending = ref(false)
const captionState = computed(() => ({
  text: source.value === 'system' ? segmentPlainText(partial.value).slice(-1800) : '',
  committed: source.value === 'system' ? segmentPlainText(committed.value.at(-1) ?? []).slice(-1800) : '',
  speechLanguage: currentLanguage.value || language.value, target: captionTarget.value, status: status.value, locale: settings.locale, font: settings.persianFont,
}))
export type CaptionState = typeof captionState.value
function sendCaption() {
  if (source.value === 'system' || widgetPending.value) void emitTo('captions', 'caption-state', captionState.value).catch(() => {})
}
watch(captionState, sendCaption)

const listeners: UnlistenFn[] = []
let started = false

/** Connects to the native backend once. */
export async function start() {
  if (started) return
  started = true
  applySettings()
  if (!isDesktop) { status.value = { state: 'error', code: 'desktop_only' }; return }
  try {
    listeners.push(await listen('caption-use-original', () => { captionTarget.value = 'original' }, { target: 'main' }))
    listeners.push(await listen('caption-ready', sendCaption, { target: 'main' }))
    listeners.push(await listen<{kind: 'live' | 'file' | 'system'; name?: string}>('asr-start', event => {
      clearTranscript()
      source.value = event.payload.kind
      fileName.value = event.payload.name ?? ''
    }, { target: 'main' }))
    listeners.push(await listen<AsrEvent>('asr-event', event => handleEvent(event.payload)))
    listeners.push(await listen<AsrStatus>('asr-status', event => { status.value = event.payload }))
    listeners.push(await listen<{ seconds: number; truncated: boolean; peaks: number[]; growing: boolean }>('asr-audio', event => {
      if (event.payload.seconds > 0) Object.assign(audio, event.payload)
      else resetAudio()
    }, { target: 'main' }))
    runtime.value = await invoke<RuntimeInfo>('runtime_info')
    ffmpeg.value = await invoke<FfmpegStatus>('ffmpeg_status')
  } catch (error) { status.value = { state: 'error', code: 'error', message: String(error) } }
}

export function stop() { listeners.splice(0).forEach(unlisten => unlisten()); started = false }
