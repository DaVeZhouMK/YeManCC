import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8');
function section(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first + start.length);
  assert.ok(first >= 0 && last > first, start);
  return source.slice(first, last);
}
const [output, ...extra] = process.argv.slice(2);
assert.equal(extra.length, 0, 'Expected at most one fixture output path');
assert.match(section('case kSharedPowerStateMessage: {', 'case kSleepPowerForwardMessage:'), /reconcileRuntimeWebViewDocument\(\);/);
assert.match(section('if (w == WEBVIEW_RECOVERY_TIMER_ID)', 'if (w == SUMMON_FOCUS_TIMER_ID'), /reconcileRuntimeWebViewDocument\(\);/);
const fixture = String.raw`
#include <Windows.h>
#include <atomic>
#include <cstdlib>
#include <iostream>
#include <memory>
#include <string>
#include <utility>
#include "json.hpp"
#include "sleep_power_state.h"
using ymcc::sleeppower::SharedPowerV1;
static HWND g_hwnd=reinterpret_cast<HWND>(1);
static bool g_webviewRecoveryInProgress=true,g_deferFirstShow=true,g_webviewReady=false;
static bool g_webviewNavigationReady=false,g_webviewRenderProbeLogged=false,g_webviewRouteReady=false;
static std::atomic<bool> g_exitRequested{false};
static std::atomic<unsigned long long> g_webviewGeneration{10};
static UINT64 g_webviewNavigationGeneration=10,g_webviewNavigationId=0,g_webviewCompletedNavigationId=0;
static UINT64 g_webviewRenderReadyGeneration=0,g_webviewRenderReadyNavigationId=0,g_webviewNavigationReadyTick=0;
static constexpr UINT_PTR WEBVIEW_RENDER_READY_TIMER_ID=3;
static constexpr UINT WEBVIEW_RENDER_READY_TIMEOUT_MS=900;
static bool ready=true,revokeOnHide=false,completeSynchronously=false,failNavigate=false;
static unsigned scope=1,navigates=0,reads=0,arms=0,hides=0,shows=0,finishes=0,failures=0,timers=0;
static void setReady(bool value){ready=value;++scope;}
static int readPower(SharedPowerV1* out,uint32_t){*out={};out->generation=scope;out->flags=ready?3:0;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return ymcc::sleeppower::capturePower(readPower,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& old){return ymcc::sleeppower::powerCurrent(readPower,old);}
static void testCompletion();
struct View {HRESULT Navigate(LPCWSTR){++navigates;if(completeSynchronously)testCompletion();return failNavigate?E_FAIL:S_OK;}};
struct Branch {View* Get()const{return &view;} View* operator->()const{return Get();} explicit operator bool()const{return Get()!=nullptr;} static View view;} g_view;
View Branch::view;
struct Witness {void arm(View*){++arms;}};
static std::shared_ptr<Witness> g_mainWallpaperWitness=std::make_shared<Witness>();
struct Controller {void put_IsVisible(BOOL on){if(on)++shows;else{++hides;if(revokeOnHide)setReady(false);}}};
static auto g_ctrl=std::make_shared<Controller>();
static void closeMainWallpaperWitness(){g_mainWallpaperWitness.reset();}
static std::wstring g_mainWallpaperWitnessId=L"witness";
static unsigned witnessStarts=0,assetMaps=0,musicMaps=0,appMaps=0;
static bool revokeOnAssets=false,failAppMap=false;
static void startMainWallpaperWitness(){++witnessStarts;}
static void configureUserAssetsHost(View*){++assetMaps;if(revokeOnAssets)setReady(false);}
static void configureMusicHost(View*){++musicMaps;}
static bool configureAppHost(View*,bool includeOptional){++appMaps;return !includeOptional&&!failAppMap;}
static void gamepadReadState(){++reads;}
static void appendWebViewDiagnostic(const nlohmann::json&){}
static void traceLog(const char*,unsigned long long){}
static std::string W2U(const std::wstring& value){return value.empty()?"":"source";}
static UINT_PTR WINAPI TestSetTimer(HWND,UINT_PTR,UINT,TIMERPROC){return ++timers;}
static BOOL WINAPI TestVisible(HWND){return FALSE;}
static BOOL WINAPI TestIconic(HWND){return FALSE;}
#define SetTimer TestSetTimer
#define IsWindowVisible TestVisible
#define IsIconic TestIconic
static void failWebViewRecovery(const char*){++failures;g_webviewRecoveryInProgress=false;}
static void finalizeWebViewRenderReady(unsigned long long,UINT64,const char*){++finishes;g_webviewRecoveryInProgress=false;}
${section('struct RuntimeWebViewDocumentWork {','enum class RuntimeRevealStep')}
${section('static void reconcileRuntimeWebViewDocument() {','static bool webViewConnectionLost(')}
static void testCompletion(){g_webviewNavigationId=15;runtimeWebViewDocument(g_webviewGeneration,15).completed=true;reconcileRuntimeWebViewDocument();}
static void expect(bool ok,const char* check){std::cout<<(ok?"PASS ":"FAIL ")<<check<<std::endl;if(!ok)std::exit(1);}
static void nextDocument(){++g_webviewGeneration;g_webviewNavigationGeneration=g_webviewGeneration;g_webviewNavigationId=0;g_webviewNavigationReady=false;g_webviewRecoveryInProgress=true;}
int main(){
 setReady(false);runtimeWebViewDocument(g_webviewGeneration,0).navigateUri=L"test";reconcileRuntimeWebViewDocument();
 expect(navigates==0,"revoked setup leaves navigation submission pending");
 setReady(true);reconcileRuntimeWebViewDocument();reconcileRuntimeWebViewDocument();
 expect(navigates==1,"fresh Ready submits navigation once");
 setReady(false);testCompletion();g_webviewRenderReadyGeneration=g_webviewGeneration;g_webviewRenderReadyNavigationId=15;g_webviewRouteReady=true;
 expect(!reads&&!arms&&!hides&&!shows&&!finishes&&!g_webviewNavigationReady,"sleeping successful completion does not publish or reveal");
 revokeOnHide=true;setReady(true);reconcileRuntimeWebViewDocument();revokeOnHide=false;
 expect(reads==1&&arms==1&&hides==1&&!shows&&!finishes,"revocation during hide parks remaining completion steps");
 setReady(true);reconcileRuntimeWebViewDocument();reconcileRuntimeWebViewDocument();
 expect(reads==1&&arms==1&&hides==1&&shows==1&&finishes==1,"fresh Ready resumes without replaying prior effects");
 nextDocument();reconcileRuntimeWebViewDocument();
 expect(finishes==1,"retired document cannot reveal replacement");
 setReady(false);runtimeWebViewDocument(g_webviewGeneration,0).failure="setup failed";reconcileRuntimeWebViewDocument();
 expect(!failures,"revoked setup failure cannot degrade");
 setReady(true);reconcileRuntimeWebViewDocument();reconcileRuntimeWebViewDocument();
 expect(failures==1,"matching Ready adopts one setup failure");
 nextDocument();completeSynchronously=true;runtimeWebViewDocument(g_webviewGeneration,0).navigateUri=L"sync";reconcileRuntimeWebViewDocument();
 expect(navigates==2&&g_webviewNavigationReady&&timers==1,"synchronous completion is reconciled without another notification");
 reconcileRuntimeWebViewDocument();
 expect(timers==1,"duplicate Ready does not restart the probe timer");
 runtimeWebViewDocument(g_webviewGeneration,15).probePending=true;setReady(false);reconcileRuntimeWebViewDocument();
 expect(timers==1,"parked probe cannot arm without shared Ready");
 setReady(true);reconcileRuntimeWebViewDocument();
 expect(timers==2,"fresh Ready rearms a parked probe");
 nextDocument();completeSynchronously=false;failNavigate=true;runtimeWebViewDocument(g_webviewGeneration,0).navigateUri=L"fail";reconcileRuntimeWebViewDocument();
 expect(navigates==3&&failures==2,"synchronous navigation failure degrades once");
 nextDocument();failNavigate=false;
 auto& prep=runtimeWebViewDocument(g_webviewGeneration,0);prep.navigateUri=L"prepare";prep.prepareNavigation=true;
 setReady(false);reconcileRuntimeWebViewDocument();
 expect(!witnessStarts&&!assetMaps&&!musicMaps&&!appMaps,"revoked navigation cannot start optional work");
 revokeOnAssets=true;setReady(true);reconcileRuntimeWebViewDocument();revokeOnAssets=false;
 expect(witnessStarts==1&&assetMaps==1&&!musicMaps&&!appMaps&&navigates==3,"revocation during asset mapping pauses before music and navigation");
 setReady(true);reconcileRuntimeWebViewDocument();reconcileRuntimeWebViewDocument();
 expect(witnessStarts==1&&assetMaps==1&&musicMaps==1&&appMaps==1&&navigates==4,"fresh Ready continues without redoing prior mappings");
 nextDocument();failAppMap=true;
 auto& missing=runtimeWebViewDocument(g_webviewGeneration,0);missing.navigateUri=L"missing";missing.prepareNavigation=true;
 reconcileRuntimeWebViewDocument();reconcileRuntimeWebViewDocument();
 expect(appMaps==2&&navigates==4&&failures==3,"required mapping failure degrades once without navigating");
}
`;

if (output === undefined) {
  process.stdout.write(fixture);
} else {
  const root = path.resolve(fileURLToPath(new URL('../../../../', import.meta.url)));
  const target = path.resolve(output);
  const relative = path.relative(root, target);
  assert.ok(relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative),
    'Fixture output must stay in the workspace');
  assert.ok(relative.split(path.sep).every(part => !/[:*?<>|\"\x00-\x1f]|[. ]$/.test(part) &&
    !/^(?:CON|PRN|AUX|NUL|COM[1-9\u00b9\u00b2\u00b3]|LPT[1-9\u00b9\u00b2\u00b3])(?:\.|$)/i.test(part)) &&
    path.extname(target).toLowerCase() === '.cpp', 'Expected an ordinary .cpp output path');
  let parent = root;
  assert.equal(path.relative(parent, fs.realpathSync.native(parent)), '', 'Workspace is redirected');
  for (const part of relative.split(path.sep).slice(0, -1)) {
    parent = path.join(parent, part);
    const entry = fs.lstatSync(parent);
    assert.ok(entry.isDirectory() && !entry.isSymbolicLink() &&
      !path.relative(parent, fs.realpathSync.native(parent)), 'Fixture output parent is redirected');
  }
  fs.writeFileSync(target, fixture, { flag: 'wx' });
}
