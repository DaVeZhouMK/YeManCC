#define NOMINMAX
#include <windows.h>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <future>
#include <iostream>
#include <mutex>
#include <optional>
#include <thread>
#include "gamepad_serial_job.h"
#include "json.hpp"
using nlohmann::json;

static constexpr size_t GAMEPAD_SERIAL_QUEUE_LIMIT = 64;
static std::deque<ymcc::gamepad_serial::Job> g_gamepadSerialQ;
static std::mutex g_gamepadSerialMx, g_gamepadSerialRetireMx;
static std::condition_variable g_gamepadSerialCv;
static std::thread g_gamepadSerialThread;
static bool g_gamepadSerialStarted=false, g_gamepadSerialStopping=false;
static std::atomic<unsigned> hapticClears{0};
static void nativeTouchHapticSummaryQueueCleared() noexcept { ++hapticClears; }
static void nativeKeyboardSequenceStop() {}
static void ymccLogThreadRole(const char*) {}
#include "gamepad_serial_feedback_deadline.inc"
static std::optional<FeedbackStopDeadline> g_gamepadSerialFeedbackStop;
static void physicalFeedbackFinish(unsigned long long) {}
namespace ymcc::touchhaptic { struct Dispatch { struct Ticket {}; }; }
static std::optional<ymcc::touchhaptic::Dispatch::Ticket> g_gamepadSerialHaptic;
static void nativeRunTouchHapticTicket(const ymcc::touchhaptic::Dispatch::Ticket&, bool) {}
namespace ymcc::game_feedback {
struct Dispatch {
    struct Work {};
    void yieldToJob() {}
    void resumeAfterJob() {}
    std::optional<Work> take(unsigned long long, bool) { return {}; }
    bool interested() { return false; }
    bool jobMayRun() { return true; }
    unsigned long long deadline() { return 0; }
};
}
static ymcc::game_feedback::Dispatch g_gamepadSerialGameFeedback;
static std::atomic<bool> g_gamepadSerialGameInterested{false};
static void nativeRunGameFeedbackWork(const ymcc::game_feedback::Dispatch::Work&) {}
// Force the real worker down its exit-CAS refusal path, which otherwise races
// the earlier exit load. All other loads and the actual CAS are retained.
static struct {
    std::atomic<bool> value{false}, exitOnNextClaim{false};
    std::atomic<unsigned> forcedClaims{0};
    bool load(std::memory_order order) { return value.load(order); }
    bool compare_exchange_strong(bool& expected, bool desired, std::memory_order success, std::memory_order failure) {
        if (exitOnNextClaim.exchange(false)) { value.store(true); ++forcedClaims; }
        return value.compare_exchange_strong(expected, desired, success, failure);
    }
} g_exitRequested;

static json submissions=json::array(), cancellations=json::array();
static std::mutex outputMx;
static unsigned checks=0;
static void check(bool ok, const char* name) {
    if (!ok) { std::cerr << name << '\n'; std::abort(); }
    ++checks;
}
namespace ymcc::logging {
struct NativeLogFailureEvidence {
    enum { preparationException };
    void record(int, const char*) { std::abort(); }
};
static NativeLogFailureEvidence& nativeLogFailureEvidence() { static NativeLogFailureEvidence evidence; return evidence; }
}
static void appendNativeLifecycleLog(const char* event, const json& fields) {
    // The caller must not own the queue mutex. Probe on a different thread.
    auto outsideQueueLock=std::async(std::launch::async, [] {
        std::unique_lock lock(g_gamepadSerialMx,std::try_to_lock);
        return lock.owns_lock();
    });
    if (!outsideQueueLock.get()) std::abort();
    std::lock_guard lock(outputMx);
    auto row=fields;
    row["event"]=event;
    cancellations.push_back(std::move(row));
}
#include "gamepad_serial_discard_consumer.inc"

int main(int argc, char** argv) {
    check(argc==2,"expected case");
    const std::string scenario=argv[1];
    const bool explicitStop=scenario=="stop";
    const bool forcedClaim=scenario=="claim-refused";
    check(explicitStop||forcedClaim||scenario=="worker-closing","unknown case");

    std::promise<void> entered, release;
    auto ready=entered.get_future();
    auto gate=release.get_future();
    std::atomic<unsigned> ran{0};
    const auto submit=[&](std::uint64_t attempt, std::function<void()> work) {
        const auto tick=GetTickCount64();
        const bool accepted=gamepadSerialSubmit(std::move(work),SerialJobKind::YmccOwn,attempt);
        submissions.push_back({{"event","mouse-mode-shortcut-submit"},{"schemaVersion",1},
            {"shortcutAttempt",attempt},{"route","configured-rule"},{"submitTickMs",tick},{"queueAccepted",accepted}});
        return accepted;
    };
    check(submit(1,[&]{entered.set_value();gate.wait();++ran;}),"accepted claimed mouse job");
    check(ready.wait_for(std::chrono::seconds(5))==std::future_status::ready,"worker claimed before shutdown");
    check(gamepadSerialSubmit([&]{ran+=100;}),"ordinary job accepted");
    for (std::uint64_t i=2;i<=GAMEPAD_SERIAL_QUEUE_LIMIT;++i)
        check(submit(i,[&]{ran+=100;}),"mouse job admitted up to capacity");
    check(!submit(GAMEPAD_SERIAL_QUEUE_LIMIT+1,[&]{ran+=100;}),"full queue rejected");
    if (explicitStop) {
        check(!gamepadSerialStop(0),"first stop retains still-claimed worker");
        check(cancellations.size()==GAMEPAD_SERIAL_QUEUE_LIMIT-1,"stop reported all unclaimed mouse jobs");
    } else if (forcedClaim) {
        g_exitRequested.exitOnNextClaim=true;
    } else {
        g_exitRequested.value=true;
    }
    release.set_value();
    check(WaitForSingleObject(g_gamepadSerialThread.native_handle(),5000)==WAIT_OBJECT_0,"worker returned");
    check(gamepadSerialStop(0)&&gamepadSerialStop(0),"repeated stop is idempotent");
    check(ran==1&&g_gamepadSerialQ.empty()&&hapticClears>0,"only previously claimed work ran");
    check(g_exitRequested.forcedClaims==(forcedClaim?1u:0u),"exact forced CAS coverage");
    check(cancellations.size()==GAMEPAD_SERIAL_QUEUE_LIMIT-1,"only pending mouse attempts produced one receipt each");
    for (std::size_t i=0;i<cancellations.size();++i) {
        const auto& row=cancellations[i];
        check(row.at("event")=="mouse-mode-shortcut-cancel"&&row.at("schemaVersion")==1&&
              row.at("reason")=="queued-serial-shutdown-discarded"&&row.at("shortcutAttempt")==i+2&&
              row.at("cancelTickMs").get<std::uint64_t>()>=submissions[i+1].at("submitTickMs").get<std::uint64_t>(),
              "exact ordered cancellation identity and tick");
    }
    std::cout << json{{"scenario",scenario},{"checks",checks},{"submissions",submissions},{"cancellations",cancellations}}.dump();
}
