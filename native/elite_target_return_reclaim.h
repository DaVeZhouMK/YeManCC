#pragma once
#include "elite_target_return_witness.h"
#include "win5_ps_return_reclaim_pnp.h"

namespace ymcc::targetReturn::eliteReclaim {
enum class Outcome { NotAdmitted, PairUnproven, FenceUnconfirmed, PendingReceipt,
                     Unsent, ContextRetired, AbsenceUnproven, CommitUnconfirmed, Settled };
struct Result {
    Outcome outcome=Outcome::NotAdmitted;
    psReclaimPnp::UninstallReply uninstall;
};

inline eliteWitness::ReturnCheck inspect(const Record& ledger,const Obligation& group,const LoadResult& saved,
                                        std::string_view boot){
    using Route=eliteWitness::ReturnRoute;
    if(!eliteWitness::targetGroup(group))return {};
    const auto missing=[&]{return eliteWitness::ReturnCheck{detail::psBootIdentity(boot)?Route::RecoverRetiredOwner:Route::Untracked};};
    if(saved.state==LoadState::Missing)return missing();
    if(saved.state!=LoadState::Valid||!saved.record)return {Route::Blocked};
    const auto& side=*saved.record;
    if(side.obligations.empty())return missing();
    const auto& prior=side.obligations.front().origin;
    if(prior.transactionId!=group.origin.transactionId){
        const bool outstanding=std::any_of(ledger.obligations.begin(),ledger.obligations.end(),[&](const auto& item){
            return item.origin.transactionId==prior.transactionId;
        });
        return outstanding?eliteWitness::ReturnCheck{}:missing();
    }
    const auto* proof=matchingEliteWitness(ledger,group.origin,side);
    if(!proof)return {Route::Blocked};
    auto route=Route::Observe;
    if(!detail::psBootIdentity(boot)){
        if(side.eliteReclaim!=EliteReclaimState::None)route=Route::Blocked;
    }else if(detail::fold(boot)==detail::fold(proof->boot)){
        switch(side.eliteReclaim){
        case EliteReclaimState::None:route=Route::MayRemove;break;
        case EliteReclaimState::AcceptedNoRestart:route=Route::VerifyAccepted;break;
        default:route=Route::Blocked;break;
        }
    }
    return {route,{proof->fingerprint.endpoint.root,proof->fingerprint.child}};
}

struct ProductionUninstall {
    template<class Final> psReclaimPnp::UninstallReply operator()(DEVINST root,std::string_view id,Final&& final) const {
        if(!root||!std::string_view(id).starts_with(eliteWitness::rootPrefix)||!detail::instance(id))return {};
        struct Set {
            HDEVINFO value=SetupDiCreateDeviceInfoList(nullptr,nullptr);
            ~Set(){if(value!=INVALID_HANDLE_VALUE)SetupDiDestroyDeviceInfoList(value);}
        } devices;
        if(devices.value==INVALID_HANDLE_VALUE)return {false,false,false,GetLastError()};
        const std::wstring name(id.begin(),id.end());
        SP_DEVINFO_DATA info{sizeof(info)};
        if(!SetupDiOpenDeviceInfoW(devices.value,name.c_str(),nullptr,0,&info))return {false,false,false,GetLastError()};
        if(info.DevInst!=root||!psPnpTimeline::ProductionReader{}.exactId(root,name)||!final())return {};
        BOOL restart=FALSE;
        const bool ok=DiUninstallDevice(nullptr,devices.value,&info,0,&restart)!=FALSE;
        return {true,ok,restart!=FALSE,ok?ERROR_SUCCESS:GetLastError()};
    }
};

// All ports are synchronous and the caller holds the exact SDK lease and
// sidecar Session through the entire run. Current also covers the canonical
// revision, writer retirement, player intent and power generation.
template<class Current,class Confirm,class Uninstall,class Absent,class Commit>
Result run(Session& sidecar,const Record& ledger,const Origin& origin,std::string_view boot,
           Current&& current,Confirm&& confirm,Uninstall&& uninstall,Absent&& absent,Commit&& commit){
    using State=EliteReclaimState;
    const auto* saved=sidecar.record();
    const auto* exact=saved?matchingEliteWitness(ledger,origin,*saved):nullptr;
    if(!sidecar.historyBindingMatched()||!exact||!detail::psBootIdentity(boot)||detail::fold(exact->boot)!=detail::fold(boot)||!current())return {};
    const auto proof=*exact; // Session publication can invalidate the original pointer.
    const auto state=saved->eliteReclaim;
    if(state==State::MayHaveIssued)return {Outcome::PendingReceipt};
    const auto transition=[&](State from,State to){return sidecar.transitionEliteReclaim(ledger,origin,boot,from,to);};
    Result result;
    if(state==State::None){
        const auto before=confirm(proof);
        if(!before||before->fingerprint!=proof.fingerprint||!current())return {Outcome::PairUnproven};
        bool armed=false,armFailed=false;
        result.uninstall=uninstall(before->root,proof.fingerprint.endpoint.root,[&]{
            if(armed||armFailed||!current())return false;
            const auto final=confirm(proof);
            if(!eliteWitness::sameIncarnation(proof.fingerprint,before,final)||!current())return false;
            if(!transition(State::None,State::MayHaveIssued)){armFailed=true;return false;}
            armed=true;
            return current();
        });
        if(armFailed)return {Outcome::FenceUnconfirmed,result.uninstall};
        if(!result.uninstall.issued){
            if(armed&&(!current()||!transition(State::MayHaveIssued,State::None)))
                return {Outcome::FenceUnconfirmed,result.uninstall};
            return {Outcome::Unsent,result.uninstall};
        }
        if(!armed||!result.uninstall.accepted||result.uninstall.restartRequired||!current())
            return {Outcome::PendingReceipt,result.uninstall};
        if(!transition(State::MayHaveIssued,State::AcceptedNoRestart))
            return {Outcome::FenceUnconfirmed,result.uninstall};
    }
    // A previously accepted no-restart attempt can resume verification, but
    // cannot re-enter the writer. A late result alone cannot settle anything.
    for(int i=0;i<2;++i){
        if(!current())return {Outcome::ContextRetired,result.uninstall};
        if(!absent(proof.fingerprint))return {Outcome::AbsenceUnproven,result.uninstall};
    }
    if(!current())return {Outcome::ContextRetired,result.uninstall};
    result.outcome=commit()?Outcome::Settled:Outcome::CommitUnconfirmed;
    return result;
}
}
