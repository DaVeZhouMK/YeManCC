#include <iostream>
#include <mutex>
#include <array>
#include "sleep_steam_tracking.h"
#include "steam_game_tracker_observation.h"
#include "steam_listener_source.h"
using json=nlohmann::json;

enum class PageChange { None, DuringFocus, DuringPublication, AtDispatch };
enum class PageBrowser { Ready, Arrives, ArrivesBesideOther, Empty, Foreign, Duplicate, AccountChanged, Expired, Superseded, Busy, Oversize, NoEvidence, Stopped, ReadFailed, InvalidMutation, ForeignAliasStays, ForeignAliasAndFresh, MatchingShortcutHelper, ArrivesBesideMatchingHelper, ArrivesBesideMalformed, PageTimeout, NativeTimeout, Unavailable };
enum class PageInitial { Original, Other, PossibleAlias, Malformed, HeldAndOther, HeldDuplicate, SameCardHelper, OldAndHeld, HeldAndOld, OldAndOther, HelperAndMalformed, HeldAndMalformed };
enum class PageAlias { Unknown, Foreign, WrongSteam, WrongId, SameGame };
enum class PagePartialOverview { No, ListUnpublished, NotListed, InvalidStatus };
enum class PageNegative { NoProof, Missing, Removed, Ambiguous, Incomplete, SelectedPid, WrongRevision,
    Relative, RelativeOtherApp, RelativeWrongRoot, RelativeStale, RelativeConflict, RelativeMissingScope,
    RelativeDifferentChild, RelativeDuplicateLauncher, RelativeDifferentRoot };
enum class PageShortcutRegistration { Full, ShortLogical, ShortLow24, Base };
enum class PageHostCommand { Ready, Pending, Unreadable, Invalid, NewBirth, NewBrowser, NewCard };
enum class PageMainChange { None, ProcessExit, SurfaceLost, SessionChanged };
struct PageState {
    HWND page=reinterpret_cast<HWND>(1),window=reinterpret_cast<HWND>(2),foreign=reinterpret_cast<HWND>(3);
    HWND foreground=page;
    DWORD windowThread=22,windowPid=500;
    ULONGLONG now=100;
    bool unique=true,iconic=false,hold=true,selected=true,focusAccepted=true,landed=true;
    bool native=true,shortcut=true,gesture=true,admit=true;
    bool pending=false,splitTracker=false,negative=false,publishesOnWait=true;
    bool locked=false,probe=false,pauseBeforeFocus=false;
    PageMainChange mainChange=PageMainChange::None;
    bool mainSurface=true,mainSession=true,mainIdentityRead=true;
    HANDLE mainProcess=nullptr;
    std::string mainRoute;
    enum class Scan { Ok, Rejected, NameUnavailable, Unavailable };
    Scan foregroundScan=Scan::Ok;
    bool foregroundLeavesDuringScan=false;
    PageChange selection=PageChange::None,thread=PageChange::None,focus=PageChange::None;
    unsigned focusCalls=0,buttonCalls=0,keys=0,otherCalls=0,publicationWaits=0;
    std::int64_t coarseWallOffset=0,preciseWallOffset=0;
    unsigned coarseReads=0,preciseReads=0;
    json wire,backgroundWire;
    bool olderNative=false;
    PageBrowser browser=PageBrowser::Ready;
    unsigned browserReads=0;
    DWORD browserBudget=0;
    PageInitial initial=PageInitial::Original;
    json initialBrowserEvidence;
    PageAlias alias=PageAlias::Unknown;
    unsigned hostInspections=0;
    bool missingOverviewStore=false;
    bool freshAssociation=false,unpublishedUi=false,emptyRunningList=false,emptyRunningListWithBrowsers=false;
    PagePartialOverview partialOverview=PagePartialOverview::No;
    bool matchingCardHelper=false;
    json negativeBrowserRows;
    PageNegative negativeProof=PageNegative::NoProof;
    std::string loggedPath;
    std::string launcherPath;
    std::string delayedChildAt;
    bool duplicateLauncher=false,lateLauncher=false;
    bool pathStale=false,pathConflict=false,pathRemoved=false,pathDuplicate=false,pathWrongCard=false;
    bool existingHostWire=false,touchFollowupWire=false;
    bool runningBeforeBrowser=false;
    ULONGLONG helperCreated=0;
    PageShortcutRegistration heldRegistration=PageShortcutRegistration::Full, helperRegistration=PageShortcutRegistration::Full;
    std::weak_ptr<const int> olderPin;
    json olderWire,otherWire;
    std::weak_ptr<const int> otherPin;
    bool otherPinnedAtDispatch=false;
    bool olderPinnedAtDispatch=false;
    unsigned olderPinsProduced=0;
    std::wstring_view image=L"D:\\Game\\game.exe";
    ULONGLONG selectedBirth=9;
    ULONGLONG edgeTick=100,firstReadDelay=0,firstDeadline=0;
    ULONGLONG focusDelay=0;
    bool statusUnpublished=false;
    unsigned firstReads=0,firstAdmissions=0;
    json firstReply,firstHint;
    PageHostCommand hostCommand=PageHostCommand::Ready;
    unsigned malformedFirstReply=0;
    bool floatRecheckAccount=false;
    json foreignRecheckDiagnostic;
    bool foreignRecheckDiagnosticPresent=false;
    bool home=false,stopped=false,listed=false,skipDeadline=false;
    unsigned wakeHints=0;
    ULONGLONG wakeEdge=0;
    unsigned contact=0,refreshes=0,manualReceipt=0,manualNotes=0;
};
static constexpr unsigned pageNativeApp=1643320u,pageShortcutApp=4064044731u,pageOtherNativeApp=730u,pageOtherShortcutApp=3109003312u;
static constexpr std::uint64_t pageType2(unsigned app){return (std::uint64_t{app}<<32)|0x02000000ULL;}
static bool pageInitialOverlap(PageInitial initial){return initial==PageInitial::OldAndHeld||initial==PageInitial::HeldAndOld;}
static json pageBrowserRow(unsigned host,unsigned app,std::uint64_t id){
    return {{"hostPid",host},{"browserId",host+12u},{"appid",app},{"gameid64",std::to_string(id)},{"browserType",0},{"uiMode",4}};
}
static json pageShortcutRow(unsigned host,PageShortcutRegistration registration){
    constexpr auto low=pageShortcutApp&0xffffffu;
    switch(registration){
    case PageShortcutRegistration::ShortLogical:return pageBrowserRow(host,pageShortcutApp,pageShortcutApp);
    case PageShortcutRegistration::ShortLow24:return pageBrowserRow(host,low,pageShortcutApp);
    case PageShortcutRegistration::Base:return pageBrowserRow(host,low,low);
    default:return pageBrowserRow(host,pageShortcutApp,pageType2(pageShortcutApp));
    }
}
static json pageShortcutHelperRow(const PageState& s){
    if(s.native&&pageInitialOverlap(s.initial))return pageBrowserRow(1600u,pageNativeApp,pageNativeApp);
    return pageShortcutRow(1600u,s.helperRegistration);
}
static json pageHeldRow(const PageState& s){
    return s.splitTracker||!s.native?pageShortcutRow(1000u,s.heldRegistration):
        pageBrowserRow(1000u,pageNativeApp,pageNativeApp);
}
static json pageOtherRow(const PageState& s){
    return s.native?pageBrowserRow(1600u,pageOtherNativeApp,pageOtherNativeApp):
        pageBrowserRow(1600u,pageOtherShortcutApp,pageType2(pageOtherShortcutApp));
}
static json pageAliasRow(const PageState& s){
    return s.native?pageBrowserRow(1600u,pageOtherShortcutApp,pageType2(pageOtherShortcutApp)):
        pageBrowserRow(1600u,pageOtherNativeApp,pageOtherNativeApp);
}
static constexpr ULONGLONG pageEdgeWall=116444736100006000ULL;
static constexpr ULONGLONG pageEdgeUnixMs=10000;
static PageState* pageState=nullptr;
static HWND pageForeground(){return pageState->foreground;}
static DWORD pageWindowThread(HWND w,DWORD* pid){
    const auto& s=*pageState;
    *pid=w==s.page?600:w==s.window?s.windowPid:700;
    return w==s.page?21:w==s.window?s.windowThread:23;
}
static bool pageIconic(HWND w){return w==pageState->window&&pageState->iconic;}
static ULONGLONG pageNow(){return pageState->now;}
static void pageWall(FILETIME* result,bool precise){
    auto& s=*pageState;
    ++(precise?s.preciseReads:s.coarseReads);
    const auto sample=static_cast<std::int64_t>(pageEdgeWall)+(static_cast<std::int64_t>(s.now)-100)*10000+
        (precise?s.preciseWallOffset:s.coarseWallOffset);
    result->dwLowDateTime=static_cast<DWORD>(sample);
    result->dwHighDateTime=static_cast<DWORD>(static_cast<ULONGLONG>(sample)>>32);
}
[[maybe_unused]] static void pageCoarseWall(FILETIME* result){pageWall(result,false);}
[[maybe_unused]] static void pagePreciseWall(FILETIME* result){pageWall(result,true);}
static void pageSleep(DWORD ms){
    auto& s=*pageState;
    s.now+=ms;
    if(ms!=100)return;
    ++s.publicationWaits;
    s.pauseBeforeFocus=s.foreground!=s.window;
    if(s.publishesOnWait)s.pending=false;
    if(s.focus==PageChange::DuringPublication)s.foreground=s.foreign;
}
#define GetForegroundWindow pageForeground
#define GetWindowThreadProcessId pageWindowThread
#define IsIconic pageIconic
#define GetTickCount64 pageNow
#define Sleep pageSleep
#define GetSystemTimeAsFileTime pageCoarseWall
#define GetSystemTimePreciseAsFileTime pagePreciseWall
#include "steam_qam_origin.h"
namespace ymcc::screenpads {
#include "page-deadline.inc"
}
#include "page-wait.inc"
#include "page-gesture-wire.inc"
#include "page-script-target.inc"
namespace facts {
using ymcc::steamgamefacts::TrackerScopeProjection;
using ymcc::steamgamefacts::TrackerSnapshot;
using ymcc::steamgamefacts::TrackerStatus;
#include "page-registration-facts.inc"
enum class HostRejection { None, ArgumentsInvalid, RegistrationUnknown, HostBirthMismatch, CommandLineUnavailable };
struct HostInspection {
    struct Lease {bool current()const{return pageState->hold;}};
    Lease* hostLease=nullptr;
    RegistrationFact fact=RegistrationFact::Unknown;
    HostRejection rejection=HostRejection::ArgumentsInvalid;
    std::optional<Arguments> parsedArguments;
    struct Witness {DWORD pid=0;ULONGLONG created=0;};
    Witness hostWitness{};
    std::shared_ptr<const int> olderInstance,otherInstance;
};
template<class Process> static int projectHostInspection(const HostInspection&,const Process&,DWORD){return 0;}
}
using facts::exactGameId;
#include "page-browser-match.inc"
namespace SleepSteamRecovery {
// The projected tracker uses birth FILETIME 9 and the fixed local second
// 14:11:05. Keep the launch bound deterministic on hosts in other zones.
static std::string localSecond(ULONGLONG value){
    if(value<9||value>540000009ULL)return {};
    const auto sec=5+(value-9)/10000000ULL;
    return std::string("2026-12-14 14:11:")+(sec<10?"0":"")+std::to_string(sec);
}
}
#include "page-negative-facts.inc"
enum class HostRowObservationKind { ShapeRejected, RegistrationFiltered, Inspected };
static bool nativeSteamQamSelectionCurrent(const NativeSteamQamOrigin&){return pageState->selected;}
static bool nativeSteamQamMainSurface(HWND window){return window==pageState->page&&pageState->mainSurface;}
struct PageSteamObserver {
    struct Identity { unsigned presence=1;struct {DWORD pid=999;ULONGLONG created=8;} session; };
    std::optional<Identity> identitySnapshot() const {return pageState->mainIdentityRead?std::optional<Identity>{Identity{}}:std::nullopt;}
    bool sameIdentityEpoch(const std::optional<Identity>&) const {return pageState->mainSession;}
};
static const PageSteamObserver g_steamSettingsObserver;
static HWND uniquePresentationWindow(DWORD){return pageState->unique?pageState->window:nullptr;}
static bool presentationWindow(HWND w,DWORD pid,bool allowIconic){
    return w==pageState->window&&pid==pageState->windowPid&&(allowIconic||!pageState->iconic);
}
static bool focusResumeTargetPaused(DWORD){return false;}
namespace ymcc {
static bool requestWindowForegroundAsync(HWND w,const std::function<bool()>& current){
    auto& s=*pageState;
    ++s.focusCalls;
    if(!current()||!s.focusAccepted)return false;
    s.now+=s.focusDelay;
    if(s.landed)s.foreground=w;
    if(s.focus==PageChange::DuringFocus)s.foreground=s.foreign;
    if(s.selection==PageChange::DuringFocus)s.selected=false;
    if(s.thread==PageChange::DuringFocus)++s.windowThread;
    return true;
}
}
struct PageProcess {
    facts::HostInspection::Lease lease;
    bool current()const{return lease.current();}
    struct Steam {DWORD pid=999;ULONGLONG created=8;};
    Steam steamWitness()const{return {};}
    struct Selected {DWORD pid=500;ULONGLONG created=9;std::wstring image=L"game.exe";};
    Selected selectedGameWitness()const{return {};}
    bool registryAccountCurrent()const{return pageState->contact!=33;}
    facts::HostInspection inspectHost(DWORD pid,const facts::TrackerIdentity&,facts::ReportedRegistration reported,bool,bool pinOlder){
        auto& s=*pageState;
        ++s.hostInspections;
        if(pid==1000u){
            if(s.hostCommand==PageHostCommand::Invalid)return {nullptr,facts::RegistrationFact::Unknown,
                facts::HostRejection::ArgumentsInvalid,std::nullopt,{pid,10u}};
            if(s.hostCommand==PageHostCommand::Unreadable||(!s.browserReads&&s.hostCommand!=PageHostCommand::Ready))
                return {nullptr,facts::RegistrationFact::Unknown,facts::HostRejection::CommandLineUnavailable,std::nullopt,{pid,10u}};
            if(s.heldRegistration==PageShortcutRegistration::Base&&s.contact==39)
                return {&lease,facts::RegistrationFact::ReportedAliasBoundToHeldGame,
                    facts::HostRejection::None,std::nullopt,{pid,10u}};
            return {&lease,s.splitTracker?facts::RegistrationFact::NativeTrackerShortcutBrowserBoundToHeldGame:
                facts::RegistrationFact::Exact,facts::HostRejection::None,std::nullopt,
                {pid,s.browserReads&&s.hostCommand==PageHostCommand::NewBirth?11u:10u}};
        }
        if(s.olderNative&&pid==1600u&&s.helperCreated)
            return {nullptr,facts::RegistrationFact::Unknown,facts::HostRejection::HostBirthMismatch,std::nullopt,{pid,s.helperCreated}};
        if((s.initial==PageInitial::SameCardHelper||pageInitialOverlap(s.initial)||s.initial==PageInitial::OldAndOther)&&pid==1600u&&s.helperCreated){
            auto pin=pinOlder?std::make_shared<const int>(0):std::shared_ptr<const int>{};
            if(pin){s.olderPin=pin;++s.olderPinsProduced;}
            return {nullptr,facts::RegistrationFact::Unknown,facts::HostRejection::HostBirthMismatch,std::nullopt,
                {pid,s.helperCreated},std::move(pin)};
        }
        if(s.contact==39&&pid==1600u&&pageInitialOverlap(s.initial)){
            auto pin=pinOlder?std::make_shared<const int>(0):std::shared_ptr<const int>{};
            s.otherPin=pin;
            return {nullptr,facts::RegistrationFact::Unknown,facts::HostRejection::RegistrationUnknown,
                facts::Arguments{501u,999u,reported.gameId},{pid,12u},{},std::move(pin)};
        }
        if(s.browser==PageBrowser::MatchingShortcutHelper&&pid==1600u)return {nullptr,facts::RegistrationFact::Unknown,
            facts::HostRejection::RegistrationUnknown,facts::Arguments{501u,999u,reported.gameId}};
        if(s.alias==PageAlias::Unknown)return {};
        return {nullptr,facts::RegistrationFact::Unknown,facts::HostRejection::RegistrationUnknown,
            facts::Arguments{s.alias==PageAlias::SameGame?500u:501u,s.alias==PageAlias::WrongSteam?998u:999u,
                reported.gameId+(s.alias==PageAlias::WrongId?1u:0u)}};
    }
};
static json steamLiveRequest(DWORD account,const json& request,const std::function<bool()>& admitted,const std::function<bool()>& owner={},
    std::nullptr_t = nullptr,DWORD budget=0){
    auto& s=*pageState;
    if(!budget&&request.value("operation",std::string{})=="menu.inspect"&&request.value("menuGameRead",false)){
        ++s.firstReads;
        s.firstDeadline=ymcc::steamlive::listenersource::operationEnd;
        s.firstHint=request.value("menuGamePublicationHint",json());
        s.probe=s.firstHint.is_object();
        const auto denied=[] {return json{{"ok",false},{"mutated",false}};};
        if(request.value("menu",std::string{})!="quick-access"||!admitted()||(owner&&!owner()))return denied();
        ++s.firstAdmissions;
        s.now+=s.firstReadDelay;
        if(owner&&!owner())return denied();
        return std::move(s.firstReply);
    }
    if(request==json{{"operation","menu.inspect"},{"menu","quick-access"},{"menuGameRead",true}}){
        ++s.browserReads;s.browserBudget=budget;
        if(!admitted()||!owner())return json{{"ok",false},{"mutated",false}};
        if(s.browser==PageBrowser::Busy)return json{{"ok",false},{"mutated",false},{"reason","live-busy"}};
        if(s.browser==PageBrowser::PageTimeout)return json{{"ok",false},{"mutated",false},{"reason","live-read-unavailable"},{"menuReadTimedOut",true}};
        if(s.browser==PageBrowser::NativeTimeout)return json{{"ok",false},{"mutated",false},{"reason","live-ui-read-timeout"}};
        if(s.browser==PageBrowser::Unavailable)return json{{"ok",false},{"mutated",false},{"reason","steam-menu-game-read-unavailable"}};
        if(s.browser==PageBrowser::ReadFailed)return json{{"ok",false},{"mutated",false},{"reason","private/transport/detail"}};
        if(s.browser==PageBrowser::InvalidMutation)return json{{"ok",false},{"mutated",true},{"reason","live-busy"}};
        if(s.browser==PageBrowser::Superseded)s.foreground=s.foreign;
        if(s.browser==PageBrowser::Expired)s.now+=budget;
        if(s.browser==PageBrowser::AccountChanged)++account;
        json rows=json::array();
        switch(s.browser){
        case PageBrowser::Foreign:rows.push_back(pageOtherRow(s));break;
        case PageBrowser::Duplicate:rows={pageHeldRow(s),pageHeldRow(s)};break;
        case PageBrowser::Oversize:for(unsigned i=0;i<17;++i)rows.push_back(pageHeldRow(s));break;
        case PageBrowser::ArrivesBesideOther:rows={pageOtherRow(s),pageHeldRow(s)};break;
        case PageBrowser::ArrivesBesideMalformed:rows={pageHeldRow(s),json::object()};break;
        case PageBrowser::ForeignAliasStays:rows.push_back(pageAliasRow(s));break;
        case PageBrowser::ForeignAliasAndFresh:rows={pageAliasRow(s),pageHeldRow(s)};break;
        case PageBrowser::MatchingShortcutHelper:rows.push_back(pageShortcutHelperRow(s));break;
        case PageBrowser::ArrivesBesideMatchingHelper:rows={pageShortcutHelperRow(s),pageHeldRow(s)};break;
        case PageBrowser::Empty:break;
        default:rows.push_back(pageHeldRow(s));break;
        }
        if(s.hostCommand==PageHostCommand::NewBrowser)rows[0]["browserId"]=1013u;
        if(s.hostCommand==PageHostCommand::NewCard)rows[0]=pageBrowserRow(1000u,pageOtherShortcutApp,pageType2(pageOtherShortcutApp));
        return {{"ok",true},{"mutated",false},{"observedAccount",s.floatRecheckAccount?json(static_cast<double>(account)):json(account)},{"menuGameBrowsers",rows}};
    }
    if(request.value("operation",std::string())!="menu.button"){++s.otherCalls;return json::object();}
    ++s.buttonCalls;
    if(request.value("qamRoute",std::string{})=="steam-main"){
        s.mainRoute="steam-main";
        if(s.mainChange==PageMainChange::ProcessExit&&s.mainProcess)SetEvent(s.mainProcess);
        if(s.mainChange==PageMainChange::SurfaceLost)s.mainSurface=false;
        if(s.mainChange==PageMainChange::SessionChanged)s.mainSession=false;
    }
    s.existingHostWire=request.value("menuGameExistingReceiverOnly",false);
    s.touchFollowupWire=request.contains("qamFollowup");
    s.wire=request.value("qamEdge",json());
    s.olderWire=request.value("menuGameOlderBrowser",json());
    s.otherWire=request.value("menuGameOtherBrowser",json());
    s.backgroundWire=request.value("menuGameBackgroundBrowser",json());
    s.otherPinnedAtDispatch=!s.otherPin.expired();
    s.olderPinnedAtDispatch=!s.olderPin.expired();
    if(s.focus==PageChange::AtDispatch)s.foreground=s.foreign;
    if(s.selection==PageChange::AtDispatch)s.selected=false;
    if(s.thread==PageChange::AtDispatch)++s.windowThread;
    if(!admitted()||!owner())return {{"ok",false},{"mutated",false},{"requestDispatched",false},{"reason","transport-gate-revoked"}};
    if((s.contact==39||s.manualReceipt)&&s.home&&request.contains("homeOverlayEdge")){
        s.wire=request.at("homeOverlayEdge");
        ++s.keys;
        return {{"ok",true},{"keyDelivered",true},{"runtimeAccepted",true},{"before",0},{"menu",1},
            {"menuTarget",{{"buttonDispatch","returned"},{"routing",{{"identity","active-shortcut-overlay-only"}}}}}};
    }
    if(s.contact&&s.contact!=2&&s.contact!=3&&!s.home){
        ++s.keys;
        return {{"ok",true},{"keyDelivered",true},{"runtimeAccepted",s.contact!=5},
            {"before",s.contact==4?2:0},{"menu",s.contact==4?0:2},
            {"menuTarget",{{"buttonDispatch","returned"},{"routing",{{"identity",s.contact==6?
                "exact-gameid-confirmed":"active-shortcut-overlay-only"}}}}}};
    }
    if(s.stopped)return {{"ok",false},{"mutated",false},{"keyDelivered",false},
        {"reason","steam-menu-game-running-unpublished"},{"menuTarget",{{"buttonDispatch","not-invoked"}}}};
    // Model the separate final Steam owner check, not permission from a hint.
    if(s.pending&&!s.splitTracker)return {{"ok",false},{"mutated",false},{"requestDispatched",false},{"reason","publication-still-pending"}};
    ++s.keys;
    return {{"ok",true},{"mutated",true},{"requestDispatched",true}};
}
static json menuNativeMainExercise(PageState& s,NativeSteamQamOrigin::Source source){
    pageState=&s;
    constexpr DWORD account=42;
    const bool mustKeepGame=false;
    NativeSteamQamOrigin ticket{.window=s.page,.windowPid=600u,.windowThread=21u,
        .edgeTime=pageEdgeWall,.edgeTick=100,.steamBirth=8,.source=source};
    if(s.mainProcess)ticket.steamMainProcess=std::shared_ptr<void>(s.mainProcess,&CloseHandle);
    const auto* origin=&ticket;
    const auto allowed=[] {return true;};
    json request={{"operation","menu.button"},{"menu","quick-access"}};
    const auto earlyRefusal=[](const char* reason){return json{{"ok",false},{"mutated",false},
        {"requestDispatched",false},{"reason",reason}};};
#include "page-origin.inc"
#include "page-route.inc"
    ++s.otherCalls;
    return earlyRefusal("unexpected-fallback");
}
namespace GameSteamContext { constexpr ULONGLONG consumerWaitCapMs=750; }
static constexpr ULONGLONG recoveryEpoch=1,rules=2,power=3;
static const char* steamOriginalRecoveryRunningLost(DWORD pid,ULONGLONG birth,DWORD steam,ULONGLONG steamBirth,
    const std::string& id,unsigned app,ULONGLONG config,ULONGLONG rule,ULONGLONG generation,ULONGLONG edge){
    ++pageState->wakeHints;
    if(pid==500&&birth==9&&steam==999&&steamBirth==8&&app==pageShortcutApp&&id==std::to_string(pageType2(app))&&
       config==1&&rule==2&&generation==3)pageState->wakeEdge=edge;
    if(pageState->contact>=28&&pageState->contact<=34)return "wake-not-admitted";
    if(pageState->contact==35)return "binding-refused";
    return pageState->contact&&pageState->contact!=7?"no-deferred-wake":"fixture-observation-only";
}
namespace SleepSteamRecovery {
struct Instance {DWORD pid;ULONGLONG created;DWORD account=42;};
struct Game {DWORD pid;ULONGLONG created;std::wstring path;};
static Instance session(){return {999,8,pageState->contact==30?43u:42u};}
struct Capture {
    bool request=true,selectedProcess=true;
    ULONGLONG configEpoch=1;
    Instance client{999,8};Game game{500,9,L"game.exe"};
    json targetSelection={{"jointBindingVerified",true},{"sharedCandidateMatched",true}};
};
static Capture capturedFor(ULONGLONG){
    Capture original;
    if(pageState->contact>=28&&pageState->contact!=34)original.request=false;
    if(pageState->contact==8)++original.game.created;
    if(pageState->contact==9)++original.client.created;
    if(pageState->contact==10)++original.client.account;
    if(pageState->contact==11)original.targetSelection["sharedCandidateMatched"]=false;
    return original;
}
using ymcc::sleepsteam::flag;
static bool originalTargetCurrent(const Capture&){return pageState->contact!=12;}
static bool sameSession(const Instance&){return pageState->contact!=13;}
static bool nativePrimaryAllowsOriginal(const Instance&,const Game&,DWORD app,bool verified,
    const std::function<bool()>& current,bool held){
    return pageState->contact!=14&&pageState->contact!=31&&app==pageShortcutApp&&current()&&verified&&held;
}
static json liveRequest(const Instance&,const json& request,const std::function<bool()>& admit,
    std::nullptr_t,std::nullptr_t,const std::function<bool()>& current){
    if(!current()||!admit())return {{"ok",false}};
    if(request.at("operation")=="sleep.reconcile"&&request.at("appids")==json::array({pageShortcutApp})&&
       request.at("contactRecovery")==true&&request.at("manualCardRefresh")==true&&
       request.value("steamButtonRefresh",false)==pageState->home&&request.at("contactProof").at("pid")==500&&
       request.at("contactProof").at("created")=="9"&&request.at("contactProof").at("power")=="3")++pageState->refreshes;
    json contact={{"requested",true},{"proofAccepted",true},{"accepted",pageState->contact!=15}};
    if(pageState->contact==18)contact.erase("requested");
    if(pageState->contact==19)contact["proofAccepted"]=false;
    if(pageState->contact==20)contact["accepted"]=1;
    if(pageState->contact==21)contact=nullptr;
    json card={{"appid",pageShortcutApp},{"appType",0x40000000},{"gameidString",std::to_string(pageType2(pageShortcutApp))},
        {"overviewAvailable",true},{"localDisplayStatus",4},{"localRunning",true},{"inRunningList",true}};
    if(pageState->contact==22||pageState->contact==37)card["localDisplayStatus"]=1;
    if(pageState->contact==38){
        card["localDisplayStatus"]=11;card["localRunning"]=false;card["inRunningList"]=false;
    }
    if(pageState->contact==23)card["gameidString"]=std::to_string(pageShortcutApp);
    if(pageState->contact==24)card["inRunningList"]=false;
    if(pageState->contact==25)card["runningAliasMismatch"]=true;
    json after={{"overviews",json::array({card})}};
    if(pageState->contact==26)after=nullptr;
    if(pageState->contact==27)after["overviews"].push_back(card);
    if(const auto kind=pageState->manualReceipt){
        if(kind==3)contact["proofAccepted"]=false;
        contact["accepted"]=false;
        json contract={{"overviewRefresh",kind==2?"coalesced":kind==4?"timeout":"complete"},{"overviewTarget","local-11"}};
        if(kind==5)contract=nullptr;
        if(kind==6)card["appid"]=730u;
        card["localDisplayStatus"]=11;card["localRunning"]=false;card["inRunningList"]=false;
        return {{"ok",false},{"reason","steam-contact-rescope-not-confirmed"},{"mutated",kind!=2},
            {"contactRecovery",contact},{"rescopeContract",contract},{"after",{{"overviews",json::array({card})}}}};
    }
    return {{"ok",true},{"runtimeAccepted",true},{"contactRecovery",contact},{"after",after}};
}
}
static bool sleepSteamRecoveryAllows(ULONGLONG generation,ULONGLONG config){
    return generation==3&&config==1&&pageState->contact!=32;
}
static bool sharedSleepWakeClassified(ULONGLONG generation){return generation==3&&pageState->contact!=29;}
enum class PowerLifecycle { Ready };
static const std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static bool sleepSteamWakeOperationAllows(ULONGLONG generation,ULONGLONG config){
    return pageState->contact!=16&&generation==3&&config==1;
}
namespace SleepRecoveryAuto {
[[maybe_unused]] static void noteManualContact(ULONGLONG generation,ULONGLONG epoch,DWORD app,DWORD pid,ULONGLONG born){
    if(generation==3&&epoch==1&&app==pageShortcutApp&&pid==500&&born==9)++pageState->manualNotes;
    else pageState->manualNotes+=100;
}
}
#include "page-contact-refresh.inc"
static json menuNativePageExercise(PageState& s,NativeSteamQamOrigin::Source source){
    pageState=&s;
    const struct {DWORD pid=500;ULONGLONG created=9;} game;
    facts::TrackerIdentity tracker{s.native?pageNativeApp:pageShortcutApp,s.native?pageNativeApp:pageType2(pageShortcutApp)};
    const NativeSteamQamOrigin ticket{.window=s.foreground,.windowPid=source==NativeSteamQamOrigin::Source::Foreground?500u:600u,
        .windowThread=source==NativeSteamQamOrigin::Source::Foreground?22u:21u,.gamePid=game.pid,.edgeTime=pageEdgeWall+(s.edgeTick-100)*10000,.edgeTick=s.edgeTick,
        .gameBirth=game.created,.source=source,.pageQuickAccessTick=s.gesture?s.edgeTick:0u};
    const auto* origin=s.home?nullptr:&ticket;
    const auto coldDeadline=s.skipDeadline?0:s.edgeTick+GameSteamContext::consumerWaitCapMs;
    DWORD account=42;json request={{"operation","menu.button"},{"menu",s.home?"main":"quick-access"}};
    if(s.negativeProof!=PageNegative::NoProof)request["qamFollowup"]={{"fixture",true}};
    json presentation;
    PageProcess lease;auto* process=&lease;
    const auto pureCurrent=[] {return true;};
    const std::function<bool()> allowed=[&]{return s.admit;};
    json publication;
    struct DiagnosticReadback {
        PageState& state;
        const json& publication;
        ~DiagnosticReadback(){
            const auto field=publication.find("browserRecheckExcludedForeignRows");
            state.foreignRecheckDiagnosticPresent=field!=publication.end();
            if(state.foreignRecheckDiagnosticPresent)state.foreignRecheckDiagnostic=*field;
        }
    } diagnosticReadback{s,publication};
    const auto refused=[&](const char* reason,const char* stage=nullptr){
        json result={{"ok",false},{"mutated",false},{"requestDispatched",false},{"reason",reason}};
        if(stage)result["stage"]=stage;
        if(publication.contains("browserRecheckFailure"))result["browserRecheckFailure"]=publication["browserRecheckFailure"];
        return result;
    };
    const auto cancelled=[&]{return refused("steam-menu-game-context-changed");};
    const auto earlyRefusal=refused;
    const auto fallback=[&]{++s.otherCalls;return refused("unexpected-fallback");};
    const auto& original=fallback;
    const auto finishWithContext=[&](json result){result["presentation"]=presentation;return result;};
#include "page-origin.inc"
    if(!actionCurrent())return cancelled();
    using NativeOnePidResult=PageState::Scan;
    const auto scan=s.foregroundScan;
    if(s.foregroundLeavesDuringScan)s.foreground=s.foreign;
    const auto targetCurrent=originCurrent;
#include "page-scan-verdict.inc"
    // Simulate the already qualified shared single-PID scan. Even an explicit
    // or whitelisted positive scan result must pass the actual target veto.
    const struct {std::wstring_view path;DWORD pid;ULONGLONG processCreated;} selected{s.image,game.pid,s.selectedBirth};
#include "page-held-target.inc"
    const bool negative=s.negative;
    using namespace ymcc::steamgamefacts;
    auto parsed=std::make_shared<TrackerParsedSource>();
    parsed->sourceRevision=1;
    parsed->processLifetime.inventory.complete=parsed->runningList.inventory.complete=true;
    if(s.loggedPath.empty()&&s.negativeProof==PageNegative::SelectedPid)parsed->runningList.inventory.members.push_back({730u,game.pid});
    const auto status=s.negativeProof==PageNegative::Removed?TrackerStatus::ParserRemoved:
        s.negativeProof==PageNegative::Ambiguous?TrackerStatus::ParserAmbiguous:TrackerStatus::ParserUnknown;
    TrackerKey observationKey{};
    if(!s.loggedPath.empty()){
        // Use the real two-scope parser, with an outer Steam quote and arguments.
        // Only a missed binding may exercise the existing-receiver route.
        const auto app=s.pathWrongCard?pageOtherNativeApp:s.native?pageNativeApp:pageShortcutApp;
        const std::uint64_t full=s.pathWrongCard||s.native?app:pageType2(app);
        observationKey.observation.selectedGame={game.pid,game.created,std::wstring(s.image)};
        const auto count=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,s.image.data(),static_cast<int>(s.image.size()),nullptr,0,nullptr,nullptr);
        std::string exe(count,'\0');
        if(!count||!WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,s.image.data(),static_cast<int>(s.image.size()),exe.data(),count,nullptr,nullptr))
            return refused("fixture-invalid-target");
        const auto add=[&](std::uint64_t id,const std::string& image){
            return (s.delayedChildAt.empty()?std::string(s.pathStale?"[2026-12-14 14:11:02] ":"[2026-12-14 14:11:05] "):
                "["+s.delayedChildAt+"] ")+
                "AppID "+std::to_string(id)+" adding PID 500 as a tracked process \"\""+image+"\" -steam -lang zh\"\r\n";
        };
        auto bytes=add(full,s.loggedPath);
        if(!s.launcherPath.empty()){
            const auto launcher=[&](unsigned pid){
                return "[2026-12-14 14:11:05] AppID "+std::to_string(full)+" adding PID "+std::to_string(pid)+
                    " as a tracked process \"\""+s.launcherPath+"\"\"\r\n";
            };
            bytes=s.lateLauncher?bytes+launcher(501):launcher(501)+bytes;
            if(s.duplicateLauncher)bytes=launcher(502)+bytes;
        }
        if(s.pathDuplicate)bytes+=add(pageOtherNativeApp,s.loggedPath);
        if(s.pathConflict)bytes+=add(full,"D:\\Else\\game.exe");
        if(s.pathRemoved)bytes+="[2026-12-14 14:11:06] Remove "+std::to_string(full)+" from running list\r\n";
        const auto scopes=ymcc::sleepsteam::trackedSourceScopesImpl(ymcc::sleepsteam::TrackerTextLines(bytes),
            game.pid,exe,"2026-12-14 14:11:03","2026-12-14 14:11:08");
        for(unsigned i=0;i<2;++i){
            auto& scope=i?parsed->processLifetime:parsed->runningList;
            scope.inventory.sourceRevision=scope.binding.sourceRevision=parsed->sourceRevision;
            scope.inventory.complete=scopes.inventories[i].complete;
            scope.binding.status=scopes.bindings[i].status;
            if(scope.binding.status!="unknown")return refused("fixture-promoted-mismatched-path");
            for(const auto& row:scopes.inventories[i].rows)
                scope.inventory.members.push_back({row.appid,row.pid,row.gameIdRaw,row.fullGameId,row.fullGameIdKnown,
                    row.path,row.at,row.sourceLine,row.identityConflict});
        }
    }else if(s.negativeProof>=PageNegative::Relative){
        observationKey.observation.selectedGame={game.pid,game.created,L"D:\\Game\\bin\\bg3_dx11.exe"};
        const auto app=s.negativeProof==PageNegative::RelativeOtherApp?pageOtherNativeApp:pageNativeApp;
        for(auto scope:{&parsed->processLifetime,&parsed->runningList}){
            if(scope==&parsed->runningList&&s.negativeProof==PageNegative::RelativeMissingScope)continue;
            scope->inventory.members.push_back({app,501,std::to_string(app),app,true,
                s.negativeProof==PageNegative::RelativeWrongRoot?"D:\\Other\\Launcher\\LariLauncher.exe":"d:\\Game\\Launcher\\LariLauncher.exe","2026-12-14 14:11:00",1});
            scope->inventory.members.push_back({app,game.pid,std::to_string(app),app,true,"..\\bin\\bg3_dx11.exe",
                s.negativeProof==PageNegative::RelativeStale?"2026-12-14 14:11:01":"2026-12-14 14:11:05",2,s.negativeProof==PageNegative::RelativeConflict});
        }
        auto& running=parsed->runningList.inventory.members;
        if(s.negativeProof==PageNegative::RelativeDifferentChild)running.back().path="..\\bin\\bg3.exe";
        if(s.negativeProof==PageNegative::RelativeDifferentRoot)running.front().path="D:\\Else\\Launcher\\LariLauncher.exe";
        if(s.negativeProof==PageNegative::RelativeDuplicateLauncher){
            auto duplicate=running.front();duplicate.pid=502;running.push_back(duplicate);
        }
    }
    const TrackerSnapshot observed(status,observationKey,TrackerSourceObservation{.sourceRevision=s.negativeProof==PageNegative::WrongRevision?2u:1u,
        .metadataComplete=s.negativeProof!=PageNegative::NoProof&&s.negativeProof!=PageNegative::Incomplete},
        {},false,0,0,false,0,{},"2026-12-14 14:11:03","2026-12-14 14:11:08",parsed);
    const struct {const TrackerSnapshot* observation;} association{&observed};
    [[maybe_unused]] const bool freshAssociation=s.freshAssociation;
    bool publicationPaused=false;
    json initialRows=s.browser==PageBrowser::Ready||s.hostCommand!=PageHostCommand::Ready?json::array({pageHeldRow(s)}):json::array();
    switch(s.initial){
    case PageInitial::Other:initialRows=json::array({pageOtherRow(s)});break;
    case PageInitial::PossibleAlias:initialRows=json::array({pageAliasRow(s)});break;
    case PageInitial::Malformed:{auto row=pageOtherRow(s);row["hostPid"]=false;initialRows=json::array({std::move(row)});break;}
    case PageInitial::HeldAndOther:initialRows=json::array({pageOtherRow(s),pageHeldRow(s)});break;
    case PageInitial::HeldAndMalformed:initialRows=json::array({pageHeldRow(s),json::object()});break;
    case PageInitial::HeldDuplicate:initialRows=json::array({pageHeldRow(s),pageHeldRow(s)});break;
    case PageInitial::SameCardHelper:initialRows=json::array({pageShortcutHelperRow(s)});break;
    case PageInitial::HelperAndMalformed:initialRows=json::array({pageShortcutHelperRow(s),json::object()});break;
    case PageInitial::OldAndHeld:initialRows=json::array({pageShortcutHelperRow(s),pageHeldRow(s)});break;
    case PageInitial::HeldAndOld:initialRows=json::array({pageHeldRow(s),pageShortcutHelperRow(s)});break;
    case PageInitial::OldAndOther:initialRows=json::array({pageShortcutHelperRow(s),pageBrowserRow(1700u,pageOtherShortcutApp,pageType2(pageOtherShortcutApp))});break;
    default:break;
    }
    if(s.olderNative)initialRows=json::array({pageAliasRow(s),pageHeldRow(s)});
    if(s.matchingCardHelper){
        initialRows=json::array({pageShortcutHelperRow(s)});
        s.negativeBrowserRows=initialRows;
    }
    if(s.negativeProof==PageNegative::Missing&&s.browser==PageBrowser::Empty)initialRows=json::array();
    auto& initialReply=s.firstReply;
    initialReply={{"ok",true},{"mutated",false},{"observedAccount",account},{"menuGameBrowsers",initialRows}};
    if(s.stopped)initialReply["menuGamePublication"]={{"overviewState","complete"},{"runningListed",s.listed},
        {"displayStatus",11u},{"pending",true}};
    if(s.missingOverviewStore||s.unpublishedUi)initialReply["menuGamePublication"]={{"overviewState","missing"},
        {"runningListed",s.unpublishedUi?json(nullptr):json(true)},{"displayStatus",nullptr},{"pending",true}};
    const bool partialOverview=s.partialOverview!=PagePartialOverview::No;
    if(partialOverview)initialReply["menuGamePublication"]={{"overviewState","partial"},
        {"runningListed",s.partialOverview==PagePartialOverview::NotListed?json(false):json(nullptr)},
        {"displayStatus",s.partialOverview==PagePartialOverview::InvalidStatus?json(4u):json(nullptr)},
        {"pending",true}};
    if(s.runningBeforeBrowser)initialReply["menuGamePublication"]={{"overviewState","complete"},
        {"runningListed",true},{"displayStatus",4u},{"pending",false}};
    if(s.emptyRunningList){
        initialReply["menuGamePublication"]["runningListed"]=false;
        initialReply["menuGamePublication"]["runningListEmpty"]=true;
        if(s.browser==PageBrowser::Stopped){
            initialReply["menuGamePublication"]["overviewState"]="complete";
            initialReply["menuGamePublication"]["displayStatus"]=11u;
        }
    }
    if(s.emptyRunningListWithBrowsers){
        initialReply["menuGamePublication"]["runningListed"]=false;
        initialReply["menuGamePublication"]["runningListEmptyWithBrowsers"]=true;
    }
    if(s.statusUnpublished){
        auto& timing=initialReply["menuGamePublication"];
        timing["overviewState"]="complete";
        timing["displayStatus"]=nullptr;
        timing["pending"]=true;
        if(!s.emptyRunningList&&!s.emptyRunningListWithBrowsers&&!s.runningBeforeBrowser)timing["runningListed"]=nullptr;
    }
    if(s.malformedFirstReply==1)initialReply=json::array();
    if(s.malformedFirstReply==2)initialReply["ok"]="true";
    if(s.malformedFirstReply==3)initialReply["mutated"]=0;
    if(s.malformedFirstReply==4)initialReply["observedAccount"]="42";
    if(s.malformedFirstReply==5)initialReply["observedAccount"]=0x10000002aULL;
    if(s.malformedFirstReply==6)initialReply["observedAccount"]=42.5;
    if(s.malformedFirstReply==11||s.malformedFirstReply==12)
        initialReply={{"ok",false},{"mutated",false},{"reason","live-read-unavailable"},{"menuReadTimedOut",s.malformedFirstReply==11}};
    if(s.malformedFirstReply>=7&&s.malformedFirstReply<=10){
        const char* reasons[]={"live-busy","live-timeout","steam-menu-game-read-unavailable","private-transport-detail"};
        initialReply={{"ok",false},{"mutated",false},{"reason",reasons[s.malformedFirstReply-7]}};
    }
    const auto active=account;
    const struct{DWORD trackerAppId;std::uint64_t fullGameId;} gameRecord{tracker.appid,tracker.fullGameId};
    const auto* trackedGame=&gameRecord;
    struct Row {
        HostRowObservationKind kind=HostRowObservationKind::ShapeRejected;
        std::optional<DWORD> requestedHostPid,browserId,reportedAppid;
        bool acceptedByOriginal=false;
        int inspection=0;
    };
    struct {std::size_t uiRowCount=0,used=0;bool uiReadReturned=false;std::array<Row,16> rows{};} hostSelection;
    const auto current=[&]{return pureCurrent()&&actionCurrent()&&process->current();};
#include "page-first-read.inc"
#include "page-publication.inc"
#include "page-negative.inc"
    if(!s.stopped&&!s.missingOverviewStore&&!s.unpublishedUi&&!partialOverview&&!s.runningBeforeBrowser&&!s.statusUnpublished){
        publicationPending=probePublication&&s.pending;
        publication={{"overviewState",s.browser==PageBrowser::NoEvidence?"missing":"complete"},
            {"runningListed",s.browser==PageBrowser::NoEvidence?json(nullptr):json(s.pending||s.browser!=PageBrowser::Stopped&&s.browser!=PageBrowser::Arrives)},
            {"displayStatus",s.browser==PageBrowser::NoEvidence?json(nullptr):json(s.pending||s.browser==PageBrowser::Stopped?11u:4u)}};
    }
#include "page-gate.inc"
    if(s.initial!=PageInitial::Original||s.missingOverviewStore||s.runningBeforeBrowser){
        s.initialBrowserEvidence={{"rows",initialRows},{"publication",publication},
            {"unrelated",onlyUnrelatedMenuBrowsers(initialRows,tracker,lockedNativeQam)}};
    }
#include "page-host-select.inc"
#include "page-browser-recheck.inc"
    s.locked=lockedNativeQam;
#include "page-no-host.inc"
    if((s.initial==PageInitial::SameCardHelper||pageInitialOverlap(s.initial))&&chosen.value("hostPid",0u)!=1000u)
        return refused("wrong-held-overlay-host");
#include "page-older-wire.inc"
    // Upstream tracker, account, and host facts are held inputs. Only the
    // native route permission, window presentation and final send are exercised.
    if(s.shortcut&&!lockedNativeQam)return refused("shortcut-not-authorized");
#include "page-focus.inc"
    if(publicationPaused!=(s.publicationWaits==1))return refused("publication-receipt-mismatch");
#include "page-edge.inc"
#include "page-existing-wire.inc"
#include "candidate-tail.inc"
}
#undef GetForegroundWindow
#undef GetWindowThreadProcessId
#undef IsIconic
#undef GetTickCount64
#undef Sleep
#undef GetSystemTimeAsFileTime
#undef GetSystemTimePreciseAsFileTime

static void checkFieldRegistrationFacts(json& rows,bool& ok){
    const char* const inputs[]={
#include "page-registration-field.inc"
    };
    const auto native=json::parse(inputs[0]),ds2=json::parse(inputs[1]);
    const auto& tracker=native.at("tracker");
    const auto& browser=native.at("browser");
    const auto& ghost=native.at("nativeBrowserWithShortcutHost");
    const auto& strand=ds2.at("profiles").at("win5");
    const auto num=[](const json& j,const char* key){return std::stoull(j.at(key).get<std::string>());};
    const DWORD steam=native.at("steam").at("pid").get<DWORD>();
    using Fact=facts::RegistrationFact;
    struct Field {
        const char* name;
        facts::TrackerIdentity tracker;
        facts::ReportedRegistration browser;
        facts::Arguments host;
        Fact expected;
        bool withoutLockCandidate;
        Fact withoutLockFact;
    };
    const Field field[]={
        {"field-metal-gear-native-tracker-shortcut-browser",
            {tracker.at("appid").get<std::uint32_t>(),num(tracker,"gameid64")},
            {browser.at("appid").get<std::uint32_t>(),num(browser,"gameid64")},
            {tracker.at("gamePid").get<DWORD>(),steam,num(browser,"gameid64")},
            Fact::NativeTrackerShortcutBrowserBoundToHeldGame,false,Fact::Unknown},
        {"field-onimusha-native-browser-shortcut-host",
            {ghost.at("appid").get<std::uint32_t>(),num(ghost,"gameid64")},
            {ghost.at("appid").get<std::uint32_t>(),num(ghost,"gameid64")},
            {ghost.at("gamePid").get<DWORD>(),steam,num(ghost,"hostGameid64")},
            Fact::NativeBrowserShortcutHostBoundToHeldGame,true,Fact::Unknown},
        {"field-ds2-full-tracker-and-host-base-browser",
            {strand.at("originalAppId").get<std::uint32_t>(),num(strand,"originalGameId64")},
            {strand.at("registeredAppId").get<std::uint32_t>(),num(strand,"registeredGameId64")},
            {strand.at("gamePid").get<DWORD>(),strand.at("steamPid").get<DWORD>(),num(strand,"originalGameId64")},
            Fact::CanonicalFullIdReportedBaseBoundToHeldGame,true,Fact::CanonicalFullIdReportedBaseBoundToHeldGame},
    };
    for(const auto& row:field){
        const auto run=[&](const char* suffix,bool locked,DWORD gamePid,DWORD steamPid,bool expectedCandidate,Fact expected){
            const bool nativeLock=locked&&facts::nativeTrackerIdentity(row.tracker);
            const bool candidate=menuRegistrationCandidate(row.tracker,nativeLock,row.browser.appid,row.browser.gameId);
            const auto fact=facts::registrationFact(row.host,gamePid,steamPid,row.tracker,row.browser,nativeLock);
            const bool pass=candidate==expectedCandidate&&fact==expected;
            rows.push_back({{"name",std::string(row.name)+suffix},{"ok",pass},{"fieldRegistration",true},
                {"nativeLock",nativeLock},{"candidate",candidate},{"fact",static_cast<unsigned>(fact)},
                {"expectedCandidate",expectedCandidate},{"expectedFact",static_cast<unsigned>(expected)}});
            ok&=pass;
        };
        run("-qualified",true,row.host.gamePid,row.host.steamPid,true,row.expected);
        run("-without-native-qam-proof",false,row.host.gamePid,row.host.steamPid,row.withoutLockCandidate,row.withoutLockFact);
        run("-wrong-game-pid",true,row.host.gamePid+1,row.host.steamPid,true,Fact::Unknown);
        run("-wrong-steam-pid",true,row.host.gamePid,row.host.steamPid+1,true,Fact::Unknown);
    }
}

static int menuNativePageFixture(int argc,char**argv){
    if(argc!=5||std::string(argv[2])!="--menu-popup-continuation"||std::string(argv[3])!="--case"||std::string(argv[4])!="page-held-shortcut")return 2;
    const HANDLE output=CreateFileA(argv[1],GENERIC_WRITE,0,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL,nullptr);
    if(output==INVALID_HANDLE_VALUE)return 2;
    struct Owner{HANDLE h;~Owner(){::CloseHandle(h);}} owner{output};
    using Source=NativeSteamQamOrigin::Source;
    json rows=json::array();bool ok=true;
    for(unsigned variant=1;variant<=27;++variant){
        PageState s;s.home=variant==3||(variant>=22&&variant%2==0);s.native=false;s.shortcut=false;s.stopped=true;
        s.contact=variant;s.foreground=s.window;s.edgeTick=s.now=variant==17?150001:variant*10000;
        const auto result=menuNativePageExercise(s,Source::Foreground);
        const auto target=result.value("menuTarget",json::object());
        const bool send=variant<=3||variant==15||variant>=18;
        const bool pass=s.firstReads==1&&s.buttonCalls==1&&s.keys==unsigned(variant!=2&&!s.home)&&
            s.refreshes==unsigned(send)&&(target.value("cardRefresh","")=="running-confirmed")==(variant<=3)&&
            ((variant!=15&&variant<18)||target.value("cardRefresh","")=="not-confirmed")&&
            (variant!=17||target.value("cardRefresh","")=="coalesced")&&
            (variant<4||variant>6||!s.wakeHints);
        rows.push_back({{"name","win5-contact-"+std::to_string(variant)},{"ok",pass},{"keys",s.keys},
            {"refreshes",s.refreshes},{"result",result}});
        ok=ok&&pass;
    }
    // Win5 075209: an intervening QAM or Guide read moves only the
    // coalescing clock; it cannot mark the card recovered or replay the key.
    for(bool home:{false,true})for(unsigned variant=1;variant<=7;++variant){
        PageState s;s.home=home;s.native=false;s.shortcut=false;s.stopped=true;s.foreground=s.window;
        s.contact=variant==7?39:1;s.manualReceipt=variant;s.edgeTick=s.now=3000000+variant*10000+home*100000;
        const auto result=menuNativePageExercise(s,Source::Foreground);
        const auto target=result.value("menuTarget",json::object());
        const bool pass=s.buttonCalls==1&&s.keys==1&&s.refreshes==1&&s.manualNotes==unsigned(variant==1)&&
            target.value("cardRefresh","")=="not-confirmed"&&
            (variant!=1||target.value("cardOverview","")=="complete-local-11")&&
            (variant!=2||target.value("cardOverview","")=="coalesced");
        rows.push_back({{"name",std::string("win5-075209-")+(home?"home-":"qam-")+std::to_string(variant)},
            {"ok",pass},{"hints",s.manualNotes},{"refreshes",s.refreshes},{"result",result}});ok=ok&&pass;
    }
    for(bool home:{false,true})for(unsigned variant=0;variant<6;++variant){
        PageState s;s.home=home;s.native=false;s.shortcut=false;s.stopped=true;s.foreground=s.window;
        s.browser=PageBrowser::Empty;
        s.contact=variant==1?7:variant==2?8:variant==3?22:1;
        s.edgeTick=s.now=(home?500000:400000)+variant*10000;
        if(variant==4)s.listed=true;
        if(variant==5)s.firstReadDelay=ymcc::screenpads::kMenuSignalMaxMs+1;
        const auto result=menuNativePageExercise(s,Source::Foreground);
        const auto refresh=result.value("menuTarget",json::object()).value("cardRefresh","");
        const auto expected=variant==0?"running-confirmed":variant==2?"capture-mismatch":variant==3?"not-confirmed":"";
        const bool pass=s.firstReads==1&&!s.buttonCalls&&!s.keys&&!s.focusCalls&&s.otherCalls==unsigned(home)&&
            s.refreshes==unsigned(variant==0||variant==3)&&refresh==expected&&
            s.wakeHints==unsigned(variant<4)&&!result.value("ok",false);
        rows.push_back({{"name",std::string(home?"home":"qam")+"-no-host-contact-"+std::to_string(variant)},
            {"ok",pass},{"hints",s.wakeHints},{"refreshes",s.refreshes},{"result",result}});
        ok=ok&&pass;
    }
    for(bool home:{false,true})for(bool old:{false,true})for(bool stopped:{false,true}){
        PageState s;s.home=home;s.native=false;s.shortcut=false;s.foreground=s.window;
        s.stopped=stopped;s.runningBeforeBrowser=!stopped;s.initial=PageInitial::HeldAndOld;
        s.helperCreated=old?8:0;s.alias=PageAlias::Foreign;s.contact=39;s.edgeTick=s.now=2680000;
        const auto result=menuNativePageExercise(s,Source::Foreground);
        const bool pass=s.keys==1&&s.firstReads==1&&s.hostInspections==2&&
            (old?s.olderPinnedAtDispatch&&s.olderWire.value("hostPid",0u)==1600u&&s.otherWire.is_null():
                s.otherPinnedAtDispatch&&s.otherPin.expired()&&s.otherWire==json{{"hostPid",1600u},{"browserId",1612u},{"gamePid",501u}}&&s.olderWire.is_null());
        rows.push_back({{"name",std::string("rog-two-instances-")+(home?"home":"qam")+(old?"-older":"-foreign")+(stopped?"-stopped":"-running")},
            {"ok",pass},{"keys",s.keys},{"inspections",s.hostInspections},{"older",s.olderWire},{"other",s.otherWire},{"result",result}});
        ok=ok&&pass;
    }
    // The sole registered base host may receive a stopped shortcut Home edge.
    // Keep the original deadline; never extend the privilege to a second row.
    for(bool extra:{false,true})for(const auto delay:{250u,3100u}){
        PageState s;s.home=true;s.native=false;s.shortcut=false;s.stopped=true;s.foreground=s.window;
        s.heldRegistration=PageShortcutRegistration::Base;s.contact=39;s.firstReadDelay=delay;
        s.edgeTick=s.now=2750000+delay*10+(extra?40000:0);
        if(extra){s.initial=PageInitial::HeldAndOther;s.alias=PageAlias::Foreign;}
        const auto result=menuNativePageExercise(s,Source::Foreground);
        const bool send=!extra&&delay<3000;
        const bool pass=s.keys==unsigned(send)&&(!send||(
            s.wire.at("deadline").get<ULONGLONG>()-s.wire.at("issuedAt").get<ULONGLONG>()<=3000-delay&&
            s.wakeHints==1&&s.refreshes==1&&result.value("keyDelivered",false)));
        rows.push_back({{"name",std::string("win5-base-home-")+(extra?"extra-":"held-")+std::to_string(delay)},
            {"ok",pass},{"keys",s.keys},{"wire",s.wire},{"refreshes",s.refreshes},{"result",result}});
        ok=ok&&pass;
    }
    // Win5 02:15: the other AppID belongs to an older Steam game, not
    // another copy of this shortcut. Only a verified foreground host is sent.
    for(bool stopped:{true,false})for(bool home:{false,true})for(bool baseId:{false,true})for(const auto birth:{8u,10u}){
        PageState s;s.home=home;s.native=false;s.shortcut=false;s.foreground=s.window;
        s.stopped=stopped;s.runningBeforeBrowser=!stopped;s.olderNative=true;s.helperCreated=birth;s.contact=39;
        if(baseId)s.heldRegistration=PageShortcutRegistration::Base;
        s.edgeTick=s.now=2810000+birth*10+home*200+baseId*1000;
        const auto result=menuNativePageExercise(s,Source::Foreground);
        const bool proven=birth==8;
        const bool pass=s.firstReads==1&&s.hostInspections==2&&s.buttonCalls==1&&
            s.backgroundWire.is_object()==proven&&s.otherWire.is_null()&&s.olderWire.is_null()&&
            (!proven||(s.wire.is_object()&&s.keys==1&&s.backgroundWire.at("appid")==pageOtherNativeApp&&
                s.backgroundWire.at("hostPid")==1600u&&s.backgroundWire.at("browserId")==1612u));
        rows.push_back({{"name",std::string("win5-peer-")+(stopped?"":"running-")+(home?"home-":"qam-")+(baseId?"base-":"exact-")+std::to_string(birth)},
            {"ok",pass},{"keys",s.keys},{"wire",s.wire},{"peer",s.backgroundWire},{"result",result}});ok=ok&&pass;
    }
    // ROG 22:31:03: the original inventory was running, but the same host
    // observed status 11 before dispatch. Never require a second press.
    for(bool changeAtDispatch:{false,true})for(const auto delay:{250u,3100u}){
        PageState s;s.home=true;s.native=false;s.shortcut=false;s.stopped=true;s.foreground=s.window;
        s.edgeTick=s.now=2600000+delay*10+(changeAtDispatch?40000:0);s.contact=39;s.firstReadDelay=delay;
        if(changeAtDispatch){s.stopped=false;s.runningBeforeBrowser=true;}
        const auto result=menuNativePageExercise(s,Source::Foreground);
        const auto target=result.value("menuTarget",json::object());
        const bool send=delay<3000;
        const bool pass=s.buttonCalls==unsigned(send)&&s.keys==unsigned(send)&&s.refreshes==unsigned(send)&&
            (!send||(s.wire.at("deadline").get<ULONGLONG>()-s.wire.at("issuedAt").get<ULONGLONG>()<=3000-delay&&
              target.contains("cardRefresh")&&result.value("keyDelivered",false)));
        rows.push_back({{"name",(changeAtDispatch?"rog-home-running-to-stopped-":"rog-home-edge-")+std::to_string(delay)},{"ok",pass},{"keys",s.keys},
            {"wire",s.wire},{"refreshes",s.refreshes},{"result",result}});
        ok=ok&&pass;
    }
    // ROG 195227: no capture, both keys, with or without an overlay.
    for(bool home:{false,true})for(bool empty:{false,true})for(unsigned variant=28;variant<=38;++variant){
        PageState s;s.home=home;s.stopped=true;s.foreground=s.window;s.native=false;s.shortcut=false;
        s.edgeTick=s.now=1000000+(home?400000:0)+(empty?200000:0)+variant*10000;s.contact=variant;
        if(empty)s.browser=PageBrowser::Empty;
        const auto result=menuNativePageExercise(s,Source::Foreground);
        const auto refresh=result.value("menuTarget",json::object()).value("cardRefresh","");
        const bool send=variant==28||variant>=36;
        const bool pass=s.firstReads==1&&s.wakeHints==1&&s.refreshes==unsigned(send)&&
            (refresh=="running-confirmed")==bool(variant==28||variant==36)&&
            (variant<37||refresh=="not-confirmed")&&s.keys==unsigned(!empty&&!home)&&s.buttonCalls==unsigned(!empty);
        rows.push_back({{"name",std::string("rog-live-")+(home?"home-":"qam-")+(empty?"empty-":"held-")+std::to_string(variant)},
            {"ok",pass},{"refreshes",s.refreshes},{"result",result}});
        ok=ok&&pass;
    }
    // Win5: Home follows QAM by 2125 ms. A held Home or alternating keys
    // must not keep spending the priority read after the first press.
    for(bool empty:{false,true}){
        const ULONGLONG start=empty?830000:810000;
        for(const auto& [ms,home,send]:std::array<std::tuple<unsigned,bool,bool>,7>{{
            {0,false,true},{2125,true,true},{2200,true,false},{3474,false,false},
            {5000,false,false},{7124,true,false},{7125,true,true}}}){
            PageState s;s.home=home;s.stopped=true;s.foreground=s.window;s.native=false;s.shortcut=false;
            s.edgeTick=s.now=start+ms;s.contact=15;
            if(empty)s.browser=PageBrowser::Empty;
            const auto result=menuNativePageExercise(s,Source::Foreground);
            const auto target=result.value("menuTarget",json::object());
            const bool pass=s.firstReads==1&&s.wakeHints==1&&s.refreshes==unsigned(send)&&
                target.value("cardRefresh","")==(send?"not-confirmed":"coalesced")&&
                s.keys==unsigned(!empty&&!home)&&s.buttonCalls==unsigned(!empty);
            rows.push_back({{"name",std::string("win5-priority-")+(empty?"empty-":"held-")+std::to_string(ms)},
                {"ok",pass},{"refreshes",s.refreshes},{"result",result}});
            ok=ok&&pass;
        }
    }
    for(bool home:{false,true})for(bool held:{false,true})for(unsigned variant=0;variant<6;++variant){
        PageState s;s.home=home;s.native=variant==1;s.shortcut=false;s.stopped=true;
        s.foreground=s.window;s.browser=held?PageBrowser::Ready:PageBrowser::Empty;
        s.listed=variant==2;
        if(variant==3)s.firstReadDelay=ymcc::screenpads::kMenuSignalMaxMs+1;
        if(variant==4)s.malformedFirstReply=4;
        if(variant==5)s.skipDeadline=true;
        const auto result=menuNativePageExercise(s,Source::Foreground);
        const bool hint=variant==0||(!home&&(variant==5||(held&&variant==2)));
        const bool pass=s.wakeHints==unsigned(hint)&&s.wakeEdge==(hint?s.edgeTick:0)&&
            s.firstReads==1&&!s.keys&&!s.focusCalls&&s.buttonCalls<=1&&
            (!home||(!s.browserReads&&!s.publicationWaits&&s.probe==(variant!=1&&variant!=5)));
        rows.push_back({{"name",std::string(home?"home":"qam")+"-wake-"+(held?"held-":"empty-")+std::to_string(variant)},
            {"ok",pass},{"hints",s.wakeHints},{"edge",s.wakeEdge},{"result",result}});
        ok=ok&&pass;
    }
    const auto homeSelection=[](PageState& s)->json{
        pageState=&s;
        using Source=NativeSteamQamOrigin::Source;
        const NativeSteamQamOrigin* origin=nullptr;
        const bool pageQam=false,negative=false,existingOnly=false,probePublication=false,
            publicationPaused=false,freshAssociation=false;
        const auto pageGestureFresh=[](){return false;};
        const facts::TrackerIdentity receiverConstraint{};
        constexpr DWORD active=42,account=42;
        constexpr ULONGLONG homeEdge=0;
        const struct {DWORD pid=500;ULONGLONG created=9;} game;
        facts::TrackerIdentity tracker{pageNativeApp,pageNativeApp};
        PageProcess lease;auto* process=&lease;
        json request={{"operation","menu.button"},{"menu","main"}},publication;
        json read={{"menuGameBrowsers",s.initial==PageInitial::OldAndHeld?
            json::array({pageShortcutHelperRow(s),pageHeldRow(s)}):json::array({pageHeldRow(s),pageShortcutHelperRow(s)})}};
        struct Observation {
            HostRowObservationKind kind{};
            std::optional<DWORD> requestedHostPid,browserId,reportedAppid;
            int inspection=0;bool acceptedByOriginal=false;
        };
        struct {std::size_t used=0;std::array<Observation,16> rows{};} hostSelection;
        const auto current=[&]{return process->current();};
        const auto cancelled=[](){return json();};
#include "page-gate.inc"
#include "page-host-select.inc"
        if(matches!=1||!host||chosen.value("hostPid",0u)!=1000u||lockedNativeQam)return nullptr;
#include "page-older-wire.inc"
        s.olderPinnedAtDispatch=!s.olderPin.expired();
        return request;
    };
    for(const auto initial:{PageInitial::OldAndHeld,PageInitial::HeldAndOld}){
        PageState s;s.initial=initial;s.helperCreated=8;
        const auto request=homeSelection(s);pageState=nullptr;
        const bool pass=s.hostInspections==2&&s.olderPinnedAtDispatch&&s.olderPin.expired()&&
            request==json{{"operation","menu.button"},{"menu","main"},
                {"menuGameOlderBrowser",{{"hostPid",1600u},{"browserId",1612u},{"hostCreated","8"}}}};
        rows.push_back({{"name",initial==PageInitial::OldAndHeld?"home-launcher-first-wire":"home-game-first-wire"},
            {"ok",pass},{"request",request}});ok=ok&&pass;
    }
    const auto homeGate=[&](const char* name,json request,facts::TrackerIdentity tracker,bool expected){
        const bool pass=nativeHomeButton(request,tracker)==expected;
        rows.push_back({{"name",name},{"ok",pass}});ok=ok&&pass;
    };
    const facts::TrackerIdentity nativeId{292030u,292030u};
    json home={{"operation","menu.button"},{"menu","main"}};
    homeGate("home-exact-native",home,nativeId,true);
    homeGate("home-shortcut",home,{pageShortcutApp,pageType2(pageShortcutApp)},false);
    homeGate("home-wrong-id",home,{292030u,1091500u},false);
    homeGate("home-inspect",{{"operation","menu.inspect"},{"menu","main"}},nativeId,false);
    homeGate("home-quick-access",{{"operation","menu.button"},{"menu","quick-access"}},nativeId,false);
    home["qamRoute"]="game";homeGate("home-rejects-qam-route",home,nativeId,false);
    const auto mainCheck=[&](const char* name,PageState s,Source source,bool lease,unsigned calls,unsigned keys,const char* reason){
        if(lease)s.mainProcess=CreateEventW(nullptr,TRUE,FALSE,nullptr);
        const bool leaseReady=!lease||s.mainProcess;
        const auto result=menuNativeMainExercise(s,source);
        const bool edgeOk=!calls?s.wire.is_null():
            s.wire==json{{"issuedAt",10000+(s.now-100)+s.preciseWallOffset/10000},{"deadline",13000}};
        const bool pass=edgeOk&&leaseReady&&s.mainRoute==(calls?"steam-main":"")&&s.buttonCalls==calls&&s.keys==keys&&
            !s.otherCalls&&!s.firstReads&&!s.browserReads&&!s.focusCalls&&
            result.value("ok",false)==(keys==1)&&result.value("mutated",false)==(keys==1)&&
            result.value("requestDispatched",false)==(keys==1)&&result.value("reason",std::string{})==reason;
        ok&=pass;
        rows.push_back({{"name",name},{"ok",pass},{"buttonCalls",s.buttonCalls},{"keys",s.keys},
            {"otherCalls",s.otherCalls},{"route",s.mainRoute},{"wire",s.wire},{"result",result}});
    };
    mainCheck("steam-main-held-process-sends-once",{},Source::SteamMain,true,1,1,"");
    mainCheck("steam-main-late-queue-preserves-edge",{.now=2881},Source::SteamMain,true,1,1,"");
    mainCheck("ymcc-idle-wall-advance-preserves-edge",{.preciseWallOffset=29000000},Source::YmccIdle,false,1,1,"");
    mainCheck("steam-main-wall-expired-no-transport",{.preciseWallOffset=30010000},Source::SteamMain,true,0,0,"steam-qam-main-edge-expired");
    mainCheck("steam-main-wall-rollback-no-transport",{.preciseWallOffset=-10000},Source::SteamMain,true,0,0,"steam-qam-main-edge-expired");
    mainCheck("steam-main-missing-process-never-sends",{},Source::SteamMain,false,1,0,"transport-gate-revoked");
    mainCheck("steam-main-process-exit-revokes",{.mainChange=PageMainChange::ProcessExit},Source::SteamMain,true,1,0,"transport-gate-revoked");
    mainCheck("steam-main-surface-loss-revokes",{.mainChange=PageMainChange::SurfaceLost},Source::SteamMain,true,1,0,"transport-gate-revoked");
    mainCheck("steam-main-session-change-revokes",{.mainChange=PageMainChange::SessionChanged},Source::SteamMain,true,1,0,"transport-gate-revoked");
    mainCheck("steam-main-foreground-loss-revokes",{.focus=PageChange::AtDispatch},Source::SteamMain,true,1,0,"transport-gate-revoked");
    mainCheck("steam-main-no-session-never-calls-transport",{.mainIdentityRead=false},Source::SteamMain,true,0,0,"steam-qam-main-session-unavailable");
    mainCheck("ymcc-confirmed-idle-does-not-need-main-process",{},Source::YmccIdle,false,1,1,"");
    const auto check=[&](const char* name,PageState s,Source source,bool gate,unsigned focus,unsigned calls,unsigned keys,const char* reason,unsigned waits=0,bool coldProbe=false,bool exactWire=false,unsigned browserReads=0,const char* failure=nullptr,bool pausedBeforeFocus=false){
        if(source==Source::Foreground)s.foreground=s.window;
        const auto result=menuNativePageExercise(s,source);
        const bool initialEvidenceOK=s.missingOverviewStore?
            (s.initialBrowserEvidence.at("rows")==json::array()&&s.initialBrowserEvidence.at("unrelated")==true&&
             s.initialBrowserEvidence.at("publication")==json{{"overviewState","missing"},{"runningListed",true},{"displayStatus",nullptr},{"pending",true}}):
            s.runningBeforeBrowser&&s.statusUnpublished?
            (s.initialBrowserEvidence.at("rows")==json::array({pageHeldRow(s)})&&
             s.initialBrowserEvidence.at("unrelated")==false&&
             s.initialBrowserEvidence.at("publication")==json{{"overviewState","complete"},{"runningListed",true},{"displayStatus",nullptr},{"pending",true}}&&
             s.hostInspections==1+browserReads):
            s.runningBeforeBrowser?(s.initialBrowserEvidence.at("rows")==
                (s.initial==PageInitial::SameCardHelper?json::array({pageShortcutHelperRow(s)}):json::array())&&
             s.initialBrowserEvidence.at("unrelated")==json(s.initial!=PageInitial::SameCardHelper)&&
             s.initialBrowserEvidence.at("publication")==json{{"overviewState","complete"},{"runningListed",true},{"displayStatus",4u},{"pending",false}}&&
             s.hostInspections==(s.initial==PageInitial::SameCardHelper?1u:0u)+(browserReads?
                (s.browser==PageBrowser::Empty?0u:s.browser==PageBrowser::ArrivesBesideMatchingHelper?2u:1u):0u)):(s.initial==PageInitial::Original||
             (s.initialBrowserEvidence.at("rows").is_array()&&s.initialBrowserEvidence.at("unrelated")==json(s.initial==PageInitial::Other)));
        const bool failureRecorded=failure?result.value("browserRecheckFailure",std::string())==failure:!result.contains("browserRecheckFailure");
        const bool initialOverlap=pageInitialOverlap(s.initial);
        const bool overlapEvidenceOK=!initialOverlap||(s.initialBrowserEvidence.at("rows")==
            (s.initial==PageInitial::OldAndHeld?json::array({pageShortcutHelperRow(s),pageHeldRow(s)}):
                json::array({pageHeldRow(s),pageShortcutHelperRow(s)}))&&s.hostInspections==2+s.browserReads);
        const auto heldRow=pageHeldRow(s), helperRow=pageShortcutHelperRow(s);
        const bool expectsPin=(s.initial==PageInitial::SameCardHelper&&s.browser==PageBrowser::ArrivesBesideMatchingHelper&&keys==1)||
            (initialOverlap&&s.helperCreated==8&&source==Source::Foreground&&calls==1&&
             heldRow.at("gameid64")==helperRow.at("gameid64")&&s.heldRegistration!=PageShortcutRegistration::Base);
        json expectedOlder={{"hostPid",1600u},{"browserId",1612u},{"hostCreated","8"}};
        if(heldRow.at("appid")!=helperRow.at("appid"))expectedOlder["registeredAppid"]=helperRow.at("appid");
        const bool olderPinCorrect=s.olderPin.expired()&&s.olderPinnedAtDispatch==expectsPin&&
            (expectsPin?s.olderWire==expectedOlder:s.olderWire.is_null())&&
            (s.initial!=PageInitial::OldAndOther||s.olderPinsProduced==1);
        const bool negativeEvidenceOK=!s.negative||(!s.probe&&s.hostInspections==0&&
            (!s.matchingCardHelper||s.negativeBrowserRows==json::array({pageBrowserRow(1600u,pageShortcutApp,pageType2(pageShortcutApp))})));
        const char* expectedScan=s.foregroundScan==PageState::Scan::Rejected?"rejected":
            s.foregroundScan==PageState::Scan::NameUnavailable?"name-unavailable":"unavailable";
        const bool scanVerdictOK=s.foregroundLeavesDuringScan||s.foregroundScan==PageState::Scan::Ok?
            !result.value("menuTarget",json::object()).contains("foregroundScan"):
            result.value("menuTarget",json::object())==json{{"foregroundScan",expectedScan},{"buttonDispatch","not-invoked"}}&&
            result.value("stage",std::string())=="menu-game-target-selection";
        const bool targetVetoOK=(s.foregroundScan==PageState::Scan::Ok&&!s.foregroundLeavesDuringScan&&std::string_view(reason)!="steam-menu-game-script-target-excluded")||(!s.firstReads&&!s.probe&&s.hostInspections==0&&s.preciseReads==0&&!result.value("mutated",true)&&!result.value("requestDispatched",true));
        const bool diagnosticOK=!std::string_view(name).starts_with("cold-tracked-pending-host-")||
            (browserReads?s.foreignRecheckDiagnosticPresent&&s.foreignRecheckDiagnostic.is_number_unsigned()&&
                s.foreignRecheckDiagnostic==1u:!s.foreignRecheckDiagnosticPresent);
        const bool pass=scanVerdictOK&&diagnosticOK&&targetVetoOK&&negativeEvidenceOK&&failureRecorded&&overlapEvidenceOK&&olderPinCorrect&&s.locked==gate&&s.focusCalls==focus&&s.buttonCalls==calls&&s.keys==keys&&s.otherCalls==0&&
            s.publicationWaits==waits&&s.pauseBeforeFocus==pausedBeforeFocus&&(!coldProbe||s.probe)&&(!calls||s.wire.is_object())&&
            (!exactWire||(s.preciseReads==1&&s.coarseReads==0&&s.wire==json{{"issuedAt",pageEdgeUnixMs},
                {"deadline",pageEdgeUnixMs+ymcc::screenpads::kMenuSignalMaxMs}}))&&
            result.value("ok",false)==(keys==1)&&result.value("requestDispatched",false)==(keys==1)&&result.value("reason",std::string())==reason&&
            s.browserReads==browserReads&&s.browserBudget==(browserReads?250u:0u)&&initialEvidenceOK&&
            (s.alias==PageAlias::Unknown||s.hostInspections==1+unsigned(initialOverlap)+(browserReads?1u:0u)+(s.browser==PageBrowser::ForeignAliasAndFresh?1u:0u));
        ok&=pass;
        rows.push_back({{"name",name},{"ok",pass},{"locked",s.locked},{"focusCalls",s.focusCalls},
            {"buttonCalls",s.buttonCalls},{"keys",s.keys},{"otherCalls",s.otherCalls},{"probe",s.probe},
            {"publicationWaits",s.publicationWaits},{"pauseBeforeFocus",s.pauseBeforeFocus},{"result",result},
            {"browserReads",s.browserReads},{"browserBudget",s.browserBudget},
            {"clockReads",{{"coarse",s.coarseReads},{"precise",s.preciseReads}}},{"wire",s.wire}});
        if(!s.initialBrowserEvidence.is_null())rows.back()["initialBrowserEvidence"]=s.initialBrowserEvidence;
        if(!s.negativeBrowserRows.is_null())rows.back()["negativeBrowserRows"]=s.negativeBrowserRows;
        if(s.initial==PageInitial::SameCardHelper||initialOverlap||s.initial==PageInitial::OldAndOther)rows.back()["olderBrowserProof"]={{"wire",s.olderWire},
            {"pinnedAtDispatch",s.olderPinnedAtDispatch},{"releasedAtReturn",s.olderPin.expired()}};
        if(s.initial==PageInitial::OldAndOther)rows.back()["olderBrowserProof"]["instancesPinnedBeforeDispatch"]=s.olderPinsProduced;
    };
    check("page-presents-then-sends-once",{},Source::YmccGame,true,1,1,1,"");
    check("foreground-still-sends-once",{},Source::Foreground,true,0,1,1,"");
    check("foreground-name-unavailable",{.foregroundScan=PageState::Scan::NameUnavailable},Source::Foreground,false,0,0,0,"steam-menu-game-target-unavailable");
    check("foreground-process-unavailable",{.foregroundScan=PageState::Scan::Unavailable},Source::Foreground,false,0,0,0,"steam-menu-game-target-unavailable");
    check("foreground-changed-overrides-scan",{.foregroundScan=PageState::Scan::Rejected,.foregroundLeavesDuringScan=true},Source::Foreground,false,0,0,0,"steam-menu-game-origin-changed");
    check("9950-foreground-not-game-never-dispatches",{.foregroundScan=PageState::Scan::Rejected},Source::Foreground,false,0,0,0,"steam-menu-game-target-unavailable");
    check("foreground-leaves-during-single-pid-scan",{.foregroundLeavesDuringScan=true},Source::Foreground,false,0,0,0,"steam-menu-game-origin-changed");
    constexpr const char* scriptVeto="steam-menu-game-script-target-excluded";
    check("9950-delayed-bat-real-foreground-sends-once",{.native=false,.shortcut=false,.image=LR"(D:\Probe\QamProbe.exe)"},Source::Foreground,false,0,1,1,"");
    check("9950-delayed-bat-host-foreground-never-dispatches",{.native=false,.shortcut=false,.image=LR"(C:\Windows\System32\cmd.exe)"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-wsf-explicit-page-rejected",{.image=L"D:/Game/Start.WsF"},Source::YmccGame,false,0,0,0,scriptVeto);
    check("script-vbe-foreground-rejected",{.image=L"D:/Game/Start.VBE"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-js-foreground-rejected",{.image=L"D:/Game/Start.JS"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-jse-foreground-rejected",{.image=L"D:/Game/Start.JSE"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-wsf-suffix-before-game-exe",{.native=false,.shortcut=false,.image=L"D:/Game/Start.wsf.exe"},Source::Foreground,false,0,1,1,"");
    check("script-vbs-explicit-page-rejected",{.native=false,.shortcut=false,.image=LR"(D:\Game\Start.VBS)"},Source::YmccGame,false,0,0,0,scriptVeto);
    check("script-bat-explicit-page-rejected",{.native=false,.shortcut=false,.image=LR"(D:\Game\Start.bat)"},Source::YmccGame,false,0,0,0,scriptVeto);
    check("script-ps1-foreground-rejected",{.image=L"D:/Game/Setup.Ps1"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-cmd-foreground-rejected",{.image=L"D:/Game/Setup.cmd"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-wscript-same-card-foreground-rejected",{.native=false,.shortcut=false,.image=LR"(C:\Windows\System32\WSCRIPT.exe)"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-cscript-same-card-foreground-rejected",{.native=false,.shortcut=false,.image=LR"(C:\Windows\System32\cscript.EXE)"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-cmd-host-same-card-page-rejected",{.native=false,.shortcut=false,.image=LR"(C:\Windows\System32\cmd.exe)"},Source::YmccGame,false,0,0,0,scriptVeto);
    check("script-powershell-same-card-overlay-not-a-target",{.native=false,.shortcut=false,.image=LR"(C:\Windows\System32\WindowsPowerShell\v1.0\PowerShell.EXE)"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-pwsh-host-rejected",{.image=L"C:/PowerShell/7/pwsh.exe"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-console-host-rejected",{.image=L"C:/Windows/System32/conhost.exe"},Source::Foreground,false,0,0,0,scriptVeto);
    check("script-named-folder-not-an-image-type",{.native=false,.shortcut=false,.image=LR"(D:\Game\Setup.ps1\Game.EXE)"},Source::Foreground,false,0,1,1,"");
    check("script-suffix-before-game-exe-not-a-script",{.native=false,.shortcut=false,.image=LR"(D:\Game\PowerShell.bat.exe)"},Source::Foreground,false,0,1,1,"");
    check("script-game-pid-reused-before-qualification",{.selectedBirth=10},Source::Foreground,false,0,0,0,"steam-menu-game-origin-instance-changed");
    check("page-exact-registration-still-sends",{.native=false,.shortcut=false},Source::YmccGame,false,1,1,1,"");
    check("ymcc-without-page-gesture",{.gesture=false},Source::YmccGame,false,0,0,0,"shortcut-not-authorized");
    check("page-gesture-expired",{.now=101+ymcc::screenpads::kMenuSignalMaxMs,.shortcut=false},Source::YmccGame,false,0,0,0,"steam-menu-game-context-changed");
    check("multiple-page-windows",{.unique=false},Source::YmccGame,true,0,0,0,"steam-menu-game-page-window-not-unique");
    check("wrong-window-pid",{.windowPid=501},Source::YmccGame,true,0,0,0,"steam-menu-game-page-window-changed");
    check("focus-api-denied",{.focusAccepted=false},Source::YmccGame,true,1,0,0,"steam-menu-game-page-foreground-unconfirmed");
    check("focus-never-lands",{.landed=false},Source::YmccGame,true,1,0,0,"steam-menu-game-page-foreground-unconfirmed");
    check("foreign-focus-during-presentation",{.focus=PageChange::DuringFocus},Source::YmccGame,true,1,0,0,"steam-menu-game-page-foreground-unconfirmed");
    check("selection-revoked-during-presentation",{.selection=PageChange::DuringFocus},Source::YmccGame,true,1,0,0,"steam-menu-game-page-foreground-unconfirmed");
    check("thread-changed-during-presentation",{.thread=PageChange::DuringFocus},Source::YmccGame,true,1,0,0,"steam-menu-game-page-foreground-unconfirmed");
    check("thread-changed-at-dispatch",{.thread=PageChange::AtDispatch},Source::YmccGame,true,1,1,0,"transport-gate-revoked");
    check("foreign-focus-at-dispatch",{.focus=PageChange::AtDispatch},Source::YmccGame,true,1,1,0,"transport-gate-revoked");
    check("cold-page-finishes-publication-after-focus",{.pending=true},Source::YmccGame,true,1,1,1,"",1,true);
    check("cold-page-still-pending-does-not-send-key",{.pending=true,.publishesOnWait=false},Source::YmccGame,true,1,1,0,"publication-still-pending",1,true);
    check("cold-page-cancels-if-focus-leaves-during-publication",{.pending=true,.focus=PageChange::DuringPublication},Source::YmccGame,true,1,0,0,"steam-menu-game-context-changed",1,true);
    check("cold-page-keeps-dispatch-reserve",{.now=ymcc::screenpads::kMenuSignalMaxMs+100-501,.pending=true,.focusDelay=52},Source::YmccGame,true,1,1,0,"publication-still-pending",0,true);
    check("cold-page-split-tracker-does-not-wait-for-wrong-id",{.pending=true,.splitTracker=true},Source::YmccGame,true,1,1,1,"",0,true);
    check("cold-page-failed-focus-does-not-wait",{.focusAccepted=false,.pending=true},Source::YmccGame,true,1,0,0,"steam-menu-game-page-foreground-unconfirmed",0,true);
    check("cold-page-negative-tracker-not-promoted",{.pending=true,.negative=true},Source::YmccGame,false,0,0,0,"steam-menu-game-not-tracked");
    check("cold-page-without-gesture-does-not-wait",{.gesture=false,.pending=true},Source::YmccGame,false,0,0,0,"shortcut-not-authorized");
    check("cold-foreground-keeps-original-publication-wait",{.pending=true},Source::Foreground,true,0,1,1,"",1,true);
    check("cold-foreground-wall-budget-skips-publication-wait",{.pending=true,.publishesOnWait=false,.preciseWallOffset=29500000},Source::Foreground,true,0,1,0,"publication-still-pending",0,true);
    check("fast-foreground-mixed-clock-false-expiry",{.coarseWallOffset=-6000,.preciseWallOffset=2000},Source::Foreground,true,0,1,1,"",0,false,true);
    check("real-wall-rollback-still-refuses",{.coarseWallOffset=-6000,.preciseWallOffset=-6000},Source::Foreground,true,0,0,0,"steam-qam-game-edge-expired");
    check("real-wall-expiry-still-refuses",{.coarseWallOffset=30010000,.preciseWallOffset=30010000},Source::Foreground,true,0,0,0,"steam-qam-game-edge-expired");
    check("monotonic-expiry-still-refuses",{.now=101+ymcc::screenpads::kMenuSignalMaxMs},Source::Foreground,false,0,0,0,"steam-menu-game-context-changed");
    check("cold-empty-late-held-browser",{.pending=true,.browser=PageBrowser::Arrives},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-empty-wall-budget-preserves-dispatch-reserve",{.pending=true,.preciseWallOffset=23010000,.browser=PageBrowser::Arrives},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",0,true);
    check("cold-empty-already-running-late-browser",{.browser=PageBrowser::Arrives},Source::Foreground,true,0,1,1,"",1,true,false,1);
    // Live Type 2 VBS control: complete overview and Running can precede the browser registration.
    check("cold-type2-already-running-late-held-browser",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,.runningBeforeBrowser=true},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-type2-already-running-no-browser",{.native=false,.shortcut=false,.browser=PageBrowser::Empty,.runningBeforeBrowser=true},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-type2-already-running-same-card-helper",{.native=false,.shortcut=false,.browser=PageBrowser::MatchingShortcutHelper,.runningBeforeBrowser=true},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-type2-old-helper-beside-late-held-browser",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideMatchingHelper,.initial=PageInitial::SameCardHelper,.runningBeforeBrowser=true,.helperCreated=8},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-type2-old-helper-only",{.native=false,.shortcut=false,.browser=PageBrowser::MatchingShortcutHelper,.initial=PageInitial::SameCardHelper,.runningBeforeBrowser=true,.helperCreated=8},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-type2-unpublished-old-helper-beside-late-held-browser",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::ArrivesBesideMatchingHelper,.initial=PageInitial::SameCardHelper,.freshAssociation=true,.unpublishedUi=true,.helperCreated=8},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-type2-unpublished-old-helper-only",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::MatchingShortcutHelper,.initial=PageInitial::SameCardHelper,.freshAssociation=true,.unpublishedUi=true,.helperCreated=8},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-type2-unpublished-unconfirmed-helper-blocks-recheck",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::ArrivesBesideMatchingHelper,.initial=PageInitial::SameCardHelper,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",0,true);
    check("cold-type2-unpublished-old-helper-cached-association-blocks-recheck",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::ArrivesBesideMatchingHelper,.initial=PageInitial::SameCardHelper,.unpublishedUi=true,.helperCreated=8},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",0,true);
    check("cold-type2-unpublished-old-helper-page-cannot-take-focus",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::ArrivesBesideMatchingHelper,.initial=PageInitial::SameCardHelper,.freshAssociation=true,.unpublishedUi=true,.helperCreated=8},Source::YmccGame,false,0,0,0,"steam-menu-game-overlay-not-unique",0,true);
    check("cold-type2-unverified-helper-blocks-recheck",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideMatchingHelper,.initial=PageInitial::SameCardHelper,.runningBeforeBrowser=true},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",0,true,false,0);
    check("cold-type2-equal-helper-birth-blocks-recheck",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideMatchingHelper,.initial=PageInitial::SameCardHelper,.runningBeforeBrowser=true,.helperCreated=9},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",0,true,false,0);
    check("native-launcher-before-game",{.shortcut=false,.initial=PageInitial::OldAndHeld,.helperCreated=8},Source::Foreground,true,0,1,1,"");
    check("native-launcher-after-game",{.shortcut=false,.initial=PageInitial::HeldAndOld,.helperCreated=8},Source::Foreground,true,0,1,1,"");
    check("native-equal-birth-no-proof",{.shortcut=false,.initial=PageInitial::HeldAndOld,.helperCreated=9},Source::Foreground,true,0,1,1,"");
    check("first-read-old-helper-before-held-exact",{.native=false,.shortcut=false,.initial=PageInitial::OldAndHeld,.helperCreated=8},Source::Foreground,false,0,1,1,"");
    check("first-read-old-helper-after-held-exact",{.native=false,.shortcut=false,.initial=PageInitial::HeldAndOld,.helperCreated=8},Source::Foreground,false,0,1,1,"");
    using Reg=PageShortcutRegistration;
    check("first-read-old-helper-beside-short-logical",{.native=false,.shortcut=false,.initial=PageInitial::OldAndHeld,.helperCreated=8,.heldRegistration=Reg::ShortLogical,.helperRegistration=Reg::ShortLogical},Source::Foreground,false,0,1,1,"");
    check("first-read-old-helper-beside-short-low24",{.native=false,.shortcut=false,.initial=PageInitial::HeldAndOld,.helperCreated=8,.heldRegistration=Reg::ShortLow24,.helperRegistration=Reg::ShortLow24},Source::Foreground,false,0,1,1,"");
    check("first-read-short-helper-different-appid",{.native=false,.shortcut=false,.initial=PageInitial::OldAndHeld,.helperCreated=8,.heldRegistration=Reg::ShortLogical,.helperRegistration=Reg::ShortLow24},Source::Foreground,false,0,1,1,"");
    check("first-read-short-helper-different-appid-reverse",{.native=false,.shortcut=false,.initial=PageInitial::HeldAndOld,.helperCreated=8,.heldRegistration=Reg::ShortLow24,.helperRegistration=Reg::ShortLogical},Source::Foreground,false,0,1,1,"");
    check("first-read-short-helper-different-gameid-no-proof",{.native=false,.shortcut=false,.initial=PageInitial::OldAndHeld,.helperCreated=8,.heldRegistration=Reg::ShortLogical},Source::Foreground,false,0,1,1,"");
    check("first-read-base-helper-cannot-mint-proof",{.native=false,.shortcut=false,.initial=PageInitial::OldAndHeld,.helperCreated=8,.heldRegistration=Reg::Base,.helperRegistration=Reg::Base},Source::Foreground,false,0,1,1,"");
    check("cold-type2-old-short-helper-beside-late-short-host",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideMatchingHelper,.initial=PageInitial::SameCardHelper,.runningBeforeBrowser=true,.helperCreated=8,.heldRegistration=Reg::ShortLow24,.helperRegistration=Reg::ShortLow24},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("first-read-equal-birth-does-not-mint-proof",{.native=false,.shortcut=false,.initial=PageInitial::OldAndHeld,.helperCreated=9},Source::Foreground,false,0,1,1,"");
    check("first-read-page-cannot-mint-older-proof",{.native=false,.shortcut=false,.initial=PageInitial::OldAndHeld,.helperCreated=8},Source::YmccGame,false,1,1,1,"");
    check("first-read-old-proof-not-carried-into-second-inventory",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,.initial=PageInitial::OldAndOther,.helperCreated=8},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-shortcut-running-store-missing-late-held-browser",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::Arrives,.missingOverviewStore=true},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-shortcut-running-store-missing-late-browser-still-pending",{.native=false,.shortcut=false,.pending=true,.publishesOnWait=false,.browser=PageBrowser::Arrives,.missingOverviewStore=true},Source::Foreground,false,0,1,0,"publication-still-pending",1,true,false,1);
    check("cold-shortcut-running-store-missing-no-browser",{.native=false,.shortcut=false,.browser=PageBrowser::Empty,.missingOverviewStore=true},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-shortcut-running-store-missing-foreign-browser",{.native=false,.shortcut=false,.browser=PageBrowser::Foreign,.missingOverviewStore=true},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-shortcut-running-store-missing-focus-left",{.native=false,.shortcut=false,.browser=PageBrowser::Superseded,.missingOverviewStore=true},Source::Foreground,false,0,0,0,"steam-menu-game-context-changed",1,true,false,1);
    check("cold-native-running-store-missing-late-held-browser",{.pending=true,.browser=PageBrowser::Arrives,.missingOverviewStore=true},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-native-running-store-missing-page-late-held-browser",{.pending=true,.browser=PageBrowser::Arrives,.missingOverviewStore=true},Source::YmccGame,true,1,1,1,"",1,true,false,1,nullptr,true);
    check("cold-native-running-store-missing-foreign-browser",{.pending=true,.browser=PageBrowser::Foreign,.missingOverviewStore=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-native-running-store-missing-late-browser-still-pending",{.pending=true,.publishesOnWait=false,.browser=PageBrowser::Arrives,.missingOverviewStore=true},Source::Foreground,true,0,1,0,"publication-still-pending",1,true,false,1);
    check("cold-native-running-store-missing-focus-left",{.browser=PageBrowser::Superseded,.missingOverviewStore=true},Source::Foreground,false,0,0,0,"steam-menu-game-context-changed",1,true,false,1);
    check("cold-fresh-native-ui-unpublished-then-ready",{.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-fresh-type2-ui-unpublished-then-ready",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-fresh-ui-unpublished-stays-empty",{.pending=true,.browser=PageBrowser::Empty,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-fresh-ui-unpublished-final-owner-still-pending",{.pending=true,.publishesOnWait=false,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,true,0,1,0,"publication-still-pending",1,true,false,1);
    check("cold-fresh-ui-unpublished-foreign-host",{.pending=true,.browser=PageBrowser::Foreign,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-fresh-ui-unpublished-foreground-changed",{.pending=true,.focus=PageChange::DuringPublication,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,false,0,0,0,"steam-menu-game-context-changed",1,true);
    check("cold-cached-association-not-enough-for-unpublished-ui",{.pending=true,.browser=PageBrowser::Arrives,.unpublishedUi=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-fresh-ui-unpublished-page-does-not-take-focus",{.pending=true,.browser=PageBrowser::Empty,.freshAssociation=true,.unpublishedUi=true},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1,nullptr,true);
    check("cold-fresh-native-ui-unpublished-page-found-host",{.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true},Source::YmccGame,true,1,1,1,"",1,true,false,1,nullptr,true);
    check("cold-fresh-type2-ui-unpublished-page-found-host",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true},Source::YmccGame,false,1,1,1,"",1,true,false,1,nullptr,true);
    check("cold-fresh-page-partial-overview-known-not-listed",{.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.partialOverview=PagePartialOverview::NotListed},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-cached-page-unpublished-ui-does-not-recheck",{.pending=true,.browser=PageBrowser::Arrives,.unpublishedUi=true},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-fresh-page-unpublished-ui-revoked-before-read",{.pending=true,.focus=PageChange::DuringPublication,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true},Source::YmccGame,false,0,0,0,"steam-menu-game-context-changed",1,true,false,0,nullptr,true);
    check("cold-fresh-page-unpublished-ui-final-owner-still-pending",{.pending=true,.publishesOnWait=false,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true},Source::YmccGame,true,1,1,0,"publication-still-pending",1,true,false,1,nullptr,true);
    check("cold-fresh-ui-unpublished-first-inventory-not-empty",{.pending=true,.browser=PageBrowser::Arrives,.initial=PageInitial::Other,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-fresh-ui-explicitly-stopped",{.browser=PageBrowser::Stopped,.freshAssociation=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-fresh-partial-overview-native",{.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.partialOverview=PagePartialOverview::ListUnpublished},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-fresh-partial-overview-type2",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.partialOverview=PagePartialOverview::ListUnpublished},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-fresh-partial-overview-wrong-host",{.pending=true,.browser=PageBrowser::Foreign,.freshAssociation=true,.partialOverview=PagePartialOverview::ListUnpublished},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-fresh-partial-overview-final-not-ready",{.pending=true,.publishesOnWait=false,.browser=PageBrowser::Arrives,.freshAssociation=true,.partialOverview=PagePartialOverview::ListUnpublished},Source::Foreground,true,0,1,0,"publication-still-pending",1,true,false,1);
    check("cold-fresh-partial-overview-known-not-listed",{.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.partialOverview=PagePartialOverview::NotListed},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-fresh-partial-overview-invalid-status",{.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.partialOverview=PagePartialOverview::InvalidStatus},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-partial-overview-cached-association",{.pending=true,.browser=PageBrowser::Arrives,.partialOverview=PagePartialOverview::ListUnpublished},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-fresh-partial-overview-page",{.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.partialOverview=PagePartialOverview::ListUnpublished},Source::YmccGame,true,1,1,1,"",1,true,false,1,nullptr,true);
    check("cold-empty-list-fresh-type2-first-press",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true,.emptyRunningList=true},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-empty-list-fresh-native-page",{.shortcut=false,.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.emptyRunningList=true,.partialOverview=PagePartialOverview::NotListed},Source::YmccGame,true,1,1,1,"",1,true,false,1,nullptr,true);
    check("cold-empty-list-overlay-only-not-authorized",{.pending=true,.splitTracker=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true,.emptyRunningList=true},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-empty-list-cached-tracker",{.pending=true,.browser=PageBrowser::Arrives,.unpublishedUi=true,.emptyRunningList=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-list-known-stopped",{.browser=PageBrowser::Stopped,.freshAssociation=true,.unpublishedUi=true,.emptyRunningList=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-list-foreign-inventory",{.pending=true,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.unpublishedUi=true,.emptyRunningList=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-list-wrong-host-after-recheck",{.pending=true,.browser=PageBrowser::Foreign,.freshAssociation=true,.unpublishedUi=true,.emptyRunningList=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-empty-list-final-still-pending",{.pending=true,.publishesOnWait=false,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true,.emptyRunningList=true},Source::Foreground,true,0,1,0,"publication-still-pending",1,true,false,1);
    check("cold-empty-list-revoked-before-read",{.pending=true,.focus=PageChange::DuringPublication,.browser=PageBrowser::Arrives,.freshAssociation=true,.unpublishedUi=true,.emptyRunningList=true},Source::YmccGame,false,0,0,0,"steam-menu-game-context-changed",1,true,false,0,nullptr,true);
    check("cold-empty-waits-once",{.browser=PageBrowser::Empty},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-empty-does-not-adopt-foreign",{.browser=PageBrowser::Foreign},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-empty-does-not-select-duplicate",{.browser=PageBrowser::Duplicate},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-empty-no-budget-renewal",{.now=101+ymcc::screenpads::kMenuSignalMaxMs-700,.browser=PageBrowser::Arrives},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-no-visible-publication-evidence",{.browser=PageBrowser::NoEvidence},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-stopped-and-not-listed",{.browser=PageBrowser::Stopped},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-no-page-autofocus",{.browser=PageBrowser::Empty},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1,nullptr,true);
    check("cold-empty-does-not-promote-negative",{.negative=true,.browser=PageBrowser::Arrives},Source::Foreground,false,0,0,0,"steam-menu-game-not-tracked",0,false);
    // The field helper's renderer log is not a live registration. Model one
    // appearing anyway: a matching card is still not evidence for this PID.
    check("cold-negative-same-card-helper-is-not-game",{.native=false,.shortcut=false,.negative=true,
        .browser=PageBrowser::Arrives,.matchingCardHelper=true},Source::Foreground,false,0,0,0,"steam-menu-game-not-tracked");
    const auto existing=[&](const char* name,PageState s,Source source,unsigned inspections,unsigned calls,unsigned keys,const char* reason,
        unsigned waits=0,unsigned reads=0,const char* readFailure=nullptr){
        if(source==Source::Foreground)s.foreground=s.window;
        s.negative=true;
        const auto result=menuNativePageExercise(s,source);
        const bool failureOK=readFailure?result.value("browserRecheckFailure",std::string())==readFailure:
            !result.contains("browserRecheckFailure");
        const bool pass=failureOK&&s.hostInspections==inspections&&s.existingHostWire==(calls!=0)&&!s.touchFollowupWire&&s.buttonCalls==calls&&
            s.keys==keys&&!s.focusCalls&&!s.otherCalls&&s.publicationWaits==waits&&s.browserReads==reads&&
            s.browserBudget==(reads?250u:0u)&&!s.probe&&
            result.value("requestDispatched",false)==(keys!=0)&&result.value("reason",std::string())==reason;
        ok&=pass;
        rows.push_back({{"name",name},{"ok",pass},{"hostInspections",s.hostInspections},{"existingHostWire",s.existingHostWire},
            {"buttonCalls",s.buttonCalls},{"keys",s.keys},{"focusCalls",s.focusCalls},{"publicationWaits",s.publicationWaits},
            {"browserReads",s.browserReads},{"otherCalls",s.otherCalls},{"result",result}});
    };
    existing("cold-missing-pid-resolves-unique-exact-shortcut-host",{.native=false,.shortcut=false,.negativeProof=PageNegative::Missing},Source::Foreground,1,1,1,"");
    existing("cold-missing-pid-resolves-unique-exact-native-host",{.negativeProof=PageNegative::Missing},Source::Foreground,1,1,1,"");
    // The same foreground game, once as retail and once as a full 64-bit shortcut.
    // Neither a garbled string nor a guessed basename is a tracker binding.
    for(const bool retail:{true,false}){
        const auto pathCase=[&](const char* label,std::wstring_view image,const std::string& logged){
            PageState state;state.native=retail;state.shortcut=false;
            state.image=image;state.negativeProof=PageNegative::SelectedPid;state.loggedPath=logged;
            existing((std::string("win5-path-")+(retail?"retail-":"shortcut-")+label).c_str(),
                state,Source::Foreground,1,1,1,"");
        };
        pathCase("ordinal",L"C:\\Users\\小王\\Été + [游戏] 🎮\\game.exe","c:/Users/小王/été + [游戏] 🎮/GAME.EXE");
        pathCase("legacy-gbk",L"F:\\游戏\\王明\\game.exe","F:\\\xD3\xCE\xCF\xB7\\\xCD\xF5\xC3\xF7\\game.exe");
        pathCase("gbk-trail-slash",L"F:\\乗车\\game.exe","F:\\\x81\x5c\xB3\xB5\\game.exe");
        pathCase("gbk-mojibake",L"C:\\Users\\张三\\game.exe","C:\\Users\\寮犱笁\\game.exe");
        pathCase("sd-specials",L"J:\\我的游戏 (SD) [DLC] % + # & !\\玩家\\游戏 客户端.exe",
            "j:/我的游戏 (SD) [DLC] % + # & !/??/游戏 客户端.EXE");
        pathCase("legacy-western",L"E:\\Pokémon\\game.exe","E:\\Pok\xE9mon\\game.exe");
        pathCase("double-encoded",L"E:\\Pokémon\\game.exe","E:\\PokÃ©mon\\game.exe");
        pathCase("user-loss",L"C:\\Users\\张三\\掌机 2\\game.exe","C:\\Users\\??\\掌机 2\\game.exe");
        pathCase("replacement",L"G:\\张三\\测试\\game.exe","G:\\��\\测试\\game.exe");
        pathCase("emoji",L"E:\\玩家🎮\\bin\\game.exe","E:\\玩家?\\bin\\game.exe");
        const auto deep=std::wstring(160,L'甲')+L"\\"+std::wstring(160,L'乙');
        const std::string narrowDeep=std::string(160,'?')+"\\"+std::string(160,'?');
        pathCase("long",L"\\\\?\\F:\\"+deep+L"\\bin\\game.exe","f:\\"+narrowDeep+"\\bin\\game.exe");
        pathCase("unc",L"\\\\?\\UNC\\nas\\共享\\张三\\game.exe","\\\\NAS\\共享\\??\\game.exe");
    }
    PageState badPath;
    badPath.shortcut=false;badPath.image=L"C:\\Users\\张三\\Steam 游戏\\game.exe";
    badPath.negativeProof=PageNegative::SelectedPid;
    badPath.loggedPath="C:\\Users\\??\\Steam 游戏\\game.exe";
    const auto refusePath=[&](const char* label,PageState state){
        existing(label,state,Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    };
    for(const auto& [reason,path]:std::vector<std::pair<const char*,std::string>>{
        {"drive","D:\\Users\\??\\Steam 游戏\\game.exe"},{"leaf","C:\\Users\\??\\Steam 游戏\\g?me.exe"},
        {"other-user","C:\\Users\\张四\\Steam 游戏\\game.exe"},{"other-folder","C:\\Users\\??\\Else 游戏\\game.exe"},
        {"ascii-wildcard","C:\\Us?rs\\张三\\Steam 游戏\\game.exe"},{"only-leaf","game.exe"},
        {"relative","..\\游戏\\game.exe"},{"corrupt","C:\\Users\\\xff\\Steam 游戏\\game.exe"},
        {"nul",std::string("C:\\Users\\??\\Steam 游戏\\game.exe")+char(0)+".dll"}}){
        auto variant=badPath;variant.loggedPath=path;
        refusePath((std::string("win5-path-reject-")+reason).c_str(),variant);
    }
    auto changed=badPath;changed.pathStale=true;refusePath("win5-path-reused-pid",changed);
    changed=badPath;changed.pathRemoved=true;refusePath("win5-path-lost-running-row",changed);
    changed=badPath;changed.pathDuplicate=true;refusePath("win5-path-two-apps-one-pid",changed);
    changed=badPath;changed.pathConflict=true;refusePath("win5-path-conflict",changed);
    changed=badPath;changed.pathWrongCard=true;refusePath("win5-path-wrong-card",changed);
    changed=badPath;changed.hostCommand=PageHostCommand::Invalid;
    existing("win5-path-invalid-host",changed,Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    changed=badPath;changed.focus=PageChange::AtDispatch;
    existing("win5-path-focus-loss",changed,Source::Foreground,1,1,0,"transport-gate-revoked");
    changed=badPath;changed.initial=PageInitial::HeldDuplicate;
    existing("win5-path-no-duplicate-host",changed,Source::Foreground,2,0,0,"steam-menu-game-overlay-not-unique");
    changed=badPath;changed.native=false;changed.heldRegistration=PageShortcutRegistration::ShortLogical;
    refusePath("win5-path-no-short-id",changed);
    changed.heldRegistration=PageShortcutRegistration::Full;changed.hostCommand=PageHostCommand::Pending;
    existing("win5-path-slow-host-only-one-key",changed,Source::Foreground,2,1,1,"",1,1);
    changed.hostCommand=PageHostCommand::NewBirth;
    existing("win5-path-reused-host-pid",changed,Source::Foreground,2,0,0,"steam-menu-game-overlay-not-unique",1,1);
    changed.hostCommand=PageHostCommand::Pending;changed.browser=PageBrowser::AccountChanged;
    existing("win5-path-account-switch",changed,Source::Foreground,1,0,0,"steam-menu-game-browser-recheck-unavailable",1,1,"account-unconfirmed");
    changed.browser=PageBrowser::Ready;changed.focus=PageChange::DuringPublication;
    existing("win5-path-switch-game-during-wait",changed,Source::Foreground,1,0,0,"steam-menu-game-context-changed",1);
    existing("win5-path-no-page-fallback",badPath,Source::YmccGame,0,0,0,"steam-menu-game-not-tracked");
    // ROG: script logged at birth, full Type2 game registered 8-9s later.
    // Only a matching, already-present receiver gets this physical press.
    PageState delayed;delayed.shortcut=false;delayed.native=false;
    delayed.negativeProof=PageNegative::SelectedPid;
    delayed.image=LR"(c:\games\Yakuza 4 Remastered\yakuza4.exe)";
    delayed.loggedPath=R"(C:\games\Yakuza 4 Remastered\Yakuza4.exe)";
    delayed.launcherPath=R"(C:\Windows\system32\wscript.exe)";
    delayed.delayedChildAt="2026-12-14 14:11:14";
    existing("late-script-child-9s",delayed,Source::Foreground,1,1,1,"");
    changed=delayed;changed.delayedChildAt="2026-12-14 14:11:20";
    existing("late-script-child-cap",changed,Source::Foreground,1,1,1,"");
    changed.delayedChildAt="2026-12-14 14:11:21";refusePath("late-script-over-cap",changed);
    changed=delayed;changed.native=true;refusePath("late-script-no-retail",changed);
    changed=delayed;changed.launcherPath.clear();refusePath("late-script-no-anchor",changed);
    changed=delayed;changed.launcherPath=R"(C:\games\another.exe)";refusePath("late-script-not-launcher",changed);
    changed=delayed;changed.lateLauncher=true;refusePath("late-script-anchor-after-child",changed);
    changed=delayed;changed.duplicateLauncher=true;refusePath("late-script-ambiguous-anchor",changed);
    changed=delayed;changed.pathConflict=true;refusePath("late-script-conflict",changed);
    changed=delayed;changed.pathRemoved=true;refusePath("late-script-removed",changed);
    changed=delayed;changed.pathDuplicate=true;refusePath("late-script-two-cards",changed);
    changed=delayed;changed.heldRegistration=PageShortcutRegistration::ShortLogical;refusePath("late-script-short-id",changed);
    changed=delayed;changed.image=LR"(c:\other\yakuza4.exe)";refusePath("late-script-wrong-parent",changed);
    changed=delayed;changed.image=LR"(c:\游戏\yakuza4.exe)";changed.loggedPath=R"(C:\??\Yakuza4.exe)";
    refusePath("late-script-no-lossy-path",changed);
    changed=delayed;changed.hostCommand=PageHostCommand::Invalid;
    existing("late-script-invalid-host",changed,Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    changed=delayed;changed.initial=PageInitial::HeldDuplicate;
    existing("late-script-ambiguous-host",changed,Source::Foreground,2,0,0,"steam-menu-game-overlay-not-unique");
    changed=delayed;changed.focus=PageChange::AtDispatch;
    existing("late-script-focus-loss",changed,Source::Foreground,1,1,0,"transport-gate-revoked");
    existing("late-script-no-page",delayed,Source::YmccGame,0,0,0,"steam-menu-game-not-tracked");
    // AppID 4115450: Steam records the child with an absolute drive and an
    // interior parent segment. Only the exact current foreground host may act.
    PageState pbz;pbz.shortcut=false;pbz.negativeProof=PageNegative::SelectedPid;
    pbz.image=LR"(d:\steamlibrary\steamapps\common\pbz\platform\steam\pbz.exe)";
    pbz.loggedPath=R"(D:\SteamLibrary\steamapps\common\PBZ\steam\..\platform\steam\PBZ.exe)";
    existing("pbz-retail-parent",pbz,Source::Foreground,1,1,1,"");
    changed=pbz;changed.loggedPath="D:/SteamLibrary/steamapps/common/PBZ/steam/../platform/steam/PBZ.exe";
    existing("pbz-forward-slash",changed,Source::Foreground,1,1,1,"");
    changed=pbz;changed.image=LR"(D:\SteamLibrary\steamapps\common\PBZ\steam\PBZ.exe)";
    refusePath("pbz-launcher-not-child",changed);
    changed=pbz;changed.loggedPath[0]='E';refusePath("pbz-other-drive",changed);
    changed=pbz;changed.loggedPath=R"(D:\..\SteamLibrary\steamapps\common\PBZ\platform\steam\PBZ.exe)";
    refusePath("pbz-beyond-root",changed);
    changed=pbz;changed.loggedPath=R"(D:\SteamLibrary\steamapps\common\PBZ\??\..\platform\steam\PBZ.exe)";
    refusePath("pbz-lossy-component",changed);
    changed=pbz;changed.pathStale=true;refusePath("pbz-stale",changed);
    changed=pbz;changed.pathRemoved=true;refusePath("pbz-removed",changed);
    changed=pbz;changed.pathWrongCard=true;refusePath("pbz-other-card",changed);
    changed=pbz;changed.pathConflict=true;refusePath("pbz-conflict",changed);
    changed=pbz;changed.native=false;refusePath("pbz-not-retail",changed);
    changed=pbz;changed.hostCommand=PageHostCommand::Invalid;
    existing("pbz-invalid-host",changed,Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    changed=pbz;changed.focus=PageChange::AtDispatch;
    existing("pbz-focus-lost",changed,Source::Foreground,1,1,0,"transport-gate-revoked");
    existing("pbz-no-page",pbz,Source::YmccGame,0,0,0,"steam-menu-game-not-tracked");
    // 2026-12-24 AppID 3717330: normalize IDs/times to this held host.
    PageState leaf;leaf.shortcut=false;leaf.negativeProof=PageNegative::SelectedPid;
    leaf.image=LR"(C:\Steam\steamapps\common\Yakuza Kiwami R\runtime\media\YakuzaKiwami_R.exe)";
    leaf.launcherPath=R"(c:\steam\steamapps\common\Yakuza Kiwami R\runtime\media\startup.exe)";
    leaf.loggedPath="YakuzaKiwami_R.exe";
    existing("retail-leaf-sibling",leaf,Source::Foreground,1,1,1,"");
    changed=leaf;changed.loggedPath=".\\YakuzaKiwami_R.exe";
    existing("retail-leaf-dot-sibling",changed,Source::Foreground,1,1,1,"");
    changed=leaf;changed.launcherPath.clear();refusePath("retail-leaf-alone",changed);
    changed=leaf;changed.launcherPath="D:\\Other\\startup.exe";refusePath("retail-leaf-other-folder",changed);
    changed=leaf;changed.loggedPath="Other.exe";refusePath("retail-leaf-other-file",changed);
    changed=leaf;changed.duplicateLauncher=true;refusePath("retail-leaf-ambiguous",changed);
    changed=leaf;changed.lateLauncher=true;refusePath("retail-leaf-late",changed);
    changed=leaf;changed.pathStale=true;refusePath("retail-leaf-stale",changed);
    changed=leaf;changed.pathRemoved=true;refusePath("retail-leaf-removed",changed);
    changed=leaf;changed.pathConflict=true;refusePath("retail-leaf-conflict",changed);
    changed=leaf;changed.pathWrongCard=true;refusePath("retail-leaf-other-card",changed);
    changed=leaf;changed.native=false;refusePath("retail-leaf-shortcut",changed);
    changed=leaf;changed.hostCommand=PageHostCommand::Invalid;
    existing("retail-leaf-host-mismatch",changed,Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    changed=leaf;changed.focus=PageChange::AtDispatch;
    existing("retail-leaf-focus-lost",changed,Source::Foreground,1,1,0,"transport-gate-revoked");
    existing("retail-leaf-no-page",leaf,Source::YmccGame,0,0,0,"steam-menu-game-not-tracked");
    // Retail launcher handoff: the new foreground PID logs only a flag.
    PageState handoff=leaf;
    handoff.image=LR"(C:\Steam\Assassin's Creed Shadows\ACShadows.exe)";
    handoff.launcherPath=R"(c:\Steam\Assassin's Creed Shadows\ACShadows.exe)";
    handoff.loggedPath="-uplay_steam_mode";
    handoff.duplicateLauncher=true; // Both earlier launch PIDs name the identical image.
    existing("retail-uplay-same-image",handoff,Source::Foreground,1,1,1,"");
    changed=handoff;changed.launcherPath.clear();refusePath("retail-uplay-flag-alone",changed);
    changed=handoff;changed.launcherPath="D:\\Other\\ACShadows.exe";refusePath("retail-uplay-other-image",changed);
    changed=handoff;changed.pathRemoved=true;refusePath("retail-uplay-removed",changed);
    changed=handoff;changed.pathConflict=true;refusePath("retail-uplay-conflict",changed);
    changed=handoff;changed.loggedPath="-other";refusePath("retail-uplay-other-flag",changed);
    changed=handoff;changed.pathWrongCard=true;refusePath("retail-uplay-wrong-card",changed);
    changed=handoff;changed.hostCommand=PageHostCommand::Invalid;
    existing("retail-uplay-host-mismatch",changed,Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-exact-native-host",{.negativeProof=PageNegative::Relative},Source::Foreground,1,1,1,"");
    existing("relative-launcher-refuse-other-app",{.negativeProof=PageNegative::RelativeOtherApp},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-refuse-other-root",{.negativeProof=PageNegative::RelativeWrongRoot},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-refuse-stale",{.negativeProof=PageNegative::RelativeStale},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-refuse-conflict",{.negativeProof=PageNegative::RelativeConflict},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-refuse-partial",{.negativeProof=PageNegative::RelativeMissingScope},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-changed-child",{.negativeProof=PageNegative::RelativeDifferentChild},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-changed-root",{.negativeProof=PageNegative::RelativeDifferentRoot},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-duplicate",{.negativeProof=PageNegative::RelativeDuplicateLauncher},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-refuse-page",{.negativeProof=PageNegative::Relative},Source::YmccGame,0,0,0,"steam-menu-game-not-tracked");
    existing("relative-launcher-refuse-invalid-host",{.negativeProof=PageNegative::Relative,.hostCommand=PageHostCommand::Invalid},Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    existing("cold-missing-pid-native-host-unproven",{.negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Invalid},Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    existing("cold-missing-pid-no-host",{.browser=PageBrowser::Empty,.negativeProof=PageNegative::Missing},Source::Foreground,0,0,0,"steam-menu-game-not-tracked",1,1);
    existing("cold-missing-pid-other-process-on-same-card",{.matchingCardHelper=true,.negativeProof=PageNegative::Missing},Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    existing("cold-missing-pid-duplicate-host",{.native=false,.initial=PageInitial::HeldDuplicate,.negativeProof=PageNegative::Missing},Source::Foreground,2,0,0,"steam-menu-game-overlay-not-unique");
    existing("cold-missing-pid-split-identity-not-exact",{.splitTracker=true,.negativeProof=PageNegative::Missing},Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    existing("cold-missing-pid-focus-leaves",{.native=false,.shortcut=false,.focus=PageChange::AtDispatch,.negativeProof=PageNegative::Missing},Source::Foreground,1,1,0,"transport-gate-revoked");
    existing("cold-missing-pid-expired-edge",{.native=false,.shortcut=false,.preciseWallOffset=30010000,.negativeProof=PageNegative::Missing},Source::Foreground,1,0,0,"steam-qam-game-edge-expired");
    existing("cold-missing-pid-page-cannot-use-host",{.negativeProof=PageNegative::Missing},Source::YmccGame,0,0,0,"steam-menu-game-not-tracked");
    existing("cold-existing-host-command-once",{.native=false,.shortcut=false,.negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},
        Source::Foreground,2,1,1,"",1,1);
    existing("cold-existing-host-command-unreadable",{.native=false,.shortcut=false,.negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Unreadable},
        Source::Foreground,2,0,0,"steam-menu-game-not-tracked",1,1);
    for(const auto& [name,command]:std::array{
        std::pair{"cold-existing-host-command-pid-reused",PageHostCommand::NewBirth},
        std::pair{"cold-existing-host-command-browser-replaced",PageHostCommand::NewBrowser},
        std::pair{"cold-existing-host-command-card-changed",PageHostCommand::NewCard}})
        existing(name,{.native=false,.shortcut=false,.negativeProof=PageNegative::Missing,.hostCommand=command},
            Source::Foreground,2,0,0,"steam-menu-game-overlay-not-unique",1,1);
    existing("cold-existing-host-command-duplicate-after-read",{.native=false,.shortcut=false,.browser=PageBrowser::Duplicate,
        .negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},Source::Foreground,3,0,0,"steam-menu-game-overlay-not-unique",1,1);
    existing("cold-existing-host-command-unknown-after-read",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideMalformed,
        .negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},Source::Foreground,2,0,0,"steam-menu-game-overlay-not-unique",1,1);
    existing("cold-existing-host-command-foreign-after-read",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideOther,
        .alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},Source::Foreground,3,1,1,"",1,1);
    existing("cold-existing-host-command-account-changed",{.native=false,.shortcut=false,.browser=PageBrowser::AccountChanged,
        .negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},Source::Foreground,1,0,0,"steam-menu-game-browser-recheck-unavailable",1,1,"account-unconfirmed");
    existing("cold-existing-host-command-float-account",{.native=false,.shortcut=false,.negativeProof=PageNegative::Missing,
        .hostCommand=PageHostCommand::Pending,.floatRecheckAccount=true},Source::Foreground,1,0,0,"steam-menu-game-browser-recheck-unavailable",1,1,"account-unconfirmed");
    existing("cold-existing-host-command-focus-changed",{.native=false,.shortcut=false,.focus=PageChange::DuringPublication,
        .negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},Source::Foreground,1,0,0,"steam-menu-game-context-changed",1);
    existing("cold-existing-host-command-duplicate-before-read",{.native=false,.shortcut=false,.initial=PageInitial::HeldDuplicate,
        .negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},Source::Foreground,2,0,0,"steam-menu-game-not-tracked");
    existing("cold-existing-host-command-short-id",{.native=false,.shortcut=false,.negativeProof=PageNegative::Missing,
        .heldRegistration=Reg::ShortLogical,.hostCommand=PageHostCommand::Pending},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("cold-existing-host-command-removed-pid",{.native=false,.shortcut=false,.negativeProof=PageNegative::Removed,
        .hostCommand=PageHostCommand::Pending},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("cold-foreign-beside-pending-host-once",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideOther,
        .initial=PageInitial::HeldAndOther,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing,
        .hostCommand=PageHostCommand::Pending},Source::Foreground,4,1,1,"",1,1);
    existing("cold-foreign-beside-pending-host-other-row-exits",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,
        .initial=PageInitial::HeldAndOther,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing,
        .hostCommand=PageHostCommand::Pending},Source::Foreground,3,1,1,"",1,1);
    existing("cold-foreign-beside-pending-host-pid-reused",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,
        .initial=PageInitial::HeldAndOther,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing,
        .hostCommand=PageHostCommand::NewBirth},Source::Foreground,3,0,0,"steam-menu-game-overlay-not-unique",1,1);
    existing("cold-foreign-beside-pending-host-browser-replaced",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,
        .initial=PageInitial::HeldAndOther,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing,
        .hostCommand=PageHostCommand::NewBrowser},Source::Foreground,3,0,0,"steam-menu-game-overlay-not-unique",1,1);
    existing("cold-foreign-beside-pending-host-new-unknown-row",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideMalformed,
        .initial=PageInitial::HeldAndOther,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing,
        .hostCommand=PageHostCommand::Pending},Source::Foreground,3,0,0,"steam-menu-game-overlay-not-unique",1,1);
    existing("cold-foreign-beside-pending-host-loses-focus",{.native=false,.shortcut=false,.focus=PageChange::DuringPublication,
        .initial=PageInitial::HeldAndOther,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing,
        .hostCommand=PageHostCommand::Pending},Source::Foreground,2,0,0,"steam-menu-game-context-changed",1);
    existing("cold-foreign-beside-pending-host-unproven-other",{.native=false,.shortcut=false,.initial=PageInitial::HeldAndOther,
        .negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},Source::Foreground,2,0,0,"steam-menu-game-not-tracked");
    existing("cold-foreign-beside-pending-host-same-game-unproven",{.native=false,.shortcut=false,.initial=PageInitial::HeldAndOther,
        .alias=PageAlias::SameGame,.negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},Source::Foreground,2,0,0,"steam-menu-game-not-tracked");
    existing("cold-foreign-beside-pending-host-malformed-initial",{.native=false,.shortcut=false,.initial=PageInitial::HeldAndMalformed,
        .negativeProof=PageNegative::Missing,.hostCommand=PageHostCommand::Pending},Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    existing("cold-missing-pid-late-exact-overlay-one-key",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,
        .negativeProof=PageNegative::Missing},Source::Foreground,1,1,1,"",1,1);
    existing("cold-missing-pid-late-same-card-helper-refused",{.native=false,.shortcut=false,.browser=PageBrowser::MatchingShortcutHelper,
        .negativeProof=PageNegative::Missing},Source::Foreground,1,0,0,"steam-menu-game-not-tracked",1,1);
    existing("cold-missing-pid-late-short-id-refused",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,
        .negativeProof=PageNegative::Missing,.heldRegistration=Reg::ShortLogical},Source::Foreground,0,0,0,"steam-menu-game-not-tracked",1,1);
    existing("cold-missing-pid-late-duplicate-exact-refused",{.native=false,.shortcut=false,.browser=PageBrowser::Duplicate,
        .negativeProof=PageNegative::Missing},Source::Foreground,2,0,0,"steam-menu-game-overlay-not-unique",1,1);
    existing("cold-missing-pid-late-overlay-account-changed",{.native=false,.shortcut=false,.browser=PageBrowser::AccountChanged,
        .negativeProof=PageNegative::Missing},Source::Foreground,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,1,"account-unconfirmed");
    existing("cold-missing-pid-foreground-changes-before-recheck",{.focus=PageChange::DuringPublication,.browser=PageBrowser::Arrives,
        .negativeProof=PageNegative::Missing},Source::Foreground,0,0,0,"steam-menu-game-context-changed",1);
    existing("cold-missing-pid-foreground-changes-during-recheck",{.browser=PageBrowser::Superseded,
        .negativeProof=PageNegative::Missing},Source::Foreground,0,0,0,"steam-menu-game-context-changed",1,1);
    existing("cold-missing-pid-no-recheck-after-edge-reserve",{.now=101+ymcc::screenpads::kMenuSignalMaxMs-700,.browser=PageBrowser::Arrives,
        .negativeProof=PageNegative::Missing},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    existing("cold-missing-pid-empty-page-cannot-recheck",{.browser=PageBrowser::Arrives,
        .negativeProof=PageNegative::Missing},Source::YmccGame,0,0,0,"steam-menu-game-not-tracked");
    existing("cold-missing-pid-known-same-card-helper-then-game",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,
        .initial=PageInitial::SameCardHelper,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing},Source::Foreground,2,1,1,"",1,1);
    existing("cold-missing-pid-known-other-card-beside-game",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideOther,
        .initial=PageInitial::Other,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing},Source::Foreground,3,1,1,"",1,1);
    existing("cold-missing-pid-known-helper-alone-stays-refused",{.native=false,.shortcut=false,.browser=PageBrowser::MatchingShortcutHelper,
        .initial=PageInitial::SameCardHelper,.negativeProof=PageNegative::Missing},Source::Foreground,2,0,0,"steam-menu-game-not-tracked",1,1);
    existing("cold-missing-pid-known-helper-read-still-refuses-duplicate",{.native=false,.shortcut=false,.browser=PageBrowser::Duplicate,
        .initial=PageInitial::SameCardHelper,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing},Source::Foreground,3,0,0,"steam-menu-game-overlay-not-unique",1,1);
    existing("cold-missing-pid-known-helper-read-cancels-on-focus-change",{.native=false,.shortcut=false,.focus=PageChange::DuringPublication,
        .browser=PageBrowser::Arrives,.initial=PageInitial::SameCardHelper,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing},
        Source::Foreground,1,0,0,"steam-menu-game-context-changed",1);
    existing("cold-missing-pid-known-helper-with-malformed-row-cannot-recheck",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,
        .initial=PageInitial::HelperAndMalformed,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing},Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    for(const auto& [name,alias]:std::array{std::pair{"cold-missing-pid-unknown-helper-cannot-recheck",PageAlias::Unknown},
        std::pair{"cold-missing-pid-helper-of-other-steam-cannot-recheck",PageAlias::WrongSteam},
        std::pair{"cold-missing-pid-helper-with-mismatched-id-cannot-recheck",PageAlias::WrongId},
        std::pair{"cold-missing-pid-possibly-same-game-cannot-recheck",PageAlias::SameGame}})
        existing(name,{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,.initial=PageInitial::SameCardHelper,
            .alias=alias,.negativeProof=PageNegative::Missing},Source::Foreground,1,0,0,"steam-menu-game-not-tracked");
    existing("cold-missing-pid-short-helper-id-cannot-recheck",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,
        .initial=PageInitial::SameCardHelper,.alias=PageAlias::Foreign,.negativeProof=PageNegative::Missing,
        .helperRegistration=Reg::ShortLogical},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    for(const auto& [name,proof]:std::array{
        std::pair{"cold-removed-pid-rejects-host",PageNegative::Removed},std::pair{"cold-ambiguous-source-rejects-host",PageNegative::Ambiguous},
        std::pair{"cold-incomplete-source-rejects-host",PageNegative::Incomplete},std::pair{"cold-conflicting-pid-rejects-host",PageNegative::SelectedPid},
        std::pair{"cold-source-revision-changed-rejects-host",PageNegative::WrongRevision}})
        existing(name,{.negativeProof=proof},Source::Foreground,0,0,0,"steam-menu-game-not-tracked");
    check("cold-empty-focus-leaves-during-pause",{.focus=PageChange::DuringPublication,.browser=PageBrowser::Arrives},Source::Foreground,false,0,0,0,"steam-menu-game-context-changed",1);
    check("cold-empty-focus-leaves-during-read",{.browser=PageBrowser::Superseded},Source::Foreground,false,0,0,0,"steam-menu-game-context-changed",1,true,false,1);
    check("cold-empty-reject-account-change",{.browser=PageBrowser::AccountChanged},Source::Foreground,false,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,true,false,1,"account-unconfirmed");
    check("cold-empty-reject-expired-reply",{.browser=PageBrowser::Expired},Source::Foreground,false,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,true,false,1,"read-window-closed");
    check("cold-empty-busy-not-retried",{.browser=PageBrowser::Busy},Source::Foreground,false,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,true,false,1,"busy");
    check("cold-recheck-page-timeout",{.browser=PageBrowser::PageTimeout},Source::Foreground,false,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,true,false,1,"timeout");
    check("cold-recheck-native-timeout",{.browser=PageBrowser::NativeTimeout},Source::Foreground,false,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,true,false,1,"timeout");
    check("cold-recheck-unavailable",{.browser=PageBrowser::Unavailable},Source::Foreground,false,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,true,false,1,"unavailable");
    check("cold-empty-reject-oversize-reply",{.browser=PageBrowser::Oversize},Source::Foreground,false,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,true,false,1,"invalid-reply");
    check("cold-other-native-row-late-held-browser",{.browser=PageBrowser::ArrivesBesideOther,.initial=PageInitial::Other},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-other-shortcut-row-late-held-browser",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideOther,.initial=PageInitial::Other},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-other-row-stays-unrelated",{.browser=PageBrowser::Foreign,.initial=PageInitial::Other},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-other-row-late-duplicates-not-adopted",{.browser=PageBrowser::Duplicate,.initial=PageInitial::Other},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-other-row-focus-loss-during-read",{.browser=PageBrowser::Superseded,.initial=PageInitial::Other},Source::Foreground,false,0,0,0,"steam-menu-game-context-changed",1,true,false,1);
    check("cold-native-tracker-unknown-type2-host-not-declared-foreign",{.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-native-tracker-proven-foreign-alias-allows-one-read",{.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-unpublished-native-proved-foreign-then-held",{.pending=true,.browser=PageBrowser::ForeignAliasAndFresh,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-partial-shortcut-proved-foreign-then-held",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::ForeignAliasAndFresh,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.partialOverview=PagePartialOverview::ListUnpublished},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-unpublished-proved-foreign-never-targeted",{.pending=true,.browser=PageBrowser::ForeignAliasStays,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-unpublished-alias-same-pid-remains-unconfirmed",{.pending=true,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::SameGame,.freshAssociation=true,.unpublishedUi=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-running-proved-foreign-first-press",{.pending=true,.browser=PageBrowser::ForeignAliasAndFresh,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.unpublishedUi=true,.emptyRunningListWithBrowsers=true},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-empty-running-proved-foreign-type2-first-press",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::ForeignAliasAndFresh,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.emptyRunningListWithBrowsers=true,.partialOverview=PagePartialOverview::NotListed},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-empty-running-foreign-remains-without-target",{.pending=true,.browser=PageBrowser::ForeignAliasStays,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.unpublishedUi=true,.emptyRunningListWithBrowsers=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-empty-running-foreign-not-a-page-target",{.pending=true,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.unpublishedUi=true,.emptyRunningListWithBrowsers=true},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-running-unknown-host-unchanged",{.pending=true,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.unpublishedUi=true,.emptyRunningListWithBrowsers=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-running-current-host-conflict-unchanged",{.pending=true,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::SameGame,.freshAssociation=true,.unpublishedUi=true,.emptyRunningListWithBrowsers=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-running-cached-binding-no-recheck",{.pending=true,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.unpublishedUi=true,.emptyRunningListWithBrowsers=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-empty-running-foreign-loses-front",{.pending=true,.focus=PageChange::DuringPublication,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.unpublishedUi=true,.emptyRunningListWithBrowsers=true},Source::Foreground,false,0,0,0,"steam-menu-game-context-changed",1,true);
    check("cold-empty-running-foreign-timing-cannot-authorize-split-alias",{.pending=true,.splitTracker=true,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.unpublishedUi=true,.emptyRunningListWithBrowsers=true},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-complete-id-missing-status-exact-shortcut",{.native=false,.shortcut=false,.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.emptyRunningList=true,.statusUnpublished=true},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-complete-id-missing-status-verified-foreign",{.pending=true,.browser=PageBrowser::ForeignAliasAndFresh,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.emptyRunningListWithBrowsers=true,.statusUnpublished=true},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-complete-id-missing-status-no-list-witness",{.pending=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.statusUnpublished=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-complete-id-missing-status-alias-still-refused",{.pending=true,.splitTracker=true,.browser=PageBrowser::Arrives,.freshAssociation=true,.emptyRunningList=true,.statusUnpublished=true},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-exact-host-command-published-once",{.browser=PageBrowser::Ready,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-exact-host-command-new-unknown-row",{.browser=PageBrowser::ArrivesBesideMalformed,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-exact-host-command-new-verified-foreign-row",{.browser=PageBrowser::ForeignAliasAndFresh,.alias=PageAlias::Foreign,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-type2-host-command-published-before-page-focus",{.native=false,.shortcut=false,.browser=PageBrowser::Ready,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::YmccGame,false,1,1,1,"",1,true,false,1,nullptr,true);
    check("cold-exact-host-command-still-unreadable",{.freshAssociation=true,.hostCommand=PageHostCommand::Unreadable},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-exact-host-command-pid-reused",{.freshAssociation=true,.hostCommand=PageHostCommand::NewBirth},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-exact-host-command-browser-replaced",{.freshAssociation=true,.hostCommand=PageHostCommand::NewBrowser},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-exact-host-command-cached-tracker",{.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-exact-host-command-malformed-arguments",{.freshAssociation=true,.hostCommand=PageHostCommand::Invalid},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-exact-host-command-card-stopped",{.browser=PageBrowser::Stopped,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-exact-host-command-short-id",{.native=false,.shortcut=false,.freshAssociation=true,.heldRegistration=PageShortcutRegistration::ShortLogical,.hostCommand=PageHostCommand::Pending},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-exact-host-command-duplicate-initial-rows",{.initial=PageInitial::HeldDuplicate,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-tracked-pending-host-beside-foreign",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,.initial=PageInitial::OldAndHeld,.alias=PageAlias::Foreign,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-tracked-pending-host-unknown-before-read",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,.initial=PageInitial::OldAndHeld,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-tracked-pending-host-unknown-after-read",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideMalformed,.initial=PageInitial::OldAndHeld,.alias=PageAlias::Foreign,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-exact-host-command-origin-revoked",{.focus=PageChange::DuringPublication,.freshAssociation=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,false,0,0,0,"steam-menu-game-context-changed",1,true);
    check("cold-listed-unpublished-status-command-once",{.pending=true,.freshAssociation=true,.runningBeforeBrowser=true,.statusUnpublished=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,1,1,"",1,true,false,1);
    check("cold-listed-unpublished-status-command-page",{.native=false,.shortcut=false,.pending=true,.freshAssociation=true,.runningBeforeBrowser=true,.statusUnpublished=true,.hostCommand=PageHostCommand::Pending},Source::YmccGame,false,1,1,1,"",1,true,false,1,nullptr,true);
    check("cold-listed-unpublished-status-command-stays-pending",{.pending=true,.publishesOnWait=false,.freshAssociation=true,.runningBeforeBrowser=true,.statusUnpublished=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,1,0,"publication-still-pending",1,true,false,1);
    check("cold-listed-unpublished-status-command-replaced",{.freshAssociation=true,.runningBeforeBrowser=true,.statusUnpublished=true,.hostCommand=PageHostCommand::NewBrowser},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-listed-unpublished-status-command-cached",{.runningBeforeBrowser=true,.statusUnpublished=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-unlisted-unpublished-status-command-no-list-witness",{.freshAssociation=true,.statusUnpublished=true,.hostCommand=PageHostCommand::Pending},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-unpublished-proved-foreign-requires-fresh-tracker",{.pending=true,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.unpublishedUi=true},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-unpublished-proved-foreign-page-cannot-take-focus",{.pending=true,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign,.freshAssociation=true,.unpublishedUi=true},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-shortcut-tracker-foreign-alias-beside-fresh-host",{.native=false,.shortcut=false,.browser=PageBrowser::ForeignAliasAndFresh,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign},Source::Foreground,false,0,1,1,"",1,true,false,1);
    check("cold-foreign-alias-still-cannot-be-target",{.browser=PageBrowser::ForeignAliasStays,.initial=PageInitial::PossibleAlias,.alias=PageAlias::Foreign},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1);
    check("cold-alias-with-unconfirmed-steam-pid-does-not-wait",{.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::WrongSteam},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-alias-with-inconsistent-id-does-not-wait",{.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::WrongId},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-alias-that-names-original-pid-does-not-wait",{.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias,.alias=PageAlias::SameGame},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-shortcut-tracker-possible-native-alias-not-declared-foreign",{.native=false,.shortcut=false,.browser=PageBrowser::Arrives,.initial=PageInitial::PossibleAlias},Source::Foreground,false,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-malformed-row-is-not-evidence-of-absence",{.browser=PageBrowser::Arrives,.initial=PageInitial::Malformed},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-held-and-other-rows-do-not-wait",{.initial=PageInitial::HeldAndOther},Source::Foreground,true,0,1,1,"");
    check("cold-duplicate-held-rows-do-not-wait",{.initial=PageInitial::HeldDuplicate},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-other-rows-without-running-proof-do-not-wait",{.browser=PageBrowser::NoEvidence,.initial=PageInitial::Other},Source::Foreground,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-other-rows-cannot-present-ymcc-page",{.browser=PageBrowser::Foreign,.initial=PageInitial::Other},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1,nullptr,true);
    check("cold-page-late-exact-browser-present-then-key",{.browser=PageBrowser::Arrives},Source::YmccGame,true,1,1,1,"",1,true,false,1,nullptr,true);
    check("cold-page-late-type2-browser-with-unrelated-row",{.native=false,.shortcut=false,.browser=PageBrowser::ArrivesBesideOther,.initial=PageInitial::Other},Source::YmccGame,false,1,1,1,"",1,true,false,1,nullptr,true);
    check("cold-page-duplicate-browser-does-not-present",{.browser=PageBrowser::Duplicate},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique",1,true,false,1,nullptr,true);
    check("cold-page-revoked-before-browser-read",{.focus=PageChange::DuringPublication,.browser=PageBrowser::Arrives},Source::YmccGame,false,0,0,0,"steam-menu-game-context-changed",1,true,false,0,nullptr,true);
    check("cold-page-revoked-during-browser-read",{.browser=PageBrowser::Superseded},Source::YmccGame,false,0,0,0,"steam-menu-game-context-changed",1,true,false,1,nullptr,true);
    check("cold-page-no-second-wait-after-recheck",{.pending=true,.publishesOnWait=false,.browser=PageBrowser::Arrives},Source::YmccGame,true,1,1,0,"publication-still-pending",1,true,false,1,nullptr,true);
    check("cold-page-needs-room-for-presentation",{.now=100+ymcc::screenpads::kMenuSignalMaxMs-700,.browser=PageBrowser::Arrives},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-page-keeps-publication-evidence-gate",{.browser=PageBrowser::NoEvidence},Source::YmccGame,true,0,0,0,"steam-menu-game-overlay-not-unique");
    check("cold-recheck-does-not-copy-raw-transport-detail",{.browser=PageBrowser::ReadFailed},Source::Foreground,false,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,true,false,1,"read-failed");
    check("cold-recheck-mutated-busy-is-invalid",{.browser=PageBrowser::InvalidMutation},Source::Foreground,false,0,0,0,"steam-menu-game-browser-recheck-unavailable",1,true,false,1,"invalid-reply");
    const auto firstRead=[&](const char* name,PageState s,Source source,ULONGLONG reserve,unsigned admissions,unsigned keys,bool hint,const char* reason,const char* expectedStage=nullptr){
        if(source==Source::Foreground)s.foreground=s.window;
        const auto r=menuNativePageExercise(s,source);
        const auto expectedHint=hint?json{{"appid",pageNativeApp},{"gameid64",std::to_string(pageNativeApp)}}:json();
        const bool pass=s.firstReads==1&&s.firstDeadline==s.edgeTick+ymcc::screenpads::kMenuSignalMaxMs-reserve&&
            (!expectedStage||r.value("stage",std::string{})==expectedStage)&&r.dump().find("private-transport-detail")==std::string::npos&&
            s.firstHint==expectedHint&&s.firstAdmissions==admissions&&s.keys==keys&&s.buttonCalls==keys&&s.otherCalls==0&&s.browserReads==0&&
            s.focusCalls==(keys&&source==Source::YmccGame?1u:0u)&&r.value("reason",std::string{})==reason&&
            r.value("requestDispatched",false)==(keys!=0)&&!ymcc::steamlive::listenersource::operationEnd;
        ok&=pass;
        rows.push_back({{"name",name},{"ok",pass},{"readCalls",s.firstReads},{"admissions",s.firstAdmissions},
            {"firstDeadline",s.firstDeadline},{"hint",s.firstHint},{"focusCalls",s.focusCalls},{"buttonCalls",s.buttonCalls},{"keys",s.keys},{"result",r}});
    };
    firstRead("first-read-foreground-reserve",{},Source::Foreground,350,1,1,true,"");
    firstRead("first-read-busy",{.malformedFirstReply=7},Source::Foreground,350,1,0,true,"steam-menu-game-ui-unavailable","qam-inspect-busy");
    firstRead("first-read-timeout",{.malformedFirstReply=8},Source::Foreground,350,1,0,true,"steam-menu-game-ui-unavailable","qam-inspect-timeout");
    firstRead("first-read-normalized-timeout",{.malformedFirstReply=11},Source::Foreground,350,1,0,true,"steam-menu-game-ui-unavailable","qam-inspect-timeout");
    firstRead("first-read-normalized-other",{.malformedFirstReply=12},Source::Foreground,350,1,0,true,"steam-menu-game-ui-unavailable","qam-inspect-failed");
    firstRead("first-read-unavailable",{.malformedFirstReply=9},Source::Foreground,350,1,0,true,"steam-menu-game-ui-unavailable","qam-inspect-unavailable");
    firstRead("first-read-unknown",{.malformedFirstReply=10},Source::Foreground,350,1,0,true,"steam-menu-game-ui-unavailable","qam-inspect-failed");
    firstRead("first-read-page-presentation-reserve",{},Source::YmccGame,500,1,1,true,"");
    firstRead("first-read-without-publication-hint",{.gesture=false},Source::YmccGame,350,1,0,false,"shortcut-not-authorized");
    firstRead("first-read-page-too-late-for-presentation",{.now=101+ymcc::screenpads::kMenuSignalMaxMs-450},Source::YmccGame,500,0,0,true,"steam-menu-game-ui-unavailable");
    firstRead("first-read-late-reply-does-not-dispatch",{.firstReadDelay=ymcc::screenpads::kMenuSignalMaxMs-350},Source::Foreground,350,1,0,true,"steam-menu-game-ui-unavailable");
    firstRead("first-read-next-gesture-gets-its-own-deadline",{.now=4000,.edgeTick=4000},Source::Foreground,350,1,1,true,"");
    for(const auto& [name,kind]:std::array{
        std::pair{"first-read-reject-array",1u},std::pair{"first-read-reject-string-ok",2u},
        std::pair{"first-read-reject-numeric-mutated",3u},std::pair{"first-read-reject-string-account",4u},
        std::pair{"first-read-reject-account-overflow",5u},std::pair{"first-read-reject-fractional-account",6u}})
        firstRead(name,{.malformedFirstReply=kind},Source::Foreground,350,1,0,true,"steam-menu-game-ui-unavailable");
    checkFieldRegistrationFacts(rows,ok);
    const auto report=json{{"ok",ok},{"selected","page-held-shortcut"},{"cases",rows},{"systemInputInjected",false},
        {"sourceProjection",true},{"defaultSuiteExecuted",false}}.dump(2)+"\n";
    DWORD written=0;
    if(!WriteFile(output,report.data(),static_cast<DWORD>(report.size()),&written,nullptr)||written!=report.size()||!FlushFileBuffers(output))return 3;
    std::cout<<"page-held-shortcut "<<rows.size()<<" cases\n";
    return ok?0:1;
}
