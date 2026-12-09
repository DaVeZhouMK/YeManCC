import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { calibrationToolchainPreamble } from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root=path.resolve(import.meta.dirname,'..');
assert(process.argv[2],'Expected a new evidence directory');
const out=path.resolve(process.argv[2]);
fs.mkdirSync(out);
const main=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8');
const begin=main.indexOf('static void nativeFrontendButtonReceipt(');
const end=main.indexOf('static bool nativeFrontendButtonSendGamebar()',begin);
assert(begin>=0&&end>begin);
const receipt=main.slice(begin,end);
const cpp=String.raw`
#include <atomic>
#include <cassert>
#include <cstring>
#include <functional>
#include <iostream>
#include "json.hpp"
#include "sleep_power_state.h"
using json=nlohmann::json;
using uint64_t=std::uint64_t;
using namespace ymcc::sleeppower;
namespace ymcc { enum class FrontendButton {Steam=1,SteamQuickAccess=5};
namespace qamfollowup { static int snapshot(){return 0;} static void abandon(int){} } }
static SharedPowerV1 live;
static int __cdecl read(SharedPowerV1* out,std::uint32_t){*out=live;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return capturePower(read,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& value){return powerCurrent(read,value);}
static json event;
static void ipc_emit(const char*,const json& value){event=value;}
static void appendNativeLifecycleLog(const char*,const json&){}
static void nativeShortcutFeedback(const char*,const char*,const char*,const char*){}
static std::atomic<bool> g_inputReady{true},g_exitRequested{},g_shortcutRecordingActive{};
static bool sgVirtualWriterAllowedNow(){return true;}
static uint64_t currentPowerGeneration(){return live.generation;}
static constexpr uint64_t kOemShortcutUnboundEpoch=0;
static std::atomic<uint64_t> g_oemShortcutEdgeEpoch{1};
namespace GamepadSerialEvent { static int captureRevision(){return 0;} static bool currentRevision(int){return true;} }
static uint64_t GetTickCount64(){return 0;}
static uint64_t nativeSteamMenuColdDeadline(uint64_t){return 0;}
struct NativeSteamQamOrigin{};
static NativeSteamQamOrigin nativeSteamQamOrigin(){return {};}
struct OemProducerTokens{};
static bool oemProducerTokensCurrent(OemProducerTokens){return true;}
static bool msiWmiGenerationCurrent(uint64_t){return true;}
static bool msiWmiShortcutAuthoritative(){return false;}
static bool radialHasInputOwner(){return false;}
enum class SerialJobKind { ExternalInjection };
static std::function<void()> job;
static bool queueAccepts=true,retireAfterSend=false;
static int sends=0;
static bool nativeYmccShortcutSubmit(std::function<void()> fn,SerialJobKind,uint64_t,uint64_t,uint64_t,bool,OemProducerTokens){
    if(queueAccepts)job=std::move(fn);
    return queueAccepts;
}
static json nativeSteamMenuButton(bool,const std::function<bool()>& allowed,json,uint64_t,uint64_t,const NativeSteamQamOrigin*){
    assert(allowed());++sends;if(retireAfterSend)++live.observedNotificationSequence;
    return {{"ok",true},{"keyDelivered",true},{"runtimeAccepted",false}};
}
`+receipt+String.raw`
#include "shortcut_steam_buttons.h"
int main(){
    live.generation=7;live.suspendSerial=2;live.observedNotificationSequence=3;live.flags=kKnown|kHardwareAllowed;
    auto submit=[] {return nativeSteamShortcutEmit(ymcc::FrontendButton::SteamQuickAccess,0,0,0,false,{});};
    assert(submit());++live.observedNotificationSequence;job();
    assert(sends==0 && event.at("powerScope")==json::array({7,2,3}) && !event.at("ok").get<bool>());
    retireAfterSend=true;assert(submit());job();
    assert(sends==1 && live.observedNotificationSequence==5 && event.at("powerScope")==json::array({7,2,4}) && event.at("ok").get<bool>());
    queueAccepts=false;assert(!submit() && event.at("powerScope")==json::array({7,2,5}) && event.at("reason")=="action-queue-unavailable");
    live.flags=kKnown;assert(!submit() && !event.contains("powerScope") && event.at("reason")=="input-power-gate");
    std::cout<<"STEAM_QAM_RECEIPT_POWER_OK cases=4\n";
}
`;
fs.writeFileSync(path.join(out,'fixture.cpp'),cpp);
const batch=path.join(out,'compile.cmd');
fs.writeFileSync(batch,calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+
  `cl /nologo /std:c++20 /utf-8 /EHsc /MT /W4 /WX /I"${path.join(root,'native')}" /I"${path.join(root,'deps/json')}" fixture.cpp /Fe:fixture.exe\r\nexit /b %errorlevel%\r\n`);
for(const [command,args,log] of [['cmd.exe',['/d','/c',batch],'build.log'],[path.join(out,'fixture.exe'),[],'result.log']]) {
  const result=spawnSync(command,args,{cwd:out,encoding:'utf8',timeout:60000});
  const text=(result.stdout||'')+(result.stderr||'');
  fs.writeFileSync(path.join(out,log),text);console.log(text);
  assert.equal(result.status,0);
}
