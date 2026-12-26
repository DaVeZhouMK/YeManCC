#pragma once
#include <array>
#include <cstdint>
#include <memory>
#include <string>
#include "json.hpp"

// No vendor types in main.cpp. Single-owner API: only the monitor thread calls
// Reader. ProcessTrace writes the PM consumer rings, never a UI or control object.
namespace ymcc::pm {
using U = std::uint64_t;
using Json = nlohmann::json;
struct Target {
    std::uint32_t pid{};
    U birth{}, hwnd{};
    bool operator==(const Target&) const = default;
    explicit operator bool() const { return pid && birth && hwnd; }
};
struct Result {
    Json hud=nullptr, control=nullptr, evidence=nullptr;
    const char* status="inactive";
    unsigned error=0;
    bool starting=false;
};
class Reader {
    struct Impl;
    std::unique_ptr<Impl> impl_;
    U retryAt_{};
    unsigned lastError_{};
public:
    Reader() noexcept;
    ~Reader();
    void reset() noexcept;
    bool active() const noexcept { return impl_!=nullptr; }
    void flushPending() noexcept;
    Result sample(Target game, Target output, const std::string& gameName, U nowMs,
        bool detailed, double knownCap, bool controlRequested, bool hudRequested) noexcept;
};
}
