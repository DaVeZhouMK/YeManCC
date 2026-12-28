#pragma once
#include <array>
#include <atomic>
#include <cstdint>
#include <mutex>
#include <optional>

namespace ymcc::sleeppower {
inline constexpr unsigned kernelCycleReadLimit=8;
// On Win5, an idle reason-12 506 can open a screen-off segment without
// entering sleep. Actual Native Suspend/S4 receipts have their own path.
inline constexpr bool isKernelDisplayIdleEntry(int reason) noexcept { return reason==12; }
enum class KernelEntryAdmission { NotOriginalEntry, DisplayOnly, CancellationVetoOnly, ControlSuspend };
inline constexpr KernelEntryAdmission kernelEntryAdmission(int reason,bool nativeSuspendBoundary=false) noexcept {
    // Reason 28 is also emitted for an AC/DC continuation that never entered
    // sleep. Only an already observed Native suspend boundary may promote it
    // to a control-suspend veto; the numeric reason alone is not authority.
    return (isKernelDisplayIdleEntry(reason)||(reason==28&&!nativeSuspendBoundary))?KernelEntryAdmission::DisplayOnly:
        reason<0?KernelEntryAdmission::CancellationVetoOnly:KernelEntryAdmission::ControlSuspend;
}
// Explicit no-sleep accounting can arrive before its 506. A Native Suspend
// receipt inside the accounted interval can independently support a wake fact.
inline constexpr bool s0WakeAccountingAllowsPublication(std::uint64_t exitAt,
        std::uint64_t finalNoSleepUs,std::uint64_t actualSuspendAt) noexcept {
    if(!finalNoSleepUs)return true;
    return actualSuspendAt&&actualSuspendAt<exitAt&&
        (exitAt-actualSuspendAt-1)/10<finalNoSleepUs;
}
inline constexpr bool vetoesCancellationReady(KernelEntryAdmission admission) noexcept {
    return admission==KernelEntryAdmission::CancellationVetoOnly || admission==KernelEntryAdmission::ControlSuspend;
}
inline constexpr const char* kernelEntryAdmissionLabel(KernelEntryAdmission admission) noexcept {
    switch(admission){
    case KernelEntryAdmission::DisplayOnly:return "display-only";
    case KernelEntryAdmission::CancellationVetoOnly:return "cancellation-veto-only";
    case KernelEntryAdmission::ControlSuspend:return "control-suspend";
    default:return "not-original-entry";
    }
}
// Diagnostic attribution only. A power-source transition can start a new segment.
inline constexpr bool longScreenOffEntryReason(int reason,bool continuingAcSegment) noexcept {
    return reason==5 || reason==12 || (!continuingAcSegment&&reason==28);
}
// An observed continuing segment, not a Windows sleep deadline or action gate.
inline constexpr int briefSleepSegmentReason=16777220;
inline constexpr char briefSleepScreenOffEvent[]="s0-long-screen-off-brief-sleep-continuing";
inline constexpr bool briefSleepScreenOffEntryReason(int reason) noexcept {
    return reason==1||reason==briefSleepSegmentReason;
}
inline constexpr bool briefSleepScreenOffCounters(std::uint64_t total,std::uint64_t off,std::uint64_t sleep) noexcept {
    if(off<180000000||off>total||!sleep||sleep>2000000)return false;
    const auto remainder=total-off;
    return (remainder>sleep?remainder-sleep:sleep-remainder)<=1000000;
}
inline constexpr bool briefSleepScreenOffTimes(std::uint64_t entry,std::uint64_t exit,std::uint64_t total) noexcept {
    if(!entry||entry>=exit)return false;
    const auto elapsed=(exit-entry)/10;
    return (elapsed>total?elapsed-total:total-elapsed)<=2000000;
}
struct KernelCycleIdentity {
    std::optional<std::uint64_t> boot{},scenarioV2{};
    std::optional<std::uint64_t> exitScenario{};
    bool operator==(const KernelCycleIdentity&) const = default;
};
inline bool sameKnownKernelId(std::optional<std::uint64_t> a,std::optional<std::uint64_t> b) noexcept {
    return !a||!b||a==b;
}
struct AcSplitAccounting {
    std::uint64_t displayUs=0,sessionUs=0,sleepUs=0;
    bool operator==(const AcSplitAccounting&) const = default;
};
struct KernelCycleSample {
    std::uint64_t at=0,generation=0;
    int reason=-1;
    std::uint64_t sessionUs=0;
    bool continuing=false;
    bool sessionEnded=false;
    std::uint64_t sleepUs=0;
    KernelCycleIdentity identity{};
    bool conflictingOriginal=false;
    KernelEntryAdmission entryAdmission=KernelEntryAdmission::NotOriginalEntry;
    std::uint64_t pairedDisplayEntryAt=0;
    AcSplitAccounting acSplit{};
    bool splitCounterSkew=false;
    // Negative button cancellation only. Project a fresh event back
    // onto the boot clock by subtracting its own delivery age. Never use
    // this estimate for event ordering, sleep admission or wake proof.
    std::uint64_t buttonBoot100ns=0;
    void noteButtonClock(std::uint64_t tickMs,std::uint64_t wall100ns) noexcept {
        buttonBoot100ns=0;
        if(reason!=1||!at||wall100ns<at||wall100ns-at>20000000ULL||
           !tickMs||tickMs>~std::uint64_t{0}/10000)return;
        const auto boot=tickMs*10000;
        if(boot>wall100ns-at)buttonBoot100ns=boot-(wall100ns-at);
    }
};
inline bool compatibleKernelIdentity(const KernelCycleIdentity& a,const KernelCycleIdentity& b) noexcept {
    return sameKnownKernelId(a.boot,b.boot)&&sameKnownKernelId(a.scenarioV2,b.scenarioV2)&&
        sameKnownKernelId(a.exitScenario,b.exitScenario);
}
inline bool enteredKernelCycle(const KernelCycleSample& entry,const KernelCycleSample& exit,
                               std::uint64_t earlyWindowMs) noexcept {
    if(!entry.at||exit.at<=entry.at||!exit.sessionUs)return false;
    const auto elapsedUs=(exit.at-entry.at)/10;
    if((exit.reason==7||exit.reason==8)&&elapsedUs<=earlyWindowMs*1000)return false;
    constexpr std::uint64_t maxSkewUs=2000000;
    return (exit.sessionUs>elapsedUs?exit.sessionUs-elapsedUs:elapsedUs-exit.sessionUs)<=maxSkewUs;
}
inline bool completedKernelCycle(const KernelCycleSample& entry,const KernelCycleSample& exit,
                                 std::uint64_t earlyWindowMs) noexcept {
    return !exit.continuing && enteredKernelCycle(entry,exit,earlyWindowMs);
}
// A short reason-7/8 exit is not sufficient wake proof. Explicit, final
// Windows Sleep accounting can still rule out retrying a failed entry.
inline bool shortFinalSleepAccounting(const KernelCycleSample& entry,const KernelCycleSample& exit,
                                      std::uint64_t earlyWindowMs) noexcept {
    if(!entry.at||entry.conflictingOriginal||exit.conflictingOriginal||exit.at<=entry.at||
       (exit.reason!=7&&exit.reason!=8)||exit.continuing||!exit.sessionEnded||
       !exit.sleepUs||exit.sleepUs>exit.sessionUs||!compatibleKernelIdentity(entry.identity,exit.identity))return false;
    const auto elapsedUs=(exit.at-entry.at)/10;
    const auto difference=elapsedUs>exit.sessionUs?elapsedUs-exit.sessionUs:exit.sessionUs-elapsedUs;
    return elapsedUs<=earlyWindowMs*1000&&difference<=16000;
}
inline bool shortFinalSleepVeto(const KernelCycleSample& entry,const KernelCycleSample& exit,
                                std::uint64_t earlyWindowMs) noexcept {
    return entry.reason==1&&shortFinalSleepAccounting(entry,exit,earlyWindowMs);
}

enum class KernelCycleResult {
    Unknown, Completed, ManualWake, HibernateHandoff, EnteredInProgress, UnclassifiedExit,
    ClassicResumeUnclassified, S3Resume, S4Resume
};
inline constexpr const char* kernelCycleResultLabel(KernelCycleResult result) noexcept {
    switch(result){
    case KernelCycleResult::Completed: return "s0-entry-completed";
    case KernelCycleResult::ManualWake: return "manual-wake";
    case KernelCycleResult::HibernateHandoff: return "hibernate-handoff";
    case KernelCycleResult::EnteredInProgress: return "s0-entry-in-progress";
    case KernelCycleResult::UnclassifiedExit: return "unclassified-s0-exit";
    case KernelCycleResult::ClassicResumeUnclassified: return "classic-resume-unclassified";
    case KernelCycleResult::S3Resume: return "s3-resume-reported";
    case KernelCycleResult::S4Resume: return "s4-resume-reported";
    default: return "unknown";
    }
}
struct OriginalKernelCycle {
    std::uint64_t entry=0;
    KernelCycleResult result=KernelCycleResult::Unknown;
    KernelCycleIdentity identity{};
    bool veto() const noexcept {return result!=KernelCycleResult::Unknown;}
};

// Readback must include the observed 506 and cannot cross a newer entry.
struct KernelWakeRecord {
    std::uint64_t at=0;
    int id=0,reason=-1,target=-1;
    bool completed=false;
    KernelCycleIdentity identity{};
    bool exactButtonPair=false;
};
class KernelWakeReadback {
    std::uint64_t entry_,boundary_;
    bool matched_=false,cycleAmbiguous_=false,latestAmbiguous_=false;
    bool buttonEntry_=false;
    unsigned exitsSinceEntry_=0;
    KernelCycleIdentity entryIdentity_{};
    KernelWakeRecord latest_{};
public:
    KernelWakeReadback(std::uint64_t entry,std::uint64_t boundary) noexcept : entry_(entry),boundary_(boundary) {}
    bool observe(KernelWakeRecord event) noexcept {
        if(!event.at){cycleAmbiguous_=true;return false;}
        if(event.id==506){
            if(event.at>entry_||(event.at==entry_&&matched_))cycleAmbiguous_=true;
            if(event.at==entry_){matched_=true;entryIdentity_=event.identity;buttonEntry_=event.reason==1;}
            return false;
        }
        // A second exit, even before PBT, rules out a direct button pair.
        if(event.at>=entry_)++exitsSinceEntry_;
        if(event.at<=entry_||event.at<=boundary_)return false;
        if(event.at>latest_.at){latest_=event;latestAmbiguous_=false;return true;}
        if(event.at==latest_.at)latestAmbiguous_=true;
        return false;
    }
    KernelWakeRecord result(std::uint64_t now) const noexcept {
        if(!matched_||cycleAmbiguous_||latestAmbiguous_||!latest_.at||latest_.at>now||now-latest_.at>60000ULL*10000)return {};
        // A scoped 107 with unknown mode is cancellation evidence only.
        if(latest_.id==107&&(latest_.target==-1||latest_.target==4||latest_.target==5))return latest_;
        if(latest_.id==507&&latest_.completed&&
           sameKnownKernelId(entryIdentity_.boot,latest_.identity.boot)&&
           sameKnownKernelId(entryIdentity_.scenarioV2,latest_.identity.scenarioV2)){
            auto result=latest_;
            result.exactButtonPair=buttonEntry_&&latest_.reason==1&&exitsSinceEntry_==1&&
                entryIdentity_.boot&&entryIdentity_.scenarioV2&&latest_.identity.boot&&latest_.identity.scenarioV2;
            return result;
        }
        return {};
    }
};

// Evaluate the newest 506 after scanning the bounded batch. Incomplete exits
// carry no completion, but cannot erase another exit from the same read.
class ReverseKernelCycle {
    std::array<KernelCycleSample,kernelCycleReadLimit> exits_{};
    unsigned count_=0;
    KernelCycleSample latestEntry_{};
    std::uint64_t latestClassicWake_=0;
    KernelCycleResult classicResult_=KernelCycleResult::ClassicResumeUnclassified;
public:
    void entry(KernelCycleSample sample) noexcept {
        if(sample.at>latestEntry_.at){latestEntry_=sample;return;}
        if(sample.at!=latestEntry_.at||latestEntry_.reason!=1||latestEntry_.conflictingOriginal)return;
        // Partial duplicates cannot hide a known disagreement at the newest 506.
        auto& id=latestEntry_.identity;
        if(sample.reason!=1||!compatibleKernelIdentity(id,sample.identity))latestEntry_.conflictingOriginal=true;
        else {
            if(!id.boot)id.boot=sample.identity.boot;
            if(!id.scenarioV2)id.scenarioV2=sample.identity.scenarioV2;
        }
    }
    void classic(std::uint64_t at,KernelCycleResult mode) noexcept {
        if(at<latestClassicWake_)return;
        classicResult_=at==latestClassicWake_&&mode!=classicResult_?KernelCycleResult::ClassicResumeUnclassified:mode;
        latestClassicWake_=at;
    }
    void exit(KernelCycleSample sample) noexcept {
        if(count_<exits_.size())exits_[count_++]=sample;
    }
    OriginalKernelCycle original(std::uint64_t observed,std::uint64_t closed,std::uint64_t earlyWindowMs,
                                 std::uint64_t live=0) const noexcept {
        // A live physical 506 can fill a gap, not replace a tie or cross a newer entry.
        if(live&&latestEntry_.at>live)return {};
        const auto entry=live>latestEntry_.at?KernelCycleSample{live,0,1}:latestEntry_;
        if(entry.reason!=1||entry.conflictingOriginal||!entry.at||entry.at>observed||entry.at<=closed||
           observed-entry.at>earlyWindowMs*10000)return {};
        OriginalKernelCycle out{entry.at,KernelCycleResult::Unknown,entry.identity};
        for(unsigned i=0;i<count_;++i){
            const auto& exit=exits_[i];
            if(exit.at<entry.at)continue;
            if(exit.reason==1)return {entry.at,KernelCycleResult::ManualWake};
            if(exit.reason==20)out.result=KernelCycleResult::HibernateHandoff;
            else if(exit.reason<0){
                if(out.result==KernelCycleResult::Unknown||out.result==KernelCycleResult::EnteredInProgress)
                    out.result=KernelCycleResult::UnclassifiedExit;
            }
            else if((out.result==KernelCycleResult::Unknown||out.result==KernelCycleResult::EnteredInProgress)&&
                    (completedKernelCycle(entry,exit,earlyWindowMs)||shortFinalSleepVeto(entry,exit,earlyWindowMs)))
                out.result=KernelCycleResult::Completed;
            else if(out.result==KernelCycleResult::Unknown&&exit.continuing&&enteredKernelCycle(entry,exit,earlyWindowMs))
                out.result=KernelCycleResult::EnteredInProgress;
        }
        // A classic boundary vetoes retry without proving S0 success.
        if(latestClassicWake_>=entry.at&&
           (out.result==KernelCycleResult::Unknown||out.result==KernelCycleResult::UnclassifiedExit))
            out.result=classicResult_;
        return out;
    }
};

// Callback identity is captured before rendering. Keep older valid exits
// available until their matching entry and parser result have both arrived.
class KernelCycleObservations {
public:
    struct ScreenOffExit {
        std::uint64_t at=0,generation=0,totalUs=0,screenOffUs=0;
        int reason=-1;
        std::optional<bool> audioPlaying;
        std::optional<std::uint64_t> audioPlaybackUs;
    };
    struct ScreenOffPair { KernelCycleSample entry; ScreenOffExit exit; };
private:
    using Samples=std::array<KernelCycleSample,kernelCycleReadLimit>;
    mutable std::mutex mutex_;
    Samples entries_{},exits_{},completedExits_{},continuingExits_{};
    KernelCycleSample controlSuspendEntry_{};
    std::uint64_t originalButtonWakeAt_=0,originalButtonWakeGeneration_=0;
    std::atomic<std::uint64_t> controlSuspendEntryAt_{0};
    std::atomic<std::uint64_t> cancellationReadyVetoEntryAt_{0};
    KernelCycleSample latestExit_{},latestUnclassifiedExit_{},latestUnclassifiedClassicResume_{};
    ScreenOffExit pendingScreenOffExit_{};
    Samples idleDisplayExits_{},pendingIdleDisplayExits_{}; // Negative evidence only, not a wake lineage.
    std::uint64_t lastLongScreenOffReported_=0,lastBriefSleepScreenOffReported_=0,unknownBoundaryGeneration_=0;
    static bool newer(KernelCycleSample a,KernelCycleSample b) noexcept {
        return a.at>b.at||(a.at==b.at&&a.generation>b.generation);
    }
    static void insert(Samples& samples,KernelCycleSample value,bool distinguishExitReason=false,
                       bool trackOriginalConflict=false,bool enrichExitIdentity=false) noexcept {
        for(auto& sample:samples){
            if(sample.at==value.at&&sample.generation==value.generation&&
               (!distinguishExitReason||sample.reason==value.reason)){
                if(trackOriginalConflict) {
                    const bool identityConflict=enrichExitIdentity?
                        !compatibleKernelIdentity(sample.identity,value.identity):sample.identity!=value.identity;
                    if(sample.reason!=value.reason||identityConflict||sample.continuing!=value.continuing||
                       sample.sessionEnded!=value.sessionEnded||sample.acSplit!=value.acSplit)
                        sample.conflictingOriginal=true;
                    if(enrichExitIdentity&&!sample.conflictingOriginal) {
                        if(!sample.identity.boot)sample.identity.boot=value.identity.boot;
                        if(!sample.identity.scenarioV2)sample.identity.scenarioV2=value.identity.scenarioV2;
                        if(!sample.identity.exitScenario)sample.identity.exitScenario=value.identity.exitScenario;
                    }
                }
                if(!sample.conflictingOriginal&&value.entryAdmission==KernelEntryAdmission::ControlSuspend)
                    sample.entryAdmission=value.entryAdmission;
                if(value.pairedDisplayEntryAt)sample=value;
                return;
            }
        }
        for(unsigned i=0;i<samples.size();++i){
            const auto& current=samples[i];
            const bool distinctExitAtSameBoundary=distinguishExitReason&&
                current.at==value.at&&current.generation==value.generation;
            if(!distinctExitAtSameBoundary&&!newer(value,current))continue;
            for(auto j=samples.size()-1;j>i;--j)samples[j]=samples[j-1];
            samples[i]=value;return;
        }
    }
public:
    struct Latest { KernelCycleSample entry,exit; };
    Latest latest() const noexcept {std::lock_guard lock(mutex_);return {entries_.front(),latestExit_};}
    // A later live copy can contradict a button selected by the bounded read
    // without advancing the timestamp. No journal match is positive evidence.
    bool conflictsWithButton(std::uint64_t at,const KernelCycleIdentity& identity) const noexcept {
        std::lock_guard lock(mutex_);
        for(const auto& entry:entries_){
            if(entry.at<at)break;
            if(entry.at==at&&(entry.reason!=1||entry.conflictingOriginal||
               !compatibleKernelIdentity(entry.identity,identity)))return true;
        }
        return false;
    }
    Latest latestForWakeRecovery() const noexcept {
        std::lock_guard lock(mutex_);
        if (!latestExit_.at) return {entries_.front(), {}};
        // The history records conflicts between deliveries of the same 507.
        for (const auto& exit : exits_) {
            if (exit.at == latestExit_.at && exit.generation == latestExit_.generation)
                return {entries_.front(), exit};
        }
        return {entries_.front(), {}};
    }
    // Read-only game/radio consumer. A reason or an interactive PBT alone
    // cannot prove a split. Read both adjacent 506s and Windows accounting
    // under one lock, without consuming the coordinator's wake evidence.
    bool pairedSleepContinuation(std::uint64_t generation,std::uint64_t suspendAt,
                                 std::uint64_t exitAt,std::uint64_t adjacent,
                                 std::uint64_t budgetSuccessor=0) const noexcept {
        std::lock_guard lock(mutex_);
        const auto& start=entries_[1];
        const auto& next=entries_[0];
        const auto& split=exits_[0];
        // Capacity accounting only: no permission for game, radio or retries.
        // Do not use an AC switch or a different entry near this receipt.
        if(budgetSuccessor&&(start.at!=suspendAt||next.at!=budgetSuccessor||
           start.generation!=generation||split.reason!=55||
           start.reason<0||start.reason==20||start.reason==28||start.reason==12))return false;
        if(!generation||!suspendAt||!exitAt||!start.at||!start.generation||
           (!budgetSuccessor&&start.reason!=1&&start.reason!=3)||start.at>suspendAt||suspendAt>=exitAt||
           start.generation>generation||generation-start.generation>1||
           split.at!=exitAt||split.generation!=generation||!split.continuing||split.sessionEnded||
           (!budgetSuccessor&&split.reason!=28&&split.reason!=briefSleepSegmentReason)||
           next.generation!=generation||next.reason!=split.reason||
           next.at<exitAt||next.at-exitAt>adjacent||
           start.conflictingOriginal||next.conflictingOriginal||split.conflictingOriginal||
           unknownBoundaryGeneration_>=generation||latestUnclassifiedExit_.at>=start.at||
           latestUnclassifiedClassicResume_.at>=start.at||exits_[1].at>=start.at||
           originalButtonWakeAt_>=start.at)return false;
        const auto& id=split.identity;
        if(!id.boot||!id.scenarioV2||!id.exitScenario||id.scenarioV2==id.exitScenario||
           start.identity.boot!=id.boot||next.identity.boot!=id.boot||
           start.identity.scenarioV2!=id.scenarioV2||next.identity.scenarioV2!=id.exitScenario)return false;
        const auto& parsed=continuingExits_.front();
        if(parsed.at!=exitAt||parsed.generation!=generation||parsed.reason!=split.reason||
           !parsed.continuing||parsed.sessionEnded||parsed.conflictingOriginal||
           !parsed.sleepUs||parsed.sleepUs>parsed.sessionUs||completedExits_.front().at>=start.at)return false;
        if(budgetSuccessor&&(!*id.boot||!*id.scenarioV2||!*id.exitScenario||
           parsed.identity!=id))return false;
        const auto elapsed=(exitAt-start.at)/10;
        if((elapsed>parsed.sessionUs?elapsed-parsed.sessionUs:parsed.sessionUs-elapsed)>16000)return false;
        return split.reason!=28||(!split.acSplit.displayUs&&split.acSplit.sessionUs==parsed.sessionUs&&
                                  split.acSplit.sleepUs==parsed.sleepUs);
    }
    // Separate from the shared completion watermark (which also accepts S4).
    // Never turn a replay or a synthetic time into S3 wake authority.
private:
    KernelCycleSample liveS3_{};
public:
    void noteLiveS3(std::uint64_t generation,std::uint64_t at) noexcept {
        std::lock_guard lock(mutex_);
        if(generation&&at&&at>liveS3_.at)liveS3_={at,generation};
    }
    std::uint64_t liveS3For(std::uint64_t generation,std::uint64_t suspend) const noexcept {
        std::lock_guard lock(mutex_);
        if(!suspend||liveS3_.generation!=generation||liveS3_.at<=suspend||
           unknownBoundaryGeneration_>=generation||entries_[0].at>=suspend||
           latestExit_.at>=suspend||latestUnclassifiedExit_.at>=suspend||
           latestUnclassifiedClassicResume_.at>=suspend||originalButtonWakeAt_>=suspend)return 0;
        return liveS3_.at;
    }
    void recordUnclassifiedClassicResume(KernelCycleSample sample) noexcept {
        if(!sample.at||!sample.generation)return;
        std::lock_guard lock(mutex_);
        if(newer(sample,latestUnclassifiedClassicResume_))latestUnclassifiedClassicResume_=sample;
    }
    bool unclassifiedClassicResumeAfter(std::uint64_t origin,std::uint64_t generation) const noexcept {
        std::lock_guard lock(mutex_);
        return origin&&generation&&latestUnclassifiedClassicResume_.generation==generation&&
            latestUnclassifiedClassicResume_.at>origin;
    }
    bool unclassifiedExitSupersedes(std::uint64_t origin,std::uint64_t classifiedAt,std::uint64_t generation) const noexcept {
        std::lock_guard lock(mutex_);
        if(!origin)return false;
        const auto cutoff=classifiedAt?classifiedAt:latestExit_.at;
        return (latestUnclassifiedExit_.at>=origin&&latestUnclassifiedExit_.at>=cutoff)||
            (generation&&latestUnclassifiedClassicResume_.generation==generation&&
             latestUnclassifiedClassicResume_.at>origin&&latestUnclassifiedClassicResume_.at>=cutoff);
    }
    bool controlSuspendEntryCurrent(std::uint64_t generation,std::uint64_t originalAt) const noexcept {
        std::lock_guard lock(mutex_);
        return generation&&originalAt&&controlSuspendEntry_.generation==generation&&controlSuspendEntry_.at==originalAt;
    }
    std::uint64_t latestControlSuspendEntryAt() const noexcept {
        return controlSuspendEntryAt_.load(std::memory_order_acquire);
    }
    std::uint64_t latestCancellationReadyVetoEntryAt() const noexcept {
        return cancellationReadyVetoEntryAt_.load(std::memory_order_acquire);
    }
    bool recordOriginalButtonWake(std::uint64_t at,std::uint64_t generation) noexcept {
        if(!at||!generation)return false;
        std::lock_guard lock(mutex_);
        if(generation<originalButtonWakeGeneration_ ||
           (generation==originalButtonWakeGeneration_ && at<originalButtonWakeAt_))return false;
        originalButtonWakeGeneration_=generation;
        originalButtonWakeAt_=at;
        return true;
    }
    bool originalButtonWakeCurrent(std::uint64_t at,std::uint64_t generation) const noexcept {
        std::lock_guard lock(mutex_);
        return at&&generation&&at==originalButtonWakeAt_&&generation==originalButtonWakeGeneration_;
    }
    void reset() noexcept {
        std::lock_guard lock(mutex_);entries_={};exits_={};completedExits_={};continuingExits_={};latestExit_={};latestUnclassifiedExit_={};latestUnclassifiedClassicResume_={};
        lastLongScreenOffReported_=lastBriefSleepScreenOffReported_=unknownBoundaryGeneration_=0;
        pendingScreenOffExit_={};idleDisplayExits_={};pendingIdleDisplayExits_={};
        controlSuspendEntry_={};
        originalButtonWakeAt_=originalButtonWakeGeneration_=0;liveS3_={};
        controlSuspendEntryAt_.store(0,std::memory_order_release);
        cancellationReadyVetoEntryAt_.store(0,std::memory_order_release);
    }
    KernelEntryAdmission record(int id,KernelCycleSample sample,bool nativeSuspendBoundary=false) noexcept {
        if((id!=506&&id!=507&&id!=107)||!sample.generation)return KernelEntryAdmission::NotOriginalEntry;
        std::lock_guard lock(mutex_);
        if(!sample.at){if(sample.generation>unknownBoundaryGeneration_)unknownBoundaryGeneration_=sample.generation;return KernelEntryAdmission::NotOriginalEntry;}
        if(id==506){
            const auto admission=kernelEntryAdmission(sample.reason,nativeSuspendBoundary);
            sample.entryAdmission=admission;
            insert(entries_,sample,false,true);
            if(vetoesCancellationReady(admission)&&sample.at>cancellationReadyVetoEntryAt_.load(std::memory_order_relaxed))
                cancellationReadyVetoEntryAt_.store(sample.at,std::memory_order_release);
            if(admission==KernelEntryAdmission::ControlSuspend&&newer(sample,controlSuspendEntry_)){
                controlSuspendEntry_=sample;
                controlSuspendEntryAt_.store(sample.at,std::memory_order_release);
            }
            return admission;
        }
        else if(id==507) {
            insert(exits_,sample,false,true,true);
            auto& latest=sample.reason>=0?latestExit_:latestUnclassifiedExit_;
            if(newer(sample,latest))latest=sample;
        }
        return KernelEntryAdmission::NotOriginalEntry;
    }
    KernelCycleSample continuedUserEntry(std::uint64_t generation,std::uint64_t nativeSuspend,std::uint64_t latestEntry,
                                          std::uint64_t finalExit,int reason,std::uint64_t earlyWindowMs) const noexcept {
        if(generation<=1||!nativeSuspend||nativeSuspend>=finalExit||reason<0||reason==1||reason==20)return {};
        std::lock_guard lock(mutex_);
        const auto prior=generation-1;
        const auto& tail=entries_[0];
        const auto& origin=entries_[1];
        const auto& last=exits_[0];
        const auto& continuing=exits_[1];
        constexpr std::uint64_t maxReentryGap=100*10000; // Original Event Log timestamps.
        // Require the adjacent reason-55 exit/reentry recorded before this Native suspend.
        if(unknownBoundaryGeneration_>=prior||last.at!=finalExit||last.reason!=reason||last.generation!=generation||
           !last.sessionEnded||last.continuing||tail.reason!=55||tail.generation!=prior||
           tail.at!=latestEntry||tail.at>nativeSuspend||
           continuing.reason!=55||!continuing.continuing||continuing.generation!=prior||
           !continuing.at||continuing.at>=tail.at||tail.at-continuing.at>maxReentryGap||
           !origin.at||origin.at>=continuing.at||(origin.reason!=1&&origin.reason!=3)||origin.generation!=prior||
           exits_[2].at>=origin.at)return {};
        auto boot=origin.identity.boot;
        for(const auto* sample:{&origin,&continuing,&tail,&last}){
            if(sample->conflictingOriginal||!sameKnownKernelId(boot,sample->identity.boot))return {};
            if(!boot)boot=sample->identity.boot;
        }
        // A continuing 507 can name its successor. Either tail record may
        // omit V2, but a known mismatch cannot inherit the old button age.
        if(!sameKnownKernelId(origin.identity.scenarioV2,continuing.identity.scenarioV2)||
           !sameKnownKernelId(continuing.identity.exitScenario,tail.identity.scenarioV2)||
           !sameKnownKernelId(continuing.identity.exitScenario,last.identity.scenarioV2)||
           !sameKnownKernelId(tail.identity.scenarioV2,last.identity.scenarioV2))return {};
        for(const auto& parsed:continuingExits_)
            if(parsed.at==continuing.at&&parsed.generation==prior&&parsed.reason==55&&
               enteredKernelCycle(origin,parsed,earlyWindowMs))return origin;
        return {};
    }
private:
    KernelCycleSample precedingEntryLocked(std::uint64_t exitAt) const noexcept {
        for(const auto& entry:entries_)if(entry.at<=exitAt)return entry;
        return {};
    }
    // A battery tail can contain no Sleep even though the same button cycle
    // already slept on AC. Only the adjacent, identified 28 split can join it.
    std::uint64_t splitButtonOriginLocked(const KernelCycleSample& tail,const KernelCycleSample& exit) const noexcept {
        if(exit.reason!=1||!exit.sessionEnded||exit.continuing||!exit.sessionUs||
           tail.reason!=28||tail.conflictingOriginal||tail.generation!=exit.generation||
           !tail.identity.boot||tail.identity.boot!=exit.identity.boot||
           !tail.identity.scenarioV2||tail.identity.scenarioV2!=exit.identity.scenarioV2||
           !briefSleepScreenOffTimes(tail.at,exit.at,exit.sessionUs))return 0;
        const auto first=precedingEntryLocked(tail.at-1);
        if(!first.at||first.reason!=1||first.conflictingOriginal||!first.generation||
           first.generation>tail.generation||tail.generation-first.generation>1||
           first.identity.boot!=tail.identity.boot||!first.identity.scenarioV2||
           unknownBoundaryGeneration_>=first.generation||latestUnclassifiedExit_.at>=first.at||
           latestUnclassifiedClassicResume_.at>=first.at)return 0;
        const KernelCycleSample* split=nullptr;
        for(const auto& prior:exits_){
            if(prior.at<=first.at||prior.at>=exit.at)continue;
            if(split||prior.reason!=28||!prior.continuing||prior.sessionEnded||prior.conflictingOriginal||
               prior.generation!=tail.generation||prior.at>tail.at||tail.at-prior.at>100*10000||
               prior.identity.boot!=first.identity.boot||prior.identity.scenarioV2!=first.identity.scenarioV2||
               prior.identity.exitScenario!=tail.identity.scenarioV2)return 0;
            split=&prior;
        }
        if(!split||!split->acSplit.sleepUs||split->acSplit.sleepUs>split->acSplit.sessionUs||
           !briefSleepScreenOffTimes(first.at,split->at,split->acSplit.sessionUs))return 0;
        return first.at;
    }
    bool displayExitUncontradictedLocked(const KernelCycleSample& entry,const KernelCycleSample& exit,
                                        bool requireExactIds) const noexcept {
        if(splitButtonOriginLocked(entry,exit))return false;
        for(const auto& observed:exits_){
            if(observed.at<=entry.at||observed.at>exit.at)continue;
            if(observed.conflictingOriginal||observed.at!=exit.at||observed.reason!=exit.reason||
               observed.generation!=exit.generation||observed.continuing)return false;
            if(requireExactIds&&(observed.identity.boot!=exit.identity.boot||
               observed.identity.scenarioV2!=exit.identity.scenarioV2))return false;
            if(!sameKnownKernelId(observed.identity.boot,exit.identity.boot)||
               !sameKnownKernelId(observed.identity.scenarioV2,exit.identity.scenarioV2))return false;
        }
        for(const auto& observed:completedExits_)
            if(observed.sleepUs&&observed.at>entry.at&&observed.at<=exit.at)return false;
        for(const auto& observed:continuingExits_)
            if(observed.sleepUs&&observed.at>entry.at&&observed.at<=exit.at)return false;
        return latestUnclassifiedExit_.at<entry.at;
    }
    // A small DC accounting overrun is usable only after an adjacent, fully
    // active AC display interval. A real Sleep before the split must survive.
    bool splitDisplayCurrentLocked(const KernelCycleSample& tail,const KernelCycleSample& exit,
                                   std::uint64_t nativeBoundary=0,std::uint64_t systemWake=0) const noexcept {
        if(tail.reason!=28||tail.entryAdmission!=KernelEntryAdmission::DisplayOnly||
           tail.generation!=exit.generation||!tail.at||tail.at>=exit.at||
           !tail.identity.boot||tail.identity.boot!=exit.identity.boot||
           !tail.identity.scenarioV2||tail.identity.scenarioV2!=exit.identity.scenarioV2)return false;
        const auto first=precedingEntryLocked(tail.at-1);
        if(!first.at||first.reason!=12||first.conflictingOriginal||first.generation!=tail.generation||
           first.identity.boot!=tail.identity.boot||!first.identity.scenarioV2||
           nativeBoundary>=first.at||systemWake>=first.at||latestUnclassifiedExit_.at>=first.at)return false;
        const KernelCycleSample* split=nullptr;
        for(const auto& prior:exits_){
            if(prior.at<=first.at||prior.at>=exit.at)continue;
            if(split||prior.reason!=28||!prior.continuing||prior.conflictingOriginal||!prior.acSplit.displayUs||
               prior.generation!=tail.generation||prior.at>tail.at||tail.at-prior.at>100*10000||
               prior.identity.boot!=first.identity.boot||prior.identity.scenarioV2!=first.identity.scenarioV2||
               prior.identity.exitScenario!=tail.identity.scenarioV2||
               !briefSleepScreenOffTimes(first.at,prior.at,prior.acSplit.displayUs))return false;
            split=&prior;
        }
        if(!split)return false;
        for(const auto* records:{&completedExits_,&continuingExits_})
            for(const auto& parsed:*records)
                if(parsed.sleepUs&&parsed.at>first.at&&parsed.at<=exit.at)return false;
        return true;
    }
    bool retainedDisplayProofCurrentLocked(const KernelCycleSample& exit) const noexcept {
        const auto entry=precedingEntryLocked(exit.at);
        const bool delayedHistorical=entries_.front().at>exit.at && exit.generation>=entry.generation &&
            exit.identity.boot && exit.identity.scenarioV2 && entry.identity.boot==exit.identity.boot &&
            entry.identity.scenarioV2==exit.identity.scenarioV2;
        return exit.pairedDisplayEntryAt && entry.at==exit.pairedDisplayEntryAt &&
            (entry.generation==exit.generation || delayedHistorical) && !entry.conflictingOriginal &&
            entry.entryAdmission==KernelEntryAdmission::DisplayOnly &&
            (entry.reason!=28 || unknownBoundaryGeneration_<entry.generation) &&
            (!exit.splitCounterSkew||splitDisplayCurrentLocked(entry,exit)) &&
            displayExitUncontradictedLocked(entry,exit,false);
    }
    bool retainedDisplayProofMatchesBoundaryLocked(const KernelCycleSample& exit, bool nativeBoundaryKnown,
                                                   std::uint64_t nativeBoundary, std::uint64_t systemWake) const noexcept {
        if(!retainedDisplayProofCurrentLocked(exit))return false;
        const auto entry=precedingEntryLocked(exit.at);
        if(exit.splitCounterSkew)
            return nativeBoundaryKnown&&splitDisplayCurrentLocked(entry,exit,nativeBoundary,systemWake);
        if(entry.reason==28)
            return nativeBoundaryKnown && nativeBoundary<entry.at && systemWake<entry.at;
        // A later cycle can already have supplied another Native boundary.
        // Only a boundary within the original display interval contradicts it.
        return !(nativeBoundary>=entry.at && nativeBoundary<=exit.at) &&
            !(systemWake>=entry.at && systemWake<=exit.at);
    }
    bool recognizeIdleDisplayExitLocked(KernelCycleSample exit,bool nativeBoundaryKnown,
                                        std::uint64_t nativeBoundary,std::uint64_t systemWake) noexcept {
        if(!exit.at||!exit.generation||exit.reason<0||exit.reason==20||exit.continuing||!exit.sessionEnded||
           !exit.sessionUs||exit.sleepUs)return false;
        for(const auto& observed:idleDisplayExits_)
            if(observed.at==exit.at&&observed.generation==exit.generation&&observed.reason==exit.reason&&observed.sessionUs==exit.sessionUs&&
               sameKnownKernelId(observed.identity.boot,exit.identity.boot)&&
               sameKnownKernelId(observed.identity.scenarioV2,exit.identity.scenarioV2)&&
               retainedDisplayProofMatchesBoundaryLocked(observed,nativeBoundaryKnown,nativeBoundary,systemWake))return true;
        const auto entry=precedingEntryLocked(exit.at);
        const bool historical=entries_.front().at>exit.at;
        if(historical){
            // The next episode can be recorded first. Do not search past the
            // immediately preceding 506 or use missing IDs for this fallback.
            if(exit.generation<entry.generation||entry.conflictingOriginal||
               !exit.identity.boot||!exit.identity.scenarioV2||
               entry.identity.boot!=exit.identity.boot||entry.identity.scenarioV2!=exit.identity.scenarioV2)return false;
            if(!displayExitUncontradictedLocked(entry,exit,true))return false;
        }
        const bool acDisplay=entry.reason==28&&entry.entryAdmission==KernelEntryAdmission::DisplayOnly;
        if(!nativeBoundaryKnown||(!isKernelDisplayIdleEntry(entry.reason)&&!acDisplay)||
           !entry.at||entry.at>=exit.at||entry.conflictingOriginal||
           (!historical&&entry.generation!=exit.generation)||unknownBoundaryGeneration_>=entry.generation||
           nativeBoundary>=entry.at||systemWake>=entry.at||latestUnclassifiedExit_.at>=entry.at||
           (!historical&&exits_[0].at>entry.at&&(exits_[0].at!=exit.at||exits_[0].reason!=exit.reason||exits_[0].generation!=exit.generation))||
           !sameKnownKernelId(entry.identity.boot,exit.identity.boot)||
           !sameKnownKernelId(entry.identity.scenarioV2,exit.identity.scenarioV2))return false;
        const auto elapsedUs=(exit.at-entry.at)/10;
        constexpr std::uint64_t maxSkewUs=2000000;
        if((elapsedUs>exit.sessionUs?elapsedUs-exit.sessionUs:exit.sessionUs-elapsedUs)>maxSkewUs)return false;
        // Check contradictory originals and positive residency before storing
        // a proof, including a replay after an earlier proof was invalidated.
        if(!historical&&!displayExitUncontradictedLocked(entry,exit,false))return false;
        exit.pairedDisplayEntryAt=entry.at;
        insert(idleDisplayExits_,exit,true);
        return true;
    }
public:
    // A short 20 -> 25 tail on DC may report slightly more screen-off
    // time than elapsed time. Retain only the negative accounting, not a
    // new wake or an S4 receipt. Native Suspend still has its normal veto.
    bool retainNoSleepReturnTail(KernelCycleSample exit) noexcept {
        if(exit.reason!=25||!exit.generation||!exit.sessionEnded||exit.continuing||
           !exit.sessionUs||exit.sessionUs>1000000||exit.sleepUs)return false;
        std::lock_guard lock(mutex_);
        const auto& entry=entries_.front();
        if(entry.reason!=20||entry.generation!=exit.generation||entry.conflictingOriginal||
           !entry.at||entry.at>=exit.at||unknownBoundaryGeneration_>=exit.generation||
           !compatibleKernelIdentity(entry.identity,exit.identity)||
           !displayExitUncontradictedLocked(entry,exit,false))return false;
        const auto elapsed=(exit.at-entry.at)/10;
        if((elapsed>exit.sessionUs?elapsed-exit.sessionUs:exit.sessionUs-elapsed)>16000)return false;
        insert(pendingIdleDisplayExits_,exit,true);
        return true;
    }
    // A manual recovery receipt requires the already accepted Native Suspend.
    // No-Sleep accounting still vetoes automatic work on this tail.
    bool splitButtonWakeCurrent(KernelCycleSample exit,std::uint64_t actualSuspendAt,
                                std::uint64_t userEntry,std::uint64_t systemWake) const noexcept {
        if(!actualSuspendAt||!userEntry||systemWake>=userEntry||actualSuspendAt<userEntry)return false;
        std::lock_guard lock(mutex_);
        const auto& tail=entries_[0];
        const auto& last=exits_[0];
        if(last.at!=exit.at||last.generation!=exit.generation||last.reason!=1||last.conflictingOriginal||
           !last.sessionEnded||last.continuing||last.identity!=exit.identity||
           actualSuspendAt>=exits_[1].at||splitButtonOriginLocked(tail,exit)!=userEntry)return false;
        for(const auto& parsed:completedExits_)if(parsed.at==exit.at&&parsed.sleepUs)return false;
        return true;
    }
    // Call only with parsed, explicit final no-sleep accounting. Keep the
    // exact negative candidate even if its 506 has not reached us yet.
    bool recognizeIdleDisplayExit(KernelCycleSample exit,bool nativeBoundaryKnown,
                                  std::uint64_t nativeBoundary,std::uint64_t systemWake,bool splitCounterSkew=false) noexcept {
        std::lock_guard lock(mutex_);
        if(splitCounterSkew){
            if(!nativeBoundaryKnown||!splitDisplayCurrentLocked(entries_.front(),exit,nativeBoundary,systemWake))return false;
            exit.splitCounterSkew=true;
            // Never keep an unpaired counter overrun as a pending veto.
            return recognizeIdleDisplayExitLocked(exit,true,nativeBoundary,systemWake);
        }
        if(recognizeIdleDisplayExitLocked(exit,nativeBoundaryKnown,nativeBoundary,systemWake))return true;
        if(exit.at&&exit.generation&&exit.reason>=0&&exit.reason!=20&&
           !exit.continuing&&exit.sessionEnded&&exit.sessionUs&&!exit.sleepUs)insert(pendingIdleDisplayExits_,exit,true);
        return false;
    }
    // History may win ingress before live delivery. Attach timing only to
    // the already retained, identical negative fact after readback admission.
    void noteRecoveredButtonClock(const KernelWakeRecord& fact,std::uint64_t generation,
                                  std::uint64_t duration,std::uint64_t tick,std::uint64_t wall) noexcept {
        if(!fact.exactButtonPair||fact.id!=507||fact.reason!=1||!fact.completed||!duration)return;
        std::lock_guard lock(mutex_);
        for(auto& negative:pendingIdleDisplayExits_) {
            if(negative.at!=fact.at||negative.generation!=generation||negative.reason!=1||
               negative.sessionUs!=duration||negative.identity!=fact.identity||negative.buttonBoot100ns)continue;
            negative.noteButtonClock(tick,wall);
            return;
        }
    }
    // A negative 507 can retire only its own button intent, never authorize wake.
    bool canceledButtonPair(std::uint64_t origin,std::uint64_t at,std::uint64_t generation,
                            std::uint64_t durationUs) const noexcept {
        if(!origin||at<=origin||generation<=1||!durationUs)return false;
        std::lock_guard lock(mutex_);
        const auto& entry=entries_[0];
        const auto& exit=exits_[0];
        if(entry.at!=origin||entry.generation!=generation-1||entry.reason!=1||
           entry.entryAdmission!=KernelEntryAdmission::ControlSuspend||entry.conflictingOriginal||
           exit.at!=at||(exit.generation!=generation&&exit.generation!=entry.generation)||
           exit.reason!=1||exit.conflictingOriginal||
           exit.continuing||!exit.sessionEnded||!displayExitUncontradictedLocked(entry,exit,true)||
           unknownBoundaryGeneration_>=entry.generation||latestUnclassifiedClassicResume_.at>=origin||
           !entry.identity.boot||!entry.identity.scenarioV2||entry.identity.boot!=exit.identity.boot||
           entry.identity.scenarioV2!=exit.identity.scenarioV2)return false;
        const auto elapsed=(at-origin)/10;
        for(const auto& negative:pendingIdleDisplayExits_) {
            if(negative.at!=at||negative.generation!=exit.generation||negative.reason!=1||
               negative.sessionUs!=durationUs||negative.identity!=exit.identity)continue;
            if((elapsed>durationUs?elapsed-durationUs:durationUs-elapsed)<=16000)return true;
            // A forward wall-clock adjustment can span a short canceled
            // button session. Require the independent boot interval
            // to agree with Windows accounting at the same 16 ms tolerance.
            if(elapsed<durationUs||!entry.buttonBoot100ns||
               negative.buttonBoot100ns<=entry.buttonBoot100ns)return false;
            const auto bootUs=(negative.buttonBoot100ns-entry.buttonBoot100ns)/10;
            return (bootUs>durationUs?bootUs-durationUs:durationUs-bootUs)<=16000;
        }
        return false;
    }
    std::uint64_t finalNoSleepDuration(std::uint64_t at,std::uint64_t generation,
                                      std::optional<int> reason=std::nullopt) const noexcept {
        if(!at||!generation||(reason&&(*reason<0||*reason==20)))return 0;
        std::lock_guard lock(mutex_);
        std::uint64_t duration=0;
        for(const auto* samples:{&pendingIdleDisplayExits_,&idleDisplayExits_})
            for(const auto& exit:*samples)
                if(exit.at==at&&exit.generation==generation&&(!reason||exit.reason==*reason)&&
                   exit.sessionUs&&(!duration||exit.sessionUs<duration))duration=exit.sessionUs;
        return duration;
    }
    bool recheckIdleDisplayExit(std::uint64_t at,std::uint64_t generation,int reason,bool nativeBoundaryKnown,
                                std::uint64_t nativeBoundary,std::uint64_t systemWake) noexcept {
        if(!at||!generation||reason<0||reason==20)return false;
        std::lock_guard lock(mutex_);
        for(const auto& denied:idleDisplayExits_)
            if(denied.at==at&&denied.generation==generation&&denied.reason==reason&&
               retainedDisplayProofMatchesBoundaryLocked(denied,nativeBoundaryKnown,nativeBoundary,systemWake))return true;
        for(const auto& candidate:pendingIdleDisplayExits_)
            if(candidate.at==at&&candidate.generation==generation&&candidate.reason==reason)
                return recognizeIdleDisplayExitLocked(candidate,nativeBoundaryKnown,nativeBoundary,systemWake);
        return false;
    }
    bool knownIdleDisplayExit(std::uint64_t at,std::uint64_t generation,
                              std::uint64_t acceptedButtonEntry=0) const noexcept {
        if(!at||!generation)return false;
        std::lock_guard lock(mutex_);
        const auto& successor=entries_.front();
        for(const auto& exit:idleDisplayExits_){
            const bool adjacentButtonIntent=generation>1&&exit.generation==generation-1&&
                acceptedButtonEntry>at&&successor.at==acceptedButtonEntry&&successor.generation==exit.generation&&
                successor.reason==1&&!successor.conflictingOriginal&&
                successor.entryAdmission==KernelEntryAdmission::ControlSuspend;
            if(exit.at==at&&(exit.generation==generation||adjacentButtonIntent)&&
               retainedDisplayProofCurrentLocked(exit))return true;
        }
        return false;
    }
    void observeSleepExit(KernelCycleSample exit) noexcept {
        if(!exit.at||!exit.generation||exit.reason<0||!exit.sessionUs)return;
        std::lock_guard lock(mutex_);
        // Parsed fields belong to this callback, even after a newer exit was recorded.
        insert(exit.continuing ? continuingExits_ : completedExits_,exit);
    }
    bool briefContinuationsFrom(std::uint64_t origin,std::uint64_t generation,std::uint64_t latestEntry) const noexcept {
        return briefContinuationState(origin,generation,latestEntry).state==BriefContinuationState::Paired;
    }
    enum class BriefContinuationState { Rejected, Paired, AwaitingExit, AwaitingEntry };
    struct BriefContinuation {
        BriefContinuationState state=BriefContinuationState::Rejected;
        std::uint64_t tailExit=0;
    };
    BriefContinuation briefContinuationState(std::uint64_t origin,std::uint64_t generation,
                                              std::uint64_t latestEntry) const noexcept {
        std::lock_guard lock(mutex_);
        using State=BriefContinuationState;
        if(!origin||!generation||latestEntry<=origin||unknownBoundaryGeneration_>=generation||
           latestUnclassifiedExit_.at>=origin||entries_[0].at!=latestEntry)return {};
        // Only one unmatched end of the pair may follow an already paired prefix.
        const bool awaitingExit=entries_[0].reason==briefSleepSegmentReason&&entries_[0].generation==generation&&
            entries_[1].at>origin&&exits_[0].at<entries_[1].at;
        const bool awaitingEntry=exits_[0].at>entries_[0].at;
        // Old providers can omit IDs. A known boot must agree throughout the
        // chain, while a successor can start a different V2 segment.
        auto boot=entries_[0].identity.boot;
        const auto sameBoot=[&](const KernelCycleSample& sample) noexcept {
            if(!sameKnownKernelId(boot,sample.identity.boot))return false;
            if(!boot)boot=sample.identity.boot;
            return true;
        };
        const auto briefExit=[&](const KernelCycleSample& prior,const KernelCycleSample& exit) noexcept {
            if(prior.generation!=generation||prior.at<origin||exit.generation!=generation||
               exit.reason!=briefSleepSegmentReason||!exit.continuing||exit.sessionEnded||exit.at<=prior.at||
               !sameBoot(prior)||!sameBoot(exit)||
               !sameKnownKernelId(prior.identity.scenarioV2,exit.identity.scenarioV2))return false;
            for(const auto& parsed:continuingExits_)
                if(parsed.at==exit.at&&parsed.generation==generation&&parsed.reason==exit.reason&&
                   parsed.sleepUs&&parsed.sleepUs<=2000000&&briefSleepScreenOffTimes(prior.at,exit.at,parsed.sessionUs))return true;
            return false;
        };
        if(awaitingEntry&&!briefExit(entries_[0],exits_[0]))return {};
        for(unsigned i=awaitingExit?1:0,j=awaitingEntry?1:0;i+1<entries_.size()&&j+1<exits_.size();++i,++j){
            const auto& next=entries_[i];
            const auto& prior=entries_[i+1];
            const auto& exit=exits_[j];
            if(next.reason!=briefSleepSegmentReason||next.generation!=generation||exit.at>=next.at||
               next.at-exit.at>100*10000||!sameBoot(next)||
               !sameKnownKernelId(exit.identity.exitScenario,next.identity.scenarioV2)||!briefExit(prior,exit))return {};
            if(prior.at==origin)
                return prior.reason==1&&exits_[j+1].at<origin?
                    BriefContinuation{awaitingExit?State::AwaitingExit:awaitingEntry?State::AwaitingEntry:State::Paired,
                                      awaitingExit?0:exits_[0].at}:BriefContinuation{};
        }
        return {};
    }
private:
    KernelCycleSample claimLongScreenOffExitLocked(std::uint64_t at,std::uint64_t generation,int reason,
                                             std::uint64_t totalUs,std::uint64_t systemWake,
                                             bool continuingAcSegment=false) noexcept {
        if(!generation||at<=lastLongScreenOffReported_||reason<0||reason==20||latestExit_.at!=at||
           latestExit_.generation!=generation||latestExit_.reason!=reason||!newer(latestExit_,latestUnclassifiedExit_))return {};
        auto entry=entries_.front();
        if(continuingAcSegment){
            if(reason!=28||!latestExit_.continuing||latestExit_.sessionEnded)return {};
            // A paired power-source successor may arrive first with the same timestamp.
            if(entry.at>=at){
                if(entry.reason!=28||entry.at-at>20000000||entry.generation!=generation||
                   !sameKnownKernelId(entry.identity.boot,latestExit_.identity.boot)||
                   !sameKnownKernelId(entry.identity.boot,entries_[1].identity.boot))return {};
                entry=entries_[1];
            }
        }else if(!latestExit_.sessionEnded)return {};
        if(!longScreenOffEntryReason(entry.reason,continuingAcSegment)||!entry.at||entry.at>=at||
           entry.generation>generation||generation-entry.generation>1||
           unknownBoundaryGeneration_>=entry.generation||systemWake>=entry.at||
           !sameKnownKernelId(entry.identity.boot,latestExit_.identity.boot)||
           !sameKnownKernelId(entry.identity.scenarioV2,latestExit_.identity.scenarioV2)||
           exits_[1].at>entry.at)return {};
        const auto elapsedUs=(at-entry.at)/10;
        // Accommodate Windows starting session accounting slightly after its 506.
        constexpr std::uint64_t maxSkewUs=5000000;
        if((elapsedUs>totalUs?elapsedUs-totalUs:totalUs-elapsedUs)>maxSkewUs)return {};
        lastLongScreenOffReported_=at;
        return entry;
    }
public:
    KernelCycleSample claimLongScreenOffExit(std::uint64_t at,std::uint64_t generation,int reason,
                                             std::uint64_t totalUs,std::uint64_t systemWake,
                                             bool continuingAcSegment=false) noexcept {
        std::lock_guard lock(mutex_);
        return claimLongScreenOffExitLocked(at,generation,reason,totalUs,systemWake,continuingAcSegment);
    }
    ScreenOffPair observeFinalScreenOffExit(ScreenOffExit exit,std::uint64_t systemWake) noexcept {
        std::lock_guard lock(mutex_);
        if(exit.at!=latestExit_.at||exit.generation!=latestExit_.generation||
           exit.reason!=latestExit_.reason||exit.at<=lastLongScreenOffReported_)return {};
        const auto entry=claimLongScreenOffExitLocked(exit.at,exit.generation,exit.reason,exit.totalUs,systemWake);
        if(entry.at){pendingScreenOffExit_={};return {entry,exit};}
        // An older entry can arrive after the final exit. Retain only the latest
        // diagnostic as long as no newer entry or unknown boundary forbids pairing.
        if(entries_.front().at<exit.at&&systemWake<exit.at&&unknownBoundaryGeneration_<exit.generation)
            pendingScreenOffExit_=exit;
        return {};
    }
    ScreenOffPair completeFinalScreenOffExit(std::uint64_t at,std::uint64_t generation,
                                              std::uint64_t systemWake) noexcept {
        std::lock_guard lock(mutex_);
        const auto exit=pendingScreenOffExit_;
        if(!exit.at||entries_.front().at!=at||entries_.front().generation!=generation||
           generation!=exit.generation)return {};
        const auto entry=claimLongScreenOffExitLocked(exit.at,exit.generation,exit.reason,exit.totalUs,systemWake);
        if(!entry.at)return {};
        pendingScreenOffExit_={};
        return {entry,exit};
    }
    KernelCycleSample claimBriefSleepScreenOffExit(std::uint64_t at,std::uint64_t generation,
                                                   std::uint64_t totalUs,std::uint64_t systemWake) noexcept {
        std::lock_guard lock(mutex_);
        if(!generation||unknownBoundaryGeneration_>=generation||at<=lastBriefSleepScreenOffReported_||
           latestExit_.at!=at||latestExit_.generation!=generation||latestExit_.reason!=briefSleepSegmentReason||
           !latestExit_.continuing||latestExit_.sessionEnded||!newer(latestExit_,latestUnclassifiedExit_))return {};
        auto entry=entries_.front();
        // Only the immediately adjacent, matching next segment may arrive first.
        if(entry.at>=at){
            if(entry.reason!=briefSleepSegmentReason||entry.generation!=generation||entry.at-at>100*10000||
               !sameKnownKernelId(entry.identity.boot,latestExit_.identity.boot)||
               !sameKnownKernelId(entry.identity.boot,entries_[1].identity.boot)||
               !sameKnownKernelId(latestExit_.identity.exitScenario,entry.identity.scenarioV2))return {};
            entry=entries_[1];
        }
        if(!briefSleepScreenOffEntryReason(entry.reason)||entry.generation!=generation||systemWake>=entry.at||
           exits_[1].at>entry.at||(exits_[1].at==entry.at&&exits_[1].reason!=briefSleepSegmentReason)||
           !sameKnownKernelId(entry.identity.boot,latestExit_.identity.boot)||
           !sameKnownKernelId(entry.identity.scenarioV2,latestExit_.identity.scenarioV2)||
           !briefSleepScreenOffTimes(entry.at,at,totalUs))return {};
        lastBriefSleepScreenOffReported_=at;
        return entry;
    }
    bool latestCompletedAfter(std::uint64_t requestAt, std::uint64_t exitAt, int reason,
                              std::uint64_t generation, std::uint64_t earlyWindowMs,
                              std::uint64_t retryEntryWindowMs=0) const noexcept {
        if(!requestAt||!exitAt||!generation)return false;
        std::lock_guard lock(mutex_);
        const auto& entry=entries_.front();
        if(entry.generation!=generation||entry.at<requestAt||entry.at>=exitAt||entry.reason<0||
           latestExit_.at!=exitAt||latestExit_.generation!=generation||latestExit_.reason!=reason)return false;
        for(const auto& parsed:completedExits_){
            if(parsed.at!=exitAt||parsed.generation!=generation||parsed.reason!=reason)continue;
            if(completedKernelCycle(entry,parsed,earlyWindowMs))return true;
            // Only the pending timeout consumer can use a short internal
            // entry to stop its own retry. It supplies no human wake proof.
            const auto& original=exits_.front(); // Retains conflicting duplicates, unlike the high-water copy.
            return retryEntryWindowMs&&entry.reason==3&&entry.at-requestAt<=retryEntryWindowMs*10000&&
                original.at==exitAt&&original.generation==generation&&original.reason==reason&&
                !original.conflictingOriginal&&!original.continuing&&original.sessionEnded&&
                compatibleKernelIdentity(original.identity,entry.identity)&&
                compatibleKernelIdentity(original.identity,parsed.identity)&&
                shortFinalSleepAccounting(entry,parsed,earlyWindowMs);
        }
        return false;
    }
    // The 506 for the next button can reach the window before the previous
    // 507. Only an adjacent, completed internal cycle can retire its marker.
    std::uint64_t completedTimeoutBeforeButton(std::uint64_t requestAt,std::uint64_t buttonAt,
            std::uint64_t generation,std::uint64_t earlyWindowMs,std::uint64_t retryEntryWindowMs) const noexcept {
        if(!requestAt||!buttonAt||!generation||!retryEntryWindowMs)return 0;
        std::lock_guard lock(mutex_);
        const auto& button=entries_[0];
        const auto& entry=entries_[1];
        const auto& exit=exits_[0];
        if(button.at!=buttonAt||button.reason!=1||button.generation!=generation||button.conflictingOriginal||
           entry.reason!=3||entry.generation!=generation||entry.conflictingOriginal||entry.at<requestAt||
           entry.at-requestAt>retryEntryWindowMs*10000||entry.at>=exit.at||exit.at>=buttonAt||
           exit.generation!=generation||exit.reason<0||exit.reason==1||exit.reason==20||
           !exit.sessionEnded||exit.continuing||exit.conflictingOriginal||
           exits_[1].at>=entry.at||unknownBoundaryGeneration_>=generation||
           latestUnclassifiedClassicResume_.at>=entry.at||latestUnclassifiedExit_.at>=entry.at||
           !compatibleKernelIdentity(entry.identity,exit.identity)||
           !sameKnownKernelId(button.identity.boot,entry.identity.boot)||
           !sameKnownKernelId(button.identity.boot,exit.identity.boot))return 0;
        for(const auto& parsed:completedExits_){
            if(parsed.at!=exit.at||parsed.generation!=generation||parsed.reason!=exit.reason)continue;
            if(!parsed.sleepUs||parsed.sleepUs>parsed.sessionUs||!parsed.sessionEnded||parsed.conflictingOriginal||
               !compatibleKernelIdentity(parsed.identity,exit.identity)||
               !compatibleKernelIdentity(parsed.identity,entry.identity))return 0;
            return completedKernelCycle(entry,parsed,earlyWindowMs)||
                shortFinalSleepAccounting(entry,parsed,earlyWindowMs)?exit.at:0;
        }
        return 0;
    }
    struct DisplayCycle { KernelCycleSample entry,exit; bool continuedOriginal=false; };
    DisplayCycle displayCycle(std::uint64_t original,std::uint64_t offGeneration,std::uint64_t generation,
                              std::uint64_t entryWindowMs,std::uint64_t boundarySlack100ns) const noexcept {
        std::lock_guard lock(mutex_);
        // An unclassified 507 can supersede evidence; it cannot confirm relight.
        DisplayCycle out{entries_.front(),newer(latestUnclassifiedExit_,latestExit_)?latestUnclassifiedExit_:latestExit_};
        if(!offGeneration||generation<offGeneration||generation-offGeneration!=2||
           !original||out.entry.at<=original||out.entry.generation<offGeneration||
           out.entry.generation>generation||!out.exit.sessionEnded||out.exit.generation<out.entry.generation||
           out.exit.at<=out.entry.at)return out;
        const auto successor=out.entry.at;
        for(const auto& exit:continuingExits_){
            if(exit.at>=successor||successor-exit.at>boundarySlack100ns||
               exit.generation<offGeneration||exit.generation>out.entry.generation)continue;
            for(const auto& entry:entries_){
                if(entry.at>exit.at)continue;
                if(entry.at==original&&(entry.reason==1||entry.reason==3)&&
                   entry.generation>=offGeneration&&entry.generation<=exit.generation&&
                   enteredKernelCycle(entry,exit,entryWindowMs)){
                    out.continuedOriginal=true;return out;
                }
                break;
            }
        }
        return out;
    }
    bool entered(std::uint64_t original,std::uint64_t generation,std::uint64_t earlyWindowMs) const noexcept {
        if(!original||!generation)return false;
        std::lock_guard lock(mutex_);
        for(const auto* samples:{&completedExits_,&continuingExits_})for(const auto& exit:*samples){
            if(!exit.sessionUs||exit.generation>generation||generation-exit.generation>1)continue;
            bool skippedSuccessor=false;
            for(const auto& entry:entries_){
                if(entry.at>exit.at)continue;
                // A continuing brief segment can close at the exact instant its successor opens.
                // Its accounting can veto a retry of the predecessor, never prove the successor.
                if(!skippedSuccessor&&entry.at==exit.at&&exit.continuing&&
                   exit.reason==briefSleepSegmentReason&&entry.reason==exit.reason&&entry.generation==exit.generation){
                    skippedSuccessor=true;
                    continue;
                }
                // Even an entry from another generation is a barrier. Never
                // search past it for a numerically convenient duration match.
                if(entry.at==original&&entry.reason>=0&&entry.generation<=exit.generation&&generation-entry.generation<=1&&
                   (enteredKernelCycle(entry,exit,earlyWindowMs)||shortFinalSleepVeto(entry,exit,earlyWindowMs)))return true;
                break;
            }
        }
        return false;
    }
};
}
