<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-vue-next'
import { t, formatNumber } from '../i18n'
import { audio, seek, setRate, togglePlay } from '../store'
import { clock } from '../format'

const rates = [0.75, 1, 1.25, 1.5, 2]
const BAR = 3, GAP = 2, HEIGHT = 40

const wave = ref<HTMLElement | null>(null)
const width = ref(600)
const hover = ref<number | null>(null)
let observer: ResizeObserver | null = null
onMounted(() => {
  if (!wave.value) return
  observer = new ResizeObserver(([entry]) => { width.value = Math.max(60, entry.contentRect.width) })
  observer.observe(wave.value)
})
onBeforeUnmount(() => observer?.disconnect())

// Peaks are regrouped to one bar per few pixels; a square root keeps quiet speech visible.
const bars = computed(() => {
  const count = Math.max(1, Math.floor((width.value + GAP) / (BAR + GAP)))
  const source = audio.peaks
  if (!source.length) return [] as number[]
  const loudest = Math.max(0.02, ...source)
  return Array.from({ length: count }, (_, index) => {
    const from = Math.floor(index * source.length / count)
    const to = Math.max(from + 1, Math.floor((index + 1) * source.length / count))
    let peak = 0
    for (let i = from; i < to && i < source.length; i++) peak = Math.max(peak, source[i])
    return Math.max(2, Math.sqrt(peak / loudest) * HEIGHT)
  })
})
const progress = computed(() => audio.seconds ? Math.min(1, audio.time / audio.seconds) : 0)
const playedBars = computed(() => Math.round(progress.value * bars.value.length))

function ratio(event: PointerEvent) {
  const box = wave.value!.getBoundingClientRect()
  return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
}
let dragging = false
function down(event: PointerEvent) {
  dragging = true
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  seek(ratio(event) * audio.seconds)
}
function move(event: PointerEvent) {
  hover.value = ratio(event)
  if (dragging) seek(hover.value * audio.seconds)
}
function up() { dragging = false }
function key(event: KeyboardEvent) {
  const step = { ArrowLeft: -5, ArrowRight: 5, PageDown: -30, PageUp: 30 }[event.key]
  if (step !== undefined) { event.preventDefault(); seek(audio.time + step) }
  else if (event.key === 'Home') { event.preventDefault(); seek(0) }
  else if (event.key === 'End') { event.preventDefault(); seek(audio.seconds) }
  else if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); togglePlay() }
}
</script>

<template>
  <div class="player" dir="ltr">
    <div class="player-buttons">
      <button type="button" class="icon" :title="t('player_back')" :aria-label="t('player_back')" @click="seek(audio.time - 5)"><RotateCcw :size="16" /></button>
      <button type="button" class="play" :aria-label="audio.playing ? t('player_pause') : t('player_play')" :title="audio.playing ? t('player_pause') : t('player_play')" @click="togglePlay">
        <Pause v-if="audio.playing" :size="18" fill="currentColor" /><Play v-else :size="18" fill="currentColor" />
      </button>
      <button type="button" class="icon" :title="t('player_forward')" :aria-label="t('player_forward')" @click="seek(audio.time + 5)"><RotateCw :size="16" /></button>
    </div>
    <span class="player-time mono">{{ clock(audio.time * 1000) }}</span>
    <div ref="wave" class="wave" role="slider" tabindex="0" :aria-label="t('player_waveform')" :aria-valuemin="0" :aria-valuemax="Math.round(audio.seconds)" :aria-valuenow="Math.round(audio.time)" :aria-valuetext="clock(audio.time * 1000)"
      @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @pointerleave="hover = null" @keydown="key">
      <svg :viewBox="`0 0 ${bars.length * (BAR + GAP)} ${HEIGHT}`" preserveAspectRatio="none" aria-hidden="true">
        <rect v-for="(height, index) in bars" :key="index" :x="index * (BAR + GAP)" :y="(HEIGHT - height) / 2" :width="BAR" :height="height" rx="1.5" :class="{ played: index < playedBars }" />
      </svg>
      <span class="wave-head" :style="{ left: progress * 100 + '%' }" />
      <span v-if="hover !== null" class="wave-hover" :style="{ left: hover * 100 + '%' }"><span class="mono">{{ clock(hover * audio.seconds * 1000) }}</span></span>
    </div>
    <span class="player-time mono muted">{{ clock(audio.seconds * 1000) }}</span>
    <div class="rates" role="group" :aria-label="t('player_speed')">
      <button v-for="rate in rates" :key="rate" type="button" :class="{ on: audio.rate === rate }" :aria-pressed="audio.rate === rate" @click="setRate(rate)">{{ formatNumber(rate) }}×</button>
    </div>
  </div>
  <p v-if="audio.truncated" class="hint pad">{{ t('player_truncated') }}</p>
</template>
