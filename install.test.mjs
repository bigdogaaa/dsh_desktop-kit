import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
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
  assert.match(active, /工作区自动（推荐）/);
  assert.equal(active.match(/id: dsh-workspace-defaults/g)?.length, 1);
  assert.equal(active.match(/id: dsh-cross-project/g)?.length, 1);
  if (process.platform === 'win32') {
    assert.equal(active.match(/id: dsh-shell-approval/g)?.length, 1);
    assert.equal(await readFile(join(home, 'dsh-shell-approval.mjs'), 'utf8'),
      await readFile(new URL('./plugins/dsh-shell-approval/dsh-shell-approval.mjs', import.meta.url), 'utf8'));
  }
  assert.equal(await readFile(join(home, 'dsh-cross-project.mjs'), 'utf8'),
    await readFile(new URL('./plugins/dsh-cross-project/index.mjs', import.meta.url), 'utf8'));
  assert.doesNotMatch(active, /additionalWritableRoots/);
  assert.equal(await readFile(join(home, 'dsh-workspace-defaults.mjs'), 'utf8'),
    await readFile(new URL('./plugins/dsh-workspace-defaults/index.mjs', import.meta.url), 'utf8'));
  assert.match(active, /dsh-plugin-manager\/tools/);
  assert.doesNotMatch(active, /dsh-kit-boundary|dsh-workspace-approval/);
  assert(!(await readdir(home)).includes('dsh-kit-boundary.mjs'));
  const backup = (await readdir(home)).find(file => file.endsWith('.bak'));
  assert.equal(await readFile(join(home, backup), 'utf8'), original);
  install();
  assert.equal(await readFile(config, 'utf8'), active);
  assert.equal((await readdir(home)).filter(file => file.endsWith('.bak')).length, 1);
});

test('migration drops the managed approval plugin and keeps the export directory and user settings', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-upgrade-'));
  const config = join(home, 'cordis.patch.yml');
  const dir = join(home, 'existing exports');
  const original = ['# BEGIN dsh-desktop-kit', '- insert:', '    - id: dsh-kit-boundary',
    '      name: ./dsh-kit-boundary.mjs', '      config:', '        output: ' + JSON.stringify(dir),
    '# END dsh-desktop-kit', '- id: user-plugin', '  config:', '    output: "unrelated"', ''].join('\n');
  await writeFile(config, original);
  const install = () => execFileSync(process.execPath, ['install.mjs', '--home', home], { cwd: import.meta.dirname });
  install();
  const active = await readFile(config, 'utf8');
  assert.doesNotMatch(active, /dsh-kit-boundary|dsh-workspace-approval/);
  assert(active.endsWith('- id: user-plugin\n  config:\n    output: "unrelated"\n'));
  const { connection } = await import('./start.mjs');
  assert.equal((await connection(home, {})).env.DSH_PPT_EXPORT_DIR, dir);
  await writeFile(join(dir, 'existing.txt'), 'keep');
  install();
  assert.equal(await readFile(join(dir, 'existing.txt'), 'utf8'), 'keep');
  assert.equal(await readFile(config, 'utf8'), active);
});
