import { Switch } from 'glisse'
import { Select } from './Select'
import { formatNumber, t } from '../i18n'
import { runtime, settings } from '../store'
import { useStoreRevision } from '../react-store'

export default function FastFilesSetting() {
  useStoreRevision()
  const cores = runtime.value?.logicalCores ?? settings.fastWorkers
  const items = Array.from({ length: cores }, (_, index) => ({ value: String(index + 1), label: formatNumber(index + 1) }))
  return <section className="panel pad stack">
    <div className="setting">
      <div className="ai-notice"><h2>{t('fast_title')}</h2><p className="hint" id="fast-note">{t('fast_note')}</p></div>
      <Switch className="smart-switch" dir="ltr" aria-label={t('fast_title')} aria-describedby="fast-note" checked={settings.fastFiles} onCheckedChange={enabled => { settings.fastFiles = enabled }} />
    </div>
    {settings.fastFiles && <div className="setting">
      <label htmlFor="fast-workers">{t('fast_workers')}</label>
      <Select id="fast-workers" value={String(Math.min(settings.fastWorkers, cores))} items={items} onValueChange={value => { settings.fastWorkers = Number(value) }} />
    </div>}
  </section>
}
