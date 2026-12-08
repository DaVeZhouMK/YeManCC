static ULONGLONG probeTick=1000;
static unsigned probeReads=0;
static unsigned probeWorkerSubmissions=0;
static bool probeRejectWorker=false;
static bool probeHasExit=false;
static void sgProbeMissingKernelWake() noexcept;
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
    if(selectedEvent.starts_with("new-cycle-hint")){
        if(probeReads==1&&entry==200&&!boundary&&current()){
            // The only hint for the new cycle arrives before the stale read returns.
            ++g_powerGeneration;
            ++g_sharedPowerSuspendSerial;
            g_sgLatestSleepEntryFileTime=500;
            probeTick+=500;
            sgProbeMissingKernelWake();
            if(selectedEvent=="new-cycle-hint-expired")probeTick+=2000;
            return Result{{400,507,1,0,true},"query-original",0};
        }
        if(entry==500&&!boundary&&current()){
            incoming={507,1,0,700};
            return Result{{700,507,1,0,true},"query-original",0};
        }
        return Result{{},{},ERROR_CANCELLED};
    }
    if(entry!=200||boundary||!current())return Result{{},{},ERROR_CANCELLED};
    if(selectedEvent=="duplicate-then-s4"||selectedEvent=="hint-during-duplicate"||selectedEvent=="s3-evidence-then-s4"){
        if(probeReads==1){
            if(selectedEvent=="hint-during-duplicate"){
                probeTick+=500;
                sgProbeMissingKernelWake();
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
            sgProbeMissingKernelWake();
        }
        return Result{{},{},ERROR_TIMEOUT};
    }
    if(selectedEvent=="new506")g_sgLatestSleepEntryFileTime=500;
    if(selectedEvent=="new-suspend")g_sleepPowerDispatch.callback(PBT_APMSUSPEND,probeTick,[](const auto&){return true;},500);
    if(probeReads==1&&selectedEvent.starts_with("hint-during-")){
        probeTick+=500;
        sgProbeMissingKernelWake();
        if(selectedEvent=="hint-during-superseded")g_sgLatestSleepEntryFileTime=500;
        if(selectedEvent!="hint-during-found")return Result{};
    }
    if(!probeHasExit)return Result{};
    return Result{{400,507,1,0,true},"query-original",0};
}

#define GetTickCount64() probeTick
#include "sgProbeMissingKernelWake.inc"
#undef GetTickCount64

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
