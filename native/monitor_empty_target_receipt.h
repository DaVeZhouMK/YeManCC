#pragma once
#include <windows.h>
#include <array>
#include <string>
#include <string_view>
#include <utility>

namespace ymcc::monitorEmptyTarget {
inline bool matchesFile(const std::wstring& path, std::string_view expected) noexcept {
    std::array<char, 4096> bytes;
    if (expected.empty() || expected.size() >= bytes.size()) return false;
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    BY_HANDLE_FILE_INFORMATION info{};
    DWORD read = 0;
    const bool same = GetFileInformationByHandle(file, &info) &&
        !(info.dwFileAttributes & (FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_DIRECTORY)) &&
        !info.nFileSizeHigh && info.nFileSizeLow == expected.size() &&
        ReadFile(file, bytes.data(), static_cast<DWORD>(expected.size() + 1), &read, nullptr) &&
        std::string_view(bytes.data(), read) == expected;
    return CloseHandle(file) && same;
}

struct Key {
    unsigned long long identity{}, rules{}, power{}, inventory{};
    bool operator==(const Key&) const = default;
};

// The caller uses the existing publication lock; a failed real write revokes the receipt.
class Receipt {
    static constexpr ULONGLONG maximumAge = 10000;
    Key key_{};
    ULONGLONG at_{};
    std::string body_;
public:
    bool canDefer(const std::wstring& path, bool eligible, Key key, ULONGLONG now,
                  ULONGLONG qualifiedAt) const noexcept {
        if (!eligible || body_.empty() || key != key_ || now < at_) return false;
        // A newly exhausted background scan can confirm the same invalid
        // target at the next 30 s inventory pass. Never renew the write time
        // on a hit. Bound stale disk generation/ts even with frequent scans.
        const bool freshlyConfirmed = qualifiedAt > at_ && qualifiedAt <= now &&
            now - qualifiedAt <= 1000 && now - at_ < 60000;
        return (now - at_ < maximumAge || freshlyConfirmed) && matchesFile(path, body_);
    }
    void record(bool eligible, bool written, Key key, ULONGLONG now, std::string body) noexcept {
        body_.clear();
        if (!eligible || !written) return;
        key_ = key;
        at_ = now;
        body_ = std::move(body);
    }
};
}
