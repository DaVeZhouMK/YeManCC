// Execute extracted production functions; only surrounding OS metadata and log roots are fixtures.
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <charconv>
#include <cstdint>
#include <deque>
#include <functional>
#include "steam_game_link_log_policy.h"
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <iterator>
#include <memory>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>
#include "json.hpp"
#include "log_frequency_policy.h"
#include "log_snapshot_state.h"
#include "sleep_fact_log_record.h"
#include "log_jsonl_boundary.h"
#include "steam_overlay_provider_cache_diagnostic.h"
#include "gamepad_driver_setup.h"
#include "hidhide_snapshot_target_log.h"
#include "oem_key_catalog_log.h"
#include "screen_touchpad_log_scope.h"
using json = nlohmann::json;
namespace fspath = std::filesystem;
static fspath::path fixtureRoot;
static std::wstring yemancc_data_dir() { return fixtureRoot.wstring(); }
static std::wstring app_data_dir() { return fixtureRoot.wstring(); }
static HWND g_hwnd = nullptr;
enum class PowerLifecycle { Ready };
static std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
static const char* powerLifecycleName(PowerLifecycle) { return "ready-fixture"; }
static std::atomic<unsigned long long> g_powerGeneration{1};
static std::atomic<bool> g_sleepRecoveryAutoEnabled{true};
static std::atomic<unsigned long long> g_sleepRecoveryAutoConfigEpoch{1};
static std::atomic<bool> g_domainLogEnabled[2]{};
// Domain mirrors are outside this consumer; no domain files/configuration are opened.
static void mirrorLifecycleToDomains(const char*, const json&) {}
static std::mutex g_nativeLifecycleLogMx;
static std::ofstream g_nativeLifecycleLog, g_nativeDetailLog;
static uint32_t g_nativeLifecycleFrameWrites = 0, g_nativeDetailWrites = 0;
static ULONGLONG g_nativeDetailLastFlushTick = 0;
static constexpr unsigned long long kLogMaxBytes = 5ull * 1024ull * 1024ull;
static void rotateOneLogFile(const std::wstring&, unsigned long long = kLogMaxBytes);
// Existing sidecar observers and InputHost dispatch are outside this consumer.
static void modelAdaptationObserveRecord(const char*,const json&) noexcept {}
static void virtualAdaptationObserveRecord(const char*,const json&) noexcept {}
namespace ymcc::inputHost::diagnostics {struct Scope {static bool active() noexcept{return false;}};}
static bool domainLogEnabled(const char*) {return false;}
static void inputHostDeferNativeDiagnostic(const char*,json,bool,bool=false) noexcept {}
using HidHideQuarantineResultLog = ymcc::logging::HidHideQuarantineResultLogState;
#include "extracted-startup-type.h"
#include "extracted-main.h"
namespace SteamGameLink {
#include "extracted-publish.h"
}
static json checks = json::array();
static void check(const char* name, bool pass) { checks.push_back({{"name", name}, {"pass", pass}}); }
static std::vector<json> rows(const wchar_t* name) {
    if (g_nativeLifecycleLog.is_open()) g_nativeLifecycleLog.flush();
    if (g_nativeDetailLog.is_open()) g_nativeDetailLog.flush();
    std::ifstream input(fixtureRoot / name); std::string line; std::vector<json> out;
    while (std::getline(input, line)) if (!line.empty()) out.push_back(json::parse(line));
    return out;
}
static std::shared_ptr<SteamGameLink::Control> scenario(const fspath::path& root, const char* name, bool detail = false) {
    g_nativeLifecycleLog.close(); g_nativeLifecycleLog.clear();
    g_nativeDetailLog.close(); g_nativeDetailLog.clear();
    g_nativeLifecycleFrameWrites = g_nativeDetailWrites = 0; g_nativeDetailLastFlushTick = 0;
    g_domainLogEnabled[1].store(detail); fixtureRoot = root / name;
    fspath::create_directories(fixtureRoot);
    auto current = std::make_shared<SteamGameLink::Control>();
    SteamGameLink::control = current;
    return current;
}
static json idle() { return {{"phase", "idle"}, {"reason", "waiting-unique-original-instance"}, {"linked", false}, {"active", false}}; }
int main(int argc, char** argv) {
    if (argc < 2) return 2;
    const fspath::path root = fspath::u8path(argv[1]);
    const bool ordinaryOnly = argc > 2 && std::string(argv[2]) == "--ordinary-only";
    {
        auto c = scenario(root, "ordinary-off");
        const auto value = idle();
        const auto lane = ymcc::logging::nativeLane(nativeLifecycleEventIsBase("steam-game-link-state"),
            nativeLifecycleRecordIsStreaming("steam-game-link-state", value), g_domainLogEnabled[1].load());
        check("ordinary-gate-off-selects-event-lane", lane == ymcc::logging::NativeLane::event);
        SteamGameLink::publish(c, value, true);
        const auto baseRows = rows(L"native-lifecycle.log");
        check("ordinary-gate-off-publish-reaches-native-file", baseRows.size() == 1 && baseRows[0].value("event", "") == "steam-game-link-state");
        check("ordinary-gate-off-no-detailed-file", !fspath::exists(fixtureRoot / L"native-detail.log"));
        check("ordinary-gate-off-does-not-claim-contact", baseRows.size() == 1 && !baseRows[0].value("contactConnected", true) && !baseRows[0].value("transportConnected", true));
    }
    if (!ordinaryOnly) {
        {
            auto c = scenario(root, "running-loss-hint");
            json detail = {{"phase", "contact-degraded"}, {"reason", "same-original-contact-steam-not-running"},
                {"linked", false}, {"active", true}, {"runningLossHintV1", "wake-not-admitted"}};
            SteamGameLink::publish(c, detail, true);
            detail["runningLossHintV1"] = "wake-relay-requested";
            SteamGameLink::publish(c, detail, false);
            const auto first = rows(L"native-lifecycle.log");
            check("running-loss-preserves-log-cadence", first.size() == 1 &&
                first[0].value("runningLossHintV1", "") == "wake-not-admitted" &&
                c->snapshot.value("runningLossHintV1", "") == "wake-relay-requested" && c->history.size() == 1);
            detail["runningLossHintV1"] = "private-path";
            SteamGameLink::publish(c, detail, true);
            const auto logged = rows(L"native-lifecycle.log");
            check("running-loss-rejects-unknown-labels", logged.size() == 2 && !logged.back().contains("runningLossHintV1") &&
                !ymcc::steamlink::logpolicy::compact(detail).contains("runningLossHintV1") &&
                !nativeSteamGameLinkLogDetail(detail).contains("runningLossHintV1"));
            detail["runningLossHintV1"] = {{"path", "private-path"}};
            check("running-loss-rejects-nested-data", !ymcc::steamlink::logpolicy::compact(detail).contains("runningLossHintV1") &&
                !nativeSteamGameLinkLogDetail(detail).contains("runningLossHintV1"));
        }
        {
            scenario(root, "key-feedback-asset-failure");
            appendNativeLifecycleLog("key-feedback-sound-unavailable",
                {{"file", "deck_ui_into_game_detail.wav"}, {"assetFailureV1", "open-failed"}});
            const auto log = rows(L"native-lifecycle.log");
            check("key-feedback-asset-failure-survives-detail-off", log.size() == 1 &&
                  log[0].value("event", "") == "key-feedback-sound-unavailable" &&
                  log[0].value("assetFailureV1", "") == "open-failed" && !fspath::exists(fixtureRoot / L"native-detail.log"));
        }
        for (const bool detail : {false, true}) {
            scenario(root, detail ? "key-feedback-output-detail-on" : "key-feedback-output-detail-off", detail);
            appendNativeLifecycleLog("key-feedback-output-failure",
                {{"outputFailureV1", "stream-start"}, {"hresult", 0x88890004u}});
            const auto log = rows(L"native-lifecycle.log");
            check(detail ? "output-failure-detail-on-stays-resident" : "output-failure-survives-detail-off",
                  log.size() == 1 && log[0].value("outputFailureV1", "") == "stream-start" &&
                  log[0].value("hresult", 0u) == 0x88890004u && !fspath::exists(fixtureRoot / L"native-detail.log"));
        }
        {
            auto c = scenario(root, "binding-stage");
            auto detail = idle();
            detail["binding"] = {{"stageV1", "window-unavailable"}, {"selection", {{"path", "private-path"}}}};
            SteamGameLink::publish(c, detail, true);
            detail["binding"]["stageV1"] = "private-path";
            SteamGameLink::publish(c, detail, false);
            const auto unchanged = rows(L"native-lifecycle.log");
            SteamGameLink::publish(c, detail, true);
            const auto all = rows(L"native-lifecycle.log");
            check("binding-stage-survives-both-log-projections", unchanged.size() == 1 && unchanged[0].value("bindingStageV1", "") == "window-unavailable");
            check("binding-stage-does-not-leak-raw-binding", unchanged.size() == 1 && !unchanged[0].contains("binding") && unchanged[0].dump().find("private-path") == std::string::npos);
            check("binding-stage-unknown-is-omitted", all.size() == 2 && !all[1].contains("bindingStageV1"));
            check("binding-stage-does-not-replace-original-snapshot", c->snapshot["binding"] == detail["binding"]);
            auto expectedRows = all.size();
            detail["binding"]["stageV1"] = "selection-cache-rules-epoch-unverified";
            for (const auto& [reason, checkpoint] : {std::pair{"running-link-selected-identity-changed", "after-association"},
                    std::pair{"running-link-selected-final-check-refused", "before-binding"}}) {
                detail["binding"]["reason"] = reason;
                SteamGameLink::publish(c, detail, true);
                const auto updated = rows(L"native-lifecycle.log");
                check(checkpoint, updated.size() == ++expectedRows && updated.back().value("bindingSelectionRecheckV1", "") == checkpoint &&
                    updated.back().contains("logPublicationV1") && !updated.back().contains("binding"));
            }
            for (const auto* stage : {"window-no-eligible-candidate", "window-candidate-rejected",
                    "window-invalid-or-self", "window-owner-not-confirmed", "window-background-monitor",
                    "window-tool-style", "window-cloaked", "window-rect-unavailable-or-empty"}) {
                detail["binding"]["stageV1"] = stage;
                SteamGameLink::publish(c, detail, true);
                const auto updated = rows(L"native-lifecycle.log");
                check(stage, updated.size() == ++expectedRows && updated.back().value("bindingStageV1", "") == stage &&
                             !updated.back().contains("binding") && !updated.back().contains("bindingSelectionRecheckV1") &&
                             !fspath::exists(fixtureRoot / L"native-detail.log"));
            }
        }
        {
            auto c = scenario(root, "same-phase-refusal");
            auto refused = idle();
            refused["binding"] = {{"stageV1", "selection-unavailable"}};
            c->startupCaptureDiagnostic.logPending = true;
            SteamGameLink::publish(c, refused, false);
            const auto startup = rows(L"native-lifecycle.log");
            check("refusal-change-reuses-startup-receipt", startup.size() == 1 &&
                  startup.back().value("publicationCauseV1", 0) == 2 && c->bindingStageExtraReportsRemaining == 16);
            refused["binding"]["stageV1"] = "window-cloaked";
            SteamGameLink::publish(c, refused, false);
            for (unsigned i = 0; i < 1000; ++i) SteamGameLink::publish(c, refused, false);
            const auto edge = rows(L"native-lifecycle.log");
            check("same-phase-refusal-change-logs-without-heartbeat", edge.size() == 2 &&
                  edge.back().value("publicationCauseV1", 0) == 4 && edge.back().value("bindingStageV1", "") == "window-cloaked");
            check("same-phase-refusal-change-retains-previous-stage", edge.size() == 2 &&
                  edge.back().value("previousBindingStageV1", "") == "selection-unavailable" &&
                  !edge.front().contains("previousBindingStageV1") && !c->snapshot.contains("previousBindingStageV1"));
            for (unsigned i = 0; i < 32; ++i) {
                refused["binding"]["stageV1"] = i % 2 ? "window-cloaked" : "window-tool-style";
                SteamGameLink::publish(c, refused, false);
            }
            check("refusal-change-budget-does-not-grow-history", rows(L"native-lifecycle.log").size() == 17 &&
                  c->history.empty() && !c->bindingStageExtraReportsRemaining && !fspath::exists(fixtureRoot / L"native-detail.log"));
            SteamGameLink::publish(c, refused, true);
            const auto final = rows(L"native-lifecycle.log");
            check("refusal-change-budget-does-not-block-state-receipt", final.size() == 18 &&
                  final.back().value("publicationCauseV1", 0) == 1 && !final.back().contains("previousBindingStageV1") &&
                  c->history.size() == 1);
            bool slots = final.size() == 18 && !final.front().contains("bindingStageReportSlotV1") &&
                !final.back().contains("bindingStageReportSlotV1");
            for (unsigned i = 1; slots && i <= 16; ++i)
                slots = final[i].value("publicationCauseV1", 0) == 4 && final[i].value("bindingStageReportSlotV1", 0u) == i;
            check("refusal-change-slots-number-only-extra-receipts", slots);
            const auto id = std::to_string(c->bindingStageControlId);
            check("refusal-control-id-stays-on-its-sixteen-extra-rows", slots && id != "0" &&
                  !final.front().contains("bindingStageControlIdV1") && !final.back().contains("bindingStageControlIdV1") &&
                  !c->snapshot.contains("bindingStageControlIdV1") &&
                  std::all_of(final.begin()+1, final.end()-1, [&](const json& row) {
                      return row.value("bindingStageControlIdV1", "") == id;
                  }));
            auto successor = scenario(root, "same-phase-refusal-successor");
            SteamGameLink::publish(successor, refused, false);
            const auto successorRows = rows(L"native-lifecycle.log");
            check("successor-control-starts-at-slot-one-with-new-id", successorRows.size() == 1 &&
                  successorRows.front().value("bindingStageReportSlotV1", 0) == 1 &&
                  successorRows.front().value("bindingStageControlIdV1", "") == std::to_string(successor->bindingStageControlId) &&
                  successor->bindingStageControlId != c->bindingStageControlId);
        }
        {
            auto c = scenario(root, "no-periodic-logging");
            SteamGameLink::publish(c, idle(), true);
            for (unsigned i = 0; i < 10000; ++i) {
                auto next = idle(); next["observationSequence"] = std::to_string(i); next["dueTick"] = i + 5000;
                SteamGameLink::publish(c, std::move(next), false);
            }
            check("10000-unchanged-publishes-emit-no-extra-rows", rows(L"native-lifecycle.log").size() == 1);
            check("unchanged-publish-still-refreshes-snapshot", c->snapshot["observationSequence"] == "9999");
            check("unchanged-publish-does-not-grow-history", c->history.size() == 1);
            auto changed = idle(); changed["phase"] = "degraded"; changed["reason"] = "transport-unavailable";
            SteamGameLink::publish(c, changed, true);
            const auto log = rows(L"native-lifecycle.log");
            check("actual-state-edge-is-preserved", log.size() == 2 && log.back()["phase"] == "degraded");
        }
        {
            auto c = scenario(root, "snapshot-history-bound");
            for (unsigned i = 0; i < 40; ++i) { auto next = idle(); next["reason"] = "fixture-edge-" + std::to_string(i); SteamGameLink::publish(c, next, true); }
            const auto log = rows(L"native-lifecycle.log");
            check("production-history-ring-stays-at-16", c->history.size() == 16 && SteamGameLink::get()["history"].size() == 16);
            check("logged-state-never-nests-snapshot-history", log.size() == 40 && std::all_of(log.begin(), log.end(), [](const json& row) { return !row.contains("history"); }));
        }
        {
            auto c = scenario(root, "privacy-and-diagnostics");
            const std::string secret = "FOREIGN_TARGET_SENTINEL";
            auto detail = idle();
            detail["originalGame"] = {{"pid", 1234}, {"created", "12345678901234567"}, {"windowsSession", 1}, {"path", secret}};
            detail["steamClient"] = {{"pid", 2345}, {"created", "23456789012345678"}, {"root", secret}, {"account", secret}};
            detail["binding"] = {{"candidates", json::array({secret})}};
            detail["sharedCandidate"] = {{"pid", secret}}; detail["osForeground"] = {{"pid", secret}};
            detail["steamUI"] = {{"focusables", json::array({secret})}, {"raw", std::string(2 * 1024 * 1024, 'x')}};
            detail["overlayPopupCacheDiagnostic"] = {{"available", true}, {"popupCount", 2}, {"pidCandidates", json::array({secret})}, {"expectedPidCandidateMatch", false}, {"steamContactVerified", false}};
            detail["overlayProviderCacheDiagnostic"] = {{"available", true}, {"originalPid", 1234}, {"fullGameIdExactString", "18446744069414584320"},
                {"targetMembership", "present-in-two-cache-reads"}, {"originalIdentityBracketMatched", true}, {"steamContactVerified", false}, {"foreignRows", json::array({secret})},
                {"targetFieldsTagged", {{"m_unPID", {{"rawType", "number"}, {"value", 1234}, {"extra", secret}}}, {"m_gameID", {{"rawType", "bigint"}, {"value", "18446744069414584320"}}}, {"foreign", secret}}}};
            detail["nativeAppLifetimeFeedback"] = {{"latestEventSequence", 7}, {"lastEvent", {{"otherPid", secret}}}};
            // Ordinary publication intentionally omits rich diagnostic objects.
            SteamGameLink::publish(c, detail, false);
            const auto ordinary = ymcc::steamlink::logpolicy::compact(detail);
            check("privacy-and-diagnostics-ordinary-projection-omits-rich-objects", !ordinary.contains("overlayPopupCacheDiagnostic") && !ordinary.contains("overlayProviderCacheDiagnostic"));
            // Preserve the original rich-field assertions on the real direct writer.
            appendNativeLifecycleLog("steam-game-link-state", SteamGameLink::get());
            const auto log = rows(L"native-lifecycle.log"); check("privacy-fixture-actually-emitted", log.size() == 1);
            if (!log.empty()) {
                const auto& row = log[0];
                check("foreign-identities-paths-and-raw-ui-do-not-escape", row.dump().find(secret) == std::string::npos && !row.contains("binding") && !row.contains("steamUI"));
                check("only-original-process-identity-is-retained", row["originalGame"]["pid"] == 1234 && row["steamClient"]["pid"] == 2345 && !row["originalGame"].contains("path"));
                check("popup-count-and-match-retained-without-pid-inventory", row["overlayPopupCacheDiagnostic"]["popupCount"] == 2 && !row["overlayPopupCacheDiagnostic"].contains("pidCandidates"));
                check("provider-exact-gameid-and-target-tags-preserved", row["overlayProviderCacheDiagnostic"]["fullGameIdExactString"] == "18446744069414584320" && row["overlayProviderCacheDiagnostic"]["targetFieldsTagged"]["m_unPID"]["value"] == 1234);
                check("diagnostic-membership-never-forges-contact", !row.value("contactConnected", true) && !row["overlayProviderCacheDiagnostic"].value("steamContactVerified", true));
                check("lifetime-edge-sequence-retained", row["nativeAppLifetimeFeedback"]["latestEventSequence"] == 7);
                check("raw-ui-megabytes-do-not-enter-log", row.dump().size() < 8192 + 512);
            }
            check("projection-does-not-mutate-published-snapshot", c->snapshot["steamUI"] == detail["steamUI"] && c->snapshot["binding"] == detail["binding"] && c->snapshot["originalGame"]["path"] == secret);
        }
        {
            auto c = scenario(root, "same-gameid-candidate-privacy");
            auto detail = idle();
            json fields = {{"m_unPID", {{"rawType", "number"}, {"value", 202}}},
                {"m_nBrowserID", {{"rawType", "number"}, {"value", 7}}},
                {"m_eBrowserType", {{"rawType", "number"}, {"value", 1}}},
                {"m_unAppID", {{"rawType", "number"}, {"value", 4131894616ULL}}},
                {"m_gameID", {{"rawType", "bigint"}, {"value", "17746352246272032768"}}},
                {"m_eUIMode", {{"rawType", "number"}, {"value", 4}}}};
            json wire = {{"implementation", "steam-overlay-provider-cache-v1"}, {"readOnly", true},
                {"sourceMatched", true}, {"sourcePathQualified", true}, {"available", true},
                {"reason", "source-qualified-cache-read"}, {"mapEntryCount", 1},
                {"passesComplete", json::array({true, true})},
                {"rows", json::array({{{"entryKey", "17746352246272032768:202"}, {"fields", fields}}})},
                {"snapshotAtomic", false}, {"originalProviderObjectVerified", false},
                {"steamContactVerified", false}, {"actualInputVerified", false},
                {"actualContinueVerified", false}, {"recoveryAdmission", false}};
            detail["overlayProviderCacheDiagnostic"] = ymcc::steamoverlayprovidercache::summarize(
                {{"ok", true}, {"mutated", false}, {"overlayProviderCacheDiagnostic", wire}},
                4131894616ULL, 101, "17746352246272032768");
            detail["overlayProviderCacheDiagnostic"]["originalIdentityBracketMatched"] = true;
            // Inject a private extra only after the production sanitizer. The
            // real log-copy projection must still discard it.
            detail["overlayProviderCacheDiagnostic"]["sameGameIdCandidatesTagged"][0]["private"] = "CANDIDATE_PRIVATE_SENTINEL";
            // Ordinary publication intentionally omits rich diagnostic objects.
            SteamGameLink::publish(c, detail, false);
            const auto ordinary = ymcc::steamlink::logpolicy::compact(detail);
            check("same-gameid-candidate-privacy-ordinary-projection-omits-rich-objects", !ordinary.contains("overlayPopupCacheDiagnostic") && !ordinary.contains("overlayProviderCacheDiagnostic"));
            // Preserve the original rich-field assertions on the real direct writer.
            appendNativeLifecycleLog("steam-game-link-state", SteamGameLink::get()); const auto log = rows(L"native-lifecycle.log");
            check("same-gameid-candidate-gets-base-log", log.size() == 1 && log[0]["overlayProviderCacheDiagnostic"]["sameGameIdCandidatesTagged"][0]["m_unPID"]["value"] == 202);
            check("same-gameid-candidate-private-fields-not-exported", log.size() == 1 && log[0].dump().find("CANDIDATE_PRIVATE_SENTINEL") == std::string::npos);
            check("same-gameid-candidate-does-not-change-target-or-contact", log.size() == 1 && log[0]["overlayProviderCacheDiagnostic"]["targetMembership"] == "absent-in-two-cache-reads" && !log[0].value("contactConnected", true));
#ifdef YMCC_STEAM_LOG_PROJECTION
            detail["overlayProviderCacheDiagnostic"]["originalIdentityBracketMatched"] = false;
            check("same-gameid-candidate-bracket-rejection-removes-tags", !nativeSteamGameLinkLogDetail(detail)["overlayProviderCacheDiagnostic"].contains("sameGameIdCandidatesTagged"));
            detail["overlayProviderCacheDiagnostic"]["originalIdentityBracketMatched"] = true;
            detail["overlayProviderCacheDiagnostic"]["sameGameIdCandidatesTagged"] = json::array({fields, fields, fields});
            check("same-gameid-candidate-array-cap-enforced-at-log", !nativeSteamGameLinkLogDetail(detail)["overlayProviderCacheDiagnostic"].contains("sameGameIdCandidatesTagged"));
#endif
        }
        {
            auto c = scenario(root, "startup-rejection");
            auto detail = idle();
            auto& capture = c->startupCaptureDiagnostic.capture;
            capture.considered = 1;
            capture.rejectedPid = 11336;
            capture.rejection = "process-open-failed";
            capture.openError = 87;
            detail["startupLaunchCapture"] = {{"considered", 1}, {"captured", 0},
                {"firstRejectedRow", {{"pid", 11336}, {"reason", "process-open-failed"},
                    {"openError", 87}, {"unexpected", "private"}}}};
            SteamGameLink::publish(c, detail, true);
            const auto log = rows(L"native-lifecycle.log");
            const json expected = {{"pid", 11336}, {"reason", "process-open-failed"}, {"openError", 87}};
            check("startup-rejection-survives-ordinary-native-log",
                log.size() == 1 && log[0]["startupLaunchCapture"].value("firstRejectedRow", json::object()) == expected);
#ifdef YMCC_STEAM_LOG_PROJECTION
            check("startup-rejection-log-projection-drops-unexpected-fields",
                nativeSteamGameLinkLogDetail(detail)["startupLaunchCapture"]["firstRejectedRow"] == expected);
#endif
        }
        {
            auto c = scenario(root, "escaped-byte-budget");
            auto detail = idle(); const std::string escaped(256, '\x01');
            for (const auto* key : {"linkSerial", "configEpoch", "observationSequence", "observedAtTick", "dueTick", "readFailures", "appid", "trackerGameIdExactString", "originalPid", "originalCreated", "verifiedReadAvailable", "gameIdentitySame", "steamIdentitySame", "accountMatched", "trackerExact", "nativePrimaryExact", "ymccSinglePidAccepted", "nativeOverviewAssociated"}) detail[key] = escaped;
#ifdef YMCC_STEAM_LOG_PROJECTION
            check("production-projection-is-at-most-8192-serialized-bytes", nativeSteamGameLinkLogDetail(detail).dump().size() <= 8192);
#endif
            SteamGameLink::publish(c, detail, true); const auto log = rows(L"native-lifecycle.log");
            check("escaped-byte-budget-has-explicit-omission", log.size() == 1 && log[0].value("logDetailOmitted", "") == "steam-log-byte-budget");
            check("overflow-still-records-factual-status", log.size() == 1 && log[0]["phase"] == "idle" && !log[0].value("contactConnected", true));
            check("overflow-body-bounded-before-native-metadata", log.size() == 1 && log[0].dump().size() < 8192 + 512);
        }
        {
            auto c = scenario(root, "oversized-scalar"); auto detail = idle(); detail["reason"] = std::string(257, 'x');
            detail["overlayProviderCacheDiagnostic"] = {{"targetFieldsTagged", {{"m_gameID", {{"rawType", "string"}, {"value", std::string(257, 'x')}}}}}};
            // Ordinary publication intentionally omits rich diagnostic objects.
            SteamGameLink::publish(c, detail, false);
            const auto ordinary = ymcc::steamlink::logpolicy::compact(detail);
            check("oversized-scalar-ordinary-projection-omits-rich-objects", !ordinary.contains("overlayPopupCacheDiagnostic") && !ordinary.contains("overlayProviderCacheDiagnostic"));
            // Preserve the original rich-field assertions on the real direct writer.
            appendNativeLifecycleLog("steam-game-link-state", detail); const auto log = rows(L"native-lifecycle.log");
            check("oversized-scalars-are-omitted-without-truncating-values", log.size() == 1 && !log[0].contains("reason") && !log[0]["overlayProviderCacheDiagnostic"]["targetFieldsTagged"]["m_gameID"].contains("value"));
        }
        {
            auto c = scenario(root, "contact-only-snapshot-boundary");
            SteamGameLink::publish(c, idle(), true);
            const auto first = c->snapshot.at("logPublicationV1");
            const auto firstRows = rows(L"native-lifecycle.log");
            check("publication-key-pairs-snapshot-with-native-row", firstRows.size() == 1 &&
                  firstRows[0].at("logPublicationV1") == first && first.at("sequence") == "1" &&
                  first.at("writerPid") == firstRows[0].at("pid") &&
                  first.at("writerProcessCreation100ns") == firstRows[0].at("writerProcessCreation100ns"));
            auto detail = idle(); detail["contactConnected"] = true;
            SteamGameLink::publish(c, detail, false);
            check("contact-only-history-change-does-not-add-a-log-trigger", c->snapshot.value("contactConnected", false) && c->history.size() == 2 && rows(L"native-lifecycle.log").size() == 1);
            check("quiet-publication-clears-key", !c->snapshot.contains("logPublicationV1"));
            SteamGameLink::publish(c, idle(), true);
            const auto second = c->snapshot.at("logPublicationV1");
            const auto secondRows = rows(L"native-lifecycle.log");
            check("next-native-row-has-next-key", second.at("sequence") == "2" &&
                  first.at("controlId") == second.at("controlId") && secondRows.size() == 2 &&
                  secondRows.back().at("logPublicationV1") == second);
            g_sleepRecoveryAutoEnabled.store(false);
            const auto snapshotPath = SteamGameLink::steamGameLinkExportSnapshot();
            g_sleepRecoveryAutoEnabled.store(true);
            std::ifstream snapshotFile{fspath::path(snapshotPath), std::ios::binary};
            const auto snapshot = json::parse(snapshotFile, nullptr, false);
            check("exported-snapshot-retains-exact-native-publication", snapshot.is_object() &&
                  snapshot.at("logPublicationV1") == secondRows.back().at("logPublicationV1") &&
                  snapshot.at("observedAtTick") == secondRows.back().at("observedAtTick"));
            const auto published = snapshot.value("publishedCoreV1", json::object());
            check("read-time-disable-preserves-published-core", snapshot.value("phase", "") == "off" &&
                  published.value("phase", "") == "idle" &&
                  published.value("reason", "") == "waiting-unique-original-instance" &&
                  published.value("linked", true) == false && snapshot.at("logPublicationV1") == second);
        }
        {
            auto c = scenario(root, "selection-checkpoint-roundtrip");
            auto detail = idle();
            detail["binding"] = {{"bindingPolicy", "ymcc-selected-instance-steam-join-v2"},
                {"gameIdentitySource", "ymcc-unique-game-valve"}, {"selectionRead", "cached-observation"},
                {"reason", "running-link-selected-target-unavailable"}, {"stageV1", "selection-observation-pending"},
                {"selectionReadCheckpointV1", "before-client-discovery"}};
            SteamGameLink::publish(c, detail, true);
            detail["binding"]["selectionReadCheckpointV1"] = "after-client-discovery";
            SteamGameLink::publish(c, detail, false);
            check("unchanged-refusal-stage-does-not-add-checkpoint-only-log", rows(L"native-lifecycle.log").size() == 1 &&
                !c->snapshot.contains("logPublicationV1"));
            SteamGameLink::publish(c, detail, true);
            const auto log = rows(L"native-lifecycle.log");
            const auto snapshotPath = SteamGameLink::steamGameLinkExportSnapshot();
            std::ifstream snapshotFile{fspath::path(snapshotPath), std::ios::binary};
            const auto snapshot = json::parse(snapshotFile, nullptr, false);
            check("selection-checkpoints-reach-file-and-pair-to-exported-snapshot", log.size() == 2 &&
                log.front().value("bindingSelectionReadCheckpointV1", "") == "before-client-discovery" &&
                log.back().value("bindingSelectionReadCheckpointV1", "") == "after-client-discovery" &&
                snapshot.is_object() && snapshot.at("binding").at("selectionReadCheckpointV1") == "after-client-discovery" &&
                snapshot.at("logPublicationV1") == log.back().at("logPublicationV1") &&
                snapshot.at("observedAtTick") == log.back().at("observedAtTick"));
        }
        {
            auto c = scenario(root, "window-publication-roundtrip");
            auto detail = idle();
            detail["binding"] = {{"bindingPolicy", "ymcc-selected-instance-steam-join-v2"},
                {"gameIdentitySource", "ymcc-unique-game-valve"}, {"selectionRead", "cached-observation"},
                {"reason", "running-link-selected-window-unavailable"}, {"stageV1", "window-lookup-cloaked"},
                {"selection", {{"pid", 91}, {"created", "20"}}}};
            SteamGameLink::publish(c, detail, false);
            const auto logged = rows(L"native-lifecycle.log");
            const auto snapshotPath = SteamGameLink::steamGameLinkExportSnapshot();
            std::ifstream snapshotFile{fspath::path(snapshotPath), std::ios::binary};
            const auto snapshot = json::parse(snapshotFile, nullptr, false);
            snapshotFile.close();
            check("window-stage-change-pairs-snapshot-with-native-row", logged.size() == 1 && snapshot.is_object() &&
                snapshot.value("logPublicationDispositionV1", "") == "key-stamped" &&
                snapshot.contains("logPublicationV1") && logged[0].contains("logPublicationV1") &&
                snapshot.at("logPublicationV1") == logged[0].at("logPublicationV1") &&
                snapshot.at("observedAtTick") == logged[0].at("observedAtTick") &&
                snapshot.at("binding").at("stageV1") == logged[0].at("bindingStageV1") &&
                logged[0].value("bindingStageV1", "") == "window-lookup-cloaked" &&
                logged[0].value("publicationCauseV1", 0) == 4 && !fspath::exists(fixtureRoot / L"native-detail.log"));
            if (!snapshotPath.empty()) {
                fspath::copy_file(snapshotPath, fixtureRoot / L"paired-snapshot.json", fspath::copy_options::overwrite_existing);
            }
            SteamGameLink::publish(c, detail, false);
            const auto quietPath = SteamGameLink::steamGameLinkExportSnapshot();
            std::ifstream quietFile{fspath::path(quietPath), std::ios::binary};
            const auto quiet = json::parse(quietFile, nullptr, false);
            check("quiet-window-snapshot-retains-stage-without-reusing-key", quiet.is_object() &&
                quiet.at("binding").at("stageV1") == "window-lookup-cloaked" &&
                quiet.value("logPublicationDispositionV1", "") == "not-admitted" && !quiet.contains("logPublicationV1") &&
                !SteamGameLink::get().contains("logPublicationDispositionV1") && rows(L"native-lifecycle.log").size() == 1);
        }
        {
            auto c = scenario(root, "publication-key-unavailable");
            check("unpublished-control-reports-no-observation", SteamGameLink::get(true).value("logPublicationDispositionV1", "") == "no-observation");
            c->logPublicationSequence = ULLONG_MAX;
            SteamGameLink::publish(c, idle(), true);
            const auto logged = rows(L"native-lifecycle.log");
            const auto snapshot = SteamGameLink::get(true);
            check("exhausted-key-sequence-preserves-unkeyed-receipt", logged.size() == 1 &&
                !logged[0].contains("logPublicationV1") && !snapshot.contains("logPublicationV1") &&
                snapshot.value("logPublicationDispositionV1", "") == "key-unavailable");
        }
        {
            auto c = scenario(root, "gate-on-and-unrelated-events", true);
            SteamGameLink::publish(c, idle(), true); appendNativeLifecycleLog("steam-fixture-unknown", json::object());
            check("gate-on-steam-transition-still-base", rows(L"native-lifecycle.log").size() == 1);
            check("unknown-event-remains-detailed-when-enabled", rows(L"native-detail.log").size() == 1);
            g_domainLogEnabled[1].store(false); appendNativeLifecycleLog("steam-game-link-state-typo", json::object());
            check("typo-does-not-inherit-steam-whitelist", rows(L"native-lifecycle.log").size() == 1 && !nativeLifecycleEventIsBase("steam-game-link-state-typo"));
        }
    }
    g_nativeLifecycleLog.close(); g_nativeDetailLog.close();
    const bool ok = std::all_of(checks.begin(), checks.end(), [](const json& c) { return c["pass"].get<bool>(); });
    std::cout << json{{"ok", ok}, {"mode", ordinaryOnly ? "ordinary-only" : "full"}, {"checks", checks},
        {"scope", "extracted production publish -> classification/nativeLane -> actual JSONL writer; isolated fixture roots; no product process or Steam API"}}.dump(2) << '\n';
    return ok ? 0 : 1;
}
