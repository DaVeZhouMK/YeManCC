// The runner projects the complete Native ingress body. All external effects
// are counters; the shared coordinator's sticky registration is real.
#include <windows.h>
#include <atomic>
#include <cstring>
#include <functional>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <thread>
#include "sleep_power_revocation.h"

using ymcc::sleeppower::SharedPowerV1;
using NetworkAccelerationWakeCancellation=ymcc::sleeppower::RevocationMirrors::Registration;
static ymcc::sleeppower::RevocationMirrors registry;
static SharedPowerV1 live;
static bool registrationUnavailable=false;
static int readSharedSystemPower(SharedPowerV1* out,std::uint32_t size){if(size!=sizeof(live))return 0;*out=live;return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& out){return ymcc::sleeppower::capturePower(readSharedSystemPower,out);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& power){return ymcc::sleeppower::powerCurrent(readSharedSystemPower,power);}
static NetworkAccelerationWakeCancellation observeSharedPowerRevocation(const SharedPowerV1& p){
    return registrationUnavailable?NetworkAccelerationWakeCancellation{}:registry.observe(readSharedSystemPower,p);
}
static std::atomic<bool> g_exitRequested{},g_poolCancel{};
static struct {bool isolated=false;} g_aiFanMockSession;
static constexpr DWORD callerPid=41;
static DWORD windowPid(HWND,LPDWORD pid){*pid=callerPid;return callerPid;}
#define GetWindowThreadProcessId windowPid
enum class Stage {None,Queue,Peer,Claim,FinalPeer,Metadata,AfterStart};
static Stage stage;
static unsigned peerChecks,launches,shows,focuses,networks;
static bool inLaunch;
namespace ymcc {
namespace steamcommand {
enum class Disposition{Revoked,Submitted,Failed,Busy};
struct DispatchResult{Disposition disposition;DispatchResult typed()const{return *this;}};
enum class Plan{Single};enum class Effect{Focus};
struct Target{DWORD pid;std::uint64_t created;std::wstring root;};
struct Scope{Scope(const Target&,Plan,bool){} explicit operator bool()const{return true;} Disposition failure()const{return Disposition::Failed;}};
struct Dispatch{explicit Dispatch(Effect){} explicit operator bool()const{return true;} void complete(bool)const{}};
}
namespace steaminfo {
struct Identity{int presence=1;steamcommand::Target session{12,13,L"fixture"};};
struct StartupWindowSource{template<class I,class Now,class Claim>static bool focus(const I&,int,Now now,Claim claim){
    if(!claim()||!now())return false;++focuses;return true;
}};
}
namespace steamui {
enum class ClientCommand{Home};
template<class Now,class Claim,class Id> static steamcommand::DispatchResult dispatchClientCommand(const steamcommand::Target&,ClientCommand,bool,Now now,Claim claim,Id){
    using D=steamcommand::Disposition;if(!claim()||!now())return {D::Revoked};++shows;return {D::Submitted};
}
}
namespace rtsslogon {struct Clock{};static Clock sample(){return {};} static bool continuous(Clock,Clock){return true;}}
namespace networklogon {struct MemoryHandle{HANDLE value;explicit MemoryHandle(HANDLE h):value(h){}};}
namespace homenetwork {
struct Rendezvous{void prepare(){}bool requested(HANDLE,HANDLE,ULONGLONG)const{return true;}};
template<class Now> static HANDLE startBootBat(const std::wstring&,Rendezvous&,Now now){
    inLaunch=true;const bool ok=now();inLaunch=false;if(!ok)return nullptr;
    ++launches;if(stage==Stage::AfterStart)registry.revoke();return reinterpret_cast<HANDLE>(1);
}
}
namespace steamaction {
enum class Command:std::uint32_t{HomeStart=2,HomeShow,HomeFocus};
static constexpr std::uint32_t homeProtocol=2;
struct Request{std::uint32_t version,command;DWORD callerPid,targetPid;std::uint64_t targetBirth,powerGeneration,powerSequence,powerSerial;ULONGLONG deadline;};
static bool valid(const Request& r,ULONGLONG tick){return tick<r.deadline;}
static constexpr int bindHomeRuntime=0;
static steamcommand::Disposition result;
template<class Submit,class Dispatch,class Now,class Read>
static LRESULT serveTyped(HWND,HWND,const COPYDATASTRUCT* data,Submit,Dispatch dispatch,Now now,Read,int,
        const std::shared_ptr<const NetworkAccelerationWakeCancellation>& power){
    if(!power||power->cancelled())throw std::runtime_error("missing shared permit for producer wait");
    if(stage==Stage::Queue)registry.revoke();
    if(stage==Stage::Metadata)++live.publicationRevision;
    using D=steamcommand::Disposition;
    if(!now()){result=D::Revoked;return TRUE;}
    std::function<bool()> peer=[&]{
        if(!now())return false;
        if((stage==Stage::Peer&&peerChecks==0)||(stage==Stage::FinalPeer&&inLaunch))registry.revoke();
        ++peerChecks;return true;
    };
    std::function<bool()> claim=[&]{if(!now())return false;if(stage==Stage::Claim)registry.revoke();return true;};
    result=dispatch(*static_cast<const Request*>(data->lpData),peer,claim).disposition;return TRUE;
}
}
}
static struct {
    auto identitySnapshot(){return std::make_shared<const ymcc::steaminfo::Identity>();}
    bool sameIdentityEpoch(const std::shared_ptr<const ymcc::steaminfo::Identity>& p){return static_cast<bool>(p);}
    int identityReadView(){return 0;}int sourceRead(){return 0;}
} g_steamSettingsObserver;
static constexpr int submitSteamActionToPool=0;
static const std::wstring POWER_CONTROL_DIR=L"memory-only";
static void submitHomeBootNetwork(const SharedPowerV1&,const NetworkAccelerationWakeCancellation&,const std::function<bool()>&,ULONGLONG){++networks;}
#include "gaming_home_sticky_power_projection.inc"

namespace ymcc::steamaction {
static constexpr ULONGLONG requestBudgetMs=5000;
static HANDLE waitEntered;
static DWORD observedWait(DWORD count,const HANDLE* handles,BOOL all,DWORD timeout){
    if(waitEntered)SetEvent(waitEntered);
    return WaitForMultipleObjects(count,handles,all,timeout);
}
#define WaitForMultipleObjects observedWait
#include "gaming_home_ready_wait_projection.inc"
#undef WaitForMultipleObjects
}

int main(){
    using C=ymcc::steamaction::Command;using D=ymcc::steamcommand::Disposition;
    unsigned checks=0;
    const auto run=[&](C command,Stage at,bool unavailable=false){
        stage=at;registrationUnavailable=unavailable;peerChecks=launches=shows=focuses=networks=0;
        live={};live.generation=5;live.suspendSerial=6;live.observedNotificationSequence=7;live.publicationRevision=8;
        live.flags=ymcc::sleeppower::kKnown|ymcc::sleeppower::kHardwareAllowed;
        ymcc::steamaction::Request r{2,static_cast<std::uint32_t>(command),callerPid,command==C::HomeStart?0u:12u,
            command==C::HomeStart?0u:13u,5,7,6,GetTickCount64()+60000};
        COPYDATASTRUCT data{0,sizeof(r),&r};ymcc::steamaction::result=D::Failed;
        return serveHomeSteamAction(nullptr,nullptr,&data)!=FALSE;
    };
    const auto check=[&](bool ok,const char* name){++checks;if(!ok)throw std::runtime_error(name);};
    try{
        for(const auto command:{C::HomeStart,C::HomeShow,C::HomeFocus}){
            for(const auto point:{Stage::Queue,Stage::Peer,Stage::Claim}){
                check(run(command,point)&&launches+shows+focuses+networks==0,"revocation with unchanged Ready allowed a stale Home effect");
            }
            check(!run(command,Stage::None,true)&&launches+shows+focuses+networks==0,"missing original power registration did not fail closed");
            check(run(command,Stage::None)&&launches+shows+focuses==1,"fresh Home action did not submit exactly once");
            check(run(command,Stage::Metadata)&&launches+shows+focuses==1&&!networks,"metadata blocked Home effect or wrongly authorized the optional network action");
        }
        check(run(C::HomeStart,Stage::FinalPeer)&&!launches&&!networks&&ymcc::steamaction::result==D::Revoked,
            "last blocking peer check allowed a revoked BAT launch");
        check(run(C::HomeStart,Stage::AfterStart)&&launches==1&&!networks&&ymcc::steamaction::result==D::Submitted,
            "revocation after launch did not preserve submitted receipt while blocking network");
        check(run(C::HomeStart,Stage::None)&&launches==1&&networks==1,"live HomeStart lost the existing optional network dispatch");
        struct Event {
            HANDLE value=CreateEventW(nullptr,TRUE,FALSE,nullptr);
            ~Event(){if(value)CloseHandle(value);}
        } ready,entered,finished;
        check(ready.value&&entered.value&&finished.value,"fixture event creation failed");
        using ymcc::steamaction::waitForHomePeerReady;
        auto permit=observeSharedPowerRevocation(live);
        check(!permit.cancelled(),"fixture registration unavailable");
        SetEvent(ready.value);
        check(waitForHomePeerReady(ready.value,permit,GetTickCount64()+1000),"live peer Ready did not pass");
        check(!waitForHomePeerReady(ready.value,permit,GetTickCount64()),"expired request accepted Ready");
        check(!waitForHomePeerReady(ready.value,{},GetTickCount64()+1000),"missing permit accepted Ready");
        registry.revoke();
        check(!waitForHomePeerReady(ready.value,permit,GetTickCount64()+1000),"Ready won over existing cancellation");
        ResetEvent(ready.value);
        permit=observeSharedPowerRevocation(live);
        check(!waitForHomePeerReady(ready.value,permit,GetTickCount64()+20),"unsignaled Ready bypassed the deadline");
        ymcc::steamaction::waitEntered=entered.value;
        bool accepted=true;
        std::thread worker([&]{accepted=waitForHomePeerReady(ready.value,permit,GetTickCount64()+4500);SetEvent(finished.value);});
        const bool observed=WaitForSingleObject(entered.value,2000)==WAIT_OBJECT_0;
        registry.revoke();
        const bool woke=WaitForSingleObject(finished.value,2000)==WAIT_OBJECT_0;
        const bool peerStillWaiting=WaitForSingleObject(ready.value,0)==WAIT_TIMEOUT;
        SetEvent(ready.value); // Release even the Ready-only negative control.
        worker.join();
        ymcc::steamaction::waitEntered=nullptr;
        check(observed&&woke&&peerStillWaiting&&!accepted,"revocation did not wake the blocked worker before peer Ready");
        std::cout<<"PASS "<<checks<<" checks\n";
    }catch(const std::exception& e){std::cerr<<"FAIL: "<<e.what()<<'\n';return 1;}
}
