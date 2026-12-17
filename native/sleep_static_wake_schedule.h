#pragma once
#include <cstdint>
#include <limits>
namespace ymcc::staticwake {
// Only original wake times and the closed-intent fence can cover a 506.
inline constexpr bool kernelEntryCancelsDelay(std::uint64_t entry,std::uint64_t originalButtonWake,
                                               std::uint64_t committedOriginalWake,std::uint64_t closedIntent) noexcept {
    return entry>originalButtonWake && entry>committedOriginalWake && entry>closedIntent;
}
// Discovery collection/observation only: admit one read unit every 16 ms.
// Commit from the actual admission time, never accumulate catch-up credits.
// Check cancellation between bounded waits and before every read.
// Strict readback, writes and restore do not use this pacer.
struct CollectionReadPace {
    using U64=std::uint64_t;
    static constexpr U64 gapMs=16;
    static constexpr U64 waitSliceMs=gapMs;
    U64 next=0,admitted=0,requestedWaitMs=0;
    U64 discoveryReads=0,discoveryWaitMs=0;
    // Separate a pair of costly localized descriptions that can otherwise
    // land in the same one-second CPU peak. Charge only this worker's cycles.
    static constexpr U64 costlyCycles=60000000, recoveryMs=512;
    static constexpr unsigned maxRecoveries=2;
    unsigned recoveries=0;
    void afterDescription(U64 begin,U64 end) noexcept {
        if(end<=begin || end-begin<=costlyCycles || recoveries>=maxRecoveries ||
           next>std::numeric_limits<U64>::max()-recoveryMs)return;
        next+=recoveryMs;
        ++recoveries;
    }
    void reset(){next=0;recoveries=0;admitted=0;requestedWaitMs=0;discoveryReads=0;discoveryWaitMs=0;}
    void finishDiscovery() noexcept {
        discoveryReads=admitted;
        discoveryWaitMs=requestedWaitMs;
    }
    U64 remaining(U64 now) const {return now<next?next-now:0;}
    void admit(U64 now){
        next=now>std::numeric_limits<U64>::max()-gapMs?std::numeric_limits<U64>::max():now+gapMs;
        ++admitted;
    }
    template<class Clock,class Allowed,class Wait>
    bool before(Clock clock,Allowed allowed,Wait sleep) {
        while(allowed()) {
            const auto now=clock(),wait=remaining(now);
            if(!wait) {
                if(!allowed())return false;
                admit(now);
                return true;
            }
            const auto slice=wait<waitSliceMs?wait:waitSliceMs;
            requestedWaitMs+=slice;sleep(slice);
        }
        return false;
    }
};
// One pending event, one scan after 60s. No repeating poll and no callback counting.
struct ScanDelay {
    using U64=std::uint64_t;
    static constexpr U64 delayMs=60000;
    U64 due=0,lastWakeGeneration=0,lastWakeSuspendSerial=0;bool pending=false,startupSeen=false;
    void cancel(){pending=false;due=0;}
    bool arm(U64 now,bool startup,U64 wakeGeneration=0,U64 wakeSuspendSerial=0) {
        if(startup){if(startupSeen)return false;startupSeen=true;}
        else if(wakeGeneration){
            // A new suspend can commit Ready again without changing generation.
            if(wakeGeneration<lastWakeGeneration ||
               (wakeGeneration==lastWakeGeneration&&wakeSuspendSerial<=lastWakeSuspendSerial))return false;
            lastWakeGeneration=wakeGeneration;lastWakeSuspendSerial=wakeSuspendSerial;
        }
        if(now>std::numeric_limits<U64>::max()-delayMs)return false;
        due=now+delayMs;pending=true;return true;
    }
    struct Decision {bool dispatch=false;U64 remaining=0;};
    Decision poll(U64 now,bool enabled,bool awake) {
        if(!pending)return {};
        if(!enabled||!awake){cancel();return {};}
        if(now<due)return {false,due-now};
        cancel();return {true,0};
    }
};
}
