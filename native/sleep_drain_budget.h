#pragma once
#include <cstdint>
#include <string>

// Power-independent integer accounting. A matching sample is an observation,
// never permission to suspend, resume or hibernate. The sleep coordinator owns
// the original boundary and the cancellation/replacement epoch.
namespace ymcc::sleepdrain {
using Units = std::uint32_t;
inline constexpr unsigned minimum=5, maximum=50, preset=10;
// A saved preset is not execution authority. Keep it independent of the
// Windows battery saver, adaptive hibernate and critical battery settings.
template<class Json> unsigned readPreset(const Json& sleep,unsigned fallback=preset) {
    const auto it=sleep.find("drainBudgetPercent");
    if(it==sleep.end()||!it->is_number_integer()||*it<minimum||*it>maximum)return fallback;
    return it->template get<unsigned>();
}
// Coherent, process-local preset stamp. Round UP to the next 64 FILETIME
// ticks: uncertain ordering may omit evidence but never backdate a new edit.
constexpr std::uint64_t stamp(std::uint64_t now,unsigned percent) noexcept {
    if(!now||now>UINT64_MAX-64||percent<minimum||percent>maximum)return 0;
    return ((now+64)&~std::uint64_t{63})|percent;
}
constexpr unsigned historical(std::uint64_t word,std::uint64_t entry) noexcept {
    const auto percent=static_cast<unsigned>(word&63);
    const auto since=word&~std::uint64_t{63};
    return since&&entry>since&&percent>=minimum&&percent<=maximum?percent:0;
}
// Config writes are rare. Preserve the original setting when a 507 arrives
// after an edit. No permission to dispatch is derived from this history.
class PresetHistory {
    std::uint64_t words_[16]{};
    unsigned count_=0;
    std::uint64_t ambiguousThrough_=0;
public:
    void publish(std::uint64_t word) noexcept {
        constexpr auto mask=~std::uint64_t{63};
        if(!historical(word,UINT64_MAX)){count_=0;return;}
        if(count_&&(word&mask)<=(words_[0]&mask)){
            const auto old=words_[0]&mask;
            if(old>ambiguousThrough_)ambiguousThrough_=old;
            count_=0;
        }
        if(count_<16)++count_;
        for(unsigned i=count_-1;i>0;--i)words_[i]=words_[i-1];
        words_[0]=word;
    }
    std::uint64_t at(std::uint64_t entry) const noexcept {
        if(entry<=ambiguousThrough_)return 0;
        for(unsigned i=0;i<count_;++i){
            const auto effective=words_[i]&~std::uint64_t{63};
            if(entry>effective)return words_[i];
            // The actual edit may have happened within this rounded bucket.
            if(effective-entry<=64)return 0;
        }
        return 0;
    }
};
template<class Rows,class Json>
void attachPreset(const PresetHistory& history,const Rows& prior,Json& row,
                  std::uint64_t entry,int reason) {
    if(!entry||reason<0||!row.contains("segment")||row.at("status")!="entered")return;
    if(reason!=55){
        const auto word=history.at(entry);
        const auto percent=historical(word,entry);
        if(!percent)return;
        row["budgetPreset"]=percent;
        row["budgetStamp"]=std::to_string(word);
    }else{
        // A continuation cannot seed a new budget even when the parent has
        // been evicted. Only carry the exact, immediately preceding link.
        if(prior.empty())return;
        const auto& parent=prior.back();
        if(!parent.contains("nextSegment")||parent.at("nextSegment")!=row.at("segment")||
           parent.value("continuing",false)!=true||parent.value("exitReason",-1)!=55||
           parent.at("status")!="entered"||!parent.contains("budgetStamp")||
           !parent.contains("budgetPreset")||!parent.contains("budgetExecution")||
           parent.at("budgetExecution")!="statistics-only")return;
        const auto end=parent.at("end").template get<std::uint64_t>();
        const auto start=row.at("at").template get<std::uint64_t>();
        if((end>start?end-start:start-end)>16)return;
        row["budgetPreset"]=parent.at("budgetPreset");
        row["budgetStamp"]=parent.at("budgetStamp");
    }
    row["budgetExecution"]="statistics-only";
}

// Passive ingress timing only. No late or replayed event grants execution.
// Serialized by the history gate; never enter the sleep controller from here.
struct EntryDelivery {
    std::uint64_t original{},received{},boot{},segment{};
    void note(std::uint64_t at,std::uint64_t now,std::uint64_t id,std::uint64_t part,bool replay) noexcept {
        if(replay||!at||now<at||!id||!part||at<original)return;
        if(original==at){
            if(boot!=id||segment!=part)received=0;
            return;
        }
        *this={at,now,id,part};
    }
    std::uint64_t matched(std::uint64_t at,std::uint64_t id,std::uint64_t part) const noexcept {
        return original==at&&boot==id&&segment==part?received:0;
    }
};

// Window delivery, not an EC measurement or proof of DRIPS execution.
// No I/O, timer, policy or write authority. Serialized by sleep history.
struct PercentDelivery {
    struct Point { std::uint64_t at{},generation{}; unsigned level{}; };
    Point points[64]{};
    unsigned next{};
    void note(std::uint64_t at,std::uint64_t generation,unsigned level) noexcept {
        if(!at||!generation||level>100)return;
        points[next++%64]={at,generation,level};
    }
    Point lastBefore(std::uint64_t entry,std::uint64_t exit,std::uint64_t generation,
                     std::uint64_t resume) const noexcept {
        Point found{};
        if(!entry||exit<=entry||!generation)return found;
        const auto end=resume&&resume<exit?resume:exit;
        for(const auto& p:points){
            if(p.generation!=generation||p.at<=entry||p.at>=end)continue;
            if(p.at>found.at)found=p;
            else if(p.at==found.at&&p.level!=found.level)found.level=101;
        }
        return found.level<=100?found:Point{};
    }
};
struct Cutoff {
    Units start{}, full{}, inclusive{};
    unsigned percent{};
    constexpr bool valid() const noexcept {
        if(percent<minimum || percent>maximum || !full || full>=0x80000000U ||
           !start || start>full || !inclusive || inclusive>=start)return false;
        return (start-inclusive)==(std::uint64_t(full)*percent+99)/100;
    }
    // BATTERY_WAIT_STATUS.LowCapacity is strictly less than the supplied index.
    constexpr Units lowExclusive() const noexcept {return valid()?inclusive+1:0;}
    constexpr bool reached(Units remaining) const noexcept {
        return valid() && remaining && remaining<=start &&
            std::uint64_t(start-remaining)*100>=std::uint64_t(full)*percent;
    }
};
constexpr Cutoff cutoff(Units start,Units full,unsigned percent) noexcept {
    if(percent<minimum || percent>maximum || !full || full>=0x80000000U ||
       !start || start>full)return {};
    const auto cost=(std::uint64_t(full)*percent+99)/100;
    if(cost>=start)return {}; // unreachable before empty: leave low-battery policy alone
    return {start,full,static_cast<Units>(start-cost),percent};
}

struct Sample {
    std::uint64_t episode{},sourceRevision{},utc100ns{};
    Units tag{},capacity{},full{};
    bool absolute{},dischargingOnBattery{},critical{};
    bool operator==(const Sample&) const = default;
    constexpr bool usable() const noexcept {
        return episode && sourceRevision && utc100ns && tag && absolute &&
            dischargingOnBattery && !critical && capacity && capacity<=full && full<0x80000000U;
    }
};
enum class Observation { Invalid, Below, Reached, Retired, Foreign };
// Single owner. A legitimate continuation reports against the same episode;
// a handoff, source change or user wake invalidates the outstanding window.
class Window {
    Sample first_{},last_{};
    Cutoff limit_{};
    bool retired_=false;
public:
    constexpr Window(Sample first,unsigned percent) noexcept :
        first_(first),last_(first),limit_(first.usable()?cutoff(first.capacity,first.full,percent):Cutoff{}) {}
    constexpr Units lowExclusive() const noexcept {return retired_?0:limit_.lowExclusive();}
    constexpr void retire() noexcept {retired_=true;}
    // The class driver can complete a timed-out wait successfully. A completion
    // is not proof of either threshold crossing or execution during sleep.
    // Run on the serialized episode owner; fresh() must do an independent read.
    // current() includes the sleep generation and the user-cancellation fence.
    template<class Current,class Read>
    Observation verifyWait(const Sample& completion,Current&& current,Read&& fresh) {
        if(retired_)return Observation::Retired;
        if(!completion.episode){retire();return Observation::Invalid;}
        if(completion.episode!=first_.episode)return Observation::Foreign;
        const auto cancel=[&](){retire();return Observation::Retired;};
        const auto invalid=[&](){retire();return Observation::Invalid;};
        if(!current())return cancel();
        // Validate without consuming the real window before a second reading.
        auto trial=*this;
        const auto candidate=trial.observe(completion);
        if(candidate==Observation::Invalid)return invalid();
        if(retired_||!current())return cancel();
        const Sample now=fresh();
        if(retired_||!current())return cancel();
        if(now.episode!=first_.episode||now.utc100ns<=completion.utc100ns||
           now.capacity>completion.capacity)return invalid();
        // If the threshold was crossed between timeout and re-read, require
        // one more independent observation without re-arming the driver.
        if(candidate==Observation::Below&&limit_.reached(now.capacity)){
            if(trial.observe(now)!=Observation::Reached)return invalid();
            if(retired_||!current())return cancel();
            const Sample last=fresh();
            if(retired_||!current())return cancel();
            if(last.episode!=first_.episode||last.utc100ns<=now.utc100ns||
               last.capacity>now.capacity)return invalid();
            return observe(last);
        }
        return observe(now);
    }
    constexpr Observation observe(const Sample& s) noexcept {
        if(retired_)return Observation::Retired;
        if(!s.episode){retire();return Observation::Invalid;}
        if(s.episode!=first_.episode)return Observation::Foreign;
        if(!limit_.valid() || !s.usable() || s.sourceRevision!=first_.sourceRevision ||
           s.tag!=first_.tag || s.full!=first_.full || s.utc100ns<=last_.utc100ns ||
           s.capacity>last_.capacity) {
            retire();return Observation::Invalid;
        }
        last_=s;
        if(!limit_.reached(s.capacity))return Observation::Below;
        retire();return Observation::Reached;
    }
};
}

#include "sleep_retry_budget.h"

namespace ymcc::sleepdrain {
// Only a validated execution window can supply a fence, never the exit log.
enum class Execution : unsigned char { Unknown, StandbyWorker, S3ThresholdWake };
struct Fence {
    sleeprepair::TerminalTicket ticket{};
    std::uint64_t episode{},sourceRevision{},executionId{},now{};
    Execution path=Execution::Unknown;
    bool enabled{},verifiedPlatform{},confirmedSleep{},onBattery{},quiet{},transitionFree{};
    std::uint64_t activeEntry{}; // current segment, not necessarily the original baseline
};
// A worker can own the IOCTL handle, never the repair budget. Transfer only
// values to the serialized coordinator; no reader, lease or callable survives.
// Its verdict is a veto, not permission. Episode replays the exact samples.
struct WaitReadback {
    Sample signal{},second{},third{};
    Observation result=Observation::Invalid;
    bool operator==(const WaitReadback&) const = default;
    template<class Current,class Read>
    static WaitReadback capture(Window& window,Sample notice,Current&& current,Read&& read) noexcept {
        WaitReadback out{};
        out.signal=notice;
        unsigned readIndex=0;
        try{
            out.result=window.verifyWait(notice,current,[&]{
                auto& dst=readIndex++?out.third:out.second;
                dst=read();
                return dst;
            });
        }catch(...){window.retire();out.result=Observation::Invalid;}
        return out;
    }
    bool consistent(const Sample& first,unsigned percent)const noexcept {
        const auto limit=cutoff(first.capacity,first.full,percent);
        if(!limit.valid()||!signal.usable()||!second.usable())return false;
        const bool late=!limit.reached(signal.capacity)&&limit.reached(second.capacity);
        if(late ? !third.usable() : third.episode!=0)return false;
        return result==(limit.reached(second.capacity)?Observation::Reached:Observation::Below);
    }
};
// Freeze before submitting the wait. Only the identity crosses threads:
// current permission, platform state and observed wake source are never cached.
struct WaitOrder {
    sleeprepair::TerminalTicket ticket{};
    std::uint64_t episode{},sourceRevision{},executionId{},notification{},activeEntry{};
    Execution path{};
    Units low{};
    bool operator==(const WaitOrder&) const = default;
    // Diagnostic runs never acquire an execution identity or terminal ticket.
    static WaitOrder observation(const Sample& first,Units low) noexcept {
        WaitOrder order{};
        order.episode=first.episode;
        order.sourceRevision=first.sourceRevision;
        order.low=low;
        return order;
    }
    static WaitOrder bind(const Fence& f,std::uint64_t sequence,Units low) noexcept {
        return {f.ticket,f.episode,f.sourceRevision,f.executionId,sequence,f.activeEntry,f.path,low};
    }
    bool matches(const Fence& f) const noexcept {
        return ticket==f.ticket&&episode&&episode==f.episode&&sourceRevision&&sourceRevision==f.sourceRevision&&
            executionId&&executionId==f.executionId&&notification&&activeEntry&&activeEntry==f.activeEntry&&
            path!=Execution::Unknown&&path==f.path&&low;
    }
};
struct WaitDelivery {
    WaitOrder order{};
    WaitReadback readings{};
    bool operator==(const WaitDelivery&) const = default;
    // The callback may block on the worker only, never on the coordinator.
    template<class Current,class Wait,class Read>
    static WaitDelivery collect(const WaitOrder order,Window& window,Current&& current,Wait&& wait,Read&& read) noexcept {
        WaitDelivery packet{order,{}};
        try {
            if(order.low&&order.low==window.lowExclusive()&&current()){
                const auto signal=wait(order.low);
                // Retain a late IOCTL timestamp but never re-read or act after cancellation.
                packet.readings.signal=signal;
                if(current()){
                    packet.readings=WaitReadback::capture(window,signal,current,read);
                    return packet;
                }
            }
        }catch(...){}
        window.retire();
        return packet;
    }
};
struct ThresholdRecord {
    Sample first{},lastBelow{},confirmed{},firstPositive{};
    unsigned percent{};
    std::uint64_t executionId{};
    Execution path=Execution::Unknown;
    std::uint64_t activeEntry{};
};
class Episode {
    Window window_;
    ThresholdRecord record_;
    sleeprepair::TerminalTicket ticket_;
    WaitDelivery lastNegative_{},previousNegative_{};
    bool consuming_=false;
    bool retired_=false;
public:
    Episode(Sample first,unsigned percent,sleeprepair::TerminalTicket ticket) noexcept:
        window_(first,percent),record_{first,first,{},{},percent},ticket_(ticket){
        if(!window_.lowExclusive()||!ticket.intent||ticket.intent<first.utc100ns||
           ticket.intent-first.utc100ns>50000000ULL||!ticket.generation||
           !ticket.publication||ticket.publication>first.utc100ns||!ticket.wakeEpoch)retire();
    }
    Episode(const Episode&)=delete;
    Episode& operator=(const Episode&)=delete;
    void retire() noexcept {retired_=true;window_.retire();}
    Units lowExclusive() const noexcept {return window_.lowExclusive();}
    const ThresholdRecord& record() const noexcept {return record_;}
    bool owns(const WaitOrder& o) const noexcept {
        return o.ticket==ticket_&&o.episode==record_.first.episode&&o.sourceRevision==record_.first.sourceRevision;
    }
    // A UI delivery can be repeated before the next driver wake. Only the
    // exact last two negatives are inert (one intervening completion). A changed sample at the same time is
    // contradictory and must still pass through the existing retirement path.
    template<class Consume>
    sleeprepair::TerminalResult consumeOnce(const WaitDelivery& delivery,Consume&& consume) noexcept {
        using sleeprepair::TerminalResult;
        if(retired_||consuming_||!owns(delivery.order)||!lowExclusive())return TerminalResult::NotEligible;
        if(delivery.readings.result==Observation::Below&&
           (delivery==lastNegative_||delivery==previousNegative_))
            return TerminalResult::NotEligible;
        consuming_=true;
        struct Reset {bool& busy;~Reset(){busy=false;}} reset{consuming_};
        try {
            const auto result=consume();
            if(!retired_&&result==TerminalResult::NotEligible&&delivery.readings.result==Observation::Below&&
               record_.lastBelow==delivery.readings.second){
                previousNegative_=lastNegative_;
                lastNegative_=delivery;
            }
            return result;
        }catch(...){retire();return TerminalResult::Canceled;}
    }
    // Run only on the serialized coordinator. Preserve the original capacity
    // over timeout completions. Invalid or revoked windows cannot be retried.
    template<class Current,class Read,class Sender>
    sleeprepair::TerminalResult complete(sleeprepair::Budget& budget,Sample signal,
        Current&& current,Read&& read,Sender&& send) noexcept {
        using namespace sleeprepair;
        if(retired_)return TerminalResult::NotEligible;
        // A failed current read returns an empty sample. A nonzero foreign
        // episode is different: it must never cancel a replacement owner.
        if(!signal.episode){retire();return TerminalResult::Canceled;}
        if(signal.episode!=record_.first.episode)return TerminalResult::NotEligible;
        try {
            auto lastClock=signal.utc100ns;
            Sample latest=signal,prior=signal;
            Fence initial{};
            bool bound=false;
            const auto evidence=[&](){
                const auto f=current();
                if(!bound){initial=f;bound=true;}
                const bool fresh=f.now>=lastClock&&f.now>=latest.utc100ns&&
                    f.now-latest.utc100ns<=20000000ULL&&signal.utc100ns>ticket_.intent;
                lastClock=f.now;
                const bool valid=!retired_&&fresh&&f.enabled&&f.verifiedPlatform&&f.onBattery&&
                    f.confirmedSleep&&f.quiet&&f.transitionFree&&f.ticket==ticket_&&
                    f.episode==signal.episode&&f.sourceRevision==record_.first.sourceRevision&&
                    f.activeEntry>=ticket_.intent&&signal.utc100ns>f.activeEntry&&
                    (!record_.executionId||(record_.executionId==f.executionId&&record_.path==f.path&&
                        f.activeEntry>=record_.activeEntry))&&
                    f.executionId&&f.executionId==initial.executionId&&f.path==initial.path&&f.activeEntry==initial.activeEntry&&
                    (f.path==Execution::StandbyWorker||f.path==Execution::S3ThresholdWake);
                return TerminalEvidence{ticket_,TerminalCause::DrainReached,valid,valid,
                    f.quiet,f.transitionFree,false,f.confirmedSleep,record_.confirmed.usable(),valid};
            };
            const auto allowed=[&](){
                return evidence().enabled&&budget.available()&&
                    budget.ticket(ticket_.intent,ticket_.generation,ticket_.publication)==ticket_;
            };
            const auto observed=window_.verifyWait(signal,allowed,[&](){prior=latest;latest=read();return latest;});
            if(observed==Observation::Below){
                record_.lastBelow=latest;
                record_.executionId=initial.executionId;
                record_.path=initial.path;
                record_.activeEntry=initial.activeEntry;
                return TerminalResult::NotEligible;
            }
            if(observed!=Observation::Reached){retire();return TerminalResult::Canceled;}
            // A timeout can still be below budget while both later reads cross.
            // Preserve that validated last negative sample, not an older timeout.
            if(!cutoff(record_.first.capacity,record_.first.full,record_.percent).reached(signal.capacity))
                record_.lastBelow=signal;
            record_.firstPositive=prior;
            record_.activeEntry=initial.activeEntry;
            record_.confirmed=latest;
            record_.executionId=initial.executionId;
            record_.path=initial.path;
            const auto first=evidence();
            if(!first.eligible(budget)){retire();return TerminalResult::Canceled;}
            const auto result=send(budget,first,evidence,record_);
            retire();
            return result;
        }catch(...){retire();return TerminalResult::Canceled;}
    }
};
}
