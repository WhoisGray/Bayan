import { useEffect, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { applySettings, settings } from '../store'
import { t, type Key } from '../i18n'

const messages = {
  starting: 'dictation_starting', listening: 'dictation_listening', processing: 'dictation_processing', busy: 'dictation_busy', failed: 'dictation_failed', nothing: 'dictation_nothing', nothing_hold: 'dictation_nothing_hold',
  copied: 'dictation_copied', copied_raw: 'dictation_copied_raw', copied_partial: 'dictation_copied_partial', copied_rest: 'dictation_copied_rest', copied_permission: 'dictation_copied_permission', clipboard_failed: 'dictation_clipboard_failed',
} as const satisfies Record<string, Key>
type Shown = { code: keyof typeof messages; locale: 'fa' | 'en'; os?: string }
type Message = Shown | { level: number } | { text: string }

const BARS = [.45, .7, .9, 1, .9, .7, .45]
/** Bar heights from 0 to 1. They wave with the voice and stay flat in silence. */
export function barHeights(level: number, seconds: number): number[] {
  return BARS.map((size, bar) => .14 + .86 * level * size * (.55 + .45 * Math.sin(seconds * (7 + bar % 3 * 2.3) + bar * 1.7)))
}

/** Shows the state, the voice level and the words being recognized. The window ignores clicks and never takes focus. */
export default function DictationIndicator() {
  const [shown, setShown] = useState<Shown>()
  const [words, setWords] = useState('')
  const bars = useRef<HTMLSpanElement>(null)
  const level = useRef(0)
  useEffect(() => {
    const channel = new Channel<Message>()
    channel.onmessage = next => {
      if ('level' in next) { level.current = next.level; return }
      if ('text' in next) { setWords(next.text); return }
      if (next.locale === 'fa' || next.locale === 'en') settings.locale = next.locale
      applySettings()
      level.current = 0
      if (next.code !== 'processing') setWords('')
      setShown(next)
    }
    applySettings()
    invoke('dictation_watch', { channel }).catch(error => console.error('Dictation indicator is unavailable:', error))
  }, [])
  const code = shown && Object.hasOwn(messages, shown.code) ? shown.code : 'starting'
  useEffect(() => {
    if (code !== 'listening' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let current = 0
    let frame = requestAnimationFrame(function draw(now) {
      // Quick to rise and slower to fall, like a level meter.
      current += (level.current - current) * (level.current > current ? .35 : .12)
      barHeights(current, now / 1000).forEach((height, bar) => { (bars.current?.children[bar] as HTMLElement | undefined)?.style.setProperty('transform', `scaleY(${height.toFixed(3)})`) })
      frame = requestAnimationFrame(draw)
    })
    const drawn = bars.current
    return () => { cancelAnimationFrame(frame); for (const bar of Array.from(drawn?.children ?? [])) (bar as HTMLElement).style.removeProperty('transform') }
  }, [code])
  const busy = code === 'starting' || code === 'listening' || code === 'processing'
  return <main className="dictation-indicator" data-state={code} data-os={shown?.os}>
    {busy ? <span className="voice-bars" ref={bars} aria-hidden="true">{BARS.map((_, bar) => <i key={bar} />)}</span> : <i className="notice-dot" aria-hidden="true" />}
    <span role="status" className={busy && words ? 'sr-only' : undefined}>{t(messages[code])}</span>
    {busy && words && <span className="voice-words" dir="auto" aria-hidden="true"><span>{words}</span></span>}
  </main>
}
