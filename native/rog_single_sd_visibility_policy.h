#pragma once
#include <cstddef>
#include <string>
#include <vector>

namespace ymcc::rogSingleSdVisibility {
struct Facts {
    bool sourceFeature = false, rogFamily = false, virtualEnabled = false;
    bool matchedOutput = false, exiting = false, sourceResolved = false;
    bool sourceVirtual = false, visibilityKnown = false, inverseOff = false;
    std::size_t sourceCount = 0;
    unsigned vendor = 0, product = 0, usagePage = 0, usage = 0;
    std::string instance, root, interfacePath;
};
inline std::string upper(std::string value) {
    for (auto& c : value) if (c >= 'a' && c <= 'z') c = static_cast<char>(c - 'a' + 'A');
    return value;
}
inline bool component(const std::string& value) {
    return !value.empty() && value.find('\0') == std::string::npos &&
        value.find('\\') == std::string::npos && value.find('#') == std::string::npos &&
        value.find('/') == std::string::npos;
}
inline bool instancePath(const std::string& value, const char* prefix) {
    const auto normalized = upper(value);
    const std::string expected = prefix;
    return normalized.compare(0, expected.size(), expected) == 0 &&
        component(normalized.substr(expected.size()));
}
inline bool interfaceMatchesInstance(const std::string& path, const std::string& instance) {
    const auto value = upper(path);
    if (value.find('\0') != std::string::npos || value.compare(0, 4, "\\\\?\\") != 0) return false;
    const auto first = value.find('#', 4);
    if (first == std::string::npos) return false;
    const auto second = value.find('#', first + 1);
    if (second == std::string::npos) return false;
    const auto third = value.find('#', second + 1);
    if (third == std::string::npos || value.find('#', third + 1) != std::string::npos) return false;
    if (value.substr(third + 1) != "{4D1E55B2-F16F-11CF-88CB-001111000030}") return false;
    const auto derived = value.substr(4, first - 4) + "\\" +
        value.substr(first + 1, second - first - 1) + "\\" +
        value.substr(second + 1, third - second - 1);
    return derived == upper(instance);
}
inline bool selectedHidOnly(const Facts& f, const std::vector<std::string>& original) {
    if (!f.sourceFeature || !f.rogFamily || !f.virtualEnabled || !f.matchedOutput || f.exiting ||
        !f.sourceResolved || f.sourceVirtual || !f.visibilityKnown || !f.inverseOff ||
        f.sourceCount != 1 || f.vendor != 0x0b05 || f.product != 0x1b4c ||
        f.usagePage != 1 || f.usage != 5 || original.size() != 2) return false;
    if (!instancePath(f.instance, "HID\\VID_0B05&PID_1B4C&MI_05&IG_00\\") ||
        !instancePath(f.root, "USB\\VID_0B05&PID_1B4C\\") ||
        !interfaceMatchesInstance(f.interfacePath, f.instance)) return false;
    bool hasInstance = false, hasRoot = false;
    for (const auto& path : original) {
        if (upper(path) == upper(f.instance)) hasInstance = true;
        if (upper(path) == upper(f.root)) hasRoot = true;
    }
    return hasInstance && hasRoot;
}
inline std::vector<std::string> targets(const Facts& facts, const std::vector<std::string>& original) {
    return selectedHidOnly(facts, original) ? std::vector<std::string>{facts.instance} : original;
}
} // namespace ymcc::rogSingleSdVisibility