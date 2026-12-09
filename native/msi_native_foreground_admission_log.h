#pragma once
#include "msi_native_foreground_isolation.h"

namespace ymcc::msi::admissionLog {
struct OwnerFacts {
    bool hostPresent=false,journalActive=false,quarantined=false;
    bool coldTargetReturnPending=false,nativeVisibilityReturnPending=false,observerActive=false;
};

enum class Gate : std::uint8_t {
    none, enteredPredicate, lightDecision, coldVisibilityReturn, disabled, nativeChoice,
    virtualEnabled, exitFence, powerNotReady, context, observerInactive, uiNotOwned,
    hostPresent, journalActive, quarantined, coldTargetReturn, nativeVisibilityReturn,
    hostOrReturnUnknown, borrowBusy, unknown
};

inline Gate classify(const NativeForegroundFacts& f,const OwnerFacts& o) noexcept {
    if(nativeForegroundMayEnter(f))return Gate::enteredPredicate;
    if(!kNativeForegroundHidHideBorrowEnabled || !f.knownBoard)return Gate::disabled;
    if(!f.nativeChoice)return Gate::nativeChoice;
    if(f.virtualEnabled)return Gate::virtualEnabled;
    if(f.exitFence)return Gate::exitFence;
    if(!f.powerReady)return Gate::powerNotReady;
    if(!f.power || !f.edge || f.power!=f.currentPower || f.edge!=f.currentEdge)return Gate::context;
    if(!f.uiOwned)return o.observerActive?Gate::uiNotOwned:Gate::observerInactive;
    if(!f.hostAbsent){
        if(o.hostPresent)return Gate::hostPresent;
        if(o.journalActive)return Gate::journalActive;
        if(o.quarantined)return Gate::quarantined;
        if(o.coldTargetReturnPending)return Gate::coldTargetReturn;
        if(o.nativeVisibilityReturnPending)return Gate::nativeVisibilityReturn;
        return Gate::hostOrReturnUnknown;
    }
    return f.borrowBusy?Gate::borrowBusy:Gate::unknown;
}

inline const char* name(Gate g) noexcept {
    switch(g) {
    case Gate::enteredPredicate:return "initial-predicate-passed";
    case Gate::lightDecision:return "awaiting-light-decision";
    case Gate::coldVisibilityReturn:return "native-visibility-cold-return-not-ready";
    case Gate::disabled:return "native-foreground-not-enabled";
    case Gate::nativeChoice:return "persona-not-native";
    case Gate::virtualEnabled:return "virtual-target-enabled";
    case Gate::exitFence:return "exit-fenced";
    case Gate::powerNotReady:return "power-or-input-not-ready";
    case Gate::context:return "power-or-edge-invalid";
    case Gate::observerInactive:return "observer-inactive-and-no-owner";
    case Gate::uiNotOwned:return "ui-output-not-owned";
    case Gate::hostPresent:return "input-host-present";
    case Gate::journalActive:return "input-host-visibility-journal-active";
    case Gate::quarantined:return "input-host-release-quarantined";
    case Gate::coldTargetReturn:return "cold-target-return-pending";
    case Gate::nativeVisibilityReturn:return "native-visibility-return-pending";
    case Gate::hostOrReturnUnknown:return "host-or-return-not-settled";
    case Gate::borrowBusy:return "higher-priority-controller-owner";
    default:return "unclassified";
    }
}

// Worker-owned. Record the first decision/change, never steady retries. The
// pass is an initial predicate observation, not a hide or terminal receipt.
struct Transition {
    std::uint64_t power=0,edge=0,suspend=0;
    Gate last=Gate::none;
    bool observe(std::uint64_t p,std::uint64_t e,std::uint64_t s,Gate g) noexcept {
        if(!p || !e || g==Gate::none)return false;
        if(power==p && edge==e && suspend==s && last==g)return false;
        power=p;edge=e;suspend=s;last=g;return true;
    }
};
}
