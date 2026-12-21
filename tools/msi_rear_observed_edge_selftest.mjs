// Exercises exact production UI edge delivery with no Windows input or hardware I/O.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
assert.equal(process.argv.length, 3, 'Pass a fresh output directory');
const out = path.resolve(process.argv[2]);
assert(!fs.existsSync(out) && !/["%\r\n]/.test(out + repo), 'Fresh output directory required');
fs.mkdirSync(out, { recursive: true });
const sourceFile = path.resolve(process.env.YMCC_MSI_REAR_OBSERVATION_SOURCE || path.join(repo, 'native/main.cpp'));
const source = fs.readFileSync(sourceFile, 'utf8');
const fn = name => {
  const match = source.match(new RegExp(String.raw`^static [^\n;]*\b${name}\([^;]*?\)\s*\{[\s\S]*?\n\}`, 'm'));
  assert(match, name);
  return match[0];
};
const block = pattern => { const match = source.match(pattern); assert(match, pattern); return match[0]; };
const pump = fn('msiDinputPump');
const rawObservation = pump.match(/^    if \(stateReadAttempted && SUCCEEDED\(stateHr\)\) \{[\s\S]*?^    \}/m)?.[0];
assert(rawObservation?.includes('g_msiRearSourceObservation.dinput('));
assert.equal(pump.match(/g_msiRearSourceObservation\.dinput\(/g)?.length, 1);
assert(pump.indexOf('->GetDeviceState(') < pump.indexOf(rawObservation));
assert(pump.indexOf(rawObservation) < pump.indexOf('msiDinputAxisRangeAdmitsPublish('));
assert(pump.indexOf(rawObservation) < pump.indexOf('inputAdmission.observe('));
const captureAt = pump.indexOf('captureSharedPowerLifecycle(rearObservationPower)');
assert(captureAt >= 0 && captureAt < pump.indexOf('->GetDeviceState('));
assert(pump.includes('msiDinputShortcutPublish(mask, shortcutReadGeneration, &rearObservationPower)'));
assert(fn('msiDinputShortcutPublish').includes('mask, authority, observationPower)'));
assert(fn('oemProducerPublish').includes('receipt.observationPower = *observationPower'));
assert(fn('oemVirtualRetainKeyboardEdge').includes('captureSharedPowerLifecycle(edge.observationPower)'));
assert(fn('nativeKeyboardShortcutHandleOemEdge').includes('"keyboard-chord", &virtualEdge.observationPower'));

const cpp = String.raw`
#include "json.hpp"
#include "sleep_power_state.h"
#include <atomic>
#include <cstring>
#include <deque>
#include <iostream>
#include <mutex>
#include <stdexcept>
using json = nlohmann::json;
using BYTE = unsigned char;
using ULONGLONG = uint64_t;
using WPARAM = uint64_t;
using LPARAM = int64_t;
enum class YmccFamily { MsiClaw, Ayanero, Aokzoe, Gpd, OneXPlayer, Rog, AsusRogAlly, AsusRogAllyX };
struct Machine { YmccFamily family=YmccFamily::MsiClaw; std::string deviceClass="HandheldCompanion.Devices.ClawA2VM"; } g_machineIdentity;
${block(/^enum class OemProducerId[^\n]+/m)}
${block(/^static constexpr uint64_t kOemBitM1[^\n]+/m)}
${block(/^static constexpr uint64_t kOemBitKeyboard[^\n]+/m)}
${block(/^static constexpr uint64_t kOemBitSpecial[^\n]+/m)}
${block(/^static const char\* onexX2ClickName\([^\n]+\n[\s\S]*?\n\}/m)}
constexpr uint64_t extra=1ull<<25;
struct OemVirtualKeyboardSample { bool observed=false; };
struct OemProducerTokens {
 std::array<uint64_t,16> generations{},authorities{};
 uint64_t requiredMask=0;
 ymcc::sleeppower::SharedPowerV1 queuedOemPower;
 struct { OemVirtualKeyboardSample keyboard;bool keyboardKnown=false;uint32_t epoch=0,keyboardInterfaceGeneration=0;uint64_t power=0;int profile=0; } virtualObservation;
};
${block(/^struct OemProducerEdgeReceipt \{[\s\S]*?\n\};/m)}
constexpr size_t kOemProducerEdgeCapacity=32, kOemProducerCount=static_cast<size_t>(OemProducerId::Count);
std::array<uint64_t,kOemProducerCount> kOemProducerMasks{};
std::deque<OemProducerEdgeReceipt> queue;
std::atomic<bool> g_exitRequested=false,g_shortcutRecordingActive=false,g_inputReleaseRequired=false;
std::atomic<uint32_t> g_oemShortcutEdgeEpoch=4;
struct Rule {uint64_t requiredMask;std::vector<unsigned> desktopKeys;std::string trigger="press";
 uint64_t onexClickGeneration=0,onexClickRuleEpoch=0,onexLastClickAt=0,doubleWindowMs=300;
 ymcc::sleeppower::SharedPowerV1 onexClickPower;
 bool onexClickPending=false;};
std::vector<Rule> g_nativeKeyboardShortcuts;
json events=json::array();
using namespace ymcc::sleeppower;
static SharedPowerV1 activePower=[] { SharedPowerV1 p; p.generation=7; p.suspendSerial=3; p.observedNotificationSequence=12; p.flags=kKnown|kHardwareAllowed; return p; }();
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& captured){return samePowerRevocation(captured,activePower);}
static bool captureSharedPowerLifecycle(SharedPowerV1& captured){captured=activePower;return powerAdmitted(captured);}
static uint64_t currentPowerGeneration(){return activePower.generation;}
bool throwOnEmit=false;
unsigned actionEvaluations=0,recordingCalls=0;
unsigned homeDispatches=0;
SharedPowerV1 evaluatedPower;
int g_curW=0,g_curPad=0;
static json gamepadOemPressedKeys(uint64_t mask){json j=json::array();if(mask&kOemBitM1)j.push_back("m1");if(mask&kOemBitM2)j.push_back("m2");if(mask&extra)j.push_back("claw");if(mask==1)j.push_back("cc");if(mask==2)j.push_back("lib");return j;}
static void appendNativeLifecycleLog(const char*,const json&){}
static void ipc_emit(const char* name,const json& value){if(throwOnEmit)throw std::runtime_error("presentation unavailable");events.push_back({{"name",name},{"value",value}});}
static bool oemProducerCurrent(OemProducerId,uint64_t generation){return generation==3;}
static bool oemProducerTryPop(OemProducerEdgeReceipt& r){if(queue.empty())return false;r=queue.front();queue.pop_front();return true;}
static int GetTickCount64(){return 0;}
static OemVirtualKeyboardSample g_oemVirtualKeyboardWriter;
static std::atomic<int> g_oemBackProfileId=0;
static std::mutex g_oemProducerMx;
struct FixtureProducerState { uint64_t generation=0,authorityMask=0; }; static std::array<FixtureProducerState,kOemProducerCount> g_oemProducerStates;
static void oemVirtualCaptureLocked(OemProducerTokens&,std::nullptr_t,ULONGLONG){}
${block(/^struct OemVirtualKeyboardEdge \{[\s\S]*?^static_assert[^\n]+/m)}
${fn('oemVirtualRetainKeyboardEdge')}
${fn('oemVirtualTakeKeyboardEdge')}
static void modelAdaptationFlush(){}
static void modelAdaptationProducer(unsigned,uint64_t,BYTE){}
static void nativeKeyboardShortcutsRefresh(int){}
static void gamepadRecordShortcutClick(uint64_t){++recordingCalls;}
static int gamepadShortcutRecordingMask(int,int){return 0;}
static void gamepadRecordShortcutChord(uint64_t){++recordingCalls;}
static bool nativeKeyboardShortcutClickMatches(const Rule& rule,uint64_t mask){return rule.requiredMask==mask&&rule.desktopKeys.empty();}
static void nativeOemVirtualConsumeMatched(uint64_t,uint64_t,const OemProducerTokens&,uint64_t,const std::vector<unsigned>&){}
static OemProducerTokens oemProducerTokensFor(uint64_t){return {};}
static bool nativeKeyboardShortcutDispatch(const Rule&,uint64_t,uint64_t,uint64_t,const OemProducerTokens& tokens){++homeDispatches;evaluatedPower=tokens.queuedOemPower;return true;}
${fn('nativeOnexX2HomeDispatch')}
static void nativeRogClickDispatch(const OemProducerEdgeReceipt&){}
static bool customSteamLibraryInputSuppressed(){return false;}
static void nativeKeyboardShortcutsEvaluate(int,int,ULONGLONG,bool,const uint64_t*,bool,uint64_t,const OemProducerTokens* tokens){++actionEvaluations;evaluatedPower=tokens->queuedOemPower;}
${fn('oemProducerName')}
${fn('nativeOneXOemObserve')}
struct OemProducerState {
${block(/^    static bool scopedPreview\(OemProducerId source\) \{[\s\S]*?^    \}/m)}
${block(/^    static bool scopedAction\(OemProducerId source\) \{[\s\S]*?^    \}/m)}
};
${fn('nativeOemProducerDrain')}

int main(){
 unsigned checks=0;
 const auto check=[&](bool ok,const std::string& name){++checks;if(!ok){std::cerr<<name<<'\n';throw std::runtime_error(name);}};
 const auto post=[&](uint64_t mask,uint64_t generation=3,uint32_t epoch=4,bool terminalClick=false,const SharedPowerV1* captured=nullptr){
  OemProducerEdgeReceipt r;r.source=OemProducerId::Msi;r.generation=generation;r.ruleEpoch=epoch;r.terminalClick=terminalClick;r.mask=r.combinedMask=mask;
  r.observationPower=captured?*captured:activePower;
  queue.push_back(r);nativeOemProducerDrain();
 };
 for(const auto bit:{kOemBitM1,kOemBitM2}){
  events.clear();post(bit|extra);
  check(events.size()==1,"one real DInput observation");
  const auto& data=events[0].at("value");
  check(events[0]["name"]=="oem.keys.observed"&&data["familyId"]=="msi-claw"&&data["deviceClass"]==g_machineIdentity.deviceClass&&data["route"]=="msi-dinput","exact MSI identity and route");
  check(data["observedKeys"]==json::array({bit==kOemBitM1?"m1":"m2"})&&data["actionExecutionProven"]==false,"no invented rear key, dedicated key or action");
  check(data.contains("inputReceiptPowerScope")&&data["inputReceiptPowerScope"]==json::array({7,3,12}),"DInput observation must publish the power scope captured before the read");
 }
 events.clear();post(0);post(extra);post(kOemBitM1,2);post(kOemBitM1,3,3);post(kOemBitM1,3,4,true);
 check(events.empty(),"neutral, non-rear, stale source, stale rule and terminal click rejected");
 nativeOneXOemObserve(kOemBitM1,"keyboard-chord");check(events.empty(),"keyboard does not become DInput evidence");
 auto oldPower=activePower;
 ++activePower.suspendSerial;++activePower.observedNotificationSequence;
 const auto oldActions=actionEvaluations;
 post(kOemBitM1,3,4,false,&oldPower);
 check(events.empty()&&actionEvaluations==oldActions,"superseded observation cannot enter action routing");
 const SharedPowerV1 unknownPower; post(kOemBitM1,3,4,false,&unknownPower);
 check(events.empty()&&actionEvaluations==oldActions,"unknown capture cannot enter action routing");
 post(kOemBitM1);
 check(events.size()==1&&events[0]["value"]["inputReceiptPowerScope"]==json::array({7,4,13}),"current input publishes using its original scope");
 check(actionEvaluations==oldActions+1&&samePowerRevocation(evaluatedPower,activePower),"fresh MSI action carries the original read scope to the evaluator");
 events.clear();
 g_exitRequested=true;post(kOemBitM1);g_exitRequested=false;check(events.empty(),"exit rejects delivery");
 g_machineIdentity.family=YmccFamily::Rog;post(kOemBitM1);g_machineIdentity.family=YmccFamily::MsiClaw;check(events.empty(),"not a ROG source");
 throwOnEmit=true;const auto actionsBefore=actionEvaluations;post(kOemBitM1);check(actionEvaluations==actionsBefore+1,"presentation failure does not bypass evaluation");
 g_shortcutRecordingActive=true;post(kOemBitM1);check(recordingCalls==1&&actionEvaluations==actionsBefore+1,"presentation failure does not bypass recording or execute action");
 throwOnEmit=false;g_shortcutRecordingActive=false;events.clear();g_machineIdentity.family=YmccFamily::OneXPlayer;
 const auto savedSerial=activePower.suspendSerial;
 activePower=oldPower;
 const auto staleId=oemVirtualRetainKeyboardEdge(kOemBitM1,42);
 activePower.suspendSerial=savedSerial;++activePower.observedNotificationSequence;
 const auto staleEdge=oemVirtualTakeKeyboardEdge(kOemBitM1,staleId);
 check(staleEdge.sequence==staleId&&staleId!=0&&staleEdge.observationPower.suspendSerial==oldPower.suspendSerial,"queued keyboard edge retains capture identity");
 check(!oemVirtualTakeKeyboardEdge(kOemBitM1,staleId).sequence,"queued keyboard edge is retired once");
 nativeOneXOemObserve(staleEdge.mask,"keyboard-chord",&staleEdge.observationPower);
 check(events.empty(),"retained keyboard edge with prior suspend serial cannot publish");
 nativeOneXOemObserve(kOemBitM1,"keyboard-chord");
 check(events.empty(),"unscoped keyboard edge cannot borrow current Ready");
 const auto currentId=oemVirtualRetainKeyboardEdge(kOemBitM1,43);
 const auto currentEdge=oemVirtualTakeKeyboardEdge(kOemBitM1,currentId);
 ++activePower.publicationRevision;
 nativeOneXOemObserve(currentEdge.mask,"keyboard-chord",&currentEdge.observationPower);
 check(events.size()==1&&events[0]["value"]["inputReceiptPowerPublicationRevision"]==currentEdge.observationPower.publicationRevision&&
       currentEdge.observationPower.publicationRevision<activePower.publicationRevision,"keyboard edge keeps its capture publication when delivery is late");
 check(events.size()==1&&events[0]["value"]["inputReceiptPowerScope"]==json::array({7,4,13})&&events[0]["value"]["actionExecutionProven"]==false,"current keyboard edge carries its original scope without claiming action");
 for(const auto& [family,route]:std::array{std::pair{YmccFamily::Gpd,"gpd-hid"},std::pair{YmccFamily::OneXPlayer,"onex-hid"}}){
  g_machineIdentity.family=family;events.clear();
  nativeOneXOemObserve(kOemBitM1,route,&oldPower);
  check(events.empty(),std::string(route)+" rejects an old read");
  nativeOneXOemObserve(kOemBitM1,route);
  check(events.empty(),std::string(route)+" rejects an unscoped read");
  nativeOneXOemObserve(kOemBitM1,route,&activePower);
  check(events.size()==1&&events[0]["value"]["inputReceiptPowerScope"]==json::array({7,4,13}),std::string(route)+" preserves the scope of a current read");
 }
 g_nativeKeyboardShortcuts={{kOemBitM1,{}}};
 for(auto source:{OemProducerId::Gpd,OemProducerId::OneX,OemProducerId::OneXX2Rear,OemProducerId::OneXX2Home}){
  OemProducerEdgeReceipt r;r.source=source;r.generation=3;r.ruleEpoch=4;r.mask=r.combinedMask=kOemBitM1;
  r.terminalClick=source==OemProducerId::OneXX2Home;
  const auto actions=actionEvaluations, clicks=homeDispatches, records=recordingCalls;
  r.observationPower=oldPower;queue.push_back(r);nativeOemProducerDrain();
  check(queue.empty()&&actionEvaluations==actions&&homeDispatches==clicks,"stale HID receipt is retired without action or click");
  g_shortcutRecordingActive=true;queue.push_back(r);nativeOemProducerDrain();
  check(queue.empty()&&recordingCalls==records,"stale HID receipt is retired without recording");
  r.observationPower=activePower;queue.push_back(r);nativeOemProducerDrain();
  check(recordingCalls==records+1,"fresh HID receipt can still record");
  g_shortcutRecordingActive=false;queue.push_back(r);nativeOemProducerDrain();
  check((r.terminalClick?homeDispatches==clicks+1:actionEvaluations==actions+1)&&samePowerRevocation(evaluatedPower,activePower),"fresh HID receipt routes the original scope after stale retirement");
 }
 g_nativeKeyboardShortcuts={{kOemBitM1,{},"double"}};
 OemProducerEdgeReceipt click;click.source=OemProducerId::OneXX2Home;click.generation=3;click.ruleEpoch=4;click.terminalClick=true;click.mask=kOemBitM1;
 const auto sendClick=[&](uint64_t tick){click.capturedAt=tick;click.observationPower=activePower;queue.push_back(click);nativeOemProducerDrain();};
 const auto priorClicks=homeDispatches;
 sendClick(100);check(homeDispatches==priorClicks,"first Home click waits for its partner");
 ++activePower.suspendSerial;++activePower.observedNotificationSequence;
 sendClick(150);check(homeDispatches==priorClicks,"first Home click after wake cannot pair through sleep");
 sendClick(200);check(homeDispatches==priorClicks+1&&samePowerRevocation(evaluatedPower,activePower),"two fresh Home clicks can dispatch in the new scope");
 g_machineIdentity={YmccFamily::AsusRogAllyX,"HandheldCompanion.Devices.XboxROGAllyX"};
 events=json::array();g_nativeKeyboardShortcuts.clear();g_shortcutRecordingActive=false;
 OemProducerEdgeReceipt front;front.source=OemProducerId::RogClick;front.generation=3;front.ruleEpoch=g_oemShortcutEdgeEpoch;
 front.terminalClick=true;front.observationPower=activePower;
 const auto submitFront=[&](unsigned char code,uint64_t mask){front.clickCode=code;front.mask=mask;queue.push_back(front);nativeOemProducerDrain();};
 submitFront(166,1);g_shortcutRecordingActive=true;const auto priorRecords=recordingCalls;submitFront(147,2);
 check(recordingCalls==priorRecords+1&&events.size()==2&&events[0]["value"]["observedKeys"][0]=="cc"&&
       events[1]["value"]["observedKeys"][0]=="lib"&&events[1]["value"]["recording"]==true,"ROG physical clicks observed even without binding or while recording");
 g_shortcutRecordingActive=false;submitFront(56,extra);submitFront(236,1);submitFront(166,3);
 front.generation=2;submitFront(166,1);front.generation=3;front.observationPower=oldPower;submitFront(147,2);
 nativeOneXOemObserve(1,"rog-hid-click");nativeOneXOemObserve(1,"keyboard-chord",&activePower);
 check(events.size()==2,"reject stale, legacy, unrelated, malformed ROG clicks");
 nativeOneXOemObserve(0,"rog-embedded-guide",&activePower);
 check(events.size()==3&&events[2]["value"]["observedKeys"][0]=="rog-xbox-guide"&&
       events[2]["value"]["inputReceiptPowerPublicationRevision"]==activePower.publicationRevision,"Guide edge scoped");
 std::cout<<"MSI_REAR_OBSERVED_EDGE_OK checks="<<checks<<" hardware_io=none\n";
}
`;
const cppFile = path.join(out, 'probe.cpp');
const exe = path.join(out, 'probe.exe');
const buildFile = path.join(out, 'build.cmd');
fs.writeFileSync(cppFile, cpp);
const vcvars = 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
fs.writeFileSync(buildFile, calibrationToolchainPreamble(vcvars, {boundInheritedPath:true}) +
  `cl /nologo /std:c++20 /utf-8 /EHsc /MT /I"${path.join(repo, 'deps/json')}" /I"${path.join(repo, 'native')}" "${cppFile}" /Fe"${exe}"\r\nexit /b %errorlevel%\r\n`);
for (const [file, command, args] of [['BUILD.log','cmd.exe',['/d','/c',buildFile]], ['RUN.log',exe,[]]]) {
  const run = spawnSync(command, args, {cwd:out, encoding:'utf8', windowsHide:true, timeout:60000});
  const output = (run.stdout || '') + (run.stderr || '');
  fs.writeFileSync(path.join(out, file), output);
  assert.equal(run.status, 0, output || run.error?.message);
  if (file === 'RUN.log') console.log(output.trim());
}
