#include "../native/network_acceleration_logon_runtime.h"
#include <cstdio>
#include <thread>

using namespace ymcc::networklogon;
using namespace ymcc::sleeppower;
namespace logon=ymcc::systemlogon;
static SharedPowerV1 published;
static int readPower(SharedPowerV1* out,std::uint32_t bytes){
    if(bytes!=sizeof(*out))return 0;
    *out=published;
    return 1;
}

int main(){
    unsigned checks=0,failed=0;
    const auto check=[&](bool ok,const char* label){++checks;failed+=!ok;std::printf("%s %s\n",ok?"PASS":"FAIL",label);};
    published.generation=1;
    published.suspendSerial=7;
    published.publicationRevision=11;
    published.flags=kKnown|kHardwareAllowed;
    const auto original=published;
    constexpr ULONGLONG now=1000;
    constexpr auto expires=now+DemandHandoffs::lifetimeMs;
    RevocationMirrors owner;
    DemandHandoffs handoffs;
    auto source=owner.observe(&readPower,original);
    const auto clock=[](ULONGLONG tick){return ymcc::rtsslogon::Clock{tick,tick*10000};};
    const auto issue=[&](unsigned slot,ULONGLONG tick=1000){return handoffs.issue(slot,&readPower,owner,original,source,clock(tick));};
    const auto take=[&](unsigned slot,const DemandKey& key,ULONGLONG tick){return handoffs.take(slot,key,&readPower,clock(tick));};
    const auto key=issue(0);
    check(keyed(key),"issue current original");
    check(!keyed(issue(0)),"second live offer cannot overwrite its predecessor");
    check(!keyed(issue(2)),"unknown slot rejected");
    DemandKey parsed{};
    const auto arg=std::wstring(demandArgumentPrefix)+encodeDemandKey(key);
    check(parseDemandArgument(arg,parsed)&&parsed==key,"exact argument round trip");
    check(!parseDemandArgument(arg+L" ",parsed)&&!keyed(parsed),"trailing whitespace denied and clears output");
    check(!parseDemandArgument(demandArgumentPrefix,parsed)&&!keyed(parsed),"missing key denied");
    check(!parseDemandArgument(L"--network-wake-ticket=00000000000000000000000000000000",parsed),"zero not a demand ticket");
    check(!parseDemandArgument(L"--network-wake-ticket=A0000000000000000000000000000000",parsed),"noncanonical uppercase denied");
    const auto parseCommand=[&](const std::wstring& command){
        int count=0;
        auto argv=CommandLineToArgvW(command.c_str(),&count);
        const auto result=parseScheduledWorkerArguments(count,argv,parsed);
        if(argv)LocalFree(argv);
        return result;
    };
    check(parseCommand(L"worker.exe --network-logon-v15")==0&&!keyed(parsed),"login form is intentionally keyless");
    check(parseCommand(L"worker.exe --network-wake-legacy "+arg)==1&&parsed==key,"demand form carries slot and exact key");
    check(parseCommand(L"worker.exe --network-wake-v15")==slots.size()&&!keyed(parsed),"missing demand argument is not a login");
    check(parseCommand(L"worker.exe --network-wake-v15 --network-wake-ticket=")==slots.size(),"empty substitution is not a login");
    check(parseCommand(L"worker.exe --network-wake-v15 --network-wake-ticket=$(Arg0)")==slots.size(),"literal substitution token is not a login");
    check(parseCommand(L"worker.exe --network-logon-v15 "+arg)==slots.size(),"login switch cannot carry a wake ticket");
    check(!take(1,key,now),"wrong slot cannot consume valid key");
    auto forged=key;forged[0]^=1;
    check(!take(0,forged,now),"wrong key cannot consume valid key");
    handoffs.discard(0,forged);
    const auto admitted=take(0,key,expires-1);
    check(admitted&&admitted->power.publicationRevision==original.publicationRevision&&admitted->expires==expires,"take retains original publication and cutoff");
    check(!take(0,key,now),"ticket is single-use");
    const auto interrupted=issue(0);
    check(keyed(interrupted)&&!handoffs.take(0,interrupted,&readPower,{now+400,clock(now).awake100ns+10000})&&
          !take(0,interrupted,now+401),"matching ticket is spent across a short sleep before the owner publishes revocation");
    check(!keyed(handoffs.issue(0,&readPower,owner,original,source,{now,0})),"missing awake clock cannot issue a demand ticket");
    const auto bounded=handoffs.issue(0,&readPower,owner,original,source,clock(now),now+10);
    const auto cutoffDenied=take(0,bounded,now+10);
    check(keyed(bounded)&&!cutoffDenied&&!take(0,bounded,now+11),"Home demand takes the shorter original deadline and expires exclusively");
    check(!keyed(handoffs.issue(0,&readPower,owner,original,source,clock(now),now)),"expired Home intent cannot issue a runnable ticket");
    const auto expired=issue(0);
    check(keyed(expired)&&!take(0,expired,expires)&&!take(0,expired,now),"expiry is exclusive and matching rejection spends the key");
    const auto discarded=issue(0);
    handoffs.discard(0,discarded);
    check(keyed(discarded)&&!take(0,discarded,now),"submission failure cleanup cannot leave a claimable key");
    auto stale=issue(0);
    ++published.publicationRevision;
    check(keyed(stale)&&!take(0,stale,now)&&!keyed(issue(1)),"later publication cannot refresh original ticket or issue it again");
    published=original;
    stale=issue(0);
    owner.revoke();
    check(!admitted||!admitted->current(&readPower,clock(now)),"revocation reaches an already claimed original");
    check(keyed(stale)&&!take(0,stale,now)&&!keyed(issue(0)),"same published values cannot revive revoked key or source");
    source=owner.observe(&readPower,original);
    const auto successor=issue(0);
    handoffs.discard(0,stale);
    check(keyed(successor)&&!!take(0,successor,now),"old cleanup leaves successor intact");
    const auto concurrent=issue(0);
    bool wonA=false,wonB=false;
    std::thread a([&]{wonA=!!take(0,concurrent,now);});
    std::thread b([&]{wonB=!!take(0,concurrent,now);});
    a.join();b.join();
    check(wonA!=wonB,"simultaneous claims have exactly one winner");
    logon::detail::MemoryHandle cancellation(CreateEventW(nullptr,TRUE,FALSE,nullptr));
    if(!cancellation.value)return 2;
    unsigned confirmed=0,submitted=0;
    const auto action=logon::Action::NetworkV15;
    const auto submit=[&]{++submitted;return true;};
    logon::BorrowedWorkerAction noDeadline(action,cancellation.value,GetCurrentProcess());
    check(!noDeadline.applyNetwork(action,[&]{++confirmed;return true;},submit)&&confirmed==0&&submitted==0,
          "missing broker deadline never dispatches Confirm or CreateProcess");
    auto workerClock=clock(now);
    const auto readClock=[&]() noexcept {return workerClock;};
    const auto cutoff=now+120;
    logon::BorrowedWorkerAction worker(action,cancellation.value,GetCurrentProcess(),cutoff,workerClock);
    check(!worker.applyNetworkWithClock(action,readClock,[&]{++confirmed;workerClock=clock(cutoff);return true;},submit)&&confirmed==1&&submitted==0,
          "accepted Confirm cannot cross deadline to CreateProcess");
    logon::BorrowedWorkerAction cancelled(action,cancellation.value,GetCurrentProcess(),expires,workerClock);
    check(!cancelled.applyNetworkWithClock(action,readClock,[&]{++confirmed;return !!SetEvent(cancellation.value);},submit)&&confirmed==2&&submitted==0,
          "accepted Confirm cannot cross signaled cancellation to CreateProcess");
    check(!cancelled.applyNetwork(action,[]{return true;},submit)&&submitted==0,"denied terminal action never retries");
    ResetEvent(cancellation.value);
    workerClock=clock(now);
    logon::BorrowedWorkerAction gap(action,cancellation.value,GetCurrentProcess(),expires,workerClock);
    check(!gap.applyNetworkWithClock(action,readClock,[&]{++confirmed;workerClock.tickMs+=400;return true;},submit)&&
          confirmed==3&&submitted==0&&WaitForSingleObject(cancellation.value,0)==WAIT_TIMEOUT,
          "clock gap between Confirm and submit denies even with the original event still clear");
    workerClock=clock(now+401);
    check(!gap.applyNetworkWithClock(action,readClock,[]{return true;},submit)&&submitted==0,
          "later continuous reading cannot replay a retired action");
    logon::BorrowedWorkerAction unknown(action,cancellation.value,GetCurrentProcess(),expires,{});
    check(!unknown.applyNetworkWithClock(action,readClock,[&]{++confirmed;return true;},submit)&&confirmed==3,
          "clock-less original cannot ask owner to confirm");
    logon::BorrowedWorkerAction current(action,cancellation.value,GetCurrentProcess(),expires,workerClock);
    check(current.applyNetworkWithClock(action,readClock,[&]{++confirmed;workerClock=clock(now+500);return true;},submit)&&confirmed==4&&submitted==1,
          "continuous original and clear event still permit exactly one submit");
    std::printf("network wake handoff: %u checks, %u failures\n",checks,failed);
    return failed?1:0;
}
