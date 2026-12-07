#include "log_snapshot_state.h"
#include "win5_guide_observation_budget.h"
#include "win5_guide_read_epoch_evidence.h"
#include <fstream>
#include <iostream>

using Json = ymcc::logging::SnapshotJson;

int main(int argc, char** argv) {
    if (argc == 2) {
        const std::string_view mode=argv[1];
        if(mode!="--baseline"&&mode!="--current"&&mode!="--timing"&&mode!="--known")return 2;
        for(std::string line;std::getline(std::cin,line);){
            auto row=Json::parse(line);
            ymcc::logging::compactWin5GuideIdleSlots(row);
            if(mode!="--baseline")ymcc::logging::compactWin5GuideDisconnectedSlots(row);
            if(mode=="--known")ymcc::logging::compactWin5GuideKnownSlots(row);
            if(mode=="--timing"||mode=="--known")ymcc::logging::compactWin5GuideReadWindow(row);
            std::cout << row.dump() << '\n';
        }
        std::cout.flush();
        return std::cin.eof() && std::cout ? 0 : 2;
    }
    if (argc == 3) {
        std::ifstream in(argv[1], std::ios::binary);
        std::ofstream out(argv[2], std::ios::binary);
        if (!in || !out) return 2;
        for (std::string line; std::getline(in, line);) {
            auto row = Json::parse(line);
            ymcc::logging::compactWin5GuideSlotDefaults(row);
            ymcc::logging::compactWin5GuideSlotPaths(row);
            ymcc::logging::compactWin5GuideIdleSlots(row);
            out << row.dump() << '\n';
        }
        out.flush();
        return in.eof() && out ? 0 : 2;
    }
    const Json sample = {{"canonicalPacket",nullptr},{"canonicalRc",nullptr},
        {"ordinalEventCount",nullptr},{"ordinalGuideDown",nullptr},{"ordinalRc",nullptr},
        {"sampledBitEdge",nullptr},{"slotPhysicalPath",nullptr},{"admitted",false},
        {"classifiedVirtual",false},{"identityUnknown",false},{"slotIdentityResolvedEpoch",0}};
    auto base = Json{{"schema",1},{"slots",Json::array()}};
    for (int i=0;i<4;++i) { auto row=sample; row["slot"]=i; base["slots"].push_back(std::move(row)); }
    base["slots"][1]["admitted"]=true;
    base["slots"][1]["sampledBitEdge"]="down";
    base["slots"][2]["canonicalRc"]=0;
    base["slots"][2]["slotIdentityResolvedEpoch"]=0.0;
    auto packed=base;
    const auto compact=ymcc::logging::compactWin5GuideSlotDefaults;
    compact(packed);
    const Json expected={{"schema",1},{"slotDefaultsV1",1},{"slots",Json::array({
        {{"slot",0}},{{"slot",1},{"admitted",true},{"sampledBitEdge","down"}},
        {{"slot",2},{"canonicalRc",0},{"slotIdentityResolvedEpoch",0.0}},{{"slot",3}}})}};
    if(packed.dump()!=expected.dump())return 3;
    compact(packed);
    if(packed.dump()!=expected.dump())return 4;
    for(int i=0;i<4;++i){
        auto invalid=base;
        if(i==0)invalid["slots"][3].erase("canonicalRc");
        if(i==1)invalid["slots"][3]["slot"]=2;
        if(i==2)invalid["schema"]=true;
        if(i==3)invalid["slotDefaultsV1"]=2;
        const auto before=invalid.dump();compact(invalid);if(invalid.dump()!=before)return 5+i;
    }
    const auto compactPaths=ymcc::logging::compactWin5GuideSlotPaths;
    packed["selectedPhysicalCache"]={{"xusbPath","exact-cached-device-path"}};
    packed["slots"][0]["slotPhysicalPath"]="exact-cached-device-path";
    packed["slots"][1]["slotPhysicalPath"]="a-different-device-path";
    packed["slots"][3]["slotPhysicalPath"]="exact-cached-device-path";
    auto pathsExpected=packed;
    pathsExpected["slotPathFromCacheV1"]=9;
    pathsExpected["slots"][0].erase("slotPhysicalPath");
    pathsExpected["slots"][3].erase("slotPhysicalPath");
    for(int i=0;i<4;++i){
        auto invalid=packed;
        if(i==0)invalid["selectedPhysicalCache"]["xusbPath"]="";
        if(i==1)invalid["slots"][3]["slot"]=2;
        if(i==2)invalid.erase("slotDefaultsV1");
        if(i==3)invalid["slotPathFromCacheV1"]=16;
        const auto before=invalid.dump();compactPaths(invalid);if(invalid.dump()!=before)return 9+i;
    }
    compactPaths(packed);
    if(packed.dump()!=pathsExpected.dump())return 13;
    compactPaths(packed);
    if(packed.dump()!=pathsExpected.dump())return 14;
    const auto compactIdle=ymcc::logging::compactWin5GuideIdleSlots;
    auto idle=pathsExpected;
    idle["slots"][0].update(Json{{"status","not-polled"},{"slotEpisode",0}});
    idle["slots"][2]={{"slot",2},{"status","not-polled"},{"slotEpisode",0}};
    idle["slots"][3].update(Json{{"status","not-polled"},{"slotEpisode",0.0}});
    auto idleExpected=idle;
    idleExpected["idleSlotMaskV1"]=4;
    idleExpected["slots"][2]={{"slot",2}};
    compactIdle(idle);
    if(idle.dump()!=idleExpected.dump())return 15;
    compactIdle(idle);
    if(idle.dump()!=idleExpected.dump())return 16;
    auto invalid=pathsExpected;
    invalid["slotPathFromCacheV1"]=true;
    invalid["slots"][2]={{"slot",2},{"status","not-polled"},{"slotEpisode",0}};
    const auto before=invalid.dump();
    compactIdle(invalid);
    if(invalid.dump()!=before)return 17;
    const auto compactDisconnected=ymcc::logging::compactWin5GuideDisconnectedSlots;
    auto failures=idleExpected;
    failures["slots"][0].update(Json{{"status","canonical-failed"},{"canonicalRc",1167},{"slotEpisode",44}});
    failures["slots"][1].update(Json{{"status","canonical-failed"},{"canonicalRc",5}});
    failures["slots"][3].update(Json{{"status","canonical-failed"},{"canonicalRc",1167.0}});
    auto wanted=failures;
    wanted["canonicalDisconnectedMaskV1"]=1;
    wanted["slots"][0].erase("status"); wanted["slots"][0].erase("canonicalRc");
    compactDisconnected(failures);
    if(failures.dump()!=wanted.dump())return 31;
    compactDisconnected(failures);
    if(failures.dump()!=wanted.dump())return 32;
    const auto compactKnown=ymcc::logging::compactWin5GuideKnownSlots;
    const Json known={{"schema",1},{"slotDefaultsV1",1},{"slots",Json::array({
        {{"slot",0},{"status","up"},{"canonicalRc",0},{"ordinalRc",0},{"ordinalGuideDown",false}},
        {{"slot",1},{"status","down"},{"canonicalRc",0},{"ordinalRc",0},{"ordinalGuideDown",true},{"sampledBitEdge","down"}},
        {{"slot",2},{"status","up"},{"canonicalRc",0},{"ordinalRc",5},{"ordinalGuideDown",false}},
        {{"slot",3},{"status","down"},{"canonicalRc",0},{"ordinalRc",0},{"ordinalGuideDown",false}}
    })}};
    auto knownPacked=known, knownExpected=known;
    knownExpected["knownSlotMaskV1"]=3;
    for(unsigned i=0;i<2;++i)
        for(const auto* key:{"canonicalRc","ordinalRc","ordinalGuideDown"})knownExpected["slots"][i].erase(key);
    compactKnown(knownPacked);
    if(knownPacked!=knownExpected)return 35;
    compactKnown(knownPacked);
    if(knownPacked!=knownExpected)return 36;
    const auto compactWindow=ymcc::logging::compactWin5GuideReadWindow;
    const Json readWindowFixture={{"schema",1},{"readStartedTick",42},{"observedTick",44},{"readWindowMs",2},
        {"embeddedMenuVerified",false},{"readEpochsStable",false}};
    auto compactRead=readWindowFixture;
    compactWindow(compactRead);
    if(compactRead!=Json{{"schema",1},{"readStartedTick",42},{"observedTick",44},{"readWindowDerivedV1",1},
        {"readEpochsStable",false}})return 33;
    for(const auto& fields:{Json{{"observedTick",41}},Json{{"readWindowMs",1}},Json{{"readWindowMs",2.0}},
            Json{{"readStartedTick",true}},Json{{"embeddedMenuVerified",true}},Json{{"readWindowDerivedV1",1}}}){
        auto rejected=readWindowFixture;rejected.update(fields);
        const auto original=rejected.dump();
        compactWindow(rejected);
        if(rejected.dump()!=original)return 34;
    }
    using Budget=ymcc::logging::Win5GuideObservationBudget;
    using Admission=Budget::Admission;
    Budget budget;
    for(unsigned tick=0;tick<Budget::offersPerWindow;++tick)
        if(budget.observe(tick,true,0)!=Admission::Changed)return 18;
    if(budget.observe(120,true,4)!=Admission::None||budget.observe(121,true,1)!=Admission::None)return 19;
    if(budget.observe(999,false,0)!=Admission::None||budget.pending().rows!=2||budget.pending().sampledEdges!=5)return 20;
    if(budget.observe(1000,false,0)!=Admission::OmissionCatchup||budget.pending().firstTick!=120||budget.pending().lastTick!=121)return 21;
    // A preparation exception not followed by receiptOffered keeps all loss; retry still spends this window's budget.
    if(budget.observe(1001,false,0)!=Admission::OmissionCatchup||budget.pending().rows!=2)return 22;
    budget.receiptOffered();
    if(budget.observe(1002,false,0)!=Admission::None||budget.pending().rows)return 23;
    for(unsigned tick=1003;tick<1021;++tick)
        if(budget.observe(tick,true,0)!=Admission::Changed)return 24;
    if(budget.observe(1021,true,1)!=Admission::None||budget.observe(1999,false,0)!=Admission::None)return 25;
    if(budget.observe(2000,true,1)!=Admission::Changed||budget.pending().rows!=1||budget.pending().sampledEdges!=1)return 26;
    budget.receiptOffered();
    if(budget.observe(6999,false,0)!=Admission::None||budget.observe(7000,false,0)!=Admission::Periodic)return 27;
    budget.reset();
    if(budget.hasOffer()||budget.pending().rows||budget.observe(7001,true,0)!=Admission::Changed)return 28;
    using ymcc::logging::win5GuideReadEpochEvidence;
    const std::array<std::string_view,5> reasons{"power","topology","identity","virtual-intent","virtual-intent-writer-active"};
    for(unsigned fail=0;fail<=reasons.size();++fail){
        std::string order;
        const auto read=[&](unsigned i,unsigned value){order+=static_cast<char>('0'+i);return value+(i==fail);};
        const auto e=win5GuideReadEpochEvidence(10,20,30,40,[&]{return read(0,10);},[&]{return read(1,20);},
            [&]{return read(2,30);},[&]{return read(3,40);},[&]{return read(4,0);});
        const auto tested=std::min(static_cast<std::size_t>(fail+1),reasons.size());
        if(order!=std::string_view("01234").substr(0,tested)||e.stable()!=(fail==reasons.size()))return 29;
        if(!e.stable()&&(e.firstFailedCheck!=reasons[fail]||e.observed!=(fail==4?1:11+10*fail)))return 30;
    }
    std::cout << "Win5 Guide slot encodings passed\n";
    std::cout << "Win5 Guide budget, omission catch-up, retry and reset passed\n";
    std::cout << "Win5 Guide first failed check and exact short-circuit order passed\n";
}
