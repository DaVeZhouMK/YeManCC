#define NOMINMAX
#include "steam_shortcut_process_tree.h"
#include <shellapi.h>
#include <memory>

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    int argc = 0;
    std::unique_ptr<wchar_t*, decltype(&LocalFree)> argv(CommandLineToArgvW(GetCommandLineW(), &argc), &LocalFree);
    if (!argv) return static_cast<int>(GetLastError());
    const auto args = argv.get();
    if (argc != 4 && argc != 5) return ERROR_INVALID_PARAMETER;
    using namespace custom_steam_library::process_tree;
    const std::wstring_view mode = args[1];
    if (mode != L"--run" && mode != L"--run-owned") return ERROR_INVALID_PARAMETER;
    try {
        return static_cast<int>(run(args[2], args[3], argc == 5 ? args[4] : L"", nullptr,
            mode == L"--run-owned" ? LauncherExit::StopOwnedTree : LauncherExit::Preserve));
    } catch (const std::bad_alloc&) {
        return ERROR_NOT_ENOUGH_MEMORY;
    } catch (...) {
        return ERROR_INVALID_DATA;
    }
}
