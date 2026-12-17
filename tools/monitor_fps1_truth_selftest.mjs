// Exact-statistic selection, real producer deadlines and real Vue geometry.
// Optional native-hw-before.jsonl replays recorded sole-publisher reads; the
// semantic/expiry/geometry regressions also run without that local evidence.
import fs from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createServer} from 'node:http';import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {launchBootBrowser,workspaceChromium} from './boot_modes_fixture/harness.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {monitorReplay} from './fixtures/monitor_recovery_input.mjs';
import {pinMonitorBuild} from './fixtures/baseline_build_storage.mjs';
const root=process.cwd(),requested=process.env.YMCC_FPS1_OUT;


await withBrowserFixtureOutput(requested,async out=>{
const rows=monitorReplay('low',out,process.env.YMCC_FPS1_REPLAY);
const {vc,env}=monitorWorkspaceMsvc(out),checks=[],{build}=createRequire(path.join(root,'package.json'))('esbuild');
const options={cwd:out,windowsHide:true,env,encoding:'utf8',timeout:45000,maxBuffer:3e6};
const generated=cp.execFileSync(process.execPath,['tools/monitor_memory_publication_selftest.mjs','--emit-source'],{...options,cwd:root});
const parts=generated.split('int main(int argc,char**argv)');
assert.equal(parts.length,2);
const base=parts[0];
const native=String.raw`
#include "monitor_frame_output.h"
int main(int argc,char**argv){assert(argc==3);json cases=json::array();auto check=[&](const char*n,bool ok){cases.push_back({{"name",n},{"ok",ok}});};
 auto read=[](const std::vector<Row>&r){auto b=buffer(r);NativeMonitorHw h;bool u=false;assert(monitorParseHWiNFOView(b.data(),b.size(),h,u));return h;};
 auto h=read({{"Framerate Presented (avg)","FPS",160,10},{"Framerate Presented (1%)","FPS",152,10},{"Framerate Presented (1% low)","FPS",149.7,10},{"Framerate Presented (0.1% low)","FPS",147,10},{"Framerate Displayed (1% low)","FPS",159.2,10},{"Framerate Displayed (0.1% low)","FPS",159.1,10}});check("Explicit Presented 1% wins over older LOW, Displayed and 0.1% rows",h.fps1==152);
 h=read({{"Framerate Presented (1% low)","FPS",88,10},{"Framerate Presented (avg)","FPS",120,10}});check("true low before average is retained",h.fps1==88);
 h=read({{"Framerate Presented (avg)","FPS",120,10},{"Framerate Presented (1%)","FPS",80,10}});check("Explicit Presented 1% is accepted on its own",h.fps1==80);
 h=read({{"Framerate Presented (avg)","FPS",120,10},{"Framerate 0.1% Low","FPS",5,10}});check("0.1% substring is rejected",h.fps1<0);
 h=read({{"Framerate Presented (avg)","FPS",120,10},{"Framerate Presented (1% low)","FPS",70,9}});check("cross-slot low is rejected",h.fps1<0);
 h=read({{"Framerate Presented (avg)","FPS",120,10},{"Framerate Presented (1% low)","FPS",0,10}});check("real zero stays real zero",h.fps1==0);
 h=read({{"Framerate Presented (avg)","FPS",120,10},{"Framerate Presented (1% low)","FPS",72,10},{"Framerate Presented (1%)","FPS",85,9}});
 check("Explicit 1% on a different slot cannot displace same-slot fallback",h.fps1==72);
 std::ifstream in(argv[2]);std::string line;unsigned replayed=0;while(std::getline(in,line)){if(line.empty())continue;const auto frame=json::parse(line);std::vector<std::string>names,units;std::vector<Row> rows;for(const auto&r:frame["rows"]){names.push_back(r["label"]);units.push_back(r["unit"]);}size_t i=0;double expected=-1,preferred=-1;for(const auto&r:frame["rows"]){rows.push_back({names[i].c_str(),units[i].c_str(),r["current"].get<double>(),r["slot"].get<uint32_t>()});if(r["label"]=="Framerate Presented (1%)"&&r["slot"]==frame["fpsSlot"])preferred=r["current"];if(r["label"]=="Framerate Presented (1% low)"&&r["slot"]==frame["fpsSlot"])expected=r["current"];++i;}h=read(rows);check("recorded rows select explicit Presented 1% or same-slot LOW fallback",h.fps1==(preferred>=0?preferred:expected));++replayed;}
 using namespace ymcc::monitorframe;Output o;const uint64_t now=1700000000000ULL;o.bind(77,99);o.hardware(now/1000,120,88,20,30,"game",now+1500,8.3,3000);auto p=o.packet(now+3500);check("3-second producer remains valid through its next scheduled poll",p["fps1"]==88&&p["fps1ValidUntil"]==now+6000);
 o.hardware(now/1000+3,120,-1,20,30,"game",now+3500,8.3,3000);p=o.packet(now+3500);check("one missing LOW retains the last genuine proof without extending it",p["fps1"]==88&&p["fps1ObservedAt"]==now&&p["fps1ValidUntil"]==now+6000);
 o.hardware(now/1000+3,120,-1,20,30,"game",now+4000,8.3,3000);p=o.packet(now+5999);check("same producer poll cannot renew validity",p["fps1ValidUntil"]==now+6000&&p["fps1"]==88);p=o.packet(now+6000);check("stalled LOW expires while newer HWiNFO FPS continues",p["fps1"]==-1);
 o.hardware(now/1000+6,120,-1,20,30,"game",now+6000,8.3,3000);p=o.packet(now+6000);check("expired low stays missing while newer FPS continues",p["fps1"]==-1&&p["fps1ObservedAt"]==now&&p["fps1ValidUntil"]==now+6000);
 o.hardware(now/1000+6,120,0,20,30,"game",now+6000,8.3,3000);p=o.packet(now+6000);check("valid zero is preserved in native packet",p["fps1"]==0);
 o.bind(78,100);check("new process cannot inherit previous low",o.packet(now+6100).is_null());bool ok=true;for(const auto&c:cases)ok=ok&&c["ok"].get<bool>();std::ofstream(argv[1])<<json{{"ok",ok},{"cases",cases},{"replayed",replayed},{"scope","Production parser/Output; recorded existing YMCC reads replayed, no extra live sensor acquisition"}}.dump(2);return ok?0:1;}
`.replaceAll('${ROOT}',root.replaceAll('\\','/'));
const name='fps1-native',cpp=path.join(out,name+'.cpp'),exe=path.join(out,name+'.exe'),obj=path.join(out,name+'.obj');
fs.writeFileSync(cpp,base+native,{flag:'wx'});
const compile=cp.spawnSync(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/I'+path.join(root,'native'),'/I'+path.join(root,'deps/json'),cpp,'/Fo'+obj,'/Fe'+exe],options);
assert.ifError(compile.error);
if(compile.status!==0)throw Error(compile.stdout+compile.stderr);
const linked=pinMonitorBuild(out,name);
linked.releaseObject();
const receipt=path.join(out,'FPS1-NATIVE.json');
const run=cp.spawnSync(exe,[receipt,rows??path.join(out,'absent.jsonl')],options);
assert.ifError(run.error);
linked.retire(false);
const result=JSON.parse(fs.readFileSync(receipt));
assert.equal(result.replayed,rows?fs.readFileSync(rows,'utf8').split(/\r?\n/).filter(Boolean).length:0);
assert(result.ok&&run.status===0,JSON.stringify(result.cases.filter(c=>!c.ok)));
const model=await build({stdin:{contents:"export * from './src/bridge/monitorHudModel.ts';export * from './src/bridge/monitorHudFreshness.ts';export * from './src/bridge/monitorFrameTime.ts';export * from './src/bridge/monitorData.ts';",resolveDir:root,loader:'ts'},bundle:true,platform:'node',format:'esm',write:false});fs.writeFileSync(out+'/fps1-model.mjs',model.outputFiles[0].text);const m=await import('file:///'+out.replaceAll('\\','/')+'/fps1-model.mjs');const now=1700000000000;
const proof={ts:now+3500,fps:120,fps1:88,pid:77,processCreated:'99',fpsSource:'hwinfo-presented',fpsObservedAt:now+3500,fps1Source:'hwinfo-presented-1percent-low',fps1ObservedAt:now,fps1ValidUntil:now+5000,fps1PollPeriodMs:3000};
for(const [name,packet,at,expected] of [['normal producer interval',proof,now+3500,true],['expired producer',{...proof,ts:now+5000},now+5000,false],['real zero',{...proof,fps1:0},now+3500,true],['missing value',{...proof,fps1:-1},now+3500,false],['fake renewed deadline',{...proof,fps1ValidUntil:now+5500},now+3500,false]]){assert.equal(m.fps1DisplayFresh(packet,at,false),expected);checks.push(name);}
assert.equal(m.fps1DisplayFresh(proof,now+4999,true),true);assert.equal(m.fps1DisplayFresh({...proof,ts:now+5000},now+5000,true),false);const currentProof={...proof,fps1ValidUntil:now+6000};assert(m.fps1DisplayFresh(currentProof,now+5999,false));assert(!m.fps1DisplayFresh(currentProof,now+6000,false));checks.push('current three-second cadence expires at six seconds');checks.push('temporary hardware health failure respects display proof but never renews it');
const data=m.hudFromUniformSnapshot({hwDown:false,fps:proof,collectedAt:now+3500},now+3500);assert.equal(data.values.fps1,88);assert.equal(data.freshUntil.fps1,now+5000);assert.equal(m.ageHudData(data,now+5000).values.fps1,null);assert.equal(m.ageHudData(data,now+5000).values.fps,120);checks.push('independent low expires while fresh HWiNFO FPS lives');
for(const raw of [null,undefined,'88',0,88]){const hub=m.createMonitorDataHub({now:()=>now+3500,invoke:async()=>null,readTextFile:async()=>'',setTimer:()=>1,clearTimer:()=>{}});const packet={schema:1,available:true,session:1,relayEpoch:0,generation:1,seq:1,collectedAt:now+3500,heartbeatAt:now+3500,hwinfoOkAt:now+3500,topActive:false,fpsActive:true,hwDown:false,fps:JSON.stringify({...proof,fps1:raw})};const view=hub.admitDisplayPublication(packet);assert.equal(view.fps.fps1,typeof raw==='number'?raw:-1);checks.push('strict admission '+String(raw));}
const entry=`import {mountMonitorHud} from './src/bridge/monitorHudRenderer.ts';import {HUD_LAYOUTS,makeHudFixture,normalizeMonitorOutput} from './src/bridge/monitorHudModel.ts';const d=makeHudFixture();let p=normalizeMonitorOutput();const hud=mountMonitorHud(document.querySelector('#hud'),{preferences:p,data:d});window.__layouts=HUD_LAYOUTS.map(v=>v.value);window.__set=(layout,scale)=>{p=normalizeMonitorOutput({ymcc:{layout,scale,fpsEmphasis:true,hideUnavailable:true}});p.ymcc.fields.fps1=true;hud.update(p,d)};window.__value=fps1=>hud.update(p,{...d,values:{...d.values,fps1}});window.__shape=()=>{const panel=document.querySelector('[data-monitor-hud]'),low=panel.querySelector('[data-hud-metric="fps1"]'),value=low.querySelector('.hud-fps-low-value');const r=panel.getBoundingClientRect(),v=value.getBoundingClientRect();return {width:r.width,height:r.height,valueWidth:v.width,text:value.textContent,low:!!low}};`;
const built=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,platform:'browser',format:'iife',alias:{'@':root+'/src'},plugins:[monitorHudVuePlugin(root)],write:false});const html='<meta charset="utf-8"><style>body{margin:0}#hud{width:1920px}</style><div id="hud"></div><script>'+built.outputFiles[0].text.replaceAll('</script','<'+String.fromCharCode(92)+'/script')+'</script>';const server=createServer((q,r)=>{r.setHeader('Content-Type','text/html;charset=utf-8');r.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));let session,browser,count=0;
try{session=await launchBootBrowser(workspaceChromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});browser=session.browser;const page=await browser.newPage({viewport:{width:1920,height:1080}});await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.__shape);for(const layout of await page.evaluate(()=>window.__layouts))for(const scale of [1,2]){await page.evaluate(v=>window.__set(...v),[layout,scale]);await page.evaluate(()=>window.__value(999));await page.evaluate(async()=>{await document.fonts.ready;for(let i=0;i<4;i++)await new Promise(requestAnimationFrame)});const baseline=await page.evaluate(()=>window.__shape());for(const value of [0,1,5,9,12,99,100,120,159,999]){await page.evaluate(n=>window.__value(n),value);await page.evaluate(()=>new Promise(requestAnimationFrame));const v=await page.evaluate(()=>window.__shape());assert.equal(v.text,String(value));for(const k of ['width','height','valueWidth'])assert(Math.abs(v[k]-baseline[k])<.05,JSON.stringify({layout,scale,value,k,baseline,v}));++count;}}}finally{try{await session?.close()}finally{await new Promise(r=>server.close(r))}}
fs.writeFileSync(out+'/FPS1-TRUTH.json',JSON.stringify({ok:true,checks,geometryTransitions:count,scope:'Production parser/publication + model + shared Vue; live-row replay is not a new game measurement'},null,2));console.log('FPS1 truth PASS',checks.length,count,result.replayed);
});
