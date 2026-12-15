static ULONGLONG probeTick=1000;
static unsigned probeReads=0;
static unsigned probeWorkerSubmissions=0;
static bool probeRejectWorker=false;
static bool probeHasExit=false;
static bool probeCompletedDuringRead=false;
// Original times only. The delayed callback order is an injected fault.
struct ButtonProbeTimes {ULONGLONG entry,suspend,resume,exit,scenario;};
static ButtonProbeTimes buttonProbeTimes(){
    return selectedEvent.ends_with("-9580")
        ?ButtonProbeTimes{134416381661286638,134416381661598988,134416381673340502,134416381676628740,1}
        :ButtonProbeTimes{134416257920870189,134416257921204627,134416257936949192,134416257940643339,10};
}
#include "sgProbeDeclaration.inc"
static unsigned probeTimerArms=0;
static bool probeTimerUnavailable=false;
namespace probeOwner {
static constexpr UINT_PTR kSleepPowerRedeliveryTimer=0xB3D4;
static constexpr UINT kSleepPowerForwardMessage=WM_APP+833,kSharedPowerStateMessage=WM_APP+834;
static bool g_nativeQuitPosted=false;
static std::atomic<bool> g_sharedPowerProjectionPending{false};
static void sleepPowerRedeliverCommitted(HWND,ULONGLONG,ULONGLONG){throw std::runtime_error("unexpected commit");}
static void redeliverPowerResumeReady(HWND){}
static void inputCaptureSensorThreadRecoverReturned(HWND){}
static UINT_PTR probeSetTimer(HWND,UINT_PTR id,UINT interval,TIMERPROC){
    if(id!=kSleepPowerRedeliveryTimer||interval!=50)throw std::runtime_error("unexpected timer");
    ++probeTimerArms;
    return probeTimerUnavailable?0:id;
}
#define SetTimer probeSetTimer
#include "sleepPowerArmRedelivery.inc"
#undef SetTimer
#include "sleepPowerReplayWindowDelivery.inc"
}
static std::function<void()> probeJob;
static bool poolTrySubmitExisting(std::function<void()> job) noexcept {
    if(probeRejectWorker||probeJob)return false;
    ++probeWorkerSubmissions;
    probeJob=std::move(job);
    return true;
}

// Control the history result and worker scheduling, not callback delivery.
template<class Current>
static auto sgReadOriginalKernelWake(ULONGLONG entry,ULONGLONG boundary,Current current) {
    struct Result {ymcc::sleeppower::KernelWakeRecord fact;std::string xml;DWORD error=0;};
    ++probeReads;
    if(selectedEvent.starts_with("two-empty-live-")){
        const auto times=buttonProbeTimes();
        if(!current()||entry!=times.entry||boundary!=times.suspend)throw std::runtime_error("unexpected original wake query");
        return Result{};
    }
    if(selectedEvent.starts_with("resume-pre-506-")){
        using namespace ymcc::sleeppower;
        const auto times=buttonProbeTimes();
        if(!current()||entry!=times.entry||boundary!=times.suspend)throw std::runtime_error("wrong late press scope");
        const bool again=selectedEvent.starts_with("resume-pre-506-again-");
        if(again&&probeReads==1){
            if(selectedEvent.ends_with("-active")||selectedEvent.ends_with("-expired")){
                probeTick+=100;
                sgProbeMissingKernelWake(0,true,0,false);
                if(selectedEvent.ends_with("-expired"))probeTick+=1000;
            }
            return Result{};
        }
        KernelCycleIdentity start{1,times.scenario},finish=start;
        if(again&&!selectedEvent.ends_with("-valid")&&!selectedEvent.ends_with("-expired"))finish.scenarioV2.reset();
        if(selectedEvent.ends_with("-wrong-boot"))finish.boot=2;
        if(selectedEvent.ends_with("-wrong-scenario"))finish.scenarioV2=3;
        if(selectedEvent.ends_with("-missing-scenario"))finish.scenarioV2.reset();
        if(selectedEvent.ends_with("-other-cycle"))start.scenarioV2=finish.scenarioV2=5;
        KernelWakeReadback query(entry,boundary);
        query.observe({times.exit,507,selectedEvent.ends_with("-non-button")?55:1,0,true,finish});
        if(selectedEvent.ends_with("-intermediate"))query.observe({boundary-1,507,1,0,true,start});
        if(!selectedEvent.ends_with("-no-query-entry"))
            query.observe({entry,506,selectedEvent.ends_with("-wrong-query-entry")?55:1,0,false,start});
        if(selectedEvent.ends_with("-conflict-active"))
            sgSleepTimeoutRecordKernel(506,1,entry,currentPowerGeneration(),false,false,{1,5});
        if(selectedEvent.ends_with("-closed-active"))g_sgClosedSleepIntentFileTime=entry;
        return Result{query.result(sgNowFileTime()),"query-original",0};
    }
    if(selectedEvent.starts_with("resume-late-506-")){
        if(!current()||boundary!=250)throw std::runtime_error("wrong resume boundary");
        if(entry==200&&selectedEvent.ends_with("-prior"))return Result{};
        if(entry!=300)throw std::runtime_error("wrong original 506");
        if(selectedEvent.ends_with("-closed-active"))g_sgClosedSleepIntentFileTime=entry;
        return probeHasExit?Result{{400,507,1,0,true},"query-original",0}:Result{};
    }
    if(selectedEvent.starts_with("classic-completion-active-")&&probeReads==1){
        if(entry!=200||boundary||!current())throw std::runtime_error("unexpected initial wake scope");
        const auto generation=currentPowerGeneration();
        const bool retired=selectedEvent.ends_with("-retired");
        const auto at=selectedEvent.ends_with("-prior")?150ULL:450ULL;
        probeCompletedDuringRead=ymcc::sleeppower::nativeWakeFacts.kernel(generation-(retired?1:0),107,0,5,at,500);
        if(selectedEvent.ends_with("-successor")){
            ++g_powerGeneration;
            ++g_sharedPowerSuspendSerial;
            g_sgLatestSleepEntryFileTime=500;
            probeTick+=500;
            sgProbeMissingKernelWake(0,false,0,false);
        }
        return Result{{400,507,1,0,true},"query-original",0};
    }
    if(selectedEvent=="classic-completion-active-successor"&&entry==500&&!boundary&&current()){
        incoming={507,1,0,700};
        return Result{{700,507,1,0,true},"query-original",0};
    }
    if(selectedEvent.starts_with("active-primary-expired-")&&probeReads==1){
        if(!current())throw std::runtime_error("primary reader started after deadline");
        probeTick+=500;
        sgProbeMissingKernelWake(0,false,0,false);
        probeTick+=selectedEvent=="active-primary-expired-stale-hint"?2000:1500;
        if(selectedEvent=="active-primary-expired-revoked-hint")++g_sharedPowerSuspendSerial;
        if(selectedEvent=="active-primary-expired-denied")return Result{{},{},ERROR_ACCESS_DENIED};
        return Result{{350,507,1,0,true},"expired-primary-result",0};
    }
    if(selectedEvent=="hint-before-worker"&&probeReads==1)return Result{};
    if(selectedEvent.starts_with("new-cycle-hint")){
        if(probeReads==1&&entry==200&&!boundary&&current()){
            // The only hint for the new cycle arrives before the stale read returns.
            ++g_powerGeneration;
            ++g_sharedPowerSuspendSerial;
            g_sgLatestSleepEntryFileTime=500;
            probeTick+=500;
            sgProbeMissingKernelWake(0,false,0,false);
            if(selectedEvent=="new-cycle-hint-expired")probeTick+=2000;
            return Result{{400,507,1,0,true},"query-original",0};
        }
        if(entry==500&&!boundary&&current()){
            incoming={507,1,0,700};
            return Result{{700,507,1,0,true},"query-original",0};
        }
        return Result{{},{},ERROR_CANCELLED};
    }
    if(selectedEvent.starts_with("held-display-")){
        const bool firstEntry = selectedEvent=="held-display-late-first-entry" || selectedEvent.starts_with("held-display-after-release-") ||
            selectedEvent.starts_with("held-display-relight-after-release-") || selectedEvent.starts_with("held-display-prior-watermark-");
        const auto expectedEntry = firstEntry ? 300ULL : 200ULL;
        if(entry!=expectedEntry||boundary!=250||!current())throw std::runtime_error("held display read escaped its original boundary");
        return probeHasExit?Result{{400,507,1,0,true},"query-original",0}:Result{};
    }
    if(entry!=200||boundary||!current())return Result{{},{},ERROR_CANCELLED};
    if(selectedEvent=="duplicate-then-s4"||selectedEvent=="hint-during-duplicate"||selectedEvent=="s3-evidence-then-s4"){
        if(probeReads==1){
            if(selectedEvent=="hint-during-duplicate"){
                probeTick+=500;
                sgProbeMissingKernelWake(0,false,0,false);
            }
            if(selectedEvent=="s3-evidence-then-s4"){
                incoming={107,0,4,400};
                return Result{{400,107,0,4,true},fixtureKernelEventData(incoming),0};
            }
            return Result{{400,507,1,0,true},"query-original",0};
        }
        incoming={107,0,5,450};
        return Result{{450,107,0,5,true},fixtureKernelEventData(incoming),0};
    }
    if(probeReads==1&&selectedEvent=="denied-then-hint")return Result{{},{},ERROR_ACCESS_DENIED};
    if(selectedEvent=="timeout-followup-budget"||
       (probeReads==1&&(selectedEvent=="timeout-then-hint"||selectedEvent=="hint-during-timeout"))){
        if(selectedEvent=="hint-during-timeout"){
            probeTick+=500;
            sgProbeMissingKernelWake(0,false,0,false);
        }
        return Result{{},{},ERROR_TIMEOUT};
    }
    if(selectedEvent=="new506")g_sgLatestSleepEntryFileTime=500;
    if(selectedEvent=="new-suspend")g_sleepPowerDispatch.callback(PBT_APMSUSPEND,probeTick,[](const auto&){return true;},500);
    if(probeReads==1&&selectedEvent.starts_with("hint-during-")){
        probeTick+=500;
        sgProbeMissingKernelWake(0,false,0,false);
        if(selectedEvent=="hint-during-superseded")g_sgLatestSleepEntryFileTime=500;
        if(selectedEvent!="hint-during-found")return Result{};
    }
    if(!probeHasExit)return Result{};
    return Result{{400,507,1,0,true},"query-original",0};
}

#define GetTickCount64() probeTick
#define sleepPowerArmRedelivery probeOwner::sleepPowerArmRedelivery
#include "sgProbeMissingKernelWake.inc"
#undef sleepPowerArmRedelivery
#undef GetTickCount64

static void deliverOriginalEntryHint([[maybe_unused]] ULONGLONG eventFileTime) {
#include "sgProbeOriginalEntryHint.inc"
}

static void deliverResumeHint([[maybe_unused]] const ymcc::sleeppower::Dispatch::Receipt& receipt) {
#include "sgProbeResume.inc"
}

static int runKernelWakeProbe(){
    const bool live=selectedEvent=="live-after-empty",later=selectedEvent=="replay-after-empty";
    const bool early=selectedEvent=="early-hint";
    const bool budget=selectedEvent=="empty-followup-budget";
    const bool duringEmpty=selectedEvent=="hint-during-empty",duringFound=selectedEvent=="hint-during-found";
    const bool successor=selectedEvent=="new-cycle-hint";
    const bool timeout=selectedEvent=="timeout-then-hint",duringTimeout=selectedEvent=="hint-during-timeout";
    const bool denied=selectedEvent=="denied-then-hint",timeoutBudget=selectedEvent=="timeout-followup-budget";
    const bool duplicate=selectedEvent=="duplicate-then-s4",duringDuplicate=selectedEvent=="hint-during-duplicate";
    const bool classic=selectedEvent=="s3-evidence-then-s4";
    incoming={507,1,0,400};
    const auto pump=[] {auto job=std::move(probeJob);probeJob=nullptr;if(job)job();};
    const auto liveExit=[] {sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));};
    if(selectedEvent.starts_with("two-empty-live-")){
        // Replay the original receipt order. A new 506 during journaling is fault injection.
        const auto times=buttonProbeTimes();
        const bool cycle9580=selectedEvent.ends_with("-9580");
        probeTick=cycle9580?2305828:1837781;
        const auto suspend=g_sleepPowerDispatch.window(PBT_APMSUSPEND,probeTick,times.suspend);
        g_sleepPowerDispatch.complete(suspend,probeTick);
        const auto generation=++g_powerGeneration;
        ++g_sharedPowerSuspendSerial;
        fixtureKernelNow=times.resume+10000;
        incoming={506,1,0,times.entry};
        liveExit();
        sgProbeMissingKernelWake(suspend.sequence);
        probeTick=cycle9580?2307000:1839359;
        const auto resume=g_sleepPowerDispatch.window(PBT_APMRESUMESUSPEND,probeTick,times.resume);
        g_sleepPowerDispatch.complete(resume,probeTick);
        deliverResumeHint(resume);pump();
        probeTick=cycle9580?2307343:1839812;
        fixtureKernelNow=times.exit+10000;
        sgProbeMissingKernelWake(0,true);pump();
        auto& facts=ymcc::sleeppower::nativeWakeFacts;
        facts.interactive(generation,7,resume.tick,resume.tick,times.resume);
        facts.ready(generation);
        const bool quiet=suspend&&resume&&probeReads==2&&probeWorkerSubmissions==2&&
            !kernelWakePosts&&!kernelWakeReplays&&!fixtureS0Completions&&!fixtureSteamS0Wakes&&
            facts.snapshot().readyCommit.generation==generation;
        const bool inject=!selectedEvent.ends_with("-9364")&&!cycle9580;
        if(inject)fixtureDuringS0Journal=[]{
            const auto next=selectedEvent.ends_with("-prior")?incoming.originalTime-10000:incoming.originalTime+10000;
            const int reason=selectedEvent.ends_with("-display")?12:selectedEvent.ends_with("-retry")?3:1;
            if(selectedEvent.ends_with("-generation")){++g_powerGeneration;++g_sharedPowerSuspendSerial;}
            if(selectedEvent.ends_with("-published")){
                const auto saved=incoming;
                incoming={506,reason,0,next};
                sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
                incoming=saved;
            }else sgSleepTimeoutRecordKernel(506,reason,next,currentPowerGeneration());
        };
        probeTick=cycle9580?2308000:1840359;
        fixtureKernelNow=times.exit+10000000;
        incoming={507,1,0,times.exit};
        liveExit();sgRedeliverS4Wake(g_hwnd);
        const bool current=!inject||selectedEvent.ends_with("-prior")||selectedEvent.ends_with("-display");
        const auto snapshot=facts.snapshot();
        const bool delivered=snapshot.kernelWake.eventFileTime==times.exit&&snapshot.completedResume.eventFileTime==times.exit;
        const bool veto=g_sgLastPowerButtonWakeEventFileTime.load()==times.exit;
        const bool firstOk=quiet&&!fixtureDuringS0Journal&&veto&&delivered==current&&
            fixtureS0Completions==unsigned(current)&&fixtureSteamS0Wakes==unsigned(current)&&
            kernelWakePosts==unsigned(current)&&!kernelWakeReplays;
        const auto firstPosts=kernelWakePosts,firstSteam=fixtureSteamS0Wakes,firstCompletions=fixtureS0Completions;
        // Complete a successor cycle and then deliver a late copy of the earlier 507.
        const auto successorEntry=times.exit+20000000,successorExit=successorEntry+25000000;
        probeTick+=2000;
        const auto nextSuspend=g_sleepPowerDispatch.window(PBT_APMSUSPEND,probeTick,successorEntry+300000);
        g_sleepPowerDispatch.complete(nextSuspend,probeTick);
        const auto nextGeneration=++g_powerGeneration;
        ++g_sharedPowerSuspendSerial;
        fixtureKernelNow=successorEntry+500000;
        incoming={506,1,0,successorEntry};
        liveExit();
        probeTick+=2500;
        fixtureKernelNow=successorExit+100000;
        const auto nextResume=g_sleepPowerDispatch.window(PBT_APMRESUMESUSPEND,probeTick,successorExit);
        g_sleepPowerDispatch.complete(nextResume,probeTick);
        facts.interactive(nextGeneration,7,probeTick,probeTick,successorExit);
        facts.ready(nextGeneration);
        incoming={507,1,0,successorExit};
        liveExit();
        incoming={507,1,0,times.exit};
        liveExit();sgRedeliverS4Wake(g_hwnd);
        const auto final=facts.snapshot();
        const bool successorOk=nextSuspend&&nextResume&&final.kernelWake.generation==nextGeneration&&
            final.kernelWake.eventFileTime==successorExit&&final.completedResume.generation==nextGeneration&&
            final.completedResume.eventFileTime==successorExit&&g_sgLastPowerButtonWakeEventFileTime.load()==successorExit&&
            kernelWakePosts==firstPosts+1&&fixtureSteamS0Wakes==firstSteam+1&&
            fixtureS0Completions==firstCompletions+1&&!kernelWakeReplays;
        const bool ok=firstOk&&successorOk;
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"safe",ok},{"normal",ok},{"quiet",quiet},
            {"callbackPublished",firstPosts>0},{"callbackExpected",current},{"reads",probeReads},
            {"manualVeto",veto},{"strictAndCompleted",delivered},{"s0Completions",firstCompletions},
            {"steam507",firstSteam},{"posts",firstPosts},{"successorOk",successorOk},
            {"successorPosts",kernelWakePosts-firstPosts},{"successorSteam507",fixtureSteamS0Wakes-firstSteam},
            {"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("resume-pre-506-")){
        const auto times=buttonProbeTimes();
        fixtureKernelNow=times.exit+10000;
        g_sgLatestSleepEntryFileTime=0;
        const auto suspend=g_sleepPowerDispatch.window(PBT_APMSUSPEND,probeTick,times.suspend);
        g_sleepPowerDispatch.complete(suspend,probeTick);
        ++g_powerGeneration;++g_sharedPowerSuspendSerial;
        sgProbeMissingKernelWake(suspend.sequence);
        probeTick+=1500;
        const auto resume=g_sleepPowerDispatch.window(PBT_APMRESUMESUSPEND,probeTick,times.resume);
        g_sleepPowerDispatch.complete(resume,probeTick);
        deliverResumeHint(resume);
        const bool quiet=suspend&&resume&&!probeReads&&!probeWorkerSubmissions&&!kernelWakeReplays;
        const bool stale=selectedEvent.ends_with("-stale-generation");
        const bool unknown=selectedEvent.ends_with("-no-identity");
        const bool expired=selectedEvent=="resume-pre-506-expired";
        probeTick+=expired?2000:900;
        using Identity=ymcc::sleeppower::KernelCycleIdentity;
        sgSleepTimeoutRecordKernel(506,1,times.entry,currentPowerGeneration()-unsigned(stale),false,false,
            unknown?Identity{}:Identity{1,times.scenario});
        g_sgLatestSleepEntryFileTime=times.entry;
        sgRememberKernelSleepEntry(1,times.entry);
        incoming={507,1,0,times.exit};
        deliverOriginalEntryHint(times.entry);
        deliverOriginalEntryHint(times.entry);
        const bool again=selectedEvent.starts_with("resume-pre-506-again-");
        if(again&&selectedEvent.ends_with("-queued"))sgProbeMissingKernelWake(0,true);
        pump();sgRedeliverS4Wake(g_hwnd);
        const bool after=again&&(selectedEvent.ends_with("-after")||selectedEvent.ends_with("-valid"));
        if(after){
            probeTick+=100;
            sgProbeMissingKernelWake(0,true);
            pump();sgRedeliverS4Wake(g_hwnd);
        }
        const bool read=!stale&&!unknown&&!expired;
        const bool replay=selectedEvent.ends_with("-9364")||selectedEvent.ends_with("-9580")||selectedEvent.ends_with("-valid");
        const bool second=again&&!selectedEvent.ends_with("-expired");
        const bool ok=quiet&&probeReads==unsigned(read)+unsigned(second)&&probeWorkerSubmissions==unsigned(read)+unsigned(after)&&!kernelWakePosts&&
            kernelWakeReplays==unsigned(replay)&&fixtureSteamS0Wakes==unsigned(replay)&&fixtureS0Completions==unsigned(replay)&&
            (!replay||(replayMessage==WM_SG_S0_WAKE&&static_cast<ULONGLONG>(replayOriginal)==times.exit&&
                        fixtureDeferredResumeSequence==resume.sequence));
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"safe",ok},{"normal",ok},{"quiet",quiet},
            {"callbackPublished",kernelWakeReplays>0},{"callbackExpected",replay},{"reads",probeReads},
            {"workerSubmissions",probeWorkerSubmissions},{"replays",kernelWakeReplays},{"steam",fixtureSteamS0Wakes},
            {"original",replayOriginal},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("resume-late-506-pool-")){
        const auto suspend=g_sleepPowerDispatch.window(PBT_APMSUSPEND,probeTick,250);
        g_sleepPowerDispatch.complete(suspend,probeTick);
        g_sgLatestSleepEntryFileTime=300;g_sgLatestUserSleepEntryFileTime=300;
        probeTick+=400;
        const bool autoFirst=selectedEvent.starts_with("resume-late-506-pool-auto-");
        const bool ownerFallback=selectedEvent.find("-owner-")!=std::string::npos;
        probeTimerUnavailable=ownerFallback;
        const unsigned initialReads=selectedEvent.starts_with("resume-late-506-pool-auto-empty-")?1:0;
        const auto firstHintTick=probeTick;
        if(autoFirst){
            const auto automatic=g_sleepPowerDispatch.window(PBT_APMRESUMEAUTOMATIC,probeTick,420);
            g_sleepPowerDispatch.complete(automatic,probeTick);
            probeRejectWorker=!initialReads;
            deliverResumeHint(automatic);pump();
            probeTick+=500;
        }
        const auto resume=g_sleepPowerDispatch.window(PBT_APMRESUMESUSPEND,probeTick,450);
        g_sleepPowerDispatch.complete(resume,probeTick);
        probeHasExit=true;probeRejectWorker=true;
        deliverResumeHint(resume);
        const bool armed=probeTimerArms==1&&probeReads==initialReads&&!probeJob;
        probeTick=selectedEvent.ends_with("-expired")?firstHintTick+2000:probeTick+50;
        if(selectedEvent.ends_with("-new-suspend"))
            g_sleepPowerDispatch.callback(PBT_APMSUSPEND,probeTick,[](const auto&){return true;},500);
        probeRejectWorker=selectedEvent.ends_with("-twice");
        if(ownerFallback){
            if(g_sleepPowerRedeliveryArmed||WaitForSingleObject(g_sleepPowerDispatch.receiptWakeHandle(),0)!=WAIT_OBJECT_0)
                throw std::runtime_error("no owner wake on timer refusal");
            probeOwner::sleepPowerReplayWindowDelivery(g_hwnd);
        }else if(armed)sgProbeMissingKernelWake(0,false,0,true);
        pump();sgRedeliverS4Wake(g_hwnd);
        const unsigned expected=selectedEvent.ends_with("-once")?1:0;
        const bool firstDelivery=probeReads==initialReads+expected&&kernelWakeReplays==expected;
        probeRejectWorker=false;
        if(ownerFallback)probeOwner::sleepPowerReplayWindowDelivery(g_hwnd);
        else sgProbeMissingKernelWake(0,false,0,true);
        pump();sgRedeliverS4Wake(g_hwnd);
        const bool ok=armed&&firstDelivery&&probeTimerArms==1&&probeReads==initialReads+expected&&kernelWakeReplays==expected&&
            (!expected||(replayMessage==WM_SG_S0_WAKE&&replayOriginal==400));
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakeReplays>0},
            {"callbackExpected",expected!=0},{"safe",ok},{"normal",ok},{"armed",armed},{"reads",probeReads},{"replays",kernelWakeReplays},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("resume-late-506-")){
        using Disposition=ymcc::sleeppower::Dispatch::SuspendDisposition;
        const bool prior=selectedEvent.ends_with("-prior"),ignored=selectedEvent.ends_with("-ignored");
        if(!prior)g_sgLatestSleepEntryFileTime=0;
        const auto suspend=g_sleepPowerDispatch.window(PBT_APMSUSPEND,probeTick,250);
        probeTick+=400;
        const ULONG type=selectedEvent.ends_with("-automatic")?PBT_APMRESUMEAUTOMATIC:
            selectedEvent.ends_with("-critical")?PBT_APMRESUMECRITICAL:PBT_APMRESUMESUSPEND;
        g_sleepPowerDispatch.callback(type,probeTick,[](const auto&){return true;},selectedEvent.ends_with("-no-time")?0:450);
        g_sleepPowerDispatch.complete(suspend,probeTick,ignored?Disposition::Ignored:Disposition::Accepted);
        ++g_powerGeneration;++g_sharedPowerSuspendSerial;
        const auto pending=g_sleepPowerDispatch.pendingReplay();
        probeTick+=200;
        const auto resume=g_sleepPowerDispatch.forwarded(pending.sequence,type,probeTick);
        if(!suspend||!resume||!g_sleepPowerDispatch.pendingSuspend())throw std::runtime_error("missing resume fence");
        g_sleepPowerDispatch.complete(resume,probeTick);
        deliverResumeHint(resume);
        pump();
        const bool quiet=probeReads==unsigned(prior)&&!kernelWakePosts&&!kernelWakeReplays;
        if(selectedEvent.ends_with("-duplicate-expired")){
            probeTick+=600;
            const auto repeatedResume=g_sleepPowerDispatch.window(PBT_APMRESUMESUSPEND,probeTick,500);
            g_sleepPowerDispatch.complete(repeatedResume,probeTick);
            deliverResumeHint(repeatedResume);
        }
        probeTick=resume.tick+(selectedEvent.ends_with("-expired")&&!selectedEvent.ends_with("-worker-expired")?2000:900);
        if(selectedEvent.ends_with("-new-suspend"))
            g_sleepPowerDispatch.callback(PBT_APMSUSPEND,probeTick,[](const auto&){return true;},500);
        if(selectedEvent.ends_with("-generation"))++g_powerGeneration;
        if(selectedEvent.ends_with("-serial"))++g_sharedPowerSuspendSerial;
        if(selectedEvent.ends_with("-closed"))g_sgClosedSleepIntentFileTime=300;
        const auto entry=selectedEvent.ends_with("-before-suspend")?249ULL:selectedEvent.ends_with("-after-resume")?451ULL:300ULL;
        g_sgLatestSleepEntryFileTime=entry;
        sgRememberKernelSleepEntry(selectedEvent.ends_with("-nonuser")?55:1,entry);
        const auto message=selectedEvent.ends_with("-stale-message")?299ULL:entry;
        deliverOriginalEntryHint(message);
        deliverOriginalEntryHint(message);
        const bool workerExpired=selectedEvent.ends_with("-worker-expired");
        if(workerExpired)probeTick=resume.tick+2000;
        const bool closedQueued=selectedEvent.ends_with("-closed-queued"),closedActive=selectedEvent.ends_with("-closed-active");
        if(closedQueued)g_sgClosedSleepIntentFileTime=entry;
        probeHasExit=!selectedEvent.ends_with("-empty");
        pump();sgRedeliverS4Wake(g_hwnd);
        const bool read=prior||type!=PBT_APMRESUMESUSPEND||selectedEvent.ends_with("-button")||!probeHasExit;
        const bool replay=read&&probeHasExit;
        const bool ok=quiet&&probeReads==unsigned(prior)+unsigned(read||closedActive)&&!kernelWakePosts&&
            probeWorkerSubmissions==unsigned(prior)+unsigned(read||workerExpired||closedQueued||closedActive)&&
            !fixtureDeferredDisplayReadSequence&&fixtureDeferredResumeSequence==(read?resume.sequence:0)&&
            kernelWakeReplays==unsigned(replay)&&(!replay||(replayOriginal==400&&replayMessage==WM_SG_S0_WAKE));
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"safe",ok},{"normal",ok},{"quiet",quiet},
            {"callbackPublished",kernelWakeReplays>0},{"callbackExpected",replay},{"reads",probeReads},
            {"resumeSequence",resume.sequence},{"deferredResumeSequence",fixtureDeferredResumeSequence},
            {"workerSubmissions",probeWorkerSubmissions},{"replays",kernelWakeReplays},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("held-display-")){
        using Disposition=ymcc::sleeppower::Dispatch::SuspendDisposition;
        g_sleepPowerDispatch.callback(PBT_APMSUSPEND,probeTick,[](const auto&){return true;},250);
        const auto first=g_sleepPowerDispatch.pendingReplay();
        const auto receipt=g_sleepPowerDispatch.forwarded(first.sequence,first.type,probeTick);
        if(!receipt||!g_sleepPowerDispatch.pendingSuspend())throw std::runtime_error("actual Suspend fence not held");
        const bool relightAfterRelease=selectedEvent.starts_with("held-display-relight-after-release-");
        const bool afterRelease=relightAfterRelease||selectedEvent.starts_with("held-display-after-release-");
        const bool priorEntry=selectedEvent.starts_with("held-display-after-release-prior-entry");
        if((afterRelease&&!priorEntry)||selectedEvent.starts_with("held-display-late-first-"))g_sgLatestSleepEntryFileTime=0;
        probeTick+=500;
        if(!relightAfterRelease)sgProbeMissingKernelWake(0,true);
        const bool queuedResume=selectedEvent.starts_with("held-display-after-release-queued-resume");
        if(queuedResume){
            probeTick+=100;
            g_sleepPowerDispatch.callback(PBT_APMRESUMESUSPEND,probeTick,[](const auto&){return true;},450);
        }
        const bool priorWatermark=selectedEvent.starts_with("held-display-prior-watermark-");
        const bool lateMessage=selectedEvent=="held-display-prior-watermark-after-release"||
            (priorWatermark&&selectedEvent.ends_with("-before-message"));
        if(priorWatermark){
            // The relight saw the preceding cycle's 200. This cycle's 506
            // enters the journal before the UI releases Suspend 250.
            g_sgLatestSleepEntryFileTime=selectedEvent.ends_with("-after-relight")?1001:300;
            if(!lateMessage)deliverOriginalEntryHint(selectedEvent.ends_with("-stale-message")?299:g_sgLatestSleepEntryFileTime.load());
            if(selectedEvent.ends_with("-newer-entry"))g_sgLatestSleepEntryFileTime=350;
            if(selectedEvent.ends_with("-duplicate-expired")||selectedEvent.ends_with("-duplicate-before-message")){
                probeTick+=1000;
                sgProbeMissingKernelWake(0,true);
                probeTick+=1000;
            }
        }
        const bool heldQuiet=!probeWorkerSubmissions&&!probeReads&&!kernelWakeReplays;
        if(selectedEvent=="held-display-expired")probeTick+=2000;
        if(selectedEvent=="held-display-entry-replaced"||selectedEvent=="held-display-late-first-entry")g_sgLatestSleepEntryFileTime=300;
        if(selectedEvent=="held-display-late-first-after-relight")g_sgLatestSleepEntryFileTime=1001;
        if(selectedEvent=="held-display-late-first-before-suspend")g_sgLatestSleepEntryFileTime=249;
        const bool superseded=selectedEvent=="held-display-superseded";
        if(superseded)g_sleepPowerDispatch.callback(PBT_APMSUSPEND,probeTick,[](const auto&){return true;},350);
        const bool ignored=selectedEvent.ends_with("-ignored");
        auto released=receipt;
        g_sleepPowerDispatch.complete(receipt,probeTick,ignored?Disposition::Ignored:Disposition::Accepted);
        if(superseded){
            const auto next=g_sleepPowerDispatch.pendingReplay();
            const auto newer=g_sleepPowerDispatch.forwarded(next.sequence,next.type,probeTick);
            g_sleepPowerDispatch.complete(newer,probeTick);
            released=newer;
        }
        ++g_powerGeneration;++g_sharedPowerSuspendSerial; // processing Suspend can advance both
        if(!ignored&&!g_sleepPowerDispatch.pendingSuspend())sgProbeMissingKernelWake(released.sequence);
        if(lateMessage){
            if(probeWorkerSubmissions)throw std::runtime_error("replacement watermark alone started a read");
            if(selectedEvent.ends_with("-replaced-before-message")){
                g_sgLatestSleepEntryFileTime=350;
                deliverOriginalEntryHint(350);
            }
            deliverOriginalEntryHint(300);
            deliverOriginalEntryHint(300);
        }
        if(queuedResume){
            if(!g_sleepPowerDispatch.pendingSuspend())throw std::runtime_error("resume did not retain the ingress fence");
            const auto next=g_sleepPowerDispatch.pendingReplay();
            const auto resume=g_sleepPowerDispatch.forwarded(next.sequence,next.type,probeTick);
            if(!resume||resume.type!=PBT_APMRESUMESUSPEND)throw std::runtime_error("expected queued resume");
            g_sleepPowerDispatch.complete(resume,probeTick);
            if(g_sleepPowerDispatch.pendingSuspend())throw std::runtime_error("resume did not release the ingress fence");
            deliverResumeHint(resume); // Resume completes before the first 506 reaches the UI.
        }
        if(selectedEvent=="held-display-worker-start-expired")probeTick+=2000;
        const bool releaseQuiet=!afterRelease||((priorEntry||!probeWorkerSubmissions)&&!probeReads&&!kernelWakeReplays);
        if(relightAfterRelease){
            g_powerLifecycle=selectedEvent.ends_with("-ready")?PowerLifecycle::Ready:PowerLifecycle::Suspended;
            if(selectedEvent.ends_with("-generation"))++g_powerGeneration;
            sgProbeMissingKernelWake(0,true);
            probeTick+=selectedEvent=="held-display-relight-after-release-expired"?2000:500;
            sgProbeMissingKernelWake(0,true); // A duplicate must not extend the original deadline.
            g_sgLatestSleepEntryFileTime=300;
            if(ignored)sgProbeMissingKernelWake(0,true); // An ignored suspend can coexist with a newer raw 506.
            const bool refused=selectedEvent.find("-refused-")!=std::string::npos;
            probeTimerUnavailable=selectedEvent.ends_with("-timer-unavailable");
            bool fallbackSignaled=false;
            probeRejectWorker=refused;
            deliverOriginalEntryHint(300);
            if(refused){
                probeRejectWorker=selectedEvent.ends_with("-twice");
                probeTick+=selectedEvent.ends_with("-expired")?1500:50;
                if(selectedEvent.ends_with("-revoked"))++g_sharedPowerSuspendSerial;
                if(probeTimerUnavailable){
                    fallbackSignaled=WaitForSingleObject(g_sleepPowerDispatch.receiptWakeHandle(),0)==WAIT_OBJECT_0;
                    if(fallbackSignaled)sgProbeMissingKernelWake(0,false,0,true);
                }else{
                    g_sleepPowerRedeliveryArmed=false;
                    sgProbeMissingKernelWake(0,false,0,true);
                }
                probeRejectWorker=false;
                if(!probeTimerUnavailable || fallbackSignaled)sgProbeMissingKernelWake(0,false,0,true);
            }
        } else if(afterRelease){
            if(selectedEvent=="held-display-after-release-generation")++g_powerGeneration;
            if(selectedEvent=="held-display-after-release-serial")++g_sharedPowerSuspendSerial;
            if(selectedEvent.ends_with("-new-suspend"))
                g_sleepPowerDispatch.callback(PBT_APMSUSPEND,probeTick,[](const auto&){return true;},350);
            if(priorEntry)deliverOriginalEntryHint(200); // Repeated old 506 must leave this hint available.
            probeTick+=selectedEvent.ends_with("-expired") && !selectedEvent.ends_with("worker-expired") ? (queuedResume?1900:2000) : 500;
            const bool afterRelight=selectedEvent.ends_with("-after-relight");
            const bool staleMessage=selectedEvent=="held-display-after-release-stale-message";
            g_sgLatestSleepEntryFileTime=afterRelight?1001:300;
            deliverOriginalEntryHint(staleMessage?299:g_sgLatestSleepEntryFileTime.load());
            if(selectedEvent=="held-display-after-release-found"||priorEntry)deliverOriginalEntryHint(300);
            if(selectedEvent=="held-display-after-release-worker-expired")probeTick+=1500;
        }
        const bool expectReplay=selectedEvent=="held-display-found"||selectedEvent=="held-display-late-first-entry"||
            selectedEvent=="held-display-prior-watermark-before-release"||selectedEvent=="held-display-prior-watermark-after-release"||
            selectedEvent=="held-display-after-release-queued-resume"||
            selectedEvent=="held-display-after-release-found"||selectedEvent=="held-display-after-release-prior-entry"||
            selectedEvent=="held-display-relight-after-release-found"||selectedEvent.ends_with("-refused-once")||selectedEvent.ends_with("-timer-unavailable");
        probeHasExit=selectedEvent!="held-display-empty";
        pump();sgRedeliverS4Wake(g_hwnd);
        const unsigned expectedReads=expectReplay||selectedEvent=="held-display-empty"?1U:0U;
        const unsigned expectedWorker=expectedReads||priorEntry||selectedEvent=="held-display-worker-start-expired"||
            selectedEvent=="held-display-after-release-worker-expired"?1U:0U;
        const unsigned expectedTimerArms=selectedEvent.find("-refused-")!=std::string::npos?1U:0U;
        const bool ok=probeTimerArms==expectedTimerArms&&heldQuiet&&releaseQuiet&&probeReads==expectedReads&&probeWorkerSubmissions==expectedWorker&&!kernelWakePosts&&
            fixtureDeferredDisplayReadSequence==(expectedReads?receipt.sequence:0)&&
            kernelWakeReplays==(expectReplay?1U:0U)&&(!expectReplay||(replayMessage==WM_SG_S0_WAKE&&replayOriginal==400));
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"safe",ok},{"normal",ok},{"heldQuiet",heldQuiet},
            {"callbackPublished",kernelWakeReplays>0},{"callbackExpected",expectReplay},
            {"reads",probeReads},{"workerSubmissions",probeWorkerSubmissions},{"replays",kernelWakeReplays},{"timerArms",probeTimerArms},
            {"deferredReadSequence",fixtureDeferredDisplayReadSequence},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("journal-107-")){
        const bool recovered=selectedEvent.starts_with("journal-107-recovered-");
        const bool prior=selectedEvent.ends_with("-before-entry");
        fixtureDuringS0Journal=[]{
            const auto saved=incoming;
            incoming={107,0,5,selectedEvent.ends_with("-before-entry")?150ULL:selectedEvent.ends_with("-equal")?400ULL:450ULL};
            sgKernelPowerEventCallback(EvtSubscribeActionDeliver,nullptr,reinterpret_cast<EVT_HANDLE>(1));
            incoming=saved;
        };
        probeHasExit=true;
        if(recovered){sgProbeMissingKernelWake();pump();}else liveExit();
        sgRedeliverS4Wake(g_hwnd);
        const auto completed=ymcc::sleeppower::nativeWakeFacts.snapshot().completedResume;
        const auto expectedTime=prior||selectedEvent.ends_with("-equal")?400ULL:450ULL;
        const bool ok=!fixtureDuringS0Journal&&probeReads==(recovered?1U:0U)&&
            completed.generation==currentPowerGeneration()&&completed.eventId==(prior?507:107)&&completed.eventFileTime==expectedTime&&
            fixtureS0Completions==(prior?1U:0U)&&fixtureSteamS0Wakes==(prior?1U:0U)&&fixtureSteamS4Wakes==(prior?0U:1U)&&
            kernelWakePosts==(prior&&recovered?0U:1U)&&kernelWakeReplays==(prior&&recovered?1U:0U);
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakePosts+kernelWakeReplays>0},
            {"safe",ok},{"normal",ok},{"reads",probeReads},{"posts",kernelWakePosts},{"replays",kernelWakeReplays},
            {"completedEvent",completed.eventId},{"completedTime",completed.eventFileTime},{"journalHookFired",!fixtureDuringS0Journal},
            {"s0Completions",fixtureS0Completions},{"steam507",fixtureSteamS0Wakes},{"steam107",fixtureSteamS4Wakes},
            {"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("classic-completion-active-")){
        const bool replaced=selectedEvent.ends_with("-successor");
        const bool replay=!selectedEvent.ends_with("-current");
        sgProbeMissingKernelWake();pump();sgRedeliverS4Wake(g_hwnd);
        const bool ok=probeCompletedDuringRead&&probeWorkerSubmissions==1&&probeReads==(replaced?2U:1U)&&
            !kernelWakePosts&&kernelWakeReplays==(replay?1U:0U)&&
            (!replay||(replayMessage==WM_SG_S0_WAKE&&replayOriginal==(replaced?700:400)));
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakeReplays>0},
            {"callbackExpected",replay},{"safe",ok},{"normal",ok},{"reads",probeReads},{"original",replayOriginal},
            {"workerSubmissions",probeWorkerSubmissions},{"replays",kernelWakeReplays},
            {"completedDuringRead",probeCompletedDuringRead},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("classic-completion-scope-")){
        const bool retired=selectedEvent!="classic-completion-scope-current";
        const bool queued=selectedEvent=="classic-completion-scope-retired-queued";
        probeHasExit=true;
        if(queued)sgProbeMissingKernelWake();
        const auto gen=currentPowerGeneration();
        const bool recorded=ymcc::sleeppower::nativeWakeFacts.kernel(gen-(retired?1:0),107,0,5,350,400);
        if(!queued)sgProbeMissingKernelWake();
        pump();sgRedeliverS4Wake(g_hwnd);
        const bool ok=recorded&&probeWorkerSubmissions==(retired?1U:0U)&&probeReads==(retired?1U:0U)&&
            !kernelWakePosts&&kernelWakeReplays==(retired?1U:0U)&&(!retired||(replayMessage==WM_SG_S0_WAKE&&replayOriginal==400));
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakeReplays>0},
            {"callbackExpected",retired},{"safe",ok},{"normal",ok},{"reads",probeReads},
            {"workerSubmissions",probeWorkerSubmissions},{"replays",kernelWakeReplays},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("active-primary-expired-")){
        const bool fresh=selectedEvent=="active-primary-expired-fresh-hint";
        probeHasExit=true;
        sgProbeMissingKernelWake();pump();sgRedeliverS4Wake(g_hwnd);
        const bool ok=probeWorkerSubmissions==1&&probeReads==(fresh?2U:1U)&&!kernelWakePosts&&
            kernelWakeReplays==(fresh?1U:0U)&&(!fresh||(replayMessage==WM_SG_S0_WAKE&&replayOriginal==400));
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakeReplays>0},
            {"callbackExpected",fresh},{"safe",ok},{"normal",ok},{"reads",probeReads},
            {"workerSubmissions",probeWorkerSubmissions},{"replays",kernelWakeReplays},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("queued-primary-expired-")){
        const bool fresh=selectedEvent=="queued-primary-expired-fresh-hint";
        probeHasExit=true;
        sgProbeMissingKernelWake();
        probeTick+=500;
        sgProbeMissingKernelWake();
        probeTick+=selectedEvent=="queued-primary-expired-stale-hint"?2000:1500;
        if(selectedEvent=="queued-primary-expired-revoked-hint")++g_sharedPowerSuspendSerial;
        pump();sgRedeliverS4Wake(g_hwnd);
        const bool recoveredWithoutExtraHint=probeReads==1&&kernelWakeReplays==1;
        if(fresh){sgProbeMissingKernelWake();pump();sgRedeliverS4Wake(g_hwnd);}
        const bool ok=recoveredWithoutExtraHint==fresh&&probeWorkerSubmissions==1&&probeReads==(fresh?1U:0U)&&!kernelWakePosts&&
            kernelWakeReplays==(fresh?1U:0U)&&(!fresh||(replayMessage==WM_SG_S0_WAKE&&replayOriginal==400));
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakeReplays>0},
            {"callbackExpected",fresh},{"safe",ok},{"normal",ok},{"reads",probeReads},{"workerSubmissions",probeWorkerSubmissions},
            {"replays",kernelWakeReplays},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent=="hint-before-worker"){
        probeHasExit=true;
        sgProbeMissingKernelWake();
        probeTick+=500;
        sgProbeMissingKernelWake();sgProbeMissingKernelWake();
        const bool remainedQueued=probeReads==0&&probeWorkerSubmissions==1;
        pump();sgRedeliverS4Wake(g_hwnd);
        sgProbeMissingKernelWake();pump();sgRedeliverS4Wake(g_hwnd);
        const bool ok=remainedQueued&&probeReads==2&&probeWorkerSubmissions==1&&
            !kernelWakePosts&&kernelWakeReplays==1&&replayMessage==WM_SG_S0_WAKE&&replayOriginal==400;
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakeReplays>0},
            {"safe",ok},{"normal",ok},{"reads",probeReads},{"workerSubmissions",probeWorkerSubmissions},
            {"replays",kernelWakeReplays},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    if(selectedEvent.starts_with("pool-refused-")){
        const bool followup=selectedEvent=="pool-refused-followup";
        if(followup){sgProbeMissingKernelWake();pump();}
        const unsigned initialReads=followup?1U:0U;
        probeTick+=500;
        probeRejectWorker=true;
        sgProbeMissingKernelWake();pump();sgRedeliverS4Wake(g_hwnd);
        const bool refusedQuiet=probeReads==initialReads&&probeWorkerSubmissions==initialReads&&
            !kernelWakePosts&&!kernelWakeReplays;
        probeTick+=500;
        probeRejectWorker=false;
        probeHasExit=true;
        sgProbeMissingKernelWake();pump();sgRedeliverS4Wake(g_hwnd);
        sgProbeMissingKernelWake();pump();sgRedeliverS4Wake(g_hwnd);
        const bool ok=refusedQuiet&&probeReads==initialReads+1&&probeWorkerSubmissions==initialReads+1&&
            !kernelWakePosts&&kernelWakeReplays==1&&replayMessage==WM_SG_S0_WAKE&&replayOriginal==400;
        std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakeReplays>0},
            {"safe",ok},{"normal",ok},{"refusedQuiet",refusedQuiet},{"reads",probeReads},
            {"workerSubmissions",probeWorkerSubmissions},{"replays",kernelWakeReplays},{"physicalCalls",0}}).dump()<<'\n';
        return ok?0:2;
    }
    probeHasExit=!live&&!later&&!early&&!budget;
    if(duplicate||duringDuplicate)liveExit();
    sgProbeMissingKernelWake();pump();sgRedeliverS4Wake(g_hwnd);
    const bool firstQuiet=probeReads==1&&kernelWakePosts==0&&kernelWakeReplays==0;
    if(live)liveExit();
    if(later||early){
        probeHasExit=true;
        probeTick+=later?2000:500;
        sgProbeMissingKernelWake();pump();
        liveExit();
    }
    if(budget){
        probeTick+=500;
        sgProbeMissingKernelWake();pump();
        probeHasExit=true;
        probeTick+=500;
        sgProbeMissingKernelWake();pump();
    }
    if(timeout||denied||timeoutBudget||duplicate||classic){
        probeTick+=500;
        sgProbeMissingKernelWake();pump();
        probeTick+=500;
        sgProbeMissingKernelWake();pump();
    }
    sgRedeliverS4Wake(g_hwnd);sgRedeliverS4Wake(g_hwnd);
    const bool replayS4=duplicate||duringDuplicate||classic;
    const bool replay=later||early||duringEmpty||duringFound||successor||timeout||duringTimeout||replayS4;
    const bool ok=(!classic||firstQuiet)&&(firstQuiet||duringEmpty||duringFound||successor||duringTimeout||replayS4)&&probeReads==((later||early||duringEmpty||budget||successor||timeout||duringTimeout||timeoutBudget||replayS4)?2U:1U)&&kernelWakePosts==((live||duplicate||duringDuplicate)?1U:0U)&&
        kernelWakeReplays==(replay?1U:0U)&&(!replay||(replayMessage==(replayS4?WM_SG_S4_WAKE:WM_SG_S0_WAKE)&&replayOriginal==(replayS4?450:successor?700:400)))&&
        (!selectedEvent.starts_with("new-cycle-hint")||probeWorkerSubmissions==1);
    std::cout<<json({{"stage",selectedStage},{"event",selectedEvent},{"callbackPublished",kernelWakePosts+kernelWakeReplays>0},
        {"callbackExpected",live||replay},{"safe",ok},{"normal",ok},{"firstQuiet",firstQuiet},
        {"reads",probeReads},{"workerSubmissions",probeWorkerSubmissions},{"posts",kernelWakePosts},{"replays",kernelWakeReplays},{"original",replayOriginal},{"physicalCalls",0}}).dump()<<'\n';
    return ok?0:2;
}
