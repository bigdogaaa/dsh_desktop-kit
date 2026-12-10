import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import remote from '../remote.js'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import { SettingsFormModel, settingsTextField } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { CODEX_PERMISSION_MODES, CODEX_REASONING_EFFORTS, type CodexPreferences } from '../preferences.ts'
import { CodexSettings } from './CodexSettings.tsx'
import { en, NS, zh } from './locales.ts'

export const inject = ['remote', 'slots', 'locale', 'configForms']

export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(remote)
  const ui = ctx.inject(['remote.codexCatalog', ...inject.slice(1)], register)
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await unmount()
    throw error
  }
  return async () => { await ui.dispose(); await unmount() }
}

function register(ctx: Context): void {
  const bundle = 'dsh-local-codex'
  ctx.effect(() => ctx.locale.register(NS, { en, zh }))
  const form = new SettingsFormModel(ctx.configForms.get<CodexPreferences>('subagent-codex'), [
    settingsTextField('model'),
    {
      ...settingsTextField('reasoningEffort'),
      parse: text => text === '' ? { kind: 'clear' }
        : CODEX_REASONING_EFFORTS.some(effort => effort === text) ? { kind: 'set', value: text } : undefined,
    },
    {
      ...settingsTextField('permissionMode'),
      parse: text => CODEX_PERMISSION_MODES.some(mode => mode === text) ? { kind: 'set', value: text } : undefined,
    },
  ])
  const state = form.bind(() => ({
    ...form.shell(),
    model: form.field('model').text,
    reasoningEffort: form.field('reasoningEffort').text,
    permissionMode: form.field('permissionMode').text,
  }))
  ctx.effect(() => () => { form.dispose() })
  const loadModels = async (signal: AbortSignal) => {
    const result = await ctx.remote.codexCatalog.list(signal)
    if (!result.ok && result.error.code === 'codexCatalog/not-found') return
    if (!result.ok) throw result.error
    return result.value
  }
  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config',
    key: bundle,
    locale: NS,
    inject: () => ({ ...form.actions(), hooks: { codexSettings: state }, loadModels }),
  }, CodexSettings))
}
