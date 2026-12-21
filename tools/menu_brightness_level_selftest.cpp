// Real menu/radial brightness handler; all power calls use memory only.
#include <windows.h>
#include <powrprof.h>
#include "power_source_state.h"
#include <iostream>
#include <string>

namespace {
const GUID plan{1}, group{2}, setting{3};
int supply, initial, writes, reads, activations;
bool allowed, planActive;
ULONG level;
std::string fault;

ymcc::powerSource::Snapshot sample() noexcept {
    ymcc::powerSource::Snapshot state;
    state.readable = state.known = true;
    state.ac = supply;
    return state;
}
DWORD getPlan(HKEY, GUID** out) {
    *out = static_cast<GUID*>(LocalAlloc(LPTR, sizeof(GUID)));
    if (!*out) return ERROR_NOT_ENOUGH_MEMORY;
    **out = planActive ? plan : GUID{};
    return ERROR_SUCCESS;
}
template<int Side>
DWORD readLevel(HKEY, const GUID*, const GUID*, const GUID*, ULONG* value) {
    if (Side != initial) std::abort();
    ++reads;
    *value = level;
    if (reads == 1) {
        if (fault == "read-supply") supply ^= 1;
        if (fault == "read-plan") planActive = false;
        if (fault == "read-owner") allowed = false;
    }
    if (activations) {
        if (fault == "final-read") return ERROR_READ_FAULT;
        if (fault == "final-plan") planActive = false;
        if (fault == "final-owner") allowed = false;
        if (fault == "final-supply") supply ^= 1;
    }
    return ERROR_SUCCESS;
}
template<int Side>
DWORD writeLevel(HKEY, const GUID*, const GUID*, const GUID*, ULONG value) {
    if (Side != initial || !planActive || !allowed || supply != Side) std::abort();
    ++writes;
    level = value;
    return ERROR_SUCCESS;
}
DWORD activate(HKEY, const GUID*) {
    ++activations;
    if (fault == "replaced") level = 73;
    if (fault == "invalid") level = 101;
    if (fault == "activation") return ERROR_ACCESS_DENIED;
    return ERROR_SUCCESS;
}
}
#define PowerGetActiveScheme getPlan
#define PowerReadACValueIndex readLevel<1>
#define PowerReadDCValueIndex readLevel<0>
#define PowerWriteACValueIndex writeLevel<1>
#define PowerWriteDCValueIndex writeLevel<0>
#define PowerSetActiveScheme activate
#include "radial_system_levels.h"
#undef PowerGetActiveScheme
#undef PowerReadACValueIndex
#undef PowerReadDCValueIndex
#undef PowerWriteACValueIndex
#undef PowerWriteDCValueIndex
#undef PowerSetActiveScheme

int main() {
    ymcc::powerSource::setExternalReader(sample);
    int failures = 0, cases = 0;
    for (int side : {0, 1}) for (const std::string name : {
        "read", "read-supply", "read-plan", "read-owner", "write", "unchanged", "activation",
        "replaced", "invalid", "final-read", "final-plan", "final-owner", "final-supply", "stale"}) {
        initial = supply = side;
        fault = name;
        writes = reads = activations = 0;
        planActive = allowed = true;
        level = name == "unchanged" ? 0 : 42;
        const bool write = !name.starts_with("read");
        const bool expected = name == "read" || name == "write" || name == "unchanged";
        const bool appliedAttempt = write && name != "stale";
        const nlohmann::json args{{"source", side ? "ac" : "dc"}, {"expected", name == "stale" ? 41u : level}, {"value", 0}};
        const auto result = ymcc::radial::brightnessLevel(args, write, [] { return allowed; }, plan, group, setting);
        ++cases;
        if (result.at("ok") != expected || activations != int(appliedAttempt) ||
            writes != int(appliedAttempt && name != "unchanged") ||
            result.value("saved", false) != (appliedAttempt && name != "replaced" && name != "invalid") ||
            (name == "replaced" && result.value("value", 0) != 73) ||
            (name == "invalid" && result.contains("value")) ||
            (expected && (result.at("value") != level || result.at("source") != args.at("source")))) {
            ++failures;
            std::cout << side << " " << name << " result=" << result.dump() << " planValue=" << level << "\n";
        }
    }
    std::cout << "cases=" << cases << " failures=" << failures << "\n";
    return failures ? 1 : 0;
}
