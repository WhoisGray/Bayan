import { useEffect, useState } from 'react'
import { Button, Combobox, Input } from 'glisse'
import { invoke } from '@tauri-apps/api/core'
import { Select } from './Select'
import { t, type Key } from '../i18n'
import { activeProvider, aiErrorKey, aiSettings, confirmProvider, loadAiSettings, providerHost, saveKey, saveProvider, type AiProvider, type AiProviderId } from '../ai'
import { isDesktop } from '../store'
import { useStoreRevision } from '../react-store'

const labels: Record<AiProviderId, Key> = { ollama: 'ai_provider_ollama', lmstudio: 'ai_provider_lmstudio', openrouter: 'ai_provider_openrouter', openai: 'ai_provider_openai', custom: 'ai_provider_custom' }
const enter = (event: React.KeyboardEvent<HTMLInputElement>) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }

function ProviderFields({ provider }: { provider: AiProvider }) {
  const [baseUrl, setBaseUrl] = useState(provider.baseUrl)
  const [model, setModel] = useState(provider.model)
  const [key, setKey] = useState('')
  const [models, setModels] = useState<string[]>()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ good: boolean; key: Key }>()
  // The saved address is normalized, so show what will really be used.
  useEffect(() => { setBaseUrl(provider.baseUrl) }, [provider.baseUrl])
  useEffect(() => { setModels(undefined) }, [provider.origin])

  async function attempt(work: () => Promise<Key | void>) {
    setResult(undefined)
    try {
      const good = await work()
      if (good) setResult({ good: true, key: good })
    } catch (error) { setResult({ good: false, key: aiErrorKey(error) }) }
  }
  const save = (nextModel = model) => saveProvider(provider.id, baseUrl, nextModel)
  const storeKey = async () => { await saveKey(provider.id, key.trim()); setKey('') }
  const saveChanged = () => { if (baseUrl.trim() !== provider.baseUrl || model.trim() !== provider.model) void attempt(() => save()) }
  const online = (work: () => Promise<Key | void>) => {
    setBusy(true)
    void attempt(async () => { await save(); if (key.trim()) await storeKey(); return work() }).finally(() => setBusy(false))
  }
  const list = async () => { setModels(await invoke<string[]>('ai_list_models')) }

  return <>
    <div className="setting setting-field"><label htmlFor="ai-url">{t('ai_base_url')}</label>
      <Input id="ai-url" dir="ltr" type="url" spellCheck={false} maxLength={2048} placeholder="https://example.com/v1" value={baseUrl} readOnly={provider.id !== 'custom'} onValueChange={setBaseUrl} onBlur={saveChanged} onKeyDown={enter} /></div>
    <div className="setting setting-field"><div><label htmlFor="ai-key">{t('ai_key')}</label><p className="hint">{t(provider.keySaved ? 'ai_key_saved' : provider.local ? 'ai_key_optional' : 'ai_key_missing')}</p></div>
      <div className="actions">
        <Input id="ai-key" dir="ltr" type="password" autoComplete="off" spellCheck={false} maxLength={1024} value={key} onValueChange={setKey} />
        <Button disabled={!key.trim() || !provider.origin} onClick={() => void attempt(storeKey)}>{t('ai_key_save')}</Button>
        {provider.keySaved && <Button destructive onClick={() => void attempt(() => saveKey(provider.id, ''))}>{t('ai_key_delete')}</Button>}
      </div></div>
    <div className="setting setting-field"><div><label htmlFor="ai-model">{t('ai_model')}</label><p className="hint">{t('ai_model_note')}</p></div>
      <div className="actions">
        <Input id="ai-model" dir="ltr" spellCheck={false} maxLength={256} value={model} onValueChange={setModel} onBlur={saveChanged} onKeyDown={enter} />
        <Button disabled={busy} onClick={() => online(list)}>{t('ai_models_load')}</Button>
        {models && models.length > 0 && <Combobox dir="ltr" aria-label={t('ai_models_available')} placeholder={t('ai_models_available')} empty={t('ai_models_none')} items={models.map(value => ({ value }))} value={models.includes(model) ? model : null}
          onValueChange={value => { if (value) { setModel(value); void attempt(() => save(value)) } }} />}
        {models?.length === 0 && <span className="hint">{t('ai_models_none')}</span>}
      </div></div>
    {!provider.local && provider.origin && <div className="setting">
      <p className="hint warn ai-notice">{t('ai_notice')} <bdi dir="ltr">{providerHost(provider)}</bdi></p>
      {provider.confirmed ? <span className="chip good">{t('ai_confirmed')}</span> : <Button onClick={() => void attempt(() => confirmProvider(provider))}>{t('ai_confirm')}</Button>}
    </div>}
    <div className="setting"><div role="status" aria-live="polite" className="ai-result">{busy ? t('ai_testing') : result && <span className={result.good ? 'ai-good' : 'ai-bad'}>{t(result.key)}</span>}</div>
      <Button variant="filled" disabled={busy} onClick={() => online(async () => { if (!models) await list().catch(() => {}); await invoke('ai_test_connection'); return 'ai_test_ok' })}>{t('ai_test')}</Button></div>
  </>
}

export default function AiConnection() {
  useStoreRevision()
  const [error, setError] = useState<Key>()
  useEffect(() => { if (isDesktop) loadAiSettings().catch(reason => setError(aiErrorKey(reason))) }, [])
  const provider = activeProvider()
  const choose = (id: string) => {
    const next = aiSettings.value?.providers.find(item => item.id === id)
    setError(undefined)
    if (next) saveProvider(next.id, next.baseUrl, next.model).catch(reason => setError(aiErrorKey(reason)))
  }
  return <section className="panel pad stack" aria-labelledby="ai-title">
    <h2 id="ai-title">{t('ai_title')}</h2><p className="hint">{t('ai_intro')}</p>
    {!isDesktop && <p className="hint">{t('ai_desktop_only')}</p>}
    {error && <p className="ai-bad" role="alert">{t(error)}</p>}
    {provider && <>
      <div className="setting setting-field"><label htmlFor="ai-provider">{t('ai_provider')}</label>
        <Select id="ai-provider" aria-label={t('ai_provider')} value={provider.id} items={(aiSettings.value?.providers ?? []).map(item => ({ value: item.id, label: t(labels[item.id]) }))} onValueChange={choose} /></div>
      <ProviderFields key={provider.id} provider={provider} />
    </>}
  </section>
}
