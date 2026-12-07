import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { BRIDGE_TOKEN_ENV } from '../codex-agent/model.mjs';

export const qwenInstance = 'codex-qwen';

async function replaceFile(path, contents) {
  const pending = path + '.' + randomUUID() + '.tmp';
  await writeFile(pending, contents, { flag: 'wx' });
  try {
    await rename(pending, path);
  } catch (error) {
    await unlink(pending).catch(() => {});
    throw error;
  }
}

export async function prepareProfile(state, codexBinary, { bridge, model }) {
  const t3Home = join(state, 't3-home');
  const codexHome = join(state, 'codex-qwen-home');
  const userdata = join(t3Home, 'userdata');
  await Promise.all([mkdir(userdata, { recursive: true }), mkdir(codexHome, { recursive: true })]);
  // T3 0.1.14 uses this marker to skip registering its CLI in the Windows user PATH.
  await writeFile(join(userdata, 'cli-command-first-launch'), '', { flag: 'wx' }).catch(error => {
    if (error.code !== 'EEXIST') throw error;
  });

  const context = Number.isSafeInteger(model.max_model_len) && model.max_model_len > 0
    ? 'model_context_window = ' + model.max_model_len : '';
  const configFile = join(codexHome, 'config.toml');
  const existing = await readFile(configFile, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const initial = `model = ${JSON.stringify(model.id)}
model_provider = "qwen_ssh"
${context}
web_search = "disabled"
sandbox_mode = "workspace-write"
approval_policy = "on-request"
analytics.enabled = false
feedback.enabled = false
shell_environment_policy.exclude = ${JSON.stringify([BRIDGE_TOKEN_ENV])}
windows.sandbox = "unelevated"

[model_providers.qwen_ssh]
name = "Qwen over SSH"
base_url = ${JSON.stringify(bridge.baseUrl)}
wire_api = "responses"
env_key = ${JSON.stringify(BRIDGE_TOKEN_ENV)}
requires_openai_auth = false
supports_websockets = false
stream_idle_timeout_ms = 3000000
`;
  let config = initial;
  if (existing !== null) {
    const provider = /^(\[model_providers\.qwen_ssh\][^\r\n]*\r?\n)([\s\S]*?)(?=^\[|$(?![\s\S]))/m;
    const section = provider.exec(existing);
    if (!section || !/^base_url\s*=/m.test(section[2])) {
      throw new Error('Existing T3 Codex configuration has no Qwen endpoint to update.');
    }
    // Keep the plugin and marketplace tables. CAM setup recognizes the updated
    // endpoint and registers the new SSH bridge using its own managed block.
    config = existing.replace(provider, (_, header, body) => header + body.replace(
      /^base_url\s*=.*$/m, () => 'base_url = ' + JSON.stringify(bridge.baseUrl),
    )).replace(/^model\s*=.*$/m, () => 'model = ' + JSON.stringify(model.id));
    if (/^model_context_window\s*=/m.test(config)) {
      config = config.replace(/^model_context_window\s*=.*(?:\r?\n|$)/m, () => context ? context + '\n' : '');
    } else if (context) {
      config = config.replace(/^model_provider\s*=.*$/m, line => line + '\n' + context);
    }
  }
  await replaceFile(configFile, config);

  const file = join(userdata, 'settings.json');
  const settings = await readFile(file, 'utf8').then(JSON.parse, error => {
    if (error.code !== 'ENOENT') throw error;
    return {};
  });
  const providers = settings.providerInstances ??= {};
  const previous = providers[qwenInstance] ?? {};
  const oldModel = previous.config?.customModels?.[0]?.slug;
  const name = model.root?.includes('Qwen3.8-Flash-Next-FP8') ? 'Qwen3.8 Flash Next' : model.id;
  providers[qwenInstance] = {
    ...previous,
    driver: 'codex',
    displayName: 'Qwen SSH',
    enabled: true,
    config: {
      ...previous.config,
      setupMode: 'existing',
      enabled: true,
      binaryPath: codexBinary,
      homePath: codexHome,
      customModels: [{ slug: model.id, name }],
    },
  };
  if (!('defaultModelSelection' in settings) ||
      (settings.defaultModelSelection?.instanceId === qwenInstance &&
       settings.defaultModelSelection?.model === oldModel)) {
    settings.defaultModelSelection = { instanceId: qwenInstance, model: model.id };
  }
  settings.defaultRuntimeMode ??= 'approval-required';
  await replaceFile(file, JSON.stringify(settings, null, 2) + '\n');

  return {
    t3Home,
    env: {
      ...process.env,
      PATH: [join(dirname(codexBinary), '..', 'codex-path'), process.env.PATH].join(delimiter),
      T3CODE_HOME: t3Home,
      T3CODE_TELEMETRY_ENABLED: 'false',
      T3CODE_DISABLE_AUTO_UPDATE: 'true',
      T3CODE_LAN: 'false',
      [BRIDGE_TOKEN_ENV]: bridge.token,
    },
  };
}
