import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {apply} from './dsh-shell-approval.mjs'

function lab(t){
  const top=mkdtempSync(join(import.meta.dirname,'shell-fixture-'))
  t.after(()=>rmSync(top,{recursive:true,force:true}))
  const root=join(top,'a'),peer=join(top,'b')
  mkdirSync(root);mkdirSync(peer)
  writeFileSync(join(peer,'ref.txt'),'ok')
  const hooks={}, state={model:0,questions:[],executed:[],choice:0,raw:'{"risk":"low","decision":"allow"}'}
  const ctx={
    logger:()=>({info(){},warn(){}}),systemPrompt:{section(){},getSectionOrder:()=>1},
    on:(name,handler)=>hooks[name]=handler,
    workingDirectory:{environment:()=>state.remote},
    sandboxPolicy:{resolve:({session})=>({mode:'workspace-write',workspaceRoot:root,sessionId:session.id})},
    permissionPresets:{current:()=>state.mode??'workspace-write'},
    shellEnv:{collect:()=>({})},shell:{sandboxMode:'workspace-write',resolve:r=>r,async execute(spec){
      state.executed.push(spec)
      return {result:async()=>({exitCode:state.exit??0,aborted:false,timedOut:false,stdout:{text:'ok',truncated:false},
        stderr:{text:'',truncated:false},sandbox:{mode:'workspace-write',enforcement:'partial',denied:false}})}
    }},
    userQuestions:{async ask({questions:[q]}){
      state.questions.push(q.options.map(o=>o.label))
      return {answers:[{id:q.id,selected:[q.options[state.choice].label]}]}
    }},
    approval:{request:r=>hooks['approval/request'](r,()=> 'rejected')},
    llm:{async *stream(){state.model++;state.change?.()
      yield {type:'text-delta',text:state.raw}
      yield {type:'finish',reason:{kind:'stop'}}
    }}
  }
  apply(ctx)
  const session={id:'s',requestHeader:()=>({config:{provider:'inference-server',model:'mock'}})}
  function run(command='Get-FileHash -LiteralPath ref.txt',changes={},msg='在 '+peer+' 校验 ref.txt'){
    const args={description:'verify',command,justification:'file check',sandbox_permissions:'danger-full-access',workdir:peer,...changes}
    const events=[{type:'turn/start'},{type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:msg}]}},
      {type:'tool/call',data:{callId:'1',name:'pwsh',arguments:JSON.stringify(args)}}]
    session.snapshotEvents=()=>events
    return hooks['tools/execute']({agent:{session},name:'pwsh',definition:{name:'pwsh'},signal:new AbortController().signal,
      arguments:args,callId:'1'},()=> 'native')
  }
  return {state,root,peer,run,hooks}
}
test('only the target sandbox reaches the executor',async t=>{
  const {run,peer,state}=lab(t)
  await run()
  assert.deepEqual(state.executed[0].sandboxPolicy,{mode:'workspace-write',workspaceRoot:peer,sessionId:'s'})
  assert.equal(state.model,1);assert.equal(state.questions.length,0)
})
test('only exact session grants match and only after a successful command',async t=>{
  const {run,state}=lab(t)
  state.raw='not JSON'; state.choice=2;state.exit=1
  await run(); state.exit=0;await run()
  assert.equal(state.questions.length,2)
  assert.deepEqual(state.questions[0],['拒绝','允许一次','本次会话允许','始终允许'])
  state.choice=0;await run()
  assert.equal(state.model,2)
  await assert.rejects(run('Get-Item ref.txt'))
  assert.equal(state.executed.length,3)
})
test('once, revocation and high risk never install a grant',async t=>{
  const {run,state}=lab(t)
  state.raw='{"risk":"medium","decision":"deny"}';state.choice=1
  await run();state.choice=0
  await assert.rejects(run())
  state.raw='{"risk":"high","decision":"deny"}'
  await assert.rejects(run())
  assert.deepEqual(state.questions.at(-1),['拒绝','允许一次'])
  assert.equal(state.executed.length,1)
})
test('only bounded literal operations, no shell logic, hidden paths or overwrites',async t=>{
  const {run,state,hooks}=lab(t)
  for(const cmd of ['Remove-Item ref.txt','Get-Content ref.txt; whoami','Get-Content ref.txt | Out-File x',
    'Get-Item $env:USERPROFILE','Get-Item ../a','Get-Content .env','Get-Content $(whoami)',
    'New-Item -ItemType File -Path ref.txt','New-Item -ItemType File -Path job.ps1','Get-Item ref.txt > out.txt']){
    assert.equal(await run(cmd),'native',cmd)
  }
  assert.equal(await hooks['approval/request']({},()=> 'native'),'native')
  assert.equal(await run(undefined,{run_in_background:true}),'native')
  state.mode='read-only';assert.equal(await run(),'native')
  state.mode='workspace-write';state.remote={};assert.equal(await run(),'native')
  assert.equal(state.model,0);assert.equal(state.executed.length,0)
})
test('no replay after cancellation, changed filesystem or malformed verdict',async t=>{
  const {run,state,peer}=lab(t)
  state.raw='{"decision":"deny","risk":"low","decision":"allow"}'
  await assert.rejects(run())
  state.raw='{"decision":"allow","risk":"low"}'
  await assert.rejects(run(undefined,{},'取消，不要操作 '+peer))
  state.change=()=>writeFileSync(join(peer,'proof.txt'),'changed')
  await assert.rejects(run('New-Item -ItemType File -Path proof.txt -Value example',{},'请在 '+peer+' 新建 proof.txt'))
  assert.equal(state.executed.length,0)
})
