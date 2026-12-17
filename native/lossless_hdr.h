#pragma once
#include "lossless_scale.h"
#include <dxgi1_6.h>
#pragma comment(lib, "dxgi.lib")

namespace ymcc::lossless {
// Only a confirmed active HDR output qualifies. Never change display settings.
inline bool hdrOutput(HMONITOR monitor) {
    using Microsoft::WRL::ComPtr;
    if (!monitor) return false;
    ComPtr<IDXGIFactory1> factory;
    if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&factory)))) return false;
    bool found = false;
    for (UINT i = 0; ; ++i) {
        ComPtr<IDXGIAdapter1> adapter;
        const auto hr = factory->EnumAdapters1(i, &adapter);
        if (hr == DXGI_ERROR_NOT_FOUND) break;
        if (FAILED(hr)) return false;
        for (UINT j = 0; ; ++j) {
            ComPtr<IDXGIOutput> output;
            const auto next = adapter->EnumOutputs(j, &output);
            if (next == DXGI_ERROR_NOT_FOUND) break;
            if (FAILED(next)) return false;
            DXGI_OUTPUT_DESC desc{};
            if (FAILED(output->GetDesc(&desc))) return false;
            if (!desc.AttachedToDesktop || desc.Monitor != monitor) continue;
            ComPtr<IDXGIOutput6> current;
            DXGI_OUTPUT_DESC1 info{};
            if (FAILED(output.As(&current)) || FAILED(current->GetDesc1(&info)) ||
                info.Monitor != monitor || !info.AttachedToDesktop ||
                info.ColorSpace != DXGI_COLOR_SPACE_RGB_FULL_G2084_NONE_P2020) return false;
            found = true;
        }
    }
    return found && factory->IsCurrent();
}

inline bool gameHdr(const Identity& game) {
    ScaleProcess process;
    if (!process.open(game,false)) return false;
    struct Windows { DWORD pid; HMONITOR monitor; bool ambiguous; } state{game.pid,nullptr,false};
    const auto visit = [](HWND h, LPARAM data) -> BOOL {
        auto& s = *reinterpret_cast<Windows*>(data);
        DWORD pid = 0;
        GetWindowThreadProcessId(h,&pid);
        if (pid != s.pid || !IsWindowVisible(h) || GetWindow(h,GW_OWNER) ||
            (GetWindowLongPtrW(h,GWL_EXSTYLE) & WS_EX_TOOLWINDOW)) return TRUE;
        const auto monitor = MonitorFromWindow(h,MONITOR_DEFAULTTONULL);
        if (!monitor || (s.monitor && monitor != s.monitor)) s.ambiguous = true;
        s.monitor = monitor;
        return TRUE;
    };
    if (!EnumWindows(visit,reinterpret_cast<LPARAM>(&state)) || state.ambiguous ||
        !hdrOutput(state.monitor)) return false;
    // DXGI enumeration may outlive a move to a different monitor.
    Windows after{game.pid,nullptr,false};
    return EnumWindows(visit,reinterpret_cast<LPARAM>(&after)) && !after.ambiguous &&
        after.monitor == state.monitor && process.alive();
}
}
