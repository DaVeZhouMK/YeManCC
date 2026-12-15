// Production adapter regression. All runtime IO is mocked; never controls Steam/game/hardware.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {monitorMemoryTemp,importMonitorBundle} from './fixtures/hwinfo_fixture_output.mjs';
const workspace='G:/YeManCC-Work',require=createRequire(path.resolve('package.json'));
assert(!process.env.ESBUILD_BINARY_PATH,'Unset ESBUILD_BINARY_PATH for this fixture');
function workspaceFile(file){const physical=fs.realpathSync.native(file),relative=path.relative(workspace,physical);assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&fs.statSync(physical).isFile());return physical;}
await (async out=>{
const esbuild=workspaceFile(require.resolve('esbuild'));
const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:workspaceFile(createRequire(esbuild).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));Object.assign(process.env,scoped);let stop,releasePower;
try{
const {build,stop:stopBuild}=require(esbuild);stop=stopBuild;
const stubs={
 performanceSchedule:`export function continuousControlsFromSchedule(){throw Error('Unexpected schedule access')}
 export const snapshotPerformanceSchedule=continuousControlsFromSchedule;`,
 ipc:`export function on(){return ()=>{}};export async function invoke(cmd,args,options){if(cmd==='power.lifecycle'){await globalThis.__monitorOutputFixture?.beforePowerRead?.();return {phase:'ready',known:true,generation:17,suspendSerial:2,observedNotificationSequence:4,publicationRevision:9,hardwareWritesAllowed:true,notificationPending:false};}const h=globalThis.__monitorOutputFixture;h.calls.push({cmd,args,options});if(cmd==='steam.settings.get'){await h.beforeSteamRead?.();return structuredClone(h.read);}if(cmd==='steam.settings.set')return structuredClone(h.write);throw Error('Unexpected IPC: '+cmd);}`,
 deckySidebar:`export const deckySidebar={async get(){const h=globalThis.__monitorOutputFixture;h.calls.push({cmd:'deckySidebar.get'});return h.session}};`,
 settingsRepository:`export async function readSettingsSection(){return {}};export async function saveSettingsSection(){};export async function updateSettings(){throw Error('unexpected settings write')};export async function loadSettings(){throw Error('unexpected settings read')};export function cachedBootStartupReceiptOwner(){};export const loadScopedSettings=loadSettings;export const updateSettingsWithReceipt=updateSettings;export class SettingsPowerSuperseded extends Error {};export async function updateMonitorEditorWithReceipt(){throw Error("Unexpected editor write")};export async function updateMonitorUnderlayWithReceipt(){throw Error("Unexpected underlay write")};export class MonitorUnderlayWriteConflict extends Error {}`,
 yeman:`const h=()=>globalThis.__monitorOutputFixture;const read=value=>{if(h().rtssReadFault)throw Error('RTSS_READ_UNAVAILABLE');return value};export async function rtssRunning(){return read(h().backend!==false)};export async function toggleRtss(){throw Error('unexpected backend restart')};export async function readOverlayLayout(){return read(h().layout)};export async function monitorOn(layout,distinguishUnknown){if(layout!==h().layout||distinguishUnknown!==true)throw Error('unexpected visibility query');if(h().osdFault)throw Error('unreadable OSD');return h().osd===null?null:h().osd!==false};export async function readRtssMonitorState(checkVisibility){const layout=read(h().layout);return {layout,visible:checkVisibility?.(layout)===false?false:h().paired? h().paired.visible:await monitorOn(layout,true).catch(()=>null)}};export async function readRtssZoom(){return read(2)};export async function setOverlayLayout(value,_zoom,_owner,_power,options){if(options?.visibilityOnly){if(value!=='off')throw Error('not a hide');h().calls.push({cmd:'rtss.hideOnly',args:value});if(h().hideGate)await h().hideGate;if(h().hideFault)throw Error('RTSS_HIDE_UNCONFIRMED');h().osd=false;return {mode:h().backend===false?'absent':'hidden'}}h().calls.push({cmd:'rtss.layout',args:value});h().osd=value!=='off';h().layout=value==='off'?'Empty.ovl':({W:'YeManOBS-W-1.ovl',L:'YeManOBS-L-1.ovl',J:'YeManOBS-JJ-1.ovl'})[value];return {mode:'live'}};`,
};
const built=await build({stdin:{loader:'ts',resolveDir:process.cwd(),contents:`export * from './src/bridge/monitorOutput.ts';export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/powerLifecycleState.ts';`},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'memory-IO',setup(b){b.onResolve({filter:/^\.\/(ipc|deckySidebar|settingsRepository|yeman|performanceSchedule)$/},args=>({path:args.path.slice(2),namespace:'memory'}));b.onLoad({filter:/.*/,namespace:'memory'},args=>({contents:stubs[args.path],loader:'ts'}));}}]});
const m=await importMonitorBundle(built,'hud-output-confirmation');
releasePower=m.onSharedPowerLifecycle(()=>{});for(let i=0;i<30;i++)await Promise.resolve();
assert.deepEqual(m.sharedPowerWriteScope(m.getSharedPowerLifecycle()),[17,2,4]);
const live={ok:true,available:true,pending:false,via:'live',liveConfirmed:true,position:1,detail:4,scale:.8,opacity:1,saturation:1};
let passed=0;function reset(){globalThis.__monitorOutputFixture={calls:[],session:{steamKnown:true,steamRunning:true},read:{...live},write:{...live,position:0,applicationConfirmed:true},layout:'YeManOBS-W-1.ovl'};return globalThis.__monitorOutputFixture;}
function check(label,fn){fn();passed++;console.log('PASS '+label);}
const unregister=m.registerYmccHudOutputAdapter({async globalFor(){const h=globalThis.__monitorOutputFixture;if(h.scopeFault)throw Error('fixture carrier routing failed');return h.desktop===true},async available(){if(globalThis.__monitorOutputFixture.capFault)throw Error('fixture carrier status failed');return true},async visible(){return false},async state(){const h=globalThis.__monitorOutputFixture;if(h.stateFault)throw Error('fixture HUD state unavailable');return h.visibility??'hidden'},async setVisible(show){globalThis.__monitorOutputFixture.calls.push({cmd:'ymcc.show',args:show});return {confirmed:true}}});
const prefs=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymccCarrier:'steam-preferred'});
const desktopPrefs={...prefs,ymccCarrier:'desktop'};
{
 const h=reset();
 h.read={ok:false,available:false,reason:'steam-monitor-power-expired'};
 h.session={steamKnown:true,steamRunning:false};
 await assert.rejects(m.readMonitorOutputRuntime({...prefs,output:'steam'}),/MONITOR_OUTPUT_REQUEST_EXPIRED/);
 const result=await m.monitorOutputCoordinator.apply(prefs);
 check('Steam power refusal cannot be treated as known-offline during capability selection',()=>{
  assert.equal(result.ok,false);
  assert.equal(result.phase,'preflight');
  assert(h.calls.every(call=>call.cmd==='steam.settings.get'||call.cmd==='deckySidebar.get'));
 });
}

{
 const h=reset();
 const initial=m.getSharedPowerLifecycle();
 let current=initial;
 const permit=m.captureSharedPowerPublicationPermit(()=>current);
 assert(permit);
 h.beforeSteamRead=()=>{current={...initial,publicationRevision:initial.publicationRevision+1};};
 await assert.rejects(m.readMonitorOutputRuntime({...prefs,output:'steam'},permit),/MONITOR_OUTPUT_REQUEST_EXPIRED/);
 check('runtime Steam read preserves the original publication and rejects its retired receipt',()=>{
  assert.deepEqual(h.calls.find(call=>call.cmd==='steam.settings.get').args,{scope:'monitor',...permit.wire});
 });
 h.calls.length=0;
 await assert.rejects(m.readMonitorOutputRuntime({...prefs,output:'steam'},permit),/MONITOR_OUTPUT_REQUEST_EXPIRED/);
 check('stale runtime permit cannot start a Steam query',()=>assert.deepEqual(h.calls,[]));
}

{
 const initial=m.getSharedPowerLifecycle();
 let power=initial, checks=0, accepted=0;
 const request=caller=>m.monitorOutputCoordinator.apply(prefs,{},caller,m.captureSharedPowerPublicationPermit(()=>power));
 reset();
 assert((await request(async()=>{++checks;return true;})).ok);
 const lastCheck=checks;
 checks=0;
 const h=reset();
 const unsubscribe=m.onMonitorOutputApplied(()=>{++accepted;});
 try {
  const expired=await request(async()=>{
   if(++checks===lastCheck){
    await Promise.resolve();
    power={...initial,notificationPending:true,publicationRevision:initial.publicationRevision+1};
   }
   return true;
  }).then(()=>false,error=>String(error).includes('MONITOR_OUTPUT_REQUEST_EXPIRED'));
  check('final async caller check cannot publish a monitor output receipt after power retirement',()=>{
   assert(h.calls.some(call=>call.cmd==='ymcc.show'&&call.args===true));
   assert.equal(expired,true);
   assert.equal(accepted,0);
  });
 }finally{unsubscribe();}
}
{
 const h=reset();
 const initial=m.getSharedPowerLifecycle();
 let power=initial, checks=0, release, entered;
 const onWait=new Promise(resolve=>{entered=resolve;});
 const permit=m.captureSharedPowerPublicationPermit(()=>power);
 assert(permit);
 const work=m.monitorOutputCoordinator.apply(prefs,{},async()=>{
  if(++checks===2){
   await new Promise(resolve=>{release=resolve;entered();});
  }
  return true;
 },permit);
 await onWait;
 power={...initial,notificationPending:true,publicationRevision:initial.publicationRevision+1};
 release();
 const expired=await work.then(()=>false,error=>String(error).includes('MONITOR_OUTPUT_REQUEST_EXPIRED'));
 check('queued output is fenced before any IO after a retired caller check',()=>{
  assert.equal(expired,true);
  assert.equal(checks,2);
  assert.deepEqual(h.calls,[]);
 });
}
{
 const h=reset();
 const permit=m.captureSharedPowerPublicationPermit();
 assert(permit);
 const result=await m.monitorOutputCoordinator.applyScoped(prefs,permit,()=>true);
 check('scoped output apply forwards the original publication and scope through actual Steam IPC',()=>{
  assert(result.ok,JSON.stringify(result));
  assert.deepEqual(h.calls.find(call=>call.cmd==='steam.settings.get').args,{scope:'monitor',...permit.wire});
  const writes=h.calls.filter(call=>call.cmd==='steam.settings.set');
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].args,{monitor:{position:0},awaitApplied:true,...permit.wire});
 });
}

{
 const h=reset();h.desktop=true;const rtss={...prefs,output:'rtss',rtssTemplate:'L'};
 assert((await m.monitorOutputCoordinator.apply(rtss)).ok);
 let release;h.hideGate=new Promise(resolve=>{release=resolve});
 let opened,closed,flipped;
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const desktop=m.monitorOutputCoordinator.apply(desktopPrefs).then(result=>{opened=result;return result});
 const off=m.monitorOutputCoordinator.apply({...desktopPrefs,enabled:false}).then(result=>{closed=result;return result});
 try {
  await turn();
  check('confirmed desktop ON and OFF cannot be blocked by the exact previous RTSS OSD retirement',()=>{
   assert.equal(opened?.applied,'ymcc');assert.equal(closed?.applied,'off');
   assert.equal(h.calls.filter(c=>c.cmd==='rtss.hideOnly').length,1);assert.equal(h.osd,true);
  });
  flipped=m.monitorOutputCoordinator.apply(rtss);await turn();
  assert.equal(h.calls.filter(c=>c.cmd==='rtss.layout').length,1,'old retirement must finish before the newer RTSS show');
 } finally {release();await Promise.all([desktop,off,flipped]);}
 assert.equal(h.osd,true,'late RTSS hide must not turn off the newer OSD');
 assert((await m.monitorOutputCoordinator.apply({...rtss,enabled:false})).ok);
}
for (const [visibility, applied] of [['shown','ymcc'],['armed','ymcc'],['hidden','off'],['unknown','unknown']]){
 const h=reset();Object.assign(h,{scopeFault:true,rtssReadFault:true,visibility});
 const state=await m.readMonitorOutputRuntime(desktopPrefs);
 check('desktop runtime reads only the owned HUD with unavailable RTSS: '+visibility,()=>{
  assert.equal(state.applied,applied);assert(state.ymccAvailable);
  assert.deepEqual([state.backend,state.rtssScale,state.rtssTemplate],[null,null,null]);assert.deepEqual(h.calls,[]);
 });
}
{
 const h=reset();Object.assign(h,{stateFault:true,capFault:true,scopeFault:true,osd:true});
 const custom=await m.readMonitorOutputRuntime(desktopPrefs);
 const rtss=await m.readMonitorOutputRuntime({...prefs,output:'rtss'});
 check('RTSS readback has its own receipt even if custom status and capability both fail',()=>{
  assert.equal(custom.applied,'unknown');assert(!custom.ymccAvailable);
  assert.equal(rtss.applied,'rtss');assert.equal(rtss.rtssTemplate,'W');assert.deepEqual(h.calls,[]);
 });
}
for (const output of ['rtss','steam']){
 const h=reset();h.rtssReadFault=true;
 await assert.rejects(m.readMonitorOutputRuntime({...prefs,output}),/RTSS_READ_UNAVAILABLE/);
 check('managed output does not fabricate RTSS readback on failure: '+output,()=>{});
}
for(const backend of [true,false]){
 const h=reset();Object.assign(h,{backend,rtssReadFault:true,hideFault:true});const result=await m.monitorOutputCoordinator.apply(prefs);
 check('custom Steam host opens without touching unrelated RTSS settings: '+backend,()=>{
  assert(result.ok);assert.equal(h.layout,'YeManOBS-W-1.ovl');
  assert.deepEqual(h.calls.filter(c=>c.cmd.startsWith('rtss.')||c.cmd==='ymcc.show').map(c=>[c.cmd,c.args]),[['ymcc.show',false],['ymcc.show',true]]);
 });
}
{
 const h=reset();Object.assign(h,{scopeFault:true,rtssReadFault:true,hideFault:true,osd:true});
 const opened=await m.monitorOutputCoordinator.apply(desktopPrefs);
 const closed=await m.monitorOutputCoordinator.apply({...desktopPrefs,enabled:false});
 check('standalone desktop ON/OFF do not read or modify an unowned RTSS OSD',()=>{
  assert(opened.ok);assert.equal(opened.applied,'ymcc');assert(closed.ok);assert.equal(closed.applied,'off');assert(h.osd);
  assert.deepEqual(h.calls.map(c=>[c.cmd,c.args]),[['ymcc.show',false],['ymcc.show',true],['ymcc.show',false]]);
 });
}
{
 const h=reset();h.read.pending=true;h.read.restartRequired=true;
 const result=await m.monitorOutputCoordinator.apply(prefs);
 check('stale pending intent plus fresh live proof permits real awaited hide',()=>{assert(result.ok,JSON.stringify({result,calls:h.calls}));assert.equal(result.applied,'ymcc');const writes=h.calls.filter(c=>c.cmd==='steam.settings.set');assert.equal(writes.length,1);assert.deepEqual(writes[0].args,{monitor:{position:0},awaitApplied:true,powerScope:[17,2,4]});assert.equal(writes[0].options.timeoutMs,25000);assert(h.calls.some(c=>c.cmd==='ymcc.show'&&c.args===true));});
}
for(const patch of [{liveConfirmed:false},{via:'file'},{ok:false},{available:false}]){
 const h=reset();Object.assign(h.read,patch);const result=await m.monitorOutputCoordinator.apply(prefs);
 check('unconfirmed Steam preflight never starts writes: '+JSON.stringify(patch),()=>{assert(!result.ok);assert.equal(result.phase,'preflight');assert(h.calls.every(c=>c.cmd==='steam.settings.get'||c.cmd==='deckySidebar.get'));});
}
for(const patch of [{pending:true,applicationConfirmed:false},{applicationConfirmed:false},{applicationConfirmed:undefined},{position:1},{liveConfirmed:false},{ok:false,reason:'settings-write-failed'},{ok:false,reason:'live-transport-uncertain'}]){
 const h=reset();Object.assign(h.write,patch);const result=await m.monitorOutputCoordinator.apply(prefs);
 check('unconfirmed application receipt blocks all later outputs: '+JSON.stringify(patch),()=>{assert(!result.ok);assert.equal(result.phase,'hide-steam');assert(!h.calls.some(c=>c.cmd==='rtss.layout'||c.cmd==='ymcc.show'));});
}
{
 const h=reset();h.session={steamKnown:true,steamRunning:false};h.read={ok:false,available:false};const result=await m.monitorOutputCoordinator.apply(prefs);
 check('confirmed Steam absence can use desktop carrier without Steam SET',()=>{assert(result.ok);assert(!h.calls.some(c=>c.cmd==='steam.settings.set'));assert(h.calls.some(c=>c.cmd==='ymcc.show'&&c.args));});
 const reject=await m.monitorOutputCoordinator.apply({...prefs,output:'steam'});check('confirmed Steam absence still rejects native Steam output',()=>assert(!reject.ok));
}
{
 const h=reset();h.read.pending=true;const state=await m.readMonitorOutputRuntime({...prefs,output:'steam'});
 check('runtime derives native Steam visibility from actual live position, not pending target',()=>assert.equal(state.applied,'unknown')); // RTSS and Steam are both currently visible.
 h.layout='Empty.ovl';const only=await m.readMonitorOutputRuntime({...prefs,output:'steam'});check('runtime detects one native live output correctly with stale pending',()=>assert.equal(only.applied,'steam'));
 h.read.liveConfirmed=false;const unconfirmed=await m.readMonitorOutputRuntime({...prefs,output:'steam'});check('runtime cannot prove absence from fallback data',()=>assert.equal(unconfirmed.applied,'unknown'));
}
for(const scenario of ['unknown','offline','file-only','live-on']){
 const h=reset();
 if(scenario==='unknown'){h.session=null;h.read=null;}
 if(scenario==='offline'){h.session={steamKnown:true,steamRunning:false};h.read={ok:false,available:false};}
 if(scenario==='file-only')h.read={...live,via:'file'};
 const desired={...prefs,output:'rtss',rtssTemplate:'L'};
 const shown=await m.monitorOutputCoordinator.apply(desired);
 const readback=await m.readMonitorOutputRuntime(desired);
 const hidden=await m.monitorOutputCoordinator.apply({...desired,enabled:false});
 const after=await m.readMonitorOutputRuntime({...desired,enabled:false});
 check('RTSS apply/read/OFF ignore native Steam: '+scenario,()=>{
   assert(shown.ok);assert.equal(readback.applied,'rtss');assert.equal(readback.rtssTemplate,'L');
   assert(hidden.ok);assert.equal(after.applied,'off');assert(after.backend);
   assert.deepEqual(h.calls.map(c=>[c.cmd,c.args]),[['ymcc.show',false],['rtss.layout','L'],['ymcc.show',false],['rtss.layout','off']]);
 });
}
{
 const h=reset(),desired={...prefs,output:'rtss'};h.osd=false;
 const off=await m.readMonitorOutputRuntime(desired);
 h.osd=null;const incomplete=await m.readMonitorOutputRuntime(desired);
 h.osdFault=true;const unknown=await m.readMonitorOutputRuntime(desired);
 check('RTSS template alone cannot prove OSD visible and unreadable OSD is unknown',()=>{assert.equal(off.rtssTemplate,'W');assert.equal(off.applied,'off');assert.equal(incomplete.applied,'unknown');assert.equal(unknown.applied,'unknown');assert.deepEqual(h.calls,[]);});
}
{
 const h=reset(),desired={...prefs,output:'rtss'};
 const cases=[['',true,'unknown'],['third-party.ovl',true,'unknown'],['Empty.ovl',true,'off'],['',false,'off']];
 for(const [layout,backend,applied] of cases){
   Object.assign(h,{layout,backend,osdFault:true});
   const runtime=await m.readMonitorOutputRuntime(desired);
   check('RTSS layout read scope: '+JSON.stringify([layout,backend]),()=>{
     assert.equal(runtime.applied,applied);assert.equal(runtime.rtssTemplate,null);assert.deepEqual(h.calls,[]);
   });
 }
}
for (const outcome of ['starts','visible','unknown-visibility','foreign-layout']) {
 const starts=outcome==='starts';
 const h=reset(),desired={...prefs,output:'rtss'};h.backend=!starts;
 let changed=false;
 const foreign=outcome==='foreign-layout';
 if (starts||foreign) Object.defineProperty(h,'layout',{get(){
   queueMicrotask(()=>{changed=true;h.backend=starts;});
   return foreign?'third-party.ovl':'YeManOBS-W-1.ovl';
 }});
 else Object.defineProperty(h,'osd',{get(){changed=true;h.backend=false;return outcome==='unknown-visibility'?null:true;}});
 const state=await m.readMonitorOutputRuntime(desired);
 check('RTSS process transition during readback invalidates the initial process sample: '+outcome,()=>{
   assert(changed);assert.equal(state.applied,'unknown');assert.equal(state.backend,null);
   assert.equal(state.rtssTemplate,foreign?null:'W');assert.deepEqual(h.calls,[]);
 });
}
{
 const h=reset(),desired={...prefs,output:'rtss'};
 // Directory A contains W with OSD off. Independent rediscovery for OSD
 // reaches directory B, where OSD is on; B cannot confirm A's template.
 h.paired={visible:false};h.osd=true;
 const state=await m.readMonitorOutputRuntime(desired);
 check('RTSS runtime cannot combine a template with visibility from another directory',()=>{
   assert.equal(state.rtssTemplate,'W');assert.equal(state.applied,'off');assert.deepEqual(h.calls,[]);
 });
}
{
 const h=reset();Object.assign(h,{capFault:true,scopeFault:true,osd:true});
 const receipt=await m.monitorOutputCoordinator.apply({...prefs,enabled:false});
 check('custom OFF uses the owned window without probing capabilities or touching RTSS',()=>{
  assert(receipt.ok);assert.equal(receipt.applied,'off');assert.equal(h.layout,'YeManOBS-W-1.ovl');assert.equal(h.osd,true);
  assert.deepEqual(h.calls.map(c=>[c.cmd,c.args]),[['ymcc.show',false]]);
 });
}
unregister();
{
 const h=reset();h.rtssReadFault=true;
 const state=await m.readMonitorOutputRuntime(prefs);
 check('unregistered desktop reports unknown, not a backend error or a close receipt',()=>{
  assert.equal(state.applied,'unknown');assert(!state.ymccAvailable);assert.equal(state.backend,null);assert.deepEqual(h.calls,[]);
 });
}
{
 const h=reset();Object.assign(h,{rtssReadFault:true,hideFault:true});
 const remove=m.registerYmccHudOutputAdapter({async globalFor(){throw Error('must not rediscover explicit desktop scope')},async available(){throw Error('desktop unavailable')},async visible(){return false},async setVisible(show){assert(!show);h.calls.push({cmd:'desktop.close'});return {confirmed:true}}});
 try{
  const unavailable=await m.monitorOutputCoordinator.apply(desktopPrefs);
  const off=await m.monitorOutputCoordinator.apply({...desktopPrefs,enabled:false});
  check('a failed desktop capability never reroutes explicit desktop ON/OFF to Steam or RTSS',()=>{
    assert(!unavailable.ok);assert.equal(unavailable.phase,'preflight');assert.equal(off.applied,'off');
    assert.deepEqual(h.calls,[{cmd:'desktop.close'}]);
  });
 }finally{remove()}
}
{
 const h=reset();
 const initial=m.getSharedPowerLifecycle();
 let current=initial;
 let confirmations=0;
 const permit=m.captureSharedPowerPublicationPermit(()=>current);
 assert(permit);
 h.beforePowerRead=()=>{
  ++confirmations;
  assert(permit.current());
  current={...initial,publicationRevision:initial.publicationRevision+1};
 };
 await assert.rejects(m.readMonitorOutputRuntime({...prefs,output:'steam'},permit),/MONITOR_OUTPUT_REQUEST_EXPIRED/);
 check('Steam runtime discards a successful read when the publication retires during final confirmation',()=>{
  assert.equal(confirmations,1);
  assert.deepEqual(h.calls.map(call=>call.cmd),['steam.settings.get','deckySidebar.get']);
  assert.deepEqual(h.calls[0].args,{scope:'monitor',...permit.wire});
 });
}
console.log('production monitor output adapter: '+passed+' cases passed; all IO mocked');
}finally{
 try{releasePower?.();}finally{try{stop?.();}finally{for(const [key,value] of Object.entries(previous))value===undefined?delete process.env[key]:process.env[key]=value;}}
}
})(monitorMemoryTemp());
