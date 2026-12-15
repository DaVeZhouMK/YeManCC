#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
static bool pointerMetadataEnabled=false;
static UINT32 failedPointerMetadataId=0;
static HWND failedClientConversion=nullptr;
static HWND failedScreenConversion=nullptr;
static BOOL fixtureClientToScreen(HWND window,POINT* point){if(window==failedScreenConversion){SetLastError(ERROR_INVALID_WINDOW_HANDLE);return FALSE;}return ClientToScreen(window,point);}
static BOOL fixtureScreenToClient(HWND window,POINT* point){if(window==failedClientConversion){SetLastError(ERROR_INVALID_WINDOW_HANDLE);return FALSE;}return ScreenToClient(window,point);}
static POINTER_INFO pointerMetadata{};
static BOOL fixtureGetPointerInfo(UINT32 id,POINTER_INFO* value){
 if(id==failedPointerMetadataId){SetLastError(ERROR_NOT_FOUND);return FALSE;}
 if(pointerMetadataEnabled&&id==pointerMetadata.pointerId){*value=pointerMetadata;return TRUE;}
 return GetPointerInfo(id,value);
}
static HWND observedLeaseTimerWindow=nullptr,rejectedLeaseTimerWindow=nullptr;
static unsigned observedLeaseTimerCalls=0;static UINT observedLeaseTimerDuration=0;
static UINT_PTR fixtureSetTimer(HWND window,UINT_PTR id,UINT duration,TIMERPROC proc){
 if(window==observedLeaseTimerWindow){++observedLeaseTimerCalls;observedLeaseTimerDuration=duration;}
 if(window==rejectedLeaseTimerWindow){SetLastError(ERROR_NOT_ENOUGH_MEMORY);return 0;}
 return SetTimer(window,id,duration,proc);
}
#define SetTimer fixtureSetTimer
#define GetPointerInfo fixtureGetPointerInfo
#define ScreenToClient fixtureScreenToClient
#define ClientToScreen fixtureClientToScreen
#include "monitor_desktop_hud.test.h"
#undef SetTimer
#undef GetPointerInfo
#undef ScreenToClient
#undef ClientToScreen
#include <fstream>
#include <iostream>
#include <vector>
using namespace ymcc;using namespace ymcc::desktophud;
// COM boundary recorder only; production Carrier/Win32/input methods remain unchanged.
class NoticeControllerRecorder final : public Microsoft::WRL::RuntimeClass<Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,ICoreWebView2Controller> {
public:
 BOOL visible=TRUE,closed=FALSE,visibleAtClose=TRUE;unsigned showWrites=0,closeCalls=0;bool callbackActive=false,closedInsideCallback=false;std::function<void()> onClose;RECT rect{};
 HRESULT STDMETHODCALLTYPE get_IsVisible(BOOL *isVisible) override {*isVisible=visible;return S_OK;}
 HRESULT STDMETHODCALLTYPE put_IsVisible(BOOL isVisible) override {visible=isVisible;if(isVisible)++showWrites;return S_OK;}
 HRESULT STDMETHODCALLTYPE get_Bounds(RECT *bounds) override {*bounds=rect;return S_OK;}
 HRESULT STDMETHODCALLTYPE put_Bounds(RECT bounds) override {rect=bounds;return S_OK;}
 HRESULT STDMETHODCALLTYPE get_ZoomFactor(double *zoomFactor) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE put_ZoomFactor(double zoomFactor) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE add_ZoomFactorChanged(ICoreWebView2ZoomFactorChangedEventHandler *eventHandler, EventRegistrationToken *token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE remove_ZoomFactorChanged(EventRegistrationToken token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE SetBoundsAndZoomFactor(RECT bounds, double zoomFactor) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON reason) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE add_MoveFocusRequested(ICoreWebView2MoveFocusRequestedEventHandler *eventHandler, EventRegistrationToken *token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE remove_MoveFocusRequested(EventRegistrationToken token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE add_GotFocus(ICoreWebView2FocusChangedEventHandler *eventHandler, EventRegistrationToken *token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE remove_GotFocus(EventRegistrationToken token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE add_LostFocus(ICoreWebView2FocusChangedEventHandler *eventHandler, EventRegistrationToken *token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE remove_LostFocus(EventRegistrationToken token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE add_AcceleratorKeyPressed(ICoreWebView2AcceleratorKeyPressedEventHandler *eventHandler, EventRegistrationToken *token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE remove_AcceleratorKeyPressed(EventRegistrationToken token) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE get_ParentWindow(HWND *parentWindow) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE put_ParentWindow(HWND parentWindow) override {return E_NOTIMPL;}
 HRESULT STDMETHODCALLTYPE NotifyParentWindowPositionChanged() override {return S_OK;}
 HRESULT STDMETHODCALLTYPE Close() override {++closeCalls;closedInsideCallback=closedInsideCallback||callbackActive;visibleAtClose=visible;closed=true;auto action=std::move(onClose);if(action)action();return S_OK;}
 HRESULT STDMETHODCALLTYPE get_CoreWebView2(ICoreWebView2 **coreWebView2) override {return E_NOTIMPL;}
};
// A real WebMessageReceived args boundary; only source/body bytes are fixture input.
class RendererCloseMessage final : public Microsoft::WRL::RuntimeClass<Microsoft::WRL::RuntimeClassFlags<Microsoft::WRL::ClassicCom>,ICoreWebView2WebMessageReceivedEventArgs> {
 std::wstring source_,body_;
 static HRESULT copy(const std::wstring& v,LPWSTR*out){*out=static_cast<LPWSTR>(CoTaskMemAlloc((v.size()+1)*sizeof(wchar_t)));if(!*out)return E_OUTOFMEMORY;memcpy(*out,v.c_str(),(v.size()+1)*sizeof(wchar_t));return S_OK;}
public:
 RendererCloseMessage(std::string source,const Json&body):source_(wide(source)),body_(wide(body.dump())){}
 HRESULT STDMETHODCALLTYPE get_Source(LPWSTR*out)override{return copy(source_,out);}
 HRESULT STDMETHODCALLTYPE get_WebMessageAsJson(LPWSTR*out)override{return copy(body_,out);}
 HRESULT STDMETHODCALLTYPE TryGetWebMessageAsString(LPWSTR*out)override{*out=nullptr;return E_INVALIDARG;}
};
// Message replay runs on a private, never-displayed desktop. The real OS route
// and second-process receiver are separately exercised by monitor-routing.
static thread_local bool failNextAllocation=false;
void* operator new(std::size_t size){if(failNextAllocation){failNextAllocation=false;throw std::bad_alloc();}if(void* p=std::malloc(size?size:1))return p;throw std::bad_alloc();}
void operator delete(void* p) noexcept{std::free(p);}void operator delete(void* p,std::size_t) noexcept{std::free(p);}
template<class State> static Json inputWithdrawalState(const State& s){if constexpr(requires{s.inputWithdrawal;})return s.inputWithdrawal;else return nullptr;}
static WNDPROC originalPlacementProc=nullptr;static bool inflateNextPlacement=false;
static LRESULT CALLBACK placementProc(HWND h,UINT message,WPARAM w,LPARAM l){const auto result=CallWindowProcW(originalPlacementProc,h,message,w,l);if(message==WM_WINDOWPOSCHANGING&&inflateNextPlacement){auto* pos=reinterpret_cast<WINDOWPOS*>(l);if(!(pos->flags&SWP_NOSIZE)){pos->cx+=300;inflateNextPlacement=false;}}return result;}
static LRESULT CALLBACK lowerProc(HWND h,UINT m,WPARAM w,LPARAM l){return DefWindowProcW(h,m,w,l);}
static void need(bool value,const char* why){if(!value)throw std::runtime_error(why);}
static Json rectangle(const RECT& r){return {{"left",r.left},{"top",r.top},{"width",r.right-r.left},{"height",r.bottom-r.top}};}
int wmain(int argc,wchar_t** argv){
 if(argc!=3)return 2;const bool leaseOnly=std::wstring(argv[2])==L"--lease-timer",activationOnly=std::wstring(argv[2])==L"--input-activation",sharedPowerNoticeOnly=std::wstring(argv[2])==L"--shared-power-notice",sharedPowerOnly=sharedPowerNoticeOnly||std::wstring(argv[2])==L"--shared-power";
 if(!leaseOnly&&!activationOnly&&!sharedPowerOnly&&std::wstring(argv[2])!=L"--private-replay")return 2;
 Json cases=Json::array(),events=Json::array();bool ok=true;std::string error;
 const auto check=[&](const char* name,bool good,Json detail=Json::object()){ok&=good;cases.push_back({{"name",name},{"ok",good},{"detail",detail}});};
 const HDESK original=GetThreadDesktop(GetCurrentThreadId());HDESK desk=CreateDesktopW((L"YMCC-Bounded-Input-"+std::to_wstring(GetCurrentProcessId())).c_str(),nullptr,nullptr,0,GENERIC_ALL,nullptr);
 HWND lower=nullptr;bool com=false;
 try{
  need(desk&&SetThreadDesktop(desk),"Private input desktop unavailable");SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  winrt::init_apartment(winrt::apartment_type::single_threaded);com=true;
  {
   screeninput::Runtime runtime;Carrier owner;unsigned summons=0;bool radial=false;
   Config cfg;cfg.inputRuntime=&runtime;cfg.notify=[&](const std::string& name,const Json& value){events.push_back({{"name",name},{"value",value}});};
   cfg.radialHoldEnabled=[&]{return radial;};cfg.radialHoldDuration=[] {return 650u;};cfg.radialSummon=[&](int,int){++summons;};owner.initialize(nullptr,cfg);
   WNDCLASSW cls{};cls.hInstance=GetModuleHandleW(nullptr);cls.lpfnWndProc=lowerProc;cls.lpszClassName=L"YMCCBoundedLower";RegisterClassW(&cls);
   lower=CreateWindowExW(0,cls.lpszClassName,L"",WS_POPUP|WS_VISIBLE,0,0,800,600,nullptr,nullptr,cls.hInstance,nullptr);need(lower,"Lower HWND creation failed");
   auto create=[&](Carrier& carrier,int id,bool notice=false){
    auto s=std::make_shared<Carrier::State>();s->owner=&carrier;s->id=id;s->nonce="native-bounded-input-0001";s->global=true;s->notice=notice;s->monitor=MonitorFromWindow(lower,MONITOR_DEFAULTTOPRIMARY);
    cls.lpfnWndProc=Carrier::proc;cls.lpszClassName=L"YMCCBoundedDisplay";RegisterClassW(&cls);
    s->hwnd=CreateWindowExW(WS_EX_TOPMOST|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_LAYERED|WS_EX_NOREDIRECTIONBITMAP|WS_EX_TRANSPARENT,cls.lpszClassName,L"",WS_POPUP|WS_DISABLED,0,0,150,90,nullptr,nullptr,cls.hInstance,s.get());need(s->hwnd&&hudinput::ensure(s->hwnd),"Inert display unavailable");
    s->ready=s->armed=s->layout=true;s->width=150;s->height=90;s->seq=1;s->expires=wallNow()+60000;s->lastViewport=Carrier::readViewport(*s);s->crosshair=true;s->drag.position={.1,.1,true,false,1};
    auto controller=Microsoft::WRL::Make<NoticeControllerRecorder>();s->controller=controller;carrier.current=s;carrier.refresh(s);return std::pair{s,controller};
   };

   if(sharedPowerOnly){
    for(bool notice:{false,true}){
     if(sharedPowerNoticeOnly&&!notice)continue;
     Carrier gated;bool permitted=true;Config controlled=cfg;controlled.noticeOnly=notice;controlled.powerAllowed=[&]{return permitted;};gated.initialize(nullptr,controlled);
     auto [d,record]=create(gated,notice?982:981,notice);d->crosshair=!notice;gated.refresh(d);const HWND display=d->hwnd,input=d->inputWindow;const std::string prefix=notice?"notice: ":"monitor: ";
     const auto verify=[&](const char* name,bool good){if(!sharedPowerNoticeOnly||std::string(name)=="shared denial releases owned mouse touch and drag")check((prefix+name).c_str(),good);};
     verify("shared Ready admits the owned presentation",IsWindowVisible(display)&&record->visible);
     if(!notice){SendMessageW(input,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(30,25));need(d->mouseContact,"Owned monitor contact unavailable");}
     permitted=false;gated.sharedPowerChanged();
     verify("shared denial hides display and renderer immediately",!IsWindowVisible(display)&&!record->visible&&!d->armed);
     verify("shared denial releases owned mouse touch and drag",!d->mouseContact&&!d->touchContact&&!d->drag.contact()&&(!d->inputWindow||!IsWindowVisible(d->inputWindow))&&(!input||GetCapture()!=input));
     gated.refresh(d);verify("queued refresh cannot revive a held presentation",!IsWindowVisible(display)&&!record->visible);
     permitted=true;gated.sharedPowerChanged();verify("Ready alone cannot resurrect the old frame",!IsWindowVisible(display)&&!d->armed);
     d->armed=true;d->expires=wallNow()+1000;gated.refresh(d);verify("fresh current frame resumes the existing owner",IsWindowVisible(display)&&record->visible&&gated.current==d);
     gated.close(d->id,d->nonce);verify("shared lifecycle closes only its owned resources",!IsWindow(display)&&(!input||!IsWindow(input))&&IsWindow(lower)&&record->closeCalls==1);
    }
   }else if(activationOnly){
    for(bool focusOnly:{false,true}){
     Carrier activated;activated.initialize(nullptr,cfg);auto [d,record]=create(activated,focusOnly?912:911);
     d->crosshair=false;activated.refresh(d);const HWND display=d->hwnd,input=d->inputWindow;
     SetActiveWindow(lower);need(GetActiveWindow()==lower,"Owned baseline activation unavailable");
     SendMessageW(input,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(30,25));
     need(d->mouseContact&&d->drag.contact(),"Owned contact setup unavailable");
     if(focusOnly)SetFocus(input);else SetActiveWindow(input);
     const std::string kind=focusOnly?"focus":"activation";
     check((kind+": unexpected input ownership withdraws panel contact").c_str(),!IsWindowVisible(input)&&!IsWindowEnabled(input)&&!d->mouseContact&&!d->touchContact&&!d->drag.contact()&&GetCapture()!=input);
     check((kind+": input does not retain active window or keyboard focus").c_str(),GetActiveWindow()!=input&&GetFocus()!=input);
     // Restore only our private lower owner, then exercise the normal refresh.
     activated.stopInteraction(d);SetActiveWindow(lower);activated.refresh(d);RECT actual{};const HWND restored=d->inputWindow;GetWindowRect(restored,&actual);
     check((kind+": normal refresh restores bounded nonactivating input").c_str(),IsWindowVisible(restored)&&IsWindowEnabled(restored)&&EqualRect(&actual,&d->panel)&&GetActiveWindow()!=restored&&GetFocus()!=restored&&hudinput::inert(display));
     activated.close(d->id,d->nonce);
     check((kind+": cleanup destroys only the owned monitor windows").c_str(),!IsWindow(display)&&!IsWindow(input)&&!IsWindow(restored)&&IsWindow(lower)&&record->closeCalls==1&&!record->visibleAtClose);
    }
   }else if(leaseOnly){
    const auto countEvent=[&](const char* event,int id){unsigned count=0;for(const auto& e:events)if(e.value("name",std::string{})==event&&e["value"].value("id",0)==id)++count;return count;};
    const auto dequeueTimer=[&](HWND window,MSG& message,UINT remove,unsigned limit){
     const auto started=GetTickCount64();do{
      if(PeekMessageW(&message,window,WM_TIMER,WM_TIMER,remove)){need(message.wParam==Carrier::leaseTimer,"Unexpected owned timer");return true;}
      if(GetTickCount64()-started>=limit)return false;Sleep(1);
     }while(true);
    };
    for(bool notice:{false,true}){
     const std::string kind=notice?"notice":"monitor";
     Carrier leased;Config leaseConfig=cfg;leaseConfig.noticeOnly=notice;leased.initialize(nullptr,leaseConfig);
     auto [d,record]=create(leased,notice?902:901,notice);const HWND display=d->hwnd;observedLeaseTimerWindow=display;
     const auto verify=[&](const std::string& label,bool passed,Json detail=Json::object()){check((kind+": "+label).c_str(),passed,detail);};
     unsigned long long sequence=d->seq;
     const auto admit=[&](unsigned duration){const auto expires=wallNow()+duration;Json payload={{"hudId",d->id},{"nonce",d->nonce},{"seq",++sequence},{"expiresAt",expires}};
      if(notice){payload["type"]="monitor-notice";payload["protocol"]=1;payload["feedback"]={{"expiresAtUnixMs",expires}};}
      else{payload["show"]=true;payload["data"]={{"source","ymcc-uniform"}};}
      const bool accepted=notice?leased.noticeFrame(d->id,d->nonce,payload):leased.frame(d->id,d->nonce,payload);
      if(accepted){d->layout=true;leased.refresh(d);}return accepted;
     };
     try{
      need(admit(50),"Old owned lease was not admitted");MSG old{};
      need(dequeueTimer(display,old,PM_NOREMOVE,2000),"Windows did not generate the old lease WM_TIMER");
      verify("Windows generated prior lease message without removing it",old.hwnd==display&&old.message==WM_TIMER&&old.wParam==Carrier::leaseTimer,{{"messageTime",old.time},{"oldExpires",d->expires}});
      const auto priorExpired=countEvent("desktopHud.expired",d->id),priorHide=countEvent("monitorNotice.hide",d->id);
      need(admit(1000),"Current renewal was not admitted");const auto currentSequence=d->seq,currentExpires=d->expires;
      verify("renewal admitted on the same live owner",d->armed&&d->hwnd==display&&IsWindow(display)&&wallNow()<currentExpires);
      MSG pending{};need(dequeueTimer(display,pending,PM_REMOVE,100),"Previously generated timer vanished");
      need(pending.time==old.time,"The dispatched timer was not the prior queued message");
      need(wallNow()<currentExpires,"Current renewal expired before the old message could be dispatched");
      const auto timerCallsBefore=observedLeaseTimerCalls;DispatchMessageW(&pending);
      verify("prior message rearms only the remaining current deadline",observedLeaseTimerCalls==timerCallsBefore+1&&observedLeaseTimerDuration>0&&observedLeaseTimerDuration<=1000);
      verify("queued prior timer preserves the renewed current lease",d->armed&&d->seq==currentSequence&&d->expires==currentExpires&&countEvent("desktopHud.expired",d->id)==priorExpired&&countEvent("monitorNotice.hide",d->id)==priorHide&&IsWindowVisible(display),{{"priorMessageTime",pending.time},{"currentSeq",currentSequence},{"currentExpires",currentExpires},{"armedAfterDispatch",d->armed},{"reason",d->reason}});
      MSG actualExpiry{};const bool replacementExists=dequeueTimer(display,actualExpiry,PM_REMOVE,2000);
      verify("current replacement timer survives the queued prior message",replacementExists);
      if(!replacementExists){need(admit(50),"Recovery setup rejected after missing replacement timer");need(dequeueTimer(display,actualExpiry,PM_REMOVE,2000),"Recovery expiry timer not generated");}
      const auto expiredBefore=countEvent("desktopHud.expired",d->id);
      // Windows timer granularity may deliver before the wall-clock deadline.
      // Consume those real messages and require the same valid lease to survive.
      unsigned earlyMessages=0;bool earlyRetained=true;const auto waitStarted=GetTickCount64();
      while(wallNow()<d->expires){
       DispatchMessageW(&actualExpiry);earlyRetained=earlyRetained&&d->armed;
       ++earlyMessages;need(GetTickCount64()-waitStarted<2000&&earlyMessages<100,"Replacement timer did not reach its current deadline");
       need(dequeueTimer(display,actualExpiry,PM_REMOVE,2000),"Early timer lost the current lease deadline");
      }
      DispatchMessageW(&actualExpiry);
      verify("actual current expiration hides once and revokes admission",earlyRetained&&!d->armed&&!IsWindowVisible(display)&&!record->visible&&countEvent("desktopHud.expired",d->id)==expiredBefore+1,{{"earlyMessages",earlyMessages}});
      MSG after{};verify("actual expiration cancels the owned lease timer",!PeekMessageW(&after,display,WM_TIMER,WM_TIMER,PM_REMOVE));
      verify("fresh frame resumes after genuine expiration",admit(5000)&&d->armed&&IsWindowVisible(display)&&d->seq>currentSequence);
     }catch(...){leased.close(d->id,d->nonce,"lease-timer-fixture-error");throw;}
     observedLeaseTimerWindow=nullptr;const HWND input=d->inputWindow;leased.close(d->id,d->nonce,"lease-timer-fixture-complete");
     verify("close destroys owned windows and renderer once",!leased.current&&!IsWindow(display)&&!IsWindow(input)&&record->closeCalls==1&&!record->visibleAtClose);
    }
    for(bool retire:{false,true}){
     Carrier fallback;fallback.initialize(nullptr,cfg);auto [d,record]=create(fallback,retire?904:903);const HWND display=d->hwnd,input=d->inputWindow;
     const auto failures=fallback.recovery.failures();
     if(retire){d->url="https://app.localhost/hud-output.html?fixture=lease-retire";auto args=Microsoft::WRL::Make<RendererCloseMessage>(d->url,Json{{"id",1},{"cmd","desktopHud.close"},{"args",{{"hudId",d->id},{"nonce",d->nonce}}}});fallback.receive(d,args.Get());}
     else fallback.fail(d,"lease-failure-control");
     MSG update{};while(PeekMessageW(&update,display,Carrier::updateMessage,Carrier::updateMessage,PM_REMOVE)){}
     need(d->expires>wallNow(),"Fallback future lease setup invalid");SendMessageW(display,WM_TIMER,Carrier::leaseTimer,0);
     check(retire?"retiring owner still closes despite future data lease":"failed renderer still closes despite future data lease",!fallback.current&&!IsWindow(display)&&!IsWindow(input)&&record->closeCalls==1&&fallback.recovery.failures()==failures+(retire?0:1));
    }
    {
     Carrier pending;Config noticeConfig=cfg;noticeConfig.noticeOnly=true;pending.initialize(nullptr,noticeConfig);auto [d,record]=create(pending,905,true);const HWND display=d->hwnd;d->ready=false;
     SendMessageW(display,WM_TIMER,Carrier::leaseTimer,0);
     check("unready notice retains renderer-ready timeout closure",!pending.current&&!IsWindow(display)&&record->closeCalls==1);
    }
    {
     Carrier unavailable;unavailable.initialize(nullptr,cfg);auto [d,record]=create(unavailable,906);const HWND display=d->hwnd,input=d->inputWindow;const auto failures=unavailable.recovery.failures();
     d->expires=wallNow()+5000;rejectedLeaseTimerWindow=display;SendMessageW(display,WM_TIMER,Carrier::leaseTimer,0);rejectedLeaseTimerWindow=nullptr;
     check("replacement timer allocation failure hides and retires only its owner",!unavailable.current&&!IsWindow(display)&&!IsWindow(input)&&record->closeCalls==1&&!record->visibleAtClose&&unavailable.recovery.failures()==failures+1);
     Json late={{"hudId",d->id},{"nonce",d->nonce},{"seq",d->seq+1},{"expiresAt",wallNow()+5000},{"show",true},{"data",{{"source","ymcc-uniform"}}}};
     check("late frame cannot revive the owner after timer allocation failure",!unavailable.frame(d->id,d->nonce,late));
    }
    for(bool notice:{false,true}){
     Carrier unavailable;Config local=cfg;local.noticeOnly=notice;unavailable.initialize(nullptr,local);
     auto [d,record]=create(unavailable,notice?908:907,notice);const HWND display=d->hwnd,input=d->inputWindow;
     const auto failures=unavailable.recovery.failures();const auto expires=wallNow()+5000;
     Json payload={{"hudId",d->id},{"nonce",d->nonce},{"seq",d->seq+1},{"expiresAt",expires}};
     if(notice){payload["type"]="monitor-notice";payload["protocol"]=1;payload["feedback"]={{"expiresAtUnixMs",expires}};}
     else{payload["show"]=true;payload["data"]={{"source","ymcc-uniform"}};}
     rejectedLeaseTimerWindow=display;
     const bool admitted=notice?unavailable.noticeFrame(d->id,d->nonce,payload):unavailable.frame(d->id,d->nonce,payload);
     rejectedLeaseTimerWindow=nullptr;
     const std::string kind=notice?"notice":"monitor";
     check((kind+": lease admission rejects timer allocation failure").c_str(),!admitted&&!d->armed);
     check((kind+": lease admission failure destroys display input and controller").c_str(),!unavailable.current&&!IsWindow(display)&&!IsWindow(input)&&record->closeCalls==1&&!record->visibleAtClose&&unavailable.recovery.failures()==failures+1);
     unavailable.close(d->id,d->nonce,"admission-failure-fixture-cleanup");
    }
   }else{
   {
    HWND anchor=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,L"YMCCBoundedLower",L"",WS_POPUP,0,0,300,600,nullptr,nullptr,cls.hInstance,nullptr);
    need(anchor!=nullptr,"Private summon anchor unavailable");
    Config placementConfig=cfg;placementConfig.anchor=anchor;Carrier positioned;positioned.initialize(nullptr,placementConfig);
    auto [d,drecord]=create(positioned,92);d->crosshair=false;d->drag.position.placed=false;
    RECT work{};need(Carrier::clientArea(*d,work),"Private placement viewport unavailable");
    const int width=(work.right-work.left)/3;RECT reserved{work.left,work.top,work.left+width,work.bottom};
    SetWindowPos(anchor,nullptr,reserved.left,reserved.top,width,reserved.bottom-reserved.top,SWP_NOZORDER|SWP_NOACTIVATE);positioned.refresh(d);
    const auto avoids=[&]{RECT overlap{};return !IntersectRect(&overlap,&d->panel,&reserved);};
    check("first placement avoids hidden left-side YMCC summon window",!IsWindowVisible(anchor)&&avoids()&&IsWindowVisible(d->hwnd));
    const RECT first=d->panel;ShowWindow(anchor,SW_SHOWNOACTIVATE);positioned.refresh(d);
    check("summoning YMCC does not move the reserved default monitor",EqualRect(&first,&d->panel)&&avoids());
    RECT input{};GetWindowRect(d->inputWindow,&input);check("default avoidance moves native input with the displayed panel",EqualRect(&input,&d->panel));
    reserved={work.right-width,work.top,work.right,work.bottom};SetWindowPos(anchor,nullptr,reserved.left,reserved.top,width,reserved.bottom-reserved.top,SWP_NOZORDER|SWP_NOACTIVATE);
    d->position=2;positioned.refresh(d);check("first placement also avoids right-side YMCC summon window",avoids());
    ShowWindow(anchor,SW_MINIMIZE);positioned.refresh(d);
    check("minimized YMCC reserves its restore bounds for initial monitor placement",IsIconic(anchor)&&avoids());
    ShowWindow(anchor,SW_SHOWNOACTIVATE);positioned.refresh(d);
    d->crosshair=true;positioned.refresh(d);const auto hint=positioned.renderPlacement(*d);
    check("crosshair canvas receives the same automatic panel coordinates as native input",hint.contains("dragX")&&hint.contains("dragY")&&
      work.left+(int)std::lround(hint["dragX"].get<double>()*(work.right-work.left))==d->panel.left&&
      work.top+(int)std::lround(hint["dragY"].get<double>()*(work.bottom-work.top))==d->panel.top);
    d->position=1;positioned.refresh(d);RECT full{},workForCrosshair{};need(Carrier::screenRects(*d,full,workForCrosshair),"Crosshair screen unavailable");
    const POINT center{full.left+(full.right-full.left)/2,full.top+(full.bottom-full.top)/2};
    HRGN region=CreateRectRgn(0,0,0,0);need(region!=nullptr,"Crosshair region probe unavailable");
    const int regionType=GetWindowRgn(d->hwnd,region);
    bool boundedRegion=regionType!=ERROR&&PtInRegion(region,center.x-full.left,center.y-full.top);
    RECT glyph{(full.right-full.left-32)/2,(full.bottom-full.top-32)/2,(full.right-full.left-32)/2+32,(full.bottom-full.top-32)/2+32};
    for(int row=0;row<9;++row)for(int col=0;col<9;++col){POINT local{(full.right-full.left)*col/9,(full.bottom-full.top)*row/9},screenPoint{full.left+local.x,full.top+local.y};
      if(!PtInRect(&d->panel,screenPoint)&&!PtInRect(&glyph,local)&&PtInRegion(region,local.x,local.y))boundedRegion=false;}
    check("crosshair visual window has no full-screen native hit region",boundedRegion);DeleteObject(region);
    check("crosshair remains disabled layered transparent and non-activating",hudinput::inert(d->hwnd)&&SendMessageW(d->hwnd,WM_NCHITTEST,0,MAKELPARAM(center.x,center.y))==HTTRANSPARENT&&SendMessageW(d->hwnd,WM_MOUSEACTIVATE,0,0)==MA_NOACTIVATE&&SendMessageW(d->hwnd,WM_POINTERACTIVATE,0,0)==PA_NOACTIVATE);
    TOUCH_HIT_TESTING_INPUT crosshairTouch{};crosshairTouch.pointerId=102;crosshairTouch.point=center;crosshairTouch.boundingBox={center.x-12,center.y-12,center.x+12,center.y+12};crosshairTouch.nonOccludedBoundingBox=crosshairTouch.boundingBox;
    check("crosshair center explicitly rejects touch targeting",SendMessageW(d->hwnd,WM_TOUCHHITTESTING,0,reinterpret_cast<LPARAM>(&crosshairTouch))==hudinput::rejectTouchHitTest(reinterpret_cast<LPARAM>(&crosshairTouch)));
    HWND underneath=CreateWindowExW(WS_EX_NOACTIVATE,L"YMCCBoundedLower",L"",WS_POPUP|WS_VISIBLE,center.x-40,center.y-40,80,80,nullptr,nullptr,cls.hInstance,nullptr);
    need(underneath!=nullptr,"Crosshair underlying target unavailable");SetWindowPos(underneath,HWND_NOTOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE);
    check("Windows mouse hit selection passes through the crosshair to the underlying window",WindowFromPoint(center)==underneath);
    DestroyWindow(underneath);
    const auto regionUploads=d->input.uploads;const RECT stable=d->panel;for(int i=0;i<20;++i)positioned.refresh(d);
    check("steady crosshair frames keep panel geometry and input bitmap stable",EqualRect(&stable,&d->panel)&&regionUploads==d->input.uploads);
    check("automatic avoidance does not become a saved manual position",!d->drag.position.placed&&!positioned.placement(*d).contains("dragX"));
    bool automaticallySaved=false;for(const auto& e:events)if(e.value("name",std::string{})=="desktopHud.placement"&&e["value"].value("id",0)==d->id)automaticallySaved=true;
    check("automatic placement never sends a settings persistence event",!automaticallySaved);
    d->drag.position={static_cast<double>(work.right-width-work.left)/(work.right-work.left),.1,true,false,7};positioned.refresh(d);
    check("saved manual monitor position overrides automatic avoidance",!avoids()&&d->drag.position.revision==7);
    positioned.close(d->id,d->nonce);check("placement test closes owned monitor windows",!IsWindow(d->hwnd)&&!d->inputWindow);DestroyWindow(anchor);
   }
   auto [s,record]=create(owner,7);need(s->inputWindow&&s->input.active(),"Bounded native input unavailable");
   // No contact or sensor update is needed to expose a native renderer child.
   // This child deliberately starts without any input-protection flags.
   const auto childInert=[](HWND h){return h&&!IsWindowEnabled(h)&&
     (GetWindowLongPtrW(h,GWL_EXSTYLE)&(WS_EX_TRANSPARENT|WS_EX_NOACTIVATE))==(WS_EX_TRANSPARENT|WS_EX_NOACTIVATE);};
   const auto childState=[&](HWND h){return Json{{"enabled",IsWindowEnabled(h)!=FALSE},{"style",(UINT64)GetWindowLongPtrW(h,GWL_STYLE)},
     {"exStyle",(UINT64)GetWindowLongPtrW(h,GWL_EXSTYLE)},{"displayReason",s->reason},{"displayArmed",s->armed},{"inputActive",s->input.active()}};};
   HWND rendererChild=CreateWindowExW(0,L"YMCCBoundedLower",L"",WS_CHILD|WS_VISIBLE,0,0,400,300,s->hwnd,nullptr,cls.hInstance,nullptr);
   need(rendererChild!=nullptr,"Renderer child unavailable");
   check("resident display child is input inert before the next frame",childInert(rendererChild),childState(rendererChild));
   EnableWindow(rendererChild,TRUE);SetWindowLongPtrW(rendererChild,GWL_EXSTYLE,0);
   check("renderer child cannot regain input between frames",childInert(rendererChild),childState(rendererChild));
   HWND rendererGrandchild=CreateWindowExW(0,L"YMCCBoundedLower",L"",WS_CHILD|WS_VISIBLE,0,0,800,600,rendererChild,nullptr,cls.hInstance,nullptr);
   need(rendererGrandchild!=nullptr,"Nested renderer child unavailable");
   check("late nested renderer child inherits display input isolation",childInert(rendererGrandchild),childState(rendererGrandchild));
   owner.refresh(s);
   check("renderer tree isolation leaves the separate drag input enabled",childInert(rendererChild)&&childInert(rendererGrandchild)&&s->input.active(),childState(rendererChild));
   check("renderer child rejects mouse and touch activation",SendMessageW(rendererChild,WM_NCHITTEST,0,0)==HTTRANSPARENT&&
     SendMessageW(rendererChild,WM_MOUSEACTIVATE,0,0)==MA_NOACTIVATE&&SendMessageW(rendererChild,WM_POINTERACTIVATE,0,0)==PA_NOACTIVATE);
   DestroyWindow(rendererGrandchild);DestroyWindow(rendererChild);
   auto reset=[&]{owner.stopInteraction(s);s->drag.position.locked=false;s->drag.position.placed=true;s->drag.position.x=.1;s->drag.position.y=.1;++s->drag.position.revision;s->expires=wallNow()+60000;s->armed=s->layout=true;s->visibility=hudvisibility::Mode::Always;owner.refresh(s);};
   auto mouse=[&](UINT m,WPARAM buttons,int x,int y){SendMessageW(s->inputWindow,m,buttons,MAKELPARAM(x,y));};
   auto pointer=[&](UINT msg,UINT32 id,POINTER_INPUT_TYPE type,int dx,int dy,POINTER_FLAGS flags,POINTER_BUTTON_CHANGE_TYPE change=POINTER_CHANGE_NONE,DWORD age=0){
    pointerMetadata={};pointerMetadata.pointerId=id;pointerMetadata.pointerType=type;pointerMetadata.ptPixelLocation={s->panel.left+dx,s->panel.top+dy};pointerMetadata.pointerFlags=flags;pointerMetadata.ButtonChangeType=change;pointerMetadata.dwTime=GetTickCount()-age;pointerMetadataEnabled=true;
    SendMessageW(s->inputWindow,msg,id,MAKELPARAM(pointerMetadata.ptPixelLocation.x,pointerMetadata.ptPixelLocation.y));pointerMetadataEnabled=false;
   };
   auto templateCount=[&]{unsigned n=0;for(const auto& e:events)if(e.value("name",std::string{})=="desktopHud.template")++n;return n;};
   RECT input{},display{};GetWindowRect(s->inputWindow,&input);GetWindowRect(s->hwnd,&display);
   check("full-screen renderer leaves only a panel-sized input HWND",input.right-input.left==150&&input.bottom-input.top==90&&display.right-display.left>150,{{"input",rectangle(input)},{"display",rectangle(display)}});
   int children=0;EnumChildWindows(s->inputWindow,[](HWND,LPARAM p)->BOOL{++*reinterpret_cast<int*>(p);return TRUE;},reinterpret_cast<LPARAM>(&children));
   check("monitor creates no Composition input child",children==0);
   check("monitor does not initialize an independent input runtime",!runtime.compositor);
   check("full-screen monitor renderer is disabled and mouse transparent",hudinput::inert(s->hwnd));
   // A contact ellipse may overlap the HUD while its actual touch point is
   // outside. Rejection must happen during Windows target selection, before
   // discarding an already-targeted WM_POINTERDOWN could swallow the click.
   for(auto point:std::array<POINT,4>{POINT{s->panel.left-1,s->panel.top+25},POINT{s->panel.right,s->panel.top+25},POINT{s->panel.left+30,s->panel.bottom},POINT{s->panel.right+100,s->panel.bottom+100}}){
     TOUCH_HIT_TESTING_INPUT input{};input.pointerId=81;input.point=point;input.boundingBox={point.x-24,point.y-24,point.x+24,point.y+24};input.nonOccludedBoundingBox=input.boundingBox;
     const auto request=reinterpret_cast<LPARAM>(&input);const auto actual=SendMessageW(s->inputWindow,WM_TOUCHHITTESTING,0,request);
     check("touch point outside panel is rejected before pointer targeting",actual==hudinput::rejectTouchHitTest(request),{{"x",point.x},{"y",point.y}});
   }
   for(auto point:std::array<POINT,2>{POINT{s->panel.left,s->panel.top},POINT{s->panel.right-1,s->panel.bottom-1}}){
     TOUCH_HIT_TESTING_INPUT input{};input.pointerId=82;input.point=point;input.boundingBox={point.x-24,point.y-24,point.x+24,point.y+24};input.nonOccludedBoundingBox=input.boundingBox;
     const auto request=reinterpret_cast<LPARAM>(&input);check("touch point inside panel remains eligible",SendMessageW(s->inputWindow,WM_TOUCHHITTESTING,0,request)!=hudinput::rejectTouchHitTest(request));
   }
   const auto initial=s->panel;mouse(WM_LBUTTONDOWN,MK_LBUTTON,30,25);
   check("monitor mouse DOWN never captures the desktop",s->drag.contact()&&GetCapture()!=s->inputWindow);
   mouse(WM_MOUSEMOVE,MK_LBUTTON,54,37);mouse(WM_LBUTTONUP,0,30,25);
   check("native mouse dragging follows the pointer without capture",std::abs(s->panel.left-initial.left-24)<=1&&std::abs(s->panel.top-initial.top-12)<=1&&!s->drag.contact()&&GetCapture()!=s->inputWindow);
   GetWindowRect(s->inputWindow,&input);check("input stays with the actual moved panel",EqualRect(&input,&s->panel));
   // A single MOVE can pass even if a reentrant native region notification
   // cancels the contact. Verify one held press across repeated native moves.
   const auto placementCount=[&]{unsigned count=0;for(const auto& e:events)if(e.value("name",std::string{})=="desktopHud.placement"&&e["value"].value("id",0)==s->id)++count;return count;};
   for(bool crosshair:{false,true})for(auto type:{PT_MOUSE,PT_TOUCH,PT_PEN}){
    reset();s->crosshair=crosshair;owner.refresh(s);const RECT start=s->panel;const auto commits=placementCount(),switchesBefore=templateCount();
    const auto sendContact=[&](UINT mouseMessage,UINT pointerMessage,int x,int y,POINTER_FLAGS flags,POINTER_BUTTON_CHANGE_TYPE change=POINTER_CHANGE_NONE){
      if(type==PT_MOUSE)mouse(mouseMessage,mouseMessage==WM_LBUTTONUP?0:MK_LBUTTON,x,y);else pointer(pointerMessage,105,type,x,y,flags,change);
    };
    sendContact(WM_LBUTTONDOWN,WM_POINTERDOWN,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON,POINTER_CHANGE_FIRSTBUTTON_DOWN);
    bool held=s->drag.contact(),aligned=true,continuous=true;Json steps=Json::array();
    for(int step=1;step<=8;++step){
      sendContact(WM_MOUSEMOVE,WM_POINTERUPDATE,48,34,POINTER_FLAG_UPDATE|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON);
      RECT inputRect{},displayRect{};GetWindowRect(s->inputWindow,&inputRect);GetWindowRect(s->hwnd,&displayRect);
      const bool ownerActive=s->drag.contact()&&s->drag.dragging()&&(type==PT_MOUSE?s->mouseContact:s->touchContact);
      held=held&&ownerActive;aligned=aligned&&EqualRect(&inputRect,&s->panel)&&Carrier::displayPlacementMatches(*s);
      continuous=continuous&&std::abs(s->panel.left-start.left-step*18)<=1&&std::abs(s->panel.top-start.top-step*9)<=1;
      steps.push_back({{"step",step},{"contact",ownerActive},{"panel",rectangle(s->panel)},{"commits",placementCount()-commits}});
    }
    const Json detail={{"crosshair",crosshair},{"pointerType",type},{"steps",steps}};
    check("one held drag remains active across eight native moves",held,detail);
    check("continuous held drag reaches every requested position",continuous,detail);
    check("held drag keeps displayed and bounded input rectangles aligned",aligned,detail);
    check("held drag never saves or switches templates before release",placementCount()==commits&&templateCount()==switchesBefore,detail);
    sendContact(WM_LBUTTONUP,WM_POINTERUP,30,25,POINTER_FLAG_UP,POINTER_CHANGE_FIRSTBUTTON_UP);
    check("continuous drag release clears contact and commits once",!s->drag.contact()&&!s->mouseContact&&!s->touchContact&&placementCount()==commits+1&&GetCapture()!=s->inputWindow,detail);
   }
   reset();s->crosshair=true;owner.refresh(s);
   reset();const auto switches=templateCount();for(int i=0;i<2;++i){mouse(WM_LBUTTONDOWN,MK_LBUTTON,30,25);mouse(WM_LBUTTONUP,0,30,25);}
   check("mouse double click switches A/B exactly once without locking",templateCount()==switches+1&&!s->drag.position.locked&&!s->drag.contact());
   reset();mouse(WM_LBUTTONDOWN,MK_LBUTTON,30,25);check("missing remote UP cannot leave desktop capture",s->drag.contact()&&GetCapture()!=s->inputWindow);
   mouse(WM_MOUSEMOVE,0,30,25);check("missing button state retires an interrupted press",!s->drag.contact()&&!s->mouseContact);
   reset();mouse(WM_LBUTTONDOWN,MK_LBUTTON,-10,25);check("out-of-panel remote DOWN cannot admit a contact",!s->drag.contact()&&GetCapture()!=s->inputWindow);
   reset();mouse(WM_LBUTTONDOWN,MK_LBUTTON,30,25);SetCapture(lower);SendMessageW(s->inputWindow,WM_CAPTURECHANGED,0,(LPARAM)lower);
   check("cancellation preserves another window's mouse capture",!s->drag.contact()&&GetCapture()==lower);ReleaseCapture();
   for(auto type:{PT_TOUCH,PT_PEN}){
    reset();const auto before=s->panel;pointer(WM_POINTERDOWN,21,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON,POINTER_CHANGE_FIRSTBUTTON_DOWN);
    check("native pointer DOWN enters the actual consumer without mouse capture",s->drag.contact()&&GetCapture()!=s->inputWindow,{{"type",type}});
    pointer(WM_POINTERUPDATE,21,type,54,37,POINTER_FLAG_UPDATE|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON);
    pointer(WM_POINTERUP,21,type,30,25,POINTER_FLAG_UP,POINTER_CHANGE_FIRSTBUTTON_UP);
    check("native pointer drag moves once and releases",std::abs(s->panel.left-before.left-24)<=1&&std::abs(s->panel.top-before.top-12)<=1&&!s->drag.contact(),{{"type",type}});
    reset();const auto count=templateCount();for(int i=0;i<2;++i){pointer(WM_POINTERDOWN,22,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON,POINTER_CHANGE_FIRSTBUTTON_DOWN);pointer(WM_POINTERUP,22,type,30,25,POINTER_FLAG_UP,POINTER_CHANGE_FIRSTBUTTON_UP);}
    check("native pointer double tap switches once and never locks",templateCount()==count+1&&!s->drag.position.locked,{{"type",type}});
    reset();pointer(WM_POINTERDOWN,23,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON,POINTER_CHANGE_FIRSTBUTTON_DOWN);
    SendMessageW(s->inputWindow,WM_POINTERCAPTURECHANGED,24,0);check("unrelated pointer cannot cancel the admitted contact",s->drag.contact(),{{"type",type}});
    SendMessageW(s->inputWindow,WM_POINTERCAPTURECHANGED,23,0);check("matching pointer capture loss cancels without a tap",!s->drag.contact(),{{"type",type}});
    reset();pointer(WM_POINTERDOWN,24,type,-10,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON,POINTER_CHANGE_FIRSTBUTTON_DOWN);check("native pointer outside the panel cannot start dragging",!s->drag.contact(),{{"type",type}});
    reset();pointer(WM_POINTERDOWN,25,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON,POINTER_CHANGE_FIRSTBUTTON_DOWN);
    pointer(WM_POINTERUPDATE,25,type,30,25,POINTER_FLAG_CANCELED|POINTER_FLAG_UPDATE);check("cancelled pointer cannot retain a gesture",!s->drag.contact(),{{"type",type}});
   }
   // Terminal input ownership must not depend on a coordinate conversion.
   // A native shell/fullscreen/DPI transition can retire that transform first.
   for(auto type:{PT_TOUCH,PT_PEN}){
    reset();const auto beforeTemplates=templateCount();const unsigned beforeWheel=summons;
    pointer(WM_POINTERDOWN,91,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT);
    failedScreenConversion=s->inputWindow;SendMessageW(s->inputWindow,WM_POINTERCAPTURECHANGED,91,0);failedScreenConversion=nullptr;
    check("capture loss clears its contact even when ClientToScreen is unavailable",!s->touchContact&&!s->drag.contact()&&!s->radialContact&&!IsWindowVisible(s->inputWindow),{{"type",type}});
    reset();pointer(WM_POINTERDOWN,92,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT);
    failedScreenConversion=s->inputWindow;pointer(WM_POINTERUPDATE,92,type,30,25,POINTER_FLAG_UPDATE|POINTER_FLAG_CANCELED);failedScreenConversion=nullptr;
    check("cancelled touch does not need coordinates to withdraw its input owner",!s->touchContact&&!s->drag.contact()&&!s->radialContact&&!IsWindowVisible(s->inputWindow),{{"type",type}});
    reset();pointer(WM_POINTERDOWN,93,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT);
    pointer(WM_POINTERUPDATE,93,type,30,25,POINTER_FLAG_UPDATE|POINTER_FLAG_INRANGE);
    check("hover without contact retires a lost UP instead of continuing a drag",!s->touchContact&&!s->drag.contact()&&!s->radialContact&&!IsWindowVisible(s->inputWindow),{{"type",type}});
    reset();pointer(WM_POINTERDOWN,94,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT);
    pointer(WM_POINTERDOWN,94,type,50,30,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT);
    check("reused pointer DOWN after a lost UP starts a fresh contact",s->touchContact&&s->drag.contact()&&s->touchPointerId==94&&IsWindowVisible(s->inputWindow),{{"type",type}});
    pointer(WM_POINTERUPDATE,94,type,74,42,POINTER_FLAG_UPDATE|POINTER_FLAG_INCONTACT);
    pointer(WM_POINTERUP,94,type,74,42,POINTER_FLAG_UP);
    check("reused pointer drag uses the new origin and releases normally",!s->drag.contact()&&!s->touchContact&&std::abs(s->panel.left-(s->placementArea.left+(LONG)std::lround(.1*(s->placementArea.right-s->placementArea.left)))-24)<=2,{{"type",type}});
    check("terminal reconciliation cannot switch templates or summon a wheel",templateCount()==beforeTemplates&&summons==beforeWheel,{{"type",type}});
   }
   for(auto type:{PT_TOUCH,PT_PEN})for(auto failedMessage:{WM_POINTERUP,WM_POINTERUPDATE}){
    reset();const auto count=templateCount();const unsigned beforeSummons=summons;
    pointer(WM_POINTERDOWN,61,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON);
    pointer(WM_POINTERUPDATE,61,type,54,37,POINTER_FLAG_UPDATE|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON);
    failedPointerMetadataId=62;SendMessageW(s->inputWindow,failedMessage,62,0);failedPointerMetadataId=0;
    check("failed metadata for another pointer leaves the admitted owner intact",s->touchContact&&s->drag.contact(),{{"type",type},{"message",failedMessage}});
    failedPointerMetadataId=61;SendMessageW(s->inputWindow,failedMessage,61,0);failedPointerMetadataId=0;
    check("missing metadata for the active pointer cancels drag and returns contact ownership",!s->touchContact&&!s->drag.contact()&&!s->drag.dragging()&&!s->radialContact&&GetCapture()!=s->inputWindow,{{"type",type},{"message",failedMessage}});
    check("metadata cancellation cannot switch templates or summon the radial",templateCount()==count&&summons==beforeSummons,{{"type",type},{"message",failedMessage}});
    owner.refresh(s); // Reuse the ordinary refresh; cancellation adds no recovery timer.
    pointer(WM_POINTERDOWN,63,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT|POINTER_FLAG_FIRSTBUTTON);
    check("a new pointer is admitted after metadata cancellation",s->touchContact&&s->drag.contact()&&s->touchPointerId==63,{{"type",type},{"message",failedMessage}});
    pointer(WM_POINTERUP,63,type,30,25,POINTER_FLAG_UP);
   }
   reset();pointer(WM_POINTERDOWN,71,PT_TOUCH,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT);
   failedClientConversion=s->inputWindow;pointer(WM_POINTERUP,71,PT_TOUCH,30,25,POINTER_FLAG_UP);failedClientConversion=nullptr;
   check("failed pointer coordinate conversion cancels the known owner",!s->drag.contact()&&!s->touchContact&&!IsWindowVisible(s->inputWindow));
   radial=true;reset();const unsigned beforeFailedHold=summons;
   pointer(WM_POINTERDOWN,72,PT_TOUCH,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT,POINTER_CHANGE_NONE,700);SendMessageW(s->hwnd,WM_TIMER,Carrier::holdTimer,0);
   need(s->radialContact&&s->radialArmed,"Fixture must arm its own known long press before metadata loss");
   failedPointerMetadataId=72;SendMessageW(s->inputWindow,WM_POINTERUP,72,0);failedPointerMetadataId=0;
   check("metadata loss retires an armed radial contact and hides its input",!s->drag.contact()&&!s->touchContact&&!s->radialContact&&!s->radialArmed&&!IsWindowVisible(s->inputWindow));
   SendMessageW(s->hwnd,WM_TIMER,Carrier::holdTimer,0);pointer(WM_POINTERUP,72,PT_TOUCH,30,25,POINTER_FLAG_UP);
   check("late timer and UP after metadata loss cannot summon or revive input",summons==beforeFailedHold&&!s->drag.contact()&&!s->radialContact&&!IsWindowVisible(s->inputWindow));
   radial=false;
   for(auto type:{PT_TOUCH,PT_PEN})for(auto failedPhase:{WM_POINTERDOWN,WM_POINTERUPDATE,WM_POINTERUP}){
    reset();if(failedPhase!=WM_POINTERDOWN)pointer(WM_POINTERDOWN,95,type,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT);
    failedScreenConversion=s->inputWindow;
    pointer(failedPhase,95,type,30,25,failedPhase==WM_POINTERDOWN?POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT:failedPhase==WM_POINTERUP?POINTER_FLAG_UP:POINTER_FLAG_UPDATE|POINTER_FLAG_INCONTACT);
    failedScreenConversion=nullptr;
    check("unavailable screen transform retires the admitted contact at every phase",!s->touchContact&&!s->drag.contact()&&!s->radialContact&&!IsWindowVisible(s->inputWindow),{{"type",type},{"message",failedPhase}});
   }
   reset();s->crosshair=true;s->drag.position.locked=true;++s->drag.position.revision;owner.refresh(s);check("explicit lock hides the interactive panel while display remains visible",!IsWindowVisible(s->inputWindow)&&IsWindowVisible(s->hwnd));
   Carrier::inputEvent(s->inputWindow,{10,41,PT_TOUCH,screeninput::Phase::Down,30,25,false},s.get());check("late input cannot revive a hidden locked panel",!s->drag.contact());
   radial=true;owner.refresh(s);unsigned beforeSummons=summons;
   // A locked crosshair must remain click-through even with the radial shortcut configured.
   const POINT panelHit{s->panel.left+30,s->panel.top+25};
   need(SetWindowPos(lower,HWND_NOTOPMOST,panelHit.x-10,panelHit.y-10,80,80,SWP_NOACTIVATE|SWP_SHOWWINDOW),"Panel hit target unavailable");
   check("locked crosshair passes panel hits to the underlying window with radial hold enabled",
         IsWindowVisible(s->hwnd)&&!IsWindowVisible(s->inputWindow)&&WindowFromPoint(panelHit)==lower);
   pointer(WM_POINTERDOWN,42,PT_TOUCH,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT,POINTER_CHANGE_NONE,700);
   SendMessageW(s->hwnd,WM_TIMER,Carrier::holdTimer,0);
   check("late hold cannot arm the locked crosshair panel",!s->radialContact&&!s->radialArmed);
   pointer(WM_POINTERUP,42,PT_TOUCH,30,25,POINTER_FLAG_UP);
   check("late release cannot summon through a locked crosshair",summons==beforeSummons&&GetCapture()!=s->inputWindow);
   s->crosshair=false;owner.refresh(s);
   check("disabling the crosshair restores only the configured locked panel shortcut",
         s->drag.position.locked&&IsWindowVisible(s->inputWindow)&&WindowFromPoint(panelHit)==s->inputWindow);
   pointer(WM_POINTERDOWN,43,PT_TOUCH,30,25,POINTER_FLAG_DOWN|POINTER_FLAG_INCONTACT,POINTER_CHANGE_NONE,700);SendMessageW(s->hwnd,WM_TIMER,Carrier::holdTimer,0);
   check("configured radial hold only arms while held",s->radialContact&&summons==beforeSummons);pointer(WM_POINTERUP,43,PT_TOUCH,30,25,POINTER_FLAG_UP);
   check("configured radial hold summons once on matching release",summons==beforeSummons+1&&!s->radialContact&&s->drag.position.locked);
   SendMessageW(s->hwnd,WM_TIMER,Carrier::holdTimer,0);check("late radial timer cannot repeat the action",summons==beforeSummons+1);
   s->crosshair=true;owner.refresh(s);
   check("returning to the locked crosshair withdraws the shortcut surface",!IsWindowVisible(s->inputWindow)&&WindowFromPoint(panelHit)==lower);
   radial=false;reset();
   for(unsigned i=0;i<4;++i){mouse(WM_LBUTTONDOWN,MK_LBUTTON,30,25);
    if(i==0)owner.stopInteraction(s);if(i==1)ShowWindow(s->inputWindow,SW_HIDE);if(i==2)SendMessageW(s->inputWindow,WM_CANCELMODE,0,0);if(i==3){s->expires=wallNow()-1;owner.refresh(s);}
    check("every interrupted-hide path retires the contact and leaves no capture",!s->drag.contact()&&!s->mouseContact&&GetCapture()!=s->inputWindow&&!IsWindowVisible(s->inputWindow),{{"path",i}});reset();
   }
   s->layout=false;owner.refresh(s);check("layout invalidation hides native windows while renderer measures",!IsWindowVisible(s->hwnd)&&!IsWindowVisible(s->inputWindow));s->layout=true;owner.refresh(s);
   s->visibility=hudvisibility::Mode::GameRunning;s->policyGamePid=0;owner.refresh(s);check("game visibility gate withdraws renderer and input",!record->visible&&!IsWindowVisible(s->inputWindow));s->visibility=hudvisibility::Mode::Always;owner.refresh(s);
   // Conditional hiding must own the renderer/input state even when the
   // top-level HWND is already hidden, and while layout waits for a receipt.
   {
    Carrier conditional;conditional.initialize(nullptr,cfg);auto [d,drecord]=create(conditional,91);
    d->visibility=hudvisibility::Mode::GameRunning;d->policyGamePid=0;conditional.refresh(d);
    const HWND parked=d->inputWindow;
    check("conditional hide parks a disabled bounded input window",parked&&!IsWindowVisible(parked)&&!IsWindowEnabled(parked)&&!drecord->visible);
    drecord->visible=TRUE;conditional.refresh(d);
    check("already-hidden conditional output repairs a live renderer",!drecord->visible&&!IsWindowVisible(d->hwnd)&&!IsWindowVisible(parked));
    d->layout=false;d->lastViewport.reset();drecord->visible=TRUE;conditional.refresh(d);
    check("conditional denial precedes viewport and layout warmup",!drecord->visible&&!IsWindowVisible(d->hwnd)&&!IsWindowVisible(parked));
    const auto shows=drecord->showWrites;bool framesAccepted=true,framesQuiet=true;
    auto frame=[&](const char* mode,bool show=true,unsigned pid=0){
     const Json payload={{"nonce",d->nonce},{"hudId",d->id},{"seq",d->seq+1},{"expiresAt",wallNow()+5000},{"show",show},
       {"data",{{"source","ymcc-uniform"}}},{"preferences",{{"ymcc",{{"visibility",mode},{"crosshair","dot"},{"layout","capsule"},{"scale",1.0},{"fields",Json::object()}}}}},
       {"policyGame",{{"pid",pid},{"processCreated","123"}}}};
     return conditional.frame(d->id,d->nonce,payload);
    };
    for(int i=0;i<12;++i){framesAccepted=frame("game-running")&&framesAccepted;framesQuiet=framesQuiet&&!drecord->visible&&!IsWindowVisible(d->hwnd)&&!IsWindowVisible(parked)&&!IsWindowEnabled(parked);}
    check("waiting-game data frames never reactivate invisible renderer or input",framesAccepted&&framesQuiet&&drecord->showWrites==shows);
    const auto pending=d->visibilityRevision;d->layout=true;for(int i=0;i<20;++i)conditional.refresh(d);
    check("repeated conditional waits do not churn visibility receipts",d->visibilityRevision==pending&&!drecord->visible);
    const auto priorUploads=d->input.uploads;frame("game-running",true,GetCurrentProcessId());d->layout=true;conditional.refresh(d);
    RECT resumedInput{};if(d->inputWindow)GetWindowRect(d->inputWindow,&resumedInput);
    check("game-running resume reuses one bounded input and visible renderer",drecord->visible&&IsWindowVisible(d->hwnd)&&IsWindowVisible(d->inputWindow)&&d->input.active()&&d->inputWindow==parked&&d->input.uploads==priorUploads&&resumedInput.right-resumedInput.left==d->width&&resumedInput.bottom-resumedInput.top==d->height);
    d->visibility=hudvisibility::Mode::GameFocused;d->policyGamePid=UINT32_MAX;conditional.refresh(d);const auto focusShows=drecord->showWrites;
    frame("game-focused",true,UINT32_MAX);d->layout=true;conditional.refresh(d);
    check("unfocused game leaves both native surfaces inactive across frames",!drecord->visible&&drecord->showWrites==focusShows&&!IsWindowVisible(d->hwnd)&&!IsWindowVisible(d->inputWindow)&&!IsWindowEnabled(d->inputWindow));
    frame("always");d->layout=true;conditional.refresh(d);
    check("always mode resumes without a game and keeps full-screen display inert",drecord->visible&&IsWindowVisible(d->hwnd)&&hudinput::inert(d->hwnd)&&d->input.active());
    frame("always",false);const auto offShows=drecord->showWrites;conditional.refresh(d);
    check("explicit off remains hidden with disabled input",!drecord->visible&&drecord->showWrites==offShows&&!IsWindowVisible(d->hwnd)&&!IsWindowVisible(d->inputWindow)&&!IsWindowEnabled(d->inputWindow));
    conditional.close(d->id,d->nonce);
    check("conditional owner closes without disturbing the always owner",!conditional.current&&drecord->closed&&!IsWindow(parked)&&s->input.active()&&IsWindowVisible(s->hwnd));
   }
   const auto uploads=s->input.uploads;for(int i=0;i<50;++i)owner.refresh(s);check("unchanged snapshots never upload the input bitmap again",s->input.uploads==uploads);
   s->width=170;owner.refresh(s);GetWindowRect(s->inputWindow,&input);check("panel resize updates only the bounded input geometry",input.right-input.left==170&&s->input.uploads==uploads+1);
   SetWindowLongPtrW(s->inputWindow,GWL_EXSTYLE,GetWindowLongPtrW(s->inputWindow,GWL_EXSTYLE)|WS_EX_TRANSPARENT);owner.refresh(s);check("event-driven style repair preserves bounded native input",s->input.active());
   for(unsigned i=0;i<2;++i){const HWND old=s->inputWindow;DestroyWindow(old);check("external input destruction withdraws stale input and gesture",!s->inputWindow&&!s->drag.contact());owner.refresh(s);check("next admitted update rebuilds one bounded native input HWND",s->inputWindow&&s->input.active()&&IsWindowVisible(s->inputWindow));}
   {
    Carrier displaced;displaced.initialize(nullptr,cfg);auto [d,drecord]=create(displaced,79);const HWND enlargedInput=d->inputWindow;
    originalPlacementProc=reinterpret_cast<WNDPROC>(SetWindowLongPtrW(enlargedInput,GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(placementProc)));need(originalPlacementProc,"Own placement observer unavailable");
    inflateNextPlacement=true;d->width=170;displaced.refresh(d);
    check("input larger than its visible panel is withdrawn immediately",!d->inputWindow&&!IsWindow(enlargedInput)&&d->inputError=="drag-input-placement-failed");
    bool failureGeometryLogged=false;for(const auto& e:events)if(e.value("name",std::string{})=="desktopHud.inputUnavailable"&&e["value"].value("id",0)==d->id&&e["value"].contains("inputWithdrawal")){
      const auto& w=e["value"]["inputWithdrawal"];failureGeometryLogged=w["inputRect"]["width"]!=w["panelRect"]["width"]&&w.contains("cursorOutsidePanel");}
    check("geometry failure logs its live mismatch before recovery",failureGeometryLogged);
    inflateNextPlacement=false;displaced.refresh(d);RECT repaired{};if(d->inputWindow)GetWindowRect(d->inputWindow,&repaired);
    check("next admitted update restores only the visible panel input bounds",d->inputWindow&&d->input.active()&&EqualRect(&repaired,&d->panel));
    displaced.close(d->id,d->nonce);originalPlacementProc=nullptr;
    check("placement-failure cleanup preserves the other monitor owner",s->inputWindow&&IsWindow(s->inputWindow)&&s->input.active());
   }
   {
    Carrier mutated;mutated.initialize(nullptr,cfg);auto [m,mrecord]=create(mutated,89);const HWND input=m->inputWindow;
    const RECT panel=m->panel;RECT applied{};
    SetWindowPos(input,nullptr,panel.left+260,panel.top+180,m->width+480,m->height+320,SWP_NOZORDER|SWP_NOACTIVATE);
    GetWindowRect(input,&applied);
    check("external input placement cannot escape the panel between refreshes",EqualRect(&applied,&panel),{{"panel",rectangle(panel)},{"actual",rectangle(applied)}});
    SetWindowPos(input,nullptr,0,0,m->width+700,m->height+500,SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE);
    GetWindowRect(input,&applied);
    check("external size-only mutation remains bounded before the next refresh",EqualRect(&applied,&panel),{{"panel",rectangle(panel)},{"actual",rectangle(applied)}});
    SetWindowPos(input,nullptr,panel.left+300,panel.top+200,0,0,SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE);
    GetWindowRect(input,&applied);
    check("external move-only mutation remains over the visible panel",EqualRect(&applied,&panel),{{"panel",rectangle(panel)},{"actual",rectangle(applied)}});
    SetWindowPos(input,nullptr,panel.left+400,panel.top+250,m->width+800,m->height+600,SWP_NOSENDCHANGING|SWP_NOZORDER|SWP_NOACTIVATE);
    check("placement bypass immediately withdraws the input window without a telemetry refresh",!m->inputWindow&&!IsWindow(input)&&m->input.terminalReleased()&&m->inputError=="drag-input-placement-failed");
    mutated.refresh(m);RECT repaired{};if(m->inputWindow)GetWindowRect(m->inputWindow,&repaired);
    check("placement bypass recovery restores only current panel bounds",m->inputWindow&&EqualRect(&repaired,&m->panel)&&m->input.active());
    mutated.close(m->id,m->nonce);check("external mutation cleanup preserves the other monitor owner",s->inputWindow&&IsWindow(s->inputWindow)&&s->input.active());
   }
   {
    Carrier movedDisplay;movedDisplay.initialize(nullptr,cfg);auto [d,drecord]=create(movedDisplay,90);d->crosshair=false;movedDisplay.refresh(d);
    const HWND oldInput=d->inputWindow;const RECT oldPanel=d->panel;
    SendMessageW(oldInput,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(30,25));
    SetWindowPos(d->hwnd,nullptr,oldPanel.left+260,oldPanel.top+160,d->width,d->height,SWP_NOZORDER|SWP_NOACTIVATE);
    check("independent display movement immediately withdraws the old input area",!IsWindowVisible(oldInput)&&!d->drag.contact()&&!d->mouseContact&&GetCapture()!=oldInput);
    movedDisplay.refresh(d);RECT actualDisplay{},actualInput{};GetWindowRect(d->hwnd,&actualDisplay);if(d->inputWindow)GetWindowRect(d->inputWindow,&actualInput);
    check("next update restores aligned display and input after independent movement",d->inputWindow&&IsWindowVisible(d->inputWindow)&&EqualRect(&actualDisplay,&d->panel)&&EqualRect(&actualInput,&d->panel));
    originalPlacementProc=reinterpret_cast<WNDPROC>(SetWindowLongPtrW(d->hwnd,GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(placementProc)));need(originalPlacementProc,"Display placement observer unavailable");
    inflateNextPlacement=true;++d->width;movedDisplay.refresh(d);
    check("altered display placement cannot rearm a detached input area",!IsWindowVisible(d->hwnd)&&!IsWindowVisible(d->inputWindow)&&!d->drag.contact()&&d->reason=="display-placement-failed");
    SetWindowLongPtrW(d->hwnd,GWLP_WNDPROC,reinterpret_cast<LONG_PTR>(originalPlacementProc));originalPlacementProc=nullptr;inflateNextPlacement=false;movedDisplay.refresh(d);
    GetWindowRect(d->hwnd,&actualDisplay);if(d->inputWindow)GetWindowRect(d->inputWindow,&actualInput);
    check("ordinary frame recovers only an aligned display and input pair",IsWindowVisible(d->hwnd)&&d->inputWindow&&IsWindowVisible(d->inputWindow)&&EqualRect(&actualDisplay,&d->panel)&&EqualRect(&actualInput,&d->panel));
    const HWND display=d->hwnd,input=d->inputWindow;SendMessageW(input,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(30,25));DestroyWindow(display);
    check("external display destruction retires its input contact and controller",!IsWindow(display)&&!IsWindow(input)&&!d->inputWindow&&!d->drag.contact()&&!d->mouseContact&&drecord->closed&&!movedDisplay.current);
    movedDisplay.refresh(d);
    check("late refresh cannot recreate an externally destroyed display owner",!movedDisplay.current&&!d->hwnd&&!d->inputWindow);
    check("display loss leaves the unrelated monitor active",s->inputWindow&&s->input.active()&&IsWindowVisible(s->inputWindow));
   }
   {
    Carrier notices;Config noticeCfg=cfg;noticeCfg.noticeOnly=true;notices.initialize(nullptr,noticeCfg);auto [n,nrecord]=create(notices,91,true);
    check("notice renderer creates no interactive input window",!n->inputWindow&&hudinput::inert(n->hwnd));
    notices.noticeHide(n->id,n->nonce,n->seq);check("hidden notice suspends renderer without a click target",!nrecord->visible&&!IsWindowVisible(n->hwnd)&&!n->inputWindow);
    const HWND window=n->hwnd;notices.close(n->id,n->nonce);check("notice close hides controller and destroys HWND",nrecord->closed&&!nrecord->visibleAtClose&&!IsWindow(window)&&!notices.current);
   }
   {
    Carrier retiring;retiring.initialize(nullptr,cfg);auto [d,drecord]=create(retiring,92);d->url="https://app.localhost/hud-output.html?fixture=self-close";
    const HWND display=d->hwnd,input=d->inputWindow;
    auto args=Microsoft::WRL::Make<RendererCloseMessage>(d->url,Json{{"id",1},{"cmd","desktopHud.close"},{"args",{{"hudId",d->id},{"nonce",d->nonce}}}});
    drecord->callbackActive=true;retiring.receive(d,args.Get());drecord->callbackActive=false;
    check("renderer close returns from its callback before controller destruction",!drecord->closedInsideCallback&&drecord->closeCalls==0);
    check("renderer-requested retirement immediately hides and disables both surfaces",!IsWindowVisible(display)&&!IsWindowVisible(input)&&!IsWindowEnabled(input)&&!drecord->visible);
    if(retiring.current){const auto oldSeq=d->seq;Json payload={{"hudId",d->id},{"nonce",d->nonce},{"seq",oldSeq+1},{"expiresAt",wallNow()+5000},{"show",true},{"data",{{"source","ymcc-uniform"}}}};
     check("late frame cannot rearm a renderer-requested retiring owner",!retiring.frame(d->id,d->nonce,payload));
    }else check("late frame cannot rearm a renderer-requested retiring owner",!retiring.frame(d->id,d->nonce,Json::object()));
    MSG message{};while(PeekMessageW(&message,display,Carrier::updateMessage,Carrier::updateMessage,PM_REMOVE))DispatchMessageW(&message);
    check("existing posted lane closes renderer and both native HWNDs exactly once",!retiring.current&&!IsWindow(display)&&!IsWindow(input)&&drecord->closeCalls==1);
    check("renderer self-close preserves the other monitor",s->input.active()&&IsWindowVisible(s->hwnd));
   }
   {
    Carrier reentrant;reentrant.initialize(nullptr,cfg);auto [d,drecord]=create(reentrant,93);bool nestedAck=true;
    drecord->onClose=[&]{nestedAck=reentrant.close(d->id,d->nonce,"reentrant-switch-close");};
    check("switch close does not acknowledge a second in-flight destruction",reentrant.close(d->id,d->nonce,"switch-to-rtss")&&!nestedAck);
    unsigned closedEvents=0;for(const auto&ev:events)if(ev["name"]=="desktopHud.closed"&&ev["value"].value("id",0)==93)++closedEvents;
    check("switch close invokes COM Close and final lifecycle receipt only once",drecord->closeCalls==1&&closedEvents==1&&!reentrant.current);
   }
   {
    Carrier fallback;fallback.initialize(nullptr,cfg);auto [d,drecord]=create(fallback,94);d->url="https://app.localhost/hud-output.html?fixture=retire-fallback";
    const HWND display=d->hwnd,input=d->inputWindow;const auto failures=fallback.recovery.failures();
    auto args=Microsoft::WRL::Make<RendererCloseMessage>(d->url,Json{{"id",2},{"cmd","desktopHud.close"},{"args",{{"hudId",d->id},{"nonce",d->nonce}}}});
    drecord->callbackActive=true;fallback.receive(d,args.Get());fallback.receive(d,args.Get());drecord->callbackActive=false;
    check("duplicate renderer close cannot destroy during a callback",drecord->closeCalls==0&&!drecord->closedInsideCallback&&!IsWindowVisible(input));
    MSG message{};while(PeekMessageW(&message,display,Carrier::updateMessage,Carrier::updateMessage,PM_REMOVE)){} // Simulate an unavailable posted update.
    SendMessageW(display,WM_TIMER,Carrier::leaseTimer,0);
    check("existing lease timer retires a renderer when its posted close is lost",!fallback.current&&!IsWindow(display)&&!IsWindow(input)&&drecord->closeCalls==1);
    check("normal renderer retirement does not consume crash recovery budget",fallback.recovery.failures()==failures);
   }
   // Inject capture into our private test HWND only. Product must record the
   // live owner before cancellation releases it, then preserve that evidence.
   reset();mouse(WM_LBUTTONDOWN,MK_LBUTTON,30,25);SetCapture(s->inputWindow);owner.stopInteraction(s);
   check("withdrawal evidence captures the live owner before releasing input",inputWithdrawalState(*s).is_object()&&inputWithdrawalState(*s).value("captureIsInput",false)&&inputWithdrawalState(*s).value("mouseContact",false)&&inputWithdrawalState(*s).value("inputVisible",false)&&GetCapture()!=s->inputWindow);
   const auto withdrawal=inputWithdrawalState(*s);for(int i=0;i<20;++i)owner.refresh(s); // May reshow the retained HWND; does not withdraw it.
   check("ordinary snapshots never overwrite withdrawal evidence",inputWithdrawalState(*s)==withdrawal);
   owner.stopInteraction(s);const auto hiddenWithdrawal=inputWithdrawalState(*s);for(int i=0;i<20;++i)owner.stopInteraction(s);
   check("repeated hidden cleanup does not erase the previous live input state",inputWithdrawalState(*s)==hiddenWithdrawal);
   const auto failedDiagnostic=[&]<class State>(const std::shared_ptr<State>& state){if constexpr(requires{state->inputWithdrawal;}){
     reset();mouse(WM_LBUTTONDOWN,MK_LBUTTON,30,25);SetCapture(state->inputWindow);const auto previous=inputWithdrawalState(*state);failNextAllocation=true;owner.stopInteraction(state);
     check("diagnostic allocation failure never blocks actual input release",!failNextAllocation&&!state->drag.contact()&&!IsWindowVisible(state->inputWindow)&&GetCapture()!=state->inputWindow&&inputWithdrawalState(*state)==previous);
   }};failedDiagnostic(s);
   HWND retiringChild=CreateWindowExW(0,L"YMCCBoundedLower",L"",WS_CHILD|WS_VISIBLE,0,0,20,20,s->hwnd,nullptr,cls.hInstance,nullptr);
   need(retiringChild!=nullptr,"Retiring renderer child unavailable");
   const HWND displayWindow=s->hwnd,inputWindow=s->inputWindow;owner.close(s->id,s->nonce);check("monitor close destroys both HWNDs and closes renderer",!IsWindow(displayWindow)&&!IsWindow(inputWindow)&&record->closed&&!record->visibleAtClose&&!owner.current);
   check("display descendant guard is destroyed with its owner window",!IsWindow(retiringChild));
   bool closedEvidence=false;for(const auto& event:events)if(event.value("name",std::string{})=="desktopHud.closed"&&event["value"].value("id",0)==s->id)closedEvidence=event["value"].contains("inputWithdrawal")&&event["value"]["inputWithdrawal"].value("inputMode",std::string{})=="native-panel-no-capture-v1";
   check("ordinary close lifecycle event retains bounded input evidence",closedEvidence);
   bool releasedEvidence=false;for(const auto& event:events)if(event.value("name",std::string{})=="desktopHud.closed"&&event["value"].value("id",0)==s->id&&event["value"].contains("inputRelease")){
     const auto& r=event["value"]["inputRelease"];releasedEvidence=r.value("inputDestroyed",false)&&r.value("displayDestroyed",false)&&r.value("surfaceReleased",false)&&r.value("controllerReleased",false)&&r.value("contactsCleared",false)&&!r.value("captureRetained",true);
   }
   check("close lifecycle proves both windows and input terminal were released",releasedEvidence);

   check("monitor lifetime never created an independent input runtime",!runtime.compositor);
   }
   DestroyWindow(lower);lower=nullptr;
  }
 }catch(const winrt::hresult_error& e){ok=false;error="WinRT:"+std::to_string((long)e.code());}catch(const std::exception& e){ok=false;error=e.what();}
 if(lower)DestroyWindow(lower);if(com)winrt::uninit_apartment();if(desk){SetThreadDesktop(original);CloseDesktop(desk);}
 const Json result={{"ok",ok},{"selection",sharedPowerNoticeOnly?"shared-power-notice":sharedPowerOnly?"shared-power":activationOnly?"input-activation":leaseOnly?"lease-timer":"default"},{"cases",cases},{"error",error},{"events",events},{"systemInputInjected",false},{"privateDesktop",true},{"visibleDesktopSwitched",false},{"physicalHaptics",false},{"scope","Actual production carrier on owned private HWNDs; native messages, pointer metadata recorder, COM controller recorder. No physical/UU claim."}};
 if(leaseOnly){
  const auto bytes=result.dump(2);HANDLE output=CreateFileW(argv[1],GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
  if(output==INVALID_HANDLE_VALUE)return 4;DWORD written=0;const bool saved=WriteFile(output,bytes.data(),(DWORD)bytes.size(),&written,nullptr)&&written==bytes.size()&&FlushFileBuffers(output);CloseHandle(output);if(!saved)return 4;
 }else std::ofstream(argv[1])<<result.dump(2);std::cout<<Json{{"ok",ok},{"cases",cases.size()},{"error",error}}.dump()<<std::endl;return ok?0:3;
}
