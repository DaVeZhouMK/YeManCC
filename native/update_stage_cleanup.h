#pragma once
#include <windows.h>
#include <filesystem>
#include <memory>
#include <string_view>
#include <vector>

namespace ymcc::update_stage {
namespace fs = std::filesystem;
struct Close { void operator()(HANDLE h) const noexcept { CloseHandle(h); } };
using Handle = std::unique_ptr<void, Close>;

inline Handle open(const fs::path& path, DWORD access, DWORD share) noexcept {
    const auto h = CreateFileW(path.c_str(), access, share, nullptr, OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, nullptr);
    return Handle(h == INVALID_HANDLE_VALUE ? nullptr : h);
}
inline bool ordinary(HANDLE h, BY_HANDLE_FILE_INFORMATION& info) noexcept {
    return h && GetFileInformationByHandle(h, &info) && !(info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT);
}
inline bool same(const BY_HANDLE_FILE_INFORMATION& a, const BY_HANDLE_FILE_INFORMATION& b) noexcept {
    return a.dwVolumeSerialNumber == b.dwVolumeSerialNumber && a.nFileIndexHigh == b.nFileIndexHigh &&
        a.nFileIndexLow == b.nFileIndexLow && CompareFileTime(&a.ftCreationTime, &b.ftCreationTime) == 0;
}

// Pin top down; paths used below cannot be redirected by an ancestor rename or reparse write.
inline bool pinParent(fs::path path, std::vector<Handle>& pins) {
    std::vector<fs::path> chain;
    for (; !path.empty();) {
        if (chain.size() == 64) return false;
        chain.push_back(path);
        auto parent = path.parent_path();
        if (parent == path) break;
        path = std::move(parent);
    }
    for (auto i = chain.rbegin(); i != chain.rend(); ++i) {
        auto h = open(*i, FILE_READ_ATTRIBUTES, FILE_SHARE_READ);
        BY_HANDLE_FILE_INFORMATION info{};
        if (!ordinary(h.get(), info) || !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) return false;
        pins.push_back(std::move(h));
    }
    return !pins.empty();
}
inline bool ownedName(std::wstring_view name) noexcept {
    constexpr std::wstring_view prefix = L"staging-";
    if (!name.starts_with(prefix) || name.size() > 72) return false;
    name.remove_prefix(prefix.size());
    for (int i = 0; i < 3; ++i) {
        const auto dash = name.find(L'-');
        if ((dash == name.npos) != (i == 2)) return false;
        const auto part = name.substr(0, dash);
        if (part.empty() || part.find_first_not_of(L"0123456789") != name.npos) return false;
        if (i != 2) name.remove_prefix(dash + 1);
    }
    return true;
}

// Before the helper launches, every exit path owns its staging cleanup. A
// successful process creation transfers responsibility to the startup observer.
template<class Cleanup>
class PrelaunchCleanup {
    Cleanup cleanup_;
    bool armed_ = true;
public:
    explicit PrelaunchCleanup(Cleanup cleanup) noexcept : cleanup_(cleanup) {}
    PrelaunchCleanup(const PrelaunchCleanup&) = delete;
    PrelaunchCleanup& operator=(const PrelaunchCleanup&) = delete;
    ~PrelaunchCleanup() { run(); }
    void handoff() noexcept { armed_ = false; }
    void run() noexcept {
        if (!armed_) return;
        handoff();
        cleanup_();
    }
};

struct OwnedStage {
    fs::path path;
    BY_HANDLE_FILE_INFORMATION identity{};
};
inline bool create(const fs::path& path, OwnedStage& out) {
    if (!path.is_absolute() || path != path.lexically_normal() || !ownedName(path.filename().native()) ||
        _wcsicmp(path.parent_path().filename().c_str(), L"update") != 0) return false;
    std::vector<Handle> pins;
    if (!pinParent(path.parent_path(), pins) || !CreateDirectoryW(path.c_str(), nullptr)) return false;
    auto h = open(path, FILE_READ_ATTRIBUTES, FILE_SHARE_READ);
    BY_HANDLE_FILE_INFORMATION info{};
    if (!ordinary(h.get(), info) || !(info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY)) return false;
    out = {path, info};
    return true;
}

inline bool eraseTree(const fs::path& path, const BY_HANDLE_FILE_INFORMATION* expected,
                      unsigned depth, unsigned& visited, ULONGLONG deadline) {
    if (depth >= 48 || ++visited > 8192 || GetTickCount64() >= deadline) return false;
    auto h = open(path, FILE_READ_ATTRIBUTES | DELETE, FILE_SHARE_READ);
    BY_HANDLE_FILE_INFORMATION info{};
    if (!ordinary(h.get(), info) || (expected && !same(*expected, info))) return false;
    if (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) {
        WIN32_FIND_DATAW data{};
        const auto first = FindFirstFileW((path / L"*").c_str(), &data);
        if (first == INVALID_HANDLE_VALUE) {
            if (GetLastError() != ERROR_FILE_NOT_FOUND) return false;
        } else {
            struct Search { HANDLE h; ~Search() { FindClose(h); } } search{first};
            do {
                const std::wstring_view name(data.cFileName);
                if (name == L"." || name == L"..") continue;
                if (name.find_first_of(L"\\/:") != name.npos ||
                    !eraseTree(path / data.cFileName, nullptr, depth + 1, visited, deadline)) return false;
            } while (FindNextFileW(first, &data));
            if (GetLastError() != ERROR_NO_MORE_FILES) return false;
        }
    } else if (expected) return false;
    FILE_DISPOSITION_INFO disposition{TRUE};
    return SetFileInformationByHandle(h.get(), FileDispositionInfo, &disposition, sizeof(disposition)) != FALSE;
}

inline bool cleanup(const OwnedStage& stage) noexcept {
    try {
        if (stage.path.empty()) return false;
        std::vector<Handle> pins;
        if (!pinParent(stage.path.parent_path(), pins)) return false;
        unsigned visited = 0;
        return eraseTree(stage.path, &stage.identity, 0, visited, GetTickCount64() + 3000);
    } catch (...) { return false; }
}
} // namespace ymcc::update_stage
