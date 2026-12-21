#pragma once
// ROG Xbox Ally: a remapped key can move from the vendor collection to
// Consumer Control. This window has no keyboard registration or system hook.
static unsigned rogVolumeSlots() noexcept {
    HKEY key = nullptr;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, L"Software\\ASUS\\ARMOURY CRATE Service\\GamepadCustomize",
                     0, KEY_QUERY_VALUE, &key) != ERROR_SUCCESS) return 0;
    const auto get = [key](const wchar_t* name) {
        DWORD value = 0, bytes = sizeof(value);
        return RegGetValueW(key, nullptr, name, RRF_RT_REG_DWORD, nullptr, &value, &bytes) == ERROR_SUCCESS
            && bytes == sizeof(value) ? value : MAXDWORD;
    };
    const auto enabled = get(L"RemapEnabled"), cc = get(L"CCBtnSFunctId"), lib = get(L"LibBtnSFunctId");
    const auto ccLong = get(L"CCBtnLFunctId"), libLong = get(L"LibBtnLFunctId");
    RegCloseKey(key);
    if (enabled != 1 || cc == MAXDWORD || lib == MAXDWORD || ccLong == MAXDWORD || libLong == MAXDWORD) return 0;
    const unsigned slots = (cc == 4 ? 1u : 0u) | (lib == 4 ? 2u : 0u);
    // A long press on the other key must not masquerade as the selected short press.
    if ((ccLong == 4 && cc != 4) || (libLong == 4 && lib != 4)) return 0;
    return slots;
}

namespace rogVolume {
struct Press {
    HANDLE device{};
    uint64_t generation{}, epoch{}, revision{}, started{};
    unsigned slots{};
    ymcc::sleeppower::SharedPowerV1 power{};
};
static Press pending; // Only the UI thread owns this message window.
static HWND sink = nullptr;

static bool eligible(HANDLE device, const RID_DEVICE_INFO_HID& info) {
    if (info.usUsagePage != 12 || info.usUsage != 1 || info.dwVendorId != 0x0b05 ||
        info.dwProductId != 0x1b4c || embeddedGuideRoute() != ymcc::win5Menu::Route::XboxAlly) return false;
    const auto path = rawInputDeviceInterfacePath(device);
    const auto id = ascii_lower(W2U(path));
    if (!id.starts_with(R"(\\?\hid#vid_0b05&pid_1b4c&mi_02&col02#)")) return false;
    std::wstring usb;
    if (!deviceInterfaceUsbInstance(path.c_str(), usb)) return false;
    const auto root = hidHideUpper(W2U(usb));
    if (!root.starts_with("USB\\VID_0B05&PID_1B4C\\")) return false;
    // Reject external USB ports even if the model and the selected pad match.
    if (pending.device != device && externalPriorityUsbPortKindWithEvidence(root,nullptr,0) != 0) return false;
    std::lock_guard lock(g_hidHidePhysicalIdentityMx);
    const auto& selected = g_hidHidePhysicalIdentity;
    return selected.resolved && selected.vendorId == info.dwVendorId && selected.productId == info.dwProductId &&
        hidHideUpper(selected.baseContainerDeviceInstanceId) == root &&
        hidHideUpper(selected.deviceInstanceId).starts_with("HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\");
}

static void edge(HANDLE device, bool down) {
    const auto generation = g_oemProducerGenerations[static_cast<size_t>(OemProducerId::RogClick)].load();
    const auto epoch = g_oemShortcutEdgeEpoch.load();
    const auto revision = g_keyboardModifierDeviceGeneration.load();
    const auto now = GetTickCount64();
    if (!device || g_exitRequested.load() || !generation || !revision ||
        !oemProducerCurrent(OemProducerId::RogClick, generation)) { pending = {}; return; }
    if (down) {
        if (pending.device && pending.revision == revision && pending.generation == generation &&
            sharedPowerLifecycleCurrent(pending.power)) return; // typematic
        pending = {};
        Press next{device,generation,epoch,revision,now,rogVolumeSlots()};
        if (next.slots && captureSharedPowerLifecycle(next.power)) pending = next;
        return;
    }
    const auto p = pending;
    pending = {};
    if (p.device != device || p.generation != generation || p.epoch != epoch || p.revision != revision ||
        now < p.started || now - p.started > 1500 || !sharedPowerLifecycleCurrent(p.power) ||
        !p.slots || rogVolumeSlots() != p.slots) return;
    const bool shared = p.slots == 3, recording = g_shortcutRecordingActive.load();
    uint64_t bit = p.slots == 1 ? kOemBitCc : p.slots == 2 ? kOemBitLib : 0;
    appendNativeLifecycleLog("rog-front-key-observed", {{"inputRoute","rog-consumer"},{"usage",234},
        {"slots",p.slots},{"recording",recording},{"deviceRevision",revision}});
    try { nativeOneXOemObserve(bit, shared ? "rog-shared-volume" : "rog-consumer", &p.power); }
    catch (...) { /* Status is independent of the shortcut owner. */ }
    if (recording) {
        // The shared control is a logical shortcut. It has no physical-key evidence.
        const auto allowed = g_shortcutRecordingOemMask.load();
        if (g_shortcutRecordingAwaitNeutral || g_shortcutRecordingMask ||
            (shared ? (allowed & (kOemBitCc | kOemBitLib)) != (kOemBitCc | kOemBitLib) : !(allowed & bit)) ||
            !gamepadUiInputEligible() || customSteamLibraryInputSuppressed() || radialHasInputOwner() ||
            gamepadShortcutRecordingMask(g_curW,g_curPad) || nativeOemKeyMask(true)) return;
        if (shared) emitShortcutRecordingInput({{"codes",json::array()},{"inputs",json::array()},
            {"released",true},{"rogSourceKey","SharedVolumeDown"}});
        else emitShortcutRecordingInput({{"codes",json::array()},{"released",true},{"rogSourceKey","VolumeDown"},
            {"inputs",json::array({{{"source","oem"},{"code",bit == kOemBitCc ? "cc" : "lib"}}})}});
        return;
    }
    // Only an explicitly saved consumer binding may run. Both physical
    // buttons may share one owner, never execute both sets of rules.
    bool bound = false;
    for (const auto& rule : g_nativeKeyboardShortcuts) {
        if (rule.rogSourceVk != VK_VOLUME_DOWN || rule.rogSharedVolumeDown != shared) continue;
        if (rule.requiredMask != kOemBitCc && rule.requiredMask != kOemBitLib) continue;
        if (bit && rule.requiredMask != bit) { if (shared) return; continue; }
        bit = rule.requiredMask;
        bound = true;
    }
    if (bound && epoch == g_oemShortcutEdgeEpoch.load() && !g_shortcutRecordingActive.load())
        (void)oemProducerPublishRogClick(generation,VK_VOLUME_DOWN,bit,p.power);
}

static void input(HRAWINPUT message) {
    alignas(RAWINPUT) BYTE bytes[4096]{};
    UINT size = sizeof(bytes);
    const auto got = GetRawInputData(message,RID_INPUT,bytes,&size,sizeof(RAWINPUTHEADER));
    constexpr auto offset = offsetof(RAWINPUT,data.hid.bRawData);
    if (got < offset || got > sizeof(bytes)) { pending = {}; return; }
    auto& raw = *reinterpret_cast<RAWINPUT*>(bytes);
    const auto device = raw.header.hDevice;
    const auto width = raw.data.hid.dwSizeHid, count = raw.data.hid.dwCount;
    if (!device || raw.header.dwType != RIM_TYPEHID || raw.header.dwSize != got ||
        width < 2 || !count || count > (got - offset) / width) { pending = {}; return; }
    RID_DEVICE_INFO info{};
    info.cbSize = size = sizeof(info);
    if (GetRawInputDeviceInfoW(device,RIDI_DEVICEINFO,&info,&size) != sizeof(info) ||
        info.dwType != RIM_TYPEHID || !eligible(device, info.hid)) {
        if (pending.device == device) pending = {};
        return;
    }
    alignas(16) BYTE data[16384]{};
    size = sizeof(data);
    auto prep = reinterpret_cast<PHIDP_PREPARSED_DATA>(data);
    HIDP_CAPS caps{};
    if (GetRawInputDeviceInfoW(device,RIDI_PREPARSEDDATA,data,&size) == UINT(-1) ||
        HidP_GetCaps(prep,&caps) != HIDP_STATUS_SUCCESS || caps.InputReportByteLength != width ||
        caps.UsagePage != 12 || caps.Usage != 1) { pending = {}; return; }
    for (DWORD i = 0; i < count; ++i) {
        auto report = bytes + offset + i * width;
        if (*report != 2) continue;
        USAGE usages[64]{};
        ULONG length = 64;
        if (HidP_GetUsages(HidP_Input,12,0,usages,&length,prep,reinterpret_cast<PCHAR>(report),width)
            != HIDP_STATUS_SUCCESS || length > 1 || (length && usages[0] != 234)) { pending = {}; continue; }
        edge(device,length == 1);
    }
}

static LRESULT CALLBACK window(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
    if (msg == WM_INPUT_DEVICE_CHANGE || msg == WM_NCDESTROY) {
        pending = {};
        if (msg == WM_INPUT_DEVICE_CHANGE) g_keyboardModifierDeviceGeneration.fetch_add(1,std::memory_order_acq_rel);
    }
    if (msg == WM_INPUT) {
        try { input(reinterpret_cast<HRAWINPUT>(l)); } catch (...) { pending = {}; }
    }
    return DefWindowProcW(hwnd,msg,w,l);
}
} // namespace rogVolume

static void registerRogVolumeInput() {
    using namespace rogVolume;
    pending = {};
    if (!sink || !IsWindow(sink)) {
        WNDCLASSW wc{};
        wc.hInstance = GetModuleHandleW(nullptr);
        wc.lpfnWndProc = rogVolume::window;
        wc.lpszClassName = L"YMCC_RogConsumerSink";
        if (!RegisterClassW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return;
        sink = CreateWindowExW(0,wc.lpszClassName,L"",0,0,0,0,0,HWND_MESSAGE,nullptr,wc.hInstance,nullptr);
    }
    RAWINPUTDEVICE device{12,1,RIDEV_INPUTSINK | RIDEV_DEVNOTIFY,sink};
    const bool ok = sink && RegisterRawInputDevices(&device,1,sizeof(device));
    appendNativeLifecycleLog("rog-oem-key-gate",{{"inputRoute","rog-consumer"},{"registered",ok},{"slots",rogVolumeSlots()}});
}
