// Reads a supplied VDF; writes only scratch files or projected bytes beside an offline copy.
#define NOMINMAX
#include <windows.h>
#include <shellapi.h>
#include <algorithm>
#include <array>
#include <cctype>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <optional>
#include <sstream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace fs = std::filesystem;
#include "../../native/custom-steam-library/custom_steam_library_paths.h"
#include "production-vdf-projection.inc"

namespace {
using Bytes = std::vector<unsigned char>;
using Launch = std::array<std::string, 3>;
constexpr std::array launchKeys{"exe", "startdir", "launchoptions"};

void require(bool condition, const char* reason) {
    if (!condition) throw std::runtime_error(reason);
}

BinaryVdfNode& field(BinaryVdfNode& parent, std::string_view key) {
    BinaryVdfNode* result = nullptr;
    for (auto& [name, value] : parent.objectValue) if (asciiLower(name) == key) {
        require(result == nullptr, "duplicate field");
        result = &value;
    }
    require(result != nullptr, "missing field");
    return *result;
}

BinaryVdfNode& card(BinaryVdfDocument& doc, uint32_t id) {
    auto& rows = field(doc.root(), "shortcuts");
    require(rows.type == 0 && id >= 0x80000000u, "invalid shortcut root or ID");
    BinaryVdfNode* found = nullptr;
    for (auto& [_, node] : rows.objectValue) {
        if (node.type != 0) continue;
        unsigned ids = 0;
        bool matches = false;
        for (const auto& [name, value] : node.objectValue) if (asciiLower(name) == "appid") {
            ++ids;
            matches |= storedSteamShortcutId(value) == id;
        }
        if (!matches) continue;
        require(ids == 1 && found == nullptr, "ambiguous shortcut ID");
        found = &node;
    }
    require(found != nullptr, "shortcut not found");
    return *found;
}

Launch launchOf(BinaryVdfNode& row) {
    Launch fields;
    for (size_t i = 0; i < launchKeys.size(); ++i) {
        const auto& node = field(row, launchKeys[i]);
        require(node.type == 1, "invalid launch field type");
        fields[i] = node.stringValue;
    }
    return fields;
}

void setLaunch(BinaryVdfNode& row, const Launch& fields) {
    PreparedShortcutLaunch update{};
    update.target = fields[0];
    update.startField = fields[1];
    update.options = fields[2];
    setShortcutLaunchFields(row, update);
}

std::wstring absolute(std::string_view field) {
    require(field.find_first_of(std::string_view("\0\r\n", 3)) == std::string_view::npos, "invalid launch path characters");
    if (field.size() >= 2 && field.front() == '"' && field.back() == '"') {
        field.remove_prefix(1);
        field.remove_suffix(1);
    }
    const auto path = toWide(std::string(field));
    require(path.find(L'"') == std::wstring::npos && !path.starts_with(L"\\\\?\\") && !path.starts_with(L"\\\\.\\") &&
        fs::path(path).is_absolute() && toUtf8(path) == field, "not an unambiguous absolute path");
    return path;
}

bool sameText(const std::wstring& left, const std::wstring& right) {
    return CompareStringOrdinal(left.c_str(), -1, right.c_str(), -1, TRUE) == CSTR_EQUAL;
}

struct Plan {
    uint32_t id;
    Launch before;
    Launch staged;
};

Plan plan(BinaryVdfDocument& doc, uint32_t id, const std::wstring& expectedTarget, const std::wstring& probe) {
    const auto before = launchOf(card(doc, id));
    const auto target = absolute(before[0]);
    const auto cwd = absolute(before[1]);
    const auto wrapper = absolute(toUtf8(probe));
    require(sameText(target, expectedTarget) && !sameText(target, wrapper) &&
        sameText(fs::path(target).extension(), L".exe") && sameText(fs::path(wrapper).extension(), L".exe"), "unexpected target executable");
    const auto tail = toWide(before[2]);
    require(toUtf8(tail) == before[2] && asciiLower(before[2]).find("%command%") == std::string::npos &&
        tail.find_first_of(std::wstring_view(L"\0\r\n", 3)) == std::wstring::npos, "unsupported original options");

    const auto options = L"--run " + quote(cwd) + L' ' + quote(target) + L' ' + quote(tail);
    const auto full = quote(wrapper) + L' ' + options;
    require(full.size() < 32767, "options too long");
    int argc = 0;
    std::unique_ptr<wchar_t*, decltype(&LocalFree)> argv(CommandLineToArgvW(full.c_str(), &argc), &LocalFree);
    require(argv && argc == 5 && argv.get()[0] == wrapper && std::wstring_view(argv.get()[1]) == L"--run" &&
        argv.get()[2] == cwd && argv.get()[3] == target && argv.get()[4] == tail, "wrapper command line did not round-trip");
    return {id, before, {toUtf8(quote(wrapper)), before[1], toUtf8(options)}};
}

Bytes apply(const Bytes& input, const Plan& p, bool restore) {
    auto doc = BinaryVdfDocument::parse(input);
    auto& row = card(doc, p.id);
    require(launchOf(row) == (restore ? p.staged : p.before), "launch fields changed since plan");
    setLaunch(row, restore ? p.before : p.staged);
    auto output = doc.serialize();
    auto reread = BinaryVdfDocument::parse(output);
    require(launchOf(card(reread, p.id)) == (restore ? p.before : p.staged), "launch change did not round-trip");
    return output;
}

Bytes maskLaunchText(const Bytes& input, uint32_t id) {
    auto doc = BinaryVdfDocument::parse(input);
    auto& row = card(doc, id);
    field(row, "exe").stringValue.clear();
    field(row, "launchoptions").stringValue.clear();
    return doc.serialize();
}

template<class Action> void refuses(Action action, const char* label) {
    try { action(); } catch (const std::exception&) { std::printf("PASS %s\n", label); return; }
    throw std::runtime_error(label);
}

void diskFixture(const Bytes& original, const Plan& plan);

void synthetic() {
    auto doc = BinaryVdfDocument::emptySteamShortcuts();
    auto& rows = field(doc.root(), "shortcuts");
    constexpr int32_t signedId = -1419876543;
    constexpr auto id = static_cast<uint32_t>(signedId);
    const std::wstring target = LR"(C:\Test Game\Game.exe)";
    const std::wstring wrapper = LR"(C:\Test Wrapper\probe.exe)";
    rows.objectValue.emplace_back("0", vdfObject({{"appid", vdfInt32(signedId)}, {"Exe", vdfString(toUtf8(quote(target)))},
        {"StartDir", vdfString(R"("C:\Some other directory\")")}, {"LaunchOptions", vdfString(R"(--name "x y" %TEMP% \"a)")},
        {"LastPlayTime", vdfInt32(6)}, {"tags", vdfObject({{"0", vdfString("tag")}})}}));
    rows.objectValue.emplace_back("1", vdfObject({{"appid", vdfInt32(-1419876540)}, {"Exe", vdfString("other.exe")}}));
    const auto original = doc.serialize();
    const auto p = plan(doc, id, target, wrapper);
    const auto staged = apply(original, p, false);
    require(staged != original && maskLaunchText(staged, id) == maskLaunchText(original, id) &&
        apply(staged, p, true) == original, "stage or restore affected non-target fields");
    std::puts("PASS only-expected-launch-fields-change-and-full-original-restores");

    auto later = BinaryVdfDocument::parse(staged);
    field(card(later, id), "lastplaytime").u32Value = 100;
    field(card(later, static_cast<uint32_t>(-1419876540)), "exe").stringValue = "changed-other.exe";
    auto expected = BinaryVdfDocument::parse(original);
    field(card(expected, id), "lastplaytime").u32Value = 100;
    field(card(expected, static_cast<uint32_t>(-1419876540)), "exe").stringValue = "changed-other.exe";
    require(apply(later.serialize(), p, true) == expected.serialize(), "rollback discarded later Steam data");
    std::puts("PASS rollback-preserves-steam-playtime-and-other-card-edits");

    diskFixture(original, p);

    field(card(later, id), "exe").stringValue = "new-target.exe";
    refuses([&] { apply(later.serialize(), p, true); }, "rollback-refuses-changed-launch-fields");
    refuses([&] { apply(staged, p, false); }, "commit-refuses-changed-launch-fields");
    refuses([&] { plan(doc, id + 1, target, wrapper); }, "wrong-ID-excluded");
    refuses([&] { plan(doc, id, wrapper, wrapper); }, "different-original-target-excluded");
    field(card(doc, id), "launchoptions").stringValue = "%COMMAND% --replace";
    refuses([&] { plan(doc, id, target, wrapper); }, "steam-command-substitution-excluded");
    card(doc, id).objectValue.push_back({"EXE", vdfString("ambiguous")});
    refuses([&] { plan(doc, id, target, wrapper); }, "duplicate-launch-field-excluded");
    rows.objectValue.emplace_back("2", vdfObject({{"AppID", vdfInt32(signedId)}}));
    refuses([&] { plan(doc, id, target, wrapper); }, "duplicate-identity-excluded");
}

Bytes readOnly(const fs::path& path) {
    std::ifstream file(path, std::ios::binary | std::ios::ate);
    const auto size = file.tellg();
    require(size > 0 && size <= (16u << 20), "unreadable or oversized VDF");
    Bytes bytes(static_cast<size_t>(size));
    file.seekg(0);
    require(static_cast<bool>(file.read(reinterpret_cast<char*>(bytes.data()), size)), "incomplete VDF snapshot");
    return bytes;
}

fs::path uniqueScratch() {
    std::array<wchar_t, 32768> image{};
    const auto length = GetModuleFileNameW(nullptr, image.data(), static_cast<DWORD>(image.size()));
    require(length != 0 && length < image.size(), "cannot bind dry-run executable directory");
    const auto path = fs::path(std::wstring_view(image.data(), length)).parent_path() /
        (L"isolated-files-" + std::to_wstring(GetCurrentProcessId()) + L"-" + std::to_wstring(GetTickCount64()));
    require(CreateDirectoryW(path.c_str(), nullptr) != FALSE, "could not create a new fixture directory");
    return path;
}

void replaceFixtureFile(const fs::path& root, const Bytes& expected, const Bytes& replacement) {
    const auto staged = root / L"sandbox.stage.vdf";
    const auto target = root / L"sandbox.active.vdf";
    require(!fs::exists(staged), "stage was not retired");
    ScopedStagedFiles cleanup;
    cleanup.add(staged);
    writeBytesWin32(staged, replacement);
    require(readOnly(staged) == replacement, "stage readback mismatch");
    require(readOnly(target) == expected, "target changed before activation");
    activateStagedFile(staged, target, "fixture VDF");
    require(readOnly(target) == replacement && !fs::exists(staged), "activation readback mismatch");
}

void diskFixture(const Bytes& original, const Plan& p) {
    const auto root = uniqueScratch();
    const auto target = root / L"sandbox.active.vdf";
    const auto backup = root / L"sandbox.before.vdf";
    const auto stage = root / L"sandbox.stage.vdf";
    writeBytesWin32(target, original);
    writeBytesWin32(backup, readOnly(target));
    require(readOnly(backup) == original, "backup did not round-trip");

    const auto intended = apply(original, p, false);
    replaceFixtureFile(root, original, intended);
    require(readOnly(backup) == original, "activation changed backup");
    std::puts("PASS disk-backup-stage-activate-readback");

    auto later = BinaryVdfDocument::parse(intended);
    field(card(later, p.id), "lastplaytime").u32Value = 100;
    const auto laterBytes = later.serialize();
    replaceFixtureFile(root, intended, laterBytes);
    refuses([&] { replaceFixtureFile(root, intended, original); }, "disk-reject-stale-preimage");
    require(readOnly(target) == laterBytes && !fs::exists(stage), "stale guard lost a later write or stage");

    const auto restore = apply(laterBytes, p, true);
    {
        // Deny delete sharing so Windows refuses the product's atomic replace.
        const auto locked = CreateFileW(target.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr,
            OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        require(locked != INVALID_HANDLE_VALUE, "fixture could not hold a competing file handle");
        std::unique_ptr<void, decltype(&CloseHandle)> guard(locked, &CloseHandle);
        bool failed = false;
        try {
            replaceFixtureFile(root, laterBytes, restore);
        } catch (const std::exception& error) {
            failed = std::string_view(error.what()).starts_with("fixture VDF");
        }
        require(failed && readOnly(target) == laterBytes && readOnly(backup) == original &&
            !fs::exists(stage), "locked activation did not preserve target and backup");
        std::puts("PASS disk-locked-activation-preserves-target-and-backup");
    }

    replaceFixtureFile(root, laterBytes, restore);
    auto expected = BinaryVdfDocument::parse(original);
    field(card(expected, p.id), "lastplaytime").u32Value = 100;
    require(readOnly(target) == expected.serialize() && readOnly(backup) == original,
        "restoration overwrote playtime or backup");
    std::puts("PASS disk-rollback-preserves-later-playtime");
}
} // namespace

int wmain(int argc, wchar_t** argv) {
    try {
        const bool wrappedGraphics = argc == 9;
        const bool graphicsProject = (argc == 8 || wrappedGraphics) && std::wstring_view(argv[6]) == L"--project-graphics-copy";
        const bool graphicsRestore = (argc == 8 || wrappedGraphics) && std::wstring_view(argv[6]) == L"--restore-graphics-copy";
        const bool graphics = graphicsProject || graphicsRestore;
        const bool project = argc == 7 && std::wstring_view(argv[6]) == L"--project-offline-copy";
        const bool restore = graphicsRestore || (argc == 7 && std::wstring_view(argv[6]) == L"--restore-offline-copy");
        require(argc == 6 || project || restore || graphicsProject, "expected read-only VDF, AppID, GameID, target and wrapper");
        if (!project && !restore && !graphics) synthetic();
        size_t appEnd = 0, gameEnd = 0;
        const auto id64 = std::stoull(argv[2], &appEnd);
        const auto full = std::stoull(argv[3], &gameEnd);
        require(appEnd == std::wcslen(argv[2]) && gameEnd == std::wcslen(argv[3]) &&
            id64 <= UINT32_MAX && ((id64 << 32) | 0x02000000ull) == full, "GameID does not match AppID");
        require(fs::is_regular_file(argv[4]) && fs::is_regular_file(argv[5]), "executable absent");
        const auto original = readOnly(argv[1]);
        auto doc = BinaryVdfDocument::parse(original);
        require(doc.serialize() == original, "VDF round-trip changed original bytes");
        auto p = plan(doc, static_cast<uint32_t>(id64), argv[4], argv[5]);
        if (graphics) {
            const std::wstring_view mode = argv[7];
            const auto fixture = absolute(toUtf8(wrappedGraphics ? argv[8] : argv[5]));
            require(sameText(fs::path(fixture).filename(), L"YmccGraphicsHandoff.exe") && fs::is_regular_file(fixture) &&
                (mode == L"--render" || mode == L"--fast" || mode == L"--paced"), "unrecognized inert graphics fixture or mode");
            if (wrappedGraphics) {
                require(sameText(fs::path(argv[5]).filename(), L"YeManSteamShortcut.exe"), "wrong packaged launcher");
                const auto cwd = absolute(p.before[1]);
                p.staged[2] = toUtf8(L"--run " + quote(cwd) + L' ' + quote(fixture) + L' ' + quote(mode));
            } else p.staged[2] = toUtf8(std::wstring(mode));
        }
        require(fs::is_directory(absolute(p.before[1])), "original working directory absent");
        const auto staged = apply(original, p, false);
        require(staged != original && maskLaunchText(staged, p.id) == maskLaunchText(original, p.id) &&
            apply(staged, p, true) == original, "real-snapshot stage or restore affected non-target fields");
        require(readOnly(argv[1]) == original, "source changed during read-only run");
        if (project || restore || graphicsProject) {
            const fs::path snapshot(argv[1]);
            require(snapshot.is_absolute() && snapshot.filename() == L"offline-before.vdf", "expected an offline-before snapshot");
            const auto out = snapshot.parent_path() / (restore ? L"offline-restored.vdf" : L"offline-projected.vdf");
            Bytes output = staged;
            if (restore) {
                const auto later = readOnly(snapshot.parent_path() / L"offline-post-test.vdf");
                auto laterDoc = BinaryVdfDocument::parse(later);
                require(laterDoc.serialize() == later, "later VDF round-trip changed original bytes");
                const auto fields = launchOf(card(laterDoc, p.id));
                output = fields == p.before ? later : apply(later, p, true);
                require(maskLaunchText(output, p.id) == maskLaunchText(later, p.id), "inverse changed unrelated Steam bytes");
            }
            require(!fs::exists(out), "output already exists");
            writeBytesWin32(out, output);
            require(readOnly(out) == output, "output readback mismatch");
        }
        std::printf("PASS actual-card-dry-run AppID=%llu GameID=%llu original=%zu staged=%zu originalOptionsEmpty=%s\n",
            id64, full, original.size(), staged.size(), p.before[2].empty() ? "true" : "false");
        return 0;
    } catch (const std::exception& e) {
        std::fprintf(stderr, "FAIL %s\n", e.what());
        return 1;
    }
}
