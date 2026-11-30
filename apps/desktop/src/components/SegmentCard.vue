<script setup lang="ts">
import { computed } from 'vue'
import { analyzeText } from '../../../../packages/transcript-utils/index.ts'
import { settings } from '../store'
import { clock } from '../format'

const props = defineProps<{ text: string; startMs?: number; endMs?: number; partial?: boolean; showTime?: boolean; index?: number }>()
// Each segment is checked on its own, so a bilingual transcript can mix directions and fonts.
const profile = computed(() => analyzeText(props.text, settings.locale === 'fa' ? 'rtl' : 'ltr'))
</script>

<template>
  <article class="seg" :class="{ partial, fa: profile.persian, en: !profile.persian }">
    <header v-if="showTime && startMs !== undefined" class="seg-meta">
      <span v-if="index" class="seg-index">{{ index }}</span>
      <span class="mono" dir="ltr">{{ clock(startMs) }}<template v-if="endMs !== undefined"> – {{ clock(endMs) }}</template></span>
    </header>
    <p class="seg-text" :dir="profile.direction" :lang="profile.persian ? 'fa' : 'en'"><slot>{{ text }}</slot></p>
  </article>
</template>
