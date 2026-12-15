#pragma once
#include <windows.h>
#include <cwchar>
#include <vector>

// CLR reads these overrides before managed Main. Keep the parent untouched.
inline std::vector<wchar_t> ymccManagedHostLaunchEnvironment() {
    const auto block = GetEnvironmentStringsW();
    if (!block) return {}; // Prefer ordinary inheritance to losing host startup.
    struct Release { LPWCH value; ~Release() { FreeEnvironmentStringsW(value); } } release{block};
    std::vector<wchar_t> filtered;
    auto keep = block;
    for (auto p = block; *p;) {
        auto next = p + std::wcslen(p) + 1;
        const auto equals = std::wcschr(p, L'=');
        const auto matches = [&](const wchar_t* name) {
            return equals && equals != p &&
                CompareStringOrdinal(p, static_cast<int>(equals - p), name, -1, TRUE) == CSTR_EQUAL;
        };
        if (matches(L"DOTNET_TieredCompilation") || matches(L"COMPlus_TieredCompilation")) {
            filtered.insert(filtered.end(), keep, p);
            keep = next;
        }
        p = next;
    }
    if (keep == block) return {};
    auto end = keep;
    while (*end) end += std::wcslen(end) + 1;
    filtered.insert(filtered.end(), keep, end);
    if (filtered.empty()) filtered.push_back(0);
    filtered.push_back(0);
    return filtered;
}
