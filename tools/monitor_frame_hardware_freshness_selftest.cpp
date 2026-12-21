// Production Output and exact ordinary-lane admission; no device or timing benchmark.
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iostream>
#include <limits>
#include <new>
#include "../deps/json/json.hpp"
using json=nlohmann::json;
static bool track=false;
static unsigned long long allocations=0;
void* operator new(std::size_t n){if(track)++allocations;auto* p=std::malloc(n?n:1);if(!p)throw std::bad_alloc();return p;}
void* operator new[](std::size_t n){return ::operator new(n);}
void operator delete(void* p)noexcept{std::free(p);}
void operator delete[](void* p)noexcept{std::free(p);}
void operator delete(void* p,std::size_t)noexcept{std::free(p);}
void operator delete[](void* p,std::size_t)noexcept{std::free(p);}
#include "../native/monitor_frame_output.h"
#include "../native/monitor_presented_target.h"
using namespace ymcc::monitorframe;
struct Hw {
 std::array<char,128> fpsTargetCaption{},displayedTargetCaption{};
 bool sharedOk=true,fpsSensor=true,cpuPowerValid=true,periodKnown=true,fps1Exact=true,producerBehind=false;
 std::uint32_t presentedGroupId=0, displayedGroupId=0, fpsSensorIndex=0,displayedSensorIndex=UINT32_MAX;
 std::uint64_t producerPollTime=0,producerPeriodMs=3000;
 double fps=120,fps1=90,displayedFps=-1,displayedFps1=-1,gpuLoad=97,packagePower=31,frametimeMs=8.3;
 double presentedLowAtDisplayed=-1,displayedLowAtPresented=-1;
 ymcc::monitorpresented::CompositorReadings lossless;
};
struct Game {std::uint64_t pid=77,processCreated=99;std::wstring name=L"fixture";};
// The ordinary worker branch also contains the compositor gate. Ordinary-lane
// fixtures supply no compositor window and use a stable collection epoch.
namespace ymcc::monitorlossless {
using Output=std::array<std::uint64_t,3>;
static Output findOutput(std::uint64_t, std::uint64_t, std::uint64_t,
                         const auto&, const char**) { return {}; }
}
static void ordinary(Output& frameOutput,Hw hw,const Game& game,std::uint64_t nowMs,bool hwReadable=true,bool hwFresh=true){
    const bool hwHealthy=monitorHwHealthyVerdict(hwReadable,hw.sharedOk,hw.producerPollTime,hwFresh);
    const auto collectionPowerCurrent=[] { return true; };
    const auto gameNameUtf8=[&] { return std::string(game.name.begin(),game.name.end()); };
    const char* losslessWindowEvidence="not-probed";
    do {
    const std::optional<ymcc::monitorlossless::Output> controlOutput;
        // YMCC_HARDWARE_BRANCH
    } while(false);
}
int main(int argc,char** argv){
 if(argc!=2)return 2;
 constexpr std::uint64_t t=1700000000000ULL;
 json checks=json::array(),packets=json::array();
 const auto check=[&](const char* n,bool ok){checks.push_back({{"name",n},{"ok",ok}});if(!ok)std::cerr<<n<<'\n';};
 const auto record=[&](const char* n,Output& o,std::uint64_t at){auto p=o.packet(at);packets.push_back({{"name",n},{"at",at},{"packet",p}});return p;};
 const auto caption=[](auto& field,const char* value){std::strcpy(field.data(),value);};
 Hw hw;hw.producerPollTime=t/1000;Game game;
 caption(hw.fpsTargetCaption,"PresentMon [fixture.exe]");
 Output o;o.bind(77,99,t-10000);ordinary(o,hw,game,t);
 auto p=record("initial",o,t);
 check("hardware proof uses producer age and the existing health budget",p["gpu"]==97&&p["packagePower"]==31&&p["hardwareObservedAt"]==t&&p["hardwareValidUntil"]==t+6000&&p["hardwarePollPeriodMs"]==3000);
 p=record("expired-hardware",o,t+10001);
 check("expired HWiNFO frames produce no FPS packet",p.is_null());
 hw.producerPollTime=(t+10000)/1000;hw.fpsSensor=false;hw.gpuLoad=46;hw.packagePower=22.5;
 ordinary(o,hw,game,t+10001);p=record("healthy-hardware-missing-fps",o,t+10001);
 check("healthy metrics alone do not recreate expired FPS",p.is_null());
 Output noFps;noFps.bind(77,99,t-10000);ordinary(noFps,hw,game,t+10001);
 check("metrics alone do not create the first FPS packet",noFps.packet(t+10001).is_null());
 hw.fpsSensor=true;hw.fps=240;hw.fps1=150;hw.producerPollTime=(t+11000)/1000;
 ordinary(noFps,hw,game,t+11000);p=record("presented-restored",noFps,t+11000);
 check("fresh matching HWiNFO restores FPS, LOW and metrics",p["fps"]==240&&p["fpsSource"]=="hwinfo-presented"&&p["fps1"]==150&&p["gpu"]==46&&p["packagePower"]==22.5);
 Hw recovery=hw;
 ordinary(o,recovery,game,t+11000);ordinary(o,recovery,game,t+11001,false);
 check("unreadable data withdraws the previously valid packet immediately",o.packet(t+11001).is_null());
 ordinary(o,recovery,game,t+11002);
 check("a retired poll cannot immediately restore the packet",o.packet(t+11002).is_null());
 recovery.producerPollTime=(t+12000)/1000;
 ordinary(o,recovery,game,t+12000);
 check("a new matching poll restores the packet",!o.packet(t+12000).is_null());
 ordinary(o,recovery,game,t+12001,true,false);
 check("readable but stale data still withdraws the packet",o.packet(t+12001).is_null());
 hw.cpuPowerValid=false;ordinary(noFps,hw,game,t+11001);p=noFps.packet(t+11001);
 check("absent CPU power is not fabricated as a measured zero",p["gpu"]==46&&p["packagePower"]==-1);
 noFps.invalidateHardwareMetrics();p=noFps.packet(t+11002);
 check("metric withdrawal does not alter valid Presented FPS or LOW",p["gpu"].is_null()&&p["fps"]==240&&p["fps1"]==150);
 Output period;period.bind(77,99,t-10000);period.hardware(t/1000,120,90,40,20,"fixture",t,8.3,1000);
 period.hardwareMetrics(t/1000,41,21,"fixture",t+1000,60000);p=record("same-poll-period-correction",period,t+1000);
 check("period correction cannot extend an original metrics deadline",p["gpu"]==41&&p["hardwareValidUntil"]==t+5000&&p["hardwarePollPeriodMs"]==1000);
 const auto stable=p;
 period.hardwareMetrics((t-1000)/1000,99,99,"old",t+1000,1000);
 period.hardwareMetrics((t+10000)/1000,99,99,"future",t+1000,1000);
 check("older and future hardware receipts cannot replace accepted metrics or game",period.packet(t+1000)==stable);
 p=record("exact-metric-expiry",period,t+5000);
 check("proof expires at the original deadline",p.is_null()||(p["gpu"].is_null()&&p["packagePower"]==-1));
 Output clean;clean.bind(77,99,t-10000);clean.hardwareMetrics(t/1000,40,20,"fixture",t,3000);
 check("metrics alone never create an FPS packet",clean.packet(t).is_null());
 clean.bind(77,100,t+1000);clean.hardware(t/1000,120,90,40,20,"fixture",t+1001,8.3,3000);
 check("new process lifetime cannot inherit an old poll",record("pid-reuse",clean,t+1001).is_null());
 for(const auto invalid:{-1.0,2001.0,std::numeric_limits<double>::quiet_NaN(),std::numeric_limits<double>::infinity()}){
  clean.hardware((t+2000)/1000,120,90,invalid,invalid,"fixture",t+2000,8.3,3000);p=clean.packet(t+2000);
  check("invalid hardware values remain absent",p["gpu"].is_null()&&p["packagePower"]==-1);
 }
 Output clock;clock.bind(77,99,t-10000);clock.hardware(t/1000,120,90,40,20,"fixture",t,8.3,3000);
 check("clock before observation cannot use a packet",clock.packet(t-1).is_null());
 Output workerFps;workerFps.bind(77,99,t-10000);
 Hw corrected=hw;corrected.producerPollTime=t/1000;corrected.producerPeriodMs=2000;
 ordinary(workerFps,corrected,game,t);
 const auto originalDeadline=workerFps.packet(t)["fpsValidUntil"].get<std::uint64_t>();
 corrected.producerPeriodMs=60000;corrected.fps=130;
 ordinary(workerFps,corrected,game,t+100);
 p=record("worker-same-poll-correction",workerFps,t+101);
 check("worker admits value correction without renewing FPS proof",p["fps"]==130&&p["fpsValidUntil"]==originalDeadline&&p["fpsPollPeriodMs"]==2000);
 ordinary(workerFps,corrected,game,originalDeadline+1);
 p=record("worker-expired-fps",workerFps,originalDeadline+2);
 check("worker reread cannot extend the original deadline",p.is_null());
 Output mismatched;mismatched.bind(77,99,t-10000);
 Hw current=corrected;ordinary(mismatched,current,game,t);
 check("matching poll has an original curve",mismatched.packet(t).contains("frameTimes"));
 caption(current.fpsTargetCaption,"PresentMon [dwm.exe]");
 ordinary(mismatched,current,game,t+100);
 check("a foreign caption retires original FPS, LOW and curve immediately",mismatched.packet(t+100).is_null());
 caption(current.fpsTargetCaption,"PresentMon [fixture.exe]");
 current.producerPollTime=(t+1000)/1000;current.fps1Exact=false;current.frametimeMs=-1;
 ordinary(mismatched,current,game,t+1000);p=mismatched.packet(t+1000);
 check("restoration does not reuse the retired LOW or curve",p["fps"]==130&&p["fps1"]==-1&&!p.contains("frameTimes"));
 Output displayed;displayed.bind(77,99,t-10000);
 Hw display;display.producerPollTime=t/1000;display.fpsSensor=false;display.displayedSensorIndex=1;display.displayedFps=144;display.displayedFps1=92;
 caption(display.displayedTargetCaption,"PresentMon [fixture.exe]");
 ordinary(displayed,display,game,t);p=record("worker-displayed-fallback",displayed,t);
 check("worker allows a valid displayed-only FPS and LOW",p["fps"]==144&&p["fpsSource"]=="hwinfo-displayed"&&p["fps1"]==92&&p["fps1Source"]=="hwinfo-displayed-1percent-low");
 const std::string title="steady";Output budget;budget.bind(77,99,t-10000);budget.hardware(t/1000,120,90,40,20,title,t,8.3,3000);allocations=0;track=true;
 for(std::uint64_t i=1;i<=300;++i){const auto at=t+i*1000;budget.hardwareMetrics(at/1000,40,20,title,at,3000);budget.hardware(at/1000,120,90,40,20,title,at,8.3,3000);}
 track=false;if(allocations)std::cerr<<"steady receipt allocations: "<<allocations<<'\n';check("300 ordinary receipts with separate metrics require no new heap allocations",allocations==0);
 const auto steadyAllocations=allocations;
 Output idle;
 idle.bind(77,99,t-10000);
 idle.hardware(t/1000,120,90,40,20,title,t,8.3,3000);
 std::string wire;
 idle.writePacketText(t,wire);
 const bool active=!wire.empty();
 idle.bind(0,0,t+100);
 idle.writePacketText(t+100,wire);
 check("losing the game withdraws the serialized packet immediately",active&&wire.empty());
 allocations=0;track=true;
 for(std::uint64_t i=1;i<=300;++i)idle.bind(0,0,t+100+i);
 track=false;
 const auto idleAllocations=allocations;
 if(idleAllocations)std::cerr<<"no-game bind allocations: "<<idleAllocations<<'\n';
 check("steady no-game observations never rebuild the empty packet",idleAllocations==0);
 idle.bind(77,99,t+500);
 idle.hardware(t/1000,120,90,40,20,title,t+600,8.3,3000);
 const bool rejected=idle.packet(t+600).is_null();
 idle.hardware(t/1000+1,130,-1,40,20,title,t+1100,7.7,3000);
 const auto reentered=idle.packet(t+1100);
 check("reentering the same game requires a newer poll and a clean curve",
       rejected&&reentered["fps"]==130&&reentered["fps1"]==-1&&reentered["frameTimes"]==json::array({7.7}));
 bool ok=true;for(const auto& c:checks)ok=ok&&c["ok"].get<bool>();
 std::ofstream(argv[1])<<json({{"ok",ok},{"checks",checks},{"packets",packets},{"steadyReceipts",300},{"steadyAllocations",steadyAllocations},{"idleBinds",300},{"idleAllocations",idleAllocations},{"realHardwareOrRtssReads",false},{"timingOrCpuPercentageMeasured",false}}).dump(2)<<'\n';return ok?0:1;
}
