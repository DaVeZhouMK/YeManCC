#pragma once
#include <algorithm>
#include <cstdint>
#include <functional>
#include <utility>

namespace ymcc::desktophud {
// An issued revision is a receipt ID, not the displayed template revision.
struct TemplateGesture {
    static constexpr std::uint64_t maxRevision = 9007199254740991ULL;
    std::uint64_t lastIssued = 0, pending = 0, confirming = 0, deadline = 0;
    bool targetB = false;
    std::function<void()> cue;

    void cancel() { pending = 0; cue = {}; }
    void withdraw() { cancel(); confirming = 0; }
    void reject(std::uint64_t proof) { if (proof == pending) cancel(); }

    std::uint64_t issue(bool toB, std::uint64_t source, std::uint64_t wall, std::uint64_t now) {
        if (confirming || (pending && now < deadline)) return 0;
        cancel();
        const auto floor = (std::max)(source, lastIssued);
        if (floor >= maxRevision || wall > maxRevision) return 0;
        pending = lastIssued = (std::max)(floor + 1, wall);
        deadline = now + 6000;
        targetB = toB;
        return pending;
    }

    std::function<void()> consume(std::uint64_t proof, std::uint64_t committed, bool selectedB, std::uint64_t now) {
        if (!pending || proof != pending || committed != pending || selectedB != targetB || now >= deadline) return {};
        pending = 0;
        if (cue) confirming = proof;
        return std::exchange(cue, {});
    }

    bool finish(std::uint64_t proof, std::uint64_t now) {
        if (!proof || confirming != proof) return false;
        confirming = 0;
        return now < deadline;
    }
};
}
