import { createHash } from 'node:crypto';

const MAX_SESSIONS = 16;
const MAX_MESSAGES = 32_768; // Across all sessions, including a single long conversation.
const IDLE_TIMEOUT_MS = 15 * 60_000;

function digest(text) {
  return createHash('sha256').update(text).digest('base64url');
}

// Keep the original key and array ordering. A changed wire message is a useful
// diagnostic even when a particular model's template renders it identically.
function fingerprint(message) {
  const { role, content } = message;
  const system = role === 'system' || role === 'developer';
  const images = [];
  let wire = message;
  if (Array.isArray(content)) {
    const parts = content.map(part => {
      if (part?.type !== 'image_url' && part?.type !== 'input_image') return part;
      // Hash data URLs directly so JSON.stringify never builds another copy
      // of the base64 data for a multimodal request.
      const image = part.image_url;
      const compact = typeof image === 'string' ? digest(image)
        : typeof image?.url === 'string' ? { ...image, url: digest(image.url) } : image;
      const item = { ...part, image_url: compact };
      images.push(item);
      return item;
    });
    if (images.length) wire = { ...message, content: parts };
  }
  return {
    message: digest(JSON.stringify(wire)), system, count: images.length,
    media: images.length ? digest(JSON.stringify(images)) : undefined,
  };
}

function compare(previous, current) {
  if (!previous) return { change: 'first', commonMessages: 0 };
  const a = previous.messages;
  const b = current.messages;
  let commonMessages = 0;
  while (commonMessages < Math.min(a.length, b.length)
    && a[commonMessages].message === b[commonMessages].message) commonMessages++;
  const before = a[commonMessages];
  const after = b[commonMessages];
  let change;
  if (previous.tools !== current.tools) change = 'tools';
  else if (!before) change = after ? 'append' : 'identical';
  else if (before.system || after?.system) change = 'system';
  else if (before.media !== after?.media) change = 'image-change';
  else change = 'history';
  return { change, commonMessages };
}

/**
 * Compare successive OpenAI chat requests in one anonymous session. Counts
 * refer to whole JSON messages and image occurrences, never KV hits or tokens.
 * Use before media substitution. No transcript, URLs or tool definitions persist.
 */
export function createPrefixTracker() {
  const sessions = new Map();
  let total = 0;

  function forget(id) {
    const entry = sessions.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    total -= entry.messages.length;
    sessions.delete(id);
  }

  function inspect(sessionKey, body) {
    const unknown = { change: 'unknown', commonMessages: 0, images: 0 };
    if (typeof sessionKey !== 'string' || !/^[a-f0-9]{32}$/i.test(sessionKey)) return unknown;
    const id = digest(sessionKey);
    const previous = sessions.get(id);
    forget(id);
    if (!Array.isArray(body?.messages) || !body.messages.length || body.messages.length > MAX_MESSAGES
      || (body.tools != null && !Array.isArray(body.tools))
      || body.messages.some(m => typeof m?.role !== 'string')) return unknown;
    try {
      const messages = body.messages.map(fingerprint);
      const current = { messages, tools: digest(JSON.stringify(body.tools ?? [])) };
      const result = compare(previous, current);
      const images = messages.reduce((n, item) => n + item.count, 0);
      while (sessions.size >= MAX_SESSIONS || total + messages.length > MAX_MESSAGES) {
        forget(sessions.keys().next().value);
      }
      const timer = setTimeout(forget, IDLE_TIMEOUT_MS, id);
      timer.unref();
      sessions.set(id, { ...current, timer });
      total += messages.length;
      return { ...result, images };
    } catch {
      // A diagnostic failure must not reject the model call.
      return unknown;
    }
  }

  function reset() {
    for (const id of sessions.keys()) forget(id);
  }

  return { inspect, reset };
}
