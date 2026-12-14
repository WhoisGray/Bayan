import { Channel, invoke } from '@tauri-apps/api/core'
import { dictationText } from './dictation-text'
import { saveDictation } from './history'
import { t, type Key } from './i18n'
import { reactive, subscribe } from './react-store'
import { closeRequested, dictionaryEntries, isDesktop, settings } from './store'
import type { RawWord } from '../../../packages/transcript-utils/index.ts'

export type DictationSettings = { enabled: boolean; shortcut: string; mode: 'hold' | 'toggle'; saveHistory: boolean }
type Status = DictationSettings & { shortcutReady: boolean; accessibility: boolean; wayland: boolean }
type Request = { id: number; groups: RawWord[][]; saveHistory: boolean }
type CloseRequest = { close: true }

export const dictation = reactive<Status & { loaded: boolean }>({ loaded: false, enabled: false, shortcut: '', mode: 'toggle', saveHistory: false, shortcutReady: false, accessibility: true, wayland: false })
export function dictationErrorKey(error: unknown): Key {
  return error === 'invalid_shortcut' ? 'dictation_error_shortcut' : 'dictation_error_settings'
}

async function answer({ id, groups, saveHistory }: Request) {
  const { text, segments } = dictationText(groups, {
    normalization: settings.normalizationEnabled, dictionary: settings.dictionaryEnabled,
    options: { mode: settings.writingMode, digits: settings.digits }, entries: dictionaryEntries.value,
  })
  await invoke('dictation_text', { id, text })
  if (saveHistory) await saveDictation(segments)
}

let connectedLocale = ''
async function connect() {
  if (!isDesktop || connectedLocale === settings.locale) return
  const locale = connectedLocale = settings.locale
  const channel = new Channel<Request | CloseRequest>()
  // Rust falls back to the plain text when no answer arrives.
  channel.onmessage = request => {
    if ('close' in request) void closeRequested().catch(() => console.error('Bayan could not close'))
    else answer(request).catch(() => console.error('Dictation could not be completed'))
  }
  try {
    const status = await invoke<Status>('dictation_connect', { locale, channel, labels: { open: t('tray_open'), toggle: t('tray_toggle'), quit: t('tray_quit') } })
    Object.assign(dictation, status, { loaded: true })
  } catch (error) { connectedLocale = ''; console.error('Dictation is unavailable:', error) }
}
/** Connects once, and again when the interface language changes the tray labels. */
export function startDictation() {
  void connect()
  let locale = settings.locale
  window.addEventListener('focus', refreshDictation)
  const stop = subscribe(() => { if (locale !== settings.locale) { locale = settings.locale; void connect() } })
  return () => { stop(); window.removeEventListener('focus', refreshDictation) }
}

export async function saveDictationSettings(change: Partial<DictationSettings>) {
  const { enabled, shortcut, mode, saveHistory } = dictation
  Object.assign(dictation, await invoke<Status>('dictation_save', { settings: { enabled, shortcut, mode, saveHistory, ...change } }))
}
export const requestAccessibility = () => invoke('dictation_request_accessibility')
/** Permission is granted outside the app, so it is read again when the window returns to the front. */
export async function refreshDictation() {
  if (!dictation.loaded) return
  try { Object.assign(dictation, await invoke<Status>('dictation_status')) } catch { /* the next focus tries again */ }
}
