#pragma once
#include "json.hpp"
#include <initializer_list>
#include <string>
#include <string_view>
#include <utility>

// Only the ordinary log argument is projected. Full snapshots, history and
// exports retain their diagnostic objects; this policy never infers Running.
namespace ymcc::steamlink::logpolicy {
using Json = nlohmann::json;
inline constexpr unsigned bindingStageExtraReportLimit = 16;

inline bool knownRunningLossHintV1(const Json& value) {
    if (!value.is_string()) return false;
    const auto& label = value.get_ref<const std::string&>();
    for (const auto* known : {"power-changed", "owner-unavailable", "active-observe-requested",
        "startup-pending", "scope-refused", "selection-changed", "worker-busy", "binding-refused",
        "no-deferred-wake", "relay-already-used", "wake-not-current", "wake-not-admitted",
        "wake-operation-refused", "wake-proof-unavailable", "capture-or-selection-changed",
        "wake-relay-requested", "loss-pending", "queue-full", "loss-queued", "hint-exception"})
        if (label == known) return true;
    return false;
}

inline bool knownBindingStageV1(const Json& value) {
    if (!value.is_string()) return false;
    const auto& stage = value.get_ref<const std::string&>();
    for (const auto* known : {"selection-unavailable", "client-unavailable", "session-unavailable",
        "selection-qualified-no-game", "selection-cached-empty", "selection-observation-pending",
        "selection-observation-unavailable", "selection-cache-rejected", "selection-power-not-ready",
        "selection-shutting-down", "selection-cache-identity-incomplete", "selection-cache-rules-epoch-unverified",
        "selection-cache-power-generation-unverified", "selection-cache-current-observation-incomplete",
        "selection-cache-current-identity-differs",
        "window-unavailable", "window-no-eligible-candidate", "window-candidate-rejected",
        "window-enumeration-incomplete", "window-lookup-owned-candidates-filtered",
        "window-lookup-background-monitor", "window-lookup-tool-style",
        "window-lookup-cloaked", "window-lookup-rect-unavailable-or-empty",
        "window-lookup-mixed-filters",
        "window-invalid-or-self", "window-owner-not-confirmed", "window-background-monitor",
        "window-tool-style", "window-cloaked", "window-rect-unavailable-or-empty",
        "association-unavailable", "selection-changed", "revoked-original",
        "association-tracker-incomplete", "association-target-not-tracked",
        "association-game-id-unavailable", "association-original-evidence-unavailable",
        "revocation-capacity", "client-pin-unavailable", "game-pin-unavailable", "tracker-unavailable",
        "pre-bind-tracker-incomplete", "pre-bind-target-not-tracked", "pre-bind-game-id-unavailable",
        "original-association-unavailable", "client-changed", "config-changed", "power-not-ready",
        "begin-refused", "binding-started"})
        if (stage == known) return true;
    return false;
}

inline void noteBindingStageV1(Json& binding, const char* stage) noexcept {
    try { binding["stageV1"] = stage; } catch (...) {}
}

inline void noteSelectionReadCheckpointV1(Json& binding, const char* checkpoint) noexcept {
    try { binding["selectionReadCheckpointV1"] = checkpoint; } catch (...) {}
}

inline void notePreBindTrackerReadV1(Json& binding, const char* refusal, const Json& trackerLog) noexcept {
    try {
        if (!refusal || !trackerLog.is_object()) return;
        const std::string_view stage(refusal);
        if (stage != "pre-bind-tracker-incomplete" && stage != "pre-bind-target-not-tracked" &&
            stage != "pre-bind-game-id-unavailable" && stage != "original-association-unavailable") return;
        Json read = Json::object();
        for (const auto* key : {"available", "truncated"}) {
            const auto field = trackerLog.find(key);
            if (field != trackerLog.end() && field->is_boolean()) read[key] = *field;
        }
        const auto sourceReason = trackerLog.find("reason");
        if (sourceReason != trackerLog.end() && sourceReason->is_string()) {
            for (const auto* allowed : {"missing-or-not-regular-file", "read-denied", "size-unavailable",
                "read-failed", "steam-source-context-changed", "steam-source-identity-unavailable",
                "steam-source-request-invalid", "steam-source-sequence-exhausted", "read-exception"}) {
                if (*sourceReason == allowed) { read["reason"] = *sourceReason; break; }
            }
        }
        const auto error = trackerLog.find("win32Error");
        if (error != trackerLog.end() && error->is_number_unsigned() &&
            error->get<Json::number_unsigned_t>() <= 0xffffffffULL) read["win32Error"] = *error;
        const auto fresh = trackerLog.find("sharedFresh");
        if (fresh != trackerLog.end() && fresh->is_object()) {
            const auto step = fresh->find("stage"), reason = fresh->find("reason");
            if (step != fresh->end() && reason != fresh->end() && step->is_string() && reason->is_string() &&
                step->get_ref<const std::string&>().size() <= 64 && reason->get_ref<const std::string&>().size() <= 64)
                read["sharedFresh"] = {{"stage", *step}, {"reason", *reason}};
        }
        if (!read.empty()) binding["preBindTrackerReadV1"] = std::move(read);
    } catch (...) {}
}

inline bool isSelectionRecheckStageV1(const Json& stage) {
    return knownBindingStageV1(stage) && (stage == "selection-changed" ||
        stage.get_ref<const std::string&>().compare(0, 16, "selection-cache-") == 0);
}

inline bool validSelectionReadCheckpointV1(const Json& stage, const Json& checkpoint) {
    if (!knownBindingStageV1(stage) || stage == "selection-changed") return false;
    const auto& label = stage.get_ref<const std::string&>();
    return label.compare(0, 10, "selection-") == 0 &&
        (checkpoint == "before-client-discovery" ||
         (checkpoint == "after-client-discovery" && stage != "selection-qualified-no-game"));
}

inline Json compact(const Json& detail) {
    const auto copy = [](const Json& source, Json& target, std::initializer_list<const char*> keys) {
        if (!source.is_object()) return;
        for (const auto* key : keys) {
            const auto it = source.find(key);
            if (it == source.end()) continue;
            if (it->is_null() || it->is_boolean() || it->is_number_integer() ||
                (it->is_string() && it->get_ref<const std::string&>().size() <= 256)) target[key] = *it;
        }
    };
    const auto exactString = [](const Json& source, Json& target, const char* key) {
        if (!source.is_object()) return;
        const auto it = source.find(key);
        if (it != source.end() && it->is_string() && it->get_ref<const std::string&>().size() <= 256)
            target[key] = *it; // Never round-trip a full GameID through a number.
    };
    Json out = Json::object();
    copy(detail, out, {"schemaVersion", "implementation", "readOnly", "evidenceScope",
        "repairAuthorized", "postWakeRetargetAllowed", "gameInputVerified", "continueButtonVerified",
        "steamWrites", "gameLaunches", "focusWrites", "deviceWrites", "sleepWrites",
        "phase", "reason", "linked", "contactConnected", "transportConnected", "active", "terminal",
        "linkSerial", "configEpoch", "observationSequence", "observedAtTick", "dueTick", "readFailures",
        "appid", "originalPid", "originalCreated", "verifiedReadAvailable",
        "gameIdentitySame", "steamIdentitySame", "accountMatched", "trackerExact", "nativePrimaryExact",
        "ymccSinglePidAccepted", "nativeOverviewAssociated"});
    exactString(detail, out, "trackerGameIdExactString");
    const auto hint = detail.find("runningLossHintV1");
    if (hint != detail.end() && knownRunningLossHintV1(*hint)) {
        try { out.emplace("runningLossHintV1", *hint); } catch (...) {}
    }
    const auto binding = detail.find("binding");
    if (binding != detail.end() && binding->is_object()) {
        const auto stage = binding->find("stageV1");
        if (stage != binding->end() && knownBindingStageV1(*stage)) {
            try { out.emplace("bindingStageV1", *stage); } catch (...) {}
            const auto checkpoint = binding->find("selectionReadCheckpointV1"), readReason = binding->find("reason");
            if (checkpoint != binding->end() && readReason != binding->end() &&
                *readReason == "running-link-selected-target-unavailable" && !binding->contains("selection") &&
                validSelectionReadCheckpointV1(*stage, *checkpoint))
                out.emplace("bindingSelectionReadCheckpointV1", *checkpoint);
            if (isSelectionRecheckStageV1(*stage)) {
                const auto reason = binding->find("reason");
                if (reason != binding->end()) {
                    if (*reason == "running-link-selected-identity-changed")
                        out.emplace("bindingSelectionRecheckV1", "after-association");
                    else if (*reason == "running-link-selected-final-check-refused")
                        out.emplace("bindingSelectionRecheckV1", "before-binding");
                }
            }
        }
    }
    const auto child = [&](const char* key, std::initializer_list<const char*> keys) {
        const auto it = detail.find(key);
        if (it != detail.end() && it->is_object()) copy(*it, out[key] = Json::object(), keys);
    };
    child("startupLaunchCapture", {"known", "retired", "retirementReason", "status", "sourceRevision",
        "considered", "captured", "reused", "retained", "actionAuthority", "currentEvidenceProven",
        "attemptCount", "firstAttemptAtTick", "lastAttemptAtTick", "lastDurationMs",
        "lastDirectoryAtTick", "discoveryStartedAtTick", "discoveryFinishedAtTick", "discoveryDurationMs",
        "diagnosticReportsRemaining",
        "clientDiscoveryOutcome","clientDiscoverySessionReason","clientDiscoveryReplyReason","clientDiscoveryReplyStage","clientDiscoveryReplyStatus","clientDiscoveryMutationStatus"});
    const auto startup=detail.find("startupLaunchCapture");
    if(startup!=detail.end()&&startup->is_object()){
        const auto rejected=startup->find("firstRejectedRow");
        if(rejected!=startup->end()&&rejected->is_object())
            copy(*rejected,out["startupLaunchCapture"]["firstRejectedRow"]=Json::object(),{"pid","reason","openError"});
    }
    child("qualifiedOriginalGroupRoleRead", {"schema", "actionAuthority", "stage", "scopeAvailable", "readerReturned", "typedAvailable", "readerFieldsKnown"});
    const auto roleRead=detail.find("qualifiedOriginalGroupRoleRead");
    if(roleRead!=detail.end()&&roleRead->is_object()){
        const auto reader=roleRead->find("reader");
        if(reader!=roleRead->end()&&reader->is_object())copy(*reader,out["qualifiedOriginalGroupRoleRead"]["reader"] = Json::object(),
            {"status", "reason", "available", "matchingTargetRecordCount", "primaryLivenessPid", "foregroundComparisonPid", "originalPrimaryMatched", "readCalls", "readBytes"});
    }
    child("qualifiedOriginalGroupRoles", {"source", "available", "current", "primaryPid", "foregroundPid",
        "nativePrimaryExact", "nativeForegroundExact", "actionAuthority"});
    child("originalGame", {"pid", "created", "windowsSession"});
    child("steamClient", {"pid", "created"});
    child("tracker", {"complete", "status", "appid"});
    const auto tracker = detail.find("tracker");
    if (tracker != detail.end() && tracker->is_object())
        exactString(*tracker, out["tracker"], "gameIdExactString");
    // Keep the native Running witness and its unknown/failure status, but omit
    // receipts, callback inventories and nested event payloads.
    child("nativeAppLifetimeFeedback", {"implementation", "authority", "available", "reason",
        "eventRelation", "instanceRelation", "originalAppRunningKnown", "originalAppRunning",
        "latestEventSequence", "originalEventCount", "otherAppEventCount", "schemaInvalidEvents"});
    return out;
}
} // namespace ymcc::steamlink::logpolicy
