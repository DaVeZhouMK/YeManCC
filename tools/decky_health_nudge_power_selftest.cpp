#define YMCC_DECKY_RUNTIME_LEGACY_FIXTURE 1
#include "decky_sidebar_runtime.h"
#include <iostream>

using ymcc::deckysidebar::ConnectionCheckNudge;
using namespace ymcc::sleeppower;
namespace {
SharedPowerV1 live;
bool available = true;
int __cdecl readPower(SharedPowerV1* out, std::uint32_t bytes) {
    if (!available || bytes != sizeof(live)) return 0;
    *out = live;
    return 1;
}
std::atomic<std::uint64_t> workerSequence{100};
int __cdecl readWorkerPower(SharedPowerV1* out, std::uint32_t bytes) {
    if (bytes != sizeof(*out)) return 0;
    *out={};out->generation=12;out->observedNotificationSequence=workerSequence.load();
    out->publicationRevision=1;out->flags=kKnown|kHardwareAllowed;
    return 1;
}
template<class Check> void workerScenario(Check check) {
    struct Event {
        HANDLE value=CreateEventW(nullptr,FALSE,FALSE,nullptr);
        ~Event(){if(value)CloseHandle(value);}
        bool await() const {return WaitForSingleObject(value,2000)==WAIT_OBJECT_0;}
        void signal() const {SetEvent(value);}
    } parked, release;
    std::atomic<bool> done{false};
    std::atomic<unsigned> reads{0};
    std::atomic<std::uint64_t> lastSequence{0};
    ymcc::deckysidebar::Runtime runtime;
    struct Stop {
        ymcc::deckysidebar::Runtime& runtime;std::atomic<bool>& done;Event& release;
        ~Stop(){done=true;release.signal();runtime.shutdown();}
    } stop{runtime,done,release};
    ymcc::deckysidebar::Config config;
    config.healthPowerReader=&readWorkerPower;
    config.scopedConnectionHealth=[&](const SharedPowerV1& power){
        ++reads;lastSequence=power.observedNotificationSequence;
        return ymcc::deckysidebar::ConnectionHealth{true,true,"fixture-ready"};
    };
    config.launchAdmission=[] {
        return ymcc::deckysidebar::LaunchAdmission{false,"decky-context-already-loaded"};
    };
    config.connectionRecovery=[&]{if(!done){parked.signal();(void)release.await();}};
    runtime.initialize(std::move(config));
    runtime.observeSteam(1);
    check(runtime.setEnabled(true),"actual worker starts");
    const bool firstPark=parked.await();
    check(firstPark,"actual worker reaches retained health wait");
    if(!firstPark)return;
    const auto baseline=reads.load();
    check(baseline>0&&lastSequence==100,"original independent health check runs");
    check(runtime.requestConnectionCheck(),"actual worker accepts original nudge");
    ++workerSequence;
    release.signal();
    const bool secondPark=parked.await();
    check(secondPark&&reads==baseline,"actual worker drops stale nudge without taking current Ready");
    if(!secondPark)return;
    SharedPowerV1 wake;
    check(capturePower(&readWorkerPower,wake)&&runtime.requestConnectionCheck(false,&wake),"actual worker accepts explicit current Ready");
    release.signal();
    check(parked.await()&&reads==baseline+1&&lastSequence==101,"actual worker passes original fresh receipt to the callback once");
}
template<class Check> void transportScenario(Check check) {
    struct Event {
        HANDLE value=CreateEventW(nullptr,FALSE,FALSE,nullptr);
        ~Event(){if(value)CloseHandle(value);}
        DWORD wait(DWORD ms=2000) const{return WaitForSingleObject(value,ms);}
        void signal() const{SetEvent(value);}
    } parked, release, rebound;
    std::atomic<bool> done{false}, hold{true};
    std::atomic<unsigned> binds{0};
    ymcc::deckysidebar::Runtime runtime;
    struct Stop {
        ymcc::deckysidebar::Runtime& runtime;std::atomic<bool>& done;Event& release;
        ~Stop(){done=true;release.signal();runtime.shutdown();}
    } stop{runtime,done,release};
    ymcc::deckysidebar::Config config;
    config.healthPowerReader=&readWorkerPower;
    config.scopedConnectionHealth=[](const SharedPowerV1&){return ymcc::deckysidebar::ConnectionHealth{true,true,"fixture-ready"};};
    config.launchAdmission=[] {return ymcc::deckysidebar::LaunchAdmission{true,"fixture-exact-retained",false,{},true};};
    config.retainedBinding=[&]{if(++binds>1)rebound.signal();return std::string{};};
    config.connectionRecovery=[&]{if(!done&&hold){parked.signal();(void)release.wait();}};
    runtime.initialize(std::move(config));
    runtime.observeSteam(1);
    check(runtime.setEnabled(true),"transport worker starts");
    const bool initial=parked.wait()==WAIT_OBJECT_0&&binds==1;
    check(initial,"existing retained binding attaches once without Loader");
    if(!initial)return;
    check(runtime.requestTransportRecovery(),"current transport nudge is queued");
    release.signal();
    const bool armed=parked.wait()==WAIT_OBJECT_0;
    check(armed&&binds==1,"worker arms the original transport backoff");
    if(!armed)return;
    ++workerSequence;
    hold=false;
    release.signal();
    check(rebound.wait(550)==WAIT_TIMEOUT&&binds==1,"expired transport backoff does not rebind");
    check(runtime.requestTransportRecovery(),"fresh transport nudge is queued");
    check(rebound.wait()==WAIT_OBJECT_0&&binds==2,"fresh backoff produces one retained rebind");
}
}
int main() {
    unsigned checks=0, failures=0;
    const auto check=[&](bool pass,const char* name){++checks;if(!pass){++failures;std::cout<<"FAIL "<<name<<'\n';}};
    live.generation=11;live.suspendSerial=8;live.observedNotificationSequence=24;
    live.publicationRevision=10;live.flags=kKnown|kHardwareAllowed;
    const auto first=live;
    SharedPowerV1 taken;
    ConnectionCheckNudge slot;
    bool changed=false;
    check(slot.request(1,&readPower,&first,&changed)&&changed,"first publication arms");
    ++live.publicationRevision;
    check(slot.request(1,&readPower,nullptr,&changed)&&!changed,"same revocation coalesces without signaling");
    check(slot.take(1,&readPower,taken)&&taken.publicationRevision==first.publicationRevision,"coalesced read keeps original receipt");
    check(!slot.take(1,&readPower,taken),"one consumption only");
    check(slot.request(1,&readPower),"ordinary same session nudge");
    ++live.observedNotificationSequence;
    check(!slot.take(1,&readPower,taken),"same-generation late notification revokes the nudge");
    check(slot.request(1,&readPower),"second ordinary nudge");
    ++live.suspendSerial;
    check(!slot.take(1,&readPower,taken),"same-generation later suspend revokes the nudge");
    check(slot.request(1,&readPower),"old Steam intent nudge");
    check(!slot.take(2,&readPower,taken),"Steam session or OFF intent cannot inherit the nudge");
    check(slot.request(2,&readPower),"ordinary nudge before second wake");
    ++live.generation;
    const auto wake=live;
    check(slot.request(2,&readPower,&wake,&changed)&&changed,"real Ready replaces retired scope");
    check(!slot.request(2,&readPower,&first,&changed)&&!changed,"late old Ready cannot replace new wake");
    check(slot.take(2,&readPower,taken)&&taken.generation==wake.generation,"current wake still consumes");
    check(slot.request(2,&readPower),"nudge ahead of pending suspend");
    live.flags|=kNotificationPending;
    check(!slot.request(2,&readPower)&&!slot.take(2,&readPower,taken),"pending notification denies ingress and consumption");
    available=false;
    check(!slot.request(2,&readPower),"unknown power denies ingress");
    check(slot.request(3,nullptr)&&slot.take(3,nullptr,taken)&&!taken.generation,"legacy fixture port remains intent-bound");
    using ymcc::deckysidebar::TransportRecoveryWindow;
    TransportRecoveryWindow outage;
    available=true;live=wake;
    outage.begin(1000,3,live);
    outage.begin(1100,3,live);
    check(outage.timeout(1100,&readPower)==150,"duplicate transport failures preserve original retry due time");
    ++live.observedNotificationSequence;
    check(!outage.take(1250,&readPower)&&outage.retireStale(3,&readPower),"old retry cannot take a new Ready");
    check(outage.timeout(1250,&readPower)==INFINITE,"stale retry does not leave a busy timer");
    outage.begin(2000,3,live);
    check(outage.take(2250,&readPower)&&outage.current(&readPower,taken)&&taken.observedNotificationSequence==live.observedNotificationSequence,
        "fresh transport retry keeps receipt through due consumption");
    check(!outage.take(2250,&readPower),"one due consumption");
    outage.reset();
    outage.begin(3000,3,{},true);
    live.flags|=kNotificationPending;
    check(!outage.retireStale(3,&readPower)&&outage.timeout(3250,&readPower)==INFINITE&&!outage.take(3250,&readPower),
        "confirmed owned exit parks at pending suspend without losing its retry");
    live.flags=kKnown|kHardwareAllowed;++live.suspendSerial;
    check(outage.timeout(3300,&readPower)==0&&outage.take(3300,&readPower)&&outage.current(&readPower,taken)&&taken.suspendSerial==live.suspendSerial,
        "confirmed exit uses a new Ready rather than replaying the old failure");
    check(outage.retireStale(4,&readPower)&&!outage.current(&readPower,taken),"owned exit does not cross Steam intent or OFF");
    workerScenario(check);
    transportScenario(check);
    std::cout<<"checks="<<checks<<" failures="<<failures<<'\n';
    return failures?1:0;
}
