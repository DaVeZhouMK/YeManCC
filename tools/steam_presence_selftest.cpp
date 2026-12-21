// Exercise the production presence helper using only in-memory Win32 boundaries.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <tlhelp32.h>
#include <winternl.h>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>
#include <stdexcept>
static std::vector<std::wstring> names;
static bool snapshotFails = false, firstFails = false, nextFails = false;
static size_t cursor = 0;
static DWORD error = ERROR_SUCCESS;
static int opens = 0, closes = 0, checks = 0;
static HANDLE fixtureSnapshot(DWORD, DWORD) {
    ++opens; cursor = 0;
    return snapshotFails ? INVALID_HANDLE_VALUE : reinterpret_cast<HANDLE>(1);
}
static BOOL fixtureFirst(HANDLE, PROCESSENTRY32W* pe) {
    if (firstFails) { error = ERROR_ACCESS_DENIED; return FALSE; }
    if (names.empty()) { error = ERROR_NO_MORE_FILES; return FALSE; }
    wcscpy_s(pe->szExeFile, names[0].c_str()); return TRUE;
}
static BOOL fixtureNext(HANDLE, PROCESSENTRY32W* pe) {
    if (nextFails) { error = ERROR_ACCESS_DENIED; return FALSE; }
    if (++cursor >= names.size()) { error = ERROR_NO_MORE_FILES; return FALSE; }
    wcscpy_s(pe->szExeFile, names[cursor].c_str()); return TRUE;
}
static BOOL fixtureClose(HANDLE) { ++closes; return TRUE; }
static DWORD fixtureError() { return error; }
static int basicQueries = 0;
static bool basicAvailable = false;
static const wchar_t* basicName = L"steam.exe";
static ULONGLONG fixtureClock() { return 1000; }
static HMODULE fixtureModule(LPCWSTR) { return reinterpret_cast<HMODULE>(1); }
static NTSTATUS NTAPI fixtureBasic(SYSTEM_INFORMATION_CLASS kind, PVOID output, ULONG capacity, PULONG used) {
    ++basicQueries;
    if (static_cast<unsigned>(kind) != 252 || !basicAvailable) return static_cast<NTSTATUS>(0xC0000003u);
    const auto bytes = std::wcslen(basicName) * sizeof(wchar_t);
    *used = static_cast<ULONG>(sizeof(SYSTEM_BASICPROCESS_INFORMATION) + bytes);
    if (*used > capacity) return static_cast<NTSTATUS>(0xC0000023u);
    SYSTEM_BASICPROCESS_INFORMATION row{};
    row.UniqueProcessId = reinterpret_cast<HANDLE>(77);
    row.ImageName.Length = row.ImageName.MaximumLength = static_cast<USHORT>(bytes);
    row.ImageName.Buffer = reinterpret_cast<PWSTR>(static_cast<unsigned char*>(output) + sizeof(row));
    std::memcpy(row.ImageName.Buffer, basicName, bytes);
    std::memcpy(output, &row, sizeof(row));
    return 0;
}
static FARPROC fixtureSymbol(HMODULE, LPCSTR name) {
    return std::strcmp(name, "NtQuerySystemInformation") == 0 ? reinterpret_cast<FARPROC>(fixtureBasic) : nullptr;
}
#define GetModuleHandleW fixtureModule
#define GetProcAddress fixtureSymbol
#define GetTickCount64 fixtureClock
#define CreateToolhelp32Snapshot fixtureSnapshot
#define Process32FirstW fixtureFirst
#define Process32NextW fixtureNext
#define CloseHandle fixtureClose
#define GetLastError fixtureError
#include "process_inventory.h"
#undef CreateToolhelp32Snapshot
#undef Process32FirstW
#undef Process32NextW
#undef CloseHandle
#undef GetLastError
#undef GetTickCount64
#undef GetProcAddress
#undef GetModuleHandleW
#include "steam_session_observer.h"
static void expect(bool value, const char* message) {
    if (!value) throw std::runtime_error(message); ++checks;
}
static void probe(std::vector<std::wstring> processes, int expected, const char* message,
    bool snapshotFailure=false, bool firstFailure=false, bool nextFailure=false) {
    names=std::move(processes); snapshotFails=snapshotFailure;
    firstFails=firstFailure; nextFails=nextFailure; error=ERROR_SUCCESS;
    ymcc::processInventory::invalidate();
    const int opened=opens, closed=closes, queried=basicQueries;
    expect(ymcc::steamsession::probeSteamPresence()==expected, message);
    expect(opens==opened+1 && closes==closed+(snapshotFailure ? 0 : 1), "snapshot handles closed exactly once");
    expect(basicQueries == queried + 1, "fixture Basic resolver precedes Toolhelp fallback");
}
int main() {
    try {
        probe({}, -1, "snapshot failure means unknown", true);
        probe({}, -1, "first enumeration failure means unknown", false, true);
        probe({L"explorer.exe"}, -1, "partial enumeration failure means unknown", false, false, true);
        probe({}, 0, "complete empty snapshot confirms absent");
        probe({L"explorer.exe",L"steamwebhelper.exe",L"steamservice.exe"}, 0, "helpers and service are not the Steam client");
        probe({L"steam.exe"}, 1, "Steam client present");
        probe({L"explorer.exe",L"StEaM.ExE"}, 1, "Steam process name is case insensitive");
        probe({L"steam.exe"}, -1, "partial positive is only a rejection hint, never complete presence", false, false, true);
        probe({L"mysteam.exe",L"steam.exe.old",L"Steam"}, 0, "partial names do not count as running client");
        namespace inventory = ymcc::processInventory;
        namespace steam = ymcc::steamsession;
        basicAvailable = true;
        const int fallbackOpens = opens;
        inventory::invalidate();
        steam::PresenceScan cached;
        cached.table = inventory::read();
        expect(cached.table->status == inventory::Status::Complete && cached.table->rows.size() == 1, "synthetic Basic census parsed");
        cached.matches(cached.table->rows.front());
        const int queriesAfterScan = basicQueries;
        expect(steam::probeSteamPresence(cached) == 1 && basicQueries == queriesAfterScan, "same immutable census preserves completed scan");
        basicName = L"explorer.exe";
        inventory::invalidate();
        expect(steam::probeSteamPresence(cached) == 0 && basicQueries == queriesAfterScan + 1, "replaced census cannot reuse positive scan");
        expect(opens == fallbackOpens, "successful Basic census never opens Toolhelp");
        // A replaced receipt may still be held by another consumer. Even the
        // last reader may disappear on a different thread or after the store.
        std::shared_ptr<const inventory::Snapshot> held;
        {
            inventory::Store store;
            basicName = L"previous-long-image-name.exe";
            held = store.read(fixtureBasic, 100, 0, false);
            basicName = L"next-image-name.exe";
            auto fresh = store.read(fixtureBasic, 101, 0, false);
            expect(held->rows.at(0).name == L"previous-long-image-name.exe" &&
                   fresh->rows.at(0).name == basicName, "long names stay bound to their own receipt");
            std::weak_ptr<const inventory::Snapshot> retired = fresh;
            fresh.reset();
            basicName = L"";
            auto blank = store.read(fixtureBasic, 102, 0, false);
            expect(retired.expired() && blank->rows.at(0).name.empty(), "empty name replaces old contents");
            held.reset();
            basicName = L"after-release-long-name.exe";
            held = store.read(fixtureBasic, 103, 0, false);
            held.reset();
            basicName = L"";
            expect(store.read(fixtureBasic, 104, 0, false)->rows.at(0).name.empty(),
                "retired storage cannot supply a previous name");
            basicName = L"outlives-store.exe";
            held = store.read(fixtureBasic, 105, 0, false);
            basicAvailable = false;
            const auto unavailable = store.read(fixtureBasic, 106, 0, false);
            expect(unavailable->status == inventory::Status::Unavailable && unavailable->rows.empty(),
                "unavailable census cannot publish recycled rows");
            basicAvailable = true;
        }
        expect(held->rows.at(0).name == L"outlives-store.exe", "last reader can outlive store");
        std::cout << "STEAM_PRESENCE_PASS checks=" << checks << " hardwareOperations=0 processOperations=0\n";
        return 0;
    } catch(const std::exception& e) { std::cerr << "FAILED " << e.what() << '\n'; return 1; }
}
