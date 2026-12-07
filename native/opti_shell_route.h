#pragma once

#include <algorithm>
#include <array>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ymcc::optishell {

inline constexpr std::array globalOptions{
    std::pair{"--dry-run", false}, std::pair{"--verify-tdp", false},
    std::pair{"--vendor", true}, std::pair{"--intel-delta", true},
    std::pair{"--no-check", false}, std::pair{"--on-wake", false}
};

inline bool iequal(std::string_view value, std::string_view lower) {
    return std::equal(value.begin(), value.end(), lower.begin(), lower.end(), [](char a, char b) {
        return ('A' <= a && a <= 'Z' ? a + ('a' - 'A') : a) == b;
    });
}

inline bool mutation(const std::vector<std::string>& args) {
    return args.size() >= 3 && iequal(args[0], "optiscaler") &&
        (iequal(args[1], "install") || iequal(args[1], "uninstall"));
}

inline bool legacyMutation(std::vector<std::string> args) {
    // Match the helper's first-occurrence global option removal, in CLI order.
    for (const auto& [option, takesValue] : globalOptions) {
        const auto found = std::find(args.begin(), args.end(), option);
        if (found != args.end()) {
            const auto count = takesValue && args.end() - found > 1 ? 2 : 1;
            args.erase(found, found + count);
        }
    }
    return mutation(args);
}

inline bool scopedMutation(const std::vector<std::string>& args) {
    if (!mutation(args) || args[2].empty() || args[2].starts_with("--")) return false;
    for (const auto& arg : args) {
        if (arg.starts_with("--ymcc-power-event=") ||
            std::any_of(globalOptions.begin(), globalOptions.end(), [&](const auto& opt){return arg == opt.first;}))
            return false;
    }
    const bool install = iequal(args[1], "install");
    bool backend = false, risk = false, exe = false;
    for (std::size_t i = 3; i < args.size(); ++i) {
        if (args[i] == "--backend" && install && !backend && i + 1 < args.size()) {
            const auto& value = args[++i];
            if (value != "auto" && value != "fsr" && value != "xess") return false;
            backend = true;
        } else if (args[i] == "--acknowledge-anticheat-risk" && install && !risk) {
            risk = true;
        } else if (args[i] == "--game-exe" && !exe && i + 1 < args.size()) {
            const auto& value = args[++i];
            if (value.empty() || value.starts_with("--")) return false;
            exe = true;
        } else {
            return false;
        }
    }
    return true;
}

} // namespace ymcc::optishell
