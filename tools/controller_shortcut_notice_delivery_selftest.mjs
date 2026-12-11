import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root = path.resolve(import.meta.dirname, '..');
const [option, out, ...extra] = process.argv.slice(2);
assert(option === '--out' && out && path.isAbsolute(out) && !extra.length && !fs.existsSync(out), 'Use --out with an absolute, new directory');
fs.mkdirSync(out, { recursive: true });
const read = file => fs.readFileSync(path.join(root, file));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const inputs = ['native/main.cpp', 'native/shortcut_feedback_native.h', 'native/shortcut_action_protocol.h', 'native/sleep_power_state.h', 'native/keyboard_shortcut_sequence.h', 'native/keyboard_shortcut_sequence_runtime.h', 'native/ipc_result_mailbox.h', 'deps/json/json.hpp', 'tools/controller_shortcut_notice_delivery_selftest.mjs'];
const sourceHashes = Object.fromEntries(inputs.map(file => [file, hash(read(file))]));
const main = read('native/main.cpp').toString('utf8');
const declarations = [
  /^#define WM_GAMEPAD_SERIAL_EVENT .*$/m,
  /^static thread_local unsigned long long g_gamepadSerialActionPower=.*;$/m,
  /^static auto\* const g_gamepadSerialEventMailbox = .*;$/m,
  /^static constexpr WPARAM kSteamTrackerCompletionMessageTag=.*;$/m,
].map(pattern => { const match = main.match(pattern); assert(match, String(pattern)); return match[0]; });
const receiver = main.match(/^    case WM_GAMEPAD_SERIAL_EVENT: \{\r?\n[\s\S]*?^    \}/m)?.[0];
assert(receiver?.includes('g_gamepadSerialEventMailbox->take('));
const keyboardOwner = extract(read('native/keyboard_shortcut_sequence_runtime.h').toString('utf8'), 'NativeKeyboardSequenceOwner', 'class').code;
const source = `#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <json.hpp>
#include <atomic>
#include <array>
#include <condition_variable>
#include <chrono>
#include <cstring>
#include <iostream>
#include <optional>
#include <map>
#include <stdexcept>
#include <thread>
#include <vector>
#include "ipc_result_mailbox.h"
#include "shortcut_action_protocol.h"
#include "keyboard_shortcut_sequence.h"
using json=nlohmann::json;
namespace ymcc::gyro_telemetry { struct Record {}; }
static HWND g_hwnd=nullptr;
static DWORD uiThread=0;
static std::atomic<bool> g_exitRequested{false};
static std::atomic<unsigned long long> power{1};
static unsigned long long currentPowerGeneration(){return power.load();}
static std::atomic<uint64_t> notification{11};
static thread_local ymcc::sleeppower::SharedPowerV1 g_gamepadSerialReady;
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,uint32_t size) noexcept {
 if(size!=sizeof(*out))return 0;
 *out={};out->generation=power.load();out->suspendSerial=3;
 out->observedNotificationSequence=notification.load();out->publicationRevision=4;
 out->flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
 return 1;
}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& out) noexcept {
 return ymcc::sleeppower::capturePower(&readSharedSystemPower,out);
}
static std::vector<json> delivered;
static unsigned wrongThread=0,retired=0;
static void ipc_emit(const std::string& event,json data){
 if(GetCurrentThreadId()!=uiThread){++wrongThread;return;}
 delivered.push_back({{"event",event},{"data",std::move(data)}});
}
static void appendNativeLifecycleLog(const char*,const json&){++retired;}
static void ipc_emit_owned_gyro_record(ymcc::gyro_telemetry::Record){}
static void ipc_emit_owned_gyro_telemetry(std::string,json){}
static std::atomic<unsigned long long> g_radialReadyDocument{0};
static HWND g_view=reinterpret_cast<HWND>(1);
struct FixtureChild { HWND view=reinterpret_cast<HWND>(1); };
static FixtureChild fixtureChild;
static std::map<int,FixtureChild*> g_children{{1,&fixtureChild}};
static bool revokeDuringWire=false;
static unsigned childPosts=0;
static bool ipc_post_json(int receiver,const json& message,const std::string&,std::optional<std::wstring>*,
                         const std::function<bool()>& current) {
 if(revokeDuringWire){revokeDuringWire=false;++notification;}
 if(!current())return false;
 if(receiver)++childPosts;
 else delivered.push_back(message);
 return true;
}
struct UiCostIpcScope{explicit UiCostIpcScope(const char*){}};
namespace axisCalibrationRuntime { bool watchDeliveryCurrent(const json&){throw std::logic_error("unselected axis event");} }
static bool radialSummonDeliveryCurrent(const json&){throw std::logic_error("unselected radial summon");}
struct UiCostSerialScope{explicit UiCostSerialScope(const char*){}};
struct UnusedDispatcher { void retire(){} bool drain(std::uintptr_t){return false;} };
static UnusedDispatcher unused;
static auto* g_steamTrackerCompletionDispatcher=&unused;
namespace GameSteamContext { void cancelCompletionNotice(){} void retryCompletionNoticeOnMainEvent(){} }
${extract(main, 'GamepadSerialEvent', 'struct').code};
${declarations.join('\n')}
${extract(main, 'gamepadSerialTryPostEvent').code}
#include "shortcut_feedback_native.h"
${extract(main, 'radialShortcutFeedbackDocumentCurrent').code}
${extract(main, 'ipc_emit_shortcut_feedback').code}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& scope) noexcept {
 return ymcc::sleeppower::powerCurrent(&readSharedSystemPower,scope);
}
static std::array<std::atomic<unsigned char>,256> g_keyboardSequenceInputFence{};
static DWORD nativeKeyboardShortcutInputFlags(WORD){return 0;}
namespace ymcc::keyboardEvents { enum class SourceId{NativeKeyboardShortcut}; }
static std::mutex inputMx;
static std::condition_variable inputCv;
static std::vector<std::pair<WORD,bool>> inputTrace;
static UINT keyboardSelfSendWithEvidence(ymcc::keyboardEvents::SourceId,UINT count,const INPUT* input){
 std::lock_guard lock(inputMx);
 inputTrace.emplace_back(input->ki.wVk,(input->ki.dwFlags&KEYEVENTF_KEYUP)!=0);
 if(inputTrace.size()==1)++notification; // Revoked between two downs of the original chord.
 inputCv.notify_all();return count;
}
#define GetAsyncKeyState(key) (0)
${keyboardOwner};
#undef GetAsyncKeyState
static LRESULT CALLBACK windowProc(HWND h,UINT message,WPARAM w,LPARAM l){
 switch(message){${receiver}}
 return DefWindowProcW(h,message,w,l);
}
static unsigned checks=0;
static void check(bool pass,const char* reason){++checks;if(!pass)throw std::runtime_error(reason);}
static void drain(){MSG m;while(PeekMessageW(&m,g_hwnd,WM_GAMEPAD_SERIAL_EVENT,WM_GAMEPAD_SERIAL_EVENT,PM_REMOVE))DispatchMessageW(&m);}
static void reportOnWorker(const char* action,const char* state,unsigned long long generation=0,unsigned long long revision=0){
 std::thread worker([=]{nativeShortcutFeedback(action,state,"Fixture","Notice queued",json::object(),generation,revision);});
 worker.join();
}
int main(){
 uiThread=GetCurrentThreadId();
 WNDCLASSW cls{};cls.hInstance=GetModuleHandleW(nullptr);cls.lpfnWndProc=windowProc;cls.lpszClassName=L"YmccShortcutNoticeDeliveryFixture";
 if(!RegisterClassW(&cls))return 2;
 g_hwnd=CreateWindowExW(0,cls.lpszClassName,L"",0,0,0,0,0,HWND_MESSAGE,nullptr,cls.hInstance,nullptr);
 if(!g_hwnd)return 3;
 int exitCode=0;
 try{
  for(const char* action:{"window.summon","window.hideToTray"}){
   for(const char* state:{"applied","pending","failed"}){
    reportOnWorker(action,state);
    MSG m;
    check(!PeekMessageW(&m,g_hwnd,WM_GAMEPAD_SERIAL_EVENT,WM_GAMEPAD_SERIAL_EVENT,PM_NOREMOVE),"window shortcuts do not queue notices");
   }
  }
  reportOnWorker("display.brightnessAdjust","applied");
  check(delivered.empty()&&!wrongThread,"worker cannot call the renderer");
  drain();check(delivered.size()==1&&delivered.back().at("event")=="input.shortcutFeedback","worker delivers once through the real window receiver");
  drain();check(delivered.size()==1,"message cannot be consumed twice");
  reportOnWorker("mouse.toggle","pending");++notification;drain();
  check(delivered.size()==1,"same-generation newer power receipt must retire queued notice");
  reportOnWorker("mouse.toggle","pending");revokeDuringWire=true;const auto childBefore=childPosts;drain();
  check(delivered.size()==1&&childPosts==childBefore&&!revokeDuringWire,"conversion revocation must retire main and child delivery");
  const auto droppedBefore=retired;
  reportOnWorker("mouse.toggle","pending");power=2;drain();
  check(delivered.size()==1&&retired==droppedBefore+1,"old power generation is retired on the UI thread");
  reportOnWorker("keyboard.sequence","failed");GamepadSerialEvent::rulesPublished();drain();
  check(delivered.size()==1&&retired==droppedBefore+2,"old configuration is retired on the UI thread");
  GamepadSerialEvent::RulesApplied=GamepadSerialEvent::RulesRequired.load();
  reportOnWorker("keyboard.sequence","applied",1,1);drain();
  check(delivered.size()==1&&retired==droppedBefore+2,"already expired worker scope cannot post");
  reportOnWorker("mouse.toggle","pending");drain();
  check(delivered.size()==2&&delivered.back().at("data").at("powerGeneration")==2&&delivered.back().at("data").at("state")=="pending","fresh notices route after scope replacement");
  reportOnWorker("display.brightnessAdjust","applied");g_exitRequested=true;drain();
  check(delivered.size()==2&&!wrongThread,"shutdown suppresses queued notices");
  g_exitRequested=false;
  ymcc::sleeppower::SharedPowerV1 source;
  check(captureSharedPowerLifecycle(source),"capture current shared shortcut scope");
  const ymcc::ShortcutActionMailbox::PowerScope scope{source.generation,source.suspendSerial,source.observedNotificationSequence};
  ymcc::ShortcutActionMailbox mailbox("fixture");
  const auto ticket=mailbox.issueResultTicket("power.tdpAdjust",scope,1,1,1,[]{return true;},source.publicationRevision);
  const auto id=ticket.at("id").get<std::string>();
  check(!mailbox.claim(id,2).empty(),"claim exact TDP outcome once");
  const auto feedback=mailbox.complete(id,{{"state","applied"},{"title","TDP"},{"message","done"}},3,3);
  check(feedback.at("powerScope")==ticket.at("powerScope")&&
        feedback.at("powerPublicationRevision")==ticket.at("powerPublicationRevision"),"completion retains original power scope and exact publication");
  ipc_emit_shortcut_feedback(feedback,0);
  check(delivered.size()==3,"scoped completion reaches current renderer");
  ++notification;ipc_emit_shortcut_feedback(feedback,0);
  check(delivered.size()==3,"completed action's stale notice is not delivered again");
  {
   NativeKeyboardSequenceOwner owner;
   ymcc::keyboardSequence::Plan chord;chord.steps.push_back({{{'7',false},{'8',false}},2000});
   check(!owner.submit("old",chord,[]{return true;},source,0),"retired same-generation scope rejects worker admission");
   check(captureSharedPowerLifecycle(source)&&owner.submit("live",chord,[]{return true;},source,0),"fresh scope reaches actual keyboard owner");
   {std::unique_lock lock(inputMx);
    check(inputCv.wait_for(lock,std::chrono::seconds(2),[]{return inputTrace.size()>=2;}),"worker returns the owned key without new key-down");}
   owner.stop();
   check(inputTrace==std::vector<std::pair<WORD,bool>>{{'7',false},{'7',true}},"mid-chord revocation retains key-up and denies subsequent down");
  }
  std::cout<<json{{"pass",true},{"checks",checks},{"wrongThread",wrongThread},{"retired",retired},{"delivered",delivered}}.dump(2);
 }catch(const std::exception& error){std::cerr<<error.what();exitCode=1;}
 g_gamepadSerialEventMailbox->retire();DestroyWindow(g_hwnd);g_hwnd=nullptr;
 return exitCode;
}
`;
const cpp = path.join(out, 'notice.cpp');
const exe = path.join(out, 'notice.exe');
const driver = path.join(out, 'compile.cmd');
fs.writeFileSync(cpp, source);
fs.writeFileSync(driver, calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat') +
  `cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /I"${path.join(root, 'native')}" /I"${path.join(root, 'deps/json')}" "${cpp}" /Fe"${exe}" /link user32.lib\r\nexit /b %errorlevel%\r\n`);
const build = spawnSync('cmd.exe', ['/d', '/c', driver], { cwd: out, windowsHide: true, encoding: 'utf8', timeout: 60000 });
fs.writeFileSync(path.join(out, 'build.log'), (build.stdout ?? '') + (build.stderr ?? ''));
assert.equal(build.status, 0, 'Notice fixture compilation failed');
const run = spawnSync(exe, [], { cwd: out, windowsHide: true, encoding: 'utf8', timeout: 15000 });
fs.writeFileSync(path.join(out, 'run.log'), (run.stdout ?? '') + (run.stderr ?? ''));
assert.equal(run.status, 0, 'Notice delivery fixture failed');
for (const [file, expected] of Object.entries(sourceHashes)) assert.equal(hash(read(file)), expected, `Input changed: ${file}`);
const result = { ...JSON.parse(run.stdout), sourceHashes, scope: 'Actual Win32 PostMessage and production receipt producer/receiver; in-memory IPC receiver/power ports and keyboard send terminal; no product process, COM delivery or device I/O' };
fs.writeFileSync(path.join(out, 'RESULT.json'), JSON.stringify(result, null, 2));
console.log(`Shortcut notice UI delivery: ${result.checks} checks passed`);
