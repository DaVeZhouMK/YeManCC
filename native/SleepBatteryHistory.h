#pragma once
// A bounded, passive journal. No timer, worker, hardware probing or disk I/O.
namespace sleepBatteryHistory {
struct Sample {
    unsigned long long utc, tick, cycle;
    int percent, kind;
    bool draining;
    json game;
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
// Passive display receipts only. Never request power changes from this journal.
static void outcome(const char* status, ULONGLONG end100ns, ULONGLONG spanMs=0,
                    ULONGLONG sleepMs=0,const json* values=nullptr) noexcept {
    try {
        if(end100ns<=116444736000000000ULL)return;
        const auto end=(end100ns-116444736000000000ULL)/10000ULL;
        if(!end||spanMs>=end||sleepMs>spanMs)return;
        json receipt={{"at",end-spanMs},{"end",end},{"ms",sleepMs},{"status",status}};
        // Carry only this completed 507's parsed sleep counters, never a later monitor sample.
        if(values) {
            for(const auto key:{"PowerStateAc","SleepEnergyCapacityAtStart","SleepEnergyCapacityAtEnd",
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
static void completed(const json& residency, ULONGLONG exitTime) noexcept {
    try {
        const auto& v=residency.at("values");
        if(v.value("IsCsSessionInProgressOnExit",false))return;
        const auto entered=v.at("SleepEntered").get<bool>();
        const auto total=v.at("DurationInUs").get<ULONGLONG>();
        const auto slept=entered?v.at("SleepDurationInUs").get<ULONGLONG>():0ULL;
        if(!total||slept>total||total>604800000000ULL)return;
        outcome(entered?"entered":"failed",exitTime,total/1000,slept/1000,entered?&v:nullptr);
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
                    ULONGLONG ingressTick=0,ULONGLONG ingressTime=0) noexcept {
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
            valid && reading.known && status.ACLineStatus==0 && status.BatteryFlag!=255 && !(status.BatteryFlag&8),nullptr};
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
    bool recording=false;
    {
        std::lock_guard<std::mutex> lock(gate);
        recording=enabled;
        history=outcomes;
        for(size_t i=cursor>768?cursor-768:0;i<cursor;++i)copy.push_back(samples[i%768]);
    }
    for(const auto& s:copy)result.push_back({{"at",s.utc},{"tick",s.tick},{"cycle",s.cycle},
        {"pct",s.percent},{"kind",s.kind},{"dc",s.draining},{"game",s.game}});
    static const auto run=std::to_string(GetCurrentProcessId())+"-"+std::to_string(GetTickCount64());
    return {{"enabled",recording},{"run",run},{"points",std::move(result)},{"outcomes",history}};
}
}
