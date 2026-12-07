#define NOMINMAX
#include "log_export_evidence.h"
#include <iostream>

int wmain(int argc, wchar_t** argv) {
    if (argc != 2) return 2;
    namespace fs = std::filesystem;
    using ymcc::logexport::observeFanHostLoggingFlag;
    const fs::path root = argv[1];
    if (!fs::create_directory(root)) return 2;
    const auto flag = root / L"fan-logging-enabled.flag";
    nlohmann::json results = nlohmann::json::array();
    bool ok = true;
    const auto check = [&](const char* name, const char* expected) {
        const std::string_view observed = observeFanHostLoggingFlag(flag.c_str());
        results.push_back({{"name", name}, {"observed", observed}, {"expected", expected}});
        ok = ok && observed == expected;
    };
    const auto write = [&](std::string_view value) {
        std::ofstream stream(flag, std::ios::binary | std::ios::trunc);
        stream.exceptions(std::ios::badbit | std::ios::failbit);
        stream.write(value.data(), static_cast<std::streamsize>(value.size()));
        stream.close();
    };
    check("absent", "missing");
    write(""); check("empty", "empty");
    write("enabled"); check("native-token", "enabled-token");
    write("\xEF\xBB\xBF \t EnAbLeD\r\n"); check("utf8-bom-and-ascii-whitespace", "enabled-token");
    write("\r\n1\t"); check("legacy-token", "legacy-one");
    write("enabled-false"); check("unrecognized", "unrecognized");
    write(std::string("1\0", 2)); check("does-not-stop-at-nul", "unrecognized");
    write(std::string(63, ' ') + "1"); check("exact-limit", "legacy-one");
    write(std::string(64, ' ') + "1"); check("over-limit", "over-limit");
    const auto locked = CreateFileW(flag.c_str(), GENERIC_READ, 0, nullptr, OPEN_EXISTING, 0, nullptr);
    if (locked == INVALID_HANDLE_VALUE) return 2;
    check("exclusive-owner", "unreadable");
    CloseHandle(locked);
    std::cout << nlohmann::json{{"ok", ok}, {"checks", results}}.dump(2) << '\n';
    return ok ? 0 : 1;
}
