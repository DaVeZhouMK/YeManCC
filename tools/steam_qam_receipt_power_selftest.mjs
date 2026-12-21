import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  calibrationFixtureChildEnvironment,
  calibrationToolchainPreamble,
  makeFreshCalibrationFixtureOutput,
  withCalibrationRun,
} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root=path.resolve(import.meta.dirname,'..');
const workspace=path.resolve(root,'../../..');
const args=process.argv.slice(2);
assert(args.length===1,'Expected a new evidence directory or --receipt-only');
const receiptOnly=args[0]==='--receipt-only';
assert(receiptOnly||!args[0].startsWith('--'),'Unknown QAM fixture option');
await withCalibrationRun(workspace,receiptOnly,async (ownedScratch,retireScratch)=>{
const out=ownedScratch??makeFreshCalibrationFixtureOutput(workspace,path.resolve(args[0]));
try {
const mainPath=path.join(root,'native/main.cpp');
const mainBytes=fs.readFileSync(mainPath);
const main=mainBytes.toString('utf8');
const begin=main.indexOf('static void nativeFrontendButtonReceipt(');
const end=main.indexOf('static bool nativeFrontendButtonSendGamebar()',begin);
assert(begin>=0&&end>begin);
const receipt=main.slice(begin,end);
const emit=main.indexOf('static bool nativeYmccShortcutEmit(');
const frontendBegin=main.indexOf('    if (action == "input.frontendButton") {',emit);
const frontendEnd=main.indexOf('    if (action == "os.returnDesktop") {',frontendBegin);
assert(emit>=0&&frontendBegin>emit&&frontendEnd>frontendBegin);
const frontend=main.slice(frontendBegin,frontendEnd);
const cpp=String.raw`
#include <atomic>
#include <cassert>
#include <cstring>
#include <functional>
#include <iostream>
#include "json.hpp"
#include "shortcut_action_protocol.h"
#include "shortcut_frontend_button.h"
using json=nlohmann::json;
using uint64_t=std::uint64_t;
using namespace ymcc::sleeppower;
namespace ymcc {
namespace qamfollowup { static int snapshot(){return 0;} static void abandon(int){} } }
static SharedPowerV1 live;
static thread_local SharedPowerV1 g_gamepadSerialReady;
static int __cdecl readSharedSystemPower(SharedPowerV1* out,std::uint32_t){*out=live;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return capturePower(readSharedSystemPower,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& value){return powerCurrent(readSharedSystemPower,value);}
static json receiptLog,event,promptScope,promptPublication;
static std::string promptState;
static bool gamepadSerialTryPostEvent(const char*,const json& value,unsigned long long,unsigned long long){event=value;return true;}
static void appendNativeLifecycleLog(const char*,const json& value){receiptLog=value;}
static void nativeShortcutFeedback(const char*,const char* state,const char*,const char*,const json&,
    unsigned long long,unsigned long long,const json* scope,const json* publication){
    promptState=state;promptScope=*scope;promptPublication=*publication;
}
static std::atomic<bool> g_inputReady{true},g_exitRequested{},g_shortcutRecordingActive{};
static bool sgVirtualWriterAllowedNow(){return true;}
static uint64_t currentPowerGeneration(){return live.generation;}
static constexpr uint64_t kOemShortcutUnboundEpoch=0;
static std::atomic<uint64_t> g_oemShortcutEdgeEpoch{1};
namespace GamepadSerialEvent { static unsigned long long captureRevision(){return 1;} static bool currentRevision(unsigned long long revision){return revision==1;} }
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
struct GamepadStatusOverlayStub { unsigned accessoryDemand() const {return 0;} };
static GamepadStatusOverlayStub g_gamepadStatusOverlay;
static void gamepadStatusSteamShortcut(bool,const SharedPowerV1&,unsigned){}
static bool queueAccepts=true,retireAfterSend=false;
static int sends=0;
static json menuReply={{"ok",true},{"keyDelivered",true},{"runtimeAccepted",false}};
static bool nativeYmccShortcutSubmit(std::function<void()> fn,SerialJobKind,uint64_t,uint64_t,uint64_t,bool,OemProducerTokens){
    if(queueAccepts)job=std::move(fn);
    return queueAccepts;
}
static json nativeSteamMenuButton(bool,const std::function<bool()>& allowed,json,uint64_t,uint64_t,const NativeSteamQamOrigin*){
    assert(allowed());++sends;if(retireAfterSend)++live.observedNotificationSequence;
    return menuReply;
}
`+receipt+String.raw`
#include "shortcut_steam_buttons.h"
static bool focusMainWindowIsForeground(){return false;}
static void focusBeginReturnToPreviousWindow(uint64_t){}
static unsigned pulses=0;
static struct {bool request(uint64_t,uint64_t){++pulses;return true;}} g_frontendButtonPulse;
static uint64_t nativeFrontendButtonTargetEpoch(ymcc::FrontendButton){return 1;}
static bool nativeFrontendButtonSendGamebar(){++pulses;return true;}
static bool localFrontend(const std::string& action,int delta){
    const uint64_t sourceEpoch=0,wmiGeneration=0,wmiSequence=0;
    const bool keyboardWmiFallback=false;
    OemProducerTokens producerTokens;
`+frontend+String.raw`
    return false;
}
int main(){
    live.publicationRevision=12;live.generation=7;live.suspendSerial=2;live.observedNotificationSequence=3;live.flags=kKnown|kHardwareAllowed;
    auto submit=[] {return nativeSteamShortcutEmit(ymcc::FrontendButton::SteamQuickAccess,0,0,0,false,{});};
    assert(submit());++live.observedNotificationSequence;++live.publicationRevision;job();
    assert(sends==0 && event.is_null() && promptScope.is_null());
    assert(receiptLog.at("powerScope")==json::array({7,2,3}) && receiptLog.at("powerPublicationRevision")==12 && !receiptLog.at("ok").get<bool>());
    retireAfterSend=true;assert(submit());++live.publicationRevision;job();
    assert(sends==1 && live.observedNotificationSequence==5 && event.is_null() && promptScope.is_null());
    assert(receiptLog.at("powerScope")==json::array({7,2,4}) && receiptLog.at("powerPublicationRevision")==13 && receiptLog.at("ok").get<bool>());
    queueAccepts=false;assert(!submit() && event.at("powerScope")==json::array({7,2,5}) && event.at("powerPublicationRevision")==14 && event.at("reason")=="action-queue-unavailable");
    assert(promptScope==event.at("powerScope") && promptPublication==14);
    event=nullptr;promptScope=nullptr;live.flags=kKnown;
    assert(!submit() && event.is_null() && promptScope.is_null());
    assert(!receiptLog.contains("powerScope") && !receiptLog.contains("powerPublicationRevision") && receiptLog.at("reason")=="input-power-gate");
    queueAccepts=true;retireAfterSend=false;live.flags=kKnown|kHardwareAllowed;
    g_gamepadSerialReady=live;++live.observedNotificationSequence;
    assert(!submit() && !localFrontend("input.frontendButton",4) && event.is_null() && promptScope.is_null() && sends==1 && pulses==0);
    g_gamepadSerialReady={};
    assert(localFrontend("input.frontendButton",4));++live.suspendSerial;job();
    assert(pulses==0 && event.is_null() && promptScope.is_null());
    assert(localFrontend("input.frontendButton",2));job();
    assert(pulses==1 && event.at("ok")==true && event.at("button")==2 && event.at("powerScope")==json::array({7,3,6}));
    assert(promptScope==event.at("powerScope") && promptPublication==event.at("powerPublicationRevision"));
    assert(submit());job();
    assert(sends==2 && event.at("ok")==true && event.at("button")==5 && event.at("powerScope")==json::array({7,3,6}));
    assert(promptScope==event.at("powerScope") && promptPublication==event.at("powerPublicationRevision"));
    const json target={{"buttonDispatch","not-invoked"},{"routing",{{"wakeOverlayRefusal","menu-changed"}}}};
    const json rejected={{"ok",false},{"keyDelivered",false},{"mutated",false},{"menuTarget",target},
        {"reason","steam-menu-game-running-unpublished"}};
    nativeFrontendButtonReceipt(ymcc::FrontendButton::SteamQuickAccess,false,"steam-menu-unavailable",rejected,&live);
    assert(receiptLog.at("menuTarget")==target && event.at("menuTarget")==target);
    assert(event.at("keyDelivered")==false && event.at("liveReason")==rejected.at("reason"));
    const auto retired=live;
    ++live.suspendSerial;
    event=nullptr;
    nativeFrontendButtonReceipt(ymcc::FrontendButton::SteamQuickAccess,false,"steam-menu-unavailable",rejected,&retired);
    assert(receiptLog.at("menuTarget")==target && event.is_null() && sends==2);
    int cases=10;
    for(bool quick:{false,true})for(int scenario=0;scenario<5;++scenario){
        const auto key=quick?ymcc::FrontendButton::SteamQuickAccess:ymcc::FrontendButton::Steam;
        const int targetMenu=quick?2:1;
        const bool accepted=scenario<2,delivered=scenario<3;
        menuReply={{"ok",true},{"runtimeAccepted",accepted},{"before",scenario==1?targetMenu:0},
            {"menu",scenario==0?targetMenu:0},{"menuStateChanged",accepted}};
        if(scenario!=4)menuReply["keyDelivered"]=delivered;
        event=nullptr;promptState.clear();
        const int prior=sends;
        assert(nativeSteamShortcutEmit(key,0,0,0,false,{}));job();
        assert(sends==prior+1 && event.at("ok")==delivered);
        assert(promptState==(accepted?"applied":delivered?"pending":"failed"));
        if(scenario==2)assert(event.at("reason")== (quick?"steam-qam-delivered-unconfirmed":"steam-main-delivered-unconfirmed"));
        assert(event.at("menuBefore")==menuReply.at("before") && event.at("menuAfter")==menuReply.at("menu"));
        assert(event.at("menuStateChanged")==accepted);
        ++cases;
    }
    std::cout<<"STEAM_QAM_RECEIPT_POWER_OK cases="<<cases<<"\n";
}
`;
fs.writeFileSync(path.join(out,'fixture.cpp'),cpp);
const batch=path.join(out,'compile.cmd');
fs.writeFileSync(batch,calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+
  `cl /nologo /std:c++20 /utf-8 /EHsc /MT /W4 /WX /I"${path.join(root,'native')}" /I"${path.join(root,'deps/json')}" fixture.cpp /Fe:fixture.exe\r\nexit /b %errorlevel%\r\n`);
for(const [command,args,log] of [['cmd.exe',['/d','/c',batch],'build.log'],[path.join(out,'fixture.exe'),[],'result.log']]) {
  const isBuild = command === 'cmd.exe';
  const result=spawnSync(command,isBuild ? ['/d','/s','/c','""'+batch+'""'] : args,{cwd:out,env:calibrationFixtureChildEnvironment(out),encoding:'utf8',timeout:60000,windowsHide:true,windowsVerbatimArguments:isBuild});
  const text=(result.stdout||'')+(result.stderr||'');
  if (!receiptOnly) fs.writeFileSync(path.join(out,log),text);
  console.log(text);
  if (result.error) throw result.error;
  assert.equal(result.status,0);
}
if (!receiptOnly) {
  assert(fs.readFileSync(mainPath).equals(mainBytes), 'Native source changed during the fixture run');
  const objectPath=path.join(out,'fixture.obj');
  const original=fs.lstatSync(objectPath,{bigint:true});
  assert(original.isFile() && original.nlink===1n &&
    path.relative(objectPath,fs.realpathSync.native(objectPath))==='', 'Expected a private build object');
  const sha256=createHash('sha256').update(fs.readFileSync(objectPath)).digest('hex');
  const current=fs.lstatSync(objectPath,{bigint:true});
  assert(current.isFile() && current.nlink===1n && current.dev===original.dev &&
    current.ino===original.ino && current.size===original.size && current.ctimeNs===original.ctimeNs,
    'Fixture build object changed');
  fs.unlinkSync(objectPath);
  assert(!fs.lstatSync(objectPath,{throwIfNoEntry:false}), 'Fixture build object remains');
  fs.appendFileSync(path.join(out,'result.log'),
    `YMCC_FIXTURE_CLEANUP_OK fixture.obj bytes=${original.size} sha256=${sha256}\n`);
}
} finally {
  if (receiptOnly) {
    const retired=retireScratch();
    console.error(`YMCC_FIXTURE_CLEANUP_OK: ${retired.files} files, ${retired.bytes} bytes`);
  }
}
});
