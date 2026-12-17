import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
// Actual unified parser, history, publication and renderer regressions. No device/game input.
import fs from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createServer} from 'node:http';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {launchBootBrowser,workspaceChromium,bootFixtureChildEnvironment} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {pinMonitorBuild} from './fixtures/baseline_build_storage.mjs';
import {importMonitorBundle,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),requested=process.env.YMCC_FRAME_AUDIT_OUT;
await withBrowserFixtureOutput(requested,async out=>{
const env=bootFixtureChildEnvironment(out);
const require=createRequire(path.join(root,'package.json')),{build}=require('esbuild');const results=[];
function check(name,fn){try{fn();results.push({name,ok:true})}catch(e){results.push({name,ok:false,error:e.message});throw e}}
const model=await build({stdin:{contents:`export * from './src/bridge/monitorFrameTime.ts';export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/monitorHudFreshness.ts';export * from './src/bridge/monitorData.ts';`,resolveDir:root,loader:'ts'},bundle:true,format:'esm',platform:'node',write:false,plugins:[{name:'inert-io',setup(b){b.onResolve({filter:/^\.\/(ipc|api)$/},a=>({path:a.path,namespace:'inert'}));b.onLoad({filter:/.*/,namespace:'inert'},a=>({contents:a.path==='./ipc'?'export async function invoke(){throw Error("No IO in regression")}export const isNativeRuntime=false;export function on(){return()=>{}}':'export const fs={};export const windowApi={};',loader:'ts'}))}}]});const m=await importMonitorBundle(model,'frame-time');
const now=1700000002000;const fps={ts:now,fps:117,fps1:89,fpsSource:'hwinfo-presented',fpsObservedAt:now,fpsPollPeriodMs:3000,fpsValidUntil:now+6000,pid:77,processCreated:'99',game:'test',gpu:50,packagePower:30,frametime:8.1234,frameTimeSource:'hwinfo-presented-avg',frameTimeTs:now-1000,frameTimes:[8.7,8.2,8.1234]};
const view=(f)=>({schema:1,session:1,relayEpoch:0,generation:1,seq:1,collectedAt:now,heartbeatAt:now,hwinfoOkAt:now,topActive:false,fpsActive:true,hwDown:false,top:null,fps:f});
check('exact sampled time retained, never reciprocal FPS',()=>{const h=m.hudFromUniformSnapshot(view(fps),now);assert.equal(h.values.frametime,8.1234);assert.deepEqual(h.frameTimes,fps.frameTimes);assert.notEqual(h.values.frametime,1000/117)});
check('legacy FPS packet produces no fabricated time/history',()=>{const {frametime,frameTimes,frameTimeSource,frameTimeTs,...legacy}=fps;const h=m.hudFromUniformSnapshot(view(legacy),now);assert.equal(h.values.fps,117);assert.equal(h.values.frametime,null);assert.deepEqual(h.frameTimes,[])});
check('untagged FPS cannot prove frame time for the HUD',()=>{
 const {fpsSource,fpsObservedAt,fpsPollPeriodMs,fpsValidUntil,processCreated,...untagged}=fps;
 const h=m.hudFromUniformSnapshot(view(untagged),now);
 assert.equal(h.values.fps,undefined);
 assert.equal(h.values.frametime,null);
 assert.deepEqual(h.frameTimes,[]);
});
check('zero/missing FPS clears time family',()=>{for(const f of [null,{...fps,fps:0},{...fps,fps:-1}]){const h=m.hudFromUniformSnapshot(view(f),now);assert.equal(h.values.frametime,null);assert.deepEqual(h.frameTimes,[])}});
check('unknown/wrong source, units proof, impossible timestamps rejected',()=>{for(const patch of [{frameTimeSource:'rtss'},{frametime:NaN},{frametime:-1},{frametime:0},{frametime:10001},{frameTimeTs:now+1},{frameTimeTs:now-6000},{pid:0},{frameTimeTs:0}]){const h=m.hudFromUniformSnapshot(view({...fps,...patch}),now);assert.equal(h.values.frametime,null);assert.deepEqual(h.frameTimes,[])}});
check('bounded 120 samples and latest point consistency',()=>{const f={...fps,frameTimes:Array(200).fill(fps.frametime)};assert.equal(m.presentedFrameTime(f).frameTimes.length,120);assert.deepEqual(m.presentedFrameTime({...f,frameTimes:[8,9]}).frameTimes,[])});
check('curve requires two contiguous positive valid samples, no bridging gaps',()=>{for(const t of [[],[8],[8,null,9],[0,0],[8,NaN,9]])assert.deepEqual(m.frameTimeCurve(t),[]);assert.equal(m.frameTimeCurve([8,9,null,10,11]).length,2)});
check('producer time expires independently of freshly repeated FPS envelope',()=>{const h=m.hudFromUniformSnapshot(view(fps),now);const aged=m.ageHudData(h,now+5000);assert.equal(m.hudValue(aged,'fps'),'117');assert.equal(m.hudValue(aged,'frametime'),'—');assert.deepEqual(aged.frameTimes,[])});
check('FPS dependency survives when only the curve is selected',()=>{const a=m.makeHudFixture(),b={...a,values:{...a.values,fps:null}};const fields=Object.fromEntries(m.HUD_METRICS.map(metric=>[metric.id,metric.id==='frametimeGraph']));assert.equal(m.sameHudData(a,b,fields),false)});
check('unified hub keeps optional actual frame fields through IPC normalization',()=>{const hub=m.createMonitorDataHub({now:()=>now,invoke:async()=>null,readFile:async()=>null,setTimer:()=>0,clearTimer:()=>{}});const packet={schema:1,available:true,session:21,relayEpoch:0,generation:1,seq:1,collectedAt:now,heartbeatAt:now,hwinfoOkAt:now,topActive:false,fpsActive:true,hwDown:false,top:null,fps:JSON.stringify(fps)};const v=hub.admitDisplayPublication(packet);assert(v?.fps);assert.equal(v.fps.frametime,8.1234);assert.deepEqual(v.fps.frameTimes,fps.frameTimes);hub.dispose?.()});
// Exact production native blocks, rather than a second parser implementation.
const generated=cp.execFileSync(process.execPath,['tools/monitor_memory_publication_selftest.mjs','--emit-source'],{cwd:root,env,windowsHide:true,encoding:'utf8',timeout:15000,maxBuffer:3e6});
assert.equal(generated.split('int main(').length,2);
const native=generated.slice(0,generated.indexOf('int main('))+'\n#include "'+path.join(root,'native/monitor_frame_output.h').replaceAll('\\','/')+'"\n'+`
static json publish(const NativeMonitorHw& hw,ymcc::monitorframe::Output& frameTimeHistory,uint32_t pid=77,unsigned long long birth=99){
 frameTimeHistory.bind(pid,birth);
 frameTimeHistory.hardware(hw.producerPollTime,hw.fps,hw.fps1,hw.gpuLoad,hw.packagePower,"test",hw.producerPollTime*1000ULL,hw.frametimeMs);
 return frameTimeHistory.packet(hw.producerPollTime*1000ULL);}
`+String.raw`
int main(int argc,char**argv){assert(argc==2);json cases=json::array();auto check=[&](const char*n,bool ok){cases.push_back({{"name",n},{"ok",ok}});};auto read=[](const std::vector<Row>&r){auto b=buffer(r);NativeMonitorHw h;bool unstable=false;assert(monitorParseHWiNFOView(b.data(),b.size(),h,unstable));return h;};
 {
  auto split=read({{"Framerate Presented (avg)","FPS",160,10},{"Framerate Presented (1% low)","FPS",80,10},{"Framerate Displayed (avg)","FPS",75,10},{"Framerate Displayed (1% low)","FPS",40,10},{"Framerate Displayed (1%)","FPS",49,10}});
  check("same-pass parser prefers Displayed (1%) and keeps the families separate",split.fps==160&&split.fps1==80&&split.displayedFps==75&&split.displayedFps1==49);
  ymcc::monitorframe::Output fallback;fallback.bind(77,99);constexpr uint64_t at=1700000000000ULL;
  fallback.hardware(at/1000,75,40,50,30,"fixture",at,-1,3000,true,true);auto rescue=fallback.packet(at);
  check("Displayed fallback retains its own FPS and LOW source tags",rescue["fps"]==75&&rescue["fpsSource"]=="hwinfo-displayed"&&rescue["fps1"]==40&&rescue["fps1Source"]=="hwinfo-displayed-1percent-low");
  fallback.hardware(at/1000+3,160,80,50,30,"fixture",at+3000,6.25,3000);auto primary=fallback.packet(at+3000);
  check("fresh Presented promotes above Displayed",primary["fps"]==160&&primary["fpsSource"]=="hwinfo-presented");
  const auto deadline=primary["fpsValidUntil"].get<uint64_t>();fallback.hardware(at/1000+6,75,40,50,30,"fixture",at+6000,-1,3000,true,true);
  const auto selected=fallback.packet(at+6000);
  check("fresh Displayed replaces the prior Presented receipt with its own proof",selected["fpsSource"]=="hwinfo-displayed"&&selected["fpsObservedAt"]==at+6000&&selected["fpsValidUntil"]>deadline);
  fallback.hardware(deadline/1000,75,40,50,30,"fixture",deadline,-1,3000,true,true);
  check("another fresh Displayed poll keeps its own source",fallback.packet(deadline)["fpsSource"]=="hwinfo-displayed");
 }
 auto h=read({{"Framerate Presented (avg)","FPS",117},{"Frame Time Presented (avg)","ms",8.1234}});check("current exact average in ms, never historical max/average",h.frametimeMs==8.1234);
 for(auto rows:std::vector<std::vector<Row>>{{{"Framerate Presented (avg)","FPS",117}},{ {"Framerate Presented (avg)","FPS",117},{"Frame Time Presented (avg)","FPS",8.5}},{{"Framerate Presented (avg)","FPS",117},{"Frame Time Presented (avg)","ms",0}},{{"Framerate Presented (avg)","FPS",117},{"Frame Time Presented (avg)","ms",-2}},{{"Framerate Presented (avg)","FPS",117},{"Frame Time Presented (avg)","ms",std::numeric_limits<double>::quiet_NaN()}},{{"Framerate Presented (avg)","FPS",117},{"Frame Time Presented (avg)","ms",10001}},{{"Frame Time Presented (avg)","ms",8.5}},{{"Framerate Presented (avg)","FPS",117,1},{"Frame Time Presented (avg)","ms",8.5,2}},{{"Framerate Presented (avg)","FPS",117},{"Frame Time Displayed (avg)","ms",8.5}}})check("missing/wrong units/nonfinite/different group/different stage",read(rows).frametimeMs<0);
 auto one=read({{"Framerate Presented (avg)","FPS",117,1},{"Framerate Presented (1% low)","FPS",89,2}});check("1 percent never borrowed from another sensor group",one.fps1<0);
 ymcc::monitorframe::Output history;auto p=publish(h,history);check("actual native packet preserves sampled value and proof",p["frametime"]==8.1234&&p["frameTimeSource"]=="hwinfo-presented-avg"&&p["frameTimeTs"]==1700000000000ULL&&p["frameTimes"].size()==1);

 for(int i=0;i<200;++i)p=publish(h,history);check("duplicate producer poll adds no repeated points",p["frameTimes"].size()==1);
 h.frametimeMs=8.2;p=publish(h,history);check("same poll updates latest coherent point",p["frameTimes"].size()==1&&p["frameTimes"].back()==8.2);
 for(int i=0;i<150;++i){++h.producerPollTime;h.frametimeMs=10+i*.01;p=publish(h,history);}check("history fixed 120 samples",p["frameTimes"].size()==120&&std::abs(p["frameTimes"][0].get<double>()-10.30)<1e-9);
 p=publish(h,history,78);check("game pid switch clears old history",p["frameTimes"].size()==1);++h.producerPollTime;p=publish(h,history,78);check("new game appends only new samples",p["frameTimes"].size()==2);p=publish(h,history,78,100);check("PID reuse detected by process creation",p["frameTimes"].size()==1);
 h.frametimeMs=-1;++h.producerPollTime;p=publish(h,history,78,100);check("single missing source retains real proof and history",p["frameTimes"].size()==1&&p["frameTimeTs"]==(h.producerPollTime-1)*1000ULL);
 ++h.producerPollTime;p=publish(h,history,78,100);check("second miss retains history",p["frameTimes"].size()==1);
 ++h.producerPollTime;p=publish(h,history,78,100);check("third miss keeps the genuine curve inside five seconds",p.contains("frameTimes"));
 ++h.producerPollTime;p=publish(h,history,78,100);check("fourth miss keeps the genuine curve inside five seconds",p.contains("frameTimes"));
 ++h.producerPollTime;p=publish(h,history,78,100);check("fifth second expires curve without renewed proof",!p.contains("frameTimes"));
 h.frametimeMs=8;p=publish(h,history,78,100);h.producerPollTime+=7;p=publish(h,history,78,100);check("producer gap clears old curve",p["frameTimes"].size()==1);--h.producerPollTime;p=publish(h,history,78,100);check("producer backwards resets",p["frameTimes"].size()==1);p=publish(h,history,0);check("no game cannot retain history",p.is_null());p=publish(h,history,78,0);check("unknown process identity has no history",p.is_null());
 auto zero=read({{"Framerate Presented (avg)","FPS",0},{"Frame Time Presented (avg)","ms",8}});
 check("fresh actual zero admitted for recognized game",monitorFpsPayloadAllowed(true,true,zero.producerPollTime,true,zero.fpsSensor,zero.fps));
 check("zero with absent sensor rejected",!monitorFpsPayloadAllowed(true,true,zero.producerPollTime,true,false,0));
 check("zero with stale producer rejected",!monitorFpsPayloadAllowed(true,true,zero.producerPollTime,false,true,0));
 check("zero with unreadable shared memory rejected",!monitorFpsPayloadAllowed(false,true,zero.producerPollTime,true,true,0));
 check("zero without producer time rejected",!monitorFpsPayloadAllowed(true,true,0,true,true,0));
 check("nonfinite/negative FPS rejected",!monitorFpsPayloadAllowed(true,true,1,true,true,std::numeric_limits<double>::infinity())&&!monitorFpsPayloadAllowed(true,true,1,true,true,-1));
 ymcc::monitorframe::Output zeroHistory;
 check("cold zero FPS does not publish a curve",publish(zero,zeroHistory).is_null());
 const auto previous=publish(h,zeroHistory);
 zero.producerPollTime=h.producerPollTime+1;
 p=publish(zero,zeroHistory);
 check("zero FPS keeps the last genuine curve only to its original deadline",
    p["fps"]==previous["fps"]&&p["frameTimes"]==previous["frameTimes"]&&
    p["frameTimeTs"]==previous["frameTimeTs"]&&p["fpsValidUntil"]==previous["fpsValidUntil"]&&
    p["frameTimeValidUntil"]==previous["frameTimeValidUntil"]&&
    zeroHistory.packet(previous["fpsValidUntil"].get<uint64_t>()).is_null());
 bool ok=std::all_of(cases.begin(),cases.end(),[](auto&c){return c["ok"]==true;});std::ofstream(argv[1])<<json{{"ok",ok},{"cases",cases}}.dump(2);std::cout<<"Native frame scenarios: "<<cases.size()<<" "<<(ok?"PASS":"FAIL")<<"\n";return ok?0:1;}
`;
fs.writeFileSync(path.join(out,'frame-native.cpp'),native);const cmd=path.join(out,'build-frame-native.cmd');
fs.writeFileSync(cmd,[
calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat'),
`cl /nologo /std:c++20 /utf-8 /EHsc /W4 "${out}/frame-native.cpp" /Fo"${out}/frame-native.obj" /Fe"${out}/frame-native.exe"`,
'if errorlevel 1 exit /b 1',
`"${out}/frame-native.exe" "${out}/NATIVE-FRAME-TIME.json"`,
'exit /b %errorlevel%'
].join(String.fromCharCode(13,10)));
cp.execFileSync('cmd.exe',['/d','/c',cmd],{cwd:out,env,windowsHide:true,stdio:'inherit',timeout:60000});
if(!requested){const linked=pinMonitorBuild(out,'frame-native');linked.releaseObject();linked.retire(false);}
const nativeResults=JSON.parse(fs.readFileSync(path.join(out,'NATIVE-FRAME-TIME.json'),'utf8'));
assert(nativeResults.ok&&nativeResults.cases.every(result=>result.ok));
if(process.argv.includes('--native-and-model-only')){
 console.log(JSON.stringify({ok:true,modelCases:results.length,nativeCases:nativeResults.cases.length,browserCases:0}));
} else {
const entry=`import {mountMonitorHud} from './src/bridge/monitorHudRenderer.ts';import {HUD_LAYOUTS,HUD_METRICS,makeHudFixture,normalizeMonitorOutput} from './src/bridge/monitorHudModel.ts';import {HUD_TIFA_UNDERLAY} from './src/bridge/monitorHudUnderlayDemo.ts';
let mount=mountMonitorHud(document.querySelector('#hud'),{preferences:normalizeMonitorOutput(),data:makeHudFixture()});window.__layouts=HUD_LAYOUTS.map(l=>l.value);
window.__set=(layout,scale,emphasis,hide,state)=>{if(window.__imageLayout!==layout){window.__imageLayout=layout;window.__imageNode=null;}const p=normalizeMonitorOutput({ymcc:{layout,scale,fpsEmphasis:emphasis,hideUnavailable:hide}});p.ymcc.underlay='custom';p.ymcc.underlayPreset='custom';p.ymcc.underlayImage=HUD_TIFA_UNDERLAY;for(const metric of HUD_METRICS)p.ymcc.fields[metric.id]=true;const d=makeHudFixture();d.source='fixture';if(state!=='live'){d.values.fps=null;d.values.fps1=null;d.values.frametime=null;d.frameTimes=state==='ghost'?[8,9,10]:[];}if(state==='one') {d.values.fps=117;d.frameTimes=[8];}d.values.fpsLimit=120;mount.update(p,d);};
window.__inspect=()=>{const fps=document.querySelector('[data-hud-metric="fps"] strong'),limit=document.querySelector('[data-hud-metric="fpsLimit"] .hud-number');return {fps:fps?.textContent,size:fps?parseFloat(getComputedStyle(fps).fontSize):null,weight:fps?getComputedStyle(fps).fontWeight:null,box:fps?.getBoundingClientRect().toJSON(),glyphWidth:(()=>{if(!fps)return null;const range=document.createRange();range.selectNodeContents(fps);return range.getBoundingClientRect().width})(),image:(()=>{const img=document.querySelector('.hud-image-underlay');if(!img)return null;const same=!window.__imageNode||window.__imageNode===img;window.__imageNode=img;return {same,rect:img.getBoundingClientRect().toJSON(),width:img.style.width,height:img.style.height,complete:img.complete}})(),limit:limit?.textContent,limitSize:limit?parseFloat(getComputedStyle(limit).fontSize):null,charts:document.querySelectorAll('[data-hud-metric="frametimeGraph"]').length,paths:document.querySelectorAll('.hud-chart polyline').length,group:!!document.querySelector('[data-hud-group="帧率"]'),hud:document.querySelector('[data-monitor-hud]').getBoundingClientRect().toJSON()};};`;
const built=await build({stdin:{contents:entry,loader:'ts',resolveDir:root},bundle:true,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},plugins:[monitorHudVuePlugin(root)],write:false});if(requested)fs.writeFileSync(path.join(out,'browser.js'),built.outputFiles[0].text);
const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/browser.js'?'text/javascript':'text/html');res.end(req.url==='/browser.js'?built.outputFiles[0].text:'<!doctype html><html><style>html,body{margin:0;background:#253041}#hud{width:1920px}</style><div id="hud"></div><script src="/browser.js"></script></html>')});await new Promise(r=>server.listen(0,'127.0.0.1',r));let browserRun;let count=0;
try{browserRun=await launchBootBrowser(workspaceChromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});const page=await browserRun.browser.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});const errors=[];page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>!!window.__set);const layouts=await page.evaluate(()=>window.__layouts);for(const layout of layouts)for(const scale of [1,1.4,2]){
 for(const hide of [false,true])for(const emphasis of [false,true])for(const state of ['missing','ghost','one']){await page.evaluate(v=>window.__set(...v),[layout,scale,emphasis,hide,state]);await page.waitForFunction(isTransparent=>{const el=document.querySelector('.hud-image-underlay'),hud=document.querySelector('[data-monitor-hud]');if(isTransparent)return !el;if(!el?.style.width||!el.style.height||!hud)return false;const a=el.getBoundingClientRect(),b=hud.getBoundingClientRect();return Math.abs(a.width-b.width)<=1&&Math.abs(a.height-b.height)<=1;},layout==='transparent',{timeout:1500});const v=await page.evaluate(()=>window.__inspect());if(state!=='one'){assert.equal(v.charts,0,`${layout}/${scale}/${state}: ghost/empty chart`);assert.equal(v.paths,0);assert.equal(v.fps,'FPS');assert.equal(v.group,true);}else{assert.equal(v.fps,'117');assert.equal(v.charts,0)}assert.match(v.limit,/^120/);if(state==='one')assert(v.limitSize<25);if(layout==='transparent'){assert.equal(v.image,null,'transparent template must not paint a background image');}else{assert(v.image?.same,'custom image unexpectedly reloaded');assert(v.image.width&&v.image.height,'no explicit resized image bounds');assert(Math.abs(v.image.rect.width-v.hud.width)<=1,'image width not following HUD');assert(Math.abs(v.image.rect.height-v.hud.height)<=1,'image height not following HUD');}++count;}
 await page.evaluate(v=>window.__set(...v),[layout,scale,false,false,'live']);await page.waitForTimeout(12);const regular=await page.evaluate(()=>window.__inspect());await page.evaluate(v=>window.__set(...v),[layout,scale,true,false,'live']);await page.waitForTimeout(12);const large=await page.evaluate(()=>window.__inspect());assert.equal(large.fps,'117');const ratio=large.size/regular.size;assert(layout==='singleRow'?Math.abs(ratio-1.78/1.42)<.02:layout==='honeycomb'?Math.abs(ratio-1/.55)<.02:ratio>2,`${layout}: emphasis failed ${large.size}/${regular.size}`);assert(large.paths>0);++count;
 }
 await page.evaluate(()=>window.__set('corner',2,true,false,'missing'));await page.waitForTimeout(50);if(requested)await page.screenshot({path:path.join(out,'no-game-200.png'),fullPage:true});await page.evaluate(()=>window.__set('corner',1.4,true,false,'live'));await page.waitForTimeout(50);if(requested)await page.screenshot({path:path.join(out,'sample-live-140.png'),fullPage:true});assert.deepEqual(errors,[]);results.push({name:'production Vue no-game/active transitions all templates and scales',ok:true,cases:count,layouts:layouts.length});}
finally{try{await browserRun?.close()}finally{await new Promise(r=>server.close(r))}fs.writeFileSync(path.join(out,'FRAME-TIME-REGRESSION.json'),monitorReportJson({ok:results.every(r=>r.ok),results,scope:'Extracted production native parser/publisher, actual Vue/CSS, synthetic inputs. No live game acceptance.'}),{flag:'wx'});}
console.log(JSON.stringify({ok:true,modelCases:results.length-1,browserCases:count,out},null,2));
}

});
