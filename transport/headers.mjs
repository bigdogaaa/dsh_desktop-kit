import { createHmac, randomBytes } from 'node:crypto';

// The main agent loop omits purpose. Never treat an unknown auxiliary call
// as a continuation of the conversation.
const purposes = new Map([
  [undefined, 'main'],
  ['auto-review', 'auto-review'],
  ['session-title', 'title'],
  ['compaction', 'compaction'],
  ['timeline-report', 'timeline'],
]);

export function apply(ctx) {
  if (!process.env.DSH_KIT_SSH_HOST) return;
  const endpoint = process.env.DSH_KIT_QWEN_BASE_URL;
  const modelId = process.env.DSH_KIT_QWEN_MODEL;
  const reuse = process.env.DSH_QWEN_LONG_SESSION !== '0';
  // Accept only the exact form emitted by startBridge, including its port.
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/v1$/.exec(endpoint)?.[1];
  if (!port || Number(port) > 65535) return;

  // A random per-load key keeps aliases stable within the live bridge without
  // retaining session IDs or linking them across restarts.
  const key = randomBytes(32);
  ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
    const { provider, model, baseURL, sessionId, purpose } = request;
    const label = purposes.get(purpose);
    if (provider !== 'inference-server' || baseURL !== endpoint) return next();
    if (purpose === 'auto-review') headers.set('x-dsh-qwen-purpose', 'auto-review');
    if (reuse && modelId && model === modelId && typeof sessionId === 'string' && sessionId.trim() && label) {
      const alias = createHmac('sha256', key).update(sessionId).digest('hex').slice(0, 32);
      headers.set('x-dsh-local-session', alias);
      headers.set('x-dsh-local-purpose', label);
    }
    return next();
  });
}
