#pragma once
// Native desktop carrier ONLY. No graphics injection, Steam calls, hardware
// telemetry, settings, process scanning timers or input synthesis. The renderer
// receives a strict display-only IPC whitelist, never the main IPC dispatcher.
#include <windows.h>
#include <wrl.h>
#include <WebView2.h>
#include "monitor_hud_composition.h"
#include "json.hpp"
#include "monitor_hud_placement.h"
#include "monitor_hud_display_stack.h"
#include "monitor_hud_serialization.h"
#include "monitor_hud_input_policy.h"
#include "monitor_hud_panel_input.h"
#include "monitor_hud_recovery.h"
#include "monitor_hud_visibility.h"
#include "monitor_hud_drag.h"
#include "monitor_hud_template_gesture.h"
#include "touch_haptic_dispatch.h"
#include "screen_touchpad_input_surface.h"
#include "sleep_power_state.h"
#include <cmath>
#include <stdexcept>
#include <utility>
#include <algorithm>
#include <functional>
#include <memory>
#include <optional>
#include <string>
#include <vector>
namespace ymcc::desktophud {
using Json=nlohmann::json;
// Only report fixed caller labels. This is not a close authorization or an inferred root cause.
inline const char* reportedCloseTrigger(const Json& args) noexcept {
 try {
   const auto it=args.find("closeTriggerV1");
   if(it==args.end()||!it->is_string())return nullptr;
   const auto& label=it->get_ref<const std::string&>();
   for(const char* allowed:{"opening-timeout","request-expired","frame-rejected","frame-unconfirmed",
       "visibility-repair","carrier-unavailable","carrier-expired","output-switch","create-failed",
       "owner-disposed","unadopted-create"}){
     if(label==allowed)return allowed;
   }
 } catch (...) {}
 return nullptr;
}
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Callback;
inline std::wstring wide(const std::string& s){if(s.empty())return {};int n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s.data(),(int)s.size(),nullptr,0);if(!n)throw std::runtime_error("Invalid UTF-8");std::wstring v(n,L'\0');MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s.data(),(int)s.size(),v.data(),n);return v;}
// The caller has already serialized and bounded the body to 64 KiB.
inline std::unique_ptr<wchar_t[]> wideDesktopFrameEvent(std::string_view body) {
    constexpr std::wstring_view prefix = L"{\"data\":";
    constexpr std::wstring_view suffix = L",\"event\":\"desktopHud.frame\"}";
    const int bytes = static_cast<int>(body.size());
    // UTF-16 code units cannot outnumber the input UTF-8 bytes.
    auto text = std::make_unique_for_overwrite<wchar_t[]>(prefix.size() + bytes + suffix.size() + 1);
    const int count = bytes ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, body.data(), bytes, text.get() + prefix.size(), bytes) : 0;
    if (bytes && !count) throw std::runtime_error("Invalid UTF-8");
    std::copy(prefix.begin(), prefix.end(), text.get());
    const auto end = std::copy(suffix.begin(), suffix.end(), text.get() + prefix.size() + count);
    *end = L'\0';
    return text;
}
inline std::string utf8(const std::wstring& s){if(s.empty())return {};int n=WideCharToMultiByte(CP_UTF8,0,s.data(),(int)s.size(),nullptr,0,nullptr,nullptr);std::string v(n,'\0');WideCharToMultiByte(CP_UTF8,0,s.data(),(int)s.size(),v.data(),n,nullptr,nullptr);return v;}
inline bool tokenValid(const std::string& s){return s.size()>=16&&s.size()<=80&&std::all_of(s.begin(),s.end(),[](unsigned char c){return c>='a'&&c<='z'||c>='A'&&c<='Z'||c>='0'&&c<='9'||c=='-';});}
inline ULONGLONG wallNow(){FILETIME f{};GetSystemTimeAsFileTime(&f);ULARGE_INTEGER t{};t.LowPart=f.dwLowDateTime;t.HighPart=f.dwHighDateTime;return (t.QuadPart-116444736000000000ULL)/10000;}
struct Target {HWND window=nullptr;DWORD pid=0;ULONGLONG created=0;HANDLE process=nullptr;~Target(){if(process)CloseHandle(process);}};
inline std::shared_ptr<Target> bindTarget(DWORD pid,ULONGLONG created){
 if(!pid||pid==GetCurrentProcessId()||!created)throw std::runtime_error("Invalid desktop HUD process identity");
 auto t=std::make_shared<Target>();t->pid=pid;t->created=created;
 t->process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,pid);
 FILETIME b{},e{},k{},u{};DWORD targetSession=0,ownSession=0;
 if(!t->process||!GetProcessTimes(t->process,&b,&e,&k,&u)||WaitForSingleObject(t->process,0)!=WAIT_TIMEOUT||
   !ProcessIdToSessionId(pid,&targetSession)||!ProcessIdToSessionId(GetCurrentProcessId(),&ownSession)||targetSession!=ownSession||
   ((ULONGLONG)b.dwHighDateTime<<32|b.dwLowDateTime)!=created)throw std::runtime_error("Desktop HUD target identity not confirmed");
 struct Search {DWORD pid;HWND found=nullptr;long long area=-1;} search{pid};
 EnumWindows([](HWND h,LPARAM p)->BOOL{auto& s=*reinterpret_cast<Search*>(p);DWORD pid=0;GetWindowThreadProcessId(h,&pid);
   if(pid!=s.pid||!IsWindowVisible(h)||IsIconic(h)||GetWindow(h,GW_OWNER))return TRUE;
   RECT r{};if(!GetClientRect(h,&r)||r.right<=0||r.bottom<=0)return TRUE;
   const auto area=(long long)r.right*r.bottom;if(area>s.area){s.area=area;s.found=h;}return TRUE;
 },reinterpret_cast<LPARAM>(&search));t->window=search.found;
 if(!t->window)throw std::runtime_error("Target has no visible normal/borderless window");return t;
}
struct Config {
 std::function<bool(ICoreWebView2*)> serve;
 std::function<void(const std::string&,const Json&)> notify;
 HWND anchor=nullptr;bool noticeOnly=false;
 screeninput::Runtime* inputRuntime=nullptr;std::function<void(bool,bool)> haptic;
 std::function<void(int,int)> radialSummon;std::function<bool()> radialHoldEnabled;std::function<unsigned()> radialHoldDuration;
 std::function<bool()> powerAllowed; // Pure shared sleep admission, no Windows query.
 std::function<std::function<void()>(const Json&)> captureTemplateCue;
 std::function<Json()> captureInteractionPower;
 void (*visibleFramePlaced)(HWND) noexcept=nullptr;
 sleeppower::Reader readFramePower=nullptr;
 void (*stackRepair)(const Json&)=nullptr;
 void (*windowShown)(const Json&)=nullptr;
 void (*dragEnded)(const Json&)=nullptr;
 HWND (*coveringLosslessOutput)(HWND display,HWND foreground) noexcept=nullptr;
};
class Carrier {
#if defined(YMCC_RADIAL_NATIVE_TEST) || defined(YMCC_MONITOR_NOTICE_NATIVE_TEST)
 friend struct CarrierTestAccess; // Owned native renderer acceptance only.
 void (*testRendererMessage)(const Json&)=nullptr;
 HRESULT (*testFramePost)(LPCWSTR)=nullptr;
#endif
 static constexpr UINT updateMessage=WM_APP+47;
 static constexpr UINT_PTR holdTimer=65047;
 static constexpr UINT_PTR radialFadeTimer=65048;
 static constexpr UINT_PTR leaseTimer=0x5948;
 struct Viewport {
   int id=0;
   LONG width=0,height=0,left=0,top=0,workWidth=0,workHeight=0;
   bool available=false;
   bool operator==(const Viewport&)const noexcept=default;
   Json message()const{
     if(!available)return Json::object();
     return {{"id",id},{"width",width},{"height",height},
       {"workArea",{{"left",left},{"top",top},{"width",workWidth},{"height",workHeight}}}};
   }
 };
 struct State {
   Carrier* owner=nullptr;int id=0;unsigned long long noticeLease=0;std::string nonce;std::shared_ptr<Target> target;bool global=false,notice=false;HMONITOR monitor=nullptr;
   std::function<bool()> pendingOwner; // Released by the first valid prepared/painted receipt.
   std::function<bool()> noticeFrameOwner;
   Json noticeSliderIdentity;
   Json noticeOccupied;
   sleeppower::SharedPowerV1 framePower;
   bool powerLayoutPending=false;
   HWND hwnd=nullptr;ComPtr<ICoreWebView2Controller> controller;ComPtr<ICoreWebView2> view;
   ComPtr<ICoreWebView2CompositionController> composition;ComPtr<IDCompositionDevice> device;ComPtr<IDCompositionTarget> visualTarget;ComPtr<IDCompositionVisual> visual;
   bool closed=false,ready=false,armed=false,layout=false,queued=false,queuedRaise=false,crosshair=false,failed=false,retiring=false,closing=false;
   HWND inputWindow=nullptr;hudinput::PanelInput input;huddrag::Gesture drag;touchhaptic::Motion dragHaptic;bool inputSuspended=false,mouseContact=false,touchContact=false;UINT32 mousePointerId=0,touchPointerId=0;POINTER_INPUT_TYPE touchType=PT_TOUCH;hudrecovery::Budget inputRecovery;std::string inputError;RECT panel{},placementArea{};
   bool radialContact=false,radialArmed=false;unsigned radialContactId=0;ULONGLONG radialDownAt=0;POINT radialDown{};
   std::string activeTemplate="A";unsigned long long templateRevision=0;
   unsigned long long lastPlacementProposal=0;
   Json placementPower,placementTapPower,radialContactPower;
   unsigned long long placementStartSeq=0,placementTapStartSeq=0;
   int configuredPosition=1;bool classicTopPreset=false;
   TemplateGesture templateGesture;
   int width=0,height=0,position=1;unsigned long long seq=0,expires=0;
   DWORD policyGamePid=0;hudvisibility::Mode visibility=hudvisibility::Mode::Always;bool policyWaiting=false;unsigned long long visibilityRevision=0;
   bool shownReported=false;
   Json inputWithdrawal; // Last actual input withdrawal only; no periodic collection.
   std::string url,reason="creating";unsigned long long paintedSeq=0;
   unsigned stackReceipts=0;
   unsigned long long losslessCheckSeq=0;
   hudserialization::DesktopLayoutKey<Json> layoutKey;
   std::optional<Viewport> lastViewport;
   unsigned long long viewportRetrySeq=0;
   bool fitRetried=false;
   double fitScale=1;
 };
 std::shared_ptr<State> current;
 ComPtr<ICoreWebView2Environment> environment;
 bool radialSuspended=false;ULONGLONG radialHideAt=0;
 Config config;int nextId=1;hudrecovery::Budget recovery;
 unsigned long long noticeLeaseSerial=0;std::string noticeLeaseNonce;bool noticeLeaseRetired=true;
 std::function<bool()> noticeReservationOwner;
 hudstack::Watch displayWatch;
 static bool alive(const State& s){if(s.global)return true;DWORD pid=0;return s.target&&s.target->process&&WaitForSingleObject(s.target->process,0)==WAIT_TIMEOUT&&
   IsWindow(s.target->window)&&GetWindowThreadProcessId(s.target->window,&pid)&&pid==s.target->pid;}
 // Read the same main HWND used by touchpad/window.summon. Visibility does
 // not release its reserved area, so opening YMCC cannot move the default HUD.
 bool summonArea(RECT& r)const{
   if(!config.anchor)return false;
   if(!IsIconic(config.anchor))return GetWindowRect(config.anchor,&r)!=FALSE;
   WINDOWPLACEMENT placement{};placement.length=sizeof(placement);
   if(!GetWindowPlacement(config.anchor,&placement))return false;r=placement.rcNormalPosition;
   if(!(GetWindowLongPtrW(config.anchor,GWL_EXSTYLE)&WS_EX_TOOLWINDOW)){
     MONITORINFO info{sizeof(info)};
     if(!GetMonitorInfoW(MonitorFromWindow(config.anchor,MONITOR_DEFAULTTONEAREST),&info))return false;
     OffsetRect(&r,info.rcWork.left-info.rcMonitor.left,info.rcWork.top-info.rcMonitor.top);
   }
   return r.right>r.left&&r.bottom>r.top;
 }
 static bool screenRects(const State& s,RECT& full,RECT& work){
   MONITORINFO info{sizeof(info)};
   const auto monitor=s.global?s.monitor:MonitorFromWindow(s.target?s.target->window:nullptr,MONITOR_DEFAULTTOPRIMARY);
   if(!GetMonitorInfoW(monitor,&info)&&!GetMonitorInfoW(MonitorFromWindow(nullptr,MONITOR_DEFAULTTOPRIMARY),&info))return false;
   full=info.rcMonitor;work=info.rcWork;return full.right>full.left&&full.bottom>full.top;
 }
 static bool displayPlacementMatches(const State& s){
   RECT actual{},expected=s.panel;
   if(s.crosshair){RECT work{};if(!screenRects(s,expected,work))return false;}
   return s.hwnd&&GetWindowRect(s.hwnd,&actual)&&EqualRect(&actual,&expected);
 }
  static bool readViewport(const State& s,RECT& full,RECT& work,Viewport& viewport){
    if(!screenRects(s,full,work)){viewport={};return false;}
    viewport={s.id,full.right-full.left,full.bottom-full.top,work.left-full.left,work.top-full.top,
      work.right-work.left,work.bottom-work.top,true};
    return true;
  }
  static Viewport readViewport(const State& s){
    RECT full{},work{};Viewport viewport;
    readViewport(s,full,work,viewport);
    return viewport;
 }
 static bool clientArea(const State& s,RECT& r){
   if(s.global){
     MONITORINFO info{sizeof(info)};
     const auto monitor=s.monitor?s.monitor:MonitorFromWindow(nullptr,MONITOR_DEFAULTTOPRIMARY);
     if(!GetMonitorInfoW(monitor,&info)&&!GetMonitorInfoW(MonitorFromWindow(nullptr,MONITOR_DEFAULTTOPRIMARY),&info))return false;
     r=info.rcWork;return r.right>r.left&&r.bottom>r.top;
   }
   if(!alive(s)||IsIconic(s.target->window)||!IsWindowVisible(s.target->window)||!GetClientRect(s.target->window,&r))return false;
   POINT a{r.left,r.top},b{r.right,r.bottom};if(!ClientToScreen(s.target->window,&a)||!ClientToScreen(s.target->window,&b))return false;
   r={a.x,a.y,b.x,b.y};return r.right>r.left&&r.bottom>r.top;
 }
 bool owns(const std::shared_ptr<State>& s)const{return current==s&&!s->closed&&!s->failed&&!s->retiring&&s->hwnd;}
 // WebView callbacks may not synchronously destroy their own controller. Hide
 // immediately, then retire this exact HWND on its existing posted-update lane.
 // The carrier-wide budget survives HWND/JS-owner recreation and never polls.
 // A hidden output must hide its WebView input/composition tree too. An
 // unarmed pre-owned HWND is not permission to keep its controller visible.
 static void suspendRenderer(State* s){
   if(s&&s->controller){BOOL visible=TRUE;if(FAILED(s->controller->get_IsVisible(&visible))||visible)s->controller->put_IsVisible(FALSE);}
 }
 static void hideOutput(State* s,bool suspendRender=true,bool templateRedraw=false){
   if(!s)return;
   s->shownReported=false;
   if(!templateRedraw)s->templateGesture.withdraw();
   if(s->hwnd)ShowWindow(s->hwnd,SW_HIDE);
   if(s->owner&&s->owner->current.get()==s)s->owner->stopInteraction(s->owner->current);
   if(suspendRender)suspendRenderer(s);
   else if(s->controller&&s->armed&&s->ready)s->controller->put_IsVisible(TRUE);
 }
 void fail(const std::shared_ptr<State>& s,const std::string& reason){
   if(!owns(s))return;
   s->failed=true;s->ready=false;s->armed=false;s->layout=false;s->reason=reason;
   recovery.failed();hideOutput(s.get());
   // If posting fails, the already-armed native lease timer is the fallback.
   // Incoming frame ACK failure also causes the parent to close the exact owner.
   PostMessageW(s->hwnd,updateMessage,0,0);
 }
 // A renderer must leave its WebMessage callback before its controller dies.
 // Reuse the owned HWND update/lease lanes, without a worker or polling timer.
 void retireFromRenderer(std::shared_ptr<State> s,const std::string& reason="renderer-close"){
   if(!owns(s))return;
   s->retiring=true;s->ready=false;s->armed=false;s->layout=false;s->reason=reason;
   hideOutput(s.get());
   // The existing lease timer remains the fallback if posting is unavailable.
   PostMessageW(s->hwnd,updateMessage,0,0);
 }
 static bool requestCurrent(const std::function<bool()>& owner){try{return !owner||owner();}catch(...){return false;}}
 bool pendingCurrent(const std::shared_ptr<State>& s){
   if(!owns(s))return false;
   const auto owner=s->pendingOwner;
   const bool admitted=requestCurrent(owner);
   if(!owns(s))return false;
   if(admitted)return true;
   // Cancellation is not a renderer failure. Reuse deferred teardown so a
   // WebView callback never destroys its own COM controller synchronously.
   retireFromRenderer(s,s->notice?"notice-power-expired":"boot_request_expired");return false;
 }
 static Json inputStateBeforeWithdrawal(const State& s){
   RECT rect{};if(s.inputWindow)GetWindowRect(s.inputWindow,&rect);POINT point{};const bool cursorKnown=GetPhysicalCursorPos(&point)!=FALSE;
   GUITHREADINFO gui{sizeof(gui)};const bool guiKnown=GetGUIThreadInfo(GetCurrentThreadId(),&gui)!=FALSE;
   const HWND capture=guiKnown?gui.hwndCapture:GetCapture();wchar_t className[96]{};if(capture)GetClassNameW(capture,className,96);
   return {{"inputMode","native-panel-no-capture-v1"},{"inputBoundsPolicy","panel-point-v1"},{"recordedAtUnixMs",wallNow()},
     {"inputVisible",s.inputWindow&&IsWindowVisible(s.inputWindow)},{"displayVisible",s.hwnd&&IsWindowVisible(s.hwnd)},
     {"displayTransparent",hudinput::inert(s.hwnd)},{"inputDpi",s.inputWindow?GetDpiForWindow(s.inputWindow):0u},
     {"inputRect",{{"x",rect.left},{"y",rect.top},{"width",rect.right-rect.left},{"height",rect.bottom-rect.top}}},
     {"panelRect",{{"x",s.panel.left},{"y",s.panel.top},{"width",s.panel.right-s.panel.left},{"height",s.panel.bottom-s.panel.top}}},
     {"cursorKnown",cursorKnown},{"cursorOutsideInput",cursorKnown&&!PtInRect(&rect,point)},{"cursorOutsidePanel",cursorKnown&&!PtInRect(&s.panel,point)},
     {"captureWindow",(unsigned long long)reinterpret_cast<uintptr_t>(capture)},{"captureIsInput",capture&&capture==s.inputWindow},
     {"captureClass",utf8(className)},{"dragContact",s.drag.contact()},{"dragging",s.drag.dragging()},
     {"mouseContact",s.mouseContact},{"touchContact",s.touchContact},{"radialContact",s.radialContact}};
 }
 void emit(const std::shared_ptr<State>& s,const std::string& name,const char* closeTrigger=nullptr){
   if(!config.notify)return;Json value={{"id",s->id},{"nonce",s->nonce},{"reason",s->reason},{"ready",s->ready},{"armed",s->armed},{"visible",s->hwnd&&IsWindowVisible(s->hwnd)},{"seq",s->seq},{"visibilityRevision",s->visibilityRevision}};
   if(name=="desktopHud.unavailable"){
     value["fitScale"]=s->fitScale;value["panelWidth"]=s->width;value["panelHeight"]=s->height;
     value["windowDpi"]=s->hwnd?GetDpiForWindow(s->hwnd):0u;
     if(s->lastViewport)value["viewport"]=s->lastViewport->message();
   }
   if(name=="desktopHud.closed"&&s->inputWithdrawal.is_object()){try{value["inputWithdrawal"]=s->inputWithdrawal;}catch(...){/* Diagnostic allocation cannot block ownership cleanup. */}}
   if(name=="desktopHud.closed"){try{value["inputRelease"]={{"inputDestroyed",!s->inputWindow||!IsWindow(s->inputWindow)},
     {"displayDestroyed",!s->hwnd||!IsWindow(s->hwnd)},{"surfaceReleased",s->input.terminalReleased()},
     {"controllerReleased",!s->controller},{"contactsCleared",!s->drag.contact()&&!s->mouseContact&&!s->touchContact&&!s->radialContact&&!s->radialArmed},
     {"captureRetained",s->inputWindow&&GetCapture()==s->inputWindow}};}catch(...){/* Closing is already complete; missing diagnostic stays unknown. */}}

   if(closeTrigger&&name=="desktopHud.closed"&&s->reason=="explicit-close"){
     try{value["closeTriggerV1"]=closeTrigger;}catch(...){/* Optional diagnostic only. */}
   }
   config.notify(name,value);
 }
 bool powerPermits()const{try{return !config.powerAllowed||config.powerAllowed();}catch(...){return false;}}
 bool framePowerPermits(const State& s)const{
   return s.armed&&!s.notice&&config.readFramePower
     ? sleeppower::powerCurrent(config.readFramePower,s.framePower) : powerPermits();
 }
 void holdFrameForPower(State* s){
   s->stackReceipts=0;
   s->viewportRetrySeq=0;
   if(s->armed&&!s->notice&&config.readFramePower){s->layout=false;s->powerLayoutPending=true;}
   s->armed=false;s->noticeFrameOwner={};s->reason="shared-power-held";hideOutput(s);
 }
 bool policyPermits(const State& s,HWND foreground)const{
   if(!framePowerPermits(s))return false;
   if(s.notice||!s.global||s.visibility==hudvisibility::Mode::Always)return true;
   const DWORD game=s.policyGamePid;
   DWORD focused=0;if(game&&s.visibility==hudvisibility::Mode::GameFocused&&foreground)GetWindowThreadProcessId(foreground,&focused);
   return hudvisibility::permits(s.visibility,game,focused);
 }
 static Json placement(const huddrag::Position& p) {
   Json j={{"dragLocked",p.locked},{"dragRevision",p.revision}};
   if(p.placed){j["dragX"]=p.x;j["dragY"]=p.y;}return j;
 }
 static Json placement(const State& s){return placement(s.drag.position);}
 // Rendering may need an automatic offset on the full-screen crosshair canvas.
 // This automatic offset is renderer-only; it is never written to settings.
 Json renderPlacement(const State& s)const{
   Json value=placement(s);const auto& a=s.placementArea;
   if(s.crosshair&&!s.notice&&!s.drag.position.placed&&a.right>a.left&&a.bottom>a.top){
     value["dragX"]=std::clamp((double)(s.panel.left-a.left)/(a.right-a.left),0.0,1.0);
     value["dragY"]=std::clamp((double)(s.panel.top-a.top)/(a.bottom-a.top),0.0,1.0);
   }
   return value;
 }
 void interaction(const std::shared_ptr<State>& s,bool toast=false){
   Json value={{"id",s->id},{"nonce",s->nonce},{"seq",s->seq},{"dragging",s->drag.dragging()},{"toast",toast},
     {"automatic",s->crosshair&&!s->drag.position.placed},{"placement",renderPlacement(*s)}};
   send(s,{{"event","desktopHud.interaction"},{"data",value}});
 }
 static bool samePlacementPower(const Json& started,const Json& released){
   return huddrag::sameGesturePowerPublication(started,released);
 }
 bool proposePlacement(const std::shared_ptr<State>& s){
   if(!config.notify||!owns(s)||!s->armed||radialSuspended||!IsWindowVisible(s->hwnd)||!policyPermits(*s,GetForegroundWindow()))return false;
   Json event=Json::object();
   if(config.captureInteractionPower){
     event=config.captureInteractionPower();
     if(!samePlacementPower(s->placementPower,event))return false;
   }
   const auto& previous=s->drag.source();auto next=s->drag.position;
   const auto floor=(std::max)(s->lastPlacementProposal,static_cast<unsigned long long>(previous.revision));
   if(floor>=huddrag::maxSafeRevision)return false;
   next.revision=s->lastPlacementProposal=huddrag::nextRevision(floor,wallNow());
   event.update(Json{{"id",s->id},{"nonce",s->nonce},{"seq",s->placementStartSeq},
     {"sourceTemplate",s->activeTemplate},{"sourceRevision",s->templateRevision},{"sourcePosition",s->configuredPosition},
     {"sourcePlacement",placement(previous)},{"placement",placement(next)}});
   config.notify("desktopHud.placement",event);
   return true;
 }
 void finishPlacement(const std::shared_ptr<State>& s){
   if(!proposePlacement(s))s->drag.cancel();
 }
 void stopInteraction(const std::shared_ptr<State>& s,bool destroy=false){
   s->templateGesture.cancel();
   s->placementPower=nullptr;
   s->placementTapPower=nullptr;s->radialContactPower=nullptr;
   if(s->inputSuspended)return;s->inputSuspended=true;
   // Preserve the last live owner before hide/release destroys the evidence.
   // Hidden idle refreshes do not replace it and do not allocate/log samples.
   if((s->inputWindow&&IsWindowVisible(s->inputWindow))||s->drag.contact()||s->mouseContact||s->touchContact||s->radialContact){try{s->inputWithdrawal=inputStateBeforeWithdrawal(*s);}catch(...){/* Preserve the previous bounded diagnostic and always release input. */}}
   if(s->hwnd)KillTimer(s->hwnd,holdTimer);
   const bool active=s->drag.contact()||s->radialContact||s->radialArmed;s->mouseContact=false;s->mousePointerId=0;s->touchContact=false;s->touchPointerId=0;s->radialContact=false;s->radialArmed=false;const bool moving=s->drag.dragging();
   // Hide before cancellation callbacks or COM work can pump messages.
   if(destroy&&!s->input.quiesce())s->inputError="drag-input-quiesce-failed";
   if(s->inputWindow){ShowWindow(s->inputWindow,SW_HIDE);if(IsWindowEnabled(s->inputWindow))EnableWindow(s->inputWindow,FALSE);}
   s->input.cancel();s->drag.cancel();s->dragHaptic={};if(active&&config.haptic)config.haptic(false,false);
   // Input cancellation/hide may never deliver an UP. Revoke visual hold state too.
   if(active&&!s->closed)send(s,{{"event","desktopHud.radialHold"},{"data",{{"active",false}}}});
   if(destroy){s->input.close();if(s->inputWindow)DestroyWindow(s->inputWindow);if(s->inputWindow&&!IsWindow(s->inputWindow))s->inputWindow=nullptr;}
   s->inputSuspended=false;if(moving&&!s->closed)interaction(s);
 }
 static bool windowMouse(State* raw,HWND hwnd,UINT message,WPARAM buttons,LPARAM coordinates,UINT32 pointerId=0){
   if(message!=WM_CAPTURECHANGED&&message!=WM_LBUTTONDOWN&&message!=WM_LBUTTONDBLCLK&&message!=WM_LBUTTONUP&&message!=WM_MOUSEMOVE)return false;
   if(!raw||!raw->owner||raw->inputSuspended||!raw->input.usesWindowMouse())return false;
   auto* owner=raw->owner;auto s=owner->current;
   if(!s||s.get()!=raw||!owner->owns(s)||s->inputWindow!=hwnd||!IsWindowVisible(hwnd)||!IsWindowVisible(s->hwnd))return true;
   constexpr UINT32 mouseId=0xFFFFFFFEu;
   const float x=static_cast<short>(LOWORD(coordinates)),y=static_cast<short>(HIWORD(coordinates));
   const auto dispatch=[&](screeninput::Phase phase){inputEvent(hwnd,{10,mouseId,PT_MOUSE,phase,x,y,phase==screeninput::Phase::Cancel},s.get());};
   const auto release=[&]{TRACKMOUSEEVENT track{sizeof(track),TME_CANCEL|TME_LEAVE,hwnd,0};TrackMouseEvent(&track);};
   if(message==WM_CAPTURECHANGED){
     if(s->mouseContact&&reinterpret_cast<HWND>(coordinates)!=hwnd){s->mouseContact=false;s->mousePointerId=0;dispatch(screeninput::Phase::Cancel);release();}return true;
   }
   if(message!=WM_LBUTTONDOWN&&message!=WM_LBUTTONDBLCLK&&message!=WM_LBUTTONUP&&message!=WM_MOUSEMOVE)return false;
   // Touch/pen use native WM_POINTER. Promoted mouse messages must
   // not produce a second DOWN/UP or a second template switch.
   if((static_cast<ULONG_PTR>(GetMessageExtraInfo())&0xFFFFFF00u)==0xFF515700u)return true;
   if(message==WM_LBUTTONDOWN||message==WM_LBUTTONDBLCLK){
     // A new remote press can follow a lost UP without an intervening MOVE.
     // Retire our previous press first; outside coordinates cannot retain it.
     if(s->mouseContact){s->mouseContact=false;s->mousePointerId=0;dispatch(screeninput::Phase::Cancel);release();}
     if(s->drag.contact()||s->radialContact||x<0||y<0||x>=s->width||y>=s->height)return true;
     dispatch(screeninput::Phase::Down);
     if(!s->drag.contact()&&!s->radialContact)return true;
     s->mouseContact=true;s->mousePointerId=pointerId;
     // A missing remote UP must never turn this background panel into a
     // desktop-wide mouse owner. Native bounded hit-testing owns every frame.
     TRACKMOUSEEVENT track{sizeof(track),TME_LEAVE,hwnd,0};
     if(!TrackMouseEvent(&track))windowMouse(raw,hwnd,WM_CAPTURECHANGED,0,0);
     return true;
   }
   if(!s->mouseContact)return true;
   if(message==WM_MOUSEMOVE&&(buttons&MK_LBUTTON)){dispatch(screeninput::Phase::Move);return true;}
   s->mouseContact=false;s->mousePointerId=0;
   dispatch(message==WM_LBUTTONUP?screeninput::Phase::Up:screeninput::Phase::Cancel);
   release();return true;
 }
 static LRESULT CALLBACK inputProc(HWND h,UINT m,WPARAM w,LPARAM l){
   auto* s=reinterpret_cast<State*>(GetWindowLongPtrW(h,GWLP_USERDATA));
   if(m==WM_NCCREATE){s=static_cast<State*>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams);SetWindowLongPtrW(h,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(s));}
   // The shell may hide/cancel the bounded input HWND independently of the
   // display. Withdraw only that contact owner; never reset desktop input.
   if((m==WM_CANCELMODE||(m==WM_SHOWWINDOW&&!w))&&s&&s->owner&&s->owner->current.get()==s){s->owner->stopInteraction(s->owner->current);return 0;}
   // NOACTIVATE prevents ordinary click activation, but a shell/programmatic
   // activation can still select this HWND. It is never a keyboard owner:
   // withdraw the bounded input before default processing can retain focus.
   // The next normal refresh may show it again with the existing no-activate
   // placement; do not activate/attach another process or synthesize input.
   if((m==WM_SETFOCUS||(m==WM_ACTIVATE&&LOWORD(w)!=WA_INACTIVE))&&s&&s->owner&&s->owner->current.get()==s){
     // Hiding/clearing during WM_SETFOCUS may precede Windows committing its
     // new focus HWND. Retire this exact input HWND so that in-flight assignment
     // cannot leave a hidden keyboard owner. The display/controller stay alive.
     auto state=s->owner->current;state->owner->stopInteraction(state,true);
     return 0;
   }
   if(m==WM_DESTROY&&s&&s->inputWindow==h&&!s->inputSuspended&&s->owner&&s->owner->current.get()==s){
     auto* owner=s->owner;auto state=owner->current;s->inputWindow=nullptr;
     SetWindowLongPtrW(h,GWLP_USERDATA,0);
     owner->failInteraction(state,"drag-input-window-destroyed");return 0;
   }
   if(m==WM_NCDESTROY)SetWindowLongPtrW(h,GWLP_USERDATA,0);
   // Keep the input footprint bounded at the native mutation boundary, even
   // between data refreshes (shell/DPI/remote window changes are independent).
   if(m==WM_WINDOWPOSCHANGING&&l&&s&&!s->inputSuspended&&s->owner&&s->owner->current.get()==s&&s->inputWindow==h){
     auto* pos=reinterpret_cast<WINDOWPOS*>(l);
     if(!(pos->flags&SWP_NOMOVE)){pos->x=s->panel.left;pos->y=s->panel.top;}
     if(!(pos->flags&SWP_NOSIZE)){pos->cx=s->panel.right-s->panel.left;pos->cy=s->panel.bottom-s->panel.top;}
   }
   if(m==WM_WINDOWPOSCHANGED&&s&&!s->inputSuspended&&s->owner&&s->owner->current.get()==s&&s->inputWindow==h){
     RECT actual{};
     // SWP_NOSENDCHANGING and a downstream WndProc can bypass the pre-guard.
     // Withdraw synchronously; do not wait for the next telemetry frame.
     if(!GetWindowRect(h,&actual)||!EqualRect(&actual,&s->panel)){
       auto state=s->owner->current;s->owner->failInteraction(state,"drag-input-placement-failed");return 0;
     }
   }
   if(m==WM_MOUSEACTIVATE)return MA_NOACTIVATE;if(m==WM_POINTERACTIVATE)return PA_NOACTIVATE;
   if(m==WM_TOUCHHITTESTING){
     const auto* input=reinterpret_cast<const TOUCH_HIT_TESTING_INPUT*>(l);RECT actual{};
     // A fingertip ellipse can overlap the panel while the touch POINT is
     // outside it. Reject during target selection, not after consuming DOWN.
     if(!input||!s||s->inputSuspended||!s->owner||s->owner->current.get()!=s||
        !s->input.active()||!IsWindowVisible(h)||!IsWindowVisible(s->hwnd)||!GetWindowRect(h,&actual)||
        !PtInRect(&actual,input->point)||!PtInRect(&s->panel,input->point))return hudinput::rejectTouchHitTest(l);
     return DefWindowProcW(h,m,w,l);
   }
   if(windowMouse(s,h,m,w,l))return 0;
   if(m==WM_MOUSELEAVE){
     // Window movement can queue a stale LEAVE. Keep a drag only while the
     // physical cursor is still over its current bounded input rectangle.
     if(s&&s->mouseContact){POINT point{};RECT rect{};
       // LEAVE consumes the one-shot registration even if the HWND has
       // already followed the cursor back under the current contact.
       TRACKMOUSEEVENT tracking{sizeof(tracking),TME_LEAVE,h,0};
       if(!GetCursorPos(&point)||!GetWindowRect(h,&rect)||!PtInRect(&rect,point)||WindowFromPoint(point)!=h||!TrackMouseEvent(&tracking))
         windowMouse(s,h,WM_CAPTURECHANGED,0,0);
     }return 0;
   }
   if(m==WM_POINTERCAPTURECHANGED){
     if(s&&s->owner&&s->owner->current.get()==s){
       if(s->mouseContact&&s->mousePointerId==GET_POINTERID_WPARAM(w))windowMouse(s,h,WM_CAPTURECHANGED,0,l);
       else if(s->touchContact&&s->touchPointerId==GET_POINTERID_WPARAM(w)){
         // Cancellation owns no coordinates. During fullscreen/DPI changes the
         // old client transform may already be gone; withdraw before any callback.
         s->owner->stopInteraction(s->owner->current);
       }
     }return 0;
   }
   if(m==WM_POINTERDOWN||m==WM_POINTERUPDATE||m==WM_POINTERUP){
     if(!s||!s->owner||s->inputSuspended)return 0;
     const auto pointerId=GET_POINTERID_WPARAM(w);
     const auto cancelUnreadableContact=[&]{
       // UP/UPDATE can outlive its native pointer metadata. Retire only this
       // known contact; never strand a drag or cancel a different pointer.
       const auto state=s->owner->current;
       if(state.get()==s&&s->inputWindow==h&&s->touchContact&&s->touchPointerId==pointerId)s->owner->stopInteraction(state);
     };
     POINTER_INFO pointer{};if(!GetPointerInfo(pointerId,&pointer)){cancelUnreadableContact();return 0;}
     if(pointer.pointerType==PT_MOUSE){
       // Use Windows' legacy mouse compatibility path. Handling PT_MOUSE as a
       // pointer gives it implicit capture even when GetCapture() is null.
       // The legacy consumer below never calls SetCapture.
       return DefWindowProcW(h,m,w,l);
     }else if(pointer.pointerType==PT_TOUCH||pointer.pointerType==PT_PEN){
       const bool cancelled=(pointer.pointerFlags&POINTER_FLAG_CANCELED)!=0;
       // Native cancellation/hover is terminal even if the matching UP was
       // dropped. Do not query a retiring coordinate frame to release ownership.
       if(cancelled||(m==WM_POINTERUPDATE&&!(pointer.pointerFlags&POINTER_FLAG_INCONTACT))){cancelUnreadableContact();return 0;}
       POINT point=pointer.ptPixelLocation;if(!ScreenToClient(h,&point)){cancelUnreadableContact();return 0;}
       if(m==WM_POINTERDOWN){
         // One pointer ID cannot represent two simultaneous contacts. A fresh
         // DOWN for our held ID proves the previous UP was lost, unlike a second
         // finger which must never replace the admitted owner.
         if(s->touchContact&&s->touchPointerId==pointerId){
           auto* owner=s->owner;const auto state=owner->current;
           owner->stopInteraction(state);
           if(!owner->owns(state)||state->inputWindow!=h)return 0;
           owner->syncInteraction(state);
           if(!owner->owns(state)||state->inputWindow!=h||!IsWindowVisible(h))return 0;
         }
         if(s->touchContact||s->mouseContact||point.x<0||point.y<0||point.x>=s->width||point.y>=s->height)return 0;
         s->touchContact=true;s->touchPointerId=pointer.pointerId;s->touchType=pointer.pointerType;
       }else if(!s->touchContact||s->touchPointerId!=pointer.pointerId)return 0;
       const auto phase=cancelled?screeninput::Phase::Cancel:m==WM_POINTERDOWN?screeninput::Phase::Down:m==WM_POINTERUP?screeninput::Phase::Up:screeninput::Phase::Move;
       if(phase==screeninput::Phase::Up||cancelled)s->touchContact=false;
       inputEvent(h,{10,pointer.pointerId,pointer.pointerType,phase,(float)point.x,(float)point.y,cancelled,pointer.dwTime,true},s);
     }
     return 0; // Never promote a handled pointer into a second click.
   }
   if(m==WM_ERASEBKGND)return 1;if(m==WM_PAINT){PAINTSTRUCT p;BeginPaint(h,&p);EndPaint(h,&p);return 0;}
   return DefWindowProcW(h,m,w,l);
 }
 static void inputEvent(HWND source,const screeninput::Event& e,void* context){
   if(e.type!=PT_TOUCH&&e.type!=PT_PEN&&e.type!=PT_MOUSE)return;
   auto* raw=static_cast<State*>(context);if(!raw||raw->inputSuspended||!raw->owner)return;
   auto* owner=raw->owner;auto s=owner->current;if(!s||s.get()!=raw||!owner->owns(s)||!IsWindowVisible(s->hwnd)||!s->inputWindow||source!=s->inputWindow||!IsWindowVisible(s->inputWindow))return;
   if(!s->armed||!owner->framePowerPermits(*s)){
     owner->holdFrameForPower(s.get());
     return;
   }
   POINT p{(LONG)std::lround(e.x),(LONG)std::lround(e.y)};
   if(!ClientToScreen(s->inputWindow,&p)){owner->stopInteraction(s);return;}
   if(e.phase==screeninput::Phase::Down&&(e.x<0||e.y<0||e.x>=s->width||e.y>=s->height))return;
   const auto tick=GetTickCount64();const auto at=huddrag::sourceEventTick(tick,e.sourceTime,e.timeKnown);bool cancelled=e.cancelled||e.phase==screeninput::Phase::Cancel;
   const bool scoped=bool(owner->config.captureInteractionPower);
   const bool down=e.phase==screeninput::Phase::Down,up=e.phase==screeninput::Phase::Up;
   const Json interactionPower=scoped&&(down||up)?owner->config.captureInteractionPower():Json{};
   if(scoped&&down&&!samePlacementPower(interactionPower,interactionPower))return;
   const bool wheelHold=owner->config.radialSummon&&owner->config.radialHoldEnabled&&owner->config.radialHoldEnabled();
   if(wheelHold&&e.phase==screeninput::Phase::Down&&!s->radialContact){s->radialContact=true;s->radialArmed=false;s->radialContactId=e.id;s->radialDownAt=at;s->radialDown=p;
     s->radialContactPower=interactionPower;
     owner->send(s,{{"event","desktopHud.radialHold"},{"data",{{"active",true},{"duration",owner->config.radialHoldDuration?owner->config.radialHoldDuration():650}}}});
   }
   if(s->radialContact&&e.id==s->radialContactId&&(cancelled||std::hypot(double(p.x-s->radialDown.x),double(p.y-s->radialDown.y))>=7)){s->radialContact=false;s->radialArmed=false;KillTimer(s->hwnd,holdTimer);owner->send(s,{{"event","desktopHud.radialHold"},{"data",{{"active",false}}}});}
   // A second contact cannot finish or replace the monitor hold owner.
   if(s->radialContact&&e.id!=s->radialContactId)return;
   if(down){if(s->drag.begin(e.id,e.type==PT_TOUCH||e.type==PT_PEN,p.x,p.y,s->panel.left,s->panel.top,at)){
     if(scoped&&!samePlacementPower(s->placementTapPower,interactionPower))s->drag.forgetTap();
     s->placementPower=interactionPower;
     s->placementStartSeq=s->seq;
     if(wheelHold)SetTimer(s->hwnd,holdTimer,owner->config.radialHoldDuration?owner->config.radialHoldDuration():650,nullptr);s->dragHaptic.begin((float)p.x,(float)p.y,s->width,s->height,at);if(e.type!=PT_MOUSE&&owner->config.haptic)owner->config.haptic(true,true);
   }else if(wheelHold&&s->radialContact)SetTimer(s->hwnd,holdTimer,owner->config.radialHoldDuration?owner->config.radialHoldDuration():650,nullptr);return;}
   if(e.phase==screeninput::Phase::Move&&!cancelled){
     const auto a=s->placementArea;auto r=s->drag.move(e.id,p.x,p.y,a.left,a.top,a.right-a.left-s->width,a.bottom-a.top-s->height,s->width,s->height);
     if(r.started)KillTimer(s->hwnd,holdTimer);
     if(e.type!=PT_MOUSE&&r.moved&&s->dragHaptic.move((float)p.x,(float)p.y,at)&&owner->config.haptic)owner->config.haptic(true,true);
     if(r.moved){owner->refresh(s);owner->interaction(s);}return;
   }
   if(wheelHold&&s->radialContact&&e.id==s->radialContactId&&up&&!cancelled&&(!scoped||samePlacementPower(s->radialContactPower,interactionPower))&&at>=s->radialDownAt&&at-s->radialDownAt>=(owner->config.radialHoldDuration?owner->config.radialHoldDuration():650)){
     s->radialContact=false;s->radialArmed=false;KillTimer(s->hwnd,holdTimer);s->drag.cancel();s->placementPower=nullptr;s->placementTapPower=nullptr;s->radialContactPower=nullptr;owner->send(s,{{"event","desktopHud.radialHold"},{"data",{{"active",false}}}});if(owner->config.haptic)owner->config.haptic(false,false);
     if(owner->owns(s)&&s->armed&&owner->framePowerPermits(*s)&&(!scoped||samePlacementPower(interactionPower,owner->config.captureInteractionPower())))
       owner->config.radialSummon(s->panel.left+(s->panel.right-s->panel.left)/2,s->panel.top+(s->panel.bottom-s->panel.top)/2);
     return;
   }
   s->radialContact=false;s->radialArmed=false;s->radialContactPower=nullptr;owner->send(s,{{"event","desktopHud.radialHold"},{"data",{{"active",false}}}});
   if(scoped&&up&&!samePlacementPower(s->placementPower,interactionPower))cancelled=true;
   const auto a=s->placementArea;
   auto r=s->drag.release(e.id,p.x,p.y,at,cancelled,GetDoubleClickTime(),
     a.left,a.top,a.right-a.left,a.bottom-a.top,s->width,s->height);
   if(!s->drag.contact())KillTimer(s->hwnd,holdTimer);
   if(r.switchTemplate&&owner->owns(s)&&s->armed&&!owner->radialSuspended&&IsWindowVisible(s->hwnd)){
     const bool targetB=s->activeTemplate=="A";
     if(owner->config.notify){
       Json event=scoped?owner->config.captureInteractionPower():Json::object();
       const auto proposal=(!scoped||samePlacementPower(s->placementPower,event))?s->templateGesture.issue(targetB,s->templateRevision,wallNow(),GetTickCount64()):0;
       if(proposal){
         if(owner->config.captureTemplateCue)s->templateGesture.cue=owner->config.captureTemplateCue(event);
         // The frame that started the first tap also owns the double tap.
         event.update(Json{{"id",s->id},{"nonce",s->nonce},{"seq",s->placementTapStartSeq},
           {"sourceTemplate",s->activeTemplate},{"sourceRevision",s->templateRevision},{"template",targetB?"B":"A"},{"revision",proposal}});
         owner->config.notify("desktopHud.template",event);
       }
     }
   }

   if(r.commit)owner->finishPlacement(s);
   if(r.ended){
     owner->interaction(s);owner->refresh(s);
     if(owner->config.dragEnded&&owner->owns(s)){
       try{
         const auto& area=s->placementArea;
         owner->config.dragEnded({{"id",s->id},{"seq",s->seq},{"cancelled",cancelled},{"proposed",r.commit&&s->drag.unsettled()},
           {"workWidth",area.right-area.left},{"workHeight",area.bottom-area.top},{"panelWidth",s->width},{"panelHeight",s->height},
           {"rightGap",area.right-s->panel.right},{"bottomGap",area.bottom-s->panel.bottom},{"crosshair",s->crosshair},
           {"placement",placement(*s)},{"windowDpi",GetDpiForWindow(s->hwnd)}});
       }catch(...){/* A diagnostic must not interrupt release. */}
     }
   }
   if(!s->drag.contact()){
     s->placementTapPower=cancelled?Json{}:std::move(s->placementPower);
     s->placementTapStartSeq=s->placementStartSeq;
     s->placementPower=nullptr;s->dragHaptic={};
     if(owner->config.haptic)owner->config.haptic(false,false);
   }
 }
 void failInteraction(const std::shared_ptr<State>& s,const std::string& reason){
   s->templateGesture.withdraw();
   s->inputError=reason;s->inputRecovery.failed();stopInteraction(s,true);
   if(config.notify){Json value={{"id",s->id},{"nonce",s->nonce},{"reason",reason},{"attempts",s->inputRecovery.failures()}};
     if(s->inputWithdrawal.is_object()){try{value["inputWithdrawal"]=s->inputWithdrawal;}catch(...){}}
     config.notify("desktopHud.inputUnavailable",value);
   }
 }
 void syncInteraction(const std::shared_ptr<State>& s){
   if(s->notice||!config.inputRuntime||!s->inputRecovery.available())return;
   // A locked aiming overlay must pass clicks through the panel as well as
   // the crosshair, even when monitor long-press is configured for the wheel.
   if(s->drag.position.locked&&(s->crosshair||!(config.radialHoldEnabled&&config.radialHoldEnabled()))){stopInteraction(s);return;}
   if(!s->inputWindow){
     WNDCLASSW c{};c.hInstance=GetModuleHandleW(nullptr);c.lpfnWndProc=inputProc;c.lpszClassName=L"YMCC_MonitorDragInput";
     if(!RegisterClassW(&c)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS){failInteraction(s,"drag-class-unavailable");return;}
     s->inputWindow=CreateWindowExW(WS_EX_TOPMOST|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_NOREDIRECTIONBITMAP,c.lpszClassName,L"",WS_POPUP,
       s->panel.left,s->panel.top,s->width,s->height,nullptr,nullptr,c.hInstance,s.get());
     if(!s->inputWindow){failInteraction(s,"drag-window-unavailable");return;}
     if(!s->input.attach(s->inputWindow)){failInteraction(s,"drag-input-unavailable-"+std::to_string((long)s->input.error));return;}
   }
   // Native pointer/mouse coordinates belong to the current HWND frame.
   // Follow the contact without capturing the desktop or creating an input site.
   const HWND inputWindow=s->inputWindow;
   RECT before{};GetWindowRect(s->inputWindow,&before);
   const bool size=before.right-before.left!=s->width||before.bottom-before.top!=s->height;
   if(before.left!=s->panel.left||before.top!=s->panel.top||size||!IsWindowVisible(s->inputWindow)){
     if(!SetWindowPos(s->inputWindow,HWND_TOPMOST,s->panel.left,s->panel.top,s->width,s->height,SWP_NOACTIVATE|SWP_SHOWWINDOW)){
       failInteraction(s,"drag-input-placement-failed");return;
     }
     if(s->inputWindow!=inputWindow)return; // Native placement callback already withdrew it.
     RECT applied{};if(!GetWindowRect(s->inputWindow,&applied)||!EqualRect(&applied,&s->panel)){
       failInteraction(s,"drag-input-placement-failed");return;
     }
   }else if(GetWindow(s->hwnd,GW_HWNDPREV)!=s->inputWindow&&
       !SetWindowPos(s->inputWindow,HWND_TOPMOST,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE)){
     failInteraction(s,"drag-input-placement-failed");return;
   }
   if(s->inputWindow!=inputWindow)return;
   // No COM dispatcher drain or independent input callbacks in the monitor path.
   const bool inputReady=s->input.ensureMousePass();
   if(s->inputWindow!=inputWindow)return;
   if(!inputReady){failInteraction(s,"drag-input-repair-failed");return;}
   // A layered upload may also change native window geometry. Verify the
   // final input rectangle after all native work, before returning to input.
   RECT finalRect{};if(!GetWindowRect(s->inputWindow,&finalRect)||!EqualRect(&finalRect,&s->panel))failInteraction(s,"drag-input-placement-failed");
 }
 void refresh(const std::shared_ptr<State>& s,bool raise=false){
   if(!pendingCurrent(s))return;
   const auto sequence=s->seq;
   const auto placementCurrent=[&] {
     if(!pendingCurrent(s)||s->seq!=sequence)return false;
     if(framePowerPermits(*s)&&(!s->notice||!s->armed||requestCurrent(s->noticeFrameOwner)))return true;
     holdFrameForPower(s.get());
     return false;
   };
   if(!placementCurrent())return;
   if(radialSuspended){stopInteraction(s);if(!radialHideAt||GetTickCount64()>=radialHideAt)hideOutput(s.get());return;}
   // Revalidate before showing/raising, including returning-game and data events.
   // Fail closed: an invalid display HWND may not become an input blocker.
   if(!hudinput::ensureDisplayTree(s->hwnd)){s->armed=false;s->reason="input-transparency-lost";hideOutput(s.get());emit(s,"desktopHud.unavailable");return;}
   // Conditional denial owns all three surfaces even during layout warmup.
   // A hidden top-level HWND alone cannot prove its WebView/input tree is idle.
   const HWND foreground=GetForegroundWindow();
   if(!policyPermits(*s,foreground)){
     hideOutput(s.get());
     s->reason=s->visibility==hudvisibility::Mode::GameRunning?"waiting-game":"waiting-game-focus";
     if(!pendingCurrent(s))return;
     if(!s->policyWaiting&&(!s->pendingOwner||s->ready&&s->armed)){s->policyWaiting=true;++s->visibilityRevision;emit(s,"desktopHud.prepared");s->pendingOwner={};}
     return;
   }
   RECT screen{},work{};
   bool screenKnown=false;
   if(s->ready){
     Viewport viewport;
     screenKnown=readViewport(*s,screen,work,viewport);
     const bool changed=s->lastViewport!=viewport;
     // A lost viewport normally cannot be remeasured until the next resize.
     // Retry once on a newer visible frame, never on a same-frame refresh.
     if(changed||(!s->layout&&s->armed&&s->viewportRetrySeq&&sequence>s->viewportRetrySeq)){
       s->viewportRetrySeq=changed&&!s->notice&&s->armed?sequence:0;
       auto data=viewport.message();s->lastViewport=viewport;s->layout=false;hideOutput(s.get(),!s->armed);
       if(!placementCurrent())return;
       send(s,{{"event","desktopHud.viewport"},{"data",std::move(data)}});return;
     }
   }
   // Freeze display geometry for this layout pass. After moving the HWND,
   // displayPlacementMatches still checks the live screen/placement for input.
   RECT r=s->global?work:RECT{};
   const bool positioned=s->ready&&s->armed&&s->expires>wallNow()&&
     (s->global ? screenKnown&&r.right>r.left&&r.bottom>r.top : clientArea(*s,r))&&
     (s->global||foreground==s->target->window||GetAncestor(foreground,GA_ROOT)==s->target->window);
   if(!positioned||!s->layout){hideOutput(s.get(),!s->ready||!s->armed||s->expires<=wallNow(),positioned&&!s->layout);return;}
   const bool resumed=s->policyWaiting;s->policyWaiting=false;s->reason="active";
   const auto area=[](const RECT& v){return hudplacement::Area{static_cast<int>(v.left),static_cast<int>(v.top),static_cast<int>(v.right),static_cast<int>(v.bottom)};};
   auto p=hudplacement::place(area(r),area(r),!s->global,s->width,s->height,s->position);
   if(s->global&&!s->notice&&!s->drag.position.placed){
     // Only the unplaced dedicated top-center preset bypasses the summon margin.
     if(s->classicTopPreset&&s->position==5)p.y=p.area.top;
     else {RECT reserved{};if(summonArea(reserved))p=hudplacement::avoidInitialOverlap(p,area(reserved),s->width,s->height);}
   }
   s->placementArea={p.area.left,p.area.top,p.area.right,p.area.bottom};
   if(s->drag.position.placed){
     p.x=p.area.left+huddrag::placedAxis(s->drag.position.x,p.area.right-p.area.left,s->width);
     p.y=p.area.top+huddrag::placedAxis(s->drag.position.y,p.area.bottom-p.area.top,s->height);
   }
   const bool panelChanged=s->panel.left!=p.x||s->panel.top!=p.y||s->panel.right!=p.x+s->width||s->panel.bottom!=p.y+s->height;
   s->panel={p.x,p.y,p.x+s->width,p.y+s->height};
   int outputWidth=s->width,outputHeight=s->height;
   if(s->crosshair){
     // Use the same monitor snapshot for the viewport receipt and crosshair placement.
     if(!screenKnown&&!screenRects(*s,screen,work))return;
     // Use rcMonitor, never rcWork: taskbar insets cannot move the aiming point.
     p.area=area(screen);p.x=screen.left;p.y=screen.top;p.fits=hudplacement::fits(area(work),s->width,s->height);
     outputWidth=screen.right-screen.left;outputHeight=screen.bottom-screen.top;
   }
   // One remeasure on the current work area before retiring the carrier.
   // Never acknowledge a clipped panel or loop on a genuinely invalid size.
   if(!p.fits&&s->global&&!s->notice&&s->lastViewport&&s->lastViewport->available&&!s->fitRetried){
     s->fitRetried=true;s->layout=false;s->viewportRetrySeq=sequence;hideOutput(s.get(),false);
     auto retry=s->lastViewport->message();retry["fitRetry"]=true;
     if(placementCurrent())send(s,{{"event","desktopHud.viewport"},{"data",std::move(retry)}});
     return;
   }
   if(p.fits)s->fitRetried=false;
   if(!p.fits){s->reason=s->global?"content-exceeds-global-viewport":"content-exceeds-game-window";hideOutput(s.get());emit(s,"desktopHud.unavailable");return;}
   RECT old{};GetWindowRect(s->hwnd,&old);
   const bool wasHidden=!IsWindowVisible(s->hwnd);
   const bool geometryChanged=wasHidden||old.left!=p.x||old.top!=p.y||old.right-old.left!=outputWidth||old.bottom-old.top!=outputHeight;
   if(s->crosshair&&!s->notice&&!s->drag.position.placed&&(panelChanged||geometryChanged))interaction(s);
   if(!placementCurrent())return;
   // WGC can leave the game focused below a separate topmost output.
   // Probe at most once per admitted HUD frame, never per drag/location event.
   HWND coveringOutput=nullptr;
   if(!geometryChanged&&!raise&&s->global&&!s->notice&&config.coveringLosslessOutput&&s->losslessCheckSeq!=sequence){
     s->losslessCheckSeq=sequence;
     coveringOutput=config.coveringLosslessOutput(s->hwnd,foreground);
     if(!placementCurrent()||GetForegroundWindow()!=foreground)return;
   }
   if(geometryChanged){
     SetWindowPos(s->hwnd,HWND_TOPMOST,p.x,p.y,outputWidth,outputHeight,SWP_NOACTIVATE|SWP_SHOWWINDOW);
     if(!placementCurrent())return;
     if(s->controller){
       s->controller->put_IsVisible(TRUE);
       if(!placementCurrent())return;
       s->controller->NotifyParentWindowPositionChanged();
       if(!placementCurrent())return;
     }
     if(s->device)s->device->Commit();
   }else if(coveringOutput||hudplacement::needsRaise(s->global,raise,!raise&&s->global&&hudstack::foregroundOccludes(s->hwnd,foreground))){
     // A returning borderless game can promote itself AFTER the foreground
     // event. Repair on that event or a confirmed overlap in the existing
     // data cadence; never raise an already-front HUD or steal game input.
     // Only the ordinary placement path has proved actual window overlap.
     // Event-only raises are not evidence that the display was covered.
     const bool record=!raise&&!s->notice&&config.stackRepair;
     const bool topmost=record&&(GetWindowLongPtrW(s->hwnd,GWL_EXSTYLE)&WS_EX_TOPMOST);
     const bool raised=hudstack::raise(s->hwnd);
     if(record){
       const auto error=raised?ERROR_SUCCESS:GetLastError();
       if(!placementCurrent())return;
       const bool changed=GetForegroundWindow()!=foreground;
       const bool covered=raised&&!changed&&hudstack::foregroundOccludes(s->hwnd,coveringOutput?coveringOutput:foreground);
       // Once per outcome and original style, reset on the shared sleep hold.
       const unsigned result=!raised?0u:changed?1u:covered?2u:3u;
       const unsigned bit=1u<<(result+(topmost?4u:0u)+(coveringOutput?8u:0u));
       if(!(s->stackReceipts&bit)){
         s->stackReceipts|=bit;
         try{config.stackRepair({{"id",s->id},{"seq",sequence},{"wasTopmost",topmost},{"cover",coveringOutput?"lossless-output":"foreground"},
           {"result",!raised?"raise-failed":changed?"foreground-changed":covered?"still-covered":"no-longer-detected"},
           {"win32Error",error}});}catch(...){/* Diagnostics cannot interrupt placement. */}
       }
     }
   }
   if(!placementCurrent())return;
   // SetWindowRgn also synchronously sends WM_WINDOWPOSCHANGED. Update the
   // display HWND first so its unchanged mismatch guard observes committed
   // geometry, rather than cancelling the drag against the previous frame.
   if(!s->notice&&(panelChanged||geometryChanged)){
     const RECT output{p.x,p.y,p.x+outputWidth,p.y+outputHeight};
     if(!hudinput::constrainDisplayRegion(s->hwnd,output,s->panel,s->crosshair)){
       s->reason="display-region-unavailable";hideOutput(s.get());emit(s,"desktopHud.unavailable");return;
     }
   }
   // A rejected or altered display placement must not leave a live input
   // panel at coordinates where the rendered monitor no longer exists.
   if(!displayPlacementMatches(*s)){
     s->reason="display-placement-failed";hideOutput(s.get());emit(s,"desktopHud.unavailable");return;
   }
   if(!placementCurrent())return;
   syncInteraction(s);
   if(!placementCurrent())return;
   // The renderer's layout receipt and native window events can reach this
   // point without a new parent data IPC. Share the actual presentation edge.
   // A retained HWND can reappear after sleep without a game-policy transition.
   // Let its existing paint receipt invalidate pre-hide visibility checks.
   const bool redisplayed=wasHidden&&!resumed&&!s->notice&&s->paintedSeq!=0;
   if((config.visibleFramePlaced||config.windowShown||redisplayed)&&IsWindowVisible(s->hwnd)){
     if(redisplayed)++s->visibilityRevision;
     if(!s->shownReported&&!s->notice&&config.windowShown){
       s->shownReported=true;
       try{
         Json shown={{"id",s->id},{"seq",s->seq},{"visible",true},{"crosshair",s->crosshair},{"shownUtcMs",wallNow()},
           {"fitScale",s->fitScale},{"panelWidth",s->width},{"panelHeight",s->height},{"windowDpi",GetDpiForWindow(s->hwnd)}};
         if(s->lastViewport)shown["viewport"]=s->lastViewport->message();
         config.windowShown(shown);
       }
       catch(...){/* Diagnostic failures must not interrupt presentation. */}
       if(!placementCurrent())return;
     }
     if(config.visibleFramePlaced)config.visibleFramePlaced(s->hwnd);
   }
   if(!placementCurrent())return;
   if(resumed&&IsWindowVisible(s->hwnd)){++s->visibilityRevision;emit(s,"desktopHud.visibility");}
 }
 void send(const std::shared_ptr<State>& s,const Json& value){
   if((s->pendingOwner&&!pendingCurrent(s))||s->closed)return;
#if defined(YMCC_RADIAL_NATIVE_TEST) || defined(YMCC_MONITOR_NOTICE_NATIVE_TEST)
   if(!s->view&&testRendererMessage)testRendererMessage(value);
#endif
   if(s->view)s->view->PostWebMessageAsJson(wide(value.dump()).c_str());
 }
 bool admitted(const State& s,const Json& a){return a.is_object()&&a.value("hudId",0)==s.id&&a.value("nonce",std::string{})==s.nonce;}
 void receive(const std::shared_ptr<State>& s,ICoreWebView2WebMessageReceivedEventArgs* args){
   if(!pendingCurrent(s)||!args)return;LPWSTR raw=nullptr,source=nullptr;
   if(FAILED(args->get_Source(&source))||!source)return;
   const bool same=std::wstring(source)==wide(s->url);CoTaskMemFree(source);if(!same)return;
   if(FAILED(args->get_WebMessageAsJson(&raw))||!raw)return;
   std::wstring text(raw);CoTaskMemFree(raw);if(text.size()>65536)return;
   Json response;
   try{
     const Json req=Json::parse(utf8(text));response["id"]=req.value("id",-1);const auto cmd=req.value("cmd",std::string{});const auto a=req.value("args",Json::object());
     if(!admitted(*s,a))throw std::runtime_error("HUD renderer ownership denied");
     if(!pendingCurrent(s))return;
     if(cmd=="desktopHud.ready"){
       s->ready=true;s->reason="renderer-ready";RECT r{};clientArea(*s,r);if(s->notice){s->crosshair=true;KillTimer(s->hwnd,leaseTimer);}
       const auto viewport=readViewport(*s);
       response["result"]=viewport.message();s->lastViewport=viewport;
       if(s->notice){if(!pendingCurrent(s))return;s->pendingOwner={};}
       emit(s,"desktopHud.ready");
     }else if(cmd=="desktopHud.layout"){
       const double w=a.value("width",0.0),h=a.value("height",0.0);const int p=a.value("position",1);
       if(!std::isfinite(w)||!std::isfinite(h)||w<=0||h<=0||w>16384||h>16384||p<1||p>6)throw std::runtime_error("Invalid HUD layout");
       const auto layoutSeq=a.value("seq",0ULL);
       // A ResizeObserver callback can race a newer source/appearance frame.
       // Ignore an OLD layout; it is not a renderer failure or a reason to
       // destroy a valid HWND while changing from bar back to corner.
       if(layoutSeq<s->seq){response["result"]=true;send(s,response);return;}
       if(layoutSeq!=s->seq||!s->seq)throw std::runtime_error("Invalid layout receipt");
       if(!s->notice&&config.readFramePower&&(!framePowerPermits(*s)||s->powerLayoutPending)){
         holdFrameForPower(s.get());response["result"]=true;send(s,response);return;
       }
       s->viewportRetrySeq=0;
       const auto fit=a.value("fitScale",1.0);
       s->fitScale=fit>0&&fit<=1?fit:1;
       s->width=(int)std::ceil(w);s->height=(int)std::ceil(h);s->position=p;s->layout=true;refresh(s);response["result"]=true;
       if(pendingCurrent(s)&&IsWindowVisible(s->hwnd)&&s->paintedSeq!=s->seq){s->paintedSeq=s->seq;emit(s,"desktopHud.painted");s->pendingOwner={};}
     }else if(cmd=="desktopHud.close"){
       response["result"]=true;send(s,response);retireFromRenderer(s);return;
     }else throw std::runtime_error("Desktop HUD is display-only; command denied");
   }catch(const std::exception& e){response["error"]=e.what();}
   send(s,response);
 }
 static void observed(void* context,DWORD event,HWND hwnd,HWND foreground,HWND root) noexcept {
   auto* owner=static_cast<Carrier*>(context);const auto& s=owner->current;
   if(!s||!s->hwnd||s->closed) return;
   const bool related=s->global?(hwnd==foreground||hwnd==root):hwnd==s->target->window;
   // Unrelated location changes need no child-window queries.
   if(!related&&event!=EVENT_SYSTEM_FOREGROUND)return;
   const bool ownHud=hwnd==s->hwnd||IsChild(s->hwnd,hwnd)||hwnd==s->inputWindow||(s->inputWindow&&IsChild(s->inputWindow,hwnd));
   if(!hudplacement::relevant(ownHud,event==EVENT_SYSTEM_FOREGROUND,related))return;
   s->queuedRaise=s->queuedRaise||hudstack::raiseEvent(event);
   if(!s->queued){s->queued=true;if(!PostMessageW(s->hwnd,updateMessage,0,0))s->queued=false;}
 }
 static LRESULT CALLBACK proc(HWND hwnd,UINT msg,WPARAM w,LPARAM l){
   auto* s=reinterpret_cast<State*>(GetWindowLongPtrW(hwnd,GWLP_USERDATA));
   if(msg==WM_NCCREATE){s=reinterpret_cast<State*>(reinterpret_cast<CREATESTRUCTW*>(l)->lpCreateParams);SetWindowLongPtrW(hwnd,GWLP_USERDATA,reinterpret_cast<LONG_PTR>(s));}
   if(s){
     if(msg==WM_PARENTNOTIFY&&LOWORD(w)==WM_CREATE){
       // WebView helper creation is independent of the sensor/frame cadence.
       // Protect it before a resident display can expose another input HWND.
       if(!hudinput::protectDisplayChild(hwnd,reinterpret_cast<HWND>(l))){
         hideOutput(s);s->armed=false;s->reason="display-child-input-isolation-lost";
       }
     }
     if(msg==WM_TIMER&&w==holdTimer){KillTimer(hwnd,holdTimer);if(s->owner&&s->owner->current.get()==s){auto* owner=s->owner;
       if(!s->armed||!owner->framePowerPermits(*s)){
         const auto held=owner->current;
         owner->holdFrameForPower(held.get());
         return 0;
       }
       if(s->radialContact&&owner->config.radialHoldEnabled&&owner->config.radialHoldEnabled()){
         if(owner->config.captureInteractionPower&&!samePlacementPower(s->radialContactPower,owner->config.captureInteractionPower())){
           owner->stopInteraction(owner->current);owner->refresh(owner->current);return 0;
         }
         const auto duration=owner->config.radialHoldDuration?owner->config.radialHoldDuration():650;
         const auto elapsed=GetTickCount64()-s->radialDownAt;
         if(elapsed<duration){SetTimer(hwnd,holdTimer,(UINT)(duration-elapsed),nullptr);return 0;}
         // Reaching the threshold only arms this contact. The matching UP
         // owns the summon; movement, cancellation and hide can still revoke it.
         if(!s->radialArmed){s->radialArmed=true;owner->send(owner->current,{{"event","desktopHud.radialHold"},{"data",{{"active",true},{"ready",true},{"duration",duration}}}});}
       }}
       return 0;}
     if(msg==WM_SHOWWINDOW&&!w&&s->owner&&s->owner->current.get()==s){if(s->layout)s->templateGesture.withdraw();suspendRenderer(s);s->owner->stopInteraction(s->owner->current);}
     if(msg==WM_WINDOWPOSCHANGED&&s->ready&&s->layout&&!s->closed&&s->inputWindow&&IsWindowVisible(s->inputWindow)&&s->owner&&s->owner->current.get()==s&&!displayPlacementMatches(*s)){
       // Display and input are independent top-level HWNDs. An external move
       // invalidates the old hit region immediately, even between data frames.
       s->owner->stopInteraction(s->owner->current);
     }
     if(msg==WM_DISPLAYCHANGE||msg==WM_DPICHANGED||msg==WM_SETTINGCHANGE){if(s->owner&&s->owner->current.get()==s)s->owner->refresh(s->owner->current,true);return 0;}
     if(msg==WM_STYLECHANGING&&hudinput::guardStyle(w,l))return 0;
     if(msg==WM_STYLECHANGED||msg==WM_ENABLE){
       if(!hudinput::ensure(hwnd)){hideOutput(s);s->armed=false;s->reason="input-transparency-lost";}
       return 0;
     }
     if(msg==WM_SETFOCUS||msg==WM_ACTIVATE)return 0; // Never pass activation into the renderer.
     if(msg==WM_NCHITTEST)return HTTRANSPARENT;
     if(msg==WM_TOUCHHITTESTING)return hudinput::rejectTouchHitTest(l);
     if(msg==WM_POINTERACTIVATE)return PA_NOACTIVATE;
     if(msg==WM_MOUSEACTIVATE)return MA_NOACTIVATE;
     if(msg==WM_ERASEBKGND)return 1;
     if(msg==WM_SIZE&&s->controller){RECT r{};GetClientRect(hwnd,&r);s->controller->put_Bounds(r);if(s->device)s->device->Commit();return 0;}
     if(msg==updateMessage&&(s->failed||s->retiring)){if(s->owner&&s->owner->current.get()==s)s->owner->close(s->id,s->nonce,s->reason);return 0;}
     if(msg==updateMessage){s->queued=false;const bool raise=s->queuedRaise;s->queuedRaise=false;if(s->owner&&s->owner->current.get()==s)s->owner->refresh(s->owner->current,raise);return 0;}
     if(msg==WM_TIMER&&w==radialFadeTimer){KillTimer(hwnd,radialFadeTimer);if(s->owner&&s->owner->radialSuspended){
       const auto now=GetTickCount64(),deadline=s->owner->radialHideAt;
       if(deadline>now){if(!SetTimer(hwnd,radialFadeTimer,(UINT)(deadline-now),nullptr))hideOutput(s);}
       else hideOutput(s);
     }return 0;}
     if(msg==WM_TIMER&&w==leaseTimer&&(s->failed||s->retiring)){if(s->owner&&s->owner->current.get()==s)s->owner->close(s->id,s->nonce,s->reason);return 0;}
     if(msg==WM_TIMER&&w==leaseTimer&&s->notice&&!s->ready){s->owner->close(s->id,s->nonce,"notice-renderer-ready-timeout");return 0;}
     // A queued timer may belong to the lease replaced by a newer frame.
     // Keep the replacement timer and current owner until its actual deadline.
     if(msg==WM_TIMER&&w==leaseTimer){const auto now=wallNow();if(s->expires>now){
       if(!SetTimer(hwnd,leaseTimer,(UINT)std::min(10000ULL,s->expires-now),nullptr)&&s->owner&&s->owner->current.get()==s){
         auto* owner=s->owner;auto state=owner->current;
         owner->fail(state,"parent-data-lease-timer-unavailable");
         owner->close(state->id,state->nonce,state->reason);
       }
       return 0;
     }}
     if(msg==WM_TIMER&&w==leaseTimer){if(s->armed&&s->expires>wallNow())return 0;KillTimer(hwnd,leaseTimer);s->armed=false;s->noticeFrameOwner={};s->reason="parent-data-lease-expired";hideOutput(s);if(s->notice)s->owner->send(s->owner->current,{{"event","monitorNotice.hide"},{"data",Json::object()}});if(s->owner&&s->owner->current.get()==s)s->owner->emit(s->owner->current,"desktopHud.expired");return 0;}
     if(msg==WM_CLOSE){if(s->owner)s->owner->close(s->id,s->nonce,"window-close");return 0;}
     if(msg==WM_DESTROY){
       auto* owner=s->owner;auto state=owner&&owner->current.get()==s?owner->current:std::shared_ptr<State>{};
       // The display and input are independent top-level HWNDs. Losing the
       // display must retire both before a later native callback can run.
       s->hwnd=nullptr;SetWindowLongPtrW(hwnd,GWLP_USERDATA,0);
       if(state&&!state->closed){owner->recovery.failed();owner->close(state->id,state->nonce,"display-window-destroyed");}
       return 0;
     }
   }
   return DefWindowProcW(hwnd,msg,w,l);
 }
 void unhook(){displayWatch.reset();}
 void hook(){if(!displayWatch.start(this,observed))throw std::runtime_error("Desktop HUD foreground watcher failed");}
public:
 void sharedPowerChanged(){if(current)refresh(current);}
 void suspendForRadial(bool value){
  if(radialSuspended==value)return;radialSuspended=value;radialHideAt=value?GetTickCount64()+240:0;
  if(current){auto s=current;KillTimer(s->hwnd,radialFadeTimer);
   if(value){s->templateGesture.withdraw();stopInteraction(s);}
   send(s,{{"event","desktopHud.radialTransition"},{"data",{{"open",value},{"durationMs",240}}}});
   if(value&&IsWindowVisible(s->hwnd)&&!SetTimer(s->hwnd,radialFadeTimer,240,nullptr))radialHideAt=0;
   refresh(s);
  }
 }
 void initialize(ICoreWebView2Environment* env,Config cfg){environment=env;config=std::move(cfg);}
 bool available()const{return environment&&bool(config.serve)&&recovery.available();}
 // One monotonic native lease, constant storage. Old queued creates cannot
 // regain admission after retirement or after a newer lease replaces them.
 Json reserveNotice(const std::string& nonce,std::function<bool()> admission={}){
   if(!config.noticeOnly||!tokenValid(nonce)||current||!requestCurrent(admission))throw std::runtime_error("Notice owner reservation rejected");
   if(noticeLeaseSerial>=9007199254740991ULL)throw std::runtime_error("Notice owner generation exhausted");
   ++noticeLeaseSerial;noticeLeaseNonce=nonce;noticeLeaseRetired=false;
   noticeReservationOwner=std::move(admission);
   return {{"leaseId",noticeLeaseSerial},{"nonce",nonce}};
 }
 Json retireNotice(unsigned long long lease,const std::string& nonce){
   if(!config.noticeOnly||!lease||!tokenValid(nonce))throw std::runtime_error("Invalid notice retirement");
   const bool obsolete=lease<noticeLeaseSerial;
   if(obsolete)return {{"leaseRetired",true},{"resourcesDestroyed",true},{"ownedOnly",true},{"obsolete",true}};
   if(lease!=noticeLeaseSerial||nonce!=noticeLeaseNonce)return {{"leaseRetired",false},{"resourcesDestroyed",false},{"ownedOnly",true}};
   noticeLeaseRetired=true; // Revoke create admission BEFORE any destruction.
   noticeReservationOwner={};
   if(current&&(current->noticeLease!=lease||current->nonce!=nonce))return {{"leaseRetired",true},{"resourcesDestroyed",false},{"ownedOnly",true}};
   const bool destroyed=!current||close(current->id,current->nonce,"notice-owner-retired");
   return {{"leaseRetired",true},{"resourcesDestroyed",destroyed},{"ownedOnly",true},{"obsolete",false}};
 }
 Json create(DWORD pid,ULONGLONG birth,const std::string& nonce,bool global=false,unsigned long long lease=0,std::function<bool()> admission={}){
   if(!requestCurrent(admission))throw std::runtime_error("MONITOR_OUTPUT_REQUEST_EXPIRED");
   if(config.noticeOnly&&(!lease||lease!=noticeLeaseSerial||nonce!=noticeLeaseNonce||noticeLeaseRetired))throw std::runtime_error("Notice owner lease retired or replaced");
   if(config.noticeOnly&&!requestCurrent(noticeReservationOwner))throw std::runtime_error("MONITOR_OUTPUT_REQUEST_EXPIRED");
   if(!available())throw std::runtime_error(recovery.available()?"Native HUD WebView2 environment unavailable":"Native HUD recovery stopped after repeated renderer failures");
   if(current)throw std::runtime_error("A desktop HUD is already owned");if(!tokenValid(nonce))throw std::runtime_error("Invalid HUD nonce");
   auto s=std::make_shared<State>();s->owner=this;s->id=nextId++;s->nonce=nonce;s->global=global;s->notice=config.noticeOnly;s->noticeLease=s->notice?lease:0;
   if(s->notice&&noticeReservationOwner){
     s->pendingOwner=[reserved=noticeReservationOwner,admission=std::move(admission)]{
       return requestCurrent(reserved)&&requestCurrent(admission);
     };
   }else s->pendingOwner=std::move(admission);
   if(global)s->monitor=MonitorFromWindow(config.anchor,MONITOR_DEFAULTTOPRIMARY);else s->target=bindTarget(pid,birth);
   s->url=std::string("https://app.localhost/")+(s->notice?"notice-output.html":"hud-output.html")+"?hudId="+std::to_string(s->id)+"&nonce="+nonce;
   WNDCLASSEXW cls{sizeof(cls)};cls.lpfnWndProc=proc;cls.hInstance=GetModuleHandleW(nullptr);cls.lpszClassName=L"YMCC_DesktopMonitorHUD";cls.hCursor=LoadCursorW(nullptr,IDC_ARROW);
   if(!RegisterClassExW(&cls)&&GetLastError()!=ERROR_CLASS_ALREADY_EXISTS)throw std::runtime_error("HUD class registration failed");
   // Deliberately NO Win32 owner: main YMCC minimization must not hide this HUD.
   RECT client{};clientArea(*s,client);const int width=std::max(1L,client.right-client.left),height=std::max(1L,client.bottom-client.top);
   if(!requestCurrent(s->pendingOwner))throw std::runtime_error("MONITOR_OUTPUT_REQUEST_EXPIRED");
   s->hwnd=CreateWindowExW(WS_EX_TOPMOST|WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE|WS_EX_LAYERED|WS_EX_NOREDIRECTIONBITMAP|WS_EX_TRANSPARENT,cls.lpszClassName,L"YMCC Monitor HUD",WS_POPUP|WS_DISABLED,
      client.left,client.top,width,height,nullptr,nullptr,cls.hInstance,s.get());
   if(!s->hwnd)throw std::runtime_error("HUD HWND creation failed");
   if(!hudinput::ensure(s->hwnd)){DestroyWindow(s->hwnd);throw std::runtime_error("HUD input transparency unavailable");}
   if(!hudinput::registerTouchPassthrough(s->hwnd)){DestroyWindow(s->hwnd);throw std::runtime_error("HUD touch hit testing unavailable");}current=s;
   try{hook();}catch(...){close(s->id,nonce,"hook-failed");throw;}
   // A create/renderer failure cannot leave an invisible orphan indefinitely.
   if(!SetTimer(s->hwnd,leaseTimer,12000,nullptr)){
     close(s->id,nonce,"parent-data-lease-timer-unavailable");
     throw std::runtime_error("HUD lease timer unavailable");
   }
   if(!pendingCurrent(s))throw std::runtime_error("MONITOR_OUTPUT_REQUEST_EXPIRED");
   ComPtr<ICoreWebView2Environment3> env3;
   if(FAILED(environment.As(&env3))){fail(s,"composition-environment-unavailable");throw std::runtime_error("Windowless WebView2 unsupported");}
   const HRESULT hr=env3->CreateCoreWebView2CompositionController(s->hwnd,Callback<ICoreWebView2CreateCoreWebView2CompositionControllerCompletedHandler>(
    [weak=std::weak_ptr<State>(s)](HRESULT hr,ICoreWebView2CompositionController* composition)->HRESULT{
     const auto s=weak.lock();
     ComPtr<ICoreWebView2Controller> controller;if(composition)composition->QueryInterface(IID_PPV_ARGS(&controller));
     // Creation can complete after OFF/close. Revoke the controller input site
     // before either attaching its visual or retiring a late callback.
     if(!s||!s->owner||!s->owner->owns(s)){if(controller)controller->Close();return S_OK;}
     auto* owner=s->owner;
     if(!owner->pendingCurrent(s)){if(controller)controller->Close();return S_OK;}
     const HRESULT hidden=controller?controller->put_IsVisible(FALSE):S_OK;
     if(!owner->pendingCurrent(s)){if(controller)controller->Close();return S_OK;}
     if(controller&&FAILED(hidden)){controller->Close();owner->fail(s,"renderer-input-suspension-failed");return S_OK;}
     if(FAILED(hr)||!controller){owner->fail(s,"webview-create-failed");return S_OK;}
     s->composition=composition;s->controller=controller;
     // A true GPU-composited transparent root, not a windowed renderer trapped
     // inside WS_EX_LAYERED (which can produce a black rectangle).
     if(FAILED(DCompositionCreateDevice(nullptr,IID_PPV_ARGS(&s->device)))||
       FAILED(hudcomposition::attachRoot(s->device.Get(),s->hwnd,s->visualTarget,s->visual))||
       FAILED(composition->put_RootVisualTarget(s->visual.Get()))||FAILED(s->device->Commit())){
       owner->fail(s,"composition-target-failed");return S_OK;
     }
     if(!owner->pendingCurrent(s))return S_OK;
     if(FAILED(s->controller->get_CoreWebView2(&s->view))||!s->view){owner->fail(s,"webview-instance-unavailable");return S_OK;}RECT r{};GetClientRect(s->hwnd,&r);controller->put_Bounds(r);
     if(!hudinput::ensureDisplayTree(s->hwnd)){owner->fail(s,"display-child-input-isolation-lost");return S_OK;}
     ComPtr<ICoreWebView2Controller2> c2;ComPtr<ICoreWebView2Controller3> c3;
     if(FAILED(controller->QueryInterface(IID_PPV_ARGS(&c2)))||FAILED(controller->QueryInterface(IID_PPV_ARGS(&c3)))||
       FAILED(c2->put_DefaultBackgroundColor(COREWEBVIEW2_COLOR{0,0,0,0}))||FAILED(c3->put_BoundsMode(COREWEBVIEW2_BOUNDS_MODE_USE_RAW_PIXELS))||FAILED(c3->put_ShouldDetectMonitorScaleChanges(FALSE))||FAILED(c3->put_RasterizationScale(1.0))||!owner->config.serve(s->view.Get())){
       owner->fail(s,"transparent-renderer-not-supported");return S_OK;
     }
     if(!owner->pendingCurrent(s))return S_OK;
     ComPtr<ICoreWebView2Settings> settings;s->view->get_Settings(&settings);if(settings){settings->put_AreDefaultContextMenusEnabled(FALSE);settings->put_AreDevToolsEnabled(FALSE);ComPtr<ICoreWebView2Settings3> s3;if(SUCCEEDED(settings.As(&s3)))s3->put_AreBrowserAcceleratorKeysEnabled(FALSE);settings->put_IsZoomControlEnabled(FALSE);}controller->put_ZoomFactor(1.0);controller->put_IsVisible(FALSE);
     EventRegistrationToken token{};
     // Reuse the weak creation lease; event callbacks never retain State.
     const HRESULT failureHook=s->view->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>(
      [weak](ICoreWebView2*,ICoreWebView2ProcessFailedEventArgs* args)->HRESULT{
       const auto state=weak.lock();if(!state||!state->owner||!args)return S_OK;
       COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
       if(FAILED(args->get_ProcessFailedKind(&kind))||kind==COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED||
          kind==COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED||kind==COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE)
         state->owner->fail(state,"webview-process-failed-"+std::to_string(static_cast<int>(kind)));
       return S_OK;
      }).Get(),&token);
     if(FAILED(failureHook)){owner->fail(s,"webview-failure-observer-unavailable");return S_OK;}
     s->view->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([weak](ICoreWebView2*,ICoreWebView2NavigationStartingEventArgs* a)->HRESULT{const auto s=weak.lock();if(!s||!s->owner)return S_OK;LPWSTR uri=nullptr;if(SUCCEEDED(a->get_Uri(&uri))&&uri){if(std::wstring(uri)!=wide(s->url))a->put_Cancel(TRUE);CoTaskMemFree(uri);}return S_OK;}).Get(),&token);
     s->view->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>([](ICoreWebView2*,ICoreWebView2NewWindowRequestedEventArgs* a)->HRESULT{a->put_Handled(TRUE);return S_OK;}).Get(),&token);
     s->view->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>([weak](ICoreWebView2*,ICoreWebView2WebMessageReceivedEventArgs* a)->HRESULT{const auto s=weak.lock();if(s&&s->owner)s->owner->receive(s,a);return S_OK;}).Get(),&token);
     if(!owner->pendingCurrent(s))return S_OK;
     if(FAILED(s->view->Navigate(wide(s->url).c_str())))owner->fail(s,"webview-navigation-rejected");return S_OK;
    }).Get());
   if(FAILED(hr)){fail(s,"webview-request-failed");throw std::runtime_error("WebView2 request rejected");}
   if(!pendingCurrent(s))throw std::runtime_error("MONITOR_OUTPUT_REQUEST_EXPIRED");
   return {{"id",s->id},{"nonce",nonce},{"width",width},{"height",height},{"targetPid",pid},{"targetCreated",std::to_string(birth)},
     {"mode",global?"desktop-global":"desktop-window-or-borderless"},{"exclusiveFullscreenSupported",false},{"inputTransparent",true}};
 }
 Json occupied(HMONITOR monitor)const {
   if(!current||!current->hwnd||!IsWindowVisible(current->hwnd)||!current->armed)return Json::array();
   RECT full{},work{};if(!screenRects(*current,full,work))return Json::array();MONITORINFO other{sizeof(other)};
   if(!GetMonitorInfoW(monitor,&other)||other.rcMonitor.left!=full.left||other.rcMonitor.top!=full.top)return Json::array();
   RECT rect{};GetWindowRect(current->hwnd,&rect);
   if(current->crosshair){rect=current->panel;}
   return Json::array({{{"x",rect.left-full.left},{"y",rect.top-full.top},{"width",rect.right-rect.left},{"height",rect.bottom-rect.top}}});
 }
 bool ownsPresentationWindow(HWND h)const{return h&&current&&(h==current->hwnd||h==current->inputWindow);}
 bool hasPointerContact()const{return current&&(current->touchContact||current->mouseContact||current->drag.contact()||current->radialContact||current->radialArmed);}
 HMONITOR display()const{return current?current->monitor:MonitorFromWindow(config.anchor,MONITOR_DEFAULTTOPRIMARY);}
 bool noticeHide(int id,const std::string& nonce,unsigned long long sequence=0){auto s=current;if(!s||!s->notice||s->id!=id||s->nonce!=nonce||sequence<s->seq)return false;s->armed=false;s->noticeFrameOwner={};KillTimer(s->hwnd,leaseTimer);hideOutput(s.get());send(s,{{"event","monitorNotice.hide"},{"data",Json::object()}});return true;}
 bool noticeFrame(int id,const std::string& nonce,const Json& payload,std::function<bool()> admission={}){
   auto s=current;if(!s||!s->notice||s->id!=id||s->nonce!=nonce||!owns(s)||!s->ready||!payload.is_object())return false;
   if(payload.dump().size()>8192||payload.value("type",std::string{})!="monitor-notice"||payload.value("protocol",0)!=1||payload.value("hudId",0)!=id||payload.value("nonce",std::string{})!=nonce||!payload.contains("feedback"))return false;
   const auto now=wallNow(),expires=payload.value("expiresAt",0ULL),sequence=payload.value("seq",0ULL);const auto& feedback=payload["feedback"];
   if(!feedback.is_object()||expires<=now||expires>now+10000||sequence<=s->seq||feedback.value("expiresAtUnixMs",0ULL)!=expires)return false;
   if(!powerPermits()||!requestCurrent(admission))return false;
   Json sliderIdentity;
   const auto action=feedback.find("actionId"), value=feedback.find("value"), title=feedback.find("title");
   if (feedback.value("state", Json{}) == "applied" && action!=feedback.end() && title!=feedback.end() && title->is_string() &&
       value!=feedback.end() && value->is_object() && value->contains("number") && (*value)["number"].is_number()) {
     const auto level=(*value)["number"].get<double>();
     const auto unit=value->value("unit", Json{});
     const bool percent=(*action=="audio.volumeAdjust" || *action=="display.brightnessAdjust") &&
         unit=="%" && level>=0 && level<=100;
     const bool watts=*action=="power.tdpAdjust" && unit=="W" && value->contains("min") && (*value)["min"].is_number() &&
         value->contains("max") && (*value)["max"].is_number() && (*value)["min"]>=0 &&
         (*value)["min"]<(*value)["max"] && (*value)["max"]<=150 &&
         level>=(*value)["min"].get<double>() && level<=(*value)["max"].get<double>();
     if(percent||watts)sliderIdentity=Json::array({*action,*title,feedback.value("powerScope",Json{})});
   }
   auto occupied=payload.value("occupied",Json::array());
   const bool reuseLayout=!sliderIdentity.is_null() && s->armed && s->expires>now && s->layout &&
       IsWindowVisible(s->hwnd) && sliderIdentity==s->noticeSliderIdentity && occupied==s->noticeOccupied;
   if(!reuseLayout)hideOutput(s.get());
   if(!owns(s)||s->seq>=sequence||!requestCurrent(admission))return false;
   s->noticeSliderIdentity=std::move(sliderIdentity);
   s->noticeOccupied=std::move(occupied);
   s->noticeFrameOwner=std::move(admission);s->seq=sequence;s->expires=expires;s->armed=true;s->layout=reuseLayout;s->crosshair=true;s->reason="transient-notice";
   // Resume only to measure this admitted frame. HWND stays hidden until its
   // matching layout receipt; stale geometry cannot flash during a new notice.
   if(!reuseLayout&&s->controller&&FAILED(s->controller->put_IsVisible(TRUE))){s->armed=false;s->noticeFrameOwner={};hideOutput(s.get());return false;}
   if(!owns(s)||s->seq!=sequence||!s->armed||!requestCurrent(s->noticeFrameOwner)){if(owns(s)&&s->seq==sequence)refresh(s);return false;}
   KillTimer(s->hwnd,leaseTimer);
   if(!SetTimer(s->hwnd,leaseTimer,(UINT)(expires-now),nullptr)){
     fail(s,"parent-data-lease-timer-unavailable");close(s->id,s->nonce,s->reason);return false;
   }
   auto rendererFrame=payload;
   rendererFrame["reuseLayout"]=reuseLayout;
   send(s,{{"event","monitorNotice.frame"},{"data",std::move(rendererFrame)}});
   refresh(s);return owns(s)&&s->seq==sequence&&s->armed;
 }
 Json status()const{
   if(!current)return {{"leaseProtocol",config.noticeOnly?1:0},{"available",available()},{"rendererFailures",recovery.failures()},{"recoveryBlocked",!recovery.available()},{"id",0},{"ready",false},{"armed",false},{"visible",false},{"hiddenConfirmed",true}};
   auto s=current;RECT inputRect{};if(s->inputWindow)GetWindowRect(s->inputWindow,&inputRect);
   // Read-only visibility evidence for the owner's 10-second check. A policy,
   // radial or shared-sleep hold is intentional, not a failed display. No scan.
   BOOL controllerVisible=FALSE;const bool controllerKnown=s->controller&&SUCCEEDED(s->controller->get_IsVisible(&controllerVisible));
   const bool presentationAllowed=!radialSuspended&&policyPermits(*s,GetForegroundWindow());
   return {{"inputMode","native-panel-no-capture-v1"},{"inputBoundsPolicy","panel-point-v1"},{"dragInputVisible",s->inputWindow&&IsWindowVisible(s->inputWindow)},
     {"dragInputRect",{{"x",inputRect.left},{"y",inputRect.top},{"width",inputRect.right-inputRect.left},{"height",inputRect.bottom-inputRect.top}}},
     {"dragInputCapturesMouse",s->inputWindow&&GetCapture()==s->inputWindow},{"dragContact",s->drag.contact()},{"touchContact",s->touchContact},
     {"leaseProtocol",config.noticeOnly?1:0},{"leaseId",s->noticeLease},{"scope",s->global?"global":"game"},{"available",available()},{"rendererFailures",recovery.failures()},{"recoveryBlocked",!recovery.available()},{"id",s->id},{"nonce",s->nonce},{"ready",s->ready},{"armed",s->armed},{"visible",s->hwnd&&IsWindowVisible(s->hwnd)},
     {"presentationAllowed",presentationAllowed},{"layoutReady",s->layout},{"controllerVisible",controllerKnown?Json(controllerVisible!=FALSE):Json(nullptr)},
     {"hiddenConfirmed",!s->hwnd||!IsWindowVisible(s->hwnd)},{"targetAlive",alive(*s)},{"targetPid",s->target?s->target->pid:0},{"targetCreated",std::to_string(s->target?s->target->created:0)},
     {"reason",s->reason},{"inputTransparent",hudinput::inert(s->hwnd)},{"inputEnabled",s->hwnd&&IsWindowEnabled(s->hwnd)},
     {"pointerStyles",s->hwnd?(unsigned long long)GetWindowLongPtrW(s->hwnd,GWL_EXSTYLE):0ULL}};
 }
 Json scopedFrame(int id,const std::string& nonce,const Json& payload,const Json& scope,const std::function<bool()>& owner={}){
   if(!scope.is_array()||scope.size()!=3||!std::all_of(scope.begin(),scope.end(),[](const Json& field){
     return field.is_number_integer()&&field>=0&&field<=9007199254740991ULL;
   })||scope[0]==0)return false;
   sleeppower::SharedPowerV1 power;
   if(!sleeppower::capturePower(config.readFramePower,power)||scope[0]!=power.generation||
      scope[1]!=power.suspendSerial||scope[2]!=power.observedNotificationSequence)return "power-changed";
   // Classify an obsolete power scope before evaluating the startup owner.
   if(requestCurrent(owner)&&frame(id,nonce,payload,owner,&power))return true;
   if(!sleeppower::powerCurrent(config.readFramePower,power))return "power-changed";
   return false;
 }
 bool frame(int id,const std::string& nonce,const Json& payload,const std::function<bool()>& owner={},
     const sleeppower::SharedPowerV1* submittedPower=nullptr){
   auto s=current;if(!s||s->notice||s->id!=id||s->nonce!=nonce||!owns(s)||!s->ready||!payload.is_object())return false;
   if(!pendingCurrent(s)||!requestCurrent(owner))return false;
   const std::string body=hudserialization::desktopFrameBody(payload);if(body.size()>65536)return false;
   const auto now=wallNow(),expires=payload.value("expiresAt",0ULL),seq=payload.value("seq",0ULL);
   if(expires<=now||expires>now+7000||seq<=s->seq||payload.value("nonce",std::string{})!=nonce||payload.value("hudId",0)!=id||
      !payload.contains("data")||payload["data"].value("source",std::string{})!="ymcc-uniform")return false;
   if(!alive(*s)){s->armed=false;hideOutput(s.get());s->reason="target-exited";emit(s,"desktopHud.unavailable");return false;}
   sleeppower::SharedPowerV1 framePower;
   const bool framePowerAdmitted=config.readFramePower&&sleeppower::capturePower(config.readFramePower,framePower);
   if(submittedPower&&(!framePowerAdmitted||!sleeppower::samePowerRevocation(*submittedPower,framePower)))return false;
   const auto submissionCurrent=[&]{return !submittedPower||sleeppower::powerCurrent(config.readFramePower,framePower);};
   if(config.readFramePower&&s->armed&&!sleeppower::samePowerRevocation(s->framePower,framePower)){
     holdFrameForPower(s.get());
     if(!pendingCurrent(s)||!requestCurrent(owner)||seq<=s->seq||!submissionCurrent())return false;
   }
   static const Json emptyObject=Json::object();
   const auto preferencesIt=payload.find("preferences");
   const Json* preferences=preferencesIt==payload.end()?&emptyObject:&*preferencesIt;
   if(!preferences->is_object())(void)preferences->value("ymcc",emptyObject);
   const auto appearanceOf=[](const Json& prefs)->const Json&{
     const auto it=prefs.find("ymcc");return it==prefs.end()?emptyObject:*it;
   };
   const Json* appearance=&appearanceOf(*preferences);
   const auto presetLayout=appearance->value("layout",std::string{});
   const bool steamOsBar=presetLayout=="steamOs";
   huddrag::Position drag;drag.locked=steamOsBar||appearance->value("dragLocked",false);drag.revision=appearance->value("dragRevision",0ULL);
   if(!steamOsBar&&appearance->contains("dragX")&&appearance->contains("dragY")&&(*appearance)["dragX"].is_number()&&(*appearance)["dragY"].is_number()){
     drag.x=(*appearance)["dragX"].get<double>();drag.y=(*appearance)["dragY"].get<double>();drag.placed=std::isfinite(drag.x)&&std::isfinite(drag.y)&&drag.x>=0&&drag.x<=1&&drag.y>=0&&drag.y<=1;
   }
   std::optional<Json> reentryPreferences;
   const auto templateRevision=preferences->value("ymccTemplateRevision",0ULL);
   const bool selected=templateRevision>=s->templateRevision&&preferences->value("ymccTemplate",std::string{"A"})=="B";
   const auto configuredPosition=appearance->value("position",1);
   const bool changedDragOrigin=s->drag.contact()&&(s->drag.changedBy(drag)||configuredPosition!=s->configuredPosition||
      (templateRevision>=s->templateRevision&&(templateRevision!=s->templateRevision||selected!=(s->activeTemplate=="B"))));
   if(changedDragOrigin||(drag.locked&&drag.revision>s->drag.position.revision)){
     // Input cancellation can synchronously reenter the caller. Keep the
     // pre-callback preferences for the rest of this frame.
     reentryPreferences.emplace(*preferences);
     preferences=&*reentryPreferences;appearance=&appearanceOf(*preferences);
     stopInteraction(s);
     if(!pendingCurrent(s)||!requestCurrent(owner)||seq<=s->seq||!submissionCurrent())return false;
   }
   s->drag.adopt(drag);
   s->configuredPosition=configuredPosition;
   s->classicTopPreset=configuredPosition==5&&(presetLayout=="rtssClassic"||presetLayout=="steamOs");
   const auto rejection=payload.find("templateRejected");
   if(s->templateGesture.pending&&rejection!=payload.end()&&rejection->is_number_unsigned())
     s->templateGesture.reject(rejection->get<unsigned long long>());
   std::function<void()> templateCue;
   struct Confirmation {
     TemplateGesture& gesture; unsigned long long revision=0;
     ~Confirmation(){if(revision&&gesture.confirming==revision)gesture.confirming=0;}
   } confirmation{s->templateGesture};
   if(templateRevision>=s->templateRevision){
     if(s->templateGesture.pending&&s->armed&&payload.value("show",false)&&!s->inputSuspended&&!radialSuspended&&
        IsWindowVisible(s->hwnd)&&policyPermits(*s,GetForegroundWindow())){
       const auto proof=payload.find("templateReceipt");
       if(proof!=payload.end()&&proof->is_number_unsigned())
         templateCue=s->templateGesture.consume(proof->get<unsigned long long>(),templateRevision,selected,GetTickCount64());
       if(templateCue)confirmation.revision=templateRevision;
     }
     s->templateRevision=templateRevision;s->activeTemplate=selected?"B":"A";
   }
   s->visibility=hudvisibility::mode(appearance->value("visibility",std::string{"always"}));
   s->policyGamePid=s->visibility==hudvisibility::Mode::Always?0:hudvisibility::policyGamePid(payload);
   const auto crosshair=appearance->value("crosshair",std::string{"none"});
   s->crosshair=crosshair=="dot"||crosshair=="cross"||crosshair=="gap"||crosshair=="ring"||crosshair=="ring-dot";
   // The accepted template may temporarily hide its own HWND to remeasure.
   if(s->layoutKey.update(s->crosshair,*appearance)){s->layout=false;hideOutput(s.get(),true,true);RECT r{};if(clientArea(*s,r))SetWindowPos(s->hwnd,nullptr,r.left,r.top,r.right-r.left,r.bottom-r.top,SWP_NOACTIVATE|SWP_NOZORDER);}
   if(!pendingCurrent(s)||!requestCurrent(owner)||seq<=s->seq||!submissionCurrent())return false;
   s->seq=seq;s->expires=expires;s->armed=payload.value("show",false);s->reason=s->armed?"active":"hidden";
   s->framePower=framePower;
   if(s->armed&&framePowerAdmitted&&s->powerLayoutPending){
     // The existing viewport event requests a layout for this new frame even
     // when the dimensions are unchanged. Do not re-expose old renderer pixels.
     s->layout=false;s->lastViewport.reset();s->powerLayoutPending=false;
   }
   if(!SetTimer(s->hwnd,leaseTimer,(UINT)std::max(1ULL,expires-now),nullptr)){
     fail(s,"parent-data-lease-timer-unavailable");close(s->id,s->nonce,s->reason);return false;
   }
   // Layout/data messages may still be processed by an invisible controller.
   // Only an admitted visibility policy may warm the renderer for measurement.
   // Recheck in refresh before showing native/input HWNDs after COM callbacks.
   if(s->armed&&policyPermits(*s,GetForegroundWindow())){
     if(s->controller&&FAILED(s->controller->put_IsVisible(TRUE))){s->armed=false;hideOutput(s.get());return false;}
   }else hideOutput(s.get());
   const auto frameStillCurrent=[&] {
     if(!pendingCurrent(s)||!requestCurrent(owner)||s->seq!=seq)return false;
     if(submissionCurrent())return true;
     holdFrameForPower(s.get());
     return false;
   };
   // Convert the serialized body directly into the UTF-16 event envelope.
   if(!frameStillCurrent())return false;
   const bool delivered=
#if defined(YMCC_RADIAL_NATIVE_TEST) || defined(YMCC_MONITOR_NOTICE_NATIVE_TEST)
       testFramePost ? SUCCEEDED(testFramePost(wideDesktopFrameEvent(body).get())) :
#endif
       s->view&&SUCCEEDED(s->view->PostWebMessageAsJson(wideDesktopFrameEvent(body).get()));
   if(!frameStillCurrent())return false;
   // A production frame requires a live renderer. Never show or renew the
   // previous pixels when the current owner's WebView rejected this frame.
   if(!delivered&&(submittedPower||s->view)){
     fail(s,"renderer-frame-post-failed");
     return false;
   }
   refresh(s);
   if(!frameStillCurrent())return false;
   if(templateCue&&delivered&&s->templateRevision==templateRevision&&s->armed&&
      !radialSuspended&&policyPermits(*s,GetForegroundWindow())&&frameStillCurrent()&&
      s->templateGesture.finish(templateRevision,GetTickCount64())){
     templateCue();
     return frameStillCurrent();
   }
   return true;
 }
 bool close(int id,const std::string& nonce,const std::string& reason="explicit-close",const char* closeTrigger=nullptr){
   auto s=current;if(!s)return true;if(s->id!=id||s->nonce!=nonce)return false;
   // COM/Win32 teardown may reenter the same carrier. Pending destruction is
   // not a completed close ACK and must not run Close or publish twice.
   if(s->closing)return false;
   s->closing=true;
   struct ClosingScope {bool& active;~ClosingScope(){active=false;}} closing{s->closing};
   if(s->notice&&s->noticeLease==noticeLeaseSerial&&s->nonce==noticeLeaseNonce){noticeLeaseRetired=true;noticeReservationOwner={};}
   s->closed=true;s->ready=false;s->armed=false;s->reason=reason;stopInteraction(s,true);unhook();
   if(s->hwnd){KillTimer(s->hwnd,leaseTimer);KillTimer(s->hwnd,radialFadeTimer);hideOutput(s.get());}
   // Detach this visual before closing its WebView input/composition site.
   // Clear only this carrier; main UI and shared controlled-input runtime stay owned.
   if(s->composition)s->composition->put_RootVisualTarget(nullptr);if(s->visualTarget)s->visualTarget->SetRoot(nullptr);if(s->device)s->device->Commit();
   if(s->controller)s->controller->Close();s->view.Reset();s->controller.Reset();s->composition.Reset();s->visual.Reset();s->visualTarget.Reset();s->device.Reset();if(s->hwnd)DestroyWindow(s->hwnd);
   if(s->hwnd&&IsWindow(s->hwnd)||s->inputWindow&&IsWindow(s->inputWindow)){s->reason="owned-window-destruction-unconfirmed";return false;}
   s->hwnd=nullptr;s->inputWindow=nullptr;emit(s,"desktopHud.closed",closeTrigger);s->owner=nullptr;current.reset();return true;
 }
 void shutdown(){noticeLeaseRetired=true;noticeReservationOwner={};if(current)close(current->id,current->nonce,"main-process-shutdown");unhook();environment.Reset();}
 ~Carrier(){shutdown();}
};
} // namespace ymcc::desktophud
