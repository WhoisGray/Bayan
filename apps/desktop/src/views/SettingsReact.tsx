import { SegmentedControl, Slider } from 'glisse'
import { dictionaryEntries, dictionaryRecovery, isDesktop, persianFonts, recoverSavedDictionary, replaceDictionary, retryDictionary, settings } from '../store'
import { t } from '../i18n'
import { useStoreRevision } from '../react-store'
import AiConnection from '../components/AiConnection'
import DictationSettings from '../components/DictationSettings'
import FastFilesSetting from '../components/FastFilesSetting'
import NoiseReductionSetting, { CloseSetting } from '../components/NoiseReductionSetting'
import HistorySetting from '../components/HistorySetting'
import SmartTextSettings from '../components/SmartTextSettings'
import { exportDictionary, importDictionary } from '../../../../packages/transcript-utils/dictionary.ts'
import { invoke } from '@tauri-apps/api/core'

// Glisse positions the segmented indicator in left-to-right coordinates.
function SettingsSegments({ items, rtl, ...props }: React.ComponentProps<typeof SegmentedControl> & { rtl: boolean }) {
  return <SegmentedControl {...props} className="setting-segments" dir="ltr" items={rtl ? [...items].reverse() : items} />
}

export function SettingsReact() {
  useStoreRevision()
  const saveFile = async (name: string, content: string) => {
    if (isDesktop) { await invoke('save_export', { name, content }); return }
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
    const link = document.createElement('a'); link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url)
  }
  return <div className="view">
    <header className="view-head"><h1>{t('settings_title')}</h1><p>{t('settings_intro')}</p></header>
    <section className="panel pad stack">
      <div className="setting">
        <div><h2>{t('settings_ui_language')}</h2><p className="hint">{t('settings_ui_language_note')}</p></div>
        <SettingsSegments rtl={settings.locale === 'fa'} aria-label={t('settings_ui_language')} value={settings.locale} items={[{ value: 'fa', label: 'فارسی' }, { value: 'en', label: 'English' }]} onValueChange={value => { if (value === 'fa' || value === 'en') settings.locale = value }} />
      </div>
      <div className="setting">
        <h2>{t('glass_appearance')}</h2>
        <SettingsSegments rtl={settings.locale === 'fa'} aria-label={t('glass_appearance')} value={settings.glassMode}
          items={[{ value: 'regular', label: t('glass_regular') }, { value: 'clear', label: t('glass_clear') }]}
          onValueChange={value => { if (value === 'regular' || value === 'clear') settings.glassMode = value }} />
      </div>
      <div className="setting column">
        <div><h2>{t('settings_font')}</h2><p className="hint">{t('settings_font_note')}</p></div>
        <div className="font-grid" role="radiogroup" aria-label={t('settings_font')}>
          {persianFonts.map(font => <button key={font.id} type="button" role="radio" className={`font-card${settings.persianFont === font.id ? ' on' : ''}`} aria-checked={settings.persianFont === font.id} onClick={() => { settings.persianFont = font.id }}>
            <span className="font-sample" dir="rtl" style={{ fontFamily: `'${font.family}'` }}>سلام دنیا ۱۲۳</span>
            <span className="font-name">{font.label[settings.locale]}</span>
          </button>)}
        </div>
      </div>
      <div className="setting">
        <div><h2>{t('settings_size')}</h2></div>
        <div className="range"><Slider dir="ltr" aria-label={t('settings_size')} min={14} max={32} step={1} value={settings.fontSize} onValueChange={value => { settings.fontSize = value }} /><span className="mono" dir="ltr">{settings.fontSize}px</span></div>
      </div>
      <div className="setting column">
        <div><h2>{t('settings_preview')}</h2><p className="hint">{t('settings_auto_detect')}</p></div>
        <div className="preview" style={{ fontSize: settings.fontSize + 'px' }}>
          <p className="seg-text fa" dir="rtl" lang="fa">{t('preview_fa')}</p>
          <p className="seg-text en" dir="ltr" lang="en">{t('preview_en')}</p>
        </div>
      </div>
    </section>
    <DictationSettings />
    <FastFilesSetting />
    <NoiseReductionSetting />
    {isDesktop && <CloseSetting />}
    <HistorySetting />
    <AiConnection />
    <SmartTextSettings locale={settings.locale} options={{ mode: settings.writingMode, digits: settings.digits, normalizationEnabled: settings.normalizationEnabled, dictionaryEnabled: settings.dictionaryEnabled }} entries={dictionaryEntries.value}
      onOptionsChange={value => { settings.writingMode = value.mode; settings.digits = value.digits; settings.normalizationEnabled = value.normalizationEnabled; settings.dictionaryEnabled = value.dictionaryEnabled }}
      onSave={entry => replaceDictionary([...dictionaryEntries.value.filter(item => item.id !== entry.id), { ...entry, caseSensitive: !!entry.caseSensitive }])}
      onDelete={id => replaceDictionary(dictionaryEntries.value.filter(entry => entry.id !== id))}
      onImport={json => replaceDictionary(importDictionary(json))}
      onExport={() => saveFile('dictionary.json', exportDictionary(dictionaryEntries.value))}
      recovery={dictionaryRecovery.value} onRetry={retryDictionary} onRecover={recoverSavedDictionary}
      onExportDamaged={() => { if (dictionaryRecovery.value.kind !== 'unreadable' || dictionaryRecovery.value.raw === null) throw new Error('No readable data'); return saveFile('damaged-dictionary.json', dictionaryRecovery.value.raw) }} />
  </div>
}

export default SettingsReact
