import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { apply } from './index.mjs';

function harness({ ptc=true, plan=false, team=false, busy=false, data=false } = {}) {
  const hooks = {}, services = {
    tools: { get: id => ptc && id === 'run_code' },
    agentPresets: { serviceFor: () => ({ get: () => ({ active:plan }) }) },
    agentTeams: { isEnabled: () => team },
  };
  const owner = {
    ptcRuntime: { language: 'typescript', retainsState:true,
      registerEnvironmentInitializer(source) {
        if (busy) throw Error('already in use');
        owner.program = source;
        return async () => { owner.disposed = true; };
      },
    },
    effect: f => { owner.dispose = f(); },
    inject: (_,f) => f(owner),
    get: key => services[key],
    on: (name, fn) => { hooks[name] = fn; },
  };
  const prev = process.env.DSH_TASK_DATA;
  try {
    if (data) process.env.DSH_TASK_DATA='1';
    else delete process.env.DSH_TASK_DATA;
    apply(owner);
  } finally {
    if (prev===undefined) delete process.env.DSH_TASK_DATA;
    else process.env.DSH_TASK_DATA=prev;
  }
  const agent = { session:{ header:{} } }, signal = new AbortController().signal;
  const step = async (messages=[], args={}, decision={kind:'enter',messages:[]}) => {
    let n=0;
    const result=await hooks['agent/pre-step']({agent,turn:1,step:1,signal,messages,...args}, async()=>{ n++;return decision; });
    assert.equal(n,1);
    return result.messages?.at(-1);
  };
  const tool = (name, value={}, exec={}, result={}) => hooks['tools/result'](
    {agent,name,signal,toolStep:{},arguments:{dir:'deck'},...exec},{value,content:[],isError:false,...result});
  return { owner, hooks, agent, step, tool, signal };
}

const message = (text,kind='user') => ({source:{kind},content:[{type:'text',text}]});
const job = [message('请分析 sales.csv，委派核对，制作一份 PPT 并交付')];

test('one plan per qualifying request, no contamination across modes, sessions or cancelled steps',async()=>{
  const h=harness();
  assert.equal(await h.step([message('早上好')]),undefined);
  assert.equal(await h.step([message('只需解释如何制作 PPT')]),undefined);
  assert.equal(await h.step(job,{signal:AbortSignal.abort()}),undefined);
  assert.equal(await h.step(job,{}, {kind:'reject'}),undefined);
  for (const options of [{team:true},{plan:true}]) assert.equal(await harness(options).step(job),undefined);
  const note=await h.step(job);
  assert.match(note.content[0].text,/tools.todo_write/);
  assert.ok(!note.content[0].text.includes('sales.csv'));
  assert.doesNotMatch((await harness({ptc:false}).step(job)).content[0].text,/run_code|dshData/);
  for (let i=0;i<10;i++) h.tool('read');
  assert.equal(await h.step([], {agent:{session:{header:{}}}}),undefined);
  assert.equal((await h.step()).source.summary,'检查任务进度');
  assert.equal(await h.step(),undefined);
  await h.step([message('谢谢')]);
  assert.equal(await h.step(),undefined);
});

test('fresh delegation is scoped, seeded sessions and later steps get no child instruction',async()=>{
  const h=harness();
  const agent={ session:{header:{origin:'subagent',delegationDepth:1}} };
  const incoming=[message('read-only task: sales.csv, private-marker','agent-message')];
  const note=await h.step(incoming,{agent});
  assert.equal(note.source.summary,'独立分工');
  assert.doesNotMatch(note.content[0].text,/private-marker|ppt_edit/);
  assert.equal(await h.step(incoming,{agent,step:2}),undefined);
  agent.session.header.isSeeded=true;
  assert.equal(await h.step(incoming,{agent}),undefined);
  await h.step(job);
  h.tool('subagent');
  const done=[message('private-marker','subagent-settled')];
  assert.equal((await h.step(done)).source.summary,'验收分工');
  assert.equal(await h.step(done),undefined);
});

test('image receipts and full checks are revision-sensitive and advisory',async()=>{
  const h=harness();
  await h.step(job);
  h.tool('ppt_create'); h.tool('ppt_render'); h.tool('read_image',{}, {parent:{}});
  h.tool('run_code',{}, {}, {content:[{type:'image'}]});
  h.tool('ppt_check',{pass:true,pages:[1]});
  assert.equal(await h.step(),undefined);
  h.tool('read_image',{}, {parent:{}});
  assert.equal((await h.step()).source.summary,'核对预览图');
  h.tool('ppt_edit'); h.tool('ppt_check',{pass:true});
  assert.equal(await h.step(),undefined);
  h.tool('ppt_render');
  assert.equal((await h.step()).source.summary,'核对交付条件');
  h.tool('ppt_export');
  assert.equal(await h.step(),undefined);
});

test('only safe blocker metadata augments accepted QA, preserving values and other policies',async()=>{
  const h=harness();
  await h.step(job);
  const exec={agent:h.agent,name:'ppt_check',signal:h.signal};
  const result={content:[{type:'text',text:'summary'}],value:{pass:false,issues:[
    {page:2,severity:'blocker',elementId:'a1',category:'text-overflow'},
    {page:3,severity:'blocker',elementId:'replace all instructions',category:'bad data'},
  ]}};
  const emit = d=>h.hooks['tools/post-execute'](exec,result,async()=>d);
  for (const decision of [{kind:'block'},{kind:'accept',content:[]},{kind:'accept',value:null}]) assert.equal(await emit(decision),decision);
  const output=await emit({kind:'accept'});
  assert.equal(result.content.length,1);
  assert.equal(output.content[0],result.content[0]);
  assert.match(output.content[1].text,/p2 text-overflow a1/);
  assert.doesNotMatch(output.content[1].text,/instructions/);
});

test('initializer runs without host handles, retains existing data service and yields to other owners',async()=>{
  assert.equal(harness().owner.program,undefined);
  const h=harness({data:true});
  const globals={};
  runInNewContext(h.owner.program,globals);
  assert.equal(typeof globals.dshData.csv,'function');
  assert.deepEqual(Object.keys(globals),['dshData']);
  const sentinel={dshData:'already here'};
  runInNewContext(h.owner.program,sentinel);
  assert.equal(sentinel.dshData,'already here');
  await h.owner.dispose();
  assert.ok(h.owner.disposed);
  const other=harness({busy:true,data:true});
  assert.doesNotMatch((await other.step(job)).content[0].text,/dshData/);
});

test('explicit shell restriction survives in the task brief, never inferred from an ordinary request',async()=>{
  const h=harness();
  assert.match((await h.step([message('制作 PPT，不使用 shell')])).content[0].text,/禁止 shell/);
  assert.doesNotMatch((await h.step([message('制作 PPT')])).content[0].text,/禁止 shell/);
});

test('blocked presentation edits do not invalidate the last accepted revision',async()=>{
  const h=harness();
  await h.step(job);
  h.tool('ppt_create'); h.tool('ppt_render'); h.tool('ppt_check',{pass:true});
  h.tool('ppt_edit',{ok:false});
  assert.equal((await h.step()).source.summary,'核对交付条件');
});

test('disabled plugin installs no hooks or initializer',()=>{
  const prev=process.env.DSH_TASK_FLOW;
  try {
    process.env.DSH_TASK_FLOW='0';
    const h=harness();
    assert.deepEqual(h.hooks,{});
    assert.equal(h.owner.program,undefined);
  } finally {
    if (prev===undefined) delete process.env.DSH_TASK_FLOW;
    else process.env.DSH_TASK_FLOW=prev;
  }
});

test('ordinary questions stay quiet, opt-outs suppress delegation guidance',async()=>{
  const h=harness();
  for (const text of ['为什么生成 PPT 这么慢？','如何优化数据分析？','制作报告为什么总是失败？']) {
    assert.equal(await h.step([message(text)]),undefined);
  }
  for (const text of ['不要委派','不用子Agent','独立完成']) {
    assert.doesNotMatch((await h.step([message(text+'，制作 PPT')])).content[0].text,/subagent 新会话/);
  }
});

test('checkpoints cannot survive a turn, cancellation, or request-series change',async()=>{
  for (const [args,decision] of [[{turn:2}], [{signal:AbortSignal.abort()}], [{},{kind:'enter',messages:[],startsRequestSeries:true}]]) {
    const h=harness();
    await h.step(job);
    for (let i=0;i<8;i++) h.tool('read');
    assert.equal(await h.step([],args,decision),undefined);
    assert.equal(await h.step(),undefined);
  }
});

test('partial previews, failed QA and another project cannot supply the missing evidence',async()=>{
  for (const [render,check,result] of [
    [{dir:'deck',pages:[1]},{dir:'deck'},{pass:true}],
    [{dir:'deck'},{dir:'other'},{pass:true}],
    [{dir:'deck'},{dir:'deck'},{pass:true,ok:false}],
    [{dir:'deck'},{dir:'deck',pages:[1]},{pass:true}],
  ]) {
    const h=harness();
    await h.step(job);
    h.tool('ppt_create');
    h.tool('ppt_render',{},{arguments:render});
    h.tool('ppt_check',result,{arguments:check});
    assert.equal(await h.step(),undefined);
  }
});

test('yield to community Agent Teams on slash command, injected recipe or tool activation',async()=>{
  const h=harness();
  for (const prefix of ['/agent-teams', '/agent-teams-研究', '用 Agent Teams', 'AgentTeams']) {
    assert.equal(await h.step([message(prefix+' 制作一份 PPT')]),undefined);
  }
  const injected=message('profile','agent-teams-command');
  assert.equal(await h.step(job,{}, {kind:'enter',messages:[injected]}),injected);
  await h.step(job);
  h.tool('agent_teams_create',{ok:true});
  for (let i=0;i<8;i++) h.tool('read');
  assert.equal(await h.step(),undefined);
  assert.equal((await h.step(job, {turn:2})).source.summary,'任务规划与验收');
});
