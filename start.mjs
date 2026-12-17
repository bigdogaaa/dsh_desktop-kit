import { spawn, fork } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { optional } from './desktop.mjs';

export async function connection(home, env, bridgeFactory) {
  const config = await optional(join(home, 'cordis.patch.yml')) ?? '';
  const output = config.match(/^# DSH_PPT_EXPORT_DIR: (".*")\s*$/m)?.[1]
    ?? config.match(/name: \.\/dsh-kit-boundary\.mjs\s+config:\s+output: (".*")\s*$/m)?.[1];
  const options = { ...env, DSH_HOME: home, DSH_TASK_DATA: env.DSH_TASK_DATA ?? '1' };
  if (output) options.DSH_PPT_EXPORT_DIR = JSON.parse(output);
  if (!config.includes('# Qwen connection')) return { env: options };
  const modelId = env.DSH_KIT_QWEN_MODEL;
  if (!modelId?.trim()) throw Error('请设置 DSH_KIT_QWEN_MODEL 为服务端的模型 ID。');
  let bridge;
  try {
    if (env.DSH_KIT_SSH_HOST) {
      const startBridge = bridgeFactory ?? (await import('./transport/bridge.mjs')).startBridge;
      bridge = await startBridge(env.DSH_KIT_SSH_HOST, { modelId, home,
        modelPort: Number(env.DSH_KIT_SSH_PORT || 8000),
        credentialsPath: env.DSH_KIT_SSH_CREDENTIALS, python: env.DSH_KIT_SSH_PYTHON || 'python3' });
      const res = await fetch(bridge.url + '/models', {
        headers: { authorization: 'Bearer ' + bridge.token }, signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw Error('读取模型目录失败，HTTP ' + res.status);
      const model = (await res.json()).data?.find(m => m.id === modelId);
      if (!model) throw Error('模型目录没有指定的模型 ID。');
      const context = Number(model.max_model_len ?? env.DSH_KIT_QWEN_CONTEXT);
      bridge.setContextWindow(context);
      options.DSH_KIT_QWEN_BASE_URL = bridge.url;
      options.DSH_KIT_QWEN_API_KEY = bridge.token;
      options.DSH_KIT_QWEN_CONTEXT = String(context);
    }
    const context = Number(options.DSH_KIT_QWEN_CONTEXT);
    if (!Number.isSafeInteger(context) || context <= 0) throw Error('请设置实际的 DSH_KIT_QWEN_CONTEXT。');
    if (!options.DSH_KIT_QWEN_API_KEY || !/^https?:\/\/[^/]+/i.test(options.DSH_KIT_QWEN_BASE_URL ?? ''))
      throw Error('请设置 Qwen 的 API 地址和密钥，或按说明配置 SSH。');
    return { env: options, bridge };
  } catch (error) {
    bridge?.close();
    throw error;
  }
}

async function launch(exe, home) {
  if (!exe || !existsSync(exe)) throw Error('请指定 DSH 桌面程序的完整路径。');
  const result = await connection(home, process.env);
  try {
    const child = spawn(resolve(exe), [], {
      env: result.env, stdio: 'ignore', detached: true,
    });
    await once(child, 'spawn');
    if (result.bridge) {
      child.once('exit', () => result.bridge.close());
      if (child.exitCode !== null) result.bridge.close();
    } else child.unref();
  } catch (err) {
    result.bridge?.close();
    throw err;
  }
}

async function main() {
  const [, , exe, dir] = process.argv;
  const home = resolve(dir || process.env.DSH_HOME || join(homedir(), '.dsh'));
  if (process.send) {
    try { await launch(exe, home); process.send({ ready: true }); }
    catch (err) { process.send({ error: err.message }); process.exitCode = 1; }
    return;
  }
  if (!process.env.DSH_KIT_SSH_HOST) return launch(exe, home);
  // Keep the SSH bridge with the desktop process after the command prompt exits.
  const worker = fork(import.meta.filename, [exe || '', home], {
    detached: true, windowsHide: true, stdio: ['ignore','ignore','ignore','ipc'],
  });
  const status = await new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(Error('SSH 桥接进程提前退出。')));
  });
  if (worker.connected) worker.disconnect();
  worker.unref();
  if (!status.ready) throw Error(status.error);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
