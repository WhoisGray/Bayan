import { Button } from 'glisse'
import { history, retrySave } from '../history'
import { t } from '../i18n'
import { useStoreRevision } from '../react-store'

/** Tells whether the transcript in the editor is kept in history. Shows nothing when history does not apply. */
export default function HistoryStatus() {
  useStoreRevision()
  if (history.error) return <p className="message error" role="alert">{t(history.error)} {history.error !== 'history_error_not_found' && <Button size="sm" onClick={retrySave}>{t('history_retry')}</Button>}</p>
  if (!history.savedId) return null
  return <p className={`hint pad${history.enabled ? '' : ' warn'}`}>{t(history.enabled ? 'history_saved' : 'history_paused')}{history.restored && <> {t('history_no_audio')}</>}</p>
}
