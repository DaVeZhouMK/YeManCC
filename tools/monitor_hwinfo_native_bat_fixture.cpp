// Test fixture only: capture a batch compatibility launch without managing HW.
#include <windows.h>
#include <cwchar>
#include <filesystem>
#include <fstream>
#include <string>
#include "../deps/json/json.hpp"

int wmain(int argc, wchar_t** argv) {
    wchar_t path[32768]{};
    const auto length = GetEnvironmentVariableW(L"YMCC_HWINFO_BAT_FIXTURE", path, ARRAYSIZE(path));
    if (!length || length >= ARRAYSIZE(path)) return 90;
    nlohmann::json args = nlohmann::json::array();
    for (int i = 1; i < argc; ++i) {
        const std::wstring value = argv[i];
        const int length = static_cast<int>(value.size());
        const int bytes = WideCharToMultiByte(CP_UTF8, 0, value.data(), length, nullptr, 0, nullptr, nullptr);
        if (!bytes && length) return 92;
        std::string text(bytes, '\0');
        if (bytes && WideCharToMultiByte(CP_UTF8, 0, value.data(), length, text.data(), bytes, nullptr, nullptr) != bytes) return 92;
        args.push_back(text);
    }
    std::ofstream output{std::filesystem::path(path)};
    output << args.dump();
    output.close();
    if (!output) return 93;

    wchar_t rc[8]{};
    const auto size = GetEnvironmentVariableW(L"YMCC_HWINFO_BAT_FIXTURE_RC", rc, ARRAYSIZE(rc));
    if (!size) return 23;
    if (size >= ARRAYSIZE(rc)) return 91;
    wchar_t* end = nullptr;
    const auto code = std::wcstol(rc, &end, 10);
    return end != rc && !*end && code >= 0 && code <= 255 ? static_cast<int>(code) : 91;
}
