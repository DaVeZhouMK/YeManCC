#pragma once
// A discovery hint is not input authority. Only observe the existing
// present-interface scan; do not change grouping or XInput eligibility.
namespace ymcc::sonydual::prehidden {
inline std::mutex hintLock;
inline std::wstring hint;
inline std::atomic<bool> offered{};
inline std::atomic<uint64_t> ticket{},policy{},observedGeneration{};
inline std::atomic<uint64_t> scanOrder{};
inline uint64_t completedOrder{}; // hintLock; includes empty and rejected scans
inline bool currentOffer() {
    return offered.load(std::memory_order_acquire) &&
        observedGeneration.load()==g_hidResolveCacheGeneration.load() &&
        policy.load()==g_externalPriorityRevision.load();
}
inline std::atomic<unsigned> discoveryState{}; // unknown, absent, singleton, ambiguous, incomplete
inline bool looksLikeDual(const wchar_t* path) {
    constexpr std::wstring_view prefix=LR"(\\?\HID#{00001124-0000-1000-8000-00805F9B34FB}_VID&0002054C_PID&)";
    if(!path || _wcsnicmp(path,prefix.data(),prefix.size()))return false;
    const auto tail=path+prefix.size();
    for(const auto* p:{L"05C4#",L"09CC#",L"0CE6#",L"0DF2#"})
        if(!_wcsnicmp(tail,p,5))return true;
    return false;
}
struct Discovery {
    const bool enabled=g_externalPriorityPolicyEnabled.load(std::memory_order_acquire);
    const uint64_t order=enabled ? scanOrder.fetch_add(1,std::memory_order_relaxed)+1 : 0;
    const uint64_t generation=g_hidResolveCacheGeneration.load();
    const uint64_t epoch=g_externalPriorityRevision.load();
    bool incomplete{};
    unsigned count{};
    std::wstring path;
    void visit(const wchar_t* p) {
        if(enabled && looksLikeDual(p) && ++count==1)path=p;
    }
    void finish(bool complete) {
        if(!enabled || !g_externalPriorityPolicyEnabled || epoch!=g_externalPriorityRevision ||
           generation!=g_hidResolveCacheGeneration.load())return;
        if(!complete || incomplete || count!=1)path.clear();
        std::lock_guard lock(hintLock);
        if(order<=completedOrder || !g_externalPriorityPolicyEnabled ||
           generation!=g_hidResolveCacheGeneration.load() || epoch!=g_externalPriorityRevision)return;
        // Multiple owners can finish the same present-interface walk out of
        // order. An older singleton cannot undo a newer ambiguous result.
        completedOrder=order;
        discoveryState=(!complete || incomplete)?4:count==0?1:count==1?2:3;
        if(path.empty() && !offered.load())return;
        if(hint==path && policy==epoch && observedGeneration==generation)return;
        // Never attach the new tree to the old read-only ticket, even if
        // Windows presents exactly the same interface path after reconnect.
        offered=false;
        ticket.fetch_add(1);
        observedGeneration=generation;
        policy=epoch;
        hint=std::move(path);
        offered.store(!hint.empty(),std::memory_order_release);
    }
};
}
