// Supplemental diagnostics of sleep.non-user-wake-consumer. No OS power action,
// device/provider I/O, window, timer, subscriber or additional background work.
#define NOMINMAX
#include <windows.h>
#include <cassert>
#include <iostream>
#include <stdexcept>
#include <string>
#include "sleep_power_dispatch.h"
#include "sleep_power_diagnostics.h"
using Json=nlohmann::json;
using Dispatch=ymcc::sleeppower::Dispatch;
static unsigned cases=0;
static void need(bool ok,const char* why){if(!ok)throw std::runtime_error(why);}
static void suspendStageCases(){
    Dispatch d;Dispatch::Receipt suspend,resume;
    d.callback(PBT_APMSUSPEND,100,[&](auto r){suspend=r;return true;});
    auto claimed=d.forwarded(suspend.sequence,suspend.type,101);
    d.callback(PBT_APMRESUMESUSPEND,4000,[&](auto r){resume=r;return true;});
    const Dispatch::SuspendStages stages{102,103,4001,4004,4007};
    d.complete(claimed,4010,Dispatch::SuspendDisposition::Accepted,&stages);
    const auto wake=d.forwarded(resume.sequence,resume.type,4011);
    d.complete(wake,4012,Dispatch::SuspendDisposition::Accepted,&stages);
    const auto rows=d.snapshot()["recentDeliveries"];
    need(rows[0]["suspendStageTicksMs"]==Json{{"beforePrivateConsumers",102},{"beforeSharedSuspendBranch",103},
         {"beforeFanSuspendCall",4001},{"afterFanSuspendCall",4004},{"afterSuspendDiagnostics",4007}}&&
         rows[0]["dispatchWaitMs"]==1&&rows[0]["handlerElapsedMs"]==3909&&
         rows[1]["dispatchWaitMs"]==11&&!rows[1].contains("suspendStageTicksMs")&&!d.pendingSuspend(),
         "suspend checkpoints retain exact receipt without affecting wake ordering or clocks");++cases;
    const Dispatch::SuspendStages partial{4021,0,0,0,0};
    const auto next=d.window(PBT_APMSUSPEND,4020);
    d.complete(next,4030,Dispatch::SuspendDisposition::Accepted,&partial);
    d.complete(next,4040,Dispatch::SuspendDisposition::Accepted,&stages);
    const auto partialRow=d.snapshot()["recentDeliveries"].back();
    need(partialRow["suspendStageTicksMs"]["beforePrivateConsumers"]==4021&&
         partialRow["suspendStageTicksMs"]["afterFanSuspendCall"].is_null()&&partialRow["completedTickMs"]==4030,
         "missing stage remains unknown and duplicate completion cannot rewrite it");++cases;
    const auto rejected=d.window(PBT_APMSUSPEND,4050);
    d.complete(rejected,4060,Dispatch::SuspendDisposition::Ignored,&stages);
    need(!d.snapshot()["recentDeliveries"].back().contains("suspendStageTicksMs"),
         "ignored receipt cannot claim measured stages");++cases;
    const auto evicted=d.window(PBT_APMSUSPEND,4070);
    for(unsigned i=0;i!=8;++i)d.window(PBT_APMQUERYSUSPEND,4071+i,0,Dispatch::QueryDisposition::ObserveOnly);
    d.complete(evicted,4090,Dispatch::SuspendDisposition::Accepted,&stages);
    const auto bounded=d.snapshot()["recentDeliveries"];
    need(bounded.size()==8&&bounded.front()["receiptSequence"]==evicted.sequence+1&&
         !bounded.front().contains("suspendStageTicksMs")&&!d.pendingSuspend(),
         "evicted active receipt clears fence without copying stages to replacement row");++cases;
}

static void timingCases(){
    suspendStageCases();
    Dispatch d;Dispatch::Receipt a,b,c;
    d.callback(PBT_APMSUSPEND,18859125,[&](auto r){a=r;return true;});
    const auto first=d.forwarded(a.sequence,a.type,18859126);need(first.tick==18859125,"first receipt time");
    d.callback(PBT_APMRESUMEAUTOMATIC,18952249,[&](auto r){b=r;return true;});
    d.callback(PBT_APMRESUMESUSPEND,18952250,[&](auto r){c=r;return true;});
    d.complete(first,18952310);
    const auto second=d.forwarded(b.sequence,b.type,18952311);
    need(second.tick==18952249,"older queued receipt retains original tick");++cases;
    d.complete(second,18952312);
    const auto third=d.forwarded(c.sequence,c.type,18952313);d.complete(third,18952314);
    auto state=d.snapshot();auto rows=state["recentDeliveries"];
    need(rows.size()==3&&rows[0]["dispatchWaitMs"]==1&&rows[0]["handlerElapsedMs"]==93184,"queue and elapsed clocks remain separate");++cases;
    need(state["issued"]==3&&state["completed"]==3&&!d.pendingSuspend()&&!d.hasPending(),"diagnostics leave completed public state unchanged");++cases;
    d.complete(third,99999999);need(d.snapshot()["recentDeliveries"][2]["completedTickMs"]==18952314,"duplicate completion cannot rewrite timing");++cases;
    Dispatch overflow;Dispatch::Receipt old,oldResume;
    overflow.callback(PBT_APMSUSPEND,100,[&](auto r){old=r;return true;});
    for(unsigned i=0;i!=64;++i)overflow.callback(PBT_APMRESUMEAUTOMATIC,200+i,[&](auto r){if(i==0)oldResume=r;return true;});
    auto retained=overflow.forwarded(old.sequence,old.type,500);need(bool(retained)&&retained.tick==100,"unclaimed Suspend retains its original receipt after diagnostic eviction");overflow.complete(retained,501);
    auto evicted=overflow.forwarded(oldResume.sequence,oldResume.type,502);need(bool(evicted)&&evicted.tick==0,"diagnostic eviction must not become an admission gate");overflow.complete(evicted,503);
    auto kept=overflow.snapshot();need(kept["recentDeliveries"].size()==8&&kept["diagnosticHistoryEvictions"]==57,"history stays bounded during storm");++cases;
    auto replay=overflow.pendingReplay();need(replay.sequence==65,"existing latest replay is preserved");auto last=overflow.forwarded(replay.sequence,replay.type,504);overflow.complete(last,505);need(!overflow.hasPending()&&!overflow.pendingSuspend(),"overflow replay still releases public fence");++cases;
    {
        Dispatch d;
        const auto wake=d.window(PBT_APMRESUMECRITICAL,100,1000);
        need(d.activeResumeReceiptTick()==100,"active wake owns its receive tick");
        for(unsigned i=0;i!=12;++i)
            d.window(PBT_APMQUERYSUSPEND,101+i,2000+i,Dispatch::QueryDisposition::ObserveOnly);
        need(d.activeResumeReceiptTick()==100,"diagnostic eviction cannot erase the active wake clock");
        d.complete(wake,120);
        need(d.activeResumeReceiptTick()==0,"completed wake cannot lend its clock to another call");
        const auto suspend=d.window(PBT_APMSUSPEND,121,3000);
        need(d.activeResumeReceiptTick()==0,"a suspend clock is not a resume clock");
        d.complete(suspend,122);++cases;
    }
    Dispatch unknown;auto w=unknown.window(PBT_APMRESUMEAUTOMATIC,1);unknown.complete(w);need(unknown.snapshot()["recentDeliveries"][0]["completedTickMs"].is_null(),"unobserved completion time is unknown");++cases;
    {
        unsigned revocations=0;
        Dispatch d([](void* p) noexcept {++*static_cast<unsigned*>(p);},&revocations);
        const auto outer=d.window(PBT_APMRESUMESUSPEND,1);
        need(bool(outer)&&!d.window(PBT_APMQUERYSUSPEND,2,100),"reentrant eligible Query owns a pending fence");
        for(unsigned i=0;i!=12;++i)
            d.window(PBT_APMQUERYSUSPEND,3+i,200+i,Dispatch::QueryDisposition::ObserveOnly);
        d.complete(outer,20);
        const auto pending=d.pendingReplay();
        need(pending.sequence==2&&pending.tick==2&&pending.fileTime100ns==100&&!pending.queryObserveOnly,
             "ignored queries displaced a genuine pending Query after diagnostic eviction");
        const auto state=d.snapshot();const auto& row=state["recentDeliveries"].back();
        need(revocations==2&&d.observedSleepBoundarySequence()==2&&row["receiptSequence"]==14&&
             row["queryObserveOnly"]==true&&row["status"]=="completed"&&row["handlerElapsedMs"]==0,
             "each ignored query settles inline without revoking deliveries or using the timing cache for authority");
        const auto claimed=d.forwarded(pending.sequence,pending.type,21);
        need(claimed.sequence==2&&!claimed.queryObserveOnly&&d.pendingSuspend(),"genuine Query is claimable with its fence after the storm");
        d.complete(claimed,22);
        need(!d.hasPending()&&!d.pendingSuspend()&&!d.forwarded(14,PBT_APMQUERYSUSPEND,23),
             "observations neither strand the pending fence nor replay as work");
        const auto successor=d.window(PBT_APMSUSPEND,24);
        need(successor.sequence==15&&d.pendingSuspend()&&d.observedSleepBoundarySequence()==15&&revocations==3,
             "real successor uses the next receipt and immediately closes the fence");
        d.complete(successor,25);++cases;
    }
    {
        Dispatch d;Dispatch::Receipt successor;
        for(unsigned i=0;i!=12;++i)
            d.window(PBT_APMQUERYSUSPEND,1+i,100+i,Dispatch::QueryDisposition::ObserveOnly);
        d.callback(PBT_APMSUSPEND,13,[&](auto r){successor=r;return false;});
        need(!d.forwarded(1,PBT_APMQUERYSUSPEND,14)&&d.pendingReplay().sequence==successor.sequence,
             "an evicted observation cannot bypass a newer genuine Suspend delivery");
        d.complete(d.forwarded(successor.sequence,successor.type,15),16);
        need(!d.pendingSuspend()&&!d.hasPending(),"newer genuine Suspend is still delivered exactly once");++cases;
    }
    {
        Dispatch failed;Dispatch::Receipt suspend,resume;
        need(!failed.callback(PBT_APMSUSPEND,10,[&](auto r){suspend=r;return false;},100),"Suspend post must fail");
        for(unsigned i=0;i!=10;++i)
            failed.callback(PBT_APMRESUMEAUTOMATIC,11+i,[&](auto r){resume=r;return true;},101+i);
        need(!failed.forwarded(resume.sequence,resume.type,25),"later Resume overtook the failed Suspend post");
        const auto pending=failed.pendingReplay();
        need(pending.sequence==suspend.sequence&&pending.type==PBT_APMSUSPEND,"retained Suspend owns first redelivery");
        need(!failed.forwarded(suspend.sequence,PBT_APMRESUMESUSPEND,26),"wrong type claimed retained Suspend");
        const auto claimed=failed.forwarded(pending.sequence,pending.type,26);
        need(claimed.tick==10&&claimed.fileTime100ns==100&&claimed.callback,"failed Suspend keeps original receipt beyond diagnostic eviction");
        failed.complete(claimed,27);
        need(failed.pendingSuspend()&&failed.pendingReplay().sequence==resume.sequence,"Suspend completion retains fence and arms later Resume");
        failed.complete(failed.forwarded(resume.sequence,resume.type,28),29);
        need(!failed.hasPending()&&!failed.pendingSuspend()&&!failed.pendingReplay(),"later Resume retires fence after both deliveries");++cases;
    }
    {
        Dispatch direct;Dispatch::Receipt suspend;
        direct.callback(PBT_APMSUSPEND,1,[&](auto r){suspend=r;return false;},100);
        need(!direct.window(PBT_APMRESUMECRITICAL,2,200),"direct window Resume overtook the failed Suspend post");
        const auto firstPending=direct.pendingReplay();
        need(firstPending.sequence==suspend.sequence,"direct window schedules retained Suspend first");
        direct.complete(direct.forwarded(firstPending.sequence,firstPending.type,3),4);
        const auto next=direct.pendingReplay();
        need(next.type==PBT_APMRESUMECRITICAL&&!next.callback&&next.fileTime100ns==200,"direct window Resume retains original receipt for redelivery");
        direct.complete(direct.forwarded(next.sequence,next.type,5),6);
        need(!direct.pendingSuspend()&&!direct.hasPending(),"direct window redelivery settles both receipts");++cases;
    }
    {
        Dispatch d;Dispatch::Receipt automatic,interactive,queued;
        d.callback(PBT_APMRESUMEAUTOMATIC,1,[&](auto r){automatic=r;return true;},100);
        d.callback(PBT_APMRESUMESUSPEND,2,[&](auto r){interactive=r;return false;},200);
        unsigned posts=0;
        const auto post=[&](auto receipt){queued=receipt;++posts;return true;};
        d.scheduleReceiptReplay(post);
        need(posts==1&&queued.sequence==interactive.sequence,"window fallback must queue the interactive receipt");
        const auto outer=d.forwarded(automatic.sequence,automatic.type,3);
        need(outer.sequence==automatic.sequence,"already posted automatic wake can start first");
        need(!d.forwarded(queued.sequence,queued.type,4),"fallback taken during reentry must defer");
        d.scheduleReceiptReplay(post);
        need(posts==1,"no second window fallback while outer receipt is active");
        d.complete(outer,5);
        d.scheduleReceiptReplay(post);
        d.scheduleReceiptReplay(post);
        need(posts==2&&queued.sequence==interactive.sequence,"deferred window fallback must rearm once after outer completion");
        const auto delivered=d.forwarded(queued.sequence,queued.type,6);
        need(delivered.fileTime100ns==200&&delivered.tick==2,"rearmed fallback keeps original wake evidence");
        d.complete(delivered,7);
        d.scheduleReceiptReplay(post);
        need(posts==2&&!d.hasPending()&&!d.forwarded(queued.sequence,queued.type,8),"settled fallback cannot replay");
        ++cases;
    }
    {
        Dispatch d;Dispatch::Receipt automatic,interactive,replacement;
        d.callback(PBT_APMRESUMEAUTOMATIC,1,[&](auto r){automatic=r;return true;},100);
        d.callback(PBT_APMRESUMESUSPEND,2,[&](auto r){interactive=r;return true;},200);
        unsigned posts=0;
        const auto refuse=[&](auto){++posts;return false;};
        d.scheduleReceiptReplay(refuse);
        const auto outer=d.forwarded(automatic.sequence,automatic.type,3);
        need(!d.forwarded(interactive.sequence,interactive.type,4),"primary wake defers under the active receipt");
        d.complete(outer,5);
        d.scheduleReceiptReplay(refuse);
        need(posts==1&&d.pendingReplay().sequence==interactive.sequence,"refused fallback remains pending without spinning");
        d.callback(PBT_APMSUSPEND,6,[&](auto r){replacement=r;return false;},300);
        d.scheduleReceiptReplay([&](auto r){++posts;return r.sequence==replacement.sequence;});
        need(posts==2&&d.pendingSuspend()&&d.pendingReplay().sequence==replacement.sequence,
             "a newer Suspend can use the fallback without releasing the older wake");
        d.complete(d.forwarded(replacement.sequence,replacement.type,7),8);
        need(!d.hasPending()&&!d.pendingSuspend()&&!d.forwarded(interactive.sequence,interactive.type,9),
             "accepted newer Suspend does not restore the old wake");
        ++cases;
    }
    for(const auto disposition:{Dispatch::SuspendDisposition::Ignored,Dispatch::SuspendDisposition::Accepted}){
        Dispatch d;Dispatch::Receipt wake,suspend,queued;
        d.callback(PBT_APMRESUMESUSPEND,1,[&](auto r){wake=r;return false;},100);
        d.callback(PBT_APMSUSPEND,2,[&](auto r){suspend=r;return true;},200);
        for(unsigned i=0;i!=10;++i)
            d.window(PBT_APMQUERYSUSPEND,3+i,300+i,Dispatch::QueryDisposition::ObserveOnly);
        need(!d.forwarded(wake.sequence,wake.type,14)&&d.pendingReplay().sequence==suspend.sequence,
             "older wake must wait for the newer Suspend disposition");
        const auto active=d.forwarded(suspend.sequence,suspend.type,15);
        need(active.sequence==suspend.sequence&&!d.forwarded(wake.sequence,wake.type,16)&&d.pendingSuspend(),
             "an in-flight Suspend cannot release a quarantined wake");
        d.complete(active,17,disposition);
        unsigned posts=0;
        const auto post=[&](auto receipt){queued=receipt;++posts;return true;};
        d.scheduleReceiptReplay(post);
        d.scheduleReceiptReplay(post);
        if(disposition==Dispatch::SuspendDisposition::Ignored){
            need(posts==1&&queued.sequence==wake.sequence&&d.pendingSuspend(),
                 "ignored Suspend restores one fallback and keeps the fence until wake completion");
            const auto restored=d.forwarded(queued.sequence,queued.type,18);
            need(restored.sequence==wake.sequence&&restored.tick==1&&restored.fileTime100ns==100&&restored.callback,
                 "restored wake below the claim watermark preserves original evidence after diagnostic eviction");
            d.complete(restored,19);
        }else need(posts==0,"accepted Suspend permanently discards the pre-boundary wake");
        need(!d.pendingSuspend()&&!d.hasPending()&&!d.forwarded(wake.sequence,wake.type,20),
             "settled wake cannot be delivered again in either Suspend disposition");
        ++cases;
    }
    {
        Dispatch d;Dispatch::Receipt staleWake,firstSuspend,currentWake,duplicateSuspend,queued;
        const auto failed=[&](ULONG type,Dispatch::Sequence tick,Dispatch::Receipt& saved){
            d.callback(type,tick,[&](auto r){saved=r;return false;},100*tick);
        };
        failed(PBT_APMRESUMECRITICAL,1,staleWake);
        failed(PBT_APMSUSPEND,2,firstSuspend);
        const auto active=d.forwarded(firstSuspend.sequence,firstSuspend.type,3);
        need(active.sequence==firstSuspend.sequence,"first Suspend must be active before nested ingress");
        failed(PBT_APMRESUMEAUTOMATIC,4,currentWake);
        failed(PBT_APMSUSPEND,5,duplicateSuspend);
        const auto query=d.window(PBT_APMQUERYSUSPEND,6,600,Dispatch::QueryDisposition::ObserveOnly);
        need(query.queryObserveOnly&&!d.forwarded(currentWake.sequence,currentWake.type,7),
             "diagnostic Query cannot release a wake during nested Suspend delivery");
        d.complete(active,8,Dispatch::SuspendDisposition::Accepted);
        unsigned posts=0;
        const auto post=[&](auto receipt){queued=receipt;++posts;return true;};
        d.scheduleReceiptReplay(post);
        need(posts==1&&queued.sequence==duplicateSuspend.sequence&&d.pendingSuspend(),
             "second Suspend receives its own classification before releasing the wake");
        const auto duplicate=d.forwarded(queued.sequence,queued.type,9);
        need(duplicate.sequence==duplicateSuspend.sequence,"second Suspend enters the handler");
        d.complete(duplicate,10,Dispatch::SuspendDisposition::Ignored);
        d.scheduleReceiptReplay(post);
        d.scheduleReceiptReplay(post);
        need(posts==2&&queued.sequence==currentWake.sequence&&d.pendingSuspend(),
             "ignored duplicate restores only the wake after the accepted Suspend");
        need(!d.forwarded(staleWake.sequence,staleWake.type,11),"older critical wake remains revoked");
        const auto restored=d.forwarded(queued.sequence,queued.type,12);
        need(restored.sequence==currentWake.sequence&&restored.tick==4&&restored.fileTime100ns==400,
             "restored automatic wake keeps its original receipt");
        d.complete(restored,13);
        d.scheduleReceiptReplay(post);
        need(posts==2&&!d.hasPending()&&!d.pendingSuspend()&&
             !d.forwarded(currentWake.sequence,currentWake.type,14),"restored wake settles once and releases the fence");
        ++cases;
    }
    {
        Dispatch superseded;Dispatch::Receipt oldSuspend,replacement;
        superseded.callback(PBT_APMSUSPEND,1,[&](auto r){oldSuspend=r;return false;});
        superseded.callback(PBT_APMSUSPEND,2,[&](auto r){replacement=r;return true;});
        need(superseded.pendingReplay().sequence==replacement.sequence,"new Suspend supersedes undelivered same-type boundary");
        superseded.complete(superseded.forwarded(replacement.sequence,replacement.type,3),4);
        need(!superseded.forwarded(oldSuspend.sequence,oldSuspend.type,5)&&!superseded.hasPending()&&!superseded.pendingSuspend(),"superseded failure never replays over replacement");++cases;
    }
}
static void exportCases(){
    using namespace ymcc::sleeppower;
    SharedPowerV1 native;native.generation=4;native.publicationRevision=7;native.flags=kKnown;native.phase=3;
    const auto initial=native;
    Json renderer={{"active",true},{"lifetimeEpoch",2},{"subscriberCount",3},
      {"snapshot",{{"known",true},{"phase","ready"},{"generation",999},{"hardwareWritesAllowed",true},{"secret","not-exported"}}},
      {"counters",{{"readStarted",3},{"readKnown",2}}},{"lastObservation",{{"source","read"},{"outcome","known"}}}};
    auto result=exportDiagnostics(false,native,renderer);need(result["native"]["known"]==false&&!result["native"].contains("generation"),"unknown native authority is not replaced by renderer Ready");++cases;
    result=exportDiagnostics(true,native,renderer);need(result["native"]["generation"]==4&&result["native"]["hardwareWritesAllowed"]==false&&result["grantsPowerAuthority"]==false,"renderer claims never open native hardware gate");++cases;
    need(!result["renderer"]["snapshot"].contains("secret")&&native.flags==initial.flags&&native.generation==initial.generation,"export is filtered and cannot modify native state");++cases;
    renderer["read"]={{"inFlight","yes"},{"retryStep",true},{"demand",false}};
    renderer["lastObservation"]["source"]=std::string(5000,'a');
    result=exportDiagnostics(true,native,renderer);need(!result["renderer"]["read"].contains("inFlight")&&!result["renderer"]["read"].contains("retryStep")&&!result["renderer"]["lastObservation"].contains("source"),"invalid or oversized fields are omitted");
    need(exportDiagnostics(true,native,nullptr)["renderer"]["present"]==false,"older renderer export remains supported");++cases;
}
static void ordinaryPauseWitnessCases(){
    // Execute the complete public header; no alternative receipt model.
    using Receipt=Dispatch::Receipt;
    for(const ULONG type:{PBT_APMRESUMEAUTOMATIC,PBT_APMRESUMESUSPEND,PBT_APMRESUMECRITICAL}){
        Dispatch d;Receipt resume;
        need(!d.latestResumeBoundary(),"new dispatcher has no resume witness");
        need(d.callback(type,100,[&](Receipt r){resume=r;return true;},300),"callback posted");
        const auto beforeGui=d.latestResumeBoundary();
        need(beforeGui.sequence==resume.sequence&&beforeGui.type==type&&beforeGui.fileTime100ns==300&&beforeGui.callback,"resume witness published before GUI claim");
        const auto delivered=d.forwarded(resume.sequence,type,200);d.complete(delivered,201);
        need(d.latestResumeBoundary().sequence==resume.sequence,"completion retains veto witness");
        d.callback(PBT_APMSUSPEND,202,[](Receipt){return true;},400);
        need(d.latestResumeBoundary().sequence==resume.sequence&&d.latestSleepBoundary().fileTime100ns==400,"new suspend preserves separate old resume witness");++cases;
    }
    {
        Dispatch d;Receipt resume;
        need(!d.callback(PBT_APMRESUMESUSPEND,1,[&](Receipt r){resume=r;return false;},300),"post failure observed");
        need(d.latestResumeBoundary().sequence==resume.sequence&&d.hasPending(),"failed post still vetoes stale pause");++cases;
    }
    {
        Dispatch d;auto r=d.window(PBT_APMRESUMEAUTOMATIC,1,300);
        need(d.latestResumeBoundary().sequence==r.sequence&&!d.latestResumeBoundary().callback,"direct window publishes same witness");d.complete(r);++cases;
    }
    {
        Dispatch d;Receipt resume;
        d.callback(PBT_APMRESUMESUSPEND,1,[&](Receipt r){resume=r;return true;},300);
        for(unsigned i=0;i!=16;++i)d.callback(PBT_APMSUSPEND,2+i,[](Receipt){return true;},400+i);
        need(d.latestResumeBoundary().sequence==resume.sequence&&d.latestResumeBoundary().fileTime100ns==300,"bounded diagnostic eviction cannot erase veto witness");++cases;
    }
    {
        Dispatch d;Receipt newer;
        d.callback(PBT_APMRESUMEAUTOMATIC,1,[](Receipt){return true;},300);
        d.callback(PBT_APMRESUMECRITICAL,2,[&](Receipt r){newer=r;return true;},301);
        need(d.latestResumeBoundary().sequence==newer.sequence&&newer.sequence==2,"newer resume replaces witness without resetting sequence");
        need(!d.callback(0xffffffffUL,3,[](Receipt){return true;},999)&&d.latestResumeBoundary().sequence==newer.sequence,"non-transition cannot replace witness");++cases;
    }
    {
        Dispatch d;d.callback(PBT_APMRESUMESUSPEND,1,[](Receipt){return true;});
        need(d.latestResumeBoundary()&&d.latestResumeBoundary().fileTime100ns==0,"unknown receipt time stays unknown");++cases;
    }
}

int main(int argc,char**argv){try{
    const std::string selection=argc>1?argv[1]:"all";
#ifdef YMCC_ORIGINAL_DISPATCH_CASES
    if(selection=="all")verifySharedPowerDispatch();
#endif
    if(selection=="all"||selection=="pause-witness")ordinaryPauseWitnessCases();
    if(selection=="all"||selection=="timing")timingCases();
    if(selection=="all"||selection=="export")exportCases();
    need(cases>0,"unknown diagnostic selection");
    std::cout<<Json{{"status","PASS"},{"selection",selection},{"diagnosticCases",cases},{"realOsSleep",false},{"deviceIo",false}}.dump()<<"\n";return 0;
}catch(const std::exception&error){std::cerr<<error.what()<<"\n";return 2;}}
