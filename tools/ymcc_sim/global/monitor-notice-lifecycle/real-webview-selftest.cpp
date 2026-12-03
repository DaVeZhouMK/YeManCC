#define NOMINMAX
#define YMCC_RADIAL_NATIVE_TEST 1
#include "monitor_desktop_hud.h"
#include "WebView2EnvironmentOptions.h"
#include <cwchar>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <utility>
using namespace ymcc::desktophud;
using Microsoft::WRL::RuntimeClass;using Microsoft::WRL::RuntimeClassFlags;using Microsoft::WRL::ClassicCom;using Microsoft::WRL::ChainInterfaces;using Microsoft::WRL::Make;
namespace ymcc::desktophud {struct CarrierTestAccess {
 static HWND window(Carrier& c){return c.current?c.current->hwnd:nullptr;}
 static ICoreWebView2* view(Carrier& c){return c.current?c.current->view.Get():nullptr;}
 static std::weak_ptr<void> state(Carrier& c){return c.current;}
 static bool empty(Carrier& c){return !c.current;}
 static size_t hooks(){return Carrier::sharedHooks.size();}
 static size_t owners(){return Carrier::eventOwners.size();}
};}
static void need(bool value,const char* message){if(!value)throw std::runtime_error(message);}
static void pump(){MSG message{};while(PeekMessageW(&message,nullptr,0,0,PM_REMOVE))if(message.message!=WM_QUIT){TranslateMessage(&message);DispatchMessageW(&message);}}
template<class Predicate>static bool until(Predicate condition,DWORD timeout){const auto end=GetTickCount64()+timeout;do{pump();if(condition())return true;MsgWaitForMultipleObjects(0,nullptr,FALSE,5,QS_ALLINPUT);}while(GetTickCount64()<end);pump();return condition();}
static std::wstring envValue(const wchar_t* name){const auto size=GetEnvironmentVariableW(name,nullptr,0);need(size>0,"Explicit reviewed runtime environment missing");std::wstring value(size,L'\0');GetEnvironmentVariableW(name,value.data(),size);value.resize(size-1);return value;}
struct Completion {
 HRESULT result=E_PENDING,afterForwardGetCore=E_PENDING,actualCloseResult=E_PENDING;unsigned actualCloseCalls=0,forwardingControllersDestroyed=0;bool held=false,forwarded=false,realController=false,closedAfterForward=false;
 ComPtr<ICoreWebView2Controller> controller;ComPtr<ICoreWebView2CompositionController> heldComposition;ComPtr<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler> heldHandler;
};
struct Probe {std::vector<std::shared_ptr<Completion>> completions;bool holdNext=false;unsigned started=0,completed=0;};
class ForwardController final:public RuntimeClass<RuntimeClassFlags<ClassicCom>,ChainInterfaces<ICoreWebView2Controller3,ICoreWebView2Controller2,ICoreWebView2Controller>,ICoreWebView2CompositionController> {
 ComPtr<ICoreWebView2Controller3> controller;ComPtr<ICoreWebView2CompositionController> composition;std::shared_ptr<Completion> observed;
public:
 ForwardController(ICoreWebView2CompositionController* actual,std::shared_ptr<Completion> completion):composition(actual),observed(std::move(completion)){need(actual&&SUCCEEDED(actual->QueryInterface(IID_PPV_ARGS(&controller))),"Actual Controller3 unavailable");}
 ~ForwardController(){++observed->forwardingControllersDestroyed;}
 HRESULT STDMETHODCALLTYPE get_IsVisible(BOOL *isVisible)override{return controller->get_IsVisible(isVisible);}
 HRESULT STDMETHODCALLTYPE put_IsVisible(BOOL isVisible)override{return controller->put_IsVisible(isVisible);}
 HRESULT STDMETHODCALLTYPE get_Bounds(RECT *bounds)override{return controller->get_Bounds(bounds);}
 HRESULT STDMETHODCALLTYPE put_Bounds(RECT bounds)override{return controller->put_Bounds(bounds);}
 HRESULT STDMETHODCALLTYPE get_ZoomFactor(double *zoomFactor)override{return controller->get_ZoomFactor(zoomFactor);}
 HRESULT STDMETHODCALLTYPE put_ZoomFactor(double zoomFactor)override{return controller->put_ZoomFactor(zoomFactor);}
 HRESULT STDMETHODCALLTYPE add_ZoomFactorChanged(ICoreWebView2ZoomFactorChangedEventHandler *eventHandler, EventRegistrationToken *token)override{return controller->add_ZoomFactorChanged(eventHandler,token);}
 HRESULT STDMETHODCALLTYPE remove_ZoomFactorChanged(EventRegistrationToken token)override{return controller->remove_ZoomFactorChanged(token);}
 HRESULT STDMETHODCALLTYPE SetBoundsAndZoomFactor(RECT bounds, double zoomFactor)override{return controller->SetBoundsAndZoomFactor(bounds,zoomFactor);}
 HRESULT STDMETHODCALLTYPE MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON reason)override{return controller->MoveFocus(reason);}
 HRESULT STDMETHODCALLTYPE add_MoveFocusRequested(ICoreWebView2MoveFocusRequestedEventHandler *eventHandler, EventRegistrationToken *token)override{return controller->add_MoveFocusRequested(eventHandler,token);}
 HRESULT STDMETHODCALLTYPE remove_MoveFocusRequested(EventRegistrationToken token)override{return controller->remove_MoveFocusRequested(token);}
 HRESULT STDMETHODCALLTYPE add_GotFocus(ICoreWebView2FocusChangedEventHandler *eventHandler, EventRegistrationToken *token)override{return controller->add_GotFocus(eventHandler,token);}
 HRESULT STDMETHODCALLTYPE remove_GotFocus(EventRegistrationToken token)override{return controller->remove_GotFocus(token);}
 HRESULT STDMETHODCALLTYPE add_LostFocus(ICoreWebView2FocusChangedEventHandler *eventHandler, EventRegistrationToken *token)override{return controller->add_LostFocus(eventHandler,token);}
 HRESULT STDMETHODCALLTYPE remove_LostFocus(EventRegistrationToken token)override{return controller->remove_LostFocus(token);}
 HRESULT STDMETHODCALLTYPE add_AcceleratorKeyPressed(ICoreWebView2AcceleratorKeyPressedEventHandler *eventHandler, EventRegistrationToken *token)override{return controller->add_AcceleratorKeyPressed(eventHandler,token);}
 HRESULT STDMETHODCALLTYPE remove_AcceleratorKeyPressed(EventRegistrationToken token)override{return controller->remove_AcceleratorKeyPressed(token);}
 HRESULT STDMETHODCALLTYPE get_ParentWindow(HWND *parentWindow)override{return controller->get_ParentWindow(parentWindow);}
 HRESULT STDMETHODCALLTYPE put_ParentWindow(HWND parentWindow)override{return controller->put_ParentWindow(parentWindow);}
 HRESULT STDMETHODCALLTYPE NotifyParentWindowPositionChanged(void)override{return controller->NotifyParentWindowPositionChanged();}
 HRESULT STDMETHODCALLTYPE Close(void)override{++observed->actualCloseCalls;observed->actualCloseResult=controller->Close();return observed->actualCloseResult;}
 HRESULT STDMETHODCALLTYPE get_CoreWebView2(ICoreWebView2 **coreWebView2)override{return controller->get_CoreWebView2(coreWebView2);}
 HRESULT STDMETHODCALLTYPE get_DefaultBackgroundColor(COREWEBVIEW2_COLOR *value)override{return controller->get_DefaultBackgroundColor(value);}
 HRESULT STDMETHODCALLTYPE put_DefaultBackgroundColor(COREWEBVIEW2_COLOR value)override{return controller->put_DefaultBackgroundColor(value);}
 HRESULT STDMETHODCALLTYPE get_RasterizationScale(double *scale)override{return controller->get_RasterizationScale(scale);}
 HRESULT STDMETHODCALLTYPE put_RasterizationScale(double scale)override{return controller->put_RasterizationScale(scale);}
 HRESULT STDMETHODCALLTYPE get_ShouldDetectMonitorScaleChanges(BOOL *value)override{return controller->get_ShouldDetectMonitorScaleChanges(value);}
 HRESULT STDMETHODCALLTYPE put_ShouldDetectMonitorScaleChanges(BOOL value)override{return controller->put_ShouldDetectMonitorScaleChanges(value);}
 HRESULT STDMETHODCALLTYPE add_RasterizationScaleChanged(ICoreWebView2RasterizationScaleChangedEventHandler *eventHandler, EventRegistrationToken *token)override{return controller->add_RasterizationScaleChanged(eventHandler,token);}
 HRESULT STDMETHODCALLTYPE remove_RasterizationScaleChanged(EventRegistrationToken token)override{return controller->remove_RasterizationScaleChanged(token);}
 HRESULT STDMETHODCALLTYPE get_BoundsMode(COREWEBVIEW2_BOUNDS_MODE *boundsMode)override{return controller->get_BoundsMode(boundsMode);}
 HRESULT STDMETHODCALLTYPE put_BoundsMode(COREWEBVIEW2_BOUNDS_MODE boundsMode)override{return controller->put_BoundsMode(boundsMode);}
 HRESULT STDMETHODCALLTYPE get_RootVisualTarget(IUnknown **target)override{return composition->get_RootVisualTarget(target);}
 HRESULT STDMETHODCALLTYPE put_RootVisualTarget(IUnknown *target)override{return composition->put_RootVisualTarget(target);}
 HRESULT STDMETHODCALLTYPE SendMouseInput(COREWEBVIEW2_MOUSE_EVENT_KIND eventKind, COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS virtualKeys, UINT32 mouseData, POINT point)override{return composition->SendMouseInput(eventKind,virtualKeys,mouseData,point);}
 HRESULT STDMETHODCALLTYPE SendPointerInput(COREWEBVIEW2_POINTER_EVENT_KIND eventKind, ICoreWebView2PointerInfo *pointerInfo)override{return composition->SendPointerInput(eventKind,pointerInfo);}
 HRESULT STDMETHODCALLTYPE get_Cursor(HCURSOR *cursor)override{return composition->get_Cursor(cursor);}
 HRESULT STDMETHODCALLTYPE get_SystemCursorId(UINT32 *systemCursorId)override{return composition->get_SystemCursorId(systemCursorId);}
 HRESULT STDMETHODCALLTYPE add_CursorChanged(ICoreWebView2CursorChangedEventHandler *eventHandler, EventRegistrationToken *token)override{return composition->add_CursorChanged(eventHandler,token);}
 HRESULT STDMETHODCALLTYPE remove_CursorChanged(EventRegistrationToken token)override{return composition->remove_CursorChanged(token);}
};
class ForwardEnvironment final:public RuntimeClass<RuntimeClassFlags<ClassicCom>,ChainInterfaces<ICoreWebView2Environment3,ICoreWebView2Environment2,ICoreWebView2Environment>> {
 ComPtr<ICoreWebView2Environment3> real;std::shared_ptr<Probe> probe;
public:
 ForwardEnvironment(ICoreWebView2Environment* actual,std::shared_ptr<Probe> observed):probe(std::move(observed)){need(SUCCEEDED(actual->QueryInterface(IID_PPV_ARGS(&real))),"Actual Environment3 unavailable");}
 HRESULT STDMETHODCALLTYPE CreateCoreWebView2Controller(HWND parent,ICoreWebView2CreateCoreWebView2ControllerCompletedHandler* handler)override{return real->CreateCoreWebView2Controller(parent,handler);}
 HRESULT STDMETHODCALLTYPE CreateWebResourceResponse(IStream* content,int code,LPCWSTR phrase,LPCWSTR headers,ICoreWebView2WebResourceResponse** response)override{return real->CreateWebResourceResponse(content,code,phrase,headers,response);}
 HRESULT STDMETHODCALLTYPE get_BrowserVersionString(LPWSTR* version)override{return real->get_BrowserVersionString(version);}
 HRESULT STDMETHODCALLTYPE add_NewBrowserVersionAvailable(ICoreWebView2NewBrowserVersionAvailableEventHandler* handler,EventRegistrationToken* token)override{return real->add_NewBrowserVersionAvailable(handler,token);}
 HRESULT STDMETHODCALLTYPE remove_NewBrowserVersionAvailable(EventRegistrationToken token)override{return real->remove_NewBrowserVersionAvailable(token);}
 HRESULT STDMETHODCALLTYPE CreateWebResourceRequest(LPCWSTR uri,LPCWSTR method,IStream* post,LPCWSTR headers,ICoreWebView2WebResourceRequest** request)override{return real->CreateWebResourceRequest(uri,method,post,headers,request);}
 HRESULT STDMETHODCALLTYPE CreateCoreWebView2PointerInfo(ICoreWebView2PointerInfo** info)override{return real->CreateCoreWebView2PointerInfo(info);}
 HRESULT STDMETHODCALLTYPE CreateCoreWebView2CompositionController(HWND parent,ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler* handler)override{
  auto completion=std::make_shared<Completion>();completion->held=probe->holdNext;probe->holdNext=false;probe->completions.push_back(completion);++probe->started;
  ComPtr<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler> original=handler;auto observed=probe;
  return real->CreateCoreWebView2CompositionController(parent,Callback<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler>([completion,original,observed](HRESULT hr,ICoreWebView2CompositionController* composition)->HRESULT{
   completion->result=hr;completion->realController=composition&&SUCCEEDED(composition->QueryInterface(IID_PPV_ARGS(&completion->controller)));++observed->completed;
   ComPtr<ForwardController> forwardingController;if(composition)forwardingController=Make<ForwardController>(composition,completion);
   if(completion->held){completion->heldComposition=forwardingController.Get();completion->heldHandler=original;return S_OK;}
   const auto result=original->Invoke(hr,forwardingController.Get());completion->forwarded=true;ComPtr<ICoreWebView2> view;if(completion->controller){completion->afterForwardGetCore=completion->controller->get_CoreWebView2(&view);completion->closedAfterForward=completion->actualCloseCalls>0&&SUCCEEDED(completion->actualCloseResult);}return result;
  }).Get());
 }
};
static void releaseHeld(const std::shared_ptr<Completion>& completion){need(completion->heldHandler&&completion->realController&&SUCCEEDED(completion->result),"Actual held controller was not created");need(SUCCEEDED(completion->heldHandler->Invoke(completion->result,completion->heldComposition.Get())),"Actual production completion failed");completion->forwarded=true;ComPtr<ICoreWebView2> view;completion->afterForwardGetCore=completion->controller->get_CoreWebView2(&view);completion->closedAfterForward=completion->actualCloseCalls>0&&SUCCEEDED(completion->actualCloseResult);completion->heldHandler.Reset();completion->heldComposition.Reset();}
static bool closed(const std::shared_ptr<Completion>& completion){return completion->actualCloseCalls>0&&SUCCEEDED(completion->actualCloseResult);}
static std::wstring lower(std::wstring value){for(auto& c:value)c=static_cast<wchar_t>(towlower(c));return value;}
struct OwnHandle {
 HANDLE value=nullptr;
 explicit OwnHandle(HANDLE initial=nullptr):value(initial){}
 ~OwnHandle(){reset();}
 OwnHandle(const OwnHandle&)=delete;
 OwnHandle& operator=(const OwnHandle&)=delete;
 OwnHandle(OwnHandle&& other)noexcept:value(std::exchange(other.value,nullptr)){}
 void reset(HANDLE next=nullptr){if(value)CloseHandle(value);value=next;}
};
static ULONGLONG processBirth(HANDLE process){FILETIME birth{},end{},kernel{},user{};need(GetProcessTimes(process,&birth,&end,&kernel,&user),"Own process birth unavailable");return (static_cast<ULONGLONG>(birth.dwHighDateTime)<<32)|birth.dwLowDateTime;}
static bool inJob(HANDLE process,HANDLE job){BOOL member=FALSE;return IsProcessInJob(process,job,&member)&&member;}
static bool onDesktop(DWORD thread,const std::wstring& expected){
 const auto desk=GetThreadDesktop(thread);wchar_t name[256]{};DWORD used=0;
 return desk&&GetUserObjectInformationW(desk,UOI_NAME,name,sizeof(name),&used)&&expected==name;
}
#ifdef YMCC_TEST_REAL_ROOT_EXIT
#include YMCC_TEST_REAL_ROOT_EXIT_HEADER
#endif

#ifdef YMCC_TEST_CONTROL_FEED_HIDDEN
// Transport-only probe: real WebView/JS, synthetic read-only packets, no device policy.
template<class Check> static void measureHiddenControlFeed(Carrier& carrier,ICoreWebView2Controller* controller,Check&& check,Json& report){
 struct State {Json rows=Json::array();std::map<unsigned long long,size_t> indices;unsigned long long pending=0;unsigned malformed=0;};
 const auto state=std::make_shared<State>();auto* view=CarrierTestAccess::view(carrier);need(view&&controller,"Hidden probe has no actual controller");
 const std::string nonce="private-control-"+std::to_string(GetCurrentProcessId())+"-"+std::to_string(GetTickCount64());
 EventRegistrationToken token{};
 const auto registered=view->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>([state,nonce](ICoreWebView2*,ICoreWebView2WebMessageReceivedEventArgs* args)->HRESULT{
  LPWSTR text=nullptr;if(FAILED(args->get_WebMessageAsJson(&text))||!text)return S_OK;
  const auto message=Json::parse(utf8(text),nullptr,false);CoTaskMemFree(text);
  if(message.is_discarded()||!message.is_object()||message.value("fixture",std::string{})!="monitor-control-ack")return S_OK;
  try{
   if(message.value("nonce",std::string{})!=nonce)return S_OK;
   const auto seq=message.at("seq").get<unsigned long long>();const auto found=state->indices.find(seq);if(found==state->indices.end())return S_OK;
   auto& row=state->rows[found->second];if(row.value("ackReceived",false))return S_OK;
   if(message.at("observedAt")!=row.at("observedAt")){++state->malformed;return S_OK;}
   row["ackReceived"]=true;row["ackRoundTripMs"]=GetTickCount64()-row.at("sentTick").get<unsigned long long>();
   row["jsVisibility"]=message.value("visibility",std::string{});row["timerCount"]=message.value("timerCount",0ULL);
   row["timerMaxGapMs"]=message.value("timerMaxGapMs",0.0);row["timerQuietMs"]=message.value("timerQuietMs",0.0);
   row["jsReceivedAt"]=message.value("receivedAt",0ULL);if(state->pending==seq)state->pending=0;
  }catch(...){++state->malformed;}return S_OK;
 }).Get(),&token);need(SUCCEEDED(registered),"Hidden ACK receiver registration failed");
 struct Remove {ICoreWebView2* view;EventRegistrationToken token;~Remove(){if(view)view->remove_WebMessageReceived(token);}} remove{view,token};
 const auto window=CarrierTestAccess::window(carrier);need(window&&IsWindow(window),"Hidden probe parent missing");
 ShowWindow(window,SW_SHOWNOACTIVATE);
 unsigned long long seq=0;Json phases=Json::array();
 const auto phase=[&](const char* name,DWORD duration,bool visible){
  need(SUCCEEDED(controller->put_IsVisible(visible?TRUE:FALSE)),"Actual controller visibility transition failed");
  BOOL actual=FALSE;need(SUCCEEDED(controller->get_IsVisible(&actual))&&bool(actual)==visible,"Actual controller visibility readback failed");
  const auto start=GetTickCount64(),end=start+duration;auto next=start+500ULL;
  while(GetTickCount64()<end){
   pump();const auto now=GetTickCount64();
   if(state->pending){auto& old=state->rows[state->indices.at(state->pending)];if(now-old.at("sentTick").get<unsigned long long>()>=6000){old["timedOut"]=true;state->pending=0;}}
   if(now>=next&&!state->pending){
    next=now+3000;FILETIME stamp{};GetSystemTimeAsFileTime(&stamp);ULARGE_INTEGER ticks{};ticks.LowPart=stamp.dwLowDateTime;ticks.HighPart=stamp.dwHighDateTime;
    const auto observed=ticks.QuadPart/10000ULL-11644473600000ULL;const auto id=++seq;
    state->indices.emplace(id,state->rows.size());state->rows.push_back({{"phase",name},{"seq",id},{"sentTick",now},{"observedAt",observed},{"phaseElapsedMs",now-start},{"nativeVisible",visible},{"ackReceived",false},{"timedOut",false}});
    const auto payload=wide(Json{{"event","monitor.controlFeed.sample"},{"data",{{"nonce",nonce},{"seq",id},{"observedAt",observed},{"syntheticReadOnly",true}}}}.dump());
    const auto hr=view->PostWebMessageAsJson(payload.c_str());state->rows.back()["postHr"]=static_cast<long>(hr);if(SUCCEEDED(hr))state->pending=id;
   }
   MsgWaitForMultipleObjects(0,nullptr,FALSE,50,QS_ALLINPUT);
  }
  if(state->pending&&!until([&]{return !state->pending;},6000)){state->rows[state->indices.at(state->pending)]["timedOut"]=true;state->pending=0;}
  phases.push_back({{"name",name},{"requestedMs",duration},{"actualMs",GetTickCount64()-start},{"nativeVisible",visible}});
 };
 phase("visible-baseline",9000,true);phase("hidden",360000,false);phase("visible-recovery",9000,true);
 unsigned baseline=0,hidden=0,recovery=0,lateHidden=0;bool allFresh=true,allVisibility=true;unsigned long long firstBaseline=0,lastBaseline=0,lastHidden=0,lastRecovery=0,maxAck=0,maxSourceGap=0,previousSource=0;double maxTimerGap=0;
 for(const auto& row:state->rows){
  const auto name=row.at("phase").get<std::string>();const bool ack=row.value("ackReceived",false);const auto sent=row.at("sentTick").get<unsigned long long>();
  if(previousSource)maxSourceGap=std::max(maxSourceGap,sent-previousSource);previousSource=sent;
  allFresh=allFresh&&row.at("postHr").get<long>()>=0&&ack&&!row.value("timedOut",false)&&row.value("ackRoundTripMs",6000ULL)<6000;
  allVisibility=allVisibility&&ack&&row.value("jsVisibility",std::string{})==(name=="hidden"?"hidden":"visible");
  maxAck=std::max(maxAck,row.value("ackRoundTripMs",0ULL));maxTimerGap=std::max(maxTimerGap,std::max(row.value("timerMaxGapMs",0.0),row.value("timerQuietMs",0.0)));
  const auto count=row.value("timerCount",0ULL);
  if(name=="visible-baseline"){if(!baseline)firstBaseline=count;++baseline;lastBaseline=count;}
  if(name=="hidden"){++hidden;lastHidden=count;if(row.at("phaseElapsedMs").get<unsigned long long>()>=300000)++lateHidden;}
  if(name=="visible-recovery"){++recovery;lastRecovery=count;}
 }
 report["controlFeedHidden"]={{"scope","actual-private-WebView2-transport-only"},{"hardwareAndPolicyExecuted",false},{"sourcePeriodMs",3000},{"ackLimitMs",6000},{"phases",phases},{"rows",state->rows},{"malformedAcks",state->malformed},{"maxAckRoundTripMs",maxAck},{"maxSourceGapMs",maxSourceGap},{"maxTimerGapMs",maxTimerGap},{"timerThrottlingObserved",maxTimerGap>=10000},{"lateHiddenSamples",lateHidden},{"hiddenSamples",hidden}};
 check("visible and restored phases receive real JS samples",baseline>=3&&recovery>=3);
 check("actual JS visibility follows the controller through six hidden minutes",allVisibility&&phases[1].at("actualMs").get<unsigned long long>()>=360000&&hidden>=110&&lateHidden>=15);
 check("every actual hidden transport ACK stays inside the six second observation window",allFresh&&state->malformed==0&&maxSourceGap<6000);
 check("visible timer baseline and recovery are live without disabling throttling",lastBaseline>firstBaseline&&lastRecovery>lastHidden);
 const auto removed=view->remove_WebMessageReceived(token);remove.view=nullptr;report["controlFeedHidden"]["ackReceiverRemoveHr"]=static_cast<long>(removed);
 check("hidden transport ACK handler is removed before controller retirement",SUCCEEDED(removed));
}
#endif

static int worker(const std::filesystem::path& web,const std::filesystem::path& out,HANDLE jobHandle,const std::wstring& desktopName){
 Json report={{"status","FAIL"},{"cases",Json::array()},{"actualWebView2Controllers",true},{"controllerTestDouble",false},{"environmentForwardingObserver",true},{"syntheticLocalRendererHandshake",true},{"actualProductRendererVue",false},{"privateDesktop",true},{"desktopSwitched",false},{"normalYmccStarted",false},{"deviceIo",false},{"sleep",false},{"manualSleepAcceptanceReady",false}};
 bool initialized=false,browserExitCheckFailed=false;OwnHandle job{jobHandle};std::vector<std::pair<UINT32,OwnHandle>> browsers;ComPtr<ICoreWebView2Environment> realEnvironment;ComPtr<ForwardEnvironment> forwarding;auto probe=std::make_shared<Probe>();unsigned checks=0;std::string error,browserAdmissionError;Json events=Json::array();
 auto observeBrowserHandles=[&](const char* phase){
  Json rows=Json::array();
  for(const auto& [pid,handle]:browsers){
   const auto state=WaitForSingleObject(handle.value,0);
   const auto waitError=state==WAIT_FAILED?GetLastError():0;
   rows.push_back({{"pid",pid},{"waitResult",state},{"waitError",waitError}});
  }
  report["browserExitObservation"][phase]={{"tickMs",GetTickCount64()},{"handles",std::move(rows)}};
 };
 auto check=[&](const char* name,bool value){++checks;report["cases"].push_back({{"name",name},{"passed",value}});need(value,name);};
 try{
  need(job.value&&SetHandleInformation(job.value,HANDLE_FLAG_INHERIT,0)&&inJob(GetCurrentProcess(),job.value),"Worker is not a member of the exact owned Job");
  need(onDesktop(GetCurrentThreadId(),desktopName),"Worker is not on the private desktop");
  const auto workerBirth=processBirth(GetCurrentProcess());
  report["workerOwnership"]={{"pid",GetCurrentProcessId()},{"startFileTimeUtc",std::to_string(workerBirth)},{"desktopName",utf8(desktopName)},{"inOwnedJob",true}};
  report["browserOwnership"]=Json::array();
  const auto runtime=envValue(L"YMCC_RADIAL_FIXED_RUNTIME"),version=envValue(L"YMCC_RADIAL_FIXED_RUNTIME_VERSION");LPWSTR actual=nullptr;need(SUCCEEDED(GetAvailableCoreWebView2BrowserVersionString(runtime.c_str(),&actual))&&actual,"Explicit runtime version unavailable");const bool exact=version==actual;report["runtimeVersion"]=utf8(actual);CoTaskMemFree(actual);need(exact,"Explicit runtime version mismatch");
  initialized=SUCCEEDED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED));need(initialized,"STA COM initialization failed");
  auto options=Make<CoreWebView2EnvironmentOptions>();options->put_AllowSingleSignOnUsingOSPrimaryAccount(FALSE);options->put_AdditionalBrowserArguments(L"--disable-background-networking --disable-component-update --disable-sync --no-first-run --disable-features=msSmartScreenProtection,WebRtcAllowInputVolumeAdjustment --host-resolver-rules=MAP * ~NOTFOUND --autoplay-policy=user-gesture-required");
  need(SUCCEEDED(options->put_ExclusiveUserDataFolderAccess(TRUE)),"Exclusive WebView profile unavailable");
  bool complete=false;HRESULT environmentResult=E_PENDING;const auto profile=out/L"owned-webview-profile";need(std::filesystem::create_directory(profile),"Fresh own browser profile required");const auto requested=CreateCoreWebView2EnvironmentWithOptions(runtime.c_str(),profile.c_str(),options.Get(),Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([&](HRESULT hr,ICoreWebView2Environment* value)->HRESULT{environmentResult=hr;realEnvironment=value;complete=true;return S_OK;}).Get());
  need(SUCCEEDED(requested)&&until([&]{return complete;},20000)&&SUCCEEDED(environmentResult)&&realEnvironment,"Actual explicit WebView2 environment creation failed");forwarding=Make<ForwardEnvironment>(realEnvironment.Get(),probe);
  const auto admit=[&](ICoreWebView2* view,HWND parent){
   try{
    DWORD parentPid=0;
    const auto thread=parent?GetWindowThreadProcessId(parent,&parentPid):0;
    need(thread&&parentPid==GetCurrentProcessId()&&onDesktop(thread,desktopName),"Actual controller parent is not on the private desktop");
    UINT32 pid=0;need(SUCCEEDED(view->get_BrowserProcessId(&pid))&&pid,"Actual browser PID unavailable");
    const auto existing=std::find_if(browsers.begin(),browsers.end(),[&](const auto& row){return row.first==pid;});
    if(existing==browsers.end()){
     OwnHandle browser(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid));
     need(browser.value&&inJob(browser.value,job.value),"Actual browser is not a member of the exact owned Job");
     wchar_t image[32768]{};DWORD length=32768;
     need(QueryFullProcessImageNameW(browser.value,0,image,&length)&&lower(image)==lower((std::filesystem::path(runtime)/L"msedgewebview2.exe").wstring()),"Browser image differs from explicit runtime");
     const auto birth=processBirth(browser.value);need(birth>=workerBirth,"Browser predates own worker");
     need(WaitForSingleObject(browser.value,0)==WAIT_TIMEOUT,"Actual browser exited before controller admission");
     if(browsers.empty()){report["browserPid"]=pid;report["browserObservedImage"]=utf8(image);report["browserBirth"]=birth;}
     report["browserOwnership"].push_back({{"pid",pid},{"image",utf8(image)},{"inOwnedJob",true},{"startFileTimeUtc",std::to_string(birth)},{"beforePageMapping",true},{"controllerParentDesktop",utf8(desktopName)},{"exclusiveProfile",true}});
     browsers.emplace_back(pid,std::move(browser));
    }else need(WaitForSingleObject(existing->second.value,0)==WAIT_TIMEOUT,"Actual browser exited before controller admission");
    ComPtr<ICoreWebView2_3> resource;return SUCCEEDED(view->QueryInterface(IID_PPV_ARGS(&resource)))&&SUCCEEDED(resource->SetVirtualHostNameToFolderMapping(L"app.localhost",web.c_str(),COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS));
   }catch(const std::exception& e){browserAdmissionError=e.what();return false;}
  };
  auto configure=[&](Carrier& carrier){Config config;config.noticeOnly=true;config.serve=[&,owned=&carrier](ICoreWebView2* view){return admit(view,CarrierTestAccess::window(*owned));};
   config.notify=[&](const std::string& event,const Json& value){events.push_back({{"event",event},{"data",value}});};carrier.initialize(forwarding.Get(),std::move(config));};
  auto create=[&](Carrier& carrier,const std::string& nonce){auto lease=carrier.reserveNotice(nonce)["leaseId"].get<unsigned long long>();auto result=carrier.create(0,0,nonce,true,lease);result["leaseId"]=lease;return result;};
  auto ready=[&](Carrier& carrier){const bool readyOrError=until([&]{return !browserAdmissionError.empty()||carrier.status().value("ready",false);},12000);need(browserAdmissionError.empty(),browserAdmissionError.c_str());return readyOrError;};
#ifdef YMCC_TEST_REAL_ROOT_EXIT
  {
   Carrier carrier;configure(carrier);const auto owner=create(carrier,"actual-root-exit-monitor-owner");
   check("real notice is ready before main browser exit testing",ready(carrier));
   need(probe->completions.size()==1&&probe->completed==1&&probe->completions[0]->realController,"Expected one real notice controller");
   const auto completion=probe->completions[0];
   // Observe the notice controller via forwarding; the main visual host uses
   // the same actual environment without altering the notice-only counters.
   noticeRootDestroy::runReal(carrier,realEnvironment.Get(),check,admit,report);
   check("original root destroy closes the real notice controller exactly once",completion->actualCloseCalls==1&&closed(completion)&&CarrierTestAccess::empty(carrier));
   bool rejected=false;
   try{carrier.create(0,0,owner["nonce"].get<std::string>(),true,owner["leaseId"].get<unsigned long long>());}
   catch(const std::exception& e){rejected=std::string_view(e.what()).find("lease retired or replaced")!=std::string_view::npos;}
   completion->controller.Reset();
   check("stale lease is rejected and the closed composition reference is released",rejected&&completion->forwardingControllersDestroyed==1&&probe->started==1);
  }
#elif defined(YMCC_TEST_CONTROL_FEED_HIDDEN)
  {
   Carrier carrier;configure(carrier);const auto owner=create(carrier,"actual-control-feed-hidden-owner");
   check("one actual private composition controller is ready for the hidden transport probe",ready(carrier));
   const auto completion=probe->completions.back();need(completion->realController,"Hidden probe controller is a test double");
   measureHiddenControlFeed(carrier,completion->controller.Get(),check,report);
   const auto weak=CarrierTestAccess::state(carrier);const auto retired=carrier.retireNotice(owner["leaseId"].get<unsigned long long>(),owner["nonce"].get<std::string>());
   check("hidden transport probe retires its exact real controller and native owner",retired.value("leaseRetired",false)&&retired.value("resourcesDestroyed",false)&&retired.value("ownedOnly",false)&&weak.expired()&&closed(completion)&&completion->actualCloseCalls==1);
   carrier.shutdown();completion->controller.Reset();
  }
#else
  auto retire=[&](Carrier& carrier,const Json& owner){const auto result=carrier.retireNotice(owner["leaseId"].get<unsigned long long>(),owner["nonce"].get<std::string>());return result.value("leaseRetired",false)&&result.value("resourcesDestroyed",false)&&result.value("ownedOnly",false);};
  {
   Carrier carrier;configure(carrier);auto owner=create(carrier,"actual-webview-ready-owner-0001");check("actual composition controller and inert local renderer become ready",ready(carrier));auto completion=probe->completions.back();need(completion->realController,"No actual composition controller");
   HWND window=CarrierTestAccess::window(carrier);auto weak=CarrierTestAccess::state(carrier);check("native exact retirement destroys actual WebView2 parent HWND",retire(carrier,owner)&&!IsWindow(window));check("production retirement invokes actual controller Close and receives success",closed(completion));check("actual renderer callbacks do not retain the retired native State",weak.expired()&&CarrierTestAccess::empty(carrier));carrier.shutdown();completion->controller.Reset();
  }
  {
   Carrier carrier;configure(carrier);auto owner=create(carrier,"actual-webview-normal-close-0002");need(ready(carrier),"Ordinary close fixture not ready");auto completion=probe->completions.back();const auto id=owner["id"].get<int>();check("ordinary production close closes real controller and owns no State",carrier.close(id,owner["nonce"].get<std::string>())&&closed(completion)&&CarrierTestAccess::empty(carrier));bool rejected=false;try{carrier.create(0,0,owner["nonce"].get<std::string>(),true,owner["leaseId"].get<unsigned long long>());}catch(const std::exception& e){rejected=std::string(e.what()).find("lease retired")!=std::string::npos;}check("ordinary close revokes old native create lease",rejected);carrier.shutdown();completion->controller.Reset();
  }
  {
   Carrier carrier;configure(carrier);probe->holdNext=true;auto owner=create(carrier,"actual-webview-late-retire-0003");auto completion=probe->completions.back();need(until([&]{return completion->realController&&completion->heldHandler;},12000),"Actual late controller creation did not complete");const auto weak=CarrierTestAccess::state(carrier);check("real completed controller is held before delivery to production",!completion->forwarded&&!weak.expired());check("retire releases native State before real completion callback arrives",retire(carrier,owner)&&weak.expired());releaseHeld(completion);check("late actual completion closes its real controller and cannot recreate State",completion->closedAfterForward&&CarrierTestAccess::empty(carrier));carrier.shutdown();completion->controller.Reset();
  }
  {
   auto carrier=std::make_unique<Carrier>();configure(*carrier);probe->holdNext=true;auto owner=create(*carrier,"actual-webview-after-destructor-0004");auto completion=probe->completions.back();need(until([&]{return completion->realController&&completion->heldHandler;},12000),"Destructor fixture did not create real controller");HWND window=CarrierTestAccess::window(*carrier);auto weak=CarrierTestAccess::state(*carrier);carrier.reset();check("Carrier destructor destroys HWND and expires State while actual callback is held",!IsWindow(window)&&weak.expired());releaseHeld(completion);check("actual completion after Carrier destructor is safe and closes controller",completion->closedAfterForward);completion->controller.Reset();
  }
  {
   Carrier carrier;configure(carrier);probe->holdNext=true;auto old=create(carrier,"actual-webview-old-owner-0005");auto oldCompletion=probe->completions.back();need(until([&]{return oldCompletion->realController&&oldCompletion->heldHandler;},12000),"Old real callback not held");need(retire(carrier,old),"Old native lease not retired");auto current=create(carrier,"actual-webview-current-owner-0006");need(ready(carrier),"New actual owner did not become ready");auto currentCompletion=probe->completions.back();const auto currentWindow=CarrierTestAccess::window(carrier);releaseHeld(oldCompletion);check("late real old callback closes only old controller and preserves new owner",oldCompletion->closedAfterForward&&!closed(currentCompletion)&&CarrierTestAccess::window(carrier)==currentWindow&&carrier.status().value("ready",false));check("new current actual controller retires independently",retire(carrier,current)&&closed(currentCompletion));carrier.shutdown();oldCompletion->controller.Reset();currentCompletion->controller.Reset();
  }
  for(unsigned i=0;i<3;i++){Carrier carrier;configure(carrier);const auto nonce="actual-webview-repeat-owner-000"+std::to_string(i);auto owner=create(carrier,nonce);need(ready(carrier),"Repeated actual owner not ready");auto completion=probe->completions.back();auto weak=CarrierTestAccess::state(carrier);check(("repeat actual controller lifecycle "+std::to_string(i)).c_str(),retire(carrier,owner)&&weak.expired()&&closed(completion));carrier.shutdown();completion->controller.Reset();}
  check("all nine real completion callbacks forwarded and references released",probe->started==9&&probe->completed==9&&std::all_of(probe->completions.begin(),probe->completions.end(),[](const auto& c){return c->realController&&c->forwarded&&c->actualCloseCalls==1&&SUCCEEDED(c->actualCloseResult)&&c->forwardingControllersDestroyed==1&&!c->controller&&!c->heldComposition&&!c->heldHandler;}));
#endif
  check("all production native event hooks and owners released",CarrierTestAccess::hooks()==0&&CarrierTestAccess::owners()==0);
  const auto releaseBegin=GetTickCount64();
  forwarding.Reset();realEnvironment.Reset();
  const auto waitBegin=GetTickCount64();
  const bool browserExited=!browsers.empty()&&until([&]{return std::all_of(browsers.begin(),browsers.end(),[](const auto& row){return WaitForSingleObject(row.second.value,0)==WAIT_OBJECT_0;});},15000);
  report["browserExitObservation"]={{"releaseBeginTickMs",releaseBegin},{"waitBeginTickMs",waitBegin},{"waitEndTickMs",GetTickCount64()},{"boundBrowserCount",browsers.size()}};
  browserExitCheckFailed=!browserExited;
  check("own explicit browser exits naturally before owned Job cleanup",browserExited);report["browserNaturalExitBeforeJobClose"]=true;report["status"]="PASS";
 }catch(const std::exception& failure){error=failure.what();report["error"]=error;report["win32Error"]=GetLastError();}
 if(browserExitCheckFailed)observeBrowserHandles("afterFailedWait");
 for(auto& c:probe->completions){if(c->controller)c->controller->Close();c->heldHandler.Reset();c->heldComposition.Reset();c->controller.Reset();}
 forwarding.Reset();realEnvironment.Reset();
 if(browserExitCheckFailed)observeBrowserHandles("beforeComUninitialize");
 if(initialized)CoUninitialize();
 if(browserExitCheckFailed)observeBrowserHandles("afterComUninitialize");
 browsers.clear();job.reset();report["startedActualCompositionControllers"]=probe->started;report["completedActualCompositionControllers"]=probe->completed;report["actualControllerCloseObservations"]=Json::array();for(const auto& c:probe->completions)report["actualControllerCloseObservations"].push_back({{"realController",c->realController},{"actualCloseCalls",c->actualCloseCalls},{"actualCloseResult",(long)c->actualCloseResult},{"forwardingControllersDestroyed",c->forwardingControllersDestroyed},{"postCloseGetterResult",(long)c->afterForwardGetCore}});report["checks"]=checks;report["events"]=events;report["remainingNativeHooks"]=CarrierTestAccess::hooks();report["remainingNativeOwners"]=CarrierTestAccess::owners();std::ofstream saved(out/L"real-webview-result.json",std::ios::binary);saved<<report.dump(2)<<'\n';std::cout<<Json{{"status",report["status"]},{"checks",checks},{"actualControllers",probe->completed},{"error",error}}.dump()<<'\n';return report["status"]=="PASS"&&saved.good()?0:2;
}
static std::wstring quoteWorkerArgument(const std::wstring& value){need(value.find(L'"')==std::wstring::npos,"Quoted path rejected");return L"\""+value+L"\"";}
int wmain(int argc,wchar_t** argv){
 if(argc==6&&std::wstring(argv[1])==L"--owned-worker"){
  wchar_t* end=nullptr;const auto handle=std::wcstoull(argv[4],&end,10);
  if(!handle||!end||*end||handle!=static_cast<ULONG_PTR>(handle))return 10;
  return worker(argv[2],argv[3],reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(handle)),argv[5]);
 }
 if(argc!=4)return 10;
 const std::filesystem::path web=argv[1],out=argv[2];HDESK desktop=nullptr;OwnHandle job;PROCESS_INFORMATION child{};
 Json report={{"status","FAIL"},{"privateDesktop",false},{"desktopSwitched",false},{"ownedJobOnly",false},{"normalYmccStarted",false},{"forcedTermination",false},{"jobZeroBeforeClose",false}};int exit=3;bool assigned=false;
 try{
  auto name=L"YMCC_Notice_Real_WebView_"+std::to_wstring(GetCurrentProcessId())+L"_"+std::to_wstring(GetTickCount64());
  desktop=CreateDesktopW(name.c_str(),nullptr,nullptr,0,GENERIC_ALL,nullptr);need(desktop,"Private desktop creation failed");report["privateDesktop"]=true;
  job.reset(CreateJobObjectW(nullptr,nullptr));need(job.value,"Own Job unavailable");
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  need(SetInformationJobObject(job.value,JobObjectExtendedLimitInformation,&limits,sizeof(limits)),"Own Job cleanup policy failed");
  need(QueryInformationJobObject(job.value,JobObjectExtendedLimitInformation,&limits,sizeof(limits),nullptr)&&limits.BasicLimitInformation.LimitFlags==JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,"Own Job limits permit unexpected behavior");
  report["jobBreakawayDisabled"]=true;
  wchar_t executable[32768]{};const auto length=GetModuleFileNameW(nullptr,executable,32768);need(length&&length<32768,"Own executable unavailable");
  OwnHandle query;need(DuplicateHandle(GetCurrentProcess(),job.value,GetCurrentProcess(),&query.value,JOB_OBJECT_QUERY,TRUE,0),"Own Job query handle unavailable");
  auto command=quoteWorkerArgument(executable)+L" --owned-worker "+quoteWorkerArgument(web.wstring())+L" "+quoteWorkerArgument(out.wstring())+L" "+std::to_wstring(reinterpret_cast<ULONG_PTR>(query.value))+L" "+quoteWorkerArgument(name);
  SIZE_T attributeSize=0;InitializeProcThreadAttributeList(nullptr,1,0,&attributeSize);need(attributeSize>0,"Worker attribute size unavailable");
  std::vector<unsigned char> attributeStorage(attributeSize);
  auto attributes=reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(attributeStorage.data());
  need(InitializeProcThreadAttributeList(attributes,1,0,&attributeSize),"Worker attribute list unavailable");
  STARTUPINFOEXW startup{};startup.StartupInfo.cb=sizeof(startup);startup.StartupInfo.lpDesktop=name.data();startup.lpAttributeList=attributes;
  const bool inherited=UpdateProcThreadAttribute(attributes,0,PROC_THREAD_ATTRIBUTE_HANDLE_LIST,&query.value,sizeof(query.value),nullptr,nullptr)!=FALSE;
  const bool created=inherited&&CreateProcessW(executable,command.data(),nullptr,nullptr,TRUE,CREATE_SUSPENDED|EXTENDED_STARTUPINFO_PRESENT,nullptr,nullptr,&startup.StartupInfo,&child);
  const auto createError=GetLastError();DeleteProcThreadAttributeList(attributes);query.reset();SetLastError(createError);
  need(created,"Own private worker creation or restricted handle binding failed");
  assigned=AssignProcessToJobObject(job.value,child.hProcess)!=FALSE;
  need(assigned&&inJob(child.hProcess,job.value),"Own worker Job binding failed");
  report["ownedJobOnly"]=true;report["workerAssignedBeforeResume"]=true;
  report["workerPid"]=child.dwProcessId;report["workerStartFileTimeUtc"]=std::to_string(processBirth(child.hProcess));report["desktopName"]=utf8(name);

#ifdef YMCC_TEST_CONTROL_FEED_HIDDEN
  const auto deadline=GetTickCount64()+430000;report["workerDeadlineMs"]=430000;
#else
  const auto deadline=GetTickCount64()+120000;
#endif
  need(ResumeThread(child.hThread)==1,"Own worker resume failed");
  const auto remaining=[&](){const auto now=GetTickCount64();return static_cast<DWORD>(now<deadline?deadline-now:0);};
  need(WaitForSingleObject(child.hProcess,remaining())==WAIT_OBJECT_0,"Own worker original120s deadline exceeded");
  report["workerExitObservedTickMs"]=GetTickCount64();
  DWORD code=3;need(GetExitCodeProcess(child.hProcess,&code),"Own worker exit unavailable");report["workerExitCode"]=code;
  for(;;){
   JOBOBJECT_BASIC_ACCOUNTING_INFORMATION accounting{};
   need(QueryInformationJobObject(job.value,JobObjectBasicAccountingInformation,&accounting,sizeof(accounting),nullptr),"Own Job activity unavailable");
   report["activeProcessesBeforeJobClose"]=accounting.ActiveProcesses;report["totalProcessesInJob"]=accounting.TotalProcesses;
   const auto left=remaining();need(left>0,"Own Job did not drain before the original120s deadline");
   if(accounting.ActiveProcesses==0){report["jobZeroBeforeClose"]=true;report["jobZeroObservedTickMs"]=GetTickCount64();break;}
   Sleep(std::min<DWORD>(left,10));
  }
  exit=static_cast<int>(code);report["status"]=code==0?"PASS":"FAIL";
 }catch(const std::exception& e){
  report["error"]=e.what();report["win32Error"]=GetLastError();
  if(child.hProcess){report["forcedTermination"]=true;report["terminationRequestedSuccessfully"]=(assigned?TerminateJobObject(job.value,3):TerminateProcess(child.hProcess,3))!=FALSE;}
 }
 job.reset();if(child.hThread)CloseHandle(child.hThread);if(child.hProcess)CloseHandle(child.hProcess);
 if(desktop){const bool closedDesktop=CloseDesktop(desktop)!=FALSE;report["privateDesktopClosed"]=closedDesktop;if(!closedDesktop){report["status"]="FAIL";report["desktopCloseError"]=GetLastError();exit=3;}}
 std::ofstream saved(out/L"real-webview-private-launch.json",std::ios::binary);saved<<report.dump(2)<<'\n';std::cout<<report.dump()<<'\n';return saved.good()?exit:3;
}
