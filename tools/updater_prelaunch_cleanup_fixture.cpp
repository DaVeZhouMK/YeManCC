#include "update_stage_cleanup.h"
#include "update_helper_startup.h"
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
using namespace ymcc::update_stage;
static void expect(bool ok, const char* message) { if (!ok) throw std::runtime_error(message); }
static_assert(ymcc::update_helper::launchBlockedByAntivirus(ERROR_VIRUS_INFECTED));
static_assert(ymcc::update_helper::launchBlockedByAntivirus(ERROR_VIRUS_DELETED));
static_assert(!ymcc::update_helper::launchBlockedByAntivirus(ERROR_ACCESS_DENIED));
static_assert(!ymcc::update_helper::launchBlockedByAntivirus(1));

static void checkHelperExit(const wchar_t* self, DWORD exitCode, ymcc::update_helper::JournalState recoveryState) {
    using namespace ymcc::update_helper;
    auto command = L"\"" + std::wstring(self) + L"\" --exit " + std::to_wstring(exitCode);
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION child{};
    expect(CreateProcessW(self, command.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &startup, &child), "start fixture helper");
    CloseHandle(child.hThread);
    unsigned reads = 0;
    const auto result = awaitOwnership(child.hProcess, 1000, [&] {
        if (++reads > 1 && WaitForSingleObject(child.hProcess, 0) == WAIT_OBJECT_0) return recoveryState;
        return JournalState::pending;
    });
    CloseHandle(child.hProcess);
    const auto expected = recoveryState == JournalState::terminal ? Status::terminal :
        exitCode == relayObservationUnknown ? Status::timed_out : Status::exited;
    expect(result.status == expected && (expected != Status::exited || result.detail == exitCode), "helper exit was not classified correctly");
    expect(reads >= 2, "helper exit did not re-read the journal");
}

int wmain(int argc, wchar_t** argv) try {
    if (argc == 3 && std::wstring(argv[1]) == L"--exit") return static_cast<int>(std::stoul(argv[2]));
    expect(argc == 2, "private fixture directory required");
    wchar_t image[32768]{};
    expect(GetModuleFileNameW(nullptr, image, 32768) != 0, "fixture image path");
    checkHelperExit(image, 0, ymcc::update_helper::JournalState::pending);
    checkHelperExit(image, 1, ymcc::update_helper::JournalState::pending);
    checkHelperExit(image, 1, ymcc::update_helper::JournalState::terminal);
    checkHelperExit(image, ymcc::update_helper::relayObservationUnknown, ymcc::update_helper::JournalState::pending);
    const fs::path base = fs::absolute(argv[1]);
    expect(fs::create_directory(base), "fresh private fixture directory required");
    const auto update = base / L"update";
    expect(fs::create_directory(update), "cannot create update directory");
    const auto witness = update / L"staging-0-0-0";
    expect(fs::create_directory(witness), "cannot create witness");
    std::ofstream(witness / L"keep.txt") << "keep";
    std::ofstream(update / L"package.zip") << "cache bytes";
    for (unsigned scenario = 1; scenario <= 5; ++scenario) {
        OwnedStage stage;
        const auto path = update / (L"staging-10-20-" + std::to_wstring(scenario));
        expect(create(path, stage), "cannot create owned stage");
        std::ofstream(path / L"payload.bin") << "payload";
        const bool authorized = scenario != 1;
        unsigned cleanups = 0, releases = 0;
        bool removed = false;
        try {
            PrelaunchCleanup guard([&]() noexcept {
                if (authorized) ++releases;
                ++cleanups;
                removed = cleanup(stage);
            });
            if (scenario == 1 || scenario == 2) {
                guard.run();
                expect(removed, "explicit error published before cleanup");
                guard.run();
            } else if (scenario == 3) {
                throw 7;
            } else if (scenario == 4) {
                guard.handoff();
                guard.run();
            }
            // Scenario 5: early return represented by ordinary scope exit.
        } catch (int code) { expect(code == 7, "wrong exception"); }
        if (scenario == 4) {
            expect(cleanups == 0 && releases == 0 && fs::exists(path), "handoff was cleaned by launcher scope");
            expect(cleanup(stage), "fixture teardown after handoff failed");
        } else {
            expect(cleanups == 1 && releases == static_cast<unsigned>(authorized), "duplicate cleanup or wrong release");
            expect(removed && !fs::exists(path), "owned staging remained");
        }
        expect(fs::exists(witness / L"keep.txt") && fs::file_size(update / L"package.zip") == 11, "foreign witness or ZIP changed");
    }
    std::cout << "PRELAUNCH_CLEANUP_PASS scenarios=5 helperExitScenarios=4\n";
    return 0;
} catch (const std::exception& e) { std::cerr << e.what() << '\n'; return 1; }
