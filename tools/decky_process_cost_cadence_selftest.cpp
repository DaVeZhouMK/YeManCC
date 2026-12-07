#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include "decky_wallpaper_process_cost.h"
#include <cstdio>

int main(){
    ymcc::deckycost::SampleCadence cadence;
    unsigned reads=0;
    const auto sample=[&](ULONGLONG tick,ULONGLONG generation){
        if(!cadence.claim(tick,generation))return false;
        ++reads;
        return true;
    };
    if(!sample(10135812,121595)||sample(10135812,121595)||sample(10135813,121595)||
       sample(10136811,121595)||!sample(10136812,121595)||reads!=2)return 1;
    if(!sample(10136812,121596)||sample(10136813,121596)||reads!=3)return 2;
    cadence.reset();
    if(!sample(0,121596)||sample(0,121596)||!sample(1000,121596)||
       !sample(1,121596)||sample(1,121596)||reads!=6)return 3;
    std::puts("DECKY_PROCESS_COST_CADENCE_OK");
}
