#pragma once

// Only the serialized Neptune publication lane mutates a session. Readers include the
// shortcut worker under the OEM mutex, so never take the HID/cache locks here.
namespace neptuneShortcut {
using namespace ymcc::neptune_source;
struct Binding {
    std::atomic<uint64_t> tick{}, revision{}, raw{}, power{}, intent{};
    std::atomic<unsigned> topology{}, identity{};
    bool current() const noexcept {
        const auto at = tick.load(std::memory_order_acquire);
        return at && currentReport(revision.load(), at, GetTickCount64()) &&
            raw.load() == g_hidResolveCacheGeneration.load() &&
            topology.load() == g_xinputTopologyEpoch.load() && identity.load() == g_xinputSlotIdentityEpoch.load() &&
            power.load() == currentPowerGeneration() && g_powerLifecycle.load() == PowerLifecycle::Ready &&
            intent.load() == g_inputHostVirtualIntentRevision.load() && !g_inputHostVirtualIntentWriters.load() &&
            !g_externalPriorityVirtualSuspended.load() && !g_exitRequested.load() && tick.load() != 0;
    }
};
static Binding binding;
static constexpr auto producer = OemProducerId::Neptune;
static uint64_t generation{}, lastMask{};
static ymcc::sleeppower::SharedPowerV1 publication{};

static void retire() {
    binding.tick.store(0, std::memory_order_release);
    const auto old = std::exchange(generation, 0);
    if (old) (void)oemProducerCancel(producer, old);
}

static void observe(const Sample& sample, const BYTE* reports, size_t count, uint64_t intent) {
    if (!currentReport(sample.revision,sample.tick,GetTickCount64()) ||
        sample.rawGeneration != g_hidResolveCacheGeneration.load() || sample.identity != g_xinputSlotIdentityEpoch.load() ||
        sample.topology != g_xinputTopologyEpoch.load() || sample.power != currentPowerGeneration() ||
        g_powerLifecycle.load() != PowerLifecycle::Ready || g_externalPriorityVirtualSuspended.load() ||
        g_exitRequested.load() || g_inputHostVirtualIntentWriters.load() || intent != g_inputHostVirtualIntentRevision.load()) {
        retire();
        return;
    }
    if (!binding.current() || !ymcc::sleeppower::samePowerRevocation(publication,sample.publication)) retire();
    for (size_t i = 0; i < count; ++i) {
        auto pad = sample.pad;
        if (i+1 < count) {
            const auto frame = ymcc::neptune_input::decodeWindowsInput(reports + 65*i,65,65);
            if (!frame) { retire(); continue; }
            pad = ymcc::neptune_input::standardGamepad(frame.input);
        }
        const uint64_t mask = (pad.guide ? kOemBitSpecial : 0) | (pad.quickAccess ? kOemBitSpecial2 : 0);
        if (!generation) {
            // Held at attach/resume is neither a press nor a release.
            if (mask) continue;
            generation = oemProducerBegin(producer);
            if (!generation) return;
            binding.raw = sample.rawGeneration;
            binding.revision = sample.revision;
            binding.power = sample.power;
            binding.intent = intent;
            binding.topology = sample.topology;
            binding.identity = sample.identity;
            publication = sample.publication;
            lastMask = UINT64_MAX;
        }
        binding.tick.store(sample.tick, std::memory_order_release);
        if (mask == lastMask) continue;
        if (!binding.current() || !oemProducerPublish(producer,generation,mask,UINT64_MAX,&sample.publication)) {
            retire();
            return;
        }
        lastMask = mask;
    }
}
} // namespace neptuneShortcut
static bool neptuneOemCurrent() noexcept { return neptuneShortcut::binding.current(); }
