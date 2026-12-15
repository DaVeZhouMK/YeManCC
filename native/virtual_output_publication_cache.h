#pragma once
#include <cstdint>
#include <limits>

namespace ymcc::virtualOutputPublication {
// Owned by the gamepad display publisher under its existing read lock.
// Zero means the JSON can change, or the counter is exhausted.
class SnapshotVersion {
public:
    explicit SnapshotVersion(std::uint64_t sequence = 0) noexcept : sequence_(sequence) {}
    void invalidate() noexcept { current_ = 0; }
    void publish() noexcept {
        current_ = sequence_ == (std::numeric_limits<std::uint64_t>::max)() ? 0 : ++sequence_;
    }
    std::uint64_t value() const noexcept { return current_; }
private:
    std::uint64_t sequence_;
    std::uint64_t current_ = 0;
};

class PublishedCache {
public:
    template<class Compare>
    bool equivalent(std::uint64_t source, Compare compare) {
        if (source && compared_ == source) return equivalent_;
        const bool result = compare();
        compared_ = source;
        equivalent_ = result;
        return result;
    }

    template<class Assign>
    void assign(std::uint64_t source, Assign copy) {
        if (source && copied_ == source) return;
        // Clear identities before copying so a failed assignment cannot certify a copy.
        compared_ = 0;
        copied_ = 0;
        copy();
        copied_ = source;
    }
private:
    std::uint64_t compared_ = 0;
    std::uint64_t copied_ = 0;
    bool equivalent_ = false;
};
} // namespace ymcc::virtualOutputPublication
