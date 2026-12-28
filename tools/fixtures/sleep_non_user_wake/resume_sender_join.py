"""Only the explicit original classification + actual sender integration leaf."""
from pathlib import Path
import hashlib
import json
import os
import re
import stat
import subprocess
import sys
import time

def verify_behavior_completion(text, choices, selected):
    output = text.splitlines()
    prefix = 'RESUME_SENDER_JOIN '
    terminals = [line for line in output if line.startswith(prefix)]
    if len(terminals) != 1 or output[-1] != terminals[0]:
        raise RuntimeError('missing, duplicate or misplaced joined behavior terminal')
    summary = json.loads(terminals[0][len(prefix):])
    expected = choices
    if selected:
        exact = selected.removeprefix('from:')
        expected = choices[choices.index(exact):] if selected.startswith('from:') else [exact]
    cases = summary.get('cases')
    if (summary.get('selectors') != expected or not isinstance(cases,list) or
        len(cases) != len(expected) or summary.get('count') != len(cases) or
        cases != [line[5:] for line in output if line.startswith('PASS ')] or
        summary.get('caseBindings') != [{'selector':selector,'case':case} for selector,case in zip(expected,cases)] or
        summary.get('realSystemSleep') is not False):
        raise RuntimeError('joined behavior completion receipt does not match the requested selection')
    return summary

def retire_joined_build(out, retain, result, names=('joined.exe', 'joined.obj'), *, allow_missing=False):
    # A fresh run owns only these two build leaves. Preserve source, dependency
    # graph, raw terminal evidence and the exact image/object identities.
    artifacts = []
    for name in names:
        file = out/name
        try:
            info = file.lstat()
        except FileNotFoundError:
            if allow_missing:
                continue
            raise
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or
                getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT or
                file.resolve(strict=True) != file):
            raise RuntimeError('unexpected fixture build artifact: '+str(file))
        with file.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        fingerprint = {'name':name, 'bytes':info.st_size, 'sha256':digest, 'retired':False}
        artifacts.append((file, info, fingerprint))
    result['buildArtifacts'] = [fingerprint for _, _, fingerprint in artifacts]
    if not retain:
        for file, info, fingerprint in artifacts:
            current = file.lstat()
            if (file.resolve(strict=True) != file or not os.path.samestat(info, current) or
                    current.st_nlink != 1 or current.st_mtime_ns != info.st_mtime_ns or current.st_size != info.st_size):
                raise RuntimeError('fixture build artifact changed before cleanup: '+str(file))
            file.unlink()
            fingerprint['retired'] = True


def run(c, prepared):
    started = time.perf_counter()
    p, f, h, checks, binding = prepared
    args, source, function = c['args'], c['source'], c['function']
    selected = args.resume_sender_case
    choices = re.findall(r'^\s*run\("([a-z0-9-]+)",', Path(__file__).with_suffix('.inc').read_text(encoding='utf-8'), re.M)
    if len(choices)!=168 or len(set(choices))!=168:raise RuntimeError('joined case catalog changed')
    archives=[('archived-amd-usb4-order','amd_usb4_failure.json',50,2,'joinArchivedAmdOrder'),
              ('archived-amd-button-order','amd_power_button_wake.json',24,0,'joinArchivedButtonOrder'),
              ('archived-g3e-delayed-entry','g3e_usb4_delayed_entry.json',7,1,'joinArchivedG3E'),
              ('archived-intel-usb4-order','intel_usb4_failure.json',21,0,'joinArchivedIntelOrder')]
    archive_names=[item[0] for item in archives]
    archived=selected=='archived-field-orders' or selected in archive_names
    if selected=='archived-field-orders':selected='from:'+archive_names[0]
    exact = selected[5:] if selected and selected.startswith('from:') else selected
    if archived:choices.extend(archive_names)
    study=selected=='display-handoff-study'
    if study:choices.append(selected)
    if selected is not None and (not exact or exact not in choices):raise RuntimeError('unknown or empty joined selector')
    out = args.output.resolve()
    def write_owned(name, data):
        with (out/name).open('xb') as stream:stream.write(data)
    if (out/'JOIN-RESULT.json').exists() or (out/'joined.cpp').exists():
        raise RuntimeError('fresh joined evidence required')
    def replace_once(text, before, after):
        if text.count(before) != 1:
            raise RuntimeError('joined fixture anchor not unique: '+before[:100])
        return text.replace(before, after)
    if 'g_sleepPowerRedeliveryArmed' in f:
        declaration = re.findall(r'^static std::atomic<bool> g_sleepPowerRedeliveryArmed\{false\};', source, re.M)
        if len(declaration) != 1:
            raise RuntimeError('joined redelivery timer state declaration not unique')
        p += '\n' + declaration[0] + '\n'
    p = replace_once(p, '#include "sleep_request_fallback.h"', '#include "sleep_request_fallback.h"\n#include <powrprof.h>\n#include "sleep_power_observation.h"\n#include "input_host_shared_power.h"\n#include "sleep_static_wake_schedule.h"')
    a = p.index('struct SgSystemSleepRequestResult {')
    end = p.index('\n};', a)+3
    raw_start = source.index('struct SgSystemSleepRequestResult {')
    raw_end = c['braced'](c['masked'].index('{', raw_start))
    result_type = source[raw_start:raw_end]+';'
    p = p[:a]+result_type+p[end:]
    p = replace_once(p, 'void sgApplyLongSleepResumeGrace(ULONGLONG){}',
        'static std::function<void()> joinS4GraceHook;\nvoid sgApplyLongSleepResumeGrace(ULONGLONG){auto h=std::exchange(joinS4GraceHook,{});if(h)h();}')
    p = replace_once(p, ' if(current&&!current())return {};\n return sgResumeSleepTarget(expectedGen,false);',
        ' auto h=std::exchange(joinS4GameAdmissionHook,{});if(h)h();\n if(current&&!current())return {};\n return sgResumeSleepTarget(expectedGen,false);')
    p = replace_once(p, 'SgResumeResult sgResumeHibernateSleepTarget(ULONGLONG expectedGen',
        'static std::function<void()> joinS4GameAdmissionHook;\nSgResumeResult sgResumeHibernateSleepTarget(ULONGLONG expectedGen')
    # The actual old worker stops its timer after its final locked check.
    # Gate that OS leaf with a real other thread; no product predicate is replaced.
    kill='BOOL fakeKillTimer(HWND,UINT_PTR id){'
    assert p.count(kill)==1
    p=p.replace(kill,'static void(*joinCleanupHook)()=nullptr;\n'+kill+
        'if(id==SG_RETRY_TIMER_ID&&joinCleanupHook){const auto action=joinCleanupHook;joinCleanupHook=nullptr;action();}')
    timer='UINT_PTR fakeSetTimer(HWND,UINT_PTR id,UINT delay,TIMERPROC){'
    timer_port='static bool joinTimerFail=false;static unsigned joinTimerCalls=0,joinTimerFailures=0,joinTimerPhase=0;static void(*joinTimerApiHook)()=nullptr;static void(*joinTimerFinishHook)()=nullptr;\n'
    timer_body='if(id==SG_RETRY_TIMER_ID){++joinTimerCalls;joinTimerPhase=static_cast<unsigned>(g_powerLifecycle.load());const auto hook=joinTimerApiHook;joinTimerApiHook=nullptr;if(hook)hook();if(joinTimerFail){joinTimerFail=false;++joinTimerFailures;timerDue=0;SetLastError(ERROR_NOT_ENOUGH_MEMORY);return 0;}}'
    p=replace_once(p,timer,timer_port+timer+timer_body)
    if 'struct SgSleepRetryFailureScope {' in source:
        timer_helper=function('sgArmSleepRetryTimer');assert f.count(timer_helper)==1
        finish_port='static void joinTimerFinishPort(const char* reason,const SgSleepRetryFailureScope* scope=nullptr){const auto hook=joinTimerFinishHook;joinTimerFinishHook=nullptr;if(hook)hook();sgFinishSleepRetryFailure(reason,scope);}'
        f=f.replace(timer_helper,finish_port+'\n#pragma push_macro("sgFinishSleepRetryFailure")\n#define sgFinishSleepRetryFailure joinTimerFinishPort\n'+timer_helper+'\n#pragma pop_macro("sgFinishSleepRetryFailure")\n')
        binding['retryTimerFinishBoundary']={'scopeTypeFromActualSource':True,'helperAndFinishBodiesUnrewritten':True,'helperCalleeNameMacroOnly':True,'yieldBeforeActualFinish':True,'sameScopePointerForwarded':True,'fullWndProcExecuted':False}
    injection = '''
bool joinInjectSuspendOnDispatch=false,joinInjectManualOnDispatch=false;
using JoinEndpointHook=void(*)();
static JoinEndpointHook joinRecoveryHook=nullptr,joinPrivilegeHook=nullptr,joinDispatchHook=nullptr,joinStartPublishedHook=nullptr,joinPowerReadHook=nullptr;
static JoinEndpointHook joinAfterCallHook=nullptr,joinRouteResultHook=nullptr,joinRetryResultHook=nullptr;
static JoinEndpointHook joinCleanupFactHook=nullptr,joinInitialArmHook=nullptr;
static JoinEndpointHook joinResumeIpcHook=nullptr;
static std::string joinCleanupFactEvent,joinCleanupFactSource;
static bool joinCleanupFactFired=false;
static void joinRunHook(JoinEndpointHook& slot){const auto action=slot;slot=nullptr;if(action)action();}
static DWORD WINAPI suspendResumeSubscriptionCallback(PVOID,ULONG,PVOID);
'''
    p = replace_once(p, 'void sgRecordFact(const char* e,const json& d=json::object()){facts.emplace_back(e,d);if(fixtureSleepFactHook)fixtureSleepFactHook(e);}', injection+'''
void sgRecordFact(const char* e,const json& d=json::object()){
 facts.emplace_back(e,d);
 if(fixtureSleepFactHook)fixtureSleepFactHook(e);
 if(std::string(e)=="sleep-request-dispatch")joinRunHook(joinDispatchHook);
 if(std::string(e)=="sleep-request-route-result")joinRunHook(joinRouteResultHook);
 if(std::string(e)=="sleep-retry-request")joinRunHook(joinRetryResultHook);
 if(joinCleanupFactHook&&std::string(e)==joinCleanupFactEvent&&
    (joinCleanupFactSource.empty()||d.value("source",std::string{})==joinCleanupFactSource)){
  joinCleanupFactFired=true;joinRunHook(joinCleanupFactHook);
 }

 if(joinInjectManualOnDispatch&&std::string(e)=="sleep-request-dispatch"){
  joinInjectManualOnDispatch=false;g_sgLastPowerButtonWakeEventFileTime=nowFile;g_sgOriginalPowerButtonWakeFileTime=nowFile;
 }
 if(joinInjectSuspendOnDispatch&&std::string(e)=="sleep-request-dispatch"){
  joinInjectSuspendOnDispatch=false;
  suspendResumeSubscriptionCallback(nullptr,PBT_APMSUSPEND,nullptr);
 }
}
''')
    p = replace_once(p,'SgSleepMode sgPowerButtonSleepMode(){++suspendLeafCalls;return suspendConfiguredMode;}',
        'static void(*joinButtonModeReadHook)()=nullptr;\n'
        'SgSleepMode sgPowerButtonSleepMode(){++suspendLeafCalls;const auto hook=joinButtonModeReadHook;joinButtonModeReadHook=nullptr;if(hook)hook();return suspendConfiguredMode;}')
    p = replace_once(p,'void ipc_emit(const char*,const json&){++suspendLeafCalls;}',
        'void ipc_emit(const char* event,const json&){++suspendLeafCalls;if(std::string_view(event)=="power.resuming")joinRunHook(joinResumeIpcHook);}')
    p = replace_once(p,
        'bool sgBeginWakeGameRecovery(ULONGLONG g,const SgWorkItem* =nullptr){(void)sgResumeSleepTarget(g,true);return true;}',
        'bool sgBeginWakeGameRecovery(ULONGLONG g,const SgWorkItem* =nullptr){(void)sgResumeSleepTarget(g,true);joinRunHook(joinRecoveryHook);return true;}')
    p = replace_once(p, 'void stopPowerResumeWatchdog(){++suspendLeafCalls;}', 'void stopPowerResumeWatchdog(){++suspendLeafCalls;joinRunHook(joinStartPublishedHook);}')
    p = replace_once(p, 'void closeHardwareWriteGate(const char*){++suspendLeafCalls;}',
        'static JoinEndpointHook joinDirectWakeGateHook=nullptr;\n'
        'void closeHardwareWriteGate(const char* reason){++suspendLeafCalls;'
        'const std::string_view name(reason);if(name=="entry-failure-retry"||name=="unexpected-wake-retry")joinRunHook(joinInitialArmHook);'
        'if(name=="s0-resume-auto"||name=="s0-resume-user"){g_sharedPowerSuspendSerial.fetch_add(1);joinRunHook(joinDirectWakeGateHook);}}')
    p = replace_once(p, 'static void sleepRecoveryAutoArm(unsigned long long){}',
        'static unsigned joinAutoArmCalls=0;\nstatic void sleepRecoveryAutoArm(unsigned long long){++joinAutoArmCalls;}')
    # Abort is a port here; inject the state visible on return, before journal readback.
    p = 'static void (*joinAfterAbort)()=nullptr;\n'+p
    abort_tail='++abortCount;sgStopSleepRetry();sgRealWake("resume_suspend",generation,nullptr);g_powerLifecycle=PowerLifecycle::Ready;}'
    p = replace_once(p, abort_tail, abort_tail[:-1]+'if(auto hook=std::exchange(joinAfterAbort,nullptr))hook();}')
    sender = function('sgRequestSystemSleep')
    wake_age = re.findall(r'^static bool sgExternalDeviceWakeIntentAge\([^;{}]*\);$', source, re.M)
    assert len(wake_age)==1, 'actual wake intent age declaration not unique'
    at = source.index('static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* output,uint32_t bytes) noexcept {')
    reader = source[at:c['braced'](c['masked'].index('{', at))]
    # Actual input phases/capture/current are retained. This integration owns
    # no second power authority; its scalar facts are the original fixture's.
    ports = '''
namespace ymcc::powerSource {
struct Snapshot { bool readable=true, known=true; int ac=1; std::uint64_t revision=1; };
static unsigned joinSourceSnapshotsUntilHook=0;
static Snapshot joinSourceSnapshot;
static JoinEndpointHook joinFinalSourceSnapshotHook=nullptr;
static Snapshot snapshot(){
 if(joinSourceSnapshotsUntilHook && --joinSourceSnapshotsUntilHook==0)joinRunHook(joinFinalSourceSnapshotHook);
 return joinSourceSnapshot;
}
}
std::atomic<uint64_t> g_sharedPowerPublicationRevision{1};
static bool hardwareWriteAllowed();
static bool joinPowerReadEndpoint(){joinRunHook(joinPowerReadHook);return hardwareWriteAllowed();}
static bool sgUserWakeCancelsSleepIntent(ULONGLONG,ULONGLONG);
static bool sgAbnormalPermitted(){return false;}
static bool sgAbnormalDispatchReady(){return false;}
static bool sgPrepareSleepPrivilege(SgSystemSleepRequestResult& result){result.privilegeRequired=true;result.shutdownPrivilegeEnabled=true;joinRunHook(joinPrivilegeHook);return true;}
static int joinSenderCapsOverride=-1;
static unsigned joinCapsUntilButtonChange=0;
static DWORD joinSuspendError=ERROR_ACCESS_DENIED;
static BOOLEAN WINAPI joinCapabilities(PSYSTEM_POWER_CAPABILITIES value){
 if(joinCapsUntilButtonChange && !--joinCapsUntilButtonChange)suspendConfiguredMode=SgSleepMode::S4;
 *value={};
 if(joinSenderCapsOverride>=0){value->AoAc=joinSenderCapsOverride==0;value->SystemS3=true;return joinSenderCapsOverride!=2;}
 value->AoAc=platformAoAc;value->SystemS3=!platformAoAc;return platformCapsKnown;
}
static BOOLEAN WINAPI joinSuspend(BOOLEAN hibernate,BOOLEAN force,BOOLEAN disableWake){
 if(hibernate||force||disableWake)throw std::runtime_error("original suspend args changed");
 ++requestCount;joinRunHook(joinAfterCallHook);if(requestAccepted){timerDue=0;return TRUE;}SetLastError(joinSuspendError);return FALSE;
}
static JoinEndpointHook joinRetryBeforePreparationHook=nullptr;
void revokeSharedPowerMirrors(){joinRunHook(joinRetryBeforePreparationHook);} // Registry effects are covered elsewhere.
static std::function<void()> joinKernelDuringSharedPublication;
namespace joinMedia {
static unsigned downloads=0,servers=0,publications=0,battery=0,overlay=0,projections=0;
struct Server {void sleepChanged(){++servers;}};
static Server server;
static std::atomic<Server*> g_sharedGameMediaServer{&server};
static void notifySharedMediaDownloadsPower(){++downloads;}
static void queueSharedPowerPublication(HWND){++projections;}
static void steamOverlayStartupIdentityPublished(){++overlay;}
static void sharedPowerProjectionConsumerFailed(const char*){throw std::runtime_error("publication failed");}
namespace ymcc::batterycharge {static void notifySystemPower(){++battery;}}
struct Mirror {void advancePublication(std::atomic<uint64_t>& revision){++revision;++publications;}};
static Mirror g_recoveryPowerBoundary;
static std::atomic<uint64_t> g_sharedPowerPublicationRevision{0};
static void publishSharedPowerLifecycle(const char*,bool=false);
'''+function('notifySharedMediaSleepPower',noexcept=True)+'\n'+function('publishSharedPowerLifecycle')+'''
}
static unsigned joinMediaEntryHints=0,joinMediaQuietEntries=0;
void publishSharedPowerLifecycle(const char* source,bool suppressDownloadWake=false){
 ++softwareReadyNotices;
 joinMedia::publishSharedPowerLifecycle(source,suppressDownloadWake);
 if(std::string_view(source)=="native-kernel-wake-fact"){
  if(suppressDownloadWake)++joinMediaQuietEntries;else ++joinMediaEntryHints;
 }
 if(std::string_view(source)=="native-kernel-wake-fact"){
  auto hook=std::exchange(joinKernelDuringSharedPublication,{});if(hook)hook();
 }
}
'''
    # softwareReadyNotices is already defined at the end of the original
    # classification preamble. Move only that declaration before these ports.
    p = replace_once(p, 'unsigned softwareReadyNotices=0;', '')
    ports = 'unsigned softwareReadyNotices=0;\n'+ports+'\n#pragma push_macro("hardwareWriteAllowed")\n#define hardwareWriteAllowed joinPowerReadEndpoint\n'+reader+'\n#pragma pop_macro("hardwareWriteAllowed")\n#pragma push_macro("GetPwrCapabilities")\n#pragma push_macro("SetSuspendState")\n#undef GetPwrCapabilities\n#undef SetSuspendState\n#define GetPwrCapabilities joinCapabilities\n#define SetSuspendState joinSuspend\n'+wake_age[0]+'\n'+sender+'\n#pragma pop_macro("SetSuspendState")\n#pragma pop_macro("GetPwrCapabilities")\n'
    fake_start = p.index('SgSystemSleepRequestResult sgRequestSystemSleep(')
    fake_end = p.index('} // mockSleepSenderEnd', fake_start)+len('} // mockSleepSenderEnd')
    fake = p[fake_start:fake_end]
    p = replace_once(p, fake, '#define YMCC_JOINED_SOURCE_RECEIPT 1\n'+ports)

    # Bind only the actual header admission prefix, not PID/recovery IO below it.
    header_path=args.source.parent/'wake_game_recovery.h'
    header_bytes=header_path.read_bytes();header=header_bytes.decode('utf-8-sig')
    signature='static bool sgBeginWakeGameRecovery(unsigned long long generation,const SgWorkItem* delivery=nullptr) {'
    if header.count(signature)!=1:raise RuntimeError('wake recovery admission signature changed')
    begin=header.index(signature);body=begin+len(signature)
    end=header.index('    sgCancelWakeGameRecoveryUnlocked("new-user-wake");',body)
    prefix=header[body:end];masked_prefix=c['mask_cpp'](prefix)
    focus_reader=re.escape('''const auto captureFocusPower = [generation] {
        ymcc::sleeppower::SharedPowerV1 power;
        if (!ymcc::sleeppower::capturePowerObservation(&readSharedSystemPower, power) ||
            power.generation != generation) return ymcc::sleeppower::SharedPowerV1{};
        return power;
    };''')
    boundary_guard=r'''const auto wakeSleepSequence = g_sleepPowerDispatch\.observedSleepBoundarySequence\(\);\s*
    const auto wakeSuspendSerial = g_sharedPowerSuspendSerial\.load\(std::memory_order_acquire\);\s*
    const std::pair<uint64_t,uint64_t> wakeBoundary\{wakeSleepSequence,wakeSuspendSerial\};\s*
    const auto queuedAt=delivery\?delivery->wakeGameQueuedFileTime:0ULL;\s*
    const auto original507=delivery\?delivery->wakeGameOriginal507:0ULL;\s*
    const auto classifiedAt = delivery \? delivery->wakeGameClassifiedAt : 0ULL;\s*
    const auto originalWake = original507 \? original507 : classifiedAt;\s*
    const SgZeroDispatchWakeBoundary zeroDispatchBoundary\{wakeBoundary, originalWake \? originalWake : queuedAt\};\s*
    const auto kernelCurrent=\[&\]\{return !delivery\|\|delivery->gameWakeKernelCurrent\(sgLatestKernelControlSuspendEntryFileTime\(\)\);\};\s*
    if\(\(delivery&&!delivery->wakeBoundaryMatches\(wakeSleepSequence,wakeSuspendSerial\)\)\|\|!kernelCurrent\(\)\)return false;\s*
    const auto stillAdmitted = \[&\] \{\s*
    const auto phase = g_powerLifecycle\.load\(std::memory_order_acquire\);\s*
    return generation == currentPowerGeneration\(\) && !g_exitRequested\.load\(\) &&\s*
    phase != PowerLifecycle::Suspending && phase != PowerLifecycle::Suspended &&\s*
    !sgSleepRetryActive\(\) && !g_sleepPowerDispatch\.pendingSuspend\(\) &&\s*
    wakeSleepSequence == g_sleepPowerDispatch\.observedSleepBoundarySequence\(\) &&\s*
    wakeSuspendSerial == g_sharedPowerSuspendSerial\.load\(std::memory_order_acquire\) && kernelCurrent\(\);\s*\};\s*
    '''+focus_reader+r'''\s*
    const auto latestEntry=sgLatestKernelControlSuspendEntryFileTime\(\);\s*
    const bool crossedKernelBoundary=!g_sgWakeRecovery\.gameWakeKernelCurrent\(latestEntry\);\s*
    const bool crossedSleepBoundary = crossedKernelBoundary \|\|\s*
    g_sgWakeRecovery\.crossedSleepBoundary\(wakeSleepSequence, wakeSuspendSerial\);\s*
    const bool duplicateGeneration = g_sgLastGameWakeGeneration == generation;\s*
    const bool rebuild = duplicateGeneration && g_sgZeroDispatchWakeBoundary &&\s*
        \(g_sgZeroDispatchWakeBoundary->notification != wakeBoundary \|\|\s*
         \(g_sgZeroDispatchWakeBoundary->kernelCutoff && latestEntry > g_sgZeroDispatchWakeBoundary->kernelCutoff\)\) &&\s*
        \(!sgWakeGameRecoveryCanWaitForNextWakeUnlocked\(\) \|\|\s*
         std::none_of\(g_sgWakeRecovery\.entries\.begin\(\), g_sgWakeRecovery\.entries\.end\(\),\s*
            \[\]\(const auto& e\) \{ return !e\.done; \}\)\);\s*'''
    boundary_guard=re.sub(r'\n +','',boundary_guard)
    guard=r'\s*std::lock_guard<std::mutex> opLock\(g_sgOpMtx\);\s*if\s*\([^{};]*\)\s*return false;\s*'+boundary_guard+r'if\s*\(duplicateGeneration && !rebuild\)\s*'
    final_guard=r'\s*if \(!stillAdmitted\(\)\) return false;\s*'
    if not re.fullmatch(guard+r'return true;'+final_guard,masked_prefix,re.S):
        # The same-generation continuation does not touch process IO, so
        # execute it with the original state types and counted NotifyWork port.
        if not re.fullmatch(guard+r'\{.*\}'+final_guard,masked_prefix,re.S):
            raise RuntimeError('wake recovery prefix is not exact initial opLock and return guard')
        declarations=re.search(r'^struct SgWakeRecoveryEntry \{.*?^static SgWakeRecoveryBatch g_sgWakeRecovery;$',header,re.M|re.S)
        pending=re.findall(r'^static std::atomic<bool> g_sgWakeRecoveryPending\{false\};$',source,re.M)
        parked=re.findall(r'^static std::atomic<bool> g_sgWakeRecoveryParked\{false\};$',header,re.M)
        if declarations is None or len(pending)!=1 or len(parked)!=1:
            raise RuntimeError('wake recovery continuation state declarations changed')
        p+='\n'+declarations[0]+'\n'+pending[0]+'\n'+parked[0]+'\n'
        for name in ('sgWakeGameRecoveryHasWork', 'sgWakeGameRecoveryCanWaitForNextWakeUnlocked'):
            if name+'(' in masked_prefix:
                p+='\n'+function(name,header)+'\n'
    last_wake=[line for line in header.splitlines() if re.fullmatch(r'static unsigned long long g_sgLastGameWakeGeneration = 0;',line)]
    zero_dispatch=re.findall(r'^struct SgZeroDispatchWakeBoundary \{[^{}]*^\};\s*^static std::optional<SgZeroDispatchWakeBoundary> g_sgZeroDispatchWakeBoundary;$',header,re.M)
    if len(last_wake)!=1 or len(zero_dispatch)!=1:raise RuntimeError('wake recovery last boundary declarations changed')
    if not re.search(r'^static std::mutex g_sgOpMtx;',p,re.M):
        operation=[line for line in source.splitlines() if re.fullmatch(r'static std::mutex g_sgOpMtx;[ \t]*(?://[^\r\n]*)?',line)]
        if len(operation)!=1:raise RuntimeError('actual operation mutex declaration missing for header prefix')
        p+='\n'+operation[0]+'\n'
    p='#include <optional>\n#include <utility>\n'+p+'\n'+last_wake[0]+'\n'+zero_dispatch[0]+'\n'
    admission_probe='static unsigned joinHeaderAdmissionCount=0;\n'+signature.replace('sgBeginWakeGameRecovery','joinActualWakeRecoveryAdmissionPrefix')+prefix+'    ++joinHeaderAdmissionCount;\n    return true;\n}\n'
    bom=3 if header_bytes.startswith(b'\xef\xbb\xbf') else 0
    header_binding={'source':'native/wake_game_recovery.h','sourcePath':str(header_path.resolve()),
        'sourceBytes':len(header_bytes),'sourceSha256':hashlib.sha256(header_bytes).hexdigest(),
        'prefixBeginByte':bom+len(header[:body].encode()),'prefixEndByte':bom+len(header[:end].encode()),
        'prefixBytes':len(prefix.encode()),'prefixSha256':hashlib.sha256(prefix.encode()).hexdigest(),'prefix':prefix,
        'signatureOriginal':signature,'onlySignatureNameChanged':True,'prefixBodyRewritten':False,
        'remainingRecoveryBody':'one counted terminal, not executed/extracted','fullGameRecoveryProven':False}
    binding['wakeRecoveryAdmissionPrefix']=header_binding

    # Retain original assertions/functions. Only add a counter, and replace the
    # default executable main with this declared smaller joined scenario set.
    checks = replace_once(checks, 'void check(bool ok,const char* why){if(!ok)throw std::runtime_error(why);}',
                          'unsigned joinAssertions=0;\nvoid check(bool ok,const char* why){++joinAssertions;if(!ok)throw std::runtime_error(why);}')
    main = checks.index('int main(int argc,char** argv){try{')
    extra=Path(__file__).with_name('timeout_observation_cases.inc').read_text(encoding='utf-8')
    checks = checks[:main]+extra+'\n'+admission_probe+'\n'+Path(__file__).with_suffix('.inc').read_text(encoding='utf-8')
    if study:
        # Only the research selector contains this mock handoff, never the
        # default suite, archived runs, or the shipping retry dispatcher.
        study_body=Path(__file__).with_name('display_handoff_study.inc').read_text(encoding='utf-8')
        entry='int main(int argc,char** argv){try{'
        signature='static void sgDispatchSameModeRetry() {'
        dispatch=f.index(signature)
        before_charge=f.index('// Charge before the OS call, including rejected requests.',dispatch)
        prefix=f[dispatch:before_charge]
        assert prefix.count(signature)==1 and 'sgRequestSystemSleep(' not in prefix
        assert 'sgSleepTimeoutDispatchPermitted()' in prefix and 'sgExternalDeviceWakeIntentAgeAt(' in prefix
        trial=prefix.replace(signature,'static void studyDispatchPrefix() {',1)+'studySubmit(kind,retryHumanIntent,retryEntryAtDispatch,retryNotificationAtDispatch);\n}\n'
        study_body=replace_once(study_body,'// STUDY_DISPATCH',trial)
        checks=replace_once(checks,entry,study_body+'\n'+entry)
        anchor=' run("retry-timer-failure",joinRetryTimerFailure);'
        checks=replace_once(checks,anchor,' run("display-handoff-study",joinDisplayHandoffStudy);\n'+anchor)
        binding['displayHandoffStudy']={'modelOnly':True,'productionDispatcherExecuted':False,'admissionPrefixSha256':hashlib.sha256(prefix.encode()).hexdigest(),
           'realSystemSleep':False,'sha256':hashlib.sha256(study_body.encode()).hexdigest()}
    if archived:
        replay=Path(__file__).with_name('archived_wake_join.inc').read_text(encoding='utf-8')
        declarations=[]; results=[]; registrations=[]
        for i,(label,filename,count,expected,entry) in enumerate(archives):
            path=Path(__file__).with_name(filename); raw=path.read_bytes(); trace=json.loads(raw)
            expected_key='expectedWakeCyclesAfterFix' if label=='archived-g3e-delayed-entry' else 'expectedWakeCycles'
            assert trace[expected_key]==expected and len(trace['events'])==count
            packed=json.dumps(trace,ensure_ascii=True,separators=(',',':'))
            assert ')FIELDjson"' not in packed
            declarations.append(f'static constexpr char originalFieldArchive{i}[]=R"FIELDjson({packed})FIELDjson";')
            registrations.append(f' try{{run("{label}",{entry});}}catch(const std::exception& e){{'
                f'++fieldFailures;std::cerr<<"ARCHIVE_ASSERTION {label}: "<<e.what()<<"\\n";}}')
            results.append({'selector':label,'path':str(path),'sha256':hashlib.sha256(raw).hexdigest(),
                'events':count,'historicalExpectedRequests':expected})
        main='int main(int argc,char** argv){try{'
        checks=replace_once(checks,main,'\n'.join(declarations)+'\n'+replay+'\n'+main)
        anchor=' if(!selectedCount){std::cerr<<"unknown or empty joined selector\\n";return 3;}'
        checks=replace_once(checks,anchor,' unsigned fieldFailures=0;\n'+'\n'.join(registrations)+
            '\n if(fieldFailures)return 2;\n'+anchor)
        binding['archivedFieldOrders']={'inputs':results,'replayDriverSha256':hashlib.sha256(replay.encode()).hexdigest(),
            'rawEventAndRecordedDeliverySeparate':True,'independentTimeoutRepairEnabled':False,'physicalSleep':False}
    # Execute the complete original WinEvt callback, with only rendering,
    # journal transport, posts and unrelated consumer leaves controlled.
    kernel_callback = function('sgKernelPowerEventCallback')
    if 'g_powerResumeReadyMx' in kernel_callback and 'std::mutex g_powerResumeReadyMx;' not in p:
        declaration = 'static std::mutex g_powerResumeReadyMx;'
        assert source.count(declaration) == 1
        p += '\n' + declaration + '\n'
    if 'g_sharedPowerRevocations.revoke()' in kernel_callback:
        p += '\nstatic ClassificationMirrorPort g_sharedPowerRevocations;\n'
    post_name='sgPostKernelWake' if 'sgPostKernelWake(' in kernel_callback else 'sgPostS4Wake'
    s4_post = function(post_name) if f'{post_name}(' in kernel_callback else ''
    kernel_constants = []
    for name in ['WM_SG_S0_INTENT','WM_SG_S0_WAKE','WM_SG_S4_WAKE']:
        matches = re.findall(r'^#define '+name+r'[^\r\n]*',source,re.M)
        if len(matches)!=1:raise RuntimeError('kernel callback constant not unique: '+name)
        kernel_constants.append(matches[0])
    for name in ['WM_FAN_KERNEL_POWER_FACT']:
        matches = re.findall(r'^static constexpr UINT '+name+r'[^\r\n]*',source,re.M)
        if len(matches)!=1:raise RuntimeError('kernel callback constant not unique: '+name)
        kernel_constants.append(matches[0])
    kernel_ports = r'''
#include "sleep_abnormal_resleep.h"

static std::function<void()> joinKernelAfterOriginalWake,joinKernelAfterConfirmedWake;
static std::function<void()> joinKernelAfterTimeoutRecord,joinKernelAfterEntryHighwater;
static void joinKernelPublishEntryHighwater(std::atomic<ULONGLONG>& marker,ULONGLONG at){
 sgPublishSleepEventTime(marker,at);
 auto hook=std::exchange(joinKernelAfterEntryHighwater,{});if(hook)hook();
}
static ymcc::sleeppower::KernelEntryAdmission joinKernelRecordTimeout(int id,int reason,ULONGLONG at,ULONGLONG generation,bool continuing=false,bool sessionEnded=false,
        ymcc::sleeppower::KernelCycleIdentity identity={},bool nativeSuspendBoundary=false,ymcc::sleeppower::AcSplitAccounting acSplit={}){
 const auto admission=sgSleepTimeoutRecordKernel(id,reason,at,generation,continuing,sessionEnded,identity,nativeSuspendBoundary,acSplit);
 auto hook=std::move(joinKernelAfterTimeoutRecord);joinKernelAfterTimeoutRecord=nullptr;if(hook)hook();
 return admission;
}

static void joinKernelPublishOriginalWake(ULONGLONG at,ULONGLONG generation){
 sgRecordOriginalButtonWake(at,generation);
 auto hook=std::move(joinKernelAfterOriginalWake);joinKernelAfterOriginalWake=nullptr;if(hook)hook();
}
namespace ymcc::abnormalsleep {
static void joinKernelPublishConfirmedWake(std::atomic<ULONGLONG>& marker,ULONGLONG at){
 publishConfirmedWake(marker,at);
 auto hook=std::move(::joinKernelAfterConfirmedWake);::joinKernelAfterConfirmedWake=nullptr;if(hook)hook();
}
}


static unsigned joinKernelProjectionPosts=0;
static void queueSharedPowerPublication(HWND window){
 if(window!=g_hwnd)throw std::runtime_error("foreign projection target");
 ++joinKernelProjectionPosts;
}
static unsigned joinKernelEvidenceBuilds=0;
static bool joinKernelEvidenceThrows=false;
static std::function<void()> joinKernelDuringEvidence;
namespace ymcc::sleep_residency {
static json joinKernelMakeEvidence(const std::string& xml){
 ++joinKernelEvidenceBuilds;if(joinKernelEvidenceThrows){joinKernelEvidenceThrows=false;throw std::runtime_error("controlled evidence construction fault");}
 auto hook=std::exchange(joinKernelDuringEvidence,{});if(hook)hook();
 return makeEvidence(xml);
}
}
static std::string joinKernelXml;
static std::function<void()> joinKernelBeforeJournal,joinKernelDuringAbnormal;
static unsigned joinKernelJournalPoints=0,joinKernelPosts=0,joinKernelOtherConsumers=0;
static std::vector<json> joinKernelHandoffRejections;
static unsigned joinKernelSteamNotifications=0;
static unsigned joinKernelFanPosts=0;
static ULONGLONG joinLastFanFact=0;
static unsigned joinKernelS0Posts=0;
static unsigned joinKernelOwnerLookups=0;
static DWORD WINAPI joinKernelOwnerLookup(HWND,LPDWORD){++joinKernelOwnerLookups;return 0;}
static ULONGLONG joinLastS0At=0;
static bool sgRenderKernelPowerEvent(EVT_HANDLE event,std::string& xml){
 if(event!=reinterpret_cast<EVT_HANDLE>(0xb01))throw std::runtime_error("unadmitted kernel event handle");
 xml=joinKernelXml;return true;
}
static unsigned joinKernelStaticScanCancellations=0;
static void sgStaticScanCancel(const char*){++joinKernelOtherConsumers;++joinKernelStaticScanCancellations;}
static void sgAbnormalPostCompleted(const std::string&,ULONGLONG){
 ++joinKernelOtherConsumers;auto hook=std::exchange(joinKernelDuringAbnormal,{});if(hook)hook();
}
static std::function<void()> joinKernelDuringSteamNotification;
static void sleepRecoveryAutoRecordKernelWake(ULONGLONG,int,int,int,ULONGLONG){
 ++joinKernelOtherConsumers;++joinKernelSteamNotifications;
 auto hook=std::exchange(joinKernelDuringSteamNotification,{});if(hook)hook();
}
static void joinKernelRecordFact(const char* event,const json& details){
 if(std::string(event)=="sleep-hibernate-handoff-ignored")joinKernelHandoffRejections.push_back(details);
 if(std::string(event)=="kernel-power"){
  ++joinKernelJournalPoints;auto hook=std::move(joinKernelBeforeJournal);joinKernelBeforeJournal=nullptr;if(hook)hook();
 }
 sgRecordFact(event,details);
}
static bool joinFailNextButtonPost=false;
static unsigned joinReplayedButtons=0;
static LRESULT joinSendButton(HWND window,UINT message,WPARAM argument,LPARAM at){
 if(window!=g_hwnd||message!=WM_SG_S0_WAKE||argument!=1)throw std::runtime_error("unexpected redelivery");
 ++joinReplayedButtons;
 return handle507Native(argument,at);
}
static BOOL WINAPI joinKernelPost(HWND window,UINT message,WPARAM,LPARAM value){
 if(window!=g_hwnd)throw std::runtime_error("foreign callback post target");
 if(message==WM_FAN_KERNEL_POWER_FACT){
  if(!value)throw std::runtime_error("missing Fan kernel fact");
  joinLastFanFact=static_cast<ULONGLONG>(value);++joinKernelFanPosts;
 }
 else if(message==WM_SG_S0_WAKE){
  joinLastS0At=static_cast<ULONGLONG>(value);++joinKernelS0Posts;
 }
 else if(message!=WM_SG_S0_INTENT&&message!=WM_SG_S0_WAKE&&message!=WM_SG_S4_WAKE)
  throw std::runtime_error("unadmitted callback post");
 ++joinKernelPosts;
 if(message==WM_SG_S0_WAKE&&std::exchange(joinFailNextButtonPost,false))return FALSE;
 return TRUE;
}
'''
    s4_window_lib = '\n#pragma comment(lib, "user32.lib")\n' if s4_post else ''
    ingress = ''
    if 'sgRenderKernelPowerIngress(' in kernel_callback:
        a=source.index('struct SgOriginalWakeDelivery {');b=source.index('static DWORD WINAPI sgKernelPowerEventCallback(',a)
        ingress=source[a:b]
    projection = function('sgOfferLateRetryWakeProjection') if 'sgOfferLateRetryWakeProjection(' in kernel_callback else ''
    if 'sgReofferRetainedLateRetryWakeProjection(' in kernel_callback:
        projection += '\n' + function('sgReofferRetainedLateRetryWakeProjection', noexcept=True)
    kernel = s4_window_lib+'\n'.join(kernel_constants)+'\n'+kernel_ports+projection+'\n'+ingress+'''
static std::function<void()> joinKernelAfterIngress;
static bool joinKernelAcceptIngress(PVOID replay, unsigned long long generation, int id, ULONGLONG at, SgKernelExitKind kind) {
 const bool accepted=sgAcceptKernelPowerIngress(replay,generation,id,at,kind);
 if(accepted){auto hook=std::exchange(joinKernelAfterIngress,{});if(hook)hook();}
 return accepted;
}
#define sgAcceptKernelPowerIngress joinKernelAcceptIngress
#pragma push_macro("sgSleepTimeoutRecordKernel")
#define sgSleepTimeoutRecordKernel joinKernelRecordTimeout
#pragma push_macro("publishConfirmedWake")
#pragma push_macro("sgRecordOriginalButtonWake")
#pragma push_macro("sgPublishSleepEventTime")
#define sgPublishSleepEventTime joinKernelPublishEntryHighwater
#define publishConfirmedWake joinKernelPublishConfirmedWake
#define sgRecordOriginalButtonWake joinKernelPublishOriginalWake
#pragma push_macro("makeEvidence")
#pragma push_macro("sgRecordFact")
#pragma push_macro("PostMessageW")
#undef sgRecordFact
#undef PostMessageW
#define makeEvidence joinKernelMakeEvidence
#define sgRecordFact joinKernelRecordFact
#define PostMessageW joinKernelPost
#define GetWindowThreadProcessId joinKernelOwnerLookup
'''+s4_post+'\n'+kernel_callback+'''
#undef GetWindowThreadProcessId
#undef sgAcceptKernelPowerIngress
#pragma pop_macro("PostMessageW")
#pragma pop_macro("sgRecordFact")
#pragma pop_macro("makeEvidence")
#pragma pop_macro("sgPublishSleepEventTime")
#pragma pop_macro("sgRecordOriginalButtonWake")
#pragma pop_macro("publishConfirmedWake")
#pragma pop_macro("sgSleepTimeoutRecordKernel")
'''
    drain=function('sgRedeliverS4Wake')
    kernel+='''
#pragma push_macro("SendMessageW")
#undef SendMessageW
#define SendMessageW joinSendButton
#define sgRedeliverS4Wake joinDrainButton
'''+drain+'''
#undef sgRedeliverS4Wake
#pragma pop_macro("SendMessageW")
'''
    binding['kernelPowerCallback']={'actualRedeliverySha256':hashlib.sha256(drain.encode()).hexdigest(),'actualBody':kernel_callback,'actualBodySha256':hashlib.sha256(kernel_callback.encode()).hexdigest(),
        'bodyAdaptations':0,'manualPublicationPorts':'wrappers execute the original generation-bound and monotonic publishers before one-shot interleave','eventRender':'exact XML fixture port','journal':'existing collected facts; synchronous controlled interleave before first journal',
        'posts':'counted, with one-shot 507 failure and original owner drain to handle507Native for button cancellation',
        'otherConsumers':'static inventory, abnormal followup and Steam witness are counted leaves','realWinEvtSubscription':False,'timeoutRecordPort':'actual record helper runs first, one-shot GUI interleave before original latest-entry atomic; callback body bytes unchanged, callee macro only'}
    if projection:
        binding['kernelPowerCallback']['actualLateRetryProjectionSha256']=hashlib.sha256(projection.encode()).hexdigest()
    if s4_post:
        binding['kernelPowerCallback']['actualS4PostSha256']=hashlib.sha256(s4_post.encode()).hexdigest()
    prefix_signature='static LRESULT CALLBACK WndProc(HWND h, UINT m, WPARAM w, LPARAM l) {'
    prefix_start=source.index(prefix_signature)+len(prefix_signature)
    prefix_end=source.index(';',prefix_start)+1
    first_statement=source[prefix_start:prefix_end]
    guard=re.match(r'\s*if\s*\(\s*m\s*>=\s*0xC000\s*&&\s*w\s*==\s*0\s*&&\s*l\s*==\s*0\s*&&\s*h\s*==\s*g_hwnd\s*\)\s*\{',c['masked'][prefix_start:prefix_end])
    leading_guard=''
    deferred=first_statement
    if guard:
        guard_end=c['braced'](prefix_start+guard.end()-1)
        leading_guard=source[prefix_start:guard_end]
        deferred=source[guard_end:source.index(';',guard_end)+1]
    supported=bool(re.fullmatch(r'\s*sgSleepTimeoutResumeDeferredReentry\(\);',c['mask_cpp'](deferred)))
    prefix=deferred if supported else ''
    # The maintenance guard cannot run for the timer message used by this replay.
    scope_proof='static_assert(WM_TIMER < 0xC000);' if leading_guard else ''
    prefix_port='static constexpr bool joinDeferredPrefixSupported='+('true' if supported else 'false')+';\nstatic void joinActualDeferredWndProcPrefix(){'+scope_proof+prefix+'}\n'
    binding['deferredOriginalWndProcPrefix']={'signature':prefix_signature,'actualFirstStatement':leading_guard or first_statement,'actualDeferredCall':deferred,'supported':supported,'onlyAddedWrapperName':not leading_guard,'priorGuardExcludedForMessage':'WM_TIMER' if leading_guard else None,'remainingWndProcExecuted':False}
    checks=replace_once(checks,'reset(pid);sgResetKernelPowerIntervalObservations();',
        'reset(pid);g_sgDisplayRetryOrigin=sgDisplaySent=sgDisplayGeneration=sgDisplayIntent=0;sgDisplayObservation={};g_sgLastKernel507Reason=-1;fixtureDisplayDue=fixtureDisplayCalls=0;sgResetKernelPowerIntervalObservations();')
    p=replace_once(p,'static LRESULT fixtureDisplayOnly(', 'static void(*joinDisplayReturnHook)()=nullptr;\nstatic LRESULT fixtureDisplayOnly(')
    p=replace_once(p,'++fixtureDisplayCalls;if(fixtureDuringHint)fixtureDuringHint();return 0;', '++fixtureDisplayCalls;if(fixtureDuringHint)fixtureDuringHint();auto returnHook=joinDisplayReturnHook;joinDisplayReturnHook=nullptr;if(returnHook)returnHook();return 0;')
    f=replace_once(f,'#define DefWindowProcW fixtureDisplayOnly','''static void(*joinDisplayPolicyHook)()=nullptr;
static SgSleepMode joinReadDisplayPolicy(){
 auto hook=joinDisplayPolicyHook;joinDisplayPolicyHook=nullptr;if(hook)hook();
 return sgPowerButtonSleepMode();
}
#define sgPowerButtonSleepMode joinReadDisplayPolicy
#define DefWindowProcW fixtureDisplayOnly''')
    f=replace_once(f,'#undef DefWindowProcW','#undef DefWindowProcW\n#undef sgPowerButtonSleepMode')
    checks=prefix_port+checks
    p+='\nstatic std::atomic<int> g_sgLastKernel507Reason{-1};\nstatic std::atomic<ULONGLONG> g_sgDisplayRetryOrigin{0};\n'
    cpp = p+'\n'+f+'\n'+h+'\n'+kernel+'\n'+checks
    encoded=cpp.encode('utf-8')
    if len(encoded)>16*1024*1024:
        raise RuntimeError('FIXTURE_STORAGE_FILE_BYTES: joined.cpp')
    write_owned('joined.cpp',encoded)
    binding.update({'selection':'resume-classification-sender-only','actualSender':sender,'actualReader':reader,
                    'actualSenderSha256':hashlib.sha256(sender.encode()).hexdigest(),
                    'actualReaderSha256':hashlib.sha256(reader.encode()).hexdigest(),
                    'senderBodyAdaptations':0,'actualCallbackCountedByOriginalFixture':True,
                    'compiledSha256':hashlib.sha256(cpp.encode()).hexdigest(),
                    'originalFieldScenarioAssertionsPreserved':True,'originalFieldDefaultInputsPreserved':True,'fieldOptionalDurationInput':True,'originalDefaultParentExecuted':False})
    write_owned('JOIN-TASK.json',(json.dumps(binding,ensure_ascii=False,indent=2)+'\n').encode('utf-8'))
    if args.prepare_only:
        result={'status':'PREPARED_NOT_RUN','selection':'resume-classification-sender-only',
                'requestedCase':selected,'source':str(out/'joined.cpp'),'sourceSha256':binding['compiledSha256'],
                'compiledThisRun':False,'processes':[]}
        write_owned('JOIN-RESULT.json',(json.dumps(result,indent=2)+'\n').encode('utf-8'))
        print(json.dumps(result))
        return 0
    repo = args.source.parent.parent
    sdk = Path(r'C:\Program Files (x86)\Windows Kits\10')
    vcvars = Path(r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat')
    def quote(value):
        value = str(value)
        if any(t in value for t in ['"','%','\r','\n']):raise RuntimeError('unsupported joined build path')
        return '"'+value+'"'
    include = ';'.join(str(sdk/'Include'/'10.0.26100.0'/name) for name in ['ucrt','shared','um','winrt','cppwinrt'])
    libs = ';'.join(str(sdk/'Lib'/'10.0.26100.0'/name/'x64') for name in ['ucrt','um'])
    template_path=Path(__file__).with_suffix('.cmd.in')
    template=template_path.read_text(encoding='utf-8')
    values={'VCVARS':quote(vcvars),'INCLUDE':include,'LIB':libs,
      'JSON_ROOT':quote(repo/'deps/json'),'NATIVE_ROOT':quote(repo/'native'),
      'CPP':quote(out/'joined.cpp'),'DEPENDENCIES':quote(out/'deps'/'joined.json'),
      'OBJECT':quote(out/'joined.obj'),'EXE':quote(out/'joined.exe')}
    build=re.sub(r'\{\{([A-Z_]+)\}\}',lambda match:values[match.group(1)],template)
    if '{{' in build:raise RuntimeError('joined recipe token unresolved')
    (out/'deps').mkdir(exist_ok=True)
    write_owned('build.cmd',build.replace('\r\n','\n').replace('\n','\r\n').encode('utf-8'))
    reuse=getattr(sys.modules.get('sitecustomize'),'_cfg',{}).get('joinedBuildReuse')
    result={'pass':False,'selection':'resume-classification-sender-only','processes':[],
            'compiledThisRun':reuse is None,'compileReference':None if reuse is None else reuse['authority']}
    def execute(name, command, timeout):
        t=time.perf_counter()
        try:
            child=subprocess.run(command,cwd=repo,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout,creationflags=subprocess.CREATE_NO_WINDOW)
        except subprocess.TimeoutExpired as error:
            write_owned(name+'.stdout.log',error.stdout or b'');write_owned(name+'.stderr.log',error.stderr or b'')
            result['processes'].append({'name':name,'exitCode':None,'elapsedMs':(time.perf_counter()-t)*1000,'timeoutMs':timeout*1000,'timedOut':True,'error':'TimeoutExpired','command':command})
            raise
        write_owned(name+'.stdout.log',child.stdout)
        if child.stderr:
            write_owned(name+'.stderr.log',child.stderr)
        result['processes'].append({'name':name,'exitCode':child.returncode,'elapsedMs':(time.perf_counter()-t)*1000,
                                    'timeoutMs':timeout*1000,'timedOut':False,'command':command,
                                    'stderrBytes':len(child.stderr)})
        return child
    try:
        if reuse is None:
            compile=execute('compile',[os.environ.get('ComSpec',r'C:\Windows\System32\cmd.exe'),'/d','/c',str(out/'build.cmd')],60)
            if compile.returncode:
                # A linker failure may have produced an object without an image.
                try:
                    retire_joined_build(out, args.retain_joined_build, result, allow_missing=True)
                except (OSError, RuntimeError) as error:
                    result['buildArtifactCleanupError'] = str(error)
                raise RuntimeError('joined actual source compile failed')
        else:
            if reuse.get('status')!='BUILD_REFERENCE':raise RuntimeError('joined build reference status invalid')
            for name,expected in [('joined.cpp',reuse['cppSha256']),('joined.exe',reuse['exeSha256']),('joined.obj',reuse['objectSha256'])]:
                if hashlib.sha256((out/name).read_bytes()).hexdigest()!=expected:
                    raise RuntimeError('joined build reference generated source or artifact changed: '+name)
        native=execute('behavior',[str(out/'joined.exe')]+([selected] if selected else []),5)
        result['nativeExitCode']=native.returncode
        text=native.stdout.decode('utf-8');lines=[line[len('RESUME_SENDER_JOIN '):] for line in text.splitlines() if line.startswith('RESUME_SENDER_JOIN ')]
        if len(lines)==1:result['native']=json.loads(lines[0])
        if archived:
            rows=[json.loads(line[len('ARCHIVED_WAKE '):]) for line in text.splitlines() if line.startswith('ARCHIVED_WAKE ')]
            result['archivedFieldOrders']=rows
            if native.returncode:result['error']='joined archive failed its historical request assertion or replay invariant'
        elif native.returncode:
            result['error']=f'joined behavior exited {native.returncode}'
        if native.returncode==0:
            result['native']=verify_behavior_completion(text, choices, selected)
            if archived:
                receipt_keys=('selector','events','historicalExpected')
                by_name={label:(label,count,expected) for label,_,count,expected,_ in archives}
                if ([tuple(row[key] for key in receipt_keys) for row in rows] !=
                    [by_name[label] for label in result['native']['selectors']] or
                    any(row['requests']!=(0 if row['selector']=='archived-g3e-delayed-entry' and
                        row.get('suspendTimeBasis')=='archived-ui-observation-only' else row['historicalExpected'])
                        or row['realSleep'] is not False for row in rows)):
                    raise RuntimeError('joined archive receipt disagrees with original fixture and selector')
            if reuse is None:
                retire_joined_build(out, args.retain_joined_build, result)
            result['pass']=True
        elif reuse is None and native.returncode == 2 and (
                native.stderr.startswith(b'ASSERTION: ') or (archived and any(
                    native.stderr.startswith(prefix) or b'\n'+prefix in native.stderr
                    for prefix in (f'ARCHIVE_ASSERTION {label}: '.encode('ascii') for label in archive_names)))):
            # The fixture reported a caught assertion and saved its terminal logs.
            # Retain build identities and honor requests to keep the binaries.
            try:
                retire_joined_build(out, args.retain_joined_build, result)
            except (OSError, RuntimeError) as error:
                result['buildArtifactCleanupError']=str(error)
    except Exception as error:result['error']=str(error)
    for process in result['processes']:
        if process.get('stderrBytes')==0:
            if result['pass']:
                process['emptyStderrOmitted']=True
            else:
                write_owned(process['name']+'.stderr.log',b'')
    result['elapsedMs']=(time.perf_counter()-started)*1000
    write_owned('JOIN-RESULT.json',(json.dumps(result,indent=2)+'\n').encode('utf-8'))
    if archived:
        behavior=(out/'behavior.stdout.log')
        if behavior.is_file():
            for line in behavior.read_text(encoding='utf-8',errors='replace').splitlines():
                if line.startswith(('ARCHIVED_WAKE ','ARCHIVED_AMD_VETO ','ARCHIVED_ENTRY_FAILURE_OFF ','ARCHIVED_FIRST_EXIT ','ARCHIVED_G3E_RECEIPT_CONTROL ')):print(line,file=sys.stderr)
    if not result['pass']:
        diagnostics=('compile.stderr.log','compile.stdout.log') if result.get('error')=='joined actual source compile failed' else ('behavior.stderr.log',)
        for name in diagnostics:
            diagnostic=out/name
            if diagnostic.is_file():print(diagnostic.read_bytes()[-8192:].decode('utf-8',errors='replace'),file=sys.stderr)
    print(json.dumps({'pass':result['pass'],'error':result.get('error'),'cases':result.get('native',{}).get('count')}))
    return 0 if result['pass'] else 1
