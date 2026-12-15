// Standalone process only. Never starts the production Host or accesses hardware.
#include "../native/fan_host_launch_admission.h"
#include <cstdio>

static std::vector<wchar_t> snapshot() {
    auto block = GetEnvironmentStringsW();
    if (!block) return {};
    auto end = block;
    while (*end) end += std::wcslen(end) + 1;
    std::vector<wchar_t> result(block, end + 1);
    FreeEnvironmentStringsW(block);
    return result;
}

int wmain() {
    constexpr auto first = L"DoTNET_TieredCompilation";
    constexpr auto second = L"comPLUS_TieredCompilation";
    SetEnvironmentVariableW(first, nullptr);
    SetEnvironmentVariableW(second, nullptr);
    if (!SetEnvironmentVariableW(L"DOTNET_TieredCompilation_extra", L"\u7535=1") ||
        !SetEnvironmentVariableW(L"COMPlus_TieredPGO", L"1")) return 1;
    const auto expected = snapshot();
    if (expected.empty() || !fanHostLaunchEnvironment().empty()) return 2;
    for (int mask : {1, 2, 3}) {
        if (!SetEnvironmentVariableW(first, (mask & 1) ? L"1" : nullptr) ||
            !SetEnvironmentVariableW(second, (mask & 2) ? L"1" : nullptr)) return 3;
        const auto parent = snapshot();
        if (parent.empty() || parent == expected) return 4;
        if (fanHostLaunchEnvironment() != expected) return 5;
        if (snapshot() != parent) return 6;
    }
    std::puts("PASS fan startup: no override, individual and combined overrides, exact parent and child blocks");
    return 0;
}
