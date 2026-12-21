import assert from 'node:assert/strict';
import fs from 'node:fs';

const out = process.argv[2];
assert.ok(out);
const main = fs.readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8');
const first = main.indexOf('enum class BrowserProfileResult');
const last = main.indexOf('static void recoverWebViewProcess(', first);
const startup = main.indexOf('static constexpr UINT WM_RTSS_BROWSER_PREPARED', first);
const worker = main.indexOf('static DWORD WINAPI browserProfileIsolationThread(', startup);
assert.ok(first >= 0 && first < startup && startup < worker && worker < last);
assert.doesNotMatch(main.slice(worker, last), /rtss|WaitForSingleObject/i);
assert.match(main.slice(startup, worker), /prepareStartupRtssExclusions\(power\)/);
assert.match(main, /case WM_WEBVIEW_RECOVERY_RESTART:\s+if \(h == g_hwnd\) reconcileBrowserProfileRecovery\(\);/);
assert.match(main, /if \(w == WEBVIEW_RECOVERY_TIMER_ID\) \{[\s\S]{0,160}reconcileBrowserProfileRecovery\(\);/);
assert.match(main, /if \(current && !\(\*current\)\(\)\) return false;\s*fspath::rename\(profile, target, ec\);/);

fs.writeFileSync(out, String.raw`
#include <Windows.h>
#include <atomic>
#include <filesystem>
#include <functional>
#include <iostream>
#include <memory>
#include <utility>
#include <json.hpp>
#include "sleep_power_state.h"
namespace fspath=std::filesystem;
using json=nlohmann::json;
using ymcc::sleeppower::SharedPowerV1;
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static std::atomic<bool> g_exitRequested=false;
static std::atomic<unsigned long long> g_webviewGeneration=5;
static constexpr UINT WM_WEBVIEW_RECOVERY_RESTART=WM_USER+11,WEBVIEW_RECOVERY_TIMER_ID=42;
static bool ready=false,g_webviewReady=true,recovering=true,losePost=false,allowMove=true;
static unsigned scope=1, launches=0, moves=0, tries=0, closes=0, inits=0, failures=0, posts=0, lastEnvGen=0;
static std::function<void()> queued, beforeMove, duringRetry;
static struct {void Reset(){}} g_env;
static int readPower(SharedPowerV1* out,uint32_t){*out={};out->generation=scope;out->flags=ready?3:0;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return ymcc::sleeppower::capturePower(readPower,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& old){return ymcc::sleeppower::powerCurrent(readPower,old);}
static bool webViewRecoveryActionOwnerCurrent(unsigned long long g){return recovering&&!g_exitRequested&&g_webviewGeneration==g;}
static void hideMainForWebViewRebuild(){}
static void closeWebViewControllers(){++closes;}
static bool queueRuntimeWebViewEnvironment(unsigned long long g,const std::function<bool()>* current){if(!(*current)())return false;++inits;lastEnvGen=static_cast<unsigned>(g);return true;}
static bool startWebViewRecoveryWatchdog(unsigned long long){return true;}
static void appendWebViewDiagnostic(json){}
static void failWebViewRecovery(const char*){++failures;recovering=false;}
static bool isolateWebViewProfile(const char*,fspath::path* moved,const std::function<bool()>* current){
 ++tries;
 if(beforeMove)beforeMove();
 if(!(*current)()||!allowMove)return false;
 ++moves;*moved=L"inert";return true;
}
static void reportBrowserCrashModule(const fspath::path&,int){}
static HANDLE fixtureCreateThread(void*,SIZE_T,LPTHREAD_START_ROUTINE fn,LPVOID raw,DWORD,LPDWORD){++launches;queued=[=]{fn(raw);};return reinterpret_cast<HANDLE>(1);}
static void fixtureCloseHandle(HANDLE){}
static void fixtureKillTimer(HWND,UINT_PTR){}
static void fixtureSleep(DWORD){if(duringRetry)duringRetry();}
static BOOL fixturePost(HWND,UINT,WPARAM w,LPARAM l){++posts;return !losePost&&w==0&&l==0;}
#define CreateThread fixtureCreateThread
#define CloseHandle fixtureCloseHandle
#define KillTimer fixtureKillTimer
#define Sleep fixtureSleep
#define PostMessageW fixturePost
${main.slice(first,startup)}
${main.slice(worker,last)}
static void runWorker(){auto work=std::move(queued);queued={};work();}
static void setReady(bool next){ready=next;++scope;}
static void intent(unsigned generation){g_webviewGeneration=generation;g_browserProfileIntent=generation;g_browserProfileAttemptsLeft=24;g_browserProfileIsolated=false;}
static void expect(bool ok,const char* text){std::cout<<(ok?"PASS ":"FAIL ")<<text<<std::endl;if(!ok)std::exit(1);}
int main(){
 intent(5);reconcileBrowserProfileRecovery();
 expect(!launches&&!closes,"no browser teardown or worker during unavailable power");
 setReady(true);reconcileBrowserProfileRecovery();beforeMove=[]{setReady(false);};runWorker();beforeMove={};
 reconcileBrowserProfileRecovery();
 expect(launches==1&&!moves&&!inits&&!failures&&g_browserProfileAttemptsLeft==24,"revocation at rename boundary parks without committing");
 setReady(true);allowMove=false;duringRetry=[]{setReady(false);};reconcileBrowserProfileRecovery();runWorker();duringRetry={};reconcileBrowserProfileRecovery();
 expect(g_browserProfileAttemptsLeft==23&&!moves&&!failures,"failed attempts are not refilled by sleep");
 allowMove=true;losePost=true;setReady(true);reconcileBrowserProfileRecovery();runWorker();setReady(false);reconcileBrowserProfileRecovery();
 expect(moves==1&&!inits,"lost wake and sleep retain a committed isolation receipt");
 setReady(true);reconcileBrowserProfileRecovery();reconcileBrowserProfileRecovery();
 expect(moves==1&&inits==1&&lastEnvGen==5,"fresh Ready submits environment once without a second isolation");
 intent(6);reconcileBrowserProfileRecovery();const auto before=launches;intent(7);reconcileBrowserProfileRecovery();
 expect(launches==before,"new generation waits for old worker to finish");
 runWorker();reconcileBrowserProfileRecovery();
 expect(launches==before+1&&inits==1&&moves==1,"obsolete worker result cannot initialize new generation");
 runWorker();reconcileBrowserProfileRecovery();
 expect(inits==2&&lastEnvGen==7&&moves==2&&!failures,"exact new job owns its environment");
}
`, {flag:'wx'});
