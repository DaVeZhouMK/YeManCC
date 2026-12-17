// Independent game-lifetime contracts; current production Output, no real reads.
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import fs from 'node:fs';import path from 'node:path';import cp from 'node:child_process';import assert from 'node:assert/strict';
import {resolveHwinfoInput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';

const root=process.cwd();
const requestedOutput=process.env.YMCC_MONITOR_RECHECK_OUT;
const requestedHeader=process.env.YMCC_MONITOR_FRAME_HEADER;
const header=resolveHwinfoInput(requestedHeader||'native/monitor_frame_output.h');
if(!requestedHeader)assert(fs.readFileSync('native/main.cpp','utf8').includes('frameOutput.bind(game.pid,game.processCreated,nowMs);'),'Production publisher must provide its actual selection timestamp');
const artifacts=['game-lifetime.cpp','build-game-lifetime.cmd','game-lifetime.obj','game-lifetime.exe','GAME-LIFETIME-RESULT.json','GAME-LIFETIME-BUILD.log'];
withHwinfoFixtureOutput(requestedOutput,'game-lifetime',(out,env)=>{
  // Keep inherited compiler flags from changing the build or its output paths.
  for(const name of Object.keys(env)){
    if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(name))delete env[name];
  }
  assert(![out,header].some(value=>value.includes('%')),'Percent signs are unsupported in build paths');
  for(const name of artifacts){
    assert(!fs.lstatSync(path.join(out,name),{throwIfNoEntry:false}),`Output artifact already exists: ${name}`);
  }
  const code=`#define NOMINMAX\n#include <windows.h>\n#include <cassert>\n#include <fstream>\n#include <iostream>\n#include "${root.replaceAll('\\','/')}/deps/json/json.hpp"\nusing json=nlohmann::json;\n#include "${header.replaceAll('\\','/')}"\nusing ymcc::monitorframe::Output;\ntemplate<class T>void bindAt(T&o,unsigned long long pid,unsigned long long birth,unsigned long long now){if constexpr(requires{o.bind(pid,birth,now);})o.bind(pid,birth,now);else o.bind(pid,birth);}\nint main(int argc,char**argv){assert(argc==2);const unsigned long long t=1700000000000ULL,epoch=116444736000000000ULL;const auto born=[&](unsigned long long at){return epoch+at*10000ULL;};json cases=json::array();auto check=[&](const char*name,bool ok){cases.push_back({{"name",name},{"ok",ok}});};
 {Output o;bindAt(o,11,born(t-10000),t-1000);o.hardware(t/1000,120,80,10,25,"A",t,8.3,1000);check("Initial current observation belongs to A",!o.packet(t).is_null());bindAt(o,22,born(t-20000),t+1500);o.hardware(t/1000,120,80,10,25,"B",t+1500,8.3,1000);check("Switch A to an already running B cannot relabel the pre-switch HWiNFO poll",o.packet(t+1500).is_null());o.hardware(t/1000+2,90,60,20,30,"B",t+2100,11.1,1000);auto p=o.packet(t+2100);check("Post-switch genuine producer poll admits B with its own LOW/history",!p.is_null()&&p["pid"]==22&&p["fps"]==90&&p["fps1"]==60&&p["frameTimes"].size()==1);}
 // Simulate the reported first-use-only symptom with an explicit target gap.
 for(bool restart : {false,true}){
  Output o;
  const auto initial=born(t-10000);
  bindAt(o,11,initial,t-1000);
  o.hardware(t/1000,120,80,10,25,"A",t,8.3,1000);
  bool cleared=!o.packet(t).is_null();
  for(unsigned i=1;i<=12;i++){
   bindAt(o,0,0,t+i*1000);
   cleared=cleared&&o.packet(t+i*1000).is_null();
  }
  check(restart?"PID reuse: twelve no-target samples retire previous frames":"Same game: twelve no-target samples retire previous frames",cleared);
  const auto birth=restart?born(t+12000):initial;
  bindAt(o,11,birth,t+12500);
  o.hardware(t/1000+12,120,80,10,25,"A",t+12600,8.3,1000);
  const bool staleRejected=o.packet(t+12600).is_null();
  bindAt(o,11,birth,t+13100);
  o.hardware(t/1000+13,72,50,10,25,"A",t+13100,13.9,1000);
  const auto fresh=o.packet(t+13100);
  check(restart?"Reused PID recovers on first eligible new frame":"Same game reacquires on first eligible new frame",
   staleRejected&&!fresh.is_null()&&fresh["pid"]==11&&fresh["processCreated"]==std::to_string(birth)&&
   fresh["fps"]==72&&fresh["fps1"]==50&&fresh["frameTimes"].size()==1);
 }
 {Output o;bindAt(o,11,born(t-10000),t-1000);o.hardware(t/1000,120,80,10,25,"A",t,8.3,1000);bindAt(o,0,0,t+500);bindAt(o,22,born(t-20000),t+1500);o.hardware(t/1000,120,80,10,25,"B",t+1500,8.3,1000);check("A to no target to B cannot resurrect the old poll",o.packet(t+1500).is_null());}
 {Output o;bindAt(o,11,born(t-10000),t-1000);o.hardware(t/1000,120,80,10,25,"A",t,8.3,1000);bindAt(o,11,born(t+500),t+1500);o.hardware(t/1000,120,80,10,25,"reused PID",t+1500,8.3,1000);check("Reused PID cannot inherit a reading preceding its new process lifetime",o.packet(t+1500).is_null());}
 {Output o;bindAt(o,22,born(t-10000),t+1500);o.hardware(t/1000+1,120,80,10,25,"cold start",t+1600,8.3,1000);check("Cold binding rejects a poll from before this target was selected",o.packet(t+1600).is_null());o.hardware(t/1000+2,120,80,10,25,"cold start",t+2100,8.3,1000);check("Cold binding recovers on the next genuine poll",!o.packet(t+2100).is_null());}
 {Output o;bindAt(o,11,born(t-10000),t-1000);o.hardware(t/1000,120,80,10,25,"A",t,8.3,1000);for(unsigned n=1;n<=3;++n){bindAt(o,11,born(t-10000),t+n*1000);o.hardware(t/1000,120,80,10,25,"A",t+n*1000,8.3,1000);}check("Same target rereads remain valid within the original deadline",!o.packet(t+3000).is_null());check("Repeated transport does not renew the measurement deadline",o.packet(t+5000).is_null());}
 {Output o;bindAt(o,11,born(t-10000),t-1000);o.hardware(t/1000+3,90,60,20,30,"A",t+3000,11.1,1000);o.hardware(t/1000+2,120,80,10,25,"A",t+3500,8.3,1000);auto p=o.packet(t+3500);check("Older HWiNFO measurement inside a newer envelope cannot roll back FPS/LOW/history",!p.is_null()&&p["fps"]==90&&p["fps1"]==60&&p["fpsObservedAt"]==t+3000);}
 // Historical headers still exercise their original RTSS contract. The active
 // header only accepts HWiNFO frames, so exercise its selection-time boundary.
 [&]<class FrameOutput>(){
  if constexpr(requires(FrameOutput& o){o.observeRtss({true,8.3,120,t});}){
   {FrameOutput o;bindAt(o,22,born(t-10000),t+1500);o.observeRtss({true,8.3,120,t+1400});check("A late RTSS observation from before binding is not accepted for the new target",o.packet(t+1500).is_null());o.observeRtss({true,8.4,119,t+1600});check("Current per-process RTSS observation can admit the new target immediately",!o.packet(t+1600).is_null());}
   {FrameOutput o;bindAt(o,11,born(t-10000),t-1000);o.observeRtss({true,11.1,90,t+3000});o.observeRtss({true,8.3,120,t+2000});auto p=o.packet(t+3500);check("Older RTSS observation cannot replace newer current-process FPS/history",!p.is_null()&&p["fps"]==90&&p["fpsObservedAt"]==t+3000&&p["frametime"]==11.1);}
  }else{
   FrameOutput o;
   bindAt(o,22,born(t-10000),t+2000);
   o.hardware(t/1000+2,120,80,10,25,"at selection",t+2000,8.3,1000);
   check("HWiNFO poll at the exact selection boundary is ineligible",o.packet(t+2000).is_null());
   o.hardware(t/1000+3,90,60,20,30,"after selection",t+3000,11.1,1000);
   const auto p=o.packet(t+3000);
   check("First strictly newer poll carries the new target and its own FPS proof",!p.is_null()&&p["pid"]==22&&p["fpsSource"]=="hwinfo-presented"&&p["fpsObservedAt"]==t+3000);
  }
 }.template operator()<Output>();
 bool ok=true;for(const auto&c:cases)if(c["ok"]!=true)ok=false;std::ofstream(argv[1])<<json({{"ok",ok},{"cases",cases},{"scope","Actual native Output with explicit process lifetimes, selection times and cached measurements; no sensor/process APIs called."}}).dump(2);std::cout<<"Game lifetime contracts "<<(ok?"PASS":"FAIL")<<": "<<cases.size()<<" cases\\n";return ok?0:2;}
`;
  fs.writeFileSync(out+'/game-lifetime.cpp',code,{flag:'wx'});
  fs.writeFileSync(out+'/build-game-lifetime.cmd',calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+`cl /nologo /std:c++20 /utf-8 /EHsc /W4 /I"${root}/native" "${out}/game-lifetime.cpp" /Fo"${out}/game-lifetime.obj" /Fe"${out}/game-lifetime.exe"\r\nif errorlevel 1 exit /b 1\r\n"${out}/game-lifetime.exe" "${out}/GAME-LIFETIME-RESULT.json"\r\nexit /b %errorlevel%\r\n`,{flag:'wx'});
  const run=cp.spawnSync(process.env.ComSpec||'cmd.exe',['/d','/c','build-game-lifetime.cmd'],{
    cwd:out,env,encoding:'utf8',windowsHide:true,timeout:60000,
  });
  const log=(run.stdout||'')+(run.stderr||'');
  fs.writeFileSync(path.join(out,'GAME-LIFETIME-BUILD.log'),log,{flag:'wx'});
  if(run.error)throw run.error;
  const resultFile=path.join(out,'GAME-LIFETIME-RESULT.json');
  if(!fs.existsSync(resultFile))throw Error(log);
  const result=JSON.parse(fs.readFileSync(resultFile,'utf8'));
  for(const item of result.cases)console.log(item.ok?'PASS':'FAIL',item.name);
  if(!result.ok||run.status!==0)process.exitCode=2;
});
