// RTSS is a 32-bit plugin host even on x64 Windows. This DLL is loaded ONLY
// by RTSS via its documented client-plugin Start/Stop ABI. Never load it in
// YMCC, inject it remotely, or call OverlayEditor's export in another process.
// SDK: HotkeyHandler/OverlayEditorInterface.cpp -> PostOverlayMessage("Load")
//      Overlay/ProcessMessage -> Load -> UM_OVERLAY_LOADED -> Update + InitTimer.
#include "overlay_load_queue.h"
#include "overlay_power_wire.h"
#include "overlay_native_anchor.h"
#include "../sleep_power_remote_client.h"
#include "../rtss_profile_text.h"
#include <cwchar>

using namespace ymcc::rtss;
using namespace ymcc::sleeppower::remote;
static HMODULE g_module = nullptr;
static HWND g_window = nullptr;
static OverlayLoadQueue g_load;
static constexpr UINT kExecute = WM_APP + 41;
static constexpr UINT kComplete = WM_APP + 42;
static constexpr UINT kImportReady = WM_APP + 43;
struct ScopedImport {
    OverlayPowerPacket wire;
    std::shared_ptr<NativeObservationClient> permit;
    std::atomic<bool> ready{false},postFailed{false};
    HMODULE moduleHold=nullptr;
    HWND replyWindow=nullptr;
    wchar_t anchor[MAX_PATH]{};
    std::uint32_t ticket=0;
    Reply importError=Reply::NativeUntrusted;
};
static std::shared_ptr<ScopedImport> g_import;
static HANDLE g_importThread=nullptr;
static Reply g_scopedReply=Reply::UnknownRequest;
static std::uint32_t g_importSerial=0,g_loadTicket=0;
static void reapImportThread(bool wait) noexcept {
    if(g_importThread&&WaitForSingleObject(g_importThread,wait?INFINITE:0)==WAIT_OBJECT_0){
        CloseHandle(g_importThread);g_importThread=nullptr;
    }
    NativeObservationClient::reap();
}
static bool scopedCurrent(std::uint32_t operation) noexcept {
    return operation&&g_import&&operation==g_import->ticket&&g_scopedReply==Reply::Accepted&&
        g_import->ready.load(std::memory_order_acquire)&&g_import->permit&&g_import->permit->rtssOverlayCurrentLocal();
}
static bool loadCurrent(std::uint32_t ticket) noexcept {
    return ticket&&ticket==g_loadTicket&&g_import&&scopedCurrent(g_import->ticket)&&g_load.executing(ticket);
}
static void finishScoped(Reply reply) noexcept {
    g_scopedReply=reply;
    if(g_import&&g_import->ready.load(std::memory_order_acquire))g_import->permit.reset();
}
static DWORD WINAPI runScopedImport(void* value) noexcept {
    HMODULE module=nullptr;
    {
        std::unique_ptr<std::shared_ptr<ScopedImport>> owner(static_cast<std::shared_ptr<ScopedImport>*>(value));
        auto& work=**owner;module=work.moduleHold;
        RemoteOfferV1 offer;std::wstring anchor;
        if(decodeOverlayPowerPacket(work.wire,offer)&&readOverlayNativeAnchor(work.anchor,anchor)){
            KernelHandle peer(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,offer.binding.provider.pid));
            if(peer&&overlayNativeImageMatches(peer.get(),anchor)){
                work.importError=Reply::PowerRetired;
                work.permit=NativeObservationClient::importRtssOverlayCommand(offer,peer.get(),offer.binding.request,true);
            }
        }
        work.ready.store(true,std::memory_order_release);
        if(!PostMessageW(work.replyWindow,kImportReady,work.ticket,0))work.postFailed.store(true,std::memory_order_release);
    }
    FreeLibraryAndExitThread(module,0);
}
using PostOverlayMessageFn = void (*)(LPCSTR, LPCSTR, LPCSTR);

static bool pluginFile(const wchar_t* leaf, wchar_t (&path)[MAX_PATH]) {
    const DWORD length = GetModuleFileNameW(g_module, path, MAX_PATH);
    if (!length || length >= MAX_PATH) return false;
    wchar_t* slash = std::wcsrchr(path, L'\\');
    if (!slash) return false;
    slash[1] = 0;
    return wcscat_s(path, leaf) == 0;
}
static bool templateExists(const char* name) {
    wchar_t path[MAX_PATH]{};
    wchar_t wide[64]{};
    if (!MultiByteToWideChar(CP_ACP, 0, name, -1, wide, 64) ||
        !pluginFile(L"Overlays\\", path) || wcscat_s(path, wide)) return false;
    const DWORD attrs = GetFileAttributesW(path);
    if (attrs == INVALID_FILE_ATTRIBUTES || (attrs & FILE_ATTRIBUTE_DIRECTORY)) return false;
    // COverlay::Load silently treats missing/invalid files as zero-layer overlays.
    // Reject those BEFORE disturbing a currently visible layout.
    const int layers = GetPrivateProfileIntW(L"General", L"Layers", -1, path);
    if (!std::strcmp(name, "Empty.ovl")) return layers == 0;
    if (layers <= 0 || layers > 4096) return false;
    for (int i = 0; i < layers; ++i) {
        wchar_t section[32]{}, contents[1024]{};
        swprintf_s(section, L"Layer%d", i);
        if (!GetPrivateProfileSectionW(section, contents, 1024, path)) return false;
    }
    return true;
}
// EnableBgnd is explicitly documented as the OSD shadow in RTSS's
// RTSSProfileInterface.h. Custom YMCC templates draw their own backgrounds:
// a Global shadow otherwise adds a second black outline to all their layers.
// Save the original setting once and restore it when YMCC monitoring is off.
static Reply applyShadowPolicy(const Packet* packet,std::uint32_t ticket) {
    __try {
        HMODULE hooks = GetModuleHandleW(L"RTSSHooks.dll");
        if (!hooks) return Reply::ProfileUnavailable;
        using LoadFn = void (*)(LPCSTR);
        using PropertyFn = BOOL (*)(LPCSTR, LPBYTE, DWORD);
        using UpdateFn = void (*)();
        auto load = reinterpret_cast<LoadFn>(GetProcAddress(hooks, "LoadProfile"));
        auto save = reinterpret_cast<LoadFn>(GetProcAddress(hooks, "SaveProfile"));
        auto get = reinterpret_cast<PropertyFn>(GetProcAddress(hooks, "GetProfileProperty"));
        auto set = reinterpret_cast<PropertyFn>(GetProcAddress(hooks, "SetProfileProperty"));
        auto update = reinterpret_cast<UpdateFn>(GetProcAddress(hooks, "UpdateProfiles"));
        if (!load || !save || !get || !set || !update) return Reply::ProfileUnavailable;
        wchar_t cfg[MAX_PATH]{};
        if (!pluginFile(L"YMCCOverlayBridge.cfg", cfg)) return Reply::PersistFailed;
        if(!loadCurrent(ticket))return Reply::PowerRetired;
        load(""); // fresh Global, not a cached profile or a game's detection settings
        DWORD current = 0;
        if (!get("EnableBgnd", reinterpret_cast<LPBYTE>(&current), sizeof(current)))
            return Reply::ProfileUnavailable;
        const int original = GetPrivateProfileIntW(L"Shadow", L"Original", -1, cfg);
        const bool off = !std::strcmp(packet->layout, "Empty.ovl");
        DWORD desired = 0;
        if (off) {
            if (original < 0) return Reply::Accepted;
            // If the user changed shadow meanwhile, don't overwrite that choice.
            desired = current == 0 ? static_cast<DWORD>(original) : current;
        } else if (original < 0) {
            if(!loadCurrent(ticket))return Reply::PowerRetired;
            if (!WritePrivateProfileStringW(L"Shadow", L"Original", current ? L"1" : L"0", cfg))
                return Reply::PersistFailed;
        }
        if (current != desired) {
            if(!loadCurrent(ticket))return Reply::PowerRetired;
            if (!set("EnableBgnd", reinterpret_cast<LPBYTE>(&desired), sizeof(desired)))
                return Reply::ProfileUnavailable;
            if(!loadCurrent(ticket))return Reply::PowerRetired;
            save(""); // SDK load/get/set/save transaction; don't change FPS/font/zoom
            if(!loadCurrent(ticket))return Reply::PowerRetired;
            update();
        }
        if(!loadCurrent(ticket))return Reply::PowerRetired;
        if (off && !WritePrivateProfileStringW(L"Shadow", L"Original", nullptr, cfg))
            return Reply::PersistFailed;
        return Reply::Accepted;
    } __except (EXCEPTION_EXECUTE_HANDLER) { return Reply::SdkException; }
}
static Reply postLoad(const Packet* packet,std::uint32_t ticket) {
    __try {
        HMODULE editor = GetModuleHandleW(L"OverlayEditor.dll");
        HWND client = nullptr;
        DWORD pid = 0;
        while ((client = FindWindowExW(nullptr, client, nullptr, L"RTSSOverlayEditorClientWnd"))) {
            if (GetWindowThreadProcessId(client, &pid) == GetCurrentThreadId() &&
                pid == GetCurrentProcessId()) break;
        }
        if (!editor || !client) return Reply::EditorUnavailable;
        auto post = reinterpret_cast<PostOverlayMessageFn>(GetProcAddress(editor, "PostOverlayMessage"));
        if (!post) return Reply::EditorUnavailable;
        const Reply profile = applyShadowPolicy(packet,ticket);
        if (profile != Reply::Accepted) return profile;
        if (!loadCurrent(ticket)) return Reply::PowerRetired;
        post("Load", "", packet->layout);
        return Reply::Accepted;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return Reply::SdkException;
    }
}
// The x64 helper refreshes the published profiles, not the x86 RTSS host's
// loaded Global property. Apply this one SDK property in the owning host.
static Reply applyOsdSupport(std::uint32_t ticket) {
    __try {
        wchar_t global[MAX_PATH]{};
        const DWORD length = GetModuleFileNameW(nullptr, global, MAX_PATH);
        if (!length || length >= MAX_PATH) return Reply::ProfileUnavailable;
        wchar_t* slash = std::wcsrchr(global, L'\\');
        if (!slash) return Reply::ProfileUnavailable;
        slash[1] = 0;
        if (wcscat_s(global, L"Profiles\\Global") ||
            !ymcc::rtssprofiletext::verifyOsdSupportEnabled(global))
            return Reply::OsdSupportUnconfirmed;

        HMODULE hooks = GetModuleHandleW(L"RTSSHooks.dll");
        if (!hooks) return Reply::ProfileUnavailable;
        using LoadFn = void (*)(LPCSTR);
        using PropertyFn = BOOL (*)(LPCSTR, LPBYTE, DWORD);
        using UpdateFn = void (*)();
        auto load = reinterpret_cast<LoadFn>(GetProcAddress(hooks, "LoadProfile"));
        auto get = reinterpret_cast<PropertyFn>(GetProcAddress(hooks, "GetProfileProperty"));
        auto set = reinterpret_cast<PropertyFn>(GetProcAddress(hooks, "SetProfileProperty"));
        auto update = reinterpret_cast<UpdateFn>(GetProcAddress(hooks, "UpdateProfiles"));
        if (!load || !get || !set || !update) return Reply::ProfileUnavailable;
        if(!scopedCurrent(ticket))return Reply::PowerRetired;
        load("");
        if(!scopedCurrent(ticket))return Reply::PowerRetired;
        DWORD enabled = 1;
        if (!set("EnableOSD", reinterpret_cast<LPBYTE>(&enabled), sizeof(enabled)))
            return Reply::OsdSupportUnconfirmed;
        // Global has already been written by YMCC. Do not SaveProfile here:
        // that can serialize stale, unrelated FPS/detection/shadow settings.
        if(!scopedCurrent(ticket))return Reply::PowerRetired;
        update();
        enabled = 0;
        return get("EnableOSD", reinterpret_cast<LPBYTE>(&enabled), sizeof(enabled)) && enabled == 1
            ? Reply::Complete : Reply::OsdSupportUnconfirmed;
    } __except (EXCEPTION_EXECUTE_HANDLER) { return Reply::SdkException; }
}
static Reply setOsdVisible(bool visible,std::uint32_t ticket) {
    __try {
        // Match RTSS's HotkeyHandler: the x86 host owns the shared flags.
        HMODULE hooks = GetModuleHandleW(L"RTSSHooks.dll");
        using SetFlagsFn = DWORD (*)(DWORD, DWORD);
        auto setFlags = hooks ? reinterpret_cast<SetFlagsFn>(GetProcAddress(hooks, "SetFlags")) : nullptr;
        if (!setFlags) return Reply::ProfileUnavailable;
        constexpr DWORD osdVisible = 1;
        if(!scopedCurrent(ticket))return Reply::PowerRetired;
        const DWORD flags = setFlags(~osdVisible, visible ? osdVisible : 0);
        if (((flags & osdVisible) != 0) != visible) return Reply::OsdStateUnconfirmed;
        if(!scopedCurrent(ticket))return Reply::OsdAppliedRetired;
        const wchar_t* titles[] = {L"RTSS", L"RivaTuner Statistics Server"};
        for (auto title : titles) {
            HWND ui = nullptr;
            while ((ui = FindWindowExW(nullptr, ui, nullptr, title))) {
                DWORD pid = 0;
                GetWindowThreadProcessId(ui, &pid);
                if (pid == GetCurrentProcessId()) {
                    if(!scopedCurrent(ticket))return Reply::OsdAppliedRetired;
                    PostMessageW(ui, WM_APP + 100, 0, 0); // WM_RTSS_UPDATESETTINGS
                    return Reply::Complete;
                }
            }
        }
        return Reply::Complete; // The SDK already applied the flag even without the settings window.
    } __except (EXCEPTION_EXECUTE_HANDLER) { return Reply::SdkException; }
}
static bool sameScopedWire(const OverlayPowerPacket& wire) noexcept {
    return g_import&&std::memcmp(&wire.binding,&g_import->wire.binding,sizeof wire.binding)==0&&
        std::memcmp(&wire.command,&g_import->wire.command,sizeof wire.command)==0&&
        std::memcmp(wire.pipe,g_import->wire.pipe,sizeof wire.pipe)==0;
}
static Reply queueScoped(HWND hwnd,const OverlayPowerPacket& wire) noexcept {
    if(sameScopedWire(wire))return g_scopedReply;
    reapImportThread(false);
    if(g_importThread||g_scopedReply==Reply::Accepted)return Reply::Busy;
    if(g_importSerial==UINT32_MAX)return Reply::QueueFailed;
    try{
        auto job=std::make_shared<ScopedImport>();job->wire=wire;job->replyWindow=hwnd;job->ticket=++g_importSerial;
        if(!pluginFile(kNativeAnchorLeaf,job->anchor))return Reply::NativeUntrusted;
        auto passed=std::make_unique<std::shared_ptr<ScopedImport>>(job);
        if(!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
            reinterpret_cast<LPCWSTR>(&runScopedImport),&job->moduleHold))return Reply::QueueFailed;
        g_importThread=CreateThread(nullptr,0,runScopedImport,passed.get(),0,nullptr);
        if(!g_importThread){FreeLibrary(job->moduleHold);return Reply::QueueFailed;}
        (void)passed.release();g_import=std::move(job);g_load.reset();g_loadTicket=0;
        g_scopedReply=Reply::Accepted;return g_scopedReply;
    }catch(...){return Reply::QueueFailed;}
}
static LRESULT CALLBACK bridgeWndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    if (msg == WM_COPYDATA) {
        const auto* data=reinterpret_cast<const COPYDATASTRUCT*>(lParam);
        if(!data||!data->lpData)return static_cast<LRESULT>(Reply::Invalid);
        if(data->dwData==kOverlayPowerCopyDataTag||data->dwData==kOverlayPowerStatusTag||data->dwData==kOverlayPowerFactsTag){
            if(data->cbData!=sizeof(OverlayPowerPacket))return static_cast<LRESULT>(Reply::Invalid);
            OverlayPowerPacket wire;std::memcpy(&wire,data->lpData,sizeof wire);
            RemoteOfferV1 offer;if(!decodeOverlayPowerPacket(wire,offer))return static_cast<LRESULT>(Reply::Invalid);
            if(g_import&&g_scopedReply==Reply::Accepted&&g_import->postFailed.load(std::memory_order_acquire))finishScoped(Reply::QueueFailed);
            if(data->dwData==kOverlayPowerCopyDataTag)return static_cast<LRESULT>(queueScoped(hwnd,wire));
            if(!sameScopedWire(wire))return static_cast<LRESULT>(Reply::UnknownRequest);
            if(data->dwData==kOverlayPowerFactsTag)return static_cast<LRESULT>(g_load.facts(wire.command));
            return static_cast<LRESULT>(g_scopedReply);
        }
        if(data->dwData!=kCopyDataTag||data->cbData!=sizeof(Packet))return static_cast<LRESULT>(Reply::Invalid);
        Packet packet;std::memcpy(&packet,data->lpData,sizeof packet);
        if(packet.version!=ymcc::rtss::kVersion)return static_cast<LRESULT>(Reply::Invalid);
        if(packet.command==Command::Ping)return static_cast<LRESULT>(Reply::Complete);
        if(packet.command==Command::ScopedCapabilities)return static_cast<LRESULT>(Reply::ScopedSupported);
        // An old/native-less caller can diagnose the bridge, never mutate it.
        return static_cast<LRESULT>(Reply::PowerRequired);
    }
    if(msg==kImportReady){
        if(!g_import||wParam!=g_import->ticket||g_scopedReply!=Reply::Accepted||g_loadTicket||
           !g_import->ready.load(std::memory_order_acquire))return 0;
        const auto operation=g_import->ticket;
        if(!g_import->permit){finishScoped(g_import->importError);return 0;}
        if(!scopedCurrent(operation)){finishScoped(Reply::PowerRetired);return 0;}
        const Packet command=g_import->wire.command;
        if(command.command==Command::Load){
            if(!templateExists(command.layout)){finishScoped(Reply::TemplateMissing);return 0;}
            g_loadTicket=g_load.enqueue(command);
            if(!g_loadTicket||!PostMessageW(hwnd,kExecute,g_loadTicket,0)){
                g_load.fail(g_loadTicket,Reply::QueueFailed);finishScoped(Reply::QueueFailed);
            }
        }else{
            // Prevent reentrant duplicate kImportReady while in the SDK.
            g_loadTicket=UINT32_MAX;
            const auto reply=command.command==Command::ApplyOsdSupport?applyOsdSupport(operation):
                setOsdVisible(command.command==Command::ShowOsd,operation);
            if(g_import&&g_import->ticket==operation)finishScoped(reply);
        }
        return 0;
    }
    if(msg==kExecute){
        const auto ticket=static_cast<std::uint32_t>(wParam);
        Packet packet;if(!g_load.start(ticket,packet))return 0;
        const auto reply=loadCurrent(ticket)?postLoad(&packet,ticket):Reply::PowerRetired;
        if(ticket!=g_loadTicket)return 0;
        if(reply!=Reply::Accepted){g_load.fail(ticket,reply);finishScoped(reply);return 0;}
        if(!g_load.dispatched(ticket))return 0;
        // A FIFO barrier after the SDK's posted message, not proof of rendering.
        if(!PostMessageW(hwnd,kComplete,ticket,0)){g_load.fail(ticket,Reply::QueueFailed);finishScoped(Reply::QueueFailed);}
        return 0;
    }
    if(msg==kComplete){
        const auto ticket=static_cast<std::uint32_t>(wParam);
        Packet packet;if(!g_load.beginPersist(ticket,packet))return 0;
        wchar_t cfg[MAX_PATH]{},layout[64]{};
        const bool pathReady=pluginFile(L"OverlayEditor.cfg",cfg)&&
            MultiByteToWideChar(CP_ACP,0,packet.layout,-1,layout,64);
        if(!g_import||!scopedCurrent(g_import->ticket)){
            g_load.fail(ticket,Reply::PowerRetired);finishScoped(Reply::PowerRetired);return 0;
        }
        const bool saved=pathReady&&WritePrivateProfileStringW(L"Settings",L"Layout",layout,cfg);
        g_load.persisted(ticket,saved);
        if(ticket==g_loadTicket)finishScoped(saved?Reply::Complete:Reply::PersistFailed);
        return 0;
    }
    return DefWindowProcW(hwnd,msg,wParam,lParam);
}
extern "C" __declspec(dllexport) BOOL Start() {
    if (IsWindow(g_window)) return TRUE;
    WNDCLASSW wc{};
    wc.lpfnWndProc = bridgeWndProc;
    wc.hInstance = g_module;
    wc.lpszClassName = kWindowClass;
    if (!RegisterClassW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return FALSE;
    // Top-level, invisible window so x64 YMCC can discover it without injection.
    g_window = CreateWindowExW(0, kWindowClass, L"YMCC RTSS Overlay Bridge", WS_POPUP,
                              0, 0, 0, 0, nullptr, nullptr, g_module, nullptr);
    if (!g_window) return FALSE;
    // RTSS is often elevated while YMCC is not. Grant only this bounded,
    // versioned COPYDATA protocol on our invisible window, never a process-
    // wide filter. The decoder below retains command and layout allowlists.
    CHANGEFILTERSTRUCT filter{sizeof(filter)};
    if (!ChangeWindowMessageFilterEx(g_window, WM_COPYDATA, MSGFLT_ALLOW, &filter)) {
        DestroyWindow(g_window);g_window=nullptr;
        UnregisterClassW(kWindowClass,g_module);return FALSE;
    }
    return TRUE;
}
extern "C" __declspec(dllexport) void Stop() {
    g_scopedReply=Reply::UnknownRequest;g_loadTicket=0;g_load.reset();
    if (IsWindow(g_window)) DestroyWindow(g_window);
    g_window = nullptr;
    reapImportThread(true);
    g_import.reset();
    UnregisterClassW(kWindowClass, g_module);
}
extern "C" __declspec(dllexport) BOOL Setup(HWND) { return FALSE; }
BOOL WINAPI DllMain(HINSTANCE module, DWORD reason, LPVOID) {
    if (reason == DLL_PROCESS_ATTACH) {
        g_module = module;
        DisableThreadLibraryCalls(module);
    }
    // No timers, windows, polling, driver access, or blocking under loader lock.
    return TRUE;
}
