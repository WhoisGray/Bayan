<script setup lang="ts">
import { Captions, Mic, Square } from 'lucide-vue-next'
import { t, statusMessage, stateLabel } from '../i18n'
import { action, active, captionTarget, source, currentLanguage, hasTranscript, isDesktop, isRecording, language, operation, status } from '../store'
import ExportControl from '../components/ExportControl.vue'
import TranscriptPanel from '../components/TranscriptPanel.vue'
</script>

<template>
  <div class="view live-desk">
    <header class="view-head"><h1>{{ t('nav_live') }}</h1><p>{{ t('live_intro') }}</p></header>
    <section class="panel" aria-labelledby="mic-title">
      <div class="panel-head">
        <h2 id="mic-title"><Mic :size="18" />{{ t('live_mic') }}</h2>
        <span v-if="source !== 'system'" class="chip" :class="{ rec: isRecording, bad: status.state === 'error' }"><span class="dot"></span>{{ stateLabel(status.state) }}</span>
      </div>
      <div class="controls">
        <div class="field">
          <label for="language">{{ t('lang_label') }}</label>
          <select id="language" v-model="language" :disabled="active">
            <option value="auto">{{ t('lang_auto') }}</option><option value="fa">{{ t('lang_fa') }}</option><option value="en">{{ t('lang_en') }}</option>
          </select>
        </div>
        <button v-if="isRecording && source === 'live'" class="primary stop" type="button" :disabled="operation" @click="action('stop_recording')"><Square :size="15" fill="currentColor" />{{ t('stop_recording') }}</button>
        <button v-else class="primary" type="button" :disabled="active || !isDesktop" @click="action('start_recording')"><Mic :size="16" />{{ t('start_recording') }}</button>
        <ExportControl v-if="source === 'live' && !active && hasTranscript" session-text />
      </div>
      <p v-if="source !== 'system' && statusMessage(status)" class="message" :class="{ error: status.state === 'error' }" role="status">{{ statusMessage(status) }}</p>
      <div class="panel-foot"><span>{{ t('backend') }} <strong>{{ t('backend_cpu') }}</strong></span><span v-if="currentLanguage">{{ t('engine_language') }} <strong class="mono" dir="ltr">{{ currentLanguage }}</strong></span></div>
    </section>
    <section class="panel caption-panel" aria-labelledby="caption-title">
      <div class="panel-head"><h2 id="caption-title"><Captions :size="18" />{{ t('caption_title') }}</h2><span v-if="source === 'system'" class="chip" :class="{ rec: isRecording, bad: status.state === 'error' }"><span class="dot" />{{ stateLabel(status.state) }}</span></div>
      <p class="hint">{{ t('caption_desc') }}</p>
      <div class="controls">
        <div class="field"><label for="caption-target">{{ t('caption_target') }}</label>
          <select id="caption-target" v-model="captionTarget">
            <option value="original">{{ t('caption_original') }}</option><option value="fa">{{ t('lang_fa') }}</option><option value="en">{{ t('lang_en') }}</option>
          </select>
        </div>
        <button v-if="source === 'system' && active" class="primary stop" :disabled="operation" @click="action('stop_recording')"><Square :size="15" />{{ t('caption_stop') }}</button>
        <button v-else class="primary" :disabled="active || !isDesktop" @click="action('start_system')"><Captions :size="17" />{{ t('caption_open') }}</button>
        <ExportControl v-if="source === 'system' && !active && hasTranscript" session-text />
      </div>
      <p v-if="source === 'system' && statusMessage(status)" class="message" :class="{ error: status.state === 'error' }" role="status">{{ statusMessage(status) }}</p>
      <p v-if="captionTarget !== 'original'" class="hint">{{ t('caption_setup') }}</p>
    </section>
    <TranscriptPanel :empty-text="t('empty_live')" />
    <p class="privacy-note">{{ t('privacy_note') }}</p>
  </div>
</template>
