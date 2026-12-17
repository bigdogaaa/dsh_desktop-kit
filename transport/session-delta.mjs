import { createHash } from 'node:crypto';

const MIN_BYTES = 64 * 1024;
const MAX_BYTES = 32 * 1024 * 1024;
const BLOCK = 16 * 1024;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// One encoder per sequential SSH pipe. The local key is never serialized.
// The bridge resets this state whenever delivery is ambiguous.
export function createDeltaEncoder() {
  let previous;
  function reset() {
    previous = undefined;
  }

  function encode(buffer, sessionKey) {
    const payload = typeof buffer === 'string' ? Buffer.from(buffer) : buffer;
    if (!Buffer.isBuffer(payload)) {
      reset();
      throw new TypeError('Expected a Buffer or a UTF-8 string');
    }
    const size = payload.length;
    if (size < MIN_BYTES || size > MAX_BYTES || typeof sessionKey !== 'string'
      || sessionKey.length !== 32 || !/^[0-9a-f]{32}$/i.test(sessionKey)) {
      reset();
      return { header: '-', payload };
    }

    const base = previous?.sessionKey === sessionKey ? previous : undefined;
    const blocks = [];
    let prefix = 0;
    for (let offset = 0; offset < size; offset += BLOCK) {
      const end = Math.min(offset + BLOCK, size);
      const block = sha256(payload.subarray(offset, end));
      if (base && prefix === offset && offset < base.size) {
        // A previous short final block may now be followed by appended bytes.
        const oldEnd = Math.min(offset + BLOCK, base.size);
        const digest = oldEnd < end ? sha256(payload.subarray(offset, oldEnd)) : block;
        if (oldEnd <= end && digest === base.blocks[blocks.length]) prefix = oldEnd;
      }
      blocks.push(block);
    }
    // Anchor at the end as well: a changing message can precede an unchanged
    // tools array. Neither the old nor the new body may count any byte twice.
    const tails = [];
    const available = base ? Math.min(size, base.size) - prefix : 0;
    let suffix = 0;
    for (let end = size; end >= BLOCK; end -= BLOCK) {
      const block = end % BLOCK === 0
        ? blocks[end / BLOCK - 1]
        : sha256(payload.subarray(end - BLOCK, end));
      if (suffix === size - end && suffix + BLOCK <= available
        && block === base.tails[tails.length]) suffix += BLOCK;
      tails.push(block);
    }
    const digest = sha256(payload);
    const header = (suffix
      ? ['d2', size, prefix, suffix, base.digest, digest]
      : ['d1', size, prefix, prefix ? base.digest : '-', digest]).join('.');
    previous = { sessionKey, size, blocks, tails, digest };
    return { header, payload: payload.subarray(prefix, size - suffix) };
  }

  return { encode, reset };
}
