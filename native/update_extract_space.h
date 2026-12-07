#pragma once
#include <charconv>
#include <cstdint>
#include <filesystem>
#include <limits>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>

namespace ymcc::update_extract {
// bsdtar verbose ZIP rows: mode, links, uid, gid, bytes, date, name.
// An unfamiliar listing disables only the space hint, not archive validation.
inline std::optional<uint64_t> listedBytes(std::string_view listing, size_t entryCount) {
    std::istringstream lines{std::string(listing)};
    std::string line;
    uint64_t total = 0;
    size_t rows = 0;
    while (std::getline(lines, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.empty()) continue;
        std::istringstream fields(line);
        std::string mode, links, uid, gid, size, remainder;
        if (!(fields >> mode >> links >> uid >> gid >> size) ||
            mode.size() != 10 || (mode.front() != '-' && mode.front() != 'd') ||
            !std::getline(fields, remainder) || remainder.find_first_not_of(" \t") == std::string::npos)
            return std::nullopt;
        for (const auto* token : {&links, &uid, &gid}) {
            if (token->find_first_not_of("0123456789") != std::string::npos) return std::nullopt;
        }
        uint64_t bytes = 0;
        const auto parsed = std::from_chars(size.data(), size.data() + size.size(), bytes);
        if (parsed.ec != std::errc{} || parsed.ptr != size.data() + size.size() ||
            (mode.front() == 'd' && bytes != 0) || bytes > (std::numeric_limits<uint64_t>::max)() - total)
            return std::nullopt;
        total += bytes;
        ++rows;
    }
    if (!rows || rows != entryCount) return std::nullopt;
    return total;
}
inline std::optional<uintmax_t> insufficientSpace(const std::filesystem::path& directory,
    std::optional<uint64_t> expandedBytes) {
    if (!expandedBytes) return std::nullopt;
    std::error_code error;
    const auto free = std::filesystem::space(directory, error);
    if (!error && free.available != static_cast<uintmax_t>(-1) && free.available < *expandedBytes)
        return free.available;
    return std::nullopt;
}
}
