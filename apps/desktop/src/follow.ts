import type { Directive } from 'vue'
import { audio } from './store'

/** Keeps the element that playback just reached in view while audio is playing. */
export const vFollow: Directive<HTMLElement, boolean> = {
  updated(element, { value, oldValue }) {
    if (value && !oldValue && audio.playing) element.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  },
}
