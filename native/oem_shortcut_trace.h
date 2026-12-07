#pragma once
#include <array>
#include <atomic>
#include <cstdint>
#include <mutex>

namespace ymcc::oemShortcutTrace {
struct Edge {
    const char* source = nullptr;
    const char* result = nullptr;
    std::uint64_t tick = 0, ruleEpoch = 0, power = 0, generation = 0;
    std::uint64_t observedMask = 0, admittedMask = 0;
    unsigned vk = 0;
    bool up = false;
};

class Buffer {
public:
    static constexpr unsigned capacity = 64;
    using Ticket = std::uint64_t;
    struct Batch {
        std::array<Edge, capacity> edges{};
        unsigned count = 0, overflow = 0;
    };

    Ticket ticket() const noexcept {
        const auto epoch = epoch_.load(std::memory_order_acquire);
        return epoch & 1 ? epoch : 0;
    }

    void setGate(std::atomic<bool>& domainGate, bool enabled) {
        std::lock_guard lock(mutex_);
        const auto epoch = epoch_.load(std::memory_order_relaxed);
        if (static_cast<bool>(epoch & 1) != enabled) {
            count_ = overflow_ = 0;
            epoch_.store(epoch + 1, std::memory_order_release);
        }
        domainGate.store(enabled, std::memory_order_release);
    }

    void offer(Ticket ticket, const Edge& edge) noexcept {
        if (!ticket || ticket != epoch_.load(std::memory_order_acquire)) return;
        std::unique_lock lock(mutex_, std::try_to_lock);
        if (!lock.owns_lock() || ticket != epoch_.load(std::memory_order_relaxed)) return;
        if (count_ == capacity) { ++overflow_; return; }
        edges_[count_++] = edge;
    }

    template<class Sink>
    void drain(Sink&& sink) {
        // The caller serializes the sink with setting changes using the log gate owner.
        if (!ticket()) return;
        Batch batch;
        {
            std::lock_guard lock(mutex_);
            for (unsigned i = 0; i < count_; ++i) batch.edges[i] = edges_[i];
            batch.count = count_;
            batch.overflow = overflow_;
            count_ = overflow_ = 0;
        }
        if (batch.count || batch.overflow) sink(batch);
    }

private:
    std::atomic<Ticket> epoch_{0};
    std::mutex mutex_;
    std::array<Edge, capacity> edges_{};
    unsigned count_ = 0, overflow_ = 0;
};
} // namespace ymcc::oemShortcutTrace
