import assert from 'node:assert/strict';
import test from 'node:test';
import { apply } from './headers.mjs';

process.env.DSH_KIT_SSH_HOST = 'test-host';
process.env.DSH_KIT_QWEN_MODEL = 'sample-model';
delete process.env.DSH_QWEN_LONG_SESSION;

const endpoint = 'http://127.0.0.1:54321/v1';
const main = Object.freeze({
  provider: 'inference-server', model: 'sample-model', baseURL: endpoint,
  sessionId: 'synthetic-session-id',
});

function load(plugins = [apply], url = endpoint) {
  const listeners = [];
  const ctx = {
    on(hook, listener) {
      assert.equal(hook, 'llm-pi-ai/request-headers');
      listeners.push(listener);
    },
  };
  return (overrides = {}) => {
    const previous = process.env.DSH_KIT_QWEN_BASE_URL;
    try {
      if (url === null) delete process.env.DSH_KIT_QWEN_BASE_URL;
      else process.env.DSH_KIT_QWEN_BASE_URL = url;
      if (!listeners.length) plugins.forEach(plugin => plugin(ctx));
      const request = Object.freeze({ ...main, ...overrides });
      const headers = new Headers({ 'x-existing': 'unchanged' });
      let index = 0;
      const next = () => {
        const listener = listeners[index++];
        return listener ? listener(request, headers, next) : headers;
      };
      assert.equal(next(), headers);
      assert.equal(index, listeners.length + 1);
      assert.equal(headers.get('x-existing'), 'unchanged');
      return headers;
    } finally {
      if (previous === undefined) delete process.env.DSH_KIT_QWEN_BASE_URL;
      else process.env.DSH_KIT_QWEN_BASE_URL = previous;
    }
  };
}

test('one opaque alias per session and plugin load, with fixed purpose labels', () => {
  const send = load();
  const alias = send().get('x-dsh-local-session');
  assert.match(alias, /^[a-f0-9]{32}$/);
  for (const [purpose, label] of [
    [undefined, 'main'], ['session-title', 'title'], ['auto-review', 'auto-review'],
    ['compaction', 'compaction'], ['timeline-report', 'timeline'],
  ]) {
    const headers = send({ purpose });
    assert.equal(headers.get('x-dsh-local-session'), alias);
    assert.equal(headers.get('x-dsh-local-purpose'), label);
    assert.ok(!JSON.stringify([...headers]).includes(main.sessionId));
  }
  assert.notEqual(send({ sessionId: 'other' }).get('x-dsh-local-session'), alias);
  assert.notEqual(load()().get('x-dsh-local-session'), alias);
});

test('only known session calls on the exact local Qwen route are tagged', () => {
  const send = load();
  for (const override of [
    { sessionId: undefined }, { sessionId: '' }, { sessionId: ' ' }, { sessionId: 17 },
    { provider: 'other' }, { model: 'other' }, { purpose: 'arbitrary' },
    { baseURL: 'http://127.0.0.1:54322/v1' }, { baseURL: endpoint + '/other' },
  ]) {
    assert.deepEqual([...send(override)], [['x-existing', 'unchanged']]);
  }
  for (const url of [
    null, 'https://example.org/v1', 'http://127.0.0.1:1234@example.org/v1',
    'http://127.0.0.1.example.org:1234/v1', 'http://127.0.0.1:65536/v1',
    endpoint + '?redirect=1', endpoint + '/..', 'http://127.0.0.1:0/v1',
  ]) {
    assert.deepEqual([...load([apply], url)({ baseURL: url })], [['x-existing', 'unchanged']]);
  }
});

test('auto-review tagging does not require a session or long-session optimization', () => {
  const send = load();
  const tagged = send({ purpose: 'auto-review' });
  assert.equal(tagged.get('x-dsh-qwen-purpose'), 'auto-review');
  assert.equal(tagged.get('x-dsh-local-purpose'), 'auto-review');
  const untagged = send({ purpose: 'auto-review', sessionId: undefined });
  assert.equal(untagged.get('x-dsh-qwen-purpose'), 'auto-review');
  assert.ok(!untagged.has('x-dsh-local-session'));
  assert.ok(!send().has('x-dsh-qwen-purpose'));
  const original = process.env.DSH_QWEN_LONG_SESSION;
  try {
    process.env.DSH_QWEN_LONG_SESSION = '0';
    const reviewOnly = load()({ purpose: 'auto-review' });
    assert.equal(reviewOnly.get('x-dsh-qwen-purpose'), 'auto-review');
    assert.ok(!reviewOnly.has('x-dsh-local-session'));
  } finally {
    if (original === undefined) delete process.env.DSH_QWEN_LONG_SESSION;
    else process.env.DSH_QWEN_LONG_SESSION = original;
  }
});

test('an ordinary direct connection never receives internal headers', () => {
  delete process.env.DSH_KIT_SSH_HOST;
  try {
    assert.deepEqual([...load()({ purpose: 'auto-review' })], [['x-existing','unchanged']]);
  } finally {
    process.env.DSH_KIT_SSH_HOST='test-host';
  }
});
