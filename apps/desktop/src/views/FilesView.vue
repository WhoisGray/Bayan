<script setup lang="ts">
import { FileUp } from 'lucide-vue-next'
import { t, statusMessage, stateLabel } from '../i18n'
import { action, active, source, fileName, currentLanguage, ffmpeg, isDesktop, language, status } from '../store'
import TranscriptPanel from '../components/TranscriptPanel.vue'

const native = ['WAV', 'MP3', 'AAC', 'M4A', 'MP4', 'MOV', 'FLAC', 'OGG', 'MKV', 'WEBM', 'CAF', 'AIFF']
// Opus audio is converted even when it is inside OGG, WEBM or MKV.
const converted = ['OPUS', 'WMA', 'AMR', 'AC3', 'DTS', 'APE', 'AVI', 'FLV', '3GP', 'TS']
</script>

<template>
  <div class="view">
    <header class="view-head"><h1>{{ t('nav_files') }}</h1><p>{{ t('files_intro') }}</p></header>
    <section class="panel" aria-labelledby="file-title">
      <div class="panel-head">
        <h2 id="file-title">{{ t('files_title') }}</h2>
        <span class="chip" :class="{ bad: status.state === 'error' }"><span class="dot"></span>{{ stateLabel(status.state) }}</span>
      </div>
      <div v-if="active && source === 'file' && fileName && status.code !== 'choose_file'" class="file-in-progress">
        <div><FileUp :size="17" /><strong dir="auto">{{ fileName }}</strong></div>
        <button class="ghost outlined" @click="action('stop_recording')">{{ t('cancel') }}</button>
      </div>
      <div v-else class="dropzone">
        <div class="empty-icon"><FileUp :size="26" :stroke-width="1.5" /></div>
        <h3>{{ t('files_drop_title') }}</h3>
        <p>{{ t('files_drop_note') }}</p>
        <div class="controls center">
          <div class="field">
            <label for="file-language">{{ t('lang_label') }}</label>
            <select id="file-language" v-model="language" :disabled="active">
              <option value="auto">{{ t('lang_auto') }}</option><option value="fa">{{ t('lang_fa') }}</option><option value="en">{{ t('lang_en') }}</option>
            </select>
          </div>
          <button class="primary" type="button" :disabled="active || !isDesktop" @click="action('transcribe_file')"><FileUp :size="16" />{{ t('files_choose') }}</button>
        </div>
        <div class="formats" dir="ltr"><span v-for="f in native" :key="f" class="format">{{ f }}</span><span v-for="f in converted" :key="'c' + f" class="format via" :class="{ off: !ffmpeg?.available }">{{ f }}</span></div>
        <p class="hint" :class="{ warn: ffmpeg && !ffmpeg.available }">{{ ffmpeg?.available ? t('files_ffmpeg_ready') : t('files_ffmpeg_missing') }}</p>
      </div>
      <p v-if="statusMessage(status)" class="message" :class="{ error: status.state === 'error' }" role="status">{{ statusMessage(status) }}</p>
      <div v-if="currentLanguage" class="panel-foot"><span>{{ t('engine_language') }} <strong class="mono" dir="ltr">{{ currentLanguage }}</strong></span></div>
    </section>
    <TranscriptPanel :empty-text="t('empty_file')" />
    <p class="privacy-note">{{ t('privacy_note') }}</p>
  </div>
</template>
