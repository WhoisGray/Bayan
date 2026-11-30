<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Undo2, Copy, Check } from 'lucide-vue-next'
import { analyzeText, exportTranscript, normalizePersian, wordText, type TextVersion } from '../../../../packages/transcript-utils/index.ts'
import { t, formatNumber } from '../i18n'
import { audio, edits, hasTranscript, isPlayingAt, notice, seek, settings, transcript, view } from '../store'
import { vFollow } from '../follow'
import { clock } from '../format'
import ExportControl from '../components/ExportControl.vue'
import AudioPlayer from '../components/AudioPlayer.vue'

const versions: { id: TextVersion; label: 'version_original' | 'version_normalized' | 'version_edited' }[] = [
  { id: 'original', label: 'version_original' }, { id: 'normalized', label: 'version_normalized' }, { id: 'edited', label: 'version_edited' },
]
const editing = ref<string | null>(null)
const draft = ref('')
const input = ref<HTMLInputElement[] | HTMLInputElement | null>(null)

const editedCount = computed(() => Object.keys(edits.value).length)
const wordCount = computed(() => transcript.value.segments.reduce((sum, segment) => sum + segment.words.length, 0))
const exportError = computed(() => {
  try { exportTranscript(transcript.value, 'txt', settings.textVersion); return '' } catch (error) { return String(error) }
})
const rows = computed(() => transcript.value.segments.map(segment => {
  const text = segment.words.map(word => wordText(word, 'edited')).join(' ')
  return { segment, profile: analyzeText(text, settings.locale === 'fa' ? 'rtl' : 'ltr') }
}))

async function begin(id: string, current: string) {
  editing.value = id; draft.value = current
  await nextTick()
  const element = Array.isArray(input.value) ? input.value[0] : input.value
  element?.focus(); element?.select()
}
function commit(id: string, original: string) {
  if (editing.value !== id) return
  const text = draft.value.trim()
  const next = { ...edits.value }
  if (!text || text === original) delete next[id]; else next[id] = text
  edits.value = next
  editing.value = null
}
function cancel() { editing.value = null }
function reset() { edits.value = {}; notice.value = '' }
async function copyText() {
  const text = transcript.value.segments.map(segment => segment.words.map((word, index) => `${index && !word.join ? ' ' : ''}${wordText(word, settings.textVersion)}`).join('')).join('\n\n')
  try { await navigator.clipboard.writeText(text); notice.value = t('copied') } catch { notice.value = t('copy_failed') }
}
</script>

<template>
  <div class="view">
    <header class="view-head"><h1>{{ t('editor_title') }}</h1><p>{{ t('editor_intro') }}</p></header>
    <section v-if="!hasTranscript" class="panel">
      <div class="empty">
        <h3>{{ t('empty_title') }}</h3><p>{{ t('editor_empty') }}</p>
        <div class="controls center"><button type="button" class="primary" @click="view = 'live'">{{ t('nav_live') }}</button><button type="button" class="ghost outlined" @click="view = 'files'">{{ t('nav_files') }}</button></div>
      </div>
    </section>
    <section v-else class="panel" aria-labelledby="editor-title">
      <div class="panel-head">
        <h2 id="editor-title">{{ t('transcript') }}</h2>
        <div class="actions">
          <label class="inline-field">{{ t('editor_version') }}
            <select v-model="settings.textVersion"><option v-for="v in versions" :key="v.id" :value="v.id">{{ t(v.label) }}</option></select>
          </label>
          <button type="button" class="ghost" @click="copyText"><Copy :size="15" />{{ t('copy') }}</button>
          <ExportControl :disabled="!!exportError" />
          <button type="button" class="ghost" :disabled="!editedCount" @click="reset"><Undo2 :size="15" />{{ t('editor_reset') }}</button>
        </div>
      </div>
      <div v-if="audio.seconds" class="player-bar"><AudioPlayer /></div>
      <div class="stats">
        <div><span>{{ t('stat_segments') }}</span><strong>{{ formatNumber(transcript.segments.length) }}</strong></div>
        <div><span>{{ t('stat_words') }}</span><strong>{{ formatNumber(wordCount) }}</strong></div>
        <div><span>{{ t('editor_edited') }}</span><strong>{{ formatNumber(editedCount) }}</strong></div>
      </div>
      <p v-if="settings.textVersion === 'normalized'" class="hint pad">{{ t('normalized_note') }}</p>
      <p v-if="exportError" class="message error" role="alert">{{ t('editor_export_error') }} {{ exportError }}</p>
      <div class="segments editor" :style="{ fontSize: settings.fontSize + 'px' }">
        <article v-for="(row, index) in rows" :key="row.segment.id" v-follow="isPlayingAt(row.segment.startMs, row.segment.endMs)" class="seg" :class="{ current: isPlayingAt(row.segment.startMs, row.segment.endMs), fa: row.profile.persian, en: !row.profile.persian }">
          <header class="seg-meta"><span class="seg-index">{{ index + 1 }}</span><span class="mono" dir="ltr">{{ clock(row.segment.startMs) }} – {{ clock(row.segment.endMs) }}</span></header>
          <p class="seg-text words" :dir="row.profile.direction" :lang="row.profile.persian ? 'fa' : 'en'">
            <template v-for="(word, i) in row.segment.words" :key="word.id">
              <span v-if="i && !word.join">{{ ' ' }}</span>
              <input v-if="editing === word.id" :ref="el => { if (el) input = el as HTMLInputElement }" v-model="draft" class="word-input" :style="{ width: Math.max(4, draft.length + 2) + 'ch' }" :aria-label="word.text" :title="t('editor_edit_hint')" @keydown.enter.prevent="commit(word.id, word.text)" @keydown.esc.prevent="cancel" @blur="commit(word.id, word.text)">
              <button v-else type="button" class="word" :class="{ edited: word.editedText !== undefined, now: isPlayingAt(word.startMs, word.endMs) }" :title="word.editedText !== undefined ? t('editor_needs_review') : audio.seconds ? t('editor_word_hint') : undefined" @click="audio.seconds ? seek(word.startMs / 1000, true) : begin(word.id, wordText(word, 'edited'))" @dblclick="begin(word.id, wordText(word, 'edited'))" @keydown.enter.prevent="begin(word.id, wordText(word, 'edited'))"><bdi>{{ settings.textVersion === 'normalized' ? normalizePersian(wordText(word, 'edited')) : wordText(word, settings.textVersion) }}</bdi><Check v-if="word.editedText !== undefined" :size="11" class="mark" /></button>
            </template>
          </p>
        </article>
      </div>
      <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    </section>
  </div>
</template>
