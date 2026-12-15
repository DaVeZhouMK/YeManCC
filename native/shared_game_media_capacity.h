#pragma once
#include <filesystem>
#include "custom-steam-library/custom_steam_library_paths.h"
#include <cstdint>
#include <chrono>
#include <string>
#include <stdexcept>
#include <functional>

namespace ymcc::media::capacity {
inline constexpr uint64_t maxAssetBytes = 300ull * 1024 * 1024;
inline constexpr uint64_t admissionBytes = 64ull * 1024 * 1024;
inline constexpr uint64_t diskReserveBytes = 1024ull * 1024 * 1024;
// Raising the quota neither reserves disk space nor evicts published assets.
inline constexpr uint64_t automaticCacheBytes = 16ull * 1024 * 1024 * 1024;
struct Snapshot {
    bool diskKnown = false;
    bool cacheKnown = true;
    uint64_t available = 0;
    uint64_t owned = 0;
};
inline bool ownedName(const std::filesystem::path& path) {
    const auto stem = path.stem().wstring(), ext = path.extension().wstring();
    if(stem.size() != 32 || stem.find_first_not_of(L"0123456789abcdef") != std::wstring::npos) return false;
    return ext == L".mp4" || ext == L".webm" || ext == L".jpg" || ext == L".png" || ext == L".webp" || ext == L".bmp" || ext == L".ico";
}
// Called only for queued work or publication, never by a resident scan timer.
inline Snapshot inspect(const std::filesystem::path& root, size_t maxEntries = 8192, const std::function<void()>& check={}) {
    if(check)check();
    namespace fs = std::filesystem;
    Snapshot result; std::error_code ec; auto existing = custom_steam_library::ioPath(root);
    for(size_t n = 0; n < 64 && !existing.empty() && !fs::exists(existing, ec); ++n) {
        if(check)check();
        const auto parent = existing.parent_path(); if(parent == existing) break; existing = parent; ec.clear();
    }
    if(check)check();
    if(!existing.empty()) { const auto space = fs::space(existing, ec); if(!ec) { result.diskKnown = true; result.available = space.available; } }
    ec.clear(); const auto folder = custom_steam_library::ioPath(root / L"artwork" / L"video");
    if(check)check();
    if(!fs::exists(folder, ec)) { result.cacheKnown = !ec; return result; }
    size_t visited = 0; fs::directory_iterator it(folder, ec), end;
    if(ec) { result.cacheKnown = false; return result; }
    for(; it != end; it.increment(ec)) {
        if(check)check();
        if(ec || ++visited > maxEntries) { result.cacheKnown = false; break; }
        if(!ownedName(it->path())) continue;
        if(it->is_symlink(ec)) continue;
        if(ec) { result.cacheKnown = false; break; }
        if(!it->is_regular_file(ec)) { if(ec) result.cacheKnown = false; continue; }
        const auto bytes = it->file_size(ec);
        if(ec || bytes > UINT64_MAX - result.owned) { result.cacheKnown = false; break; }
        result.owned += bytes;
    }
    if(ec) result.cacheKnown = false;
    return result;
}
inline const char* reason(const Snapshot& value, uint64_t incoming, bool automatic, uint64_t diskPeak = 0) {
    if(automatic && !value.diskKnown) return "media-storage-unavailable";
    const auto required = diskPeak ? diskPeak : incoming;
    if(value.diskKnown && (required > UINT64_MAX - diskReserveBytes || value.available < diskReserveBytes + required)) return "media-disk-space-low";
    if(automatic && !value.cacheKnown) return "media-cache-budget-unknown";
    if(automatic && (incoming > automaticCacheBytes || value.owned > automaticCacheBytes - incoming)) return "media-cache-budget-full";
    return "";
}
inline void require(const std::filesystem::path& root, uint64_t incoming, bool automatic, uint64_t diskPeak = 0) {
    const auto blocked = reason(inspect(root), incoming, automatic, diskPeak);
    if(*blocked) throw std::runtime_error(blocked);
}
inline const char* selectedDownloadReason(const Snapshot& value, uint64_t incoming, uint64_t diskPeak = 0) {
    return value.diskKnown ? reason(value, incoming, false, diskPeak) : "media-storage-unavailable";
}
inline void requireSelectedDownload(const std::filesystem::path& root, uint64_t incoming, uint64_t diskPeak = 0) {
    const auto blocked = selectedDownloadReason(inspect(root), incoming, diskPeak);
    if (*blocked) throw std::runtime_error(blocked);
}
// Only abandoned files in the media owner's own nonrecursive job directory.
// A live request is bounded to two minutes; use a full day before reclamation.
struct TemporaryCollection { size_t removed=0; bool complete=false; };
template<class Allow>
inline TemporaryCollection collectTemporary(const std::filesystem::path& root, const Allow& allow, size_t maxEntries = 8192) {
    if(!allow())return {};
    namespace fs = std::filesystem; std::error_code ec; size_t visited = 0, removed = 0; bool fileError=false;
    // A queue ownership record delegates this directory to its original
    // PID/birth-aware cleanup. This generic legacy collector cannot validate
    // that record or infer that an unreadable/future one has no active owner.
    const auto ownership = custom_steam_library::ioPath(root / L"config" / L"game-media-download-temporary.json");
    const auto queued = fs::symlink_status(ownership, ec);
    if(ec && ec != std::errc::no_such_file_or_directory) return {};
    if(!ec && queued.type() != fs::file_type::not_found) return {0,true};
    std::error_code enumerationError;
    fs::directory_iterator it(custom_steam_library::ioPath(root / L"cache" / L"jobs" / L"game-media"), enumerationError), end;
    if(enumerationError==std::errc::no_such_file_or_directory) enumerationError.clear();
    for(; !enumerationError && it != end && visited < maxEntries; it.increment(enumerationError), ++visited) {
        const auto name = it->path().filename().wstring();
        if(name.size() <= 32 || name.substr(0, 32).find_first_not_of(L"0123456789abcdef") != std::wstring::npos) continue;
        const auto suffix = name.substr(32); if(suffix != L".part" && suffix != L".part.segment") continue;
        const auto status=it->symlink_status(ec);
        if(ec){fileError=true;continue;}
        if(!fs::is_regular_file(status))continue;
        const auto stamp=it->last_write_time(ec);
        if(ec){fileError=true;continue;}
        if(fs::file_time_type::clock::now()-stamp<std::chrono::hours(24))continue;
        // The download consumer owns protocol and identity validation. Even
        // malformed or future checkpoints must keep their original bytes.
        const auto metadata = it->path().parent_path() / (name.substr(0, 32) + L".resume.json");
        const auto checkpoint = fs::symlink_status(custom_steam_library::ioPath(metadata), ec);
        if(ec && ec != std::errc::no_such_file_or_directory){fileError=true;continue;}
        if(!ec && checkpoint.type()!=fs::file_type::not_found)continue;
        if(!allow())return {removed,false};
        if(fs::remove(it->path(),ec))++removed;
        if(ec)fileError=true;
    }
    return {removed,!enumerationError&&!fileError&&it==end&&allow()};
}
// Zero keeps existing downloader callers unchanged; subtraction cannot wrap.
inline bool downloadFits(uint64_t received, uint64_t next, uint64_t maximum) {
    return !maximum || (received <= maximum && next <= maximum - received);
}
}
