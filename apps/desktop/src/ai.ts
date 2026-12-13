import { Channel, invoke } from '@tauri-apps/api/core'
import { reactive, ref } from './react-store'
import type { Key } from './i18n'

export type AiProviderId = 'ollama' | 'lmstudio' | 'openrouter' | 'openai' | 'custom'
/** Rust reports whether a key is saved, never the key itself. */
export type AiProvider = { id: AiProviderId; baseUrl: string; model: string; origin: string | null; local: boolean; keySaved: boolean; confirmed: boolean }
export type AiSettings = { active: AiProviderId; providers: AiProvider[] }
export type SummaryTemplate = 'short' | 'minutes' | 'actions' | 'call'
export type SummaryLanguage = 'same' | 'fa' | 'en'

const errors = {
  invalid_input: 'ai_error_invalid_input', invalid_url: 'ai_error_invalid_url', not_configured: 'ai_error_not_configured',
  consent_required: 'ai_error_consent_required', keychain_failed: 'ai_error_keychain_failed', settings_failed: 'ai_error_settings_failed',
  offline: 'ai_error_offline', bad_key: 'ai_error_bad_key', no_credit: 'ai_error_no_credit', rate_limited: 'ai_error_rate_limited',
  model_missing: 'ai_error_model_missing', timed_out: 'ai_error_timed_out', text_too_long: 'ai_error_text_too_long',
  response_too_large: 'ai_error_request_failed', empty_reply: 'ai_error_empty_reply', request_failed: 'ai_error_request_failed',
} as const satisfies Record<string, Key>
export function aiErrorKey(error: unknown): Key {
  return typeof error === 'string' && Object.hasOwn(errors, error) ? errors[error as keyof typeof errors] : 'ai_error_request_failed'
}

export const aiSettings = ref<AiSettings | null>(null)
export const activeProvider = () => aiSettings.value?.providers.find(provider => provider.id === aiSettings.value?.active)
export const providerHost = (provider: AiProvider) => provider.origin ? new URL(provider.origin).host : ''

async function change(command: string, args?: Record<string, unknown>) { aiSettings.value = await invoke<AiSettings>(command, args) }
export const loadAiSettings = () => change('ai_settings')
export const saveProvider = (provider: AiProviderId, baseUrl: string, model: string) => change('ai_save_provider', { provider, baseUrl, model })
/** An empty key deletes the saved one. */
export const saveKey = (provider: AiProviderId, key: string) => change('ai_save_key', { provider, key })
export const confirmProvider = (provider: AiProvider) => change('ai_confirm_provider', { provider: provider.id, origin: provider.origin })

/** Kept outside the editor so a summary survives switching views. */
const idle = { id: '', text: '', step: 0, total: 0, truncated: false, error: '' as Key | '' }
export const summary = reactive({ ...idle })

export function resetSummary() {
  if (summary.id) void invoke('ai_cancel', { id: summary.id }).catch(() => {})
  Object.assign(summary, idle)
}
export const cancelSummary = () => invoke('ai_cancel', { id: summary.id })

export async function summarize(text: string, template: SummaryTemplate, language: SummaryLanguage) {
  const id = crypto.randomUUID()
  const previous = { text: summary.text, truncated: summary.truncated }
  Object.assign(summary, idle, { id })
  let pending = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  const current = () => summary.id === id
  // Tokens can arrive far faster than the page needs to redraw.
  const flush = () => { timer = undefined; if (current()) summary.text += pending; pending = '' }
  const channel = new Channel<{ type: 'step'; step: number; total: number } | { type: 'delta'; text: string }>()
  channel.onmessage = message => {
    if (!current()) return
    if (message.type === 'step') Object.assign(summary, { step: message.step, total: message.total })
    else { pending += message.text; timer ??= setTimeout(flush, 100) }
  }
  try {
    const result = await invoke<{ text: string; truncated: boolean }>('ai_summarize', { id, text, template, language, channel })
    if (current()) Object.assign(summary, { text: result.text, truncated: result.truncated })
  } catch (error) {
    clearTimeout(timer)
    if (current()) {
      flush()
      if (error !== 'cancelled') summary.error = aiErrorKey(error)
      // A failed attempt must not cost the user the summary they already had.
      if (previous.text && (summary.error || !summary.text)) Object.assign(summary, previous)
      else summary.truncated = !!summary.text
    }
  } finally {
    clearTimeout(timer)
    if (current()) summary.id = ''
  }
}
