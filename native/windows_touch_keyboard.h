#pragma once
#include <windows.h>
#include <shobjidl.h>
#include <wrl/client.h>
#include <functional>
#include <mutex>

namespace ymcc::touchKeyboard {
namespace detail {
// The shell uses this local COM server for the modern touch keyboard.
struct __declspec(uuid("37c994e7-432b-4834-a2f7-dce1f13b834b")) TipInvocation : IUnknown {
    virtual HRESULT STDMETHODCALLTYPE Toggle(HWND) = 0;
};
inline constexpr CLSID clsid{0x4ce576fa,0x83dc,0x4f88,{0x95,0x1c,0x9d,0x07,0x82,0xb4,0xe3,0x76}};

struct ComScope {
    const HRESULT result = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    ~ComScope() { if (SUCCEEDED(result)) CoUninitialize(); }
};

inline HRESULT readVisibility(IFrameworkInputPane& pane, bool& visible) noexcept {
    RECT bounds{};
    const auto hr = pane.Location(&bounds);
    visible = SUCCEEDED(hr) && !IsRectEmpty(&bounds);
    return hr;
}
}

// Only called by action workers. Serialize the check/toggle/confirmation so
// simultaneous requests from the mouse and IPC cannot toggle each other off.
inline bool show(const std::function<bool()>& current) {
    static std::mutex mutex;
    if (!current()) return false;
    const std::lock_guard lock(mutex);
    if (!current()) return false;
    const detail::ComScope com;
    if ((FAILED(com.result) && com.result != RPC_E_CHANGED_MODE) || !current()) return false;
    Microsoft::WRL::ComPtr<IFrameworkInputPane> pane;
    if (FAILED(CoCreateInstance(CLSID_FrameworkInputPane, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&pane))))
        return false;

    bool visible = false;
    if (!current() || FAILED(detail::readVisibility(*pane.Get(), visible)) || !current()) return false;
    if (visible) return true;

    Microsoft::WRL::ComPtr<detail::TipInvocation> invocation;
    if (FAILED(CoCreateInstance(detail::clsid, nullptr, CLSCTX_LOCAL_SERVER, IID_PPV_ARGS(&invocation))))
        return false;
    // COM activation can take time; the keyboard may have opened meanwhile.
    if (!current() || FAILED(detail::readVisibility(*pane.Get(), visible)) || !current()) return false;
    if (visible) return true;
    const auto desktop = GetDesktopWindow();
    if (!current() || FAILED(invocation->Toggle(desktop))) return false;

    // A successful request does not mean the shell has shown the pane yet.
    const auto started = GetTickCount64();
    do {
        if (!current() || FAILED(detail::readVisibility(*pane.Get(), visible)) || !current()) return false;
        if (visible) return true;
        Sleep(20);
    } while (GetTickCount64() - started < 500);
    return false;
}
}
