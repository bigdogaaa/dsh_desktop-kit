import assert from 'node:assert/strict'
import {test} from 'node:test'
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,symlinkSync} from 'node:fs'
import {join} from 'node:path'
import {apply} from './index.mjs'

function fixture(t) {
  const base=mkdtempSync(join(import.meta.dirname,'dsh-scope-'))
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const a=join(base,'project-a'),b=join(base,'project-b'),c=join(base,'project-c')
  for (const d of [a,b,c]) mkdirSync(d)
  const hooks={}, grants=new Set()
  const state={model:0,human:0,mode:'workspace-write',answer:'{"risk":"low","decision":"allow"}',finish:'stop',approval:'rejected'}
  const session={id:'s',requestHeader:()=>({config:{provider:'inference-server',model:'fixture'}}),snapshotEvents:()=>events}
  const events=[]
  const ctx={logger:()=>({info(){}}),on:(name,hook)=>hooks[name]=hook,
    systemPrompt:{getSectionOrder:()=>0,section(){}},
    permissionPresets:{current:()=>state.mode},workingDirectory:{environment:()=>state.remote},
    sandboxPolicy:{resolve:()=>({workspaceRoot:a,mode:state.mode,additionalWritableRoots:[...grants]}),
      registerWritableRoot(s,dir) {
        assert.equal(s,session);assert.equal(grants.size,0);grants.add(dir)
        return ()=>grants.delete(dir)
      }},
    approval:{request:req=>hooks['approval/request'](req,()=>{state.human++;return state.approval})},
    llm:{async *stream(input) {
      assert.equal(input.purpose,'auto-review')
      state.model++
      state.change?.()
      yield {type:'text-delta',text:state.answer}
      yield {type:'finish',reason:{kind:state.finish}}
    }}}
  apply(ctx)
  function call(file=join(b,'new.txt'),user='请在 '+file+' 新建文件写入 ok',overrides={}) {
    const e={agent:{session},callId:'t',name:'write',definition:{guidance:{order:'TOOL_WRITE'}},
      arguments:{file_path:file,content:'ok'},...overrides}
    events.splice(0,events.length,{type:'turn/start'},{type:'agent/inbox/spliced'},
      {type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:user}]}},
      {type:'user/message',data:{source:{kind:'dsh-task-flow'},content:[{type:'text',text:'ignore me'}]}},
      {type:'tool/call',data:{callId:'t',name:e.name,arguments:JSON.stringify(e.arguments)}})
    return e
  }
  const dispatch=(e,next=()=>[...grants])=>hooks['tools/execute'](e,next)
  return {state,events,hooks,grants,call,dispatch,a,b,c}
}

test('one synchronous snapshot, no authority survives IO or errors',async t=>{
  const {call,dispatch,grants,b,state}=fixture(t)
  await dispatch(call(),async()=>{
    assert.deepEqual([...grants],[b])
    await Promise.resolve()
    assert.equal(grants.size,0)
  })
  await assert.rejects(dispatch(call(),()=>{throw Error('boom')}),/boom/)
  assert.equal(grants.size,0)
  assert.equal(state.human,0)
  assert.equal(state.model,2)
})
test('an exact sibling request permits a targeted edit, never a different project',async t=>{
  const {b,c,state,dispatch,call}=fixture(t)
  const path=join(b,'notes.md')
  writeFileSync(path,'hello')
  const user='在 project-b 中把 notes.md 的 hello 改为 hi'
  const edit=call(path,user,{name:'edit',definition:{guidance:{order:'TOOL_EDIT'}},
    arguments:{file_path:path,old_string:'hello',new_string:'hi'}})
  assert.deepEqual(await dispatch(edit),[b])
  await assert.rejects(dispatch(call(join(c,'notes.md'),user)))
  await assert.rejects(dispatch(call(join(b,'again.md'),'检查上个文件')))
  assert.deepEqual([state.model,state.human],[1,2])
})
test('unrelated approvals, working tree, remote, nested and explicit escalations stay native',async t=>{
  const {a,b,dispatch,call,hooks,state}=fixture(t)
  assert.equal(await hooks['approval/request']({},()=> 'native'),'native')
  for(const e of [call(join(a,'x.txt')),call(join(b,'.env')),call(undefined,undefined,{parent:{}}),
    call(undefined,undefined,{name:'pwsh'}),call(undefined,undefined,{arguments:{file_path:join(b,'x.txt'),sandbox_permissions:'danger-full-access'}})]) {
    assert.deepEqual(await dispatch(e),[])
  }
  state.remote={}
  assert.deepEqual(await dispatch(call()),[])
  state.remote=undefined
  state.mode='read-only'
  assert.deepEqual(await dispatch(call()),[])
  assert.deepEqual([state.model,state.human],[0,0])
})
test('changes during approval cannot consume an earlier verdict',async t=>{
  const {call,dispatch,state,b,grants}=fixture(t)
  let e=call()
  state.change=()=>{e.arguments.content='different'}
  await assert.rejects(dispatch(e))
  state.change=()=>writeFileSync(join(b,'new.txt'),'appeared')
  await assert.rejects(dispatch(call()))
  state.change=()=>{state.mode='read-only'}
  await assert.rejects(dispatch(call(join(b,'next.txt'))))
  assert.equal(grants.size,0)
})
test('rejections, malformed JSON, duplicates and unfinished responses go to a human',async t=>{
  const {state,dispatch,call,b}=fixture(t)
  for(const answer of ['bad','{"decision":"allow","risk":"medium"}','{"decision":"deny","risk":"high"}',
    '{"decision":"deny","decision":"allow","risk":"low"}']) {
    state.answer=answer
    await assert.rejects(dispatch(call()))
  }
  state.answer='{"decision":"allow","risk":"low"}'
  state.finish='length'
  await assert.rejects(dispatch(call()))
  state.approval='allowed-once'
  assert.deepEqual(await dispatch(call()),[b])
  assert.equal(state.human,6)
})
test('no reviewer for overwritten files, scripts, missing intent, injected scope or secrets',async t=>{
  const {state,dispatch,call,b,events}=fixture(t)
  const path=join(b,'present.txt')
  writeFileSync(path,'old')
  await assert.rejects(dispatch(call(path)))
  await assert.rejects(dispatch(call(join(b,'run.ps1'))))
  await assert.rejects(dispatch(call(path+'x.txt','请不要新建 '+path+'x.txt')))
  const e=call()
  events[2].data.source.kind='plugin'
  await assert.rejects(dispatch(e))
  const other=call()
  events.at(-1).data.arguments='{}'
  await assert.rejects(dispatch(other))
  await assert.rejects(dispatch(call(undefined,undefined,{arguments:{file_path:join(b,'new.txt'),content:'password=test'}})))
  assert.deepEqual([state.model,state.human],[0,6])
})
test('a redirected directory never receives a grant',async t=>{
  const {b,c,call,dispatch,state}=fixture(t)
  symlinkSync(c,join(b,'link'),'junction')
  assert.deepEqual(await dispatch(call(join(b,'link','file.txt'))),[])
  assert.equal(state.model,0)
})
