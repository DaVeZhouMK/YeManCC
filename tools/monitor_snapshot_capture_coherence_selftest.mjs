// Actual production capture/mode/publication functions, instrumented mutexes
// and deterministic thread barriers. No collector, device, app or Steam IO.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { bootFixtureChildEnvironment, createFixtureCaseScratch, displayOwnerDirectory } from './boot_modes_fixture/harness.mjs';
import { makeFreshCalibrationFixtureOutput } from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const workspace = 'G:/YeManCC-Work';
const root = process.cwd().replaceAll('\\', '/');
const requested = process.env.YMCC_CAPTURE_COHERENCE_OUT;
const probe = process.argv.includes('--probe');
const mode = probe ? 'probe' : 'accepted';
assert(requested === undefined || (requested.trim() && !/[&^!]/.test(requested)), 'Unsupported capture fixture output path');
const explicitRoot = requested === undefined ? null : displayOwnerDirectory(requested);
const source = fs.readFileSync('native/main.cpp', 'utf8');
function extract(signature) {
  const start = source.indexOf(signature); assert(start >= 0, signature);
  const tail = source.slice(start), mask = tail.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, m => ' '.repeat(m.length));
  // Skip the full parameter list, including default arguments such as {}.
  let parens = 0, body = -1;
  for (let i = mask.indexOf('('); i < mask.length; ++i) {
    if (mask[i] === '(') ++parens;
    if (mask[i] === ')' && !--parens) { body = mask.indexOf('{', i + 1); break; }
  }
  assert(body >= 0, signature);
  let depth = 0;
  for (let i = body; i < mask.length; ++i) { if (mask[i] === '{') ++depth; if (mask[i] === '}' && !--depth) return tail.slice(0, i + 1); }
  throw Error('Unterminated ' + signature);
}
const state = source.match(/struct MonitorSnapshotState \{[\s\S]*?\n\};/)[0];
const captureState = source.match(/struct MonitorDetailSnapshotCapture \{[\s\S]*?\n\};/)[0];
const modeChange = extract('static void monitorSnapshotOnModeChange('), setMode = extract('static bool nativeMonitorSetMode('), publish = extract('static void monitorSnapshotPublish(');
const snapshotGeneration = extract('static unsigned long long monitorSnapshotGeneration(');
const cadenceAt = source.indexOf('g_nativeMonitorCv.wait_for(lock, cadence, [');
const predicateAt = source.indexOf('] {',cadenceAt)+2;
const predicateEnd = source.indexOf('});',predicateAt)+1;
assert(cadenceAt >= 0 && predicateAt > cadenceAt && predicateEnd > predicateAt, 'active monitor wait predicate');
const waitPredicate = 'static bool activeWait(bool top, bool fps, const ymcc::sleeppower::SharedPowerV1& collectionPower, [[maybe_unused]] unsigned long long iterGeneration) ' + source.slice(predicateAt,predicateEnd);
const before = {}, after = {};
for (const [name, signature] of Object.entries({ serve: 'static json monitorSnapshotServeFn(', detail: 'static MonitorDetailSnapshotCapture monitorSnapshotRecordForDetail(' })) {
  before[name] = fs.readFileSync('tools/fixtures/monitor_snapshot_' + name + '_coherence_before_20261017.inc', 'utf8');
  after[name] = probe ? fs.readFileSync(task + '/proposed-' + name + '.inc', 'utf8') : extract(signature);
}
const cpp = fs.readFileSync('tools/monitor_snapshot_capture_coherence_selftest.cpp', 'utf8');
const declarations = String.raw`
static AuditMutex g_nativeMonitorMx{false},g_monitorSnapshotMx{true};
static MonitorSnapshotState g_monitorSnapshot;
static bool g_nativeMonitorTop=false,g_nativeMonitorFps=false,g_nativeMonitorStop=false;
static bool g_nativeMonitorFileSystem=true,g_nativeMonitorFileSystemExplicit=false;
static std::atomic<unsigned long long> g_monitorRelayEpoch{4},g_monitorSnapshotServes{0},g_monitorSnapshotOversizeDrops{0};
static std::atomic<unsigned long long> g_monitorHWiNFODemandGeneration{1};
static std::atomic<bool> g_monitorHWiNFORecoveryElevationAllowed{false};
static unsigned long long g_nativeMonitorFpsEpoch=0;
struct IdleThread { bool joinable() const{return true;} IdleThread& operator=(std::thread&& value){if(value.joinable())value.join();return *this;} };
static IdleThread g_nativeMonitorThread;
struct Notify { unsigned calls=0; void notify_all(){++calls;} };static Notify g_nativeMonitorCv;
static void nativeMonitorLoop(){}
static unsigned long long nativeMonitorSessionId(){return 77;}
static bool monitorSharedPowerReady(){return true;}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& captured){
    if (revokeOnPowerRead && --revokeOnPowerRead == 0) ++fixtureLivePower.observedNotificationSequence;
    return ymcc::sleeppower::samePowerRevocation(captured, fixtureLivePower);
}
static void monitorTestBarrierPause(int){}
`;
const recordStart = source.lastIndexOf('static void monitorRecordDetailedSnapshot(');
const record = extract(source.slice(recordStart, source.indexOf('{', recordStart) + 1));
const targetHeader=fs.readFileSync('native/monitor_presented_target.h','utf8');
const suffixStart=targetHeader.indexOf('inline unsigned asciiLower(');
const suffixEnd=targetHeader.indexOf('inline bool validUtf8Caption',suffixStart);
assert(suffixStart>=0&&suffixEnd>suffixStart);
const recorderDeps = String.raw`
namespace ymcc::monitorgpu { struct Device { double temperature=0,memoryUsageMb=-1,d3dLoad=-1; }; }
namespace ymcc::monitorpresented {
${targetHeader.slice(suffixStart,suffixEnd)}
static TargetMatch match(std::string_view,std::wstring_view){return TargetMatch::Foreign;}
}
namespace ymcc::sleepfactlog { static json writerCreation100nsJson(){return 1;} }
namespace ymcc::sleeppower { using ::ymcc::sleeppower::SharedPowerV1; }
namespace ymcc::monitordetail {
using ::ymcc::monitordetail::Queue;
static json gpuMemoryEvidence(const monitorgpu::Device*,bool,const int&){return json::object();}
static json gpuTemperatureEvidence(const monitorgpu::Device*,const int&){return json::object();}
}
struct NativeMonitorHw {
    unsigned fpsSensorIndex=UINT32_MAX,displayedSensorIndex=UINT32_MAX,presentedGroupId=0;
    struct { double presented=-1,displayed=-1; } lossless;
    double fps=0,displayedFps=0;
    std::array<char,1> fpsTargetCaption{},displayedTargetCaption{};
    int gpuReadings=0;
    bool deckGpu=false,deckCapacityChecked=false;
    double gpuLoad=-1;
    struct {double used=-1,total=-1,load=-1;} gpuMemory;
    const char* gpuMemorySource="unavailable";
    bool cpuTempValid=false;
    struct { json record(bool,bool,bool,bool)const{return json::object();} } cpuTemperatureCandidates;
};
static uint64_t fixtureDetailTick=1000;
static std::function<void()> fixtureDetailJob;
static std::vector<std::string> fixtureDetailRows;
static uint64_t GetTickCount64(){return fixtureDetailTick;}
static unsigned GetCurrentProcessId(){return 42;}
static std::string nativeLifecycleTimestamp(){return "2026-12-12T00:00:00";}
static bool domainLogEnabled(const char*){return true;}
struct FixtureDetailState {
    ymcc::monitordetail::Queue queue{{[]{return true;},
        [](std::function<void()> job){fixtureDetailJob=std::move(job);return true;},
        [](std::string_view row){fixtureDetailRows.emplace_back(row);return true;},[]{return true;},[]{}}};
    json stats(bool){return json::object();}
};
static FixtureDetailState& monitorDetailState(){static FixtureDetailState state;return state;}
`;
const instrument = text => text.replaceAll('std::mutex', 'AuditMutex');
const body = side => 'namespace ' + side + ' {\n' + declarations + '\n' + [modeChange, setMode, publish, snapshotGeneration, waitPredicate, side === 'before' ? before.serve : after.serve, side === 'before' ? before.detail : after.detail].map(instrument).join('\n') + '\n}\n';
const code = cpp.replaceAll('__ROOT__', root).replace('__STATE__', state + '\n' + captureState).replace('__FUNCTIONS__', body('before') + body('after') + '\nnamespace after {\n' + recorderDeps + record + '\n}\n');
const scratch = explicitRoot === null ? createFixtureCaseScratch(path.join(workspace, 'Temp')) : null;
const out = (scratch?.root ?? makeFreshCalibrationFixtureOutput(workspace, path.join(explicitRoot, mode))).replaceAll('\\', '/');
let canReclaim = true;
try {
  fs.writeFileSync(out + '/capture-coherence.cpp', code);
  const batch = ['@echo off','call "C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat" >nul','if errorlevel 1 exit /b %errorlevel%',
    `cl /nologo /std:c++20 /utf-8 /EHsc /O2 /W4 /MT "${out}/capture-coherence.cpp" /Fo"${out}/capture-coherence.obj" /Fe"${out}/capture-coherence.exe"`,
    'if errorlevel 1 exit /b %errorlevel%',`"${out}/capture-coherence.exe" "${out}/RESULT.json"`,'exit /b %errorlevel%',''].join('\r\n');
  fs.writeFileSync(out + '/run.cmd', batch);
  canReclaim = false;
  const run = spawnSync('cmd.exe', ['/d','/c',out + '/run.cmd'], { cwd: out, env: bootFixtureChildEnvironment(out), encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 4e6 });
  canReclaim = !run.error && run.status !== null;
  fs.writeFileSync(out + '/COMPILE-RUN.log', (run.stdout || '') + (run.stderr || ''));
  if (run.error) throw run.error;
  assert.equal(run.status, 0, (run.stdout || '') + (run.stderr || ''));
  const result = JSON.parse(fs.readFileSync(out + '/RESULT.json', 'utf8'));
  const sha = text => crypto.createHash('sha256').update(text).digest('hex');
  result.proposedOnly = probe;
  result.sourcePins = { targetHeader: sha(targetHeader), state: sha(state), captureState: sha(captureState), modeChange: sha(modeChange), activeWait: sha(waitPredicate), snapshotGeneration: sha(snapshotGeneration), setMode: sha(setMode), publish: sha(publish), record: sha(record), before: Object.fromEntries(Object.entries(before).map(([k,v])=>[k,sha(v)])), after: Object.fromEntries(Object.entries(after).map(([k,v])=>[k,sha(v)])), contract: sha(fs.readFileSync('native/monitor_snapshot_contract.h')), detailHeader: sha(fs.readFileSync('native/monitor_detail_log.h')) };
  fs.writeFileSync(out + '/RESULT.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ok: result.ok, proposedOnly: probe, cases: result.cases, powerReceiptChecks: result.powerReceiptChecks, diagnosticQueuePowerChecks: result.diagnosticQueuePowerChecks, beforeMixed: result.beforeMixed, afterMixed: result.afterMixed, stress: result.stress }, null, 2));
} finally {
  if (scratch && canReclaim) scratch.remove();
  if (scratch && !canReclaim) console.error('Capture fixture scratch retained after incomplete child exit: ' + out);
}
