param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
$runtime = Get-Content -Raw (Join-Path $repo 'native/steam_original_recovery_runtime.h')
function Extract([string]$Start) {
    $body = [regex]::Match($runtime, '(?ms)^' + [regex]::Escape($Start) + '.*?^};?')
    if (!$body.Success) { throw "Production body missing: $Start" }
    $body.Value
}
$source = @'
#define NOMINMAX
#include <windows.h>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <future>
#include <functional>
#include <iostream>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include "steam_original_recovery_policy.h"
using namespace std::chrono_literals;
enum class PowerLifecycle { Ready, Suspended };
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static std::atomic<unsigned long long> g_sleepRecoveryAutoConfigEpoch{5},g_gameRulesEpoch{9};
static unsigned long long currentPowerGeneration(){return 7;}
static bool sharedSleepWakeClassified(unsigned long long){return false;}
namespace ymcc::steamgamefacts {
struct SteamLogSourceView { struct {std::uint64_t sourceRevision;} observation; bool exactRemoval=false; };
using StartupRemovalWatch=std::function<bool(const SteamLogSourceView&)>;
}
namespace SteamOriginalRecovery {
using Trigger=ymcc::steamOriginal::Trigger;
using Scope=ymcc::steamOriginal::Scope;
struct StartupFreshWait{};
struct StartupCommandWait{};
@@PENDING@@
@@GAP@@
struct Control {
    std::mutex mx;
    std::condition_variable cv;
    bool stop=false;
    std::deque<Pending> pending;
    std::optional<StartupLogGap> startupLogGap;
    std::shared_ptr<const ymcc::steamgamefacts::SteamLogSourceView> gameLogNotice;
    unsigned long long sequence=10,capacityDeferredWake=0,latestPower=0,observationSequence=0;
    std::atomic<bool> enabled{true},ownsRunning{false};
    std::shared_ptr<StartupCommandWait> startupCommandWait;
    std::shared_ptr<void> observationEvent;
};
struct CommandRetirement{};
static std::shared_ptr<Control> active;
static auto current(){return active;}
static bool startupCommandNotifiedLocked(const std::shared_ptr<Control>&){return false;}
static bool takeReadyStartupCommand(const std::shared_ptr<Control>&,Pending&){return false;}
static void cancelStartupFreshLocked(const std::shared_ptr<Control>&,CommandRetirement&){}
static std::atomic<unsigned> probeReads{0};
static bool probeSeesRemoval=false;
static std::shared_ptr<const ymcc::steamgamefacts::SteamLogSourceView> readStartupRemovalSource(const Scope& scope){
    ++probeReads;
    return std::make_shared<const ymcc::steamgamefacts::SteamLogSourceView>(ymcc::steamgamefacts::SteamLogSourceView{{42},scope.game.pid==6244&&probeSeesRemoval});
}
@@TAKE@@
}
@@NOTICE@@
static void notice(std::uint64_t revision,bool exactRemoval=false){
    using View=ymcc::steamgamefacts::SteamLogSourceView;
    steamOriginalRecoveryGameLogChanged(std::make_shared<const View>(View{{revision},exactRemoval}));
}
using namespace SteamOriginalRecovery;
static void check(bool ok,const char* what){if(!ok)throw std::runtime_error(what);}
static auto openGap(bool expire=false){
    active=std::make_shared<Control>();
    Scope scope{};scope.game.pid=6244;scope.rulesEpoch=9;
    active->startupLogGap=StartupLogGap{scope,10,20,GetTickCount64()-(expire?15000:0),5,7};
    return active;
}
static void stop(const std::shared_ptr<Control>& c){
    {std::lock_guard lock(c->mx);c->stop=true;}c->cv.notify_all();
}
static void checkParkedThenStop(const std::shared_ptr<Control>& c){
    auto read=std::async(std::launch::async,[c]{Pending p{Trigger::Startup};return takeNext(c,p);});
    const bool parked=read.wait_for(35ms)==std::future_status::timeout;
    stop(c);
    check(!read.get()&&parked,"unexpected retry");
}
int main(){
    try {
        auto c=openGap();notice(20);checkParkedThenStop(c);
        c=openGap();
        c->startupLogGap->awaitRemoval=[](const auto& source){return source.exactRemoval;};
        auto read=std::async(std::launch::async,[c]{Pending p{Trigger::Startup};check(takeNext(c,p),"retry not dequeued");return p;});
        const bool parked=read.wait_for(35ms)==std::future_status::timeout;
        notice(21);
        const bool parkedAfterUnrelated=read.wait_for(35ms)==std::future_status::timeout;
        notice(21,true);
        const bool parkedAfterOutOfOrder=read.wait_for(35ms)==std::future_status::timeout;
        notice(22,true);
        if(read.wait_for(1500ms)!=std::future_status::ready)stop(c);
        const auto next=read.get();
        check(parked&&parkedAfterUnrelated&&parkedAfterOutOfOrder&&next.kind==Trigger::Startup&&next.sequence==11&&next.startupLogRetryScope&&next.startupLogRetryHold&&
              next.startupLogRetryScope->game.pid==6244,"retry did not carry original scope");
        notice(23,true);checkParkedThenStop(c);
        c=openGap();c->startupLogGap->openedAt=GetTickCount64()-3000;
        c->startupLogGap->awaitRemoval=[](const auto& source){return source.exactRemoval;};
        probeSeesRemoval=true;probeReads=0;
        Pending recovered{Trigger::Wake};
        check(takeNext(c,recovered)&&probeReads==1&&recovered.startupLogRetryHold,"missing directory notification did not get one exact read");
        checkParkedThenStop(c);
        c=openGap();c->startupLogGap->openedAt=GetTickCount64()-3000;
        c->startupLogGap->awaitRemoval=[](const auto& source){return source.exactRemoval;};
        probeSeesRemoval=false;probeReads=0;
        checkParkedThenStop(c);
        check(probeReads==1,"missing exact removal must not trigger or repeat the read");
        c=openGap();notice(21);
        Pending fallback{Trigger::Wake};check(takeNext(c,fallback)&&fallback.startupLogRetryScope&&!fallback.startupLogRetryHold,"legacy unbound retry changed");
        c=openGap();++c->sequence;notice(21);checkParkedThenStop(c);
        c=openGap(true);notice(21);checkParkedThenStop(c);
        c=openGap();g_powerLifecycle=PowerLifecycle::Suspended;notice(21);checkParkedThenStop(c);
        g_powerLifecycle=PowerLifecycle::Ready;
        c=openGap();c->ownsRunning=true;notice(21);checkParkedThenStop(c);
        c=openGap();c->pending.push_back(Pending{Trigger::Wake,7,11});notice(21);
        Pending queued{Trigger::Startup};check(takeNext(c,queued)&&queued.kind==Trigger::Wake,"FIFO overtaken");
        std::cout<<"STARTUP_LOG_RETRY_OK: same-revision, unrelated-write, exact-removal, bounded-source-read, no-repeat, unbound, superseded, expired, suspended, already-running, FIFO\n";
        return 0;
    }catch(const std::exception& error){std::cerr<<error.what()<<'\n';return 1;}
}
'@
$source = $source.Replace('@@PENDING@@',(Extract 'struct Pending {')).Replace('@@GAP@@',(Extract 'struct StartupLogGap {')).Replace('@@TAKE@@',(Extract 'static bool takeNext(')).Replace('@@NOTICE@@',(Extract 'static void steamOriginalRecoveryGameLogChanged('))
$outDir = [IO.Directory]::CreateDirectory($Out).FullName
$cpp = Join-Path $outDir 'startup-log-retry.cpp'
$exe = Join-Path $outDir 'startup-log-retry.exe'
[IO.File]::WriteAllText($cpp, $source)
$vcvars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
$command = 'call "{0}" >nul && cl /nologo /std:c++20 /EHsc /MT /utf-8 /I"{1}\native" "{2}" /Fo"{3}\startup-log-retry.obj" /Fe"{4}"' -f $vcvars,$repo,$cpp,$outDir,$exe
& cmd.exe /d /c $command
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $exe
exit $LASTEXITCODE
