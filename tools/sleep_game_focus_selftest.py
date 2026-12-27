"""Compile the foreground handoff with in-memory window, game and power ports.
Run in an x64 MSVC prompt. No real input, window, process control or sleep.
"""
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
source = (root / 'native/main.cpp').read_text('utf-8')
start = source.rindex('namespace sleepGameFocus {')
body = source[start:source.index('} // namespace sleepGameFocus', start) + 1]
for forbidden in ('SW_MINIMIZE', 'SC_MINIMIZE', 'Shell_TrayWnd', 'GetShellWindow', 'GetDesktopWindow',
                  'SendInput', 'AttachThreadInput', 'NtSuspend', 'SetSuspendState', 'Sleep('):
    assert forbidden not in body, forbidden
assert source.index('sleepGameFocus::begin("power-button-506"') < source.index('sgBeginModernStandbyIntent(eventFileTime);', start)
assert 'sleepGameFocus::display(before, state, "session-display-off")' in source

ports = r"""
#include <cassert>
#include <atomic>
#include <iostream>
#include "json.hpp"
using DWORD=unsigned; using ULONGLONG=unsigned long long;
using HWND=void*; using HANDLE=void*; using UINT_PTR=uintptr_t;
struct RECT {int left=0,top=0,right=1280,bottom=720;};
struct LASTINPUTINFO {unsigned cbSize,dwTime=0;};
constexpr int WS_EX_TOOLWINDOW=1, WS_EX_TOPMOST=2, GWL_EXSTYLE=3, WS_POPUP=4,
              SS_CENTER=8, SS_CENTERIMAGE=16, SW_SHOWNOACTIVATE=32, FALSE=0;
int windows[4];
HWND g_hwnd=windows, game=windows+1, popup=windows+2, other=windows+3, foreground=game;
HANDLE tagValue=nullptr;
bool g_guardEnabled=true, g_sgPauseResume=false, refuse=false, pending=false, denySwitch=false, iconic=false, changed=false;
std::atomic<bool> g_sgDefocusGame{false},g_sgGameActuallySuspended{false},g_exitRequested{false};
std::atomic<int> g_idleSessionDisplayState{0},g_idleLegacyMonitorState{-1};
std::atomic<ULONGLONG> g_gameRulesEpoch{1}, g_sgOriginalPowerButtonWakeFileTime{0};
struct {bool isolated=false;} g_aiFanMockSession;
enum class SgRetryKind {UnexpectedWake, SleepTimeout};
struct {SgRetryKind retryKind=SgRetryKind::UnexpectedWake;} g_sgTask;
bool g_sgResleepEnabled=true, activeRetry=true, manualDuringShow=false;
std::atomic<ULONGLONG> g_sgLastPowerButtonSleepIntentFileTime{100},
    g_sgLastKernel507EventFileTime{200},g_sgLastPowerButtonWakeEventFileTime{0};
bool sgSleepRetryActive(){return activeRetry;}
bool sgUserWakeCancelsSleepIntent(ULONGLONG intent,ULONGLONG wake){return wake>=intent;}
enum class NativeGameDiscoveryState {Complete,Pending};
struct Snapshot {
    struct {DWORD pid=100; ULONGLONG processCreated=73;} game;
    ULONGLONG identityGeneration=1, qualificationObservedAt=10,rulesEpoch=1;
    NativeGameDiscoveryState discoveryState=NativeGameDiscoveryState::Complete;
} snapshot;
std::atomic<Snapshot*> g_gameValveObservation{&snapshot};
struct Resume {ULONGLONG sequence=0,fileTime100ns=0; explicit operator bool() const{return sequence!=0;}};
struct { Resume receipt;Resume latestResumeBoundary(){return receipt;} } g_sleepPowerDispatch;
ULONGLONG now=100000000, tickMs=1, birth=73;
unsigned calls=0, switches=0, interval=0, inputTime=1;
ULONGLONG GetTickCount64(){return tickMs;}
ULONGLONG sgNowFileTime(){return now;}
std::string result;
void sgRecordFact(const char*,const nlohmann::json& j){result=j.at("result");}
HWND GetForegroundWindow(){return foreground;}
void GetWindowThreadProcessId(HWND w,DWORD* pid){*pid=w==game?100:w==other?200:901;}
DWORD GetCurrentProcessId(){return 901;}
bool IsWindowVisible(HWND){return true;}
bool IsIconic(HWND){return iconic;}
int GetWindowLongPtrW(HWND,int){return 0;}
bool focusQueryProcessIdentity(DWORD,std::nullptr_t,ULONGLONG* out){*out=birth;return true;}
bool GetWindowRect(HWND,RECT*){return true;}
void* GetModuleHandleW(void*){return nullptr;}
HWND CreateWindowExW(int style,const wchar_t*,const wchar_t*,int,int,int,int,int,void*,void*,void*,void*){
    assert(style==(WS_EX_TOOLWINDOW|WS_EX_TOPMOST));return popup;
}
bool SetPropW(HWND,const wchar_t*,HANDLE v){tagValue=v;return true;}
HANDLE GetPropW(HWND,const wchar_t*){return tagValue;}
void DestroyWindow(HWND w){assert(w==popup);tagValue=nullptr;if(foreground==popup)foreground=game;}
void ShowWindow(HWND w,int flags){assert(w==popup&&flags==SW_SHOWNOACTIVATE);if(changed)foreground=other;if(manualDuringShow)g_sgLastPowerButtonWakeEventFileTime=201;}
bool GetLastInputInfo(LASTINPUTINFO* i){i->dwTime=inputTime;return true;}
bool SetForegroundWindow(HWND w){
    assert(w==popup&&foreground==game);++calls;if(refuse)return false;if(!pending)foreground=w;return true;
}
void SwitchToThisWindow(HWND w,int alt){
    assert(w==popup&&foreground==game&&!alt);++switches;if(!denySwitch)foreground=w;
}
void SetFocus(HWND w){assert(w==foreground&&w==popup);}
bool SetTimer(HWND,UINT_PTR,unsigned ms,void*){interval=ms;return true;}
void KillTimer(HWND,UINT_PTR){interval=0;}
"""
cases = r"""
int main(){
    namespace f=sleepGameFocus;
    auto begin=[] {f::begin("button",now);};
    auto verify=[] {tickMs+=150;f::tick();};
    auto wake=[] {++now;f::display(0,1,"on");++now;assert(!tagValue&&!interval);};
    begin();assert(!calls);
    g_sgPauseResume=true;begin();assert(!calls);
    g_sgPauseResume=false;g_sgDefocusGame=true;
    f::display(-1,0,"initial");f::display(0,0,"duplicate");assert(!calls);
    f::display(1,0,"off");assert(calls==1&&foreground==popup&&result=="acquired");
    begin();assert(calls==1);verify();assert(result=="held"&&!interval);
    f::finish("old",now-1);assert(tagValue);wake();
    f::begin("late",now-1);assert(result=="late-event");
    g_sgPauseResume=true;begin();assert(calls==2);wake();
    foreground=other;begin();assert(!tagValue&&calls==2);
    foreground=game;iconic=true;begin();iconic=false;
    birth=74;begin();birth=73;
    g_sgGameActuallySuspended=true;begin();g_sgGameActuallySuspended=false;
    g_gameValveObservation=nullptr;begin();g_gameValveObservation=&snapshot;
    changed=true;begin();changed=false;assert(!tagValue&&calls==2&&foreground==other);
    foreground=game;g_sgPauseResume=false;refuse=true;begin();assert(switches==1&&foreground==popup);wake();
    denySwitch=true;begin();verify();assert(!tagValue&&switches==2);
    refuse=denySwitch=false;
    begin();foreground=game;verify();assert(foreground==popup&&switches==3);wake();
    begin();foreground=game;++inputTime;verify();assert(!tagValue&&switches==3);
    begin();foreground=game;g_sleepPowerDispatch.receipt={1,now};verify();assert(!tagValue&&switches==3);
    ++now;begin();foreground=game;++snapshot.identityGeneration;verify();assert(!tagValue&&switches==3);
    begin();foreground=other;verify();assert(!tagValue&&foreground==other);
    foreground=game;begin();g_sgDefocusGame=false;verify();assert(!tagValue);
    g_sgDefocusGame=true;g_idleSessionDisplayState=1;begin();verify();assert(interval==5000);
    tickMs+=5000;f::tick();assert(!interval&&!tagValue);
    // Win 5: the API accepts activation but the game still owns foreground.
    foreground=game;pending=true;g_sgPauseResume=true;
    auto before=switches;
    begin();assert(result=="acquired"&&foreground==popup&&switches==before+1);wake();
    denySwitch=true;begin();assert(result=="pending"&&foreground==game);
    begin();assert(result=="already-requested");denySwitch=false;verify();
    assert(result=="held"&&foreground==popup&&switches==before+3);wake();
    denySwitch=true;begin();++inputTime;verify();
    assert(!tagValue&&foreground==game&&switches==before+4);
    begin();g_sleepPowerDispatch.receipt={2,now};verify();
    assert(!tagValue&&foreground==game&&switches==before+5);
    ++now;denySwitch=false;pending=false;
    auto resleep=[] {return f::beforeResleep(100,200);};
    foreground=game;g_sgDefocusGame=false;assert(!resleep()&&!tagValue);
    g_sgDefocusGame=true;g_sgResleepEnabled=false;assert(!resleep()&&!tagValue);
    g_sgResleepEnabled=true;activeRetry=false;assert(!resleep()&&!tagValue);
    activeRetry=true;g_sgTask.retryKind=SgRetryKind::SleepTimeout;assert(!resleep());
    g_sgTask.retryKind=SgRetryKind::UnexpectedWake;
    assert(!f::beforeResleep(99,200)&&!f::beforeResleep(100,199));
    foreground=other;assert(!resleep()&&foreground==other&&!tagValue);
    foreground=game;manualDuringShow=true;assert(!resleep()&&!tagValue&&foreground==game);
    manualDuringShow=false;g_sgLastPowerButtonWakeEventFileTime=0;
    for(bool paused:{false,true}){
        g_sgPauseResume=paused;g_sgGameActuallySuspended=paused;
        auto ticket=resleep();assert(ticket&&foreground==popup&&tagValue);
        auto attempts=calls;assert(!resleep()&&calls==attempts&&result=="held");
        foreground=game; // game retakes foreground without any display-on edge
        auto replacement=resleep();assert(replacement&&replacement!=ticket&&foreground==popup);
        f::cancelResleep(ticket);assert(tagValue&&foreground==popup);
        f::cancelResleep(replacement);assert(!tagValue&&!interval);
        assert(resleep()&&foreground==popup);wake();
    }
    g_sgGameActuallySuspended=false;refuse=true;
    assert(resleep()&&foreground==popup);wake();
    denySwitch=true;auto denied=resleep();assert(denied&&foreground==game);
    f::cancelResleep(denied);assert(!interval&&!tagValue);
    std::cout<<"PASS charger resleep: paused, unpaused, held, stale, replaced, canceled and refused\n";
    std::cout<<"PASS sleep focus: independent options, display edges, foreground identity, bounded fallback, wake and cleanup\n";
}
"""
with tempfile.TemporaryDirectory(prefix='ymcc-focus-') as work:
    cpp = Path(work) / 'focus.cpp'
    cpp.write_text(ports + body + cases, encoding='utf-8')
    subprocess.run(['cl.exe', '/nologo', '/std:c++20', '/EHsc', '/utf-8', '/MT',
                    '/I' + str(root / 'deps/json'), 'focus.cpp'], cwd=work, check=True)
    subprocess.run([str(cpp.with_suffix('.exe'))], cwd=work, check=True, timeout=15)
