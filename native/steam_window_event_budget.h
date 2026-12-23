#pragma once
// Windows UI events are hints, never permission to launch or switch Steam.
#include <windows.h>
#include "steam_startup_capture_diagnostic.h"
#include <algorithm>
#include <array>
#include <map>
#include <string>
#include <utility>

namespace ymcc::steamgamefacts {class ProcessParentEvidenceOwner;}
namespace ymcc::steamsession {
// One finite trailing delivery for the entire fan-out (WebView/mode/game link).
// Subsequent hints do not postpone it. No timer exists while nothing is pending.
class WindowHintWindow {
    ULONGLONG due_ = 0;
    bool pending_ = false;
public:
    void request(ULONGLONG now) { if (!pending_) { pending_ = true; due_ = now + 200; } }
    bool pending() const noexcept { return pending_; }
    DWORD timeout(ULONGLONG now) const {
        return !pending_ ? INFINITE : now >= due_ ? 0 : static_cast<DWORD>(due_ - now);
    }
    bool take(ULONGLONG now) { if (timeout(now)) return false; pending_ = false; return true; }
    void clear() { pending_ = false; }
};
// Pin the process lifetime instead of querying its image for every CREATE.
// A signaled handle invalidates the entry immediately, even if its PID is reused.
// Unknown/denied processes have only a short negative entry; later events retry.
// This cache filters notifications ONLY. Action paths retain full verification.
class WindowProcessCache {
    friend class ymcc::steamgamefacts::ProcessParentEvidenceOwner;
    friend class Observer;
    struct Entry {
        HANDLE process = nullptr;
        ULONGLONG until = 0;
        unsigned kind = 0;
        bool historicalCreateAttempted=false;
        unsigned desktopGameOffers=0;
        ULONGLONG desktopGameOfferAt=0;
        std::wstring observedImage;
        Entry() = default;
        Entry(const Entry&) = delete;
        Entry& operator=(const Entry&) = delete;
        ~Entry() { if (process) CloseHandle(process); }
    };
    std::map<DWORD, Entry> entries_;
public:
    static constexpr size_t capacity = 256;
private:
    // The prefix of length entries_.size() is insertion order. Keep integer
    // keys, not iterators or handles. No second allocation on a cold hint.
    std::array<DWORD, capacity> order_{};
    void eraseEntry(std::map<DWORD, Entry>::iterator it) {
        const auto end = order_.begin() + entries_.size();
        const auto pos = std::find(order_.begin(), end, it->first);
        if (pos != end) std::move(pos + 1, end, pos);
        entries_.erase(it);
    }
    DWORD lastOtherPid_ = 0;
    // One zero-time probe on a cache miss only. Preserve FIFO order and
    // the borrowed image; a retired slot is never a negative-cache hit.
    void retireExitedHint() noexcept {
        const DWORD pid = std::exchange(lastOtherPid_, 0);
        if (!pid) return;
        const auto it = entries_.find(pid);
        if (it == entries_.end() || it->second.kind || !it->second.process) return;
        auto& entry = it->second;
        const DWORD saved = GetLastError();
        if (WaitForSingleObject(entry.process, 0) == WAIT_OBJECT_0 && CloseHandle(entry.process)) {
            entry.process = nullptr;
            entry.until = 0;
        }
        SetLastError(saved);
    }
public:
    void clear() { entries_.clear(); lastOtherPid_ = 0; }
    template<class Offer> bool offerDesktopGameCreate(DWORD pid,ULONGLONG now,Offer&& offer) {
        const auto found=entries_.find(pid);
        if(found==entries_.end())return false;
        auto& entry=found->second;
        // A later CREATE can retry once while a new process is loading.
        // Nothing runs on a clock or retries from an idle desktop.
        if(entry.kind||!entry.process||entry.observedImage.empty()||entry.desktopGameOffers>=2||
           (entry.desktopGameOffers&&(now<entry.desktopGameOfferAt||now-entry.desktopGameOfferAt<750))||
           WaitForSingleObject(entry.process,0)!=WAIT_TIMEOUT)return false;
        FILETIME birth{},exit{},kernel{},user{};
        if(!GetProcessTimes(entry.process,&birth,&exit,&kernel,&user))return false;
        const auto created=(static_cast<ULONGLONG>(birth.dwHighDateTime)<<32)|birth.dwLowDateTime;
        if(!created||!offer(created,entry.observedImage))return false;
        ++entry.desktopGameOffers;entry.desktopGameOfferAt=now;
        return true;
    }
    template<class Fact> void knownCreate(DWORD pid,DWORD event,Fact&& fact) const {
        if(event!=EVENT_OBJECT_CREATE)return;
        ymcc::steamgamefacts::startupdiagnostic::Scope trace(pid,ymcc::steamgamefacts::startupdiagnostic::Stage::Cache,"cache-entry-missing");
        const auto found=entries_.find(pid);if(found==entries_.end())return;
        const auto& entry=found->second;trace.reached("cache-child-unavailable");
        if(entry.kind||entry.observedImage.empty()||!entry.process||WaitForSingleObject(entry.process,0)!=WAIT_TIMEOUT)return;
        trace.reached("cache-held-child-forwarded");
        fact(entry.observedImage); // Borrowed string only; no caller handle/query grant.
    }
    template<class Classify> unsigned classify(DWORD pid, ULONGLONG now, Classify classifyPath) {
        return classifyHeld(pid, now, [&](const std::wstring& image, HANDLE) { return classifyPath(image); });
    }
private:
    // The observer may complete this hint on the same object, without sharing
    // a process handle with a subscriber or reopening a PID.
    template<class Classify> unsigned classifyHeld(DWORD pid, ULONGLONG now, Classify&& classifyPath) {
        if (auto it = entries_.find(pid); it != entries_.end()) {
            if (it->second.process ? WaitForSingleObject(it->second.process, 0) == WAIT_TIMEOUT : now < it->second.until)
                return it->second.kind;
            eraseEntry(it);
        }
        retireExitedHint();
        if (entries_.size() >= capacity) eraseEntry(entries_.find(order_.front()));
        const auto next = entries_.size();
        auto& entry = entries_.try_emplace(pid).first->second;
        order_[next] = pid;
        entry.until = now + 1000;
        entry.process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid);
        if (!entry.process) return 0;
        wchar_t image[32768]; DWORD length = static_cast<DWORD>(std::size(image));
        if (!QueryFullProcessImageNameW(entry.process, 0, image, &length) || WaitForSingleObject(entry.process, 0) != WAIT_TIMEOUT) {
            CloseHandle(entry.process); entry.process = nullptr; return 0;
        }
        try {
            entry.observedImage.assign(image,length);
            entry.kind = classifyPath(entry.observedImage, entry.process);
        } catch (...) {
            // Do not pin a failed classification to this entire process lifetime.
            if (auto failed = entries_.find(pid); failed != entries_.end()) eraseEntry(failed);
            throw;
        }
        if (!entry.kind) lastOtherPid_ = pid;
        return entry.kind;
    }
};
}
