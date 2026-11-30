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
const failed = ref(false)
const busy = ref(false)
const scroll = ref<HTMLElement>()
const original = computed(() => state.value?.text || state.value?.committed)
const target = computed(() => state.value?.target ?? 'original')
let off: UnlistenFn | undefined
let closed = false
let lastRequest = ''
let revision = 0
let pending: ReturnType<typeof setTimeout> | undefined
function scheduleTranslation() {
  if (!pending && !closed) pending = setTimeout(() => { pending = undefined; void translate() }, 650)
}

async function translate() {
  if (busy.value || closed || failed.value) return
  const text = original.value
  const lang = target.value
  if (!text || lang === 'original') return
  const key = JSON.stringify([text, lang])
  if (key === lastRequest) return
  const current = revision
  lastRequest = key
  busy.value = true
  try {
    const result = await invoke<string>('translate_caption', { text, target: lang })
    if (!closed && current === revision) translated.value = result
  } catch {
    if (!closed && current === revision) failed.value = true
  } finally {
    busy.value = false
    if (key !== JSON.stringify([original.value, target.value])) scheduleTranslation()
  }
}

watch(target, () => { revision++; lastRequest = ''; translated.value = ''; failed.value = false }, { flush: 'sync' })
watch([target, original], scheduleTranslation)
watch([original, translated], async () => { await nextTick(); if (scroll.value) scroll.value.scrollTop = scroll.value.scrollHeight })
function retry() { failed.value = false; lastRequest = ''; void translate() }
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
      <small v-if="busy && !translated && target !== 'original'">{{ t('caption_translation') }}</small>
      <div v-if="failed" class="translation-error" role="status">{{ t('caption_setup') }} <button @click="retry">{{ t('caption_retry') }}</button></div>
    </div>
  </main>
</template>
