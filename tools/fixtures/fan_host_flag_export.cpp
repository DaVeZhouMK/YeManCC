#define NOMINMAX
#include "log_export_evidence.h"
#include <iostream>

int wmain(int argc, wchar_t** argv) {
    if (argc != 2) return 2;
    namespace fs = std::filesystem;
    using ymcc::logexport::observeFanHostLoggingFlag;
    const fs::path root = argv[1];
    if (!fs::create_directory(root)) return 2;
    const auto fan = root / L"fan-logging-enabled.flag";
    const auto input = root / L"input-host-cost-enabled.flag";
    nlohmann::json results = nlohmann::json::array();
    bool ok = true;
    for (const auto& flag : {fan, input}) {
        const auto check = [&](const char* name, const char* expected) {
            const std::string_view observed = flag == fan ? observeFanHostLoggingFlag(flag.c_str())
                : ymcc::logexport::observeInputHostCostFlag(root);
            results.push_back({{"host", flag == fan ? "fan" : "input"}, {"name", name}, {"observed", observed}, {"expected", expected}});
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
        // Serialize explicit bytes; the fixture must not rely on the active code page.
        for (const int width : {2, 4}) for (const bool big : {false, true}) {
            const std::string id = std::string("utf") + std::to_string(width * 8) + (big ? "be-" : "le-");
            const auto encode = [&](std::u32string_view token) {
                std::string value;
                const auto append = [&](char32_t ch) {
                    for (int i = 0; i < width; ++i)
                        value.push_back(static_cast<char>((ch >> (8 * (big ? width - i - 1 : i))) & 255));
                };
                append(0xfeff);
                for (const auto ch : token) append(ch);
                return value;
            };
            write(encode(U"\tEnAbLeD\r\n")); check((id+"enabled").c_str(), "enabled-token");
            write(encode(U"\u00a01\u3000")); check((id+"legacy").c_str(), "legacy-one");
            write(encode(U" \n")); check((id+"blank").c_str(), "empty");
            write(encode(U"enabled") + 'x'); check((id+"incomplete").c_str(), "unrecognized");
            write(encode(U"1\u200b")); check((id+"zero-width").c_str(), "unrecognized");
            write(encode(U"\ufeff1")); check((id+"double-bom").c_str(), "unrecognized");
        }
        write("\xc2\xa0" "enabled" "\xe3\x80\x80"); check("utf8-unicode-space", "enabled-token");
        write("enabled\xe4\xb8"); check("truncated-utf8", "unrecognized");
        write("enabled-false"); check("unrecognized", "unrecognized");
        write(std::string("1\0", 2)); check("does-not-stop-at-nul", "unrecognized");
        write(std::string(63, ' ') + "1"); check("exact-limit", "legacy-one");
        write(std::string(64, ' ') + "1"); check("over-limit", "over-limit");
        const auto locked = CreateFileW(flag.c_str(), GENERIC_READ, 0, nullptr, OPEN_EXISTING, 0, nullptr);
        if (locked == INVALID_HANDLE_VALUE) return 2;
        check("exclusive-owner", "unreadable");
        CloseHandle(locked);
    }
    std::cout << nlohmann::json{{"ok", ok}, {"checks", results}}.dump(2) << '\n';
    return ok ? 0 : 1;
}
