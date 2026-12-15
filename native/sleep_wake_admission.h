#pragma once
#include <cstdint>
#include <limits>
#include <mutex>
#include <optional>
#include "sleep_power_state.h"
namespace ymcc::sleeppower {
// Listener delivery identity only. This never admits business work or refunds
// the consumer's original episode, reservations, deadlines or cancellation.
inline bool wakeDeliveryAlreadyCurrent(bool known,const SharedPowerV1& delivered,const SharedPowerV1& current,
                                       std::uint64_t deliveredRevision,std::uint64_t currentRevision) noexcept {
    return known&&samePowerRevocation(delivered,current)&&deliveredRevision==currentRevision;
}

// Native evidence only. This shared policy never reads Windows or grants a
// consumer action, hardware capability, generation or cancellation renewal.
struct CompletedWake {
    std::uint64_t generation=0,epoch=0,boundary=0,boundaryGeneration=0;
    std::uint64_t readyGeneration=0,readyEpoch=0,readyBoundary=0;
    std::uint64_t interactiveGeneration=0,interactiveEpoch=0,interactiveBoundary=0,interactiveAt=0;
    std::uint64_t completedGeneration=0,completedEpoch=0,completedBoundary=0,completedAt=0;
    std::uint64_t latestEntry=0,now=0,limitMs=0;int eventId=0;
    bool ownerAllowed=false,retrying=true,ready=false;
    std::uint64_t interactiveReceiptTick=0,nowTick=0;
};
enum class CompletedWakeResult {Context,Window,Kind,Gap,Expired,Allowed};
inline bool followsWakeBoundary(std::uint64_t observed,std::uint64_t generation,std::uint64_t boundaryGeneration) noexcept {
    return observed==generation||(observed&&observed!=(std::numeric_limits<std::uint64_t>::max)()&&
        observed+1==generation&&boundaryGeneration==observed);
}
inline CompletedWakeResult completedWake(const CompletedWake& v) noexcept {
    if(!v.generation||!v.epoch||!v.boundary||!v.limitMs||!v.ownerAllowed||v.retrying||!v.ready||
       v.readyGeneration!=v.generation||v.readyEpoch!=v.epoch||v.readyBoundary!=v.boundary||
       v.interactiveEpoch!=v.epoch||v.completedEpoch!=v.epoch||
       !followsWakeBoundary(v.interactiveGeneration,v.generation,v.boundaryGeneration)||
       !followsWakeBoundary(v.completedGeneration,v.generation,v.boundaryGeneration)||
       v.interactiveBoundary!=v.boundary||v.completedBoundary!=v.boundary)return CompletedWakeResult::Context;
    const auto limit=v.limitMs*10000ULL;
    if(v.nowTick<v.interactiveReceiptTick||
       v.interactiveAt<=v.boundary||v.interactiveAt<=v.latestEntry||v.completedAt<=v.boundary||v.completedAt<=v.latestEntry||
       v.interactiveAt>v.now||v.completedAt>v.now)return CompletedWakeResult::Window;
    if(v.eventId!=107&&v.eventId!=507)return CompletedWakeResult::Kind;
    if(v.eventId==507&&v.interactiveAt<v.completedAt&&v.completedAt-v.interactiveAt>5000ULL*10000ULL)return CompletedWakeResult::Gap;
    // Ready and queue delivery must not extend the original PBT deadline
    // if the system wall clock changes while the wake is being classified.
    if(v.nowTick-v.interactiveReceiptTick>=v.limitMs||v.now-v.interactiveAt>=limit||
       (v.eventId==507&&v.now-v.completedAt>=limit))return CompletedWakeResult::Expired;
    return CompletedWakeResult::Allowed;
}
// Original Kernel events and broadcast receipt times use different ordering.
// Only a short, closed retry cycle can borrow the later interactive receipt.
inline constexpr std::uint64_t kLateRetryReceiptWindow100ns=5000ULL*10000ULL;
inline bool lateRetryWakeTimes(std::uint64_t dispatch, std::uint64_t entry, std::uint64_t exit,
                               std::uint64_t suspendReceipt, std::uint64_t interactiveReceipt) noexcept {
    return dispatch&&dispatch<=entry&&entry<exit&&exit<suspendReceipt&&
        suspendReceipt<interactiveReceipt&&interactiveReceipt-entry<=kLateRetryReceiptWindow100ns;
}
struct WakeIdentity {
    std::uint64_t generation=0,epoch=0,request=0,boundary=0,pid=0,birth=0;
    bool operator==(const WakeIdentity&) const = default;
};
// A consumer may retain one zero-action episode while the shared sleep retry
// settles. The original owner supplies currentness and action reservations.
// Admission never refunds clocks or the old proof's UTC observation deadline.
class WakeContinuation {
    WakeIdentity original_{};std::uint64_t armed_=0,stage_=0,retired_=0;bool awaiting_=false;
public:
    void begin(WakeIdentity original,std::uint64_t armed,std::uint64_t stage) noexcept {
        original_=original;armed_=armed;stage_=stage;retired_=0;awaiting_=false;
    }
    bool awaiting() const noexcept{return awaiting_;}
    std::uint64_t armed() const noexcept{return armed_;}
    std::uint64_t stage() const noexcept{return stage_;}
    std::uint64_t retiredEvent() const noexcept{return retired_;}
    bool current(const WakeIdentity& original,std::uint64_t tick,std::uint64_t utc,bool ownerCurrent,bool zeroActions) const noexcept {
        return ownerCurrent&&zeroActions&&original==original_&&original.generation&&original.epoch&&
            original.request&&original.boundary&&original.pid&&original.birth&&tick>=armed_&&tick>=stage_&&
            tick-armed_<30000&&tick-stage_<=45000&&
            (!retired_||(utc>=retired_&&utc-retired_<60000ULL*10000ULL));
    }
    bool park(const WakeIdentity& original,std::uint64_t tick,std::uint64_t utc,int eventId,
              std::uint64_t eventAt,bool ownerCurrent,bool zeroActions) noexcept {
        if(awaiting_||eventId!=107||eventAt<=original.boundary||eventAt>utc||
           utc-eventAt>=60000ULL*10000ULL||!current(original,tick,utc,ownerCurrent,zeroActions))return false;
        if(!retired_)retired_=eventAt;
        awaiting_=true;return true;
    }
    // A late original entry can invalidate a previously admitted interactive
    // ingress while the same final exit remains current. Retain only this
    // exact zero-action episode and its first deadlines until a valid PBT joins.
    bool parkInteractiveEntry(const WakeIdentity& original,std::uint64_t tick,std::uint64_t utc,
                              std::uint64_t interactiveAt,std::uint64_t completedAt,std::uint64_t latestEntry,
                              bool ownerCurrent,bool zeroActions) noexcept {
        if(awaiting_||!latestEntry||latestEntry<=original.boundary||interactiveAt<=original.boundary||
           interactiveAt>latestEntry||completedAt<=latestEntry||completedAt>utc||
           utc-interactiveAt>=60000ULL*10000ULL||!current(original,tick,utc,ownerCurrent,zeroActions))return false;
        if(!retired_)retired_=interactiveAt;
        awaiting_=true;return true;
    }
    // A later original entry retires an already admitted strict exit. Keep
    // the exact unused episode and its first observation anchors until a new
    // completed public join arrives; repeated entries cannot renew those clocks.
    bool parkSupersededEntry(const WakeIdentity& original,std::uint64_t tick,std::uint64_t utc,
                             std::uint64_t eventAt,std::uint64_t latestEntry,
                             bool ownerCurrent,bool zeroActions) noexcept {
        if(awaiting_||!latestEntry||eventAt<=original.boundary||eventAt>latestEntry||latestEntry>utc||
           utc-eventAt>=60000ULL*10000ULL||!current(original,tick,utc,ownerCurrent,zeroActions))return false;
        if(!retired_)retired_=eventAt;
        awaiting_=true;return true;
    }
    bool canContinue(const WakeIdentity& original,std::uint64_t tick,std::uint64_t utc,bool ownerCurrent,bool zeroActions,
                     bool classified,bool retrying,bool nativeJoined,int completedId,std::uint64_t completedAt,
                     int strictId,std::uint64_t strictAt) const noexcept {
        return awaiting_&&current(original,tick,utc,ownerCurrent,zeroActions)&&classified&&!retrying&&nativeJoined&&
            completedId==507&&completedAt>retired_&&(!strictAt||(strictId==507&&strictAt==completedAt));
    }
    void resumed() noexcept{awaiting_=false;}
    bool operationCurrent(std::uint64_t utc) const noexcept {
        return !retired_||(utc>=retired_&&utc-retired_<60000ULL*10000ULL);
    }
};
}

// One Native owner, fed by original event/PBT/Ready producers. Config epoch is
// the Native power generation at publication; consumer configuration is not a source.
namespace ymcc::sleeppower {
struct KernelWake {
    unsigned long long generation=0,sourceGeneration=0;
    std::uint64_t boundaryFileTime=0,eventFileTime=0;
    int eventId=0;
    bool awaitedCapture=false,uiWakeRequested=false;
    unsigned long long requestGeneration=0;
    unsigned long long promotedButtonRequest=0;

    // Keep the immutable proof of a previously requested 507 across its
    // exact S4 correction. New admissions still use the canonical eventId.
    int eventForAdmission(std::uint64_t gen,bool admittedAsButton) const noexcept {
        return admittedAsButton&&eventId==107&&gen&&uiWakeRequested&&
            requestGeneration==gen&&promotedButtonRequest==gen ? 507 : eventId;
    }
};

struct KernelSleepEntry {unsigned long long sourceGeneration=0,generation=0;std::uint64_t eventFileTime=0;};

// Independent dynamic wake evidence. A reason code is not a compatibility
// gate: any completed 507 can join a fresh interactive OS resume and this
// generation's committed Ready. Neither raw notification alone grants work.
struct InteractiveResume {unsigned long long generation=0,sourceGeneration=0;std::uint64_t boundaryFileTime=0,eventFileTime=0,receiptTick=0;};
struct CompletedResume {unsigned long long generation=0,sourceGeneration=0;std::uint64_t boundaryFileTime=0,eventFileTime=0;int eventId=0,reason=0;};
struct ReadyCommit {unsigned long long generation=0,sourceGeneration=0;std::uint64_t boundaryFileTime=0;};




struct WakeFacts {std::uint64_t revision=0;KernelWake kernelWake;KernelSleepEntry kernelSleepEntry;InteractiveResume interactiveResume;CompletedResume completedResume;ReadyCommit readyCommit;};
// Consumer revocation tags are projections; the stored source remains Native.
template<class NativeFact> struct ConsumerWakeFact : NativeFact {std::uint64_t configEpoch=0;};
struct WakeProjection {std::uint64_t sourceRevision=0;ConsumerWakeFact<KernelWake> kernelWake;ConsumerWakeFact<KernelSleepEntry> kernelSleepEntry;ConsumerWakeFact<InteractiveResume> interactiveResume;ConsumerWakeFact<CompletedResume> completedResume;ConsumerWakeFact<ReadyCommit> readyCommit;};
class WakeFactsOwner {
    WakeFacts facts_,completedFacts_;
    bool completedFactsKnown_=false;
    // Negative evidence only. A refused explicit receipt is not a missing
    // timestamp and must not authorize a delivery-time fallback.
    std::uint64_t explicitInteractiveGeneration_=0;
    template<class Exit>
    static bool sameExit(const Exit& prior,std::uint64_t gen,std::uint64_t epoch,
                         std::uint64_t boundary,std::uint64_t at) noexcept {
        return prior.generation==gen&&prior.sourceGeneration==epoch&&
            prior.boundaryFileTime==boundary&&prior.eventFileTime==at;
    }
    void changedLocked() noexcept {if(facts_.revision!=(std::numeric_limits<std::uint64_t>::max)())++facts_.revision;}
    bool retainedFor(std::uint64_t gen,std::uint64_t boundaryGeneration,std::uint64_t boundary) const noexcept {
        return completedFactsKnown_&&
            followsWakeBoundary(completedFacts_.interactiveResume.generation,gen,boundaryGeneration)&&
            followsWakeBoundary(completedFacts_.completedResume.generation,gen,boundaryGeneration)&&
            completedFacts_.completedResume.eventFileTime>boundary&&
            completedFacts_.interactiveResume.eventFileTime>boundary;
    }
    void retainCompletedLocked(std::uint64_t boundaryGeneration=0,std::uint64_t boundary=0) noexcept {
        const auto& i=facts_.interactiveResume;const auto& c=facts_.completedResume;const auto& r=facts_.readyCommit;
        // Freeze the first complete tuple per generation, not for the
        // lifetime of the process when a later suspend has no early 506.
        if(completedFactsKnown_&&r.generation<=completedFacts_.readyCommit.generation)return;
        if(!r.generation||!followsWakeBoundary(i.generation,r.generation,boundaryGeneration)||
            !followsWakeBoundary(c.generation,r.generation,boundaryGeneration)||
            i.sourceGeneration!=i.generation||c.sourceGeneration!=c.generation||r.sourceGeneration!=r.generation||
            i.eventFileTime<=boundary||c.eventFileTime<=boundary||i.eventFileTime<=facts_.kernelSleepEntry.eventFileTime||
            c.eventFileTime<=facts_.kernelSleepEntry.eventFileTime)return;
        if(c.eventId!=107&&(c.eventId!=507||(i.eventFileTime<c.eventFileTime&&c.eventFileTime-i.eventFileTime>5000ULL*10000ULL)))return;
        completedFacts_=facts_;completedFactsKnown_=true;
    }
public:
    mutable std::mutex mutex;
    // Native callers already hold mutex; consumers receive a value snapshot.
    WakeFacts snapshotLocked() const {return facts_;}
    void resetLocked() noexcept{facts_={};completedFacts_={};completedFactsKnown_=false;explicitInteractiveGeneration_=0;}
    bool hasExplicitInteractiveLocked(std::uint64_t gen) const noexcept {
        return gen&&explicitInteractiveGeneration_==gen;
    }
    // Called under the owner lock only after admission of this prepared target.
    // Keep the original sources and clocks. The live Ready remains mandatory.
    void retainPreparedWakeLocked(std::uint64_t gen,std::uint64_t boundaryGeneration,std::uint64_t boundary) noexcept {
        if(gen<=1||boundaryGeneration!=gen-1||!boundary||facts_.readyCommit.generation!=gen)return;
        if(retainedFor(gen,boundaryGeneration,boundary))completedFacts_.readyCommit=facts_.readyCommit;
        else retainCompletedLocked(boundaryGeneration,boundary);
    }
    // Boundary attachment is a projection of an existing caller's captured
    // native tuple. It never changes the one original event timestamp.
    WakeProjection snapshotForLocked(std::uint64_t gen,std::uint64_t consumerEpoch,std::uint64_t boundary,std::uint64_t boundaryGeneration) const {
        // Adjacent generations may share a prepared target only when both
        // retained wake timestamps follow that target's suspend boundary.
        const bool retained=retainedFor(gen,boundaryGeneration,boundary);
        const auto& source=retained?completedFacts_:facts_;
        // The original exit and PBT may follow a prepared target, but its
        // successor must supply its own live Ready, never the frozen one.
        WakeProjection out{facts_.revision,{source.kernelWake,0},{source.kernelSleepEntry,0},{source.interactiveResume,0},{source.completedResume,0},{facts_.readyCommit,0}};
        const auto project=[&](auto& value){
            const bool belongs=value.generation&&value.sourceGeneration==value.generation&&followsWakeBoundary(value.generation,gen,boundaryGeneration);
            if(!belongs){value={};return;}
            value.configEpoch=consumerEpoch;
        };
        project(out.kernelWake);project(out.kernelSleepEntry);project(out.interactiveResume);project(out.completedResume);project(out.readyCommit);
        const auto bind=[&](auto& value){if(!value.boundaryFileTime&&value.configEpoch==consumerEpoch)value.boundaryFileTime=boundary;};
        bind(out.kernelWake);bind(out.interactiveResume);bind(out.completedResume);bind(out.readyCommit);
        return out;
    }
    // Safe public read: one coherent value, no caller lock or borrowed fields.
    WakeFacts snapshot() const {std::lock_guard lock(mutex);return facts_;}
    bool kernel(std::uint64_t gen,int id,int reason,int target,std::uint64_t at,std::uint64_t now) {
        std::lock_guard lock(mutex);const auto before=facts_.revision;
        if(id==506)(void)entryLocked(gen,gen,at,now);
        else (void)kernelLocked(gen,gen,0,id,reason,target,at,now,false);
        return facts_.revision!=before;
    }
    // The caller matched the committed Ready and journal entry/exit. A new
    // Native fact between that snapshot and promotion revokes the match.
    bool joinLateRetryExitLocked(std::uint64_t gen,std::uint64_t revision,
                                 std::uint64_t exit,std::uint64_t now) noexcept {
        if(facts_.revision!=revision||facts_.readyCommit.generation!=gen||
           facts_.completedResume.eventFileTime>exit||facts_.kernelWake.eventFileTime>=exit)return false;
        return kernelLocked(gen,gen,0,507,1,-1,exit,now,false);
    }
    void interactive(std::uint64_t gen,int code,std::uint64_t receipt,std::uint64_t tick,std::uint64_t utc,
                     std::optional<std::uint64_t> receiptUtc=std::nullopt) {
        std::lock_guard lock(mutex);interactiveLocked(gen,gen,0,code,receipt,tick,utc,false,receiptUtc);
    }
    void ready(std::uint64_t gen) {
        std::lock_guard lock(mutex);readyLocked(gen,gen,0);
    }

    bool entryLocked(std::uint64_t gen,std::uint64_t epoch,std::uint64_t at,std::uint64_t now) noexcept {
        if(!gen||!epoch||!at||at>now)return false;
        if(facts_.kernelSleepEntry.eventFileTime>=at)return false;
        if(completedFactsKnown_&&(at>=completedFacts_.interactiveResume.eventFileTime||
           at>=completedFacts_.completedResume.eventFileTime)){completedFactsKnown_=false;completedFacts_={};}
        facts_.kernelSleepEntry={epoch,gen,at};changedLocked();
        if(facts_.readyCommit.generation==gen&&at>=facts_.completedResume.eventFileTime)facts_.readyCommit={};
        // A late entry may invalidate the first copy after a newer, valid PBT
        // is already present. Freeze that qualified tuple without new clocks.
        retainCompletedLocked();
        return true;
    }
    void interactiveLocked(std::uint64_t gen,std::uint64_t epoch,std::uint64_t boundary,int code,
                           std::uint64_t receipt,std::uint64_t tick,std::uint64_t utc,bool admittedEpisode,
                           std::optional<std::uint64_t> receiptUtc=std::nullopt) noexcept {
        if(admittedEpisode||(code!=7&&code!=6)||!gen||!epoch||gen<facts_.interactiveResume.generation)return;
        if(receiptUtc&&gen>explicitInteractiveGeneration_)explicitInteractiveGeneration_=gen;
        if(receipt>tick||tick-receipt>=60000)return;
        // Never replace an invalid explicit FILETIME with a delivery-time estimate.
        const auto age=(tick-receipt)*10000ULL;
        const auto at=receiptUtc.value_or(utc>age?utc-age:0);
        if(at<=boundary||at>utc||utc-at>=60000ULL*10000ULL)return;
        if(facts_.interactiveResume.sourceGeneration==epoch&&facts_.interactiveResume.boundaryFileTime==boundary&&receipt<=facts_.interactiveResume.receiptTick)return;
        facts_.interactiveResume={gen,epoch,boundary,at,receipt};changedLocked();retainCompletedLocked();
    }
    void completedLocked(std::uint64_t gen,std::uint64_t epoch,std::uint64_t boundary,int id,int reason,int target,
                         std::uint64_t at,std::uint64_t now) noexcept {
        if((id!=507&&!(id==107&&target==5))||!gen||!epoch||at<=boundary||at>now||
            (facts_.kernelSleepEntry.sourceGeneration==epoch&&at<=facts_.kernelSleepEntry.eventFileTime))return;
        auto& completed=facts_.completedResume;
        if(completed.eventFileTime>=at){
            // Match Native ingress priority without replacing the frozen PBT/Ready pair.
            if(id!=107||completed.eventId!=507||!sameExit(completed,gen,epoch,boundary,at))return;
            completed.eventId=id;
            completed.reason=reason;
            if(completedFactsKnown_&&sameExit(completedFacts_.completedResume,gen,epoch,boundary,at))
                completedFacts_.completedResume=completed;
            changedLocked();
            retainCompletedLocked();
            return;
        }
        facts_.completedResume={gen,epoch,boundary,at,id,reason};changedLocked();retainCompletedLocked();
    }
    bool kernelLocked(std::uint64_t gen,std::uint64_t epoch,std::uint64_t boundary,int id,int reason,int target,
                      std::uint64_t at,std::uint64_t now,bool captureMatched) noexcept {
        // A non-button 507 can own completion without a strict wake. Check
        // ownership before updating either half of a tied exit.
        const auto& completed=facts_.completedResume;
        if(completed.eventFileTime==at&&
           (!sameExit(completed,gen,epoch,boundary,at)||(completed.eventId==107&&id==507)))return false;
        completedLocked(gen,epoch,boundary,id,reason,target,at,now);
        if(!((id==507&&reason==1)||(id==107&&target==5))||!gen||!epoch||!at||at>now||
            (boundary&&at<=boundary)||now-at>60000ULL*10000ULL||
            (facts_.kernelSleepEntry.sourceGeneration==epoch&&at<=facts_.kernelSleepEntry.eventFileTime))return false;
        auto& wake=facts_.kernelWake;
        if(wake.eventFileTime>=at){
            if(id!=107||wake.eventId!=507||!sameExit(wake,gen,epoch,boundary,at))return false;
            wake.promotedButtonRequest=wake.uiWakeRequested?wake.requestGeneration:0;
            wake.eventId=id; // Keep the original capture and UI request identity.
        }else wake={gen,epoch,boundary,at,id,!captureMatched,false,0};
        changedLocked();
        if(completedFactsKnown_&&sameExit(completedFacts_.completedResume,gen,epoch,boundary,at))
            completedFacts_.kernelWake=wake;
        retainCompletedLocked();return true;
    }
    void requestedLocked(std::uint64_t gen,std::uint64_t boundaryGeneration) noexcept {
        auto& wake=facts_.kernelWake;
        if(wake.eventFileTime&&wake.sourceGeneration==wake.generation&&
           (wake.generation==gen||(wake.generation!=(std::numeric_limits<std::uint64_t>::max)()&&wake.generation+1==gen&&boundaryGeneration==wake.generation))){
            wake.uiWakeRequested=true;wake.requestGeneration=gen;
            if(completedFactsKnown_&&completedFacts_.kernelWake.eventFileTime==wake.eventFileTime){completedFacts_.kernelWake.uiWakeRequested=true;completedFacts_.kernelWake.requestGeneration=gen;}
        }
    }
    void readyLocked(std::uint64_t gen,std::uint64_t epoch,std::uint64_t boundary) noexcept {
        if(gen<facts_.readyCommit.generation)return;
        if(gen&&epoch&&(facts_.readyCommit.generation!=gen||facts_.readyCommit.sourceGeneration!=epoch||facts_.readyCommit.boundaryFileTime!=boundary)){
            facts_.readyCommit={gen,epoch,boundary};changedLocked();retainCompletedLocked();
        }
    }
};
inline WakeFactsOwner nativeWakeFacts;
}
