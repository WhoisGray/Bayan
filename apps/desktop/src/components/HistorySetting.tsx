import { useState } from 'react'
import { Switch } from 'glisse'
import { history, historyErrorKey, setHistoryEnabled } from '../history'
import { t, type Key } from '../i18n'
import { isDesktop } from '../store'
import { useStoreRevision } from '../react-store'

export default function HistorySetting() {
  useStoreRevision()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Key>()
  async function change(enabled: boolean) {
    setBusy(true); setError(undefined)
    try { await setHistoryEnabled(enabled) } catch (reason) { setError(historyErrorKey(reason)) } finally { setBusy(false) }
  }
  return <section className="panel pad stack">
    <div className="setting">
      <div className="ai-notice"><h2>{t('history_setting')}</h2><p className="hint" id="history-note">{t('history_setting_note')}</p></div>
      <Switch className="smart-switch" dir="ltr" aria-label={t('history_setting')} aria-describedby="history-note" disabled={!isDesktop || busy} checked={history.enabled} onCheckedChange={enabled => void change(enabled)} />
    </div>
    {error && <p className="ai-result ai-bad" role="alert">{t(error)}</p>}
  </section>
}
