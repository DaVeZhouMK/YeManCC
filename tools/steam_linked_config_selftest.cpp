// Keep the real filesystem and lock implementation. Only the optional
// fixed-app existence probe is simulated in the capacity variant.
#ifdef YMCC_LINKED_TEST_FIXED_PRESENT
#include "sleep_legacy_resume_journal.h"
static unsigned fixedProbes;
static DWORD fixtureFixedAttributes(const wchar_t* path) {
    if (std::wstring_view(path) != LR"(C:\SOFT\Lossless.Scaling\LosslessScaling.exe)") std::abort();
    ++fixedProbes;
    return FILE_ATTRIBUTE_NORMAL;
}
#define GetFileAttributesW fixtureFixedAttributes
#endif
#include "steam_linked_config.h"
#ifdef YMCC_LINKED_TEST_FIXED_PRESENT
#undef GetFileAttributesW
#endif
#include <fstream>
#include <iostream>

using namespace ymcc::steamlinks;

static void require(bool value, const char* message) {
    if (!value) throw std::runtime_error(message);
    std::cout << "PASS " << message << '\n';
}
static void write(const fs::path& path, const std::string& bytes) {
    std::ofstream f(path, std::ios::binary);
    if (!(f << bytes)) throw std::runtime_error("fixture write failed");
}
static std::string bytes(const fs::path& path) {
    std::ifstream f(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(f), {}};
}
static Json add(const std::string& exe) { return {{"op", "add"}, {"exe", exe}}; }
static Json toggle(const std::string& id, const Json& token, bool enabled) {
    return {{"op", "toggle"}, {"id", id}, {"expected", token}, {"enabled", enabled}};
}
static Json remove(const std::string& id, const Json& token) {
    return {{"op", "delete"}, {"id", id}, {"expected", token}};
}

int wmain(int argc, wchar_t** argv) try {
    if (argc == 3 && std::wstring_view(argv[1]) == L"--junction") {
        const Store store(fs::absolute(argv[2]));
        require(presence(store.directory / L"custom-reparse.txt") == Presence::Present &&
            readRecord(store.directory / L"custom-reparse.txt").state == Presence::Unknown,
            "junction in file position is not read");
        require(store.get()["ok"] == false && store.edit(add(R"(C:\fixture\test.exe)"), [] { return true; })["status"] == "unavailable",
            "junction in directory position is not enumerated or written");
        return 0;
    }
    if (argc != 2) return 2;
    const auto root = fs::absolute(argv[1]).lexically_normal() / L"new-linked-config-fixture";
    if (!fs::create_directory(root)) return 2;
    const Store store(root);
    const auto ready = [] { return true; };
    const auto library = [&](const std::string& program) {
        std::vector<File> pins;
        return store.pinLibraryStartup(toWide(program), pins);
    };
    require(library(R"(C:\fixture\library.exe)") && !fs::exists(store.directory),
            "library startup with no custom directory remains read only");
    const auto absent = store.get();
    require(absent["ok"] == true && absent["custom"].empty() &&
        absent["fixed"]["steamscale"]["token"] == "steamscale:absent" && !fs::exists(store.directory), "absent inventory is read only");
    const auto off = [](const Json& token) { return Json{{"op", "fixed"}, {"key", "steamscale"}, {"enabled", false}, {"expected", token}}; };
    require(store.edit(off("steamscale:absent"), ready)["status"] == "unchanged" && !fs::exists(store.directory), "absent fixed no-op does not create the directory");
    const auto raceCreate = store.edit(add(R"(C:\fixture\not-written.exe)"), [&] {
        static unsigned calls = 0;
        if (++calls == 2) fs::create_directory(store.directory);
        return true;
    });
    require(raceCreate["status"] == "unavailable" && fs::is_empty(store.directory), "directory appearance between absent check and create is refused");
    const auto fixedFile = store.directory / L"LosslessScaling.txt";
    write(fixedFile, R"(C:\SOFT\Lossless.Scaling\LosslessScaling.exe)");
    require(store.edit(off("steamscale:absent"), ready)["status"] == "conflict" && fs::exists(fixedFile), "boot cannot remove a newly enabled fixed slot");
    const auto fixedRead = store.get("steamscale")["row"]["token"];
    auto held = open(fixedFile, GENERIC_READ, 0, OPEN_EXISTING, 0);
    require(held && store.edit(off(fixedRead), ready)["status"] != "applied" && fs::exists(fixedFile), "fixed delete reports exclusion without claiming success");
    held.reset();
    require(store.edit(off(fixedRead), ready)["status"] == "applied" && !fs::exists(fixedFile), "fixed compare-and-delete");
    write(fixedFile, R"(C:\fixture\foreign.exe)");
    require(store.get("steamscale")["row"]["token"].is_null() && store.edit(off(fixedRead), ready)["status"] == "conflict", "noncanonical fixed file is read only");

    const std::string exe = R"(C:\fixture\example.exe)";
    auto created = store.edit(add(exe), ready);
    require(created["status"] == "applied", "create under unused legacy name");
    const auto id = created["id"].get<std::string>(), token = created["row"]["token"].get<std::string>();
    const auto active = store.path(id, true), inactive = store.path(id, false);
    require(bytes(active) == exe + "\r\n" && store.get()["custom"].at(0)["token"] == token, "published bytes and readback token match");
    require(store.edit(add(R"(c:/FIXTURE/Example.exe)"), ready)["status"] == "unchanged", "normalized duplicate add is a no-op");
    const auto matches = [&](const std::string& program, const Json& expected) {
        std::vector<File> pins;
        return store.pinStartup({{"id",id},{"token",expected}},toWide(program),pins);
    };
    require(matches(exe,token) && !matches(exe,token+"old") && !matches(R"(C:\fixture\Steam.exe)",token),
            "common startup needs exact enabled file and token");
    {
        std::vector<File> heldSelection;
        require(store.pinStartup({{"id",id},{"token",token}},toWide(exe),heldSelection) &&
            store.edit(toggle(id, token, false), ready)["status"] != "applied", "startup holds selection through dispatch");
    }
    require(!library(exe), "an enabled custom owner supersedes a library request");
    for (const auto alias : {R"(c:/fixture/./example.exe)", R"(C:\fixture\old\..\EXAMPLE.exe)", R"(C:\fixture\\example.exe)"}) {
        require(!library(alias) && !matches(alias,token), "alias cannot bypass or inherit a custom grant");
        require(store.edit(add(alias),ready)["status"] == "conflict", "alias cannot create a duplicate");
        const auto shadow = store.path("shadow",false);
        write(shadow,std::string(alias)+"\r\n");
        require(!matches(exe,token), "disabled alias blocks dispatch");
        fs::remove(shadow);
    }
    require(matches(exe,token) && library(R"(C:\other\example.exe)"), "different directories remain independent");
    {
        std::vector<File> heldLibrary;
        const std::string other = R"(C:\fixture\library.exe)";
        require(store.pinLibraryStartup(toWide(other), heldLibrary) &&
                store.edit(add(other), ready)["status"] == "unavailable",
                "library startup prevents a new custom owner through dispatch");
        require(!matches(exe,token), "contended inventory cannot confirm custom startup");
    }
    require(library(R"(C:\fixture\library.exe)"), "inventory gate releases on dispatch completion");
    const auto sibling = store.path("second-owner", false);
    write(sibling, R"(c:/FIXTURE/Example.exe)");
    require(!matches(exe,token), "late disabled same-path record revokes custom startup");
    fs::remove(sibling);
    write(sibling, R"(C:\fixture\other.exe)");
    require(matches(exe,token), "unrelated disabled record does not revoke startup");
    fs::remove(sibling);
    const auto deactivated = store.edit(toggle(id, token, false), ready);
    require(!matches(exe,token), "disabled selection cannot launch");
    require(!library(R"(c:/FIXTURE/EXAMPLE.EXE)"), "a disabled custom owner blocks fallback through the library");
    require(deactivated["status"] == "applied" && bytes(inactive) == exe + "\r\n" && !fs::exists(active), "rename disables and preserves bytes");
    require(store.edit(remove(id, token), ready)["status"] == "conflict" && fs::exists(inactive), "stale active token cannot delete disabled variant");
    require(store.edit(add(exe), ready)["status"] == "applied" && !fs::exists(inactive), "add of same disabled path reactivates it");
    // Force a distinct file identity while preserving both the active name and raw bytes.
    fs::rename(active, inactive);
    write(active, exe + "\r\n");
    require(store.get()["custom"].at(0)["token"].is_null() &&
        store.edit(remove(id, token), ready)["status"] == "conflict" && fs::exists(active) && fs::exists(inactive), "dual variants are read only; remove touches neither name");
    fs::remove(inactive);
    const auto current = store.get()["custom"].at(0)["token"];
    require(current != token && store.edit(remove(id, token), ready)["status"] == "conflict", "same-byte file replacement invalidates the original token");

    write(inactive, R"(C:\fixture\external.exe)");
    require(store.edit(toggle(id, current, false), ready)["status"] == "conflict" &&
        bytes(inactive) == R"(C:\fixture\external.exe)", "pre-existing destination is not overwritten");
    fs::remove(inactive);
    unsigned checkpoints = 0;
    const auto lateDestination = store.edit(toggle(id, current, false), [&] {
        if (++checkpoints == 4) write(inactive, R"(C:\fixture\late.exe)");
        return true;
    });
    require(checkpoints == 4 && lateDestination["status"] == "conflict" && fs::exists(active) &&
        bytes(inactive) == R"(C:\fixture\late.exe)", "no-replace rename defeats a destination arriving at commit");
    fs::remove(inactive);
    const auto alias = store.directory / L"alias.bin";
    require(CreateHardLinkW(alias.c_str(), active.c_str(), nullptr) &&
        store.edit(remove(id, current), ready)["status"] != "applied" && fs::exists(active), "hard-linked source is refused");
    fs::remove(alias);
    held = store.lock();
    require(held && store.edit(remove(id, current), ready)["status"] == "unavailable" && fs::exists(active), "competing writer is refused without waiting");
    const std::array<std::uint64_t, 3> liveScope{3, 3, 4};
    const auto previousScope = Json::array({2, 2, 3});
    require(store.get()["ok"] == true && store.getAfterEditScope(previousScope, liveScope, ready)["reason"] == "edit-in-flight",
        "only settlement read refuses to attest while the writer owns the lock");
    held.reset();
    require(store.getAfterEditScope(Json::array({3, 3, 4}), liveScope, ready)["ok"] == false &&
        store.getAfterEditScope(Json::array({2, 2, 5}), liveScope, ready)["ok"] == false &&
        store.getAfterEditScope(Json::array({2, -1, 3}), liveScope, ready)["ok"] == false,
        "same, future and malformed edit scopes do not yield retirement proof");
    require(store.getAfterEditScope(previousScope, liveScope, [] { return false; })["ok"] == false,
        "scope lost during settlement read discards the entire reply");

    checkpoints = 0;
    const auto retireBeforeRename = store.edit(toggle(id, current, false), [&] { return ++checkpoints < 4; });
    require(retireBeforeRename["status"] == "unavailable" && fs::exists(active) && !fs::exists(inactive), "retired power before rename leaves both names alone");
    checkpoints = 0;
    const auto retireAfterRename = store.edit(toggle(id, current, false), [&] { return ++checkpoints < 5; });
    require(retireAfterRename["status"] == "unconfirmed" && !fs::exists(active) && fs::exists(inactive), "retired power after rename does not confirm or roll back");
    const auto settled = store.getAfterEditScope(previousScope, liveScope, ready);
    require(settled["ok"] == true && settled["editScopeRetired"] == true && settled["custom"].at(0)["id"] == id &&
        settled["custom"].at(0)["enabled"] == false, "settlement read includes the committed edit after lock release");

    const auto unicodePath = store.path("utf16", true);
    const std::wstring wide = LR"(C:\fixture\wide.exe)" L"\r\n";
    const auto utf16 = std::string("\xff\xfe", 2) + std::string(reinterpret_cast<const char*>(wide.data()), wide.size() * sizeof(wchar_t));
    write(unicodePath, utf16);
    const auto utfToken = customRow("utf16", readRecord(unicodePath), true)["token"];
    require(store.edit(toggle("utf16", utfToken, false), ready)["status"] == "applied" && bytes(store.path("utf16", false)) == utf16,
        "UTF-16LE source is moved unchanged");
    const auto final = store.get()["custom"];
    const auto utfDisabled = std::find_if(final.begin(), final.end(), [](const Json& item) { return item["id"] == "utf16"; });
    require(utfDisabled != final.end() && store.edit(remove("utf16", (*utfDisabled)["token"]), ready)["row"].is_null() &&
        !fs::exists(store.path("utf16", false)), "confirmed removal deletes only the selected variant");
    const auto broken = store.path("broken", true);
    write(broken, "relative-path");
    const auto partial = store.get();
    require(partial["ok"] == true && partial.value("unreadableCustom", 0) == 1 &&
            !partial["custom"].empty() && bytes(broken) == "relative-path",
            "unreadable entry reported alongside valid selections without rewriting it");
    write(broken, exe);
    require(store.get().value("unreadableCustom", 0) == 0, "repaired entry clears warning on the next read");
    fs::remove(broken);
    const std::string collisionFirst = R"(Q:\Fixture\s65v54\addon.exe)", collisionSecond = R"(Q:\Fixture\egpbze\addon.exe)";
    const auto collided = store.path("d8fe242a", true);
    require(store.edit(add(collisionFirst), ready)["id"] == "d8fe242a" &&
        store.edit(add(collisionSecond), ready)["status"] == "conflict" && bytes(collided) == collisionFirst + "\r\n",
        "known legacy ID collision preserves the first program");
    require(store.edit(add(fixed[0].exe), ready)["status"] == "conflict" &&
        store.edit(add(R"(C:\fixture\CssLoader-Standalone-Headless.exe)"), ready)["status"] == "unavailable",
        "custom edits cannot claim fixed or CSSLoader owners");
    // Leave room for one custom launch alongside the two fixed rows and
    // unrelated files. Acquiring the editor lock must not consume that slot.
    const Store crowded(root / L"crowded");
    fs::create_directories(crowded.directory);
    for (const auto& slot : fixed) write(crowded.directory / slot.file, slot.exe);
    for (size_t i = fixed.size(); i < maxEntries - 1; ++i)
        write(crowded.directory / (L"other-" + std::to_wstring(i)), "preserve");
    const auto last = crowded.edit(add(exe), ready);
    require(last.at("status") == "applied" && crowded.get().at("ok") == true,
            "last data slot is readable without the edit gate");
    const auto lastId = last.at("id").get<std::string>();
    const auto lastToken = last.at("row").at("token");
    require(crowded.get({}, true).at("ok") == true, "settled read still works after filling last data slot");
    {
        std::vector<File> pins;
        require(crowded.pinStartup({{"id",lastId},{"token",lastToken}},toWide(exe),pins),
                "full inventory can confirm the saved custom startup");
    }
    {
        std::vector<File> pins;
        require(crowded.pinLibraryStartup(L"C:\\fixture\\library.exe",pins),
                "full inventory can confirm an unrelated library path");
    }
    require(crowded.edit(add(exe),ready).at("status") == "unchanged",
            "full inventory accepts an unchanged existing item");
    const std::string extra = R"(C:\fixture\extra.exe)";
    require(crowded.edit(add(extra),ready).at("status") == "unavailable" &&
            !fs::exists(crowded.path(customId(toWide(extra)),true)) && crowded.get().at("ok") == true,
            "new custom row cannot push inventory beyond the read limit");
    const auto disabled = crowded.edit(toggle(lastId,lastToken,false),ready);
    require(disabled.at("status") == "applied" && crowded.get({},true).at("ok") == true,
            "full inventory can disable a custom startup");
    require(crowded.edit(remove(lastId,disabled.at("row").at("token")),ready).at("status") == "applied" &&
            crowded.edit(add(extra),ready).at("status") == "applied",
            "removing an item frees exactly one slot");
#ifdef YMCC_LINKED_TEST_FIXED_PRESENT
    const auto fixedToken = crowded.get("steamscale").at("row").at("token");
    require(crowded.edit(off(fixedToken),ready).at("status") == "applied",
            "full inventory can still disable Lossless Scaling");
    const auto padding = crowded.directory / L"another-file";
    write(padding,"preserve");
    auto enable = off("steamscale:absent");
    enable["enabled"] = true;
    require(crowded.edit(enable,ready).at("status") == "unavailable" && fixedProbes == 0 &&
            crowded.get({},true).at("ok") == true && !fs::exists(crowded.directory / fixed[0].file),
            "full inventory rejects a fixed add before probing the program");
    fs::remove(padding);
    require(crowded.edit(enable,ready).at("status") == "applied" && fixedProbes == 1 &&
            crowded.get({},true).at("ok") == true, "fixed add uses the last free data slot");
#endif
    write(crowded.directory / L"external-overflow","preserve");
    require(crowded.get().at("ok") == false && crowded.get({},true).at("ok") == false,
            "actual inventory overflow remains rejected");
    const auto reparse = store.path("reparse", true);
    if (CreateSymbolicLinkW(reparse.c_str(), collided.c_str(), SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE)) {
        require(readRecord(reparse).state == Presence::Unknown && store.edit(remove("reparse", "stale"), ready)["status"] == "conflict" &&
            bytes(collided) == collisionFirst + "\r\n", "file symbolic link is refused without following its target");
    } else {
        const auto error = GetLastError();
        if (error != ERROR_PRIVILEGE_NOT_HELD) throw std::runtime_error("symbolic link fixture setup error " + std::to_string(error));
        std::cout << "SKIP file symbolic link fixture requires Windows privilege; use --junction probe\n";
    }
    return 0;
} catch (const std::exception& error) {
    std::cerr << "FAIL " << error.what() << '\n';
    return 1;
}
