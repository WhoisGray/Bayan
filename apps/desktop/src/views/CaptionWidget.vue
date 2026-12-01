<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Captions, Minus, Plus, Square } from 'lucide-vue-next'
import { invoke } from '@tauri-apps/api/core'
import { emitTo, listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { applySettings, settings, type CaptionState } from '../store'
import { t } from '../i18n'

const state = ref<CaptionState>()
const size = ref(Math.max(14, Math.min(40, Number(localStorage.getItem('sttban.caption.size')) || 21)))
const translated = ref('')
const errors = {
  service_offline: 'caption_service_offline', model_missing: 'caption_model_missing',
  timed_out: 'caption_timed_out', client_missing: 'caption_client_missing', request_failed: 'caption_request_failed',
} as const
const failure = ref<(typeof errors)[keyof typeof errors]>()

const busy = ref(false)
const scroll = ref<HTMLElement>()
const original = computed(() => state.value?.text || state.value?.committed)
const target = computed(() => state.value?.target ?? 'original')
// A matching recognition language and script can be displayed directly; mixed captions still need translation.
const translationTarget = computed(() => {
  const lang = target.value
  if (lang === 'original' || lang !== state.value?.speechLanguage) return lang
  const letters = (original.value ?? '').match(/\p{L}/gu) ?? []
  const script = lang === 'fa' ? /\p{Script=Arabic}/u : /\p{Script=Latin}/u
  return letters.every(letter => script.test(letter)) ? 'original' : lang
})
let off: UnlistenFn | undefined
let closed = false
let lastRequest = ''
let revision = 0
let pending: ReturnType<typeof setTimeout> | undefined
function scheduleTranslation() {
  if (!pending && !closed) pending = setTimeout(() => { pending = undefined; void translate() }, 650)
}

async function translate() {
  if (busy.value || closed || failure.value) return
  const text = original.value
  const lang = translationTarget.value
  if (!text || lang === 'original') return
  const key = JSON.stringify([text, lang])
  if (key === lastRequest) return
  const current = revision
  lastRequest = key
  busy.value = true
  try {
    const result = await invoke<string>('translate_caption', { text, target: lang })
    if (!closed && current === revision) translated.value = result
  } catch (error) {
    if (!closed && current === revision) {
      translated.value = ''
      failure.value = typeof error === 'string' && Object.hasOwn(errors, error)
        ? errors[error as keyof typeof errors] : errors.request_failed
    }
  } finally {
    busy.value = false
    if (lastRequest !== JSON.stringify([original.value, translationTarget.value])) scheduleTranslation()
  }
}

watch(translationTarget, () => { revision++; lastRequest = ''; translated.value = ''; failure.value = undefined }, { flush: 'sync' })
watch([translationTarget, original], scheduleTranslation)
watch([original, translated], async () => { await nextTick(); if (scroll.value) scroll.value.scrollTop = scroll.value.scrollHeight })
function retry() { failure.value = undefined; lastRequest = ''; void translate() }
function resize(change: number) { size.value += change; localStorage.setItem('sttban.caption.size', String(size.value)) }
onMounted(async () => {
  applySettings()
  off = await listen<CaptionState>('caption-state', ({ payload }) => {
    settings.locale = payload.locale
    settings.persianFont = payload.font
    state.value = payload
  }, { target: 'captions' })
  await emitTo('main', 'caption-ready')
})
onUnmounted(() => { closed = true; clearTimeout(pending); off?.() })
</script>

<template>
  <main class="caption-widget">
    <header>
      <span class="caption-label"><Captions :size="16" />{{ t('caption_title') }}</span>
      <div class="widget-tools">
        <button :aria-label="t('caption_smaller')" :title="t('caption_smaller')" :disabled="size <= 14" @click="resize(-1)"><Minus :size="15" /></button>
        <button :aria-label="t('caption_larger')" :title="t('caption_larger')" :disabled="size >= 40" @click="resize(1)"><Plus :size="15" /></button>
        <button :aria-label="t('caption_stop')" :title="t('caption_stop')" @click="getCurrentWindow().close()"><Square :size="13" /></button>
      </div>
    </header>
    <div ref="scroll" class="caption-body" :style="{ fontSize: size + 'px' }">
      <p v-if="original" dir="auto" :class="{ secondary: translated && target !== 'original' }">{{ original }}</p>
      <p v-else class="caption-placeholder">{{ state?.status.state === 'recording' ? t('caption_wait') : t('caption_connect') }}</p>
      <p v-if="translated && target !== 'original'" :dir="target === 'fa' ? 'rtl' : 'ltr'" aria-live="polite">{{ translated }}</p>
      <small v-if="busy && !translated && translationTarget !== 'original'">{{ t('caption_translation') }}</small>
      <div v-if="failure" class="translation-error" role="status">{{ t(failure) }}
        <button @click="retry">{{ t('caption_retry') }}</button>
        <button @click="emitTo('main', 'caption-use-original')">{{ t('caption_use_original') }}</button></div>
    </div>
  </main>
</template>
