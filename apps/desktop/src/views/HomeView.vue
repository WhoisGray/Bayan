<script setup lang="ts">
import { computed } from 'vue'
import { AudioLines, Cpu, FileAudio, PenLine, Settings, ShieldCheck, Mic, Repeat2 } from 'lucide-vue-next'
import { t, formatNumber } from '../i18n'
import { ffmpeg, runtime, transcript, committed, view, type View } from '../store'

const wordCount = computed(() => transcript.value.segments.reduce((sum, segment) => sum + segment.words.length, 0))
const quick: { view: View; icon: typeof Mic; title: 'nav_live' | 'nav_files' | 'nav_editor' | 'nav_settings'; desc: 'home_live_desc' | 'home_files_desc' | 'home_editor_desc' | 'home_settings_desc' }[] = [
  { view: 'live', icon: AudioLines, title: 'nav_live', desc: 'home_live_desc' },
  { view: 'files', icon: FileAudio, title: 'nav_files', desc: 'home_files_desc' },
  { view: 'editor', icon: PenLine, title: 'nav_editor', desc: 'home_editor_desc' },
  { view: 'settings', icon: Settings, title: 'nav_settings', desc: 'home_settings_desc' },
]
</script>

<template>
  <div class="view">
    <section class="hero">
      <div>
        <span class="chip good"><span class="dot"></span>{{ t('badge_device') }}</span>
        <h1>{{ t('home_title') }}</h1>
        <p>{{ t('home_intro') }}</p>
      </div>
      <div class="hero-actions">
        <button type="button" class="primary big" @click="view = 'live'"><Mic :size="18" />{{ t('home_start_live') }}</button>
        <button type="button" class="ghost outlined" @click="view = 'files'"><FileAudio :size="18" />{{ t('home_open_file') }}</button>
      </div>
    </section>

    <h2 class="section-title">{{ t('home_system') }}</h2>
    <div class="cards">
      <div class="card"><AudioLines :size="18" class="card-icon" /><span class="card-label">{{ t('home_engine') }}</span><strong>{{ t('home_engine_value') }}</strong><span class="card-note good">{{ t('home_engine_ready') }}</span></div>
      <div class="card"><ShieldCheck :size="18" class="card-icon" /><span class="card-label">{{ t('home_privacy') }}</span><strong>{{ t('home_privacy_value') }}</strong><span class="card-note">{{ t('home_privacy_note') }}</span></div>
      <div class="card"><Cpu :size="18" class="card-icon" /><span class="card-label">{{ t('home_hardware') }}</span><strong class="mono" dir="ltr">{{ runtime ? `${runtime.os} · ${runtime.architecture}` : '—' }}</strong><span class="card-note">{{ runtime ? `${formatNumber(runtime.logicalCores)} ${t('home_cores')}` : '' }}</span></div>
      <div class="card"><Repeat2 :size="18" class="card-icon" /><span class="card-label">{{ t('home_ffmpeg') }}</span><strong>{{ ffmpeg?.available ? t('home_ffmpeg_found') : t('home_ffmpeg_missing') }}</strong><span class="card-note" :class="{ warn: ffmpeg && !ffmpeg.available }">{{ ffmpeg?.available ? t('home_ffmpeg_note_found') : t('home_ffmpeg_note_missing') }}</span></div>
    </div>

    <h2 class="section-title">{{ t('home_quick') }}</h2>
    <div class="cards quick">
      <button v-for="item in quick" :key="item.view" type="button" class="card action" @click="view = item.view"><component :is="item.icon" :size="20" class="card-icon" /><strong>{{ t(item.title) }}</strong><span class="card-note">{{ t(item.desc) }}</span></button>
    </div>

    <h2 class="section-title">{{ t('home_last') }}</h2>
    <section class="panel pad">
      <p v-if="!committed.length" class="hint">{{ t('home_last_empty') }}</p>
      <div v-else class="last">
        <div class="stats"><div><span>{{ t('stat_segments') }}</span><strong>{{ formatNumber(transcript.segments.length) }}</strong></div><div><span>{{ t('stat_words') }}</span><strong>{{ formatNumber(wordCount) }}</strong></div></div>
        <button type="button" class="ghost outlined" @click="view = 'editor'"><PenLine :size="15" />{{ t('home_open_editor') }}</button>
      </div>
    </section>
  </div>
</template>
