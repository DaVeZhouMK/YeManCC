#include "monitor_gpu_memory_evidence.h"
#include "monitor_lossless_output.h"
#ifdef YMCC_TEST_LS_GAME_FRAMES
#include "monitor_rtss_frame.h"
#endif
#include "fixtures/monitor_lossless_window_seam.h"
namespace ymcc::monitorlossless {
static Output fixtureLossless;
static bool useLiveLossless=false;
static std::optional<monitor_lossless_fixture::Change> useSimulatedWin32;
static monitor_lossless_fixture::Readback windowProbe{};
static unsigned simulatedProbes=0;
template<class Current>
static Output targetFindOutput(DWORD pid,std::uint64_t birth,std::uint64_t poll,Current current,const char** evidence=nullptr){
 if(!current())return {};
 if(useSimulatedWin32){
  ++simulatedProbes;
  windowProbe=monitor_lossless_fixture::find(pid,birth,poll,*useSimulatedWin32);
  if(evidence)*evidence=windowProbe.evidence;
  return windowProbe.proof;
 }
 return useLiveLossless?findOutput(pid,birth,poll,current,evidence):pid==2077&&birth==99?fixtureLossless:Output{};
}
}
// Historical before-side projections may still call the original three-argument interface.
namespace ymcc::monitorlossless {
[[maybe_unused]] static Output targetFindOutput(DWORD pid,std::uint64_t birth,std::uint64_t poll) {
 return targetFindOutput(pid,birth,poll,[]{return true;});
}
}
// Compile the actual parser and ordinary worker's hardware-admission branch.
struct TargetGame {std::uint64_t pid=2077,processCreated=99;std::wstring name=L"cyberpunk2077";};
static std::string W2U(const std::wstring& s){return {s.begin(),s.end()};}
static void targetOrdinary(ymcc::monitorframe::Output& frameOutput,const NativeMonitorHw& hw,const TargetGame& game,std::uint64_t nowMs,bool retireDuringProbe=false){
 const auto originalProbes = ymcc::monitorlossless::simulatedProbes;
 [[maybe_unused]] const auto collectionPowerCurrent = [&] {
  return !retireDuringProbe || originalProbes == ymcc::monitorlossless::simulatedProbes;
 };
 [[maybe_unused]] const auto gameNameUtf8 = [&] { return game.pid ? W2U(game.name) : std::string{}; };
 bool hwReadable=true,hwFresh=!hw.producerBehind;
 const bool hwHealthy=monitorHwHealthyVerdict(hwReadable,hw.sharedOk,hw.producerPollTime,hwFresh);
 [[maybe_unused]] const char* losslessWindowEvidence="not-probed";
    const std::optional<ymcc::monitorlossless::Output> controlOutput;
 // TARGET_WORKER_HARDWARE_BRANCH
}
static int liveTarget(DWORD pid){
 using namespace ymcc::monitorlossless;
 useLiveLossless=true;
 HANDLE proc=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);
 FILETIME c{},e{},k{},u{};
 if(!proc)return 2;
 const auto birth=GetProcessTimes(proc,&c,&e,&k,&u)?(std::uint64_t(c.dwHighDateTime)<<32)|c.dwLowDateTime:0;
 CloseHandle(proc);
 if(!birth)return 2;
 TargetGame game{pid,birth,L"ck3"};
 ymcc::monitorframe::Output output;
 for(int i=0;i<25;++i){
  HANDLE map=OpenFileMappingW(FILE_MAP_READ,FALSE,L"Global\\HWiNFO_SENS_SM2");if(!map)return 3;
  auto view=static_cast<const BYTE*>(MapViewOfFile(map,FILE_MAP_READ,0,0,0));CloseHandle(map);if(!view)return 3;
  MEMORY_BASIC_INFORMATION info{};VirtualQuery(view,&info,sizeof info);
  NativeMonitorHw hw;bool unstable=false;
  const bool parsed=monitorParseHWiNFOView(view,info.RegionSize,hw,unstable,false,nullptr,game.name);
  UnmapViewOfFile(view);
  FILETIME nowFt{};GetSystemTimeAsFileTime(&nowFt);
  const auto now=(((std::uint64_t(nowFt.dwHighDateTime)<<32)|nowFt.dwLowDateTime)-116444736000000000ULL)/10000ULL;
  if(parsed&&!unstable)targetOrdinary(output,hw,game,now);
  const auto proof=findOutput(pid,birth,hw.producerPollTime,[]{return true;});
  std::cout<<json{{"now",now},{"parsed",parsed&&!unstable},{"poll",hw.producerPollTime},{"caption",hw.fpsTargetCaption.data()},
   {"lsOutput",proof},{"fps",output.packet(now)}}.dump()<<std::endl;
  Sleep(1000);
 }
 return 0;
}
template<class T>static void targetPut(std::vector<BYTE>& b,size_t at,T value){memcpy(b.data()+at,&value,sizeof(value));}
static std::vector<BYTE> targetBuffer(const char* caption,unsigned sensorSize=268){
 constexpr unsigned count=12,slot=10,offset=48,rowSize=316;
 const unsigned rows=offset+count*sensorSize;std::vector<BYTE>b(rows+3*rowSize);
 targetPut(b,0,0x53695748u);targetPut(b,4,2u);targetPut(b,8,1u);targetPut(b,12,1700000000ULL);
 targetPut(b,20,offset);targetPut(b,24,sensorSize);targetPut(b,28,count);targetPut(b,32,rows);targetPut(b,36,rowSize);targetPut(b,40,3u);targetPut(b,44,3000u);
 memcpy(b.data()+offset+slot*sensorSize+8,"PresentMon",10);
 if(sensorSize>=264)memcpy(b.data()+offset+slot*sensorSize+136,caption,(std::min)(strlen(caption),size_t(127)));
 const char* labels[]={"Framerate Presented (avg)","Framerate Presented (1% low)","Frame Time Presented (avg)"};
 for(unsigned i=0;i<3;++i){const auto at=rows+i*rowSize;targetPut(b,at+4,slot);memcpy(b.data()+at+12,labels[i],strlen(labels[i]));memcpy(b.data()+at+268,i==2?"ms":"FPS",i==2?2:3);targetPut(b,at+284,i==0?120.:i==1?80.:8.3);}
 return b;
}
int main(int argc,char**argv){
 if(argc==3&&std::string_view(argv[1])=="--live")return liveTarget(std::stoul(argv[2]));
 if(argc!=2)return 2;constexpr std::uint64_t now=1700000000000ULL;TargetGame game;json cases=json::array(),unitSamples,clockSamples,mixedSamples;
 auto check=[&](const std::string& name,bool ok){cases.push_back({{"name",name},{"ok",ok}});if(!ok)std::cerr<<name<<'\n';};
 auto parse=[&](std::vector<BYTE>&b,ymcc::monitorparse::Reuse<NativeMonitorHw>* reuse=nullptr,std::wstring_view target={}){NativeMonitorHw hw;bool unstable=false;const bool ok=monitorParseHWiNFOView(b.data(),b.size(),hw,unstable,false,reuse,target);if(!ok||unstable)throw std::runtime_error("valid target fixture rejected");return hw;};
 auto correct=targetBuffer("PresentMon [Cyberpunk2077.exe]");auto hw=parse(correct);
 {
  // The game identity comes from the GPD Mini report. Sensor rows are synthetic.
  TargetGame gal{10648,134422291249762551ULL,L"kanojostep_chs_20200101"};
  constexpr std::uint64_t at=1797755630000ULL;
  constexpr unsigned sensor=48+10*268,row=48+12*268;
  auto b=targetBuffer("PresentMon [KanojoStep_CHS_20200101.exe]");
  targetPut(b,12,at/1000);
  targetPut(b,sensor,0xF0000FF0u);
  const auto replay=[&](){
   auto sample=parse(b,nullptr,gal.name);
   ymcc::monitorframe::Output output;
   output.bind(gal.pid,gal.processCreated,at-10000);
   targetOrdinary(output,sample,gal,at);
   return json(output.packet(at));
  };
  check("GPD long mixed-case executable matches the original game",replay().value("fps",-1)==120);
  const auto label=[&](unsigned i,const char* name){
   auto* field=b.data()+row+i*316+12;
   memset(field,0,128);memcpy(field,name,strlen(name));
  };
  label(0,"Framerate (Displayed)");
  targetPut(b,row+284,23.9);
  const auto shown=replay();
  check("GPD exact PresentMon current Displayed alone reaches the HUD",shown.is_object()&&
    shown["fps"]==23.9&&shown["fpsSource"]=="hwinfo-displayed");
  check("current Displayed never becomes a control average",parse(b,nullptr,gal.name).displayedFps<0);
  label(1,"Framerate Presented (avg)");
  targetPut(b,row+316+284,12.);
  check("a usable Presented average wins over a larger current Displayed",replay().value("fps",-1)==12);
  label(1,"Framerate Displayed (avg)");
  check("a usable Displayed average wins over a larger current Displayed",replay().value("fps",-1)==12);
  targetPut(b,row+316+284,0.);
  const auto zeroAvg=replay();
  check("matching current Displayed survives a zero average",zeroAvg.is_object()&&zeroAvg["fps"]==23.9);
  ymcc::monitorparse::Reuse<NativeMonitorHw> gameCache;
  gameCache.begin(1);gameCache.bindSource(0);
  const auto first=parse(b,&gameCache,gal.name);
  check("same poll cannot transfer current Displayed to another game",
    first.hudDisplayedCurrent==23.9&&parse(b,&gameCache,L"othergame").hudDisplayedCurrent<0);
  ymcc::monitorframe::Output lifetime;lifetime.bind(gal.pid,gal.processCreated,at-10000);
  targetOrdinary(lifetime,first,gal,at);
  targetOrdinary(lifetime,first,gal,at+5999);
  check("a repeated current Displayed does not renew the deadline",!lifetime.packet(at+5999).is_null()&&lifetime.packet(at+6000).is_null());
  label(1,"Unrelated");auto changing=b;
  targetRaceView=&changing;targetRaceOffset=sensor+136;
  NativeMonitorHw sample;bool unstable=false;
  const bool accepted=monitorParseHWiNFOView(changing.data(),changing.size(),sample,unstable,false,nullptr,gal.name);
  targetRaceView=nullptr;
  check("current-only target switches during reading are rejected",!accepted&&unstable);
  using namespace ymcc::monitorpresented;
  check("ordinary export differentiates no rows, foreign rows, zero and sub-one",
    std::string_view(missingRowStatus(true,true,false,TargetMatch::Unknown,-1))=="no-accepted-row"&&
    std::string_view(missingRowStatus(true,true,true,TargetMatch::Foreign,120))=="foreign-target"&&
    std::string_view(missingRowStatus(true,true,true,TargetMatch::Exact,0))=="matched-zero"&&
    std::string_view(missingRowStatus(true,true,true,TargetMatch::Exact,0.5))=="below-display-minimum");
  targetPut(b,sensor,0xF00F5000u);
  check("GPD RTSS mirror does not qualify as current Displayed",replay().is_null());
  targetPut(b,sensor,0xF0000FF0u);
  targetPut(b,row+284,0.);
  check("a static scene without frames does not invent FPS",replay().is_null());
  targetPut(b,row+284,144.);
  memset(b.data()+sensor+136,0,128);
  memcpy(b.data()+sensor+136,"PresentMon [dwm.exe]",sizeof("PresentMon [dwm.exe]"));
  check("GPD desktop compositor current Displayed is never attributed to the game",replay().is_null());
 }
 {
  constexpr std::uint64_t poll=1797567640ULL,at=poll*1000,end=at+6000;
  ymcc::monitorframe::Output held;
  held.bind(14576,134420359713837757ULL,at-10000);
  held.hardware(poll,59.8,56.8,70,12,"fixture",at,16.7,3000);
  held.frameTargetUnconfirmed(poll+3,true);
  held.hardwareMetrics(poll+3,74,13,"fixture",at+3451,3000);
  for(auto elapsed:{3451,4457,5464,5999}){
   auto packet=held.packet(at+elapsed);
   check("Win5 foreign pair preserves both deadlines "+std::to_string(elapsed),packet.is_object()&&
     packet["fps"]==59.8&&packet["fps1"]==56.8&&packet["fpsObservedAt"]==at&&
     packet["fps1ObservedAt"]==at&&packet["fpsValidUntil"]==end&&packet["fps1ValidUntil"]==end);
  }
  check("Win5 foreign pair expires exactly at deadline",held.packet(end).is_null()&&held.packet(end+1).is_null());
  held.hardware(poll+6,42.7,5.4,70,12,"fixture",end+472,16.7,3000);
  auto current=held.packet(end+472);
  check("Win5 fresh pair follows expired foreign interval",current.is_object()&&
     current["fps"]==42.7&&current["fps1"]==5.4&&current["fpsObservedAt"]==end);
 }
 {
  // Win5 8080, seq 7..10. Binding at the first active sample is modeled.
  constexpr std::uint64_t birth=134420359713837757ULL,poll=1797566545ULL,firstAt=1797566546581ULL;
  ymcc::monitorframe::Output selected,earlier;
  selected.bind(14576,birth,firstAt);
  earlier.bind(14576,birth,poll*1000-1);
  for(auto at:{firstAt,std::uint64_t{1797566547587ULL},std::uint64_t{1797566548604ULL}}){
   selected.bind(14576,birth,at);
   selected.hardware(poll,60,58.5,70,12,"fixture",at,16.7,3000,false,true);
   check("late binding excludes old poll "+std::to_string(at),selected.packet(at).is_null());
  }
  earlier.hardware(poll,60,58.5,70,12,"fixture",firstAt,16.7,3000,false,true);
  check("earlier binding admits the same poll",earlier.packet(firstAt).is_object());
  constexpr std::uint64_t next=1797566549614ULL;
  selected.hardware(poll+4,60,58.5,70,12,"fixture",next,16.7,3000,false,true);
  auto packet=selected.packet(next);
  check("next observation publishes independent FPS and Low sources",packet.is_object()&&
    packet["fpsSource"]=="hwinfo-presented"&&packet["fps1Source"]=="hwinfo-displayed-1percent-low"&&
    packet["fps"]==60&&packet["fps1"]==58.5&&packet["fpsObservedAt"]==(poll+4)*1000&&
    packet["fps1ObservedAt"]==packet["fpsObservedAt"]);
 }
#ifdef YMCC_CHECK_LIVE_BACKGROUND
 {
  using namespace ymcc::monitorpresented;
  unsigned polls=0,rejected=0,positive=0,controls=0;
  std::uint64_t last=0;
  bool clean=true;
  for(unsigned i=0;i<7;++i){
   if(i)Sleep(1000);
   HANDLE map=OpenFileMappingW(FILE_MAP_READ,FALSE,L"Global\\HWiNFO_SENS_SM2");
   if(!map)break;
   const auto view=static_cast<const BYTE*>(MapViewOfFile(map,FILE_MAP_READ,0,0,0));
   CloseHandle(map);
   if(!view)break;
   MEMORY_BASIC_INFORMATION info{};
   NativeMonitorHw live;
   bool unstable=false;
   const bool read=VirtualQuery(view,&info,sizeof info)&&monitorParseHWiNFOView(view,info.RegionSize,live,unstable,false,nullptr,L"",false);
   UnmapViewOfFile(view);
   if(!read||unstable||!live.sharedOk||live.producerPollTime<=last)continue;
   FILETIME stamp{};
   GetSystemTimeAsFileTime(&stamp);
   const auto at=(((std::uint64_t(stamp.dwHighDateTime)<<32)|stamp.dwLowDateTime)-116444736000000000ULL)/10000ULL;
   if(live.producerPollTime*1000ULL>at||at-live.producerPollTime*1000ULL>=monitorFreshnessThresholdMs(live.producerPeriodMs))continue;
   ++polls;
   last=live.producerPollTime;
   if(live.fps<1&&live.displayedFps<1)continue;
   // Positive control uses the same live rows with only the captions simulated.
   // Never change the read-only mapping or publish to the installed application.
   if(live.fps>=1&&live.displayedFps>=1&&live.fpsSensorIndex==live.displayedSensorIndex){
    auto control=live;
    constexpr char label[]="PresentMon [METAPHOR.exe]";
    memcpy(control.fpsTargetCaption.data(),label,sizeof(label));
    memcpy(control.displayedTargetCaption.data(),label,sizeof(label));
    TargetGame simulated{1,99,L"metaphor"};
    ymcc::monitorframe::Output output;
    output.bind(simulated.pid,simulated.processCreated,at-10000);
    targetOrdinary(output,control,simulated,at);
    const auto packet=output.packet(at);
    ++controls;
    const auto expected=std::round((std::max)(live.fps,live.displayedFps)*10)/10;
    if(packet.is_object()&&packet["fps"]==expected&&packet["fpsObservedAt"]==last*1000ULL)++positive;
   }
   for(auto name:{L"metaphor",L"javaw",L"kanojostep_chs_20200101"}){
    if((live.fps>=1&&match(live.fpsTargetCaption.data(),name)!=TargetMatch::Foreign)||
       (live.displayedFps>=1&&match(live.displayedTargetCaption.data(),name)!=TargetMatch::Foreign))continue;
    TargetGame simulated{1,99,name};
    ymcc::monitorframe::Output output;
    output.bind(simulated.pid,simulated.processCreated,at-10000);
    if(!output.acceptsHardwarePoll(last,at))continue;
    targetOrdinary(output,live,simulated,at);
    clean=clean&&output.packetTextView(at).empty();
    ++rejected;
   }
  }
  check("live HW foreign averages leave simulated game output empty",clean&&polls>=2&&rejected>=4);
  cases.back()["livePolls"]=polls;
  cases.back()["foreignGamePairs"]=rejected;
  check("live HW averages with simulated matching caption reach output at original observation time",positive==controls&&controls>=2);
  cases.back()["matchedControlPolls"]=positive;
 }
#endif
 {
  TargetGame metaphor{17400,134418976254807334ULL,L"metaphor"};
  auto table=targetBuffer("PresentMon [METAPHOR.exe]");
  constexpr std::uint64_t at=1797424400000ULL;
  targetPut(table,12,at/1000);
  ymcc::monitorframe::Output session;
  session.bind(metaphor.pid,metaphor.processCreated,at-3000);
  targetOrdinary(session,parse(table,nullptr,metaphor.name),metaphor,at);
  const auto packet=session.packet(at);
  check("RC71L METAPHOR uppercase caption reaches the elected PID",packet.is_object()&&packet["pid"]==17400&&packet["fps"]==120);
  cases.back()["rc71lWire"]=std::string(session.packetTextView(at));
  targetPut(table,12,at/1000+3);
  targetOrdinary(session,parse(table,nullptr,metaphor.name),metaphor,at+3000);
  cases.back()["nextWire"]=std::string(session.packetTextView(at+3000));
 }
 {
  // RC71L 2026-12-16: real Steam image and successive PIDs, synthetic readings.
  const auto spire=LR"(c:\program files (x86)\steam\steamapps\common\slaythespire\jre\bin\javaw.exe)";
  std::wstring image=spire;
  DWORD pid=11984;
  unsigned queries=0;
  auto identify=[&](DWORD id,std::wstring* path,ULONGLONG* birth){
   ++queries;*path=image;*birth=id+100;return true;
  };
  auto qualify=[&](TargetGame& g,const NativeMonitorHw& h){
   return ymcc::monitorpresented::bindSpireDisplay(g,h.fpsTargetCaption.data(),h.displayedTargetCaption.data(),
     [&]{return pid;},identify);
  };
  auto table=targetBuffer("PresentMon [javaw.exe]");
  auto sample=parse(table);
  TargetGame empty{0,0,L""};
  check("no process lookup for elected game or unrelated HW caption",!qualify(game,sample)&&!qualify(empty,hw)&&queries==0);
  image=LR"(C:\Program Files\Java\jre\bin\javaw.exe)";
  check("unrelated Java runtime remains excluded",!qualify(empty,sample)&&!empty.pid);
  image=spire;
  unsigned reads=0;
  check("foreground changes during identity read reject Java",!ymcc::monitorpresented::bindSpireDisplay(empty,
      "", "PresentMon [javaw.exe]",[&]{return ++reads==1?pid:2896u;},identify)&&!empty.pid);
  ymcc::monitorframe::Output session;
  unsigned elapsed=0;
  for(DWORD launch:{11984u,2896u}){
   pid=launch;
   TargetGame current=empty;
   check("Steam bundled javaw binds for display "+std::to_string(pid),qualify(current,sample)&&current.pid==pid&&current.processCreated==pid+100);
   session.bind(current.pid,current.processCreated,now+elapsed);
   check("new JVM starts without predecessor frames",session.packet(now+elapsed).is_null());
   elapsed+=3000;
   targetPut(table,12,1700000000ULL+elapsed/1000);
   sample=parse(table);
   targetOrdinary(session,sample,current,now+elapsed);
   const auto packet=session.packet(now+elapsed);
   check("matching HW FPS reaches restarted JVM "+std::to_string(pid),packet.is_object()&&packet["fps"]==120&&packet["pid"]==pid);
   cases.back()["rc71lWire"]=std::string(session.packetTextView(now+elapsed));
   elapsed+=3000;
   targetPut(table,12,1700000000ULL+elapsed/1000);
   targetOrdinary(session,parse(table),current,now+elapsed);
   cases.back()["nextWire"]=std::string(session.packetTextView(now+elapsed));
   auto desktop=targetBuffer("PresentMon [dwm.exe]");
   elapsed+=3000;
   targetPut(desktop,12,1700000000ULL+elapsed/1000);
   targetPut(desktop,48+12*268+284,97.);
   const auto diverted=parse(desktop);
   auto bridge=[&](DWORD previous,ULONGLONG birth){
    TargetGame fresh=empty;
    ymcc::monitorpresented::bindSpireDisplay(fresh,diverted.fpsTargetCaption.data(),"",
        [&]{return pid;},identify,previous,birth);
    return fresh;
   };
   auto held=bridge(pid,current.processCreated);
   targetOrdinary(session,diverted,held,now+elapsed);
   const auto kept=session.packet(now+elapsed);
   check("Spire keeps the game average across one DWM poll without renewal",
       kept.is_object()&&kept["fps"]==120&&kept["fpsObservedAt"]==now+elapsed-3000&&
       session.packet(now+elapsed+3000).is_null());
   check("Spire rejects foreground change and PID reuse during diversion",
       !bridge(pid+1,current.processCreated).pid&&!bridge(pid,current.processCreated+1).pid);
   session.bind(0,0,now+elapsed);
  }
 }
 {
  using namespace ymcc::monitorpresented;
  TargetGame bin{14720,99,L"13_sentinels_aegis_rim_real.bin"};
  constexpr char caption[]="PresentMon [13_sentinels_aegis_rim_real.bin]";
  auto rows=targetBuffer(caption);
  auto sample=parse(rows,nullptr,bin.name);
  ymcc::monitorframe::Output output;
  output.bind(bin.pid,bin.processCreated,now-10000);
  targetOrdinary(output,sample,bin,now);
  const auto packet=output.packet(now);
  check("Win5 exact .bin caption publishes game FPS and Low",packet.is_object()&&packet["fps"]==120&&packet["fps1"]==80);
  check("Win5 .bin wire preserves the slow HW period",packet.is_object()&&packet["fpsPollPeriodMs"]==3000&&packet["fps1PollPeriodMs"]==3000);
  const auto binWire=output.packetTextView(now);
  cases.back()["wire"]=std::string(binWire);
  targetPut(rows,12,1700000003ULL);
  const auto next=parse(rows,nullptr,bin.name);
  targetOrdinary(output,next,bin,now+3000);
  cases.back()["nextWire"]=std::string(output.packetTextView(now+3000));
  check("Win5 UTF8 caption accepts .bin and matches case-insensitive leaf",validUtf8Caption(caption)&&
    targetMatches("PresentMon [D:/GAME/13_SENTINELS_AEGIS_RIM_REAL.BIN]",bin.name));
  check("Win5 .bin never aliases launcher, missing extension or another .bin",
    !targetMatches("PresentMon [13_sentinels_aegis_rim_real.exe]",bin.name)&&
    !targetMatches(caption,L"13_sentinels_aegis_rim_real")&&!targetMatches(caption,L"wrong.bin")&&
    !targetMatches(caption,L"13_sentinels_aegis_rim_real.bin.exe")&&!targetMatches("PresentMon [other.bin.exe]",L"other.bin"));
  constexpr char launcher[]="PresentMon [13_sentinels_aegis_rim_real.exe]";
  constexpr unsigned utf8Offset=48+10*392+264;
  auto v2=targetBuffer(launcher,392);
  ymcc::monitorparse::Reuse<NativeMonitorHw> cache;
  cache.begin(1);cache.bindSource(0);
  ymcc::monitorframe::Output live;
  live.bind(bin.pid,bin.processCreated,now-10000);
  const auto publish=[&](const char* legacy,const char* utf8,unsigned delta){
   std::memcpy(v2.data()+utf8Offset-128,legacy,strlen(legacy)+1);
   std::memcpy(v2.data()+utf8Offset,utf8,strlen(utf8)+1);
   const auto data=parse(v2,&cache,bin.name);
   targetOrdinary(live,data,bin,now+delta);
   return live.packet(now+delta);
  };
  const auto fromBin=publish(launcher,caption,0);
  check("Win5 v2 UTF8 bin takes priority over legacy launcher",fromBin.is_object()&&fromBin["fps"]==120&&fromBin["fps1"]==80);
  check("Win5 v2 UTF8 launcher immediately withdraws cached bin FPS despite matching ANSI",publish(caption,launcher,100).is_null());
  check("Win5 v2 cached launcher stays ineligible",publish(caption,launcher,200).is_null());
  targetPut(v2,12,1700000003ULL);
  targetPut(v2,48+12*392+284,66.);
  const auto back=publish(launcher,caption,3000);
  check("Win5 v2 bin resumes with only the new sample",back.is_object()&&back["fps"]==66&&back["frameTimes"].size()==1);
 }
 {
  constexpr size_t readingOffset=48+12*268;
  auto corrected=correct;
  ymcc::monitorparse::Reuse<NativeMonitorHw> reuse;
  auto output=std::make_unique<ymcc::monitorframe::Output>();
  output->bind(game.pid,game.processCreated,now-10000);
  std::uint64_t originalPoll=0;
  double originalLow=0;
  json original;
  {
   const auto warm=parse(corrected,&reuse,game.name);
   check("original PresentMon packet is eligible for saving work",warm.fps==120&&reuse.hasPacket());
   originalPoll=warm.producerPollTime;
   originalLow=warm.fps1;
   targetOrdinary(*output,warm,game,now);
   original=output->packet(now);
  }
  targetClassifiedRows=0;
  targetRaceView=&corrected;
  targetRaceOffset=readingOffset+284;
  targetRaceReading=126.;
  {
   const auto duringRead=parse(corrected,&reuse,game.name);
   check("same-poll FPS correction at the reuse boundary is parsed",!targetRaceView&&duringRead.fps==126.&&
       duringRead.producerPollTime==originalPoll&&duringRead.fps1==originalLow&&targetClassifiedRows==3);
   targetOrdinary(*output,duringRead,game,now+1000);
  }
  const auto revised=output->packet(now+1000);
  check("ordinary FPS output updates the correction without extending the source deadline",original.is_object()&&revised.is_object()&&
      original["fps"]==120.&&revised["fps"]==126.&&original["fpsValidUntil"]==revised["fpsValidUntil"]);
  targetClassifiedRows=0;
  const auto next=parse(corrected,&reuse,game.name);
  check("the corrected packet is reused without classifying rows again",next.fps==126.&&reuse.hasPacket()&&targetClassifiedRows==0);
 }
 {
  constexpr size_t readingOffset=48+12*268;
  constexpr unsigned rowSize=316;
  const auto checkReadingRace=[&](const std::string& name, std::vector<BYTE> frame,
                                  bool enableReuse, bool expectStaging) {
   ymcc::monitorparse::Reuse<NativeMonitorHw> cache;
   auto* reuse=enableReuse?&cache:nullptr;
   const auto original=parse(frame,reuse,game.name);
   check(name+": stable baseline",original.fps==120.&&original.fps1==80.&&
       original.producerPollTime==1700000000ULL&&!cache.hasPacket()&&
       (cache.retainedBytes()>0)==expectStaging);
   targetRaceView=&frame;
   targetRaceOffset=readingOffset+284;
   targetRaceReading=126.;
   NativeMonitorHw duringRead;
   bool unstable=false;
   const bool accepted=monitorParseHWiNFOView(frame.data(),frame.size(),duringRead,unstable,false,reuse,game.name);
   check(name+": same-poll change rejects copied FPS",!accepted&&unstable&&!duringRead.sharedOk&&
       !targetRaceView&&!targetRaceReading&&!cache.hasPacket());
   const auto reread=parse(frame,reuse,game.name);
   check(name+": stable reread publishes the corrected FPS",reread.sharedOk&&reread.fps==126.&&
       reread.fps1==original.fps1&&reread.producerPollTime==original.producerPollTime);
  };
  auto legacy=correct;
  targetPut(legacy,4,1u);
  checkReadingRace("legacy scratch table",std::move(legacy),false,false);
  auto large=correct;
  constexpr auto largeRowCount=static_cast<unsigned>(ymcc::monitorparse::Reuse<NativeMonitorHw>::byteLimit/rowSize+1);
  large.resize(readingOffset+largeRowCount*rowSize);
  targetPut(large,40,largeRowCount);
  checkReadingRace("table beyond the staging limit",std::move(large),true,false);
  auto fast=correct;
  targetPut(fast,44,500u);
  checkReadingRace("500 ms staged table",std::move(fast),true,true);
 }
 check("actual parser retains existing PresentMon process metadata",std::string(hw.fpsTargetCaption.data())=="PresentMon [Cyberpunk2077.exe]");
 ymcc::monitorframe::Output first;first.bind(game.pid,game.processCreated,now-10000);targetOrdinary(first,hw,game,now);
 auto p=first.packet(now);check("correct HW target retains primary FPS and existing PID/birth",p.is_object()&&p["fps"]==120&&p["fpsSource"]=="hwinfo-presented"&&p["pid"]==2077&&p["processCreated"]=="99");
 {
  constexpr unsigned sensor=48+10*268, rows=48+12*268, mirror=0xF00F5000u, presentMon=0xF0000FF0u;
  auto b=targetBuffer("PresentMon [Cyberpunk2077.exe]");
  targetPut(b,sensor,presentMon);
  ymcc::monitorparse::Reuse<NativeMonitorHw> mirrorReuse;mirrorReuse.begin(1);mirrorReuse.bindSource(0);
  auto genuine=parse(b,&mirrorReuse,game.name);
  check("real PresentMon group keeps FPS, Low and frame time",genuine.fps==120&&genuine.fps1==80&&genuine.frametimeMs==8.3);
  targetPut(b,sensor,mirror);
  auto relabelled=parse(b,&mirrorReuse,game.name);
  ymcc::monitorframe::Output output;output.bind(game.pid,game.processCreated,now-10000);
  targetOrdinary(output,relabelled,game,now);
  check("renamed RTSS mirror cannot supply Presented FPS even with a matching caption",output.packet(now).is_null());
  check("same-poll group identity change invalidates cached frame rows",!relabelled.fpsSensor&&relabelled.fps1<0&&relabelled.frametimeMs<0);
  targetPut(b,48+9*268,presentMon);
  targetPut(b,rows+4,9u);
  auto separate=parse(b,&mirrorReuse,game.name);
  check("genuine FPS is not contaminated by mirror Low or frame time",separate.fps==120&&separate.fps1<0&&separate.frametimeMs<0);
  memcpy(b.data()+rows+12,"Framerate Displayed (avg)",sizeof("Framerate Displayed (avg)"));
  targetPut(b,rows+4,10u);
  auto displayMirror=parse(b,&mirrorReuse,game.name);
  ymcc::monitorframe::Output shown;shown.bind(game.pid,game.processCreated,now-10000);
  targetOrdinary(shown,displayMirror,game,now);
  check("renamed RTSS mirror cannot supply the HWiNFO Displayed fallback",displayMirror.displayedSensorIndex==UINT32_MAX&&shown.packet(now).is_null());
  targetPut(b,rows+4,UINT32_MAX);
  check("out-of-table frame row cannot publish without a sensor identity",parse(b).displayedSensorIndex==UINT32_MAX);
  targetPut(b,rows+4,10u);
  targetPut(b,sensor,presentMon);
  check("restoring the real group recovers Displayed after the same-poll mirror rejection",parse(b,&mirrorReuse,game.name).displayedFps==120);
 }
 {
  using ymcc::monitorlossless::fixtureLossless;
  constexpr unsigned sensor=48+10*268,rows=48+12*268;
  auto b=targetBuffer("PresentMon [LosslessScaling.exe]");targetPut(b,sensor,0xF0000FF0u);
  targetPut(b,rows+284,198.2);targetPut(b,rows+316+284,165.3);targetPut(b,rows+632+284,5.1);
  ymcc::monitorframe::Output output;output.bind(game.pid,game.processCreated,now-10000);
  targetOrdinary(output,parse(b,nullptr,game.name),game,now);
  check("Lossless caption alone is not an active render window",output.packet(now).is_null());
  targetOrdinary(output,parse(correct,nullptr,game.name),game,now);
  targetPut(b,12,1700000001ULL);
  fixtureLossless={42,33,98};
  targetOrdinary(output,parse(b,nullptr,game.name),game,now+1000);
  auto ls=output.packet(now+1000);
  check("verified Lossless render HWND publishes separately labeled HW data on the same game PID/birth",ls.is_object()&&ls["fpsSource"]=="hwinfo-lossless-presented"&&ls["fps"]==198.2&&ls["pid"]==game.pid&&ls["processCreated"]=="99");
  check("Lossless statistics use their own matching rows and no previous game curve",ls.is_object()&&ls["fps1"]==165.3&&ls["frametime"]==5.1&&ls["frameTimes"].size()==1);
  auto unchanged=ls;
  targetOrdinary(output,parse(b,nullptr,game.name),game,now+1500);
  check("reading the same Lossless poll does not extend its freshness",output.packet(now+1500)["fpsValidUntil"]==unchanged["fpsValidUntil"]);
  fixtureLossless={};
  targetOrdinary(output,parse(b,nullptr,game.name),game,now+2000);
  check("Lossless render window loss immediately withdraws its cached FPS",output.packet(now+2000).is_null());
  auto original=correct;targetPut(original,12,1700000002ULL);targetPut(original,rows+316+284,-1.);
  targetOrdinary(output,parse(original,nullptr,game.name),game,now+2000);
  auto gameAgain=output.packet(now+2000);
  check("return to game has no retained Lossless low or curve",gameAgain.is_object()&&gameAgain["fpsSource"]=="hwinfo-presented"&&gameAgain["fps1"]==-1&&gameAgain["frameTimes"].size()==1);
  fixtureLossless={42,33,98};
  ymcc::monitorframe::Output wrongGame;TargetGame reusedGame=game;reusedGame.processCreated++;
  targetOrdinary(wrongGame,parse(b,nullptr,game.name),reusedGame,now+2000);
  check("PID reuse without matching game creation time rejects Lossless",wrongGame.packet(now+2000).is_null());
  targetPut(b,sensor,0xF00F5000u);
  ymcc::monitorframe::Output mirror;mirror.bind(game.pid,game.processCreated,now-10000);
  targetOrdinary(mirror,parse(b,nullptr,game.name),game,now+2000);
  check("even a running Lossless instance cannot admit the RTSS mirror",mirror.packet(now+2000).is_null());
  fixtureLossless={};
 }
 {
  using ymcc::monitorlossless::fixtureLossless;
  constexpr unsigned sensor=48+10*268,rows=48+12*268;
  auto ls=targetBuffer("PresentMon [LosslessScaling.exe]");targetPut(ls,sensor,0xF0000FF0u);
  targetPut(ls,rows+284,198.2);targetPut(ls,rows+316+284,165.3);targetPut(ls,rows+632+284,5.1);
  targetPut(ls,12,1700000001ULL);
  ymcc::monitorframe::Output out;out.bind(game.pid,game.processCreated,now-10000);
  auto publish=[&](std::uint64_t delta){targetOrdinary(out,parse(ls,nullptr,game.name),game,now+delta);return out.packet(now+delta);};
  fixtureLossless={42,33,98};const auto first=publish(1000);
  const auto repeated=publish(1500);
  check("stable Lossless proof can reuse poll at its original deadline",first.is_object()&&repeated.is_object()&&
      repeated["fpsSource"]=="hwinfo-lossless-presented"&&first["fpsValidUntil"]==repeated["fpsValidUntil"]);
  fixtureLossless={};check("lost output withdraws the Lossless FPS immediately",publish(1700).is_null());
  fixtureLossless={42,33,98};check("same HWND cannot revive the retired Lossless poll",publish(1900).is_null());
  targetPut(ls,12,1700000002ULL);targetPut(ls,rows+316+284,-1.);
  const auto resumed=publish(2000);
  check("new Lossless poll resumes with a new curve and without retired Low",resumed.is_object()&&
      resumed["fpsSource"]=="hwinfo-lossless-presented"&&resumed["fps1"]==-1&&resumed["frameTimes"].size()==1);
  fixtureLossless={44,33,98};check("replacement Lossless HWND cannot borrow current poll",publish(2300).is_null());
  // Normal game receipts remain independent from the Lossless floor.
  auto direct=correct;targetPut(direct,12,1700000002ULL);
  targetOrdinary(out,parse(direct,nullptr,game.name),game,now+2400);
  const auto gamePacket=out.packet(now+2400);
  check("same-second direct game poll is not blocked by the Lossless floor",gamePacket.is_object()&&gamePacket["fpsSource"]=="hwinfo-presented");
  targetPut(ls,12,1700000003ULL);fixtureLossless={44,33,98};
  const auto replaced=publish(3000);
  check("replacement Lossless HWND can publish a strictly newer poll",replaced.is_object()&&
      replaced["fpsSource"]=="hwinfo-lossless-presented"&&replaced["frameTimes"].size()==1);
  fixtureLossless={};
 }
 {
  using namespace monitor_lossless_fixture;
  using ymcc::monitorlossless::useSimulatedWin32;
  using ymcc::monitorlossless::windowProbe;
  using ymcc::monitorlossless::simulatedProbes;
  constexpr unsigned sensor=48+10*268,rows=48+12*268;
  TargetGame current{gamePid,gameBirth,game.name};
  auto buffer=targetBuffer("PresentMon [LosslessScaling.exe]");targetPut(buffer,sensor,0xF0000FF0u);
  targetPut(buffer,rows+284,198.2);targetPut(buffer,rows+316+284,155.3);targetPut(buffer,rows+632+284,5.1);
  ymcc::monitorframe::Output proof;
  proof.bind(current.pid,current.processCreated,now-10000);
  const auto stamp=[&](unsigned delta){targetPut(buffer,12,1700000000ULL+delta);};
  const auto publish=[&](Change change,unsigned delta){
   useSimulatedWin32=change;
   targetOrdinary(proof,parse(buffer,nullptr,current.name),current,now+delta);
   useSimulatedWin32.reset();
   return proof.packet(now+delta);
  };
  const auto lsPacket=[](const json& row){return row.is_object()&&row["fpsSource"]=="hwinfo-lossless-presented";};
  stamp(1);const auto original=publish(Change::None,1000);
  check("joined stable window proof publishes Lossless FPS and independent source",lsPacket(original)&&original["fps"]==198.2&&
      original["fps1"]==155.3&&original["pid"]==gamePid&&windowProbe.queried&&windowProbe.opens==windowProbe.closes&&windowProbe.proof[0]);
  const auto presentedRowsEnd=buffer.size();
  const auto addLosslessRow=[&](const char* label,double value){
   const auto row=buffer.size();buffer.resize(row+316);
   targetPut(buffer,40u,static_cast<unsigned>((buffer.size()-rows)/316));
   targetPut(buffer,row+4,10u);std::memcpy(buffer.data()+row+12,label,std::strlen(label));
   std::memcpy(buffer.data()+row+268,"FPS",3);targetPut(buffer,row+284,value);
  };
  addLosslessRow("Framerate Displayed (avg)",240.);
  addLosslessRow("Framerate Displayed (1%)",151.);
  const auto displayedWin=publish(Change::None,1000);
  check("joined Lossless takes higher Displayed average and higher Presented 1%",displayedWin["fps"]==240&&
      displayedWin["fpsSource"]=="hwinfo-lossless-displayed"&&displayedWin["fps1"]==155.3&&displayedWin["frametime"]==5.1);
  targetPut(buffer,presentedRowsEnd+284,190.);
  targetPut(buffer,presentedRowsEnd+316+284,177.);
  const auto presentedWin=publish(Change::None,1000);
  check("joined Lossless takes higher Presented average and higher Displayed 1%",lsPacket(presentedWin)&&
      presentedWin["fps"]==198.2&&presentedWin["fps1"]==177&&presentedWin["fps1Source"]=="hwinfo-displayed-1percent-low");
  targetPut(buffer,rows+284,0.);
  const auto displayedOnly=publish(Change::None,1000);
  check("joined Lossless can publish with only Displayed available",displayedOnly["fps"]==190&&displayedOnly["fps1"]==177);
  check("joined Displayed-only Lossless keeps the compositor tag and bound game",
      displayedOnly["fpsSource"]=="hwinfo-lossless-displayed"&&displayedOnly["pid"]==gamePid&&
      displayedOnly["fps1Source"]=="hwinfo-displayed-1percent-low");
  addLosslessRow("Framerate Presented (1%)",182.);
  const auto independent=publish(Change::None,1050);
  check("joined Lossless Displayed average keeps the higher exact Presented Low even with zero Presented average",
      independent["fps"]==190&&independent["fps1"]==182&&independent["fps1Source"]=="hwinfo-presented-1percent-low"&&
      independent["fpsValidUntil"]==displayedOnly["fpsValidUntil"]&&independent["fps1ValidUntil"]==displayedOnly["fps1ValidUntil"]);
  check("a Low correction never renews or appends to previously confirmed frame time history",
      independent["frameTimes"]==presentedWin["frameTimes"]&&independent["frameTimeTs"]==presentedWin["frameTimeTs"]&&
      independent["frameTimeValidUntil"]==presentedWin["frameTimeValidUntil"]);
  {
   ymcc::monitorframe::Output cold;cold.bind(current.pid,current.processCreated,now-10000);
   useSimulatedWin32=Change::None;
   targetOrdinary(cold,parse(buffer,nullptr,current.name),current,now+1050);
   useSimulatedWin32.reset();
   const auto fresh=cold.packet(now+1050);
   check("no initial Presented curve is created from the independent Low",
       fresh["fps1"]==182&&!fresh.contains("frametime")&&!fresh.contains("frameTimes"));
  }
  targetPut(buffer,rows+284,198.2);targetPut(buffer,presentedRowsEnd+284,0.);
  targetPut(buffer,buffer.size()-316+284,83.);
  const auto opposite=publish(Change::None,1100);
  check("joined Lossless Presented average keeps the higher exact Displayed Low on the same poll",
      lsPacket(opposite)&&opposite["fps1"]==177&&opposite["fps1Source"]=="hwinfo-displayed-1percent-low");
  targetPut(buffer,rows+284,0.);targetPut(buffer,presentedRowsEnd+284,190.);
  check("joined unproven Lossless Displayed withdraws FPS",publish(Change::OutputMoved,1200).is_null());
  // Use a fresh Output for the original retirement sequence.
  proof=ymcc::monitorframe::Output{};
  proof.bind(current.pid,current.processCreated,now-10000);
  buffer.resize(presentedRowsEnd);targetPut(buffer,40u,3u);targetPut(buffer,rows+284,198.2);
  (void)publish(Change::None,1000);
  check("joined output moving during process query withdraws cached FPS and text immediately",
      publish(Change::OutputMoved,1200).is_null()&&proof.packetTextView(now+1200).empty()&&windowProbe.queried&&
      windowProbe.opens==windowProbe.closes&&!windowProbe.proof[0]);
  check("joined recovered window still cannot revive the same HWiNFO poll",publish(Change::None,1400).is_null()&&windowProbe.proof[0]);
  stamp(2);targetPut(buffer,rows+316+284,-1.);
  const auto recovered=publish(Change::None,2000);
  check("joined fresh poll reopens with one frame sample and no old Low",lsPacket(recovered)&&recovered["frameTimes"].size()==1&&
      recovered["fps1"]==-1&&recovered["fpsObservedAt"]==now+2000);
  check("joined game PID change during overlay query retires the proof again",publish(Change::GameReused,2200).is_null()&&windowProbe.queried&&
      windowProbe.opens==windowProbe.closes&&!windowProbe.proof[0]);
  auto direct=correct;targetPut(direct,12,1700000002ULL);
  useSimulatedWin32=Change::ForegroundLost;
  const auto beforeDirect=simulatedProbes;
  targetOrdinary(proof,parse(direct,nullptr,current.name),current,now+2400);
  const auto directPacket=proof.packet(now+2400);
  useSimulatedWin32.reset();
  check("joined direct game Presented ignores retired Lossless poll and skips window probe",
      directPacket.is_object()&&directPacket["fpsSource"]=="hwinfo-presented"&&simulatedProbes==beforeDirect);
  stamp(3);const auto reentered=publish(Change::None,3000);
  check("joined Lossless can return after direct game with a new poll",lsPacket(reentered)&&reentered["frameTimes"].size()==1);
  check("joined minimized output invalidates pending publication",publish(Change::OutputMinimized,3100).is_null());
  stamp(2);check("joined stale backwards poll cannot reopen when outside rollback grace",publish(Change::None,3400).is_null());
  const auto rollback=publish(Change::None,2900);
  check("joined plausible producer rollback starts a clean epoch",lsPacket(rollback)&&rollback["fpsObservedAt"]==now+2000&&
      rollback["frameTimes"].size()==1&&rollback["fps1"]==-1);
  stamp(4);check("joined fresh Lossless sample before original game exits",lsPacket(publish(Change::None,4000)));
  check("joined original game exit withdraws FPS despite unchanged window PID",
      publish(Change::GameExited,4100).is_null()&&proof.packetTextView(now+4100).empty()&&windowProbe.queried&&
      !windowProbe.proof[0]&&windowProbe.opens==windowProbe.closes);
  check("joined original game exit cannot revive same poll",publish(Change::None,4200).is_null());
  ymcc::monitorframe::Output retiredPower;
  useSimulatedWin32=Change::None;
  targetOrdinary(retiredPower,parse(buffer,nullptr,current.name),current,now+4300,true);
  useSimulatedWin32.reset();
  check("joined revoked collection cannot publish an otherwise valid window proof",
        windowProbe.proof[0]&&windowProbe.opens==windowProbe.closes&&retiredPower.packet(now+4300).is_null());
 }
 for(const char* other:{"YeManCC.exe","msedgewebview2.exe","steamwebhelper.exe","GameBar.exe","XboxPcApp.exe","dwm.exe","Among Us.exe"}){
  const auto caption=std::string("PresentMon [")+other+"]";auto b=targetBuffer(caption.c_str());auto wrong=parse(b);ymcc::monitorframe::Output o;o.bind(game.pid,game.processCreated,now-10000);targetOrdinary(o,wrong,game,now);
  check(std::string("known foreign process is not relabeled as game: ")+other,o.packet(now).is_null());
 }
 for(const char* caption:{"", "PresentMon", "Custom caption", "PresentMon [CYBERPUNK2077.EXE]"}){
  auto b=targetBuffer(caption);auto legacy=parse(b);ymcc::monitorframe::Output o;o.bind(game.pid,game.processCreated,now-10000);targetOrdinary(o,legacy,game,now);auto q=o.packet(now);
  const bool named = std::string_view(caption)=="PresentMon [CYBERPUNK2077.EXE]";
  check(std::string("fresh Presented requires a matching executable caption: ")+caption,
        named ? q.is_object()&&q["fpsSource"]=="hwinfo-presented" : q.is_null());
 }
 auto shortTable=targetBuffer("",136);
 auto shortHw=parse(shortTable);
 check("legacy short sensor records parse but cannot prove a game FPS binding",
       shortHw.fpsTargetCaption[0]==0&&!ymcc::monitorpresented::targetMatches(shortHw.fpsTargetCaption.data(),game.name));
 {
  auto named=targetBuffer("PresentMon [Cyberpunk2077.exe]");
  auto valid=parse(named,nullptr,game.name);
  auto other=targetBuffer("PresentMon [dwm.exe]");
  auto unnamed=targetBuffer("PresentMon");
  for(auto* replacement:{&other,&unnamed}){
   ymcc::monitorframe::Output output;
   output.bind(game.pid,game.processCreated,now-10000);
   targetOrdinary(output,valid,game,now);
   const auto first=output.packet(now);
   targetPut(*replacement,12,1700000001ULL);
   auto unbound=parse(*replacement,nullptr,game.name);
   unbound.gpuLoad=57;
   unbound.cpuPowerValid=true;
   unbound.packagePower=39.;
   targetOrdinary(output,unbound,game,now+1000);
   const auto retired=output.packet(now+1000);
   const auto serialized=output.packetTextView(now+1000);
   if(replacement==&other){
    check("new single DWM poll retains only the game average",first.is_object()&&retired.is_object()&&
          retired["fps"]==first["fps"]&&retired["fpsObservedAt"]==now&&retired["fpsValidUntil"]==first["fpsValidUntil"]&&
          retired["fps1"]==-1&&!retired.contains("frameTimes")&&json::parse(serialized)==retired);
    ymcc::monitorframe::Output same;
    same.bind(game.pid,game.processCreated,now-10000);
    targetOrdinary(same,valid,game,now);
    auto correction=unbound;
    correction.producerPollTime=valid.producerPollTime;
    targetOrdinary(same,correction,game,now+1000);
    check("same-poll DWM correction retires cached FPS immediately",same.packetTextView(now+1000).empty());
   }else check("unnamed target retires cached FPS before its deadline",first.is_object()&&retired.is_null()&&serialized.empty());
   auto corrected=valid;
   corrected.producerPollTime=1700000001ULL;
   corrected.fps=75.;
   corrected.fps1=-1.;
   targetOrdinary(output,corrected,game,now+1200);
   const auto restored=output.packet(now+1200);
   check(std::string("same-poll matching correction restores FPS without the previous Low or curve: ")+unbound.fpsTargetCaption.data(),
         restored.is_object()&&restored["fps"]==75&&restored["fps1"]==-1&&restored["frameTimes"].size()==1&&
         restored["fpsObservedAt"]==now+1000);
  }
  auto absent=valid;
  absent.fpsSensor=false;
  absent.fpsSensorIndex=UINT32_MAX;
  absent.producerPollTime=1700000001ULL;
  ymcc::monitorframe::Output output;
  output.bind(game.pid,game.processCreated,now-10000);
  targetOrdinary(output,valid,game,now);
  targetOrdinary(output,absent,game,now+1000);
  const auto retained=output.packet(now+1000);
  check("a missing FPS row keeps only the original matching proof deadline",
        retained.is_object()&&retained["fpsObservedAt"]==now&&output.packet(now+6000).is_null());
 }
 ymcc::monitorparse::Reuse<NativeMonitorHw> reuse;reuse.begin(1);reuse.bindSource(0);auto reused=parse(correct,&reuse);auto repeated=parse(correct,&reuse);
 check("unchanged parse reuse retains target metadata",reused.fpsTargetCaption==repeated.fpsTargetCaption);
 const unsigned captionOffset=48+10*268+136;memset(correct.data()+captionOffset,0,128);memcpy(correct.data()+captionOffset,"PresentMon [steamwebhelper.exe]",sizeof("PresentMon [steamwebhelper.exe]")-1);
 auto switched=parse(correct,&reuse);check("caption change under the same poll invalidates parse reuse",std::string(switched.fpsTargetCaption.data())=="PresentMon [steamwebhelper.exe]");
 check("known changed target fails the existing game's binding",!ymcc::monitorpresented::targetMatches(switched.fpsTargetCaption.data(),game.name));
 auto raced=targetBuffer("PresentMon [Cyberpunk2077.exe]");targetRaceView=&raced;targetRaceOffset=captionOffset;NativeMonitorHw racedHw;bool unstable=false;
 const bool accepted=monitorParseHWiNFOView(raced.data(),raced.size(),racedHw,unstable);targetRaceView=nullptr;
 check("target change during one read is unstable rather than misbound",!accepted&&unstable);
 auto titleRows=targetBuffer("PresentMon [Cyberpunk2077.exe]");
 constexpr unsigned rowStart=48+12*268;
 const auto add=[&](const char* label,const char* unit,double value,unsigned slot){const auto i=titleRows.size();titleRows.resize(i+316);targetPut(titleRows,40u,static_cast<unsigned>((titleRows.size()-rowStart)/316));targetPut(titleRows,i+4,slot);memcpy(titleRows.data()+i+12,label,strlen(label));memcpy(titleRows.data()+i+268,unit,strlen(unit));targetPut(titleRows,i+284,value);};
 constexpr char otherCaption[]="PresentMon [steamwebhelper.exe]";
 memcpy(titleRows.data()+48+2*268+136,otherCaption,sizeof(otherCaption));
 add("Framerate Presented (avg)","FPS ",0,2);
 add("Framerate Presented (avg)","FPS",0,10);
 add("Framerate Presented (1% low)","FPS",19,2);
 add("Frame Time Presented (avg)","ms",50,2);
 add("Framerate Displayed (avg)","FPS ",61,10);
 add("Framerate Displayed (1% low)","FPS",46,10);
 add("Framerate Displayed (avg)","FPS",250,2);
 auto multi=parse(titleRows,&reuse,game.name);
 check("later zero rows and foreign time/low cannot replace the active group",multi.fps==120&&multi.fps1==80&&multi.frametimeMs==8.3&&multi.fpsSensorIndex==10);
 check("Displayed remains independent and bound to the same known game",multi.displayedFps==61&&multi.displayedFps1==46&&multi.displayedSensorIndex==10);
 check("unchanged HWiNFO bytes are reselected when the game changes",parse(titleRows,&reuse,L"steamwebhelper").displayedFps==250&&parse(titleRows,&reuse,game.name).displayedFps==61);
 ymcc::monitorframe::Output multiOut;multiOut.bind(game.pid,game.processCreated,now-10000);targetOrdinary(multiOut,multi,game,now);
 auto actual=multiOut.packet(now);check("worker publishes the higher matching average",actual["fps"]==120&&actual["fpsSource"]=="hwinfo-presented");
 {
  auto background=targetBuffer("PresentMon [JianyingPro.exe]");
  targetPut(background,12,1700000003ULL);
  targetPut(background,rowStart+284,156.);
  const auto displayedRow=background.size();
  background.resize(displayedRow+316);
  targetPut(background,40,4u);
  targetPut(background,displayedRow+4,10u);
  constexpr char avgLabel[]="Framerate Displayed (avg)";
  memcpy(background.data()+displayedRow+12,avgLabel,sizeof(avgLabel));
  memcpy(background.data()+displayedRow+268,"FPS",4);
  targetPut(background,displayedRow+284,100.);
  const auto other=parse(background,nullptr,game.name);
  ymcc::monitorframe::Output bridge;
  bridge.bind(game.pid,game.processCreated,now-10000);
  targetOrdinary(bridge,multi,game,now);
  const auto initial=bridge.packet(now);
  for(const bool missing:{false,true})for(const auto row:{size_t(rowStart),size_t(displayedRow)}){
   auto partial=background;
   if(missing)memset(partial.data()+row+12,0,128);
   else targetPut(partial,row+284,0.);
   const auto diverted=parse(partial,nullptr,game.name);
   ymcc::monitorframe::Output held;
   held.bind(game.pid,game.processCreated,now-10000);
   targetOrdinary(held,multi,game,now);
   targetOrdinary(held,diverted,game,now+3000);
   const auto packet=held.packet(now+3000);
   check(std::string("background ")+(missing?"missing ":"zero ")+(row==rowStart?"Presented":"Displayed")+" retains game until expiry",
     diverted.fpsSensor==(!missing||row!=rowStart)&&(diverted.displayedSensorIndex!=UINT32_MAX)==(!missing||row!=displayedRow)&&
     packet.is_object()&&packet["fps"]==initial["fps"]&&packet["fpsObservedAt"]==now&&
     packet["fpsValidUntil"]==now+6000&&held.packet(now+6000).is_null());
  }
  json backgroundWire=json::array({std::string(bridge.packetTextView(now))});
  for(unsigned offset:{3000u,4000u,5999u}){
   targetOrdinary(bridge,other,game,now+offset);
   const auto kept=bridge.packet(now+offset);
   if(offset==3000)backgroundWire.push_back(std::string(bridge.packetTextView(now+offset)));
   check("newer background poll preserves only the original game proof",kept.is_object()&&
      kept["fps"]==initial["fps"]&&kept["fps1"]==initial["fps1"]&&kept["fpsObservedAt"]==now&&
      kept["fpsValidUntil"]==now+6000&&kept["fps1ValidUntil"]==initial["fps1ValidUntil"]&&
      kept["frameTimes"]==initial["frameTimes"]&&kept==json::parse(bridge.packetTextView(now+offset)));
  }
  check("background reads cannot keep expired FPS visible",bridge.packet(now+6000).is_null());
  auto back=multi;back.producerPollTime+=6;back.fps=75;
  targetOrdinary(bridge,back,game,now+6000);
  check("first matching game poll replaces the held sample",bridge.packet(now+6000).value("fps",-1)==75);
  backgroundWire.push_back(std::string(bridge.packetTextView(now+6000)));
  auto away=other;away.producerPollTime+=6;
  targetOrdinary(bridge,away,game,now+9000);
  backgroundWire.push_back(std::string(bridge.packetTextView(now+9000)));
  back.producerPollTime+=6;back.fps=92;
  targetOrdinary(bridge,back,game,now+12200);
  backgroundWire.push_back(std::string(bridge.packetTextView(now+12200)));
  cases.back()["backgroundWire"]=backgroundWire;
  bridge.bind(game.pid,game.processCreated+1,now+12300);
  check("PID reuse cannot inherit a held sample",bridge.packet(now+12300).is_null());
  // Local averages, December 15: two game polls then two ChatGPT polls.
  // The leading editor poll and final game recovery are separate replay inputs.
  TargetGame local{63456,99,L"Among Us"};
  ymcc::monitorframe::Output session;
  session.bind(local.pid,local.processCreated,now-10000);
  json sequence=json::array();
  const auto replay=[&](const char* caption,double p,double d,unsigned elapsed){
   auto input=background;
   memset(input.data()+captionOffset,0,128);
   memcpy(input.data()+captionOffset,caption,strlen(caption));
   targetPut(input,12,1700000000ULL+elapsed/1000);
   targetPut(input,rowStart+284,p);
   targetPut(input,displayedRow+284,d);
   targetPut(input,rowStart+316+284,0.);
   const auto data=parse(input,nullptr,local.name);
   targetOrdinary(session,data,local,now+elapsed);
   sequence.push_back(std::string(session.packetTextView(now+elapsed)));
  };
  replay("PresentMon [JianyingPro.exe]",156.91,100,0);
  replay("PresentMon [Among Us.exe]",59.97,60,3000);
  replay("PresentMon [Among Us.exe]",59.99,60,6000);
  replay("PresentMon [ChatGPT.exe]",63.02,63.05,9000);
  replay("PresentMon [ChatGPT.exe]",63.17,63.16,12000);
  replay("PresentMon [Among Us.exe]",74,75,15000);
  check("local background sequence retains 60, expires, then resumes only the game",
    sequence[0]==""&&json::parse(sequence[2].get<std::string>())["fps"]==60&&
    json::parse(sequence[3].get<std::string>())["fpsObservedAt"]==now+6000&&
    sequence[4]==""&&json::parse(sequence[5].get<std::string>())["fps"]==75);
  cases.back()["localAverageReplay"]=sequence;
  // Two HW updates can share a seconds-resolution producer stamp at 500 ms.
  auto fast=background;
  targetPut(fast,44,500u);
  ymcc::monitorparse::Reuse<NativeMonitorHw> fastCache;
  fastCache.begin(1);
  fastCache.bindSource(0);
  ymcc::monitorframe::Output live;
  live.bind(game.pid,game.processCreated,now-10000);
  json fastWire=json::array();
  bool values=true,deadlines=true;
  for(unsigned i=0;i<1200;++i){
   const bool away=i%20==10;
   const char* label=away?"PresentMon [dwm.exe]":"PresentMon [Cyberpunk2077.exe]";
   memset(fast.data()+captionOffset,0,128);
   memcpy(fast.data()+captionOffset,label,strlen(label));
   targetPut(fast,12,1700000000ULL+i/2);
   targetPut(fast,rowStart+284,away?160.:(i%2?60.:61.));
   targetPut(fast,displayedRow+284,away?159.:(i%2?62.:59.));
   const auto at=now+i*500ULL;
   targetOrdinary(live,parse(fast,&fastCache,game.name),game,at);
   const auto packet=live.packet(at);
   const auto stamp=now+(i-(away?1:0))/2*1000ULL;
   values=values&&packet.is_object()&&packet["fps"]==(away||i%2?62:61);
   deadlines=deadlines&&packet.is_object()&&packet["fpsObservedAt"]==stamp&&
       packet["fpsValidUntil"]==stamp+ymcc::monitorframe::hardwareLifetimeMs(500);
   if(i<40)fastWire.push_back(std::string(live.packetTextView(at)));
  }
  check("500 ms ten-minute replay retains game FPS across 60 single-poll DWM diversions",values);
  check("500 ms same-second updates preserve deadlines and final silence expires",deadlines&&
      live.packet(now+599000+ymcc::monitorframe::hardwareLifetimeMs(500)).is_null());
  cases.back()["fastWire"]=fastWire;
 }
 const auto legacyRowsEnd=titleRows.size();
 add("Framerate Displayed (1%)","FPS",95,10);
 add("Framerate Displayed (1% low)","FPS",115,10);
 add("Framerate Presented (1%)","FPS",85,10);
 add("Framerate Presented (1% low)","FPS",110,10);
 add("Framerate Displayed (1%)","FPS",175,2);
 const auto newLows=parse(titleRows,&reuse,game.name);
 check("explicit 1% labels win over old labels in both selected groups",newLows.fps1==85&&newLows.displayedFps1==95);
 targetOrdinary(multiOut,newLows,game,now);
 auto maxFrame=multiOut.packet(now);
 check("Presented can win average while Displayed wins 1%",maxFrame["fps"]==120&&maxFrame["fpsSource"]=="hwinfo-presented"&&
    maxFrame["fps1"]==95&&maxFrame["fps1Source"]=="hwinfo-displayed-1percent-low");
 auto higherDisplayed=newLows;
 higherDisplayed.producerPollTime++;
 higherDisplayed.displayedFps=145;
 higherDisplayed.displayedFps1=75;
 targetOrdinary(multiOut,higherDisplayed,game,now+1000);
 maxFrame=multiOut.packet(now+1000);
 check("higher Displayed replaces earlier Presented while Presented wins 1%",maxFrame["fps"]==145&&maxFrame["fpsSource"]=="hwinfo-displayed"&&
    maxFrame["fps1"]==85&&maxFrame["fps1Source"]=="hwinfo-presented-1percent-low"&&maxFrame["frametime"]==8.3);
 titleRows.resize(legacyRowsEnd);
 targetPut(titleRows,40u,static_cast<unsigned>((legacyRowsEnd-rowStart)/316));
 const auto top=json::parse(nativeMonitorTopPayloadText(multi,true,false,-1,-1,0,now,true,json::array(),0,{},0,0,{},{},{},{},true,0,nullptr,game.pid,game.processCreated,W2U(game.name)));
 check("background packet still reports independently selected Displayed",top["displayedFramerate"]["fps"]==61&&top["displayedFramerate"]["fps1"]==46&&top["displayedFramerate"]["source"]=="hwinfo-displayed");
 {
  const bool fps=true;
  const auto controlPid=[&](const NativeMonitorHw& hw,const ymcc::monitorframe::Output& frameOutput,
                           const TargetGame& game,std::uint64_t nowMs){
   return /* TOP_CONTROL_PID */ 0;
  };
  const auto displayedControl=[&](const NativeMonitorHw& hw){
   const auto top=json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,0,now,true,json::array(),0,{},0,0,{},{},{},{},true,0,nullptr,
       controlPid(hw,{},game,now),game.processCreated,W2U(game.name)));
   return top["displayedFramerate"];
  };
#ifdef YMCC_TEST_LS_GAME_FRAMES
  {
   using namespace ymcc::monitorframe;
   const DWORD self=GetCurrentProcessId();
   const auto name=L"Local\\YMCC-LS-frames-"+std::to_wstring(self);
   FILETIME c{},e{},k{},u{};
   if(!GetProcessTimes(GetCurrentProcess(),&c,&e,&k,&u))std::abort();
   const auto birth=(std::uint64_t(c.dwHighDateTime)<<32)|c.dwLowDateTime;
   struct Mapping{RtssHeader h;RtssAppPrefix ls,app;};
   HANDLE handle=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,sizeof(Mapping),name.c_str());
   if(!handle || GetLastError()==ERROR_ALREADY_EXISTS)std::abort();
   auto* map=static_cast<Mapping*>(MapViewOfFile(handle,FILE_MAP_WRITE,0,0,sizeof(Mapping)));
   if(!map)std::abort();
   map->h={0x52545353,0x20015,sizeof(RtssAppPrefix),offsetof(Mapping,ls),2};
   map->ls.pid=self+1;map->app.pid=self;map->app.frameBufferPos=1000;
   RtssReader reader(name.c_str());
   auto sample=[&](std::uint64_t tick,std::uint64_t start){
    GameFrameWindow w;
    reader.sample(self,start,tick,now+tick,&w);
    return w;
   };
   auto advance=[](RtssAppPrefix& app,unsigned n,unsigned us){
    while(n--){app.frameBuffer[app.frameBufferPos]=us;app.frameBufferPos=(app.frameBufferPos+1)%1024;}
    app.frameTimeUs=us;
   };
   check("LS game ring must warm up",!sample(1000,birth).count);
   advance(map->ls,200,5000);advance(map->app,60,16000);advance(map->app,1,40000);
   const auto window=sample(2000,birth);
   check("LS game control follows 61 game frames across wrap with independent slow frame",
     window.count==61 && window.fps==61 && window.low==25);
   const json receipt={{"source","rtss-game-frames"},{"fps",window.fps},{"fps1",window.low},{"frameCount",window.count}};
   auto readControl=[&](bool healthy,bool exact){
    return json::parse(nativeMonitorTopPayloadText(multi,true,false,-1,-1,0,now,healthy,json::array(),0,{},0,0,{},{},{},{},true,0,nullptr,
       exact?game.pid:0,game.processCreated,W2U(game.name),nullptr,&receipt))["displayedFramerate"];
   };
   check("LS game receipt only fills missing direct receipt",readControl(true,false)==receipt &&
     readControl(true,true)["source"]=="hwinfo-displayed" && readControl(false,false).is_null());
   auto stopped=multi;
   stopped.displayedFps=0;stopped.displayedFps1=-1;
   const auto stopProof=json::parse(nativeMonitorTopPayloadText(stopped,true,false,-1,-1,0,now,true,json::array(),0,{},0,0,{},{},{},{},true,0,nullptr,
      game.pid,game.processCreated,W2U(game.name),nullptr,&receipt))["displayedFramerate"];
   check("LS game ring cannot replace a measured zero",stopProof["fps"]==0 && stopProof["source"]=="hwinfo-displayed");
   advance(map->ls,200,5000);
   check("LS output alone cannot refresh game FPS",!sample(3000,birth).count);
   advance(map->app,61,1000);
   check("LS impossible duration rejected",!sample(4000,birth).count);
   advance(map->app,60,16667);map->h.busy=1;
   check("LS busy snapshot rejected",!sample(5000,birth).count);
   map->h.busy=0;
   check("LS process birth mismatch rejected",!sample(6000,birth+1).count);
   check("LS rebind needs new progress",!sample(7000,birth).count);
   advance(map->app,60,16667);map->app.pid=0;
   check("LS missing game entry rejected",!sample(8000,birth).count);
   reader.reset();UnmapViewOfFile(map);CloseHandle(handle);
  }
#endif
  auto zero=multi;
  zero.displayedFps=0;
  zero.displayedFps1=0;
  check("named matching Displayed zero is still a control measurement",displayedControl(zero).value("fps",-1)==0);
  for(const char* caption:{"", "PresentMon", "Custom caption", "PresentMon [steamwebhelper.exe]"}){
   zero.displayedTargetCaption.fill(0);
   std::memcpy(zero.displayedTargetCaption.data(),caption,std::strlen(caption));
   check(std::string("control never attributes an unproven PresentMon zero to the game: ")+caption,displayedControl(zero).is_null());
  }
  check("control accepts named positive Displayed after the target is bound",displayedControl(multi).value("fps",-1)==61);
  {
   // One SM2 table: game, another desktop app and the active compositor.
   using ymcc::monitorlossless::fixtureLossless;
   const auto originalRows=titleRows;
   constexpr unsigned lsSensor=48+7*268;
   targetPut(titleRows,lsSensor,0xF0000FF0u);
   constexpr char lsName[]="PresentMon [LosslessScaling.exe]";
   std::memcpy(titleRows.data()+lsSensor+136,lsName,sizeof(lsName));
   add("Framerate Presented (avg)","FPS",400,2);
   add("Framerate Presented (1%)","FPS",395,2);
   add("Framerate Presented (1%)","FPS",115,10);
   add("Framerate Presented (1%)","FPS",83,7);
   add("Framerate Displayed (1%)","FPS",74,7);
   add("Frame Time Presented (avg)","ms",5.5,7);
   const auto lsAverage=titleRows.size();
   add("Framerate Presented (avg)","FPS",162,7);
   add("Framerate Displayed (avg)","FPS",180,7);
   const auto render=[&](const NativeMonitorHw& data){
    ymcc::monitorframe::Output output;output.bind(game.pid,game.processCreated,now-10000);
    targetOrdinary(output,data,game,now);
    return output.packet(now);
   };
   const auto mixed=parse(titleRows,&reuse,game.name);
   const auto plain=render(mixed);
   check("mixed: idle Lossless cannot displace game readings",plain.is_object()&&plain["fps"]==120&&plain["fps1"]==115);
   fixtureLossless={42,33,98};
   const auto active=render(mixed);
   check("mixed: confirmed compositor takes its own Displayed and Presented Low",active.is_object()&&
       active["fpsSource"]=="hwinfo-lossless-displayed"&&active["fps"]==180&&active["fps1"]==83&&active["frametime"]==5.5);
   const auto control=displayedControl(mixed);
   check("mixed: active compositor leaves game control intact",control.is_object()&&control["fps"]==61&&control["fps1"]==46);
   for(bool scaled:{false,true}){
    fixtureLossless=scaled?ymcc::monitorlossless::Output{42,33,98}:ymcc::monitorlossless::Output{};
    ymcc::monitorframe::Output live;
    live.bind(game.pid,game.processCreated,now-10000);
    const auto publishRows=[&](auto& rows,unsigned offset){
     const auto sample=parse(rows,&reuse,game.name);
     targetOrdinary(live,sample,game,now+offset);
     return json::parse(live.packetTextView(now+offset));
    };
    const auto first=publishRows(titleRows,0);
    auto reduced=titleRows;
    // Same producer second: withdraw the winning average and Low, including legacy aliases.
    const auto withdraw=[&](size_t base){reduced[base+12]=0;};
    if(scaled){
     withdraw(lsAverage+316);
     withdraw(lsAverage-3*316);
    }else{
     withdraw(rowStart);
     withdraw(rowStart+316);
     withdraw(lsAverage-4*316);
    }
    const auto lower=publishRows(reduced,100);
    check(scaled?"LS same poll: surviving Presented avg and Displayed Low":"game same poll: surviving Displayed avg and Low",
      lower["fps"]==(scaled?162:61)&&lower["fps1"]==(scaled?74:46)&&
      lower["fpsSource"]==(scaled?"hwinfo-lossless-presented":"hwinfo-displayed")&&
      lower["fps1Source"]=="hwinfo-displayed-1percent-low"&&lower==live.packet(now+100));
    const auto restored=publishRows(titleRows,200);
    check(scaled?"LS same poll: recovery never renews deadlines":"game same poll: recovery never renews deadlines",
      restored["fps"]==first["fps"]&&restored["fps1"]==first["fps1"]&&
      restored["fpsSource"]==first["fpsSource"]&&restored["fps1Source"]==first["fps1Source"]&&
      lower["fpsValidUntil"]==first["fpsValidUntil"]&&lower["fps1ValidUntil"]==first["fps1ValidUntil"]&&
      restored["fpsValidUntil"]==first["fpsValidUntil"]&&restored["fps1ValidUntil"]==first["fps1ValidUntil"]);
   }
   {
    auto gameOnly=multi;
    gameOnly.producerPollTime+=3;
    auto foreignTable=targetBuffer("PresentMon [dwm.exe]");
    const auto other=parse(foreignTable,nullptr,game.name);
    for(unsigned scenario=0;scenario<3;++scenario){
     ymcc::monitorframe::Output output;
     output.bind(game.pid,game.processCreated,now-10000);
     targetOrdinary(output,gameOnly,game,now+3100);
     const auto current=output.packet(now+3100);
     auto rejected=scenario==1?other:mixed;
     if(scenario==2)rejected.producerPollTime+=4;
     targetOrdinary(output,rejected,game,now+3200);
     const auto retained=output.packet(now+3200);
     const char* cause=scenario==0?"late compositor":scenario==1?"late foreign caption":"future compositor";
     check(std::string("ordering: ")+cause+" cannot erase a newer game frame",current.is_object()&&retained==current);
     check(std::string("ordering: ")+cause+" never extends the game's deadline",output.packet(now+9000).is_null());
    }
    ymcc::monitorframe::Output recovery;
    recovery.bind(game.pid,game.processCreated,now-10000);
    auto playing=mixed;
    playing.producerPollTime+=3;
    targetOrdinary(recovery,playing,game,now+3100);
    const auto first=recovery.packet(now+3100);
    auto behind=mixed;
    behind.producerBehind=true;
    targetOrdinary(recovery,behind,game,now+3150);
    check("ordering: a delayed map preserves a still-confirmed compositor at its original deadline",
          first.is_object()&&recovery.packet(now+3150)==first);
    fixtureLossless={};
    targetOrdinary(recovery,behind,game,now+3200);
    check("ordering: actual output loss still revokes the compositor on an older poll",
          first.is_object()&&first["fps"]==180&&recovery.packet(now+3200).is_null());
    targetOrdinary(recovery,gameOnly,game,now+3300);
    const auto direct=recovery.packet(now+3300);
    targetOrdinary(recovery,behind,game,now+3350);
    check("ordering: delayed map preserves the original direct game deadline",
          direct.is_object()&&recovery.packet(now+3350)==direct);
    auto corrected=gameOnly;
    corrected.displayedFps=0;
    check("ordering: same-poll control corrections keep their game identity",
          controlPid(corrected,recovery,game,now+3300)==game.pid);
    auto replaced=game;
    ++replaced.processCreated;
    check("ordering: reused PID never inherits the previous game's hardware clock",
          controlPid(mixed,recovery,game,now+3300)==0&&controlPid(mixed,recovery,replaced,now+3300)==replaced.pid);
    auto unavailable=gameOnly;
    unavailable.sharedOk=false;
    targetOrdinary(recovery,unavailable,game,now+3400);
    check("ordering: an outage also retires the previous control observation",
          controlPid(gameOnly,recovery,game,now+3500)==0);
    targetOrdinary(recovery,gameOnly,game,now+3500);
    check("ordering: HW outage revokes the direct game and same-poll recovery cannot resurrect it",
          direct.is_object()&&direct["fps"]==120&&recovery.packet(now+3500).is_null());
    fixtureLossless={42,33,98};
    playing.producerPollTime+=3;
    targetOrdinary(recovery,playing,game,now+6100);
    const auto restarted=recovery.packet(now+6100);
    check("ordering: a genuinely newer compositor poll recovers after the outage",
          restarted.is_object()&&restarted["fps"]==180&&restarted["fps1"]==83&&restarted["frameTimes"].size()==1);
   }
   ymcc::monitorframe::Output live;
   live.bind(game.pid,game.processCreated,now-10000);
   targetOrdinary(live,mixed,game,now);
   fixtureLossless={};
   targetOrdinary(live,mixed,game,now+100);
   const auto returned=live.packet(now+100);
   check("mixed: closing the output immediately restores the game's own proof",returned.is_object()&&
       returned["fps"]==120&&returned["fps1"]==115&&returned["frametime"]==8.3);
   fixtureLossless={43,33,98};
   targetOrdinary(live,mixed,game,now+200);
   const auto waiting=live.packet(now+200);
   check("mixed: a replacement window waiting for its first poll does not blank the game",waiting.is_object()&&
       waiting["fps"]==120&&waiting["fpsSource"]=="hwinfo-presented"&&waiting["fps1"]==115);
   auto newer=mixed;
   ++newer.producerPollTime;
   targetOrdinary(live,newer,game,now+1000);
   const auto fresh=live.packet(now+1000);
   check("mixed: next poll reopens the compositor with no game values",fresh.is_object()&&
       fresh["fps"]==180&&fresh["fps1"]==83&&fresh["frameTimes"].size()==1);
   auto ambiguous=titleRows;
   constexpr auto extraSensor=48+2*268;
   targetPut(ambiguous,extraSensor,0xF0000FF0u);
   std::memcpy(ambiguous.data()+extraSensor+136,lsName,sizeof(lsName));
   const auto ambiguousPacket=render(parse(ambiguous,&reuse,game.name));
   check("mixed: two compositor groups cannot be combined or displace the game",
       ambiguousPacket.is_object()&&ambiguousPacket["fps"]==120&&ambiguousPacket["fps1"]==115);
   targetPut(titleRows,rowStart+284,0.);
   targetPut(titleRows,rowStart+7*316+284,0.);
   targetPut(titleRows,lsAverage+284,195.);
   targetPut(titleRows,lsAverage-2*316+284,94.);
   const auto paused=parse(titleRows,&reuse,game.name);
   const auto scaled=render(paused);
   check("mixed: game zeros do not suppress Lossless Presented and Displayed Low",scaled.is_object()&&
       scaled["fpsSource"]=="hwinfo-lossless-presented"&&scaled["fps"]==195&&scaled["fps1"]==94);
   const auto zeroControl=displayedControl(paused);
   check("mixed: the game's real zero remains a control measurement",zeroControl.is_object()&&zeroControl["fps"]==0);
   const auto cached=render(parse(titleRows,&reuse,game.name));
   check("mixed: repeated poll keeps only compositor readings",cached.is_object()&&cached==scaled);
   for(bool enter:{false,true}){
    ymcc::monitorframe::Output transition;
    transition.bind(game.pid,game.processCreated,now-10000);
    const ymcc::monitorlossless::Output compositor{42,33,98},direct{};
    fixtureLossless=enter?direct:compositor;
    targetOrdinary(transition,mixed,game,now);
    const auto before=json::parse(transition.packetTextView(now));
    check("switch starts with a populated Low and curve",before["fps1"]==(enter?115:83)&&before.contains("frameTimes"));
    auto next=mixed;
    next.producerPollTime+=3;
    next.fps1=next.displayedFps1=next.presentedLowAtDisplayed=next.displayedLowAtPresented=-1;
    next.lossless.presentedLow=next.lossless.displayedLow=next.lossless.frameTime=next.frametimeMs=-1;
    fixtureLossless=enter?compositor:direct;
    targetOrdinary(transition,next,game,now+3000);
    const auto wire=json::parse(transition.packetTextView(now+3000));
    check(enter?"game to LS: no inherited Low or curve":"LS to game: no inherited Low or curve",
      wire["fps"]==(enter?180:120)&&wire["fps1"]==-1&&wire["fps1ObservedAt"]==0&&wire["fps1ValidUntil"]==0&&
      !wire.contains("frametime")&&!wire.contains("frameTimes")&&wire==transition.packet(now+3000));
   }
   ymcc::monitorframe::Output timeline;
   timeline.bind(game.pid,game.processCreated,now-10000);
   auto send=[&](NativeMonitorHw sample,unsigned poll,unsigned offset,unsigned window){
    const auto at=now+offset;
    sample.producerPollTime=now/1000+poll;
    fixtureLossless=window?ymcc::monitorlossless::Output{window,33,98}:ymcc::monitorlossless::Output{};
    const auto ts=monitorDisplayTimestampMs(true,sample.sharedOk,sample.producerPollTime,true,at,0);
    const auto bar=json::parse(nativeMonitorTopPayloadText(sample,true,false,-1,-1,0,ts,true,json::array(),0,{},0,0,{},{},{},{},false,0,nullptr,
        controlPid(sample,timeline,game,at),game.processCreated,W2U(game.name)));
    targetOrdinary(timeline,sample,game,at);
    const auto frame=timeline.packet(at);
    mixedSamples.push_back({{"at",at},{"fps",frame},{"top",bar}});
   };
   send(mixed,0,0,0);send(mixed,3,3000,0);
   send(mixed,3,3200,42);send(mixed,3,3400,0);send(mixed,3,3600,43);
   send(mixed,6,6000,43);send(paused,9,9000,43);
   send(mixed,12,12000,0);send(paused,9,12200,44);send(mixed,13,12400,44);
   send(mixed,15,15000,44);
   const auto controlAt=[&](int i)->const json&{return mixedSamples[i]["top"]["displayedFramerate"];};
   check("ordering: true zero belongs to its own poll, never the later game control",
         controlAt(6)["fps"]==0&&controlAt(7)["fps"]==61&&controlAt(8).is_null());
   check("ordering: future control is suppressed and the next current poll recovers",
         controlAt(9).is_null()&&controlAt(10)["fps"]==61);
   check("ordering: both rejected transitions preserve the original game frame",
         mixedSamples[7]["fps"]==mixedSamples[8]["fps"]&&mixedSamples[7]["fps"]==mixedSamples[9]["fps"]);
   targetPut(titleRows,lsSensor,0xF00F5000u);
   check("mixed: renamed RTSS group cannot impersonate Lossless",render(parse(titleRows,&reuse,game.name)).is_null());
   fixtureLossless={};
   titleRows=originalRows;
  }
 }
 auto noPresented=multi;noPresented.fps=0;
 {
  // Only one average survives. Both exact Low rows are from the same SM2 slot.
  auto rows=targetBuffer("PresentMon [Cyberpunk2077.exe]");
  constexpr unsigned start=48+12*268,stride=316;
  const auto put=[&](unsigned i,const char* name,double value,unsigned slot=10){
   const unsigned base=start+i*stride;
   if(base+stride>rows.size())throw std::runtime_error("fixture reading outside allocated rows");
   std::memset(rows.data()+base,0,stride);targetPut(rows,base+4,slot);
   std::memcpy(rows.data()+base+12,name,std::strlen(name));std::memcpy(rows.data()+base+268,"FPS",3);
   targetPut(rows,base+284,value);
  };
  ymcc::monitorparse::Reuse<NativeMonitorHw> cached;cached.begin(1);cached.bindSource(0);
  const auto show=[&]{
   ymcc::monitorframe::Output output;output.bind(game.pid,game.processCreated,now-10000);
   targetOrdinary(output,parse(rows,&cached,game.name),game,now);
   return output.packet(now);
  };
  // Same-slot HW readings: both averages round to 100, but the Low winner differs.
  {
   auto replay=rows;
   rows.resize(start+4*stride);
   targetPut(rows,40u,4u);
   put(0,"Framerate Presented (avg)",100.00350538603091);
   put(1,"Framerate Presented (1%)",92.99763172231053);
   put(2,"Framerate Displayed (avg)",100.00237900396365);
   put(3,"Framerate Displayed (1%)",96.33801850807473);
   const auto tied=show();
   check("near-tie averages compare before rounding and Low wins independently",
       tied["fps"]==100&&tied["fpsSource"]=="hwinfo-presented"&&
       tied["fps1"]==96.3&&tied["fps1Source"]=="hwinfo-displayed-1percent-low"&&show()==tied);
   rows.swap(replay);
  }
  put(1,"Framerate Presented (1%)",62.);put(2,"Framerate Displayed (1%)",95.);
  const auto p=show();
  check("Presented-only average keeps exact Displayed Low across cold and warm reads",p["fps"]==120&&p["fps1"]==95&&
      p["fps1Source"]=="hwinfo-displayed-1percent-low"&&show()==p);
  put(0,"Framerate Displayed (avg)",141.);put(1,"Framerate Presented (1%)",102.);
  const auto d=show();
  check("Displayed-only average takes the higher exact Presented Low",d["fps"]==141&&d["fps1"]==102&&
      d["fps1Source"]=="hwinfo-presented-1percent-low");
  const auto control=json::parse(nativeMonitorTopPayloadText(parse(rows,&cached,game.name),true,false,-1,-1,0,now,true,json::array(),0,{},0,0,{},{},{},{},true,0,nullptr,game.pid,game.processCreated,W2U(game.name)));
  check("display-only Presented Low never replaces the Displayed control Low",control["displayedFramerate"]["fps1"]==95);
  put(1,"Framerate Presented (1%)",600.,2);
  check("same-poll Low correction to another slot cannot leak into the selected slot",show()["fps1"]==95);
  put(2,"Framerate Displayed (1%)",-1.);
  put(1,"Framerate Presented (1%)",0.);
  check("zero exact Low is independent from a missing average",show()["fps1"]==0);
  put(0,"Framerate Displayed (avg)",0.);
  check("Low rows alone cannot create a frame publication",show().is_null());
  // Put the bound slot after all 16 cached entries in both Low families.
  for(const bool onlyDisplayed:{false,true}){
   rows=targetBuffer("PresentMon [Cyberpunk2077.exe]");
   rows.resize(start+37*stride);targetPut(rows,40u,37u);
   put(0,onlyDisplayed?"Framerate Displayed (avg)":"Framerate Presented (avg)",143.);
   for(unsigned i=0;i<17;++i){
    put(1+i*2,"Framerate Presented (1%)",500.,11+i);
    put(2+i*2,"Framerate Displayed (1%)",600.,11+i);
   }
   put(35,"Framerate Presented (1%)",onlyDisplayed?107.:74.);
   put(36,"Framerate Displayed (1%)",onlyDisplayed?65.:109.);
   rows.insert(rows.begin()+start,16*268,0);targetPut(rows,28u,28u);targetPut(rows,32u,start+16*268);
   const auto overflow=show();
   check(onlyDisplayed?"overflow: Presented Low with only Displayed average":"overflow: Displayed Low with only Presented average",
       overflow["fps"]==143&&overflow["fps1"]==(onlyDisplayed?107:109)&&show()==overflow);
  }
 }
 ymcc::monitorframe::Output displayRescue;displayRescue.bind(game.pid,game.processCreated,now-10000);targetOrdinary(displayRescue,noPresented,game,now);
 const auto rescue=displayRescue.packet(now);check("missing Presented uses same-game Displayed with its own LOW and no foreign curve",rescue["fps"]==61&&rescue["fpsSource"]=="hwinfo-displayed"&&rescue["fps1"]==46&&!rescue.contains("frametime"));
 {
  // Exercise the worker when HWiNFO's Presented and Displayed groups
  // disagree while the elected game and its process birth stay constant.
  {
   auto table=targetBuffer("PresentMon [Cyberpunk2077.exe]");
   constexpr unsigned sensorStride=268, rowStride=316;
   constexpr unsigned presentedCaption=48+10*sensorStride+136, displayedCaption=48+9*sensorStride+136;
   std::memcpy(table.data()+displayedCaption, table.data()+presentedCaption, 128);
   table.resize(rowStart+5*rowStride);
   targetPut(table,40u,5u);
   const auto putDisplayed = [&](unsigned index, std::string_view label, double fps) {
    const auto row=rowStart+index*rowStride;
    targetPut(table,row+4,9u);
    std::memcpy(table.data()+row+12,label.data(),label.size());
    std::memcpy(table.data()+row+268,"FPS",3);
    targetPut(table,row+284,fps);
   };
   putDisplayed(3,"Framerate Displayed (avg)",61.);
   putDisplayed(4,"Framerate Displayed (1% low)",46.);
   ymcc::monitorparse::Reuse<NativeMonitorHw> cache;
   cache.begin(1);
   cache.bindSource(0);
   const auto first=parse(table,&cache,game.name);
   ymcc::monitorframe::Output output;
   output.bind(game.pid,game.processCreated,now-10000);
   targetOrdinary(output,first,game,now);
   const auto prior=output.packet(now);
   std::memset(table.data()+presentedCaption,0,128);
   std::memcpy(table.data()+presentedCaption,otherCaption,sizeof(otherCaption));
   const auto changed=parse(table,&cache,game.name);
   targetOrdinary(output,changed,game,now+1000);
   const auto current=output.packet(now+1000);
   check("same-poll caption change reaches the worker through warm shared-memory parsing",
       cache.hasPacket() && first.producerPollTime==changed.producerPollTime &&
       !ymcc::monitorpresented::targetMatches(changed.fpsTargetCaption.data(),game.name) &&
       ymcc::monitorpresented::targetMatches(changed.displayedTargetCaption.data(),game.name) &&
       prior["fps"]==120 && current["fps"]==61 && current["fpsSource"]=="hwinfo-displayed" &&
       current["fps1"]==46 && !current.contains("frameTimes") &&
       current["fpsObservedAt"]==prior["fpsObservedAt"] && current["fpsValidUntil"]==prior["fpsValidUntil"]);
  }
  const auto publishTransition = [&](const NativeMonitorHw& first, NativeMonitorHw next) {
   ymcc::monitorframe::Output output;
   output.bind(game.pid, game.processCreated, now-10000);
   targetOrdinary(output, first, game, now);
   const auto before=output.packet(now);
   next.producerPollTime=first.producerPollTime+1;
   targetOrdinary(output, next, game, now+1000);
   const auto after=output.packet(now+1000);
   const auto serialized=output.packetTextView(now+1000);
   check("mixed target transition serializes its current packet", after.is_null() ? serialized.empty() : json::parse(serialized)==after);
   return std::pair{before, after};
  };
  const auto markForeign = [&](auto& caption) {
   caption.fill(0);
   std::memcpy(caption.data(), otherCaption, sizeof(otherCaption));
  };
  auto foreignPresented=multi;
  markForeign(foreignPresented.fpsTargetCaption);
  auto [presented, fallback]=publishTransition(multi, foreignPresented);
  check("foreign Presented retires its proof before matching Displayed fallback",
      presented["fps"]==120 && fallback["fps"]==61 && fallback["fpsSource"]=="hwinfo-displayed" &&
      fallback["fps1"]==46 && !fallback.contains("frametime") && fallback["fpsObservedAt"]==now+1000);
  {
   auto active=multi;
   active.displayedFps=145;
   auto changed=foreignPresented;
   changed.displayedFps1=-1;
   const auto [before,after]=publishTransition(active,changed);
   check("Displayed winner loses both borrowed Presented Low and curve on a foreign caption",
       before["fps"]==145 && before["fps1"]==80 && before.contains("frameTimes") &&
       after["fps"]==61 && after["fps1"]==-1 && !after.contains("frameTimes") && !after.contains("frametime"));

   active.displayedFps1=95;
   changed.displayedFps=0;
   const auto [shown,held]=publishTransition(active,changed);
   check("foreign Presented clears only its curve during same-game Displayed grace",
       shown["fps1"]==95 && held["fps"]==145 && held["fps1"]==95 && !held.contains("frameTimes") &&
       held["fpsValidUntil"]==shown["fpsValidUntil"] && held["fps1ValidUntil"]==shown["fps1ValidUntil"]);
  }
  foreignPresented.displayedFps=0;
  const auto noFallback=publishTransition(multi, foreignPresented);
  check("matching zero Displayed cannot keep a withdrawn Presented FPS", noFallback.second.is_null());

  auto foreignDisplayed=noPresented;
  markForeign(foreignDisplayed.displayedTargetCaption);
  const auto noPresentedFallback=publishTransition(noPresented, foreignDisplayed);
  check("matching zero Presented cannot keep a withdrawn Displayed FPS",
      noPresentedFallback.first["fpsSource"]=="hwinfo-displayed" && noPresentedFallback.second.is_null());
  foreignDisplayed.fps=130;
  foreignDisplayed.fps1=-1;
  foreignDisplayed.fps1Exact=false;
  const auto recoveredPresented=publishTransition(noPresented, foreignDisplayed);
  check("matching Presented replaces withdrawn Displayed without its old Low",
      recoveredPresented.second["fps"]==130 && recoveredPresented.second["fps1"]==-1 &&
      recoveredPresented.second["fps1ObservedAt"]==0 && recoveredPresented.second["frameTimes"].size()==1);

  auto displayedLow=multi;
  displayedLow.fps1Exact=false;
  const auto retainedPresented=publishTransition(displayedLow, foreignDisplayed);
  check("foreign Displayed retires Displayed Low without dropping valid Presented history",
      retainedPresented.first["fps1"]==46 && retainedPresented.second["fps"]==130 &&
      retainedPresented.second["fps1"]==-1 && retainedPresented.second["frameTimes"].size()==2);

  foreignDisplayed.fps=0;
  const auto matchingGrace=publishTransition(multi, foreignDisplayed);
  check("unrelated Displayed does not revoke cached FPS from matching zero Presented",
      matchingGrace.second["fps"]==120 && matchingGrace.second["fpsValidUntil"]==matchingGrace.first["fpsValidUntil"] &&
      matchingGrace.second["fps1"]==80);
  auto absentPresented=multi;
  absentPresented.fpsSensor=false;
  absentPresented.fpsSensorIndex=UINT32_MAX;
  const auto displayedOnly=publishTransition(multi, absentPresented);
  check("current matching Displayed is used when Presented is missing",
      displayedOnly.second["fps"]==61 && displayedOnly.second["fpsSource"]=="hwinfo-displayed" &&
      displayedOnly.second["fpsObservedAt"]==now+1000 && displayedOnly.second["fps1"]==46);
 }
 {
  ymcc::monitorframe::Output output;
  output.bind(game.pid,game.processCreated,now-10000);
  targetOrdinary(output,multi,game,now);
  auto metrics=multi;
  metrics.producerPollTime+=3;
  metrics.fps=metrics.displayedFps=0;
  metrics.gpuLoad=48;
  targetOrdinary(output,metrics,game,now+3000);
  const auto waiting=output.packet(now+3000);
  auto late=multi;
  late.producerPollTime++;
  late.fps=149;
  targetOrdinary(output,late,game,now+3100);
  check("late frame older than metrics cannot mix two polls or move the FPS deadline",
      waiting["fps"]==120 && waiting["gpu"]==48 && output.packet(now+3100)==waiting);
  late.producerPollTime++;
  late.fps1=91;
  late.gpuLoad=38;
  targetOrdinary(output,late,game,now+2400);
  const auto fresh=output.packet(now+2400);
  check("plausible rollback behind metrics keeps the first new Low and starts a clean curve",
      fresh["fps"]==149 && fresh["fps1"]==91 && fresh["fps1ObservedAt"]==now+2000 &&
      fresh["gpu"]==38 && fresh["hardwareObservedAt"]==now+2000 && fresh["frameTimes"].size()==1);
 }
 {
  const auto averageAt=rowStart+284;
  add("Framerate (Presented)","FPS",63,10);
  add("Framerate (Presented)","FPS",299,2);
  check("usable Presented average beats current Presented from the same group",parse(titleRows,&reuse,game.name).fps==120);
  targetPut(titleRows,averageAt,0.);
  const auto current=parse(titleRows,&reuse,game.name);
  ymcc::monitorframe::Output live;live.bind(game.pid,game.processCreated,now-10000);targetOrdinary(live,current,game,now);
  const auto packet=live.packet(now);
  check("matching current Presented replaces an unavailable average without borrowing another process",packet.is_object()&&packet["fps"]==63&&packet["fpsSource"]=="hwinfo-presented"&&packet["fps1"]==80&&packet["frameTimeSource"]=="hwinfo-presented-avg");
  check("current Presented proof expires at the original producer deadline",!live.packet(now+5999).is_null()&&live.packet(now+6000).is_null());
  check("current Presented requires affirmative target identity",parse(titleRows,&reuse,L"Unrelated").fps==0);
  targetPut(titleRows,averageAt,120.);
 }
 add("CPU Package Power","mW ",52000,0);add("GPU Power","mW",60000,1);add("Core 0 Clock","GHz",4.5,0);add("GPU Clock","GHz",1.8,1);
 {
  const auto tempStart=titleRows.size();
  const auto addTyped=[&](const char* name,const char* unit,double value,unsigned type){
   const auto at=titleRows.size();add(name,unit,value,0);targetPut(titleRows,at,type);return at;
  };
  addTyped("Core 0 Temperature","C",99,1);
  addTyped("Core Distance to TjMAX","C",32,1);
  addTyped("CPU Package","W",71,1);
  addTyped("CPU Package","C",76,5);
  addTyped("CPU Package Power","C",80,5);
  addTyped("CPU Package Power","W",81,1);
  addTyped("Core Temperatures","mW",92,1);
  const auto conflicted=parse(titleRows);
  check("contradictory labels, types and units cannot cross-feed package power and temperature",
      !conflicted.cpuTempValid&&conflicted.cpuPowerValid&&conflicted.packagePower==52);
  const auto invalidStart=titleRows.size();
  addTyped("CPU Package","V",1.2,1);
  addTyped("CPU (Tctl/Tdie)","%",95,1);
  addTyped("CPU Package Power","W",115,2);
  const auto gpuAt=titleRows.size();add("GPU Power","W",88,1);targetPut(titleRows,gpuAt,1u);
  const auto invalid=parse(titleRows);
  check("typed temperature never turns volts or percentages into degrees",!invalid.cpuTempValid);
  check("an explicit wrong reading type cannot replace valid CPU or GPU watts",
      invalid.cpuPowerValid&&invalid.packagePower==52&&invalid.gpuPowerW==60);
  titleRows.resize(invalidStart);targetPut(titleRows,40u,static_cast<unsigned>((invalidStart-rowStart)/316));
  addTyped("Core Temperatures","\xb0" "C",90,1);
  const auto cores=parse(titleRows);
  check("exact HWiNFO Core Temperatures works as fallback without changing watts",
      cores.cpuTempValid&&cores.tempC==90&&cores.cpuPowerValid&&cores.packagePower==52);
  addTyped("CPU Die (average)","C",70,1);
  check("existing CPU Die (average) still wins over the new core fallback",parse(titleRows).tempC==70);
  addTyped("CPU Package","C",74,1);
  const auto split=titleRows.size();add("CPU (Tctl)","C",83,0);
  const auto exact=titleRows.size();add("CPU (Tctl/Tdie)","C",65,0);
  add("CPU (Tdie)","C",87,0);
  check("exact AMD CPU (Tctl/Tdie) wins over hotter similarly named rows and CPU Package",parse(titleRows,nullptr,game.name).tempC==65);
  targetPut(titleRows,exact+284,151.);
  check("out-of-range combined reading does not replace the existing AMD fallback",parse(titleRows).tempC==87);
  titleRows.resize(split);targetPut(titleRows,40u,static_cast<unsigned>((split-rowStart)/316));
  const auto intel=parse(titleRows);
  const auto intelTop=json::parse(nativeMonitorTopPayloadText(intel,true,false,-1,-1,0,now,true,json::array(),0));
  check("Intel CPU Package and CPU Package Power publish as separate degrees and watts even with a hotter core fallback",
      intelTop["cpuTempValid"]==true&&intelTop["tempC"]==74&&intelTop["cpuPowerValid"]==true&&intelTop["tdpW"]==52);
  titleRows.resize(tempStart);targetPut(titleRows,40u,static_cast<unsigned>((tempStart-rowStart)/316));
 }
 {
  const auto start=titleRows.size();
  add("CPU Package Power","\t MiLLiWatTs\t ",53000,0);
  add("Total Graphics Power","\tW ",61,1);
  add("Gpu CoRe LoAd"," %\t",68,1);
  add("Framerate Presented (1% Low)","\t fPs ",81,10);
  add("Frame Time Presented (avg)"," \tmS ",8.33,10);
  const auto full=parse(titleRows,nullptr,game.name);
  NativeMonitorHw lean;
  bool unstable=false;
  const bool parsed=monitorParseHWiNFOView(titleRows.data(),titleRows.size(),lean,unstable,false,nullptr,game.name,false);
  check("frame projection retains padded units, GPU prefixes and the same selected FPS statistics",
      parsed&&!unstable&&lean.cpuPowerValid&&lean.packagePower==53&&lean.gpuPowerW==full.gpuPowerW&&
      lean.gpuLoad==full.gpuLoad&&lean.gpuLoad==68&&lean.fps==full.fps&&lean.fps1==full.fps1&&
      lean.frametimeMs==full.frametimeMs&&lean.fps1==81&&lean.frametimeMs==8.33);
  titleRows.resize(start);
  targetPut(titleRows,40u,static_cast<unsigned>((start-rowStart)/316));
 }
 auto converted=parse(titleRows);converted.useGpu(converted.gpuReadings.best());
 check("CPU and GPU normalized W and MHz survive native parsing",converted.cpuPowerValid&&converted.packagePower==52&&converted.cpuClockValid&&converted.freqMhz==4500&&converted.gpuPowerW==60&&converted.gpuClockMhz==1800);
 {
  const auto clockStart=titleRows.size();
  add("CoRe 12 ClOcK (PeRf #13)","GHz",4.75,0);targetPut(titleRows,titleRows.size()-316,6u);
  add("Core 0 T1 Effective Clock","MHz",7600,0);targetPut(titleRows,titleRows.size()-316,6u);
  add("Core 1 Clock (perf #2) memory","MHz",8500,0);targetPut(titleRows,titleRows.size()-316,6u);
  const auto coreClocks=parse(titleRows);
  check("nominal AMD perf rank suffix preserves clock units and excludes effective and memory clocks",
      coreClocks.cpuClockValid&&coreClocks.freqMhz==4750);
  titleRows.resize(clockStart);targetPut(titleRows,40u,static_cast<unsigned>((clockStart-rowStart)/316));
 }
 {
  const auto collisionStart=titleRows.size();
  add("Battery Power","W",-19,8);
  add("Remaining Time","min",75,8);
  add("FrAmErAtE CPU Package Power","W",160,9);
  add("Core 9 Clock Framerate","MHz",6100,9);
  add("Framerate Battery Power","W",-90,9);
  add("Framerate Remaining Time","min",120,9);
  add("Battery Power Framerate","fps",70,9);
  const auto collision=parse(titleRows);
  check("framerate labels cannot replace package watts, CPU clock or battery evidence",
      collision.cpuPowerValid&&collision.packagePower==52&&collision.cpuClockValid&&collision.freqMhz==4500&&
      collision.chargeWFound&&collision.chargeW==-19&&collision.remainMin==75);
  titleRows.resize(collisionStart);
  targetPut(titleRows,40u,static_cast<unsigned>((collisionStart-rowStart)/316));
 }
 {
  const auto batteryStart=titleRows.size();
  add("Battery Power","W",42,8);
  add("CoRe 0 t2 uSaGE","%",29,9);
  add("Core 12 T0 Utility","%",67,9);
  add("Core 6 C1 Residency","%",30,9);
  add("Core 1 Ratio","x",44,9);
  add("Core 2 Power","W",7,9);
  const auto known=parse(titleRows);
  check("complete unused core readings preserve package watts and single-battery charge",
      known.chargeWFound&&known.chargeW==42&&known.cpuPowerValid&&known.packagePower==52);
  add("Core 0 T0 Usage Battery Charge Rate","%",10,9);
  const auto decorated=parse(titleRows);
  check("decorated usage name still reaches multi-battery ambiguity detection",
      !decorated.chargeWFound&&decorated.chargeW==0);
  titleRows.resize(batteryStart);targetPut(titleRows,40u,static_cast<unsigned>((batteryStart-rowStart)/316));
 }
 check("known ASCII foreign caption cannot match a non-ASCII executable",!ymcc::monitorpresented::targetMatches(otherCaption,L"\u6e38\u620f.exe"));
 check("valid UTF-8 caption matches the known non-ASCII executable",ymcc::monitorpresented::match("PresentMon [\xe6\xb8\xb8\xe6\x88\x8f.exe]",L"\u6e38\u620f")==ymcc::monitorpresented::TargetMatch::Exact);
 char encoded[512];
 check("Big5 hardware display text transcodes to Traditional Chinese UTF-8",ymcc::monitorhwtext::display("GPU \xb7\xc5\xab\xd7",encoded,950)=="GPU \xe6\xba\xab\xe5\xba\xa6");
 check("the same legacy bytes are not guessed on an unrelated locale",ymcc::monitorhwtext::display("GPU \xb7\xc5\xab\xd7",encoded,1252).empty());
 check("decode Big5 before splitting a path, including a backslash trail byte",ymcc::monitorpresented::match("PresentMon [C:\\Games\\\xa5\x5c.exe]",L"\u529f",950)==ymcc::monitorpresented::TargetMatch::Exact);
 check("damaged/truncated or replacement-character hardware names are rejected",ymcc::monitorhwtext::display("GPU \xb7",encoded,950).empty()&&ymcc::monitorhwtext::display("GPU \xef\xbf\xbd",encoded,950).empty());
 add("CPU \xe5\xb0\x81\xe8\xa3\x9d\xe6\xba\xab\xe5\xba\xa6","\xa2\x4a",71,0);targetPut(titleRows,titleRows.size()-316,1u);
 add("GPU \xe6\xba\xab\xe5\xba\xa6","\xa2\x4a",65,1);targetPut(titleRows,titleRows.size()-316,1u);
 auto localized=parse(titleRows);localized.useGpu(localized.gpuReadings.best());
 check("typed Traditional Chinese original labels publish CPU package and GPU edge temperature",localized.cpuTempValid&&localized.tempC==71&&localized.gpuTempC==65);
 add("\xe6\xba\xab\xe5\xba\xa6","\xa2\x4a",90,0);targetPut(titleRows,titleRows.size()-316,1u);
 NativeMonitorHw detailed;bool detailUnstable=false;
 const bool detailOk=monitorParseHWiNFOView(titleRows.data(),titleRows.size(),detailed,detailUnstable,true);
 const auto evidence=detailed.cpuTemperatureCandidates.record(true,detailOk,detailed.cpuTempValid);
 check("detail distinguishes missing typed rows from unrecognized localized rows without raw labels",detailOk&&!detailUnstable&&evidence["typedTemperatureRows"]==3&&evidence["nonAsciiTypedTemperatureRows"]==3&&evidence["localizedTemperatureAliases"]==2&&evidence["eligible"]==1&&detailed.tempC==71);
 check("temperature-routing evidence remains absent when detailed logging is off",localized.cpuTemperatureCandidates.record(true,true,true)["reason"]=="not-collected");
 const char* big5Cpu="CPU \xab\xca\xb8\xcb\xb7\xc5\xab\xd7";
 const char* big5Gpu="GPU \xb7\xc5\xab\xd7";
 const char* gbkCpu="CPU \xb7\xe2\xd7\xb0\xce\xc2\xb6\xc8";
 const char* gbkGpu="GPU \xce\xc2\xb6\xc8";
 check("exact Big5/GBK temperature aliases work even when the system ANSI page differs",
  ymcc::monitorhwtext::temperatureLabel(big5Cpu,1252)=="CPU Package"&&ymcc::monitorhwtext::temperatureLabel(big5Gpu,65001)=="GPU Temperature"&&
  ymcc::monitorhwtext::temperatureLabel(gbkCpu,950)=="CPU Package"&&ymcc::monitorhwtext::temperatureLabel(gbkGpu,1252)=="GPU Temperature");
 const char* longAlias="GPU \xb7\xc5\xab\xd7 (hotspot)";
 check("cross-code-page aliases never pass partial matches",ymcc::monitorhwtext::temperatureLabel(longAlias,1252)==longAlias);
 add(big5Cpu,"C",76,0);targetPut(titleRows,titleRows.size()-316,1u);
 add(gbkGpu,"C",72,1);targetPut(titleRows,titleRows.size()-316,1u);
 auto mixedCodepages=parse(titleRows);mixedCodepages.useGpu(mixedCodepages.gpuReadings.best());
 check("mixed legacy encodings use the same native temperature routing",mixedCodepages.cpuTempValid&&mixedCodepages.tempC==76&&mixedCodepages.gpuTempC==72);
 add(gbkCpu,"C",87,0);targetPut(titleRows,titleRows.size()-316,5u);
 add(big5Gpu,"C",90,1);targetPut(titleRows,titleRows.size()-316,5u);
 auto wrongAliasKind=parse(titleRows);wrongAliasKind.useGpu(wrongAliasKind.gpuReadings.best());
 check("exact legacy labels do not bypass typed temperature admission",wrongAliasKind.tempC==76&&wrongAliasKind.gpuTempC==72);
 auto publishTop=[&]{return json::parse(nativeMonitorTopPayloadText(localized,true,false,-1,-1,0,now,true));};
 localized.gpuName={};constexpr char utf8Gpu[]="GPU \xe6\xba\xab\xe5\xba\xa6";memcpy(localized.gpuName.data(),utf8Gpu,sizeof(utf8Gpu));
 check("original UTF-8 hardware name survives the top JSON publication",publishTop()["gpuName"]==utf8Gpu);
 localized.gpuName={};localized.gpuName[0]=static_cast<char>(0xff);
 const auto badNameTop=publishTop();
 check("malformed hardware name clears its field without losing temperatures",badNameTop["gpuName"].is_null()&&badNameTop["tempC"]==71&&badNameTop["gpuTempC"]==65);
 constexpr unsigned v2Cap=48+10*392+264;
 auto unicodeCaption=targetBuffer("PresentMon [??.exe]",392);
 constexpr char realCaption[]="PresentMon [\xe6\xb8\xb8\xe6\x88\x8f.exe]";
 memcpy(unicodeCaption.data()+v2Cap,realCaption,sizeof(realCaption));
 auto unicodeHw=parse(unicodeCaption,&reuse,L"\u6e38\u620f");
 check("SM2 v2 reads the official UTF-8 caption, not the lossy ANSI field",std::string_view(unicodeHw.fpsTargetCaption.data())==realCaption&&ymcc::monitorpresented::match(unicodeHw.fpsTargetCaption.data(),L"\u6e38\u620f")==ymcc::monitorpresented::TargetMatch::Exact);
 memset(unicodeCaption.data()+v2Cap,0,128);memcpy(unicodeCaption.data()+v2Cap,"PresentMon [foreign.exe]",sizeof("PresentMon [foreign.exe]"));
 const auto foreignUtf8=parse(unicodeCaption,&reuse,L"\u6e38\u620f");
 check("same-poll change of UTF-8 caption invalidates reuse and is conclusive",ymcc::monitorpresented::match(foreignUtf8.fpsTargetCaption.data(),L"\u6e38\u620f")==ymcc::monitorpresented::TargetMatch::Foreign);
 targetRaceView=&unicodeCaption;targetRaceOffset=v2Cap;NativeMonitorHw v2Raced;bool v2Unstable=false;
 const bool v2Accepted=monitorParseHWiNFOView(unicodeCaption.data(),unicodeCaption.size(),v2Raced,v2Unstable);
 targetRaceView=nullptr;check("changed selected UTF-8 caption rejects a torn sample",!v2Accepted&&v2Unstable);
 auto lossy=targetBuffer("PresentMon [??.exe]",392);memcpy(lossy.data()+v2Cap,"PresentMon [\xff.exe]",sizeof("PresentMon [\xff.exe]"));
 check("malformed UTF-8 uses the ANSI caption without a false foreign verdict",ymcc::monitorpresented::match(parse(lossy).fpsTargetCaption.data(),L"\u6e38\u620f")==ymcc::monitorpresented::TargetMatch::Unknown);
 targetPut(unicodeCaption,4u,1u);check("old layout version ignores the extension even when stride is long",std::string_view(parse(unicodeCaption).fpsTargetCaption.data())=="PresentMon [??.exe]");
 const auto temperatureV2=[&](unsigned version,const char* legacy,const char* utf8,unsigned kind){
  auto rows=targetBuffer("PresentMon [Cyberpunk2077.exe]",392);rows.resize(48+12*392+2*460);std::fill(rows.begin()+48+12*392,rows.end(),0);
  targetPut(rows,4u,version);targetPut(rows,36u,460u);targetPut(rows,40u,2u);
  for(unsigned i=0;i<2;++i){const auto at=48+12*392+i*460;targetPut(rows,at,kind);targetPut(rows,at+4,i);const char* label=i?"GPU Temperature":"CPU Package";memcpy(rows.data()+at+12,label,strlen(label));memcpy(rows.data()+at+268,legacy,strlen(legacy));memcpy(rows.data()+at+444,utf8,strlen(utf8));targetPut(rows,at+284,122.);}
  auto packet=parse(rows);packet.useGpu(packet.gpuReadings.best());return packet;
 };
 const auto officialF=temperatureV2(2,"?","\xe2\x84\x89",1);
 const auto legacyF=temperatureV2(1,"?F","",1);
 const auto suffixF=temperatureV2(2,"","?F",1);
 check("v2 Fahrenheit suffix survives empty legacy units",suffixF.cpuTempValid&&suffixF.tempC==50&&suffixF.gpuTempC==50);
 const auto clearC=temperatureV2(2,"C","?F",1);
 check("v2 lossy suffix cannot override explicit Celsius",clearC.cpuTempValid&&clearC.tempC==122&&clearC.gpuTempC==122);
 const auto wattsF=temperatureV2(2,"W","?F",1);
 check("v2 lossy Fahrenheit cannot override watts",!wattsF.cpuTempValid&&wattsF.gpuTempC<0);
 const auto suffixW=temperatureV2(2,"?F","?W",1);
 check("v2 watt suffix vetoes legacy Fahrenheit",!suffixW.cpuTempValid&&suffixW.gpuTempC<0);
 check("lost degree sign keeps Fahrenheit",legacyF.cpuTempValid&&legacyF.tempC==50&&legacyF.gpuTempC==50);
 const auto lossyW=temperatureV2(2,"?W","C",1);
 check("a watt suffix vetoes v2 Celsius despite a lossy prefix",!lossyW.cpuTempValid&&lossyW.gpuTempC<0);
 check("UTF-8 Fahrenheit corrects a lossy legacy unit in CPU and GPU",officialF.cpuTempValid&&officialF.tempC==50&&officialF.gpuTempC==50);
 const auto invalidUnit=temperatureV2(2,"F","\xa2\x4a",1);
 check("legacy bytes in the UTF-8 unit slot do not override recognized fallback",invalidUnit.cpuTempValid&&invalidUnit.tempC==50&&invalidUnit.gpuTempC==50);
 const auto legacyVersion=temperatureV2(1,"C","\xe2\x84\x89",1);
 check("legacy SM2 reader keeps the old temperature unit",legacyVersion.cpuTempValid&&legacyVersion.tempC==122&&legacyVersion.gpuTempC==122);
 const auto wrongType=temperatureV2(2,"?","\xe2\x84\x89",2);
 check("a UTF-8 degree unit cannot turn a different reading type into a temperature",!wrongType.cpuTempValid&&wrongType.gpuTempC<0);
 const auto wattsV2=temperatureV2(2,"C","W",1);
 check("explicit UTF-8 watts veto a legacy Celsius field",!wattsV2.cpuTempValid&&wattsV2.gpuTempC<0);
 const auto wattsLegacy=temperatureV2(2,"mW","C",1);
 check("explicit legacy milliwatts cannot be overwritten by UTF-8 Celsius",!wattsLegacy.cpuTempValid&&wattsLegacy.gpuTempC<0);
 {
  auto rows=targetBuffer("PresentMon [Cyberpunk2077.exe]",392);
  constexpr std::size_t start=48+12*392,step=460;
  rows.resize(start);rows.resize(start+2*step);
  targetPut(rows,36u,460u);targetPut(rows,40u,2u);
  targetPut(rows,start,1u);targetPut(rows,start+step,5u);
  memcpy(rows.data()+start+12,"CPU Package",12);memcpy(rows.data()+start+step+12,"CPU Package Power",18);
  targetPut(rows,start+284,67.);targetPut(rows,start+step+284,41.);
  rows[start+268]='C';rows[start+step+268]='W';
  ymcc::monitorparse::Reuse<NativeMonitorHw> units;units.begin(1);units.bindSource(0);
  const auto sample=[&](char temperatureUnit,char powerUnit){
   rows[start+444]=temperatureUnit;rows[start+step+444]=powerUnit;
   return json::parse(nativeMonitorTopPayloadText(parse(rows,&units),true,false,-1,-1,0,now,true,json::array(),0));
  };
  const auto good=sample('C','W'),warm=sample('C','W'),noTemp=sample('W','W'),noPower=sample('C','C'),restored=sample('C','W');
  unitSamples=json::array({good,warm,noTemp,noPower,restored});
  check("same-poll temperature unit change clears degrees but retains package watts",
      !noTemp.at("cpuTempValid").get<bool>()&&noTemp["cpuPowerValid"]==true&&noTemp["tdpW"]==41);
  check("same-poll power unit change clears watts but retains package temperature",
      !noPower.at("cpuPowerValid").get<bool>()&&noPower["cpuTempValid"]==true&&noPower["tempC"]==67);
  check("same-poll unit recovery restores both fields",units.hasPacket()&&good==warm&&restored==good&&good["tdpW"]==41&&good["tempC"]==67);
  {
   auto table=rows;
   MonitorFreshnessState freshness;
   long long last=0;
   for(unsigned dt:{0u,5000u,6000u,7000u}){
    const auto at=now+dt;
    if(dt==7000){targetPut(table,12,at/1000);targetPut(table,start+284,55.);targetPut(table,start+step+284,29.);}
    const auto hw=parse(table,&units);
    const auto poll=hw.producerPollTime;
    const bool fresh=!monitorFreshnessTick(freshness,poll,hw.producerPeriodMs,dt,monitorProducerAgeMs(poll,at));
    const bool healthy=monitorHwHealthyVerdict(true,hw.sharedOk,poll,fresh);
    last=monitorDisplayTimestampMs(true,hw.sharedOk,poll,fresh,at,last);
    const auto top=json::parse(nativeMonitorTopPayloadText(hw,true,false,-1,-1,23,last,healthy,json::array({20,26}),at,{},0,0,{},{},{},{},true,at));
    clockSamples.push_back({{"at",at},{"top",top}});
   }
   check("a repeated HW poll cannot renew temperature or power at +5s",clockSamples[1]["top"]["ts"]==now);
   check("the first expired HW packet keeps the original observation time",clockSamples[2]["top"]["hwDown"]==true&&clockSamples[2]["top"]["ts"]==now);
   check("independent Windows CPU timestamps advance during the stall",clockSamples[2]["top"]["cpuUsageTs"]==now+6000&&clockSamples[2]["top"]["coreUsageTs"]==now+6000);
   check("a new HW poll replaces both readings",clockSamples[3]["top"]["ts"]==now+7000&&clockSamples[3]["top"]["tempC"]==55&&clockSamples[3]["top"]["tdpW"]==29);
  }
  const auto powerAt=start+step;
  rows[powerAt+444]='m';rows[powerAt+445]='W';
  check("contradictory W and mW scales never apply a thousandfold conversion",!parse(rows,&units).cpuPowerValid);
  targetPut(rows,powerAt,0u);targetPut(rows,start,0u);rows[powerAt+445]=0;
  const auto untyped=sample('W','C');
  check("untyped rows cannot bypass v2 unit conflicts",untyped["cpuTempValid"]==false&&untyped["cpuPowerValid"]==false);
 }
 {
  auto rows=targetBuffer("PresentMon [Cyberpunk2077.exe]");
  constexpr std::size_t readStart=48+12*268,stride=316;
  auto addTemp=[&](std::uint32_t i,std::uint32_t slot,const char* name,double value){
   rows.resize(readStart+std::size_t(i+1)*stride);targetPut(rows,40u,i+1);
   const auto at=readStart+i*stride;targetPut(rows,at,1u);targetPut(rows,at+4,slot);
   memcpy(rows.data()+at+12,name,strlen(name));rows[at+268]='C';targetPut(rows,at+284,value);
  };
  addTemp(3,0,"CPU \xab\xca\xb8\xcb\xb7\xc5\xab\xd7",66.);
  addTemp(4,1,"GPU \xae\xd6\xa4\xdf\xb7\xc5\xab\xd7",52.);
  ymcc::monitorparse::Reuse<NativeMonitorHw> tempReuse;tempReuse.begin(1);tempReuse.bindSource(0);
  const auto cold=parse(rows,&tempReuse),warm=parse(rows,&tempReuse);
  check("localized temperature validity survives a real warm parse cache",tempReuse.hasPacket()&&cold.cpuTempValid&&warm.cpuTempValid&&warm.tempC==66&&warm.gpuTempC==52);
  targetPut(rows,readStart+3*stride+4,12u);targetPut(rows,readStart+4*stride+4,UINT32_MAX);
  const auto invalid=parse(rows,&tempReuse);
  check("out-of-table typed temperature slots cannot republish cached values even in the same poll",!invalid.cpuTempValid&&invalid.gpuTempC<0&&invalid.fps==cold.fps);
  NativeMonitorHw diagnostic;bool unstable=false;
  const bool parsed=monitorParseHWiNFOView(rows.data(),rows.size(),diagnostic,unstable,true,&tempReuse);
  const auto detail=diagnostic.cpuTemperatureCandidates.record(true,parsed,diagnostic.cpuTempValid,true);
  check("fresh diagnostic mode counts rejected slots without storing their labels",parsed&&!unstable&&detail["invalidTypedTemperatureSlots"]==2&&
    detail["missingTemperatureOriginalLabels"]["cpu"]["rows"].empty()&&detail["missingTemperatureOriginalLabels"]["gpu"]["rows"].empty());
  targetPut(rows,readStart+3*stride+4,0u);targetPut(rows,readStart+4*stride+4,1u);
  const auto restored=parse(rows,&tempReuse);
  check("restored slots recover both temperatures without resetting FPS",restored.cpuTempValid&&restored.tempC==66&&restored.gpuTempC==52&&restored.fps==cold.fps);
 }
 ymcc::monitorgpu::Device malformedGpu;malformedGpu.key.name[0]=static_cast<char>(0xff);malformedGpu.memory.used=43;
 ymcc::monitorgpu::Readings blankReadings;bool safeDetail=false;
 try{const auto detail=json::parse(ymcc::monitordetail::gpuMemoryEvidence(&malformedGpu,true,blankReadings).dump());safeDetail=detail["sensorName"].is_null()&&detail["rawUsedMb"]==43;}catch(...){}
 check("high-frequency evidence preserves numeric GPU data and never emits malformed name bytes",safeDetail);
 bool ok=true;for(const auto& c:cases)ok=ok&&c["ok"].get<bool>();std::ofstream(argv[1])<<json({{"ok",ok},{"checks",cases.size()},{"cases",cases},{"unitSamples",unitSamples},{"clockSamples",clockSamples},{"mixedSamples",mixedSamples},{"actualParser",true},{"actualWorkerHardwareBranch",true},{"extraProcessQueries",0},{"physicalSteamXboxDualDisplayValidation",false}}).dump(2);return ok?0:1;
}
