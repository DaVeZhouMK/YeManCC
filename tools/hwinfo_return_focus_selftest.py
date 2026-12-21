"""Compile real controller return-focus functions against deterministic Win32 stubs.
No real window is shown/hidden, no game/input/driver/monitor process is touched.
"""
from pathlib import Path
import argparse
import re
import subprocess
import json

# Opt-in case of this original consumer, under the caller's existing owner Job.
if '--inventory-only' in __import__('sys').argv:
    import os
    import sys
    selected_repo = Path(__file__).resolve().parent.parent
    script = selected_repo / 'tools/fixtures/focus_process_inventory_native.mjs'
    code = "import {focusInventoryCli} from " + json.dumps(script.as_uri()) + "; await focusInventoryCli(JSON.parse(process.argv[1]));"
    arguments = sys.argv[1:]
    completed = subprocess.run([os.environ.get('YMCC_NODE_EXE', 'node'), '--input-type=module', '-e', code, json.dumps(arguments)], cwd=selected_repo)
    raise SystemExit(completed.returncode)

parser = argparse.ArgumentParser()
parser.add_argument('--output', type=Path, help='Retain a fresh managed fixture directory')
parser.add_argument('--source', type=Path, help='Archived main.cpp for a same-consumer negative control')
parser.add_argument('--window-recheck-only', action='store_true', help='Run only the exact-window predicate checks')
parser.add_argument('--window-lookup-only', action='store_true', help='Exercise the real selected-PID window enumeration')
args = parser.parse_args()
repo = Path(__file__).resolve().parent.parent
source = (args.source or repo / 'native/main.cpp').read_text('utf-8-sig')
masked = re.sub(r'//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\])*"|\'(?:\\.|[^\'\\])*\'',
                lambda m: ' ' * len(m.group()), source, flags=re.S)

def function(name, optional=False):
    match = re.search(r'\bstatic\s+[^;{}]*?\b' + re.escape(name) + r'\s*\([^;{}]*?\)\s*\{', masked)
    if not match and optional:
        return ''
    assert match, f'missing production function: {name}'
    start = masked.index('{', match.start())
    depth, end = 1, start + 1
    while depth:
        depth += (masked[end] == '{') - (masked[end] == '}')
        end += 1
    return source[match.start():end]

preamble = r'''
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <winternl.h>
#include <dwmapi.h>
#include <tlhelp32.h>
#include <algorithm>
#include <atomic>
#include <cwctype>
#include <iostream>
#include <map>
#include <limits>
#include <set>
#include <string>
#include <vector>
#include "monitor_identity.h"
struct FocusTargetSnapshot {
 HWND hwnd=nullptr; DWORD pid=0; ULONGLONG processCreated=0;
 std::wstring path, className, monitorDevice; RECT monitorRect{};
 bool fullscreen=false, valid=false;
};
struct FocusSessionState {
 FocusTargetSnapshot target; bool active=false,returning=false,ownedTopmost=false;
 ULONGLONG returnStarted=0,returnDeadline=0;
 bool lightNoGame=false,strictReturnOnly=false;
 ULONGLONG returnNextAt=0;
};
struct Window {
 DWORD pid; HWND root; bool visible=true,iconic=false,tool=false,cloaked=false,emptyRect=false;
};
static HWND handle(int n){return reinterpret_cast<HWND>(static_cast<INT_PTR>(n));}
static std::map<HWND,Window> windows;
static std::map<DWORD,std::wstring> paths,snapshotNames;
static std::set<DWORD> identityDenied,identityEmpty;
static std::map<DWORD,std::wstring>::const_iterator snapshotCursor;
static bool snapshotUnavailable=false;
static DWORD replaceAfterShowPid=0;
static int snapshotCalls=0,snapshotCloses=0;
static HANDLE fakeSnapshot(DWORD,DWORD){
 ++snapshotCalls;SetLastError(snapshotUnavailable?ERROR_ACCESS_DENIED:ERROR_SUCCESS);
 return snapshotUnavailable?INVALID_HANDLE_VALUE:reinterpret_cast<HANDLE>(99);
}
static BOOL fakeSnapshotRow(PROCESSENTRY32W* row){
 if(snapshotCursor==snapshotNames.end()){SetLastError(ERROR_NO_MORE_FILES);return FALSE;}
 row->th32ProcessID=snapshotCursor->first;
 wcsncpy_s(row->szExeFile,snapshotCursor->second.c_str(),_TRUNCATE);SetLastError(ERROR_SUCCESS);return TRUE;
}
static BOOL fakeProcessFirst(HANDLE,PROCESSENTRY32W* row){snapshotCursor=snapshotNames.begin();return fakeSnapshotRow(row);}
static BOOL fakeProcessNext(HANDLE,PROCESSENTRY32W* row){if(snapshotCursor!=snapshotNames.end())++snapshotCursor;return fakeSnapshotRow(row);}
static BOOL fakeCloseHandle(HANDLE h){if(h!=reinterpret_cast<HANDLE>(99))return FALSE;++snapshotCloses;return TRUE;}
#define CreateToolhelp32Snapshot fakeSnapshot
#define Process32FirstW fakeProcessFirst
#define Process32NextW fakeProcessNext
#define CloseHandle fakeCloseHandle
// No resolver result may escape to the real native process query.
static HMODULE fakeInventoryModule(LPCWSTR){return reinterpret_cast<HMODULE>(static_cast<UINT_PTR>(1));}
static FARPROC fakeInventoryProc(HMODULE,LPCSTR){return nullptr;}
#define GetModuleHandleW fakeInventoryModule
#define GetProcAddress fakeInventoryProc
#include "process_inventory.h" // Real owner; only the original fake Toolhelp ports.
static HWND g_hwnd=handle(1), foreground=nullptr;
static FocusSessionState g_focusSession;
static unsigned long long g_focusSessionSequence=0;
static std::atomic<unsigned long long> g_quickGamePresentation{0};
namespace ymcc::sleeppower { struct SharedPowerV1 {ULONGLONG generation=1,suspendSerial=1;}; }
static ymcc::sleeppower::SharedPowerV1 g_focusSessionPowerPeriod;
static bool powerAllowed=true;
static bool focusSessionPowerAllowsAction(ymcc::sleeppower::SharedPowerV1* =nullptr){return powerAllowed;}
static void shortcutSummonClearRenderWait(){}
static void focusLightHandoffCancel(){}
static bool focusLightReturnTick(ULONGLONG){std::abort();}
static struct {bool active()const{return false;}} g_gameOverlay;
static void gameOverlaySurfaceDismiss(const char*,const char*){std::abort();}
static FocusTargetSnapshot remembered;
static std::atomic<DWORD> g_manualPausedPid{0};
static int g_summonFocusRetries=0;
static bool g_summonAltTried=false,blocked=false;
static constexpr UINT_PTR SUMMON_FOCUS_TIMER_ID=1,RETURN_GAME_FOCUS_TIMER_ID=2;
static int showCalls=0,restoreCalls=0,activations=0,findWindows=0,findProcesses=0,timers=0;
static BOOL fakeIsWindow(HWND h){return windows.count(h)!=0;}
static BOOL fakeVisible(HWND h){return fakeIsWindow(h)&&windows.at(h).visible;}
static BOOL fakeIconic(HWND h){return fakeIsWindow(h)&&windows.at(h).iconic;}
static HWND fakeAncestor(HWND h,UINT){return fakeIsWindow(h)?windows.at(h).root:nullptr;}
static DWORD fakeThread(HWND h,DWORD* pid){if(pid)*pid=fakeIsWindow(h)?windows.at(h).pid:0;return 1;}
static DWORD fakeCurrentPid(){return 1;}
static LONG_PTR fakeStyle(HWND h,int){return windows.at(h).tool?WS_EX_TOOLWINDOW:0;}
static HRESULT fakeDwm(HWND h,DWORD,void* v,DWORD){*static_cast<BOOL*>(v)=windows.at(h).cloaked;return S_OK;}
static BOOL fakeRect(HWND h,RECT* r){*r=windows.at(h).emptyRect?RECT{}:RECT{0,0,1000,700};return TRUE;}
static HMONITOR fakeMonitor(HWND,DWORD){return reinterpret_cast<HMONITOR>(1);}
static HWND fakeForeground(){return foreground;}
static BOOL fakeShow(HWND h,int command){
 if(command==SW_SHOW){++showCalls;windows.at(h).visible=true;}
 if(command==SW_RESTORE){++restoreCalls;windows.at(h).iconic=false;}
 if(replaceAfterShowPid)windows.at(h).pid=replaceAfterShowPid;
 return TRUE;
}
static BOOL fakeKill(HWND,UINT_PTR){return TRUE;}
static UINT_PTR fakeTimer(HWND,UINT_PTR id,UINT,TIMERPROC){++timers;return id;}
#define IsWindow fakeIsWindow
#define IsWindowVisible fakeVisible
#define IsIconic fakeIconic
#define GetAncestor fakeAncestor
#define GetWindowThreadProcessId fakeThread
#define GetCurrentProcessId fakeCurrentPid
#define GetWindowLongPtrW fakeStyle
#define DwmGetWindowAttribute fakeDwm
#define GetWindowRect fakeRect
#define MonitorFromWindow fakeMonitor
#define GetForegroundWindow fakeForeground
#define ShowWindowAsync fakeShow
#define KillTimer fakeKill
#define SetTimer fakeTimer
static bool focusQueryProcessIdentity(DWORD pid,std::wstring* path,ULONGLONG* created){
 if(identityDenied.count(pid)||!paths.count(pid))return false;
 if(path)*path=identityEmpty.count(pid)?L"":paths.at(pid);if(created)*created=123;return true;
}
static std::wstring focusWindowClass(HWND){return L"Fixture";}
static bool focusMonitorInfo(HMONITOR,std::wstring* device,RECT* rect){
 if(device)*device=L"FixtureMonitor";if(rect)*rect={0,0,1920,1080};return true;
}
static bool focusWindowLooksFullscreen(HWND,RECT){return false;}
static bool focusGameControlBlocked(){return blocked;}
static bool focusPidIsManuallyPaused(DWORD pid){return pid!=0&&pid==g_manualPausedPid;}
#ifdef YMCC_WINDOW_LOOKUP_ONLY
static int enumLimit=-1;
static BOOL fakeEnumWindows(WNDENUMPROC callback, LPARAM data){
 ++findWindows;
 int visited=0;
 for(const auto& [h,w]:windows){
  if(enumLimit==visited++)return FALSE;
  if(!callback(h,data))return FALSE;
 }
 return TRUE;
}
static HWND fakeGetWindow(HWND,UINT){return nullptr;}
#define EnumWindows fakeEnumWindows
#define GetWindow fakeGetWindow
#else
static HWND focusFindWindowForPid(DWORD pid,const FocusTargetSnapshot* =nullptr){
 ++findWindows;for(const auto& [h,w]:windows)if(w.pid==pid)return h;return nullptr;
}
#endif
static DWORD focusFindProcessByPath(const std::wstring& path){
 ++findProcesses;for(const auto& [pid,p]:paths)if(_wcsicmp(path.c_str(),p.c_str())==0)return pid;return 0;
}
#ifndef YMCC_WINDOW_RECHECK_ONLY
static bool focusResolveTarget(FocusTargetSnapshot&);
static FocusTargetSnapshot focusRememberedGameTarget(){
 auto candidate=remembered;if(candidate.valid&&focusResolveTarget(candidate))return candidate;return {};
}
#endif
struct Game {DWORD pid=0;std::wstring path;};
static Game nativeDetectGame(){return {};}
static void focusReleaseOwnedTopmost(){g_focusSession.ownedTopmost=false;}
static void hideWindowAnimated(HWND h){windows.at(h).visible=false;}
static void focusClearSession(){g_focusSession={};}
// This regression exercises the common path with no registered LS session.
static bool focusLosslessReturnBegin(ULONGLONG){return false;}
namespace ymcc { static void requestWindowForegroundAsync(HWND h){++activations;foreground=h;} }
'''
names = ['sgBaseName', 'focusKnownOverlayName', 'focusBackgroundMonitorName', 'focusWindowProcessName',
         'focusIsKnownOverlayWindow', 'focusIsBackgroundMonitorWindow',
         'focusCaptureTarget', 'focusTargetIdentityMatches', 'isUsableFocusWindow',
         'focusIsRestorableExactWindow', 'focusResolveTarget', 'resolvePreviousFocusWindow',
         'focusForegroundMatchesTarget', 'refocusPreviousWindow', 'focusBeginReturnToPreviousWindow']
checks = r'''
static int passed=0,failed=0;
static void check(bool ok,const char* message){
 std::cout<<(ok?"PASS ":"FAIL ")<<message<<"\n";if(ok)++passed;else ++failed;
}
static void reset(){
 windows={{handle(1),{1,handle(1)}},{handle(2),{42,handle(2)}},
          {handle(3),{77,handle(3),false}},{handle(4),{77,handle(3)}},
          {handle(5),{55,handle(5)}}};
 paths={{1,L"C:\\YeManCC.exe"},{42,L"C:\\Games\\Game.exe"},
        {77,L"C:\\Program Files\\HWiNFO64\\HWiNFO64.EXE"},{55,L"C:\\Windows\\notepad.exe"}};
 foreground=handle(1);g_focusSession={};remembered={};blocked=false;g_manualPausedPid=0;
 snapshotNames={{1,L"YeManCC.exe"},{42,L"Game.exe"},{77,L"HWiNFO64.EXE"},{55,L"notepad.exe"}};
 identityDenied.clear();identityEmpty.clear();snapshotUnavailable=false;replaceAfterShowPid=0;
 snapshotCursor=snapshotNames.end();snapshotCalls=snapshotCloses=0;
 showCalls=restoreCalls=activations=findWindows=findProcesses=timers=0;
}
static FocusTargetSnapshot snapshot(HWND h){
 FocusTargetSnapshot t;t.hwnd=h;t.pid=windows.at(h).pid;t.path=paths.at(t.pid);t.processCreated=123;t.valid=true;return t;
}
static bool noActivation(){return showCalls==0&&restoreCalls==0&&activations==0;}
int main(){
#ifdef YMCC_WINDOW_LOOKUP_ONLY
 reset();
 const char* lookup="stale";
 enumLimit=0;
 check(!focusFindWindowForPid(42,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-enumeration-incomplete",
       "incomplete enumeration does not imply no candidate");
 enumLimit=-1;
 check(!focusFindWindowForPid(999,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-no-eligible-candidate",
       "completed lookup without matching visible owner");
 windows.at(handle(2)).tool=true;
 check(!focusFindWindowForPid(42,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-lookup-tool-style",
       "matching visible owner rejected by tool-window style");
 windows.at(handle(2)).tool=false;
 windows.at(handle(2)).cloaked=true;
 check(!focusFindWindowForPid(42,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-lookup-cloaked",
       "matching visible owner is cloaked");
 windows[handle(10)]={42,handle(10),true,false,true};
 check(!focusFindWindowForPid(42,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-lookup-mixed-filters",
       "distinct first filters on visible owned windows produce mixed evidence");
 windows[handle(10)].tool=false;
 windows[handle(10)].cloaked=true;
 check(!focusFindWindowForPid(42,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-lookup-cloaked",
       "multiple windows rejected by the same first filter retain the single reason");
 windows.erase(handle(10));
 windows.at(handle(2)).cloaked=false;
 windows.at(handle(2)).emptyRect=true;
 check(!focusFindWindowForPid(42,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-lookup-rect-unavailable-or-empty",
       "matching visible owner has no positive-area rectangle");
 windows.at(handle(2)).emptyRect=false;
 windows.at(handle(2)).visible=false;
 check(!focusFindWindowForPid(42,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-no-eligible-candidate",
       "a hidden window is not attributed to a later filter");
 windows.at(handle(2)).visible=true;
 check(!focusFindWindowForPid(77,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-lookup-background-monitor",
       "visible background monitor is rejected at its original filter");
 windows.at(handle(2)).tool=true;
 enumLimit=2;
 check(!focusFindWindowForPid(42,nullptr,&lookup)&&lookup&&std::string_view(lookup)=="window-enumeration-incomplete",
       "incomplete scan takes precedence over observed filtered candidates");
 windows.at(handle(2)).tool=false;
 check(focusFindWindowForPid(42,nullptr,&lookup)==handle(2)&&!lookup,
       "preserve candidate obtained before incomplete enumeration");
 enumLimit=-1;
 check(focusFindWindowForPid(42,nullptr,&lookup)==handle(2)&&!lookup&&focusFindWindowForPid(42)==handle(2),
       "successful lookup clears stale diagnostic and agrees with ordinary caller");
 check(findWindows==13,"one enumeration per lookup");
#endif
#ifdef YMCC_WINDOW_REJECTION_STAGE
 reset();const char* stage=nullptr;
 const auto rejected=[&](HWND h,DWORD pid,const char* expected){
  return !focusIsRestorableExactWindow(h,pid,&stage)&&stage&&std::string_view(stage)==expected;
 };
 check(rejected(handle(1),1,"window-invalid-or-self"),"exact window recheck labels own window");
 check(rejected(handle(2),77,"window-owner-not-confirmed"),"exact window recheck labels owner mismatch");
 check(rejected(handle(3),77,"window-background-monitor"),"exact window recheck labels background monitor");
 windows.at(handle(2)).tool=true;
 check(rejected(handle(2),42,"window-tool-style"),"exact window recheck labels tool window");
 windows.at(handle(2)).tool=false;windows.at(handle(2)).cloaked=true;
 check(rejected(handle(2),42,"window-cloaked"),"exact window recheck labels cloaked window");
 windows.at(handle(2)).cloaked=false;windows.at(handle(2)).emptyRect=true;
 check(rejected(handle(2),42,"window-rect-unavailable-or-empty"),"exact window recheck labels empty rectangle");
 windows.at(handle(2)).emptyRect=false;
 check(focusIsRestorableExactWindow(handle(2),42,&stage)&&!stage,"accepted exact window clears stale rejection");
#endif
#ifndef YMCC_WINDOW_RECHECK_ONLY
 reset();check(!focusCaptureTarget(handle(4)).valid,"visible HWiNFO sensors must not capture its hidden root-owner window");
 reset();check(!focusCaptureTarget(handle(3)).valid,"hidden HWiNFO main window is never a captured return target");
 reset();g_focusSession.target=snapshot(handle(3));focusBeginReturnToPreviousWindow(1000);
 check(!windows.at(handle(1)).visible&&noActivation(),"double-B hides YMCC without showing/activating cached hidden HWiNFO");
 reset();windows.at(handle(3)).visible=true;windows.at(handle(3)).iconic=true;
 g_focusSession.target=snapshot(handle(3));refocusPreviousWindow();
 check(noActivation(),"minimized HWiNFO must not be restored");
 reset();windows.at(handle(3)).visible=true;g_focusSession.target=snapshot(handle(3));refocusPreviousWindow();
 check(noActivation(),"even visible HWiNFO must not receive automatic return-focus");
 reset();g_focusSession.target=snapshot(handle(3));g_focusSession.target.hwnd=nullptr;refocusPreviousWindow();
 check(noActivation()&&findWindows==0&&findProcesses==0,"stale HWiNFO snapshot cannot reacquire a new window/process");
 reset();g_focusSession.target=snapshot(handle(3));g_focusSession.target.path.clear();refocusPreviousWindow();
 check(noActivation(),"live HWND/PID rejects HWiNFO even with an empty stored path");
 for(const auto* name:{L"HWiNFO.exe",L"HWiNFO32.exe",L"HwInFo64.ExE"}){
  reset();paths.at(77)=std::wstring(L"C:\\Portable\\")+name;
  g_focusSession.target=snapshot(handle(3));refocusPreviousWindow();
  check(noActivation(),"legacy/32-bit/64-bit HWiNFO names are excluded case-insensitively");
 }
 reset();check(!isUsableFocusWindow(handle(4),77,true)&&!focusIsRestorableExactWindow(handle(3),77),
              "both window-selection gates reject HWiNFO");
 reset();g_focusSession.target=snapshot(handle(3));remembered=snapshot(handle(2));refocusPreviousWindow();
 check(activations==1&&foreground==handle(2)&&showCalls==0,"rejected HWiNFO can fall back to the already remembered real game");
 reset();g_focusSession.target=snapshot(handle(2));focusBeginReturnToPreviousWindow(1000);
 check(!windows.at(handle(1)).visible&&activations==1&&foreground==handle(2),"normal double-B return-to-game behavior stays intact");
#ifdef YMCC_FOCUS_POWER_GATE
 reset();powerAllowed=false;g_focusSession.target=snapshot(handle(2));
 focusBeginReturnToPreviousWindow(1000);
 check(windows.at(handle(1)).visible&&noActivation()&&!g_focusSession.returning,"power veto blocks automatic game handoff");
 focusBeginReturnToPreviousWindow(1001,true);
 check(!windows.at(handle(1)).visible&&noActivation()&&!g_focusSession.returning,"power veto preserves local close without external activation");
 powerAllowed=true;
#endif
 reset();windows.at(handle(2)).iconic=true;g_focusSession.target=snapshot(handle(2));refocusPreviousWindow();
 check(restoreCalls==1&&activations==1,"minimized real game can still be restored");
 reset();windows.at(handle(2)).visible=false;g_focusSession.target=snapshot(handle(2));refocusPreviousWindow();
 check(showCalls==1&&activations==1,"legitimate hidden real game return remains supported");
 reset();check(focusCaptureTarget(handle(5)).valid,"normal desktop application capture is not blocked");
 g_focusSession.target=snapshot(handle(5));refocusPreviousWindow();
 check(activations==1&&foreground==handle(5),"normal desktop application return remains supported");
 reset();remembered=snapshot(handle(3));refocusPreviousWindow();
 check(noActivation(),"remembered-target fallback cannot activate HWiNFO either");
 reset();focusBeginReturnToPreviousWindow(1000);
 check(!windows.at(handle(1)).visible&&noActivation(),"first startup with no previous target only hides YMCC");
 reset();g_focusSession.target=snapshot(handle(2));g_manualPausedPid=42;refocusPreviousWindow();
 check(noActivation(),"manually paused game is not activated");
 reset();g_focusSession.target=snapshot(handle(3));g_focusSession.target.path.clear();identityDenied.insert(77);
 refocusPreviousWindow();
 check(noActivation()&&snapshotCalls>0&&snapshotCalls==snapshotCloses,"image-query failure rejects HWiNFO by snapshot name and closes every snapshot");
 reset();identityEmpty.insert(77);
 check(!focusCaptureTarget(handle(4)).valid&&snapshotCalls==1&&snapshotCloses==1,"empty image path rejects HWiNFO before capturing its owner");
 reset();windows.at(handle(4)).root=handle(2);
 check(!focusCaptureTarget(handle(4)).valid,"original HWiNFO HWND cannot normalize into a real-game owner");
 reset();windows.at(handle(2)).root=handle(3);
 check(!focusCaptureTarget(handle(2)).valid,"normalized HWiNFO owner remains excluded");
 reset();g_focusSession.target=snapshot(handle(2));windows.at(handle(2)).visible=false;
 replaceAfterShowPid=77;identityDenied.insert(77);refocusPreviousWindow();
 check(showCalls==1&&activations==0&&snapshotCalls==1&&snapshotCloses==1,"post-show HWiNFO replacement with an inaccessible image is not activated");
 reset();g_focusSession.target=snapshot(handle(2));windows.at(handle(2)).iconic=true;
 replaceAfterShowPid=77;refocusPreviousWindow();
 check(restoreCalls==1&&activations==0&&snapshotCalls==0,"post-restore HWiNFO replacement is not activated");
 reset();g_focusSession.target=focusCaptureTarget(handle(2));refocusPreviousWindow();
 check(activations==1&&foreground==handle(2)&&snapshotCalls==0,"normal game capture and return never create process snapshots");
 reset();g_focusSession.target=snapshot(handle(2));identityDenied.insert(42);refocusPreviousWindow();
 check(activations==1&&foreground==handle(2)&&snapshotCalls>0&&snapshotCalls==snapshotCloses,"unverifiable non-monitor game keeps the existing return behavior");
 reset();identityDenied.insert(77);snapshotNames.at(77)=L"gameoverlayui.exe";
 check(focusWindowProcessName(handle(4)).empty()&&!focusIsKnownOverlayWindow(handle(4))&&snapshotCalls==0,"snapshot fallback never supplies overlay identity or admission");
 reset();snapshotNames.at(42)=L"HWiNFO64.exe";g_focusSession.target=snapshot(handle(2));refocusPreviousWindow();
 check(activations==1&&foreground==handle(2)&&snapshotCalls==0,"successful game image query ignores stale snapshot names");
 reset();identityDenied.insert(77);snapshotUnavailable=true;
 check(!focusIsBackgroundMonitorWindow(handle(4))&&snapshotCalls==1&&snapshotCloses==0,"unavailable process snapshot stays unverifiable without closing an invalid handle");
 reset();identityEmpty.insert(77);snapshotNames.erase(77);
 check(!focusIsBackgroundMonitorWindow(handle(4))&&snapshotCalls==1&&snapshotCloses==1,"missing PID in snapshot stays unverifiable and releases its handle");
#endif
 std::cout<<"production return-focus regression: "<<passed<<" PASS, "<<failed<<" FAIL\n";
 return failed?1:0;
}
'''
if args.window_lookup_only:
    names = names[:6] + ['isUsableFocusWindow', 'findFocusWindowEnum', 'focusFindWindowForPid']
elif args.window_recheck_only:
    names = names[:6] + ['focusIsRestorableExactWindow']
names.insert(names.index('focusIsBackgroundMonitorWindow'), 'focusIsBackgroundMonitorProcess')
production = '\n'.join(function(n, optional=n.startswith('focusBackground') or n.startswith('focusIsBackgroundMonitor')) for n in names)
if 'FocusWindowLookupFilter' in production:
    lookup_filter = re.search(r'^enum class FocusWindowLookupFilter\b[^}]*};', source, re.M)
    assert lookup_filter, 'missing production FocusWindowLookupFilter'
    production = lookup_filter.group() + '\n' + production
rejection_tests = '#define YMCC_WINDOW_REJECTION_STAGE 1\n' if 'const char** rejectionStage' in production else ''
if 'focusSessionPowerAllowsAction(&power)' in production and 'localShortcutClose' in production:
    rejection_tests += '#define YMCC_FOCUS_POWER_GATE 1\n'
if args.window_recheck_only:
    if not rejection_tests:
        raise RuntimeError('Selected source does not support window rejection stages')
    rejection_tests += '#define YMCC_WINDOW_RECHECK_ONLY 1\n'
if args.window_lookup_only:
    candidate = re.search(r'^struct FocusWindowCandidate \{.*?^\};', source, re.M | re.S)
    assert candidate, 'missing production FocusWindowCandidate'
    production = candidate.group() + '\n' + production
    rejection_tests += '#define YMCC_WINDOW_LOOKUP_ONLY 1\n#define YMCC_WINDOW_RECHECK_ONLY 1\n'
node = repo.parents[2] / 'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
runner = repo / 'tools/fixtures/hwinfo_return_focus_runner.mjs'
cpp = rejection_tests + preamble + '\n#include <string_view>\n' + production + '\n' + checks
command = [str(node), str(runner)]
if args.output:
    command.append(str(args.output.resolve()))
raise SystemExit(subprocess.run(command, input=cpp.encode('utf-8'), cwd=repo).returncode)
