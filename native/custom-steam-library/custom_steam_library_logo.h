#pragma once
// Read-only shared library resource lookup. No Steam/network/process acquisition.
#include "custom_steam_library_paths.h"
#include "../current_game_artwork.h"
#include "json.hpp"
#include <fstream>
#include <iterator>
#include <map>
#include <set>

namespace custom_steam_library::logos {
using json = nlohmann::json;
inline std::wstring wide(const std::string& value) {
    if (value.empty()) return {};
    const auto count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0);
    if (!count) return {};
    std::wstring result(count, L'\0');
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), count);
    return result;
}
inline std::string utf8(const std::wstring& value) {
    const auto count = WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    std::string result(count, '\0');
    if (count) WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), result.data(), count, nullptr, nullptr);
    return result;
}
inline std::string text(const json& value, const char* key) {
    if (!value.is_object()) return {};
    const auto it = value.find(key);
    return it != value.end() && it->is_string() ? it->get<std::string>() : std::string{};
}
inline std::wstring pathKey(const fs::path& path, const auto& checkPower) {
    if (path.empty()) return {};
    std::error_code error;
    checkPower();
    auto result = fs::weakly_canonical(path, error);
    if (error) result = path.lexically_normal();
    auto key = result.wstring();
    std::replace(key.begin(), key.end(), L'/', L'\\');
    if (!key.empty()) CharLowerBuffW(key.data(), static_cast<DWORD>(key.size()));
    return key;
}
struct Reader {
    size_t budget = 24 * 1024 * 1024;
    json read(const fs::path& path, const auto& checkPower) {
        std::error_code ec;
        checkPower();
        auto bytes = fs::file_size(ioPath(path), ec);
        if (ec || bytes > 4 * 1024 * 1024 || bytes > budget) return json::object();
        budget -= static_cast<size_t>(bytes);
        checkPower();
        std::ifstream stream(ioPath(path), std::ios::binary);
        checkPower();
        std::string data((std::istreambuf_iterator<char>(stream)), {});
        if (!stream || data.size() != bytes) return json::object();
        checkPower();
        if (data.starts_with("\xef\xbb\xbf")) data.erase(0, 3);
        auto parsed = json::parse(data, nullptr, false);
        return parsed.is_discarded() ? json::object() : parsed;
    }
};
inline bool matches(const json& item, const std::wstring& wanted, const auto& checkPower) {
    for (const auto* key : {"primaryExecutable", "exe", "nativeSteamExecutable"}) {
        const auto value = text(item, key);
        if (!value.empty() && pathKey(fs::path(wide(value)), checkPower) == wanted) return true;
    }
    return false;
}
inline std::vector<fs::path> directories(const fs::path& root, const auto& checkPower) {
    std::vector<fs::path> result;
    std::error_code ec;
    checkPower();
    for (fs::directory_iterator it(ioPath(root), ec), end; !ec && it != end && result.size() < 512; it.increment(ec)) {
        checkPower();
        if (it->is_directory(ec) && !ec) result.push_back(it->path());
        ec.clear();
        checkPower();
    }
    std::sort(result.begin(), result.end());
    return result;
}
inline std::string encode(const std::vector<unsigned char>& bytes) {
    constexpr auto alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string result;
    result.reserve((bytes.size() + 2) / 3 * 4);
    for (size_t i = 0; i < bytes.size(); i += 3) {
        unsigned bits = unsigned(bytes[i]) << 16;
        if (i + 1 < bytes.size()) bits |= unsigned(bytes[i + 1]) << 8;
        if (i + 2 < bytes.size()) bits |= bytes[i + 2];
        result += alphabet[(bits >> 18) & 63]; result += alphabet[(bits >> 12) & 63];
        result += i + 1 < bytes.size() ? alphabet[(bits >> 6) & 63] : '=';
        result += i + 2 < bytes.size() ? alphabet[bits & 63] : '=';
    }
    return result;
}
inline json raster(const fs::path& source, const auto& checkPower) {
    if (!source.is_absolute()) return nullptr;
    const auto ext = lower(source.extension().wstring());
    if (ext != L".png" && ext != L".jpg" && ext != L".jpeg" && ext != L".webp") return nullptr;
    std::error_code ec;
    checkPower();
    const auto size = fs::file_size(ioPath(source), ec);
    if (ec || size < 12 || size > 2 * 1024 * 1024) return nullptr;
    checkPower();
    const auto before = fs::last_write_time(ioPath(source), ec);
    if (ec) return nullptr;
    checkPower();
    std::ifstream stream(ioPath(source), std::ios::binary);
    std::vector<unsigned char> bytes(static_cast<size_t>(size));
    checkPower();
    const auto readSize = static_cast<std::streamsize>(size); // bounded to 2 MiB above
    stream.read(reinterpret_cast<char*>(bytes.data()), readSize);
    checkPower();
    if (!stream || stream.gcount() != readSize || fs::last_write_time(ioPath(source), ec) != before || ec) return nullptr;
    const bool png = bytes[0] == 137 && bytes[1] == 80 && bytes[2] == 78 && bytes[3] == 71 && bytes[4] == 13 && bytes[5] == 10 && bytes[6] == 26 && bytes[7] == 10;
    const bool jpg = bytes[0] == 255 && bytes[1] == 216 && bytes[2] == 255;
    const bool webp = std::string(bytes.begin(), bytes.begin() + 4) == "RIFF" && std::string(bytes.begin() + 8, bytes.begin() + 12) == "WEBP";
    if (!png && !jpg && !webp) return nullptr;
    return {{"image", std::string("data:image/") + (png ? "png" : jpg ? "jpeg" : "webp") + ";base64," + encode(bytes)},
            {"revision", utf8(pathKey(source, checkPower)) + "|" + std::to_string(size) + "|" + std::to_string(before.time_since_epoch().count())}};
}
inline json asset(const json& value, const auto& checkPower) {
    for (const auto* key : {"portableFile", "file", "path"}) {
        const auto path = text(value, key);
        if (!path.empty()) { auto result = raster(fs::path(wide(path)), checkPower); if (!result.is_null()) return result; }
    }
    return nullptr;
}
inline json resolveAtRoot(const fs::path& root, const std::string& executable, const auto& checkPower, const std::string& type="logo") {
    const fs::path target(wide(executable));
    if (executable.size() > 32768 || !target.is_absolute() || lower(target.extension().wstring()) != L".exe") return nullptr;
    const auto wanted = pathKey(target, checkPower);
    Reader reader;
    const bool banner = type == "banner";
    const std::vector<std::string> slots = banner ? std::vector<std::string>{"long","hero","tall"} : std::vector<std::string>{type};
    std::map<std::string, std::vector<json>> candidates;
    std::set<std::string> deleted;
    std::set<fs::path> manifests;
    auto collectManifest = [&](const fs::path& path) {
        if (!manifests.insert(path.lexically_normal()).second) return;
        const auto manifest = reader.read(path, checkPower);
        if (!matches(manifest, wanted, checkPower)) return;
        const auto it = manifest.find("artwork");
        if (it == manifest.end() || !it->is_array()) return;
        for (const auto& art : *it) if (art.is_object() && art.value("ok", json(false)) == true) {
            const auto kind = text(art, "type");
            candidates[kind=="cover"?"tall":kind=="wallpaper"?"hero":kind].push_back(art);
        }
    };
    const auto manual = reader.read(root / L"config" / L"manual-overrides.json", checkPower);
    const auto items = manual.find("items");
    if (items != manual.end() && items->is_object()) for (const auto& [key, value] : items->items()) {
        if (pathKey(fs::path(wide(key)), checkPower) != wanted || !value.is_object()) continue;
        for (const auto& name : slots) {
            const char* slot = name=="tall"?"cover":name=="hero"?"wallpaper":name.c_str();
            if (value.contains("artworkProtection") && text(value["artworkProtection"], slot)=="deleted") deleted.insert(name);
            else if (value.contains(slot)) candidates[name].push_back(value[slot]);
        }
    }
    const auto pick = [&](const std::string& name) -> json {
        if (deleted.contains(name)) return nullptr;
        auto& list = candidates[name];
        for (const auto& value : list) {
            auto result = asset(value, checkPower);
            if (!result.is_null()) {
                if (banner) result["bannerSlot"] = name;
                return result;
            }
        }
        list.clear();
        return nullptr;
    };
    if (auto result = pick(slots.front()); !result.is_null()) return result;
    if (!banner && deleted.contains(type)) return nullptr;
    const auto plan = reader.read(root / L"state" / L"steam-add-plan.json", checkPower);
    const auto entries = plan.find("items");
    std::string nativeId;
    if (entries != plan.end() && entries->is_array()) for (const auto& item : *entries) {
        if (!matches(item, wanted, checkPower)) continue;
        if (type!="logo" && item.value("steamNative",json(false))==true) {
            const auto id = item.find("nativeSteamAppId");
            if (id!=item.end() && id->is_number_unsigned() && *id>0) nativeId=id->dump();
        }
        const auto preview = item.find("artworkPreview");
        if (preview!=item.end()) for (const auto& name : slots)
            if (preview->contains(name)) candidates[name].push_back((*preview)[name]);
        const auto manifestPath = text(item, "artworkManifest");
        if (!manifestPath.empty()) collectManifest(fs::path(wide(manifestPath)));
        const auto art = item.find("artwork");
        if (art == item.end() || !art->is_object()) continue;
        for (const auto& name : slots) {
            if (!art->contains(name)) continue;
            const auto& group = (*art)[name];
            if (!group.contains("files") || !group["files"].is_array()) continue;
            for (const auto& file : group["files"]) if (file.is_string()) {
                const fs::path original(wide(file.get<std::string>()));
                const auto stem = original.stem().wstring();
                const auto account = original.parent_path().parent_path().parent_path().filename();
                if (name=="logo" && stem.ends_with(L"_logo") && !account.empty()) {
                    const auto cached = root / L"cache" / L"existing-steam-artwork" / (account.wstring() + L"_" + stem.substr(0, stem.size() - 5));
                    for (const auto* ext : {L".png", L".webp", L".jpg", L".jpeg"})
                        candidates[name].push_back({{"file",utf8((cached / (std::wstring(L"logo")+ext)).wstring())}});
                }
                candidates[name].push_back({{"file",file}});
            }
        }
    }
    if (auto result = pick(slots.front()); !result.is_null()) return result;
    for (const auto& directory : directories(root / L"artwork", checkPower)) {
        if (!reader.budget) break;
        collectManifest(directory / L"manifest.json");
        if (auto result = pick(slots.front()); !result.is_null()) return result;
    }
    // Native previews are attached by the library at display time, not persisted in the plan.
    if (!nativeId.empty()) {
        const auto cache = reader.read(root / L"cache" / L"native-steam-artwork-cache.json", checkPower);
        if (cache.contains("items") && cache["items"].contains(nativeId)) {
            const auto& entry = cache["items"][nativeId];
            if (entry.contains("appId") && entry["appId"].dump()==nativeId && entry.contains("artworkPreview"))
                for (const auto& name : slots) if (entry["artworkPreview"].contains(name))
                    candidates[name].push_back(entry["artworkPreview"][name]);
        }
    }
    for (const auto& name : slots) if (auto result = pick(name); !result.is_null()) return result;
    return nullptr;
}
inline json resolve(const fs::path& appRoot, const std::string& executable, const auto& checkPower, const std::string& type="logo") {
    checkPower();
    json result = nullptr;
    try {
        const auto root=defaultDataRoot(appRoot,checkPower);
        result=resolveAtRoot(root,executable,checkPower,type);
        if(result.is_null()&&type=="banner"){
            Reader reader;
            const auto scan=reader.read(root/L"state"/L"library-scan.json",checkPower);
            const auto games=scan.find("games");
            if(games!=scan.end()){
                const auto primary=ymcc::artwork::primaryForRuntime(*games,executable,checkPower);
                if(!primary.empty())result=resolveAtRoot(root,primary,checkPower,type);
            }
        }
    }
    catch (...) { /* Preserve the existing read failure fallback. */ }
    // A retired permit is sticky. Do not report revocation as a missing asset.
    checkPower();
    return result;
}
} // namespace custom_steam_library::logos
