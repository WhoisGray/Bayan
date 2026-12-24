import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createTranscriptFollower } from './transcript-follow'
import { AudioLines, Copy, Trash2 } from 'lucide-react'
import { t } from '../i18n'
import type { DisplayProjection } from '../../../../packages/transcript-utils/projection.ts'
import { active, askToClear, audio, committed, exportSelected, hasTranscript, liveProjection, notice, partial, settings } from '../store'
import { useStoreRevision } from '../react-store'
import SegmentCard from './SegmentCard'
import ExportControl from './ExportControl'
import AudioPlayer from './AudioPlayer'
import DetectSpeakers from './DetectSpeakers'
import { copyTranscript } from './copy-transcript'

const TranscriptRows = memo(function TranscriptRows({ projection, showTimes, partialIds, followPlayback, onWordMount, fontSize }: {
  projection: DisplayProjection; showTimes: boolean; partialIds: Set<string> | undefined
  followPlayback: (element: HTMLElement) => void; onWordMount: (element: HTMLSpanElement | null) => void; fontSize: number
}) {
  return <div className="segments" aria-live="polite" style={{ fontSize: fontSize + 'px' }}>
    {projection.segments.map((segment, index) => segment.units.length > 0 && <SegmentCard key={segment.id} segment={segment} startMs={segment.startMs} endMs={segment.endMs} index={index + 1} showTime={showTimes} onPlaybackFollow={followPlayback} onWordMount={onWordMount} partial={!!partialIds && !partialIds.has(segment.id)} />)}
  </div>
})

export default function TranscriptPanel({ emptyText }: { emptyText: string }) {
  useStoreRevision()
  const [showTimes, setShowTimes] = useState(true)
  const projection = liveProjection(settings.textVersion)
  const partialIds = useMemo(() => partial.value.length ? new Set(committed.value.map(segment => segment.id)) : undefined, [committed.value, committed.value.length, partial.value.length > 0])
  // With several speakers, provisional segments sit between committed ones.
  const panel = useRef<HTMLElement>(null)
  const follower = useRef<ReturnType<typeof createTranscriptFollower> | null>(null)
  useLayoutEffect(() => {
    const element = panel.current
    const scroller = element?.closest<HTMLElement>('.main')
    if (!element || !scroller) return
    const next = createTranscriptFollower(scroller, element)
    follower.current = next
    return () => { next.dispose(); follower.current = null }
  }, [])
  const onWordMount = useCallback((word: HTMLSpanElement | null) => {
    if (word && panel.current && active.value) word.dataset.wordArrival = ''
  }, [])
  const followPlayback = useCallback((element: HTMLElement) => follower.current?.followPlayback(element), [])
  useLayoutEffect(() => {
    if (!hasTranscript.value) follower.current?.reset()
    // A finished transcript opens at the top; only growing text is followed.
    else if (active.value) follower.current?.update()
  }, [projection])
  async function copyText() {
    const copied = await copyTranscript(
      () => exportSelected('txt', settings.textVersion, true),
      text => navigator.clipboard.writeText(text),
    )
    notice.value = t(copied ? 'copied' : 'copy_failed')
  }
  return <section ref={panel} className="panel transcript-panel" aria-labelledby="transcript-title">
    <div className="panel-head">
      <h2 id="transcript-title">{t('transcript')}</h2>
      {hasTranscript.value && <div className="actions">
        <label className="toggle"><input type="checkbox" checked={showTimes} onChange={event => setShowTimes(event.target.checked)} /> {t('timestamps')}</label>
        <button type="button" className="ghost" onClick={copyText}><Copy size={15} />{t('copy')}</button>
        <ExportControl disabled={active.value} />
        <button type="button" className="ghost" disabled={active.value} onClick={() => void askToClear()}><Trash2 size={15} />{t('clear')}</button>
      </div>}
    </div>
    {!!notice.value && <p className="notice" role="status">{notice.value}</p>}
    {!!audio.seconds && <div className="player-bar"><AudioPlayer />{hasTranscript.value && <p className="hint">{t('player_word_hint')}</p>}</div>}
    <DetectSpeakers />
    {!hasTranscript.value ? <div className="empty"><div className="empty-icon"><AudioLines size={28} strokeWidth={1.5} /></div><h3>{t('empty_title')}</h3><p>{emptyText}</p></div>
      : <TranscriptRows projection={projection} showTimes={showTimes} partialIds={partialIds} followPlayback={followPlayback} onWordMount={onWordMount} fontSize={settings.fontSize} />}
  </section>
}
