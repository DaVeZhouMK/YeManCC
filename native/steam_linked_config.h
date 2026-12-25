#pragma once

#include "sleep_legacy_resume_journal.h"
#include <bcrypt.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <charconv>
#include <cstddef>
#include <cstdlib>
#include <cstring>

namespace ymcc::steamlinks {
namespace fs = std::filesystem;
using Json = nlohmann::json;
using namespace sleepLegacyResume;

inline constexpr DWORD maxBytes = 8192;
inline constexpr size_t maxEntries = 512;
struct Fixed {
    const char* key;
    const wchar_t* file;
    const char* exe;
};
inline constexpr std::array<Fixed, 2> fixed{{
    {"steamscale", L"LosslessScaling.txt", R"(C:\SOFT\Lossless.Scaling\LosslessScaling.exe)"},
    {"steamcheat", L"Game Cheats Manager.txt", R"(C:\SOFT\Game Cheats Manager\Game Cheats Manager.exe)"},
}};

inline std::wstring toWide(std::string_view value) {
    if (value.empty() || value.size() > maxBytes) return {};
    const auto length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0);
    if (!length) return {};
    std::wstring result(length, L'\0');
    return MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), length) == length ? result : std::wstring{};
}

inline std::string toUtf8(std::wstring_view value) {
    if (value.empty() || value.size() > maxBytes) return {};
    const auto length = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    if (!length || length > maxBytes) return {};
    std::string result(length, '\0');
    return WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), length, nullptr, nullptr) == length ? result : std::string{};
}

inline std::wstring firstLine(std::string_view bytes) {
    std::wstring text;
    if (bytes.starts_with("\xff\xfe")) {
        bytes.remove_prefix(2);
        if (bytes.size() % sizeof(wchar_t)) return {};
        text.resize(bytes.size() / sizeof(wchar_t));
        if (!text.empty()) std::memcpy(text.data(), bytes.data(), bytes.size());
    } else {
        if (bytes.starts_with("\xef\xbb\xbf")) bytes.remove_prefix(3);
        text = toWide(bytes);
    }
    if (text.find(L'\0') != text.npos) return {};
    text = text.substr(0, text.find_first_of(L"\r\n"));
    const auto start = text.find_first_not_of(L" \t");
    if (start == text.npos) return {};
    return text.substr(start, text.find_last_not_of(L" \t") - start + 1);
}

inline bool iequal(std::wstring_view a, std::wstring_view b) {
    return CompareStringOrdinal(a.data(), static_cast<int>(a.size()), b.data(), static_cast<int>(b.size()), TRUE) == CSTR_EQUAL;
}
inline bool equivalent(std::wstring a, std::wstring b) {
    std::replace(a.begin(), a.end(), L'/', L'\\');
    std::replace(b.begin(), b.end(), L'/', L'\\');
    return iequal(a, b);
}
// Lexical aliases may veto a launch, never authorize one or change a stored path.
inline bool startupPathCollision(const std::wstring& a, const std::wstring& b) {
    return equivalent(a, b) || iequal(fs::path(a).lexically_normal().native(), fs::path(b).lexically_normal().native());
}
inline bool validId(std::string_view id) {
    return !id.empty() && id.size() <= 128 && id.find_first_not_of("abcdefghijklmnopqrstuvwxyz0123456789_-") == id.npos;
}
inline bool cssBackend(std::wstring_view exe) {
    return iequal(exe.substr(exe.find_last_of(L"/\\") + 1), L"CssLoader-Standalone-Headless.exe");
}
inline bool validExe(const std::wstring& exe) {
    return !exe.empty() && exe.find(L'\0') == exe.npos && exe.find_first_of(L"\r\n\"") == exe.npos &&
           fs::path(exe).is_absolute() && !fs::path(exe).filename().empty() && !cssBackend(exe);
}

inline std::string customId(std::wstring_view exe) {
    std::uint32_t value = 2166136261u;
    for (auto ch : exe) value = (value ^ static_cast<std::uint16_t>(ch)) * 16777619u;
    char result[9]{};
    const auto converted = std::to_chars(result, result + 8, value, 16);
    return {result, converted.ptr};
}

struct Record {
    Presence state = Presence::Unknown;
    File file;
    std::wstring exe;
    std::string fingerprint;
};

inline bool inspect(Record& record) {
    BY_HANDLE_FILE_INFORMATION info{};
    if (!plain(record.file.get(), false) || !GetFileInformationByHandle(record.file.get(), &info) ||
        info.nFileSizeHigh || !info.nFileSizeLow || info.nFileSizeLow > maxBytes) return false;
    std::array<unsigned char, maxBytes> bytes;
    DWORD read = 0;
    if (!ReadFile(record.file.get(), bytes.data(), info.nFileSizeLow, &read, nullptr) || read != info.nFileSizeLow) return false;
    record.exe = firstLine({reinterpret_cast<const char*>(bytes.data()), read});
    if (!validExe(record.exe) || toUtf8(record.exe).empty()) return false;
    std::array<unsigned char, 32> digest{};
    if (BCryptHash(BCRYPT_SHA256_ALG_HANDLE, nullptr, 0, bytes.data(), read, digest.data(), static_cast<ULONG>(digest.size())) < 0) return false;
    record.fingerprint = std::to_string(info.dwVolumeSerialNumber) + ':' + std::to_string(info.nFileIndexHigh) + ':' +
        std::to_string(info.nFileIndexLow) + ':' + std::to_string(fileTime(info.ftCreationTime)) + ':';
    constexpr char hex[] = "0123456789abcdef";
    for (auto byte : digest) { record.fingerprint += hex[byte >> 4]; record.fingerprint += hex[byte & 15]; }
    record.state = Presence::Present;
    return true;
}

inline Record readRecord(const fs::path& file, bool mutation = false) {
    Record record;
    record.file = open(file, GENERIC_READ | (mutation ? DELETE : 0), FILE_SHARE_READ,
                       OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT);
    if (!record.file) {
        const auto error = GetLastError();
        if (error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND) record.state = Presence::Absent;
    } else {
        inspect(record);
    }
    return record;
}

inline bool renameNoReplace(HANDLE file, const fs::path& destination) {
    const auto bytes = destination.native().size() * sizeof(wchar_t);
    if (!bytes || bytes > 65534) return false;
    const auto size = (std::max)(sizeof(FILE_RENAME_INFO), offsetof(FILE_RENAME_INFO, FileName) + bytes + sizeof(wchar_t));
    std::unique_ptr<FILE_RENAME_INFO, decltype(&std::free)> change(static_cast<FILE_RENAME_INFO*>(std::calloc(1, size)), std::free);
    if (!change) return false;
    change->FileNameLength = static_cast<DWORD>(bytes);
    std::memcpy(change->FileName, destination.c_str(), bytes);
    return SetFileInformationByHandle(file, FileRenameInfo, change.get(), static_cast<DWORD>(size)) != FALSE;
}
inline bool markRemoved(HANDLE file) {
    FILE_DISPOSITION_INFO disposition{TRUE};
    return SetFileInformationByHandle(file, FileDispositionInfo, &disposition, sizeof(disposition)) != FALSE;
}

inline Json status(const char* value) { return {{"status", value}}; }
inline Json fixedRow(const Fixed& item, const Record& record) {
    const bool present = record.state != Presence::Absent;
    Json token = nullptr;
    if (!present) token = std::string(item.key) + ":absent";
    else if (record.state == Presence::Present && equivalent(record.exe, toWide(item.exe))) token = std::string(item.key) + ':' + record.fingerprint;
    return {{"enabled", present}, {"token", token}};
}
inline Json customRow(const std::string& id, const Record& record, bool enabled, bool writable = true) {
    if (record.state != Presence::Present) return nullptr;
    const auto exe = toUtf8(record.exe);
    const auto file = toUtf8(record.exe.substr(record.exe.find_last_of(L"/\\") + 1));
    Json token = writable ? Json(id + (enabled ? ":on:" : ":off:") + record.fingerprint) : Json();
    return {{"id", id}, {"enabled", enabled}, {"exe", exe}, {"name", file}, {"token", token}};
}

struct Store {
    fs::path root, directory;
    explicit Store(const fs::path& powerControl) : root(powerControl.lexically_normal()), directory(root / L"YeManSteam") {}

    Presence pin(std::vector<File>& pins, bool create, const std::function<bool()>& current) const {
        if (!pinPlainDirectory(root, pins)) return Presence::Unknown;
        auto dir = open(directory, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE, OPEN_EXISTING,
                        FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT);
        if (!dir) {
            const auto error = GetLastError();
            if (error != ERROR_FILE_NOT_FOUND && error != ERROR_PATH_NOT_FOUND) return Presence::Unknown;
            if (!create) return Presence::Absent;
            if (!current() || !CreateDirectoryW(directory.c_str(), nullptr)) return Presence::Unknown;
            dir = open(directory, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE, OPEN_EXISTING,
                       FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT);
        }
        if (!dir || !plain(dir.get(), true)) return Presence::Unknown;
        pins.push_back(std::move(dir));
        return Presence::Present;
    }
    static constexpr wchar_t gateName[] = L".ymcc-linked-config.lock";
    File lock() const {
        auto gate = openLegacyLock(directory / gateName);
        if (!gate || !plain(gate.get(), false)) return {};
        return gate;
    }
    fs::path path(const std::string& id, bool enabled) const {
        return directory / (L"custom-" + toWide(id) + L".txt" + (enabled ? L"" : L".disabled"));
    }
    // Recheck path ownership under the same nonblocking gate used by edits.
    // The caller keeps the gate alive until dispatch returns. A broken unrelated
    // record does not prevent valid programs from starting.
    bool pinUniquePath(const std::wstring& exe, const std::string& selected, std::vector<File>& pins) const {
        auto gate = lock();
        if (!gate) return false;
        std::set<std::string> choices;
        if (!ids(choices)) return false;
        for (const auto& other : choices) {
            if (other == selected) continue;
            for (bool enabled : {true, false}) {
                const auto row = readRecord(path(other, enabled));
                if (!row.exe.empty() && startupPathCollision(row.exe, exe)) return false;
            }
        }
        pins.push_back(std::move(gate));
        return true;
    }
    bool pinLibraryStartup(const std::wstring& exe, std::vector<File>& pins) const {
        const auto backing = pin(pins, false, [] { return false; });
        if (backing == Presence::Absent) return presence(directory) == Presence::Absent;
        return backing == Presence::Present && pinUniquePath(exe, {}, pins);
    }
    // Hold the enabled record through the final dispatch. A disabled twin, a
    // replacement, or an unverified path cannot authorize a common startup.
    bool pinStartup(const Json& selection, const std::wstring& exe, std::vector<File>& pins) const {
        if (!selection.is_object() || selection.size() != 2 || !selection.contains("id") ||
            !selection.at("id").is_string() || !selection.contains("token") || !selection.at("token").is_string()) return false;
        const auto id = selection.at("id").get<std::string>();
        if (!validId(id) || pin(pins, false, [] { return false; }) != Presence::Present) return false;
        for (const auto& item : fixed) if (id == item.key) {
            auto record = readRecord(directory / item.file);
            if (record.state != Presence::Present || exe != toWide(item.exe) ||
                fixedRow(item, record).at("token") != selection.at("token")) return false;
            pins.push_back(std::move(record.file));
            return true;
        }
        if (!pinUniquePath(exe, id, pins)) return false;
        auto record = readRecord(path(id, true));
        if (record.state != Presence::Present || exe != record.exe ||
            readRecord(path(id, false)).state != Presence::Absent ||
            customRow(id, record, true).at("token") != selection.at("token")) return false;
        pins.push_back(std::move(record.file));
        return true;
    }
    bool ids(std::set<std::string>& result, size_t* used = nullptr) const {
        std::error_code error;
        size_t visited = 0;
        bool seenGate = false;
        for (fs::directory_iterator it(directory, error), end; !error && it != end; it.increment(error)) {
            const auto filename = it->path().filename();
            // The temporary editor lock is not inventory. Discount it once,
            // so ordinary reads and locked launch/settlement reads agree.
            if (!seenGate && iequal(filename.native(), gateName)) {
                seenGate = true;
                continue;
            }
            if (++visited > maxEntries) return false;
            auto name = toUtf8(filename.native());
            for (auto& ch : name) if (ch >= 'A' && ch <= 'Z') ch += 'a' - 'A';
            if (!name.starts_with("custom-")) continue;
            if (name.ends_with(".disabled")) name.resize(name.size() - 9);
            if (!name.ends_with(".txt") || name.size() <= 11) continue;
            const auto id = name.substr(7, name.size() - 11);
            if (validId(id)) result.insert(id);
        }
        if (used) *used = visited;
        return !error;
    }
    Json get(const std::string& key = {}, bool settleEdit = false) const {
        std::vector<File> pins;
        const auto backing = pin(pins, false, [] { return false; });
        if (backing == Presence::Unknown) return {{"ok", false}, {"reason", "directory-unavailable"}};
        File gate;
        if (settleEdit && backing == Presence::Present) {
            gate = lock();
            if (!gate) return {{"ok", false}, {"reason", "edit-in-flight"}};
        }
        Json slots = Json::object();
        for (const auto& item : fixed) {
            if (key.empty() || key == item.key) {
                Record record;
                if (backing == Presence::Present) record = readRecord(directory / item.file);
                else record.state = Presence::Absent;
                auto row = fixedRow(item, record);
                if (!key.empty()) return {{"ok", true}, {"row", row}};
                slots[item.key] = std::move(row);
            }
        }
        if (!key.empty()) return {{"ok", false}, {"reason", "invalid-key"}};
        std::set<std::string> choices;
        if (backing == Presence::Present && !ids(choices)) return {{"ok", false}, {"reason", "inventory-unavailable"}};
        Json custom = Json::array();
        size_t unreadable = 0;
        for (const auto& id : choices) {
            const auto on = readRecord(path(id, true)), off = readRecord(path(id, false));
            auto row = on.state == Presence::Present ? customRow(id, on, true, off.state == Presence::Absent) :
                customRow(id, off, false, on.state == Presence::Absent);
            if (!row.is_null()) custom.push_back(std::move(row));
            else if ((on.state == Presence::Unknown && !cssBackend(on.exe)) ||
                     (off.state == Presence::Unknown && !cssBackend(off.exe))) ++unreadable;
        }
        Json result = {{"ok", true}, {"fixed", std::move(slots)}, {"custom", std::move(custom)}};
        if (unreadable) result["unreadableCustom"] = unreadable;
        return result;
    }

    Json getAfterEditScope(const Json& old, const std::array<std::uint64_t, 3>& live,
                           const std::function<bool()>& current) const {
        if (!old.is_array() || old.size() != live.size()) return {{"ok", false}};
        bool advanced = false;
        for (size_t i = 0; i != live.size(); ++i) {
            const auto& part = old[i];
            if (!part.is_number_integer() || part < 0 || part > 9007199254740991ULL || part > live[i])
                return {{"ok", false}};
            advanced |= part != live[i];
        }
        if (!advanced || old[0] == 0) return {{"ok", false}};
        // The old scope cannot start a new commit. Share the existing writer
        // lock so an old commit already in progress cannot race the read.
        auto result = get({}, true);
        if (!current()) return {{"ok", false}};
        if (result.value("ok", false)) result["editScopeRetired"] = true;
        return result;
    }

    bool publish(const fs::path& target, const std::string& contents, Record& record,
                 const std::function<bool()>& current, const fs::path& absentPeer = {}) const {
        static std::atomic_uint sequence{0};
        const auto stage = directory / (L".ymcc-link-" + std::to_wstring(GetCurrentProcessId()) + L"-" +
            std::to_wstring(GetTickCount64()) + L"-" + std::to_wstring(sequence.fetch_add(1, std::memory_order_relaxed)) + L".tmp");
        if (!current()) return false;
        record.file = open(stage, GENERIC_READ | GENERIC_WRITE | DELETE, 0, CREATE_NEW,
                           FILE_ATTRIBUTE_NORMAL | FILE_FLAG_WRITE_THROUGH | FILE_FLAG_OPEN_REPARSE_POINT);
        if (!record.file) return false;
        struct StageGuard {
            HANDLE file;
            bool published = false;
            ~StageGuard() { if (!published) markRemoved(file); }
        } guard{record.file.get()};
        DWORD written = 0;
        LARGE_INTEGER zero{};
        guard.published = WriteFile(record.file.get(), contents.data(), static_cast<DWORD>(contents.size()), &written, nullptr) &&
            written == contents.size() && FlushFileBuffers(record.file.get()) &&
            SetFilePointerEx(record.file.get(), zero, nullptr, FILE_BEGIN) && inspect(record) &&
            (absentPeer.empty() || presence(absentPeer) == Presence::Absent) && current() && renameNoReplace(record.file.get(), target);
        return guard.published;
    }

    Json edit(const Json& args, const std::function<bool()>& current) const {
        const auto op = args.value("op", std::string{});
        const bool add = op == "add", isFixed = op == "fixed", toggle = op == "toggle", remove = op == "delete";
        if ((!add && !isFixed && !toggle && !remove) || !current()) return status("unavailable");
        if ((isFixed || toggle) && (!args.contains("enabled") || !args["enabled"].is_boolean())) return status("unavailable");
        const bool enabled = add || ((isFixed || toggle) && args["enabled"].get<bool>());
        const auto expected = args.value("expected", std::string{});
        if (!add && (expected.empty() || expected.size() > 320)) return status("conflict");
        const Fixed* item = nullptr;
        auto id = args.value("id", std::string{});
        auto exe = args.value("exe", std::string{});
        std::wstring wide;
        if (isFixed) {
            const auto key = args.value("key", std::string{});
            for (const auto& candidate : fixed) if (key == candidate.key) item = &candidate;
            if (!item) return status("unavailable");
        } else if (add) {
            wide = toWide(exe);
            if (exe.size() > maxBytes - 2 || !validExe(wide)) return status("unavailable");
            for (const auto& candidate : fixed) if (startupPathCollision(wide, toWide(candidate.exe))) return status("conflict");
            id = customId(wide);
        } else if (!validId(id)) return status("unavailable");

        std::vector<File> pins;
        const auto backing = pin(pins, add || (isFixed && enabled && expected == std::string(item->key) + ":absent"), current);
        if (backing == Presence::Unknown || !current()) return status("unavailable");
        if (backing == Presence::Absent) {
            if (!isFixed || enabled || expected != std::string(item->key) + ":absent") return status("conflict");
            if (presence(directory) != Presence::Absent) return status("unavailable");
            Record record;
            record.state = Presence::Absent;
            return {{"status", "unchanged"}, {"key", item->key}, {"row", fixedRow(*item, record)}};
        }
        auto gate = lock();
        if (!gate) return status("unavailable");
        if (!current()) return status("unavailable");
        if (isFixed) {
            const auto file = directory / item->file;
            auto record = readRecord(file, true);
            auto row = fixedRow(*item, record);
            if (row["token"] != expected) return status("conflict");
            const auto reply = [&](const char* value) { return Json{{"status", value}, {"key", item->key}, {"row", row}}; };
            if (row["enabled"] == enabled) return reply("unchanged");
            if (enabled) {
                std::set<std::string> choices;
                size_t used = 0;
                if (!ids(choices, &used) || used >= maxEntries) return status("unavailable");
                const auto attr = GetFileAttributesW(toWide(item->exe).c_str());
                if (attr == INVALID_FILE_ATTRIBUTES || (attr & FILE_ATTRIBUTE_DIRECTORY)) return status("unavailable");
                if (!publish(file, item->exe, record, current)) return status("unavailable");
            } else {
                if (!record.file || !current() || !markRemoved(record.file.get())) return status("unavailable");
                record.file.reset();
                if (presence(file) != Presence::Absent) return status("unconfirmed");
                record.state = Presence::Absent;
            }
            row = fixedRow(*item, record);
            return current() ? reply("applied") : status("unconfirmed");
        }

        if (add) {
            std::set<std::string> choices;
            size_t used = 0;
            if (!ids(choices, &used)) return status("unavailable");
            std::string match;
            for (const auto& choice : choices) {
                const auto on = readRecord(path(choice, true)), off = readRecord(path(choice, false));
                if ((on.state == Presence::Unknown && !cssBackend(on.exe)) || (off.state == Presence::Unknown && !cssBackend(off.exe)))
                    return status("unavailable");
                if ((on.state == Presence::Present && startupPathCollision(wide, on.exe)) || (off.state == Presence::Present && startupPathCollision(wide, off.exe))) {
                    if (!match.empty()) return status("conflict");
                    match = choice;
                }
            }
            if (!match.empty()) id = std::move(match);
            // Preserve the existing custom limit as well as the shared data budget.
            else if (used >= maxEntries || choices.size() >= maxEntries - 1) return status("unavailable");
        }
        const auto active = path(id, true), inactive = path(id, false);
        // Do not perform a path-based rename or delete after inspecting a name.
        auto on = readRecord(active, true), off = readRecord(inactive, true);
        const bool hasOn = on.state == Presence::Present, hasOff = off.state == Presence::Present;
        if (on.state == Presence::Unknown || off.state == Presence::Unknown || (hasOn && hasOff)) return status("conflict");
        auto& record = hasOn ? on : off;
        auto row = customRow(id, record, hasOn);
        const auto reply = [&](const char* value) { return Json{{"status", value}, {"id", id}, {"row", row}}; };
        if (add) {
            if (record.file && !equivalent(wide, record.exe)) return status("conflict");
            if (hasOn) return reply("unchanged");
            if (!hasOff) {
                if (!publish(active, exe + "\r\n", record, current, inactive)) return status("unavailable");
                if (!current() || presence(inactive) != Presence::Absent) return status("unconfirmed");
                row = customRow(id, record, true);
                return reply("applied");
            }
        } else {
            if (row.is_null() || row["token"] != expected) return status("conflict");
            if (toggle && hasOn == enabled) return reply("unchanged");
        }

        const auto& source = hasOn ? active : inactive;
        const auto& target = hasOn ? inactive : active;
        if (presence(target) != Presence::Absent) return status("conflict");
        if (!current()) return status("unavailable");
        if (remove) {
            if (!markRemoved(record.file.get())) return status("unavailable");
            record.file.reset();
            row = nullptr;
            if (presence(target) != Presence::Absent) return status("unconfirmed");
        } else {
            if (!renameNoReplace(record.file.get(), target)) return presence(target) == Presence::Present ? status("conflict") : status("unavailable");
            row = customRow(id, record, enabled);
        }
        if (!current() || presence(source) != Presence::Absent) return status("unconfirmed");
        return reply("applied");
    }
};
} // namespace ymcc::steamlinks
