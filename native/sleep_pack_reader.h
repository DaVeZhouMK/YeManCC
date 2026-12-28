#pragma once
#include "monitor_battery_windows.h"
#include "sleep_drain_budget.h"

namespace ymcc::monitorbattery {
// One dedicated reader per episode, never the monitor instance. The worker owns
// its synchronous handle until any cancellation has completed and it has joined.
class SleepPackReader {
    WindowsBattery reader_;
    std::uint64_t episode_{},revision_{};
    ULONG state_{},full_{};
    bool opened_=false;
    static bool dc() noexcept {
        SYSTEM_POWER_STATUS s{};
        return GetSystemPowerStatus(&s)&&s.ACLineStatus==0&&s.BatteryLifePercent<=100&&
            s.BatteryFlag!=255&&!(s.BatteryFlag&(4|8|128));
    }
    sleepdrain::Sample take(ULONG low,ULONG timeout) noexcept {
        if(!opened_||!dc())return {};
        const auto& d=reader_.devices_.front();
        BATTERY_WAIT_STATUS q{d.tag,timeout,state_,low,BATTERY_UNKNOWN_CAPACITY};
        BATTERY_STATUS s{};
        if(!WindowsBattery::query(d.handle,IOCTL_BATTERY_QUERY_STATUS,&q,sizeof(q),&s,sizeof(s)))return {};
        FILETIME ft{};GetSystemTimePreciseAsFileTime(&ft);
        const auto utc=(std::uint64_t(ft.dwHighDateTime)<<32)|ft.dwLowDateTime;
        ULONG zero=0,tag=0;
        BATTERY_QUERY_INFORMATION request{};
        request.BatteryTag=d.tag;request.InformationLevel=BatteryInformation;
        BATTERY_INFORMATION info{};
        if(!WindowsBattery::query(d.handle,IOCTL_BATTERY_QUERY_TAG,&zero,sizeof(zero),&tag,sizeof(tag))||
           tag!=d.tag||!WindowsBattery::query(d.handle,IOCTL_BATTERY_QUERY_INFORMATION,
           &request,sizeof(request),&info,sizeof(info))||info.FullChargedCapacity!=full_||
           !(info.Capabilities&BATTERY_SYSTEM_BATTERY)||
           (info.Capabilities&(BATTERY_CAPACITY_RELATIVE|BATTERY_IS_SHORT_TERM))||
           !dc()||s.PowerState!=BATTERY_DISCHARGING)return {};
        state_=s.PowerState;
        return {episode_,revision_,utc,tag,s.Capacity,full_,true,true,false};
    }
public:
    sleepdrain::Sample open(std::uint64_t episode,std::uint64_t revision){
        if(episode_||!episode||!revision)return {};
        episode_=episode;revision_=revision;
        if(!dc()||!reader_.discover(GetTickCount64())||reader_.devices_.size()!=1)return {};
        const auto& d=reader_.devices_.front();
        if(!d.tag||!d.absolute||!(d.fullMwh>0&&d.fullMwh<=1000000))return {};
        full_=static_cast<ULONG>(d.fullMwh);
        opened_=true;
        const auto first=take(0,0);
        opened_=first.usable();
        return first;
    }
    sleepdrain::Sample read() noexcept {return take(0,0);}
    template<class Current>
    sleepdrain::WaitDelivery collect(sleepdrain::WaitOrder order,sleepdrain::Window& window,
                                     ULONG timeoutMs,Current&& current) noexcept {
        // A stale message is not allowed to consume a replacement reader.
        if(!opened_||order.episode!=episode_||order.sourceRevision!=revision_)return {order,{}};
        return sleepdrain::WaitDelivery::collect(order,window,current,
            [&](ULONG bound){return wait(bound,timeoutMs);},[&]{return read();});
    }
    sleepdrain::Sample wait(ULONG lowExclusive,ULONG timeoutMs) noexcept {
        if(!lowExclusive||lowExclusive>full_||!timeoutMs||timeoutMs>3600000)return {};
        return take(lowExclusive,timeoutMs);
    }
};

// A single serialized worker owns the handle and window. The coordinator owns
// the repair budget, and must acknowledge a below-budget packet before rearm.
// Never derive this baseline from the first wake-time reading.
class S0PackWait {
    SleepPackReader reader_;
    sleepdrain::Sample first_{};
    sleepdrain::Window window_{{},0};
    sleepdrain::WaitOrder bound_{};
    sleepdrain::WaitDelivery pending_{};
    unsigned percent_{};
    bool started_{},finished_{},waiting_{};
    std::uint64_t acknowledgedAt_{};
public:
    S0PackWait()=default;
    S0PackWait(const S0PackWait&)=delete;
    S0PackWait& operator=(const S0PackWait&)=delete;
    sleepdrain::Sample prepare(std::uint64_t episode,std::uint64_t revision,
                               unsigned percent=sleepdrain::preset) noexcept {
        if(started_||finished_||percent<sleepdrain::minimum||percent>sleepdrain::maximum)return {};
        started_=true;
        try {
            first_=reader_.open(episode,revision);
            percent_=percent;
            window_=sleepdrain::Window(first_,percent_);
            if(window_.lowExclusive())return first_;
        }catch(...){}
        finished_=true;
        return {};
    }
    template<class Current>
    sleepdrain::WaitDelivery collect(const sleepdrain::WaitOrder order,Current&& current) noexcept {
        using namespace sleepdrain;
        if(!started_||finished_||waiting_)return {};
        waiting_=true;
        const auto live=[&]{
            const Fence f=current();
            return order.matches(f)&&f.enabled&&f.verifiedPlatform&&f.confirmedSleep&&f.onBattery&&
                f.quiet&&f.transitionFree&&f.now>=order.activeEntry;
        };
        try {
            const auto& t=order.ticket;
            if(order.path==Execution::StandbyWorker&&order.episode==first_.episode&&
               order.sourceRevision==first_.sourceRevision&&order.low&&order.low==window_.lowExclusive()&&
               t.generation&&t.wakeEpoch&&t.publication&&t.publication<=first_.utc100ns&&
               t.intent>=first_.utc100ns&&t.intent-first_.utc100ns<=50000000ULL&&
               order.activeEntry>=t.intent&&(!bound_.episode||bound_==order)&&live()){
                bound_=order;
                const auto before=current().now;
                auto packet=reader_.collect(order,window_,60000,live);
                const auto& r=packet.readings;
                if(live()&&r.signal.utc100ns>=before&&r.signal.utc100ns>order.activeEntry&&
                   r.consistent(first_,percent_)){
                    if(r.result==sleepdrain::Observation::Reached)finished_=true;
                    else if(r.result==sleepdrain::Observation::Below){
                        // A driver returning immediately must not produce a busy loop.
                        if(r.signal.utc100ns-before<500000000ULL)finished_=true;
                        else pending_=packet;
                    }else {finished_=true;return {};}
                    return packet;
                }
            }
        }catch(...){}
        finished_=true;
        return {};
    }
    bool acknowledge(const sleepdrain::WaitDelivery& packet,const sleepdrain::Sample& accepted) noexcept {
        if(finished_||!waiting_||!pending_.order.episode||packet!=pending_||
           accepted!=pending_.readings.second){finished_=true;return false;}
        acknowledgedAt_=accepted.utc100ns;
        waiting_=false;pending_={};
        return true;
    }
    // Only between waits: never relabel an issued order or move a pending
    // packet to a different segment. A new wait keeps the same driver handle,
    // initial capacity, absolute cutoff and ticket. The coordinator must also
    // recheck the kernel pair when consuming the next completion.
    template<class KernelCycles>
    bool continueAfter(const sleepdrain::WaitOrder& next,std::uint64_t split,
                       const KernelCycles& cycles) noexcept {
        if(finished_||waiting_||!acknowledgedAt_)return false;
        auto candidate=bound_;
        candidate.activeEntry=next.activeEntry;
        if(candidate!=next||split<=acknowledgedAt_||split<=bound_.activeEntry||
           next.activeEntry<split||!cycles.pairedSleepContinuation(
               bound_.ticket.generation,bound_.activeEntry,split,160000ULL,next.activeEntry)){
            finished_=true;
            return false;
        }
        bound_=next;
        acknowledgedAt_=0;
        return true;
    }
};
}
