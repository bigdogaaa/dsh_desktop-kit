import { createQwenImages } from './qwen-images.mjs';
import { createDeltaEncoder } from './session-delta.mjs';
import { createPrefixTracker } from './prefix-tracker.mjs';
import { appendFile, stat, writeFile } from 'node:fs/promises';

// Disabled unless explicitly requested. No IDs, prompts, errors, model output,
// attachment hashes or paths are included in this local rolling diagnostic.
export function sampleLog(path) {
  let queue = Promise.resolve();
  return sample => {
    const line = JSON.stringify({ time: new Date().toISOString(), ...sample }) + '\n';
    queue = queue.then(async () => {
      const size = await stat(path).then(s => s.size, () => 0);
      await (size > 1024 * 1024 ? writeFile : appendFile)(path, line, { mode: 0o600 });
    }).catch(() => {});
  };
}

// Per desktop bridge, never a global or a model-side session. This layer is
// below DSH's message projection, approvals, tool selection and compaction.
export function createLongSessions({ modelId, delta = true, images = true, onSample } = {}) {
  const cache = images ? createQwenImages() : undefined;
  const encoder = delta ? createDeltaEncoder() : undefined;
  const tracker = onSample ? createPrefixTracker() : undefined;
  function begin(headers, raw, body, start) {
    const key = headers['x-dsh-local-session'];
    if (headers['x-dsh-local-purpose'] !== 'main' || typeof key !== 'string'
      || !/^[a-f0-9]{32}$/.test(key) || !modelId || body?.model !== modelId
      || !Array.isArray(body.messages)) return;
    const sample = tracker && {
      ...tracker.inspect(key, body), requestBytes: raw.length, messages: body.messages.length,
      sentBytes: 0, attempts: 0, reusedImages: 0,
    };
    const media = cache && cache.prepare(body, key);
    let pending = '';
    return {
      key, media, nativeImages: !!cache,
      sent(bytes, omitted) {
        if (!sample) return;
        sample.sentBytes += bytes;
        sample.attempts++;
        sample.reusedImages = omitted || 0;
      },
      response() {
        if (sample) sample.headersMs = Math.round(performance.now() - start);
      },
      // A packet, HTTP headers and SSE keepalives are not generated tokens.
      observe: sample && body.stream ? chunk => {
        const lines = (pending + chunk.toString('latin1')).split('\n');
        pending = lines.pop();
        if (pending.length > 131072) pending = '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          try {
            const event = JSON.parse(line.slice(5));
            const d = event.choices?.[0]?.delta;
            if (d?.reasoning || d?.reasoning_content || d?.content || d?.tool_calls?.length) {
              sample.firstMs ??= Math.round(performance.now() - start);
            }
            const u = event.usage;
            if (u) {
              if (Number.isSafeInteger(u.prompt_tokens)) sample.input = u.prompt_tokens;
              if (Number.isSafeInteger(u.completion_tokens)) sample.output = u.completion_tokens;
              const hits = u.prompt_tokens_details?.cached_tokens;
              sample.cached = Number.isSafeInteger(hits) ? hits : null;
            }
          } catch { /* e.g. [DONE] */ }
        }
      } : undefined,
      finish(status) {
        if (sample) {
          try { onSample({ ...sample, status, totalMs: Math.round(performance.now() - start) }); }
          catch { /* Diagnostics cannot fail inference. */ }
        }
      },
    };
  }
  return {
    begin, encoder,
    reset() { cache?.reset(); encoder?.reset(); tracker?.reset(); },
  };
}
