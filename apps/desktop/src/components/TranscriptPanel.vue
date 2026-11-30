<script setup lang="ts">
import { computed, ref } from 'vue'
import { AudioLines, Copy, Trash2 } from 'lucide-vue-next'
import { segmentPlainText, wordText } from '../../../../packages/transcript-utils/index.ts'
import { t } from '../i18n'
import { active, audio, clearTranscript, committed, hasTranscript, notice, partial, settings, transcript } from '../store'
import SegmentCard from './SegmentCard.vue'
import ExportControl from './ExportControl.vue'
import AudioPlayer from './AudioPlayer.vue'

defineProps<{ emptyText: string }>()
const showTimes = ref(true)

const segments = computed(() => transcript.value.segments.map(segment => ({
  id: segment.id, startMs: segment.startMs, endMs: segment.endMs,
  words: segment.words.map(word => ({ id: word.id, text: wordText(word, 'edited'), startMs: word.startMs, endMs: word.endMs, join: word.join })),
  text: segmentPlainText(segment.words.map(word => ({ text: wordText(word, 'edited'), join: word.join }))),
})))
const partialText = computed(() => segmentPlainText(partial.value))
const partialStart = computed(() => Math.round((partial.value[0]?.start ?? 0) * 1000))
const copyable = computed(() => [...segments.value.map(segment => segment.text), partialText.value].filter(Boolean).join('\n\n'))

async function copyText() {
  try { await navigator.clipboard.writeText(copyable.value); notice.value = t('copied') }
  catch { notice.value = t('copy_failed') }
}
</script>

<template>
  <section class="panel transcript-panel" aria-labelledby="transcript-title">
    <div class="panel-head">
      <h2 id="transcript-title">{{ t('transcript') }}</h2>
      <div class="actions">
        <label class="toggle"><input v-model="showTimes" type="checkbox"> {{ t('timestamps') }}</label>
        <button type="button" class="ghost" :disabled="!copyable" @click="copyText"><Copy :size="15" />{{ t('copy') }}</button>
        <ExportControl :disabled="!committed.length || active" />
        <button type="button" class="ghost" :disabled="!hasTranscript || active" @click="clearTranscript"><Trash2 :size="15" />{{ t('clear') }}</button>
      </div>
    </div>
    <div v-if="audio.seconds" class="player-bar">
      <AudioPlayer />
      <p v-if="hasTranscript" class="hint">{{ t('player_word_hint') }}</p>
    </div>
    <div v-if="!hasTranscript" class="empty">
      <div class="empty-icon"><AudioLines :size="28" :stroke-width="1.5" /></div>
      <h3>{{ t('empty_title') }}</h3>
      <p>{{ emptyText }}</p>
    </div>
    <div v-else class="segments" aria-live="polite" :style="{ fontSize: settings.fontSize + 'px' }">
      <SegmentCard v-for="(segment, index) in segments" :key="segment.id" :text="segment.text" :words="segment.words" :start-ms="segment.startMs" :end-ms="segment.endMs" :index="index + 1" :show-time="showTimes" />
      <SegmentCard v-if="partialText" :text="partialText" :start-ms="partialStart" :show-time="showTimes" partial />
    </div>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  </section>
</template>
