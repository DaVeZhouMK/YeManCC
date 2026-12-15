#include <cstring>
#include <iostream>
#include "power_source_state.h"

namespace {
using namespace ymcc::powerSource;
ULONGLONG tick = 1000;
unsigned samples = 0, clocks = 0, receipts = 0, events = 0;
bool readable = true;
SYSTEM_POWER_STATUS response{1, 128, 255, 0, 0xffffffffu, 0xffffffffu};
BOOL WINAPI readPower(LPSYSTEM_POWER_STATUS out) {
    ++samples;
    *out = response;
    return readable ? TRUE : FALSE;
}
ULONGLONG WINAPI readClock() { ++clocks; return tick; }
void onReceipt(const Snapshot&) noexcept { ++receipts; }
void onEvent(const Snapshot&) noexcept { ++events; }
Snapshot external() noexcept { Snapshot snap; snap.revision = 71; return snap; }
}

int main(int argc, char** argv) {
    using namespace ymcc::powerSource;
    unsigned failed = 0;
    const auto check = [&](bool ok, const char* label) {
        std::cout << (ok ? "PASS " : "FAIL ") << label << '\n';
        failed += !ok;
    };
    Store desktop;
    desktop.observe(onReceipt);
    desktop.listen(onEvent);
    const auto seed = desktop.monitorSample(readPower, tick, 250, readClock);
    check(seed.readable && seed.known && seed.batteryKnown && !seed.hasBattery && samples == 1,
        "unknown desktop performs initial OS query");
    clocks = 0;
    unsigned cached = 0;
    for (unsigned i = 0; i < 64; ++i) {
        tick += 1000;
        const auto state = desktop.monitorSample(readPower, tick, 250, readClock);
        cached += state.readable && state.ac == 1 && state.revision == seed.revision &&
            state.sampleSequence == seed.sampleSequence && state.observedAt == seed.observedAt;
    }
    std::cout << "64 quiet desktop requests: " << clocks << " clock calls under the owner lock\n";
    check(cached == 64 && samples == 1 && receipts == 1 && events == 1,
        "quiet desktop keeps the same receipt with zero OS reads or notifications");
    check(clocks == 0, "quiet desktop returns before the repeated clock and lock passes");

    desktop.beginActiveWindow(tick);
    const auto anchor = tick;
    tick += 29999;
    const auto held = desktop.monitorSample(readPower, tick, 250, readClock);
    check(desktop.activeSampling() && held.sampleSequence == seed.sampleSequence && samples == 1,
        "desktop wake stays active until its deadline");
    tick = anchor + 30000;
    const auto expired = desktop.monitorSample(readPower, tick, 250, readClock);
    check(!desktop.activeSampling() && expired.sampleSequence == seed.sampleSequence && samples == 1,
        "desktop wake finishes at the deadline without a new query");

    tick += 1000;
    response.BatteryFlag = 255;
    response.ACLineStatus = 0;
    const auto unplug = desktop.sample(readPower, tick, true, 250, readClock);
    check(unplug.known && unplug.ac == 0 && unplug.hasBattery && unplug.revision > seed.revision &&
        receipts == 2 && events == 2, "source event discovers battery after cached desktop");
    tick += 1000;
    response.ACLineStatus = 1;
    response.BatteryFlag = 1;
    const auto plugged = desktop.monitorSample(readPower, tick, 250, readClock);
    check(plugged.hasBattery && plugged.ac == 1 && plugged.sampleSequence > unplug.sampleSequence &&
        samples == 3, "monitor still samples a battery after the event");
    desktop.beginActiveWindow(tick);
    const auto boundary = desktop.monitorBoundary();
    tick += 10000;
    const auto deferred = desktop.monitorEvent(0, tick, boundary);
    check(deferred.ac == 1 && desktop.activeSampling(), "battery proof is held during the wake window");
    tick += 20000;
    const auto promoted = desktop.monitorSample(readPower, tick, 250, readClock);
    check(promoted.ac == 0 && promoted.hasBattery && !desktop.activeSampling() &&
        promoted.sampleSequence > deferred.sampleSequence, "fresh battery proof survives a lagging Windows AC reading");

    Store unknown;
    readable = false;
    const auto failedRead = unknown.monitorSample(readPower, tick, 250, readClock);
    check(!failedRead.known && !failedRead.batteryKnown, "failed read is not a confirmed desktop");
    tick += 1000;
    readable = true;
    const auto recovered = unknown.monitorSample(readPower, tick, 250, readClock);
    check(recovered.known && recovered.hasBattery && recovered.sampleSequence > failedRead.sampleSequence,
        "unknown state retries and recovers");
    setExternalReader(external);
    check(refreshMonitor().revision == 71, "bound external reader still owns monitor receipts");
    setExternalReader(nullptr);

    Snapshot framePower;
    framePower.readable = framePower.known = framePower.batteryKnown = true;
    framePower.hasBattery = true;
    const auto pollOnlyCount = [&](ULONGLONG interval) {
        unsigned count = 0;
        ULONGLONG last = 0;
        for (ULONGLONG at = interval; at <= 60000; at += interval) {
            if (!frameOnlyMonitorDue(framePower, last, at)) continue;
            last = at;
            ++count;
        }
        return count;
    };
    check(pollOnlyCount(1000) == 2 && pollOnlyCount(5000) == 2,
        "steady FPS-only battery scheduling stays at two per minute for both frame cadences");
    check(!frameOnlyMonitorDue(framePower, 1000, 30999) &&
          frameOnlyMonitorDue(framePower, 1000, 31000) && frameOnlyMonitorDue(framePower, 1000, 0),
        "FPS-only budget admits the exact deadline and does not hang on a reversed clock");
    auto frameUnknown = framePower;
    frameUnknown.known = false;
    auto frameUnreadable = framePower;
    frameUnreadable.readable = false;
    auto frameNoBattery = framePower;
    frameNoBattery.hasBattery = false;
    check(frameOnlyMonitorDue(frameUnknown, 1000, 2000) && frameOnlyMonitorDue(frameUnreadable, 1000, 2000),
        "FPS-only unknown and unreadable source can retry immediately");
    check(!frameOnlyMonitorDue(frameNoBattery, 1000, 61000),
        "FPS-only confirmed desktop does not spend a battery probe");
    owner().beginActiveWindow(tick);
    check(frameOnlyMonitorDue(framePower, tick, tick + 1000),
        "FPS-only startup and source-edge recovery bypass the quiet budget");

    if (argc == 2 && std::strcmp(argv[1], "--live") == 0) {
        Store live;
        const auto state = live.sample(GetSystemPowerStatus, GetTickCount64(), true);
        check(state.readable, "Windows system power is readable");
        if (state.batteryKnown && !state.hasBattery) {
            const auto cachedLive = live.monitorSample(GetSystemPowerStatus, GetTickCount64(), 250, GetTickCount64);
            check(cachedLive.sampleSequence == state.sampleSequence && cachedLive.ac == state.ac,
                "local confirmed desktop returns the original Windows power receipt");
        } else std::cout << "SKIP local desktop cache: no explicit battery absence\n";
    }
    return failed ? 1 : 0;
}
