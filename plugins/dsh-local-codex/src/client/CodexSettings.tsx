import { useEffect, useState } from 'react'
import { Input, SettingsForm, type SettingsFormActions, type SettingsFormShell } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import {
  CODEX_PERMISSION_MODES,
  CODEX_REASONING_EFFORTS,
  DEFAULT_CODEX_PERMISSION_MODE,
  type CodexCatalogModel,
  type CodexCatalogSnapshot,
  type CodexReasoningEffort,
} from '../preferences.ts'
import type { NS } from './locales.ts'
import css from './CodexSettings.module.css'

interface SettingsState extends SettingsFormShell {
  model: string
  reasoningEffort: string
  permissionMode: string
}

type Props = PropsRuntime<'plugins.bundle.config'> & PropsLocale<typeof NS> & InjectFace<SettingsFormActions & {
  hooks: { codexSettings: SnapshotStore<SettingsState> }
  loadModels: (signal: AbortSignal) => Promise<CodexCatalogSnapshot | undefined>
}>

const CUSTOM_MODEL = ':custom'

export function CodexSettings(props: Props) {
  const { t, edit, loadModels, view } = props
  const state = props.useCodexSettings(value => value)
  const [enteringCustomModel, setEnteringCustomModel] = useState(false)
  const [catalog, setCatalog] = useState<CodexCatalogSnapshot>()
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | 'error' | 'missing'>('loading')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    if (view !== 'page' || !state.available) return
    const controller = new AbortController()
    setCatalogStatus('loading')
    void loadModels(controller.signal).then(result => {
      if (controller.signal.aborted) return
      setCatalog(result)
      setCatalogStatus(result === undefined ? 'missing' : 'ready')
    }, () => {
      if (!controller.signal.aborted) setCatalogStatus('error')
    })
    return () => controller.abort()
  }, [view, state.available, loadModels, refresh])
  if (view === 'summary') return t('summary')

  const models = catalog?.models ?? []
  const selectedModel = models.find(model => model.model === state.model)
  const customModel = enteringCustomModel || (state.model !== '' && selectedModel === undefined)
  const efforts = selectedModel?.efforts.filter((effort): effort is CodexReasoningEffort =>
    CODEX_REASONING_EFFORTS.some(known => known === effort)) ?? CODEX_REASONING_EFFORTS
  const renderModel = ({ model, displayName }: CodexCatalogModel) => (
    <option key={model} value={model}>{displayName === model ? model : `${displayName} (${model})`}</option>
  )
  const disabled = !state.writable || state.saving
  return <SettingsForm state={state} onSave={props.save} onDiscard={props.discard} labels={{
    unavailable: t('unavailable'), readOnly: t('readOnly'), saveFailed: t('saveFailed'),
    save: t('save'), saving: t('saving'),
  }}>
    <h4>{t('title')}</h4>
    <p className={css.hint}>{t('summary')}</p>
    {catalog ? <div className={css.field}>
      <span>{t('localCodex')} {catalog.userAgent}</span>
      <code className={css.runtimePath}>{catalog.executable}</code>
    </div> : null}
    <label className={css.field}>
      <span>{t('model')}</span>
      <select value={customModel ? CUSTOM_MODEL : state.model} disabled={disabled} onChange={event => {
        const selected = event.currentTarget.value
        setEnteringCustomModel(selected === CUSTOM_MODEL)
        if (selected === CUSTOM_MODEL) return
        edit('model', selected)
        const nextModel = models.find(model => model.model === selected)
        if (state.reasoningEffort && nextModel && !nextModel.efforts.includes(state.reasoningEffort)) {
          edit('reasoningEffort', '')
        }
      }}>
        <option value="">{t('inherit')}</option>
        {models.filter(model => !model.hidden).map(renderModel)}
        {models.some(model => model.hidden) ? <optgroup label={t('hiddenModels')}>
          {models.filter(model => model.hidden).map(renderModel)}
        </optgroup> : null}
        <option value={CUSTOM_MODEL}>{t('customModel')}</option>
      </select>
    </label>
    <div className={css.catalogStatus}>
      {catalogStatus === 'loading' ? <span role="status">{t('modelsLoading')}</span> : null}
      {catalogStatus === 'error' ? <span role="status">{t('modelsFailed')}</span> : null}
      {catalogStatus === 'missing' ? <span role="status">{t('runtimeMissing')}</span> : null}
      {catalogStatus === 'ready' && models.length === 0 ? <span role="status">{t('modelsEmpty')}</span> : null}
      <button type="button" onClick={() => setRefresh(value => value + 1)} disabled={catalogStatus === 'loading'}>
        {t('refreshModels')}
      </button>
    </div>
    {customModel ? <label className={css.field}>
      <span>{t('modelId')}</span>
      <Input value={state.model} disabled={disabled} spellCheck={false}
        onChange={event => edit('model', event.currentTarget.value)} />
    </label> : null}
    <label className={css.field}>
      <span>{t('reasoning')}</span>
      <select value={state.reasoningEffort} disabled={disabled}
        onChange={event => edit('reasoningEffort', event.currentTarget.value)}>
        <option value="">{t('inherit')}</option>
        {state.reasoningEffort && !efforts.some(effort => effort === state.reasoningEffort)
          ? <option value={state.reasoningEffort} disabled>{state.reasoningEffort}</option> : null}
        {efforts.map(effort => <option key={effort} value={effort}>{t(effort)}</option>)}
      </select>
      <span className={css.hint}>{t('effortHint')}</span>
    </label>
    <label className={css.field}>
      <span>{t('permission')}</span>
      <select value={state.permissionMode || DEFAULT_CODEX_PERMISSION_MODE} disabled={disabled}
        onChange={event => edit('permissionMode', event.currentTarget.value)}>
        {CODEX_PERMISSION_MODES.map(mode => <option key={mode} value={mode}>{t(mode)}</option>)}
      </select>
    </label>
    {state.permissionMode === 'dangerously-bypass-approvals-and-sandbox'
      ? <p className={css.hint} role="status">{t('fullAccess')}</p>
      : null}
  </SettingsForm>
}
