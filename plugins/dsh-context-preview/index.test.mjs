import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from './index.mjs';

const body = Array.from({ length: 300 }, (_, i) => '段落 ' + i + ' — 证据 📝 ' + i + ' repeated line\r\n').join('');
const text = text => ({ type: 'text', text });
const success = { content: [text(body), text('sandbox status')], isError: false, value: {} };
const call = (name, fields) => ({
  name, token: Symbol(), callId: 'call', toolStep: { declarations: [{ name: 'read' }] }, arguments: {},
  agent: { session: { header: { id: 'local', delegationDepth: 0 } } },
  signal: new AbortController().signal, ...fields,
});

function host(saveText, config) {
  const hooks = {}, saved = [];
  apply({
    on(k, f) { hooks[k] = f; },
    get(k) {
      assert.equal(k, 'spillStore');
      if (saveText === null) return;
      return { saveText: saveText ?? (async input => {
        saved.push(input);
        return { bytes: Buffer.byteLength(input.content), locator: 'test/sample.txt', retrievalHint: 'Use read.' };
      }) };
    },
  }, config);
  return {
    saved, hooks,
    child(root, name = 'read', result = success, fields) {
      hooks['tools/result'](call(name, { parent: { token: root.token }, ...fields }), result);
    },
    async post(root, result = success, decision = { kind: 'accept' }) {
      let n = 0;
      const out = await hooks['tools/post-execute'](root, result, async () => { n++; return decision; });
      assert.equal(n, 1);
      return out;
    },
  };
}

test('saves all formatted lines exactly, preserves status and other hooks, and indexes the omitted range', async () => {
  for (const tool of ['grep', 'glob', 'run_code']) {
    const h = host(), root = call(tool);
    if (tool === 'run_code') h.child(root);
    const other = [{ source: { kind: 'another-plugin' } }];
    const out = await h.post(root, success, { kind: 'accept', additionalContexts: other });
    assert.equal(h.saved[0].content, body);
    assert.equal(h.saved[0].owner.sessionId, 'local');
    assert.equal(h.saved[0].source.callId, 'call');
    assert.equal(out.additionalContexts, other);
    assert.equal(out.content[1], success.content[1]);
    assert.ok(!Object.hasOwn(out, 'value'));
    const preview = out.content[0].text;
    const [, a, b] = preview.match(/lines (\d+)–(\d+)/);
    const lines = body.split(/(?<=\n)/);
    assert.ok(preview.startsWith(lines.slice(0, +a - 1).join('')));
    assert.ok(preview.includes(lines.slice(+b).join('')));
    assert.ok(!preview.includes(lines[+a]));
    assert.ok(preview.includes('test/sample.txt'));
    assert.ok(preview.includes('Omitted ' + Buffer.byteLength(lines.slice(+a - 1, +b).join('')) + ' bytes.'));
    assert.ok(!preview.includes('�'));
    assert.equal(success.content[0].text, body);
  }
});

test('never changes execution, review, original read, images, retries, errors or another policy decision', async () => {
  const h = host();
  for (const name of ['read', 'read_image', 'skill', 'run_code', 'pwsh', 'ppt_check', 'write', 'subagent_codex']) {
    assert.equal((await h.post(call(name))).content, undefined);
  }
  for (const more of [{ parent: {} }, { toolStep: undefined }, { toolStep: { declarations: [] } }, { environment: { id: 'ssh' } },
    { arguments: { path: 'X:/dsh-spill-XYZ/session-b/file.txt' } }, { signal: AbortSignal.abort() }]) {
    assert.equal((await h.post(call('grep', more))).content, undefined);
  }
  for (const decision of [{ kind: 'block' }, { kind: 'accept', value: null }, { kind: 'accept', content: [] }]) {
    assert.equal(await h.post(call('glob'), success, decision), decision);
  }
  for (const more of [{ isError: true }, { value: { outputTruncated: true } }, { value: { sandbox: { denied: true } } },
    { content: [text('foo')] }, { content: [text('x'.repeat(3000) + body)] },
    { content: [text(body + '\0')] }, { content: [text(body + 'Full formatted result stored at: X')] },
    { content: [text(body), { type: 'image' }] }]) {
    assert.equal((await h.post(call('grep'), { ...success, ...more })).content, undefined);
  }
  assert.equal(h.saved.length, 0);
});

test('PTC requires only known successful reads and keeps simultaneous executions with identical IDs apart', async () => {
  for (const args of [['skill'], ['ppt_check'], ['edit'], ['read', { ...success, isError: true }],
    ['read', success, { arguments: { file_path: 'C:/dsh-spill-XXXX/session-hash/file' } }]]) {
    const h = host(), a = call('run_code'), b = call('run_code');
    h.child(a, ...args);
    h.child(b);
    h.child(a);
    assert.equal((await h.post(a)).content, undefined);
    assert.ok((await h.post(b)).content);
    h.hooks['tools/result'](b, success);
    assert.equal((await h.post(b)).content, undefined);
  }
});

test('write failure, wrong length, cancellation and missing store preserve the original', async () => {
  for (const fn of [null, async () => { throw Error('full'); }, async () => ({ locator: 'bad', bytes: 1, retrievalHint: 'read' })]) {
    assert.equal((await host(fn).post(call('grep'))).content, undefined);
  }
  const ctl = new AbortController();
  const h = host(async input => {
    ctl.abort();
    return { locator: 'file', retrievalHint: 'read', bytes: Buffer.byteLength(input.content) };
  });
  assert.equal((await h.post(call('grep', { signal: ctl.signal }))).content, undefined);
});

test('a child only gets its own preview after a local read in the same program', async () => {
  const h = host();
  const agent = { session: { header: { id: 'child', delegationDepth: 1 } } };
  const a = call('run_code', { agent }), b = call('run_code', { agent });
  h.child(a, 'read', success, { agent });
  h.child(b, 'glob', success, { agent });
  assert.ok((await h.post(a)).content);
  assert.equal(h.saved[0].owner.sessionId, 'child');
  assert.equal((await h.post(b)).content, undefined);
  assert.equal((await h.post(call('grep', { agent }))).content, undefined);
});

test('off switch and unsuitable budgets leave the native pipeline alone', () => {
  assert.deepEqual(host(null, { previewBytes: 1 }).hooks, {});
  const previous = process.env.DSH_CONTEXT_PREVIEW;
  try {
    process.env.DSH_CONTEXT_PREVIEW = '0';
    assert.deepEqual(host().hooks, {});
  } finally {
    if (previous === undefined) delete process.env.DSH_CONTEXT_PREVIEW;
    else process.env.DSH_CONTEXT_PREVIEW = previous;
  }
});
