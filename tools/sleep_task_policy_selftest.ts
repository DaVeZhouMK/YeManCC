import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const readSource = (file: string): string => readFileSync(resolve(process.cwd(), file), 'utf8').replace(/\r\n/g, '\n');
const native = readSource('native/main.cpp');
const classifier = readSource('native/sleep_resume_classification_native.inc');
const retryBudget = readSource('native/sleep_retry_budget.h');

function requireNative(token: string): void {
  assert.ok(native.includes(token), `missing sleep policy: ${token}`);
}

function rejectNative(token: string): void {
  assert.ok(!native.includes(token), `obsolete sleep policy remains: ${token}`);
}

function section(start: string, end: string, source = native): string {
  const begin = source.indexOf(start);
  assert.ok(begin >= 0, `missing section start: ${start}`);
  const finish = source.indexOf(end, begin + start.length);
  assert.ok(finish > begin, `missing section end: ${end}`);
  return source.slice(begin, finish);
}

// One transaction and retry timer, with separately attributed triggers.
requireNative('enum class SgRetryKind : uint8_t { None, EntryFailure, UnexpectedWake, SleepTimeout };');
requireNative('#define SG_RETRY_TIMER_ID 0xA20C');
rejectNative('SG_EXTERNAL_DEVICE_RETRY_TIMER_ID');
rejectNative('SgSleepTaskPhase');
rejectNative('SgExternalDeviceWakeState');
rejectNative('SG_ENTRY_RETRY_CONFIRM_TIMEOUT_MS');
rejectNative('SG_EXTERNAL_SUSPEND_CONFIRM_TIMEOUT_MS');
rejectNative('SG_MAX_EXTERNAL_WAKE_CYCLES');
rejectNative('completedSleepCycles');
rejectNative('awaitingSuspendConfirmation');
// A successful suspend cannot refill the automatic repair budget.
requireNative('SG_MAX_AUTOMATIC_SLEEP_REQUESTS = 3;');
requireNative('static ymcc::sleeprepair::Budget g_sgAutomaticSleepBudget');
requireNative('if (!g_sgAutomaticSleepBudget.consume())');
requireNative('sgFinishSleepRetryFailure("automatic-sleep-chain-limit")');
const interactive = section('else if (w == PBT_APMRESUMESUSPEND) {', 'else if (w == PBT_APMRESUMECRITICAL) {');
assert.match(interactive, /if \(!modernCapability\.value_or\(false\) \|\| classicRequest\) \{[\s\S]*?handlePowerResumeNotification\(SgWork::WakeSuspend, "resume_suspend"\);\s*return TRUE;\s*\}[\s\S]*?sgObserveNonUserWake\(/);
assert.doesNotMatch(native, /g_sgAutomaticSleepBudget\.confirmedUserWake\(/,
  'only a verified original power-button wake can refill the shared budget');
const originalWakeRefill = /\bg_sgAutomaticSleepBudget\s*\.\s*confirmedOriginalUserWake\s*\(/g;
assert.equal([...native.matchAll(originalWakeRefill)].length, 1,
  'only the direct S0 wake receipt may refill the shared budget in main');
requireNative('#include "sleep_retry_budget.h"');
requireNative('#include "sleep_resume_classification_native.inc"');
assert.match(retryBudget, /std::uint64_t lastOriginalWake_ = 0;/);
assert.match(retryBudget, /void confirmedOriginalUserWake\(std::uint64_t fileTime\) noexcept \{\s*if \(fileTime <= lastOriginalWake_\) return;\s*lastOriginalWake_ = fileTime;\s*confirmedUserWake\(\);\s*\}/,
  'zero, duplicate and older original wakes must not refill the shared budget');
assert.doesNotMatch(classifier, /g_sgAutomaticSleepBudget\.confirmedUserWake\(/,
  'the classifier must not bypass original-wake deduplication');
assert.equal([...classifier.matchAll(originalWakeRefill)].length, 1,
  'only the admitted original wake receipt may refill the shared budget in the classifier');
const finishClassification = section('static void sgFinishResumeClassification(', 'static bool sgDeferModernResume(', classifier);
assert.match(finishClassification, /const auto receiptOrigin=g_sgResumeClassification\.origin;\s*const auto originalButtonWake=g_sgOriginalPowerButtonWakeFileTime\.load\(std::memory_order_acquire\);/);
assert.match(finishClassification, /const auto receiptWake=acceptedButtonMessage\s*\? \(g_sgKernelCycles\.originalButtonWakeCurrent\(acceptedButtonWake,generation\) \? acceptedButtonWake : 0\)\s*:\s*\(manual && originalButtonWake==buttonWake \? originalButtonWake : 0\);/);
assert.match(finishClassification, /const bool confirmedUserWake=receiptWake && receiptWake<=sgNowFileTime\(\) &&\s*\(!origin \|\| manual\) && sgUserWakeCancelsSleepIntent\(receiptOrigin,receiptWake\);/);
assert.match(finishClassification, /if\(manual\)sgAbortSleepIntent\(reason, receiptWake\);\s*return;\s*\}\s*if\(manual\)\{\s*if\(confirmedUserWake\)g_sgAutomaticSleepBudget\.confirmedOriginalUserWake\(receiptWake\);\s*sgSleepTimeoutStop\("classified-user-wake"\);/);
const capability = section('static std::optional<bool> sgModernStandbyRepairCapability(', 'static bool sgNonUserWakeGuardEnabled()');
assert.ok(capability.includes('static const bool bootstrapped=') && capability.includes('sgPlatformIsAlwaysOnAlwaysConnected(&known)'));
assert.match(capability, /if\(known\)capability\.compare_exchange_strong\(unknown,/);
assert.match(section('static json sgHibernateState()', 'static bool sgRunExeSync('), /if\(capsKnown\)sgModernStandbyRepairCapability\(caps\.AoAc != 0\);/);

rejectNative('SgRetryKind::NonUserWake');
rejectNative('WM_SG_S0_REENTER');
rejectNative('sgResumeGlobalSuspendedLargeProcesses');

// Sleep pause owns one exact PID lease. Manual pause remains independent.
requireNative('static const std::wstring SG_SLEEP_LEASE_DIR = SG_DIR + L"\\\\suspended";');
requireNative('static const std::wstring SG_MANUAL_DIR = SG_DIR + L"\\\\manual-suspended";');
requireNative('target.pid, SG_SLEEP_LEASE_DIR, target.processCreated, &target,');
requireNative('reason=manual-lease');
rejectNative('target.pid, SG_MANUAL_DIR, target.processCreated, &target');

const markerWriter = section('static bool sgWriteProcessMarker(', 'struct SgSuspendResult');
assert.ok(markerWriter.includes('|generation='),
  'sleep marker must persist power generation');

const resumeSleepTarget = section(
  'static SgResumeResult sgResumeSleepTargetUnlocked(',
  'static SgResumeResult sgResumeSleepTarget(',
);
assert.match(resumeSleepTarget, /target\.powerGeneration != expectedGeneration\)\s*return rr;/);
// The resume path reads one checked marker snapshot and compares that snapshot's generation.
// Require its actual worker and refusal before NT resume; a similarly named token elsewhere is insufficient.
const markerRead = resumeSleepTarget.indexOf('if (!sgReadResumeMarkerChecked(marker, markerText)) return rr;');
const markerGenerationCheck = resumeSleepTarget.indexOf('if (markerGeneration != expectedGeneration) {');
const markerOwnerGuard = resumeSleepTarget.indexOf('if (!nativeValveValidateOwnedSuspendedTarget(');
const nativeResumeStart = resumeSleepTarget.indexOf('sgInitNt();');
assert.ok(markerRead >= 0 && markerGenerationCheck > markerRead && markerOwnerGuard > markerGenerationCheck && nativeResumeStart > markerOwnerGuard,
  'checked marker generation and process ownership must refuse inside the actual resume worker before NT resume');
assert.match(resumeSleepTarget.slice(markerGenerationCheck, markerOwnerGuard), /return rr;/,
  'marker generation mismatch must return before owner validation and native resume');
assert.match(resumeSleepTarget.slice(markerOwnerGuard, nativeResumeStart), /SG_SLEEP_LEASE_DIR, target\.pid, target\.processCreated\)\)\s*\{[\s\S]*?return rr;/,
  'exact PID birth guard must return before the native resume loop');
const lockedResumeWrapper = native.match(/static SgResumeResult sgResumeSleepTarget\(\s*unsigned long long expectedGeneration,\s*bool focusResumedGame\)\s*\{([\s\S]*?)\n\}/)?.[1];
assert.ok(lockedResumeWrapper?.includes('std::lock_guard<std::mutex> opLock(g_sgOpMtx);') &&
  lockedResumeWrapper.includes('return sgResumeSleepTargetUnlocked(expectedGeneration, focusResumedGame);'),
  'locked public sleep resume wrapper must delegate to the guarded actual worker');
assert.match(resumeSleepTarget, /actualCreated != target\.processCreated[\s\S]*?OpenProcess\(/);
requireNative('SG_SLEEP_RESUME_RETRY_DELAYS_MS[] = {0ULL, 100ULL, 300ULL, 600ULL}');
assert.equal(resumeSleepTarget.match(/\bSG_MANUAL_DIR\b/g)?.length, 1);
assert.match(resumeSleepTarget, /const bool manualMarker = fspath::exists\(\s*SG_MANUAL_DIR[^;]+;\s*return !manualError && !manualMarker && wakeBoundaryCurrent\(\);[\s\S]*?if \(!wakeCurrent\(\)\) return rr;\s*auto files = sgAcquireResumeFiles\(SG_SLEEP_LEASE_DIR,/);
assert.ok(!resumeSleepTarget.includes('nativeValveAcquire'));

// The one dispatcher waits for the original pause worker only on EntryFailure.
requireNative('SG_ENTRY_RETRY_DELAYS_MS[] = {500ULL, 1000ULL, 2000ULL}');
requireNative('SG_PAUSE_READY_WAIT_MAX_MS = 2000ULL');
requireNative('SG_PAUSE_READY_POLL_MS = 50U');
const sleepSender = section('static SgSystemSleepRequestResult sgRequestSystemSleep(', 'static void sgMarkInternalSleepRequest(');
assert.match(sleepSender, /if \(mode==Mode::Hibernate\) return \{Outcome::Unsupported,ERROR_NOT_SUPPORTED\};[\s\S]*?sgPrepareSleepPrivilege\(result\)[\s\S]*?SetSuspendState\(FALSE,FALSE,FALSE\)/);
rejectNative('SendMessageTimeoutW(g_hwnd,WM_SYSCOMMAND,SC_MONITORPOWER,2,');
assert.match(section('static bool sgPrepareSleepPrivilege(', 'static SgSystemSleepRequestResult sgRequestSystemSleep('), /SE_SHUTDOWN_NAME/);
const retryDispatch = section(
  'static void sgDispatchSameModeRetry() {',
  'static void sgStartSleepRetry(',
);
assert.match(retryDispatch,
  /if \(g_sgTask\.retryKind == SgRetryKind::EntryFailure &&\s*g_sgPauseWorkCompletedGeneration\.load[\s\S]*?sgArmSleepRetryTimer\(SG_PAUSE_READY_POLL_MS,"pause-ready"\)[\s\S]*?return;[\s\S]*?if \(!g_sgAutomaticSleepBudget\.consume\(\)\)[\s\S]*?sgFinishSleepRetryFailure\("automatic-sleep-chain-limit"\);\s*return;[\s\S]*?sgMarkInternalSleepRequest\(kind\);[\s\S]*?constexpr auto retryRoute=ymcc::sleeprequest::Mode::ModernStandby;[\s\S]*?sgRequestSystemSleep\(\s*retryRoute,retryRoute,false,\s*&preparationObservation,retryGeneration,retryNotificationAtDispatch,retryHumanIntent,\s*priorWakeCycleCurrent,commitUnexpectedWakeRetry,restoreUnexpectedWakePreparation\)/,
  'pause wait and shared budget precede the single S0 retry route bound to its original observations');
assert.ok(retryDispatch.includes('if (request.accepted) return;'),
  'accepted SetSuspendState must wait for real Windows evidence');
const retryStart = section('static void sgStartSleepRetry(SgRetryKind kind, const char* reason,const ymcc::sleeprequest::CompletionWitness* originalSuccess,ULONGLONG originalLatestEntry,ULONGLONG originalEntryCutoff) {', 'static void sgObserveUnattributedSleepRetryFailure(');
const timerSchedule = section('static void sgScheduleNextSleepRetry(const char* reason) {', 'static void sgCancelEntryFailureRetry(');
assert.match(retryStart, /const auto entryCutoff=\(originalSuccess\|\|originalEntryCutoff\) \? originalEntryCutoff : \(std::max\)\(\{[\s\S]*?\}\);[\s\S]*?g_sgTask\.retryEntryFileTime=entryCutoff;[\s\S]*?stopPowerResumeWatchdog\(\);\s*closeHardwareWriteGate\(/,
  'bind the original Windows entry cutoff before admission effects can overlap a successor');
assert.match(retryStart, /const auto latestEntry=originalSuccess \? originalLatestEntry :[\s\S]*?sgDeferRetryAdmission\(kind,origin,success,latestEntry,entryCutoff\)/,
  'operation contention must preserve the first observed entry and cutoff');
const deferredAdmission = section('static void sgDeferRetryAdmission(', 'static bool sgResumeEntryObservationPresent(', classifier);
assert.match(deferredAdmission, /g_sgRetryAdmissionHandoff=\{kind,generation,origin,latestEntry,entryCutoff,success,power\};[\s\S]*?sgStartSleepRetry\(pending\.kind,"operation-completed-original-retry",&pending\.success,pending\.latestEntry,pending\.entryCutoff\);/,
  'the existing Ready handoff must carry the original entry witness through continuation');
assert.doesNotMatch(timerSchedule, /retryEntryFileTime\s*=/, 'the first timer and later rearms cannot adopt a successor entry');
rejectNative('retry-confirm-timeout');

// Physical path 1: original 506 or an owned retry, bounded to 30 seconds.
requireNative('SG_S0_ENTRY_FAILURE_WINDOW_MS = 30000ULL');
const entryFence = section('static bool sgKernelPowerWakePredatesLatestEntry(', 'static bool sgSleepTimeoutDeferReentryPublication(', readSource('native/sleep_timeout_native.inc'));
assert.match(entryFence, /g_sgLatestSleepEntryFileTime\.load\(std::memory_order_acquire\)/);
assert.match(entryFence, /g_sgKernelCycles\.latest\(\)\.entry/);
assert.match(entryFence, /if\(at>=latest\)return false;/);
const entryWindow = section('static bool sgEntryFailureWindowEligible(ULONGLONG nowTick) {', 'static void sgArmMonitorEntryFailureTimer(');
assert.match(entryWindow, /!ownedRetry &&[\s\S]*?g_sgLatestUserSleepEntryFileTime\.load\(std::memory_order_acquire\)!=intent \|\|\s*g_sgLastKernel506EventFileTime\.load\(std::memory_order_acquire\)!=intent \|\|\s*g_sgLastKernel506Reason\.load\(std::memory_order_acquire\)!=1 \|\|\s*(?:\/\/[^\n]*\n\s*)?sgKernelPowerWakePredatesLatestEntry\(0,intent,nullptr\)/,
  'unowned entry-failure repair must match the current physical 506, not a provisional or superseded origin');
assert.match(entryWindow, /\(now-request\)\/10000ULL <= SG_S0_ENTRY_FAILURE_WINDOW_MS/);
assert.match(entryWindow, /wakeReason >= 0 && wakeReason != 1 && wakeReason != 20 &&\s*sgEntryFailureWindowEligible\(nowTick\)/);
requireNative('sgStartSleepRetry(SgRetryKind::EntryFailure, "s0-kernel-entry-failure", nullptr, 0, wakeAt)');
requireNative('sgObserveUnattributedSleepRetryFailure("s0-retry-entry-failure",wakeReason,wakeAt)');
const s0Wake = section('case WM_SG_S0_WAKE:', 'case WM_SG_S4_WAKE:');
const kernelCompletion = section('static DWORD WINAPI sgKernelPowerEventCallback(', 'const auto observe = [&](const char* stage');
assert.match(kernelCompletion, /const ULONGLONG observedAt = sgNowFileTime\(\);[\s\S]*?const bool originalTimeValid = eventFileTime != 0 && eventFileTime <= observedAt;/,
  'completion time must be validated against the original callback clock');
assert.match(kernelCompletion, /const bool originalEntry\s*=\s*entering && originalTimeValid;/,
  'only a valid original 506 may qualify as a kernel entry');
for (const [eventId, guard] of [[506, 'originalEntry'], [507, 'leaving && originalTimeValid']] as const) {
  const reason = `g_sgLastKernel${eventId}Reason`;
  const time = `g_sgLastKernel${eventId}EventFileTime`;
  const pair = `${reason}\\.store\\(reason, std::memory_order_release\\);` +
    `\\s*${time}\\.store\\(eventFileTime, std::memory_order_release\\);`;
  const write = `(?://[^\\n]*\\n\\s*)*std::lock_guard lock\\(g_sgOriginalWakeDeliveryMutex\\);\\s*` +
    `if \\(eventFileTime > ${time}\\.load\\(std::memory_order_acquire\\)\\) \\{\\s*${pair}\\s*\\}\\s*\\}`;
  assert.match(kernelCompletion, new RegExp(`if \\(${guard}\\) \\{\\s*${write}`),
    `retry cache ${eventId} must keep the validated original reason/time pair without regressing the boundary`);
  for (const field of [reason, time]) {
    assert.equal(kernelCompletion.split(`${field}.store(`).length - 1, 1,
      `retry cache ${field} must not have an unguarded second writer in the callback`);
  }
}
assert.match(kernelCompletion, /if \(leaving && originalTimeValid\) \{\s*try \{\s*sgSleepTimeoutObserveCompleted\(residency,eventFileTime,callbackGeneration,reason\);/,
  'a future-at-ingress 507 must not become a completed session after parsing');
assert.match(kernelCompletion, /if\(leaving\)sgSleepTimeoutRecordKernel\(eventId,reason,originalTimeValid\?eventFileTime:0,callbackGeneration,continuingTransition,/,
  'invalid originals must not establish a kernel exit time');
assert.match(s0Wake, /const auto hasOriginalButtonWake=\[&\] \{\s*return g_sgKernelCycles\.originalButtonWakeCurrent\(eventFileTime,fanDeliveryGeneration\);\s*\};/);
assert.match(s0Wake, /const auto originalWakeForReceipt=eventFileTime && eventFileTime<=sgNowFileTime\(\) &&\s*hasOriginalButtonWake\(\) \? eventFileTime : 0ULL;\s*g_sgAutomaticSleepBudget\.confirmedOriginalUserWake\(originalWakeForReceipt\);/);
assert.match(s0Wake, /sgRecordFact\("s0-user-wake-accepted", \{\{"eventFileTime100ns",originalWakeForReceipt\}/);
assert.ok(
  s0Wake.indexOf('if (entryFailure) {') >= 0 &&
  s0Wake.indexOf('if (entryFailure) {') <
    s0Wake.indexOf('g_sgLastS0WakeReason == 5'),
  'EntryFailure must win before Reason=5 processing',
);

// Physical path 2: sleep age >= 120 seconds + actual resume; button wakes cancel.
requireNative('SG_USER_STANDBY_DEVICE_DELAY_MS = 120000ULL');
requireNative('SG_NON_USER_WAKE_CLASSIFY_MS = 2000ULL');
requireNative('sgArmNonUserWakeGuard("sleep-trigger")');
requireNative('sgObserveNonUserWake("pbt-resume-suspend")');
requireNative('sgObserveNonUserWake("pbt-resume-automatic")');
requireNative('sgObserveNonUserWake("kernel-power-507-non-power-button",eventFileTime)');
assert.match(section('static bool sgUserWakeCancelsSleepIntent(', 'static bool sgPrepareSleepPrivilege('), /if \(buttonWake != 0 && buttonWake >= intent\) return true;/);
requireNative('g_sgTask.unexpectedWakeConsumed = true;');
requireNative('sgStartSleepRetry(SgRetryKind::UnexpectedWake, "external-device-wake")');
const externalEvaluate = section(
  'static void sgEvaluateExternalDeviceWake()',
  'static void sgNoteExternalDeviceNodeChange()',
);
assert.ok(!externalEvaluate.includes('g_sgRepairEligible'));
assert.ok(!externalEvaluate.includes('g_sgTask.mode'));
assert.ok(externalEvaluate.includes('g_sgTask.unexpectedWakeConsumed'));
const deviceChange = section('case WM_DEVICECHANGE:', 'case WM_KEYDOWN:');
assert.ok(deviceChange.includes('DBT_DEVNODES_CHANGED'));
assert.ok(deviceChange.includes('sgNoteExternalDeviceNodeChange();'));
const acdcOnly = section(
  'static void sgNoteExternalDeviceAcDcChange()',
  'static void sgNoteExternalDeviceKernel507Reason5(ULONGLONG originalExit)',
);
assert.ok(!acdcOnly.includes('sgEvaluateExternalDeviceWake();'),
  'AC/DC alone must remain diagnostic-only');

// Automatic wake never restores the lease. Explicit user/S4/query-cancel/failure does.
requireNative('sleep automatic wake held for explicit user resume');
requireNative('handlePowerResumeNotification(SgWork::WakeSuspend, "resume_suspend")');
requireNative('sgAbortSleepIntent("s0-user-power-button-wake", eventFileTime)');
assert.match(section('case WM_SG_S4_WAKE:', 'case WM_POWERBROADCAST:'), /originalWake=static_cast<ULONGLONG>\(l\)[\s\S]*?sgAbortSleepIntent\("kernel-s4-wake", originalWake\)/);
const queryRejected = section('else if (w == PBT_APMQUERYSUSPENDFAILED || w == PBT_APMQUERYSTANDBYFAILED) {', 'else if (w == PBT_APMRESUMEAUTOMATIC) {');
assert.match(queryRejected, /const auto rejectedAt=powerReceipt\.fileTime100ns;/);
assert.match(queryRejected, /!sgKernelPowerWakePredatesLatestEntry\(0,rejectedAt,nullptr\)/);
assert.match(queryRejected, /sgClearUnexpectedWake\("query-canceled", true, rejectedAt\);\s*if \(!queryFailureCurrent\(\)\) return TRUE;\s*sgAbortSleepIntent\("query-canceled", rejectedAt\);/);
const failureRecovery = section('static void sgFinishSleepRetryFailure(const char* reason,', 'static bool sgArmSleepRetryTimer(');
assert.match(failureRecovery, /if \(staleCleanup\(\)\) return;[\s\S]*?compare_exchange_strong\(\s*expectedIntent,0,[\s\S]*?sgQueueWork\(SgWork::WakeSuspend, generation\);/);

// Runtime boundaries (including old code-7/507 replays and the 120s edge)
// are covered by sleep_non_user_wake_selftest.py's production C++ fixtures.
// A stand-alone model must not call code 7 by itself a non-user wake.
const wakeObserver = section('static bool sgObserveNonUserWake(const char* source,', 'static void sgNoteExternalDeviceNodeChange()');
assert.match(wakeObserver, /if \(!originalExit && !g_sgNonUserWakeObserved\) return false;/,
  'a generic automatic/interactive resume cannot establish a new non-user wake');
const externalAge = section('static bool sgExternalDeviceWakeIntentAgeAt(', 'static bool sgExternalDeviceWakeIntentAge(');
assert.match(externalAge, /g_sgLatestUserSleepEntryFileTime\.load\(std::memory_order_acquire\)!=intentFileTime\)return false;/,
  'the ordinary non-user wake path must use a matching original physical-button entry');
assert.match(externalAge, /const ULONGLONG endFileTime = wakeFileTime >= intentFileTime \? wakeFileTime : nowFileTime;/,
  'delivery latency must not increase the age once the original exit timestamp is available');

console.log('sleep task policy source self-test: PASS');
