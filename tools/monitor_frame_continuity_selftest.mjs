// Native publication proofs, latest-only fast display budget, shared clock and
// actual Vue layout continuity. Inert hardware/IPC, no desktop/game input.
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createServer} from 'node:http';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {resolveHwinfoBaseline, withHwinfoFixtureOutput, withMonitorModelOutput, importMonitorBundle} from './fixtures/hwinfo_fixture_output.mjs';

const root=process.cwd();
const args=process.argv.slice(2);
const browserMode=args[0]==='--browser' && args.length===3;
const nativeMode=args[0]==='--native-current' && args.length===1;
const losslessGapReplay=args[0]==='--snapshot-lossless-gap' && args.length===1;
const noTargetReplay=args[0]==='--snapshot-no-target' && args.length===1;
const replayMode=noTargetReplay || losslessGapReplay || (args[0]==='--snapshot-replay' && args.length===1);
if (!(args.length===1 && args[0]==='--model-only') && !browserMode && !nativeMode && !replayMode) {
  throw Error('Use --model-only, --native-current, --snapshot-replay < NDJSON, --snapshot-lossless-gap < NDJSON, --snapshot-no-target < NDJSON, or --browser <workspace Playwright entry> <workspace Chromium executable>');
}
if (process.env.YMCC_CONTINUITY_OUT) throw Error('YMCC_CONTINUITY_OUT is retired; this fixture uses self-cleaning scratch');
const workspace='G:/YeManCC-Work';
const baseline=nativeMode||replayMode?null:resolveHwinfoBaseline(`${workspace}/Build/Tasks/YMCC-Steam-HUD-Probe/frame-continuity-20261013/NATIVE-CONTINUITY.json`,
  '9ba580b52cb48eb7b8e9d60a3b7c5c505f63f78574796f1c3d4050d7003d1958');
const fixture=baseline?JSON.parse(fs.readFileSync(baseline,'utf8')):null;
if(fixture)assert(fixture.ok);
const now=1700000000000;
function workspaceFile(value) {
  const filename=fs.realpathSync.native(path.resolve(value));
  const relative=path.relative(workspace,filename);
  if (!relative || relative==='..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !fs.statSync(filename).isFile()) {
    throw Error('Fixture dependency must resolve to a file inside G:/YeManCC-Work');
  }
  return filename;
}
const [playwright,executablePath]=browserMode ? args.slice(1).map(workspaceFile) : [];
if (process.env.ESBUILD_BINARY_PATH) throw Error('Unset ESBUILD_BINARY_PATH for this fixture');
const withOutput=nativeMode||browserMode?withHwinfoFixtureOutput:withMonitorModelOutput;
await withOutput(null,nativeMode?'hud-continuity-native':'hud-continuity',async(out,childEnv)=>{
const nativeReceipt=nativeMode?runNativeContinuity(out,childEnv):null;
const require=createRequire(path.join(root,'package.json')),results=[];
const esbuildPath=workspaceFile(require.resolve('esbuild'));
const esbuildBinary=workspaceFile(createRequire(esbuildPath).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`));
const scopedEnv={...(out?{TEMP:out,TMP:out,TMPDIR:out}:{}),ESBUILD_BINARY_PATH:esbuildBinary};
const previous=Object.fromEntries(Object.keys(scopedEnv).map(key=>[key,process.env[key]]));
let stop;
Object.assign(process.env,scopedEnv);
try {
const {build,stop:stopBuild}=require(esbuildPath);stop=stopBuild;
function check(name,fn){fn();results.push({name,ok:true});}
const exports=`export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/monitorHudFreshness.ts';export * from './src/bridge/monitorFrameTime.ts';export * from './src/bridge/monitorDisplayFeed.ts';export * from './src/bridge/monitorData.ts';export * from './src/bridge/monitorHudClock.ts';export * from './src/bridge/monitorControlFramerate.ts';`;
const model=await build({stdin:{contents:exports,loader:'ts',resolveDir:root},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'inert',setup(b){b.onResolve({filter:/^\.\/(ipc|api)$/},a=>({path:a.path,namespace:'inert'}));b.onLoad({filter:/.*/,namespace:'inert'},a=>({contents:a.path==='./ipc'?'export async function invoke(){throw Error("No IO")}export const isNativeRuntime=false;export function on(){return()=>{}}':'export const fs={};export const windowApi={};',loader:'ts'}));}}]});const m=await importMonitorBundle(model,'monitor-continuity-model');
const packet=(fps,at,hwDown=false,seq=1)=>({schema:1,available:true,session:1234,relayEpoch:0,generation:7,seq,collectedAt:at,heartbeatAt:at,hwinfoOkAt:hwDown?null:at,topActive:false,fpsActive:true,hwDown,top:null,fps:fps?JSON.stringify(fps):null});
function admit(fps,at,down=false){const hub=m.createMonitorDataHub({now:()=>at,invoke:async()=>null,readTextFile:async()=>'',setTimer:()=>1,clearTimer:()=>{}});return hub.admitDisplayPublication(packet(fps,at,down));}
if(replayMode){
  const observations=[];
  let writer,active=0;
  let at=0;
  const hub=m.createMonitorDataHub({now:()=>at,invoke:async()=>null,readTextFile:async()=>'',setTimer:()=>1,clearTimer:()=>{}});
  for(const line of fs.readFileSync(0,'utf8').trim().split(/\r?\n/)){
    const row=JSON.parse(line);
    if(row.event!=='monitor-data-snapshot')continue;
    const raw=row.snapshot,fps=raw.fps&&JSON.parse(raw.fps);
    assert(raw.collectedAt>=at,'Snapshots must be replayed in collection order');
    at=raw.collectedAt;
    const view=hub.admitDisplayPublication(raw);
    assert(view,`Snapshot ${raw.seq} was not admitted`);
    const hud=m.hudFromUniformSnapshot(view,at),output=hud.values.fps??null;
    if(noTargetReplay){
      assert(Number.isSafeInteger(row.writerPid)&&row.writerPid>0);
      assert(typeof row.writerProcessCreation100ns==='string'&&/^[1-9]\d+$/.test(row.writerProcessCreation100ns));
      writer??=[row.writerPid,row.writerProcessCreation100ns];
      assert.deepEqual([row.writerPid,row.writerProcessCreation100ns],writer,'Mixed monitor writers');
      assert.equal(raw.fps,null);
      assert.equal(raw.available,true);
      assert.equal(row.producer?.healthy,true);
      assert.equal(typeof raw.fpsActive,'boolean');
      if(raw.fpsActive){
        assert.equal(row.hwinfoFpsEvidence?.presented,'no-game');
        assert.equal(row.hwinfoFpsEvidence?.displayed,'no-game');
        active++;
      }
      assert.equal(view.fps,null);
      assert.equal(output,null);
      assert.equal(hud.values.fps1??null,null);
      assert.equal(hud.values.frametime??null,null);
      assert.deepEqual(hud.frameTimes,[]);
    }
    if(fps?.fpsSource==='rtss'){
      assert.equal(view.fps,null);
      assert.equal(output,null);
      assert.deepEqual(hud.frameTimes,[]);
    }
    if(fps?.fpsSource==='hwinfo-presented' && fps.fps>0 && m.fpsDisplayFresh(fps,at,raw.hwDown)){
      assert.equal(view.fps?.fps,fps.fps);
      assert.equal(output,fps.fps);
    }
    const observation={seq:raw.seq,at,source:fps?.fpsSource??null,pid:fps?.pid??null,nativeFps:fps?.fps??null,admittedFps:view.fps?.fps??null,hudFps:output};
    if(losslessGapReplay){
      assert.equal(row.writerPid,10144);
      const foreign=raw.seq>=270?'foreign-target':'usable-row';
      assert.equal(row.hwinfoFpsEvidence?.presented,foreign);
      assert.equal(row.hwinfoFpsEvidence?.displayed,foreign);
      if(raw.seq<272){
        assert.equal(fps?.pid,3736);
        assert.equal(fps.processCreated,'134412855446760100');
        assert.equal(fps.fpsValidUntil,1796812104000);
        assert(at<fps.fpsValidUntil && hud.frameTimes.length>0);
      }else{
        assert(at>=1796812104000);
        assert.equal(raw.fps,null);
        assert.equal(view.fps,null);
        assert.equal(hud.values.fps1??null,null);
        assert.equal(hud.values.frametime??null,null);
        assert.deepEqual(hud.frameTimes,[]);
      }
    }
    observations.push(observation);
  }
  if(losslessGapReplay){
    assert.deepEqual(observations.map(({seq,hudFps})=>[seq,hudFps]),[[269,60],[270,60],[271,60],[272,null]]);
    console.log(JSON.stringify({ok:true,observations}));
    return;
  }
  if(noTargetReplay){
    assert(active>=2,'Repeated no-target observations required');
    console.log(JSON.stringify({ok:true,writer,total:observations.length,active,first:observations[0].seq,last:observations.at(-1).seq}));
    return;
  }
  assert(observations.some(row=>row.source==='rtss'),'Replay needs a negative RTSS control');
  assert(observations.some(row=>row.source==='hwinfo-presented' && row.hudFps!==null),'Replay needs a positive HWiNFO control');
  console.log(JSON.stringify({ok:true,observations}));
  return;
}
// This October recording lacks explicit deadlines. Keep it byte-identical and
// test its current compatibility window separately from modern wire proofs.
const legacyGrace=5000;
if(nativeMode){
  const {hardwareGood,hardwareRecovery}=nativeReceipt.packets;
  check('Current Native hardware FPS and 2-point curve survive to the exclusive deadline',()=>{
    const last=hardwareGood.fpsValidUntil-1;
    const hood=m.hudFromUniformSnapshot(admit(hardwareGood,last,true),last);
    assert.equal(hood.values.fps,120);assert.deepEqual(hood.frameTimes,[8,8.5]);
    assert.equal(hood.freshUntil.fps,hardwareGood.fpsObservedAt+5000);
    const at=last+1,v=admit({...hardwareGood,ts:at},at,true);
    assert(!m.monitorSnapshotHasFreshData(v,at));
    assert.deepEqual(m.hudFromUniformSnapshot(v,at).frameTimes,[]);
  });
  check('Recovered Native Presented packet traverses unchanged unified admission',()=>{
    const at=hardwareRecovery.ts,view=admit(hardwareRecovery,at,false),hud=m.hudFromUniformSnapshot(view,at);
    assert.equal(view.fps.fpsSource,'hwinfo-presented');assert.equal(hud.values.fps,121);
    assert.equal(hud.values.frametime,8.8);assert.deepEqual(hud.frameTimes,[8,8.5,8.8]);
  });
  console.log(JSON.stringify({ok:true,nativeChecks:nativeReceipt.cases.length,frontendChecks:results.length,browser:'NOT_RUN'}));
  return;
}
check('Historic Native FPS and curve survive two missing reads until the current compatibility deadline',()=>{
  const good=fixture.packets.hardwareGood;
  for(const gap of [0,1000,2000,legacyGrace-1]){
    const at=good.fpsObservedAt+gap,v=admit(good,at,true),hud=m.hudFromUniformSnapshot(v,at);
    assert.equal(hud.values.fps,120);assert.deepEqual(hud.frameTimes,good.frameTimes);
    assert.equal(hud.freshUntil.fps,good.fpsObservedAt+legacyGrace);
    assert.equal(hud.freshUntil.frametime,good.frameTimeTs+legacyGrace);
    assert(m.monitorSnapshotHasFreshData(v,at));
  }
});
check('Renewing only the envelope cannot extend the compatibility deadline',()=>{
  const good=fixture.packets.hardwareGood,at=good.fpsObservedAt+legacyGrace;
  const v=admit({...good,ts:at},at,true),hud=m.hudFromUniformSnapshot(v,at);
  assert.equal(hud.values.fps,undefined);assert.equal(hud.values.frametime,null);
  assert.deepEqual(hud.frameTimes,[]);assert(!m.monitorSnapshotHasFreshData(v,at));
});
check('Modern frame-time and FPS proofs expire independently through unified admission',()=>{
  const old=fixture.packets.hardwareGood,begin=old.fpsObservedAt;
  const current={...old,fpsPollPeriodMs:3000,fpsValidUntil:begin+6000,frameTimePollPeriodMs:1000,frameTimeValidUntil:begin+5000};
  const at=delta=>m.hudFromUniformSnapshot(admit({...current,ts:begin+delta},begin+delta,true),begin+delta);
  const both=at(4999);assert.equal(both.values.fps,120);assert.deepEqual(both.frameTimes,old.frameTimes);
  assert.equal(both.freshUntil.fps,begin+6000);assert.equal(both.freshUntil.frametime,begin+5000);
  const fpsOnly=at(5000);assert.equal(fpsOnly.values.fps,120);assert.equal(fpsOnly.values.frametime,null);assert.deepEqual(fpsOnly.frameTimes,[]);
  assert.equal(at(5999).values.fps,120);assert.equal(at(6000).values.fps,undefined);
  const bad={...current,fpsValidUntil:begin+6001};
  assert(!m.fpsDisplayFresh(admit(bad,begin,true).fps,begin,true));
});
check('Historical RTSS is rejected by unified admission and cannot revive desktop HUD fields',()=>{
  const good=fixture.packets.rtssGood,v=admit(good,good.ts,true),hud=m.hudFromUniformSnapshot(v,good.ts);
  assert.equal(good.fpsSource,'rtss');assert.equal(good.fps,120);
  assert.equal(v.fps,null);assert(!m.monitorSnapshotHasFreshData(v,good.ts));assert.equal(m.presentedFrameTime(good),null);
  assert.equal(hud.values.fps,undefined);assert.equal(hud.values.frametime,null);assert.deepEqual(hud.frameTimes,[]);
});
check('Lossless FPS stays display-only, with independent HUD and control deadlines',()=>{
  let at=now,seq=0;
  const hub=m.createMonitorDataHub({now:()=>at,invoke:async()=>null,readTextFile:async()=>'',setTimer:()=>1,clearTimer:()=>{}});
  const target={pid:3736,processCreated:'134412855446760100',game:'davethediver'};
  const overlay={...target,ts:now,fps:198,fpsSource:'hwinfo-lossless-presented',fpsObservedAt:now,fpsValidUntil:now+6000,fpsPollPeriodMs:3000};
  const control={...target,source:'hwinfo-displayed',fps:60,fps1:55,observedAt:now,validUntil:now+5000,pollPeriodMs:1000};
  const feed=(fps,delta,receipt,expectedHud,expectedControl)=>{
    at=now+delta;
    const view=hub.admitDisplayPublication({...packet(fps,at,false,++seq),topActive:true,top:JSON.stringify({ts:at,hwDown:false,displayedFramerate:receipt})});
    assert(view);
    const hud=m.hudFromUniformSnapshot(view,at);
    assert.equal(hud.values.fps??null,expectedHud);
    assert.equal(hud.fpsSource,expectedHud===null?undefined:fps.fpsSource);
    assert.equal(m.displayedFramerateForControl(view,at)?.fps??null,expectedControl);
  };
  feed(overlay,0,null,198,null);
  feed(overlay,1,{...control,source:overlay.fpsSource,fps:overlay.fps},198,null);
  feed(overlay,4999,control,198,60);
  feed(overlay,5000,control,198,null);
  feed(overlay,6000,control,null,null);
  feed({...overlay,ts:now+6001,fps:60,fpsSource:'hwinfo-presented',fpsObservedAt:now+6001,fpsValidUntil:now+12001},6001,null,60,null);
});
check('Unknown/malformed/future observation proofs never buy grace',()=>{const good=fixture.packets.hardwareGood;assert(m.fpsDisplayFresh(good,good.ts,true));for(const change of [{fpsSource:'other'},{fpsObservedAt:good.ts+1},{fpsObservedAt:0},{fpsObservedAt:NaN},{pid:0},{fpsObservedAt:'1'}])assert(!m.fpsDisplayFresh({...good,...change},good.ts,true));});
check('Legacy publisher remains compatible without fabricated fast frame data',()=>{const good=fixture.packets.hardwareGood,{fpsSource,fpsObservedAt,processCreated,...legacy}=good;assert(m.fpsDisplayFresh(legacy,legacy.ts,false));assert(!m.fpsDisplayFresh(legacy,legacy.ts,true));});
check('Latest-only fast HUD feed does not accelerate the default hardware feed',()=>{let time=0,id=0;const timers=new Map(),fast=[],slow=[];const deps={now:()=>time,key:String,setTimer:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clearTimer:id=>timers.delete(id)};const a=m.createLatestDisplayFeed(0,{...deps,intervalMs:200}),b=m.createLatestDisplayFeed(0,deps);a.subscribe(v=>fast.push(v));b.subscribe(v=>slow.push(v));for(let i=1;i<=50;++i){time=i*20;a.push(i);b.push(i);a.advance();b.advance();}assert.deepEqual(fast,[0,10,20,30,40,50]);assert.deepEqual(slow,[0,50]);a.dispose();b.dispose();assert.equal(timers.size,0);});
const calls=[],failures=[];let time=now,id=0,release;const timers=new Map(),clock=m.createHudClock({nonce:()=> 'frame-clock-owner-000001',publicationRevision:()=>1,currentPowerKey:()=> 'fixture-ready',now:()=>time,invoke:async(c,a)=>{calls.push([c,a]);return true;},pulse:()=>{},failed:r=>failures.push(r),setTimer:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clearTimer:id=>timers.delete(id)});const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
clock.setPower([1,0,1],'fixture-ready');release=clock.acquire();await flush();check('A Ready subscriber configures one existing HUD clock',()=>{assert.equal(calls.filter(([c,a])=>c==='monitor.hudPulse.set'&&a.enabled).length,1);assert.deepEqual(calls[0][1].powerScope,[1,0,1]);});
for(let i=1;i<=15;++i){time=now+i*200;clock.accept({nonce:clock.inspect().nonce,snapshot:null});await flush();}
check('A burst of delivered ticks renews the lease at most once each second',()=>assert.equal(calls.filter(([c])=>c==='monitor.hudPulse.ack').length,3));
release();await flush();check('Last owner releases the clock and all lease timers',()=>{assert.equal(timers.size,0);assert.equal(clock.inspect().users,0);assert.deepEqual(failures,[]);assert.equal(calls.at(-1)[1].enabled,false);});
if (!browserMode) {
  console.log(JSON.stringify({ok:true,modelChecks:results.map(row=>row.name),browser:'NOT_RUN',input:'pinned historical Native receipt'}));
  return;
}
// Real renderer/CSS. Launch only with explicitly provided workspace dependencies.
const entry=`import {mountMonitorHud} from './src/bridge/monitorHudRenderer';import {hudFromUniformSnapshot,normalizeMonitorOutput,HUD_LAYOUTS} from './src/bridge/monitorHudModel';
let renderer:any;let now=1700000001000;Date.now=()=>now;window.__layouts=HUD_LAYOUTS.map(v=>v.value);window.__set=async(layout:string,scale:number,fps:any,at:number,hwDown:boolean)=>{now=at;const p=normalizeMonitorOutput({ymcc:{layout,scale,hideUnavailable:true,fields:{fps:true,fps1:false,fpsLimit:false,tdpLimit:false,frametimeGraph:true,cpuPower:false,cpuTemp:false,cpuUsage:false,cpuUsageGraph:false,cpuCores:false,cpuClock:false,cpuVoltage:false,fanSpeed:false,fanSpeedGraph:false,gpuPower:false,gpuTemp:false,gpuUsage:false,gpuUsageGraph:false,gpuClock:false,gpuVoltage:false,vramUsed:false,vramTotal:false,vramAvailable:false,vramUsage:false,vramUsageGraph:false,ramUsed:false,ramTotal:false,ramAvailable:false,ramUsage:false,ramUsageGraph:false,netDown:false,netUp:false,diskRead:false,diskWrite:false,batteryPercent:false,batteryPower:false,batteryTime:false,clock:false}}});const snapshot={schema:1,session:1234,relayEpoch:0,generation:7,seq:1,collectedAt:at,heartbeatAt:at,hwinfoOkAt:hwDown?null:at,topActive:false,fpsActive:true,hwDown,source:'snapshot' as const,top:null,fps};const data=hudFromUniformSnapshot(snapshot,at);if(!renderer)renderer=mountMonitorHud(document.getElementById('hud')!,{preferences:p,data});else renderer.update(p,data);};window.__inspect=()=>{const board=document.querySelector('[data-monitor-hud]')!,digit=document.querySelector('[data-hud-metric="fps"][data-fps-state="live"] strong');return{rect:board.getBoundingClientRect().toJSON(),fps:digit?.textContent,paths:document.querySelectorAll('[data-hud-metric="frametimeGraph"] polyline').length};};window.__destroy=()=>{renderer?.dispose();renderer=null;};`;
const built=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,platform:'browser',format:'iife',write:false,plugins:[monitorHudVuePlugin(root)],alias:{'@':path.join(root,'src')}});
const clientScript=built.outputFiles[0].text;
const server=createServer((req,res)=>{
  res.setHeader('Content-Type',req.url==='/app.js'?'text/javascript':'text/html');
  res.end(req.url==='/app.js'?clientScript:'<!doctype html><html><style>html,body{margin:0;background:#24303c}#hud{width:1920px}</style><div id="hud"></div><script src="/app.js"></script></html>');
});
const {chromium}=require(playwright);
let browser,transitions=0;
try {
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  browser=await chromium.launchPersistentContext(path.join(out,'profile'),{
    headless:true,executablePath,viewport:{width:1920,height:1080},
    env:{...childEnv,USERPROFILE:out,HOME:out,APPDATA:out,LOCALAPPDATA:out,PLAYWRIGHT_BROWSERS_PATH:out},
    args:['--disable-breakpad','--disable-background-networking','--disk-cache-dir='+path.join(out,'disk-cache')],
  });
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>!!window.__set);
  const layouts=await page.evaluate(()=>window.__layouts);
  assert(layouts.length>0);
  for(const layout of layouts)for(const scale of [1,2]){
    const good=fixture.packets.hardwareGood;
    const draw=(fps,at,down)=>page.evaluate(async args=>{
      await window.__set(...args);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return window.__inspect();
    },[layout,scale,fps,at,down]);
    const initial=await draw(good,good.ts,false);
    assert.equal(initial.fps,'120');assert(initial.paths>0);
    for(const gap of [100,1000,2000,legacyGrace-1]){
      const current=await draw(good,good.ts+gap,true);
      assert.equal(current.fps,'120');assert(current.paths>0);
      for(const key of ['width','height'])assert(Math.abs(current.rect[key]-initial.rect[key])<=1,`${layout}/${scale}: ${key} changed during grace`);
      ++transitions;
    }
    const at=good.fpsObservedAt+legacyGrace;
    const expired=await draw({...good,ts:at},at,true);
    assert.equal(expired.paths,0);assert.equal(expired.fps,undefined);++transitions;
    const rtss=await draw(fixture.packets.rtssGood,at+1,true);
    assert.equal(rtss.paths,0);assert.equal(rtss.fps,undefined);++transitions;
    await page.evaluate(()=>window.__destroy());
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ok:true,modelChecks:results.length,browser:'PASS',templates:layouts.length,transitions,input:'pinned historical Native receipt'}));
} finally {
  try{if(browser)await browser.close();}finally{if(server.listening)await new Promise(r=>server.close(r));}
}
} finally {
  try { await stop?.(); } finally {
    for (const [key,value] of Object.entries(previous)) {
      if (value===undefined) delete process.env[key]; else process.env[key]=value;
    }
  }
}
});

function runNativeContinuity(out,env){
  const sourceRoot=root.replaceAll('\\','/');
  const sources=['native/monitor_frame_output.h','native/monitor_presented_target.h','native/monitor_hw_text.h','tools/monitor_frame_continuity_selftest.cpp'];
  const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const before=sources.map(file=>hash(path.join(root,file)));
  const vc='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
  const batch=out+'/compile.cmd',exe=out+'/continuity.exe',receipt=out+'/NATIVE-CONTINUITY.json';
  for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
  env.VSCMD_SKIP_SENDTELEMETRY='1';
  fs.writeFileSync(batch,[calibrationToolchainPreamble(vc),
    `cl /nologo /std:c++20 /EHsc /utf-8 /MT /W4 /WX "${sourceRoot}/tools/monitor_frame_continuity_selftest.cpp" /Fo"${out}/continuity.obj" /Fe"${exe}"`,
    'exit /b %errorlevel%'].join('\r\n'));
  const options={cwd:out,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:2e6};
  const compile=spawnSync('cmd.exe',['/d','/s','/c',`""${batch}""`],{...options,windowsVerbatimArguments:true});
  if(compile.error)throw compile.error;
  assert.equal(compile.status,0,`Native continuity compile: ${compile.stdout}\n${compile.stderr}`);
  const run=spawnSync(exe,[receipt],options);
  if(run.error)throw run.error;
  assert(fs.existsSync(receipt),`Native continuity produced no receipt (${run.status}): ${run.stdout}\n${run.stderr}`);
  const report=JSON.parse(fs.readFileSync(receipt,'utf8'));
  assert.deepEqual(sources.map(file=>hash(path.join(root,file))),before,'Native continuity input changed during run');
  assert.equal(run.status,0,JSON.stringify({stage:'Native continuity',failures:report.cases.filter(item=>!item.ok)}));
  assert(report.ok&&report.cases.length>0&&report.cases.every(item=>item.ok));
  return report;
}
