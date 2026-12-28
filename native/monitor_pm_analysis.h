#pragma once
#include "monitor_presentmon.h"
#include "presentmon/PresentMonTraceConsumer.hpp"
#include <algorithm>
#include <cmath>
#include <deque>
#include <map>
#include <mutex>
#include <vector>

namespace ymcc::pm::detail {
inline double round3(double x) { return std::round(x*1000.)/1000.; }
inline double ms(U ticks,U freq) { return double(ticks)*1000./double(freq); }
inline U delta(U later,U earlier) {return later>earlier?later-earlier:0;}
inline bool generated(FrameType k) { return k==FrameType::Intel_XEFG || k==FrameType::AMD_AFMF; }

// Lifetime of the display reader, not a freshness extension. Only an
// exact foreground+birth check can renew; misses never advance the origin.
struct FocusLease {
    U confirmed{};
    bool paused{};
    bool permits(Target owner,Target observed,U now,bool alive) const noexcept {
        return owner && alive && confirmed && now>=confirmed && now-confirmed<5000 &&
            (!observed.pid || observed.pid==owner.pid) &&
            (!observed.birth || observed.birth==owner.birth);
    }
    void confirm(U now) noexcept {confirmed=now;paused=false;}
};

// Four paired measurements, in milliseconds per application frame. Busy here
// means PM pipeline duration, NOT core occupancy, utilization or power.
struct Work {
    unsigned count{}, synced{}, cpuLeads{}, gpuLeads{};
    double cpu{},cpuWait{},gpu{},gpuWait{},sumDelta{},sumAbsDelta{};
    void add(double c,double cw,double g,double gw,bool sync) {
        ++count; synced+=sync; cpu+=c; cpuWait+=cw; gpu+=g; gpuWait+=gw;
        const double diff=g-c;
        sumDelta+=diff;sumAbsDelta+=std::abs(diff);
        const double tolerance=(std::max)(.5,.1*(std::max)(g,c));
        cpuLeads+=diff < -tolerance; gpuLeads+=diff>tolerance;
    }
    Json mean(double value) const {return count ? Json(round3(value/count)) : Json(nullptr);}
};
struct Bin {
    U start{}; Work work{};
    unsigned total{},generatedCount{},missing{},excluded{};
};
struct Balance {
    U prevStop{},last{},freq{};
    std::deque<Bin> bins;
    explicit Balance(U f):freq(f){}
    // A missing GPU duration is NOT zero GPU work. Preserve coverage explicitly.
    void consume(const PresentEvent& p,bool hasApp,unsigned gen) {
        const U q=p.PresentStartTime;
        if(q<=last)return;
        last=q;
        const U width=(std::max)(U{1},freq/10);
        const U base=q-q%width;
        if(bins.empty()||bins.back().start!=base){
            bins.push_back({base});
            while(bins.size()>24)bins.pop_front();
        }
        Bin& b=bins.back();++b.total;b.generatedCount+=gen;
        if(!hasApp){++b.excluded;return;}
        const U start=p.AppPropagatedPresentStartTime?p.AppPropagatedPresentStartTime:q;
        if(start>q||start<=prevStop){++b.missing;prevStop=0;return;}
        const U wait=p.AppPropagatedTimeInPresent?p.AppPropagatedTimeInPresent:p.TimeInPresent;
        const U prior=prevStop;
        prevStop=wait && wait<freq && start<=UINT64_MAX-wait ? start+wait : 0;
        const bool prop=p.AppPropagatedGPUStartTime || p.AppPropagatedReadyTime;
        const U first=prop?p.AppPropagatedGPUStartTime:p.GPUStartTime;
        const U end=prop?p.AppPropagatedReadyTime:p.ReadyTime;
        const U busy=p.AppPropagatedGPUDuration?p.AppPropagatedGPUDuration:p.GPUDuration;
        if(!prior||!prevStop||start<=prior||start-prior>=freq||!busy||!first||
           end<=first||end-first>=freq||busy>=freq||p.IsHybridPresent){
            ++b.missing;return;
        }
        b.work.add(ms(start-prior,freq),ms(wait,freq),ms(busy,freq),
                   ms(delta(end-first,busy),freq),p.SyncInterval>0);
    }
    Json report(U now,double cap,bool scaled,bool losses)const{
        Json rows=Json::array(); Work w;
        unsigned total=0,missing=0,excluded=0,gen=0,active=0;
        U first=0,end=0;
        const U width=(std::max)(U{1},freq/10);
        for(const auto& b:bins){
            if(b.start>now||now-b.start>2*freq)continue;
            const auto& a=b.work;
            const bool complete=b.start+width<=last;
            // Bucket QPC is an id, not epoch time. Consecutive log envelopes
            // overlap: retain the last version per (binding, chain, startQpc).
            rows.push_back({std::to_string(b.start),complete,b.total,a.count,
                a.mean(a.cpu),a.mean(a.cpuWait),a.mean(a.gpu),a.mean(a.gpuWait),a.synced,b.generatedCount});
            if(!complete||now-b.start>freq)continue;
            if(a.count){if(!first)first=b.start;end=b.start+width;++active;}
            w.count+=a.count;w.synced+=a.synced;w.cpuLeads+=a.cpuLeads;w.gpuLeads+=a.gpuLeads;
            w.cpu+=a.cpu;w.cpuWait+=a.cpuWait;w.gpu+=a.gpu;w.gpuWait+=a.gpuWait;
            w.sumDelta+=a.sumDelta;w.sumAbsDelta+=a.sumAbsDelta;
            total+=b.total;missing+=b.missing;excluded+=b.excluded;gen+=b.generatedCount;
        }
        const char* hint="indeterminate";
        if(losses)hint="event-loss";
        else if(scaled||gen||excluded)hint="scaled-or-generated";
        else if(!end||now<end||now-end>freq/3||w.count<20||active<6||end-first<freq/2||w.count*5<total*4)hint="insufficient";
        else if(cap>0||w.synced||w.cpuWait>.25*(w.cpu+w.cpuWait)||w.gpuWait>.25*(w.gpu+w.gpuWait))hint="cap-sync-or-wait";
        else if(cap<0)hint="unknown-cap";
        else if(w.gpuLeads*4>=w.count*3)hint="gpu-longer";
        else if(w.cpuLeads*4>=w.count*3)hint="cpu-longer";
        else if(w.sumAbsDelta<=(std::max)(.5*w.count,.1*(std::max)(w.cpu,w.gpu)))hint="similar-durations";
        else hint="mixed";
        return {{"schema",1},{"windowMs",1000},{"binMs",100},{"qpcHz",freq},
            {"firstBinQpc",std::to_string(first)},{"endQpcExclusive",end},
            {"pairedBins",active},{"coverage",total?Json(round3(double(w.count)/total)):Json(nullptr)},
            {"fields","startQpc,closed,presents,pairs,cpuBusyMs,cpuWaitMs,gpuBusyMs,gpuWaitMs,syncPairs,generated"},
            {"bins",std::move(rows)},{"pairs",w.count},{"presents",total},{"missing",missing},{"excluded",excluded},
            {"cpuBusyMsAvg",w.mean(w.cpu)},{"cpuWaitMsAvg",w.mean(w.cpuWait)},
            {"gpuBusyMsAvg",w.mean(w.gpu)},{"gpuWaitMsAvg",w.mean(w.gpuWait)},
            {"gpuMinusCpuMs",w.mean(w.sumDelta)},{"meanAbsGapMs",w.mean(w.sumAbsDelta)},
            {"relativeGap",w.count?Json(round3(w.sumDelta/(std::max)(w.cpu,w.gpu))):Json(nullptr)},
            {"knownCapFps",cap>=0?Json(cap):Json(nullptr)},{"hint",hint},{"diagnosticOnly",true}};
    }
};

struct Tick {U stamp{};bool fg{};U submit{};};
struct Rate {
    double fps{},low=-1;
    U last{},first{};
    unsigned intervals{};
    bool ready()const{return last&&fps>=1;}
};
struct Series {
    std::deque<Tick> points;
    void push(U t,U f,bool fg=false,U submit=0,U seconds=10){
        if(!t || (!points.empty()&&t<=points.back().stamp))return;
        if(!points.empty()&&t-points.back().stamp>=f)points.clear();
        points.push_back({t,fg,submit});
        while(points.size()>8192 || t-points.front().stamp>seconds*f)points.pop_front();
    }
    Rate rate(U now,U f,bool withLow=true)const{
        Rate r;
        if(points.size()<4)return r;
        const U last=points.back().stamp;
        if(last>now||now-last>=f)return r;
        auto it=std::lower_bound(points.begin(),points.end(),delta(last,f),
            [](const Tick& t,U stamp){return t.stamp<stamp;});
        const auto count=points.end()-it;
        if(count<4 || last-it->stamp<f/10)return r;
        r.first=it->stamp;r.last=last;r.intervals=unsigned(count-1);
        r.fps=round3(double(r.intervals)*f/(last-r.first));
        if(withLow && points.size()>=301){
            std::vector<U> d;d.reserve(points.size()-1);
            for(size_t i=1;i<points.size();++i)d.push_back(points[i].stamp-points[i-1].stamp);
            const size_t n=(d.size()+99)/100;
            std::nth_element(d.begin(),d.begin()+n,d.end(),std::greater<U>());
            U sum=0;for(size_t i=0;i<n;++i)sum+=d[i];
            r.low=round3(double(n)*f/sum);
        }
        return r;
    }
};


// One fresh vote per non-overlapping reporting window. A mixed/waiting,
// capped or incomplete window immediately invalidates the previous trend.
// This is evidence for later analysis, never a command to change clocks.
struct Trend {
    std::string vote;
    unsigned streak{};
    U lastEnd{};
    void observe(Json& report,U f) {
        const auto hint=report.at("hint").get<std::string>();
        const U end=report.at("endQpcExclusive").get<U>();
        report["endQpcExclusive"]=std::to_string(end);
        const bool eligible=hint=="cpu-longer" || hint=="gpu-longer" || hint=="similar-durations";
        if(!eligible||!end||end<lastEnd){vote.clear();streak=0;lastEnd=0;}
        else if(vote!=hint || !lastEnd || end-lastEnd>f*2){vote=hint;streak=1;lastEnd=end;}
        else if(end-lastEnd>=f){if(streak<9999)++streak;lastEnd=end;}
        report["consecutiveWindows"]=streak;
        report["stableHint"]=streak>=3 ? Json(vote) : Json(nullptr);
    }
};

// Separate provider: kernel Present completions, never failed PM objects,
// scanout times, LOW, or GPU/control evidence. Single target and submitter.
struct KernelSubmits {
    struct Mark {U t,hwnd;unsigned tid;};
    std::mutex guard;
    std::vector<Mark> incoming, batch;
    bool overflow{},dropped{};
    U after{},conflictUntil{},last{},window{};
    unsigned tid{},matched{},foreign{},untagged{};
    Series submits;
    KernelSubmits(){incoming.reserve(2048);batch.reserve(2048);}
    static void observe(void* ctx,U t,unsigned thread,U hwnd) noexcept {
        auto& q=*static_cast<KernelSubmits*>(ctx);
        std::lock_guard lock(q.guard);
        if(q.incoming.size()<2048)q.incoming.push_back({t,hwnd,thread});
        else q.overflow=true;
    }
    void drain(){
        batch.clear();
        std::lock_guard lock(guard);
        incoming.swap(batch);dropped=overflow;overflow=false;
    }
    Rate sample(Target target,U cutoff,U now,U f){
        matched=foreign=untagged=0;
        if(after!=cutoff || dropped || window!=target.hwnd){
            submits.points.clear();tid=0;last=conflictUntil=0;window=target.hwnd;after=cutoff;
        }
        if(!target || dropped)return {};
        for(const auto& m:batch){
            if(!m.tid || m.t<=cutoff || m.t>now || now-m.t>=2*f)continue;
            if(!m.hwnd){++untagged;continue;}
            if(m.hwnd!=window){++foreign;continue;}
            ++matched;
            if(m.t<conflictUntil)continue;
            if(tid && tid!=m.tid && delta(m.t,last)<f){
                submits.points.clear();tid=0;conflictUntil=m.t+f;continue;
            }
            if(m.t<=last)continue;
            tid=m.tid;last=m.t;submits.push(m.t,f);
        }
        const auto rate=submits.rate(now,f,false);
        if(!matched || rate.intervals<6 || rate.last-rate.first<f/4 || rate.fps>1000)return {};
        return rate;
    }
};

struct Chain {
    U last{},matchedAt{},firstSubmit{},displayDelivery{};
    U lostStart{},typedAt{}; // diagnostics / HUD recovery only, never liveness or control
    Series displays,app;
    Tick pending{};
    void display(U q,U freq,bool fg,U submit=0){
        // Only commit a scanout when its successor is known. The final
        // transition at process/trace teardown is not a full displayed frame.
        if(q<=pending.stamp)return;
        if(pending.stamp)displays.push(pending.stamp,freq,pending.fg,pending.submit,30);
        pending={q,fg,submit};
    }
    Balance balance;
    Trend trend;
    explicit Chain(U f):balance(f){}
};
inline U presentWindow(const PresentEvent& p) noexcept {
    return p.YmccGameWindow ? p.YmccGameWindow : p.Hwnd;
}
struct Track {
    Target target{};
    U after{},overfullUntil{};
    std::map<U,Chain> chains;
    void bind(Target t,U tick){target=t;after=tick;chains.clear();overfullUntil=0;}
    // LS is a display-only producer. A rejected Present does not revoke
    // previously confirmed scanouts and must not advance their timestamps.
    // Rebind, session loss, ambiguous chains and inactivity still invalidate.
    bool consumeOutput(const PresentEvent& p,U now,U f){
        if(p.IsLost || p.PresentFailed)return false;
        consume(p,now,f,false);
        return true;
    }
    void consume(const PresentEvent& p,U now,U f,bool diagnostic){
        const U t=p.PresentStartTime;
        const U window=presentWindow(p);
        if(!target || p.ProcessId!=target.pid || !p.SwapChainAddress || t<=after ||
           t>now || now-t>=3*f || (window&&window!=target.hwnd))return;
        // A delayed one-second ETW batch can straddle the normal 2s cutoff.
        // Backfill only contiguous confirmed displays on an existing chain.
        // Do not open a chain, update its liveness or feed stale work to control.
        if(now-t>=2*f){
            if(p.IsLost || p.PresentFailed || p.FinalState!=PresentResult::Presented)return;
            auto it=chains.find(p.SwapChainAddress);
            if(it==chains.end() || t<=it->second.last || t-it->second.last>=f)return;
            auto& c=it->second;
            for(const auto& [kind,q]:p.Displayed){
                if(q<t || q>now || q<=c.pending.stamp || kind==FrameType::Repeated)continue;
                const bool fg=generated(kind);
                c.display(q,f,fg,!fg && p.Displayed.size()==1?t:0);
            }
            return;
        }
        if(p.IsLost||p.PresentFailed){
            // A failed submit invalidates work/control history, not earlier
            // confirmed scanouts. Never update the display clock on failure.
            if(auto it=chains.find(p.SwapChainAddress);it!=chains.end() && it->second.last<=t){
                auto& c=it->second;
                c.app.points.clear();c.trend={};c.balance=Balance(f);
                if(p.PresentFailed){
                    c.pending={};c.lostStart=0;
                }else{
                    // Lost correlation is not proof that the previous scanout failed.
                    // Retain it until another *valid* successor, severing submit pairing.
                    c.pending.submit=0;
                    if(p.Runtime==Runtime::DXGI && p.SeenDxgkPresent)c.lostStart=t;
                }
            }
            return;
        }
        if(chains.size()>=8&&!chains.contains(p.SwapChainAddress)){
            std::erase_if(chains,[&](const auto& entry){return delta(now,entry.second.last)>=f;});
            if(chains.size()>=8){overfullUntil=now+f;return;}
        }
        Chain& chain=chains.try_emplace(p.SwapChainAddress,f).first->second;
        if(t<=chain.last)return;
        if(chain.last&&t-chain.last>=f)chain=Chain(f);
        if(!chain.firstSubmit)chain.firstSubmit=t;
        const U priorSubmit=chain.last;
        chain.last=t;
        if(window)chain.matchedAt=t;
        bool hasApp=p.Displayed.empty();
        unsigned gen=0;
        for(const auto& [kind,q]:p.Displayed){
            const bool fg=generated(kind);
            if(fg || kind==FrameType::Repeated || p.Displayed.size()>1)chain.typedAt=t;
            if(!fg && kind!=FrameType::Repeated)hasApp=true;
            if(p.FinalState!=PresentResult::Presented || q<=after || q>now || q<t || kind==FrameType::Repeated)continue;
            // A missing, repeated or generated presentation breaks pairing.
            // Keep display QPC authoritative for FPS, LOW and all LS output.
            const bool paired=!fg && p.Displayed.size()==1 && chain.pending.stamp<q &&
                (!priorSubmit || chain.pending.submit==priorSubmit || (chain.pending.stamp && !chain.pending.submit));
            if(q>chain.pending.stamp)chain.displayDelivery=now;
            chain.display(q,f,fg,paired?t:0);
            gen+=fg;
        }
        const auto appTime=p.AppPropagatedPresentStartTime?p.AppPropagatedPresentStartTime:t;
        if(hasApp&&appTime>after&&appTime<=t)chain.app.push(appTime,f);
        if(diagnostic)chain.balance.consume(p,hasApp,gen);
    }
    // Display-only late batch. Do not relax choose(), app rate, trend or
    // power-control admission. Never promote an idle chain or replay a batch.
    const Chain* delayedHud(U now,U f,U& id,bool& ambiguous) const {
        if(ambiguous || now<overfullUntil)return nullptr;
        const Chain* candidate=nullptr;
        U key=0;
        for(const auto& [k,c]:chains){
            if(!c.last || c.last>now || now-c.last>=2*f)continue;
            if(id && id!=k)continue;
            if(candidate){ambiguous=true;return nullptr;}
            candidate=&c;key=k;
        }
        if(!candidate || candidate->displayDelivery!=now || candidate->displays.points.empty())return nullptr;
        const U stamp=candidate->displays.points.back().stamp;
        if(stamp>now || now-stamp>=2*f)return nullptr;
        id=key;
        return candidate;
    }
    // Never choose the fastest process or merge multiple chains from a PID.
    // A matched HWND takes precedence over a single untagged chain; ties fail.
    Chain* choose(U now,U f,U& id,bool& ambiguous){
        Chain* selected=nullptr;
        int best=0;unsigned n=0;
        for(auto& [key,c]:chains){
            if(!c.last||c.last>now||now-c.last>=f)continue;
            int rank=c.matchedAt&&now-c.matchedAt<f?2:1;
            if(rank<best)continue;
            if(rank>best){best=rank;n=0;}
            ++n;selected=&c;id=key;
        }
        ambiguous=n>1||now<overfullUntil;
        for(auto& [key,c]:chains)if(ambiguous || key!=id)c.trend={};
        if(ambiguous||!selected){id=0;return nullptr;}
        return selected;
    }
};
// PM may lose scanout correlation for generated frames above refresh.
// Count paired S_OK Presents, not lost objects. Never infer a multiplier.
// One ProcessTrace producer owns pending; the bounded handoff carries only
// successful calls. The monitor thread alone owns history and selection.
struct HudDxgi {
    struct Start { unsigned pid{},tid{}; U q{},chain{}; };
    std::array<Start,16> pending{};
    std::mutex lock;
    std::vector<Start> incoming,batch;
    bool overflow{};
    Series history;
    U binding{},key{},accepted{},foreign{},routeAfter{},firstSubmit{},matchedLoss{};
    bool dropped{};
    void clear(){
        history.points.clear();key=firstSubmit=matchedLoss=0;
    }
    void retarget(U now){
        // Only the reader touches history. Any old callbacks still in flight
        // are fenced by PID and the original Start QPC, never by Stop time.
        routeAfter=now;clear();
    }
    HudDxgi(){incoming.reserve(2048);batch.reserve(2048);}
    static void observe(void* ctx,unsigned pid,unsigned tid,U q,U chain,bool start,unsigned result) noexcept {
        auto& self=*static_cast<HudDxgi*>(ctx);
        if(!tid || !pid || !q)return;
        Start* slot=nullptr;
        for(auto& s:self.pending){
            if(s.tid==tid && s.pid==pid){slot=&s;break;}
            if(!slot && (!s.tid || s.pid!=pid))slot=&s;
        }
        if(!slot)return;
        if(start){*slot=chain?Start{pid,tid,q,chain}:Start{};return;}
        const auto event=*slot;*slot={};
        if(result!=0 || event.pid!=pid || event.tid!=tid || !event.q || event.q>q)return;
        std::lock_guard guard(self.lock);
        if(self.incoming.size()<2048)self.incoming.push_back(event);
        else self.overflow=true;
    }
    void drain(){
        batch.clear();accepted=foreign=0;
        std::lock_guard guard(lock);
        batch.swap(incoming);
        dropped=overflow;overflow=false;
        if(dropped){batch.clear();clear();}
    }
    Rate sample(const Track& output,U selected,bool ambiguous,U now,U f,bool game=false){
        const U cutoff=(std::max)(routeAfter,output.after);
        if(binding!=cutoff || ambiguous || !output.target || (selected && selected!=key)){
            clear();binding=cutoff;
        }
        if(!output.target || ambiguous || dropped || (game && !selected))return {};
        if(selected)key=selected;
        if(!key)return {};
        const auto found=output.chains.find(key);
        if(found==output.chains.end() || now<found->second.last || now-found->second.last>=2*f){
            clear();return {};
        }
        const auto& chain=found->second;
        if(firstSubmit!=chain.firstSubmit){
            history.points.clear();matchedLoss=0;firstSubmit=chain.firstSubmit;
        }
        // Cross-thread stops can arrive out of start order.
        if(!std::is_sorted(batch.begin(),batch.end(),[](auto& a,auto& b){return a.q<b.q;}))
            std::sort(batch.begin(),batch.end(),[](auto& a,auto& b){return a.q<b.q;});
        for(const auto& mark:batch){
            if(mark.pid!=output.target.pid || mark.q<=binding || mark.q>now || now-mark.q>=3*f)continue;
            if(mark.chain!=key){++foreign;continue;}
            if(game && mark.q<firstSubmit)continue;
            if(!history.points.empty() && mark.q<=history.points.back().stamp)continue;
            history.push(mark.q,f,false,0,30);++accepted;
        }
        if(!accepted || history.points.empty())return {};
        if(game){
            // Prove that a discarded PM association really has an independent
            // S_OK call on this exact chain. Never convert loss counts to FPS.
            const auto& points=history.points;
            if(!chain.lostStart || matchedLoss<points.front().stamp)matchedLoss=0;
            if(chain.lostStart>matchedLoss && chain.lostStart>=points.front().stamp){
                const auto it=std::lower_bound(points.begin(),points.end(),chain.lostStart,
                    [](const Tick& tick,U q){return tick.stamp<q;});
                if(it!=points.end() && it->stamp==chain.lostStart)matchedLoss=it->stamp;
            }
        }
        const auto last=history.points.back().stamp;
        if(now-last>=2*f)return {};
        const auto rate=history.rate(last,f,false);
        return rate.intervals>=10 && rate.last-rate.first>=f/2 && rate.fps<=1000000 ? rate : Rate{};
    }
};
// One empty delivery is not a new frame. Reuse only an already published
// same-source HUD packet, with its ORIGINAL observation and expiry. Never
// extend a control sample or replay a chain after loss, rebind or LS change.
struct HudContinuity {
    Json previous=nullptr;
    U key{}, last{}, display{}, binding{}, firstSubmit{};
    bool update(Json& hud,const Track& track,U selected,U now,U freq,U epoch,bool eligible){
        if(eligible && hud.is_object() && selected){
            const auto& c=track.chains.at(selected);
            previous=hud;key=selected;last=c.last;binding=track.after;firstSubmit=c.firstSubmit;
            display=c.displays.points.back().stamp;
            return false;
        }
        const auto it=track.chains.find(key);
        const bool keep=eligible && hud.is_null() && previous.is_object() &&
            (!selected || selected==key) && binding==track.after &&
            it!=track.chains.end() && it->second.firstSubmit==firstSubmit && (it->second.last==last ||
                (previous.at("fpsSource")=="pm-lossless-displayed" && selected==key &&
                 it->second.last>last && it->second.last-last<freq*2)) &&
            now>=display && now-display<freq*5/2 &&
            previous.at("ts").get<U>()<=epoch && epoch<previous.at("fpsValidUntil").get<U>();
        if(keep)hud=std::move(previous);
        previous=nullptr;
        return keep;
    }
};
inline U wall(U event,U qpc,U freq,U epoch,bool delayedHud=false){
    if(!event||event>qpc||qpc-event>=(delayedHud?2*freq:freq))return 0;
    const U age=static_cast<U>(std::ceil(ms(qpc-event,freq)));
    return epoch>age?epoch-age:0;
}
// Only compare the two clocks of the already selected output chain.
// A game submission is never an LS frame. Do not compare partial warm-up
// bursts, unrelated windows or a stale app sample with a fresh scanout.
inline bool useSubmitPeak(const Rate& display,const Rate& app,U f){
    return display.ready() && app.ready() && app.fps>display.fps && app.fps<=1000000 &&
        display.last-display.first>=f/2 && app.last-app.first>=f/2 &&
        app.intervals>=10 && (std::max)(app.last,display.last)-(std::min)(app.last,display.last)<=f/5 &&
        (std::max)(app.first,display.first)-(std::min)(app.first,display.first)<=f/5;
}
inline bool pairedInterval(const Tick& a,const Tick& b,U f){
    return a.submit && b.submit>a.submit && !a.fg && !b.fg && b.submit-a.submit<f;
}
struct HudLow { double fps=-1;size_t samples{},tail{};bool present{}; };
inline HudLow hudLow(const std::deque<Tick>& a,U f,bool allowPresent){
    HudLow result;
    if(a.size()<2)return result;
    // HUD only: include intervals whose END lies in (latest - 6s, latest],
    // including the whole hitch that straddles the left edge, as in the wave.
    // For sparse games take just enough older samples to keep a real 1% tail.
    // This must not change the control clock or DXGI recovery lifetime.
    constexpr size_t minIntervals=100;
    const U cutoff=delta(a.back().stamp,6*f);
    auto first=std::upper_bound(a.begin()+1,a.end(),cutoff,
        [](U stamp,const Tick& t){return stamp<t.stamp;})-1;
    if(a.size()>minIntervals){
        const auto floor=a.end()-1-minIntervals;
        if(first>floor && a.back().stamp-floor->stamp<=30*f)first=floor;
    }
    result.samples=size_t(a.end()-first)-1;
    if(result.samples<minIntervals)return result;
    result.present=allowPresent;
    for(auto it=first+1;result.present && it!=a.end();++it)
        result.present=pairedInterval(*(it-1),*it,f);
    // Preserve every hitch. Use the reciprocal of the slowest 1% mean
    // interval, not an average of instantaneous FPS or a percentile clamp.
    std::vector<U> intervals;intervals.reserve(result.samples);
    for(auto it=first+1;it!=a.end();++it)
        intervals.push_back(result.present?it->submit-(it-1)->submit:it->stamp-(it-1)->stamp);
    result.tail=(result.samples+99)/100;
    std::nth_element(intervals.begin(),intervals.begin()+result.tail,intervals.end(),std::greater<U>());
    U sum=0;for(size_t i=0;i<result.tail;++i)sum+=intervals[i];
    result.fps=round3(double(result.tail)*f/sum);
    return result;
}
inline Json packet(Target game,const std::string& name,const Series& series,const Rate& rate,
                   bool ls,U qpc,U freq,U epoch,bool delayedHud=false,Rate app={}){
    const bool peak=!delayedHud && app.last<=qpc && qpc-app.last<freq && useSubmitPeak(rate,app,freq);
    // A slower delivery cannot extend the freshness of either clock.
    const U at=wall(peak?(std::min)(app.last,rate.last):rate.last,qpc,freq,epoch,delayedHud);
    if(!game||!at||!rate.ready()||rate.fps>1000000||series.points.size()<4)return nullptr;
    constexpr U period=1000,ttl=2500;
    Json values=Json::array();std::string kinds;
    auto& a=series.points;
    // Exactly five seconds are visible. Keep one extra second offscreen
    // for smooth translation between deliveries, never resample the series.
    // Cap wire size (6 s at 240 Hz); overload drops oldest intervals only.
    constexpr size_t wireLimit=1440;
    const U cutoff=delta(a.back().stamp,6*freq);
    size_t start=a.size()>wireLimit?a.size()-wireLimit:1;
    while(start<a.size() && a[start].stamp<=cutoff)++start;
    // Use one clock across the entire strip. Never bridge dropped submits
    // or mix generated output with game PresentStartTime intervals.
    bool present=!ls;
    for(size_t i=start;present && i<a.size();++i)
        present=pairedInterval(a[i-1],a[i],freq);
    const auto low=hudLow(a,freq,present);

    for(size_t i=start;i<a.size();++i){
        const U interval=present?a[i].submit-a[i-1].submit:a[i].stamp-a[i-1].stamp;
        values.push_back(round3(ms(interval,freq)));
        kinds.push_back(a[i].fg?'G':'.');
    }
    const double latest=values.back().get<double>();
    Json result={{"ts",epoch},{"pid",game.pid},{"processCreated",std::to_string(game.birth)},{"game",name},
        {"fps",peak?app.fps:rate.fps},{"fpsObservedAt",at},{"fpsValidUntil",at+ttl},
        {"hudRateClock",peak?"submit":"display"},{"hudDisplayFps",rate.fps},
        {"lowSamples",low.samples},{"lowTail",low.tail},{"lowClock",low.present?"submit":"display"},{"fpsPollPeriodMs",period},
        {"fpsSource",ls?"pm-lossless-displayed":"pm-displayed"},{"fps1",low.fps},
        {"frametime",latest},{"frameTimeSource",present?"pm-present-start":"pm-display-change"},{"frameTimeTs",at},
        {"frameTimeValidUntil",at+ttl},{"frameTimePollPeriodMs",period},
        {"frameTimes",std::move(values)},
        {"gpu",nullptr},{"packagePower",-1}};
    // Keep the diagnostic snapshot inside its original budget at high Hz.
    // Four FG flags per hex digit, oldest first (low bit); no timing loss.
    if(present)result["displayIntervalMs"]=round3(ms(a.back().stamp-a[a.size()-2].stamp,freq));
    if(kinds.size()<=1024)result["frameKinds"]=std::move(kinds);
    else if(kinds.find('G')!=std::string::npos){
        std::string bits;bits.reserve((kinds.size()+3)/4);
        for(size_t i=0;i<kinds.size();i+=4){
            unsigned mask=0;
            for(unsigned j=0;j<4 && i+j<kinds.size();++j)if(kinds[i+j]=='G')mask|=1u<<j;
            bits.push_back("0123456789abcdef"[mask]);
        }
        result["frameKindBits"]=std::move(bits);
    }
    if(low.fps>0){
        result["fps1Source"]=ls?"pm-lossless-low":"pm-display-low";
        result["fps1ObservedAt"]=at;result["fps1ValidUntil"]=at+ttl;result["fps1PollPeriodMs"]=period;
    }
    return result;
}
// The display and application clocks keep their usual precedence unless an
// independently paired game Present proves loss in the DXGI recovery history.
// The gate never admits a second process, an untagged window or stale data.
inline const char* gameDxgiVeto(const Chain& c,const HudDxgi& input,const Rate& raw,
                               const Rate& display,const Rate& app,U now,U f){
    if(input.dropped)return "overflow";
    if(!raw.ready() || raw.intervals<10 || raw.last<raw.first || raw.last-raw.first<f/2 ||
       raw.last>now || now-raw.last>=f)return "warmup-or-stale";
    if(!c.matchedAt || c.matchedAt>now || now-c.matchedAt>=f)return "window-unconfirmed";
    if(!c.pending.stamp || c.pending.stamp>now || now-c.pending.stamp>=f)return "display-unconfirmed";
    if(!input.matchedLoss || input.matchedLoss>raw.last || raw.last-input.matchedLoss>=30*f)
        return "no-matched-loss";
    if(c.typedAt && delta(raw.last,c.typedAt)<f)return "typed-output";
    if(delta(c.last,raw.last)>f/5 || (display.ready() && delta(display.last,raw.last)>f/5))
        return "behind-output";
    // A tie at HUD precision stays on the continuous clock, so a clean
    // second cannot bring back a corrupted LOW or waveform. The 30s source
    // recovery lease is independent of the shorter HUD statistic.
    if((display.ready() && std::round(display.fps)>std::round(raw.fps)) ||
       (useSubmitPeak(display,app,f) && std::round(app.fps)>std::round(raw.fps)))return "higher-rate";
    return nullptr;
}
inline Json gameSubmissionPacket(Target game,const std::string& name,const HudDxgi& input,
                                 const Rate& raw,const Rate& display,U now,U f,U epoch){
    Json out=packet(game,name,input.history,raw,false,now,f,epoch);
    if(!out.is_object())return nullptr;
    out["fpsSource"]="pm-game-presented";
    out["frameTimeSource"]="pm-game-present";
    out["hudRateClock"]="game-dxgi";
    out["hudDisplayFps"]=display.ready()?Json(display.fps):Json(nullptr);
    out["lowClock"]="game-dxgi";
    if(out.contains("fps1Source"))out["fps1Source"]="pm-game-low";
    return out;
}
inline Json lsSubmissionPacket(Target game,const std::string& name,const HudDxgi& input,
                              const Rate& raw,const Rate& display,U now,U f,U epoch){
    // DXGI stops precede PM's deferred display correlation. A newer
    // full submission window must not wait for the scanout queue to catch up.
    if(!raw.ready() || raw.intervals<10 || raw.last<raw.first || raw.last-raw.first<f/2 ||
       raw.fps>1000000 || (display.ready() && (raw.fps<=display.fps ||
       (display.last>raw.last && display.last-raw.last>f/5))))return nullptr;
    Json out=packet(game,name,input.history,raw,true,now,f,epoch,true);
    if(!out.is_object())return nullptr;
    out["fpsSource"]="pm-lossless-presented";
    out["frameTimeSource"]="pm-ls-present";
    out["hudRateClock"]="ls-dxgi";
    out["hudDisplayFps"]=display.ready()?Json(display.fps):Json(nullptr);
    out["lowClock"]="ls-dxgi";
    return out;
}
inline Json submitPacket(Target target,const std::string& name,const Rate& rate,U now,U f,U epoch){
    const U at=wall(rate.last,now,f,epoch);
    if(!target||!at||!rate.ready())return nullptr;
    return {{"ts",epoch},{"pid",target.pid},{"processCreated",std::to_string(target.birth)},
        {"game",name},{"fps",rate.fps},{"fpsSource","pm-kernel-submit"},
        {"fpsObservedAt",at},{"fpsValidUntil",at+2500},{"fpsPollPeriodMs",1000},
        {"fps1",-1},{"gpu",nullptr},{"packagePower",-1}};
}
inline Json gameControl(Target game,const std::string& name,const Rate& app,bool ls,U qpc,U f,U epoch){
    const U at=wall(app.last,qpc,f,epoch);
    if(!game||!at||!app.ready()||app.intervals<10||app.last-app.first<f/2||app.fps>1000000)return nullptr;
    return {{"source","pm-game-app"},{"fps",app.fps},{"frameCount",app.intervals},{"losslessActive",ls},
        {"fps1",app.low>0&&app.low<=app.fps?Json(app.low):Json(nullptr)},
        {"pid",game.pid},{"processCreated",std::to_string(game.birth)},{"game",name},
        {"observedAt",at},{"validUntil",at+2500},{"pollPeriodMs",1000}};
}
}
