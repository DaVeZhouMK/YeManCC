#include "../native/msi_native_foreground_admission_log.h"
#include <cassert>
#include <cstdio>
#include <string_view>

using namespace ymcc::msi;
using namespace ymcc::msi::admissionLog;

int main() {
    unsigned total=0;
    // Cover every combination of the initial predicate inputs, including
    // stale/missing epoch IDs. Rich diagnostic facts cannot grant admission.
    for(unsigned bits=0;bits<8192;++bits){
        const auto on=[&](unsigned bit){return (bits & (1U<<bit))!=0;};
        NativeForegroundFacts f;
        OwnerFacts o;
        f.knownBoard=on(0); f.nativeChoice=on(1); f.virtualEnabled=on(2);
        f.hostAbsent=on(3); f.powerReady=on(4); f.uiOwned=on(5); f.exitFence=on(6);
        f.borrowBusy=on(7); f.power=on(8)?4:0; f.edge=on(9)?7:0;
        f.currentPower=on(10)?f.power:5; f.currentEdge=on(11)?f.edge:8;
        o.observerActive=on(12); o.coldTargetReturnPending=true;
        assert((classify(f,o)==Gate::enteredPredicate)==nativeForegroundMayEnter(f));
        ++total;
    }
    NativeForegroundFacts f;
    f.knownBoard=f.nativeChoice=f.powerReady=f.uiOwned=true;
    f.power=f.currentPower=4; f.edge=f.currentEdge=7;
    OwnerFacts o;
    o.observerActive=true;
    assert(classify(f,o)==Gate::hostOrReturnUnknown);
    o.nativeVisibilityReturnPending=true; assert(classify(f,o)==Gate::nativeVisibilityReturn);
    o.coldTargetReturnPending=true; assert(classify(f,o)==Gate::coldTargetReturn);
    o.quarantined=true; assert(classify(f,o)==Gate::quarantined);
    o.journalActive=true; assert(classify(f,o)==Gate::journalActive);
    o.hostPresent=true; assert(classify(f,o)==Gate::hostPresent);
    f.uiOwned=false; assert(classify(f,o)==Gate::uiNotOwned);
    o.observerActive=false; assert(classify(f,o)==Gate::observerInactive);
    f.powerReady=false; assert(classify(f,o)==Gate::powerNotReady);
    f.virtualEnabled=true; assert(classify(f,o)==Gate::virtualEnabled);
    f.virtualEnabled=false; f.powerReady=true; f.uiOwned=true; f.hostAbsent=true; f.borrowBusy=true;
    assert(classify(f,o)==Gate::borrowBusy);
    f.borrowBusy=false; assert(classify(f,o)==Gate::enteredPredicate);
    assert(!nativeForegroundMayHide(f)); // pass is not a hide receipt
    assert(std::string_view(name(Gate::coldTargetReturn))=="cold-target-return-pending");

    Transition t;
    assert(!t.observe(0,7,1,Gate::coldTargetReturn));
    assert(!t.observe(4,0,1,Gate::coldTargetReturn));
    assert(!t.observe(4,7,1,Gate::none));
    assert(t.observe(4,7,1,Gate::coldTargetReturn));
    for(int i=0;i<10000;++i)assert(!t.observe(4,7,1,Gate::coldTargetReturn));
    assert(t.observe(4,7,1,Gate::uiNotOwned));
    assert(t.observe(4,7,1,Gate::coldTargetReturn));
    assert(t.observe(4,7,1,Gate::enteredPredicate));
    assert(!t.observe(4,7,1,Gate::enteredPredicate));
    assert(t.observe(4,8,1,Gate::enteredPredicate));
    assert(t.observe(4,8,2,Gate::enteredPredicate));
    assert(t.observe(5,8,2,Gate::enteredPredicate));
    std::printf("PASS: %u predicate combinations, gate precedence and 10000 steady retries\n",total);
}
