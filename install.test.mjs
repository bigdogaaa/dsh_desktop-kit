import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('installs the policy without replacing existing settings or adding duplicate rows', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-desktop-kit-'));
  const config = join(home, 'cordis.patch.yml');
  const original = '# existing DSH settings\n';
  await writeFile(config, original);
  const install = () => execFileSync(process.execPath, ['install.mjs', '--home', home], { cwd: import.meta.dirname });
  install();
  const active = await readFile(config, 'utf8');
  assert(active.startsWith('# existing DSH settings'));
  assert.match(active, /defaultPreset: workspace-write/);
  assert.match(active, /dsh-plugin-manager\/tools/);
  assert.match(active, /dsh-kit-boundary\.mjs/);
  const backup = (await readdir(home)).find(file => file.endsWith('.bak'));
  assert.equal(await readFile(join(home, backup), 'utf8'), original);
  install();
  assert.equal(await readFile(config, 'utf8'), active);
  assert.equal((await readdir(home)).filter(file => file.endsWith('.bak')).length, 1);
});

test('standalone workspace plugin initializes its default export directory', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-boundary-plugin-'));
  const entry = new URL('./plugins/dsh-workspace-approval/index.mjs', import.meta.url);
  execFileSync(process.execPath, ['--input-type=module', '-e',
    'const plugin = await import(process.argv[1]); await plugin.apply({ inject() {} });',
    entry.href], { env: { ...process.env, DSH_HOME: home } });
  assert((await stat(join(home, 'local-exports'))).isDirectory());
});
