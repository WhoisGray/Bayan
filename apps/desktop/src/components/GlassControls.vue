<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { settings } from '../store'

// The image and the controls share a frame. Sample the image once at rest and bend
// its edges towards the lens centre without running a render loop during capture.
const props = defineProps<{ backdrop: HTMLImageElement | null }>()
const canvas = ref<HTMLCanvasElement>()
let observer: ResizeObserver | undefined
let frame = 0
function draw() {
  const image = props.backdrop
  const lens = canvas.value
  if (!image?.naturalWidth || !lens) return
  const area = lens.getBoundingClientRect(), scene = image.getBoundingClientRect()
  const w = Math.round(area.width), h = Math.round(area.height)
  if (!w || !h) return
  lens.width = w
  lens.height = h
  const ctx = lens.getContext('2d', { willReadFrequently: true })
  if (!ctx) return
  const scale = Math.max(scene.width / image.naturalWidth, scene.height / image.naturalHeight)
  const iw = image.naturalWidth * scale, ih = image.naturalHeight * scale
  ctx.save()
  ctx.translate(scene.left - area.left, scene.top - area.top)
  if (settings.locale === 'fa') { ctx.translate(scene.width, 0); ctx.scale(-1, 1) }
  ctx.drawImage(image, (scene.width - iw) / 2, (scene.height - ih) / 2, iw, ih)
  ctx.restore()
  const source = ctx.getImageData(0, 0, w, h).data
  const output = ctx.createImageData(w, h)
  const bevel = 11
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = Math.min(x, w - 1 - x), dy = Math.min(y, h - 1 - y)
      const edge = Math.max(0, 1 - Math.min(dx, dy) / bevel)
      const bend = Math.round(8 * edge * edge)
      const sx = dx <= dy ? x + (x < w / 2 ? bend : -bend) : x
      const sy = dy <= dx ? y + (y < h / 2 ? bend : -bend) : y
      const index = 4 * (y * w + x), sample = 4 * (sy * w + sx)
      output.data[index] = source[sample]
      output.data[index + 1] = source[sample + 1]
      output.data[index + 2] = source[sample + 2]
      output.data[index + 3] = 255
    }
  }
  ctx.putImageData(output, 0, 0)
}
function schedule() { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw) }
function moveHighlight(event: PointerEvent) {
  if (event.pointerType !== 'mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const surface = event.currentTarget as HTMLElement
  const bounds = surface.getBoundingClientRect()
  surface.style.setProperty('--light-x', `${event.clientX - bounds.left}px`)
  surface.style.setProperty('--light-y', `${event.clientY - bounds.top}px`)
}
watch(() => props.backdrop, (image, previous) => {
  previous?.removeEventListener('load', schedule)
  if (previous) observer?.unobserve(previous)
  if (image) { image.addEventListener('load', schedule); observer?.observe(image); schedule() }
}, { flush: 'post' })
watch(() => settings.locale, schedule, { flush: 'post' })
onMounted(() => {
  observer = new ResizeObserver(schedule)
  if (canvas.value) observer.observe(canvas.value)
  if (props.backdrop) { observer.observe(props.backdrop); props.backdrop.addEventListener('load', schedule) }
  schedule()
})
onUnmounted(() => {
  observer?.disconnect()
  props.backdrop?.removeEventListener('load', schedule)
  cancelAnimationFrame(frame)
})
</script>
<template>
  <div class="glass-controls" @pointermove="moveHighlight"><canvas ref="canvas" aria-hidden="true"></canvas><slot /></div>
</template>
