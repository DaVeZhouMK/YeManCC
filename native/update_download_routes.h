#pragma once

#include <atomic>
#include <cstdint>
#include <future>
#include <chrono>
#include <functional>
#include <string>
#include <string_view>

namespace ymcc::update_download {
enum class Route : int { github, cdn, v6, backup };
inline constexpr std::string_view manifestUrl = "https://raw.githubusercontent.com/DaVeZhouMK/YeManCC/main/version.json";
inline constexpr std::string_view manifestApiUrl = "https://api.github.com/repos/DaVeZhouMK/YeManCC/contents/version.json?ref=main";
inline constexpr uint64_t manifestPrimaryMs = 4500, manifestBackupMs = 6500, manifestLastMs = 9000;
inline constexpr uint64_t firstPackageByteMs = 12000;
inline constexpr uint64_t probeBytes = 128 * 1024, probeMs = 5000, idleMs = 30000;
inline constexpr uint64_t mirrorProgressBytes = 16 * 1024, mirrorProgressMs = 30000;
// AsyncRequest exposes both synchronous and callback failures with this
// fixed format. Accept only the WinHTTP range, never a status, a partial
// match or an application cancellation code from untrusted response text.
inline constexpr uint32_t reportedWinHttpError(std::string_view reason) noexcept {
    constexpr std::string_view prefix="HTTP request failed (WinHTTP ";
    if (!reason.starts_with(prefix)) return 0;
    reason.remove_prefix(prefix.size());
    if (reason.size()<5 || !reason.starts_with("12")) return 0;
    const auto suffix=reason.substr(5);
    if (suffix!=", phase=send)" && suffix!=", phase=headers)" && suffix!=", phase=body)") return 0;
    uint32_t code=0;
    for (const auto ch:reason.substr(0,5)) {
        if (ch<'0' || ch>'9') return 0;
        code=code*10+(ch-'0');
    }
    return code>=12001 && code<=12199 ? code : 0;
}
inline std::string packageUrl(const std::string& version) {
    return "https://github.com/DaVeZhouMK/YeManCC/releases/download/v" + version + "/YeManCC.zip";
}
inline std::string routeUrl(Route route, const std::string& official) {
    switch (route) {
    case Route::cdn: return "https://cdn.gh-proxy.org/" + official;
    case Route::v6: return "https://v6.gh-proxy.org/" + official;
    case Route::backup: return "https://gh-proxy.org/" + official;
    default: return official;
    }
}
inline bool githubAssetRedirect(std::string_view url) {
    return url.starts_with("https://release-assets.githubusercontent.com/") &&
        url.find_first_of("\\\r\n\t #") == std::string_view::npos;
}
inline constexpr uint64_t slowMs = 15000, slowBps = 200 * 1024, cooldownMs = 60000;
inline constexpr uint64_t raceMs = 12000, raceLimit = 12, lateCooldownMs = 180000;
inline constexpr uint64_t raceBytes = probeBytes * 2;
inline constexpr uint64_t severeBps = 80 * 1024, fastRetryMs = 15000;
inline uint64_t raceDelay(uint64_t attempts, uint64_t bps) {
    // Finish the initial three-node sweep promptly on severely degraded links.
    // The total probe budget and all later backoff intervals stay bounded.
    if (attempts < 3 && bps < severeBps) return fastRetryMs;
    return attempts < 4 ? cooldownMs : lateCooldownMs;
}
inline Route challenger(Route current, uint64_t round) {
    round %= 3;
    if (current == Route::backup) return round == 0 ? Route::cdn : round == 1 ? Route::v6 : Route::backup;
    if (round == 2) return Route::backup;
    if (round == 1) return current == Route::github ? Route::v6 : current;
    return current == Route::cdn ? Route::v6 : Route::cdn;
}
struct SlowWindow {
    uint64_t start, offset;
    uint64_t sample(uint64_t now, uint64_t received) {
        if (now - start < slowMs) return 0;
        const auto rate = (received - offset) * 1000 / (now - start);
        start = now;
        offset = received;
        return rate < slowBps ? (rate ? rate : 1) : 0;
    }
};
inline bool winsRace(uint64_t previousBps, uint64_t elapsed, uint64_t liveBytes, uint64_t secondHalfMs) {
    return elapsed <= raceMs && raceBytes * 2 > liveBytes * 3 &&
        raceBytes * 2000 > previousBps * 3 * elapsed &&
        probeBytes * 2000 > previousBps * 3 * secondHalfMs;
}
// One bounded in-memory range races the active stream. Only the owner writes.
struct RangeRace {
    std::atomic<bool> stop{false};
    uint64_t start = 0, offset = 0, rate = 0, secondHalfMs = 0;
    Route node = Route::github;
    std::future<std::string> worker;
    ~RangeRace() { stop.store(true); } // future joins before stop is destroyed
    std::string poll(uint64_t now, uint64_t received) {
        if (!worker.valid()) return {};
        if (received - offset >= raceBytes) stop.store(true);
        if (worker.wait_for(std::chrono::milliseconds(0)) != std::future_status::ready) return {};
        try {
            auto data = worker.get();
            if (data.size() == raceBytes && winsRace(rate, now - start, received - offset, secondHalfMs))
                return data.substr(static_cast<size_t>(received - offset));
        } catch (...) {} // A failed challenger leaves the current stream intact.
        return {};
    }
};
struct RouteRequest {
    Route route = Route::github;
    bool probe = false;
    bool redirected = false;
    uint64_t firstByteDeadline = 0;
    uint64_t resumeTotal = 0;
    std::string* sample = nullptr;
    std::function<std::string(uint64_t,uint64_t,uint64_t,const std::string&)> challenge{};
    bool strictResume = false;
    bool systemDefaultProxy = false; // transport hint only, never package authority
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
