import { createHash, randomUUID } from 'node:crypto';

export const name = 'dsh-loop-guide';

const readTools = new Set(['read', 'grep', 'glob']);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const tips = {
  code: ['连续两步代码异常', 'run_code 连续两步抛出异常。若是预期异常或任务已完成，停止调用工具，按用户指定的格式作答。仍需修复时，利用已有报错检查参数和返回值，避免重复执行有副作用的操作。'],
  reads: ['交替查询结果未变', '两项交替查询的结果都未变化。已有足够证据时按用户要求作答，仍缺信息时再换关键词、行范围或数据源。'],
};

// A normal immutable DSH context notice. No SDK dependency or new tool schema.
function notice(kind) {
  const [summary, text] = tips[kind];
  return Object.freeze({
    id: randomUUID(), role: 'user',
    source: Object.freeze({ kind: name, form: 'notice', summary }),
    content: Object.freeze([Object.freeze({ type: 'text', text: '（系统运行提示，无需回复此提示，请遵循原任务和权限要求。）' + text })]),
  });
}

function codeException(exec, result) {
  if (!result.isError || result.error.info?.code !== 'CODE_RUN_FAILED'
    || exec.arguments?.sandbox_permissions || exec.arguments?.justification) return false;
  // The same code also covers timeout, worker exit, abort and sandbox failure.
  const message = result.error.message;
  return /^code run failed \(exception\): \S/.test(message)
    && !/denied|forbidden|unauthorized|approval|permission|EPERM|EACCES|abort|cancel|timeout|timed out|unknown|ToolCallError|exceeded its limit|拒绝|权限|审批|取消|超时|未知|状态不明/i.test(message);
}

function readFingerprint(exec, result) {
  if (result.isError || !readTools.has(exec.name) || !result.content.length) return null;
  let size = 0;
  for (const block of result.content) {
    if (block.type !== 'text' || (size += block.text.length) > 131072) return null;
  }
  // These three tools have flat arguments. Keep neither paths nor returned text.
  const args = Object.keys(exec.arguments).sort().map(key => [key, exec.arguments[key]]);
  return { call: digest([exec.name, args]), output: digest(result.content) };
}

// A null batch is ineligible. One model step can contain many tool results.
function observe(batch, exec, result) {
  if (batch === null || !exec.toolStep || exec.environment || exec.signal.aborted
    || result.concludesTurn || result.additionalContexts?.length) return null;
  if (exec.parent) {
    // Nested PTC calls never count as steps. A failed or possibly mutating
    // subcall disqualifies the entire program, including its eventual exception.
    return readTools.has(exec.name) && !result.isError ? batch : null;
  }
  if (exec.name === 'run_code') {
    return (!batch || batch === 'code') && codeException(exec, result) ? 'code' : null;
  }
  return batch === undefined ? readFingerprint(exec, result) : null;
}

function advance(state) {
  const batch = state.batch;
  state.batch = undefined;
  const repeatedFailure = state.failed && batch === 'code';
  state.failed = batch === 'code';
  if (!batch || state.failed) {
    state.reads = [];
    return repeatedFailure ? 'code' : undefined;
  }
  state.reads.push(batch);
  if (state.reads.length > 4) state.reads.shift();
  const [a, b, c, d] = state.reads;
  if (d && a.call !== b.call && a.call === c.call && b.call === d.call
    && a.output === c.output && b.output === d.output) return 'reads';
}

export function apply(ctx) {
  if (process.env.DSH_LOOP_GUIDE === '0') return;
  const turns = new WeakMap();
  ctx.on('tools/result', (exec, result) => {
    const state = turns.get(exec.agent);
    if (state) state.batch = observe(state.batch, exec, result);
  });
  ctx.on('agent/pre-step', async ({ agent, messages, turn, step, signal }, next) => {
    const decision = await next();
    const header = agent.session.header;
    if (decision.kind !== 'enter' || signal.aborted || header.origin === 'subagent'
      || header.delegationDepth || agent.options.subagentDepth) {
      turns.delete(agent);
      return decision;
    }
    let state = turns.get(agent);
    // Interjections, native reminders and compaction break the streak. Preserve
    // the one-per-kind budget even if a new user message arrives mid-turn.
    if (!state || state.turn !== turn || state.step + 1 !== step || messages.length || decision.startsRequestSeries) {
      state = { turn, sent: state?.turn === turn ? state.sent : new Set(), reads: [] };
    }
    state.step = step;
    turns.set(agent, state);
    const kind = advance(state);
    if (!kind || state.sent.has(kind)) return decision;
    state.sent.add(kind);
    return { ...decision, messages: [...decision.messages, notice(kind)] };
  });
  ctx.on('agent/disposed', ({ agent }) => { turns.delete(agent); });
}
