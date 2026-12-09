import assert from 'node:assert/strict';
import fs from 'node:fs';

const out = process.argv[2];
assert.ok(out);
const main = fs.readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8');
function section(first, last) {
  const start = main.indexOf(first), end = main.indexOf(last, start + first.length);
  assert.ok(start >= 0 && end > start, first);
  return main.slice(start, end);
}
assert.match(main, /if \(h == g_hwnd\) executeWebViewRecoveryAction\(\);/);
assert.match(section('if (w == WEBVIEW_RECOVERY_TIMER_ID)', 'if (w == SUMMON_FOCUS_TIMER_ID'), /runWebViewRecoveryWatchdog\(\);/);
assert.match(main, /case kSharedPowerStateMessage: \{[\s\S]{0,500}reconcileWebViewRecoveryActionPower\(\);/);

fs.writeFileSync(out, String.raw`
#include <Windows.h>
#include <atomic>
#include <functional>
#include <iostream>
#include <optional>
#include <string>
#include <json.hpp>
#include "sleep_power_state.h"
using json = nlohmann::json;
using ymcc::sleeppower::SharedPowerV1;
enum class WebViewDeferredRecovery {None,Reload,RecreateController};
static constexpr UINT_PTR WEBVIEW_RECOVERY_TIMER_ID=1,WEBVIEW_RECOVERY_ACTION_TIMER_ID=2;
${section('static constexpr UINT WEBVIEW_RECOVERY_TIMEOUT_MS', 'static ULONGLONG g_webviewRecoveryActionDue')}
static ULONGLONG tick=1000,awake=10000000,g_webviewRecoveryActionDue=0;
static unsigned long long g_webviewRecoveryActionGeneration=0;
static std::optional<SharedPowerV1> g_webviewRecoveryActionPower;
static WebViewDeferredRecovery g_webviewDeferredRecovery=WebViewDeferredRecovery::None;
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static bool g_webviewRecoveryInProgress=true,g_webviewReady=true,ready=true,actionTimer=false,watchdog=false,failTimer=false;
static std::atomic_bool g_exitRequested=false;
static std::atomic<unsigned long long> g_webviewGeneration=5;
static std::string g_webviewRecoveryAction="reload";
static unsigned scope=1, reloads=0, hides=0, closes=0, creates=0, failures=0;
static std::function<void()> onReload,onHide;
static HRESULT reloadResult=S_OK;
struct View {HRESULT Reload(){++reloads;if(onReload)onReload();return reloadResult;}};
static auto g_view=std::make_shared<View>();
struct Environment {void* Get(){return this;} explicit operator bool()const{return true;}} g_env;
static bool queueRuntimeWebViewController(void*,const std::function<bool()>& current){if(!current())return false;++creates;return true;}
static void hideMainForWebViewRebuild(){++hides;if(onHide)onHide();}
static void closeWebViewControllers(){++closes;}
static void appendWebViewDiagnostic(json){}
static int readPower(SharedPowerV1* out,uint32_t){*out={};out->generation=scope;out->flags=ready?3:0;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return ymcc::sleeppower::capturePower(readPower,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& original){return ymcc::sleeppower::powerCurrent(readPower,original);}
static ULONGLONG fixtureTick(){return tick;}
static BOOL fixtureAwake(ULONGLONG* out){*out=awake;return TRUE;}
static bool fixtureKillTimer(HWND,UINT_PTR id){(id==WEBVIEW_RECOVERY_TIMER_ID?watchdog:actionTimer)=false;return true;}
static UINT_PTR fixtureSetTimer(HWND,UINT_PTR id,UINT,void*){if(failTimer)return 0;(id==WEBVIEW_RECOVERY_TIMER_ID?watchdog:actionTimer)=true;return id;}
#define GetTickCount64 fixtureTick
#define QueryUnbiasedInterruptTime fixtureAwake
#define KillTimer fixtureKillTimer
#define SetTimer fixtureSetTimer
${section('static void clearWebViewRecoveryTimers() {','static void enterWebViewDegradedState(')}
static void failWebViewRecovery(const char*){++failures;clearWebViewRecoveryTimers();g_webviewRecoveryInProgress=false;}
${section('static bool recreateWebViewController(const std::function<bool()>& current) {','enum class RuntimeWebViewStage')}
static void expect(bool ok,const char* name){std::cout<<(ok?"PASS ":"FAIL ")<<name<<std::endl;if(!ok)std::exit(1);}
int main(){
 scheduleWebViewRecoveryAction(WebViewDeferredRecovery::Reload);
 ready=false;++scope;tick+=100;executeWebViewRecoveryAction();
 expect(!reloads&&!actionTimer&&!watchdog&&g_webviewDeferredRecovery==WebViewDeferredRecovery::Reload,"expired timer parks original recovery before shared delivery");
 ready=true;reconcileWebViewRecoveryActionPower();const auto due=g_webviewRecoveryActionDue;
 executeWebViewRecoveryAction();reconcileWebViewRecoveryActionPower();
 expect(actionTimer&&due==g_webviewRecoveryActionDue&&!reloads&&!watchdog,"late WM_TIMER and duplicate Ready preserve fresh deadline");
 reloadResult=E_FAIL;onReload=[]{ready=false;++scope;reconcileWebViewRecoveryActionPower();};
 tick=due;executeWebViewRecoveryAction();onReload={};
 expect(reloads==1&&!closes&&!failures&&!watchdog&&g_webviewDeferredRecovery==WebViewDeferredRecovery::RecreateController,"revoked reload failure parks recreate without closing controller");
 ready=true;reconcileWebViewRecoveryActionPower();onHide=[]{ready=false;++scope;};
 tick+=100;executeWebViewRecoveryAction();onHide={};
 expect(hides==1&&!closes&&!creates&&!watchdog,"hide reentry cannot close a controller after revoke");
 ready=true;reconcileWebViewRecoveryActionPower();tick+=100;executeWebViewRecoveryAction();
 expect(closes==1&&creates==1&&watchdog&&g_webviewRecoveryWatchdog.due==awake+200000000&&!actionTimer&&!failures,"fresh Ready executes recreate once and starts watchdog");
 awake+=60000000;tick+=4*60*60*1000;ready=false;++scope;
 runWebViewRecoveryWatchdog();
 expect(!watchdog&&!failures&&g_webviewRecoveryWatchdog.remaining==140000000,"late watchdog delivery excludes system sleep and parks remaining budget");
 awake+=220000000;runWebViewRecoveryWatchdog();
 expect(!watchdog&&!failures&&g_webviewRecoveryWatchdog.remaining==140000000,"awake but unadmitted time does not spend parked budget");
 ready=true;reconcileWebViewRecoveryWatchdog(true);const auto resumedDue=g_webviewRecoveryWatchdog.due;
 runWebViewRecoveryWatchdog();reconcileWebViewRecoveryWatchdog(true);
 expect(watchdog&&!failures&&resumedDue==awake+140000000&&resumedDue==g_webviewRecoveryWatchdog.due,"fresh Ready resumes original budget; old message and duplicate Ready do not reset it");
 awake=resumedDue;runWebViewRecoveryWatchdog();runWebViewRecoveryWatchdog();
 expect(failures==1&&!watchdog,"current budget expiry degrades exactly once");
 g_webviewRecoveryInProgress=true;
 scheduleWebViewRecoveryAction(WebViewDeferredRecovery::Reload);++g_webviewGeneration;tick+=100;executeWebViewRecoveryAction();
 expect(reloads==1&&creates==1,"obsolete recovery generation cannot target replacement");
 failTimer=true;scheduleWebViewRecoveryAction(WebViewDeferredRecovery::Reload);
 expect(failures==2&&!actionTimer&&!watchdog,"admitted timer failure keeps recovery bounded");
}
`, { flag: 'wx' });
