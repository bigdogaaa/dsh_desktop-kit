import { mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { bundles, desktopSettings, optional, replace, restoreDesktop, windowsHelper } from './desktop.mjs';

const { values } = parseArgs({
  options: { home: { type: 'string' }, exports: { type: 'string' },
    desktop: { type: 'boolean' }, qwen: { type: 'boolean' }, 'computer-use': { type: 'boolean' } },
  allowPositionals: false,
});
const home = resolve(values.home ?? process.env.DSH_HOME ?? join(homedir(), '.dsh'));
const config = join(home, 'cordis.patch.yml');
const begin = '# BEGIN dsh-desktop-kit';
const end = '# END dsh-desktop-kit';
const old = await optional(config) ?? '';
const start = old.indexOf(begin);
const stop = old.indexOf(end);
if ((start < 0) !== (stop < 0) || (start >= 0 && (stop < start || old.indexOf(begin, start + begin.length) >= 0
  || old.indexOf(end, stop + end.length) >= 0))) throw Error('Invalid dsh-desktop-kit configuration markers.');
const managed = start < 0 ? '' : old.slice(start, stop);
const remainder = start < 0 ? old : old.slice(0, start) + old.slice(stop + end.length);
const profile = join(home, 'profiles/desktop');
const profilePatch = await optional(join(profile, 'cordis.patch.yml')) ?? '';
const outside = remainder + '\n' + profilePatch;
const has = id => new RegExp('^\\s*-?\\s*id:\\s*["\']?' + id + '["\']?\\s*(?:#.*)?$', 'm').test(outside);
// Preserve the launcher's export directory when migrating older managed profiles.
const savedOutput = managed.match(/^# DSH_PPT_EXPORT_DIR: (".*")\s*$/m)?.[1]
  ?? managed.match(/name: \.\/dsh-kit-boundary\.mjs\s+config:\s+output: (".*")\s*$/m)?.[1];
const output = resolve(values.exports ?? JSON.parse(savedOutput ?? 'null') ?? join(home, 'local-exports'));
const full = values.desktop || managed.includes('# desktop profile');
if (values['computer-use'] && !full) throw Error('--computer-use 需要完整桌面安装，请同时指定 --desktop。');
const qwen = values.qwen || managed.includes('# Qwen connection');
const manifest = JSON.parse(await optional(join(profile, 'package.json')) ?? '{}');
const prior = manifest.dsh?.profile?.bundles ?? [];
if (managed.includes('# desktop profile')) {
  const disabled = bundles.filter(id => !prior.includes(id));
  if (disabled.length) throw Error('检测到已停用或缺失的桌面组件，未自动重新启用。请先在桌面检查或使用独立目录 ' + disabled.join(', '));
}
if (['qwen-ask-to-install-plugin','dsh-kit-plugin-manager','dsh-kit-plugin-discovery'].some(has)) {
  throw Error('An existing DSH plugin manager overlay was found. Use a separate DSH_HOME to avoid duplicate tool registrations.');
}
if (qwen && ['llm-pi-ai','agent-default-model','attachment-local','compaction-basic'].some(has))
  throw Error('已有模型配置。请用独立的 --home 安装 Qwen，或保留原模型并省略 --qwen。');

await mkdir(home, { recursive: true });
await mkdir(output, { recursive: true });
const sources = new Map();
const extras = [];
for (const id of ['dsh-context-preview','dsh-loop-guide','dsh-task-flow','dsh-workspace-defaults','dsh-cross-project']) {
  if (prior.includes(id) || has(id)) continue;
  sources.set(id, 'plugins/' + id + '/index.mjs');
  extras.push('    - id: ' + id + '\n      name: ./' + id + '.mjs');
}
if (qwen) {
  sources.set('dsh-kit-transport-headers','transport/headers.mjs');
  extras.push('    - id: dsh-kit-transport-headers\n      name: ./dsh-kit-transport-headers.mjs');
}
if (process.platform === 'win32' && !prior.includes('dsh-shell-approval') && !has('dsh-shell-approval')) {
  sources.set('dsh-shell-approval','plugins/dsh-shell-approval/dsh-shell-approval.mjs');
  extras.push('    - id: dsh-shell-approval\n      name: ./dsh-shell-approval.mjs');
}
if (full && !has('workspace-chrome')) {
  extras.push(`    - id: workspace-chrome
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: chrome
        transport: stdio
        command: ${JSON.stringify(process.execPath)}
        args: ${JSON.stringify((await import('./chrome.mjs')).chromeArgs(home))}`);
}
const marketBundle = full || prior.includes('@deepseek-ai/dsh-experimental-plugin-market-bundle');
const settings = [];
if (full) settings.push('# desktop profile');
const computerUse = values['computer-use'] || (managed.includes('# Windows computer use') &&
  prior.includes('@deepseek-ai/dsh-cua-bundle'));
if (computerUse && !has('cua-windows')) {
  const helper = await windowsHelper(home);
  settings.push('# Windows computer use\n- id: cua-windows\n  config:\n    agentPreset: ptc\n    helperPath: ' + JSON.stringify(helper));
}
if (qwen) settings.push('# Qwen connection\n' + (await readFile(new URL('config/qwen.patch.yml', import.meta.url), 'utf8')).trimEnd());
const catalog = 'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json';
if (!has('plugin-market')) {
  if (marketBundle) settings.push('- id: plugin-market\n  config:\n    indexes:\n      - ' + catalog);
  else extras.push(`    - id: plugin-market
      name: '@deepseek-ai/dsh-plugin-market'
      config:
        indexes:
          - ${catalog}`);
}
if (!marketBundle && !has('ui-plugin-market')) extras.push("    - id: ui-plugin-market\n      name: '@deepseek-ai/dsh-client-ui-plugin-market'");
const block = [begin, `# DSH_PPT_EXPORT_DIR: ${JSON.stringify(output)}`, `- id: permission
  config:
    defaultPreset: workspace-write
    presets:
      read-only:
        sandbox: read-only
        approval: ask
      workspace-write:
        name: 工作区自动（推荐）
        description: 保留沙箱。工作区内常规操作直接执行，跨项目文件操作自动审核，高风险或不确定时请你确认。
        sandbox: workspace-write
        approval: ask
      danger-full-access:
        sandbox: danger-full-access
        approval: ask
- insert:
    - id: dsh-kit-plugin-manager
      name: '@deepseek-ai/dsh-plugin-manager/tools'
    - id: dsh-kit-plugin-discovery
      name: '@deepseek-ai/dsh-plugin-market/tools'`, ...extras, ...settings, end].join('\n');
const initial = old.replace(/^\[\s*\][ \t]*(?=#|$)/m, '').trimEnd();
const updated = start < 0 ? [initial, block, ''].filter((part, i) => part || i === 2).join('\n')
  : old.slice(0, start) + block + old.slice(stop + end.length);
const files = new Map();
for (const [id, source] of sources) {
  const path = join(home, id + '.mjs');
  const code = await readFile(new URL(source, import.meta.url), 'utf8');
  const current = await optional(path);
  if (current !== undefined && current !== code && !managed.includes('name: ./' + id + '.mjs'))
    throw Error('检测到其他来源的同名插件 ' + id + '，请改用独立目录。');
  files.set(path, code);
}
if (full) {
  const active = await restoreDesktop(home, values['computer-use']);
  if (!managed.includes('# desktop profile')) {
    await replace(join(profile, 'cordis.patch.yml'), desktopSettings(profilePatch, has), Boolean(profilePatch));
  }
  console.log('desktop bundles', active.length);
}
for (const [path, code] of files) await replace(path, code);
await replace(config, updated, true);
console.log('DSH_HOME', home, '\n导出目录', output, '\n已同步', [...sources.keys()].join(', '));
