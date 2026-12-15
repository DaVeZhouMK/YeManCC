#include <windows.h>
#include <atomic>
#include <filesystem>
#include <functional>
#include <iostream>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string_view>
#include "../deps/json/json.hpp"
#include "../native/sleep_power_state.h"
#include "../native/sleep_power_revocation.h"

namespace fspath = std::filesystem;
using nlohmann::json;
using IpcFn = std::function<json(const json&)>;
static unsigned long long fixtureGeneration = 10;
static std::uint64_t fixtureSerial = 0, fixtureSequence = 0, fixtureRevision = 0;
static ymcc::sleeppower::RevocationMirrors fixturePowerRevocations;
static std::atomic<bool> g_exitRequested{false};
static bool fixtureAdmitted = true, fixtureTaskEnabled = true, closeBeforeSubmit = false;
static bool fixtureTaskReadable = true, closeDuringTaskRead = false;
static bool blockInsideSubmit = false, runResult = true, legacyNeedsMigration = false;
static bool fixtureReadable = true, advanceOnProcessRead = false, advanceOnRun = false;
static bool advanceOnTaskRead = false, advanceBeforeRun = false, notifyOnProcessRead = false;
static bool revokeOnTaskRead = false, revokeOnProcessRead = false, revokeBeforeRun = false, republishOnProcessRead = false;
static bool revokeBeforeRegistration = false;
static unsigned calls = 0, taskReads = 0, processReads = 0, submitCalls = 0;
static std::optional<bool> fixtureRunning = false;
static fspath::path g_updateAccelPath;
[[maybe_unused]] static auto currentPowerGeneration() { return fixtureGeneration; }
[[maybe_unused]] static auto hardwareWriteAllowed() { return fixtureAdmitted; }
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* result, std::uint32_t) noexcept {
    using namespace ymcc::sleeppower;
    *result = {};
    if (g_exitRequested || !fixtureReadable) return 0;
    result->generation = fixtureGeneration;
    result->suspendSerial = fixtureSerial;
    result->observedNotificationSequence = fixtureSequence;
    result->publicationRevision = fixtureRevision;
    result->flags = kKnown | (fixtureAdmitted ? kHardwareAllowed : kNotificationPending);
    return 1;
}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& captured) noexcept {
    return ymcc::sleeppower::powerCurrent(&readSharedSystemPower, captured);
}
[[maybe_unused]] static auto observeSharedPowerRevocation(const ymcc::sleeppower::SharedPowerV1& captured) noexcept {
    if (revokeBeforeRegistration) { fixturePowerRevocations.revoke(); ++fixtureRevision; }
    return fixturePowerRevocations.observe(&readSharedSystemPower, captured);
}
static void appendNativeLifecycleLog(const char*, const json&) {}
static auto readUpdateAccelRunning(int) {
    ++processReads;
    if (closeBeforeSubmit) fixtureAdmitted = false;
    if (advanceOnProcessRead) ++fixtureSerial;
    if (notifyOnProcessRead) ++fixtureSequence;
    if (revokeOnProcessRead) { fixturePowerRevocations.revoke(); ++fixtureRevision; }
    if (republishOnProcessRead) ++fixtureRevision;
    return fixtureRunning;
}
#if defined(YMCC_NETWORK_ACCEL_WAKE_OLD) || defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
static bool networkAccelerationWakeTaskEnabled(bool& result) {
#else
static bool networkAccelerationWakeTaskEnabled(bool& result,const std::function<bool()>& current) {
    if(!current())return false;
#endif
    ++taskReads;
    if (closeDuringTaskRead) fixtureAdmitted = false;
    if (advanceOnTaskRead) ++fixtureSerial;
    if (revokeOnTaskRead) { fixturePowerRevocations.revoke(); ++fixtureRevision; }
    result = fixtureTaskEnabled;
    return fixtureTaskReadable;
}
#define YMCC_NETWORK_ACCEL_WAKE_FIXTURE
#if defined(YMCC_NETWORK_ACCEL_WAKE_OLD) || defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
#include <network_acceleration_wake.h>
#else
#include "../native/network_acceleration_wake.h"
#endif

#ifdef YMCC_NETWORK_ACCEL_WAKE_OLD
static bool networkAccelerationWakeSubmit(unsigned long long) {
    if (blockInsideSubmit) return false;
#elif defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
static bool networkAccelerationWakeSubmit(unsigned long long, bool& deferred) {
    if (blockInsideSubmit) { deferred = true; return false; }
#else
static bool networkAccelerationWakeSubmit(const ymcc::sleeppower::SharedPowerV1& captured,
    const NetworkAccelerationWakeCancellation& cancellation, bool& deferred, bool& attempted,
    const std::function<bool()>*, ULONGLONG, bool* migrationRequired) {
    ++submitCalls;
    if (advanceBeforeRun) ++fixtureSerial;
    if (revokeBeforeRun) { fixturePowerRevocations.revoke(); ++fixtureRevision; }
    if (blockInsideSubmit || !networkAccelerationWakeCurrent(captured, cancellation)) { deferred = true; return false; }
    if (migrationRequired) *migrationRequired = legacyNeedsMigration;
    if (legacyNeedsMigration) return false;
    attempted = true;
#endif
    ++calls;
    if (advanceOnRun) ++fixtureSerial;
    return runResult;
}
static void check(bool ok,const char* name) { if (!ok) throw std::runtime_error(name); }
static auto wake(unsigned long long generation, std::uint64_t serial, [[maybe_unused]] std::uint64_t sequence=fixtureSequence) {
#if defined(YMCC_NETWORK_ACCEL_WAKE_OLD) || defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
    return recheckNetworkAccelerationAfterWake(generation);
#else
    const json args={{"generation", generation}, {"suspendSerial", serial}, {"notificationSequence", sequence}, {"publicationRevision", fixtureRevision}};
    return bindNetworkAccelerationWake(args)(args);
#endif
}
static auto checkedGeneration() {
#if defined(YMCC_NETWORK_ACCEL_WAKE_OLD) || defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
    return g_networkAccelerationWakeChecked;
#else
    return g_networkAccelerationWakeChecked.generation;
#endif
}
static void reset() {
    fixtureGeneration=10; fixtureSerial=0; fixtureSequence=0; fixtureRevision=0; g_exitRequested=false;
#if defined(YMCC_NETWORK_ACCEL_WAKE_OLD) || defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
    g_networkAccelerationWakeChecked=9;
#else
    g_networkAccelerationWakeChecked={9,0};
#endif
    fixtureAdmitted=true; fixtureTaskEnabled=true; closeBeforeSubmit=false; blockInsideSubmit=false;
    fixtureTaskReadable=true; closeDuringTaskRead=false;
    fixtureReadable=true; advanceOnProcessRead=false; advanceOnRun=false;
    advanceOnTaskRead=false; advanceBeforeRun=false; notifyOnProcessRead=false;
    revokeOnTaskRead=false; revokeOnProcessRead=false; revokeBeforeRun=false; republishOnProcessRead=false;
    runResult=true; calls=taskReads=processReads=submitCalls=0;
    fixtureRunning=false; revokeBeforeRegistration=false; legacyNeedsMigration=false;
}
static void expect(const char* reason, unsigned launches, unsigned long long selected=10, std::uint64_t serial=0) {
    const auto result=wake(selected, serial);
    check(result["reason"]==reason,reason);
    check(calls==launches,"launch count");
    if (std::string_view(reason)=="power-deferred-before-launch")
        check(result["generation"]==selected&&result["ok"]==false&&result["submitted"]==false,"typed proof");
#if !defined(YMCC_NETWORK_ACCEL_WAKE_OLD) && !defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
    check(result["generation"]==selected && result["suspendSerial"]==serial,"reply scope");
    if (std::string_view(reason)=="launch-request-failed")
        check(result["submitted"]==true && result["ok"]==false,"failed Run still crossed submission boundary");
#endif
}

int main(int argc, char** argv) {
    try {
        check(argc==2,"expected an inert existing file path");
        g_updateAccelPath=argv[1];
#if !defined(YMCC_NETWORK_ACCEL_WAKE_OLD) && !defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
        reset(); legacyNeedsMigration=true;
        const auto needsMigration=wake(10,0);
        check(needsMigration["reason"]=="startup-migration-required"&&needsMigration["win32Error"]==ERROR_NOT_SUPPORTED&&
              needsMigration["ok"]==false&&needsMigration["submitted"]==false&&calls==0,"no background launch without migration");
        expect("already-checked",0);
#endif
        for (int block=0; block<3; ++block) {
            reset();
            if (block==0) fixtureAdmitted=false;
            if (block==1) closeBeforeSubmit=true;
            if (block==2) blockInsideSubmit=true;
            expect("power-deferred-before-launch",0);
            check(checkedGeneration()==9,"same generation retained");
            fixtureAdmitted=true;closeBeforeSubmit=false;blockInsideSubmit=false;
            expect("launch-request-accepted",1);
            expect("already-checked",1);
        }
        for (bool readable : {false, true}) {
            reset(); closeDuringTaskRead=true; fixtureTaskReadable=readable; fixtureTaskEnabled=false;
            expect("power-deferred-before-launch",0);
            check(checkedGeneration()==9,"revoked task read does not consume generation");
            fixtureAdmitted=true; closeDuringTaskRead=false; fixtureTaskReadable=true; fixtureTaskEnabled=true;
            expect("launch-request-accepted",1); expect("already-checked",1);
        }
        for (std::optional<bool> running : {std::optional<bool>{}, std::optional<bool>{true}}) {
            reset(); closeBeforeSubmit=true; fixtureRunning=running;
            expect("power-deferred-before-launch",0);
            check(checkedGeneration()==9,"revoked process read does not consume generation");
            fixtureAdmitted=true; closeBeforeSubmit=false; fixtureRunning=false;
            expect("launch-request-accepted",1); expect("already-checked",1);
        }
        reset(); runResult=false; expect("launch-request-failed",1); expect("already-checked",1);
        for (const bool taskRead : {false, true}) {
            reset(); fixtureTaskReadable=!taskRead;
            if (!taskRead) fixtureRunning=std::nullopt;
            const auto initial=wake(10,0);
            check(initial["reason"]==(taskRead ? "startup-state-unavailable" : "process-state-unavailable") &&
                initial["generation"]==10 && initial["suspendSerial"]==0 && initial["ok"]==false &&
                initial["submitted"]==false && calls==0,"unavailable read never called Run");
            fixtureTaskReadable=true; fixtureRunning=false;
            expect("launch-request-accepted",1); expect("already-checked",1);
        }
        reset(); fixtureRunning=true; expect("already-running",0); expect("already-checked",0);
        reset(); fixtureTaskEnabled=false; expect("startup-disabled",0); expect("already-checked",0);
        reset(); fixtureGeneration=11; expect("stale-or-suspended",0); expect("launch-request-accepted",1,11);
        reset(); g_exitRequested=true; expect("stale-or-suspended",0);
        reset(); expect("launch-request-accepted",1); ++fixtureSerial;
        expect("launch-request-accepted",2,10,1);
        expect("stale-or-suspended",2); expect("already-checked",2,10,1);
        for (auto advance : {&advanceOnTaskRead, &advanceOnProcessRead, &advanceBeforeRun}) {
            reset(); *advance=true;
            expect("stale-or-suspended",0);
            check(checkedGeneration()==9,"revoked scope was not consumed before Run");
            *advance=false;
            expect("launch-request-accepted",1,10,1); expect("already-checked",1,10,1);
        }
        reset(); notifyOnProcessRead=true; expect("notification-advanced-before-launch",0);
        notifyOnProcessRead=false; expect("launch-request-accepted",1);
        reset(); ++fixtureSequence;
        const auto stale=wake(10,0,0);
        check(stale["reason"]=="notification-advanced-before-launch" && stale["notificationSequence"]==0 &&
            stale["submitted"]==false && calls==0,
            "delayed IPC must not launch using a newer Ready receipt");
        check(checkedGeneration()==9,"delayed IPC must not spend the cycle check");
        expect("launch-request-accepted",1); ++fixtureSequence; expect("already-checked",1);
#if !defined(YMCC_NETWORK_ACCEL_WAKE_OLD) && !defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
        reset();
        const json queued={{"generation",10},{"suspendSerial",0},{"notificationSequence",0},{"publicationRevision",0}};
        const auto revokedWhileQueued=bindNetworkAccelerationWake(queued);
        fixturePowerRevocations.revoke(); // The entire public snapshot stays identical.
        const auto rejected=revokedWhileQueued(queued);
        check(rejected["reason"]=="power-deferred-before-launch" && rejected["generation"]==10 &&
            rejected["suspendSerial"]==0 && rejected["notificationSequence"]==0 &&
            rejected["publicationRevision"]==0 && rejected["ok"]==false && rejected["submitted"]==false &&
            taskReads==0 && processReads==0 && submitCalls==0 && calls==0 && checkedGeneration()==9,
            "same-snapshot revocation must deny queued wake before any task/process read or submission");
        expect("launch-request-accepted",1);
        check(taskReads==1 && processReads==1 && submitCalls==1,"fresh request spends the cycle once");
        fixturePowerRevocations.revoke();
        check(revokedWhileQueued(queued)["reason"]=="already-checked" &&
            taskReads==1 && processReads==1 && submitCalls==1 && calls==1,
            "spent cycle remains terminal and causes no further work");
        reset();
        const auto outdatedPublication=bindNetworkAccelerationWake(queued);
        fixturePowerRevocations.revoke(); ++fixtureRevision; // Denial and Ready both occurred while IPC was queued.
        const auto stalePublication=outdatedPublication(queued);
        check(stalePublication["reason"]=="publication-advanced-before-launch" && stalePublication["submitted"]==false &&
            taskReads==0 && processReads==0 && submitCalls==0 && calls==0 && checkedGeneration()==9,
            "queued IPC cannot acquire a fresh grant across same-scope Ready");
        expect("launch-request-accepted",1);
        reset();
        revokeBeforeRegistration=true;
        expect("publication-advanced-before-launch",0);
        check(checkedGeneration()==9,"revocation between capture and registration does not spend the check");
        revokeBeforeRegistration=false;
        expect("launch-request-accepted",1);
        reset();
        auto futurePublication=queued;futurePublication["publicationRevision"]=1;
        check(bindNetworkAccelerationWake(futurePublication)(futurePublication)["reason"]=="stale-power-publication"&&
            taskReads==0&&submitCalls==0&&checkedGeneration()==9,"a future claimed publication is not a continuation receipt");
        reset();
        const json args={{"generation",10},{"suspendSerial",0}};
        const auto checkInvalid=[](const json& req){
            const auto reply=bindNetworkAccelerationWake(req)(req);
            check(reply["reason"]=="invalid-notification-sequence" && calls==0 && checkedGeneration()==9,
                "malformed receipt cannot enter the wake check");
        };
        checkInvalid(args);
        for (const json& sequence : {json(-1), json(0.5), json("0"), json(9007199254740992ULL)}) {
            auto invalid=args; invalid["notificationSequence"]=sequence; checkInvalid(invalid);
        }
        expect("launch-request-accepted",1);
        reset();
        auto missingRevision=args; missingRevision["notificationSequence"]=0;
        for (const json& revision : {json(), json(-1), json(0.5), json("0"), json(9007199254740992ULL)}) {
            auto invalid=missingRevision;
            if (!revision.is_null()) invalid["publicationRevision"]=revision;
            const auto reply=bindNetworkAccelerationWake(invalid)(invalid);
            check(reply["reason"]=="invalid-publication-revision" && calls==0 && checkedGeneration()==9,
                "invalid publication cannot enter the wake check");
        }
        for (auto revoke : {&revokeOnTaskRead, &revokeOnProcessRead, &revokeBeforeRun}) {
            reset(); *revoke=true;
            expect("power-deferred-before-launch",0);
            check(fixtureAdmitted && fixtureSerial==0 && fixtureSequence==0 && checkedGeneration()==9,
                "hidden same-scope revocation leaves no Run and no spent check");
            *revoke=false;
            expect("launch-request-accepted",1); expect("already-checked",1);
        }
        reset(); republishOnProcessRead=true;
        expect("launch-request-accepted",1); expect("already-checked",1);
#endif
        reset(); fixtureReadable=false; expect("power-deferred-before-launch",0);
        fixtureReadable=true; expect("launch-request-accepted",1);
#if !defined(YMCC_NETWORK_ACCEL_WAKE_OLD) && !defined(YMCC_NETWORK_ACCEL_WAKE_GENERATION_ONLY)
        reset(); advanceOnRun=true;
        const auto overtaken=wake(10,0);
        check(overtaken["reason"]=="power-changed-after-launch" && overtaken["ok"]==false &&
            overtaken["submitted"]==true && overtaken["suspendSerial"]==0 && calls==1,
            "a Run accepted during revocation must return a terminal stale receipt");
        advanceOnRun=false;
        expect("stale-or-suspended",1);
        expect("launch-request-accepted",2,10,1);
#endif
        reset(); advanceOnRun=true; runResult=false; expect("launch-request-failed",1);
        advanceOnRun=false; runResult=true; expect("stale-or-suspended",1);
        expect("launch-request-accepted",2,10,1);
        std::cout << "network acceleration native decision checks passed\n";
        return 0;
    } catch (const std::exception& e) {
        std::cerr << e.what() << '\n'; return 1;
    }
}
