// Read-only SD replay against the real native tail comparator and 16-copy limit.
// No devices, application, writer thread or product log output.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {withHwinfoFixtureOutput,resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const root=path.resolve(import.meta.dirname,'..');
assert.equal(process.argv.length,2);
assert.equal(path.relative(root,process.cwd()),'');
const cpp=String.raw`
#include <iostream>
#include <cstdlib>
#include <algorithm>
#include <mutex>
#include <deque>
#include "input_capture_log_evidence.h"
using namespace ymcc::logging;
using json=nlohmann::json;
// Reuse the actual queue and its producer, but detach in memory on a
// deterministic schedule. No changes to product timers or writer code.
#include "queue.inc"
#include "recovery_resume_commit.h"
// Only the two pure decision paths from main.cpp. No timer or device API.
// Synthetic owner state is not inferred from legacy ZIP timestamps.
enum class YmccFamily { Other, ValveSteamDeck };
enum class PowerLifecycle { Ready, Suspended };
static struct {bool resolved=true;YmccFamily family=YmccFamily::ValveSteamDeck;} g_machineIdentity;
static struct {bool isolated=false;} g_aiFanMockSession;
static std::atomic<bool> g_inputCaptureStop{false};
static std::atomic<unsigned long long> g_sharedPowerSuspendSerial{9};
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static struct {bool pending=false;bool pendingSuspend()const{return pending;}} g_sleepPowerDispatch;
static unsigned long long currentPowerGeneration(){return 7;}
#include "storm.inc"
// Exercise the actual owner branch with inert timer calls. No WinMM linkage.
using UINT=unsigned;
using HANDLE=void*;
using MMRESULT=unsigned;
constexpr MMRESULT TIMERR_NOERROR=0;
static std::atomic<bool> g_captureMmTimerRetired{false};
static std::atomic<unsigned long long> g_captureStormPower{0};
static ymcc::sleeppower::RecoveryResumeCommit g_recoveryResumeCommit;
static bool g_inputCaptureOwnerDispatchesBus=false;
static unsigned kills,arms,mode,logged,recorded;
static json receipt;
static unsigned long long GetTickCount64(){return 200;}
static MMRESULT timeKillEvent(UINT id){
    if(id!=17)std::exit(47);
    ++kills;
    if(mode==2)g_inputCaptureStop=true;
    return mode==1?11:0;
}
// Fake platform boundary; compile the actual timer selection and cleanup.
using DWORD=unsigned;using DWORD_PTR=std::uintptr_t;using LONG=long;using LONGLONG=long long;
struct LARGE_INTEGER {LONGLONG QuadPart;};
constexpr unsigned TIME_PERIODIC=1,TIME_KILL_SYNCHRONOUS=256,TIMER_ALL_ACCESS=0x1f0003,TIMERR_NOCANDO=97;
constexpr bool FALSE=false;
constexpr unsigned kInputCaptureGamepadPublishIntervalMs=8;
// Real locked admission predicate; scripted microsecond arrivals, no clock sleeps.
#include "backlog.inc"
// Same starting gap and same dense input. Only the spacing before the
// burst changes. Callback timestamps are synthetic, never recovered from BUS rows.
static int expiryControl(){
    constexpr unsigned long long gap=123314847000ULL;
    Backlog seeded;
    seeded.admit(17,41,0);
    if(!seeded.admit(17,41,gap)||seeded.credit!=gap/8000-2)return 86;
    for(unsigned delay:{250000u,250001u}){
        auto state=seeded;
        for(unsigned i=4;i>0;--i)if(!state.admit(17,41,gap+delay-i))return 87;
        if(state.admit(17,41,gap+delay)!=(delay>250000))return 88;
        if(state.credit!=(delay==250000?seeded.credit-1:0))return 89;
    }
    auto refreshed=seeded;
    for(unsigned block=1;block<=5;++block){
        const auto now=gap+block*240000ULL;
        for(unsigned i=4;i>0;--i)if(!refreshed.admit(17,41,now-i))return 90;
        if(refreshed.admit(17,41,now)||refreshed.credit!=seeded.credit-block)return 91;
    }
    unsigned long long offers,spanMs;
    if(!(std::cin>>offers>>spanMs)||offers>5000000||offers<10000||spanMs<1000||spanMs>60000)return 92;
    Backlog immediate=seeded,delayed=seeded;
    for(unsigned i=1;i<=263;++i){
        if(!delayed.admit(17,41,gap+i*8000ULL))return 93;
        if(i==31&&delayed.credit!=seeded.credit)return 94;
        if(i==32&&delayed.credit)return 95;
    }
    unsigned long long early=0,late=0;
    for(unsigned long long i=1;i<=offers;++i){
        auto now=gap+i*spanMs*1000/ offers;
        early+=immediate.admit(17,41,now);
        late+=delayed.admit(17,41,now+263*8000ULL);
    }
    if(late!=offers||early>4+spanMs/8||seeded.credit-immediate.credit!=offers-early)return 96;
    std::cout<<early<<" "<<late<<" "<<seeded.credit<<"\n";
    return 0;
}
static int backlogControl(){
    constexpr unsigned long long base=1000000;
    auto primed=[](unsigned long long gap){
        Backlog b;
        if(!b.admit(17,41,base-gap))std::exit(73);
        for(unsigned i=0;i<4;++i)if(!b.admit(17,41,base+i))std::exit(74);
        return b;
    };
    auto ordinary=primed(499999);
    if(!ordinary.admit(17,41,base+4))return 75;
    auto b=primed(500000);
    if(b.admit(17,41,base+4))return 76;
    for(unsigned i=0;i<5;++i){
        auto next=b;
        // Timer identity, event identity, clock reversal, silence or a full period.
        const auto now=i==2?base-1:i==3?base+250005:i==4?base+8003:base+5;
        if(!next.admit(i==0?18:17,i==1?42:41,now))return 77;
        if(i<4&&next.credit)return 78;
    }
    auto exact=primed(500000);
    if(!exact.admit(17,41,base+8000))return 79;
    auto inside=primed(500000);
    if(inside.admit(17,41,base+7999))return 80;
    // At 500 ms only 60 merges are funded. Extra arrivals must pass.
    auto limited=primed(500000);
    for(unsigned i=4;i<64;++i)if(limited.admit(17,41,base+i))return 81;
    if(!limited.admit(17,41,base+64))return 82;
    for(unsigned spacing:{4000u,8000u}){
        Backlog normal;
        normal.admit(17,41,0);
        for(unsigned i=0;i<1024;++i)if(!normal.admit(17,41,base+i*spacing))return 83;
    }
    // A window total alone cannot reveal whether a qualifying callback gap
    // occurred. Run identical dense arrivals with two different prehistories.
    unsigned long long count,ms;
    while(std::cin>>count>>ms){
        if(!count||count>500000||ms<1000||ms>2000)return 84;
        Backlog a,b,shortGap;
        const auto start=(count+10)*8000;
        shortGap.admit(17,41,start-500000);
        a.admit(17,41,start-8000);
        b.admit(17,41,0);
        unsigned long long direct=0,afterGap=0,afterMinimum=0;
        for(unsigned long long i=0;i<count;++i){
            const auto now=start+i*ms*1000/count;
            direct+=a.admit(17,41,now);
            afterGap+=b.admit(17,41,now);
            afterMinimum+=shortGap.admit(17,41,now);
        }
        std::cout<<direct<<" "<<afterMinimum<<" "<<afterGap<<"\n";
    }
    return std::cin.eof()?0:85;
}

namespace ymcc::inputTimerEvidence {enum class Kind{multimedia};}
static void inputCaptureTimerEventProc(){std::exit(56);}
static unsigned begins,creates;
static struct {
    void ownerBegin(unsigned long long owner,unsigned long long tick,unsigned long long token,unsigned,unsigned period){
        if(owner!=42||tick!=200||!token||period!=8||arms||!recorded)std::exit(57);
        ++begins;
    }
    void createResult(unsigned long long owner,unsigned long long tick,unsigned long long token,UINT id,unsigned result){
        if(owner!=42||tick!=200||!token||id!=(mode==0?18:0)||result!=(mode==0?0:TIMERR_NOCANDO)||!arms)std::exit(58);
        ++creates;
    }
    void killResult(unsigned long long owner,unsigned long long tick,unsigned long long,
                    UINT id,MMRESULT result){
        if(owner!=41||tick!=200||id!=17||result!=(mode==1?11:0))std::exit(48);
        ++recorded;
    }
} g_inputTimerEvidence;
static void appendNativeLifecycleLog(std::string name,json row){
    if(name!="input-capture-resume-storm")std::exit(49);
    receipt=row;++logged;
}
#include "retire.inc"
#include "input_capture_completion.h"
#include "retained.inc"
// Isolate the handle and resolution portions of the real shutdown path.
static int cleanupControl(){
    using namespace ymcc::captureLifecycle;
    int mm=0,wait=0,extra=0;
    unsigned mmCalls=0,waitCalls=0,cancels=0,endCalls=0;
    bool failMM=true,failWait=true,failEnd=true;
    auto CloseHandle=[&](HANDLE h){
        if(h==&mm){++mmCalls;return !failMM;}
        if(h==&wait){++waitCalls;return !failWait;}
        std::exit(63);
    };
    auto CancelWaitableTimer=[&](HANDLE h){if(h!=&wait)std::exit(64);++cancels;};
    auto timeEndPeriod=[&](unsigned ms){if(ms!=1)std::exit(65);++endCalls;return failEnd?11:0;};
    auto finish=[&](HANDLE captureTimer,bool multimediaTimer){
#include "finish.inc"
    };
    auto retry=[&](){
        std::uint64_t debts=0;
#include "debt.inc"
        return debts;
    };
    g_captureMmTimerRetired=false;
    finish(&mm,true);
    inputCaptureRetainEvent(&mm);
    inputCaptureRetainEvent(nullptr);
    if(mmCalls||cancels||g_captureRetainedEvents[0]!=&mm||g_captureRetainedEvents[1])return 66;
    if(retry()!=Debt::Timer||mmCalls)return 67;
    g_captureMmTimerRetired=true;
    finish(&wait,false);
    if(cancels!=1||waitCalls!=1||g_captureRetainedEvents[1]!=&wait||g_captureEventOverflow)return 68;
    g_captureResolutionOwed=true;
    failWait=false;
    if(retry()!=Debt::Timer||mmCalls!=1||waitCalls!=2||endCalls!=1||
       g_captureRetainedEvents[0]!=&mm||g_captureRetainedEvents[1]||!g_captureResolutionOwed)return 69;
    failMM=false;
    if(retry()!=Debt::Timer||mmCalls!=2||waitCalls!=2||endCalls!=2||g_captureRetainedEvents[0])return 70;
    failEnd=false;
    if(retry()||retry()||g_captureResolutionOwed||endCalls!=3||mmCalls!=2||waitCalls!=2)return 71;
    inputCaptureRetainEvent(&mm);
    inputCaptureRetainEvent(&wait);
    inputCaptureRetainEvent(&extra);
    if(!g_captureEventOverflow||retry()!=Debt::Timer||mmCalls!=2||waitCalls!=2)return 72;
    return 0;
}
static int ownerControl(){
    for(mode=0;mode<8;++mode){
        kills=arms=logged=recorded=begins=creates=0;
        g_inputCaptureStop=false;
        g_captureMmTimerRetired=false;
        g_inputCaptureOwnerDispatchesBus=false;
        g_captureStormPower=0;
        g_inputTimerEvidenceNextOwner=41;
        g_sharedPowerSuspendSerial=8;
        auto attemptedSuspend=g_sharedPowerSuspendSerial.load(std::memory_order_acquire);
        g_sharedPowerSuspendSerial=9;
        g_recoveryResumeCommit.record({7,9,100});
        bool multimediaTimer=true;
        UINT captureTimerId=17;
        unsigned long long timerEvidenceOwner=41;
        int eventToken=0;
        HANDLE captureTimer=&eventToken;
        int waitToken=0;
        unsigned closed=0,retained=0,high=0,legacy=0,scheduled=0;
        auto timeSetEvent=[&](unsigned ms,unsigned resolution,auto callback,DWORD_PTR token,unsigned flags){
            if(ms!=8||resolution!=1||callback!=inputCaptureTimerEventProc||
               token!=reinterpret_cast<DWORD_PTR>(&eventToken)||flags!=(TIME_PERIODIC|TIME_KILL_SYNCHRONOUS)||
               captureTimerId||!g_captureMmTimerRetired||timerEvidenceOwner!=42||kills!=1)std::exit(50);
            ++arms;
            return mode==0?18u:0u;
        };
        auto CloseHandle=[&](HANDLE handle){
            if(handle!=(closed?&waitToken:&eventToken))std::exit(51);
            ++closed;
            return mode!=7;
        };
        auto inputCaptureRetainEvent=[&](HANDLE handle){
            if(mode!=7||handle!=(retained?&waitToken:&eventToken)||closed!=retained+1)std::exit(52);
            ++retained;
        };
        auto CreateWaitableTimerExW=[&](auto,auto,DWORD flags,DWORD access)->HANDLE{
            if(flags!=2||access!=TIMER_ALL_ACCESS||closed!=1)std::exit(53);
            ++high;
            return mode==4||mode==5?nullptr:&waitToken;
        };
        auto CreateWaitableTimerW=[&](auto,bool manual,auto)->HANDLE{
            if(manual||high!=1)std::exit(54);
            ++legacy;
            return mode==4?nullptr:&waitToken;
        };
        auto SetWaitableTimer=[&](HANDLE handle,LARGE_INTEGER* due,LONG ms,auto,auto,bool resume){
            if(handle!=&waitToken||due->QuadPart!=-80000||ms!=8||resume)std::exit(55);
            ++scheduled;
            return mode<6;
        };
#include "arm.inc"
        auto offer=[](unsigned long long readyPower,unsigned long long stormWindowStartPower,
                      unsigned long long g_inputCaptureBusTickCount,unsigned long long busWindowMs){
#include "offer.inc"
        };
        offer(0,0,141091,1000);
        offer(7,6,141091,1000);
        offer(7,7,1999,1000);
        if(g_captureStormPower)return 41;
        for(int i=0;i<3;++i){
            offer(7,7,141091,1000);
            if(g_captureStormPower!=(multimediaTimer?7:0))return 42;
#include "owner.inc"
        }
        if(kills!=1||recorded!=1||attemptedSuspend!=9||g_captureMmTimerRetired!=(mode>=2))return 43;
        const bool fallback=mode>=3, sleep=mode==4||mode>=6;
        if(begins!=arms||creates!=arms||high!=fallback||legacy!=(mode==4||mode==5)||
           scheduled!=(fallback&&mode!=4)||closed!=unsigned(fallback)+unsigned(mode>=6)||
           retained!=(mode==7?2:0)||captureTimer!=(sleep?nullptr:fallback?&waitToken:&eventToken))return 59;
        if(mode==2){
            if(arms||logged||captureTimerId||!g_inputCaptureStop)return 44;
            continue;
        }
        const auto expectedId=mode==1?17u:mode==0?18u:0u;
        if(arms!=(mode==1?0:1)||logged!=1||captureTimerId!=expectedId||
           timerEvidenceOwner!=(mode==1?41:42)||g_captureStormPower||
           g_inputCaptureOwnerDispatchesBus!=(mode>=3))return 45;
        if(receipt.at("oldTimer")!=17||receipt.at("timer")!=expectedId||
           receipt.at("suspendSerial")!=9||receipt.at("generation")!=7||
           receipt.at("killResult")!=(mode==1?11:0)||
           receipt.at("route")!=(sleep?"sleep":fallback?"waitable":"multimedia"))return 46;
        // Simulate a pending wake, timeout, failed wait, and stop inside
        // the wait. A multimedia wake is never itself a second BUS tick.
        constexpr DWORD WAIT_OBJECT_0=0,WAIT_FAILED=0xffffffffu;
        for(unsigned scenario=0;scenario<5;++scenario){
            if(sleep&&(scenario==1||scenario==2||scenario==4))continue; // Sleep has no wait result.
            const DWORD outcome=scenario==1?258u:(scenario==2||scenario==4)?WAIT_FAILED:WAIT_OBJECT_0;
            g_inputCaptureStop=false;
            std::string order;
            auto wake=[&](){
                if(scenario>=3)g_inputCaptureStop=true;
                order+='W';
            };
            auto WaitForSingleObject=[&](HANDLE h,DWORD timeout){
                if(sleep||h!=captureTimer||timeout!=(multimediaTimer?32u:100u))std::exit(60);
                wake();
                return outcome;
            };
            auto Sleep=[&](DWORD delay){
                if(delay!=8)std::exit(61);
                if(!sleep){order+='P';return;}
                wake();
            };
            auto inputCaptureOwnerFallbackBusTick=[&](){order+='B';};
            auto inputHostRunQueuedLifecycleWork=[&](){order+='H';};
            auto inputCaptureDrainQueuedSamples=[&](){order+='D';};
#include "wait.inc"
            const bool dispatch=fallback&&scenario!=3&&(sleep||outcome==WAIT_OBJECT_0);
            if(order!=(dispatch?"WBHD":scenario==2?"WPHD":"WHD")){
                std::cerr<<"owner mode "<<mode<<" scenario "<<scenario<<" order "<<order<<"\n";
                return 62;
            }
        }
    }
    return 0;
}

static int stormControl(){
    using Stamp=ymcc::sleeppower::RecoveryResumeCommitStamp;
    Stamp s{7,9,100};
    auto allowed=[&](){return inputCaptureRearmEligible(7,8,s,120100);};
    if(!allowed()||inputCaptureRearmEligible(7,8,s,120101)||inputCaptureRearmEligible(7,8,s,99)||
       inputCaptureRearmEligible(7,9,s,100)||inputCaptureRearmEligible(8,8,s,100)||
       inputCaptureRearmEligible(7,8,Stamp{7,9,0},100)||inputCaptureRearmEligible(8,8,Stamp{8,9,100},100))return 31;
    g_machineIdentity.family=YmccFamily::Other;if(allowed())return 32;
    g_machineIdentity.family=YmccFamily::ValveSteamDeck;
    g_machineIdentity.resolved=false;if(allowed())return 33;g_machineIdentity.resolved=true;
    g_inputCaptureStop=true;if(allowed())return 34;g_inputCaptureStop=false;
    g_sharedPowerSuspendSerial=10;if(allowed())return 35;g_sharedPowerSuspendSerial=9;
    g_powerLifecycle=PowerLifecycle::Suspended;if(allowed())return 36;g_powerLifecycle=PowerLifecycle::Ready;
    g_sleepPowerDispatch.pending=true;if(allowed())return 37;g_sleepPowerDispatch.pending=false;
    g_aiFanMockSession.isolated=true;if(allowed())return 38;g_aiFanMockSession.isolated=false;
    if(!allowed())return 39;
    unsigned long long ticks,ms;
    while(std::cin>>ticks>>ms)std::cout<<inputCaptureStormWindow(ticks,ms);
    return std::cin.eof()?0:40;
}

// Separate process: context and ordinary samples occupy slots, not drain boundaries.
static int mixedQueueControl(){
    const NeptuneCapture key{15,1,2,12,3,8,3,{0,1,2,1,2,3}};
    for(unsigned i=0;i<16;++i)inputCaptureQueueNeptune(key);
    inputCaptureQueueSample(json{{"testLaneConfig",true},{"hcSelectorCandidate",true}});
    inputCaptureQueueNeptune(key);
    inputCaptureQueueSample(json{{"ordinary",true}});
    inputCaptureQueueNeptune(key);
    inputCaptureQueueNeptune(key);
    auto& q=g_inputCaptureSampleQueue;
    auto& e=g_inputCaptureDrainEvidence;
    if(q.size()!=5||q[0].value("neptuneCopiesV1",1u)!=16||
       q[2].value("neptuneCopiesV1",1u)!=1||q[4].value("neptuneCopiesV1",1u)!=2)return 20;
    for(unsigned i=0;i<kInputCaptureSampleQueueLimit;++i){
        inputCaptureQueueSample(json{{"index",i}});
        if(i+6<kInputCaptureSampleQueueLimit)continue;
        const unsigned n=i+6-kInputCaptureSampleQueueLimit;
        if(g_inputCaptureSampleQueueDrops!=n||e.takeContextSlotsDropped(true)!=(n==2)||
           e.takeNeptuneSlotsDropped()!=(n%2)||e.takeExtraCopiesDropped(true)!=(n==1?15u:n==5?1u:0u))return 21;
    }
    if(e.takeContextSlotsDropped(true)||e.takeNeptuneSlotsDropped()||
       e.takeExtraCopiesDropped(true)||q.size()!=kInputCaptureSampleQueueLimit)return 22;
    for(unsigned i=0;i<q.size();++i)if(q[i].at("index")!=i)return 23;
    return 0;
}
int main(int argc,char** argv){
    if(argc==2&&std::string(argv[1])=="expiry")return expiryControl();
    if(argc==2&&std::string(argv[1])=="backlog")return backlogControl();
    if(argc==2&&std::string(argv[1])=="cleanup")return cleanupControl();
    if(argc==2&&std::string(argv[1])=="owner")return ownerControl();
    if(argc==2&&std::string(argv[1])=="storm")return stormControl();
    if(argc==2&&std::string(argv[1])=="mixed")return mixedQueueControl();
    const unsigned cadence=argc>=2?std::stoul(argv[1]):0;
    const unsigned watermark=argc>=3?std::stoul(argv[2]):0;
    const unsigned lag=argc==4?std::stoul(argv[3]):0;
    unsigned requestedAt=0;
    if(lag&&(!watermark||lag>cadence))return 8;
    if(watermark>kInputCaptureSampleQueueLimit || (watermark&&!cadence))return 6;
    unsigned long long batches=0,peak=0;
    constexpr unsigned maxCadence=4096;
    if(cadence>maxCadence)return 4;
    unsigned long long evictedSlots=0,evictedCopies=0;
    unsigned batch=0;
    unsigned long long queueSlots=0,queueOffers=0;
    static std::array<NeptuneCapture,maxCadence> expected{};
    auto detach=[&](){
        if(!batch)return;
        ++batches;
        requestedAt=0;
        peak=std::max<unsigned long long>(peak,g_inputCaptureSampleQueue.size());
        // Reconstruct physical slot boundaries independently from the input.
        // Lost rows and extra folded copies are separate native counters.
        unsigned pos=0,groups=0;
        std::array<unsigned,maxCadence> starts{};
        for(unsigned i=0;i<batch;++i){
            if(!i||i-starts[groups-1]==16||!expected[i-1].same(expected[i]))starts[groups++]=i;
        }
        const auto lost=g_inputCaptureDrainEvidence.takeNeptuneSlotsDropped();
        const auto extra=g_inputCaptureDrainEvidence.takeExtraCopiesDropped(true);
        if(lost!=g_inputCaptureSampleQueueDrops||groups!=lost+g_inputCaptureSampleQueue.size()||
           lost>=groups||starts[lost]!=lost+extra||
           g_inputCaptureSampleQueue.size()!=std::min<size_t>(groups,kInputCaptureSampleQueueLimit))
            throw std::runtime_error("wrong eviction accounting");
        if(g_inputCaptureDrainEvidence.takeNeptuneSlotsDropped()||
           g_inputCaptureDrainEvidence.takeExtraCopiesDropped(true))
            throw std::runtime_error("eviction counters leaked across drains");
        pos=starts[lost];
        evictedSlots+=lost;
        evictedCopies+=pos;
        g_inputCaptureSampleQueueDrops=0;
        for(const auto& row:g_inputCaptureSampleQueue){
            const unsigned count=row.value("neptuneCopiesV1",1u);
            if(!count||count>16||pos+count>batch)throw std::runtime_error("invalid queue count");
            auto first=expected[pos].record();
            if(count>1)first["neptuneCopiesV1"]=count;
            if(first!=row)throw std::runtime_error("changed queued payload");
            for(unsigned i=1;i<count;++i)
                if(!expected[pos].same(expected[pos+i]))throw std::runtime_error("incorrect fold");
            pos+=count;
            ++queueSlots;
        }
        if(pos!=batch||g_inputCaptureSampleQueueDrops)throw std::runtime_error("lost offer");
        queueOffers+=pos-starts[lost];
        batch=0;
        g_inputCaptureSampleQueue.clear();
        g_inputCaptureSampleQueuePending.store(false);
    };
    CaptureDrainEvidence evidence;
    json tail;
    unsigned long long slots=0,offers=0,expanded=0;
    auto flush=[&](){
        if(!tail.is_null()){
            const auto n=tail.value("neptuneCopiesV1",1u);
            if(n<1||n>16)throw std::runtime_error("copy count");
            expanded+=n;
            tail=nullptr;
        }
        evidence.setTail(nullptr);
    };
    std::string line;
    while(std::getline(std::cin,line)){
        if(line=="-"){flush();detach();continue;}
        const auto r=json::parse(line);
        const auto& d=r.at("dps");const auto& g=r.at("g");
        const auto& pair=r.at("neptuneRevSeqV1");
        NeptuneCapture key{r.at("t"),r.at("powerGeneration"),r.at("rawGeneration"),
            r.at("capturedAt"),r.at("sampleAgeMs"),pair.at(0),pair.at(1),
            {d.at("x"),d.at("y"),d.at("z"),g.at("x"),g.at("y"),g.at("z")}};
        const unsigned copies=r.value("neptuneCopiesV1",1u);
        if(copies<1||copies>16)return 2;
        for(unsigned i=0;i<copies;++i){
            ++offers;
            if(cadence){
                // Model a synchronous consumer only. A changed source tick,
                // including clock rollback, seals the old batch before insertion.
                if(watermark&&batch&&key.tick!=expected[0].tick)detach();
                expected[batch++]=key;
                inputCaptureQueueNeptune(key);
                if(watermark&&!requestedAt&&g_inputCaptureSampleQueue.size()>=watermark)requestedAt=batch;
                if(batch==cadence||(requestedAt&&batch-requestedAt>=lag))detach();
            }
            if(!tail.is_null() && evidence.foldTail(tail,key))continue;
            flush();tail=key.record();evidence.setTail(&key);++slots;
        }
    }
    flush();
    detach();
    if(offers!=expanded||(cadence&&offers!=queueOffers+evictedCopies))return 3;
    if(((watermark&&lag<=kInputCaptureSampleQueueLimit-watermark)||cadence<=kInputCaptureSampleQueueLimit) && evictedCopies)return 5;
    if(watermark&&peak>watermark+lag)return 7;
    if(cadence)slots=queueSlots;
    std::cout<<offers<<" "<<slots;
    if(cadence>kInputCaptureSampleQueueLimit)std::cout<<" "<<evictedSlots<<" "<<evictedCopies;
    if(watermark)std::cout<<" "<<batches<<" "<<peak;
    std::cout<<"\n";
}
`;
const replay=String.raw`
import sys,pathlib,subprocess,json,runpy,io
sys.path.insert(0,sys.argv[1])
f=runpy.run_path(str(pathlib.Path(sys.argv[1])/'steamdeck_field_fixture.py'))
def native(data,cadence=0,watermark=0,lag=0):
    result=subprocess.run(['./tail.exe',str(cadence),str(watermark),str(lag)],input=data,capture_output=True,check=True,timeout=20)
    return tuple(map(int,result.stdout.split()))
def line(**change):
    row=dict(t=15,capturedAt=12,sampleAgeMs=3,powerGeneration=1,rawGeneration=2,
             neptuneRevSeqV1=[8,3],dps=dict(x=0.0,y=1,z=2),g=dict(x=1,y=2,z=3))
    row.update(change)
    return json.dumps(row).encode()+b'\n'
subprocess.run(['./tail.exe','cleanup'],check=True,timeout=10)
print('Native timer cleanup: retention, partial retry, resolution debt, overflow OK (mock APIs)')
subprocess.run(['./tail.exe','owner'],check=True,timeout=10)
print('Native owner + arm: 8 routes + 26 owner wait / fallback / stop ordering checks OK (mock APIs)')
subprocess.run(['./tail.exe','mixed'],check=True,timeout=20)
print('Mixed queue: 5 evictions, 1 context, 3 Neptune (19 offers), 1 ordinary; FIFO OK')
assert native(line()*17)==(17,2)
unique=b''.join(line(neptuneRevSeqV1=[8,i]) for i in range(257))
assert native(unique,4096)==(257,256,1,1)
packed=line(neptuneCopiesV1=16)+unique
assert native(packed,4096)==(273,256,2,17)
assert native(packed+b'-\n'+unique,4096)==(530,512,3,18)
assert native(line(neptuneCopiesV1=16)*256,4096)==(4096,256,0,0)
assert native(unique,256)==(257,257)
assert native(unique,4096,192)==(257,257,0,0,2,192)
# Worst case: all keys change, so no packing absorbs the simulated lag.
assert native(unique,4096,192,64)==(257,257,0,0,2,256)
assert native(unique,4096,192,65)==(257,256,1,1,1,256)
assert native(packed,4096,192,65)==(273,257,1,16,2,256)
assert native(packed,4096,192)==(273,258,0,0,2,192)
assert native(line()*7+line(t=16)*7+line()*7,4096,192)==(21,3,0,0,3,1)
assert native(line()*7+b'-\n'+line()*7,4096,192)==(14,2,0,0,2,1)
assert native(line()*4096,4096,192)==(4096,257,0,0,2,192)
for cadence in (1,4,16,256):
    assert native(line()*33,cadence)==(33,(32//min(16,cadence))+1)
    assert native(line()*7+b'-\n'+line()*7,cadence)==(14,2*((7+cadence-1)//cadence))
assert native(line()*7+b'-\n'+line()*7)==(14,2)
assert native(line()+line(dps=dict(x=-0.0,y=1,z=2)))==(2,2)
root=f['checked_log_path'](f['LOG_ROOT']/'SD',folder=True)
def backlog_trial():
    # Synthetic sensitivity controls sized from the SD and Win5 outliers.
    # BUS ticks are NOT callback traces; no field savings inferred.
    rows=[(141091,1000),(22038,1004)]
    data=''.join(f'{n} {ms}\n' for n,ms in rows).encode()
    result=subprocess.run(['./tail.exe','backlog'],input=data,capture_output=True,check=True,timeout=10)
    counts=[tuple(map(int,line.split())) for line in result.stdout.splitlines()]
    assert len(counts)==len(rows)
    for (n,ms),(direct,minimum,gap) in zip(rows,counts):
        assert direct==n and minimum==n-60 and 4<=gap<=4+ms//8,(n,direct,minimum,gap)
        print('Synthetic offers / admitted: 8ms, 500ms, (offers+10)*8ms prior gap:',n,direct,minimum,gap)
backlog_trial()
# SD first/latest snapshot delta sets load only. Treating the prior long
# BUS window as a single callback gap is a counterfactual, not an observation.
trial=subprocess.run(['./tail.exe','expiry'],input=b'3523354 42094\n',capture_output=True,check=True,timeout=10)
print('Synthetic SD immediate / delayed admissions and starting credit:',trial.stdout.decode().strip())
def storm(rows):
    data=''.join(f'{ticks} {ms}\n' for ticks,ms in rows).encode()
    actual=subprocess.run(['./tail.exe','storm'],input=data,capture_output=True,check=True,timeout=10).stdout
    assert actual==bytes(49 if 1000<=ms<=2000 and ticks>=2*ms else 48 for ticks,ms in rows)
    return actual.count(b'1')
assert storm([(t,m) for m in (999,1000,1001,2000,2001) for t in (2*m-1,2*m,2*m+1)])==6
print('Native storm threshold and synthetic rearm guards OK; no timer started')
def replay_bus(z,writer):
    buf=[]
    total=hits=0
    for name in f['checked_log_group'](z,('native-detail.log.1','native-detail.log')):
        for line in f['member_lines'](z,name):
            if 'input-capture-bus-rate-sample' not in line and '\\u' not in line:continue
            r=f['field_json'](line)
            if not isinstance(r,dict) or r.get('event')!='input-capture-bus-rate-sample' or not f['matches_writer'](r,writer,'pid'):continue
            ticks,ms=r.get('tickCount'),r.get('windowMs')
            if type(ticks) is not int or not 0<=ticks<2**64 or not f['positive_u64'](ms):continue
            buf.append((ticks,ms))
            total+=1
            if len(buf)==4096:
                hits+=storm(buf)
                buf.clear()
    return total,hits+(storm(buf) if buf else 0)
paths=f['latest_exports'](root.glob('YeManCC-logs-*.zip'),3)
assert paths,'No SD field exports'
for path in paths:
    with f['open_export'](path) as z:
        _,op,writer=f['export_identity'](z)
        end=f['export_number'](op['startedTickMs'])
        print(op['id'],'BUS writer rows / numeric hits only:',*replay_bus(z,writer))
        state={}
        f['read_input'](z,writer,end,backlog=state)
        model=state['neptuneImu'].get('afterExportTailModelV1',{})
        totals=[0,0]
        observed_slots=0
        stress=[0,0,0,0]
        bounded_slots=batches=peak=0
        by_cadence={n:0 for n in (1,4,16,256)}
        for name,info in f['checked_log_group'](z,f['CAPTURE_MEMBERS']).items():
            buf=io.BytesIO()
            physical=0
            validation=f['NeptuneImuFootprint']()
            validation.capped=True
            for text,raw in f['_physical_log_records'](z,info):
                row=f['field_json'](text)
                if (isinstance(row,dict) and row.get('kind')=='controller-family-imu'
                    and row.get('family')=='neptune-hid' and f['matches_writer'](row,writer)
                    and raw.endswith(b'\n') and type(row.get('t')) is int and row['t']>end):
                    accepted=validation.rows
                    validation.add(row,text,2**64-1)
                    if (validation.rows!=accepted+1 or 'neptuneRevSeqV1' not in row
                        or 'dps' not in row or 'g' not in row):
                        buf.write(b'-\n')
                        continue
                    physical+=1
                    buf.write(raw)
                else:
                    buf.write(b'-\n')
            if buf.tell()>f['LOG_MEMBER_LIMIT']:raise ValueError('member size limit')
            data=buf.getvalue()
            ideal=native(data)
            totals=list(map(sum,zip(totals,ideal)))
            if ideal[0]:
                # Each retained row is its own batch in this control. It must
                # reproduce the observed slot count, including packed rows.
                resegmented=data.replace(b'\n',b'\n-\n')
                assert native(resegmented,256)==(ideal[0],physical)
                observed_slots+=physical
                stress=list(map(sum,zip(stress,native(data,4096))))
                offers,slots,lost,missing,drains,high=native(data,4096,192)
                assert offers==ideal[0] and not lost and not missing
                assert ideal[1]<=slots<=offers and 0<high<=192
                bounded_slots+=slots
                batches+=drains
                peak=max(peak,high)
                for cadence in by_cadence:
                    offers,slots=native(data,cadence)
                    assert offers==ideal[0] and ideal[1]<=slots<=offers
                    by_cadence[cadence]+=slots
        assert totals==[model.get('declaredCopies',0),model.get('idealSlotsAt16',0)],totals
        assert stress[0]==totals[0] and stress[1]+stress[2]>=totals[1]
        assert stress[2]<=stress[3]<=16*stress[2]
        assert by_cadence[1]==totals[0]
        assert observed_slots==model.get('eligibleRows',0)
        if totals[0]:print('Synchronous tick/192-slot model: slots, batches, peak, evictions',bounded_slots,batches,peak,0)
        if totals[0]:print('4096-offer drain stress: offered, retained slots, evicted slots, evicted offers',stress)
        if totals[0]:print('Physical boundary control:',observed_slots,'simulated drain cadence (offers):',by_cadence)
        print(op['id'],'offers',totals[0],'nativeIdealSlots',totals[1],'matched' if totals[0] else 'no eligible post-cut rows')
`;
await withHwinfoFixtureOutput(null,'standalone-output',(dir,env)=>{
  const run=(exe,args,input)=>{
    const result=spawnSync(exe,args,{cwd:dir,env:{...env,TEMP:dir,TMP:dir,TMPDIR:dir},windowsHide:true,input,encoding:'utf8',maxBuffer:1024*1024});
    if(result.error)throw result.error;
    if(result.status!==0)throw Error((result.stdout+result.stderr).slice(0,1200));
    return result.stdout;
  };
  const sources=['native/main.cpp','native/input_capture_completion.h','native/recovery_resume_commit.h','native/input_capture_log_evidence.h','deps/json/json.hpp','tools/steamdeck_field_fixture.py'];
  const hashes=()=>sources.map(name=>createHash('sha256').update(fs.readFileSync(resolveHwinfoInput(path.join(root,name)))).digest('hex'));
  const before=hashes();
  const source=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8').replaceAll('\r\n','\n');
  const section=(start,end)=>{
    const index=source.indexOf(start),last=source.indexOf(end,index+start.length);
    assert(index>=0 && index===source.lastIndexOf(start) && last>index,'native queue anchors changed');
    return source.slice(index,last+end.length);
  };
  const globals=section('static std::mutex g_inputCaptureSampleQueueMx;', 'static constexpr size_t kInputCaptureSampleQueueLimit = 256;');
  const producer=section('static void inputCaptureQueueLocked(json rec, const ymcc::logging::NeptuneCapture* deck) {','inputCaptureQueueLocked(std::move(rec), &offer);\n}');
  fs.writeFileSync(path.join(dir,'queue.inc'),globals+'\n'+producer+'\n',{flag:'wx'});
  const gates=section('static bool inputCaptureStormWindow(', 'currentPowerGeneration() == request;\n}');
  fs.writeFileSync(path.join(dir,'storm.inc'),gates,{flag:'wx'});
  assert(source.includes('static constexpr UINT32 kInputCaptureGamepadPublishIntervalMs = 8;'));
  const waitStart=section('static constexpr DWORD kInputCaptureOwnerIdleWaitMs = ', ';');
  const waitBody=section('if (captureTimer) {\n                const DWORD waitResult = WaitForSingleObject(captureTimer,','\n            inputHostDisplayIdleAuditTick();');
  const wait=waitStart+'\n'+waitBody.slice(0,waitBody.lastIndexOf('\n'));
  const arm=section('const auto armCaptureTimer = [&]() noexcept {','\n        };');
  const retire=section('static MMRESULT inputCaptureRetireStormTimer(UINT id,', 'g_inputTimerEvidenceNextOwner{0};');
  const offer=section('if (readyPower && readyPower == stormWindowStartPower &&', 'g_captureStormPower.store(readyPower, std::memory_order_release);');
  const owner=section('if (multimediaTimer && g_captureStormPower.load(', '\n            inputCaptureReconcileRequestedInitialization();');
  const retained=section('static std::atomic<bool> g_captureResolutionOwed{false};','g_captureEventOverflow{false};')+'\n'+
    section('static void inputCaptureRetainEvent(HANDLE handle) noexcept {','\n}');
  const finish=section('if (captureTimer) {\n        if(multimediaTimer&&!g_captureMmTimerRetired.load(', '\n    }');
  const debt=section('if(!g_captureMmTimerRetired.load(std::memory_order_acquire)||g_captureEventOverflow.load(', 'else debts|=Debt::Timer;\n    }');
  const backlog=section('struct Backlog {','\n        };\n        static Backlog backlog;').split('\n        static Backlog backlog;')[0];
  for(const [name,body] of Object.entries({backlog,retained,finish,debt,wait,arm,retire,offer,owner:owner.slice(0,owner.lastIndexOf('\n'))}))
    fs.writeFileSync(path.join(dir,name+'.inc'),body+'\n',{flag:'wx'});
  fs.writeFileSync(path.join(dir,'tail.cpp'),cpp,{flag:'wx'});
  const pre=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',{boundInheritedPath:true});
  fs.writeFileSync(path.join(dir,'build.cmd'),pre+'cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /I"'+root+'/native" /I"'+root+'/deps/json" tail.cpp /Fetail.exe\r\nexit /b %errorlevel%\r\n',{flag:'wx'});
  run('cmd.exe',['/d','/c','build.cmd']);
  const output=run(resolveHwinfoInput(path.resolve(root,'../../../Environment/Toolchains/python-embed/3.13.17/python.exe')),['-I','-B','-X','utf8','-',path.join(root,'tools')],replay);
  assert.deepEqual(hashes(),before);
  console.log(output.trim());
});
