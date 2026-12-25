// Production 1% LOW admission/display proof. Native rows come from the real
// Output class using synthetic observations only; sampleRtss is never called.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {pinMonitorBuild} from './fixtures/baseline_build_storage.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const currentOnly=process.argv[2]==='--current-only';
assert.equal(process.argv.length,currentOnly?3:2,'Expected --current-only or no arguments');
const selected=currentOnly?['after']:['before','after'];
const root=process.cwd(),historicalTask=path.resolve(process.env.YMCC_FPS1_PROOF_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-fps1-proof-20261016'),baseline=path.join(historicalTask,'before');
async function runFixture(evidence) {
 if(!currentOnly)fs.accessSync(path.join(baseline,'src/bridge/monitorFrameTime.ts'),fs.constants.R_OK);
 const receipt=evidence&&path.join(evidence,'FPS1-PROOF-RESULT.json');
 if(receipt)assert(!fs.existsSync(receipt),'FPS1 proof receipt already exists');
 const child=trackChild();
 return withHwinfoFixtureOutput(null,'fps1-proof',async out=>{
 const task=out;
 const tempKeys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
 const saved=new Map(tempKeys.map(key=>[key,process.env[key]]));
 for(const key of tempKeys)process.env[key]=out;
const{build,stop}=createRequire(root+'/package.json')('esbuild'),io=globalThis.__fps1ProofIO={},pins={},checks=[],operations={},traces={};const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
try {
const nativePins=Object.fromEntries(['native/monitor_frame_output.h','native/monitor_frame_time.h','native/monitor_freshness.h','deps/json/json.hpp'].map(file=>[file,hash(fs.readFileSync(file))]));
const program=`#define NOMINMAX\n#include <windows.h>\n#include <string>\n#include <fstream>\n#include "json.hpp"\nusing json=nlohmann::json;\n#include "${root.replaceAll('\\','/')}/native/monitor_frame_output.h"\nint main(int argc,char**argv){if(argc!=2)return 2;using namespace ymcc::monitorframe;Output o;constexpr uint64_t base=1700000000000ULL;json rows=json::array();o.bind(77,99,base-1000);o.hardware(base/1000,120,88,20,30,"game",base,8.3,1000);\nfor(uint64_t delta=0;delta<=6500;delta+=100){const auto at=base+delta;if(delta&&delta%1000==0)o.hardware(at/1000,120,-1,20,30,"game",at,8.3,1000);rows.push_back({{"now",at},{"expectedLow",delta<5000?88:-1},{"fps",o.packet(at)}});}\no.hardware((base+7000)/1000,120,0,20,30,"game",base+7000,8.3,1000);rows.push_back({{"now",base+7000},{"expectedLow",0},{"fps",o.packet(base+7000)}});\no.bind(78,100,base+8000);rows.push_back({{"now",base+8000},{"expectedLow",-1},{"fps",o.packet(base+8000)}});\no.hardware((base+9000)/1000,120,44,20,30,"new game",base+9000,8.3,3000);rows.push_back({{"now",base+9000},{"expectedLow",44},{"fps",o.packet(base+9000)}});std::ofstream(argv[1])<<rows.dump(2);}\n`;
const {vc,env}=monitorWorkspaceMsvc(task);
const deadline=performance.now()+55000;
const invoke=(command,args)=>{
 const timeout=Math.floor(deadline-performance.now());
 assert(timeout>0,'FPS1 native budget exhausted');
 const r=child.run(command,args,{cwd:task,env,encoding:'utf8',windowsHide:true,timeout,maxBuffer:2e6});
 assert.equal(r.status,0,((r.stdout||'')+(r.stderr||'')).slice(-2400));
};
fs.writeFileSync(path.join(task,'native-proof.cpp'),program,{flag:'wx'});
invoke(vc,['/nologo','/std:c++20','/utf-8','/EHsc','native-proof.cpp','/I'+path.join(root,'deps/json'),
 '/Fofps1-native.obj','/Fefps1-native.exe']);
const linked=pinMonitorBuild(task,'fps1-native');
linked.releaseObject();
invoke(path.join(task,'fps1-native.exe'),[path.join(task,'NATIVE-PROOF-ROWS.json')]);
linked.retire(false);
const nativeRows=JSON.parse(fs.readFileSync(path.join(task,'NATIVE-PROOF-ROWS.json')));
assert.equal(nativeRows.length,69);
async function load(side){const base=side==='before'?baseline:root,h=io[side]={now:200000,cadence:0},ref='globalThis.__fps1ProofIO['+JSON.stringify(side)+']';const plugin={name:'fps1-proof-'+side,setup(b){b.onResolve({filter:/^\.\/(ipc|api|monitorAppliedTdp)$/},a=>({path:a.path,namespace:'inert'}));b.onLoad({filter:/.*/,namespace:'inert'},a=>({loader:'ts',contents:a.path==='./ipc'?'export async function invoke(){throw Error("No IPC")}export function on(){return()=>{}}':a.path==='./api'?'export const fs={};':'export function advanceMonitorTdpDisplay(){}export function subscribeMonitorTdpState(){return()=>{}}'}));b.onLoad({filter:/\.ts$/},a=>{let text=fs.readFileSync(a.path,'utf8');(pins[side]??={})[path.relative(base,a.path).replaceAll('\\','/')]=hash(text);if(a.path.endsWith('monitorFrameTime.ts')){const mark='export function monitorProducerLifetimeMs(period: unknown): number | null {';assert.equal(text.split(mark).length,2);text=text.replace(mark,mark+' ++'+ref+'.cadence;');}return{contents:text,loader:'ts',resolveDir:path.dirname(a.path)};});}};const contents=['monitorData','monitorHudModel','monitorFrameTime','monitorHudFreshness'].map(name=>'export * from '+JSON.stringify(path.join(base,'src/bridge/'+name+'.ts'))+';').join('\n');const built=await build({stdin:{contents,resolveDir:root,loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',plugins:[plugin]}),file=path.join(out,side+'.mjs');fs.writeFileSync(file,built.outputFiles[0].text);return{m:await import(pathToFileURL(file).href+'?'+Date.now()),h};}
const sides={after:await load('after')},base=200000;
if(!currentOnly)sides.before=await load('before');
const frame=at=>({ts:at,fps:120,fps1:88,gpu:70,packagePower:30,pid:2077,processCreated:'123456789',game:'fixture',fpsSource:'hwinfo-presented',fpsObservedAt:at,fpsValidUntil:at+5000,fpsPollPeriodMs:1000,frametime:8.3,frameTimeSource:'hwinfo-presented-avg',frameTimeTs:at,frameTimeValidUntil:at+5000,frameTimePollPeriodMs:1000,frameTimes:[8,8.3]});
const low=at=>({fps1Source:'hwinfo-presented-1percent-low',fps1ObservedAt:at,fps1ValidUntil:at+5000,fps1PollPeriodMs:1000});
function hubFor(side){const{m,h}=sides[side];return m.createMonitorDataHub({now:()=>h.now,invoke:async()=>{throw Error('No commands')},readTextFile:async()=>{throw Error('No files')},setTimer:()=>{throw Error('No timers')},clearTimer:()=>{}})}
function admit(hub,h,fps,at,seq=1){h.now=at;return hub.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq,relayEpoch:0,collectedAt:at,topActive:false,fpsActive:true,hwDown:false,top:null,fps:fps===null?null:JSON.stringify(fps)});}
async function check(name,run){try{await run();checks.push(name)}catch(error){console.error('Failed:',name);throw error}}
await check('fresh modern FPS without its own LOW proof cannot renew the old numeric statistic',()=>{for(const side of selected){const{m,h}=sides[side],hub=hubFor(side),rows=[];for(const at of [base,base+6000,base+12000,base+30000]){const raw={...frame(at),...(at===base?low(base):{})},view=admit(hub,h,raw,at,at),d=m.hudFromUniformSnapshot(view,at,null,false);assert.equal(view.fps.fps1,88,'Wire/parser fields are unchanged');assert.equal(d.values.fps,120);assert.equal(d.values.frametime,8.3);assert.equal(d.values.fps1,side==='before'||at===base?88:null);rows.push({at,low:d.values.fps1,lowDeadline:d.freshUntil.fps1??null});}traces[side]=rows;}});
for(const key of ['fpsSource','fpsObservedAt','fpsValidUntil','fpsPollPeriodMs','processCreated'])await check('modern metadata presence disables unproved legacy LOW: '+key,()=>{const candidate={ts:base,fps1:88,[key]:key==='fpsSource'?'hwinfo-presented':key==='processCreated'?'99':base};if(!currentOnly)assert.equal(sides.before.m.fps1DisplayFresh(candidate,base,false),true);assert.equal(sides.after.m.fps1DisplayFresh(candidate,base,false),false);});
await check('genuinely old packets retain their caller-bounded hardware/FPS compatibility',()=>{for(const side of selected){const{m,h}=sides[side],hub=hubFor(side);const raw={ts:base,fps:120,fps1:88,pid:2077,gpu:20,packagePower:30,game:'legacy'},view=admit(hub,h,raw,base);assert.equal(view.fps.fps1,88); assert.equal(m.fpsDisplayFresh(view.fps,base,false),true); assert.equal(m.fpsDisplayFresh(view.fps,base+6000,false),false); assert.equal(m.hudFromUniformSnapshot(view,base,null,false).values.fps1,side==="after"?undefined:88);assert.equal(m.hudFromUniformSnapshot(view,base+6000,null,false).values.fps1,undefined);assert.equal(m.fps1DisplayFresh(raw,base,true),false);}});
await check('all partial or malformed own-statistic proofs stay unknown',()=>{for(const side of selected){const{m}=sides[side];for(const key of Object.keys(low(base))){const partial={...frame(base),...low(base)};delete partial[key];assert.equal(m.fps1DisplayFresh(partial,base,false),false);}for(const source of ['hwinfo-presented-avg','displayed-1percent-low','0.1%-low',null,{},[]])assert.equal(m.fps1DisplayFresh({...frame(base),...low(base),fps1Source:source},base,false),false);}});
await check('genuine zero remains zero, while an unproved modern zero remains unknown',()=>{for(const side of selected){const{m}=sides[side];assert.equal(m.fps1DisplayFresh({...frame(base),...low(base),fps1:0},base,false),true);}assert.equal(sides.after.m.fps1DisplayFresh({...frame(base),fps1:0},base,false),false);});
await check('own LOW keeps its exact deadline under repeated fresh Presented parent frames',()=>{for(const side of selected){const{m}=sides[side];for(const delta of [0,1000,3000,4999,5000,6000])assert.equal(m.fps1DisplayFresh({...frame(base+delta),...low(base)},base+delta,false),delta<5000);}});
await check('temporary hardware-down still respects a genuine independent LOW proof',()=>{for(const side of selected){const{m}=sides[side];assert.equal(m.fps1DisplayFresh({...frame(base+4999),...low(base)},base+4999,true),true);assert.equal(m.fps1DisplayFresh({...frame(base+5000),...low(base)},base+5000,true),false);}});
await check('a new genuine statistic recovers at once without invented values or entrance delay',()=>{const{m,h}=sides.after,hub=hubFor('after');let view=admit(hub,h,frame(base),base);assert.equal(m.hudFromUniformSnapshot(view,base,null,false).values.fps1,null);view=admit(hub,h,{...frame(base+1000),...low(base+1000),fps1:72},base+1000,2);assert.equal(m.hudFromUniformSnapshot(view,base+1000,null,false).values.fps1,72);});
await check('missing LOW proof hides only that field under auto-hide, preserving FPS/frame curve',()=>{const{m,h}=sides.after,hub=hubFor('after'),view=admit(hub,h,frame(base),base),d=m.hudFromUniformSnapshot(view,base,null,false),fields=m.hudVisibleFields(m.hudDataPresetFields('detailed'),d,true,true);assert.equal(fields.fps,true);assert.equal(fields.fps1,false);assert.equal(fields.frametime,true);assert.equal(fields.frametimeGraph,true);});
for(const mode of ['wrong-source','expired','future','missing-time','valid'])await check('200 '+mode+' proofs keep the expected cadence-validation work',()=>{const work={};for(const side of selected){const{m,h}=sides[side];const packet={...frame(base),...low(base)},now=mode==='expired'?base+6000:base;if(mode==='wrong-source')packet.fps1Source='unsupported';if(mode==='future')packet.fps1ObservedAt=base+1;if(mode==='missing-time')delete packet.fps1ObservedAt;h.cadence=0;for(let i=0;i<200;++i)assert.equal(m.fps1DisplayFresh(packet,now,false),mode==='valid');work[side]=h.cadence;assert.equal(h.cadence,side==='before'||mode==='valid'?200:0);}operations[mode]=work;});
if(!currentOnly)await check('4000 explicit/partial proof variations preserve previous validation outcomes',()=>{let seed=0x37ad;const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return seed>>>0},bad=[null,undefined,-1,0,1,5000,NaN,Infinity,'1000',{},[]];for(let i=0;i<4000;++i){const packet={...frame(base),...low(base)},field=['fps1','fps1ObservedAt','fps1ValidUntil','fps1PollPeriodMs','fps1Source','ts'][random()%6];packet[field]=bad[random()%bad.length];const now=base+(random()%8000)-1000;assert.equal(sides.after.m.fps1DisplayFresh(packet,now,!!(i%2)),sides.before.m.fps1DisplayFresh(packet,now,!!(i%2)));}});
await check('actual native Output grace, expiry, real zero and process reset remain unchanged',()=>{for(const side of selected){const{m,h}=sides[side],hub=hubFor(side);let seq=0;for(const row of nativeRows){if(row.now===1700000008000){assert.equal(row.fps,null);const view=admit(hub,h,null,row.now,++seq);assert.equal(view.fps,null);continue;}assert.equal(row.fps.fps1,row.expectedLow);if(row.expectedLow>=0)for(const key of Object.keys(low(base)))assert(key in row.fps,'Current native must prove its LOW: '+key);const view=admit(hub,h,row.fps,row.now,++seq),d=m.hudFromUniformSnapshot(view,row.now,null,false);assert.equal(d.values.fps,120);assert.equal(d.values.fps1,row.expectedLow>=0?row.expectedLow:null);if(row.expectedLow>=0)assert.equal(d.freshUntil.fps1,row.fps.fps1ValidUntil);}}operations.nativeRows=nativeRows.length;});
await check('age lease uses LOW deadline and never borrows the newer FPS deadline',()=>{for(const side of selected){const{m,h}=sides[side],hub=hubFor(side),view=admit(hub,h,{...frame(base+4000),...low(base)},base+4000),d=m.hudFromUniformSnapshot(view,base+4000,null,false),aged=m.ageHudData(d,base+5000);assert.equal(aged.values.fps1,null);assert.equal(aged.values.fps,120);assert.equal(aged.values.frametime,8.3);}});
for(const[file,pin]of Object.entries(pins.after))assert.equal(hash(fs.readFileSync(path.join(root,file))),pin,'Changed tested consumer: '+file);for(const[file,pin]of Object.entries(nativePins))assert.equal(hash(fs.readFileSync(file)),pin,'Changed native fixture input: '+file);
const result={ok:true,cases:checks.length,checks,traces,operations,sourcePins:pins,nativePins,scope:'Actual frozen/current unified parser/projection and pure proof helper; actual native Output with synthetic observations only, no RTSS/shared-memory sample, live process, app/game, CPU percentage or deployment. Raw parser/control policy is unchanged; this round fixes displayed LOW proof.'};const baselineStatus=currentOnly?'NOT_RUN':'PASS';
if(receipt)fs.writeFileSync(receipt,JSON.stringify({...result,baselineStatus},null,2),{flag:'wx'});
console.log(JSON.stringify({ok:true,baselineStatus,cases:checks.length,operations},null,2));
 } finally {
   stop();
   delete globalThis.__fps1ProofIO;
   for(const [key,value] of saved){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
 },{retainScratch:child.pending});
}
if(process.env.YMCC_FPS1_PROOF_OUT)await withHwinfoFixtureOutput(process.env.YMCC_FPS1_PROOF_OUT,'fps1-proof-receipt',runFixture);
else await runFixture(null);
