#include "monitor_gpu_memory_evidence.h"
#include "monitor_lossless_output.h"
#include "fixtures/monitor_lossless_window_seam.h"
namespace ymcc::monitorlossless {
static Output fixtureLossless;
static bool useLiveLossless=false;
static std::optional<monitor_lossless_fixture::Change> useSimulatedWin32;
static monitor_lossless_fixture::Readback windowProbe{};
static unsigned simulatedProbes=0;
static Output targetFindOutput(DWORD pid,std::uint64_t birth,std::uint64_t poll){
 if(useSimulatedWin32){
  ++simulatedProbes;
  windowProbe=monitor_lossless_fixture::find(pid,birth,poll,*useSimulatedWin32);
  return windowProbe.proof;
 }
 return useLiveLossless?findOutput(pid,birth,poll):pid==2077&&birth==99?fixtureLossless:Output{};
}
}
// Compile the actual parser and ordinary worker's hardware-admission branch.
struct TargetGame {std::uint64_t pid=2077,processCreated=99;std::wstring name=L"cyberpunk2077";};
static std::string W2U(const std::wstring& s){return {s.begin(),s.end()};}
static void targetOrdinary(ymcc::monitorframe::Output& frameOutput,const NativeMonitorHw& hw,const TargetGame& game,std::uint64_t nowMs){
 bool hwReadable=true,hwFresh=true;
 const bool hwHealthy=monitorHwHealthyVerdict(hwReadable,hw.sharedOk,hw.producerPollTime,hwFresh);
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
  const auto proof=findOutput(pid,birth,hw.producerPollTime);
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
 if(argc!=2)return 2;constexpr std::uint64_t now=1700000000000ULL;TargetGame game;json cases=json::array();
 auto check=[&](const std::string& name,bool ok){cases.push_back({{"name",name},{"ok",ok}});if(!ok)std::cerr<<name<<'\n';};
 auto parse=[&](std::vector<BYTE>&b,ymcc::monitorparse::Reuse<NativeMonitorHw>* reuse=nullptr,std::wstring_view target={}){NativeMonitorHw hw;bool unstable=false;const bool ok=monitorParseHWiNFOView(b.data(),b.size(),hw,unstable,false,reuse,target);if(!ok||unstable)throw std::runtime_error("valid target fixture rejected");return hw;};
 auto correct=targetBuffer("PresentMon [Cyberpunk2077.exe]");auto hw=parse(correct);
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
 }
 for(const char* other:{"YeManCC.exe","msedgewebview2.exe","steamwebhelper.exe","GameBar.exe","XboxPcApp.exe","dwm.exe","Among Us.exe"}){
  const auto caption=std::string("PresentMon [")+other+"]";auto b=targetBuffer(caption.c_str());auto wrong=parse(b);ymcc::monitorframe::Output o;o.bind(game.pid,game.processCreated,now-10000);targetOrdinary(o,wrong,game,now);
  check(std::string("known foreign process is not relabeled as game: ")+other,o.packet(now).is_null());
 }
 for(const char* caption:{"", "PresentMon", "Custom caption", "PresentMon [CYBERPUNK2077.EXE]"}){
  auto b=targetBuffer(caption);auto legacy=parse(b);ymcc::monitorframe::Output o;o.bind(game.pid,game.processCreated,now-10000);targetOrdinary(o,legacy,game,now);auto q=o.packet(now);
  check(std::string("unknown/custom or equivalent case caption remains compatible: ")+caption,q.is_object()&&q["fpsSource"]=="hwinfo-presented");
 }
 auto shortTable=targetBuffer("",136);auto shortHw=parse(shortTable);check("legacy short sensor record stays compatible without a caption read",shortHw.fpsTargetCaption[0]==0&&ymcc::monitorpresented::targetMatches(shortHw.fpsTargetCaption.data(),game.name));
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
 auto actual=multiOut.packet(now);check("worker publishes game Presented rather than Displayed",actual["fps"]==120&&actual["fpsSource"]=="hwinfo-presented");
 const auto top=json::parse(nativeMonitorTopPayloadText(multi,true,false,-1,-1,0,now,true,json::array(),0,{},0,0,{},{},{},{},true,0,nullptr,game.pid,game.processCreated,W2U(game.name)));
 check("background packet still reports independently selected Displayed",top["displayedFramerate"]["fps"]==61&&top["displayedFramerate"]["fps1"]==46&&top["displayedFramerate"]["source"]=="hwinfo-displayed");
 auto noPresented=multi;noPresented.fps=0;
 ymcc::monitorframe::Output displayRescue;displayRescue.bind(game.pid,game.processCreated,now-10000);targetOrdinary(displayRescue,noPresented,game,now);
 const auto rescue=displayRescue.packet(now);check("missing Presented uses same-game Displayed with its own LOW and no foreign curve",rescue["fps"]==61&&rescue["fpsSource"]=="hwinfo-displayed"&&rescue["fps1"]==46&&!rescue.contains("frametime"));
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
 auto converted=parse(titleRows);converted.useGpu(converted.gpuReadings.best());
 check("CPU and GPU normalized W and MHz survive native parsing",converted.cpuPowerValid&&converted.packagePower==52&&converted.cpuClockValid&&converted.freqMhz==4500&&converted.gpuPowerW==60&&converted.gpuClockMhz==1800);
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
 check("UTF-8 Fahrenheit corrects a lossy legacy unit in CPU and GPU",officialF.cpuTempValid&&officialF.tempC==50&&officialF.gpuTempC==50);
 const auto invalidUnit=temperatureV2(2,"F","\xa2\x4a",1);
 check("legacy bytes in the UTF-8 unit slot do not override recognized fallback",invalidUnit.cpuTempValid&&invalidUnit.tempC==50&&invalidUnit.gpuTempC==50);
 const auto legacyVersion=temperatureV2(1,"C","\xe2\x84\x89",1);
 check("legacy SM2 reader keeps the old temperature unit",legacyVersion.cpuTempValid&&legacyVersion.tempC==122&&legacyVersion.gpuTempC==122);
 const auto wrongType=temperatureV2(2,"?","\xe2\x84\x89",2);
 check("a UTF-8 degree unit cannot turn a different reading type into a temperature",!wrongType.cpuTempValid&&wrongType.gpuTempC<0);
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
 bool ok=true;for(const auto& c:cases)ok=ok&&c["ok"].get<bool>();std::ofstream(argv[1])<<json({{"ok",ok},{"checks",cases.size()},{"cases",cases},{"actualParser",true},{"actualWorkerHardwareBranch",true},{"extraProcessQueries",0},{"physicalSteamXboxDualDisplayValidation",false}}).dump(2);return ok?0:1;
}
