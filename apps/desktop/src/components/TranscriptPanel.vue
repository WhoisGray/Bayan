<script setup lang="ts">
import { computed, ref } from 'vue'
import { AudioLines, Copy, Trash2 } from 'lucide-vue-next'
import { segmentPlainText, segmentText } from '../../../../packages/transcript-utils/index.ts'
import { t } from '../i18n'
import { active, audio, clearTranscript, committed, hasTranscript, notice, partial, settings, transcript } from '../store'
import SegmentCard from './SegmentCard.vue'
import ExportControl from './ExportControl.vue'
import AudioPlayer from './AudioPlayer.vue'

defineProps<{ emptyText: string }>()
const showTimes = ref(true)

const partialText = computed(() => segmentPlainText(partial.value))
const partialStart = computed(() => Math.round((partial.value[0]?.start ?? 0) * 1000))

async function copyText() {
  const lines = transcript.value.segments.map(segment => segmentText(segment, 'edited'))
  if (partialText.value) lines.push(partialText.value)
  try { await navigator.clipboard.writeText(lines.join('\n\n')); notice.value = t('copied') }
  catch { notice.value = t('copy_failed') }
}
</script>

<template>
  <section class="panel transcript-panel" aria-labelledby="transcript-title">
    <div class="panel-head">
      <h2 id="transcript-title">{{ t('transcript') }}</h2>
      <div class="actions">
        <label class="toggle"><input v-model="showTimes" type="checkbox"> {{ t('timestamps') }}</label>
        <button type="button" class="ghost" :disabled="!hasTranscript" @click="copyText"><Copy :size="15" />{{ t('copy') }}</button>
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
      <SegmentCard v-for="(segment, index) in transcript.segments" :key="segment.id" :segment="segment" :start-ms="segment.startMs" :end-ms="segment.endMs" :index="index + 1" :show-time="showTimes" />
      <SegmentCard v-if="partialText" :text="partialText" :start-ms="partialStart" :show-time="showTimes" partial />
    </div>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
  </section>
</template>
