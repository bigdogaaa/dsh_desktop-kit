import assert from 'node:assert/strict';
import test from 'node:test';
import { createPrefixTracker } from './prefix-tracker.mjs';

const key = 'a1'.repeat(16);
const other = '2b'.repeat(16);
const system = { role: 'system', content: 'Keep the original input.' };
const user = { role: 'user', content: 'Test' };
const picture = n => ({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + n, detail: 'high' } });
const withImages = content => ({ role: 'user', content });

test('tracks exact messages across independent sessions and ignores sampling changes', t => {
  const { inspect, reset } = createPrefixTracker();
  t.after(reset);
  const body = { messages: [system, user], seed: 1 };
  assert.deepEqual(inspect(key, body), { change: 'first', commonMessages: 0, images: 0 });
  assert.equal(inspect(other, body).change, 'first');
  assert.deepEqual(inspect(key, { ...body, seed: 7 }), { change: 'identical', commonMessages: 2, images: 0 });
  body.messages.push({ role: 'assistant', content: null, tool_calls: [{ id: 'a' }] });
  assert.deepEqual(inspect(key, body), { change: 'append', commonMessages: 2, images: 0 });
  assert.equal(inspect(key, { messages: [system] }).change, 'history');
  reset();
  assert.equal(inspect(other, body).change, 'first');
});

test('distinguishes tool definitions, system instructions and the earliest changed history', t => {
  const { inspect, reset } = createPrefixTracker();
  t.after(reset);
  const body = { messages: [system, user, withImages([picture(1)])], tools: [{ type: 'function', function: { name: 'x' } }] };
  inspect(key, body);
  body.tools[0].function.name = 'y';
  assert.deepEqual(inspect(key, body), { change: 'tools', commonMessages: 3, images: 1 });
  body.messages[0] = { role: 'developer', content: 'new' };
  assert.equal(inspect(key, body).change, 'system');
  body.messages[1] = { ...user, content: 'new' };
  body.messages[2] = withImages([picture(2)]);
  assert.deepEqual(inspect(key, body), { change: 'history', commonMessages: 1, images: 1 });
});

test('recognizes image substitution, repeated occurrences and four offloaded images without mutating input', t => {
  const { inspect, reset } = createPrefixTracker();
  t.after(reset);
  const images = Array.from({ length: 24 }, (_, i) => picture(i % 12));
  const body = { messages: [system, withImages(images)] };
  const original = structuredClone(body);
  assert.equal(inspect(key, body).images, 24);
  assert.deepEqual(body, original);
  images[0].image_url.url += 'alt';
  assert.equal(inspect(key, body).change, 'image-change');
  images.splice(0, 4, { type: 'text', text: '[offloaded]' });
  body.messages.push(withImages([picture(25)]));
  assert.deepEqual(inspect(key, body), { change: 'image-change', commonMessages: 1, images: 21 });
  images[0].text = 'Edited text, same images';
  assert.equal(inspect(key, body).change, 'history');
  body.messages.push(withImages([{ type: 'input_image', image_url: 'url' }]));
  assert.deepEqual(inspect(key, body), { change: 'append', commonMessages: 3, images: 22 });
});

test('invalid and excessively large inputs cannot create or mix sessions', t => {
  const { inspect, reset } = createPrefixTracker();
  t.after(reset);
  const body = { messages: [user] };
  const unknown = { change: 'unknown', commonMessages: 0, images: 0 };
  for (const id of [null, undefined, 'a', 'g'.repeat(32), key + '0', {}]) {
    assert.deepEqual(inspect(id, body), unknown);
  }
  for (const invalid of [null, {}, { messages: [null] }, { messages: Array(32_769).fill(user) },
    { messages: [user], tools: 'invalid' }, { messages: [user], tools: [1n] }]) {
    assert.deepEqual(inspect(key, invalid), unknown);
  }
  assert.equal(inspect(key, body).change, 'first');
});

test('bounds live sessions with least-recently-used eviction and expires idle entries', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { inspect, reset } = createPrefixTracker();
  t.after(reset);
  const body = { messages: [user] };
  const id = i => i.toString(16).padStart(32, '0');
  for (let i = 0; i < 16; i++) inspect(id(i), body);
  t.mock.timers.tick(600_000);
  assert.equal(inspect(id(0), body).change, 'identical');
  inspect(id(16), body);
  assert.equal(inspect(id(1), body).change, 'first');
  t.mock.timers.tick(300_001);
  assert.equal(inspect(id(2), body).change, 'first');
  assert.equal(inspect(id(0), body).change, 'identical');
});
