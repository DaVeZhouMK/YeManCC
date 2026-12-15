// Replay synthetic outages through current Native Output and output admission.
// The historical browser lane retains its old recording/oracle separately. No real device I/O.
import fs from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createServer} from 'node:http';import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { resolveHwinfoBaseline, withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd().replaceAll('\\','/');
const workspace='G:/YeManCC-Work';
const args=process.argv.slice(2);
const browserMode=args[0]==='--historical-browser'&&args.length===3;
assert((args[0]==='--offline-current'&&args.length===1)||browserMode,
  'Use --offline-current or --historical-browser <workspace Playwright entry> <workspace Chromium executable>');
assert(!process.env.YMCC_DROPOUT_REPLAY_OUT,'YMCC_DROPOUT_REPLAY_OUT is retired; scratch is automatically reclaimed');
assert(!process.env.ESBUILD_BINARY_PATH,'Unset ESBUILD_BINARY_PATH for this fixture');
const workspaceFile=value=>{
  const filename=fs.realpathSync.native(path.resolve(value)), relative=path.relative(workspace,filename);
  assert(relative&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&!path.isAbsolute(relative)&&fs.statSync(filename).isFile(),
    'Replay dependency must resolve to a file inside the workspace');
  return filename;
};
const [playwright,executablePath]=browserMode?args.slice(1).map(workspaceFile):[];
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const recordedPath=browserMode?resolveHwinfoBaseline(`${workspace}/Build/Tasks/YMCC-Steam-HUD-Probe/low-grace-memory-20261013/live-before.json`,
  '0cf447f784ed456521ee113f77dd3aee2a5123e471e5bb9d7ea15d6e3df5d8f5'):null;
await withHwinfoFixtureOutput(null,'hud-dropout-replay',async(out,env)=>{
const req=createRequire(root+'/package.json');
const esbuildPath=workspaceFile(req.resolve('esbuild'));
const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:workspaceFile(createRequire(esbuildPath).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));
Object.assign(process.env,scoped);
let stop;
try {
const {build,stop:stopBuild}=req(esbuildPath);stop=stopBuild;
const native=`#include <windows.h>
#include <fstream>
#include "${root}/deps/json/json.hpp"
using json=nlohmann::json;
#include "${root}/native/monitor_frame_output.h"
int main(int argc,char**argv){if(argc!=2)return 2;const uint64_t n=1700000000000ULL;json all=json::array();
 for(const std::string name:{"short-low-gap","expired-low","stopped-producer","pid-reuse","silent-hardware-only","producer-unavailable"}){
  ymcc::monitorframe::Output o;o.bind(77,99);json rows=json::array();
  for(uint64_t dt=0;dt<=10000;dt+=200){const auto at=n+dt;
   if(name=="pid-reuse"&&dt==4000)o.bind(77,100);
   const bool unavailable=name=="producer-unavailable"&&dt>=4000&&dt<7000;
   const bool stopped=name=="stopped-producer"&&dt>0&&dt<7000;
   if(unavailable)o.hardwareUnavailable();
   if(dt%1000==0&&!stopped&&!unavailable){double low=89;bool missing=false;
    if(name=="short-low-gap"){missing=dt>=2000&&dt<4000;if(dt>=4000)low=73;}
    if(name=="expired-low"||name=="silent-hardware-only"){missing=dt>=1000&&dt<7000;if(dt>=7000)low=73;}
    if(name=="pid-reuse")missing=dt>=4000&&dt<6000;
    o.hardware(at/1000,120,missing?-1:low,20,30,"synthetic-case",at,8.333,1000);
   }
   if(name=="producer-unavailable"&&dt==4200)o.hardware((n+3000)/1000,120,89,20,30,"retired-poll",at,8.333,1000);
   rows.push_back({{"at",at},{"hwDown",unavailable},{"fps",o.packet(at)}});
  }
  all.push_back({{"name",name},{"rows",rows}});
 }
 std::ofstream(argv[1])<<all.dump();return 0;
}`;
const header=`${root}/native/monitor_frame_output.h`;
const headerHash=()=>createHash('sha256').update(fs.readFileSync(header)).digest('hex');
const pinnedHeader=headerHash();
for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
env.VSCMD_SKIP_SENDTELEMETRY='1';
fs.writeFileSync(out+'/native-outages.cpp',native);
const batch=out+'/build-native-outages.cmd';
const vc='C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
fs.writeFileSync(batch,['@echo off',`call "${vc}" >nul`,'if errorlevel 1 exit /b %errorlevel%',
  `cl /nologo /std:c++20 /utf-8 /EHsc /MT /W4 /WX "${out}/native-outages.cpp" /Fo"${out}/native-outages.obj" /Fe"${out}/native-outages.exe"`,
  'exit /b %errorlevel%'].join('\r\n'));
function run(file,args,stage){
  const run=cp.spawnSync(file,args,{cwd:out,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:2e6,windowsVerbatimArguments:file==='cmd.exe'});
  if(run.error)throw run.error;
  assert.equal(run.status,0,`${stage}: ${run.stdout}\n${run.stderr}`);
}
run('cmd.exe',['/d','/s','/c',`""${batch}""`],'Native dropout compile');
run(out+'/native-outages.exe',[out+'/NATIVE-OUTAGES.json'],'Native dropout run');
const scenarios=read(out+'/NATIVE-OUTAGES.json');
assert.equal(headerHash(),pinnedHeader,'Native producer header drifted during replay');
if(!browserMode){
  await verifyCurrentReplay(build,scenarios,out,pinnedHeader);
  return;
}
for(const name of ['silent-hardware-only','producer-unavailable'])scenarios.splice(scenarios.findIndex(s=>s.name===name),1);
const recorded=read(recordedPath).rows.filter(x=>x.type==='snapshot'&&x.fps);
// A schema adaptation reflects this patch's 5s RTSS deadline. Original reading,
// source, producer timestamps and frame samples are preserved; no observations added.
const realRows=recorded.map(x=>{const fps=structuredClone(x.fps);if(fps.fpsSource==='rtss')fps.fpsValidUntil=fps.fpsObservedAt+5000;if(fps.frameTimeSource==='rtss-current-frame')fps.frameTimeValidUntil=fps.frameTimeTs+5000;return {at:x.at,fps,hwDown:x.hwDown}});assert(realRows.length>100);scenarios.unshift({name:'recorded-unified-cyberpunk2077',rows:realRows});
const nativeDeps={clock:false,disk:false,process:false};
const ipc=`export const isNativeRuntime=true;export function on(name,fn){globalThis.__events[name]=fn;return()=>{delete globalThis.__events[name]}}export async function invoke(cmd,args){const h=globalThis.__output;if(cmd==='desktopHud.ready')return {id:23,width:1920,height:1080};if(cmd==='desktopHud.layout'){h.layouts.push({...args,at:globalThis.__time});return true}if(cmd==='desktopHud.close'){h.closes.push(args);return true}throw Error('unexpected output IPC '+cmd)}`;
const entry=`import {normalizeMonitorOutput,hudFromUniformSnapshot,HUD_METRICS} from './src/bridge/monitorHudModel';import {createMonitorDataHub} from './src/bridge/monitorData';import {nextTick} from 'vue';import './src/monitorHudOutputEntry';
let seq=0,prefs=normalizeMonitorOutput();const hub=createMonitorDataHub({now:()=>globalThis.__time,invoke:async()=>{throw Error('replay must not acquire')},readTextFile:async()=>{throw Error('replay must not read files')},setTimer:()=>1,clearTimer:()=>{}});
window.__reset=(layout,scale,hide)=>{prefs=normalizeMonitorOutput({ymcc:{layout,scale,hideUnavailable:hide,underlayPreset:'tifa',fields:Object.fromEntries(HUD_METRICS.map(m=>[m.id,['fps','fps1','frametimeGraph'].includes(m.id)]))}})};
window.__feed=async row=>{window.__time=row.at;const publication={schema:1,available:true,session:1,generation:1,seq:++seq,relayEpoch:0,collectedAt:row.at,heartbeatAt:row.at,hwinfoOkAt:row.hwDown?0:row.at,topActive:false,fpsActive:true,hwDown:row.hwDown===true,top:null,fps:row.fps?JSON.stringify(row.fps):null};const view=hub.admitDisplayPublication(publication);if(!view)throw Error('production admission rejected replay row');const data=hudFromUniformSnapshot(view,row.at);window.__events['desktopHud.frame']({type:'desktop-hud',protocol:1,hudId:23,nonce:'replay-valid-nonce-123456',seq,expiresAt:row.at+6000,show:true,preferences:prefs,data});await nextTick();return {values:data.values,freshUntil:data.freshUntil}};
window.__shape=()=>{const panel=document.querySelector('[data-monitor-hud]'),r=panel?.getBoundingClientRect(),img=panel?.querySelector('.hud-image-underlay'),im=img?.getBoundingClientRect(),low=panel?.querySelector('[data-hud-metric="fps1"]'),curve=panel?.querySelector('svg polyline');return {width:r?.width,height:r?.height,present:!!low,low:low?.innerText??null,fpsState:panel?.querySelector('[data-hud-metric="fps"]')?.dataset.fpsState??null,imageCount:panel?.querySelectorAll('.hud-image-underlay').length??0,image:im?{width:im.width,height:im.height}:null,curve:!!curve,closes:window.__output.closes.length,layouts:window.__output.layouts.length,visibility:document.querySelector('#hud').style.visibility}};
`;
const built=await build({stdin:{contents:entry,loader:'ts',resolveDir:root},bundle:true,platform:'browser',format:'iife',alias:{'@':root+'/src'},write:false,plugins:[{name:'output-ipc-only',setup(b){b.onResolve({filter:/\/bridge\/ipc$/},x=>x.importer.endsWith('monitorHudOutputEntry.ts')?{path:'ipc',namespace:'replay'}:null);b.onLoad({filter:/.*/,namespace:'replay'},()=>({contents:ipc,loader:'ts',resolveDir:root}));b.onLoad({filter:/\.css$/},x=>({contents:'const style=document.createElement("style");style.textContent='+JSON.stringify(fs.readFileSync(x.path,'utf8'))+';document.head.appendChild(style);',loader:'js'}))}},monitorHudVuePlugin(root)]});
fs.writeFileSync(out+'/fixture.js',built.outputFiles[0].text);
const html='<meta charset="utf-8"><style>html,body{margin:0;background:#17212d}#hud{width:1920px}</style><div id="hud"></div><script>window.__time=1700000000000;window.__events={};window.__output={layouts:[],closes:[]};if(!location.search.includes("clock=virtual"))Date.now=()=>window.__time;</script><script src="/fixture.js"></script>';
const server=createServer((q,s)=>{s.setHeader('Content-Type',q.url==='/fixture.js'?'text/javascript':'text/html');s.end(q.url==='/fixture.js'?built.outputFiles[0].text:html)});const {chromium}=req(playwright);let browser,page;const errors=[],measurements=[],checks=[];
const stable=(a,b,ctx)=>{for(const k of ['width','height'])assert(Math.abs(a[k]-b[k])<.1,JSON.stringify({ctx,key:k,a,b}));assert.equal(b.imageCount,1);assert(b.image&&Math.abs(b.image.width-b.width)<.15&&Math.abs(b.image.height-b.height)<.15,JSON.stringify({ctx,b}));assert.equal(b.closes,0);assert.equal(b.visibility,'visible')};
try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const url='http://127.0.0.1:'+server.address().port+'/?hudId=23&nonce=replay-valid-nonce-123456';browser=await chromium.launchPersistentContext(path.join(out,'profile'),{headless:true,executablePath,viewport:{width:1920,height:1080},env:{...env,USERPROFILE:out,HOME:out,APPDATA:out,LOCALAPPDATA:out,PLAYWRIGHT_BROWSERS_PATH:out},args:['--disable-breakpad','--disable-background-networking','--disk-cache-dir='+path.join(out,'disk-cache')]});page=await browser.newPage();page.on('pageerror',e=>errors.push(String(e)));

 for(const layout of ['corner','bar','capsule'])for(const scale of [1.4,2])for(const scenario of scenarios){
  await page.goto(url);await page.waitForFunction(()=>window.__feed&&window.__events['desktopHud.frame']);await page.evaluate(v=>window.__reset(...v),[layout,scale,true]);
  let baseline=null,previousLow=null,lowChanges=0,entrance=null;const shapes=[];
  for(const [i,row]of scenario.rows.entries()){
   const consumed=await page.evaluate(x=>window.__feed(x),row),f=row.fps;
   // Independent public requirement: one target must survive three seconds
   // with advancing genuine observations. LOW keeps its own shorter deadline.
   const valid=typeof consumed.values.fps==='number'&&consumed.values.fps>=1;
   const key=f?[f.pid,f.processCreated].join('|'):'';
   if(!valid)entrance=null;
   else if(!entrance||entrance.key!==key||row.at>=entrance.end||f.fpsObservedAt<entrance.observed)entrance={key,start:row.at,first:f.fpsObservedAt,observed:f.fpsObservedAt,end:f.fpsValidUntil,ready:false};
   if(entrance&&valid){entrance.ready ||= row.at-entrance.start>=3000&&f.fpsObservedAt-entrance.first>=3000;entrance.observed=f.fpsObservedAt;entrance.end=f.fpsValidUntil;}
   const expected=!!entrance?.ready&&consumed.values.fps1!=null;
   if(i===0||i%15===0||scenario.name!=='recorded-unified-cyberpunk2077'){
    await page.waitForTimeout(previousLow!==expected?45:16);const current=await page.evaluate(()=>window.__shape());shapes.push({at:row.at,expected,...current});
    assert.equal(current.present,expected,JSON.stringify({scenario:scenario.name,layout,scale,i,current,expected,consumed,fps:f}));assert.equal(current.closes,0);
    if(previousLow!==null&&previousLow!==current.present)lowChanges++;previousLow=current.present;
    if((scenario.name==='recorded-unified-cyberpunk2077'||scenario.name==='short-low-gap')&&expected){if(baseline)stable(baseline,current,{layout,scale,name:scenario.name,i});else baseline=current;}
   }
  }
  if(scenario.name==='short-low-gap')assert.equal(lowChanges,1,'Only the initial 3s entrance is visible; short LOW misses do not flicker');
  if(scenario.name==='expired-low'||scenario.name==='pid-reuse')assert.equal(lowChanges,3,'Initial admission, genuine exit, genuine readmission');
  if(scenario.name==='stopped-producer')assert.equal(lowChanges,1,'A stopped initial proof never satisfies entrance; restarted producer re-enters after 3s');
  measurements.push({layout,scale,name:scenario.name,rows:scenario.rows.length,lowChanges,shapes});checks.push(layout+' '+scale+' '+scenario.name);
 }
 // Silence starts after a genuine three-second admission, not an instant
 // bypass. LOW expires at 5s, FPS at 8s, transport at 9s after the final frame.
 const replayStart=1700000000000;
 await page.clock.install({time:new Date(replayStart-60000)});
 await page.clock.pauseAt(new Date(replayStart));
 await page.goto(url+'&clock=virtual');
 await page.evaluate(()=>window.__reset('corner',1.4,true));
 assert.equal(await page.evaluate(()=>Date.now()),replayStart);
 const silent=scenarios.find(x=>x.name==='expired-low');
 await page.evaluate(row=>window.__feed(row),silent.rows[0]);
 await page.clock.runFor(3000);
 await page.evaluate(row=>window.__feed(row),silent.rows.find(row=>row.at===replayStart+3000));
 await page.clock.runFor(1999);
 let held=await page.evaluate(()=>window.__shape());
 assert(held.present);
 assert.equal(held.fpsState,'live');
 assert.equal(held.closes,0);
 await page.clock.runFor(1);
 held=await page.evaluate(()=>window.__shape());
 assert.equal(held.present,false);
 assert.equal(held.imageCount,1);
 assert.equal(held.closes,0);
 checks.push('silent transport: genuine LOW clears at 5s while the independent live FPS lease remains');
 await page.clock.runFor(3000);
 held=await page.evaluate(()=>window.__shape());
 assert.equal(held.fpsState,'unknown');
 assert.equal(held.curve,false);
 assert.equal(held.imageCount,1,'Selected FPS placeholder retains its underlay');
 assert.equal(held.closes,0);
 checks.push('silent transport: FPS/curve age out at 8s without pretending the transport already closed');
 await page.clock.runFor(1000);
 held=await page.evaluate(()=>window.__shape());
 assert.equal(held.visibility,'hidden');
 assert.equal(held.closes,1);
 checks.push('silent transport: final frame at 3s closes exactly once at its independent 9s transport deadline');
 assert.deepEqual(errors,[]);await page.screenshot({path:out+'/replay-final.png'});fs.writeFileSync(out+'/REPLAY-RESULT.json',JSON.stringify({ok:true,checks,measurements,errors,recordedRows:realRows.length,nativeDeps,scope:'Actual output entry + snapshot admission + shared model/renderer + layout queue. Recorded unified packets adapted only to current RTSS deadline schema; outages are explicit synthetic production Output cases. Browser IPC receipt stubs; no live game/native-HWND acceptance, sensor acquisition, installed writes or CPU benchmark.'},null,2));console.log('Output dropout replay PASS',checks.length,'recorded rows',realRows.length);
}catch(e){await page?.screenshot({path:out+'/replay-failure.png'});fs.writeFileSync(out+'/REPLAY-RESULT.json',JSON.stringify({ok:false,checks,errors,error:String(e),measurements},null,2));throw e}finally{try{await browser?.close();}finally{if(server.listening)await new Promise(r=>server.close(r));}}

} finally {
  try{await stop?.();}finally{
    for(const [key,value] of Object.entries(previous)){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
  }
}
});

async function verifyCurrentReplay(build,scenarios,out,producerSha256){
  const modules=['monitorFrameTime','monitorData','monitorHudModel','monitorHudFreshness','monitorHudFpsVisibility','monitorHudTransportLease','desktopHudProtocol'];
  const selected=modules.map(name=>path.join(root,'src','bridge',name+'.ts'));
  const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const inputHashes=selected.map(digest);
  const bundled=await build({stdin:{contents:modules.map(name=>`export * from './src/bridge/${name}.ts';`).join('\n'),resolveDir:root,loader:'ts'},
    platform:'node',format:'esm',bundle:true,write:false,plugins:[{name:'deny-fixture-io',setup(b){
      b.onResolve({filter:/^\.\/(ipc|api)$/},a=>({path:a.path,namespace:'inert'}));
      b.onLoad({filter:/.*/,namespace:'inert'},a=>({contents:a.path==='./ipc'?
        'export async function invoke(){throw Error("No fixture IPC")}export const isNativeRuntime=false;export function on(){return()=>{}}':
        'export const fs={};export const windowApi={};'}));
    }}]});
  const bundle=path.join(out,'replay-under-test.mjs');
  fs.writeFileSync(bundle,bundled.outputFiles[0].contents);
  const m=await import(pathToFileURL(bundle).href);
  const start=1700000000000,nonce='replay-valid-nonce-123456',hudId=23;
  const preferences=m.normalizeMonitorOutput({enabled:true,output:'ymcc'});
  const noIO=async()=>{throw Error('Replay must not acquire or read files');};
  const makeReplay=()=>{
    let now=start,seq=0,lastSeq=0,id=0,closed=0,aged;
    const timers=new Map();
    const deps={now:()=>now,setTimer(fn,ms){timers.set(++id,{fn,at:now+ms});return id;},clearTimer(key){timers.delete(key);}};
    const advance=at=>{
      assert(at>=now);
      for(;;){
        const due=[...timers].filter(([,v])=>v.at<=at).sort((a,b)=>a[1].at-b[1].at)[0];
        if(!due)break;
        const [key,timer]=due;now=timer.at;timers.delete(key);timer.fn();
      }
      now=at;
    };
    const hub=m.createMonitorDataHub({...deps,invoke:noIO,readTextFile:noIO});
    const gate=m.createHudFpsVisibilityGate({...deps,emit:()=>{}});
    const age=m.createHudAgeLease({...deps,emit:data=>{aged=data;gate.accept(data);}});
    const transport=m.createHudTransportLease({...deps,expire:()=>{++closed;}});
    const feed=row=>{
      advance(row.at);++seq;
      const view=hub.admitDisplayPublication({schema:1,available:true,session:1,generation:1,seq,relayEpoch:0,
        collectedAt:now,heartbeatAt:now,hwinfoOkAt:row.hwDown?0:now,topActive:false,fpsActive:true,hwDown:row.hwDown,top:null,fps:row.fps?JSON.stringify(row.fps):null});
      assert(view,'unified publication rejected');
      const data=m.hudFromUniformSnapshot(view,now);
      const wire={type:'desktop-hud',protocol:1,hudId,nonce,seq,expiresAt:now+6000,show:true,preferences,data};
      const frame=m.admitDesktopHudFrame(wire,hudId,nonce,now,lastSeq);
      assert(frame,'output IPC wire rejected');lastSeq=frame.seq;
      assert.equal(m.admitDesktopHudFrame(wire,hudId,nonce,now,lastSeq),null,'replay of same sequence was admitted');
      assert(transport.accept(frame.expiresAt));age.accept(frame.data);
    };
    const state=()=>({ready:gate.ready(),low:gate.ready()?(aged?.values.fps1??null):null,fps:aged?.values.fps??null,
      curve:m.hasFrameTimeCurve(aged?.frameTimes??[]),closed});
    const dispose=()=>{age.dispose();gate.dispose();transport.dispose();assert.equal(timers.size,0,'unexpected timer after disposal');};
    return {feed,advance,state,dispose};
  };
  const controls={
    'short-low-gap':[[0,false,null],[2800,false,null],[3000,true,89],[3800,true,89],[4000,true,73]],
    'expired-low':[[3000,true,89],[4800,true,89],[5000,true,null],[6800,true,null],[7000,true,73]],
    'stopped-producer':[[3000,false,null],[4800,false,null],[5000,false,null],[7000,false,null],[9800,false,null],[10000,true,89]],
    'pid-reuse':[[3800,true,89],[4000,false,null],[6800,false,null],[7000,true,89]],
    'silent-hardware-only':[[3000,true,89],[5000,true,null],[7000,true,73]],
    'producer-unavailable':[[3800,true,89],[4000,false,null],[4200,false,null],[6800,false,null],[7000,true,89]],
  };
  assert.deepEqual(scenarios.map(s=>s.name),Object.keys(controls));
  let checks=0,rows=0;
  for(const {name,rows:frames} of scenarios){
    assert.equal(frames.length,51);const replay=makeReplay(),expected=new Map(controls[name].map(([at,...value])=>[at,value]));
    for(const [i,row] of frames.entries()){
      assert.equal(row.at,start+i*200);
      replay.feed(row);++rows;
      const actual=replay.state();assert.equal(actual.closed,0);
      if(row.hwDown){
        assert.equal(actual.fps,null,`${name}/${row.at-start} retained FPS during an outage`);
        assert.equal(actual.curve,false,`${name}/${row.at-start} retained the curve during an outage`);
        assert.equal(row.fps?.fpsObservedAt??0,0,`${name}/${row.at-start} retained a Native FPS proof`);
      }
      const control=expected.get(row.at-start);
      if(control){assert.deepEqual([actual.ready,actual.low],control,`${name}/${row.at-start}`);expected.delete(row.at-start);++checks;}
    }
    assert.equal(expected.size,0);replay.dispose();
  }
  // Replay the legacy mixed-source packet at the consumer boundary. Current
  // Native Output produces HWiNFO frames without an RTSS acquisition path.
  const mixed=makeReplay();
  for(const row of scenarios.find(s=>s.name==='expired-low').rows.filter(row=>row.at<=start+3000)){
    mixed.feed({...row,fps:{...row.fps,frameTimeSource:'rtss-current-frame'}});
  }
  assert.deepEqual(mixed.state(),{ready:true,low:89,fps:120,curve:false,closed:0});++checks;
  mixed.dispose();
  const silent=makeReplay(),frames=scenarios.find(s=>s.name==='silent-hardware-only').rows;
  for(const row of frames.filter(row=>row.at<=start+3000))silent.feed(row);
  for(const [delta,ready,low,fps,curve,closed] of [
    [4999,true,89,120,true,0],[5000,true,null,120,true,0],
    [7999,true,null,120,true,0],[8000,false,null,null,false,0],
    [8999,false,null,null,false,0],[9000,false,null,null,false,1],[15000,false,null,null,false,1],
  ]){
    silent.advance(start+delta);const value=silent.state();
    assert.deepEqual([value.ready,value.low,value.fps,value.curve,value.closed],[ready,low,fps,curve,closed],`silent/${delta}`);++checks;
  }
  silent.dispose();
  assert.deepEqual(selected.map(digest),inputHashes,'Selected replay consumers changed during run');
  console.log(JSON.stringify({ok:true,producerSha256,nativeScenarios:scenarios.length,nativeRows:rows,replayBoundaryChecks:checks,
    browser:'NOT_RUN',recordedInput:'NOT_RUN',scope:'Native Output, unified and desktop wire admission, FPS entrance and age/transport leases; no Vue or real HWND'}));
}
