#pragma once
#include <cstdint>
#include <limits>
#include "json.hpp"

// OS process counters observed by the existing virtual diagnostic 1 Hz lane.
// No input/controller APIs, timers, process handles or control decisions here.
namespace ymcc::nativeCost {
struct Counters {
    std::uint64_t tick = 0, processId = 0, creation100ns = 0;
    bool cpuKnown = false, memoryKnown = false;
    std::uint64_t kernel100ns = 0, user100ns = 0;
    std::uint64_t workingSetBytes = 0, privateCommitBytes = 0;
    std::uint32_t cpuError = 0, memoryError = 0;
};
struct Observation {
    Counters current{};
    bool rateKnown = false;
    const char* status = "cpu-unavailable";
    std::uint64_t beginTick = 0, intervalMs = 0;
    std::uint64_t kernelDelta100ns = 0, userDelta100ns = 0;
};
class Window {
    bool havePrevious_ = false;
    Counters previous_{};
public:
    static constexpr std::uint64_t maxContinuousGapMs = 3000;
    void reset() noexcept { havePrevious_ = false; }
    Observation observe(const Counters& current) noexcept {
        Observation row; row.current = current;
        if (!current.cpuKnown) { reset(); return row; }
        if (!havePrevious_) {
            previous_ = current; havePrevious_ = true;
            row.status = "baseline"; return row;
        }
        const auto previous = previous_; previous_ = current;
        row.beginTick = previous.tick;
        if (current.processId != previous.processId || current.creation100ns != previous.creation100ns) {
            row.status = "process-identity-changed"; return row;
        }
        if (current.tick <= previous.tick) {
            row.status = current.tick < previous.tick ? "clock-regressed" : "interval-not-positive";
            return row;
        }
        row.intervalMs = current.tick - previous.tick;
        if (row.intervalMs > maxContinuousGapMs) { row.status = "observation-gap"; return row; }
        if (current.kernel100ns < previous.kernel100ns || current.user100ns < previous.user100ns) {
            row.status = "counter-regressed"; return row;
        }
        row.kernelDelta100ns = current.kernel100ns - previous.kernel100ns;
        row.userDelta100ns = current.user100ns - previous.user100ns;
        row.rateKnown = true; row.status = "observed"; return row;
    }
};
inline constexpr char ProcessScope[] = "Whole Native process, including all its threads; not virtual-input-only, not Host or WebView child processes";
inline constexpr char CounterMetadataMarker[] = "counterMetadataV1";
inline constexpr char CounterSource[] = "GetProcessTimes";
inline constexpr char CounterUnit[] = "100ns";
inline constexpr char MemorySource[] = "GetProcessMemoryInfo";

inline void compactObservedCounterMetadata(nlohmann::json& row, bool native) {
    const auto exact = [&](const char* key, const nlohmann::json& value) {
        const auto it = row.find(key);
        return it != row.end() && *it == value;
    };
    const auto positive = [&](const char* key) {
        const auto it = row.find(key);
        return it != row.end() && (it->is_number_unsigned() ? it->get<std::uint64_t>() > 0 :
            it->is_number_integer() && it->get<std::int64_t>() > 0);
    };
    if (row.contains(CounterMetadataMarker) || !positive("schemaVersion") || !exact("schemaVersion", 1) ||
        !positive("pid") || !positive("processCreation100ns") || !exact("cpuStatus", "observed") ||
        !exact("cpuCounterAvailable", true) || !exact("cpuRateAvailable", true) ||
        !exact("cpuCounterSource", CounterSource) || !exact("cpuCounterUnit", CounterUnit)) return;
    if (native ? (!exact("memoryAvailable", true) || !exact("memorySource", MemorySource) || row.contains("memoryError")) :
        (!exact("identityVerified", true) || row.contains("memorySource") || row.contains("memoryAvailable") || row.contains("memoryError"))) return;
    if (row.contains("cpuError") || row.contains("win32Error")) return;
    row.emplace(CounterMetadataMarker, 1);
    row.erase("cpuCounterSource");
    row.erase("cpuCounterUnit");
    if (native) row.erase("memorySource");
}

inline void compactIdleWindowCounterMetadata(nlohmann::json& row) noexcept {
    try {
        if (auto it = row.find("nativeProcessCost"); it != row.end()) compactObservedCounterMetadata(*it, true);
        if (auto it = row.find("steamDeckyProcessCost"); it != row.end() && it->is_object()) {
            const auto schema = it->find("schemaVersion");
            const auto processes = it->find("processes");
            if (schema != it->end() && schema->is_number_integer() && *schema == 1 &&
                processes != it->end() && processes->is_array())
                for (auto& process : *processes) compactObservedCounterMetadata(process, false);
        }
    } catch (...) {} // Optional encoding must not suppress the observation.
}

// Append CPU and available memory counters to a fresh row. Decky has its own process identity
// fields and does not collect memory counters.
inline void writeProcessCounters(nlohmann::json& result, const Observation& row) {
    const auto& c = row.current;
    result["schemaVersion"] = 1;
    result["pid"] = c.processId;
    result["sampleTick"] = c.tick;
    result["cpuCounterSource"] = CounterSource;
    result["cpuCounterUnit"] = CounterUnit;
    result["cpuCounterAvailable"] = c.cpuKnown;
    result["cpuRateAvailable"] = row.rateKnown;
    result["cpuStatus"] = row.status;
    if (c.cpuKnown) {
        result["processCreation100ns"] = c.creation100ns;
        result["kernelTotal100ns"] = c.kernel100ns;
        result["userTotal100ns"] = c.user100ns;
    } else result["cpuError"] = c.cpuError;
    if (row.rateKnown) {
        result["intervalBeginTick"] = row.beginTick;
        result["intervalMs"] = row.intervalMs;
        result["kernelDelta100ns"] = row.kernelDelta100ns;
        result["userDelta100ns"] = row.userDelta100ns;
        const double denominator = 10.0 * static_cast<double>(row.intervalMs);
        const double kernel = static_cast<double>(row.kernelDelta100ns) / denominator;
        const double user = static_cast<double>(row.userDelta100ns) / denominator;
        result["kernelCpuMsPerSec"] = kernel;
        result["userCpuMsPerSec"] = user;
        result["cpuMsPerSec"] = kernel + user; // Multi-threaded CPU can exceed 1000 ms/s.
    }
    if (c.memoryKnown) {
        result["workingSetBytes"] = c.workingSetBytes;
        result["privateCommitBytes"] = c.privateCommitBytes;
    }
}
inline nlohmann::json toJson(const Observation& row, bool includeScope = true) {
    const auto& c = row.current;
    auto result = nlohmann::json::object();
    writeProcessCounters(result, row);
    result["memorySource"] = MemorySource;
    result["memoryAvailable"] = c.memoryKnown;
    if (includeScope) result["scope"] = ProcessScope;
    if (!c.memoryKnown) result["memoryError"] = c.memoryError;
    return result;
}
} // namespace ymcc::nativeCost
