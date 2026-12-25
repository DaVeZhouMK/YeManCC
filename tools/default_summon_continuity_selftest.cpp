#include "shortcut_window_toggle.h"
#include "input_host_recovery_health.h"
#include <cassert>
#include <iostream>
using namespace ymcc;
using namespace ymcc::input::recoveryHealth;
int main() {
    // RC71L: observed topology churn 9563 -> 9564 -> 9566 inside one press.
    // Intervening canonical samples and physical path proof are simulated.
    for (int mode=0;mode<14;++mode) {
        DefaultSummonHold hold;
        PhysicalSummonPress press;
        Source previous{};
        unsigned count=0;
        for(unsigned i=1;i<=401;++i){
            const unsigned t=1000+(i-1)*8;
            const bool edge=i==16;
            const unsigned topology=mode==1?9563:9563+(i>=30?3:i>=5?1:0);
            Source sample{i,t,t,1,topology,7,true,true,0,Route::XInput,1};
            sample.continuity=nextContinuity(previous,sample,t);
            previous=sample;
            const auto stamp=press.observe(i,t,edge&&mode==3?4:2,edge&&mode==4?8:7,
                edge&&mode==5?2:1,edge&&mode==6?1:0,!(edge&&mode==7));
            if(i==16 || i%4!=1) continue;
            const bool changed=i>=17;
            DefaultSummonHold::Context ctx{1,sample.continuity,1,1,1,
              (mode<=1 || (mode==8&&changed))?0:stamp};
            if(changed){
                if(mode==9)++ctx.rules;
                if(mode==10)++ctx.presentation;
                if(mode==11)++ctx.revision;
                if(mode==12)++ctx.power;
                if(mode==13)hold.cancelWhileHeld();
            }
            hold.update(t,ctx,[&]{assert(t>=1250);++count;return true;});
        }
        assert(count==((mode==1||mode==2)?1:0));
    }
    PhysicalSummonPress p;
    auto a=p.observe(1,1000,1,1,1,0,true);
    auto b=p.observe(3,1010,1,1,1,0,true);
    assert(a&&b&&a!=b&&p.observe(4,2000,1,1,1,0,true)!=b);
    std::cout<<"PASS: original topology churn cancels; same physical chord once; identity, slot, power, release, proof loss, stale, rules and presentation cancel\n";
}
