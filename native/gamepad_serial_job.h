#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <functional>

namespace ymcc::gamepad_serial {
struct Job {
    std::function<void()> run;
    std::uint64_t mouseShortcutAttempt = 0;
};

template<std::size_t QueueLimit>
class DiscardedMouseShortcuts {
    struct Receipt { std::uint64_t attempt, tick; };
    std::array<Receipt, QueueLimit> receipts;
    std::size_t count = 0;
public:
    // Both queue admission and this batch use the same limit. Once shutdown
    // starts, no new job can enter the queue between repeated clears.
    template<class Clock>
    void clear(std::deque<Job>& queue, Clock now) noexcept {
        for (const auto& job : queue) {
            if (job.mouseShortcutAttempt && count < receipts.size())
                receipts[count++] = {job.mouseShortcutAttempt, now()};
        }
        queue.clear();
    }

    template<class Emit>
    void report(Emit emit) noexcept {
        for (std::size_t i = 0; i < count; ++i)
            emit(receipts[i].attempt, receipts[i].tick);
        count = 0;
    }
};
}
