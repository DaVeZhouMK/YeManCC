#pragma once
#include <atomic>
#include <cstdint>

namespace ymcc::desktopMouse {
enum class DeckState : std::uint64_t { Unknown, Clear, Owned };

// Low bits count in-flight writers; high bits change on both entry and exit.
// A receipt cannot survive an overlapping write, even if ownership returns
// to the same value. Only the single observation job publishes read results.
class DeckProof {
    static constexpr std::uint64_t VersionStep=1ull<<16;
    static constexpr std::uint64_t WriterMask=VersionStep-1;
    std::atomic<std::uint64_t> version_{VersionStep}, result_{0}, checkedAt_{0};
    static_assert(std::atomic<std::uint64_t>::is_always_lock_free);
public:
    static constexpr std::uint64_t MaxAgeMs=3000;
    class Change {
        DeckProof* proof_=nullptr;
    public:
        Change()=default;
        Change(DeckProof& proof,bool changed) noexcept {if(changed)begin(proof);}
        Change(const Change&)=delete;
        Change& operator=(const Change&)=delete;
        void begin(DeckProof& proof) noexcept {
            if(proof_)return;
            proof_=&proof;
            proof.version_.fetch_add(VersionStep+1);
        }
        ~Change(){if(proof_)proof_->version_.fetch_add(VersionStep-1);}
    };
    std::uint64_t readToken() const noexcept {
        const auto version=version_.load();
        return (version&WriterMask)?0:version;
    }
    bool publish(std::uint64_t token, DeckState state, std::uint64_t at) noexcept {
        if(!token||readToken()!=token)return false;
        result_.store(token|static_cast<std::uint64_t>(state));
        checkedAt_.store(at);
        return readToken()==token;
    }
    DeckState state(std::uint64_t now) const noexcept {
        const auto at=checkedAt_.load();
        if(!at||now<at||now-at>=MaxAgeMs)return DeckState::Unknown;
        const auto result=result_.load();
        return (result&~WriterMask)==readToken()?static_cast<DeckState>(result&WriterMask):DeckState::Unknown;
    }
};
}
