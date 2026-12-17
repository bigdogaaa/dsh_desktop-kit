import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLongSessions } from './long-session.mjs';

const headers = { 'x-dsh-local-session': 'a'.repeat(32), 'x-dsh-local-purpose': 'main' };
const body = {
  model: 'sample-model', stream: true, tools: [{ type: 'function', function: { name: 'read' } }],
  messages: [{ role: 'user', content: [
    { type: 'text', text: 'private-text' },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,YQ==' } },
    { type: 'image_url', image_url: { url: 'https://example.invalid/image' } },
  ] }],
};
const begin = (s, h = headers, input = body) => s.begin(h, Buffer.from(JSON.stringify(input)), input, performance.now());

test('reuse is exact, scoped, acknowledged, and does not modify DSH history', () => {
  const s = createLongSessions({modelId:body.model});
  const original = structuredClone(body);
  const first = begin(s).media;
  const sent = JSON.parse(first.buffer);
  assert.deepEqual(sent.tools, body.tools);
  assert.deepEqual(sent.messages[0].content[2], body.messages[0].content[2]);
  assert.equal(begin(s).media.omitted, 0);
  first.accept();
  const warm = begin(s).media;
  assert.equal(warm.omitted, 1);
  assert.equal(JSON.parse(warm.buffer).messages[0].content[1].image_url, null);
  const changed = structuredClone(body);
  changed.messages[0].content[1].image_url.url = 'data:image/png;base64,Yg==';
  assert.equal(begin(s, headers, changed).media.omitted, 0);
  assert.equal(begin(s, { ...headers, 'x-dsh-local-session': 'b'.repeat(32) }).media.omitted, 0);
  assert.equal(begin(s, headers, { ...body, mm_processor_kwargs: { size: 32 } }).media.omitted, 0);
  assert.deepEqual(JSON.parse(warm.refill().buffer), sent);
  assert.deepEqual(body, original);
  s.reset();
});

test('only main session calls opt in and feature flags work independently', () => {
  const s = createLongSessions({modelId:body.model, delta:false});
  assert.equal(s.encoder, undefined);
  assert.ok(begin(s).media);
  assert.equal(begin(s, {}), undefined);
  assert.equal(begin(s, { ...headers, 'x-dsh-local-purpose': 'auto-review' }), undefined);
  assert.equal(begin(s, headers, { ...body, model: 'other' }), undefined);
  const textOnly = createLongSessions({modelId:body.model, images:false});
  assert.ok(textOnly.encoder);
  assert.equal(begin(textOnly).media, undefined);
});

test('diagnostics separate headers from streamed output, never infer KV hits or log text', () => {
  const samples = [];
  const s = createLongSessions({ modelId:body.model, onSample: x => samples.push(x) });
  for (const cached of [undefined, 0, 576]) {
    const t = begin(s);
    t.sent(130, 0);
    t.response();
    t.observe(Buffer.from(': keepalive\n\ndata: {"choices":[{"delta":{"role":"assistant"}}]}\n'));
    if (cached !== undefined) {
      t.observe(Buffer.from('data: {"choices":[{"delta":{"reasoning":'));
      t.observe(Buffer.from('"private-result"}}]}\n'));
    }
    const usage = { prompt_tokens: 1024, completion_tokens: 20, prompt_tokens_details: { cached_tokens: cached } };
    t.observe(Buffer.from('data: ' + JSON.stringify({ usage }) + '\n\ndata: [DONE]\n'));
    t.finish(200);
    const sample = samples.at(-1);
    assert.equal(sample.cached, cached ?? null);
    assert.equal(sample.firstMs !== undefined, cached !== undefined);
    assert.equal(sample.input, 1024);
    assert.equal(sample.sentBytes, 130);
    assert.equal(sample.output, 20);
    assert.doesNotMatch(JSON.stringify(sample), /private|YQ==|invalid|aaaaaaa/);
  }
  s.reset();
});
