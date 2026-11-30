<script setup lang="ts">
import { ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { exportTranscript, type ExportFormat } from '../../../../packages/transcript-utils/index.ts'
import { Download } from 'lucide-vue-next'
import { t } from '../i18n'
import { isDesktop, notice, settings, transcript } from '../store'

const props = defineProps<{ disabled?: boolean }>()
const formats: ExportFormat[] = ['txt', 'srt', 'vtt', 'json', 'csv', 'tsv', 'md']
const format = ref<ExportFormat>('txt')

async function save() {
  if (!isDesktop || props.disabled) return
  try {
    const content = exportTranscript(transcript.value, format.value, settings.textVersion)
    const saved = await invoke<boolean>('save_export', { name: `transcript.${format.value}`, content })
    notice.value = saved ? t('saved') : ''
  } catch (error) {
    notice.value = `${t('save_failed')} ${String(error)}`
  }
}
</script>

<template>
  <span class="export-control">
    <select v-model="format" :aria-label="t('export')" :disabled="disabled" dir="ltr">
      <option v-for="item in formats" :key="item" :value="item">{{ item.toUpperCase() }}</option>
    </select>
    <button type="button" class="ghost" :disabled="disabled" @click="save"><Download :size="15" />{{ t('export') }}</button>
  </span>
</template>
