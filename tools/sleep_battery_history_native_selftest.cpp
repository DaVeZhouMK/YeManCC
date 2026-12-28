#include <windows.h>
#include <atomic>
#include <deque>
#include <mutex>
#include <iostream>
#include "json.hpp"
using json=nlohmann::json;
#include "sleep_drain_budget.h"
#define main MonitorFixtureMain
#include "monitor_battery_source_only_selftest.cpp"
#undef main
#undef SetupDiGetClassDevsW
#undef SetupDiEnumDeviceInterfaces
#undef SetupDiGetDeviceInterfaceDetailW
#undef SetupDiDestroyDeviceInfoList
#undef CreateFileW
#undef CloseHandle
#undef DeviceIoControl
enum class PowerLifecycle {Suspended};
std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Suspended};
std::atomic<HWND> g_wakeGameRecoveryStatusWindow{};
struct Receipt{ULONGLONG sequence=0,fileTime100ns=0;};
struct { Receipt latestActualSuspend(){return {};} Receipt latestResumeBoundary(){return {};} }g_sleepPowerDispatch;
// Deterministic receipts; never open a real Windows battery or suspend.
static ULONGLONG testTick=500000;
static ULONGLONG sgNowFileTime(){return 134428750000000000ULL+testTick*10000;}
static void testUtc(FILETIME* ft){
 const auto t=sgNowFileTime();
 ft->dwHighDateTime=static_cast<DWORD>(t>>32);
 ft->dwLowDateTime=static_cast<DWORD>(t);
}
#define GetTickCount64() testTick
#define GetSystemTimeAsFileTime(out) testUtc(out)
ULONGLONG currentPowerGeneration(){return 1;}
namespace ymcc::powerSource{
struct Snapshot{bool readable=true,batteryKnown=true,hasBattery=true,known=true;int ac=0;ULONGLONG revision=9,observedAt=1;SYSTEM_POWER_STATUS status{0,1,80};};
Snapshot snapshot(){return {};}
}
json recordedFact,recordedSegment;
void sgRecordFact(const char* k,const json& j){if(std::string_view(k)=="sleep-s0-segment-history")recordedSegment=j;recordedFact=j;recordedFact["event"]=k;}
#include "sleep_kernel_cycle.h"
#include "SleepBatteryHistory.h"
static BOOL portDC(SYSTEM_POWER_STATUS* p){
 *p=SYSTEM_POWER_STATUS{0,1,80};
 return TRUE;
}
#define GetSystemPowerStatus portDC
static ULONGLONG fakeWaitMs=0;
#define GetSystemTimePreciseAsFileTime(out) do { testTick+=1+fakeWaitMs;fakeWaitMs=0;testUtc(out); } while(false)
#include "sleep_pack_reader.h"
#undef GetSystemTimePreciseAsFileTime
#undef GetSystemPowerStatus

// The real reader sees only the owned fake Windows ports compiled above.
static bool checkS0PackWait(){
 using namespace ymcc::sleepdrain;
 fixture::packCount=1;
 for(unsigned mode=0;mode<19;++mode){
  fixture::packs[0]={true,{BATTERY_DISCHARGING,33400,12000,-4000}};
  ymcc::monitorbattery::S0PackWait pump;
  const auto first=pump.prepare(91,5);
  if(!first.usable()||pump.prepare(91,5,50).usable())return false;
  auto ticket=ymcc::sleeprepair::TerminalTicket{1,0,first.utc100ns,1,1};
  Fence f{ticket,91,5,3,first.utc100ns,Execution::StandbyWorker,true,true,true,true,true,true,first.utc100ns};
  if(mode==1)f.path=Execution::S3ThresholdWake;
  if(mode==2)f.confirmedSleep=false;
  if(mode==3)f.ticket.intent+=60000000ULL;
  if(mode==4)f.onBattery=false;
  if(mode==5)f.verifiedPlatform=false;
  auto order=WaitOrder::bind(f,2,29401);
  const auto count=fixture::conditionalReads;
  auto live=[&]{
    if(mode==6&&fixture::conditionalReads!=count)f.transitionFree=false;
    f.now=sgNowFileTime();return f;
  };
  fixture::packs[0].status.Capacity=31000;
  fakeWaitMs=mode==7?0:60000;
  const auto negative=pump.collect(order,live);
  fakeWaitMs=0;
  if(mode>=1&&mode<=6){
   if(negative.order.episode||fixture::conditionalReads!=count+(mode==6?1u:0u))return false;
   continue;
  }
  if(negative.readings.result!=Observation::Below||pump.collect(order,live).order.episode)return false;
  auto ack=negative.readings.second;
  if(mode==8)++ack.capacity;
  if(pump.acknowledge(negative,ack)!=(mode!=7&&mode!=8))return false;
  if(mode>=11){
   using namespace ymcc::sleeppower;
   KernelCycleObservations cycles;
   const auto left=ack.utc100ns+(mode==12?0:100000);
   KernelCycleSample start{first.utc100ns,1,1},split{left,1,55},next{left+100,1,55};
   start.identity.boot=next.identity.boot=split.identity.boot=1;
   start.identity.scenarioV2=split.identity.scenarioV2=42;
   next.identity.scenarioV2=split.identity.exitScenario=45;
   split.continuing=true;split.sleepUs=1000;split.sessionUs=(left-start.at)/10;
   if(mode==13)next.identity.scenarioV2=46;
   if(mode==14)split.reason=next.reason=28;
   cycles.record(506,start);cycles.record(507,split);
   if(mode!=15)cycles.observeSleepExit(split);
   cycles.record(506,next);
   f.activeEntry=order.activeEntry=next.at;
   if(mode==16)++order.sourceRevision;
   if(mode==17)++order.notification;
   if(mode==18)--order.low;
   if(pump.continueAfter(order,left,cycles)!=(mode==11))return false;
   if(pump.continueAfter(order,left,cycles))return false;
   testTick+=100;
  }
  if(mode==9)++order.notification;
  // Exact equality: 33400 - 10% x 40000. Never rebase to 31000.
  fixture::packs[0].status.Capacity=29400;
  if(mode==10)++f.ticket.serial;
  const auto positive=pump.collect(order,live);
  if(!mode||mode==11){
    if(positive.readings.result!=Observation::Reached||positive.readings.second.capacity!=29400||
       pump.collect(order,live).order.episode||fixture::conditionalReads!=count+2)return false;
  }else if(positive.order.episode||fixture::conditionalReads!=count+1)return false;
 }
 return true;
}
static bool checkWorkerDelivery(){
 using namespace ymcc::sleepdrain;
 fixture::packCount=1;
 for(unsigned pct=5;pct<=50;++pct){
  fixture::packs[0]={true,{BATTERY_DISCHARGING,33400,12000,-4000}};
  ymcc::monitorbattery::SleepPackReader reader;
  const auto first=reader.open(7,9);
  Window verification(first,pct);
  const auto low=verification.lowExclusive();
  const auto ticket=ymcc::sleeprepair::TerminalTicket{1,0,first.utc100ns,1,1};
  Fence f{ticket,7,9,15,first.utc100ns,Execution::StandbyWorker,true,true,true,true,true,true,first.utc100ns};
  const auto order=WaitOrder::bind(f,1,low);
  if(!first.usable()||low!=33401-400*pct||!order.matches(f)||WaitOrder::observation(first,low).matches(f))return false;
  auto stale=order;stale.episode=6;
  const auto before=fixture::statusQueries,prior=fixture::conditionalReads;
  if(reader.collect(stale,verification,60000,[]{return true;}).readings.signal.episode||
     fixture::statusQueries!=before||verification.lowExclusive()!=low)return false;
  fixture::packs[0].status.Capacity=low;
  const auto below=reader.collect(order,verification,60000,[]{return true;});
  if(below.readings.result!=Observation::Below||!below.readings.consistent(first,pct)||
     fixture::lastCondition.LowCapacity!=low||fixture::lastCondition.Timeout!=60000||
     fixture::lastCondition.BatteryTag!=first.tag||fixture::lastCondition.PowerState!=BATTERY_DISCHARGING)return false;
  fixture::packs[0].status.Capacity=low-1;
  const auto reached=reader.collect(order,verification,60000,[]{return true;});
  if(!reached.order.matches(f)||!reached.readings.consistent(first,pct)||
     reached.readings.result!=Observation::Reached||reached.readings.second.capacity!=low-1||
     fixture::conditionalReads!=prior+2||fixture::statusQueries!=before+4)return false;
  Window canceled(first,pct);
  const auto after=fixture::statusQueries;
  const auto late=reader.collect(order,canceled,60000,[&]{return fixture::statusQueries==after;});
  if(!late.readings.signal.utc100ns||late.readings.second.episode||late.readings.consistent(first,pct)||
     fixture::statusQueries!=after+1||canceled.lowExclusive())return false;
 }
 return true;
}
int main(int argc,char** argv){
 using namespace sleepBatteryHistory;
 const auto t=sgNowFileTime()-50000000ULL;
 const auto tick=GetTickCount64()-5000;
 const auto run=[&](unsigned i,int mode,bool duplicate,bool repeat){
    const auto at=t+i*1000000ULL;
    const auto cycle=i*2+1;
    recordedFact=nullptr;
    publishPreset(ymcc::sleepdrain::stamp(at-50000,10));
    observe(1,cycle,nullptr,tick+i,at,cycle);
    publishPreset(ymcc::sleepdrain::stamp(at+1000,25));
    if(duplicate)confirmedRepeat(cycle,cycle,at+100000);
    if(repeat){observe(1,cycle+1,nullptr,tick+i+1,at+100000,cycle+1);repeatedSuspend(at,at+100000);}
    classicWake(at+(duplicate||repeat?100000:0),at+200000,mode,0);
    auto j=snapshot(json::object()).at("points").back();
    if(mode==3&&(!j.contains("classicBudgetPreset")||j.at("classicBudgetPreset")!=10||
       recordedFact.at("classicBudgetStamp")!=j.at("classicBudgetStamp")||recordedFact.at("classicBudgetPreset")!=10||
       recordedFact.at("powerActionAuthorized")!=false||recordedFact.at("thresholdProven")!=false))return false;
    if(mode==4&&(j.contains("classicBudgetPreset")||!recordedFact.is_null()))return false;
    observe(2,cycle+(repeat?1:0));return true;
 };
 if(!run(0,3,false,false))return 1;
 if(!run(1,3,true,false))return 2;
 if(!run(2,4,false,false))return 3;
 if(!run(3,3,false,true))return 4;
 for(unsigned i=4;i<=9;i++){
    const auto at=t+i*1000000ULL;
    const auto cycle=i*3+100;
    recordedFact=nullptr;
    publishPreset(i==4?0:ymcc::sleepdrain::stamp(at-50000,10));
    observe(1,cycle,nullptr,tick+i,at,i==5?0:cycle);
    publishPreset(ymcc::sleepdrain::stamp(at+1000,25));
    observe(1,cycle+1,nullptr,tick+i+1,at+100000,i==6?cycle:cycle+1);
    repeatedSuspend(i==7?at+1:at,at+100000);
    if(i==8){
        observe(1,cycle+2,nullptr,tick+i+2,at+200000,cycle+2);
        repeatedSuspend(at+100000,at+200000);
    }
    classicWake(at+(i==8?200000:100000),at+300000,3,0);
    if(i==9)classicWake(at+100000,at+310000,4,0);
    const auto j=snapshot(json::object()).at("points").back();
    if(i==8){
        if(j.at("classicBudgetPreset")!=10||recordedFact.at("entryFileTime100ns")!=std::to_string(at))return 8;
    }else if(j.contains("classicBudgetPreset")||(i!=9&&!recordedFact.is_null()))return int(i+10);
    observe(2,cycle+(i==8?2:1));
 }
 struct Counts{ULONG tag,remaining,full;};
 for(unsigned i=0;i<=12;i++){

    const auto start=GetTickCount64();
    ymcc::powerSource::Snapshot supply{};
    supply.observedAt=start;
    Counts c{1,64725,72324};
    if(i==1)c.tag=0;
    if(i==2)c.remaining=72325;
    if(i==3)c.full=0;
    if(i==4)supply.ac=1;
    if(i==5)supply.observedAt--;
    monitorPack(c,supply,start);
    if(i==6)supply.revision++;
    if(i==7)supply.status.BatteryFlag=4;
    if(i==8)monitorPack(Counts{},supply,start);
    if(i==9)recentPack.utc-=1500000;
    if(i==10)recentPack.started-=6000;
    if(i==11)recentPack.utc+=20000000;
    if(i==12)supply.status.BatteryFlag=255;
    auto pivot=GetTickCount64()+1;
    auto wall=sgNowFileTime()+10000;
    auto first=takeEntryPack(supply,pivot,wall);
    if(i==0&&(first.remaining!=64725||first.full!=72324))return 21;
    if(i!=0&&first.tag)return 21+i;
    if(takeEntryPack(supply,pivot,wall).tag)return 40;
 }
 const auto begin=GetTickCount64();
 ymcc::powerSource::Snapshot supply{};
 supply.observedAt=begin;
 publishPreset(ymcc::sleepdrain::stamp(sgNowFileTime()-100000,10));
 fixture::packCount=1;
 fixture::packs[0]={true,{BATTERY_DISCHARGING,33400,12000,-4000}};
 ymcc::monitorbattery::WindowsBattery worker;
 const auto n=fixture::statusQueries;
 worker.sample(begin,true,false);
 monitorPack(worker.dischargeCounters(),supply,begin);
 testTick+=35;
 auto at=sgNowFileTime();
 observe(1,2000,&supply,GetTickCount64(),at,2000);
 classicWake(at,at+200000,3,0);
 const auto point=snapshot(json::object()).at("points").back();
 if(fixture::statusQueries!=n+1||point.at("preEntryAgeUs")!=35000||point.at("preEntryAgeUs")!=recordedFact.at("preEntryAgeUs")||
    point.at("preEntryMWh")!=33400||point.at("preEntryFullMWh")!=40000||
    recordedFact.at("preEntryMWh")!=point.at("preEntryMWh")||recordedFact.at("thresholdProven")!=false)return 42;
 testTick+=60000;
 observe(2,2000,&supply);
 const auto endPoint=snapshot(json::object()).at("points").back();
 if(endPoint.at("kind")!=2||endPoint.at("cycle")!=2000)return 43;
 if(!checkWorkerDelivery())return 44;
 if(!checkS0PackWait())return 75;
 using namespace fan_history;
 const std::string mid="primary[hc-profile verdict=partial receipts=3 explicitFailure=False unknown=False noneTransported=False detail=operation=oem-restore scope=scope-2 receipts=[CPU:TransportedComplete,GPU:TransportedComplete,Mid:InitiatedFailed/win32=1] explicitFailures=[Mid:InitiatedFailed] unknown=[] transported=2] fallback[skipped-hc-native-path-available] merged=proven-by-scope-receipts";
 const json reply={{"ok",true},{"state",{{"state","Suspended"},{"hardwareWritesObserved",true},
    {"mockZeroHardwareEvidence",false},{"hardwareWritesEnabled",false},
    {"lastControlWriteEvidence","partial-channel-evidence-not-success"},{"oemReleaseActionEvidence",mid}}}};
 if(lastPartial(reply)!=Partial::Mid)return 45;
 for(auto k:{"hardwareWritesObserved","mockZeroHardwareEvidence","hardwareWritesEnabled","state","lastControlWriteEvidence"}){
    auto bad=reply;bad["state"].erase(k);
    if(lastPartial(bad)!=Partial::None)return 46;
 }
 auto duplicate=reply;duplicate["deduplicated"]=true;
 if(lastPartial(duplicate)!=Partial::None)return 47;
 auto unknown=reply;unknown["state"]["oemReleaseActionEvidence"]="partial";
 if(lastPartial(unknown)!=Partial::Unspecified)return 48;
 for(const auto* invalid:{"0","-1","123 receipt=bad","1] extra[scope-1"}){
    auto fake=mid;
    fake.replace(fake.find("scope-2")+6,1,invalid);
    unknown["state"]["oemReleaseActionEvidence"]=fake;
    if(lastPartial(unknown)!=Partial::Unspecified)return 52;
 }
 Journal records;Journal::Close info;
 records.close({1,2,3,4,5,6},100,7,110,false);
 records.notePartial(6,120,Partial::Mid);
 records.notePartial(7,109,Partial::Mid);
 records.read(100,200,&info);
 if(info.partial!=Partial::None)return 49;
 records.notePartial(7,130,lastPartial(reply));
 records.read(100,130,&info);
 if(info.partial!=Partial::None||records.read(100,131,&info)||info.partial!=Partial::Mid)return 50;
 records.notePartial(7,140,Partial::Unspecified);
 records.read(100,200,&info);
 if(info.partial!=Partial::Unspecified)return 51;
 const auto entered=sgNowFileTime()+10000000ULL;
 const Identity fan{12,13,14,15,16,17};
 fan_history::journal.close(fan,entered,81,entered+1210000,true);
 fan_history::journal.notePartial(81,entered+2400000,lastPartial(reply));
 fan_history::journal.returned(fan,entered+3950000);
 const json counters={{"BootId",3ULL},{"ScenarioInstanceIdV2",52ULL},{"DurationInUs",201000000ULL},
    {"ScreenOffDurationInUs",1062000ULL},{"FirstDripsEntryInUs",21130000ULL},
    {"HwDripsResidencyInUs",179000000ULL},{"PowerStateAc",false},
    {"ScreenOffEnergyCapacityAtStart",33400},{"ScreenOffEnergyCapacityAtEnd",33300},
    {"SleepEnergyCapacityAtStart",33300},{"SleepEnergyCapacityAtEnd",29400},
    {"ScreenOffFullEnergyCapacityAtStart",40000},{"ScreenOffFullEnergyCapacityAtEnd",40000},
    {"SleepFullEnergyCapacityAtStart",40000},{"SleepFullEnergyCapacityAtEnd",40000},
    {"BatteryFullChargeCapacityOnExit",40000},{"BatteryRemainingCapacityOnExit",29400}};
 const auto bare=entered-5000000ULL;
 fan_history::unavailableAt.store(bare+68993);
 fan_history::cleanup.note(81,bare+68993,bare+1860273);
 for(int i=0;i<5;++i){
    outcome("entered",bare+2010000000ULL,201000,199938,&counters,false,bare,false,1,1,
            nullptr,i==1?82:81,i==2?0:i==3?bare+1860273:bare+1000000,bare+68993+(i==4));
    const auto& row=recordedSegment.at("accepted");
    if(row.contains("fanCleanupAckUs")!=(i==0)||row.contains("fanResumeNoticeUs")!=(i==0))return 73;
    if(!i&&(row.at("fanCleanupAckUs")!=186027||row.at("fanResumeNoticeUs")!=100000))return 74;
 }
 for(int test=0;test<5;++test){
    const auto edge=bare+68993+(test==1?1:0);
    outcome("entered",bare+2010000000ULL,201000,199938,&counters,false,bare,false,test==3?55:1,1,
            nullptr,test==4?0:81,test==2?edge:0,edge);
    const auto& accepted=recordedSegment.at("accepted");
    if(accepted.contains("fanWriteCloseUs")||accepted.contains("fanWriteReturnUs")||
       accepted.contains("fanMinimumSkip")!=(test==0)||accepted.contains("fanMinimumBoundaryUs")!=(test==0))return 56;
    if(!test&&accepted.at("fanMinimumBoundaryUs")!=6899)return 57;
 }
 outcome("entered",entered+2010000000ULL,201000,199938,&counters,false,entered,false,1,1);
 const auto standby=snapshot(json::object()).at("outcomes").back();
 if(recordedFact.at("event")!="fan-write-return-history"||recordedFact.at("physicalStopConfirmed")!=false||
    recordedFact.at("fanHostLastPartial")!="mid"||standby.at("fanHostLastPartial")!=recordedFact.at("fanHostLastPartial")||
    recordedFact.at("fanHostPartialObservedUs")!=240000||standby.at("fanHostPartialObservedUs")!=recordedFact.at("fanHostPartialObservedUs")||
    standby.at("fanWriteCloseUs")!=recordedFact.at("fanWriteCloseUs")||standby.at("fanWriteReturnUs")!=recordedFact.at("fanWriteReturnUs"))return 53;
 auto expectedSegment=standby;
 // Retry is a snapshot-time overlay, not an accepted 507 counter.
 if(expectedSegment.at("retry")!="none")return 55;
 expectedSegment.erase("retry");
 if(recordedSegment.at("accepted")!=expectedSegment||
    recordedSegment.at("entryFileTime100ns")!=std::to_string(entered)||
    recordedSegment.at("exitFileTime100ns")!=std::to_string(entered+2010000000ULL)||
    recordedSegment.at("powerActionAuthorized")!=false||recordedSegment.at("thresholdProven")!=false||
    recordedSegment.at("accepted").at("budgetPreset")!=10)return 54;
 const auto originalReceipt=recordedSegment;
 json crossedRows=json::array();
 for(unsigned id:{74u,86u}){
  using namespace ymcc::sleeppower;
  KernelCycleObservations::Latest pair{};
  auto& a=pair.entry;auto& b=pair.exit;
  a.at=id==74?134428963915822129ULL:134428972902555279ULL;
  b.at=id==74?134428965730351645ULL:134428972972251692ULL;
  const auto edge=id==74?134428963974006187ULL:134428972939952963ULL;
  a.generation=id==74?56651969:56651972;b.generation=a.generation+1;
  a.reason=b.reason=1;a.entryAdmission=KernelEntryAdmission::ControlSuspend;b.sessionEnded=true;
  a.identity.boot=1;a.identity.scenarioV2=id;b.identity=a.identity;
  json sample={{"values",{{"SleepEntered",true},{"IsCsSessionInProgressOnExit",false},
     {"BootId",1u},{"ScenarioInstanceIdV2",id},{"DurationInUs",id==74?181454182u:6970510u},
     {"SleepDurationInUs",id==74?175623885u:3214102u}}}};
  auto& v=sample["values"];
  v["ScreenOffDurationInUs"]=id==74?5829242u:3755966u;
  v["DripsResidencyInUs"]=id==74?111815463u:0u;
  v["FirstDripsEntryInUs"]=id==74?69175815u:0u;
  v["HwDripsResidencyInUs"]=id==74?110887358u:0u;
  for(int i=0;i<9;++i){
   auto copy=pair;auto data=sample;
   if(i==1)copy.entry.generation--;
   if(i==2)copy.exit.conflictingOriginal=true;
   if(i==3)data["values"]["ScenarioInstanceIdV2"]=id+1;
   if(i==4)data["values"]["DurationInUs"]=200000000u;
   if(i==5)copy.entry.entryAdmission=KernelEntryAdmission::DisplayOnly;
   if(i==6)copy.exit.reason=20;
   recordedSegment=nullptr;
   completed(data,b.at,false,copy,b.generation,i==7?a.at:edge,i==8?edge:0);
   if(i){if(!recordedSegment.is_null())return 60+i;continue;}
   const auto& row=recordedSegment.at("accepted");
   crossedRows.push_back(row);
   if(row.at("segment")!="1:"+std::to_string(id)||row.contains("budgetPreset")||
      row.at("historyPair")!="506-before-suspend"||recordedSegment.at("powerActionAuthorized")!=false||
      snapshot(json::object()).at("outcomes").back().at("segment")!=row.at("segment"))return 59;
  }
 }
 auto wire=json::array({point,endPoint,originalReceipt.at("accepted")});
 if(argc==2&&std::string_view(argv[1])=="--crossed")wire.push_back(crossedRows);
 std::cout<<wire.dump()<<std::endl;
 std::cout<<"PASS passive absolute counters and 12 rejection paths; one-shot and history/log alignment"<<std::endl;
 std::cout<<"PASS missing preset, missing receipt, stale sequence, millisecond alias, chained retry and S4 correction"<<std::endl;
 std::cout<<"PASS real journal S3 first/duplicate/retry, S4 excluded, logs match"<<std::endl;
}

