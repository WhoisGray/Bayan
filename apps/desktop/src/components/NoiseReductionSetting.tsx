import { Switch } from 'glisse'
import { t } from '../i18n'
import { settings } from '../store'
import { useStoreRevision } from '../react-store'

export default function NoiseReductionSetting() {
  useStoreRevision()
  return <section className="panel pad stack">
    <div className="setting">
      <div className="ai-notice"><h2>{t('noise_title')}</h2><p className="hint" id="noise-note">{t('noise_note')}</p></div>
      <Switch className="smart-switch" dir="ltr" aria-label={t('noise_title')} aria-describedby="noise-note" checked={settings.noiseReduction} onCheckedChange={enabled => { settings.noiseReduction = enabled }} />
    </div>
  </section>
}
