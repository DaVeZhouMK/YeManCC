#include <json.hpp>
#include "shortcut_action_protocol.h"
#include <iostream>

using namespace ymcc::sleeppower;
namespace {
SharedPowerV1 live;
unsigned reads = 0;
int __cdecl readPower(SharedPowerV1* out, std::uint32_t size) {
    ++reads;
    if (size != sizeof(*out)) return 0;
    *out = live;
    return 1;
}
}

int main() {
    using ymcc::shortcutActionDeliveryCurrent;
    using ymcc::ShortcutActionMailbox;
    live.generation = 13;
    live.suspendSerial = 6;
    live.observedNotificationSequence = 21;
    live.publicationRevision = 47;
    live.flags = kKnown | kHardwareAllowed;
    const auto original = live;
    const ShortcutActionMailbox::PowerScope scope{live.generation, live.suspendSerial, live.observedNotificationSequence};
    ShortcutActionMailbox mailbox("test");
    const auto action = mailbox.issue("monitor.toggle", nlohmann::json::object(), scope, 1, 1, 1, [] { return true; });
    auto tdp = mailbox.issueResultTicket("power.tdpAdjust", scope, 1, 1, 1, [] { return true; });
    tdp["powerPublicationRevision"] = live.publicationRevision;
    unsigned checks = 0, failures = 0;
    const auto check = [&](bool pass, const char* label) {
        ++checks;
        if (!pass) ++failures;
        std::cout << (pass ? "PASS " : "FAIL ") << label << '\n';
    };
    const auto actionCurrent = [&] { return shortcutActionDeliveryCurrent("input.shortcutAction", action, &readPower); };
    const auto tdpCurrent = [&] { return shortcutActionDeliveryCurrent("gamepad.tdp-delta", tdp, &readPower); };
    check(actionCurrent() && tdpCurrent(), "current mailbox receipts reach delivery");
    ++live.publicationRevision;
    check(actionCurrent() && !tdpCurrent(), "publication renewal preserves UI action, but not exact TDP receipt");
    live = original;
    ++live.observedNotificationSequence;
    check(!actionCurrent() && !tdpCurrent(), "notification sequence retires same-generation receipts");
    live = original;
    ++live.suspendSerial;
    check(!actionCurrent() && !tdpCurrent(), "suspend serial retires same-generation receipts");
    live = original;
    ++live.generation;
    check(!actionCurrent() && !tdpCurrent(), "wake generation cannot adopt old receipts");
    live = original;
    live.flags |= kNotificationPending;
    check(!actionCurrent() && !tdpCurrent(), "pending transition denies delivery");
    live = original;
    check(!shortcutActionDeliveryCurrent("input.shortcutAction", action, nullptr), "unknown power fails closed");
    const auto before = reads;
    check(shortcutActionDeliveryCurrent("shell.cleanupReceiptChanged", {}, &readPower) &&
        shortcutActionDeliveryCurrent("gyro.telemetry", {}, &readPower) && reads == before, "unrelated events neither gate nor sample power");
    auto malformed = action;
    malformed["powerScope"][1] = "6";
    check(!shortcutActionDeliveryCurrent("input.shortcutAction", malformed, &readPower) && reads == before, "malformed scope rejected before sampling");
    tdp.erase("powerPublicationRevision");
    check(!tdpCurrent(), "TDP receipt requires exact publication field");
    std::cout << checks << " checks, " << failures << " failed\n";
    return failures ? 1 : 0;
}
