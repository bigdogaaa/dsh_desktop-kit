import { constants } from 'node:fs';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: { home: { type: 'string' }, exports: { type: 'string' } },
  allowPositionals: false,
});
const home = resolve(values.home ?? process.env.DSH_HOME ?? join(homedir(), '.dsh'));
const output = resolve(values.exports ?? join(home, 'local-exports'));
const config = join(home, 'cordis.patch.yml');
const plugin = 'dsh-kit-boundary.mjs';
const begin = '# BEGIN dsh-desktop-kit';
const end = '# END dsh-desktop-kit';
const old = await readFile(config, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return '';
  throw error;
});
const start = old.indexOf(begin);
const stop = old.indexOf(end);
if ((start < 0) !== (stop < 0) || (start >= 0 && (stop < start || old.indexOf(begin, start + begin.length) >= 0
  || old.indexOf(end, stop + end.length) >= 0))) {
  throw new Error('Invalid dsh-desktop-kit configuration markers.');
}
const remainder = start < 0 ? old : old.slice(0, start) + old.slice(stop + end.length);
if (/^\s*- id:\s*(?:qwen-boundary-approval|qwen-ask-to-install-plugin|dsh-kit-boundary|dsh-kit-plugin-manager)\s*$/m.test(remainder)) {
  throw new Error('An existing DSH boundary overlay was found. Use a separate DSH_HOME to avoid duplicate tool registrations.');
}

const block = `${begin}
- id: permission
  config:
    defaultPreset: workspace-write
    presets:
      read-only:
        sandbox: read-only
        approval: ask
      workspace-write:
        sandbox: workspace-write
        approval: ask
      danger-full-access:
        sandbox: danger-full-access
        approval: ask
- insert:
    - id: dsh-kit-boundary
      name: ./${plugin}
      config:
        output: ${JSON.stringify(output)}
    - id: dsh-kit-plugin-manager
      name: '@deepseek-ai/dsh-plugin-manager/tools'
    - id: plugin-market
      name: '@deepseek-ai/dsh-plugin-market'
      config:
        indexes:
          - https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json
    - id: ui-plugin-market
      name: '@deepseek-ai/dsh-client-ui-plugin-market'
    - id: dsh-kit-plugin-discovery
      name: '@deepseek-ai/dsh-plugin-market/tools'
${end}`;
const updated = start < 0
  ? [old.trimEnd(), block, ''].filter((part, i) => part || i === 2).join('\n')
  : old.slice(0, start) + block + old.slice(stop + end.length);

await mkdir(home, { recursive: true });
await mkdir(output, { recursive: true });
const pluginInput = new URL('./plugins/dsh-workspace-approval/index.mjs', import.meta.url);
const pluginPath = join(home, plugin);
const pluginSource = await readFile(pluginInput, 'utf8');
if (await readFile(pluginPath, 'utf8').catch(error => {
  if (error.code === 'ENOENT') return undefined;
  throw error;
}) !== pluginSource) {
  const temporary = join(home, `.${plugin}.${randomUUID()}.tmp`);
  await writeFile(temporary, pluginSource, { flag: 'wx' });
  await rename(temporary, pluginPath);
}
if (old !== updated) {
  if (old) {
    const backup = join(home, `cordis.patch.${randomUUID()}.bak`);
    await copyFile(config, backup, constants.COPYFILE_EXCL);
    console.log(`配置备份 ${backup}`);
  }
  const temporary = join(home, `.cordis.patch.${randomUUID()}.tmp`);
  await writeFile(temporary, updated, { flag: 'wx' });
  await rename(temporary, config);
}
console.log(`DSH_HOME ${home}\n导出目录 ${output}`);
