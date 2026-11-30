<script setup lang="ts">
import { computed, onMounted, onUnmounted } from 'vue'
import { AudioLines, FileAudio, House, Info, PenLine, Settings } from 'lucide-vue-next'
import { t, statusMessage, stateLabel } from './i18n'
import { active, start, status, stop, view, type View } from './store'
import HomeView from './views/HomeView.vue'
import LiveView from './views/LiveView.vue'
import FilesView from './views/FilesView.vue'
import EditorView from './views/EditorView.vue'
import SettingsView from './views/SettingsView.vue'
import AboutView from './views/AboutView.vue'

const items: { id: View; icon: typeof House; label: 'nav_home' | 'nav_live' | 'nav_files' | 'nav_editor' | 'nav_settings' | 'nav_about' }[] = [
  { id: 'home', icon: House, label: 'nav_home' }, { id: 'live', icon: AudioLines, label: 'nav_live' },
  { id: 'files', icon: FileAudio, label: 'nav_files' }, { id: 'editor', icon: PenLine, label: 'nav_editor' },
  { id: 'settings', icon: Settings, label: 'nav_settings' }, { id: 'about', icon: Info, label: 'nav_about' },
]
const screens = { home: HomeView, live: LiveView, files: FilesView, editor: EditorView, settings: SettingsView, about: AboutView }
const current = computed(() => screens[view.value])
const busy = computed(() => active.value)

onMounted(start)
onUnmounted(stop)
</script>

<template>
  <div class="app">
    <header class="topbar">
      <div class="brand"><span class="brand-mark"><AudioLines :size="18" /></span><div><strong>{{ t('appName') }}</strong><span>{{ t('tagline') }}</span></div></div>
      <div class="topbar-status">
        <span class="chip" :class="{ rec: status.state === 'recording', bad: status.state === 'error', busy }" :title="statusMessage(status)"><span class="dot"></span>{{ stateLabel(status.state) }}</span>
        <span class="chip good hide-narrow">{{ t('badge_device') }}</span>
      </div>
    </header>
    <div class="body">
      <aside class="sidebar" :aria-label="t('nav_label')">
        <nav>
          <button v-for="item in items" :key="item.id" type="button" :class="{ active: view === item.id }" :aria-current="view === item.id ? 'page' : undefined" @click="view = item.id">
            <component :is="item.icon" :size="18" :stroke-width="1.7" /><span>{{ t(item.label) }}</span>
          </button>
        </nav>
      </aside>
      <main class="main"><component :is="current" /></main>
    </div>
  </div>
</template>
