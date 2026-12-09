#pragma once
#include <windows.h>
#include <cstdint>

namespace ymcc::rtsslogon {
inline constexpr ULONG_PTR messageTag=0x594D524CU; // YMRL, fixed WM_COPYDATA payload
inline constexpr std::uint64_t maxAgeMs=15000;
inline constexpr std::uint64_t clockTolerance100ns=1000000; // clock sampling uncertainty; not a wake permit
struct Clock {
    std::uint64_t tickMs=0;
    std::uint64_t awake100ns=0;
};
struct Request {
    Clock submitted;
    std::uint32_t pid=0;
    std::uint32_t version=1;
};
static_assert(sizeof(Request)==24);
inline Clock sample() noexcept {
    Clock c;
    c.tickMs=GetTickCount64();
    if(!QueryUnbiasedInterruptTime(&c.awake100ns))return {};
    return c;
}
inline constexpr bool continuous(Clock start,Clock now) noexcept {
    if(!start.tickMs||!start.awake100ns||now.tickMs<start.tickMs||now.awake100ns<start.awake100ns)return false;
    const auto elapsed=now.tickMs-start.tickMs;
    if(elapsed>maxAgeMs)return false;
    const auto wall100ns=elapsed*10000;
    const auto awake=now.awake100ns-start.awake100ns;
    const auto difference=wall100ns>awake?wall100ns-awake:awake-wall100ns;
    // No power decision comes from these clocks. This only rejects delivery
    // that crossed a sleep interval before the existing owner could bind it.
    return difference<=clockTolerance100ns;
}
inline constexpr bool current(const Request& request,Clock now,std::uint64_t lastBoundaryMs) noexcept {
    return request.version==1&&request.pid&&lastBoundaryMs<request.submitted.tickMs&&continuous(request.submitted,now);
}
}
