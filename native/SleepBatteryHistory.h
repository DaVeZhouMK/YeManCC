#pragma once
#include "sleep_residency_evidence.h"
// A bounded, passive journal. No timer, worker, hardware probing or disk I/O.
namespace sleepBatteryHistory {
struct Sample {
    unsigned long long utc, tick, cycle;
    int percent, kind;
    bool draining;
    json game;
    int classic=0,ac=-1;
    ULONGLONG original=0;
    ULONGLONG receiptSequence=0,duplicateAt=0;
    ULONGLONG classicAt=0,returnAt=0,returnTick=0;
};
static std::mutex gate;
static Sample samples[768]{};
static size_t cursor{};
static bool enabled=true;
static unsigned long long pending{},lastRead{};
static std::deque<json> outcomes;
static constexpr UINT changedMessage=WM_APP+864;
static std::atomic<bool> notificationPending{false};
static void notifyChanged() noexcept {
    const auto window=g_wakeGameRecoveryStatusWindow.load(std::memory_order_acquire);
    if(!window || notificationPending.exchange(true,std::memory_order_acq_rel))return;
    if(!PostMessageW(window,changedMessage,0,0))
        notificationPending.store(false,std::memory_order_release);
}
// Join actual API calls to coordinator-confirmed entries in either delivery order.
struct Retry {
    ULONGLONG request=0,entry=0,suspend=0;
    const char* called=nullptr;
    bool rejected=false;
};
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
            start->classic=mode;
            start->classicAt=wake;
            if(ac==0||ac==1)start->ac=ac;
        }
        notifyChanged();
    }catch(...){}
}
// Passive display receipts only. Never request power changes from this journal.
static void outcome(const char* status, ULONGLONG end100ns, ULONGLONG spanMs=0,
                    ULONGLONG sleepMs=0,const json* values=nullptr,bool continuing=false,ULONGLONG originalEntry=0,bool handoff=false) noexcept {
    try {
        if(end100ns<=116444736000000000ULL)return;
        const auto end=(end100ns-116444736000000000ULL)/10000ULL;
        if(!end||spanMs>=end||sleepMs>spanMs)return;
        json receipt={{"at",end-spanMs},{"end",end},{"ms",sleepMs},{"status",status}};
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
            for(const auto key:{"PowerStateAc","ScreenOffEnergyCapacityAtStart","ScreenOffEnergyCapacityAtEnd",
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
            outcomes.push_back(std::move(receipt));
            if(outcomes.size()>32)outcomes.pop_front();
        }
        notifyChanged();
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
        if(handoff){
            // G3: Windows keeps the session open through 507/20, but the
            // coordinator correctly ends S0 for the hibernate handoff. Close
            // only the measured 55 -> 20 Sleep interval, not S4 or a retry.
            if(!sameSegment||!a.generation||a.generation>generation||
               generation-a.generation>1||a.reason!=55||b.reason!=20||b.continuing||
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
        outcome(entered?"entered":"failed",exitTime,total/1000,slept/1000,&v,continuing,matched?a.at:0,handoff);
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
        previous.kind=0;
    } catch(...) {}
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
        lastRead=known?tick:0;
    } catch(...) {}
}
static json snapshot(const json& args) {
    {
        std::lock_guard<std::mutex> lock(gate);
        if(args.contains("enabled")) {
            enabled=args.at("enabled").get<bool>();
            if(!enabled){pending=0;lastRead=0;}
        }
    }
    observe(0);
    json result=json::array();
    std::vector<Sample> copy;
    std::deque<json> history;
    Retry actions[64]{};
    bool recording=false;
    {
        std::lock_guard<std::mutex> lock(gate);
        recording=enabled;
        history=outcomes;
        std::copy_n(retries,64,actions);
        for(size_t i=cursor>768?cursor-768:0;i<cursor;++i)copy.push_back(samples[i%768]);
    }
    for(const auto& s:copy){
        json point={{"at",s.utc},{"tick",s.tick},{"cycle",s.cycle},
            {"pct",s.percent},{"kind",s.kind},{"dc",s.draining},{"game",s.game}};
        if(s.kind==1){
            point["retry"]="none";
            if(s.classic){
                point["classic"]=s.classic;
                if(s.classicAt&&s.returnAt>=s.classicAt&&s.returnTick>s.tick){
                    point["returnAt"]=(s.returnAt-116444736000000000ULL)/10000ULL;
                    point["returnTick"]=s.returnTick;
                }
            }
            for(const auto& r:actions)if(r.called&&!r.rejected&&r.suspend&&r.suspend==s.original)point["retry"]=r.called;
        }
        if(s.ac>=0)point["ac"]=s.ac==1;
        result.push_back(std::move(point));
    }
    for(auto& o:history){
        const auto entry=o.value("originalEntry",0ULL),request=o.value("request",0ULL);
        o.erase("originalEntry");o.erase("request");
        o["retry"]="none";
        for(const auto& r:actions)if(r.called&&((r.rejected&&request==r.request)||(!r.rejected&&entry&&entry==r.entry)))
            o["retry"]=r.called;
    }
    static const auto run=std::to_string(GetCurrentProcessId())+"-"+std::to_string(GetTickCount64());
    return {{"enabled",recording},{"run",run},{"points",std::move(result)},{"outcomes",history}};
}
}
