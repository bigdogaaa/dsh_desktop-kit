import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDeltaEncoder } from './session-delta.mjs';

const A = 'a081f203c8be0a78842eba34aa101234';
const B = 'ad75f4b10097ac4d23c52963b3728492';
const MIN = 64 * 1024;
const MAX = 32 * 1024 * 1024;

// Feed actual binary payloads to the remote codec, without an SSH host or model.
function verify(frames) {
  const input = [];
  for (const [{ header, payload }, expected] of frames) {
    assert.ok(Buffer.isBuffer(payload));
    assert.match(header, /^[!-~]{1,179}$/);
    assert.ok(!header.includes(A) && !header.includes(B));
    const digest = expected === null ? 'reject' : createHash('sha256').update(expected).digest('hex');
    input.push(Buffer.from([header, payload.length, digest].join(' ') + '\n'), payload);
  }
  const script = `
from session_delta import DeltaDecoder, DeltaMismatch
import sys, hashlib
d = DeltaDecoder()
for line in iter(sys.stdin.buffer.readline, b""):
    header, count, expected = line.decode("ascii").split()
    payload = sys.stdin.buffer.read(int(count))
    try:
        body = d.decode(header, payload)
    except DeltaMismatch:
        assert expected == "reject"
    else:
        assert hashlib.sha256(body).hexdigest() == expected
`;
  const result = spawnSync(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    ['-B', '-c', script], { cwd: fileURLToPath(new URL('.', import.meta.url)),
      input: Buffer.concat(input), windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.toString());
}

test('byte-exact append, identical request, mid-character change and truncation', () => {
  const codec = createDeltaEncoder();
  const body = '中'.repeat(36001) + '🧩';
  const next = body + '\n{"assistant":"计划"}';
  const first = codec.encode(body, A);
  assert.notEqual(first.header, '-');
  assert.deepEqual(first.payload, Buffer.from(body));
  const append = codec.encode(next, A);
  assert.equal(append.payload.length, Buffer.byteLength(next) - Buffer.byteLength(body));
  const repeat = codec.encode(next, A);
  assert.equal(repeat.payload.length, 0);
  // The first 16 KiB end inside a three-byte UTF-8 character.
  const edit = next.slice(0, 5570) + '文' + next.slice(5571);
  const edited = codec.encode(edit, A);
  assert.match(edited.header, /^d2\.[0-9]+\.16384\./);
  assert.ok(edited.payload.length < 16384);
  const shorter = Buffer.from(edit).subarray(0, MIN);
  const shrink = codec.encode(shorter, A);
  assert.equal(shrink.payload.length, 0);
  verify([[first, body], [append, next], [repeat, next], [edited, edit], [shrink, shorter]]);
});

test('large static tools retain anchored suffix after a variable-length insertion and deletion', () => {
  const codec = createDeltaEncoder();
  const tools = [{ name: 'review', description: 't'.repeat(73000) }];
  const body = text => JSON.stringify({ messages: ['x'.repeat(98000), text], tools });
  const before = body('hello');
  const after = body('hello 新结论'.repeat(47));
  const first = codec.encode(before, A);
  const inserted = codec.encode(after, A);
  const removed = codec.encode(before, A);
  for (const frame of [inserted, removed]) {
    assert.match(frame.header, /^d2\.[0-9]+\.81920\.65536\./);
    assert.ok(frame.payload.length < 25000);
  }
  const changedHead = 'different:' + before;
  const onlySuffix = codec.encode(changedHead, A);
  assert.match(onlySuffix.header, /^d2\.[0-9]+\.0\./);
  const switched = codec.encode(changedHead, B);
  assert.equal(switched.payload.length, Buffer.byteLength(changedHead));
  verify([[first, before], [inserted, after], [removed, before], [onlySuffix, changedHead], [switched, changedHead]]);
});

test('reject overlapping references even when the reconstructed hash would match', () => {
  const codec = createDeltaEncoder();
  const src = Buffer.alloc(MIN, 0x31);
  const first = codec.encode(src, A);
  const enlarged = Buffer.alloc(MIN + 16384, 0x31);
  const append = codec.encode(enlarged, A);
  assert.equal(append.payload.length, 16384);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const overlap = { header: ['d2', enlarged.length, MIN, 16384, hash(src), hash(enlarged)].join('.'),
    payload: Buffer.alloc(0) };
  const changed = Buffer.from(src);
  changed[21000] = 0x49;
  codec.reset();
  codec.encode(src, A);
  const middle = codec.encode(changed, A);
  assert.equal(middle.payload.length, 16384);
  assert.match(middle.header, /^d2\./);
  const corrupt = { ...middle, payload: Buffer.alloc(16384) };
  verify([[first, src], [append, enlarged], [first, src], [overlap, null], [middle, null],
    [first, src], [corrupt, null], [first, src], [middle, changed]]);
});

test('session switch, explicit reset, small bodies and invalid IDs invalidate local reuse', () => {
  const codec = createDeltaEncoder();
  const body = Buffer.alloc(MIN, 0x12);
  const first = codec.encode(body, A);
  const second = codec.encode(body, B);
  assert.equal(second.payload.length, MIN);
  const switchedBack = codec.encode(body, A);
  assert.equal(switchedBack.payload.length, MIN);
  codec.reset();
  const reset = codec.encode(body, A);
  assert.equal(reset.payload.length, MIN);
  const frames = [[first, body], [second, body], [switchedBack, body], [reset, body]];
  for (const invalid of [undefined, null, 42, 'xx', 'z'.repeat(32), A + '\n', A + '0']) {
    const bypass = codec.encode(body, invalid);
    assert.equal(bypass.header, '-');
    const fresh = codec.encode(body, A);
    assert.equal(fresh.payload.length, MIN);
    frames.push([bypass, body], [fresh, body]);
  }
  const delta = codec.encode(body, A);
  const small = body.subarray(0, MIN - 1);
  const passthrough = codec.encode(small, A);
  assert.equal(passthrough.header, '-');
  assert.equal(codec.encode(body, A).payload.length, MIN);
  verify([...frames, [passthrough, small], [delta, null]]);
});

test('checksum, length, missing bases and malformed headers fail closed and drop the old base', () => {
  const codec = createDeltaEncoder();
  const src = Buffer.alloc(MIN, 0x7a);
  const base = codec.encode(src, A);
  const tail = codec.encode(Buffer.concat([src, Buffer.from('extra')]), A);
  const frames = [[tail, null]];
  for (const broken of [
    { ...tail, payload: Buffer.from('wrong') },
    { ...tail, payload: Buffer.alloc(0) },
    { ...tail, header: tail.header.replace(/^d1/, 'd2') },
    { ...tail, header: tail.header.replace('.65536.', '.65537.') },
    { ...tail, header: tail.header.replace(/\.[a-f0-9]{64}\./, '.' + '0'.repeat(64) + '.') },
    { ...base, payload: Buffer.alloc(MIN) },
    { ...base, header: base.header.replace('.65536.', '.33554433.') },
  ]) frames.push([base, src], [broken, null], [tail, null]);
  verify(frames);
});

test('32 MiB inclusive, larger requests bypass and discard the previous base', () => {
  const codec = createDeltaEncoder();
  const large = Buffer.alloc(MAX + 1, 0x6b);
  const limit = large.subarray(0, MAX);
  const first = codec.encode(limit, A);
  assert.notEqual(first.header, '-');
  const repeat = codec.encode(limit, A);
  assert.equal(repeat.payload.length, 0);
  const bypass = codec.encode(large, A);
  assert.equal(bypass.header, '-');
  assert.equal(bypass.payload, large);
  assert.equal(codec.encode(limit, A).payload.length, MAX);
  verify([[first, limit], [repeat, limit], [bypass, large], [repeat, null]]);
});
