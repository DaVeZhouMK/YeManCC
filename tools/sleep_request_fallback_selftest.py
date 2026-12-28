"""Actual native request functions with all power/user32/token APIs mocked."""
from pathlib import Path
import argparse,json,hashlib,subprocess,os,sys,time,ast,re,runpy
from datetime import datetime,timezone
started_utc=datetime.now(timezone.utc).isoformat();started=time.perf_counter()
sys.stdout.reconfigure(encoding='utf-8')
p=argparse.ArgumentParser();output=p.add_mutually_exclusive_group(required=True);output.add_argument('--output-dir');output.add_argument('--ephemeral',action='store_true');p.add_argument('--mutation',choices=['none','downgrade-on-any-error','hibernate-first'],default='none');p.add_argument('--case-filter',choices=['all','timeout-intent','intent-and-late-506'],default='all');args=p.parse_args()
if args.case_filter!='all' and args.mutation!='none':p.error('--case-filter and --mutation cannot both select directed cases')
r=Path(__file__).resolve().parents[1]
workspace=r.parents[2] if r.parent.name.lower()=='yemancc-source' and r.parents[1].name.lower()=='mainline' else r
output_scope=r/'tools/fixtures/sleep_residency/output_scope.py'
output_api=runpy.run_path(str(output_scope))
if args.ephemeral:
    raise SystemExit(output_api['run_ephemeral'](p,workspace,args,Path(__file__).resolve(),'sleep-request-'))
out=output_api['simulator_output'](p,workspace,args.output_dir)
if not output_api['standalone_output'](p,workspace,out,Path(__file__)):
    out=output_api['reserve_output'](p,workspace,out)
fixture_name='tools/fixtures/sleep_non_user_wake/g3e_manual_wake_dispatch_race.json'
cpp_name='tools/sleep_request_fallback_selftest.cpp'
reader_name='tools/sleep_non_user_wake_selftest.py'
header_name='native/sleep_request_fallback.h'
compile_headers=['deps/json/json.hpp','native/sleep_power_observation.h','native/sleep_power_state.h','native/sleep_kernel_cycle.h','native/sleep_retry_budget.h','native/sleep_deck_s3.h','native/sleep_drain_budget.h',
    'native/monitor_battery_energy.h','native/monitor_battery_windows.h','native/sleep_pack_reader.h']
pack_ports='tools/monitor_battery_source_only_selftest.cpp'
source_names=[pack_ports,'native/main.cpp','native/sleep_kernel_cycle_native.inc','native/sleep_timeout_native.inc',header_name,cpp_name,reader_name,fixture_name,
    'tools/sleep_request_fallback_selftest.py','tools/fixtures/sleep_residency/output_scope.py',
    'tools/fixtures/hc_reviewed_calibration/toolchain.mjs','tools/fixtures/legion_motion_consumer/extract_main.mjs',
    'tools/lib/hc_controller_motion_fixture.mjs',*compile_headers]
# Use the same pinned bytes for compilation and archived replay, not a second read.
source_bytes_by_name={name:(r/name).read_bytes() for name in source_names}
source_hashes={name:hashlib.sha256(data).hexdigest() for name,data in source_bytes_by_name.items()}
source_inputs=[{'path':name,'sha256':sha} for name,sha in source_hashes.items()]
# Share the monitor's simulated device ports; prohibit accidental live IO.
ports=source_bytes_by_name[pack_ports].decode('utf-8-sig').split('int main(){',1)[0]
for api in ('SetupDiGetClassDevsW','SetupDiEnumDeviceInterfaces','SetupDiGetDeviceInterfaceDetailW',
            'SetupDiDestroyDeviceInfoList','CreateFileW','CloseHandle','DeviceIoControl'):
    assert ports.count('#define '+api+' fixture::')==1,api
assert ports.count('#include "../native/monitor_battery_windows.h"')==1
(out/'pack_ports.inc').write_text(ports.replace('../native/monitor_battery_windows.h','monitor_battery_windows.h'),encoding='utf-8')
for name in [cpp_name,*compile_headers]:
    (out/Path(name).name).write_bytes(source_bytes_by_name[name])

def source_drift():
    drift=[]
    for name,before in source_hashes.items():
        try:after=hashlib.sha256((r/name).read_bytes()).hexdigest()
        except OSError:after=None
        if after!=before:drift.append({'path':name,'before':before,'after':after})
    return drift

def emit(receipt,exit_code):
    (out/'receipt.json').write_text(json.dumps(receipt,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(receipt,ensure_ascii=False,indent=2))
    raise SystemExit(exit_code)

js=r'''import fs from 'node:fs';import crypto from 'node:crypto';import {extract} from './tools/fixtures/legion_motion_consumer/extract_main.mjs';
const source=fs.readFileSync('native/main.cpp','utf8');
const kernel=fs.readFileSync('native/sleep_kernel_cycle_native.inc','utf8');
const owners=kernel.match(/^static ymcc::sleeppower::KernelCycleObservations g_sgKernelCycles;$/gm);
if(owners?.length!==1)throw Error('kernel observation owner changed');
const veto=extract(kernel,'sgUnclassifiedKernelExitSupersedes');
veto.code+='\n'+extract(kernel,'sgProvenDrainContinuation').code;
veto.code+='\n'+extract(kernel,'sgKernelExitIdentity').code+'\n'+extract(kernel,'sgKernelSleepExit').code;
const timeout=fs.readFileSync('native/sleep_timeout_native.inc','utf8');
const entryFence=extract(timeout,'sgKernelPowerWakePredatesLatestEntry');
entryFence.code=extract(timeout,'sgButtonEntryConflicted').code+'\n'+entryFence.code;
const entries=[extract(source,'SgSystemSleepRequestResult','struct'),...['sgAutomaticClassicSleepPending','sgUserWakeCancelsSleepIntent','sgPrepareSleepPrivilege','sgSendTerminalHibernate','sgPersistTerminalIntent','sgPersistDrainIntent','sgCompleteDrainWait','sgTryRejectedSleepTerminal','sgFailureSupplyRevision','sgFailureAfterRejection','sgRequestSystemSleep','sgInternalSleepRequestMatches506','sgSleepRetryActive','sgRetryKindName'].map(n=>extract(source,n))];process.stdout.write(JSON.stringify({entries,kernelOwner:owners[0],veto,entryFence,timeoutSha256:crypto.createHash('sha256').update(timeout).digest('hex'),kernelSha256:crypto.createHash('sha256').update(kernel).digest('hex'),sourceSha256:crypto.createHash('sha256').update(source).digest('hex')}));'''
extracted=subprocess.run(['node','--input-type=module','-e',js],cwd=r,capture_output=True,text=True,encoding='utf-8',check=True)
snapshot=json.loads(extracted.stdout);entries=snapshot['entries']
assert source_hashes['native/sleep_kernel_cycle_native.inc']==snapshot['kernelSha256'],'kernel cycle owner changed during extraction'
(out/'production_kernel_veto.inc').write_text(snapshot['kernelOwner']+'\n'+snapshot['veto']['code'].replace('\r\n','\n')+'\n',encoding='utf-8')
assert source_hashes['native/sleep_timeout_native.inc']==snapshot['timeoutSha256'],'entry fence changed during extraction'
(out/'production_entry_fence.inc').write_text(snapshot['entryFence']['code'].replace('\r\n','\n')+'\n',encoding='utf-8')
# Reuse the original wake replay's brace-aware reader for the actual PBT branch.
source_bytes=source_bytes_by_name['native/main.cpp'];assert source_hashes['native/main.cpp']==snapshot['sourceSha256'],'source changed during extraction'
marker,=re.findall(rb'^struct SgInternalSleepRequestState \{.*?^\};',source_bytes,re.M|re.S)
# Keep the final dispatch deadline bound to the same main.cpp as the sender.
window,=re.findall(rb'^static constexpr ULONGLONG SG_S0_ENTRY_FAILURE_WINDOW_MS\s*=\s*\d+ULL;',source_bytes,re.M)
(out/'production_request_marker.inc').write_bytes(window+b'\n'+marker+b'\n')
reader=r/reader_name;tree=ast.parse(source_bytes_by_name[reader_name].decode('utf-8-sig'))
reader_functions=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in ['mask_cpp','braced','unique_anchor','body_after']]
assert len(reader_functions)==4
context={'source':source_bytes.decode('utf-8'),'re':re};exec(compile(ast.Module(body=reader_functions,type_ignores=[]),str(reader),'exec'),context)
context['masked']=context['mask_cpp'](context['source']);suspend=context['body_after']('else if (w == PBT_APMSUSPEND)')
anchor='if (suspendAdmission.kind==SgSuspendAdmissionKind::Retry)'
assert suspend.count(anchor)==1,'retry confirmation admission branch changed'
start=suspend.index(anchor);opening=suspend.index('{',start);end=context['braced'](opening,context['mask_cpp'](suspend));confirmation=suspend[start:end]
assert context['source'].count(confirmation)==1
start_offset=context['source'].index(confirmation)
confirmation_entry={'symbol':'PBT_APMSUSPEND/sleep-retry-confirmation','sha256':hashlib.sha256(confirmation.encode()).hexdigest(),'startLine':context['source'][:start_offset].count('\n')+1,'endLine':context['source'][:start_offset+len(confirmation)].count('\n')+1,'code':confirmation}
(out/'production_suspend_confirmation.inc').write_text(confirmation.replace('\r\n','\n').replace('\r','\n')+'\n',encoding='utf-8')
(out/'production_request.inc').write_text('\n\n'.join(x['code'].replace('\r\n','\n').replace('\r','\n') for x in entries)+'\n',encoding='utf-8');(out/'source-extractions.json').write_text(json.dumps(entries+[confirmation_entry],indent=2)+'\n',encoding='utf-8')
header_bytes=source_bytes_by_name[header_name];original=header_bytes.decode('utf-8-sig').replace('\r\n','\n').replace('\r','\n');header=original
expected=None
if args.mutation=='downgrade-on-any-error':
    old='return code==1 || code==50 || code==120;';assert header.count(old)==1;header=header.replace(old,'return code!=0;');expected='generic modern failure stops downgrade'
elif args.mutation=='hibernate-first':
    old='Mode::ModernStandby,Mode::Sleep,Mode::Hibernate';assert header.count(old)==1;header=header.replace(old,'Mode::Hibernate,Mode::Sleep,Mode::ModernStandby');expected='capability priority matrix'
(out/'sleep_request_fallback.h').write_text(header,encoding='utf-8')
vc=r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
js='import {calibrationToolchainPreamble} from "./tools/fixtures/hc_reviewed_calibration/toolchain.mjs";process.stdout.write(calibrationToolchainPreamble(process.argv[1]));'
pre=subprocess.run(['node','--input-type=module','-e',js,vc],cwd=r,capture_output=True,text=True,encoding='utf-8',check=True).stdout
exe=out/'selftest.exe';bat=out/'compile.cmd'
bat.write_text(pre+'cl /nologo /std:c++20 /utf-8 /EHsc /W4 /WX /MT /I"." "sleep_request_fallback_selftest.cpp" /Fo"selftest.obj" /Fe"selftest.exe"\r\n',encoding='ascii')
compile_started=time.perf_counter()
c=subprocess.run([os.environ.get('COMSPEC','cmd.exe'),'/d','/c',str(bat)],cwd=out,stdout=subprocess.PIPE,stderr=subprocess.STDOUT);(out/'compile.log').write_bytes(c.stdout)
compile_seconds=time.perf_counter()-compile_started
if c.returncode:
    if c.stdout:print(c.stdout[-8192:].decode('utf-8',errors='replace'),file=sys.stderr)
    emit({'status':'failed','phase':'compile','compileExit':c.returncode,'runExit':None,'sourceInputs':source_inputs},c.returncode)
try:
    linked=output_api['retire_native_wake_build'](p,workspace,out,stem='selftest',linked_record=True)
except (OSError,RuntimeError) as error:
    emit({'status':'failed','phase':'link-cleanup','compileExit':0,'runExit':None,
          'buildCleanupError':str(error),'sourceInputs':source_inputs},1)
fixture=out/'archived-manual-wake-input.json'
fixture.write_bytes(source_bytes_by_name[fixture_name])
run_started=time.perf_counter()
t=subprocess.run([str(exe),str(out/'result.json'),str(fixture),args.mutation,args.case_filter],cwd=out,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding='utf-8',errors='replace');(out/'run.log').write_text(t.stdout,encoding='utf-8')
run_seconds=time.perf_counter()-run_started
try:result=json.loads((out/'result.json').read_text('utf-8'))
except (OSError,ValueError) as error:
    emit({'status':'failed','phase':'invalid-native-receipt','compileExit':0,'runExit':t.returncode,
        'output':t.stdout[-8192:],'receiptError':str(error),'sourceInputs':source_inputs},1)
selected=result['selectedCases']
selection_ok=(selected==[expected] and result['scenarios']==1) if expected is not None else (result['scenarios']==len(selected)==len(set(selected)) and bool(selected))
if args.case_filter=='timeout-intent':selection_ok=selection_ok and len(selected)==16 and all('timeout' in name for name in selected)
if args.case_filter=='intent-and-late-506':selection_ok=selection_ok and len(selected)==97 and all('timeout' in name or name.startswith('internal506 / ') or name.startswith('suspend-confirmation retains internal506 marker / ') for name in selected)
if expected is None:
    summary={key:result[key] for key in ('status','scenarios','checks','mockSuspendCalls','monitorCalls')}
    try: terminal=json.loads(t.stdout)
    except ValueError: terminal=None
    ok=(selection_ok and t.returncode==0 and summary['status']=='passed' and terminal==summary
        and [row['name'] for row in result.get('results',[])]==selected)
else:
    ok=selection_ok and t.returncode==1 and result.get('failure')==expected and expected in t.stdout
drift=source_drift()
ok=ok and not drift
receipt={'status':'passed' if ok else 'failed','mutation':args.mutation,'caseFilter':args.case_filter,'compileExit':c.returncode,'runExit':t.returncode,'expectedFaultCaught':expected is not None and ok,'expectedFailure':expected,'output':t.stdout.strip(),'productionHeaderSha256':hashlib.sha256(header_bytes).hexdigest(),'functions':[{k:x[k] for k in ['symbol','sha256','startLine','endLine']} for x in entries+[confirmation_entry]],'kernelCycleVeto':{k:snapshot['veto'][k] for k in ['symbol','sha256','startLine','endLine']},'archivedFixture':{'path':fixture_name,'sha256':source_hashes[fixture_name]},'sourceInputs':source_inputs,'sourceIdentityStable':not drift,'sourceDrift':drift,'realSleepTriggered':False,'physicalSleepConfirmed':False,'osPowerApisMocked':True,'timeoutPolicyPort':'mocked; actual 240-second/shared-budget policy not executed','selectedCases':selected,'scenarios':result['scenarios'],'checks':result['checks'],'mockHibernateCalls':result['mockHibernateCalls'],'mockSuspendCalls':result['mockSuspendCalls'],'monitorCalls':result['monitorCalls'],'windowQueries':result['windowQueries'],'selectionVerified':selection_ok,'executedThisRun':True,'startedUtc':started_utc,'finishedUtc':datetime.now(timezone.utc).isoformat(),'compileSeconds':compile_seconds,'runSeconds':run_seconds,'wallSeconds':time.perf_counter()-started}
if ok:
    try:
        artifacts=output_api['retire_native_wake_build'](p,workspace,out,stem='selftest',expected_executable=linked[0])
        artifacts.extend(row for row in linked if row['retired'])
    except (OSError,RuntimeError) as error:
        receipt.update(status='failed',phase='build-cleanup',buildCleanupError=str(error))
        emit(receipt,1)
    receipt['removedBuildFiles']=[{key:artifact[key] for key in ('name','bytes','sha256')} for artifact in artifacts]
emit(receipt,0 if ok else 1)
