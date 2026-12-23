import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
import {createMirrorHostFixture} from './fixtures/decky_mirror_host_fixture.mjs';
import {bindFanFixtureTemp,checkedFanFixtureOutput} from './fixtures/fan_bridge_clock_runner.mjs';
const root=process.cwd(),req=createRequire(path.join(root,'package.json')),{build}=req('esbuild');
const requested=process.env.YMCC_FAN_PRESET_READ_EVIDENCE_DIR;
bindFanFixtureTemp();
const e=requested===undefined?null:checkedFanFixtureOutput(requested);
const source=path.join(root,'src/bridge/fanFeature.ts'),override=process.env.YMCC_FAN_FEATURE_SOURCE_OVERRIDE;
const mocks={
 './topmon':"import {ref} from 'vue';export const topMonitorData=ref({tempC:55});",
 './settingsRepository':`let fan={preset:'balanced',nodes:[{tempC:0,dutyPercent:0},{tempC:40,dutyPercent:20},{tempC:70,dutyPercent:45},{tempC:100,dutyPercent:90}]};
 export const fanStartupCurveKey=(source=fan)=>JSON.stringify([source.preset,source.nodes,source.presetCurves]);export const getSettingsGeneration=()=>1;export async function readSettingsSection(){return structuredClone(fan);}
 export async function saveSettingsSection(){}
 export async function updateSettings(){throw Error('Unexpected settings transaction in preset read fixture');}
 export async function updateSettingsWithReceipt(mutate,select){const doc={fan:structuredClone(fan)};mutate(doc);fan=structuredClone(doc.fan);return select(doc);}
 export class FanPresetChanged extends Error {}
 export async function updateFanPresetWithReceipt(scope,mutate){
  if(scope!=='edit')throw Error('Unexpected Fan preset transaction: '+scope);
  const next=mutate(structuredClone(fan));
  const presetCurves={...fan.presetCurves};
  if(next.preset!==fan.preset && !presetCurves[fan.preset])presetCurves[fan.preset]=fan.nodes;
  presetCurves[next.preset]=next.nodes;
  fan=structuredClone({...next,presetCurves});
  return structuredClone(fan);
 }`,
 './fanApi':"export function createFanApiAdapter(){throw Error('No real Fan API is allowed');}",
 './fanDiagnostics':"export async function readFanDiagnosticLogging(){return false;}export function adoptFanDiagnosticLoggingState(){}export async function configureFanDiagnosticLogging(){};",
};
const built=await build({stdin:{resolveDir:root,contents:"export * from './src/bridge/fanFeature';export {watch,nextTick} from 'vue';export {MirrorClient} from './decky-plugin/src/mirrorClient';",loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',plugins:[{name:'actual-fan-feature-inert-platform',setup(b){
 b.onResolve({filter:/^\.\//},a=>path.dirname(a.importer)===path.join(root,'src/bridge')&&a.path in mocks?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:root}));if(override)b.onLoad({filter:/[\\/]src[\\/]bridge[\\/]fanFeature\.ts$/},()=>({contents:fs.readFileSync(override,'utf8'),loader:'ts',resolveDir:path.dirname(source)}));
}}]});
const bundle=built.outputFiles[0].contents;
const moduleUrl='data:text/javascript;base64,'+Buffer.from(bundle).toString('base64');
if(e){fs.mkdirSync(checkedFanFixtureOutput(requested));fs.writeFileSync(path.join(e,'feature.mjs'),bundle,{flag:'wx'});}
let revision=0;
const feature=()=>import(moduleUrl+'#revision='+revision++),flush=async()=>{for(let i=0;i<300;i++)await Promise.resolve();};
const {MirrorClient}=await feature();
const rows=[];async function check(name,run){try{const detail=await run();rows.push({name,ok:true,detail});console.log('PASS '+name);}catch(err){rows.push({name,ok:false,error:String(err)});console.log('FAIL '+name+': '+String(err));}}
async function mirror(withOwner=false){const runId='f'.repeat(32),peer={connection:'1',runId},listeners=new Map(),timers=new Map(),calls=[];let host,sequence=0,active=false,preset='balanced',fullReads=0,narrowReads=0;
 const socket={addEventListener:(name,fn)=>listeners.set(name,fn),emit:(name,value)=>listeners.get(name)?.({data:typeof value==='string'?value:JSON.stringify(value)}),send:text=>host.emit('deckySidebar.mirrorRequest',{...peer,request:JSON.parse(text)}),close:()=>listeners.get('close')?.()};
 const owner={controlReady:false,state:'awaiting-control',recoveryActive:false,get hasControlIntent(){return active;},async start(options){calls.push({op:'start',options});this.controlReady=true;return {allowed:true,writeReady:true};},async apply(){calls.push({op:'apply'});active=true;this.state='ready';return {state:'Ready',hardwareWritesEnabled:true};},async applyPreset(name){calls.push({op:'preset',preset:name});active=true;this.state='ready';return {state:'Ready',hardwareWritesEnabled:true};},async disable(){calls.push({op:'disable'});active=false;this.state='awaiting-control';return {state:'AwaitingControl',hardwareWritesEnabled:false};}};
 const bindings={FAN_IMPORT_ENABLED:true,FAN_FORCE_PREVIEW:false,fanFeatureEnabled:{value:true},fanControlActive:{get value(){return active;}},getFanFeatureSettings:()=>{fullReads++;return {preset};},getFanSelectedPreset:()=>{narrowReads++;return preset;},getFanPresetCurve:()=>[{tempC:0,dutyPercent:0},{tempC:40,dutyPercent:20},{tempC:70,dutyPercent:45},{tempC:100,dutyPercent:90}],async saveFanCurve(_,name){preset=name;},setFanControlActive:v=>{active=v;},setFanNavigationDuty:()=>{},recordFanHandshake:async()=>{}};
 host=await createMirrorHostFixture({...(withOwner?{fanOwner:{lifecycle:owner,featureBindings:bindings,close:async()=>{}}}:{}),invoke:async(command,args)=>{if(command==='deckySidebar.mirrorAttach')return {connected:false};if(command==='deckySidebar.mirrorReply'){socket.emit('message',args.message);return true;}if(command==='input.shortcutRuntime.clear')return true;throw Error('Unexpected fixture IO '+command);}});host.state.game=null;host.ready();
 const client=new MirrorClient({bootstrap:()=>({runId,endpoint:'ws://127.0.0.1:12345/mirror',token:'INERT-TEST-ONLY'}),socket:()=>socket,clientId:'fan-preset-query',schedule:(action,delay)=>{timers.set(++sequence,{action,delay});return sequence;},cancel:id=>timers.delete(id)});client.setVisible(true);socket.emit('open');await flush();
 return {host,client,calls,timers,owner,reads:()=>withOwner?{full:fullReads,narrow:narrowReads}:{full:host.counts.fanSettingsSnapshots,narrow:host.counts.fanPresetReads},async pull(){client.requestSnapshot(socket,runId);await flush();return client.snapshot().snapshot;},stop(){client.dispose();host.stop();}};
}
await check('selected preset is current and has the same validated fallback as a full snapshot',async()=>{const m=await feature();await m.initializeFanFeature();const nodes=m.getFanPresetCurve('balanced');for(const p of ['soft','balanced','aggressive']){await m.saveFanCurve(nodes,p,m.getFanPresetCurve(p));assert.equal(m.getFanSelectedPreset(),m.getFanFeatureSettings().preset);}await assert.rejects(m.saveFanCurve(nodes,'bad-fixture-preset'),/Invalid fan preset/);assert.equal(m.getFanSelectedPreset(),'aggressive');assert.equal(m.getFanSelectedPreset(),m.getFanFeatureSettings().preset);return {queries:4};});
await check('selected preset reads do not traverse identity or clone curve tables',async()=>{const m=await feature();await m.initializeFanFeature();let identityReads=0;await m.recordFanHandshake(true,{get label(){identityReads++;return 'fixture';}});identityReads=0;const original=globalThis.structuredClone;let clones=0;globalThis.structuredClone=(...args)=>{clones++;return original(...args);};try{for(let i=0;i<100;i++)assert.equal(m.getFanSelectedPreset(),'balanced');assert.equal(clones,0);assert.equal(identityReads,0);}finally{globalThis.structuredClone=original;}return {queries:100,clones,identityReads};});
await check('actual Vue watcher sees preset changes and avoids callback noise for unchanged preset',async()=>{const m=await feature();await m.initializeFanFeature();const changes=[],stop=m.watch(()=>m.getFanSelectedPreset(),p=>changes.push(p));try{const nodes=m.getFanPresetCurve('balanced'),save=p=>m.saveFanCurve(nodes,p,m.getFanPresetCurve(p));await save('soft');await m.nextTick();await m.setFanMotionEnabled(false);await m.nextTick();await save('soft');await m.nextTick();await save('aggressive');await m.nextTick();assert.deepEqual(changes,['soft','aggressive']);}finally{stop();}return {changes};});
await check('actual mirror host snapshots use a narrow query and remain read-only',async()=>{const f=await mirror();try{for(let i=0;i<3;i++){const s=await f.pull();assert.equal(s.fan.preset,'balanced');}assert.equal(f.reads().full,0);assert(f.reads().narrow>=3);assert.equal(f.host.counts.fanSaves,0);assert.equal(f.host.counts.saves,0);return f.reads();}finally{f.stop();}});
await check('mirror re-read sees the latest preset instead of a cached old value',async()=>{const f=await mirror();try{f.host.state.fan.preset='soft';assert.equal((await f.pull()).fan.preset,'soft');f.host.state.fan.preset='aggressive';assert.equal((await f.pull()).fan.preset,'aggressive');assert.equal(f.reads().full,0);return f.reads();}finally{f.stop();}});
await check('manual mirror ON and OFF still call the original owner without full-setting reads',async()=>{const f=await mirror(true);try{const task=f.client.mutate('fan.setEnabled',{enabled:true});await flush();await task;await flush();assert.equal(f.owner.hasControlIntent,true);assert.equal(f.calls.filter(c=>c.op==='start').length,1);assert.equal(f.calls.filter(c=>c.op==='apply').length,1);assert.equal(f.calls[0].options.manualRecovery,true);assert.equal(f.reads().full,0);const off=f.client.mutate('fan.setEnabled',{enabled:false});await flush();await off;await flush();assert.equal(f.owner.hasControlIntent,false);assert.equal(f.calls.filter(c=>c.op==='disable').length,1);assert.equal(f.reads().full,0);return {calls:f.calls,reads:f.reads()};}finally{f.stop();}});
await check('mirror teardown removes observers and pending client timers',async()=>{const f=await mirror();f.stop();assert.equal(f.timers.size,0);const stats=f.host.observerStats();assert.equal(stats.watchers,0);assert.equal(stats.ipc,0);return {stats};});
await check('mirror wake display follows the current shared Fan fact',async()=>{
 const f=await mirror();
 try{
  const power={...f.host.state.power,known:true,suspendSerial:4,observedNotificationSequence:22,publicationRevision:10,notificationPending:false};
  f.host.state.power=power;f.host.powerChanged();await flush();await f.pull();
  f.host.state.fan.preset='soft';
  const before=f.reads().narrow;
  f.host.emit('fan.resume-ready',{generation:1});await flush();
  assert.equal(f.reads().narrow,before,'legacy Fan wake must not refresh the mirror');
  f.host.emit('power.lifecycleChanged',{...power,suspendSerial:3,observedNotificationSequence:21,fanWakeGeneration:8});await flush();
  assert.equal(f.reads().narrow,before,'older public fact must not refresh the mirror');
  f.host.state.power={...power,publicationRevision:11,fanWakeGeneration:9};f.host.powerChanged();await flush();
  assert(f.reads().narrow>before,'current public Fan fact must refresh the mirror');
  assert.equal(f.client.snapshot().snapshot.fan.preset,'soft');
  assert.equal(f.host.counts.fanSaves,0);
  return f.reads();
 }finally{f.stop();}
});
const report={ok:rows.length===8&&rows.every(r=>r.ok),checks:rows.length,rows,featureSha256:createHash('sha256').update(fs.readFileSync(override||source)).digest('hex'),hostSha256:createHash('sha256').update(fs.readFileSync(process.env.YMCC_FAN_MIRROR_HOST_SOURCE_OVERRIDE||path.join(root,'src/bridge/deckyMirrorHost.ts'))).digest('hex'),bundleSha256:createHash('sha256').update(bundle).digest('hex'),hardwareCalls:0,scope:'actual Fan feature+Vue and actual MirrorClient/Host/relay/actions tested with inert platform/store/owner; private client snapshot request method invoked in fixture; no live Steam/hardware/CPU benchmark'};
if(e)fs.writeFileSync(path.join(e,'result.json'),JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({ok:report.ok,checks:report.checks,failed:rows.filter(r=>!r.ok).map(r=>r.name),hardwareCalls:0,e}));if(!report.ok)process.exitCode=1;
