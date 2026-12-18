import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { bundles, community, profileFor, desktopSettings, windowsHelper } from './desktop.mjs';
import { connection } from './start.mjs';

async function fixture(t) {
  const home = await mkdtemp(join(tmpdir(), 'dsh kit restore '));
  t.after(() => rm(home, { recursive: true, force: true }));
  const config = join(home, 'cordis.patch.yml');
  const install = (...args) => execFileSync(process.execPath, ['install.mjs','--home',home,...args],
    { cwd: import.meta.dirname, stdio: 'pipe' });
  const current = () => readFile(config,'utf8');
  return {home, config, install, current};
}

test('profile preserves other plugins and refuses provider conflicts or surprise reactivation', () => {
  const packed = { 'dsh-reviewed-install': 'file:../../kit-packages/dsh-reviewed-install-abc.tgz',
    'dsh-local-codex': 'file:../../kit-packages/dsh-local-codex-def.tgz' };
  const first = profileFor({},packed);
  assert.equal(bundles.length,13);
  const withCua = profileFor(first, packed, true);
  assert.deepEqual(withCua.dsh.profile.bundles, [...bundles, '@deepseek-ai/dsh-cua-bundle']);
  assert.deepEqual(profileFor(withCua,packed), withCua);
  assert.deepEqual(first.dsh.profile.bundles,bundles);
  assert.deepEqual(first.dependencies,{...community,...packed});
  assert.deepEqual(profileFor(first,packed),first);
  const prior = {dsh:{profile:{bundles:['unrelated']}},dependencies:{unrelated:'1.2.3'}};
  const restored = profileFor(prior,packed);
  assert.equal(restored.dependencies.unrelated,'1.2.3');
  assert(restored.dsh.profile.bundles.includes('unrelated'));
  assert.throws(()=>profileFor({dependencies:community},packed),/未启用/);
  prior.dsh.profile.bundles.push('@deepseek-ai/dsh-subagent-codex');
  assert.throws(()=>profileFor(prior,packed),/Codex/);
});

test('Windows helper refuses an altered cached archive before extraction', {
  skip: process.platform !== 'win32' || process.arch !== 'x64'
}, async t => {
  const { home } = await fixture(t);
  const dir = join(home, 'kit-packages');
  await mkdir(dir);
  await writeFile(join(dir, 'deepseek-ai-dsh-cua-windows-0.2.3-alpha.4.tgz'),'corrupt');
  await assert.rejects(windowsHelper(home), /校验失败/);
});

test('desktop UI settings are seeded once and preserve user edits',()=>{
  const first=desktopSettings('# keep\n[]\n',()=>false);
  assert.doesNotMatch(first,/\[\]/);
  assert.match(first,/permissionMode: approve-for-me/);
  assert.match(first,/performanceUsage: detailed/);
  assert.match(first,/developerTools: true/);
  assert.match(first,/id: ui-settings\n  config:\n    enabled: true/);
  const edited=first.replace('medium','high');
  assert.equal(desktopSettings(edited,id=>edited.includes('- id: '+id)),edited);
});

test('an unmanaged file stops the full installer before profile setup',async t=>{
  const {home,install}=await fixture(t);
  await writeFile(join(home,'dsh-task-flow.mjs'),'// local');
  assert.throws(()=>install('--desktop'),/同名插件/);
  assert.deepEqual((await readdir(home)).sort(),['dsh-task-flow.mjs','local-exports']);
});

test('a full upgrade does not silently reactivate a disabled built-in bundle',async t=>{
  const {home,install,config}=await fixture(t);
  const profile=join(home,'profiles/desktop');
  await mkdir(profile,{recursive:true});
  const enabled=bundles.filter(id=>!id.endsWith('experimental-auto-review'));
  const data=JSON.stringify({dsh:{profile:{bundles:enabled}}});
  await writeFile(join(profile,'package.json'),data);
  await writeFile(config,'# BEGIN dsh-desktop-kit\n# desktop profile\n# END dsh-desktop-kit\n');
  assert.throws(()=>install('--desktop'),/未自动重新启用/);
  assert.equal(await readFile(join(profile,'package.json'),'utf8'),data);
});

test('legacy managed blocks upgrade without duplicating separately installed extensions', async t => {
  const {home,config,install,current}=await fixture(t);
  const profile = join(home,'profiles/desktop');
  await mkdir(profile,{recursive:true});
  await writeFile(join(profile,'package.json'),JSON.stringify({dsh:{profile:{bundles:['dsh-loop-guide']}}}));
  await writeFile(config,'# keep\n# BEGIN dsh-desktop-kit\n- id: permission\n# END dsh-desktop-kit\n');
  const output = join(home,'exports elsewhere');
  install('--exports',output);
  const original=await current();
  assert.match(original,/^# keep/);
  assert.doesNotMatch(original,/id: dsh-loop-guide/);
  assert.match(original,/id: dsh-task-flow/);
  assert.match(original,/id: dsh-context-preview/);
  assert.doesNotMatch(original,/approval: never/);
  install();
  assert.equal(await current(),original);
  assert.equal((await readdir(home)).filter(s=>s.endsWith('.bak')).length,1);
  const result=await connection(home,{});
  assert.equal(result.env.DSH_TASK_DATA,'1');
  assert.equal(result.env.DSH_PPT_EXPORT_DIR,output);
  assert.equal((await connection(home,{DSH_TASK_DATA:'0'})).env.DSH_TASK_DATA,'0');
  for (const name of ['dsh-task-flow','dsh-context-preview']) {
    assert.equal(await readFile(join(home,name+'.mjs'),'utf8'),
      await readFile(new URL('./plugins/'+name+'/index.mjs',import.meta.url),'utf8'));
  }
});

test('direct configuration uses actual context, leaving unowned model settings alone',async t=>{
  const {home,config,install,current}=await fixture(t);
  await writeFile(config,'- id: agent-default-model\n');
  assert.throws(()=>install('--qwen'));
  assert.equal(await current(),'- id: agent-default-model\n');
  await writeFile(config,'# overlay\n[]\n');
  install('--qwen');
  const first=await current();
  assert.doesNotMatch(first,/^\[\]/m);
  assert.match(first,/maxRequestImages: 24/);
  assert.match(first,/maxImagesPerMessage: 24/);
  assert.match(first,/reasoning: high\b/);
  assert.match(first,/reasoningEfforts:\s+'off': 'off'\s+low: low\s+high: high\s+xhigh: xhigh/);
  assert.match(first,/thinkingFormat: chat-template\s+chatTemplateKwargs:/);
  assert.match(first,/enable_thinking: \{ \$var: thinking\.enabled \}/);
  assert.match(first,/reasoning_effort: \{ \$var: thinking\.effort \}/);
  assert.match(first,/compaction-basic/);
  assert.match(first,/3000000/);
  assert.match(first,/dsh-kit-transport-headers/);
  install();
  assert.equal(await current(),first);
  const env={DSH_KIT_QWEN_MODEL:'sample',DSH_KIT_QWEN_BASE_URL:'http://127.0.0.1:1234/v1',
    DSH_KIT_QWEN_CONTEXT:'1000000',DSH_KIT_QWEN_API_KEY:'synthetic-test-only'};
  await assert.rejects(connection(home,{...env,DSH_KIT_QWEN_CONTEXT:'0'}));
  assert.equal((await connection(home,env)).env.DSH_KIT_QWEN_CONTEXT,'1000000');
  assert(!first.includes(env.DSH_KIT_QWEN_API_KEY));
});

test('SSH launch identifies the configured model, closes on failure and never persists a token',async t=>{
  const {home,install,current}=await fixture(t);
  install('--qwen');
  const service=createServer((req,res)=>{
    if(req.headers.authorization!=='Bearer temporary-token') return res.writeHead(401).end();
    res.end(JSON.stringify({data:[{id:'other',max_model_len:1234},{id:'sample',max_model_len:1000000}]}));
  });
  service.listen(0,'127.0.0.1');
  await once(service,'listening');
  t.after(()=>service.close());
  let closed=0,context;
  const factory=async()=>({url:'http://127.0.0.1:'+service.address().port+'/v1',token:'temporary-token',
    close(){closed++},setContextWindow(n){context=n}});
  const env={DSH_KIT_QWEN_MODEL:'sample',DSH_KIT_SSH_HOST:'test-ssh-host'};
  await assert.rejects(connection(home,{...env,DSH_KIT_QWEN_MODEL:'missing'},factory));
  assert.equal(closed,1);
  const result=await connection(home,env,factory);
  assert.equal(context,1000000);
  assert.equal(result.env.DSH_KIT_QWEN_API_KEY,'temporary-token');
  assert.equal(result.env.DSH_KIT_QWEN_CONTEXT,'1000000');
  assert(!/temporary-token|test-ssh-host/.test(await current()));
  result.bridge.close();
});
