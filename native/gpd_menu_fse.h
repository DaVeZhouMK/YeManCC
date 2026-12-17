// Included after the physical Menu proof. Only the serial worker talks to
// GameInput. Its callback never dispatches an action or changes the BUS pad.
namespace ymccBackgroundUi { static bool fseActive(); }
namespace gpdMenuFse {
using namespace ymcc::win5Menu;
struct Mailbox {
    std::mutex mutex;
    Source requested{};
    GuideEdges edges{};
    uint64_t revision = 0, retryAt = 0;
    bool queued = false, installed = false, retiring = false;
};
static Mailbox mailbox;

struct Subscription {
    HMODULE module = nullptr;
    Microsoft::WRL::ComPtr<IGameInput> api;
    Microsoft::WRL::ComPtr<IGameInputDevice> device;
    GameInputCallbackToken token = 0;
    Source source{};
    uint64_t revision = 0;

    bool close() noexcept {
        if (token) {
            api->StopCallback(token);
            if (!api->UnregisterCallback(token, 200000)) return false;
            token = 0;
        }
        device.Reset();
        api.Reset();
        if (module) FreeLibrary(std::exchange(module, nullptr));
        return true;
    }

    static void CALLBACK receive(GameInputCallbackToken, void* context, IGameInputDevice* sender,
            uint64_t timestamp, GameInputSystemButtons buttons, GameInputSystemButtons previous) noexcept {
        auto& self = *static_cast<Subscription*>(context);
        if (sender != self.device.Get() || !((buttons ^ previous) & GameInputSystemButtonGuide) ||
            !win5MenuSourceCurrent(self.source)) return;
        const auto now = GetTickCount64();
        const auto clock = self.api->GetCurrentTimestamp();
        if (!timestamp || timestamp > clock || clock-timestamp > ShortPress::maximumSampleGapMs*1000 ||
            now <= (clock-timestamp)/1000) return;
        const Session session{self.source, g_oemShortcutEdgeEpoch.load(),
            reinterpret_cast<uintptr_t>(GetForegroundWindow()), g_shortcutRecordingActive.load(), true};
        std::lock_guard lock(mailbox.mutex);
        if (self.revision != mailbox.revision || !mailbox.installed) return;
        mailbox.edges.edge(session, (buttons & GameInputSystemButtonGuide) != 0, now-(clock-timestamp)/1000);
    }

    HRESULT bind(const Source& next, uint64_t ticket) {
        if (!close()) return HRESULT_FROM_WIN32(ERROR_BUSY);
        source = next;
        revision = ticket;
        if (!source.valid() || !win5MenuSourceCurrent(source)) return S_FALSE;
        std::wstring path;
        UsbId usb;
        {
            std::lock_guard lock(g_win5MenuProofMx);
            if (g_win5MenuUsbProof.source != source || g_win5MenuUsbProof.portKind != 0) return S_FALSE;
            path = g_win5MenuUsbProof.path;
            usb = g_win5MenuUsbProof.usb;
        }
        if (path.empty() || !usb.vid) return S_FALSE;
        module = LoadLibraryExW(L"GameInput.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!module) return HRESULT_FROM_WIN32(GetLastError());
        const auto create = reinterpret_cast<decltype(&GameInputCreate)>(GetProcAddress(module,"GameInputCreate"));
        if (!create) return E_NOINTERFACE;
        HRESULT hr = create(api.GetAddressOf());
        if (FAILED(hr) || !api) return FAILED(hr) ? hr : E_POINTER;
        hr = api->FindDeviceFromPlatformString(path.c_str(), device.GetAddressOf());
        if (FAILED(hr) || !device) {
            // The HID collection may be the platform string instead of
            // XUSB. Accept it only with the same path AND USB instance.
            std::string hid;
            {
                std::lock_guard lock(g_hidHidePhysicalIdentityMx);
                const auto& id = g_hidHidePhysicalIdentity;
                if (id.resolved && !_wcsicmp(U2W(id.baseContainerDevicePath).c_str(),path.c_str()))
                    hid = id.sourcePath;
            }
            std::wstring root, other;
            const auto alternate = U2W(hid);
            if (alternate.empty() || !deviceInterfaceUsbInstance(path.c_str(),root) || root.empty() ||
                !deviceInterfaceUsbInstance(alternate.c_str(),other) || _wcsicmp(root.c_str(),other.c_str()))
                return FAILED(hr) ? hr : E_POINTER;
            hr = api->FindDeviceFromPlatformString(alternate.c_str(),device.ReleaseAndGetAddressOf());
        }
        if (FAILED(hr) || !device) return FAILED(hr) ? hr : E_POINTER;
        const auto* info = device->GetDeviceInfo();
        if (!info || !usb.matches(info->vendorId,info->productId) ||
            !(info->supportedInput & GameInputKindGamepad) || !(device->GetDeviceStatus() & GameInputDeviceConnected) ||
            !win5MenuSourceCurrent(source)) return S_FALSE;
        // Windows SDK inbox ABI. No exclusive foreground or aggregate capture.
        return api->RegisterSystemButtonCallback(device.Get(),GameInputSystemButtonGuide,this,receive,&token);
    }
};

// The serial worker owns this until joined. Never unload a DLL from a TLS
// destructor (Windows runs thread-detach callbacks under the loader lock).
static Subscription owner;
static void shutdown() noexcept {
    {
        std::lock_guard lock(mailbox.mutex);
        ++mailbox.revision;
        mailbox.installed = false;
        mailbox.edges = {};
    }
    // A retained callback must finish before the exit owner releases its resources.
    while (!owner.close()) Sleep(200);
}

static void reconcile() noexcept {
    Source target;
    uint64_t ticket;
    {
        std::lock_guard lock(mailbox.mutex);
        target = mailbox.requested;
        ticket = mailbox.revision;
    }
    HRESULT hr = E_FAIL;
    try { hr = owner.bind(target,ticket); } catch (...) {}
    const bool bound = hr == S_OK && owner.token && win5MenuSourceCurrent(target);
    bool installed;
    {
        std::lock_guard lock(mailbox.mutex);
        installed = ticket == mailbox.revision && bound;
        mailbox.installed = installed;
    }
    const bool retiring = !installed && !owner.close();
    {
        std::lock_guard lock(mailbox.mutex);
        mailbox.queued = false;
        mailbox.retiring = retiring || (installed && ticket != mailbox.revision);
        mailbox.retryAt = retiring ? GetTickCount64()+250 :
            ticket == mailbox.revision && !installed && target.valid() ? GetTickCount64()+30000 : 0;
    }
    try {
        if (win5MenuDiagnosticEnabled()) appendNativeLifecycleLog("gpd-menu-fse-binding",{
            {"slot",target.slot},{"episode",target.episode},{"revision",ticket},{"result",hr},
            {"requested",target.valid()},{"installed",installed},{"deviceBound",installed},{"keyId",embeddedGuideCode()}});
    } catch (...) {}
}

// Called under g_gamepadReadMx. A change immediately revokes the old callback, even if the serial
// worker is busy. Queue at most one rebind and never open devices on the UI.
static GuideEdges update(const Source& wanted) noexcept {
    std::lock_guard lock(mailbox.mutex);
    if (wanted != mailbox.requested) {
        mailbox.retiring |= mailbox.installed;
        mailbox.requested = wanted;
        ++mailbox.revision;
        mailbox.installed = false;
        mailbox.edges = {};
        mailbox.retryAt = 0;
    }
    if ((wanted.valid() || mailbox.retiring) && !mailbox.installed && !mailbox.queued &&
        GetTickCount64() >= mailbox.retryAt) {
        try { mailbox.queued = gamepadSerialSubmit(reconcile); } catch (...) {}
        if (!mailbox.queued) mailbox.retryAt = GetTickCount64()+250;
    }
    const auto edges = mailbox.edges;
    if (edges.up || edges.invalid || (edges.down && GetTickCount64() > edges.down + ShortPress::maximumHoldMs))
        mailbox.edges = {};
    return edges;
}
} // namespace gpdMenuFse
