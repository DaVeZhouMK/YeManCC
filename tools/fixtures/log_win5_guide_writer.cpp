// Compile the actual observation writer with deterministic input/read and log ports.
#include <atomic>
#include <iostream>
#include <tuple>
#include <utility>
#include "log_snapshot_state.h"
#include "win5_guide_observation_budget.h"
#include "win5_guide_read_epoch_evidence.h"

using json = nlohmann::json;
using DWORD = unsigned long;
using ULONGLONG = unsigned long long;
static ULONGLONG tick, currentPower = 7;
static ULONGLONG GetTickCount64() { return tick; }
static ULONGLONG currentPowerGeneration() { return currentPower; }
static std::atomic<unsigned> g_xinputTopologyEpoch{10}, g_xinputSlotIdentityEpoch{11}, g_inputHostVirtualIntentWriters{};
static std::atomic<ULONGLONG> g_inputHostVirtualIntentRevision{12};
static DWORD g_xinputConnectedMask{1}, g_xinputVirtualEndpointMask{}, g_xinputSlotUnknownMask{};
static std::array<unsigned, 4> g_xinputSlotIdentityResolvedEpoch{11};
static unsigned g_xinputSemanticSlot{};
static std::atomic<bool> g_shortcutRecordingActive{};
static std::atomic<uint32_t> g_oemShortcutEdgeEpoch{};
struct SlotIdentity {
    struct Capture { ULONGLONG episode; };
    Capture capture(unsigned, ULONGLONG) const { return {42}; }
    std::wstring_view physicalPath(unsigned, ULONGLONG) const { return L"fixture-xusb"; }
};
static std::array<SlotIdentity, 4> g_xinputFeedbackIdentity;
static std::mutex g_hidHidePhysicalIdentityMx;
static struct {
    bool resolved = true;
    std::string sourcePath = "fixture-source", baseContainerDevicePath = "fixture-xusb";
    std::string deviceInstanceId = "fixture-instance", baseContainerDeviceInstanceId = "fixture-root";
    unsigned vendorId = 1, productId = 2;
} g_hidHidePhysicalIdentity;
static std::string W2U(const wchar_t* data, int size) { // Fixture paths are ASCII.
    std::string result;
    for (int i = 0; i < size; ++i) result.push_back(static_cast<char>(data[i]));
    return result;
}
static const char* inputHostConfiguredPersona() { return "fixture"; }
static void appendNativeLifecycleLog(const char* event, const json& observation) {
    auto row = observation;
    row["event"] = event;
    std::cout << row.dump() << '\n';
}
#include "win5-guide-writer-extracted.h"

int main() {
    auto read = [](ULONGLONG now, bool down = false, bool enabled = true, bool polled = true) {
        tick = now;
        std::array<Win5GuideRead, 4> reads{};
        if (polled) reads[0].status = down ? Win5GuideProbe::Down : Win5GuideProbe::Up;
        win5MenuDiagnosticObserve(enabled, reads, now - 1, 7, 10, 11, 12, 1, "xinput-hid", false);
    };
    read(100); read(5099); read(5100);
    currentPower = 8; g_xinputTopologyEpoch = 13;
    read(5101); // Concurrent mismatches: only power is read/reported first.
    currentPower = 9; read(5102); // Same failed check, no extra row for a new value.
    currentPower = 7; read(5103); // Still unstable, but the first failed check changed.
    g_xinputTopologyEpoch = 10; read(5104);
    for (unsigned i = 0; i < 23; ++i) read(6100 + i, i % 2 == 0);
    read(7099, true); read(7100, true); read(7101, true);
    read(7102, true, false); read(7103, true);
    read(7104, false, true, false); // Gap alone must not add a row.
    read(7105, false); // Changed state, but no edge across the gap.
    read(7106, true); // Adjacent polled observations can still establish an edge.
}
