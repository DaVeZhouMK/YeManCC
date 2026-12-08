#include "fan_resume_evidence.h"
#include <iostream>
using namespace ymcc::fan_session;
static int checks = 0;
static int failures = 0;
static void check(bool ok, const char* message) { ++checks; if (!ok) { ++failures; std::cerr << "FAIL " << message << '\n'; } }
int main() {
    using nlohmann::json;
    const auto base = json{{"state", "Ready"}, {"powerState", "On"}, {"resumePhase", "Ready"},
        {"resumePhaseGeneration", 2}, {"powerOperationGeneration", 2}, {"powerOperationStatus", "completed"},
        {"openCalled", true}, {"openEventsCalled", true}, {"controlAccepting", true},
        {"unknownState", false}, {"hcCloseCleanupPending", false}, {"fanCapabilitySupported", true}};
    auto evaluate = [&](json state) { ResumeReply r; check(parseResumeReply(json{{"ok", true}, {"state", state}}.dump(), &r), "valid response parsed"); return classifyResumeReply(r, 2); };
    check(evaluate(base) == ResumeVerdict::Recovered, "current complete session accepted");
    for (const auto status : {"pending", "executing", "failed", "superseded"}) {
        auto state = base; state["powerOperationStatus"] = status;
        check(evaluate(state) != ResumeVerdict::Recovered, "Ready cannot override operation");
    }
    for (const auto phase : {"Suspending", "Suspended", "Resuming"}) {
        auto state = base; state["powerState"] = phase;
        check(evaluate(state) != ResumeVerdict::Recovered, "Ready cannot override power transition");
    }
    for (const auto field : {"controlAccepting", "openCalled", "openEventsCalled", "fanCapabilitySupported"}) {
        auto state = base; state[field] = false; check(evaluate(state) != ResumeVerdict::Recovered, "explicit false veto");
    }
    for (const auto field : {"unknownState", "hcCloseCleanupPending"}) {
        auto state = base; state[field] = true; check(evaluate(state) == ResumeVerdict::Failed, "fault/cleanup veto");
    }
    for (long long target = 1; target <= 70; ++target) {
        for (long long actual = 0; actual <= 71; ++actual) {
            auto state = base; state["resumePhaseGeneration"] = actual; state["powerOperationGeneration"] = actual;
            ResumeReply reply; check(parseResumeReply(json{{"state", state}}.dump(), &reply), "matrix response parsed");
            check((classifyResumeReply(reply, static_cast<std::uint64_t>(target)) == ResumeVerdict::Recovered) == (actual == target), "exact-generation matrix");
        }
    }
    // The producer derives both the envelope and state phase from its snapshot.
    // A contradictory phase must not make a stale Ready label authoritative.
    for (const auto phase : {"Resuming", "Suspended", "Suspending", "AwaitingCloseCleanup", "FaultLocked", "AwaitingControl", "future-phase"}) {
        auto state = base;
        state["resumePhase"] = phase;
        check(evaluate(state) == ResumeVerdict::Pending, "explicit non-Ready state phase vetoes Ready label");
        ResumeReply reply;
        check(parseResumeReplyValue(json{{"ok", true}, {"resumePhase", "Ready"}, {"state", state}}, &reply), "contradictory state phase parsed");
        check(!reply.ready && classifyResumeReply(reply, 2) == ResumeVerdict::Pending, "outer Ready cannot mask explicit non-Ready state phase");
        check(parseResumeReplyValue(json{{"ok", true}, {"resumePhase", phase}, {"state", base}}, &reply), "contradictory outer phase parsed");
        check(!reply.ready && classifyResumeReply(reply, 2) == ResumeVerdict::Pending, "explicit non-Ready outer phase vetoes state Ready");
    }
    auto conflict = base; conflict["powerOperationGeneration"] = 3;
    check(evaluate(conflict) == ResumeVerdict::Failed, "contradictory generations denied");
    auto noWork = base; noWork["state"] = "AwaitingControl"; noWork["resumePhase"] = "AwaitingControl"; noWork["powerOperationOutcome"] = "await-user";
    check(evaluate(noWork) == ResumeVerdict::NoWork, "empty restore is no-work, not recovered");
    ResumeReply noWorkReply;
    auto hiddenTransition = noWork; hiddenTransition["resumePhase"] = "Resuming";
    check(parseResumeReplyValue(json{{"ok", true}, {"resumePhase", "AwaitingControl"}, {"state", hiddenTransition}}, &noWorkReply), "contradictory no-work snapshot parsed");
    check(classifyResumeReply(noWorkReply, 2) == ResumeVerdict::Pending, "outer AwaitingControl cannot mask an explicit state transition");
    check(parseResumeReplyValue(json{{"ok", true}, {"resumePhase", "Ready"}, {"state", noWork}}, &noWorkReply), "contradictory no-work envelope parsed");
    check(classifyResumeReply(noWorkReply, 2) == ResumeVerdict::Pending, "outer Ready cannot settle state AwaitingControl");
    ResumeReply r;
    check(parseResumeReply(R"({"state":{"state":"Ready","unknownState":false,"hcCloseCleanupPending":false}})", &r), "legacy parsed");
    check(classifyResumeReply(r, 2) == ResumeVerdict::Recovered, "legacy absent fields remain compatible");
    check(parseResumeReply(R"({"state":{"state":"Ready","powerOperationStatus":null}})", &r), "nullable status parsed atomically");
    for (const auto field : {"resumePhaseGeneration", "powerOperationGeneration", "controlAccepting", "openCalled", "openEventsCalled", "unknownState"}) {
        auto malformed = base; malformed[field] = "wrong-type";
        check(!parseResumeReply(json{{"resumeAccepted", true}, {"state", malformed}}.dump(), &r), "malformed parse rejected");
        check(!r.parsed && !r.accepted && !r.ready, "partial flags never escape parser");
    }
    for (const auto value : {json(-1), json(1.5), json(nullptr), json("2")}) {
        auto state = base; state["resumePhaseGeneration"] = value;
        check(!parseResumeReply(json{{"state", state}}.dump(), &r), "invalid generation rejected");
        check(!r.parsed, "invalid generation cannot become a receipt");
    }
    for (const auto code : {"HC_RESUME_RESULT_EXPIRED", "HC_RESUME_SUPERSEDED", "HC_RESUME_REBUILD_FAILED", "API_SESSION_REQUIRED", "FAN_UNSUPPORTED"}) {
        check(parseResumeReply(json{{"state", base}, {"error", {{"code", code}}}}.dump(), &r), "error parsed");
        check(classifyResumeReply(r, 2) != ResumeVerdict::Recovered, "error overrides Ready");
    }
    for (const bool withNoop : {false, true}) {
        const auto denied = json{{"ok", false}, {"resumeNoop", withNoop}, {"state", base}};
        check(parseResumeReply(denied.dump(), &r), "explicit false retains parseable denial evidence");
        check(!r.ready && classifyResumeReply(r, 2) == ResumeVerdict::Failed, "explicit false cannot become Ready or no-work");
    }
    check(parseResumeReplyValue(json{{"ok", true}, {"state", base}}, &r) && r.ready, "already parsed JSON uses the same classifier input");
    check(!parseResumeReplyValue(json{{"ok", "true"}, {"resumeAccepted", true}, {"state", base}}, &r), "wrong-type top-level ok rejected");
    check(!r.parsed && !r.accepted && !r.ready, "wrong top-level ok cannot leave partial flags");
    check(parseResumeReplyValue(json{{"ok", false}, {"error", {{"code", "HC_RESUME_SUPERSEDED"}}}, {"state", base}}, &r), "false envelope keeps original explicit error code");
    check(classifyResumeReply(r, 2) == ResumeVerdict::Superseded, "explicit superseded retains terminal priority");
    check(isTerminalResumeRejection(401, ResumeReply{}), "401 never waits");
    check(isTerminalResumeRejection(403, ResumeReply{}), "403 never waits");
    ResumeReply transient; transient.errorCode = "POWER_RESUMING";
    check(!isTerminalResumeRejection(409, transient), "genuine resume transient stays bounded");
    for (const auto code : {"HC_RESUME_REBUILD_FAILED", "API_SESSION_REQUIRED", "FAN_UNSUPPORTED", "FAN_ROUTE_CONFLICT"}) {
        ResumeReply rejected; rejected.errorCode = code;
        check(isTerminalResumeRejection(409, rejected), "known rejection never becomes a Ready deadline");
    }
    std::cout << "{\"ok\":" << (failures ? "false" : "true") << ",\"checks\":" << checks << ",\"hardwareCalls\":0,\"networkCalls\":0,\"productionHeader\":\"fan_resume_evidence.h\"}\n";
    return failures ? 1 : 0;
}
