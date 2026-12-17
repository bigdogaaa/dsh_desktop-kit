import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, name } from './index.mjs';

function load(disabled = false) {
  const hooks = {};
  const previous = process.env.DSH_LOOP_GUIDE;
  try {
    process.env.DSH_LOOP_GUIDE = disabled ? '0' : '1';
    apply({ on(event, callback) { hooks[event] = callback; } });
  } finally {
    if (previous === undefined) delete process.env.DSH_LOOP_GUIDE;
    else process.env.DSH_LOOP_GUIDE = previous;
  }
  return hooks;
}

const read = (name, args, text) => [
  { name, arguments: args }, { isError: false, content: [{ type: 'text', text }] },
];
const a = read('read', { file_path: 'private.txt', offset: 1 }, 'private A');
const b = read('grep', { pattern: 'private' }, 'private B');
const fail = (detail, code = 'CODE_RUN_FAILED') => [
  { name: 'run_code', arguments: { code: detail } },
  { isError: true, error: { message: 'code run failed (exception): ' + detail, info: { code } }, content: [] },
];
const first = fail('ReferenceError: example');
const second = fail('SyntaxError: unmatched parenthesis');

async function driver(hooks = load(), header = {}, options = {}) {
  const agent = { session: { header }, options };
  const signal = new AbortController().signal;
  let step = 0;
  const next = async (batch, input = {}, extra = {}) => {
    const toolStep = {};
    for (const [exec, result] of batch) {
      hooks['tools/result'](Object.freeze({ agent, signal, toolStep, ...exec }), Object.freeze(result));
    }
    const runtime = { source: { kind: 'runtime-context' } };
    const decision = Object.freeze({ kind: 'enter', messages: Object.freeze([runtime]), ...extra });
    let delegates = 0;
    const d = await hooks['agent/pre-step'](
      { agent, turn: 1, step: ++step, messages: [], signal, ...input },
      async () => { delegates++; return decision; },
    );
    assert.equal(delegates, 1);
    if (d === decision) return;
    assert.equal(d.kind, 'enter');
    assert.equal(d.messages[0], runtime);
    assert.equal(d.messages.length, 2);
    const msg = d.messages.at(-1);
    assert.equal(msg.role, 'user');
    assert.equal(msg.source.kind, name);
    assert.equal(msg.source.form, 'notice');
    assert.ok(Object.isFrozen(msg.content[0]));
    assert.doesNotMatch(JSON.stringify(msg), /private|example|parenthesis/);
    return msg;
  };
  await next([], { messages: [{ source: { kind: 'user' } }] });
  return next;
}

test('different exceptions count by model step, one tip per kind per turn', async () => {
  const next = await driver();
  assert.equal(await next([first, second]), undefined);
  const code = await next([second]);
  assert.match(code.content[0].text, /run_code/);
  assert.equal(await next([first]), undefined);
  for (const call of [a, b, a]) assert.equal(await next([call]), undefined);
  const reads = await next([b]);
  assert.notEqual(reads.id, code.id);
  assert.match(reads.content[0].text, /交替查询/);
  for (const call of [a, b, first, second]) assert.equal(await next([call]), undefined);
  assert.equal(await next([first], { turn: 2 }), undefined);
  assert.equal(await next([first], { turn: 2 }), undefined);
  assert.ok(await next([second], { turn: 2 }));
});

test('only known exceptions, no denials, ambiguous execution, nested side effects or mixed batches', async () => {
  const nested = call => [{ ...call[0], parent: { token: Symbol() } }, call[1]];
  for (const batch of [
    [fail('denied', 'APPROVAL_REJECTED')], [fail('operation denied')], [fail('EPERM')], [fail('unknown tool')],
    [fail('PermissionError')], [fail('execution state unknown')], [fail('')], [fail('执行状态不明')],
    [fail('bad', 'ABORTED')], [fail('bad', 'UNKNOWN_TOOL')], [fail('bad', 'AUTO_REVIEW_DENIED')],
    ...['timeout', 'abort', 'worker-exit', 'sandbox-unavailable', 'protocol'].map(kind =>
      [[first[0], { ...first[1], error: { ...first[1].error, message: 'code run failed (' + kind + '): failure' } }]]),
    [[{ ...first[0], arguments: { sandbox_permissions: 'danger-full-access' } }, first[1]]],
    [[{ ...first[0], signal: AbortSignal.abort() }, first[1]]],
    [[{ ...first[0], toolStep: undefined }, first[1]]],
    [nested(read('write', {}, 'written')), first], [nested(fail('failed')), first],
    [first, a], [first, read('run_code', {}, 'ok')], [first, fail('denied')], [],
  ]) {
    const next = await driver();
    await next([first]);
    assert.equal(await next(batch), undefined);
    assert.equal(await next([second]), undefined);
  }
  const next = await driver();
  await next([nested(a), first]);
  assert.ok(await next([nested(b), second]));
});

test('ABAB needs four distinct steps with stable arguments and text, leaves AAAA to DSH', async () => {
  const different = read('read', a[0].arguments, 'changed');
  const inverse = read('read', { offset: 1, file_path: 'private.txt' }, 'private A');
  const next = await driver();
  for (const call of [a, b, inverse]) assert.equal(await next([call]), undefined);
  assert.ok(await next([b]));
  for (const batches of [
    [[a, b, a, b]], [[a], [a], [a], [a]], [[a], [different], [a], [different]],
    [[a], [b], [different], [b]], [[a], [b], [a], [read('grep', { pattern: 'changed' }, 'private B')]],
    [[a], [b], [read('write', {}, 'ok')], [a], [b]],
    [[a], [b], [[a[0], { ...a[1], content: [{ type: 'image' }] }]], [b]],
    [[a], [b], [[a[0], { ...a[1], concludesTurn: true }]], [b]],
    [[a], [b], [[a[0], { ...a[1], additionalContexts: [{}] }]], [b]],
    [[a], [b], [[{ ...a[0], environment: { id: 'remote' } }, a[1]]], [b]],
  ]) {
    const run = await driver();
    for (const batch of batches) assert.equal(await run(batch), undefined);
  }
});

test('interjections, compaction, cancellation and rejection break streaks', async () => {
  for (const [input, extra] of [
    [{ messages: [{ source: { kind: 'user' } }] }],
    [{ messages: [{ source: { kind: 'repeat-tool-reminder' } }] }],
    [{ signal: AbortSignal.abort() }],
    [{}, { startsRequestSeries: true }],
    [{}, { kind: 'reject' }],
  ]) {
    const next = await driver();
    await next([first]);
    assert.equal(await next([second], input, extra), undefined);
    assert.equal(await next([first]), undefined);
  }
});

test('agents isolated, resumed children excluded, off switch registers nothing', async () => {
  assert.deepEqual(load(true), {});
  const hooks = load();
  const one = await driver(hooks);
  const two = await driver(hooks);
  await one([first]);
  assert.equal(await two([second]), undefined);
  assert.ok(await one([second]));
  for (const args of [[{ origin: 'subagent' }], [{ delegationDepth: 1 }], [{}, { subagentDepth: 1 }]]) {
    const child = await driver(hooks, ...args);
    for (const call of [a, b, a, b, first, second]) assert.equal(await child([call]), undefined);
  }
});
