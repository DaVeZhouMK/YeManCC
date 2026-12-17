#define NOMINMAX
#include <windows.h>
#include "monitor_deck_capacity.h"
#include "json.hpp"
#include <fstream>
#include <iostream>
#include <stdexcept>
using namespace ymcc;
using json=nlohmann::json;
static void check(bool value){if(!value)throw std::runtime_error("Deck GPU routing failed");}
static json deckSample(double used,double dedicated,double capacity,double d3d,double core,bool deck=true){
    monitorgpu::Readings rows;
    auto add=[&](std::string name,std::string unit,double value){
        rows.add(5,MonitorFoldedText(name),MonitorFoldedText(unit),value,true,[&](unsigned){
            monitorgpu::Identity key;
            strcpy_s(key.name.data(),key.name.size(),deck?"iGPU [#0]: AMD Radeon Vega":"dGPU [#0]: AMD Radeon");
            return key;
        });
    };
    add("GPU Core Load","%",core);
    add("GPU D3D Usage","%",d3d);
    add("GPU Memory Usage","MB",used);
    add("GPU Memory Allocated","MB",300);
    rows.retainMemoryEvidence([&](unsigned){return monitormemory::D3DMemory{dedicated,119};});
    const auto gpu=rows.best();check(gpu!=nullptr);
    auto memory=rows.memoryFor(gpu);double load=gpu->load;
    check(memory.value.used==dedicated&&load==core);
    deckcapacity::select(*gpu,load,memory.value,memory.source,[&]{return capacity;});
    const auto number=[](double x){return x>=0?json(x):json(nullptr);};
    const auto& m=memory.value;
    return {{"gpuUsagePct",load},{"gpuMemorySource",memory.source},{"gpuMemoryUsedMb",number(m.used)},
        {"gpuMemoryLoadPct",number(m.load)},{"gpuMemoryTotalMb",number(m.total)},{"gpuMemoryAvailableMb",number(m.available)}};
}
int main(int argc,char** argv){
    const auto screenshot=deckSample(254,476,1024,29,0);
    check(screenshot["gpuUsagePct"]==29&&screenshot["gpuMemoryUsedMb"]==254&&screenshot["gpuMemoryLoadPct"]==24.8046875);
    check(deckSample(254,476,-1,29,0)["gpuMemoryLoadPct"].is_null());
    check(deckSample(254,476,128,29,0)["gpuMemoryLoadPct"].is_null());
    check(deckSample(254,476,1024,0,41)["gpuUsagePct"]==0);
    check(deckSample(254,476,1024,-1,41)["gpuUsagePct"]==41);
    check(deckSample(-1,476,1024,29,0)["gpuMemoryUsedMb"]==476);
    const auto other=deckSample(254,476,1024,29,0,false);
    check(other["gpuUsagePct"]==0&&other["gpuMemoryUsedMb"]==476);
    std::cout<<screenshot.dump()<<std::endl;
    if(argc==3){
        std::ifstream input(argv[1]);std::ofstream output(argv[2]);std::string line;unsigned count=0;
        while(std::getline(input,line)){
            auto record=json::parse(line);
            for(double cap:{-1.,1024.,4096.}){
                auto top=record["top"];
                top.update(deckSample(record["raw"],record["dedicated"],cap,-1,top["gpuUsagePct"]));
                output<<top.dump()<<"\n";++count;
            }
        }
        check(count&&output.good());std::cout<<"Replays "<<count<<std::endl;
    }
}
