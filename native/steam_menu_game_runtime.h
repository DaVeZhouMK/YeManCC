#pragma once
#include "steam_menu_game_identity.h"
#include "steam_game_tracker_observation.h"
#include "steam_game_host_observation.h"
#include "steam_menu_popup_continuation.h"
#include <array>

// PRIVATE ACTION INTEGRATION. The stable public game_steam_context adapter
// precedes this include. Historical association never grants action authority.
// No private tracker parser/cache, demand allocator, process reader or worker.
namespace SteamMenuGame {
using namespace ymcc::menugame;
namespace facts = ymcc::steamgamefacts;

// SOURCE-ONLY CONSUMER DRAFT. Its public projection dependency is not yet
// SOURCE_READY. No action may be derived from these historical diagnostics.
enum class HostRowObservationKind { ShapeRejected, RegistrationFiltered, Inspected };
struct HostRowObservation {
    HostRowObservationKind kind = HostRowObservationKind::ShapeRejected;
    std::optional<DWORD> requestedHostPid, browserId, reportedAppid;
    bool acceptedByOriginal = false;
    facts::HostInspectionObservation inspection;
};
struct HostSelectionObservation {
    bool uiReadAttempted = false, uiReadReturned = false, uiReadQualified = false;
    std::optional<std::size_t> uiRowCount;
    std::array<HostRowObservation,16> rows{};
    std::size_t used = 0;
    template<class T> static json scalar(const std::optional<T>& value) {
        return value ? json(*value) : json(nullptr);
    }
    static json decimal(const std::optional<std::uint64_t>& value) {
        return value ? json(std::to_string(*value)) : json(nullptr);
    }
    static json process(const facts::HostProcessObservation& value) {
        return {{"pid",scalar(value.pid)},{"created",decimal(value.created)}};
    }
    json projection() const {
        json output={{"schema",1},{"authority","diagnostic-only"},
            {"uiReadAttempted",uiReadAttempted},{"uiReadReturned",uiReadReturned},
            {"uiReadQualified",uiReadQualified},{"uiRowCount",scalar(uiRowCount)},
            {"capacity",rows.size()},{"rows",json::array()}};
        for(std::size_t index=0;index<used;++index){
            const auto& row=rows[index];
            const char* kind=row.kind==HostRowObservationKind::Inspected?"host-inspected":
                row.kind==HostRowObservationKind::RegistrationFiltered?"ui-registration-filtered":"ui-row-shape-rejected";
            json item={{"index",index},{"kind",kind},{"requestedHostPid",scalar(row.requestedHostPid)},
                {"browserId",scalar(row.browserId)},{"reportedAppid",scalar(row.reportedAppid)},
                {"acceptedByOriginal",row.acceptedByOriginal}};
            if(row.kind==HostRowObservationKind::Inspected){
                const auto& host=row.inspection;
                json registration;
                if(host.parsedRegistration)registration={{"gamePid",host.parsedRegistration->gamePid},
                    {"steamPid",host.parsedRegistration->steamPid},{"gameid64",std::to_string(host.parsedRegistration->gameId)}};
                item["inspection"]={{"stage",facts::hostInspectionStageName(host.stage)},
                    {"rejectionCode",static_cast<unsigned>(host.rejection)},{"factCode",static_cast<unsigned>(host.fact)},
                    {"actualGame",process(host.actualGame)},{"selectedGame",process(host.selectedGame)},
                    {"steam",process(host.steam)},{"hostWitness",host.hostWitness?process(*host.hostWitness):json(nullptr)},
                    {"hostImageObserved",scalar(host.hostImageObserved)},{"parentPid",scalar(host.parentPid)},
                    {"windowsSession",scalar(host.windowsSession)},{"commandLineAvailable",scalar(host.commandLineAvailable)},
                    {"parsedRegistration",std::move(registration)},{"trackerAppid",scalar(host.trackerAppId)},
                    {"trackerGameid64",decimal(host.trackerFullGameId)},{"reportedGameid64",decimal(host.reportedGameId)},
                    {"registeredGamePidMatchesActual",scalar(host.registeredGamePidMatchesActual)},
                    {"registeredSteamPidMatchesSteam",scalar(host.registeredSteamPidMatchesSteam)},
                    {"registeredGameIdMatchesReported",scalar(host.registeredGameIdMatchesReported)},
                    {"hostLeasePresentAtReturn",host.hostLeasePresentAtReturn},
                    {"checks",{{"identity",facts::hostInspectionCheckName(host.identityCheck)},
                        {"birth",facts::hostInspectionCheckName(host.birthCheck)},
                        {"image",facts::hostInspectionCheckName(host.imageCheck)},
                        {"parent",facts::hostInspectionCheckName(host.parentCheck)},
                        {"session",facts::hostInspectionCheckName(host.sessionCheck)},
                        {"registration",facts::hostInspectionCheckName(host.registrationCheck)}}}};
            }
            output["rows"].push_back(std::move(item));
        }
        return output;
    }
};
static std::atomic<bool> enabled{true};
static std::atomic<unsigned long long> configEpoch{1};
static void configure(const json& document) {
    const auto ui=document.find("ui");
    const bool wanted=ui==document.end()||!ui->is_object()||!ui->contains("steamMenuGameIdRepair")||(*ui)["steamMenuGameIdRepair"]==true;
    if(enabled.exchange(wanted)!=wanted){
        const auto epoch=++configEpoch;
        // Feature OFF affects only this feature's request/action ownership.
        // It never clears the shared Steam fact cache or another subscriber.
        if(!wanted)gamepadSerialSubmit([epoch]{
            const auto allowed=[&]{return !enabled.load()&&configEpoch.load()==epoch;};
            if(allowed())steamLiveRequest(0,{{"operation","menu.qam.dispose"},{"menuGameDisposeOnly",true}},allowed);
        });
    }
}
static DWORD foregroundPid() noexcept {DWORD pid=0;const auto window=GetForegroundWindow();if(window)GetWindowThreadProcessId(window,&pid);return pid;}
static bool registeredPair(std::uint32_t app,std::uint64_t full,std::uint32_t reportedApp,std::uint64_t reported) noexcept {
    if(!exactGameId(app,full)||!reportedApp||!reported)return false;
    if(reportedApp==app&&reported==full)return true;
    if((full>>32)!=app)return false;
    return (reported==app&&(reportedApp==app||reportedApp==(app&0xffffff)))||
        (reportedApp<=0xffffff&&reported==reportedApp);
}
static bool menuRegistrationCandidate(const facts::TrackerIdentity& tracker,bool lockedNativeQam,
    std::uint32_t app,std::uint64_t id) noexcept {
    return (lockedNativeQam&&facts::fullShortcutIdentity(id)&&(id>>32)==app)||
        registeredPair(tracker.appid,tracker.fullGameId,app,id);
}
static bool nativeHomeButton(const json& request,const facts::TrackerIdentity& tracker) {
    return facts::nativeTrackerIdentity(tracker)&&request.value("operation",json())=="menu.button"&&
        request.value("menu",json())=="main"&&!request.contains("qamRoute");
}
static bool sameCardOverlayRegistration(const facts::TrackerIdentity& tracker,
    std::uint32_t app,std::uint64_t id) noexcept {
    if(!facts::fullShortcutIdentity(tracker.fullGameId)||(tracker.fullGameId>>32)!=tracker.appid)return false;
    // A shortcut's stored ID identifies the card; a native/base ID does not.
    return (app==tracker.appid&&id==tracker.fullGameId)||
        (tracker.appid>0xffffffu&&id==tracker.appid&&(app==tracker.appid||app==(tracker.appid&0xffffffu)));
}
// A validated Steam host's command line can rule out this game's PID. This
// verdict only enables a read; it never grants admission to either host.
static bool foreignMenuHost(const facts::HostInspection& host,DWORD gamePid,DWORD steamPid,DWORD hostPid,
    std::uint64_t reportedId) noexcept {
    const auto& args=host.parsedArguments;
    return host.rejection==facts::HostRejection::RegistrationUnknown&&args&&
        args->steamPid==steamPid&&args->gameId==reportedId&&args->gamePid&&
        args->gamePid!=gamePid&&args->gamePid!=steamPid&&args->gamePid!=hostPid;
}
// An inspected candidate can be excluded from the read-only recheck gate
// by a different game PID or a verified host instance older than the game.
// Unknown registrations remain ambiguous.
using ForeignMenuHosts=std::array<bool,16>;
static bool onlyUnrelatedMenuBrowsers(const json& rows,const facts::TrackerIdentity& tracker,bool lockedNativeQam,
    const ForeignMenuHosts& foreignHosts = {}) {
    if(!rows.is_array()||rows.size()>foreignHosts.size())return false;
    const auto positiveUint=[](const json& row,const char* key){
        const auto field=row.find(key);
        if(field==row.end()||!field->is_number_unsigned())return std::uint32_t{0};
        const auto value=field->get<std::uint64_t>();
        return value<=MAXDWORD?static_cast<std::uint32_t>(value):std::uint32_t{0};
    };
    for(std::size_t index=0;index<rows.size();++index){
        const auto& row=rows[index];
        if(!row.is_object())return false;
        const auto app=positiveUint(row,"appid");
        const auto full=row.find("gameid64");
        std::uint64_t id=0;
        if(!app||full==row.end()||!full->is_string()||
           !ymcc::sleepsteam::unsignedDecimal(full->get_ref<const std::string&>(),id))return false;
        if((!exactGameId(app,id)&&!(foreignHosts[index]&&sameCardOverlayRegistration(tracker,app,id)))||
           (menuRegistrationCandidate(tracker,lockedNativeQam,app,id)&&!foreignHosts[index]))return false;
        const auto type=row.find("browserType"),mode=row.find("uiMode");
        if(type==row.end()||!type->is_number_integer()||*type!=0||mode==row.end()||!mode->is_number_integer()||*mode!=4||
           !positiveUint(row,"hostPid")||!positiveUint(row,"browserId"))return false;
    }
    return true;
}
static bool presentationWindow(HWND window,DWORD pid,bool allowIconic) {
    return isUsableFocusWindow(window,pid,allowIconic)&&!GetWindow(window,GW_OWNER)&&
        !(GetWindowLongPtrW(window,GWL_EXSTYLE)&WS_EX_NOACTIVATE);
}
static HWND uniquePresentationWindow(DWORD pid) {
    struct Candidate {DWORD pid;HWND window=nullptr;bool ambiguous=false;};
    Candidate found{pid};
    const auto complete=EnumWindows([](HWND window,LPARAM value)->BOOL{
        auto& found=*reinterpret_cast<Candidate*>(value);
        if(!presentationWindow(window,found.pid,true))return TRUE;
        if(found.window){found.ambiguous=true;return FALSE;}
        found.window=window;return TRUE;
    },reinterpret_cast<LPARAM>(&found));
    return complete&&!found.ambiguous?found.window:nullptr;
}
// Once the original Wake has finished, a current manual press can request a
// fresh Valve overview. This spends no native publication or launch rights.
static const char* refreshCapturedShortcut(DWORD account,DWORD gamePid,ULONGLONG gameBirth,
    DWORD steamPid,ULONGLONG steamBirth,DWORD appid,ULONGLONG power,ULONGLONG epoch,bool steamButton,
    const std::function<bool()>& held,const auto& process,bool awaitingWake,json& menuTarget){
    namespace sleep=SleepSteamRecovery;
    const auto original=sleep::capturedFor(power);
    // A foreground button can outlive the sleep capture. Only the live
    // overview read may use this gesture's own process lease. It cannot
    // create wake evidence, replace a mismatched capture or launch a game.
    const bool liveOnly=!original.request;
    if(!liveOnly&&(awaitingWake||original.configEpoch!=epoch||original.game.pid!=gamePid||
       original.game.created!=gameBirth||original.client.pid!=steamPid||original.client.created!=steamBirth||
       original.client.account!=account||!sleep::flag(original.targetSelection,"jointBindingVerified")||
       !sleep::flag(original.targetSelection,"sharedCandidateMatched")))return "capture-mismatch";
    const auto liveCurrent=[&]{return sleepSteamRecoveryAllows(power,epoch)&&sharedSleepWakeClassified(power)&&
        g_powerLifecycle.load()==PowerLifecycle::Ready&&process&&process->registryAccountCurrent();};
    if(liveOnly&&(!held()||!liveCurrent()))return "manual-scope-retired";
    const auto client=liveOnly?sleep::session():original.client;
    if(client.pid!=steamPid||client.created!=steamBirth||client.account!=account)return "manual-session-changed";
    const auto current=[&]{return held()&&(liveOnly?liveCurrent():
        sleepSteamWakeOperationAllows(power,epoch)&&sleep::originalTargetCurrent(original))&&sleep::sameSession(client);};
    if(!current())return "capture-retired";
    // A fresh Steam press may follow a completed QAM read once. While the
    // request runs, neither button can start a second one or block behind it.
    static std::mutex gate;
    static ULONGLONG lastPower=0,lastTick=0,lastBirth=0;
    static bool lastSteamButton=false;
    std::unique_lock lock(gate,std::try_to_lock);
    if(!lock.owns_lock())return "coalesced";
    const auto now=GetTickCount64();
    if(lastPower==power&&lastBirth==gameBirth&&lastTick&&now-lastTick<5000&&
       (!steamButton||lastSteamButton))return "coalesced";
    lastPower=power;lastTick=now;lastBirth=gameBirth;lastSteamButton=steamButton;
    const auto admit=[&]{
        if(!current())return false;
        if(!liveOnly)return sleep::nativePrimaryAllowsOriginal(client,original.game,
            appid,true,current,original.selectedProcess)&&current();
        const auto& game=process->selectedGameWitness();
        return game.pid==gamePid&&game.created==gameBirth&&
            sleep::nativePrimaryAllowsOriginal(client,{game.pid,game.created,game.image},
                appid,true,current,process)&&current();
    };
    const auto reply=sleep::liveRequest(client,{{"operation","sleep.reconcile"},
        {"appids",json::array({appid})},{"contactRecovery",true},{"manualCardRefresh",true},{"steamButtonRefresh",steamButton},
        {"contactProof",{{"connected",true},
            {"appid",appid},{"pid",gamePid},{"created",std::to_string(gameBirth)},{"power",std::to_string(power)}}}},admit,nullptr,nullptr,current);
    if(!current())return "capture-retired";
    // Win5: a manual read can land between the loss fallback and the
    // scheduled automatic read. Only an actual complete, still-stopped
    // response for the captured game may move the pacing clock.
    const auto contract=reply.find("rescopeContract");
    if(contract!=reply.end()&&contract->is_object()){
        const auto refresh=contract->find("overviewRefresh");
        if(refresh!=contract->end()&&*refresh=="coalesced")menuTarget["cardOverview"]="coalesced";
        else if(refresh!=contract->end()&&*refresh=="complete"){
            menuTarget["cardOverview"]=contract->value("overviewTarget",json{})=="local-11"?"complete-local-11":"complete";
            const auto contact=reply.find("contactRecovery"),after=reply.find("after");
            if(!liveOnly&&sleep::flag(reply,"mutated")&&reply.value("reason",json{})=="steam-contact-rescope-not-confirmed"&&
               contact!=reply.end()&&sleep::flag(*contact,"requested")&&sleep::flag(*contact,"proofAccepted")&&
               after!=reply.end()&&after->contains("overviews")){
                const auto& rows=after->at("overviews");
                if(rows.is_array()&&rows.size()==1&&rows.front().is_object()){
                    const auto& card=rows.front();
                    if(card.value("appid",json{})==appid&&card.value("localDisplayStatus",json{})==11&&
                       card.value("inRunningList",json{})==false&&card.value("gameidString",json{})==
                           std::to_string((std::uint64_t{appid}<<32)|0x02000000ULL))
                        SleepRecoveryAuto::noteManualContact(power,epoch,appid,gamePid,gameBirth);
                }
            }
        }
    }
    if(!ymcc::sleepsteam::confirmedContact(reply,appid))return "not-confirmed";
    return sleep::flag(reply,"ok")&&sleep::flag(reply,"runtimeAccepted")?"running-confirmed":"not-confirmed";
}
static bool noTrackedMenuPid(const facts::TrackerSnapshot& observed,DWORD pid) noexcept {
    const auto source=observed.parsedSource.get();
    if(observed.status!=facts::TrackerStatus::ParserUnknown||!observed.observation.metadataComplete||
       !source||!source->sourceRevision||source->sourceRevision!=observed.observation.sourceRevision)return false;
    const auto absent=[&](const facts::TrackerScopeProjection& scope){
        return scope.inventory.complete&&scope.binding.status=="unknown"&&
            std::none_of(scope.inventory.members.begin(),scope.inventory.members.end(),
                [&](const auto& row){return row.pid==pid;});
    };
    return pid&&absent(source->processLifetime)&&absent(source->runningList);
}
// Only used on a manual foreground QAM miss. A log encoding discrepancy
// can constrain an existing, independently pinned receiver, never establish
// a tracker binding, authorize a card repair or become a sleep target.
static bool menuPathSpelling(const std::wstring& image,std::string_view logged,bool retail,bool exactOnly=false){
    if(image.empty()||image.size()>32767||image.find(L'\0')!=image.npos||
       logged.empty()||logged.size()>4*32767||logged.find('\0')!=logged.npos)return false;
    const auto normalize=[](std::wstring path){
        std::replace(path.begin(),path.end(),L'/',L'\\');
        if(path.starts_with(L"\\\\?\\")){
            if(path.size()>=8&&CompareStringOrdinal(path.data()+4,4,L"UNC\\",4,TRUE)==CSTR_EQUAL)
                path.replace(0,8,L"\\\\");
            else path.erase(0,4);
        }
        return path;
    };
    const auto wanted=normalize(image);
    const auto file=wanted.rfind(L'\\');
    if(file==wanted.npos||file+1==wanted.size()||
       (!(wanted.size()>3&&wanted[1]==L':'&&wanted[2]==L'\\')&&!wanted.starts_with(L"\\\\")))return false;
    const auto decode=[](UINT cp,std::string_view bytes)->std::wstring{
        const auto n=static_cast<int>(bytes.size());
        const int count=MultiByteToWideChar(cp,MB_ERR_INVALID_CHARS,bytes.data(),n,nullptr,0);
        if(count<=0||count>32767)return {};
        std::wstring text(count,L'\0');
        if(MultiByteToWideChar(cp,MB_ERR_INVALID_CHARS,bytes.data(),n,text.data(),count)!=count)return {};
        return text;
    };
    const auto same=[&](const std::wstring& path){
        return wanted.size()==path.size()&&CompareStringOrdinal(wanted.data(),static_cast<int>(wanted.size()),
            path.data(),static_cast<int>(path.size()),TRUE)==CSTR_EQUAL;
    };
    const auto utf=decode(CP_UTF8,logged);
    if(exactOnly)return !utf.empty()&&same(normalize(utf));
    if(!utf.empty()){
        auto path=normalize(utf);
        if(same(path))return true;
        // Retail launchers can spell the child as D:\game\steam\..\platform\game.exe.
        // Collapse one ordinary directory only, never resolve against the CWD,
        // access the filesystem, or combine traversal with lossy path matching.
        const auto parent=path.find(L"\\..\\");
        if(parent!=path.npos){
            if(!retail||parent<=3||path[1]!=L':'||path[2]!=L'\\'||
               path.find_first_of(L":?*\"<>|\ufffd",2)!=path.npos||
               path.find(L"\\\\",2)!=path.npos||path.find(L"\\.\\")!=path.npos||
               path.find(L"\\..\\",parent+3)!=path.npos)return false;
            const auto prev=path.rfind(L'\\',parent-1);
            if(prev==path.npos||prev<2||parent<=prev+1||path[parent-1]==L'.'||path[parent-1]==L' ')return false;
            path.erase(prev,parent+3-prev);
            return same(path);
        }
        // A loss marker may stand for ONE non-ASCII scalar in a directory.
        // Preserve every separator, all ASCII, and the entire executable name.
        if(path.find_first_of(L"?\ufffd")!=path.npos){
            std::wstring restored;
            restored.reserve(wanted.size());
            for(wchar_t ch:path){
                if(ch==L'?'||ch==L'\ufffd'){
                    const auto i=restored.size();
                    if(i>=file||wanted[i]<128)return false;
                    restored.push_back(wanted[i]);
                    if(IS_HIGH_SURROGATE(wanted[i])&&i+1<file&&IS_LOW_SURROGATE(wanted[i+1]))
                        restored.push_back(wanted[i+1]);
                }else restored.push_back(ch);
            }
            return same(restored);
        }
    }
    // Strict round trips only. Decode legacy bytes BEFORE folding separators:
    // 0x5c can be the second byte of a Chinese character. No best-fit mapping.
    if(std::none_of(logged.begin(),logged.end(),[](unsigned char c){return c>=128;}))return false;
    const UINT acp=GetACP();
    for(const UINT cp:{936u,1252u,(acp==936||acp==1252)?CP_UTF8:acp}){
        if(cp==CP_UTF8)continue;
        const auto legacy=utf.empty()?decode(cp,logged):std::wstring{};
        const auto& text=utf.empty()?legacy:utf;
        if(text.empty())continue;
        BOOL lossy=FALSE;
        std::string encoded(text.size()*2,'\0');
        const int n=WideCharToMultiByte(cp,WC_NO_BEST_FIT_CHARS,text.data(),static_cast<int>(text.size()),
            encoded.data(),static_cast<int>(encoded.size()),nullptr,&lossy);
        if(!n||lossy)continue;
        encoded.resize(n);
        if(utf.empty()){
            if(encoded==logged&&same(normalize(text)))return true;
        }else if(decode(cp,encoded)==text&&same(normalize(decode(CP_UTF8,encoded))))return true;
    }
    return false;
}
static facts::TrackerIdentity menuPathConstraint(const facts::TrackerSnapshot& observed,DWORD pid,ULONGLONG edgeTime){
    const auto* source=observed.parsedSource.get();
    const auto& game=observed.key.observation.selectedGame;
    if(!pid||game.pid!=pid||observed.status!=facts::TrackerStatus::ParserUnknown||
       !observed.observation.metadataComplete||!source||!source->sourceRevision||
       source->sourceRevision!=observed.observation.sourceRevision||observed.earliestLocalSecond.empty())return {};
    const auto rowFor=[&](const facts::TrackerScopeProjection& scope){
        const auto& rows=scope.inventory.members;
        if(!scope.inventory.complete||scope.inventory.sourceRevision!=source->sourceRevision||
           scope.binding.sourceRevision!=source->sourceRevision||scope.binding.status!="unknown")return rows.end();
        auto found=rows.end();
        for(auto it=rows.begin();it!=rows.end();++it)if(it->pid==pid){
            if(found!=rows.end()||it->identityConflict||!it->sourceLine||!it->fullGameIdKnown||
               !exactGameId(it->appid,it->fullGameId)||it->at<observed.earliestLocalSecond)return rows.end();
            found=it;
        }
        return found;
    };
    const auto lifetime=rowFor(source->processLifetime),running=rowFor(source->runningList);
    if(lifetime==source->processLifetime.inventory.members.end()||running==source->runningList.inventory.members.end()||
       lifetime->sourceLine!=running->sourceLine||lifetime->appid!=running->appid||
       lifetime->fullGameId!=running->fullGameId||lifetime->at!=running->at||lifetime->path!=running->path||
       observed.latestLocalSecond.empty())return {};
    const bool late=lifetime->at>observed.latestLocalSecond;
    if(late){
        // Steam may register the game 8-9 s after starting its script. Only
        // this foreground QAM can use the late row, and only as a constraint
        // on an existing exact host. Do not widen the shared tracker window.
        if(!facts::fullShortcutIdentity(lifetime->fullGameId)||!game.birth||edgeTime<game.birth)return {};
        constexpr ULONGLONG maxDelay=15*10000000ULL;
        const auto through=SleepSteamRecovery::localSecond(game.birth+(std::min)(edgeTime-game.birth,maxDelay));
        if(through.empty()||lifetime->at>through)return {};
        // The same single script launch must remain in both inventories,
        // preceding the child and within the original process birth window.
        const auto anchor=[&](const facts::TrackerScopeProjection& scope){
            unsigned line=0;
            for(const auto& row:scope.inventory.members){
                if(row.appid!=lifetime->appid||row.pid==pid||row.at<observed.earliestLocalSecond||
                   row.at>observed.latestLocalSecond)continue;
                if(line||!row.pid||row.identityConflict||!row.sourceLine||row.sourceLine>=lifetime->sourceLine||
                   !row.fullGameIdKnown||row.fullGameId!=lifetime->fullGameId||
                   !ymcc::sleepsteam::pathKey(row.path).ends_with("\\wscript.exe"))return 0u;
                line=row.sourceLine;
            }
            return line;
        };
        const auto line=anchor(source->processLifetime);
        if(!line||line!=anchor(source->runningList))return {};
    }
    if(!menuPathSpelling(game.exactPath,lifetime->path,lifetime->appid==lifetime->fullGameId,late))return {};
    return {lifetime->appid,lifetime->fullGameId};
}
// Launchers can log "..\bin\game.exe" or just a sibling executable.
// Reconstruct the full path from one earlier same-app launch, never
// compare basenames alone. This is only a constraint on an
// existing receiver, never a tracker binding or permission to publish a card.
static DWORD relativeMenuApp(const facts::TrackerSnapshot& observed,DWORD pid){
    const auto* source=observed.parsedSource.get();
    const auto& game=observed.key.observation.selectedGame;
    if(!pid||pid!=game.pid||game.exactPath.empty()||observed.status!=facts::TrackerStatus::ParserUnknown||
       !observed.observation.metadataComplete||!source||!source->sourceRevision||
       source->sourceRevision!=observed.observation.sourceRevision||observed.earliestLocalSecond.empty())return 0;
    // Both inventories live in this immutable snapshot. Reuse only the path
    // comparison; each scope must still establish identity and uniqueness.
    std::string_view matchedLauncher,matchedChild;
    const auto match=[&](const facts::TrackerScopeProjection& scope)->DWORD{
        if(!scope.inventory.complete||scope.binding.status!="unknown")return 0;
        const auto& rows=scope.inventory.members;
        const auto child=std::find_if(rows.begin(),rows.end(),[&](const auto& row){return row.pid==pid;});
        if(child==rows.end()||child->identityConflict||!child->fullGameIdKnown||!child->appid||
           child->appid>0xffffffu||child->fullGameId!=child->appid||child->at<observed.earliestLocalSecond||
           child->at>observed.latestLocalSecond)return 0;
        // Ubisoft may log only this flag for the replacement PID. In that
        // case require a prior complete image, not merely its directory.
        const bool sameImage=child->path=="-uplay_steam_mode";
        const bool up=child->path.starts_with("..\\");
        const size_t skip=up?3u:child->path.starts_with(".\\")?2u:0u;
        const auto tail=std::string_view(child->path).substr(skip);
        if(tail.empty()||tail.find_first_of(":/\0",0,3)!=tail.npos||tail.find("..")!=tail.npos)return 0;
        if(!up&&!sameImage&&(tail.find('\\')!=tail.npos||tail.size()<=4||
           ymcc::sleepsteam::pathKey(std::string(tail.substr(tail.size()-4)))!=".exe"))return 0;
        unsigned matches=0;
        for(const auto& row:rows){
            if(&row==&*child)continue;
            if(row.pid==pid)return 0;
            if(row.appid!=child->appid||!row.pid||row.identityConflict||!row.fullGameIdKnown||
               row.fullGameId!=child->fullGameId||!row.sourceLine||row.sourceLine>=child->sourceLine||
               row.at.empty()||row.at>child->at||row.path.size()<4||row.path.compare(1,2,":\\")!=0)continue;
            // Several earlier PIDs may carry the same exact image. They
            // are not possible receiver PIDs; only the foreground one is.
            if(sameImage&&matches)continue;
            if(row.path==matchedLauncher&&child->path==matchedChild){
                if(++matches>1)return 0;
                continue;
            }
            const auto file=row.path.rfind('\\');
            if(file==std::string::npos||file+1>=row.path.size())continue;
            const auto parent=up?row.path.rfind('\\',file-1):file;
            if(parent==std::string::npos||(up&&file<=parent+1))continue;
            const auto length=sameImage?row.path.size():parent+1+tail.size();
            if(length>32767||length<game.exactPath.size())continue;
            std::string path;
            path.reserve(length);
            if(sameImage)path=row.path;
            else path.append(row.path,0,parent+1).append(tail);
            if(path.find('\0')!=std::string::npos)continue;
            std::wstring wide(path.size(),L'\0');
            const int count=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,path.data(),static_cast<int>(path.size()),
                wide.data(),static_cast<int>(wide.size()));
            if(count>0&&static_cast<size_t>(count)==game.exactPath.size()&&
               CompareStringOrdinal(wide.data(),count,game.exactPath.data(),count,TRUE)==CSTR_EQUAL){
                if(++matches>1)return 0;
                matchedLauncher=row.path;
                matchedChild=child->path;
            }
        }
        return matches==1?child->appid:0;
    };
    const auto app=match(source->processLifetime);
    return app&&app==match(source->runningList)?app:0;
}
static json run(DWORD account,json request,const std::function<bool()>& allowed,
    ULONGLONG coldDeadline,unsigned long long requestRevision,const NativeSteamQamOrigin* origin) {
    const auto earlyRefusal=[](const char* reason,const char* stage=nullptr){
        json result={{"ok",false},{"mutated",false},{"requestDispatched",false},{"reason",reason}};
        if(stage)result["stage"]=stage;
        return result;
    };
    const bool mustKeepGame=request.value("nativeQamMustKeepGame",false);
    request.erase("nativeQamMustKeepGame"); // Native ticket metadata, never sent to Steam.
    request.erase("menuGameExistingReceiverOnly"); // Only this held foreground route can mint the flag.
    request.erase("menuGameOtherBrowser");
    request.erase("menuGameBackgroundBrowser");
    request.erase("menuGameOlderBrowser"); // Only a current host inspection can mint this exclusion.
    using Source=NativeSteamQamOrigin::Source;
    const bool pageQam=origin&&origin->source==Source::YmccGame&&origin->pageQuickAccessTick;
    constexpr ULONGLONG pageFocusConfirmMs=120;
    std::optional<ymcc::menupopup::GestureWindow> popupGestureWindow;
    HWND presentedWindow=nullptr;
    DWORD presentedThread=0;
    const auto pageGestureFresh=[&]{
        const auto now=GetTickCount64();
        return origin&&origin->pageQuickAccessTick&&now>=origin->pageQuickAccessTick&&
            now-origin->pageQuickAccessTick<=ymcc::screenpads::kMenuSignalMaxMs;
    };
    const auto originCurrent=[&]{
        if(!origin)return true;
        const auto now=GetTickCount64();
        if(!origin->edgeTime||now<origin->edgeTick||now-origin->edgeTick>ymcc::screenpads::kMenuSignalMaxMs)return false;
        if(presentedWindow){
            DWORD pid=0;
            if(!pageGestureFresh()||GetForegroundWindow()!=presentedWindow||
               GetWindowThreadProcessId(presentedWindow,&pid)!=presentedThread||pid!=origin->gamePid||IsIconic(presentedWindow))return false;
        }else if(!origin->current())return false;
        return nativeSteamQamSelectionCurrent(*origin);
    };
    const auto actionCurrent=[&]{return allowed&&allowed()&&originCurrent();};
    const auto original=[&]{
        if(origin)return earlyRefusal("steam-menu-game-origin-unqualified");
        if(mustKeepGame)return earlyRefusal("steam-menu-game-original-route-lost");
        return steamLiveRequest(account,request,allowed);
    };
    if(origin){
        if(mustKeepGame||request.value("operation",std::string())!="menu.button"||
           request.value("menu",std::string())!="quick-access")return earlyRefusal("steam-qam-origin-no-replay");
        if(!actionCurrent())return earlyRefusal("steam-menu-game-origin-changed");
        if(origin->source==Source::SteamMain||origin->source==Source::YmccIdle||origin->source==Source::NeptuneIdle){
            const auto identity=g_steamSettingsObserver.identitySnapshot();
            if(!identity||identity->presence!=1||!identity->session.pid||!identity->session.created||
               identity->session.created>origin->edgeTime)return earlyRefusal("steam-qam-main-session-unavailable");
            const auto mainCurrent=[&]{return actionCurrent()&&g_steamSettingsObserver.sameIdentityEpoch(identity)&&
                (origin->source==Source::YmccIdle||origin->source==Source::NeptuneIdle||(origin->steamBirth==identity->session.created&&
                 origin->steamMainProcess&&nativeSteamQamMainSurface(origin->window)&&
                 WaitForSingleObject(origin->steamMainProcess.get(),0)==WAIT_TIMEOUT));};
            // Preserve the original gesture across CDP queuing and first-plugin wait.
            FILETIME wall{};GetSystemTimePreciseAsFileTime(&wall);
            const auto stamp=(static_cast<std::uint64_t>(wall.dwHighDateTime)<<32)|wall.dwLowDateTime;
            const auto edge=menuGestureWire(origin->edgeTime,origin->edgeTick,stamp,GetTickCount64(),ymcc::screenpads::kMenuSignalMaxMs);
            if(!edge)return earlyRefusal("steam-qam-main-edge-expired");
            request["qamEdge"]={{"issuedAt",edge->issuedAt},{"deadline",edge->deadline}};
            request["qamRoute"]="steam-main";
            return steamLiveRequest(account,request,mainCurrent,mainCurrent);
        }
        if(origin->source==Source::YmccUnknown)return earlyRefusal("steam-menu-game-ymcc-selection-unconfirmed");
    }
    if(!enabled.load()||g_aiFanMockSession.isolated){
        return origin?earlyRefusal("steam-qam-game-route-disabled"):original();
    }
    if(!actionCurrent())return original();
    const auto foreground=origin?(origin->gamePid?origin->gamePid:origin->windowPid):foregroundPid();
    if(!foreground)return original();
    const auto targetCurrent=[&]{return origin?originCurrent():foregroundPid()==foreground;};
    NativeDetectedGame selected;
    std::vector<std::wstring> excludes,whitelist,configured;
    unsigned long long rules=0;
    try {
        std::lock_guard lock(g_gameRulesMx);
        nativeRefreshGameRulesEpochFromDiskLocked();
        sgReadRecognitionGameRules(excludes,whitelist);
        configured=nativeConfiguredGameExes();
        rules=g_gameRulesEpoch.load(std::memory_order_acquire);
    }catch(...){return origin?earlyRefusal("steam-menu-game-rules-unavailable"):original();}
    // Preserve the unique game layer's explicit foreground qualification.
    // Foreground B never borrows global A's selection generation or identity.
    const auto scan=nativeScanGameOnePid(foreground,L"",excludes,whitelist,configured,&selected);
    if(!targetCurrent())return origin?earlyRefusal("steam-menu-game-origin-changed"):original();
    if(scan!=NativeOnePidResult::Ok){
        if(!origin)return original();
        auto result=earlyRefusal("steam-menu-game-target-unavailable","menu-game-target-selection");
        // Preserve the scanner's verdict only. Rejected also covers exited processes.
        const char* verdict=scan==NativeOnePidResult::Rejected?"rejected":
            scan==NativeOnePidResult::NameUnavailable?"name-unavailable":"unavailable";
        try{result["menuTarget"]={{"foregroundScan",verdict},{"buttonDispatch","not-invoked"}};}
        catch(...){} // Optional diagnostics cannot change the refusal.
        return result;
    }
    if(scriptMenuTarget(selected.path))return earlyRefusal("steam-menu-game-script-target-excluded");
    if(origin&&!origin->matchesGameInstance(selected.pid,selected.processCreated))
        return earlyRefusal("steam-menu-game-origin-instance-changed");
    const auto noGameRoute=[&](const char* reason){return origin?earlyRefusal(reason):original();};
    ymcc::sleeppower::SharedPowerV1 powerScope;
    if(!captureSharedPowerLifecycle(powerScope))return noGameRoute("steam-menu-game-power-unavailable");
    const auto power=powerScope.generation;
    const auto scope=nativeGameFactScope(selected,rules,power);
    if(!scope)return noGameRoute("steam-menu-game-scope-unavailable");
    const Process game{selected.pid,selected.processCreated,selected.path};
    const auto identity=g_steamSettingsObserver.identitySnapshot();
    if(!identity||identity->presence!=1||!identity->session.pid||!identity->session.created||identity->session.root.empty()){
        g_steamSettingsObserver.requestIdentityRefresh();return noGameRoute("steam-menu-game-steam-unavailable");
    }
    if(origin&&identity->session.created>origin->edgeTime)return earlyRefusal("steam-qam-steam-instance-changed");
    const DWORD active=identity->currentRegistryAccountKnown()?identity->session.account:0;
    if(active&&account&&active!=account)return noGameRoute("steam-menu-game-account-changed");
    const auto epoch=configEpoch.load();
    const auto recoveryEpoch=g_sleepRecoveryAutoConfigEpoch.load();
    struct RequestScope {
        const NativeGameFactScope game;
        const std::shared_ptr<const ymcc::steamsession::IdentitySnapshot> steam;
        const unsigned long long config,request;
        RequestScope(const NativeGameFactScope& selected,
            std::shared_ptr<const ymcc::steamsession::IdentitySnapshot> identity,
            unsigned long long revision,unsigned long long originalRequest)
            :game(selected),steam(std::move(identity)),config(revision),request(originalRequest){}
    };
    const auto owned=std::make_shared<const RequestScope>(*scope,identity,epoch,requestRevision);
    // Own the values even though the public API only borrows this pure guard
    // synchronously. Actual allowed/foreground stay on this action stack.
    const auto pureCurrent=[owned,powerScope]{
        return enabled.load()&&configEpoch.load()==owned->config&&nativeGameFactScopeCurrent(owned->game)&&
            sharedPowerLifecycleCurrent(powerScope)&&
            g_steamSettingsObserver.sameIdentityEpoch(owned->steam);
    };
    facts::TrackerRequestContext context;
    context.configRevision=owned->config;context.requestRevision=owned->request;
    const auto association=GameSteamContext::observeForConsumer(owned->game,std::move(context),coldDeadline,pureCurrent);
    json qualifiedMenuRequest; // Unknown until this action has one qualified host/browser.
    json presentation;
    json publication;
    bool publicationPaused=false;
    HostSelectionObservation hostSelection; // Fixed-size values; no reads or leases.
    const auto finish=[&](json result){
        if(result.is_object()){
            const char* kind="Unavailable";
            switch(association.kind){
            case GameSteamContext::ConsumerStatus::CachedAssociation:kind="CachedAssociation";break;
            case GameSteamContext::ConsumerStatus::ObservedAssociation:kind="ObservedAssociation";break;
            case GameSteamContext::ConsumerStatus::ObservedNegative:kind="ObservedNegative";break;
            case GameSteamContext::ConsumerStatus::Timeout:kind="Timeout";break;
            case GameSteamContext::ConsumerStatus::Cancelled:kind="Cancelled";break;
            default:break;
            }
            // Bounded provenance for this original click. Never export raw
            // source bytes or mistake cached source work for this request.
            result["menuGameAssociation"]={{"kind",kind},{"reason",association.reason?association.reason:"association-unavailable"},
                {"requestId",std::to_string(association.requestReceipt.demandId)},
                {"flightSequence",std::to_string(association.requestReceipt.flightSequence)},
                {"readsStarted",association.requestReceipt.readsStarted},{"gamePid",game.pid},
                {"gameCreated",std::to_string(game.created)},{"originalRequestRevision",std::to_string(requestRevision)}};
            if (association.kind == GameSteamContext::ConsumerStatus::ObservedNegative &&
                association.observation && association.observation->status == facts::TrackerStatus::ParserUnknown) {
                result["menuGameAssociation"]["parserOutcomeV1"] = "unknown-binding";
            }
        }
        return result;
    };
    const auto finishWithContext=[&](json result){
        result=finish(std::move(result));
        try {
            result["menuGameAction"]={{"schema",1},{"identityState",qualifiedMenuRequest.is_object()?"qualified-request":"unknown"},
                {"qualifiedRequest",qualifiedMenuRequest},{"gameScopePowerGeneration",std::to_string(power)},
                {"powerSource","native-game-scope-at-run"},{"rulesEpoch",std::to_string(rules)},
                {"configEpoch",std::to_string(epoch)},{"originalRequestRevision",std::to_string(requestRevision)},
                {"writerProcessCreated100ns",nullptr}};
            if(hostSelection.uiReadAttempted)
                result["menuGameAction"]["hostSelection"]=hostSelection.projection();
            if(publication.is_object()){
                publication["paused"]=publicationPaused;
                result["menuGameAction"]["publication"]=publication;
            }
            if(presentation.is_object()) result["qamGamePresentation"]=presentation;
        }catch(...){} // Diagnostic failure never changes the original action result.
        return result;
    };
    const auto refused=[&](const char* reason,const char* stage=nullptr){
        return finishWithContext(earlyRefusal(reason,stage));
    };
    const auto cancelled=[&]{return refused("steam-menu-game-context-changed");};
    if(!pureCurrent()||!allowed()||!targetCurrent())return cancelled();
    using Kind=GameSteamContext::ConsumerStatus;
    if(association.kind==Kind::Unavailable||association.kind==Kind::Timeout||association.kind==Kind::Cancelled)
        return refused(association.reason?association.reason:"steam-menu-game-association-unavailable");
    const auto& key=association.key;
    if(!key||facts::trackerSteamReceipt(identity)!=key->facts().steam||
       key->facts().selectedGame.pid!=game.pid||key->facts().selectedGame.birth!=game.created||
       key->facts().rulesEpoch!=rules||key->facts().powerGeneration!=power)
        return cancelled();
    const bool negative=association.kind==Kind::ObservedNegative;
    const auto trackedGame=association.association;
    if(negative){
        const auto& observed=association.observation;
        if(trackedGame||!observed||!(observed->key.observation==key->facts())||
           !observed->observation.readAttempted||!observed->provenance.sourceReadThisFlight||
           association.requestReceipt.phase!=facts::TrackerFlightPhase::Failed||
           association.requestReceipt.flightSequence!=observed->provenance.flight.flightSequence)
            return refused("steam-menu-game-negative-source-unconfirmed");
    }else if((association.kind!=Kind::CachedAssociation&&association.kind!=Kind::ObservedAssociation)||
       !trackedGame||!trackedGame->hasHistoricalBinding()||!trackedGame->exactPath||
       trackedGame->scope!=facts::TrackerObservationPolicy::ProcessOnlyObservation||
       !trackedGame->accountUnknown||trackedGame->processValidated||trackedGame->provenance.currentSource||
       !(trackedGame->key.observation==key->facts())||!exactGameId(trackedGame->trackerAppId,trackedGame->fullGameId))
        return refused("steam-menu-game-association-unconfirmed");
    auto process=facts::processOwner().acquire(g_steamSettingsObserver,identity,game);
    if(!process)return refused("steam-menu-game-action-process-unavailable");
    const auto current=[&]{
        return pureCurrent()&&allowed()&&targetCurrent()&&process->current();
    };
    if(!current())return cancelled();
    hostSelection.uiReadAttempted=true;
    json readRequest={{"operation","menu.inspect"},{"menu","quick-access"},{"menuGameRead",true}};
    const bool probePublication=origin&&!negative&&
        (origin->source==Source::Foreground||(pageQam&&pageGestureFresh()));
    // Home keeps its ordinary route. Use the original enqueue time from
    // nativeSteamMenuColdDeadline, never grant a new gesture on worker entry.
    constexpr auto coldCap=GameSteamContext::consumerWaitCapMs;
    const auto homeEdge=!origin&&coldDeadline>coldCap&&active&&account==active&&!negative&&
        request.value("operation",json())=="menu.button"&&request.value("menu",json())=="main"&&
        facts::fullShortcutIdentity(trackedGame->fullGameId)?coldDeadline-coldCap:0;
    if(probePublication||homeEdge)readRequest["menuGamePublicationHint"]={{"appid",trackedGame->trackerAppId},
        {"gameid64",std::to_string(trackedGame->fullGameId)}};
    auto read=[&]{
        if(!origin)return steamLiveRequest(account,std::move(readRequest),current);
        constexpr ULONGLONG limit=ymcc::screenpads::kMenuSignalMaxMs;
        const auto reserve=350+(pageQam?pageFocusConfirmMs+30:0);
        const auto end=origin->edgeTick+(limit-reserve);
        // Leave the original dispatch (and page presentation) its own time.
        // Lend the absolute deadline only to this synchronous, read-only call.
        ymcc::steamlive::listenersource::Deadline readDeadline(end);
        const auto readCurrent=[&]{return end>=origin->edgeTick&&
            GetTickCount64()<ymcc::steamlive::listenersource::operationEnd&&current();};
        return steamLiveRequest(account,std::move(readRequest),readCurrent,readCurrent);
    }();
    hostSelection.uiReadReturned=true;
    if(read.contains("menuGameBrowsers")&&read["menuGameBrowsers"].is_array())
        hostSelection.uiRowCount=read["menuGameBrowsers"].size();
    if(!current())return cancelled();
    if(!read.is_object()||read.value("ok",json())!=true||read.value("mutated",json())!=false){
        const char* stage="qam-inspect-failed";
        if(read.is_object()&&read.value("ok",json())==false&&read.value("mutated",json())==false){
            const auto why=read.find("reason");
            if(why!=read.end()){
                if(*why=="live-busy")stage="qam-inspect-busy";
                else if(*why=="live-timeout"||*why=="live-ui-read-timeout"||
                        (*why=="live-read-unavailable"&&read.value("menuReadTimedOut",json())==true))stage="qam-inspect-timeout";
                else if(*why=="steam-menu-game-read-unavailable")stage="qam-inspect-unavailable";
            }
        }
        return refused("steam-menu-game-ui-unavailable",stage);
    }
    const auto accountField=read.find("observedAccount");
    if(accountField==read.end()||!accountField->is_number_unsigned()||*accountField>MAXDWORD)
        return refused("steam-menu-game-ui-unavailable");
    const auto observedAccount=accountField->get<DWORD>();
    if(!observedAccount||
       (account&&observedAccount!=account)||(active&&observedAccount!=active)||
       !read.contains("menuGameBrowsers")||!read["menuGameBrowsers"].is_array()||read["menuGameBrowsers"].size()>16)return refused("steam-menu-game-ui-unavailable");
    // Fresh UI account stays independent from the candidate registry account
    // and the ProcessOnly historical association. No invented document proof.
    hostSelection.uiReadQualified=true;
    account=observedAccount;
    bool publicationPending=false;
    if(probePublication||homeEdge)try{
        const auto found=read.find("menuGamePublication");
        if(found!=read.end()&&found->is_object()&&found->contains("runningListed")&&found->contains("displayStatus")){
            const auto status=found->value("displayStatus",json());
            const auto listed=found->value("runningListed",json());
            const auto pending=found->value("pending",json());
            const auto state=found->value("overviewState",json());
            const bool statusBounded=status.is_null()||(status.is_number_unsigned()&&status.get<std::uint64_t>()<=MAXDWORD);
            const bool stateBounded=state=="complete"||((state=="missing"||state=="partial")&&status.is_null());
            if(stateBounded&&statusBounded&&(listed.is_boolean()||listed.is_null())&&pending.is_boolean()&&
               pending==json(listed!=json(true)||(status!=1&&status!=4))){
                publicationPending=pending.get<bool>();
                publication={{"overviewState",state},{"displayStatus",status},{"runningListed",listed},{"pending",pending}};
                if(status.is_null()&&listed==false&&read["menuGameBrowsers"].empty()&&found->value("runningListEmpty",json(false))==true)
                    publication["runningListEmpty"]=true;
                if(status.is_null()&&listed==false&&!read["menuGameBrowsers"].empty()&&found->value("runningListEmptyWithBrowsers",json(false))==true)
                    publication["runningListEmptyWithBrowsers"]=true;
            }
        }
    }catch(...){} // The initial sample never authorizes dispatch.
    // A missing log row can only qualify an existing exact receiver for this
    // foreground gesture. The held host must prove both the game and Steam PID.
    const auto fallback=[&]{if(!current())return cancelled();if(mustKeepGame)return refused("steam-menu-game-original-route-lost");return finishWithContext(steamLiveRequest(account,request,current));};
    const bool existingOnly=negative&&origin&&origin->source==Source::Foreground&&
        request.value("operation",json())=="menu.button"&&request.value("menu",json())=="quick-access";
    facts::TrackerIdentity receiverConstraint{};
    if(existingOnly&&!noTrackedMenuPid(*association.observation,game.pid)){
        if(const auto app=relativeMenuApp(*association.observation,game.pid))receiverConstraint={app,app};
        else receiverConstraint=menuPathConstraint(*association.observation,game.pid,origin->edgeTime);
        if(!receiverConstraint.appid)return refused("steam-menu-game-not-tracked","menu-game-tracker-association");
    }
    if(negative&&!existingOnly)return origin?refused("steam-menu-game-not-tracked","menu-game-tracker-association"):fallback();
    const bool freshAssociation=!negative&&association.kind==Kind::ObservedAssociation&&trackedGame->provenance.sourceReadThisFlight;
    facts::TrackerIdentity tracker=negative?facts::TrackerIdentity{}:
        facts::TrackerIdentity{trackedGame->trackerAppId,trackedGame->fullGameId};
    // A page click can qualify the same host, but cannot dispatch before the
    // selected game window is presented below. Do not give other YMCC origins this route.
    const bool lockedNativeQam=origin&&(origin->source==Source::Foreground||(pageQam&&pageGestureFresh()))&&
        facts::nativeTrackerIdentity(tracker)&&
        request.value("operation",std::string())=="menu.button"&&request.value("menu",std::string())=="quick-access";
    const auto wakeEdge=probePublication?origin->edgeTick:homeEdge;
    const auto stoppedShortcut=[&]{
        return publication.is_object()&&publication.value("overviewState",json())=="complete"&&
            publication.value("displayStatus",json())==11&&publication.value("runningListed",json())==false;
    };
    const auto canHintWake=[&](bool stoppedAtDispatch=false){
        return wakeEdge&&active&&account==active&&
            facts::fullShortcutIdentity(tracker.fullGameId)&&
            request.value("operation",json())=="menu.button"&&
            (homeEdge?(stoppedShortcut()||stoppedAtDispatch):request.value("menu",json())=="quick-access")&&
            GetTickCount64()-wakeEdge<=ymcc::screenpads::kMenuSignalMaxMs;
    };
    const auto hintWake=[&]{
        const auto& client=process->steamWitness();
        return steamOriginalRecoveryRunningLost(game.pid,game.created,client.pid,client.created,
            std::to_string(tracker.fullGameId),tracker.appid,recoveryEpoch,rules,power,wakeEdge);
    };
    std::optional<facts::HostInspection> host;json chosen;unsigned matches=0;
    ForeignMenuHosts foreignHosts{};
    std::size_t foreignHostCount=0;
    json olderBrowser,otherBrowser;
    const json* olderRow=nullptr;
    const json* backgroundRow=nullptr;
    decltype(facts::HostInspection::olderInstance) olderInstance,otherInstance;
    unsigned olderBrowserCount=0;
    struct PendingExactHost { DWORD pid,browser; std::uint64_t birth; facts::TrackerIdentity registration; };
    std::optional<PendingExactHost> pendingExactHost;
    // An existing receiver does not need Running to recheck its same host.
    // For tracked games, a Running row can precede the per-client status.
    const bool trackedHostReady=probePublication&&freshAssociation&&publication.is_object()&&
        publication["overviewState"]=="complete"&&(publication["displayStatus"]==1||publication["displayStatus"]==4||
            (publication["displayStatus"].is_null()&&publication["runningListed"]==true));
    const bool canRecheckExactHost=existingOnly||trackedHostReady;
    const bool freshUnpublishedUi=probePublication&&freshAssociation&&publication.is_object()&&
        (publication.contains("runningListEmpty")||
         ((publication["overviewState"]=="missing"||publication["overviewState"]=="partial")&&publication["runningListed"].is_null()));
    const auto selectMenuHost=[&]{
        // Exclusions apply to this inventory only, never to the prior read.
        otherInstance.reset();
        otherBrowser=nullptr;
        olderBrowser=nullptr;
        olderRow=nullptr;
        backgroundRow=nullptr;
        olderInstance.reset();
        olderBrowserCount=0;
        // A launcher can leave a second overlay for the same Steam AppID.
        // Pin only for exclusion during this foreground gesture, never as a receiver.
        const bool pinOlderNative=read["menuGameBrowsers"].size()>1&&
            ((probePublication&&lockedNativeQam&&origin->source==Source::Foreground)||
             (!origin&&!negative&&nativeHomeButton(request,tracker)));
        const bool pinOlderShortcut=(homeEdge||(probePublication&&origin->source==Source::Foreground))&&
            facts::fullShortcutIdentity(tracker.fullGameId)&&
            (read["menuGameBrowsers"].size()>1||freshUnpublishedUi);
        for(const auto& row:read["menuGameBrowsers"]){
            const auto index=hostSelection.used++;
            auto& hostObservation=hostSelection.rows[index];
            if(!row.is_object())continue;
            const auto browserType=row.find("browserType"),uiMode=row.find("uiMode");
            if(browserType==row.end()||!browserType->is_number_integer()||*browserType!=0||
               uiMode==row.end()||!uiMode->is_number_integer()||*uiMode!=4||
               !row.contains("hostPid")||!row["hostPid"].is_number_unsigned()||!row.contains("browserId")||!row["browserId"].is_number_unsigned()||
               !row.contains("appid")||!row["appid"].is_number_unsigned()||!row.contains("gameid64")||!row["gameid64"].is_string())continue;
            const auto pid=row["hostPid"].get<unsigned long long>(),browser=row["browserId"].get<unsigned long long>(),app=row["appid"].get<unsigned long long>();
            hostObservation.kind=HostRowObservationKind::RegistrationFiltered;
            if(pid&&pid<=MAXDWORD)hostObservation.requestedHostPid=static_cast<DWORD>(pid);
            if(browser&&browser<=MAXDWORD)hostObservation.browserId=static_cast<DWORD>(browser);
            if(app&&app<=MAXDWORD)hostObservation.reportedAppid=static_cast<DWORD>(app);
            std::uint64_t id=0;if(!pid||pid>MAXDWORD||!browser||browser>MAXDWORD||!app||app>MAXDWORD||
               !ymcc::sleepsteam::unsignedDecimal(row["gameid64"].get<std::string>(),id))continue;
            if(receiverConstraint.appid&&(app!=receiverConstraint.appid||id!=receiverConstraint.fullGameId))continue;
            const facts::TrackerIdentity expected=existingOnly?facts::TrackerIdentity{static_cast<std::uint32_t>(app),id}:tracker;
            if(existingOnly?(!exactGameId(expected.appid,id)):
                !menuRegistrationCandidate(tracker,lockedNativeQam,static_cast<std::uint32_t>(app),id))continue;
            const bool pinOlder=(pinOlderNative&&app==tracker.appid&&id==tracker.fullGameId)||
                (pinOlderShortcut&&sameCardOverlayRegistration(tracker,static_cast<std::uint32_t>(app),id));
            auto candidate=process->inspectHost(static_cast<DWORD>(pid),expected,
                facts::ReportedRegistration{static_cast<std::uint32_t>(app),id},lockedNativeQam,pinOlder);
            hostObservation.kind=HostRowObservationKind::Inspected;
            hostObservation.inspection=facts::projectHostInspection(candidate,*process,static_cast<DWORD>(pid));
            // Only this read failed, after the host's process checks. Recheck
            // the same exact registration; an alias or a replacement cannot use it.
            if(canRecheckExactHost&&!publicationPaused&&app==expected.appid&&id==expected.fullGameId&&
               candidate.rejection==facts::HostRejection::CommandLineUnavailable&&
               candidate.hostWitness.pid==pid&&candidate.hostWitness.created)
                pendingExactHost=PendingExactHost{static_cast<DWORD>(pid),static_cast<DWORD>(browser),candidate.hostWitness.created,expected};
            const bool foreign=foreignMenuHost(candidate,game.pid,process->steamWitness().pid,static_cast<DWORD>(pid),id);
            const bool olderThanGame=candidate.rejection==facts::HostRejection::HostBirthMismatch&&
                candidate.hostWitness.pid==pid&&candidate.hostWitness.created&&candidate.hostWitness.created<game.created;
            // Win5: a second native game can remain listed after the
            // foreground shortcut loses Running. Its host predates our game;
            // pass it only as an exclusion, never as a candidate or a lease.
            if(olderThanGame&&pinOlderShortcut&&read["menuGameBrowsers"].size()==2&&
               app<=0xffffffu&&id==app&&app!=tracker.appid&&app!=769&&app!=413080&&app!=413090)
                backgroundRow=&row;
            foreignHosts[index]=foreign||(!existingOnly&&olderThanGame);
            if(foreign)++foreignHostCount;
            // Two live copies of one shortcut can share a GameID. This host's
            // registered PID proves it cannot receive the foreground game's key.
            if(foreign&&candidate.otherInstance&&pinOlderShortcut&&read["menuGameBrowsers"].size()==2&&
               app==tracker.appid&&id==tracker.fullGameId){
                otherInstance=std::move(candidate.otherInstance);
                otherBrowser={{"hostPid",static_cast<DWORD>(pid)},{"browserId",static_cast<DWORD>(browser)},
                    {"gamePid",candidate.parsedArguments->gamePid}};
            }
            if(olderThanGame&&candidate.olderInstance&&++olderBrowserCount==1){
                olderBrowser={{"hostPid",static_cast<DWORD>(pid)},{"browserId",static_cast<DWORD>(browser)},
                    {"hostCreated",std::to_string(candidate.hostWitness.created)}};
                olderRow=&row;
                olderInstance=std::move(candidate.olderInstance);
            }
            if(candidate.rejection==facts::HostRejection::None&&candidate.fact!=facts::RegistrationFact::Unknown&&
               (!existingOnly||candidate.fact==facts::RegistrationFact::Exact)&&
               candidate.hostLease&&candidate.hostLease->current()){
                hostObservation.acceptedByOriginal=true;
                ++matches;host=std::move(candidate);chosen=row;
                 if(existingOnly)tracker=expected;
            }
        }
    };
    selectMenuHost();
    if(!current())return cancelled();
    // A pending exact host may share the inventory with verified foreign hosts.
    // Every other row must be accounted for before borrowing the read window.
    const bool pendingHostBesideForeign=pendingExactHost&&read["menuGameBrowsers"].size()>1;
    if(pendingHostBesideForeign&&foreignHostCount+1!=read["menuGameBrowsers"].size())
        pendingExactHost.reset();
    // A cold foreground game can be in the tracker before Steam publishes any
    // matching browser. A fresh source binding can justify this same read-only
    // pause while the overview is incomplete and Running is not published.
    // An explicit empty list is timing-only. A nonempty inventory must be
    // entirely attributed to other game PIDs before this one bounded recheck.
    // A held page gesture can recheck an empty inventory before it presents
    // the game. Only a game already in the foreground can exclude foreign rows here.
    // A pinned earlier instance of the same card is also exclusion evidence.
    const bool coldUiGap=freshUnpublishedUi&&
        (read["menuGameBrowsers"].empty()||(origin->source==Source::Foreground&&
            (foreignHostCount||olderBrowserCount==1)));
    const bool allForeign=foreignHostCount&&foreignHostCount==read["menuGameBrowsers"].size();
    const bool coldEmptyWithForeign=probePublication&&freshAssociation&&origin->source==Source::Foreground&&
        publication.contains("runningListEmptyWithBrowsers")&&allForeign;
    // Without a tracker identity, only verified foreign PIDs (not a mismatched
    // row or host birth alone) can explain a non-empty inventory.
    const bool coldExistingForeign=existingOnly&&allForeign;
    const bool coldExistingGap=existingOnly&&(read["menuGameBrowsers"].empty()||coldExistingForeign);
    if(!matches&&(pendingExactHost||coldExistingGap||(probePublication&&publication.is_object()&&
       (coldUiGap||coldEmptyWithForeign||publication["runningListed"]==true||publication["displayStatus"]==1||publication["displayStatus"]==4)&&
       onlyUnrelatedMenuBrowsers(read["menuGameBrowsers"],tracker,lockedNativeQam,foreignHosts)))){
        constexpr DWORD recheckMs=250;
        constexpr ULONGLONG limit=ymcc::screenpads::kMenuSignalMaxMs;
        // A page click must still present the verified game before it can dispatch.
        const auto presentationReserve=pageQam?pageFocusConfirmMs+30:0;
        const auto recheckReserve=recheckMs+presentationReserve;
        const auto remainingForPublication=[&](ULONGLONG sampledAt) {
            FILETIME wall{};
            GetSystemTimePreciseAsFileTime(&wall);
            const auto stamp=(static_cast<std::uint64_t>(wall.dwHighDateTime)<<32)|wall.dwLowDateTime;
            const auto edge=menuGestureWire(origin->edgeTime,origin->edgeTick,stamp,sampledAt,limit);
            const auto remaining=edge?edge->deadline-edge->issuedAt:0;
            return remaining>recheckReserve?remaining-recheckReserve:0;
        };
        // Use the same two clocks as dispatch before spending its reserve.
        if(!awaitMenuPublication(remainingForPublication(GetTickCount64()),current,
            [&](std::uint32_t ms){publicationPaused=true;Sleep(ms);}))return cancelled();
        const auto started=GetTickCount64();
        if(publicationPaused&&remainingForPublication(started)>=350){
            publication["browserRecheck"]="attempted";
            if(pendingExactHost)publication["browserRecheckBasis"]=existingOnly?
                "existing-exact-host-command-unavailable":"fresh-exact-host-command-unavailable";
            else if(coldExistingGap)publication["browserRecheckBasis"]=coldExistingForeign?
                "no-tracked-pid-only-foreign-hosts":"no-tracked-pid-empty-browser-inventory";
            else if(coldEmptyWithForeign)publication["browserRecheckBasis"]="fresh-tracker-empty-list-only-foreign-hosts";
            else if(coldUiGap)publication["browserRecheckBasis"]=publication.contains("runningListEmpty")?
                "fresh-tracker-ui-empty-list":foreignHostCount?
                "fresh-tracker-ui-only-foreign":olderBrowserCount==1?
                "fresh-tracker-ui-older-same-card":"fresh-tracker-ui-unpublished";
            if(pendingExactHost&&pendingHostBesideForeign)
                publication["browserRecheckExcludedForeignRows"]=foreignHostCount;
            const auto readCurrent=[&]{
                const auto now=GetTickCount64();
                return now>=started&&now-started<recheckMs&&current();
            };
            auto next=steamLiveRequest(account,{{"operation","menu.inspect"},{"menu","quick-access"},{"menuGameRead",true}},
                readCurrent,readCurrent,nullptr,recheckMs);
            if(!current())return cancelled();
            const auto rows=next.find("menuGameBrowsers");
            const auto receiptFailure=[&]() -> const char* {
                if(!readCurrent())return "read-window-closed";
                if(!next.is_object())return "invalid-reply";
                const auto ok=next.value("ok",json()),mutated=next.value("mutated",json());
                if(mutated!=false||!ok.is_boolean())return "invalid-reply";
                if(ok==false){
                    const auto why=next.find("reason");
                    if(why!=next.end()){
                        if(*why=="live-busy")return "busy";
                        if(*why=="live-timeout"||*why=="live-ui-read-timeout"||
                           (*why=="live-read-unavailable"&&next.value("menuReadTimedOut",json())==true))return "timeout";
                        if(*why=="steam-menu-game-read-unavailable")return "unavailable";
                    }
                    return "read-failed";
                }
                const auto recheckedAccount=next.find("observedAccount");
                if(recheckedAccount==next.end()||!recheckedAccount->is_number_unsigned()||*recheckedAccount!=account)
                    return "account-unconfirmed";
                return rows==next.end()||!rows->is_array()||rows->size()>16?"invalid-reply":nullptr;
            }();
            if(receiptFailure){
                // Keep the original refusal; never copy transport text or account data.
                try{publication["browserRecheckFailure"]=receiptFailure;}catch(...){}
                return refused("steam-menu-game-browser-recheck-unavailable");
            }
            publication["browserRecheck"]="qualified";
            hostSelection.uiRowCount=rows->size();
            read=std::move(next);
            hostSelection.used=0;
            hostSelection.rows={};
            foreignHosts={};
            foreignHostCount=0;
            selectMenuHost();
        }
    }
    if(!current())return cancelled();
    if(existingOnly&&matches==0)return refused("steam-menu-game-not-tracked","menu-game-existing-receiver-selection");
    // This timing hint does not qualify the overlay-only shortcut route, which
    // intentionally does not require publication of the original Running row.
    if((publication.contains("runningListEmpty")||(coldEmptyWithForeign&&publicationPaused))&&
       host&&host->fact==facts::RegistrationFact::NativeTrackerShortcutBrowserBoundToHeldGame)
        return refused("steam-menu-game-overlay-not-unique","menu-game-publication-gate");
    if(pendingExactHost&&host&&(host->fact!=facts::RegistrationFact::Exact||host->hostWitness.pid!=pendingExactHost->pid||
       host->hostWitness.created!=pendingExactHost->birth||chosen["browserId"]!=pendingExactHost->browser||
       chosen["appid"]!=pendingExactHost->registration.appid||chosen["gameid64"]!=std::to_string(pendingExactHost->registration.fullGameId)||
       foreignHostCount+1!=read["menuGameBrowsers"].size()))
        host.reset();
    if(matches!=1||!host){
        // A late SSGL disconnect can also lose the browser. Give the
        // original observer first refusal, then finish the menu route before
        // using any of this gesture's remaining budget on the exact capture.
        bool refresh=false;
        try{
            if(!matches&&!host&&read["menuGameBrowsers"].empty()&&stoppedShortcut()&&canHintWake()&&current()){
                publication["wakeHint"]=hintWake();
                refresh=publication["wakeHint"]=="no-deferred-wake"||publication["wakeHint"]=="wake-not-admitted";
            }
        }catch(...){}
        auto result=origin?refused("steam-menu-game-overlay-not-unique","menu-game-overlay-selection"):fallback();
        try{
            if(refresh&&canHintWake()&&current()){
                const auto& client=process->steamWitness();
                result["menuTarget"]["cardRefresh"]=refreshCapturedShortcut(account,game.pid,game.created,
                    client.pid,client.created,tracker.appid,power,recoveryEpoch,homeEdge!=0,current,process,
                    publication["wakeHint"]=="wake-not-admitted",result["menuTarget"]);
            }
        }catch(...){} // Never replay a button or turn a failed menu into success.
        return result;
    }
    const auto& steam=process->steamWitness();
    const auto& heldHost=host->hostLease->hostWitness();
    request["menuGame"]={{"version",1},{"appid",tracker.appid},{"gameid64",std::to_string(tracker.fullGameId)},
        {"account",account},{"gamePid",game.pid},{"gameCreated",std::to_string(game.created)},{"steamPid",steam.pid},
        {"steamCreated",std::to_string(steam.created)},{"hostPid",heldHost.pid},{"hostCreated",std::to_string(heldHost.created)},
        {"browserId",chosen["browserId"]},{"registeredAppid",chosen["appid"]},{"registeredGameid64",chosen["gameid64"]}};
    if(origin)request["qamRoute"]="game";
    // Hold the excluded process object until this action finishes, so its PID
    // cannot be reused while SteamUI validates the same registration tuple.
    if(olderInstance&&olderBrowserCount==1&&olderRow&&
       chosen["gameid64"]==olderRow->at("gameid64")&&chosen["browserId"]!=olderBrowser["browserId"]){
        // The same short GameID may be registered with either shortcut AppID form.
        if(chosen["appid"]!=olderRow->at("appid"))olderBrowser["registeredAppid"]=olderRow->at("appid");
        request["menuGameOlderBrowser"]=std::move(olderBrowser);
    }else olderInstance.reset();
    if(otherInstance&&otherBrowser.is_object()&&!olderInstance&&chosen["appid"]==tracker.appid&&
       chosen["gameid64"]==std::to_string(tracker.fullGameId)&&chosen["hostPid"]!=otherBrowser["hostPid"]&&
       chosen["browserId"]!=otherBrowser["browserId"]&&otherBrowser["gamePid"]!=chosen["hostPid"])
        request["menuGameOtherBrowser"]=std::move(otherBrowser);
    const bool heldBase=host->fact==facts::RegistrationFact::ReportedAliasBoundToHeldGame||
        host->fact==facts::RegistrationFact::CanonicalFullIdReportedBaseBoundToHeldGame;
    if(backgroundRow&&!existingOnly&&!olderInstance&&!otherInstance&&
       ((chosen["appid"]==tracker.appid&&chosen["gameid64"]==std::to_string(tracker.fullGameId))||
        (heldBase&&chosen["appid"].get<unsigned>()<=0xffffffu&&chosen["gameid64"]==std::to_string(chosen["appid"].get<unsigned>())))&&
       chosen["appid"]!=backgroundRow->at("appid")&&chosen["gameid64"]!=backgroundRow->at("gameid64")&&
       chosen["hostPid"]!=backgroundRow->at("hostPid")&&chosen["browserId"]!=backgroundRow->at("browserId")){
        request["menuGameBackgroundBrowser"]={{"appid",backgroundRow->at("appid")},{"gameid64",backgroundRow->at("gameid64")},
            {"hostPid",backgroundRow->at("hostPid")},{"browserId",backgroundRow->at("browserId")}};
    }
    if(existingOnly){
        request["menuGameExistingReceiverOnly"]=true;
        request.erase("qamFollowup");
    }
    // Copy only already-qualified scalar identity, never raw source bytes,
    // paths, a fresh process sample or a new Steam query.
    try {
        json projection=json::object();
        for(const auto* key:{"appid","gameid64","gamePid","gameCreated","steamPid","steamCreated", "hostPid","hostCreated","browserId","registeredAppid","registeredGameid64"})
            projection[key]=request["menuGame"][key];
        qualifiedMenuRequest=std::move(projection);
    }catch(...){} // Leave unknown if diagnostic allocation fails.
    const auto admitted=[&]{return current()&&host->hostLease->current();};
    if(pageQam){
        presentation={{"attempted",false},{"foregroundVerified",false}};
        if(!pageGestureFresh())return refused("steam-menu-game-page-gesture-expired");
        const HWND window=uniquePresentationWindow(game.pid);
        if(!window)return refused("steam-menu-game-page-window-not-unique");
        DWORD windowPid=0;
        const DWORD thread=GetWindowThreadProcessId(window,&windowPid);
        if(!thread||windowPid!=game.pid)return refused("steam-menu-game-page-window-changed");
        // Permit the origin -> exact HWND transition only inside this focus call.
        // No path/PID replacement, second focus attempt, or desktop fallback.
        const auto focusScopeCurrent=[&]{
            DWORD pid=0;
            return pageGestureFresh()&&nativeSteamQamSelectionCurrent(*origin)&&pureCurrent()&&allowed()&&
                process->current()&&host->hostLease->current()&&GetWindowThreadProcessId(window,&pid)==thread&&
                pid==game.pid&&presentationWindow(window,game.pid,true);
        };
        const auto canFinishFocus=[&]{
            return (origin->current()||GetForegroundWindow()==window)&&focusScopeCurrent();
        };
        if(!admitted()||!canFinishFocus()||focusResumeTargetPaused(game.pid))return cancelled();
        presentation["attempted"]=true;
        const bool accepted=ymcc::requestWindowForegroundAsync(window,canFinishFocus);
        presentation["apiAccepted"]=accepted;
        // Cross-queue activation and restore may complete after the API returns.
        // Only the original action worker waits, and no second focus is sent.
        const auto focusStarted=GetTickCount64();
        bool foregroundVerified=false;
        const char* confirmation="deadline";
        do {
            if(GetTickCount64()-focusStarted>pageFocusConfirmMs)break;
            const HWND foreground=GetForegroundWindow();
            if(foreground&&foreground!=window&&!origin->current()){confirmation="foreign-foreground";break;}
            if(!focusScopeCurrent()){confirmation="scope-revoked";break;}
            if(foreground==window&&presentationWindow(window,game.pid,false)){
                foregroundVerified=true;confirmation="same-window";break;
            }
            if(!accepted){confirmation="api-not-accepted";break;}
            Sleep(8);
        } while(true);
        presentation["confirmMs"]=GetTickCount64()-focusStarted;
        presentation["confirmation"]=confirmation;
        if(!foregroundVerified||focusResumeTargetPaused(game.pid))
            return refused("steam-menu-game-page-foreground-unconfirmed");
        presentedThread=thread;
        presentedWindow=window;
        presentation["foregroundVerified"]=true;
        if(!admitted())return cancelled();
    }
    // Measure the remaining dispatch reserve after any page presentation.
    if(!admitted())return cancelled();
    if(probePublication&&!publicationPaused&&publicationPending&&
        host->fact!=facts::RegistrationFact::NativeTrackerShortcutBrowserBoundToHeldGame){
        // The wire deadline uses the tighter clock. Use that same budget for
        // optional waiting so a wall-clock lead cannot consume a live gesture.
        FILETIME wall{};
        GetSystemTimePreciseAsFileTime(&wall);
        const auto stamp=(static_cast<std::uint64_t>(wall.dwHighDateTime)<<32)|wall.dwLowDateTime;
        constexpr auto limit=ymcc::screenpads::kMenuSignalMaxMs;
        const auto edge=menuGestureWire(origin->edgeTime,origin->edgeTick,stamp,GetTickCount64(),limit);
        if(!edge)return refused("steam-qam-game-edge-expired","qam-before-publication-wait");
        const auto remaining=edge->deadline-edge->issuedAt;
        if(!awaitMenuPublication(remaining,admitted,
            [&](std::uint32_t ms){publicationPaused=true;Sleep(ms);}))return cancelled();
    }
    // The existing common transport retains dispatch uncertainty/no replay.
    if(origin){
        // Read the same wall clock as the original gesture. A coarser sample can predate a fresh edge.
        FILETIME wall{};GetSystemTimePreciseAsFileTime(&wall);
        const auto stamp=(static_cast<std::uint64_t>(wall.dwHighDateTime)<<32)|wall.dwLowDateTime;
        const auto sampledAt=GetTickCount64();
        const auto edge=menuGestureWire(origin->edgeTime,origin->edgeTick,stamp,sampledAt,ymcc::screenpads::kMenuSignalMaxMs);
        if(!edge)return refused("steam-qam-game-edge-expired","qam-before-live-dispatch");
        request["qamEdge"]={{"issuedAt",edge->issuedAt},{"deadline",edge->deadline}};
        popupGestureWindow=ymcc::menupopup::GestureWindow{sampledAt,edge->deadline-edge->issuedAt};
    }
    const bool pairedShortcut=read["menuGameBrowsers"].size()==2&&
        (request.contains("menuGameOtherBrowser")||request.contains("menuGameOlderBrowser"));
    // ROG: SSGL can retire Running between inventory and delivery. Carry
    // the original deadline across both reads. Only the receiver can confirm
    // a stopped opening when the inventory still showed the game as running.
    const bool homeRunning=homeEdge&&publication.is_object()&&publication.value("overviewState",json())=="complete"&&
        publication.value("displayStatus",json())==4&&publication.value("runningListed",json())==true;
    // An unrelated, older native registration does not make the held
    // shortcut ambiguous. The UI must independently verify both tuples.
    const bool singleTarget=read["menuGameBrowsers"].size()==1||request.contains("menuGameBackgroundBrowser");
    const bool stoppedBaseHome=homeEdge&&singleTarget&&heldBase&&(stoppedShortcut()||
        (homeRunning&&request.contains("menuGameBackgroundBrowser")));
    if(homeEdge&&!stoppedShortcut()&&!homeRunning)request.erase("menuGameBackgroundBrowser");
    if(stoppedBaseHome||(homeEdge&&(pairedShortcut||((stoppedShortcut()||homeRunning)&&singleTarget))&&
       chosen["appid"]==tracker.appid&&chosen["gameid64"]==std::to_string(tracker.fullGameId))){
        // Home only has a monotonic enqueue tick. Charge all queue time to
        // the same gesture before handing its remaining budget to the UI.
        FILETIME wall{};GetSystemTimePreciseAsFileTime(&wall);
        const auto stamp=(static_cast<std::uint64_t>(wall.dwHighDateTime)<<32)|wall.dwLowDateTime;
        if(const auto edge=menuGestureWire(stamp,homeEdge,stamp,GetTickCount64(),ymcc::screenpads::kMenuSignalMaxMs))
            request["homeOverlayEdge"]={{"issuedAt",edge->issuedAt},{"deadline",edge->deadline}};
        else return refused("steam-home-game-edge-expired","home-before-live-dispatch");
    }
    const auto actionStarted=GetTickCount64();
    auto result=steamLiveRequest(account,request,admitted,admitted);
    if(existingOnly)return finishWithContext(std::move(result));
    result=ymcc::menupopup::continueAfterButton(request,std::move(result),actionStarted,admitted,
        [&](const json& continuation,const std::function<bool()>& current){
            return steamLiveRequest(account,continuation,current,current,nullptr,25);
        },
        []{return GetTickCount64();},[](std::uint32_t ms){Sleep(ms);},popupGestureWindow);
    // Win5: the original overlay could open even though Running was gone.
    // Finish any popup work first. A close or an unknown outcome stays inert.
    try{
        const bool refusedBeforeDispatch=result.is_object()&&result.value("ok",json())==false&&
           result.value("reason",json())=="steam-menu-game-running-unpublished"&&
           result.value("keyDelivered",json())==false&&result.value("mutated",json())==false&&
           result.at("menuTarget").value("buttonDispatch",json())=="not-invoked";
        const bool openedOverlay=result.is_object()&&result.value("ok",json{})==true&&
            result.value("keyDelivered",json{})==true&&result.value("runtimeAccepted",json{})==true&&
            result.value("menu",json{})==(homeEdge?1:2)&&
            (result.value("before",json{})==0||result.value("before",json{})==(homeEdge?2:1))&&
            result.at("menuTarget").at("routing").value("identity",json{})=="active-shortcut-overlay-only";
        const bool stoppedAtDispatch=homeRunning&&openedOverlay&&request.contains("homeOverlayEdge");
        if((refusedBeforeDispatch||openedOverlay)&&canHintWake(stoppedAtDispatch)&&admitted()){
            const std::string_view outcome=hintWake();
            result["menuTarget"]["wakeHint"]=std::string(outcome);
            if((outcome=="no-deferred-wake"||outcome=="wake-not-admitted")&&(stoppedShortcut()||stoppedAtDispatch)){
                const auto& client=process->steamWitness();
                result["menuTarget"]["cardRefresh"]=refreshCapturedShortcut(account,game.pid,game.created,
                    client.pid,client.created,tracker.appid,power,recoveryEpoch,homeEdge!=0,admitted,process,
                    outcome=="wake-not-admitted",result["menuTarget"]);
            }
        }
    }catch(...){} // A diagnostic or hint failure cannot change a key result.
    return finishWithContext(std::move(result));
}
}
static ULONGLONG nativeSteamMenuColdDeadline(ULONGLONG started) noexcept {
    constexpr auto cap=GameSteamContext::consumerWaitCapMs;
    return started<=(std::numeric_limits<ULONGLONG>::max)()-cap?started+cap:0;
}
static json nativeSteamMenuGameRequest(DWORD account,json request,const std::function<bool()>& allowed,
    ULONGLONG coldDeadline,unsigned long long requestRevision,const NativeSteamQamOrigin* origin){
    auto result=SteamMenuGame::run(account,std::move(request),allowed,coldDeadline,requestRevision,origin);
    try{
        if(origin&&result.is_object())result["qamOrigin"]={{"source",origin->sourceName()},{"capture",origin->capture},
            {"windowPid",origin->windowPid},{"window",std::to_string(reinterpret_cast<std::uintptr_t>(origin->window))},
            {"screenButtonHandoff",origin->touchButton!=nullptr},{"gamePid",origin->gamePid},
            {"gameCreated",std::to_string(origin->gameBirth)},{"selection",std::to_string(origin->selection)}};
    }catch(...){} // A diagnostic allocation must not alter dispatch or receipt.
    return result;
}
static void steamMenuGameConfigure(const json& document){SteamMenuGame::configure(document);}
static void steamMenuGameShutdown() noexcept {
    try {
        SteamMenuGame::enabled.store(false);++SteamMenuGame::configEpoch;
        steamLiveRequest(0,{{"operation","menu.qam.dispose"},{"menuGameDisposeOnly",true}});
    }catch(...){}
}
