import assert from 'node:assert/strict';
import fs from 'node:fs';

const main = fs.readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8');
function section(start, end) {
  const a = main.indexOf(start), b = main.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, start);
  return main.slice(a, b);
}
assert.match(section('case kSharedPowerStateMessage: {', 'case kSleepPowerForwardMessage:'), /reconcileRuntimeWebViewReveal\(\);/);
assert.match(section('static void showWindowAnimated(HWND hwnd, int showCmd, bool activate,\n    const std::function<bool()>* presentationCurrent, bool* committed, std::uint64_t mouseSummonTicket) {'.replace('\n', main.includes('\r\n') ? '\r\n' : '\n'), 'static void hideWindowAnimated(HWND hwnd, bool preserveRestoreIntent, const char* overlayEntrypoint) {'), /if \(!current\(\)\) return;\s+if \(committed\) \*committed = true;[\s\S]+?ShowWindow\(hwnd, showCmd\);/);
fs.writeFileSync(process.argv[2], String.raw`
#include <Windows.h>
#include <atomic>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <memory>
#include <optional>
#include <utility>
#include "sleep_power_state.h"
using ymcc::sleeppower::SharedPowerV1;
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static std::atomic<bool> g_exitRequested{false};
static std::atomic<unsigned long long> g_webviewGeneration{10};
static UINT64 g_webviewNavigationId=15,g_webviewCompletedNavigationId=15;
static unsigned long long g_webviewExplicitHideRevision=0,g_focusSessionSequence=1;
static bool g_webviewReady=true,g_deferFirstShow=true,g_webviewNeedsShowNudge=false,g_summonAltTried=false;
static int g_firstShowCmd=SW_MAXIMIZE,g_summonFocusRetries=0;
static constexpr UINT_PTR SUMMON_FOCUS_TIMER_ID=3;
static struct {bool lightNoGame=false,active=true,returning=false,lightForegroundAcquired=false;ULONGLONG summonNextAt=0;} g_focusSession;
static struct {bool active()const{return false;} void requestCheck(){}} g_gameOverlay;
static struct {bool maximize=false;} shortcut;
static auto* g_pendingShortcutSummon=&shortcut;
static bool ready=true,visible=false,blockBeforeShow=false,revokeAfterShow=false,revokeAfterReplay=false,revokeAfterFocus=false;
static unsigned scope=1,completed=0,healthy=0,replays=0,shows=0,updates=0,focuses=0,retries=0,splashes=0,nudges=0;
static unsigned topmost=0,summoned=0;
static void setReady(bool value){ready=value;++scope;}
static int readPower(SharedPowerV1* out,uint32_t){*out={};out->generation=scope;out->flags=ready?3:0;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return ymcc::sleeppower::capturePower(readPower,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& old){return ymcc::sleeppower::powerCurrent(readPower,old);}
static void completeWebViewRecovery(){++completed;}
static void recordHealthyWebViewGpuBoot(){++healthy;}
static bool focusLightMayRefocus(ULONGLONG){return true;}
static void focusClearSession(){++g_focusSessionSequence;}
static bool replayShortcutSummonAfterRender(const std::function<bool()>* current){if(!(*current)())return false;++replays;if(revokeAfterReplay)setReady(false);return false;}
static bool gameOverlayMainPresented(HWND){return visible;}
static void showWindowAnimated(HWND,int,bool,const std::function<bool()>* current,bool* committed,std::uint64_t=0){
 if(blockBeforeShow)setReady(false);
 if(!(*current)())return;
 *committed=true;visible=true;++shows;
 if(revokeAfterShow)setReady(false);
}
static BOOL WINAPI TestVisible(HWND){return visible;}
static BOOL WINAPI TestFalse(HWND){return FALSE;}
static BOOL WINAPI TestUpdate(HWND){++updates;return TRUE;}
static BOOL WINAPI TestKill(HWND,UINT_PTR){return TRUE;}
static UINT_PTR WINAPI TestTimer(HWND,UINT_PTR,UINT,TIMERPROC){return ++retries;}
static BOOL WINAPI TestWindowPos(HWND,HWND,int,int,int,int,UINT){++topmost;return TRUE;}
static bool focusPrepareSummonSession(void*,std::optional<bool>){return true;}
static void focusReflowMainWindow(){}
static void ipc_emit(const char*,std::nullptr_t){++summoned;}
static bool focusSummonRefocus(bool,const std::function<bool()>* current){
 if(!(*current)())return false;
 ++focuses;if(revokeAfterFocus)setReady(false);return false;
}
static void closeSplash(){++splashes;}
static void scheduleWebViewPostShowNudge(unsigned){++nudges;}
static struct Controller {void put_IsVisible(BOOL){}} fakeController;
static auto* g_ctrl=&fakeController;
#define IsWindowVisible TestVisible
#define IsIconic TestFalse
#define UpdateWindow TestUpdate
#define KillTimer TestKill
#define SetTimer TestTimer
#define SetWindowPos TestWindowPos
${section('static void bringToFront(HWND hwnd, bool maximizeWindow', 'static void hideWindowAnimated(HWND hwnd, bool preserveRestoreIntent, const char* overlayEntrypoint);')}
${section('enum class RuntimeRevealStep', 'static void resetWebViewRenderState() {')}
static void expect(bool ok,const char* msg){std::cout<<(ok?"PASS ":"FAIL ")<<msg<<std::endl;if(!ok)std::exit(1);}
static void queue(){
 ++g_webviewGeneration;g_deferFirstShow=true;visible=false;
 auto work=std::make_shared<RuntimeWebViewReveal>();
 work->generation=g_webviewGeneration;work->navigationId=g_webviewNavigationId;work->hideRevision=g_webviewExplicitHideRevision;
 g_runtimeWebViewReveal=std::move(work);
}
int main(){
 queue();setReady(false);reconcileRuntimeWebViewReveal();
 expect(!completed&&!shows&&!focuses,"revoked receipt cannot start reveal");
 revokeAfterReplay=true;setReady(true);reconcileRuntimeWebViewReveal();revokeAfterReplay=false;
 expect(completed==1&&healthy==1&&replays==1&&shortcut.maximize&&!shows,"revoke while replaying defers the fallback show");
 blockBeforeShow=true;setReady(true);reconcileRuntimeWebViewReveal();blockBeforeShow=false;
 expect(replays==1&&!shows&&!updates&&!focuses,"revocation before window commit retains only the show step");
 revokeAfterShow=true;setReady(true);reconcileRuntimeWebViewReveal();revokeAfterShow=false;
 expect(shows==1&&!updates&&!focuses,"committed show is not followed by focus after revoke");
 revokeAfterFocus=true;setReady(true);reconcileRuntimeWebViewReveal();revokeAfterFocus=false;
 expect(shows==1&&updates==1&&focuses==1&&!retries&&!splashes,"focus completion does not start a retry while revoked");
 setReady(true);reconcileRuntimeWebViewReveal();reconcileRuntimeWebViewReveal();
 expect(shows==1&&updates==1&&focuses==1&&retries==1&&splashes==1&&nudges==1&&!g_runtimeWebViewReveal,"fresh Ready resumes remaining effects once");
 queue();revokeAfterReplay=true;reconcileRuntimeWebViewReveal();revokeAfterReplay=false;
 ++g_webviewExplicitHideRevision;g_deferFirstShow=false;setReady(true);reconcileRuntimeWebViewReveal();
 expect(shows==1&&focuses==1&&splashes==2,"explicit hide cancels parked presentation");
 queue();revokeAfterShow=true;reconcileRuntimeWebViewReveal();revokeAfterShow=false;
 ++g_focusSessionSequence;setReady(true);reconcileRuntimeWebViewReveal();
 expect(shows==2&&focuses==1,"parked reveal cannot focus a replacement session");
 queue();++g_webviewGeneration;reconcileRuntimeWebViewReveal();
 expect(shows==2&&!g_runtimeWebViewReveal,"obsolete generation cannot affect replacement document");
 const std::function<bool()> admitted=[]{return ready;};
 bool committed=false;blockBeforeShow=true;
 bringToFront(g_hwnd,false,std::nullopt,&admitted,&committed);blockBeforeShow=false;
 expect(!committed&&shows==2&&!topmost&&!summoned&&focuses==1,"guarded summon revoked before commit cannot show, notify or focus");
 revokeAfterShow=true;setReady(true);bringToFront(g_hwnd,false,std::nullopt,&admitted,&committed);revokeAfterShow=false;
 expect(committed&&shows==3&&!topmost&&!summoned&&focuses==1,"guarded summon revoked after commit cannot raise or focus window");
 committed=false;setReady(true);bringToFront(g_hwnd,false,std::nullopt,&admitted,&committed);
 expect(committed&&shows==4&&topmost==1&&summoned==1&&focuses==2&&retries==2,"current summon retains notification, topmost, focus and retry");
}
`, {flag:'wx'});
