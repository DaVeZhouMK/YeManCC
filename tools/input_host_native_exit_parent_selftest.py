#!/usr/bin/env python3
"""Execute whole current native exit cleanup + real Stop/Clear + final ensure.

Current local-owner regression only; original r4 product FAIL is retained unchanged.
R8 maintains this original consumer; native/product and older evidence stay read-only.
"""
from __future__ import annotations
import sys
sys.dont_write_bytecode=True
import argparse,datetime as dt,hashlib,importlib.util,json,os,re,subprocess,time,uuid
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
FIX=ROOT/'tools/fixtures/input_host_native_exit_parent'
DEFAULT_SCENARIOS=('healthy-ordinary','unprotected-uncooperative','protected-primary-pipe','capture-nonproducer-debt','capture-worker-retained','capture-timer-retained','capture-generation-mismatch','capture-stop-exception','busy-host-budget','permanent-close-budget','busy-pipe-independent-force')
SHUTDOWN_ORDER_SCENARIOS=('shutdown-rejected-readback','shutdown-late-retire-control')
EXIT_INFLIGHT_SCENARIOS=('exit-inflight-recovery','exit-inflight-no-fence-control')
SCENARIOS=DEFAULT_SCENARIOS+('coordinator-observer-close',)+SHUTDOWN_ORDER_SCENARIOS+EXIT_INFLIGHT_SCENARIOS
PROCESS=ROOT/'tools/input_host_process_retirement_selftest.py'
FIXED_BUILD_FILES=('tools/ymcc_sim/global/decky-update-recovery/native-launch-noio/native-tools.json',
                   'tools/ymcc_sim/global/controller-host-exit/tool-profile.json','tools/input_host_exit_build_inputs.py')
spec=importlib.util.spec_from_file_location('existing_process_fixture_tools',PROCESS)
process=importlib.util.module_from_spec(spec);spec.loader.exec_module(process)
helper=process.helper
sha=lambda data:hashlib.sha256(data).hexdigest()
def need(value,message):
    if not value:raise RuntimeError(message)
def save(path,value):path.write_text(json.dumps(value,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
def remaining_step_seconds(cap):
    inherited=os.environ.get('YMCC_SIM_CASE_DEADLINE_EPOCH_MS')
    if inherited is None:
        return cap
    need(re.fullmatch(r'[1-9][0-9]{0,15}',inherited) is not None and
         int(inherited)<=9007199254740991,'Invalid inherited native exit deadline')
    remaining=(int(inherited)-time.time_ns()//1_000_000)/1000
    need(remaining>0,'Inherited native exit deadline exhausted')
    return min(cap,remaining)

def execute_bounded(argv,cwd,env,log,timeout):
    return helper.execute(argv,cwd,env,log,remaining_step_seconds(timeout))

def isolated_compiler(deadline):
    bridge=ROOT/'tools/ymcc_sim/global/controller-host-exit/isolate-compiler.mjs'
    node=ROOT.parents[2]/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
    def execute(argv,cwd,env,log,timeout):
        until=min(deadline,int(time.time()*1000)+int(remaining_step_seconds(timeout)*1000))
        request=dict(argv=list(map(str,argv)),cwd=str(cwd),env=env,deadline=until)
        outer=max(1,(until-time.time()*1000)/1000)
        result=subprocess.run([str(node),str(bridge)],input=json.dumps(request),capture_output=True,
                              encoding='utf-8',timeout=outer)
        log.write_text(result.stdout+result.stderr,encoding='utf-8')
        return result
    return execute
def load_fixed_native_build(snapshot,inputs,run):
    source={name:inputs[ROOT/name] for name in FIXED_BUILD_FILES}
    module_file=snapshot/FIXED_BUILD_FILES[-1]
    need(module_file.read_bytes()==source[FIXED_BUILD_FILES[-1]],'Fixed Native reader snapshot differs')
    spec=importlib.util.spec_from_file_location('host_exit_fixed_native_build',module_file)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module.FixedNativeBuild(source,run)
def function(text,name,*,masked=None):
    return process.block(text,r'^(?:\[\[maybe_unused\]\] )?static[^\n;{}]*\b'+name+r'\s*\([^;{}]*\)\s*(?:noexcept\s*)?\{',masked=masked)
def declaration(text,name):
    matches=list(re.finditer(r'^static[^\n;{}]*\b'+name+r'\b[^\n;]*;',text,re.M))
    need(len(matches)==1,'Actual unique global '+name)
    value=matches[0].group()
    return {'text':value,'line':text.count('\n',0,matches[0].start())+1,'sha256':sha(value.encode())}
def main_fragment_continuity(bound_main,current_main,bindings):
    text=current_main.decode('utf-8-sig')
    masked=None
    continuity={}
    for name,bound in bindings.items():
        if bound.get('file')!='native/main.cpp':continue
        if name.startswith('global.'):current=declaration(text,name[7:])
        else:
            if masked is None:masked=helper.mask_cpp(text)
            if bound.get('bindingKind')=='type':current=process.block(text,r'^struct '+re.escape(bound['text'].split()[1])+r'\b[^\n{]*\{',masked=masked)
            elif bound.get('bindingKind')=='enum':current=process.block(text,r'^enum class '+re.escape(bound['typeName'])+r'\s*:[^\n{]+\{',masked=masked)
            elif bound.get('bindingKind')=='template':current=process.block(text,r'^template\s*<\s*(?:class|typename)\s+Build\s*>\s*static void '+name+r'\(',masked=masked)
            else:current=function(text,name,masked=masked)
        continuity[name]={'boundSha256':bound['sha256'],'currentSha256':current['sha256'],'identical':bound['text']==current['text']}
    return {'boundMainSha256':sha(bound_main),'currentMainSha256':sha(current_main),'wholeMainIdentical':bound_main==current_main,'bindings':continuity}
def late_retirement_control(stop):
    eol='\r\n' if '\r\n' in stop else '\n'
    definition='static void inputHostStopLocked('
    early=eol.join(('    if (!shutdownAck) {','        if (g_inputHostServerPipe) {',''))
    after=eol.join(('    if (g_inputHostProcess) {','        // '))
    need(stop.count(definition)==1 and stop.count(early)==1,'Shutdown retirement anchors')
    first=stop.index(early);closing=eol+'    }'+eol;end=stop.index(closing,first)+len(closing)
    readback=stop.index('hidHideCaptureVisibilitySnapshot(releaseSnap)',end)
    wait=stop.index(after,readback)
    need(stop.count('hidHideCaptureVisibilitySnapshot(releaseSnap)')==1 and '"input-host-release-visibility"' in stop[readback:wait],'Shutdown readback precedes wait control')
    return (stop[:first]+stop[end:wait]+stop[first:end]+stop[wait:]).replace(definition,'static void fixtureStopLockedLateRetire(',1)

def observer_function(text):
    # The original signature has a {} default argument before its body.
    masked=helper.mask_cpp(text)
    signature=r'^static json fullPipeChildOutcome\(HANDLE exactChild=nullptr,const std::wstring& exactReceipt=\{\}\)\{'
    matches=list(re.finditer(signature,masked,re.M))
    need(len(matches)==1,'Unique actual observer consumer signature')
    start=matches[0].start();end=matches[0].end();depth=1
    while depth:
        need(end<len(masked),'Unclosed actual observer consumer')
        depth+=(masked[end]=='{')-(masked[end]=='}');end+=1
    value=text[start:end]
    return {'text':value,'line':text.count('\n',0,start)+1,'sha256':sha(value.encode())}

def managed_toolchain_contract(spec,toolchain_root=None):
    original=Path(spec['dotnetRoot']).resolve()
    selected=Path(toolchain_root) if toolchain_root is not None else original
    need(selected.is_absolute(),'Explicit managed toolchain root must be absolute')
    selected=selected.resolve();expected={}
    for row in spec['pinned']:
        declared=Path(row['path']).resolve()
        actual=selected/declared.relative_to(original) if declared.is_relative_to(original) else declared
        key=str(actual.resolve()).lower()
        need(key not in expected,'Managed toolchain mapping must preserve unique input roles')
        expected[key]=row['sha256']
    return selected,expected

def load_managed_child(file,toolchain_root=None):
    data=file.read_bytes();value=json.loads(data)
    need(value.get('kind')=='ymcc-managed-retained-child-v1' and value.get('preparedOnly') is True and value.get('executedCases')==0,'Prepared-only managed child descriptor required')
    spec=json.loads((ROOT/'tools/ymcc_sim/global/inputhost-protocol/toolchain-inputs.json').read_bytes())
    selectedToolchainRoot,expected=managed_toolchain_contract(spec,toolchain_root)
    need(Path(value['program']['path']).resolve()==(selectedToolchainRoot/'dotnet.exe').resolve(),'Exact pinned dotnet host required')
    need(value.get('runtimeVersion')==spec['runtimeVersion'],'Pinned managed runtime version required')
    need(Path(value['assembly']['path']).resolve()==(file.parent/'integrated/bin/Release/net10.0/Fixture.dll').resolve(),'Exact prepared managed assembly required')
    need(value.get('argumentsTemplate')==['<assembly>','--retained-owner-child','<proofPath>','<nonce>','<nativeParentPid>'],'Managed retained child exact command contract')
    actual={str(Path(row['path']).resolve()).lower():row['sha256'] for row in value['toolchainInputs']}
    need(actual==expected and len(actual)==len(value['toolchainInputs']),'Exact original managed toolchain closure required')
    need(value.get('sourceStable') is True and value.get('runtimeSourceClosureStable') is True and value.get('toolchainStable') is True and value.get('fixtureExecuted') is False and value.get('behaviorPass') is None,'Actual preparation closure required without a business PASS')
    commands=value['buildCommands'];need(len(commands)==1,'Single original managed preparation build required')
    build=commands[0]
    need(build['label']=='Release-build' and build['status']==0 and not build.get('signal') and not build.get('error'),'Successful managed preparation build receipt required')
    need(Path(build['exe']).resolve()==Path(value['program']['path']).resolve() and Path(build['cwd']).resolve()==(file.parent/'integrated').resolve() and build['argv']==['build','Fixture.csproj','-c','Release','--nologo','-v:q','-p:UseSharedCompilation=false','-nodeReuse:false'],'Exact managed preparation recipe required')
    groups=[value['program'],value['assembly'],value['sdkBinding'],value['toolchainManifest'],value['toolchainReceipt'],value['inputSnapshotManifest'],value['consumerExtractions'],*value['buildReceipts'],*value['sourceSnapshots'],*value['runtimeFiles'],*value['sourceInputs'],*value['generatedInputs'],*value['toolchainInputs']]
    pins={}
    for row in groups:
        path=Path(row['path']);need(path.is_absolute() and path.is_file() and not path.is_symlink() and not (getattr(path.lstat(),'st_file_attributes',0)&0x400),'Managed child regular absolute input required')
        item={'path':str(path.resolve()),'bytes':row['bytes'],'sha256':row['sha256']}
        key=item['path'].lower();need(key not in pins or pins[key]==item,'Conflicting managed input identity')
        pins[key]=item
    sources={str(Path(row['path']).resolve()).lower() for row in value['sourceInputs']}
    for rel in ('tools/input_host_managed_lifecycle_terminal_selftest.mjs','tools/fixtures/input_host_managed_lifecycle_20261023/TerminalCases.cs','InputHost/Program.cs','InputHost/HostTerminalCleanup.cs','tools/ymcc_sim/global/inputhost-protocol/toolchain-inputs.json'):
        need(str((ROOT/rel).resolve()).lower() in sources,'Missing actual managed origin '+rel)
    pins[str(file).lower()]={'path':str(file),'bytes':len(data),'sha256':sha(data)}
    rows=list(pins.values());verify_managed_inputs(rows)
    return value,rows

def verify_managed_inputs(rows):
    for row in rows:
        path=Path(row['path']);data=path.read_bytes()
        need(len(data)==row['bytes'] and sha(data)==row['sha256'],'Managed handoff input changed: '+str(path))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out',type=Path,default=Path('G:/YeManCC-Work/Testing/YMCC/Evidence/VC-NativeExitParent23')/dt.datetime.now().strftime('%H%M%S-%f'))
    parser.add_argument('--expected-main-sha256',required=True)
    parser.add_argument('--frozen-main',type=Path,help='Diagnostic only: use an explicitly pinned main.cpp from core evidence')
    parser.add_argument('--profiles',nargs='+',choices=('Release','Checked'),default=['Release','Checked'])
    parser.add_argument('--build-only',action='store_true')
    parser.add_argument('--fixed-native-build',action='store_true',help='Pin and validate actual compile/link inputs before runtime')
    parser.add_argument('--isolated-compiler-deadline-ms',type=int)
    parser.add_argument('--managed-retained-child',type=Path,help='Explicit prepared existing managed permanent-output child; only unprotected-uncooperative')
    parser.add_argument('--managed-toolchain-root',type=Path,help='Explicit same-byte toolchain relocation used by the managed preparation; default retains the declared root')
    parser.add_argument('--scenarios',nargs='+',choices=SCENARIOS,default=list(DEFAULT_SCENARIOS))
    parser.add_argument('--exit-owner-reference',type=Path,help='Explicit frozen historical header for a bounded negative control; never changes product')
    parser.add_argument('--coordinator-observer-reference',type=Path,help='Frozen original pipe_cases.inc only for the isolated coordinator-observer-close negative; never changes product')
    args=parser.parse_args()
    remaining_step_seconds(1)
    observerOnly=args.scenarios==['coordinator-observer-close']
    shutdownOrder=any(name in SHUTDOWN_ORDER_SCENARIOS for name in args.scenarios)
    compilerDeadline=args.isolated_compiler_deadline_ms
    frozen=args.frozen_main.resolve(strict=True) if args.frozen_main else None
    if frozen:
        evidence=(ROOT.parents[2]/'Testing/YMCC/Evidence').resolve(strict=True)
        need(shutdownOrder and args.fixed_native_build and compilerDeadline is not None and
             frozen.is_relative_to(evidence) and frozen.name=='main.cpp' and frozen.is_file(),
             'Frozen main requires a core evidence main.cpp and the isolated shutdown-order route')
    need(compilerDeadline is None or (shutdownOrder and args.fixed_native_build and
         0<compilerDeadline-time.time()*1000<=180000),'Isolated compiler requires the bounded shutdown-order route')
    exitInflight=any(name in EXIT_INFLIGHT_SCENARIOS for name in args.scenarios)
    need(not exitInflight or (tuple(args.scenarios)==EXIT_INFLIGHT_SCENARIOS and args.fixed_native_build and
      not args.build_only and not args.exit_owner_reference and not args.coordinator_observer_reference),
      'Exit in-flight requires the exact positive/control pair on a fixed native build')
    need(not exitInflight or sorted(args.profiles)==['Checked','Release'],
      'Exit in-flight requires Release and Checked exactly once each')
    need(not shutdownOrder or not args.build_only and not args.exit_owner_reference and not args.coordinator_observer_reference and
      set(args.scenarios)==set((*SHUTDOWN_ORDER_SCENARIOS,'healthy-ordinary','unprotected-uncooperative')) and len(args.scenarios)==4,
      'Shutdown ordering requires the exact original/declined/late control set')
    need(not args.managed_retained_child or args.scenarios==['unprotected-uncooperative'] and not args.exit_owner_reference and not args.coordinator_observer_reference,'Managed handoff requires the exact existing unprotected scenario and current product owner')
    managedFile=args.managed_retained_child.resolve() if args.managed_retained_child else None
    need(not args.managed_toolchain_root or managedFile,'Managed toolchain override requires the actual prepared managed child')
    managed,managedPins=load_managed_child(managedFile,args.managed_toolchain_root) if managedFile else (None,[])
    need('coordinator-observer-close' not in args.scenarios or observerOnly,'Observer case must be selected alone')
    need(not args.coordinator_observer_reference or observerOnly and args.coordinator_observer_reference.is_absolute() and args.coordinator_observer_reference.is_file(),'Observer reference requires the single observer case and an existing absolute file')
    need(not observerOnly or not args.exit_owner_reference,'Observer case cannot replace the product exit-owner header')
    out=args.out.resolve();need(not out.exists(),'Fresh evidence required');out.mkdir(parents=True)
    files=[Path(__file__).resolve(),PROCESS,process.HELPER,*sorted(FIX.glob('*')),
      ROOT/'tools/fixtures/input_host_process_retirement/environment.hpp',ROOT/'tools/fixtures/input_host_process_retirement/suite.cpp.in',
      *[ROOT/'native'/name for name in ('main.cpp','input_host_process_retirement.h','virtual_controller_stop_runtime.h','virtual_controller_runtime_contract.h','virtual_start_protection.h','input_capture_completion.h','exit_cleanup_wait.h','input_host_exit_retirement.h','input_host_exit_owner_runtime.h','input_host_pipe_transport.h','input_host_diagnostic_dispatch.h','virtual_target_return_record.h','virtual_target_return_runtime.h',
        'auto_close_wait.h','log_snapshot_state.h','input_host_shared_power.h','sleep_power_dispatch.h','sleep_power_observation.h','sleep_power_revocation.h','sleep_power_state.h','virtual_recovery_intent.h','game_input_override.h','virtual_controller_queued_start_runtime.h','screen_touchpads.h')],ROOT/'deps/json/json.hpp']
    files.extend([ROOT/'tools/input_pipe_retirement_memory_selftest.cpp',ROOT/'tools/input_pipe_test_allocation_fault.h'])
    files.append(ROOT/'tools/fixtures/input_coordinator_lifecycle/pipe_cases.inc')
    if args.coordinator_observer_reference:files.append(args.coordinator_observer_reference.resolve())
    if args.exit_owner_reference:files.append(args.exit_owner_reference.resolve())
    if args.fixed_native_build:files.extend(ROOT/name for name in FIXED_BUILD_FILES)
    inputs={p:p.read_bytes() for p in files if p.is_file()}
    if frozen:inputs[ROOT/'native/main.cpp']=frozen.read_bytes()
    receipt={'createdAt':dt.datetime.now(dt.timezone.utc).isoformat(),'status':'PREPARING','parentStatus':'INCOMPLETE','productPass':False,'localOwnerRegressionVerified':False,
      'realHostOrSdkExecuted':False,'realMainExecuted':False,'productionModified':False,'managedToolchainRoot':str(Path(managed['program']['path']).resolve().parent) if managedFile else None,'inputs':[{'path':str(p),'sha256':sha(data)} for p,data in inputs.items()]}
    try:
        if frozen:
            receipt['frozenMain']={'path':str(frozen),'sha256':sha(inputs[ROOT/'native/main.cpp'])}
            next(row for row in receipt['inputs'] if row['path']==str(ROOT/'native/main.cpp'))['path']=str(frozen)
        mainText=inputs[ROOT/'native/main.cpp'].decode('utf-8-sig');stopText=inputs[ROOT/'native/virtual_controller_stop_runtime.h'].decode('utf-8-sig')
        receipt['mainSha256']=sha(inputs[ROOT/'native/main.cpp']);need(receipt['mainSha256']==args.expected_main_sha256.lower(),'Explicit main freeze mismatch')
        source=out/'source';source.mkdir()
        for path,data in inputs.items():
            if not path.is_relative_to(ROOT):continue
            dest=source/path.relative_to(ROOT);dest.parent.mkdir(parents=True,exist_ok=True);dest.write_bytes(data)
        if args.exit_owner_reference:
            ref=args.exit_owner_reference.resolve();need(ref in inputs,'Missing frozen reference header')
            (source/'native/input_host_exit_owner_runtime.h').write_bytes(inputs[ref])
            receipt['historicalHeaderReference']={'path':str(ref),'sha256':sha(inputs[ref]),'compiledAs':'native/input_host_exit_owner_runtime.h','isCurrentProductHeader':False}
        bindings={}
        for name in ('inputHostPrimaryThreadRetirementProvenLocked','inputHostClearLocked','ymStartHostExitWait','inputHostQuiesceForCaptureExit',
          'inputHostPipeCloseOwned','inputHostPipeRetirementProvenLocked','inputHostPipeOnlyReturnAdmittedLocked','inputHostReconcileQuarantineOnLifecycleThread','inputHostExitFenceRaised','inputCaptureClearExitConfiguration','inputCaptureAwaitStopForExit','inputCaptureExitOwnershipReleased','inputCaptureExitProducerOwnershipReleased','postExitReadyOnce','exitCleanupThreadProc','tryStartExitCleanupWorker','inputCaptureBeginExitOwner','inputCaptureEnsureExitOwner'):
            bindings[name]={'file':'native/main.cpp',**function(mainText,name)}
        quarantineType=process.block(mainText,r'^struct InputHostQuarantineLogState\s*:[^\n{]+\{')
        bindings['fixture.quarantineLogStateType']={'file':'native/main.cpp','bindingKind':'type',**quarantineType}
        logFunction=process.block(mainText,r'^template\s*<\s*(?:class|typename)\s+Build\s*>\s*static void inputHostLogQuarantineObservationLocked\(')
        bindings['inputHostLogQuarantineObservationLocked']={'file':'native/main.cpp','bindingKind':'template',**logFunction}
        wakeType=process.block(mainText,r'^struct InputHostKeptTupleWakeProof\s*\{')
        bindings['fixture.keptTupleWakeProofType']={'file':'native/main.cpp','bindingKind':'type',**wakeType}
        transportReason=process.block(inputs[ROOT/'native/screen_touchpads.h'].decode('utf-8-sig'),r'^enum class NativeTransportReason\s*:[^\n{]+\{')
        bindings['fixture.transportReason']={'file':'native/screen_touchpads.h','bindingKind':'type',**transportReason}
        partialScope=process.block(inputs[ROOT/'native/virtual_controller_queued_start_runtime.h'].decode('utf-8-sig'),r'^namespace ymcc::inputHost::partialStartCleanup\s*\{')
        bindings['partialStartCleanup']={'file':'native/virtual_controller_queued_start_runtime.h',**partialScope}
        for name in ('inputHostStopRestoresVisibilityWithoutProof','inputHostStopHoldsPhysicalVisibility','inputHostOwnedCleanupProvenLocked','inputHostDisabledCleanupProvenLocked','inputHostStopLocked','inputHostStop'):
            bindings[name]={'file':'native/virtual_controller_stop_runtime.h',**function(stopText,name)}
        visibility=''
        if shutdownOrder:
            names=('hidHideParseVisibilitySnapshotDetail','hidHideCaptureVisibilitySnapshotViaPipe','hidHideCaptureVisibilitySnapshot')
            masked=helper.mask_cpp(mainText)
            snap=process.block(mainText,r'^struct HidHideVisibilitySnapshot\s*\{',masked=masked)
            bindings['fixture.visibilitySnapshotType']={'file':'native/main.cpp','bindingKind':'type',**snap}
            for name in names:bindings[name]={'file':'native/main.cpp',**function(mainText,name,masked=masked)}
            visibility='\n'.join(bindings[name]['text'] for name in names)
        hostNames=('g_inputHostCreatedIdentity','g_inputHostExitForceSpent','g_inputHostUnadoptedPipe','g_inputHostProcess','g_inputHostPrimaryThread','g_inputHostServerPipe','g_inputHostRunId','g_inputHostEpoch','g_exitSessionId','g_inputHostFrameReplyBinding','g_inputHostFaultHoldsStart')
        exitNames=('g_hwnd','g_summonQuit','g_autoCloseThread','g_exitRequested','g_exitReadyPosted','g_exitCode','g_exitCleanupThread','g_exitCleanupCompleted','g_exitCleanupStage',
          'g_exitBeginTick','g_exitCleanupWorkerFailureReported','g_recoveryExitEvent','g_captureExitReleased','g_inputHostExitFence','g_captureExitProducerReturned','g_captureExitProducerGeneration','g_inputCaptureStop','g_captureGeneration','g_captureMmTimerRetired')
        hostNames=(*hostNames,'g_inputHostCompactFrameRequest')
        extraNames=('g_powerLifecycle','g_sharedPowerSuspendSerial','g_autoCloseWait','g_inputHostInputPowerCache','g_inputHostRecoveryIntent','g_hidHidePhysicalIdentityMx','g_xinputReconfirmPhysicalRoot',
           'g_inputHostQuarantineBusLogState','g_inputHostQuarantineLifecycleLogState','g_inputHostQuarantineHeldLogState','g_inputHostKeptTupleWakeProof')
        queueTypes=[]
        if exitInflight:
            masked=helper.mask_cpp(mainText)
            for name in ('MsiNativeForegroundReadyWork','InputHostLifecycleWork','InputHostLateHidePublication'):
                binding=process.block(mainText,r'^struct '+name+r'\s*\{',masked=masked)
                bindings['fixture.'+name]={'file':'native/main.cpp','bindingKind':'type',**binding}
                queueTypes.append(binding['text']+';')
            extraNames+=('g_inputHostLifecycleWorkMx','g_inputHostLifecycleWorkRequested','g_inputHostLifecycleWorkQueue',
              'g_inputHostExitFenceRefusals','g_inputHostExitFenceRefusalRows','kInputHostExitFenceRefusalRowMax')
            for name in ('beginAsyncExit','inputHostRaiseExitFence','inputHostLifecycleWorkIsCleanup','inputHostExitFenceBlocks',
                         'inputHostExitFenceLogRefusal','inputHostQueueLifecycleWork','inputHostQueueLifecycleWorkInternal',
                         'inputHostSleepRepairWork','inputHostSameForegroundReady'):
                bindings[name]={'file':'native/main.cpp',**function(mainText,name,masked=masked)}
        for name in hostNames+exitNames+extraNames:bindings['global.'+name]={'file':'native/main.cpp',**declaration(mainText,name)}
        targetReturnText=inputs[ROOT/'native/virtual_target_return_runtime.h'].decode('utf-8-sig')
        maskedMain=helper.mask_cpp(mainText)
        powerType=process.block(mainText,r'^enum class PowerLifecycle\s*:[^\n{]+\{',masked=maskedMain)
        bindings['fixture.powerLifecycleType']={'file':'native/main.cpp','bindingKind':'enum','typeName':'PowerLifecycle',**powerType}
        powerFunctions=('currentPowerGeneration','captureSharedPowerLifecycle','sharedPowerLifecycleCurrent')
        for name in powerFunctions:bindings[name]={'file':'native/main.cpp',**function(mainText,name,masked=maskedMain)}
        returnPower=process.block(targetReturnText,r'^struct InputHostRuntimeReturnPower\s*\{')
        bindings['inputHostRuntimeReturnPower']={'file':'native/virtual_target_return_runtime.h','bindingKind':'type',**returnPower}
        targetState=process.block(targetReturnText,r'^struct State\s*\{')
        need('std::vector<ymcc::targetReturn::Origin> proven;' in targetState['text'],'Actual current-proof collection type changed')
        bindings['inputHostTargetReturnCurrentProofPendingLocked']={'file':'native/virtual_target_return_runtime.h',**function(targetReturnText,'inputHostTargetReturnCurrentProofPendingLocked')}
        bindings['fixture.targetCurrentProofPort']={'file':'native/virtual_target_return_runtime.h','sha256':targetState['sha256'],'sourceStateSha256':targetState['sha256'],'compiledCollectionMember':'std::vector<ymcc::targetReturn::Origin> proven;','fixtureOnly':True,'scope':'Only the actual current-proof getter is executed; durable session/history and physical-return consumers remain separate.'}
        globals='\n'.join(bindings['global.'+name]['text'] for name in hostNames)
        envDir=source/'tools/fixtures/input_host_native_exit_parent'
        (envDir/'actual_host_handle_globals.hpp').write_bytes((globals+'\n').encode())
        env=inputs[ROOT/'tools/fixtures/input_host_process_retirement/environment.hpp'].decode('utf-8-sig')
        # Reuse existing explicit OS/protocol/physical ports, removing exactly
        # the two definitions now executed from actual production source.
        for pattern in (r'^static std::string g_exitSessionId=.*?;\n',r'^static DWORD ymStartHostExitWait\(HANDLE process\).*?\n',r'^static void inputHostPipeCloseOwned\(HANDLE\).*?\n',r'^static bool inputHostPipeRetirementProvenLocked\(\).*?\n'):
            env,n=re.subn(pattern,'',env,flags=re.M);need(n==1,'Bind reused memory leaf '+pattern)
        oldLeaf='static void msiDinputStopForLifecycle(const char*,bool){g_msiDinputReturnOwed=false;}'
        need(env.count(oldLeaf)==1,'Existing typed MSI stop leaf')
        env=env.replace(oldLeaf,'static void msiDinputStopForLifecycle(const char*,bool,bool){g_msiDinputReturnOwed=false;}\nstatic bool msiOwnedReturnOffEndpointAbsent(){return ports.endpointAbsent;}')
        oldNeed='static void need(bool value,const char* message){if(!value)throw std::runtime_error(message);}'
        need(env.count(oldNeed)==1,'Existing need assertion leaf')
        env=env.replace(oldNeed,'static std::atomic<unsigned> fixtureAssertionCount{0};\nstatic void need(bool value,const char* message){++fixtureAssertionCount;if(!value)throw std::runtime_error(message);}')
        if exitInflight:
            oldQueue='static bool inputHostQueueLifecycleWork(const char*){++ports.queued;return true;}'
            need(env.count(oldQueue)==1,'Existing lifecycle queue port')
            env=env.replace(oldQueue,'static bool inputHostQueueLifecycleWork(const char*);')
            # Shell notification cleanup is outside this private controller fixture.
            env+='\nstatic void clearTemporaryNotification(HWND) noexcept {}\n'
        (envDir/'environment.hpp').write_bytes(env.encode())
        leafText=inputs[ROOT/'tools/input_pipe_retirement_memory_selftest.cpp'].decode('utf-8-sig')
        marker='using json=nlohmann::json;'
        need(leafText.count(marker)==1,'Actual pipe memory prefix anchor')
        (envDir/'actual_pipe_leaves.hpp').write_bytes(leafText[:leafText.index(marker)].encode())
        ownerPath=args.exit_owner_reference.resolve() if args.exit_owner_reference else ROOT/'native/input_host_exit_owner_runtime.h'
        ownerText=inputs[ownerPath].decode('utf-8-sig')
        for name in ('inputHostExitLocalOwnershipReleased','inputHostNoteExitStopAttempted','inputHostTryOrdinaryStopForExit','inputHostRetireLocalResourcesForExit','inputHostAwaitLocalRetirementForExit'):
            bindings[name]={'file':str(ownerPath),'compiledAs':'native/input_host_exit_owner_runtime.h',**function(ownerText,name)}
        observerPath=args.coordinator_observer_reference.resolve() if args.coordinator_observer_reference else ROOT/'tools/fixtures/input_coordinator_lifecycle/pipe_cases.inc'
        observer=observer_function(inputs[observerPath].decode('utf-8-sig'))
        bindings['fixture.fullPipeChildOutcome']={'file':str(observerPath),'fixtureOnly':True,**observer}
        (source/'coordinator-observer-selected.inc').write_bytes(inputs[observerPath])
        receipt['coordinatorObserverBinding']={'path':str(observerPath),'sha256':sha(inputs[observerPath]),'functionSha256':observer['sha256'],'isCurrentOriginalFixture':not bool(args.coordinator_observer_reference),'fixtureOnly':True}
        child=process.block(inputs[ROOT/'tools/fixtures/input_host_process_retirement/suite.cpp.in'].decode('utf-8-sig'),r'^struct Child\s*\{')['text']+';'
        bindings['reusedChild']={'file':'tools/fixtures/input_host_process_retirement/suite.cpp.in','sha256':sha(child.encode()),'adaptation':'retain real primary; fixture child assigned to its own kill-on-close job before resume; fallback never counts as product pass'}
        child=child.replace('HANDLE process=nullptr,release=nullptr;','HANDLE process=nullptr,release=nullptr,primary=nullptr,job=nullptr;')
        old='process=pi.hProcess;need(::CloseHandle(pi.hThread)!=FALSE,"close child primary thread");'
        need(child.count(old)==1,'Existing private child constructor anchor')
        child=child.replace('TRUE,CREATE_NO_WINDOW,','TRUE,CREATE_NO_WINDOW|CREATE_SUSPENDED,')
        childAnchor='        STARTUPINFOW si{};si.cb=sizeof(si);PROCESS_INFORMATION pi{};'
        need(child.count(childAnchor)==1,'Private child command ownership anchor')
        child=child.replace(childAnchor,'        std::wstring application(exe);configureManagedChild(application,command);\n'+childAnchor)
        child=child.replace('CreateProcessW(exe,command.data(),','CreateProcessW(application.c_str(),command.data(),')
        child=child.replace(old,'''process=pi.hProcess;primary=pi.hThread;
        job=CreateJobObjectW(nullptr,nullptr);need(job!=nullptr,"create private child job");
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
        limits.BasicLimitInformation.LimitFlags=JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        need(SetInformationJobObject(job,JobObjectExtendedLimitInformation,&limits,sizeof(limits))!=FALSE,"configure private child job");
        need(AssignProcessToJobObject(job,process)!=FALSE,"assign only newly created private child");
        need(ResumeThread(primary)!=static_cast<DWORD>(-1),"resume private child after job ownership");''')
        child=child.replace('        if(release)::CloseHandle(release);','        if(primary){SetHandleInformation(primary,HANDLE_FLAG_PROTECT_FROM_CLOSE,0);::CloseHandle(primary);}\n        if(release)::CloseHandle(release);\n        if(job)::CloseHandle(job);',1)
        production=bindings['inputHostTargetReturnCurrentProofPendingLocked']['text']+'\n'+logFunction['text']+'\n'+partialScope['text']+'\n'
        production+='\n'.join(bindings[name]['text'] for name in ('ymStartHostExitWait','inputHostPipeCloseOwned','inputHostPipeRetirementProvenLocked','inputHostPrimaryThreadRetirementProvenLocked','inputHostClearLocked','inputHostStopRestoresVisibilityWithoutProof','inputHostStopHoldsPhysicalVisibility',
          'inputHostOwnedCleanupProvenLocked','inputHostDisabledCleanupProvenLocked','inputHostStopLocked','inputHostStop','inputHostPipeOnlyReturnAdmittedLocked','inputHostReconcileQuarantineOnLifecycleThread','inputHostExitFenceRaised','inputHostQuiesceForCaptureExit','inputCaptureClearExitConfiguration','inputCaptureAwaitStopForExit','inputCaptureExitOwnershipReleased','inputCaptureExitProducerOwnershipReleased'))
        production+='\n#include "input_host_exit_owner_runtime.h"\n'
        production+='\n'.join(bindings[name]['text'] for name in ('postExitReadyOnce','exitCleanupThreadProc','tryStartExitCleanupWorker','inputCaptureBeginExitOwner','inputCaptureEnsureExitOwner'))
        template=inputs[FIX/'suite.cpp.in'].decode('utf-8-sig')
        watchdog=''
        if exitInflight:
            rows=re.findall(r'^#define EXIT_CLEANUP_WATCHDOG_(?:TIMER_ID|MS)\b[^\r\n]+',mainText,re.M)
            need(len(rows)==2,'Unique exit watchdog definitions');watchdog='\n'.join(rows)
            begin=bindings['beginAsyncExit']['text'];anchor='    inputHostRaiseExitFence(trigger);'
            need(begin.count(anchor)==1,'Unique exit entry fence call')
            control=begin.replace('static void beginAsyncExit(','static void fixtureBeginAsyncExitWithoutFence(',1).replace(anchor,'',1)
            queue=('inputHostLifecycleWorkIsCleanup','inputHostExitFenceBlocks','inputHostExitFenceLogRefusal',
                   'inputHostSleepRepairWork','inputHostSameForegroundReady','inputHostQueueLifecycleWorkInternal',
                   'inputHostQueueLifecycleWork','inputHostRaiseExitFence')
            production+='\n'+'\n'.join(bindings[name]['text'] for name in queue)+'\n'+begin+'\n'+control
            template='#define YMCC_EXIT_INFLIGHT 1\n'+template
            receipt['exitInflightScope']={'explicitOnly':True,'actualBeginSha256':sha(begin.encode()),'controlBeginSha256':sha(control.encode()),
              'controlOmission':'inputHostRaiseExitFence(trigger)','pipeCompletion':'actual transport Runtime with existing controlled memory Win32 leaves',
              'managedHostOrRecoveryDispatchExecuted':False}
        if shutdownOrder:
            stop=bindings['inputHostStopLocked']['text'];late=late_retirement_control(stop)
            actual=stop.replace('static void inputHostStopLocked(','static void fixtureStopLockedCurrent(',1)
            need(production.count(stop)==1,'Unique Stop definition in the directed consumer')
            production=production.replace(stop,'static void inputHostStopLocked(const char* reason);\n'+actual+'\n'+late+'''
static void inputHostStopLocked(const char* reason){
    fixtureEnteredStop=true;
    if(fixtureLateRetire)fixtureStopLockedLateRetire(reason);
    else fixtureStopLockedCurrent(reason);
}''',1)
            template='#define YMCC_EXIT_SHUTDOWN_ORDER 1\n'+template
            receipt['shutdownOrderingScope']={'port':'application rejection only; no real wire failure','explicitOnly':True,
              'actualStopSha256':sha(stop.encode()),'lateRetireVariantSha256':sha(late.encode()),'lateRetireExpectedQueries':1,'peerEofAcceptance':False}
        for marker,value in [('@@VISIBILITY_TYPE@@',bindings['fixture.visibilitySnapshotType']['text']+';' if shutdownOrder else ''),('@@VISIBILITY_FUNCTIONS@@',visibility),('@@EXIT_INFLIGHT_WATCHDOG@@',watchdog)]:
            need(template.count(marker)==1,'Fixture marker '+marker);template=template.replace(marker,value)
        for marker,value in [('@@EXIT_GLOBALS@@','\n'.join([powerType['text']+';',*(bindings['global.'+name]['text'] for name in exitNames),quarantineType['text']+';',wakeType['text']+';',*queueTypes,*(bindings['global.'+name]['text'] for name in extraNames)])),('@@RETURN_POWER@@','\n'.join([*(bindings[name]['text'] for name in powerFunctions),returnPower['text']+';'])),('@@TRANSPORT_REASON@@',transportReason['text']+';'),('@@PRODUCTION@@',production),('@@PRIVATE_CHILD@@',child),('@@COORDINATOR_OBSERVER_CONSUMER@@',observer['text'])]:
            need(template.count(marker)==1,'Fixture marker '+marker);template=template.replace(marker,value)
        fixture=out/'fixture.cpp';fixture.write_bytes(template.encode())
        save(out/'source-bindings.json',bindings)
        fixed=load_fixed_native_build(source,inputs,out) if args.fixed_native_build else None
        if fixed:
            compiler,envVars=fixed.compiler,dict(fixed.env)
            receipt['compiler'],receipt['fixedNativeBuild']=fixed.compiler_receipt,fixed.receipt
            local_pins={source/p.relative_to(ROOT):sha(data) for p,data in inputs.items() if p.is_relative_to(ROOT)}
            generated={envDir/name for name in ('environment.hpp','actual_pipe_leaves.hpp','actual_host_handle_globals.hpp')}
            local_pins.update({p:sha(p.read_bytes()) for p in generated})
            local_pins[source/'native/input_host_exit_owner_runtime.h']=sha(inputs[ownerPath])
            required_local=generated|{source/'native/input_host_exit_owner_runtime.h',source/'native/sleep_power_dispatch.h',source/'deps/json/json.hpp'}
        else:
            compiler,envVars=helper.compiler_environment(out)
            receipt['compiler']={'path':str(compiler),'sha256':sha(compiler.read_bytes()),'vcvarsSha256':sha(helper.VCVARS.read_bytes()),'windowsSDKVersion':envVars.get('WindowsSDKVersion')}
        receipt['profiles']=[]
        managedEnvKeys=('YMCC_NATIVE_EXIT_MANAGED_PROGRAM','YMCC_NATIVE_EXIT_MANAGED_ASSEMBLY','YMCC_NATIVE_EXIT_MANAGED_PROOF','YMCC_NATIVE_EXIT_MANAGED_NONCE','YMCC_NATIVE_EXIT_MANAGED_PROOF_MUTATION')
        for key in managedEnvKeys:envVars.pop(key,None)
        if managed:
            receipt['managedChild']={'descriptor':{'path':str(managedFile),'sha256':sha(managedFile.read_bytes())},'preparedInputs':managedPins,'originalManagedCase':'terminal-shutdown-output-fixed','handshakeOnly':True,'realSdkLoaded':False}
            for key in list(envVars):
                if key.upper().startswith(('COR_','CORECLR_','COMPLUS_','DOTNET_STARTUP_HOOKS','DOTNET_ADDITIONAL_DEPS','DOTNET_SHARED_STORE','DOTNET_ROOT','DOTNET_ROLL_FORWARD','DOTNET_HOST_PATH','DOTNET_MULTILEVEL_LOOKUP')):envVars.pop(key,None)
            envVars.update({'DOTNET_ROOT':str(Path(managed['program']['path']).parent),'DOTNET_ROLL_FORWARD':'Disable','DOTNET_MULTILEVEL_LOOKUP':'0','DOTNET_CLI_TELEMETRY_OPTOUT':'1'})
        receipt['historicalFailureRetained']={'path':'G:/YeManCC-Work/Testing/YMCC/Evidence/VC-NativeExitParent23/r4/RESULT.json','status':'FAIL; not rewritten or promoted'}
        for profile in dict.fromkeys(args.profiles):
            flags={'Release':['/MT','/O2','/DNDEBUG'],'Checked':['/MTd','/Od','/D_DEBUG']}[profile]
            target=out/profile;target.mkdir();exe=target/'fixture.exe'
            argv=[compiler,'/nologo','/std:c++20','/utf-8','/EHsc','/W4','/WX','/wd4505','/permissive-',*flags,'/I'+str(source/'native'),'/I'+str(source/'deps/json'),'/I'+str(envDir),'/I'+str(source/'tools'),fixture,'/Fo'+str(target/'fixture.obj'),'/Fe'+str(exe)]
            if fixed:
                execute=execute_bounded if compilerDeadline is None else isolated_compiler(compilerDeadline)
                binary=fixed.compile(execute,argv,target,fixture,exe,profile,'parent',local_pins,required_local,60)
            else:
                save(target/'build-command.json',[str(v) for v in argv]);built=execute_bounded(argv,target,envVars,target/'build.log',60)
                need(built.returncode==0,'Compile failed '+str(target/'build.log'))
            scenarios=[]
            if args.build_only:
                receipt['profiles'].append({'name':profile,'binarySha256':sha(exe.read_bytes()),'executedThisRun':False,'status':'BUILD_ONLY_NOT_RUN'})
                continue
            for scenario in dict.fromkeys(args.scenarios):
                scenarioStart=time.perf_counter()
                if managed:
                    proof=target/'managed-retained-proof.json';need(not proof.exists(),'Fresh managed proof required')
                    envVars.update({'YMCC_NATIVE_EXIT_MANAGED_PROGRAM':managed['program']['path'],'YMCC_NATIVE_EXIT_MANAGED_ASSEMBLY':managed['assembly']['path'],'YMCC_NATIVE_EXIT_MANAGED_PROOF':str(proof),'YMCC_NATIVE_EXIT_MANAGED_NONCE':uuid.uuid4().hex})
                    save(target/'managed-invocation.json',{'scenario':scenario,'program':managed['program'],'assembly':managed['assembly'],'proof':str(proof),'nonce':envVars['YMCC_NATIVE_EXIT_MANAGED_NONCE'],'environment':{key:envVars.get(key) for key in (*managedEnvKeys,'DOTNET_ROOT','DOTNET_ROLL_FORWARD','DOTNET_MULTILEVEL_LOOKUP')}})
                if fixed:fixed.admit_runtime(binary)
                ran=execute_bounded([exe,scenario],target,envVars,target/(scenario+'-run.log'),30)
                need(ran.stdout.strip(),'No scenario output: '+scenario)
                result=json.loads(ran.stdout);save(target/(scenario+'-result.json'),result)
                need(ran.returncode==0 and result['scopedLocalOwnerPass'] is True,'Actual local-owner regression failed: '+scenario+' '+str(target))
                if exitInflight:
                    observation=result['exitInflight']
                    control=scenario==EXIT_INFLIGHT_SCENARIOS[1]
                    counts=tuple(observation[key] for key in ('queueBeforeCompletion','queueAfterCompletion','refusals'))
                    need(result['scenario']==scenario and observation['originalEntryPolicyAccepted'] is not control and observation['expectedOmissionRejected'] is control
                        and observation['completionAfterEntry'] is True and type(observation['activePrivateChildProcessesBeforeClose']) is int
                        and observation['activePrivateChildProcessesBeforeClose']==0,
                        'Exit in-flight policy and independent resource proof required: '+scenario)
                    need(observation['fenceAtCompletion'] is not control and observation['lateWorkAdmitted'] is control
                        and observation['dispatchExecuted'] is False and observation['kernelWire'] is False
                        and all(type(count) is int for count in counts) and counts==((1,2,0) if control else (0,0,1)),
                        'Exit in-flight queue observations contradict the expected policy: '+scenario)
                if managed:
                    handoff=result.get('managedRetainedOwnerHandoff',{})
                    need(handoff.get('nativeOriginalExitOwnerExecuted') is True and handoff.get('sameOwnedProcessAndPrimary') is True and handoff.get('fixtureGateOpenedBeforeRetirement') is False and handoff.get('forcedOnce') is True and handoff.get('jobActiveProcessesBeforeClose')==0,'Actual managed-to-native owner return proof required')
                    raw=proof.read_bytes();need(json.loads(raw)==handoff['proof'],'Native result must consume exact managed proof bytes')
                    receipt['managedChild'].setdefault('proofs',[]).append({'path':str(proof),'bytes':len(raw),'sha256':sha(raw)})
                need(result['fixtureCleanup']['privateHandlesClosed'] and not result['fixtureCleanup']['childKillOrEventBackstop'],'Production must retire child/primary/pipe before fixture handle cleanup')
                scenarios.append({'name':scenario,'exitCode':ran.returncode,'wallSeconds':time.perf_counter()-scenarioStart,'executedThisRun':True,'result':result})
            if fixed:fixed.check_tools()
            imported=execute_bounded([compiler.parent/'dumpbin.exe','/imports',exe],target,envVars,target/'imports.txt',15)
            need(imported.returncode==0 and not any(v in imported.stdout.lower() for v in helper.FORBIDDEN),'Unexpected device/UI/product import')
            receipt['profiles'].append({'name':profile,'binarySha256':sha(exe.read_bytes()),'scenarios':scenarios})
        if managed:
            verify_managed_inputs(managedPins);receipt['managedChild']['inputsStable']=True
        main_path=ROOT/'native/main.cpp'
        continuity=main_fragment_continuity(inputs[main_path],(frozen or main_path).read_bytes(),bindings)
        save(out/'main-fragment-continuity.json',continuity)
        receipt['wholeMainIdentical']=continuity['wholeMainIdentical']
        receipt['boundMainFragmentsStable']=all(v['identical'] for v in continuity['bindings'].values())
        receipt['sourceStable']=all(path.read_bytes()==data for path,data in inputs.items() if path!=ROOT/'native/main.cpp')
        need(receipt['sourceStable'] and receipt['boundMainFragmentsStable'],'Bound product/test inputs drifted during execution; see continuity receipt')
        if args.build_only:
            receipt['status']='BUILD_ONLY_NOT_RUN';save(out/'RESULT.json',receipt)
            print(json.dumps({'out':str(out),'status':receipt['status'],'profiles':[p['name'] for p in receipt['profiles']]}));return
        receipt['status']='ACTUAL_COORDINATOR_OBSERVER_CLOSE_SCOPED_PASS' if observerOnly else 'ACTUAL_NATIVE_EXIT_LOCAL_OWNERS_RETIRED_SCOPED_PASS';receipt['localOwnerRegressionVerified']=not observerOnly
        receipt['executedCases']=sum(len(p['scenarios']) for p in receipt['profiles'])
        receipt['executedAssertions']=sum(v['result'].get('assertionsPassed',0) for p in receipt['profiles'] for v in p['scenarios'])
        receipt['unexecutedLeafBoundaries']=['physical source reader Stop','battery shutdown','MSI post-hide writer/cancel (no writer armed)','deferred hide clear','cold-OFF carry','cleanup diagnostic snapshot'];receipt['scope']='Actual exit-retirement and exit-owner headers, real pipe Runtime. Whole current exitCleanupThreadProc + public inputHostStop/StopLocked/Clear + primary helper + complete final inputCaptureEnsureExitOwner and wait helper executed. Capture Stop body is an explicit typed debt/fault receipt (not actual blocking Stop); original 3 cases pre-retire it, R8 drives actual await/producer getter/Host authority/exit worker with stepped-clock budget; protocol/endpoint/physical and non-controller cleanup are named memory leaves; pipe fault IO uses existing real private HANDLE memory API. Private child and primary are real kernel resources. Whole wWinMain/UI loop and real managed SDK not executed.'
        if observerOnly:
            receipt['coordinatorObserverRegressionVerified']=True
            receipt['scope']='Actual original fixture fullPipeChildOutcome only. Real private pre-exited process HANDLE, protected CloseHandle refusal, exact-owner retention and same-owner successful retry. Other native exit functions compiled but not executed; controller/managed/full coordinator/device release not accepted.'
        if shutdownOrder:
            receipt['status']='ACTUAL_NATIVE_EXIT_SHUTDOWN_ORDER_DIRECTED_SCOPED_PASS'
            receipt['scope']='Explicit four-case selection. Actual Stop and visibility selector with in-memory request and CLI ports. Same-build late-retirement negative. Real private process/primary and local runtime-handle return; no desktop mouse session, peer EOF, installed Host, device or full exit acceptance.'
            if frozen:
                need(receipt['wholeMainIdentical'],'Frozen main bytes changed')
                receipt['status']='ACTUAL_NATIVE_EXIT_SHUTDOWN_ORDER_FROZEN_DIAGNOSTIC_PASS'
        if exitInflight:
            receipt['status']='ACTUAL_NATIVE_EXIT_INFLIGHT_QUEUE_DIRECTED_SCOPED_PASS'
            receipt['scope']='Actual beginAsyncExit, lifecycle queue/fence, exit worker and private process/primary/pipe ownership. In-flight completion uses controlled pipe API leaves. The control omits the entry fence and must admit stale work before safe restoration. No managed Host, device, or whole application exit acceptance.'
    except Exception as exc:
        receipt['error']=str(exc);save(out/'RESULT.json',receipt);raise
    save(out/'RESULT.json',receipt)
    print(json.dumps({'out':str(out),'status':receipt['status'],'localOwnerRegressionVerified':not observerOnly,'coordinatorObserverRegressionVerified':observerOnly,'fullProductPass':False,'mainSha256':receipt['mainSha256'],'profiles':[{'name':p['name'],'scenarios':[v['name'] for v in p['scenarios']]} for p in receipt['profiles']]}))
if __name__=='__main__':main()
