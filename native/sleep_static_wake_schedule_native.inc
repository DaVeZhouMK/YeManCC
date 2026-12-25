#include "sleep_static_wake_schedule.h"
#include <exception>
#include <memory>
#include <mutex>
#include <optional>
#include <string_view>
// REQUIRED ordinary lifecycle receipts. Runs only after boot/confirmed wake or an
// explicit user scan; no repeating inventory, no high-frequency logging dependency.
static ymcc::staticwake::ScanDelay g_sgStaticScanDelay;
static std::atomic<int> g_sgStaticScanPreference{-1};
static std::atomic<ULONGLONG> g_sgStaticScanRevision{1};
// A confirmed Ready can overtake the cancel message. Publish the reason
// with the revision; never hold this lock across power checks or window calls.
static std::mutex g_sgStaticScanCancelMutex;
static ULONGLONG g_sgStaticScanPowerCancelRevision=0;
static ULONGLONG g_sgStaticScanKernelCancelRevision=0;
static bool g_sgStaticScanArmedWake=false;
static ULONGLONG g_sgStaticScanArmedRevision=0;
// Only the scheduler worker publishes operation entry. The UI can return
// the deduplication key for a revoked arm that never entered an operation.
static std::atomic<ULONGLONG> g_sgStaticScanStartedRevision{0};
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
static constexpr WPARAM kStaticWakeCancelManual=0;
static constexpr WPARAM kStaticWakeCancelCoordinator=6;
static constexpr WPARAM kStaticWakeCancelKernelEntry=7;
static constexpr WPARAM kStaticWakeCancelSettingOff=8;
struct SgStaticScanArmMessage {
    LPARAM token=0;
    WPARAM cause=0;
    ULONGLONG revision=0;
    ymcc::sleeppower::SharedPowerV1 power;
    SgStaticWakeContinuation continuation;
    WPARAM mergedFollowUp=0;
    bool mergedStartup=false;
    bool mergedWake=false;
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
static void sgStaticScanCancel(const char* reason) {
    // Carry the source with this cancellation ticket even when another producer posts first.
    WPARAM cause=kStaticWakeCancelCoordinator;
    const std::string_view source=reason ? reason : "";
    if(source=="kernel-power-506")cause=kStaticWakeCancelKernelEntry;
    if(source=="setting-off")cause=kStaticWakeCancelSettingOff;
    ULONGLONG revision;
    {
        std::lock_guard lock(g_sgStaticScanCancelMutex);
        revision=g_sgStaticScanRevision.fetch_add(1,std::memory_order_acq_rel)+1;
        g_sgStaticScanPowerCancelRevision=cause==kStaticWakeCancelSettingOff?0:revision;
        g_sgStaticScanKernelCancelRevision=cause==kStaticWakeCancelKernelEntry?revision:0;
    }
    if(g_hwnd)PostMessageW(g_hwnd,WM_SG_STATIC_SCAN,cause,static_cast<LPARAM>(revision));
}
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
        auto& queued=g_sgStaticScanQueuedArm;
        // Keep the first valid start for this revision. A new public scope can
        // replace a retired start without letting its old message take the slot.
        if(queued.token&&queued.revision==revision&&queued.continuation&&!queued.continuation->cancelled()&&
           ymcc::sleeppower::samePowerRevocation(queued.power,power)) {
            // A duplicate Ready must not consume the only enable/restore request.
            // Keep the posted ticket, but retain the follow-up's original revocation.
            const auto followUp=[](WPARAM c){return c==3||c==kStaticWakeRestoreCompleted;};
            queued.mergedStartup|=cause==1;
            queued.mergedWake|=cause==2;
            if(!followUp(queued.cause)&&followUp(cause)&&!queued.mergedFollowUp) {
                queued.mergedFollowUp=cause;
                queued.power=power;
                queued.continuation=std::move(continuation);
            }
            return;
        }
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
// Window thread only. A confirmed button return can follow a committed S4
// Ready and its late 506 without another Ready publication. Replace only the
// unspent wake timer canceled directly by that entry, never startup/manual work.
template<class Current>
static void sgStaticScanResumeButtonDelay(ULONGLONG generation,ULONGLONG serial,Current current) {
    const auto revision=g_sgStaticScanRevision.load(std::memory_order_acquire);
    if(!g_sgStaticScanArmedWake||revision<=g_sgStaticScanArmedRevision||
       revision-g_sgStaticScanArmedRevision!=1||
       g_sgStaticScanArmedPower.generation!=generation||g_sgStaticScanArmedPower.suspendSerial!=serial||
       g_sgStaticScanStartedRevision.load(std::memory_order_acquire)>=g_sgStaticScanArmedRevision)return;
    {
        std::lock_guard lock(g_sgStaticScanCancelMutex);
        if(g_sgStaticScanKernelCancelRevision!=revision)return;
    }
    ymcc::sleeppower::SharedPowerV1 power;
    if(current()&&captureSharedPowerLifecycle(power)&&power.generation==generation&&power.suspendSerial==serial)
        sgPostStaticScanArmBound(2,revision,power);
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
static bool sgStaticWakeCanceled(ULONGLONG revision,const ymcc::sleeppower::SharedPowerV1& power,bool allowWhileDisabled) {
    return !sharedPowerLifecycleCurrent(power)||g_sgStaticScanRevision.load(std::memory_order_acquire)!=revision||
        (!allowWhileDisabled&&g_sgStaticScanPreference.load(std::memory_order_acquire)!=1);
}
enum class SgStaticWakeOperation { Scan, UserRestore, AutomaticRestore };
static json sgRunStaticWakeOperation(SgStaticWakeOperation operation,ULONGLONG revision,const ymcc::sleeppower::SharedPowerV1& power,
                                     const SgStaticWakeRevocation* retained=nullptr,SwScanJournal* prior=nullptr) {
    const bool allowWhileDisabled=operation==SgStaticWakeOperation::UserRestore;
    auto local=retained||sgStaticWakeCanceled(revision,power,allowWhileDisabled)?SgStaticWakeRevocation{}:observeSharedPowerRevocation(power);
    const auto& revocation=retained?*retained:local;
    const auto canceled=[&]{return revocation.cancelled()||sgStaticWakeCanceled(revision,power,allowWhileDisabled);};
    return operation==SgStaticWakeOperation::Scan?swScan(canceled,revocation.event(),prior):swRestore(canceled);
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
    if(g_hwnd)PostMessageW(g_hwnd,WM_SG_STATIC_SCAN,kStaticWakeCancelManual,static_cast<LPARAM>(revision));
    if(!restore)return sgRunStaticWakeOperation(SgStaticWakeOperation::Scan,revision,power);
    auto revocation=sgStaticWakeCanceled(revision,power,true)?SgStaticWakeRevocation{}:observeSharedPowerRevocation(power);
    auto result=sgRunStaticWakeOperation(SgStaticWakeOperation::UserRestore,revision,power,&revocation);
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
static void sgStaticScanReleaseUnstartedArm(ULONGLONG revision) {
    if(g_sgStaticScanArmedRevision!=revision)return;
    g_sgStaticScanDelay.startupSeen=g_sgStaticScanBeforeArm.startupSeen;
    g_sgStaticScanDelay.lastWakeGeneration=g_sgStaticScanBeforeArm.lastWakeGeneration;
    g_sgStaticScanDelay.lastWakeSuspendSerial=g_sgStaticScanBeforeArm.lastWakeSuspendSerial;
}
static bool sgStaticScanArmedPowerRetired() {
    return !g_sgStaticScanArmedContinuation || g_sgStaticScanArmedContinuation->cancelled() ||
        !sharedPowerLifecycleCurrent(g_sgStaticScanArmedPower);
}
static bool sgStaticScanArmCanReleaseKey() noexcept {
    return g_sgStaticScanArmedContinuation &&
        g_sgStaticScanStartedRevision.load(std::memory_order_acquire)<g_sgStaticScanArmedRevision;
}
static void sgStaticScanTimer() {
    if(g_hwnd)KillTimer(g_hwnd,SG_STATIC_SCAN_TIMER_ID);
    if(g_sgStaticScanDelay.pending && g_sgStaticScanArmedRevision!=g_sgStaticScanRevision.load(std::memory_order_acquire)) {
        if(sgStaticScanArmedPowerRetired()) {
            sgStaticScanReleaseUnstartedArm(g_sgStaticScanArmedRevision);
            g_sgStaticScanArmedContinuation.reset();
        }
        // A ticket can retire the timer before its cause reaches the window.
        // Keep the unstarted arm so the cancellation handler can release its key.
        g_sgStaticScanDelay.cancel();
        try {sgRecordFact("static-wake-delay-canceled",{{"reason","superseded-before-message"},{"mandatoryEvidence",true}});} catch(...) {}
        return;
    }
    if(!g_sgStaticScanDelay.pending)return;
    const auto revision=g_sgStaticScanArmedRevision;
    const auto power=g_sgStaticScanArmedPower;
    const auto now=GetTickCount64();
    const bool scopeCurrent=!sgStaticWakeCanceled(revision,power,false);
    const auto& continuation=g_sgStaticScanArmedContinuation;
    const bool revocationObserved=continuation&&continuation->cancelled();
    if(!scopeCurrent||!continuation||revocationObserved) {
        const auto due=g_sgStaticScanDelay.due;
        const bool continuationPresent=static_cast<bool>(continuation);
        g_sgStaticScanDelay.cancel();
        if(sgStaticScanArmedPowerRetired()||revision==g_sgStaticScanRevision.load(std::memory_order_acquire)) {
            sgStaticScanReleaseUnstartedArm(revision);
            g_sgStaticScanArmedContinuation.reset();
        }
        try {
            sgRecordFact("static-wake-delay-canceled",{
                {"reason","admission-retired"},{"mandatoryEvidence",true},
                {"timerAdmission",{
                    {"clock","windows-boot-tick-ms"},{"dueTickMs",due},{"checkedTickMs",now},
                    {"armedGeneration",power.generation},{"armedSuspendSerial",power.suspendSerial},
                    {"armedNotificationSequence",power.observedNotificationSequence},
                    {"scopeCurrentAtCheck",scopeCurrent},{"continuationPresent",continuationPresent},
                    {"revocationObserved",revocationObserved}}}});
        } catch(...) {}
        return;
    }
    const auto decision=g_sgStaticScanDelay.poll(now,true,true);
    if(decision.remaining) {
        if(!SetTimer(g_hwnd,SG_STATIC_SCAN_TIMER_ID,static_cast<UINT>((std::min)(decision.remaining,static_cast<ULONGLONG>(USER_TIMER_MAXIMUM))),nullptr)) {
            g_sgStaticScanDelay.cancel();g_sgStaticScanArmedContinuation.reset();
            sgStaticScanReleaseUnstartedArm(revision);
            try {sgRecordFact("static-wake-delay-canceled",{{"reason","timer-unavailable"},{"mandatoryEvidence",true}});} catch(...) {}
        }
        return;
    }
    if(!decision.dispatch)return;
    SgStaticScanWork submittedWork{revision,power,g_sgStaticScanArmedContinuation};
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
                    bool canceled=false;
                    const auto admissionRetired=[&] {
                        if(!canceled)canceled=!continuation||continuation->cancelled()||
                            sgStaticWakeCanceled(work.revision,work.power,false);
                        return canceled;
                    };
                    const auto retired=[&](const char* stage) {
                        if(!admissionRetired())return false;
                        try {sgRecordFact("static-wake-auto-skipped",{{"reason","worker-admission-retired"},
                            {"stage",stage},{"generation",work.power.generation},{"retry",false},{"mandatoryEvidence",true}});} catch(...) {}
                        return true;
                    };
                    // The journal read can overlap a revocation without a visible tuple change.
                    if(retired("before-status-read"))return;
                    SwScanJournal prior;
                    const auto status=swGetStatus({},&prior,admissionRetired);
                    if(retired("after-status-read"))return;
                    if(sgStaticWakeHasAutomaticRestoreDebt(status)) {
                        prior={};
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
                        // The start receipt can overlap power revocation. Publish operation
                        // entry only after the retained scope has been checked again.
                        if(retired("after-start-receipt"))return;
                        g_sgStaticScanStartedRevision.store(work.revision,std::memory_order_release);
                        auto restored=sgRunStaticWakeOperation(SgStaticWakeOperation::AutomaticRestore,work.revision,work.power,continuation.get());
                        const bool restoredOk=restored.value("ok",false);
                        try {
                            restored["trigger"]="automatic-scan-prerequisite";
                            restored["generation"]=work.power.generation;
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
                        if(retired("after-start-receipt"))return;
                        g_sgStaticScanStartedRevision.store(work.revision,std::memory_order_release);
                        auto result=sgRunStaticWakeOperation(SgStaticWakeOperation::Scan,work.revision,work.power,continuation.get(),&prior);
                        try {
                            result["generation"]=work.power.generation;
                            sgRecordFact("static-wake-scan-result",result);
                        } catch(...) {}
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
        sgStaticScanReleaseUnstartedArm(revision);
        g_sgStaticScanArmedContinuation.reset();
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
    const char* cancelReason=nullptr;
    switch(cause) {
        case kStaticWakeCancelManual: cancelReason="manual-operation"; break;
        case kStaticWakeCancelCoordinator: cancelReason="coordinator-gate-closed"; break;
        case kStaticWakeCancelKernelEntry: cancelReason="kernel-power-506"; break;
        case kStaticWakeCancelSettingOff: cancelReason="setting-off"; break;
    }
    if(cancelReason) {
        if(static_cast<ULONGLONG>(ticket)!=g_sgStaticScanRevision.load(std::memory_order_acquire))return;
        const bool pending=g_sgStaticScanDelay.pending;
        if(sgStaticScanArmCanReleaseKey() && (cause==kStaticWakeCancelCoordinator || cause==kStaticWakeCancelKernelEntry))
            sgStaticScanReleaseUnstartedArm(g_sgStaticScanArmedRevision);
        g_sgStaticScanDelay.cancel();g_sgStaticScanArmedContinuation.reset();if(g_hwnd)KillTimer(g_hwnd,SG_STATIC_SCAN_TIMER_ID);
        if(pending)try {sgRecordFact("static-wake-delay-canceled",{{"reason",cancelReason},{"mandatoryEvidence",true}});} catch(...) {}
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
    // A fresh Ready can replace a revoked arm in the same suspend episode
    // while operations that reached scan or restore stay deduplicated.
    const bool hasWake=cause==2||queued.mergedWake;
    const bool hasStartup=cause==1||queued.mergedStartup;
    if(queued.mergedFollowUp)cause=queued.mergedFollowUp;
    bool powerCancelPending=false;
    if(hasWake && revision!=g_sgStaticScanArmedRevision) {
        std::lock_guard lock(g_sgStaticScanCancelMutex);
        powerCancelPending=g_sgStaticScanPowerCancelRevision==revision;
    }
    const bool replacesRetiredDelay=(powerCancelPending||sgStaticScanArmedPowerRetired())&&sgStaticScanArmCanReleaseKey();
    // Carry forward only the unspent Ready key, not an earlier startup ticket.
    const bool replacesPendingWake=!replacesRetiredDelay&&g_sgStaticScanDelay.pending&&
        g_sgStaticScanDelay.lastWakeGeneration==power.generation&&
        g_sgStaticScanDelay.lastWakeSuspendSerial==power.suspendSerial&&
        revision==g_sgStaticScanArmedRevision&&sgStaticScanArmCanReleaseKey()&&
        ymcc::sleeppower::samePowerRevocation(g_sgStaticScanArmedPower,power);
    auto beforeArm=replacesRetiredDelay?g_sgStaticScanBeforeArm:g_sgStaticScanDelay;
    auto next=beforeArm;
    if(replacesPendingWake) {
        beforeArm.lastWakeGeneration=g_sgStaticScanBeforeArm.lastWakeGeneration;
        beforeArm.lastWakeSuspendSerial=g_sgStaticScanBeforeArm.lastWakeSuspendSerial;
    }
    // Record a fresh wake once. If already seen, the independent follow-up still owns its delay.
    const bool seenWake=next.lastWakeGeneration==power.generation&&next.lastWakeSuspendSerial==power.suspendSerial;
    // Keep both deduplication keys when startup and Ready share a window message.
    const auto now=GetTickCount64();
    const bool startup=hasStartup&&next.arm(now,true);
    const bool wake=hasWake&&!seenWake&&next.arm(now,false,power.generation,power.suspendSerial);
    const bool followUp=cause==3||cause==kStaticWakeRestoreCompleted;
    if(!startup&&!wake&&!(followUp&&next.arm(now,false)))return;
    if(!sharedPowerLifecycleCurrent(power)||!queued.continuation||queued.continuation->cancelled())return;
    auto expected=static_cast<ULONGLONG>(revision);
    if(expected==(std::numeric_limits<ULONGLONG>::max)())return;
    const auto armed=expected+1;
    // Commit only the revision carried by this message. A newer power/OFF event
    // must not be hidden by an unconditional increment after the initial check.
    if(!g_sgStaticScanRevision.compare_exchange_strong(expected,armed,std::memory_order_acq_rel))return;
    const HWND window=g_hwnd;
    if(!window||!SetTimer(window,SG_STATIC_SCAN_TIMER_ID,60000,nullptr)) {
        if(window&&g_sgStaticScanDelay.pending)KillTimer(window,SG_STATIC_SCAN_TIMER_ID);
        if(replacesRetiredDelay||replacesPendingWake) {
            g_sgStaticScanDelay=beforeArm;
        }
        g_sgStaticScanDelay.cancel();g_sgStaticScanArmedContinuation.reset();
        try {sgRecordFact("static-wake-delay-canceled",{{"reason","timer-unavailable"},{"mandatoryEvidence",true}});} catch(...) {}
        return;
    }
    // A failed registration must not consume the startup/wake deduplication key.
    g_sgStaticScanBeforeArm=beforeArm;
    g_sgStaticScanDelay=std::move(next);g_sgStaticScanArmedRevision=armed;g_sgStaticScanArmedPower=power;
    g_sgStaticScanArmedContinuation=std::move(queued.continuation);
    g_sgStaticScanArmedWake=wake||replacesPendingWake;
    try {sgRecordFact("static-wake-delay-armed",{{"trigger",cause==1?"startup":cause==kStaticWakeRestoreCompleted?"restore-completed":"confirmed-wake-or-enable"},
        {"delayMs",60000},{"generation",power.generation},{"suspendSerial",power.suspendSerial},
        {"periodic",false},{"mandatoryEvidence",true}});} catch(...) {}
}
