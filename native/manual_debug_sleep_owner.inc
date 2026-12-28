#pragma once
#include "manual_debug_sleep_channel.h"
#include <functional>
namespace ymcc::manualdebug {
// Only before sgLoadConfig, never used as a live runtime write.
inline bool recoverStudyAtStartup(const nlohmann::json& original){
    using J=nlohmann::json;
    if(!original.contains(StudyJournal::key))return true;
    try{
        J next=original;
        next.update(StudyJournal::rollback(original));
        next.erase(StudyJournal::key);
        return ymSettingsWriteSection("sleep",next,[&](J&,J& all){
            return all.contains("sleep")&&all.at("sleep")==original;
        });
    }catch(...){return false;}
}
// The caller supplies main-window grant validity and coordinator admission.
// Neither comes from the request. No global IPC dispatch on the pipe worker.
class GuardStudyPort final:public SleepStudyPort {
    using Tick=std::uint64_t;
    const Tick birth,id,deadline;
    const std::function<Tick()> clock;
    const std::function<bool()> valid,awake;
    static J selectFields(const J& src){
        J fields=J::object();
        for(auto k:{"mode","sleepBluetooth","pauseGameOnSleep","retryOnEntryFailure",
                    "retryOnSleepTimeout","retryOnNonUserWake"})fields[k]=src.at(k);
        return fields;
    }
public:
    GuardStudyPort(Tick processBirth,Tick grant,Tick until,std::function<Tick()> time,
        std::function<bool()> live,std::function<bool()> ready):
        birth(processBirth),id(grant),deadline(until),clock(std::move(time)),
        valid(std::move(live)),awake(std::move(ready)){}
    Tick now()override{return clock();}
    Tick grantId()const override{return id;}
    Tick expires()const override{return deadline;}
    bool active()const override{return birth&&id&&deadline&&valid()&&!g_exitRequested.load();}
    State read()override{
        std::unique_lock<std::timed_mutex> lock(g_sgConfigWriteMx,std::try_to_lock);
        if(!lock||!active()||!awake())throw std::runtime_error("study-busy");
        const auto saved=selectFields(ymSettingsSection("sleep"));
        J runtime={{"mode",g_sgMode},{"sleepBluetooth",sleepBluetoothName()},
            {"pauseGameOnSleep",g_sgPauseResume},{"retryOnEntryFailure",g_sgRetryEntryFailure},
            {"retryOnSleepTimeout",g_sgRetrySleepTimeout},{"retryOnNonUserWake",g_sgResleepEnabled}};
        return {birth,id,g_sgConfigRevision,runtime,saved,active()&&awake()};
    }
    void retire()noexcept override{
        // A lost reply may have committed. Do not replay the request. Recover
        // only this grant's durable inverse, under the same compare-and-save.
        try{
            if(g_exitRequested.load()||!awake())return;
            const auto saved=ymSettingsSection("sleep");
            if(!saved.contains(StudyJournal::key))return;
            const auto& journal=saved.at(StudyJournal::key);
            if(journal.at("birth")!=std::to_string(birth)||journal.at("grant")!=std::to_string(id))return;
            const auto inverse=StudyJournal::rollback(saved);
            if(inverse.empty())return;
            GuardStudyPort cleanup(birth,id,deadline,clock,[]{return true;},awake);
            const auto before=cleanup.read();
            if(before.saved!=selectFields(saved))return;
            cleanup.apply(before,inverse,true);
        }catch(...){ /* Busy, asleep or stale: keep the atomic startup recovery record. */ }
    }
    State apply(const State& before,const J& patch,bool restoring)override{
        const auto current=[&]{
            const auto at=now();
            return active()&&awake()&&at&&(restoring||at<deadline);
        };
        if(!current()||before.birth!=birth||before.grant!=id||!before.awake||
           !before.revision||before.runtime!=before.saved)throw std::runtime_error("study-expired");
        // Validate again at the owner boundary, even for an internal rollback.
        SleepStudyEdit validate(before,patch,deadline);
        J staged=patch;
        if(!restoring)staged[StudyJournal::key]=StudyJournal::create(before,patch);
        const auto compare=[&](const J& runtime,const J& saved,Tick revision){
            if(restoring){
                if(!saved.contains(StudyJournal::key))return false;
                const auto& record=saved.at(StudyJournal::key);
                if(record.at("birth")!=std::to_string(birth)||record.at("grant")!=std::to_string(id)||
                   StudyJournal::rollback(saved)!=patch)return false;
            }else if(saved.contains(StudyJournal::key))return false;
            return current()&&revision==before.revision&&selectFields(runtime)==before.runtime&&
                   selectFields(saved)==before.saved;
        };
        // Temporary edits must not rewrite ordinary preferences in boot profiles.
        sgSaveConfig(false,J(),&staged,nullptr,nullptr,current,compare);
        g_guardEnabled=sgConfigWantsGuard();
        if(!g_guardEnabled){
            sgFinishResumeClassification("guard-disabled");
            sgSleepActivityEnd("guard-disabled",0,-1);
            sgSleepTimeoutStop("guard-disabled");
            sgCancelEntryFailureRetry("guard-disabled",SgRetryKind::SleepTimeout);
        }
        if(!sgNonUserWakeGuardEnabled())sgRetireDisabledNonUserWakeRetry();
        if(!g_sgRetryEntryFailure&&!g_sgRetrySleepTimeout)
            sgFinishResumeClassification("classification-settings-disabled");
        if(!sgSyncEnableMirror())throw std::runtime_error("study-mirror");
        if(patch.contains("sleepBluetooth"))sleepBluetoothPolicy::prepare();
        auto result=read();
        if(result.revision!=before.revision+1)throw std::runtime_error("study-concurrent-save");
        return result;
    }
};
}
