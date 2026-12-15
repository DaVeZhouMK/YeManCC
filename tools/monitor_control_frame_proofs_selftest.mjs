// Actual native Output -> actual uniform hub -> actual control/status projection.
// Native Output receives synthetic HWiNFO observations.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const selector=process.argv[2];
assert(process.argv.length<=3 && [undefined,'--before-only','--current-only'].includes(selector));
const currentOnly=selector==='--current-only', beforeOnly=selector==='--before-only';
const root=process.cwd().replaceAll('\\','/');
const explicit=process.env.YMCC_CONTROL_FRAME_PROOF_OUT;
const historical=path.resolve(explicit||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/control-frame-proofs-20261017');
async function runFixture(evidence){
 const baseline=path.join(historical,'before/src/bridge/autofloat.ts');
 if(!currentOnly)fs.accessSync(baseline,fs.constants.R_OK);
 const receipt=evidence&&path.join(evidence,'CONTROL-FRAME-RESULT.json');
 if(receipt)assert(!fs.existsSync(receipt),'Control frame result already exists');
 return withHwinfoFixtureOutput(null,'control-frame',async(out,env)=>{
 for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
 env.VSCMD_SKIP_SENDTELEMETRY='1';
 const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
 const previous=new Map(keys.map(key=>[key,process.env[key]]));
 for(const key of keys)process.env[key]=out;
 const {build,stop}=createRequire(root+'/package.json')('esbuild');
 const pins={},results={};
 try {
const native=String.raw`
#include <cassert>
#include <fstream>
#include "ROOT/deps/json/json.hpp"
using json=nlohmann::json;
#include "ROOT/native/monitor_frame_output.h"
using namespace ymcc::monitorframe;
int main(int argc,char**argv){assert(argc==2);constexpr std::uint64_t T=1700000000000ULL;json rows=json::array();
auto save=[&](const char*name,Output&o,std::uint64_t emit,std::uint64_t read,bool down=false){auto p=o.packet(emit);assert(p.is_object());rows.push_back({{"name",name},{"emittedAt",emit},{"readAt",read},{"down",down},{"packet",p}});};
for(unsigned period:{1000,3000,10000}){const auto life=hardwareLifetimeMs(period);Output o;o.bind(2077,99,T-10000);o.hardware(T/1000,180,101,95,30,"Cyberpunk2077.exe",T,5.555,period);o.hardware(T/1000+3,180,-1,95,30,"Cyberpunk2077.exe",T+3000,5.555,period);auto p=o.packet(T+life-1);assert(p["fps1"]==101&&p["fps1ValidUntil"]==T+life&&p["fpsValidUntil"]==T+3000+life);std::string name="native-low-expires-period-"+std::to_string(period);save(name.c_str(),o,T+life-1,T+life+500);o.hardware(T/1000+3,180,-1,95,30,"Cyberpunk2077.exe",T+6000,5.555,period);name="native-main-expires-period-"+std::to_string(period);save(name.c_str(),o,T+3000+life-1,T+3000+life+500);}
{Output o;o.bind(2077,99,T-10000);o.hardware(T/1000,180,101,95,30,"Cyberpunk2077.exe",T,5.555,3000);save("native-fresh",o,T+1000,T+1500);save("native-hardware-down",o,T+1000,T+1500,true);o.hardware(T/1000+3,180,0,95,30,"Cyberpunk2077.exe",T+3000,5.555,3000);save("native-real-zero-low",o,T+3500,T+3500);}
${currentOnly ? String.raw`
{
 Output o;
 o.bind(2077,99,T-10000);
 o.hardware(T/1000,180,101,95,30,"Cyberpunk2077.exe",T,5.555,3000);
 o.hardware(T/1000+3,185,-1,95,30,"Cyberpunk2077.exe",T+3000,5.4,3000);
 save("native-presented-fresh-low-fresh",o,T+3500,T+3500);
 save("native-presented-fresh-low-expired",o,T+6500,T+6500);
 o.hardware(T/1000+9,160,70,95,30,"Cyberpunk2077.exe",T+9000,-1,3000,true,true);
 save("native-displayed-hud-fallback",o,T+9100,T+9100);
}
` : String.raw`{Output o;o.bind(2077,99,T-10000);o.hardware(T/1000,180,101,95,30,"Cyberpunk2077.exe",T,5.555,3000);assert(o.observeRtss({true,10,100,T+5001}));save("native-rtss-rescue-expired-low",o,T+5500,T+6000);save("native-rtss-rescue-hardware-down",o,T+5500,T+6000,true);o.hardware(T/1000+6,0,111,95,30,"Cyberpunk2077.exe",T+6000,-1,3000);save("native-rtss-main-newer-hw-low",o,T+6100,T+6500);}`}
std::ofstream(argv[1])<<rows.dump(2);return 0;}
`;
fs.writeFileSync(out+'/native-fixtures.cpp',native.replaceAll('ROOT',root));const bat=out+'/build-native.cmd';fs.writeFileSync(bat,`@echo off\r\ncall "C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat" >nul\r\ncl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 "${out}/native-fixtures.cpp" /Fo"${out}/native-fixtures.obj" /Fe"${out}/native-fixtures.exe"\r\nif errorlevel 1 exit /b %errorlevel%\r\n"${out}/native-fixtures.exe" "${out}/NATIVE-PACKETS.json"\r\nexit /b %errorlevel%\r\n`.replaceAll('\\r\\n','\r\n'));const run=spawnSync(process.env.ComSpec||'cmd.exe',['/d','/s','/c','""'+bat+'""'],{cwd:out,env,windowsHide:true,windowsVerbatimArguments:true,encoding:'utf8',timeout:60000,maxBuffer:2e6});fs.writeFileSync(out+'/NATIVE-RUN.log',(run.stdout||'')+(run.stderr||''));assert.equal(run.status,0,run.stdout+run.stderr);const recordings=JSON.parse(fs.readFileSync(out+'/NATIVE-PACKETS.json','utf8'));assert.equal(recordings.length,12);
const section=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i);assert(i>=0&&j>i);return s.slice(i,j);};
async function load(side){const text=fs.readFileSync(side==='before'?baseline:'src/bridge/autofloat.ts','utf8'),status=section(text,'function statusFromSnapshot(','// ── HWiNFO 状态观察');pins[side]={autofloatSha256:crypto.createHash('sha256').update(text).digest('hex')};const contents=`import {fpsHardwareProofFresh} from './src/bridge/monitorFpsHardware';import {monitorProofFresh} from './src/bridge/monitorSnapshotSignals';import {displayedFramerateForControl} from './src/bridge/monitorControlFramerate';import {fpsDisplayFresh,fps1DisplayFresh} from './src/bridge/monitorFrameTime';export {createMonitorDataHub} from './src/bridge/monitorData';export {hudFromUniformSnapshot} from './src/bridge/monitorHudModel';export {defaultContinuousBank,automaticCpuControls,stepContinuousFloat} from './src/bridge/performanceControls';type MonitorSnapshotView=any;type FloatStatus=any;${status}\nexport {statusFromSnapshot};`;
let io=0;const plugin={name:'inert-native-transport',setup(b){const mocks={'./ipc':'export async function invoke(){globalThis.__controlFrameUnexpectedIo++;throw Error("Unexpected IPC")}export function on(){return()=>{}}','./api':'export const fs={readTextFile:async()=>{globalThis.__controlFrameUnexpectedIo++;throw Error("Unexpected file read")}}','./monitorAppliedTdp':'export function advanceMonitorTdpDisplay(){}export function subscribeMonitorTdpState(){return()=>{}}'};b.onResolve({filter:/^\.\//},a=>a.path in mocks?{path:a.path,namespace:'inert'}:undefined);b.onLoad({filter:/.*/,namespace:'inert'},a=>({contents:mocks[a.path],loader:'ts'}));}};const built=await build({stdin:{contents,resolveDir:root,loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',plugins:[plugin]});const file=out+'/'+side+'-consumer.mjs';fs.writeFileSync(file,built.outputFiles[0].text);return import(pathToFileURL(file).href+'?'+Date.now());}
const T=1700000000000;
const envelope=(fps,emittedAt,down=false)=>({schema:1,available:true,session:1,relayEpoch:0,generation:1,seq:1,collectedAt:emittedAt,heartbeatAt:emittedAt,hwinfoOkAt:down?0:emittedAt,topActive:false,fpsActive:true,hwDown:down,top:null,fps:JSON.stringify(fps)});
if(currentOnly){
 const m=await load('after');
 results.after=runCurrentControl(m,recordings,T,envelope);
 console.log(JSON.stringify({ok:true,checks:results.after.cases.length,nativePackets:recordings.length,unexpectedIo:0,baselineStatus:'NOT_RUN'}));
}else{
for(const side of beforeOnly?['before']:['before','after']){const m=await load(side),cases=[],observations=[],originalNow=Date.now;let clock=T;Date.now=()=>clock;globalThis.__controlFrameUnexpectedIo=0;
try{const admit=(p,emitted=clock,down=false)=>{const h=m.createMonitorDataHub({now:()=>clock,invoke:async()=>{globalThis.__controlFrameUnexpectedIo++;throw Error('Unexpected IPC')},readTextFile:async()=>{globalThis.__controlFrameUnexpectedIo++;throw Error('Unexpected file')},setTimer:()=>{globalThis.__controlFrameUnexpectedIo++;return 1},clearTimer:()=>{}});const v=h.admitDisplayPublication(envelope(p,emitted,down));assert(v&&v.fps);return v;};
for(const row of recordings){clock=row.readAt;const v=admit(row.packet,row.emittedAt,row.down),beforeRead=JSON.stringify(v),status=m.statusFromSnapshot(v),hud=m.hudFromUniformSnapshot(v,clock,null,false);assert.equal(JSON.stringify(v),beforeRead,"consumer must not mutate the shared source");let next=null;if(status){const bank=m.defaultContinuousBank('ac');bank.tdp=bank.tdpCeiling=30;bank.auto.saving='small';const cpu=m.automaticCpuControls(bank);const state={watts:30,frequencyMHz:cpu.maxMHz,aggressiveness:cpu.aggressiveness,stable:2,lastDown:0,recoverUntil:0};next=m.stepContinuousFloat(bank,state,{now:clock,fps:status.fps,low:status.fps1,target:60,minimum:6,cpuBusy:0});}
const lowExpired=row.name.includes('low-expires')||row.name.includes('rescue-expired-low')||row.name.includes('rescue-hardware-down');const mainExpired=row.name.includes('main-expires')||row.name==='native-hardware-down';if(side==='after'){if(mainExpired)assert.equal(status?.idle,true);else{assert(status&&!status.idle);assert.equal(status.fps,row.packet.fps);if(lowExpired){assert.equal(status.fps1,-1);assert.equal(next.watts,30);assert.equal(next.stable,0);}else{assert.equal(status.fps1,row.packet.fps1);if(row.packet.fps1>0)assert(next.watts<30);}}}observations.push({name:row.name,raw:row.packet,status,hudLow:hud.values.fps1,next});cases.push(row.name);}
const base={ts:T,fps:180,fps1:101,gpu:95,packagePower:30,game:'Cyberpunk2077.exe',pid:2077,processCreated:'99',fpsSource:'hwinfo-presented',fpsObservedAt:T,fpsValidUntil:T+5000,fpsPollPeriodMs:1000,fps1Source:'hwinfo-presented-1percent-low',fps1ObservedAt:T,fps1ValidUntil:T+5000,fps1PollPeriodMs:1000};
for(const [name,patch,at]of [['low-end',{fps1ValidUntil:T+4999},T+1000],['low-future',{fps1ObservedAt:T+1001,fps1ValidUntil:T+6001},T+1000],['low-source',{fps1Source:'computed'},T+1000],['low-no-proof',{fps1Source:undefined,fps1ObservedAt:undefined,fps1ValidUntil:undefined,fps1PollPeriodMs:undefined},T+1000],['low-fractional-stamp',{fps1ObservedAt:T+.5,fps1ValidUntil:T+5000.5},T+1000]]){clock=at;const p={...base,...patch},status=m.statusFromSnapshot(admit(p));assert(status);if(side==='after')assert.equal(status.fps1,-1);cases.push(name);}
for(const [name,patch,at]of [['main-end',{fpsValidUntil:T+4999},T+1000],['main-future',{fpsObservedAt:T+1001,fpsValidUntil:T+6001},T+1000],['main-fractional',{fpsObservedAt:T+.5,fpsValidUntil:T+5000.5},T+1000],['main-zero-proof',{fpsObservedAt:0},T+1000]]){clock=at;const status=m.statusFromSnapshot(admit({...base,...patch}));if(side==='after')assert.equal(status?.idle,true);cases.push(name);}
for(const low of [0,101]){clock=T+1000;const legacy={ts:T,fps:180,fps1:low,gpu:95,packagePower:30,game:'legacy',pid:2077};const status=m.statusFromSnapshot(admit(legacy));assert(status&&!status.idle&&status.fps===180&&status.fps1===low);cases.push('legacy-'+low);}
clock=T+5000;{const legacy={ts:T,fps:180,fps1:101,gpu:95,packagePower:30,game:'legacy',pid:2077};const status=m.statusFromSnapshot(admit(legacy));assert(status&&!status.idle);cases.push('legacy-original-5000ms-inclusive-boundary');}
assert.equal(globalThis.__controlFrameUnexpectedIo,0);results[side]={cases,observations,unexpectedIo:0};fs.writeFileSync(out+'/'+side+'-RESULT.json',JSON.stringify(results[side],null,2));const example=observations.find(r=>r.name==='native-low-expires-period-3000');console.log(JSON.stringify({side,cases:cases.length,expiredLow:example.status.fps1,nextWatts:example.next.watts,unexpectedIo:0}));
}finally{Date.now=originalNow;}}
if(results.after){for(const name of ['native-fresh','native-real-zero-low','native-rtss-main-newer-hw-low']){const a=results.after.observations.find(r=>r.name===name),b=results.before.observations.find(r=>r.name===name);assert.deepEqual(a,b,name+' valid behavior changed');}const old=results.before.observations.find(r=>r.name==='native-low-expires-period-3000'),next=results.after.observations.find(r=>r.name===old.name);assert.equal(old.status.fps1,101);assert(old.next.watts<30);assert.equal(old.hudLow,null);assert.equal(next.status.fps1,-1);assert.equal(next.next.watts,30);}
}
const sources=['native/monitor_frame_output.h','native/monitor_frame_time.h','native/monitor_freshness.h','src/bridge/monitorFrameTime.ts','src/bridge/performanceControls.ts','src/bridge/monitorFpsHardware.ts','src/bridge/monitorControlFramerate.ts'];
if(receipt)fs.writeFileSync(receipt,JSON.stringify({ok:true,results,pins,sources:Object.fromEntries(sources.map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')])),nativePackets:recordings.length,hardwareReads:false,controlWrites:false,wholeProcessCpuMeasured:false},null,2)+'\n',{flag:'wx'});
 }finally{
  stop();
  delete globalThis.__controlFrameUnexpectedIo;
  for(const[key,value]of previous){if(value===undefined)delete process.env[key];else process.env[key]=value;}
 }
 });
}

function runCurrentControl(m, recordings, T, envelope) {
  const cases = [];
  const expect = (name, run) => {
    try { run(); }
    catch (error) { throw new Error(name, {cause: error}); }
    cases.push(name);
  };
  globalThis.__controlFrameUnexpectedIo = 0;
  const unexpectedIo = () => {
    globalThis.__controlFrameUnexpectedIo++;
    throw Error('Unexpected monitor I/O');
  };
  const nowBeforeReplay = Date.now;
  function inspect(row, top = null, down = row.down) {
    Date.now = () => row.readAt;
    const hub = m.createMonitorDataHub({now: Date.now, invoke: unexpectedIo,
      readTextFile: unexpectedIo, setTimer: unexpectedIo, clearTimer: unexpectedIo});
    const view = hub.admitDisplayPublication({...envelope(row.packet, row.emittedAt, down),
      topActive: top !== null, top: top === null ? null : JSON.stringify(top)});
    assert(view?.fps);
    const snapshot = JSON.stringify(view);
    const status = m.statusFromSnapshot(view);
    const hud = m.hudFromUniformSnapshot(view, row.readAt, null, false);
    assert.equal(JSON.stringify(view), snapshot, 'Consumers must preserve the shared snapshot');
    return {status, hud};
  }
  try {
    for (const row of recordings) {
      expect(row.name, () => {
        const {status, hud} = inspect(row);
        assert.equal(status?.idle, true);
        if (row.name.includes('main-expires')) {
          assert(hud.values.fps == null);
        } else {
          assert.equal(hud.values.fps, row.packet.fps);
          if (row.name === 'native-displayed-hud-fallback') {
            assert.equal(row.packet.fpsSource, 'hwinfo-displayed');
            assert.equal(hud.values.fps, 160);
          }
          const lowExpired = row.name.includes('low-expires') || row.name.endsWith('low-expired');
          assert.equal(hud.values.fps1, lowExpired ? null : row.packet.fps1);
        }
      });
    }
    const native = recordings.find(row => row.name === 'native-presented-fresh-low-fresh');
    assert(native);
    // Provide TOP independently, as the production publisher does. Its values
    // intentionally differ from the native HUD receipt consumed above.
    const displayed = {source: 'hwinfo-displayed', fps: 120, fps1: 101, pid: 2077,
      processCreated: '99', game: 'Cyberpunk2077.exe', observedAt: T + 3000,
      validUntil: T + 9000, pollPeriodMs: 3000};
    const topFor = value => ({ts: native.emittedAt, hwDown: false, tdpW: 30,
      cpuPowerValid: true, gpuSelectionPresent: true, gpuUsagePct: 95, displayedFramerate: value});
    function step(status, now) {
      const bank = m.defaultContinuousBank('ac');
      bank.tdp = bank.tdpCeiling = 30;
      bank.auto.saving = 'small';
      const cpu = m.automaticCpuControls(bank);
      const state = {watts: 30, frequencyMHz: cpu.maxMHz, aggressiveness: cpu.aggressiveness,
        stable: 2, lastDown: 0, recoverUntil: 0};
      return m.stepContinuousFloat(bank, state, {now, fps: status.fps,
        low: status.fps1, target: 60, minimum: 6, cpuBusy: 0});
    }
    expect('valid TOP Displayed drives control independently of Presented HUD', () => {
      const {status, hud} = inspect(native, topFor(displayed));
      assert.equal(hud.values.fps, 185);
      assert.equal(status?.fps, 120);
      assert.equal(status.fps1, 101);
      assert.equal(status.observedAt, displayed.observedAt);
      assert(step(status, native.readAt).watts < 30);
    });
    expect('missing Displayed Low cannot borrow HUD Low for a downstep', () => {
      const {status, hud} = inspect(native, topFor({...displayed, fps1: null}));
      assert.equal(hud.values.fps1, 101);
      assert.equal(status?.fps1, -1);
      assert.equal(step(status, native.readAt).watts, 30);
    });
    expect('real zero Displayed Low reaches control', () => {
      const {status} = inspect(native, topFor({...displayed, fps1: 0}));
      assert.equal(status?.fps1, 0);
    });
    for (const [name, receipt] of [
      ['wrong producer', {...displayed, source: 'hwinfo-presented'}],
      ['future observation', {...displayed, observedAt: native.emittedAt + 1}],
      ['expired receipt', {...displayed, validUntil: native.readAt}],
      ['inflated deadline', {...displayed, validUntil: displayed.validUntil + 1}],
      ['invalid lifetime', {...displayed, processCreated: '0'}],
    ]) {
      expect(`${name} leaves control idle while HUD remains available`, () => {
        const {status, hud} = inspect(native, topFor(receipt));
        assert.equal(status?.idle, true);
        assert.equal(hud.values.fps, 185);
      });
    }
    expect('hardware-down snapshot does not grant control', () => {
      assert.equal(inspect(native, topFor(displayed), true).status?.idle, true);
    });
    assert.equal(globalThis.__controlFrameUnexpectedIo, 0);
    return {cases, unexpectedIo: 0};
  } finally {
    Date.now = nowBeforeReplay;
  }
}

if (explicit) await withHwinfoFixtureOutput(explicit, 'control-frame-receipt', runFixture);
else await runFixture(null);
