#define NOMINMAX
#include "monitor_pm_analysis.h"
#include "presentmon/PresentMonTraceSession.hpp"
#include <atomic>
#include <thread>

namespace ymcc::pm {
namespace {
U clockNow() { LARGE_INTEGER v{};QueryPerformanceCounter(&v);return v.QuadPart; }
bool live(Target t,bool foreground,bool identityOnly=false){
    const auto hwnd=reinterpret_cast<HWND>(t.hwnd);
    DWORD pid=0;
    if(!t||!GetWindowThreadProcessId(hwnd,&pid)||pid!=t.pid||
       (!identityOnly&&(IsIconic(hwnd)||!IsWindowVisible(hwnd)))||(foreground&&GetForegroundWindow()!=hwnd))return false;
    const auto process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,t.pid);
    if(!process)return false;
    FILETIME c{},e{},k{},u{};
    const bool ok=GetProcessTimes(process,&c,&e,&k,&u)&&
        ((U(c.dwHighDateTime)<<32)|c.dwLowDateTime)==t.birth&&WaitForSingleObject(process,0)==WAIT_TIMEOUT;
    CloseHandle(process);
    return ok;
}
}
struct Reader::Impl {
    detail::HudDxgi hudDxgi;
    detail::KernelSubmits kernel;
    PMTraceConsumer consumer{4096};
    PMTraceSession trace;
    std::thread worker;
    std::atomic<ULONG> terminal{ERROR_IO_PENDING};
    std::vector<std::shared_ptr<PresentEvent>> events;
    std::vector<ProcessEvent> processes;
    detail::Track game,output;
    detail::HudContinuity continuity;
    detail::FocusLease focus;
    U frequency{},losses{},started{},lastSample{};
    bool detailed{};
    ULONG flushCode{ERROR_IO_PENDING};
    ~Impl(){
        trace.Stop(); // Only our own session handle. Never stop a named trace on conflict.
        if(worker.joinable())worker.join();
    }
    ULONG start(Target g,Target ls,bool log) {
        LARGE_INTEGER f{};
        if(!QueryPerformanceFrequency(&f)||f.QuadPart<=0)return ERROR_INVALID_DATA;
        frequency=f.QuadPart;detailed=log;
        consumer.mTrackDisplay=true;consumer.mTrackFrameType=true;
        consumer.mTrackGPU=log;consumer.mTrackInput=false;
        consumer.mFilteredProcessIds=true;
        // A missing stop/flip marker must not hold the whole completed ring
        // behind a one-second deferral. No synthetic frame types on timeout.
        consumer.mDeferralTimeLimit=frequency/5;
        consumer.mHudContext=&hudDxgi;
        consumer.mHudDxgi=&detail::HudDxgi::observe;
        consumer.mKernelTarget=g.pid;consumer.mKernelContext=&kernel;
        consumer.mKernelEnd=&detail::KernelSubmits::observe;
        consumer.AddTrackedProcessForFiltering(g.pid);
        if(ls)consumer.AddTrackedProcessForFiltering(ls.pid);
        trace.mPMConsumer=&consumer;
        const auto name=L"YeManCC.PresentMon."+std::to_wstring(GetCurrentProcessId());
        const auto err=trace.Start(nullptr,name.c_str());
        if(err!=ERROR_SUCCESS)return err;
        if(trace.mTimestampType!=PMTraceSession::TIMESTAMP_TYPE_QPC ||
           U(trace.mTimestampFrequency.QuadPart)!=frequency)return ERROR_INVALID_DATA;
        started=clockNow();game.bind(g,started);output.bind(ls,started);
        worker=std::thread([this,handle=trace.mTraceHandle]() mutable {
            ULONG status=ERROR_INVALID_DATA;
            try {status=ProcessTrace(&handle,1,nullptr,nullptr);}catch(...){}
            terminal.store(status ? status : ERROR_BROKEN_PIPE,std::memory_order_release);
        });
        return ERROR_SUCCESS;
    }
    void rebindOutput(Target ls) {
        if(ls==output.target)return;
        if(output.target)consumer.RemoveTrackedProcessForFiltering(output.target.pid);
        if(ls)consumer.AddTrackedProcessForFiltering(ls.pid);
        output.bind(ls,clockNow());
        continuity={};
    }
    Result collect(const std::string& name,U epoch,double cap,bool controlRequested,bool hudRequested){
        Result r;
        const auto done=terminal.load(std::memory_order_acquire);
        if(done!=ERROR_IO_PENDING){r.error=done;r.status="trace-exited";return r;}
        // One existing DXGI observer. LS owns the entire route while active;
        // diagnostics/control alone do not create a game submit stream.
        const bool lsActive=bool(output.target);
        const auto& track=lsActive?output:game;
        const auto hudPid=hudRequested?track.target.pid:0u;
        if(consumer.mHudPid.load(std::memory_order_relaxed)!=hudPid){
            hudDxgi.retarget(clockNow());
            consumer.mHudPid.store(hudPid,std::memory_order_relaxed);
        }
        processes.clear();
        consumer.DequeueProcessEvents(processes);
        consumer.DequeuePresentEvents(events);
        kernel.drain();
        hudDxgi.drain();
        const U now=clockNow();
        EtwStatus stats{};
        if(!trace.QueryEtwStatus(&stats)){r.error=ERROR_READ_FAULT;r.status="trace-query-failed";return r;}
        const U lost=U(stats.mEtwEventsLost)+stats.mEtwBuffersLost+stats.mNumOverflowedPresents;
        const bool discontinuity=lost!=losses || now<lastSample || (lastSample&&now-lastSample>=frequency*5);
        lastSample=now;losses=lost;
        if(discontinuity){
            game.bind(game.target,now);output.bind(output.target,now);
        }
        for(const auto& p:processes){
            if(p.ProcessId==game.target.pid && p.QpcTime>game.after)game.bind(game.target,now);
            if(p.ProcessId==output.target.pid && p.QpcTime>output.after)output.bind(output.target,now);
        }
        U received=0,newest=0,wrongWindow=0,missingWindow=0,failed=0,tooOld=0,lsRejected=0;
        U lostPresents=0,failedPresents=0,zeroChain=0,other=0,displayed=0,seenKernel=0;
        for(const auto& p:events){
            if(!p)continue;
            if(p->ProcessId==game.target.pid){
                if(detailed){
                    ++received;
                    lostPresents+=p->IsLost;
                    zeroChain+=!p->SwapChainAddress;other+=p->Runtime==Runtime::Other;
                    displayed+=!p->Displayed.empty();seenKernel+=p->SeenDxgkPresent;
                    newest=(std::max)(newest,U(p->PresentStartTime));
                    const U window=detail::presentWindow(*p);
                    missingWindow+=!window;
                    wrongWindow+=window && window!=game.target.hwnd;
                    failed+=p->IsLost || p->PresentFailed;
                    tooOld+=detail::delta(now,p->PresentStartTime)>=2*frequency;
                }
                failedPresents+=p->PresentFailed;
                game.consume(*p,now,frequency,detailed);
            }
            else if(output.target && p->ProcessId==output.target.pid){
                if(!output.consumeOutput(*p,now,frequency))++lsRejected;
            }
        }
        events.clear();
        U gameId=0,lsId=0;bool multi=false,lsMulti=false;
        auto* g=game.choose(now,frequency,gameId,multi);
        auto* s=output.choose(now,frequency,lsId,lsMulti);
        const auto gRate=g?g->displays.rate(now,frequency,false):detail::Rate{};
        const auto lsRate=s?s->displays.rate(now,frequency,false):detail::Rate{};
        const auto submission=kernel.sample(game.target,game.after,now,frequency);
        const bool scaled=lsRate.ready();
        // Source is selected by verified output lifetime, never by whichever
        // rate happened to be ready at this instant. A 50->100->50 jump
        // during LS warm-up is not a change in the output frame rate.
        const auto* hud=lsActive?s:g;
        const auto& selected=lsActive?lsRate:gRate;
        const auto appRate=g && (hudRequested || detailed) ? g->app.rate(now,frequency,false) : detail::Rate{};
        U hudId=lsActive?lsId:gameId;
        bool hudAmbiguous=lsActive?lsMulti:multi;
        bool delayed=false,lsPresented=false;
        const auto* history=hud?&hud->displays:nullptr;
        auto rate=selected;
        if(hudRequested && !rate.ready() && !discontinuity && (lsActive || !failedPresents)){
            if(const auto* late=track.delayedHud(now,frequency,hudId,hudAmbiguous)){
                history=&late->displays;
                rate=history->rate(history->points.back().stamp,frequency,false);
                delayed=rate.ready();
            }
        }
        const auto raw=hudRequested && !discontinuity ?
            hudDxgi.sample(track,hudId,hudAmbiguous,now,frequency,!lsActive) : detail::Rate{};
        const char* gameVeto=!hudRequested?"hud-off":lsActive?"ls-active":discontinuity?"event-loss":
            hudAmbiguous?"ambiguous":!g?"no-live-chain":failedPresents?"present-failed":
            detail::gameDxgiVeto(*g,hudDxgi,raw,rate,appRate,now,frequency);
        bool gamePresented=false;
        if(lsActive && raw.ready()){
            r.hud=detail::lsSubmissionPacket(game.target,name,hudDxgi,raw,rate,now,frequency,epoch);
            lsPresented=r.hud.is_object();
            if(lsPresented)delayed=now-raw.last>=frequency;
        }else if(!gameVeto){
            r.hud=detail::gameSubmissionPacket(game.target,name,hudDxgi,raw,rate,now,frequency,epoch);
            gamePresented=r.hud.is_object();
            if(gamePresented)delayed=false;
        }
        if(!lsPresented && !gamePresented && hudRequested && history && rate.ready())
            r.hud=detail::packet(game.target,name,*history,rate,lsActive,now,frequency,epoch,delayed,
                lsActive||delayed?detail::Rate{}:appRate);
        const bool held=continuity.update(r.hud,track,hudId,now,frequency,epoch,
            hudRequested && !discontinuity && !hudAmbiguous && !lsPresented && !gamePresented);
        const bool fallback=!lsActive&&!gamePresented&&!discontinuity&&!multi&&!held&&!delayed&&!hudAmbiguous&&!gRate.ready()&&
            !failedPresents && submission.ready();
        if(hudRequested&&fallback)
            r.hud=detail::submitPacket(game.target,name,submission,now,frequency,epoch);
        if(controlRequested&&g&&(gRate.ready()||scaled)){
            // Separate estimate from the game application only; no LS, generated
            // frames, display carry-over, or measured busy time can substitute.
            const auto app=g->app.rate(now,frequency);
            r.control=detail::gameControl(game.target,name,app,lsActive,now,frequency,epoch);
        }
        r.status=discontinuity?"event-loss":gamePresented?"game-presented":lsPresented?"ls-presented":delayed?(lsActive?"ls-display-late":"game-display-late"):scaled?"ls-output":
                 lsActive?(lsMulti?"ls-ambiguous":held?"ls-held":"ls-warmup"):gRate.ready()?"game-display":
                 fallback?"kernel-submit":multi?"ambiguous-chain":g?"display-warmup":"no-target-events";
        r.starting=!r.hud.is_object()&&!multi&&now>=started&&now-started<frequency/5;
        if(detailed){
            r.evidence={{"version","2.6.1"},{"state",r.status},{"gamePid",game.target.pid},
                {"birth",std::to_string(game.target.birth)},{"bindingQpc",std::to_string(game.after)},
                {"sampleQpc",std::to_string(now)},{"qpcHz",frequency},
                {"kernelEvents",kernel.batch.size()},{"kernelMatched",kernel.matched},
                {"kernelForeign",kernel.foreign},{"kernelNoWindow",kernel.untagged},
                {"kernelOverflow",kernel.dropped},{"kernelConflict",now<kernel.conflictUntil},
                {"kernelSubmitFps",submission.ready()?Json(submission.fps):Json(nullptr)},
                {"isLost",lostPresents},{"presentFailed",failedPresents},{"zeroChain",zeroChain},
                {"runtimeOther",other},{"hasDisplayPoints",displayed},{"seenDxgkPresent",seenKernel},
                {"flushCode",flushCode},{"gameEvents",received},{"windowMismatch",wrongWindow},
                {"gameWindowMatched",received-wrongWindow-missingWindow},{"gameWindowMissing",missingWindow},
                {"failedOrLost",failed},{"tooOld",tooOld},
                {"newestSubmitAgeMs",newest&&now>=newest?Json(detail::round3(detail::ms(now-newest,frequency))):Json(nullptr)},
                {"hudLate",delayed},{"hudHeld",held},{"hudAgeMs",r.hud.is_object()?Json(epoch-r.hud.at("fpsObservedAt").get<U>()):Json(nullptr)},
                {"displayAgeMs",selected.ready()?Json(detail::round3(detail::ms(now-selected.last,frequency))):Json(nullptr)},
                {"gameChain",std::to_string(gameId)},{"lsChain",std::to_string(lsId)},
                {"lsAgeMs",s&&!s->displays.points.empty()?Json(detail::round3(detail::ms(detail::delta(now,s->displays.points.back().stamp),frequency))):Json(nullptr)},
                {"lsDxgiFps",lsActive && raw.ready()?Json(raw.fps):Json(nullptr)},
                {"lsDxgiAccepted",lsActive?hudDxgi.accepted:0},{"lsDxgiForeign",lsActive?hudDxgi.foreign:0},
                {"gameDxgiFps",!lsActive && raw.ready()?Json(raw.fps):Json(nullptr)},
                {"gameDxgiAccepted",!lsActive?hudDxgi.accepted:0},{"gameDxgiForeign",!lsActive?hudDxgi.foreign:0},
                {"gameDxgiMatchedLossQpc",std::to_string(!lsActive && !discontinuity && hudId?hudDxgi.matchedLoss:0)},
                {"gameDxgiStatus",gameVeto?gameVeto:gamePresented?"selected":"invalid-packet"},
                {"lsRejectedPresents",lsRejected},{"lsPoints",s?s->displays.points.size():0},{"lsWindow",lsActive},{"lsAmbiguous",lsMulti},{"lost",lost},
                {"displayFps",gRate.ready()?Json(gRate.fps):Json(nullptr)},
                {"lsFps",scaled?Json(lsRate.fps):Json(nullptr)}};
            if(g){
                r.evidence["appFps"]=appRate.ready()?Json(appRate.fps):Json(nullptr);
                // Aggregate the latest closed second in event time, not an
                // incomplete wall-clock second sliced by ETW batch latency.
                // Do not mint new timestamps or vote on stale measurements.
                const U end=g->balance.last;
                const bool validEnd=end && end<=now && now-end<frequency;
                auto balance=g->balance.report(validEnd?end:now,cap,bool(output.target),discontinuity);
                balance["deliveryLagMs"]=validEnd?Json(detail::round3(detail::ms(now-end,frequency))):Json(nullptr);
                if(!validEnd || now-end>frequency/3)balance["hint"]="late-delivery";
                if(!gRate.ready()&&!scaled)balance["hint"]="no-confirmed-display";
                g->trend.observe(balance,frequency);
                r.evidence["gameBalance"]=std::move(balance);
            }
        }
        return r;
    }
};

Reader::Reader() noexcept=default;
Reader::~Reader()=default;
void Reader::reset() noexcept{impl_.reset();}
void Reader::flushPending() noexcept{
    if(!impl_ || !impl_->trace.mSessionHandle)return;
    // Private realtime session only. No lookup by name, no provider changes.
    struct Properties { EVENT_TRACE_PROPERTIES props; wchar_t logger[128]; wchar_t path[128]; };
    Properties buffer{};
    buffer.props.Wnode.BufferSize=sizeof(buffer);
    buffer.props.LoggerNameOffset=offsetof(Properties,logger);
    buffer.props.LogFileNameOffset=offsetof(Properties,path);
    impl_->flushCode=ControlTraceW(impl_->trace.mSessionHandle,nullptr,&buffer.props,EVENT_TRACE_CONTROL_FLUSH);
}
Result Reader::sample(Target game, Target ls,const std::string& name,U nowMs,bool detailed,
                      double cap,bool controlRequested,bool hudRequested) noexcept{
    auto fail=[&](const char* why,unsigned error){
        reset();lastError_=error;retryAt_=GetTickCount64()+15000;
        Result r;r.status=why;r.error=error;return r;
    };
    try {
        // Keep only this reader's private trace while the old process and
        // HWND still match. Never emit game/control samples in the background.
        auto pause=[&]() -> Result {
            Result r;
            const U tick=GetTickCount64();
            if(!impl_ || !hudRequested || impl_->detailed!=detailed ||
               !impl_->focus.permits(impl_->game.target,game,tick,live(impl_->game.target,false,true))){
                reset();return r;
            }
            impl_->focus.paused=true;
            r.status=game.pid?"focus-grace":"target-grace";
            if(detailed)r.evidence={{"state",r.status},{"gamePid",impl_->game.target.pid},
                {"birth",std::to_string(impl_->game.target.birth)},{"graceAgeMs",tick-impl_->focus.confirmed}};
            return r;
        };
        if(!game||name.empty()||!live(game,true))return pause();
        if(ls&&(ls.pid==game.pid||!live(ls,false)))ls={};
        if(impl_ && (impl_->game.target!=game || impl_->detailed!=detailed))reset();
        if(!impl_){
            if(GetTickCount64()<retryAt_){Result r;r.status="backoff";r.error=lastError_;return r;}
            impl_=std::make_unique<Impl>();
            if(auto e=impl_->start(game,ls,detailed))return fail("trace-start-failed",e);
        }
        if(impl_->focus.paused){
            // Fence queued background events, kernel marks and Busy history.
            // Reusing the trace must not reuse the previous control epoch.
            const U cutoff=clockNow();
            impl_->game.bind(game,cutoff);
            impl_->output.bind(impl_->output.target,cutoff);
            impl_->continuity={};
            impl_->focus.paused=false;
        }
        impl_->rebindOutput(ls);
        auto result=impl_->collect(name,nowMs,cap,controlRequested,hudRequested);
        if(result.error)return fail(result.status,result.error);
        if(!live(game,true))return pause();
        if(ls&&!live(ls,false)){reset();return {};}
        impl_->focus.confirm(GetTickCount64());
        return result;
    }catch(...){return fail("trace-exception",ERROR_INVALID_DATA);}
}
}
