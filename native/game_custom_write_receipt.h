#pragma once

#include <array>
#include <cstdint>
#include <mutex>
#include <optional>

namespace ymcc::gameCustom {
class WriteReceipt {
public:
    enum class State { unknown, reserved, running, committed, failed, retired, superseded };
    struct Snapshot { std::uint64_t ticket; State state; std::uint64_t remainingMs; };
    using Scope = std::optional<std::array<std::uint64_t, 3>>;

    std::uint64_t reserve(std::uint64_t now, bool preserveReservation = false, const Scope& scope = {}) {
        std::lock_guard lock(gate_);
        if (state_ == State::running || (preserveReservation && state_ == State::reserved && now < deadline_) ||
            ticket_ == 9007199254740991ULL) return 0;
        state_ = State::reserved;
        scope_ = scope;
        deadline_ = now + 8000;
        return ++ticket_;
    }
    bool start(std::uint64_t ticket, std::uint64_t now, const Scope& scope = {}) {
        std::lock_guard lock(gate_);
        if (!ticket || ticket != ticket_ || state_ != State::reserved || scope_ != scope) return false;
        if (now >= deadline_) { state_ = State::retired; return false; }
        state_ = State::running;
        return true;
    }
    void finish(std::uint64_t ticket, bool committed) {
        std::lock_guard lock(gate_);
        if (ticket == ticket_ && state_ == State::running)
            state_ = committed ? State::committed : State::failed;
    }
    State settle(std::uint64_t ticket) {
        std::lock_guard lock(gate_);
        if (!ticket || ticket > ticket_) return State::unknown;
        if (ticket < ticket_) return State::superseded;
        // Under the same lock as start(): once retired, a delayed request
        // cannot reach the original atomic writer.
        if (state_ == State::reserved) state_ = State::retired;
        return state_;
    }
    Snapshot inspect(std::uint64_t now) { return inspect(now, {}, [] {}); }
    template<class Check>
    Snapshot inspect(std::uint64_t now, const Scope& current, Check check) {
        std::lock_guard lock(gate_);
        check();
        // A proven successor can retire an unstarted scoped write. An
        // unscoped caller cannot revoke somebody else's live reservation.
        if (state_ == State::reserved && (now >= deadline_ || (scope_ && current && scope_ != current)))
            state_ = State::retired;
        return {ticket_, state_, state_ == State::reserved ? deadline_ - now : 0};
    }
    static const char* name(State state) {
        switch (state) {
        case State::reserved: return "reserved";
        case State::running: return "running";
        case State::committed: return "committed";
        case State::failed: return "failed";
        case State::retired: return "retired";
        case State::superseded: return "superseded";
        default: return "unknown";
        }
    }
private:
    std::mutex gate_;
    std::uint64_t ticket_ = 0, deadline_ = 0;
    State state_ = State::unknown;
    Scope scope_;
};
}
