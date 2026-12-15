#pragma once
#include "monitor_hwinfo_config.h"
#include <array>
#include <optional>

namespace ymcc::hwinfo {
struct Request {
    bool restart=false,elevated=false,recoverOnly=false;
    unsigned period=0;
    std::wstring executable,powerControl;
    std::optional<PollPreset> preset;
    std::optional<bool> sensorSaving;
    bool reconcilePreset=false;
    bool reconcileSensorSaving=false;
};
struct ProducerTimeout {
    unsigned attempts=0,qualified=0,gaps=0,layoutChanges=0,advances=0,regressions=0;
    unsigned missingMappings=0,retiredMappings=0;
};
struct Result {
    int code=0;bool needsElevation=false;DWORD win32=0;
    std::string detail="ready",sensorPolicy;
    bool elevationAttempted=false;
    bool dataReady=false;
    const char* interruptedAt=nullptr;
    std::optional<ProducerTimeout> producerTimeout;
    unsigned producerLateWaits=0;
    bool previousProducerRelaunched=false;
    std::optional<bool> confirmedSensorSaving;
};
inline constexpr DWORD producerProofIntervalMs=1000;
inline constexpr DWORD elevatedMutexWaitMs=10000;
inline constexpr unsigned producerStartupWaits=30;
inline constexpr unsigned producerMappingWaits=producerStartupWaits+3;
constexpr unsigned producerPollPhaseWaits(unsigned periodMs){
    return (periodMs+producerProofIntervalMs-1)/producerProofIntervalMs+1;
}
struct Proof {
    std::uint64_t poll=0;
    std::array<std::uint64_t,11> layout{};
    bool operator==(const Proof&)const=default;
    bool continues(const Proof& before)const{return layout==before.layout&&poll>before.poll;}
};
inline bool matchingManagedGlobalPeriod(unsigned configured,unsigned running){
    return retainedGlobalPeriod(configured)&&running==configured;
}
template<class Observe,class Live,class Wait,class Unchanged>
bool matchingPresetContinues(unsigned period,Observe observe,Live live,Wait wait,Unchanged unchanged){
    auto before=observe(period);
    if(!before)return false;
    constexpr unsigned initialWaits=4;
    unsigned waitThrough=initialWaits;
    bool readingCountChanged=false;
    for(unsigned elapsed=1;elapsed<=waitThrough;++elapsed){
        if(!wait(producerProofIntervalMs))throw Error(15,"HWiNFO preset confirmation interrupted");
        if(!live())return false;
        const auto after=observe(period);
        if(!after||after->poll<before->poll)return false;
        if(after->continues(*before))return unchanged()&&live();
        if(after->layout!=before->layout){
            // Optional readings may change the count on a continuing producer.
            constexpr std::size_t readingCountIndex=8;
            auto sameLayout=before->layout;
            sameLayout[readingCountIndex]=after->layout[readingCountIndex];
            if(sameLayout!=after->layout||elapsed>initialWaits)return false;
            if(readingCountChanged){
                waitThrough=initialWaits;
            }else if(after->poll>before->poll){
                const auto running=after->layout.back();
                if(running<=maxRetainedGlobalPeriodMs&&retainedGlobalPeriod(static_cast<unsigned>(running))){
                    const auto phaseWaits=producerPollPhaseWaits(static_cast<unsigned>(running));
                    // A late advancing publication gets one bounded interval plus phase margin.
                    if(elapsed+phaseWaits-1>initialWaits)waitThrough=elapsed+phaseWaits;
                }
            }
            readingCountChanged=true;
            before=after;
        }
    }
    return false;
}
template<class Observe,class Live,class Wait,class Unchanged>
bool matchingConfiguredPeriodContinues(unsigned requested,unsigned configured,Observe observe,Live live,Wait wait,Unchanged unchanged){
    // A saving request has no explicit period. Keep custom rates out of the
    // command-line whitelist, but require both frames to report the INI rate.
    return matchingPresetContinues(requested,[&](unsigned expected)->std::optional<Proof>{
        auto value=observe(expected);
        if(value&&!matchingManagedGlobalPeriod(configured,static_cast<unsigned>(value->layout.back())))return {};
        return value;
    },live,wait,unchanged);
}
inline constexpr DWORD producerStopWaitMs=10000;
inline constexpr DWORD autoProducerStopWaitMs=25000;
constexpr DWORD elevatedChildCompletionWaitMs(const Request& request){
    // The child can spend the full stop interval before it begins proving new
    // publication. Reserve time for configuration and the final readback.
    constexpr DWORD configurationReserveMs=5000;
    const auto stopMs=request.recoverOnly?autoProducerStopWaitMs:producerStopWaitMs;
    constexpr auto proofWaits=producerMappingWaits+producerPollPhaseWaits(maxRetainedGlobalPeriodMs);
    return elevatedMutexWaitMs+stopMs+proofWaits*producerProofIntervalMs+configurationReserveMs;
}
enum class ProducerStopResult { Exited, Pending, Unconfirmed, Cancelled };

template<class Clock,class Wait,class Pending,class Cancelled>
ProducerStopResult waitForProducerStop(std::uint64_t started,bool autoRecovery,Clock clock,
    Wait wait,Pending pending,Cancelled cancelled){
    // Automatic recovery may continue waiting on the held handle after the
    // ordinary deadline, but only once an exit is known to be pending.
    DWORD deadline=producerStopWaitMs;
    for(;;){
        if(autoRecovery&&cancelled())return ProducerStopResult::Cancelled;
        const auto elapsed=clock()-started;
        const auto remaining=elapsed>=deadline?0u:static_cast<DWORD>(deadline-elapsed);
        const auto status=wait(autoRecovery?(std::min)(remaining,DWORD{250}):remaining);
        if(autoRecovery&&cancelled())return ProducerStopResult::Cancelled;
        if(status==WAIT_OBJECT_0)return ProducerStopResult::Exited;
        if(status!=WAIT_TIMEOUT)return ProducerStopResult::Unconfirmed;
        if(autoRecovery&&clock()-started<deadline)continue;
        if(!pending())return ProducerStopResult::Unconfirmed;
        if(!autoRecovery||deadline==autoProducerStopWaitMs)return ProducerStopResult::Pending;
        deadline=autoProducerStopWaitMs;
    }
}

// The same transaction is executed by the application IPC pool and, only when
// needed, its own short-lived elevated command mode. Ops owns every OS handle.
// This is demand-driven recovery, never another steady sensor collector.
template<class Ops> Result transaction(Ops& ops,const Request& request){
    const auto finish=[&](Result value){
        if constexpr(requires{ops.confirmSettings(request,std::move(value));})
            return ops.confirmSettings(request,std::move(value));
        else return value;
    };
    Result result;
    const auto checkpoint=[&](const char* stage){if constexpr(requires{ops.interrupted();}){if(ops.interrupted()){
        result.interruptedAt=stage;
        throw Error(15,"Recovery scope invalidated");
    }}};
    try{
        checkpoint("before-admission");
        if(!ops.acquire(request.elevated?elevatedMutexWaitMs:0)){result.code=11;result.detail="recovery-busy";return result;}
        struct Release{Ops&ops;~Release(){ops.release();}} release{ops};
        checkpoint("after-admission");
        const auto reuseHealthy=[&](){
            if(request.restart&&!request.recoverOnly)return false;
            const bool readable=[&]{
                if constexpr(requires{ops.healthy(request);})return ops.healthy(request);
                else return ops.healthy();
            }();
            if(!readable)return false;
            checkpoint("healthy-checkpoint");
            result.dataReady=true; // Health was proven even if an explicit period change is deferred.
            if(request.period){result.code=12;result.detail="period-deferred-until-restart";return true;}
            if constexpr(requires{ops.healthySensorPolicy(request);})result.sensorPolicy=ops.healthySensorPolicy(request);
            checkpoint("before-affinity");ops.applyAffinity();result.dataReady=true;result.code=result.sensorPolicy.rfind("unconfirmed",0)==0?16:0;result.detail=result.code==16?"producer-ready-configuration-unconfirmed":"already-healthy";return true;
        };
        if(reuseHealthy())return finish(std::move(result));
        const auto path=ops.resolve(request.executable);
        if(path.empty())throw Error(2,"HWiNFO64.exe was not found");
        if constexpr(requires{ops.reuseMatchingSensorSaving(path,request);}){
            if(request.reconcileSensorSaving&&request.sensorSaving==true&&ops.reuseMatchingSensorSaving(path,request)){
                checkpoint("after-saving-reuse-check");
                result.sensorPolicy="budget-on";
                result.dataReady=true;
                result.detail="sensor-saving-already-active";
                return finish(std::move(result));
            }
        }
        ops.prepare(path,request); // Validate policy/config before stopping.
        // Configuration validation may be delayed while a starved producer
        // resumes on its own. Reuse the original healthy contract before stop.
        checkpoint("after-prepare");if(reuseHealthy())return finish(std::move(result));
        if constexpr(requires{ops.reuseMatchingPreset(path,request);ops.healthySensorPolicy(request);}){
            if(request.reconcilePreset&&ops.reuseMatchingPreset(path,request)){
                checkpoint("after-preset-reuse-check");
                auto policy=ops.healthySensorPolicy(request);
                checkpoint("after-preset-policy-read");
                // Prepared writes need a stopped producer. Other unresolved states
                // cannot be repaired by restarting an already matching preset.
                if(policy!="unconfirmed-prior-debt"){
                    result.sensorPolicy=std::move(policy);
                    result.dataReady=true;
                    result.code=result.sensorPolicy.starts_with("unconfirmed")?16:0;
                    result.detail=result.code==16?"producer-ready-configuration-unconfirmed":"preset-already-active";
                    return finish(std::move(result));
                }
            }
        }
        // Reuse paths above can finish with read-only configuration access.
        if constexpr(requires{ops.verifyConfigWriteAccess();})ops.verifyConfigWriteAccess();
        checkpoint("before-stop");ops.stop();
        checkpoint("after-stop");
        try {
            ops.configure(path,request); // Re-read/merge after producer exit.
        } catch (const Error& failure) {
            if constexpr(requires{ops.resumeAfterConfigFailure(path,failure);}) {
                // Recover the existing configuration while still holding the writer mutex.
                // The original error remains the result of the settings operation.
                try {
                    result.previousProducerRelaunched=ops.resumeAfterConfigFailure(path,failure);
                } catch (const std::exception&) {
                    // Ordinary recovery can retry if the previous producer cannot be resumed.
                }
            }
            throw;
        }
        checkpoint("after-configure");
        if constexpr(requires{ops.sensorBudget(path,request.sensorSaving);})result.sensorPolicy=ops.sensorBudget(path,request.sensorSaving);
        else result.sensorPolicy=ops.sensorBudget(path);
        if(result.sensorPolicy==sensorRollbackPending){
            checkpoint("sensor-rollback-pending");
            throw Error(sensorRollbackPendingCode,sensorRollbackPendingDetail);
        }
        ops.assertStopped();
        checkpoint("after-policy-before-launch");ops.launch(path);
        std::optional<Proof> lastReadable;
        bool previousReadable=false;
        ProducerTimeout observations;
        unsigned firstQualified=0,waitThrough=producerStartupWaits;
        bool waitingForFirstMapping=false;
        for(unsigned i=0;;++i){
            checkpoint("before-producer-proof");
            if(ops.exited())throw Error(6,"HWiNFO64.exe exited before continuing production was confirmed");
            const auto proof=ops.proof(request.period);
            checkpoint("after-producer-proof");
            ++observations.attempts;
            if constexpr(requires{ops.lastProbeHadNoMappings();}){
                if(!proof&&ops.lastProbeHadNoMappings())++observations.missingMappings;
                else if constexpr(requires{ops.lastProbeHadOnlyRetiredMappings();}){
                    if(!proof&&ops.lastProbeHadOnlyRetiredMappings())++observations.retiredMappings;
                }
            }
            if(proof){
                if(previousReadable&&proof->continues(*lastReadable)){
                    if(ops.exited())throw Error(6,"HWiNFO64.exe exited before continuing production was confirmed");
                    result.dataReady=true;
                    result.code=result.sensorPolicy.rfind("unconfirmed",0)==0?16:0;
                    result.detail=result.code==16?"producer-ready-configuration-unconfirmed":"continuing-producer-confirmed";
                    return finish(std::move(result));
                }
                if(observations.qualified++==0)firstQualified=i;
                if(lastReadable){
                    observations.gaps+=!previousReadable;
                    observations.layoutChanges+=proof->layout!=lastReadable->layout;
                    observations.advances+=proof->poll>lastReadable->poll;
                    observations.regressions+=proof->poll<lastReadable->poll;
                }
                lastReadable=proof;
            }
            previousReadable=proof.has_value();
            const bool noCurrentMappings=observations.missingMappings+observations.retiredMappings==observations.attempts;
            if(i==producerStartupWaits&&noCurrentMappings){
                // A newly launched producer may publish late while a reader still
                // holds an older mapping. Unreadable maps do not qualify.
                waitingForFirstMapping=true;
                waitThrough=producerMappingWaits;
            }
            if((i==producerStartupWaits||waitingForFirstMapping)&&proof&&
                !observations.gaps&&!observations.layoutChanges&&!observations.regressions){
                // A genuinely late first publication gets one poll interval
                // plus phase margin, without a second launch or an unbounded wait.
                const auto period=static_cast<unsigned>(proof->layout.back());
                if(retainedGlobalPeriod(period)){
                    const auto lastChance=firstQualified+producerPollPhaseWaits(period);
                    if(waitingForFirstMapping||lastChance>waitThrough)waitThrough=lastChance;
                }else if(waitingForFirstMapping)waitThrough=i;
                waitingForFirstMapping=false;
            }
            if(i>=waitThrough||(i>=producerStartupWaits&&((!proof&&!(waitingForFirstMapping&&noCurrentMappings))||observations.gaps||
                observations.layoutChanges||observations.regressions)))break;
            if(!ops.wait(producerProofIntervalMs)){
                result.interruptedAt="waiting-for-producer-proof";
                throw Error(15,"Recovery observation interrupted after producer launch; observation did not stop the producer");
            }
            if(i>=producerStartupWaits)++result.producerLateWaits;
        }
        result.producerTimeout=observations;
        if(observations.qualified)throw Error(14,result.producerLateWaits?
            "Continuing HWiNFO producer updates were not confirmed after the late publication allowance":
            "Continuing HWiNFO producer updates were not confirmed within 30 seconds");
        if(request.period)throw Error(13,result.producerLateWaits?"Requested HWiNFO polling period was not confirmed after the late mapping allowance":
            "Shared memory and requested HWiNFO polling period were not confirmed within 30 seconds");
        throw Error(7,result.producerLateWaits?"Fresh HWiNFO shared memory was not confirmed after the late mapping allowance":
            "Fresh HWiNFO shared memory was not confirmed within 30 seconds");
    }catch(const Error&e){result.code=e.code;result.detail=e.what();result.needsElevation=e.elevation;result.win32=e.win32;}
    catch(const std::exception&e){result.code=1;result.detail=e.what();}
    return result;
}
}
