"""Compile original sleep accounting and source consumers with inert Windows ports.
No real ETW session, registry write, app, power or device action is performed.
"""
from pathlib import Path
import argparse,datetime,hashlib,json,os,re,runpy,shutil,stat,subprocess,sys,time
sys.stdout.reconfigure(encoding='utf-8')

def static_wake_parser_binding(native_text,main_text):
    """Bind exact production helpers, types and parser; no replacement parser model."""
    def section(text,start,end):
        assert text.count(start)==1 and text.count(end)==1,'static armed parser extraction boundary changed'
        return text[text.index(start):text.index(end)]
    conversions_start=main_text.index('static std::string W2U(const wchar_t*')
    conversions_end=main_text.index('\n}\n',main_text.index('static std::wstring U2W(',conversions_start))+3
    conversions=main_text[conversions_start:conversions_end]
    helpers=section(native_text,'inline std::wstring lower(','// Microsoft C/C++ argv quoting.')
    splitter=section(native_text,'inline std::string_view takeOutputLine(','// Never decode undocumented registry bit masks.')
    encoding=section(native_text,'    struct ProgressEncoding {','} progressEncoding;')+'};\n'
    overrides=section(native_text,'inline bool parseOverrides(','struct Node {')
    parser=section(native_text,'struct Node {','inline std::wstring property(')
    inventory_group=section(native_text,'    using Descriptions=', '    std::uint64_t deadline=GetTickCount64()+180000;')
    inventory_body=section(native_text,'    bool inventory(Inventory& out,', '    bool excludedPath(')
    inventory_ports = r"""
#include "sleep_static_wake_schedule.h"
#include <setupapi.h>
"""
    inventory_test = r"""
struct InventoryPropertyProbe {
    CollectionReadPace collectionReadPace;
    bool pacingCollection=true;
    unsigned cycleReads=0, failCycle=0;
    BOOL QueryThreadCycleTime(HANDLE,ULONG64* cycles) {
        ++cycleReads;
        *cycles=cycleReads%2 ? 100 : 80000100;
        return cycleReads!=failCycle;
    }
    std::wstring rawKey=L"@resource",changedKey;
    unsigned keys=0,localized=0;
    std::wstring indirectDescription(const wchar_t*) {
        ++keys;
        if(++reads==cancelAfter)allowed=false;
        return keys>1&&!changedKey.empty()?changedKey:rawKey;
    }
    unsigned admissions=0, reads=0, cancelAfter=0;
    bool allowed=true, instanceUnavailable=false;
    enum class RevokeAt { None, CloseDevices, EnumerateButton, CloseButtons };
    RevokeAt revokeAt=RevokeAt::None;
    unsigned deviceCloses=0, buttonOpens=0, buttonCloses=0, buttonDetailCalls=0, rootCalls=0;
    DWORD errorCode=ERROR_SUCCESS;
    const GUID systemButton{};
    bool time(std::string& e) const {if(!allowed)e="operation-canceled";return allowed;}
    bool paceCollectionRead(std::string& e) {++admissions;return time(e);}
    DWORD GetLastError() const {return errorCode;}
    std::string winError(const char* phase) const {return phase;}
    HDEVINFO SetupDiGetClassDevsW(const GUID* button,PCWSTR,HWND,DWORD) {
        if(button)++buttonOpens;
        return reinterpret_cast<HDEVINFO>(static_cast<ULONG_PTR>(button?2:1));
    }
    BOOL SetupDiEnumDeviceInfo(HDEVINFO,DWORD,PSP_DEVINFO_DATA) {
        errorCode=ERROR_NO_MORE_ITEMS;return FALSE;
    }
    BOOL SetupDiEnumDeviceInterfaces(HDEVINFO,PSP_DEVINFO_DATA,const GUID*,DWORD index,PSP_DEVICE_INTERFACE_DATA) {
        if(index){errorCode=ERROR_NO_MORE_ITEMS;return FALSE;}
        if(revokeAt==RevokeAt::EnumerateButton)allowed=false;
        return TRUE;
    }
    BOOL SetupDiGetDeviceInterfaceDetailW(HDEVINFO,PSP_DEVICE_INTERFACE_DATA,
            PSP_DEVICE_INTERFACE_DETAIL_DATA_W detail,DWORD,PDWORD size,PSP_DEVINFO_DATA device) {
        ++buttonDetailCalls;
        if(!detail){*size=128;return FALSE;}
        device->DevInst=42;return TRUE;
    }
    BOOL SetupDiDestroyDeviceInfoList(HDEVINFO handle) {
        const bool button=handle==reinterpret_cast<HDEVINFO>(2);
        if(button)++buttonCloses;else ++deviceCloses;
        if(revokeAt==(button?RevokeAt::CloseButtons:RevokeAt::CloseDevices))allowed=false;
        return TRUE;
    }
    CONFIGRET CM_Locate_DevNodeW(PDEVINST root,DEVINSTID_W,ULONG) {++rootCalls;*root=1;return CR_SUCCESS;}
    CONFIGRET CM_Get_Parent(PDEVINST parent,DEVINST,ULONG) {*parent=1;return CR_SUCCESS;}
    CONFIGRET CM_Get_Device_IDW(DEVINST dev, wchar_t* id, ULONG capacity, ULONG flags) {
        ++reads;
        if(reads==cancelAfter)allowed=false;
        if(dev!=42 || capacity!=MAX_DEVICE_ID_LEN || flags!=0)
            throw std::runtime_error("unexpected instance query");
        if(instanceUnavailable)return CR_FAILURE;
        constexpr wchar_t instance[]=L"fixture-instance";
        std::copy_n(instance,sizeof(instance)/sizeof(instance[0]),id);
        return CR_SUCCESS;
    }
    std::wstring property(HDEVINFO,SP_DEVINFO_DATA&,DWORD key) {
        ++reads;
        if(reads==cancelAfter)allowed=false;
        switch(key){
        case SPDRP_SERVICE:return L"service";
        case SPDRP_HARDWAREID:return L"hardware";
        case SPDRP_FRIENDLYNAME:return L"Friendly";
        case SPDRP_DEVICEDESC:++localized;return L"Description";
        }
        throw std::runtime_error("unexpected inventory property");
    }
"""+inventory_group+inventory_body+"};\n"
    return ('// Generated from exact production source definitions; no device/command APIs.\n'
            '#pragma once\n#define YMCC_STATIC_WAKE_NATIVE_PARSER_BOUND 1\n'
            '#include <windows.h>\n#include <cfgmgr32.h>\n#include <algorithm>\n#include <set>\n#include <sstream>\n#include <string>\n#include <vector>\n'+inventory_ports+
            '#include <map>\n#include <unordered_set>\n'
            'namespace ymcc { namespace staticwake { namespace native {\n'+conversions+helpers+splitter+overrides+parser+inventory_test+encoding+'\n}}}\n')

def capture_507_binding(source):
    """Exact original parse, completion observation and emission; unrelated callback work is omitted."""
    callback=source.index('static DWORD WINAPI sgKernelPowerEventCallback(')
    prepare='    const bool originalTimeValid = eventFileTime != 0 && eventFileTime <= observedAt;'
    parse='    json residency;\n    if(leaving){'
    prepare_end='    if(replay&&continuingTransition)return ERROR_SUCCESS;'
    complete='    // A confirmed completed session must revoke pending repair before journal'
    complete_end='    // Observation failures must not prevent the original wake from reaching the window.'
    emit='    if (leaving && residency.is_object()) observe("residency-journal", [&] {'
    emit_end='    if((leaving||entering)&&originalTimeValid)observe("long-screen-off-journal",[&]{'
    if emit_end not in source:
        emit_end='    if(leaving&&originalTimeValid)observe("long-screen-off-journal",[&]{'
    if emit_end not in source:
        emit_end='    observe("trace", [&] { traceLog("kernel power event id=%d reason=%s targetState=%d", eventId,'
    assert all(source.count(anchor)==1 for anchor in [prepare,parse,prepare_end,complete,complete_end,emit,emit_end]),'native507capture boundary changed'
    validity=source.index(prepare,callback)
    first,last=source.index(parse,callback),source.index(prepare_end,callback)
    settlement,settlement_end=source.index(complete,callback),source.index(complete_end,callback)
    emission,finish=source.index(emit,callback),source.index(emit_end,callback)
    journal=source.index('sgRecordFact("kernel-power",',callback)
    assert validity<first<last<=settlement<settlement_end<=journal<emission<finish,'native507 success must precede first journal'
    construction=source[first:last];completion=source[settlement:settlement_end];output=source[emission:finish]
    assert construction.count('ymcc::sleep_residency::makeEvidence(xml)')==1
    assert 'if (leaving && originalTimeValid)' in completion
    assert completion.count('sgSleepTimeoutObserveCompleted(residency,eventFileTime,callbackGeneration,reason);')==1
    assert 'sgSleepTimeoutObserveCompleted(' not in construction and 'makeEvidence(' not in completion
    assert output.count('sgRecordFact("s0-low-power-residency", residency);')==1
    assert 'makeEvidence(' not in output and 'sgSleepTimeoutObserveCompleted(' not in output
    hook='\n'.join([source[validity:validity+len(prepare)],construction,completion,output])
    slices=[{'begin':len(source[:a].encode()),'end':len(source[:b].encode()),'sha256':hashlib.sha256(source[a:b].encode()).hexdigest()}
            for a,b in [(validity,validity+len(prepare)),(first,last),(settlement,settlement_end),(emission,finish)]]
    return hook,{'source':'native/main.cpp','normalization':'utf8-sig-universal-newlines','slices':slices,'separator':'\n',
                 'bodyAdaptations':0,'constructorExecutionsPer507':1,'journalAndUnrelatedCallbackBodyExcluded':True}

started=time.perf_counter()
p=argparse.ArgumentParser()
output=p.add_mutually_exclusive_group(required=True)
output.add_argument('--output-dir',help='retain evidence in a new workspace directory')
output.add_argument('--ephemeral',action='store_true',help='run under the fixture scratch root and remove scratch on exit')
p.add_argument('--keep-build-files',action='store_true',help='retain EXE and OBJ after success or a source-drift-only rejection')
p.add_argument('--component-scope',choices=['all','abnormal','timeout','late-wake','export','static-wake-schedule'],default='all')
p.add_argument('--export-phase',choices=['query-output','query-finalization'],default=None)
p.add_argument('--prepare-only',action='store_true')
p.add_argument('--workspace-msvc',type=Path,help='workspace-local root containing vc/ and sdk/ for native fixtures')
p.add_argument('--workspace-sdk-version',default=None,help='SDK version in --workspace-msvc (required with that option)')
p.add_argument('--schedule-case',choices=["schedule-pool-exit-diag-active","schedule-pool-exit-diag-abandoned","schedule-pool-exit-diag-refusal-retry","schedule-pool-exit-crt-all-worker-handles","schedule-pool-exit-crt-first-direct","schedule-pool-exit-crt-empty-refusal-stop","schedule-pool-exit-crt-never-started-stop","schedule-pool-exit-crt-partial-wake","schedule-pool-exit-crt-partial-stop","schedule-pool-exit-crt-repeat-wake","schedule-pool-exit-crt-off-reenable","schedule-pool-exit-crt-tls-isolation","schedule-pool-exit-trace-format","schedule-pool-exit-trace-contention","schedule-pool-exit-timeout-retains","schedule-pool-exit-partial-actual-join","schedule-pool-exit-finite-complete","schedule-pool-exit-no-trace","schedule-pool-exit-infinite","schedule-pool-exit-idle-trace","schedule-pool-exit-empty-join",'schedule-pool-cold-off-reenable','schedule-pool-normal', 'schedule-pool-reserve-failure', 'schedule-pool-first-thread-failure', 'schedule-pool-partial-thread-failure', 'schedule-pool-partial-stop', 'schedule-pool-one-worker', 'schedule-pool-sixteen-workers', 'schedule-pool-worker-exception', 'schedule-pool-stop-drops-pending','schedule-admission-off-reenable','schedule-original', 'schedule-admission-normal', 'schedule-admission-queue-allocation', 'schedule-admission-queue-allocation-log-failure', 'schedule-admission-unavailable', 'schedule-admission-worker-log-failure', 'schedule-admission-worker-scan-failure', 'schedule-admission-stale-before-worker'],default=None)
p.add_argument('--mutation',choices=['none','hardware-zero-confirmed','missing-as-zero','callback-success-ignored','accepted-s4-shutdown','terminal-cleanup-removed','stale-evidence-permitted','previous-session-health-permitted','owned-intent-veto-lost','owned-budget-refilled','etw-loss-counters-ignored','etw-post-query-veto-ignored','etw-post-query-freshness-ignored','etw-terminal-health-dropped','stale-scan-start-accepted','conservative-arm-regressed','conservative-owned-regressed','global-snapshot-failure-retried','wake-armed-locale-regressed','late-wake-monitor-sender'],default='none');args=p.parse_args()
if bool(args.workspace_msvc)!=bool(args.workspace_sdk_version):p.error('local MSVC and SDK version must be supplied together')
if args.workspace_msvc and args.component_scope=='static-wake-schedule':p.error('local MSVC does not replace the static-schedule runner')
if args.export_phase is not None and (args.component_scope!='export' or args.mutation!='none' or args.prepare_only or args.schedule_case is not None):p.error('export phase requires exact export none scope')
project=Path(__file__).resolve().parents[1]
workspace=project.parents[2] if project.parent.name.lower()=='yemancc-source' and project.parents[1].name.lower()=='mainline' else project
output_scope=project/'tools/fixtures/sleep_residency/output_scope.py'
output_api=runpy.run_path(str(output_scope))
if args.ephemeral:
    if args.keep_build_files or args.prepare_only:
        p.error('--ephemeral cannot retain build files or prepared inputs')
    raise SystemExit(output_api['run_ephemeral'](p,workspace,args,Path(__file__).resolve(),'sleep-residency-'))
if any(c in str(project) for c in '"%\r\n'):
    p.error('unsupported command path')
def reserve_output():
    target=output_api['simulator_output'](p,workspace,args.output_dir)
    if output_api['standalone_output'](p,workspace,target,Path(__file__)):
        return target
    return output_api['reserve_output'](p,workspace,args.output_dir,parents=True)
def release_linked_object(stem):
    if not args.keep_build_files:
        return output_api['retire_native_wake_build'](p,workspace,out,stem=stem,linked_record=True)

def cleanup_build_files(receipt,stem,linked=None):
    if linked:
        receipt['removedBuildFiles']=[{key:row[key] for key in ('name','bytes','sha256')}
                                      for row in linked if row['retired']]
    source_drift_only=(receipt['status']=='failed' and receipt.get('mutation')=='none' and
        receipt.get('compileExit')==0 and receipt.get('runExit')==0 and
        receipt.get('sourceIdentityStable') is False and bool(receipt.get('sourceDrift')))
    compile_exit = receipt.get('compileExit', receipt.get('exit'))
    compile_failed = receipt.get('phase') == 'compile' and isinstance(compile_exit, int) and 0 < compile_exit < 256
    # Ordinary assertion failures already have a raw run log. Keep that evidence
    # and the fingerprints, not another runnable image and object by default.
    text_assertion_failed = (receipt.get('mutation') == 'none' and
                             any(line.startswith('CHECK_FAILED: ') for line in receipt.get('output', '').splitlines()))
    if (receipt.get('componentScope') == 'all' and receipt.get('mutation') == 'none' and
            receipt.get('output', '').rpartition('\n')[2].startswith('STATIC_WAKE_CHECK_FAILED: ')):
        text_assertion_failed = True
    schedule_assertion_failed = (receipt.get('componentScope') == 'static-wake-schedule' and
                                 bool(receipt.get('behaviorAssertionFailure')))
    behavior_failed = (receipt['status'] == 'failed' and receipt.get('compileExit') == 0 and
                       receipt.get('runExit') == 1 and (text_assertion_failed or schedule_assertion_failed))
    if args.keep_build_files or not (receipt['status'] == 'passed' or source_drift_only or compile_failed or behavior_failed):
        return
    receipt['buildCleanupReason'] = ('compile-failed' if compile_failed else 'behavior-assertion-failed' if behavior_failed
                                     else 'source-drift-only' if source_drift_only else 'passed')
    if linked:
        try:
            retired=output_api['retire_native_wake_build'](p,workspace,out,stem=stem,expected_executable=linked[0])
            receipt['removedBuildFiles'].insert(0,{key:retired[0][key] for key in ('name','bytes','sha256')})
        except (OSError,RuntimeError) as error:
            receipt['buildCleanupErrors']=[{'name':stem+'.exe','error':str(error)}]
            receipt['status']='failed'
        return
    def is_owned_leaf(file, info):
        return (stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and
                not getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT and
                file.resolve(strict=True) == file)

    for suffix in ('.exe', '.obj'):
        file = out / (stem + suffix)
        try:
            try:
                original = file.lstat()
            except FileNotFoundError:
                if compile_failed:
                    continue
                raise
            if not is_owned_leaf(file, original):
                raise OSError('unexpected fixture build output')
            with file.open('rb') as stream:
                if not os.path.samestat(original, os.fstat(stream.fileno())):
                    raise OSError('fixture build output replaced before hashing')
                digest = hashlib.file_digest(stream, 'sha256').hexdigest()
            current = file.lstat()
            if (not is_owned_leaf(file, current) or not os.path.samestat(original, current) or
                    current.st_size != original.st_size or current.st_mtime_ns != original.st_mtime_ns):
                raise OSError('fixture build output changed before cleanup')
            file.unlink()
            entry = {'name': file.name, 'bytes': original.st_size, 'sha256': digest}
            receipt.setdefault('removedBuildFiles', []).append(entry)
        except OSError as error:
            receipt.setdefault('buildCleanupErrors', []).append({'name': file.name, 'error': str(error)})
if args.component_scope=='static-wake-schedule':
    if args.mutation!='none':p.error('static schedule exact scope refuses unrelated mutations')
    out=reserve_output()
    raise SystemExit(runpy.run_path(str(project/'tools/fixtures/sleep_residency/static_wake_schedule_admission.py'))['run'](
        project,out,args.schedule_case or 'schedule-original',args.prepare_only,cleanup_build_files,release_linked_object))
if args.prepare_only or args.schedule_case is not None:p.error('schedule flags require exact static-wake-schedule scope')
if args.component_scope=='export' and args.mutation!='none':p.error('export exact scope supports only the independent none group')
if args.component_scope=='timeout' and args.mutation!='none':p.error('timeout exact scope supports only the independent none group')
if args.component_scope=='late-wake' and args.mutation not in ['none','late-wake-monitor-sender']:p.error('late-wake exact scope refuses unrelated mutations')
if args.mutation=='late-wake-monitor-sender' and args.component_scope!='late-wake':p.error('monitor negative requires exact late-wake scope')
late_enabled=args.component_scope=='late-wake' or (args.component_scope=='all' and args.mutation=='none')
exact_scope=args.component_scope in ['timeout','late-wake','export']
out=reserve_output()
cpp=project/'tools/sleep_residency_evidence_selftest.cpp'
# Export-only helper and actual adapter are compiled in both scopes, same execution.
export_inputs=[project/'native/sleep_export_diagnostics.h',project/'native/sleep_export_diagnostics_native.inc',project/'tools/fixtures/sleep_residency/sleep_export_harness.inc']
export_inputs += [project/name for name in ['native/log_ai_index.h', 'native/screen_touchpad_log_scope.h', 'native/log_export_evidence.h', 'native/buffered_domain_log.h', 'native/log_jsonl_boundary.h', 'native/diagnostic_log_epoch.h', 'tools/input_pipe_test_allocation_fault.h']]
export_inputs += [project/'native'/name for name in (
    'oem_key_catalog_log.h','hidhide_snapshot_target_log.h','log_snapshot_state.h','log_frequency_policy.h',
    'gamepad_backend_cost_json.h','gamepad_backend_cost.h','ui_gamepad_cycle_log.h','input_idle_scope.h',
    'input_signal_activity_log_scope.h','input_edge_log_scope.h','input_source_readback_log_scope.h',
    'virtual_adaptation_journal_scope.h','common_frame_log_scope.h','native_process_cost.h','monitor_detail_log.h',
    'virtual_signal_evidence.h','native_signal_window_log_scope.h','input_capture_recipe_log.h','input_callback_cost.h')]
# Identity is bound in every mutation; only none copies/compiles this independent group.
activity_inputs=[project/'native/sleep_activity_evidence.h',project/'native/sleep_activity_evidence_native.inc',project/'native/sleep_notification_evidence.h',project/'tools/fixtures/sleep_residency/sleep_activity_native_harness.inc']
timeout_inputs=[project/'native/sleep_timeout_policy.h',project/'native/sleep_timeout_native.inc',project/'native/sleep_kernel_cycle.h',project/'native/sleep_kernel_cycle_native.inc',project/'tools/fixtures/sleep_residency/sleep_timeout_native_harness.inc',project/'native/sleep_power_state.h',project/'native/sleep_power_observation.h',project/'native/sleep_power_dispatch.h']
late_inputs=[project/'tools/fixtures/sleep_residency'/name for name in ['latewake_cases.inc','win5_delayed_506_display_507.json','win5_continuing_507.json','win5_delayed_continuing_20261209.json','win5_delayed_s0_20261209.json','win5_long_display_20261209.json','win5_audio_display_20261211.json']]+[project/'tools/fixtures/sleep_non_user_wake/amd_rog_late_spontaneous_ac.json',project/'native/sleep_abnormal_resleep.h',project/'native/sleep_cancel_ready.h']
resume_classification_source=project/'native/sleep_resume_classification_native.inc'
copy_paths=[project/'native'/name for name in ['sleep_abnormal_resleep.h','sleep_abnormal_resleep_native.inc','sleep_abnormal_etw_native.inc','sleep_request_fallback.h','sleep_retry_budget.h']]
copy_paths += [project/'tools/fixtures/sleep_residency'/name for name in ['abnormal_native_harness.inc','cases.json']]
if args.component_scope=='all':
    copy_paths += [project/'native'/name for name in ['sleep_static_wake_policy.h','sleep_static_wake_receipt.h','sleep_static_wake_native.inc','sleep_static_wake_schedule.h','sleep_static_wake_schedule_native.inc']]
    copy_paths += [project/'native'/name for name in ['sleep_power_state.h','sleep_power_observation.h','sleep_power_revocation.h']]
    copy_paths += [project/'tools/fixtures/sleep_residency'/name for name in ['static_wake_harness.inc','static_wake_schedule_harness.inc']]
if exact_scope:
    copy_paths=[project/'native/sleep_request_fallback.h',project/'native/sleep_retry_budget.h']
if args.mutation=='none' or late_enabled:
    copy_paths += timeout_inputs
    if not exact_scope:copy_paths += activity_inputs
if late_enabled:copy_paths+=late_inputs
copy_paths += [cpp,project/'deps/json/json.hpp']
export_layout=args.mutation=='none' and args.component_scope not in ['timeout','late-wake']
if export_layout:
    copy_paths += export_inputs
else:
    # Shared and directed runs still need the declarations, not the export harness.
    copy_paths += [f for f in export_inputs if f.name in
                   ('sleep_export_diagnostics.h','log_snapshot_state.h','log_frequency_policy.h')]
    for name in ('sleep_kernel_cycle.h','sleep_timeout_policy.h'):
        dependency=project/'native'/name
        if dependency not in copy_paths:
            copy_paths.append(dependency)
header=project/'native/sleep_residency_evidence.h'
source_paths=[header,project/'native/main.cpp',Path(__file__).resolve(),output_scope,project/'tools/fixtures/hc_reviewed_calibration/toolchain.mjs',*copy_paths,*export_inputs,*activity_inputs,*timeout_inputs,*late_inputs]
if late_enabled:source_paths.append(resume_classification_source)
source_hashes={f:hashlib.sha256(f.read_bytes()).hexdigest() for f in source_paths}
late_payload=project/'tools/fixtures/sleep_non_user_wake/amd_rog_late_spontaneous_ac.json'
late_provenance=None
if late_enabled:
    payload=json.loads(late_payload.read_text('utf-8-sig'))
    assert payload['schemaVersion']==1 and payload['realPowerApiCallsAllowed'] is False
    assert source_hashes[late_payload]=='7fd2cc4f2c964935237fb209a2a60d9468fc0b3faffbb1d3a92a6685c4327377','reviewed late-wake payload identity changed'
    assert len(payload['sources'])==2 and sum(len(s['facts']) for s in payload['sources'])==59
    source_rows={s['id']:s for s in payload['sources']}
    for row in payload['sources']:
        assert row['selectedLineNumbers']==[f['line'] for f in row['facts']]
        assert len(set(row['selectedLineNumbers']))==len(row['facts'])
        assert all(re.fullmatch('[0-9a-f]{64}',row[k]) for k in ['archiveSha256','memberSha256'])
    checked=[]
    for case in payload['cases']:
        if case['origin']=='synthetic-control':
            assert case['sourceId'] is None and case['acDuringWholeSleep'] is True and case['acChanges']==0 and case['deviceChanges']==0
            checked.append({'id':case['id'],'origin':case['origin'],'physicalSource':False});continue
        source_row=source_rows[case['sourceId']];facts={f['line']:f['record'] for f in source_row['facts']}
        entry=facts[case['entryLine']]['details'];exit=facts[case['exitLine']]['details'];res=facts[case['residencyLine']]['details'];values=res['values']
        assert entry['eventId']==506 and entry['reason']==1 and entry['fileTime']==case['entryFileTime']
        assert exit['eventId']==507 and exit['reason']==case['reason'] and exit['reason']!=1 and exit['fileTime']==case['exitFileTime']
        parse=lambda x:datetime.datetime.strptime(x,'%Y-%m-%d %H:%M:%S.%f')
        elapsed=round((parse(exit['fileTime'])-parse(entry['fileTime'])).total_seconds()*1000)
        assert elapsed==case['elapsedFromFormattedKernelTimesMs']
        for key,field in [('durationUs','DurationInUs'),('softwareDripsUs','DripsResidencyInUs'),('hardwareDripsUs','HwDripsResidencyInUs'),('sleepEntered','SleepEntered')]:assert case[key]==values[field]
        assert case['durationUs']//1000==elapsed
        dispatch=facts[case['acDispatchLine']]['details'];old=facts[case['oldDispatchLine']]['details']
        assert dispatch['environment']['acLineStatus']==int(case['acAtDispatch']) and dispatch['accepted']==case['oldDispatchAccepted'] and dispatch['api']==case['oldApi'] and old['api']==case['oldApi']
        if 'acAtSourceLine' in case:assert facts[case['acAtSourceLine']]['details']['ac']==case['acAtWake']
        if 'manualWakeLine' in case:
            manual=facts[case['manualWakeLine']]['details'];assert manual['eventId']==507 and manual['reason']==1 and manual['fileTime']==case['manualWakeFileTime']
            assert facts[case['manualCancelLine']]['event']=='s0-sleep-retry-canceled-user-wake'
        assert case['acDuringWholeSleep']=='UNKNOWN'
        checked.append({'id':case['id'],'origin':case['origin'],'sourceId':case['sourceId'],'entryLine':case['entryLine'],'exitLine':case['exitLine'],'residencyLine':case['residencyLine'],'rawReason':exit['reason'],'rawDurationUs':values['DurationInUs'],'elapsedFromOriginalEventTimesMs':elapsed,'acAtDispatch':case['acAtDispatch'],'wholeSleepAc':'UNKNOWN'})
    assert len(checked)==3
    late_provenance={'payloadPath':str(late_payload.relative_to(project)).replace('\\','/'),'payloadSha256':source_hashes[late_payload],'factRecordsChecked':59,'archiveExtraction':'payload fact records previously hash-verified by owner; no repeated unzip or archive replay','cases':checked}
def fixture_path(f):
    if export_layout and f == project/'deps/json/json.hpp':
        return out/'deps/json/json.hpp'
    return out/'native'/f.name if export_layout and f.name=='monitor_detail_log.h' else out/f.name
for f in copy_paths:
    target=fixture_path(f)
    target.parent.mkdir(parents=True,exist_ok=True)
    target.write_bytes(f.read_bytes())
if args.component_scope!='all':
    text=(out/cpp.name).read_text('utf-8-sig').replace('#include "static_wake_harness.inc"','// Static-wake companion explicitly NOT_RUN in this partial execution.')
    text=text.replace('const auto staticWakeChecks=staticWakePolicyTests();','const unsigned staticWakeChecks=0;').replace('check(staticWakeChecks>0,"static wake harness executes nonzero checks");','')
    text=text.replace('#include "static_wake_schedule_harness.inc"','// Static-wake scheduler explicitly NOT_RUN in this partial execution.')
    text=text.replace('const auto staticWakeScheduleChecks=staticWakeScheduleTests();','const unsigned staticWakeScheduleChecks=0;').replace('check(staticWakeScheduleChecks>0,"static wake schedule harness executes nonzero checks");','')
    (out/cpp.name).write_text(text,encoding='utf-8')
source=(project/'native/main.cpp').read_text('utf-8-sig')
# Bind the exact post-journal production dispatch, never a copy of disk IO.
activity_hook_anchor='try { sgSleepActivityOnFact(event,details); } catch (...) {}'
assert source.count(activity_hook_anchor)==1,'activity fact hook missing or nonunique'
activity_hook_bytes=('// Exact unique production sgRecordFact observer dispatch.\n'+activity_hook_anchor+'\n').encode('utf-8')
activity_field_bindings=[]
for event,field,expression,clock_scope in [
    ('user-initiated-sleep','fileTime100ns','eventFileTime','original-kernel-506-event'),
    ('s0-wake-message','latestKernel507FileTime100ns','g_sgLastKernel507EventFileTime.load(std::memory_order_acquire)','latest-callback-high-water-not-exact-window-message')]:
    record_start='sgRecordFact("'+event+'", {'
    assert source.count(record_start)==1,'activity original fact missing or nonunique: '+event
    begin=source.index(record_start);end=source.index('\n        });',begin)
    record=source[begin:end]
    field_anchor='{"'+field+'", '+expression+'}'
    assert record.count(field_anchor)==1,'activity original field source changed: '+event+'.'+field
    activity_field_bindings.append({'event':event,'field':field,'expression':expression,'clockScope':clock_scope})
activity_hook_binding={'path':'production_activity_fact_hook.inc','sha256':hashlib.sha256(activity_hook_bytes).hexdigest(),
    'sourcePath':'native/main.cpp','sourceSha256':source_hashes[project/'native/main.cpp'],
    'sourceLine':source[:source.index(activity_hook_anchor)].count('\n')+1,'fieldBindings':activity_field_bindings}
if args.mutation=='none':(out/'production_activity_fact_hook.inc').write_bytes(activity_hook_bytes)
# Main.cpp declaration slices retain original bytes/order and carry explicit source offsets.
# Unrelated recovery/privilege/game IO are named inert ports in the native harness.
timeout_artifacts=[]
def timeout_slices(filename,names,kind,artifacts=None):
    if artifacts is None:artifacts=timeout_artifacts
    chunks=[];records=[]
    for name in names:
        if kind=='function':
            matches=list(re.finditer(r'^static [^\n]*\b'+re.escape(name)+r'\([^;]*?\)\s*\{',source,re.M))
            assert len(matches)==1,'timeout function definition missing or nonunique: '+name
            begin=matches[0].start();end=source.index('\n}\n',matches[0].end())+3
        elif kind in ['late-message','late-manual']:
            if kind=='late-message':
                begin=source.index('    case WM_SG_S0_WAKE: {')+len('    case WM_SG_S0_WAKE: {')
                end=source.index('    case WM_SG_S4_WAKE:',begin)
                end=source.rfind('    }',begin,end)
                assert source[begin:end].count('sgNoteExternalDeviceKernel507Reason5(eventFileTime);')==1
                assert source[begin:end].count('if (w == 1)')==1
            else:
                cb=source.index('static DWORD WINAPI sgKernelPowerEventCallback(')
                if name=='manual507-time-qualification':
                    begin=source.index('    const ULONGLONG observedAt = sgNowFileTime();',cb)
                    end=source.index(';',source.index('    const bool originalTimeValid = ',begin))+1
                else:
                    begin=source.index('    if(leaving&&reason1) {',cb)
                    end=source.index('\n    }',begin)+6
                    callback=source[cb:source.index('\n}\n',cb)+3]
                    delivery=cb+(callback.index('sgPostKernelWake(g_hwnd,callbackGeneration,originalTimeValid?eventFileTime:0,WM_SG_S0_INTENT') if 'sgPostKernelWake(' in callback else callback.index('PostMessageW('))
                    assert end<source.index('sgRecordFact("kernel-power",',cb)<delivery,'manual callback highwater must precede log and UI'
        elif kind in ['late-publication','late-publication-guard']:
            cb=source.index('static DWORD WINAPI sgKernelPowerEventCallback(')
            guard=source.index('    const auto s0PublicationCurrent=',cb)
            pub=source.index('    const bool publishWakeFact=',guard)
            assert 'finalNoSleepUs=off.totalUs;' in source[cb:guard]
            assert '(s0Exit&&reason>=0&&reason!=20&&s0PublicationCurrent())' in source[pub:]
            if kind=='late-publication-guard':
                begin=guard
                end=source.index('    // Publish the manual veto',begin)
            else:
                begin=pub
                end=source.index('    if (publishWakeFact && (!entering',begin)
            consumers=source[pub:source.index('    // All506forms',pub)]
            assert 'if (publishWakeFact &&' in consumers and 'nativeWakeFacts.kernel(' in consumers
            assert 'if (publishWakeFact) observe("steam-wake"' in consumers
        elif kind=='late-declaration':
            matches=list(re.finditer(r'^static [^\n]*\b'+re.escape(name)+r'\b[^;]*;',source,re.M))
            assert len(matches)==1,'late declaration missing or nonunique: '+name
            begin,end=matches[0].span()
        elif kind=='late-s4-state':
            start='static std::mutex g_sgFailedS4Mutex;'
            finish='static SgFailedS4Delivery::Wake g_sgOriginalHibernateIngress;'
            assert source.count(start)==source.count(finish)==1,'late-wake S4 ingress declarations changed'
            begin=source.index(start);end=source.index(finish,begin)+len(finish)
        elif kind=='s4-callback':
            callback_begin=source.index('static DWORD WINAPI sgKernelPowerEventCallback(')
            callback_end=source.index('\n}\n',callback_begin)+3
            callback=source[callback_begin:callback_end]
            if name=='hibernateWake':
                start='    using ClassicResume = ymcc::sleep_residency::ClassicResume107;'
                finish='    const bool hibernateWake=classicResume==ClassicResume::S4;'
                assert callback.count(start)==callback.count(finish)==1,'S4 classification binding changed'
                local_begin=callback.index(start);local_end=callback.index(finish,local_begin)+len(finish)
            else:
                anchor=(
                    '    if((hibernateWake || (leaving&&reason==20))&&originalTimeValid) {\n'
                    '        const auto commitObservedAt=sgNowFileTime();\n'
                    '        if(hibernateWake&&(!liveClassicExitCurrent()||!sgKernelPowerIngressCurrent(replay)))return ERROR_SUCCESS;\n'
                    '        if(!handoffStillCurrent("before-commit"))return ERROR_SUCCESS;\n'
                    '        sgSleepTimeoutRecordSystemSuccess(eventFileTime,commitObservedAt);\n'
                    '    }'
                )
                assert callback.count(anchor)==1,'S4 original-time success callback hook missing or nonunique'
                assert 'const bool originalTimeValid = eventFileTime != 0 && eventFileTime <= observedAt;' in callback
                assert re.search(r'else if \(hibernateWake && originalTimeValid && liveClassicExitCurrent\(\)\)\s+sgPostKernelWake\(g_hwnd,callbackGeneration,eventFileTime,WM_SG_S4_WAKE',callback)
                local_begin=callback.index(anchor);local_end=local_begin+len(anchor)
                delivery=callback.index('sgPostKernelWake(g_hwnd,callbackGeneration,originalTimeValid?eventFileTime:0,WM_SG_S0_INTENT') if 'sgPostKernelWake(' in callback else callback.index('PostMessageW(')
                assert callback.index('const ULONGLONG eventFileTime =')<local_begin<callback.index('sgRecordFact("kernel-power",')<delivery,'S4 success must precede log/UI using original event time'
            begin=callback_begin+local_begin;end=callback_begin+local_end
        elif name in ['SgSleepMode','SgRetryKind']:
            matches=list(re.finditer(r'^enum class '+name+r'\b[^\n]+',source,re.M))
            assert len(matches)==1,'timeout enum definition missing or nonunique: '+name
            begin,end=matches[0].span()
        elif name=='SgInternalSleepRequestState':
            marker=re.search(r'^struct SgInternalSleepRequestState \{.*?^static SgInternalSleepRequestState g_sgInternalSleepRequest;$',source,re.M|re.S)
            assert marker is not None
            begin,end=marker.span()
        elif name in ['SgSystemSleepRequestResult','SgSleepRetryFailureScope']:
            begin=source.index('struct '+name+' {');end=source.index('\n};',begin)+3
        else:
            matches=list(re.finditer(r'^static (?:constexpr|bool)[^;\n]*\b'+re.escape(name)+r'\b[^;]*;',source,re.M))
            assert len(matches)==1,'timeout declaration missing or nonunique: '+name
            begin,end=matches[0].span()
        chunk=source[begin:end];chunks.append(chunk)
        records.append({'name':name,'begin':len(source[:begin].encode()),'end':len(source[:end].encode()),'sha256':hashlib.sha256(chunk.encode()).hexdigest()})
    prefix='// Exact main.cpp slices; inert ports supplied by sleep_timeout_native_harness.inc.\n'
    payload=(prefix+'\n\n'.join(chunks)+'\n').encode()
    artifacts.append({'path':filename,'sha256':hashlib.sha256(payload).hexdigest(),'prefix':prefix,'separator':'\n\n','suffix':'\n','slices':records})
    if args.mutation=='none' or late_enabled:(out/filename).write_bytes(payload)
timeout_slices('production_timeout_types.inc',['SgSleepMode','SgRetryKind','SgInternalSleepRequestState','SgSystemSleepRequestResult','SgSleepRetryFailureScope','g_sgRetrySleepTimeout','SG_ENTRY_RETRY_DELAYS_MS','SG_PAUSE_READY_WAIT_MAX_MS','SG_PAUSE_READY_POLL_MS','SG_MAX_ENTRY_RETRIES','SG_NON_USER_WAKE_CLASSIFY_MS','SG_S0_ENTRY_FAILURE_WINDOW_MS'],'declaration')
timeout_slices('production_timeout_bindings.inc',['sgPublishSleepEventTime','sgAutomaticClassicSleepPending','sgUserWakeCancelsSleepIntent','sgPowerButtonSleepMode','sgRetryKindName','sgMarkInternalSleepRequest','sgRequestSystemSleep','sgRetryWakeRetired','sgArmSleepRetryTimer','sgScheduleNextSleepRetry','sgStopSleepRetry','sgCancelEntryFailureRetry','sgDispatchSameModeRetry','sgStartSleepRetry','sgObserveUnattributedSleepRetryFailure'],'function')
timeout_slices('production_timeout_s4_hook.inc',['hibernateWake','original107-success-before-log'],'s4-callback')
timeout_binding={'entryObservationScope':'No entry observation episode in this companion; Present/Held/Join false, RememberExit inert, Interrupt hard refusal; actual observation/handoff predicates are selected only by joined non-user consumer','sourcePath':'native/main.cpp','sourceSha256':source_hashes[project/'native/main.cpp'],'normalization':'utf8-sig-universal-newlines','artifacts':timeout_artifacts}
late_artifacts=[]
timeout_slices('production_late_wake_types.inc',['SG_USER_STANDBY_DEVICE_DELAY_MS','SG_INTERNAL_SLEEP_506_WINDOW_MS','SG_INTERNAL_SLEEP_506_CLOCK_SKEW_MS','g_sgFactMonitorEnabled'],'late-declaration',late_artifacts)
if late_enabled:
    resume_source=resume_classification_source.read_text('utf-8-sig')
    start='struct SgResumeClassificationState {'
    finish='static SgResumeClassificationState g_sgResumeClassification;'
    assert resume_source.count(start)==resume_source.count(finish)==1,'public resume classification declaration changed'
    begin=resume_source.index(start);end=resume_source.index(finish,begin)+len(finish)
    payload=(resume_source[begin:end]+'\n').encode('utf-8')
    generated='production_late_wake_resume_state.inc'
    (out/generated).write_bytes(payload)
    late_artifacts.append({'path':generated,'sha256':hashlib.sha256(payload).hexdigest(),
        'sourcePath':resume_classification_source.relative_to(project).as_posix(),
        'sourceSha256':source_hashes[resume_classification_source],'suffix':'\n',
        'slices':[{'name':'SgResumeClassificationState','begin':len(resume_source[:begin].encode()),
                   'end':len(resume_source[:end].encode()),'sha256':hashlib.sha256(payload[:-1]).hexdigest()}]})
timeout_slices('production_late_wake_s4_state.inc',['SgFailedS4Delivery-and-original-ingress'],'late-s4-state',late_artifacts)
timeout_slices('production_late_wake_s4_veto.inc',['sgKernelEventSupersededByS4'],'function',late_artifacts)
timeout_slices('production_late_wake_bindings.inc',['sgRetireCompletedTimeoutRetry','sgInternalSleepRequestMatches506','sgSleepTriggerOrigin','sgRefreshSleepTriggerOrigin','sgNonUserWakeGuardEnabled','sgConfirmedUnexpectedRetryEntry', 'sgExternalDeviceWakeIntentAgeAt','sgExternalDeviceWakeIntentAge','sgClearUnexpectedWake','sgArmNonUserWakeGuard','sgEvaluateExternalDeviceWake','sgObserveNonUserWake','sgNoteExternalDeviceNodeChange','sgNoteExternalDeviceAcDcChange','sgNoteExternalDeviceKernel507Reason5','sgNoteExternalDeviceKernel507Reason7','sgEntryFailureWindowEligible','sgS0EntryFailureEligible','sgRenewCancellationReady','sgButtonDisplaySend'],'function',late_artifacts)
timeout_slices('production_late_wake_message.inc',['WM_SG_S0_WAKE-complete-body'],'late-message',late_artifacts)
timeout_slices('production_late_wake_manual_callback.inc',['manual507-time-qualification','manual507-callback-before-log-UI'],'late-manual',late_artifacts)
timeout_slices('production_late_wake_publication_guard.inc',['s0-wake-publication-guard'],'late-publication-guard',late_artifacts)
timeout_slices('production_late_wake_publication.inc',['s0-public-wake-publication'],'late-publication',late_artifacts)
late_binding={'sourcePath':'native/main.cpp','sourceSha256':source_hashes[project/'native/main.cpp'],'normalization':'utf8-sig-universal-newlines','artifacts':late_artifacts}
if late_enabled:
    decision_names=['sgNonUserWakeGuardEnabled','sgConfirmedUnexpectedRetryEntry', 'sgExternalDeviceWakeIntentAgeAt','sgExternalDeviceWakeIntentAge','sgObserveNonUserWake','sgEvaluateExternalDeviceWake','sgRequestSystemSleep']
    snippets=[source.encode()[s['begin']:s['end']].decode() for a in [*timeout_artifacts,*late_artifacts] for s in a['slices'] if s['name'] in decision_names]
    assert len(snippets)==len(decision_names) and all('g_domainLogEnabled' not in s and 'sensorDetailLoggingGate' not in s and 'g_sgFactMonitorEnabled' not in s for s in snippets),'late detection/sender gained log-frequency precondition'

hook,capture_hook_binding=capture_507_binding(source)
(out/'production_capture_hook.inc').write_text(hook,encoding='utf-8')
original=header.read_text('utf-8-sig');mutated=original;expected_failure=None
if args.mutation=='late-wake-monitor-sender':
    request_file=out/'production_timeout_bindings.inc';text=request_file.read_text('utf-8');anchor='const BOOL accepted=SetSuspendState(FALSE,FALSE,FALSE);'
    assert text.count(anchor)==1
    request_file.write_text(text.replace(anchor,'const BOOL accepted=SendMessageTimeoutW(g_hwnd,WM_SYSCOMMAND,SC_MONITORPOWER,2,SMTO_ABORTIFHUNG,1000,nullptr)!=0;'),encoding='utf-8',newline='\n')
    expected_failure='late-wake shared sender requires tripleFALSE and zero monitor calls'
if args.mutation=='hardware-zero-confirmed':
    assert original.count('"hardware-zero-validity-unverified"')==1
    mutated=original.replace('"hardware-zero-validity-unverified"','"no-hardware-drips-confirmed"');expected_failure='hardware zero cannot prove physical failure: assessment'
elif args.mutation=='missing-as-zero':
    anchor='if (it == data.values.end()) continue; // Missing must never become zero.';assert original.count(anchor)==1
    mutated=original.replace(anchor,'if (it == data.values.end()) { values[field] = 0; continue; }');expected_failure='missing hardware on old event version: assessment'
(out/'sleep_residency_evidence.h').write_text(mutated,encoding='utf-8')
runtime=out/'sleep_abnormal_resleep_native.inc';policy=out/'sleep_abnormal_resleep.h'
if args.mutation=='callback-success-ignored':
    text=runtime.read_text('utf-8-sig');anchor='g_sgAbnormalSuccessOrigin.store(origin,std::memory_order_release);';assert text.count(anchor)>=2
    runtime.write_text(text.replace(anchor,'(void)origin;',1),encoding='utf-8');expected_failure='callback-side Windows success immediately revokes dispatch before UI queue'
elif args.mutation=='accepted-s4-shutdown':
    text=policy.read_text('utf-8-sig');anchor='if(stage==3&&(!hibernateRejected||hibernateAccepted))';assert text.count(anchor)==1
    policy.write_text(text.replace(anchor,'if(false)'),encoding='utf-8');expected_failure='accepted-but-unconfirmed S4 cannot enter rejected-only cleanup'
elif args.mutation=='terminal-cleanup-removed':
    text=runtime.read_text('utf-8-sig');anchor='sgAbnormalStop("terminal-observation");';assert text.count(anchor)==1
    runtime.write_text(text.replace(anchor,'// intentionally removed terminal cleanup'),encoding='utf-8');expected_failure='terminal observation retires without power action or timer'
elif args.mutation=='stale-evidence-permitted':
    text=policy.read_text('utf-8-sig');anchor='const bool fresh=badEnd&&fileTime>=badEnd&&fileTime-badEnd<=freshMs*10000;';assert text.count(anchor)==1
    policy.write_text(text.replace(anchor,'const bool fresh=true;'),encoding='utf-8');expected_failure='stale positive evidence cannot authorize action'
elif args.mutation=='previous-session-health-permitted':
    text=policy.read_text('utf-8-sig');anchor='(o.eventId!=507||(o.begin>=phase&&o.begin<o.end))';assert text.count(anchor)==1
    policy.write_text(text.replace(anchor,'true'),encoding='utf-8');expected_failure='old507 spanning prior session cannot veto a new owned retry before UI queue'
elif args.mutation=='owned-intent-veto-lost':
    text=runtime.read_text('utf-8-sig');anchor='g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire)<g_sgAbnormalHumanIntent.load(std::memory_order_acquire);';assert text.count(anchor)==1
    runtime.write_text(text.replace(anchor,'g_sgLastPowerButtonWakeEventFileTime.load(std::memory_order_acquire)<origin;'),encoding='utf-8');expected_failure='manual wake after original intent wins even when timestamp precedes owned request'
elif args.mutation=='owned-budget-refilled':
    # Historical entry is explicit; production Owned is observation-only.
    historical=out/'abnormal_native_harness.inc';text=historical.read_text('utf-8-sig');anchor='return sgAbnormalStartPhase(originalHumanIntent,requestFileTime,true);';assert text.count(anchor)==1
    historical.write_text(text.replace(anchor,'g_sgAutomaticSleepBudget.confirmedUserWake();\n    '+anchor),encoding='utf-8');expected_failure='owned phase cannot refill original shared budget'
elif args.mutation=='etw-loss-counters-ignored':
    etw=out/'sleep_abnormal_etw_native.inc';text=etw.read_text('utf-8-sig');anchor='status!=ERROR_SUCCESS||source.properties.value.EventsLost||source.properties.value.LogBuffersLost||source.properties.value.RealTimeBuffersLost';assert text.count(anchor)==1
    etw.write_text(text.replace(anchor,'status!=ERROR_SUCCESS'),encoding='utf-8');expected_failure='all ETW lost-event and buffer counters veto due power requests'
elif args.mutation=='etw-post-query-veto-ignored':
    text=runtime.read_text('utf-8-sig');anchor='return sgAbnormalPermitted()&&g_sgAbnormalDisplayOff&&!sgSleepRetryActive()&&';assert text.count(anchor)==1
    runtime.write_text(text.replace(anchor,'return g_sgAbnormalDisplayOff&&!sgSleepRetryActive()&&'),encoding='utf-8');expected_failure='human wake during either final blocking source query vetoes actual sleep adapter'
if args.mutation=='etw-post-query-freshness-ignored':
    text=runtime.read_text('utf-8-sig');anchor='const auto decision=same?g_sgAbnormalEpisode.dispatch(g_sgAbnormalDispatchStage,nowTick,nowFileTime):Decision{};';assert text.count(anchor)==1
    stale='const auto decision=same?g_sgAbnormalEpisode.dispatch(g_sgAbnormalDispatchStage,g_sgAbnormalEpisode.startTick+Episode::deadlines[g_sgAbnormalDispatchStage],g_sgAbnormalEpisode.badEnd):Decision{};'
    runtime.write_text(text.replace(anchor,stale),encoding='utf-8')
    expected_failure='all final blocking source queries recheck freshness and dispatch deadline before power actions'
if args.mutation=='etw-terminal-health-dropped':
    etw=out/'sleep_abnormal_etw_native.inc';text=etw.read_text('utf-8-sig');anchor='if(!event||event->UserContext!=&source||';assert text.count(anchor)==1
    etw.write_text(text.replace(anchor,anchor+'source.stopping.load(std::memory_order_acquire)||',1),encoding='utf-8')
    expected_failure='Windows healthy ETW delivered during terminal source drain vetoes shutdown'
elif args.mutation=='stale-scan-start-accepted':
    schedule=out/'sleep_static_wake_schedule_native.inc';text=schedule.read_text('utf-8-sig')
    anchor='    // A queued start cannot acquire the revision created by a later sleep/OFF.\n    if(static_cast<ULONGLONG>(revision)!=g_sgStaticScanRevision.load(std::memory_order_acquire))return;';assert text.count(anchor)==1
    text=text.replace(anchor,'    // Deliberately accept a stale queued start.',1)
    # The CAS is the second stale-message fence after the initial check.
    anchor='if(!g_sgStaticScanRevision.compare_exchange_strong(expected,armed,std::memory_order_acq_rel))return;';assert text.count(anchor)==1
    text=text.replace(anchor,'// Fault: commit without the carried-revision CAS.')
    anchor='const auto armed=expected+1;';assert text.count(anchor)==1
    schedule.write_text(text.replace(anchor,'const auto armed=g_sgStaticScanRevision.fetch_add(1,std::memory_order_acq_rel)+1;'),encoding='utf-8')
    expected_failure='old queued startup message cannot overtake a newer sleep cancellation'
if args.mutation=='conservative-arm-regressed':
    text=runtime.read_text('utf-8-sig');anchor='sgAbnormalRecordConservativeIntent(eventTime,eventTime,"power-button-506");';assert text.count(anchor)==1
    runtime.write_text(text.replace(anchor,anchor+'\n    sgAbnormalStartPhase(eventTime,eventTime,false);'),encoding='utf-8')
    expected_failure='real production Arm is receipt-only with zero ETW worker timer or power start'
elif args.mutation=='conservative-owned-regressed':
    text=runtime.read_text('utf-8-sig');anchor='sgAbnormalRecordConservativeIntent(originalHumanIntent,requestFileTime,"legacy-owned-retry");\n    return false;';assert text.count(anchor)==1
    runtime.write_text(text.replace(anchor,anchor.replace('return false;','return sgAbnormalStartPhase(originalHumanIntent,requestFileTime,true);')),encoding='utf-8')
    expected_failure='real production Owned hook always returns false without vetoing or replacing the legacy transaction'
elif args.mutation=='global-snapshot-failure-retried':
    static=out/'sleep_static_wake_policy.h';text=static.read_text('utf-8-sig')
    anchor='if(!stopped_)return false;out=state_;return true;';assert text.count(anchor)==1
    text=text.replace(anchor,'out=state_;return false;')
    anchor='if(stopped_){error=state_.error;return false;}';assert text.count(anchor)==1
    static.write_text(text.replace(anchor,'// Fault: repeat the globally failed query.'),encoding='utf-8')
    expected_failure='global snapshot failure cannot be reported as applied or authorize writes'
elif args.mutation=='wake-armed-locale-regressed':
    static=out/'sleep_static_wake_native.inc';text=static.read_text('utf-8-sig')
    anchor=r'ls.front()=="NONE"||ls.front()=="\xE6\x97\xA0"';assert text.count(anchor)==1
    static.write_text(text.replace(anchor,'ls.front()=="NONE"'),encoding='utf-8')
    expected_failure='actual armed parser accepts supported single empty marker without inventory collision'
if args.component_scope=='all':
    native_text=(out/'sleep_static_wake_native.inc').read_text('utf-8-sig')
    summary_start=native_text.index('static json swStatusSummary(')
    summary_end=native_text.index('static ymcc::staticwake::OperationReceipts g_swOperationReceipts;',summary_start)
    (out/'static_wake_status_binding.inc').write_text(native_text[summary_start:summary_end],encoding='utf-8')
    timing_parts=[]
    for start,stop in [('    struct WorkTiming {','    void invalidateObservations()'),
                       ('    bool overrides(', '    bool inventory(')]:
        assert native_text.count(start)==1 and native_text.count(stop)==1, 'static timing binding changed'
        begin=native_text.index(start)
        timing_parts.append(native_text[begin:native_text.index(stop,begin)])
    (out/'static_wake_timing_binding.inc').write_text(''.join(timing_parts),encoding='utf-8')
    assert native_text.count('if(!parseArmed(text,inv,armedNames,deviceError,&armedLines,&armedNodes,&inv.unresolvedBases))problem("devices",deviceError);')==1,'collection must bind the same actual armed parser'
    (out/'static_wake_parser_binding.inc').write_text(static_wake_parser_binding(native_text,source),encoding='utf-8')
    run_start='inline Json run(bool restore,std::function<bool()> canceled,HANDLE revocationEvent=nullptr,SwScanJournal* prior=nullptr) {'
    run_end='\n}}} // namespace'
    assert native_text.count(run_start)==1,'static run receipt extraction start changed'
    begin=native_text.index(run_start);end=native_text.index(run_end,begin)
    (out/'static_wake_run_binding.inc').write_text('// Exact native operation function; inert ports supplied by the existing harness.\n'+native_text[begin:end],encoding='utf-8')
exe=out/'selftest.exe';bat=out/'compile.bat'
vcvars=None
compiler=None
compile_env=None
if args.workspace_msvc:
    import re
    if not re.fullmatch(r'[0-9]+(?:\.[0-9]+){3}',args.workspace_sdk_version):p.error('invalid Windows SDK version')
    root=output_api['checked_output'](p,workspace,args.workspace_msvc)
    vc=root/'vc'; sdk=root/'sdk'; ver=args.workspace_sdk_version
    compiler=vc/'bin/Hostx64/x64/cl.exe'; linker=compiler.with_name('link.exe')
    includes=[vc/'include',*[sdk/'Include'/ver/v for v in ['ucrt','shared','um','winrt','cppwinrt']]]
    libraries=[vc/'lib/x64',sdk/'Lib'/ver/'ucrt/x64',sdk/'Lib'/ver/'um/x64']
    if not compiler.is_file() or not linker.is_file() or not all(v.is_dir() for v in includes+libraries) or not all(
        f.resolve(strict=True).is_relative_to(root) for f in [compiler,linker,*includes,*libraries]):
        p.error('incomplete or redirected workspace MSVC toolchain')
    compile_env=os.environ.copy()
    compile_env.update(INCLUDE=os.pathsep.join(map(str,includes)),LIB=os.pathsep.join(map(str,libraries)),
        LIBPATH='',PATH=str(compiler.parent)+os.pathsep+str(Path(os.environ['SystemRoot'])/'System32'))
    for filename,tool in [('compiler-path.txt',compiler),('linker-path.txt',linker)]:
        (out/filename).write_text(str(tool)+'\n',encoding='utf-8')
else:
    vcvars=Path(r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat')
    if not vcvars.exists():raise SystemExit('MSVC unavailable; sources preserved')
    toolchain_script='import {calibrationToolchainPreamble} from "./tools/fixtures/hc_reviewed_calibration/toolchain.mjs";process.stdout.write(calibrationToolchainPreamble(process.argv[1]));'
    toolchain=subprocess.run(['node','--input-type=module','-e',toolchain_script,str(vcvars)],cwd=project,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8',errors='replace',check=True)
    identity_commands='where cl.exe >compiler-path.txt\nwhere link.exe >linker-path.txt\n'
# Compile the frozen files from their own directory: absolute filenames can
# exceed legacy CL path limits under the registered consumer's evidence layout.
export_define=" /DYMCC_SLEEP_EXPORT_DIAGNOSTICS_SHARED=1 /DYMCC_SLEEP_ACTIVITY_NATIVE_SHARED=1 /DYMCC_SLEEP_TIMEOUT_NATIVE_SHARED=1" if args.mutation!="none" else ""
if args.component_scope=="timeout":export_define+=" /DYMCC_SLEEP_TIMEOUT_ONLY=1"
if args.component_scope=="export":export_define=" /DYMCC_SLEEP_EXPORT_ONLY=1 /DYMCC_SLEEP_TIMEOUT_NATIVE_SHARED=1"
if args.export_phase=="query-output":export_define+=" /DYMCC_SLEEP_EXPORT_OUTPUT_ONLY=1 /wd4505"
if args.export_phase=="query-finalization":export_define+=" /DYMCC_SLEEP_EXPORT_FINALIZATION_ONLY=1 /wd4505"
if late_enabled:export_define+=" /DYMCC_SLEEP_LATE_WAKE_ENABLE=1"
if args.component_scope=="late-wake":export_define=" /DYMCC_SLEEP_LATE_WAKE_ENABLE=1 /DYMCC_SLEEP_LATE_WAKE_ONLY=1"
if args.mutation=="late-wake-monitor-sender":export_define+=" /DYMCC_SLEEP_LATE_WAKE_MONITOR_MUTATION=1 /wd4505" # Exact one-case negative leaves other original static helpers unused; keep /WX and semantic checks.
# Resolve both json.hpp and the monitor header's ../deps/json/json.hpp to one file.
include_dirs=['native','deps/json'] if export_layout else []
include_layout=''.join(f' /I"{directory}"' for directory in include_dirs)
if compiler is not None:
    compile_command=[str(compiler),'/nologo',*export_define.split(),'/std:c++20','/utf-8','/EHsc','/W4','/WX','/MT','/bigobj',
        '/sourceDependencies','dependencies.json','/I.',*('/I'+directory for directory in include_dirs),cpp.name,
        '/Foselftest.obj','/Feselftest.exe','/link','/VERBOSE:LIB']
    (out/'compile-command.json').write_text(json.dumps(compile_command,ensure_ascii=False,indent=2),encoding='utf-8')
else:
    bat.write_text(toolchain.stdout+identity_commands+f'cl /nologo {export_define} /std:c++20 /utf-8 /EHsc /W4 /WX /MT /bigobj /sourceDependencies "dependencies.json" /I"."{include_layout} "{cpp.name}" /Fo"selftest.obj" /Fe"selftest.exe" /link /VERBOSE:LIB\n',encoding='ascii')
    compile_command=[os.environ.get('COMSPEC','cmd.exe'),'/d','/c',str(bat)]
prepared=time.perf_counter()
compile_run=subprocess.run(compile_command,cwd=out,env=compile_env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf-8',errors='replace')
(out/'compile.log').write_text(compile_run.stdout,encoding='utf-8');compiled=time.perf_counter()
if compile_run.returncode:
    receipt = {'status': 'failed', 'phase': 'compile', 'exit': compile_run.returncode,
               'sourceInputs': [{'path': str(f.relative_to(project)), 'sha256': v} for f, v in source_hashes.items()]}
    cleanup_build_files(receipt, 'selftest')
    (out/'receipt.json').write_text(json.dumps(receipt, indent=2), encoding='utf-8')
    print(compile_run.stdout);raise SystemExit(compile_run.returncode)
linked=None
if not args.keep_build_files:
    try:
        linked=release_linked_object('selftest')
    except (OSError,RuntimeError) as error:
        failure={'status':'failed','phase':'link-cleanup','compileExit':0,'runExit':None,
                 'componentScope':args.component_scope,'mutation':args.mutation,'buildCleanupError':str(error)}
        (out/'receipt.json').write_text(json.dumps(failure,indent=2)+'\n',encoding='utf-8')
        raise
run=subprocess.run([str(exe),'amd_rog_late_spontaneous_ac.json' if args.component_scope=='late-wake' else 'cases.json','result.json'],cwd=out,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf-8',errors='replace')
(out/'run.log').write_text(run.stdout,encoding='utf-8');finished=time.perf_counter()
ok=(run.returncode==0) if expected_failure is None else (run.returncode!=0 and expected_failure in run.stdout)
source_identity_stable=all(hashlib.sha256(f.read_bytes()).hexdigest()==value for f,value in source_hashes.items())
ok=ok and source_identity_stable
receipt={'status':'passed' if ok else 'failed','componentScope':args.component_scope,'staticWakeStatus':('EXECUTED' if run.returncode==0 else 'NOT_REACHED') if args.component_scope=='all' else 'NOT_RUN','mutation':args.mutation,'compileExit':compile_run.returncode,'runExit':run.returncode,'expectedFaultCaught':expected_failure is not None and ok,'expectedFailure':expected_failure,'output':run.stdout.strip(),'sourceIdentityStable':source_identity_stable,'realSleepTriggered':False,'realEtwStarted':False,'realSleepStudyQuery':False,'productionHeaderSha256':source_hashes[header],'compiledHeaderSha256':hashlib.sha256((out/'sleep_residency_evidence.h').read_bytes()).hexdigest(),'productionHeaderNormalizedSha256':hashlib.sha256(original.encode()).hexdigest(),'productionHookSha256':hashlib.sha256(hook.encode()).hexdigest()}
receipt['captureHookBinding']=capture_hook_binding
receipt['exportPhase']=args.export_phase
receipt['sleepExportDiagnostics']={'status':('EXECUTED' if run.returncode==0 else 'NOT_REACHED') if args.mutation=='none' and (not exact_scope or args.component_scope=='export') else ('NOT_RUN_'+args.component_scope.upper().replace('-','_')+'_SCOPE' if exact_scope else 'NOT_RUN_MUTATION_SCOPE'),'inputs':[{'path':str(f.relative_to(project)).replace('\\','/'),'sha256':source_hashes[f]} for f in export_inputs]}
receipt['sleepActivityEvidence']={'status':('EXECUTED' if run.returncode==0 else 'NOT_REACHED') if args.mutation=='none' and not exact_scope else ('NOT_RUN_'+args.component_scope.upper().replace('-','_')+'_SCOPE' if exact_scope else 'NOT_RUN_MUTATION_SCOPE'),'executedThisRun':args.mutation=='none' and not exact_scope,'actualPassedThisRun':args.mutation=='none' and not exact_scope and ok,'factHook':activity_hook_binding,'inputs':[{'path':str(f.relative_to(project)).replace('\\','/'),'sha256':source_hashes[f]} for f in activity_inputs]}
receipt['sleepTimeoutNative']={'status':'NOT_RUN_'+args.component_scope.upper().replace('-','_')+'_SCOPE' if args.component_scope in ['late-wake','export'] else (('EXECUTED' if run.returncode==0 else 'NOT_REACHED') if args.mutation=='none' else 'NOT_RUN_MUTATION_SCOPE'),'executedThisRun':args.mutation=='none' and args.component_scope not in ['late-wake','export'],'actualPassedThisRun':args.mutation=='none' and args.component_scope not in ['late-wake','export'] and ok,'binding':timeout_binding,'inputs':[{'path':str(f.relative_to(project)).replace('\\','/'),'sha256':source_hashes[f]} for f in timeout_inputs]}
receipt['lateWakeNative']={'status':('EXECUTED' if run.returncode==0 else 'EXPECTED_FAULT_CAUGHT' if ok else 'FAILED') if late_enabled else ('NOT_RUN_TIMEOUT_SCOPE' if args.component_scope=='timeout' else 'NOT_RUN_MUTATION_SCOPE'),'executedThisRun':late_enabled,'actualPassedThisRun':late_enabled and args.mutation=='none' and ok,'binding':late_binding,'inputs':[{'path':str(f.relative_to(project)).replace('\\','/'),'sha256':source_hashes[f]} for f in late_inputs],'provenance':late_provenance,'logGateBoundary':'Actual selected decision/sender snippets have no high-frequency/legacy-fact preference precondition. Ordinary fact output is an inert memory port, not disk writer validation.'}
if late_enabled and expected_failure is not None and (out/'result.json').exists():
    fault_raw=json.loads((out/'result.json').read_text('utf-8-sig'))
    receipt['lateWakeNative']['checks']=fault_raw['checks']
    receipt['lateWakeNative']['scenarios']=fault_raw['caseResults']
    assert fault_raw['componentScope']=='late-wake' and fault_raw['cases']==1 and fault_raw['caseResults'][0]['name']=='rog-stable-ac-20min-control' and fault_raw['caseResults'][0]['status']=='failed' and fault_raw['caseResults'][0]['monitorCalls']==1 and fault_raw['caseResults'][0]['mockSuspendCalls']==0,'MONITOR_FAULT_EXACT_SELECTION_NOT_PROVEN'
if run.returncode==0 and (args.mutation=='none' or late_enabled):
    native_result=json.loads((out/'result.json').read_text('utf-8-sig'))
    if args.component_scope=='export':
        receipt['sleepExportDiagnostics']['checks']=native_result['sleepExportDiagnosticChecks']
        assert receipt['sleepExportDiagnostics']['checks']>0 and native_result['cases']==1 and native_result['caseResults']==[{'name':'original-export-helper-and-native-adapter','status':'passed'}],'EXPORT_EXACT_SELECTION_NOT_PROVEN'
    if args.component_scope not in ['late-wake','export']:
        receipt['sleepTimeoutNative']['checks']=native_result['sleepTimeoutNativeChecks']
        receipt['sleepTimeoutNative']['scenarios']=native_result['sleepTimeoutNativeScenarios']
        assert receipt['sleepTimeoutNative']['checks']>0 and receipt['sleepTimeoutNative']['scenarios'],'TIMEOUT_COMPANION_NOT_EXECUTED'
    if late_enabled:
        receipt['lateWakeNative']['checks']=native_result['lateWakeNativeChecks']
        receipt['lateWakeNative']['scenarios']=native_result['lateWakeNativeScenarios']
        assert receipt['lateWakeNative']['checks']>0 and receipt['lateWakeNative']['scenarios'],'LATE_WAKE_COMPANION_NOT_EXECUTED'
    if not exact_scope:
        receipt['sleepExportDiagnostics']['checks']=native_result['sleepExportDiagnosticChecks']
        assert receipt['sleepExportDiagnostics']['checks']>0,'EXPORT_COMPANION_NOT_EXECUTED'
        receipt['sleepActivityEvidence']['checks']=native_result['sleepActivityNativeChecks']
        assert receipt['sleepActivityEvidence']['checks']>0,'ACTIVITY_COMPANION_NOT_EXECUTED'
receipt['sourceInputs']=[{'path':str(f.relative_to(project)).replace('\\','/'),'sha256':value} for f,value in source_hashes.items()]
receipt['compiledInputs']=[{'path':f.relative_to(out).as_posix(),'sha256':hashlib.sha256(f.read_bytes()).hexdigest()} for f in [out/'production_capture_hook.inc',out/'sleep_residency_evidence.h',*([out/'production_activity_fact_hook.inc'] if args.mutation=='none' else []),*([out/row['path'] for row in timeout_artifacts] if args.mutation=='none' or late_enabled else []),*([out/row['path'] for row in late_artifacts] if late_enabled else []),*[fixture_path(f) for f in copy_paths],*([out/'static_wake_parser_binding.inc'] if args.component_scope=='all' else [])]]
dependencies=json.loads((out/'dependencies.json').read_text('utf-8-sig'))['Data']['Includes']
receipt['discoveredDependencies']=[{'path':str(f),'sha256':hashlib.sha256(f.read_bytes()).hexdigest()} for f in map(Path,dependencies)]
tools=[Path(sys.base_prefix)/'python.exe']
if compiler is None:tools.extend([Path(os.environ.get('COMSPEC','C:/Windows/System32/cmd.exe')),Path(shutil.which('node'))])
for name in ['compiler-path.txt','linker-path.txt']:tools.append(Path((out/name).read_text('utf-8-sig').splitlines()[0]))
compiler_dir=tools[-2].parent
for name in ['c1xx.dll','c2.dll','mspdbcore.dll','msvcp140.dll','vcruntime140.dll']:
    if (compiler_dir/name).exists():tools.append(compiler_dir/name)
receipt['toolInputs']=[{'path':str(f),'sha256':hashlib.sha256(f.read_bytes()).hexdigest()} for f in tools]
receipt['timingsMs']={'prepare':round((prepared-started)*1000,2),'compile':round((compiled-prepared)*1000,2),'execute':round((finished-compiled)*1000,2),'total':round((finished-started)*1000,2)}
receipt['selection']={'componentScope':args.component_scope,'mutation':args.mutation,'timeoutExecutedOnce':args.mutation=='none' and args.component_scope not in ['late-wake','export'],'lateWakeExecutedOnce':late_enabled,'otherResidencyGroupsExecuted':not exact_scope}
receipt['sourceDrift']=[{'path':str(f.relative_to(project)).replace('\\','/'),'before':value,'after':hashlib.sha256(f.read_bytes()).hexdigest()} for f,value in source_hashes.items() if hashlib.sha256(f.read_bytes()).hexdigest()!=value]
receipt['scope']='Late-wake scope executes only new actual nonuser helpers/S0 branch/manual callback/shared sender with synthetic and owner-verified archived payload facts; no physical root-cause or logging writer acceptance. Actual timeout policy/native include and exact shared sender/retry/action slices execute in none only; original506Reason1 required, no PBT/idle substitute, elapsed policy not high-power proof; exact timeout scope excludes other residency groups. Actual completed507 accounting and conservative production entries; staged engine/ETW regressions historical-only; static costs/scheduling per declared scope; all Windows boundaries mocked; activity observer compiles/executes in none only, other mutations require same-run reference; export-only Windows transition adapter uses inert commands and owned local files; no physical CPU/sleep acceptance'
cleanup_build_files(receipt,'selftest',linked)
(out/'receipt.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({k:v for k,v in receipt.items() if k not in ['sourceInputs','compiledInputs','discoveredDependencies','toolInputs']},ensure_ascii=False,indent=2))
raise SystemExit(0 if ok and receipt['status']=='passed' else 1)
