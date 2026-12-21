#pragma once
#include <algorithm>

namespace ymcc::monitorframe {
// Inputs belong to one HWiNFO poll. A missing family can still have its
// exact (1%) row in the other matched game slot, never in a foreign slot.
struct GameRates { double avg=-1, low=-1; };
template<class Hw>
inline GameRates gameRates(const Hw& hw,bool presentedGame,bool displayedGame){
    if(!presentedGame && !displayedGame)return {};
    const double p=presentedGame?hw.fps:-1;
    const double d=displayedGame?hw.displayedFps:-1;
    const double pl=presentedGame && hw.fps1Exact?hw.fps1:-1;
    const double dl=displayedGame?hw.displayedFps1:-1;
    const double atP=presentedGame?hw.displayedLowAtPresented:-1;
    const double atD=displayedGame?hw.presentedLowAtDisplayed:-1;
    return {(std::max)(p,d),(std::max)((std::max)(pl,dl),(std::max)(atP,atD))};
}
}
