// Actual native start/stop, mode capture and resource sample condition; no product/hardware calls.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import { resolveHwinfoInput, withHwinfoFixtureOutput } from './fixtures/hwinfo_fixture_output.mjs';
import { calibrationFixtureChildEnvironment, calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root = process.cwd().replaceAll('\\', '/');
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 1 && args[0] === '--proposed'), 'Expected --proposed or no arguments');
const proposed = args.length === 1;
const explicit = process.env.YMCC_FS_RESOURCE_OUT;
const previousRoot = '../../../Build/Tasks/YMCC-Steam-HUD-Probe/unified-filesystem-demand-20261017';

function runFixture(receiptDir) {
  const sourceFile = proposed
  ? resolveHwinfoInput(path.resolve(explicit || previousRoot, 'proposed/native/main.cpp'))
  : path.join(root, 'native/main.cpp');
  const original = fs.readFileSync(sourceFile, 'utf8');
  const source = original.replaceAll('\r\n', '\n');
  function extract(signature){const start=source.indexOf(signature);assert(start>=0,signature);const body=signature.startsWith('struct ') ? start : source.indexOf(') {',start);assert(body>=0,signature);const brace=source.indexOf('{',body);let depth=0;for(let i=brace;i<source.length;i++){if(source[i]==='{')++depth;else if(source[i]==='}'&&--depth===0)return source.slice(start,i+1)}throw Error(signature)}
  const state=extract('struct MonitorSnapshotState')+';',mode=extract('static bool nativeMonitorSetMode('),modeChange=extract('static void monitorSnapshotOnModeChange('),serve=extract('static json monitorSnapshotServeFn(');
  function registration(name){const start=source.indexOf('    ipc_on("'+name+'",');assert(start>0,name);const end=source.indexOf('\n    });',start);assert(end>start);return source.slice(start,end+'\n    });'.length)}
  const worker=extract('static void nativeMonitorLoop()');const reset=worker.split('\n').find(x=>x.includes('if (!top || !fileSystemDemand) fileSystemReader.reset();'));assert(reset,'resource reset is on the actual worker');
  const sampling='fileSystemDemand ? fileSystemReader.sample(GetTickCount64(),static_cast<long long>(nowEpochMs)) : ymcc::monitorfs::Rates{}';assert.equal(worker.split(sampling).length,2,'exactly one conditional native sample entry');
  const cpp=String.raw`
#include <atomic>
#include <condition_variable>
#include <functional>
#include <iostream>
#include <fstream>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include "__ROOT__/deps/json/json.hpp"
#include "__ROOT__/native/monitor_snapshot_contract.h"
#include "__ROOT__/native/sleep_power_state.h"
using json=nlohmann::json;
static std::mutex g_nativeMonitorMx,g_monitorSnapshotMx;
static bool g_nativeMonitorTop=false,g_nativeMonitorFps=false,g_nativeMonitorStop=false;
static bool g_nativeMonitorFileSystem=true,g_nativeMonitorFileSystemExplicit=false;
static std::condition_variable g_nativeMonitorCv;
static std::thread g_nativeMonitorThread;
static void nativeMonitorLoop(){}
static std::atomic<unsigned long long> g_monitorRelayEpoch{0},g_monitorSnapshotServes{0};
static unsigned long long nativeMonitorSessionId(){return 7;}
static unsigned long long g_nativeMonitorFpsEpoch=0;
static std::atomic<unsigned long long> g_monitorHWiNFODemandGeneration{1},g_webviewGeneration{1},g_monitorDocumentRevision{2};
static std::atomic<bool> g_monitorHWiNFORecoveryElevationAllowed{false};
static std::atomic<unsigned long long> fixtureNotificationSequence{1};
static ymcc::sleeppower::SharedPowerV1 fixturePower() {
    ymcc::sleeppower::SharedPowerV1 power;
    power.generation=1;
    power.observedNotificationSequence=fixtureNotificationSequence.load(std::memory_order_acquire);
    power.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
    return power;
}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& power){
    return ymcc::sleeppower::samePowerRevocation(power,fixturePower());
}
__STATE__
static MonitorSnapshotState g_monitorSnapshot;
__MODE_CHANGE__
__MODE__
__SERVE__
static std::map<std::string,std::function<json(const json&)>> handlers;
template<class F>static void ipc_on(const char*name,F fn){handlers[name]=std::move(fn);}
static void bind(){
 const auto monitorRequestPower=[](const json& args) -> std::function<bool()> {
    if (!args.contains("_nativeMonitorPower")) return {};
    const auto power = fixturePower();
    return [power]{return sharedPowerLifecycleCurrent(power);};
 };
 __START__
__STOP__}
namespace ymcc::monitorfs{struct Rates{double readMBps=-1,writeMBps=-1;long long ts=0;};}
static unsigned long long tick=100000;static unsigned long long GetTickCount64(){return ++tick;}
struct Reader{unsigned samples=0,closes=0;bool open=false;void reset(){if(open)++closes;open=false;}ymcc::monitorfs::Rates sample(unsigned long long,long long epoch){++samples;open=true;return {10,20,epoch};}};
static ymcc::monitorfs::Rates iteration(Reader&fileSystemReader){
 bool top=false,fileSystemDemand=true;{std::lock_guard<std::mutex>lock(g_nativeMonitorMx);top=g_nativeMonitorTop;fileSystemDemand=g_nativeMonitorFileSystem;}
 __RESET__
 if(!top)return {};
 const double nowEpochMs=100000;
 return __SAMPLE__;
}
int main(int argc,char**argv){
 struct Join{~Join(){if(g_nativeMonitorThread.joinable())g_nativeMonitorThread.join();}}join;
 bind();json names=json::array();auto check=[&](const char*name,bool ok){if(!ok)throw std::runtime_error(name);names.push_back(name);};
 const auto start=[&](json args){
    args["_nativeMonitorPower"]=true;
    auto receipt=handlers.at("monitor.start")(args);
    check("current Native permit starts monitor demand",receipt.value("ok",false));
    return receipt;
 };
 const auto stop=[&](json args){
    args["_nativeMonitorStopOwner"]=json::array({g_webviewGeneration.load(),g_monitorDocumentRevision.load()});
    return handlers.at("monitor.stop")(args);
 };
 check("monitor start without Native permit leaves demand off",!handlers.at("monitor.start")({{"top",true}}).value("ok",true)&&!g_nativeMonitorTop);
 g_monitorSnapshot.valid=true;g_monitorSnapshot.collectionPower=fixturePower();g_monitorSnapshot.topText="{}";g_monitorSnapshot.fpsText="{}";
 Reader reader;
 start({{"top",true},{"fileSystem",false}});for(int i=0;i<60;++i)iteration(reader);
 check("internal-only 60 top iterations make zero provider samples",reader.samples==0&&!reader.open);
 check("internal-only top remains active",g_nativeMonitorTop);
 auto view=monitorSnapshotServeFn();check("explicit disabled resource readback",view.at("topActive")==true&&view.at("fileSystemActive")==false);
 start({{"top",true},{"fileSystem",true}});for(int i=0;i<60;++i)iteration(reader);
 check("disk consumer gets existing one-sample-per-iteration cadence",reader.samples==60&&reader.open);
 check("explicit resource acknowledgement is live mode proof",monitorSnapshotServeFn().at("fileSystemActive")==true);
 check("current snapshot supplies data with the resource readback",monitorSnapshotServeFn().contains("top"));
 ++fixtureNotificationSequence;
 view=monitorSnapshotServeFn();
 check("same-generation Ready with a new notification withholds old data and keeps live resource mode",
       view.at("available")==false&&!view.contains("top")&&!view.contains("fps")&&view.at("fileSystemActive")==true);
 start({{"top",true},{"fileSystem",false}});iteration(reader);
 check("last disk consumer release closes query without stopping top",reader.samples==60&&reader.closes==1&&!reader.open&&g_nativeMonitorTop);
 for(int i=0;i<60;++i)iteration(reader);check("disabled resource stays closed",reader.samples==60&&reader.closes==1);
 start({{"top",true}});iteration(reader);
 check("unhinted old frontend retains full data",reader.samples==61&&reader.open&&g_nativeMonitorFileSystem);
 check("unhinted old wire envelope preserves its fields",!monitorSnapshotServeFn().contains("fileSystemActive"));
 start({{"top",true},{"fileSystem",false}});start({{"fps",true},{"fileSystem",true}});
 check("FPS-only caller cannot override top resource owner",g_nativeMonitorTop&&g_nativeMonitorFps&&!g_nativeMonitorFileSystem);
 stop({{"fps",true}});check("FPS stop preserves independent top demand",g_nativeMonitorTop&&!g_nativeMonitorFps&&!g_nativeMonitorFileSystem);
 start({{"top",true},{"fileSystem",true}});iteration(reader);stop({{"top",true}});iteration(reader);
 check("top stop closes supplement even when stored request was true",!g_nativeMonitorTop&&!reader.open&&reader.closes==2);
 check("stopped resource readback cannot report active",monitorSnapshotServeFn().at("fileSystemActive")==false);
 for(const auto&bad:json::array({nullptr,0,1,"false",json::array(),json::object()})){
  const auto generation=g_monitorSnapshot.generation;bool rejected=false;try{start({{"top",true},{"fileSystem",bad}});}catch(const json::exception&){rejected=true;}
  check("malformed optional hint rejected before mode change",rejected&&g_monitorSnapshot.generation==generation&&!g_nativeMonitorTop);
 }
 start({{"top",true},{"fileSystem",false}});g_monitorSnapshot.valid=false;view=monitorSnapshotServeFn();
 check("unavailable envelope still acknowledges actual resource configuration",view.at("available")==false&&view.at("fileSystemActive")==false);
 std::atomic<bool>failed=false;std::thread writer([&]{for(int i=0;i<2000;++i)nativeMonitorSetMode(true,false,true,i%2!=0,true);});
 for(int i=0;i<2000;++i){const auto row=monitorSnapshotServeFn();if(!row.contains("fileSystemActive")||row.at("topActive")!=true)failed=true;}
 writer.join();check("mode/readback lock order remains safe under concurrent changes",!failed);
 json result={{"ok",true},{"cases",names},{"providerWork",{{"internalTopIterations",120},{"internalProviderSamples",0},{"diskTopIterations",60},{"diskProviderSamples",60}}},{"raceReads",2000},{"raceModeChanges",2000}};
 std::ofstream(argv[1])<<result.dump(2);std::cout<<"PASS native filesystem demand checks="<<names.size()<<"\n";
}
`;
  const code=cpp.replaceAll('__ROOT__',root).replace('__STATE__',state).replace('__MODE_CHANGE__',modeChange).replace('__MODE__',mode).replace('__SERVE__',serve).replace('__START__',registration('monitor.start')).replace('__STOP__',registration('monitor.stop')).replace('__RESET__',reset).replace('__SAMPLE__',sampling);
  return withHwinfoFixtureOutput(undefined, 'filesystem-native', (scratch, inherited) => {
    const env = calibrationFixtureChildEnvironment(scratch, inherited);
    for (const key of Object.keys(env)) {
      if (/^(CL|_CL_|LINK|_LINK_|NODE_OPTIONS|NODE_V8_COVERAGE|NODE_COMPILE_CACHE|VSCMD_DEBUG)$/i.test(key)) delete env[key];
    }
    const options = { cwd: scratch, env, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 3e6 };
    fs.writeFileSync(path.join(scratch, 'native-resource.cpp'), code, { flag: 'wx' });
    const vcvars = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
    const cmd = calibrationToolchainPreamble(vcvars, { boundInheritedPath: true }) +
      'cl /nologo /std:c++20 /utf-8 /EHsc /O2 /W4 native-resource.cpp /Fonative-resource.obj /Fenative-resource.exe\r\n' +
      'exit /b %errorlevel%\r\n';
    fs.writeFileSync(path.join(scratch, 'run.cmd'), cmd, { flag: 'wx' });
    const run = (file, args) => {
      const result = spawnSync(file, args, options);
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `${file}\n${result.stdout ?? ''}${result.stderr ?? ''}`);
    };
    run('cmd.exe', ['/d', '/c', 'run.cmd']);
    const resultFile = path.join(scratch, 'RESULT.json');
    run(path.join(scratch, 'native-resource.exe'), [resultFile]);
    const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
    assert.equal(result.ok, true);
    assert.equal(fs.readFileSync(sourceFile, 'utf8'), original, 'Native source changed during the fixture');
    result.sourceSha256 = crypto.createHash('sha256').update(original).digest('hex');
    result.scope = 'Actual native IPC registrations, mode setter, snapshot serve, and exact worker resource condition; inert filesystem provider and no-op collector thread. No real process/hardware access or whole-process CPU measurement.';
    if (receiptDir) {
      fs.mkdirSync(receiptDir, { recursive: true });
      fs.writeFileSync(path.join(receiptDir, 'RESULT.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
    }
    console.log(JSON.stringify({ ok: true, cases: result.cases.length, providerWork: result.providerWork,
      raceReads: result.raceReads, raceModeChanges: result.raceModeChanges, sourceSha256: result.sourceSha256 }, null, 2));
  });
}

if (explicit) {
  withHwinfoFixtureOutput(explicit, 'filesystem-native-receipt', (out) => {
    const receiptDir = path.join(out, 'native');
    assert(!fs.existsSync(path.join(receiptDir, 'RESULT.json')), 'Refusing to overwrite an existing filesystem fixture receipt');
    runFixture(receiptDir);
  });
} else {
  runFixture(null);
}
