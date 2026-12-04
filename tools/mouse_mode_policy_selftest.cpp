#define NOMINMAX
#include "mouse_mode_policy.h"
#include "mouse_mode_foreground_rules.h"
#include "mouse_mode_application_rules.h"
#include "desktop_mouse_deck_proof.h"
#include "sleep_power_state.h"
#include <array>
#include <iostream>
#include <future>
#include <vector>

// Only OS identity and existing game/rule snapshots are memory leaves. The
// production consumer below is extracted verbatim from main.cpp by the runner.
using HWND=void*;
using DWORD=unsigned long;
static ymcc::mousePolicy::Context applicationForeground;
static std::uintptr_t applicationWindow=0;
static unsigned applicationForegroundReads=0;
static unsigned applicationWindowReadsUntilChange=0;
static std::function<void()> applicationWindowChange;
static HWND GetForegroundWindow(){
 if(applicationWindowReadsUntilChange&&!--applicationWindowReadsUntilChange)std::exchange(applicationWindowChange,{})();
 return reinterpret_cast<HWND>(applicationWindow);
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
 unsigned long long generation=1,rulesEpoch=100,qualificationObservedAt=0;
};
static NativeGameValveSnapshot g_gameValveTarget;
static std::atomic<std::shared_ptr<const NativeGameValveSnapshot>> g_gameValveObservation;
// This fixture still runs the ordinary JoyXoff foreground path. The desktop
// proof and its actual native consumers have their own production fixture.
namespace ymcc::gameInventory {static std::atomic<std::uint64_t> invalidation{0};}
static std::atomic<std::uint64_t> g_desktopMouseBoundary{0},g_desktopMouseSafety{0},g_desktopMouseSummonUntil{0};
static std::atomic<std::uint64_t> g_desktopMouseFocusEpoch{1};
static std::uint64_t applicationTick=0;
static std::uint64_t GetTickCount64(){return applicationTick;}
static std::atomic<bool> g_desktopMouseBackendSelected{false};
static ymcc::desktopMouse::DeckProof g_desktopMouseDeckProof;
static bool applicationPowerReady=false,applicationPhysicalDeck=false;
static unsigned applicationPowerReads=0,applicationDeckOffers=0;
static void desktopMouseRefreshDeckProof(const ymcc::sleeppower::SharedPowerV1&){++applicationDeckOffers;}
static bool desktopMousePhysicalDeck(){return applicationPhysicalDeck;}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& value){
 ++applicationPowerReads;
 if(!applicationPowerReady)return false;
 value.generation=1;value.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;return true;
}
static bool desktopMouseGameClear(const NativeGameValveSnapshot*,std::uint64_t,std::uint64_t,std::uint64_t,std::uint64_t){return false;}
static bool desktopMouseStartMenuSurface(const std::wstring&,bool){return false;}
static void desktopMouseRefreshGameProof(const ymcc::mousePolicy::Context&,const NativeGameValveSnapshot*,bool,const ymcc::sleeppower::SharedPowerV1&){}
static void desktopMouseBoundary(){}
static void desktopMouseScheduleCursorHook() noexcept {}
static std::mutex g_gameValveMx,g_gameRulesMx;
static std::atomic<unsigned long long>g_gameRulesEpoch{100};
static std::atomic<int>g_mousePolicyMode{1};
static unsigned mouseRuleWakes=0;
static struct {void wake(){++mouseRuleWakes;}ymcc::mousePolicy::Mode current()const{return g_mousePolicyMode.load()==1?ymcc::mousePolicy::Mode::Auto:g_mousePolicyMode.load()==2?ymcc::mousePolicy::Mode::On:ymcc::mousePolicy::Mode::Off;}} g_mousePolicy;
static std::atomic<bool> g_desktopMouseFeeding{false};
struct TestMouseSource {std::uint64_t ticket=0;bool singlePad=true;};
static bool applicationExclusive=false;
static int applicationExclusiveState=1;
static std::atomic<std::shared_ptr<const int>> g_nativeDesktopMouseRequest;
static bool nativeDesktopMouseSupported(){return applicationExclusive;}
static bool nativeDesktopMouseRequestMatches(int){return true;}
static int nativeDesktopMouseState(){return applicationExclusiveState;}
static std::shared_ptr<const TestMouseSource> nativeDesktopMouseCandidate(std::uint64_t){return {};}
static std::string inputHostConfiguredPersona(){return "disabled";}
static unsigned GetCurrentProcessId(){return 9000;}
static DWORD GetWindowThreadProcessId(HWND hwnd,DWORD* pid){
 if(!hwnd)return 0;
 *pid=applicationForeground.pid;return 1;
}
static std::function<void(ymcc::mousePolicy::Context&)> focusIdentityReadback;
namespace ymcc::mousePolicy {struct ForegroundObserver {Context observe(bool steam){
 auto c=observeForeground(steam);if(focusIdentityReadback)focusIdentityReadback(c);return c;
}};}
static std::function<void()> queuedFocusIdentity;
static unsigned focusIdentityOffers=0;
static struct {
 bool post(std::function<void()> read,std::function<void()> done){
  if(queuedFocusIdentity)return false;
  ++focusIdentityOffers;queuedFocusIdentity=[read=std::move(read),done=std::move(done)]{read();done();};return true;
 }
} g_mouseFocusReads;
static void desktopMouseObserveFocusVerdict(const ymcc::mousePolicy::Context&){}
static std::vector<std::wstring> applicationWhitelist,applicationConfigured;
static bool applicationRulesFail=false;static unsigned applicationRuleReads=0;
struct NativeGameRulesSnapshot {bool known=true;std::vector<std::wstring> whitelist,configured;};
static std::shared_ptr<const NativeGameRulesSnapshot> g_gameRulesSnapshot;
static void nativeRefreshGameRulesEpochFromDiskLocked(){if(applicationRulesFail)throw std::runtime_error("rules unavailable");}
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
static bool ymSettingsPatchSection(const char* section,const json& patch){if(mouseRuleWriteFails||std::string(section)!="gamepad")return false;persistedMouseRules=patch;return true;}
#include "mouse_auto_rules_consumer.inc"
static unsigned cases=0;
static void need(bool v,const char* reason){if(!v)throw std::runtime_error(reason);++cases;}
static bool until(const std::function<bool()>& f){const auto end=std::chrono::steady_clock::now()+std::chrono::seconds(4);while(std::chrono::steady_clock::now()<end){if(f())return true;std::this_thread::sleep_for(std::chrono::milliseconds(5));}return false;}

static std::vector<std::string> releaseRetryScenarios;
struct ReleaseRetryFixture {
 std::mutex mx;Context foreground{1,10,100,true,false,false};
 std::atomic<bool> active{false},fails{false},known{true},closeDespiteFailure{false},failEnable{false},throwsClose{false};
 std::atomic<unsigned> enables{0},closes{0},releases{0},published{0},changeOnObservation{0};
 std::atomic<unsigned> legacyFailures{0};
 std::atomic<bool> ymccDesktopOnly{false};
 std::atomic<int> provider{0};std::atomic<std::uint64_t> nowMs{0},injectedSequence{0},publishedSequence{0};
 std::atomic<bool> injectReadback{false},stalePublished{false},changeDuringClose{false},modeDuringClose{false};
 Runtime runtime;
 static Context desktop(){return Context{1,10,100,true,false,false};}
 static Context game(){auto c=Context{2,20,200,false,false,false};c.game=true;c.identityKnown=true;c.foregroundImage="c:/games/title.exe";return c;}
 const char* backend()const{return ymccDesktopOnly.load()?"ymcc":provider.load()?"gamebar":"joyxoff";}
 Json receipt(bool ok){return {{"ok",ok},{"on",known.load()&&active.load()},{"stateKnown",known.load()},{"controlAllowed",true},{"provider","ymcc"},{"backend",backend()},{"error",ok?"":"close unavailable"}};}
 ReleaseRetryFixture(){
  runtime.start({[&]{std::lock_guard lock(mx);if(changeOnObservation.load()&&changeOnObservation.fetch_sub(1)==1)foreground=desktop();
    auto c=foreground;if(ymccDesktopOnly.load()){c.desktopOnly=true;c.identityKnown=c.classificationKnown=true;}return c;},
   [&](bool on,const std::function<bool()>& valid){
    if(on){
     ++enables;
     if(legacyFailures.load()){
      --legacyFailures;auto result=receipt(false);result["stateKnown"]=false;result["reason"]="legacy_mouse_retirement_failed";return result;
     }
     if(!failEnable.load()&&valid&&valid())active=true;
     return receipt(!failEnable.load());
    }
    ++closes;if(throwsClose.load())throw std::runtime_error("provider unavailable");if(!fails.load()||closeDespiteFailure.load())active=false;
    auto result=receipt(!fails.load());
    if(injectReadback.exchange(false)){
     // An external provider read wins while the old OFF result is in flight.
     provider=1;active=true;injectedSequence=runtime.acceptBackendReadback(receipt(true)).at("sequence").get<std::uint64_t>();
    }
    if(changeDuringClose.exchange(false)){std::lock_guard lock(mx);foreground=desktop();}
    if(modeDuringClose.exchange(false))runtime.request(Mode::On);
    return result;
   },[&]{++releases;if(!fails.load())active=false;return Json{{"ok",!fails.load()},{"on",false},{"stateKnown",false},{"provider","steam"},{"controlAllowed",false}};},
   [&](const Json& result){++published;if(injectedSequence.load()&&result.value("backend",std::string{})=="joyxoff")stalePublished=true;publishedSequence=result.at("sequence").get<std::uint64_t>();},
   [&](const Json& result){return result.value("backend",std::string{})==backend();},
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
  need(f.runtime.set(Mode::On).value("on",false),"release-retry-new-manual-on-wins");const auto manualCloses=f.closes.load();f.tick(2000000);
  need(f.active.load()&&f.closes.load()==manualCloses,"release-retry-old-auto-off-cannot-overwrite-new-mode");
  f.runtime.set(Mode::Auto);f.tick(3000000); // New game OFF fails; change focus during its next dispatch admission.
  const auto guardedCloses=f.closes.load();f.changeOnObservation=2;f.tick(4000000);
  need(f.active.load()&&f.closes.load()==guardedCloses&&f.runtime.state().value("scene",std::string{})=="desktop","release-retry-reobserves-before-off-dispatch");
  // Same HWND/PID with a new rule epoch is a new policy context.
  auto rule=ReleaseRetryFixture::game();f.move(rule);rule.customRule=1;++rule.customRulesEpoch;f.move(rule);const auto ruleCloses=f.closes.load();f.tick(5000000);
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
  f.runtime.set(Mode::On);f.fails=true;auto steam=ReleaseRetryFixture::desktop();steam.steam=true;f.move(steam);const auto releases=f.releases.load();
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
 if(selected("legacy-retirement-stable-desktop")){
  ReleaseRetryFixture f;f.runtime.set(Mode::Off);f.ymccDesktopOnly=true;f.legacyFailures=1;
  const auto first=f.runtime.set(Mode::On);const auto calls=f.enables.load();
  need(!f.active.load()&&!first.value("stateKnown",true)&&first.value("reason",std::string{})=="legacy_mouse_retirement_failed","legacy-retry-initial-failure-is-closed");
  for(unsigned i=0;i<8;++i)f.tick(999);
  need(f.enables.load()==calls&&!f.active.load(),"legacy-retry-events-cannot-accelerate-backoff");
  f.nowMs=1000;
  need(until([&]{return f.runtime.state().value("on",false)&&f.active.load();}),"legacy-retry-recovers-without-desktop-change-or-request");
  const auto seq=f.runtime.state().at("sequence");f.tick(999999);
  need(f.enables.load()==calls+1&&f.runtime.state().at("sequence")==seq,"legacy-retry-success-is-silent");
  releaseRetryScenarios.push_back("legacy-retirement-stable-desktop");
 }
 if(selected("legacy-retirement-budget-and-authority")){
  std::atomic<bool> owned{true};
  ReleaseRetryFixture f;f.runtime.set(Mode::Off);f.ymccDesktopOnly=true;f.legacyFailures=20;
  f.runtime.set(Mode::On);const auto calls=f.enables.load();
  for(const auto at:{1000u,3000u,7000u}){
   const auto before=f.enables.load();f.tick(at-1);
   need(f.enables.load()==before,"legacy-retry-respects-each-backoff");f.tick(at);
   need(f.enables.load()==before+1&&!f.active.load(),"legacy-retry-failed-attempt-stays-off");
  }
  f.tick(999999);need(f.enables.load()==calls+3,"legacy-retry-stops-after-three-attempts");
  f.runtime.set(Mode::Auto);
  f.move(ReleaseRetryFixture::game());const auto afterGame=f.enables.load();
  f.tick(1499999);
  need(f.enables.load()==afterGame&&!f.active.load()&&f.runtime.state().value("scene",std::string{})=="game","legacy-retry-cannot-replay-into-game");
  f.move(ReleaseRetryFixture::desktop());
  auto steam=ReleaseRetryFixture::desktop();steam.steam=true;f.move(steam);const auto afterSteam=f.enables.load();
  f.tick(1999999);
  need(f.enables.load()==afterSteam&&!f.active.load()&&f.runtime.state().value("provider",std::string{})=="steam","legacy-retry-cannot-replay-into-steam");
  f.move(ReleaseRetryFixture::desktop());
  const auto guarded=f.runtime.request(Mode::On,[&]{return owned.load();});
  f.runtime.wait(Mode::On,guarded);const auto afterGuard=f.enables.load();owned=false;
  f.tick(2000999);f.tick(2999999);
  need(f.enables.load()==afterGuard&&!f.active.load()&&f.runtime.state().value("reason",std::string{})=="boot_request_expired","legacy-retry-revalidates-boot-owner");
  f.legacyFailures=0;f.runtime.set(Mode::On);
  need(f.active.load()&&f.enables.load()==afterGuard+1,"legacy-retry-new-explicit-owner-can-recover");
  releaseRetryScenarios.push_back("legacy-retirement-budget-and-authority");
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
 {std::lock_guard lock(guard);foreground.window=161;foreground.customRule=-1;}cached.wake();
 need(until([&]{return cached.state().value("scene",std::string{})=="blacklist"&&!backendLive.load();}),"new-blacklist-never-retains-old-on");
 cached.stop();
}
static void desktopPowerOfferCases(){
 const auto prior=g_mousePolicyMode.exchange(2);
 g_desktopMouseBackendSelected=true;
 const auto reads=applicationForegroundReads;
 const auto suspended=mouseModeObserveForeground();
 need(suspended.desktopOnly&&!suspended.powerReady&&!suspended.desktopDeckKnown&&!decide(Mode::On,suspended).on&&
      applicationDeckOffers==0&&applicationForegroundReads==reads,"not Ready skips Deck observation and desktop identity lookup");
 applicationPowerReady=true;applicationPhysicalDeck=true;
 const auto physical=mouseModeObserveForeground();
 need(physical.physicalDeck&&!decide(Mode::On,physical).on&&applicationDeckOffers==0,"physical Deck does not queue an ownership read");
 applicationPhysicalDeck=false;
 const auto ready=mouseModeObserveForeground();
 need(ready.powerReady&&!ready.desktopDeckKnown&&applicationDeckOffers==1,"Ready can offer a fresh proof but does not grant input yet");
 g_mousePolicyMode=0;
 const auto checks=applicationPowerReads;
 need(mouseModeObserveForeground().desktopDeckKnown&&applicationDeckOffers==1&&checks==applicationPowerReads,
      "explicit Off keeps its existing provider path without waiting on the coordinator");
 g_desktopMouseBackendSelected=false;g_mousePolicyMode=2;applicationPowerReady=false;
 need(!mouseModeObserveForeground().desktopOnly&&applicationDeckOffers==1&&checks==applicationPowerReads,
      "standalone JoyXoff does not take the YMCC Deck proof path");
 g_mousePolicyMode=prior;
}

static void desktopOffObserverCases(){
 const auto prior=g_mousePolicyMode.exchange(0);
 g_desktopMouseBackendSelected=true;
 const auto reads=applicationForegroundReads,power=applicationPowerReads,offers=applicationDeckOffers;
 const auto off=mouseModeObserveForeground();
 ++g_desktopMouseBoundary;++g_desktopMouseSafety;++ymcc::gameInventory::invalidation;
 g_desktopMouseSummonUntil=1;applicationPhysicalDeck=true;
 need(mouseModeObserveForeground()==off,"closed YMCC ignores desktop focus and motion-only epochs");
 need(off.desktopOnly&&!off.steam&&!decide(Mode::Off,off).on&&reads==applicationForegroundReads&&
      power==applicationPowerReads&&offers==applicationDeckOffers,"closed YMCC needs no desktop identity or shared power proof");
 applicationForeground.steam=true;
 const auto steam=mouseModeObserveForeground();
 need(steam!=off&&steam.steam&&std::string_view(decide(Mode::Off,steam).scene)=="steam",
      "closed YMCC still observes a transition to Steam ownership");
 applicationForeground.steam=false;applicationPhysicalDeck=false;g_desktopMouseSummonUntil=0;

 Runtime runtime;
 std::atomic<unsigned> publishes{0},applies{0};
 runtime.start({&mouseModeObserveForeground,[&](bool on,const std::function<bool()>& valid){
    ++applies;return Json{{"ok",!on&&valid()},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"backend","ymcc"}};
  },{},[&](const Json&){++publishes;},[](const Json&){return true;}},Mode::Off);
 need(until([&]{return publishes.load()==1;}),"initial closed state is published once");
 for(unsigned i=0;i<4;++i){
  ++g_desktopMouseBoundary;++g_desktopMouseSafety;++ymcc::gameInventory::invalidation;
  runtime.wake();
  need(until([&]{return !runtime.state().value("pending",true);}),"closed worker settles an ordinary desktop wake");
 }
 need(publishes.load()==1&&applies.load()==1,"closed worker does not republish or repeat cleanup for unrelated desktop changes");
 runtime.stop();
 g_desktopMouseBackendSelected=false;
 need(!mouseModeObserveForeground().desktopOnly,"closed standalone JoyXoff retains its own backend identity");
 g_mousePolicyMode=prior;
}

static void asynchronousIdentityCases(bool desktopOnly){
 const auto savedForeground=applicationForeground;
 const auto savedWindow=applicationWindow;
 const auto savedMode=g_mousePolicyMode.exchange(1);
 g_desktopMouseBackendSelected=desktopOnly;
 applicationWindow=700;applicationForeground={700,20,200,true};applicationForeground.identityKnown=true;
 const auto boundary=g_desktopMouseBoundary.load();
 auto epoch=++g_desktopMouseFocusEpoch;
 const auto observe=[&]{return desktopMouseObserveIdentity(epoch,boundary,desktopOnly,Mode::Auto);};
 const auto offers=focusIdentityOffers,reads=applicationForegroundReads;
 need(observe().foregroundPending&&queuedFocusIdentity&&applicationForegroundReads==reads,
     "desktop foreground identity queues without doing process IO on the mouse policy worker");
 need(observe().foregroundPending&&focusIdentityOffers==offers+1,
     "an in-flight foreground read coalesces duplicate requests");
 applicationWindow=701;applicationForeground.window=701;epoch=++g_desktopMouseFocusEpoch;
 std::exchange(queuedFocusIdentity,{})();
 need(applicationForegroundReads==reads,"superseded foreground job drops before inspecting the wrong process");
 need(observe().foregroundPending&&focusIdentityOffers==offers+2,
     "the latest focus is offered after the superseded job retires");
 std::exchange(queuedFocusIdentity,{})();
 const auto fresh=observe();
 need(fresh.window==701&&fresh.identityKnown&&!fresh.foregroundPending&&applicationForegroundReads==reads+1,
     "only the matching asynchronous foreground receipt can settle the request");
 applicationForeground.pid=21;
 need(observe().foregroundPending&&focusIdentityOffers==offers+3,
     "a different window owner cannot reuse cached foreground identity before the hook arrives");
 std::exchange(queuedFocusIdentity,{})();
 need(observe().pid==21&&applicationForegroundReads==reads+2,
     "a reused window needs the new owner's identity receipt");
 applicationForeground.pid=GetCurrentProcessId();applicationWindow=702;epoch=++g_desktopMouseFocusEpoch;
 const auto own=observe();
 need(own.ymcc&&!own.foregroundPending&&!queuedFocusIdentity&&applicationForegroundReads==reads+2,
     "YMCC is recognized immediately without allowing speculative input");
 applicationWindow=703;applicationForeground={703,22,220,true};applicationForeground.identityKnown=true;epoch=++g_desktopMouseFocusEpoch;
 need(observe().foregroundPending&&queuedFocusIdentity,"an old provider can have a queued observation at handoff");
 g_desktopMouseBackendSelected=!desktopOnly;
 std::exchange(queuedFocusIdentity,{})();
 need(applicationForegroundReads==reads+2,"provider handoff drops old observations before process IO");
 g_desktopMouseBackendSelected=desktopOnly;
 ++g_desktopMouseFocusEpoch;epoch=g_desktopMouseFocusEpoch.load();
 need(observe().foregroundPending&&queuedFocusIdentity,"new focus can retry after provider handoff");
 g_mousePolicyMode=2;
 std::exchange(queuedFocusIdentity,{})();
 need(applicationForegroundReads==reads+2,"manual mode cannot use a queued Auto observation");
 g_desktopMouseBackendSelected=false;g_mousePolicyMode=savedMode;
 applicationForeground=savedForeground;applicationWindow=savedWindow;
}

static void joyAutoIdentityRetryCases(){
 const auto savedForeground=applicationForeground;
 const auto savedWindow=applicationWindow;
 const auto savedMode=g_mousePolicyMode.exchange(1);
 const auto savedBackend=g_desktopMouseBackendSelected.exchange(false);
 applicationWindow=704;applicationForeground={704,24,240,true};applicationForeground.identityKnown=true;
 const auto boundary=g_desktopMouseBoundary.load();
 auto epoch=++g_desktopMouseFocusEpoch;
 const auto observe=[&]{return desktopMouseObserveIdentity(epoch,boundary,false,Mode::Auto);};
 const auto runQueued=[&]{need(!!queuedFocusIdentity,"matching popup has an async identity job");std::exchange(queuedFocusIdentity,{})();};
 const auto reads=applicationForegroundReads,offers=focusIdentityOffers,wakes=mouseRuleWakes;
 const auto fail=[](Context& c){c.identityKnown=false;c.created=0;};
 focusIdentityReadback=[&](Context& c){if(applicationForegroundReads==reads+1)fail(c);};
 need(observe().foregroundPending&&applicationForegroundReads==reads,"popup identity retry makes no process reads on the policy worker");
 runQueued();
 const auto recovered=observe();
 need(recovered.identityKnown&&!recovered.foregroundPending&&recovered.window==704&&applicationForegroundReads==reads+2,
      "transient Joy Auto identity failure retries on the same popup without a new focus event");
 need(observe()==recovered&&!queuedFocusIdentity&&focusIdentityOffers==offers+1&&mouseRuleWakes==wakes+1,
      "recovered identity is cached and only the async completion signals the policy");

 epoch=++g_desktopMouseFocusEpoch;
 focusIdentityReadback=fail;
 need(observe().foregroundPending,"new focus begins a new bounded read");runQueued();
 need(observe().foregroundPending&&observe().foregroundPending&&!queuedFocusIdentity&&applicationForegroundReads==reads+4,
      "a persistent failure stays pending without polling past one retry");

 epoch=++g_desktopMouseFocusEpoch;
 focusIdentityReadback=[&](Context& c){fail(c);++g_desktopMouseFocusEpoch;};
 need(observe().foregroundPending,"supersedable failure is read asynchronously");runQueued();
 need(applicationForegroundReads==reads+5,"focus invalidation during the failed read cancels its retry");

 epoch=g_desktopMouseFocusEpoch.load();
 focusIdentityReadback=[&](Context& c){if(applicationForegroundReads==reads+6)fail(c);else ++c.window;};
 need(observe().foregroundPending,"current focus can retry after the superseded read");runQueued();
 need(observe().foregroundPending&&!queuedFocusIdentity&&applicationForegroundReads==reads+7,
      "a mismatched retry result cannot authorize the popup or reopen the retry budget");

 epoch=++g_desktopMouseFocusEpoch;
 focusIdentityReadback=[&](Context& c){if(applicationForegroundReads==reads+8)fail(c);else ++g_desktopMouseBoundary;};
 need(observe().foregroundPending,"owner boundary can retire a read in flight");runQueued();
 const auto receipt=g_desktopMouseFocusIdentity.load();
 need(applicationForegroundReads==reads+9&&receipt&&receipt->epoch!=epoch,
      "a successful identity from a retry crossing the owner boundary is not published");

 focusIdentityReadback={};applicationForeground=savedForeground;applicationWindow=savedWindow;
 g_mousePolicyMode=savedMode;g_desktopMouseBackendSelected=savedBackend;
}

static void pendingFocusRuntimeCase(){
 Context ordinary{1,10,100,true};
 ordinary.desktopOnly=ordinary.identityKnown=ordinary.classificationKnown=true;
 Runtime runtime;
 std::atomic<unsigned> phase{0},reads{0},samples{0},ons{0},offs{0},rebinds{0};
 runtime.start({[&]{
     auto observed=ordinary;const auto status=phase.load();
     observed.desktopFocusEpoch=status+1;
     if(status>0)observed.window=2;
     observed.foregroundPending=status==1;observed.game=status==3;
     ++reads;return observed;
   },[&](bool on,const std::function<bool()>& valid){
     if(on)++ons;else ++offs;
     return Json{{"ok",valid()},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"backend","ymcc"}};
   },{}, {},[&](const Json& value){return !value.value("on",false)||phase.load()==0;}, {},[&]{++samples;}, {},
   [&](const Context&,const std::function<bool()>& current){if(!current())return FocusRebind::Rejected;++rebinds;return FocusRebind::Rebound;}},Mode::Auto);
 need(until([&]{return runtime.state().value("on",false);})&&ons==1,"cold qualified desktop starts once");
 const auto seen=reads.load();phase=1;runtime.wake();
 need(until([&]{return reads>seen;})&&offs==0,"pending foreground must not apply a guessed off decision");
 const auto firstSample=samples.load();runtime.desktopSampleReady();
 need(until([&]{return samples>firstSample;})&&offs==0&&runtime.state().value("on",false),
      "sample handling continues while foreground classification waits");
 phase=2;runtime.wake();
 need(until([&]{return rebinds==1&&!runtime.state().value("pending",true);})&&ons==1&&offs==0,
      "allowed focus adopts its result without cycling the provider");
 phase=3;runtime.wake();
 need(until([&]{return !runtime.state().value("on",true);})&&offs==1,"confirmed game stops the policy");
 runtime.stop();
}

static void joyAutoPendingCases(){
 const Context ordinary=[] {Context c{1,10,100,true};c.identityKnown=true;return c;}();
 Context pending;pending.window=2;pending.pid=20;pending.foregroundPending=true;
 std::mutex mutex;Context observed=pending;
 Runtime runtime;
 std::atomic<unsigned> reads{0},starts{0},stops{0},releases{0},offAttempts{0};
 std::atomic<bool> live{false};
 auto receipt=[](const char* backend,bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"backend",backend}};};
 const auto move=[&](Context c){ {std::lock_guard lock(mutex);observed=std::move(c);}runtime.wake(); };
 const auto waitScene=[&](const char* scene){return until([&]{const auto state=runtime.state();return !state.value("pending",true)&&state.value("scene",std::string{})==scene;});};
 runtime.start({[&]{std::lock_guard lock(mutex);++reads;return observed;},[&](bool on,const std::function<bool()>& valid){
   if(!valid())return receipt("joyxoff",live.load());
   if(on){++starts;live=true;}
   else {++offAttempts;if(live.exchange(false))++stops;}
   return receipt("joyxoff",on);
 },[&]{++releases;live=false;return receipt("joyxoff",false);},{},[](const Json&){return true;}},Mode::Auto);
 need(waitScene("unknown")&&!live&&starts==0&&stops==0&&offAttempts==1,"cold pending never starts Joy and expires as unknown");
 move(ordinary);need(waitScene("desktop")&&starts==1&&live,"cold positive foreground is required to start Joy");
 auto before=reads.load();move(pending);
 need(until([&]{return reads>before;})&&live&&stops==0,"warm Joy is not stopped just because foreground is pending");
 auto next=ordinary;next.window=2;move(next);
 need(waitScene("desktop")&&starts==1&&stops==0&&live,"ordinary focus adopts new identity without restarting Joy");
 before=reads.load();move(pending);
 need(until([&]{return reads>before;})&&live,"Joy remains live until the actual game verdict");
 auto game=pending;game.game=true;move(game);
 need(waitScene("game")&&!live&&stops==1,"confirmed game preempts a pending Joy focus");
 move(ordinary);need(waitScene("desktop")&&live,"ordinary focus resumes Joy after game");
 before=reads.load();move(pending);
 need(until([&]{return reads>before;})&&live,"a new unknown interval gets one grace window");
 for(unsigned i=0;i<12;++i){++pending.window;move(pending);std::this_thread::sleep_for(std::chrono::milliseconds(25));}
 need(waitScene("unknown")&&!live&&starts==2&&stops==2,"pending window churn cannot renew Joy grace or masquerade as game");

 for(unsigned i=0;i<3;++i){
  move(ordinary);need(waitScene("desktop")&&live,"Joy active before an explicit pause boundary");
  before=reads.load();move(pending);need(until([&]{return reads>before;})&&live,"Joy waits for pending focus before a hard boundary");
  auto boundary=pending;
  if(i==0)boundary.ymcc=true;else if(i==1)boundary.powerReady=false;else boundary.steam=true;
  move(boundary);
  need(waitScene(i==0?"ymcc":i==1?"unknown":"steam")&&!live,"summon, power loss, or Steam preempts pending Joy focus");
 }
 need(releases==1,"Steam uses the release-only route");
 move(ordinary);need(waitScene("desktop")&&live,"leaving Steam restores eligible Auto without changing mode");
 before=reads.load();move(pending);need(until([&]{return reads>before;})&&live,"Joy active while explicit Off is submitted");
 need(!runtime.set(Mode::Off).value("on",true)&&!live,"explicit Off does not wait for a pending verdict");

 // A boot request is never settled as an ON while pending, nor replayed
 // after its settings owner expired during the asynchronous observation.
 std::atomic<bool> bootOwner{true};
 const auto oldStarts=starts.load();
 before=reads.load();
 const auto wanted=runtime.request(Mode::Auto,[&]{return bootOwner.load();});
 need(until([&]{return reads>before;}),"guarded Auto request reaches pending foreground before owner changes");
 {std::lock_guard lock(mutex);bootOwner=false;observed=ordinary;runtime.wake();}
 const auto stale=runtime.wait(Mode::Auto,wanted);
 need(stale.value("reason",std::string{})=="boot_request_expired"&&!live&&starts==oldStarts,"expired boot guard cannot start Joy after focus completes");
 runtime.stop();
}

static void joyStaleNoopCases(){
 Context desktop{1,10,100,true};desktop.identityKnown=true;
 auto popup=desktop;popup.window=2;
 auto pending=popup;pending.identityKnown=false;pending.foregroundPending=true;
 auto game=popup;game.desktop=false;game.game=true;
 auto steam=popup;steam.steam=true;
 std::mutex mutex;Context observed=desktop;
 Runtime runtime;
 std::atomic<unsigned> reads{0},launches{0},noops{0},stops{0},releases{0};
 std::atomic<int> race{0};std::atomic<bool> live{false};
 const auto receipt=[](bool on){return Json{{"backend","joyxoff"},{"on",on},{"ok",true},{"stateKnown",true},{"controlAllowed",true}};};
 const auto move=[&](Context next){ {std::lock_guard lock(mutex);observed=next;}runtime.wake(); };
 const auto scene=[&](const char* expected){return until([&]{const auto state=runtime.state();
     return !state.value("pending",true)&&state.value("scene",std::string{})==expected;});};
 runtime.start({[&]{std::lock_guard lock(mutex);++reads;return observed;},[&](bool on,const std::function<bool()>&){
   if(!on){if(live.exchange(false))++stops;return receipt(false);}
   auto result=receipt(true);
   if(live.exchange(true)){++noops;result["joyEnableUnchanged"]=true;}else ++launches;
   const int boundary=race.exchange(0);
   if(boundary==1)move(pending);else if(boundary==2)move(game);else if(boundary==3)move(steam);
   else if(boundary==4)(void)runtime.request(Mode::Off);
   return result;
 },[&]{++releases;live=false;return receipt(false);},{},[](const Json&){return true;}},Mode::Auto);
 need(scene("desktop")&&launches==1,"Joy is running before the forced Auto reapply");
 race=1;const auto sampled=reads.load();(void)runtime.request(Mode::Auto);
 need(until([&]{return noops==1&&reads>sampled+2;}),"stale no-op reaches a pending focus observation");
 move(popup);
 need(scene("desktop")&&live&&releases==0&&stops==0&&launches==1&&
      !runtime.state().contains("joyEnableUnchanged"),"stale no-op is reconciled without releasing or restarting Joy");
 race=2;(void)runtime.request(Mode::Auto);
 need(scene("game")&&!live&&stops==1&&releases==0,"a known game still stops the pre-existing Joy provider");
 move(desktop);need(scene("desktop")&&live,"Joy resumes before Steam control");
 race=3;(void)runtime.request(Mode::Auto);
 need(scene("steam")&&!live&&releases==1,"Steam still reaches the release-only boundary after a stale no-op");
 move(desktop);need(scene("desktop")&&live,"Joy resumes before explicit Off");
 race=4;(void)runtime.request(Mode::Auto);
 need(scene("off")&&!live,"explicit Off still supersedes a stale no-op");
 runtime.stop();
}

static void joyAutoNativeGameGateCases(){
 const auto savedForeground=applicationForeground;
 const auto savedWindow=applicationWindow;
 const auto savedTarget=g_gameValveObservation.load();
 const auto savedTick=applicationTick;
 const auto savedPower=applicationPowerReady;
 const auto savedMode=g_mousePolicyMode.exchange(1);
 const auto savedBackend=g_desktopMouseBackendSelected.exchange(false);
 applicationPowerReady=true;applicationTick=50000;applicationWindow=711;
 applicationForeground={711,60,600,false};applicationForeground.identityKnown=true;
 applicationForeground.foregroundImage="c:\\games\\target.exe";++g_desktopMouseFocusEpoch;
 NativeGameValveSnapshot target;
 target.game={61,600,L"c:\\games\\target.exe"};target.qualificationObservedAt=applicationTick-20;
 target.rulesEpoch=g_gameRulesEpoch.load();
 auto observe=[&]{g_gameValveObservation.store(std::make_shared<const NativeGameValveSnapshot>(target));return mouseModeObserveForeground();};
 auto c=observe();
 need(c.foregroundPending&&awaitForeground(Mode::Auto,c)&&queuedFocusIdentity,"a background game cannot revoke pending Joy focus");
 target.game.pid=60;target.qualificationObservedAt=1;
 need(awaitForeground(Mode::Auto,observe()),"stale game PID does not revoke pending Joy focus");
 target.qualificationObservedAt=applicationTick-20;target.discoveryState=NativeGameDiscoveryState::Pending;
 need(awaitForeground(Mode::Auto,observe()),"incomplete game selection does not revoke pending Joy focus");
 target.discoveryState=NativeGameDiscoveryState::Complete;++target.rulesEpoch;
 need(awaitForeground(Mode::Auto,observe()),"superseded game rule epoch does not revoke pending Joy focus");
 --target.rulesEpoch;c=observe();
 need(!c.game&&awaitForeground(Mode::Auto,c),"matching PID alone cannot revoke pending Joy focus");
 applicationForeground.created=601;std::exchange(queuedFocusIdentity,{})();c=observe();
 need(!c.foregroundPending&&!c.game&&decide(Mode::Auto,c).on,"settled Joy classification still checks game birth and path");
 ++g_desktopMouseFocusEpoch;applicationForeground.created=600;
 applicationForeground.foregroundImage="c:\\apps\\target.exe";
 need(awaitForeground(Mode::Auto,observe()),"matching PID and cached birth are not an asynchronous path verdict");
 std::exchange(queuedFocusIdentity,{})();c=observe();
 need(!c.foregroundPending&&!c.game&&decide(Mode::Auto,c).on,"settled Joy classification rejects a mismatched full game path");
 ++g_desktopMouseFocusEpoch;applicationForeground.foregroundImage="c:\\games\\target.exe";
 need(awaitForeground(Mode::Auto,observe()),"actual game also waits only for the existing async identity read");
 std::exchange(queuedFocusIdentity,{})();c=observe();
 need(c.game&&!awaitForeground(Mode::Auto,c)&&std::string_view(decide(Mode::Auto,c).scene)=="game"&&!decide(Mode::Auto,c).on,
      "matching full foreground identity blocks Joy as soon as the async game verdict is available");
 applicationPowerReady=false;c=observe();
 need(!c.foregroundPending&&!c.powerReady&&!queuedFocusIdentity&&std::string_view(decide(Mode::Auto,c).reason)=="power_not_ready",
      "suspended Auto queues no new foreground work");
 applicationPowerReady=true;g_desktopMouseSummonUntil=applicationTick+1;c=observe();
 need(c.ymcc&&!c.foregroundPending&&!queuedFocusIdentity,"YMCC summon immediately denies Auto outside the foreground observer");
 g_desktopMouseSummonUntil=0;applicationTick=savedTick;applicationPowerReady=savedPower;
 applicationForeground=savedForeground;applicationWindow=savedWindow;g_gameValveObservation=savedTarget;
 g_mousePolicyMode=savedMode;g_desktopMouseBackendSelected=savedBackend;
}

static void exclusiveGameDuringFocusReadbackCases(){
 const auto savedForeground=applicationForeground;
 const auto savedWindow=applicationWindow,savedTick=applicationTick;
 const auto savedTarget=g_gameValveObservation.load();
 const auto savedMode=g_mousePolicyMode.exchange(1);
 const auto savedBackend=g_desktopMouseBackendSelected.load();
 const auto savedPower=applicationPowerReady,savedExclusive=applicationExclusive;
 const auto savedExclusiveState=applicationExclusiveState;
 applicationPowerReady=true;applicationTick=1000;applicationExclusiveState=2;
 using namespace ymcc::desktopMouse;
 need(g_desktopMouseDeckProof.publish(g_desktopMouseDeckProof.readToken(),DeckState::Clear,applicationTick,{1,0,0}),
      "test has a current clear SteamDeck proof");
 const auto empty=std::make_shared<const NativeGameValveSnapshot>();
 NativeGameValveSnapshot positive;
 positive.game={61,600,L"c:\\games\\target.exe"};
 const auto game=std::make_shared<const NativeGameValveSnapshot>(positive);
 for(const bool ymccProvider:{false,true}){
  g_desktopMouseBackendSelected=ymccProvider;
  for(const bool exclusive:{false,true}){
   if(ymccProvider&&!exclusive)continue;
   applicationExclusive=exclusive;
   for(const bool knownGame:{false,true}){
    g_gameValveObservation.store(empty);
    ++g_desktopMouseFocusEpoch;
    applicationWindow=900;applicationForeground={900,60,600,true};
    applicationForeground.identityKnown=true;applicationForeground.foregroundImage="c:\\apps\\editor.exe";
    need(awaitForeground(Mode::Auto,mouseModeObserveForeground())&&queuedFocusIdentity,
         "desktop focus observation starts asynchronously");
    std::exchange(queuedFocusIdentity,{})();
    // The first call uses the cached identity; the second is the final HWND fence.
    applicationWindowReadsUntilChange=2;
    applicationWindowChange=[&]{applicationWindow=901;++g_desktopMouseFocusEpoch;if(knownGame)g_gameValveObservation.store(game);};
    const auto changed=mouseModeObserveForeground();
    need(!applicationWindowReadsUntilChange&&!changed.identityKnown&&changed.foregroundPending,
         "superseded HWND identity is discarded without a new synchronous identity read");
    const bool mustStop=exclusive&&knownGame;
    need(changed.gameRunning==mustStop&&awaitForeground(Mode::Auto,changed)!=mustStop,
         "foreground readback race must preserve a published game only for desktop-scoped ownership");
    if(mustStop)need(std::string_view(decide(Mode::Auto,changed).scene)=="game"&&!decide(Mode::Auto,changed).on,
                     "known game preempts focus grace");
   }
  }
 }
 {DeckProof::Change retire(g_desktopMouseDeckProof,true);}
 applicationForeground=savedForeground;applicationWindow=savedWindow;applicationTick=savedTick;
 g_gameValveObservation=savedTarget;g_mousePolicyMode=savedMode;g_desktopMouseBackendSelected=savedBackend;
 applicationPowerReady=savedPower;applicationExclusive=savedExclusive;applicationExclusiveState=savedExclusiveState;
}

static void exclusivePendingCases(){
 for(const bool ymccProvider:{false,true}){
  std::mutex mx;
  Context c{1,10,100,true};
  c.identityKnown=c.classificationKnown=c.exclusiveDesktop=true;
  c.desktopOnly=ymccProvider;c.exclusiveInput=1;c.exclusiveSource=17;
  const auto* backend=ymccProvider?"ymcc":"joyxoff";
  Runtime runtime;
  std::atomic<unsigned> preparations{0},starts{0},stops{0},releases{0},gameWithoutWindowReads{0};
  unsigned readsBeforeOff=0;
  std::atomic<bool> running{false};
  const auto receipt=[&](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},
    {"controlAllowed",true},{"backend",backend}};};
  runtime.start({[&]{std::lock_guard lock(mx);if(c.gameRunning&&!c.window)++gameWithoutWindowReads;return c;},[&](bool on,const auto& valid){
    if(!on)readsBeforeOff=gameWithoutWindowReads.load();
    if(!valid())return Json::object();
    if(!on){++stops;running=false;return receipt(false);}
    {std::lock_guard lock(mx);if(c.exclusiveInput==1){
      ++preparations;c.exclusiveSource=0;
      // Same-route readback racing a not-yet-published acquisition receipt.
      c.exclusiveInput=2;
      return Json{{"desktopInputPending",true},{"on",false},{"stateKnown",false}};
    }}
    ++starts;running=true;return receipt(true);
   },[&]{++releases;running=false;return receipt(false);},{},[&](const Json& state){return state.value("on",false)==running.load();}},Mode::Auto);
  need(until([&]{return runtime.state().value("on",false);})&&preparations==1&&starts==1&&releases==0,
       "same-route readiness racing preparation does not roll back an unstarted provider");
  {std::lock_guard lock(mx);c.window=2;c.pid=20;c.foregroundPending=true;}
  runtime.wake();std::this_thread::sleep_for(std::chrono::milliseconds(40));
  need(running&&starts==1&&stops==0,"exclusive provider retains input during the existing async focus grace");
  {std::lock_guard lock(mx);c.gameRunning=true;}
  runtime.wake();
  need(until([&]{return runtime.state().value("scene",std::string{})=="game";})&&!running&&stops==1,
       "confirmed game ends exclusive provider without waiting for pending focus");
  {std::lock_guard lock(mx);c.foregroundPending=c.gameRunning=false;}
  need(runtime.set(Mode::Auto).value("on",false)&&running&&starts==2,
       "refreshed exclusive provider can resume after a game");
  {std::lock_guard lock(mx);c.window=0;c.gameRunning=true;}
  runtime.wake();
  need(until([&]{return runtime.state().value("scene",std::string{})=="game";})&&!running&&stops==2&&readsBeforeOff==2,
       "a confirmed game without an HWND reaches OFF on the first policy pass");
  {std::lock_guard lock(mx);c.window=2;c.gameRunning=false;}
  need(runtime.set(Mode::Auto).value("on",false)&&running&&starts==3,
       "exclusive provider resumes after the confirmed game without an HWND");
  // Install the guarded intent while the observer is held, so the expired
  // request and the source-loss observation are reconciled in one pass.
  const auto expiredRevision=[&]{
   std::lock_guard lock(mx);c.exclusiveInput=ExclusiveInputStopping;c.foregroundPending=true;
   return runtime.request(Mode::Auto,[]{return false;});
  }();
  need(runtime.wait(Mode::Auto,expiredRevision).value("reason",std::string{})=="boot_request_expired"&&
       !running&&releases==1,"expired boot claim stops the provider before source-loss return");
  runtime.stop();
 }
}

static void applicationScopeCases(){
 applicationPowerReady=true;
 const auto readSettled=[&]{
  auto c=mouseModeObserveForeground();
  if(queuedFocusIdentity){std::exchange(queuedFocusIdentity,{})();c=mouseModeObserveForeground();}
  return c;
 };
 unsigned long long lastRulesEpoch=0;
 auto observe=[&](const std::string& image,std::uint32_t pid=10,std::uint64_t created=100){
  if(g_gameRulesEpoch.load()!=lastRulesEpoch){
   std::unique_lock lock(g_gameRulesMx,std::try_to_lock);
   if(lock.owns_lock()){
    lastRulesEpoch=g_gameRulesEpoch.load();
    g_gameRulesSnapshot=applicationRulesFail?nullptr:std::make_shared<const NativeGameRulesSnapshot>(
       NativeGameRulesSnapshot{true,applicationWhitelist,applicationConfigured});
   }
  }
  g_gameValveObservation.store(std::make_shared<const NativeGameValveSnapshot>(g_gameValveTarget));
  if(applicationForeground.foregroundImage!=image||applicationForeground.pid!=pid||applicationForeground.created!=created||applicationWindow!=900)
   ++g_desktopMouseFocusEpoch;
  applicationForeground=Context{900,pid,created,false,false,false};applicationForeground.identityKnown=true;
  applicationForeground.foregroundImage=image;applicationWindow=900;return readSettled();
 };
 g_gameValveTarget={};g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();
 auto browser=observe("c:\\apps\\chrome.exe");need(decide(Mode::Auto,browser).on,"ordinary-browser-with-no-game-enables");
 const auto skippedReads=applicationRuleReads,skippedIdentityReads=applicationForegroundReads;
 g_mousePolicyMode=0;observe("c:\\apps\\ordinary.exe");
 need(applicationRuleReads==skippedReads&&applicationForegroundReads==skippedIdentityReads,"manual-off-does-not-query-foreground-or-load-categories");
 g_mousePolicyMode=2;const auto manualBrowser=observe("c:\\apps\\ordinary.exe");
 need(applicationForegroundReads==skippedIdentityReads+1&&decide(Mode::On,manualBrowser).on,"manual-on-observes-foreground-and-shares-cached-rules");
 need(applicationRuleReads>skippedReads,"manual-on-keeps-its-established-rules-reader");
 g_mousePolicyMode=1;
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
 auto platform=observe("c:\\Steam\\steam.exe");need(!decide(Mode::On,platform).on,"library-exclusion-shared-by-auto-and-on");
 need(!decide(Mode::On,observe("c:\\Steam\\steam.exe")).on,"manual-on-inherits-platform-blacklist");
 need(!decide(Mode::On,observe("c:\\emu\\rpcs3.exe")).on,"manual-on-inherits-emulator-blacklist");

 need(decide(Mode::Auto,observe("c:\\apps\\steam-game.exe")).on,"platform-rules-do-not-block-similar-game-or-app-names");
 g_gameValveTarget.game={20,200,L"c:\\games\\title.exe"};
 need(decide(Mode::Auto,observe("c:\\apps\\chrome.exe")).on,"background-game-does-not-disable-normal-app");
 auto game=observe("c:\\games\\title.exe",20,200);need(game.game&&!decide(Mode::Auto,game).on,"same-top-game-instance-foreground-disables");
 need(!observe("c:\\apps\\replacement.exe",20,201).game,"reused-pid-does-not-match-old-game-birth");
 need(!observe("c:\\apps\\replacement.exe",20,200).game,"same-pid-and-birth-with-wrong-path-is-not-game-proof");
 applicationWhitelist={L"renamed-emu",L"custom-game*"};applicationConfigured={L"configured-game"};++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();
 for(const auto* exe:{"renamed-emu.exe","custom-game-two.exe","configured-game.exe"})need(!decide(Mode::Auto,observe(std::string("c:\\apps\\")+exe)).on,"shared-white-and-configured-games-block-auto-mouse");
 applicationWhitelist.clear();applicationConfigured.clear();++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();need(decide(Mode::Auto,observe("c:\\apps\\renamed-emu.exe")).on,"removed-whitelist-rule-is-not-a-permanent-mouse-exclusion");
 auto emulator=observe("c:\\emu\\rpcs3.exe");auto steam=observe("c:\\Steam\\steam.exe");auto ordinary=observe("c:\\apps\\chrome.exe");
 for(const auto state:{NativeGameDiscoveryState::Pending,NativeGameDiscoveryState::Unavailable}){
  g_gameValveTarget.discoveryState=state;
  const auto pendingBrowser=observe("c:\\apps\\chrome.exe");
  need(!pendingBrowser.classificationKnown&&decide(Mode::Auto,pendingBrowser).on,"ordinary-browser-pending-detection-enables");
  need(decide(Mode::Auto,observe("c:\\apps\\unknown.exe")).on,"unlisted-readable-app-defaults-to-allow");
  need(!decide(Mode::Auto,observe("c:\\games\\title.exe",20,200)).on,"positive-game-identity-remains-blocked-during-refresh");
  need(decide(Mode::Auto,observe("c:\\games\\title.exe",20,201)).on,"pending-game-snapshot-cannot-block-reused-pid");
  need(!decide(Mode::Auto,observe("c:\\Steam\\steam.exe")).on,"platform-block-does-not-wait-for-game-discovery");
  need(!decide(Mode::Auto,observe("c:\\emu\\rpcs3.exe")).on,"emulator-block-does-not-wait-for-game-discovery");
 }
 // Missing shared observations also leave unlisted apps usable.
 observe("c:\\apps\\chrome.exe");g_gameValveObservation.store(nullptr);
 need(decide(Mode::Auto,mouseModeObserveForeground()).on,"missing-shared-game-snapshot-does-not-block-browser");
 // Dedicated mouse overrides retain priority, even while game detection is pending.
 const auto savedOverrides=g_mouseAutoRules.load();auto overrides=std::make_shared<MouseAutoRulesState>();
 overrides->overrides.blacklist={L"chrome.exe"};overrides->overrides.whitelist={L"title.exe",L"rpcs3.exe",L"steam.exe"};g_mouseAutoRules.store(overrides);
 need(!decide(Mode::Auto,observe("c:\\apps\\chrome.exe")).on,"dedicated-browser-blacklist-blocks-pending-foreground");
 for(const auto& c:{observe("c:\\games\\title.exe",20,200),observe("c:\\emu\\rpcs3.exe"),observe("c:\\Steam\\steam.exe")})need(decide(Mode::Auto,c).on,"dedicated-whitelist-still-overrides-system-exclusion");
 g_mouseAutoRules.store(savedOverrides);
 g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Complete;
 // A busy new rule epoch must preserve both default allow and prior positive exclusions.
 applicationWhitelist={L"retained-game"};++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();observe("c:\\apps\\chrome.exe");
 {
  std::promise<void> locked,release;auto ready=locked.get_future();auto done=release.get_future();++g_gameRulesEpoch;
  std::thread owner([&]{std::lock_guard lock(g_gameRulesMx);locked.set_value();done.wait_for(std::chrono::milliseconds(500));});ready.wait();
  const auto browserWhileBusy=observe("c:\\apps\\chrome.exe");const auto ruleWhileBusy=observe("c:\\games\\retained-game.exe");const auto gameWhileBusy=observe("c:\\games\\title.exe",20,200);
  release.set_value();owner.join();
  need(decide(Mode::Auto,browserWhileBusy).on,"new-rules-epoch-contention-does-not-block-browser");
  need(!decide(Mode::Auto,ruleWhileBusy).on,"busy-shared-rules-retain-last-positive-exclusion");
  need(!decide(Mode::Auto,gameWhileBusy).on,"busy-shared-rules-retain-exact-game-identity");
 }
 applicationWhitelist.clear();g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();observe("c:\\apps\\chrome.exe");
 ++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();applicationRulesFail=true;const auto beforeFaultReads=applicationRuleReads;
 need(decide(Mode::Auto,observe("c:\\apps\\unknown.exe")).on,"unavailable-game-rules-do-not-block-unlisted-app");
 need(!decide(Mode::Auto,observe("c:\\Steam\\steam.exe")).on,"platform-remains-blocked-during-rule-fault");
 need(!decide(Mode::Auto,observe("c:\\games\\title.exe",20,200)).on,"exact-game-remains-blocked-during-rule-fault");
 for(unsigned i=0;i<30;++i)observe("c:\\apps\\unknown.exe");
 need(applicationRuleReads==beforeFaultReads,"auto-focus-does-not-read-disk-on-shared-rule-fault");applicationRulesFail=false;
 observe("c:\\apps\\unknown.exe");need(applicationRuleReads==beforeFaultReads,"rule-source-recovery-alone-does-not-trigger-mouse-polling");
 g_gameRulesSnapshot=std::make_shared<const NativeGameRulesSnapshot>(NativeGameRulesSnapshot{false,{L"initial-game"},{}});
 need(decide(Mode::Auto,observe("c:\\games\\initial-game.exe")).on,"unknown shared rules do not contribute exclusions");
 g_gameRulesSnapshot=std::make_shared<const NativeGameRulesSnapshot>(NativeGameRulesSnapshot{true,{L"initial-game"},{}});
 need(!decide(Mode::Auto,observe("c:\\games\\initial-game.exe")).on,"known rules published in the same epoch replace an unknown snapshot");
 ++g_gameRulesEpoch;applicationRulesFail=true;
 need(decide(Mode::Auto,observe("c:\\games\\initial-game.exe")).on,"null snapshot is not game proof");
 g_gameRulesSnapshot=std::make_shared<const NativeGameRulesSnapshot>(NativeGameRulesSnapshot{true,{L"initial-game"},{}});
 need(!decide(Mode::Auto,observe("c:\\games\\initial-game.exe")).on,"same epoch can also replace a null rules snapshot");
 applicationRulesFail=false;
 applicationWhitelist={L"recovered-game"};++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();
 need(!decide(Mode::Auto,observe("c:\\games\\recovered-game.exe")).on,"new-shared-rule-epoch-recovers-failed-mouse-cache");
 applicationWhitelist.clear();++g_gameRulesEpoch;g_gameValveTarget.rulesEpoch=g_gameRulesEpoch.load();observe("c:\\apps\\unknown.exe");
 auto unreadable=observe("c:\\apps\\chrome.exe");unreadable.identityKnown=false;
 need(!decide(Mode::Auto,unreadable).on,"unreadable-foreground-identity-is-still-unavailable");
 unreadable.identityKnown=true;unreadable.foregroundImage.clear();need(!decide(Mode::Auto,unreadable).on,"missing-executable-cannot-bypass-mouse-lists");
 applicationWindow=901;need(!decide(Mode::Auto,readSettled()).on,"foreground-replacement-during-classification-discards-enable");
 if(queuedFocusIdentity){++g_desktopMouseFocusEpoch;std::exchange(queuedFocusIdentity,{})();}
 applicationPowerReady=false;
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
 static Json mouseModeSaveBootIntent(const Json&,const Json&){throw std::runtime_error("boot storage is outside ordinary policy-order regression");}
 static std::atomic<int> g_mousePolicyMode{2};static std::mutex g_gamepadSettingsMx,gateMx;static std::condition_variable gateCv;
 static Runtime g_mousePolicy;static bool savePaused=false,saveEntered=false,releaseSave=false;static std::string persisted="on";
 static bool mouseModeSteamDeckBlocked(){return false;}static json mouseModeSteamDeckState(bool){return {{"ok",false}};}
 static void summonSave(){persisted=g_mousePolicyMode.load()==1?"auto":g_mousePolicyMode.load()==2?"on":"off";if(savePaused&&persisted=="off"){std::unique_lock lock(gateMx);saveEntered=true;gateCv.notify_all();gateCv.wait_for(lock,std::chrono::seconds(2),[]{return releaseSave;});}}
#include "mouse_policy_set_consumer.inc"
 static void run(){
  auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"provider","ymcc"}};};
  g_mousePolicy.start({[]{return Context{1,1,1,true,false,false};},[&](bool on,const auto&){return receipt(on);},[&]{return receipt(false);},{},{}},Mode::On);g_mousePolicy.set(Mode::On);
  savePaused=true;auto first=std::async(std::launch::async,[]{return mousePolicySet("off");});
  {std::unique_lock lock(gateMx);need(gateCv.wait_for(lock,std::chrono::seconds(2),[]{return saveEntered;}),"mode-save-gate-reached");}
  std::promise<void> started;auto ready=started.get_future();auto second=std::async(std::launch::async,[&]{started.set_value();return mousePolicySet("on");});ready.wait();
  std::this_thread::sleep_for(std::chrono::milliseconds(20));const bool admissionOrdered=g_mousePolicyMode.load()==0;
  {std::lock_guard lock(gateMx);releaseSave=true;}gateCv.notify_all();first.get();second.get();savePaused=false;
  need(admissionOrdered,"concurrent-mode-cannot-change-persisted-selection-outside-admission-lock");
  need(persisted=="on"&&g_mousePolicyMode.load()==2&&g_mousePolicy.current()==Mode::On,"concurrent-save-and-runtime-have-same-final-authority");
  std::atomic<bool> blockOff{true};std::promise<void> entered,release;auto providerReady=entered.get_future(),providerRelease=release.get_future();
  g_mousePolicy.stop();Runtime blocked;
  blocked.start({[]{return Context{1,1,1,true,false,false};},[&](bool on,const auto&){if(!on&&blockOff.exchange(false)){entered.set_value();providerRelease.wait_for(std::chrono::seconds(2));}return receipt(on);},[&]{return receipt(false);},{},{}},Mode::On);
  const auto offTicket=blocked.request(Mode::Off);need(providerReady.wait_for(std::chrono::seconds(2))==std::future_status::ready,"slow-provider-has-off-request");
  const auto onTicket=blocked.request(Mode::On);need(onTicket>offTicket&&blocked.current()==Mode::On,"new-mode-admitted-without-waiting-for-provider");release.set_value();
  const auto newer=blocked.wait(Mode::On,onTicket),older=blocked.wait(Mode::Off,offTicket);
  need(newer.value("on",false)&&older.value("mode",std::string{})=="on"&&older.value("superseded",false),"superseded-provider-wait-returns-current-mode");blocked.stop();
  // Start a fresh policy because Runtime owns its lifetime state.
  Runtime cycling;cycling.start({[]{return Context{1,1,1,true,false,false};},[&](bool on,const auto&){return receipt(on);},[&]{return receipt(false);},{},{}},Mode::Off);
  const auto cycleTicket=cycling.request(Mode::Auto);cycling.refresh();need(cycling.current()==Mode::Auto,"backend-refresh-never-replays-captured-old-mode");cycling.wait(Mode::Auto,cycleTicket);cycling.stop();
 }
}

static void desktopFocusCases(){
 std::mutex mx;
 Context foreground{1,10,100,true,false,false};
 foreground.desktopOnly=foreground.identityKnown=foreground.classificationKnown=true;
 std::atomic<unsigned> applies{0},releases{0},rebinds{0};
 std::atomic<bool> routing{false};
 Runtime runtime;
 const auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"backend","ymcc"}};};
 const auto observe=[&]{std::lock_guard lock(mx);return foreground;};
 runtime.start({observe,[&](bool on,const std::function<bool()>& valid){if(!valid())return Json::object();++applies;routing=on;return receipt(on);},
     [&]{++releases;routing=false;return receipt(false);},{},
     [&](const Json& state){return state.value("on",false)==routing.load();},{},{},{},
     [&](const Context& context,const std::function<bool()>& current){
      if(!current()||context.window!=2)return FocusRebind::Rejected;
      ++rebinds;routing=true;return FocusRebind::Rebound;
     }},Mode::Off);
 need(runtime.set(Mode::Auto).value("on",false),"cold desktop still enables through the provider");
 const auto before=applies.load();
 const auto transition=[&](unsigned window,bool game=false,bool steam=false,bool power=true,bool overlay=false){
  {std::lock_guard lock(mx);routing=false;foreground.window=window;foreground.pid=window+10;
   foreground.gameRunning=game;foreground.steam=steam;foreground.powerReady=power;foreground.ymcc=overlay;}
  runtime.wake();
  need(until([&]{auto state=runtime.state();return state.value("foregroundWindow",std::string{})==std::to_string(window)&&!state.value("pending",true);}),
    "new foreground receipt arrives");
 };
 transition(2);
 const auto resumed=runtime.state();
 need(rebinds.load()==1&&applies.load()==before&&resumed.value("on",false)&&!resumed.value("backendReadbackFresh",true),
    "approved desktop rebind bypasses provider restart");
 need(runtime.set(Mode::On).value("on",false)&&applies.load()==before+1&&rebinds.load()==1,
    "an explicit mode change still uses the provider");
 transition(3,true);
 need(!routing.load()&&rebinds.load()==1&&!runtime.state().value("on",true),"a running game never invokes desktop rebind");
 transition(4,false,true);
 need(!routing.load()&&rebinds.load()==1&&releases.load()==1,"Steam ownership never invokes desktop rebind");
 transition(5,false,false,false);
 need(!routing.load()&&rebinds.load()==1&&!runtime.state().value("on",true),"sleep denial never invokes desktop rebind");
 transition(6,false,false,true,true);
 need(!routing.load()&&rebinds.load()==1&&!runtime.state().value("on",true),"YMCC presentation never invokes desktop rebind");
}

static void desktopFocusGapCases(){
 std::mutex mx;
 Context foreground{1,10,100,true,false,false};
 foreground.desktopOnly=foreground.identityKnown=foreground.classificationKnown=true;
 const auto desktop=foreground;
 Context gap;gap.desktopOnly=true;
 std::atomic<unsigned> applies{0},offCalls{0},rebinds{0},gapChecks{0};
 std::atomic<bool> routing{false},retired{false};
 Runtime runtime;
 const auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"stateKnown",true},{"controlAllowed",true},{"backend","ymcc"}};};
 const auto move=[&](const Context& next,bool hasContinuation){
  {std::lock_guard lock(mx);foreground=next;routing=false;retired=hasContinuation;}
  runtime.wake();
 };
 runtime.start({[&]{std::lock_guard lock(mx);return foreground;},[&](bool on,const auto& current){
   if(!current())return Json::object();
   ++applies;if(!on)++offCalls;
   retired=false;routing=on;return receipt(on);
 },[&]{retired=false;routing=false;return receipt(false);},{},
 [&](const Json& state){return state.value("on",false)==routing.load();},{},{},{},
 [&](const Context&,const auto& current){
   if(!current()||!retired.exchange(false))return FocusRebind::Rejected;
   ++rebinds;routing=true;return FocusRebind::Rebound;
 },[&](const Context&){++gapChecks;return retired.load()&&!routing.load();}},Mode::Off);
 need(runtime.set(Mode::Auto).value("on",false),"desktop before an activation gap");
 move(gap,true);
 need(until([&]{return gapChecks.load()||offCalls.load();})&&gapChecks.load()&&!offCalls.load()&&!routing.load(),
      "temporary null desktop foreground retires output without discarding the continuation");
 auto next=desktop;++next.window;
 const auto settledOnNext=[&]{
  const auto state=runtime.state();
  return routing.load()&&!state.value("pending",true)&&state.value("on",false)&&
      state.value("foregroundWindow",std::string{})==std::to_string(next.window);
 };
 move(next,true);
 need(until(settledOnNext)&&rebinds.load()==1&&applies.load()==1,
      "fresh desktop after the gap resumes without provider restart");

 for(const auto& interruption:std::array<Context,3>{[&]{auto c=gap;c.ymcc=true;return c;}(),
       [&]{auto c=next;c.gameRunning=true;return c;}(),[&]{auto c=gap;c.powerReady=false;return c;}()}){
  const auto oldChecks=gapChecks.load(),oldOff=offCalls.load();
  move(gap,true);need(until([&]{return gapChecks.load()>oldChecks;}),"activation gap enters bounded deferral");
  move(interruption,true);
  need(until([&]{return offCalls.load()>oldOff;})&&!routing.load()&&rebinds.load()==1,
       "overlay, game and sleep decisions preempt a deferred desktop handoff");
  need(runtime.set(Mode::Auto).value("on",true)==false,"explicit request cannot enable an interrupted handoff");
  move(next,false);need(until(settledOnNext),"qualified desktop after preemption starts afresh");
 }
 const auto oldChecks=gapChecks.load(),oldOff=offCalls.load();
 move(gap,true);need(until([&]{return gapChecks.load()>oldChecks;}),"long gap starts deferral at a retired feed");
 need(until([&]{return offCalls.load()>oldOff;})&&!routing.load()&&!retired.load(),"persistent null foreground settles OFF");
}

static void desktopFocusBusyCases(){
 std::mutex mx;Context foreground{1,10,100,true,false,false};
 foreground.desktopOnly=foreground.identityKnown=foreground.classificationKnown=true;
 std::atomic<unsigned> starts{0},stops{0},stopAttempts{0},blocked{0},rebinds{0},signals{0},gaps{0};
 std::atomic<bool> routing{false},continuation{false};
 static Runtime* watched=nullptr;
 static std::atomic<unsigned>* notifyCount=nullptr;
 ProviderOperationLock operation([]{++*notifyCount;watched->desktopProviderAvailable();});
 Runtime runtime;
 watched=&runtime;notifyCount=&signals;
 const auto receipt=[](bool on){return Json{{"ok",true},{"on",on},{"ymccOn",on},{"stateKnown",true},
     {"controlAllowed",true},{"backend","ymcc"},{"provider","ymcc"}};};
 const auto move=[&](unsigned window,bool game=false){
  {std::lock_guard lock(mx);foreground.window=window;foreground.gameRunning=game;routing=false;}
  continuation=true;runtime.wake();
 };
 runtime.start({[&]{std::lock_guard lock(mx);return foreground;},[&](bool on,const auto& valid){
  if(on)++starts;else ++stopAttempts;
  std::lock_guard lease(operation);
  if(!valid())return Json::object();
  if(!on)++stops;
  routing=on;continuation=false;return receipt(on);
 },[&]{++stops;routing=false;continuation=false;return receipt(false);},{},
 [&](const Json& state){return state.value("on",false)==routing.load();},{},{},{},
 [&](const Context&,const auto& current){
  if(!continuation.load()||!current())return FocusRebind::Rejected;
  std::unique_lock lease(operation,std::try_to_lock);
  if(!lease.owns_lock()){++blocked;return FocusRebind::Busy;}
  if(!current())return FocusRebind::Rejected;
  ++rebinds;routing=true;continuation=false;return FocusRebind::Rebound;
 },[&](const Context&){++gaps;return continuation.load()&&!routing.load();}},Mode::Off);
 need(runtime.set(Mode::On).value("on",false),"busy handoff starts from a confirmed provider");
 {
  std::unique_lock held(operation);move(2);
  need(until([&]{return blocked.load()==1||starts.load()>1;}),"focus reaches the contended operation lock");
  std::this_thread::sleep_for(std::chrono::milliseconds(280));
  need(blocked.load()==1&&starts.load()==1&&!routing.load(),"busy warm handoff does not enter the cold provider path");
  const auto off=runtime.acceptBackendReadback(receipt(false));
  need(!off.value("on",true),"concurrent readback does not report routing on a retired window");
 }
 need(until([&]{const auto state=runtime.state();return !state.value("pending",true)&&state.value("on",false)&&
      state.value("ymccOn",false)&&!state.contains("backendObservedAt")&&state.value("foregroundWindow",std::string{})=="2";})&&
      signals.load()==1&&rebinds.load()==1&&starts.load()==1,
      "provider unlock rebinds despite a transient OFF readback, without a cold start");
 {
  std::unique_lock held(operation);move(3);
  need(until([&]{return blocked.load()==2;}),"second warm handoff defers");
  move(0);
  need(until([&]{return gaps.load()||stopAttempts.load();})&&gaps.load()&&!stopAttempts.load()&&!routing.load(),
      "busy rebind preserves the temporary null foreground grace");
 }
 move(4);
 need(until([&]{return rebinds.load()==2;})&&starts.load()==1&&!stops.load(),
      "the next verified desktop resumes after the busy activation gap");
 {
  std::unique_lock held(operation);move(5);
  need(until([&]{return blocked.load()==3;}),"third warm handoff defers");
  move(6,true);
  need(until([&]{return stopAttempts.load()==1;})&&!routing.load()&&!stops.load()&&rebinds.load()==2,
      "game denial retires routing even while cleanup is waiting for the lock");
 }
 need(until([&]{return stops.load()==1;})&&!routing.load()&&rebinds.load()==2&&starts.load()==1,
      "unlock settles game cleanup without replaying the superseded warm handoff");
 runtime.stop();
}

int main(int argc,char** argv){try{
 if(argc!=1){
  if(argc!=3||std::string(argv[1])!="--selected")throw std::runtime_error("unknown-mouse-policy-selection");
  const std::string selection=argv[2],prefix="release-retry:";
  if(selection=="desktop-off-observer"){
   desktopOffObserverCases();
   std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection}}.dump();return 0;
  }
  if(selection=="desktop-async-focus"){
   asynchronousIdentityCases(true);asynchronousIdentityCases(false);joyAutoIdentityRetryCases();pendingFocusRuntimeCase();joyAutoPendingCases();joyStaleNoopCases();joyAutoNativeGameGateCases();exclusiveGameDuringFocusReadbackCases();exclusivePendingCases();
   std::cout<<Json{{"status","PASS"},{"cases",cases},{"selection",selection}}.dump();return 0;
  }
  if(selection=="desktop-focus"){
   desktopFocusCases();
   desktopFocusGapCases();
   desktopFocusBusyCases();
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
 need(decide(Mode::Auto,desktop).on,"confirmed-desktop-enable");need(!decide(Mode::Auto,windowed).on,"windowed-game-off");need(!decide(Mode::Auto,full).on,"fullscreen-game-off");need(!decide(Mode::Auto,ymcc).on,"ymcc-pauses-auto");need(!decide(Mode::Auto,unknown).on,"null-foreground-never-desktop");need(decide(Mode::On,full).on,"manual-on-ignores-game");need(!decide(Mode::Off,desktop).on,"manual-off-ignores-desktop");auto sd=desktop;sd.steam=true;need(!decide(Mode::On,sd).on,"sd-admission-before-manual-on");
 desktopPowerOfferCases();desktopOffObserverCases();applicationScopeCases();asynchronousIdentityCases(true);asynchronousIdentityCases(false);joyAutoIdentityRetryCases();pendingFocusRuntimeCase();joyAutoPendingCases();joyStaleNoopCases();joyAutoNativeGameGateCases();exclusivePendingCases();
 auto custom=desktop;custom.customRule=-1;
 need(!decide(Mode::Auto,custom).on,"custom-blacklist-overrides-desktop");
 need(!decide(Mode::On,custom).on,"manual-on-inherits-custom-blacklist");
 custom=full;custom.customRule=1;
 need(decide(Mode::Auto,custom).on,"custom-whitelist-overrides-focused-game");
 custom.emulator=true;custom.gameLibrary=true;
 need(decide(Mode::Auto,custom).on,"custom-whitelist-overrides-system-categories");
 need(!decide(Mode::Off,custom).on,"manual-off-precedes-custom-whitelist");
 custom.ymcc=true;need(!decide(Mode::Auto,custom).on,"ymcc-precedes-custom-whitelist");need(!decide(Mode::On,custom).on,"manual-on-ymcc-precedes-custom-whitelist");
 custom.ymcc=false;custom.steam=true;need(!decide(Mode::On,custom).on,"sd-precedes-custom-whitelist");
 custom.steam=false;custom.window=0;need(!decide(Mode::Auto,custom).on,"null-foreground-precedes-custom-whitelist");
 custom=desktop;custom.customRulesKnown=false;need(!decide(Mode::Auto,custom).on,"invalid-custom-rules-fail-closed");need(!decide(Mode::On,custom).on,"manual-on-invalid-mouse-rules-fail-closed");
 AutoOverrides overrides;overrides.blacklist={L"explorer.exe"};overrides.whitelist={L"steam.exe"};
 custom=desktop;custom.identityKnown=true;
 need(applyAutoOverrides(custom,L"c:\\windows\\explorer.exe",overrides).customRule==-1,"custom-list-exact-basename");
 need(applyAutoOverrides(custom,L"c:\\apps\\steam.exe",overrides).customRule==1,"custom-whitelist-exact-basename");
 need(applyAutoOverrides(custom,L"c:\\apps\\steam.exe.other.exe",overrides).customRule==0,"custom-list-no-substring-match");
 const auto initialRules=g_mouseAutoRules.load();
 auto saved=mouseAutoRulesSet({{"blacklist",{"CHROME.EXE","chrome.exe"}}});
 need(saved.value("ok",false)&&saved["blacklist"].size()==1,"custom-list-save-normalizes-deduplicates");
 need(persistedMouseRules["mouseAutoRules"]==g_mouseAutoRules.load()->data,"custom-list-persistence-matches-published-snapshot");
 need(mouseAutoRulesSet({{"whitelist",{"chrome.exe"}}}).value("ok",false)&&g_mouseAutoRules.load()->overrides.blacklist.empty(),"custom-list-move-removes-opposite-entry");
 auto beforeRules=g_mouseAutoRules.load();auto beforeWakes=mouseRuleWakes;
 mouseRuleWriteFails=true;need(!mouseAutoRulesSet({{"blacklist",{"steam.exe"}}}).value("ok",true),"custom-list-write-failure-rejected");
 need(g_mouseAutoRules.load()==beforeRules&&mouseRuleWakes==beforeWakes,"custom-list-write-failure-keeps-current-runtime");mouseRuleWriteFails=false;
 for(const auto* bad:{"*.exe","C:\\Apps\\a.exe","a",".exe","foo.exe ","foo?.exe"})need(!mouseAutoRulesSet({{"blacklist",{bad}}}).value("ok",true),"custom-list-invalid-exe-rejected");
 need(!mouseAutoRulesSet({{"blacklist",json::array()},{"whitelist",json::array()}}).value("ok",true),"custom-list-ambiguous-patch-rejected");
 need(!mouseAutoRulesParse(json{{"blacklist",{"same.exe"}},{"whitelist",{"same.exe"}}},3)->overrides.valid,"custom-list-persisted-overlap-not-silently-accepted");
 need(!mouseAutoRulesParse(json::array(),3)->overrides.valid,"custom-list-invalid-persisted-shape-rejected");
 auto tooMany=json::array();for(int i=0;i<65;++i)tooMany.push_back(std::to_string(i)+".exe");
 need(!mouseAutoRulesSet({{"blacklist",tooMany}}).value("ok",true),"custom-list-size-bound-enforced");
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
 need(runtime.set(Mode::On).value("on",false),"manual-on-in-game");move(ymcc);need(until([&]{return runtime.state().value("scene",std::string{})=="ymcc"&&!on();}),"manual-on-pauses-in-ymcc");
 need(runtime.current()==Mode::On,"ymcc-pause-keeps-on-selected");move(full);need(until(on),"manual-on-restores-in-game-after-ymcc-minimize");
 auto blockedApp=full;blockedApp.customRule=-1;move(blockedApp);need(until([&]{return !on();}),"manual-on-stops-in-custom-blacklist");
 move(full);need(until(on),"manual-on-game-restores-after-blacklist");
 auto blockedEmulator=full;blockedEmulator.emulator=true;move(blockedEmulator);need(until([&]{return !on();}),"manual-on-stops-in-emulator");
 move(full);need(until(on),"manual-on-restores-after-emulator");
 auto blockedLibrary=full;blockedLibrary.gameLibrary=true;move(blockedLibrary);need(until([&]{return !on();}),"manual-on-stops-in-platform");
 move(full);need(until(on),"manual-on-restores-after-platform");
 need(!runtime.set(Mode::Off).value("on",true),"manual-off-confirmed");move(desktop);std::this_thread::sleep_for(std::chrono::milliseconds(220));need(!on(),"off-kept-on-desktop");
 // Reproduce the late-enable race inside actual policy consumer IO.
 {std::lock_guard lock(io);moveOnEnable=true;observed=desktop;}
 runtime.set(Mode::Auto);need(until([&]{return runtime.state().value("scene",std::string{})=="game"&&!on();}),"late-desktop-enable-withdrawn-in-game");
 {std::lock_guard lock(io);observed=desktop;manualMove=true;}
 runtime.set(Mode::On);need(until(on),"manual-on-survives-game-foreground-race");
 runtime.set(Mode::Off);{std::lock_guard lock(io);observed=desktop;manualYmccMove=true;}
 runtime.set(Mode::On);need(until([&]{return !on()&&runtime.state().value("scene",std::string{})=="ymcc";}),"manual-late-enable-withdrawn-on-ymcc-focus");
 move(desktop);runtime.set(Mode::Auto);need(until(on),"desktop-before-null-transition");
 move(unknown);std::this_thread::sleep_for(std::chrono::milliseconds(40));need(on(),"short-null-foreground-keeps-admitted-mouse-state");
 move(desktop);need(until(on),"desktop-return-within-grace-keeps-mouse");
 move(unknown);std::this_thread::sleep_for(std::chrono::milliseconds(40));move(windowed);need(until([&]{return !on();}),"real-game-interrupts-null-grace");
 move(desktop);need(until(on),"desktop-restores-after-game");
 move(unknown);std::this_thread::sleep_for(std::chrono::milliseconds(40));const auto duringGrace=runtime.set(Mode::Off);need(!duringGrace.value("on",true),"manual-off-interrupts-null-grace");
 move(desktop);runtime.set(Mode::Auto);need(until(on),"desktop-before-sustained-null");
 move(unknown);for(int i=0;i<12;i++){runtime.wake();std::this_thread::sleep_for(std::chrono::milliseconds(30));}
 need(until([&]{return !on()&&runtime.state().value("scene",std::string{})=="unknown";}),"null-event-storm-cannot-renew-grace-indefinitely");
 move(desktop);runtime.set(Mode::On);need(until(on),"manual-on-before-sd-admission");
 move(sd);need(until([&]{return runtime.state().value("provider",std::string{})=="steam"&&!on();}),"sd-transition-releases-owned-mouse");need(!runtime.state().value("stateKnown",true),"sd-does-not-claim-steam-output-known");
 move(desktop);need(until(on),"leaving-sd-restores-selected-manual-mode");
 runtime.set(Mode::Off);move(desktop);runtime.set(Mode::Auto);move(unknown);need(until([&]{return !on()&&runtime.state().value("scene",std::string{})=="unknown";}),"unknown-foreground-disables");
 // A same-HWND/PID identity change invalidates an old instance.
 auto recycled=desktop;recycled.created=999;move(desktop);move(recycled);need(until(on),"fresh-desktop-instance-qualifies-after-debounce");
 // Off failure must remain visible and must never appear as a confirmed stop.
 {std::lock_guard lock(io);failStop=true;}
 const auto failed=runtime.set(Mode::Off);need(!failed.value("ok",true)&&failed.value("on",false),"failed-close-remains-on-with-error");
 {std::lock_guard lock(io);failStop=false;}
 runtime.set(Mode::Off);need(!on(),"explicit-retry-settles-provider");
 move(desktop);runtime.set(Mode::Off);
 auto older=std::async(std::launch::async,[&]{return runtime.set(Mode::Auto);});
 std::this_thread::sleep_for(std::chrono::milliseconds(25));
 const auto newer=runtime.set(Mode::Off);const auto late=older.get();
 need(newer.value("mode",std::string{})=="off"&&!on(),"newer-explicit-off-wins-over-auto");
 need(late.value("mode",std::string{})=="off"&&late.value("superseded",false),"old-response-cannot-relabel-newer-mode");need(runtime.records().size()>8,"native-transition-history-recorded");runtime.stop();need(!events.empty(),"native-consumer-publishes-receipts");
 semiStaticOffCases();requestRegression::run();desktopFocusCases();desktopFocusBusyCases();
 releaseRetryCases();
 std::cout<<Json{{"status","PASS"},{"cases",cases},{"scenarios",releaseRetryScenarios},{"consumer","production mouse_mode_policy::Runtime"},{"hardware","NOT_TOUCHED"}}.dump();return 0;
}catch(const std::exception& e){std::cout<<Json{{"status","FAIL"},{"error",e.what()},{"cases",cases}}.dump();return 1;}}
