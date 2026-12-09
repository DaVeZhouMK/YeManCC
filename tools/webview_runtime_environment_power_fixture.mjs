import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../native/main.cpp', import.meta.url), 'utf8');
const first = source.indexOf('enum class RuntimeWebViewStage');
const last = source.indexOf('enum class BrowserProfileResult', first);
assert.ok(process.argv[2] && first >= 0 && last > first);
assert.match(source, /case kSharedPowerStateMessage: \{[\s\S]{0,650}reconcileRuntimeWebViewRecovery\(\);/);
fs.writeFileSync(process.argv[2], String.raw`
#include <Windows.h>
#include <atomic>
#include <functional>
#include <iostream>
#include <memory>
#include <string>
#include <vector>
#include "json.hpp"
#include "sleep_power_state.h"
using ymcc::sleeppower::SharedPowerV1;
struct ICoreWebView2Environment {};
struct ICoreWebView2Controller {unsigned closes=0;void Close(){++closes;}};
struct ICoreWebView2CompositionController {};
struct ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler {};
template<class T> struct ComPtr {
 T* p=nullptr;
 ComPtr& operator=(T* value){p=value;return *this;}
 T* Get()const{return p;}
 T* operator->()const{return p;}
};
struct CoreWebView2EnvironmentOptions {void put_AdditionalBrowserArguments(const wchar_t*){}};
namespace Microsoft::WRL {template<class T> auto Make(){static T item;return ComPtr<T>{&item};}}
template<class T> bool operator!(const ComPtr<T>& p){return !p.Get();}
struct Options {
 CoreWebView2EnvironmentOptions option;
};
template<> struct ComPtr<CoreWebView2EnvironmentOptions> {
 CoreWebView2EnvironmentOptions* p;
 CoreWebView2EnvironmentOptions* Get()const{return p;}
 CoreWebView2EnvironmentOptions* operator->()const{return p;}
};
using Completion = std::function<HRESULT(HRESULT,ICoreWebView2Environment*)>;
template<class T> struct Handler {
 Completion fn;
 explicit operator bool() const {return !!fn;}
 Completion* Get(){return &fn;}
};
template<class T,class F> auto Callback(F fn){return Handler<T>{fn};}
enum class WebViewGpuMode {Default,Software};
static auto g_webviewGpuMode=WebViewGpuMode::Default;
static ComPtr<ICoreWebView2Environment> g_env;
static ComPtr<ICoreWebView2Controller> g_ctrl;
static HWND g_hwnd;
using RuntimeWebViewControllerReceipt=std::function<void(HRESULT,ICoreWebView2Controller*,ICoreWebView2CompositionController*)>;
static std::vector<RuntimeWebViewControllerReceipt> controllerReceipts;
static std::vector<Completion> callbacks;
static std::atomic<unsigned long long> g_webviewGeneration{10};
static std::string g_webviewRecoveryAction;
static unsigned scope=1,controllerCalls=0,failures=0,persistCalls=0,windowedCalls=0,attachCalls=0,installCalls=0,resets=0;
static bool ready=true,recovering=true,revokeDuringAttach=false,failSubmit=false;
static bool revokeDuringCompositionAttach=false, fallback=false, revokeBeforeFallback=false, revokeBeforeRequest=false;
static WebViewGpuMode configuredWebViewGpuMode(){return WebViewGpuMode::Default;}
static WebViewGpuMode persistedWebViewGpuMode(long long,void*,void*){return WebViewGpuMode::Default;}
static void persistSoftwareWebViewGpuMode(const char*){++persistCalls;}
static std::wstring webViewBrowserArguments(WebViewGpuMode){return L"fixture";}
static std::wstring webview_data_dir(){return L"unused";}
static HRESULT CreateCoreWebView2EnvironmentWithOptions(void*,const wchar_t*,CoreWebView2EnvironmentOptions*,Completion* fn){callbacks.push_back(*fn);return failSubmit?E_FAIL:S_OK;}
static void setReady(bool value){ready=value;++scope;}
static int readPower(SharedPowerV1* out,uint32_t){*out={};out->generation=scope;out->flags=ready?3:0;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return ymcc::sleeppower::capturePower(readPower,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& old){return ymcc::sleeppower::powerCurrent(readPower,old);}
static bool webViewRecoveryActionOwnerCurrent(unsigned long long g){return recovering&&g_webviewGeneration==g;}
static void failWebViewRecovery(const char*){++failures;recovering=false;}
namespace ymcc::processEfficiency {static void attachWebViewEfficiency(ICoreWebView2Environment*){if(revokeDuringAttach)setReady(false);}}
static void logWebViewEnvironmentVersion(ICoreWebView2Environment*,unsigned long long){}
static HRESULT finishCreateController(ICoreWebView2Environment*,unsigned long long,const RuntimeWebViewControllerReceipt& receipt,const std::function<bool()>& current){
 if(revokeBeforeRequest){setReady(false);return HRESULT_FROM_WIN32(ERROR_RETRY);}
 if(fallback){if(revokeBeforeFallback)setReady(false);return S_FALSE;}
 if(!current())return HRESULT_FROM_WIN32(ERROR_RETRY);
 ++controllerCalls;controllerReceipts.push_back(receipt);return S_OK;
}
static HRESULT finishCreateWindowedController(ICoreWebView2Environment*,unsigned long long,const RuntimeWebViewControllerReceipt& receipt,const std::function<bool()>& current){
 if(!current())return HRESULT_FROM_WIN32(ERROR_RETRY);
 ++windowedCalls;controllerReceipts.push_back(receipt);return S_OK;
}
static struct {void reset(){++resets;} HRESULT attach(HWND,ICoreWebView2Environment*,ICoreWebView2CompositionController*,ICoreWebView2Controller*){
 ++attachCalls;if(revokeDuringCompositionAttach)setReady(false);return S_OK;
}} g_mainWebViewComposition;
static void appendWebViewDiagnostic(const nlohmann::json&){}
static void setupWebView(ICoreWebView2Controller* controller,unsigned long long){++installCalls;g_ctrl=controller;}
${source.slice(first,last)}
static void expect(bool ok,const char* check){std::cout<<(ok?"PASS ":"FAIL ")<<check<<std::endl;if(!ok)std::exit(1);}
int main(){
 const std::function<bool()> admit=[]{return ready;};
 expect(queueRuntimeWebViewEnvironment(g_webviewGeneration,&admit)&&callbacks.size()==1,"primary submission belongs to admitted recovery");
 auto first=callbacks[0];
 setReady(false);first(E_FAIL,nullptr);
 expect(callbacks.size()==1&&!persistCalls&&!controllerCalls&&!failures,"revoked primary failure only records fallback demand");
 setReady(true);reconcileRuntimeWebViewRecovery();reconcileRuntimeWebViewRecovery();
 expect(callbacks.size()==2&&persistCalls==1&&g_webviewGpuMode==WebViewGpuMode::Software,"fresh Ready submits GPU fallback once");
 ICoreWebView2Environment environment;
 first(S_OK,&environment);
 expect(!g_env.Get()&&!controllerCalls,"late primary callback cannot replace fallback");
 setReady(false);callbacks[1](S_OK,&environment);
 expect(!g_env.Get()&&!controllerCalls,"successful callback during sleep only records environment");
 setReady(true);revokeDuringAttach=true;reconcileRuntimeWebViewRecovery();revokeDuringAttach=false;
 expect(!g_env.Get()&&!controllerCalls,"revocation during preparation prevents controller submission");
 setReady(true);reconcileRuntimeWebViewRecovery();reconcileRuntimeWebViewRecovery();
 expect(g_env.Get()==&environment&&controllerCalls==1,"matching environment commits once under new Ready");
 ICoreWebView2Controller controller;
 ICoreWebView2CompositionController composition;
 setReady(false);controllerReceipts[0](S_OK,&controller,&composition);
 expect(!attachCalls&&!installCalls&&!controller.closes,"sleeping composition completion only records receipt");
 setReady(true);revokeDuringCompositionAttach=true;reconcileRuntimeWebViewRecovery();revokeDuringCompositionAttach=false;
 expect(attachCalls==1&&!installCalls,"revocation during composition attachment parks setup");
 setReady(true);reconcileRuntimeWebViewRecovery();reconcileRuntimeWebViewRecovery();
 controllerReceipts[0](S_OK,&controller,&composition);
 expect(attachCalls==1&&installCalls==1&&!controller.closes,"fresh Ready sets up once without reattaching or closing adopted controller");
 ++g_webviewGeneration;clearRuntimeWebViewRecovery();queueRuntimeWebViewEnvironment(g_webviewGeneration,&admit);
 callbacks[1](E_FAIL,nullptr);
 expect(callbacks.size()==3&&!failures,"retired generation cannot degrade replacement");
 auto next=callbacks[2];next(E_FAIL,nullptr);setReady(false);callbacks[3](E_FAIL,nullptr);
 expect(!failures,"fallback failure waits for admitted degradation");
 setReady(true);reconcileRuntimeWebViewRecovery();reconcileRuntimeWebViewRecovery();
 expect(failures==1&&controllerCalls==1,"terminal failure degrades once without another submission");
 recovering=true;++g_webviewGeneration;failSubmit=true;queueRuntimeWebViewEnvironment(g_webviewGeneration,&admit);
 expect(callbacks.size()==6&&failures==2,"synchronous primary and fallback submission failures remain bounded");
 failSubmit=false;recovering=true;++g_webviewGeneration;queueRuntimeWebViewEnvironment(g_webviewGeneration,&admit);
 revokeBeforeRequest=true;callbacks.back()(S_OK,&environment);revokeBeforeRequest=false;
 expect(controllerCalls==1&&!windowedCalls,"revoked final composition submission remains pending");
 fallback=true;revokeBeforeFallback=true;setReady(true);reconcileRuntimeWebViewRecovery();revokeBeforeFallback=false;
 expect(!windowedCalls,"revocation after composition fallback decision parks windowed submission");
 setReady(true);reconcileRuntimeWebViewRecovery();reconcileRuntimeWebViewRecovery();
 expect(windowedCalls==1&&controllerReceipts.size()==2,"fresh Ready submits one windowed fallback");
 setReady(false);controllerReceipts.back()(E_FAIL,nullptr,nullptr);
 expect(failures==2,"sleeping windowed failure cannot degrade");
 setReady(true);reconcileRuntimeWebViewRecovery();reconcileRuntimeWebViewRecovery();
 expect(failures==3&&windowedCalls==1,"matching Ready degrades once without retrying windowed factory");
 ICoreWebView2Controller stale;
 controllerReceipts.back()(S_OK,&stale,nullptr);
 expect(stale.closes==1&&installCalls==1,"obsolete callback closes only its own unadopted controller");
 recovering=true;++g_webviewGeneration;
 expect(queueRuntimeWebViewController(&environment,admit)&&windowedCalls==2&&callbacks.size()==7,"controller recreation reuses existing environment through receipt gate");
 ICoreWebView2Controller parked;
 setReady(false);controllerReceipts.back()(S_OK,&parked,nullptr);
 expect(!parked.closes&&installCalls==1,"windowed success stays uninstalled while sleep revokes power");
 clearRuntimeWebViewRecovery();controllerReceipts.back()(S_OK,&parked,nullptr);
 setReady(true);reconcileRuntimeWebViewRecovery();
 expect(parked.closes==1&&installCalls==1,"retirement closes a parked controller once and late Ready cannot revive it");
 fallback=false;++g_webviewGeneration;
 queueRuntimeWebViewController(&environment,admit);
 ICoreWebView2Controller attached;
 revokeDuringCompositionAttach=true;controllerReceipts.back()(S_OK,&attached,&composition);revokeDuringCompositionAttach=false;
 clearRuntimeWebViewRecovery();
 expect(attached.closes==1&&resets==1&&installCalls==1,"retiring attached but uninstalled controller also detaches composition host");
}
`, {flag:'wx'});
