#pragma once
#include "json.hpp"
#include <atomic>
#include <cstdint>

namespace ymcc::rtss {
// Global, not an A/B template or boot appearance. Old installs keep their
// existing mute. Only an explicit opt-out with the display master OFF releases it.
struct OsdPolicy {
    bool master = true;
    bool blocked = true;
    bool operator==(const OsdPolicy&) const = default;
};
inline OsdPolicy osdPolicy(const nlohmann::json& rtss) {
    if (!rtss.is_object()) return {};
    const auto monitor = rtss.find("monitorOutput");
    const bool master = monitor == rtss.end() || !monitor->is_object() ||
        !monitor->contains("enabled") || (*monitor)["enabled"] != false;
    return {master, master || !rtss.contains("osdBlocked") || rtss["osdBlocked"] != false};
}
inline OsdPolicy documentOsdPolicy(const nlohmann::json& settings) {
    return settings.contains("rtss") ? osdPolicy(settings["rtss"]) : OsdPolicy{};
}
// Called on the merged document, never on a UI snapshot. A successful edge
// rearms the default once, including shortcut / Decky / visibility changes.
inline bool prepareOsdPolicy(const nlohmann::json& previous, nlohmann::json& next) {
    const auto before = documentOsdPolicy(previous), after = documentOsdPolicy(next);
    if ((after.master || before.master != after.master) && next.contains("rtss")) {
        auto& rtss = next["rtss"];
        if (rtss.contains("osdBlocked") && rtss["osdBlocked"] == false) rtss["osdBlocked"] = true;
    }
    return before != after;
}
// Invalidate a pending mute on release as well as on a newer master edge.
// No resident worker, file watch or polling from the monitoring data path.
inline std::atomic<std::uint64_t> osdPolicyEpoch{1};
}
