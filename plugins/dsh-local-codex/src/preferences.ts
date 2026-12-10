/** Settings shared by the DSH host provider and its browser form. */
export const CODEX_PERMISSION_MODES = [
  'never',
  'approve-for-me',
  'dangerously-bypass-approvals-and-sandbox',
] as const

export type CodexPermissionMode = typeof CODEX_PERMISSION_MODES[number]
export const DEFAULT_CODEX_PERMISSION_MODE: CodexPermissionMode = 'never'

export const CODEX_REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const
export type CodexReasoningEffort = typeof CODEX_REASONING_EFFORTS[number]

/** Model and reasoning options advertised by the configured Codex app-server. */
export interface CodexCatalogModel {
  model: string
  displayName: string
  hidden: boolean
  efforts: string[]
}

export interface CodexCatalogSnapshot {
  executable: string
  userAgent: string
  models: CodexCatalogModel[]
}

export interface CodexPreferences {
  model?: string | undefined
  reasoningEffort?: CodexReasoningEffort | undefined
  permissionMode?: CodexPermissionMode | undefined
}
import type {} from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'codexCatalog/unavailable': Record<string, never>
    'codexCatalog/not-found': Record<string, never>
  }
}
