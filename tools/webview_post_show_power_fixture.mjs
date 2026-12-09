import assert from 'node:assert/strict';
import fs from 'node:fs';

const out = process.argv[2];
assert.ok(out);
const main = fs.readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8');
const first = main.indexOf('static void nudgeWebViewAfterResume(bool resetVisibility,');
const last = main.indexOf('static void stopPowerResumeWatchdog() {', first);
assert.ok(first >= 0 && last > first);
assert.match(main, /if \(w == WEBVIEW_POST_SHOW_NUDGE_TIMER_ID\) \{\s+if \(h == g_hwnd\) runWebViewPostShowNudge\(\);/);
assert.match(main, /case kSharedPowerStateMessage: \{[\s\S]{0,350}reconcileWebViewPostShowPower\(\);/);

fs.writeFileSync(out, String.raw`
#include <Windows.h>
#include <atomic>
#include <functional>
#include <iostream>
#include <optional>
#include <json.hpp>
#include "sleep_power_state.h"
using json=nlohmann::json;
using ymcc::sleeppower::SharedPowerV1;
static bool ready=true, shown=true, iconic=false, timer=false;
static uint64_t generation=1, tick=1000;
static unsigned visibility=0, boundsCount=0, focus=0, activation=0, diagnostics=0;
static std::function<void()> visibleHook;
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static bool g_webviewReady=true,g_deferFirstShow=false,g_webviewNeedsShowNudge=true,g_webviewFirstMainNudgePending=true;
static std::atomic_bool g_exitRequested=false;
static std::atomic<unsigned long long> g_webviewGeneration=1;
static UINT64 g_webviewCompletedNavigationId=3;
static unsigned g_focusSessionSequence=0;
static struct { bool active(){return false;} void requestCheck(){} } g_gameOverlay;
static constexpr unsigned COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC=0,WEBVIEW_POST_SHOW_NUDGE_TIMER_ID=0xA20A;
struct Controller {
 void put_IsVisible(BOOL){++visibility;if(visibleHook){auto action=std::move(visibleHook);visibleHook={};action();}}
 void put_Bounds(RECT){++boundsCount;}
 void MoveFocus(unsigned){++focus;}
} controller, replacement;
struct Ref { Controller* p; Controller* operator->()const{return p;} explicit operator bool()const{return p!=nullptr;} Controller* Get()const{return p;} };
static Ref g_ctrl{&controller};
static int readPower(SharedPowerV1* out,uint32_t){*out={};out->generation=generation;out->flags=ready?3:0;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return ymcc::sleeppower::capturePower(readPower,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& owner){return ymcc::sleeppower::powerCurrent(readPower,owner);}
static bool focusMainWindowIsForeground(){return true;}
static bool fixtureIsWindow(HWND h){return !!h;}
static bool fixtureVisible(HWND){return shown;}
static bool fixtureIconic(HWND){return iconic;}
static bool fixtureRect(HWND, RECT* r){*r={0,0,640,480};return true;}
static ULONGLONG fixtureTick(){return tick;}
static void fixtureActivate(HWND){++activation;}
static bool fixtureKillTimer(HWND,UINT_PTR){timer=false;return true;}
static UINT_PTR fixtureSetTimer(HWND,UINT_PTR id,UINT,void*){timer=true;return id;}
#define IsWindow fixtureIsWindow
#define IsWindowVisible fixtureVisible
#define IsIconic fixtureIconic
#define GetClientRect fixtureRect
#define GetTickCount64 fixtureTick
#define SetActiveWindow fixtureActivate
#define KillTimer fixtureKillTimer
#define SetTimer fixtureSetTimer
${main.slice(first, last)}
static void appendWebViewDiagnostic(json entry){if(entry.at("event")=="post-show-nudge")++diagnostics;}
static void expect(bool ok,const char* name){std::cout<<(ok?"PASS ":"FAIL ")<<name<<std::endl;if(!ok)std::exit(1);}
int main(){
 scheduleWebViewPostShowNudge(60);++generation;ready=false;tick+=60;runWebViewPostShowNudge();
 expect(!timer&&!visibility&&!focus&&g_webviewNeedsShowNudge,"old timer rejects revoked power before projection");
 reconcileWebViewPostShowPower();expect(!timer,"suspend cannot arm the refresh");
 ready=true;reconcileWebViewPostShowPower();const auto due=g_webviewPostShowWork->due;
 runWebViewPostShowNudge();reconcileWebViewPostShowPower();
 expect(timer&&g_webviewPostShowWork->due==due&&!visibility,"old timer and delayed shared notice preserve new deadline");
 tick=due;visibleHook=[]{ready=false;++generation;reconcileWebViewPostShowPower();};runWebViewPostShowNudge();
 expect(visibility==1&&!boundsCount&&!activation&&!focus&&!diagnostics&&g_webviewNeedsShowNudge&&g_webviewFirstMainNudgePending,"COM reentry revokes after first visibility call");
 ready=true;reconcileWebViewPostShowPower();tick+=60;runWebViewPostShowNudge();
 expect(visibility==3&&boundsCount==1&&focus==1&&diagnostics==1&&!g_webviewFirstMainNudgePending,"fresh Ready completes the hard refresh once");
 g_webviewNeedsShowNudge=true;scheduleWebViewPostShowNudge(30);++g_webviewCompletedNavigationId;g_ctrl={&replacement};tick+=30;runWebViewPostShowNudge();
 expect(visibility==3&&diagnostics==1,"old document cannot target its replacement");
 scheduleWebViewPostShowNudge(30);shown=false;tick+=30;runWebViewPostShowNudge();reconcileWebViewPostShowPower();
 expect(!timer&&visibility==3,"hidden main is not restarted by Ready");
 shown=true;scheduleWebViewPostShowNudge(30);tick+=30;runWebViewPostShowNudge();
 expect(visibility==4&&boundsCount==2&&focus==2&&diagnostics==2,"ordinary re-show retains soft refresh");
}
`, { flag: 'wx' });
