// Real float module + controller, with an in-memory hardware boundary and a virtual clock.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(path.resolve('package.json'));
const {transformSync}=require('esbuild');
const evaluatedInputs=new Map();
const realMonitorDecoder=process.argv.includes('--real-monitor-decoder'),fixtureBirth=realMonitorDecoder?'134404274940949305':'birth';
let intervalCallback=null;
const windowTimers=new Map();let nextWindowTimer=0;
const runWindowTimers=()=>{for(const [id,cb] of [...windowTimers]){if(windowTimers.delete(id)) cb();}};
let now=100000,side='ac',game={pid:101,processCreated:fixtureBirth,name:'fixture.exe'},fps=60,low=60,cpuBusy=20,cpuValid=true,gpu=null,frameAt=null,packetPid=101,cpuFailure=false,tdpFailure=false;
let fileWrites=[],fileRemoves=[],markerCost=null;
let savedTdp=120,acceptedDelta=0,holdTdpDispatch=false,releaseTdpDispatch=null,rejectTdp=null,deferVendorOnce=false,releaseVendor=null;
let packagePower=0,powerValid=true,hardwareAt=null,monitorDown=false,ownerValid=true,monitorRead=null;
let sideProbes=0;let acceptedCeiling=35,parameterWrites=[],initialParameterWrites=[],tdpWrites=[],holdTdp=false,releaseTdp=null;
class Clock extends Date {static now(){return now}}
function evaluate(file,imports={},suffix=''){
 const module={exports:{}};
  const data=fs.readFileSync(file);evaluatedInputs.set(path.resolve(file),{bytes:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')});
  const exactInput=data.toString('utf8')+'\n'+suffix,transformed=transformSync(exactInput,{loader:'ts',format:'cjs'}).code;
  if(process.argv.includes('--boot-performance-resident-only')){const directory=path.join(process.argv[2],'float-evaluated-inputs');fs.mkdirSync(directory,{recursive:true});const stem=path.join(directory,String(fs.readdirSync(directory).length/3).padStart(4,'0'));fs.writeFileSync(stem+'.input.ts',exactInput,{flag:'wx'});fs.writeFileSync(stem+'.output.cjs',transformed,{flag:'wx'});fs.writeFileSync(stem+'.mapping.json',JSON.stringify({file:path.resolve(file),suffix,loader:'ts',format:'cjs'}),{flag:'wx'});}
  vm.runInNewContext(transformed,
 {module,exports:module.exports,require:key=>{if(key in imports)return imports[key];throw Error('Unexpected dependency '+key)},console,structuredClone,Date:Clock,performance:{now:()=>now},
 setInterval:callback=>{intervalCallback=callback;return 1},clearInterval(){intervalCallback=null},setTimeout:()=>1,clearTimeout(){},window:{setTimeout(cb){const id=++nextWindowTimer;windowTimers.set(id,cb);return id;},clearTimeout(id){windowTimers.delete(id);}}});
 return module.exports;
}
const controlsIndex=process.argv.indexOf('--controls-source'),controlsSource=controlsIndex<0?'src/bridge/performanceControls.ts':process.argv[controlsIndex+1];
assert(controlsIndex<0||typeof controlsSource==='string'&&path.isAbsolute(controlsSource),'Explicit absolute controls candidate');
const controls=evaluate(controlsSource);
const frameTime=evaluate('src/bridge/monitorFrameTime.ts');
const fpsHardware=evaluate('src/bridge/monitorFpsHardware.ts',{'./monitorFrameTime':frameTime});
const snapshotSignals=fs.existsSync('src/bridge/monitorSnapshotSignals.ts')
 ? evaluate('src/bridge/monitorSnapshotSignals.ts',{'./monitorFrameTime':frameTime,'./monitorCoreTiles':evaluate('src/bridge/monitorCoreTiles.ts')}) : null;
const capability={ready:true,selected:true,minPL1:2,maxPL1:150};
let deferredCapability=null,deferredPowerParams=null,daemonStarts=0;
const yeman={PW:{YEMAN:'fixture'},readTdp:async()=>{if(savedTdp==='throw')throw Error('settings unavailable');return savedTdp},detectPowerMode:async()=>side,detectPowerModeReliable:async()=>{sideProbes++;return side},
 getActiveScheme:async()=> 'fixture',setActiveSchemeForPowerScope:async(_scheme,_scope,publication,_refresh,id)=>{activationPublications.push(publication);lastPolicyId=id},detectVendor:async()=>{if(deferVendorOnce){deferVendorOnce=false;return new Promise(resolve=>{releaseVendor=resolve})}return 'amd'},getTdpHardwareMinimum:()=>2,getTdpHardwareMaximum:()=>150,
 getTdpExecutionCapability:async()=>deferredCapability ? deferredCapability() : capability,resolveTdpTarget:w=>({intentW:w,effectiveW:Math.max(2,Math.min(150,w))}),clampTdp:w=>w,
 readPowerParams:async()=>deferredPowerParams ? deferredPowerParams() : ({}),readRtssLimit:async current=>rtssRead ? rtssRead(current) : 60,setRtssLimit:async(target,current,_retired,scope,_reuse,publication)=>{
  assert.equal(current(),true);rtssWrites.push({target,scope:[...(scope??[])],publication});await rtssHeldWrite?.();return current();
 },ensureTdpDaemon:async()=>{daemonStarts++},
 applyFloatPowerParams:async(value,admission)=>{if(admission?.trace)admission.trace.cpuPolicyBatchId=345;parameterWrites.push(structuredClone(value));if(holdCpu)await holdCpu(admission);return !cpuFailure},
 setTdp:async(s,w,opts)=>{if(holdTdpDispatch)await new Promise(resolve=>{releaseTdpDispatch=resolve});if(opts.isCurrent&&!opts.isCurrent())return false;tdpWrites.push({side:s,requested:w,at:now});if(holdTdp)await new Promise((resolve,reject)=>{releaseTdp=resolve;rejectTdp=reject});if(tdpFailure==='throw'||tdpFailure==='rollback-throw'&&tdpWrites.length>1)throw Error('transport rejected');if(tdpFailure===true||tdpFailure==='rollback-false'&&tdpWrites.length>1)return false;if(tdpFailure==='no-receipt')return true;opts.onAccepted?.(Math.min(w,acceptedCeiling)-acceptedDelta);return true}};
let settingsGeneration=1;
const gameSource={read:()=>game},repository={getSettingsGeneration:()=>settingsGeneration,assertSettingsGeneration(){},readSettingsSection:async()=>({}),saveSettingsSection:async()=>{}};
const sourceIndex=process.argv.indexOf('--autofloat-source'),runtimeSource=sourceIndex<0?'src/bridge/autofloat.ts':process.argv[sourceIndex+1];assert(sourceIndex<0||typeof runtimeSource==='string'&&path.isAbsolute(runtimeSource),'Explicit absolute float candidate');
const controlPower=evaluate('src/bridge/powerLifecycleState.ts',{'./ipc':{invoke:async()=>null,on:()=>()=>{}}});
let floatPower={phase:'ready',known:true,hardwareWritesAllowed:true,generation:1,suspendSerial:1,observedNotificationSequence:1,publicationRevision:1};
let holdCpu=null,activationPublications=[];
let rtssRead=null,rtssHeldWrite=null,rtssWrites=[];
const controlFeedModule=evaluate('src/bridge/monitorControlFeed.ts',{'./monitorSnapshotSignals':snapshotSignals,'./powerLifecycleState':controlPower});
// Optional original-case boundary extension: real Native-shaped envelope and
// real monitorData payload/lifecycle admission, not the identity decoder below.

let nativeHub=null,nativeSeq=0,decodedPackets=0,decoderScope=null;
if(realMonitorDecoder){
 const selectionIndex=process.argv.indexOf('--filter');
 assert(selectionIndex>=0&&process.argv[selectionIndex+1]==='后台原生推送','real decoder scope selects the original background cases explicitly; default91 is not full decoder coverage');
 const outIndex=process.argv.indexOf('--real-monitor-decoder-out'),out=process.argv[outIndex+1];
 assert(outIndex>=0&&out&&path.isAbsolute(out),'real decoder requires fresh absolute --real-monitor-decoder-out');
 fs.mkdirSync(out,{recursive:false});
 const mocks={
  './ipc':'export const invoke=async()=>null;export const on=()=>()=>{};',
  './api':'export const fs={readTextFile:async()=>{throw Error("No external file IO in decoder scope")}};',
 };
 const bundled=await require('esbuild').build({stdin:{contents:'export {createMonitorDataHub} from "./src/bridge/monitorData.ts";',loader:'ts',resolveDir:process.cwd()},bundle:true,write:false,metafile:true,platform:'node',format:'cjs',plugins:[{name:'real-monitor-data-inert-io',setup(build){
  build.onResolve({filter:/.*/},args=>mocks[args.path]?{path:args.path,namespace:'inert-decoder'}:undefined);
  build.onLoad({filter:/.*/,namespace:'inert-decoder'},args=>({contents:mocks[args.path],loader:'ts'}));
  build.onLoad({filter:/\.ts$/},args=>{const data=fs.readFileSync(args.path);evaluatedInputs.set(path.resolve(args.path),{bytes:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')});return{contents:data.toString('utf8'),loader:'ts',resolveDir:path.dirname(args.path)}});
 }}]});
 const code=bundled.outputFiles[0].text,module={exports:{}};
 fs.writeFileSync(path.join(out,'actual-monitor-data.cjs'),code,{flag:'wx'});
 fs.writeFileSync(path.join(out,'metafile.json'),JSON.stringify(bundled.metafile,null,2),{flag:'wx'});
 vm.runInNewContext(code,{module,exports:module.exports,console,structuredClone,AbortController,Date:Clock,performance:{now:()=>now},setTimeout:()=>1,clearTimeout(){},window:{setTimeout:()=>1,clearTimeout(){}}});
 const noIO=()=>{throw Error('Native publication decode must not invoke IO or timers')};
 nativeHub=module.exports.createMonitorDataHub({now:()=>now,invoke:noIO,readTextFile:noIO,setTimer:noIO,clearTimer:noIO});
 decoderScope={actualMonitorData:true,rawEnvelopeSchema:1,ioBoundaryMocks:Object.keys(mocks),compiledSha256:crypto.createHash('sha256').update(code).digest('hex'),metafile:bundled.metafile};
}
function admitNativePacket(view){
 if(!nativeHub||view===null)return view;
 ++decodedPackets;
 const decoded=nativeHub.admitDisplayPublication({schema:1,available:true,session:1,relayEpoch:0,generation:1,seq:++nativeSeq,collectedAt:view.collectedAt,heartbeatAt:view.heartbeatAt,hwinfoOkAt:view.hwinfoOkAt,topActive:view.topActive,fpsActive:view.fpsActive,hwDown:view.hwDown,top:view.top?JSON.stringify(view.top):null,fps:view.fps?JSON.stringify(view.fps):null},false);
 if(decoded===undefined)decoderScope.rejectedPackets=(decoderScope.rejectedPackets??0)+1;
 return decoded;
}
const controlPackets=new Set();let controlNonce=null,controlNonceCounter=0;
const feedPower={phase:'ready',hardwareWritesAllowed:true,generation:1,suspendSerial:1,observedNotificationSequence:1};
const controlChannel=controlFeedModule.createMonitorControlFeed({
 current:()=>feedPower,watchPower:listener=>{listener(feedPower);return()=>{}},watchPacket:listener=>{controlPackets.add(listener);return()=>controlPackets.delete(listener)},
 invoke:async(command,args)=>{if(command==='monitor.controlFeed.set'){if(args.enabled)controlNonce=args.nonce;else if(args.nonce===controlNonce)controlNonce=null;}return true},
 decode:admitNativePacket,now:()=>now,monotonicNow:()=>now,nonce:()=>String(++controlNonceCounter),
});
const monitorControlListeners=new Set();let lastDemand;let monitorReads=0,monitorDemandOwners=0;
const ordinaryMonitorSample=()=>({topActive:true,fpsActive:true,collectedAt:now,heartbeatAt:now,hwinfoOkAt:now,hwDown:false,top:{tdpW:packagePower,cpuPowerValid:powerValid,hwDown:monitorDown,displayedFramerate:{source:'hwinfo-displayed',fps,fps1:low,pid:packetPid,processCreated:fixtureBirth,game:'fixture.exe',observedAt:frameAt??now,validUntil:(frameAt??now)+5000,pollPeriodMs:1000},cpuUsageValid:cpuValid,cpuUsageTs:now,ts:hardwareAt??now,cpuUsage:cpuBusy,freqMhz:5000,cpuClockValid:true,gpuSelectionPresent:gpu!==null,gpuName:'Selected iGPU',gpuUsagePct:gpu},
 fps:{ts:frameAt??now,fps,fps1:low,gpu:95,game:'fixture.exe',pid:packetPid,processCreated:fixtureBirth,fpsSource:'hwinfo-presented',fpsObservedAt:frameAt??now,fpsValidUntil:now+5000,fpsPollPeriodMs:1000,fps1Source:'hwinfo-presented-1percent-low',fps1ObservedAt:frameAt??now,fps1ValidUntil:now+5000,fps1PollPeriodMs:1000,hardwareObservedAt:hardwareAt??now,hardwareValidUntil:now+5000,hardwarePollPeriodMs:1000}});
const monitorSample=()=>monitorRead?monitorRead():ordinaryMonitorSample();
async function publishMonitor(ms=1000,drain=true){now+=ms;const view=structuredClone(monitorSample());if(view?.top)view.top.ts=now;for(const listener of [...controlPackets])listener({nonce:controlNonce,observedAt:view?.fps?.hardwareObservedAt??view?.top?.ts,snapshot:structuredClone(view)});if(drain)await runtime.__test.drain();}
const floatCpuReceipts=[];
const runtime=evaluate(runtimeSource,{
 './tdpStaticDiagnostics':{observePerformanceReceipt:(event,detail)=>floatCpuReceipts.push({event,detail})},
 './gamePolicyTarget':{getPolicyGame:()=>gameSource.read()},'./performanceControls':controls,'./monitorFpsHardware':fpsHardware,'./monitorFrameTime':frameTime,'./monitorSnapshotSignals':snapshotSignals,'./monitorControlFramerate':evaluate('src/bridge/monitorControlFramerate.ts'),
 './api':{fs:{writeTextFile:async(file)=>{fileWrites.push(file)},remove:async(file)=>{fileRemoves.push(file)}}},'./ipc':{invoke:async()=>true},'./yeman':yeman,
 './settingsRepository':repository,
 './powerLifecycleState':{...controlPower,getSharedPowerLifecycle:()=>floatPower},
 './monitorData':{acquireMonitorDemand:(_key,demand)=>{lastDemand=demand;monitorDemandOwners++;return()=>{monitorDemandOwners--}},monitorDemandConfirmed:()=>({fps:true}),monitorSnapshotEpoch:()=>1,setMonitorDataPowerControlDir(){},
 readMonitorSnapshot:async()=>{monitorReads++;return monitorSample()},subscribeMonitorControlSnapshot:listener=>{monitorControlListeners.add(listener);const stop=controlChannel.subscribe(listener);return()=>{monitorControlListeners.delete(listener);stop()}}},
},'export const __test={tick,drain:async()=>{if(tickWork)await tickWork},applyCtl,applyTdpLimit,rtssSettled:()=>rtssSyncQueue,corruptBank:value=>{if(continuousOwner)continuousOwner.bank.tdp=value},settled:async()=>{await peripheralInit},bank:()=>continuousOwner?.bank,state:()=>continuousOwner?.state,vendor:()=>tdpVendor,force:state=>{if(continuousOwner){Object.assign(continuousOwner.state,state);if(state.watts!==undefined)tdpLimit=state.watts}}};');
const cases=[],notRun=[];let failed=false;
let lastPolicyId;
const filterIndex=process.argv.indexOf('--filter'),filter=filterIndex<0?null:process.argv[filterIndex+1];assert(filterIndex<0||filter,'--filter requires a case-name substring');
async function check(name,run){if(failed||filter&&!name.includes(filter)){notRun.push(name);return;}try{await run();cases.push({name,pass:true})}catch(error){failed=true;cases.push({name,pass:false,error:error.stack})}}
const step=async()=>{now+=1000;await runtime.__test.tick()};
function resetState(saved=120){fileWrites=[];fileRemoves=[];parameterWrites=[];tdpWrites=[];side='ac';packagePower=0;powerValid=true;hardwareAt=null;monitorDown=false;ownerValid=true;game={pid:101,processCreated:fixtureBirth,name:'fixture.exe'};fps=60;low=60;cpuBusy=20;cpuValid=true;gpu=null;frameAt=null;packetPid=101;cpuFailure=false;tdpFailure=false;holdTdp=false;releaseTdp=null;rejectTdp=null;acceptedCeiling=35;savedTdp=saved;acceptedDelta=0;holdTdpDispatch=false;releaseTdpDispatch=null;now+=20000;}
async function start(bias=50,watts=35,saving='aggressive',initial=true,saved=120,onTdpAccepted,noGame=false,protect=false,target=60){
 await runtime.disableFloat();resetState(saved);
 if(noGame)game=null;
 const bank=controls.defaultContinuousBank('ac');bank.tdp=watts;bank.auto.bias=bias;bank.auto.saving=saving;
 bank.auto.floatProtection=protect;
 await runtime.enableContinuousFloat(bank,'ac',target,Object.assign(async()=>side==='ac'&&ownerValid,{isCurrent:()=>side==='ac'&&ownerValid}),async()=>{}, initial?{requested:120,accepted:watts}:undefined,onTdpAccepted);await runtime.__test.settled();initialParameterWrites=structuredClone(parameterWrites);parameterWrites=[];tdpWrites=[];return bank;
}
// The original memory ports may be shared with the actual performance service.
// Importing this module only supplies this fixture; direct execution runs tests.
export const floatFixture={runtime,step,advance:ms=>{assert(Number.isFinite(ms)&&ms>=0);now+=ms;},reset:async()=>{await runtime.disableFloat();resetState();monitorRead=null;},bind:ports=>{Object.assign(yeman,ports.yeman??{});Object.assign(repository,ports.repository??{});if(ports.game)gameSource.read=ports.game;if(ports.monitor)monitorRead=ports.monitor;},writes:()=>({tdp:structuredClone(tdpWrites),cpu:structuredClone(parameterWrites)}),now:()=>now};
if(process.argv[1]&&path.resolve(fileURLToPath(import.meta.url))===path.resolve(process.argv[1])){
// Start below the ceiling: an unwanted low-FPS recovery would write 30 W.
for(const [ls,rate,expected] of [[true,40,24],[true,59,24],[false,40,30],[true,80,20]])await check('后台原生推送: game max LS='+ls+' fps='+rate,async()=>{
 await start(40,30,'aggressive');
 runtime.__test.force({watts:24,stable:0,trial:null,recoverUntil:0});
 monitorRead=()=>{
  const view=ordinaryMonitorSample();
  Object.assign(view.top.displayedFramerate,{source:'hwinfo-game-max',fps:rate,fps1:rate-2,losslessActive:ls});
  Object.assign(view.fps,{fps:200,fps1:190,fpsSource:'hwinfo-lossless-presented'});
  return view;
 };
 try{
  await publishMonitor();await publishMonitor();
  assert.equal(runtime.__test.state().watts,expected);
  if(expected===24){assert.equal(tdpWrites.length,0);assert.equal(parameterWrites.length,0)}
 }finally{monitorRead=null}
});
// LS owns the HUD only. Drive the real push path with an independent game receipt.
for(const original of [60,61,115,40,null])await check('后台原生推送: LS原帧 '+original+' / HUD 200',async()=>{
 await start(40,30,'aggressive');
 let count=60;
 monitorRead=()=>{
  const view=ordinaryMonitorSample();
  view.fps.fps=200;view.fps.fps1=190;view.fps.fpsSource='hwinfo-lossless-presented';
  view.top.displayedFramerate=original===null?null:{...view.top.displayedFramerate,source:'rtss-game-frames',
   fps:original,fps1:original-2,frameCount:count,validUntil:now+2500};
  return view;
 };
 try{
  for(let n=0;n<9;n++)await publishMonitor();
  if(original>=60){
   assert.deepEqual(tdpWrites.map(w=>w.requested),[26,22,18]);
   assert.deepEqual(parameterWrites.map(w=>w.acFreq),[3200,3000,2800]);
   count=0;
   for(let n=0;n<8;n++)await publishMonitor();
   assert.equal(tdpWrites.at(-1).requested,30);
   assert.equal(parameterWrites.length,3);
  }else{
   assert(tdpWrites.every(w=>w.requested===30));assert.equal(parameterWrites.length,0);
  }
 }finally{monitorRead=null}
});
await check('后台原生推送: LS原帧过期或超前绝不借用插帧数据',async()=>{
 await start(40,30,'aggressive');
 let age=2500;
 monitorRead=()=>{
  const view=ordinaryMonitorSample();
  view.fps.fps=200;view.fps.fpsSource='hwinfo-lossless-presented';
  view.top.displayedFramerate={...view.top.displayedFramerate,source:'rtss-game-frames',fps:61,fps1:58,
    frameCount:61,observedAt:now-age,validUntil:now-age+2500};
  return view;
 };
 try{
  for(const offset of [2500,-1]){age=offset;for(let n=0;n<4;n++)await publishMonitor()}
  assert(tdpWrites.every(w=>w.requested===30));assert.equal(parameterWrites.length,0);
 }finally{monitorRead=null}
});
await check('后台原生推送: LS原帧切换时撤回在途联合试降，重新稳定后才试降',async()=>{
 await start(40,30,'aggressive');
 await publishMonitor();await publishMonitor();
 assert.equal(runtime.__test.state().trial.axis,'both');
 monitorRead=()=>{
  const view=ordinaryMonitorSample();
  view.top.displayedFramerate={...view.top.displayedFramerate,source:'rtss-game-frames',
    fps:61,fps1:59,frameCount:61,validUntil:now+2500};
  return view;
 };
 try{
  await publishMonitor();
  assert.equal(runtime.__test.state().trial,null);
  assert.deepEqual(tdpWrites.map(w=>w.requested),[26,30]);
  assert.deepEqual(parameterWrites.map(w=>w.acFreq),[3200,3300]);
  for(let n=0;n<7;n++)await publishMonitor();
  assert.ok(tdpWrites.at(-1).requested<30 && parameterWrites.at(-1).acFreq<3300);
  monitorRead=null;await publishMonitor();
  assert.equal(runtime.__test.state().watts,30);
  assert.equal(runtime.__test.state().frequencyMHz,3300);
 }finally{monitorRead=null}
});
await check('后台原生推送: 隐藏timer不执行仍把持续44W纠正到界面30W且不另读取',async()=>{
 await start(50,30,'medium');fps=40;packagePower=44;monitorReads=0;
 for(let n=0;n<10;n++){hardwareAt=n%3===0?now+1000:hardwareAt;await publishMonitor();}
 assert.deepEqual(tdpWrites.map(w=>w.requested),[30]);assert.equal(monitorReads,0);assert.equal(parameterWrites.length,0);
 assert.equal(monitorControlListeners.size,1);
});
await check('后台原生推送: 正常功耗重复包和传感器断档不能伪造持续超限',async()=>{
 await start(50,30,'medium');fps=40;monitorReads=0;packagePower=30;
 for(let n=0;n<180;n++)await publishMonitor();assert.equal(tdpWrites.length,0);
 packagePower=44;hardwareAt=now+1000;await publishMonitor();for(let n=0;n<8;n++)await publishMonitor();assert.equal(tdpWrites.length,0);
 hardwareAt=null;await publishMonitor(60000);assert.equal(tdpWrites.length,0,'sparse endpoints are not continuous proof');
 packagePower=30;await publishMonitor();assert.equal(monitorReads,0);
});
await check('后台原生推送: 手动改15和关闭撤销旧订阅，GPU缺失不妨碍保底',async()=>{
 await start(50,30,'medium');fps=40;packagePower=44;
 for(let n=0;n<3;n++)await publishMonitor();
 const edit=await runtime.pauseContinuousFloatForTdpEdit(15);assert(edit);edit.accept(15,15);edit.release();
 for(let n=0;n<8;n++)await publishMonitor();assert.deepEqual(tdpWrites.map(w=>w.requested),[15]);
 await runtime.disableFloat();assert.equal(monitorControlListeners.size,0);
 for(let n=0;n<40;n++)await publishMonitor();assert.deepEqual(tdpWrites.map(w=>w.requested),[15]);
});
await check('后台原生推送: 健康推送抑制定时读取，推送中止后兼容timer才回退',async()=>{
 await start(50,30,'medium');fps=40;packagePower=30;monitorReads=0;await publishMonitor();
 assert.equal(typeof intervalCallback,'function');intervalCallback();await runtime.__test.drain();assert.equal(monitorReads,0);
 now+=2000;intervalCallback();await runtime.__test.drain();assert.equal(monitorReads,1);assert.equal(tdpWrites.length,0);
 now-=30000;intervalCallback();await runtime.__test.drain();assert.equal(monitorReads,2,'wall-clock rollback must not park the fallback');
});
await check('后台原生推送: 写入悬挂时只合并最新样本，关闭丢弃排队样本不衍生旧写',async()=>{
 await start(50,30,'medium');fps=40;packagePower=44;monitorReads=0;holdTdp=true;
 for(let n=0;n<6;n++)await publishMonitor();await publishMonitor(1000,false);
 for(let n=0;n<100&&!releaseTdp;n++)await Promise.resolve();assert.equal(typeof releaseTdp,'function');
 for(let n=0;n<100;n++)await publishMonitor(1000,false);assert.equal(tdpWrites.length,1);
 const stopped=runtime.disableFloat();assert.equal(monitorControlListeners.size,0);holdTdp=false;releaseTdp();await stopped;
 assert.equal(tdpWrites.length,1);assert.equal(parameterWrites.length,0);assert.equal(monitorReads,0);assert.equal(runtime.getFloatInfo().enabled,false);
});
await check('后台原生推送: 电源变化在端口实际派发前撤旧，排队新包不能复活旧owner',async()=>{
 await start(50,30,'medium');fps=40;packagePower=44;holdTdpDispatch=true;
 for(let n=0;n<6;n++)await publishMonitor();await publishMonitor(1000,false);
 for(let n=0;n<100&&!releaseTdpDispatch;n++)await Promise.resolve();assert.equal(typeof releaseTdpDispatch,'function');
 await publishMonitor(1000,false);runtime.invalidateFloatPowerSource('dc');releaseTdpDispatch();await runtime.__test.drain();
 assert.equal(tdpWrites.length,0);assert.equal(parameterWrites.length,0);await runtime.disableFloat();assert.equal(monitorControlListeners.size,0);
});
await check('后台原生推送: 缺CPU帧率和GPU只维护当前界面TDP，不产生零瓦或CPU写入',async()=>{
 await start(50,30,'medium');cpuValid=false;fps=0;low=0;gpu=null;packagePower=NaN;powerValid=false;
 for(let n=0;n<8;n++)await publishMonitor();assert.deepEqual(tdpWrites.map(w=>w.requested),[30]);assert.equal(parameterWrites.length,0);
 const edit=await runtime.pauseContinuousFloatForTdpEdit(15);assert(edit);edit.accept(15,15);edit.release();tdpWrites=[];
 for(let n=0;n<130;n++)await publishMonitor();assert(tdpWrites.length>0);assert(tdpWrites.every(w=>w.requested===15));assert.equal(parameterWrites.length,0);
});
await check('无效数据慢校对: 持续缺CPU六秒恢复界面35而非旧试降30，六十秒只查缓存一百二十秒重申',async()=>{
 await start(0,35);await step();await step();assert.equal(runtime.__test.state().watts,30);
 tdpWrites=[];parameterWrites=[];cpuValid=false;sideProbes=0;
 for(let n=0;n<6;n++)await step();assert.equal(tdpWrites.length,0);
 await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[35]);assert.equal(parameterWrites.length,0);
 const first=tdpWrites[0].at;
 while(now<first+119000)await step();assert.equal(tdpWrites.length,1);assert.equal(sideProbes,0);
 await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[35,35]);assert(tdpWrites[1].at-first>=120000);
});
await check('无效数据慢校对: 有效数据不进入维护，恢复后取消旧重申且GPU缺失不触发',async()=>{
 await start(0,35,'medium');fps=40;gpu=null;for(let n=0;n<300;n++)await step();assert.equal(tdpWrites.length,0);
 cpuValid=false;for(let n=0;n<8;n++)await step();assert.equal(tdpWrites.length,1);
 cpuValid=true;for(let n=0;n<180;n++)await step();assert.equal(tdpWrites.length,1,'valid data left an invalid-data maintenance loop alive');
});
await check('无效数据慢校对: 短缺失不写，旧帧与无Low同样进入保底但不碰CPU',async()=>{
 for(const channel of ['fps','low','cpu','old']){
  await start(0,35,'medium');if(channel==='fps')fps=0;if(channel==='low')low=0;if(channel==='cpu')cpuValid=false;if(channel==='old')frameAt=now-6000;
  for(let n=0;n<5;n++)await step();assert.equal(tdpWrites.length,0,channel);
  for(let n=0;n<3;n++)await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[35],channel);assert.equal(parameterWrites.length,0);
 }
});
await check('无效数据慢校对: 失败三十六十一百二十秒退避，关闭和旧电源owner不能迟到补写',async()=>{
 await start(0,35,'medium');cpuValid=false;tdpFailure=true;for(let n=0;n<8;n++)await step();assert.equal(tdpWrites.length,1);
 let last=tdpWrites.at(-1).at;while(now<last+29000)await step();assert.equal(tdpWrites.length,1);await step();assert.equal(tdpWrites.length,2);
 last=tdpWrites.at(-1).at;while(now<last+59000)await step();assert.equal(tdpWrites.length,2);await step();assert.equal(tdpWrites.length,3);
 last=tdpWrites.at(-1).at;while(now<last+119000)await step();assert.equal(tdpWrites.length,3);tdpFailure=false;await step();assert.equal(tdpWrites.length,4);
 runtime.invalidateFloatPowerSource('dc');for(let n=0;n<180;n++)await step();assert.equal(tdpWrites.length,4);assert.equal(parameterWrites.length,0);
 await runtime.disableFloat();for(let n=0;n<180;n++)await step();assert.equal(tdpWrites.length,4);
});
await check('无效数据慢校对: 手动改15只维护15，外来监控不驱动旧试探，复用PID新出生拒绝旧补写',async()=>{
 await start(0,35,'medium');const edit=await runtime.pauseContinuousFloatForTdpEdit(15);assert(edit);edit.accept(15,15);edit.release();cpuValid=false;
 for(let n=0;n<130;n++)await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[15,15]);assert.equal(parameterWrites.length,0);
 await start(0,35,'medium');packetPid=202;for(let n=0;n<8;n++)await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[35]);assert.equal(parameterWrites.length,0);
 await start(0,35,'medium');cpuValid=false;for(let n=0;n<6;n++)await step();holdTdpDispatch=true;const pending=step();for(let n=0;n<100&&!releaseTdpDispatch;n++)await Promise.resolve();assert.equal(typeof releaseTdpDispatch,'function');
 game={...game,processCreated:'new-birth'};holdTdpDispatch=false;releaseTdpDispatch();await pending;assert.equal(tdpWrites.length,0);
});
await check('无效数据慢校对: 六十秒缓存检查不触发设置电源与能力重扫',async()=>{
 await start(0,35,'medium');cpuValid=false;for(let n=0;n<8;n++)await step();assert.equal(tdpWrites.length,1);
 const original={capability:yeman.getTdpExecutionCapability,read:yeman.readTdp,source:yeman.detectPowerModeReliable,settings:repository.readSettingsSection};
 let unexpected=0;const denied=async()=>{unexpected++;throw Error('unexpected full probe')};yeman.getTdpExecutionCapability=yeman.readTdp=yeman.detectPowerModeReliable=repository.readSettingsSection=denied;
 try{for(let n=0;n<100;n++)await step();assert.equal(unexpected,0);assert.equal(tdpWrites.length,1)}finally{yeman.getTdpExecutionCapability=original.capability;yeman.readTdp=original.read;yeman.detectPowerModeReliable=original.source;repository.readSettingsSection=original.settings}
});
await check('激进同步降低CPU和TDP：60帧快速联合试降，缺GPU同样执行',async()=>{
 for(const bias of [50,0,100])for(const load of [22,null,99])for(const poll of [1000,3000]){
  await start(bias,30,'aggressive');gpu=load;sideProbes=0;const began=now;
  const policy=controls.automaticCpuControls(runtime.__test.bank());
  const cpuEligible=policy.maxMHz===0||policy.maxMHz>policy.minMHz||policy.aggressiveness>30;
  for(let n=0;n<6;n++){
   const cpuCount=parameterWrites.length,tdpCount=tdpWrites.length;
   frameAt=began+Math.floor((now+1000-began)/poll)*poll;await step();
   if(tdpWrites.length>tdpCount)assert.equal(parameterWrites.length-cpuCount,cpuEligible?1:0,'both eligible axes change in the same tick');
  }frameAt=null;
  assert.equal(tdpWrites[0]?.requested,26,`bias=${bias},gpu=${load}: first aggressive trial must lower30W to26W`);
  assert(tdpWrites[0].at-began<=6000,'aggressive TDP must not wait for CPU probes to exhaust');
  const axes=[];let prior=runtime.__test.state();
  for(let n=0;n<55;n++){
   const writes=parameterWrites.length+tdpWrites.length;await step();
   assert(parameterWrites.length+tdpWrites.length-writes<=2,'at most one write per axis in a successful joint tick');
   const next=runtime.__test.state();if(next.trial&&next.trial.at!==prior.trial?.at)axes.push(next.trial.axis);prior=next;
  }
  assert(tdpWrites.length>=2,'CPU work cannot starve subsequent TDP trials');
  if(cpuEligible)assert(parameterWrites.length>0,`bias=${bias},gpu=${load}: eligible CPU must also decrease`);
  assert(tdpWrites.every(w=>w.requested>=15&&w.requested<=30));assert.equal(sideProbes,0);
 }
});
await check('激进联合试降掉帧撤回两轴，恢复后缩步减速，不重复快速冲击',async()=>{
 await start(50,30,'aggressive');for(let n=0;n<2;n++)await step();
 assert.equal(runtime.__test.state().watts,26);assert.equal(runtime.__test.state().frequencyMHz,2800);assert.equal(runtime.__test.state().trial.axis,'both');
 fps=40;low=30;await step();assert.equal(runtime.__test.state().watts,30);assert.equal(runtime.__test.state().frequencyMHz,2900);assert.equal(runtime.__test.state().trial,null);assert.equal(runtime.__test.state().savingBackoff,true);
 const count=tdpWrites.length+parameterWrites.length;for(let n=0;n<7;n++)await step();assert.equal(tdpWrites.length+parameterWrites.length,count);
 fps=60;low=60;await step();await step();assert.equal(runtime.__test.state().watts,28);assert.equal(runtime.__test.state().frequencyMHz,2800);
 for(let n=0;n<4;n++)await step();assert.equal(runtime.__test.state().trial.axis,'both');await step();assert.equal(runtime.__test.state().trial,null);
});
await check('激进联合写入任一失败不记联合成功，CPU失败撤回已降TDP并减速',async()=>{
 await start(50,30,'aggressive');tdpFailure=true;await step();await step();assert.equal(parameterWrites.length,0);assert.equal(runtime.__test.state().watts,30);
 await start(50,30,'aggressive');cpuFailure=true;await step();await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[26,30]);
 assert.equal(runtime.__test.state().watts,30);assert.equal(runtime.__test.state().frequencyMHz,2900);assert.equal(runtime.__test.state().trial,null);assert.equal(runtime.__test.state().savingBackoff,true);
 const count=tdpWrites.length+parameterWrites.length;cpuFailure=false;for(let n=0;n<3;n++)await step();assert.equal(tdpWrites.length+parameterWrites.length,count);
 for(let n=0;n<2;n++)await step();assert.equal(runtime.__test.state().watts,28);assert.equal(runtime.__test.state().frequencyMHz,2800);
 for(const failure of ['rollback-false','rollback-throw']){
  await start(50,30,'aggressive');cpuFailure=true;tdpFailure=failure;await step();await step();
  assert.equal(runtime.getFloatInfo().tdpApplied,0,'failed rollback must stay unconfirmed');assert.equal(runtime.__test.state().trial,null);
  cpuFailure=false;tdpFailure=false;await step();await step();assert.equal(tdpWrites.length,2);await step();
  assert.equal(runtime.getFloatInfo().tdpApplied,30);assert.equal(runtime.__test.state().savingBackoff,true);assert(tdpWrites.every(w=>w.requested>=15&&w.requested<=30));
 }
});
function retireFloatPublication(){
 floatPower={...floatPower,notificationPending:true,publicationRevision:floatPower.publicationRevision+1};
 floatPower={...floatPower,notificationPending:false,publicationRevision:floatPower.publicationRevision+1};
}
await check('Float RTSS: late initialization read cannot write, fresh target carries new version',async()=>{
 await runtime.disableFloat();resetState();runtime.setFloatRtssLinked(true);rtssWrites=[];
 let release,readCurrent;rtssRead=current=>new Promise(resolve=>{readCurrent=current;release=resolve;});
 const bank=controls.defaultContinuousBank('ac');bank.tdp=30;
 await runtime.enableContinuousFloat(bank,'ac',60,async()=>true,async()=>{}, {requested:30,accepted:30});
 try {
  for(let n=0;n<100&&!release;n++)await Promise.resolve();assert.equal(typeof release,'function');
  assert.equal(readCurrent?.(),true,'initialization must pass its live request to the profile reader');
  retireFloatPublication();assert.equal(readCurrent(),false);release(60);await runtime.__test.settled();runWindowTimers();await runtime.__test.rtssSettled();assert.deepEqual(rtssWrites,[]);
 } finally {rtssRead=null;release?.(60);}
 await runtime.applyFloatSettings(65,'none','medium');runWindowTimers();await runtime.__test.rtssSettled();
 assert.deepEqual(rtssWrites,[{target:65,scope:[1,1,1],publication:floatPower.publicationRevision}]);
});
await check('Float RTSS: startup skips an unknown or failed read and accepts an explicit unlock',async()=>{
 for(const original of [-1,0,'read-failure']){
  await runtime.disableFloat();resetState();runtime.setFloatRtssLinked(true);rtssWrites=[];
  const ensureTdpDaemon=yeman.ensureTdpDaemon;
  let initializerContinued=false;
  yeman.ensureTdpDaemon=async()=>{initializerContinued=true;await ensureTdpDaemon()};
  rtssRead=()=>{
   if(original==='read-failure')throw Error('RTSS Global attributes unavailable');
   return original;
  };
  try {
   const bank=controls.defaultContinuousBank('ac');bank.tdp=30;
   await runtime.enableContinuousFloat(bank,'ac',60,async()=>true,async()=>{}, {requested:30,accepted:30});
   await runtime.__test.settled();runWindowTimers();await runtime.__test.rtssSettled();
   assert.deepEqual(rtssWrites.map(row=>row.target),original===0?[60]:[]);
   assert.equal(initializerContinued,true);
   assert.equal(runtime.getFloatInfo().enabled,true);
  } finally {rtssRead=null;yeman.ensureTdpDaemon=ensureTdpDaemon;}
 }
});
await check('Float RTSS: debounce and detach retirement do not replay after Ready or relink',async()=>{
 await start();rtssWrites=[];
 await runtime.applyFloatSettings(65,'none','medium');retireFloatPublication();runWindowTimers();await runtime.__test.rtssSettled();
 await runtime.applyFloatSettings(70,'none','medium');runtime.setFloatRtssLinked(false);runtime.setFloatRtssLinked(true);
 runWindowTimers();await runtime.__test.rtssSettled();assert.deepEqual(rtssWrites,[]);
 await runtime.applyFloatSettings(75,'none','medium');runWindowTimers();await runtime.__test.rtssSettled();
 assert.deepEqual(rtssWrites,[{target:75,scope:[1,1,1],publication:floatPower.publicationRevision}]);
});
await check('Float RTSS: settings reset retires a pending target without a power change',async()=>{
 await start();rtssWrites=[];
 try{
  await runtime.applyFloatSettings(65,'none','medium');
  settingsGeneration++;
  runWindowTimers();await runtime.__test.rtssSettled();
  assert.deepEqual(rtssWrites,[]);
  await runtime.applyFloatSettings(70,'none','medium');
  runWindowTimers();await runtime.__test.rtssSettled();
  assert.deepEqual(rtssWrites,[{target:70,scope:[1,1,1],publication:floatPower.publicationRevision}]);
 }finally{settingsGeneration=1;}
});
for (const successor of [70,65,null]) await check(`Float RTSS: failed config rollback with successor ${successor}`,async()=>{
 await runtime.disableFloat();resetState();runtime.setFloatRtssLinked(true);rtssWrites=[];
 const {saveSettingsSection,readSettingsSection}=repository;
 const failure=Error('injected float settings save failure'), submitted=[];
 let release;
 const readPending=new Promise(resolve=>{release=resolve;});
 let reading=false;
 repository.readSettingsSection=async()=>{reading=true;return readPending;};
 repository.saveSettingsSection=async(_section,value)=>{
  submitted.push(value.float.target);
  if(submitted.length===1)throw failure;
 };
 const pending=assert.rejects(runtime.applyFloatSettings(65,'none','medium'),error=>error===failure);
 try{
  for(let n=0;n<100&&!reading;n++)await Promise.resolve();assert.equal(reading,true);
  const next=successor===null?null:runtime.applyFloatSettings(successor,'none','medium');
  release({float:{target:55,profile:'none',tdpStrategy:'medium'}});
  await pending;await next;runWindowTimers();await runtime.__test.rtssSettled();
  assert.equal(runtime.getFloatInfo().target,successor??55);
  assert.deepEqual(submitted,successor===null?[65]:[65,successor]);
  assert.deepEqual(rtssWrites.map(row=>row.target),successor===null?[]:[successor]);
 }finally{release({});await pending;Object.assign(repository,{saveSettingsSection,readSettingsSection});await runtime.disableFloat();}
});
for (const [reason, retire] of [
 ['settings reset',async()=>{settingsGeneration++;}],
 ['explicit close',()=>runtime.disableFloat()],
]) await check(`Float RTSS: legacy startup retires across ${reason}`,async()=>{
 await runtime.disableFloat();resetState();runtime.setFloatRtssLinked(true);rtssWrites=[];
 const read=yeman.readTdp;
 let release;
 yeman.readTdp=()=>new Promise(resolve=>{release=resolve;});
 const pending=runtime.enableFloat(65,'none','medium');
 try{
  for(let n=0;n<100&&!release;n++)await Promise.resolve();assert.equal(typeof release,'function');
  await retire();release(30);await pending;await runtime.__test.settled();await runtime.__test.rtssSettled();
  assert.deepEqual(rtssWrites,[]);assert.deepEqual(parameterWrites,[]);assert.deepEqual(fileWrites,[]);
  assert.equal(runtime.getFloatInfo().enabled,false);
  yeman.readTdp=read;
  await runtime.enableFloat(70,'none','medium');await runtime.__test.settled();await runtime.__test.rtssSettled();
  assert.deepEqual(rtssWrites.map(row=>row.target),[70]);
 }finally{release?.(30);await pending;yeman.readTdp=read;await runtime.disableFloat();settingsGeneration=1;}
});
await check('Float RTSS: late legacy config save cannot reinitialize closed float',async()=>{
 await runtime.disableFloat();resetState();runtime.setFloatRtssLinked(true);rtssWrites=[];
 const save=repository.saveSettingsSection;
 const submitted=[];
 let release;
 repository.saveSettingsSection=async(section,value)=>{
  submitted.push([section,value.float.target]);
  if(submitted.length===1)await new Promise(resolve=>{release=resolve;});
 };
 const pending=runtime.enableFloat(65,'none','medium');
 try{
  for(let n=0;n<100&&!release;n++)await Promise.resolve();assert.equal(typeof release,'function');
  await runtime.disableFloat();release();await pending;await runtime.__test.settled();
  assert.equal(runtime.getFloatInfo().enabled,false);
  assert.equal(runtime.getFloatInfo().lastAction,'idle');assert.equal(runtime.getFloatSnapshot(),null);
  assert.equal(runtime.getFloatInfo().target,65);
  assert.deepEqual(parameterWrites,[]);assert.deepEqual(rtssWrites,[]);
  assert.deepEqual(submitted,[['tdp',65]]);
  await runtime.enableFloat(70,'none','medium');await runtime.__test.settled();
  assert.equal(runtime.getFloatInfo().enabled,true);
  assert.deepEqual(submitted,[['tdp',65],['tdp',70]]);
  assert.deepEqual(rtssWrites.map(row=>row.target),[70]);
 }finally{release?.();await pending;repository.saveSettingsSection=save;await runtime.disableFloat();}
});
await check('Float RTSS: continuous startup retires while admission is pending across a settings reset',async()=>{
 await runtime.disableFloat();resetState();runtime.setFloatRtssLinked(true);rtssWrites=[];
 const bank=controls.defaultContinuousBank('ac');bank.tdp=30;
 let release,admissions=0;
 const admit=()=>++admissions===1?new Promise(resolve=>{release=resolve;}):Promise.resolve(true);
 const pending=runtime.enableContinuousFloat(bank,'ac',65,admit,async()=>{}, {requested:30,accepted:30});
 try{
  for(let n=0;n<100&&!release;n++)await Promise.resolve();assert.equal(typeof release,'function');
  settingsGeneration++;release(true);await pending;await runtime.__test.settled();await runtime.__test.rtssSettled();
  assert.deepEqual(rtssWrites,[]);assert.deepEqual(parameterWrites,[]);assert.equal(admissions,1);
  await runtime.enableContinuousFloat(bank,'ac',70,async()=>true,async()=>{}, {requested:30,accepted:30});
  await runtime.__test.settled();await runtime.__test.rtssSettled();
  assert.deepEqual(rtssWrites.map(row=>row.target),[70]);
 }finally{release?.(true);await pending;await runtime.disableFloat();settingsGeneration=1;}
});
await check('Float RTSS: explicit stop retires continuous startup pending admission',async()=>{
 await runtime.disableFloat();resetState();runtime.setFloatRtssLinked(true);rtssWrites=[];
 const bank=controls.defaultContinuousBank('ac');bank.tdp=30;
 let release,admissions=0;
 const admit=()=>++admissions===1?new Promise(resolve=>{release=resolve;}):Promise.resolve(true);
 const pending=runtime.enableContinuousFloat(bank,'ac',65,admit,async()=>{}, {requested:30,accepted:30});
 try{
  for(let n=0;n<100&&!release;n++)await Promise.resolve();assert.equal(typeof release,'function');
  await runtime.disableFloat();release(true);await pending;await runtime.__test.settled();await runtime.__test.rtssSettled();
  assert.deepEqual(rtssWrites,[]);assert.deepEqual(parameterWrites,[]);assert.equal(runtime.getFloatInfo().enabled,false);
  await runtime.enableContinuousFloat(bank,'ac',70,async()=>true,async()=>{}, {requested:30,accepted:30});
  await runtime.__test.settled();await runtime.__test.rtssSettled();
  assert.deepEqual(rtssWrites.map(row=>row.target),[70]);assert.equal(runtime.getFloatInfo().enabled,true);
 }finally{release?.(true);await pending;await runtime.disableFloat();}
});
await check('Float RTSS: in-flight write settles, queued old unlock is discarded',async()=>{
 await start();rtssWrites=[];
 const original=floatPower.publicationRevision;let release;
 rtssHeldWrite=()=>new Promise(resolve=>{release=resolve;});
 try {
  await runtime.applyFloatSettings(65,'none','medium');runWindowTimers();
  for(let n=0;n<100&&!release;n++)await Promise.resolve();assert.equal(typeof release,'function');
  const inFlight=runtime.__test.rtssSettled(), unlock=runtime.disableFloat({unlockRtss:true});
  for(let n=0;n<100&&runtime.__test.rtssSettled()===inFlight;n++)await Promise.resolve();
  assert.notEqual(runtime.__test.rtssSettled(),inFlight,'unlock must enter the queue before publication retirement');
  retireFloatPublication();rtssHeldWrite=null;release();await unlock;
  await runtime.disableFloat({unlockRtss:true});
  assert.deepEqual(rtssWrites,[{target:65,scope:[1,1,1],publication:original},{target:0,scope:[1,1,1],publication:floatPower.publicationRevision}]);
 } finally {rtssHeldWrite=null;release?.();}
});
await check('Float RTSS: late unlock completion preserves restarted float state',async()=>{
 await start();runtime.setFloatRtssLinked(true);rtssWrites=[];
 let release;
 rtssHeldWrite=()=>new Promise(resolve=>{release=resolve;});
 const closing=runtime.disableFloat({unlockRtss:true});
 try {
  for(let n=0;n<100&&!release;n++)await Promise.resolve();assert.equal(typeof release,'function');
  assert.deepEqual(rtssWrites.map(row=>row.target),[0]);
  rtssHeldWrite=null;
  const bank=controls.defaultContinuousBank('ac');bank.tdp=30;
  await runtime.enableContinuousFloat(bank,'ac',70,async()=>true,async()=>{}, {requested:30,accepted:30});
  const snapshot=runtime.getFloatSnapshot();assert.ok(snapshot);
  assert.equal(runtime.getFloatInfo().lastAction,'wait');
  release();await closing;await runtime.__test.settled();await runtime.__test.rtssSettled();
  assert.equal(runtime.getFloatInfo().enabled,true);
  assert.equal(runtime.getFloatInfo().lastAction,'wait');
  assert.deepEqual(runtime.getFloatSnapshot(),snapshot);
  assert.deepEqual(rtssWrites.map(row=>row.target),[0,70]);
 } finally {rtssHeldWrite=null;release?.();await closing;await runtime.disableFloat();}
});
await check('Float RTSS: late startup write cannot reacquire monitor demand after close',async()=>{
 await runtime.disableFloat();resetState();runtime.setFloatRtssLinked(true);rtssWrites=[];
 const bank=controls.defaultContinuousBank('ac');bank.tdp=30;
 let release;
 rtssHeldWrite=()=>new Promise(resolve=>{release=resolve;});
 try {
  await runtime.enableContinuousFloat(bank,'ac',65,async()=>true,async()=>{}, {requested:30,accepted:30});
  for(let n=0;n<100&&!release;n++)await Promise.resolve();assert.equal(typeof release,'function');
  assert.deepEqual(rtssWrites.map(row=>row.target),[65]);
  await runtime.disableFloat();assert.equal(monitorDemandOwners,0);
  rtssHeldWrite=null;release();await runtime.__test.settled();
  assert.equal(runtime.getFloatInfo().enabled,false);assert.equal(monitorDemandOwners,0);
  await runtime.enableContinuousFloat(bank,'ac',70,async()=>true,async()=>{}, {requested:30,accepted:30});
  await runtime.__test.settled();assert.equal(monitorDemandOwners,1);
  assert.deepEqual(rtssWrites.map(row=>row.target),[65,70]);
  await runtime.disableFloat();assert.equal(monitorDemandOwners,0);
 } finally {rtssHeldWrite=null;release?.();await runtime.__test.settled();await runtime.disableFloat();}
});
await check('Float startup: shared Ready replacement retires unfinished peripheral and CPU snapshot work',async()=>{
 await runtime.disableFloat();resetState();
 const bank=controls.defaultContinuousBank('ac');bank.tdp=30;
 const previousStarts=daemonStarts;
 let releaseCapability,releaseParams;
 deferredCapability=()=>new Promise(resolve=>{releaseCapability=resolve;});
 deferredPowerParams=()=>new Promise(resolve=>{releaseParams=resolve;});
 try {
  await runtime.enableContinuousFloat(bank,'ac',65,async()=>true,async()=>{}, {requested:30,accepted:30});
  for(let n=0;n<100&&!releaseCapability;n++) await Promise.resolve();
  assert.equal(typeof releaseCapability,'function');
  assert.equal(typeof releaseParams,'function');
  const oldRevision=floatPower.publicationRevision;
  floatPower={...floatPower,notificationPending:true,publicationRevision:oldRevision+1};
  floatPower={...floatPower,notificationPending:false,publicationRevision:oldRevision+2};
  releaseParams({acFreq:3200});releaseCapability(capability);
  await runtime.__test.settled();
  assert.equal(daemonStarts,previousStarts,'old startup dispatched daemon work under successor Ready');
  assert.equal(runtime.getFloatSnapshot(),null,'old CPU snapshot was accepted under successor Ready');
  assert.equal(monitorDemandOwners,1,'resident run retains brokered monitor demand across Ready replacement');
  deferredPowerParams=null;deferredCapability=null;
  await runtime.enableContinuousFloat(bank,'ac',65,async()=>true,async()=>{}, {requested:30,accepted:30});
  await runtime.__test.settled();
  assert.equal(daemonStarts,previousStarts+1);
  assert.ok(runtime.getFloatSnapshot());
  assert.equal(monitorDemandOwners,1);
 } finally {
  deferredPowerParams=null;deferredCapability=null;
  releaseParams?.(null);releaseCapability?.(null);
  await runtime.disableFloat();
 }
});
await check('Float RTSS: a rejected in-flight write does not strand the latest queued target',async()=>{
 await start();rtssWrites=[];
 const publication=floatPower.publicationRevision;
 let rejectWrite;
 rtssHeldWrite=()=>new Promise((_resolve,reject)=>{rejectWrite=reject;});
 try {
  await runtime.applyFloatSettings(65,'none','medium');runWindowTimers();
  for(let n=0;n<100&&!rejectWrite;n++)await Promise.resolve();
  assert.equal(typeof rejectWrite,'function');
  const first=runtime.__test.rtssSettled();
  await runtime.applyFloatSettings(70,'none','medium');runWindowTimers();
  const replaced=runtime.__test.rtssSettled();assert.notEqual(replaced,first);
  await runtime.applyFloatSettings(75,'none','medium');runWindowTimers();
  assert.notEqual(runtime.__test.rtssSettled(),replaced);
  assert.deepEqual(rtssWrites,[{target:65,scope:[1,1,1],publication}]);
  rtssHeldWrite=null;rejectWrite(Error('injected RTSS transport failure'));
  await runtime.__test.rtssSettled();
  assert.deepEqual(rtssWrites,[{target:65,scope:[1,1,1],publication},{target:75,scope:[1,1,1],publication}]);
  assert.equal(windowTimers.size,0);
 } finally {rtssHeldWrite=null;rejectWrite?.(Error('fixture cleanup'));await runtime.__test.rtssSettled();}
});
await check('Float publication: in-flight and replaced CPU requests do not take the new request receipt',async()=>{
 await start();activationPublications=[];
 let release,enter;const reached=new Promise(resolve=>{enter=resolve});
 const original=floatPower.publicationRevision, dispatched=[];
 holdCpu=async admission=>{dispatched.push(admission.power.publication);if(dispatched.length===1){enter();await new Promise(resolve=>{release=resolve});}};
 try {
  const inFlight=runtime.__test.applyCtl();await reached;
  const queued=runtime.__test.applyCtl();retireFloatPublication();
  const successor=runtime.__test.applyCtl();release();
  assert.deepEqual(await Promise.all([inFlight,queued,successor]),[false,false,true]);
  assert.deepEqual(dispatched,[original,floatPower.publicationRevision]);
  assert.deepEqual(activationPublications,[floatPower.publicationRevision]);
 } finally {holdCpu=null;release?.();}
});
await check('Float publication: retiring while TDP awaits its receipt stops CPU and activation',async()=>{
 await start(50,30,'aggressive');activationPublications=[];
 await step();holdTdp=true;const pending=step();
 for(let n=0;n<100&&!releaseTdp;n++)await Promise.resolve();
 try {assert.equal(typeof releaseTdp,'function');retireFloatPublication();}
 finally {holdTdp=false;releaseTdp?.();}
 await pending;
 assert.deepEqual(tdpWrites.map(w=>w.requested),[26]);assert.equal(parameterWrites.length,0);
 assert.deepEqual(activationPublications,[]);assert.equal(runtime.__test.state().watts,30);
 assert.equal(await runtime.__test.applyCtl(),true);
 assert.deepEqual(activationPublications,[floatPower.publicationRevision]);
});
await check('Float publication: old joint CPU failure cannot roll TDP back under new Ready',async()=>{
 await start(50,30,'aggressive');activationPublications=[];
 await step();const priorTrial=runtime.__test.state().trial;
 let release;
 holdCpu=()=>new Promise(resolve=>{release=resolve});cpuFailure=true;
 const pending=step();
 try {
  for(let n=0;n<200&&!release;n++)await Promise.resolve();
  assert.equal(typeof release,'function');retireFloatPublication();release();await pending;
  assert.deepEqual(tdpWrites.map(w=>w.requested),[26]);assert.deepEqual(activationPublications,[]);
  assert.equal(runtime.__test.state().trial,priorTrial);
 } finally {holdCpu=null;cpuFailure=false;release?.();}
 assert.equal(await runtime.__test.applyCtl(),true);
 assert.deepEqual(activationPublications,[floatPower.publicationRevision]);
});
await check('TDP lifecycle: delayed correction keeps current float target and never restarts CPU or exceeds a lowered slider',async()=>{
 await start(0,15,'medium');runtime.__test.force({watts:12});parameterWrites=[];tdpWrites=[];
 assert.equal(await runtime.reassertContinuousFloatTdp(),true);assert.equal(tdpWrites.length,1);assert.equal(tdpWrites[0].requested,12);assert.equal(parameterWrites.length,0);
 const edit=await runtime.pauseContinuousFloatForTdpEdit(10);assert.ok(edit);assert.equal(await runtime.reassertContinuousFloatTdp(),false);edit.accept(10,10);edit.release();
 assert.equal(await runtime.reassertContinuousFloatTdp(),true);assert.equal(tdpWrites.at(-1).requested,10);assert.equal(parameterWrites.length,0);
 ownerValid=false;assert.equal(await runtime.reassertContinuousFloatTdp(),false);assert.equal(tdpWrites.length,2);
 await runtime.disableFloat();assert.equal(await runtime.reassertContinuousFloatTdp(),null);
});
await check('TDP lifecycle: no game at admission still protects the valid global budget using fresh power only',async()=>{
 await start(0,15,'medium',true,120,undefined,true);fps=0;low=0;packagePower=30;
 for(let n=0;n<14;n++)await step();assert.equal(tdpWrites.length,1);assert.equal(tdpWrites[0].requested,15);assert.equal(parameterWrites.length,0);
});
await check('TDP recovery: enabled flag cannot claim an expired cached float owner; no probes or extra writes',async()=>{
 await start(0,30,'medium');assert.equal(runtime.getFloatInfo().tdpOwnerCurrent,true);sideProbes=0;
 ownerValid=false;assert.equal(runtime.getFloatInfo().enabled,true);assert.equal(runtime.getFloatInfo().tdpOwnerCurrent,false);
 for(let n=0;n<60;n++){runtime.getFloatInfo();await step();}
 assert.equal(sideProbes,0);assert.equal(tdpWrites.length,0);assert.equal(parameterWrites.length,0);
 ownerValid=true;fps=0;low=0;packagePower=44;
 assert.equal(runtime.getFloatInfo().tdpOwnerCurrent,true);
 for(let n=0;n<14;n++)await step();
 assert.equal(tdpWrites.length,1,'valid owner resumes without restarting the float loop');
 assert.equal(tdpWrites[0].requested,30);
 assert.equal(parameterWrites.length,0);
});
await check('TDP recovery: first write failure with no FPS/GPU retries30 with original backoff then sustained44 only reasserts30',async()=>{
 await start(0,30,'medium',false);fps=0;low=0;gpu=null;packagePower=44;tdpFailure=true;
 await step();assert.equal(tdpWrites.length,1);assert.equal(runtime.getFloatInfo().tdpApplied,0);const first=now;
 tdpFailure=false;await step();await step();assert.equal(tdpWrites.length,1);await step();assert.equal(tdpWrites.length,2);assert(now-first>=3000);
 assert.equal(runtime.getFloatInfo().tdpApplied,30);parameterWrites=[];tdpWrites=[];sideProbes=0;
 for(let n=0;n<75;n++)await step();assert(tdpWrites.length>0&&tdpWrites.length<=3);assert(tdpWrites.every(w=>w.requested===30));
 for(let n=1;n<tdpWrites.length;n++)assert(tdpWrites[n].at-tdpWrites[n-1].at>=30000);
 assert.equal(parameterWrites.length,0);assert.equal(sideProbes,0);
});
await check('TDP receipt callback observes only actual current accepted writes',async()=>{
 const receipts=[];await start(50,35,'aggressive',false,120,receipt=>receipts.push(receipt));
 await runtime.__test.applyTdpLimit(35,true);assert.equal(receipts.length,1,'actual float TDP receipt must reach its owner callback');assert.deepEqual(structuredClone(receipts[0]),{requested:35,accepted:35});
});
for(const fault of ['no-receipt','false','throw','invalid','under-floor'])await check('TDP receipt callback rejects '+fault,async()=>{
 const receipts=[];await start(50,35,'aggressive',false,120,receipt=>receipts.push(receipt));
 tdpFailure=fault==='false'?true:fault==='no-receipt'||fault==='throw'?fault:false;
 if(fault==='invalid')acceptedDelta=100;if(fault==='under-floor')acceptedDelta=30;
 if(fault==='throw')await assert.rejects(runtime.__test.applyTdpLimit(35,true));else await runtime.__test.applyTdpLimit(35,true);
 assert.equal(receipts.length,0,'unconfirmed/unsafe TDP must not notify its owner');
});
for(const boundary of ['game-change','power-change','close'])await check('TDP receipt callback '+boundary+' rejects late accepted writes',async()=>{
 const receipts=[];await start(50,35,'aggressive',false,120,receipt=>receipts.push(receipt));holdTdp=true;const pending=runtime.__test.applyTdpLimit(35,true);let closing;
 try{
  for(let n=0;n<100&&!releaseTdp;n++)await Promise.resolve();assert.equal(typeof releaseTdp,'function');
  if(boundary==='game-change')game={...game,pid:202,processCreated:'new-birth'};
  if(boundary==='power-change'){side='dc';runtime.invalidateFloatPowerSource('dc');}
  if(boundary==='close')closing=runtime.disableFloat();
 }finally{holdTdp=false;releaseTdp?.();await pending;if(closing)await closing;}
 assert.equal(receipts.length,0,'old float TDP ACK escaped its current-owner guard');
});
await check('TDP receipt callback observer failure cannot revoke accepted hardware write',async()=>{
 await start(50,35,'aggressive',false,120,()=>{throw Error('owned observer failure');});assert.equal(await runtime.__test.applyTdpLimit(35,true),35);assert.equal(runtime.getFloatInfo().tdpApplied,35);
});
await check('OEM回执直接作为启动基准，不再发一次120W请求',async()=>{await start();const i=runtime.getFloatInfo();assert.equal(i.tdpRequestedMax,120);assert.equal(i.tdpMax,35);assert.equal(i.tdpApplied,35);assert.equal(tdpWrites.length,0)});
await check('浮动CPU回执只记录真实写入，监控样本是写入前证据',async()=>{
 await start(50,35,'large');floatCpuReceipts.length=0;sideProbes=0;
 for(let n=0;n<5;n++)await step();
 assert.equal(floatCpuReceipts.length,1);assert.equal(parameterWrites.length,1);assert.equal(sideProbes,0);
 const {event,detail}=floatCpuReceipts[0];
 assert.equal(event,'performance.float-cpu');assert.equal(detail.maxMHz,parameterWrites[0].acFreq);
  assert.equal(lastPolicyId,345);assert.equal(detail.cpuPolicyBatchId,lastPolicyId);
 assert.equal(detail.observedCpuMHzBeforeWrite,5000);assert.equal(detail.cpuReceipt,'batch-ack');assert.equal(detail.activationReceipt,'command-ack');
 for(let n=0;n<3;n++)await step();assert.equal(floatCpuReceipts.length,1);
 await start(50,35,'large');floatCpuReceipts.length=0;cpuFailure=true;
 for(let n=0;n<5;n++)await step();
 assert.equal(floatCpuReceipts.length,1);assert.equal(floatCpuReceipts[0].detail.cpuReceipt,'batch-unconfirmed');
 assert.equal(floatCpuReceipts[0].detail.activationReceipt,'not-requested');
});
await check('浮动CPU参数实际变化也不另发电源探测',async()=>{await start();sideProbes=0;for(let n=0;n<12;n++)await step();assert.ok(parameterWrites.length>0);assert.equal(sideProbes,0)});
await check('全21档手动倾向直接决定CPU上限/积极性/睿频；不再全部不限频',()=>{
 const expected=[[0,0,100,true],[25,4000,78,true],[50,2900,55,true],[75,1900,33,false],[100,1200,10,false]];
 for(const [bias,maxMHz,aggressiveness,turbo] of expected){const b=controls.defaultContinuousBank('ac');b.auto.bias=bias;const c=controls.automaticCpuControls(b);assert.equal(c.maxMHz,maxMHz);assert.equal(c.aggressiveness,aggressiveness);assert.equal(c.turbo,turbo)}
 let prior=Infinity;for(let bias=0;bias<=100;bias+=5){const b=controls.defaultContinuousBank('ac');b.auto.bias=bias;const c=controls.automaticCpuControls(b);assert.ok((c.maxMHz||Infinity)<=prior);prior=c.maxMHz||Infinity}
});
await check('原掌机/台式AC与DC默认参数恢复，已有手动倾向不被默认覆盖',()=>{
 for(const [side,template,bias,watts] of [['ac','portable',25,55],['ac','desktop',0,120],['dc','portable',50,30],['dc','desktop',50,30]]){
  const b=controls.defaultContinuousBank(side,template);assert.equal(b.auto.floatProtection,true);assert.equal(b.auto.bias,bias);assert.equal(b.tdp,watts);assert.equal(b.tdpCeiling,watts);
  assert.equal(controls.normalizeContinuousBank({...b,auto:{...b.auto,bias:90}},side).auto.bias,90);
 }
});
await check('原节能档分别用0/3/5/8/12W试探；激进联合调节不改玩家CPU参数映射',()=>{
 for(const [saving,watts] of [['none',100],['small',97],['medium',95],['large',92],['aggressive',88]]){
  const b=controls.defaultContinuousBank('ac');b.tdp=100;b.tdpCeiling=100;b.auto.bias=0;b.auto.saving=saving;
  let s={watts:100,frequencyMHz:0,aggressiveness:100,stable:0,lastDown:0,recoverUntil:0};
  for(const now of [100000,101000])s=controls.stepContinuousFloat(b,s,{now,fps:60,low:60,target:60,minimum:2,cpuBusy:20,gpuBusy:null});
  assert.equal(s.watts,watts);assert.equal(s.frequencyMHz,0);assert.equal(s.aggressiveness,saving==='aggressive'?95:100);
  assert.equal(controls.automaticCpuControls(b).aggressiveness,100);assert.equal(b.auto.bias,0);
 }
});
await check('CPU/GPU倾向只改变内部后续试探幅度100/200/300MHz，策略不暴露调度步长',()=>{
 for(const [bias,limit] of [[0,100],[20,100],[25,200],[50,200],[70,200],[75,300],[100,300]]){
  const b=controls.defaultContinuousBank('ac');b.auto.bias=bias;b.auto.saving='aggressive';const c=controls.automaticCpuControls(b);assert.equal('probeMHz' in c,false);
  const s={watts:b.tdp,frequencyMHz:c.maxMHz,aggressiveness:c.aggressiveness,stable:0,lastDown:0,recoverUntil:0,probeMHz:300,
   trial:{at:1000,axis:'cpu',watts:b.tdp,frequencyMHz:c.maxMHz,aggressiveness:c.aggressiveness,fps:60,low:60,needsGain:false}};
  const n=controls.stepContinuousFloat(b,s,{now:6000,fps:60,low:60,target:60,minimum:2,cpuBusy:20,gpuBusy:99});assert.equal(n.trial,null);assert.equal(n.probeMHz,limit);
 }
});
await check('无GPU/无帧率且无浮动，最右GPU优先仍立即下发CPU限制',async()=>{
 await start(100,35,'none');fps=0;low=0;cpuValid=false;gpu=null;
 assert.ok(initialParameterWrites.length>0);for(const p of initialParameterWrites){assert.equal(p.acFreq,1200);assert.equal(p.acAggr,10);assert.equal(p.acTurbo,false);assert.deepEqual(Array.from(p.sides),['ac'])}
 for(let n=0;n<12;n++)await step();assert.equal(parameterWrites.length+tdpWrites.length,0);
 fps=40;low=35;cpuValid=true;cpuBusy=92;gpu=99;for(let n=0;n<12;n++)await step();assert.equal(parameterWrites.length+tdpWrites.length,0);assert.equal(runtime.__test.state().frequencyMHz,1200);
});
await check('换手动倾向替代旧试探，旧trial不能覆盖新滑块边界',async()=>{
 await start();fps=40;gpu=99;await step();assert.ok(runtime.__test.state().trial);
 await start(100,35,'none');assert.equal(runtime.__test.state().trial,undefined);assert.equal(runtime.__test.state().frequencyMHz,1200);
 fps=40;low=35;cpuBusy=92;gpu=99;for(let n=0;n<12;n++)await step();assert.equal(parameterWrites.length+tdpWrites.length,0);assert.equal(runtime.__test.state().frequencyMHz,1200);
});
await check('全部倾向下低帧恢复不越过用户CPU上限及积极性',()=>{
 for(let bias=0;bias<=100;bias+=5){const b=controls.defaultContinuousBank('ac');b.auto.bias=bias;b.auto.saving='aggressive';const c=controls.automaticCpuControls(b);
 const st={watts:b.tdp,frequencyMHz:c.maxMHz?Math.max(800,c.maxMHz-100):4200,aggressiveness:Math.max(0,c.aggressiveness-5),stable:0,lastDown:0,recoverUntil:0};
 for(const gpuBusy of [null,99]){const n=controls.stepContinuousFloat(b,st,{now:100000,fps:40,low:35,target:60,minimum:2,cpuBusy:92,gpuBusy});if(c.maxMHz>0)assert.ok(n.frequencyMHz>0&&n.frequencyMHz<=c.maxMHz);assert.ok(n.aggressiveness<=c.aggressiveness)}
 }
});
await check('大档真实tick单项试降CPU100MHz，只写当前AC；五秒观察期不再试降',async()=>{await start(50,35,'large');for(let n=0;n<5;n++)await step();assert.equal(runtime.__test.state().frequencyMHz,2800);assert.equal(tdpWrites.length,0);assert.equal(parameterWrites.length,1);assert.deepEqual(Array.from(parameterWrites[0].sides),['ac']);for(let n=0;n<4;n++)await step();assert.equal(parameterWrites.length,1);await step();assert.equal(runtime.__test.state().trial,null)});
await check('GPU有效参与主决策：固定预算低帧时试降CPU；缺GPU不冒认核显瓶颈',async()=>{await start();fps=40;gpu=99;await step();assert.equal(runtime.__test.state().frequencyMHz,2800);assert.equal(tdpWrites.length,0);await start();fps=40;gpu=null;await step();assert.equal(parameterWrites.length,0);assert.equal(tdpWrites.length,0)});
await check('试探恶化立即撤回，低帧无改善五秒后同样撤回',async()=>{await start();fps=40;gpu=99;await step();fps=35;await step();assert.equal(runtime.__test.state().frequencyMHz,2900);assert.equal(runtime.__test.state().trial,null);await start();fps=40;gpu=99;await step();for(let n=0;n<5;n++)await step();assert.equal(runtime.__test.state().frequencyMHz,2900);assert.equal(runtime.__test.state().trial,null)});
await check('无GPU仍可先恢复TDP，再在CPU压力证据下恢复CPU；不同时写两个轴',async()=>{await start();runtime.__test.force({watts:25,frequencyMHz:2600});fps=40;cpuBusy=92;await step();assert.equal(tdpWrites.at(-1).requested,35);assert.equal(parameterWrites.length,0);await step();assert.equal(parameterWrites.at(-1).acFreq,2900);assert.equal(tdpWrites.length,1)});
await check('CPU无效不是0%，不允许新试降；Low缺失/滞后只维护界面TDP',async()=>{await start();cpuValid=false;for(let n=0;n<12;n++)await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[35]);assert.equal(parameterWrites.length,0);cpuValid=true;low=-1;for(let n=0;n<8;n++)await step();assert.equal(tdpWrites.length,1);assert.equal(parameterWrites.length,0);low=40;for(let n=0;n<8;n++)await step();assert.equal(tdpWrites.length,1);assert.equal(parameterWrites.length,0)});
await check('同一个FPS观察不能累计稳定计数，失联只恢复界面TDP',async()=>{await start();frameAt=now;for(let n=0;n<12;n++)await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[35]);assert.equal(parameterWrites.length,0)});
await check('外来游戏帧不驱动试探；只保当前界面TDP，AC/DC边界拒绝旧owner',async()=>{await start();packetPid=202;for(let n=0;n<10;n++)await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[35]);assert.equal(parameterWrites.length,0);packetPid=101;side='dc';await step();await runtime.disableFloat();assert.equal(tdpWrites.length,1);assert.equal(parameterWrites.length,0)});
await check('CPU返回false不能成为成功；三秒退避，保持旧状态',async()=>{await start(50,35,'large');cpuFailure=true;for(let n=0;n<5;n++)await step();assert.equal(parameterWrites.length,1);assert.equal(runtime.__test.state().frequencyMHz,2900);await step();await step();assert.equal(parameterWrites.length,1);cpuFailure=false;await step();assert.equal(runtime.__test.state().frequencyMHz,2800)});
await check('TDP失败不记成功，后续较小回执只更新当前值，不重定义已确认基线',async()=>{await start(0);tdpFailure=true;for(let n=0;n<2;n++)await step();assert.equal(runtime.__test.state().watts,35);assert.equal(runtime.getFloatInfo().tdpApplied,0);assert.equal(tdpWrites.length,1);tdpFailure=false;acceptedCeiling=20;for(let n=0;n<3;n++)await step();assert.equal(runtime.getFloatInfo().tdpApplied,20);assert.equal(runtime.__test.bank().tdp,35);assert.equal(runtime.getFloatInfo().tdpMax,35);assert.equal(runtime.getFloatInfo().tdpTarget,17)});
await check('激进档仍遵守OEM基线50%/硬件2W下限，单步观察避免2秒连写',async()=>{await start(0,4);for(let n=0;n<45;n++)await step();assert.equal(runtime.getFloatInfo().tdpApplied,2);assert.equal(runtime.getFloatInfo().tdpTarget,2);assert.ok(tdpWrites.every(w=>w.requested>=2&&w.requested<=4));const count=tdpWrites.length;for(let n=0;n<12;n++)await step();assert.equal(tdpWrites.length,count)});
await check('缺少本次TDP回执/传输抛错均未确认，三秒内不重试',async()=>{for(const failure of ['no-receipt','throw']){await start(0);tdpFailure=failure;for(let n=0;n<4;n++)await step();assert.equal(tdpWrites.length,1);assert.equal(runtime.getFloatInfo().tdpApplied,0);assert.equal(runtime.__test.state().watts,35);await step();assert.equal(tdpWrites.length,2)}});
await check('CPU/GPU都忙时只小步验证CPU，不无条件拉满；无收益回退',async()=>{await start();runtime.__test.force({frequencyMHz:2600});gpu=99;cpuBusy=92;fps=40;await step();assert.equal(runtime.__test.state().frequencyMHz,2700);assert.equal(tdpWrites.length,0);for(let n=0;n<5;n++)await step();assert.equal(runtime.__test.state().frequencyMHz,2600)});
await check('关闭等待已发出的TDP请求，迟到完成不再派生CPU或核心写入',async()=>{
 await start(0);await step();holdTdp=true;const inFlight=step();
 for(let n=0;n<100&&!releaseTdp;n++)await Promise.resolve();assert.equal(typeof releaseTdp,'function');
 let closed=false;const stopping=runtime.disableFloat().then(()=>{closed=true});for(let n=0;n<20;n++)await Promise.resolve();assert.equal(closed,false);
 const count=parameterWrites.length;holdTdp=false;releaseTdp();await inFlight;await stopping;assert.equal(closed,true);assert.equal(parameterWrites.length,count);assert.equal(runtime.getFloatInfo().enabled,false);
});
await check('核心切换滞回/确认/保持，边缘瓦数不频繁翻转',()=>{const b=controls.defaultContinuousBank('ac');b.auto.coreSplit=15;let s={mode:b.auto.coreLow,changedAt:0};for(let t=10000;t<20000;t+=1000)s=controls.stepContinuousCore(b,s,t%2000?14:16,t);assert.equal(s.mode,b.auto.coreLow);for(let t=20000;t<=23000;t+=1000)s=controls.stepContinuousCore(b,s,17,t);assert.equal(s.mode,b.auto.coreHigh);for(let t=24000;t<=32000;t+=1000)s=controls.stepContinuousCore(b,s,13,t);assert.equal(s.mode,b.auto.coreHigh);s=controls.stepContinuousCore(b,s,13,33000);assert.equal(s.mode,b.auto.coreLow)});
await check('ACDC事件撤销旧浮动，循环不检测电源，也不因同侧重复事件重建',async()=>{
 await start();sideProbes=0;runtime.invalidateFloatPowerSource('ac');for(let n=0;n<7;n++)await step();assert.equal(sideProbes,0);
 runtime.invalidateFloatPowerSource('dc');const cpu=parameterWrites.length,tdp=tdpWrites.length;
 for(let n=0;n<20;n++)await step();assert.equal(parameterWrites.length,cpu);assert.equal(tdpWrites.length,tdp);assert.equal(sideProbes,0);
 runtime.invalidateFloatPowerSource('ac');await step();assert.equal(parameterWrites.length,cpu);assert.equal(tdpWrites.length,tdp);
});
await check('电源事件发生在TDP迟到响应期间，旧结果不能派生CPU或核心动作',async()=>{
 await start(0);await step();holdTdp=true;const pending=step();
 for(let n=0;n<100&&!releaseTdp;n++)await Promise.resolve();assert.equal(typeof releaseTdp,'function');
 runtime.invalidateFloatPowerSource('dc');const count=parameterWrites.length;holdTdp=false;releaseTdp();await pending;
 for(let n=0;n<10;n++)await step();assert.equal(parameterWrites.length,count);
});
await check('TDP编辑暂停保留CPU状态、等待当前tick，不重启浮动且暂停时不采样写入',async()=>{
 await start(50,35,'large');for(let n=0;n<5;n++)await step();const frequency=runtime.__test.state().frequencyMHz;assert.equal(frequency,2800);
 const edit=await runtime.pauseContinuousFloatForTdpEdit();assert.ok(edit);const cpu=parameterWrites.length,tdp=tdpWrites.length;
 for(let n=0;n<15;n++)await step();assert.equal(parameterWrites.length,cpu);assert.equal(tdpWrites.length,tdp);
 edit.accept(40,30);assert.equal(runtime.getFloatInfo().tdpRequestedMax,40);assert.equal(runtime.getFloatInfo().tdpApplied,30);assert.equal(runtime.getFloatInfo().tdpMax,30);assert.equal(runtime.__test.state().frequencyMHz,frequency);assert.equal(runtime.__test.state().trial,null);assert.equal(runtime.getFloatInfo().enabled,true);edit.release();await step();assert.equal(runtime.__test.state().frequencyMHz,frequency);
});
await check('TDP编辑先等旧TDP完成再返回暂停权，不把迟到结果压到新目标之后',async()=>{
 await start(0);await step();holdTdp=true;const tick=step();for(let n=0;n<100&&!releaseTdp;n++)await Promise.resolve();assert.equal(typeof releaseTdp,'function');
 let acquired=false;const preparing=runtime.pauseContinuousFloatForTdpEdit().then(value=>{acquired=true;return value});for(let n=0;n<20;n++)await Promise.resolve();assert.equal(acquired,false);
 holdTdp=false;releaseTdp();await tick;const edit=await preparing;assert.ok(edit);edit.accept(40,35);assert.equal(runtime.getFloatInfo().tdpApplied,35);assert.equal(runtime.getFloatInfo().tdpRequestedMax,40);edit.release();
});
await check('TDP编辑保存失败仅释放暂停，原状态与调度资源完整保留',async()=>{
 await start();const prior=JSON.stringify(runtime.__test.state()),info=runtime.getFloatInfo(),edit=await runtime.pauseContinuousFloatForTdpEdit();assert.ok(edit);edit.release();
 assert.equal(JSON.stringify(runtime.__test.state()),prior);assert.equal(runtime.getFloatInfo().tdpApplied,info.tdpApplied);assert.equal(runtime.getFloatInfo().enabled,true);await step();
});
await check('TDP编辑暂停中电源事件撤销，旧编辑不能确认新值或恢复旧循环',async()=>{
 await start();const edit=await runtime.pauseContinuousFloatForTdpEdit();assert.ok(edit);const previous=runtime.getFloatInfo().tdpApplied,cpu=parameterWrites.length,tdp=tdpWrites.length;
 runtime.invalidateFloatPowerSource('dc');assert.equal(edit.current(),false);edit.accept(50,40);edit.release();assert.equal(runtime.getFloatInfo().tdpApplied,previous);for(let n=0;n<10;n++)await step();assert.equal(parameterWrites.length,cpu);assert.equal(tdpWrites.length,tdp);
});
await check('TDP编辑暂停中关闭后，旧接受与释放均不能重开控制或写入',async()=>{
 await start();const edit=await runtime.pauseContinuousFloatForTdpEdit();assert.ok(edit);await runtime.disableFloat();assert.equal(edit.current(),false);edit.accept(50,40);edit.release();assert.equal(runtime.getFloatInfo().enabled,false);
});
await check('TDP编辑未确认回执保持未知0，目标保留且不在原三秒退避内重放',async()=>{
 await start();const edit=await runtime.pauseContinuousFloatForTdpEdit();assert.ok(edit);edit.accept(40,null);edit.release();assert.equal(runtime.getFloatInfo().tdpApplied,0);assert.equal(runtime.getFloatInfo().tdpRequestedMax,40);const count=tdpWrites.length;await step();await step();assert.equal(tdpWrites.length,count);
});
await check('无启动回执时不拿配置读取失败/零/旧低值覆盖35W，首个请求仍为35W',async()=>{
 for(const saved of [null,0,4,'throw']){
  await start(0,35,'aggressive',false,saved);fps=0;low=0;
  assert.equal(runtime.__test.bank().tdp,35,'The committed owner target survives missing or unrelated storage');
  assert.equal(runtime.getFloatInfo().tdpApplied,0,'No receipt is not an applied saved value');
  await step();assert.equal(tdpWrites[0]?.requested,35);assert.equal(runtime.__test.bank().tdp,35);
 }
});
await check('临时试降低回执不缩恢复基线；越过原节能下限则撤回，不递降至2W',async()=>{
 await start(0);await step();acceptedCeiling=8;await step();
 assert.equal(tdpWrites[0]?.requested,30);assert.equal(runtime.getFloatInfo().tdpApplied,8);
 assert.equal(runtime.__test.bank().tdp,35);assert.equal(runtime.getFloatInfo().tdpMax,35);assert.equal(runtime.getFloatInfo().tdpTarget,17);
 acceptedCeiling=35;fps=0;low=0;await step();assert.equal(tdpWrites.at(-1).requested,35);assert.equal(runtime.__test.state().trial,null);
 assert.ok(tdpWrites.every(x=>x.requested>=17));
});
await check('较小回执连续出现也不递归改节能参照：35W激进档请求不低于17W',async()=>{
 await start(0);acceptedDelta=1;for(let n=0;n<120;n++)await step();
 assert.equal(runtime.__test.bank().tdp,35);assert.equal(runtime.getFloatInfo().tdpTarget,17);
 assert.deepEqual(tdpWrites.map(x=>x.requested),[30,24,18]);assert.equal(runtime.getFloatInfo().tdpApplied,17);assert.equal(runtime.getFloatInfo().enabled,true);assert.ok(tdpWrites.every(x=>Number.isInteger(x.requested)&&x.requested>=17&&x.requested<=35));
});
await check('无启动回执首次真实全额写入的OEM接受值仍可建立35→20W基线',async()=>{
 await start(0,35,'aggressive',false,null);acceptedCeiling=20;await step();
 assert.equal(tdpWrites[0]?.requested,35);assert.equal(runtime.__test.bank().tdp,20);assert.equal(runtime.getFloatInfo().tdpMax,20);assert.equal(runtime.getFloatInfo().tdpTarget,10);
});
await check('浮动FPS换代重新累计稳定帧且保留同作用域连续性',async()=>{
 const initialPower=floatPower;
 try {
  for(const sameScope of [false,true]){
   await start(0);await step();assert.equal(runtime.__test.state().stable,1);
   const previousFrame=now;
   floatPower={...floatPower,publicationRevision:floatPower.publicationRevision+1};
   if(!sameScope){
    floatPower.observedNotificationSequence++;
    frameAt=previousFrame;await step();assert.deepEqual(tdpWrites,[]);
    frameAt=null;await step();assert.deepEqual(tdpWrites,[]);
   }
   await step();assert.deepEqual(tdpWrites.map(write=>write.requested),[30]);
  }
 }finally{floatPower=initialPower;}
});
await check('浮动FPS换代按新准入撤回已写试探，待确认时不写',async()=>{
 const initialPower=floatPower;
 try {
  await start(0);await step();await step();
  assert.equal(runtime.__test.state().trial?.axis,'both');
  assert.deepEqual(tdpWrites.map(write=>write.requested),[30]);
  const cpuWrites=parameterWrites.length;
  floatPower={...floatPower,notificationPending:true,publicationRevision:floatPower.publicationRevision+1};
  await step();assert.equal(tdpWrites.length,1);assert.equal(parameterWrites.length,cpuWrites);
  floatPower={...floatPower,notificationPending:false,observedNotificationSequence:floatPower.observedNotificationSequence+1,publicationRevision:floatPower.publicationRevision+1};
  await step();
  assert.deepEqual(tdpWrites.map(write=>write.requested),[30,35]);
  assert.equal(parameterWrites.length,cpuWrites+1);
  assert.equal(runtime.__test.state().trial,null);
  assert.equal(runtime.__test.state().stable,0);
 }finally{floatPower=initialPower;}
});
await check('浮动FPS换代撤回部分失败后按原退避补完',async()=>{
 const initialPower=floatPower;
 try {
  await start(0);await step();await step();
  assert.equal(runtime.__test.state().trial?.axis,'both');
  floatPower={...floatPower,observedNotificationSequence:floatPower.observedNotificationSequence+1,publicationRevision:floatPower.publicationRevision+1};
  tdpFailure='throw';await step();
  assert.equal(runtime.__test.state().trial?.axis,'both');
  assert.deepEqual(tdpWrites.map(write=>write.requested),[30,35]);
  const cpuWrites=parameterWrites.length;
  tdpFailure=false;cpuFailure=true;await step();await step();
  assert.equal(tdpWrites.length,2);assert.equal(parameterWrites.length,cpuWrites);
  await step();assert.deepEqual(tdpWrites.map(write=>write.requested),[30,35,35]);
  assert.equal(parameterWrites.length,cpuWrites+1);
  assert.equal(runtime.__test.state().trial?.axis,'both');
  cpuFailure=false;await step();await step();await step();
  assert.equal(tdpWrites.length,3);assert.equal(parameterWrites.length,cpuWrites+2);
  assert.equal(runtime.__test.state().trial,null);
 }finally{floatPower=initialPower;}
});
for(const pendingAxis of ['tdp','cpu'])await check(`浮动FPS晚到试探回执恢复已交给写入端口的轴 ${pendingAxis}`,async()=>{
 const originalPower=floatPower;
 let releaseCpu,pending;
 try {
  await start(0);await step();
  if(pendingAxis==='tdp')holdTdp=true;
  else holdCpu=()=>new Promise(resolve=>{releaseCpu=resolve});
  pending=step();
  for(let n=0;n<200&&!(releaseCpu||releaseTdp);n++)await Promise.resolve();
  assert.equal(typeof (pendingAxis==='tdp'?releaseTdp:releaseCpu),'function');
  assert.deepEqual(tdpWrites.map(write=>write.requested),[30]);
  assert.equal(parameterWrites.length,pendingAxis==='cpu'?1:0);
  floatPower={...floatPower,notificationPending:true,publicationRevision:floatPower.publicationRevision+1};
  holdTdp=false;holdCpu=null;(releaseCpu??releaseTdp)();await pending;
  assert.equal(runtime.__test.state().watts,35);
  assert.equal(runtime.__test.state().trial??null,null);
  await step();assert.equal(tdpWrites.length,1);
  floatPower={...floatPower,notificationPending:false,observedNotificationSequence:floatPower.observedNotificationSequence+1,publicationRevision:floatPower.publicationRevision+1};
  assert.equal(await runtime.reassertContinuousFloatTdp(),false);
  assert.equal(tdpWrites.length,1);
  await step();assert.deepEqual(tdpWrites.map(write=>write.requested),[30,35]);
  assert.equal(parameterWrites.length,pendingAxis==='cpu'?2:0);
  if(pendingAxis==='cpu')assert.equal(parameterWrites.at(-1).acFreq,initialParameterWrites.at(-1).acFreq);
  assert.equal(runtime.__test.state().trial??null,null);
  await step();assert.equal(tdpWrites.length,2);
 }finally{holdTdp=false;holdCpu=null;(releaseCpu??releaseTdp)?.();await pending;floatPower=originalPower;}
});
await check('TDP试降后FPS失联只撤回该试探，已有10秒观察超时不永久停留低瓦',async()=>{
 await start(0);for(let n=0;n<2;n++)await step();assert.equal(runtime.__test.state().watts,30);
 fps=0;low=0;for(let n=0;n<10;n++)await step();
 assert.equal(runtime.__test.state().watts,35);assert.equal(runtime.__test.state().trial,null);assert.equal(tdpWrites.at(-1).requested,35);
});
await check('浮动低瓦请求排队时ACDC撤销，端口前复用内存isCurrent不再派发',async()=>{
 await start(0);await step();holdTdpDispatch=true;const pending=step();
 for(let n=0;n<100&&!releaseTdpDispatch;n++)await Promise.resolve();assert.equal(typeof releaseTdpDispatch,'function');
 runtime.invalidateFloatPowerSource('dc');holdTdpDispatch=false;releaseTdpDispatch();await pending;assert.equal(tdpWrites.length,0);
});
await check('重复旧FPS也按原10秒超时撤回TDP试降，不停在低瓦',async()=>{
 await start(0);for(let n=0;n<2;n++)await step();assert.equal(runtime.__test.state().watts,30);
 frameAt=now;for(let n=0;n<10;n++)await step();assert.equal(runtime.__test.state().watts,35);assert.equal(runtime.__test.state().trial,null);assert.equal(tdpWrites.at(-1).requested,35);
});
await check('旧run的TDP异常回执不能清零新owner的35W确认值',async()=>{
 await start(0);await step();holdTdp=true;const pending=step();for(let n=0;n<30&&!rejectTdp;n++)await Promise.resolve();assert.equal(typeof rejectTdp,'function');const rejectOld=rejectTdp;
 runtime.invalidateFloatPowerSource('dc');assert.equal(runtime.getFloatInfo().tdpApplied,35);rejectOld(Error('old request rejected'));await pending;
 assert.equal(runtime.getFloatInfo().tdpApplied,35);await start(0);assert.equal(runtime.getFloatInfo().tdpApplied,35);assert.equal(runtime.__test.bank().tdp,35);assert.equal(runtime.getFloatInfo().enabled,true);
});
await check('旧初始化vendor迟到不得覆盖新owner的厂商和基线',async()=>{
 await runtime.disableFloat();deferVendorOnce=true;releaseVendor=null;const bank=controls.defaultContinuousBank('ac');bank.tdp=35;
 await runtime.enableContinuousFloat(bank,'ac',60,async()=>true,async()=>{},{requested:35,accepted:35});for(let n=0;n<30&&!releaseVendor;n++)await Promise.resolve();assert.equal(typeof releaseVendor,'function');const releaseOld=releaseVendor,oldSettled=runtime.__test.settled();
 await start(0,22);assert.equal(runtime.__test.vendor(),'amd');releaseOld('intel');await oldSettled;
 assert.equal(runtime.__test.vendor(),'amd');assert.equal(runtime.getFloatInfo().tdpApplied,22);assert.equal(runtime.__test.bank().tdp,22);
});
await check('15W回执后实测持续30W且无Displayed帧率，复用快照纠正到15W',async()=>{
 await start(0,15,'medium');fps=0;low=0;packagePower=30;
 for(let n=0;n<14;n++)await step();assert.equal(tdpWrites.length,1);assert.equal(tdpWrites[0].requested,15);
 assert.equal(runtime.__test.bank().tdp,15);assert.equal(runtime.getFloatInfo().tdpMax,15);
});
await check('功耗正常三分钟零额外TDP写入，仍无每tick电源检测',async()=>{
  await start(0,15,'medium');fps=40;low=40;packagePower=15;sideProbes=0;
 for(let n=0;n<180;n++)await step();assert.equal(tdpWrites.length,0);assert.equal(sideProbes,0);
});
await check('短峰值、恢复低功耗和重复旧硬件样本不触发异常纠正',async()=>{
  await start(0,15,'medium');fps=40;low=40;packagePower=30;for(let n=0;n<4;n++)await step();
 packagePower=15;await step();assert.equal(tdpWrites.length,0);
  packagePower=30;hardwareAt=now;for(let n=0;n<5;n++)await step();assert.equal(tdpWrites.length,0);
  for(let n=0;n<15;n++)await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[15],'stale data allows only the delayed full UI target, not repeated overshoot correction');
});
await check('无功耗和浮动数据时只按界面TDP慢速保底，不制造0或高瓦',async()=>{
 for(const invalid of ['missing','down']){
  await start(0,15,'medium');fps=0;low=0;packagePower=30;powerValid=invalid!=='missing';monitorDown=invalid==='down';
   for(let n=0;n<59;n++)await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[15]);
   for(let n=0;n<90;n++)await step();assert.deepEqual(tdpWrites.map(w=>w.requested),[15,15]);assert(tdpWrites[1].at-tdpWrites[0].at>=120000);assert.equal(runtime.__test.bank().tdp,15);assert.equal(parameterWrites.length,0);
 }
});
await check('持续超额最多每30秒一次纠正，实测恢复后立即停止额外写入',async()=>{
  await start(0,15,'medium');fps=40;low=40;packagePower=30;
 for(let n=0;n<75;n++)await step();assert.ok(tdpWrites.length>=2&&tdpWrites.length<=3);
 for(let n=1;n<tdpWrites.length;n++)assert.ok(tdpWrites[n].at-tdpWrites[n-1].at>=30000);
 assert.ok(tdpWrites.every(x=>x.requested===15));const count=tdpWrites.length;
 packagePower=15;for(let n=0;n<90;n++)await step();assert.equal(tdpWrites.length,count);
});
await check('共享睡眠作用域换代清除浮动超限计时与控制观察，普通发布保留',async()=>{
 const originalPower=floatPower;
 try {
  for(const boundary of ['notification','admission','publication']){
   await start(0,15,'medium');fps=40;low=40;packagePower=30;
   for(let n=0;n<6;n++)await step();
   assert.equal(tdpWrites.length,0);
   assert.equal(runtime.getFloatInfo().tdpControlObservedAt,now);
   floatPower={...floatPower,publicationRevision:floatPower.publicationRevision+1};
   if(boundary==='notification')floatPower.observedNotificationSequence++;
   if(boundary==='admission')floatPower.admissionRevision=(floatPower.admissionRevision??0)+1;
   await step();
   if(boundary==='publication'){
    assert.deepEqual(tdpWrites.map(w=>w.requested),[15]);
   }else{
    assert.equal(tdpWrites.length,0,`${boundary}: stale high samples authorize a correction`);
    for(let n=0;n<5;n++)await step();
    assert.equal(tdpWrites.length,0);
    await step();
    assert.deepEqual(tdpWrites.map(w=>w.requested),[15]);
   }
  }
 }finally{floatPower=originalPower;}
});
await check('Float HWiNFO: retired Ready cannot publish a queued health sample',async()=>{
 const originalPower=floatPower;
 try {
  await start(0,15,'medium');
  assert.equal(runtime.getFloatInfo().hwinfoDown,false);
  now+=3000;
  const view={...monitorSample(),hwDown:true};
  const pending=runtime.__test.tick(view);
  retireFloatPublication();
  await pending;
  assert.equal(runtime.getFloatInfo().hwinfoDown,false,'old Ready published a stale HWiNFO failure');
  now++;
  await runtime.__test.tick({...monitorSample(),hwDown:true});
  assert.equal(runtime.getFloatInfo().hwinfoDown,true,'a fresh observation can use the new Ready immediately');
 } finally {
  floatPower=originalPower;
  await runtime.disableFloat();
 }
});
await check('共享睡眠作用域换代立即撤下浮动控制观察',async()=>{
 const originalPower=floatPower;
 try {
  await start(0,15,'medium');await step();
  const observedAt=runtime.getFloatInfo().tdpControlObservedAt;
  assert.equal(observedAt,now);
  floatPower={...floatPower,publicationRevision:floatPower.publicationRevision+1};
  assert.equal(runtime.getFloatInfo().tdpControlObservedAt,observedAt);
  floatPower={...floatPower,notificationPending:true,publicationRevision:floatPower.publicationRevision+1};
  assert.equal(runtime.getFloatInfo().tdpControlObservedAt,0);
  floatPower={...floatPower,notificationPending:false,observedNotificationSequence:floatPower.observedNotificationSequence+1,publicationRevision:floatPower.publicationRevision+1};
  assert.equal(runtime.getFloatInfo().tdpControlObservedAt,0);
  await step();assert.equal(runtime.getFloatInfo().tdpControlObservedAt,now);
 }finally{floatPower=originalPower;}
});
await check('共享睡眠作用域换代允许现有轮询接替旧推送',async()=>{
 const originalPower=floatPower;
 try {
  await start(0,15,'medium');monitorReads=0;
  await publishMonitor();assert.equal(runtime.getFloatInfo().tdpControlObservedAt,now);
  floatPower={...floatPower,publicationRevision:floatPower.publicationRevision+1};
  intervalCallback();await runtime.__test.drain();assert.equal(monitorReads,0);
  floatPower={...floatPower,notificationPending:true,publicationRevision:floatPower.publicationRevision+1};
  intervalCallback();await runtime.__test.drain();assert.equal(monitorReads,0);
  floatPower={...floatPower,notificationPending:false,observedNotificationSequence:floatPower.observedNotificationSequence+1,publicationRevision:floatPower.publicationRevision+1};
  intervalCallback();await runtime.__test.drain();assert.equal(monitorReads,1);
  assert.equal(runtime.getFloatInfo().tdpControlObservedAt,now);
 }finally{floatPower=originalPower;}
});
await check('纠正失败保留未知与30秒退避，后续有效请求可恢复',async()=>{
 await start(0,15,'medium');fps=0;low=0;packagePower=30;tdpFailure=true;
 for(let n=0;n<14;n++)await step();assert.equal(tdpWrites.length,1);assert.equal(runtime.getFloatInfo().tdpApplied,0);
 const failedAt=tdpWrites[0].at;tdpFailure=false;while(now<failedAt+29000)await step();assert.equal(tdpWrites.length,1);
 for(let n=0;n<3;n++)await step();assert.equal(tdpWrites.length,2);assert.equal(runtime.getFloatInfo().tdpApplied,15);
});
await check('没有当前游戏或已切供电，不做旧目标的异常纠正及保底重申',async()=>{
 for(const boundary of ['game','power']){
  await start(0,15,'medium');fps=0;low=0;packagePower=30;if(boundary==='game')game=null;else runtime.invalidateFloatPowerSource('dc');
  for(let n=0;n<90;n++)await step();assert.equal(tdpWrites.length,0);
 }
});
await check('手动改成10W后只纠正新目标，不恢复旧15W基线',async()=>{
 await start(0,15,'medium');fps=0;low=0;packagePower=30;for(let n=0;n<4;n++)await step();
 const edit=await runtime.pauseContinuousFloatForTdpEdit();assert.ok(edit);edit.accept(10,10);edit.release();
 for(let n=0;n<14;n++)await step();assert.equal(tdpWrites.length,1);assert.equal(tdpWrites[0].requested,10);assert.equal(runtime.__test.bank().tdp,10);
});
await check('异常纠正排队期间撤销owner，仍由端口前isCurrent取消旧请求',async()=>{
 await start(0,15,'medium');fps=0;low=0;packagePower=30;for(let n=0;n<6;n++)await step();
 holdTdpDispatch=true;const pending=step();for(let n=0;n<100&&!releaseTdpDispatch;n++)await Promise.resolve();
 assert.equal(typeof releaseTdpDispatch,'function');runtime.invalidateFloatPowerSource('dc');holdTdpDispatch=false;releaseTdpDispatch();await pending;
 assert.equal(tdpWrites.length,0);
});
await check('同PID会话失效与暂停编辑时，不能重申旧TDP',async()=>{
 await start(0,15,'medium');fps=0;low=0;packagePower=30;ownerValid=false;
 for(let n=0;n<90;n++)await step();assert.equal(tdpWrites.length,0);
 await start(0,15,'medium');fps=0;low=0;packagePower=30;const edit=await runtime.pauseContinuousFloatForTdpEdit();assert.ok(edit);
 for(let n=0;n<90;n++)await step();assert.equal(tdpWrites.length,0);edit.release();
});
await check('ROG日志功耗序列回放：15W目标遇持续高功耗会纠正，指令不升为30W',async()=>{
 // 2026-11-04 ROG export monitor-detail.log lines141..189, every third row.
 const observed=[15,15,22.7,22.7,17.4,21.2,21.8,22.7,22.2,21.3,24.5,25.5,25.5,26,26,24.2,21.9];
 await start(0,15,'medium');fps=0;low=0;
 for(const watts of observed){packagePower=watts;for(let n=0;n<3;n++)await step();}
 assert.ok(tdpWrites.length>=1);assert.ok(tdpWrites.every(x=>x.requested===15));assert.equal(runtime.__test.bank().tdp,15);
});
await check('空值、非有限值、上下越界目标均轮空，保持15W并暂停直到有效样本恢复',async()=>{
 for(const value of [null,undefined,'',NaN,Infinity,-1,0,2,9,16,30]){
  await start(0,15,'medium');fps=0;low=0;packagePower=15;
  await runtime.__test.applyTdpLimit(value);assert.equal(tdpWrites.length,0);assert.equal(runtime.getFloatInfo().tdpApplied,15);
  assert.equal(runtime.__test.bank().tdp,15);assert.ok(runtime.getFloatInfo().tdpSafetyReason);
  for(let n=0;n<5;n++)await step();assert.ok(runtime.getFloatInfo().tdpSafetyReason);assert.equal(tdpWrites.length,0);
  fps=60;low=60;await step();assert.equal(runtime.getFloatInfo().tdpSafetyReason,undefined);assert.equal(runtime.__test.bank().tdp,15);
 }
});
await check('错误bank不会成为新TDP或最低瓦数；合法请求始终在当前节能区间',async()=>{
 await start(0,15,'medium');runtime.__test.corruptBank(null);await runtime.__test.applyTdpLimit(15);
 assert.equal(tdpWrites.length,0);assert.equal(runtime.__test.bank().tdp,15);assert.ok(runtime.getFloatInfo().tdpSafetyReason);
 fps=60;low=60;await step();await runtime.__test.applyTdpLimit(10);assert.equal(tdpWrites.at(-1).requested,10);
 assert.ok(tdpWrites.every(x=>Number.isFinite(x.requested)&&x.requested>=10&&x.requested<=15));
});
await check('无效启动目标不拆掉当前有效15W，继续暂停等有效数值',async()=>{
 await start(0,15,'medium');const bad=controls.defaultContinuousBank('ac');bad.tdp=NaN;
 await runtime.enableContinuousFloat(bad,'ac',60,async()=>true,async()=>{});
 assert.equal(runtime.getFloatInfo().enabled,true);assert.equal(runtime.__test.bank().tdp,15);assert.equal(tdpWrites.length,0);assert.ok(runtime.getFloatInfo().tdpSafetyReason);
});
await check('兼容入口读取空值或错误TDP也不创建零瓦基线、不替换有效owner',async()=>{
 for(const value of [null,undefined,'',NaN,Infinity,0,-1,201,'throw']){
  await start(0,15,'medium');savedTdp=value;await runtime.enableFloat(60,'bal','medium');
  assert.equal(runtime.__test.bank().tdp,15);assert.equal(runtime.getFloatInfo().tdpApplied,15);assert.ok(runtime.getFloatInfo().tdpSafetyReason);assert.equal(tdpWrites.length,0);
 }
 await runtime.disableFloat();savedTdp=null;const cpu=parameterWrites.length;await runtime.enableFloat(60,'bal','medium');
 assert.equal(runtime.getFloatInfo().enabled,false);assert.equal(parameterWrites.length,cpu);assert.equal(tdpWrites.length,0);
});
await check('用户把35W改15W时，排队中的30W在实际发送前受新缓存上限约束',async()=>{
 await start(0,35,'aggressive');await step();holdTdpDispatch=true;const pending=step();
 for(let n=0;n<100&&!releaseTdpDispatch;n++)await Promise.resolve();assert.equal(typeof releaseTdpDispatch,'function');
 const editing=runtime.pauseContinuousFloatForTdpEdit(15);holdTdpDispatch=false;releaseTdpDispatch();await pending;
 const edit=await editing;assert.ok(edit);assert.equal(tdpWrites.length,0);edit.accept(15,15);edit.release();
 assert.equal(runtime.__test.bank().tdp,15);assert.equal(runtime.getFloatInfo().tdpApplied,15);
});
for(const boundary of ['game-pid','game-birth','owner-revoked'])await check('排队后'+boundary+'变化，旧浮动TDP不得进入发送口',async()=>{
 await start(0,35,'aggressive');await step();holdTdpDispatch=true;const pending=step();
 for(let n=0;n<100&&!releaseTdpDispatch;n++)await Promise.resolve();assert.equal(typeof releaseTdpDispatch,'function');
 if(boundary==='game-pid')game={...game,pid:202};else if(boundary==='game-birth')game={...game,processCreated:'new-birth'};else ownerValid=false;
 holdTdpDispatch=false;releaseTdpDispatch();await pending;assert.equal(tdpWrites.length,0);
});
await check('原生无标志消费者，60次真实浮动tick没有float-active文件IPC',async()=>{
 await start();for(let n=0;n<60;n++)await step();await runtime.disableFloat();
 markerCost={ticks:60,writes:fileWrites.filter(p=>p.endsWith('float-active')).length,removes:fileRemoves.filter(p=>p.endsWith('float-active')).length};
 assert.deepEqual(markerCost,{ticks:60,writes:0,removes:0});
});
await check('finite CPU selection bounds stale high/unlimited state and rollback even without monitor or floating',()=>{
 for(const bias of [5,25,50,75,100])for(const frequencyMHz of [0,7200])for(const saving of ['none','medium']){
  const bank=controls.defaultContinuousBank('ac');bank.auto.bias=bias;bank.auto.saving=saving;const cpu=controls.automaticCpuControls(bank);
  const state={watts:bank.tdp,frequencyMHz,aggressiveness:100,stable:0,lastDown:0,recoverUntil:0,trial:{at:0,axis:'cpu',watts:bank.tdp,frequencyMHz:7200,aggressiveness:100,fps:60,low:60,needsGain:false}};
  const result=controls.stepContinuousFloat(bank,state,{now:100000,fps:null,low:null,target:60,minimum:2,cpuBusy:null});
  assert(result.frequencyMHz>0&&result.frequencyMHz<=cpu.maxMHz);assert(result.aggressiveness<=cpu.aggressiveness);assert(!result.trial||result.trial.frequencyMHz>0&&result.trial.frequencyMHz<=cpu.maxMHz);
 }
});
// The HUD can be healthy while original game frames are slow. The exception
// consumes only the admitted game receipt and existing Windows CPU deltas.
async function withGuard(run,{bias=65,enabled=true,saving='aggressive',noGame=false,watts=30}={}){
 const originalActivate=yeman.setActiveSchemeForPowerScope,originalPower=floatPower;
 const bank=await start(bias,watts,saving,true,120,undefined,noGame,enabled);
 const snapshot=JSON.stringify(bank),writes=[];
 fps=43;low=32;gpu=50;cpuBusy=15;
 const input={top:{},frame:{},hardware:{}};
 monitorRead=()=>{
  const view=ordinaryMonitorSample();
  Object.assign(view.top,{coreUsage:[3,6,78.5,13],coreUsageTs:now},input.top);
  Object.assign(view.top.displayedFramerate,{source:'pm-game-app',frameCount:43,validUntil:(frameAt??now)+2500},input.frame);
  Object.assign(view.fps,{fps:120,fps1:100},input.hardware);
  return view;
 };
 holdCpu=admission=>{writes.push({at:now,max:admission.maxMHz,current:admission.isCurrent()})};
 try{await run({bank,input,writes});assert.equal(JSON.stringify(bank),snapshot);}
 finally{holdCpu=null;monitorRead=null;yeman.setActiveSchemeForPowerScope=originalActivate;floatPower=originalPower;await runtime.disableFloat();}
}
await check('后台原生推送: 浮动保护仅一次越限，三次间隔五秒回落，不新增采样或修改配置',()=>withGuard(async({bank,writes})=>{
 const reads=monitorReads,demands=monitorDemandOwners,initial=activationPublications.length;
 const policy=controls.automaticCpuControls(bank),t=now+1000;
 runtime.__test.force({frequencyMHz:1800,watts:24,aggressiveness:37});
 await publishMonitor();
 assert.equal(runtime.getFloatInfo().protection?.limitMHz,3800);
 assert.equal(runtime.getFloatInfo().protection?.baseMHz,2300);
 assert.equal(floatCpuReceipts.at(-1).detail.action,'protect-cpu');
 assert.equal(floatCpuReceipts.at(-1).detail.note,'float-protection baseMHz=2300 level=3 reason=deficit ageMs(cpu/fps/gpu)=0/0/0 cmdMs(batch/refresh)=0/0');
 await runtime.reapplyFloat();
 fps=low=60;
 for(let i=1;i<=15;i++){
  await publishMonitor();
  assert.equal(parameterWrites.length,1+Math.floor(i/5));
  if(i===5)assert.equal(runtime.getFloatInfo().protection.returning,true);
 }
 assert.deepEqual(writes.map(w=>[w.at-t,w.max,w.current]),[[0,3800,true],[5000,3300,true],[10000,2800,true],[15000,2300,true]]);
 assert.deepEqual(parameterWrites.map(p=>p.acFreq),[3800,3300,2800,2300]);
 for(const p of parameterWrites){
  assert.deepEqual(p.sides,['ac']);assert.equal(p.acFreq,p.dcFreq);
  const [aggr,min]=({3800:[73,70],3300:[64,60],2800:[55,50],2300:[policy.aggressiveness,policy.minState]})[p.acFreq];
  assert.equal(p.acAggr,aggr);assert.equal(p.acMinState,min);assert.equal(p.acTurbo,policy.turbo);
  assert.equal(p.dcAggr,aggr);assert.equal(p.dcMinState,min);
 }
 assert.equal(activationPublications.length-initial,4);assert.deepEqual(tdpWrites.map(w=>w.requested),[30]);
 assert.equal(runtime.getFloatInfo().protection,undefined);assert.equal(runtime.__test.state().frequencyMHz,2300);
 assert.equal(monitorReads,reads);assert.equal(monitorDemandOwners,demands);
 assert.equal(JSON.stringify(runtime.__test.bank()),JSON.stringify(bank));
}));
await check('浮动保护: 低频联合策略三档随滑块曲线，确认后回显，撤回后恢复全部参数',()=>withGuard(async({input})=>{
 await step();
 assert.equal(runtime.getFloatInfo().protection.aggressiveness,51);
 fps=low=60;
 for(let i=0;i<10;i++)await step();
 assert.equal(runtime.getFloatInfo().protection.aggressiveness,28);
 input.top.thermalThrottleFound=true;input.top.thermalThrottleNow=1;await step();
 assert.deepEqual(parameterWrites.map(p=>[p.acFreq,p.acAggr,p.acMinState,p.acTurbo]),
  [[2700,51,45,false],[2200,42,35,false],[1700,28,20,false],[1200,10,0,false]]);
 assert.equal(runtime.getFloatInfo().protection,undefined);
},{bias:100}));
await check('浮动保护: 各倾向与节能档联合写入不降低既有下限，不改睿频，保留原设置',()=>{
 for(let bias=5;bias<=100;bias+=5)for(const saving of controls.SAVING_LEVELS){
  const b=controls.defaultContinuousBank('ac');Object.assign(b.auto,{bias,saving,floatProtection:true});
  const prev=JSON.stringify(b),c=controls.automaticCpuControls(b);
  for(let level=1;level<=3;level++){
   const limit=c.maxMHz+level*controls.floatProtectionHeadroom(b)/3;
   const p=controls.guardedCpuResponse(b,limit);
   assert(p.minState>=c.minState&&p.minState<=100);assert(p.aggressiveness>=c.aggressiveness&&p.aggressiveness<=100);
   assert.equal(p.turbo,c.turbo);assert.equal(p.maxMHz,limit);
   if(limit>c.maxMHz){
    const match=controls.automaticCpuControls({...b,auto:{...b.auto,bias:Math.max(5,100-5*Math.round((limit-800)/210))}});
    assert.equal(p.aggressiveness,match.aggressiveness);
   }
  }
  assert.equal(JSON.stringify(b),prev);
 }
});
await check('浮动保护: 沿用旧触发，68%忙核即使掉帧也不额外试探，75%仍按旧规则直达',()=>withGuard(async({input})=>{
 input.top.coreUsage=[68,5];fps=43;
 for(let i=0;i<15;i++)await step();
 assert.equal(parameterWrites.length,0);
 input.top.coreUsage=[75,5];await step();
 assert.deepEqual(parameterWrites.map(p=>[p.acFreq,p.acAggr,p.acMinState]),[[2700,51,45]]);
},{bias:100}));
await check('后台原生推送: 浮动保护只对明确选中的核显约束最小状态，不改独显及未知设备',async()=>{
 for(const [name,watts,minimum] of [['iGPU [#0]: AMD Radeon',10,20],['iGPU [#1]: Intel',15,20],['iGPU [#0]: AMD',20,30],['iGPU [#0]: AMD',25,30],['dGPU [#0]: AMD Radeon',15,45],['eGPU [#2]: AMD Radeon',15,45],['AMD Radeon',10,45],['iGPU [#1]: AMD',30,45]]){
  await withGuard(async({input})=>{
   const reads=monitorReads,demands=monitorDemandOwners;
   input.top.gpuName=name;await publishMonitor();
   assert.deepEqual(parameterWrites.map(p=>[p.acFreq,p.acAggr,p.acMinState,p.dcMinState,p.acTurbo]),[[2700,51,minimum,minimum,false]],name);
   for(let n=0;n<30;n++)await publishMonitor();
   assert.equal(parameterWrites.length,1);assert.equal(tdpWrites.length,0);
   assert.equal(monitorReads,reads);assert.equal(monitorDemandOwners,demands);
   fps=low=60;for(let n=0;n<15;n++)await publishMonitor();
   assert.deepEqual(parameterWrites.map(p=>p.acMinState),minimum===20?[20,15,10,0]:minimum===30?[30,25,15,0]:[45,35,20,0]);
  },{bias:100,watts});
 }
});
await check('浮动保护: 核显负载80%限档、低于75%再放宽、90%饱和逐档释放',async()=>{
 for(const watts of [10,15,20,25])await withGuard(async({input})=>{
  input.top.gpuName='iGPU [#0]: AMD Radeon';gpu=80;await step();
  const capped=watts<=15?1700:2200;
  assert.equal(parameterWrites.at(-1).acFreq,capped);
  gpu=75;for(let i=0;i<10;i++)await step();assert.equal(parameterWrites.length,1);
  gpu=74;for(let i=0;i<5;i++)await step();assert.equal(parameterWrites.at(-1).acFreq,2700);
  gpu=88;for(let i=0;i<5;i++)await step();assert.equal(parameterWrites.at(-1).acFreq,2200);
  for(let i=0;i<5;i++)await step();assert.equal(parameterWrites.at(-1).acFreq,capped);
  gpu=90;for(let i=0;i<15;i++)await step();assert.equal(parameterWrites.at(-1).acFreq,1200);
  assert.equal(parameterWrites.at(-1).acMinState,0);assert.equal(tdpWrites.length,0);
 },{bias:100,watts});
});
await check('浮动保护: 核显断流不借缺失加档，恢复后按原门槛升档，换独显不继承',()=>withGuard(async({input})=>{
 input.top.gpuName='iGPU [#0]: AMD';input.top.coreUsage=[90,1];input.top.gpuUsagePct=null;
 for(let n=0;n<15;n++)await step();
 assert.deepEqual(parameterWrites.map(p=>[p.acFreq,p.acMinState]),[[1700,10]]);
 delete input.top.gpuUsagePct;
 for(let n=0;n<5;n++)await step();
 assert.equal(parameterWrites.at(-1).acFreq,2700);
 input.top.gpuName='dGPU [#1]: NVIDIA';await step();
 assert.equal(parameterWrites.at(-1).acFreq,1200);
},{bias:100,watts:15}));
await check('浮动保护: 核显只限制额外下限，原无浮动下限和安全退回不变',()=>withGuard(async({input})=>{
 input.top.gpuName='iGPU [#0]: AMD';gpu=85;await step();
 assert.deepEqual(parameterWrites.map(p=>[p.acFreq,p.acMinState]),[[1700,100]]);
 input.top.thermalThrottleFound=true;input.top.thermalThrottleNow=1;await step();
 assert.equal(parameterWrites.at(-1).acFreq,1200);assert.equal(parameterWrites.at(-1).acMinState,100);
},{bias:100,watts:10,saving:'none'}));
await check('浮动保护: 核显按真实 TDP 回执收紧，不能用请求值或整机瞬时功率抬高下限',()=>withGuard(async({input})=>{
 input.top.gpuName='iGPU [#0]: AMD';gpu=85;acceptedCeiling=15;
 runtime.__test.force({watts:24});await step();
 assert.deepEqual(tdpWrites.map(w=>w.requested),[30]);
 assert.deepEqual(parameterWrites.map(p=>[p.acFreq,p.acMinState]),[[1700,10]]);
 assert.match(floatCpuReceipts.at(-1).detail.note,/apuW=15 gpu=85 min=10/);
},{bias:100}));
await check('浮动保护: 核显同档 TDP 改动只更新一次最小状态，失联恢复原值',()=>withGuard(async({input})=>{
 input.top.gpuName='iGPU [#1]: Intel';await step();
 const edit=await runtime.pauseContinuousFloatForTdpEdit(15);assert(edit);edit.accept(15,15);edit.release();
 for(let n=0;n<16;n++)await step();
 assert.deepEqual(parameterWrites.map(p=>[p.acFreq,p.acMinState]),[[2700,30],[2700,20]]);
 assert.match(floatCpuReceipts.at(-1).detail.note,/reason=apu-min/);
 monitorRead=()=>null;for(let n=0;n<5;n++)await step();
 assert.equal(parameterWrites.at(-1).acFreq,1200);assert.equal(parameterWrites.at(-1).acMinState,0);
},{bias:100,watts:20}));
await check('浮动保护: 日常核显单帧丢失不撤销，连续断流最多保留一档，GPU恢复再升',()=>withGuard(async({input})=>{
 input.top.gpuName='iGPU [#0]: AMD';input.top.coreUsage=[98,1];
 await step();for(let n=0;n<4;n++)await step();
 input.top.gpuUsagePct=null;await step();
 assert.deepEqual(parameterWrites.map(p=>p.acFreq),[2700]);
 for(let n=0;n<11;n++)await step();
 assert.deepEqual(parameterWrites.map(p=>p.acFreq),[2700,2200,1700]);
 delete input.top.gpuUsagePct;for(let n=0;n<5;n++)await step();
 assert.equal(parameterWrites.at(-1).acFreq,2700);
},{bias:100,watts:15,noGame:true}));
await check('浮动保护: 核显保底缺帧但有GPU余量可升二档，GPU过期则回到一档',()=>withGuard(async({input})=>{
 input.top.gpuName='iGPU [#0]: AMD';input.top.coreUsage=[85,9];const read=monitorRead;
 monitorRead=()=>{const v=read();v.top.displayedFramerate=null;return v;};
 for(let n=0;n<10;n++)await step();
 assert.deepEqual(parameterWrites.map(p=>[p.acFreq,p.acMinState]),[[1700,10],[2200,15]]);
 for(let n=0;n<11;n++){input.hardware.hardwareObservedAt=now-1500;await step();}
 assert.deepEqual(parameterWrites.map(p=>p.acFreq),[1700,2200,1700]);
 assert.equal(tdpWrites.length,0);
},{bias:100,watts:15}));
await check('浮动保护: 延迟的 TDP 写入不能让已过期的低帧样本越限',()=>withGuard(async()=>{
 runtime.__test.force({watts:24,frequencyMHz:1800});frameAt=now-500;holdTdp=true;
 let pending;
 try{
  pending=step();
  for(let i=0;i<100&&!releaseTdp;i++)await Promise.resolve();
  assert.equal(typeof releaseTdp,'function');now+=600;holdTdp=false;releaseTdp();await pending;
  assert.deepEqual(tdpWrites.map(w=>w.requested),[30]);assert.equal(parameterWrites.length,0);
  assert.equal(runtime.getFloatInfo().protection,undefined);
 }finally{holdTdp=false;releaseTdp?.();await pending;}
}));
await check('浮动保护: 回落完成后恢复原有节能试降',()=>withGuard(async()=>{
 await step();fps=low=60;
 for(let n=0;n<20;n++)await step();
 assert.deepEqual(parameterWrites.map(p=>p.acFreq),[3800,3300,2800,2300,2200]);
 assert.equal(runtime.__test.state().trial?.axis,'both');assert.equal(runtime.getFloatInfo().protection,undefined);
}));
await check('浮动保护: 持续高压每5秒续约，跨多轮不重写，停摆后不续旧证据',()=>withGuard(async({writes})=>{
 const t=now+1000;
 for(let i=0;i<=120;++i)await step();
 assert.deepEqual(writes.map(w=>[w.at-t,w.max]),[[0,3800]]);
 assert.equal(runtime.__test.state().protection.reviewedAt,t+120000);
 now+=28000;await step();assert.deepEqual(writes.map(w=>w.max),[3800,2300]);
}));
await check('浮动保护: 回落后压力反弹再升档，饱和不续保',()=>withGuard(async({writes,input})=>{
 await step();fps=low=60;
 for(let i=0;i<5;i++)await step();
 fps=43;low=32;for(let i=0;i<5;i++)await step();
 assert.equal(runtime.getFloatInfo().protection.returning,false);
 input.top.gpuUsagePct=99;for(let i=0;i<15;i++)await step();
 assert.deepEqual(writes.map(w=>w.max),[3800,3300,3800,3300,2800,2300]);
}));
await check('浮动保护: 复核瞬间单次低压不降，持续低压分档释放',()=>withGuard(async({writes,input})=>{
 await step();
 for(let i=1;i<=15;i++){input.top.coreUsage=[i===5?40:78];await step();}
 assert.deepEqual(writes.map(w=>w.max),[3800]);
 input.top.coreUsage=[45];for(let i=0;i<15;i++)await step();
 assert.deepEqual(writes.map(w=>w.max),[3800,3300,2800,2300]);
}));
await check('浮动保护: 联合试探撤回，回到原预算而不是设定文件的较大值',()=>withGuard(async()=>{
 fps=low=60;gpu=55;
 for(let n=0;n<8&&!runtime.__test.state().trial;n++)await step();
 assert.equal(runtime.__test.state().trial?.axis,'both');
 fps=43;low=32;await step();
 const state=runtime.__test.state();
 assert.equal(state.trial,null);assert.equal(state.frequencyMHz,3800);assert.equal(state.watts,30);
 assert(tdpWrites.length>=2&&tdpWrites.every(w=>w.requested<=30));assert.equal(state.savingBackoff,true);
}));
await check('浮动保护: 显式关闭、不限、无增量和日常低压力不抬升',async()=>{
 for(const options of [{enabled:false},{bias:0},{bias:5},{noGame:true}]){
  await withGuard(async()=>{
   await step();assert.equal(runtime.getFloatInfo().protection,undefined);
   assert.equal(parameterWrites.length,0);
  },options);
 }
});
await check('浮动保护: 无浮动也保护游戏，GPU 偏好 100 上限 1200→2700，禁用节能试探',()=>withGuard(async()=>{
 await step();assert.equal(runtime.getFloatInfo().protection?.limitMHz,2700);
 fps=low=60;for(let i=0;i<35;i++)await step();
 assert.deepEqual(parameterWrites.map(w=>w.acFreq),[2700,2200,1700,1200]);
 assert(parameterWrites.every(w=>!w.acTurbo));assert.equal(tdpWrites.length,0);
},{bias:100,saving:'none'}));
for(const [noGame,target,saving] of [[true,0,'none'],[true,60,'none'],[true,60,'large'],[false,0,'none']])
 await check('浮动保护: 不依赖帧率或游戏 '+[noGame,target,saving],async()=>{
  const rtss=rtssWrites.length;
  await start(100,30,saving,true,120,undefined,noGame,true,target);
  assert.equal(runtime.getFloatInfo().enabled,true);
  if(noGame)assert.equal(lastDemand.fps,false);
  if(saving==='none')assert.equal(rtssWrites.length,rtss);
  let peak=87,stamp=null,hot=false;
  monitorRead=()=>{
   const view=ordinaryMonitorSample();view.fps=null;view.fpsActive=false;
   Object.assign(view.top,{displayedFramerate:null,coreUsage:[peak,4],coreUsageTs:stamp??now,cpuUsageTs:stamp??now,
    thermalThrottleFound:true,thermalThrottleNow:hot?1:0});
   return view;
  };
  try{
   stamp=now+1000;await step();await step();assert.equal(parameterWrites.length,0);
   stamp=null;await step();assert.equal(runtime.getFloatInfo().protection?.limitMHz,2700);
   peak=20;for(let i=0;i<31;i++)await step();
   assert.deepEqual(parameterWrites.map(w=>w.acFreq),[2700,2200,1700,1200]);assert.equal(tdpWrites.length,0);
   peak=98;hot=true;await step();assert.equal(parameterWrites.length,4);
   hot=false;await step();assert.equal(parameterWrites.at(-1).acFreq,2700);
   monitorRead=()=>null;
   for(let n=1;n<5;n++){await step();assert.equal(parameterWrites.at(-1).acFreq,2700);}
   await step();assert.equal(parameterWrites.at(-1).acFreq,1200);
  }finally{monitorRead=null;await runtime.disableFloat();}
 });
await check('浮动保护: 不误判 GPU 满载、遥测无效、插帧、外部帧源、低忙核和温控',()=>withGuard(async({input})=>{
 const invalid=[
  {top:{gpuUsagePct:90}},{top:{gpuSelectionPresent:false}},{top:{coreUsage:[35.9,8]}},
  {top:{coreUsage:[99,null]}},{top:{coreUsage:[]}},{top:{coreUsageTs:now-4000}},{top:{cpuUsageValid:false}},
  {top:{thermalThrottleFound:true,thermalThrottleNow:1}},{hardware:{hardwareObservedAt:now-3000}},
  {frame:{losslessActive:true}},{frame:{source:'rtss-game-frames'}},{frame:{source:'hwinfo-displayed'}},
  {frame:{fps:57}},{frame:{fps:60,fps1:null}},{frame:{pid:102}},{frame:{processCreated:'234567'}},
 ];
 for(const row of invalid){
  input.top=row.top??{};input.frame=row.frame??{};input.hardware=row.hardware??{};await step();
  assert.equal(runtime.getFloatInfo().protection,undefined,JSON.stringify(row));
 }
 assert(!parameterWrites.some(p=>!p.acFreq||p.acFreq>2300));
}));
await check('浮动保护: 真实掉帧缺 Low 也能抬升，缺 Low 的达标帧不试降',()=>withGuard(async({input})=>{
 input.frame.fps1=null;fps=60;
 for(let n=0;n<5;n++)await step();
 assert.equal(tdpWrites.length,0);assert.equal(parameterWrites.length,0);
 fps=43;await step();assert.equal(runtime.getFloatInfo().protection?.limitMHz,3800);
}));
await check('浮动保护: 热节流、切目标、插帧、PID 换代仍立即撤回',async()=>{
 for(const reason of ['target','thermal','generated','foreign']){
  await withGuard(async({input})=>{
   await step();assert.equal(runtime.getFloatInfo().protection?.limitMHz,3800);
   if(reason==='target')await runtime.setFloatTarget(0,'runtime');
   if(reason==='thermal')Object.assign(input.top,{thermalThrottleFound:true,thermalThrottleNow:1});
   if(reason==='generated')input.frame.losslessActive=true;
   if(reason==='foreign')input.frame.processCreated='834569';
   await step();assert.deepEqual(parameterWrites.map(p=>p.acFreq),[3800,2300],reason);
   assert.equal(runtime.getFloatInfo().protection,undefined);
  });
 }
});
await check('后台原生推送: 浮动保护第3秒断档不撤回，不补读，长断帧仅续保底',async()=>{
 for(const reason of ['lost','low','gpu','gpuAge','core','stale','fps','cpu','periodic','continuous']){
  await withGuard(async({input,writes})=>{
   const reads=monitorReads,demands=monitorDemandOwners,read=monitorRead,t=now+1000;
   let n=0;
   monitorRead=()=>{
    const view=read();
    if(n===3||reason==='periodic'&&n>0&&n%3===0||reason==='continuous'&&n>0){
     if(reason==='lost')return null;
     if(reason==='low')view.top.displayedFramerate.fps1=null;
     if(reason==='gpu')view.top.gpuUsagePct=null;
     if(reason==='gpuAge'||reason==='periodic')view.fps.hardwareObservedAt=now-2100;
     if(reason==='core')view.top.coreUsage=[];
     if(reason==='cpu')view.top.cpuUsageValid=false;
     if(reason==='stale')Object.assign(view.top.displayedFramerate,{observedAt:now-3000,validUntil:now-500});
     if(reason==='fps'||reason==='continuous')view.top.displayedFramerate=null;
    }
    return view;
   };
   for(;n<=22;n++)await publishMonitor();
   assert.deepEqual(writes.map(w=>w.max),reason==='continuous'?[2700,2200]:[2700],reason);
   assert.equal(writes[0].at,t);
   if(reason==='continuous')assert(writes[1].at-t>=5000);
   fps=low=60;monitorRead=read;
   for(let i=0;i<18;i++,n++)await publishMonitor();
   assert.deepEqual(writes.map(w=>w.max),[2700,2200,1700,1200],reason);
   assert.equal(monitorReads,reads);assert.equal(monitorDemandOwners,demands);
   assert.equal(runtime.getFloatInfo().protection,undefined);
  },{bias:100});
 }
});
await check('浮动保护: CPU 超时与持续超功耗校对同拍时优先撤回，后续校对不丢失',()=>withGuard(async({input,writes})=>{
 input.top.tdpW=50;
 await step();await step();
 input.top.coreUsage=[];
 for(let n=0;n<5;n++)await step();
 assert.deepEqual(writes.map(w=>w.max),[3800,2300]);
 assert.equal(tdpWrites.length,0);
 await step();assert.equal(tdpWrites.at(-1)?.requested,30);
}));
await check('浮动保护: 连续缺 CPU 或重复旧时间戳满5秒撤回，FPS 不得续期',async()=>{
 for(const kind of ['null','stale','cores','total']){
  await withGuard(async({input})=>{
   await step();const first=now;
   if(kind==='null')monitorRead=()=>null;
   if(kind==='cores')input.top.coreUsage=[];
   if(kind==='total')input.top.cpuUsageValid=false;
   if(kind==='stale')Object.assign(input.top,{cpuUsageTs:first,coreUsageTs:first});
   for(let n=1;n<5;n++){await step();assert.equal(runtime.getFloatInfo().protection.limitMHz,3800);}
   await step();assert.deepEqual(parameterWrites.map(p=>p.acFreq),[3800,2300]);
   assert.match(floatCpuReceipts.at(-1).detail.note,/cpu-timeout/);
  });
 }
});
await check('浮动保护: 低上限断帧或GPU断档，四次独立CPU中三次繁忙先加500，持续高压再加500，不加TDP',async()=>{
 for(const [bias,base] of [[100,1200],[75,1900],[70,2100]])for(const kind of ['fps','gpu','gpuAge']){
  const first=base+500,second=base+1000;
  await withGuard(async({input,writes})=>{
   const read=monitorRead;
   monitorRead=()=>{
    const view=read();
    if(kind==='fps')view.top.displayedFramerate=null;
    if(kind==='gpu')view.top.gpuUsagePct=null;
    if(kind==='gpuAge')view.fps.hardwareObservedAt=now-2100;
    return view;
   };
   runtime.__test.force({watts:24});
   for(const value of [77,44,81]){input.top.coreUsage=[value,3];await step();}
   assert.equal(writes.length,0);
   Object.assign(input.top,{cpuUsageTs:now,coreUsageTs:now});await step();assert.equal(writes.length,0);
   // Valid low FPS restores the admitted TDP before any floor decision.
   // Missing FPS cannot do that. Neither path may raise TDP on the floor itself.
   assert.deepEqual(tdpWrites.map(w=>w.requested),kind==='fps'?[]:[30],kind);
   const beforeFloor=tdpWrites.length;
   delete input.top.cpuUsageTs;delete input.top.coreUsageTs;await step();
   assert.equal(runtime.getFloatInfo().protection?.limitMHz,first);
   assert.equal(runtime.getFloatInfo().protection?.returning,false);
   assert.match(floatCpuReceipts.at(-1).detail.note,/reason=floor/);
   for(let n=0;n<4;n++)await step();
   assert.deepEqual(writes.map(w=>w.max),[first]);
   await step();assert.deepEqual(writes.map(w=>w.max),[first,second]);
   for(let n=0;n<60;n++)await step();
   assert.deepEqual(writes.map(w=>w.max),[first,second]);
   input.top.coreUsage=[33,9];for(let n=0;n<10;n++)await step();
   assert.deepEqual(writes.map(w=>w.max),[first,second,first,base]);assert.equal(tdpWrites.length,beforeFloor);
  },{bias});
 }
});
await check('浮动保护: 达标、低压力、范围外、GPU饱和、插帧、温控、外部来源和旧包均不保底',async()=>{
 for(const kind of ['healthy','oneGap','cool','highCap','gpu','ls','heat','foreign','external','duplicate','disabled']){
  await withGuard(async({input})=>{
   const read=monitorRead,stamp=now+1000;
   monitorRead=()=>{
    const view=read(),top=view.top;
    if(kind==='oneGap'&&now===stamp+4000)top.displayedFramerate=null;
    else if(kind==='healthy'||kind==='oneGap'){top.gpuUsagePct=null;top.displayedFramerate.fps=60;}
    else if(kind==='ls')top.displayedFramerate.losslessActive=true;
    else if(kind==='foreign')top.displayedFramerate.pid=222;
    else if(kind==='external')top.displayedFramerate.source='hwinfo-displayed';
    else top.displayedFramerate=null;
    if(kind==='cool')top.coreUsage=[30,74];
    if(kind==='gpu')top.gpuUsagePct=90;
    if(kind==='heat')Object.assign(top,{thermalThrottleFound:true,thermalThrottleNow:1});
    if(kind==='duplicate')top.cpuUsageTs=top.coreUsageTs=stamp;
    return view;
   };
   for(let n=0;n<8;n++)await step();
   assert(!parameterWrites.some(p=>p.acFreq>(kind==='highCap'?2300:1200)),kind);
  },{bias:kind==='highCap'?65:100,enabled:kind!=='disabled',saving:'none'});
 }
});
// Drop only the game receipt, not its identity, the underlying CPU samples,
// the selected GPU or the independent HUD in the existing monitor fixture.
function guardFrameGap(){
 const read=monitorRead;let gap=true;
 monitorRead=()=>{const view=read();if(gap)view.top.displayedFramerate=null;return view;};
 return value=>{gap=value;};
}
await check('后台原生推送: 浮动保护保底不因孤立达标反复启停，重新连续两轮达标才撤回',()=>withGuard(async({writes})=>{
 const missing=guardFrameGap(),reads=monitorReads,demands=monitorDemandOwners;
 fps=low=60;
 for(let n=0;n<4;n++)await publishMonitor();
 const start=now;
 for(let n=1;n<=25;n++){missing(n%5!==0);await publishMonitor();}
 assert.deepEqual(writes.map(w=>w.max),[1700]);
 missing(true);await publishMonitor();missing(false);
 for(let n=0;n<8;n++)await publishMonitor();
 assert.deepEqual(writes.map(w=>w.max),[1700]);
 await publishMonitor();
 assert.deepEqual(writes.map(w=>[w.max,w.at-start]),[[1700,0],[1200,35000]]);
 assert.match(floatCpuReceipts.at(-1).detail.note,/reason=recovered/);
 assert.equal(tdpWrites.length,0);assert.equal(monitorReads,reads);assert.equal(monitorDemandOwners,demands);
}, {bias:100}));
await check('浮动保护: 保底达标确认中低压、饱和、温控和 CPU 丢失不受延迟，重复帧不算新确认',async()=>{
 for(const reason of ['cpu-low','gpu-busy','thermal','cpu-timeout','duplicate','rebound','gap-no-cpu'])await withGuard(async({input})=>{
  const missing=guardFrameGap();fps=low=60;
  for(let n=0;n<4;n++)await step();
  missing(false);for(let n=0;n<5;n++)await step();
  assert.equal(parameterWrites.length,1);
  if(reason==='cpu-low')input.top.coreUsage=[33];
  if(reason==='gpu-busy')gpu=91;
  if(reason==='thermal')Object.assign(input.top,{thermalThrottleFound:true,thermalThrottleNow:1});
  if(reason==='cpu-timeout')input.top.coreUsage=[];
  if(reason==='duplicate')frameAt=now;
  if(reason==='rebound'){fps=43;low=32;await step();fps=low=60;}
  if(reason==='gap-no-cpu'){input.top.coreUsage=[];missing(true);await step();missing(false);input.top.coreUsage=[78];}
  const ticks=reason==='thermal'?1:['rebound','gap-no-cpu'].includes(reason)?4:5;
  for(let n=0;n<ticks;n++)await step();
  if(reason==='duplicate'||reason==='rebound'||reason==='gap-no-cpu'){assert.deepEqual(parameterWrites.map(p=>p.acFreq),[1700]);return;}
  assert.deepEqual(parameterWrites.map(p=>p.acFreq),[1700,1200],reason);
  assert(floatCpuReceipts.at(-1).detail.note.includes('reason='+reason));
 },{bias:100});
});
await check('后台原生推送: 浮动保护中频四取三只补一档，按倾向调积极性，不强拉最低状态或加 TDP',async()=>{
 for(const [bias,base,lifted,watts,saving,min] of [[65,2300,2800,30,'aggressive',10],[50,2900,3400,30,'aggressive',10],
   [45,3100,3400,15,'small',30],[40,3300,3600,55,'aggressive',10],[35,3500,3800,30,'medium',30],[40,3300,3600,30,'none',100]]){
  await withGuard(async({input,bank})=>{
   guardFrameGap();gpu=42;input.top.gpuName='iGPU [#0]: AMD Radeon';const reads=monitorReads,demands=monitorDemandOwners;
   for(const peak of [80,65,82]){input.top.coreUsage=[2,peak];await publishMonitor();}
   assert.equal(parameterWrites.length,0);
   input.top.coreUsage=[99,1];await publishMonitor();
   const state=runtime.__test.state(),g=state.protection;
   assert.equal(g?.baseMHz,base);assert.equal(g.floor,true);assert.equal(g.level,1);
   assert.equal(controls.floatProtectionMHz(bank,g,now),lifted);
   for(const bad of [{level:2},{floorGpuName:undefined},{floorGpuAt:undefined},{floorGpuAt:now-5000},{floorGpuAt:now+1}])
    assert.equal(controls.floatProtectionMHz(bank,{...g,...bad},now),null);
   const expected=controls.guardedCpuResponse(bank,lifted);
   gpu=79;for(let n=0;n<35;n++)await publishMonitor();
   assert.deepEqual(parameterWrites.map(p=>[p.acFreq,p.acAggr,p.acMinState,p.acTurbo]),[[lifted,expected.aggressiveness,min,expected.turbo]]);
   assert.equal(runtime.__test.state().protection.reviewedAt,now);assert.equal(tdpWrites.length,0);
   assert.equal(monitorReads,reads);assert.equal(monitorDemandOwners,demands);
   gpu=80;for(let n=0;n<5;n++)await publishMonitor();
   assert.deepEqual(parameterWrites.map(p=>p.acFreq),[lifted,base]);
   assert.match(floatCpuReceipts.at(-1).detail.note,/reason=gpu-busy/);
  },{bias,watts,saving});
 }
});
await check('浮动保护: 保底提速后的忙核自然回落不造成自激循环，持续真低压仍按五秒释放',async()=>{
 // Synthetic feedback, not an inference about the actual Win5 clock.
 for(const [bias,base,lift,settled] of [[100,1200,1700,59],[65,2300,2800,67],[50,2900,3400,71],[40,3300,3600,74]])
  await withGuard(async({input,writes})=>{
   guardFrameGap();input.top.gpuName='iGPU [#0]: AMD';gpu=42;
   for(let n=0;n<64;n++){
    input.top.coreUsage=[runtime.getFloatInfo().protection?settled:83,8];await step();
   }
   assert.deepEqual(writes.map(w=>w.max),[lift]);
   input.top.coreUsage=[33,8];
   for(let n=0;n<5;n++)await step();
   assert.deepEqual(writes.map(w=>w.max),[lift,base]);assert.equal(tdpWrites.length,0);
   assert.match(floatCpuReceipts.at(-1).detail.note,/reason=cpu-low/);
  },{bias});
});
await check('浮动保护: 中频无确认余量、压力不足、跨窗口或高于3500不保底',async()=>{
 for(const reason of ['busy','unselected','stale','no-gpu','deficit-no-gpu','cool','repeat','lost','switch','higher','other','thermal','off']){
  await withGuard(async({input,bank})=>{
   if(reason!=='deficit-no-gpu'&&reason!=='other')guardFrameGap();
   const base=controls.automaticCpuControls(bank).maxMHz;
   input.top.coreUsage=[reason==='cool'?79.9:96,1];
   if(reason==='busy')gpu=75;
   if(reason==='unselected')input.top.gpuSelectionPresent=false;
   if(reason==='stale')input.hardware.hardwareObservedAt=now-2000;
   if(reason==='no-gpu'||reason==='deficit-no-gpu')input.top.gpuUsagePct=null;
   if(reason==='repeat')input.top.coreUsageTs=input.top.cpuUsageTs=now+1000;
   if(reason==='other')input.frame.source='hwinfo-displayed';
   if(reason==='thermal')Object.assign(input.top,{thermalThrottleFound:true,thermalThrottleNow:1});
   for(let n=0;n<9;n++){
    if(reason==='lost')input.top.gpuUsagePct=n%4===3?null:50;
    if(reason==='switch')input.top.gpuName='iGPU [#'+(n%2)+']: AMD';
    await step();
   }
   assert.equal(runtime.getFloatInfo().protection,undefined,reason);assert(!parameterWrites.some(p=>p.acFreq>base),reason);
  },{bias:reason==='higher'?30:50,enabled:reason!=='off',saving:'none'});
 }
});
await check('浮动保护: 中频保底丢一次 GPU 不退，五秒失联或持续低压恢复，旧证据不续约',async()=>{
 for(const reason of ['gpu-timeout','cpu-low'])await withGuard(async({input})=>{
  guardFrameGap();input.top.coreUsage=[91];input.top.gpuName='iGPU [#0]: AMD';
  for(let n=0;n<8;n++)await step();
  input.top.gpuUsagePct=null;await step();delete input.top.gpuUsagePct;await step();
  assert.deepEqual(parameterWrites.map(p=>p.acFreq),[3400]);
  if(reason==='gpu-timeout')input.hardware.hardwareObservedAt=now;
  else input.top.coreUsage=[64];
  for(let n=0;n<4;n++)await step();
  assert.equal(parameterWrites.length,1);
  await step();assert.equal(parameterWrites.at(-1).acFreq,2900);
  assert(floatCpuReceipts.at(-1).detail.note.includes('reason='+reason));
 },{bias:50});
});
await check('浮动保护: 中频不跨 TDP 编辑借三票，末次负载已低不抢升，切换选中显卡即还原',()=>withGuard(async({input})=>{
 guardFrameGap();input.top.gpuName='iGPU [#0]: A';input.top.coreUsage=[85];
 for(let n=0;n<3;n++)await step();
 const edit=await runtime.pauseContinuousFloatForTdpEdit(25);assert(edit);edit.accept(25,25);edit.release();
 for(let n=0;n<3;n++)await step();
 input.top.coreUsage=[45];await step();assert.equal(parameterWrites.length,0);
 // The original six-second missing-data correction is due BEFORE this
 // guard. It must use the edited target, with no extra write on lift/exit.
 assert.deepEqual(tdpWrites.map(w=>[w.requested,w.at]),[[25,now]]);
 input.top.coreUsage=[80];await step();
 assert.deepEqual(parameterWrites.map(p=>p.acFreq),[3600]);
 input.top.gpuName='iGPU [#1]: B';await step();
 assert.deepEqual(parameterWrites.map(p=>p.acFreq),[3600,3300]);assert.deepEqual(tdpWrites.map(w=>w.requested),[25]);
},{bias:40}));
await check('浮动保护: 中频保底无真实压力不借切档加码，足够的原帧证据仍可升满，回落重验小档',async()=>{
 for(const watts of [15,55])await withGuard(async({input})=>{
  const missing=guardFrameGap();input.top.coreUsage=[92];input.top.gpuName='iGPU [#0]: AMD';
  for(let n=0;n<4;n++)await step();missing(false);
  for(let n=0;n<5;n++){input.top.coreUsage=[n===4?74:82];await step();}
  assert.deepEqual(parameterWrites.map(p=>p.acFreq),[3600]);
  input.top.coreUsage=[84];gpu=watts===15?85:50;
  for(let n=0;n<5;n++)await step();
  assert.equal(parameterWrites.at(-1).acFreq,watts===15?3800:4800);
  assert.equal(floatCpuReceipts.at(-1).detail.action,'protect-cpu');
  missing(true);gpu=45;
  for(let n=0;n<16;n++)await step();
  assert.deepEqual(parameterWrites.map(p=>p.acFreq),watts===15?[3600,3800,3600]:[3600,4800,4300,3600]);
  assert.equal(parameterWrites.at(-1).acMinState,10);assert.equal(tdpWrites.length,0);
  assert.equal(runtime.__test.state().protection.floor,true);
 },{bias:40,watts});
});
await check('浮动保护: 只走原生当前方案刷新，保留供电和批次身份，按命令分段记时',()=>withGuard(async()=>{
 const read=yeman.getActiveScheme,calls=[];let reads=0;
 try{
  yeman.getActiveScheme=async()=>{reads++;return 'unexpected';};
  holdCpu=()=>{now+=31;};
  yeman.setActiveSchemeForPowerScope=async(guid,scope,revision,refresh,id)=>{calls.push([guid,revision,refresh,id]);now+=1094;};
  await step();
  assert.deepEqual(calls,[['fixture',floatPower.publicationRevision,true,345]]);assert.equal(reads,0);
  assert.equal(runtime.getFloatInfo().protection.limitMHz,3800);
  assert.match(floatCpuReceipts.at(-1).detail.note,/cmdMs\(batch\/refresh\)=31\/1094$/);
  assert.equal(runtime.__test.state().protection.changedAt,now);
 }finally{yeman.getActiveScheme=read;}
}));
await check('浮动保护: 激活未确认不冒成功，不重试越限，五秒后只恢复基线',()=>withGuard(async()=>{
 const activate=yeman.setActiveSchemeForPowerScope;
 yeman.setActiveSchemeForPowerScope=async()=>{throw Error('not acknowledged')};
 await step();assert.equal(runtime.getFloatInfo().protection,undefined);
 assert.equal(floatCpuReceipts.at(-1).detail.activationReceipt,'unconfirmed');
 for(let n=0;n<4;n++)await step();assert.equal(parameterWrites.length,1);
 await step();assert.equal(parameterWrites.at(-1).acFreq,2300);
 yeman.setActiveSchemeForPowerScope=activate;
 for(let n=0;n<6;n++)await step();assert.deepEqual(parameterWrites.map(p=>p.acFreq),[3800,2300,2300]);
 assert.equal(runtime.getFloatInfo().protection,undefined);
}));
await check('浮动保护: 同 PID 换代和挂起期间撤权，不发布成功或晚到激活',async()=>{
 for(const reason of ['birth','power','off'])await withGuard(async()=>{
  const count=activationPublications.length;
  let current;
  holdCpu=admission=>{
   if(reason==='birth')game={...game,processCreated:'different'};
   if(reason==='power')floatPower={...floatPower,notificationPending:true,publicationRevision:floatPower.publicationRevision+1};
   if(reason==='off')ownerValid=false;
   current=admission.isCurrent();
  };
  await step();assert.equal(current,false);assert.equal(activationPublications.length,count);
  assert.equal(runtime.getFloatInfo().protection,undefined);await runtime.disableFloat();await step();assert.equal(parameterWrites.length,1);
 });
});
await check('浮动保护: 不改变原睿频选择，有限上限和无效级别在派发前再次验证',async()=>{
 for(const bias of [10,65,85,100])await withGuard(async({bank})=>{
  const cpu=controls.automaticCpuControls(bank);await step();const g=runtime.__test.state().protection;
  assert(g);assert.equal(parameterWrites[0].acTurbo,cpu.turbo);assert(parameterWrites[0].acFreq>cpu.maxMHz&&parameterWrites[0].acFreq<=Math.min(5000,cpu.maxMHz+1500));
  for(const bad of [{level:4},{level:1.5},{baseMHz:0},{target:0},{triggerUntil:NaN},{triggerUntil:now+2001},{startedAt:now-25000},{changedAt:now+1}])
   assert.equal(controls.floatProtectionMHz(bank,{...g,...bad},now),null);
  for(const changed of [{mode:'manual'},{cpuValid:false},{tdpValid:false},{auto:{...bank.auto,floatProtection:false}}])
   assert.equal(controls.floatProtectionMHz({...bank,...changed},g,now),null);
 },{bias});
});
await runtime.disableFloat();
const record={pass:cases.length>0&&cases.every(c=>c.pass),count:cases.length,cases,markerCost,selection:filter??'all',notRun,scope:'Actual controller and resident tick; virtual clock and memory-only hardware; no现场 changes'};
record.decoderScope=decoderScope?{...decoderScope,decodedPackets}:null;
record.sources=Object.fromEntries(evaluatedInputs);record.fixtureSha256=crypto.createHash('sha256').update(fs.readFileSync(fileURLToPath(import.meta.url))).digest('hex');record.nodeSha256=crypto.createHash('sha256').update(fs.readFileSync(process.execPath)).digest('hex');
console.log(JSON.stringify(record,null,2));if(!record.pass)process.exitCode=1;
}
