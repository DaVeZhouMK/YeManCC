// Actual unified hub, model and both HUD protocols. No sensor IO or timers.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {fixtureScratchParent,importBootMemoryModule} from './boot_modes_fixture/harness.mjs';
import {resolveHwinfoInput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';

const root=process.cwd();
const requested=process.env.YMCC_PRODUCER_TIME_OUT;
const input=process.env.YMCC_PRODUCER_TIME_INPUT??requested;
assert(input,'Specify YMCC_PRODUCER_TIME_INPUT with the before and after receipts');
const files=['before','after'].map(side=>resolveHwinfoInput(path.join(input,side,'RESULT.json')));
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const inputs=files.map((file,index)=>{
  assert(fs.statSync(file).size<=1024*1024,'Oversized time receipt');
  const bytes=fs.readFileSync(file),data=JSON.parse(bytes.toString('utf8'));
  assert(bytes.length<=1024*1024&&data.ok===true&&data.hardwareReads===false&&data.before===(index===0)&&
    data.checks>0&&Array.isArray(data.cases)&&data.cases.length===data.checks,'Invalid producer time receipt');
  return {sha256:digest(bytes),results:data.results};
});
const [before,after]=inputs.map(x=>x.results);
const report='TIME-CONSUMER-RESULT.json';
async function replay(out){
if(out)for(const name of [report,'consumer.mjs'])assert(!fs.lstatSync(path.join(out,name),{throwIfNoEntry:false}),'Existing time consumer output');
const temp=out??fixtureScratchParent();
for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])process.env[key]=temp;
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const sources=['monitorData','monitorHudModel','monitorHudFreshness','monitorTopProjection','monitorSnapshotSignals','desktopHudProtocol','monitorHudProtocol'];
const mocks={
  './ipc':'export const isNativeRuntime=false;export const invoke=()=>{throw Error("Unexpected IPC")};export const on=()=>()=>{};',
  './api':'export const fs={};export const windowApi={};',
  './monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};'
};
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:sources.map(n=>'export * from '+JSON.stringify('./src/bridge/'+n+'.ts')+';').join('\n')},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'no-io',setup(b){
  b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);
  b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));
}}]});
const m=await importBootMemoryModule('producer-time',bundle.outputFiles[0].contents);
const checks=[],now=1700000000000;
const noIO=()=>{throw Error('Unexpected sensor IO or timer')};
function snapshot(top,at=now){
  const hub=m.createMonitorDataHub({now:()=>at,invoke:noIO,readTextFile:noIO,setTimer:noIO,clearTimer(){}});
  const view=hub.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq:1,collectedAt:at,topActive:true,fpsActive:false,hwDown:top.hwDown,top:JSON.stringify(top),fps:null});
  assert(view);return view;
}
function model(top,at=now){return m.hudFromUniformSnapshot(snapshot(top,at),at,null,false)}
function check(name,fn){fn();checks.push(name)}
const preferences=m.normalizeMonitorOutput({ymcc:{fields:m.hudDataPresetFields('detailed')}});
const future=new Set(['clock-rollback','ahead-1001ms','beyond-32-bit-seconds','signed-millisecond-boundary']);
for(const [name,result]of Object.entries(after)){
  if(name.startsWith('period-'))continue;
  if(name.startsWith('invalid-')||name==='overflow-wraps-near-now'||future.has(name)){
    check(name+' cannot refresh invalid hardware readings',()=>{
      const data=model(result.top);
      assert.equal(data.values.cpuPower??null,null);
      assert.equal(data.values.cpuTemp??null,null);
      assert.equal(result.top.ts,1699999999000);
      assert.equal(result.top.hwDown,true);
    });
  }else if(name==='recent'||name==='ahead-1000ms'){
    check(name+' preserves measurements without renewing their deadline',()=>{
      const data=model(result.top);
      const observed=name==='recent'?now-2000:now;
      assert.equal(result.top.ts,observed);
      assert.equal(data.freshUntil.hardware,observed+6000);
      assert.deepEqual(data.values,model(after.current.top).values);
    });
  }else check(name+' preserves complete ordinary display data',()=>assert.deepEqual(model(before[name].top),model(result.top)));
  check(name+' preserves fresh independently collected Windows CPU data',()=>{const data=model(result.top);assert.equal(data.values.cpuUsage,25);assert.deepEqual(data.coreUsage,[20,30])});
  check(name+' preserves both child protocol validations',()=>{
    const data=model(result.top);
    const desktop=m.admitDesktopHudFrame({type:'desktop-hud',protocol:1,hudId:1,nonce:'producer-time-protocol-token',seq:1,expiresAt:now+6000,show:true,preferences,data},1,'producer-time-protocol-token',now,0);
    const other=m.admitHudFrame({type:'hud',protocol:1,runId:'b'.repeat(32),session:'producer-time-protocol-token',seq:1,operation:1,expiresAt:now+6000,show:false,game:null,preferences,data},'b'.repeat(32),now,0);
    assert(desktop&&other);assert.deepEqual(desktop.data,m.boundedHudData(data));assert.deepEqual(other.data,m.boundedHudData(data));
  });
}
const periods=[500,1000,3000].map(period=>{
  const end=now+(period===3000?6000:5000);
  const reading={...after['period-'+period].top,gpuSelectionPresent:true,gpuUsagePct:75};
  const down=after['period-'+period+'-down'].top;
  const view=snapshot(reading,end-1);
  const hud=m.hudFromUniformSnapshot(view,end-1,null,false);
  let time=end-1,shown,wake,wakeAt;
  const lease=m.createHudAgeLease({now:()=>time,emit:d=>{shown=d},setTimer:(fn,delay)=>{wake=fn;wakeAt=time+delay;return 1},clearTimer(){}});
  lease.accept(hud);
  const beforeEnd=shown.values.cpuTemp;
  const scheduled=wakeAt-now;
  assert.equal(shown.values.gpuUsage,75);
  time=end;
  if(wakeAt<=time)wake();
  const silence=shown.values.cpuTemp;
  const gpu=shown.values.gpuUsage;
  lease.accept(model({...down,cpuUsageTs:end,coreUsageTs:end},end));
  assert.equal(shown.values.cpuUsage,25);
  assert.deepEqual(shown.coreUsage,[20,30]);
  const gap=shown.values.cpuTemp;
  time=end+1000;
  lease.accept(model({...reading,ts:time,tempC:54,tdpW:27},time));
  const recovered=shown.values.cpuTemp;
  lease.dispose();
  const bar=m.projectTopMonitorView(view,end);
  return {period,beforeEnd,scheduled,deadline:hud.freshUntil.hardware-now,silence,gap,gpu,recovered,bar:bar?.hwDown===false?bar.tempC:null};
});
console.log(JSON.stringify(periods));
for(const p of periods)check(p.period+' ms: HUD and top bar expire together, including silence and a down receipt',()=>{
  const lifetime=p.period===3000?6000:5000;
  assert.deepEqual(p,{period:p.period,beforeEnd:65,scheduled:lifetime,deadline:lifetime,silence:null,gap:null,gpu:null,recovered:54,bar:null});
});
check('legacy snapshots retain 6 seconds; malformed lifetimes never extend the display',()=>{
  const legacy={...after.current.top};
  delete legacy.hwLifetimeMs;
  assert.equal(model(legacy,now+5999).values.cpuTemp,65);
  assert.equal(model(legacy,now+6000).values.cpuTemp??null,null);
  for(const bad of [null,'5000',0,4999,6001,60000]){
    const data=model({...legacy,hwLifetimeMs:bad});
    assert.equal(data.values.cpuTemp??null,null);
    assert.equal(data.values.cpuUsage,25);
  }
});
check('frozen overflow falsely exposed data through the actual hub/model',()=>{const data=model(before['overflow-wraps-near-now'].top);assert.equal(data.values.cpuPower,30);assert.equal(data.values.cpuTemp,65)});
check('valid data recovers after the bad source is rejected',()=>{const data=model(after.current.top);assert.equal(data.values.cpuPower,30);assert.equal(data.values.cpuTemp,65)});
const result={ok:true,checks:checks.length,cases:checks,periods,hardwareReads:false,newTimers:false,actualUnifiedHubAndProtocols:true,sourceSha256:Object.fromEntries(sources.map(n=>[n,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'src/bridge',n+'.ts'))).digest('hex')]))};
for(const [index,file] of files.entries())assert.equal(digest(fs.readFileSync(resolveHwinfoInput(file))),inputs[index].sha256,'Producer receipt changed');
if(out){
  const content=JSON.stringify({...result,inputSha256:inputs.map(row=>row.sha256),bundleSha256:digest(bundle.outputFiles[0].contents)},null,2)+'\n';
  assert(Buffer.byteLength(content)<=1024*1024,'Oversized time consumer report');
  fs.writeFileSync(path.join(out,report),content,{flag:'wx'});
}
console.log(JSON.stringify({ok:true,checks:checks.length},null,2));
}
if(requested!==undefined){
  assert(requested,'Empty time consumer output');
  await withHwinfoFixtureOutput(requested,'producer-time-consumer',replay);
}else await replay(null);
