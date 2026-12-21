#pragma once
#include "steam_command_coordinator.h"
// 2026-10-22 field: an old Steam document can outlive its owned Loader and a
// YMCC package change. Automatic admission MUST keep rejecting reinjection.
// Manual IPC remains separate from ordinary automatic transport recovery. The
// 2026-11-01 final-cleanup policy may reserve ONE verified stale-document rebuild
// after two gentle attempts. V2 keeps an uncertain reservation spent, and a
// native-proven completed lifecycle can continue in a later YMCC host. Same-host
// automatic budget, v1 history and OFF remain independent. No settings replay,
// Loader patch, Steam process restart or crash-budget reset belongs here.
#include "decky_update_recovery.h"
#include "decky_sidebar_session.h"
#include "decky_bigpicture_recovery.h"
#include <functional>
#include <array>
#include <optional>
#include <string_view>
namespace ymcc::deckyrepair {
using Json=nlohmann::json;
enum class Origin { Manual, Automatic, FinalCleanup, ReopenBigPicture };
// Final UI cleanup needs the same live CurrentUser witness as its actual JS
// callback, including when the registry already has a nonzero ActiveUser.
inline bool cleanupAccountConfirmed(const steamsession::Session& session,const Json& mode){
    try{
        const auto account=deckysession::resolve(session,mode);
        return account.value&&mode.value("deckyAccountWatchAvailable",false)&&
            deckysession::positiveAccount(mode.value("observedAccount",Json()))==account.value;
    }catch(...){return false;}
}
// This is a read-only preflight inside the original child. No command grant,
// durable reservation or account decision may be retried here.
inline const char* cleanupModeReadTransient(const Json& result){
    if(!result.is_object()||result.value("ok",Json{})!=false||result.value("mutated",Json{})!=false||
       (result.contains("uncertain")&&result["uncertain"]!=false))return nullptr;
    const auto why=result.find("reason");
    if(why!=result.end()&&why->is_string())
        for(const auto* label:{"live-busy","live-debug-unavailable","live-context-unavailable","live-read-unavailable"})
            if(*why==label)return label;
    return nullptr;
}
inline constexpr DWORD cleanupModeReadMs=4000;
template<class Read,class Current,class Now,class Wait>
Json readCleanupMode(Read&& read,Current&& current,Now&& now,Wait&& wait,bool preflight,bool& retried){
    // Lifecycle and transition readbacks keep a single read and cannot overwrite preflight evidence.
    if(!preflight)return read(cleanupModeReadMs);
    constexpr DWORD settleMs=500; // Same cancellation-aware readback interval as Big Picture recovery.
    retried=false;
    const auto started=now();
    auto result=read(cleanupModeReadMs);
    if(!cleanupModeReadTransient(result)||!current()||now()-started>=cleanupModeReadMs-settleMs||
       !wait(settleMs)||!current())return result;
    const auto elapsed=now()-started;
    if(elapsed>=cleanupModeReadMs)return result;
    retried=true;
    return read(static_cast<DWORD>(cleanupModeReadMs-elapsed));
}
// This bounded ledger is YMCC recovery metadata, never plugin/user settings.
// Corrupt or foreign metadata cannot refill a consumed cleanup reservation.
inline bool cleanupAvailable(const Json& ledger,const steamsession::Session& session,const std::string& document={}){
    const auto ticket=deckyupdate::ticket(session);if(ticket.empty())return false;
    if(ledger.is_null())return true;
    if(deckyupdate::managed::valid(ledger))return deckyupdate::managed::available(ledger,session,document);
    return ledger.is_object()&&ledger.size()==2&&ledger.contains("schemaVersion")&&ledger["schemaVersion"].is_number_integer()&&ledger["schemaVersion"]==1&&
        ledger.contains("steamSession")&&ledger["steamSession"].is_string()&&
        deckyupdate::validTicket(ledger["steamSession"].get<std::string>())&&ledger["steamSession"]!=ticket;
}
// Missing native metadata is a fresh configuration; an explicit null/corrupt
// value is lost history, never another grant. Callers must inspect both durable
// copies before rotating either one; a valid spent backup outranks a rolled-back
// main document even when its unrelated business settings are still readable.
inline bool cleanupDocumentAvailable(const Json& document,const steamsession::Session& session,const std::string& currentDocument={},const char* key="deckyContextCleanup"){
    if(!document.is_object())return false;
    const auto ledger=document.find(key);
    return ledger==document.end()?cleanupAvailable(Json(),session):
        (!ledger->is_null()&&cleanupAvailable(*ledger,session,currentDocument));
}
// A retained bridge only proves YMCC transport. With no owned Loader it cannot
// certify the official backend/store; an explicit click may repair that state.
inline bool retainedRepairable(std::string_view phase,std::string_view reason,bool steamPresent) noexcept {
    return (phase=="waiting-manual-steam"&&reason=="decky-context-already-loaded")||
        (phase=="frontend-attached"&&reason=="retained-frontend-connected")||
        // A rejected retained rebind revokes the old transport, not manual repair.
        (phase=="unavailable"&&reason=="mirror-bootstrap-session-changed"&&steamPresent);
}
inline bool repairable(const Json& runtime){
    try{
        if(runtime.at("enabled")!=true)return false;
        const auto& pid=runtime.at("pid");const auto& phase=runtime.at("phase");
        if(pid.is_number_unsigned()&&pid.get<unsigned long long>()>0)return phase=="loader-started";
        if(pid!=0)return false;
        const auto& reason=runtime.at("reason");
        const bool steamPresent=phase=="unavailable"&&reason=="mirror-bootstrap-session-changed"&&
            runtime.value("steamKnown",false)&&runtime.value("steamRunning",false);
        return retainedRepairable(phase.get_ref<const std::string&>(),reason.get_ref<const std::string&>(),steamPresent);
    }catch(...){return false;}
}
// A live owned backend is kept running. A manual request only refreshes the
// verified Steam document. Port-free admission is reserved for absent backends;
// resource/version failures still veto both paths.
inline std::string repairPreflight(const Json& environment,const Json& runtime,const std::function<std::string()>& ports){
    if(!environment.value("ready",false))return environment.value("reason",std::string("environment-check-failed"));
    if(repairable(runtime)&&runtime.value("pid",0u)>0)return {};
    return ports();
}
inline bool requestMatches(const Json& args,const steamsession::Session& session,const Json& runtime,Origin origin=Origin::Manual){
    try{return args.is_object()&&args.size()==(origin==Origin::FinalCleanup||origin==Origin::ReopenBigPicture?5u:4u)&&
        args.at(origin==Origin::Manual?"userInitiated":origin==Origin::FinalCleanup?"finalCleanup":origin==Origin::ReopenBigPicture?"reopenBigPicture":"automatic")==true&&
        args.at("pid").is_number_unsigned()&&args.at("pid")==session.pid&&
        args.at("birth")==std::to_string(session.created)&&args.at("revision")==runtime.at("revision")&&
        repairable(runtime)&&(origin==Origin::Manual||runtime.at("pid")==0)&&session.pid&&session.created&&!session.root.empty();
    }catch(...){return false;}
}
// Explicit repair pins the version actually observed in this exact document.
// Package/UI versions can alternate during any managed upgrade, not just 330/331.
// Accept a verified equal/older stable document for a user-requested refresh;
// a newer document cannot be downgraded by an older installed package. Automatic
// retained binding still requires exact Loader/build equality in Recovery.
inline bool manualLoaderContext(const std::string& installed,const std::string& observed){
    const auto parse=[](const std::string& value)->std::array<unsigned long,3>{
        if(!deckyupdate::loaderVersion(value))throw std::invalid_argument("loader-version");
        std::array<unsigned long,3> parts{};size_t begin=1;
        for(size_t i=0;i<3;++i){const auto end=value.find('.',begin);const auto item=value.substr(begin,end==std::string::npos?end:end-begin);
            if(item.size()>1&&item.front()=='0')throw std::invalid_argument("loader-version");
            parts[i]=std::stoul(item);begin=end==std::string::npos?value.size():end+1;}
        if(!parts[0])throw std::invalid_argument("loader-version");return parts;
    };
    try{return parse(observed)<=parse(installed);}catch(...){return false;}
}
inline Json target(const steamsession::Session& session,const Json& mode,const std::string& installed,const std::string& loader,
    const char** gap=nullptr){
    const auto refuse=[&](const char* why)->Json{if(gap)*gap=why;return {};};
    try{
        if(gap)*gap=nullptr;
        if(!session.pid||!session.created||session.root.empty())return refuse("document-unconfirmed");
        if(!deckyupdate::fingerprint(installed)||!deckyupdate::loaderVersion(loader))return refuse("install-identity-unavailable");
        if(!mode.is_object()||!mode.contains("known")||!mode.contains("running")||!mode.contains("pid")||!mode.contains("birth")||!mode.contains("mode")||
            mode.at("known")!=true||mode.at("running")!=true||mode.at("pid")!=session.pid||mode.at("birth")!=std::to_string(session.created)||
            mode.at("mode")!="bigpicture")return refuse("document-unconfirmed");
        const auto loaded=mode.find("deckyFrontendLoaded");
        if(loaded==mode.end()||!loaded->is_boolean())return refuse("frontend-status-unavailable");
        if(*loaded!=true)return refuse("frontend-not-loaded");
        const auto empty=mode.value("deckyEmptyFrontend",Json());
        const bool emptyProof=empty.is_object()&&empty.size()==3&&empty.value("protocol",0)==1&&
            deckyupdate::fingerprint(empty.value("frontendBuildId",std::string{}));
        if(emptyProof&&manualLoaderContext(loader,empty.value("loaderVersion",std::string{})))
        {
            Json action={{"operation","decky.repairConnection"},{"userInitiated",true},{"expectedFrontendBuild",nullptr},
                {"installedFrontendBuild",installed},{"loaderVersion",empty.at("loaderVersion")}};
            // An empty official Loader may retain the previous installed bridge.
            // Pin that observed build separately; never relabel it as installed.
            if(empty.at("frontendBuildId")!=installed)action["expectedEmptyBridgeBuild"]=empty.at("frontendBuildId");
            return action;
        }
        const auto source=mode.find("deckyUpdateResidue");
        const auto prior=source==mode.end()?Json::object():deckyupdate::residue(*source);
        if(prior.empty())return refuse(emptyProof?"loader-version-incompatible":
            empty.is_null()&&(source==mode.end()||source->is_null())?"frontend-proof-missing":"frontend-proof-invalid");
        if(!manualLoaderContext(loader,prior.value("loaderVersion",std::string{})))return refuse("loader-version-incompatible");
        return {{"operation","decky.repairConnection"},{"userInitiated",true},{"expectedFrontendBuild",prior.at("frontendBuildId")},
            {"installedFrontendBuild",installed},{"loaderVersion",prior.at("loaderVersion")}};
    }catch(...){return refuse("proof-read-failed");}
}
class AttemptBudget {
    struct Cooldown {bool spent=false;steamsession::Session session;unsigned long long last=0;};
    struct PendingCooldown {size_t index;Cooldown value;};
    std::mutex mutex_;bool inFlight_=false;
    std::array<Cooldown,4> cooldowns_{};
    std::optional<PendingCooldown> pending_;
public:
    // All origins still share one in-flight operation. Each trusted origin has
    // its own cooldown: a refused document cleanup must not spend the next
    // Big Picture recovery step's opportunity. Switching origins never clears
    // another origin's cooldown. Durable UI reservations remain independent.
    bool reserve(const steamsession::Session& session,unsigned long long now,Origin origin=Origin::Manual,bool provisional=false){
        std::lock_guard lock(mutex_);
        const auto index=static_cast<size_t>(origin);
        if(inFlight_||index>=cooldowns_.size())return false;
        auto& slot=cooldowns_[index];
        if(slot.spent&&session==slot.session&&(now<slot.last||now-slot.last<30000))return false;
        if(provisional)pending_.emplace(PendingCooldown{index,{true,session,now}});
        else slot=Cooldown{true,session,now};
        inFlight_=true;return true;
    }
    void finish(bool knownUnstarted=false){
        std::lock_guard lock(mutex_);
        if(pending_&&!knownUnstarted)cooldowns_[pending_->index]=std::move(pending_->value);
        pending_.reset();inFlight_=false;
    }
};

struct CleanupAdmission {
    enum class State { denied, allowed, modePending };
    State state;
    CleanupAdmission(bool allowed):state(allowed?State::allowed:State::denied){}
    CleanupAdmission(State state):state(state){}
    explicit operator bool()const{return state==State::allowed;}
};

struct Dependencies {
    bool isolated=false;
    std::function<steamsession::Session()> session;
    std::function<Json()> runtime;
    std::function<Json(const steamsession::Session&)> mode;
    std::function<std::string()> installed;
    std::string loader;
    std::function<std::string()> preflight;
    std::function<bool()> exiting;
    std::function<bool(const steamsession::Session&)> consent;
    std::function<Json(const steamsession::Session&,const Json&,const std::function<bool()>&)> dispatch;
    std::function<unsigned long long()> now;
    // Explicit manual demand requires current context evidence, not an older
    // mode-cache entry from before official plugin startup. Auto never forces IO.
    std::function<Json(const steamsession::Session&)> freshMode;
    // Optional product policy; absent means the original manual-only UI boundary.
    std::function<CleanupAdmission(const steamsession::Session&)> cleanupAllowed;
    std::function<bool(const steamsession::Session&)> reserveCleanup;
    std::function<void(const steamsession::Session&)> gentleRecovery;
    std::function<Json(const steamsession::Session&,const Json&,const std::function<bool()>&)> cleanupWorker;
    std::function<unsigned long long()> powerGeneration;
    // Only an explicitly requested, positively acknowledged manual dispatch can
    // seed a new legacy baseline; completion is proven later by the native owner.
    std::function<unsigned long long()> manualGeneration;
    std::function<void(const steamsession::Session&,const Json&,unsigned long long,unsigned long long)> manualDispatched;
    std::function<Json(const std::function<bool()>&)> reopenBigPicture; // Private native child only; no UI-supplied mode/URL.
    // Normal parent composition always supplies this. Legacy inert callers and
    // the already-reserved authenticated child keep their original dependency shape.
    std::function<std::shared_ptr<steamcommand::Reservation>(const steamsession::Session&,Origin)> reserveOperation;
    std::function<bool(const steamsession::Session&)> cleanupAlreadySpent; // Private child; a negative-only shortcut.
};
inline Json manualPowerExpired(){
    return {{"ok",false},{"reason","decky-repair-power-expired"},{"mutated",false},{"requestDispatched",false}};
}
inline Json retireManualPowerReceipt(const Json& result){
    // Absence of dispatch evidence is not evidence of a no-op. No refund or replay.
    if(result.is_object()&&result.contains("ok")&&result["ok"]==false&&
        result.contains("mutated")&&result["mutated"]==false&&
        result.contains("requestDispatched")&&result["requestDispatched"]==false&&
        (!result.contains("uncertain")||result["uncertain"]==false))return manualPowerExpired();
    return {{"ok",false},{"reason","decky-repair-result-unconfirmed"},{"mutated",true},{"uncertain",true}};
}
class ManualRepair {
    AttemptBudget budget_;
public:
    Json request(const Json& args,const Dependencies& deps,Origin origin=Origin::Manual,
                 const std::function<bool()>& manualPowerCurrent={}){
        const auto stillPowered=[&]() noexcept {
            try{return origin!=Origin::Manual||!manualPowerCurrent||manualPowerCurrent();}
            catch(...){return false;}
        };
        bool cleanupNotStarted=true;
        const auto refuse=[&](const std::string& reason){
            Json result={{"ok",false},{"reason",reason},{"mutated",false}};
            if(origin==Origin::Manual)result["requestDispatched"]=false;
            // Only our exact pre-child/pre-reservation control flow can certify
            // this no-op. A failing reservation may already have persisted data.
            if((origin==Origin::FinalCleanup||origin==Origin::ReopenBigPicture)&&cleanupNotStarted)result["cleanupNotStarted"]=true;
            return result;
        };
        bool dispatchEntered=false;
        try{
            if(!stillPowered())return manualPowerExpired();
            if(deps.isolated||deps.exiting())return refuse("isolated-or-exiting");
            // Rebuilding Steam UI can show Big Picture even without a mode/start command.
            // Automatic recovery must use transport rebinds, never this UI refresh.
            if(origin==Origin::Automatic)return refuse("steam-ui-refresh-requires-user");
            const auto session=deps.session();
            // A Ready->sleep->Ready cycle can finish between callback checks.
            // Bind admission to its generation as well as the current level.
            const auto power=deps.powerGeneration?deps.powerGeneration():0;
            const auto manualEpoch=origin==Origin::Manual&&deps.manualGeneration?deps.manualGeneration():0;
            if(!requestMatches(args,session,deps.runtime(),origin))return refuse("decky-repair-state-changed");
            const bool cleanup=origin==Origin::FinalCleanup||origin==Origin::ReopenBigPicture;
            if(!stillPowered())return manualPowerExpired();
            std::shared_ptr<steamcommand::Reservation> operation;
            if(deps.reserveOperation){
                operation=deps.reserveOperation(session,origin);
                if(!operation)return refuse("steam-command-busy");
            }
            steamcommand::Use operationUse(operation?operation->ticket():steamcommand::Ticket{});
            if(cleanup&&deps.cleanupWorker){
                if(!deps.cleanupAllowed)return refuse("decky-cleanup-not-admitted");
                const auto admission=deps.cleanupAllowed(session);
                if(!admission){
                    if(admission.state==CleanupAdmission::State::modePending)
                        return Json{{"ok",false},{"mutated",false},{"reason","decky-cleanup-account-unconfirmed"},
                            {"awaitCurrentIdentity",true},{"cleanupNotStarted",true},{"sessionCheck","parent-account-source"}};
                    return refuse("decky-cleanup-not-admitted");
                }
                if(!budget_.reserve(session,deps.now(),origin,true))return refuse("decky-repair-wait");
                struct Finish{AttemptBudget& budget;bool knownUnstarted=false;~Finish(){budget.finish(knownUnstarted);}}finish{budget_};
                const auto current=[&]{return !deps.exiting()&&(!deps.powerGeneration||deps.powerGeneration()==power)&&
                    deps.session()==session&&requestMatches(args,session,deps.runtime(),origin);};
                if(!current()||!deps.consent(session))return refuse("decky-cleanup-state-changed");
                cleanupNotStarted=false;dispatchEntered=true;
                auto result=deps.cleanupWorker(session,args,current);
                // The Runtime already backs off this exact pre-child identity refusal.
                // Keep the in-flight exclusion, but do not block that retry on a spent cooldown.
                finish.knownUnstarted=result.contains("ok")&&result["ok"]==false&&result.contains("mutated")&&result["mutated"]==false&&
                    (!result.contains("uncertain")||result["uncertain"]==false)&&
                    result.contains("reason")&&result["reason"]=="decky-cleanup-account-unconfirmed"&&
                    result.contains("awaitCurrentIdentity")&&result["awaitCurrentIdentity"]==true&&
                    result.contains("cleanupNotStarted")&&result["cleanupNotStarted"]==true;
                return result;
            }
            if(!stillPowered())return manualPowerExpired();
            const auto installed=deps.installed();
            if(!stillPowered())return manualPowerExpired();
            if(cleanup&&(!deps.cleanupAllowed||!deps.cleanupAllowed(session)||!deps.reserveCleanup||!deps.freshMode||
                (origin==Origin::ReopenBigPicture&&!deps.reopenBigPicture)))
                return refuse("decky-cleanup-not-admitted");
            const auto mode=origin!=Origin::Automatic&&deps.freshMode?deps.freshMode(session):deps.mode(session);
            if(!stillPowered())return manualPowerExpired();
            // Only this pre-reservation refusal can safely leave final cleanup
            // available. No dispatched/uncertain result carries this authority.
            if(cleanup&&!cleanupAccountConfirmed(session,mode))return Json{{"ok",false},{"mutated",false},
                {"reason","decky-cleanup-account-unconfirmed"},{"awaitCurrentIdentity",true}};
            const bool reopen=origin==Origin::ReopenBigPicture;
            // 2026-11-12 live: both higher tiers stopped at a missing plugin
            // residue before any close command. Native BPM recovery owns its
            // same-process/mode/account/epoch proof and durable reservation;
            // it must not require a healthy old plugin to recover that plugin.
            // JS context rebuild keeps the exact frontend/Loader target below.
            const char* targetGap=nullptr;
            auto action=reopen?Json::object():target(session,mode,installed,deps.loader,
                origin==Origin::FinalCleanup?&targetGap:nullptr);
            if(reopen&&!deckysession::bigPicture(session,mode))return refuse("decky-bigpicture-state-changed");
            // A verified failed v4 import has no official registry to pin.
            // Only the final cleanup child, after a fresh account-confirmed
            // read, can target it. Ordinary launch and manual targets stay strict.
            if(origin==Origin::FinalCleanup&&action.is_null()&&targetGap&&
               std::string_view(targetGap)=="frontend-proof-missing"&&deps.loader=="v4.0.0"&&
               mode.value("deckyBackendProbeGap",Json{})=="loader-not-present"&&
               mode.value("deckyInterruptedBuild",Json{})==installed&&session.account&&
               deckysession::positiveAccount(mode.value("observedAccount",Json{}))==session.account&&
               !mode.contains("deckyBackendConnected")&&!mode.contains("deckyHooksInstalled")&&
               !mode.contains("deckyClientConnected")){
                action={{"expectedFrontendBuild",nullptr},{"installedFrontendBuild",installed},
                    {"loaderVersion",deps.loader},{"interruptedDeckyImport",true}};
            }
            if(!reopen&&action.is_null()){
                auto result=refuse("decky-repair-context-changed");
                // Explain a no-op from facts already read by this child. Never retry a read or change its verdict.
                if(targetGap)try{result["cleanupTargetGap"]=targetGap;}catch(...){}
                return result;
            }
            if(cleanup){
                const auto epoch=args.value("modeEpoch",std::string{});
                if(epoch.empty()||mode.value("modeEpoch",std::string{})!=epoch)return refuse("decky-cleanup-context-changed");
                if(reopen&&bigpicture::readyBeforeClose(mode))return refuse(bigpicture::alreadyHealthy);
                action.erase("userInitiated");action["cleanupAuthorized"]=true;
                action["operation"]="decky.cleanupConnection";action["expectedModeEpoch"]=epoch;
                if(!session.account)return refuse("decky-cleanup-account-unconfirmed");
                action["expectedAccount"]=session.account;
                if(deps.cleanupAlreadySpent&&deps.cleanupAlreadySpent(session)){
                    cleanupNotStarted=false; // Preserve the original spent-budget retry policy.
                    return refuse("decky-cleanup-budget-unavailable");
                }
            }
            if(!stillPowered())return manualPowerExpired();
            const auto failure=deps.preflight();
            if(!stillPowered())return manualPowerExpired();
            if(!failure.empty())return refuse(failure);
            if(!budget_.reserve(session,deps.now(),origin))return refuse("decky-repair-wait");
            struct Finish{AttemptBudget& budget;~Finish(){budget.finish();}}finish{budget_};
            const auto current=[&]{return stillPowered()&&!deps.exiting()&&(!deps.powerGeneration||deps.powerGeneration()==power)&&
                    deps.session()==session&&requestMatches(args,session,deps.runtime(),origin);};
            bool admitted=false;
            const auto admit=[&]{
                if(!current()||deps.installed()!=installed||!stillPowered()||!deps.preflight().empty()||!stillPowered())return false;
                if(!deps.consent(session))return false;
                admitted=current();return admitted; // OFF during consent/IO cannot be admitted from the old revision.
            };
            // Spend durable cleanup permission BEFORE transport, including uncertain or
            // no-reply dispatches. A YMCC restart cannot create an automatic loop.
            if(cleanup){
                if(!current()||!deps.cleanupAllowed(session))return refuse("decky-cleanup-budget-unavailable");
                cleanupNotStarted=false;
                if(!deps.reserveCleanup(session))return refuse("decky-cleanup-budget-unavailable");
            }
            // Once transport is entered an exception may follow a real refresh.
            // Keep the reservation spent and report uncertainty, never no-op.
            if(!stillPowered())return manualPowerExpired();
            dispatchEntered=true;
            Json result;
            if(origin==Origin::ReopenBigPicture){
                if(!admit())return refuse("decky-cleanup-state-changed");
                result=deps.reopenBigPicture(current); // Hash/preflight once, not on every bounded mode wait.
            }else result=deps.dispatch(session,action,admit);
            if(!stillPowered())return retireManualPowerReceipt(result);
            // Report the already validated pre-action read, not later reopen
            // readbacks. This fact does not grant or veto recovery.
            if(cleanup&&admitted&&result.is_object())try{
                const auto socket=mode.find("deckyBackendState");
                if(socket!=mode.end()&&socket->is_string()&&deckyfrontend::backendState(socket->get_ref<const std::string&>()))
                    result["cleanupPreflightBackendState"]=*socket;
                else result["cleanupPreflightBackendState"]="unconfirmed";
            }catch(...){} // Best-effort diagnostics must not change the action receipt.
            if(origin==Origin::Manual&&admitted&&deps.manualDispatched&&result.value("ok",false)&&
               result.value("requestDispatched",false)&&result.value("mutated",false)&&!result.value("uncertain",false)&&
               !deps.exiting()&&(!deps.powerGeneration||deps.powerGeneration()==power)&&deps.session()==session&&stillPowered()){
                try{deps.manualDispatched(session,mode,power,manualEpoch);}catch(...){/* Provenance failure cannot alter the actual operation result. */}
            }
            return stillPowered()?result:retireManualPowerReceipt(result);
        }catch(...){
            if(dispatchEntered)return Json{{"ok",false},{"reason","decky-repair-result-unconfirmed"},{"mutated",true},{"uncertain",true}};
            if(!stillPowered())return manualPowerExpired();
            return refuse("decky-repair-unavailable");
        }
    }
};
}
