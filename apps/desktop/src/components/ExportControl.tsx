import { Select } from './Select'
import { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Download } from 'lucide-react'
import { type ExportFormat } from '../../../../packages/transcript-utils/index.ts'
import { t } from '../i18n'
import { committed, exportSelected, exportSessionSnapshot, isDesktop, notice, partial, settings, source, status } from '../store'
import { useStoreRevision } from '../react-store'

const formats: ExportFormat[] = ['txt', 'srt', 'vtt', 'json', 'csv', 'tsv', 'md']
export default function ExportControl({ disabled = false, sessionText = false }: { disabled?: boolean; sessionText?: boolean }) {
  useStoreRevision()
  const [format, setFormat] = useState<ExportFormat | 'session'>('txt')
  const unavailable = disabled || (!sessionText && format !== 'session' && !committed.value.length)
  async function save() {
    if (!isDesktop || unavailable) return
    try {
      const selected = sessionText ? 'txt' : format
      const extension = selected === 'session' ? 'json' : selected
      const includePartial = extension === 'txt' && source.value !== 'file' && status.value.state === 'error' && partial.value.length > 0
      const content = selected === 'session' ? exportSessionSnapshot() : exportSelected(selected, settings.textVersion, includePartial)
      const saved = await invoke<boolean>('save_export', { name: `${selected === 'session' ? 'session-snapshot' : 'transcript'}.${extension}`, content })
      notice.value = saved ? t('saved') : ''
    } catch (error) { notice.value = `${t('save_failed')} ${String(error)}` }
  }
  return <span className="export-control" data-format={format}>
    {!sessionText && <Select size="sm" value={format} onValueChange={value => setFormat(value as ExportFormat | 'session')} items={[...formats.map(item => ({ value: item, label: item.toUpperCase() })), { value: 'session', label: t('export_snapshot') }]} aria-label={t('export')} disabled={disabled} />}
    {!sessionText && format === 'session' && <span className="hint">{t('export_snapshot_note')}</span>}
    <button type="button" className="ghost" disabled={unavailable} onClick={save}><Download size={15} />{sessionText ? t('save_session_text') : t('export')}</button>
  </span>
}
