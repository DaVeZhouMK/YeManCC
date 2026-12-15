// Production desktop owner/router/source/protocol/coordinator. Inert native API
// and virtual timers, NOT WebView/native pixels/physical mouse acceptance.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {monitorMemoryTemp,importMonitorBundle} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),workspace='G:/YeManCC-Work';
assert(!process.env.ESBUILD_BINARY_PATH,'Unset ESBUILD_BINARY_PATH for this fixture');
function workspaceFile(file){
 const physical=fs.realpathSync.native(file),relative=path.relative(workspace,physical);
 assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&fs.statSync(physical).isFile(),'Dependency must resolve inside the workspace');
 return physical;
}
await (async out=>{
const req=createRequire(path.join(root,'package.json')),esbuild=workspaceFile(req.resolve('esbuild'));
const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:workspaceFile(createRequire(esbuild).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));
Object.assign(process.env,scoped);let stop;
try {
const {build,stop:stopBuild}=req(esbuild);stop=stopBuild;
const b=await build({stdin:{resolveDir:root,loader:'ts',contents:`export * from './src/bridge/desktopHudOwner.ts';export * from './src/bridge/monitorHudCarrierRouter.ts';export * from './src/bridge/monitorHudSampleSource.ts';export * from './src/bridge/desktopHudProtocol.ts';export * from './src/bridge/monitorOutputCoordinator.ts';export * from './src/bridge/monitorHudModel.ts'`},bundle:true,format:'esm',platform:'node',write:false});
const m=await importMonitorBundle(b,'hud-desktop-owner');const cases=[];
const check=(n,f)=>{f();cases.push(n)},flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
{
 let now=10000,scope=null,listener,closes=0,samples=0;
 const packets=[];
 const owner=m.createDesktopHudOwner({scope:'global',externalClock:true,target:()=>null,nonce:()=> 'frame-power-session-01',now:()=>now,
  captureFramePower:()=>scope,sample:()=>{++samples;return m.hudFromUniformSnapshot(null,now)},acquire:()=>()=>{},
  observe:fn=>{listener=fn;return()=>{listener=null}},setTimer:()=>1,clearTimer:()=>{},
  async invoke(cmd,args){
   if(cmd==='desktopHud.status')return {available:true,id:0};
   if(cmd==='desktopHud.create')return {id:7,nonce:args.nonce};
   if(cmd==='desktopHud.close'){++closes;return true;}
   if(cmd!=='desktopHud.frame')throw Error(cmd);
   packets.push(structuredClone(args));
   if(packets.length===1)return 'power-changed';
   if(packets.length===3)return false;
   queueMicrotask(()=>listener('desktopHud.painted',{id:7,nonce:args.nonce,seq:args.frame.seq}));
   return true;
  }});
 assert(await owner.available());
 const opening=owner.setVisible(true,m.normalizeMonitorOutput());await flush();
 listener('desktopHud.ready',{id:7,nonce:'frame-power-session-01'});await flush();
 check('Held frame admission samples and submits nothing',()=>assert.deepEqual([samples,packets.length],[0,0]));
 scope=[10,2,3];owner.advance();await flush();
 check('A queued frame retains its original power scope; refusal does not close or reissue it',()=>{
  assert.deepEqual(packets.map(v=>v.powerScope),[[10,2,3]]);assert.equal(closes,0);
 });
 scope=[11,3,5];owner.reconcileVisibilityAfterPowerChange(true,false);now+=1000;owner.advance();await flush();
 check('The next existing pulse paints with the new scope on the same carrier',()=>{
  assert.deepEqual(packets.map(v=>[v.hudId,v.frame.seq,v.powerScope]),[[7,1,[10,2,3]],[7,2,[11,3,5]]]);assert.equal(closes,0);
 });
 assert((await opening).confirmed);
 now+=1000;owner.advance();await flush();
 check('A genuine frame rejection still closes the owned carrier',()=>assert.equal(closes,1));
 await owner.dispose();
}
function harness(options={}){let now=10000,id=0,listener=null,users=0;const timers=new Map(),calls=[],packets=[];const target={pid:100,processCreated:'123456789'};
const owner=m.createDesktopHudOwner({...options.interactions,target:()=>target,nonce:()=> 'desktop-session-000001',now:()=>now,sample:()=>m.hudFromUniformSnapshot(null,now),acquire:()=>{users++;return()=>{users--}},invoke:async(cmd,args)=>{calls.push([cmd,structuredClone(args)]);if(cmd==='desktopHud.status')return options.status?.()??{available:true,id:0};if(cmd==='desktopHud.retireCreate'&&options.retireCreate)return options.retireCreate;if(cmd==='desktopHud.create'){if(options.delayedCreate)return options.delayedCreate;if(options.earlyReady)listener('desktopHud.ready',{id:7,nonce:args.nonce});return {id:7,nonce:args.nonce}}if(cmd==='desktopHud.frame'){packets.push(args.frame);if(options.autoPaint)queueMicrotask(()=>listener('desktopHud.painted',{id:7,nonce:args.nonce,seq:args.frame.seq}));return options.rejectFrame!==true}if(cmd==='desktopHud.close'){if(options.close)return options.close;if(options.failClose)throw Error('lost close');return true}throw Error('Unexpected '+cmd)},observe:cb=>{listener=cb;return()=>{listener=null}},setTimer:(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id},clearTimer:k=>timers.delete(k)});
return {owner,calls,packets,timers,users:()=>users,setNow:value=>{now=value},send:(name,value={})=>listener?.(name,{id:7,nonce:'desktop-session-000001',...value}),advance(ms){const end=now+ms;while(timers.size){const [k,t]=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];if(t.at>end)break;now=t.at;timers.delete(k);t.fn()}now=end}};}
{
 const writes=[];
 const wire={powerScope:[10,2,3],powerPublicationRevision:42};
 const h=harness({autoPaint:true,interactions:{
  captureFramePower:()=>wire.powerScope,
  interactionPower:event=>event.powerPublicationRevision===wire.powerPublicationRevision?{...wire,check:()=>{}}:null,
  placementChanged:async value=>{writes.push(['placement',value.dragRevision]);},
  templateChanged:async (_target,revision)=>{writes.push(['template',revision]);},
 }});
 const prefs=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccTemplate:'A'});
 assert(await h.owner.available());
 const opening=h.owner.setVisible(true,prefs);await flush();h.send('desktopHud.ready');await flush();
 assert((await opening).confirmed);
 const oldFrame=h.packets.at(-1).seq;
 h.owner.reconcileVisibilityAfterPowerChange(false,true);
 h.owner.reconcileVisibilityAfterPowerChange(true,false);
 h.advance(1000);await flush();
 const freshFrame=h.packets.at(-1).seq;
 assert(freshFrame>oldFrame);
 const send=(seq)=>{
  const source={...wire,seq,sourceTemplate:'A',sourceRevision:0,sourcePosition:prefs.ymcc.position};
  h.send('desktopHud.placement',{...source,sourcePlacement:{dragLocked:false,dragRevision:0},placement:{dragLocked:false,dragRevision:101,dragX:.2,dragY:.3}});
  h.send('desktopHud.template',{...source,template:'B',revision:101});
 };
 send(oldFrame);await flush();
 check('Same Native power stamp cannot grant writes to gestures from before the local hold',()=>assert.deepEqual(writes,[]));
 send(freshFrame);await flush();
 check('New frame gestures on the reused stamp still reach settings',()=>assert.deepEqual(writes,[['placement',101],['template',101]]));
 await h.owner.dispose();
}
for(const boot of [true,false]){
 const h=harness({autoPaint:true});
 const wire={powerScope:[2,1,3],powerPublicationRevision:42};
 const bootContext={input:{revision:1},extensions:{bootModes:{schema:1}}};
 const current=Object.assign(async()=>true,{...(boot?{bootContext}:{}),startupPower:{wire,current:()=>true}});
 assert(await h.owner.available());
 const opening=h.owner.setVisible(true,m.normalizeMonitorOutput(),current);await flush();
 h.send('desktopHud.ready');await flush();
 assert((await opening).confirmed);
 h.advance(1000);await flush();
 check(`Desktop ${boot?'startup':'explicit output'} creation and first frame carry the original publication; later frames do not`,()=>{
  const create=h.calls.find(([cmd])=>cmd==='desktopHud.create')?.[1];
  const frames=h.calls.filter(([cmd])=>cmd==='desktopHud.frame').map(([,args])=>args);
  for(const args of [create,frames[0]]){
   assert.deepEqual(args.powerScope,wire.powerScope);assert.equal(args.powerPublicationRevision,42);
   assert.equal(args.origin,boot?'boot-mode':undefined);assert.deepEqual(args.bootContext,boot?bootContext:undefined);
  }
  assert(frames.length>=2);assert(!Object.hasOwn(frames[1],'powerPublicationRevision'));
 });
 assert((await h.owner.setVisible(false,m.normalizeMonitorOutput(),current)).confirmed);
 const close=h.calls.find(([cmd])=>cmd==='desktopHud.close')?.[1];
 assert.equal(close.closeTriggerV1,'output-switch');
 assert.deepEqual(close.powerScope,wire.powerScope);assert.equal(close.powerPublicationRevision,42);
 await h.owner.dispose();
}
{
 const prefs=m.normalizeMonitorOutput(),nativeBusy={available:true,id:0,hiddenConfirmed:true,createIdle:false,createRevision:9};
 let status=nativeBusy,steamOpen=0;const commands=[];
 const desktop=m.createDesktopHudOwner({scope:'global',target:()=>null,nonce:()=> 'reloaded-desktop-00000001',now:()=>10000,
  sample:()=>m.hudFromUniformSnapshot(null,10000),acquire:()=>()=>{},observe:()=>()=>{},setTimer:()=>1,clearTimer:()=>{},
  invoke:async(cmd)=>{commands.push(cmd);if(cmd==='desktopHud.status')return status;throw Error('Unexpected '+cmd)}});
 const steam={available:async()=>true,visible:()=>steamOpen>0,setVisible:async(show)=>{if(show)++steamOpen;return{confirmed:true}}};
 const router=m.createHudCarrierRouter(steam,desktop);
 await desktop.available();const busyState=desktop.state();
 const denied=await router.setVisible(true,prefs);
 check('No HWND during Native create is not a hidden receipt for a reloaded owner or a carrier switch',()=>{
  assert.deepEqual({busyState,confirmed:denied.confirmed,steamOpen},{busyState:'unknown',confirmed:false,steamOpen:0});
  assert(commands.every(cmd=>cmd==='desktopHud.status'));
 });
 status={...nativeBusy,createIdle:true,hiddenConfirmed:false};const notHidden=await desktop.setVisible(false,prefs);
 check('Idle alone cannot replace an explicit hidden receipt in the current Native status',()=>{assert(!notHidden.confirmed);assert.equal(desktop.state(),'unknown')});
 status={...nativeBusy,createIdle:true};assert((await router.setVisible(true,prefs)).confirmed);
 check('A current idle and hidden receipt permits the previously withheld carrier handoff',()=>{assert.equal(steamOpen,1);assert.equal(desktop.state(),'hidden')});
 await desktop.dispose();
}
{
 const outcomes=[];
 for(const caller of [null,new AbortController()]){
  let deliver;const response=new Promise(resolve=>deliver=resolve),h=harness({status:()=>response});let value='pending';
  const probe=h.owner.available(caller?.signal).then(result=>{value=result});
  await new Promise(setImmediate);assert.deepEqual(h.calls.map(([cmd])=>cmd),['desktopHud.status']);
  h.owner.reconcileVisibilityAfterPowerChange(false,true);await new Promise(setImmediate);
  const atBoundary=value;deliver({available:true,id:0,hiddenConfirmed:true,createIdle:true,createRevision:91,recoveryBlocked:true});await probe;
  const atEnd=h.owner.inspect();outcomes.push({atBoundary,value,state:h.owner.state(),available:atEnd.nativeAvailable,blocked:atEnd.recoveryBlocked,pending:atEnd.pendingCalls});
 }
 check('Power rollover cancels availability both with and without a caller signal and discards all fields',()=>{
  assert.deepEqual(outcomes,Array.from({length:2},()=>({atBoundary:false,value:false,state:'unknown',available:false,blocked:false,pending:0})));
 });
}
{
 let deliver;const response=new Promise(resolve=>deliver=resolve);let reads=0;
 const h=harness({status:()=>++reads===1?response:{available:true,id:0,hiddenConfirmed:true,createIdle:false,createRevision:13}});
 const older=h.owner.available();await new Promise(setImmediate);assert.equal(reads,1);
 assert(await h.owner.available());assert.equal(h.owner.state(),'unknown');
 deliver({available:false,id:0,hiddenConfirmed:true,createIdle:true,createRevision:12,recoveryBlocked:true});
 const oldResult=await older;
 check('Older availability cannot overwrite a newer Native busy snapshot in the same power scope',()=>{
  assert(!oldResult);assert.equal(h.owner.state(),'unknown');assert(h.owner.inspect().nativeAvailable);assert(!h.owner.inspect().recoveryBlocked);
 });
}
{
 let retireReply;const retirement=new Promise(resolve=>retireReply=resolve),prefs=m.normalizeMonitorOutput();
 let status={available:true,id:0,hiddenConfirmed:true,createIdle:true,createRevision:7};
 const h=harness({status:()=>status,retireCreate:retirement,delayedCreate:new Promise(()=>{})});
 assert(await h.owner.available());
 const opening=h.owner.setVisible(true,prefs);await new Promise(setImmediate);h.advance(12000);assert(!(await opening).confirmed);
 let result='pending';const retiring=h.owner.available().then(value=>{result=value});await new Promise(setImmediate);
 assert.deepEqual(h.calls.filter(([cmd])=>cmd==='desktopHud.retireCreate'),[['desktopHud.retireCreate',{createRevision:7}]]);
 h.owner.reconcileVisibilityAfterPowerChange(false,true);await new Promise(setImmediate);const onHold=result;
 retireReply({retired:true,createRevision:8});await retiring;
 check('A retirement reply from before power hold does not clear a pending Create',()=>{
  assert.equal(onHold,false);assert.equal(result,false);assert(h.owner.inspect().creating);assert.equal(h.owner.state(),'unknown');
 });
 h.owner.reconcileVisibilityAfterPowerChange(true,false);status={...status,createRevision:8};assert(await h.owner.available());
 check('Fresh post-wake Native revision can prove retirement without replaying retireCreate',()=>{
  assert.equal(h.owner.state(),'hidden');assert(!h.owner.inspect().creating);assert.equal(h.calls.filter(([cmd])=>cmd==='desktopHud.retireCreate').length,1);assert.equal(h.timers.size,0);
 });
 await h.owner.dispose();
}
{
 const prefs=m.normalizeMonitorOutput(),observations=[];
 for(const reply of [{available:true,id:0,hiddenConfirmed:true,createIdle:true,createRevision:12},
   {available:true,id:42,nonce:'previous-desktop-00000001',createIdle:false,createRevision:12}]){
  let deliver;const response=new Promise(resolve=>deliver=resolve);let pending='pending';
  const h=harness({status:()=>response});
  const closing=h.owner.setVisible(false,prefs).then(ack=>{pending=ack.confirmed?'confirmed':'retired'});
  await new Promise(setImmediate);assert.deepEqual(h.calls.map(([cmd])=>cmd),['desktopHud.status']);
  h.owner.reconcileVisibilityAfterPowerChange(false,true);await new Promise(setImmediate);
  const atBoundary=pending;deliver(reply);await closing;
  observations.push({oldId:reply.id,atBoundary,after:pending,state:h.owner.state(),closes:h.calls.filter(([cmd])=>cmd==='desktopHud.close').length});
 }
 check('Power change retires a held recovery status before it can confirm hidden or issue a new close',()=>{
  assert.deepEqual(observations,[0,42].map(oldId=>({oldId,atBoundary:'retired',after:'retired',state:'unknown',closes:0})));
 });
}
{
 let deliver;const response=new Promise(resolve=>deliver=resolve),prefs=m.normalizeMonitorOutput();let reads=0;
 const h=harness({status:()=>++reads===1?response:{available:true,id:0,hiddenConfirmed:true,createIdle:true,createRevision:13}});
 const older=h.owner.setVisible(false,prefs);await new Promise(setImmediate);assert.equal(reads,1);
 const newer=await h.owner.setVisible(false,prefs);assert(newer.confirmed);
 deliver({available:true,id:42,nonce:'previous-desktop-00000001',createIdle:false,createRevision:12});const oldAck=await older;
 check('Superseded reload recovery cannot dispatch a close after a newer hide completed',()=>{
  assert(!oldAck.confirmed);assert.equal(h.owner.state(),'hidden');assert.deepEqual(h.calls.map(([cmd])=>cmd),['desktopHud.status','desktopHud.status']);
 });
 await h.owner.dispose();
}
{
 let deliver;const response=new Promise(resolve=>deliver=resolve);
 const h=harness({earlyReady:true,autoPaint:true,close:response}),prefs=m.normalizeMonitorOutput();
 await h.owner.available();assert((await h.owner.setVisible(true,prefs)).confirmed);
 let result='pending';const closing=h.owner.setVisible(false,prefs).then(ack=>{result=ack.confirmed?'confirmed':'retired'});
 await new Promise(setImmediate);assert.equal(h.calls.filter(([cmd])=>cmd==='desktopHud.close').length,1);
 h.owner.reconcileVisibilityAfterPowerChange(false,true);await new Promise(setImmediate);
 const atBoundary=result;deliver(true);await closing;
 check('A submitted close may finish natively, but its retired reply cannot publish hidden',()=>{
  assert.equal(atBoundary,'retired');assert.equal(result,'retired');assert.equal(h.owner.state(),'unknown');
  assert.equal(h.owner.inspect().owned?.id,7);assert.equal(h.users(),0);assert.equal(h.timers.size,0);
 });
 h.send('desktopHud.closed',{id:42});assert.equal(h.owner.state(),'unknown');h.send('desktopHud.closed');
 check('Exact Native closed evidence remains usable after retiring the old close wait',()=>assert.equal(h.owner.state(),'hidden'));
 await h.owner.dispose();
}
{
 const prefs=m.normalizeMonitorOutput(),outcomes=[];
 for(const elapsed of [4999,5000]){
  let deliver;const reply=new Promise(resolve=>deliver=resolve),h=harness({status:()=>reply});
  const pending=h.owner.available();await new Promise(setImmediate);
  h.setNow(10000+elapsed);deliver({available:true,id:0,hiddenConfirmed:true,createIdle:true,createRevision:7});
  const available=await pending;outcomes.push({elapsed,available,state:h.owner.state(),timers:h.timers.size});await h.owner.dispose();
 }
 check('Availability accepts a receipt just before the deadline but not one at the deadline before timers run',()=>{
  assert.deepEqual(outcomes,[{elapsed:4999,available:true,state:'hidden',timers:0},{elapsed:5000,available:false,state:'unknown',timers:0}]);
 });
 let resolveCreate;const create=new Promise(resolve=>resolveCreate=resolve),h=harness({delayedCreate:create,autoPaint:true});
 assert(await h.owner.available());const opening=h.owner.setVisible(true,prefs);await new Promise(setImmediate);
 h.send('desktopHud.ready');h.setNow(15000);resolveCreate({id:7,nonce:'desktop-session-000001'});
 const opened=await opening;await new Promise(setImmediate);
 check('A Create descriptor at the RPC deadline is reclaimed exactly, never activated or sampled',()=>{
  assert(!opened.confirmed);assert.deepEqual(h.calls.filter(([cmd])=>cmd==='desktopHud.close'),[['desktopHud.close',{hudId:7,nonce:'desktop-session-000001',closeTriggerV1:'unadopted-create'}]]);
  assert.equal(h.packets.length,0);assert.equal(h.users(),0);assert(!h.owner.inspect().owned);assert(!h.owner.inspect().creating);assert.equal(h.timers.size,0);
 });
 await h.owner.dispose();
}
{
 let deliver;const reply=new Promise(resolve=>deliver=resolve);const prefs=m.normalizeMonitorOutput();
 let status={available:true,id:0,hiddenConfirmed:true,createIdle:true,createRevision:7};
 const h=harness({status:()=>status,close:reply,earlyReady:true,autoPaint:true});
 assert(await h.owner.available());assert((await h.owner.setVisible(true,prefs)).confirmed);
 status={available:true,id:7,nonce:'desktop-session-000001',hiddenConfirmed:false,createIdle:false,createRevision:8};
 const closing=h.owner.setVisible(false,prefs);await new Promise(setImmediate);h.setNow(15000);deliver(true);
 const ack=await closing;
 check('Close success at the deadline cannot bypass the fresh status check',()=>{
  assert(!ack.confirmed);assert.equal(h.owner.state(),'unknown');assert.equal(h.owner.inspect().owned?.id,7);
  assert.equal(h.calls.filter(([cmd])=>cmd==='desktopHud.status').length,2);assert.equal(h.users(),0);assert.equal(h.timers.size,0);
 });
 h.send('desktopHud.closed');status={available:true,id:0,hiddenConfirmed:true,createIdle:true,createRevision:8};await h.owner.dispose();
}
{
 const outcomes=[];
 for(const mode of ['late-ready','late-paint','late-prepared','timely-paint']){
  const h=harness(),prefs=m.normalizeMonitorOutput({ymcc:{visibility:mode==='late-prepared'?'game-focused':'always'}});
  assert(await h.owner.available());const opening=h.owner.setVisible(true,prefs);await new Promise(setImmediate);
  if(mode==='late-ready')h.setNow(22000);
  h.send('desktopHud.ready');await new Promise(setImmediate);
  if(mode==='late-paint'||mode==='late-prepared')h.setNow(22000);
  if(mode==='timely-paint')h.setNow(21999);
  if(h.packets.length)h.send(mode==='late-prepared'?'desktopHud.prepared':'desktopHud.painted',{seq:1,visibilityRevision:1,armed:true,visible:mode!=='late-prepared'});
  const ack=await opening;await new Promise(setImmediate);
  outcomes.push({mode,confirmed:ack.confirmed,state:h.owner.state(),frames:h.packets.length,closes:h.calls.filter(([cmd])=>cmd==='desktopHud.close').length});
  await h.owner.dispose();
 }
 check('The opening deadline rejects Ready, Paint and Prepared even before timers run, but accepts timely Paint',()=>{
  assert.deepEqual(outcomes,[
   {mode:'late-ready',confirmed:false,state:'hidden',frames:0,closes:1},
   {mode:'late-paint',confirmed:false,state:'hidden',frames:1,closes:1},
   {mode:'late-prepared',confirmed:false,state:'hidden',frames:1,closes:1},
   {mode:'timely-paint',confirmed:true,state:'shown',frames:1,closes:0},
  ]);
 });
}
{
 const h=harness({autoPaint:true}),prefs=m.normalizeMonitorOutput();
 let allow;const ownerRead=new Promise(resolve=>allow=resolve);let checks=0;
 const current=()=>++checks===2?ownerRead:true;
 assert(await h.owner.available());const opening=h.owner.setVisible(true,prefs,current);await new Promise(setImmediate);
 assert.equal(checks,2);h.send('desktopHud.ready');await new Promise(setImmediate);
 assert.equal(h.packets.length,0);h.setNow(22000);allow(true);
 const ack=await opening;await new Promise(setImmediate);
 check('A current-owner read that finishes at the opening deadline cannot adopt the already returned descriptor',()=>{
  assert(!ack.confirmed);assert.equal(h.packets.length,0);assert.equal(h.users(),0);
  assert.deepEqual(h.calls.filter(([cmd])=>cmd==='desktopHud.close'),[['desktopHud.close',{hudId:7,nonce:'desktop-session-000001',closeTriggerV1:'unadopted-create'}]]);
 });
 await h.owner.dispose();
}
{
 const h=harness({autoPaint:true}),prefs=m.normalizeMonitorOutput();
 let allow;const frameGate=new Promise(resolve=>allow=resolve);let readyChecks=0,armed=false;
 const current=()=>armed&&++readyChecks===2?frameGate:true;
 assert(await h.owner.available());const opening=h.owner.setVisible(true,prefs,current);await new Promise(setImmediate);
 armed=true;h.send('desktopHud.ready');await new Promise(setImmediate);
 assert.equal(readyChecks,2);assert.equal(h.users(),1);assert.equal(h.packets.length,0);
 h.setNow(22000);allow(true);const ack=await opening;await new Promise(setImmediate);
 check('A frame admission wait crossing the opening deadline cannot send the first frame',()=>{
  assert(!ack.confirmed);assert.equal(h.packets.length,0);assert.equal(h.users(),0);
  assert.equal(h.calls.filter(([cmd])=>cmd==='desktopHud.close').length,1);
 });
 await h.owner.dispose();
}
{
 const h=harness({earlyReady:true,autoPaint:true});assert(await h.owner.available());const p=h.owner.setVisible(true,m.normalizeMonitorOutput());await flush();assert.equal((await p).confirmed,true);
 check('Early renderer-ready before create receipt is reconciled without lost handshake',()=>{assert.equal(h.users(),1);assert.equal(h.packets.length,1);assert(h.owner.visible());assert.equal(h.packets[0].data.source,'ymcc-uniform')});
 h.owner.updateAppearance(m.normalizeMonitorOutput({output:'rtss',enabled:false,ymcc:{opacity:.35}}));h.advance(1000);await flush();
 check('Desktop appearance uses the shared next 1Hz frame without independent hardware reads or output-draft changes',()=>{assert.equal(h.packets.length,2);assert.equal(h.packets[1].preferences.output,'ymcc');assert(h.packets[1].preferences.enabled);assert.equal(h.packets[1].preferences.ymcc.opacity,.35)});
 h.send('desktopHud.ready');await flush();check('Duplicate ready event cannot allocate another data lease or tick',()=>{assert.equal(h.users(),1);assert.equal(h.packets.length,2);assert.equal(h.timers.size,1)});
 const closed=await h.owner.setVisible(false,m.normalizeMonitorOutput());check('Synchronous confirmed native close releases only owned carrier, sample demand and timer',()=>{assert(closed.confirmed);assert.equal(h.users(),0);assert.equal(h.timers.size,0);assert(!h.owner.visible())});await h.owner.dispose();
}
{
 const h=harness();await h.owner.available();const p=h.owner.setVisible(true,m.normalizeMonitorOutput());await flush();h.send('desktopHud.painted',{nonce:'wrong-nonce',seq:1});h.send('desktopHud.ready',{id:99});
 check('Another HWND nonce/id cannot acknowledge or retarget the owner',()=>{assert(h.owner.inspect().opening);assert.equal(h.users(),0)});
 h.send('desktopHud.ready');await flush();h.send('desktopHud.painted',{seq:1});assert((await p).confirmed);
 h.send('desktopHud.expired');await flush();check('Native lease expiration revokes the display and releases source even while parent is otherwise healthy',()=>{assert(!h.owner.visible());assert.equal(h.users(),0);assert.equal(h.timers.size,0)});await h.owner.dispose();
}
{
 const h=harness({earlyReady:true,autoPaint:true,failClose:true});await h.owner.available();assert((await h.owner.setVisible(true,m.normalizeMonitorOutput())).confirmed);assert(!(await h.owner.setVisible(false,m.normalizeMonitorOutput())).confirmed);
 check('Lost native close ACK retains uncertainty instead of enabling another carrier',()=>assert(h.owner.visible()));await h.owner.dispose();
}
{
 let status={available:true,id:0,hiddenConfirmed:true,createIdle:true,createRevision:7};
 const h=harness({earlyReady:true,autoPaint:true,failClose:true,status:()=>status}),prefs=m.normalizeMonitorOutput();
 await h.owner.available();assert((await h.owner.setVisible(true,prefs)).confirmed);
 status={...status,createIdle:false,createRevision:8};
 const unresolved=await h.owner.setVisible(false,prefs);
 check('A busy Native status cannot recover a lost close ACK or erase the exact owned descriptor',()=>{
  assert(!unresolved.confirmed);assert.equal(h.owner.state(),'unknown');assert.equal(h.owner.inspect().owned?.id,7);
 });
 status={...status,createIdle:true};
 const closed=await h.owner.setVisible(false,prefs);
 check('A fresh idle and hidden status can recover the lost close ACK',()=>{assert(closed.confirmed);assert.equal(h.owner.state(),'hidden')});
 await h.owner.dispose();
}
{
 let resolve;const h=harness({delayedCreate:new Promise(r=>resolve=r)});await h.owner.available();const p=h.owner.setVisible(true,m.normalizeMonitorOutput());await flush();const disposing=h.owner.dispose();resolve({id:17,nonce:'desktop-session-000001'});await flush();await disposing;assert(!(await p).confirmed);
 check('Late HWND creation after disposal is closed by exact returned id/nonce',()=>{assert(h.calls.some(([c,a])=>c==='desktopHud.close'&&a.hudId===17));assert.equal(h.users(),0)});
}
{
 const h=harness();await h.owner.available();const p=h.owner.setVisible(true,m.normalizeMonitorOutput());await flush();h.advance(12000);await flush();assert(!(await p).confirmed);
 check('Creation timeout closes own native object, does not collect data indefinitely',()=>{assert.equal(h.users(),0);assert.equal(h.timers.size,0);assert(h.calls.some(([c,a])=>c==='desktopHud.close'&&a.closeTriggerV1==='opening-timeout'))});await h.owner.dispose();
}
{
 let samples=0,tdps=0,demands=0,reads=0,cb=null,tcb=null;const source=m.createHudSampleSource({subscribeSnapshot:fn=>{samples++;cb=fn;return()=>samples--},subscribeTdp:fn=>{tdps++;tcb=fn;return()=>tdps--},readOnce:async()=>{reads++;return null},acquire:()=>{demands++;return()=>demands--},now:()=>10000});
 const a=source.acquire(),b=source.acquire();await flush();
 check('Steam and desktop source consumers share one uniform read, one sensor demand and one TDP binding',()=>assert.deepEqual([samples,tdps,demands,reads,source.users()],[1,1,1,1,2]));
 cb({top:{ts:9900,hwDown:false,tdpW:28.4},fps:{ts:9900,fps:123},hwDown:false});tcb({mode:'dc',status:'applied',watts:18,proof:'write-ack',revision:1,confirmedAt:9000});
 check('Shared source retains real AC/DC applied TDP distinct from package power',()=>{assert.equal(source.sample().values.tdpLimit,18);assert.equal(source.sample().values.cpuPower,28.4)});
 a();a();assert.equal(demands,1);b();check('Last display cleanup frees shared demand and excludes stale source values',()=>{assert.deepEqual([samples,tdps,demands,source.users()],[0,0,0,0]);assert.equal(source.sample().values.tdpLimit,null)});
}
{
 const calls=[],state={steam:true,desktop:true,shown:'steam',deny:false};const port=name=>({available:async()=>state[name],visible:()=>state.shown===name,setVisible:async(show)=>{calls.push([name,show]);if(!show&&name==='steam'&&state.deny)return {confirmed:false};state.shown=show?name:null;return {confirmed:true}}});
 const router=m.createHudCarrierRouter(port('steam'),port('desktop'));
 assert((await router.setVisible(true,m.normalizeMonitorOutput())).confirmed);check('Steam ready is preferred and all old carriers close before native show',()=>assert.deepEqual(calls,[['steam',false],['desktop',false],['steam',true]]));
 state.steam=false;calls.length=0;assert((await router.setVisible(true,m.normalizeMonitorOutput())).confirmed);check('Unavailable Steam game binding falls back to desktop with the same exclusive output',()=>assert.deepEqual(calls,[['steam',false],['desktop',false],['desktop',true]]));
 state.deny=true;state.steam=true;calls.length=0;assert(!(await router.setVisible(true,m.normalizeMonitorOutput())).confirmed);check('Unconfirmed old Steam closure prevents both Steam and desktop show',()=>assert.deepEqual(calls,[['steam',false]]));
}
for(const hudClosed of [true,false]){
 const calls=[];
 const coordinator=m.createMonitorOutputCoordinator({ownsYmcc:()=>true,
  capabilities:async()=>{calls.push('caps');throw Error('capability IPC unavailable')},
  ensureRtss:async()=>calls.push('start-rtss'),setSteam:async()=>{calls.push('steam');return {confirmed:true}},
  setRtss:async show=>{calls.push(show?'rtss-show':'rtss-hide');return {confirmed:true}},
  setYmcc:async show=>{calls.push(show?'ymcc-show':'ymcc-hide');return {confirmed:hudClosed}}});
 const receipt=await coordinator.apply(m.normalizeMonitorOutput({output:'rtss',enabled:false}));
 check(`Explicit RTSS OFF independently closes RTSS on capability error (HUD ${hudClosed?'confirmed':'unconfirmed'})`,()=>{
  assert.deepEqual(calls,['ymcc-hide','caps','rtss-hide']);assert(!receipt.ok);assert.equal(receipt.applied,'unknown');
  assert.equal(receipt.confirmedOff,hudClosed?'ymcc':undefined);assert.match(receipt.reason,/capability IPC unavailable/);
 });
}
{
 const coordinator=m.createMonitorOutputCoordinator({ownsYmcc:()=>true,
  capabilities:async()=>{throw Error('caps unavailable')},ensureRtss:async()=>assert.fail('started RTSS'),setSteam:async()=>assert.fail('changed unknown Steam'),
  setRtss:async show=>{assert(!show);return {confirmed:false,reason:'RTSS hide not acknowledged'}},setYmcc:async()=>({confirmed:true})});
 const receipt=await coordinator.apply(m.normalizeMonitorOutput({output:'rtss',enabled:false}));
 check('Failed RTSS hide is reported independently from failed capabilities and confirmed HUD close',()=>{
  assert(!receipt.ok);assert.equal(receipt.confirmedOff,'ymcc');assert.match(receipt.reason,/caps unavailable.*RTSS hide not acknowledged/);
 });
}
for(const retireBeforeDispatch of [false,true]){
 let live=true,cleanup,dispatches=0;
 const original={wire:{powerScope:[2,1,3],powerPublicationRevision:42},current:()=>live};
 const current=Object.assign(async()=>live,{startupPower:original});
 const coordinator=m.createMonitorOutputCoordinator({
  capabilities:async()=>({steam:false,ymcc:true,ymccGlobal:true}),ensureRtss:async()=>{},
  setSteam:async()=>assert.fail('desktop switch must not write Steam settings'),
  setYmcc:async()=>({confirmed:true}),
  setRtss:async(show,prefs,guard)=>{
   if(show)return {confirmed:true};
   return new Promise(resolve=>{cleanup=async()=>{
    assert.equal(guard.startupPower,original);
    if(await guard())++dispatches;
    resolve({confirmed:live});
   }});
  },
 });
 assert((await coordinator.apply(m.normalizeMonitorOutput({output:'rtss',enabled:true}))).ok);
 assert((await coordinator.apply(m.normalizeMonitorOutput({output:'ymcc',ymccCarrier:'desktop',enabled:true}),current)).ok);
 assert.equal(typeof cleanup,'function');
 live=!retireBeforeDispatch;await cleanup();await flush();
 check(`background RTSS retirement retains its origin; retired=${retireBeforeDispatch}`,()=>assert.equal(dispatches,retireBeforeDispatch?0:1));
}
for(const run of ['show','revoked-off']){
 const calls=[];let valid=true;
 const coordinator=m.createMonitorOutputCoordinator({ownsYmcc:()=>true,
  capabilities:async()=>{calls.push('caps');if(run==='revoked-off')valid=false;throw Error('capability IPC unavailable')},
  ensureRtss:async()=>{calls.push('start-rtss')},setSteam:async()=>{calls.push('steam');return {confirmed:true}},
  setRtss:async()=>{calls.push('rtss');return {confirmed:true}},setYmcc:async()=>{calls.push('ymcc');return {confirmed:true}}});
 const receipt=await coordinator.apply(m.normalizeMonitorOutput({output:run==='show'?'ymcc':'rtss',enabled:run==='show'}),async()=>valid);
 check(`Capability error cannot trigger writes on ${run}`,()=>{assert.deepEqual(calls,run==='show'?['caps']:['ymcc','caps']);assert(!receipt.ok);assert.equal(receipt.confirmedOff,undefined)});
}
{
 const calls=[];const coordinator=m.createMonitorOutputCoordinator({capabilities:async()=>({steam:false,steamAbsent:true,ymcc:true,ymccOwned:true}),ensureRtss:async()=>calls.push('backend'),setSteam:async()=>{throw Error('Absent Steam must not be written')},setRtss:async()=>{calls.push('rtss-hide');return {confirmed:true}},setYmcc:async show=>{calls.push(show?'ymcc-show':'ymcc-hide');return {confirmed:true}}});
 assert((await coordinator.apply(m.normalizeMonitorOutput())).ok);check('Desktop applies without mutating absent Steam or an unowned RTSS OSD',()=>assert.deepEqual(calls,['ymcc-hide','ymcc-show']));
 const beforeSteam=[...calls];assert(!(await coordinator.apply(m.normalizeMonitorOutput({output:'steam'}))).ok);check('Native Steam output cannot be enabled when process is confirmed absent',()=>assert.deepEqual(calls,beforeSteam));
 const fail=m.createMonitorOutputCoordinator({capabilities:async()=>({steam:true,ymcc:false,ymccOwned:true}),ensureRtss:async()=>{},setSteam:async()=>({confirmed:true}),setRtss:async()=>({confirmed:true}),setYmcc:async()=>({confirmed:false})});
 assert(!(await fail.apply(m.normalizeMonitorOutput({output:'rtss'}))).ok);cases.push('Disconnected/not-ready owned YMCC must still confirm hidden before RTSS may show');
}
{
 const frame={type:'desktop-hud',protocol:1,hudId:7,nonce:'desktop-session-000001',seq:1,expiresAt:16000,show:true,preferences:m.normalizeMonitorOutput(),data:m.hudFromUniformSnapshot(null,10000)};
 check('Desktop renderer admits current native identity/lease and rejects fixture/old/source-spoof packets',()=>{assert(m.admitDesktopHudFrame(frame,7,frame.nonce,10000,0));for(const patch of [{data:m.makeHudFixture()},{seq:0},{nonce:'other'},{expiresAt:10000},{protocol:2}])assert.equal(m.admitDesktopHudFrame({...frame,...patch},7,frame.nonce,10000,0),null)});
}

{
 let listener,resolve,reads=0;const pending=new Promise(r=>resolve=r);
 const source=m.createHudSampleSource({subscribeSnapshot:cb=>{listener=cb;return()=>{}},subscribeTdp:()=>()=>{},readOnce:()=>{reads++;return pending},acquire:()=>()=>{},now:()=>10000});
 const stop=source.acquire();listener({top:{ts:9900,hwDown:false,tdpW:19},fps:{ts:9900,pid:2077,processCreated:'123456789',fps:120,fpsSource:'hwinfo-presented',fpsObservedAt:9900},hwDown:false});resolve(null);await flush();
 check('Late one-shot source read cannot overwrite a newer passive uniform event',()=>{assert.equal(source.sample().values.fps,120);assert.equal(reads,1)});stop();
}
{
 let closed=null;const deps={target:()=>null,nonce:()=> 'recovery-session-00000001',now:()=>10000,sample:()=>m.hudFromUniformSnapshot(null),acquire:()=>()=>{},observe:()=>()=>{},setTimer:()=>0,clearTimer:()=>{},invoke:async(cmd,args)=>{if(cmd==='desktopHud.status')return {available:true,id:41,nonce:'previous-main-source-00001'};if(cmd==='desktopHud.close'){closed=args;return true}throw Error('Unexpected')}};
 const owner=m.createDesktopHudOwner(deps);assert(!(await owner.available()));check('Reloaded owner reports pre-existing native HUD as uncertain, not absent',()=>assert(owner.visible()));
 assert((await owner.setVisible(false,m.normalizeMonitorOutput())).confirmed);check('Reloaded main source closes exact native descriptor before another route can open',()=>assert.deepEqual(closed,{hudId:41,nonce:'previous-main-source-00001',closeTriggerV1:'output-switch'}));await owner.dispose();
}
{
 const port={available:async()=>true,visible:()=>true,state:()=> 'unknown',setVisible:async()=>({confirmed:false})};const hidden={available:async()=>false,visible:()=>false,state:()=> 'hidden',setVisible:async()=>({confirmed:true})};
 const router=m.createHudCarrierRouter(port,hidden);check('Potential visibility is not misreported as confirmed YMCC output in UI state',()=>assert.equal(router.state(),'unknown'));
}
const report={passed:cases.length,cases,physicalMousePassVerified:false,actualNativeWindow:false,scope:'Exact production desktop owner, dual carrier routing, shared sample source and data admission with inert native/IO/timers. Not native/game/CPU acceptance.'};console.log(JSON.stringify(report,null,2));
} finally {
 try { stop?.(); } finally {
  for(const [key,value] of Object.entries(previous))value===undefined?delete process.env[key]:process.env[key]=value;
 }
}
})(monitorMemoryTemp());
