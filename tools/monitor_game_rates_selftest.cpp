#include "../native/monitor_game_rates.h"
#include <cassert>
#include <cstdio>
int main(){
    struct Hw {
        double fps,displayedFps,fps1,displayedFps1;
        double displayedLowAtPresented=-1,presentedLowAtDisplayed=-1;
        bool fps1Exact=true;
    };
    int checks=0;
    auto check=[&](Hw hw,bool p,bool d,double avg,double low){
        const auto r=ymcc::monitorframe::gameRates(hw,p,d);
        if(r.avg!=avg||r.low!=low)throw "game-only control rate mismatch";
        ++checks;
    };
    check({90,60,32,49},true,true,90,49);
    check({50,85,46,28},true,true,85,46);
    check({60,60,0,0},true,true,60,0);
    check({60,240,42,220,48},true,false,60,48);
    check({240,60,220,42,-1,48},false,true,60,48);
    check({240,210,200,180},false,false,-1,-1);
    check({51,-1,40,-1,-1,-1,false},true,false,51,-1);
    check({-1,54,-1,39},false,true,54,39);
    check({78,-1,-1,-1},true,false,78,-1);
    std::printf("game control rates: %d PASS\n",checks);
}
