import { createHmac, randomBytes } from 'node:crypto';

// A UUID is a cache identity, not proof of a hit. Never trust file names,
// URLs, image positions or a UUID supplied by the caller as proof of identity.
export function createQwenImages() {
  const secret = randomBytes(32);
  const known = new Set();
  function prepare(body, sessionKey) {
    if (!/^[a-f0-9]{32}$/.test(sessionKey)) return;
    const ids = [];
    const scope = createHmac('sha256', secret).update(sessionKey)
      .update(JSON.stringify([body.model, body.mm_processor_kwargs, body.media_io_kwargs])).digest();
    let omitted = 0;
    const messages = body.messages.map(message => {
      if (!Array.isArray(message.content)) return message;
      const content = message.content.map(part => {
        const image = part?.image_url;
        if (part?.type !== 'image_url' || 'uuid' in part || typeof image?.url !== 'string'
          || !/^data:image\/[\w.+-]+;base64,/i.test(image.url)
          || Object.keys(image).some(k => k !== 'url')) return part;
        const uuid = createHmac('sha256', scope).update(image.url).digest('hex');
        ids.push(uuid);
        if (!known.has(uuid)) return { ...part, uuid };
        omitted++;
        return { ...part, uuid, image_url: null };
      });
      return { ...message, content };
    });
    if (!ids.length) return;
    function accept() {
      for (const id of ids) {
        known.delete(id);
        known.add(id);
      }
      while (known.size > 96) known.delete(known.values().next().value);
    }
    return {
      native: true, accept, omitted, buffer: JSON.stringify({ ...body, messages }),
      // The server can evict a processor entry independently of our SSH pipe.
      // Restore all original bytes once, using the same IDs to refill its cache.
      refill: omitted ? () => {
        for (const id of ids) known.delete(id);
        return prepare(body, sessionKey);
      } : undefined,
    };
  }
  return { prepare, reset: () => known.clear() };
}
