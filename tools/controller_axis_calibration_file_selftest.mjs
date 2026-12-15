// Exact calibration Apply and settings writer; only the owned test file is writable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { prepareDiskSettings, nativeInputs } from './boot_modes_fixture/diskSettings.mjs';
import { createBootFileScratch, fixtureOutputDirectory, fixtureScratchParent, repo, hash } from './boot_modes_fixture/harness.mjs';

const [option, directory, ...rest] = process.argv.slice(2);
const ephemeral = option === '--ephemeral' && directory === undefined;
assert(ephemeral || (option === '--out' && directory && !rest.length), 'Use --ephemeral or --out ABS_NEW_ROOT');
const workspace = fs.realpathSync(path.resolve(repo, '..', '..', '..'));
const withinWorkspace = target => {
 const relative = path.relative(workspace, target);
 return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};
const requested = ephemeral ? path.join(fixtureScratchParent(), 'axis-file-') : fixtureOutputDirectory(directory);
const parent = fs.realpathSync(path.dirname(requested));
const target = path.join(parent, path.basename(requested));
assert(withinWorkspace(target) && !fs.existsSync(target), 'Require a fresh output inside the workspace');
assert(process.env.YMCC_BOOT_FIXTURE_MSVC && process.env.YMCC_BOOT_FIXTURE_SDK, 'Set workspace-owned offline MSVC and SDK paths');
for (const toolchain of [process.env.YMCC_BOOT_FIXTURE_MSVC, process.env.YMCC_BOOT_FIXTURE_SDK]) {
 assert(withinWorkspace(fs.realpathSync(toolchain)));
}
const axisRuntime = 'native/controller_axis_calibration_runtime.h';
const defaultsFile = 'PowerControl/settings-defaults-v1.json';
const inputs = [...nativeInputs, axisRuntime, 'native/controller_axis_calibration.h', 'native/sleep_power_state.h', defaultsFile,
 'tools/controller_axis_calibration_file_selftest.mjs', 'tools/boot_modes_fixture/diskSettings.mjs', 'tools/boot_modes_fixture/harness.mjs'];
const pins = Object.fromEntries(inputs.map(file => [file, hash(path.join(repo, file))]));
const runtime = fs.readFileSync(path.join(repo, axisRuntime), 'utf8');
function axisSlice(from, to) {
 assert.equal(runtime.split(from).length, 2, from);
 const start = runtime.indexOf(from), end = runtime.indexOf(to, start + from.length);
 assert(end > start, to);
 return runtime.slice(start, end);
}

function prepare({ main, slice, groups }) {
 const lockTimeout = 'class SettingsLockTimeout : public std::runtime_error {';
 const guardBody = slice(lockTimeout, '// Defined beside the effective input consumer.');
 const declaration = slice(lockTimeout, 'class SettingsFileGuard {');
 assert(groups[3].includes(declaration));
 groups[3] = groups[3].replace(declaration, '');
 const guard = String.raw`
static std::timed_mutex g_settingsFileMtx;
static HANDLE WINAPI fixtureMutex(LPSECURITY_ATTRIBUTES security,BOOL owned,LPCWSTR){
 return ::CreateMutexW(security,owned,(L"Local\\YMCC-AxisFileFixture-"+std::to_wstring(GetCurrentProcessId())).c_str());
}
#define CreateMutexW fixtureMutex
` + guardBody + '\n#undef CreateMutexW\n';
 const ioPorts = String.raw`
static unsigned long long fixtureSequence=11,fixturePublication=19,fixtureRevocation=1;
static unsigned fixtureMoves=0,fixtureCommits=0;
static std::string fixtureRevoke;
static BOOL WINAPI fixtureMove(LPCWSTR from,LPCWSTR to,DWORD flags){
 const bool main=to&&_wcsicmp(to,YM_SETTINGS_FILE.c_str())==0;
 if(main){
  ++fixtureMoves;
  if(fixtureRevoke=="before-replace"){++fixtureSequence;SetLastError(ERROR_SHARING_VIOLATION);return FALSE;}
  if(fixtureRevoke=="publication-before-replace"){++fixturePublication;SetLastError(ERROR_SHARING_VIOLATION);return FALSE;}
 }
 const auto result=::MoveFileExW(from,to,flags);
 if(result&&main){++fixtureCommits;if(fixtureRevoke=="after-replace")++fixtureSequence;
  if(fixtureRevoke=="publication-after-replace")++fixturePublication;}
 return result;
}
static BOOL WINAPI fixtureReplace(LPCWSTR to,LPCWSTR from,LPCWSTR backup,DWORD flags,LPVOID exclude,LPVOID reserved){
 const auto result=::ReplaceFileW(to,from,backup,flags,exclude,reserved);
 if(result&&to&&_wcsicmp(to,YM_SETTINGS_FILE.c_str())==0)++fixtureCommits;
 return result;
}
#define MoveFileExW fixtureMove
#define ReplaceFileW fixtureReplace
`;
 const power = slice('struct PowerWriteAdmissionRejected : std::runtime_error {', 'struct HardwareWriteLease') +
  slice('class PowerPolicyWriteScope {', 'static bool isPowerRegistryPath(');
 const touchHeaders = '#include "controller_axis_calibration.h"\n#include "sleep_power_state.h"\n';
 const touchHandler = String.raw`
#undef MoveFileExW
#undef ReplaceFileW
namespace ymcc::sleeppower {
struct RevocationMirrors {struct Registration { unsigned long long revocation; explicit operator bool()const{return revocation!=0;} bool cancelled()const{return revocation!=fixtureRevocation;} };};
}
static auto observeSharedPowerRevocation(const ymcc::sleeppower::SharedPowerV1&){return ymcc::sleeppower::RevocationMirrors::Registration{fixtureRevocation};}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& p){
 p={};p.generation=4;p.suspendSerial=7;p.observedNotificationSequence=fixtureSequence;
 p.publicationRevision=fixturePublication;p.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
 return ymcc::sleeppower::powerAdmitted(p);
}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& p) noexcept {
 ymcc::sleeppower::SharedPowerV1 current;
 return captureSharedPowerLifecycle(current)&&ymcc::sleeppower::samePowerRevocation(p,current);
}
` + power + '\nusing IpcFn=std::function<json(const json&)>;\n' +
 slice('using QueuedPowerRequest =','static void ipc_on(const') + String.raw`
namespace axisCalibrationRuntime {
using Math=ymcc::axisCalibration::Config;
inline constexpr const char* protocol="ymcc.axis-calibration.v1";
struct Binding { std::shared_ptr<const std::string> key; bool valid() const {return false;} };
struct InputCaptureGamepadSnapshot { bool axisCalibrationLtAnalog=false,axisCalibrationRtAnalog=false; };
static std::mutex g_inputCaptureGamepadSnapshotMx;
static InputCaptureGamepadSnapshot g_inputCaptureGamepadSnapshot;
static Binding binding(const InputCaptureGamepadSnapshot&,ULONGLONG){return {};}
static bool same(const Binding&,const Binding&){return false;}
static bool matches(const json&,const Binding&){return false;}
static json fixtureInput,fixtureEvents;
static unsigned fixtureReads=0,fixtureRefreshes=0;
static void refresh(const json& input,const PowerPolicyWriteScope* power=nullptr){
 if(power&&!power->publicationCurrent())return;
 ++fixtureRefreshes;fixtureInput=input;
}
static json snapshot(bool=false){
 const auto hash=fixtureInput.find("pendingConfigHash");
 return {{"inputRevision",fixtureInput.value("revision",0LL)},
  {"inputConfigHash",hash!=fixtureInput.end()&&hash->is_string()?*hash:json("")}};
}
static std::string inputHash(json){return "sha256:fixture-hash-port";}
static json ymSettingsSection(const char* key){return ymSettingsReadUnlocked().value(key,json::object());}
static json axisFixtureReadSettings(const char* key){
 ++fixtureReads;auto result=ymSettingsSection(key);
 if(fixtureRevoke=="during-read")++fixturePublication;
 return result;
}
static void appendNativeLifecycleLog(const char*,const json&){}
static void gamepadSerialPostOwnedEvent(const char* name,const json& data){fixtureEvents.push_back({{"name",name},{"data",data}});}
` + axisSlice('static json defaults()', '// Match InputConfigHash.v1') +
  '#define ymSettingsSectionReadCachedUnlocked axisFixtureReadSettings\n' +
  axisSlice('static json read(const PowerPolicyWriteScope* power)', 'static json startCenter(') + String.raw`
#undef ymSettingsSectionReadCachedUnlocked
}
static json fixtureRead(const json& request){
 using namespace axisCalibrationRuntime;
 fixtureSequence=11;fixturePublication=19;fixtureReads=fixtureRefreshes=0;
 fixtureRevoke=request.value("revoke",std::string{});
 json result;bool expired=false;
 const auto& args=request.at("args");
 const auto queued=bindQueuedPowerRequest([](const json&,const PowerPolicyWriteScope* power){return read(power);},args);
 if(fixtureRevoke=="queued-revocation")++fixtureRevocation;
 try{result=queued(args);}catch(const PowerWriteAdmissionRejected&){expired=true;}
 return {{"result",result},{"expired",expired},{"reads",fixtureReads},{"refreshes",fixtureRefreshes}};
}
static json fixtureApply(const json& request){
 using namespace axisCalibrationRuntime;
 fixtureSequence=11;fixturePublication=19;fixtureMoves=fixtureCommits=0;fixtureEvents=json::array();
 fixtureRevoke=request.value("revoke",std::string{});
 auto args=request.at("args");args["protocol"]=protocol;
 args["config"]=defaults();args["config"]["sticks"]["left"]["innerDeadzonePct"]=12;
 const auto queued=bindQueuedPowerRequest(apply,args);
 if(fixtureRevoke=="queued-revocation")++fixtureRevocation;
 const auto result=queued(args);
 return {{"result",result},{"moves",fixtureMoves},{"mainCommits",fixtureCommits},{"events",fixtureEvents},{"notificationSequence",fixtureSequence},{"publicationRevision",fixturePublication}};
}
`;
 const touchDispatch = 'if(operation=="axisApply")return fixtureApply(request); if(operation=="axisRead")return fixtureRead(request);';
 return { guard, ioPorts, touchHeaders, touchHandler, touchDispatch, includeRoot:repo, extraInputs:inputs };
}

const owned = ephemeral ? createBootFileScratch() : null;
const out = owned ? owned.root : (fs.mkdirSync(target), target);
const buildDir = path.join(out, 'native');
for (const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR']) process.env[key] = out;
const report = { pass:false, cases:[], sourceHashes:pins, productionApply:true, productionSettingsWriter:true,
 realAtomicFileIo:true, powerAndDevicePorts:'fixture', hashAndSnapshotPorts:'fixture', deviceIo:false };
let native;
try {
 native = prepareDiskSettings(buildDir, { storageRoot:out, settingsPreparation:prepare });
 report.build = native.evidence;
 for (const scenario of [
  {name:'read-current',publication:19,reads:1,refreshes:1},
  {name:'read-missing-publication',reads:0,refreshes:0},
  {name:'read-old-publication',publication:18,reads:0,refreshes:0},
  {name:'read-queued-revocation',publication:19,revoke:'queued-revocation',reads:0,refreshes:0},
  {name:'read-revoked-during-io',publication:19,revoke:'during-read',reads:1,refreshes:0},
 ]) {
  const dir=path.join(out,scenario.name),file=path.join(dir,'yeman-settings.json');
  fs.mkdirSync(dir);
  const seed=JSON.parse(fs.readFileSync(path.join(repo,defaultsFile),'utf8'));
  seed.input.revision=4;
  const before=JSON.stringify(seed);
  fs.writeFileSync(file,before);
  const receipt=await native.invoke(file,{operation:'axisRead',revoke:scenario.revoke,
   args:{powerScope:[4,7,11],powerPublicationRevision:scenario.publication}});
  report.cases.push({name:scenario.name,receipt});
  assert.equal(receipt.reads,scenario.reads,scenario.name);
  assert.equal(receipt.refreshes,scenario.refreshes,scenario.name);
  assert.equal(receipt.expired,!scenario.refreshes,scenario.name);
  assert.equal(receipt.result?.inputRevision,scenario.refreshes?4:undefined,scenario.name);
  assert.equal(fs.readFileSync(file,'utf8'),before,scenario.name);
 }
 for (const scenario of [
  {name:'current',scope:[4,7,11],moves:1,commits:1,events:1,ok:true},
  {name:'missing-scope',moves:0,commits:0,events:0,ok:false},
  {name:'missing-publication',scope:[4,7,11],moves:0,commits:0,events:0,ok:false},
  {name:'old-publication',scope:[4,7,11],publication:18,moves:0,commits:0,events:0,ok:false},
  {name:'old-notification',scope:[4,7,10],moves:0,commits:0,events:0,ok:false},
  {name:'apply-queued-revocation',scope:[4,7,11],revoke:'queued-revocation',moves:0,commits:0,events:0,ok:false},
  {name:'before-replace',scope:[4,7,11],revoke:'before-replace',moves:1,commits:0,events:0,ok:false},
  {name:'after-replace',scope:[4,7,11],revoke:'after-replace',moves:1,commits:1,events:0,ok:false},
  {name:'publication-before-replace',scope:[4,7,11],revoke:'publication-before-replace',moves:1,commits:0,events:0,ok:false},
  {name:'publication-after-replace',scope:[4,7,11],revoke:'publication-after-replace',moves:1,commits:1,events:0,ok:false},
 ]) {
  const dir=path.join(out, scenario.name), file=path.join(dir, 'yeman-settings.json');
  fs.mkdirSync(dir);
  const seed=JSON.parse(fs.readFileSync(path.join(repo, defaultsFile), 'utf8'));
  seed.input.revision=4;
  const before=JSON.stringify(seed, null, 2);
  fs.writeFileSync(file, before);
  const receipt=await native.invoke(file, {operation:'axisApply', revoke:scenario.revoke,
   args:{requestId:scenario.name, expectedInputRevision:4, powerScope:scenario.scope,
    powerPublicationRevision:scenario.name==='missing-publication'?undefined:scenario.publication??19}});
  const after=fs.readFileSync(file, 'utf8');
  report.cases.push({name:scenario.name,receipt,beforeUnchanged:before===after});
  assert.equal(receipt.moves,scenario.moves,scenario.name);
  assert.equal(receipt.mainCommits,scenario.commits,scenario.name);
  assert.equal(receipt.events.length,scenario.events,scenario.name);
  assert.equal(receipt.result.ok,scenario.ok,scenario.name);
  assert.equal(receipt.result.saved,!!scenario.commits,scenario.name);
  assert.equal(receipt.result.requestId,scenario.name);
  assert.equal(receipt.notificationSequence,['before-replace','after-replace'].includes(scenario.revoke)?12:11);
  assert.equal(receipt.publicationRevision,scenario.revoke?.startsWith('publication-')?20:19);
  if (!scenario.ok) assert.equal(receipt.result.reason,'calibration-power-expired',scenario.name);
  if (!scenario.commits) assert.equal(after,before,scenario.name);
  else {
   assert.equal(JSON.parse(after).input.revision,5,scenario.name);
   assert.equal(JSON.parse(after).input.axisCalibration.sticks.left.innerDeadzonePct,12,scenario.name);
   if (!scenario.ok) assert.equal(receipt.result.snapshot,null,scenario.name);
  }
  assert(!fs.readdirSync(dir).some(name=>name.endsWith('.tmp')), scenario.name);
 }
 report.pass=true;
} catch (error) {
 report.error=String(error.stack ?? error);
} finally {
 try {
  if (native) {
   await native.close();
   report.helper = JSON.parse(fs.readFileSync(path.join(buildDir, 'native-request-count.json'), 'utf8'));
   assert.equal(report.helper.exitCode, 0);
   assert.equal(report.helper.signalCode, null);
   assert.equal(report.helper.pending, 0);
  }
 } catch (error) {
  report.pass = false;
  report.closeError = String(error.stack ?? error);
 }
 report.sourceDrift=inputs.filter(file=>hash(path.join(repo,file))!==pins[file]);
 report.pass&&=report.sourceDrift.length===0;
 if (ephemeral && report.pass) {
  try {
   assert.equal(fs.realpathSync(out), out);
   assert(withinWorkspace(out) && path.dirname(out) === parent);
   const entries = fs.readdirSync(out, { recursive:true, withFileTypes:true });
   let fileBytes = 0;
   for (const entry of entries) {
    assert(entry.isFile() || entry.isDirectory(), 'Unexpected scratch entry');
    const file = path.join(entry.parentPath, entry.name);
    assert.equal(fs.realpathSync(file), file);
    if (entry.isFile()) fileBytes += fs.statSync(file).size;
   }
   owned.remove();
   report.removedScratch = { files:entries.filter(entry=>entry.isFile()).length, bytes:fileBytes };
  } catch (error) {
   report.pass = false;
   report.cleanupError = String(error.stack ?? error);
  }
 }
 if (!report.removedScratch && fs.existsSync(out)) {
  report.evidenceDir = out;
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(report,null,2), { flag:'wx' });
 }
}
console.log(JSON.stringify(ephemeral ? report : {pass:report.pass,cases:report.cases.map(row=>row.name),error:report.error,closeError:report.closeError},null,2));
process.exitCode=report.pass?0:1;
