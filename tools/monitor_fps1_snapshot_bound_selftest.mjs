// Native HWiNFO output and synthetic inter-channel transport skew.
// No live acquisition. Archived comparison requires a prior consumer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {withHwinfoFixtureOutput,importMonitorBundle,resolveHwinfoInput,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
import {trackChild} from './fixtures/monitor_native_publication.mjs';
import {pinMonitorBuild} from './fixtures/baseline_build_storage.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
const root=process.cwd(),currentOnly=process.argv[2]==='--current-only';
assert.equal(process.argv.length,currentOnly?3:2);
const history=path.resolve(process.env.YMCC_FPS1_SNAPSHOT_BOUND_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-fps1-snapshot-bound-20261016');
const before=path.join(history,'before');
if(!currentOnly){
 for(const file of ['monitorHudModel','monitorFrameTime'])resolveHwinfoInput(path.join(before,'src/bridge/'+file+'.ts'));
}
assert(!currentOnly||!process.env.YMCC_FPS1_SNAPSHOT_LOG,'Historical comparison requires a prior consumer');
const child=trackChild();
await withHwinfoFixtureOutput(process.env.YMCC_MONITOR_RECHECK_OUT,'fps1-bound',async task=>{
const out=path.join(task,'tests');fs.mkdirSync(out);
const hash=x=>crypto.createHash('sha256').update(x).digest('hex'),pins={},checks=[];
const {build}=createRequire(root+'/package.json')('esbuild');
const nativePins=Object.fromEntries(['native/monitor_frame_output.h','native/monitor_frame_time.h','native/monitor_freshness.h'].map(f=>[f,hash(fs.readFileSync(f))]));
const native=`#define NOMINMAX\n#include <windows.h>\n#include <fstream>\n#include <string>\n#include "json.hpp"\nusing json=nlohmann::json;\n#include "${root.replaceAll('\\','/')}/native/monitor_frame_output.h"\nint main(int argc,char**argv){if(argc!=2)return 2;constexpr uint64_t base=1700000000000ULL;json rows=json::array();for(uint64_t skew:{1ULL,289ULL,999ULL,2000ULL}){ymcc::monitorframe::Output o;o.bind(77,99,base-1000);o.hardware((base+1000)/1000,120,52.4,20,30,"game",base+1800,8.3,3000);auto preceding=o.packet(base+1800);o.hardware((base+3000)/1000,120,71,20,30,"game",base+3818,8.3,3000);rows.push_back({{"skew",skew},{"now",base+3818},{"preceding",preceding},{"fps",o.packet(base+3818)}});}std::ofstream(argv[1])<<rows.dump(2);}\n`;
fs.writeFileSync(out+'/native.cpp',native);
const {vc,env}=monitorWorkspaceMsvc(out);
const execute=(cmd,args)=>{
 const run=child.run(cmd,args,{cwd:out,env,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:2e6});
 assert.ifError(run.error);
 if(run.status!==0)throw Error((run.stdout+run.stderr).slice(-2000));
};
execute(vc,['/nologo','/std:c++20','/utf-8','/EHsc','native.cpp','/I'+path.join(root,'deps/json'),'/Fofps1-native.obj','/Fefps1-native.exe']);
const linked=pinMonitorBuild(out,'fps1-native');
linked.releaseObject();
execute(path.join(out,'fps1-native.exe'),['NATIVE-ROWS.json']);
linked.retire(false);
const rows=JSON.parse(fs.readFileSync(out+'/NATIVE-ROWS.json'));
assert.deepEqual(rows.map(r=>r.skew),[1,289,999,2000]);
for(const row of rows){
 const {preceding,fps}=row;
 assert.equal(preceding.fps1,52.4);
 assert.equal(fps.fps1,71);
 assert.equal(fps.fps1ObservedAt,1700000003000);
 // Deliver the older frame with just the newer LOW observation and its proof.
 row.fps={...preceding,ts:fps.fps1ObservedAt-row.skew};
 for(const key of ['fps1','fps1Source','fps1ObservedAt','fps1ValidUntil','fps1PollPeriodMs'])row.fps[key]=fps[key];
}
async function load(side){const plugin={name:'archived-consumer-'+side,setup(b){
 b.onResolve({filter:/^\.\/(?:api|ipc|monitorAppliedTdp)$/},a=>({path:a.path,namespace:'inert'}));
 b.onLoad({filter:/.*/,namespace:'inert'},a=>({loader:'ts',contents:a.path==='./api'?'export const fs={};':a.path==='./ipc'?'export async function invoke(){throw Error("No IPC")}export function on(){return()=>{}}':'export function advanceMonitorTdpDisplay(){}export function subscribeMonitorTdpState(){return()=>{}}'}));
 b.onLoad({filter:/\.ts$/},a=>{const rel=path.relative(root,a.path).replaceAll('\\','/'),base=path.join(before,rel),file=side==='before'&&fs.existsSync(base)?base:a.path,text=fs.readFileSync(file,'utf8');(pins[side]??={})[rel]=hash(text);return{contents:text,loader:'ts',resolveDir:path.dirname(a.path)};});
 }};const result=await build({stdin:{contents:['monitorData','monitorHudModel','monitorFrameTime','monitorHudFreshness'].map(n=>'export * from '+JSON.stringify(root+'/src/bridge/'+n+'.ts')+';').join('\n'),loader:'ts',resolveDir:root},platform:'node',format:'esm',bundle:true,write:false,plugins:[plugin]});return importMonitorBundle(result,'fps1-snapshot-'+side);}
const sides={before:currentOnly?null:await load('before'),after:await load('after')};
function view(m,fps,collectedAt,now){const hub=m.createMonitorDataHub({now:()=>now,invoke:async()=>{throw Error('No IPC')},readTextFile:async()=>{throw Error('No files')},setTimer:()=>{throw Error('No timers')},clearTimer(){}});return hub.admitDisplayPublication({schema:1,available:true,session:1,relayEpoch:0,generation:1,seq:1,collectedAt,topActive:false,fpsActive:true,hwDown:false,top:null,fps:JSON.stringify(fps)});}
function project(m,fps,now,collectedAt=now){return m.hudFromUniformSnapshot(view(m,fps,collectedAt,now),now,null,false);}
function check(name,fn){fn();checks.push(name);}
const sample=rows[1],packet=sample.fps,now=sample.now,traces=[];
for(const row of rows)check('native LOW survives simulated transport skew '+row.skew+'ms',()=>{const old=currentOnly?project(sides.after,{...row.fps,fps1:-1},row.now):project(sides.before,row.fps,row.now),next=project(sides.after,row.fps,row.now);assert.equal(row.fps.fps1,71);assert(row.fps.fps1ObservedAt>row.fps.ts);assert.equal(old.values.fps1,null);assert.equal(next.values.fps1,71);assert.equal(next.freshUntil.fps1,row.fps.fps1ValidUntil);const a={...old.values},b={...next.values};delete a.fps1;delete b.fps1;assert.deepEqual(a,b);assert.deepEqual(old.frameTimes,next.frameTimes);traces.push({skew:row.skew,control:old.values.fps1,after:next.values.fps1});});
check('three-argument callers retain their original packet upper bound',()=>{if(!currentOnly)assert.equal(sides.before.fps1DisplayFresh(packet,now,false),false);assert.equal(sides.after.fps1DisplayFresh(packet,now,false),false);assert.equal(sides.after.fps1DisplayFresh(packet,now,false,now),true);});
check('coherent collection before the LOW observation rejects the value',()=>{assert.equal(project(sides.after,packet,now,packet.fps1ObservedAt-1).values.fps1,null);});
check('coherent collection exactly at the LOW observation admits it',()=>{assert.equal(project(sides.after,packet,now,packet.fps1ObservedAt).values.fps1,71);});
check('invalid or future coherent boundaries do not admit a statistic',()=>{for(const bound of [null,0,-1,NaN,Infinity,now+.5,now+1,'1700000003818',{}])assert.equal(sides.after.fps1DisplayFresh(packet,now,false,bound),false);});
check('a collected packet cannot contain a later parent frame',()=>{assert.equal(sides.after.fps1DisplayFresh({...packet,ts:now+1},now,false,now),false);});
check('future LOW observations remain hidden',()=>{const at=now+1;assert.equal(project(sides.after,{...packet,fps1ObservedAt:at,fps1ValidUntil:at+5000},now).values.fps1,null);});
check('modern numeric LOW without its own proof remains hidden',()=>{const f={...packet};for(const k of ['fps1Source','fps1ObservedAt','fps1ValidUntil','fps1PollPeriodMs'])delete f[k];assert.equal(project(sides.after,f,now).values.fps1,null);});
check('source and exact producer lifetime are still required',()=>{for(const patch of [{fps1Source:'unsupported'},{fps1ValidUntil:packet.fps1ValidUntil+1},{fps1PollPeriodMs:60001},{fps1ObservedAt:null}])assert.equal(project(sides.after,{...packet,...patch},now).values.fps1,null);});
check('a genuine independent zero remains zero',()=>{assert.equal(project(sides.after,{...packet,fps1:0},now).values.fps1,0);});
check('LOW keeps its original deadline under newer HWiNFO frames',()=>{const end=packet.fps1ValidUntil;for(const at of [end-1,end,end+1]){const f={...packet,ts:at,fpsObservedAt:at,fpsValidUntil:at+5000};assert.equal(project(sides.after,f,at).values.fps1,at<end?71:null);}});
check('age expiry clears LOW without borrowing the newer FPS deadline',()=>{const at=packet.fps1ValidUntil-1,f={...packet,ts:at,fpsObservedAt:at,fpsValidUntil:at+5000},d=project(sides.after,f,at),expired=sides.after.ageHudData(d,at+1);assert.equal(d.values.fps1,71);assert.equal(expired.values.fps1,null);assert.equal(expired.values.fps,packet.fps);});
check('unknown or expired FPS cannot expose its LOW family',()=>{const at=packet.fpsValidUntil;assert.equal(project(sides.after,packet,at).values.fps1??null,null);});
check('legacy packet is parsed but not a current HUD proof',()=>{const f={ts:now,fps:120,fps1:42,pid:77,gpu:20,packagePower:30,game:'game'};if(!currentOnly)assert.equal(project(sides.before,f,now).values.fps1,42);assert.equal(view(sides.after,f,now,now).fps.fps1,42);assert.equal(project(sides.after,f,now).values.fps1??null,null);});
check('2000 bounded independent proofs preserve all other HUD values',()=>{for(let i=0;i<2000;++i){const at=packet.fps1ObservedAt+(i%5)*1000,f={...packet,ts:at-1,fpsObservedAt:at-1,fpsValidUntil:at+4999,fps1ObservedAt:at,fps1ValidUntil:at+5000,fps1:i%113};const t=at+1,a=currentOnly?project(sides.after,{...f,fps1:-1},t):project(sides.before,f,t),b=project(sides.after,f,t);assert.equal(a.values.fps1,null);assert.equal(b.values.fps1,i%113);const av={...a.values},bv={...b.values};delete av.fps1;delete bv.fps1;assert.deepEqual(av,bv);}});
let archivedRows=0,archivedChanges=[];const archive=process.env.YMCC_FPS1_SNAPSHOT_LOG;
if(archive)check('all archived snapshots change only the proven independent statistic',()=>{for(const line of fs.readFileSync(resolveHwinfoInput(archive),'utf8').trim().split(/\r?\n/)){const row=JSON.parse(line),at=Date.parse(row.time+'+08:00'),old=sides.before.hudFromUniformSnapshot(row.snapshot?viewFrom(row,sides.before,at):null,at,null,false),next=sides.after.hudFromUniformSnapshot(viewFrom(row,sides.after,at),at,null,false);++archivedRows;if(old.values.fps1!==next.values.fps1){assert.equal(old.values.fps1,null);const f=JSON.parse(row.snapshot.fps);assert.equal(next.values.fps1,f.fps1);assert(f.fps1ObservedAt>f.ts&&f.fps1ObservedAt<=row.snapshot.collectedAt&&at<f.fps1ValidUntil);archivedChanges.push({row:archivedRows,time:row.time,before:old.values.fps1,after:next.values.fps1});}const a={...old},b={...next};a.values={...a.values};b.values={...b.values};delete a.values.fps1;delete b.values.fps1;if(a.freshUntil)a.freshUntil={...a.freshUntil};if(b.freshUntil)b.freshUntil={...b.freshUntil};delete a.freshUntil?.fps1;delete b.freshUntil?.fps1;assert.deepEqual(a,b);}assert(archivedChanges.length>0,'archive must reproduce the observed defect');});
function viewFrom(row,m,now){const h=m.createMonitorDataHub({now:()=>now,invoke:async()=>{throw Error('No IPC')},readTextFile:async()=>{throw Error('No files')},setTimer:()=>{throw Error('No timers')},clearTimer(){}});return h.admitDisplayPublication(row.snapshot);}
for(const [file,pin] of Object.entries(pins.after))assert.equal(hash(fs.readFileSync(root+'/'+file)),pin,'changed source '+file);for(const [file,pin] of Object.entries(nativePins))assert.equal(hash(fs.readFileSync(file)),pin);
const result={ok:true,cases:checks.length,checks,traces,currentOnly,archivedRows,archivedChanges,sourcePins:pins,nativePins,scope:'Native FPS rows with simulated timestamp skew. Current display projection. No RTSS sampling, live process, app, game, CPU percentage measurement or deployment.'};if(process.env.YMCC_MONITOR_RECHECK_OUT)fs.writeFileSync(task+'/RESULT.json',monitorReportJson(result),{flag:'wx'});console.log(JSON.stringify({ok:true,cases:checks.length,traces,currentOnly,archivedRows,archivedChanges},null,2));
},{retainScratch:child.pending});
