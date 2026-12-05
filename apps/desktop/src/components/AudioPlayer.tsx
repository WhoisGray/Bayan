import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react'
import { t, formatNumber } from '../i18n'
import { audio, seek, setRate, togglePlay } from '../store'
import { useStoreRevision } from '../react-store'
import { clock } from '../format'

const rates = [0.75, 1, 1.25, 1.5, 2]
const BAR = 3, GAP = 2, HEIGHT = 40
export default function AudioPlayer() {
  useStoreRevision()
  const wave = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const [width, setWidth] = useState(600)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    if (!wave.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(60, entry.contentRect.width)))
    observer.observe(wave.current)
    return () => observer.disconnect()
  }, [])
  const count = Math.max(1, Math.floor((width + GAP) / (BAR + GAP)))
  const source = audio.peaks
  const loudest = Math.max(0.02, ...source)
  const bars = source.length ? Array.from({ length: count }, (_, index) => {
    const from = Math.floor(index * source.length / count)
    const to = Math.max(from + 1, Math.floor((index + 1) * source.length / count))
    let peak = 0
    for (let i = from; i < to && i < source.length; i++) peak = Math.max(peak, source[i])
    return Math.max(2, Math.sqrt(peak / loudest) * HEIGHT)
  }) : []
  const progress = audio.seconds ? Math.min(1, audio.time / audio.seconds) : 0
  const playedBars = Math.round(progress * bars.length)
  function ratio(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
  }
  function down(event: PointerEvent<HTMLDivElement>) { dragging.current = true; event.currentTarget.setPointerCapture(event.pointerId); seek(ratio(event) * audio.seconds) }
  function move(event: PointerEvent<HTMLDivElement>) { const value = ratio(event); setHover(value); if (dragging.current) seek(value * audio.seconds) }
  function key(event: KeyboardEvent<HTMLDivElement>) {
    const step: Record<string, number> = { ArrowLeft: -5, ArrowRight: 5, PageDown: -30, PageUp: 30 }
    if (event.key in step) { event.preventDefault(); seek(audio.time + step[event.key]) }
    else if (event.key === 'Home') { event.preventDefault(); seek(0) }
    else if (event.key === 'End') { event.preventDefault(); seek(audio.seconds) }
    else if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); togglePlay() }
  }
  return <>
    <div className="player" dir="ltr">
      <div className="player-buttons">
        <button type="button" className="icon" title={t('player_back')} aria-label={t('player_back')} onClick={() => seek(audio.time - 5)}><RotateCcw size={16} /></button>
        <button type="button" className="play" aria-label={audio.playing ? t('player_pause') : t('player_play')} title={audio.playing ? t('player_pause') : t('player_play')} onClick={togglePlay}>{audio.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button>
        <button type="button" className="icon" title={t('player_forward')} aria-label={t('player_forward')} onClick={() => seek(audio.time + 5)}><RotateCw size={16} /></button>
      </div>
      <span className="player-time mono">{clock(audio.time * 1000)}</span>
      <div ref={wave} className="wave" role="slider" tabIndex={0} aria-label={t('player_waveform')} aria-valuemin={0} aria-valuemax={Math.round(audio.seconds)} aria-valuenow={Math.round(audio.time)} aria-valuetext={clock(audio.time * 1000)} onPointerDown={down} onPointerMove={move} onPointerUp={() => { dragging.current = false }} onPointerCancel={() => { dragging.current = false }} onPointerLeave={() => setHover(null)} onKeyDown={key}>
        <svg viewBox={`0 0 ${bars.length * (BAR + GAP)} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">{bars.map((height, index) => <rect key={index} x={index * (BAR + GAP)} y={(HEIGHT - height) / 2} width={BAR} height={height} rx="1.5" className={index < playedBars ? 'played' : undefined} />)}</svg>
        <span className="wave-head" style={{ left: progress * 100 + '%' }} />
        {hover !== null && <span className="wave-hover" style={{ left: hover * 100 + '%' }}><span className="mono">{clock(hover * audio.seconds * 1000)}</span></span>}
      </div>
      <span className="player-time mono muted">{clock(audio.seconds * 1000)}</span>
      <div className="rates" role="group" aria-label={t('player_speed')}>{rates.map(rate => <button key={rate} type="button" className={audio.rate === rate ? 'on' : undefined} aria-pressed={audio.rate === rate} onClick={() => setRate(rate)}>{formatNumber(rate)}×</button>)}</div>
    </div>
    {audio.truncated && <p className="hint pad">{t('player_truncated')}</p>}
  </>
}
