// Actual preview owner logic with memory-only child-window/channel APIs. This does
// NOT create a HWND and must not be reported as native-window pixel acceptance.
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
const previous=Object.fromEntries(Object.keys(scoped).map(k=>[k,process.env[k]]));
Object.assign(process.env,scoped);let stop;
try {
const {build,stop:stopBuild}=req(esbuild);stop=stopBuild;
const mocks={ './monitorGameLogo':'export function subscribeMonitorGameLogo(){throw Error("Unexpected game-logo subscription")}', './api':'export const windowApi={}', './ipc':'export const isNativeRuntime=false;export function on(){return ()=>{}}', './monitorData':'export function subscribeMonitorTdpState(){return ()=>{}}export function acquireMonitorDemand(){return ()=>{}}export async function readMonitorSnapshot(){return null}export function subscribeMonitorSnapshot(){return ()=>{}}' };
const bundle=await build({stdin:{loader:'ts',resolveDir:root,contents:`export {createHudPreviewOwner,HUD_PREVIEW_MAX_MS} from './src/bridge/monitorHudPreview.ts';export {normalizeMonitorOutput} from './src/bridge/monitorHudModel.ts'`},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'memory-only-native',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]&&a.importer.endsWith('monitorHudPreview.ts')?{path:a.path,namespace:'fake'}:null);b.onLoad({filter:/.*/,namespace:'fake'},a=>({contents:mocks[a.path],loader:'ts'}))}}]});
const m=await importMonitorBundle(bundle,'hud-native-preview');const cases=[];
const check=(name,fn)=>{fn();cases.push(name)};
function harness(options={}){
 let watchPower,revision=1,epoch=1,admitted=true;
 const calls=[],channels=[],timers=new Map();let listener=null,tdpListener=null,tdpUsers=0,closed=null,now=100000,acquired=0,subscriptions=0,events=0,nextTimer=1,token=0;
 const snapshot={schema:1,session:1,generation:1,seq:1,collectedAt:99990,hwDown:false,top:{ts:99950,tdpW:26,tempC:62,cpuUsage:35,freqMhz:4400,gpuPowerW:105,gpuClockMhz:2300,hasBattery:false,hwDown:false},fps:{ts:99990,pid:77,processCreated:"123456",fpsSource:'hwinfo-presented',fpsObservedAt:99990,fps:69,fps1:48,gpu:80}};
 const deps={available:()=>options.available!==false,token:()=> 'preview-owned-token-'+String(++token).padStart(6,'0'),now:()=>now,
  async createChild(args){calls.push(['create',args]);if(options.throwCreate)throw Error('create-failed');if(options.deferCreate)return await options.deferCreate;
   if(options.ack!==false)queueMicrotask(()=>channels.at(-1).onmessage?.({data:{kind:'ymcc-hud-preview-ready',token:'preview-owned-token-'+String(token).padStart(6,'0')}}));return 23},
  async closeChild(id){calls.push(['close',id]);return true},
  channel(name){const c={name,packets:[],onmessage:null,closed:false,postMessage(p){assert.equal(c.closed,false);c.packets.push(structuredClone(p))},close(){c.closed=true}};channels.push(c);return c},
  subscribe(cb){listener=cb;subscriptions++;cb(snapshot);return()=>{listener=null;subscriptions--}},
  subscribeTdpState(cb){tdpListener=cb;tdpUsers++;cb({mode:null,status:'unknown',watts:null,proof:null,revision:0,confirmedAt:null});return()=>{tdpListener=null;tdpUsers--}},
  acquire(){if(options.throwAcquire)throw Error('acquire-failed');acquired++;return()=>{acquired--}},
  async readOnce(){calls.push(['read-once']);if(options.throwRead)throw Error('read-failed');return options.read ? options.read() : snapshot},
  childClosed(cb){closed=cb;events++;return()=>{closed=null;events--}},
  setTimer(fn,ms){const id=nextTimer++;timers.set(id,{fn,ms});return id},clearTimer(id){timers.delete(id)},baseUrl:()=> 'https://app.localhost/index.html#/rtss',
 };
 if(options.power){
  deps.capturePower=()=>{const originalRevision=revision,originalEpoch=epoch;return admitted ? {
   openingCurrent:()=>admitted&&revision===originalRevision&&epoch===originalEpoch,
   activeCurrent:()=>admitted&&epoch===originalEpoch,
   wire:{powerScope:[originalEpoch,0,0],powerPublicationRevision:originalRevision},
  }:null;};
  deps.watchPower=fn=>{watchPower=fn;return()=>{watchPower=null}};
 }
 options.changePower=(value,{publishOnly=false,notify=true}={})=>{admitted=value;++revision;if(!publishOnly)++epoch;if(notify)watchPower?.();};
 const owner=m.createHudPreviewOwner(deps);return{owner,calls,channels,timers,snapshot,send(value){listener?.(value)},sendTdp(value){tdpListener?.(value)},tdpUsers:()=>tdpUsers,closed(id){closed?.(id)},counts:()=>({acquired,subscriptions,events}),fire(ms){const timer=[...timers].find(([,t])=>t.ms===ms);assert(timer);timers.delete(timer[0]);timer[1].fn()},setNow(v){now=v}};
}
{
 let deliver;
 const options={power:true,deferCreate:new Promise(r=>deliver=r)};
 const h=harness(options);
 options.changePower(false);
 await assert.rejects(h.owner.open(m.normalizeMonitorOutput()),/电源/);
 check('Suspending rejects preview before allocating a channel or creating a child',()=>{assert.equal(h.channels.length,0);assert.equal(h.calls.length,0)});
 options.changePower(true);
 const pending=h.owner.open(m.normalizeMonitorOutput());
 options.changePower(false);
 await assert.rejects(pending);
 options.changePower(true);
 deliver(27);await new Promise(setImmediate);
 check('Revocation rejects before the create reply and closes only the late child',()=>{
  assert.deepEqual(h.calls.map(c=>c[0]),['create','close']);assert.deepEqual(h.calls.at(-1),['close',27]);
  assert.deepEqual(h.calls[0][1].powerScope,[3,0,0]);assert.equal(h.calls[0][1].powerPublicationRevision,3);
  assert(h.channels[0].closed);assert.equal(h.timers.size,0);assert.equal(h.owner.isOpen(),false);
 });
}
{
 let finishRead;
 const options={power:true,read:()=>new Promise(r=>finishRead=r)};
 const h=harness(options);
 const pending=h.owner.open(m.normalizeMonitorOutput());await new Promise(setImmediate);
 const count=h.channels[0].packets.length;
 options.changePower(true,{publishOnly:true,notify:false});
 finishRead(h.snapshot);await assert.rejects(pending);
 check('Late first read rechecks the exact opening publication even without a notification',()=>{
  assert.equal(h.channels[0].packets.length,count);assert.deepEqual(h.calls.at(-1),['close',23]);assert(h.channels[0].closed);
 });
}
{
 const options={power:true};const h=harness(options);
 await h.owner.open(m.normalizeMonitorOutput());
 options.changePower(true,{publishOnly:true});
 assert(h.owner.isOpen());
 options.changePower(false);const count=h.channels[0].packets.length;
 options.changePower(true);h.send(h.snapshot);
 check('Open preview survives diagnostic revisions but retires its own feed on sleep without automatic reopen',()=>{
  assert.equal(h.owner.isOpen(),false);assert.equal(h.channels[0].packets.length,count);assert.deepEqual(h.calls.at(-1),['close',23]);
  assert.deepEqual(h.counts(),{acquired:0,subscriptions:0,events:0});assert.equal(h.timers.size,0);
 });
}
// An event-loop checkpoint drains all resulting Promise jobs without using a wall-clock timeout.
for (const end of ['close','dispose','childClosed','handshake timeout','owner deadline']) {
 let finishRead; const heldRead=new Promise(resolve=>{finishRead=resolve});
 const h=harness({ack:end!=='handshake timeout',read:()=>heldRead});
 let outcome='pending';
 const settled=h.owner.open(m.normalizeMonitorOutput()).then(id=>{outcome=`opened ${id}`},()=>{outcome='closed'});
 await new Promise(setImmediate);
 assert.equal(h.calls.filter(c=>c[0]==='read-once').length,1);
 assert.equal(h.owner.isOpen(),end!=='handshake timeout');
 assert.equal(outcome,'pending','an active open still waits for the initial read');
 if(end==='childClosed')h.closed(23);
 else if(end==='handshake timeout')h.fire(15000);
 else if(end==='owner deadline')h.fire(m.HUD_PREVIEW_MAX_MS);
 else h.owner[end]();
 await new Promise(setImmediate);
 const atClose=outcome,packetCount=h.channels[0].packets.length;
 finishRead(h.snapshot);await settled;
 check(`${end} rejects open independently of the suspended read and the late read cannot revive it`,()=>{
  assert.deepEqual([atClose,outcome],['closed','closed']);assert.equal(h.owner.isOpen(),false);
  assert.equal(h.channels[0].packets.length,packetCount);assert(h.channels[0].closed);
  assert.deepEqual(h.counts(),{acquired:0,subscriptions:0,events:0});assert.equal(h.tdpUsers(),0);assert.equal(h.timers.size,0);
  assert.deepEqual(h.calls.filter(c=>c[0]==='close'),end==='childClosed'?[]:[['close',23]]);
 });
}
{
 let finishRead; const heldRead=new Promise(resolve=>{finishRead=resolve});
 const h=harness({read:()=>heldRead}),prefs=m.normalizeMonitorOutput();
 const opening=h.owner.open(prefs);await new Promise(setImmediate);
 await assert.rejects(h.owner.open(prefs),/正在创建/);
 h.setNow(101000);h.send({...h.snapshot,seq:2,fps:{...h.snapshot.fps,fps:71}});
 finishRead(h.snapshot);
 const id=await opening;
 check('An owned deferred read completes opening without overwriting newer passive data',()=>{
  assert.equal(id,23);assert.equal(h.channels[0].packets.at(-1).data.values.fps,71);
  assert.equal(h.calls.filter(c=>c[0]==='read-once').length,1);
 });
 h.owner.dispose();
}
{
 const h=harness({available:false});await assert.rejects(h.owner.open(m.normalizeMonitorOutput()),/没有 YMCC 原生窗口接口/);
 check('No native capability => no browser fallback, child, snapshot read or demand',()=>{assert.equal(h.calls.length,0);assert.equal(h.channels.length,0);assert.equal(h.counts().acquired,0)});
}
{
 const h=harness();const id=await h.owner.open(m.normalizeMonitorOutput());
 check('Own native child is created at dedicated lightweight route with random channel token',()=>{assert.equal(id,23);const args=h.calls[0][1];assert.match(args.url,/#\/monitor\/hud-preview\?channel=preview-owned-token-/);assert(args.title.includes('非 Steam'));assert.equal(args.width,660)});
 check('Only one initial unified snapshot read; no hardware reader or polling API exists',()=>{assert.equal(h.calls.filter(c=>c[0]==='read-once').length,1);assert.equal(h.counts().acquired,1)});
 check('Ready requires child renderer handshake, not just a returned child ID',()=>assert.equal(h.owner.isOpen(),true));
 check('All packets are explicit uniform data and do not use fixture values',()=>{for(const packet of h.channels[0].packets.filter(p=>p.kind==='ymcc-hud-preview')){assert.equal(packet.data.source,'ymcc-uniform');assert.equal(packet.data.values.fps,69);assert.equal(packet.data.values.gpuTemp,null);assert.equal(packet.data.coreUsage.length,0)}});
 const count=h.calls.filter(c=>c[0]==='create').length;const prefs=m.normalizeMonitorOutput({ymcc:{opacity:.35}});h.owner.update(prefs);
 check('Appearance updates reuse child and keep independent transparent background parameters',()=>{assert.equal(h.calls.filter(c=>c[0]==='create').length,count);assert.equal(h.channels[0].packets.at(-1).preferences.ymcc.opacity,.35)});
 const packets=h.channels[0].packets;check('Packet sequence strictly increases',()=>{for(let i=1;i<packets.length;i++)assert(packets[i].seq>packets[i-1].seq)});
 h.setNow(101000);h.send({...h.snapshot,seq:2,fps:{...h.snapshot.fps,fps:71}});check('Passive unified snapshot event updates window; not a second acquisition loop',()=>assert.equal(h.channels[0].packets.at(-1).data.values.fps,71));
 h.closed(9999);check('Other windows close events cannot release this preview',()=>assert(h.owner.isOpen()));
 h.owner.close();
 check('Close releases only owned child/demand/subscriber/event/channel/timers',()=>{assert.deepEqual(h.calls.filter(c=>c[0]==='close'),[['close',23]]);assert.deepEqual(h.counts(),{acquired:0,subscriptions:0,events:0});assert.equal(h.timers.size,0);assert(h.channels[0].closed)});
}
{
 const h=harness({ack:false});const pending=h.owner.open(m.normalizeMonitorOutput());await new Promise(r=>setImmediate(r));assert.equal(h.owner.isOpen(),false);h.fire(15000);await assert.rejects(pending,/握手/);
 check('Missing handshake times out, closes own native descriptor and releases demand',()=>{assert.deepEqual(h.calls.filter(c=>c[0]==='close'),[['close',23]]);assert.equal(h.counts().acquired,0)});
}
{
 const h=harness();await h.owner.open(m.normalizeMonitorOutput());h.fire(m.HUD_PREVIEW_MAX_MS);
 check('Independent five-minute parent deadline cleans resources without app/RTSS close',()=>{assert.equal(h.owner.isOpen(),false);assert.equal(h.counts().acquired,0);assert.deepEqual(h.calls.filter(c=>c[0]==='close'),[['close',23]])});
}
for(const fail of ['throwCreate','throwAcquire','throwRead']){
 const h=harness({[fail]:true});await assert.rejects(h.owner.open(m.normalizeMonitorOutput()));
 check('Own-resource cleanup after '+fail,()=>{assert.deepEqual(h.counts(),{acquired:0,subscriptions:0,events:0});assert.equal(h.timers.size,0);assert.equal(h.owner.isOpen(),false)});
}
{
 let resolve;const deferred=new Promise(r=>resolve=r),h=harness({deferCreate:deferred});const pending=h.owner.open(m.normalizeMonitorOutput());h.owner.dispose();resolve(27);await assert.rejects(pending);
 check('Delayed native create after owner disposal closes exact late child, without orphan or takeover',()=>{assert.deepEqual(h.calls.filter(c=>c[0]==='close'),[['close',27]]);assert.equal(h.counts().acquired,0)});
}
for(const closedId of [27, 99]){
 let resolve;const deferred=new Promise(r=>resolve=r),h=harness({deferCreate:deferred});
 const pending=h.owner.open(m.normalizeMonitorOutput());
 await new Promise(setImmediate);
 assert.equal(h.calls.filter(c=>c[0]==='create').length,1);
 h.closed(closedId);
 resolve(27);
 if(closedId===27){
  await assert.rejects(pending,/真实预览窗口已关闭/);
  check('Owned child retirement before the create reply rejects immediately without a duplicate close',()=>{
   assert.equal(h.owner.isOpen(),false);assert.deepEqual(h.counts(),{acquired:0,subscriptions:0,events:0});
   assert.equal(h.tdpUsers(),0);assert.equal(h.timers.size,0);assert(h.channels[0].closed);
   assert.deepEqual(h.calls.filter(c=>c[0]==='close'),[]);
  });
 }else{
  await new Promise(setImmediate);
  h.channels[0].onmessage({data:{kind:'ymcc-hud-preview-ready',token:'preview-owned-token-000001'}});
  assert.equal(await pending,27);
  check('An unrelated child retirement before the create reply does not cancel the owned preview',()=>assert(h.owner.isOpen()));
  h.owner.dispose();
  assert.deepEqual(h.calls.filter(c=>c[0]==='close'),[['close',27]]);
 }
}
{
 const h=harness();await h.owner.open(m.normalizeMonitorOutput());h.setNow(106000);h.send({...h.snapshot,seq:2});
 check('Aged real snapshot clears numbers, not simulated zero/retained old readings',()=>{const packet=h.channels[0].packets.at(-1);assert(packet.data.stale);assert.equal(packet.data.values.fps,undefined)});h.owner.dispose();
}
{
 const h=harness();await h.owner.open(m.normalizeMonitorOutput());h.setNow(101000);h.send({...h.snapshot,fps:{...h.snapshot.fps,ts:90000,fpsObservedAt:90000}});
 check('Old FPS timestamp cannot expire still-fresh CPU in the preview packet',()=>{const packet=h.channels[0].packets.at(-1);assert.equal(packet.data.values.cpuTemp,62);assert.equal(packet.data.values.fps,undefined);assert(packet.expiresAt>100000)});h.owner.dispose();
}
{
 const h=harness();await h.owner.open(m.normalizeMonitorOutput());
 const before=h.channels[0].packets.filter(p=>p.kind==='ymcc-hud-preview').length,reads=h.calls.filter(c=>c[0]==='read-once').length;
 for(let i=0;i<100;i++)h.owner.update(m.normalizeMonitorOutput({ymcc:{opacity:i/100}}));
 check('100 appearance changes carry no data, no remap/freshness and no additional unified reads',()=>{assert.equal(h.channels[0].packets.filter(p=>p.kind==='ymcc-hud-preview').length,before);assert.equal(h.calls.filter(c=>c[0]==='read-once').length,reads);assert(!('data' in h.channels[0].packets.at(-1)))});
 for(let i=2;i<=201;i++)h.send({...h.snapshot,seq:i});
 check('Burst owner input holds one timer and sends no extra sample before 1000ms',()=>{assert.equal(h.channels[0].packets.filter(p=>p.kind==='ymcc-hud-preview').length,before);assert.equal([...h.timers.values()].filter(t=>t.ms===1000).length,1)});
 h.setNow(101000);h.fire(1000);
 check('Owner coalesces the burst into one data packet at 1Hz',()=>assert.equal(h.channels[0].packets.filter(p=>p.kind==='ymcc-hud-preview').length,before+1));
 h.owner.dispose();check('Disposal cancels the bounded sample timer as well as handshake/lifetime',()=>assert.equal(h.timers.size,0));
}
{
 const h=harness();await h.owner.open(m.normalizeMonitorOutput());
 h.setNow(101000);h.sendTdp({mode:'ac',status:'applied',watts:45,proof:'write-ack',revision:1,confirmedAt:101000});
 check('Native preview receives independent current-side YMCC TDP with no extra snapshot read',()=>{const p=h.channels[0].packets.at(-1);assert.equal(p.data.values.tdpLimit,45);assert.equal(p.data.values.cpuPower,26);assert.equal(h.calls.filter(c=>c[0]==='read-once').length,1);assert.equal(h.tdpUsers(),1)});
 h.sendTdp({mode:'dc',status:'unknown',watts:null,proof:null,revision:2,confirmedAt:null});
 check('Power-side invalidation clears child TDP immediately instead of retaining AC number',()=>assert.equal(h.channels[0].packets.at(-1).data.values.tdpLimit,null));
 h.sendTdp({mode:'dc',status:'applied',watts:18,proof:'write-ack',revision:3,confirmedAt:101000});
 check('Confirmed DC updates share the existing 1Hz packet budget',()=>{assert.equal(h.channels[0].packets.at(-1).data.values.tdpLimit,null);assert.equal([...h.timers.values()].filter(t=>t.ms===1000).length,1)});
 h.setNow(102000);h.fire(1000);assert.equal(h.channels[0].packets.at(-1).data.values.tdpLimit,18);
 h.owner.dispose();check('Owned child cleanup also removes TDP binding and pending timers',()=>{assert.equal(h.tdpUsers(),0);assert.equal(h.timers.size,0)});
}
const app=fs.readFileSync('src/App.vue','utf8'),main=fs.readFileSync('src/main.ts','utf8'),child=fs.readFileSync('src/views/MonitorHudPreviewView.vue','utf8');
check('Preview route skips main shell hardware, gamepad and autostart startup',()=>{assert(app.includes("['/button-mapping/shortcuts', '/monitor/hud-preview']"));assert(!main.includes('preloadStartupRoutes'))});
check('Child source has no collector, snapshot polling, main-window close or fixture fallback',()=>{assert(!child.includes('makeHudFixture'));assert(!child.includes('readMonitorSnapshot'));assert(!child.includes('acquireMonitorDemand'));assert(!child.includes("'window.close'"));assert(child.includes('windowApi.closeChild(childId)'));assert(child.includes("raw.data?.source !== 'ymcc-uniform'"))});
// Exercise passive subscription through the actual singleton wrapper as well.
globalThis.__previewHubTest={calls:[],now:Date.now(),available:true};
const hubBundle=await build({stdin:{loader:'ts',resolveDir:root,contents:`export {subscribeMonitorSnapshot,readMonitorSnapshot} from './src/bridge/monitorData.ts';export {onSharedPowerLifecycle} from './src/bridge/powerLifecycleState.ts'`},bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'mock-hub-ipc',setup(b){b.onResolve({filter:/^\.\/(ipc|api)$/},a=>a.importer.endsWith('monitorData.ts')||a.importer.endsWith('powerLifecycleState.ts')?{path:a.path,namespace:'hub-fake'}:null);b.onLoad({filter:/.*/,namespace:'hub-fake'},a=>({loader:'ts',contents:a.path==='./api'?`export const fs={async readTextFile(){throw Error('No legacy-file read in preview subscription test')}}`:`export function on(){return ()=>{}} export async function invoke(cmd){const f=globalThis.__previewHubTest;f.calls.push(cmd);if(cmd==='power.lifecycle')return {known:true,phase:'ready',generation:1,publicationRevision:1,suspendSerial:0,observedNotificationSequence:0,hardwareWritesAllowed:true,inputReady:true,notificationPending:false};if(cmd==='monitor.snapshot')return {schema:1,session:1,relayEpoch:1,generation:1,seq:1,collectedAt:f.now,available:f.available,topActive:false,fpsActive:false,hwDown:false,top:JSON.stringify({ts:f.now,tdpW:21,tempC:58}),fps:JSON.stringify({ts:f.now,fps:77})};if(cmd==='monitor.takeover')return {ok:true,cleaned:true};return {ok:true}}`}))}}]});
const hub=await importMonitorBundle(hubBundle,'hud-passive-snapshot');let observations=[];
const offAppPower=hub.onSharedPowerLifecycle(()=>{});await new Promise(setImmediate);globalThis.__previewHubTest.calls.length=0;
const off=hub.subscribeMonitorSnapshot(value=>observations.push(value)),bad=hub.subscribeMonitorSnapshot(()=>{throw Error('isolated display error')});
check('Passive subscription itself issues no native calls or polling',()=>assert.equal(globalThis.__previewHubTest.calls.length,0));
await Promise.all([hub.readMonitorSnapshot(),hub.readMonitorSnapshot()]);
check('Subscribers share one in-flight singleton read and duplicate replies publish once',()=>{assert.equal(globalThis.__previewHubTest.calls.filter(x=>x==='monitor.snapshot').length,1);assert.equal(observations.length,2);assert.equal(observations[1].fps.fps,77)});
const later=[];const laterOff=hub.subscribeMonitorSnapshot(v=>later.push(v));check('Late subscriber receives existing snapshot without another native read',()=>{assert.equal(later.length,1);assert.equal(later[0].fps.fps,77)});
globalThis.__previewHubTest.available=false;await hub.readMonitorSnapshot();check('Unavailable snapshot publishes null instead of preserving old data',()=>assert.equal(observations.at(-1),null));off();bad();laterOff();check('Unsubscription does not stop another consumer/collector',()=>assert.equal(globalThis.__previewHubTest.calls.filter(x=>x==='monitor.start'||x==='monitor.stop').length,0));offAppPower();delete globalThis.__previewHubTest;
const report={suite:'YMCC native desktop preview ownership',passed:cases.length,cases,actualNativeWindowCreated:false,actualPixelAcceptance:false,scope:'Production owner with inert HWND/channel/demand APIs and static child admission checks; no installed app or desktop control'};console.log(JSON.stringify(report,null,2));

} finally {
 try { stop?.(); } finally {
  for(const [key,value] of Object.entries(previous))value===undefined?delete process.env[key]:process.env[key]=value;
 }
}
})(monitorMemoryTemp());
