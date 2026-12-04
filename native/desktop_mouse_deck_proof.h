#pragma once
#include <atomic>
#include <cstdint>

namespace ymcc::desktopMouse {
enum class DeckState : std::uint64_t { Unknown, Clear, Owned };

// Low bits count in-flight writers; high bits change on both entry and exit.
// A receipt cannot survive an overlapping write, even if ownership returns
// to the same value. Only the single observation job publishes read results.
class DeckProof {
public:
    struct PowerStamp {
        std::uint64_t generation=0,suspend=0,notification=0;
        bool operator==(const PowerStamp&)const=default;
    };
private:
    static constexpr std::uint64_t VersionStep=1ull<<16;
    static constexpr std::uint64_t WriterMask=VersionStep-1;
    std::atomic<std::uint64_t> version_{VersionStep}, result_{0}, checkedAt_{0};
    std::atomic<std::uint64_t> publication_{0},checkedPower_{0},checkedSuspend_{0},checkedNotification_{0};
    static_assert(std::atomic<std::uint64_t>::is_always_lock_free);
    bool samePower(PowerStamp stamp)const noexcept {
        return stamp.generation&&checkedPower_.load()==stamp.generation&&
            checkedSuspend_.load()==stamp.suspend&&checkedNotification_.load()==stamp.notification;
    }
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
    bool publish(std::uint64_t token, DeckState state, std::uint64_t at, PowerStamp power) noexcept {
        if(!power.generation||!token||readToken()!=token)return false;
        const auto result=token|static_cast<std::uint64_t>(state);
        if(result_.load()==result&&samePower(power)){
            checkedAt_.store(at);
        }else{
            // One publisher; sequentially consistent payload and revision keep
            // a reader from accepting fields from two different receipts.
            const auto before=publication_.load();
            publication_.store(before+1);
            result_.store(result);
            checkedAt_.store(at);
            checkedNotification_.store(power.notification);
            checkedSuspend_.store(power.suspend);
            checkedPower_.store(power.generation);
            publication_.store(before+2);
        }
        return readToken()==token;
    }
    DeckState state(std::uint64_t now, PowerStamp power, std::uint64_t* clearToken=nullptr) const noexcept {
        if(clearToken)*clearToken=0;
        const auto publication=publication_.load();
        if((publication&1)||!samePower(power))return DeckState::Unknown;
        const auto at=checkedAt_.load();
        if(!at||now<at||now-at>=MaxAgeMs)return DeckState::Unknown;
        const auto result=result_.load();
        const auto token=readToken();
        if((result&~WriterMask)!=token||publication!=publication_.load())return DeckState::Unknown;
        const auto state=static_cast<DeckState>(result&WriterMask);
        if(clearToken&&state==DeckState::Clear)*clearToken=token;
        return state;
    }
};
}
