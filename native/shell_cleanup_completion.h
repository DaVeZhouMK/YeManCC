#pragma once
#include <algorithm>
#include <array>
#include <charconv>
#include <cstdint>
#include <mutex>
#include <string>
#include <string_view>
#include <vector>

namespace ymcc::shellcleanup {
inline bool validKey(std::string_view key) {
    if (key.size() != 36) return false;
    for (std::size_t i = 0; i < key.size(); ++i) {
        const char c = key[i];
        if (i == 8 || i == 13 || i == 18 || i == 23) {
            if (c != '-') return false;
        } else if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
    }
    return true;
}

struct Receipt {
    std::string key;
    std::uint32_t pid = 0;
    std::string processCreated;
    std::string path;

    bool valid() const {
        if (!validKey(key) || !pid || processCreated.empty() || processCreated.front() == '0' ||
            path.empty() || path.size() > 131072 || path.find('\0') != std::string::npos) return false;
        std::uint64_t birth = 0;
        const auto end = processCreated.data() + processCreated.size();
        const auto parsed = std::from_chars(processCreated.data(), end, birth);
        return parsed.ec == std::errc{} && parsed.ptr == end && birth != 0;
    }

    bool operator==(const Receipt&) const = default;
};

enum class Stage { Missing, Reserved, Running, NotDispatched, Unconfirmed, Completed };

class Completions {
    struct Entry { Receipt receipt; Stage stage = Stage::Missing; bool observed = false; };
    std::mutex mutex_;
    std::array<Entry, 32> entries_{};
    std::size_t next_ = 0;

    auto find(const Receipt& receipt) {
        return std::find_if(entries_.begin(), entries_.end(), [&](const Entry& entry) { return entry.receipt == receipt; });
    }

public:
    bool reserve(const Receipt& receipt, bool observed = false) {
        if (!receipt.valid()) return false;
        std::lock_guard guard(mutex_);
        if (std::any_of(entries_.begin(), entries_.end(), [&](const Entry& entry) { return entry.receipt.key == receipt.key; })) return false;
        for (std::size_t offset = 0; offset < entries_.size(); ++offset) {
            const auto index = (next_ + offset) % entries_.size();
            auto& entry = entries_[index];
            if (entry.stage == Stage::Reserved || entry.stage == Stage::Running) continue;
            entry = {receipt, Stage::Reserved, observed};
            next_ = (index + 1) % entries_.size();
            return true;
        }
        return false;
    }

    Stage stage(const Receipt& receipt) {
        if (!receipt.valid()) return Stage::Missing;
        std::lock_guard guard(mutex_);
        const auto entry = find(receipt);
        return entry == entries_.end() ? Stage::Missing : entry->stage;
    }

    bool completed(const Receipt& receipt) { return stage(receipt) == Stage::Completed; }

    std::vector<std::pair<Receipt, Stage>> pendingObserved() {
        std::lock_guard guard(mutex_);
        std::vector<std::pair<Receipt, Stage>> result;
        for (const auto& entry : entries_) {
            if (entry.observed && (entry.stage == Stage::Reserved || entry.stage == Stage::Running ||
                    entry.stage == Stage::Unconfirmed)) result.emplace_back(entry.receipt, entry.stage);
        }
        return result;
    }

    void dispatched(const Receipt& receipt) {
        std::lock_guard guard(mutex_);
        const auto entry = find(receipt);
        if (entry != entries_.end() && entry->stage == Stage::Reserved) entry->stage = Stage::Running;
    }

    bool complete(const Receipt& receipt) {
        std::lock_guard guard(mutex_);
        const auto entry = find(receipt);
        if (entry == entries_.end() || entry->stage != Stage::Running) return false;
        entry->stage = Stage::Completed;
        return true;
    }

    bool release(const Receipt& receipt) {
        std::lock_guard guard(mutex_);
        const auto entry = find(receipt);
        if (entry == entries_.end()) return false;
        if (entry->stage == Stage::Reserved) {
            entry->stage = Stage::NotDispatched;
            return entry->observed;
        }
        else if (entry->stage == Stage::Running) entry->stage = Stage::Unconfirmed;
        return false;
    }
};

struct DispatchRecord {
    Completions& owner;
    const Receipt* receipt = nullptr;
    void (*notice)() noexcept;
    explicit DispatchRecord(Completions& registry, void (*notify)() noexcept = nullptr) : owner(registry), notice(notify) {}
    DispatchRecord(const DispatchRecord&) = delete;
    DispatchRecord& operator=(const DispatchRecord&) = delete;
    ~DispatchRecord() { if (receipt && owner.release(*receipt) && notice) notice(); }
    bool reserve(const Receipt& target, bool observed = false) {
        if (receipt || !owner.reserve(target, observed)) return false;
        receipt = &target;
        return true;
    }
    void dispatched() { if (receipt) owner.dispatched(*receipt); }
    bool complete() {
        if (!receipt || !owner.complete(*receipt)) return false;
        receipt = nullptr;
        if (notice) notice();
        return true;
    }
};
}
