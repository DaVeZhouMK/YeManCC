"""Steam-only final-wake wiring regression. Read source only; no live actions."""

from pathlib import Path

import re,argparse,os,runpy

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--wake-admission-only',action='store_true')
parser.add_argument('--case',choices=['consumer-rejection-lineage','public-final-wake','public-entry-continuation'])
parser.add_argument('--source-root',type=Path)
parser.add_argument('--before-root',type=Path)
parser.add_argument('--emit-cpp',help='Create a new .cpp inside the fixture workspace')
args=parser.parse_args()
if not args.case and (args.before_root or args.emit_cpp):
    parser.error('--before-root/--emit-cpp require --case consumer-rejection-lineage')

project=Path(__file__).resolve().parents[1]
root=args.source_root or project


def emit_prepared_cpp(content, pairing=None):
    workspace=project.parents[2] if (project.parent.name.lower(),project.parents[1].name.lower())==('yemancc-source','mainline') else project
    checked=runpy.run_path(str(project/'tools/fixtures/sleep_residency/output_scope.py'))['checked_output']
    cpp=checked(parser,workspace,args.emit_cpp,new_file=True)
    if cpp.suffix.lower()!='.cpp':parser.error('--emit-cpp requires a .cpp filename')
    outputs=[(cpp,content)]
    if pairing is not None:
        outputs.append((checked(parser,workspace,cpp.with_suffix('.pairing.json'),new_file=True),pairing))
    # Preflight both names before creating either. If the second write fails,
    # retire only files opened by this invocation, not competing receipts.
    cpp.parent.mkdir(parents=True,exist_ok=True)
    created=[]
    try:
        for path,text in outputs:
            with path.open('x',encoding='utf-8',newline='\n') as file:
                created.append((path,os.fstat(file.fileno())))
                file.write(text)
    except OSError:
        for path,identity in reversed(created):
            if path.parent.resolve(strict=True)==cpp.parent and os.path.samestat(identity,path.lstat()):
                path.unlink()
        raise
    return cpp

if args.case == 'public-entry-continuation':
    if args.wake_admission_only or args.before_root or not args.emit_cpp:
        parser.error('public-entry-continuation requires --emit-cpp and excludes --before-root/--wake-admission-only')
    import ast,hashlib,json as json_module
    from functools import lru_cache
    extractor=(root/'tools/sleep_game_pause_selftest.py').read_text('utf-8-sig')
    definitions=[node for node in ast.parse(extractor).body if isinstance(node,ast.FunctionDef) and node.name in ['mask','function']]
    environment={'source':'','extracted':[],'hashlib':hashlib,'re':re}
    exec(compile(ast.Module(body=definitions,type_ignores=[]),'original-function-extractor','exec'),environment)
    environment['mask'] = lru_cache(maxsize=4)(environment['mask'])
    def whole_structure(text,name):
        masked=environment['mask'](text)
        matches=list(re.finditer(r'\bstruct\s+'+re.escape(name)+r'\s*\{',masked))
        if len(matches)!=1:raise RuntimeError('unique structure required: '+name)
        start=matches[0].start();opening=masked.index('{',start);depth=1;end=opening+1
        while depth and end<len(masked):
            depth+=(masked[end]=='{')-(masked[end]=='}');end+=1
        if depth or text[end:end+1]!=';':raise RuntimeError('complete structure required: '+name)
        return text[start:end+1]
    parts=[{'name': 'completedInteractiveResumeLocked', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_completedInteractiveResumeLocked@@'}, {'name': 'recordInteractiveResume', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_recordInteractiveResume@@'}, {'name': 'recordCompletedResume', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_recordCompletedResume@@'}, {'name': 'proofSupersededLocked', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_proofSupersededLocked@@'}, {'name': 'wakeOperationAllowedLocked', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_wakeOperationAllowedLocked@@'}, {'name': 'wakeOperationAllows', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_wakeOperationAllows@@'}, {'name': 'wakeReadinessLocked', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_wakeReadinessLocked@@'}, {'name': 'recordKernelWake', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_recordKernelWake@@'}, {'name': 'arm', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_arm@@'}, {'name': 'captureReady', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_captureReady@@'}, {'name': 'powerReady', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_powerReady@@'}, {'name': 'tick', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_tick@@'}, {'name': 'originalWakeIdentity', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_originalWakeIdentity@@'}, {'name': 'zeroWakeActionsLocked', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_zeroWakeActionsLocked@@'}, {'name': 'zeroActionOriginalCurrentLocked', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_zeroActionOriginalCurrentLocked@@'}, {'name': 'wakeProof', 'origin': 'native/steam_original_recovery_runtime.h', 'kind': 'function', 'token': '@@FUNCTION_wakeProof@@'}, {'name': 'legacyWakeProof', 'origin': 'native/steam_original_recovery_runtime.h', 'kind': 'function', 'token': '@@FUNCTION_legacyWakeProof@@'}, {'name': 'sharedWakeFactsLocked', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_sharedWakeFactsLocked@@'}, {'name': 'followsWakeBoundary', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_followsWakeBoundary@@'}, {'name': 'originalTargetCurrent', 'origin': 'native/sleep_steam_recovery.h', 'kind': 'function', 'token': '@@FUNCTION_originalTargetCurrent@@'}, {'name': 'State', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'struct', 'token': '@@STRUCT_State@@'}, {'name': 'WakeOperationObservation', 'origin': 'native/sleep_recovery_auto.h', 'kind': 'struct', 'token': '@@STRUCT_WakeOperationObservation@@'}]
    for name in ('sgOfferLateRetryWakeProjection', 'sgReofferRetainedLateRetryWakeProjection', 'sgJoinLateRetryWake'):
        parts.append({'name': name, 'origin': 'native/main.cpp', 'kind': 'function', 'token': '@@FUNCTION_'+name+'@@'})
    for name in ('terminalInteractiveReadCurrentLocked', 'runQueuedObservation'):
        parts.append({'name': name, 'origin': 'native/sleep_recovery_auto.h', 'kind': 'function', 'token': '@@FUNCTION_'+name+'@@'})
    content=(root/'tools/fixtures/sleep_public_entry_continuation.cpp.in').read_text('utf-8-sig')
    paired=[]
    sources={}
    for part in parts:
        origin=part['origin']
        if origin not in sources:
            sources[origin]=(root/origin).read_text('utf-8-sig')
        source=sources[origin]
        value=environment['function'](part['name'],source,part['origin']) if part['kind']=='function' else whole_structure(source,part['name'])
        if content.count(part['token'])!=1:raise RuntimeError('unique original source marker required')
        content=content.replace(part['token'],value,1)
        paired.append({**part,'sha256':hashlib.sha256(value.encode('utf8')).hexdigest()})
    if '@@FUNCTION_' in content or '@@STRUCT_' in content:raise RuntimeError('unconsumed original source marker')
    summary={'case':args.case,'status':'PREPARED_NOT_RUN','completeFunctions':sum(part['kind']=='function' for part in parts),'completeTypes':sum(part['kind']=='struct' for part in parts),'livePowerActions':0}
    cpp=emit_prepared_cpp(content,json_module.dumps({**summary,'parts':paired},indent=2))
    print(json_module.dumps({**summary,'cpp':str(cpp)}))
    raise SystemExit(0)

if args.case == 'public-final-wake':
    if args.wake_admission_only or args.before_root or not args.emit_cpp:
        parser.error('public-final-wake requires --emit-cpp and excludes --before-root/--wake-admission-only')
    import json as json_module
    content=(root/'tools/fixtures/sleep_public_final_wake.cpp.inc').read_text('utf-8-sig')
    cpp=emit_prepared_cpp(content)
    print(json_module.dumps({'case':args.case,'status':'PREPARED_NOT_RUN','cpp':str(cpp),'livePowerActions':0}))
    raise SystemExit(0)

# Explicit selector is isolated from the original/default source-wiring group.
# It emits exact-consumer counter controls for the parent's existing owned compiler.
if args.case == 'consumer-rejection-lineage':
    if args.wake_admission_only or not args.before_root or not args.emit_cpp:
        parser.error('consumer-rejection-lineage requires --before-root and --emit-cpp; incompatible with --wake-admission-only')
    import json as json_module
    def extract(text, name):
        start=text.index('static bool '+name+'(')
        opening=text.index('{',start); depth=1; end=opening+1
        while depth:
            depth+=(text[end]=='{')-(text[end]=='}'); end+=1
        return text[start:end]
    candidate=(root/'native/sleep_recovery_auto.h').read_text('utf-8-sig')
    original=(args.before_root/'native/sleep_recovery_auto.h').read_text('utf-8-sig')
    structure=candidate[candidate.index('struct WakeOperationObservation {'):candidate.index('static bool completedInteractiveResumeLocked(')]
    funcs=['followsWakeBoundary','completedInteractiveResumeLocked','wakeOperationAllowedLocked']
    parts=[]
    for ns,source in [('before',original),('candidate',candidate)]:
        parts.append('namespace '+ns+' {\n'+(structure if ns=='candidate' else '')+'\n'.join(extract(source,n) for n in funcs)+'\n}')
    fixture=r'''#include <cassert>
#include <climits>
#include <cstdint>
#include <iostream>
#include <string>
#include <vector>
#include <type_traits>
#include "steam_original_recovery_engine/vendor/json.hpp"
using json=nlohmann::json;
using ULONGLONG=unsigned long long;
namespace ymcc { namespace sleepsteam {
constexpr ULONGLONG kWakeObserveLimitMs=60000;
bool unsignedDecimal(const std::string& s,std::uint64_t& v);
} }
static std::vector<std::string> calls;
static bool classified=true,consumer=true,retry=false,superseded=false;
static ULONGLONG tickNow=1000,fileNow=1000000000ULL;
enum class PowerLifecycle {Ready,Resuming,Suspending,Suspended};
struct PhasePort {PowerLifecycle value=PowerLifecycle::Ready;PowerLifecycle load(){calls.push_back("power");return value;}} g_powerLifecycle;
struct PendingPort {bool value=true;bool load(){calls.push_back("pending");return value;}} g_sleepRecoveryAutoPending;
static bool sharedSleepWakeClassified(ULONGLONG){calls.push_back("classified");return classified;}
static bool sleepSteamRecoveryAllows(ULONGLONG,ULONGLONG){calls.push_back("consumer");return consumer;}
static bool sgSleepRetryActive(){calls.push_back("retry");return retry;}
static ULONGLONG sgNowFileTime(){calls.push_back("file-clock");return fileNow;}
static ULONGLONG GetTickCount64(){calls.push_back("tick-clock");return tickNow;}
static bool flag(const json& v,const char* k){calls.push_back(std::string("flag:")+k);return v.is_object()&&v.value(k,false);}
static ULONGLONG number(const json& v,const char* k){calls.push_back(std::string("number:")+k);return v.value(k,0ULL);}
namespace ymcc { namespace sleepsteam {
bool unsignedDecimal(const std::string& s,std::uint64_t& v){calls.push_back("decimal");if(s.empty())return false;v=0;for(char c:s){if(c<'0'||c>'9')return false;v=v*10+(c-'0');}return true;}
} }
struct State {ULONGLONG generation=9,configEpoch=4,armed=500;json wakeAdmission;};
static State state;
struct {ULONGLONG generation=9,configEpoch=4,boundaryFileTime=100,eventFileTime=999000000ULL;int eventId=507;bool uiWakeRequested=true;ULONGLONG requestGeneration=9;} kernelWake;
struct {ULONGLONG generation=9,configEpoch=4,eventFileTime=0;} kernelSleepEntry;
struct {ULONGLONG generation=9,configEpoch=4,boundaryFileTime=100,eventFileTime=999000000ULL,receiptTick=0;} interactiveResume;
struct {ULONGLONG generation=9,configEpoch=4,boundaryFileTime=100,eventFileTime=999000000ULL;int eventId=507,reason=0;} completedResume;
struct {ULONGLONG generation=9,configEpoch=4,boundaryFileTime=100;} readyCommit;
static bool proofSupersededLocked(){calls.push_back("superseded");return superseded;}
__EXACT_CONSUMERS__
static_assert(std::is_trivially_copyable<candidate::WakeOperationObservation>::value,"observation must stay trivial-copy diagnostic");
static void setup(){
    classified=consumer=true;retry=superseded=false;tickNow=1000;fileNow=1000000000ULL;
    g_powerLifecycle.value=PowerLifecycle::Ready;g_sleepRecoveryAutoPending.value=true;state=State{};
    state.wakeAdmission={{"source","kernel-power-507-reason-1"},{"status","admitted"},{"kernelWakeConfirmed",true},{"proofFresh",true},
        {"eventFileTime","999000000"},{"boundaryFileTime","100"},{"proofObservedGeneration",9},{"boundaryGeneration",9}};
    kernelWake={9,4,100,999000000ULL,507,true,9};kernelSleepEntry={9,4,0};
    interactiveResume={9,4,100,999000000ULL,0};completedResume={9,4,100,999000000ULL,507,0};readyCommit={9,4,100};calls.clear();
}
int main(){
    // One existing consumer scenario, with rejection variants; no old default group.
    for(int variant=0;variant<18;++variant){
        setup();
        switch(variant){
        case 1:classified=false;break;
        case 2:consumer=false;break;
        case 3:retry=true;break;
        case 4:g_powerLifecycle.value=PowerLifecycle::Suspended;break;
        case 5:g_powerLifecycle.value=PowerLifecycle::Resuming;g_sleepRecoveryAutoPending.value=false;break;
        case 6:g_powerLifecycle.value=PowerLifecycle::Resuming;state.wakeAdmission["source"]="unknown";break;
        case 7:g_powerLifecycle.value=PowerLifecycle::Resuming;state.wakeAdmission["eventFileTime"]=false;break;
        case 8:g_powerLifecycle.value=PowerLifecycle::Resuming;kernelWake.uiWakeRequested=false;break;
        case 9:g_powerLifecycle.value=PowerLifecycle::Resuming;tickNow=60000+state.armed;break;
        case 10:g_powerLifecycle.value=PowerLifecycle::Resuming;fileNow=kernelWake.eventFileTime+60000ULL*10000+1;break;
        case 11:state.wakeAdmission["source"]="interactive-resume-committed-ready";readyCommit.configEpoch=3;break;
        case 12:state.wakeAdmission["source"]="interactive-resume-committed-ready";interactiveResume.eventFileTime=fileNow-60000ULL*10000;break;
        case 13:state.wakeAdmission["source"]="interactive-resume-committed-ready";completedResume.eventId=999;break;
        case 14:state.wakeAdmission["source"]="interactive-resume-committed-ready";interactiveResume.eventFileTime=800000000;break;
        case 15:state.wakeAdmission["source"]="interactive-resume-committed-ready";break;
        case 16:g_powerLifecycle.value=PowerLifecycle::Resuming;break;
        case 17:state.wakeAdmission["source"]="interactive-resume-committed-ready";completedResume.eventId=107;break;
        }
        const bool a=before::wakeOperationAllowedLocked(9,4);const auto originalCalls=calls;calls.clear();
        const bool b=candidate::wakeOperationAllowedLocked(9,4);assert(a==b&&originalCalls==calls);calls.clear();
        candidate::WakeOperationObservation observation;
        const bool c=candidate::wakeOperationAllowedLocked(9,4,&observation);
        assert(a==c&&originalCalls==calls);assert((observation.rejectedGuard==nullptr)==c);
        assert(c==(variant==0||variant==15||variant==16||variant==17));
        if(!c){const char* expected=nullptr;switch(variant){
        case 1:case 2:case 3:expected="wake-classification-consumer-or-retry";break;
        case 4:case 5:expected="resuming-admission-or-superseded";break;
        case 6:expected="kernel-source";break;case 7:expected="kernel-admission-boundary";break;
        case 8:expected="kernel-native-witness";break;case 9:case 10:expected="kernel-operation-or-proof-window";break;
        case 11:expected="interactive-identity-ready-or-retry";break;case 12:expected="interactive-proof-window";break;
        case 13:expected="completed-exit-kind-or-window";break;case 14:expected="interactive-exit-gap";break;}
        assert(expected&&std::string(observation.rejectedGuard)==expected);}
        if(observation.interactiveProofEvaluated){assert(observation.interactiveFileTime==interactiveResume.eventFileTime);assert(observation.exitFileTime==completedResume.eventFileTime);}
        if(observation.interactiveProofEvaluated)assert(observation.proofNowFileTime==fileNow);
        if(observation.kernelProofEvaluated)assert(observation.kernelProofNowFileTime==fileNow);
        if(observation.interactiveProofEvaluated||observation.kernelProofEvaluated)assert(observation.proofLimitMs==60000);
        std::cout<<"consumer-rejection-lineage variant="<<variant<<" operationAllowed="<<c<<" calls="<<originalCalls.size()<<"\n";
    }
}
'''
    cpp=emit_prepared_cpp(fixture.replace('__EXACT_CONSUMERS__','\n'.join(parts)))
    print(json_module.dumps({'case':args.case,'status':'PREPARED_NOT_RUN','compileExecuted':False,'oldGroupsExecuted':0,'cpp':str(cpp)}))
    raise SystemExit(0)

main=(root/'native/main.cpp').read_text('utf-8-sig')

auto=(root/'native/sleep_recovery_auto.h').read_text('utf-8-sig')

recovery=(root/'native/sleep_steam_recovery.h').read_text('utf-8-sig')

checks=[]

def check(name,value):

    assert value,name

    checks.append(name)

    print('PASS',name)

start=main.index('static DWORD WINAPI sgKernelPowerEventCallback(EVT_SUBSCRIBE_NOTIFY_ACTION action, PVOID replay, EVT_HANDLE event) {')
end=main.index('// UI hints only request an off-thread read.',start)
callback=main[start:end]

witness=re.search(r'if\s*\(publishWakeFact\s*&&\s*\(!entering\|\|callbackGeneration==currentPowerGeneration\(\)\)\s*&&\s*'
                  r'ymcc::sleeppower::nativeWakeFacts\.kernel\(callbackGeneration,\s*eventId,reason,targetState,eventFileTime,observedAt\)\)',callback)
check('kernel subscriber passes parsed original UTC event time and preserves callback generation',bool(witness) and
      callback.index('const ULONGLONG eventFileTime = sgKernelPowerEventFileTime(xml);') < witness.start() and
      callback.index('if(idleDisplayExit)return ERROR_SUCCESS;') < witness.start() and
      bool(re.search(r'const bool publishWakeFact=originalTimeValid&&\(entryAuthority\|\|\s*'
                     r'\(s0Exit&&reason>=0&&reason!=20&&s0PublicationCurrent\(\)\)\|\|hibernateWake\);',
                     callback[:witness.start()])) and
      'const bool entryAuthority=entering&&callbackGeneration==publicationGeneration&&' in callback[:witness.start()] and
      'ymcc::sleeppower::vetoesCancellationReady(entryAdmission);' in callback[:witness.start()])

entry_ingest=re.search(r'const auto entryAdmission\s*=\s*!leaving\s*\?\s*sgSleepTimeoutRecordKernel\([^;]+;',callback)
entry_offer=re.search(r'if \(entryAdmission==ymcc::sleeppower::KernelEntryAdmission::ControlSuspend\) \{\s*'
                      r'try\{queueSharedPowerPublication\(g_hwnd\);\}',callback)
check('late control 506 offers a projection after journal ingestion and publishes a changed Native fact',
      entry_ingest is not None and entry_offer is not None and
      entry_ingest.end()<entry_offer.start()<callback.index('observe("entry-journal"')<witness.start() and
      'publishSharedPowerLifecycle("native-kernel-wake-fact")' in callback[witness.end():])

duplicate_ingress=callback[callback.index('!sgAcceptKernelPowerIngress('):callback.index('    const auto entryIdentity=')]
check('duplicate live 507 redelivers the retained retry projection without new classification',
      'if(!replay)' in duplicate_ingress and
      'if(!replay&&s0Exit&&reason1)sgReofferRetainedLateRetryWakeProjection(callbackGeneration,eventFileTime);' in duplicate_ingress and
      'sgSleepTimeoutRecordKernel' not in duplicate_ingress)
late_retry_offer=callback.index('sgOfferLateRetryWakeProjection(callbackGeneration,eventFileTime)')
check('late retry exit requests the existing projection after journaling and the display veto',
      callback.index('if(leaving)sgSleepTimeoutRecordKernel') <
      callback.index('if(idleDisplayExit)return ERROR_SUCCESS;') < late_retry_offer < witness.start() and
      'if(!publishWakeFact&&s0Exit&&reason1&&originalTimeValid&&' in callback[:late_retry_offer])

wake_posts=list(re.finditer(r'sgPostKernelWake\([^;]+\bWM_SG_(?:S0|S4)_WAKE\b[^;]+\);',callback))
retained_posts=[post for post in wake_posts if re.search(r',\s*true,\s*true\);$',post.group())]
new_posts=[post for post in wake_posts if post not in retained_posts]
check('public kernel witness is recorded before both new shared wake messages are posted',
      len(new_posts)==2 and all(witness.end()<post.start() for post in new_posts))
check('only duplicate live ingress can prompt the exact retained wake before recording a new witness',
      len(retained_posts)==1 and callback.index('!sgAcceptKernelPowerIngress(')<retained_posts[0].start()<witness.start() and
      bool(re.match(r'\s*return ERROR_SUCCESS;',callback[retained_posts[0].end():])) and
      'if(!replay)' in callback[callback.index('!sgAcceptKernelPowerIngress('):retained_posts[0].start()])

record=auto[auto.index('static void recordKernelWake('):auto.index('static void arm(')]
wake_owner=(root/'native/sleep_wake_admission.h').read_text('utf-8-sig')
kernel_proof=wake_owner[wake_owner.index('    bool kernelLocked('):wake_owner.index('    void requestedLocked(')]

check('subscriber records bounded Steam evidence without arming or dispatching workers',not any(s in record for s in ['poolSubmit','notify();','g_sgWorkCv','g_sleepRecoveryAutoPending.store','resumeInputContext']))

check('explicit public kernel proof accepts only final button S0 exit or explicit S4 Target5',
      'if(!((id==507&&reason==1)||(id==107&&target==5))' in kernel_proof)

armProof=auto[auto.index('static void arm('):auto.index('static void run(')]
check('raw kernel candidate alone cannot authorize: final arm rebinds actual captured generation/epoch and boundary',all(s in armProof for s in ['original.generation==gen','original.configEpoch==epoch','kernelWake.eventFileTime>original.powerBoundaryFileTime','kernelWake.eventFileTime<=sgNowFileTime()']) and 'at>now' in kernel_proof)
boundary=recovery[recovery.index('static Captured wakeBoundaryFor('):recovery.index('struct NativeRecordPrefetch {')]
power_ready=auto[auto.index('static void powerReady('):auto.index('// An acknowledged action')]
check('Ready joins the prepared boundary before falling back to a prior completed capture',
      'SleepSteamRecovery::wakeBoundaryFor(gen)' in power_ready and
      boundary.index('preparedPending&&prepared.configEpoch==epoch')<boundary.index('return prepared;')<boundary.index('return captured.generation==generation'))
check('proof follows only the exact immediately transferred prepared boundary','kernelWake.generation+1==gen' in armProof and 'original.boundaryGeneration==kernelWake.generation' in armProof)
check('capture-ready promotion joins explicit wake or independently completed interactive resume, never capture alone','state.phase=="wake-proof-wait"' in armProof and 'if(requested)arm(gen,true)' in armProof and 'completedInteractiveResumeLocked' in armProof)

completed=wake_owner[wake_owner.index('    void completedLocked('):wake_owner.index('    bool kernelLocked(')]
check('dynamic completion accepts any507 without an OS reason whitelist',
      'id!=507&&!(id==107&&target==5)' in completed and
      'completedLocked(gen,epoch,boundary,id,reason,target,at,now);' in kernel_proof)
check('interactive proof retains exact PBT time and both freshness limits',
      bool(re.search(r'nativeWakeFacts\.interactive\(currentPowerGeneration\(\),\s*static_cast<int>\(w\),powerReceipt\.tick,GetTickCount64\(\),sgNowFileTime\(\),powerReceipt\.fileTime100ns\);',main)) and
      'tick-receipt>=60000' in wake_owner and 'const auto at=receiptUtc.value_or(utc>age?utc-age:0)' in wake_owner and
      'at<=boundary||at>utc||utc-at>=60000ULL*10000ULL' in wake_owner and 'boundary,at,receipt' in wake_owner)
commit_start=main.index('static bool commitPowerResume(unsigned long long generation, const char* source, uint64_t ticket) {')
commit=main[commit_start:main.index('static LRESULT gamepadDispatchRawInput',commit_start)]
projection_start=main.index('static void projectSharedPowerLifecycle(HWND window) {')
projection=main[projection_start:main.index('static void sgPostKernelWake(',projection_start)]
recovery_dispatch=projection[projection.index('const auto recoveryDispatch='):projection.index('if(!recoveryDispatch(')]
check('both Ready commit branches route Steam through the current public Ready projection',
      commit.index('captureSharedPowerLifecycle(ready)')<commit.index('publishSharedPowerLifecycle("native-ready-current");') and
      commit.index('if(!commitPowerResumeGate(')<commit.index('publishSharedPowerLifecycle("native-ready-commit");') and
      not re.search(r'\b(?:SleepRecoveryAuto::powerReady|sleepRecoveryAutoPowerReady|steamOriginalRecoveryPowerReady)\(',commit) and
      recovery_dispatch.index('if(!admitted||!sharedSleepWakeClassified(power.generation)||sgSleepRetryActive())return current();') <
      recovery_dispatch.index('return dispatch(ownerDeduplicated,name,true,') <
      recovery_dispatch.index('wakeDeliveryAlreadyCurrent(known,delivered,power,deliveredWakeRevision,wakeRevision))return;') <
      recovery_dispatch.index('delivered=power;deliveredWakeRevision=wakeRevision;known=true;consume();') and
      bool(re.search(r'recoveryDispatch\("sleep-recovery",delivery\.autoKnown,delivery\.autoRecovery,delivery\.autoWakeRevision,\s*\[&\]\{SleepRecoveryAuto::powerReady\(power\.generation\);',projection)) and
      bool(re.search(r'recoveryDispatch\("steam-original-recovery",delivery\.originalKnown,delivery\.originalRecovery,delivery\.originalWakeRevision,\s*\[&\]\{steamOriginalRecoveryPowerReady\(power\.generation\);',projection)))
check('a joined admission relays the original runtime Wake and guards duplicate arm',
      'if(relayOriginal&&!deferred)steamOriginalRecoveryWake(gen)' in armProof and
      'if(state.seenGeneration==gen&&!continuing)return;' in armProof and
      'zeroActionOriginalCurrentLocked(original,GetTickCount64())' in armProof)


s0=main[main.index('case WM_SG_S0_WAKE:'):main.index('case WM_SG_S4_WAKE:')]

manual_s0=s0[s0.index('const auto buttonSleepSequence='):s0.index('if (entryFailure) {',s0.index('const auto buttonSleepSequence='))]
delivery_guard=manual_s0[:manual_s0.index('if (sgKernelPowerWakePredatesLatestEntry(')]
check('manual S0 delivery revalidates the original generation, suspend ingress and qualified kernel entry',
      all(field in delivery_guard for field in ['fanDeliveryGeneration==currentPowerGeneration()',
          'buttonSleepSequence==observedSequence','buttonSuspendSerial==g_sharedPowerSuspendSerial.load(',
          'latestControlSuspendEntryAt()','laterEntry<=eventFileTime','!g_exitRequested.load(']) and
      manual_s0.index('!sgRenewCancellationReady(eventFileTime)')<manual_s0.index('if (!deliverButtonWake("before-wake-recovery")) return 0;'))
for stage,call in [
    ('modern-wake','sgHandleModernStandbyWake(true,eventFileTime,fanDeliveryGeneration,buttonSleepSequence,&buttonSuspendSerial);'),
    ('classification','sgFinishResumeClassification("power-button-wake",eventFileTime);'),
    ('retry-abort','sgAbortSleepIntent("s0-user-power-button-wake", eventFileTime);'),
]:
    check('confirmed S0 '+stage+' rechecks the original permit before arming Steam',
          bool(re.search(re.escape(call)+r'\s*if\s*\(deliverButtonWake\("after-'+stage+r'"\)\)\s*sleepRecoveryAutoArm\(fanDeliveryGeneration\);',manual_s0)))
check('all manual S0 Steam arms use the guarded original generation',manual_s0.count('sleepRecoveryAutoArm(')==3)

s4=main[main.index('case WM_SG_S4_WAKE:'):main.index('case WM_SG_RESUME_GAME_FOCUS:')]

check('S4 has an independent final-wake Steam entry bound to the accepted receipt',
      'if(!sgAdmitS4Wake(generation,originalWake,false,&accepted))return 0;' in s4 and
      bool(re.search(r'handlePowerResumeNotification\(SgWork::WakeHibernate, "kernel-s4-wake", &accepted\);\s*if\(wakeCurrent\(\)\)sleepRecoveryAutoArm\(accepted\.generation\);',s4)))

check('traditional resume routes to Steam only while its game recovery delivery is current',
      bool(re.search(r'const bool gameWakeAdmitted = sgBeginWakeGameRecovery\(expectedGeneration,delivery\);\s*if \(!gameWakeAdmitted \|\| !deliveryCurrent\(\)\) \{(?:(?!sleepRecoveryAutoArm\().)*?\breturn;\s*\}\s*sleepRecoveryAutoArm\(expectedGeneration\);',main,re.S)))

arm=auto[auto.index('static void arm('):auto.index('static void run(')]

check('S0 candidates do not consume seen generation before kernel confirmation','state.seenGeneration=gen;' in arm[arm.index('}else{'):])

check('S3 alone explicitly retains non-kernel admission','pbt-resume-suspend-s3' in arm and
      'requiresWakeProof=standby!=false' in arm and 'deferred=requiresWakeProof&&!confirmed&&!interactiveConfirmed' in arm)

check('capture pins the original boundary FILETIME before preparing the Steam session',
      bool(re.search(r'value\.powerBoundaryFileTime=request->preparingBoundary;\s*value\.client=prepareSession\(\);value\.boundary="power-suspend-notification";',recovery)))

check('reports identify confirmed-wake implementation and export waiting state','wakeAdmission' in auto and 'waiting-confirmed-wake' in auto)

check('new gate retains separate false game-input and Continue verification','{"gameInputVerified",false},{"continueButtonVerified",false}' in arm)

run=auto[auto.index('static void run('):auto.index('static void tick(')]
check('completed RETURN foreground loss suppresses writes without ending PID-bound observation','const bool postReturnForegroundWait=verify&&inputAttempted&&' in run and 'if(!observeOnly&&!nativeOriginalOwner&&!postReturnForegroundWait&&(flag(steamRecovery,"repairable")||flag(steamRecovery,"contactRepairable"))&&!listAttempted)' in run and 'finish(gen,epoch,"blocked","steam-input-context-not-retained"' not in run)
check('pending native original-window receipt does not borrow later UI foreground as identity', 'windowReturnObserved already certifies the native exact-PID postflight' in run and 'SleepSteamRecovery::sameClientEvidence(before.value("steamClient"' in run)
check('read-only wait keeps original PID, client, tracker and actual controller samples',all(x in run for x in ['"post-return-foreground-wait"','"inputControllers"','{"tracker",report.value("tracker"','{"steamClient",report.value("steamClient"']))
check('foreground wait remains bounded by the original 60s deadline and does not promote gameplay/Continue','postReturnObservation' in auto and 'returnReplayAllowed' in auto and 'kWakeObserveLimitMs' in run and 'gameInputVerified",false' in run and 'continueButtonVerified",false' in run)
foreground=recovery[recovery.index('static Foreground foreground('):recovery.index('static bool allowedForeground(')]
check('Steam UI admission uses exact executable leaf rather than the production extension-stripping game stem','normalized.substr(separator+1)' in foreground and 'base=="steamwebhelper.exe"||base=="gameoverlayui.exe"' in foreground and 'W2U(sgBaseName(path))' not in foreground and '||!f.created' in foreground)
fixture=(root/'tools/sleep_steam_only_selftest.py').read_text('utf-8-sig')
check('Steam foreground harness consumes the actual shared production name normalizer','#include "monitor_identity.h"' in fixture and 'return nativeIdentityNormalizeName(s);' in fixture and 'return nativeIdentityNormalizeName(path);' in main)
delivery_guard=re.search(r'const auto deliveryCurrent=\[&\]\(const char\* stage="before-window-post"\)\{\s*'
                         r'const bool current=sgKernelPowerIngressCurrent\(replay\)&&\s*'
                         r'\(!s0Exit\|\|!originalTimeValid\|\|\(sgLatestKernelControlSuspendEntryFileTime\(\)<=eventFileTime&&\s*'
                         r'!sgKernelEventSupersededByS4\(callbackGeneration,eventFileTime\)\)\);\s*'
                         r'(?://[^\n]*\n\s*)*if\(!current&&reason==20\)handoffStillCurrent\(stage\);\s*'
                         r'return current;\s*\};',callback)
delivery_calls=list(re.finditer(r'if \(!deliveryCurrent\(("[^"]*")?\)\)return ERROR_SUCCESS;',callback))
delivery_checks=[m.start() for m in delivery_calls]
check('A newer control 506 or superseding S4 fences S0 delivery across diagnostics and abnormal-wake observation',
      bool(delivery_guard) and [m.group(1) for m in delivery_calls]==['"before-consumer-delivery"',None,None] and
      'sgLatestKernelControlSuspendEntryFileTime()<=eventFileTime&&' in callback[callback.index('const auto s0PublicationCurrent='):callback.index('if(leaving&&reason1)')] and
      callback.index('observe("event-journal"')<delivery_guard.start()<delivery_checks[0]<
      callback.index('sgAbnormalPostCompleted(xml,eventFileTime);')<delivery_checks[1]<witness.start())
steam_witness=re.search(r'if \(publishWakeFact\) observe\("steam-wake", \[&\] \{\s*'
                       r'if\(callbackGeneration!=currentPowerGeneration\(\)\|\|\(s0Exit&&\(!s0PublicationCurrent\(\)\|\|!deliveryCurrent\(\)\)\)\)return;\s*'
                       r'sleepRecoveryAutoRecordKernelWake\(callbackGeneration, eventId, reason,\s*'
                       r'targetState, eventFileTime\);',callback)
check('Steam receives only current qualified entry and final S0/S4 notifications after public fact recording',
      bool(steam_witness) and witness.end()<steam_witness.start()<steam_witness.end()<delivery_checks[2]<new_posts[0].start())
check('final admission refuses expired proof and any exit before newer true entry',all(x in auto for x in ['proofMaximumAgeMs','proofFresh','kernelSleepEntry.eventFileTime','proofNow-kernelWake.eventFileTime<=ymcc::sleepsteam::kWakeObserveLimitMs']))
check('read worker cannot act on a proof superseded by later actual entry','!proofSupersededLocked()' in auto and 'steam-new-entry-after-action-no-replay' in auto)
check('entry callback never refunds reservations; tick may surrender only proof-only zero dispatches','!state.listAttempted&&!state.inputAttempted&&state.inputDispatches==0' in auto and 'seenBeforeAdmission' in auto)
capture=recovery[recovery.index('struct CaptureGameRules {'):recovery.index('struct Captured {')]
check('sleep capture validates exact native tracker identity before pinning preferred PID','preferredBinding.status=="tracked"' in capture and 'game.created>boundary' in capture and 'ProcessIdToSessionId' in capture)
selection=capture[capture.index('static TargetSelection selectPreSleepSteamTarget('):]
check('Steam-only fallback rejects multiple games or incomplete tracker instead of using current UI focus',
      all(x in selection for x in ['eligible!=1','SteamLogReadPolicy::CompleteOnly','!logSource->complete',
          'flag(logSource->meta(),"truncated")','if(!inventory.complete)']) and
      'GetForegroundWindow' not in selection and 'steamLiveRequest' not in selection)
check('capture diagnostics separate preferred MSI candidate from selected game and prohibit later retarget','preferredPid' in capture and 'selectedPid' in capture and 'postWakeRetargetAllowed' in capture and 'targetSelection' in recovery)
check('fallback uses a known shared rule snapshot and never changes shared game target',
      all(x in capture for x in ['!g_gameRulesSnapshot||!g_gameRulesSnapshot->known',
          'return {g_gameRulesSnapshot,g_gameRulesEpoch.load(std::memory_order_acquire)}',
          'sgNameExcludedBy(name,rules.snapshot->whitelist)','nativeMonitorExcluded(name)','sgNameExcludedBy(name,rules.snapshot->excludes)']) and
      'nativeValveCommit' not in capture)
check('both preferred and reverse joins use the existing production one-PID YMCC detector', 'nativeScanGameOnePid(game.pid,L"",rules.snapshot->excludes,rules.snapshot->whitelist,rules.snapshot->configured,&detected)' in capture and 'ymccValidated(preferred,validation)' in capture and 'ymccValidated(game,checked)' in capture)
check('read-only join never elects/publishes or pauses the shared target', all(x not in capture for x in ['nativeValvePublish(', 'nativeDetectGame(', 'nativeValveAcquire', 'nativeValveCommit', 'sgPausePid(']))
check('a joined binding compares exact detector PID/birth/path and stable shared rule epoch', 'sameGameIdentity(game,identity)' in capture and 'g_gameRulesEpoch.load(std::memory_order_acquire)!=rules.epoch' in capture)
check('diagnostics distinguish directional validation from equality of the current shared candidate', all(x in capture for x in ['jointBindingVerified','sharedCandidateMatched','different-instance','ymccPidValidation','ymccSteamJoin']))
check('native regression harness compiles the actual shared one-PID implementation rather than a permissive recognizer mock', "main.index('enum class NativeOnePidResult {')" in fixture and "replace('__ONE_PID__',one_pid)" in fixture)
check('joint binding is not a fake gameplay or Continue success', 'gameInputVerified",false' in capture and 'continueButtonVerified",false' in capture and 'sharedCandidateModified",false' in capture)
gate=auto[auto.index('static bool wakeOperationAllowedLocked('):auto.index('static unsigned pidWindowAttempts(')]
check('Resuming Steam readiness requires admitted native final witness, not just shared lifecycle', all(x in gate for x in ['PowerLifecycle::Resuming','kernelWake.uiWakeRequested','kernelWake.requestGeneration!=gen','kernelWake.eventFileTime!=event','proofSupersededLocked()','kernel-power-507-reason-1','kernel-power-107-target-5']))
check('Steam operation alternative is bounded and excludes real suspend, retry, stale proof and disabled/superseded generations', all(x in gate for x in ['sgSleepRetryActive()','sleepSteamRecoveryAllows(gen,epoch)','now-state.armed<ymcc::sleepsteam::kWakeObserveLimitMs','utc-event<=ymcc::sleepsteam::kWakeObserveLimitMs*10000ULL','event<=boundary']))
check('Steam admission never changes shared hardware lifecycle/Ready gate or pause owners', all(x not in gate for x in ['g_powerLifecycle.store','openHardwareWriteGate','hardwareWriteAllowed','InputHost','sgResumeSleepTarget','nativeValvePublish']))
check('both native Steam input and list action preflights plus postflight use the same alternative gate', recovery.count('sleepSteamWakeOperationAllows(generation,configEpoch)')>=5 and 'if(!sleepSteamWakeOperationAllows(generation,configEpoch))return reject("steam-input-resume-cancelled")' in recovery and 'if(!sleepSteamWakeOperationAllows(generation,configEpoch))return reject("steam-recovery-cancelled")' in recovery)
tick=auto[auto.index('static void tick('):]
check('first read, pause-release wait and continued verification consume Steam usability',
      'const bool steamWakeUsable=flag(readiness,"operationAllowed");' in tick and
      bool(re.search(r'else if\(state.phase=="waiting"\) \{[^}]+else if\(steamWakeUsable&&now>=state.submitRetryAt\)beginSubmit\(false\);',tick)) and
      bool(re.search(r'else if\(flag\(pause,"waitForSleepRelease"\)\)state.due=now\+750;\s*else if\(steamWakeUsable\)beginSubmit\(false\);',tick)) and
      bool(re.search(r'if\(!steamWakeUsable\)\{\s*if\(\(state.phase=="settle-wait"\|\|state.phase=="confirm-wait"\)&&terminalInteractiveReadCurrentLocked\(gen,epoch\)\)\{\s*beginSubmit\(true\);terminalRead=true;state.phase="terminal-reading";\s*\}else failure="steam-power-not-ready";\s*\}\s*else beginSubmit\(true\);',tick)))
terminal=auto[auto.index('static void finishTerminalInteractiveRead('):auto.index('static void run(')]
return_gate=auto[auto.index('report=SleepSteamRecovery::inspect(gen);',auto.index('static void run(')):auto.index('observeAssociation(gen,epoch,report);',auto.index('static void run('))]
queued=auto[auto.index('static void runQueuedObservation('):auto.index('static void tick(')]
check('expired interactive proof can only queue a terminal observation with currentness before and after the read',
      'runQueuedObservation(gen,epoch,verify,initialInspection,terminalRead,finalObservation,submitArmed,submitTick,previousPhase,previousStage);' in tick and
      all(part in queued for part in ['state.armed!=armed||state.stageSince!=submitted',
          'terminalInteractiveReadCurrentLocked(gen,epoch)', 'if(terminalRead)runTerminalInteractiveRead(gen,epoch,armed,submitted,previousPhase,previousStage);',
          'else run(gen,epoch,verify,initialInspection,finalObservation,armed,submitted,previousPhase,previousStage);']) and
      all(part in return_gate for part in ['!finalObservation||state.phase!=expected||state.armed!=armed||state.stageSince!=submitted',
          'terminalInteractiveReadCurrentLocked(gen,epoch)',
          'if(terminalRead){finishTerminalInteractiveRead(gen,epoch,entrySequence,armed,submitted,previousPhase,previousStage,std::move(report));return;}']) and
      terminal.count('terminalInteractiveReadCurrentLocked(gen,epoch)')==2 and
      'SleepSteamRecovery::inspect(gen,"terminal-interactive-read-only")' in terminal and
      not any(x in terminal for x in ['resumeInputContext(', 'reconcile(', 'steamOriginalRecoveryWake(', 'g_powerLifecycle.store']))
check('queued read worker revalidates Steam operation readiness before entering CDP', 'state.phase==phase&&!proofSupersededLocked()&&wakeOperationAllowedLocked(gen,epoch)' in auto)
check('readiness evidence is exported and attached to automatic result/settling timeline with unverified gameplay', 'evidence["wakeReadiness"]=state.wakeReadiness' in auto and '{"wakeReadiness",state.wakeReadiness}' in auto and 'sleep-steam-wake-readiness' in auto and 'sharedStateModified",false' in gate and 'gameInputVerified",false' in gate)
check('R50 marker preserves native owner/send guards, captured original identity, contact rescope and bounded wake observation', 'steam-wake-round50-native-record-diagnostic' in auto and 'steam-wake-round50-native-record-diagnostic' in recovery)
check('Steam inspect retries only transient account/session reads and keeps original session fail-closed', all(x in recovery for x in ['sessionRetry','initialReadReason==\"steam-account-changed\"||initialReadReason==\"steam-session-changed\"','Sleep(75)','sameSession(original.client)','boundedReadOnly']))
check('session retry evidence is exported in both Steam inspection facts and report', 'steamSessionRetry' in recovery and 'steamSessionState' in recovery)
check('R27 uses the production native process/account wrapper in regression fixtures', "main.index('static bool sleepSteamLiveProcessMatches(')" in fixture and "replace('__LIVE_WRAPPER__',live_wrapper)" in fixture)
input_action=recovery[recovery.index('static json resumeInputContext('):recovery.index('static json reconcile(')]
list_action=recovery[recovery.index('static json reconcile('):]
check('input and list actions pass an exact Steam process witness through the shared live wrapper',
      'liveRequest(original.client,request,dispatchAdmit' in input_action and
      'liveRequest(client,std::move(request),dispatchAdmit' in list_action and
      'sameClientEvidence(fresh["steamClient"],inspected["steamClient"])' in list_action and
      'sameSession(client)&&sameGame(game)' in list_action and
      'request["sleepSessionProcess"]={{"pid",client.pid},{"created",std::to_string(client.created)},{"root",W2U(client.root)}};' in recovery and
      'steamLiveRequest(' not in input_action+list_action)
check('queued capture reuses prepared account without rediscovery', bool(re.search(r'if\(!early\)\{\s*value.client=prepareSession\(\);',recovery)))
check('account capture never reads unverified observer account and exposes redacted binding provenance', 's.account=observed.account' not in recovery and all(x in recovery for x in ['accountSource','accountPinned','foreignRegistryAccountIgnored','sleep.session.inspect']))
cdp=(root/'native/steam_live_cdp.h').read_text('utf-8-sig')
check('both ownership rechecks keep the exact captured Steam process', cdp.count('stillOwned(steam, endpoint, expectedSteamPid)')==2 and 'listeners(steam, expectedSteamPid)' in cdp)
check('fixed account discovery uses a short read budget and cannot queue behind live writes',
      'const bool discovery = operation == "sleep.session.inspect";' in main and 'discovery ? 400 : 0' in main and
      bool(re.search(r'else if \([^\n]*operation == "sleep\.session\.inspect"[^\n]*\) \{\s*if \(!liveLock\.try_lock\(\)\) return',main)))
package=(root/'package.json').read_text('utf-8-sig')
release=(root/'tools/package-release.ps1').read_text('utf-8-sig')
check('formal release entrypoint rebuilds the mainline before packaging', '"release": "pnpm run build && pnpm run package"' in package)
identityGuards=[m.start() for m in re.finditer(re.escape('Assert-ExportBuildIdentity -ProjectRoot $ProjectRoot -WorkspaceRoot $WorkspaceRoot'),release)]
packageIdentity=release.index('$exportPackageIdentity = Write-ExportPackageIdentity')
archiveIdentity=release.index('$exportArchiveReceipt = Assert-ExportArchiveIdentity')
publish=release.index('foreach ($path in $releaseItems) { Backup-ExportReleaseItem')
finished=release.index("Write-Output 'PACKAGE_OK'")
check('package staging and final publication keep the build identity gate', any(p<packageIdentity for p in identityGuards) and any(archiveIdentity<p<publish for p in identityGuards) and any(publish<p<finished for p in identityGuards))
check('rejected-PID follow-up is explicitly read-only and non-authoritative', all(x in recovery for x in ['observeRejectedYmccGame','"sampledAfterValidation",true','"authoritative",false','"admissionGranted",false','"validatorReasonAvailable"']))
check('follow-up cannot grant admission or replace the rejected candidate', 'else if(verdict!=NativeOnePidResult::Ok&&!expired())' in capture and 'return exact;' in capture and '"rejectionObservation"' in capture)
check('refused Steam candidate preserves tracker and shared-instance evidence', all(x in capture for x in ['checked["appid"]=proof.appid','checked["steamTrackerStatus"]=proof.status','sharedCandidateIdentityMatched','ownWindowObserved']))
check('early stable context cannot finalize before the final observation interval', 'complete=stable&&elapsed>=ymcc::sleepsteam::kWakeFinalizeMinimumMs' in auto and 'steam-wake-late-disconnect-observation' in auto)
check('late observation keeps the existing write deadline and polling budget', 'kWakeFinalizeMinimumMs=kWakeObserveLimitMs-kWakePollMs' in (root/'native/sleep_steam_settle.h').read_text('utf-8-sig') and 'GetTickCount64()-state.armed<ymcc::sleepsteam::kWakeObserveLimitMs' in auto)

transport=(root/'native/steam_live_cdp.h').read_text('utf-8-sig')
check('cancelled native live request has explicit zero-send stage before WebSocket dispatch', transport.index('{"stage", "native-live-pre-dispatch"}') < transport.index('        sent = true;') and '{"requestDispatched", false}' in transport)
check('only locally recorded foreground veto can mark an unsent cancellation recoverable', all(x in recovery for x in ['nativeAdmissionReason=="steam-input-foreground-changed"','result.value("stage",std::string())=="native-live-pre-dispatch"','result.value("requestDispatched",json())==json(false)','result["nativePreDispatchCancelled"]=nativeForegroundCancelled']))
check('owner requires exact native zero-send proof alongside unchanged PID/session/capture/pause', all(x in auto for x in ['const bool nativeNoSend=flag(inputReceipt,"nativePreDispatchCancelled")','inputReceipt.value("requestDispatched",json())==json(false)','inputReceipt.value("nativeAdmissionReason",std::string())=="steam-input-foreground-changed"','||nativeNoSend']))
check('reservation cap stays three while exhausted native zero-send cases retain only observation', 'if(state.inputDispatches<3){state.inputAttempted=false;inputDeferred=true;}' in auto and 'else if(nativeNoSend)inputDeferred=true;' in auto)
check('native admission diagnostics distinguish identity, account/session, pause, foreground and lifecycle vetoes', all(x in recovery for x in ['steam-input-worker-expired','steam-input-recovery-cancelled','steam-input-wake-admission-revoked','steam-original-game-identity-changed','steam-native-session-changed','steam-original-game-paused','steam-input-foreground-changed']))
delayed=auto[auto.index('static bool sameOriginalWindowReadbackTransaction('):auto.index('static void run(')]
check('delayed post-action observation needs exact failed-stage native receipt and immutable original PID/birth', all(x in delayed for x in ['steam-original-window-not-confirmed','sleep-input-resume','nativeAdmissionReason','originalIdentityStable','number(beforeGame,"pid")==pid','text(afterGame,"created")==created','jointBindingVerified']))
check('fresh native original window readback preserves Steam session and pause guards', all(x in delayed for x in ['originalWindowFocused','text(fg,"role")=="original-game"','number(fg,"pid")==number(inputReceipt,"originalPid")','text(fg,"created")==text(inputReceipt,"originalCreated")','sameClientEvidence','waitForSleepRelease']))
check('delayed observation is separate from the rejected receipt and does not refund or mutate an action', all(x in auto for x in ['nativePostReturnReadback','receiptAcceptanceUnchanged','delayedOriginalWindowObserved','const bool pending=delayedWindow||']) and all(x not in delayed for x in ['state.inputAttempted=false','accepted"]=true','resumeInputContext(','reconcile(','SetForegroundWindow']))
check('later foreground changes after delayed readback retain read-only waiting and unchanged rescope gate', '(flag(priorReturn,"windowReturnObserved")||state.postReturnDelayedWindowObserved)' in auto and 'if(!observeOnly&&!nativeOriginalOwner&&!postReturnForegroundWait&&(flag(steamRecovery,"repairable")||flag(steamRecovery,"contactRepairable"))&&!listAttempted)' in auto)
check('delayed readback is logged as observation rather than action acceptance', 'flag(receipt.value("nativePostReturnReadback",json::object()),"readOnly")' in auto and 'delayedOriginalWindowObserved",postReturnDelayedWindowObserved' in auto)

tracking=(root/'native/sleep_steam_tracking.h').read_text('utf-8-sig')
primaryParser=tracking[tracking.index('inline NativePrimaryProcessInventory nativePrimaryProcessInventoryText('):]
check('native primary parser scans the complete byte-bounded snapshot within original Steam birth and capture boundary',
      'nativePrimaryMaximumBytes=8U*1024U*1024U' in tracking and
      all(x in primaryParser for x in ['at<earliest||at>latest','bytes.size()>nativePrimaryMaximumBytes','result.rows.size()>32','0.0.0.0:0']))
primaryRead=recovery[recovery.index('static NativePrimaryRead nativePrimaryFromSource('):recovery.index('static json nativePrimaryJoin(')]
check('native primary read wrapper does not clip later primary updates or removals by line count',
      all(x in primaryRead for x in ['nativePrimaryProcessInventoryText(*source->observation.bytes,localSecond(client.created),localSecond(boundary))',
          'flag(result.log,"truncated")','!source->complete','SteamLogReadPolicy::Raw']) and '20000' not in primaryRead)
check('malformed, removed, nonlocal and incomplete native primary evidence cannot authorize the original', all(x in recovery for x in ['!trackerComplete||!primary.complete','if(row.removed)','if(!row.local)','row.pid==pid&&originalTracked']))
check('unobserved primary fallback requires one exact tracker member and is not called verified', all(x in recovery for x in ['members==1&&originalTracked','unique-tracker-native-primary-unobserved','nativePrimaryVerified",false']))
check('pre-sleep preferred and reverse joins require native primary allowance before YMCC one-PID validation', all(x in recovery for x in ['flag(preferredPrimary,"originalAllowed")','if(!flag(rowPrimary,"originalAllowed"))','nativePrimaryRejectedCandidates','!nativePrimaryAllowsOriginal(client,chosen,binding.appid,']))
check('R34 uses one cumulative1000ms active capture budget with separate rule/read/parse diagnostics and unchanged original boundary authority', all(x in recovery for x in ['captureReadBudgetMs=1000','maximumMs",captureReadBudgetMs','elapsed100ns>captureReadBudgetMs*10000ULL','QueryUnbiasedInterruptTime(&now)','ymcc-rules-snapshot','tracker-read','tracker-parse','stageElapsedMs','candidate-identity-and-ymcc-validation','postWakeRetargetAllowed",false']))
check('fresh original primary is required at input admission, postflight and list rescope', recovery.count('nativePrimaryAllowsOriginal(original.client,original.game,')>=2 and 'nativePrimaryAllowsOriginal(client,game,originalAppid,' in recovery and 'steam-native-primary-game-changed' in recovery)
check('wake primary proof is recorded and contributes to current original joint verification', all(x in recovery for x in ['{"nativePrimary",primary}','flag(original.targetSelection,"jointBindingVerified")&&flag(primary,"originalAllowed")','nativePrimaryAllowsOriginal",flag(primary,"originalAllowed")']))
check('original verified primary proof is not downgraded to legacy unique tracker authority after capture', all(x in recovery for x in ['primaryWasVerified&&!flag(primary,"nativePrimaryVerified")','steam-native-primary-proof-lost','requireVerified||flag(proof,"nativePrimaryVerified")']))
if args.wake_admission_only:
    print(f'Steam final-wake/capture source wiring: {len(checks)} checks PASS; unrelated input diagnostics NOT_RUN')
    raise SystemExit(0)
owner=(root/'native/input_chain_owner_evidence.h').read_text('utf-8-sig')
check('R38 native owner helper included before boot use', '#include "input_chain_owner_evidence.h"' in main and main.index('#include "input_chain_owner_evidence.h"')<main.index('ymcc::inputChainOwner::readSelf()'))
check('R38 self owner read only occurs at existing boot boundary', main.count('ymcc::inputChainOwner::readSelf()')==1 and 'appendNativeLifecycleLog("boot-single-instance-acquired",\n            {{"nativeOwner", ymcc::inputChainOwner::readSelf()}})' in main)
check('R38 optional boot detail has original no-detail fallback', 'catch (...) {\n        appendNativeLifecycleLog("boot-single-instance-acquired");' in main)
check('R38 owner query is actual self GetProcessTimes and exact FILETIME', all(x in owner for x in ['GetProcessTimes(GetCurrentProcess()','value.LowPart=created.dwLowDateTime','value.HighPart=created.dwHighDateTime','std::to_string(raw.creationFiletime)']))
check('R38 owner projection failure and missing birth cannot promote', all(x in owner for x in ['raw.querySucceeded&&raw.pid!=0&&raw.creationFiletime!=0','observed?"observed":"unknown"','catch(...) { return Json(nullptr); }']))
check('R38 owner is local-only and never proves game or Steam consumption', all(x in owner for x in ['native-self-process-identity','GetProcessTimes-self','{"gameInputUnverified",true}','{"steamConsumptionProven",false}']))
check('R38 adds no self OS query at InputChain frame counting', 'readSelf' not in main[main.index('struct InputChainCounters {'):main.index('// GP-926R17 §4：IntentHost')])

command=(root/'native/input_chain_command_evidence.h').read_text('utf-8-sig')
host=(root/'InputHost/Program.cs').read_text('utf-8-sig')
lifetime=(root/'InputHost/TargetCreationLifetimeEvidence.cs').read_text('utf-8-sig')
check('R39 command diagnostic header is included', '#include "input_chain_command_evidence.h"' in main)
check('R39 lifecycle capture comes from actual merged envelope before pipe write', main.index('lifecycleCommandEvidence = ymcc::inputChainCommand::capture(request, g_inputHostHostInstanceId)')<main.index('inputHostPipeIo(pipe, true, const_cast<char*>(requestText.data())'))
check('R39 command diagnostic capture excludes SUBMIT_FRAME', 'if (ymcc::inputChainCommand::supported(command))' in main and all(x in command for x in ['PREPARE_TARGET','RECREATE_TARGET','RELEASE_TARGET','SHUTDOWN']) and 'std::strcmp(c,"SUBMIT_FRAME")' not in command)
check('R39 projection preserves request protocol namespace and consumption unknown', all(x in command for x in ['native-lifecycle-command-receipt','input-host-bound-protocol;not-current-shared-power','"gameInputUnverified",true','"steamConsumptionProven",false']))
check('R39 accepted and rejected existing rows append diagnostic separately', 'append(acceptedLine,lifecycleCommandEvidence,response,true,expectedStatus)' in main and 'append(rejectedLine,lifecycleCommandEvidence,response,false,expectedStatus)' in main)
release_start=host.index('private bool ReleaseLocalLocked(')
close_lifetime=host.index('_targetCreationLifetime?.ReleaseAttempt();',release_start)
create_sdk=host.index('return _context.CreateController(profile);',host.index('var targetCreationAttempt ='))
check('R39 target lifetime changes at SDK object create and closes before disposal',
      create_sdk<host.index('_targetCreationLifetime?.Created(targetCreationAttempt, _controller);',create_sdk)<host.index('if (!targetCreationPrepared)',create_sdk) and
      release_start<close_lifetime<host.index('_controller.Dispose();',release_start)<host.index('_context.Dispose();',release_start))
check('R39 failed prepare has finally-closing old diagnostic token', 'if (!targetCreationPrepared) _targetCreationLifetime?.Failure(targetCreationAttempt);' in host)
check('R39 host reply append is bounded with original response fallback', 'TryAppend(response, envelope.Command, MaxMessageBytes) ?? response' in host and all(x in lifetime for x in ['MaximumEvidenceBytes = 2048','return originalResponse','LifecycleCommand(command)']))
check('R39 host evidence has no OS incarnation or Steam ownership', all(x in lifetime for x in ['host-local-SDK-object-creation-lifetime-diagnostic-only','osIncarnationProven','sdkOwnershipProven','steamConsumptionProven','gameInputUnverified']))
check('R39 host helper does not enter submit frame method', '_targetCreationLifetime' not in host[host.index('private bool TrySubmitFrame('):host.index('private bool TrySubmitFrame(')+2500] if 'private bool TrySubmitFrame(' in host else host.count('_targetCreationLifetime?.Created')==1)
link=(root/'native/steam_game_link_runtime.h').read_text('utf-8-sig')
focus=(root/'native/steam_native_focus_feedback.h').read_text('utf-8-sig')
live=(root/'native/steam_live.js').read_text('utf-8-sig')
check('R41 native feedback is requested only by independent original-instance link read', '{"operation","sleep.inspect"},{"appids",json::array({appid})},{"runningLinkRead",true},{"nativeFocusFeedbackRead",true}' in link and 'nativeFocusFeedbackRead' not in recovery and 'nativeFocusFeedbackRead' not in auto)
check('R41 native callback comparisons cannot authorize linked or wake actions', 'compareNativeFocus(read,appid,game.pid)' in link and 'diagnostic-only-no-admission' in focus and 'originalInstanceReattached",false' in focus)
focus_read=link.index('compareNativeFocus(read,appid,game.pid)')
identity_postflight=link[link.index('const auto finishReadIdentity='):focus_read]
check('R41 asynchronous native read retains original identity/epoch postflight',
      all(x in identity_postflight for x in ['e.game=mergeIdentity(e.game,identity(gameHandle.value',
          'e.steam=mergeIdentity(e.steam,identity(clientHandle.value', 'e.configEpoch=g_sleepRecoveryAutoConfigEpoch.load()',
          'SleepSteamRecovery::sameClientProcess(client,after)']) and
      focus_read<link.index('finishReadIdentity();',focus_read)<link.index('const bool originalIdentityBracketMatched=',focus_read)<
      link.index('detail["nativeFocusFeedback"]["originalIdentityBracketMatched"]=originalIdentityBracketMatched;',focus_read)<
      link.index('state.observe(e)',focus_read))
check('R41 read flag rejects setters and malformed flags before subscription', "typeof request.nativeFocusFeedbackRead !== 'boolean' || request.operation !== 'sleep.inspect' || request.runningLinkRead !== true" in live)
check('R41 temporary native subscription is bounded and own cleanup failures quarantine new registrations', all(x in live for x in ['RegisterForFocusChangeEvents(observe)','unregister.call(subscription)','__ymccNativeFocusReadQuarantine','native-focus-callback-timeout','},1000)','if(result.callbackReceived)complete()']))
check('R41 skips configuration RPCs on typed independent read and refreshes UI snapshot after callback',
      live.index('inputSnapshot(request.runningLinkRead!==true,{passiveInspect:request.operation===\'sleep.inspect\'})')<
      live.index('request.nativeFocusFeedbackRead===true?await nativeFocusFeedbackRead():null')<
      live.index('request.runningLinkRead===true?snapshot():before'))
check('R42 exports computed transport contact after state observation', 'detail[\"transportConnected\"]=s.transportConnected' in link and link.index('state.observe(e)') < link.index('detail[\"transportConnected\"]=s.transportConnected') < link.index('publish(c,std::move(detail)'))
check('R43 preserves transport contact through steamGameLink.get readout', 'const bool transportConnected=flag(result,\"transportConnected\")' in link and 'result[\"transportConnected\"]=transportConnected' in link and link.index('const bool transportConnected=flag(result,\"transportConnected\")') < link.index('result.update(base())') < link.index('result[\"transportConnected\"]=transportConnected'))
check('R43 clears stale transport contact on freshness, user-off and epoch cancellation', 'if(!flag(result,\"fresh\")){result[\"contactConnected\"]=false;result[\"transportConnected\"]=false;' in link and 'current-link-read-not-fresh' in link and 'user-disabled' in link and 'config-epoch-changed' in link)
check('R43 records transport contact edges in lifecycle history', 'const bool previousTransportConnected=flag(c->snapshot,\"transportConnected\")' in link and 'const bool transportChanged=previousTransportConnected!=transportConnected' in link and 'if(logChange||contactChanged||transportChanged)' in link)
check('R49 keeps the initial original-window miss as exact-transaction read-only observations', all(x in auto for x in ['sameOriginalWindowReadbackTransaction','pendingOriginalWindowReadback','waitingInitialOriginalWindow','initialWindowReadbackSamples','nativeWindowReadbackWait','receiptAcceptanceUnchanged']))
check('R49 late polls can observe the original window without changing its rejected RETURN receipt', 'delayedOriginalWindowReadback(priorReturn,state.before,report)' in auto and 'state.postReturnDelayedWindowObserved=true' in auto and 'nativePostReturnReadback' in auto)
check('R49 records primitive native results without taking admission or input authority from them', all(x in live for x in ['const nativeValue=await bounded(SteamClient.Apps.RaiseWindowForGame(gameid))','nativeNumber','diagnostic-only-no-admission','nativeMeaningVerified:false','booleanValue:nativeBoolean?nativeValue:null']) and 'result.value("nativeReturn",json::object())' in recovery)
identity=(root/'native/steam_native_record_identity.h').read_text('utf-8-sig')
record=(root/'native/steam_native_record_diagnostic.h').read_text('utf-8-sig')
winrecord=(root/'native/steam_native_record_win32.h').read_text('utf-8-sig')
bind=recovery[recovery.index('static void bindNativeRecordIdentity('):recovery.index('static json nativeRecordDiagnostic(',recovery.index('static void bindNativeRecordIdentity('))]
prefetch=recovery[recovery.index('static json prefetchNativeRecordIdentity('):recovery.index('static void bindNativeRecordIdentity(')]
check('R50 strips complete private identity before returning any native public reply', recovery.index('auto observed=ymcc::steamrecordidentity::consume(reply)') < recovery.index('if(privateIdentity)*privateIdentity=std::move(observed)') < recovery.index('return reply;') and identity.index('reply.erase(it)') < identity.index('if(!privateValue.is_object())'))
check('R50 private flag permits reads only and requires known full identity getter', "!['sleep.session.inspect','sleep.inspect'].includes(request.operation)" in live and 'ConvertTo64BitString(){return this.m_ulSteamID.toString()}' in live and '(BigInt(full)&0xffffffffn)!==BigInt(account)' in live)
check('R50 exact running-link proof brackets diagnostic before publication', all(x in link for x in ['e.tracker==TrackerStatus::Exact&&e.primary==PrimaryStatus::Exact&&e.validator==ValidatorStatus::Accepted','prefetchNativeRecordIdentity(client,game,appid,privateRecordIdentity','nativeRecordReadGeneration=currentPowerGeneration()']))
check('R50 capture only adopts earlier exact prefetch and never waits for identity RPC or probes memory', all(x in bind for x in ['beforeCapture(prior.witness,value.boundaryGeneration,value.configEpoch,value.at,value.powerBoundaryFileTime)','prior.game.created!=value.game.created','prior.client.account!=value.client.account','jointBindingVerified']) and not any(x in bind for x in ['liveRequest(', 'observe(', 'ReadProcessMemory', 'Sleep(']))
check('R50 witness rejects future reads, different owner and cache older than60s', all(x in identity for x in ['w.generation==generation','w.epoch==epoch','w.observedTick<=captureTick','captureTick-w.observedTick<=60000','w.observedFileTime<=captureFileTime']))
check('R50 diagnostic errors cannot escape optional sampling or dereference null capture input', 'catch(...)' in prefetch and 'row.is_object()' in prefetch and 'captured.inputBefore.is_object()?captured.inputBefore:json::object()' in recovery and 'catch(...) {return unavailable("native-record-original-read-unavailable")' in recovery)
check('R50 fixed module diagnostic has no process writing, unknown calls, injection or device changes', all(x not in record+winrecord for x in ['WriteProcessMemory','CreateRemoteThread','LoadLibrary','VirtualAllocEx','DeviceIoControl','SetForegroundWindow']) and all(x in winrecord for x in ['ReadProcessMemory','verifiedDiskProfile','exactProcess','fileStamp','loadedImageFullyHashed']))
check('R50 record output is explicitly diagnostic and never consumed by action owner or settlement', 'diagnostic-only-no-admission' in record and not any(x in auto+(root/'native/sleep_steam_settle.h').read_text('utf-8-sig') for x in ['nativeRecordDiagnostic','nativeRecordPrefetch','steamrecord::observe']))
check('R50 private record probe does not claim atomicity, lease or physical pre-sleep identity', all(x in record for x in ['atomicSnapshot','abaExcluded','loginGenerationLease']) and 'result["physicalPreSleepIdentityVerified"]=false' in recovery and 'nativeRecord["uiAndNativeAtomic"]=false' in recovery)
check('R50 settled bounded native return survives post-call veto with no invented acknowledgment', 'const nativeReturn=settledNativeReturn=' in live and '...(settledNativeReturn ? { nativeReturn: settledNativeReturn } : {})' in live and 'actionAcknowledged' not in live[live.rindex('  } catch (error) {'):])
check('R50 native host postflight retains bounded settled evidence on original-session refusal without ACK', 'steamreturnevidence::bounded(result)' in main and 'refused["nativeReturnEvidenceVersion"]="steam-native-return-evidence-v1"' in main and 'if (operation == "sleep.input-resume")' in main and 'return refused;' in main)
print(f'Steam final-wake source wiring: {len(checks)} checks PASS')

