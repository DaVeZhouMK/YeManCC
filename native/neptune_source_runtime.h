#pragma once
#include "neptune_gamepad.h"
#include "virtual_output_status.h"

// Existing Raw Input sink owns delivery. No polling, watchdog, button remap,
// Steam desktop profile or trackpad configuration commands.
namespace ymcc::neptune_source {
inline bool chassis() {
    return g_machineIdentity.resolved && g_machineIdentity.family == YmccFamily::ValveSteamDeck &&
        capabilities::deck::supported(capabilities::deck::identify(
            ymccDmiNormalize(g_machineIdentity.manufacturer), ymccDmiNormalize(g_machineIdentity.product),
            ymccDmiNormalize(g_machineIdentity.systemProduct)));
}

// The virtual composite can have identical VID/PID and report lengths.
// Require a local USB root hub with PCI parent, not a USB/IP virtual bus.
inline bool localUsb(DEVINST device) {
    bool seenDeck = false, seenHub = false;
    for (unsigned i = 0; i < 12; ++i) {
        DEVINST parent{};
        wchar_t id[MAX_DEVICE_ID_LEN]{};
        if (CM_Get_Parent(&parent, device, 0) != CR_SUCCESS ||
            CM_Get_Device_IDW(parent, id, MAX_DEVICE_ID_LEN, 0) != CR_SUCCESS) return false;
        const auto name = hidHideUpper(W2U(id));
        if (seenHub) return name.starts_with("PCI\\");
        if (!name.starts_with("USB\\")) return false;
        if (name.starts_with("USB\\VID_28DE&PID_1205\\")) seenDeck = true;
        if (seenDeck && name.starts_with("USB\\ROOT_HUB")) seenHub = true;
        device = parent;
    }
    return false;
}
inline bool collection(unsigned vid, unsigned pid, unsigned page, unsigned usage) noexcept {
    return vid == 0x28DE && pid == 0x1205 && page == 0xFFFF && usage == 1;
}

struct Sample {
    neptune_input::Gamepad pad{};
    ULONGLONG tick{};
    std::uint64_t power{}, revision{};
    unsigned topology{}, identity{};
    sleeppower::SharedPowerV1 publication{};
};
inline std::mutex gate;
inline Sample latest;
inline HANDLE source{};
inline std::string sourcePath;
inline std::uint64_t revision{};
inline bool ambiguous{};
inline void invalidate() {
    {
        std::lock_guard lock(gate);
        publishedRevision.store(0, std::memory_order_release);
        latest = {};
        source = nullptr;
        sourcePath.clear();
        ambiguous = false;
        ++revision;
    }
    // A retained stop belongs to the old handle; slot 4 has no XInput discovery wake.
    if (const auto pulse = g_xinputDeferredFeedbackStop.pendingFor(4))
        (void)gamepadSerialScheduleFeedbackStop(pulse, 0);
}
inline bool validLocked(ULONGLONG now, std::uint64_t power, unsigned topology, unsigned identity) {
    return source && !ambiguous && !sourcePath.empty() && latest.power == power &&
        latest.topology == topology && latest.identity == identity &&
        currentReport(latest.revision, latest.tick, now) &&
        sleeppower::powerObservationCurrent(&readSharedSystemPower, latest.publication);
}
inline Sample read(ULONGLONG now, std::uint64_t power, unsigned topology, unsigned identity) {
    std::lock_guard lock(gate);
    return validLocked(now, power, topology, identity) ? latest : Sample{};
}

// Only a current report grants admission. Do not turn the Deck into an
// XInput slot, even if a synthetic slot appears during target creation.
inline bool online() {
    std::lock_guard lock(gate);
    return validLocked(GetTickCount64(), currentPowerGeneration(),
        g_xinputTopologyEpoch.load(), g_xinputSlotIdentityEpoch.load());
}
struct Selection {
    std::string path;
    std::uint64_t revision{}, power{};
    unsigned topology{}, identity{};
};
inline Selection selection() {
    std::lock_guard lock(gate);
    if (!validLocked(GetTickCount64(),currentPowerGeneration(),
        g_xinputTopologyEpoch.load(),g_xinputSlotIdentityEpoch.load())) return {};
    return {sourcePath, latest.revision, latest.power, latest.topology, latest.identity};
}
template<class Candidates>
inline const typename Candidates::value_type* selectExact(const Selection& before, const Candidates& candidates) {
    if (!before.revision || before.path.empty()) return nullptr;
    const typename Candidates::value_type* match = nullptr;
    const auto wanted = hidHideUpper(before.path);
    for (const auto& c : candidates) {
        if (!collection(c.vendorId,c.productId,c.usagePage,c.usage)) continue;
        if (match || !c.resolved || c.deviceInstanceId.empty() || c.baseContainerDeviceInstanceId.empty() ||
            hidHideUpper(c.sourcePath) != wanted) return nullptr;
        match = &c;
    }
    const auto after = selection();
    return before.revision == after.revision && before.power == after.power &&
        before.topology == after.topology && before.identity == after.identity &&
        before.path == after.path ? match : nullptr;
}

struct MotorEndpoint {
    HANDLE handle = INVALID_HANDLE_VALUE;
    MotorEndpoint() = default;
    MotorEndpoint(const MotorEndpoint&) = delete;
    MotorEndpoint& operator=(const MotorEndpoint&) = delete;
    ~MotorEndpoint() { if (handle != INVALID_HANDLE_VALUE) CloseHandle(handle); }
    bool send(BYTE strong, BYTE weak) const noexcept {
        auto report = neptune_input::classicRumble(strong, weak);
        return HidD_SetFeature(handle, report.data(), static_cast<ULONG>(report.size())) != FALSE;
    }
};
inline bool current(const touchhaptic::SourceToken& token) {
    const auto now = GetTickCount64();
    if (token.power!=currentPowerGeneration() || token.topology!=g_xinputTopologyEpoch.load() ||
        token.identity!=g_xinputSlotIdentityEpoch.load()) return false;
    std::lock_guard lock(gate);
    return token.backend == touchhaptic::Backend::Neptune && latest.revision == token.generation &&
        validLocked(now, token.power, static_cast<unsigned>(token.topology), static_cast<unsigned>(token.identity));
}
inline std::shared_ptr<MotorEndpoint> openMotor(const touchhaptic::SourceToken& token) {
    std::string path;
    {
        std::lock_guard lock(gate);
        if (!source || ambiguous || token.generation != revision) return {};
        path = sourcePath;
    }
    auto motor = std::make_shared<MotorEndpoint>();
    motor->handle = CreateFileW(U2W(path).c_str(), GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (motor->handle == INVALID_HANDLE_VALUE) return {};
    HIDD_ATTRIBUTES attrs{};
    attrs.Size = sizeof(attrs);
    PHIDP_PREPARSED_DATA data = nullptr;
    if (!HidD_GetAttributes(motor->handle, &attrs) || !HidD_GetPreparsedData(motor->handle, &data)) return {};
    HIDP_CAPS caps{};
    const bool ok = HidP_GetCaps(data, &caps) == HIDP_STATUS_SUCCESS;
    HidD_FreePreparsedData(data);
    if (!ok || !collection(attrs.VendorID,attrs.ProductID,caps.UsagePage,caps.Usage) ||
        caps.InputReportByteLength != 65 || caps.FeatureReportByteLength != 65 || !current(token)) return {};
    return motor;
}
} // namespace ymcc::neptune_source
