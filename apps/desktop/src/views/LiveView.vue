<script setup lang="ts">
import { Mic, Square } from 'lucide-vue-next'
import { t, statusMessage, stateLabel } from '../i18n'
import { action, active, currentLanguage, isDesktop, isRecording, language, operation, status } from '../store'
import TranscriptPanel from '../components/TranscriptPanel.vue'
</script>

<template>
  <div class="view">
    <header class="view-head"><h1>{{ t('nav_live') }}</h1><p>{{ t('live_intro') }}</p></header>
    <section class="panel" aria-labelledby="mic-title">
      <div class="panel-head">
        <h2 id="mic-title">{{ t('live_mic') }}</h2>
        <span class="chip" :class="{ rec: isRecording, bad: status.state === 'error' }"><span class="dot"></span>{{ stateLabel(status.state) }}</span>
      </div>
      <div class="controls">
        <div class="field">
          <label for="language">{{ t('lang_label') }}</label>
          <select id="language" v-model="language" :disabled="active">
            <option value="auto">{{ t('lang_auto') }}</option><option value="fa">{{ t('lang_fa') }}</option><option value="en">{{ t('lang_en') }}</option>
          </select>
        </div>
        <button v-if="isRecording" class="primary stop" type="button" :disabled="operation" @click="action('stop_recording')"><Square :size="15" fill="currentColor" />{{ t('stop_recording') }}</button>
        <button v-else class="primary" type="button" :disabled="active || !isDesktop" @click="action('start_recording')"><Mic :size="16" />{{ t('start_recording') }}</button>
      </div>
      <p v-if="statusMessage(status)" class="message" :class="{ error: status.state === 'error' }" role="status">{{ statusMessage(status) }}</p>
      <div class="panel-foot"><span>{{ t('backend') }} <strong>{{ t('backend_cpu') }}</strong></span><span v-if="currentLanguage">{{ t('engine_language') }} <strong class="mono" dir="ltr">{{ currentLanguage }}</strong></span></div>
    </section>
    <TranscriptPanel :empty-text="t('empty_live')" />
    <p class="privacy-note">{{ t('privacy_note') }}</p>
  </div>
</template>
