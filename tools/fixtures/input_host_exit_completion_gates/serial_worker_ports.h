#pragma once
#include <objbase.h>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <future>
#include <optional>
#include <thread>
#include "gamepad_serial_job.h"

// Inert backend ports; the queue and worker thread are real.
static constexpr size_t GAMEPAD_SERIAL_QUEUE_LIMIT=64;
static std::deque<ymcc::gamepad_serial::Job> g_gamepadSerialQ;
static std::mutex g_gamepadSerialMx,g_gamepadSerialRetireMx;
static std::condition_variable g_gamepadSerialCv;
static std::thread g_gamepadSerialThread;
static bool g_gamepadSerialStarted=false,g_gamepadSerialStopping=false;
static void nativeTouchHapticSummaryQueueCleared() noexcept {}
static void nativeKeyboardSequenceStop() {}
static void ymccLogThreadRole(const char*) {}
struct FeedbackStopDeadline { unsigned long long generation,due,keyEpoch; };
static std::optional<FeedbackStopDeadline> g_gamepadSerialFeedbackStop;
static void physicalFeedbackFinish(unsigned long long) {}
namespace ymcc::touchhaptic { struct Dispatch { struct Ticket {}; }; }
static std::optional<ymcc::touchhaptic::Dispatch::Ticket> g_gamepadSerialHaptic;
static void nativeRunTouchHapticTicket(const ymcc::touchhaptic::Dispatch::Ticket&,bool) {}
namespace ymcc::game_feedback {
struct Dispatch {
    struct Work {};
    void yieldToJob() {}
    void resumeAfterJob() {}
    std::optional<Work> take(unsigned long long,bool) { return {}; }
    bool interested() { return false; }
    bool jobMayRun() { return true; }
    unsigned long long deadline() { return 0; }
};
}
static ymcc::game_feedback::Dispatch g_gamepadSerialGameFeedback;
static std::atomic<bool> g_gamepadSerialGameInterested{false};
static void nativeRunGameFeedbackWork(const ymcc::game_feedback::Dispatch::Work&) {}
namespace ymcc::logging {
struct NativeLogFailureEvidence {
    enum { preparationException };
    void record(int,const char*) { std::abort(); }
};
static NativeLogFailureEvidence& nativeLogFailureEvidence() { static NativeLogFailureEvidence evidence; return evidence; }
}
