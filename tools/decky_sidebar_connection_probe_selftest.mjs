import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {root,load} from './fixtures/decky_game_memory_store.mjs';
import {createMirrorHostFixture} from './fixtures/decky_mirror_host_fixture.mjs';
import {displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';

const requestedOutput = process.env.YMCC_DECKY_ARTIFACT_ROOT;
assert(requestedOutput === undefined || requestedOutput.trim(), 'Decky fixture output must not be blank');
const validation = requestedOutput === undefined
  ? null
  : displayOwnerDirectory(path.join(displayOwnerDirectory(requestedOutput), 'validation'));

function reportResult(filename, report, exclusive = false) {
  if (!validation) {
    console.log(JSON.stringify(report));
    return;
  }
  fs.mkdirSync(validation, {recursive: true});
  displayOwnerDirectory(validation);
  const destination = path.join(validation, filename);
  const existing = fs.lstatSync(destination, {throwIfNoEntry: false});
  if (existing && (!existing.isFile() || existing.isSymbolicLink() || existing.nlink !== 1 ||
      path.relative(destination, fs.realpathSync.native(destination)))) {
    throw Error('Decky connection receipt must be an ordinary file');
  }
  fs.writeFileSync(destination, JSON.stringify(report, null, 2), {flag: existing && !exclusive ? 'w' : 'wx'});
}
const context=load(fs.readFileSync(path.join(root,'decky-plugin/src/steamRunningContext.ts'),'utf8'));
const {ReadOnlyMirrorRelay}=load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':context});
const runId='a'.repeat(32),replies=[],tests=[];let reads=0,writes=0;
const relay=new ReadOnlyMirrorRelay({read:async()=>({generation:1,ready:true,game:null,provenance:{kind:'ymcc-native',pid:123},fan:{supported:false,enabled:false,preset:'balanced',choices:[]}}),observe:()=>()=>{},reply:async(connection,message)=>{replies.push(message);return true;},execute:async()=>{writes++;throw Error('No writes in connection test');}});
const read=relay.deps.read;relay.deps.read=()=>{reads++;return read();};
async function check(name,fn){await fn();tests.push(name);}
const checkSelected=check;
const peerRejectionCase='host rejection reports bounded scalar evidence without accepting stale snapshot or write';
const recoveryExhaustionCase='global recovery exhaustion uses the existing manual status without granting repair';
function loadSidebarUi(){
 const ipc={invoke:async()=>{},on:()=>()=>{}};
 const bridge=name=>fs.readFileSync(path.join(root,'src/bridge',name+'.ts'),'utf8');
 const power=load(bridge('powerLifecycleState'),{'./ipc':ipc});
 return load(bridge('deckySidebar'),{'./ipc':ipc,'./powerLifecycleState':power});
}
function checkRecoveryExhaustion(){
 const ui=loadSidebarUi();
  const state={enabled:true,steamKnown:true,steamRunning:true,pid:0,revision:1,phase:'frontend-attached',reason:'retained-frontend-connected'};
  assert.equal(ui.deckyConnectionSummary(state).label,'正在接续服务');
  const terminal={...state,recovery:{phase:'manual-required',attempted:true,reason:'global-recovery-exhausted'}};
  assert.equal(ui.deckyConnectionSummary(terminal).label,'需要手动修复');
  assert.equal(ui.deckySidebarCanRepair(terminal),ui.deckySidebarCanRepair(state));
  assert.equal(ui.deckySidebarCanRepair({...terminal,phase:'starting'}),false);
  assert.equal(ui.deckyConnectionSummary({...terminal,enabled:false}).label,'已关闭');
  const backend={...terminal,recovery:{...terminal.recovery,reason:'official-backend-unavailable'}};
  assert.equal(ui.deckyConnectionSummary(backend).detail,'Decky 后台未能恢复');
  assert.equal(ui.deckyConnectionSummary(backend).tone,'warning');
  assert.equal(ui.deckySidebarCanRepair(backend),ui.deckySidebarCanRepair(state));
  assert.equal(ui.deckyConnectionSummary({...backend,enabled:false}).label,'已关闭');
}
if(process.argv.includes('--host-peer-rejection-only')){
 relay.dispose();
 await checkSelected(peerRejectionCase,checkHostPeerRejection);
 reportResult('CONNECTION-HOST-PEER-REJECTION-SELFTEST.json', {passed:tests.length,tests,scope:'Selected actual host request admission and diagnostic only',realHardware:false}, true);
 console.log('Connection host peer rejection PASS '+tests.length);
}else if(process.argv.includes('--exhaustion-only')){
 relay.dispose();
 await checkSelected(recoveryExhaustionCase,checkRecoveryExhaustion);
 reportResult('CONNECTION-EXHAUSTION-SELFTEST.json', {passed:tests.length,tests,scope:'Selected UI projection only; not the full connection probe',realHardware:false});
 console.log('Connection exhaustion projection PASS '+tests.length);
}else{
const request=extra=>relay.request({connection:'1',runId,request:{command:'snapshot',runId,clientId:'probe-client',...extra}});
await check('ordinary snapshot may reuse a cache, fresh probe forces a native read and correlated reply',async()=>{await request({});const first=replies.at(-1).snapshot.revision;assert.equal(reads,1);await request({});assert.equal(reads,1);await request({probeId:'probe:probe-client:1'});assert.equal(reads,2);assert.equal(replies.at(-1).probeId,'probe:probe-client:1');assert.ok(replies.at(-1).snapshot.revision>first);assert.equal(replies.at(-1).snapshot.provenance.pid,123);assert.equal(writes,0);});
await check('a second test has a distinct correlation and does not acknowledge an older request',async()=>{await request({probeId:'probe:probe-client:2'});assert.equal(reads,3);assert.equal(replies.at(-1).probeId,'probe:probe-client:2');assert.equal(writes,0);});
await check('invalid probe identifiers never read state or send a fabricated confirmation',async()=>{for(const probeId of ['',123,'probe:../path:1','x'.repeat(512)]){const before=[reads,replies.length];await request({probeId});assert.deepEqual([reads,replies.length],before);}});
await check('pause is not a test and ends demand',async()=>{const before=reads;await request({subscribe:false,probeId:'probe:probe-client:3'});assert.equal(reads,before);});
relay.dispose();
const main=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8'),runtime=fs.readFileSync(path.join(root,'native/decky_sidebar_runtime.h'),'utf8');
// Bound the one actual C++ member, not the next distant comment. Adjacent
// preparation/ready members legitimately own lifecycle locks; the watch callback
// below must still reject one inside its own body. Comments/quoted braces skip.
function runtimeMember(source,signature){
 const start=source.indexOf(signature);assert(start>=0,'Native member missing');assert.equal(source.indexOf(signature,start+signature.length),-1,'Native member ambiguous');
 const open=source.indexOf('{',start+signature.length);assert(open>start,'Native member body missing');
 let depth=0,mode='code',quote=0,escaped=false;
 for(let at=open;at<source.length;at++){
  const value=source[at],next=source[at+1],code=source.charCodeAt(at);
  if(mode==='line'){if(code===10)mode='code';continue;}
  if(mode==='block'){if(value==='*'&&next==='/'){mode='code';at++;}continue;}
  if(mode==='quote'){if(escaped){escaped=false;continue;}if(code===92){escaped=true;continue;}if(code===quote)mode='code';continue;}
  if(value==='/'&&next==='/'){mode='line';at++;continue;}
  if(value==='/'&&next==='*'){mode='block';at++;continue;}
  if(code===34||code===39){mode='quote';quote=code;continue;}
  if(value==='{')depth++;else if(value==='}'&&--depth===0)return source.slice(start,at+1);
 }
 assert.fail('Native member body incomplete');
}

function assertLaunchAdmissionWiring(source){
 const code=nativeCodeTokens(source);
 const has=text=>assert.ok(code.includes(nativeCodeTokens(text)),text);
 has(`if(current.pid!=session.pid||current.created!=session.created||current.root!=session.root)
   return {false,"steam-session-changed",true};`);
 has(`if(state.value("known",false)&&state.value("running",false)&&mode=="desktop"){
   ymcc::deckysidebar::LaunchAdmission refusal{false,"steam-bigpicture-required",false,"desktop"};
   refusal.modeSteamPid=session.pid;refusal.modeSteamBirth=session.created;refusal.modePowerGeneration=power;
   return refusal;
 }`);
 // Keep the loaded decision contiguous: neither authorized retention bypasses
 // the residue check, and neither grants a second Loader on this document.
 has(`if(state.value("known", false)&&state.value("running", false)){
   if(mode=="bigpicture"){
     if(!ymcc::deckysession::bigPicture(session,state))return {false,"steam-ui-state-pending",true};
     const auto loaded=state.find("deckyFrontendLoaded");
     if(loaded==state.end()||!loaded->is_boolean())return {false,"decky-context-state-pending",true};
     if(loaded->get<bool>()){
       if(!ymcc::deckyupdate::retainedResidueMatchesLoader(state,ymcc::deckyidentity::version))return {false,"decky-context-already-loaded",false};
       const auto frontend=ymcc::deckymirror::frontendBuildId(POWER_CONTROL_DIR+L"\\\\decky\\\\plugins\\\\ymcc-sidebar\\\\dist\\\\index.js");
       if(g_deckyUpdateRecovery.allowsRetainedFrontend(session,state,frontend,ymcc::deckyidentity::version))return {true,"retained-frontend-rebind",false,{},true};
       if(!g_deckyUpdateRecovery.frontendUpdateSource(session,state,frontend,ymcc::deckyidentity::version).empty())return {true,"retained-frontend-update",false,{},true};
       if(g_deckyUpdateRecovery.waitsForFrontendUpdateBackend(session,state,frontend,ymcc::deckyidentity::version))return {false,"decky-frontend-update-backend-pending",true};
       return {false,"decky-context-already-loaded",false};
     }
     ymcc::deckysidebar::LaunchAdmission ready{true};
     if(current==session&&power==currentPowerGeneration())ready.bindingScope={session,account.value,power,state.value("modeEpoch",std::string{})};
     return ready;
   }
 }
 return {false,"steam-ui-state-pending",true,state.value("reason",std::string{})};`);
 assert.ok(!code.includes('steam-restart-observation-only'));
}
await check('existing Steam restoration is confined to enabled Decky and validates identity/mode',()=>{
 const init=runtimeMember(main,'static void deckySidebarInitialize()');
 const admission=runtimeMember(init,'[]() -> ymcc::deckysidebar::LaunchAdmission');
 assertLaunchAdmissionWiring(admission);assert.match(runtime,/!state_.enabled/);
 for(const [valid,broken] of [['false, "decky-context-state-pending"','true, "decky-context-state-pending"'],
   ['false,"steam-bigpicture-required"','true,"steam-bigpicture-required"'],
   ['false, "decky-context-already-loaded"','true, "decky-context-already-loaded"'],
   ['if(g_deckyUpdateRecovery.allowsRetainedFrontend','if(true || g_deckyUpdateRecovery.allowsRetainedFrontend']]){
   const edited=admission.replace(valid,broken);assert.notEqual(edited,admission);
   assert.throws(()=>assertLaunchAdmissionWiring(edited),{name:'AssertionError'});
 }
});
// Strip comments and only outside-string whitespace when checking the exact
// diagnostic closure. A commented-out repair or a wrong stage must not pass.
function nativeCodeTokens(source){
 let result='',mode='code',quote=0,escaped=false;
 for(let at=0;at<source.length;at++){
  const value=source[at],next=source[at+1],code=source.charCodeAt(at);
  if(mode==='line'){if(code===10)mode='code';continue;}
  if(mode==='block'){if(value==='*'&&next==='/'){mode='code';at++;}continue;}
  if(mode==='quote'){result+=value;if(escaped){escaped=false;continue;}if(code===92){escaped=true;continue;}if(code===quote)mode='code';continue;}
  if(value==='/'&&next==='/'){mode='line';at++;continue;}
  if(value==='/'&&next==='*'){mode='block';at++;continue;}
  if(code===34||code===39){mode='quote';quote=code;result+=value;continue;}
  if(code>32)result+=value;
 }
 return result;
}
await check('transport recovery nudge wakes the owning worker without joining it or granting Steam startup',()=>{
 const signature='bool requestTransportRecovery()';
 // Older runtimes had a distinct pendingSafetyStop_ latch. The current
 // runtime publishes OFF and increments intent under the same state lock.
 const pending=/\bpendingSafetyStop_\b/.test(runtime);
 if(!pending){
  const setEnabled=nativeCodeTokens(runtimeMember(runtime,'const std::function<void()>& requireEnableCurrent = {})'));
  const validateStop=code=>{
   const publish=code.indexOf('constautopublishIntent=[&]{{std::lock_guardstateLock(stateMutex_);');
   const off=code.indexOf('state_.enabled=enabled;',publish);
   const intent=code.indexOf('++intent_;',off);
   const end=code.indexOf('if(withOwner)withOwner(publishIntent);elsepublishIntent();');
   assert.ok(publish>=0&&off>publish&&intent>off&&end>intent);
   assert.ok(code.includes('if(!enabled){{std::lock_guardstateLock(stateMutex_);stopping_=true;}cancelPending();'));
  };
  validateStop(setEnabled);
  for(const mutation of ['state_.enabled=enabled;','++intent_;','stopping_=true;'])
   assert.throws(()=>validateStop(setEnabled.replace(mutation,'')),assert.AssertionError);
 }
 const safe=method=>{
  const code=nativeCodeTokens(method);
  assert.doesNotMatch(code,/lifecycleMutex_|startOwned\(/);
  for(const expected of [
   'if(exitFenced_.load(std::memory_order_acquire))return false;',
   'std::lock_guard stateLock(stateMutex_);',
   pending?'if(pendingSafetyStop_.active(intent_) || stopping_||!state_.enabled||!state_.steamKnown||!state_.steamRunning)return false;'
          :'if(stopping_||!state_.enabled||!state_.steamKnown||!state_.steamRunning)return false;',
   'if(!transportRecoveryNudge_.request(intent_,config_.healthPowerReader,nullptr,&changed))return false;',
   'if(changed)notifyListenerFacts();',
  ])assert.ok(code.includes(nativeCodeTokens(expected)),expected);
 };
 const method=runtimeMember(runtime,signature);safe(method);
 for(const gate of ['stopping_||','!state_.enabled||','!state_.steamKnown||','||!state_.steamRunning'])
  assert.throws(()=>safe(method.replace(gate,'')),assert.AssertionError);
 for(const injected of ['std::lock_guard lock(lifecycleMutex_);','startOwned(0);'])assert.throws(()=>safe(method.replace(signature+' {',signature+' { '+injected)),assert.AssertionError);
 assert.throws(()=>safe(method.replace('if(changed)notifyListenerFacts();','notifyListenerFacts();')),assert.AssertionError);
 assert.throws(()=>runtimeMember(runtime+signature+' {}',signature),/ambiguous/);
});
await check('terminal owned watch queues recovery even if page health appears normal; diagnostic callback does not own repair',()=>{
 const ended=runtimeMember(runtime,'else if(packet.kind==Packet::Kind::ended||packet.kind==Packet::Kind::failed)');
 const verify=source=>assert.ok(nativeCodeTokens(source).includes(nativeCodeTokens(`
  if(parkListenerBoundary(reason,intent,process?BindingMode::refresh:BindingMode::retained,true))continue;
  if(enabled&&known&&steam&&launchAllowed(intent)){
   connectionFallback.failed(ConnectionRecoveryWindow::Action::reconnect,GetTickCount64());
   connectionFallback.failed(ConnectionRecoveryWindow::Action::recycle,GetTickCount64());
   outageWatchRequested=true;outage.begin(GetTickCount64(),intent,{},true);
  }`)),'Terminal watch recovery must be owned by the worker and fenced by current launch admission');
 verify(ended);
 for(const broken of [ended.replace('outageWatchRequested=true;','/* outageWatchRequested=true; */'),ended.replace('&&launchAllowed(intent)','')]){
  assert.notEqual(broken,ended);assert.throws(()=>verify(broken),assert.AssertionError);
 }
 const diagnostic=runtimeMember(main,'static void deckySidebarOwnedBindingDiagnostic(const json& detail,const char* packetKind=nullptr)');
 const init=runtimeMember(main,'static void deckySidebarInitialize()');
 assert.ok(nativeCodeTokens(init).includes('config.bindingDiagnosticBorrowed=deckySidebarOwnedBindingDiagnostic;'));
 assert.doesNotMatch(nativeCodeTokens(diagnostic),/requestTransportRecovery\(/);
});
await check('startup attachment returns initialization without opening business writes and ready reattaches the same peer',async()=>{
 const host=await createMirrorHostFixture({invoke:async(command)=>command==='deckySidebar.mirrorAttach'?{connected:true,connection:'1',runId,owner:'YMCC-native',pid:123}:true});
 try {const flush=async()=>{for(let i=0;i<200;i++)await Promise.resolve();await new Promise(resolve=>setImmediate(resolve));await new Promise(resolve=>setImmediate(resolve));};await flush();assert.equal(host.counts.attaches,1);assert.equal(host.replies.at(-1).message.snapshot.ready,false);assert.match(host.replies.at(-1).message.snapshot.notice,/正在初始化/);assert.deepEqual(host.replies.at(-1).message.snapshot.provenance,{kind:'ymcc-native',pid:123},'initialization preserves the native connection proof while controls stay unready');
  for(const key of ['power','schedule','capabilities','saves','speedApply','frameApplies','touchpadSaves','monitorSaves'])assert.equal(host.counts[key],0,key+' stays untouched during initialization');
  host.ready();await flush();assert.equal(host.counts.attaches,2);assert.equal(host.replies.at(-1).message.snapshot.ready,true);assert.deepEqual(host.replies.at(-1).message.snapshot.provenance,{kind:'ymcc-native',pid:123});
 }finally{host.stop();}
});
await check(peerRejectionCase,checkHostPeerRejection);
await check('proven elevated desktop refusal keeps its specific UI reason ahead of stale recovery status',()=>{
 const ui=loadSidebarUi();
 for(const phase of ['recovering','manual-required']){const state={enabled:true,steamKnown:true,steamRunning:true,pid:0,revision:1,phase:'failed',reason:'launch-failed',launchStage:'shell-token-elevated',error:5,recovery:{phase,attempted:true}};
  const summary=ui.deckyConnectionSummary(state);assert.equal(summary.label,'启动权限不满足');assert.match(summary.detail,/Windows 桌面也在以管理员权限运行/);assert.match(summary.detail,/恢复普通权限后.*自动重试/);assert.match(summary.detail,/shell-token-elevated/);assert.equal(summary.tone,'warning');assert.equal(ui.deckySidebarCanRepair(state),false);}
});
await check(recoveryExhaustionCase,checkRecoveryExhaustion);
reportResult('CONNECTION-PROBE-SELFTEST.json', {passed:tests.length,tests,realHardware:false,productionRelay:true});console.log('Connection probe PASS '+tests.length);
}

async function checkHostPeerRejection(){
 const host=await createMirrorHostFixture({readHooks:{diagnostic:async args=>{if(args.event.endsWith('-host-peer-rejected'))throw Error('Inert IPC failure');}}});
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 const current={connection:'22',runId,connected:true,revision:31,connectionRevision:22};
 const retired={...current,connection:'21',revision:30,connectionRevision:21};
 const request=(peer,command='snapshot',extra={})=>host.emit('deckySidebar.mirrorRequest',{...peer,request:{command,runId,probeId:'probe:private:1',secret:'not-for-logs',...extra}});
 const receipts=()=>host.diagnostics.filter(row=>row.event==='mirror-snapshot-host-peer-rejected');
 const wallpaper=()=>host.diagnostics.filter(row=>row.event==='mirror-wallpaper-host-peer-rejected');
 try{
  host.ready();await flush();host.emit('deckySidebar.mirrorPeer',current);await flush();
  const before={counts:{...host.counts},replies:host.replies.length,timers:host.controllerTimerCount()};
  for(let i=0;i<64;i++)request(retired,'fan.setEnabled');
  request(retired,'wallpaper.context',{visible:false,contextSeq:19});
  for(const contextSeq of [-1,1.5,'19',undefined,Number.MAX_SAFE_INTEGER+1])request(retired,'wallpaper.context',{visible:true,contextSeq});
  assert.equal(wallpaper().length,0);
  for(let i=0;i<64;i++)request(retired,'wallpaper.context',{visible:true,contextSeq:19,appId:'570'});
  for(const revision of [-1,1.5,NaN,undefined])request({...retired,revision});
  assert.equal(receipts().length,0);
  for(let i=0;i<64;i++)request(retired);
  await flush();
  assert.deepEqual(receipts(),Array(8).fill({event:'mirror-snapshot-host-peer-rejected',revision:30,connectionRevision:21}));
  assert.deepEqual(wallpaper(),Array(8).fill({event:'mirror-wallpaper-host-peer-rejected',revision:30,connectionRevision:21,contextSeq:19}));
  assert.deepEqual({counts:{...host.counts},replies:host.replies.length,timers:host.controllerTimerCount()},before);
  host.advanceController(299999);request(retired);request(retired,'wallpaper.context',{visible:true,contextSeq:20});assert.equal(receipts().length,8);assert.equal(wallpaper().length,8);
  host.advanceController(1);request(retired);request(retired,'wallpaper.context',{visible:true,contextSeq:20});assert.equal(receipts().length,9);assert.equal(wallpaper().at(-1)?.contextSeq,20);
  request(current,'wallpaper.context',{visible:true,contextSeq:1});assert.equal(wallpaper().length,9);
  request(current);await flush();
  assert.equal(receipts().length,9);assert.equal(host.replies.at(-1)?.connection,current.connection);
  assert.equal(host.replies.at(-1)?.message.snapshot.ready,true);
 }finally{host.stop();}
}
