import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { format } from 'node:util';
import { createSync } from 'tar';
import { apply } from '../index.mjs';

const toolName = 'install_reviewed_plugin';
const version = '1.0.0';
const name = 'dsh-test-fixture';
const spec = `${name}@${version}`;
const tarball = `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`;
const allow = JSON.stringify({ decision: 'allow', reason: 'The user requested this verified package.', riskLevel: 'low' });

async function scenario(t, { coverage = 2, answer = allow, approve = false, dependencies, changeArchive = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-reviewed-install-test-'));
  const packageDir = join(root, 'package');
  const workspace = join(root, 'workspace');
  await mkdir(packageDir);
  await mkdir(workspace);
  await writeFile(join(packageDir, 'package.json'), JSON.stringify({
    name, version, dependencies, dsh: { bundle: { patch: './cordis.patch.yml' } },
  }));
  await writeFile(join(packageDir, 'cordis.patch.yml'), '[]\n');
  const fixture = join(root, 'fixture.tgz');
  createSync({ file: fixture, cwd: root, gzip: true }, ['package']);
  const bytes = await readFile(fixture);
  const integrity = 'sha512-' + createHash('sha512').update(bytes).digest('base64');
  t.mock.method(globalThis, 'fetch', async url => String(url) === tarball
    ? new Response(bytes)
    : Response.json({ name, version, dist: { tarball, integrity } }));

  const calls = [];
  const handlers = new Map();
  const events = [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: `Install ${spec}` }] } },
    { type: 'request/header', data: { header: { config: { provider: 'fixture', model: 'fixture' } } } },
    { type: 'tool/call', data: { callId: 'call-test', name: toolName, arguments: JSON.stringify({ target: spec }) } },
  ];
  const agent = { id: 'agent-fixture', session: {
    id: 'session-fixture', header: { cwd: workspace },
    snapshotEvents: () => events, append: (type, data) => events.push({ type, data }),
  } };
  const vet = { async execute({ target }) {
    calls.push('vet');
    await readFile(join(target, 'package.json'));
    if (changeArchive) await writeFile(join(target, '..', 'package.tgz'), 'changed');
    return {
      kind: 'vet-report', target: { kind: 'local-path', resolved: target }, verdict: 'pass',
      checks: [], budget: { filesScanned: coverage }, sbom: {},
    };
  } };
  const llm = { async *stream() {
    calls.push('model');
    yield { type: 'text-delta', index: 0, text: answer };
    yield { type: 'finish', reason: { kind: 'stop' } };
  } };
  let installTool;
  apply({
    logger: () => ({ info: (...args) => t.diagnostic(format(...args)), warn: (...args) => t.diagnostic(format(...args)) }),
    get: name => name === 'llm' ? llm : undefined,
    on: (event, handler) => handlers.set(event, handler),
    effect: () => {},
    workingDirectory: { environment: () => undefined, ensure: async () => workspace },
    permissionPresets: { current: () => 'workspace-write' },
    tools: { register: tool => { installTool = tool; }, get: name => name === 'plugin_vet' ? vet : undefined },
    approval: { async request(request) {
      events.push({ type: 'approval/asked', data: { id: 'ask-test', toolName, callId: request.callId } });
      return handlers.get('approval/request')(request, async () => {
        calls.push('human');
        return approve ? 'allowed-once' : 'rejected';
      });
    } },
    pluginManager: { async installBundle(archive, options) {
      calls.push('native-install');
      assert.deepEqual(await readFile(archive), bytes);
      assert.deepEqual(options.expected, { name, version });
      assert.equal(options.approvedBuilds, undefined);
      return { application: 'applied' };
    } },
  }, { packageCache: join(root, 'cache') });
  return { calls, run: async () => JSON.parse(await installTool.execute(
    { target: spec }, { agent, callId: 'call-test', signal: new AbortController().signal },
  )) };
}

test('a complete scan and a low-risk structured verdict install the very same archive', async t => {
  const trial = await scenario(t);
  assert.equal((await trial.run()).application, 'applied');
  assert.deepEqual(trial.calls, ['vet', 'model', 'native-install']);
});

test('invalid reviewer JSON delegates and denial leaves the profile untouched', async t => {
  const trial = await scenario(t, { answer: '无法确定' });
  assert.equal((await trial.run()).outcome, 'rejected');
  assert.deepEqual(trial.calls, ['vet', 'model', 'human']);
});

test('runtime dependencies and missing coverage require one-time human approval', async t => {
  const trial = await scenario(t, { coverage: 1, dependencies: { example: '^1.0.0' }, approve: true });
  assert.equal((await trial.run()).application, 'applied');
  assert.deepEqual(trial.calls, ['vet', 'human', 'native-install']);
});

test('changing the staged archive defeats even human approval', async t => {
  const trial = await scenario(t, { coverage: 1, approve: true, changeArchive: true });
  await assert.rejects(trial.run(), /staged archive changed/);
  assert.deepEqual(trial.calls, ['vet', 'human']);
});
