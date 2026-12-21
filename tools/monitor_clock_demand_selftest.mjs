// Demand-aware clock projection through actual product modules with inert ports.
// No native window, Steam, sensor, hardware write or CPU timing is exercised.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
const root=process.cwd();
const {withMonitorModelOutput,resolveHwinfoOutput,resolveHwinfoBaseline,importMonitorBundle,monitorReportJson}=await import(pathToFileURL(path.join(root,'tools/fixtures/hwinfo_fixture_output.mjs')).href);
const manifest=resolveHwinfoBaseline(path.join(root,'tools/ymcc_sim/global/monitor-signals/clock-baseline.json'),'b449509f1152792f19f0c1bbaa7662d0494115b99e3322a37fe351750e8d555c');
const retained=JSON.parse(fs.readFileSync(manifest,'utf8'));
const audit=typeof __recordSource==='function';
const current=audit||process.argv[2]==='--current-only';
if(!audit)assert.equal(process.argv.length,current?3:2);
const requested=process.env.YMCC_CLOCK_DEMAND_OUT;
const baseBefore=audit?path.join(requested,'before'):path.resolve(root,retained.fixtureRoot);
for(const [relative,sha] of Object.entries(retained.files))resolveHwinfoBaseline(path.join(baseBefore,relative),sha);
const runClock=async task=>{
const {build}=createRequire(root+'/package.json')('esbuild'),io=globalThis.__clockDemandIO={},pins={},checks=[],operations={};const hash=text=>crypto.createHash('sha256').update(text).digest('hex');
const settle=async()=>{for(let i=0;i<30;++i)await Promise.resolve();};
function state(){return{now:200000,formats:0,reads:0,demands:0,clockUsers:0,snapshot:null,tdp:{mode:null,status:'unknown',watts:null,proof:null,revision:0,confirmedAt:null},snapshotListeners:new Set(),tdpListeners:new Set(),ipcListeners:new Map(),preferences:null,source:null,prefsCb:null,appliedCb:null,
  nowFn(){return this.now},format(formatter,now){++this.formats;return formatter.format(now)},
  subscribe(kind,fn){const listeners=kind==='snapshot'?this.snapshotListeners:this.tdpListeners;listeners.add(fn);fn(kind==='snapshot'?this.snapshot:this.tdp);return()=>listeners.delete(fn)},reset(){this.formats=0}};}
async function load(side){const base=side==='before'?baseBefore:root,h=io[side]=state(),ref='globalThis.__clockDemandIO['+JSON.stringify(side)+']';h.nowFn=()=>h.now;
 const plugin={name:'clock-demand-'+side,setup(b){
  // The clock harness owns no power lifecycle, game, configuration or window.
  const ports={
   './monitorNoticeHost':'export function startMonitorNoticeHost(){return{update(){},ready(){},stop(){}}}',
   './gamePolicyTarget':'export function isPolicyGameCurrent(){return false}export function getPolicyGame(){throw Error("Unexpected game policy IO")}',
   './bootModeGlobalPreferences':'export function captureBootPreferenceWrite(options){if(options.bootContext!==undefined)throw Error("Unexpected boot context");return {origin:options.origin}}',
   './monitorOutputCoordinator':'export function monitorHudAdmissionArgs(){throw Error("Unexpected HUD admission")}',
   './settingsRepository':'export function readPersistedMonitorOutput(){throw Error("Unexpected persisted settings")}export function readSettingsSection(){throw Error("Unexpected settings read")}',
   './powerLifecycleState':[
    'export const getSharedPowerLifecycle=()=>null, onSharedPowerLifecycle=()=>()=>{}, sharedPowerOperationKey=()=>undefined;',
    'export const sharedPowerWriteScope=()=>null, isSharedPowerLifecycleAdmitted=()=>false, captureSharedPowerPublicationPermit=()=>null;',
    'export const requestSharedPowerLifecycleReadyConfirmation=()=>()=>{}, requestSharedPowerLifecycleReconcile=()=>{};',
    'export function confirmSharedPowerPublication(){throw Error("Unexpected power publication")}'
   ].join('\n')
  };
  b.onResolve({filter:/^\.\//},a=>Object.hasOwn(ports,a.path)?{path:a.path,namespace:'clock-port'}:undefined);
  b.onLoad({filter:/.*/,namespace:'clock-port'},a=>({contents:ports[a.path]}));
  b.onResolve({filter:/^\.\//},a=>{
   if(a.importer.endsWith('monitorHudHost.ts')){const names=['monitorHudClock','steamHudRelay','desktopHudOwner','monitorHudCarrierRouter','monitorOutput','deckyMirrorExtensions','monitorHudSampleSource'];if(names.includes(a.path.slice(2)))return{path:a.path,namespace:'host-inert'};}
   if(['./api','./ipc','./monitorData','./monitorGameLogo','./monitorHardwareMetadata'].includes(a.path))return{path:a.path,namespace:'inert'};
  });
  b.onLoad({filter:/.*/,namespace:'inert'},a=>{let text;
   if(a.path==='./api')text='export const fs={},windowApi={};';
   else if(a.path==='./ipc')text='export const isNativeRuntime=false;export async function invoke(){throw Error("Unexpected IPC")}export function on(name,fn){'+ref+'.ipcListeners.set(name,fn);return()=>'+ref+'.ipcListeners.delete(name)}';
   else if(a.path==='./monitorHardwareMetadata')text='export const readMonitorCpuName=async()=>"";'; // Static label port, no hardware/IPC in a clock replay.
   else if(a.path==='./monitorGameLogo')text='export function subscribeMonitorGameLogo(fn){fn("");return()=>{}}';
   else text='export function subscribeMonitorSnapshot(fn){return '+ref+'.subscribe("snapshot",fn)}export const subscribeMonitorHudSnapshot=subscribeMonitorSnapshot;export function subscribeMonitorTdpState(fn){return '+ref+'.subscribe("tdp",fn)}export async function readMonitorSnapshot(){++'+ref+'.reads;return '+ref+'.snapshot}export function acquireMonitorDemand(){++'+ref+'.demands;return()=>--'+ref+'.demands}export function acceptPublishedMonitorSnapshot(){throw Error("Unexpected clock pulse")}';
   if(a.path==='./ipc')text+=';export class IpcPostError extends Error{}';
   if(a.path==='./monitorHardwareMetadata')text+=';export function subscribeMonitorCpuName(fn){fn("");return()=>{}}';
   if(a.path==='./monitorData')text+=';export function isOwnedMonitorDisplaySnapshot(){return false}';
   return{loader:'ts',contents:text,resolveDir:root};});
  b.onLoad({filter:/.*/,namespace:'host-inert'},a=>{let text;const r=ref;
   if(a.path==='./monitorHudSampleSource')text='import {createHudSampleSource as actual} from '+JSON.stringify(path.join(base,'src/bridge/monitorHudSampleSource.ts'))+';export function createHudSampleSource(deps){const source=actual(deps);'+r+'.source=source;return source}';
   else if(a.path==='./monitorHudClock')text='export function createHudClock(){return{setPower(){},setFrameTime(v){'+r+'.curve=v},acquire(){++'+r+'.clockUsers;return()=>--'+r+'.clockUsers},accept(){return false},dispose(){},inspect(){return{users:'+r+'.clockUsers}}}}';
   else if(a.path==='./steamHudRelay')text='export function createSteamHudRelay(deps){return{available:async()=>false,visible:()=>false,state:()=>"hidden",setVisible:async()=>({confirmed:true}),preferencesReady(){},hello(){},advance(){},connected(){},request(){},noteSteamPresence(){},clockUnavailable(){},updateAppearance(){'+r+'.lastRelay=deps.sample()},dispose(){},inspect(){return{status:null}}}}';
   else if(a.path==='./desktopHudOwner')text='export function createDesktopHudOwner(deps){return{setVisibilityExpected(){},hasOwnedWindow:()=>false,available:async()=>true,visible:()=>false,state:()=>"hidden",setVisible:async()=>({confirmed:true}),advance(){},clockUnavailable(){},updateAppearance(){'+r+'.lastDesktop=deps.sample()},dispose:async()=>({confirmed:true}),inspect(){return{opening:false}}}}';
   else if(a.path==='./monitorHudCarrierRouter')text='export function createHudCarrierRouter(){return{available:async()=>false,kind:async()=>null,active:()=>null,visible:()=>false,state:()=>"hidden",setVisible:async()=>({confirmed:true})}}';
   else if(a.path==='./deckyMirrorExtensions')text='export function registerDeckyMirrorExtension(){return()=>{}}';
   else text='export async function saveMonitorHudTemplate(){throw Error("Unexpected template persistence")}export const monitorOutputCoordinator={apply:async()=>({ok:true})};export function publishMonitorHudAvailability(){}export function onMonitorOutputPreferencesChanged(fn){'+r+'.prefsCb=fn;return()=>{'+r+'.prefsCb=null}}export function onMonitorOutputApplied(fn){'+r+'.appliedCb=fn;return()=>{'+r+'.appliedCb=null}}export function onMonitorOutputApplying(){return()=>{}}export async function readMonitorOutputPreferences(){return '+r+'.preferences}export function registerYmccHudOutputAdapter(){return()=>{}}';
   if(a.path==='./monitorOutput'){
    text+=';export class MonitorOutputPublicationUnconfirmed extends Error{} export async function saveMonitorGamepadStatusPlacement(){throw Error("Unexpected gamepad placement write")}';
    text+=';export async function saveMonitorHudPlacement(){throw Error("Unexpected HUD placement write")}';
   }
   return{loader:'ts',contents:text,resolveDir:root};});
  b.onLoad({filter:/\.ts$/},a=>{let text=fs.readFileSync(a.path,'utf8');(pins[side]??={})[path.relative(base,a.path).replaceAll('\\','/')]=hash(text);if(a.path.endsWith('monitorHudModel.ts')){
 if(side==='after'){
  assert.equal(text.split('secondsFormatter.format(now)').length,2);
  text=text.replace('secondsFormatter.format(now)',ref+'.format(secondsFormatter,now)');
 }
 assert.equal(text.split('clockFormatter.format(now)').length,2);text=text.replace('clockFormatter.format(now)',ref+'.format(clockFormatter,now)');}if(a.path.endsWith('monitorHudHost.ts'))text=text.replaceAll('Date.now',ref+'.nowFn');return{loader:'ts',contents:text,resolveDir:path.dirname(a.path)};});
 }};
 const names=['monitorHudModel','monitorHudSampleSource','monitorTopProjection','monitorHudPreview','monitorHudHost','steamHudRelay'];const entry=names.map(name=>'export * from '+JSON.stringify(path.join(base,'src/bridge/'+name+'.ts'))+';').join('\n');const built=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'node',format:'esm',plugins:[plugin]});return{m:await importMonitorBundle(built,'clock-'+side),h};}
const sides={before:await load('before'),after:await load('after')};
const snapshot=(now=200000,seq=1)=>({schema:1,session:1,generation:1,seq,collectedAt:now,source:'snapshot',hwDown:false,topActive:true,fpsActive:true,heartbeatAt:now,hwinfoOkAt:now,
 top:{ts:now,hwDown:false,tdpW:30,tempC:65,freqMhz:4000,cpuUsage:20,cpuUsageValid:true,cpuUsageTs:now,coreUsage:[10,20,30],coreLabels:['CPU1','CPU2','CPU3'],coreUsageTs:now,hasBattery:false,gpuSelectionPresent:true,gpuName:'Fixture GPU',gpuUsagePct:75,gpuPowerW:200,gpuClockMhz:2000,physicalMemoryUsedMb:8000,physicalMemoryAvailableMb:8000,physicalMemoryTotalMb:16000,physicalMemoryLoadPct:50},
 fps:{ts:now,fps:120,fps1:90,gpu:75,packagePower:30,pid:2077,processCreated:'123456789',game:'fixture',fpsSource:current?'hwinfo-presented':'rtss',fpsObservedAt:now,fpsValidUntil:now+5000,fpsPollPeriodMs:0,frametime:8.3,frameTimeSource:current?'hwinfo-presented-avg':'rtss-current-frame',frameTimeTs:now,frameTimeValidUntil:now+5000,frameTimePollPeriodMs:0,frameTimes:[8,8.3],fps1Source:'hwinfo-presented-1percent-low',fps1ObservedAt:Math.floor((now)/1000)*1000,fps1ValidUntil:Math.floor((now)/1000)*1000+5000,fps1PollPeriodMs:1000}});
const prefs=(m,clock=false,patch={})=>m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymcc:{underlayPreset:'none',fields:{clock}},...patch});
// Empty metadata is the additive label shape in current snapshots. Normalize
// that shape for the retained clock baseline; every sensor value stays exact.
const metadataShape=data=>({...data,cpuName:data.cpuName??'',gpuName:data.gpuName??''});
const omitClock=data=>({...metadataShape(data),values:{...data.values,clock:null}});
async function check(name,run){try{await run();checks.push(name)}catch(error){console.error('Failed:',name);throw error}}
function sourceFor(side,enabled){const{m,h}=sides[side];let now=200000,reads=0,demands=0,binding=0;const view=snapshot(),source=m.createHudSampleSource({now:()=>now,subscribeSnapshot:fn=>{++binding;fn(view);return()=>--binding},subscribeTdp:()=>()=>{},acquire:()=>{++demands;return()=>--demands},readOnce:async()=>{++reads;return view}});source.setClockEnabled?.(enabled);const release=source.acquire();return{source,view,release,setNow:value=>{now=value},counts:()=>({reads,demands,binding})};}

await check('200 hidden-clock model projections skip formats and preserve all non-clock data',()=>{const work={};for(const side of ['before','after']){const{m,h}=sides[side];h.reset();for(let i=0;i<200;++i){const data=m.hudFromUniformSnapshot(snapshot(200000+i),200000+i,null,false);assert.equal(typeof data.values.clock,side==='before'?'string':'object');}assert.equal(h.formats,side==='before'?200:0);work[side]=h.formats;}operations.hiddenModel=work;});
await check('three-argument projection callers keep their existing clock contract',()=>{for(let i=0;i<200;++i){const now=1700000000000+i*60000;const a=sides.before.m.hudFromUniformSnapshot(null,now),b=sides.after.m.hudFromUniformSnapshot(null,now);assert.equal(b.values.clock,a.values.clock);assert.equal(typeof b.values.clock,'string');}});
await check('explicit visible clock formats the same local time across day/minute boundaries',()=>{for(const now of [0,1,59999,60000,86399999,86400000,1700000000000,1792108800000])assert.deepEqual(metadataShape(sides.after.m.hudFromUniformSnapshot(null,now,null,true)),metadataShape(sides.before.m.hudFromUniformSnapshot(null,now,null,true)));});
await check('default invalid-time errors stay unchanged; an explicitly hidden clock does not invoke Intl',()=>{for(const side of ['before','after'])assert.throws(()=>sides[side].m.hudFromUniformSnapshot(null,NaN),RangeError);const data=sides.after.m.hudFromUniformSnapshot(null,NaN,null,false);assert.equal(data.values.clock,null);assert.equal(data.stale,true);});
await check('200 top-bar projections drop unused time formatting with identical output',()=>{const work={};const all={};for(const side of ['before','after']){const{m,h}=sides[side];h.reset();all[side]=[];for(let i=0;i<200;++i)all[side].push(m.projectTopMonitorView(snapshot(200000+i),200000+i));work[side]=h.formats;}if(current){
 for(const [i,row] of all.after.entries()){
  assert.deepEqual(row,{...all.before[i],thermalThrottleNow:undefined});
 }
 for(const v of [-1,0,1]){
  const input=snapshot();input.top.thermalThrottleNow=v;
  assert.equal(sides.after.m.projectTopMonitorView(input,200000).thermalThrottleNow,v);
 }
}else assert.deepEqual(all.after,all.before);assert.deepEqual(work,{before:200,after:0});operations.topBar=work;});
await check('hidden source samples keep same-tick sharing and a single initial read/demand',async()=>{for(const side of ['before','after']){const{h}=sides[side],s=sourceFor(side,false);h.reset();for(let i=0;i<200;++i){s.setNow(200000+i);const first=s.source.sample();assert.strictEqual(s.source.sample(),first);assert.equal(first.values.clock===null,side==='after');}assert.equal(h.formats,side==='before'?200:0);assert.deepEqual(s.counts(),{reads:1,demands:1,binding:1});operations['source-'+side]={formats:h.formats,...s.counts()};s.release();await settle();assert.deepEqual(s.counts(),{reads:1,demands:0,binding:0});}});
await check('clock toggle invalidates the exact-time cache without extra data access',()=>{const{h}=sides.after,s=sourceFor('after',false);h.reset();const off=s.source.sample();s.source.setClockEnabled(true);const on=s.source.sample();assert.notStrictEqual(on,off);assert.equal(typeof on.values.clock,'string');assert.equal(h.formats,1);assert.strictEqual(s.source.sample(),on);s.source.setClockEnabled(false);const back=s.source.sample();assert.equal(back.values.clock,null);assert.deepEqual(omitClock(back),omitClock(on));assert.equal(h.formats,1);assert.deepEqual(s.counts(),{reads:1,demands:1,binding:1});s.release();});
await check('clock demand never prolongs sensor freshness and survives source cleanup/reopen',async()=>{const{h}=sides.after,s=sourceFor('after',false);s.source.sample();s.setNow(206001);const expired=s.source.sample();assert.equal(expired.stale,true);assert.equal(expired.values.cpuTemp,undefined);s.source.setClockEnabled(true);const withClock=s.source.sample();assert.equal(withClock.stale,true);assert.equal(withClock.values.fps,undefined);assert.deepEqual(omitClock(withClock),omitClock(expired));s.release();await settle();const off=s.source.acquire();assert.equal(typeof s.source.sample().values.clock,'string');off();});

async function preview(side,clockEnabled=false){const{m,h}=sides[side];h.now=200000;let latest=snapshot(),subscriber,reads=0,demands=0,created=0,next=0;const timers=new Map(),messages=[];const channel={onmessage:null,postMessage:packet=>messages.push(structuredClone(packet)),close(){}};
 const owner=m.createHudPreviewOwner({available:()=>true,token:()=> 'clock-demand-preview-token',now:()=>h.now,monotonicNow:()=>h.now,channel:()=>channel,
 createChild:async()=>{++created;queueMicrotask(()=>channel.onmessage?.({data:{kind:'ymcc-hud-preview-ready',token:'clock-demand-preview-token'}}));return 23},closeChild:async()=>true,subscribe:fn=>{subscriber=fn;fn(latest);return()=>subscriber=null},subscribeTdpState:()=>()=>{},acquire:()=>{++demands;return()=>--demands},readOnce:async()=>{++reads;return latest},childClosed:()=>()=>{},setTimer:(fn,ms)=>{timers.set(++next,{fn,at:h.now+ms});return next},clearTimer:id=>timers.delete(id),baseUrl:()=> 'https://app.localhost/index.html'});
 await owner.open(prefs(m,clockEnabled));return{owner,messages,timers,last:()=>messages.filter(p=>p.kind==='ymcc-hud-preview').at(-1),push:(now,seq)=>{h.now=now;latest=snapshot(now,seq);subscriber?.(latest)},counts:()=>({reads,demands,created}),close(){owner.close();owner.dispose();assert.equal(demands,0);assert.equal(timers.size,0)}};}
await check('native preview data publication obeys current clock selection',async()=>{for(const side of ['before','after']){const{h}=sides[side],p=await preview(side,false);h.reset();for(let i=1;i<=200;++i)p.push(200000+i*1000,i+1);assert.equal(h.formats,side==='before'?200:0);assert.equal(p.last().data.values.clock===null,side==='after');assert.deepEqual(p.counts(),{reads:1,demands:1,created:1});operations['preview-'+side]={formats:h.formats,...p.counts()};p.close();}});
await check('preview toggles publish clock data immediately from its admitted cache',async()=>{const{m,h}=sides.after,p=await preview('after',false),count=p.counts();h.reset();const old=p.last();p.owner.update(prefs(m,true));assert.deepEqual(p.messages.slice(-2).map(p=>p.kind),['ymcc-hud-preview','ymcc-hud-preview-appearance']);assert.equal(typeof p.last().data.values.clock,'string');assert.equal(h.formats,1);assert.equal(p.last().expiresAt,old.expiresAt);assert.deepEqual(omitClock(p.last().data),omitClock(old.data));p.owner.update(prefs(m,false));assert.deepEqual(p.messages.slice(-2).map(p=>p.kind),['ymcc-hud-preview-appearance','ymcc-hud-preview']);assert.equal(p.last().data.values.clock,null);assert.equal(h.formats,1);assert.deepEqual(p.counts(),count);p.close();});
await check('reopening an existing preview applies clock demand without a second child or read',async()=>{const{m,h}=sides.after,p=await preview('after',false);h.reset();assert.equal(await p.owner.open(prefs(m,true)),23);assert.equal(typeof p.last().data.values.clock,'string');assert.deepEqual(p.counts(),{reads:1,demands:1,created:1});p.close();});
await check('ordinary preview appearance changes do not add projections when clock selection is unchanged',async()=>{const{m,h}=sides.after,p=await preview('after',false);h.reset();const count=p.messages.filter(p=>p.kind==='ymcc-hud-preview').length;p.owner.update(m.normalizeMonitorOutput({...prefs(m,false),ymcc:{...prefs(m,false).ymcc,opacity:.3,scale:1.4}}));assert.equal(p.messages.filter(p=>p.kind==='ymcc-hud-preview').length,count);assert.equal(h.formats,0);p.close();});
await check('a preview clock toggle cannot turn expired hardware/FPS into fresh measurements',async()=>{const{m,h}=sides.after,p=await preview('after',false);h.now=206001;p.owner.update(prefs(m,true));assert.equal(p.last().data.stale,true);assert.equal(p.last().data.values.cpuTemp,undefined);assert.equal(p.last().data.values.fps,undefined);assert.equal(p.last().expiresAt,h.now);assert.equal(p.counts().reads,1);p.close();});

async function host(side,enabled=false){const{m,h}=sides[side];h.now=200000;h.snapshot=snapshot();h.preferences=prefs(m,enabled);h.reads=0;const owner=m.startMonitorHudHost();await owner.ready();const release=h.source.acquire();await settle();return{owner,release,close:async()=>{release();owner.stop();await settle();assert.equal(h.demands,0);assert.equal(h.clockUsers,0);assert.equal(h.snapshotListeners.size,0);assert.equal(h.tdpListeners.size,0)}};}
await check('actual host initialization forwards hidden clock demand to the shared source',async()=>{for(const side of ['before','after']){const{h}=sides[side],s=await host(side,false);h.reset();for(let i=0;i<200;++i){h.now=200000+i;h.source.sample();}assert.equal(h.formats,side==='before'?200:0);assert.equal(h.reads,1);operations['host-'+side]={formats:h.formats,reads:h.reads};await s.close();}});
await check('host preferences forward clock selection before either carrier samples',async()=>{const{m,h}=sides.after,s=await host('after',false);h.source.sample();h.reset();h.prefsCb(prefs(m,true));assert.equal(typeof h.lastRelay.values.clock,'string');assert.equal(typeof h.lastDesktop.values.clock,'string');assert.equal(h.formats,1);h.prefsCb(prefs(m,false));assert.equal(h.lastRelay.values.clock,null);assert.equal(h.lastDesktop.values.clock,null);assert.equal(h.formats,1);assert.equal(h.reads,1);await s.close();});
await check('successful apply and failed apply retain correct clock-demand ownership',async()=>{const{m,h}=sides.after,s=await host('after',false);h.appliedCb(prefs(m,true),{ok:true,applied:'ymcc'});assert.equal(typeof h.source.sample().values.clock,'string');h.appliedCb(prefs(m,false),{ok:false,applied:'ymcc'});assert.equal(typeof h.source.sample().values.clock,'string');h.appliedCb(prefs(m,false),{ok:true,applied:'ymcc'});assert.equal(h.source.sample().values.clock,null);await s.close();});
await check('non-custom and disabled host preferences do not request clock formatting',async()=>{const{m,h}=sides.after,s=await host('after',true);h.source.sample();h.reset();if(current){
 const migrated=prefs(m,true,{output:'rtss'});
 assert.equal(migrated.output,'ymcc');
 assert.equal(migrated.ymcc.layout,'rtssClassic');
 h.prefsCb(migrated);
 assert.match(h.source.sample().values.clock,/^\d{2}:\d{2}:\d{2}$/);
 assert(h.formats>0);
 h.reset();
 const steam=prefs(m,true,{output:'steam'});
 assert.equal(steam.output,'steam');
 h.prefsCb(steam);
}else h.prefsCb(prefs(m,true,{output:'rtss'}));assert.equal(h.source.sample().values.clock,null);h.prefsCb(prefs(m,true,{enabled:false}));assert.equal(h.source.sample().values.clock,null);assert.equal(h.formats,0);await s.close();});
await check('hidden real relay frames do not sample data or format an unused local clock',async()=>{for(const side of ['before','after']){const{m,h}=sides[side];h.reset();const packets=[];for(let i=0;i<20;++i){const relay=m.createSteamHudRelay({now:()=>200000,session:()=> 'clock-demand-session',reply:async(_connection,packet)=>{packets.push(packet);return true},sample:()=>{throw Error('Hidden relay must not sample')},acquire:()=>{throw Error('Hidden relay must not acquire')},setTimer:()=>{throw Error('Hidden relay timer')},clearTimer:()=>{}});relay.connected({connection:'1',runId:'a'.repeat(32),connected:true});relay.dispose();}await settle();const frames=packets.filter(p=>p.type==='hud');assert.equal(frames.length,20);assert(frames.every(p=>p.show===false));assert.equal(h.formats,side==='before'?20:0);operations['hidden-relay-'+side]=h.formats;}});
await check('2000 complete projection pairs keep all non-clock values, identities and deadlines',()=>{for(let i=0;i<2000;++i){const now=200000+i,view=snapshot(200000+i%10,i+1);if(i%7===0){view.hwDown=true;view.top.hwDown=true}if(i%11===0)view.top=null;if(i%13===0)view.fps=null;const a=sides.before.m.hudFromUniformSnapshot(view,now,null,false),b=sides.after.m.hudFromUniformSnapshot(view,now,null,false);assert.equal(b.cpuName,'');assert.equal(b.gpuName,view.top?.gpuName??'');if(current){
 const expected={...a,...(view.fps?{fpsSource:view.fps.fpsSource}:{}),hardwareSession:view.session,cpuName:'',gpuName:view.top?.gpuName??''};
 if(view.top?.hwDown){
  assert.equal(a.freshUntil.gpu,view.top.ts+6000);
  const {gpu,...remaining}=a.freshUntil;
  expected.freshUntil=Object.keys(remaining).length?remaining:undefined;
  if(!expected.freshUntil)delete expected.freshUntil;
 }
 assert.deepEqual(omitClock(b),omitClock(expected));
}
else assert.deepEqual(omitClock(b),omitClock({...a,cpuName:'',gpuName:view.top?.gpuName??''}));}});

for(const[file,pin]of Object.entries(pins.after))assert.equal(hash(fs.readFileSync(path.join(root,file))),pin,'Changed tested source: '+file);
const result={ok:true,current,cases:checks.length,checks,operations,sourcePins:pins,scope:'Actual before/current projections, source, preview owner, host flag wiring and real hidden relay with inert ports and synthetic snapshots. Host routing/IPC/native windows are stubbed. No CPU percentage, live collection, installed app or game.'};if(task)fs.writeFileSync(path.join(task,'CLOCK-DEMAND-RESULT.json'),monitorReportJson(result),{flag:'wx'});console.log(JSON.stringify({ok:true,current,cases:checks.length,operations},null,2));
};
if(audit)await runClock(resolveHwinfoOutput(requested));
else await withMonitorModelOutput(requested,'clock-demand',runClock);
