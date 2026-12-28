#pragma once

#include <windows.h>
#include <winevt.h>
#include "json.hpp"
#include <algorithm>
#include <array>
#include <chrono>
#include <string>
#include <utility>

namespace ymcc::sleepexport {

using KernelHistoryJson = nlohmann::json;
// Steam Deck S3 can wake at 96 h with 107 stamped near entry. Retain
// another day for export without raising the event, byte or time caps.
inline constexpr unsigned kernelHistoryLookbackMs = 120 * 60 * 60 * 1000;
// Win5 reached 64 records while using less than half of the XML budget.
// Leave the byte and checkpoint limits unchanged while retaining more history.
inline constexpr unsigned kernelHistoryMaxEvents = 128;
inline constexpr unsigned kernelHistoryMaxXmlBytes = 32 * 1024;
inline constexpr unsigned kernelHistoryMaxTotalXmlBytes = 256 * 1024;
inline constexpr unsigned kernelHistoryCheckpointMs = 500;

namespace kernelhistory {
struct EventHandle {
    EVT_HANDLE handle = nullptr;
    EventHandle() = default;
    EventHandle(const EventHandle&) = delete;
    EventHandle& operator=(const EventHandle&) = delete;
    ~EventHandle() { if (handle) EvtClose(handle); }
};
} // namespace kernelhistory

// Historical XML for explicit export. It supplies no request or recovery authority.
template<class Current>
KernelHistoryJson capturePowerHistoryRows(Current& current,bool wakeSource,
        std::chrono::steady_clock::time_point started,unsigned eventLimit,std::size_t& total) noexcept {
    try {
        using Clock = std::chrono::steady_clock;
        KernelHistoryJson result = {
            {"schemaVersion", 1}, {"channel", "System"}, {"provider", "Microsoft-Windows-Kernel-Power"},
            {"eventIds", {42, 107, 187, 506, 507}}, {"order", "newest-first"},
            {"lookbackMs", kernelHistoryLookbackMs}, {"maxEvents", kernelHistoryMaxEvents},
            {"maxXmlBytesPerEvent", kernelHistoryMaxXmlBytes}, {"maxTotalXmlBytes", kernelHistoryMaxTotalXmlBytes},
            {"checkpointBudgetMs", kernelHistoryCheckpointMs}, {"queryExhausted", false},
            {"automaticRepairAuthorized", false}, {"completeWindowsCoverageProven", false},
            {"requestAttributionProven", false}, {"events", KernelHistoryJson::array()}
        };
        if (wakeSource) {
            result["provider"] = "Microsoft-Windows-Power-Troubleshooter";
            result["eventIds"] = {1};
            result["maxEvents"] = eventLimit;
            result["scope"] = "explicit-export-only;shared-kernel-history-budget;not-wake-attribution";
        }
        auto& rows = result.at("events");
        const auto finish = [&](const char* state, DWORD error = ERROR_SUCCESS) {
            result["status"] = state;
            result["win32Error"] = error ? KernelHistoryJson(error) : KernelHistoryJson(nullptr);
            result["elapsedMs"] = std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() - started).count();
            return std::move(result);
        };
        const auto canceled = [&] {
            rows.clear();
            return finish("export-power-observation-changed", ERROR_CANCELLED);
        };
        const auto expired = [&] { return Clock::now() - started >= std::chrono::milliseconds(kernelHistoryCheckpointMs); };
        if (!current()) return canceled();

        const std::wstring filter = wakeSource ?
            L"*[System[Provider[@Name='Microsoft-Windows-Power-Troubleshooter'] and EventID=1 and " :
            L"*[System[Provider[@Name='Microsoft-Windows-Kernel-Power'] and "
            L"(EventID=42 or EventID=107 or EventID=187 or EventID=506 or EventID=507) and ";
        const std::wstring xpath = filter + L"TimeCreated[timediff(@SystemTime) >= 0 and timediff(@SystemTime) <= " +
            std::to_wstring(kernelHistoryLookbackMs) + L"]]]";
        kernelhistory::EventHandle query;
        query.handle = EvtQuery(nullptr, L"System", xpath.c_str(), EvtQueryChannelPath | EvtQueryReverseDirection);
        const DWORD queryError = query.handle ? ERROR_SUCCESS : GetLastError();
        if (!current()) return canceled();
        if (!query.handle) return finish("query-failed", queryError);

        std::array<wchar_t, kernelHistoryMaxXmlBytes / sizeof(wchar_t)> buffer;
        for (;;) {
            if (!current()) return canceled();
            if (expired()) return finish("checkpoint-budget-reached");
            kernelhistory::EventHandle event;
            DWORD count = 0;
            const BOOL next = EvtNext(query.handle, 1, &event.handle, 0, 0, &count);
            const DWORD nextError = next ? ERROR_SUCCESS : GetLastError();
            if (!current()) return canceled();
            if (!next) {
                if (nextError != ERROR_NO_MORE_ITEMS) return finish("next-failed", nextError);
                result["queryExhausted"] = true;
                return finish(rows.empty() ? "no-matching-records" : "events-collected");
            }
            if (count != 1 || !event.handle) return finish("invalid-next-result", ERROR_INVALID_DATA);
            if (rows.size() == eventLimit) return finish("event-limit-reached");
            if (expired()) return finish("checkpoint-budget-reached");

            DWORD used = 0, properties = 0;
            const BOOL rendered = EvtRender(nullptr, event.handle, EvtRenderEventXml, kernelHistoryMaxXmlBytes,
                buffer.data(), &used, &properties);
            const DWORD renderError = rendered ? ERROR_SUCCESS : GetLastError();
            if (!current()) return canceled();
            if (!rendered)
                return finish(renderError == ERROR_INSUFFICIENT_BUFFER ? "event-xml-limit-reached" : "render-failed", renderError);
            const auto units = used / sizeof(wchar_t);
            if (used > kernelHistoryMaxXmlBytes || used % sizeof(wchar_t) != 0 || units < 2 ||
                    std::find(buffer.begin(), buffer.begin() + units, L'\0') != buffer.begin() + units - 1)
                return finish("invalid-render-result", ERROR_INVALID_DATA);
            const auto textUnits = static_cast<int>(units - 1);
            const auto bytes = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, buffer.data(), textUnits,
                nullptr, 0, nullptr, nullptr);
            if (!bytes) return finish("xml-conversion-failed", GetLastError());
            if (static_cast<unsigned>(bytes) > kernelHistoryMaxXmlBytes)
                return finish("event-xml-limit-reached");
            if (static_cast<unsigned>(bytes) > kernelHistoryMaxTotalXmlBytes - total)
                return finish("total-xml-limit-reached");
            std::string xml(static_cast<std::size_t>(bytes), '\0');
            if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, buffer.data(), textUnits,
                    xml.data(), bytes, nullptr, nullptr) != bytes)
                return finish("xml-conversion-failed", GetLastError());
            total += xml.size();
            rows.push_back({{"xml", std::move(xml)}});
        }
    } catch (...) {
        return nullptr;
    }
}

// On Deck, 107 can be stamped near suspend, and the programmed alarm is
// not necessarily the actual wake source. Keep Event 1 outside the kernel
// stream; only use spare export capacity after the original query finished.
template<class Current>
KernelHistoryJson captureKernelPowerHistory(Current current,bool deck=false) noexcept {
    try {
        using Clock = std::chrono::steady_clock;
        const auto started = Clock::now();
        std::size_t bytes = 0;
        auto result = capturePowerHistoryRows(current,false,started,kernelHistoryMaxEvents,bytes);
        if (!deck || !result.is_object() || !result.value("queryExhausted",false)) return result;
        const auto count = result.at("events").size();
        if (count >= kernelHistoryMaxEvents || bytes >= kernelHistoryMaxTotalXmlBytes ||
            Clock::now()-started >= std::chrono::milliseconds(kernelHistoryCheckpointMs)) return result;
        const unsigned limit = (std::min)(4u,kernelHistoryMaxEvents-static_cast<unsigned>(count));
        auto wake = capturePowerHistoryRows(current,true,started,limit,bytes);
        if (!current() || (wake.is_object() && wake.value("win32Error",KernelHistoryJson(nullptr))==ERROR_CANCELLED)) {
            result["events"].clear();
            result["status"]="export-power-observation-changed";
            result["queryExhausted"]=false;
            result["win32Error"]=ERROR_CANCELLED;
        } else {
            result["deckWakeHistory"]=std::move(wake);
        }
        result["elapsedMs"]=std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now()-started).count();
        return result;
    } catch (...) {
        return nullptr;
    }
}

} // namespace ymcc::sleepexport
