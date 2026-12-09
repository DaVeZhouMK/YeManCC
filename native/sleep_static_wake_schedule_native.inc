#include "sleep_static_wake_schedule.h"
#include <exception>
#include <memory>
#include <mutex>
#include <optional>
// REQUIRED ordinary lifecycle receipts. Runs only after boot/confirmed wake or an
// explicit user scan; no repeating inventory, no high-frequency logging dependency.
static ymcc::staticwake::ScanDelay g_sgStaticScanDelay;
static std::atomic<int> g_sgStaticScanPreference{-1};
static std::atomic<ULONGLONG> g_sgStaticScanRevision{1};
static ULONGLONG g_sgStaticScanArmedRevision=0;
static ymcc::sleeppower::SharedPowerV1 g_sgStaticScanArmedPower;
static ymcc::staticwake::ScanDelay g_sgStaticScanBeforeArm;
using SgStaticWakeRevocation=ymcc::sleeppower::RevocationMirrors::Registration;
using SgStaticWakeContinuation=std::shared_ptr<const SgStaticWakeRevocation>;
static SgStaticWakeContinuation g_sgStaticScanArmedContinuation;
static std::atomic<bool> g_sgStaticScanRunning{false};
struct SgStaticScanWork {
    ULONGLONG revision;
    ymcc::sleeppower::SharedPowerV1 power;
    SgStaticWakeContinuation continuation;
};
static std::mutex g_sgStaticScanWorkMutex;
static std::optional<SgStaticScanWork> g_sgStaticScanSuccessor;
static constexpr WPARAM kStaticWakeStatusChanged=4;
static constexpr WPARAM kStaticWakeRestoreCompleted=5;
struct SgStaticScanArmMessage {
    LPARAM token=0;
    WPARAM cause=0;
    ULONGLONG revision=0;
    ymcc::sleeppower::SharedPowerV1 power;
    SgStaticWakeContinuation continuation;
};
static std::mutex g_sgStaticScanArmMutex;
static SgStaticScanArmMessage g_sgStaticScanQueuedArm;
static LPARAM g_sgStaticScanArmToken=0;
// The worker publishes only an invalidation; the window owns WebView delivery.
static void sgPostStaticWakeStatusChanged() noexcept {
    if(g_exitRequested.load(std::memory_order_acquire))return;
    const HWND window=g_hwnd;
    if(window&&!PostMessageW(window,WM_SG_STATIC_SCAN,kStaticWakeStatusChanged,0)) {
        const DWORD error=GetLastError();
        try {sgRecordFact("static-wake-status-notification-failed",{{"win32Error",error}});} catch(...) {}
    }
}
static ULONGLONG sgStaticScanInvalidate(const char*) {
    const auto revision=g_sgStaticScanRevision.fetch_add(1,std::memory_order_acq_rel)+1;
    if(g_hwnd)PostMessageW(g_hwnd,WM_SG_STATIC_SCAN,0,static_cast<LPARAM>(revision));
    return revision; // Our own ticket, even if a newer invalidation races the post.
}
static void sgStaticScanCancel(const char* reason) {(void)sgStaticScanInvalidate(reason);}
static void sgPostStaticScanArmBound(WPARAM cause,ULONGLONG revision,const ymcc::sleeppower::SharedPowerV1& power,
                                     SgStaticWakeContinuation continuation={}) {
    const HWND window=g_hwnd;
    if(!window)return;
    // Keep the original revocation across message delivery, delay and worker admission.
    if(!continuation) {
        try {continuation=std::make_shared<const SgStaticWakeRevocation>(observeSharedPowerRevocation(power));}
        catch (...) {return;}
    }
    LPARAM token;
    {
        std::lock_guard lock(g_sgStaticScanArmMutex);
        if(g_sgStaticScanRevision.load(std::memory_order_acquire)!=revision||
           g_sgStaticScanPreference.load(std::memory_order_acquire)!=1||!sharedPowerLifecycleCurrent(power)||
           continuation->cancelled()||
           g_sgStaticScanArmToken==(std::numeric_limits<LPARAM>::max)())return;
        const auto& queued=g_sgStaticScanQueuedArm;
        // Keep the first valid start for this revision. A new public scope can
        // replace a retired start without letting its old message take the slot.
        if(queued.token&&queued.revision==revision&&queued.continuation&&!queued.continuation->cancelled()&&
           ymcc::sleeppower::samePowerRevocation(queued.power,power))return;
        token=++g_sgStaticScanArmToken;
        g_sgStaticScanQueuedArm={token,cause,revision,power,std::move(continuation)};
        if(PostMessageW(window,WM_SG_STATIC_SCAN,cause,token))return;
    }
    // Same-thread notify can enter the window proc immediately. The ticket is
    // already visible and the arm mutex must not be held across that call.
    if(SendNotifyMessageW(window,WM_SG_STATIC_SCAN,cause,token))return;
    {
        std::lock_guard lock(g_sgStaticScanArmMutex);
        if(g_sgStaticScanQueuedArm.token==token)g_sgStaticScanQueuedArm={};
    }
    try {sgRecordFact("static-wake-delay-canceled",{{"reason","arm-delivery-unavailable"},{"mandatoryEvidence",true}});} catch(...) {}
}
static void sgPostStaticScanArm(WPARAM cause) {
    const auto revision=g_sgStaticScanRevision.load(std::memory_order_acquire);
    ymcc::sleeppower::SharedPowerV1 power;
    if(g_hwnd&&g_sgStaticScanPreference.load(std::memory_order_acquire)==1&&captureSharedPowerLifecycle(power))
        sgPostStaticScanArmBound(cause,revision,power);
}
static void sgStaticScanSchedule(bool startup) {
    sgPostStaticScanArm(startup?1:2);
}
// Migrate the former shared preference without changing a saved OFF choice.
static bool sgStaticScanEnabled(const json& sleep) {
    return sleep.value("staticWakeAutoScanEnabled",sleep.value("sleepPowerPlanOptimizationEnabled",true));
}
static void sgStaticScanPreference(bool enabled,bool startup=false) {
    const auto previous=g_sgStaticScanPreference.exchange(enabled?1:0,std::memory_order_acq_rel);
    if(!enabled){if(previous!=0)sgStaticScanCancel("setting-off");}
    else if(startup)sgStaticScanSchedule(true);
    else if(previous!=1)sgPostStaticScanArm(3);
}
static bool sgStaticWakeCanceled(ULONGLONG revision,const ymcc::sleeppower::SharedPowerV1& power,bool restore) {
    return !sharedPowerLifecycleCurrent(power)||g_sgStaticScanRevision.load(std::memory_order_acquire)!=revision||
        (!restore&&g_sgStaticScanPreference.load(std::memory_order_acquire)!=1);
}
static json sgRunStaticWakeOperation(bool restore,ULONGLONG revision,const ymcc::sleeppower::SharedPowerV1& power,
                                     const SgStaticWakeRevocation* retained=nullptr) {
    auto local=retained||sgStaticWakeCanceled(revision,power,restore)?SgStaticWakeRevocation{}:observeSharedPowerRevocation(power);
    const auto& revocation=retained?*retained:local;
    const auto canceled=[&]{return revocation.cancelled()||sgStaticWakeCanceled(revision,power,restore);};
    return restore?swRestore(canceled):swScan(canceled);
}
static bool sgStaticWakeHasAutomaticRestoreDebt(const json& status) noexcept {
    if(!status.is_object())return false;
    const auto enabled=status.find("enabled"),pending=status.find("restorePending");
    if(enabled==status.end()||!enabled->is_boolean()||enabled->get<bool>()||pending==status.end())return false;
    if(pending->is_number_unsigned())return pending->get<std::uint64_t>()>0;
    return pending->is_number_integer()&&pending->get<std::int64_t>()>0;
}
static json sgStaticWakeNow(bool restore,const json& request) {
    const auto metric=[&](const char* field)->std::optional<std::uint64_t>{
        const auto it=request.find(field);
        if(it==request.end()||(!it->is_number_unsigned()&&(!it->is_number_integer()||it->get<std::int64_t>()<0)))return {};
        const auto value=it->get<std::uint64_t>();
        return value<=9007199254740991ull?std::optional<std::uint64_t>{value}:std::nullopt;
    };
    const auto generation=metric("expectedPowerGeneration");
    const auto serial=metric("expectedPowerSuspendSerial");
    const auto sequence=metric("expectedPowerNotificationSequence");
    auto revision=g_sgStaticScanRevision.load(std::memory_order_acquire);
    ymcc::sleeppower::SharedPowerV1 power;
    // Claim only the scan ticket that existed before checking the request's power scope.
    if(!generation||!*generation||!serial||!sequence||!captureSharedPowerLifecycle(power)||
        power.generation!=*generation||power.suspendSerial!=*serial||power.observedNotificationSequence!=*sequence||
        revision==(std::numeric_limits<ULONGLONG>::max)()||!sharedPowerLifecycleCurrent(power)||
        !g_sgStaticScanRevision.compare_exchange_strong(revision,revision+1,std::memory_order_acq_rel)) {
        auto status=swGetStatus();status["lastError"]="power-admission-retired";
        return {{"ok",false},{"status",std::move(status)}};
    }
    ++revision;
    if(g_hwnd)PostMessageW(g_hwnd,WM_SG_STATIC_SCAN,0,static_cast<LPARAM>(revision));
    if(!restore)return sgRunStaticWakeOperation(false,revision,power);
    auto revocation=sgStaticWakeCanceled(revision,power,true)?SgStaticWakeRevocation{}:observeSharedPowerRevocation(power);
    auto result=sgRunStaticWakeOperation(true,revision,power,&revocation);
    // The follow-up inherits the restore's sticky revocation, not just its visible Ready fields.
    if(result.value("ok",false)&&!revocation.cancelled()&&g_sgStaticScanPreference.load(std::memory_order_acquire)==1) {
        try {sgPostStaticScanArmBound(kStaticWakeRestoreCompleted,revision,power,
                std::make_shared<const SgStaticWakeRevocation>(std::move(revocation)));}
        catch (...) {} // Optional continuation failure must not change the restore receipt.
    }
    return result;
}
static json sgStaticWakeManualWithFacts(bool restore,const json& request) {
    if(!restore) {
        try {sgRecordFact("static-wake-scan-start",{{"trigger","manual"},{"detailLogsRequired",false},{"mandatoryEvidence",true}});} catch(...) {}
    }
    auto result=sgStaticWakeNow(restore,request);
    // The operation receipt reflects the journal outcome, not diagnostic delivery.
    try {sgRecordFact(restore?"static-wake-restore-result":"static-wake-scan-result",result);} catch(...) {}
    return result;
}
// Only the window thread owns these keys. Never restore the canceled timer.
static void sgStaticScanReleaseUnsubmittedArm(ULONGLONG revision) {
    if(g_sgStaticScanArmedRevision!=revision)return;
    g_sgStaticScanDelay.startupSeen=g_sgStaticScanBeforeArm.startupSeen;
    g_sgStaticScanDelay.lastWakeGeneration=g_sgStaticScanBeforeArm.lastWakeGeneration;
    g_sgStaticScanDelay.lastWakeSuspendSerial=g_sgStaticScanBeforeArm.lastWakeSuspendSerial;
}
static void sgStaticScanTimer() {
    if(g_hwnd)KillTimer(g_hwnd,SG_STATIC_SCAN_TIMER_ID);
    if(g_sgStaticScanDelay.pending && g_sgStaticScanArmedRevision!=g_sgStaticScanRevision.load(std::memory_order_acquire)) {
        g_sgStaticScanDelay.cancel();g_sgStaticScanArmedContinuation.reset();
        try {sgRecordFact("static-wake-delay-canceled",{{"reason","superseded-before-message"},{"mandatoryEvidence",true}});} catch(...) {}
        return;
    }
    if(!g_sgStaticScanDelay.pending)return;
    const auto revision=g_sgStaticScanArmedRevision;
    const auto power=g_sgStaticScanArmedPower;
    const auto now=GetTickCount64();
    if(sgStaticWakeCanceled(revision,power,false)||!g_sgStaticScanArmedContinuation||g_sgStaticScanArmedContinuation->cancelled()) {
        g_sgStaticScanDelay.cancel();g_sgStaticScanArmedContinuation.reset();
        try {sgRecordFact("static-wake-delay-canceled",{{"reason","admission-retired"},{"mandatoryEvidence",true}});} catch(...) {}
        return;
    }
    const auto decision=g_sgStaticScanDelay.poll(now,true,true);
    if(decision.remaining) {
        if(!SetTimer(g_hwnd,SG_STATIC_SCAN_TIMER_ID,static_cast<UINT>((std::min)(decision.remaining,static_cast<ULONGLONG>(USER_TIMER_MAXIMUM))),nullptr)) {
            g_sgStaticScanDelay.cancel();g_sgStaticScanArmedContinuation.reset();
            sgStaticScanReleaseUnsubmittedArm(revision);
            try {sgRecordFact("static-wake-delay-canceled",{{"reason","timer-unavailable"},{"mandatoryEvidence",true}});} catch(...) {}
        }
        return;
    }
    if(!decision.dispatch)return;
    SgStaticScanWork submittedWork{revision,power,std::move(g_sgStaticScanArmedContinuation)};
    {
        std::lock_guard lock(g_sgStaticScanWorkMutex);
        if(g_sgStaticScanRunning.load(std::memory_order_acquire)) {
            g_sgStaticScanSuccessor=std::move(submittedWork);
            return;
        }
        g_sgStaticScanRunning.store(true,std::memory_order_release);
    }
    bool submitted=false;
    try { submitted=poolSubmit([work=std::move(submittedWork)]() mutable {
        std::exception_ptr failure;
        for(;;) {
            try {
                const auto runCurrent=[&] {
                    auto continuation=work.continuation;
                    const auto retired=[&](const char* stage) {
                        if(continuation&&!continuation->cancelled()&&!sgStaticWakeCanceled(work.revision,work.power,false))return false;
                        try {sgRecordFact("static-wake-auto-skipped",{{"reason","worker-admission-retired"},
                            {"stage",stage},{"generation",work.power.generation},{"retry",false},{"mandatoryEvidence",true}});} catch(...) {}
                        return true;
                    };
                    // The journal read can overlap a revocation without a visible tuple change.
                    if(retired("before-status-read"))return;
                    const auto status=swGetStatus();
                    if(retired("after-status-read"))return;
                    if(sgStaticWakeHasAutomaticRestoreDebt(status)) {
                        // Only the admitted scheduler worker advances this diagnostic ordinal.
                        static std::uint64_t lastAttempt=0;
                        const auto attempt=lastAttempt==(std::numeric_limits<std::uint64_t>::max)()?0:++lastAttempt;
                        // Auto-scan opt-in also authorizes recovery of this feature's own
                        // stale writes. Restore still compares every live value with YMCC's
                        // expected value; changed values are relinquished, never overwritten.
                        try {sgRecordFact("static-wake-auto-restore-start",{{"trigger","scan-prerequisite"},
                            {"generation",work.power.generation},{"restorePrerequisiteOrdinal",attempt},
                            {"restorePending",status.value("restorePending",std::size_t{0})},
                            {"mandatoryEvidence",true},{"detailLogsRequired",false}});} catch(...) {}
                        auto restored=sgRunStaticWakeOperation(true,work.revision,work.power,continuation.get());
                        const bool restoredOk=restored.value("ok",false);
                        try {
                            restored["trigger"]="automatic-scan-prerequisite";
                            restored["restorePrerequisiteOrdinal"]=attempt;
                            sgRecordFact("static-wake-restore-result",restored);
                        } catch(...) {}
                        sgPostStaticWakeStatusChanged();
                        const bool restoreRetired=continuation->cancelled()||sgStaticWakeCanceled(work.revision,work.power,false);
                        if(restoredOk&&!restoreRetired) {
                            // Keep the established one-shot delay after recovery; never
                            // chain a scan directly onto the restore's writes.
                            sgPostStaticScanArmBound(kStaticWakeRestoreCompleted,work.revision,work.power,std::move(continuation));
                        } else {
                            try {sgRecordFact("static-wake-auto-skipped",{{"reason",restoreRetired?"restore-prerequisite-retired":"restore-prerequisite-failed"},
                                {"generation",work.power.generation},{"restorePrerequisiteOrdinal",attempt},
                                {"lastError",restored.value("status",json::object()).value("lastError",std::string{})},
                                {"restoreReportedOk",restoredOk},{"retry",false},{"mandatoryEvidence",true}});} catch(...) {}
                        }
                    } else {
                        // Diagnostic failures must not decide whether a scan runs or its status is published.
                        try {sgRecordFact("static-wake-scan-start",{{"trigger","delayed-boot-or-confirmed-wake"},{"delayMs",60000},
                            {"generation",work.power.generation},{"mandatoryEvidence",true},{"detailLogsRequired",false}});} catch(...) {}
                        const auto result=sgRunStaticWakeOperation(false,work.revision,work.power,continuation.get());
                        try {sgRecordFact("static-wake-scan-result",result);} catch(...) {}
                        sgPostStaticWakeStatusChanged();
                    }
                };
                runCurrent();
            } catch(...) {if(!failure)failure=std::current_exception();}
            // Admission and release share this lock so a due scan can never
            // arrive between taking the successor and returning ownership.
            std::lock_guard lock(g_sgStaticScanWorkMutex);
            if(!g_sgStaticScanSuccessor) {
                g_sgStaticScanRunning.store(false,std::memory_order_release);
                break;
            }
            work=std::move(*g_sgStaticScanSuccessor);
            g_sgStaticScanSuccessor.reset();
        }
        if(failure)std::rethrow_exception(failure);
    }); } catch(...) {}
    if(!submitted) {
        g_sgStaticScanRunning.store(false,std::memory_order_release);
        sgStaticScanReleaseUnsubmittedArm(revision);
        try { sgRecordFact("static-wake-auto-skipped",{{"reason","worker-unavailable"},{"retry",false},{"mandatoryEvidence",true}}); } catch(...) {}
    }
}
static void sgStaticScanMessage(WPARAM cause,LPARAM ticket) {
    if(cause==kStaticWakeStatusChanged) {
        if(!g_exitRequested.load(std::memory_order_acquire)) {
            try {ipc_emit("sleep.staticWake.updated",json::object());} catch(...) {}
        }
        return;
    }
    if(cause==0) {
        if(static_cast<ULONGLONG>(ticket)!=g_sgStaticScanRevision.load(std::memory_order_acquire))return;
        const bool pending=g_sgStaticScanDelay.pending;
        g_sgStaticScanDelay.cancel();g_sgStaticScanArmedContinuation.reset();if(g_hwnd)KillTimer(g_hwnd,SG_STATIC_SCAN_TIMER_ID);
        if(pending)try {sgRecordFact("static-wake-delay-canceled",{{"reason","sleep-setting-off-or-exit"},{"mandatoryEvidence",true}});} catch(...) {}
        return;
    }
    SgStaticScanArmMessage queued;
    {
        std::lock_guard lock(g_sgStaticScanArmMutex);
        if(!ticket||g_sgStaticScanQueuedArm.token!=ticket||g_sgStaticScanQueuedArm.cause!=cause)return;
        queued=std::move(g_sgStaticScanQueuedArm);
        g_sgStaticScanQueuedArm={};
    }
    const auto revision=queued.revision;
    // A queued start cannot acquire the revision created by a later sleep/OFF.
    if(static_cast<ULONGLONG>(revision)!=g_sgStaticScanRevision.load(std::memory_order_acquire))return;
    const auto& power=queued.power;
    if(g_sgStaticScanPreference.load()!=1||!sharedPowerLifecycleCurrent(power))return;
    auto next=g_sgStaticScanDelay;
    if(!next.arm(GetTickCount64(),cause==1,cause==2?power.generation:0,power.suspendSerial)||
       !sharedPowerLifecycleCurrent(power)||!queued.continuation||queued.continuation->cancelled())return;
    auto expected=static_cast<ULONGLONG>(revision);
    if(expected==(std::numeric_limits<ULONGLONG>::max)())return;
    const auto armed=expected+1;
    // Commit only the revision carried by this message. A newer power/OFF event
    // must not be hidden by an unconditional increment after the initial check.
    if(!g_sgStaticScanRevision.compare_exchange_strong(expected,armed,std::memory_order_acq_rel))return;
    const HWND window=g_hwnd;
    if(!window||!SetTimer(window,SG_STATIC_SCAN_TIMER_ID,60000,nullptr)) {
        if(window&&g_sgStaticScanDelay.pending)KillTimer(window,SG_STATIC_SCAN_TIMER_ID);
        g_sgStaticScanDelay.cancel();g_sgStaticScanArmedContinuation.reset();
        try {sgRecordFact("static-wake-delay-canceled",{{"reason","timer-unavailable"},{"mandatoryEvidence",true}});} catch(...) {}
        return;
    }
    // A failed registration must not consume the startup/wake deduplication key.
    g_sgStaticScanBeforeArm=g_sgStaticScanDelay;
    g_sgStaticScanDelay=std::move(next);g_sgStaticScanArmedRevision=armed;g_sgStaticScanArmedPower=power;
    g_sgStaticScanArmedContinuation=std::move(queued.continuation);
    try {sgRecordFact("static-wake-delay-armed",{{"trigger",cause==1?"startup":cause==kStaticWakeRestoreCompleted?"restore-completed":"confirmed-wake-or-enable"},
        {"delayMs",60000},{"generation",power.generation},{"suspendSerial",power.suspendSerial},
        {"periodic",false},{"mandatoryEvidence",true}});} catch(...) {}
}
