#include <windows.h>
#include <iostream>
#include <string>
#include <vector>
#include <stdexcept>
#include <functional>
#include "json.hpp"
#include "sleep_power_state.h"
using json=nlohmann::json;
enum class YmccFamily {Unknown,AsusRogAlly,AsusRogAllyX,AsusRogAllyClassic,AsusRogAllyXClassic};
struct {YmccFamily family=YmccFamily::Unknown;std::string deviceClass;} g_machineIdentity;
static HWND g_hwnd=nullptr;static bool realTimer=false,timerOn=false,writeOk=true,compatible=true;static ULONGLONG fakeNow=0, lastWriteTick=0;static int writes=0,checks=0;static json disk;
static ymcc::sleeppower::SharedPowerV1 publicPower;
static bool losePowerOnSettingsLock=false;
static bool losePowerBeforeReplace=false,losePowerAfterReplace=false;
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,std::uint32_t){*out=publicPower;return 1;}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& out){return ymcc::sleeppower::capturePower(readSharedSystemPower,out);}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& power){return ymcc::sleeppower::powerCurrent(readSharedSystemPower,power);}
struct SettingsFileGuard{SettingsFileGuard(){if(losePowerOnSettingsLock)++publicPower.suspendSerial;}};static std::wstring YM_SETTINGS_FILE=L"memory-only";
static std::string ymSettingsReadRaw(const std::wstring&){return disk.dump();}
static json ymSettingsReadUnlocked(){return disk;}static json ymSettingsRead(){return disk;}
static bool ymSettingsHasCompatibleWriteBase(const std::string&,const json&){return compatible;}
static bool cpuUvCommitTrialDocument(const std::string& next,const json&,const std::function<bool()>& current){
 if(losePowerBeforeReplace)++publicPower.suspendSerial;
 if(!writeOk||!current())return false;
 if(realTimer)lastWriteTick=::GetTickCount64();
 disk=json::parse(next);++writes;
 if(losePowerAfterReplace)++publicPower.suspendSerial;
 return true;
}
static json trialEvent;
static void ipc_emit(const std::string& event,const json& value){if(event=="cpu.undervolt.state")trialEvent=value;}
static ULONGLONG testNow(){return realTimer?::GetTickCount64():fakeNow;}
static UINT_PTR testSetTimer(HWND h,UINT_PTR id,UINT ms,TIMERPROC proc){timerOn=true;return realTimer?::SetTimer(h,id,ms,proc):id;}
static BOOL testKillTimer(HWND h,UINT_PTR id){timerOn=false;return realTimer?::KillTimer(h,id):TRUE;}
#define GetTickCount64 testNow
#define SetTimer testSetTimer
#define KillTimer testKillTimer
#include "cpu_undervolt_trial_native.h"
#undef GetTickCount64
#undef SetTimer
#undef KillTimer
static void check(const char* name,bool pass){++checks;std::cout<<name<<"="<<(pass?"PASS":"FAIL")<<std::endl;if(!pass)throw std::runtime_error(name);}
static json pref(int value=-5,bool enabled=true){return {{"schema",1},{"enabled",enabled},{"value",value},{"vendor","amd"},{"unit","co_step"},{"identity",{{"vendor","amd"},{"family","fixture"}}}};}
static json request(const json& p,unsigned long long token){return {{"token",token},{"preference",p},{"receipt",{{"accepted",true},{"vendor","amd"},{"unit","co_step"},{"requested",{{"value",p["enabled"].get<bool>()?p["value"].get<int>():0}}}}}};}
static void reset(){cpuUvTrialStop("reset");g_cpuUvTrial=CpuUvTrialState{};fakeNow=0;writes=0;writeOk=true;compatible=true;losePowerOnSettingsLock=false;losePowerBeforeReplace=false;losePowerAfterReplace=false;publicPower={};publicPower.generation=1;publicPower.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;g_machineIdentity.family=YmccFamily::Unknown;disk={{"schemaVersion",1},{"cpu",{{"otherSetting",44}}},{"input",{{"unchanged",true}}}};}
static json beginArgs(){return {{"powerScope",{publicPower.generation,publicPower.suspendSerial,publicPower.observedNotificationSequence}},{"powerPublicationRevision",publicPower.publicationRevision}};}
static json submitBegin(const json& args){return cpuUvTrialBegin(args);}
static json cpuUvTrialBegin(){return submitBegin(beginArgs());}
static void arm(const json& p){auto b=cpuUvTrialBegin();check("arm-accepted",cpuUvTrialArm(request(p,b["token"]))["pending"]==true);}
static LRESULT CALLBACK proc(HWND h,UINT m,WPARAM w,LPARAM l){if(m==WM_TIMER&&w==CPU_UV_TRIAL_TIMER){cpuUvTrialTick();return 0;}return DefWindowProcW(h,m,w,l);}
int main(int argc,char** argv){try{
 if(argc>1&&std::string(argv[1])=="--background"){
  realTimer=true;WNDCLASSW wc{};wc.lpfnWndProc=proc;wc.hInstance=GetModuleHandleW(nullptr);wc.lpszClassName=L"YMCCUvIsolatedTimer";RegisterClassW(&wc);g_hwnd=CreateWindowW(wc.lpszClassName,L"",0,0,0,0,0,HWND_MESSAGE,nullptr,wc.hInstance,nullptr);
  reset();arm(pref());const auto start=g_cpuUvTrial.started;
  while(::GetTickCount64()-start<34000&&writes==0){MsgWaitForMultipleObjects(0,nullptr,FALSE,100,QS_ALLINPUT);MSG msg;while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){TranslateMessage(&msg);DispatchMessageW(&msg);}}
  check("hidden-native-window-saves-after-30s-without-renderer",writes==1&&lastWriteTick>=start&&lastWriteTick-start>=30000&&!g_cpuUvTrial.pending);check("native-timer-retired-after-save",!timerOn);DestroyWindow(g_hwnd);return 0;
 }
 reset();arm(pref());fakeNow=29999;cpuUvTrialTick();check("no-early-persistence",writes==0&&g_cpuUvTrial.pending);disk["cpu"]["otherSetting"]=33;fakeNow=30000;cpuUvTrialTick();check("one-save-at-30s",writes==1&&g_cpuUvTrial.stage=="saved");check("unrelated-concurrent-data-preserved",disk["cpu"]["otherSetting"]==33&&disk["input"]["unchanged"]==true);cpuUvTrialTick();check("no-duplicate-save",writes==1);
 for(const auto reason:{"exit","interrupted","suspended"}){reset();arm(pref());fakeNow=29000;cpuUvTrialStop(reason);fakeNow=40000;cpuUvTrialTick();check(reason,writes==0&&!timerOn);}
 reset();auto first=cpuUvTrialBegin(),second=cpuUvTrialBegin();check("old-result-cannot-arm-new-trial",cpuUvTrialArm(request(pref(),first["token"]))["ok"]==false);check("new-token-still-works",cpuUvTrialArm(request(pref(),second["token"]))["pending"]==true);
 reset();const auto stalePublication=beginArgs();++publicPower.publicationRevision;arm(pref(-8));
 const auto currentTrial=cpuUvTrialSnapshot();
 check("same-scope-stale-begin-keeps-current-trial",submitBegin(stalePublication)["ok"]==false&&cpuUvTrialSnapshot()==currentTrial&&timerOn);
 reset();const auto oldApplying=cpuUvTrialBegin();++publicPower.publicationRevision;
 check("same-scope-stale-applying-cannot-arm",cpuUvTrialArm(request(pref(),oldApplying["token"]))["ok"]==false&&!timerOn);
 reset();const auto staleBegin=beginArgs();++publicPower.suspendSerial;arm(pref(-8));
 const auto freshTrial=cpuUvTrialSnapshot();const auto staleResult=submitBegin(staleBegin);
 check("late-begin-cannot-replace-current-trial",staleResult["ok"]==false&&cpuUvTrialSnapshot()==freshTrial&&timerOn);
 for(const auto& bad:{json::object(),json{{"powerScope",{1,-1,0}}},json{{"powerScope",{1,1,2}}}}){
  check("unbound-begin-keeps-current-trial",submitBegin(bad)["ok"]==false&&cpuUvTrialSnapshot()==freshTrial&&timerOn);
 }
 fakeNow=30000;cpuUvTrialTick();check("current-trial-saves-after-late-begin-rejected",writes==1&&disk["cpu"]["undervolt"]["value"]==-8);
 reset();arm(pref());auto restore=beginArgs();restore["restoreTrialToken"]=g_cpuUvTrial.token;
 arm(pref(-8));const auto successor=cpuUvTrialSnapshot();
 check("late-restore-begin-preserves-successor",submitBegin(restore)["ok"]==false&&cpuUvTrialSnapshot()==successor&&timerOn);
 for(const auto& invalid:{json(nullptr),json(true),json(-1),json("2"),json(double(g_cpuUvTrial.token))}){
  auto bad=restore;bad["restoreTrialToken"]=invalid;
  check("invalid-restore-token-cannot-retire-trial",submitBegin(bad)["ok"]==false&&cpuUvTrialSnapshot()==successor&&timerOn);
 }
 restore["restoreTrialToken"]=g_cpuUvTrial.token;
 fakeNow=30000;cpuUvTrialTick();const auto completed=cpuUvTrialSnapshot();
 check("restore-begin-after-save-does-not-rearm",submitBegin(restore)["ok"]==false&&cpuUvTrialSnapshot()==completed&&writes==1&&!timerOn);
 reset();arm(pref());restore=beginArgs();restore["restoreTrialToken"]=g_cpuUvTrial.token;
 const auto restored=submitBegin(restore);
 check("current-restore-begin-consumes-only-pending-trial",restored["ok"]==true&&restored["stage"]=="applying"&&!timerOn&&writes==0);
 restore["restoreTrialToken"]=g_cpuUvTrial.token;
 check("applying-not-a-cancellable-countdown",submitBegin(restore)["ok"]==false&&cpuUvTrialSnapshot()==restored);
 reset();arm(pref());const auto oldCancel=json{{"token",g_cpuUvTrial.token}};
 ++publicPower.suspendSerial;
 check("cancel-cannot-consume-old-scope-before-projection",cpuUvTrialCancel(oldCancel)["ok"]==false&&timerOn);
 arm(pref(-8));const auto cancelTarget=cpuUvTrialSnapshot();
 check("late-and-unbound-cancel-cannot-stop-current-trial",cpuUvTrialCancel(oldCancel)["ok"]==false&&cpuUvTrialCancel(json::object())["ok"]==false&&cpuUvTrialSnapshot()==cancelTarget&&timerOn);
 fakeNow=30000;cpuUvTrialTick();check("late-cancel-leaves-new-trial-free-to-save",writes==1&&disk["cpu"]["undervolt"]["value"]==-8);
 reset();arm(pref());check("cancel-current-token-stops-without-save",cpuUvTrialCancel(json{{"token",g_cpuUvTrial.token}})["stage"]=="cancelled"&&!timerOn&&writes==0);
 reset();auto beforeSleep=cpuUvTrialBegin();++publicPower.suspendSerial;check("coalesced-ready-rejects-old-apply-receipt",cpuUvTrialArm(request(pref(),beforeSleep["token"]))["ok"]==false&&!timerOn&&g_cpuUvTrial.stage=="suspended");arm(pref());
 reset();publicPower.flags|=ymcc::sleeppower::kNotificationPending;auto pendingSleep=cpuUvTrialBegin();check("pending-sleep-rejects-new-begin",pendingSleep["ok"]==false&&!timerOn);publicPower.flags&=~ymcc::sleeppower::kNotificationPending;check("rejected-begin-cannot-arm-after-ready",cpuUvTrialArm(request(pref(),g_cpuUvTrial.token))["ok"]==false);arm(pref());
 reset();arm(pref());++publicPower.publicationRevision;check("metadata-publication-keeps-current-trial",!cpuUvTrialPowerChanged()&&timerOn);++publicPower.generation;fakeNow=30000;cpuUvTrialTick();check("missed-suspend-broadcast-cannot-save-on-wake",writes==0&&!timerOn&&g_cpuUvTrial.stage=="suspended");arm(pref(-8));fakeNow=60000;cpuUvTrialTick();check("fresh-post-wake-trial-saves",writes==1&&disk["cpu"]["undervolt"]["value"]==-8);
 reset();arm(pref());++publicPower.suspendSerial;check("public-projection-retires-timer",cpuUvTrialPowerChanged()&&!timerOn&&!g_cpuUvTrial.pending&&!cpuUvTrialPowerChanged());
 reset();arm(pref());const auto oldTrial=cpuUvTrialSnapshot();++publicPower.suspendSerial;
 const auto caughtUp=cpuUvTrialSnapshot();
 check("wake-read-before-projection-retires-old-trial",oldTrial["pending"]==true&&caughtUp["pending"]==false&&caughtUp["stage"]=="suspended"&&caughtUp["token"].get<unsigned long long>()>oldTrial["token"].get<unsigned long long>()&&!timerOn&&writes==0);
 fakeNow=30000;cpuUvTrialTick();check("late-timer-and-projection-cannot-reopen-retired-trial",!cpuUvTrialPowerChanged()&&cpuUvTrialSnapshot()==caughtUp&&writes==0);
 reset();arm(pref());losePowerOnSettingsLock=true;fakeNow=30000;cpuUvTrialTick();check("power-change-while-waiting-for-settings-lock-blocks-save",writes==0&&!timerOn&&g_cpuUvTrial.stage=="suspended");
 reset();arm(pref());losePowerBeforeReplace=true;fakeNow=30000;cpuUvTrialTick();check("power-change-at-replacement-blocks-save",writes==0&&!timerOn&&g_cpuUvTrial.stage=="suspended"&&cpuUvDiskPreference(disk).is_null());
 reset();arm(pref());losePowerAfterReplace=true;fakeNow=30000;cpuUvTrialTick();check("power-change-after-replacement-keeps-durable-value-without-trial-success",writes==1&&!timerOn&&g_cpuUvTrial.stage=="suspended"&&g_cpuUvTrial.saved==pref()&&cpuUvDiskPreference(disk)==pref());
 reset();arm(pref());fakeNow=20000;arm(pref(-8));fakeNow=30000;cpuUvTrialTick();check("edit-restarts-full-30s",writes==0);fakeNow=50000;cpuUvTrialTick();check("latest-only-saved",disk["cpu"]["undervolt"]["value"]==-8&&writes==1);
 reset();arm(pref());disk["cpu"]["undervolt"]=pref(-2);fakeNow=30000;cpuUvTrialTick();check("concurrent-voltage-edit-not-overwritten",writes==0&&g_cpuUvTrial.error=="voltage_settings_changed");
 reset();arm(pref());writeOk=false;fakeNow=30000;cpuUvTrialTick();check("save-failure-no-retry-loop",writes==0&&!timerOn&&g_cpuUvTrial.stage=="failed");
 for(const auto family:{YmccFamily::AsusRogAlly,YmccFamily::AsusRogAllyX,YmccFamily::AsusRogAllyClassic,YmccFamily::AsusRogAllyXClassic}){reset();g_machineIdentity.family=family;auto b=cpuUvTrialBegin();check("rog-family-rejected",cpuUvTrialArm(request(pref(),b["token"]))["ok"]==false&&!timerOn);}
 reset();check("unsigned-overflow-preference-rejected",!cpuUvPreferenceValid(json{{"schema",1},{"enabled",true},{"value",18446744073709551615ull},{"vendor","amd"},{"unit","co_step"},{"identity",json::object()}}));auto b=cpuUvTrialBegin();check("positive-voltage-rejected",cpuUvTrialArm(request(pref(1),b["token"]))["ok"]==false);auto bad=request(pref(),b["token"]);bad["receipt"]["requested"]["value"]=-8;check("mismatched-receipt-rejected",cpuUvTrialArm(bad)["ok"]==false);bad=request(pref(),b["token"]);bad["receipt"]["accepted"]=false;check("unaccepted-write-not-saved",cpuUvTrialArm(bad)["ok"]==false);
 reset();arm(pref(-5,false));fakeNow=30000;cpuUvTrialTick();check("disabled-state-remembers-offset-after-zero-write",disk["cpu"]["undervolt"]["enabled"]==false&&disk["cpu"]["undervolt"]["value"]==-5);
 reset();publicPower.suspendSerial=8;publicPower.observedNotificationSequence=13;
 trialEvent=nullptr;arm(pref());
 check("trial-event-carries-producing-scope",trialEvent["powerScope"]==json::array({1,8,13})&&trialEvent["pending"]==true);
 ++publicPower.suspendSerial;publicPower.flags=ymcc::sleeppower::kKnown;
 trialEvent=nullptr;cpuUvTrialTick();
 check("closed-scope-retires-trial-without-emitting",trialEvent.is_null()&&!timerOn&&!g_cpuUvTrial.pending&&writes==0);
 std::cout<<"checks="<<checks<<std::endl;return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<std::endl;return 1;}}
