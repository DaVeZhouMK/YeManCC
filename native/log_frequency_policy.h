#pragma once
#include <string>
#include <string_view>

// Pure log classification only. This policy never admits, retries or stops a device.
namespace ymcc::logging {
enum class NativeLane { suppressed, event, detail };

constexpr NativeLane nativeLane(bool baseEvent, bool streamingRecord, bool detailedEnabled) noexcept {
    if (baseEvent && !streamingRecord) return NativeLane::event;
    return detailedEnabled ? NativeLane::detail : NativeLane::suppressed;
}

template<class Json>
bool uiAdmissionDropIsDetail(const Json& row) {
    const auto repeat = row.find("repeat"), marker = row.find("uiAdmissionDropLaneV1");
    return marker == row.end() || !marker->is_number_integer() || *marker != 1 ||
        repeat == row.end() || !repeat->is_boolean() || *repeat != false;
}

template<class Json>
bool win5MenuSourceIsDetail(const Json& row) {
    const auto admitted=row.find("admitted"), kind=row.find("portKind"), readOnly=row.find("readOnly");
    return admitted!=row.end() && admitted->is_boolean() && *admitted==true &&
        kind!=row.end() && kind->is_number_integer() && *kind==0 &&
        readOnly!=row.end() && readOnly->is_boolean() && *readOnly==true;
}

// The timer may repeat only the edge that actually published its cached state.
struct ControllerConnectionEdge {
    unsigned long long sequence=0,tick=0,power=0;
    std::string_view powerPhase;
    bool connected=false,written=false;
    const char* event() const noexcept {return connected?"gamepad-controller-wake":"gamepad-controller-sleep";}
    constexpr unsigned long long confirmedDisconnectSequence(bool currentEdge, unsigned long long currentPower,
                                                              std::string_view currentPhase) const noexcept {
        return currentEdge && !connected && written && power && power == currentPower && powerPhase == currentPhase
            ? sequence : 0;
    }
    const char* timerEvidence(bool state,unsigned long long now,unsigned long long currentPower,
                             std::string_view currentPhase) const noexcept {
        if(!sequence||connected!=state)return "no-matching-edge";
        if(!written)return "edge-write-unconfirmed";
        if(!power||currentPower!=power||currentPhase!=powerPhase)return "edge-context-changed";
        if(now<tick||now-tick>150)return "edge-outside-recent-window";
        return nullptr;
    }
};
struct ControllerConnectionAppendScope {
    static inline thread_local ControllerConnectionEdge* pending=nullptr;
    ControllerConnectionEdge* previous;
    explicit ControllerConnectionAppendScope(ControllerConnectionEdge& edge) noexcept:previous(pending){pending=&edge;}
    ~ControllerConnectionAppendScope(){pending=previous;}
    ControllerConnectionAppendScope(const ControllerConnectionAppendScope&)=delete;
    ControllerConnectionAppendScope& operator=(const ControllerConnectionAppendScope&)=delete;
};

class ResidentAppendScope {
    static inline thread_local ResidentAppendScope* pending=nullptr;
    ResidentAppendScope* previous;
    std::string_view event;
    bool& flushed;
public:
    ResidentAppendScope(std::string_view eventName,bool& confirmed) noexcept
        :previous(pending),event(eventName),flushed(confirmed){pending=this;}
    ~ResidentAppendScope(){pending=previous;}
    ResidentAppendScope(const ResidentAppendScope&)=delete;
    ResidentAppendScope& operator=(const ResidentAppendScope&)=delete;
    static void confirm(const char* name) noexcept {
        if (pending && name && pending->event==name) pending->flushed=true;
    }
};

struct HidHideDisconnectLogMemo {
    struct Context {
        unsigned long long power=0,host=0,delivery=0;
        unsigned long previousAdmittedMask=0;
        std::string_view phase;
        bool operator==(const Context&) const = default;
    };
    Context last;
    bool known=false;
};

// Both records are streaming samples; neither may force a flush per BUS frame.
constexpr bool inputSampleKind(std::string_view kind) noexcept {
    return kind == "sample" || kind == "controller-family-imu";
}

// Repeated snapshots are detailed samples; first/change/new power generation
// are event evidence. Fixed instances only: no unbounded per-device key map.
struct SnapshotLogState {
    std::string signature;
    unsigned long long generation = 0;
    bool known = false;
    bool observe(std::string_view next, unsigned long long nextGeneration) {
        if (known && generation == nextGeneration && signature == next) return false;
        signature.assign(next); generation = nextGeneration; known = true;
        return true;
    }
};

// Generic device-tree notifications are samples unless they carry sleep intent.
// Arrival/removal messages stay factual events regardless of their frequency.
constexpr bool sleepDeviceTreeSample(unsigned long long code, bool userStandby, bool ageEligible) noexcept {
    return code == 7 /* DBT_DEVNODES_CHANGED */ && !userStandby && !ageEligible;
}

template<class Json>
bool sleepDeviceTreeSample(const Json& details) {
    if (!details.is_object()) return false;
    const auto code = details.find("code");
    if (code == details.end() || !code->is_number_integer() || *code != 7) return false;
    const auto user = details.find("userStandby");
    const auto age = details.find("standbyAgeEligible");
    return user != details.end() && user->is_boolean() && age != details.end() && age->is_boolean() &&
        sleepDeviceTreeSample(7, user->template get<bool>(), age->template get<bool>());
}

template<class Json>
bool sleepDeviceTreeIdleDefaultsV1(const Json& detail) {
    if (!sleepDeviceTreeSample(detail) || detail.size() != 7) return false;
    const auto hasBool = [&](const char* name, bool expected) {
        const auto field = detail.find(name);
        return field != detail.end() && field->is_boolean() && field->template get<bool>() == expected;
    };
    const auto age = detail.find("standbyAgeMs");
    return age != detail.end() && age->is_number_integer() && *age == 0 &&
        hasBool("guardEnabled", true) && hasBool("resleepEnabled", false) && hasBool("retryCandidate", true);
}

// Markers are explicit opt-ins, not mere file existence. No locale/config side effects.
constexpr bool explicitLogFlag(std::string_view value) noexcept {
    const auto space = [](char c) { return c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\v' || c == '\f'; };
    while (!value.empty() && space(value.front())) value.remove_prefix(1);
    while (!value.empty() && space(value.back())) value.remove_suffix(1);
    if (value == "1") return true;
    if (value.size() != 7) return false;
    constexpr std::string_view enabled = "enabled";
    for (size_t i = 0; i < enabled.size(); ++i) {
        const char c = value[i] >= 'A' && value[i] <= 'Z' ? static_cast<char>(value[i] + ('a' - 'A')) : value[i];
        if (c != enabled[i]) return false;
    }
    return true;
}

// Only a fully marked stable frame may leave the virtual event history.
// Failures are filtered by the caller before this policy is considered.
template<class Json>
bool virtualPeriodicFrame(const Json& row) {
    const auto eq = [&](const char* key, int expected) {
        const auto value=row.find(key);
        return value!=row.end() && value->is_number_integer() && *value==expected;
    };
    // A JSON/string-literal comparison may allocate a temporary JSON
    // string inside a noexcept operator. Inspect the stored bytes instead.
    const auto reason=row.find("snapshotReason");
    const auto diagnostic=row.find("diagnosticOnly"), recovery=row.find("diagnosticRecoveryReoffer");
    return eq("formatVersion",2) && eq("frameScopeSchema",1) &&
        diagnostic!=row.end() && *diagnostic==true &&
        recovery!=row.end() && *recovery==false &&
        !row.contains("frameTopologyOnlyV1") &&
        reason!=row.end() && reason->is_string() &&
        reason->template get_ref<const typename Json::string_t&>()=="periodic";
}

// Repeated quarantine observations are detailed revisits, not a timer.
// The caller keeps urgent failures in the event file. Never infer a repeat
// from the event name, owner, or matching payload alone.
template<class Json>
bool virtualQuarantineRepeat(std::string_view event, const Json& row) {
    if (event != "input-host-quarantine-endpoint-probe" &&
        event != "input-host-quarantine-restore-held") return false;
    const auto marker = row.find("quarantineRepeatSample");
    if (marker == row.end() || !marker->is_boolean() || *marker != true) return false;
    for (const auto* key : {"ok", "success"}) {
        const auto value = row.find(key);
        if (value != row.end() && (!value->is_boolean() || *value != true)) return false;
    }
    return true;
}

// Only a repeat already selected by the Native wait classifier. Keep
// results and unfamiliar shapes in event history, even with a stale marker.
template<class Json>
bool virtualSwitchWaitRepeat(std::string_view event, const Json& row) {
    const bool audit = event == "input-host-switch-audit";
    const bool settle = event == "input-host-switch-settle";
    const bool player = event == "input-host-player-start-work";
    if (!audit && !settle && !player) return false;
    const auto marker = row.find("switchWaitSample");
    if (marker == row.end() || !marker->is_boolean() || *marker != true) return false;
    for (const auto* key : {"ok", "success", "terminal", "outcome", "error", "errorCode", "result"})
        if (row.contains(key)) return false;
    const auto counter = [&](const char* key) {
        const auto v = row.find(key);
        return v != row.end() && (v->is_number_unsigned() ||
            (v->is_number_integer() && v->template get<long long>() >= 0));
    };
    if (settle) return counter("deferMs") && counter("settleMs");
    if (player) return row.contains("action") && row["action"] == "consuming";
    const auto beat = row.find("beat");
    return beat != row.end() && (*beat == "enqueue" || *beat == "throttled" ||
        (*beat == "dequeue" && counter("waitedMs") && counter("deferCount")));
}

constexpr bool virtualPeriodicSample(std::string_view event) noexcept {
    return event == "input-idle-window" || event == "input-capture-tick-cost" ||
           event == "input-capture-ui-cost" || event == "system-xinput-heartbeat";
}

constexpr bool detailNeedsImmediateFlush(std::string_view event, bool explicitFailure) noexcept {
    return explicitFailure || event.find("fault") != std::string_view::npos ||
        event.find("fail") != std::string_view::npos || event.find("error") != std::string_view::npos ||
        event.find("reject") != std::string_view::npos || event.find("timeout") != std::string_view::npos;
}

// Only category edges belong to the always-on lane; window values stay detailed.
struct BusRateLogState {
    static constexpr unsigned maxComparableWindowMs=2000;
    struct Window {
        const char* interruption=nullptr;
        bool interruptionBoundary=false;
        const char* previousInterruption=nullptr;
        unsigned long long startReadyPower=0;
        bool transition=false;
    };
    unsigned flags = 0;
    unsigned long long startReadyPower=0;
private:
    enum class Interruption { none, powerContextChanged, windowTooLong };
    Interruption interruption_=Interruption::none;
    static const char* describe(Interruption reason) noexcept {
        switch(reason) {
            case Interruption::powerContextChanged: return "power-context-changed";
            case Interruption::windowTooLong: return "window-too-long";
            default: return nullptr;
        }
    }
public:
    void beginWindow(unsigned long long readyPower) noexcept {startReadyPower=readyPower;}
    Window closeWindow(unsigned long long elapsedMs,unsigned long long readyPower,unsigned next) noexcept {
        const auto reason=!startReadyPower||startReadyPower!=readyPower ? Interruption::powerContextChanged :
            elapsedMs>maxComparableWindowMs ? Interruption::windowTooLong : Interruption::none;
        const bool interrupted=reason!=Interruption::none;
        const bool boundary=interrupted&&reason!=interruption_;
        const Window result{describe(reason),boundary,boundary?describe(interruption_):nullptr,
            startReadyPower,!interrupted&&observe(next)};
        startReadyPower=readyPower;
        interruption_=reason;
        if(interrupted)flags=0;
        return result;
    }
    bool observe(unsigned next) noexcept {
        if (flags == next) return false;
        flags = next;
        return true;
    }
};
}
