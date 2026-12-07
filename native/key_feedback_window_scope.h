#pragma once
#include <windows.h>
#include <cstdint>

namespace ymcc::keyfeedback {
inline constexpr wchar_t windowEpochProperty[] = L"YeManCC.KeyFeedback.WindowEpoch.V1";

inline std::uintptr_t windowEpoch(HWND window) noexcept {
    return reinterpret_cast<std::uintptr_t>(GetPropW(window, windowEpochProperty));
}

// Use existing window messages to publish the epoch across the app/library
// process boundary. A failed publication must not leave the previous epoch live.
inline void publishWindowEpoch(HWND window, std::uintptr_t epoch) noexcept {
    if (!epoch || !SetPropW(window, windowEpochProperty, reinterpret_cast<HANDLE>(epoch)))
        RemovePropW(window, windowEpochProperty);
}

inline bool foregroundWindowEpochCurrent(std::uintptr_t owner, std::uint32_t pid, std::uintptr_t epoch) noexcept {
    const auto window = reinterpret_cast<HWND>(owner);
    if (!epoch || GetForegroundWindow()!=window || windowEpoch(window)!=epoch || !IsWindowVisible(window) || IsIconic(window)) return false;
    DWORD actual = 0;
    GetWindowThreadProcessId(window, &actual);
    return actual==pid;
}
}
