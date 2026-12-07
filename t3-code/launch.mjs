import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectModel } from '../codex-agent/model.mjs';
import { getCodexBinary } from '../codex-agent/native.mjs';
import { desktopBinary, installDesktop } from './install.mjs';
import { prepareProfile } from './profile.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const state = join(root, '.state');
const codexRoot = resolve(root, '../codex-agent');
const camVersion = '0.14.0';
const camCommit = '26ec9aebe5312e6d46ccc359d7b1dc02c881cb95';

async function lockDesktop() {
  const canonical = (await realpath(state)).toLowerCase();
  const profileId = createHash('sha256').update(canonical).digest('hex').slice(0, 20);
  const lock = createServer(socket => socket.destroy());
  lock.listen('\\\\.\\pipe\\t3-qwen-' + profileId);
  try {
    await once(lock, 'listening');
    return lock;
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw Error('T3 Code with Qwen is already running.');
    throw error;
  }
}

async function profileHasLiveBridge() {
  const config = await readFile(join(state, 'codex-qwen-home', 'config.toml'), 'utf8')
    .catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    });
  const original = /^# original: (.+)$/m.exec(config)?.[1];
  const baseUrl = /^base_url = "(http:\/\/127\.0\.0\.1:\d+\/v1)"\r?$/m.exec(config)?.[1]
    ?? (original ? /^base_url = "(http:\/\/127\.0\.0\.1:\d+\/v1)"$/.exec(JSON.parse(original))?.[1] : undefined);
  if (!baseUrl) return false;
  const response = await fetch(baseUrl + '/models', {
    signal: AbortSignal.timeout(1000), redirect: 'error',
  }).catch(() => null);
  return response?.status === 401;
}

function attachmentManagerEnv(env) {
  const codexHome = join(state, 'codex-qwen-home');
  const port = Number(process.env.T3_CAM_PORT || 17941);
  if (!Number.isInteger(port) || port < 1024 || port >= 65535) throw Error('Invalid T3_CAM_PORT.');
  return {...env, CODEX_HOME: codexHome, CAM_DATA_DIR: join(state, 'cam-data'),
    CAM_ENGINE_PORT: String(port), CAM_AUTO_UPDATE: '0', CODEX_MCP_NODE_PATH: process.execPath};
}

async function runSetup(command, args, cwd, env, timeout) {
  const child = spawn(command, args, {cwd, env, stdio: 'inherit', windowsHide: true});
  const timer = setTimeout(() => child.kill(), timeout);
  try {
    const [code] = await once(child, 'exit');
    if (code !== 0) throw Error(`Setup failed (${args[0]}): ${code ?? 'timeout'}.`);
  } finally { clearTimeout(timer); }
}

async function configureAttachmentManager(env) {
  const camEnv = attachmentManagerEnv(env);
  const codexHome = camEnv.CODEX_HOME;
  const config = await readFile(join(codexHome, 'config.toml'), 'utf8');
  if (!/^\[plugins\."codex-attachment-manager@codex-attachment-manager"\]\r?\nenabled = true\s*$/m.test(config)) return;
  const cli = join(codexHome, 'plugins', 'cache', 'codex-attachment-manager', 'codex-attachment-manager', camVersion, 'src', 'cam.ts');
  Object.assign(env, {
    CAM_DATA_DIR: camEnv.CAM_DATA_DIR,
    CAM_ENGINE_PORT: camEnv.CAM_ENGINE_PORT,
    CAM_AUTO_UPDATE: camEnv.CAM_AUTO_UPDATE,
    CODEX_MCP_NODE_PATH: camEnv.CODEX_MCP_NODE_PATH,
  });
  await runSetup(process.execPath, [cli, 'setup'], root, camEnv, 30000);
  const routed = await readFile(join(codexHome, 'config.toml'), 'utf8');
  const expected = 'base_url = "http://localhost:' + (Number(camEnv.CAM_ENGINE_PORT) + 1) + '/__cam/routes/';
  if (!routed.split(/\r?\n/).some(line => line.startsWith(expected))) {
    throw Error('T3 Qwen is not routed through Context Attachment Manager.');
  }
}

async function installAttachmentManager() {
  await mkdir(state, {recursive: true});
  const lock = await lockDesktop();
  let connection;
  try {
    if (await profileHasLiveBridge()) throw Error('Exit T3 Code before installing Context Attachment Manager.');
    const codex = await getCodexBinary(codexRoot);
    connection = await connectModel();
    const {env} = await prepareProfile(state, codex, connection);
    const source = join(state, 'cam-source-' + camVersion);
    if (!(await access(join(source, '.git')).then(() => true, () => false))) {
      await runSetup('git', ['clone', '--depth', '1', '--branch', 'v'+camVersion,
        'https://github.com/chipfighter/context-attachment-manager.git', source], root, env, 75000);
    }
    const verification = spawn('git', ['-c', 'safe.directory='+source.replaceAll('\\','/'), 'rev-parse', 'HEAD'], {
      cwd: source, env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
    });
    let commit = '';
    verification.stdout.setEncoding('utf8').on('data', data => commit += data);
    const [code] = await once(verification, 'close');
    if (code !== 0 || commit.trim() !== camCommit) throw Error('Context Attachment Manager release commit did not match.');
    await runSetup(process.execPath, [join(source, 'plugin', 'src', 'cam.ts'), 'install'], source,
      {...attachmentManagerEnv(env), CODEX_CLI_PATH: codex}, 90000);
  } finally {
    connection?.bridge.close();
    lock.close();
  }
}

async function launchDesktop(workspaceArg) {
  const exe = desktopBinary(state);
  if (!(await access(exe).then(() => true, () => false))) {
    throw Error('T3 Code Desktop is missing. Run: node launch.mjs install');
  }
  const codexBinary = await getCodexBinary(codexRoot);
  const workspace = workspaceArg ? resolve(workspaceArg) : join(root, 'work');
  if (!workspaceArg) await mkdir(workspace, { recursive: true });
  if (!(await stat(workspace)).isDirectory()) throw Error('Workspace must be a folder.');
  const lock = await lockDesktop();
  let connection;
  try {
    // The desktop and an isolated shell can have different named-pipe visibility.
    if (await profileHasLiveBridge()) throw Error('T3 Code with Qwen is already running.');
    connection = await connectModel();
    const { env } = await prepareProfile(state, codexBinary, connection);
    await configureAttachmentManager(env);
    const electronHome = join(state, 'electron');
    const child = spawn(exe, ['--user-data-dir=' + electronHome, workspace], {
      cwd: workspace,
      env: { ...env, T3CODE_DESKTOP_APP_USER_MODEL_ID: 'T3Code.Qwen.Workspace' },
      stdio: 'inherit',
    });
    const stop = () => child.kill();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    console.log(`T3 Code · Qwen SSH · ${connection.model.id}`);
    try {
      const [code, signal] = await once(child, 'exit');
      return code ?? (signal ? 1 : 0);
    } finally {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
    }
  } finally {
    connection?.bridge.close();
    lock.close();
  }
}

try {
  const [command = 'desktop', ...args] = process.argv.slice(2);
  if (command === 'install' && args.length === 0) {
    await installDesktop(state, codexRoot);
  } else if (command === 'install-cam' && args.length === 0) {
    await installAttachmentManager();
  } else if (command === 'desktop' && args.length <= 1) {
    if (process.platform !== 'win32') throw Error('This launcher requires Windows.');
    process.exitCode = await launchDesktop(args[0]);
  } else {
    console.log('Usage: node launch.mjs install | install-cam | desktop [workspace]');
    process.exitCode = command === '--help' || command === '-h' ? 0 : 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
