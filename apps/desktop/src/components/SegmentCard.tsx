import { Fragment, memo, useEffect, useRef } from 'react'
import { analyzeText } from '../../../../packages/transcript-utils/index.ts'
import type { DisplaySegment } from '../../../../packages/transcript-utils/projection.ts'
import { audio, isPlayingAt, seek, settings } from '../store'
import { useStoreSelector } from '../react-store'
import { clock } from '../format'
import { t } from '../i18n'
import { wordBoundaryKey } from '../playback-position'

export interface SegmentCardProps { text?: string; segment?: DisplaySegment; startMs?: number; endMs?: number; partial?: boolean; showTime?: boolean; index?: number; onPlaybackFollow?: (element: HTMLElement) => void }
function SegmentCard({ text, segment, startMs, endMs, partial, showTime, index, onPlaybackFollow }: SegmentCardProps) {
  const displayEnd = segment?.units.reduce((end, unit) => Math.max(end, unit.endMs), endMs ?? 0) ?? endMs
  useStoreSelector(() => {
    const current = startMs !== undefined && displayEnd !== undefined && isPlayingAt(startMs, displayEnd)
    const word = current && segment ? wordBoundaryKey(segment.units, audio.time * 1000) : ''
    return `${settings.locale}:${!!audio.seconds}:${current}:${word}:${audio.playing}`
  })
  const displayed = segment ? segment.units.map((unit, i) => `${i && !unit.join ? ' ' : ''}${unit.text}`).join('') : text ?? ''
  const profile = analyzeText(displayed, settings.locale === 'fa' ? 'rtl' : 'ltr')
  const seekable = !!audio.seconds && !!segment?.units.length
  const current = startMs !== undefined && displayEnd !== undefined && isPlayingAt(startMs, displayEnd)
  const element = useRef<HTMLElement>(null)
  const wasCurrent = useRef(false)
  useEffect(() => {
    if (current && !wasCurrent.current && audio.playing && element.current) onPlaybackFollow?.(element.current)
    wasCurrent.current = current
  }, [current])
  return <article ref={element} className={`seg${partial ? ' partial' : ''}${current ? ' current' : ''} ${profile.persian ? 'fa' : 'en'}`}>
    {showTime && startMs !== undefined && <header className="seg-meta">
      {!!index && <span className="seg-index">{index}</span>}
      {seekable ? <button type="button" className="time-link mono" dir="ltr" title={t('player_play_from')} onClick={() => seek(startMs / 1000, true)}>{clock(startMs)}{endMs !== undefined && ` – ${clock(endMs)}`}</button>
        : <span className="mono" dir="ltr">{clock(startMs)}{endMs !== undefined && ` – ${clock(endMs)}`}</span>}
    </header>}
    <p className="seg-text" dir={profile.direction} lang={profile.persian ? 'fa' : 'en'}>
      {seekable ? segment?.units.map((unit, i) => <Fragment key={unit.id}>{i && !unit.join ? ' ' : ''}<span role="button" tabIndex={0} className={`spoken${isPlayingAt(unit.startMs, unit.endMs) ? ' now' : ''}${audio.time * 1000 >= unit.endMs && current ? ' past' : ''}`} onClick={() => seek(unit.startMs / 1000, true)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); seek(unit.startMs / 1000, true) } }}>{unit.text}</span></Fragment>) : displayed}
    </p>
  </article>
}
export default memo(SegmentCard)
