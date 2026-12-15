#pragma once
#include "json.hpp"
#include "custom_steam_library_exclusions.h"
#include <string>
#include <string_view>
#include <cstdint>
#include <windows.h>
#include <winternl.h>
#include <bcrypt.h>
#include <filesystem>
#include <set>
#include <vector>
#include <limits>
#include <functional>
#include <cwctype>
#include "custom_steam_library_paths.h"

namespace custom_steam_library {
// An image search, numeric ID, or display name is never verified identity.
inline bool verifiedSteamIdentityMatch(const nlohmann::json& match) {
    if (!match.is_object() || builtinExcludedSteamTool(match)) return false;
    // Known authority fields cannot turn malformed values into missing hints.
    for (const auto key : {"source", "query", "formalName", "name", "displayName", "identityKind", "contentRelation"}) {
        const auto value = match.find(key);
        if (value != match.end() && !value->is_string()) return false;
    }
    for (const auto key : {"matchedContentAppId", "baseGameAppId"}) {
        const auto field = match.find(key);
        if (field == match.end() || field->is_null()) continue;
        const auto& value = *field;
        if (!value.is_number_integer() || (value.is_number_unsigned() ? value.get<uint64_t>() > 2147483647ULL :
            value.get<int64_t>() < 0 || value.get<int64_t>() > 2147483647LL)) return false;
    }
    const auto text = [&](const char* key) -> std::string_view {
        const auto value = match.find(key);
        if (value == match.end() || !value->is_string()) return {};
        return value->get_ref<const std::string&>();
    };
    auto number = [&](const char* key) -> int64_t {
        const auto it=match.find(key); if(it==match.end()||!it->is_number_integer())return 0;
        try { const auto value=it->get<int64_t>(); return value>0&&value<=2147483647?value:0; } catch(...) { return 0; }
    };
    // Historical builds labeled local INI title comments as official offline
    // verification. Preserve their images, but require a real official lookup
    // before these candidate IDs can promote a new Steam import.
    const auto source = text("source");
    if (source == "local-install-metadata-offline") return false;
    if (source.starts_with("parent-") || source.starts_with("exe-")) {
        const auto query = text("query");
        const auto asciiKey = [](std::string_view value) {
            std::string result;
            for (unsigned char c : value) {
                if (c >= 128) return std::string(8, 'x');
                if (c >= 'A' && c <= 'Z') result += static_cast<char>(c + ('a' - 'A'));
                else if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) result += static_cast<char>(c);
            }
            return result;
        };
        const auto key = asciiKey(query);
        auto name = text("formalName"); if (name.empty()) name = text("name");
        if (name.empty()) name = text("displayName");
        const bool uppercase = query.size() >= 2 && std::all_of(query.begin(), query.end(), [](unsigned char c) { return c >= 'A' && c <= 'Z'; });
        if (!key.empty() && key.size() <= 4 && !name.empty() &&
            (key != asciiKey(name) || (uppercase && query != name))) return false;
        if (key == "game" || key == "launcher" || key == "start" || key == "main") return false;
    }
    const auto appId=number("appId");
    if(appId<=0||text("primaryProvider")!="steam"||text("identityStatus")!="verified"||text("steamVerificationStatus")!="steam-verified")return false;
    const auto version=text("resolverVersion");
    if(version!="steam-official-fuzzy-global-v4"&&version!="steam-official-fuzzy-global-v2")return false;
    const auto storefront = match.find("storefrontAppId");
    if (storefront != match.end() && !storefront->is_null() &&
        (!storefront->is_number_integer() || storefront->get<int64_t>() != appId)) return false;
    return number("matchedContentAppId")<=0 || (number("baseGameAppId")>0&&!text("contentRelation").empty()&&text("identityKind").find("with-explicit-content")!=std::string::npos);
}

// Compatibility with an explicit user choice is separate from verification.
// Callers must still require the original official identity proof.
inline bool steamIdentityMatchesManualSelection(const nlohmann::json& match, const nlohmann::json& manual) {
    if (!manual.is_object()) return false;
    if (manual.contains("idCleared") && (!manual["idCleared"].is_boolean() || manual["idCleared"].get<bool>())) return false;
    auto selectedId = [&](const char* field, uint64_t limit, uint64_t& selected) {
        selected = 0; const auto id = manual.find(field);
        if (id == manual.end() || id->is_null()) return true;
        if (id->is_number_unsigned()) selected = id->get<uint64_t>();
        else if (id->is_number_integer()) { const auto value=id->get<int64_t>(); if(value<0)return false; selected=static_cast<uint64_t>(value); }
        else if (id->is_string()) {
            const auto& value=id->get_ref<const std::string&>(); if(value.empty())return false;
            for(unsigned char c:value) {
                if(c<'0'||c>'9')return false; const auto digit=static_cast<uint64_t>(c-'0');
                if(selected>limit/10||(selected==limit/10&&digit>limit%10))return false;
                selected=selected*10+digit;
            }
        } else return false;
        return selected<=limit;
    };
    auto number = [&](const char* field, uint64_t limit) -> uint64_t {
        if(!match.is_object())return 0;const auto id=match.find(field);
        if(id==match.end()||!id->is_number_integer())return 0;
        if(id->is_number_unsigned()){const auto value=id->get<uint64_t>();return value<=limit?value:0;}
        const auto value=id->get<int64_t>();return value>0&&static_cast<uint64_t>(value)<=limit?static_cast<uint64_t>(value):0;
    };
    try {
        uint64_t steam=0;if(!selectedId("steamId",2147483647ULL,steam))return false;
        if(steam) {
            if(number("appId",2147483647ULL)==steam)return true;
            const auto kind=match.is_object()?match.find("identityKind"):match.end();
            return number("matchedContentAppId",2147483647ULL)==steam&&number("baseGameAppId",2147483647ULL)==number("appId",2147483647ULL)&&
                kind!=match.end()&&kind->is_string()&&kind->get<std::string>().find("with-explicit-content")!=std::string::npos;
        }
        // A saved IGDB-only choice also fences old official Steam metadata.
        // Matching it is compatibility only, never Steam verification.
        uint64_t igdb=0;constexpr auto limit=static_cast<uint64_t>((std::numeric_limits<int64_t>::max)());
        if(!selectedId("igdbId",limit,igdb))return false;
        return !igdb||number("igdbId",limit)==igdb;
    } catch (...) { return false; }
}

namespace identity_cache {
namespace fs = std::filesystem;
using Json = nlohmann::json;
inline constexpr uint64_t byteLimit = 16 * 1024 * 1024;
inline void need(bool value, const char* reason) { if (!value) throw std::runtime_error(reason); }
// Exact storage failures only; authority, format and path refusals stay unknown.
inline bool storageFailure(const std::string& reason) {
    for (const auto* io : {"identity-read-unavailable", "identity-read-stat-failed", "identity-read-incomplete",
        "identity-directory-unavailable", "identity-stage-open-failed", "identity-stage-write-failed",
        "identity-stage-flush-failed", "identity-preserve-failed", "identity-publish-failed"})
        if (reason == io) return true;
    return false;
}
struct Handle {
    HANDLE value = INVALID_HANDLE_VALUE;
    explicit Handle(HANDLE h) : value(h) {}
    ~Handle() { if (value != INVALID_HANDLE_VALUE && value) CloseHandle(value); }
    Handle(const Handle&) = delete;
};
inline std::string executableKey(const std::string& text) {
    need(!text.empty() && text.size() <= 32760 && text.find('\0') == std::string::npos, "identity-path-invalid");
    const auto count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), nullptr, 0);
    need(count > 0, "identity-path-encoding");
    std::wstring path(count, 0); MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), path.data(), count);
    std::replace(path.begin(), path.end(), L'/', L'\\');
    const bool drive = path.size() >= 4 && ((path[0] >= L'A' && path[0] <= L'Z') || (path[0] >= L'a' && path[0] <= L'z')) && path[1] == L':' && path[2] == L'\\';
    const bool unc = path.size() > 4 && path.starts_with(L"\\\\") && path[2] != L'?' && path[2] != L'.';
    need(drive || unc, "identity-path-not-absolute");
    size_t begin = drive ? 3 : 2; unsigned parts = 0;
    while (begin < path.size()) {
        const auto end = path.find(L'\\', begin); const auto part = std::wstring_view(path).substr(begin, end == std::wstring::npos ? end : end - begin);
        need(!part.empty() && part != L"." && part != L".." && part.back() != L'.' && part.back() != L' ', "identity-path-segment");
        need(part.find_first_of(L":*?\"<>|") == std::wstring::npos, "identity-path-stream");
        for (const auto c : part) need(c >= 32, "identity-path-control");
        ++parts; if (end == std::wstring::npos) break; begin = end + 1;
    }
    need(parts >= (unc ? 3u : 1u) && path.back() != L'\\', "identity-path-file-required");
    for (auto& c : path) c = static_cast<wchar_t>(towlower(c));
    const auto bytes = WideCharToMultiByte(CP_UTF8, 0, path.data(), static_cast<int>(path.size()), nullptr, 0, nullptr, nullptr);
    need(bytes > 0, "identity-path-encoding"); std::string result(bytes, 0);
    WideCharToMultiByte(CP_UTF8, 0, path.data(), static_cast<int>(path.size()), result.data(), bytes, nullptr, nullptr); return result;
}
inline std::wstring wide(const std::string& text) {
    const auto count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), nullptr, 0);
    need(count > 0, "identity-path-encoding"); std::wstring value(count, 0);
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), static_cast<int>(text.size()), value.data(), count); return value;
}
namespace detail {
inline fs::path cachePathForKey(const fs::path& root, std::string key) {
    for (auto& c : key) if (!std::isalnum(static_cast<unsigned char>(c)) && c != '-' && c != '_') c = '_';
    need(key.size() <= 230, "identity-cache-key-too-long"); return root / L"cache" / L"identity" / wide(key + ".json");
}
}
inline fs::path cachePath(const fs::path& root, const std::string& executable) {
    return detail::cachePathForKey(root, executableKey(executable));
}
#ifdef YMCC_IPC_PEAK_DIAGNOSTICS
namespace ipcPeak {
struct Counts {
    unsigned snapshots = 0, ancestryChecks = 0, pathProbes = 0, parses = 0, hits = 0;
    unsigned snapshotTimed = 0, ancestryTimed = 0;
    ULONG64 snapshotCycles = 0, ancestryCycles = 0;
    unsigned queuePrepared = 0;
    bool enqueueReached = false, enqueueSaved = false;
};
inline thread_local Counts* current = nullptr;
struct Clock {
    Counts* counts = current;
    const bool ancestry;
    ULONG64 begin = 0;
    bool started = false;
    explicit Clock(bool forAncestry) noexcept : ancestry(forAncestry) {
        if (!counts) return;
        ++(ancestry ? counts->ancestryChecks : counts->snapshots);
        const auto saved = GetLastError();
        started = QueryThreadCycleTime(GetCurrentThread(), &begin) != FALSE;
        SetLastError(saved);
    }
    ~Clock() noexcept {
        if (!started) return;
        const auto saved = GetLastError();
        ULONG64 end = 0;
        if (QueryThreadCycleTime(GetCurrentThread(), &end) && end >= begin) {
            (ancestry ? counts->ancestryCycles : counts->snapshotCycles) += end - begin;
            ++(ancestry ? counts->ancestryTimed : counts->snapshotTimed);
        }
        SetLastError(saved);
    }
};
}
#endif
inline void ancestry(const fs::path& file) {
#ifdef YMCC_IPC_PEAK_DIAGNOSTICS
    ipcPeak::Clock clock(true);
#endif
    need(file.is_absolute(), "identity-storage-root-not-absolute");
    fs::path current;
    for (const auto& part : file) {
        need(part != L"." && part != L"..", "identity-storage-path-segment"); current /= part;
#ifdef YMCC_IPC_PEAK_DIAGNOSTICS
        if (clock.counts) ++clock.counts->pathProbes;
#endif
        const auto attributes = GetFileAttributesW(ioPath(current).c_str());
        if (attributes == INVALID_FILE_ATTRIBUTES) {
            const auto error = GetLastError(); need(error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND, "identity-storage-inspect-failed");
        } else need(!(attributes & FILE_ATTRIBUTE_REPARSE_POINT), "identity-storage-reparse-refused");
    }
}
struct Snapshot {
    bool exists = false, oversized = false;
    BY_HANDLE_FILE_INFORMATION info{};
    std::string bytes;
    Json value = Json::object();
    bool parsed = false;
};
inline bool sameFile(const BY_HANDLE_FILE_INFORMATION& a, const BY_HANDLE_FILE_INFORMATION& b) {
    return a.dwVolumeSerialNumber == b.dwVolumeSerialNumber && a.nFileIndexHigh == b.nFileIndexHigh &&
        a.nFileIndexLow == b.nFileIndexLow && a.nFileSizeHigh == b.nFileSizeHigh && a.nFileSizeLow == b.nFileSizeLow &&
        a.ftLastWriteTime.dwHighDateTime == b.ftLastWriteTime.dwHighDateTime && a.ftLastWriteTime.dwLowDateTime == b.ftLastWriteTime.dwLowDateTime;
}
namespace detail {
class StrictIdentityDom {
    Json document_;
    std::vector<Json*> containers_;
    Json* member_ = nullptr;
    size_t events_ = 0;

    void count(size_t depth) {
        need(depth <= 64 && ++events_ <= 200000, "identity-json-complexity");
    }
    template<class Value>
    Json& append(Value&& value) {
        if (containers_.empty()) {
            document_ = std::forward<Value>(value);
            return document_;
        }
        auto& parent = *containers_.back();
        if (parent.is_array()) return parent.emplace_back(std::forward<Value>(value));
        *member_ = std::forward<Value>(value);
        return *member_;
    }
    bool start(Json::value_t kind) {
        count(containers_.size());
        auto& child = append(Json(kind));
        containers_.push_back(&child);
        return true;
    }
    bool end() {
        count(containers_.size() - 1);
        containers_.pop_back();
        return true;
    }
    template<class Value>
    bool scalar(Value&& value) {
        count(containers_.size());
        append(std::forward<Value>(value));
        return true;
    }
public:
    bool null() { return scalar(nullptr); }
    bool boolean(bool value) { return scalar(value); }
    bool number_integer(Json::number_integer_t value) { return scalar(value); }
    bool number_unsigned(Json::number_unsigned_t value) { return scalar(value); }
    bool number_float(Json::number_float_t value, const Json::string_t&) { return scalar(value); }
    bool string(Json::string_t& value) { return scalar(std::move(value)); }
    bool binary(Json::binary_t& value) { return scalar(std::move(value)); }
    bool start_object(size_t) { return start(Json::value_t::object); }
    bool start_array(size_t) { return start(Json::value_t::array); }
    bool end_object() { return end(); }
    bool end_array() { return end(); }
    bool key(Json::string_t& value) {
        count(containers_.size());
        // The DOM object already owns the keys. Reject a duplicate at insertion.
        auto& object = containers_.back()->get_ref<Json::object_t&>();
        const auto [entry, inserted] = object.try_emplace(std::move(value));
        need(inserted, "identity-json-duplicate");
        member_ = &entry->second;
        return true;
    }
    template<class Error>
    bool parse_error(size_t, const std::string&, const Error& error) { throw error; }
    Json take() { return std::move(document_); }
};
}
inline Json strictJson(const std::string& bytes) {
    detail::StrictIdentityDom sax;
    need(Json::sax_parse(bytes, &sax), "identity-json-invalid");
    auto value = sax.take();
    need(value.is_object(), "identity-json-root");
    return value;
}
inline Handle openSnapshot(const fs::path& file) {
    ancestry(file);
    Handle handle(CreateFileW(ioPath(file).c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_SEQUENTIAL_SCAN, nullptr));
    if (handle.value == INVALID_HANDLE_VALUE) {
        const auto error = GetLastError(); need(error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND, "identity-read-unavailable");
    }
    const auto raw = handle.value;
    handle.value = INVALID_HANDLE_VALUE;
    return Handle(raw);
}
inline bool snapshotAbsent(const fs::path& file) {
    return openSnapshot(file).value == INVALID_HANDLE_VALUE;
}
namespace detail {
using NativeOpen = decltype(&NtCreateFile);
inline NativeOpen identityNativeOpen() {
    static const auto open = reinterpret_cast<NativeOpen>(
        GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "NtCreateFile"));
    return open;
}
inline Handle openMediaSnapshot(const fs::path& file, NativeOpen open) {
    const auto& path = file.native();
    if (!open || path.size() < 4 || path.size() >= 32000 ||
        !((path[0] >= L'A' && path[0] <= L'Z') || (path[0] >= L'a' && path[0] <= L'z')) ||
        path[1] != L':' || path[2] != L'\\') return openSnapshot(file);
    // The DOS and native forms must name the same ordinary path.
    for (size_t start = 3; start < path.size();) {
        auto end = path.find(L'\\', start);
        if (end == std::wstring::npos) end = path.size();
        const std::wstring_view part(path.data() + start, end - start);
        if (part.empty() || part.back() == L'.' || part.back() == L' ' ||
            part.find_first_of(L"/:*?\"<>|") != part.npos || part.find(L'\0') != part.npos ||
            (end < path.size() && end + 1 == path.size())) return openSnapshot(file);
        start = end + 1;
    }
    if (path.size() < 248) {
        wchar_t normalized[MAX_PATH];
        const auto count = GetFullPathNameW(path.c_str(), MAX_PATH, normalized, nullptr);
        if (count != path.size() || path != normalized) return openSnapshot(file);
    }
    const wchar_t drive[] = {path[0], L':', L'\\', L'\0'};
    if (GetDriveTypeW(drive) != DRIVE_FIXED) return openSnapshot(file);

    auto text = L"\\??\\" + path;
    const auto size = static_cast<USHORT>(text.size() * sizeof(wchar_t));
    UNICODE_STRING name{size, size, text.data()};
    OBJECT_ATTRIBUTES attributes;
    InitializeObjectAttributes(&attributes, &name, OBJ_CASE_INSENSITIVE | OBJ_DONT_REPARSE, nullptr, nullptr);
    IO_STATUS_BLOCK io{};
    HANDLE raw = INVALID_HANDLE_VALUE;
    const auto status = open(&raw, FILE_GENERIC_READ, &attributes, &io, nullptr, FILE_ATTRIBUTE_NORMAL,
        FILE_SHARE_READ | FILE_SHARE_DELETE, FILE_OPEN, FILE_SYNCHRONOUS_IO_NONALERT | FILE_SEQUENTIAL_ONLY, nullptr, 0);
    constexpr auto reparseEncountered = static_cast<NTSTATUS>(0xC000050Bu);
    need(status != reparseEncountered, "identity-storage-reparse-refused");
    if (status != 0) return openSnapshot(file);
    Handle handle(raw);
    wchar_t filesystem[16]{};
    if (!GetVolumeInformationByHandleW(handle.value, nullptr, 0, nullptr, nullptr, nullptr, filesystem, 16) ||
        std::wstring_view(filesystem) != L"NTFS") return openSnapshot(file);
    handle.value = INVALID_HANDLE_VALUE;
    return Handle(raw);
}
inline Snapshot readOpenedSnapshot(const fs::path& file, bool parse, bool media) {
#ifdef YMCC_IPC_PEAK_DIAGNOSTICS
    ipcPeak::Clock clock(false);
#endif
    Snapshot result;
    auto handle = [&]() -> Handle {
        if (media) return openMediaSnapshot(file, identityNativeOpen());
        return openSnapshot(file);
    }();
    if (handle.value == INVALID_HANDLE_VALUE) return result;
    result.exists = true; need(GetFileInformationByHandle(handle.value, &result.info) != FALSE, "identity-read-stat-failed");
    need(!(result.info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT)) && result.info.nNumberOfLinks == 1, "identity-read-type-refused");
    const auto size = (uint64_t(result.info.nFileSizeHigh) << 32) | result.info.nFileSizeLow;
    result.oversized = size > byteLimit;
    if (!result.oversized) {
        result.bytes.resize(static_cast<size_t>(size)); size_t offset = 0;
        while (offset < result.bytes.size()) {
            DWORD count = 0; const auto wanted = static_cast<DWORD>((std::min)(size_t(65536), result.bytes.size() - offset));
            need(ReadFile(handle.value, result.bytes.data() + offset, wanted, &count, nullptr) && count > 0, "identity-read-incomplete"); offset += count;
        }
        BY_HANDLE_FILE_INFORMATION after{}; need(GetFileInformationByHandle(handle.value, &after) && sameFile(result.info, after), "identity-read-changed");
        if (parse) {
            try { result.value = strictJson(result.bytes); result.parsed = true; } catch (...) { result.value = Json::object(); }
        }
    }
    return result;
}
} // namespace detail
inline Snapshot readSnapshot(const fs::path& file, bool parse = true) {
    return detail::readOpenedSnapshot(file, parse, false);
}
inline Snapshot readMediaSnapshot(const fs::path& file) {
    return detail::readOpenedSnapshot(file, false, true);
}
inline bool sameSnapshot(const Snapshot& a, const Snapshot& b) {
    return a.exists == b.exists && (!a.exists || (sameFile(a.info, b.info) && a.oversized == b.oversized && a.bytes == b.bytes));
}
inline bool futureSchema(const Json& value) {
    if (!value.is_object()) return false;
    if (value.contains("schemaVersion") && value["schemaVersion"].is_number_integer() && value["schemaVersion"] != 1) return true;
    return value.contains("schema") && value["schema"].is_string() && value["schema"] != "ymcc.library-identity-cache.v1";
}
inline bool knownSchema(const Json& value) {
    return value.is_object() && !futureSchema(value) &&
        (!value.contains("schemaVersion") || (value["schemaVersion"].is_number_integer() && value["schemaVersion"] == 1)) &&
        (!value.contains("schema") || (value["schema"].is_string() && value["schema"] == "ymcc.library-identity-cache.v1"));
}
// Optional diagnostic only. Neither a retry classification nor identity evidence.
enum class SteamLookupStage { None, NoParsedCandidate, NoVerificationCandidate, CandidateNotVerified, CandidateNeedsReview };
inline constexpr const char* steamLookupStageName(SteamLookupStage stage) {
    switch (stage) {
    case SteamLookupStage::NoParsedCandidate: return "no-parsed-candidate";
    case SteamLookupStage::NoVerificationCandidate: return "no-verification-candidate";
    case SteamLookupStage::CandidateNotVerified: return "candidate-not-verified";
    case SteamLookupStage::CandidateNeedsReview: return "candidate-needs-review";
    default: return nullptr;
    }
}
inline void copySteamLookupStage(const Json& from, Json& to) {
    const auto field = from.find("steamLookupStage");
    if (field == from.end() || !field->is_string()) return;
    for (const auto stage : {SteamLookupStage::NoParsedCandidate, SteamLookupStage::NoVerificationCandidate,
                             SteamLookupStage::CandidateNotVerified, SteamLookupStage::CandidateNeedsReview}) {
        const auto* name = steamLookupStageName(stage);
        if (*field == name) { to["steamLookupStage"] = name; return; }
    }
}
inline int64_t integer(const Json& object, const char* key, int64_t fallback = 0) {
    const auto it = object.find(key); if (it == object.end()) return fallback;
    need(it->is_number_integer(), "identity-integer-invalid");
    if (it->is_number_unsigned()) need(it->get<uint64_t>() <= static_cast<uint64_t>((std::numeric_limits<int64_t>::max)()), "identity-integer-overflow");
    return it->get<int64_t>();
}
namespace detail {
inline bool recordValidValue(const Json& value, int64_t time, const auto& expectedKey) {
    if (!knownSchema(value)) return false;
    const auto stored = value.find("executable");
    if (stored == value.end() || !stored->is_string() ||
        executableKey(stored->get_ref<const std::string&>()) != expectedKey()) return false;
    if (!value.contains("match") || !verifiedSteamIdentityMatch(value["match"])) return false;
    for (const auto key : {"formalName", "manifestPath"}) if (value.contains(key) && !value[key].is_string()) return false;
    if (value.contains("metadata") && !value["metadata"].is_object()) return false;
    const auto updated = integer(value, "updatedAt"); if (updated < 0 || updated > time + 300000) return false;
    if (value.contains("steamAppId") && integer(value, "steamAppId") != integer(value["match"], "appId")) return false;
    return true;
}
}
inline bool recordValidValue(const Json& value, const std::string& executable, int64_t time) {
    return detail::recordValidValue(value, time, [&] { return executableKey(executable); });
}
inline bool recordValid(const Snapshot& snapshot, const std::string& executable, int64_t time) {
    return snapshot.exists && snapshot.parsed && recordValidValue(snapshot.value, executable, time);
}
inline std::wstring nonce() {
    unsigned char bytes[16]{}; need(BCryptGenRandom(nullptr, bytes, sizeof bytes, BCRYPT_USE_SYSTEM_PREFERRED_RNG) >= 0, "identity-entropy-failed");
    std::wstring result; for (const auto byte : bytes) { result += L"0123456789abcdef"[byte >> 4]; result += L"0123456789abcdef"[byte & 15]; } return result;
}
inline void commit(const fs::path& file, const Snapshot& before, const Json& value, bool preserveCorrupt, const std::function<void()>& observationGuard, const std::function<void()>& beforePublish = {}) {
    ancestry(file); std::error_code error; fs::create_directories(ioPath(file.parent_path()), error); need(!error, "identity-directory-unavailable"); ancestry(file);
    const auto bytes = value.dump(2); need(bytes.size() <= byteLimit, "identity-write-too-large");
    const auto stage = file.parent_path() / (L".identity-next-" + nonce());
    try {
        {
            Handle output(CreateFileW(ioPath(stage).c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_WRITE_THROUGH, nullptr));
            need(output.value != INVALID_HANDLE_VALUE, "identity-stage-open-failed"); size_t offset = 0;
            while (offset < bytes.size()) { DWORD written = 0; const auto wanted = static_cast<DWORD>((std::min)(size_t(65536), bytes.size() - offset));
                need(WriteFile(output.value, bytes.data() + offset, wanted, &written, nullptr) && written == wanted, "identity-stage-write-failed"); offset += written; }
            need(FlushFileBuffers(output.value) != FALSE, "identity-stage-flush-failed");
        }
        const auto staged = readSnapshot(stage); need(staged.parsed && staged.value == value && staged.bytes == bytes, "identity-stage-readback-failed");
        observationGuard();
        need(sameSnapshot(before, readSnapshot(file)), "identity-concurrent-cache-change");
        if (beforePublish) beforePublish();
        if (preserveCorrupt && before.exists) {
            const auto backup = file.parent_path() / (L".identity-corrupt-" + nonce());
            need(MoveFileExW(ioPath(file).c_str(), ioPath(backup).c_str(), MOVEFILE_WRITE_THROUGH) != FALSE, "identity-preserve-failed");
            need(sameSnapshot(before, readSnapshot(backup)), "identity-preserve-readback-failed");
            need(!readSnapshot(file).exists, "identity-concurrent-cache-created");
        }
        const auto flags = MOVEFILE_WRITE_THROUGH | ((before.exists && !preserveCorrupt) ? MOVEFILE_REPLACE_EXISTING : 0);
        need(MoveFileExW(ioPath(stage).c_str(), ioPath(file).c_str(), flags) != FALSE, "identity-publish-failed");
        const auto saved = readSnapshot(file); need(sameFile(staged.info, saved.info) && saved.bytes == bytes && saved.parsed && saved.value == value, "identity-publish-readback-failed");
    } catch (...) { std::error_code cleanup; fs::remove(ioPath(stage), cleanup); throw; }
    // Cooperating writers use the named mutex. Snapshot checks/readback detect
    // other writers where observable; this is not an OS expected-version CAS.
}
} // namespace identity_cache

} // namespace custom_steam_library
