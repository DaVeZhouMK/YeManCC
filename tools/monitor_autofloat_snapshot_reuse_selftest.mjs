// Actual autofloat tick plus actual production unified singleton; all external
// IO/control calls are inert. Counts are work, not process CPU measurements.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {withMonitorModelOutput,importMonitorBundle,resolveHwinfoBaseline,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd();
const baseline=path.resolve(process.env.YMCC_FLOAT_REUSE_INPUT??'../../../Build/Tasks/YMCC-Steam-HUD-Probe/autofloat-snapshot-reuse-20261016','before');
const current=process.argv[2]==='--current-only';
assert(process.argv.length===2||process.argv.length===3&&(current||process.argv[2]==='--baseline'));
const reference=new Map();
if(!current)
for(const [file,sha] of Object.entries({
 'src/bridge/autofloat.ts':'c05e093c9741a490a79bcb7875d1e33b8861ce70db6f147382a62cb39c5bd5d2',
 'src/bridge/monitorData.ts':'c4ff30b94cd16f1d18192535453a8e086043cb6ee033fd745c500d86251fe3ee'
})){
 const supplied=path.join(baseline,file);
 const source=file.endsWith('/monitorData.ts')&&!fs.existsSync(supplied)
  ?path.resolve('tools/ymcc_sim/global/monitor-signals/fixtures/clock-before',file):supplied;
 const bytes=fs.readFileSync(resolveHwinfoBaseline(source,sha));
 assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),sha);
 reference.set(file,bytes.toString('utf8'));
}
await withMonitorModelOutput(process.env.YMCC_FLOAT_REUSE_OUT,'float-reuse',async task=>{
const report=(file,body)=>{
 if(task)fs.writeFileSync(path.join(task,file),monitorReportJson(body),{flag:'wx'});
};
const {build}=createRequire(root+'/package.json')('esbuild'),io=globalThis.__floatReuseIO={},pins={},checks=[],work={};
if(current){
 // Execute the health and reuse functions verbatim with isolated time and read ports.
 const file='src/bridge/autofloat.ts',source=fs.readFileSync(file,'utf8');
 const start=source.indexOf('function snapshotHwinfoHealthy(');
 const end=source.indexOf('/*',source.indexOf('async function ensureHwiNfo(',start));
 assert(start>0&&end>start);
 const body=source.slice(start,end);
 assert(body.includes('async function ensureHwiNfo('));
 const harness=[
  "import {monitorProofFresh} from './src/bridge/monitorSnapshotSignals';",
  "export function setup(port){",
  "const Date={now:()=>port.wall},performance={now:()=>port.mono};",
  "const readMonitorSnapshot=()=>port.read(),notify=()=>port.notices++;",
  "let hwinfoDown=false,hwinfoErr=false,hwinfoNoExe=false,hwinfoRecoveryAttempted=false,hwinfoRecoveryTs=0,hwinfoPollTs=0;",
  body,
  "return {ensure:ensureHwiNfo,state:()=>({hwinfoDown,hwinfoErr,hwinfoRecoveryAttempted,hwinfoPollTs})};}"
 ].join('\n');
 const built=await build({stdin:{contents:harness,resolveDir:root,loader:'ts'},bundle:true,platform:'node',format:'esm',write:false});
 const {setup}=await importMonitorBundle(built,'float-health');
 const port=()=>({wall:200000,mono:10000,notices:0,reads:0,read(){this.reads++;return {hwDown:false,hwinfoOkAt:this.wall}}});
 const view=(p,age=0)=>({hwDown:false,hwinfoOkAt:p.wall-age});
 const observation=(p,value)=>({view:value,startedAt:p.mono,wallStartedAt:p.wall});
 const live=()=>true;
 for(const [delay,wall,reuse] of [[0,0,true],[999,999,true],[1000,1000,false],[1500,1500,false],[-1,0,false],[1,-1,false]]){
  const p=port(),m=setup(p),pending=m.ensure(live,observation(p,null));
  assert.equal(m.state().hwinfoDown,false);
  p.mono+=delay;p.wall+=wall;
  assert.equal(await pending,!reuse);
  assert.equal(p.reads,Number(!reuse));
  assert.equal(m.state().hwinfoDown,reuse);
  checks.push('reuse '+delay+'/'+wall);
 }
 for(const age of [-1,0,5999,6000]){
  const p=port(),m=setup(p);
  assert.equal(await m.ensure(live,observation(p,view(p,age))),age===0||age===5999);
  assert.equal(p.reads,0);
  checks.push('proof age '+age);
 }
 for(const late of [false,true]){
  const p=port(),m=setup(p),before=m.state();
  let current=true,release;
  p.read=()=>{p.reads++;return new Promise(resolve=>{release=resolve})};
  const pending=m.ensure(()=>current,observation(p,null));
  p.mono+=1000;
  if(late)await Promise.resolve();
  current=false;
  if(late)release(null);
  assert.equal(await pending,false);
  assert.equal(p.reads,Number(late));
  assert.deepEqual(m.state(),before);
  assert.equal(p.notices,0);
  checks.push(late?'retired during read':'retired before read');
 }
 const p=port(),m=setup(p);
 for(const elapsed of [0,29999,30000]){
  p.wall=200000+elapsed;p.mono=10000+elapsed;
  assert.equal(await m.ensure(live,observation(p,{...view(p),hwDown:true})),false);
  assert.equal(m.state().hwinfoErr,elapsed===30000);
  checks.push('recovery grace '+elapsed);
 }
 assert.equal(await m.ensure(live,observation(p,view(p))),true);
 assert.deepEqual(m.state(),{hwinfoDown:false,hwinfoErr:false,hwinfoRecoveryAttempted:false,hwinfoPollTs:p.wall});
 assert.equal(p.notices,3);assert.equal(p.reads,0);
 checks.push('healthy recovery');
 assert.equal(fs.readFileSync(file,'utf8'),source);
 const result={ok:true,scope:'current health functions with virtual time and inert snapshot reads',checks,sourceSha256:crypto.createHash('sha256').update(body).digest('hex')};
 report('FLOAT-HEALTH.json',result);
 console.log(JSON.stringify({ok:true,cases:checks.length,scope:result.scope}));
 return;
}
function state(){let now=200000,mono=10000,id=0,reply=null;const timers=new Map(),calls=[],counts={snapshots:0,clones:0,fileReads:0},controls=[];return {counts,calls,controls,timers,legacy:false,get now(){return now},get mono(){return mono},move(ms){now+=ms;mono+=ms},wall(ms){now+=ms},async advance(ms){const end=now+ms;for(let n=0;;++n){assert(n<1000,'timer loop');const item=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!item)break;mono+=item[1].at-now;now=item[1].at;timers.delete(item[0]);item[1].fn();await flush()}mono+=end-now;now=end},set reply(v){reply=v},get reply(){return reply},setTimer(fn,ms){const key=++id;timers.set(key,{fn,at:now+ms});return key},clearTimer(k){timers.delete(k)},clone(v){++counts.clones;return structuredClone(v)},async invoke(cmd,args){calls.push({cmd,args});if(cmd==='monitor.snapshot'){++counts.snapshots;if(this.legacy)throw Error('unknown: monitor.snapshot');if(this.onSnapshot)return this.onSnapshot();return reply}return {ok:true,cleaned:true,session:reply?.session??1,relayEpoch:0,top:args?.top===true,fps:args?.fps===true}},async readTextFile(p){++counts.fileReads;for(const [suffix,key]of [['topmon.json','top'],['fps-status.json','fps'],['fps-monitor.hb','heartbeatAt'],['hwinfo-ok','hwinfoOkAt']])if(p.endsWith(suffix)){const v=reply?.[key];return v==null?'':key==='heartbeatAt'?JSON.stringify({ts:v}):String(v)}throw Error('unexpected fixture file '+p)},async writeTextFile(p,s){controls.push({name:'memoryWrite',args:[p,s]});return true},async power(){controls.push({name:'detectPowerMode',args:[]});if(this.onPower)return this.onPower();return 'ac'},reset(){for(const k of Object.keys(counts))counts[k]=0;controls.length=0;calls.length=0}}}
const hooks=String.raw`
export const __floatTickProbe={
 tick, ensure:ensureHwiNfo,
 seed(p:any={}){curTarget=60;curProfile='none';curTdpStrategy='none';tdpMax=tdpLimit=tdpOriginal=0;lastFloatActiveTs=Date.now();tdpModeCheckTs=Date.now();hwinfoPollTs=0;tdpMode='ac';starting=true;hwinfoDown=false;hwinfoErr=false;hwinfoNoExe=false;hwinfoRecoveryAttempted=false;hwinfoRecoveryTs=0;lastStatus=null;deadStreak=restartCooldown=restartBurst=0;monitorLaunched=true;lastAction='idle';lastTdpAction='idle';snapshot={acTurbo:true,dcTurbo:true,acFreq:0,dcFreq:0,acAggr:100,dcAggr:100};ctl={freq:4800,aggr:100};downCount=0;ctlDirty=false;if(p.healthDue===false)hwinfoPollTs=Date.now();if(p.powerDue)tdpModeCheckTs=0;if(p.target!==undefined)curTarget=p.target;if(p.profile)curProfile=p.profile;},
 runChange(){++floatRunId},markHealthDue(){hwinfoPollTs=0},info:getFloatInfo,
};`;
async function load(side,tag){const key=side+'-'+tag,h=io[key]=state(),ref='globalThis.__floatReuseIO['+JSON.stringify(key)+']';const plugin={name:key,setup(b){
 b.onResolve({filter:/^\.\/(api|ipc|yeman|settingsRepository)$/},a=>({path:a.path,namespace:'inert'}));b.onLoad({filter:/.*/,namespace:'inert'},a=>{let contents;if(a.path==='./api')contents='export const fs={readTextFile:(...a)=>'+ref+'.readTextFile(...a),writeTextFile:(...a)=>'+ref+'.writeTextFile(...a),remove:async()=>true};';else if(a.path==='./ipc')contents='export function on(){return()=>{}}export async function invoke(...a){return '+ref+'.invoke(...a)}';else if(a.path==='./settingsRepository')contents='export const getSettingsGeneration=()=>1;export function assertSettingsGeneration(){}export async function readSettingsSection(){return {}}export async function saveSettingsSection(){}';else{const code=fs.readFileSync(root+'/src/bridge/autofloat.ts','utf8'),block=code.match(/import \{([\s\S]*?)\} from '\.\/yeman';/)[1],names=block.slice(block.lastIndexOf('import {')+8).split(',').map(x=>x.trim()).filter(x=>x&&!x.startsWith('type '));contents=names.map(n=>n==='PW'?'export const PW={YEMAN:"fixture-scheme"};':n==='detectPowerMode'?'export async function detectPowerMode(){return '+ref+'.power()}':'export async function '+n+'(...args){'+ref+'.controls.push({name:'+JSON.stringify(n)+',args});return '+(n==='getActiveScheme'?'"fixture-scheme"':n==='getTdpHardwareMinimum'?'6':n==='getTdpHardwareMaximum'?'100':n==='getTdpExecutionCapability'?'{selected:false}':n==='resolveTdpTarget'?'{effective:0,allowed:false}':n==='readTdp'?'{ac:0,dc:0}':'true')+'}').join('\n');}return{contents,loader:'ts'}});
 b.onLoad({filter:/\.ts$/},a=>{const rel=path.relative(root,a.path).replaceAll('\\','/');let text=side==='before'&&reference.has(rel)?reference.get(rel):fs.readFileSync(a.path,'utf8');(pins[side]??={})[rel]=crypto.createHash('sha256').update(text).digest('hex');if(rel==='src/bridge/autofloat.ts')text+=hooks;if(rel==='src/bridge/monitorData.ts'){const mark='return snapshot; // Policy/control clients';assert(text.includes(mark));text=text.replace(mark,ref+'.afterRead?.(snapshot); return snapshot; // Policy/control clients');text=text.replaceAll('structuredClone(',ref+'.clone(');}text=text.replaceAll('window.setTimeout(',ref+'.setTimer(').replaceAll('window.clearTimeout(',ref+'.clearTimer(');text=text.replaceAll('Date.now()',ref+'.now').replaceAll('performance.now()',ref+'.mono').replaceAll('setTimeout(',ref+'.setTimer(').replaceAll('clearTimeout(',ref+'.clearTimer(');return {contents:text,loader:'ts',resolveDir:path.dirname(a.path)}});
 }};const code=await build({stdin:{contents:'export * from '+JSON.stringify(root+'/src/bridge/autofloat.ts')+';export * from '+JSON.stringify(root+'/src/bridge/monitorData.ts')+';',loader:'ts',resolveDir:root},bundle:true,write:false,platform:'node',format:'esm',plugins:[plugin]});const m=await importMonitorBundle(code,key.toLowerCase());h.m=m;return{h,m,p:m.__floatTickProbe}}
const flush=async()=>{for(let i=0;i<30;++i)await Promise.resolve()};
const packet=(at=200000,patch={})=>({schema:1,available:true,session:1,relayEpoch:0,generation:1,seq:1,collectedAt:at,heartbeatAt:at,hwinfoOkAt:at,topActive:true,fpsActive:true,hwDown:false,top:JSON.stringify({ts:at,hwDown:false,tdpW:30,tempC:65,freqMhz:4000,hasBattery:false,cpuUsage:25}),fps:JSON.stringify({ts:at,fps:120,fps1:90,gpu:80,packagePower:30,pid:2077,game:'fixture'}),...patch});
async function open(side,tag,patch={},legacy=false){const s=await load(side,tag);s.h.reply=packet(s.h.now,patch);s.h.legacy=legacy;s.release=s.m.acquireMonitorDemand('float-fixture',{top:true,fps:true});await flush();s.p.seed();return{...s,async close(){s.release();await flush();assert.equal(s.h.timers.size,0,'remaining retry/display timers')}}}
async function check(name,fn){await fn();checks.push(name)}
async function runTick(s,seed={}){s.p.seed(seed);s.h.reset();await s.p.tick();await flush();return{counts:{...s.h.counts},info:s.p.info(),controls:structuredClone(s.h.controls)}}
if(process.argv.includes('--baseline')){const s=await open('before','first-cost'),r=await runTick(s);assert.equal(r.counts.snapshots,2);assert.equal(r.counts.clones,2);work.normalHealthDue=r.counts;await s.close();report('BASELINE-COST.json',work);console.log(JSON.stringify(work,null,2));return}

await check('normal health-due tick shares one exact snapshot/control copy',async()=>{const values={};for(const side of ['before','after']){const s=await open(side,'normal');values[side]=await runTick(s);assert.equal(values[side].counts.snapshots,side==='before'?2:1);assert.equal(values[side].counts.clones,side==='before'?2:1);await s.close()}assert.deepEqual(values.after.info,values.before.info);assert.deepEqual(values.after.controls,values.before.controls);work.normalHealthDue={before:values.before.counts,after:values.after.counts}});
await check('non-due health tick keeps one read on both versions',async()=>{const v={};for(const side of ['before','after']){const s=await open(side,'not-due');v[side]=await runTick(s,{healthDue:false});assert.equal(v[side].counts.snapshots,1);assert.equal(v[side].counts.clones,1);await s.close()}assert.deepEqual(v.after.info,v.before.info)});
await check('startup/standalone health checks always fetch fresh snapshots',async()=>{for(const side of ['before','after']){const s=await open(side,'standalone');s.h.reset();await s.p.ensure();s.h.reply=packet(s.h.now,{seq:2,hwinfoOkAt:null});await s.p.ensure();assert.equal(s.h.counts.snapshots,2);assert.equal(s.h.counts.clones,2);assert.equal(s.p.info().hwinfoDown,true);await s.close()}});
await check('exported readStatus retains independent fresh reads',async()=>{for(const side of ['before','after']){const s=await open(side,'public-status');s.h.reset();const a=await s.m.readStatus();s.h.reply=packet(s.h.now,{seq:2,fps:JSON.stringify({ts:s.h.now,fps:88,fps1:66,gpu:55,packagePower:22,pid:2077,game:'next'})});const b=await s.m.readStatus();assert.equal(a.fps,120);assert.equal(b.fps,88);assert.equal(s.h.counts.snapshots,2);await s.close()}});
await check('healthy legacy path uses one four-file set after negotiation',async()=>{const v={};for(const side of ['before','after']){const s=await open(side,'legacy',{},true);await s.m.readMonitorSnapshot();v[side]=await runTick(s);assert.equal(v[side].counts.snapshots,0);assert.equal(v[side].counts.fileReads,side==='before'?8:4);assert.equal(v[side].counts.clones,side==='before'?2:1);await s.close()}assert.deepEqual(v.after.info,v.before.info);assert.deepEqual(v.after.controls,v.before.controls);work.legacyHealthDue={before:v.before.counts,after:v.after.counts}});
for(const [tag,patch,seed] of [
 ['idle',{fps:null},{}],['unhealthy',{hwinfoOkAt:null,hwDown:true},{}],['expired-health',{hwinfoOkAt:194000},{}],['unavailable',{available:false},{}],['no-status',{fps:null,heartbeatAt:null},{}],['unlocked',{}, {target:0}],
])await check('same status/health/control decisions: '+tag,async()=>{const v={};for(const side of ['before','after']){const s=await open(side,tag,patch);v[side]=await runTick(s,seed);await s.close()}assert.deepEqual(v.after.info,v.before.info);assert.deepEqual(v.after.controls,v.before.controls);const eligible=tag==='idle'||tag==='unhealthy'||tag==='expired-health';assert.equal(v.before.counts.snapshots,eligible?2:1);assert.equal(v.after.counts.snapshots,1)});
for(const delay of [0,999,1000,1500,-1])await check('power-mode await obeys the <1000ms monotonic bound: '+delay,async()=>{const v={};for(const side of ['before','after']){const s=await open(side,'power-delay-'+delay);s.h.onPower=async()=>{s.h.move(delay);return 'ac'};v[side]=await runTick(s,{powerDue:true});assert.equal(v[side].counts.snapshots,side==='before'||delay<0||delay>=1000?2:1);await s.close()}assert.deepEqual(v.after.info,v.before.info);assert.deepEqual(v.after.controls,v.before.controls)});
await check('wall-clock rollback disallows reuse even with a valid monotonic age',async()=>{for(const side of ['before','after']){const s=await open(side,'rollback');s.h.onPower=async()=>{s.h.wall(-1);return 'ac'};const r=await runTick(s,{powerDue:true});assert.equal(r.counts.snapshots,2);await s.close()}});
for(const edge of ['run','directory','session','stop'])for(const phase of ['read-handoff','power-await'])await check(edge+' during '+phase+' falls back to an independent health read',async()=>{for(const side of ['before','after']){const s=await open(side,edge+'-'+phase);const change=()=>{if(edge==='run')s.p.runChange();if(edge==='directory')s.m.setAutofloatPowerControlDir('C:\\fixture\\other');if(edge==='session'){s.h.reply=packet(s.h.now,{session:2});s.m.acceptPublishedMonitorSnapshot(s.h.reply)}if(edge==='stop'){s.release();s.h.reply=packet(s.h.now,{seq:2,topActive:false,fpsActive:false,heartbeatAt:null,hwinfoOkAt:null,top:null,fps:null})}};if(phase==='read-handoff')s.h.afterRead=()=>{s.h.afterRead=null;change()};else s.h.onPower=async()=>{change();return 'ac'};const r=await runTick(s,{powerDue:phase==='power-await'});assert.equal(r.counts.snapshots,2,'guard failed for '+side+' '+edge+' '+phase);await s.close()}});
await check('slow first read is included in the reuse age',async()=>{for(const side of ['before','after']){const s=await open(side,'slow-read');s.h.onSnapshot=async()=>{s.h.onSnapshot=null;s.h.move(1000);return s.h.reply};const r=await runTick(s);assert.equal(r.counts.snapshots,2);await s.close()}});
await check('regular newer publication in one lifecycle does not defeat bounded point-in-time reuse',async()=>{for(const side of ['before','after']){const s=await open(side,'normal-push');s.h.onPower=async()=>{s.h.reply=packet(s.h.now,{seq:2});s.m.acceptPublishedMonitorSnapshot(s.h.reply);return 'ac'};const r=await runTick(s,{powerDue:true});assert.equal(r.counts.snapshots,side==='before'?2:1);await s.close()}});
await check('health grace/recovery decisions remain identical across successive ticks',async()=>{const trace={};for(const side of ['before','after']){const s=await open(side,'health-grace',{hwinfoOkAt:null});s.p.seed();trace[side]=[];for(const delta of [0,29000,2000,1000]){s.h.move(delta);s.h.reply=packet(s.h.now,{seq:s.h.reply.seq+1,hwinfoOkAt:delta===1000?s.h.now:null});s.p.markHealthDue();await s.p.tick();await flush();const info=s.p.info();trace[side].push({down:info.hwinfoDown,error:info.hwinfoErr,noExe:info.hwinfoNoExe})}await s.close()}assert.deepEqual(trace.after,trace.before);assert.deepEqual(trace.after,[{down:true,error:false,noExe:false},{down:true,error:false,noExe:false},{down:true,error:true,noExe:false},{down:false,error:false,noExe:false}]);work.healthTrace=trace.after});
await check('overlapping ticks remain suppressed by the existing lock',async()=>{for(const side of ['before','after']){const s=await open(side,'overlap');s.h.onPower=async()=>{await s.p.tick();return 'ac'};const r=await runTick(s,{powerDue:true});assert.equal(r.counts.snapshots,side==='before'?2:1);await s.close()}});
await check('600 status packets preserve public control projection semantics',async()=>{const traces={};for(const side of ['before','after']){const s=await open(side,'status-variants');traces[side]=[];for(let i=0;i<600;++i){const age=[0,4999,5000,5001,14999,15000][i%6],at=s.h.now-age,f=i%9===0?null:JSON.stringify({ts:at,fps:i%121,fps1:i%5===0?-1:30,gpu:70,packagePower:15,game:i%7===0?null:'game',pid:77});s.h.reply=packet(s.h.now,{seq:i+1,fps:f,heartbeatAt:i%11===0?null:at});traces[side].push(await s.m.readStatus())}await s.close()}assert.deepEqual(traces.after,traces.before);work.statusProjectionVariants=600});
await check('existing CPU adjustment call plans remain identical across 24 real ticks',async()=>{const traces={};for(const side of ['before','after']){const s=await open(side,'control-trace');s.p.seed({profile:'bal'});s.h.reset();traces[side]=[];for(let i=0;i<24;++i){s.h.move(1000);const fps=i<12?120:25;s.h.reply=packet(s.h.now,{seq:i+1,fps:JSON.stringify({ts:s.h.now,fps,fps1:fps,gpu:80,packagePower:30,pid:2077,game:'fixture'})});await s.p.tick();await flush();await s.h.advance(200);const info=s.p.info();traces[side].push({info,controls:structuredClone(s.h.controls)});s.h.controls.length=0}assert(traces[side].some(x=>x.controls.some(v=>v.name==='applyFloatPowerParams')),'fixture must execute the real adjustment branch');await s.close()}assert.deepEqual(traces.after,traces.before);work.controlTicks=24;report('CONTROL-COMPARISON.json',traces)});
await check('legacy heartbeat-only idle status shares the same healthy observation',async()=>{const v={};for(const side of ['before','after']){const s=await open(side,'legacy-idle',{fps:null},true);await s.m.readMonitorSnapshot();v[side]=await runTick(s);assert.equal(v[side].counts.fileReads,side==='before'?8:4);assert.equal(v[side].info.status.idle,true);await s.close()}assert.deepEqual(v.after.info,v.before.info)});
await check('epoch query itself does not read, clone, schedule, or change demand',async()=>{const s=await open('after','epoch');const before=structuredClone(s.h.counts),calls=s.h.calls.length;const one=s.m.monitorSnapshotEpoch();for(let i=0;i<2000;++i)assert.equal(s.m.monitorSnapshotEpoch(),one);assert.deepEqual(s.h.counts,before);assert.equal(s.h.calls.length,calls);await s.close();work.observationalEpochQueries=2000});

await check('reuse never applies health flags synchronously inside the tick call',async()=>{for(const side of ['before','after']){const s=await open(side,'async-health',{hwinfoOkAt:null});const v=await s.m.readMonitorSnapshot();s.p.seed();s.h.reset();const job=s.p.ensure({view:v,run:0,directory:'C:\\SOFT\\YeMan\\PowerControl'.replaceAll('\\\\','\\'),epoch:s.m.monitorSnapshotEpoch?.()??0,startedAt:s.h.mono,wallStartedAt:s.h.now});assert.equal(s.p.info().hwinfoDown,false,'health callback must remain deferred');await job;assert.equal(s.p.info().hwinfoDown,true);assert.equal(s.h.counts.snapshots,side==='before'?1:0);await s.close()}});
for(const edge of ['age','run','directory','session','stop'])await check('revalidate '+edge+' after health microtask yield',async()=>{const s=await open('after','yield-'+edge);const v=await s.m.readMonitorSnapshot(),observed={view:v,run:0,directory:'C:\\SOFT\\YeMan\\PowerControl'.replaceAll('\\\\','\\'),epoch:s.m.monitorSnapshotEpoch(),startedAt:s.h.mono,wallStartedAt:s.h.now};s.h.reset();const job=s.p.ensure(observed);if(edge==='age')s.h.move(1000);if(edge==='run')s.p.runChange();if(edge==='directory')s.m.setAutofloatPowerControlDir('C:\\fixture\\yield');if(edge==='session'){s.h.reply=packet(s.h.now,{session:2});s.m.acceptPublishedMonitorSnapshot(s.h.reply)}if(edge==='stop'){s.release();s.h.reply=packet(s.h.now,{topActive:false,fpsActive:false,hwinfoOkAt:null})}await job;await flush();assert.equal(s.h.counts.snapshots,1,'post-yield context must trigger fallback');await s.close()});
await check('120 existing one-second ticks reduce only due health reads',async()=>{const traces={};for(const side of ['before','after']){const s=await open(side,'cadence-120');s.p.seed();s.h.reset();traces[side]={statuses:[]};for(let i=0;i<120;++i){s.h.reply=packet(s.h.now,{seq:i+1});await s.p.tick();await flush();traces[side].statuses.push(s.p.info());s.h.move(1000)}traces[side].counts={...s.h.counts};await s.close()}assert.deepEqual(traces.after.statuses,traces.before.statuses);assert.equal(traces.before.counts.snapshots,160);assert.equal(traces.after.counts.snapshots,120);assert.equal(traces.before.counts.clones,160);assert.equal(traces.after.counts.clones,120);work.oneHundredTwentyTicks={before:traces.before.counts,after:traces.after.counts}});
for(const [file,pin] of Object.entries(pins.after||{}))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(root+'/'+file)).digest('hex'),pin,'changed source '+file);

const result={ok:true,cases:checks.length,checks,work,sourcePins:pins,scope:'Actual autofloat tick and production monitor singleton; fake native cache/files, inert power methods, virtual clocks. No live app, hardware, control execution or CPU utilization measurement.'};report('RESULT.json',result);console.log(JSON.stringify({ok:true,cases:checks.length,work},null,2));
});
