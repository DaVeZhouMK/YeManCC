#pragma once
#include <cstdint>

// Diagnostic ownership only. No timers, locks, allocation or controller state.
namespace ymcc::input::callbackCost {
using Value = std::uint64_t;
enum class Source : unsigned { multimedia, waitableFallback, absent, count };
enum class Reason : unsigned {
    valid, noScope, startDisabled, endDisabled, wrongThread, backwardsElapsed,
    startCyclesUnavailable, endCyclesUnavailable, backwardsCycles, count
};
inline constexpr const char* sourceNames[] = {"multimedia", "waitable-fallback", "absent"};
inline constexpr const char* reasonNames[] = {
    "valid", "no-scope", "start-disabled", "end-disabled", "wrong-thread",
    "backwards-elapsed", "start-cycles-unavailable", "end-cycles-unavailable", "backwards-cycles"
};
inline constexpr char windowScopeField[] = "scopeSchema";
inline constexpr unsigned windowScopeSchema = 1;
inline constexpr char zeroTickReasons[] = "zeroTickReasonsV1";

// Called on the completed input-capture-tick-cost detail, before the writer adds event.
template<class Json>
bool compactZeroTickReasons(Json& detail) {
    static_assert(static_cast<unsigned>(Reason::count) == 9, "Version the zero map before adding reasons");
    if (!detail.is_object() || detail.contains(zeroTickReasons)) return false;
    for (const char* flag : {"ok", "success"}) {
        auto it = detail.find(flag);
        if (it != detail.end() && (!it->is_boolean() || !it->template get<bool>())) return false;
    }
    auto callback = detail.find("callbackProvenance");
    auto legacy = detail.find("legacyCycleProvenance");
    if (callback == detail.end() || legacy == detail.end() ||
        !callback->is_object() || !legacy->is_object()) return false;
    const auto schema = callback->find(windowScopeField);
    if (schema == callback->end() || !schema->is_number_integer() || *schema != 1) return false;
    auto allZero = [](const Json& group, const char* key) {
        const auto counts = group.find(key);
        if (counts == group.end() || !counts->is_object() || counts->size() != 9) return false;
        for (const char* reason : reasonNames) {
            const auto value = counts->find(reason);
            if (value == counts->end() || !value->is_number_integer() || *value != 0) return false;
        }
        return true;
    };
    if (!allZero(*callback, "elapsedReasons") || !allZero(*callback, "cycleReasons") ||
        !allZero(*legacy, "preHostCpuUs") || !allZero(*legacy, "sampleLogCpuUs")) return false;
    detail[zeroTickReasons] = 1u;
    callback->erase("elapsedReasons");
    callback->erase("cycleReasons");
    legacy->erase("preHostCpuUs");
    legacy->erase("sampleLogCpuUs");
    return true;
}
template<class Json>
Json windowScopeGuide() {
    return {{"event", "input-capture-tick-cost"}, {"field", "callbackProvenance"},
        {"schemaField", windowScopeField}, {"schema", windowScopeSchema},
        {"descriptions", {
            {"elapsedSpan", "callback entry to frameStarted; waitable fallback includes BUS lock wait"},
            {"cycleUnit", "raw current-thread cycles; frequency dependent, not CPU microseconds"},
            {"resumeCycles", "During WinMM replay a deferred sample for an admitted frame starts immediately before BUS dispatch"},
            {"gateProvenance", "start/end snapshots; intermediate off/on unobserved; disabled-end not recorded"},
            {"coverage", "preamble only; preHost/sampleLog validity in legacyCycleProvenance; calibration unchanged"},
            {"population", "preamble consumers with end gate enabled; not callback entries or tickCount"}}},
        {"zeroReasonMaps", {{"rowMarker", zeroTickReasons}, {"integerValue", 1},
            {"reasonKeys", reasonNames},
            {"rule", "Only for input-capture-tick-cost, callbackProvenance.scopeSchema integer 1, both objects present and all four maps absent: row marker integer 1 means every reason key is zero in callbackProvenance.elapsedReasons, callbackProvenance.cycleReasons, legacyCycleProvenance.preHostCpuUs and legacyCycleProvenance.sampleLogCpuUs. Never infer missing maps otherwise."}}},
        {"readRule", "Use the same bundle's descriptions only for missing fields in callbackProvenance with the exact integer scopeSchema and matching event. Preserve inline values; an absent object or unknown schema supplies no descriptions. Other counts and cycle values remain inline."}};
}
struct CycleSample { bool known = false; Value value = 0; };
struct Context {
    bool enabled = false;
    Source source = Source::absent;
    std::uint32_t threadId = 0;
    Value elapsedStartUs = 0;
    CycleSample cyclesStart{};
};
inline thread_local const Context* activeContext = nullptr;

class Scope final {
    Context context_{};
    const Context* previous_;
public:
    template<class ReadElapsed, class ReadCycles, class ReadThread>
    Scope(bool enabled, Source source, ReadElapsed readElapsed,
          ReadCycles readCycles, ReadThread readThread)
        : previous_(activeContext) {
        context_.enabled = enabled;
        context_.source = source;
        if (enabled) {
            context_.elapsedStartUs = readElapsed();
            context_.cyclesStart = readCycles();
            context_.threadId = readThread();
        }
        // Install a disabled scope too: an enabled outer span must never leak in.
        activeContext = &context_;
    }
    // Only before a deferred multimedia frame enters the BUS. Elapsed time
    // still starts at callback entry, even if the cycle counter starts later.
    void supplyCycles(CycleSample start) noexcept { context_.cyclesStart = start; }
    ~Scope() { activeContext = previous_; }
    Scope(const Scope&) = delete;
    Scope& operator=(const Scope&) = delete;
    Scope(Scope&&) = delete;
    Scope& operator=(Scope&&) = delete;
};
struct Measurement {
    Source source = Source::absent;
    Reason elapsedReason = Reason::noScope;
    Reason cyclesReason = Reason::noScope;
    Value elapsedUs = 0;
    Value cycles = 0;
};
inline Reason classifyCycles(CycleSample start, CycleSample end) {
    if (!start.known) return Reason::startCyclesUnavailable;
    if (!end.known) return Reason::endCyclesUnavailable;
    if (end.value < start.value) return Reason::backwardsCycles;
    return Reason::valid;
}
inline Measurement measure(const Context* context, bool endEnabled,
                           std::uint32_t endThreadId, Value endUs, CycleSample endCycles) {
    Measurement m;
    if (context) m.source = context->source;
    const auto rejectBoth = [&m](Reason reason) {
        m.elapsedReason = reason;
        m.cyclesReason = reason;
    };
    if (!endEnabled) { rejectBoth(Reason::endDisabled); return m; }
    if (!context) return m;
    if (!context->enabled) { rejectBoth(Reason::startDisabled); return m; }
    if (context->threadId != endThreadId) { rejectBoth(Reason::wrongThread); return m; }
    if (endUs < context->elapsedStartUs) m.elapsedReason = Reason::backwardsElapsed;
    else { m.elapsedReason = Reason::valid; m.elapsedUs = endUs - context->elapsedStartUs; }
    if (!context->cyclesStart.known) m.cyclesReason = Reason::startCyclesUnavailable;
    else if (!endCycles.known) m.cyclesReason = Reason::endCyclesUnavailable;
    else if (endCycles.value < context->cyclesStart.value) m.cyclesReason = Reason::backwardsCycles;
    else { m.cyclesReason = Reason::valid; m.cycles = endCycles.value - context->cyclesStart.value; }
    return m;
}
} // namespace ymcc::input::callbackCost
