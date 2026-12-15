#pragma once
// Mode switching is an explicit user action. Startup restores configuration only.
#include <windows.h>
#include <atomic>
#include <optional>
#include "json.hpp"
namespace ymcc::bootmode {
struct PlatformState { bool known=false, supported=false, active=false, activeKnown=false; DWORD error=0; const char* reason="api-unavailable"; };
inline PlatformState platformObservation(bool supportedExport,bool activeExport,bool supported,bool active) {
    PlatformState state;state.known=supportedExport||(activeExport&&active);state.supported=supported||active;
    state.activeKnown=activeExport;state.active=activeExport&&active;
    state.reason=!state.known?"api-unavailable":!state.supported?"not-supported":!state.activeKnown?"active-query-unavailable":state.active?"active":"supported-desktop";
    return state;
}
namespace detail {
struct PlatformExports {
    using Flag = BOOL(WINAPI*)();
    Flag supported, active;
};
inline const PlatformExports* platformExports(DWORD& error) noexcept {
    // Publish only successful loads. Concurrent first readers release any extra references.
    static struct Module {
        std::atomic<HMODULE> handle{nullptr};
        ~Module(){if(auto h=handle.load())FreeLibrary(h);}
    } owner;
    auto module=owner.handle.load(std::memory_order_acquire);
    if(!module){
        const auto loaded=LoadLibraryExW(L"api-ms-win-gaming-experience-l1-1-0.dll",nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
        if(!loaded){error=GetLastError();return nullptr;}
        if(owner.handle.compare_exchange_strong(module,loaded))module=loaded;
        else FreeLibrary(loaded);
    }
    static const PlatformExports api{
        reinterpret_cast<PlatformExports::Flag>(GetProcAddress(module,"IsGamingFullScreenExperienceSupported")),
        reinterpret_cast<PlatformExports::Flag>(GetProcAddress(module,"IsGamingFullScreenExperienceActive"))};
    return &api;
}
}
inline PlatformState readPlatform() {
    PlatformState state;
    const auto* api=detail::platformExports(state.error);
    if(!api)return state;
    // Active is independent of the support hint. Neither result is cached.
    const bool activeValue=api->active && api->active()!=FALSE;
    return platformObservation(api->supported!=nullptr,api->active!=nullptr,api->supported && api->supported()!=FALSE,activeValue);
}
// The input worker already bounds retries to its existing refresh interval.
inline std::optional<bool> readInputActive() noexcept {
    DWORD error=0;
    const auto* api=detail::platformExports(error);
    if(!api || !api->active)return std::nullopt;
    return api->active()!=FALSE;
}
inline std::optional<bool> readActive() noexcept {
    // Keep the lightweight observer's original one-time resolution, including absence.
    static const auto call=[]{
        DWORD error=0;
        const auto* api=detail::platformExports(error);
        return api?api->active:nullptr;
    }();
    if(!call)return std::nullopt;
    return call()!=FALSE;
}
inline nlohmann::json platformJson(const PlatformState& state) {
    return {{"known",state.known},{"supported",state.supported},{"active",state.active},{"activeKnown",state.activeKnown},{"reason",state.reason},{"win32Error",state.error}};
}
inline bool mayRequest(const PlatformState& state,bool expected,bool target,bool userInitiated) {
    return userInitiated && state.known && state.supported && state.activeKnown && state.active==expected && state.active!=target;
}
inline nlohmann::json setPlatform(const nlohmann::json& args) {
    if(!args.is_object() || args.size()!=3 || !args.contains("active") || !args["active"].is_boolean() ||
       !args.contains("expectedActive") || !args["expectedActive"].is_boolean() ||
       !args.contains("userInitiated") || !args["userInitiated"].is_boolean() || !args["userInitiated"].get<bool>())
        return {{"ok",false},{"reason","explicit-intent-required"}};
    const auto state=readPlatform();const auto target=args["active"].get<bool>();
    auto result=platformJson(state);
    if(!state.known || !state.supported || !state.activeKnown) {result["ok"]=false;result["reason"]="gaming-experience-unavailable";return result;}
    if(state.active!=args["expectedActive"].get<bool>()) {result["ok"]=false;result["reason"]="gaming-experience-changed";return result;}
    if(state.active==target) {result["ok"]=true;result["dispatched"]=false;return result;}
    if(!mayRequest(state,args["expectedActive"].get<bool>(),target,true)) {result["ok"]=false;return result;}
    // Windows owns entry/exit. Do not synthesize a fullscreen window or modify boot intent.
    if((GetAsyncKeyState(VK_LWIN)|GetAsyncKeyState(VK_RWIN)|GetAsyncKeyState(VK_F11)) & 0x8000) {result["ok"]=false;result["reason"]="shortcut-already-held";return result;}
    INPUT keys[4]{};
    for(auto& key:keys) key.type=INPUT_KEYBOARD;
    keys[0].ki.wVk=VK_LWIN;keys[1].ki.wVk=VK_F11;
    keys[2].ki.wVk=VK_F11;keys[2].ki.dwFlags=KEYEVENTF_KEYUP;
    keys[3].ki.wVk=VK_LWIN;keys[3].ki.dwFlags=KEYEVENTF_KEYUP;
    const auto sent=SendInput(4,keys,sizeof(INPUT));
    if(sent!=4) { SendInput(2,keys+2,sizeof(INPUT));result["ok"]=false;result["reason"]="input-request-unconfirmed";return result; }
    result=platformJson(readPlatform());result["ok"]=true;result["dispatched"]=true;
    return result; // Request acceptance alone does not prove the OS changed mode.
}
}
