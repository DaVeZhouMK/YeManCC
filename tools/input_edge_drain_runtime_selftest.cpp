#define NOMINMAX
#include <windows.h>
#include <algorithm>
#include <iostream>
#include <string_view>
#include <vector>
#include "json.hpp"
#include "input_edge_evidence.h"
#include "keyboard_modifier_event_evidence.h"

using json = nlohmann::json;
static ymcc::inputEdges::Recorder g_inputEdgeEvents;
static std::atomic<std::uint64_t> g_powerGeneration{0}, g_keyboardModifierDeviceGeneration{0};
static std::atomic<bool> g_exitRequested{false};
static HHOOK g_oemBackHook = nullptr, g_oemMouseHook = nullptr;
static HWND g_hwnd = nullptr;
static constexpr UINT WM_INPUT_EVIDENCE_RECONCILE = WM_APP + 1;
static void keyboardModifierObserveLowLevel(const KBDLLHOOKSTRUCT&, WPARAM) {}
static void steamControllerCursorMouseHook(WPARAM, POINT) {}
static void inputSignalObserveMouse(const MSLLHOOKSTRUCT&, WPARAM, bool) {}
static json keyboardModifierRawNameAtDrain(const ymcc::keyboardEvents::Event&, unsigned&) { return nullptr; }

// Capture only the runtime's JSON rows. The fixture does not install hooks or send input.
static std::vector<json> rows;
static void appendDomainLog(const char* domain, const char* event, const json& detail) {
    rows.push_back(detail);
    rows.back().update({{"domain", domain}, {"event", event}});
}
#include "input_edge_evidence_runtime.h"

int main() {
    unsigned failures = 0;
    const auto check = [&](bool pass, const char* label) {
        if (!pass) { ++failures; std::cerr << label << '\n'; }
    };
    const auto record = [] {
        ymcc::inputEdges::Event event{};
        event.channel = ymcc::inputEdges::Channel::RawKeyboard;
        event.code = 'A';
        event.down = true;
        g_inputEdgeEvents.record(event);
    };
    const auto recordMouse = [] {
        ymcc::inputEdges::Event event{};
        event.channel = ymcc::inputEdges::Channel::RawMouse;
        g_inputEdgeEvents.record(event);
    };
    check(g_inputEdgeEvents.enable(true), "enable recorder");
    record();
    inputEdgeFlushEvidence(json::object(), 100);
    record();
    inputEdgeFlushEvidence(json::object(), 105);
    check(rows.size() == 1, "repeat-only periodic drain stays silent");
    recordMouse();
    inputEdgeFlushEvidence(json::object(), 110);
    check(rows.size() == 2 && rows[0].contains("coverage") &&
          rows[1].value("edgeScopeSchema", 0) == 1 && !rows[1].contains("coverage"),
          "initial boundary has full scope; steady sample remains compact");
    check(rows.size() == 2 && !rows[0].contains("edgeItemScopeSchema") &&
          rows[1].value("edgeItemScopeSchema", 0) == 2, "item compaction is steady-window-only");
    if (rows.size() == 2) for (const auto* field : {"sourceId", "requestedInputs", "returnedInputs", "inputIndex"}) {
        check(rows[0].at("events")[0].at(field) == 0 && !rows[1].at("events")[0].contains(field), field);
    }
    check(rows.size() == 2 && !rows[0].contains("coalescedRepeatDownsSinceRecorderStart") &&
          rows[1].at("coalescedRepeatDowns") == 0 && rows[1].at("coalescedRepeatDownsSinceRecorderStart") == 1,
          "the next retained row counts the skipped repeat without changing its window count");
    inputEdgeFlushEvidence(json::object(), 120);
    check(rows.size() == 2, "idle unchanged periodic drain stays silent");

    recordMouse();
    recordMouse();
    check(g_inputEdgeEvents.enable(false), "disable with two buffered events");
    InputEdgeDrainReceipt receipt;
    SetLastError(42);
    inputEdgeFlushEvidence(json::object(), 130, true, &receipt);
    check(GetLastError() == 42, "drain preserves caller last error");
    const auto sidecar = inputEdgeDrainReceiptJson(receipt);
    check(sidecar.at("attempted") == true && sidecar.at("drained") == true && sidecar.at("enabled") == false &&
          sidecar.at("emissionAttempted") == true && sidecar.at("durableWriteProven") == false &&
          sidecar.at("discardedOnConfig") == 2 && sidecar.at("events") == 0 && sidecar.at("lastEventSequence") == 0,
          "disabled but emitted loss receipt preserves count without claiming sink acknowledgement");
    check(rows.size() == 3 && rows.back().at("event") == "input-edge-window" &&
          rows.back().at("enabled") == false && rows.back().at("events").is_array() && rows.back().at("events").empty() &&
          rows.back().at("discardedOnConfig") == sidecar.at("discardedOnConfig") &&
          rows.back().at("drainId") == sidecar.at("drainId") && rows.back().contains("coverage") &&
          !rows.back().contains("edgeItemScopeSchema") &&
          rows.back().at("coalescedRepeatDownsSinceRecorderStart") == 1,
          "configuration loss is a full-scope boundary matching its receipt");
    const json boundary = rows.back();
    inputEdgeFlushEvidence(json::object(), 140, true, &receipt);
    check(rows.size() == 3 && !receipt.emissionAttempted && receipt.discardedOnConfig == 0 &&
          std::string_view(receipt.status) == "diagnostics-disabled", "next disabled drain does not replay the loss");
    check(g_inputEdgeEvents.enable(true), "re-enable recorder");
    recordMouse();
    inputEdgeFlushEvidence(json::object(), 150);
    ymcc::inputEdges::Event self{};
    self.channel = ymcc::inputEdges::Channel::SelfSend;
    self.requested = 2;
    self.returned = 1;
    g_inputEdgeEvents.record(self);
    recordMouse();
    inputEdgeFlushEvidence(json::object(), 160);
    check(rows.size() == 5 && !rows.back().contains("edgeItemScopeSchema") &&
          rows.back().at("events")[0].at("requestedInputs") == 2 &&
          rows.back().at("events")[0].at("returnedInputs") == 1 &&
          rows.back().at("events")[1].at("requestedInputs") == 0, "mixed windows preserve all inline receipts");
    using Channel = ymcc::inputEdges::Channel;
    ymcc::inputEdges::Event hookKey{};
    hookKey.channel = Channel::HookKeyboard;
    hookKey.code = 'B'; hookKey.scan = 48; hookKey.message = WM_KEYDOWN; hookKey.eventTime = 123; hookKey.down = true;
    ymcc::inputEdges::Event rawKey = hookKey;
    rawKey.channel = Channel::RawKeyboard; rawKey.eventTime = 0; rawKey.device = 42;
    ymcc::inputEdges::Event hookMouse{};
    hookMouse.channel = Channel::HookMouse; hookMouse.code = hookMouse.message = WM_MOUSEWHEEL;
    hookMouse.wheel = -120; hookMouse.eventTime = 124;
    ymcc::inputEdges::Event rawMouse{};
    rawMouse.channel = Channel::RawMouse; rawMouse.code = rawMouse.flags = RI_MOUSE_WHEEL;
    rawMouse.device = 42; rawMouse.wheel = 120;
    for (const auto& item : {hookKey, rawKey, hookMouse, rawMouse}) g_inputEdgeEvents.record(item);
    inputEdgeFlushEvidence(json::object(), 170);
    const json mixed = rows.back();
    const auto& projected = mixed.at("events");
    check(mixed.value("edgeItemScopeSchema", 0) == 2 && projected.size() == 4, "four-channel window uses V2");
    check(!projected[0].contains("deviceHandle") && !projected[0].contains("wheelDelta") &&
          projected[0].at("eventTime32") == 123 && projected[0].at("scan") == 48 && projected[0].at("down") == true,
          "hook keyboard preserves real callback time, scan and key edge");
    check(projected[1].at("deviceHandle") == 42 && !projected[1].contains("eventTime32") &&
          !projected[1].contains("wheelDelta"), "raw keyboard preserves device handle");
    check(!projected[2].contains("code") && !projected[2].contains("down") && projected[2].at("message") == WM_MOUSEWHEEL &&
          projected[2].at("wheelDelta") == -120 && projected[2].at("eventTime32") == 124, "hook mouse preserves signed wheel and source message");
    check(!projected[3].contains("code") && !projected[3].contains("message") && !projected[3].contains("scan") &&
          projected[3].at("flags") == RI_MOUSE_WHEEL && projected[3].at("wheelDelta") == 120, "raw mouse preserves flags and wheel");
    for (std::size_t i = 1; i < projected.size(); ++i)
        check(projected[i].at("sequence") > projected[i-1].at("sequence"), "entry sequence is preserved");
    rawMouse.code = 17; g_inputEdgeEvents.record(rawMouse);
    inputEdgeFlushEvidence(json::object(), 180);
    check(!rows.back().contains("edgeItemScopeSchema") && rows.back().at("events")[0].at("code") == 17,
          "an alias disagreement stays fully explicit");
    g_inputEdgeEvents.record(hookMouse);
    inputEdgeFlushEvidence(json::object(), 190, true, &receipt);
    check(!rows.back().contains("edgeItemScopeSchema") && rows.back().at("events")[0].at("code") == WM_MOUSEWHEEL &&
          rows.back().at("drainId") == receipt.drainId, "forced receipt stays fully explicit");
    const auto foregroundEdge = [](std::uint32_t code, bool known, bool stable, bool down) {
        ymcc::inputEdges::Event e{};
        e.channel = Channel::HookKeyboard;
        e.code = code; e.flags = down ? 0x10 : 0x90; e.down = down;
        e.foreground.attempted = true; e.foreground.pidKnown = known;
        e.foreground.before = 123; e.foreground.after = stable ? 123 : 456;
        e.foreground.pid = known ? 456 : 0; e.foreground.error = known ? 0 : 5;
        g_inputEdgeEvents.record(e);
    };
    const auto* shared = ymcc::inputEdgeLogScope::foregroundDefaultsField;
    const auto* observed = "injectedGamepadForeground";
    foregroundEdge(0xc3, true, true, true);
    foregroundEdge(0xc3, true, true, false);
    inputEdgeFlushEvidence(json::object(), 200);
    const auto foregroundSample = rows.back();
    check(foregroundSample.value(shared, json()) == ymcc::inputEdgeLogScope::foregroundDefaults() &&
          !foregroundSample.contains("edgeItemScopeSchema") && foregroundSample.at("events").size() == 2,
          "steady observations share only fixed nested keys");
    for (const auto& event : foregroundSample.at("events")) {
        const auto& obs = event.at(observed);
        check(obs.size() == 6 && obs.at("foregroundPid") == 456 && obs.at("windowBefore") == 123 &&
              obs.at("windowAfter") == 123 && obs.at("pidKnown") == true &&
              obs.at("foregroundPidReadError").is_null() && obs.at("sameWindowAcrossPidQuery") == true,
              "each steady observation retains all six dynamic fields");
    }
    foregroundEdge(0xc3, true, true, true);
    inputEdgeFlushEvidence(json::object(), 210);
    check(!rows.back().contains(shared) && rows.back().at("events")[0].at(observed).at("version") == 1,
          "only one observation stays fully inline");
    foregroundEdge(0xc3, true, true, false);
    foregroundEdge(0xc4, false, true, true);
    inputEdgeFlushEvidence(json::object(), 220);
    check(!rows.back().contains(shared) && rows.back().at("events")[0].at(observed).at("version") == 1 &&
          rows.back().at("events")[1].at(observed).at("foregroundPidReadError") == 5,
          "one failed PID query keeps the whole window inline");
    foregroundEdge(0xc4, true, false, false);
    foregroundEdge(0xc3, true, true, true);
    inputEdgeFlushEvidence(json::object(), 230);
    check(!rows.back().contains(shared) && rows.back().at("events")[0].at(observed).at("sameWindowAcrossPidQuery") == false,
          "a window change during a query stays fully inline");
    foregroundEdge(0xc3, true, true, false);
    foregroundEdge(0xc4, true, true, true);
    inputEdgeFlushEvidence(json::object(), 240, true, &receipt);
    check(!rows.back().contains(shared) && rows.back().contains("coverage") &&
          rows.back().at("events")[1].at(observed).at("consumerReceiptProven") == false,
          "force-export evidence bypasses foreground sharing");
    if (failures) return 1;
    std::cout << json{{"edgeDrainAtExport", sidecar}, {"focusRow", boundary}, {"compactSample", rows[1]},
        {"mixedSampleV2", mixed}, {"foregroundSampleV1", foregroundSample}}.dump() << '\n';
}
