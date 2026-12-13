import { useEffect, useId, useRef, useState } from 'react'
import { Button, Input } from 'glisse'
import { MAX_SPEAKER_NAME, speakerOf } from '../../../../packages/transcript-utils/speakers.ts'
import { t } from '../i18n'
import { useStoreRevision, useStoreSelector } from '../react-store'
import { active, canUndoEdit, mergeSpeakers, renameSpeaker, setSegmentSpeaker, settings, speakers, undoDisplayEdit } from '../store'
import { Select } from './Select'

/** Who speaks in a segment. Outside a recording it opens the options for that speaker. */
export default function SpeakerChip({ segmentId, speakerId }: { segmentId: string; speakerId?: string }) {
  useStoreSelector(() => {
    const speaker = speakerOf(speakers.value, speakerId)
    return `${settings.locale}:${active.value}:${speaker?.color}:${speaker?.name}`
  })
  const [open, setOpen] = useState(false)
  const chip = useRef<HTMLButtonElement>(null)
  const menu = useId()
  const speaker = speakerOf(speakers.value, speakerId)
  const content = <>{speaker && <span className="dot" style={{ background: speaker.color }} />}<bdi>{speaker?.name ?? t('speaker_add')}</bdi></>
  if (active.value) return speaker ? <span className="chip speaker">{content}</span> : null
  return <>
    <button ref={chip} type="button" className="chip speaker" aria-expanded={open} aria-controls={open ? menu : undefined} title={t('speaker_options')} onClick={() => setOpen(!open)}>{content}</button>
    {open && <SpeakerMenu id={menu} segmentId={segmentId} speakerId={speakerId} onClose={() => { setOpen(false); chip.current?.focus() }} />}
  </>
}

function SpeakerMenu({ id, segmentId, speakerId, onClose }: { id: string; segmentId: string; speakerId?: string; onClose: () => void }) {
  useStoreRevision()
  const speaker = speakerOf(speakers.value, speakerId)
  const [name, setName] = useState(speaker?.name ?? '')
  // Undo, a merge or another chip can change the name while this is open.
  useEffect(() => setName(speaker?.name ?? ''), [speakerId, speaker?.name])
  const all = Object.entries(speakers.value).map(([value, { name }]) => ({ value, label: name }))
  const others = all.filter(({ value }) => value !== speakerId)
  // The combobox keeps the text it was mounted with, so a rename or a merge needs a new one.
  const names = JSON.stringify([speakerId, all])
  return <div id={id} className="speaker-menu" role="group" aria-label={t('speaker_options')}>
    {speaker && speakerId && <form onSubmit={event => { event.preventDefault(); renameSpeaker(speakerId, name) }}>
      <div className="field"><label htmlFor={`${id}-name`}>{t('speaker_name')}</label><Input id={`${id}-name`} size="sm" dir="auto" autoFocus maxLength={MAX_SPEAKER_NAME} value={name} onValueChange={setName} /></div>
      <Button type="submit" size="sm" disabled={!name.trim() || name.trim() === speaker.name}>{t('speaker_rename')}</Button>
    </form>}
    <div className="field"><label htmlFor={`${id}-change`}>{t('speaker_change')}</label>
      <Select key={names} id={`${id}-change`} size="sm" value={speaker ? speakerId! : ''} items={[...all, { value: 'new', label: t('speaker_new') }]} onValueChange={value => setSegmentSpeaker(segmentId, value === 'new' ? undefined : value)} /></div>
    {speaker && speakerId && others.length > 0 && <div className="field"><label htmlFor={`${id}-merge`}>{t('speaker_merge')}</label>
      <Select key={names} id={`${id}-merge`} size="sm" value="" items={others} onValueChange={value => mergeSpeakers(speakerId, value)} /></div>}
    <div className="actions">
      <Button size="sm" disabled={!canUndoEdit.value} onClick={undoDisplayEdit}>{t('speaker_undo')}</Button>
      <Button size="sm" onClick={onClose}>{t('speaker_done')}</Button>
    </div>
  </div>
}
