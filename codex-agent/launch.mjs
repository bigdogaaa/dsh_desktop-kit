import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, realpath, stat } from 'node:fs/promises';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRIDGE_TOKEN_ENV, connectModel } from './model.mjs';
import { getCodexBinary, installCodex } from './native.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const usage = `Usage:
  node launch.mjs install
  node launch.mjs check
  node launch.mjs chat [workspace]
  node launch.mjs resume [workspace] [session-id]
  node launch.mjs exec [Codex exec options or subcommands, e.g. --json "prompt"]

exec uses the default workspace unless overridden with Codex's -C option.
Set CODEX_AGENT_SSH_HOST, CODEX_AGENT_MODEL, and CODEX_AGENT_SERVER_KEY_FILE to configure the vLLM endpoint.`;

async function checkResponses(bridge, model) {
  const response = await fetch(bridge.baseUrl + '/responses', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + bridge.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model.id, input: 'Reply with the single word OK.', max_output_tokens: 256,
      stream: true, store: false,
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw Error(`vLLM /responses returned HTTP ${response.status}: ${body?.error?.message ?? response.statusText}`);
  }
  const events = await response.text();
  if (!/^event: response\.completed\r?$/m.test(events) ||
      !/^event: response\.output_text\.delta\r?$/m.test(events)) {
    throw Error('vLLM did not complete a streamed Responses request with text');
  }
}

async function runCodex(command, args, bridge, model) {
  const defaultWorkspace = join(root, 'work');
  const home = resolve(process.env.CODEX_AGENT_HOME || join(root, '.state', 'home'));
  const workspaceArg = command === 'exec' ? undefined : args[0];
  if (!workspaceArg) await mkdir(defaultWorkspace, { recursive: true });
  const workspace = await realpath(workspaceArg || defaultWorkspace);
  if (!(await stat(workspace)).isDirectory()) throw Error('Workspace must be a directory');
  await mkdir(home, { recursive: true });
  const options = [
    'model=' + JSON.stringify(model.id),
    'model_provider="qwen_ssh"',
    'model_providers.qwen_ssh.name="Qwen over SSH"',
    'model_providers.qwen_ssh.base_url=' + JSON.stringify(bridge.baseUrl),
    'model_providers.qwen_ssh.env_key=' + JSON.stringify(BRIDGE_TOKEN_ENV),
    'model_providers.qwen_ssh.wire_api="responses"',
    'model_providers.qwen_ssh.requires_openai_auth=false',
    'model_providers.qwen_ssh.stream_idle_timeout_ms=3000000',
    'web_search="disabled"',
    'analytics.enabled=false',
    'feedback.enabled=false',
    'features.plugins=false',
    'features.multi_agent=false',
    'sandbox_mode="workspace-write"',
    'shell_environment_policy.exclude=' + JSON.stringify([BRIDGE_TOKEN_ENV]),
    'approval_policy=' + (command === 'exec' ? '"never"' : '"on-request"'),
  ];
  if (Number.isSafeInteger(model.max_model_len) && model.max_model_len > 0) {
    options.push('model_context_window=' + model.max_model_len);
  }
  if (process.platform === 'win32') options.push('windows.sandbox="unelevated"');
  const config = options.flatMap(option => ['-c', option]);
  const nativeArgs = {
    chat: ['--no-daemon', '-C', workspace],
    resume: ['resume', '--no-daemon', '-C', workspace, ...(args[1] ? [args[1]] : ['--last'])],
    exec: ['exec', '--skip-git-repo-check', ...args],
  }[command];
  const exe = await getCodexBinary(root);
  const env = { ...process.env, CODEX_HOME: home, [BRIDGE_TOKEN_ENV]: bridge.token };
  if (process.platform === 'win32' && exe !== 'codex.exe') {
    env.PATH = [join(dirname(exe), '..', 'codex-path'), process.env.PATH].join(delimiter);
  }
  const child = spawn(exe, [...config, ...nativeArgs], {
    cwd: workspace,
    env,
    stdio: 'inherit',
  });
  try {
    const [code, signal] = await once(child, 'exit');
    return code ?? (signal === 'SIGINT' ? 130 : 1);
  } catch (error) {
    if (error.code === 'ENOENT') throw Error('Codex CLI not found. Install it or set CODEX_AGENT_BIN to the native executable.');
    throw error;
  }
}

async function main() {
  const [command = 'chat', ...args] = process.argv.slice(2);
  if (['help', '-h', '--help'].includes(command)) {
    console.log(usage);
    return 0;
  }
  if (!['install', 'check', 'chat', 'resume', 'exec'].includes(command) ||
      (command !== 'exec' && args.length > { install: 0, check: 0, chat: 1, resume: 2 }[command])) {
    throw Error(usage);
  }
  if (command === 'install') {
    await installCodex(root);
    return 0;
  }
  const { bridge, model, host, port } = await connectModel();
  try {
    if (command !== 'check') return await runCodex(command, args, bridge, model);
    await checkResponses(bridge, model);
    console.log(JSON.stringify({
      ssh_host: host, port, model: model.id, weights: model.root,
      context_window: model.max_model_len, responses_stream: 'ok',
    }, null, 2));
    return 0;
  } finally {
    bridge.close();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
