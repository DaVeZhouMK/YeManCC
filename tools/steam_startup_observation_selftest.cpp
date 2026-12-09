// Historical in-process callback regression; not the owned binding production acceptance.
#define YMCC_DECKY_RUNTIME_LEGACY_FIXTURE 1
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#define _WIN32_WINNT 0x0A00
#include "steam_link_admission.h"
#include "steam_cssloader_guard.h"
#include "decky_sidebar_runtime.h"
#include "decky_update_recovery.h"
#include "decky_sidebar_session.h"
#include "decky_sidebar_diagnostics.h"
#include "steam_wallpaper_foreground.h"
#include "json.hpp"
#include <iostream>
#include <fstream>
#include <thread>
using json=nlohmann::json;
using Session=ymcc::steamsession::Session;
static std::atomic<bool> g_exitRequested{false};
static struct {bool isolated=false;} g_aiFanMockSession;
static ymcc::steamlink::Admission g_steamLinkAdmission{100};
static ymcc::deckyupdate::Recovery g_deckyUpdateRecovery;
static std::wstring POWER_CONTROL_DIR=L"C:\\inert-fixture";
struct DeckyReadGate {
 HANDLE entered=CreateEventW(nullptr,TRUE,FALSE,nullptr), release=CreateEventW(nullptr,TRUE,FALSE,nullptr);
 ~DeckyReadGate(){if(entered)CloseHandle(entered);if(release)CloseHandle(release);}
};
static DeckyReadGate* deckyReadGate=nullptr;
namespace ymcc::deckymirror {
inline std::string frontendBuildId(const std::wstring&){
 if(deckyReadGate){SetEvent(deckyReadGate->entered);WaitForSingleObject(deckyReadGate->release,10000);}
 return std::string(64,'b');
}}
namespace ymcc::deckyidentity {inline const char* version="v3.3.0";}
static struct {Session session;Session sessionSnapshot(){return session;}} g_steamSettingsObserver;
enum class PowerLifecycle{Suspending,Suspended,Resuming,Ready};
static std::atomic<PowerLifecycle>g_powerLifecycle{PowerLifecycle::Ready};
static unsigned long long fixturePowerGeneration=1;static unsigned long long currentPowerGeneration(){return fixturePowerGeneration;}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& out){
 out={};out.generation=fixturePowerGeneration;out.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
 return g_powerLifecycle==PowerLifecycle::Ready;
}
static std::atomic<unsigned> probes{0},helpers{0},modeReads{0};
static unsigned failures=0,checks=0,consumerWakes=0,connectionWakes=0;
static HANDLE helperLease=nullptr;
static struct { HANDLE confirmAndIdle(const Session&,bool,bool,std::nullptr_t = nullptr,const ymcc::sleeppower::SharedPowerV1* = nullptr){++helpers;HANDLE duplicate=nullptr;DuplicateHandle(GetCurrentProcess(),helperLease,GetCurrentProcess(),&duplicate,0,FALSE,DUPLICATE_SAME_ACCESS);return duplicate;} } g_steamCssUse;
static struct {
 std::mutex mutex;json state;
 bool requestRefresh(const Session&,bool=true){return true;}
 bool requestDeckyHealthRefresh(const Session& session,const ymcc::sleeppower::SharedPowerV1&){return requestRefresh(session,false);}
 // This fixture supplies no accepted publication ID; reuse is tested with the real observer.
 bool canReuseDeckyHealthPublication(const Session&,std::uint64_t)const{return false;}
 bool requestAdmissionRefresh(const Session& session,bool (*satisfied)(const Session&,const json&,bool)){return satisfied(session,current(),false)||requestRefresh(session);}
 void set(json value){std::lock_guard lock(mutex);state=std::move(value);}
 json current(){std::lock_guard lock(mutex);return state;}
 json snapshot(const Session&,ymcc::steamui::ModeCacheMiss* miss=nullptr,void* =nullptr,std::uint64_t* publication=nullptr,ULONGLONG* observationTick=nullptr,unsigned long long* peerRevision=nullptr){
    if(miss)*miss={};if(publication)*publication=0;if(observationTick)*observationTick=0;if(peerRevision)*peerRevision=0;++modeReads;return current();
 }
 json snapshot(const Session& session,const ymcc::sleeppower::SharedPowerV1&){return snapshot(session);}
} g_steamModeObserver;
static struct {
 ymcc::deckysidebar::State state;
 std::string exhaustedIdentity;
 ymcc::deckysidebar::State snapshot(){return state;}
 bool exitFenced()const{return false;}
 unsigned long long connectionEvidenceEpoch()const{return 1;}
 bool exhaustedHealthReadsFor(const std::string& identity,ULONGLONG power)const{
  return state.connectionExhaustedAtPower==power&&!identity.empty()&&identity==exhaustedIdentity;
 }
 bool requestConnectionCheck(bool=false){++connectionWakes;return true;}
 bool requestLaunchAdmissionRefresh(bool=false,ymcc::deckysidebar::AdmissionRefreshReceipt* = nullptr){++consumerWakes;return true;}
} g_deckySidebarRuntime;
static struct {ymcc::steamcss::Runtime* actual=nullptr;void observeMode(const Session& s,const ymcc::steamcss::ModeSample& m,bool stable=false){if(actual)actual->observeMode(s,m,stable);}} g_steamCssGuard;
static std::atomic<unsigned> clientVerificationDiagnostics{0};
static void deckySidebarDiagnostic(const char* event,const json& detail,bool=false){
 if(std::string_view(event)=="steam-mode-signal"&&detail.value("publicationTrigger",std::string{})=="client-verification")++clientVerificationDiagnostics;
}
static struct {bool connected=false;std::optional<ULONGLONG> authenticatedPeerTick(unsigned long long* revision=nullptr){if(revision)*revision=connected?1:0;return connected?std::optional<ULONGLONG>{GetTickCount64()}:std::nullopt;}} g_deckyMirrorBroker;
static unsigned modeUiNotifications=0;
static void deckySidebarPost(const char* event,const json&){if(std::string_view(event)=="steam.uiStateChanged")++modeUiNotifications;}
static void deckySidebarSessionDiagnostic(const Session&,const char*){}
static void deckySidebarAdmissionWakeDiagnostic(ymcc::deckysidebar::AdmissionRefreshReceipt){}
// Only the foreground mailbox is substituted. The lease owner is production code.
static ymcc::steamwallpaperForeground::Authority wallpaperOwner("fixture");
static unsigned wallpaperWakeSignals=0,managedModeSignals=0;
[[maybe_unused]] static void steamWallpaperForegroundWake(){++wallpaperWakeSignals;}
[[maybe_unused]] static void steamWallpaperForegroundSignal(){wallpaperOwner.revoke();steamWallpaperForegroundWake();}
static void deckySidebarResumeManagedMode(const Session&){++managedModeSignals;}
namespace ymcc::steamcss {inline Result fixtureProbeBackend(){++probes;return {nullptr,0,"missing",{},false};}}
static std::atomic<bool> g_steamWallpaperForegroundPending{false};
static std::atomic<unsigned long long> g_webviewGeneration{1};
static UINT64 g_gyroTelemetryDocument=1;
static bool replaceDocumentDuringForegroundRead=false;
static json foregroundProof;
static unsigned foregroundReads=0;
namespace ymcc::media::steamDemand {static json foreground(){
 ++foregroundReads;
 if(std::exchange(replaceDocumentDuringForegroundRead,false))++g_gyroTelemetryDocument;
 return foregroundProof;
}}
struct UiCostIpcScope {explicit UiCostIpcScope(const char*){}};
static HRESULT fixturePostResult=S_OK;
static std::vector<json> fixturePosts,fixturePostFailures;
static struct {
 HRESULT PostWebMessageAsJson(const wchar_t* wire){fixturePosts.push_back(json::parse(std::wstring(wire)));return fixturePostResult;}
} fixtureView;
static decltype(&fixtureView) g_view=nullptr;
static auto ipc_view_for_child(int childId){return childId==0?g_view:nullptr;}
static std::wstring U2W(const std::string& value){return {value.begin(),value.end()};} // ASCII fixture envelopes
static void appendNativeLifecycleLog(const char* event,const json& data){fixturePostFailures.push_back({{"event",event},{"data",data}});}
// Run the extracted main.cpp callbacks with in-memory sources and process IO.
#define probeBackend fixtureProbeBackend
#include "production-startup-callbacks.h"
#undef probeBackend
static void check(bool value,const char* label){++checks;if(!value)++failures;std::cout<<(value?"PASS ":"FAIL ")<<label<<'\n';}
static void checkWallpaperDelivery(){
 const auto wake=[] {g_steamWallpaperForegroundPending=true;steamWallpaperForegroundPublish();};
 const auto lastIs=[](const json& proof){return !fixturePosts.empty()&&fixturePosts.back()==json{{"event","gameMedia.steamForegroundChanged"},{"data",proof}};};
 foregroundProof={{"current",true},{"revision",1}};
 for(unsigned i=0;i<64;++i)wake();
 std::cout<<"ABSENT_MAIN_WALLPAPER_READS count="<<foregroundReads<<'\n';
 check(fixturePosts.empty()&&fixturePostFailures.empty()&&!g_steamWallpaperForegroundPending&&foregroundReads==0,
       "missing main WebView skips all 64 foreground reads without posting or scheduling another wake");
 g_view=&fixtureView;wake();
 check(fixturePosts.size()==1&&lastIs(foregroundProof)&&foregroundReads==1,"next wake re-reads and delivers proof when the main WebView becomes available");
 auto before=fixturePosts.size();for(unsigned i=0;i<64;++i)wake();
 check(fixturePosts.size()==before,"successful foreground notification is deduplicated during 64 repeated wakes");
 foregroundProof["revision"]=2;fixturePostResult=E_FAIL;wake();
 check(fixturePosts.size()==before+1&&lastIs(foregroundProof)&&fixturePostFailures.size()==1&&
       fixturePostFailures.back()["data"].value("eventName",std::string{})=="gameMedia.steamForegroundChanged"&&
       !g_steamWallpaperForegroundPending,"rejected foreground post keeps bounded IPC failure evidence and does not schedule a retry");
 fixturePostResult=S_OK;before=fixturePosts.size();wake();
 check(fixturePosts.size()==before+1&&lastIs(foregroundProof),"next existing wake resends the same proof after the post was rejected");
 foregroundProof["revision"]=3;fixturePostResult=E_FAIL;wake();
 foregroundProof={{"current",false},{"revision",4}};fixturePostResult=S_OK;before=fixturePosts.size();wake();wake();
 check(fixturePosts.size()==before+1&&lastIs(foregroundProof),"new revocation supersedes failed active proof and is deduplicated after acceptance");
 before=fixturePosts.size();const auto readsBeforeGap=foregroundReads;
 g_view=nullptr;wake();wake();
 check(fixturePosts.size()==before&&foregroundReads==readsBeforeGap&&!g_steamWallpaperForegroundPending,
       "observed main WebView gap skips reading even after an accepted notification");
 g_view=&fixtureView;wake();wake();
 check(fixturePosts.size()==before+1&&lastIs(foregroundProof)&&foregroundReads==readsBeforeGap+2,
       "reappearing main WebView receives the unchanged current revocation once");
 before=fixturePosts.size();++g_gyroTelemetryDocument;wake();wake();
 check(fixturePosts.size()==before+1&&lastIs(foregroundProof),
       "replacement document on the same WebView receives an unchanged proof once");
 before=fixturePosts.size();++g_webviewGeneration;wake();wake();
 check(fixturePosts.size()==before+1&&lastIs(foregroundProof),
       "new WebView generation with the same navigation ID receives an unchanged proof once");
 before=fixturePosts.size();foregroundProof["revision"]=5;
 replaceDocumentDuringForegroundRead=true;wake();
 check(fixturePosts.size()==before&&!g_steamWallpaperForegroundPending,
       "document changed during a proof read discards that publication without scheduling another wake");
 foregroundProof["revision"]=6;before=fixturePosts.size();wake();wake();
 check(fixturePosts.size()==before+1&&lastIs(foregroundProof),
       "the next existing wake delivers current proof once after a read raced replacement");
}
template<class F>static bool until(F condition){const auto end=GetTickCount64()+2500;while(!condition()){if(GetTickCount64()>=end)return false;Sleep(2);}return true;}
static void signal(const Session& s,const char* mode,const char* epoch="document-a:1",bool loaded=true,bool update=false){
 json state={{"known",std::string(mode)!="unknown"},{"running",true},{"mode",mode},{"pid",s.pid},{"birth",std::to_string(s.created)},{"modeEpoch",epoch},{"deckyFrontendLoaded",loaded}};
 if(update)state["deckyUpdateResidue"]={{"protocol",1},{"active",true},{"bridgePresent",true},{"frontendBuildId",std::string(64,'a')}};
 const bool stable=g_steamModeObserver.current()==state;
 g_steamModeObserver.set(state);
 // The shared observer publishes Big Picture to CSS before Decky delivery.
 if(state.at("mode")=="bigpicture")productionCssBigPicture(s,state,{},stable);
 if(!stable&&state.at("known")==true)productionModeChanged(s,state,"mode");
}
// Keep the extracted production callbacks optimized; the assertion driver is not timed.
#ifdef _MSC_VER
#pragma optimize("", off)
#endif
int main(int argc,char** argv){try{
 if(argc!=2)throw std::runtime_error("isolated artifact directory required");
 const std::filesystem::path out=argv[1];std::filesystem::create_directories(out);
 checkWallpaperDelivery();
 Session old{L"c:\\inert-steam",1,7,90},newer{L"c:\\inert-steam",2,7,110};
 helperLease=CreateEventW(nullptr,TRUE,FALSE,nullptr);if(!helperLease)throw std::runtime_error("fixture event unavailable");
 ymcc::steamcss::Config cssGuard;productionCssCallbacks(cssGuard);const auto valid=[] {return true;};
 g_steamSettingsObserver.session=old;g_deckySidebarRuntime.state.enabled=true;
 signal(old,"bigpicture");
 auto first=cssGuard.ensure({},old,valid);check(first.phase=="missing"&&probes==1,"already running Big Picture permits a CSS-only probe even without a manual Steam startup grant");
 auto ticket=cssGuard.confirmIdle(old,true,true);check(ticket&&helpers==1,"already running Big Picture can apply enabled appearance once");if(ticket)CloseHandle(ticket);
 auto sidebar=productionSidebarAdmission();check(!sidebar.allowed&&!sidebar.retryable,"ordinary startup preserves the already-loaded-document no-reinjection boundary");
 {
  using ymcc::steamwallpaperForeground::Facts;
  Facts facts;facts.known=facts.physical=facts.enabled=facts.ready=true;
  facts.pid=facts.steamPid=old.pid;facts.birth=facts.steamBirth=old.created;
  facts.window=100;facts.power=1;facts.modeRevision=1;facts.modeEpoch="document-a:1";
  const auto firstProof=wallpaperOwner.observe(facts,wallpaperOwner.ticket());
  auto health=g_steamModeObserver.current();
  const auto before=wallpaperWakeSignals;
  const auto beforeDiagnostics=clientVerificationDiagnostics.load();
  const auto activeTicket=wallpaperOwner.ticket();
  health["deckyClientVerified"]=false;productionModeChanged(old,health,"client-verification");
  health["deckyClientVerified"]=true;productionModeChanged(old,health,"client-verification");
  const auto sameProof=wallpaperOwner.observe(facts,wallpaperOwner.ticket());
  check(wallpaperWakeSignals==before+2&&wallpaperOwner.ticket()==activeTicket&&sameProof==firstProof&&sameProof.value("current",false),
      "Decky health-only change wakes the wallpaper reader without invalidating the live lease");
  check(clientVerificationDiagnostics==beforeDiagnostics+2,"Decky health-only publications retain their reason at the diagnostic port");
  ++facts.suspendSerial;
  const auto nextSuspendProof=wallpaperOwner.observe(facts,activeTicket);
  const auto nextSuspendTicket=wallpaperOwner.ticket();
  check(nextSuspendTicket!=activeTicket&&nextSuspendProof.value("current",false)&&
      nextSuspendProof.at("ownerEpoch")!=sameProof.at("ownerEpoch"),"same-generation suspend scope retires the old wallpaper lease");
  check(!wallpaperOwner.observe(facts,activeTicket).value("current",true),"old in-flight read cannot recapture the new scope");
  check(wallpaperOwner.observe(facts,nextSuspendTicket)==nextSuspendProof&&wallpaperOwner.ticket()==nextSuspendTicket,
      "duplicate suspend scope keeps the new wallpaper lease");
  const auto previous=wallpaperOwner.ticket();
  facts.modeRevision=2;facts.modeEpoch="document-b:1";
  check(wallpaperOwner.observe(facts,previous).at("ownerEpoch")!=sameProof.at("ownerEpoch"),"new verified document retires the previous lease");
  const auto beforeBlur=wallpaperOwner.ticket();steamWallpaperForegroundSignal();
  check(!wallpaperOwner.observe(facts,beforeBlur).value("current",true),"physical foreground invalidation rejects an in-flight read");
  facts.physical=false;
  check(!wallpaperOwner.observe(facts,wallpaperOwner.ticket()).value("current",true),"lost foreground revokes wallpaper demand");
  facts.physical=true;
  const auto oldSessionProof=wallpaperOwner.observe(facts,wallpaperOwner.ticket());
  facts.steamPid=newer.pid;facts.steamBirth=newer.created;
  check(wallpaperOwner.observe(facts,wallpaperOwner.ticket()).at("ownerEpoch")!=oldSessionProof.at("ownerEpoch"),"new Steam session cannot reuse old wallpaper lease");
 }
 {
  auto mode=g_steamModeObserver.current();
  // A blocked/no-peer session can still deliver a closed-socket observation.
  mode["deckyBackendConnected"]=false;mode["deckyBackendState"]="socket-closed";
  g_steamModeObserver.set(mode);
  const auto wallpaperBefore=wallpaperWakeSignals,healthBefore=connectionWakes,admissionBefore=consumerWakes;
  for(unsigned i=0;i<64;++i)productionStableBigPicture(old);
  check(wallpaperWakeSignals==wallpaperBefore,"stable Big Picture with no authenticated peer posts no wallpaper wake");
  check(connectionWakes==healthBefore+64&&consumerWakes==admissionBefore+64,"no wallpaper peer does not gate Decky health or admission delivery");
  g_deckyMirrorBroker.connected=true;
  productionStableBigPicture(old);
  check(wallpaperWakeSignals==wallpaperBefore+1,"the connected peer still receives the stable wallpaper wake");
  g_deckyMirrorBroker.connected=false;
  productionStableBigPicture(old);
  check(wallpaperWakeSignals==wallpaperBefore+1,"detaching the peer stops only the passive wallpaper wake");
 }
 {
  const auto wallpaperBefore=wallpaperWakeSignals,uiBefore=modeUiNotifications;
  for(unsigned i=0;i<64;++i)productionModeSettled(old);
  std::cout<<"PASSIVE_SETTLED_WALLPAPER_WAKE repeated=64 actual="<<wallpaperWakeSignals-wallpaperBefore<<'\n';
  check(wallpaperWakeSignals==wallpaperBefore,"passive UI settlement without a peer posts no wallpaper wake");
  check(modeUiNotifications==uiBefore+64,"passive UI settlement still releases all waiting UI requests");
  g_deckyMirrorBroker.connected=true;
  const auto connectedBefore=wallpaperWakeSignals;
  productionModeSettled(old);
  check(wallpaperWakeSignals==connectedBefore+1&&modeUiNotifications==uiBefore+65,"a connected wallpaper peer still gets the passive settlement wake");
  productionModeSettled(newer);
  check(wallpaperWakeSignals==connectedBefore+1&&modeUiNotifications==uiBefore+65,"wrong Steam session cannot publish a settlement wake");
  g_deckyMirrorBroker.connected=false;
 }
 {
  auto& runtime=g_deckySidebarRuntime.state;
  auto& exhaustedIdentity=g_deckySidebarRuntime.exhaustedIdentity;
  const auto originalRuntime=runtime;
  const auto originalMode=g_steamModeObserver.current();
  auto stale=originalMode;
  stale["deckyFrontendLoaded"]=true;
  stale.erase("deckyUpdateResidue");
  runtime.phase="waiting-manual-steam";runtime.reason="decky-context-already-loaded";
  g_steamModeObserver.set(stale);
  auto before=consumerWakes;
  productionStableBigPicture(old);
  check(consumerWakes==before+1,"pre-exhaustion stable proof retains its admission wake");
  runtime.connectionExhaustedAtPower=currentPowerGeneration();
  exhaustedIdentity=ymcc::deckyupdate::ticket(old)+":"+std::to_string(old.account)+":"+std::to_string(currentPowerGeneration());
  const auto healthBefore=connectionWakes;
  before=consumerWakes;
  for(unsigned i=0;i<64;++i)productionStableBigPicture(old);
  std::cout<<"EXHAUSTED_ADMISSION_WAKE repeated=64 actual="<<consumerWakes-before<<'\n';
  check(consumerWakes==before,"exhausted stale document avoids duplicate launch admission wakes");
  check(connectionWakes==healthBefore+64,"exhausted stale document preserves closed-socket health notifications");
  runtime.connectionExhaustedAtPower=currentPowerGeneration()+1;
  before=consumerWakes;
  productionStableBigPicture(old);
  check(consumerWakes==before+1,"an exhaustion record for a different power generation does not suppress admission");
  runtime.connectionExhaustedAtPower=currentPowerGeneration();
  auto otherAccount=old;++otherAccount.account;
  g_steamSettingsObserver.session=otherAccount;
  before=consumerWakes;
  productionStableBigPicture(otherAccount);
  check(consumerWakes==before+1,"same Steam process with a changed account does not inherit the suppression");
  g_steamSettingsObserver.session=old;
  stale["deckyFrontendLoaded"]=false;g_steamModeObserver.set(stale);
  before=consumerWakes;
  productionStableBigPicture(old);
  check(consumerWakes==before+1,"a document now proven unloaded still wakes admission");
  stale["deckyFrontendLoaded"]=true;
  stale["deckyUpdateResidue"]={{"protocol",1},{"active",true},{"bridgePresent",true},
    {"frontendBuildId",std::string(64,'a')},{"loaderVersion",ymcc::deckyidentity::version}};
  g_steamModeObserver.set(stale);
  before=consumerWakes;
  productionStableBigPicture(old);
  check(consumerWakes==before+1,"a matching retained frontend can still wake admission");
  exhaustedIdentity.clear();
  runtime=originalRuntime;g_steamModeObserver.set(originalMode);
 }
 // General policy: Steam may predate YMCC, offline/FSE/manual-origin are
 // not prerequisites. Loaded/foreign/unknown pages still cannot be injected.
 signal(old,"bigpicture","global-document:1",false);
 check(productionSidebarAdmission().allowed,"ON + verified Big Picture admits missing Decky without a manual/FSE/update grant");
 check(!g_steamLinkAdmission.allows(old),"Decky admission grants no shared CSS or Steam mode/start authority");
 const auto beforeStableProbes=probes.load();bool stable=true;for(unsigned i=0;i<1000;++i)stable=productionSidebarAdmission().allowed&&stable;check(stable,"stable verified Big Picture remains admitted");
 check(probes==beforeStableProbes,"global admission storm adds no backend probe or helper work");
 auto health=productionConnectionHealth();check(health.required&&!health.connected,"global health detects missing authenticated peer");
 g_deckyMirrorBroker.connected=true;health=productionConnectionHealth();check(health.required&&!health.connected,"mirror alone does not certify official backend");
 {auto mode=g_steamModeObserver.current();mode["deckyBackendConnected"]=true;mode["deckyHooksInstalled"]=true;g_steamModeObserver.set(mode);check(!productionConnectionHealth().connected,"backend and hooks do not certify an unobserved browser client");
 mode["deckyClientConnected"]=true;g_steamModeObserver.set(mode);health=productionConnectionHealth();check(health.required&&health.connected,"all three channels certify structural health");
 mode["deckyBackendConnected"]=false;g_steamModeObserver.set(mode);check(!productionConnectionHealth().connected,"official backend loss survives connected mirror");
 mode["deckyBackendConnected"]=true;mode["deckyHooksInstalled"]=false;g_steamModeObserver.set(mode);check(!productionConnectionHealth().connected,"missing official hooks survive connected backend");}
 g_deckyMirrorBroker.connected=false;
 g_deckySidebarRuntime.state.enabled=false;check(!productionSidebarAdmission().allowed&&!productionConnectionHealth().required,"global rule respects user or fault OFF");g_deckySidebarRuntime.state.enabled=true;
 for(const auto lifecycle:{PowerLifecycle::Suspending,PowerLifecycle::Suspended,PowerLifecycle::Resuming}){g_powerLifecycle=lifecycle;check(!productionSidebarAdmission().allowed&&!productionConnectionHealth().required,"global rule waits for committed native Ready");}g_powerLifecycle=PowerLifecycle::Ready;
 g_exitRequested=true;check(!productionSidebarAdmission().allowed&&!productionConnectionHealth().required,"global rule cannot revive exiting YMCC");g_exitRequested=false;
 g_aiFanMockSession.isolated=true;check(!productionSidebarAdmission().allowed&&!productionConnectionHealth().required,"global rule preserves isolation");g_aiFanMockSession.isolated=false;
 for(const auto bad:{"pid","birth","known","running","mode","observedAccount"}){auto mode=g_steamModeObserver.current();const auto original=mode;if(std::string(bad)=="pid")mode[bad]=999u;if(std::string(bad)=="birth")mode[bad]="stale";if(std::string(bad)=="known"||std::string(bad)=="running")mode[bad]=false;if(std::string(bad)=="mode")mode[bad]="desktop";if(std::string(bad)=="observedAccount")mode[bad]=999u;g_steamModeObserver.set(mode);check(!productionSidebarAdmission().allowed&&!productionConnectionHealth().required,"global rule rejects stale/foreign/unconfirmed/non-BPM state");g_steamModeObserver.set(original);}
 {auto mode=g_steamModeObserver.current();mode["deckyFrontendLoaded"]=true;g_steamModeObserver.set(mode);check(!productionSidebarAdmission().allowed&&productionSidebarAdmission().reason=="decky-context-already-loaded","global recovery does not reinject an already loaded page");mode.erase("deckyFrontendLoaded");g_steamModeObserver.set(mode);check(!productionSidebarAdmission().allowed,"global recovery preserves unknown frontend state veto");}
 const auto line=ymcc::deckydiag::record("connection-recovery",{{"stageBudgetMs",20000u},{"stageRemainingMs",15000u},{"recoveryTrigger","confirmed-step-failure"},{"scope","global-connection"},{"steamPid",5u},{"steamBirth","123456"},{"runtimeReason","unknown-future-error"},{"recoveryEpisode",3ull},{"nextRetryMs",30000u},{"preparationRequested",true},{"admissionRequested",true},{"connectionRequested",true},{"token","secret"},{"endpoint","private"},{"args",json::object()}});
 check(line.contains("steamPid")&&line.contains("steamBirth")&&line.value("runtimeReason",std::string{})=="unknown-future-error"&&line.contains("recoveryEpisode")&&line.contains("nextRetryMs")&&line.contains("preparationRequested")&&line.contains("admissionRequested")&&line.contains("connectionRequested"),"unified recovery and wake fields survive the actual native log allowlist");
 check(line.contains("stageBudgetMs")&&line.contains("stageRemainingMs")&&line.value("recoveryTrigger",std::string{})=="confirmed-step-failure","calibrated stage reason and actual wait survive native serializer");
 check(!line.contains("token")&&!line.contains("endpoint")&&!line.contains("args"),"unified logs do not leak credentials or business arguments");
 signal(old,"bigpicture","document-a:1",true,true);
 check(g_deckyUpdateRecovery.allows(old),"field update mismatch reaches the actual Decky recovery grant");
 sidebar=productionSidebarAdmission();check(!sidebar.allowed&&!sidebar.retryable&&sidebar.reason=="decky-context-already-loaded","update recovery cannot start a second Loader on a loaded Steam document");
 g_steamLinkAdmission.manual(old);check(!productionSidebarAdmission().allowed,"manual Steam linkage grant cannot override the loaded-context no-restart veto");
 signal(old,"bigpicture","document-a:1",false);check(productionSidebarAdmission().allowed,"a confirmed fresh context retains a safe first Loader start");
 auto state=g_steamModeObserver.current();state.erase("deckyFrontendLoaded");g_steamModeObserver.set(state);check(!productionSidebarAdmission().allowed,"unknown context state never grants possibly destructive Loader injection");
 const unsigned priorProbes=probes.load(),priorHelpers=helpers.load();
 for(const auto mode:{"desktop","unknown"}){signal(old,mode);const auto result=cssGuard.ensure({},old,valid);auto lease=cssGuard.confirmIdle(old,true,true);if(lease)CloseHandle(lease);check(result.phase=="waiting-steam-ui"&&!lease,"desktop and unknown mode perform no CSS start or Steam mode action");}
 check(probes==priorProbes&&helpers==priorHelpers,"unconfirmed modes stop before any backend probe or helper work");
 signal(old,"bigpicture");auto currentAccount=old;++currentAccount.account;g_steamSettingsObserver.session=currentAccount;
 check(cssGuard.ensure({},old,valid).phase=="missing","Steam account metadata changes do not permanently block a process-bound CSS use");g_steamSettingsObserver.session=old;
 signal(old,"bigpicture");Session reused=old;++reused.created;auto stale=cssGuard.ensure({},reused,valid);check(stale.phase=="waiting-steam-ui","PID reuse or stale Steam identity cannot authorize appearance");
 g_exitRequested=true;check(!cssGuard.confirmIdle(old,true,true),"application exit cancels pending appearance use");g_exitRequested=false;
 g_aiFanMockSession.isolated=true;check(cssGuard.ensure({},old,valid).phase=="waiting-steam-ui","device isolation blocks appearance side effects");g_aiFanMockSession.isolated=false;
 // Run the production CSS worker with the exact production callback chain.
 Session existing{L"c:\\inert-steam",9,7,80};g_steamSettingsObserver.session=existing;g_steamLinkAdmission.observe(existing);
 const auto link=out/L"links"/L"loader.txt";std::filesystem::create_directories(link.parent_path());{std::ofstream f(link);f<<"C:\\isolated\\CssLoader-Standalone-Headless.exe";}
 ymcc::steamcss::Runtime runtime;g_steamCssGuard.actual=&runtime;cssGuard.linkFile=link.wstring();cssGuard.delays={10,20,30};cssGuard.modeDelays={1,5,20};
 cssGuard.readMode=[](const Session&){const auto s=g_steamModeObserver.current();const auto m=s.value("mode",std::string{});return ymcc::steamcss::ModeSample{m=="bigpicture"?ymcc::steamcss::UiMode::BigPicture:m=="desktop"?ymcc::steamcss::UiMode::Desktop:ymcc::steamcss::UiMode::Unknown,s.value("modeEpoch",std::string{})};};
 cssGuard.mayLaunch=[] {return !g_exitRequested.load();};
 signal(existing,"bigpicture");const auto baselineProbes=probes.load(),baselineHelpers=helpers.load();
 check(runtime.initialize(cssGuard),"actual CSS worker initializes in remembered-enabled existing Steam fixture");runtime.observeSteam(existing);signal(existing,"bigpicture");
 check(until([&]{return helpers==baselineHelpers+1;}),"actual worker automatically applies appearance to the first pre-existing Big Picture observation");
 for(unsigned i=0;i<1000;++i)signal(existing,"bigpicture");Sleep(60);
 check(helpers==baselineHelpers+1&&probes==baselineProbes+1,"1000 repeated mode/window observations do not repeat CSS helpers or discovery");
 check(runtime.snapshot().steamRunning&&runtime.snapshot().linked,"appearance state retains truthful existing Steam and enabled selections");
 {
  DeckyReadGate gate;
  if(!gate.entered||!gate.release)throw std::runtime_error("Decky read gate unavailable");
  deckyReadGate=&gate;
  std::jthread delivery([&]{signal(existing,"bigpicture","document-b:1",true,true);});
  const bool entered=WaitForSingleObject(gate.entered,2500)==WAIT_OBJECT_0;
  const bool notified=entered&&until([&]{return helpers==baselineHelpers+2;});
  SetEvent(gate.release);delivery.join();deckyReadGate=nullptr;
  check(entered,"Decky update version read reached the fixture barrier");
  check(notified,"verified new document reaches CSS while Decky version read is still pending");
 }
 check(until([&]{return helpers==baselineHelpers+2;}),"a replaced document gets one CSS reapply while Steam PID and Big Picture mode remain unchanged");
 for(unsigned i=0;i<100;++i)signal(existing,"bigpicture","document-b:1");Sleep(40);check(helpers==baselineHelpers+2,"duplicate new-document notifications cannot repeat the CSS reapply");
 signal(existing,"desktop","document-b:1");Sleep(15);signal(existing,"bigpicture","document-b:2");
 check(until([&]{return helpers==baselineHelpers+3;}),"a real desktop-to-Big-Picture entry still reapplies enabled appearance once");
 std::filesystem::remove(link);check(until([&]{return runtime.snapshot().phase=="disabled";}),"appearance OFF is observed through the existing directory event");
 for(unsigned i=0;i<100;++i)signal(existing,"bigpicture","document-c:1");Sleep(30);check(helpers==baselineHelpers+3,"disabled appearance cannot be reenabled by a document or mode event");
 runtime.shutdown();{std::ofstream f(link);f<<"C:\\isolated\\CssLoader-Standalone-Headless.exe";}
 signal(existing,"desktop","manual-document:1");const auto beforeManual=helpers.load();
 check(runtime.initialize(cssGuard),"manual-transition fixture starts with actual desktop mode");runtime.observeSteam(existing);
 check(until([&]{return runtime.snapshot().phase=="waiting-steam-ui";}),"desktop startup parks without CSS or mode side effects");
 runtime.requestManualRecovery();check(until([&]{return runtime.snapshot().reason=="appearance-needs-confirmed-bigpicture";}),"manual transition retains the current-mode admission fence");
 signal(existing,"bigpicture","manual-document:2");
 check(until([&]{return helpers==beforeManual+1;}),"first confirmed BPM resumes a parked manual request instead of losing appearance application");
 for(unsigned i=0;i<100;++i)signal(existing,"bigpicture","manual-document:2");Sleep(40);
 check(helpers==beforeManual+1,"a completed manual transition does not schedule a second CSS use");
 runtime.shutdown();
 // Hold the guard's own cached-mode read outside this sequence. The shared
 // owner may reaffirm the old document without sending a changed callback.
 auto replacementConfig=cssGuard;
 replacementConfig.modeDelays={10,5000,30000};
 replacementConfig.isIdle=[](const Session&){return true;};
 signal(existing,"bigpicture","before-replacement:1");
 check(runtime.initialize(replacementConfig),"document replacement fixture starts with existing Big Picture");
 const auto beforeReplacement=helpers.load();
 runtime.observeSteam(existing);
 check(until([&]{return helpers==beforeReplacement+1;}),"first document establishes a known Big Picture baseline");
 SetEvent(helperLease);
 check(until([&]{return runtime.snapshot().phase=="idle";}),"first document helper completes before the manual request");
 ResetEvent(helperLease);
 runtime.requestManualRecovery();
 check(until([&]{return helpers==beforeReplacement+2;}),"manual request uses the still-current old document proof");
 SetEvent(helperLease);
 check(until([&]{return runtime.snapshot().phase=="idle";}),"manual helper completes on old document before new proof");
 ResetEvent(helperLease);
 signal(existing,"bigpicture","after-replacement:1");
 check(until([&]{return helpers==beforeReplacement+3;}),"first verified replacement after manual use gets its own CSS application");
 for(unsigned i=0;i<100;++i)signal(existing,"bigpicture","after-replacement:1");
 Sleep(40);
 check(helpers==beforeReplacement+3,"repeated proof of the replacement does not start another helper");
 g_steamCssGuard.actual=nullptr;runtime.shutdown();
 ymcc::steamlink::Admission restarted(120);restarted.observeMode(old,"bigpicture");check(!restarted.allows(old),"YMCC restart does not turn a CSS reconciliation into a Decky startup grant");
 signal(newer,"bigpicture","new-steam:1",true);g_steamSettingsObserver.session=newer;g_steamLinkAdmission.observe(newer);
 check(!productionSidebarAdmission().allowed,"a genuinely newer Steam process still cannot override an already loaded document");
 // Exact launch admission must wait for the same account identity that the
 // authenticated binding already requires, before resource/worker preparation.
 // Preserve the original early no-read veto for truly unverified processes.
 auto noProcess=newer;noProcess.pid=0;g_steamSettingsObserver.session=noProcess;const auto beforeUnverified=modeReads.load();
 const auto processWait=productionSidebarAdmission();check(!processWait.allowed&&modeReads==beforeUnverified,"unverified process never copies or queries shared UI state");
 auto noAccount=newer;noAccount.account=0;g_steamSettingsObserver.session=noAccount;
 signal(noAccount,"bigpicture","new-steam:2",false);const auto readsBeforeAccountWait=modeReads.load();
 const auto accountWait=productionSidebarAdmission();
 check(!accountWait.allowed&&accountWait.retryable&&accountWait.reason=="steam-session-unconfirmed","account-pending startup waits before preparing resources or a binding worker");
 // Account0 is a logged-in offline candidate, not an anonymous grant. Reading
 // one already-shared cache is necessary to inspect its independent UI proof.
 check(modeReads==readsBeforeAccountWait+1,"account-pending admission consumes one shared cached mode proof without granting startup");
 auto offlineMode=g_steamModeObserver.current();offlineMode["observedAccount"]=newer.account;offlineMode["deckyAccountWatchAvailable"]=true;g_steamModeObserver.set(offlineMode);
 check(productionSidebarAdmission().allowed,"verified current UI fixture proof restores permitted offline startup");
 check(g_steamSettingsObserver.sessionSnapshot().account==0,"offline proof never writes or adopts the shared registry account");
 offlineMode["pid"]=noAccount.pid+1;g_steamModeObserver.set(offlineMode);check(!productionSidebarAdmission().allowed,"foreign-process offline proof cannot authorize startup");
 offlineMode["pid"]=noAccount.pid;offlineMode["deckyAccountWatchAvailable"]=false;g_steamModeObserver.set(offlineMode);check(!productionSidebarAdmission().allowed,"missing native user-watch proof cannot authorize offline startup");
 offlineMode["deckyAccountWatchAvailable"]=true;offlineMode["observedAccount"]=0;g_steamModeObserver.set(offlineMode);check(!productionSidebarAdmission().allowed,"account0 UI proof never becomes anonymous startup authority");
 g_steamSettingsObserver.session=newer;signal(newer,"bigpicture","new-steam:2",false);
 check(productionSidebarAdmission().allowed,"real account readiness immediately restores existing permitted startup");
 CloseHandle(helperLease);helperLease=nullptr;
 const json receipt={{"ok",failures==0},{"checks",checks},{"failures",failures},{"actualSteamActions",0},{"actualCssLaunches",0},{"source","Exact startup callbacks, wallpaper publisher and JSON post; actual CSS worker and wallpaper authority with controlled inputs and receiver"}};
 std::ofstream(out/L"result.json")<<receipt.dump(2)<<'\n';std::cout<<receipt.dump()<<'\n';return failures?1:0;
}catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 2;}}
