import {apply} from './index.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'

function harness(preset='workspace-write', time=1) {
  const events={},changes=[]
  const session={snapshotEvents:()=>[{type:'permission/preset',time,data:{preset}}]}
  const agent={session}
  const ctx={
    on(type,fn){events[type]=fn},
    systemPrompt:{section(){},getSectionOrder(){return 1}},
    permissionPresets:{
      resolve:()=>({sandbox:'workspace-write',approval:'ask'}),
      current:()=>preset,
      set(s,value){assert.equal(session,s);changes.push(value);preset=value}
    }
  }
  apply(ctx,{restoreAutoBefore:100})
  return {changes,restore:()=>events['agent/created']({agent}),
    invoke:(name,args,base={kind:'allow'})=>events['tools/pre-execute'](
      {name,arguments:args,agent},async()=>base)}
}
test('only historical Auto changes on restore, once',()=>{
  const f=harness('auto')
  f.restore();f.restore()
  assert.deepEqual(f.changes,['workspace-write'])
  for(const [preset,time] of [['auto',100],['auto',101],['read-only',5],['danger-full-access',5],['workspace-write',1]]){
    const x=harness(preset,time)
    x.restore()
    assert.deepEqual(x.changes,[])
  }
})
test('no new approval for normal work or already mediated escalation',async()=>{
  const f=harness()
  for(const [name,args] of [['pwsh',{command:'Import-Csv data.csv | Measure-Object Amount -Sum'}],
    ['pwsh',{command:'Remove-Item demo.txt',sandbox_permissions:'danger-full-access'}],
    ['glob',{}],['skill',{}],['read',{}],['write',{}],['edit',{}],['install_reviewed_plugin',{}]]){
    const gate={kind:'allow'}
    assert.equal(await f.invoke(name,args,gate),gate)
  }
})
test('retain native ask, cancel and deny; prompt for direct high-risk commands',async()=>{
  const f=harness(),args={command:'Remove-Item demo.txt'}
  for(const kind of ['deny','cancel','ask']){
    const gate={kind,reason:'upstream'}
    assert.equal(await f.invoke('pwsh',args,gate),gate)
  }
  for(const command of ['Remove-Item demo.txt','npm install pkg','git reset --hard']){
    assert.equal((await f.invoke('pwsh',{command})).kind,'ask')
  }
})
