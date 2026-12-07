#pragma once
#include "win5_ps_return_pnp_timeline.h"
#include "win5_ps_legacy_setupapi_reader.h"
#include "virtual_target_return_session.h"
#include <newdev.h>
#include <setupapi.h>
#pragma comment(lib,"newdev.lib")
#pragma comment(lib,"setupapi.lib")

namespace ymcc::targetReturn::psReclaimPnp {
enum class Outcome { NotAdmitted, UnprovenPair, UnsupportedStack, RequestFailed, Vetoed, Acknowledged, RestartRequired,
                     FenceUnavailable, FenceCommitFailed };
struct Reply { CONFIGRET status=CR_FAILURE; PNP_VETO_TYPE veto=PNP_VetoTypeUnknown; };
struct UninstallReply { bool issued=false,accepted=false,restartRequired=false; DWORD win32=ERROR_SUCCESS; };
struct Result {
    Outcome outcome=Outcome::NotAdmitted;
    Reply reply{};
    UninstallReply uninstall{};
    bool retryFenceClear=false;
    bool acknowledged() const noexcept {return outcome==Outcome::Acknowledged;}
};

enum class Completion { Unconfirmed, ContextRetired, AbsenceUnproven, CommitUnconfirmed, Settled, SettledFenceRetained };
inline bool settled(Completion completion) noexcept {
    return completion==Completion::Settled||completion==Completion::SettledFenceRetained;
}

enum class Route { None, Witness, Legacy };
inline bool noInstallWitness(LoadState state,const Record* record) noexcept {
    return state==LoadState::Missing||(state==LoadState::Valid&&record&&record->obligations.empty());
}
inline bool legacyFenceAllowsSettlement(const Record& ledger,const Obligation& group,LoadState state,
                                        const Record* fence,std::string_view boot) {
    if(state==LoadState::Missing)return true;
    if(state!=LoadState::Valid||!fence)return false;
    if(fence->obligations.empty()||fence->obligations.front().origin.transactionId!=group.origin.transactionId)return true;
    return psLegacyFenceMatches(ledger,group,*fence)&&!psLegacyFenceBlocksAbsence(ledger,group,*fence,boot);
}
inline Route selectRoute(const Record& ledger,const Obligation& group,const LoadResult& witness,
                         const LoadResult& fence,std::string_view boot) {
    const auto* saved=fence.record?&*fence.record:nullptr;
    if(!detail::psBootIdentity(boot)||!legacyFenceAllowsSettlement(ledger,group,fence.state,saved,boot))return Route::None;
    if(witness.state==LoadState::Valid&&witness.record&&matchingPsWitness(ledger,group,*witness.record))
        return psReclaimBlocksAbsence(ledger,group,*witness.record,boot)?Route::None:Route::Witness;
    return psLegacyFenceGroup(group)&&noInstallWitness(witness.state,witness.record?&*witness.record:nullptr)&&
        (!saved||saved->obligations.empty()||psLegacyFenceMatches(ledger,group,*saved))?Route::Legacy:Route::None;
}

// Unlike cold history, this origin comes from the still-owned Native tuple.
// A disk pin or matching VID/PID alone must never select a live return target.
inline const Obligation* currentNativeGroup(const Record& ledger,const Origin& owned,
        const ProcessIdentity& self,const AcceptedPsPin& retiredPin,bool exactHostExited) {
    if(!exactHostExited||!detail::sameProcess(owned.parent,self)||
       owned.persona!="dualsense-edge"||owned.cliWriterProtocol!=1||!owned.physicalRoot.empty()||
       !detail::pin(retiredPin)||retiredPin.hidInstanceIds.size()!=1||
       std::count_if(ledger.obligations.begin(),ledger.obligations.end(),[](const Obligation& group){
           return group.targetMayExist;
       })!=1)return nullptr;
    const auto found=std::find_if(ledger.obligations.begin(),ledger.obligations.end(),[&](const Obligation& group){
        return sameOrigin(group.origin,owned)&&group.targetMayExist&&group.paths.empty()&&group.acceptedPsPin&&
            detail::samePin(*group.acceptedPsPin,retiredPin);
    });
    return found==ledger.obligations.end()?nullptr:&*found;
}

inline bool liveQuarantineMaySettle(bool workerDone,bool writeMayHaveIssued,bool witnessedAbsent) noexcept {
    return workerDone&&(!writeMayHaveIssued||witnessedAbsent);
}

inline bool liveReceiptMayBeRechecked(const Result& result,Completion completion) noexcept {
    return result.acknowledged()&&result.uninstall.issued&&result.uninstall.accepted&&
        !result.uninstall.restartRequired&&!result.retryFenceClear&&!settled(completion);
}

// A fresh read-only proof, not another removal attempt. The caller pins the
// retirement; a power or intent change between samples discards the first read.
struct LiveAbsenceRecheck {
    std::uint64_t power=0,intent=0;
    bool firstAbsent=false;

    template<class Current,class Absent> bool sample(std::uint64_t generation,std::uint64_t demand,
                                               Current&& current,Absent&& absent) {
        if(power!=generation||intent!=demand){power=generation;intent=demand;firstAbsent=false;}
        if(!generation||!demand||!current()||!absent()||!current()){
            firstAbsent=false;
            return false;
        }
        if(firstAbsent)return true;
        firstAbsent=true;
        return false;
    }
};

// Under the same SDK lease, an ACK cannot settle a stale or unverified target.
template<class Current,class Absent,class Commit> Completion finishWitnessedUninstall(const Result& result,
        Current&& current,Absent&& absent,Commit&& commit) {
    const bool confirmedDespiteFileFailure=result.retryFenceClear&&result.outcome==Outcome::FenceCommitFailed&&
        result.uninstall.issued&&result.uninstall.accepted&&!result.uninstall.restartRequired;
    if(!result.acknowledged()&&!confirmedDespiteFileFailure)return Completion::Unconfirmed;
    for(int i=0;i<2;++i){
        if(!current())return Completion::ContextRetired;
        if(!absent())return Completion::AbsenceUnproven;
    }
    if(!current())return Completion::ContextRetired;
    return commit()?Completion::Settled:Completion::CommitUnconfirmed;
}

// Ordinary query-remove on a freshly located root. No forced removal, child
// removal, privilege escalation or NO_RESTART (the saved PS preset must reopen).
struct ProductionPort : psPnpTimeline::ProductionReader {
    std::optional<DWORD> capabilities(DEVINST node) const noexcept {
        ULONG type=0,size=sizeof(DWORD);DWORD caps=0;
        if(CM_Get_DevNode_Registry_PropertyW(node,CM_DRP_CAPABILITIES,&type,&caps,&size,0)!=CR_SUCCESS ||
           type!=REG_DWORD || size!=sizeof(caps))return {};
        return caps;
    }
    Reply queryRemove(DEVINST node) const noexcept {
        Reply result;
        wchar_t vetoName[MAX_PATH]{};
        result.status=CM_Query_And_Remove_SubTreeW(node,&result.veto,vetoName,MAX_PATH,CM_REMOVE_UI_NOT_OK);
        return result;
    }
    // Rebind the SetupAPI element to the exact Configuration Manager node.
    // The final callback also rechecks the full pair and dispatch authority.
    template<class Final> UninstallReply uninstallExact(DEVINST root,const AcceptedPsPin& pin,Final&& final) const {
        struct Set {
            HDEVINFO value=SetupDiCreateDeviceInfoList(nullptr,nullptr);
            ~Set(){if(value!=INVALID_HANDLE_VALUE)SetupDiDestroyDeviceInfoList(value);}
        } devices;
        if(devices.value==INVALID_HANDLE_VALUE)return {false,false,false,GetLastError()};
        std::wstring id(pin.sdkRootInstanceId.begin(),pin.sdkRootInstanceId.end());
        SP_DEVINFO_DATA info{sizeof(info)};
        if(!SetupDiOpenDeviceInfoW(devices.value,id.c_str(),nullptr,0,&info))return {false,false,false,GetLastError()};
        if(info.DevInst!=root||!exactId(info.DevInst,id)||!final())return {};
        BOOL restart=FALSE;
        const bool ok=DiUninstallDevice(nullptr,devices.value,&info,0,&restart)!=FALSE;
        const auto error=ok?ERROR_SUCCESS:GetLastError();
        return {true,ok,restart!=FALSE,error};
    }
};

class Attempt final {
    bool dispatched_=false;
public:
    Attempt()=default;
    Attempt(const Attempt&)=delete;
    Attempt& operator=(const Attempt&)=delete;

    // One Attempt per exclusive group lease. `current` must prove the held SDK
    // claims, no competing writer, and the original OFF/reopen ticket. `anchor`
    // must be independently bound to this transaction, not the first read here.
    // The caller keeps the lease through the synchronous OS call, absence reads
    // and commit. An ACK alone does not authorize settlement.
    template<class Port,class Current> Result run(Port& port,const AcceptedPsPin& pin,
            const std::optional<psPnpTimeline::PairFingerprint>& anchor,Current&& current) {
        return withExactRoot(port,pin,anchor,current,[&](const auto& checked){
            const auto reply=port.queryRemove(checked.root);
            const auto outcome=reply.status==CR_SUCCESS?Outcome::Acknowledged:
                reply.status==CR_REMOVE_VETOED?Outcome::Vetoed:Outcome::RequestFailed;
            return Result{outcome,reply};
        });
    }

    template<class Port,class Current> Result runUninstall(Port& port,const AcceptedPsPin& pin,
            const std::optional<psPnpTimeline::PairFingerprint>& anchor,Current&& current) {
        return runUninstall(port,pin,anchor,current,[]{return true;});
    }

    template<class Port,class Current,class Arm> Result runUninstall(Port& port,const AcceptedPsPin& pin,
            const std::optional<psPnpTimeline::PairFingerprint>& anchor,Current&& current,Arm&& arm) {
        return withExactRoot(port,pin,anchor,current,[&](const auto& checked){
            const auto reply=port.uninstallExact(checked.root,pin,[&]{
                if(!current()||!arm()||!current())return false;
                const auto last=psPnpTimeline::readExactPair(port,pin);
                return last && last->root==checked.root && last->child==checked.child &&
                    last->fingerprint==*anchor && current();
            });
            const auto outcome=!reply.issued
                ?(reply.win32==ERROR_SUCCESS?Outcome::NotAdmitted:Outcome::RequestFailed)
                :(!reply.accepted?Outcome::RequestFailed:
                  reply.restartRequired?Outcome::RestartRequired:Outcome::Acknowledged);
            return Result{outcome,{},reply};
        });
    }
private:
    template<class Port,class Current,class Action> Result withExactRoot(Port& port,const AcceptedPsPin& pin,
            const std::optional<psPnpTimeline::PairFingerprint>& anchor,Current&& current,Action&& action) {
        if(dispatched_ || !anchor || !anchor->complete() || !current())return {};
        const auto before=psPnpTimeline::readExactPair(port,pin);
        if(!before || before->fingerprint!=*anchor)return {Outcome::UnprovenPair};
        if(!current())return {};
        const auto caps=port.capabilities(before->root);
        if(!caps || (*caps&CM_DEVCAP_SURPRISEREMOVALOK))return {Outcome::UnsupportedStack};
        if(!current())return {};
        const auto after=psPnpTimeline::readExactPair(port,pin);
        if(!psPnpTimeline::sameInstallationAcrossReadbacks(*anchor,before,after))return {Outcome::UnprovenPair};
        if(!current())return {};
        dispatched_=true;
        return action(*after);
    }
};

// Used on the worker that owns the SDK claims; the sidecar Session remains
// held during the OS call. This never settles the canonical return ledger.
template<class Port,class Current> Result runWitnessedUninstall(Port& port,Session& sidecar,const Record& ledger,
        const Obligation& group,const std::string& boot,Current&& current) {
    const auto* saved=sidecar.record();
    if(!saved||!sidecar.historyBindingMatched()||!detail::psBootIdentity(boot))return {Outcome::FenceUnavailable};
    const auto* witness=matchingPsWitness(ledger,group,*saved);
    if(!witness||psReclaimBlocksAbsence(ledger,group,*saved,boot))return {Outcome::FenceUnavailable};
    const psPnpTimeline::PairFingerprint anchor{
        {witness->rootFirst,witness->rootLast,witness->rootDriver,witness->rootInf},
        {witness->childFirst,witness->childLast,witness->childDriver,witness->childInf},"MSHIDUMDF"};
    if(!anchor.complete())return {Outcome::UnprovenPair};
    // With a previously armed different boot, preserve that mark until this
    // request proves its own authority to dispatch. A failed write isn't ACK.
    bool armed=false,armFailed=false;
    Attempt attempt;
    auto result=attempt.runUninstall(port,*group.acceptedPsPin,anchor,current,[&]{
        armed=sidecar.setPsReclaimBoot(ledger,group,boot,true);
        armFailed=!armed;
        return armed;
    });
    if(armFailed)result.outcome=Outcome::FenceCommitFailed;
    if(armed&&(!result.uninstall.issued||result.acknowledged())&&
       !sidecar.setPsReclaimBoot(ledger,group,boot,false)){
        // Only the original successful, no-restart OS reply may carry one
        // write-only retry to the existing under-lease absence checkpoint.
        result.retryFenceClear=result.acknowledged()&&psAtomicReplaceMayRetry(sidecar.error());
        result.outcome=Outcome::FenceCommitFailed;
    }
    return result;
}

// The old path uses a distinct write-ahead fence, never a reconstructed
// creation witness. Context must include the SDK lease and quiet old writers.
template<class Port,class History,class Utc,class Current,class Owner>
Result runLegacyUninstall(Port& port,History& history,Utc&& utc,Session& fence,const Record& ledger,
                          const Obligation& group,const std::string& boot,Current&& current,Owner&& owner) {
    namespace legacy=psLegacyHistory;
    const auto* saved=fence.record();
    if(!current()||!saved||!fence.historyBindingMatched()||!detail::psBootIdentity(boot)||
       !validRecord(*saved,nullptr,RecordRole::PsLegacyFence)||ledger.obligations.size()!=1||
       !samePsLegacyFenceGroup(ledger.obligations.front(),group)||
       (!saved->obligations.empty()&&!psLegacyFenceMatches(ledger,group,*saved))||
       psLegacyFenceBlocksAbsence(ledger,group,*saved,boot))return {Outcome::FenceUnavailable};
    const auto proof=legacy::readRetiredCandidate(group,port,history,utc,current,owner);
    if(proof.state!=legacy::Assessment::Corroborated||!proof.fingerprint)return {Outcome::UnprovenPair};
    bool armed=false,armFailed=false;
    Attempt attempt;
    auto result=attempt.runUninstall(port,*group.acceptedPsPin,proof.fingerprint,current,[&]{
        const auto refreshed=legacy::readRetiredCandidate(group,port,history,utc,current,owner);
        if(refreshed.state!=legacy::Assessment::Corroborated||refreshed.fingerprint!=proof.fingerprint||!current())return false;
        armed=fence.setPsLegacyReclaimBoot(ledger,group,boot,true);
        armFailed=!armed;
        return armed;
    });
    if(armFailed||(armed&&!result.uninstall.issued&&!fence.setPsLegacyReclaimBoot(ledger,group,boot,false)))
        result.outcome=Outcome::FenceCommitFailed;
    // Issued but not confirmed: preserve the boot fence, even if an early
    // census cannot find the target. Only final absence or a new boot can settle.
    return result;
}

template<class Current,class Absent,class Commit>
Completion finishLegacyUninstall(const Result& result,Session& fence,const Record& ledger,
        const Obligation& group,const std::string& boot,Current&& current,Absent&& absent,Commit&& commit) {
    if(!result.acknowledged()||!result.uninstall.issued||!result.uninstall.accepted||result.uninstall.restartRequired||
       !fence.record()||!psLegacyFenceMatches(ledger,group,*fence.record())||!detail::psBootIdentity(boot)||
       !psLegacyFenceBlocksAbsence(ledger,group,*fence.record(),boot))return Completion::Unconfirmed;
    const auto completion=finishWitnessedUninstall(result,current,absent,commit);
    if(completion!=Completion::Settled)return completion;
    // Keep the fence durable until the canonical debt has actually committed.
    // A failed erase thereafter cannot resurrect the debt or authorize redispatch.
    return fence.setPsLegacyReclaimBoot(ledger,group,boot,false)?Completion::Settled:Completion::SettledFenceRetained;
}
}
