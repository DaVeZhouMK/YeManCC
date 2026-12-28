#pragma once
#include "neptune_gamepad.h"
#include "virtual_output_status.h"

// Raw Input owns normal delivery. The cloaked Deck reader reuses this state.
// No standalone polling, watchdog, button remap,
// Steam desktop profile or trackpad configuration commands.
namespace ymcc::neptune_source {
// At virtual attach a trigger can already be held (JUPITER 02:54: RT=255).
// Do not publish that old DOWN or block unrelated keys waiting for its UP.
// Only canonical zero from this trigger arms it. Source samples remain raw.
struct AttachTriggers {
    std::uint64_t epoch{},power{},revision{};
    bool left{},right{};
    void apply(std::uint64_t host,std::uint64_t currentPower,std::uint64_t source,
               std::uint8_t& lt,std::uint8_t& rt) noexcept {
        if(!host || !source || !currentPower)return;
        if(epoch!=host || power!=currentPower || revision!=source)
            *this={host,currentPower,source,true,true};
        left=left && lt!=0;
        right=right && rt!=0;
        if(left)lt=0;
        if(right)rt=0;
    }
};
inline bool chassis() {
    return g_machineIdentity.resolved && g_machineIdentity.family == YmccFamily::ValveSteamDeck &&
        capabilities::deck::nativeSixAxis(capabilities::deck::identify(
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
    neptune_input::Pads pads{};
    neptune_input::Motion motion{};
    std::uint64_t rawGeneration{};
    ULONGLONG tick{};
    std::uint64_t power{}, revision{};
    unsigned topology{}, identity{};
    sleeppower::SharedPowerV1 publication{};
};
struct PadFeedback {
    touchhaptic::SourceToken token{};
    ULONGLONG tick{};
    sleeppower::SharedPowerV1 publication{};
    neptune_input::PadCue left{},right{};
};
struct PadCounters {
    std::atomic<unsigned> contacts{0},presses{0},released{0},attempts{0},accepted{0},failed{0},skipped{0};
    std::atomic<unsigned> lastError{0};
    std::atomic<unsigned> busy{0},unavailable{0},queueRejected{0},openFailed{0},lastOpenError{0};
};
inline PadCounters padCounts[2];
inline std::atomic<unsigned> padReports{0},padForwarded{0};
inline PadFeedback observePads(const Sample& prev,const Sample& sample) noexcept {
    using namespace neptune_input;
    PadFeedback event{{touchhaptic::Backend::Neptune,sample.revision,sample.identity,sample.power,4,sample.topology},
                      sample.tick,sample.publication};
    ++padReports;
    // Resynchronize silently if the first frame after a source break already has a finger down.
    if (!prev.tick || sample.tick<prev.tick || sample.tick-prev.tick>maxAgeMs ||
        prev.revision!=sample.revision || prev.power!=sample.power || prev.identity!=sample.identity ||
        prev.topology!=sample.topology || prev.rawGeneration!=sample.rawGeneration ||
        !sleeppower::samePowerRevocation(prev.publication,sample.publication)) return event;
    const auto observe=[](unsigned i,const Pad& from,const Pad& to) {
        auto& counters=padCounts[i];
        if (!from.touch && to.touch) ++counters.contacts;
        if (!from.press && to.press) ++counters.presses;
        if (from.touch && !to.touch) ++counters.released;
        return padEdge(from,to);
    };
    event.left=observe(0,prev.pads.left,sample.pads.left);
    event.right=observe(1,prev.pads.right,sample.pads.right);
    return event;
}

// A Raw Input message may include a complete tap followed by a neutral report.
// Retain one cue per side, with click priority. Only the tail owns the live state.
// Only the existing multi-report pad loop examines earlier reports. Keep
// diagnostics separate from the live sample and its motion sequence.
struct BatchMotionEvidence {
    std::uint64_t batches{}, earlierValid{}, earlierInvalid{}, earlierMotion{}, motionBeforeZeroTail{};
};
inline BatchMotionEvidence batchMotionEvidence; // guarded by gate on publish and copy
inline PadFeedback observePadBatch(const Sample& prev,Sample& tail,
                                   const BYTE* reports,std::size_t count) noexcept {
    using Batch=neptune_input::ZeroTailBatch;
    if (count<=1) {
        if (count==1 && !tail.motion.observed) tail.motion.zeroTailBatch=Batch::Single;
        return observePads(prev,tail);
    }
    using Cue=neptune_input::PadCue;
    const auto combine=[](Cue held,Cue next) {
        if (held==Cue::Press || next==Cue::None) return held;
        return next;
    };
    ++batchMotionEvidence.batches;
    const auto priorMotion=batchMotionEvidence.earlierMotion;
    const auto priorInvalid=batchMotionEvidence.earlierInvalid;
    auto previous=prev;
    auto frame=tail;
    PadFeedback result{};
    for (std::size_t i=0;i<count;++i) {
        if (i+1<count) {
            const auto packet=neptune_input::decodeWindowsInput(reports+65*i,65,65);
            if (!packet) { ++batchMotionEvidence.earlierInvalid; continue; }
            ++batchMotionEvidence.earlierValid;
            if (neptune_input::motion(packet.input).observed) ++batchMotionEvidence.earlierMotion;
            frame.pads=neptune_input::trackpads(packet.input);
        } else frame.pads=tail.pads;
        auto edge=observePads(previous,frame);
        edge.left=combine(result.left,edge.left);
        edge.right=combine(result.right,edge.right);
        result=edge;
        previous=frame;
    }
    if (!tail.motion.observed) {
        // Counters are protected by the source gate for this whole batch.
        // Never decode a second time or associate a later aggregate snapshot.
        const bool motion=priorMotion!=batchMotionEvidence.earlierMotion;
        const bool invalid=priorInvalid!=batchMotionEvidence.earlierInvalid;
        if (motion) ++batchMotionEvidence.motionBeforeZeroTail;
        tail.motion.zeroTailBatch=motion ? (invalid ? Batch::EarlierMotionInvalid : Batch::EarlierMotion)
                                         : (invalid ? Batch::EarlierInvalid : Batch::EarlierZero);
    }
    return result;
}

inline std::mutex gate;
inline Sample latest;
// Session evidence survives expiration. Never use these counters for admission.
// Count one admitted tail per Raw Input batch under gate. A stationary
// controller can have zero angular rate while gravity is still present.
struct MotionEvidence {
    std::uint64_t nonzero{}, zero{}, zeroRun{}, lastNonzeroTick{}, lastNonzeroRevision{};
    BatchMotionEvidence batch{};
    void note(const Sample& previous,const Sample& s) noexcept {
        if(s.motion.observed){
            ++nonzero;zeroRun=0;lastNonzeroTick=s.tick;lastNonzeroRevision=s.revision;
        }else{
            ++zero;
            if(previous.revision!=s.revision || previous.rawGeneration!=s.rawGeneration ||
               previous.power!=s.power || previous.identity!=s.identity || previous.topology!=s.topology ||
               s.tick<previous.tick || s.tick-previous.tick>maxAgeMs)zeroRun=0;
            ++zeroRun;
        }
    }
};
inline MotionEvidence motionEvidence;
inline std::atomic<std::uint64_t> processedMotion{0},emptyMotionResult{0};
inline std::atomic<unsigned> observedButtons{0};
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
inline bool rawCurrentLocked(ULONGLONG now, std::uint64_t power) {
    return source && !ambiguous && !sourcePath.empty() && latest.power == power &&
        currentReport(latest.revision, latest.tick, now) &&
        sleeppower::powerObservationCurrent(&readSharedSystemPower, latest.publication);
}
// Display only: a virtual XInput slot change cannot retire the onboard IMU.
struct MotionPreview {
    neptune_input::Motion motion{};
    ULONGLONG tick{};
    sleeppower::SharedPowerV1 publication{};
};
inline MotionPreview readMotionPreview(ULONGLONG now, std::uint64_t power) {
    std::lock_guard lock(gate);
    if (!rawCurrentLocked(now,power)) return {};
    return {latest.motion,latest.tick,latest.publication};
}
inline bool validLocked(ULONGLONG now, std::uint64_t power, unsigned topology, unsigned identity) {
    return latest.topology == topology && latest.identity == identity && rawCurrentLocked(now,power);
}
inline Sample read(ULONGLONG now, std::uint64_t power, unsigned topology, unsigned identity,
                   MotionEvidence* evidence=nullptr) {
    std::lock_guard lock(gate);
    if(evidence){*evidence=motionEvidence;evidence->batch=batchMotionEvidence;}
    return validLocked(now, power, topology, identity) ? latest : Sample{};
}

// Only a current report grants admission. Do not turn the Deck into an
// XInput slot, even if a synthetic slot appears during target creation.
inline touchhaptic::SourceToken feedbackToken() {
    std::unique_lock lock(gate,std::try_to_lock);
    if (!lock || !validLocked(GetTickCount64(),currentPowerGeneration(),
            g_xinputTopologyEpoch.load(),g_xinputSlotIdentityEpoch.load())) return {};
    return {touchhaptic::Backend::Neptune,latest.revision,latest.identity,latest.power,4,latest.topology};
}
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

// CyclePort tears down the only live Raw Input collection on the Deck.
// Call only for the already verified hide transaction, never for unhide.
template<class Candidates>
inline bool keepRawSourceOnHide(const Candidates& sources) {
    if (sources.size()!=1 || !chassis()) return false;
    const auto& pad=sources.front();
    if (!collection(pad.vendorId,pad.productId,pad.usagePage,pad.usage) ||
        !pad.baseContainerDeviceInstanceId.starts_with("USB\\VID_28DE&PID_1205\\")) return false;
    return selectExact(selection(),sources)!=nullptr;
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
inline std::shared_ptr<MotorEndpoint> openMotor(const touchhaptic::SourceToken& token,DWORD* openError=nullptr) {
    if (openError) *openError=0;
    std::string path;
    {
        std::lock_guard lock(gate);
        if (!source || ambiguous || token.generation != revision) return {};
        path = sourcePath;
    }
    auto motor = std::make_shared<MotorEndpoint>();
    motor->handle = CreateFileW(U2W(path).c_str(), GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (motor->handle == INVALID_HANDLE_VALUE) {
        if (openError) *openError=GetLastError();
        return {};
    }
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
