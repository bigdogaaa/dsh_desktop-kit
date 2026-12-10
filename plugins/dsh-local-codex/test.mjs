import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const read = name => readFile(new URL(name, import.meta.url), 'utf8');
const pkg = JSON.parse(await read('./package.json'));

test('loads the matching Cordis host and client bundle entries', async () => {
  const patch = await read(pkg.dsh.bundle.patch);
  assert.match(patch, /^\s+name: 'dsh-local-codex'$/m);
  assert.match(patch, /^\s+toolName: subagent_codex$/m);
  assert(!String(Object.keys(pkg.peerDependencies)).includes('@openai/codex'));
  let entry;
  runInNewContext(await read(pkg.exports['./client']), {
    window: { __ModuleLoader__: { load: value => { entry = value; } } },
  });
  assert.equal(entry.id, pkg.name);
  assert.equal(typeof entry.factory, 'function');
  assert.match(entry.meta().stylesheets['codex-settings.css'].text(), /display:\s*grid/);
  assert.match(await read(pkg.exports['./typert']), /package: "dsh-local-codex"/);
});
