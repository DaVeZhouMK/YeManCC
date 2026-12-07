#include "../native/opti_shell_route.h"

#include <iostream>

int main() {
    struct Test {
        std::vector<std::string> args;
        bool legacyMutation;
        bool scopedMutation;
    };
    const Test cases[] = {
        {{"optiscaler", "install", "G:/Game", "--backend", "fsr"}, true, true},
        {{"OptiScaler", "UNINSTALL", "G:/My Game", "--game-exe", "G:/My Game/game.exe"}, true, true},
        {{"optiscaler", "install", "G:/Game", "--backend", "auto", "--acknowledge-anticheat-risk", "--game-exe", "G:/Game/game.exe"}, true, true},
        {{"optiscaler", "status", "G:/Game"}, false, false},
        {{"optiscaler", "analyze", "G:/Game"}, false, false},
        {{"--verify-tdp", "optiscaler", "install", "G:/Game"}, true, false},
        {{"optiscaler", "--vendor", "amd", "uninstall", "G:/Game"}, true, false},
        {{"--intel-delta", "2", "--no-check", "optiscaler", "install", "--on-wake", "G:/Game"}, true, false},
        {{"optiscaler", "install", "G:/Game", "--dry-run"}, true, false},
        {{"--verify-tdp", "optiscaler", "status", "G:/Game"}, false, false},
        {{"--no-check", "--no-check", "optiscaler", "install", "G:/Game"}, false, false},
        {{"optiscaler", "install", "G:/Game", "--game-exe"}, true, false},
        {{"optiscaler", "install", "G:/Game", "--backend", "--acknowledge-anticheat-risk"}, true, false},
        {{"optiscaler", "install", "G:/Game", "--ymcc-power-event=4"}, true, false},
        {{"optiscaler", "install", "G:/Game", "--game-exe", "--ymcc-power-event=4"}, true, false},
        {{"optiscaler", "uninstall", "G:/Game", "--backend", "fsr"}, true, false},
        {{"optiscaler", "install", "G:/Game", "--backend", "auto", "--backend", "xess"}, true, false},
        {{"optiscaler", "install", ""}, true, false},
        {{"optiscaler", "install"}, false, false},
        {{"set", "20"}, false, false},
        {{}, false, false},
    };
    std::size_t checks = 0;
    for (const auto& test : cases) {
        if (ymcc::optishell::legacyMutation(test.args) != test.legacyMutation ||
            ymcc::optishell::scopedMutation(test.args) != test.scopedMutation) {
            std::cerr << "route classification mismatch at case " << checks / 2 + 1 << '\n';
            return 1;
        }
        checks += 2;
    }
    std::cout << "PASS: " << checks / 2 << " cases, " << checks << " route checks\n";
}
