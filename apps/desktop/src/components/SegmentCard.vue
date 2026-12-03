<script setup lang="ts">
import { computed } from 'vue'
import { analyzeText, segmentText, wordText, type Segment } from '../../../../packages/transcript-utils/index.ts'
import { audio, isPlayingAt, seek, settings } from '../store'
import { clock } from '../format'
import { vFollow } from '../follow'
import { t } from '../i18n'

const props = defineProps<{ text?: string; segment?: Segment; startMs?: number; endMs?: number; partial?: boolean; showTime?: boolean; index?: number }>()
const displayed = computed(() => props.segment ? segmentText(props.segment, 'edited') : props.text ?? '')
// Each segment is checked on its own, so a bilingual transcript can mix directions and fonts.
const profile = computed(() => analyzeText(displayed.value, settings.locale === 'fa' ? 'rtl' : 'ltr'))
const seekable = computed(() => !!audio.seconds && !!props.segment?.words.length)
const current = computed(() => props.startMs !== undefined && props.endMs !== undefined && isPlayingAt(props.startMs, props.endMs))
</script>

<template>
  <article v-follow="current" class="seg" :class="{ partial, current, fa: profile.persian, en: !profile.persian }">
    <header v-if="showTime && startMs !== undefined" class="seg-meta">
      <span v-if="index" class="seg-index">{{ index }}</span>
      <button v-if="seekable" type="button" class="time-link mono" dir="ltr" :title="t('player_play_from')" @click="seek(startMs / 1000, true)">{{ clock(startMs) }}<template v-if="endMs !== undefined"> – {{ clock(endMs) }}</template></button>
      <span v-else class="mono" dir="ltr">{{ clock(startMs) }}<template v-if="endMs !== undefined"> – {{ clock(endMs) }}</template></span>
    </header>
    <p class="seg-text" :dir="profile.direction" :lang="profile.persian ? 'fa' : 'en'">
      <template v-if="seekable"><template v-for="(word, i) in segment?.words" :key="word.id">{{ i && !word.join ? ' ' : '' }}<span class="spoken" :class="{ now: isPlayingAt(word.startMs, word.endMs), past: audio.time * 1000 >= word.endMs && current }" @click="seek(word.startMs / 1000, true)">{{ wordText(word, 'edited') }}</span></template></template>
      <slot v-else>{{ displayed }}</slot>
    </p>
  </article>
</template>
