#define NOMINMAX
#include "mouse_mode_policy.h"
#include "log_snapshot_state.h"
#include "mouse_mode_foreground_rules.h"
#include "mouse_mode_application_rules.h"
#include "external_controller_priority_policy.h"
#include "sleep_power_state.h"
#include "sleep_power_state.h"
#include <iostream>
#include <future>
#include <vector>

// Only OS identity and existing game/rule snapshots are memory leaves. The
// production consumer below is extracted verbatim from main.cpp by the runner.
// The policy matrix models an absent Dual; physical Sony gates run in the full TU.
namespace ymcc::sonydual::desktop { inline std::uint64_t preferred(){return 0;} }
using HWND=void*;
static ymcc::mousePolicy::Context applicationForeground;
static std::uintptr_t applicationWindow=0;
static unsigned applicationForegroundReads=0;
static HWND GetForegroundWindow(){return reinterpret_cast<HWND>(applicationWindow);}
static std::uint64_t GetTickCount64(){
 return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
static bool mouseModeSteamDeckBlocked(){return applicationForeground.steam;}
namespace ymcc::mousePolicy {
 inline Context observeForeground(bool steam,bool inspectIdentity=true){if(steam||!inspectIdentity){Context c;c.steam=steam;return c;}++applicationForegroundReads;auto c=applicationForeground;c.steam=steam;return c;}
 inline std::wstring lower(std::wstring s){std::transform(s.begin(),s.end(),s.begin(),[](wchar_t c){return static_cast<wchar_t>(towlower(c));});return s;}
}
static std::wstring U2W(const std::string& s){return {s.begin(),s.end()};}
enum class NativeGameDiscoveryState{Complete,Pending,Unavailable};
static const char* nativeGameDiscoveryStateName(NativeGameDiscoveryState state){return state==NativeGameDiscoveryState::Complete?"complete":state==NativeGameDiscoveryState::Pending?"pending":"unavailable";}
struct NativeGameValveSnapshot{
 struct {std::uint32_t pid=0;std::uint64_t processCreated=0;std::wstring path;}game;
 NativeGameDiscoveryState discoveryState=NativeGameDiscoveryState::Complete;
 unsigned long long generation=1,rulesEpoch=100;
 std::uint64_t qualificationObservedAt=0;
};
static NativeGameValveSnapshot g_gameValveTarget;
static std::atomic<std::shared_ptr<const NativeGameValveSnapshot>> g_gameValveObservation;
// This fixture still runs the ordinary JoyXoff foreground path. The desktop
// proof and its actual native consumers have their own production fixture.
namespace ymcc::gameInventory {static std::atomic<std::uint64_t> invalidation{0};}
namespace ymcc::desktopMouse {enum class DeckState {Unknown,Clear,Owned};}
static std::atomic<std::uint64_t> g_desktopMouseBoundary{0},g_desktopMouseSafety{0},g_desktopMouseSummonUntil{0},g_desktopMouseFocusEpoch{0};
static std::atomic<std::uint64_t> g_nativeDesktopMouseVisibilityEpoch{0},g_desktopMouseBootProfileEpoch{0};
static bool desktopMouseYmccPresentation(){return false;}
static std::atomic<bool> g_desktopMouseBackendSelected{false},g_desktopMouseFseParked{false};
namespace ymccBackgroundUi {
 static bool fse=false;
 static bool queryFseActive(bool,bool){return fse;}
}
static std::atomic<bool> g_desktopMouseFeeding{false};
static bool applicationPowerReady=true,applicationPhysicalDeck=false;
static std::string mouseModeSelectedBackend(){return "joyxoff";}
static bool steamPhysical=false;
static bool physicalDeckSteamMouse(){return steamPhysical;}
static bool desktopMouseDeckUnsupported(bool=true){return applicationPhysicalDeck;}
static bool desktopMouseYmccForeground(){return applicationForeground.ymcc;}
static bool desktopMouseFocusCurrent(const ymcc::mousePolicy::Context& c){
 return c.window&&c.window==applicationWindow&&c.pid==applicationForeground.pid;
}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1&){return applicationPowerReady;}
static bool applicationIsolationSupported=false;
static bool nativeDesktopMouseSupported(){return applicationIsolationSupported;}
static bool applicationExternalPriorityOwnsInput=false;
static std::atomic<bool> g_externalPriorityPolicyEnabled{false};
static std::atomic<std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan>> g_externalPriorityDesktopMouseLoan;
static unsigned applicationMouseCandidateReads=0;
static bool externalPriorityOwnsNativeInput(){return applicationExternalPriorityOwnsInput;}
static std::atomic<std::uint64_t> g_msiNativeForegroundEdge{1};
static std::atomic<std::uint64_t> g_desktopPriorityEvidence{1};
static std::atomic<std::uint64_t> g_desktopPriorityBinding{0};
struct NativeDesktopMouseRequest {
    mutable std::atomic<std::uint64_t> priorityMiss{0};
 std::uint64_t power=0,suspend=0;
 std::shared_ptr<const ymcc::externalpad::DesktopMouseLoan> externalLoan;
 static constexpr unsigned kSourceDisconnected=1,kLeaseReturned=2;
 int mode=0;
 std::wstring reader;
 std::atomic<unsigned> reconnect{0};
 std::atomic<int> input{0};
};
static std::atomic<std::shared_ptr<const NativeDesktopMouseRequest>> g_nativeDesktopMouseRequest;
static int nativeDesktopMouseState(std::shared_ptr<const NativeDesktopMouseRequest>* observed=nullptr){
 const auto r=g_nativeDesktopMouseRequest.load();
 if(observed)*observed=r;
 return r?r->input.load():applicationIsolationSupported?1:0;
}
static bool nativeDesktopMouseRequestMatches(const NativeDesktopMouseRequest&){return false;}
struct NativeDesktopMouseCandidate {
 static constexpr unsigned kWakeStart=2;
 std::uint64_t ticket;
 std::wstring route;
};
static auto nativeDesktopMouseStartCandidate(const std::shared_ptr<const NativeDesktopMouseRequest>&,std::uint64_t){
 ++applicationMouseCandidateReads;
 return std::shared_ptr<const NativeDesktopMouseCandidate>{};
}
static auto nativeDesktopMouseCandidate(std::uint64_t power,const std::wstring* =nullptr,unsigned=0,bool=false){
 return nativeDesktopMouseStartCandidate({},power);
}
static std::string inputHostConfiguredPersona(){return "disabled";}
static struct {
 ymcc::desktopMouse::DeckState result=ymcc::desktopMouse::DeckState::Unknown;
 auto state(std::uint64_t,std::uint64_t,std::uint64_t*)const{return result;}
} g_desktopMouseDeckProof;
static std::uint64_t desktopMouseDeckPower(const ymcc::sleeppower::SharedPowerV1& p){return p.generation;}
static void desktopMouseRefreshDeckProof(const ymcc::sleeppower::SharedPowerV1&){}
// The fixture models the cached identity without calling the OS observer.
namespace ymcc::mousePolicy {struct ForegroundImageIdentity {std::wstring decoded;};}
static std::shared_ptr<const ymcc::mousePolicy::ForegroundImageIdentity> applicationImageIdentity;
static auto desktopMouseObserveIdentity(std::uint64_t,std::uint64_t,bool,ymcc::mousePolicy::Mode,
 std::shared_ptr<const ymcc::mousePolicy::ForegroundImageIdentity>& identity,
 const ymcc::sleeppower::SharedPowerV1& = {},std::uint64_t = 0){
 identity=applicationImageIdentity;
 return ymcc::mousePolicy::observeForeground(false);
}
static void desktopMouseObserveFocusVerdict(const ymcc::mousePolicy::Context&){}
static std::uint64_t desktopMouseGameProofRemaining(const NativeGameValveSnapshot*,std::uint64_t,std::uint64_t,std::uint64_t,std::uint64_t,bool){return 0;}
static void desktopMouseScheduleCursorHook(){}
static bool desktopMouseGameClear(const NativeGameValveSnapshot*,std::uint64_t,std::uint64_t,std::uint64_t,std::uint64_t){return false;}
static bool desktopMouseStartMenuSurface(const std::wstring&,bool){return false;}
static void desktopMouseRefreshGameProof(const ymcc::mousePolicy::Context&,const NativeGameValveSnapshot*,bool,const ymcc::sleeppower::SharedPowerV1&){}
static void desktopMouseBoundary(){}
static std::mutex g_gameValveMx,g_gameRulesMx;
static std::atomic<unsigned long long>g_gameRulesEpoch{100};
static std::atomic<int>g_mousePolicyMode{1};
static ymcc::mousePolicy::VirtualTakeover g_desktopMouseTakeover;
static unsigned mouseRuleWakes=0;
static struct {void wake(){++mouseRuleWakes;}void desktopProviderAvailable(){wake();}ymcc::mousePolicy::Mode current()const{return g_mousePolicyMode.load()==1?ymcc::mousePolicy::Mode::Auto:g_mousePolicyMode.load()==2?ymcc::mousePolicy::Mode::On:ymcc::mousePolicy::Mode::Off;}} g_mousePolicy;
static std::vector<std::wstring> applicationWhitelist,applicationConfigured;
static bool applicationRulesFail=false;static unsigned applicationRuleReads=0;
struct NativeGameRulesSnapshot{bool known;std::vector<std::wstring> whitelist,configured;};
static std::shared_ptr<const NativeGameRulesSnapshot> g_gameRulesSnapshot;
static std::vector<std::wstring> sgGameWhitelist(){++applicationRuleReads;if(applicationRulesFail)throw std::runtime_error("rules unavailable");return applicationWhitelist;}
static std::vector<std::wstring> nativeConfiguredGameExes(){++applicationRuleReads;return applicationConfigured;}
struct MouseAutoRulesState {nlohmann::json data={{"blacklist",nlohmann::json::array()},{"whitelist",nlohmann::json::array()}};ymcc::mousePolicy::AutoOverrides overrides;std::string error;};
static std::atomic<std::shared_ptr<const MouseAutoRulesState>> g_mouseAutoRules{std::make_shared<const MouseAutoRulesState>()};
#include "mouse_mode_application_consumer.inc"

using namespace ymcc::mousePolicy;
using json=nlohmann::json;
static std::mutex g_gamepadSettingsMx;
static bool mouseRuleWriteFails=false;
static json persistedMouseRules=json::object();
static std::string W2U(const std::wstring& s){return {s.begin(),s.end()};}
static bool ymSettingsPatchSection(const char* section,const json& patch,const std::function<bool(const json&)>& admit,
        const std::function<bool()>& current = {}){
 if(std::string(section)!="gamepad"||!admit(persistedMouseRules)||mouseRuleWriteFails||(current&&!current()))return false;
 persistedMouseRules.update(patch);return true;
}
#include "mouse_auto_rules_consumer.inc"
static unsigned cases=0;
static void need(bool v,const char* reason){if(!v)throw std::runtime_error(reason);++cases;}
static bool until(const std::function<bool()>& f){const auto end=std::chrono::steady_clock::now()+std::chrono::seconds(4);while(std::chrono::steady_clock::now()<end){if(f())return true;std::this_thread::sleep_for(std::chrono::milliseconds(5));}return false;}

static void isolationStopCases(){
 applicationIsolationSupported=true;
 const auto previousGame=g_gameValveObservation.exchange(nullptr);
 auto request=std::make_shared<NativeDesktopMouseRequest>();
 g_nativeDesktopMouseRequest.store(request);
 for(bool ymcc:{false,true})for(const auto mode:{Mode::Auto,Mode::On})for(const int state:{ExclusiveInputStopping,ExclusiveInputYielding}){
  g_desktopMouseBackendSelected=ymcc;g_mousePolicyMode=mode==Mode::Auto?1:2;request->input=state;
  applicationForeground={};applicationForeground.foregroundPending=true;
  const auto backend=ymcc?"ymcc":"joyxoff";
  const auto identityReads=applicationForegroundReads;
  const auto first=mouseModeObserveForeground();
  if(!ymcc){
   need(!first.desktopScoped()&&first.exclusiveInput==0,
        "joyxoff-does-not-consume-a-native-isolation-lease-or-proof");
   const bool automatic=mode==Mode::Auto;
  need(awaitForeground(mode,first)==automatic&&applicationForegroundReads==identityReads+1,
        "joyxoff-only-holds-enable-for-unresolved-focus-in-auto");
   continue;
  }
  ++g_desktopMouseFocusEpoch;
  need(first==mouseModeObserveForeground(),"isolation-stop-is-independent-of-foreground-epoch");
  need(!awaitForeground(mode,first)&&std::string_view(decide(mode,first).reason)=="desktop_exclusive_input_lost",
       "isolation-stop-uses-source-revocation-not-foreground-unknown");
  Runtime worker;
  std::atomic<bool> active{true},fail{true};
  std::atomic<unsigned> attempts{0},observations{0};
  std::atomic<std::uint64_t> tick{0};
  Deps deps;
  deps.observe=[&]{++g_desktopMouseFocusEpoch;++observations;return mouseModeObserveForeground();};
  deps.apply=[&](bool on,const auto& valid){
   const bool current=!on&&valid();
   const bool ok=current&&!fail.load();
   if(current)++attempts;
   if(ok)active=false;
   return Json{{"ok",ok},{"on",active.load()},{"stateKnown",true},{"controlAllowed",true},{"backend",backend}};
  };
  deps.now=[&]{return std::chrono::steady_clock::time_point{std::chrono::milliseconds(tick.load())};};
  worker.start(std::move(deps),mode);
  worker.desktopProviderAvailable();
  need(until([&]{return worker.state().value("policyReason",std::string{})=="desktop_exclusive_input_lost";})&&attempts==1&&active,
       "isolation-stop-dispatches-even-as-focus-changes-on-every-read");
  tick=999;const auto before=observations.load();worker.desktopProviderAvailable();
  need(until([&]{return observations>before;})&&attempts==1,"focus-change-does-not-accelerate-isolation-stop-retry");
  tick=1000;fail=false;worker.desktopProviderAvailable();
  need(until([&]{return !active.load()&&worker.state().value("ok",false);})&&attempts==2,
       "isolation-stop-retry-confirms-provider-closed");
  worker.stop();
  need(applicationForegroundReads==identityReads,"isolation-stop-does-not-read-or-classify-foreground");
 }
 g_nativeDesktopMouseRequest.store({});g_desktopMouseBackendSelected=false;g_mousePolicyMode=1;applicationIsolationSupported=false;
 g_gameValveObservation.store(previousGame);
}

static std::vector<std::string> releaseRetryScenarios;
struct ReleaseRetryFixture {
 std::mutex mx;Context foreground{1,10,100,true,false,false};
 std::atomic<bool> active{false},fails{false},known{true},closeDespiteFailure{false},failEnable{false},throwsClose{false};
 std::atomic<unsigned> enables{0},closes{0},releases{0},published{0},changeOnObservation{0};
 std::atomic<int> provider{0};std::atomic<std::uint64_t> nowMs{0},injectedSequence{0},publishedSequence{0};
 std::atomic<bool> injectReadback{false},stalePublished{false},changeDuringClose{false},modeDuringClose{false};
 Runtime runtime;
 static Context desktop(){return Context{1,10,100,true,false,false};}
 static Context game(){auto c=Context{2,20,200,false,false,false};c.game=true;c.identityKnown=true;c.foregroundImage="c:/games/title.exe";return c;}
 Json receipt(bool ok){return {{"ok",ok},{"on",known.load()&&active.load()},{"stateKnown",known.load()},{"controlAllowed",true},{"provider","ymcc"},{"backend",provider.load()?"gamebar":"joyxoff"},{"error",ok?"":"close unavailable"}};}
 ReleaseRetryFixture(){
  runtime.start({[&]{std::lock_guard lock(mx);if(changeOnObservation.load()&&changeOnObservation.fetch_sub(1)==1)foreground=desktop();return foreground;},
   [&](bool on,const std::function<bool()>& valid){
    if(on){++enables;if(!failEnable.load()&&valid&&valid())active=true;return receipt(!failEnable.load());}
    ++closes;if(throwsClose.load())throw std::runtime_error("provider unavailable");if(!fails.load()||closeDespiteFailure.load())active=false;
    auto result=receipt(!fails.load());
    if(injectReadback.exchange(false)){
     // An external provider read wins while the old OFF result is in flight.
     provider=1;active=true;injectedSequence=runtime.acceptBackendReadback(receipt(true)).at("sequence").get<std::uint64_t>();
    }
    if(changeDuringClose.exchange(false)){std::lock_guard lock(mx);foreground=desktop();}
    if(modeDuringClose.exchange(false)){
     {std::lock_guard lock(mx);foreground=desktop();}
     runtime.request(Mode::On);
    }
    return result;
   },[&]{++releases;if(!fails.load())active=false;return Json{{"ok",!fails.load()},{"on",false},{"stateKnown",false},{"provider","steam"},{"controlAllowed",false}};},
   [&](const Json& result){++published;if(injectedSequence.load()&&result.value("backend",std::string{})=="joyxoff")stalePublished=true;publishedSequence=result.at("sequence").get<std::uint64_t>();},
   [&](const Json& result){return result.value("backend",std::string{})==(provider.load()?"gamebar":"joyxoff");},
   [&]{return std::chrono::steady_clock::time_point{std::chrono::milliseconds(nowMs.load())};}},Mode::Off);
  need(runtime.set(Mode::Auto).value("on",false),"release-retry-desktop-auto-starts");
  settle();
 }
 void settle(){need(until([&]{if(runtime.state().value("pending",true))return false;const auto records=runtime.records();return records.empty()||publishedSequence.load()>=records.back().at("sequence").get<std::uint64_t>();}),"release-retry-worker-settles");}
 void move(Context c){{std::lock_guard lock(mx);foreground=std::move(c);}runtime.wake();settle();}
 void tick(std::uint64_t at){nowMs=at;runtime.wake();settle();}
 // Stop before any dependency captured by the worker is destroyed.
 ~ReleaseRetryFixture(){runtime.stop();}
};
static void releaseRetryCases(const std::string& scenario={}){
 const auto selected=[&](const char* name){return scenario.empty()||scenario==name;};
 if(selected("stable-game-provider-recovers")){
  ReleaseRetryFixture f;f.fails=true;const auto before=f.closes.load();f.move(ReleaseRetryFixture::game());
  need(f.closes.load()==before+1&&f.active.load()&&!f.runtime.state().value("ok",true),"release-retry-first-game-close-fails-and-stays-on");
  f.tick(999);need(f.closes.load()==before+1,"release-retry-never-runs-before-backoff");
  // No wake/request/context change: the original cv 1s fallback must recover.
  f.fails=false;f.nowMs=1000;
  need(until([&]{return !f.active.load()&&f.runtime.state().value("ok",false);}),"release-retry-stable-game-recovers-without-context-change");
  f.settle();
  const auto calls=f.closes.load(),events=f.published.load();f.tick(1000000);f.tick(2000000);
  need(f.closes.load()==calls&&f.published.load()==events,"release-retry-success-is-silent");
  const auto observedAt=f.runtime.state().at("backendObservedAt");auto other=ReleaseRetryFixture::game();other.window=3;f.move(other);
  need(f.closes.load()==calls&&!f.runtime.state().value("backendReadbackFresh",true)&&f.runtime.state().at("backendObservedAt")==observedAt,"release-retry-confirmed-off-still-reuses-provider");
  releaseRetryScenarios.push_back("stable-game-provider-recovers");
 }
 if(selected("permanent-failure-backoff")){
  ReleaseRetryFixture f;f.fails=true;f.move(ReleaseRetryFixture::game());auto calls=f.closes.load();std::uint64_t at=0;
  for(unsigned i=0;i<8;++i)f.tick(0);
  need(f.closes.load()==calls,"release-retry-event-storm-does-not-refund-backoff");
  for(const unsigned delay:{1000u,2000u,4000u,8000u,16000u,30000u,30000u}){
   for(unsigned step=1000;step<delay;step+=1000){f.tick(at+step);need(f.closes.load()==calls,"release-retry-permanent-failure-does-not-scan-every-second");}
   f.tick(at+delay-1);need(f.closes.load()==calls,"release-retry-capped-deadline-not-early");
   at+=delay;f.tick(at);++calls;
   need(f.closes.load()==calls&&f.active.load()&&!f.runtime.state().value("ok",true),"release-retry-permanent-failure-remains-visible-at-bounded-rate");
  }
  f.tick(at+1000000);need(f.closes.load()==calls+1,"release-retry-long-starvation-has-no-catchup-storm");
  releaseRetryScenarios.push_back("permanent-failure-backoff");
 }
 if(selected("current-context-and-mode")){
  ReleaseRetryFixture f;f.fails=true;f.move(ReleaseRetryFixture::game());const auto closes=f.closes.load();
  f.move(ReleaseRetryFixture::desktop());const auto enables=f.enables.load();f.tick(1000000);
  need(f.active.load()&&f.enables.load()==enables&&f.closes.load()==closes,"release-retry-old-off-cannot-close-new-allowed-context");
  f.move(ReleaseRetryFixture::game());
  {std::lock_guard lock(f.mx);f.foreground=ReleaseRetryFixture::desktop();}
  need(f.runtime.set(Mode::On).value("on",false),"release-retry-new-manual-on-wins");const auto manualCloses=f.closes.load();f.tick(2000000);
  need(f.active.load()&&f.closes.load()==manualCloses,"release-retry-old-auto-off-cannot-overwrite-new-mode");
  f.move(ReleaseRetryFixture::game());
  f.runtime.set(Mode::Auto);f.tick(3000000); // New game OFF fails; change focus during its next dispatch admission.
  const auto guardedCloses=f.closes.load();f.changeOnObservation=2;f.tick(4000000);
  need(f.active.load()&&f.closes.load()==guardedCloses&&f.runtime.state().value("scene",std::string{})=="desktop","release-retry-reobserves-before-off-dispatch");
  // Same HWND/PID with a new rule epoch is a new policy context.
  auto rule=ReleaseRetryFixture::desktop();rule.customRule=-1;f.move(rule);
  rule.customRule=1;++rule.customRulesEpoch;f.move(rule);const auto ruleCloses=f.closes.load();f.tick(5000000);
  need(f.active.load()&&f.closes.load()==ruleCloses,"release-retry-new-rule-context-retires-old-off");
  f.move(ReleaseRetryFixture::game());f.fails=false;f.changeDuringClose=true;f.tick(6000000);
  need(f.active.load()&&f.runtime.state().value("scene",std::string{})=="desktop","release-retry-reobserves-after-off-io");
  f.fails=true;f.move(ReleaseRetryFixture::game());f.fails=false;f.modeDuringClose=true;f.tick(7000000);
  need(f.active.load()&&f.runtime.current()==Mode::On&&f.runtime.state().value("mode",std::string{})=="on","release-retry-inflight-old-off-cannot-publish-over-new-mode");
  releaseRetryScenarios.push_back("current-context-and-mode");
 }
 if(selected("explicit-off-and-steam")){
  ReleaseRetryFixture f;f.fails=true;f.move(ReleaseRetryFixture::game());const auto before=f.closes.load();
  const auto explicitOff=f.runtime.set(Mode::Off);
  need(f.closes.load()==before+1&&!explicitOff.value("ok",true)&&f.active.load(),"release-retry-explicit-off-is-immediate");
  f.fails=false;f.tick(1000);need(!f.active.load()&&f.runtime.state().value("ok",false),"release-retry-explicit-off-recovers");
  f.move(ReleaseRetryFixture::desktop());
  need(f.runtime.set(Mode::On).value("on",false),"release-retry-desktop-on-starts-before-steam-transfer");
  f.fails=true;auto steam=ReleaseRetryFixture::desktop();steam.steam=true;f.move(steam);const auto releases=f.releases.load();
  need(releases>0&&!f.runtime.state().value("ok",true)&&f.active.load(),"release-retry-steam-failure-keeps-local-release-obligation");
  f.tick(1999);need(f.releases.load()==releases,"release-retry-steam-failure-obeys-backoff");
  f.fails=false;f.tick(2000);need(f.releases.load()==releases+1&&!f.active.load()&&!f.runtime.state().value("stateKnown",true),"release-retry-steam-recovers-without-claiming-steam-state");
  const auto enables=f.enables.load();f.tick(1000000);
  need(f.releases.load()==releases+1&&f.enables.load()==enables,"release-retry-successful-steam-release-is-silent");
  releaseRetryScenarios.push_back("explicit-off-and-steam");
 }
 if(selected("unknown-and-confirmed-off")){
  ReleaseRetryFixture f;f.fails=true;f.known=false;f.move(ReleaseRetryFixture::game());const auto calls=f.closes.load();
  need(!f.runtime.state().value("stateKnown",true),"release-retry-unknown-close-is-not-confirmed-off");
  f.fails=false;f.known=true;f.tick(1000);need(f.closes.load()==calls+1&&!f.active.load(),"release-retry-unknown-close-recovers");
  f.move(ReleaseRetryFixture::desktop());f.fails=true;f.closeDespiteFailure=true;f.move(ReleaseRetryFixture::game());const auto offCalls=f.closes.load();f.tick(1000000);
  need(f.closes.load()==offCalls&&!f.active.load()&&!f.runtime.state().value("ok",true),"release-retry-failed-command-with-known-off-has-no-pending-io");
  f.runtime.set(Mode::Off);f.fails=false;f.closeDespiteFailure=false;f.failEnable=true;f.move(ReleaseRetryFixture::desktop());f.runtime.set(Mode::Auto);const auto enables=f.enables.load();f.tick(2000000);
  need(f.enables.load()==enables&&!f.active.load()&&!f.runtime.state().value("ok",true),"release-retry-never-replays-failed-enable");
  f.failEnable=false;f.runtime.set(Mode::On);f.throwsClose=true;f.runtime.set(Mode::Off);const auto thrownCalls=f.closes.load();f.tick(2000999);
  need(f.closes.load()==thrownCalls&&!f.runtime.state().value("stateKnown",true),"release-retry-exception-without-provider-identity-keeps-backoff");
  f.throwsClose=false;f.tick(2001000);need(f.closes.load()==thrownCalls+1&&!f.active.load(),"release-retry-provider-exception-recovers");
  releaseRetryScenarios.push_back("unknown-and-confirmed-off");
 }
 if(selected("readback-epoch-fence")){
  ReleaseRetryFixture f;f.fails=true;f.move(ReleaseRetryFixture::game());const auto calls=f.closes.load();
  f.provider=1;f.fails=false;f.tick(0);
  need(f.closes.load()==calls+1&&f.runtime.state().value("backend",std::string{})=="gamebar","release-retry-provider-change-decides-afresh-before-old-deadline");
  f.provider=0;f.move(ReleaseRetryFixture::desktop());f.fails=true;f.move(ReleaseRetryFixture::game());
  f.fails=false;f.injectReadback=true;f.tick(1000);
  need(f.injectedSequence.load()>0&&!f.stalePublished.load()&&!f.active.load()&&f.runtime.state().value("backend",std::string{})=="gamebar","release-retry-old-result-cannot-overwrite-new-readback-epoch");
  need(f.runtime.state().at("sequence").get<std::uint64_t>()>f.injectedSequence.load(),"release-retry-new-provider-result-follows-readback-sequence");
  f.move(ReleaseRetryFixture::desktop());f.fails=true;f.move(ReleaseRetryFixture::game());const auto beforeRead=f.closes.load();f.active=false;f.runtime.acceptBackendReadback(f.receipt(true));f.tick(2000000);
  need(f.closes.load()==beforeRead&&!f.active.load(),"release-retry-new-physical-off-readback-clears-pending");
  releaseRetryScenarios.push_back("readback-epoch-fence");
 }
 if(releaseRetryScenarios.empty())throw std::runtime_error("unknown-mouse-policy-selection");
}

static void semiStaticOffCases(){
 std::mutex guard;Context foreground{90,90,900,false,false,false};
 std::atomic<unsigned> applies{0},releases{0};std::atomic<bool> known{true},succeeds{true};std::atomic<int> selectedProvider{0};std::atomic<bool> backendLive{false},injectReadback{false};std::atomic<std::uint64_t> injectedSequence{0};
 Runtime cached;
 auto observe=[&]{std::lock_guard lock(guard);return foreground;};
 auto receipt=[&](bool on){return Json{{"ok",succeeds.load()},{"on",on},{"stateKnown",known.load()},{"controlAllowed",true},{"provider","ymcc"},{"backend",selectedProvider.load()?"gamebar":"joyxoff"}};};
 cached.start({observe,[&](bool on,const std::function<bool()>& valid){++applies;if(on)need(valid&&valid(),"semi-static-enable-still-validates-foreground");backendLive=on;return receipt(on);},[&]{++releases;return receipt(false);},{},[&](const Json& state){if(injectReadback.exchange(false)){backendLive=true;const auto observed=cached.acceptBackendReadback(receipt(true));injectedSequence=observed.at("sequence").get<std::uint64_t>();}return state.value("backend",std::string{})==(selectedProvider.load()?"gamebar":"joyxoff");}},Mode::Off);
 auto move=[&](std::uintptr_t id,bool desktop=false,bool steam=false){{std::lock_guard lock(guard);foreground={id,static_cast<std::uint32_t>(id),id*10,desktop,false,steam};}cached.wake();need(until([&]{return cached.state().value("foregroundPid",0u)==id;}),"semi-static-new-context-receipt-arrives");};
 const auto fresh=cached.set(Mode::Off);need(fresh.value("backendReadbackFresh",false)&&fresh.value("backendObservedAt",0ull)>0,"explicit-off-has-fresh-provider-receipt");
 const auto initial=applies.load();const auto observedAt=fresh.at("backendObservedAt");
 for(unsigned i=0;i<12;++i)move(100+i);
 need(applies.load()==initial,"background-off-contexts-do-not-requery-backends");
 need(!cached.state().value("backendReadbackFresh",true)&&cached.state().at("backendObservedAt")==observedAt,"retained-off-never-claims-fresh-provider-observation");
 cached.set(Mode::Off);need(applies.load()==initial+1&&cached.state().value("backendReadbackFresh",false),"explicit-same-off-forces-fresh-io");
 // Foreground GET is backend evidence, not a mere context label.
 const auto beforeFreshOff=applies.load();const auto freshOff=cached.acceptBackendReadback(receipt(false));move(114);
 need(applies.load()==beforeFreshOff&&cached.state().at("backendObservedAt")==freshOff.at("backendObservedAt"),"fresh-confirmed-off-is-adopted-without-extra-provider-query");
 const auto beforeFreshOn=applies.load();backendLive=true;const auto freshOn=cached.acceptBackendReadback(receipt(true));
 need(freshOn.value("on",false)&&cached.state().value("on",false),"foreground-on-readback-is-admitted");move(115);
 need(applies.load()>beforeFreshOn&&!backendLive.load(),"foreground-on-readback-invalidates-old-off");
 known=false;const auto beforeReadUnknown=applies.load();const auto unknownRead=cached.acceptBackendReadback(receipt(false));
 need(!unknownRead.value("stateKnown",true),"foreground-unknown-remains-unknown");move(116);
 need(applies.load()>beforeReadUnknown&&!cached.state().value("stateKnown",true),"foreground-unknown-cannot-be-overwritten-by-old-known-off");
 known=true;cached.set(Mode::Off);injectReadback=true;const auto beforeInterleaved=applies.load();move(117);
 need(applies.load()==beforeInterleaved+1&&!backendLive.load()&&cached.state().value("backendReadbackFresh",false),"inflight-retained-off-must-not-overwrite-new-readback");
 need(cached.state().at("sequence").get<std::uint64_t>()>injectedSequence.load(),"new-physical-result-orders-after-interleaved-read");
 const auto oldGet=cached.acceptBackendReadback(receipt(false));
 {std::lock_guard lock(guard);foreground.identityKnown=true;foreground.foregroundImage="c:/apps/browser.exe";}
 const auto newOn=cached.set(Mode::On);
 need(oldGet.at("sequence").get<std::uint64_t>()<newOn.at("sequence").get<std::uint64_t>()&&newOn.value("on",false),"late-get-delivery-keeps-lower-sequence-than-new-set");
 const auto stableOnCalls=applies.load();for(unsigned i=0;i<5;++i)cached.acceptBackendReadback(receipt(true));std::this_thread::sleep_for(std::chrono::milliseconds(1100));
 need(applies.load()==stableOnCalls,"stable-on-does-not-become-a-periodic-provider-query");cached.set(Mode::Off);
 selectedProvider=1;const auto beforeProvider=applies.load();move(120);need(applies.load()==beforeProvider+1&&cached.state().value("backend",std::string{})=="gamebar","provider-change-invalidates-retained-off");
 known=false;cached.set(Mode::Off);const auto beforeUnknown=applies.load();move(121);need(applies.load()==beforeUnknown+1&&!cached.state().value("stateKnown",true),"unknown-off-receipt-cannot-be-retained");
 known=true;succeeds=false;cached.set(Mode::Off);const auto beforeFailure=applies.load();move(122);need(applies.load()==beforeFailure+1&&!cached.state().value("ok",true),"failed-off-receipt-cannot-be-retained");
 succeeds=true;cached.set(Mode::Off);cached.set(Mode::Auto);const auto beforeEnable=applies.load();move(130,true);need(applies.load()==beforeEnable+1&&cached.state().value("on",false),"off-cache-never-skips-real-enable");
 const auto beforeDisable=applies.load();move(131);need(applies.load()==beforeDisable+1&&!cached.state().value("on",true),"enabled-provider-must-really-disable-before-retaining-off");
 const auto beforeSteam=releases.load();move(140,true,true);need(releases.load()==beforeSteam+1&&cached.state().value("provider",std::string{})=="steam"&&!cached.state().value("stateKnown",true),"steam-handoff-never-reuses-ymcc-off-receipt");
 const auto stableSteamCalls=releases.load();for(unsigned i=0;i<5;++i){auto read=receipt(false);read["provider"]="steam";read["stateKnown"]=false;read["controlAllowed"]=false;cached.acceptBackendReadback(read);}std::this_thread::sleep_for(std::chrono::milliseconds(1100));need(releases.load()==stableSteamCalls,"stable-steam-does-not-become-a-periodic-release");
 move(141);need(cached.state().value("backendReadbackFresh",false),"return-from-steam-needs-fresh-provider-readback");
 // ON decisions can reuse the provider across different ordinary windows.
 cached.set(Mode::Auto);move(150,true);const auto onApplies=applies.load();const auto onObservedAt=cached.state().at("backendObservedAt");
 for(unsigned i=0;i<6;++i)move(151+i,true);
 need(applies.load()==onApplies&&backendLive.load(),"on-to-on-windows-reuse-confirmed-provider");
 need(!cached.state().value("backendReadbackFresh",true)&&cached.state().at("backendObservedAt")==onObservedAt,"retained-on-preserves-original-observation-time");
 backendLive=false;cached.acceptBackendReadback(receipt(false));move(160,true);
 need(applies.load()==onApplies+1&&backendLive.load(),"explicit-off-readback-invalidates-cached-on");
 {std::lock_guard lock(guard);foreground.window=161;foreground.identityKnown=true;foreground.customRule=-1;}cached.wake();
 need(until([&]{return cached.state().value("scene",std::string{})=="blacklist"&&!backendLive.load();}),"new-blacklist-never-retains-old-on");
 cached.stop();
}
static void nativeLibraryForegroundCases(){
 g_desktopMouseBackendSelected=true;
 applicationIsolationSupported=true;
 g_desktopMouseDeckProof.result=ymcc::desktopMouse::DeckState::Clear;
 for(const auto mode:{Mode::Auto,Mode::On}){
  g_mousePolicyMode=mode==Mode::Auto?1:2;
  auto observe=[&](std::uintptr_t hwnd,const char* cls,const char* image,bool cached=false){
   applicationForeground=Context{hwnd,12356,134414507108477904ull,false,false,false};
   applicationForeground.identityKnown=true;
   applicationForeground.foregroundClass=cls;
   applicationForeground.foregroundImage=image;
   applicationWindow=hwnd;
   applicationImageIdentity=cached?std::make_shared<const ForegroundImageIdentity>(ForegroundImageIdentity{U2W(image)}):nullptr;
   const auto reads=applicationForegroundReads;
   const auto actual=mouseModeObserveForeground();
   need(applicationForegroundReads==reads+1,"native-library-reuses-the-existing-foreground-observation");
   return actual;
  };
  for(const auto* image:{"c:\\soft\\yeman\\yemancc\\customsteamlibrary\\customsteamlibrary.exe",
                         "c:\\soft\\yeman\\yemancc\\SteamLibraryWorkspace.EXE"})for(bool cached:{false,true}){
   const auto library=observe(197394,"YeManSteamLibraryWorkspace",image,cached);
   need(library.gameLibrary&&library.applicationCategory=="game-library"&&!decide(mode,library).on&&
        hasConfirmedFocusRelease(mode,library),"native-library-does-not-compete-for-mouse-lease");
   const auto desktop=observe(197395,"CabinetWClass","c:\\windows\\explorer.exe");
   need(!desktop.gameLibrary&&decide(mode,desktop).on,"leaving-native-library-allows-desktop-without-mode-toggle");
  }
  need(decide(mode,observe(197396,"Notepad","c:\\apps\\customsteamlibrary.exe")).on,
       "library-image-with-unrelated-class-does-not-block-mouse");
  need(decide(mode,observe(197397,"YeManSteamLibraryWorkspace","c:\\apps\\editor.exe")).on,
       "library-class-with-unrelated-image-does-not-block-mouse");
 }
 g_mousePolicyMode=1;g_desktopMouseBackendSelected=false;
 applicationIsolationSupported=false;g_desktopMouseDeckProof.result=ymcc::desktopMouse::DeckState::Unknown;
}
static void applicationScopeCases(){
 nativeLibraryForegroundCases();
 auto observe=[&](const std::string& image,std::uint32_t pid=10,std::uint64_t created=100){
  if(std::unique_lock guard(g_gameRulesMx,std::try_to_lock);guard.owns_lock())
   g_gameRulesSnapshot=std::make_shared<const NativeGameRulesSnapshot>(NativeGameRulesSnapshot{!applicationRulesFail,applicationWhitelist,applicationConfigured});
  g_gameValveObservation.store(std::make_shared<const NativeGameValveSnapshot>(g_gameValveTarget));
  applicationForeground=Context{900,pid,created,false,false,false};applicationForeground.identityKnown=true;
  applicationForeground.explorer=applicationForeground.desktop=lower(U2W(image))==L"c:\\windows\\explorer.exe";
  applicationForeground.foregroundImage=image;applicationWindow=900;return mouseModeObserveForeground();
 };
 g_gameValveTarget={};g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();
 auto browser=observe("c:\\apps\\chrome.exe");need(decide(Mode::Auto,browser).on,"ordinary-browser-with-no-game-enables");
 const auto confirmedGameCases=[&]{
 for(int mode:{0,1,2}){
  g_mousePolicyMode=mode;const auto wakes=mouseRuleWakes;mousePolicyWakeConfirmedGame();
  need(mouseRuleWakes==wakes+static_cast<unsigned>(mode==1),"confirmed-game-wakes-only-auto");
 }
 g_gameValveTarget.game={20,200,L"C:\\games\\title.exe"};
 g_gameValveTarget.qualificationObservedAt=1;
 for(bool supportsIsolation:{false,true})for(int mode:{1,2}){
  applicationIsolationSupported=supportsIsolation;
  g_mousePolicyMode=mode;
  const auto selected=mode==1?Mode::Auto:Mode::On;
  const auto confirmed=observe("c:\\apps\\chrome.exe");
  need(!confirmed.gameRunning&&decide(selected,confirmed).on,"joyxoff-background-game-does-not-pause-resolved-app");
  const auto explorer=observe("c:\\Windows\\explorer.exe");
  need(explorer.explorer&&decide(selected,explorer).on,"joyxoff-background-game-does-not-pause-explorer");
  const auto game=observe("c:\\games\\title.exe",20,200);
  need(game.game==(mode==1)&&decide(selected,game).on==(mode==2),"joyxoff-only-yields-to-foreground-game-in-auto");
  applicationForeground.foregroundPending=true;applicationForeground.identityKnown=false;
  const auto pending=mouseModeObserveForeground();
  need(awaitForeground(selected,pending)==(mode==1)&&decide(selected,pending).on==(mode==2),"joyxoff-background-game-does-not-bypass-async-grace");
  applicationForeground=confirmed;applicationWindow=901;
  const auto replaced=mouseModeObserveForeground();
  need(!replaced.gameRunning&&awaitForeground(selected,replaced)==(mode==1)&&decide(selected,replaced).on==(mode==2),"joyxoff-replaced-focus-does-not-reuse-game-verdict");
  need(!decide(selected,observe("c:\\Steam\\steam.exe")).on,"joyxoff-yields-to-frontmost-platform-in-both-modes");
  g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Pending;
  need(decide(selected,observe("c:\\apps\\chrome.exe")).on,"pending-game-discovery-does-not-block-ordinary-foreground");
  g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Complete;
 }
 applicationIsolationSupported=false;
 g_gameValveTarget={};g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();
 g_mousePolicyMode=1;
 };
 const auto skippedReads=applicationRuleReads,skippedIdentityReads=applicationForegroundReads;
 g_mousePolicyMode=0;observe("c:\\apps\\ordinary.exe");
 need(applicationRuleReads==skippedReads&&applicationForegroundReads==skippedIdentityReads,"manual-off-does-not-query-foreground-or-load-categories");
 g_mousePolicyMode=2;const auto manualBrowser=observe("c:\\apps\\ordinary.exe");
 need(applicationForegroundReads==skippedIdentityReads+1&&decide(Mode::On,manualBrowser).on,"manual-on-allows-ordinary-resolved-focus");
 need(applicationRuleReads==skippedReads,"manual-on-skips-game-classification");
 need(!decide(Mode::On,observe("c:\\Steam\\Steam.EXE")).on,"manual-on-yields-to-exact-platform-name");
 need(!decide(Mode::On,observe("c:\\Steam\\steamwebhelper.exe")).on,"manual-on-yields-to-steam-webhelper");
 need(decide(Mode::On,observe("c:\\Steam\\title.exe")).on,"manual-on-does-not-blacklist-the-steam-folder");
 need(decide(Mode::On,observe("c:\\apps\\steam-game.exe")).on,"manual-on-does-not-blacklist-prefix-matches");
 need(decide(Mode::On,observe("c:\\Windows\\explorer.exe")).on,"manual-on-allows-file-explorer");
 applicationWindow=901;
 need(decide(Mode::On,mouseModeObserveForeground()).on,"manual-on-keeps-output-for-replaced-focus");
 applicationPowerReady=false;
 need(std::string_view(decide(Mode::On,observe("c:\\apps\\ordinary.exe")).reason)=="power_not_ready","compatibility-manual-on-checks-shared-power");
 applicationPowerReady=true;applicationPhysicalDeck=true;
 steamPhysical=true;
 for(const auto mode:{Mode::Auto,Mode::On,Mode::Off}){
   auto physical=mouseModeObserveForeground();
   need(physical.steam&&!decide(mode,physical).on&&std::string_view(decide(mode,physical).reason)=="steamdeck_managed",
       "physical Deck gives Steam ownership independent of saved mode");
 }
 steamPhysical=false;
 need(std::string_view(decide(Mode::On,observe("c:\\apps\\ordinary.exe")).reason)=="physical_steamdeck","compatibility-manual-on-yields-on-physical-deck");
 applicationPhysicalDeck=false;g_desktopMouseSummonUntil=GetTickCount64()+10000;
 need(std::string_view(decide(Mode::On,observe("c:\\apps\\ordinary.exe")).reason)=="ymcc_foreground_paused","compatibility-manual-on-honors-ymcc-summon");
 g_desktopMouseSummonUntil=0;
 g_mousePolicyMode=1;
 confirmedGameCases();
 {
  std::promise<void> locked,release;auto ready=locked.get_future();auto done=release.get_future();
  std::thread owner([&]{std::lock_guard lock(g_gameRulesMx);locked.set_value();done.wait_for(std::chrono::milliseconds(500));});ready.wait();
  const auto begin=std::chrono::steady_clock::now();const auto stable=observe("c:\\apps\\chrome.exe");const auto elapsed=std::chrono::steady_clock::now()-begin;
  release.set_value();owner.join();need(decide(Mode::Auto,stable).on&&elapsed<std::chrono::milliseconds(100),"brief-game-rule-owner-lock-does-not-flicker-confirmed-app-off");
 }
 const auto reads=applicationRuleReads;for(int i=0;i<5;++i)observe("c:\\apps\\chrome.exe");need(applicationRuleReads==reads,"unchanged-rules-epoch-does-not-reparse-lists");
 for(const auto* exe:{"notepad.exe","WINWORD.EXE","ChatGPT.exe","explorer.exe","settings.exe","unknown-editor.exe"})need(decide(Mode::Auto,observe(std::string("c:\\apps\\")+exe)).on,"ordinary-game-blacklist-or-unknown-app-keeps-mouse");
 for(const auto& profile:ymcc::gameApplications::emulatorProfiles())for(const auto& exe:profile.executableNames){
  const auto file=profile.executablePrefix?exe+"-test.exe":exe;const auto c=observe(std::string("c:\\emu\\")+file);
  need(c.emulator&&!decide(Mode::Auto,c).on,"shared-emulator-profile-blocked-before-game-threshold");
 }
 for(const auto& rule:ymcc::gameApplications::gameLibraries()){
  const std::string name(rule.begin(),rule.end());const auto c=observe("c:\\apps\\"+name+".exe");
  need(c.gameLibrary&&!decide(Mode::Auto,c).on,"shared-library-blacklist-is-mouse-blacklist");
 }
 auto platform=observe("c:\\Steam\\steam.exe");need(!decide(Mode::On,platform).on,"manual-on-yields-to-platform-blacklist");
 need(decide(Mode::On,observe("c:\\emu\\rpcs3.exe")).on,"manual-on-ignores-emulator-blacklist");

 need(decide(Mode::Auto,observe("c:\\apps\\steam-game.exe")).on,"platform-rules-do-not-block-similar-game-or-app-names");
 g_gameValveTarget.game={20,200,L"c:\\games\\title.exe"};
 g_gameValveTarget.qualificationObservedAt=1;
 need(decide(Mode::Auto,observe("c:\\apps\\chrome.exe")).on,"background-game-does-not-disable-normal-app");
 auto game=observe("c:\\games\\title.exe",20,200);need(game.game&&!decide(Mode::Auto,game).on,"same-top-game-instance-foreground-disables");
 need(!observe("c:\\apps\\replacement.exe",20,201).game,"reused-pid-does-not-match-old-game-birth");
 need(!observe("c:\\apps\\replacement.exe",20,200).game,"same-pid-and-birth-with-wrong-path-is-not-game-proof");
 applicationWhitelist={L"renamed-emu",L"custom-game*"};applicationConfigured={L"configured-game"};++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();
 for(const auto* exe:{"renamed-emu.exe","custom-game-two.exe","configured-game.exe"})need(!decide(Mode::Auto,observe(std::string("c:\\apps\\")+exe)).on,"shared-white-and-configured-games-block-auto-mouse");
 applicationConfigured.push_back(L"explorer");++g_gameRulesEpoch;
 const auto misclassifiedExplorer=observe("c:\\Windows\\explorer.exe");
 need(misclassifiedExplorer.game&&misclassifiedExplorer.explorer&&decide(Mode::Auto,misclassifiedExplorer).on&&
      !hasConfirmedFocusRelease(Mode::Auto,misclassifiedExplorer),"verified-explorer-is-not-a-game-release-even-if-listed");
 need(!decide(Mode::Auto,observe("c:\\apps\\explorer.exe")).on,"same-named-user-program-does-not-get-explorer-exemption");
 applicationWhitelist.clear();applicationConfigured.clear();++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();need(decide(Mode::Auto,observe("c:\\apps\\renamed-emu.exe")).on,"removed-whitelist-rule-is-not-a-permanent-mouse-exclusion");
 auto emulator=observe("c:\\emu\\rpcs3.exe");auto steam=observe("c:\\Steam\\steam.exe");auto ordinary=observe("c:\\apps\\chrome.exe");
 for(const auto state:{NativeGameDiscoveryState::Pending,NativeGameDiscoveryState::Unavailable}){
  g_gameValveTarget.discoveryState=state;
  const auto pendingBrowser=observe("c:\\apps\\chrome.exe");
  need(!pendingBrowser.classificationKnown&&decide(Mode::Auto,pendingBrowser).on,"ordinary-browser-pending-detection-enables");
  need(decide(Mode::Auto,observe("c:\\apps\\unknown.exe")).on,"unlisted-readable-app-defaults-to-allow");
  const auto unqualified=observe("c:\\games\\title.exe",20,200);
  need(!unqualified.classificationKnown&&!unqualified.game&&unqualified.gameTargetPid==0,
       "pending-or-unavailable-publication-does-not-qualify-game-identity");
  need(decide(Mode::Auto,observe("c:\\games\\title.exe",20,201)).on,"pending-game-snapshot-cannot-block-reused-pid");
  need(!decide(Mode::Auto,observe("c:\\Steam\\steam.exe")).on,"platform-block-does-not-wait-for-game-discovery");
  need(!decide(Mode::Auto,observe("c:\\emu\\rpcs3.exe")).on,"emulator-block-does-not-wait-for-game-discovery");
 }
 // Missing shared observations also leave unlisted apps usable.
 observe("c:\\apps\\chrome.exe");g_gameValveObservation.store(nullptr);
 need(decide(Mode::Auto,mouseModeObserveForeground()).on,"missing-shared-game-snapshot-does-not-block-browser");
 // Mouse overrides cannot bypass a positive classification. An explicit
 // current game-name rule still applies when exact selection is unqualified.
 applicationWhitelist={L"title"};++g_gameRulesEpoch;
 const auto savedOverrides=g_mouseAutoRules.load();auto overrides=std::make_shared<MouseAutoRulesState>();
 overrides->overrides.blacklist={L"chrome.exe"};overrides->overrides.whitelist={L"title.exe",L"rpcs3.exe",L"steam.exe"};g_mouseAutoRules.store(overrides);
 need(!decide(Mode::Auto,observe("c:\\apps\\chrome.exe")).on,"dedicated-browser-blacklist-blocks-pending-foreground");
 for(const auto& c:{observe("c:\\games\\title.exe",20,200),observe("c:\\emu\\rpcs3.exe"),observe("c:\\Steam\\steam.exe")})
  need(c.customRule==1&&!decide(Mode::Auto,c).on&&decide(Mode::On,c).on==!c.gameLibrary,"platform-exclusion-precedes-whitelisting-in-both-modes");
 g_mouseAutoRules.store(savedOverrides);
 g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Complete;
 // A current rules publication can classify. An epoch advance makes the
 // old rules and old target advisory until a current snapshot is published.
 applicationWhitelist={L"retained-game"};++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();
 need(observe("c:\\games\\retained-game.exe").game&&observe("c:\\games\\title.exe",20,200).game,
      "current-rules-and-exact-identity-positive-before-epoch-invalidation");
 {
  std::promise<void> locked,release;auto ready=locked.get_future();auto done=release.get_future();++g_gameRulesEpoch;
  std::thread owner([&]{std::lock_guard lock(g_gameRulesMx);locked.set_value();done.wait_for(std::chrono::milliseconds(500));});ready.wait();
  const auto browserWhileBusy=observe("c:\\apps\\chrome.exe");const auto ruleWhileBusy=observe("c:\\games\\retained-game.exe");const auto gameWhileBusy=observe("c:\\games\\title.exe",20,200);
  release.set_value();owner.join();
  need(decide(Mode::Auto,browserWhileBusy).on,"new-rules-epoch-contention-does-not-block-browser");
  need(!ruleWhileBusy.classificationKnown&&!ruleWhileBusy.game,"busy-new-epoch-does-not-use-retired-name-rules");
  need(!gameWhileBusy.classificationKnown&&!gameWhileBusy.game&&gameWhileBusy.gameTargetPid==0,
       "busy-new-epoch-does-not-authorize-retired-target-identity");
 }
 applicationWhitelist.clear();g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();observe("c:\\apps\\chrome.exe");
 ++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();applicationRulesFail=true;const auto beforeFaultReads=applicationRuleReads;
 need(decide(Mode::Auto,observe("c:\\apps\\unknown.exe")).on,"unavailable-game-rules-do-not-block-unlisted-app");
 need(!decide(Mode::Auto,observe("c:\\Steam\\steam.exe")).on,"platform-remains-blocked-during-rule-fault");
 const auto gameDuringFault=observe("c:\\games\\title.exe",20,200);
 need(!gameDuringFault.classificationKnown&&!gameDuringFault.game&&gameDuringFault.gameTargetPid==0,
      "rule-fault-does-not-authorize-game-proof");
 for(unsigned i=0;i<30;++i)observe("c:\\apps\\unknown.exe");
 need(applicationRuleReads==beforeFaultReads,"unavailable-shared-rules-do-not-start-mouse-owned-disk-reads");applicationRulesFail=false;
 observe("c:\\apps\\unknown.exe");need(applicationRuleReads==beforeFaultReads,"rule-source-recovery-alone-does-not-trigger-mouse-polling");
 applicationWhitelist={L"recovered-game"};++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();
 need(!decide(Mode::Auto,observe("c:\\games\\recovered-game.exe")).on,"new-shared-rule-epoch-recovers-failed-mouse-cache");
 applicationWhitelist.clear();++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();observe("c:\\apps\\unknown.exe");
 auto unreadable=observe("c:\\apps\\chrome.exe");unreadable.identityKnown=false;
 need(!decide(Mode::Auto,unreadable).on,"unreadable-foreground-identity-is-still-unavailable");
 unreadable.identityKnown=true;unreadable.foregroundImage.clear();need(!decide(Mode::Auto,unreadable).on,"missing-executable-cannot-bypass-mouse-lists");
 applicationWindow=901;need(!decide(Mode::Auto,mouseModeObserveForeground()).on,"foreground-replacement-during-classification-discards-enable");
 // Run the real sustained policy over the expanded contexts, including a late
 // application enable that becomes a game before the provider returns.
 Runtime runtime;Context current=ordinary;std::mutex mx;bool active=false,lateGame=false;
 auto receipt=[&](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"provider","ymcc"}};};
 runtime.start({[&]{std::lock_guard lock(mx);return current;},[&](bool on,const std::function<bool()>&valid){if(on&&valid&&!valid())return receipt(false);std::lock_guard lock(mx);active=on;if(on&&lateGame){current=game;lateGame=false;}return receipt(on);},[&]{std::lock_guard lock(mx);active=false;return receipt(false);},{}},Mode::Off);
 auto move=[&](Context c){{std::lock_guard lock(mx);current=c;}runtime.wake();};auto live=[&]{std::lock_guard lock(mx);return active;};
 need(runtime.set(Mode::Auto).value("on",false),"runtime-expanded-app-starts-mouse");
 for(const auto& c:{game,emulator,steam}){move(c);need(until([&]{return !live();}),"runtime-game-emulator-library-stops");move(ordinary);need(until(live),"runtime-return-to-normal-app-restores");}
 auto own=ordinary;own.ymcc=true;move(own);need(until([&]{return !live();}),"runtime-ymcc-still-pauses");move(ordinary);need(until(live),"runtime-ymcc-minimize-to-app-restores");
 runtime.set(Mode::Off);{std::lock_guard lock(mx);current=ordinary;lateGame=true;}runtime.set(Mode::Auto);need(until([&]{return !live()&&runtime.state().value("scene",std::string{})=="game";}),"late-ordinary-enable-withdrawn-on-game-focus");
 runtime.set(Mode::Off);runtime.stop();
}

namespace requestRegression {
 static Json mouseModeAuthorizeBootIntent(const Json&,const int* = nullptr,const std::function<bool()>& = {}){throw std::runtime_error("boot ownership is outside ordinary policy-order regression");}
 static Json mouseConfigPowerExpired(){return {{"ok",false},{"reason","power-transition"},{"error","power expired"}};}
 static std::function<void()> beforeCommit,afterCommit;
 static std::atomic<int> g_mousePolicyMode{2};static std::mutex g_gamepadSettingsMx,gateMx;static std::condition_variable gateCv;
 static Runtime g_mousePolicy;static bool savePaused=false,saveEntered=false,releaseSave=false,writeFails=false;
 static Json persisted={{"mouseMode","on"},{"unrelated",true}};
 static unsigned writes=0;
 static bool deckBlocked=false;
 static bool mouseModeSteamDeckBlocked(){return deckBlocked;}static json mouseModeSteamDeckState(bool){return {{"ok",false}};}
 static std::vector<Json> cycleReceipts, publishedContexts, shortcutSubmits, shortcutCycleReceipts, shortcutCancels, holdResets;
 static void appendNativeLifecycleLog(const char* event,const Json& evidence){
  if(std::string_view(event)=="mouse-mode-cycle-result")cycleReceipts.push_back(evidence);
  if(std::string_view(event)=="mouse-mode-shortcut-submit")shortcutSubmits.push_back(evidence);
  if(std::string_view(event)=="mouse-mode-shortcut-cancel")shortcutCancels.push_back(evidence);
  if(std::string_view(event)=="mouse-mode-legacy-hold-reset")holdResets.push_back(evidence);
 }
 static std::vector<Json> shortcutNotices;
 static void nativeShortcutFeedback(const char* action,const char* state,const char* title,const std::string&,const Json& value = {}){
  shortcutNotices.push_back({{"action",action},{"state",state},{"title",title},{"value",value}});
 }
 static void gamepadSerialPostEvent(const char*,const Json&){}
 enum class SerialJobKind { YmccOwn };
 static unsigned long long g_gamepadSerialActionPower=0, fixturePower=1;
 static thread_local ymcc::sleeppower::SharedPowerV1 g_gamepadSerialReady;
 static unsigned long long currentPowerGeneration(){return fixturePower;}
 static std::uint64_t fixtureSuspendSerial=1, fixtureNoticeSequence=1;
 static bool fixtureSharedPowerAvailable=true;
 static int __cdecl fixtureSharedPowerRead(ymcc::sleeppower::SharedPowerV1* out,std::uint32_t){
  if(!fixtureSharedPowerAvailable)return 0;
  *out={};out->generation=fixturePower;out->suspendSerial=fixtureSuspendSerial;
  out->observedNotificationSequence=fixtureNoticeSequence;
  out->flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;return 1;
 }
 static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& out){return ymcc::sleeppower::capturePower(fixtureSharedPowerRead,out);}
 static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& power){return ymcc::sleeppower::powerCurrent(fixtureSharedPowerRead,power);}
 static std::vector<std::pair<std::wstring,ymcc::sleeppower::SharedPowerV1>> shortcutSounds;
 static void keyFeedbackRequest(std::wstring_view cue,const ymcc::sleeppower::SharedPowerV1& power){shortcutSounds.emplace_back(cue,power);}
 namespace GamepadSerialEvent {
  struct Brightness {
   struct Steps { int delta; unsigned long long sequence=0; };
   std::shared_ptr<Steps> steps;
   std::function<void()> run;
   unsigned long long generation=0,suspend=0,notification=0,publication=0,revision=0;
   void operator()() const {run();}
  };
  inline std::atomic<unsigned long long> ConfigurationRevision{1};
  inline unsigned long long BoundRevision=0;
  inline auto captureRevision(){return ConfigurationRevision.load();}
  inline bool currentRevision(unsigned long long revision){return revision==ConfigurationRevision.load();}
 }
 static std::function<void()> pendingSerial;
 static bool gamepadSerialSubmit(std::function<void()> job,SerialJobKind,std::uint64_t){pendingSerial=std::move(job);return true;}
 static constexpr uint64_t kOemShortcutUnboundEpoch=0;
 struct OemProducerTokens {uint64_t requiredMask=0;};
 static std::atomic<uint64_t> g_oemShortcutEdgeEpoch{1};
 static std::atomic<bool> g_exitRequested{false},g_shortcutRecordingActive{false},g_inputReleaseRequired{false};
 static bool fixtureProducerCurrent=true,fixtureWmiAuthoritative=false,fixtureWmiCurrent=true,fixtureRadialOwner=false;
 static bool oemProducerTokensCurrent(OemProducerTokens){return fixtureProducerCurrent;}
 static bool msiWmiShortcutAuthoritative(){return fixtureWmiAuthoritative;}
 static bool msiWmiGenerationCurrent(uint64_t){return fixtureWmiCurrent;}
 static bool customSteamLibraryInputSuppressed(){return false;}
 static bool radialHasInputOwner(){return fixtureRadialOwner;}
 static std::mutex g_gamepadReadMx,g_inputCaptureGamepadSnapshotMx;
 static struct {struct {bool valid() const {return false;}} source;} g_win5MenuSample;
 static std::atomic<unsigned> g_win5MenuSourceRevision{0};
 namespace gpdMenuFse { static void update(decltype(g_win5MenuSample.source)) {} }
 static int g_gamepadConnectionEdge=0,g_inputCaptureGamepadSnapshot=0,g_curPad=0,g_prevPad=0;
 static void oemVirtualPublishController(int){}
 static constexpr unsigned XINPUT_GAMEPAD_B=0x2000,GP_HOLD_TIMER_ID=1;
 static unsigned g_curW=0,g_prevW=0;
 static void ZeroMemory(void* p,std::size_t n){std::memset(p,0,n);}
 static struct {void release(){} void cancelWhileHeld(){}} g_defaultSummonHold;
 static std::uint64_t gpKbHoldStart=0,gpKxHoldStart=0,gpKyHoldStart=0,gpLastBPress=0,
  g_bClosePendingSince=0,g_bCloseReadyAt=0;
 using ULONGLONG=std::uint64_t;
 #include "mouse_slider_hold.inc"
 static std::uint64_t gpKyFirstThresholdGateDeniedTick=0;
 static const char* gpKyFirstThresholdGateDeniedReason=nullptr;
 static bool gpKbArmed=true,gpKxArmed=true,gpKyArmed=true,gpPrevB=false,g_bClosePending=false,
  g_gamepadConnectionWasLive=false,g_gamepadAxisNeutralAdmissionRequired=false,g_gpHoldTimerOn=false,g_gamepadReleaseBarrierLogged=false;
 static int g_pendingSummonTarget=0,g_uiShoulderPending=0,g_uiShoulderPendingTick=0,g_uiSummonShoulderHeld=0,
  g_uiShoulderSuppressUntil=0,g_uiNavX=0,g_uiNavY=0,g_uiNavLastEmitTick=0,g_uiFanNodeEditActive=0,g_uiSliderEditActive=0,
  g_uiSliderTriggerDirection=0,g_uiSliderTriggerLastEmitTick=0,g_uiStartPending=0,g_uiStartUsedAsModifier=0;
 static unsigned g_uiSliderEditRepeatRatePercent=100;
 static HWND g_hwnd=nullptr;
 static void KillTimer(HWND,unsigned){}
 static bool ymSettingsPatchSection(const char* section,const Json& patch,const std::function<bool(const Json&)>& admit,const std::function<bool()>& commitCurrent={}){
  if(std::string(section)!="gamepad"||patch.size()!=1||!patch.contains("mouseMode"))throw std::runtime_error("mode-save-only-patches-its-own-field");
  if(!admit(persisted)||writeFails)return false;
  if(savePaused&&patch.at("mouseMode")=="off"){std::unique_lock lock(gateMx);saveEntered=true;gateCv.notify_all();gateCv.wait_for(lock,std::chrono::seconds(2),[]{return releaseSave;});}
  if(beforeCommit)beforeCommit();
  if(commitCurrent&&!commitCurrent())return false;
  persisted.update(patch);++writes;
  if(afterCommit)afterCommit();
  return true;
 }
 static void mouseModeReportLegacyHoldReset(std::uint64_t,std::uint64_t,const char*,std::uint64_t,const char*,const char* = nullptr) noexcept;
#include "mouse_policy_set_consumer.inc"
 static bool legacyAllowed=true;
 static bool nativeShortcutLegacyDefaultAllowed(const char*, bool enabled=true,const char** denial=nullptr){if(denial)*denial=nullptr;return legacyAllowed&&enabled;}
 static void legacyTick(bool selectHeld,bool yPressed,std::uint64_t now,std::uint64_t& gpKyHoldStart,bool& gpKyArmed){
  const bool g_mouseToggle=true;
#include "mouse_legacy_hold_consumer.inc"
 }
 static void saveCases(){
  const Json on="on", off="off";
  auto receipt=[](bool enabled){return Json{{"ok",true},{"on",enabled},{"stateKnown",true},{"controlAllowed",true},{"provider","ymcc"}};};
  std::atomic<bool> providerOn{false};
  g_mousePolicy.start({[]{return Context{1,1,1,true,false,false};},[&](bool enabled,const auto&){providerOn=enabled;return receipt(enabled);},[&]{providerOn=false;return receipt(false);},{},{}},Mode::On);
  g_mousePolicy.set(Mode::On);
  writeFails=true;
  const auto failed=mousePolicySetDirect("auto",{},nullptr,&on);
  need(!failed.value("ok",true)&&!failed.value("policyChanged",true)&&failed.value("reason","")==std::string("mouse_policy_save_failed"),"failed-mode-write-cannot-confirm");
  need(g_mousePolicy.current()==Mode::On&&writes==0&&persisted["mouseMode"]==on,"failed-enable-keeps-runtime-and-disk");
  const auto stopped=mousePolicySetDirect("off",{},nullptr,&on);
  need(!stopped.value("ok",true)&&!stopped.value("policyChanged",true)&&stopped.value("stateKnown",false)&&!stopped.value("on",true)&&!providerOn&&g_mousePolicy.current()==Mode::Off,"failed-off-save-still-releases-without-confirmation");
  need(writes==0&&persisted["mouseMode"]==on,"failed-off-save-leaves-disk");
  writeFails=false;
  const auto conflict=mousePolicySetDirect("auto",{},nullptr,&off);
  need(!conflict.value("ok",true)&&!conflict.value("policyChanged",true)&&conflict.value("reason","")==std::string("mouse_policy_save_conflict")&&conflict.at("savedMode")==on,"conflict-returns-observed-disk-mode-without-confirming");
  need(g_mousePolicy.current()==Mode::Off&&writes==0,"conflict-cannot-enable-or-write");
  const auto offSaved=mousePolicySetDirect("off",{},nullptr,&on);
  need(offSaved.value("ok",false)&&offSaved.value("policyChanged",false)&&offSaved.at("savedMode")==off,"explicit-off-retry-confirms-the-first-real-save");
  need(persisted==Json{{"mouseMode","off"},{"unrelated",true}}&&writes==1,"mode-write-preserves-unrelated-settings");
  const auto noop=mousePolicySetDirect("off",{},nullptr,&off);
  need(!noop.value("policyChanged",true)&&writes==1,"same-runtime-and-saved-mode-does-not-write-or-confirm");
  const auto enabled=mousePolicySetDirect("on",{},nullptr,&off);
  need(enabled.value("policyChanged",false)&&enabled.at("savedMode")==on&&providerOn,"matching-save-and-output-confirm");
  const auto offConflict=mousePolicySetDirect("off",{},nullptr,&off);
  need(!offConflict.value("ok",true)&&!offConflict.value("policyChanged",true)&&offConflict.at("savedMode")==on&&!providerOn&&persisted["mouseMode"]==on&&writes==2,"off-conflict-releases-without-overwriting-newer-mode");
  std::atomic<bool> ready{false};
  auto power=[&]{return ready.load();};
  const auto queued=mousePolicySetDirect("on",power,nullptr,&on,nullptr,power);
  need(!queued.value("ok",true)&&writes==2&&g_mousePolicy.current()==Mode::Off&&!providerOn,"retired-queued-control-cannot-write-or-enable");
  ready=true;beforeCommit=[&]{ready=false;};
  const auto retired=mousePolicySetDirect("auto",power,nullptr,&on,nullptr,power);
  need(retired.value("reason","")==std::string("power-transition")&&writes==2&&persisted["mouseMode"]==on&&g_mousePolicy.current()==Mode::Off&&!providerOn,"retired-before-replace-cannot-save-or-enable");
  beforeCommit={};ready=true;afterCommit=[&]{ready=false;};
  const auto saved=mousePolicySetDirect("auto",power,nullptr,&on,nullptr,power);
  need(saved.value("savedMode","")==std::string("auto")&&saved.value("savedModeChanged",false)&&writes==3&&g_mousePolicy.current()==Mode::Auto&&!providerOn,"confirmed-save-survives-revocation-without-enabling");
  afterCommit={};ready=true;
  const Json automatic="auto";
  need(mousePolicySetDirect("on",power,nullptr,&automatic,nullptr,power).value("on",false)&&providerOn,"current-control-can-enable");
  beforeCommit=[&]{ready=false;};
  const auto offRetired=mousePolicySetDirect("off",power,nullptr,&on,nullptr,power);
  need(offRetired.value("reason","")==std::string("power-transition")&&writes==4&&persisted["mouseMode"]==on&&g_mousePolicy.current()==Mode::Off&&!providerOn,"off-release-finishes-after-its-save-permit-retires");
  g_mousePolicy.stop();
 }
 static void run(){
  std::uint64_t holdStart=0;bool armed=true;
  legacyTick(true,true,1000,holdStart,armed);
  legacyTick(true,false,1300,holdStart,armed);
  legacyTick(true,false,1310,holdStart,armed);
  need(holdResets.size()==1&&holdResets[0].at("reason")=="chord-not-sampled"&&holdResets[0].at("startTickMs")==1000&&holdResets[0].at("resetTickMs")==1300&&holdResets[0].at("thresholdMs")==500&&holdStart==0&&armed,"ordinary unsubmitted chord reset is one receipt");
  legacyTick(true,true,2000,holdStart,armed);legacyAllowed=false;
  legacyTick(true,true,2600,holdStart,armed);legacyAllowed=true;
  holdStart=3000;armed=false;legacyTick(false,false,3600,holdStart,armed);
  need(holdResets.size()==2&&holdResets[1].at("reason")=="default-route-not-allowed"&&
       holdResets[1].at("resetTickMs")==2600&&holdStart==0&&armed&&shortcutSubmits.empty(),
       "legacy route loss records reset while already-spent timer is not reclassified");
  const auto currentHoldTick=GetTickCount64();
  gpKyHoldStart=currentHoldTick-250;gpKyArmed=true;
  gamepadResetNativeState(true);gamepadResetNativeState(true);
  need(gpKyArmed&&gpKyHoldStart==0&&g_inputReleaseRequired&&holdResets.size()==3&&
       holdResets.back().at("reason")=="native-input-state-reset"&&holdResets.back().at("startTickMs")==currentHoldTick-250,
       "full native input reset reports one unsubmitted hold and keeps the release barrier");
  g_inputReleaseRequired=false;
  gpKyHoldStart=currentHoldTick-250;gpKyArmed=false;
  resetParentShortcutStateForCustomSteamLibrary("external-controller-priority-transition");
  need(gpKyArmed&&gpKyHoldStart==0&&holdResets.size()==3,"spent hold generates no parent reset receipt");
  gpKyHoldStart=currentHoldTick-250;
  resetParentShortcutStateForCustomSteamLibrary("external-controller-priority-transition");
  gpKyHoldStart=currentHoldTick-250;
  resetParentShortcutStateForCustomSteamLibrary("custom-steam-library-owner-transition");
  need(holdResets.size()==5&&holdResets[3].at("reason")=="external-controller-priority-transition"&&
       holdResets[4].at("reason")=="custom-steam-library-owner-transition"&&gpKyHoldStart==0&&gpKyArmed,
       "parent shared reset preserves caller ownership reason");
  auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"provider","ymcc"},{"backend","joyxoff"},{"verification","backend-state"}};};
  g_mousePolicy.start({[]{return Context{1,1,1,true,false,false};},[&](bool on,const auto&){return receipt(on);},[&]{return receipt(false);},
    [](const Json& state){publishedContexts.push_back(state);},{}},Mode::On);g_mousePolicy.set(Mode::On);
  need(mousePolicySetDirect("auto",{},nullptr).value("policyChanged",false),"direct-mode-handler-confirms-a-changed-mode");
  need(!mousePolicySetDirect("auto",{},nullptr).value("policyChanged",true),"direct-mode-handler-is-silent-for-same-mode");
  need(!mousePolicySetDirect("invalid",{},nullptr).value("policyChanged",true),"direct-mode-handler-is-silent-for-invalid-mode");
  g_mousePolicy.set(Mode::On);
  persisted["mouseMode"]="on";
  savePaused=true;auto first=std::async(std::launch::async,[]{return mousePolicySet("off");});
  {std::unique_lock lock(gateMx);need(gateCv.wait_for(lock,std::chrono::seconds(2),[]{return saveEntered;}),"mode-save-gate-reached");}
  std::promise<void> started;auto ready=started.get_future();auto second=std::async(std::launch::async,[&]{started.set_value();return mousePolicySet("on");});ready.wait();
  std::this_thread::sleep_for(std::chrono::milliseconds(20));const bool admissionOrdered=g_mousePolicyMode.load()==0;
  {std::lock_guard lock(gateMx);releaseSave=true;}gateCv.notify_all();first.get();second.get();savePaused=false;
  need(admissionOrdered,"concurrent-mode-cannot-change-persisted-selection-outside-admission-lock");
  need(persisted["mouseMode"]=="on"&&g_mousePolicyMode.load()==2&&g_mousePolicy.current()==Mode::On,"concurrent-save-and-runtime-have-same-final-authority");
  const auto before=g_mousePolicy.state();
  ymcc::sleeppower::SharedPowerV1 power;need(captureSharedPowerLifecycle(power),"feedback-power-ready");
  auto off=mousePolicyAdvance("controller-shortcut-handler",ModeChange::Toggle,0,{},&power);
  auto automatic=mousePolicyAdvance("mouse-toggle-ipc",ModeChange::Cycle);
  deckBlocked=true;auto rejected=mousePolicyAdvance("controller-shortcut-handler",ModeChange::Toggle);deckBlocked=false;
  need(cycleReceipts.size()==3&&off.value("mode",std::string{})=="off"&&automatic.value("mode",std::string{})=="auto"&&
       !rejected.value("ok",true)&&g_mousePolicy.current()==Mode::Auto,"cycle-result-evidence-preserves-handler-results");
  need(shortcutSounds.size()==1&&shortcutSounds.front().first==L"ToggleOff"&&
       sharedPowerLifecycleCurrent(shortcutSounds.front().second),"shortcut-feedback-requires-confirmed-toggle-and-not-generic-ipc");
  shortcutSounds.clear();
  const auto revision=cycleReceipts[0].at("requestedRevision").get<std::uint64_t>();
  const Runtime::WaitEvidence evidence{revision,revision,revision};
  auto changed=off;changed["backend"]="gamebar";
  need(!Runtime::toggleFeedback(before,changed,evidence),"changed-mouse-provider-silent");
  changed=off;changed["backendReadbackFresh"]=false;
  need(!Runtime::toggleFeedback(before,changed,evidence),"retained-mouse-readback-silent");
  changed=off;changed["on"]=true;
  need(!Runtime::toggleFeedback(before,changed,evidence),"unchanged-mouse-output-silent");
  need(!Runtime::toggleFeedback(before,off,{revision,revision+1,revision+1}),"superseded-mouse-revision-silent");
  need(cycleReceipts[0].at("source")=="controller-shortcut-handler"&&cycleReceipts[0].at("modeBefore")=="on"&&
       cycleReceipts[0].at("requestedMode")=="off"&&cycleReceipts[0].at("returnedMode")==off.at("mode")&&
       cycleReceipts[0].at("returnedSequence")==off.at("sequence")&&cycleReceipts[0].at("admitted")==true,
       "cycle-result-evidence-records-admission-and-separate-return");
  need(cycleReceipts[1].at("source")=="mouse-toggle-ipc"&&cycleReceipts[1].at("modeBefore")=="off"&&
       cycleReceipts[1].at("requestedMode")=="auto"&&cycleReceipts[2].at("admitted")==false&&
       !cycleReceipts[2].contains("requestedMode"),"cycle-result-evidence-distinguishes-ipc-and-rejection");
  const auto& accepted=cycleReceipts[0];
  need(accepted.at("schemaVersion")==2&&accepted.at("requestedRevision")==accepted.at("processedRevision")&&
       accepted.at("snapshotPublicationRevision")==accepted.at("requestedRevision")&&
       !cycleReceipts[2].contains("requestedRevision"),"cycle-revisions-bind-only-an-admitted-worker-snapshot");
  need(std::all_of(cycleReceipts.begin(),cycleReceipts.end(),[](const auto& row){
       return row.at("cycleStartTickMs").is_number_unsigned()&&row.at("cycleReturnTickMs").is_number_unsigned()&&
        row.at("cycleReturnTickMs")>=row.at("cycleStartTickMs");}),"cycle-timing-covers-controller-ipc-and-rejection");
  std::function<void()> queued;
  need(!mouseModeSubmitShortcut(ModeChange::Toggle,"legacy-default-hold",[](std::function<void()>,std::uint64_t){return false;})&&
       mouseModeSubmitShortcut(ModeChange::Toggle,"configured-rule",[&](std::function<void()> job,std::uint64_t){queued=std::move(job);return true;})&&
       cycleReceipts.size()==3&&shortcutSubmits.size()==2&&!shortcutSubmits[0].at("queueAccepted").get<bool>()&&
       shortcutSubmits[0].at("admissionOutcome")=="submit-callback-rejected"&&
       shortcutSubmits[1].at("queueAccepted")==true&&shortcutSubmits[1].at("admissionOutcome")=="submit-callback-accepted"&&
       shortcutSubmits[0].at("shortcutAttempt")!=shortcutSubmits[1].at("shortcutAttempt"),
       "mouse-shortcut-submit-distinguishes-queue-rejection-and-admission");
  deckBlocked=true;queued();deckBlocked=false;
  need(cycleReceipts.size()==4&&cycleReceipts.back().at("shortcutAttempt")==shortcutSubmits[1].at("shortcutAttempt")&&
       cycleReceipts.back().at("cycleStartTickMs")>=shortcutSubmits[1].at("submitTickMs")&&
       cycleReceipts.back().at("admitted")==false&&!cycleReceipts[1].contains("shortcutAttempt"),
       "mouse-shortcut-job-keeps-attempt-when-policy-rejects-and-ipc-has-no-attempt");
  shortcutCycleReceipts.push_back(cycleReceipts.back());cycleReceipts.pop_back();
  const auto submitGuarded=[](std::function<void()> job,std::uint64_t attempt){
   return gamepadSerialSubmitCurrentPower(std::move(job),SerialJobKind::YmccOwn,attempt);
  };
  need(mouseModeSubmitShortcut(ModeChange::Toggle,"legacy-default-hold",submitGuarded),"mouse-queue-accepts-before-power-change");
  ++fixturePower;pendingSerial();
  need(mouseModeSubmitShortcut(ModeChange::Toggle,"configured-rule",submitGuarded),"mouse-queue-accepts-before-configuration-change");
  ++GamepadSerialEvent::ConfigurationRevision;pendingSerial();
  need(shortcutCancels.size()==2&&cycleReceipts.size()==3&&
       shortcutCancels[0].at("reason")=="queued-power-generation-retired"&&
       shortcutCancels[1].at("reason")=="queued-configuration-revision-retired"&&
       shortcutCancels[0].at("shortcutAttempt")==shortcutSubmits[2].at("shortcutAttempt")&&
       shortcutCancels[1].at("shortcutAttempt")==shortcutSubmits[3].at("shortcutAttempt"),"mouse-queue-cancel-preserves-attempt-without-running-cycle");
  need(gamepadSerialSubmitCurrentPower([]{}),"unrelated-job-still-admitted");
  ++fixturePower;pendingSerial();
  need(shortcutCancels.size()==2,"unrelated-job-does-not-write-mouse-cancel");
  const auto configured=[&](const char* reason,auto invalidate,uint64_t wmi=0,bool fallback=false,uint64_t mask=0){
   const auto prev=shortcutCancels.size();
   need(mouseModeSubmitShortcut(ModeChange::Toggle,"configured-rule",[&](std::function<void()> job,std::uint64_t attempt){
    return nativeYmccShortcutSubmit(std::move(job),SerialJobKind::YmccOwn,1,wmi,0,fallback,{mask},false,attempt);
   }),"configured-mouse-job-is-accepted-into-queue");
   invalidate();pendingSerial();
   need(shortcutCancels.size()==prev+1&&cycleReceipts.size()==3&&
        shortcutCancels.back().at("reason")==reason&&
        shortcutCancels.back().at("shortcutAttempt")==shortcutSubmits.back().at("shortcutAttempt"),
        "configured-mouse-guard-reports-exact-attempt-and-skips-cycle");
  };
  configured("queued-producer-replaced",[]{fixtureProducerCurrent=false;});fixtureProducerCurrent=true;
  configured("queued-wmi-authority-replaced-keyboard-fallback",[]{fixtureWmiAuthoritative=true;},0,true);fixtureWmiAuthoritative=false;
  configured("queued-subscription-ended",[]{fixtureWmiCurrent=false;},1);fixtureWmiCurrent=true;
  configured("queued-source-or-rule-cancel",[]{g_oemShortcutEdgeEpoch=2;});g_oemShortcutEdgeEpoch=1;
  configured("queued-recording-or-exit-cancel",[]{g_shortcutRecordingActive=true;});g_shortcutRecordingActive=false;
  configured("queued-controller-owner-or-return",[]{g_inputReleaseRequired=true;},0,false,1);g_inputReleaseRequired=false;
  configured("queued-radial-owner-or-return",[]{fixtureRadialOwner=true;});fixtureRadialOwner=false;
  // The serial queue now rejects a changed notification before the inner shortcut runs.
  configured("queued-power-scope-retired",[]{++fixtureNoticeSequence;});
  need(nativeYmccShortcutSubmit([]{}),"configured-unrelated-job-still-admitted");
  fixtureRadialOwner=true;pendingSerial();fixtureRadialOwner=false;
  need(shortcutCancels.size()==10,"configured-unrelated-job-does-not-write-mouse-cancel");
  need(mouseModeSubmitShortcut(ModeChange::Toggle,"configured-rule",submitGuarded),"mouse-queue-accepts-before-same-generation-notice");
  ++fixtureNoticeSequence;pendingSerial();
  need(cycleReceipts.size()==3&&persisted["mouseMode"]=="auto","mouse-old-notice-queued-action-does-not-change-mode");
  need(mouseModeSubmitShortcut(ModeChange::Toggle,"legacy-default-hold",submitGuarded),"mouse-queue-accepts-before-same-generation-suspend");
  ++fixtureSuspendSerial;pendingSerial();
  need(cycleReceipts.size()==3&&persisted["mouseMode"]=="auto","mouse-old-suspend-queued-action-does-not-change-mode");
  need(shortcutSounds.empty(),"mouse-rejected-shortcuts-are-silent");
  need(mouseModeSubmitShortcut(ModeChange::Toggle,"configured-rule",submitGuarded),"mouse-fresh-queue-admitted-after-suspend");
  pendingSerial();
  need(cycleReceipts.size()==4&&persisted["mouseMode"]=="off"&&g_mousePolicy.current()==Mode::Off&&
       cycleReceipts.back().at("operation")=="toggle"&&cycleReceipts.back().at("modeBefore")=="auto"&&
       cycleReceipts.back().at("requestedMode")=="off","mouse-shortcut-auto-goes-directly-off");
  fixtureSharedPowerAvailable=false;
  unsigned unexpectedSubmits=0;
  const auto holdDecision=GetTickCount64();
  const bool acceptedWithoutPower=mouseModeSubmitShortcut(ModeChange::Toggle,"legacy-default-hold",
   [&](std::function<void()>,std::uint64_t){++unexpectedSubmits;return true;},holdDecision-510,holdDecision,500);
  fixtureSharedPowerAvailable=true;
  need(!acceptedWithoutPower&&!unexpectedSubmits&&shortcutSubmits.back().at("queueAccepted")==false&&
       shortcutSubmits.back().at("admissionOutcome")=="shared-power-not-captured",
       "mouse-power-capture-failure-does-not-call-submit");
  need(shortcutSubmits.back().at("legacyHold")==Json{{"startTickMs",holdDecision-510},
       {"decisionTickMs",holdDecision},{"thresholdMs",500}}&&
       shortcutSubmits.back().at("submitTickMs").get<std::uint64_t>()>=holdDecision&&
       !shortcutSubmits[1].contains("legacyHold"),"legacy-hold-ticks-and-threshold-retained-without-custom-route-guess");
  need(mouseModeSubmitShortcut(ModeChange::Toggle,"legacy-default-hold",submitGuarded),"mouse-legacy-off-toggle-admitted");
  pendingSerial();
  need(persisted["mouseMode"]=="on"&&g_mousePolicy.current()==Mode::On&&cycleReceipts.back().at("requestedMode")=="on",
       "mouse-legacy-off-goes-directly-on");
  need(mouseModeSubmitShortcut(ModeChange::Toggle,"configured-rule",submitGuarded),"mouse-custom-on-toggle-admitted");
  pendingSerial();
  need(persisted["mouseMode"]=="off"&&g_mousePolicy.current()==Mode::Off&&cycleReceipts.back().at("requestedMode")=="off",
       "mouse-custom-on-goes-directly-off");
  const std::pair<const char*,const char*> cycleSteps[]={{"auto","自动"},{"on","开启"},{"off","关闭"}};
  for(const auto& [expected,label] : cycleSteps) {
   need(mouseModeSubmitShortcut(ModeChange::Cycle,"configured-rule",submitGuarded),"mouse-custom-cycle-admitted");
   pendingSerial();
   need(persisted["mouseMode"]==expected&&cycleReceipts.back().at("requestedMode")==expected,
        "mouse-custom-cycle-visits-each-mode-in-order");
   need(shortcutNotices.back().at("action")=="mouse.cycle"&&shortcutNotices.back().at("value").at("text")==label,
        "mouse-cycle-notice-identifies-the-action-and-selected-mode");
  }
  mousePolicySet("on");shortcutSounds.clear();
  ymcc::sleeppower::SharedPowerV1 retiredFeedbackPower;
  need(captureSharedPowerLifecycle(retiredFeedbackPower)&&g_mousePolicy.state().value("on",false),
       "mouse-feedback-test-starts-with-confirmed-on-state");
  ++fixtureNoticeSequence;
  const auto silentOff=mousePolicyAdvance("controller-shortcut-handler",ModeChange::Toggle,0,{},&retiredFeedbackPower);
  need(silentOff.value("ok",false)&&silentOff.value("backendReadbackFresh",false)&&
       !silentOff.value("on",true)&&!sharedPowerLifecycleCurrent(retiredFeedbackPower)&&shortcutSounds.empty(),
       "mouse-confirmed-toggle-does-not-play-feedback-with-retired-power");
  std::atomic<bool> blockOff{true};std::promise<void> entered,release;auto providerReady=entered.get_future(),providerRelease=release.get_future();
  g_mousePolicy.stop();Runtime blocked;
  blocked.start({[]{return Context{1,1,1,true,false,false};},[&](bool on,const auto&){if(!on&&blockOff.exchange(false)){entered.set_value();providerRelease.wait_for(std::chrono::seconds(2));}return receipt(on);},[&]{return receipt(false);},{},{}},Mode::On);
  const auto offTicket=blocked.request(Mode::Off);need(providerReady.wait_for(std::chrono::seconds(2))==std::future_status::ready,"slow-provider-has-off-request");
  const auto onTicket=blocked.request(Mode::On);need(onTicket>offTicket&&blocked.current()==Mode::On,"new-mode-admitted-without-waiting-for-provider");release.set_value();
  Runtime::WaitEvidence oldEvidence;
  const auto newer=blocked.wait(Mode::On,onTicket),older=blocked.wait(Mode::Off,offTicket,&oldEvidence);
  need(newer.value("on",false)&&older.value("mode",std::string{})=="on"&&older.value("superseded",false),"superseded-provider-wait-returns-current-mode");
  need(oldEvidence.requestedRevision==offTicket&&oldEvidence.snapshotPublicationRevision>=onTicket&&
       oldEvidence.processedRevision>=oldEvidence.snapshotPublicationRevision,"older-wait-binds-to-later-published-revision");
  need(!Runtime::directSelectionAccepted(older,oldEvidence),"direct-mode-receipt-rejects-superseded-publication");
  need(!Runtime::directSelectionAccepted(newer,oldEvidence),"direct-mode-receipt-rejects-later-publication-with-the-same-mode");
  Runtime::WaitEvidence stableEvidence;
  const auto stableTicket=blocked.request(Mode::On);
  const auto stable=blocked.wait(Mode::On,stableTicket,&stableEvidence);
  need(Runtime::directSelectionAccepted(stable,stableEvidence),"direct-mode-receipt-accepts-its-confirmed-publication");
  for(const auto& [field,value]:std::initializer_list<std::pair<const char*,Json>>{
      {"pending",true},{"superseded",true},{"ok",false},{"stateKnown",false},{"controlAllowed",false},
      {"provider","steam"},{"backendReadbackFresh",false}}){
   auto refused=stable;refused[field]=value;
   need(!Runtime::directSelectionAccepted(refused,stableEvidence),"direct-mode-receipt-rejects-nonconfirmed-state");
  }
  const auto read=blocked.acceptBackendReadback(receipt(true));Runtime::WaitEvidence readEvidence;
  const auto afterRead=blocked.wait(Mode::On,stableTicket,&readEvidence);
  need(afterRead.at("sequence")==read.at("sequence")&&readEvidence.processedRevision>=onTicket&&
       readEvidence.snapshotPublicationRevision==0,"manual-readback-clears-worker-publication-provenance");
  need(!Runtime::directSelectionAccepted(afterRead,readEvidence),"manual-readback-cannot-become-direct-mode-receipt");blocked.stop();
  // Start a fresh policy because Runtime owns its lifetime state.
  Runtime cycling;cycling.start({[]{return Context{1,1,1,true,false,false};},[&](bool on,const auto&){return receipt(on);},[&]{return receipt(false);},{},{}},Mode::Off);
  const auto cycleTicket=cycling.request(Mode::Auto);cycling.refresh();need(cycling.current()==Mode::Auto,"backend-refresh-never-replays-captured-old-mode");cycling.wait(Mode::Auto,cycleTicket);cycling.stop();
 }
}

static void desktopOwnershipReturnWithSameContext(){
 using namespace std::chrono_literals;
 for(const auto mode:{Mode::Auto,Mode::On}){
  Runtime runtime;
  std::promise<void> waiting,enabled;
  auto waitingSignal=waiting.get_future(),enabledSignal=enabled.get_future();
  std::atomic<bool> owned=true;
  std::atomic<unsigned> applies=0,observations=0;
  runtime.start({[&]{
    ++observations;
    Context c;c.desktopOnly=c.exclusiveDesktop=c.desktop=true;c.window=1;c.exclusiveInput=1;
    return c;
   },[&](bool on,const auto&){
    ++applies;
    if(on&&owned.load())return Json{{"ok",true},{"on",false},{"stateKnown",false},
        {"desktopInputPending",true},{"desktopMousePendingRequestV1","external-priority-owner"}};
    return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true}};
   },[]{return Json{{"ok",true},{"on",false}};},[&](const Json& state){
    if(state.value("desktopInputPending",false))waiting.set_value();
    if(state.value("on",false))enabled.set_value();
   },{}},mode);
  need(waitingSignal.wait_for(2s)==std::future_status::ready,"external ownership parks desktop enable");
  owned=false;
  runtime.desktopInputRetryAvailable();
  need(enabledSignal.wait_for(2s)==std::future_status::ready,"external ownership return retries even with unchanged desktop context");
  const auto before=observations.load();
  runtime.desktopProviderAvailable();
  const auto deadline=std::chrono::steady_clock::now()+1s;
  while(observations.load()==before&&std::chrono::steady_clock::now()<deadline)std::this_thread::sleep_for(1ms);
  runtime.stop();
  need(observations.load()>before&&applies.load()==2,"ordinary wake does not repeat ownership return");
 }
}

static void desktopObserveExternalOwner(){
 const auto before=applicationMouseCandidateReads;
 applicationIsolationSupported=true;
 g_desktopMouseBackendSelected=true;
 g_mousePolicyMode=2;
 applicationExternalPriorityOwnsInput=true;
 const auto blocked=mouseModeObserveForeground();
 need(blocked.exclusiveOwnerBlocked&&blocked.exclusiveInput==1&&applicationMouseCandidateReads==before,
      "production observer skips first candidate lookup under external ownership");
 applicationExternalPriorityOwnsInput=false;
 const auto returned=mouseModeObserveForeground();
 need(!returned.exclusiveOwnerBlocked&&returned.exclusiveInput==1&&applicationMouseCandidateReads==before+1,
      "production observer resumes candidate lookup on owner return");
 applicationExternalPriorityOwnsInput=true;
 g_externalPriorityDesktopMouseLoan.store(std::make_shared<const ymcc::externalpad::DesktopMouseLoan>());
 const auto loaned=mouseModeObserveForeground();
 need(!loaned.exclusiveOwnerBlocked&&applicationMouseCandidateReads==before+2,
      "an audited external loan permits manual candidate lookup");
 g_externalPriorityDesktopMouseLoan.store({});
 applicationExternalPriorityOwnsInput=false;
 applicationIsolationSupported=false;
 g_desktopMouseBackendSelected=false;
 g_mousePolicyMode=1;
}

static void desktopColdForegroundPending(){
 const auto oldForeground=applicationForeground;
 const auto oldDeck=g_desktopMouseDeckProof.result;
 const auto oldWindow=applicationWindow;
 const auto before=applicationMouseCandidateReads;
 applicationIsolationSupported=true;
 g_desktopMouseBackendSelected=true;
 g_desktopMouseDeckProof.result=ymcc::desktopMouse::DeckState::Clear;
 g_mousePolicyMode=1;
 applicationForeground={};
 applicationForeground.window=applicationWindow=123;
 applicationForeground.pid=45;
 applicationForeground.foregroundPending=true;
 Context pending;
 for(unsigned i=0;i<10;++i){
  pending=mouseModeObserveForeground();
  need(pending.exclusiveOwnerBlocked&&pending.exclusiveInput==1&&!pending.exclusiveSource,
       "unresolved Auto foreground parks cold source renewals");
 }
 need(applicationMouseCandidateReads==before,"no source lookup while cold Auto awaits identity");
 g_mousePolicyMode=2;
 const auto manual=mouseModeObserveForeground();
 need(!manual.exclusiveOwnerBlocked&&applicationMouseCandidateReads==before+1,
      "manual selection keeps its own admission during identity resolution");
 g_mousePolicyMode=1;
 applicationForeground.foregroundPending=false;
 applicationForeground.identityKnown=true;
 applicationForeground.foregroundImage="c:\\windows\\explorer.exe";
 ymccBackgroundUi::fse=true;
 const auto fse=mouseModeObserveForeground();
 need(g_desktopMouseFseParked&&fse.exclusiveOwnerBlocked&&!decide(Mode::Auto,fse).on&&applicationMouseCandidateReads==before+1,
      "FSE blocks a resolved source and parks candidate sampling");
 g_nativeDesktopMouseRequest.store(std::make_shared<NativeDesktopMouseRequest>());
 const auto returning=mouseModeObserveForeground();
 need(!g_desktopMouseFseParked&&!decide(Mode::Auto,returning).on&&applicationMouseCandidateReads==before+1,
      "FSE keeps outstanding return evidence without permitting takeover");
 g_nativeDesktopMouseRequest.store({});
 need(mouseModeObserveForeground().xboxFseActive&&g_desktopMouseFseParked,"return parks sampling again");
 ymccBackgroundUi::fse=false;
 const auto resolved=mouseModeObserveForeground();
 need(!g_desktopMouseFseParked&&!resolved.exclusiveOwnerBlocked&&applicationMouseCandidateReads==before+2,
      "first resolved observation immediately looks up the source");
 applicationForeground=oldForeground;applicationWindow=oldWindow;
 g_desktopMouseDeckProof.result=oldDeck;
 applicationIsolationSupported=false;g_desktopMouseBackendSelected=false;

 // Use the observed contexts to drive the real worker. Deliver each source
 // renewal separately so coalescing alone cannot satisfy the quiet check.
 Runtime runtime;
 std::atomic<bool> known=false;
 std::atomic<unsigned> observations=0,attempts=0,publications=0;
 Deps deps;
 deps.observe=[&]{
  const auto& c=known.load()?resolved:pending;
  ++observations;
  return c;
 };
 deps.apply=[&](bool on,const auto&){
  ++attempts;
  if(!known.load())return Json{{"ok",true},{"on",false},{"stateKnown",false},{"desktopInputPending",true}};
  return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true}};
 };
 deps.release=[]{return Json{{"ok",true},{"on",false}};};
 deps.publish=[&](const Json& state){
  if(state.value("desktopInputPending",false)||state.value("on",false))++publications;
 };
 runtime.start(std::move(deps),Mode::Auto);
 const bool initial=until([&]{return publications.load()!=0;});
 bool delivered=initial;
 for(unsigned i=0;delivered&&i<10;++i){
  const auto prior=observations.load();
  runtime.desktopInputRetryAvailable();
  delivered=until([&]{return observations.load()>prior;});
 }
 const auto parked=attempts.load();
 known=true;
 runtime.desktopProviderAvailable();
 const bool resumed=until([&]{return publications.load()>=2;});
 runtime.stop();
 need(delivered&&parked==1,"cold source notifications cannot repeat backend work before identity");
 need(resumed&&attempts.load()==2&&publications.load()==2,"identity completion reoffers one Auto start");
}

static void desktopRetryWhileExternalOwnerBlocks(){
 using namespace std::chrono_literals;
 for(const auto mode:{Mode::Auto,Mode::On}){
  Runtime runtime;
  std::atomic<bool> blocked=true;
  std::atomic<unsigned> applies=0;
  std::promise<void> pending,duplicate,enabled;
  auto pendingSignal=pending.get_future();
  auto duplicateSignal=duplicate.get_future();
  auto enabledSignal=enabled.get_future();
  Deps deps;
  deps.observe=[&]{
   Context c;c.desktopOnly=c.exclusiveDesktop=c.desktop=true;c.window=1;c.exclusiveInput=1;
   c.exclusiveOwnerBlocked=blocked.load();
   return c;
  };
  deps.apply=[&](bool on,const auto&){
   const auto count=++applies;
   if(on&&blocked.load()){
    if(count==2)duplicate.set_value();
    return Json{{"ok",true},{"on",false},{"stateKnown",false},{"desktopInputPending",true}};
   }
   return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true}};
  };
  bool pendingPublished=false;
  deps.publish=[&](const Json& state){
   if(state.value("desktopInputPending",false)&&!std::exchange(pendingPublished,true))pending.set_value();
   if(state.value("on",false))enabled.set_value();
  };
  runtime.start(std::move(deps),mode);
  need(pendingSignal.wait_for(2s)==std::future_status::ready,"external owner publishes pending");
  for(int i=0;i<10;++i)runtime.desktopInputRetryAvailable();
  need(duplicateSignal.wait_for(200ms)==std::future_status::timeout,"source retry cannot reapply while external owner still blocks");
  blocked=false;
  runtime.desktopProviderAvailable();
  need(enabledSignal.wait_for(2s)==std::future_status::ready&&applies.load()==2,"owner return retries on the same foreground");
  runtime.stop();
 }
}

static void desktopLateRetryAfterSuccessfulStart(){
 using namespace std::chrono_literals;
 Runtime runtime;
 std::promise<void> started,duplicate;
 auto startSignal=started.get_future(),duplicateSignal=duplicate.get_future();
 unsigned publications=0;
 std::atomic<unsigned> applies=0;
 Deps deps;
 deps.observe=[] {
  Context c;c.desktopOnly=c.exclusiveDesktop=c.desktop=true;c.window=1;c.exclusiveInput=2;
  return c;
 };
 deps.apply=[&](bool on,const auto&){
  if(++applies==1)runtime.desktopInputRetryAvailable();
  return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"backend","ymcc"}};
 };
 deps.retainConfirmedState=[](const Json& state){return state.value("on",false);};
 deps.publish=[&](const Json& state){
  if(!state.value("on",false))return;
  if(++publications==1)started.set_value();
  else if(publications==2)duplicate.set_value();
 };
 runtime.start(std::move(deps),Mode::Auto);
 const bool ready=startSignal.wait_for(2s)==std::future_status::ready;
 const bool repeated=duplicateSignal.wait_for(200ms)==std::future_status::ready;
 runtime.stop();
 need(ready&&!repeated&&applies==1,"late proof must not republish an already confirmed desktop mouse start");
}

static void desktopSpeedCases(){
 desktopOwnershipReturnWithSameContext();
 desktopRetryWhileExternalOwnerBlocks();
 desktopLateRetryAfterSuccessfulStart();
 using Clock=std::chrono::steady_clock;
 using namespace std::chrono_literals;
 for(const auto mode:{Mode::Auto,Mode::On}){
  std::atomic<int> phase{0};
  std::promise<void> paused,prepared,enabled;
  auto pausedSignal=paused.get_future(),preparedSignal=prepared.get_future(),enabledSignal=enabled.get_future();
  auto edge=Clock::now();
  auto elapsed=0ms;
  Runtime runtime;
  bool stageLogged=false;
  Deps deps{[&]{Context c;c.desktopOnly=c.exclusiveDesktop=true;c.desktop=true;c.window=1;
                   const auto observed=phase.load();c.ymcc=observed==0;c.exclusiveInput=observed==2?2:1;return c;},
    [&](bool on,const auto& stillValid){
     if(!on||!stillValid())return Json{{"ok",true},{"on",false},{"stateKnown",true}};
     elapsed=std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now()-edge);
     if(phase.load()==1)return Json{{"ok",true},{"on",false},{"desktopInputPending",true},
         {"desktopMousePendingRequestV1","initial-route-not-ready"}};
     return Json{{"ok",true},{"on",true},{"stateKnown",true},{"controlAllowed",true}};
    },[]{return Json{{"ok",true},{"on",false}};},[&](const Json& state){
     if(state.value("on",false))enabled.set_value();
     else if(state.value("desktopInputPending",false))prepared.set_value();
     else if(state.value("scene",std::string{})=="ymcc")paused.set_value();
    },{}};
  deps.logPublication=[&](const Json& state,const Json& evidence){
    if(state.value("desktopInputPending",false))
      stageLogged=evidence=="initial-route-not-ready" && !state.contains("desktopMousePendingRequestV1");
  };
  runtime.start(std::move(deps),mode);
  need(pausedSignal.wait_for(2s)==std::future_status::ready,"desktop-speed-policy-pauses-for-ymcc");
  edge=Clock::now();phase=1;runtime.desktopProviderAvailable();
  need(preparedSignal.wait_for(2s)==std::future_status::ready,"desktop-speed-prepares-after-hide");
  need(stageLogged,"desktop-speed-pending-stage-is-available-only-to-the-log-callback");
  need(elapsed<175ms,"desktop-speed-prepare-must-not-debounce");
  edge=Clock::now();phase=2;runtime.desktopProviderAvailable();
  need(enabledSignal.wait_for(2s)==std::future_status::ready,"desktop-speed-ready-edge-enables");
  need(elapsed<175ms,"desktop-speed-claim-must-not-debounce");
  runtime.requestStop();runtime.stop();
 }
}

static void joySpeedCases(){
 using Clock=std::chrono::steady_clock;
 using namespace std::chrono_literals;
 for(const auto mode:{Mode::Auto,Mode::On}){
  enum Phase{Overlay,Desktop,IdentityPending,Game};
  std::atomic<Phase> phase{Overlay};
  std::promise<void> paused,enabled,game;
  auto pausedSignal=paused.get_future(),enabledSignal=enabled.get_future(),gameSignal=game.get_future();
  std::atomic<int> opens{0},closes{0};
  std::atomic<bool> pendingSeen{false};
  auto edge=Clock::now();
  auto elapsed=0ms;
  Runtime runtime;
  runtime.start({[&]{
     Context c;c.window=1;c.compatibilityDesktop=true;
     const auto current=phase.load();
     c.ymcc=current==Overlay;c.foregroundPending=current==IdentityPending;
     c.identityKnown=c.classificationKnown=current==Desktop||current==Game;
     c.desktop=current==Desktop;c.game=current==Game;
     if(c.foregroundPending)pendingSeen=true;
     return c;
    },[&](bool on,const auto& stillValid){
     if(on&&stillValid()){
      if(++opens==1)elapsed=std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now()-edge);
     }else if(!on)++closes;
     return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"backend","joyxoff"}};
    },[]{return Json{{"ok",true},{"on",false}};},[&](const Json& state){
     if(state.value("on",false)&&phase.load()==Desktop)enabled.set_value();
     if(state.value("scene",std::string{})=="ymcc")paused.set_value();
     if(state.value("scene",std::string{})=="game"&&!state.value("on",false))game.set_value();
    },[](const Json& state){return state.value("on",false);}},mode);
  need(pausedSignal.wait_for(2s)==std::future_status::ready,"joy-speed-yields-to-ymcc");
  if(mode==Mode::Auto){
   phase=IdentityPending;runtime.foregroundChanged();
   need(until([&]{return pendingSeen.load();})&&opens==0,"joy-speed-does-not-cold-start-on-pending-auto-identity");
  }
  edge=Clock::now();phase=Desktop;runtime.foregroundChanged();
  need(enabledSignal.wait_for(2s)==std::future_status::ready,"joy-speed-starts-after-confirmed-desktop");
  need(elapsed<175ms,"joy-speed-start-must-not-debounce");
  if(mode==Mode::Auto){
   pendingSeen=false;const auto oldCloses=closes.load();phase=IdentityPending;runtime.foregroundChanged();
   need(until([&]{return pendingSeen.load();})&&closes==oldCloses,"joy-speed-keeps-running-on-pending-auto-identity");
   phase=Game;runtime.foregroundChanged();
   need(gameSignal.wait_for(2s)==std::future_status::ready&&closes==oldCloses+1,"joy-speed-yields-to-confirmed-auto-game");
  }
  runtime.stop();
 }
}

static void joyRunningAutoSwitchCases(){
 enum Phase{Desktop,Pending,Game,Overlay,Virtual,Asleep};
 for(const auto stop:{Game,Overlay,Virtual,Asleep,Pending}){
  Runtime worker;
  std::atomic<Phase> phase{Desktop};
  std::atomic<unsigned> starts{0},stops{0};
  std::atomic<bool> running{false};
  const auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},
      {"controlAllowed",true},{"backend","joyxoff"},{"provider","ymcc"}};};
  worker.start({[&]{Context c{1,10,100,true,false,false};const auto p=phase.load();
     c.foregroundPending=p==Pending;c.identityKnown=p!=Pending;c.game=p==Game;c.ymcc=p==Overlay;
     c.virtualController=p==Virtual;c.powerReady=p!=Asleep;return c;},
   [&](bool on,const auto& valid){
    if(!valid()){auto retired=receipt(running.load());retired["ok"]=false;return retired;}
    if(on)++starts;else ++stops;running=on;return receipt(on);
   },[&]{++stops;running=false;return receipt(false);},{},[](const Json& r){return r.value("backend",std::string{})=="joyxoff";}},Mode::Off);
  need(worker.set(Mode::On).value("on",false)&&starts==1,"joy-auto-switch starts once on desktop");
  const auto before=stops.load();
  phase=Pending;
  const auto switched=worker.set(Mode::Auto);
  need(running&&starts==1&&stops==before&&switched.value("on",false)&&!switched.value("pending",true),
       "joy-auto-switch retains existing output while foreground is unresolved");
  need(!switched.value("backendReadbackFresh",true)&&switched.value("scene",std::string{})=="unknown",
       "joy-auto-switch does not claim new provider readback or a desktop verdict");
  if(stop==Pending){
   need(!worker.set(Mode::Off).value("on",true)&&!running&&stops==before+1,"joy-auto-switch still allows immediate explicit off");
  }else{
   phase=stop;worker.foregroundChanged();
   need(until([&]{return !running.load()&&!worker.state().value("on",true);})&&stops==before+1,
        "joy-auto-switch still yields to settled game, overlay, virtual and sleep boundaries");
  }
  worker.stop();
 }
}

int main(int argc,char** argv){try{
 if(argc!=1){
  if(argc!=3||std::string(argv[1])!="--selected")throw std::runtime_error("unknown-mouse-policy-selection");
  const std::string selection=argv[2],prefix="release-retry:";
  if(selection=="application-copy-boundary"){
   nativeLibraryForegroundCases();
   g_gameRulesSnapshot=std::make_shared<const NativeGameRulesSnapshot>(NativeGameRulesSnapshot{true,{L"explicit-*"},{}});
   g_gameValveTarget.game={20,200,L"C:\\games\\title.exe"};
   g_gameValveTarget.qualificationObservedAt=1;
   g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();
   g_gameValveObservation.store(std::make_shared<const NativeGameValveSnapshot>(g_gameValveTarget));
   const auto focus=[&](std::string image,std::uintptr_t observed=900){
    applicationForeground=Context{900,20,200,false,false,false};
    applicationForeground.identityKnown=true;
    applicationForeground.foregroundImage=std::move(image);
    applicationForeground.foregroundClass="FixtureWindow";
    applicationForeground.applicationCategory="original";
    applicationForeground.rulesEpoch=9;
    applicationWindow=observed;
    return mouseModeObserveForeground();
   };
   const auto game=focus("c:\\games\\title.exe");
   need(game.game&&game.classificationKnown&&game.applicationCategory=="game"&&game.rulesEpoch==g_gameRulesEpoch.load(),"current-focus-publishes-shared-game-proof");
   const std::wstring folded=L"c:\\games\\title.exe", mixed=L"C:\\Games\\Title.EXE";
   std::wstring storage;
   const auto borrowed=borrowFoldedMouseImage(folded,storage);
   need(borrowed==folded&&borrowed.data()==folded.data()&&storage.empty(),"stable-path-borrows-image-without-copy");
   const auto owned=borrowFoldedMouseImage(mixed,storage);
   need(owned==folded&&owned.data()==storage.data(),"changed-fold-uses-owned-storage");
   for(const auto& decoded:{folded,mixed}){
    applicationImageIdentity=std::make_shared<const ForegroundImageIdentity>(ForegroundImageIdentity{decoded});
    need(focus("c:\\games\\title.exe")==game,"cached-image-and-fallback-publish-identical-context");
   }
   applicationImageIdentity.reset();
   // Compare the already-folded path against the original general path.
   const std::vector<std::wstring> names={L"",L"C:\\",L"D:/",L".EXE",L".exe.exe",
    L"C:\\apps\\TITLE.EXE.EXE",L"C:/games\\EXPLICIT-Tool.ExE",L"Steam.EXE",L"RPCS3-Nightly.exe",
    L"rpcs3.exe.exe",L"D:/apps/CK3.exe",L"E:/apps/AbC7.EXE",L"Z:/apps/\u00c9XAMPLE.EXE",
    std::wstring(260,L'X')+L"/AbC0.ExE",L"C:/"+std::wstring(198,L'A')+L".EXE"};
   const auto parsed=mouseAutoRulesParse(json{{"blacklist",{"TITLE.EXE.EXE","steam.exe","Steam.EXE"}},
                                                {"whitelist",{"ck3.exe","ABC7.exe"}}},42);
   need(parsed->overrides.validatedExeNames&&parsed->data["blacklist"]==json::array({"title.exe.exe","steam.exe"}),
        "validated rules preserve stored suffix and deduplicate before publication");
   auto rawRules=parsed->overrides;
   rawRules.validatedExeNames=false;
   const auto partial=mouseAutoRulesParse(json{{"blacklist",{"steam.exe","bad/path.exe"}}},43);
   need(!partial->overrides.valid&&!partial->overrides.validatedExeNames,"partial lists keep raw matcher");
   for(const auto& image:names){
    const auto executable=autoOverrideName(image);
    Context known;known.identityKnown=true;known.customRule=17;
    need(applyAutoOverrides(known,image,AutoOverrides{}).customRule==(image.empty()?17:0),
         "empty lists clear prior verdict only for usable images");
    need(applyAutoOverrides(known,image,parsed->overrides)==applyAutoOverrides(known,image,rawRules),
         "validated and raw list matching agree");
    const auto& catalog=ymcc::gameApplications::gameLibraries();
    const auto original=ymcc::gameApplications::normalizeExecutableName(std::wstring(applicationFilename(image)));
    need(manualMouseGameLibraryName(executable)==(std::find(catalog.begin(),catalog.end(),original)!=catalog.end()),
         "manual-shared-name-still-matches-literal-library-entries-only");
    Context observed;observed.identityKnown=true;observed.customRule=17;
    const AutoOverrides overrides{true,42,{L"TITLE.EXE",L"C:/APPS/.EXE"},{L"title.exe",L"CK3.EXE",L".EXE"}};
    const auto before=applyAutoOverrides(observed,image,overrides);
    applyAutoOverrideName(observed,executable,!image.empty(),overrides);
    need(observed==before,"manual-shared-name-preserves-original-unfolded-overrides");
   }
   for(const auto& raw:names){
    std::wstring fullStorage,filenameStorage;
    const auto oldImage=borrowFoldedMouseImage(raw,fullStorage);
    const auto file=borrowFoldedMouseImage(applicationFilename(raw),filenameStorage);
    need(foldedApplicationExecutable(file)==foldedForegroundExecutable(oldImage),"filename-only fold preserves Auto classification input");
    const std::vector<std::wstring> targets={raw,std::wstring(oldImage),L"other/"+std::wstring(applicationFilename(raw)),
     L"X"+raw,L"",raw+L".exe",L"C:/same/name.exe"};
    for(const auto& path:targets)for(bool pidMatch:{false,true})for(bool birthMatch:{false,true}){
     Context observed;observed.pid=17;observed.created=31;
     GameContextRules rules;rules.targetPid=pidMatch?17:18;rules.targetCreated=birthMatch?31:32;rules.targetPath=path;
     need(matchesGameTargetWithFoldedFilename(observed,raw,file,rules)==matchesGameTarget(observed,oldImage,rules),
          "filename-only fold preserves full path and owner proof");
    }
   }
   const std::vector<std::wstring> whitelist{L"",L"explicit-*",L"title.exe",L"abc?"};
   const std::vector<std::wstring> configured{L"ck3",L"steam",L"rpcs3-*"};
   const std::vector<std::wstring> noRules;
   for(const auto& raw:names) for(bool known:{false,true}) for(bool created:{false,true})
    for(bool target:{false,true}) for(bool hasRules:{false,true}){
     Context observed;observed.identityKnown=known;observed.created=created?200:0;
     const auto& allow=hasRules?whitelist:noRules;
     const auto& games=hasRules?configured:noRules;
     std::wstring foldStorage;
     const auto after=classifyFoldedApplicationFacts(observed,borrowFoldedMouseImage(raw,foldStorage),allow,games,target);
     const auto before=classifyApplicationFacts(observed,raw,allow,games,target);
     need(after.applies==before.applies&&after.emulator==before.emulator&&after.gameLibrary==before.gameLibrary&&after.game==before.game,
          "folded-classification-preserves-original-name-patterns-and-target-qualification");
    }
   for(const auto& raw:names) for(bool known:{false,true}) for(bool valid:{false,true}){
    Context observed;observed.identityKnown=known;observed.customRule=17;
    const AutoOverrides overrides{valid,42,{L"title.exe.exe",L"C:/APPS/.EXE"},{L"title.exe",L"CK3.EXE",L".EXE"}};
    std::wstring storage;
    const auto image=borrowFoldedMouseImage(raw,storage);
    const auto before=applyAutoOverrides(observed,image,overrides);
    applyAutoOverrideName(observed,foldedForegroundExecutable(image),!image.empty(),overrides);
    need(observed==before,"shared-executable-preserves-custom-override-precedence-and-empty-image");
   }
   {
    Context c;c.identityKnown=true;c.created=11;
    const auto facts=classifyApplicationFacts(c,L"C:/360Safe/safemon/360Tray.EXE",{L"360tray"},{L"*"},true);
    need(!facts.game&&!facts.gameLibrary,"360 tray is not a game even with stale identity and saved whitelist");
    need(classifyApplicationFacts(c,L"360Tray-Racing.exe",{L"360*"},{},false).game,"tray lookalike remains eligible");
   }
   for(const auto* exe:{L"DSX.exe",L"DSX.Steam.exe",L"DSX.Engine.Tray.Windows.exe"}){
    Context c;c.identityKnown=true;c.created=11;
    const auto facts=classifyApplicationFacts(c,exe,{L"dsx*"},{L"*"},true);
    need(!facts.game&&!facts.gameLibrary,"DSX is neither a game nor a launcher even with stale game proof");
    need(classifyApplicationFacts(c,L"DSX-racing.exe",{L"dsx*"},{},false).game,"DSX lookalike remains a game");
   }
   for(const auto& stem:ymcc::gameApplications::kGameLibraryRules){
    std::wstring upper(stem);
    std::transform(upper.begin(),upper.end(),upper.begin(),[](wchar_t x){return static_cast<wchar_t>(towupper(x));});
    Context known;known.identityKnown=true;
    need(manualMouseGameLibraryName(upper)&&classifyExecutableFacts(known,stem,{},{},false).gameLibrary,
         "initial and length shortcut preserves every platform for both modes");
    const auto collision=std::wstring(stem)+std::wstring(64,L'x');
    need(!classifyExecutableFacts(known,collision,{},{},false).gameLibrary,"length mask collisions require full names");
   }
   for(const auto* raw:{L"C:/ASUS/ArmouryCrateSE.EXE",L"CommandCenter.exe",L"ExternalControllerHelper.EXE",L"ArmouryCrate.exe",L"MSI Center M.exe",L"MCMOSDInfo.exe",
       L"AYASpace.exe",L"GPD WinControls.exe",L"MotionAssistant.exe",L"OneXConsole.exe"}){
    Context c;c.identityKnown=true;c.window=1;c.created=11;c.customRule=1;c.customRulesKnown=true;
    const auto facts=classifyApplicationFacts(c,raw,{L"*"},{L"*"},true);
    need(facts.gameLibrary&&!facts.game&&manualMouseGameLibraryName(autoOverrideName(raw)),
         "OEM frontend stays a platform with stale game proof, configured names and whitelist");
    applyApplicationFacts(c,GameContextRules{},facts);
    for(bool desktop:{false,true})for(auto mode:{Mode::On,Mode::Auto}){
     c.desktopOnly=desktop;
     need(!decide(mode,c).on&&hasConfirmedFocusRelease(mode,c),"OEM overrides manual and auto on both providers");
    }
   }
   for(const auto* raw:{L"C:/AYASpace/game.exe",L"ExternalControllerHelper-game.exe",L"MSI Center Racing.exe",L"OneXConsole-game.exe",L"ArmouryCrateSE.exe.exe"}){
    Context c;c.identityKnown=true;
    auto facts=classifyApplicationFacts(c,raw,{L"*"},{},false);
    need(!facts.gameLibrary&&facts.game&&!manualMouseGameLibraryName(autoOverrideName(raw)),
         "OEM folder, prefix and repeated suffix never exclude a different game");
   }
   need(focus("C:\\games\\explicit-tool.EXE").game,"actual-fallback-classifies-mixed-case");
   need(!focus("C:\\games\\title.exe.exe").game,"actual-target-rejects-different-full-path");
   const auto ordinary=focus("c:\\apps\\notepad.exe");
   need(!ordinary.game&&ordinary.applicationCategory=="ordinary"&&ordinary.foregroundClass=="FixtureWindow","ordinary-focus-preserves-identity-fields");
   need(focus("c:\\games\\explicit-tool.exe").game,"wildcard-whitelist-still-classifies");
   need(focus("c:\\steam\\steam.exe").gameLibrary,"platform-category-still-classifies");
   need(focus("c:\\emus\\rpcs3-canary.exe").emulator,"emulator-category-still-classifies");
   const auto stale=focus("c:\\games\\title.exe",901);
   need(!stale.identityKnown&&!stale.game&&stale.rulesEpoch==9&&stale.applicationCategory=="original"&&
        !stale.window&&!stale.pid&&!stale.created&&stale.foregroundImage.empty()&&stale.foregroundClass.empty()&&stale.foregroundPending,"fence-rejection-does-not-publish-classification");
   const auto empty=focus("");
   need(empty.rulesEpoch==g_gameRulesEpoch.load()&&!empty.classificationKnown&&empty.applicationCategory=="original","empty-image-updates-only-rule-metadata");
   std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection},{"hardware","NOT_TOUCHED"}}.dump();return 0;
  }
  if(selection=="desktop-speed"){
   desktopSpeedCases();
   std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection},{"hardware","NOT_TOUCHED"}}.dump();return 0;
  }
  if(selection=="joy-speed"){
   joySpeedCases();
   joyRunningAutoSwitchCases();
   std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection},{"hardware","NOT_TOUCHED"}}.dump();return 0;
  }
  if(selection=="external-owner"){
   desktopObserveExternalOwner();
   desktopColdForegroundPending();
   desktopOwnershipReturnWithSameContext();
   desktopRetryWhileExternalOwnerBlocks();
   std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection},{"hardware","NOT_TOUCHED"}}.dump();return 0;
  }
  if(selection=="isolation-stop"){
   isolationStopCases();
   std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection},{"hardware","NOT_TOUCHED"}}.dump();return 0;
  }
  if(selection=="mode-save"){
   requestRegression::saveCases();
   std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection}}.dump();return 0;
  }
  if(selection=="shortcut-modes"){
   requestRegression::run();
   std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection}}.dump();return 0;
  }
  if(selection!="release-retry"&&(selection.rfind(prefix,0)!=0||selection.size()==prefix.size()))throw std::runtime_error("unknown-mouse-policy-selection");
  releaseRetryCases(selection=="release-retry"?std::string{}:selection.substr(prefix.size()));
  std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection},{"scenarios",releaseRetryScenarios},{"consumer","production mouse_mode_policy::Runtime"},{"hardware","NOT_TOUCHED"}}.dump();return 0;
 }
 const std::wstring win=L"c:\\windows",explorer=win+L"\\explorer.exe";
 need(desktopSurface(explorer,win,L"DV2ControlHost"),"logged-explorer-popup-remains-desktop");
 for(const auto cls:{L"TopLevelWindowForOverflowXamlIsland",L"NotifyIconOverflowWindow",L"Shell_TrayWnd",L"Windows.UI.Composition.DesktopWindowContentBridge",L"#32768",L"CabinetWClass",L"WorkerW",L"Progman"})need(desktopSurface(explorer,win,cls),"verified-explorer-surface-does-not-depend-on-class-list");
 need(!desktopSurface(L"c:\\games\\explorer.exe",win,L"Shell_TrayWnd"),"same-name-non-system-explorer-must-not-qualify");
 need(!desktopSurface(L"c:\\windows\\explorer.exe.malware",win,L"Progman"),"shell-path-must-match-completely");
 need(!desktopSurface(L"c:\\games\\tmnt.exe",win,L"SDL_app"),"game-window-class-does-not-qualify-as-desktop");
 need(!desktopSurface(explorer,L"",L"Progman"),"missing-windows-root-never-qualifies");
 Context desktop{1,10,100,true,false,false},windowed{2,20,200,false,false,false},full{3,20,200,false,false,false},ymcc{4,30,300,false,true,false},unknown{};
 windowed.game=full.game=true;windowed.identityKnown=full.identityKnown=true;windowed.foregroundImage=full.foregroundImage="c:/games/title.exe";
 need(decide(Mode::Auto,desktop).on,"confirmed-desktop-enable");need(!decide(Mode::Auto,windowed).on,"windowed-game-off");need(!decide(Mode::Auto,full).on,"fullscreen-game-off");need(!decide(Mode::Auto,ymcc).on,"ymcc-pauses-auto");need(!decide(Mode::Auto,unknown).on,"null-foreground-never-desktop");need(decide(Mode::On,full).on,"manual-on-allows-game");need(!decide(Mode::Off,desktop).on,"manual-off-ignores-desktop");auto sd=desktop;sd.steam=true;need(!decide(Mode::On,sd).on,"sd-admission-before-manual-on");
 applicationScopeCases();
 isolationStopCases();
 desktopSpeedCases();
 joyRunningAutoSwitchCases();
 auto virtualDesktop=desktop;virtualDesktop.desktopOnly=true;virtualDesktop.virtualController=true;
 for(const auto mode:{Mode::On,Mode::Auto}){
  const auto decision=decide(mode,virtualDesktop);
  need(!decision.on&&std::string(decision.reason)=="desktop_virtual_controller_active","virtual target blocks desktop output");
 }
 virtualDesktop.steam=true;
 need(std::string(decide(Mode::On,virtualDesktop).reason)=="steamdeck_managed","steam retains priority over desktop virtual owner");
 auto custom=desktop;custom.identityKnown=true;custom.customRule=-1;
 need(!decide(Mode::Auto,custom).on,"custom-blacklist-overrides-desktop");
 need(decide(Mode::On,custom).on,"manual-on-ignores-custom-blacklist");
 custom=full;custom.customRule=1;
 need(!decide(Mode::Auto,custom).on,"custom-whitelist-cannot-override-focused-game");
 custom.game=false;custom.emulator=true;custom.gameLibrary=true;
 need(!decide(Mode::Auto,custom).on,"custom-whitelist-cannot-override-system-categories");
 need(!decide(Mode::Off,custom).on,"manual-off-precedes-custom-whitelist");
 custom.ymcc=true;need(!decide(Mode::Auto,custom).on,"ymcc-precedes-custom-whitelist");need(!decide(Mode::On,custom).on,"manual-on-ymcc-precedes-custom-whitelist");
 custom.ymcc=false;custom.steam=true;need(!decide(Mode::On,custom).on,"sd-precedes-custom-whitelist");
 custom.steam=false;custom.window=0;need(!decide(Mode::Auto,custom).on,"null-foreground-precedes-custom-whitelist");
 custom=desktop;custom.customRulesKnown=false;need(!decide(Mode::Auto,custom).on,"invalid-custom-rules-fail-closed");need(decide(Mode::On,custom).on,"manual-on-does-not-depend-on-mouse-rules");
 AutoOverrides overrides;overrides.blacklist={L"explorer.exe"};overrides.whitelist={L"steam.exe"};
 custom=desktop;custom.identityKnown=true;
 need(applyAutoOverrides(custom,L"c:\\windows\\explorer.exe",overrides).customRule==-1,"custom-list-exact-basename");
 need(applyAutoOverrides(custom,L"c:\\apps\\steam.exe",overrides).customRule==1,"custom-whitelist-exact-basename");
 need(applyAutoOverrides(custom,L"c:\\apps\\steam.exe.other.exe",overrides).customRule==0,"custom-list-no-substring-match");
 const auto initialRules=g_mouseAutoRules.load();
 const auto writeRules=[](const char* kind,const json& list,const json& expected){return mouseAutoRulesSet({{kind,list},{"expected",expected}});};
 auto saved=writeRules("blacklist",{"CHROME.EXE","chrome.exe"},initialRules->data);
 need(saved.value("ok",false)&&saved["blacklist"].size()==1,"custom-list-save-normalizes-deduplicates");
 need(persistedMouseRules["mouseAutoRules"]==g_mouseAutoRules.load()->data,"custom-list-persistence-matches-published-snapshot");
 need(writeRules("whitelist",{"chrome.exe"},g_mouseAutoRules.load()->data).value("ok",false)&&g_mouseAutoRules.load()->overrides.blacklist.empty(),"custom-list-move-removes-opposite-entry");
 auto beforeRules=g_mouseAutoRules.load();auto beforeWakes=mouseRuleWakes;
 const auto diskBefore=persistedMouseRules;
 mouseRuleWriteFails=true;need(!writeRules("blacklist",{"steam.exe"},beforeRules->data).value("ok",true),"custom-list-write-failure-rejected");
 need(g_mouseAutoRules.load()==beforeRules&&mouseRuleWakes==beforeWakes,"custom-list-write-failure-keeps-current-runtime");mouseRuleWriteFails=false;
 for(const auto* changed:{"blacklist","whitelist"}){
  persistedMouseRules=diskBefore;
  persistedMouseRules["mouseAutoRules"][changed].push_back("external.exe");
  const auto newer=persistedMouseRules;
  const auto conflict=writeRules("blacklist",{"steam.exe"},beforeRules->data);
  need(!conflict.value("ok",true)&&conflict.value("reason","")==std::string("mouse-rules-conflict")&&
       conflict[changed]==newer["mouseAutoRules"][changed],"custom-list-conflict-returns-newer-list");
  need(persistedMouseRules==newer&&g_mouseAutoRules.load()==beforeRules&&mouseRuleWakes==beforeWakes,"custom-list-conflict-does-not-write-publish-or-wake");
 }
 const auto latest=persistedMouseRules["mouseAutoRules"];
 persistedMouseRules["unrelated"]=true;
 need(writeRules("blacklist",{"steam.exe"},latest).value("ok",false)&&
      persistedMouseRules["unrelated"]==true&&g_mouseAutoRules.load()->data["whitelist"]==latest["whitelist"]&&
      mouseRuleWakes==beforeWakes+1,"custom-list-explicit-retry-preserves-external-and-unrelated-settings");
 const auto current=g_mouseAutoRules.load()->data;
 need(!writeRules("blacklist",current["blacklist"],current).value("ok",true)&&mouseRuleWakes==beforeWakes+1,"custom-list-noop-does-not-wake");
 for(const auto* bad:{"*.exe","C:\\Apps\\a.exe","a",".exe","foo.exe ","foo?.exe"})need(!writeRules("blacklist",{bad},current).value("ok",true),"custom-list-invalid-exe-rejected");
 need(!mouseAutoRulesSet({{"blacklist",json::array()},{"whitelist",json::array()},{"expected",current}}).value("ok",true),"custom-list-ambiguous-patch-rejected");
 need(!mouseAutoRulesSet({{"blacklist",json::array()}}).value("ok",true),"custom-list-unconditional-patch-rejected");
 need(!mouseAutoRulesParse(json{{"blacklist",{"same.exe"}},{"whitelist",{"same.exe"}}},3)->overrides.valid,"custom-list-persisted-overlap-not-silently-accepted");
 need(!mouseAutoRulesParse(json::array(),3)->overrides.valid,"custom-list-invalid-persisted-shape-rejected");
 auto tooMany=json::array();for(int i=0;i<65;++i)tooMany.push_back(std::to_string(i)+".exe");
 need(!writeRules("blacklist",tooMany,current).value("ok",true),"custom-list-size-bound-enforced");
 g_mouseAutoRules.store(initialRules);
 std::mutex io;Context observed=desktop;bool backend=false,failStop=false,moveOnEnable=false,manualMove=false,manualYmccMove=false;unsigned starts=0,stops=0;std::vector<Json> events;
 Runtime runtime;const auto observe=[&]{std::lock_guard lock(io);return observed;};
 auto release=[&]{std::lock_guard lock(io);++stops;if(!failStop)backend=false;return Json{{"ok",!failStop},{"on",backend},{"stateKnown",true},{"provider","ymcc"},{"controlAllowed",true},{"verification","backend-state"}};};
 runtime.start({observe,[&](bool on,const std::function<bool()>& valid){
   if(on&&valid&&!valid())return Json{{"ok",false},{"on",false},{"stateKnown",true}};
   {std::lock_guard lock(io);if(on){++starts;backend=true;if(moveOnEnable||manualMove){observed=full;moveOnEnable=manualMove=false;}if(manualYmccMove){observed=ymcc;manualYmccMove=false;}}else{++stops;if(!failStop)backend=false;}}
   std::lock_guard lock(io);return Json{{"ok",on||!failStop},{"on",backend},{"stateKnown",true},{"provider","ymcc"},{"controlAllowed",true},{"mappingVerified",false},{"verification",on?"process-liveness":"backend-state"}};
 },release,[&](const Json& state){std::lock_guard lock(io);events.push_back(state);}},Mode::Off);
 auto move=[&](Context c){{std::lock_guard lock(io);observed=c;}runtime.wake();};
 auto on=[&]{std::lock_guard lock(io);return backend;};
 need(runtime.set(Mode::Auto).value("on",false),"auto-start-on-desktop");need(!runtime.state().value("mappingVerified",true),"liveness-not-mapping-proof");
 move(ymcc);need(until([&]{return runtime.state().value("scene",std::string{})=="ymcc"&&!on();}),"ymcc-foreground-disables");need(runtime.current()==Mode::Auto,"ymcc-keeps-automatic-choice");
 move(desktop);need(until(on),"minimize-to-desktop-restores");move(windowed);need(until([&]{return !on();}),"windowed-game-disables");move(ymcc);need(until([&]{return runtime.state().value("scene",std::string{})=="ymcc";}),"summon-from-game-pauses");move(full);need(until([&]{return runtime.state().value("scene",std::string{})=="game"&&!on();}),"minimize-to-fullscreen-stays-off");
 need(runtime.set(Mode::On).value("on",false),"manual-on-starts-in-game");move(ymcc);need(until([&]{return runtime.state().value("scene",std::string{})=="ymcc"&&!on();}),"manual-on-pauses-in-ymcc");
 need(runtime.current()==Mode::On,"ymcc-pause-keeps-on-selected");move(full);
 need(until([&]{return runtime.state().value("scene",std::string{})=="manual"&&on();}),"manual-on-restores-in-game-after-ymcc-minimize");
 const auto keepOn=[&](Context changed,const char* message){
  move(changed);need(until([&]{return runtime.state().value("foregroundWindow",std::string{})==std::to_string(changed.window);})&&on(),message);
 };
 auto blockedApp=desktop;blockedApp.window=101;blockedApp.customRule=-1;keepOn(blockedApp,"manual-on-keeps-running-in-custom-blacklist");
 auto blockedEmulator=desktop;blockedEmulator.window=102;blockedEmulator.emulator=true;keepOn(blockedEmulator,"manual-on-keeps-running-in-emulator");
 auto blockedLibrary=desktop;blockedLibrary.window=103;blockedLibrary.gameLibrary=true;blockedLibrary.identityKnown=true;
 move(blockedLibrary);need(until([&]{return runtime.state().value("scene",std::string{})=="game-library"&&!on();}),"manual-on-yields-to-the-focused-platform");
 move(full);need(until(on),"manual-on-resumes-in-a-game-after-platform-focus");
 keepOn(unknown,"manual-on-keeps-running-without-foreground-identity");
 need(!runtime.set(Mode::Off).value("on",true),"manual-off-confirmed");move(desktop);std::this_thread::sleep_for(std::chrono::milliseconds(220));need(!on(),"off-kept-on-desktop");
 // Reproduce the late-enable race inside actual policy consumer IO.
 {std::lock_guard lock(io);moveOnEnable=true;observed=desktop;}
 runtime.set(Mode::Auto);need(until([&]{return runtime.state().value("scene",std::string{})=="game"&&!on();}),"late-desktop-enable-withdrawn-in-game");
 {std::lock_guard lock(io);observed=desktop;manualMove=true;}
 need(runtime.set(Mode::On).value("on",false)&&on(),"manual-on-late-enable-survives-game-focus");
 runtime.set(Mode::Off);{std::lock_guard lock(io);observed=desktop;manualYmccMove=true;}
 runtime.set(Mode::On);need(until([&]{return !on()&&runtime.state().value("scene",std::string{})=="ymcc";}),"manual-late-enable-withdrawn-on-ymcc-focus");
 move(desktop);runtime.set(Mode::Auto);need(until(on),"desktop-before-null-transition");
 move(unknown);std::this_thread::sleep_for(std::chrono::milliseconds(40));need(on(),"short-null-foreground-keeps-admitted-mouse-state");
 move(desktop);need(until(on),"desktop-return-within-grace-keeps-mouse");
 move(unknown);std::this_thread::sleep_for(std::chrono::milliseconds(40));move(windowed);need(until([&]{return !on();}),"real-game-interrupts-null-grace");
 move(desktop);need(until(on),"desktop-restores-after-game");
 move(unknown);std::this_thread::sleep_for(std::chrono::milliseconds(40));const auto duringGrace=runtime.set(Mode::Off);need(!duringGrace.value("on",true),"manual-off-interrupts-null-grace");
 move(desktop);runtime.set(Mode::Auto);need(until(on),"desktop-before-sustained-null");
 const auto providerCommands=[&]{std::lock_guard lock(io);return starts+stops;};
 const auto commandsBeforeNull=providerCommands();
 move(unknown);for(int i=0;i<12;i++){runtime.wake();std::this_thread::sleep_for(std::chrono::milliseconds(30));}
 need(until([&]{const auto state=runtime.state();return state.value("scene",std::string{})=="unknown"&&
      !state.value("stateKnown",true)&&!state.value("pending",true);}),"null-event-storm-settles-policy-unknown");
 need(on()&&providerCommands()==commandsBeforeNull,"expired-null-does-not-command-an-unverified-provider");
 move(desktop);runtime.set(Mode::On);need(until(on),"manual-on-before-sd-admission");
 move(sd);need(until([&]{return runtime.state().value("provider",std::string{})=="steam"&&!on();}),"sd-transition-releases-owned-mouse");need(!runtime.state().value("stateKnown",true),"sd-does-not-claim-steam-output-known");
 move(desktop);need(until(on),"leaving-sd-restores-selected-manual-mode");
 runtime.set(Mode::Off);move(unknown);
 const auto commandsBeforeCold=providerCommands();runtime.set(Mode::Auto);
 need(until([&]{return !on()&&runtime.state().value("scene",std::string{})=="unknown";})&&
      providerCommands()==commandsBeforeCold,"cold-null-focus-never-starts-or-releases-provider");
 runtime.set(Mode::Off);
 // A same-HWND/PID identity change invalidates an old instance.
 auto recycled=desktop;recycled.created=999;move(desktop);move(recycled);
 need(!on()&&runtime.current()==Mode::Off,"fresh-desktop-instance-does-not-override-manual-off");
 runtime.set(Mode::Auto);need(until(on),"fresh-desktop-instance-qualifies-in-auto");
 // Off failure must remain visible and must never appear as a confirmed stop.
 {std::lock_guard lock(io);failStop=true;}
 const auto failed=runtime.set(Mode::Off);need(!failed.value("ok",true)&&failed.value("on",false),"failed-close-remains-on-with-error");
 {std::lock_guard lock(io);failStop=false;}
 runtime.set(Mode::Off);need(!on(),"explicit-retry-settles-provider");
 move(desktop);runtime.set(Mode::Off);
 const auto older=runtime.request(Mode::Auto);
 const auto newer=runtime.set(Mode::Off);const auto late=runtime.wait(Mode::Auto,older);
 need(newer.value("mode",std::string{})=="off"&&!on(),"newer-explicit-off-wins-over-auto");
 need(late.value("mode",std::string{})=="off"&&late.value("superseded",false),"old-response-cannot-relabel-newer-mode");need(runtime.records().size()>8,"native-transition-history-recorded");runtime.stop();need(!events.empty(),"native-consumer-publishes-receipts");
 semiStaticOffCases();requestRegression::run();
 releaseRetryCases();
 std::cout<<Json{{"status","PASS"},{"cases",cases},{"scenarios",releaseRetryScenarios},{"consumer","production mouse_mode_policy::Runtime"},{"hardware","NOT_TOUCHED"},
    {"mouseCycleAuditReplay",{{"scope","fixture-providers-and-capture-sink"},{"cycleReceipts",requestRegression::cycleReceipts},
      {"shortcutSubmits",requestRegression::shortcutSubmits},{"shortcutCycleReceipts",requestRegression::shortcutCycleReceipts},
      {"shortcutCancels",requestRegression::shortcutCancels},{"legacyHoldResets",requestRegression::holdResets},
                             {"publishedContexts",requestRegression::publishedContexts}}}}.dump();return 0;
}catch(const std::exception& e){std::cout<<Json{{"status","FAIL"},{"error",e.what()},{"cases",cases}}.dump();return 1;}}
