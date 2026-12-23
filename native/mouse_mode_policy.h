#pragma once
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <functional>
#include <mutex>
#include <string>
#include <thread>
#include <cstdint>
#include <memory>
#include "json.hpp"
namespace ymcc::mousePolicy {
using Json=nlohmann::json;
enum class Mode { Off, Auto, On };
enum class ModeChange { Direct, Cycle, Toggle };
inline constexpr int ForegroundTransientGraceMs=250;
inline constexpr int ForegroundIdentityRetryMs=80;
inline constexpr int ExclusiveInputStopping=-2;
inline constexpr int ExclusiveInputYielding=-3;
constexpr bool exclusiveProviderStopping(int state) noexcept {
 return state==ExclusiveInputStopping||state==ExclusiveInputYielding;
}
// A stop receipt covers one uninterrupted period of virtual ownership.
class VirtualTakeover {
 std::atomic<std::uint64_t> state{0};
 static constexpr std::uint64_t Owned=1,Stopped=2;
public:
 struct View {
  std::uint64_t value;
  bool owned()const noexcept{return (value&Owned)!=0;}
  bool pending()const noexcept{return owned()&&!(value&Stopped);}
  std::uint64_t owner()const noexcept{return value&~Stopped;}
 };
 View view()const noexcept{return {state.load(std::memory_order_acquire)};}
 // Persona updates are already serialized by the persona owner.
 bool setOwned(bool owned)noexcept{
  const auto before=view();if(before.owned()==owned)return false;
  state.store(((before.value&~(Owned|Stopped))+4)|(owned?Owned:0),std::memory_order_release);
  return true;
 }
 bool confirm(View pending)noexcept{
  if(!pending.pending())return false;
  auto expected=pending.value;
  return state.compare_exchange_strong(expected,pending.value|Stopped,std::memory_order_acq_rel);
 }
};
inline constexpr unsigned ReleaseRetryInitialMs=1000,ReleaseRetryMaxMs=30000;
inline constexpr unsigned LegacyRetirementRetryInitialMs=1000,LegacyRetirementRetryLimit=3;
inline constexpr std::uint64_t DesktopGameProofMaxAgeMs=30000;
// Fields from the shared game owner's exhausted-inventory observation, not
// its positive target identity or publication heartbeat.
struct EmptyGameProof {
 std::uint64_t generation=0,observedAt=0,rules=0,power=0,inventory=0;
 bool complete=false,hasGame=false;
 std::uint64_t remaining(std::uint64_t now,std::uint64_t ruleEpoch,std::uint64_t powerEpoch,
                         std::uint64_t inventoryEpoch,bool retiringAgeGrace=false)const noexcept{
  if(!complete||hasGame||!generation||!observedAt||now<observedAt||
     !rules||rules!=ruleEpoch||!power||power!=powerEpoch||!inventory||inventory!=inventoryEpoch)return 0;
  const auto age=now-observedAt;
  const auto limit=DesktopGameProofMaxAgeMs+(retiringAgeGrace?ForegroundTransientGraceMs:0);
  return age<limit?limit-age:0;
 }
 bool current(std::uint64_t now,std::uint64_t ruleEpoch,std::uint64_t powerEpoch,std::uint64_t inventoryEpoch)const noexcept{
  return remaining(now,ruleEpoch,powerEpoch,inventoryEpoch)!=0;
 }
};
// Compare process age in FILETIME units once, then keep the deadline on the
// monotonic clock. Re-observing the same process does not extend its window.
inline std::uint64_t desktopColdStartDeadline(std::uint64_t created,std::uint64_t wallNow,
                                              std::uint64_t tickNow,std::uint64_t startupMs=5000) noexcept {
 constexpr std::uint64_t ticksPerMs=10000;
 if(!created||wallNow<created)return 0;
 const auto age=(wallNow-created)/ticksPerMs;
 return age<startupMs?tickNow+startupMs-age:0;
}
inline const char* name(Mode m){return m==Mode::Auto?"auto":m==Mode::On?"on":"off";}
inline Mode mode(const std::string& s){return s=="auto"?Mode::Auto:s=="on"?Mode::On:Mode::Off;}
// The process image already lives in an immutable ForegroundImageIdentity.
// Context copies share only the text value, never a process/window handle.
class ForegroundImageText {
 std::shared_ptr<const std::string> image_;
public:
 void share(std::shared_ptr<const std::string> image) noexcept {image_=std::move(image);}
 ForegroundImageText& operator=(std::string image){
  share(image.empty()?nullptr:std::make_shared<const std::string>(std::move(image)));return *this;
 }
 const std::string& get()const noexcept{
  static const std::string empty;
  return image_?*image_:empty;
 }
 bool empty()const noexcept{return !image_||image_->empty();}
 void clear()noexcept{image_.reset();}
 bool operator==(const ForegroundImageText& other)const noexcept{return image_==other.image_||get()==other.get();}
};
struct Context {
 std::uintptr_t window=0;std::uint32_t pid=0;std::uint64_t created=0;bool desktop=false,ymcc=false,steam=false;
 ForegroundImageText foregroundImage;
 std::string foregroundClass;
 bool identityKnown=false,classificationKnown=false,game=false,emulator=false,gameLibrary=false;
 std::uint64_t rulesEpoch=0;std::uint32_t gameTargetPid=0;
 std::string applicationCategory,gameObservation;
 int customRule=0;bool customRulesKnown=true;std::uint64_t customRulesEpoch=0;
 bool desktopOnly=false,powerReady=true,physicalDeck=false,gameRunning=false,pointerOnly=false,explorer=false;
 bool exclusiveDesktop=false,virtualController=false;
 bool compatibilityDesktop=false; // desktop policy without a HidHide lease
 bool desktopScoped()const noexcept{return desktopOnly||exclusiveDesktop||compatibilityDesktop;}
 std::uint64_t virtualStopPending=0;
 std::uint64_t desktopBoundary=0,desktopInventory=0,desktopSafety=0,desktopDeckToken=0;
 bool desktopDeckKnown=true;
 bool foregroundPending=false;
 std::uint64_t desktopColdStartAt=0;
 std::uint64_t desktopProofWaitUntil=0; // retain an already running Auto provider only
 std::uint64_t foregroundRetryAt=0; // one asynchronous retry of this identity stamp
 std::uint64_t joyVisibilityEpoch=0; // a return completion changes the decision input even with the same foreground
 std::uint64_t desktopFocusEpoch=0;
 int exclusiveInput=0; // 0 outside scope, 1 awaiting, 2 admitted; negative means output must stop
 std::uint64_t exclusiveSource=0;
 bool exclusiveOwnerBlocked=false;
 // Session-wide exclusion, independent of HWND, provider and game inventory.
 bool xboxFseActive=false;
 bool operator==(const Context&)const=default;
};
struct Decision {bool on=false;const char* scene="unknown";const char* reason="foreground_unconfirmed";};
inline bool awaitForeground(Mode m,const Context& c){
 return m==Mode::Auto&&!c.xboxFseActive&&!c.desktopOnly&&(c.foregroundPending||(!c.window&&!c.identityKnown))&&
  c.exclusiveInput>=0&&!c.virtualController&&!c.steam&&!c.ymcc&&c.powerReady&&
  !c.physicalDeck&&c.desktopDeckKnown&&!c.game&&!c.gameRunning&&!c.emulator&&!c.gameLibrary;
}
// A real foreground HWND is already being resolved asynchronously. Only
// defer a cold shared-input Auto enable; never turn this into an OFF rule.
inline bool pendingSharedDesktopStart(Mode m,const Context& c){
 return m==Mode::Auto&&c.desktopOnly&&!c.exclusiveDesktop&&c.foregroundPending&&
  !c.identityKnown&&c.window&&c.pid&&c.powerReady&&c.desktopDeckKnown&&!c.virtualController&&
  !c.virtualStopPending&&!c.ymcc&&!c.steam&&!c.physicalDeck&&!c.xboxFseActive&&c.exclusiveInput>=0;
}
inline bool confirmedForegroundPlatform(const Context& c){return c.identityKnown&&!c.explorer&&c.gameLibrary;}
inline bool confirmedForegroundBlacklist(Mode m,const Context& c){
 return c.identityKnown&&!c.foregroundPending&&c.customRulesKnown&&c.customRule<0&&
  (c.desktopOnly?m!=Mode::Off:m==Mode::Auto&&c.window);
}
inline bool hasConfirmedFocusRelease(Mode m,const Context& c){
 return ((m==Mode::Auto&&c.xboxFseActive)||confirmedForegroundPlatform(c)||confirmedForegroundBlacklist(m,c)||(m==Mode::Auto&&
  ((!c.desktopOnly&&c.gameRunning)||(c.game&&c.identityKnown&&!c.explorer))))&&c.powerReady&&!c.steam&&!c.ymcc&&!c.physicalDeck&&
  !c.virtualController&&!c.virtualStopPending;
}
inline bool sameForegroundProviderOwner(const Context& before,const Context& now){
 return before.desktopOnly==now.desktopOnly&&before.exclusiveDesktop==now.exclusiveDesktop&&
  before.compatibilityDesktop==now.compatibilityDesktop&&
  before.desktopBoundary==now.desktopBoundary&&before.desktopSafety==now.desktopSafety&&
  before.desktopDeckKnown==now.desktopDeckKnown&&before.desktopDeckToken==now.desktopDeckToken&&
  before.exclusiveInput==now.exclusiveInput&&before.exclusiveSource==now.exclusiveSource;
}
inline bool sameForegroundReleaseOwner(const Context& before,const Context& now){
 return sameForegroundProviderOwner(before,now)&&before.desktopInventory==now.desktopInventory;
}
// Both observations must still prove an exclusion that owns the focus.
inline bool sameConfirmedFocusRelease(Mode m,const Context& before,const Context& now){
 // An inventory refresh can invalidate an enable, but is not a change of
 // isolation owner when the new observation still confirms the focused game.
 return hasConfirmedFocusRelease(m,before)&&hasConfirmedFocusRelease(m,now)&&sameForegroundProviderOwner(before,now);
}
// Explicit Off addresses the provider, not whichever window currently has focus.
inline bool sameExplicitOffRoute(const Context& before,const Context& now){
 return before.desktopOnly==now.desktopOnly&&before.steam==now.steam&&
  before.virtualController==now.virtualController&&before.virtualStopPending==now.virtualStopPending;
}
inline bool hasYmccPause(const Context& c){return c.ymcc&&!c.steam&&!c.virtualController&&!c.virtualStopPending;}
inline bool sameYmccPause(const Context& before,const Context& now){
 return hasYmccPause(before)&&hasYmccPause(now)&&sameExplicitOffRoute(before,now);
}
inline bool canRetainDuringDesktopProofRenewal(Mode m,const Context& before,const Context& now){
 return m==Mode::Auto&&!now.xboxFseActive&&now.desktopProofWaitUntil&&now.desktopScoped()&&
  before.desktopOnly==now.desktopOnly&&before.exclusiveDesktop==now.exclusiveDesktop&&
  before.compatibilityDesktop==now.compatibilityDesktop&&
  before.classificationKnown&&!now.classificationKnown&&!now.foregroundPending&&
  before.desktopBoundary==now.desktopBoundary&&before.desktopSafety==now.desktopSafety&&
  before.desktopInventory==now.desktopInventory&&before.desktopDeckToken==now.desktopDeckToken&&
  before.rulesEpoch==now.rulesEpoch&&before.customRulesEpoch==now.customRulesEpoch&&
  now.powerReady&&!now.steam&&!now.ymcc&&!now.physicalDeck&&now.desktopDeckKnown&&!now.virtualController&&
  (!now.exclusiveDesktop||now.exclusiveInput==2)&&!now.gameRunning&&!now.game&&!now.emulator&&!now.gameLibrary&&
  now.customRulesKnown&&now.customRule>=0;
}
inline Decision decide(Mode m,const Context& c){
 if(c.steam)return {false,"steam","steamdeck_managed"};
 if(m==Mode::Off)return {false,"off","manual_off"};
 if(c.virtualController)return {false,"virtual-controller","desktop_virtual_controller_active"};
 if(c.ymcc)return {false,"ymcc","ymcc_foreground_paused"};
 if(c.physicalDeck)return {false,"steam","physical_steamdeck"};
 if(!c.powerReady)return {false,"unknown","power_not_ready"};
 if(m==Mode::Auto&&c.xboxFseActive)return {false,"game","xbox_fse_active"};
 if(c.exclusiveInput<0)return {false,"unknown","desktop_exclusive_input_lost"};
 if(c.desktopScoped()&&!c.desktopDeckKnown)return {false,"unknown","desktop_input_owner_unconfirmed"};
 if(confirmedForegroundPlatform(c))return {false,"game-library","game_library_foreground"};
 if(c.desktopOnly&&confirmedForegroundBlacklist(m,c))
  return {false,"blacklist","mouse_blacklist_foreground"};
 if(m==Mode::On)return {true,"manual","manual_on"};
 if(c.desktopOnly){
  if(c.game&&c.identityKnown&&!c.explorer)return {false,"game","game_foreground"};
  if(c.desktopColdStartAt&&(c.exclusiveDesktop||
     (c.foregroundClass=="UnityWndClass"&&!(c.customRulesKnown&&c.customRule>0))))
   return {false,"unknown","foreground_process_starting"};
  if(c.identityKnown&&c.customRulesKnown&&c.customRule>0)
   return {true,"desktop","mouse_whitelist_foreground"};
  return {true,"desktop","desktop_foreground"};
 }
 // JoyXoff Auto keeps its existing application rules. A game rule may not
 // mistake the verified Windows Explorer process for the focused game.
 if((c.game&&!(c.identityKnown&&c.explorer))||c.gameRunning)return {false,"game","game_foreground"};
 if(c.emulator)return {false,"emulator","emulator_foreground"};
 if(c.gameLibrary)return {false,"game-library","game_library_foreground"};
 if(c.desktopScoped()){
  if(!c.identityKnown||!c.classificationKnown)return {false,"unknown","game_classification_unconfirmed"};
  // An empty inventory does not classify a newly launched foreground app.
  if(!c.desktop)return {false,"non-desktop","desktop_surface_required"};
 }
 if(c.foregroundPending)return {false,"unknown","foreground_unconfirmed"};
 if(!c.window)return {false,"unknown","foreground_unconfirmed"};
 if(!c.customRulesKnown)return {false,"unknown","mouse_rules_unavailable"};
 if(confirmedForegroundBlacklist(m,c))return {false,"blacklist","mouse_blacklist_foreground"};
 if(c.customRule>0)return {true,"desktop","mouse_whitelist_foreground"};
 if(c.desktop)return {true,"desktop","desktop_foreground"};
 // Preserve the legacy provider's default allow for ordinary applications.
 if(c.identityKnown&&!c.foregroundImage.empty())return {true,"desktop","non_game_foreground"};
 return {false,"unknown","foreground_classification_unconfirmed"};
}
enum class FocusRebind { Rejected, Busy, Rebound };

// One policy worker tries a warm rebind. Subscribe before trying the mutex
// so an owner finishing concurrently cannot lose the worker's retry wake.
class ProviderOperationLock {
 std::mutex mutex;
 std::atomic<bool> waiting{false};
 void (*const available)();
public:
 explicit ProviderOperationLock(void (*notify)()) noexcept:available(notify){}
 void lock(){mutex.lock();}
 bool try_lock(){
  waiting.store(true);
  if(!mutex.try_lock())return false;
  waiting.store(false);return true;
 }
 void unlock(){
  mutex.unlock();
  if(waiting.exchange(false))available();
 }
};

using NoticePowerScope=std::array<std::uint64_t,3>;
struct Deps {
 std::function<Context()> observe;
 std::function<Json(bool,const std::function<bool()>&)> apply;
 // A release-only boundary also works during SD transition, never enables Steam.
 std::function<Json()> release;
 std::function<void(Json&&)> publish;
 // Reuse a confirmed state while its provider and effective decision are unchanged.
 // Explicit requests, Steam handoffs and failed/unknown reads still use IO.
 std::function<bool(const Json&)> retainConfirmedState;
 // Optional monotonic clock for the existing worker's release backoff.
 std::function<std::chrono::steady_clock::time_point()> now;
 std::function<void()> desktopSample;
 std::function<std::chrono::steady_clock::time_point()> desktopDeadline;
 std::function<FocusRebind(const Context&,const std::function<bool()>&)> desktopFocus{};
 std::function<std::uint64_t()> desktopProofClock{};
 std::function<NoticePowerScope()> captureNoticePower{};
 std::function<void(const Json&, const Json&)> logPublication{};
};
class Runtime {
 struct RequestGuard {
  std::function<bool()> current;
  std::atomic<bool> expired{false};
  explicit RequestGuard(std::function<bool()> value):current(std::move(value)){}
  bool valid(){
   if(expired.load())return false;
   try{if(current())return true;}catch(...){}
   expired.store(true);return false;
  }
 };
 Deps deps;std::mutex mx;std::condition_variable cv;std::thread worker;
 std::shared_ptr<RequestGuard> requestGuard;
 std::atomic<bool> stopping{false};std::atomic<Mode> selected{Mode::Off};std::atomic<std::uint64_t> revision{1};
 std::atomic<std::uint64_t> focusRevision{1};
 std::atomic<std::uint64_t> backendEpoch{1};
 std::chrono::steady_clock::time_point desktopSettle=std::chrono::steady_clock::time_point::max(); // mx
 NoticePowerScope lastPublishedNoticePower{}; // Policy worker only.
 std::atomic<bool> forced{false};bool dirty=true,sample=false,desktopRetryAvailable=false;std::uint64_t settled=0,sequence=0,lastPublicationRevision=0;Json last=Json::object(),history=Json::array();std::size_t historyStart=0;
 static std::uint64_t wall(){return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();}
 static bool confirmedReceipt(const Json& value){
  return value.value("ok",false)&&value.value("stateKnown",false)&&
    value.contains("on")&&value["on"].is_boolean()&&value.value("controlAllowed",false);
 }
 static bool knownOff(const Json& value){
  return value.value("stateKnown",false)&&value.contains("on")&&value["on"].is_boolean()&&!value["on"].get<bool>();
 }
 void run(){
  lastPublishedNoticePower={};
  Context previous{};Mode priorMode=Mode::Off;bool first=true;Json confirmedState=Json::object();std::uint64_t confirmedStateEpoch=0;
  bool joyHoldOnly=false;
  bool focusRetry=false;
  bool releasePending=false;unsigned releaseDelay=ReleaseRetryInitialMs;Json releaseReceipt=Json::object();
  std::chrono::steady_clock::time_point releaseDue{};
   unsigned migrationRetries=0;
   std::chrono::steady_clock::time_point migrationDue{};
  const auto retryNow=[&]{return deps.now?deps.now():std::chrono::steady_clock::now();};
  const auto clearRelease=[&]{releasePending=false;releaseDelay=ReleaseRetryInitialMs;releaseReceipt=Json::object();};
   const auto clearMigration=[&]{migrationRetries=0;migrationDue={};};
   auto focusDue=std::chrono::steady_clock::time_point::max();bool focusExpired=false;
  auto nextPeriodic=std::chrono::steady_clock::now()+std::chrono::seconds(1);
  while(!stopping.load()){
   bool sampleOnly=false;
   bool retryAvailable=false;
    const auto pendingDeadline=focusExpired?nextPeriodic:std::min(nextPeriodic,focusDue);
    const auto waitDeadline=deps.desktopDeadline?std::min(pendingDeadline,deps.desktopDeadline()):pendingDeadline;
   {std::unique_lock lock(mx);cv.wait_until(lock,std::min(waitDeadline,desktopSettle),[&]{return dirty||sample||stopping.load();});
    const auto now=std::chrono::steady_clock::now();
     if(now>=desktopSettle){
      desktopSettle=std::chrono::steady_clock::time_point::max();
      if(selected.load()==Mode::Auto)dirty=true;
     }
     const bool desktopTimedOut=waitDeadline<pendingDeadline&&now>=waitDeadline;
     const bool focusTimedOut=!focusExpired&&now>=focusDue;
     sampleOnly=(sample||desktopTimedOut)&&!dirty&&!focusTimedOut&&now<nextPeriodic;sample=false;dirty=false;
    retryAvailable=std::exchange(desktopRetryAvailable,false);
    if(!sampleOnly)nextPeriodic=now+std::chrono::seconds(1);}
   if(stopping.load())break;
   if(deps.desktopSample)deps.desktopSample();
   if(sampleOnly)continue;
   std::shared_ptr<RequestGuard> guard;
   std::uint64_t rev,focusRev;Mode m;
   {std::lock_guard lock(mx);guard=requestGuard;rev=revision.load();focusRev=focusRevision.load();m=selected.load();
   }
   const auto noticePower=deps.captureNoticePower?deps.captureNoticePower():NoticePowerScope{};
   const auto context=deps.observe();
   // Renewed evidence can leave the context unchanged. A late signal after
   // a confirmed start can rely on normal context and backend-epoch checks.
   if(retryAvailable&&m!=Mode::Off&&context.desktopOnly&&context.exclusiveDesktop&&
      !context.exclusiveOwnerBlocked&&
      (confirmedStateEpoch!=backendEpoch.load()||!confirmedState.value("on",false)))first=true;
   // Virtual revocation is independent of an expired mouse-enable request.
   if(guard&&guard->expired.load()&&!context.virtualStopPending){
    std::lock_guard lock(mx);settled=rev;cv.notify_all();continue;
   }
   if(context.virtualStopPending)guard.reset();
   // Share the existing worker wait for either enabled mode, without extending JoyXoff's Auto hold.
   if(m!=Mode::Off&&context.foregroundPending&&context.foregroundRetryAt&&deps.desktopProofClock){
    const auto tick=deps.desktopProofClock();
    const auto delay=tick<context.foregroundRetryAt?context.foregroundRetryAt-tick:0;
    nextPeriodic=std::min(nextPeriodic,std::chrono::steady_clock::now()+std::chrono::milliseconds(delay));
   }
    if(!guard&&!forced.load()&&m==priorMode&&backendEpoch.load()==confirmedStateEpoch&&
       confirmedState.value("on",false)&&deps.desktopProofClock&&canRetainDuringDesktopProofRenewal(m,previous,context)){
     const auto tick=deps.desktopProofClock();
     const auto now=std::chrono::steady_clock::now();
     if(tick<context.desktopProofWaitUntil){
      // Do not renew this wait on repeated focus edges or late reads.
      focusDue=std::min(focusDue,now+std::chrono::milliseconds(
       std::min<std::uint64_t>(context.desktopProofWaitUntil-tick,ForegroundTransientGraceMs)));
      if(now<focusDue){focusExpired=false;continue;}
     }
    }
    // Keep the current provider while focus is unresolved. Repeated focus
    // events cannot renew the grace, and a provider switch cannot inherit it.
    const bool waitingForForeground=awaitForeground(m,context);
    // The reader wakes this worker on completion. Share the bounded focus
    // deadline on a miss instead of launching and immediately retiring YMCC.
    const bool sharedCold=pendingSharedDesktopStart(m,context)&&!releasePending&&
        !confirmedState.value("on",false);
    if(waitingForForeground||sharedCold){
     const auto now=std::chrono::steady_clock::now();
     if(focusDue==std::chrono::steady_clock::time_point::max())focusDue=now+std::chrono::milliseconds(ForegroundTransientGraceMs);
     focusExpired=now>=focusDue;
     if(!focusExpired&&(sharedCold||!forced.load()))continue;
    }else {focusDue=std::chrono::steady_clock::time_point::max();focusExpired=false;}
   // A foreground read replaces cached evidence. Reconcile a changed or unknown
   // provider state; the read itself never becomes periodic backend probing.
   if(backendEpoch.load()!=confirmedStateEpoch){
    std::lock_guard lock(mx);confirmedStateEpoch=backendEpoch.load();
    const bool changed=!confirmedState.empty()&&(!confirmedReceipt(last)||
      confirmedState.value("on",false)!=last.value("on",false)||
      confirmedState.value("backend",std::string{})!=last.value("backend",std::string{}));
    // An unreadable process probe does not revoke a running JoyXoff session
    // while Auto is still classifying focus. Keep the public readback UNKNOWN.
    joyHoldOnly=waitingForForeground&&!guard&&confirmedState.value("on",false)&&
      confirmedState.value("backend",std::string{})=="joyxoff"&&last.value("backend",std::string{})=="joyxoff"&&
      last.value("provider",std::string{})==confirmedState.value("provider",std::string{})&&
      last.value("controlAllowed",false)&&!last.value("desktopVirtualBlocked",false)&&!last.value("stateKnown",false);
    if(!joyHoldOnly)confirmedState=confirmedReceipt(last)?last:Json::object();
    // A fresh physical OFF completes an outstanding release even when the
    // original command failed. Other readbacks do not refund its backoff.
    if(releasePending&&knownOff(last))clearRelease();
    if(releasePending&&releaseReceipt.value("backend",std::string{})!=last.value("backend",std::string{})){clearRelease();first=true;}
    if(changed)first=true;
   }
   if(joyHoldOnly&&(!waitingForForeground||guard)){
    joyHoldOnly=false;confirmedState=Json::object();first=true;
   }
   if(waitingForForeground){
    // The grace bounds a cold enable, not a JoyXoff session already running
    // under the same provider, including a direct On -> Auto selection.
    if(!guard&&backendEpoch.load()==confirmedStateEpoch&&confirmedState.value("on",false)&&
       confirmedState.value("backend",std::string{})=="joyxoff"&&deps.retainConfirmedState&&
       deps.retainConfirmedState(confirmedState)){
     if(first||m!=priorMode||forced.load()){
      auto retained=confirmedState;
      if(joyHoldOnly){std::lock_guard lock(mx);retained=last;}
      retained["backendReadbackFresh"]=false;
      if(publish(retained,m,context,rev,{true,"unknown","foreground_pending_retained"},confirmedStateEpoch,false,focusRev,noticePower)){
       previous=context;priorMode=m;first=false;focusRetry=false;
       clearRelease();clearMigration();
       std::lock_guard lock(mx);
       if(revision.load()==rev)forced.store(false);
      }else desktopProviderAvailable();
     }
     continue;
    }
    if(!focusExpired)continue;
   }
   const bool refresh=forced.exchange(false);
   // Ordinary wakes cannot accelerate a failed release. New authority always
   // decides afresh; no deferred OFF is carried into an allowed ON context.
   const bool providerChanged=releasePending&&!context.steam&&!releaseReceipt.value("backend",std::string{}).empty()&&
     deps.retainConfirmedState&&!deps.retainConfirmedState(releaseReceipt);
   const bool sameRelease=releasePending&&m==priorMode&&(m==Mode::Off?
     sameExplicitOffRoute(previous,context):sameYmccPause(previous,context)||sameConfirmedFocusRelease(m,previous,context));
   if(refresh||first||(context!=previous&&!sameRelease)||m!=priorMode||providerChanged){if(providerChanged)first=true;clearRelease();}
   // Only the unconfirmed legacy cleanup can defer a desktop enable. Reuse
   // the existing policy cadence; never spin or carry it to another owner.
   // Switching away from YMCC changes Context::desktopOnly.
   if(refresh||context!=previous||m!=priorMode)clearMigration();
   const bool migrationPending=migrationDue!=std::chrono::steady_clock::time_point{};
   if(migrationPending&&retryNow()<migrationDue){std::lock_guard lock(mx);settled=rev;cv.notify_all();continue;}
   if(releasePending&&retryNow()<releaseDue){std::lock_guard lock(mx);settled=rev;cv.notify_all();continue;}
   if(!refresh&&!first&&!focusRetry&&context==previous&&m==priorMode&&!releasePending&&!migrationPending){
    // Establish a quiet notice baseline on the existing observation cadence.
    // An unconfirmed provider cannot cause extra backend work here.
    if(m==Mode::Auto&&!guard&&!waitingForForeground&&context.powerReady&&!context.steam&&
       noticePower[0]&&noticePower!=lastPublishedNoticePower&&confirmedReceipt(confirmedState)&&
       deps.retainConfirmedState&&deps.retainConfirmedState(confirmedState)){
     const auto decision=decide(m,context);
     if(confirmedState.value("on",false)==decision.on){
      auto baseline=confirmedState;
      baseline["backendReadbackFresh"]=false;
      if(publish(std::move(baseline),m,context,rev,decision,confirmedStateEpoch,false,focusRev,noticePower))continue;
     }
    }
    std::lock_guard lock(mx);settled=rev;cv.notify_all();continue;
   }
   first=false;focusRetry=false;previous=context;priorMode=m;
   // Use the current classification; revalidate ownership at provider IO.
   const auto d=decide(m,context);
   // Retain the Ready proof taken before foreground classification. A new
   // Ready with the same phase does not authorize an old provider enable.
   bool enablePowerRetired=false;
   const auto enablePowerCurrent=[&]{
    if(!d.on||!deps.captureNoticePower)return true; // OFF/return must still run.
    if(!enablePowerRetired)enablePowerRetired=!noticePower[0]||deps.captureNoticePower()!=noticePower;
    return !enablePowerRetired;
   };
   if(!enablePowerCurrent()){first=true;continue;}
   // A confirmed stop still applies if another observation proves the same
   // owner needs to stop, even if the HWND has changed.
    const auto focusFence=(m!=Mode::Auto||context.virtualStopPending||(d.on&&context.desktopOnly)||
      (!d.on&&(hasYmccPause(context)||hasConfirmedFocusRelease(m,context))))?0:focusRev;
   const auto focusFresh=[&]{return !focusFence||focusRevision.load()==focusFence;};
   const auto expired=[&](Json result=Json::object()){
    guard->expired.store(true);clearRelease();clearMigration();confirmedState=Json::object();
    if(context.exclusiveDesktop&&(context.exclusiveInput>0||exclusiveProviderStopping(context.exclusiveInput))){
     try{if(deps.release)result=deps.release();}catch(...){}
    }
    const bool observed=result.contains("verification");
    if(result.empty())result={{"on",false},{"stateKnown",false},{"controlAllowed",true}};
    result["backendReadbackFresh"]=observed;if(!observed)result.erase("backendObservedAt");
    result["ok"]=false;result["reason"]="boot_request_expired";result["superseded"]=true;
    result["error"]="开机鼠标所属配置已变化，旧请求已停止。";
    publish(std::move(result),m,context,rev,d,backendEpoch.load(),observed,focusFence,noticePower);
   };
   if(guard&&!guard->valid()){expired();continue;}
   if(waitingForForeground){
    // Report a settled policy selection without treating unreadable focus as
    // an OFF command. The pump retires a previous YMCC lease separately, so
    // even a receipt from the previous backend cannot stop JoyXoff here.
    Json observed;
    {std::lock_guard lock(mx);
     if(last.value("backend",std::string{})=="joyxoff"&&knownOff(last)&&last.value("controlAllowed",false))observed=last;
    }
    if(observed.empty())observed={{"ok",true},{"on",false},{"stateKnown",false},{"controlAllowed",true},
        {"backend","joyxoff"},{"provider","ymcc"}};
    observed["backendReadbackFresh"]=false;
    if(!publish(std::move(observed),m,context,rev,d,confirmedStateEpoch,false,focusFence,noticePower)){first=true;desktopProviderAvailable();}
    continue;
   }
   // Window and diagnostic changes do not require another provider command
   // when the admitted ON/OFF decision and provider are unchanged.
   const auto focusCurrent=[&]{return !stopping.load()&&revision.load()==rev&&selected.load()==m&&
       focusFresh()&&backendEpoch.load()==confirmedStateEpoch&&enablePowerCurrent();};
   bool retain=false,rebound=false;
   if(!refresh&&!context.steam&&!confirmedState.empty()&&
      confirmedState.value("desktopVirtualBlocked",false)==context.virtualController){
    retain=confirmedState.value("on",false)==d.on&&deps.retainConfirmedState&&deps.retainConfirmedState(confirmedState);
    // A fresh readback can correctly report OFF after we retire the old
    // window. Only native continuation proof can authorize a warm rebind.
    if(!retain&&d.on&&context.desktopOnly&&!guard&&confirmedState.value("backend",std::string{})=="ymcc"&&deps.desktopFocus){
     const auto rebind=focusCurrent()?deps.desktopFocus(context,focusCurrent):FocusRebind::Rejected;
     if(rebind==FocusRebind::Busy){focusRetry=true;continue;}
     if(!focusCurrent()){focusRetry=true;if(enablePowerCurrent())desktopProviderAvailable();continue;}
     retain=rebound=rebind==FocusRebind::Rebound;
    }
   }
   if(retain){
    if(!enablePowerCurrent()){first=true;continue;}
    if(revision.load()!=rev){first=true;wake();continue;}
     clearMigration();
    auto retained=confirmedState;retained["backendReadbackFresh"]=false;
    if(rebound){
     if(!retained.value("on",false))retained.erase("backendObservedAt");
     retained["on"]=true;retained["ymccOn"]=true;retained["reason"]="backend_started";
    }
    if(!publish(retained,m,context,rev,d,confirmedStateEpoch,false,focusFence,noticePower)){first=true;wake();}
    else if(rebound)confirmedState=std::move(retained);
    continue;
   }
   const auto revisionCurrent=[&]{return !stopping.load()&&revision.load()==rev&&selected.load()==m&&focusFresh();};
   bool explicitOffFocusChanged=false;
   const auto current=[&](Context* latest=nullptr){
    if(!revisionCurrent()||!enablePowerCurrent())return false;
    auto live=deps.observe();
    // Visibility return wakes the next decision, but cannot revoke the
    // foreground authorization of a JoyXoff launch already in progress.
    const auto visibilityEpoch=live.joyVisibilityEpoch;
    live.joyVisibilityEpoch=context.joyVisibilityEpoch;
    const bool contextChanged=live!=context;
    live.joyVisibilityEpoch=visibilityEpoch;
    if(contextChanged){
     if(m==Mode::Off){
      if(!sameExplicitOffRoute(context,live))return false;
      explicitOffFocusChanged=true;
      }else if(d.on){
       // A new pending focus must not borrow an earlier known window's enable.
       if(!context.foregroundPending&&pendingSharedDesktopStart(m,live))return false;
       if((m!=Mode::On&&!context.desktopOnly)||!sameForegroundReleaseOwner(context,live)||!decide(m,live).on)return false;
      }else if(!sameYmccPause(context,live)&&!sameConfirmedFocusRelease(m,context,live))return false;
    }
    if((guard&&!guard->valid())||!revisionCurrent()||!enablePowerCurrent())return false;
    if(latest){
     if(explicitOffFocusChanged){live.window=0;live.pid=0;live.created=0;live.foregroundImage.clear();live.foregroundClass.clear();}
     *latest=std::move(live);
    }
    return true;
   };
   auto valid=[&]{return current();};
   Json result;const auto readEpoch=backendEpoch.load();
   if(!current()||backendEpoch.load()!=readEpoch){if(guard&&guard->expired.load()){expired();continue;}first=true;if(enablePowerCurrent())wake();continue;}
   try {result=(context.steam||context.virtualStopPending)?deps.release():deps.apply(d.on,valid);}catch(const std::exception& e){result={{"ok",false},{"on",false},{"stateKnown",false},{"error",e.what()}};}
   const auto unchanged=result.find("joyEnableUnchanged");
   const bool unchangedJoy=m==Mode::Auto&&unchanged!=result.end()&&*unchanged==true;
   if(unchanged!=result.end())result.erase(unchanged);
   const auto unchangedFeed=result.find("exclusiveFeedUnchanged");
   const bool unchangedDesktop=context.exclusiveDesktop&&unchangedFeed!=result.end()&&*unchangedFeed==true;
   if(unchangedFeed!=result.end())result.erase(unchangedFeed);
   const auto launch=result.find("joyLaunchSubmitted");
   const bool submittedJoy=m==Mode::Auto&&!context.desktopOnly&&d.on&&launch!=result.end()&&*launch==true;
   if(launch!=result.end())result.erase(launch);
   const auto feed=result.find("exclusiveFeedStarted");
   const bool submittedDesktop=m==Mode::Auto&&context.exclusiveDesktop&&d.on&&feed!=result.end()&&*feed==true;
   if(feed!=result.end())result.erase(feed);
   // Re-observe after bounded provider IO.
   Context latest;
   const bool stillCurrent=current(&latest);
   if(guard&&guard->expired.load()){
    // The adapter defers only a submitted JoyXoff start to this worker.
    if(submittedJoy){try{result=deps.release();}catch(...){}}
    expired(std::move(result));continue;
   }
   const auto sameRequest=[&]{return !stopping.load()&&revision.load()==rev&&selected.load()==m&&backendEpoch.load()==readEpoch;};
   if(!stillCurrent&&submittedDesktop&&!guard&&enablePowerCurrent()&&sameRequest()&&confirmedReceipt(result)&&result.value("on",false)&&
      result.value("backend",std::string{})=="ymcc"&&result.value("provider",std::string{})=="ymcc"&&
      !result.value("desktopVirtualBlocked",false)&&deps.retainConfirmedState){
    const auto live=deps.observe();
    // A newly armed feed still owns the pad across a focus-only change.
    // Let the next decision stop it through the normal pre-action fence.
    if(sameRequest()&&enablePowerCurrent()&&sameForegroundProviderOwner(context,live)&&
       (decide(m,live).on||hasConfirmedFocusRelease(m,live))&&deps.retainConfirmedState(result)){
     confirmedState=std::move(result);confirmedStateEpoch=readEpoch;joyHoldOnly=false;
     first=true;desktopProviderAvailable();continue;
    }
   }
   const bool confirmedJoyLaunch=submittedJoy&&confirmedReceipt(result)&&result.value("on",false);
   if(!stillCurrent&&submittedJoy&&!guard&&enablePowerCurrent()&&sameRequest()&&(confirmedJoyLaunch||!result.value("stateKnown",false))&&
      result.value("backend",std::string{})=="joyxoff"&&result.value("provider",std::string{})=="ymcc"&&
      result.value("controlAllowed",false)&&!result.value("desktopVirtualBlocked",false)){
    const auto live=deps.observe();
    // A focus-based stop must go through apply's last pre-action check, not
    // the unfenced stale-enable release used for a revoked provider owner.
    if(sameRequest()&&enablePowerCurrent()&&sameForegroundProviderOwner(context,live)&&
       (awaitForeground(m,live)||decide(m,live).on||hasConfirmedFocusRelease(m,live))){
     // An unreadable final probe is not permission to close a just-started
     // process, nor is it a confirmed running receipt.
     confirmedState=confirmedJoyLaunch?std::move(result):Json::object();
     confirmedStateEpoch=readEpoch;joyHoldOnly=false;
     first=true;desktopProviderAvailable();continue;
    }
   }
   // A pre-dispatch cancellation leaves the old receipt intact. After IO,
   // keep it only if the adapter proved it did not change the running JoyXoff.
   const bool keepJoyReceipt=!stillCurrent&&unchangedJoy&&confirmedStateEpoch==readEpoch&&
    confirmedState.value("backend",std::string{})=="joyxoff"&&confirmedState.value("on",false)&&
    (result.value("on",false)||(!result.value("stateKnown",false)&&!result.value("mutated",true)));
   if(!keepJoyReceipt){confirmedState=Json::object();joyHoldOnly=false;}
   // Acquisition has not enabled a provider. Its post-refresh read can race
   // this receipt; reconcile that new observation without undoing the hide.
   // An unchanged feed did not start a new provider. Reconcile it against
   // the next context rather than withdrawing it for a stale enable receipt.
   const bool joyLaunchNotSubmitted=!context.desktopOnly&&result.value("backend",std::string{})=="joyxoff"&&
    !result.value("mutated",true);
   if(d.on&&!stillCurrent&&!result.value("desktopInputPending",false)&&!unchangedDesktop&&!joyLaunchNotSubmitted&&
      !(unchangedJoy&&selected.load()==Mode::Auto)){
    try{const auto withdrawn=deps.release();if(!withdrawn.value("ok",false)){result=withdrawn;result["ok"]=false;result["reason"]="stale_enable_cleanup_failed";publish(result,m,context,rev,d,readEpoch,true,focusFence,noticePower);}}catch(...){}
    previous={};first=true;wake();continue;
   }
   if(!stillCurrent){first=true;wake();continue;}
   // Anchor backoff to the completed IO, before observers can delay delivery.
   const bool retryRelease=!d.on&&!knownOff(result)&&!(context.steam&&result.value("ok",false)&&!result.value("on",false));
   const bool retryMigration=d.on&&context.desktopOnly&&!result.value("ok",false)&&!result.value("on",true)&&
     result.value("backend",std::string{})=="ymcc"&&result.value("reason",std::string{})=="legacy_mouse_retirement_failed"&&
     migrationRetries<LegacyRetirementRetryLimit;
   const auto completedAt=retryRelease||retryMigration?retryNow():std::chrono::steady_clock::time_point{};
   const auto publishedEpoch=publish(result,m,latest,rev,d,readEpoch,true,focusFence,noticePower);
   if(!publishedEpoch){first=true;wake();continue;}
   // An OFF receipt while waiting for desktop ownership is not a completed
   // guarded enable. Revalidate that request when the async proof arrives.
    if(guard&&latest.desktopDeckKnown&&!latest.foregroundPending&&confirmedReceipt(result)){
    std::lock_guard lock(mx);
    if(requestGuard==guard)requestGuard.reset();
   }
   // A successful Steam release confirms our owned backends are released;
   // its public UNKNOWN describes Steam output, which YMCC must not probe.
   if(retryRelease){
    releasePending=true;releaseReceipt=result;releaseDue=completedAt+std::chrono::milliseconds(releaseDelay);
    releaseDelay=releaseDelay>=ReleaseRetryMaxMs/2?ReleaseRetryMaxMs:releaseDelay*2;
   }else clearRelease();
   if(retryMigration)migrationDue=completedAt+std::chrono::milliseconds(LegacyRetirementRetryInitialMs<<migrationRetries++);
   else migrationDue={};
   {std::lock_guard lock(mx);if(backendEpoch.load()==publishedEpoch){
    confirmedStateEpoch=publishedEpoch;
    confirmedState=!context.steam&&confirmedReceipt(result)?last:Json::object();
   }}
  }
 }
 std::uint64_t publish(Json result,Mode m,const Context& context,std::uint64_t rev,const Decision& d,std::uint64_t expectedEpoch,
                       bool fresh,std::uint64_t expectedFocus,const NoticePowerScope& noticePower){
  // Never inherit an older stamp from a retained provider receipt.
  result.erase("noticePowerScope");
  if(noticePower[0])result["noticePowerScope"]=noticePower;
  if(fresh){result["backendReadbackFresh"]=true;result["backendObservedAt"]=wall();}
  result["mode"]=name(m);result["scene"]=d.scene;result["policyReason"]=d.reason;result["requestedOn"]=d.on;result["foregroundPid"]=context.pid;
  result["foregroundCreated"]=std::to_string(context.created);result["foregroundWindow"]=std::to_string(context.window);result["pending"]=false;
  result["foregroundImage"]=context.foregroundImage.get();result["foregroundClass"]=context.foregroundClass;
  result["foregroundTransientGraceMs"]=ForegroundTransientGraceMs;
  result["foregroundCategory"]=context.applicationCategory;result["gameObservation"]=context.gameObservation;
  result["classificationRulesEpoch"]=context.rulesEpoch;result["gameTargetPid"]=context.gameTargetPid;
  result["observedAt"]=wall();
  if(context.steam){result["provider"]="steam";result["controlAllowed"]=false;result["stateKnown"]=false;result["verification"]="unobserved";result["mappingVerified"]=false;}
  Json pendingRequest;
  if(auto it=result.find("desktopMousePendingRequestV1");it!=result.end()){
   pendingRequest=std::move(*it);
   result.erase(it);
  }
  std::uint64_t publishedEpoch=0;
  {std::lock_guard lock(mx);if(backendEpoch.load()!=expectedEpoch)return 0;
   if(revision.load()!=rev||selected.load()!=m||(expectedFocus&&focusRevision.load()!=expectedFocus))return 0;
   if(fresh)backendEpoch.fetch_add(1);publishedEpoch=backendEpoch.load();result["sequence"]=++sequence;last=result;lastPublicationRevision=rev;settled=rev;Json next={{"at",result["observedAt"]},{"mode",name(m)},{"scene",d.scene},{"reason",d.reason},{"ok",result.value("ok",false)},{"on",result.value("on",false)},{"sequence",sequence}};if(history.size()<64)history.push_back(std::move(next));else{history[historyStart]=std::move(next);historyStart=(historyStart+1)%64;}cv.notify_all();}
  lastPublishedNoticePower=noticePower;
  if(deps.logPublication)deps.logPublication(result,pendingRequest);
  if(deps.publish)deps.publish(std::move(result));
  return publishedEpoch;
 }
public:
 ~Runtime(){stop();}
 void start(Deps value,Mode initial){if(worker.joinable())return;deps=std::move(value);selected.store(initial);stopping.store(false);worker=std::thread([this]{run();});}
 void wake(){revision.fetch_add(1);{std::lock_guard lock(mx);dirty=true;}cv.notify_all();}
 void desktopProviderAvailable(){{std::lock_guard lock(mx);dirty=true;}cv.notify_all();}
 // Hide/Win+D can precede the shell foreground commit. Coalesce these
 // edges into one follow-up on this worker, independent of sample traffic.
 void desktopResumed(){
  {std::lock_guard lock(mx);dirty=true;
   desktopSettle=std::chrono::steady_clock::now()+std::chrono::milliseconds(160);}
  cv.notify_all();
 }
 void desktopInputRetryAvailable(){
  {std::lock_guard lock(mx);desktopRetryAvailable=true;dirty=true;}
  cv.notify_all();
 }
 void foregroundChanged(){
  {std::lock_guard lock(mx);focusRevision.fetch_add(1);dirty=true;}
  cv.notify_all();
 }
 void desktopSampleReady(){ {std::lock_guard lock(mx);sample=true;}cv.notify_all(); }
 // Admission is short and can share the settings transaction; waiting never
 // holds that external lock or delays a newer mode request.
 std::uint64_t request(Mode m,std::function<bool()> stillValid={},Json* before=nullptr){
  std::uint64_t wanted=0;
  {std::lock_guard lock(mx);
   if(before){
    *before=nullptr;
    if(settled==revision.load()&&lastPublicationRevision==settled&&confirmedReceipt(last)){
     try {*before=last;}catch(...){/* Feedback evidence must not prevent admission. */}
    }
   }
   requestGuard=stillValid?std::make_shared<RequestGuard>(std::move(stillValid)):nullptr;selected.store(m);forced.store(true);wanted=revision.fetch_add(1)+1;dirty=true;}
  cv.notify_all();return wanted;
 }
 struct WaitEvidence {std::uint64_t requestedRevision=0,processedRevision=0,snapshotPublicationRevision=0;};
 static bool directSelectionAccepted(const Json& after,const WaitEvidence& evidence){
  return evidence.requestedRevision&&evidence.requestedRevision==evidence.processedRevision&&
   evidence.requestedRevision==evidence.snapshotPublicationRevision&&confirmedReceipt(after)&&
   !after.value("pending",true)&&!after.value("superseded",false)&&
   after.value("provider",std::string{})=="ymcc"&&after.value("backendReadbackFresh",false);
 }
 // This is a state transition, not an acknowledgement that a setting was saved.
 static const wchar_t* toggleFeedback(const Json& before,const Json& after,const WaitEvidence& evidence){
  if(!before.is_object()||!after.is_object()||!evidence.requestedRevision||evidence.requestedRevision!=evidence.processedRevision||
     evidence.requestedRevision!=evidence.snapshotPublicationRevision||!confirmedReceipt(before)||!confirmedReceipt(after)||
     after.value("pending",true)||after.value("superseded",false)||!after.value("backendReadbackFresh",false))return nullptr;
  const auto seq=before.value("sequence",std::uint64_t{});
  const auto next=after.value("sequence",std::uint64_t{});
  if(!seq||next<=seq||next-seq!=1)return nullptr;
  if(before.value("provider",std::string{})!="ymcc"||after.value("provider",std::string{})!="ymcc")return nullptr;
  for(const auto* field:{"backend","foregroundPid","foregroundCreated","foregroundWindow"}){
   const auto a=before.find(field),b=after.find(field);
   if(a==before.end()||b==after.end()||*a!=*b||*a==0||*a=="0"||*a=="")return nullptr;
  }
  const bool on=after["on"].get<bool>();
  if(before["on"]==on||!after.contains("requestedOn")||after["requestedOn"]!=on)return nullptr;
  return on?L"ToggleOn":L"ToggleOff";
 }
 Json wait(Mode m,std::uint64_t wanted,WaitEvidence* evidence=nullptr){
  std::unique_lock lock(mx);
  cv.wait_for(lock,std::chrono::seconds(7),[&]{return settled>=wanted||stopping.load();});
  auto out=last;if(out.empty())out={{"ok",true},{"on",false},{"stateKnown",false}};
  // A superseded caller receives the current authority, never its old mode
  // relabelled onto a newer backend receipt.
  out["mode"]=name(selected.load());out["pending"]=settled<revision.load();
  if(selected.load()!=m)out["superseded"]=true;
  if(evidence)*evidence={wanted,settled,lastPublicationRevision};
  return out;
 }
 Json set(Mode m){return wait(m,request(m));}
 Json refresh(std::function<bool()> stillValid={}){
  Mode m;std::uint64_t wanted=0;
  {std::lock_guard lock(mx);requestGuard=stillValid?std::make_shared<RequestGuard>(std::move(stillValid)):nullptr;m=selected.load();forced.store(true);wanted=revision.fetch_add(1)+1;dirty=true;}
  cv.notify_all();return wait(m,wanted);
 }
 // The caller holds the provider operation mutex across its read and this
 // admission. An older in-flight worker result is fenced by backendEpoch;
 // a queued old event keeps a lower sequence than this foreground read.
 Json acceptBackendReadback(Json observed){
  std::lock_guard lock(mx);
  const bool sameOwner=observed.value("provider",std::string{})==last.value("provider",std::string{})&&
      observed.value("desktopVirtualBlocked",false)==last.value("desktopVirtualBlocked",false);
  if(sameOwner){
   for(const auto* key:{"scene","policyReason","requestedOn","observedAt","foregroundPid","foregroundCreated","foregroundWindow","foregroundImage","foregroundClass","foregroundTransientGraceMs","foregroundCategory","gameObservation","classificationRulesEpoch","gameTargetPid"})
    if(last.contains(key))observed[key]=last[key];
   if(last.contains("ok")&&!last.value("ok",true)){
    observed["ok"]=false;for(const auto* key:{"error","reason"})if(last.contains(key))observed[key]=last[key];
   }
  }
  observed["mode"]=name(selected.load());observed["pending"]=settled<revision.load();
  observed["backendReadbackFresh"]=true;observed["backendObservedAt"]=wall();observed["sequence"]=++sequence;
  backendEpoch.fetch_add(1);last=observed;lastPublicationRevision=0;return observed;
 }
 Json state(){std::lock_guard lock(mx);auto out=last;out["mode"]=name(selected.load());out["pending"]=settled<revision.load();return out;}
 Json records(){std::lock_guard lock(mx);auto out=history;if(historyStart){auto first=out.begin();std::rotate(first,first+static_cast<Json::difference_type>(historyStart),out.end());}return out;}
 Mode current()const{return selected.load();}
 void requestStop(){
  {std::lock_guard lock(mx);stopping.store(true);desktopSettle=std::chrono::steady_clock::time_point::max();}
  cv.notify_all();
 }
 void stop(){requestStop();if(worker.joinable())worker.join();}
};
}
