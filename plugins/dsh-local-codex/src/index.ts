/**
 * Profile-named Codex one-shot subagent provider. Every accepted run starts a
 * fresh locally installed Codex with `app-server --stdio` in the
 * delegating Session's workspace and publishes only after an ephemeral thread exists.
 *
 * @module dsh-local-codex
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import {
  assertPositiveFinite,
  NO_START_CAPABILITIES,
  assertUsableCwd,
  type ResolvedSubagentStartRequest,
  type SubagentCapabilities,
  type SubagentProvider,
} from '@deepseek-ai/dsh-subagent'
import {
  DEFAULT_DISPOSE_GRACE_MS,
  codexAppServerArgv,
  codexStartupFailure,
  disposeCodexChild,
  startCodexRun,
  type CodexRunSpec,
} from './run.ts'
import {
  CODEX_PERMISSION_MODES,
  CODEX_REASONING_EFFORTS,
  DEFAULT_CODEX_PERMISSION_MODE,
  type CodexCatalogSnapshot,
} from './preferences.ts'
import { discoverCodexExecutable } from './local-runtime.ts'
import { CodexAppServerWire } from './wire.ts'

export const name = 'subagent-codex'
export const inject = ['subagents', 'subprocess']

const DEFAULT_PROVIDER_NAME = 'codex'

/** Profile-owned settings. New runs read the three live fields at startup. */
export const Config = z.object({
  providerName: z.string().min(1).default(DEFAULT_PROVIDER_NAME),
  model: z.string().min(1).volatile(),
  reasoningEffort: z.union([...CODEX_REASONING_EFFORTS]).volatile(),
  env: z.dict(z.string()).default({}),
  executable: z.string().min(1),
  permissionMode: z.union([...CODEX_PERMISSION_MODES])
    .default(DEFAULT_CODEX_PERMISSION_MODE).volatile(),
  disposeGraceMs: z.number().default(DEFAULT_DISPOSE_GRACE_MS),
})

export type Config = ReturnType<typeof Config>
type ResolvedConfig = Partial<Config> & Pick<Config, 'providerName' | 'env' | 'disposeGraceMs'>

declare module '@deepseek-ai/cordis' {
  interface Context {
    codexCatalog: CodexCatalog
  }
}

/** Read-only catalog for the bundle's model picker. */
export class CodexCatalog extends TypertRemoteService {
  constructor(ctx: Context, private readonly config: ResolvedConfig) {
    super(ctx, 'codexCatalog', { namespace: 'codexCatalog' })
  }

  @Remote
  async list(signal: AbortSignal): Promise<CodexCatalogSnapshot> {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)])
    const executable = await discoverCodexExecutable(deadline, this.config.executable)
    if (executable === undefined) throw new RemoteError('codexCatalog/not-found', 'No local Codex executable found', {})
    try {
      deadline.throwIfAborted()
      const child = this.ctx.subprocess.spawn({
        argv: codexAppServerArgv(executable),
        cwd: process.cwd(),
        stdio: { stdin: 'pipe', stdout: 'pipe', stderr: { maxBytes: 4096 } },
        graceMs: this.config.disposeGraceMs,
        env: this.config.env,
      })
      const wire = new CodexAppServerWire(child.stdout!, child.stdin!, DEFAULT_CODEX_PERMISSION_MODE)
      try {
        wire.start()
        const userAgent = await wire.initialize(deadline)
        const models = await wire.listModels(deadline)
        return { executable, userAgent, models }
      } finally {
        await disposeCodexChild(wire, child)
      }
    } catch (_error) {
      signal.throwIfAborted()
      throw new RemoteError('codexCatalog/unavailable', 'Could not load Codex models', {})
    }
  }
}

class CodexProvider implements SubagentProvider {
  readonly capabilities: SubagentCapabilities = NO_START_CAPABILITIES
  readonly inheritsParentContext = false

  constructor(
    readonly name: string,
    private readonly ctx: Context,
    private readonly config: ResolvedConfig,
  ) {}

  async start(request: ResolvedSubagentStartRequest) {
    let cwd: string
    try {
      cwd = assertUsableCwd('subagent-codex', 'child cwd', request.cwd)
    } catch (error: unknown) {
      if (request.signal.aborted) {
        throw new Error(
          'subagent-codex: request was aborted before app-server startup',
        )
      }
      throw codexStartupFailure(error)
    }
    const model = this.config.model?.get()
    const reasoningEffort = this.config.reasoningEffort?.get()
    const permissionMode = this.config.permissionMode?.get() ?? DEFAULT_CODEX_PERMISSION_MODE
    const executable = await discoverCodexExecutable(request.signal, this.config.executable)
    if (executable === undefined) {
      throw new Error('subagent-codex: no local Codex executable found; install Codex or configure its executable path')
    }
    const spec: CodexRunSpec = {
      cwd,
      executable,
      model,
      reasoningEffort,
      permissionMode,
      env: this.config.env,
      disposeGraceMs: this.config.disposeGraceMs,
      spawn: spawnSpec => this.ctx.subprocess.spawn(spawnSpec),
      onError: (error, stopReason) => {
        this.ctx.logger.warn(
          `subagent-codex "${this.name}": child run failed (${stopReason}): ${error.message}`,
        )
      },
    }
    return startCodexRun(request, spec)
  }
}

/**
 * Register one Profile-named Codex provider.
 * @param ctx - context carrying shared subagent and subprocess services.
 * @param config - registry name, live preferences, child environment, and disposal grace.
 */
export function apply(ctx: Context, config: Partial<Config>): void {
  const resolved: ResolvedConfig = {
    ...config,
    providerName: config.providerName ?? DEFAULT_PROVIDER_NAME,
    env: config.env ?? {},
    disposeGraceMs: config.disposeGraceMs ?? DEFAULT_DISPOSE_GRACE_MS,
  }
  assertPositiveFinite(
    'subagent-codex',
    'disposeGraceMs',
    resolved.disposeGraceMs,
  )
  if (resolved.disposeGraceMs > MAX_TIMER_DELAY_MS) {
    throw new Error(
      `subagent-codex: disposeGraceMs must be no greater than ${MAX_TIMER_DELAY_MS}`,
    )
  }
  ctx.subagents.registerProvider(new CodexProvider(
    resolved.providerName,
    ctx,
    resolved,
  ))
  if (resolved.providerName === DEFAULT_PROVIDER_NAME) {
    ctx.inject(['typert'], child => { child.plugin(CodexCatalog, resolved) })
  }
}
