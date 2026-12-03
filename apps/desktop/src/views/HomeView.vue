<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpRight, AudioLines, FileAudio2, NotebookPen, Cpu, ShieldCheck } from 'lucide-vue-next'
import { t, formatNumber } from '../i18n'
import { action, active, ffmpeg, isDesktop, runtime, transcript, view } from '../store'
import { segmentText } from '../../../../packages/transcript-utils/index.ts'
import GlassControls from '../components/GlassControls.vue'
import wave from '../assets/studio-wave.webp'

const backdrop = ref<HTMLImageElement | null>(null)
const preview = computed(() => transcript.value.segments.at(-1))
const wordCount = computed(() => transcript.value.segments.reduce((sum, segment) => sum + segment.words.length, 0))
function openFile() {
  view.value = 'files'
  if (isDesktop && !active.value) void action('transcribe_file')
}
</script>

<template>
  <div class="view studio-home">
    <header class="desk-head"><h1>{{ t('home_title') }}</h1><span class="device-label"><ShieldCheck :size="16" />{{ t('badge_device') }}</span></header>
    <section class="studio-hero" :aria-label="t('home_studio')">
      <img ref="backdrop" :src="wave" class="studio-wave" width="1600" height="598" alt="" fetchpriority="high" />
      <div class="studio-intro"><h2>{{ t('home_studio') }}</h2><p>{{ t('home_intro') }}</p></div>
      <GlassControls :backdrop="backdrop">
        <button type="button" @click="view = 'live'"><span class="tool-symbol"><AudioLines :size="22" /></span><span>{{ t('nav_live') }}</span><ArrowUpRight class="direction-arrow" :size="17" /></button>
        <button type="button" @click="openFile"><span class="tool-symbol"><FileAudio2 :size="21" /></span><span>{{ t('home_open_file') }}</span><ArrowUpRight class="direction-arrow" :size="17" /></button>
      </GlassControls>
    </section>
    <div class="studio-summary">
      <section class="studio-section transcript-summary">
        <h2><NotebookPen :size="19" />{{ t('home_last') }}</h2>
        <template v-if="preview">
          <p class="recent-preview" dir="auto">{{ segmentText(preview, 'edited') }}</p>
          <div class="summary-actions"><span>{{ formatNumber(wordCount) }} {{ t('stat_words') }}</span>
            <button class="ghost outlined" @click="view = 'editor'">{{ t('home_open_editor') }}</button></div>
        </template>
        <div v-else class="empty-sheet">
          <div class="paper-lines" aria-hidden="true"><span></span><span></span><span></span></div>
          <p>{{ t('home_last_empty') }}</p>
        </div>
      </section>
      <section class="studio-section">
        <h2><Cpu :size="19" />{{ t('home_system') }}</h2>
        <dl class="device-facts">
          <div><dt>{{ t('home_engine') }}</dt><dd>{{ t('home_engine_value') }}</dd></div>
          <div><dt>{{ t('home_hardware') }}</dt><dd dir="auto">{{ runtime ? runtime.architecture + ' · ' + formatNumber(runtime.logicalCores) + ' ' + t('home_cores') : '…' }}</dd></div>
          <div><dt>FFmpeg</dt><dd>{{ ffmpeg ? t(ffmpeg.available ? 'home_ffmpeg_found' : 'home_ffmpeg_missing') : '…' }}</dd></div>
        </dl>
      </section>
    </div>
  </div>
</template>
