// Run the shipping disk check without loading either DLL or opening Steam.
#include "../../../native/steam_compatibility_win32.h"
#include <chrono>
#include <iostream>

namespace compat = ymcc::steamcompat;
int wmain(int argc, wchar_t** argv) {
    if (argc != 3) return 2;
    bool accepted = true;
    for (int i = 1; i <= 2; ++i) {
        const bool client = i == 1;
        const auto kind = client ? compat::ModuleKind::Client : compat::ModuleKind::Ui;
        const auto start = std::chrono::steady_clock::now();
        const auto disk = compat::qualifyFile(argv[i], kind);
        const auto warm = compat::qualifyFile(argv[i], kind);
        const auto us = std::chrono::duration_cast<std::chrono::microseconds>(
            std::chrono::steady_clock::now() - start).count();
        const bool cached = warm.cacheHit && !warm.fileBytesRead && !warm.digestBytesHashed &&
            warm.identity == disk.identity && warm.sha256 == disk.sha256 && warm.layout == disk.layout;
        const bool matched = compat::referenceBindingCurrent(disk) &&
            (client ? disk.record.matched && disk.publisher.matched : disk.ui.matched);
        std::cout << (client ? "client" : "ui") << ' ' << disk.sha256 << ' ' << disk.reason << ' '
                  << (client ? disk.record.reason : disk.ui.reason) << ' '
                  << (client ? disk.publisher.reason : "-") << ' ' << matched << ' ' << cached << ' ' << us << '\n';
        accepted = accepted && cached && matched;
    }
    return accepted ? 0 : 1;
}
