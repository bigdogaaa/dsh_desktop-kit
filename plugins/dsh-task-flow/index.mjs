import { randomUUID } from 'node:crypto';

export const name = 'dsh-task-flow';

// Only the pure data functions enter the native, per-owner PTC environment.
// No file, credential, tool or permission handles are captured.
export function initializer() {
  return 'globalThis.dshData ??= Object.freeze((' + createDataTools.toString() + ')());';
}

const textOf = messages => messages.flatMap(m => m.content ?? [])
  .filter(block => block.type === 'text').map(block => block.text).join('\n');
const desk = /演示文稿|幻灯片|\bpptx?\b|ppt-maker|powerpoint/i;
const data = /\.(?:csv|tsv|xlsx|jsonl?)\b|数据|核算|统计|分析|文献|检索|资料|搜索|dataset|analy[sz]|research/i;
const file = /(?:\b(?:csv|xlsx|pdf|pptx|docx|md)\b|演示文稿|幻灯片|报告|论文|文件|工作簿|演示稿)/i;

function workload(text) {
  const ppt = desk.test(text);
  const build = /制作|做一|生成|写一|整理|撰写|设计|重做|创建|编辑|编写|改写|优化|实施|开发|修复|交付|导出|执行|汇报|build|produce|draft|create|prepare|implement|export/i.test(text);
  const review = /复核|核对|比较|对比|验证|验收|质检|检查|校验|测试|review|verify|test|compare/i.test(text);
  const delegate = /子(?:智能体|代理)|子\s*agent|委派|分工|协作|subagent|delegate/i.test(text);
  const explain = /只(?:需|要)?(?:讲|解释|分析|回答|规划|讨论)|不要(?:执行|制作|调用|操作)|只问|只读分析|explain only|do not execute/i.test(text);
  const question = /^(?:请问|为什么|为啥|如何|怎么|怎样|有哪些|是什么|what\b|why\b|how (?:do|can|is|to)\b)/i.test(text.trim())
    || /(?:为什么|为啥|怎么回事|什么原因|有何区别|是否支持|如何解决|怎么用|有必要吗)[^。\n]*[?？]?$/i.test(text);
  const noDelegate = /(?:不(?:要|用|允许|需要)|禁止|勿|无需)(?:使用|启用|调用|启动|派出)?(?:任何|其他)?\s*(?:子代理|子智能体|子\s*agent|委派|委托|分工)|(?:do not|don't|never) delegate|no subagents?|独立完成|只用主/i.test(text);
  const complex = !explain && !question && (build && (ppt || file.test(text) || review || delegate || data.test(text))
    || delegate && (review || data.test(text)) || (review && data.test(text) && text.length >= 100));
  const noShell = /(?:不使用|禁止|不要使用|禁用|no|without)\s*(?:shell|pwsh|powershell)\b/i.test(text);
  return { complex, ppt: ppt && build, dataset: data.test(text), csv: /\bcsv\b/i.test(text), noDelegate, noShell };
}

function notice(summary, text) {
  return { role: 'user', id: randomUUID(), source: { kind: name, form: 'notice', summary },
    content: [{ type: 'text', text: '<system-reminder>仅作执行提示，遵循用户任务、原有权限和输出格式，无需回复本提示。' + text + '</system-reminder>' }] };
}

function activePlan(ctx, agent) {
  const plan = ctx.get('agentPresets')?.serviceFor?.(agent, 'planMode')?.get(agent);
  return plan?.active || plan?.pending;
}

function teamRequest(messages) {
  // Community Agent Teams operates independently of the native team mode.
  return messages.some(m => ['agent-teams', 'agent-teams-command'].includes(m.source?.kind)
    || (['user', 'agent-message'].includes(m.source?.kind)
      && /(?:^\s*\/agent-teams(?:-[^\s]+)?(?:\s|$)|\bagent[ _-]?teams\b|agent_teams_create)/i.test(textOf([m]))));
}

function brief(state, ptc, helper, child) {
  const lines = [];
  if (ptc) lines.push('本模式唯一的外层工具是 run_code。skill、todo_write、subagent、send_message 等只能写在 code 中，如 inspect(await tools.skill({name:"技能名"}))。不要直接调用它们。');
  if (child) {
    lines.push('只处理收到的分工，按授权范围工作。集中一次回传所需结论、口径、样本范围、证据位置及不确定项；不要复制整份原始记录或重复汇报。');
  } else {
    lines.push('按交付物拆分依赖，优先完成阻塞项。多阶段工作用原生清单记下里程碑和验收条件，按进度更新。完成前核对原始要求与成品。');
    if (ptc) lines.push('有清单工具时可把 await tools.todo_write({todos:[{content:"具体阶段",status:"in_progress"}]}) 与首项准备放进同一次 run_code，后续更新需保留完整清单。');
    if (!state.noDelegate && state.complex) lines.push('适合独立核验或用户要求委派时，用原生 subagent 新会话，除非确需继承对话或用户指定其他途径。简报只给目标、材料位置、范围、必要口径和回传格式。默认跟随主模型时无需枚举路由。主线程做不依赖结果的准备，收到结果后验收，避免重复劳动。');
  }
  if (ptc && helper && state.csv) lines.push('处理完整 CSV 可用 const t=dshData.csv(await tools.read({file_path:path}),{where:{},columns:字段名数组})，第二参数可省略；t.rows 为字符串记录，数字显式转换，核对 t.total 与 t.matched，先筛选聚合再 inspect。读取不完整时分段取齐。');
  else if (state.dataset || child) lines.push('按口径先选择所需字段与范围，在工具侧汇总；保留核对总量与缺失的证据。');
  if (!child && state.ppt) {
    if (ptc) lines.push('传给工具的参数必须是纯 JSON。不要传 undefined、非有限数或函数，可选键没有值就省略。先在代码工具中保存和核对页面对象，再在下次调用提交编辑，出错只修有问题的字段，避免重写整套页面。');
    lines.push('使用 ppt-maker 时先读技能并确定主题再 ppt_create。已有工程继续编辑，不为换主题删除或重建目录。按实际签名批量 ppt_edit，add_page 需要 page 路径和 content 对象，使用最新 baseRevision。图表、表格用原生元素。修改后复查渲染和 ppt_check，确认通过才导出。ppt_export({dir,out}) 的 out 是输出路径，path 是返回值。');
    lines.push('制作时先规划数据核对、建页、验收三步。PPTD 常用结构以本地版本为准：表格用 rows 二维单元格对象、columnWidths 和 rowHeights 分别为和为1的比例。图表用 data:{cols,rows} 和 series:[{type:"bar",encode:{x:类别列名,y:数值列名}}]，比较比例的柱图纵轴从 0 起。');
    if (ptc) lines.push('复用已读取的技能与资料，长文档用 grep 定位后只读命中范围。' + (helper ? 'dshData.find(read结果,关键词数组,上下文行数,行数上限) 返回命中窗口及截断标记。' : '')
      + '预览要逐页执行 inspect(await tools.read_image({file_path:图片路径})) 才会把图传给你。');
  }
  if (state.noShell) lines.push('原任务明确禁止 shell，文件操作仅使用获准的内置工具。');
  return lines.join('\n');
}

function begin(state) {
  return { ...state, lookups: 0, created: false, checked: false, exported: false,
    rendered: false, pendingImages: false, handoffs: 0, sent: new Set(), todo: false };
}

// Actual tool results drive the next checkpoint. No prompt rewriting, no calls
// in the background and no implicit replays, even for a failed export.
function observe(s, exec, result) {
  if (result.isError || result.value?.ok === false || exec.signal.aborted || exec.environment) return;
  const tool = exec.name;
  if (['read', 'grep', 'glob', 'skill'].includes(tool)) s.lookups++;
  if (tool === 'todo_write') s.todo = true;
  if (tool === 'subagent') s.handoffs++;
  if (!s.ppt) return;
  // Never combine evidence across projects. On a switch forget all checks,
  // even if a previously seen directory comes back under the same name.
  if (['ppt_create', 'ppt_edit', 'ppt_undo', 'ppt_redo', 'ppt_render', 'ppt_check', 'ppt_export'].includes(tool)) {
    const dir = exec.arguments?.dir;
    if (typeof dir !== 'string' || !dir) return;
    if (dir !== s.dir) {
      s.dir = dir;
      s.created = s.rendered = s.pendingImages = s.checked = s.exported = false;
    }
  }
  if (['ppt_create', 'ppt_edit', 'ppt_undo', 'ppt_redo'].includes(tool)) {
    s.created = true;
    s.rendered = s.pendingImages = s.checked = s.exported = false;
  }
  if (tool === 'ppt_render' && !Array.isArray(exec.arguments?.pages)) s.rendered = true;
  if (tool === 'ppt_check') s.checked = result.value?.pass === true
    && !Array.isArray(result.value.pages) && !Array.isArray(exec.arguments?.pages);
  if (tool === 'ppt_export') s.exported = true;
  if (s.rendered && exec.parent && tool === 'read_image') s.pendingImages = true;
  if (!exec.parent && result.content?.some(c => c.type === 'image')) s.pendingImages = false;
}

function checkpoint(s, ptc) {
  if (s.exported) return;
  if (s.pendingImages && ptc && !s.sent.has('images')) {
    s.sent.add('images');
    return notice('核对预览图', '读图后最近一次结果未包含图像。若尚需视觉检查，在 run_code 中对已读取的图片值直接 inspect(image)，无需重复渲染。');
  }
  if (s.created && s.checked && s.rendered && !s.sent.has('qa')) {
    s.sent.add('qa');
    return notice('核对交付条件', '该工程已有全页渲染和规则通过记录。核实版本及各页预览，处理可见问题，复核数字和图表刻度，柱状图零起点。若没有新改动，复用当前检查结果。仅按用户要求导出并核验文件。');
  }
  if (!s.created && s.lookups >= 8 && !s.sent.has('progress')) {
    s.sent.add('progress');
    return notice('检查任务进度', '已多次查阅材料。核对还缺哪些交付证据；信息足够时推进下一步，仍缺资料时定向补查。' + (s.todo ? '对照现有任务清单。' : '长任务可用 todo_write 记录进度。'));
  }
}

export function apply(ctx) {
  if (process.env.DSH_TASK_FLOW === '0') return;
  const work = new WeakMap();
  let helper = false;
  // The PTC initializer belongs to the whole host. Opt in at desktop startup,
  // never acquire the slot implicitly on a third-party plugin installation.
  if (process.env.DSH_TASK_DATA === '1') ctx.inject(['ptcRuntime'], owner => {
    const runtime = owner.ptcRuntime;
    if (!runtime.retainsState || runtime.language !== 'typescript') return;
    owner.effect(() => {
      try {
        const dispose = runtime.registerEnvironmentInitializer(initializer());
        helper = true;
        return async () => { helper = false; await dispose(); };
      } catch {
        // An existing initializer, an already active worker, or another mode
        // always wins. Reuse ordinary native read/grep tools in that case.
        helper = false;
      }
    }, 'dsh-task-flow.data');
  });
  // Keep the plugin's complete summary and canonical value. Attach only
  // bounded identifiers for blocking findings to avoid running a second check
  // just to locate them. Never copy free-form slide text into instructions.
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const decision = await next();
    if (exec.name !== 'ppt_check' || !work.get(exec.agent)?.ppt || exec.environment || exec.signal.aborted
        || decision.kind !== 'accept' || Object.hasOwn(decision, 'value') || decision.content !== undefined
        || result.isError || result.value?.pass !== false || !Array.isArray(result.value.issues)
        || !result.content.every(x => x.type === 'text')) return decision;
    const label = x => typeof x === 'string' && /^[a-zA-Z0-9_.-]{1,60}$/.test(x) ? x : '?';
    const issues = result.value.issues.filter(x => x?.severity === 'blocker' && Number.isSafeInteger(x.page));
    if (!issues.length) return decision;
    const hint = issues.slice(0, 6).map(x => 'p' + x.page + ' ' + label(x.category) + ' ' + label(x.elementId)).join(', ');
    return { ...decision, content: [...result.content, { type: 'text', text: '\\n' + hint + ' (details in issues)' }] };
  }, { prepend: true });
  ctx.on('tools/result', (exec, result) => {
    const s = work.get(exec.agent);
    if (s && exec.name === 'agent_teams_create' && !exec.environment && !result.isError && result.value?.ok !== false) {
      work.delete(exec.agent);
      return;
    }
    if (s && exec.toolStep) observe(s, exec, result);
  });
  ctx.on('agent/pre-step', async ({ agent, messages, step, turn, signal }, next) => {
    const decision = await next();
    if (decision.kind !== 'enter' || signal.aborted) {
      work.delete(agent);
      return decision;
    }
    if (decision.startsRequestSeries || work.get(agent)?.turn !== turn) work.delete(agent);
    let tip;
    try {
      const header = agent.session.header;
      const child = header.origin === 'subagent' || header.delegationDepth > 0 || agent.options?.subagentDepth > 0;
      if (activePlan(ctx, agent) || ctx.get('agentTeams')?.isEnabled?.(agent)
          || teamRequest(messages) || teamRequest(decision.messages)) {
        work.delete(agent);
        return decision;
      }
      const ptc = !!ctx.get('tools')?.get('run_code', agent);
      const users = messages.filter(m => m.source?.kind === 'user');
      const incoming = users.length ? users : messages.filter(m => m.source?.kind === 'agent-message');
      if (child) {
        if (header.isSeeded || turn !== 1 || step !== 1 || !incoming.length) return decision;
        tip = notice('独立分工', brief(workload(textOf(incoming)), ptc, helper, true));
      } else if (users.length) {
        work.delete(agent);
        const task = workload(textOf(users));
        if (!task.complex) return decision;
        work.set(agent, begin({ ...task, turn }));
        tip = notice('任务规划与验收', brief(task, ptc, helper, false));
      } else {
        const s = work.get(agent);
        if (!s || decision.startsRequestSeries) return decision;
        if (s.handoffs && !s.sent.has('handoff') && messages.some(m => m.source?.kind === 'subagent-settled')) {
          s.sent.add('handoff');
          tip = notice('验收分工', '对照分工检查回传的证据、范围和口径。只复核关键数字或缺口，不必重复整个子任务。');
        } else if (!messages.length) tip = checkpoint(s, ptc);
      }
    } catch {
      // Missing optional services in another preset must not obstruct the loop.
      work.delete(agent);
    }
    return tip ? { ...decision, messages: [...decision.messages, tip] } : decision;
  });
  ctx.on('agent/disposed', ({ agent }) => { work.delete(agent); });
}

export function createDataTools() {
  function check(ok, message) {
    if (!ok) throw new TypeError('dshData: ' + message);
  }

  function windowOf(input) {
    const { offset, totalLines, lines } = input ?? {};
    check(Number.isSafeInteger(offset) && offset >= 1 && Number.isSafeInteger(totalLines)
      && totalLines >= 0 && Array.isArray(lines) && offset - 1 <= totalLines - lines.length
      && (lines.length > 0 || !totalLines), 'expected a tools.read window');
    let clipped = !!input.truncatedByBytes;
    for (const [i, line] of lines.entries()) {
      check(line?.number === offset + i && typeof line.text === 'string'
        && !/[\r\n\0]/.test(line.text), 'invalid or non-contiguous lines');
      clipped ||= /\.\.\. \(line truncated to \d+ chars\)$/.test(line.text);
    }
    return { offset, end: offset - 1 + lines.length, totalLines, lines,
      partial: clipped || lines.length !== totalLines };
  }

  function record(value) {
    return value !== null && typeof value === 'object'
      && [null, Object.prototype].includes(Object.getPrototypeOf(value));
  }

  function csv(input, options = {}) {
    const { lines, partial } = windowOf(input);
    check(!partial && lines.length, 'CSV needs a complete, untruncated read including its header');
    check(record(options) && Object.keys(options).every(k => k === 'columns' || k === 'where'), 'invalid CSV options');
    // tools.read strips line endings. Normalize embedded quoted newlines to LF.
    const source = lines.map(line => line.text).join('\n').replace(/^\uFEFF/, '') + '\n';
    const records = [];
    let row = [], field = '', quoted = false, closed = false;
    for (let i = 0; i < source.length; ++i) {
      const ch = source[i];
      if (quoted) {
        if (ch !== '"') field += ch;
        else if (source[i + 1] === '"') { field += '"'; ++i; }
        else { quoted = false; closed = true; }
      } else if (ch === ',' || ch === '\n') {
        row.push(field);
        field = '';
        closed = false;
        if (ch === '\n') { records.push(row); row = []; }
      } else {
        check(!closed && !(ch === '"' && field), 'invalid CSV quote');
        if (ch === '"') quoted = true;
        else field += ch;
      }
    }
    check(!quoted, 'unterminated CSV quote');
    const header = records.shift();
    check(header.length > 1 || source.startsWith('"') || !/[;\t|]/.test(header[0]), 'expected comma-separated CSV');
    const index = new Map(header.map((name, i) => [name, i]));
    check(index.size === header.length && header.every(name => name.trim()
      && !['__proto__', 'prototype', 'constructor'].includes(name)), 'duplicate, blank or unsafe CSV header');
    const { columns = header, where = {} } = options;
    check(Array.isArray(columns) && columns.length && new Set(columns).size === columns.length
      && [...columns].every(name => index.has(name)), 'invalid or missing CSV column');
    check(record(where), 'expected a CSV where object');
    const filters = Object.entries(where).map(([key, raw]) => {
      const values = Array.isArray(raw) ? [...raw] : [raw];
      check(index.has(key) && values.length && values.every(v => typeof v === 'string'), 'invalid CSV filter or missing column');
      return [index.get(key), new Set(values)];
    });
    const rows = [];
    for (const fields of records) {
      check(fields.length === header.length, 'CSV row width differs from header');
      if (filters.every(([i, values]) => values.has(fields[i]))) {
        rows.push(Object.fromEntries(columns.map(name => [name, fields[index.get(name)]])));
      }
    }
    return { total: records.length, matched: rows.length, rows };
  }

  function find(input, keywords, radius = 1, limit = 20) {
    const { offset, end, totalLines, lines, partial } = windowOf(input);
    check(Array.isArray(keywords) && keywords.length && [...keywords].every(k => typeof k === 'string' && k.length),
      'expected non-empty literal keywords');
    check(Number.isSafeInteger(radius) && radius >= 0 && Number.isSafeInteger(limit) && limit > 0,
      'invalid search radius or limit');
    const hits = [];
    lines.forEach(({ text }, i) => { if (keywords.some(k => text.includes(k))) hits.push(i); });
    // Keep actual matches ahead of their context, including when limit = 1.
    const keep = new Set(hits.slice(0, limit));
    let truncated = partial || hits.length > limit;
    for (let i = 0, next = 0; i < lines.length; ++i) {
      if (hits[next] === i) { ++next; continue; }
      if (!(i - hits[next - 1] <= radius || hits[next] - i <= radius)) continue;
      if (keep.size >= limit) { truncated = true; break; }
      keep.add(i);
    }
    return { offset, end, totalLines, partial, matched: hits.length, truncated,
      lines: [...keep].sort((a, b) => a - b).map(i => ({ number: lines[i].number, text: lines[i].text })) };
  }

  return { csv, find };
}
