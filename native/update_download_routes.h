#pragma once

#include <atomic>
#include <cstdint>
#include <future>
#include <string>
#include <string_view>

namespace ymcc::update_download {
enum class Route : int { github, cdn, v6 };
inline constexpr std::string_view manifestUrl = "https://raw.githubusercontent.com/DaVeZhouMK/YeManCC/main/version.json";
inline constexpr std::string_view manifestApiUrl = "https://api.github.com/repos/DaVeZhouMK/YeManCC/contents/version.json?ref=main";
inline constexpr uint64_t manifestPrimaryMs = 7000;
inline constexpr uint64_t probeBytes = 128 * 1024, probeMs = 5000, idleMs = 30000;
inline constexpr uint64_t mirrorProgressBytes = 16 * 1024, mirrorProgressMs = 30000;
inline std::string packageUrl(const std::string& version) {
    return "https://github.com/DaVeZhouMK/YeManCC/releases/download/v" + version + "/YeManCC.zip";
}
inline std::string routeUrl(Route route, const std::string& official) {
    switch (route) {
    case Route::cdn: return "https://cdn.gh-proxy.org/" + official;
    case Route::v6: return "https://v6.gh-proxy.org/" + official;
    default: return official;
    }
}
inline bool githubAssetRedirect(std::string_view url) {
    return url.starts_with("https://release-assets.githubusercontent.com/") &&
        url.find_first_of("\\\r\n\t #") == std::string_view::npos;
}
struct RouteRequest {
    Route route = Route::github;
    bool probe = false;
    bool redirected = false;
    uint64_t firstByteDeadline = 0;
    uint64_t resumeTotal = 0;
};

// Only probes run together, consuming at most one bounded sample per node.
// Both workers must return before any caller can start writing a package.
template<class Probe, class Stop>
Route selectRoute(const Probe& probe, const Stop& stop) {
    std::atomic<Route> winner{Route::github};
    auto run = [&](Route route) noexcept {
        try {
            const auto ended = [&] { return stop() || winner.load() != Route::github; };
            if (!ended() && probe(route, ended) && !ended()) {
                auto empty = Route::github;
                winner.compare_exchange_strong(empty, route);
            }
        } catch (...) {} // A failed probe cannot block the official route.
    };
    try {
        auto second = std::async(std::launch::async, run, Route::v6);
        run(Route::cdn);
        second.get();
    } catch (...) { return Route::github; }
    return stop() ? Route::github : winner.load();
}
} // namespace ymcc::update_download
