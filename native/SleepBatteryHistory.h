#pragma once
#include "sleep_residency_evidence.h"
#include "fan_return_history.h"
// A bounded, passive journal. No timer, worker, hardware probing or disk I/O.
namespace sleepBatteryHistory {

// Existing monitor IOCTL only; not a driver wait or wake source. On any
// ambiguity drop the observation, never carry it into another transition.
struct EntryPack {
    ULONGLONG revision{},started{},finished{},utc{};
    ULONG tag{},remaining{},full{};
};
struct Sample {
    unsigned long long utc, tick, cycle;
    int percent, kind;
    bool draining;
    json game;
    int classic=0,ac=-1;
    ULONGLONG original=0;
    ULONGLONG receiptSequence=0,duplicateAt=0;
    ULONGLONG classicAt=0,returnAt=0,returnTick=0;
    ULONGLONG entryPresetStamp=0,presetOrigin=0; // Original suspend only. Never authorizes a wake or S4.
    ULONGLONG gameOwner=0,gameBirth=0; DWORD gamePid=0; bool gameResumeReturned=false,gameThreadsRunning=false;
    ULONGLONG radioToken=0,radioGeneration=0,radioOffTick=0,radioOnTick=0;
    EntryPack pack{};
};
static std::mutex gate;
static Sample samples[768]{};
static size_t cursor{};
static bool enabled=true;
static EntryPack recentPack{};
static std::atomic<bool> packAvailable{false};
// Only the monitor worker publishes. Invalidate on failed batches even if the
// journal is busy, and never wait behind the dashboard or a power callback.
template<class Counters>
static void monitorPack(const Counters& c,const ymcc::powerSource::Snapshot& power,
                        ULONGLONG start) noexcept {
    packAvailable.store(false,std::memory_order_release);
    if(!start||!c.tag||!c.remaining||c.remaining>c.full||c.full>1000000||
       !power.readable||!power.known||!power.hasBattery||!power.batteryKnown||
       power.ac!=0||!power.revision||power.observedAt!=start)return;
    const auto at=sgNowFileTime(),end=GetTickCount64();
    if(end<start||end-start>5000)return;
    try{
        std::unique_lock lock(gate,std::try_to_lock);
        if(lock&&enabled){
            recentPack={power.revision,start,end,at,c.tag,c.remaining,c.full};
            packAvailable.store(true,std::memory_order_release);
        }
    }catch(...){}
}
static EntryPack takeEntryPack(const ymcc::powerSource::Snapshot& power,ULONGLONG tick,ULONGLONG at) noexcept {
    if(!packAvailable.exchange(false,std::memory_order_acq_rel))return {};
    const auto& c=recentPack;
    if(!c.revision||c.revision!=power.revision||!power.known||power.ac!=0||
       !power.readable||!power.batteryKnown||!power.hasBattery||
       power.status.ACLineStatus!=0||power.status.BatteryFlag==255||(power.status.BatteryFlag&(4|8|128))||
       !c.started||c.finished<c.started||tick<=c.finished||tick-c.started>5000||
       !c.utc||at<=c.utc||at-c.utc>50000000ULL)return {};
    const auto elapsed=tick-c.finished,wall=(at-c.utc)/10000ULL;
    if((wall>elapsed?wall-elapsed:elapsed-wall)>100)return {};
    return c;
}
static unsigned long long pending{},lastRead{};
static std::deque<json> outcomes;
static ymcc::sleepdrain::PresetHistory presets;
static ymcc::sleepdrain::EntryDelivery delivery;
static ymcc::sleepdrain::PercentDelivery percentages;
static void percentNotice(unsigned level) noexcept {
    if(level>100||g_powerLifecycle.load()!=PowerLifecycle::Suspended)return;
    try{
        const auto generation=currentPowerGeneration();
        const auto time=sgNowFileTime();
        const auto suspend=g_sleepPowerDispatch.latestActualSuspend();
        const auto resume=g_sleepPowerDispatch.latestResumeBoundary();
        if(!suspend.sequence||suspend.sequence<=resume.sequence||!suspend.fileTime100ns||
           time<=suspend.fileTime100ns||g_powerLifecycle.load()!=PowerLifecycle::Suspended||
           currentPowerGeneration()!=generation)return;
        std::unique_lock lock(gate,std::try_to_lock);
        if(lock&&enabled)percentages.note(time,generation,level);
    }catch(...){}
}
static void liveEntry(ULONGLONG at,ULONGLONG received,ULONGLONG boot,ULONGLONG segment,bool replay) noexcept {
    try{
        std::unique_lock lock(gate,std::try_to_lock);
        if(lock&&enabled)delivery.note(at,received,boot,segment,replay);
    }catch(...){}
}
static void publishPreset(std::uint64_t word) {
    std::lock_guard lock(gate);
    presets.publish(word);
}
static constexpr UINT changedMessage=WM_APP+864;
static std::atomic<bool> notificationPending{false};
static void notifyChanged() noexcept {
    const auto window=g_wakeGameRecoveryStatusWindow.load(std::memory_order_acquire);
    if(!window || notificationPending.exchange(true,std::memory_order_acq_rel))return;
    if(!PostMessageW(window,changedMessage,0,0))
        notificationPending.store(false,std::memory_order_release);
}
// Passive display receipts. A skip cannot overwrite an actual request, even
// when a synchronous monitor call allows a nested timer to run first.
struct DisplayReceipt { ULONGLONG intent=0,sent=0; bool retry=false; char skip[40]{}; };
static DisplayReceipt displayReceipts[64]{};
static size_t displayCursor=0;
static void displayFact(ULONGLONG intent,ULONGLONG sent,bool retry,const char* reason=nullptr) noexcept {
    if(!intent||(sent&&(sent<intent||sent-intent>(retry?30000000ULL:20000000ULL))))return;
    try {
        bool late=false;
        {
            std::lock_guard lock(gate);
            if(!enabled)return;
            DisplayReceipt* slot=nullptr;
            for(auto& r:displayReceipts)if(r.intent==intent){slot=&r;break;}
            if(slot&&(slot->sent||!sent))return;
            if(!slot)slot=&displayReceipts[displayCursor++%64];
            *slot={intent,sent,retry,{}};
            if(!sent&&reason){
                const auto size=std::strlen(reason);
                if(size<sizeof(slot->skip))std::memcpy(slot->skip,reason,size+1);
            }
            for(const auto& o:outcomes)if(o.value("originalEntry",0ULL)==intent){late=true;break;}
        }
        if(late)notifyChanged();
    } catch(...) {}
}
// Join actual API calls to coordinator-confirmed entries in either delivery order.
struct Retry {
    ULONGLONG request=0,entry=0,suspend=0;
    const char* called=nullptr;
    bool rejected=false;
};
// Only the exact rejected dispatch can own a fallback result. A prepared
// intent, a nearby 42/107 or a successful API return never proves actual S4.
static void terminalReceipt(ULONGLONG request,ymcc::sleeprepair::TerminalResult result) noexcept {
    try {
        {
            std::lock_guard lock(gate);
            if(!enabled||!ymcc::sleeprepair::bindTerminalReceipt(outcomes,request,result))return;
        }
        notifyChanged();
    }catch(...){}
}
static Retry retries[64]{};
static size_t retryCursor=0;
static void retry(ULONGLONG request,const char* called=nullptr,bool rejected=false,
                  ULONGLONG entry=0,ULONGLONG suspend=0) noexcept {
    if(!request)return;
    try {
        {
            std::lock_guard lock(gate);
            if(!enabled)return;
            Retry* slot=nullptr;
            for(auto& r:retries)if(r.request==request){slot=&r;break;}
            if(!slot){slot=&retries[retryCursor++%64];*slot={request};}
            if(called){slot->called=called;slot->rejected=rejected;}
            if(entry&&!slot->entry)slot->entry=entry;
            if(suspend&&!slot->suspend)slot->suspend=suspend;
        }
        notifyChanged();
    }catch(...){}
}
// Windows may report the same suspend via callback and window. Only
// coordinator-confirmed duplicates can identify the original history row.
// Never move its timestamp, request ownership, game or battery sample.
static void confirmedRepeat(ULONGLONG cycle,ULONGLONG acceptedSequence,ULONGLONG duplicateAt) noexcept {
    if(!cycle||!acceptedSequence||!duplicateAt)return;
    try {
        std::lock_guard lock(gate);
        if(!enabled||pending!=cycle||!cursor)return;
        auto& start=samples[(cursor-1)%768];
        if(start.kind==1&&start.cycle==cycle&&start.original&&start.original<=duplicateAt&&
           start.receiptSequence==acceptedSequence)start.duplicateAt=duplicateAt;
    }catch(...){}
}
// A Windows interactive return may arrive before 107 or before shared Ready.
// This is only a timestamp for display. It never closes pending or authorizes work.
static void noteReturn(ULONGLONG cycle,ULONGLONG boundary,ULONGLONG at,ULONGLONG tick) noexcept {
    if(!cycle||!boundary||at<=boundary||!tick)return;
    try{
        {
            std::lock_guard lock(gate);
            if(!enabled||pending!=cycle||!cursor)return;
            auto& s=samples[(cursor-1)%768];
            if(s.kind!=1||s.cycle!=cycle||!s.original||(boundary!=s.original&&boundary!=s.duplicateAt)||
               tick<=s.tick||s.returnAt)return;
            s.returnAt=at;
            s.returnTick=tick;
            if(!s.classic)return;
        }
        notifyChanged();
    }catch(...){}
}
static void classicWake(ULONGLONG boundary,ULONGLONG wake,int mode,int ac) noexcept {
    if(!boundary||wake<=boundary)return;
    ULONGLONG original=0,word=0,cycle=0;
    EntryPack pack{};
    try{
        {
            std::lock_guard lock(gate);
            if(!enabled)return;
            Sample* start=nullptr;
            for(auto& s:samples)if(s.kind==1&&(s.original==boundary||s.duplicateAt==boundary)){
                if(start)return;
                start=&s;
            }
            if(!start)return;
            // A coordinator-confirmed repeat still belongs to the original
            // receipt. Never re-sample settings at the repeat or at resume.
            if(!start->original||mode!=3||start->classicAt)start->entryPresetStamp=0;
            original=start->presetOrigin;word=start->entryPresetStamp;cycle=start->cycle;
            if(!word)start->pack={};
            pack=start->pack;
            start->classic=mode;
            start->classicAt=wake;
            if(ac==0||ac==1)start->ac=ac;
        }
        notifyChanged();
        if(const auto percent=ymcc::sleepdrain::historical(word,original);mode==3&&percent){
            sgRecordFact("sleep-classic-budget-history",{
                {"source","original-suspend/107"},{"cycle",cycle},{"entryFileTime100ns",std::to_string(original)},
                {"preEntryMWh",pack.tag?json(pack.remaining):json(nullptr)},
                {"preEntryFullMWh",pack.tag?json(pack.full):json(nullptr)},
                {"preEntryAt100ns",pack.tag?json(std::to_string(pack.utc)):json(nullptr)},
                {"preEntryAgeUs",pack.tag?json((original-pack.utc)/10ULL):json(nullptr)},
                {"exitFileTime100ns",std::to_string(wake)},{"classicBudgetPreset",percent},
                {"classicBudgetStamp",std::to_string(word)},{"classicBudgetExecution","no-verified-threshold-wake"},
                {"thresholdProven",false},{"powerActionAuthorized",false}});
        }
    }catch(...){}
}
// Passive display receipts only. Never request power changes from this journal.
static void outcome(const char* status, ULONGLONG end100ns, ULONGLONG spanMs=0,
                    ULONGLONG sleepMs=0,const json* values=nullptr,bool continuing=false,ULONGLONG originalEntry=0,bool handoff=false,
                    int entryReason=-1,int exitReason=-1,const json* diagnostics=nullptr,ULONGLONG cycleGeneration=0,ULONGLONG earliestResume=0,ULONGLONG suspendBoundary=0,bool crossedSuspend=false) noexcept {
    try {
        if(end100ns<=116444736000000000ULL)return;
        const auto end=(end100ns-116444736000000000ULL)/10000ULL;
        if(!end||spanMs>=end||sleepMs>spanMs)return;
        json receipt={{"at",end-spanMs},{"end",end},{"ms",sleepMs},{"status",status}};
        ULONGLONG fanReturnedAt=0,receivedAt=0;
        fan_history::Journal::Close fanClose{};
        ymcc::sleepdrain::PercentDelivery::Point lastPercent{};
        if(originalEntry)receipt["originalEntry"]=originalEntry;
        if(std::strcmp(status,"rejected")==0)receipt["request"]=end100ns;
        if(continuing)receipt["continuing"]=true;
        // Carry only this completed 507's parsed sleep counters, never a later monitor sample.
        if(values) {
            // Exact links are display metadata only. Serialize IDs as text so
            // the JS journal never rounds two different 64-bit identifiers.
            if(continuing||handoff){
                const auto boot=values->find("BootId");
                const auto id=values->find(continuing?"ScenarioInstanceId":"ScenarioInstanceIdV2");
                if(boot!=values->end()&&id!=values->end()&&boot->is_number_unsigned()&&id->is_number_unsigned())
                    receipt[continuing?"nextSegment":"handoffSegment"]=std::to_string(boot->get<ULONGLONG>())+
                        ":"+std::to_string(id->get<ULONGLONG>());
            }
            // Read-only accounting. Only matched, time-consistent pairs carry the
            // origin and exact segment ID. Old/ambiguous data must not start a budget.
            if(originalEntry && entryReason>=0 && exitReason>=0){
                const auto boot=values->find("BootId"),id=values->find("ScenarioInstanceIdV2");
                if(boot!=values->end()&&id!=values->end()&&boot->is_number_unsigned()&&id->is_number_unsigned()){
                    receipt["segment"]=std::to_string(boot->get<ULONGLONG>())+":"+std::to_string(id->get<ULONGLONG>());
                    receipt["entryReason"]=entryReason;
                    receipt["exitReason"]=exitReason;

                    fanReturnedAt=fan_history::journal.read(originalEntry,end100ns,&fanClose);
                    if(fanClose.at){
                        receipt["fanWriteCloseUs"]=(fanClose.at-originalEntry)/10ULL;
                        if(fanClose.minimumSkipped)receipt["fanMinimumSkip"]="unverified-backend";
                        if(fanClose.partialAt)receipt["fanHostPartialObservedUs"]=(fanClose.partialAt-originalEntry)/10ULL;
                        if(fanClose.partial!=fan_history::Partial::None)
                            receipt["fanHostLastPartial"]=fanClose.partial==fan_history::Partial::Mid?"mid":"unspecified";
                    }
                    if(!fanClose.at&&cycleGeneration&&entryReason!=55&&!handoff&&receipt.at("status")=="entered"&&
                       fan_history::unavailableFor(originalEntry,end100ns,suspendBoundary,earliestResume)){
                        receipt["fanMinimumSkip"]="unverified-backend";
                        receipt["fanMinimumBoundaryUs"]=(suspendBoundary-originalEntry)/10ULL;
                        const auto ack=fan_history::cleanup.afterWake(cycleGeneration,suspendBoundary,earliestResume,end100ns);
                        if(ack&&ack-earliestResume>=10){
                            receipt["fanResumeNoticeUs"]=(earliestResume-originalEntry)/10ULL;
                            receipt["fanCleanupAckUs"]=(ack-originalEntry)/10ULL;
                        }
                    }
                    if(fanReturnedAt)receipt["fanWriteReturnUs"]=(fanReturnedAt-originalEntry)/10ULL;
                }
            }
            // These are overlapping Windows counters, not additional sleep phases.
            if(diagnostics){
                const auto copyCounter=[&](const char* group,const char* field,const char* key){
                    const auto section=diagnostics->find(group);
                    if(section==diagnostics->end()||!section->is_object())return;
                    const auto it=section->find(field);
                    if(it!=section->end()&&it->is_number_unsigned())receipt["timing"][key]=*it;
                };
                copyCounter("windowsAudio","playbackUs","AudioPlaybackInUs");
                copyCounter("windowsExit","ExitLatencyInUs","ExitLatencyInUs");
            }
            // Optional diagnostics from the same completed Windows interval only.
            for(const auto key:{"DurationInUs","ScreenOffDurationInUs","FirstDripsEntryInUs","DripsResidencyInUs","HwDripsResidencyInUs"}) {
                const auto it=values->find(key);
                if(it!=values->end()&&it->is_number_unsigned())receipt["timing"][key]=*it;
            }
            for(const auto key:{"BatteryRemainingCapacityOnExit","BatteryFullChargeCapacityOnExit",
                                "PowerStateAc","ScreenOffEnergyCapacityAtStart","ScreenOffEnergyCapacityAtEnd",
                                "ScreenOffFullEnergyCapacityAtStart","ScreenOffFullEnergyCapacityAtEnd",
                                "SleepEnergyCapacityAtStart","SleepEnergyCapacityAtEnd",
                                "SleepFullEnergyCapacityAtStart","SleepFullEnergyCapacityAtEnd","EnergyDrain"}) {
                const auto it=values->find(key);
                if(it!=values->end())receipt["energy"][key]=*it;
            }
        }
        {
            std::lock_guard lock(gate);
            if(!enabled)return;
            if(originalEntry&&values&&receipt.contains("segment")&&receipt.at("status")=="entered"){
                const auto percent=percentages.lastBefore(originalEntry,end100ns,cycleGeneration,earliestResume);
                if(percent.at){
                    lastPercent=percent;
                    receipt["percentDeliveryUs"]=(percent.at-originalEntry)/10;
                    receipt["percentDeliveryLevel"]=percent.level;
                }
                const auto received=delivery.matched(originalEntry,values->at("BootId").get<ULONGLONG>(),
                    values->at("ScenarioInstanceIdV2").get<ULONGLONG>());
                if(received>=originalEntry&&received<=end100ns){
                    receivedAt=received;
                    receipt["entryDeliveryUs"]=(received-originalEntry)/10;
                }
            }
            if(crossedSuspend){
                // Never join retry intents or preset accounting through a generation change.
                receipt.erase("originalEntry");
                receipt["historyPair"]="506-before-suspend";
            }else ymcc::sleepdrain::attachPreset(presets,outcomes,receipt,originalEntry,entryReason);
            // Preserve exactly the accepted segment for offline replay. A later
            // retry or display-tail correction must not change this observation.
            if(receipt.contains("segment"))outcomes.push_back(receipt);
            else outcomes.push_back(std::move(receipt));
            // A history row can span multiple 507s and recovery receipts.
            // Retain bounded headroom for the 30-row UI, without new reads.
            if(outcomes.size()>128)outcomes.pop_front();
        }
        notifyChanged();
        // Use the exact accepted 507 history sample, not a second scope lookup.
        // Never log while holding the history or transport lock.
        if(receipt.contains("segment"))try {
            // FILETIME must stay decimal text in JSON consumers. No hardware
            // reread, no callback into logging while holding the history mutex.
            receipt.erase("originalEntry");
            sgRecordFact("sleep-s0-segment-history",{
                {"entryFileTime100ns",std::to_string(originalEntry)},
                {"exitFileTime100ns",std::to_string(end100ns)},
                {"accepted",std::move(receipt)},{"thresholdProven",false},
                {"powerActionAuthorized",false}});
        } catch(...) {}
        if(fanClose.at)sgRecordFact(fanReturnedAt?"fan-write-return-history":"fan-write-close-history",{
            {"source",fanReturnedAt?"NativeRemoteTransport/FanWrite/Returned/AllReturned":"NativeRemoteTransport/FanWrite/Close"},
            {"fanWriteCloseUs",(fanClose.at-originalEntry)/10ULL},
            {"fanMinimumSkip",fanClose.minimumSkipped?json("unverified-backend"):json(nullptr)},
            {"fanHostPartialObservedUs",fanClose.partialAt?json((fanClose.partialAt-originalEntry)/10ULL):json(nullptr)},
            {"fanHostLastPartial",fanClose.partial==fan_history::Partial::None?json(nullptr):
                json(fanClose.partial==fan_history::Partial::Mid?"mid":"unspecified")},
            {"entryFileTime100ns",std::to_string(originalEntry)},
            {"exitFileTime100ns",std::to_string(end100ns)},
            {"returnObservedFileTime100ns",fanReturnedAt?json(std::to_string(fanReturnedAt)):json(nullptr)},
            {"fanWriteReturnUs",fanReturnedAt?json((fanReturnedAt-originalEntry)/10ULL):json(nullptr)},
            {"segment",std::to_string(values->at("BootId").get<ULONGLONG>())+":"+
                std::to_string(values->at("ScenarioInstanceIdV2").get<ULONGLONG>())},
            {"physicalStopConfirmed",false},{"powerActionAuthorized",false}});
        if(lastPercent.at||receivedAt)sgRecordFact("sleep-notification-history",{
            {"source","live-subscription/window-receipt"},{"entryFileTime100ns",std::to_string(originalEntry)},
            {"exitFileTime100ns",std::to_string(end100ns)},
            {"entryDeliveryUs",receivedAt?json((receivedAt-originalEntry)/10):json(nullptr)},
            {"percentDeliveryUs",lastPercent.at?json((lastPercent.at-originalEntry)/10):json(nullptr)},
            {"percentDeliveryLevel",lastPercent.at?json(lastPercent.level):json(nullptr)},
            {"segment",std::to_string(values->at("BootId").get<ULONGLONG>())+":"+
                std::to_string(values->at("ScenarioInstanceIdV2").get<ULONGLONG>())},
            {"powerActionAuthorized",false},{"thresholdProven",false}});
    } catch(...) {}
}
// Same 16 ms tolerance as the kernel journal for short segment timing.
static bool durationMatches(ULONGLONG first,ULONGLONG second) noexcept {
    return (first>second?first-second:second-first)<=16000;
}
static bool zeroSleepReturn(const json& evidence,ULONGLONG elapsed,ULONGLONG total,ULONGLONG maxUs) noexcept {
    try {
        const auto& v=evidence.at("values");
        if(!total||total>maxUs||!durationMatches(elapsed,total)||
           v.at("IsCsSessionInProgressOnExit")!=false||v.at("SleepDurationInUs")!=0||
           v.at("ActiveResidencyInUs")!=total||v.at("NonResiliencyTimeInUs")!=total||
           v.at("DripsTransitions")!=0||v.at("DripsResidencyInUs")!=0||v.at("HwDripsResidencyInUs")!=0||
           !ymcc::sleep_residency::noPositiveDrips(evidence))return false;
        // 258V can report ScreenOff slightly longer than Duration.
        const auto off=v.at("ScreenOffDurationInUs").get<ULONGLONG>();
        return off&&durationMatches(off,total);
    } catch(...) {return false;}
}
// On G3(E) the final 507/32 can close an existing S0 without another
// Sleep phase. Retire only the immediately preceding matched continuation.
// Do not add the display tail to duration/energy or publish a wake.
static bool closeDisplayTail(ULONGLONG entry,ULONGLONG boot,ULONGLONG scenario) {
    if(entry<=116444736000000000ULL)return false;
    const auto start=(entry-116444736000000000ULL)/10000ULL;
    const auto key=std::to_string(boot)+":"+std::to_string(scenario);
    {
        std::lock_guard lock(gate);
        if(!enabled||outcomes.empty())return false;
        auto& prior=outcomes.back();
        const auto end=prior.value("end",0ULL);
        if(!prior.value("continuing",false)||prior.at("status")!="entered"||
           !prior.contains("nextSegment")||prior["nextSegment"]!=key||
           !prior.value("ms",0ULL)||end>start||start-end>100)return false;
        prior.erase("continuing");
        prior.erase("nextSegment");
    }
    notifyChanged();
    return true;
}
template<class Pair>
static void completed(const json& residency, ULONGLONG exitTime,bool continuing,const Pair& pair,
                      ULONGLONG generation,ULONGLONG boundary,ULONGLONG s4Wake) noexcept {
    try {
        const auto& v=residency.at("values");
        const auto entered=v.at("SleepEntered").get<bool>();
        if(continuing&&!entered)return;
        const auto total=v.at("DurationInUs").get<ULONGLONG>();
        const auto slept=entered?v.at("SleepDurationInUs").get<ULONGLONG>():0ULL;
        if(!total||slept>total||total>604800000000ULL)return;
        const auto& a=pair.entry;
        const auto& b=pair.exit;
        const bool sameSegment=a.at&&a.at<exitTime&&b.at==exitTime&&b.generation==generation&&
            !a.conflictingOriginal&&!b.conflictingOriginal&&a.identity.boot&&a.identity.scenarioV2&&
            a.identity.boot==b.identity.boot&&a.identity.scenarioV2==b.identity.scenarioV2;
        const bool matched=sameSegment&&a.generation==generation;
        const bool open=v.value("IsCsSessionInProgressOnExit",false);
        if(continuing&&!open)return;
        const bool handoff=open&&!continuing;
        // Win5 74/86: 506 precedes PBT, so only the exit has the new generation.
        // Display only. Require the actual suspend inside this exact closed segment.
        const bool crossed=sameSegment&&a.generation&&generation>a.generation&&generation-a.generation==1&&
            a.entryAdmission==decltype(a.entryAdmission)::ControlSuspend&&a.reason==1&&b.reason==1&&
            entered&&slept&&!continuing&&!b.continuing&&b.sessionEnded&&
            v.contains("IsCsSessionInProgressOnExit")&&v.at("IsCsSessionInProgressOnExit")==false&&
            boundary>a.at&&boundary<exitTime&&s4Wake<a.at;
        const bool timedPair=(matched||crossed)&&durationMatches((exitTime-a.at)/10,total)&&
            v.contains("BootId")&&v.at("BootId").is_number_unsigned()&&v.at("BootId").get<ULONGLONG>()==*a.identity.boot&&
            v.contains("ScenarioInstanceIdV2")&&v.at("ScenarioInstanceIdV2").is_number_unsigned()&&
            v.at("ScenarioInstanceIdV2").get<ULONGLONG>()==*a.identity.scenarioV2;
        if(handoff){
            // G3: Windows keeps the session open through 507/20, but the
            // coordinator correctly ends S0 for the hibernate handoff. Close
            // only measured S0, never S4 or a retry. A direct 1 -> 20
            // additionally requires the same generation and verified payload IDs.
            if(!sameSegment||!a.generation||a.generation>generation||
               generation-a.generation>1||(a.reason!=55&&!(a.reason==1&&timedPair))||b.reason!=20||b.continuing||
               b.sessionEnded||!slept||!durationMatches((exitTime-a.at)/10,total))return;
        }
        if(matched&&!entered&&b.sessionEnded&&!continuing){
            // Display-only 506 and the Win5 post-S4 20 -> 1 transition have
            // no independent sleep request. Never veto coordinator recovery.
            using Admission=decltype(a.entryAdmission);
            if(a.entryAdmission==Admission::DisplayOnly&&a.reason==12&&boundary<a.at)return;
            if((a.reason==28||a.reason==55)&&b.reason==32&&!b.continuing&&
               boundary&&boundary<a.at&&zeroSleepReturn(residency,(exitTime-a.at)/10,total,3000000)&&
               closeDisplayTail(a.at,*a.identity.boot,*a.identity.scenarioV2))return;
            if(a.reason==20&&s4Wake&&boundary&&boundary<=s4Wake&&s4Wake<a.at){
                if(b.reason==1&&total<=2000000&&exitTime-a.at<=20000000)return;
                // Claw 258V / G3(E): a short 20 -> 25 screen-on tail follows
                // 107. Ignore only fully active, explicitly zero-sleep accounting
                // in this journal. The coordinator still owns recovery and vetoes.
                if(b.reason==25&&!b.continuing&&zeroSleepReturn(residency,(exitTime-a.at)/10,total,1000000))return;
            }
        }
        const auto resume=g_sleepPowerDispatch.latestResumeBoundary();
        const auto returnAt=resume.fileTime100ns>a.at?resume.fileTime100ns:0ULL;
        outcome(entered?"entered":"failed",exitTime,total/1000,slept/1000,&v,continuing,(matched||(crossed&&timedPair))?a.at:0,handoff,
                timedPair?a.reason:-1,timedPair?b.reason:-1,timedPair?&residency:nullptr,matched&&timedPair?generation:0,returnAt,boundary,crossed&&timedPair);
    } catch(...) {}
}
// The recovery owner has already verified both suspend receipts as one entry.
// Keep the latest cycle for Ready and preserve the original game if needed.
static void repeatedSuspend(ULONGLONG first,ULONGLONG next) noexcept {
    try {
        if(first<=116444736000000000ULL || next<=first)return;
        std::lock_guard lock(gate);
        if(!pending || cursor<2)return;
        auto& latest=samples[(cursor-1)%768];
        auto& previous=samples[(cursor-2)%768];
        if(latest.kind!=1 || latest.cycle!=pending || previous.kind!=1 ||
           previous.utc!=(first-116444736000000000ULL)/10000ULL ||
           latest.utc!=(next-116444736000000000ULL)/10000ULL)return;
        if(previous.game.is_object() && !previous.game.value("desktop",false) &&
           (latest.game.is_null() || latest.game.value("desktop",false)))latest.game=previous.game;
        // A coordinator-confirmed repeat advances the Ready cycle only.
        // Preserve a missing original as missing, even after a slider edit.
        const bool linked=previous.original==first&&latest.original==next&&
            previous.receiptSequence&&latest.receiptSequence>previous.receiptSequence&&
            !previous.classicAt&&!latest.classicAt&&previous.presetOrigin&&previous.presetOrigin<=first;
        latest.entryPresetStamp=linked?previous.entryPresetStamp:0;
        latest.presetOrigin=linked?previous.presetOrigin:0;
        latest.pack=linked?previous.pack:EntryPack{};
        previous.kind=0;
    } catch(...) {}
}
// Use the radio worker's existing readback only. No device access, no
// timing inference from a queued request, and no cross-generation pairing.
static void radioFact(const json& fact) noexcept {
    try {
        const auto number=[&](const char* key)->ULONGLONG{
            const auto& value=fact.at(key);
            return value.is_number_unsigned()?value.get<ULONGLONG>():0;
        };
        const auto serial=number("suspendSerial"),token=number("cycle"),generation=number("generation");
        const auto seq=number("sequenceAtAdmission"),read=number("readbackTickMs");
        const auto sent=number("setStateSubmittedTickMs"),returned=number("setStateReturnedTickMs");
        const bool restore=fact.at("action")=="restore";
        if(!serial||!token||!generation||!seq||seq!=number("sequenceAtLog")||
           !sent||returned<sent||read<returned||number("completedTickMs")<read||
           fact.at("currentOnReturn")!=true||fact.at("temporary")!=true||
           fact.at("restoreHandoff")!=false||fact.at("setStateAllowed")!=true||
           fact.at("result").at("ok")!=true||fact.at("result").at("changed")!=true||
           fact.at("ownedBeforeOperation")!=restore||
           fact.at("initialState")!=(restore?"off":"on")||
           fact.at("readbackState")!=(restore?"on":"off")||
           (!restore&&fact.at("action")!="disable"))return;
        const auto origin=number("suspendReceiptTickMs");
        {
            std::lock_guard lock(gate);
            if(!enabled)return;
            Sample* start=nullptr;
            for(auto& s:samples)if(s.kind==1&&s.cycle==serial){
                if(start)return;
                start=&s;
            }
            if(!start||!start->original||!start->receiptSequence)return;
            if(!restore){
                if(start->radioToken||start->receiptSequence!=seq||origin!=start->tick||sent<origin)return;
                start->radioToken=token;start->radioGeneration=generation;start->radioOffTick=read;
            }else{
                if(start->radioToken!=token||start->radioGeneration!=generation||start->radioOnTick||
                   seq<=start->receiptSequence||sent<start->radioOffTick||read<=start->radioOffTick)return;
                start->radioOnTick=read;
            }
        }
        if(restore)notifyChanged(); // no additional UI wakeup on entry
    }catch(...){}
}
// A marker can be reused: report ownership, never a new suspend call or playable state.
// The PID and birth stay private to this process; only matched boolean facts leave it.
static void gameLeaseFact(ULONGLONG cycle,ULONGLONG owner,DWORD pid,ULONGLONG birth,bool returned,bool verified=false) noexcept {
    if(!cycle||!owner||!pid||!birth)return;
    try{
        {
            std::lock_guard lock(gate);
            if(!enabled||(!returned&&pending!=cycle))return;
            Sample* start=nullptr;
            for(auto& s:samples)if(s.kind==1&&s.cycle==cycle){
                if(start)return;
                start=&s;
            }
            if(!start||!start->original||!start->receiptSequence)return;
            if(!returned){
                if(start->gameOwner)return;
                start->gameOwner=owner;start->gamePid=pid;start->gameBirth=birth;
                return;
            }
            if(start->gameOwner!=owner||start->gamePid!=pid||start->gameBirth!=birth||
               (start->gameResumeReturned&&(!verified||start->gameThreadsRunning)))return;
            start->gameResumeReturned=true;start->gameThreadsRunning=verified;
        }
        notifyChanged();
    }catch(...){}
}
static void bindGame(ULONGLONG cycle,json game) noexcept {
    try {
        std::lock_guard lock(gate);
        if(!cycle || pending!=cycle || !cursor)return;
        auto& start=samples[(cursor-1)%768];
        if(start.kind!=1 || start.cycle!=cycle)return;
        if(start.game.is_null() || start.game.value("desktop",false))start.game=std::move(game);
    } catch(...) {}
}
static void observe(int kind, unsigned long long cycle=0, const ymcc::powerSource::Snapshot* source=nullptr,
                    ULONGLONG ingressTick=0,ULONGLONG ingressTime=0,ULONGLONG receiptSequence=0) noexcept {
    try {
        std::lock_guard<std::mutex> lock(gate);
        if (!enabled) return;
        const auto tick=GetTickCount64();
        if (kind==1) {
            if (!cycle || pending==cycle) return;
            pending=cycle;
        } else if (kind==2) {
            if (!pending) return;
            if(pending!=cycle) {pending=0;return;}
            pending=0;
        } else if (pending || (lastRead && tick-lastRead<900000)) return;
        const auto reading=source?*source:ymcc::powerSource::snapshot();
        const auto& status=reading.status;
        const bool known=reading.readable && reading.batteryKnown && reading.hasBattery &&
            reading.observedAt && tick>=reading.observedAt && tick-reading.observedAt<=60000 && status.BatteryLifePercent<=100 &&
            (status.BatteryFlag==255 || !(status.BatteryFlag&128));
        if(!known && kind==0)return;
        FILETIME ft{}; GetSystemTimeAsFileTime(&ft);
        const auto utc=((static_cast<unsigned long long>(ft.dwHighDateTime)<<32)|ft.dwLowDateTime)/10000ULL-11644473600000ULL;
        const bool original=kind==1 && ingressTick && ingressTick<=tick && ingressTime>116444736000000000ULL &&
            (ingressTime-116444736000000000ULL)/10000ULL<=utc;
        const bool valid=known && (!original || reading.observedAt<=ingressTick);
        samples[cursor++ % 768]={original?(ingressTime-116444736000000000ULL)/10000ULL:utc,
            original?ingressTick:tick,cycle,valid?int(status.BatteryLifePercent):-1,kind,
            valid && reading.known && status.ACLineStatus==0 && status.BatteryFlag!=255 && !(status.BatteryFlag&8),nullptr,0,
            reading.readable&&reading.known&&reading.observedAt&&reading.observedAt<=tick&&
            tick-reading.observedAt<=60000&&(!original||reading.observedAt<=ingressTick)&&status.ACLineStatus<=1?
                int(status.ACLineStatus):-1,original?ingressTime:0,original?receiptSequence:0};
        if(original&&receiptSequence){
            auto& sample=samples[(cursor-1)%768];
            sample.entryPresetStamp=presets.at(ingressTime);
            sample.presetOrigin=ingressTime;
            const auto pack=takeEntryPack(reading,ingressTick,ingressTime);
            if(valid&&sample.draining&&sample.ac==0)sample.pack=pack;
        }
        lastRead=known?tick:0;
    } catch(...) {}
}
static json snapshot(const json& args) {
    {
        std::lock_guard<std::mutex> lock(gate);
        if(args.contains("enabled")) {
            enabled=args.at("enabled").get<bool>();
            if(!enabled){pending=0;lastRead=0;delivery={};percentages={};packAvailable.store(false);recentPack={};}
        }
    }
    observe(0);
    json result=json::array();
    std::vector<Sample> copy;
    std::deque<json> history;
    DisplayReceipt displays[64]{};
    Retry actions[64]{};
    bool recording=false;
    {
        std::lock_guard<std::mutex> lock(gate);
        recording=enabled;
        history=outcomes;
        std::copy_n(displayReceipts,64,displays);
        std::copy_n(retries,64,actions);
        for(size_t i=cursor>768?cursor-768:0;i<cursor;++i)copy.push_back(samples[i%768]);
    }
    // Expose only an actual call already bound by the coordinator. This
    // timestamp is not an unlock, wake, or successful return receipt.
    const auto markRetry=[](json& record,const Retry& r){
        record["retry"]=r.called;
        if(r.request>116444736000000000ULL)
            record["retryAt"]=(r.request-116444736000000000ULL)/10000ULL;
    };
    for(const auto& s:copy){
        json point={{"at",s.utc},{"tick",s.tick},{"cycle",s.cycle},
            {"pct",s.percent},{"kind",s.kind},{"dc",s.draining},{"game",s.game}};
        if(s.kind==1){
            point["retry"]="none";
            if(s.gameOwner){
                point["gamePauseLease"]=true;
                if(s.gameResumeReturned)point["gameResumeReturned"]=true;
                if(s.gameThreadsRunning)point["gameThreadsRunning"]=true;
            }
            if(s.radioOffTick){
                point["bluetoothOffReadback"]=true;
                if(s.radioOnTick)point["bluetoothOnReadback"]=true;
            }
            if(s.classic){
                point["classic"]=s.classic;
                // Keep classic 107 evidence separate from exact mWh accounting.
                // A duplicate never seeds a new preset. S4 has none.
                if(s.classic==3&&s.presetOrigin&&s.presetOrigin<=s.original&&s.classicAt>s.original&&s.entryPresetStamp){
                    const auto pct=ymcc::sleepdrain::historical(s.entryPresetStamp,s.presetOrigin);
                    if(pct){
                        point["classicBudgetStamp"]=std::to_string(s.entryPresetStamp);
                        point["classicBudgetPreset"]=pct;
                        if(s.pack.tag&&s.pack.utc<s.presetOrigin){
                            point["preEntryMWh"]=s.pack.remaining;
                            point["preEntryFullMWh"]=s.pack.full;
                            point["preEntryAgeUs"]=(s.presetOrigin-s.pack.utc)/10ULL;
                        }
                        point["classicBudgetExecution"]="no-verified-threshold-wake";
                    }
                }
                if(s.classicAt&&s.returnAt>=s.classicAt&&s.returnTick>s.tick){
                    point["returnAt"]=(s.returnAt-116444736000000000ULL)/10000ULL;
                    point["returnTick"]=s.returnTick;
                }
            }
            for(const auto& r:actions)if(r.called&&!r.rejected&&r.suspend&&r.suspend==s.original)markRetry(point,r);
        }
        if(s.ac>=0)point["ac"]=s.ac==1;
        result.push_back(std::move(point));
    }
    for(auto& o:history){
        const auto entry=o.value("originalEntry",0ULL),request=o.value("request",0ULL);
        if(entry)for(const auto& d:displays)if(d.intent==entry){
            o["display"]={{"requested",d.sent!=0},{"retry",d.retry}};
            if(d.sent)o["display"]["delayUs"]=(d.sent-entry)/10ULL;
            else if(d.skip[0]){
                o["display"]["skipReason"]=std::string(d.skip);
                if(std::strcmp(d.skip,"not-standalone-entry")==0)o["display"]["notStandalone"]=true;
            }
            break;
        }
        o.erase("originalEntry");o.erase("request");
        o["retry"]="none";
        for(const auto& r:actions)if(r.called&&((r.rejected&&request==r.request)||(!r.rejected&&entry&&entry==r.entry)))
            markRetry(o,r);
    }
    static const auto run=std::to_string(GetCurrentProcessId())+"-"+std::to_string(GetTickCount64());
    return {{"enabled",recording},{"run",run},{"points",std::move(result)},{"outcomes",history}};
}
}
