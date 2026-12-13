import { Button, Dialog } from 'glisse'
import { UsersRound } from 'lucide-react'
import { formatNumber, t } from '../i18n'
import { useStoreRevision } from '../react-store'
import { detection, detectSpeakers, downloadModel } from '../speaker-detection'
import { active, audio, committed, isDesktop, separateChannels, sessionId, speakers } from '../store'

/** Offered while the whole audio is in memory, unless the channels already tell the speakers apart. */
export default function DetectSpeakers() {
  useStoreRevision()
  if (!isDesktop || active.value || !committed.value.length || !audio.seconds || audio.truncated || separateChannels.value) return null
  const { asking, state } = detection
  const message = detection.session === sessionId.value && detection.message
  return <div className="detect-speakers">
    <Button size="sm" icon={<UsersRound />} disabled={!!state} onClick={() => void detectSpeakers()}>{t(Object.keys(speakers.value).length ? 'detect_again' : 'detect_start')}</Button>
    <p className="hint" role="status" aria-live="polite">{t(state === 'downloading' ? 'detect_downloading' : state ? 'detect_running' : 'detect_note')}</p>
    {message && <p className="message error" role="alert">{t(message)}</p>}
    <Dialog open={!!asking} onOpenChange={open => { if (!open) detection.asking = null }} title={t('detect_consent_title')}
      description={asking && <>{t('detect_consent_note')} {t('detect_source')} <bdi dir="ltr">{asking.host}</bdi>. {t('detect_size')} {formatNumber(Math.round(asking.bytes / 1e5) / 10)} {t('detect_megabytes')}.</>}
      actions={<><Button onClick={() => { detection.asking = null }}>{t('cancel')}</Button><Button variant="filled" onClick={() => void downloadModel()}>{t('detect_download')}</Button></>} />
  </div>
}
