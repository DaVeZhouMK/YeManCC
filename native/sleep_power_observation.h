#pragma once
#include "sleep_power_state.h"
#include <mutex>
#include <utility>
namespace ymcc::sleeppower {
// Delivery tracks progress globally, while each completion belongs to one wake.
class GameWakeCompletion {
    mutable std::mutex mutex_;
    std::uint64_t revision_=0,generation_=0,sleepBoundary_=0,suspendSerial_=0,kernelCutoff_=0;
public:
    void record(std::uint64_t generation,std::uint64_t sleepBoundary,std::uint64_t suspendSerial,
                std::uint64_t kernelCutoff) {
        const std::lock_guard lock(mutex_);
        generation_=generation;
        sleepBoundary_=sleepBoundary;
        suspendSerial_=suspendSerial;
        kernelCutoff_=kernelCutoff;
        ++revision_;
    }
    std::uint64_t revision() const {
        const std::lock_guard lock(mutex_);
        return revision_;
    }
    // Capture the current receipt and the withdrawn sequence under one lock.
    std::pair<std::uint64_t,std::uint64_t> observe(const SharedPowerV1& power,
        std::uint64_t sleepBoundary,std::uint64_t qualifiedEntry) const {
        if(!powerAdmitted(power))return {};
        const std::lock_guard lock(mutex_);
        const bool current=power.generation==generation_ && power.suspendSerial==suspendSerial_ &&
            sleepBoundary==sleepBoundary_ && qualifiedEntry<=kernelCutoff_;
        return current ? std::pair{revision_,std::uint64_t{0}} : std::pair{std::uint64_t{0},revision_};
    }
};
// Coherent observations from the same Native reader; never hardware admission.
inline constexpr bool powerObservationKnown(const SharedPowerV1& value)noexcept{
    return value.size==sizeof(value)&&value.version==1&&value.generation&&value.phase<=3&&(value.flags&kKnown);
}
// Compare the revocation boundary without ordering the publication revisions.
inline constexpr bool samePowerObservationBoundary(const SharedPowerV1& a,const SharedPowerV1& b)noexcept{
    return powerObservationKnown(a)&&b.size==sizeof(b)&&b.version==1&&a.generation==b.generation&&
        a.suspendSerial==b.suspendSerial&&a.observedNotificationSequence==b.observedNotificationSequence&&
        a.phase==b.phase&&a.flags==b.flags;
}
inline constexpr bool samePowerObservation(const SharedPowerV1& captured,const SharedPowerV1& current)noexcept{
    return samePowerObservationBoundary(captured,current)&&current.publicationRevision>=captured.publicationRevision;
}
inline bool capturePowerObservation(Reader read,SharedPowerV1& output)noexcept{
    output=SharedPowerV1{};if(!read)return false;
    try{SharedPowerV1 observed;if(read(&observed,sizeof(observed))!=1||!powerObservationKnown(observed))return false;output=observed;return true;}catch(...){return false;}
}
// A parked collector may have only one notification to consume. Recheck
// UNKNOWN once, never a coherent denial, and never combine the two samples.
inline bool capturePowerOnNotification(Reader read,SharedPowerV1& output) noexcept {
    output=SharedPowerV1{};
    if(!read)return false;
    SharedPowerV1 observed;
    try{
        const auto status=read(&observed,sizeof(observed));
        if(status==0)return capturePower(read,output);
        if(status!=1||!powerAdmitted(observed))return false;
    }catch(...){return false;}
    output=observed;return true;
}
inline bool powerObservationCurrent(Reader read,const SharedPowerV1& captured)noexcept{
    SharedPowerV1 now;return powerObservationKnown(captured)&&capturePowerObservation(read,now)&&samePowerObservation(captured,now);
}
}
