// Production adapter regression. All runtime IO is mocked; never controls Steam/game/hardware.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const workspace='G:/YeManCC-Work',require=createRequire(path.resolve('package.json'));
assert(!process.env.ESBUILD_BINARY_PATH,'Unset ESBUILD_BINARY_PATH for this fixture');
function workspaceFile(file){const physical=fs.realpathSync.native(file),relative=path.relative(workspace,physical);assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&fs.statSync(physical).isFile());return physical;}
await withHwinfoFixtureOutput(null,'hud-output-confirmation',async out=>{
const esbuild=workspaceFile(require.resolve('esbuild'));
const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:workspaceFile(createRequire(esbuild).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));Object.assign(process.env,scoped);let stop,releasePower;
try{
const {build,stop:stopBuild}=require(esbuild);stop=stopBuild;
const stubs={
 ipc:`export function on(){return ()=>{}};export async function invoke(cmd,args,options){if(cmd==='power.lifecycle')return {phase:'ready',known:true,generation:17,suspendSerial:2,observedNotificationSequence:4,publicationRevision:9,hardwareWritesAllowed:true,notificationPending:false};const h=globalThis.__monitorOutputFixture;h.calls.push({cmd,args,options});if(cmd==='steam.settings.get')return structuredClone(h.read);if(cmd==='steam.settings.set')return structuredClone(h.write);throw Error('Unexpected IPC: '+cmd);}`,
 deckySidebar:`export const deckySidebar={async get(){const h=globalThis.__monitorOutputFixture;h.calls.push({cmd:'deckySidebar.get'});return h.session}};`,
 settingsRepository:`export async function readSettingsSection(){return {}};export async function saveSettingsSection(){};export async function updateSettings(){throw Error('unexpected settings write')};export async function loadSettings(){throw Error('unexpected settings read')};export function cachedBootStartupReceiptOwner(){};export async function updateMonitorEditorWithReceipt(){throw Error("Unexpected editor write")};export async function updateMonitorUnderlayWithReceipt(){throw Error("Unexpected underlay write")};export class MonitorUnderlayWriteConflict extends Error {}`,
 yeman:`const h=()=>globalThis.__monitorOutputFixture;const read=value=>{if(h().rtssReadFault)throw Error('RTSS_READ_UNAVAILABLE');return value};export async function rtssRunning(){return read(h().backend!==false)};export async function toggleRtss(){throw Error('unexpected backend restart')};export async function readOverlayLayout(){return read(h().layout)};export async function monitorOn(layout,distinguishUnknown){if(layout!==h().layout||distinguishUnknown!==true)throw Error('unexpected visibility query');if(h().osdFault)throw Error('unreadable OSD');return h().osd===null?null:h().osd!==false};export async function readRtssZoom(){return read(2)};export async function setOverlayLayout(value,_zoom,_owner,_power,options){if(options?.visibilityOnly){if(value!=='off')throw Error('not a hide');h().calls.push({cmd:'rtss.hideOnly',args:value});if(h().hideFault)throw Error('RTSS_HIDE_UNCONFIRMED');h().osd=false;return {mode:h().backend===false?'absent':'hidden'}}h().calls.push({cmd:'rtss.layout',args:value});h().layout=value==='off'?'Empty.ovl':({W:'YeManOBS-W-1.ovl',L:'YeManOBS-L-1.ovl',J:'YeManOBS-JJ-1.ovl'})[value];return {mode:'live'}};`,
};
const built=await build({stdin:{loader:'ts',resolveDir:process.cwd(),contents:`export * from './src/bridge/monitorOutput.ts';export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/powerLifecycleState.ts';`},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'memory-IO',setup(b){b.onResolve({filter:/^\.\/(ipc|deckySidebar|settingsRepository|yeman)$/},args=>({path:args.path.slice(2),namespace:'memory'}));b.onLoad({filter:/.*/,namespace:'memory'},args=>({contents:stubs[args.path],loader:'ts'}));}}]});
const m=await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`);
releasePower=m.onSharedPowerLifecycle(()=>{});for(let i=0;i<30;i++)await Promise.resolve();
assert.deepEqual(m.sharedPowerWriteScope(m.getSharedPowerLifecycle()),[17,2,4]);
const live={ok:true,available:true,pending:false,via:'live',liveConfirmed:true,position:1,detail:4,scale:.8,opacity:1,saturation:1};
let passed=0;function reset(){globalThis.__monitorOutputFixture={calls:[],session:{steamKnown:true,steamRunning:true},read:{...live},write:{...live,position:0,applicationConfirmed:true},layout:'YeManOBS-W-1.ovl'};return globalThis.__monitorOutputFixture;}
function check(label,fn){fn();passed++;console.log('PASS '+label);}
const unregister=m.registerYmccHudOutputAdapter({async globalFor(){return globalThis.__monitorOutputFixture.desktop===true},async available(){if(globalThis.__monitorOutputFixture.capFault)throw Error('fixture carrier status failed');return true},async visible(){return false},async state(){return globalThis.__monitorOutputFixture.visibility??'hidden'},async setVisible(show){globalThis.__monitorOutputFixture.calls.push({cmd:'ymcc.show',args:show});return {confirmed:true}}});
const prefs=m.normalizeMonitorOutput({enabled:true,output:'ymcc'});
for (const [visibility, applied] of [['shown','ymcc'],['armed','ymcc'],['hidden','off'],['unknown','unknown']]){
 const h=reset();Object.assign(h,{desktop:true,rtssReadFault:true,visibility});
 const state=await m.readMonitorOutputRuntime(prefs);
 check('desktop runtime reads only the owned HUD with unavailable RTSS: '+visibility,()=>{
  assert.equal(state.applied,applied);assert(state.ymccAvailable);
  assert.deepEqual([state.backend,state.rtssScale,state.rtssTemplate],[null,null,null]);assert.deepEqual(h.calls,[]);
 });
}
for (const output of ['rtss','steam','ymcc']){
 const h=reset();h.rtssReadFault=true;
 await assert.rejects(m.readMonitorOutputRuntime({...prefs,output}),/RTSS_READ_UNAVAILABLE/);
 check('managed output does not fabricate RTSS readback on failure: '+output,()=>{});
}
for(const backend of [true,false]){
 const h=reset();h.backend=backend;const result=await m.monitorOutputCoordinator.apply(prefs);
 check('custom Steam host opens after OSD hide proof without loading a template: '+backend,()=>{
  assert(result.ok);assert.equal(h.layout,'YeManOBS-W-1.ovl');
  assert.deepEqual(h.calls.filter(c=>c.cmd.startsWith('rtss.')||c.cmd==='ymcc.show').map(c=>[c.cmd,c.args]),[['rtss.hideOnly','off'],['ymcc.show',false],['ymcc.show',true]]);
 });
}
for(const desktop of [false,true]){
 const h=reset();Object.assign(h,{hideFault:true,desktop});const result=await m.monitorOutputCoordinator.apply(prefs);
 check('unconfirmed live RTSS hide defers Steam HUD but not independent desktop: '+desktop,()=>{
  assert.equal(result.ok,desktop);assert.equal(result.applied,desktop?'ymcc':'unknown');assert.match(result.reason,/RTSS_HIDE_UNCONFIRMED/);
  assert.deepEqual(h.calls.filter(c=>c.cmd.startsWith('rtss.')||c.cmd==='ymcc.show').map(c=>[c.cmd,c.args]),desktop?[['ymcc.show',false],['ymcc.show',true],['rtss.hideOnly','off']]:[['rtss.hideOnly','off']]);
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
 const h=reset();h.read.pending=true;const state=await m.readMonitorOutputRuntime();
 check('runtime derives native Steam visibility from actual live position, not pending target',()=>assert.equal(state.applied,'unknown')); // RTSS and Steam are both currently visible.
 h.layout='Empty.ovl';const only=await m.readMonitorOutputRuntime();check('runtime detects one native live output correctly with stale pending',()=>assert.equal(only.applied,'steam'));
 h.read.liveConfirmed=false;const unconfirmed=await m.readMonitorOutputRuntime();check('runtime cannot prove absence from fallback data',()=>assert.equal(unconfirmed.applied,'unknown'));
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
{
 const h=reset();h.capFault=true;
 const receipt=await m.monitorOutputCoordinator.apply({...prefs,enabled:false});
 check('OFF still closes RTSS through the real adapter when carrier capability read fails',()=>{
  assert(!receipt.ok);assert.equal(receipt.applied,'unknown');assert.equal(receipt.confirmedOff,'ymcc');assert.equal(h.layout,'YeManOBS-W-1.ovl');assert.equal(h.osd,false);
  assert.deepEqual(h.calls.filter(c=>['rtss.layout','rtss.hideOnly','ymcc.show','steam.settings.set'].includes(c.cmd)).map(c=>[c.cmd,c.args]),[['ymcc.show',false],['rtss.hideOnly','off']]);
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
console.log('production monitor output adapter: '+passed+' cases passed; all IO mocked');
}finally{
 try{releasePower?.();}finally{try{stop?.();}finally{for(const [key,value] of Object.entries(previous))value===undefined?delete process.env[key]:process.env[key]=value;}}
}
});
