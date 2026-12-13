import { Select } from '../components/Select'
import { Button } from 'glisse'
import { Captions, Mic, Square, Users } from 'lucide-react'
import { t, statusMessage, stateLabel } from '../i18n'
import { action, active, captionPublishFailed, retryCaptionPublish, captionTarget, source, currentLanguage, hasTranscript, isDesktop, isRecording, language, operation, status, type Target } from '../store'
import { useStoreRevision } from '../react-store'
import ExportControl from '../components/ExportControl'
import TranscriptPanel from '../components/TranscriptPanel'

export default function LiveView() {
  useStoreRevision()
  const s = status.value
  const targetItems = [{ value: 'original', label: t('caption_original') }, { value: 'fa', label: t('lang_fa') }, { value: 'en', label: t('lang_en') }]
  const languages = [{ value: 'auto', label: t('lang_auto') }, { value: 'fa', label: t('lang_fa') }, { value: 'en', label: t('lang_en') }]
  return <div className="view live-desk">
    <header className="view-head"><h1>{t('nav_live')}</h1><p>{t('live_intro')}</p></header>
    <section className="panel" aria-labelledby="mic-title">
      <div className="panel-head"><h2 id="mic-title"><Mic size={18} />{t('live_mic')}</h2>
        {source.value !== 'system' && source.value !== 'meeting' && <span className={`chip${isRecording.value ? ' rec' : ''}${s.state === 'error' ? ' bad' : ''}`}><span className="dot" />{stateLabel(s.state)}</span>}</div>
      <div className="controls">
        <div className="field"><label htmlFor="language">{t('lang_label')}</label><Select id="language" value={language.value} items={languages} disabled={active.value} onValueChange={value => { language.value = value }} /></div>
        {isRecording.value && source.value === 'live'
          ? <Button variant="filled" disabled={operation.value} icon={<Square />} onClick={() => void action('stop_recording')}>{t('stop_recording')}</Button>
          : <Button variant="filled" disabled={active.value || !isDesktop} icon={<Mic />} onClick={() => void action('start_recording')}>{t('start_recording')}</Button>}
        {source.value === 'live' && !active.value && hasTranscript.value && <ExportControl sessionText />}
      </div>
      {source.value !== 'system' && source.value !== 'meeting' && statusMessage(s) && <p className={`message${s.state === 'error' ? ' error' : ''}`} role="status">{statusMessage(s)}</p>}
      <div className="panel-foot"><span>{t('backend')} <strong>{t('backend_cpu')}</strong></span>{currentLanguage.value && <span>{t('engine_language')} <strong className="mono" dir="ltr">{currentLanguage.value}</strong></span>}</div>
    </section>
    <section className="panel" aria-labelledby="meeting-title">
      <div className="panel-head"><h2 id="meeting-title"><Users size={18} />{t('meeting_title')}</h2>{source.value === 'meeting' && <span className={`chip${isRecording.value ? ' rec' : ''}${s.state === 'error' ? ' bad' : ''}`}><span className="dot" />{stateLabel(s.state)}</span>}</div>
      <div className="controls">
        {source.value === 'meeting' && active.value
          ? <Button variant="filled" disabled={operation.value} icon={<Square />} onClick={() => void action('stop_recording')}>{t('stop_recording')}</Button>
          : <Button variant="filled" disabled={active.value || !isDesktop} icon={<Users />} onClick={() => void action('start_meeting')}>{t('meeting_start')}</Button>}
        {source.value === 'meeting' && !active.value && hasTranscript.value && <ExportControl sessionText />}
      </div>
      {source.value === 'meeting' && statusMessage(s) && <p className={`message${s.state === 'error' ? ' error' : ''}`} role="status">{statusMessage(s)}</p>}
      <div className="panel-foot">{t('meeting_desc')}</div>
    </section>
    <section className="panel caption-panel" aria-labelledby="caption-title">
      <div className="panel-head"><h2 id="caption-title"><Captions size={18} />{t('caption_title')}</h2>{source.value === 'system' && <span className={`chip${isRecording.value ? ' rec' : ''}${s.state === 'error' ? ' bad' : ''}`}><span className="dot" />{stateLabel(s.state)}</span>}</div>
      <div className="controls">
        <div className="field"><label htmlFor="caption-target">{t('caption_target')}</label><Select id="caption-target" value={captionTarget.value} items={targetItems} onValueChange={value => { captionTarget.value = value as Target }} /></div>
        {source.value === 'system' && active.value
          ? <Button variant="filled" disabled={operation.value} icon={<Square />} onClick={() => void action('stop_recording')}>{t('caption_stop')}</Button>
          : <Button variant="filled" disabled={active.value || !isDesktop} icon={<Captions />} onClick={() => void action('start_system')}>{t('caption_open')}</Button>}
        {source.value === 'system' && !active.value && hasTranscript.value && <ExportControl sessionText />}
      </div>
      <div className="panel-foot">{t('caption_desc')}</div>
      <div role="status" aria-live="polite">{captionPublishFailed.value && <p className="message error">{t('caption_publish_failed')}</p>}</div>
      {captionPublishFailed.value && <Button onClick={retryCaptionPublish}>{t('caption_publish_retry')}</Button>}
      {source.value === 'system' && statusMessage(s) && <p className={`message${s.state === 'error' ? ' error' : ''}`} role="status">{statusMessage(s)}</p>}
      {captionTarget.value !== 'original' && <p className="hint">{t('caption_setup')}</p>}
    </section>
    <TranscriptPanel emptyText={t('empty_live')} /><p className="privacy-note">{t('privacy_note')}</p>
  </div>
}
