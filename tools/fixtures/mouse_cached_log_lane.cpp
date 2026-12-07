#include "log_snapshot_state.h"
#include <iostream>

int main() {
    using namespace ymcc::logging;
    using Isolation = MouseCachedWindowLogState::IsolationState;
    MouseCachedWindowLogState state;
    NativeLogFailureEvidence failures;
    SnapshotJson row = {{"backendReadbackFresh",false},{"ok",true},{"stateKnown",true},{"controlAllowed",true},
        {"provider","ymcc"},{"on",false},{"foregroundImage","test.exe"},{"foregroundClass","test"},
        {"foregroundPid",2ULL},{"foregroundCreated","42"},{"foregroundWindow","7"},{"observedAt",101ULL},
        {"backendObservedAt",100ULL},{"sequence",0ULL},{"policyReason","game_foreground"},{"pending",false}};
    unsigned total=0,failed=0;
    auto check = [&](const char* label, bool result) {
        ++total;
        if(!result) {std::cerr << label << '\n'; ++failed;}
    };
    unsigned long long sequence=0, power=1;
    Isolation isolation{true,false,0};
    auto observe = [&] {
        row["sequence"]=++sequence;
        row["observedAt"]=100ULL+sequence;
        return state.observe(row,power,isolation,failures);
    };
    check("first cached state stays resident", !observe());
    check("same HWND cached repetition is detail", observe());
    row["foregroundWindow"]="8";
    check("new HWND with identical policy and owner is still detail", observe());
    row["foregroundClass"]="other";
    check("foreground class change stays resident", !observe());
    check("first repeat after class change is detail", observe());
    isolation.requestPresent=true;
    check("request creation stays resident", !observe());
    isolation.input=2;
    check("isolation input change stays resident", !observe());
    check("isolation input repeat is detail", observe());
    isolation={true,false,0};
    check("request retirement stays resident", !observe());
    isolation={};
    check("isolation support change stays resident", !observe());
    ++power;
    check("power generation change stays resident", !observe());
    ++sequence;
    check("sequence gap stays resident", !observe());
    row["backendReadbackFresh"]=true;
    check("fresh readback stays resident", !observe());
    row["backendReadbackFresh"]=false;
    check("new cached chain starts resident", !observe());
    row["pending"]=true;
    check("pending state stays resident", !observe());
    row["pending"]=false;
    check("after pending state starts resident", !observe());
    row["superseded"]=true;
    check("superseded state stays resident", !observe());
    row.erase("superseded");
    check("after superseded state starts resident", !observe());
    failures.eventFailurePending.store(true);
    check("pending sink failure keeps cached state resident", !observe());
    row["ok"]=false;
    check("unsuccessful receipt stays resident", !observe());
    std::cout << total << " cases, " << failed << " failures\n";
    return failed?1:0;
}
