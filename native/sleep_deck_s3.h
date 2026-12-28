#pragma once
#include <cstdint>

// Consumer only. A Windows interactive resume is not proof of a timer or a
// human. Verify that both clocks describe the same S3 cycle, not its length.
namespace ymcc::deckS3 {
using Tick=std::uint64_t;
inline constexpr Tick graceMs=120000;
// Bit zero is the durable switch. A change or master-off invalidates a
// pending observation even if the switch is turned back on immediately.
inline constexpr Tick publish(Tick previous,bool enabled,bool disabled) noexcept {
    if(bool(previous&1)!=enabled)return previous+1;
    return disabled?previous+2:previous;
}
struct Cycle {
    Tick generation=0,serial=0,notification=0,suspendSequence=0;
    Tick suspendTick=0,suspendTime=0,resumeTick=0,resumeTime=0,original107=0;
    Tick sourceRevision=0,preference=0;
    bool operator==(const Cycle&) const = default;
    bool candidate() const noexcept {
        if(!generation||!serial||!notification||!suspendSequence||notification<=suspendSequence||
           !suspendTick||!suspendTime||resumeTick<=suspendTick||resumeTime<=suspendTime||
           !sourceRevision||original107<=suspendTime||original107>resumeTime)return false;
        const Tick elapsed=resumeTick-suspendTick, wall=(resumeTime-suspendTime)/10000;
        return (elapsed>wall?elapsed-wall:wall-elapsed)<=2000;
    }
    bool quiet(Tick now,std::uint32_t last,Tick pad) const noexcept {
        // LASTINPUTINFO wraps in 49.7 days. An ambiguous or recent value
        // cannot authorize sleep, including input before Ready was published.
        if(!last||resumeTick<3000||now<resumeTick||now-resumeTick>graceMs+5000||pad>=resumeTick-3000)return false;
        const auto age=static_cast<std::uint32_t>(now)-last;
        return age<0x80000000u&&age>now-resumeTick+3000;
    }
};
}
