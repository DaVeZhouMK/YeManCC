#include "msi_force_gamepad_plan.h"
#include "sleep_power_revocation.h"
#include <iostream>

using namespace ymcc::msi::forceGamepad;
using namespace ymcc::sleeppower;
static SharedPowerV1 published;
static int __cdecl readPower(SharedPowerV1* value, std::uint32_t size) {
    if (size != sizeof(published)) return 0;
    *value = published;
    return 1;
}
int main() {
    unsigned cases = 0, failed = 0;
    const auto check = [&](bool ok, const char* description) {
        ++cases;
        failed += !ok;
        std::cout << (ok ? "PASS " : "FAIL ") << description << '\n';
    };
    SharedPowerV1 resuming;
    resuming.generation = 4;
    resuming.suspendSerial = 8;
    resuming.observedNotificationSequence = 20;
    resuming.publicationRevision = 30;
    resuming.phase = 3;
    resuming.flags = kKnown;
    published = resuming;
    published.phase = 0;
    published.flags = kKnown | kHardwareAllowed;
    ++published.observedNotificationSequence;
    ++published.publicationRevision;
    check(canWaitForPower(Trigger::Wake, resuming) && !canWaitForPower(Trigger::WindowOpen, resuming) &&
        !canWaitForPower(Trigger::Shoulders, resuming), "only wake can wait through Resuming");
    check(canWaitForPower(Trigger::Startup, published) && !canWaitForPower(Trigger::Startup, resuming),
        "startup wait does not adopt an in-progress resume");
    check(!canWaitForPower(Trigger::Wake, {}) && !samePowerCohort({}, published), "unknown origin cannot acquire authority");
    check(samePowerCohort(resuming, published), "same suspend may advance notification and publication before first Ready");
    auto moved = published;
    ++moved.suspendSerial;
    check(!samePowerCohort(resuming, moved), "new suspend retires deferred work even with same generation");
    moved = published;
    --moved.generation;
    check(!samePowerCohort(resuming, moved), "different generation does not inherit deferred work");
    moved = published;
    moved.observedNotificationSequence -= 2;
    check(!samePowerCohort(resuming, moved), "older notification cannot authorize deferred work");
    moved = published;
    moved.publicationRevision -= 2;
    check(!samePowerCohort(resuming, moved), "older publication cannot authorize deferred work");
    Plan plan;
    Request request;
    plan.setEnabled(true);
    check(plan.request(Trigger::Shoulders, 100, 4, 3000) &&
        !plan.request(Trigger::WindowOpen, 150, 4) && !plan.take(3099, 4, true, request), "window opening does not advance shoulder deadline");
    check(plan.take(3100, 4, true, request) && request.trigger == Trigger::Shoulders && !plan.pending(), "shoulder request can be consumed once at its original due time");
    plan.request(Trigger::Wake, 100, 4);
    check(!plan.take(200, 4, false, request) && plan.pending() &&
        !plan.take(30101, 4, true, request) && !plan.pending(), "late Ready cannot restart original deadline");
    RevocationMirrors revocations;
    const auto origin = published;
    auto registration = revocations.observe(&readPower, origin);
    check(registration && !registration.cancelled(), "admitted delayed work holds a live cancellation registration");
    revocations.revoke();
    check(powerCurrent(&readPower, origin) && registration.cancelled(), "same tuple Ready does not revive a revoked registration");
    std::cout << "cases=" << cases << " failures=" << failed << " hardwareCalls=0\n";
    return failed ? 1 : 0;
}
