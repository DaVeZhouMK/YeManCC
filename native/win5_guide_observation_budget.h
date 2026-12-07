#pragma once

#include <cstdint>
#include <limits>

namespace ymcc::logging {
// Serial caller, under the existing gamepad read lock. Never queues an input or a log.
class Win5GuideObservationBudget {
    std::uint64_t lastOffer_ = 0, windowStart_ = 0;
    unsigned offers_ = 0;

    static void add(std::uint64_t& value, unsigned amount) noexcept {
        constexpr auto maximum = (std::numeric_limits<std::uint64_t>::max)();
        value = value <= maximum-amount ? value+amount : maximum;
    }
public:
    struct Loss {
        std::uint64_t rows=0, sampledEdges=0, firstTick=0, lastTick=0;
    };
    static constexpr unsigned offersPerWindow=20, windowMs=1000, periodicMs=5000;
    enum class Admission { None, Changed, Periodic, OmissionCatchup };

    const Loss& pending() const noexcept {return loss_;}
    bool hasOffer() const noexcept {return offers_!=0;}
    void reset() noexcept {*this={};}
    void receiptOffered() noexcept {loss_={};}

    Admission observe(std::uint64_t now,bool changed,unsigned sampledEdges) noexcept {
        const bool due=changed||!hasOffer()||now-lastOffer_>=periodicMs;
        if(!due&&!loss_.rows)return Admission::None;
        if(!hasOffer()||now-windowStart_>=windowMs){windowStart_=now;offers_=0;}
        if(offers_==offersPerWindow){
            if(due){
                if(!loss_.rows)loss_.firstTick=now;
                add(loss_.rows,1);add(loss_.sampledEdges,sampledEdges);loss_.lastTick=now;
            }
            return Admission::None;
        }
        ++offers_;lastOffer_=now;
        return changed?Admission::Changed:loss_.rows?Admission::OmissionCatchup:Admission::Periodic;
    }
private:
    Loss loss_{};
};
}
