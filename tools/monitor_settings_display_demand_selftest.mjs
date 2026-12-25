// Compile the actual SFC script and exercise real Vue lifecycle/watchers using
// a headless Vue renderer. Bridge subscriptions/storage/timers are inert ports.
// The render function is intentionally empty: this checks lifecycle, not pixels.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {createRequire} from 'node:module';import {fileURLToPath,pathToFileURL} from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const hwPower = process.argv.includes('--hw-power');
const powerRefresh = hwPower || process.argv.includes('--power-refresh');
const outputPath = process.env.YMCC_MONITOR_PAGE_DEMAND_OUT;
const out = outputPath ? path.resolve(outputPath) : powerRefresh ? null :
  path.resolve(root, '../../../Build/Tasks/YMCC-Steam-HUD-Probe/upstream-entry-preview-demand-20261016');
if (out !== null) fs.mkdirSync(out, { recursive: true });
const req = createRequire(root + '/package.json');
const { build } = req('esbuild');
const { parse, compileScript } = req('vue/compiler-sfc');
const checks=[],work={},io=globalThis.__monitorPageDemand={};const check=(name,fn)=>{fn();checks.push(name)};
const oldWindow=globalThis.window;
try{
 for(const side of powerRefresh?['power']:['before','after']){
  const f=io[side]={snapshots:new Set(),tdps:new Set(),logos:new Set(),timers:new Map(),timerId:0,projections:0,formats:0,view:null,prefs:null,reads:0,logoAcquires:0,now:Date.now()};const ref='globalThis.__monitorPageDemand.'+side;
  f.snapshot={source:'snapshot',session:1,generation:1,seq:1,collectedAt:f.now,hwDown:false,top:{ts:f.now,hwDown:false,tdpW:25,tempC:60,cpuUsage:20},fps:null};
  const ready = { phase:'ready', known:true, generation:1, suspendSerial:1, observedNotificationSequence:1,
    publicationRevision:1, hardwareWritesAllowed:true, notificationPending:false };
  f.powerFact=ready; f.powerEvents=new Map(); f.runtimeCalls=0; f.preferenceScopes=[];
  const publish=fact=>{f.powerFact=fact; for(const listener of f.powerEvents.get('power.lifecycleChanged')??[])listener(fact);};
  const mocks={
   '@/bridge/monitorData':`export function subscribeMonitorSnapshot(fn){${ref}.snapshots.add(fn);fn(${ref}.snapshot);return()=>${ref}.snapshots.delete(fn)}export function subscribeMonitorTdpState(fn){${ref}.tdps.add(fn);fn(null);return()=>${ref}.tdps.delete(fn)}`,
   '@/bridge/monitorGameLogo':`export function subscribeMonitorGameLogo(fn){${ref}.logoAcquires++;${ref}.logos.add(fn);fn('');return()=>${ref}.logos.delete(fn)}`,
   '@/bridge/monitorHudUnderlayImport':`export async function prepareHudUnderlayFile(){throw Error('No image import')}`,
   '@/bridge/monitorHudUnderlayPicker':`export async function pickNativeHudUnderlayFile(){throw Error('No image picker')}`,
   '@/bridge/ipc':`const f=${ref}; export const isNativeRuntime=${powerRefresh};
    export async function invoke(cmd,args){if(cmd==='monitor.hwinfo.manage'&&f.hwInvoke)return f.hwInvoke(args);if(cmd!=='power.lifecycle')throw Error('unexpected '+cmd);return structuredClone(f.powerFact);}
    export function on(name,listener){let set=f.powerEvents.get(name);if(!set)f.powerEvents.set(name,set=new Set());set.add(listener);return()=>set.delete(listener);}`,
   '@/bridge/settingsRepository':`export async function readPersistedMonitorOutput(scope){const f=${ref};scope.check();f.reads++;f.preferenceScopes.push(scope.powerScope);const saved=await (f.readPreferences?f.readPreferences():structuredClone(f.prefs));scope.check();return saved;}`,
   '@/bridge/monitorOutput':`export async function readMonitorOutputPreferences(){${ref}.reads++;return ${ref}.readPreferences?${ref}.readPreferences():structuredClone(${ref}.prefs)}export async function saveMonitorOutputPreferences(){}export async function readMonitorOutputRuntime(){${ref}.runtimeCalls++;return ${ref}.readRuntime?${ref}.readRuntime():{applied:'ymcc',backend:true,ymccAvailable:true,rtssScale:100}}export const monitorOutputCoordinator={async apply(){return {ok:true,applied:'ymcc'}}};export function onMonitorHudAvailability(fn){fn(true);return()=>{}}export function onMonitorOutputPreferencesChanged(){return()=>{}}export async function saveRtssOsdBlock(){throw Error('Unexpected RTSS policy write')}export async function saveMonitorEditorChanges(){}export async function saveMonitorHudChoice(){}`,
   '@/bridge/yeman':`export function captureRtssOverlayPower(){throw Error("No RTSS admission")};export async function setRtssZoom(){throw Error('No RTSS write')}`,
  };
  const b=await build({absWorkingDir:root,stdin:{resolveDir:root,loader:'ts',contents:`export {default as Settings} from './src/components/MonitorOutputSettings.vue';export {normalizeMonitorOutput,HUD_METRICS} from './src/bridge/monitorHudModel';export {createRenderer,ref,h,KeepAlive,nextTick} from 'vue';`},bundle:true,platform:'node',format:'esm',write:false,define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'isolated-settings-lifecycle',setup(b){
   b.onResolve({filter:/.*/},a=>{if(powerRefresh&&a.path==='./ipc'&&a.importer.endsWith('powerLifecycleState.ts'))return{path:'@/bridge/ipc',namespace:'fake'};if(mocks[a.path])return{path:a.path,namespace:'fake'};if(a.path.endsWith('.vue')&&path.basename(a.path)!=='MonitorOutputSettings.vue')return{path:a.path,namespace:'component'};if(a.path.startsWith('@/'))return{path:path.resolve(root,'src',a.path.slice(2))+(!path.extname(a.path)?'.ts':'')};});
   b.onLoad({filter:/.*/,namespace:'fake'},a=>({contents:mocks[a.path],loader:'ts'}));
   b.onLoad({filter:/.*/,namespace:'component'},()=>({contents:'export default {}',loader:'ts'}));
   b.onLoad({filter:/MonitorOutputSettings\.vue$/},a=>{const text=fs.readFileSync(side==='before'?out+'/before/src/components/MonitorOutputSettings.vue':a.path,'utf8');const {descriptor}=parse(text.replace(/defineExpose\([^\n]*\);?/,'').replace('</script>',hwPower?'\ndefineExpose({hwSettings,hwSaving,hwFeedback,changeHwSettings});\n</script>':'\ndefineExpose({prefs,previewReadings,applied,loading,failed});\n</script>'),{filename:a.path});const script=compileScript(descriptor,{id:'monitor-page-demand',inlineTemplate:false});return{contents:script.content.replace('export default','const component=')+'\ncomponent.render=()=>null;export default component;',loader:'ts',resolveDir:path.dirname(a.path)}});
   b.onLoad({filter:/monitorHudModel\.ts$/},a=>{if(powerRefresh)return;let text=fs.readFileSync(a.path,'utf8');const anchor='includeClock = true): HudData {';assert.equal(text.split(anchor).length,2);assert.equal(text.split('clockFormatter.format(now)').length,2);text=text.replace(anchor,anchor+' '+ref+'.projections++;').replace('clockFormatter.format(now)','('+ref+'.formats++,clockFormatter.format(now))');return{contents:text,loader:'ts',resolveDir:path.dirname(a.path)}});
  }}]});
  const file=out+'/'+side+'-settings-lifecycle-under-test.mjs';if(!powerRefresh)fs.writeFileSync(file,b.outputFiles[0].text);const m=await import(powerRefresh?'data:text/javascript;base64,'+Buffer.from(b.outputFiles[0].text + '\n//# sourceURL=ymcc-monitor-page-power-fixture.mjs\n').toString('base64'):pathToFileURL(file));f.prefs=m.normalizeMonitorOutput({enabled:true,output:'ymcc',ymcc:{underlay:'none',fields:Object.fromEntries(m.HUD_METRICS.map(v=>[v.id,v.id==='cpuTemp']))}});
  globalThis.window={setTimeout(fn,ms){const id=++f.timerId;f.timers.set(id,{fn,ms});return id},clearTimeout:id=>f.timers.delete(id),addEventListener(){},removeEventListener(){},requestAnimationFrame(){return 1;},cancelAnimationFrame(){}};
  const makeNode=(type,text='')=>({type,text,children:[],parent:null});
  const renderer=m.createRenderer({insert(node,parent,anchor){if(node.parent){const i=node.parent.children.indexOf(node);if(i>=0)node.parent.children.splice(i,1)}const i=anchor?parent.children.indexOf(anchor):-1;if(i<0)parent.children.push(node);else parent.children.splice(i,0,node);node.parent=parent},remove(node){if(node.parent){const i=node.parent.children.indexOf(node);if(i>=0)node.parent.children.splice(i,1);node.parent=null}},createElement:makeNode,createText:text=>makeNode('text',text),createComment:text=>makeNode('comment',text),setText:(n,t)=>{n.text=t},setElementText:(n,t)=>{n.text=t},parentNode:n=>n.parent,nextSibling:n=>{const c=n.parent?.children||[];return c[c.indexOf(n)+1]||null},patchProp(){}});
  const route=m.ref(true),gallery=m.ref(false),vmref=m.ref(null);const app=renderer.createApp({render:()=>m.h(m.KeepAlive,null,{default:()=>route.value?m.h(m.Settings,{key:gallery.value?'gallery':'live',previewOnly:gallery.value,overviewOnly:hwPower,ref:vmref}):m.h('div')})});
  const settle=async()=>{for(let i=0;i<20;i++){await Promise.resolve();await m.nextTick()}};
  const view=()=>vmref.value;
  if (hwPower) {
   const reads = [];
   const old = { preset:'slow', runtimePeriodMs:3000, globalMs:3000, monitorInputsConfirmed:true };
   const fresh = { preset:'fast', runtimePeriodMs:500, globalMs:500, monitorInputsConfirmed:true };
   let releaseRead;
   const held = new Promise(resolve => { releaseRead = resolve; });
   f.hwInvoke = async args => { reads.push(args); return args.powerScope[0] === 1 ? held : fresh; };
   app.mount(makeNode('root'));await settle();
   assert(reads.some(args=>args.mode==='status' && args.powerScope[0]===1));
   f.powerFact={...ready,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
   releaseRead(old);await settle();
   check('late HWiNFO status reconciles the Native Ready even without notice',()=>{
    assert.equal(view().hwSettings?.runtimePeriodMs,500);
    assert(reads.some(args=>args.mode==='status' && args.powerScope[0]===2));
   });
   let accepted=0;
   f.hwInvoke = async args => {
    if(args.mode==='apply-preset')return {ok:true,configurationConfirmed:true};
    f.powerFact={...f.powerFact,phase:'suspended',hardwareWritesAllowed:false,observedNotificationSequence:3,publicationRevision:3};
    return old;
   };
   await view().changeHwSettings({pollPreset:'slow'},()=>{++accepted;});
   await settle();
   check('post-apply status from a Native hold cannot confirm the prior change',()=>{
    assert.equal(accepted,0);
    assert.equal(view().hwSettings?.runtimePeriodMs,0);
    assert.equal(view().hwFeedback,'');
   });
   f.hwInvoke = async args => args.mode==='apply-preset' ? {ok:true,configurationConfirmed:true} : old;
   publish({...ready,generation:3,suspendSerial:3,observedNotificationSequence:4,publicationRevision:4});await settle();
   await view().changeHwSettings({pollPreset:'slow'},()=>{++accepted;});
   check('current post-apply status confirms a successful change once',()=>assert.equal(accepted,1));
   f.hwInvoke = async args => args.mode==='apply-preset' ? {ok:false,detail:'fixture refusal'} : old;
   await view().changeHwSettings({pollPreset:'fast'},()=>{++accepted;});
   check('current publication retains the reason for a refused change',()=>{
    assert.match(view().hwFeedback,/fixture refusal/);assert.equal(accepted,1);
   });
   const savingStatus = {
    ...old, sensorSavingAvailable: true, sensorSaving: null,
    sensorCheckNeeded: true, sensorPolicy: 'unconfirmed-sensor-preference-drift',
   };
   let statusAfterApply = savingStatus;
   const savingCalls = [];
   f.hwInvoke = async args => {
    savingCalls.push(args.mode);
    if (args.mode === 'apply-saving') return { ok: true, configurationConfirmed: true };
    assert.equal(args.mode, 'status');
    return statusAfterApply;
   };
   await view().changeHwSettings({sensorSaving:true}, () => { ++accepted; });
   check('successful apply with a retired receipt keeps saving unknown and suppresses feedback confirmation', () => {
    assert.deepEqual(savingCalls, ['apply-saving', 'status']);
    assert.equal(view().hwSaving, null);
    assert.equal(view().hwSettings.runtimePeriodMs, 3000);
    assert.equal(view().hwSettings.monitorInputsConfirmed, true);
    assert.match(view().hwFeedback, /未确认/);
    assert.equal(accepted, 1);
   });
   statusAfterApply = {...savingStatus, sensorSaving:true, sensorCheckNeeded:false, sensorPolicy:'budget-on'};
   await view().changeHwSettings({sensorSaving:true}, () => { ++accepted; });
   check('stable ON receipt confirms the retry once', () => {
    assert.equal(view().hwSaving, true);
    assert.equal(view().hwFeedback, '');
    assert.equal(accepted, 2);
   });
   statusAfterApply = {...savingStatus, sensorSaving:false, sensorCheckNeeded:false, sensorPolicy:'budget-off'};
   await view().changeHwSettings({sensorSaving:false}, () => { ++accepted; });
   check('stable OFF receipt confirms false as an observed value', () => {
    assert.deepEqual(savingCalls, ['apply-saving', 'status', 'apply-saving', 'status', 'apply-saving', 'status']);
    assert.equal(view().hwSaving, false);
    assert.equal(view().hwFeedback, '');
    assert.equal(accepted, 3);
   });
   app.unmount();await settle();
   continue;
  }
  if(powerRefresh){
   const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject};};
   const oldRuntime=deferred();
   f.readRuntime=()=>oldRuntime.promise;
   app.mount(makeNode('root'));await settle();
   assert.equal(f.runtimeCalls,1,'first Native Ready starts the original query');
   const held={...ready,phase:'suspended',hardwareWritesAllowed:false,observedNotificationSequence:2,publicationRevision:2};
   publish(held);await settle();
   f.prefs=m.normalizeMonitorOutput({output:'rtss',enabled:true,rtssTemplate:'L',rtssScale:100});
   f.readRuntime=async()=>({applied:'rtss',ymccAvailable:false,rtssTemplate:'L',rtssScale:100});
   const resumed={...ready,generation:2,suspendSerial:2,observedNotificationSequence:3,publicationRevision:3};
   publish(resumed);await settle();
   check('new Ready completes while the old runtime query remains pending',()=>{assert.equal(view().applied,'rtss');assert.equal(view().loading,false);});
   oldRuntime.resolve({applied:'ymcc',ymccAvailable:true});await settle();
   check('retired runtime cannot replace the new applied output',()=>{assert.equal(view().applied,'rtss');assert.equal(view().prefs.output,'rtss');});
   check('initial and wake preference reads use distinct Native scopes',()=>assert.deepEqual(f.preferenceScopes,[[1,1,1],[2,2,3]]));
   const oldPrefs=deferred();
   f.readPreferences=()=>oldPrefs.promise;
   route.value=false;await settle();route.value=true;await settle();
   const oldCalls=f.runtimeCalls;
   f.powerFact={...resumed,generation:3,suspendSerial:3,observedNotificationSequence:4,publicationRevision:4};
   f.readPreferences=null;
   oldPrefs.resolve(m.normalizeMonitorOutput({output:'ymcc'}));await settle();
   check('missing notification: Native readback retires stale preferences and reconciles current Ready',()=>{
    assert.equal(view().applied,'rtss');assert.equal(view().prefs.output,'rtss');assert.equal(f.runtimeCalls,oldCalls+2);
   });
   const count=f.reads;
   publish({...f.powerFact,publicationRevision:5});await settle();
   check('idle publication revision does not restart monitor reads',()=>assert.equal(f.reads,count));
   const suspendedBeforeLoad={...f.powerFact,phase:'suspended',hardwareWritesAllowed:false,observedNotificationSequence:5,publicationRevision:6};
   publish(suspendedBeforeLoad);await settle();
   route.value=false;await settle();route.value=true;await settle();
   check('activation during suspend does not read preferences or report applied output',()=>{
    assert.equal(f.reads,count);assert.equal(view().applied,'unknown');
   });
   const lateFailure=deferred();
   f.readRuntime=()=>lateFailure.promise;
   const nextReady={...ready,generation:4,suspendSerial:4,observedNotificationSequence:6,publicationRevision:7};
   publish(nextReady);await settle();
   assert.equal(f.reads,count+1);
   f.powerFact={...nextReady,phase:'suspended',hardwareWritesAllowed:false,observedNotificationSequence:7,publicationRevision:8};
   lateFailure.reject(Error('old native runtime failure'));await settle();
   check('failure during an unannounced suspend does not publish a stale error or start another query',()=>{
    assert.equal(view().failed,false);assert.equal(view().applied,'unknown');assert.equal(f.reads,count+1);
   });
   gallery.value=true;f.readRuntime=null;await settle();
   publish({...ready,generation:5,suspendSerial:5,observedNotificationSequence:8,publicationRevision:9});await settle();
   check('preview loads during suspend and does not refresh on Native Ready',()=>{
    assert.equal(view().loading,false);assert.equal(f.reads,count+2);

   });
   app.unmount();await settle();
   check('unmount releases shared power listeners',()=>assert([...f.powerEvents.values()].every(set=>set.size===0)));
   continue;
  }
  app.mount(makeNode('root'));await settle();
  check(side+': current monitor page binds the shared snapshot and TDP once while visible',()=>{assert.equal(f.snapshots.size,1);assert.equal(f.tdps.size,1)});
  f.projections=f.formats=0;for(let i=0;i<50;i++){f.snapshot={...f.snapshot,seq:i+2,top:{...f.snapshot.top,tdpW:20+i/10}};for(const fn of f.snapshots)fn(f.snapshot)}await settle();work[side]={visible50:{projections:f.projections,formats:f.formats}};
  check(side+': unselected clock formatting behavior is measured through actual projection calls',()=>{assert.equal(f.projections,50);assert.equal(f.formats,side==='before'?50:0);assert.equal(view().previewReadings.values.cpuPower,24.9)});
  view().prefs.enabled=false;await settle();const atDisable={projections:f.projections,formats:f.formats};
  for(let i=0;i<100;i++){f.snapshot={...f.snapshot,seq:i+52};for(const fn of f.snapshots)fn(f.snapshot)}await settle();
  work[side].disabled100={projections:f.projections-atDisable.projections,formats:f.formats-atDisable.formats,snapshotSubscriptions:f.snapshots.size,tdpSubscriptions:f.tdps.size,timers:f.timers.size};
  check(side+': closing the master switch must stop hidden preview work in the current page',()=>{if(side==='before'){assert.equal(work[side].disabled100.projections,100);assert.equal(f.snapshots.size,1)}else{assert.equal(work[side].disabled100.projections,0);assert.equal(f.snapshots.size,0);assert.equal(f.tdps.size,0);assert.equal(f.timers.size,0)}});
  view().prefs.enabled=true;await settle();check(side+': reenabling maintains exactly one subscription to each unified display source',()=>{assert.equal(f.snapshots.size,1);assert.equal(f.tdps.size,1)});
  if(side==='after'){
   const formats=f.formats,projections=f.projections;view().prefs.ymcc.fields.clock=true;await settle();
   check('enabling clock projects it immediately through the existing source binding',()=>{assert.equal(f.formats,formats+1);assert.equal(f.projections,projections+1);assert.equal(typeof view().previewReadings.values.clock,'string');assert.equal(f.snapshots.size,1);assert.equal(f.tdps.size,1)});
   view().prefs.ymcc.fields.clock=false;await settle();check('disabling clock clears its cached text without adding a read, timer or format',()=>{assert.equal(f.formats,formats+1);assert.equal(view().previewReadings.values.clock,null)});
  }
  route.value=false;await settle();check(side+': KeepAlive deactivation removes passive subscriptions and age timers',()=>{assert.equal(f.snapshots.size,0);assert.equal(f.tdps.size,0);assert.equal(f.timers.size,0)});
  route.value=true;await settle();check(side+': route reactivation creates one current display binding',()=>{assert.equal(f.snapshots.size,1);assert.equal(f.tdps.size,1)});
  if(side==='after'){
   view().prefs.output='rtss';await settle();check('switching to RTSS keeps no custom preview projection binding',()=>{assert.equal(f.snapshots.size,0);assert.equal(f.tdps.size,0);assert.equal(f.timers.size,0)});
   gallery.value=true;await settle();view().prefs.enabled=true;view().prefs.output='ymcc';view().prefs.ymcc.underlay='game-logo';await settle();
   check('browser gallery mode cannot subscribe to live hardware, TDP or current-game LOGO',()=>{assert.equal(f.snapshots.size,0);assert.equal(f.tdps.size,0);assert.equal(f.logos.size,0);assert.equal(f.logoAcquires,0)});
  }
  app.unmount();await settle();check(side+': final unmount leaves no display, LOGO or age resources',()=>{assert.equal(f.snapshots.size,0);assert.equal(f.tdps.size,0);assert.equal(f.logos.size,0);assert.equal(f.timers.size,0)});
 }
 const result={ok:true,checks:checks.length,cases:checks,work,realVueLifecycle:true,headlessRenderer:true,pixelAcceptance:false,hardwareReads:false,cpuPercentageMeasured:false,sourceSha256:Object.fromEntries(['src/components/MonitorOutputSettings.vue','src/bridge/monitorHudModel.ts','src/bridge/monitorHudFreshness.ts','src/bridge/monitorLiveEdits.ts'].map(p=>[p,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex')])),scope:powerRefresh?'Actual SFC and shared power source with simulated Native facts and monitor IO.':'Actual SFC setup and real Vue watchers/lifecycle with projection/format operation counters. Inert subscriptions, settings and timers; no performance/CPU percentage benchmark or visual acceptance.'};if (out !== null) fs.writeFileSync(path.join(out, 'SETTINGS-LIFECYCLE-RESULT.json'), JSON.stringify(result, null, 2) + '\n', powerRefresh ? { flag: 'wx' } : undefined);console.log(JSON.stringify({ok:true,checks:checks.length,cases:checks,work},null,2));
}finally{if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;delete globalThis.__monitorPageDemand}
