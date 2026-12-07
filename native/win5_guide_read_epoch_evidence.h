#pragma once

#include <cstdint>

namespace ymcc::logging {
struct Win5GuideReadEpochEvidence {
    const char* firstFailedCheck=nullptr;
    std::uint64_t observed=0;

    bool stable() const noexcept {return firstFailedCheck==nullptr;}
};

// Preserve the existing short-circuit order: no extra observations are taken
// after the first failed check, and this is not an atomic cross-field snapshot.
template<class Power, class Topology, class Identity, class Intent, class IntentWriters>
Win5GuideReadEpochEvidence win5GuideReadEpochEvidence(std::uint64_t power, unsigned topology, unsigned identity,
        std::uint64_t intent, Power currentPower, Topology currentTopology, Identity currentIdentity,
        Intent currentIntent, IntentWriters currentIntentWriters) {
    if(const auto seen=currentPower();seen!=power)return {"power",seen};
    if(const auto seen=currentTopology();seen!=topology)return {"topology",seen};
    if(const auto seen=currentIdentity();seen!=identity)return {"identity",seen};
    if(const auto seen=currentIntent();seen!=intent)return {"virtual-intent",seen};
    if(const auto seen=currentIntentWriters();seen!=0)return {"virtual-intent-writer-active",seen};
    return {};
}
}
