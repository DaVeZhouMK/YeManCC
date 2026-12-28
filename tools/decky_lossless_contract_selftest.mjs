// Execute the production host -> relay -> mirror adapter -> original owner.
// Only in-memory file/process/window boundaries are installed; no real settings IO.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
// Register callbacks before fixture imports so invalid exact selections have no side effects.
const gamePath='C:\\Games\\Game.exe',target={pid:101,processCreated:'123456789',path:gamePath};
const results=[],registered=[],flush=async()=>{for(let i=0;i<400;i++)await Promise.resolve();};
async function check(name,run){registered.push({name,run});}
function deferred(){let resolve;const promise=new Promise(yes=>{resolve=yes;});return {promise,resolve};}
function assertInert(f){const s=f.stats();assert.equal(s.realFilesWritten,0);assert.equal(s.realProcessesStarted,0);assert.equal(s.physicalHardwareWrites,0);}
await check('Xbox UIA unavailable: original owner does not falsely confirm scaling when UIA is unavailable',async()=>{
 const f=createOriginalLosslessMemoryOwner({uiReadable:false});
 const on=await f.owner.setLosslessScalingEnabled(gamePath,true,()=>{},target);
 assert.equal(on.confirmed,false);assert.equal(on.runtimeConfirmed,null);assert.match(on.notice,/配置已开启.*实际插帧.*待确认/);
 const state=await f.owner.getLosslessGameState(gamePath);
 assert.equal(state.configuredEnabled,true);assert.equal(state.running,true);assert.equal(state.enabled,null);assert.equal(state.controlAvailable,true);
 const off=await f.owner.setLosslessScalingEnabled(gamePath,false,()=>{},target);
 assert.equal(off.confirmed,true);assert.equal(off.runtimeConfirmed,false);assert.equal(f.stats().running,false);assert.equal(f.stats().profilePresent,true);assert.equal(f.stats().profileEnabled,false);
 assert.match(f.readMemoryXml(),/<Unknown>retained<\/Unknown>/);assert.match(off.notice,/参数已保留/);
 assert.equal(f.stats().events.filter(e=>e==='original-launch').length,1);assert.equal(f.stats().events.filter(e=>e==='original-normal-close').length,1);
 assert.equal(f.stats().memoryProfileWrites,1);assert.deepEqual(f.stats().returnTargets,[]);assertInert(f);
});
await check('valid XML without Profile can be enabled then precisely disabled through original owner',async()=>{
 const f=createOriginalLosslessMemoryOwner({withProfile:false,uiReadable:false});
 const initial=await f.owner.getLosslessGameState(gamePath);assert.equal(initial.profile,null);assert.equal(initial.controlAvailable,true);assert.equal(initial.configuredEnabled,false);
 const on=await f.owner.setLosslessScalingEnabled(gamePath,true);assert.equal(on.confirmed,false);assert.equal(on.runtimeConfirmed,null);assert.equal(f.stats().profilePresent,true);
 const off=await f.owner.setLosslessScalingEnabled(gamePath,false);assert.equal(off.confirmed,true);assert.equal(f.stats().running,false);assert.equal(f.stats().profilePresent,true);assert.equal(f.stats().profileEnabled,false);assert.equal(f.stats().memoryProfileWrites,2);assertInert(f);
});
// The green lamp proves liveness, not permission to close for a profile write.
function unreadableStart(recover,options={}){
 let reads=0;
 const f=createOriginalLosslessMemoryOwner({initialRunning:true,withProfile:false,clock:{setTimeout:fn=>queueMicrotask(fn)},...options,initialization({api}){
  const detect=api.losslessRuntime.detect;
  api.losslessRuntime.detect=async()=>{
   const r=await detect();
   return recover(++reads,r,api);
  };
 }});
 return {f,reads:()=>reads};
}
const unknownButton=r=>({...r,readable:false,button:'',status:'',reason:'scaling-state-unavailable'});
await check('shared start recovers an unreadable idle instance once, including a disabled custom profile',async()=>{
 for(const existing of [false,true]){
  const {f}=unreadableStart((i,r)=>i<3?unknownButton(r):r,existing?{settingsXml:'<Settings><GameProfiles><Profile><Title>Custom</Title><Path>C:\\Games\\Game.exe</Path><AutoScale>false</AutoScale><HdrSupport>true</HdrSupport></Profile></GameProfiles></Settings>'}:{});
  const result=await f.owner.setLosslessScalingEnabled(gamePath,true,()=>{},target);
  assert.equal(result.confirmed,true);
  const s=f.stats();assert.equal(s.memoryProfileWrites,1);assert.equal(s.profileEnabled,true);
  for(const event of ['original-normal-close','original-launch','native-ensure-scaling'])assert.equal(s.events.filter(e=>e===event).length,1,event);
  if(existing)assert.match(f.readMemoryXml(),/<HdrSupport>true<\/HdrSupport>/);
  assertInert(f);
 }
});
await check('profile retry refuses a changed instance, countdown, other game or persistent unknown without side effects',async()=>{
 for(const change of [{pid:99},{processCreated:'222'},{path:'D:\\other\\LosslessScaling.exe'},{known:false},{running:false},{button:'3'},{button:'取消缩放'},null]){
  const {f,reads}=unreadableStart((i,r)=>i===1||!change?unknownButton(r):{...r,...change});
  await assert.rejects(f.owner.setLosslessScalingEnabled(gamePath,true),/不可读|变化|另一 EXE|未确认/);
  assert.equal(reads(),change?2:3);
  const s=f.stats();assert.equal(s.running,true);assert.equal(s.profileXmlUnchanged,true);assert.equal(s.memoryProfileWrites,0);assert.deepEqual(s.events,[]);assertInert(f);
 }
});
await check('Y start on a green lamp recovers without a second click or shows the same safe exit hint',async()=>{
 for(const recover of [false,true]){
  const {f}=unreadableStart((i,r)=>recover&&i>=3?r:unknownButton(r));
  const ui=createLosslessTopActions(f,{...target,name:'Game'});
  try{
   await ui.refresh();const button=ui.find('lossless-scaling');
   assert.equal(button.props.disabled,false);assert.match(ui.text(button),/插帧启动/);
   button.props.onClick();await flush();await ui.refresh();
   const s=f.stats();assert.equal(s.memoryProfileWrites,Number(recover));
   assert.equal(s.events.filter(e=>e==='native-ensure-scaling').length,Number(recover));
   if(recover)assert.match(ui.text(ui.find('lossless-scaling')),/插帧停止/);
   else assert.ok(ui.events.some(e=>e[0]==='status'&&/不可读.*退出/.test(e[1].error)));
   assertInert(f);
  }finally{ui.stop();}
 }
});
await check('a newer countdown revokes the recovered idle proof before close',async()=>{
 const {f}=unreadableStart((i,r,api)=>{
  if(i===1)return unknownButton(r);
  if(i===2){
   const read=api.proc.identity;
   api.proc.identity=async pid=>{f.setObservedRuntime({button:'3'});return read(pid);};
  }
  return r;
 });
 await assert.rejects(f.owner.setLosslessScalingEnabled(gamePath,true),/状态已变化/);
 assert.deepEqual(f.stats().events,[]);assert.equal(f.stats().memoryProfileWrites,0);assertInert(f);
});
await check('profile recovery checks cancellation and process birth at the close boundary',async()=>{
 for(const cancel of [false,true]){
  let retired=false;
  const {f}=unreadableStart((i,r,api)=>{
   if(i===1)return unknownButton(r);
   retired=cancel;
   const read=api.proc.identity;
   api.proc.identity=async pid=>({...await read(pid),processCreated:'777'});
   return r;
  });
  await assert.rejects(f.owner.setLosslessScalingEnabled(gamePath,true,()=>{if(retired)throw Error('retired');}),cancel?/retired/:/身份已变化/);
  assert.deepEqual(f.stats().events,[]);assert.equal(f.stats().memoryProfileWrites,0);assertInert(f);
 }
});
await check('Decky start recovers on a fresh idle receipt, or reports the specific unreadable state without replay',async()=>{
 for(const recover of [false,true]){
  const {f}=unreadableStart((i,r)=>recover&&i>=3?r:unknownButton(r));
  const host=await hostFixture({losslessOwner:f});
  try{
   const snapshot=await host.read(),reply=await host.set('on',snapshot);
   assert.equal(reply.ok,recover);
   if(recover){assert.equal(reply.result.applied,true);assert.equal(reply.result.pending,false);}
   else assert.match(reply.error,/不可读.*退出/);
   const s=f.stats();assert.equal(s.events.filter(e=>e==='original-normal-close').length,Number(recover));assert.equal(s.memoryProfileWrites,Number(recover));assertInert(f);
  }finally{host.stop();}
 }
});
await check('Steam unreadable resident needs a second explicit start in both Y and Decky',async()=>{
 for(const decky of [false,true]){
  let now=1000,started=false;
  const root='S:\\Steam',exe=root+'\\steamapps\\common\\Lossless Scaling\\LosslessScaling.exe';
  const f=createOriginalLosslessMemoryOwner({initialRunning:true,withProfile:false,expectedExe:exe,
   clock:{setTimeout:fn=>queueMicrotask(fn),Date:{now:()=>now}},
   initialization({api,files}){
    files.set(root+'\\steamapps\\appmanifest_993090.acf','"appid" "993090" "StateFlags" "4" "installdir" "Lossless Scaling"');
    api.steamInformation={installationRoots:async()=>[root]};
    const rt=api.losslessRuntime,detect=rt.detect,launch=rt.ensureRunning;
    rt.detect=async()=>{const r=await detect();return started||!r.running?r:unknownButton(r)};
    rt.observe=async()=>({ok:false,button:'',status:''});
    rt.ensureRunning=async p=>{assert.equal(p,exe);started=true;return launch(p)};
   }});
  const ui=decky?await hostFixture({losslessOwner:f,steamRecovery:true}):createLosslessTopActions(f,{...target,name:'Game'});
  try{
   if(decky)assert.match((await ui.set('on',await ui.read())).error,/30 秒.*重启/);
   else {
    await ui.refresh();ui.find('lossless-scaling').props.onClick();await flush();await ui.refresh();
    assert.ok(ui.events.some(e=>e[0]==='status'&&/30 秒.*重启/.test(e[1].error)));
   }
   assert.deepEqual(f.stats().events,[]);assert.equal(f.stats().memoryProfileWrites,0);
   now+=2000;
   if(decky)assert.equal((await ui.set('on',await ui.read())).result.applied,true);
   else {ui.find('lossless-scaling').props.onClick();await flush();await ui.refresh();}
   assert.deepEqual(f.stats().events,['original-normal-close','original-launch','native-ensure-scaling']);
   assert.equal(f.stats().memoryProfileWrites,1);assertInert(f);
  }finally{ui.stop();}
 }
});
await check('unknown runtime without current owner proof refuses to close or write',async()=>{
 const f=createOriginalLosslessMemoryOwner({initialRunning:true,uiReadable:false});
 await assert.rejects(f.owner.setLosslessScalingEnabled(gamePath,false),/状态|未确认|不可读/);
 assert.equal(f.stats().running,true);assert.equal(f.stats().profileXmlUnchanged,true);assert.equal(f.stats().memoryProfileWrites,0);assert.ok(!f.stats().events.includes('original-normal-close'));assertInert(f);
});
await check('PID or birth replacement invalidates ownership before unknown-runtime off',async()=>{
 for(const replacement of [{pid:72},{processCreated:'new-birth'}]){
  const f=createOriginalLosslessMemoryOwner({uiReadable:false});await f.owner.setLosslessScalingEnabled(gamePath,true);f.replaceProcess(replacement);
  await assert.rejects(f.owner.setLosslessScalingEnabled(gamePath,false),/状态|未确认|不可读/);assert.equal(f.stats().running,true);assert.equal(f.stats().memoryProfileWrites,0);assertInert(f);
 }
});
await check('normal-close failure cannot delete configuration or claim success',async()=>{
 const f=createOriginalLosslessMemoryOwner({uiReadable:false});await f.owner.setLosslessScalingEnabled(gamePath,true);f.setCloseDenied(true);
 await assert.rejects(f.owner.setLosslessScalingEnabled(gamePath,false),/normal close refused/);assert.equal(f.stats().running,true);assert.equal(f.stats().profilePresent,true);assert.equal(f.stats().memoryProfileWrites,0);assertInert(f);
});
await check('launch refusal preserves configured ON while keeping process and actual runtime OFF',async()=>{
 const f=createOriginalLosslessMemoryOwner({uiReadable:false});f.setLaunchDenied(true);await assert.rejects(f.owner.setLosslessScalingEnabled(gamePath,true),/启动|失败/);
 const state=await f.owner.getLosslessGameState(gamePath);assert.equal(state.configuredEnabled,true);assert.equal(state.running,false);assert.equal(state.enabled,false);assert.equal(f.stats().memoryProfileWrites,0);assertInert(f);
});
const runId='b'.repeat(32),peer={connection:'7',runId,connected:true};
async function hostFixture(options={}){
 const host=await createMirrorHostFixture({scopedAudioPower:!!options.losslessOwner,...options});host.ready();let sequence=0;
 host.read=async()=>{host.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'snapshot',runId}});await flush();return host.replies.filter(r=>r.message.type==='snapshot').at(-1)?.message.snapshot;};
 host.set=async(value,snapshot)=>{sequence++;const before=host.replies.length,s=snapshot??await host.read();
  host.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'game.setField',runId,id:'lossless:'+sequence,clientId:'lossless',sequence,generation:s.generation,revision:s.revision,identity:s.game.identity,args:{field:'losslessScaling',value}}});
  await flush();if(options.steamRecovery)await flush();return host.replies.slice(before).find(r=>r.message.type==='reply')?.message;
 };return host;
}
await check('production host success reply and field agree while actual runtime stays unknown',async()=>{
 const owner=createOriginalLosslessMemoryOwner({uiReadable:false}),host=await hostFixture({losslessOwner:owner});
 try{
  const initial=await host.read();assert.equal(initial.game.fields.losslessScaling.supported,true);assert.equal(initial.game.fields.losslessScaling.value,'off');
  const on=await host.set('on',initial);assert.equal(on.ok,true);assert.equal(on.result.applied,false);assert.equal(on.result.pending,false);assert.match(on.notice,/配置已开启.*实际插帧.*待确认/);
  const enabled=await host.read();assert.equal(enabled.game.fields.losslessScaling.value,'unknown');assert.equal(enabled.game.fields.losslessScaling.supported,true);assert.equal(enabled.notice,'');assert.equal(enabled.losslessProgram.known,true);assert.equal(enabled.losslessProgram.running,true);
  const off=await host.set('off',enabled);assert.equal(off.ok,true);assert.equal(off.result.applied,true);assert.equal(off.result.pending,false);assert.match(off.notice,/参数已保留/);
  const disabled=await host.read();assert.equal(disabled.game.fields.losslessScaling.value,'off');assert.equal(disabled.game.fields.losslessScaling.supported,true);assert.doesNotMatch(disabled.notice,/配置正在读取/);
  assert.equal(owner.stats().profilePresent,true);assert.equal(owner.stats().profileEnabled,false);assert.equal(owner.stats().running,false);assert.equal(owner.stats().returnTargets.length,0);assertInert(owner);
 }finally{host.stop();assert.equal(host.observerStats().ipc,0);}
});
await check('configured profile with LS exited displays OFF and still permits explicit idempotent cleanup',async()=>{
 const owner=createOriginalLosslessMemoryOwner({uiReadable:false}),host=await hostFixture({losslessOwner:owner});
 try{
  const state=await owner.owner.getLosslessGameState(gamePath);assert.equal(state.running,false);assert.equal(state.configuredEnabled,true);assert.equal(state.enabled,false);
  const initial=await host.read();assert.equal(initial.game.fields.losslessScaling.value,'off');assert.equal(initial.game.fields.losslessScaling.supported,true);
  const off=await host.set('off',initial);assert.equal(off.ok,true);assert.equal(off.result.applied,true);assert.equal(off.result.pending,false);assert.match(off.notice,/参数已保留/);
  const updated=await host.read();assert.equal(updated.game.fields.losslessScaling.value,'off');assert.equal(updated.game.fields.losslessScaling.supported,true);
  assert.equal(owner.stats().profilePresent,true);assert.equal(owner.stats().profileEnabled,false);assert.equal(owner.stats().memoryProfileWrites,1);assert.ok(!owner.stats().events.includes('original-normal-close'));assert.ok(!owner.stats().events.includes('original-launch'));assertInert(owner);
 }finally{host.stop();}
});
await check('production host valid no-Profile document exposes a live OFF toggle without fake reading notice',async()=>{
 const owner=createOriginalLosslessMemoryOwner({withProfile:false,uiReadable:false}),host=await hostFixture({losslessOwner:owner});
 try{const initial=await host.read();assert.equal(initial.game.fields.losslessScaling.supported,true);assert.equal(initial.game.fields.losslessScaling.value,'off');assert.doesNotMatch(initial.notice,/配置正在读取/);const on=await host.set('on',initial);assert.equal(on.ok,true);assert.equal((await host.read()).game.fields.losslessScaling.value,'unknown');assertInert(owner);}finally{host.stop();}
});
await check('production host retains same-key value during pending observation and disables only that field',async()=>{
 const pending=deferred();let hold=false;const host=await hostFixture({readHooks:{lossless:async()=>{if(hold)await pending.promise;}}});
 try{
  Object.assign(host.state.lossless,{configuredEnabled:true,running:true,enabled:null,controlAvailable:true});const first=await host.read();assert.equal(first.game.fields.losslessScaling.value,'unknown');assert.equal(first.game.fields.losslessScaling.supported,true);
  hold=true;const refreshing=await host.read();assert.equal(refreshing.game.fields.losslessScaling.value,'unknown');assert.equal(refreshing.game.fields.losslessScaling.supported,false);assert.equal(refreshing.ready,true);assert.equal(refreshing.actions.performance,true);
  Object.assign(host.state.lossless,{configuredEnabled:false,running:false,enabled:false});hold=false;pending.resolve();await flush();const updated=await host.read();assert.equal(updated.game.fields.losslessScaling.value,'off');assert.equal(updated.game.fields.losslessScaling.supported,true);
 }finally{pending.resolve();host.stop();}
});
await check('production host drops previous game and power-stage cached display immediately',async()=>{
 for(const transition of ['game','power']){
  const pending=deferred();let hold=false;const host=await hostFixture({readHooks:{lossless:async()=>{if(hold)await pending.promise;}}});
  try{
   Object.assign(host.state.lossless,{configuredEnabled:true,running:true,enabled:null,controlAvailable:true});const initial=await host.read();hold=true;
   if(transition==='game'){host.state.game={...host.state.game,pid:102,processCreated:'new',path:'C:/Games/Other.exe'};host.gameChanged();}
   else{host.state.power.phase='suspending';host.state.power.hardwareWritesAllowed=false;host.powerChanged(true);}
   const snapshot=await host.read();assert.equal(snapshot.game.fields.losslessScaling.value,'unknown');
   if(transition==='game')assert.equal(snapshot.game.fields.losslessScaling.supported,false);
   else{
    // Native-not-ready retains same-game display, never write admissions.
    assert.equal(snapshot.ready,false);assert.equal(snapshot.actions.game,false);
    const denied=await host.set('off',initial);assert.equal(denied.ok,false);
    assert.match(denied.error,/状态已变化|状态正在恢复|电源状态尚未就绪/);
    assert.equal(snapshot.gameAdmission,undefined);assert.equal(snapshot.controlAdmission,undefined);
   }
  }finally{pending.resolve();host.stop();await flush();}
 }
});

await check('production mirror reports a manually running unbound instance without claiming scaling or writing rules',async()=>{
 const owner=createOriginalLosslessMemoryOwner({initialRunning:true,withProfile:false,uiReadable:false}),host=await hostFixture({losslessOwner:owner});
 try{const snapshot=await host.read();assert.equal(snapshot.losslessProgram.known,true);assert.equal(snapshot.losslessProgram.running,true);
  assert.equal(snapshot.game.fields.losslessScaling.supported,true);assert.equal(snapshot.game.fields.losslessScaling.value,'unknown');
  assert.equal(owner.stats().memoryProfileWrites,0);assert.equal(owner.stats().profilePresent,false);assert.equal(owner.stats().running,true);assertInert(owner);
 }finally{host.stop();}
});
await check('program lamp remains available without a confirmed game and does not start anything',async()=>{
 const host=await hostFixture();host.state.game=null;host.state.losslessProgram={known:true,running:true};host.gameChanged();
 try{const snapshot=await host.read();assert.equal(snapshot.game,null);assert.equal(snapshot.actions.game,false);assert.equal(snapshot.losslessProgram.known,true);assert.equal(snapshot.losslessProgram.running,true);}finally{host.stop();}
 for(const hidden of [false,true]){
  const pending=deferred();let programReads=0;
  const late=await hostFixture({readHooks:{losslessProgram:async()=>{programReads++;await pending.promise;}}});
  late.state.game=null;late.state.losslessProgram={known:true,running:true};late.gameChanged();
  try{
   const before=await late.read();assert(before?.ready);assert.equal(before.losslessProgram.known,false);assert.equal(programReads,1);
   if(hidden){late.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'snapshot',runId,subscribe:false}});await flush();}
   const readCount=late.counts.frameReads,replies=late.replies.length;
   pending.resolve();await flush();
   assert.equal(late.counts.frameReads,readCount,'the display-only process result must not reread frame settings');
   assert.equal(programReads,1);
   if(hidden){assert.equal(late.replies.length,replies);continue;}
   const updates=late.replies.slice(replies).filter(r=>r.message.type==='snapshot');
   assert.equal(updates.length,1);
   const update=updates[0].message, after=update.snapshot;
   assert.equal(update.displayOnly,true);assert.equal(after.revision,before.revision);assert.equal(after.generation,before.generation);
   for(const key of ['ready','actions','game'])assert.equal(Object.hasOwn(after,key),false);
   assert.deepEqual(after.losslessProgram,{known:true,running:true});
  }finally{pending.resolve();late.stop();await flush();}
 }
});
await check('failed process refresh cannot keep a stale green program lamp or block unrelated controls',async()=>{
 let fail=false;const host=await hostFixture({readHooks:{losslessProgram:async()=>{if(fail)throw Error('process receipt unavailable');}}});host.state.losslessProgram={known:true,running:true};
 try{let snapshot=await host.read();assert.equal(snapshot.losslessProgram.running,true);fail=true;host.emit('test.losslessChanged');snapshot=await host.read();
  assert.equal(snapshot.losslessProgram.known,false);assert.equal(snapshot.losslessProgram.running,false);assert.equal(snapshot.ready,true);assert.equal(snapshot.actions.performance,true);
 }finally{host.stop();}
});

await check('host preserves a returned pause hint without automatic restart and releases the field',async()=>{
 const owner=createOriginalLosslessMemoryOwner();owner.failActivations(1);const host=await hostFixture({losslessOwner:owner});
 try{const before=await host.read();const result=await host.set('on',before);assert.equal(result.result.applied,false);assert.equal(result.result.pending,false);assert.match(result.notice,/已保留LosslessScaling运行/);const after=await host.read();assert.equal(after.losslessProgram.running,true);assert.equal(after.game.fields.losslessScaling.supported,true);assert.equal(owner.stats().events.filter(e=>e==='original-launch').length,1);assert.equal(owner.stats().events.filter(e=>e==='original-timeout-reset').length,0);assert.equal(owner.stats().profileXmlUnchanged,true);assertInert(owner);}finally{host.stop();}
});
await check('host stops after one retry and releases field for another click',async()=>{
 const owner=createOriginalLosslessMemoryOwner();owner.failActivations(2,true);const host=await hostFixture({losslessOwner:owner});
 try{const before=await host.read();const result=await host.set('on',before);assert.equal(result.result.applied,false);assert.equal(result.result.pending,false);assert.match(result.notice,/自动重试 1 次/);const after=await host.read();assert.equal(after.game.fields.losslessScaling.supported,true);assert.equal(after.losslessProgram.running,false);assert.equal(owner.stats().events.filter(e=>e==='original-launch').length,2);assertInert(owner);}finally{host.stop();}
});
await check('host no-response path uses exact watchdog and retries once',async()=>{
 const owner=createOriginalLosslessMemoryOwner();owner.failActivations(1,true);const host=await hostFixture({losslessOwner:owner});
 try{const before=await host.read();const result=await host.set('on',before);assert.equal(result.result.applied,true);assert.equal(owner.stats().events.filter(e=>e==='original-timeout-reset').length,1);assert.equal(owner.stats().events.filter(e=>e==='original-launch').length,2);assertInert(owner);}finally{host.stop();}
});
await check('host retains the running instance when foreground changes after the request',async()=>{
 const owner=createOriginalLosslessMemoryOwner();owner.failActivations(1,false,'target-not-foreground');const host=await hostFixture({losslessOwner:owner});
 try{const before=await host.read();const result=await host.set('on',before);assert.equal(result.result.applied,false);assert.equal(result.result.pending,false);assert.equal(owner.stats().running,true);assert.equal(owner.stats().events.filter(e=>e==='original-timeout-reset').length,0);assert.equal(owner.stats().events.filter(e=>e==='original-launch').length,1);assert.equal((await host.read()).game.fields.losslessScaling.supported,true);assertInert(owner);}finally{host.stop();}
});

await check('open close open uses actual receipts and preserves the existing game parameters',async()=>{
 const f=createOriginalLosslessMemoryOwner(),original=f.readMemoryXml();
 const on=await f.owner.setLosslessScalingEnabled(gamePath,true,()=>{},target);assert.equal(on.confirmed,true);
 assert.equal((await f.owner.getLosslessGameState(gamePath)).enabled,true);
 const off=await f.owner.setLosslessScalingEnabled(gamePath,false,()=>{},target);assert.equal(off.confirmed,true);
 assert.equal(f.stats().profilePresent,true);assert.equal(f.stats().profileEnabled,false);
 assert.equal(f.readMemoryXml(),original.replace('<AutoScale>true</AutoScale>','<AutoScale>false</AutoScale>'));
 const reopened=await f.owner.setLosslessScalingEnabled(gamePath,true,()=>{},target);assert.equal(reopened.confirmed,true);
 assert.equal(f.readMemoryXml(),original);assertInert(f);
});
await check('remove active owned EXE after normal exit even when UIAutomation becomes unreadable',async()=>{
 const f=createOriginalLosslessMemoryOwner();await f.owner.setLosslessScalingEnabled(gamePath,true,()=>{},target);f.setUiReadable(false);
 const result=await f.owner.removeLosslessGameProfile(gamePath,()=>{},target);assert.equal(result.confirmed,true);
 assert.match(result.notice,/已解除/);assert.equal(f.stats().running,false);assert.equal(f.stats().profilePresent,false);
 assert.equal(f.stats().events.filter(e=>e==='original-normal-close').length,1);
 assert.match(f.readMemoryXml(),/<Unknown>retained<\/Unknown>/);assertInert(f);
});
await check('remove disabled EXE preserves the foreign game default and every unrelated byte',async()=>{
 const other='<Profile><Title>Other</Title><Path>D:/Other/Other.exe</Path><AutoScale>true</AutoScale><Custom>retain</Custom></Profile>';
 const current='<Profile><Title>Game</Title><Path>C:/Games/Game.exe</Path><AutoScale>false</AutoScale><Custom>7</Custom></Profile>';
 const xml='<Settings><Unknown>retained</Unknown><GameProfiles>'+current+other+'</GameProfiles></Settings>';
 const f=createOriginalLosslessMemoryOwner({settingsXml:xml});
 const result=await f.owner.removeLosslessGameProfile(gamePath,()=>{},target);assert.equal(result.confirmed,true);
 assert.equal(f.readMemoryXml(),xml.replace(current,''));assert.equal(f.stats().events.length,0);assertInert(f);
});
await check('already unbound is idempotent and does not close a foreign running instance',async()=>{
 const f=createOriginalLosslessMemoryOwner({withProfile:false,initialRunning:true,uiReadable:false}),original=f.readMemoryXml();
 const result=await f.owner.removeLosslessGameProfile(gamePath);assert.equal(result.confirmed,true);
 assert.equal(f.stats().running,true);assert.equal(f.stats().events.length,0);assert.equal(f.readMemoryXml(),original);assertInert(f);
});
await check('remove refuses foreign scaling and unowned unreadable sessions without profile writes',async()=>{
 for(const uiReadable of [true,false]){
  const f=createOriginalLosslessMemoryOwner({initialRunning:true,uiReadable});
  if(uiReadable)f.setObservedRuntime({button:'取消缩放',title:'Unrelated'});
  const original=f.readMemoryXml();await assert.rejects(f.owner.removeLosslessGameProfile(gamePath),/未确认|未关闭|另一 EXE|暂不可读/);
  assert.equal(f.stats().running,true);assert.equal(f.stats().memoryProfileWrites,0);assert.equal(f.readMemoryXml(),original);assertInert(f);
 }
});
await check('normal close refusal prevents removal and releases queue for a later explicit retry',async()=>{
 const f=createOriginalLosslessMemoryOwner();await f.owner.setLosslessScalingEnabled(gamePath,true);f.setCloseDenied(true);
 const original=f.readMemoryXml();await assert.rejects(f.owner.removeLosslessGameProfile(gamePath),/normal close refused/);
 assert.equal(f.readMemoryXml(),original);assert.equal(f.stats().running,true);f.setCloseDenied(false);
 assert.equal((await f.owner.removeLosslessGameProfile(gamePath)).confirmed,true);assertInert(f);
});
await check('duplicate unbind requests join one action and later ON recreates only an explicit binding',async()=>{
 const f=createOriginalLosslessMemoryOwner();const a=f.owner.removeLosslessGameProfile(gamePath),b=f.owner.removeLosslessGameProfile(gamePath);
 assert.equal(a,b);assert.equal((await a).confirmed,true);assert.equal(f.stats().memoryProfileWrites,1);
 assert.equal((await f.owner.setLosslessScalingEnabled(gamePath,true,()=>{},target)).confirmed,true);
 assert.equal(f.stats().profilePresent,true);assert.equal(f.stats().profileEnabled,true);assertInert(f);
});
await check('newer user intent supersedes an unstarted removal and target revocation cannot remove a profile',async()=>{
 const f=createOriginalLosslessMemoryOwner();const removal=f.owner.removeLosslessGameProfile(gamePath);
 const refused=assert.rejects(removal,/较新的/),on=f.owner.setLosslessScalingEnabled(gamePath,true,()=>{},target);
 await refused;assert.equal((await on).confirmed,true);assert.equal(f.stats().profilePresent,true);
 const before=f.readMemoryXml();await assert.rejects(f.owner.removeLosslessGameProfile(gamePath,()=>{throw Error('GAME_CHANGED');}),/GAME_CHANGED/);
 assert.equal(f.readMemoryXml(),before);assert.equal(f.stats().running,true);assertInert(f);
});
await check('production host converges open close and removal observations through the original owner',async()=>{
 const owner=createOriginalLosslessMemoryOwner(),host=await hostFixture({losslessOwner:owner});
 try{
  let snapshot=await host.read();assert.equal(snapshot.game.fields.losslessScaling.nextValue,'on');
  assert.equal((await host.set('on',snapshot)).result.applied,true);snapshot=await host.read();
  assert.equal(snapshot.game.fields.losslessScaling.value,'on');assert.equal(snapshot.game.fields.losslessScaling.nextValue,'off');
  assert.equal((await host.set('off',snapshot)).result.applied,true);snapshot=await host.read();
  assert.equal(snapshot.game.fields.losslessScaling.nextValue,'on');assert.equal(owner.stats().profilePresent,true);
  await owner.owner.removeLosslessGameProfile(gamePath);snapshot=await host.read();
  assert.equal(snapshot.game.fields.losslessScaling.nextValue,'on');assert.equal(owner.stats().profilePresent,false);
  assert.equal(snapshot.game.fields.losslessScaling.supported,true);assertInert(owner);
 }finally{host.stop();}
});

await check('actual Y-panel buttons open close remove and reopen using the shared original owner',async()=>{
 const owner=createOriginalLosslessMemoryOwner(),game={...target,name:'Game'},ui=createLosslessTopActions(owner,game);
 try{
  await ui.refresh();let toggle=ui.find('lossless-scaling');
  assert.equal(toggle.props['data-gp-col'],'1');
  assert.match(ui.text(toggle),/小黄鸭插帧启动/);assert.equal(toggle.props.disabled,false);
  assert.equal(ui.navigate('lossless-scaling',1),'speed-factor');assert.equal(ui.navigate('speed-factor',-1),'lossless-scaling');
  toggle.props.onClick();assert.equal(ui.find('lossless-scaling').props.disabled,true);
  toggle.props.onClick();await flush();await ui.refresh();toggle=ui.find('lossless-scaling');
  assert.equal(owner.stats().events.filter(e=>e==='original-launch').length,1);
  assert.equal(owner.stats().running,true);assert.match(ui.text(toggle),/小黄鸭插帧停止/);
  toggle.props.onClick();await flush();await ui.refresh();assert.equal(owner.stats().running,false);assert.equal(owner.stats().profilePresent,true);
  ui.find('lossless-scaling').props.onClick();await flush();await ui.refresh();
  ui.find('lossless-settings').props.onClick();const settings=ui.losslessSettings();
  assert.equal(settings.props.manage,true);settings.props.onManage({});
  const menu=ui.losslessMenu();assert.equal(menu.props.disabled,false);assert.equal(menu.props.removable,true);
  await menu.props.onAction('remove',null);await ui.refresh();assert.equal(owner.stats().profilePresent,false);assert.equal(ui.losslessMenu(),undefined);
  toggle=ui.find('lossless-scaling');assert.equal(toggle.props.disabled,false);toggle.props.onClick();await flush();await ui.refresh();
  assert.equal(owner.stats().running,true);assert.equal(owner.stats().profilePresent,true);assert.equal(ui.events.filter(e=>e[0]==='status'&&e[1].error).length,0);
  ui.raw.policyGame.value=null;const count=owner.stats().events.length;
  assert.equal(ui.find('lossless-scaling').props.disabled,true);assert.equal(ui.losslessMenu(),undefined);
  ui.find('lossless-scaling').props.onClick();await flush();assert.equal(owner.stats().events.length,count);assertInert(owner);
 }finally{ui.stop();}
});
const requested=[],args=process.argv.slice(2);
for(let i=0;i<args.length;i+=2){
 if(args[i]!=='--case'||!args[i+1]||args[i+1].startsWith('--')){console.error('Expected --case <exact original case name>');process.exit(2);}
 requested.push(args[i+1]);
}
if(new Set(requested).size!==requested.length||requested.some(name=>!registered.some(test=>test.name===name))){
 console.error('Unknown or duplicate exact Lossless case');process.exit(2);
}
const selected=requested.length?registered.filter(test=>requested.includes(test.name)):registered;
const {task}=await import('./fixtures/decky_task_paths.mjs');
const {createOriginalLosslessMemoryOwner,createLosslessTopActions}=await import('./fixtures/decky_lossless_memory_owner.mjs');
const {createMirrorHostFixture}=await import('./fixtures/decky_mirror_host_fixture.mjs');
for(const {name,run} of selected){await run();results.push(name);}
fs.writeFileSync(path.join(task,'validation/lossless-contract-selftest.json'),JSON.stringify({cases:results.length,results,
 selectedCases:selected.map(test=>test.name),skippedCases:registered.filter(test=>!selected.includes(test)).map(test=>test.name),
 fullSuite:selected.length===registered.length,productionHostAndOwnerExecuted:true,realFilesWritten:0,realProcessesStarted:0,hardwareWrites:0},null,2));
console.log('Decky Lossless contract PASS '+results.length);
