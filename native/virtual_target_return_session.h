#pragma once
#include "virtual_target_return_store.h"
#include <utility>
#ifdef _WIN32

// A cooperating-writer file session only. Every record remains historical data.
// No device/process work, cold cleanup authority, retries, timers or discovery.
namespace ymcc::targetReturn {
enum class SessionErrorCode { None, Invalid, RetryableIo, TransformRejected };
struct SessionError {
    SessionErrorCode code=SessionErrorCode::None;
    DWORD win32Error=0;
    std::string reason;
};
namespace sessionDetail {
inline constexpr DWORD ownerShareMode=0;
}
// The .owner handle serializes writers across Session objects/processes only.
// Every call on the same Session, including reads, must be serialized by the
// existing single Host lifecycle lock. Session has no internal thread safety.
class Session final {
public:
    // Returns an inspectable failed session on any open error; never an empty
    // fallback record. Nonmovable, with C++17 guaranteed factory copy elision.
    static Session open(const std::wstring& absolutePath,const std::string& machineBinding){return Session(absolutePath,machineBinding,RecordRole::ReturnLedger);}
    static Session openPsWitness(const std::wstring& absolutePath,const std::string& machineBinding){return Session(absolutePath,machineBinding,RecordRole::PsWitness);}
    static Session openPsLegacyFence(const std::wstring& absolutePath,const std::string& machineBinding){return Session(absolutePath,machineBinding,RecordRole::PsLegacyFence);}
    static Session openEliteWitness(const std::wstring& absolutePath,const std::string& machineBinding){return Session(absolutePath,machineBinding,RecordRole::EliteWitness);}
    ~Session()=default;
    Session(const Session&)=delete;
    Session& operator=(const Session&)=delete;
    Session(Session&&)=delete;
    Session& operator=(Session&&)=delete;

    bool ready()const noexcept{return owner_.valid()&&record_.has_value();}
    const SessionError& error()const noexcept{return error_;}
    // Null on open failure. A successful load is no current output admission,
    // owner-death proof, target absence proof or permission to consume anything.
    const Record* record()const noexcept{return ready()?&*record_:nullptr;}
    LoadState openedFrom()const noexcept{return openedFrom_;}
    bool historyBindingMatched()const noexcept{return historyBindingMatched_;}

    bool reservePath(std::uint64_t expectedRevision,const Origin& exactOrigin,const std::string& path,ReservationProof proof){
        return update([&](Record& candidate,std::string& error){return targetReturn::reservePath(*record_,expectedRevision,exactOrigin,path,proof,candidate,&error);});
    }
    bool markMayHaveIssued(std::uint64_t expectedRevision,const Origin& exactOrigin,const std::string& path){
        return update([&](Record& candidate,std::string& error){return targetReturn::markMayHaveIssued(*record_,expectedRevision,exactOrigin,path,candidate,&error);});
    }
    bool rememberConfirmedWin5PsRootHide(const Origin& exactOrigin,bool exactWin5,bool rootHidden){
        if(!exactWin5||!rootHidden||exactOrigin.persona!="dualsense-edge"||exactOrigin.physicalRoot.empty())return true;
        const auto* live=record();if(!live)return false;
        for(const auto& group:live->obligations)if(sameOrigin(group.origin,exactOrigin))
            for(const auto& path:group.paths)if(detail::fold(path.instanceId)==detail::fold(exactOrigin.physicalRoot))
                return markMayHaveIssued(live->revision,exactOrigin,exactOrigin.physicalRoot);
        return true; // A child or another origin cannot create a root duty.
    }
    bool reserveNativeOwnedSet(std::uint64_t expectedRevision,const Origin& exactOrigin,
            const std::vector<std::string>& paths,NativeOwnedSetProof proof){
        return update([&](Record& candidate,std::string& error){return targetReturn::reserveNativeOwnedSet(*record_,expectedRevision,exactOrigin,paths,proof,candidate,&error);});
    }
    bool reserveTarget(std::uint64_t expectedRevision,const Origin& exactOrigin,TargetCreationProof proof){
        return update([&](Record& candidate,std::string& error){return targetReturn::reserveTargetCreation(*record_,expectedRevision,exactOrigin,proof,candidate,&error);});
    }
    bool attachAcceptedPsPin(std::uint64_t expectedRevision,const Origin& exactOrigin,const AcceptedPsPin& pin){
        return update([&](Record& candidate,std::string& error){return targetReturn::attachAcceptedPsPin(*record_,expectedRevision,exactOrigin,pin,candidate,&error);});
    }
    bool saveEliteCreateProof(const Record& ledger,const Origin& origin,const eliteWitness::CreateProof& proof){
        return update([&](Record& candidate,std::string& error){
            const auto& current=*record_;
            if(role_!=RecordRole::EliteWitness||!historyBindingMatched_||ledger.machineBinding!=current.machineBinding||
               !validRecord(ledger)||!eliteWitness::valid(proof))return detail::fail(&error,"elite-witness-context-invalid");
            const auto group=std::find_if(ledger.obligations.begin(),ledger.obligations.end(),[&](const auto& g){
                return eliteWitness::targetGroup(g)&&sameOrigin(g.origin,origin);
            });
            if(group==ledger.obligations.end())return detail::fail(&error,"elite-witness-reservation-missing");
            if(!current.obligations.empty()){
                const auto& prior=current.obligations.front();
                if(prior.origin.transactionId==origin.transactionId){
                    if(sameOrigin(prior.origin,origin)&&prior.eliteCreateProof==proof){candidate=current;return true;}
                    return detail::fail(&error,"elite-witness-rewrite-refused");
                }
                if(std::any_of(ledger.obligations.begin(),ledger.obligations.end(),[&](const auto& g){
                    return g.origin.transactionId==prior.origin.transactionId;
                }))return detail::fail(&error,"elite-witness-old-duty-still-open");
            }
            if(!revisionMatches(current,current.revision,&error,role_))return false;
            candidate=current;candidate.obligations={*group};candidate.obligations.front().eliteCreateProof=proof;
            candidate.eliteReclaim=EliteReclaimState::None;
            return detail::bump(candidate,&error)&&validRecord(candidate,&error,role_);
        });
    }
    // Caller holds this Session through the one exact attempt. Only that
    // caller may resolve MayHaveIssued via a definitive OS result or no call.
    bool transitionEliteReclaim(const Record& ledger,const Origin& origin,std::string_view boot,
                                EliteReclaimState from,EliteReclaimState to){
        return update([&](Record& candidate,std::string& error){
            const auto& current=*record_;
            const auto* proof=role_==RecordRole::EliteWitness&&historyBindingMatched_?
                matchingEliteWitness(ledger,origin,current):nullptr;
            const bool legal=(from==EliteReclaimState::None&&to==EliteReclaimState::MayHaveIssued)||
                (from==EliteReclaimState::MayHaveIssued&&(to==EliteReclaimState::None||to==EliteReclaimState::AcceptedNoRestart));
            if(!legal||!proof||!detail::psBootIdentity(boot)||detail::fold(proof->boot)!=detail::fold(boot)||
               current.eliteReclaim!=from)return detail::fail(&error,"elite-reclaim-transition-refused");
            if(!revisionMatches(current,current.revision,&error,role_))return false;
            candidate=current;candidate.eliteReclaim=to;
            return detail::bump(candidate,&error)&&validRecord(candidate,&error,role_);
        });
    }
    // Only for the separate single-witness Session. A signed-in controller
    // cannot rely on this optional record, and older builds never open it.
    bool replacePsInstallWitness(const Obligation& exact){
        return update([&](Record& candidate,std::string& error){
            const auto& current=*record_;
            if(role_!=RecordRole::PsWitness)return detail::fail(&error,"ps-separate-witness-role-invalid");
            if(!revisionMatches(current,current.revision,&error,role_))return false;
            candidate=current;candidate.obligations={exact};candidate.psReclaimBoot.clear();
            if(!validRecord(candidate,&error,role_))return false;
            if(!current.obligations.empty()&&current.obligations.front().origin.transactionId==exact.origin.transactionId){
                if(sameOrigin(current.obligations.front().origin,exact.origin)&&
                   detail::samePin(*current.obligations.front().acceptedPsPin,*exact.acceptedPsPin)){
                    candidate=current;return true;
                }
                return detail::fail(&error,"ps-separate-witness-rewrite-rejected");
            }
            return detail::bump(candidate,&error);
        });
    }
    // Hold this Session over dispatch. Only an authoritative no-restart reply
    // or a definitively unsent call may clear the same-boot fence.
    bool setPsReclaimBoot(const Record& ledger,const Obligation& exact,const std::string& boot,bool arm){
        return update([&](Record& candidate,std::string& error){
            const auto& current=*record_;
            if(role_!=RecordRole::PsWitness||!historyBindingMatched_||!detail::psBootIdentity(boot)||
               !matchingPsWitness(ledger,exact,current))return detail::fail(&error,"ps-reclaim-scope-mismatch");
            const bool sameBoot=detail::fold(current.psReclaimBoot)==detail::fold(boot);
            if(arm==sameBoot)return detail::fail(&error,"ps-reclaim-boot-transition-invalid");
            if(!revisionMatches(current,current.revision,&error,role_))return false;
            candidate=current;candidate.psReclaimBoot=arm?boot:std::string{};
            return detail::bump(candidate,&error);
        });
    }
    bool setPsLegacyReclaimBoot(const Record& ledger,const Obligation& exact,const std::string& boot,bool arm){
        return update([&](Record& candidate,std::string& error){
            const auto& current=*record_;
            if(role_!=RecordRole::PsLegacyFence||!historyBindingMatched_||!detail::psBootIdentity(boot)||
               ledger.machineBinding!=current.machineBinding||!validRecord(ledger)||ledger.obligations.size()!=1||
               !samePsLegacyFenceGroup(ledger.obligations.front(),exact))
                return detail::fail(&error,"ps-legacy-fence-scope-mismatch");
            const bool existing=!current.obligations.empty();
            const bool sameBoot=existing&&detail::fold(current.psReclaimBoot)==detail::fold(boot);
            if((existing&&!psLegacyFenceMatches(ledger,exact,current))||(arm?sameBoot:!sameBoot))
                return detail::fail(&error,"ps-legacy-fence-transition-invalid");
            if(!revisionMatches(current,current.revision,&error,role_))return false;
            candidate=current;
            if(arm){candidate.obligations={exact};candidate.psReclaimBoot=boot;}
            else {candidate.obligations.clear();candidate.psReclaimBoot.clear();}
            return detail::bump(candidate,&error)&&validRecord(candidate,&error,role_);
        });
    }
    // Caller must first prove the exact path has returned / target origin is
    // settled. Disk data and this session never supply that external proof.
    bool consumePath(std::uint64_t expectedRevision,const Origin& exactOrigin,const std::string& path){
        return update([&](Record& candidate,std::string& error){return targetReturn::consumePath(*record_,expectedRevision,exactOrigin,path,candidate,&error);});
    }
    bool consumeOrigin(std::uint64_t expectedRevision,const Origin& exactOrigin){
        return update([&](Record& candidate,std::string& error){return targetReturn::consumeOrigin(*record_,expectedRevision,exactOrigin,candidate,&error);});
    }
private:
    fileDetail::Handle owner_{INVALID_HANDLE_VALUE};
    std::wstring recordPath_;
    std::optional<Record> record_;
    LoadState openedFrom_=LoadState::Invalid;
    SessionError error_;
    bool historyBindingMatched_=true;
    std::string expectedMachineBinding_;
    const RecordRole role_;

    bool setError(SessionErrorCode code,const char* reason,DWORD win32Error=0){error_={code,win32Error,reason};return false;}
    bool clearError(){error_={};return true;}
    Session(const std::wstring& absolutePath,const std::string& machineBinding,RecordRole role):expectedMachineBinding_(machineBinding),role_(role){
        std::wstring ownerPath;
        if(!fileDetail::normalize(absolutePath,recordPath_)||!fileDetail::normalize(recordPath_+L".owner",ownerPath)||!detail::text(machineBinding,4096)){
            setError(SessionErrorCode::Invalid,"invalid-explicit-path-or-machine");return;
        }
        DWORD e=0;bool invalid=false;
        if(!fileDetail::parents(recordPath_,e,invalid)){setError(invalid?SessionErrorCode::Invalid:SessionErrorCode::RetryableIo,"parent-directory-unavailable-or-unsafe",e);return;}
        const DWORD attributes=GetFileAttributesW(ownerPath.c_str());
        if(attributes!=INVALID_FILE_ATTRIBUTES&&(attributes&(FILE_ATTRIBUTE_DIRECTORY|FILE_ATTRIBUTE_REPARSE_POINT))){setError(SessionErrorCode::Invalid,"owner-file-kind-invalid");return;}
        if(attributes==INVALID_FILE_ATTRIBUTES){e=GetLastError();if(e!=ERROR_FILE_NOT_FOUND){setError(SessionErrorCode::RetryableIo,"owner-attributes-unavailable",e);return;}}
        // Do not truncate, delete or replace an existing owner sentinel. It must
        // retain one file identity across clean exits and process crashes.
        fileDetail::Handle h(CreateFileW(ownerPath.c_str(),GENERIC_READ|GENERIC_WRITE,sessionDetail::ownerShareMode,nullptr,CREATE_NEW,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT,nullptr));
        if(!h.valid()){
            e=GetLastError();if(e!=ERROR_FILE_EXISTS&&e!=ERROR_ALREADY_EXISTS){setError(SessionErrorCode::RetryableIo,"owner-create-or-lock-failed",e);return;}
            h.value=CreateFileW(ownerPath.c_str(),GENERIC_READ|GENERIC_WRITE,sessionDetail::ownerShareMode,nullptr,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
            if(!h.valid()){setError(SessionErrorCode::RetryableIo,"owner-open-or-lock-failed",GetLastError());return;}
        }
        // A zero-byte regular single-link file is the complete owner sentinel.
        // CREATE_NEW has no follow-up content initialization to strand on crash.
        // Only the live share=0 handle supplies exclusion; no file grants target
        // provenance or cleanup authority. Nonempty files are never repaired.
        BY_HANDLE_FILE_INFORMATION before{},after{};
        if(!fileDetail::info(h.value,before,e)){setError(e==ERROR_INVALID_DATA?SessionErrorCode::Invalid:SessionErrorCode::RetryableIo,"owner-file-kind-or-info-invalid",e);return;}
        if(before.nFileSizeHigh||before.nFileSizeLow!=0){setError(SessionErrorCode::Invalid,"owner-file-not-empty");return;}
        if(!fileDetail::info(h.value,after,e)||!fileDetail::sameInfo(before,after)){setError(SessionErrorCode::RetryableIo,"owner-snapshot-changed",e);return;}
        const auto loaded=targetReturn::load(recordPath_,machineBinding,role_);openedFrom_=loaded.state;
        // A settled historical cache cannot veto current work merely because
        // its binding misses. Preserve the exact old record; no reset, rebind,
        // revision change or device/owner proof is manufactured by opening it.
        const bool emptyHistoryHint=loaded.state==LoadState::Invalid&&loaded.unmatchedHistory_&&loaded.unmatchedHistory_->obligations.empty();
        if(loaded.state!=LoadState::Missing&&loaded.state!=LoadState::Valid&&!emptyHistoryHint){setError(loaded.state==LoadState::Invalid?SessionErrorCode::Invalid:SessionErrorCode::RetryableIo,loaded.reason.c_str(),loaded.win32Error);return;}
        if(loaded.state==LoadState::Missing){Record initial;initial.machineBinding=machineBinding;record_=std::move(initial);}
        else if(emptyHistoryHint){record_=loaded.unmatchedHistory_;historyBindingMatched_=false;}
        else record_=loaded.record;
        owner_.value=h.value;h.value=INVALID_HANDLE_VALUE;
    }
    template<class Transform> bool update(Transform&& transform){
        if(!ready())return false; // Preserve the original open error and no record.
        Record candidate;std::string reason;
        if(!transform(candidate,reason))return setError(SessionErrorCode::TransformRejected,reason.c_str());
        if(candidate.revision==record_->revision)return clearError();
        // Reconcile only the settled cache at the existing write-ahead commit,
        // together with the actual new obligation. Never write just to open.
        if(!historyBindingMatched_){
            if(!record_->obligations.empty())return setError(SessionErrorCode::Invalid,"unmatched-history-not-empty");
            candidate.machineBinding=expectedMachineBinding_;
        }
        const auto saved=targetReturn::store(recordPath_,candidate,role_);
        if(!saved.committed())return setError(saved.state==StoreState::Invalid?SessionErrorCode::Invalid:SessionErrorCode::RetryableIo,saved.reason.c_str(),saved.win32Error);
        record_=std::move(candidate);historyBindingMatched_=true;return clearError();
    }
};
// Only an already captured, authenticated creation witness can be retried.
// Neither retry nor a later ownership query may sample or mint one.
enum class PsWitnessSave { Saved, RetryableSharing, Rejected };
inline bool psWitnessSharingFailure(const SessionError& failed) noexcept {
    return failed.code==SessionErrorCode::RetryableIo &&
        (failed.win32Error==ERROR_SHARING_VIOLATION || failed.win32Error==ERROR_LOCK_VIOLATION);
}
inline bool psAtomicReplaceMayRetry(const SessionError& failed) noexcept {
    // MoveFileExW can report ACCESS_DENIED when the destination denies delete
    // sharing. Only this publication failure can take the one bounded retry.
    return psWitnessSharingFailure(failed) || (failed.code==SessionErrorCode::RetryableIo &&
        failed.win32Error==ERROR_ACCESS_DENIED && failed.reason=="atomic-replace-failed");
}
inline PsWitnessSave saveCapturedPsWitness(Session& sidecar,const Obligation& captured) {
    if(sidecar.ready() && sidecar.replacePsInstallWitness(captured))return PsWitnessSave::Saved;
    return psWitnessSharingFailure(sidecar.error())?PsWitnessSave::RetryableSharing:PsWitnessSave::Rejected;
}
template<class Current>
inline PsWitnessSave retryCapturedPsWitness(std::optional<Obligation>& pending,Session& sidecar,
        Session& canonical,const Origin& exact,const AcceptedPsPin& pin,Current&& current) {
    auto captured=std::exchange(pending,std::nullopt);
    const auto* ledger=canonical.record();
    if(!captured||!captured->acceptedPsPin||!captured->acceptedPsPin->installWitness||!ledger||
       !canonical.historyBindingMatched()||!sameOrigin(captured->origin,exact)||
       !detail::samePinIdentity(*captured->acceptedPsPin,pin)||!current())return PsWitnessSave::Rejected;
    const auto match=std::find_if(ledger->obligations.begin(),ledger->obligations.end(),[&](const auto& item){
        return sameOrigin(item.origin,exact)&&item.targetMayExist&&item.paths.empty()&&item.origin.physicalRoot.empty();
    });
    if(match==ledger->obligations.end())return PsWitnessSave::Rejected;
    if(match->acceptedPsPin){
        if(!detail::samePin(*match->acceptedPsPin,pin))return PsWitnessSave::Rejected;
    }else if(!canonical.attachAcceptedPsPin(ledger->revision,exact,pin))return PsWitnessSave::Rejected;
    if(!current())return PsWitnessSave::Rejected;
    return saveCapturedPsWitness(sidecar,*captured);
}
} // namespace ymcc::targetReturn
#endif
