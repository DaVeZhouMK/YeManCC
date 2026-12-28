#pragma once
#include <windows.h>
#include "process_inventory.h"
#include <winternl.h>
#include <algorithm>
#include <atomic>
#include <clocale>
#include <string>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <string_view>
#include <vector>

// A fresh process snapshot for the game scanner. Memory here is a shortlist
// hint; all admitted candidates still go through the live one-PID validator.
// The snapshot wrapper holds no process handles. Discovery below retains only
// hints for 5 seconds, with per-candidate live identity validation, a shared
// read-rate limit and an advancing background cursor; it adds no timer/thread.
namespace ymcc::gameInventory {
inline constexpr ULONGLONG topologyIntervalMs = 5000;
namespace fallbackEvidence {
enum class FailureStage { None, Open, Memory, Times, Birth, Name, Wait };
struct Failure {
    FailureStage stage{};
    DWORD code{}, pid{};
    ULONG64 sequence{};
};
template<class Json>
void appendFailureEvidence(Json& record, const Failure& failure) {
    if (failure.stage == FailureStage::None && !failure.code && !failure.pid && !failure.sequence) {
        record["firstFailureDefaultsV1"] = 1;
    } else {
        record["firstFailureStage"] = static_cast<unsigned>(failure.stage);
        record["firstFailureCode"] = failure.code;
        record["firstFailurePid"] = failure.pid;
        record["firstFailureSequence"] = std::to_string(failure.sequence);
    }
}
struct Timing {
    LONGLONG qpc{};
    ULONG64 cycles{};
    bool valid{};
};
inline Timing readTiming() noexcept {
    ymcc::processInventory::detail::LastErrorScope restore;
    LARGE_INTEGER qpc{};
    Timing timing;
    timing.valid = QueryPerformanceCounter(&qpc) &&
        QueryThreadCycleTime(GetCurrentThread(), &timing.cycles);
    timing.qpc = qpc.QuadPart;
    return timing;
}
struct Row {
    Failure failure{};
    Timing begin{}, end{};
    unsigned reasonMask{};
    bool mandatory{}, basicValid{}, foreground{}, selective{}, topologyChanged{}, workingSetDue{}, available{};
};
constexpr unsigned flagsV1(const Row& row) noexcept {
    return (row.mandatory ? 1u : 0u) | (row.basicValid ? 2u : 0u) | (row.foreground ? 4u : 0u) |
        (row.selective ? 8u : 0u) | (row.topologyChanged ? 16u : 0u) | (row.workingSetDue ? 32u : 0u) |
        (row.available ? 64u : 0u);
}
struct Capture {
    Row rows[2]{};
    unsigned count{}, dropped{};
    Failure* pendingFailure{};
};
inline thread_local Capture* current = nullptr;
struct Scope {
    Capture* previous;
    explicit Scope(Capture* capture) noexcept : previous(current) { current = capture; }
    ~Scope() { current = previous; }
    Scope(const Scope&) = delete;
    Scope& operator=(const Scope&) = delete;
};
// Limit the failure destination to the reader that owns this refresh.
// Nested work must restore the outer destination, including on exceptions.
struct FailureScope {
    Capture* capture;
    Failure* previous;
    FailureScope(Capture* owner, Failure& failure) noexcept
        : capture(owner), previous(owner ? owner->pendingFailure : nullptr) {
        if (capture) capture->pendingFailure = &failure;
    }
    ~FailureScope() { if (capture) capture->pendingFailure = previous; }
    FailureScope(const FailureScope&) = delete;
};
inline void fail(FailureStage stage, DWORD code, DWORD pid = 0, ULONG64 sequence = 0) noexcept {
    if (current && current->pendingFailure && current->pendingFailure->stage == FailureStage::None)
        *current->pendingFailure = {stage, code, pid, sequence};
}
} // namespace fallbackEvidence
using Query = NTSTATUS (NTAPI*)(SYSTEM_INFORMATION_CLASS, PVOID, ULONG, PULONG);
using Entry = ymcc::processInventory::DetailView;

inline Query resolveQuery() noexcept {
    return ymcc::processInventory::resolveQuery();
}

// Pure compatibility entry: parsing itself performs no discovery or OS query.
inline bool parse(const void* data, std::size_t bytes, std::vector<Entry>& rows) {
    return ymcc::processInventory::parseDetails(data, bytes, rows);
}

// The owner alone owns the OS buffer and executes class5. Keep its immutable
// rows alive for the scan rather than building another vector of row views.
class Snapshot {
    static bool& inUse() { static thread_local bool value = false; return value; }
    bool ownsLease_ = false;
    bool valid_ = false;
    std::shared_ptr<const ymcc::processInventory::DetailSnapshot> snapshot_;
public:
    explicit Snapshot(Query query = resolveQuery()) noexcept {
        ymcc::processInventory::detail::LastErrorScope restore;
        if (!query || inUse()) return;
        inUse() = true; ownsLease_ = true;
        try {
            snapshot_ = ymcc::processInventory::readDetails(query,
                ymcc::processInventory::currentTime, 0);
            if (!snapshot_ || snapshot_->status != ymcc::processInventory::Status::Complete) return;
            valid_ = true;
        } catch (...) { valid_ = false; snapshot_.reset(); }
    }
    ~Snapshot() { if (ownsLease_) inUse() = false; }
    Snapshot(const Snapshot&) = delete;
    Snapshot& operator=(const Snapshot&) = delete;
    bool valid() const noexcept { return valid_; }
    const std::vector<ymcc::processInventory::DetailEntry>& entries() const noexcept {
        static const std::vector<ymcc::processInventory::DetailEntry> empty;
        return valid_ ? snapshot_->rows : empty;
    }
    auto detailReceipt() const noexcept { return snapshot_; }
    bool creationTimesVerified() const noexcept {
        return valid_ && snapshot_ && snapshot_->creationTimesVerified;
    }
};

// Class 252 omits thread/timing/working-set collection. Its sequence is only
// a topology hint, never an admission/lease substitute for a live handle.
struct BasicEntry { DWORD pid = 0; std::wstring_view name; ULONG64 sequence = 0; DWORD parentPid = 0; };
inline bool parseBasic(const void* data, std::size_t bytes, std::vector<BasicEntry>& rows) {
    rows.clear();
    if (!data || bytes < sizeof(SYSTEM_BASICPROCESS_INFORMATION)) return false;
    const auto base = reinterpret_cast<std::uintptr_t>(data);
    if (bytes > (std::numeric_limits<std::uintptr_t>::max)() - base) return false;
    std::size_t offset = 0;
    for (;;) {
        if (bytes - offset < sizeof(SYSTEM_BASICPROCESS_INFORMATION)) { rows.clear(); return false; }
        SYSTEM_BASICPROCESS_INFORMATION record{};
        std::memcpy(&record, static_cast<const unsigned char*>(data) + offset, sizeof(record));
        const std::size_t extent = record.NextEntryOffset ? record.NextEntryOffset : bytes - offset;
        if (extent < sizeof(record) || extent > bytes - offset ||
            (record.NextEntryOffset && extent % alignof(SYSTEM_BASICPROCESS_INFORMATION))) {
            rows.clear(); return false;
        }
        const auto pid = reinterpret_cast<std::uintptr_t>(record.UniqueProcessId);
        const auto parentPid = reinterpret_cast<std::uintptr_t>(record.InheritedFromUniqueProcessId);
        const auto name = reinterpret_cast<std::uintptr_t>(record.ImageName.Buffer);
        const auto length = static_cast<std::size_t>(record.ImageName.Length);
        const auto capacity = static_cast<std::size_t>(record.ImageName.MaximumLength);
        const auto low = base + offset + sizeof(record), high = base + offset + extent;
        if (pid > (std::numeric_limits<DWORD>::max)() || parentPid > (std::numeric_limits<DWORD>::max)() || length % sizeof(wchar_t) ||
            capacity % sizeof(wchar_t) || length > capacity ||
            (name && (name < low || name > high || capacity > high - name || name % alignof(wchar_t))) ||
            (!name && (length || capacity))) {
            rows.clear(); return false;
        }
        rows.push_back({static_cast<DWORD>(pid), name ? std::wstring_view(record.ImageName.Buffer,
            length / sizeof(wchar_t)) : std::wstring_view{}, record.SequenceNumber, static_cast<DWORD>(parentPid)});
        if (!record.NextEntryOffset) return true;
        offset += extent;
    }
}
// The one-shot wrapper only consumes the native owner. Its per-thread lease
// protects existing string_view consumers across reentrant fallback requests.
class BasicSnapshot {
    struct Storage {
        std::shared_ptr<const ymcc::processInventory::Snapshot> snapshot;
        std::vector<BasicEntry> rows;
        std::vector<ymcc::processInventory::ParentEntry> parents;
        bool inUse = false;
    };
    static Storage& storage() { static thread_local Storage value; return value; }
    Storage* owned_ = nullptr;
    bool valid_ = false;
public:
    enum class Projection { CompatibilityRows, TopologyOnly };
    explicit BasicSnapshot(Query query = resolveQuery(), Projection projection = Projection::CompatibilityRows) noexcept {
        auto& scratch = storage();
        if (!query || scratch.inUse) return;
        owned_ = &scratch; scratch.inUse = true;
        try {
            scratch.rows.clear();
            if (projection == Projection::TopologyOnly) {
                scratch.snapshot.reset();
                valid_ = ymcc::processInventory::owner().readFreshParents(query, scratch.parents);
                return;
            }
            scratch.snapshot = ymcc::processInventory::read(query,
                ymcc::processInventory::currentTime, 0, false);
            if (!scratch.snapshot || scratch.snapshot->basicStatus != ymcc::processInventory::Status::Complete) return;
            scratch.rows.reserve(scratch.snapshot->rows.size());
            for (const auto& row : scratch.snapshot->rows)
                scratch.rows.push_back({row.pid, row.name, row.sequence, row.parentPid});
            valid_ = true;
        } catch (...) { valid_ = false; scratch.rows.clear(); scratch.snapshot.reset(); }
    }
    ~BasicSnapshot() { if (owned_) owned_->inUse = false; }
    BasicSnapshot(const BasicSnapshot&) = delete;
    BasicSnapshot& operator=(const BasicSnapshot&) = delete;
    bool valid() const noexcept { return valid_; }
    const std::vector<BasicEntry>& entries() const noexcept { return owned_->rows; }
    // Borrowed only while this lease is alive. No per-row name views are needed.
    const std::vector<ymcc::processInventory::ParentEntry>* topology() const noexcept {
        return valid_ && !owned_->snapshot ? &owned_->parents : nullptr;
    }
};

// Recurring game discovery consumes the native owner's immutable Basic rows
// directly. One-shot Steam listeners above always request fresh0.
inline auto readSharedBasicSnapshot(ULONGLONG maxAge = 250) {
    return ymcc::processInventory::read(ymcc::processInventory::resolveQuery(),
        ymcc::processInventory::currentTime, maxAge, false);
}

// These state objects are accessed under the existing g_gameValveMx. The
// atomic is only an invalidation ticket published by explicit IPC requests.
inline std::atomic<unsigned long long> invalidation{1};
inline thread_local unsigned manualDepth = 0;
inline void invalidate() noexcept { invalidation.fetch_add(1, std::memory_order_release); ymcc::processInventory::invalidate(); }
static inline bool invalidateIfCurrent(unsigned long long ticket) noexcept {
    if(ticket==(std::numeric_limits<unsigned long long>::max)()||
       !invalidation.compare_exchange_strong(ticket,ticket+1,std::memory_order_acq_rel))return false;
    ymcc::processInventory::invalidate();
    return true;
}
class ManualScope {
    bool active_;
public:
    explicit ManualScope(bool active) noexcept : active_(active) { if (active_) ++manualDepth; }
    ~ManualScope() { if (active_) --manualDepth; }
};
inline bool foreground(HWND window) noexcept {
    if (!window || !IsWindowVisible(window) || IsIconic(window)) return false;
    const HWND active = GetForegroundWindow();
    if (!active) return false;
    if (active == window) return true;
    const HWND owner = GetAncestor(window, GA_ROOTOWNER);
    return owner && GetAncestor(active, GA_ROOTOWNER) == owner;
}
struct RuleKey {
    std::vector<std::wstring> excludes, whitelist, configured;
    bool operator==(const RuleKey&) const = default;
};
// One synchronous discovery borrows immutable rule vectors. Only Boolean
// membership is indexed; callers that need the first matching rule stay ordered.
class BatchRuleMatcher {
    const std::vector<std::wstring>& rules_;
    std::vector<std::size_t> links_;
    unsigned misses_ = 0;

    std::size_t bucket(std::wstring_view name) const noexcept {
        return std::hash<std::wstring_view>{}(name) % rules_.size();
    }
    void prepare() noexcept {
        const auto n = rules_.size();
        // n exact buckets and a shared pattern bucket, followed by one link per
        // rule. n is the end marker. Reverse insertion keeps each chain ordered.
        try { links_.assign(2 * n + 1, n); }
        catch (...) { links_.clear(); return; } // Retain the original linear scan.
        for (auto i = n; i-- > 0;) {
            const auto& rule = rules_[i];
            const bool special = (!rule.empty() && rule.front() == L'@') ||
                rule.find_first_of(L"*?") != std::wstring::npos;
            auto& head = links_[special ? n : bucket(rule)];
            links_[n + 1 + i] = head;
            head = i;
        }
    }
public:
    explicit BatchRuleMatcher(const std::vector<std::wstring>& rules) noexcept : rules_(rules) {}
    template<class Match>
    bool contains(const std::wstring& name, Match match,
                  std::size_t remaining = (std::numeric_limits<std::size_t>::max)()) {
        const auto n = rules_.size();
        if (links_.empty()) {
            if (std::any_of(rules_.begin(), rules_.end(), [&](const auto& rule) { return match(name, rule); })) return true;
            // Topology calls have no remaining-row hint. Shortlists can also
            // avoid building at the tail of a scan. Never retry a failed build.
            if (n >= 32 && remaining >= 16 && ++misses_ == 8) prepare();
            return false;
        }
        for (auto i = links_[bucket(name)]; i != n; i = links_[n + 1 + i])
            if (name == rules_[i]) return true;
        for (auto i = links_[n]; i != n; i = links_[n + 1 + i])
            if (match(name, rules_[i])) return true;
        return false;
    }
};
// Negative hint only. Normalization strips directories and optionally four
// extension characters; towlower maps one code unit to one code unit.
class ConfiguredLengths {
    std::uint64_t mask_ = 0;
    static constexpr std::uint64_t bit(std::size_t n) noexcept {
        return std::uint64_t{1} << (n % 64);
    }
public:
    explicit ConfiguredLengths(const std::vector<std::wstring>& configured) noexcept {
        for (const auto& name : configured)
            mask_ |= bit(name.size()) | bit(name.size() + 4);
    }
    bool possible(std::wstring_view raw) const noexcept {
        if (mask_ & bit(raw.size())) return true;
        return raw.find_last_of(L"\\/") != std::wstring_view::npos;
    }
};
struct RuleKeyView {
    const std::vector<std::wstring>& excludes;
    const std::vector<std::wstring>& whitelist;
    const std::vector<std::wstring>& configured;
    mutable BatchRuleMatcher excludedNames{excludes};
    mutable BatchRuleMatcher whiteNames{whitelist};
    RuleKeyView(const std::vector<std::wstring>& ex, const std::vector<std::wstring>& white,
        const std::vector<std::wstring>& config) noexcept : excludes(ex), whitelist(white), configured(config) {}
    RuleKeyView(const RuleKey& key) noexcept : RuleKeyView(key.excludes, key.whitelist, key.configured) {}
    bool operator==(const RuleKey& owned) const {
        return excludes == owned.excludes && whitelist == owned.whitelist && configured == owned.configured;
    }
    void copyTo(RuleKey& owned) const {
        owned.excludes = excludes;
        owned.whitelist = whitelist;
        owned.configured = configured;
    }
};
struct OwnedEntry { DWORD pid; std::wstring name; SIZE_T workingSet; ULONGLONG processCreated = 0; ULONG64 sequence = 0; };
struct TopologyEntry {
    DWORD pid; std::wstring name; ULONG64 sequence;
    bool operator==(const TopologyEntry&) const = default;
};
using TopologyFilter = bool (*)(const BasicEntry&, const RuleKeyView&);
// Read-only working-set hints. AccessDenied is the same current inability to
// open a process required by the live validator, not a persistent negative.
enum class WorkingSetRead { Read, AccessDenied, Unavailable };
using WorkingSetReader = WorkingSetRead (*)(const TopologyEntry&, OwnedEntry&);
struct WorkingSetBatchResult {
    bool complete = false;
    DWORD invalidOpenPid = 0;
};
using WorkingSetBatchReader = WorkingSetBatchResult (*)(const std::vector<TopologyEntry>&, std::vector<OwnedEntry>&);
inline bool readWorkingSetHints(const std::vector<TopologyEntry>& topology,
    WorkingSetReader reader, std::vector<OwnedEntry>& rows) {
    std::vector<OwnedEntry> staged; staged.reserve(topology.size());
    for (const auto& entry : topology) {
        OwnedEntry row{};
        const auto status = reader(entry, row);
        if (status == WorkingSetRead::AccessDenied) return false;
        if (status != WorkingSetRead::Read || entry.name.empty() ||
            row.pid != entry.pid || row.name != entry.name)
            return false; // Unknown/partial data falls back to the original full receipt.
        staged.push_back(std::move(row));
    }
    rows = std::move(staged);
    return true;
}
inline ULONG64 sequenceFor(const OwnedEntry& row, const std::vector<TopologyEntry>&) noexcept {
    return row.sequence;
}
// A full receipt lacks Basic's sequence. Join only rows that survive filters,
// using the same immutable projection as at capture, never a new OS query.
inline ULONG64 sequenceFor(const ymcc::processInventory::DetailEntry& row,
    const std::vector<TopologyEntry>& topology) noexcept {
    const auto hint = std::lower_bound(topology.begin(), topology.end(), row.pid,
        [](const TopologyEntry& value, DWORD pid) { return value.pid < pid; });
    return hint != topology.end() && hint->pid == row.pid && hint->name == row.name ? hint->sequence : 0;
}
template<class PriorRow>
inline bool refreshForegroundWorkingSets(const std::vector<TopologyEntry>& topology,
    const PriorRow& previous, WorkingSetReader reader,
    const ymcc::processInventory::Snapshot& before, std::vector<OwnedEntry>& rows) {
    // Bound work before falling back to a single full query on a busy host.
    if (topology.size() > 128) return false;
    std::vector<OwnedEntry> fresh;
    if (!readWorkingSetHints(topology, reader, fresh)) return false;
    std::vector<OwnedEntry> ordered;
    ordered.reserve(fresh.size());
    // Retain the full snapshot's ordering for ties and reject PID reuse even
    // if it happened after the first Basic observation.
    for (std::size_t i = 0; i < previous.size(); ++i) {
        const auto& old = previous[i];
        const auto it = std::lower_bound(fresh.begin(), fresh.end(), old.pid,
            [](const OwnedEntry& entry, DWORD pid) { return entry.pid < pid; });
        if (it == fresh.end() || it->pid != old.pid) continue;
        if (!old.processCreated || old.processCreated != it->processCreated ||
            sequenceFor(old, topology) != it->sequence || old.name != it->name) return false;
        ordered.push_back(std::move(*it));
    }
    if (ordered.size() != fresh.size()) return false;

    // Do not refresh an absence proof if the process population changed
    // during the targeted reads. A fresh query bypasses Basic's cache.
    const auto after = ymcc::processInventory::read(resolveQuery(),
        ymcc::processInventory::currentTime, 0, false);
    if (!after || after->basicStatus != ymcc::processInventory::Status::Complete ||
        !std::equal(before.rows.begin(), before.rows.end(), after->rows.begin(), after->rows.end(),
            [](const auto& a, const auto& b) {
                return a.pid == b.pid && a.name == b.name && a.sequence == b.sequence;
            })) return false;
    rows = std::move(ordered);
    return true;
}
struct Memo {
    TopologyFilter topologyFilter = nullptr;
    WorkingSetReader workingSetReader = nullptr;
    WorkingSetBatchReader workingSetBatchReader = nullptr;
    bool ready = false, available = false, wasForeground = false, resetProgress = true;
    ULONGLONG at = 0, fullAt = 0;
    bool topologyAvailable = false;
    std::vector<TopologyEntry> topology;
    // rawOrder borrows immutable rows from rawSource across refreshes.
    std::shared_ptr<const ymcc::processInventory::Snapshot> rawSource;
    std::vector<const ymcc::processInventory::Entry*> rawOrder;
    std::vector<unsigned char> rawRelevant;
    std::string filterLocale;
    unsigned long long invalidationTicket = 0, version = 0;
    RuleKey rules;
    std::vector<OwnedEntry> rows; // selective working-set path
    // A full receipt owns its names. Its topology remains unchanged until
    // the next refresh, which consumes the previous rows before replacement.
    std::shared_ptr<const ymcc::processInventory::DetailSnapshot> detailSource;
    void clearRows() noexcept {
        rows.clear();
        detailSource.reset();
    }
    template<class Consumer> decltype(auto) withRows(Consumer&& consume) const {
        if (detailSource) return consume(detailSource->rows);
        return consume(rows);
    }
};
inline bool retryExitedWorkingSetRow(Memo& memo, DWORD pid, WorkingSetBatchReader reader) {
    // Only a complete fresh table that differs by this one removal can reuse
    // the original rule projection. Do not reuse partial working-set reads.
    const auto fresh = readSharedBasicSnapshot(0);
    if (!fresh || fresh->basicStatus != ymcc::processInventory::Status::Complete ||
        memo.rawOrder.empty() || fresh->rows.size() != memo.rawOrder.size() - 1 ||
        memo.rawRelevant.size() != memo.rawOrder.size()) return false;
    const auto* locale = std::setlocale(LC_CTYPE, nullptr);
    if (!locale || memo.filterLocale != locale) return false;
    using BasicRow = ymcc::processInventory::Entry;
    std::vector<const BasicRow*> order;
    order.reserve(fresh->rows.size());
    for (const auto& row : fresh->rows) {
        if (row.pid == pid) return false;
        order.push_back(&row);
    }
    std::sort(order.begin(), order.end(), [](const BasicRow* a, const BasicRow* b) { return a->pid < b->pid; });
    const auto retired = std::lower_bound(memo.rawOrder.begin(), memo.rawOrder.end(), pid,
        [](const BasicRow* row, DWORD key) { return row->pid < key; });
    if (retired == memo.rawOrder.end() || (*retired)->pid != pid) return false;
    const auto offset = static_cast<std::size_t>(retired - memo.rawOrder.begin());
    for (std::size_t i = 0; i < order.size(); ++i) {
        const auto& current = *order[i];
        const auto& old = *memo.rawOrder[i + (i >= offset)];
        if (current.pid != old.pid || current.name != old.name || current.sequence != old.sequence ||
            current.parentPid != old.parentPid) return false;
    }
    auto topology = memo.topology;
    const auto entry = std::lower_bound(topology.begin(), topology.end(), pid,
        [](const TopologyEntry& row, DWORD key) { return row.pid < key; });
    if (entry == topology.end() || entry->pid != pid) return false;
    topology.erase(entry);
    std::vector<OwnedEntry> rows;
    if (!reader(topology, rows).complete) return false;
    memo.rawRelevant.erase(memo.rawRelevant.begin() + offset);
    memo.rawOrder = std::move(order);
    memo.rawSource = fresh;
    memo.topology = std::move(topology);
    memo.rows = std::move(rows);
    return true;
}
inline bool refreshBackgroundWorkingSets(Memo& memo, WorkingSetReader single, WorkingSetBatchReader batch) {
    if (!batch) return readWorkingSetHints(memo.topology, single, memo.rows);
    const auto result = batch(memo.topology, memo.rows);
    if (result.complete) return true;
    if (!result.invalidOpenPid) return false;
    try { return retryExitedWorkingSetRow(memo, result.invalidOpenPid, batch); }
    catch (...) { return false; }
}
inline auto sortFreshRows(const std::vector<ymcc::processInventory::Entry>& rows) {
    std::vector<const ymcc::processInventory::Entry*> order;
    order.reserve(rows.size());
    for (const auto& row : rows) order.push_back(&row);
    std::sort(order.begin(), order.end(), [](const auto* a, const auto* b) { return a->pid < b->pid; });
    return order;
}
inline std::vector<const ymcc::processInventory::Entry*> orderChangedRows(
    const Memo& memo, const std::vector<ymcc::processInventory::Entry>& rows) {
    // A small change near the end of the process list leaves most PID order
    // intact. Borrow only the permutation, never the old process facts.
    using Row = ymcc::processInventory::Entry;
    constexpr std::size_t limit = 32;
    const auto& old = memo.rawSource->rows;
    const auto common = (std::min)(old.size(), rows.size());
    if (common < 64 || rows.size() - common > limit || old.size() - common > limit)
        return sortFreshRows(rows);
    std::size_t prefix = 0;
    while (prefix < common && old[prefix].pid == rows[prefix].pid) ++prefix;
    if (rows.size() - prefix > limit || old.size() - prefix > limit)
        return sortFreshRows(rows);

    const Row* tail[limit];
    const auto count = rows.size() - prefix;
    for (std::size_t i = 0; i < count; ++i) tail[i] = &rows[prefix + i];
    std::sort(tail, tail + count, [](const Row* a, const Row* b) { return a->pid < b->pid; });
    std::vector<const Row*> order;
    order.reserve(rows.size());
    std::size_t next = 0;
    for (const auto* prior : memo.rawOrder) {
        const auto index = static_cast<std::size_t>(prior - old.data());
        if (index >= prefix) continue;
        while (next < count && tail[next]->pid < rows[index].pid) order.push_back(tail[next++]);
        order.push_back(&rows[index]);
    }
    while (next < count) order.push_back(tail[next++]);
    // Preserve the original sort's tie ordering even on duplicate PID input.
    for (std::size_t i = 1; i < order.size(); ++i)
        if (order[i-1]->pid >= order[i]->pid) return sortFreshRows(rows);
    return order;
}
inline std::vector<const ymcc::processInventory::Entry*> orderFreshRows(
    const Memo& memo, const std::vector<ymcc::processInventory::Entry>& rows) {
    // rawOrder is a permutation of rawSource. Reuse only its indices, never
    // the old identity or name. Identical input PID order preserves ties.
    if (!memo.rawSource || memo.rawOrder.size() != memo.rawSource->rows.size())
        return sortFreshRows(rows);
    if (memo.rawOrder.size() != rows.size()) return orderChangedRows(memo, rows);
    const auto* base = memo.rawSource->rows.data();
    // Reject changes at either end before walking the remaining rows.
    if (!rows.empty() && base->pid != rows.front().pid) return sortFreshRows(rows);
    for (std::size_t i = rows.size(); i-- > 1;)
        if (base[i].pid != rows[i].pid) return orderChangedRows(memo, rows);
    std::vector<const ymcc::processInventory::Entry*> order(rows.size());
    for (std::size_t i = 0; i < rows.size(); ++i)
        order[i] = &rows[memo.rawOrder[i] - base];
    return order;
}
inline constexpr ULONGLONG workingSetIntervalMs(bool lightProof, bool foreground, bool manual) noexcept {
    // Active light isolation needs a fresh result BEFORE its 30 s proof expires.
    // Reserve one existing topology interval for discovery and publication.
    constexpr ULONGLONG backstop = 30000;
    static_assert(topologyIntervalMs < backstop);
    return lightProof && !foreground && !manual ? backstop - topologyIntervalMs : backstop;
}
inline const Memo& inventory(const RuleKeyView& rules, bool actualForeground, TopologyFilter topologyFilter = nullptr,
    WorkingSetReader workingSetReader = nullptr, WorkingSetBatchReader workingSetBatchReader = nullptr,
    SIZE_T quietThreshold = 0, bool lightProof = false) {
    static Memo memo;
    const auto ticket = invalidation.load(std::memory_order_acquire);
    const auto now = GetTickCount64();
    const bool becameForeground = actualForeground && !memo.wasForeground;
    memo.wasForeground = actualForeground;
    const bool rulesChanged = !(memo.rules == rules);
    const bool mandatory = !memo.ready || rulesChanged || memo.invalidationTicket != ticket || becameForeground ||
        memo.topologyFilter != topologyFilter || memo.workingSetReader != workingSetReader ||
        memo.workingSetBatchReader != workingSetBatchReader;
    if (mandatory || now - memo.at >= topologyIntervalMs) {
        // Keep the full snapshot for any election that could depend on its rank order.
        const bool focusRefresh = quietThreshold && becameForeground && memo.ready && memo.available && manualDepth == 0 &&
            !rulesChanged && memo.invalidationTicket == ticket && memo.topologyFilter == topologyFilter &&
            memo.workingSetReader == workingSetReader && memo.workingSetBatchReader == workingSetBatchReader &&
            rules.whitelist.empty() && rules.configured.empty() && topologyFilter &&
            memo.withRows([&](const auto& rows) {
                for (std::size_t i = 0; i < rows.size(); ++i) {
                    const auto& row = rows[i];
                    if (row.workingSet >= quietThreshold && topologyFilter({row.pid, row.name, sequenceFor(row, memo.topology), 0}, rules)) return false;
                }
                return true;
            });
        const auto basic = readSharedBasicSnapshot(focusRefresh ? 0 : 250);
        const bool basicValid = basic->basicStatus == ymcc::processInventory::Status::Complete;
        using BasicRow = ymcc::processInventory::Entry;
        const bool sameReceipt = basicValid && basic == memo.rawSource;
        std::vector<const BasicRow*> newOrder;
        if (basicValid && !sameReceipt) newOrder = orderFreshRows(memo, basic->rows);
        const auto& order = sameReceipt ? memo.rawOrder : newOrder;
        const auto sameRow = [](const BasicRow* row, const BasicRow* old) {
            return row->pid == old->pid && row->name == old->name && row->sequence == old->sequence;
        };
        const bool rawUnchanged = basicValid && memo.topologyAvailable &&
            (sameReceipt || std::equal(order.begin(), order.end(), memo.rawOrder.begin(), memo.rawOrder.end(), sameRow));
        // Stable raw topology needs no repeated name normalization or rule
        // matching. Mandatory requests must still recompute the projection.
        const bool reuseProjection = !mandatory && rawUnchanged;
        std::vector<TopologyEntry> topology;
        std::vector<unsigned char> relevant;
        std::string filterLocale;
        if (!reuseProjection) {
            topology.reserve(order.size());
            relevant.reserve(order.size());
            if (const auto* locale = std::setlocale(LC_CTYPE, nullptr)) filterLocale = locale;
            // This is a name hint only, never a cached live process decision.
            const bool reuseRows = !mandatory && memo.topologyAvailable &&
                !filterLocale.empty() && filterLocale == memo.filterLocale &&
                memo.rawRelevant.size() == memo.rawOrder.size();
            const auto project = [&](bool reuse) {
                size_t prior = 0;
                for (const auto* entry : order) {
                    while (reuse && prior < memo.rawOrder.size() && memo.rawOrder[prior]->pid < entry->pid) ++prior;
                    const bool unchangedRow = reuse && prior < memo.rawOrder.size() && sameRow(entry, memo.rawOrder[prior]);
                    const bool selected = unchangedRow ? memo.rawRelevant[prior++] != 0 :
                        !topologyFilter || topologyFilter({entry->pid, entry->name, entry->sequence, 0}, rules);
                    relevant.push_back(selected);
                    if (selected) topology.push_back({entry->pid, entry->name, entry->sequence});
                }
            };
            project(reuseRows);
            const auto* localeAfter = std::setlocale(LC_CTYPE, nullptr);
            if (!localeAfter || filterLocale != localeAfter) {
                filterLocale.clear();
                if (reuseRows) {
                    relevant.clear(); topology.clear();
                    project(false);
                }
            }
        }
        const bool unchanged = basicValid && memo.topologyAvailable && (reuseProjection || topology == memo.topology);
        memo.at = now;
        if (!sameReceipt) {
            memo.rawOrder = std::move(newOrder);
            memo.rawSource = basicValid ? basic : nullptr;
        }
        if (!reuseProjection) {
            memo.rawRelevant = std::move(relevant);
            memo.filterLocale = std::move(filterLocale);
        }
        // Unknown Basic data is never a confirmed empty topology. Keep the
        // foreground's 5s data cadence and background's 30s WS backstop.
        // Never redate a cached empty result. Pending/unknown still revokes.
        const auto refreshAt = workingSetIntervalMs(lightProof, actualForeground, manualDepth != 0);
        if (!mandatory && !actualForeground && unchanged && memo.available && now - memo.fullAt < refreshAt)
            return memo;
        const bool periodicWorkingSetRefresh = memo.available && now >= memo.fullAt && now - memo.fullAt >= refreshAt;
        const bool topologyWorkingSetRefresh = memo.available && memo.topologyAvailable && basicValid && !unchanged;
        auto* const capture = fallbackEvidence::current;
        fallbackEvidence::Row evidence;
        std::vector<OwnedEntry> foregroundRows;
        const bool foregroundEligible = actualForeground && (!mandatory || focusRefresh) && manualDepth == 0 &&
            memo.available && unchanged && workingSetReader && topologyFilter;
        const bool foregroundRefresh = foregroundEligible &&
            memo.withRows([&](const auto& previous) {
                fallbackEvidence::FailureScope scope(capture, evidence.failure);
                return refreshForegroundWorkingSets(reuseProjection ? memo.topology : topology,
                    previous, workingSetReader, *basic, foregroundRows);
            }) && (!focusRefresh ||
                (std::none_of(foregroundRows.begin(), foregroundRows.end(), [&](const auto& row) {
                    return row.workingSet >= quietThreshold;
                 }) && invalidation.load(std::memory_order_acquire) == ticket));
        namespace peak = ymcc::processInventory::ipcPeak;
#ifdef YMCC_IPC_PEAK_DIAGNOSTICS
        auto* const peakCounts = peak::current;
        const bool collectReasons = capture || peakCounts;
#else
        const bool collectReasons = capture != nullptr;
#endif
        const unsigned peakReasons = collectReasons ?
            (!memo.ready ? peak::Cold : 0u) | (rulesChanged ? peak::Rules : 0u) |
            (memo.invalidationTicket != ticket ? peak::Invalidated : 0u) | (becameForeground ? peak::ForegroundEntry : 0u) |
            ((memo.topologyFilter != topologyFilter || memo.workingSetReader != workingSetReader ||
              memo.workingSetBatchReader != workingSetBatchReader) ? peak::ReaderChanged : 0u) |
            (!basicValid ? peak::BasicUnavailable : 0u) | (memo.ready && !memo.available ? peak::PreviousUnavailable : 0u) |
            (foregroundEligible && !foregroundRefresh ? peak::ForegroundRefreshFailed : 0u) |
            (periodicWorkingSetRefresh ? peak::WorkingSetDue : 0u) | (topologyWorkingSetRefresh ? peak::TopologyChanged : 0u) : 0u;
        memo.resetProgress = mandatory;
        memo.ready = true; memo.available = false; memo.fullAt = now;
        memo.invalidationTicket = ticket;
        if (rulesChanged) rules.copyTo(memo.rules);
        memo.topologyFilter = topologyFilter; memo.workingSetReader = workingSetReader; ++memo.version;
        memo.workingSetBatchReader = workingSetBatchReader;
        memo.topologyAvailable = basicValid;
        if (!reuseProjection) memo.topology = std::move(topology);
        memo.clearRows();
        // Existing complete receipts may refresh working-set hints from a
        // complete Basic topology, including relevant background topology changes.
        // Startup, rules/invalidation, other focus entries, manual, unavailable
        // Basic and failed-source recovery retain the complete-snapshot path.
        const bool selective = workingSetReader && !mandatory && !actualForeground &&
            manualDepth == 0 && basicValid &&
            ((periodicWorkingSetRefresh && unchanged) || topologyWorkingSetRefresh);
        const bool refreshed = [&] {
            if (foregroundRefresh || !selective) return false;
            fallbackEvidence::FailureScope scope(capture, evidence.failure);
            return refreshBackgroundWorkingSets(memo, workingSetReader, workingSetBatchReader);
        }();
        if (foregroundRefresh) {
            memo.rows = std::move(foregroundRows);
            memo.fullAt = (std::min)(now, basic->observedAt);
            memo.available = true;
        } else if (refreshed) {
            // A reused Basic table cannot acquire a later absence-proof age.
            memo.fullAt = (std::min)(now, basic->observedAt);
            memo.available = true;
        } else {
        const unsigned fullReasonMask = peakReasons | (selective ? peak::SelectiveFailed : 0u);
#ifdef YMCC_IPC_PEAK_DIAGNOSTICS
        if (peakCounts) {
            ++peakCounts->fullSnapshots;
            peakCounts->fullReasonMask |= fullReasonMask;
        }
#endif
        if (capture) evidence.begin = fallbackEvidence::readTiming();
        {
        Snapshot snapshot;
        if (snapshot.valid() && (snapshot.creationTimesVerified() || basicValid)) {
            memo.detailSource = snapshot.detailReceipt();
            memo.available = true;
        }
        }
        if (capture) {
            evidence.end = fallbackEvidence::readTiming();
            evidence.reasonMask = fullReasonMask;
            evidence.mandatory = mandatory;
            evidence.basicValid = basicValid;
            evidence.foreground = actualForeground;
            evidence.selective = selective;
            evidence.topologyChanged = topologyWorkingSetRefresh;
            evidence.workingSetDue = periodicWorkingSetRefresh;
            evidence.available = memo.available;
            if (capture->count < 2) capture->rows[capture->count++] = evidence;
            else ++capture->dropped;
        }
        }
        // Full-snapshot failure remains unavailable. Each scanner's exact
        // Toolhelp fallback is retried only in a new discovery epoch.
    }
    return memo;
}

struct Hint {
    DWORD pid = 0; std::wstring name; SIZE_T workingSet = 0; unsigned group = 0;
    ULONGLONG expectedBirth = 0; std::wstring expectedPath;
    ULONGLONG snapshotBirth = 0; ULONG64 snapshotSequence = 0;
};
struct RejectedHint {
    DWORD pid; std::wstring name; SIZE_T workingSet; unsigned group;
    ULONGLONG snapshotBirth; ULONG64 snapshotSequence;
    bool matches(const Hint& hint) const noexcept {
        // No durable negative proof exists without a stable process instance.
        return (snapshotBirth || snapshotSequence) && pid == hint.pid && name == hint.name &&
            workingSet == hint.workingSet && group == hint.group &&
            snapshotBirth == hint.snapshotBirth && snapshotSequence == hint.snapshotSequence;
    }
};
struct Candidates {
    unsigned long long version = 0;
    // Cached qualification keeps its original age across discovery heartbeats.
    ULONGLONG qualificationObservedAt = 0;
    std::vector<Hint> ranked;
    std::size_t cursor = 0, windowEnd = 0;
    bool complete = false;
    bool sourceAvailable = true;
    bool topologyChanged = false;
    bool candidateUnconfirmed = false;
    bool hasUnconfirmed = false;
    std::vector<RejectedHint> rejected;
    void reset(unsigned long long value, bool clearProgress) {
        if (clearProgress || complete) rejected.clear();
        version = value; qualificationObservedAt = 0;
        ranked.clear(); cursor = windowEnd = 0; complete = false;
        sourceAvailable = true; topologyChanged = false;
        candidateUnconfirmed = false; hasUnconfirmed = false;
    }
    void rank() {
        // Keep rejected hints across ordinary TTL refreshes until this pass
        // completes; otherwise a slow cursor would restart forever at rank 1.
        ranked.erase(std::remove_if(ranked.begin(), ranked.end(), [&](const Hint& hint) {
            return std::any_of(rejected.begin(), rejected.end(), [&](const RejectedHint& value) { return value.matches(hint); });
        }), ranked.end());
        std::stable_sort(ranked.begin(), ranked.end(), [](const Hint& a, const Hint& b) {
            if (a.group != b.group) return a.group < b.group;
            return a.workingSet > b.workingSet;
        });
        windowEnd = (std::min)(ranked.size(), std::size_t(8));
    }
};
inline ULONGLONG backgroundNextReadAt = 0; // shared by both serialized scanners

template<class Game, class Validate>
Game next(Candidates& candidates, bool fast, ULONGLONG started, Validate validate) {
    unsigned checked = 0;
    while (candidates.cursor < candidates.ranked.size()) {
        // One synchronous Windows API cannot be preempted. The 2ms budget is
        // checked between candidates and also after an indivisible snapshot.
        if (!fast && (checked >= 1 || GetTickCount64() - started >= 2)) return {};
        if (candidates.cursor == candidates.windowEnd)
            candidates.windowEnd = (std::min)(candidates.ranked.size(), candidates.windowEnd + 8);
        const auto now = GetTickCount64();
        if (!fast && now < backgroundNextReadAt) return {};
        if (!fast) backgroundNextReadAt = now + 250;
        auto& hint = candidates.ranked[candidates.cursor];
        ++checked;
        Game live;
        candidates.candidateUnconfirmed = false;
        const bool accepted = validate(hint, live);
        const bool changedIdentity = accepted && ((hint.expectedBirth && hint.expectedBirth != live.processCreated) ||
            (!hint.expectedPath.empty() && !live.path.empty() && _wcsicmp(hint.expectedPath.c_str(), live.path.c_str()) != 0));
        if (candidates.topologyChanged || changedIdentity) {
            candidates.topologyChanged = true;
            invalidate();
            return {}; // A stale inventory is pending, never a completed idle proof.
        }
        if (!accepted) {
            if (candidates.candidateUnconfirmed) {
                candidates.hasUnconfirmed = true;
                ++candidates.cursor;
                continue;
            }
            candidates.rejected.push_back({hint.pid, hint.name, hint.workingSet, hint.group, hint.snapshotBirth, hint.snapshotSequence});
            ++candidates.cursor;
            continue;
        }
        // The pool was only a hint. Only this fresh same-handle validation can
        // establish identity; subsequent checks must keep that birth/path.
        hint.expectedBirth = live.processCreated;
        hint.expectedPath = live.path;
        return live;
    }
    candidates.complete = !candidates.hasUnconfirmed;
    return {};
}
} // namespace ymcc::gameInventory
