<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { AudioLines, FileAudio2, House, Info, NotebookPen, SlidersHorizontal } from 'lucide-vue-next'
import { t, statusMessage, stateLabel } from './i18n'
import { active, start, status, stop, view } from './store'
import brand from '../src-tauri/icons/128x128.png'
import HomeView from './views/HomeView.vue'
import LiveView from './views/LiveView.vue'
import FilesView from './views/FilesView.vue'
import EditorView from './views/EditorView.vue'
import SettingsView from './views/SettingsView.vue'
import AboutView from './views/AboutView.vue'

const items = [
  { id: 'home', icon: House, label: 'nav_home' }, { id: 'live', icon: AudioLines, label: 'nav_live' },
  { id: 'files', icon: FileAudio2, label: 'nav_files' }, { id: 'editor', icon: NotebookPen, label: 'nav_editor' },
  { id: 'settings', icon: SlidersHorizontal, label: 'nav_settings' }, { id: 'about', icon: Info, label: 'nav_about' },
] as const
const screens = { home: HomeView, live: LiveView, files: FilesView, editor: EditorView, settings: SettingsView, about: AboutView }
const current = computed(() => screens[view.value])
const main = ref<HTMLElement>()
watch(view, () => main.value?.scrollTo(0, 0), { flush: 'post' })
onMounted(start)
onUnmounted(stop)
</script>

<template>
  <div class="studio-shell">
    <aside class="studio-sidebar">
      <div class="brand"><img :src="brand" width="46" height="46" alt="" /><div><strong>SttBan</strong><small>{{ t('tagline') }}</small></div></div>
      <nav :aria-label="t('nav_label')">
        <button v-for="item in items" :key="item.id" type="button" :class="{ active: view === item.id, utility: item.id === 'settings' }"
          :aria-current="view === item.id ? 'page' : undefined" :aria-label="t(item.label)" :title="t(item.label)" @click="view = item.id">
          <component :is="item.icon" :size="19" :stroke-width="1.75" /><span>{{ t(item.label) }}</span>
        </button>
      </nav>
      <div class="studio-status" role="status" :title="statusMessage(status) || stateLabel(status.state)">
        <i :class="{ recording: status.state === 'recording', busy: active, error: status.state === 'error' }" /><span>{{ stateLabel(status.state) }}</span>
      </div>
    </aside>
    <main ref="main" class="main"><component :is="current" /></main>
  </div>
</template>
