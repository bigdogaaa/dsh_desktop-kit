import { execFile } from 'node:child_process'
import { accessSync, constants, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

function executable(file: string): string | undefined {
  if (!isAbsolute(file)) return
  try {
    if (!statSync(file).isFile()) return
    accessSync(file, constants.X_OK)
    return realpathSync(file)
  } catch {
    return
  }
}

/** Resolve the native Windows binary behind a global npm Codex shim. */
function npmWindowsExecutable(directory: string): string | undefined {
  const root = join(directory, 'node_modules', '@openai', 'codex')
  const cli = createRequire(join(root, 'package.json'))
  const triple = process.arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc'
  try {
    const manifest = cli.resolve(`@openai/codex-win32-${process.arch}/package.json`)
    return executable(join(dirname(manifest), 'vendor', triple, 'bin', 'codex.exe'))
  } catch {
    return executable(join(root, 'vendor', triple, 'bin', 'codex.exe'))
  }
}

async function windowsDesktopExecutable(signal: AbortSignal): Promise<string | undefined> {
  const root = process.env.SystemRoot
  if (!root || !isAbsolute(root)) return
  try {
    const { stdout } = await execFileAsync(join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      '(Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation',
    ], { cwd: root, signal, timeout: 3500, windowsHide: true, maxBuffer: 16384 })
    const location = stdout.trim()
    if (isAbsolute(location)) return executable(join(location, 'app', 'resources', 'codex.exe'))
  } catch {
    signal.throwIfAborted()
  }
}

/** Resolve an installed Codex without consulting the task workspace. */
export async function discoverCodexExecutable(
  signal: AbortSignal,
  configured?: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<string | undefined> {
  signal.throwIfAborted()
  if (configured !== undefined) return executable(configured)
  if (process.platform === 'win32') {
    const desktop = await windowsDesktopExecutable(signal)
    if (desktop !== undefined) return desktop
  }
  const path = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? ''
  for (const entry of path.split(delimiter)) {
    const directory = entry.replace(/^"(.*)"$/, '$1')
    if (!isAbsolute(directory)) continue
    const candidate = process.platform === 'win32'
      ? executable(join(directory, 'codex.exe')) ?? npmWindowsExecutable(directory)
      : executable(join(directory, 'codex'))
    if (candidate !== undefined) return candidate
  }
  if (process.platform === 'darwin') return executable('/Applications/Codex.app/Contents/Resources/codex')
}
