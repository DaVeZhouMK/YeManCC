// Included by main.cpp after the existing XInput and read-only USB helpers.

static bool win5HomeBoard() noexcept {
    return g_machineIdentity.resolved && g_machineIdentity.family == YmccFamily::Gpd &&
        g_machineIdentity.deviceClass == "HandheldCompanion.Devices.GPDWin5" &&
        _stricmp(g_machineIdentity.product.c_str(), "G1618-05") == 0;
}

// One selected built-in controller. Never infer a Guide from a mouse, Win+G,
// a virtual persona, or a vendor key with a similar display name.
static ymcc::win5Menu::Route embeddedGuideRoute() noexcept {
    using Route = ymcc::win5Menu::Route;
    const auto& id = g_machineIdentity;
    if (!id.resolved) return Route::None;
    if (id.family == YmccFamily::Gpd && ymcc::win5Menu::menuBoard(id.manufacturer,id.product,id.deviceClass))
        return Route::Gpd;
    if (id.manufacturer == "ASUSTEK COMPUTER INC." &&
        ((id.family == YmccFamily::AsusRogAllyX && id.product == "RC73XA" &&
          id.deviceClass == "HandheldCompanion.Devices.XboxROGAllyX") ||
         (id.family == YmccFamily::AsusRogAlly && id.product == "RC73YA" &&
          id.deviceClass == "HandheldCompanion.Devices.XboxROGAlly"))) return Route::XboxAlly;
    if (id.family == YmccFamily::OneXPlayer &&
        (id.deviceClass == "HandheldCompanion.Devices.OneXPlayer2" ||
         id.deviceClass == "HandheldCompanion.Devices.OneXPlayer2Pro") &&
        ymcc::capabilities::oem::resolveOneXDeviceClass(id.manufacturer,id.product,id.systemVersion) == id.deviceClass)
        return Route::OneX2;
    return Route::None;
}
static const char* embeddedGuideCode() noexcept {
    return ymcc::win5Menu::codeFor(embeddedGuideRoute());
}
static bool win5MenuBoard() noexcept {
    return embeddedGuideRoute() != ymcc::win5Menu::Route::None;
}

static bool win5MenuSourceCurrent(const ymcc::win5Menu::Source& source) noexcept {
    ymcc::sleeppower::SharedPowerV1 live;
    return source.valid() && g_powerLifecycle.load() == PowerLifecycle::Ready &&
        source.power == currentPowerGeneration() && source.topology == g_xinputTopologyEpoch.load() &&
        source.identity == g_xinputSlotIdentityEpoch.load() && source.intent == g_inputHostVirtualIntentRevision.load() &&
        !g_inputHostVirtualIntentWriters.load() && !g_externalPriorityVirtualSuspended.load() && !g_exitRequested.load() &&
        captureSharedPowerLifecycle(live) &&
        source.matchesPower(live.generation, live.suspendSerial, live.observedNotificationSequence);
}

struct Win5MenuUsbProof {
    ymcc::win5Menu::Source source;
    std::wstring path;
    int portKind = -1;
    ymcc::win5Menu::UsbId usb{};
};
static std::mutex g_win5MenuProofMx;
static Win5MenuUsbProof g_win5MenuUsbProof;
static std::atomic<bool> g_win5MenuProofQueued{false};
static std::atomic<bool> g_win5MenuRuleDemand{false};
static std::atomic<uint64_t> g_win5MenuSourceRevision{1};

// Protected by g_gamepadReadMx. Only the UI publishes a source and a level.
// Keep one real UI neutral across the next interval. USB confirmation may
// arrive during that interval. Only a matching BUS read may contribute DOWN.
// A confirmed neutral has already reached MenuGesture and must not be replayed.
struct RogGuidePending {
    ymcc::win5Menu::Session session{};
    uint64_t neutral = 0, down = 0;
    bool consumedNeutral = false;
    bool fresh(uint64_t now) const noexcept {
        return neutral && now >= neutral && now - neutral <= ymcc::win5Menu::ShortPress::maximumSampleGapMs;
    }
};
struct Win5MenuSample {
    ymcc::win5Menu::Source source;
    ymcc::win5Menu::Reading reading = ymcc::win5Menu::Reading::Unavailable;
    RogGuidePending pending{};
    ymcc::sleeppower::SharedPowerV1 observationPower{};
};
static Win5MenuSample g_win5MenuSample;

static bool win5MenuActionSourceCurrent(const ymcc::win5Menu::Source& source, uint64_t revision,
        uint64_t observed, uintptr_t foreground) noexcept {
    return revision && revision == g_win5MenuSourceRevision.load(std::memory_order_acquire) &&
        observed &&
        foreground && foreground == reinterpret_cast<uintptr_t>(GetForegroundWindow()) && win5MenuSourceCurrent(source);
}

static void win5MenuConfirmUsbAsync(const ymcc::win5Menu::Source& source, std::wstring_view path) {
    if (g_win5MenuProofQueued.exchange(true, std::memory_order_acq_rel)) return;
    try {
        if (gamepadSerialSubmit([source, path = std::wstring(path)] {
            struct Done { ~Done() { g_win5MenuProofQueued.store(false, std::memory_order_release); } } done;
            if (!win5MenuSourceCurrent(source)) return;
            std::wstring instance;
            const bool rootKnown = deviceInterfaceUsbInstance(path.c_str(), instance);
            const auto root = rootKnown ? hidHideUpper(W2U(instance)) : std::string{};
            // The observed XUSB device class is necessary, not sufficient. An
            // external port anywhere in the parent chain defeats admission.
            const auto usb = ymcc::win5Menu::usbId(embeddedGuideRoute(), root);
            const int kind = usb.vid
                ? externalPriorityUsbPortKindWithEvidence(root, nullptr, 0) : -1;
            {
                std::lock_guard<std::mutex> lock(g_win5MenuProofMx);
                if (!win5MenuSourceCurrent(source)) return;
                g_win5MenuUsbProof = {source, path, kind, usb};
            }
            appendNativeLifecycleLog("win5-menu-source", {{"sourceLaneV1", 1}, {"slot", source.slot}, {"episode", source.episode},
                {"power", source.power}, {"topology", source.topology}, {"identity", source.identity}, {"intent", source.intent},
                {"portKind", kind}, {"root", root}, {"admitted", kind == 0}, {"readOnly", true},
                {"keyId",embeddedGuideCode()}});
        })) return;
    } catch (...) { /* No probe means no new source admission. */ }
    g_win5MenuProofQueued.store(false, std::memory_order_release);
}

// The caller already checked the selected slot, physical read route and
// current power/identity. Never start a USB probe or wait on one from the BUS.
static bool rogGuidePendingDown(const ymcc::win5Menu::Source& read, std::wstring_view path,
        uint64_t now) noexcept {
    auto& p = g_win5MenuSample.pending;
    if (!p.fresh(now) || now <= p.neutral || p.session.source != read || path.empty() ||
        p.session.ruleEpoch != g_oemShortcutEdgeEpoch.load(std::memory_order_acquire) ||
        !p.session.foreground || p.session.foreground != reinterpret_cast<uintptr_t>(GetForegroundWindow()) ||
        g_shortcutRecordingActive.load(std::memory_order_acquire) || g_inputReleaseRequired.load(std::memory_order_acquire))
        return false;
    std::unique_lock lock(g_win5MenuProofMx, std::try_to_lock);
    if (!lock.owns_lock()) return false;
    const auto& proof = g_win5MenuUsbProof;
    return proof.source == read && proof.path == path && proof.portKind == 0 &&
        (proof.usb.matches(0x0b05, 0x1b4c) || proof.usb.matches(0x0b05, 0x1abe));
}

static void win5MenuPublishSample(bool requested, const std::array<Win5GuideRead, 4>& reads,
        const ymcc::sleeppower::SharedPowerV1& samplePower, ULONGLONG power,
        unsigned topology, unsigned identity, ULONGLONG intent, DWORD admitted) noexcept {
    Win5MenuSample next;
    const auto slot = g_xinputSemanticSlot;
    if (requested && ymcc::sleeppower::powerAdmitted(samplePower) && samplePower.generation == power &&
            slot < 4 && (admitted & (1u << slot)) &&
            !((g_xinputVirtualEndpointMask | g_xinputSlotUnknownMask) & (1u << slot)) &&
            g_xinputSlotIdentityResolvedEpoch[slot] == identity) {
        const auto proof = g_xinputFeedbackIdentity[slot].capture(identity, power);
        const auto path = g_xinputFeedbackIdentity[slot].physicalPath(identity, power);
        // Bind Guide readings and USB confirmation to the sleep scope captured before polling.
        const ymcc::win5Menu::Source source{power, topology, identity, intent, proof.episode, slot,
            samplePower.suspendSerial, samplePower.observedNotificationSequence};
        const auto status = reads[slot].status;
        if (!path.empty() && win5MenuSourceCurrent(source) &&
            (status == Win5GuideProbe::Up || status == Win5GuideProbe::Down ||
             status == Win5GuideProbe::OrdinalUnavailable || status == Win5GuideProbe::OrdinalFailed)) {
            bool known = false;
            int portKind = -1;
            {
                std::unique_lock<std::mutex> lock(g_win5MenuProofMx, std::try_to_lock);
                if (lock.owns_lock() && g_win5MenuUsbProof.source == source && path == g_win5MenuUsbProof.path) {
                    known = true;
                    portKind = g_win5MenuUsbProof.portKind;
                }
            }
            if (!known) {
                if (status == Win5GuideProbe::Up && embeddedGuideRoute() == ymcc::win5Menu::Route::XboxAlly)
                    next.pending.session.source = source;
                win5MenuConfirmUsbAsync(source, path);
            }
            if (ymcc::win5Menu::qualifies(true, known, win5MenuSourceCurrent(source), true, false, false, portKind))
                next = {source, status == Win5GuideProbe::Down ? ymcc::win5Menu::Reading::Down :
                    status == Win5GuideProbe::Up ? ymcc::win5Menu::Reading::Up : ymcc::win5Menu::Reading::Unavailable};
        }
    }
    if (next.source.valid()) next.observationPower = samplePower;
    if (g_win5MenuSample.pending.neutral && next.source == g_win5MenuSample.pending.session.source)
        next.pending = g_win5MenuSample.pending;
    if (g_win5MenuSample.source != next.source) g_win5MenuSourceRevision.fetch_add(1, std::memory_order_release);
    g_win5MenuSample = next;
}
