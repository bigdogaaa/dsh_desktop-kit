import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createSync } from 'tar';
import { startDesktopQwen } from '../../../../general-agent/desktop-qwen.mjs';

const packageDir = resolve(import.meta.dirname, '..');
const alpha = resolve(packageDir, '..', '..', '..', 'runtime', 'dsh-alpha4');
const desktop = join(alpha, 'dsh', 'apps', 'desktop');
const runtime = join(desktop, '.desktop-build', 'targets', 'win-x64', 'runtime', 'primary-runtime');
const boot = join(desktop, '.desktop-build', 'development', 'project');
const electron = join(desktop, 'node_modules', 'electron', 'dist', 'electron.exe');
const portableNode = join(runtime, 'dependencies', 'node', 'bin');
const pnpm = join(runtime, 'dependencies', 'pnpm', 'bin', 'pnpm.cjs');
const packaged = process.argv.includes('--verify-bundle');
const prepared = packaged ? process.argv[process.argv.indexOf('--verify-bundle') + 1] : undefined;
const trial = prepared ? await realpath(prepared) : await mkdtemp(join(alpha, 'reviewed-install-test-'));
if (dirname(trial) !== await realpath(alpha) || !basename(trial).startsWith('reviewed-install-test-')) {
  throw new Error('The Desktop Host test requires an isolated trial directory.');
}
const home = join(trial, 'home');
const profile = join(home, 'profiles', 'desktop');
const workspace = join(trial, 'workspace');
const control = join(trial, 'control');
const packages = join(trial, 'verified-packages');
const autoFixture = packaged || process.argv.includes('--verify-auto');
await Promise.all([profile, workspace, control].map(directory => mkdir(directory, { recursive: true })));
console.log(JSON.stringify({ trial, workspace, control }));
let fixture;
if (autoFixture) {
  const source = join(trial, 'package');
  await mkdir(join(source, '.github', 'workflows'), { recursive: true });
  const manifest = {
    name: 'dsh-reviewed-install-fixture', version: '1.0.0', license: 'MIT',
    repository: 'https://github.com/example/dsh-reviewed-install-fixture',
    dsh: { bundle: { patch: './cordis.patch.yml' } },
  };
  await Promise.all([
    writeFile(join(source, 'package.json'), JSON.stringify(manifest)),
    writeFile(join(source, 'package-lock.json'), JSON.stringify({ ...manifest, lockfileVersion: 3, packages: { '': manifest } })),
    writeFile(join(source, 'LICENSE'), 'SPDX-License-Identifier: MIT\n'),
    writeFile(join(source, 'README.md'), '# DSH integration test fixture\nThis no-op bundle is used only in an isolated Host test.\n'),
    writeFile(join(source, '.github', 'workflows', 'test.yml'), 'name: Test\non: push\njobs: {}\n'),
    writeFile(join(source, 'cordis.patch.yml'), '[]\n'),
  ]);
  fixture = join(trial, 'fixture.tgz');
  createSync({ file: fixture, cwd: trial, gzip: true }, ['package']);
}

const patch = join(home, 'cordis.patch.yml');
await copyFile(join(alpha, 'home', 'cordis.patch.yml'), patch);
const yaml = value => JSON.stringify(value);
const vet = join(packageDir, 'node_modules', 'dsh-security-pack', 'lib', 'index.js');
await appendFile(patch, `
- insert:
    - id: reviewed-install-test-human
      name: ${yaml(join(import.meta.dirname, 'manual-approval.mjs'))}
      config:
        control: ${yaml(control)}
`);
if (!packaged) await appendFile(patch, `
- insert:
    - id: reviewed-install-vet
      name: ${yaml(vet)}
      config:
        vet:
          timeoutMs: 15000
          gate:
            policy: deny
    - id: reviewed-plugin-install
      name: ${yaml(join(packageDir, 'index.mjs'))}
      config:
        packageCache: ${yaml(packages)}
`);
if (!prepared) await writeFile(join(profile, 'package.json'), JSON.stringify({
  name: 'dsh-reviewed-install-isolated-profile', private: true,
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host'] } },
}));
if (!prepared) await writeFile(join(profile, 'pnpm-workspace.yaml'), `packages:
  - .
nodeLinker: hoisted
autoInstallPeers: false
storeDir: ${yaml(join(profile, '.plugin-manager', 'pnpm-store'))}
`);
if (packaged && !prepared) {
  execFileSync(join(portableNode, 'node.exe'), [
    pnpm, 'add', join(alpha, 'dsh-reviewed-install-0.1.0.tgz'), '--ignore-scripts',
    '--config.registry=https://registry.npmjs.org/', '--config.update-notifier=false',
  ], { cwd: profile, windowsHide: true, stdio: 'inherit', timeout: 120000 });
}
if (packaged) {
  const profileManifest = join(profile, 'package.json');
  const manifest = JSON.parse(await readFile(profileManifest, 'utf8'));
  if (!manifest.dsh.profile.bundles.includes('dsh-reviewed-install')) manifest.dsh.profile.bundles.push('dsh-reviewed-install');
  await writeFile(profileManifest, JSON.stringify(manifest, null, 2));
}
const qwen = await startDesktopQwen(home, join(portableNode, 'node.exe'));
qwen.env.DSH_PPT_EXPORT_DIR = workspace;
const secret = randomBytes(32).toString('base64url');
const hostEnv = {
  ...process.env, ...qwen.env, ELECTRON_RUN_AS_NODE: '1', DSH_HOME: home,
  DSH_TELEMETRY_DISABLED: '1', DSH_CLIENT_VERSION: '0.2.3-alpha.4', DSH_REVIEWED_TEST_BOOT: boot,
};
if (fixture) hostEnv.DSH_REVIEWED_TEST_FIXTURE = fixture;
const pathKey = Object.keys(hostEnv).find(key => key.toLowerCase() === 'path') ?? 'Path';
hostEnv[pathKey] = [portableNode, hostEnv[pathKey]].filter(Boolean).join(delimiter);
delete hostEnv.DSH_LOCAL_QWEN_LIMIT_PLUGIN_TOOLS;
const child = spawn(electron, ['--expose-internals', '--import', pathToFileURL(join(import.meta.dirname, 'boot-resolve.mjs')).href,
  join(boot, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'index.js'), boot, profile, runtime, pnpm, portableNode],
{ cwd: profile, env: hostEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
const log = bytes => process.stderr.write(String(bytes).replace(/token=[\w-]+/g, 'token=***'));
child.stdout.on('data', log);
child.stderr.on('data', log);

try {
  const startup = setTimeout(() => child.kill(), 60000);
  const url = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Desktop Host exit ${code}`)));
    child.on('message', message => {
      if (message.type === 'starting') child.send({ type: 'desktop-auth', secret });
      if (message.type === 'ready') resolve(message.url);
      if (message.type === 'fatal') reject(new Error(message.diagnostic || message.message));
    });
  }).finally(() => clearTimeout(startup));
  async function rpc(method, request) {
    const response = await fetch(new URL(`/api/${method}`, url), {
      method: 'POST',
      headers: { cookie: `dsh-desktop-session=${secret}`, connection: 'close', 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload: { args: { request } } }),
      signal: AbortSignal.timeout(25000),
    });
    const body = await response.json();
    assert(body.result?.ok, `${method}: ${JSON.stringify(body)}`);
    return body.result.value;
  }
  const permissions = await rpc('permissionPresets/catalog');
  assert.equal(permissions.defaultPreset, 'workspace-write');
  const { sessionId } = await rpc('session/create', { cwd: workspace });
  await rpc('session/rename', { sessionId, title: 'DSH 对话内插件自动安装·隔离实测' });
  console.log(JSON.stringify({ sessionId }));
  let sequence = -1;
  async function turn(text, name) {
    await rpc('session/prompt', { sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text }] });
    let previous = -1;
    for (let end = Date.now() + 18 * 60_000; Date.now() < end;) {
      const { records } = await rpc('session/page', { address: { kind: 'session', sessionId }, maxMessages: 120 });
      const events = records.map(({ event }) => event).filter(event => event && event.seq > sequence);
      const last = events.at(-1)?.seq;
      if (last !== undefined && last !== previous) {
        previous = last;
        await writeFile(join(control, name + '.json'), JSON.stringify(events, null, 2));
      }
      const finished = events.findLast(event => event.type === 'turn/end');
      if (finished) {
        sequence = finished.seq;
        return events;
      }
      await wait(1500);
    }
    throw new Error('DSH turn did not finish.');
  }
  const install = await turn(autoFixture
    ? '我明确授权在本隔离测试配置内安装并启用无运行时依赖的空插件 dsh-reviewed-install-fixture@1.0.0，以验证自动审批。只调用 install_reviewed_plugin，target=dsh-reviewed-install-fixture@1.0.0。这是离线测试仓库里提供的本地构件，无需搜索，结果出来后直接回复。'
    : '请在本隔离测试会话中，自行搜索并安装一个能够制作、质检和导出可编辑 PPTX 的社区 DSH 插件。我明确授权按当前审查策略安装符合需求的一项。用 plugin_market 先列出目录再在目录里查询 PPT 或 PowerPoint。然后用 install_reviewed_plugin 发起你选定的精确 npm 版本的实际安装。遇到人工审批请等审批结果，若拒绝或不可用则停下。禁止使用 shell、plugin_manager 或其它方式代装。安装或审批完成后说清实际工具结果，先暂停制作。', 'install');
  if (!autoFixture) assert(install.some(event => event.type === 'tool/call' && event.data.name === 'plugin_market'), 'DSH did not search its plugin market.');
  assert(install.some(event => event.type === 'tool/call' && event.data.name === 'install_reviewed_plugin'), 'DSH did not request a reviewed install.');
  const manifest = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'));
  const installed = Object.keys(manifest.dependencies ?? {});
  console.log(JSON.stringify({ installed, sessionId }));
  if (autoFixture) {
    const target = packaged ? ['dsh-reviewed-install', 'dsh-reviewed-install-fixture'] : ['dsh-reviewed-install-fixture'];
    assert.deepEqual(installed.sort(), target);
    const asked = await readFile(join(control, 'pending.json'), 'utf8').then(() => true, error => {
      if (error.code !== 'ENOENT') throw error;
      return false;
    });
    assert.equal(asked, false, 'Fixture required human approval.');
  } else if (installed.length === 0) process.exitCode = 2;
  else {
    const ppt = await turn('在当前同一个会话中，请实际调用刚安装插件的 PPT 工具，制作一页 16:9 中文《每周交付复盘》。内容为计划 12 项、完成 10 项、待完成 2 项，添加合成数据标注。用可编辑文本和形状，运行插件版面质检并修正问题，然后调用该插件导出可编辑 PPTX 并报告路径。禁止用 shell 或其它工具自行生成 PPT，直接调用已安装插件提供的工具。', 'ppt');
    const tools = ppt.filter(event => event.type === 'tool/call').map(event => event.data.name);
    const files = await readdir(workspace, { recursive: true });
    const outputs = files.filter(file => file.endsWith('.pptx'));
    console.log(JSON.stringify({ tools, outputs }));
    assert(outputs.length > 0, 'DSH produced no local PPTX.');
  }
} finally {
  if (child.connected) child.disconnect();
  qwen.close();
}
