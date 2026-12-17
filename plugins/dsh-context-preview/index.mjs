// Native DSH display policy. No model calls, execution/approval hooks or log rewrites.
export const name = 'dsh-context-preview';
export const inject = ['tools'];

const search = new Set(['grep', 'glob']);
const locator = /(?:dsh-spill-|session-[a-f0-9]{12}[\\/]|Full formatted result stored at:)/i;

function localSuccess(exec, result) {
  return !exec.environment && !exec.signal.aborted && result.isError === false
    && !result.value?.outputTruncated && !result.value?.sandbox?.denied
    && result.content.every(block => block.type === 'text' && !locator.test(block.text));
}

// Only shorten complete lines that the stock read tool can return verbatim.
// Do not split JSON blobs, surrogate pairs, or lines longer than readMaxLineLength.
function preview(text, budget) {
  const bytes = Buffer.byteLength(text);
  if (bytes < budget + 2048 || bytes > 256 * 1024 || !text.isWellFormed()
      || text.includes('\0') || /\r(?!\n)/.test(text)) return;
  const lines = text.split(/(?<=\n)/);
  if (lines.some(line => line.length > 2000)) return;
  let left = 0, right = lines.length, head = 0, tail = 0;
  while (left < right && head + Buffer.byteLength(lines[left]) <= budget * 0.6) {
    head += Buffer.byteLength(lines[left++]);
  }
  while (right > left && head + tail + Buffer.byteLength(lines[right - 1]) <= budget) {
    tail += Buffer.byteLength(lines[--right]);
  }
  if (!left || right === lines.length || left >= right) return;
  return {
    head: lines.slice(0, left).join(''), tail: lines.slice(right).join(''),
    bytes, omitted: bytes - head - tail, start: left + 1, end: right,
  };
}

export function apply(ctx, config = {}) {
  if (process.env.DSH_CONTEXT_PREVIEW === '0') return;
  const budget = config.previewBytes ?? 6144;
  if (!Number.isSafeInteger(budget) || budget < 4096 || budget > 65536) return;

  // DSH uses one non-global Symbol per execution. Observe committed subcalls,
  // never infer what ran from model-authored source or from reused call IDs.
  const children = new WeakMap();
  ctx.on('tools/result', (exec, result) => {
    if (!exec.parent) {
      children.delete(exec.token);
      return;
    }
    const key = exec.parent.token;
    const allowed = (exec.name === 'read' || search.has(exec.name))
      && localSuccess(exec, result)
      && !locator.test(exec.arguments?.file_path ?? exec.arguments?.path ?? '');
    const state = children.get(key) ?? { allowed: true, read: false };
    state.allowed &&= allowed;
    state.read ||= exec.name === 'read';
    children.set(key, state);
  });

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next();
    const header = exec.agent?.session?.header;
    if (decision.kind !== 'accept' || Object.hasOwn(decision, 'value') || decision.content !== undefined
        || exec.parent || !exec.toolStep || !header?.id) return decision;
    // In PTC mode the declaration list may only expose run_code. Require
    // a demonstrated local read in the same program, including in children.
    const child = header.delegationDepth > 0 || header.origin === 'subagent' || exec.agent.options?.subagentDepth > 0;
    if (exec.name === 'run_code') {
      const calls = children.get(exec.token);
      if (!calls?.allowed || !calls.read) return decision;
    } else if (child || !search.has(exec.name) || locator.test(exec.arguments?.path ?? '')
      || !exec.toolStep.declarations?.some(tool => tool.name === 'read')) return decision;
    if (!localSuccess(exec, result) || !result.content.length) return decision;

    // Keep separate PTC status blocks (including sandbox notices) untouched.
    const [first, ...rest] = result.content;
    const excerpt = preview(first.text, budget);
    if (!excerpt) return decision;
    try {
      const store = ctx.get('spillStore');
      if (!store) return decision;
      const ref = await store.saveText({
        owner: { sessionId: header.id },
        source: { kind: 'tool', toolName: exec.name, callId: exec.callId, label: 'result' },
        suggestedName: exec.name + '.txt', content: first.text,
      });
      if (exec.signal.aborted || !ref?.locator || !ref.retrievalHint || ref.bytes !== excerpt.bytes) return decision;
      const { head, tail, omitted, start, end } = excerpt;
      const text = head + '[... lines ' + start + '–' + end + ' of the saved output omitted ...]\n' + tail
        + '\n\n(Omitted ' + omitted + ' bytes. Full formatted result stored at: ' + ref.locator + '. '
        + ref.retrievalHint + ' Check omitted evidence as needed before drawing conclusions.'
        + (exec.name === 'run_code' ? ' For subsequent searches, filter inside run_code before printing.' : '') + ')';
      if (Buffer.byteLength(text) >= excerpt.bytes) return decision;
      return { ...decision, content: [{ ...first, text }, ...rest] };
    } catch {
      ctx.logger?.warn('dsh-context-preview: storage unavailable, keeping the original result');
      return decision;
    }
  }, { prepend: true });
}
