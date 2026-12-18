import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const root = import.meta.dirname;
const pnpm = join(root, 'node_modules/pnpm/bin/pnpm.cjs');
export const community = {
  '@nanmicoder/dsh-agent-teams': '0.1.32',
  'dsh-ppt-maker': '2.1.0',
  '@copylee/dsh-office': '1.2.2',
  'dsh-mermaid': '0.5.3',
  'dsh-task-mode-switch': '1.0.2',
};
const local = ['dsh-reviewed-install', 'dsh-local-codex'];
const base = ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-desktop-host'];
export const bundles = [...base, '@deepseek-ai/dsh-office-frame-forwarding-bundle',
  'dsh-reviewed-install', '@deepseek-ai/dsh-experimental-auto-review',
  '@deepseek-ai/dsh-experimental-plugin-market-bundle', ...Object.keys(community), 'dsh-local-codex'];

export async function optional(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

export async function replace(file, body, backup = false) {
  const old = await optional(file);
  if (old === body) return;
  if (old !== undefined && backup) await copyFile(file, file + '.' + randomUUID() + '.bak');
  const temporary = file + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, body, { flag: 'wx' });
  try { await rename(temporary, file); }
  catch (err) { await unlink(temporary).catch(() => {}); throw err; }
}

// Put defaults in the layer the settings UI itself edits. Never add these
// settings to the higher-priority home overlay or rewrite a user's selection.
export function desktopSettings(patch, has) {
  const defaults = [];
  if (!has('ui-settings')) defaults.push('- id: ui-settings\n  config:\n    enabled: true');
  if (!has('ui-settings-account')) defaults.push('- id: ui-settings-account\n  config:\n    developerTools: true\n    usage: detailed');
  if (!has('ui-chat')) defaults.push('- id: ui-chat\n  config:\n    transcriptView: standard\n    performanceUsage: detailed');
  if (!has('subagent-codex')) defaults.push('- id: subagent-codex\n  config:\n    permissionMode: approve-for-me\n    reasoningEffort: medium');
  if (!defaults.length) return patch || '[]\n';
  const base = patch.replace(/^\[\s*\][ \t]*(?=#|$)/m, '').trimEnd();
  return [base, ...defaults].filter(Boolean).join('\n') + '\n';
}

export function profileFor(manifest, packed, computerUse = false) {
  const prior = manifest.dsh?.profile?.bundles ?? [];
  if (!Array.isArray(prior) || prior.some(n => typeof n !== 'string')) throw Error('无法识别 desktop 的 bundles');
  if (prior.includes('@deepseek-ai/dsh-subagent-codex'))
    throw Error('当前 Profile 已启用同名 Codex。请使用独立的 --home，避免重复注册。');
  const deps = { ...manifest.dependencies };
  for (const [id, spec] of Object.entries({ ...community, ...packed })) {
    if (deps[id] && !prior.includes(id)) throw Error('已有但未启用的插件，请先在桌面确认或使用独立目录 ' + id);
    if (deps[id] && deps[id] !== spec && !deps[id].startsWith('file:../../kit-packages/' + id + '-'))
      throw Error('已有不同版本或来源，请先确认或使用独立目录 ' + id);
    deps[id] = spec;
  }
  const enabled = new Set([...prior, ...bundles]);
  if (computerUse) enabled.add('@deepseek-ai/dsh-cua-bundle');
  return { name: 'dsh-profile-desktop', ...manifest, private: true, dependencies: deps,
    dsh: { ...manifest.dsh, profile: { ...manifest.dsh?.profile, bundles: [...enabled] } } };
}

function run(cwd, ...args) {
  execFileSync(process.execPath, args, { cwd, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, npm_config_ignore_scripts: 'true', npm_config_audit: 'false', npm_config_fund: 'false' } });
}

// A DSH source checkout otherwise tries to build the Windows helper with dotnet publish.
// Pin the official npm payload, including its side-by-side DLLs, outside the Profile.
export async function windowsHelper(home) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw Error('--computer-use 当前仅支持 Windows x64。');
  const version = '0.2.3-alpha.4';
  const integrity = 'WSX38AnWtEPR0uJ2pDLR7gXlthoKuXVaEk5Nkgdxq3tSNsQ1J3xNAnqJZlzxMjqBzlzPfV1BD0jBbDCByoJjfQ==';
  const archive = join(home, 'kit-packages');
  await mkdir(archive, {recursive:true});
  const pkg = join(archive, 'deepseek-ai-dsh-cua-windows-' + version + '.tgz');
  if (!existsSync(pkg)) {
    const npm = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
    run(archive, npm, 'pack', '--ignore-scripts', '--silent', '@deepseek-ai/dsh-cua-windows@' + version);
  }
  const bytes = await readFile(pkg);
  if (createHash('sha512').update(bytes).digest('base64') !== integrity)
    throw Error('Windows 电脑操作组件包校验失败 ' + pkg);
  const location = join(archive, 'cua-' + version);
  if (!existsSync(location)) {
    const temp = await mkdtemp(join(archive, 'cua-stage-'));
    execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'),
      ['-xzf','-','-C',temp,'package/native/bin/win-x64'], { input:bytes, windowsHide:true });
    await rename(temp, location);
  }
  const helper = join(location, 'package/native/bin/win-x64/dsh-cua-windows.exe');
  if (createHash('sha256').update(await readFile(helper)).digest('hex') !==
    '5bd04ec174441315f9a07bd143b764cb7f3a368cb8267a1848a27df4e9fcb378')
    throw Error('Windows 电脑操作助手校验失败 ' + helper);
  return helper;
}

async function pack(home) {
  const npm = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  if (!existsSync(npm) || !existsSync(pnpm)) throw Error('请先 npm ci --ignore-scripts，再用 npm run desktop 启动安装。');
  const archive = join(home, 'kit-packages');
  await mkdir(archive, { recursive: true });
  const packed = {};
  for (const id of local) {
    const cwd = join(root, 'plugins', id);
    if (id === 'dsh-local-codex') {
      run(cwd, npm, 'ci', '--ignore-scripts', '--legacy-peer-deps');
      run(cwd, 'build.mjs');
    }
    run(cwd, npm, 'pack', '--ignore-scripts', '--silent', '--pack-destination', archive);
    const { version } = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
    const path = join(archive, id + '-' + version + '.tgz');
    const hash = createHash('sha256').update(await readFile(path)).digest('hex').slice(0, 20);
    const name = id + '-' + hash + '.tgz';
    if (existsSync(join(archive, name))) await unlink(path);
    else await rename(path, join(archive, name));
    packed[id] = 'file:../../kit-packages/' + name;
  }
  return packed;
}

// DSH alpha.4 desktop uses a hoisted pnpm profile. Keep host peers external.
// The original profile is never copied from the machine that built the kit.
export async function restoreDesktop(home, computerUse = false) {
  const dir = join(home, 'profiles/desktop');
  const file = join(dir, 'package.json');
  const previous = await optional(file);
  const manifest = JSON.parse(previous ?? '{}');
  profileFor(manifest, {});
  const next = profileFor(manifest, await pack(home), computerUse);
  await mkdir(dir, { recursive: true });
  const create = async (name, body) => {
    const path = join(dir, name);
    if (!existsSync(path)) await writeFile(path, body, { flag: 'wx' });
  };
  await create('cordis.yml', '[]\n');
  await create('cordis.patch.yml', '[]\n');
  await create('pnpm-workspace.yaml', 'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\nstoreDir: .plugin-manager/pnpm-store\n');
  const lock = join(dir, 'pnpm-lock.yaml');
  const oldLock = await optional(lock);
  const nextText = JSON.stringify(next, null, 2) + '\n';
  if (previous && oldLock && previous !== nextText) await copyFile(lock, lock + '.' + randomUUID() + '.bak');
  await replace(file, nextText, true);
  try {
    run(dir, pnpm, 'install', '--ignore-scripts', '--no-frozen-lockfile', '--reporter=append-only');
    for (const id of [...local, ...Object.keys(community)]) {
      const path = join(dir, 'node_modules', id);
      const pkg = JSON.parse(await readFile(join(path, 'package.json'), 'utf8'));
      if (pkg.name !== id || (community[id] && community[id] !== pkg.version))
        throw Error('插件版本不符 ' + id);
      if (local.includes(id) && !existsSync(join(path, pkg.main))) throw Error('缺少插件入口 ' + id);
    }
  } catch (error) {
    // Restore the declarative state even when a registry or package check fails.
    if (previous === undefined) await unlink(file);
    else await replace(file, previous);
    if (oldLock !== undefined) await replace(lock, oldLock);
    else if (existsSync(lock)) await unlink(lock);
    throw error;
  }
  return next.dsh.profile.bundles;
}
