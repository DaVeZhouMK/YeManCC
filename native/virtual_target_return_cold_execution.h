#pragma once
#include "virtual_target_return_record.h"
#include <sstream>

// One bounded execution pass over the existing durable return duties. The
// caller supplies the existing R3 ticket/deadline and owns the Host transaction.
// No timer, Start/Stop, retry admission, model authority or current pin lives here.
// Environment leaves may observe OS/driver state; this is the actual shared
// consumer used by production and offline fault fixtures, not a copied model.
namespace ymcc::targetReturn::coldExecution {
enum class State { Clean, Deferred };
enum class ReclaimDispatch { NotAdmitted, Pending, Unconfirmed };
enum class Reason {
    Complete, ContextRetired, StoreUnavailable, WeakBinding, LegacyWriter,
    NativeWriterUnproven, HostWriterUnproven, CliWriterUnproven,
    TargetAbsenceUnproven, VisibilityUnproven, PhysicalAncestryUnproven,
    PathStillHidden, PathCommitFailed, OriginCommitFailed, Exception,
    PhysicalReturnedTargetStillPresent, PhysicalRefreshUnproven,
    TargetReclaimUnconfirmed, TargetReclaimBootPending
};
struct Result {
    State state=State::Deferred;
    Reason reason=Reason::ContextRetired;
    unsigned unhideAttempts=0,settledPaths=0,settledOrigins=0;
    std::string originKey,pathInstanceId;
    bool clean()const noexcept{return state==State::Clean;}
};
inline const char* reasonName(Reason r) noexcept {
    switch(r){
    case Reason::Complete:return "complete";
    case Reason::ContextRetired:return "original-context-retired-or-paused";
    case Reason::StoreUnavailable:return "return-store-unavailable";
    case Reason::WeakBinding:return "historical-machine-binding-unproven";
    case Reason::LegacyWriter:return "legacy-cli-writer-protocol-unproven";
    case Reason::NativeWriterUnproven:return "recorded-native-alive-or-unknown";
    case Reason::HostWriterUnproven:return "recorded-host-alive-or-unknown";
    case Reason::CliWriterUnproven:return "recorded-cli-writer-unproven";
    case Reason::TargetAbsenceUnproven:return "complete-target-absence-unproven";
    case Reason::VisibilityUnproven:return "owned-path-readback-unavailable";
    case Reason::PhysicalAncestryUnproven:return "exact-physical-ancestry-unproven";
    case Reason::PathStillHidden:return "owned-path-still-hidden";
    case Reason::PathCommitFailed:return "owned-path-settlement-not-committed";
    case Reason::OriginCommitFailed:return "origin-settlement-not-committed";
    case Reason::PhysicalReturnedTargetStillPresent:return "physical-returned-target-still-unproven";
    case Reason::PhysicalRefreshUnproven:return "owned-physical-refresh-unproven";
    case Reason::TargetReclaimUnconfirmed:return "scoped-target-reclaim-unconfirmed";
    case Reason::TargetReclaimBootPending:return "scoped-target-reclaim-boot-pending";
    default:return "cold-return-exception";}
}
inline bool containsPath(const std::vector<std::string>& paths,const std::string& exact){
    return std::any_of(paths.begin(),paths.end(),[&](const auto& p){return detail::fold(p)==detail::fold(exact);});
}
// A target-only debt and a physical-only debt must come from the very same
// execution. The old pin is not evidence about who owns the currently seen PS.
inline bool pairedTargetPhysical(const Obligation& target,const Obligation& physical){
    const auto& a=target.origin;const auto& b=physical.origin;
    if(!target.targetMayExist||!a.physicalRoot.empty()||!target.paths.empty()||
        physical.acceptedPsPin||physical.targetMayExist||physical.paths.empty()||b.physicalRoot.empty()||
        b.persona!=a.persona||a.transactionId==b.transactionId||
        !detail::sameProcess(a.parent,b.parent)||!detail::sameProcess(a.host,b.host)||
        a.hostInstanceId!=b.hostInstanceId||a.runId!=b.runId||a.targetId!=b.targetId||a.epoch!=b.epoch)return false;
    const auto root=detail::fold(b.physicalRoot);
    return std::any_of(physical.paths.begin(),physical.paths.end(),[&](const auto& p){return detail::fold(p.instanceId)==root;});
}
inline bool pairedPsPhysical(const Obligation& ps,const Obligation& physical){
    return ps.acceptedPsPin && ps.origin.persona=="dualsense-edge" && pairedTargetPhysical(ps,physical);
}
inline bool selectedWin5PsPhysicalReturn(std::string_view persona,bool exactWin5) noexcept {
    return exactWin5 && persona=="dualsense-edge";
}
// The request selects what follows cold return. The old, independently
// validated PS obligation selects the reclaimer; never use the new persona for that.
inline bool psColdTargetReclaimRequest(std::string_view persona,bool supportedModel,bool exactWin5) noexcept {
    return supportedModel && (persona=="disabled" || persona=="dualsense-edge" ||
        (exactWin5 && (persona=="steamdeck" || persona=="elite")));
}
// Only the target is settled by the Elite uninstall worker. Physical-only
// duties from the same run remain for the existing return path.
inline bool eliteReclaimGroups(const std::vector<Obligation>& groups,const Obligation& target){
    if(!eliteWitness::targetGroup(target))return false;
    const auto& a=target.origin;
    unsigned matches=0;
    for(const auto& group:groups){
        const auto& b=group.origin;
        if(detail::sameOrigin(a,b)){++matches;continue;}
        if(group.targetMayExist||group.acceptedPsPin||group.paths.empty()||b.physicalRoot.empty()||
           b.persona!=a.persona||b.cliWriterProtocol!=1||b.transactionId==a.transactionId||
           !detail::sameProcess(a.parent,b.parent)||!detail::sameProcess(a.host,b.host)||
           a.hostInstanceId!=b.hostInstanceId||a.runId!=b.runId||a.targetId!=b.targetId||a.epoch!=b.epoch)return false;
    }
    return matches==1;
}
inline bool rootReturnRecorded(const Obligation& physical){
    const auto root=detail::fold(physical.origin.physicalRoot);
    return std::any_of(physical.paths.begin(),physical.paths.end(),[&](const auto& p){
        return p.stage==DispatchStage::MayHaveIssued && detail::fold(p.instanceId)==root;
    });
}
// The existing CLI merges stdout/stderr. Do not silently drop an error or
// malformed line and then claim an empty hidden set. Query success and complete
// capture are proved by hidHideRun; this parser proves the entire list shape.
inline bool parseHidden(std::string_view raw,std::vector<std::string>& out) {
    if(raw.size()>1024*1024||raw.find('\0')!=std::string_view::npos)return false;
    std::vector<std::string> parsed;std::istringstream lines{std::string(raw)};std::string line;
    constexpr std::string_view prefix="--dev-hide \"";
    while(std::getline(lines,line)){
        const auto begin=line.find_first_not_of(" \t\r");if(begin==std::string::npos)continue;
        const auto end=line.find_last_not_of(" \t\r");line=line.substr(begin,end-begin+1);
        if(line.size()<=prefix.size()||line.compare(0,prefix.size(),prefix)!=0||line.back()!='"')return false;
        auto id=line.substr(prefix.size(),line.size()-prefix.size()-1);
        if(!detail::instance(id)||containsPath(parsed,id)||parsed.size()>=4096)return false;
        parsed.push_back(std::move(id));
    }
    out=std::move(parsed);return true;
}
template<class Environment>
inline Result run(Environment& env,bool observeFencedTargetForPhysicalReturn=false) noexcept {
    Result result;
    const auto defer=[&](Reason reason){result.reason=reason;return result;};
    try {
        if(!env.current())return defer(Reason::ContextRetired);
        const auto* record=env.record();
        if(!record)return defer(Reason::StoreUnavailable);
        if(record->obligations.empty()){result.state=State::Clean;result.reason=Reason::Complete;return result;}
        if(record->machineBinding.rfind("windows-machine-guid:",0)!=0)return defer(Reason::WeakBinding);
        const auto obligations=record->obligations;
        const auto initialRevision=record->revision;
        const auto machine=record->machineBinding;
        const auto maySettleTarget=[&](const Obligation& group){
            if constexpr(requires{env.targetOriginMaySettle(group);})
                return (!group.acceptedPsPin&&!eliteWitness::targetGroup(group)) || env.targetOriginMaySettle(group);
            else return true;
        };
        const auto guard=[&](const Origin& origin){
            result.originKey=origin.transactionId;
            if(!env.current())return Reason::ContextRetired;
            if(origin.cliWriterProtocol!=1)return Reason::LegacyWriter;
            if(!env.nativeDead(origin.parent))return Reason::NativeWriterUnproven;
            if(!env.current())return Reason::ContextRetired;
            if(!env.hostDead(origin.host))return Reason::HostWriterUnproven;
            if(!env.current())return Reason::ContextRetired;
            if(!env.writersQuiet())return Reason::CliWriterUnproven;
            if(!env.current())return Reason::ContextRetired;
            return Reason::Complete;
        };
        std::vector<std::string> knownIds;
        eliteWitness::ReturnCheck elite;
        const Obligation* eliteTarget=nullptr;
        bool targetReclaimFenced=false;
        for(const auto& group:obligations){
            const auto reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
            const auto add=[&](const std::string& id){if(!containsPath(knownIds,id))knownIds.push_back(id);};
            if(group.acceptedPsPin){
                add(group.acceptedPsPin->sdkRootInstanceId);
                for(const auto& id:group.acceptedPsPin->hidInstanceIds)add(id);
            }
            if constexpr(requires{env.eliteReturnInfo(group);})if(eliteWitness::targetGroup(group)){
                auto info=env.eliteReturnInfo(group);
                if(!env.current())return defer(Reason::ContextRetired);
                using Route=eliteWitness::ReturnRoute;
                const bool reclaimGroupsMatch=eliteReclaimGroups(obligations,group);
                const bool fenced=info.route==Route::Blocked || (info.route==Route::VerifyAccepted && !reclaimGroupsMatch);
                if(fenced && (!observeFencedTargetForPhysicalReturn || info.ids.empty()))
                    return defer(Reason::TargetReclaimBootPending);
                for(const auto& id:info.ids)add(id);
                targetReclaimFenced=targetReclaimFenced || fenced;
                if(reclaimGroupsMatch){elite=std::move(info);eliteTarget=&group;}
            }
        }
        // A historical pin is only a negative witness. The census also checks
        // every supported virtual family even if this list is empty.
        const bool initiallyAbsent=env.targetAbsent(knownIds);
        // A saved attempt still owns all virtual-target decisions. The final
        // startup observation supplies only the census for physical return.
        if(targetReclaimFenced)
            return defer(env.current()?Reason::TargetReclaimBootPending:Reason::ContextRetired);
        if constexpr(requires(const Obligation& group){env.dispatchWin5EliteReclaim(group,elite,initiallyAbsent);}){
            using Route=eliteWitness::ReturnRoute;
            const bool verify=elite.route==Route::VerifyAccepted;
            const bool tryPresent=elite.route==Route::MayRemove||elite.route==Route::RecoverRetiredOwner;
            if(eliteTarget&&(verify||(tryPresent&&!initiallyAbsent))){
                const auto& group=*eliteTarget;
                const auto reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                switch(env.dispatchWin5EliteReclaim(group,elite,initiallyAbsent)){
                case ReclaimDispatch::Pending:return defer(Reason::ContextRetired);
                case ReclaimDispatch::Unconfirmed:return defer(Reason::TargetReclaimUnconfirmed);
                default:return defer(verify?Reason::TargetReclaimBootPending:Reason::TargetAbsenceUnproven);
                }
            }
        }
        const auto returnPairedPhysical=[&]() -> std::optional<Result> {
            if constexpr(requires(const Origin& o,const std::string& id){
                env.selectedWin5PsReturn();env.blockedPsPhysicalReturnAllowed(id,knownIds,true);
                env.linkedPhysicalPathProven(id,id);env.unhideBlockedPsPhysicalPath(id);
                env.finishBlockedPsPhysicalReturn(o,knownIds);env.consumeReturnedPhysicalPath(o,id);
            }){
                if(obligations.size()!=2)return {};
                const auto& ps=obligations[obligations.front().acceptedPsPin?0:1];
                const auto& physical=obligations[obligations.front().acceptedPsPin?1:0];
                const auto& origin=physical.origin;
                const auto& root=origin.physicalRoot;
                if(!pairedPsPhysical(ps,physical))return {};
                const bool selectedPs=env.selectedWin5PsReturn();
                // PS absence does not return the physical root. It may still
                // be hidden before its refresh duty has ever been recorded.
                if(initiallyAbsent && !selectedPs)return {};
                if(!env.blockedPsPhysicalReturnAllowed(root,knownIds,initiallyAbsent))
                    return defer(Reason::TargetAbsenceUnproven);
                const auto guardBoth=[&](){const auto reason=guard(ps.origin);return reason==Reason::Complete?guard(origin):reason;};
                auto reason=guardBoth();if(reason!=Reason::Complete)return defer(reason);
                std::vector<std::string> hidden;
                if(!env.visibility(hidden))return defer(Reason::VisibilityUnproven);
                // The live root is always required. A historical child that
                // is no longer hidden needs no device write or live ancestry.
                // Any child that becomes hidden later is rechecked before IO.
                const auto rootKey=detail::fold(root);
                for(const auto& path:physical.paths){
                    result.pathInstanceId=path.instanceId;
                    if(!env.current())return defer(Reason::ContextRetired);
                    const bool needsLiveAncestry=detail::fold(path.instanceId)==rootKey||containsPath(hidden,path.instanceId);
                    if(containsPath(knownIds,path.instanceId)||(needsLiveAncestry&&!env.linkedPhysicalPathProven(root,path.instanceId)))
                        return defer(Reason::PhysicalAncestryUnproven);
                }
                for(const auto& path:physical.paths){
                    result.pathInstanceId=path.instanceId;
                    if(!containsPath(hidden,path.instanceId))continue;
                    if(!env.current())return defer(Reason::ContextRetired);
                    if(!env.linkedPhysicalPathProven(root,path.instanceId))return defer(Reason::PhysicalAncestryUnproven);
                    reason=guardBoth();if(reason!=Reason::Complete)return defer(reason);
                    (void)env.unhideBlockedPsPhysicalPath(path.instanceId);
                    ++result.unhideAttempts;
                    if(!env.current())return defer(Reason::ContextRetired);
                    hidden.clear();
                    if(!env.visibility(hidden))return defer(Reason::VisibilityUnproven);
                    if(containsPath(hidden,path.instanceId))return defer(Reason::PathStillHidden);
                }
                reason=guardBoth();if(reason!=Reason::Complete)return defer(reason);
                if(!env.finishBlockedPsPhysicalReturn(origin,knownIds))return defer(Reason::PhysicalRefreshUnproven);
                if(!env.current())return defer(Reason::ContextRetired);
                hidden.clear();
                if(!env.visibility(hidden))return defer(Reason::VisibilityUnproven);
                for(const auto& path:physical.paths)if(containsPath(hidden,path.instanceId)){
                    result.pathInstanceId=path.instanceId;return defer(Reason::PathStillHidden);
                }
                // Settle the root last, so a partial commit/restart retains
                // the provenance needed to finish the remaining physical work.
                auto paths=physical.paths;
                std::stable_partition(paths.begin(),paths.end(),[&](const auto& p){return detail::fold(p.instanceId)!=rootKey;});
                for(const auto& path:paths){
                    result.pathInstanceId=path.instanceId;
                    reason=guardBoth();if(reason!=Reason::Complete)return defer(reason);
                    if(!env.consumeReturnedPhysicalPath(origin,path.instanceId))return defer(Reason::PathCommitFailed);
                    ++result.settledPaths;
                }
                ++result.settledOrigins;result.pathInstanceId.clear();
                if(selectedPs){
                    reason=guard(ps.origin);if(reason!=Reason::Complete)return defer(reason);
                    if(env.targetAbsent(knownIds)){
                        if(!maySettleTarget(ps))return defer(Reason::TargetReclaimBootPending);
                        reason=guard(ps.origin);if(reason!=Reason::Complete)return defer(reason);
                        if(!env.consumeOrigin(ps.origin))return defer(Reason::OriginCommitFailed);
                        ++result.settledOrigins;
                        const auto* remaining=env.record();
                        if(!remaining||!remaining->obligations.empty())return defer(Reason::OriginCommitFailed);
                        result.state=State::Clean;result.reason=Reason::Complete;return result;
                    }
                }
                // Physically usable is not PS startup admission.
                return defer(Reason::PhysicalReturnedTargetStillPresent);
            }
            return {};
        };
        if(const auto returned=returnPairedPhysical())return *returned;
        if(!initiallyAbsent){
            // A capable backend holds the exact scope lease through removal,
            // both readbacks and the original Session commit. A historical pin
            // is a candidate filter, not a grant to acquire that lease.
            if constexpr(requires(const Obligation& group){env.dispatchWin5PsReclaim(group,knownIds);}){
                if(obligations.size()!=1)return defer(Reason::TargetAbsenceUnproven);
                const auto& group=obligations.front();
                if(!group.acceptedPsPin||!group.targetMayExist||!group.paths.empty()||!group.origin.physicalRoot.empty()||
                    group.origin.persona!="dualsense-edge"||!env.exactPinnedTargetSeen(*group.acceptedPsPin))
                    return defer(Reason::TargetAbsenceUnproven);
                const auto reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                switch(env.dispatchWin5PsReclaim(group,knownIds)){
                case ReclaimDispatch::Pending:return defer(Reason::ContextRetired);
                case ReclaimDispatch::Unconfirmed:return defer(Reason::TargetReclaimUnconfirmed);
                default:return defer(Reason::TargetAbsenceUnproven);
                }
            }else if constexpr(requires(const Obligation& group){
                env.exactPinnedTargetSeen(*group.acceptedPsPin);
                env.acquireWin5PsReclaim(group);
            }){
                if(obligations.size()!=1)return defer(Reason::TargetAbsenceUnproven);
                const auto& group=obligations.front();
                if(!group.acceptedPsPin||!group.targetMayExist||!group.paths.empty()||!group.origin.physicalRoot.empty()||
                    group.origin.persona!="dualsense-edge")return defer(Reason::TargetAbsenceUnproven);
                // A negative absence result includes unknown and unrelated targets.
                // Require the preceding census's exact match even to ask for a lease.
                if(!env.exactPinnedTargetSeen(*group.acceptedPsPin))return defer(Reason::TargetAbsenceUnproven);
                const auto sameLedger=[&](){
                    const auto* live=env.record();
                    if(!live||live->revision!=initialRevision||live->machineBinding!=machine||live->obligations.size()!=1)return false;
                    const auto& current=live->obligations.front();
                    return current.targetMayExist&&current.paths.empty()&&current.origin.physicalRoot.empty()&&current.acceptedPsPin&&
                        detail::sameOrigin(current.origin,group.origin)&&detail::samePin(*current.acceptedPsPin,*group.acceptedPsPin);
                };
                auto reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                if(!sameLedger())return defer(Reason::OriginCommitFailed);
                if(!env.current())return defer(Reason::ContextRetired);
                auto lease=env.acquireWin5PsReclaim(group);
                if(!lease)return defer(Reason::TargetAbsenceUnproven);
                reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                if(!sameLedger())return defer(Reason::OriginCommitFailed);
                if(!env.current())return defer(Reason::ContextRetired);
                // The backend revalidates owner, birth and exact topology under
                // the same claims as creation before each attempted mutation.
                if(!lease->removeIfStillOwned())return defer(Reason::TargetReclaimUnconfirmed);
                for(int i=0;i<2;++i){
                    reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                    if(!sameLedger())return defer(Reason::OriginCommitFailed);
                    if(!lease->stillExclusive())return defer(Reason::TargetReclaimUnconfirmed);
                    if(!env.targetAbsent(knownIds))return defer(Reason::TargetAbsenceUnproven);
                }
                // A writer can become active while the last census is in flight.
                reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                if(!sameLedger())return defer(Reason::OriginCommitFailed);
                if(!lease->stillExclusive())return defer(Reason::TargetReclaimUnconfirmed);
                if(!maySettleTarget(group))return defer(Reason::TargetReclaimBootPending);
                if(!env.current())return defer(Reason::ContextRetired);
                if(!env.consumeOrigin(group.origin))return defer(Reason::OriginCommitFailed);
                const auto* final=env.record();
                if(!final||!final->obligations.empty())return defer(Reason::OriginCommitFailed);
                result.settledOrigins=1;result.state=State::Clean;result.reason=Reason::Complete;return result;
            }
            return defer(Reason::TargetAbsenceUnproven);
        }
        for(const auto& group:obligations){
            for(const auto& path:group.paths){
                result.pathInstanceId=path.instanceId;
                auto reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                std::vector<std::string> hidden;
                if(!env.visibility(hidden))return defer(Reason::VisibilityUnproven);
                if(containsPath(hidden,path.instanceId)){
                    if(!env.pathProven(group.origin.physicalRoot,path.instanceId))return defer(Reason::PhysicalAncestryUnproven);
                    // Visibility and ancestry IO can outlive the initial target census.
                    // Recheck before exposing the physical path, not just before settlement.
                    if(!env.current())return defer(Reason::ContextRetired);
                    if(!env.targetAbsent(knownIds))return defer(Reason::TargetAbsenceUnproven);
                    reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                    // ACK loss is not completion. Conversely, a lost ACK may
                    // still have taken effect; only the later readback settles.
                    (void)env.unhide(path.instanceId);
                    ++result.unhideAttempts;
                    if(!env.current())return defer(Reason::ContextRetired);
                    hidden.clear();
                    if(!env.visibility(hidden))return defer(Reason::VisibilityUnproven);
                    if(containsPath(hidden,path.instanceId))return defer(Reason::PathStillHidden);
                }
                reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                if(!env.targetAbsent(knownIds))return defer(Reason::TargetAbsenceUnproven);
                // The device census can outlive the writer observations.
                reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                if(!env.consumePath(group.origin,path.instanceId))return defer(Reason::PathCommitFailed);
                ++result.settledPaths;
            }
            const auto* live=env.record();if(!live)return defer(Reason::StoreUnavailable);
            const bool remaining=std::any_of(live->obligations.begin(),live->obligations.end(),[&](const auto& value){return detail::sameOrigin(value.origin,group.origin);});
            if(remaining){
                auto reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                if(!env.targetAbsent(knownIds))return defer(Reason::TargetAbsenceUnproven);
                if(!maySettleTarget(group))return defer(Reason::TargetReclaimBootPending);
                reason=guard(group.origin);if(reason!=Reason::Complete)return defer(reason);
                if(!env.consumeOrigin(group.origin))return defer(Reason::OriginCommitFailed);
            }
            ++result.settledOrigins;result.pathInstanceId.clear();
        }
        const auto* finalRecord=env.record();
        if(!finalRecord||!finalRecord->obligations.empty())return defer(Reason::OriginCommitFailed);
        result.state=State::Clean;result.reason=Reason::Complete;return result;
    }catch(...){return defer(Reason::Exception);}
}
// On the final startup or OFF observation, return the old physical
// configuration without settling the virtual endpoint or granting Start.
template<class Environment>
inline Result returnStartupPhysicalFallback(Environment& env, Result result,
        const std::vector<std::string>& knownIds) noexcept {
    if(result.reason!=Reason::TargetAbsenceUnproven && result.reason!=Reason::TargetReclaimUnconfirmed &&
       result.reason!=Reason::TargetReclaimBootPending)return result;
    try {
        const auto* record=env.record();
        if(!record || record->machineBinding.rfind("windows-machine-guid:",0)!=0 ||
           !env.startupPhysicalFallbackCurrent())return result;
        const auto& groups=record->obligations;
        const auto groupCount=groups.size();
        if(groupCount==0 || groupCount>2)return result;
        const auto physical=groupCount==2 && groups.front().targetMayExist?groups.back():groups.front();
        const auto& origin=physical.origin;
        const auto& root=origin.physicalRoot;
        const auto rootId=detail::fold(root);
        // Match the direct physical USB instance recorded by the hide writer.
        // Steam Deck USB/IP also exposes USB instance IDs.
        if(origin.cliWriterProtocol!=1 ||
           !std::string_view(rootId).starts_with("USB\\VID_") ||
           std::string_view(rootId).starts_with("USB\\VID_28DE&PID_1205") ||
           rootId.find("HIDMAESTRO")!=std::string::npos || rootId.find("VIGEM")!=std::string::npos)return result;
        if(groupCount==2){
            const auto& target=groups.front().targetMayExist?groups.front():groups.back();
            if(target.origin.cliWriterProtocol!=1 || !pairedTargetPhysical(target,physical))return result;
        }else{
            // The target reclaimer can commit first, leaving one exact root.
            if(physical.targetMayExist || physical.acceptedPsPin ||
               std::none_of(physical.paths.begin(),physical.paths.end(),[&](const auto& path){
                   return detail::fold(path.instanceId)==rootId;
               }))return result;
        }
        auto revision=record->revision;
        const auto machine=record->machineBinding;
        const auto sameRecord=[&]{
            if(!env.startupPhysicalFallbackCurrent())return false;
            const auto* live=env.record();
            return live && live->revision==revision && live->machineBinding==machine;
        };
        const auto currentOwned=[&]{
            return sameRecord() && env.nativeDead(origin.parent) && env.hostDead(origin.host) &&
                env.writersQuiet() && sameRecord();
        };
        if(!currentOwned() || !env.linkedPhysicalPathProven(root,root) || !sameRecord())return result;
        auto paths=physical.paths;
        const auto isRoot=[&](const auto& path){return detail::fold(path.instanceId)==detail::fold(root);};
        std::stable_partition(paths.begin(),paths.end(),[&](const auto& path){return !isRoot(path);});
        std::vector<std::string> hidden;
        if(!env.visibility(hidden))return result;
        // Validate the entire hidden set owned by this duty before writing.
        for(const auto& path:paths){
            if(containsPath(knownIds,path.instanceId))return result;
            if(containsPath(hidden,path.instanceId) &&
               (!hasPathDispatchEvidence(path.stage) || !env.linkedPhysicalPathProven(root,path.instanceId)))return result;
        }
        for(const auto& path:paths){
            if(!containsPath(hidden,path.instanceId))continue;
            if(!hasPathDispatchEvidence(path.stage) || !sameRecord() || !env.linkedPhysicalPathProven(root,path.instanceId) ||
               !currentOwned())return result;
            (void)env.unhideStartupPhysicalPath(path.instanceId);
            ++result.unhideAttempts;
            // Unhiding a confirmed GPD root can promote the existing root duty
            // to a durable refresh obligation. No other ledger change is expected.
            const auto* live=env.record();
            if(!live)return result;
            if(live->revision!=revision){
                if(!isRoot(path) || live->revision!=revision+1 || live->obligations.size()!=groupCount ||
                   !std::any_of(live->obligations.begin(),live->obligations.end(),[&](const auto& entry){
                       return detail::sameOrigin(entry.origin,origin) && rootReturnRecorded(entry);
                   }))return result;
                revision=live->revision;
            }
            if(!sameRecord() || !env.visibility(hidden) || containsPath(hidden,path.instanceId))return result;
        }
        if(!currentOwned() || !env.finishStartupPhysicalFallback(origin) || !sameRecord() || !env.visibility(hidden))return result;
        for(const auto& path:paths)if(containsPath(hidden,path.instanceId))return result;
        for(const auto& path:paths){
            if(!currentOwned() || !env.consumeReturnedPhysicalPath(origin,path.instanceId))return result;
            ++revision;
            ++result.settledPaths;
        }
        ++result.settledOrigins;
        result.reason=Reason::PhysicalReturnedTargetStillPresent;
    }catch(...){result.reason=Reason::Exception;}
    return result;
}
} // namespace ymcc::targetReturn::coldExecution
