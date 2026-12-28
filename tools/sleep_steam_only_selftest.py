"""Steam-only production parser/observer/rescope coordinator, deterministic OS/CDP seams.
Does not access live Steam, sleep Windows, resume games or create input devices.
"""
from pathlib import Path
import argparse,subprocess,re,json,uuid,importlib.util,sys,runpy,os
sys.dont_write_bytecode=True
p=argparse.ArgumentParser();p.add_argument('--output',help='Retain evidence in a fresh workspace directory; default cleans scratch')
p.add_argument('--finish-evidence-only',action='store_true')
p.add_argument('--command-busy-only',action='store_true')
p.add_argument('--command-busy-case',choices=('basic','lifecycle','input','late'),default='basic')
p.add_argument('--capture-budget-only',action='store_true')
p.add_argument('--wake-admission-only',action='store_true')
p.add_argument('--shared-account-only',action='store_true')
p.add_argument('--prepare-only',action='store_true')
p.add_argument('--game-link-selection-only',action='store_true')
p.add_argument('--game-selection-cache-only',action='store_true')
p.add_argument('--coordinator-cost-only',action='store_true');p.add_argument('--expect-capture-budget-rejected',action='store_true');p.add_argument('--expect-native-primary-old-target',action='store_true');p.add_argument('--expect-native-predispatch-blocked',action='store_true');p.add_argument('--expect-delayed-window-blocked',action='store_true');args=p.parse_args()
if args.finish_evidence_only and any((args.coordinator_cost_only,args.expect_capture_budget_rejected,args.expect_native_primary_old_target,args.expect_native_predispatch_blocked,args.expect_delayed_window_blocked)):
    p.error('--finish-evidence-only is mutually exclusive with existing cost/baseline selectors')
if args.capture_budget_only and any((args.finish_evidence_only,args.coordinator_cost_only,args.expect_capture_budget_rejected,args.expect_native_primary_old_target,args.expect_native_predispatch_blocked,args.expect_delayed_window_blocked)):
    p.error('--capture-budget-only is mutually exclusive with existing selectors')
if args.wake_admission_only and any((args.capture_budget_only,args.finish_evidence_only,args.coordinator_cost_only,args.expect_capture_budget_rejected,args.expect_native_primary_old_target,args.expect_native_predispatch_blocked,args.expect_delayed_window_blocked)):
    p.error('--wake-admission-only is mutually exclusive with existing selectors')
if args.shared_account_only and any((args.wake_admission_only,args.capture_budget_only,args.finish_evidence_only,args.coordinator_cost_only,args.expect_capture_budget_rejected,args.expect_native_primary_old_target,args.expect_native_predispatch_blocked,args.expect_delayed_window_blocked)):
    p.error('--shared-account-only is mutually exclusive with existing selectors')
if args.game_link_selection_only and any((args.shared_account_only,args.wake_admission_only,args.capture_budget_only,args.finish_evidence_only,args.coordinator_cost_only,args.expect_capture_budget_rejected,args.expect_native_primary_old_target,args.expect_native_predispatch_blocked,args.expect_delayed_window_blocked)):
    p.error('--game-link-selection-only is mutually exclusive with existing selectors')
if args.game_selection_cache_only and any((args.game_link_selection_only,args.shared_account_only,args.wake_admission_only,args.capture_budget_only,args.finish_evidence_only,args.coordinator_cost_only,args.expect_capture_budget_rejected,args.expect_native_primary_old_target,args.expect_native_predispatch_blocked,args.expect_delayed_window_blocked)):
    p.error('--game-selection-cache-only is mutually exclusive with existing selectors')
if args.command_busy_only and any(value for key,value in vars(args).items() if key not in ('output','prepare_only','command_busy_only','command_busy_case')):
    p.error('--command-busy-only is mutually exclusive with existing selectors')
if args.command_busy_case!='basic' and not args.command_busy_only:p.error('--command-busy-case requires --command-busy-only')
root=Path(__file__).resolve().parents[1]
workspace=root.parents[2] if (root.parent.name.lower(),root.parents[1].name.lower())==('yemancc-source','mainline') else root
scope=runpy.run_path(str(root/'tools/fixtures/sleep_residency/output_scope.py'))
if args.prepare_only and args.output is None:
    p.error('--prepare-only requires --output to retain generated sources')
if args.output is None:
    if len(scope['simulator_areas'](p,workspace) or []) == 2:
        node=workspace/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
        launcher=root/'tools/fixtures/sleep_residency/standalone.mjs'
        raise SystemExit(subprocess.call([str(node),str(launcher),Path(__file__).name,
                                         'scratch','-',sys.executable,*sys.argv[1:]]))
    raise SystemExit(scope['run_ephemeral'](p,workspace,args,Path(__file__).resolve(),
                                            'sleep-steam-',output_flag='--output'))
out=scope['simulator_output'](p,workspace,args.output)
reserved=scope['standalone_output'](p,workspace,out,Path(__file__))
temporary_cases=(reserved and os.environ.pop('YMCC_STEAM_ONLY_SCRATCH','')==args.output
                 and re.fullmatch(r'hwinfo-native-scratch-[a-zA-Z0-9]{6}',out.name) is not None)
if not reserved:
    out=scope['reserve_output'](p,workspace,out)
node=workspace/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
node_executable=str(node) if node.is_file() else 'node'


def calibration_preamble():
    vs=Path(r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat')
    js='import {calibrationToolchainPreamble} from "./tools/fixtures/hc_reviewed_calibration/toolchain.mjs";process.stdout.write(calibrationToolchainPreamble(process.argv[1]));'
    return subprocess.check_output([node_executable,'--input-type=module','-e',js,str(vs)],
                                   cwd=root,text=True,encoding='utf-8')

def final_native_send_guard(transport):
    needle='        if (!current() || !process.current() || menuReadObsolete() || (admitAction && !admitAction())'
    if transport.count(needle)!=1:raise RuntimeError('nonunique final native guard')
    start=transport.index(needle)
    return start,transport.index('        sent = true;',start)
if args.command_busy_only:
    import hashlib
    queue_spec=importlib.util.spec_from_file_location('steam_original_recovery_dual_route_selftest',root/'tools/steam_original_recovery_dual_route_selftest.py')
    queue_module=importlib.util.module_from_spec(queue_spec);queue_spec.loader.exec_module(queue_module)
    cpp=(root/'tools/fixtures/sleep_auto_command_busy.cpp.in').read_text('utf-8-sig')
    pieces=[]
    def command_part(relative,name,token,pattern,semicolon=False):
        nonlocal_unused=None
        text=(root/relative).read_text('utf-8-sig');clean=queue_module.masked(text)
        hits=list(re.finditer(pattern,clean,re.M))
        if len(hits)!=1:raise RuntimeError('nonunique actual command function '+name)
        start=hits[0].start();opening=hits[0].end()-1
        if clean[opening]!='{':raise RuntimeError('command function body opening not selected '+name)
        depth=1;end=opening+1
        while depth and end<len(clean):depth+=(clean[end]=='{')-(clean[end]=='}');end+=1
        if depth:raise RuntimeError('unbalanced actual command function '+name)
        if semicolon:
            while end<len(clean)and clean[end].isspace():end+=1
            if clean[end:end+1]!=';':raise RuntimeError('missing struct semicolon '+name)
            end+=1
        value=text[start:end]
        pieces.append(dict(relative=relative,name=name,token=token,start=start,end=end,sourceSha256=hashlib.sha256((root/relative).read_bytes()).hexdigest(),textSha256=hashlib.sha256(value.encode()).hexdigest(),exactText=value,newlines='normalized LF by original Python reader'))
        return value
    selected=[
        ('native/steam_session_observer.h','Session','@@SESSION@@',r'^struct Session\s*\{',True),
        ('native/steam_live_cdp.h','isRunningLinkRead','@@LINK_READ@@',r'^inline bool isRunningLinkRead\([\s\S]*?\)\s*\{',False),
        ('native/steam_live_cdp.h','menuGameMutation','@@MENU_MUTATION@@',r'^inline bool menuGameMutation\([\s\S]*?\)\s*\{',False),
        ('native/steam_live_cdp.h','normalizedPath','@@NORMALIZED_PATH@@',r'^inline std::wstring normalizedPath\([\s\S]*?\)\s*\{',False),
        ('native/steam_live_cdp.h','ModeTransportWait','@@MODE_TRANSPORT_WAIT@@',r'^enum class ModeTransportWait\s*\{',True),
        ('native/steam_live_cdp.h','MenuBrowserReadWindow','@@MENU_READ_WINDOW@@',r'^struct MenuBrowserReadWindow\s*\{',True),
        ('native/steam_live_cdp.h','isMenuGameBrowserRead','@@MENU_BROWSER_READ@@',r'^inline bool isMenuGameBrowserRead\([^\n]*\)\s*\{',False),
        ('native/steam_live_cdp.h','isHeldMenuBrowserRead','@@HELD_MENU_READ@@',r'^inline bool isHeldMenuBrowserRead\([^\n]*\)\s*\{',False),
        ('native/steam_live_cdp.h','isHeldMenuPopupActivation','@@HELD_MENU_POPUP@@',r'^inline bool isHeldMenuPopupActivation\([^\n]*\)\s*\{',False),
        ('native/steam_live_cdp.h','runOwned','@@RUN_OWNED@@',r'^template<class Source>\s*\ninline Json runOwned\([\s\S]*?\)\s*\{',False),
        ('native/main.cpp','steamLiveRequest','@@MAIN_LIVE_REQUEST@@',r'^static json steamLiveRequest\([\s\S]*?\)\s*\{',False),
        ('native/sleep_steam_recovery.h','sameClientEvidence','@@SAME_CLIENT_EVIDENCE@@',r'^static bool sameClientEvidence\([\s\S]*?\)\s*\{',False),
        ('native/sleep_steam_recovery.h','liveRequest','@@LIVE_REQUEST@@',r'^static json liveRequest\([\s\S]*?\)\s*\{',False),
        ('native/sleep_steam_recovery.h','reconcile','@@RECONCILE@@',r'^static json reconcile\([\s\S]*?\)\s*\{',False),
        ('native/sleep_steam_recovery.h','resumeInputContext','@@INPUT_RESUME@@',r'^static json resumeInputContext\([\s\S]*?\)\s*\{',False)]
    for relative,name,token,pattern,semicolon in selected:
        value=command_part(relative,name,token,pattern,semicolon)
        if cpp.count(token)!=1:raise RuntimeError('command template token not unique '+token)
        cpp=cpp.replace(token,value)
    transport=(root/'native/steam_live_cdp.h').read_text('utf-8-sig')
    at,end=final_native_send_guard(transport);value=transport[at:end].strip()
    if cpp.count('@@FINAL_GUARD@@')!=1:raise RuntimeError('final guard token not unique')
    cpp=cpp.replace('@@FINAL_GUARD@@',value)
    pieces.append(dict(relative='native/steam_live_cdp.h',name='nativeBeforeSendGuard',start=at,end=end,exactText=value,textSha256=hashlib.sha256(value.encode()).hexdigest(),sourceSha256=hashlib.sha256((root/'native/steam_live_cdp.h').read_bytes()).hexdigest()))
    cpp=cpp.replace('@@HAS_ACCOUNTING@@','1' if 'struct CommandReservation {'in(root/'native/sleep_recovery_auto.h').read_text('utf-8-sig')else'0')
    if '@@'in cpp:raise RuntimeError('unconsumed actual command template token')
    source=out/'sleep_steam_only_selftest.cpp'
    with source.open('x',encoding='utf-8',newline='\n')as target:target.write(cpp)
    with(out/'sleep-command-parts.json').open('x',encoding='utf-8')as target:json.dump(dict(scope='actual-public-command-parent',pieces=pieces,actualWholeParentHeader=True),target,ensure_ascii=False,indent=2)
    if args.prepare_only:
        print(json.dumps(dict(status='PREPARED_ONLY',source=str(source),selection='command-busy-only',businessExecuted=False)))
        raise SystemExit(0)
    exe=out/'sleep_steam_only_selftest.exe'
    compile_cmd=out/'compile-steam-command.cmd'
    compiler_args=['cl','/nologo','/std:c++20','/utf-8','/EHsc','/MT','/W3','/I'+str(root/'native'),
                   '/I'+str(root/'deps/json'),'/sourceDependencies',str(out/'dependencies.json'),str(source),
                   '/Fo'+str(out/'sleep_steam_only_selftest.obj'),'/Fe'+str(exe),'/link','/INCREMENTAL:NO','/VERBOSE:LIB','advapi32.lib']
    compile_cmd.write_text(calibration_preamble()+subprocess.list2cmdline(compiler_args)+'\n',encoding='ascii')
    compile_result=subprocess.run(['cmd.exe','/d','/c',str(compile_cmd)],cwd=out,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    with(out/'sleep-command-compile.log').open('xb')as target:target.write(compile_result.stdout)
    print(compile_result.stdout.decode('utf-8',errors='replace'))
    if compile_result.returncode:raise SystemExit(compile_result.returncode)
    native_result=subprocess.run([str(exe),dict(basic='command-busy-only',lifecycle='command-lifecycle-boundaries',input='command-input-only',late='command-late-only')[args.command_busy_case]],cwd=out,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
    with(out/'sleep-command-native.json').open('x',encoding='utf-8')as target:json.dump(dict(returnCode=native_result.returncode,stdoutBytes=len(native_result.stdout),stderrBytes=len(native_result.stderr)),target)
    with(out/'sleep-command-native.stdout.log').open('xb')as target:target.write(native_result.stdout)
    with(out/'sleep-command-native.stderr.log').open('xb')as target:target.write(native_result.stderr)
    print(native_result.stdout.decode('utf-8',errors='replace'));print(native_result.stderr.decode('utf-8',errors='replace'),file=sys.stderr)
    raise SystemExit(native_result.returncode)

queue_spec=importlib.util.spec_from_file_location('steam_original_recovery_dual_route_selftest',root/'tools/steam_original_recovery_dual_route_selftest.py')
queue_module=importlib.util.module_from_spec(queue_spec);queue_spec.loader.exec_module(queue_module)
queue_runtime=(root/'native/steam_original_recovery_runtime.h').read_text('utf-8-sig').replace('\r\n','\n')
queue_parts={name:queue_module.extract(queue_runtime,r'^static\s+[^;{}]*?\b'+name+r'\s*\([^;{}]*\)\s*\{')[0] for name in ['enqueue','steamOriginalRecoveryWake','steamOriginalRecoveryPowerReady','steamOriginalRecoverySuspend']}
queue_business_commit=queue_module.extract(queue_runtime,r'^static void steamOriginalRecoveryBusinessCommit\([^;{}]*\)\s*\{')[0]
queue_hint=queue_module.extract(queue_runtime,r'^struct FirstBindingHint\s*\{',True)[0]
queue_consumer=r'''
#include "steam_original_recovery_policy.h"
namespace SteamOriginalRecovery {
using Trigger=ymcc::steamOriginal::Trigger;
using Identity=ymcc::steamOriginal::Identity;
__FIRST_BINDING_HINT__
struct Pending {Trigger kind;unsigned long long generation=0,sequence=0,notBeforeTick=0;};
// Host-state ports only; the event producer and bounded queue bodies are exact.
struct Control {std::mutex mx;std::condition_variable cv;bool stop=false;std::deque<Pending> pending;
 std::atomic<bool> startupPending{false},enabled{false},active{false},ownsRunning{false};
 FirstBindingHint firstBindingHint{};
 Identity observedTarget{},observedSteam{},boundGame{},boundSteam{};
 unsigned long long observedRules=0;
 bool targetObserved=false,steamObserved=false,bindingQualified=false;
 std::shared_ptr<SleepSteamRecovery::CaptureRequest> boundSleepRequest;
 std::uint64_t lastQamWakeEdge=0;
 unsigned long long latestPower=0,deferredWake=0,capacityDeferredWake=0,runningLossWakeRelay=0,sequence=0,observationSequence=0;std::shared_ptr<void> observationEvent;};
static std::shared_ptr<Control> fixtureControl=std::make_shared<Control>();
static std::shared_ptr<Control> current(){return fixtureControl;}
// This consumer has no startup request; the dedicated worker fixture covers it.
struct CommandRetirement {};
static void cancelStartupFreshLocked(const std::shared_ptr<Control>&,CommandRetirement&){}
static bool currentStartupContinuation(const std::shared_ptr<Control>&){return false;}
static void cancelGroupRequestLocked(const std::shared_ptr<Control>&,bool){} // No group request in this queue projection.
__ENQUEUE__
}
__EVENTS__
static unsigned fixturePendingWakeCount(){unsigned count=0;for(const auto& item:SteamOriginalRecovery::fixtureControl->pending)if(item.kind==ymcc::steamOriginal::Trigger::Wake)++count;return count;}
'''.replace('__FIRST_BINDING_HINT__',queue_hint).replace('__ENQUEUE__',queue_parts['enqueue']).replace('__EVENTS__','\n'.join(queue_parts[n] for n in ['steamOriginalRecoveryWake','steamOriginalRecoveryPowerReady','steamOriginalRecoverySuspend'])+'\n'+queue_business_commit)
api=(root/'native/sleep_recovery_api.h').read_text('utf-8-sig')
tail=api[api.index('struct Tail {'):api.index('struct Leases {')]
observer_source=(root/'native/steam_session_observer.h').read_text('utf-8-sig').replace('\r\n','\n')
same_identity_epoch=queue_module.extract(observer_source,r'^[ \t]*bool\s+sameIdentityEpoch\s*\([^;{}]*\)\s*const\s*\{')[0]
same_identity_epoch=queue_module.extract(observer_source,r'^[ \t]*static bool matchesEpoch\s*\([^;{}]*\)\s*noexcept\s*\{')[0]+'\n'+same_identity_epoch
main=(root/'native/main.cpp').read_text('utf-8-sig')
query_marker='if (suspendAdmission.kind==SgSuspendAdmissionKind::QuerySuspending) {'
query_branch=main.split(query_marker,1)[1].split('return TRUE;',1)[0]
query_steam_tail=query_branch[query_branch.index('prepareSteamSuspend();'):query_branch.index('traceLog(')]
modern_marker='if (suspendAdmission.kind==SgSuspendAdmissionKind::ModernJoin) {'
modern_branch=main.split(modern_marker,1)[1].split('return TRUE;',1)[0]
modern_steam_tail=modern_branch[modern_branch.index('prepareSteamSuspend();'):]
retry_marker='if (suspendAdmission.kind==SgSuspendAdmissionKind::Retry) {'
retry_branch=main.split(retry_marker,1)[1].split('return TRUE;',1)[0]
retry_steam_tail=retry_branch[retry_branch.index('prepareSteamSuspend();'):]
same_published_steam=queue_module.extract(
    main,
    r'^template<bool Account>\s*bool samePublishedSteam\([^;{}]*\)\s*noexcept\s*\{'
)[0]
rule_matchers='\n'.join(queue_module.extract(main,r'^static bool '+name+r'\([^;{}]*\)\s*\{')[0]
                        for name in ('sgNamePatternMatches','sgNameExcludedBy'))
group_diagnostic=queue_module.extract(main,r'^struct NativeSteamOriginalRoleReadDiagnostic\s*\{',True)[0]
rule_owner_functions='\n'.join(queue_module.extract(main,r'^static\s+[^;{}]*?\b'+name+r'\s*\([^;{}]*\)\s*(?:noexcept\s*)?\{')[0] for name in (
    'nativeQualifyOriginalGameRules','nativeBindOriginalGameRulesLocked','nativeContinueOriginalGameRulesLocked'))
group_function=queue_module.extract(main,r'^static std::optional<ymcc::steamgamefacts::SteamProcessGroupObservation> nativeSteamOriginalProcessGroup\([^;{}]*\)\s*\{')[0]
tracker_source_ports='namespace ymcc::steamgamefacts {\n'+same_published_steam+'\n'+'\n'.join(queue_module.extract(main,pattern)[0] for pattern in (
    r'^SteamLogSourceIdentity MainTrackerFactsAdapter::sourceKey\([^;{}]*\)\s*\{',
    r'^bool MainTrackerFactsAdapter::sourceCurrent\([^;{}]*\)\s*noexcept\s*\{',
    r'^TrackerTailRead MainReadTailPort::readTail\([^;{}]*\)\s*const\s*\{',
    r'^std::string MainReadTailPort::selectedPathUtf8\([^;{}]*\)\s*const\s*\{',
    r'^std::string MainReadTailPort::localSecond\([^;{}]*\)\s*const\s*\{',
    r'^std::uint64_t MainReadTailPort::nowTick\([^;{}]*\)\s*const\s*noexcept\s*\{',
    r'^std::uint64_t MainReadTailPort::nowFileTime\([^;{}]*\)\s*const\s*noexcept\s*\{',
    r'^std::shared_ptr<const IdentitySnapshot> MainReadTailPort::identitySnapshot\(\)\s*const\s*\{'))+'\n}'
one_pid=main[main.index('enum class NativeOnePidResult {'):main.index('// C-D1（155 §3.1-2）')]
valve_snapshot=queue_module.extract(main,r'\bstruct\s+NativeGameValveSnapshot\s*\{',True)[0]
valve_selection=queue_module.extract(main,r'\bstruct\s+NativeGameSelectionReceipt\s*\{',True)[0]+'\n'+'\n'.join(queue_module.extract(main,r'^static\s+[^;{}]*?\b'+name+r'\s*\([^;{}]*\)\s*\{')[0] for name in ['nativeValveSelectionCurrentLocked','nativeValveSelectionCurrent','nativeValveReadCurrentSelection','nativeValveReadCachedSelection'])
ws_constants='\n'.join(re.findall(r'^static const uint64_t\s+SG_(?:MIN_WS|CAPTURE_MIN_WS)\s*=.*?;',main,re.M))
assert len(ws_constants.splitlines())==2
live_wrapper=main[main.index('static bool sleepSteamLiveProcessMatches('):main.index('static bool steamLiveCanDefer(')]
field_predispatch=json.loads((root/'tools/fixtures/sleep_steam_msi_tmnt_r30_predispatch_160835.json').read_text('utf-8'))
assert field_predispatch['exactCancelPredicateKnown'] is False and field_predispatch['mutated'] is False
assert field_predispatch['jointBindingVerified'] and field_predispatch['nativeOverviewFirstWakeRead']==11
transport=(root/'native/steam_live_cdp.h').read_text('utf-8-sig')
cancel_at,cancel_end=final_native_send_guard(transport)
cancel_guard=transport[cancel_at:cancel_end].strip()
transport_helpers='\n'.join(queue_module.extract(transport,pattern,semicolon)[0] for pattern,semicolon in [
    (r'^inline bool isRunningLinkRead\([^\n]*\)\s*\{',False),
    (r'^inline bool menuGameMutation\([^\n]*\)\s*\{',False),
    (r'^inline std::wstring normalizedPath\([^\n]*\)\s*\{',False),
    (r'^enum class ModeTransportWait\s*\{',True),
    (r'^struct MenuBrowserReadWindow\s*\{',True),
    (r'^inline bool isMenuGameBrowserRead\([^\n]*\)\s*\{',False),
    (r'^inline bool isHeldMenuBrowserRead\([^\n]*\)\s*\{',False),
    (r'^inline bool isHeldMenuPopupActivation\([^\n]*\)\s*\{',False)])
transport_clean=queue_module.masked(transport)
owned_signature=list(re.finditer(r'^template<class Source>\s*\ninline Json runOwned\([\s\S]*?MenuBrowserReadWindow menuWindow = \{\}\)\s*\{',transport_clean,re.M))
if len(owned_signature)!=1:raise RuntimeError('nonunique complete runOwned signature')
owned_end,owned_depth=owned_signature[0].end(),1
while owned_depth and owned_end<len(transport_clean):
    owned_depth+=(transport_clean[owned_end]=='{')-(transport_clean[owned_end]=='}')
    owned_end+=1
if owned_depth:raise RuntimeError('unbalanced runOwned definition')
transport_owned=transport[owned_signature[0].start():owned_end]
link_source=(root/'native/steam_game_link_runtime.h').read_text('utf-8-sig')
link_dense_seam=(link_source[link_source.index('struct Handle {'):link_source.index('struct StartupCaptureDiagnostic {')]
 +link_source[link_source.index('struct TrackerRead {'):link_source.index('static void noteStartupClientDiscovery(')]
 +queue_module.extract(link_source,r'^static bool originalGroupCandidate\([^;{}]*\)\s*\{')[0]+'\n'
 +queue_module.extract(link_source,r'^static json discoveryEvidence\(\)\s*\{')[0]+'\n'
 +link_source[link_source.index('static Game discoverGame('):link_source.index('static json base()')])
binding_begin=link_source.index('                    const char* refused=nullptr;')
binding_end=link_source.index('                    if(!refused){',binding_begin)
initial_binding_gate=link_source[binding_begin:binding_end]
steam_lifecycle_projection=queue_module.extract(main,r'^static json nativeSteamGameLinkLogDetail\(const json& detail\)\s*\{')[0]
steam_log_source_port=r'''
// Deterministic original SleepOnly OS/readTail seam; no new product owner.
#include "game_steam_scope.h"
#include "steam_game_tracker_observation.h"
#include <limits>
#include <memory>
#include <sstream>
#include <utility>
namespace SleepOnlyFreshPort {
// Original definitions follow recovery.h; preserve their metadata semantics.
static std::uint64_t nextReceipt();
static ymcc::steamgamefacts::TrackerSourceObservation observation(
    const json&, std::shared_ptr<const std::string>);
}
static std::shared_ptr<const ymcc::steamgamefacts::SteamLogSourceView> nativeSteamLogSource(
    const ymcc::steamgamefacts::SteamLogIdentity& expected,
    ymcc::steamgamefacts::SteamLogKind kind,
    ymcc::steamgamefacts::SteamLogReadPolicy policy,
    const ymcc::steamgamefacts::SteamLogReadAdmission& admit) {
    using namespace ymcc::steamgamefacts;
    using Reason=TrackerSourceObservation::ReadReason;
    auto view=std::make_shared<SteamLogSourceView>();view->kind=kind;view->policy=policy;
    view->observation.availableKnown=true;
    view->observation.limitBytesKnown=true;
    view->observation.limitBytes=ymcc::sleepsteam::trackerMaximumBytes;
    const auto refuse=[&](Reason reason)->std::shared_ptr<const SteamLogSourceView>{
        view->observation.readReason=reason;view->observation.metadataComplete=false;
        view->complete=false;view->diagnosticOnly=false;return view;
    };
    const auto allowed=[&](){try{return admit&&admit();}catch(...){return false;}};
    if((kind!=SteamLogKind::GameProcess&&kind!=SteamLogKind::Console)||
       (policy!=SteamLogReadPolicy::Raw&&policy!=SteamLogReadPolicy::CompleteOnly&&
        policy!=SteamLogReadPolicy::TruncatedDiagnostic))return refuse(Reason::InvalidRequest);
    if(!expected.pid||!expected.birth||expected.root.empty()||expected.root.size()>32768||
       expected.root.find(L'\0')!=std::wstring::npos)return refuse(Reason::IdentityUnavailable);
    const auto receipt=g_steamSettingsObserver.identitySnapshot();
    if(!receipt||receipt->presence!=1||receipt->rootReadError!=ERROR_SUCCESS||
       !receipt->windowsSessionKnown||!receipt->processEpoch||
       receipt->session.pid!=expected.pid||receipt->session.created!=expected.birth||
       ymcc::sleepsteam::pathKey(W2U(receipt->session.root))!=ymcc::sleepsteam::pathKey(W2U(expected.root)))
        return refuse(Reason::IdentityUnavailable);
    view->steam.present=true;view->steam.rootKnown=true;view->steam.windowsSessionKnown=true;
    view->steam.pid=receipt->session.pid;view->steam.birth=receipt->session.created;
    view->steam.root=receipt->session.root;view->steam.windowsSession=receipt->windowsSession;
    view->steam.processEpoch=receipt->processEpoch;view->steam.accountEpoch=receipt->accountEpoch;
    // 1: preserve original cumulative active-time admission before pinning.
    if(!allowed())return refuse(Reason::ContextChanged);
    struct HeldSteam {HANDLE value=nullptr;~HeldSteam(){if(value)CloseHandle(value);}}
        held{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE,FALSE,expected.pid)};
    DWORD windowsSession=0;wchar_t image[32768]{};DWORD imageSize=32768;
    if(!held.value||WaitForSingleObject(held.value,0)!=WAIT_TIMEOUT||
       nativeProcessCreatedFromHandle(held.value)!=expected.birth||
       !QueryFullProcessImageNameW(held.value,0,image,&imageSize)||
       ymcc::sleepsteam::pathKey(W2U(std::wstring(image,imageSize)))!=
           ymcc::sleepsteam::pathKey(W2U(view->steam.root+L"\\steam.exe"))||
       !ProcessIdToSessionId(expected.pid,&windowsSession)||windowsSession!=view->steam.windowsSession)
        return refuse(Reason::IdentityUnavailable);
    const auto current=[&](){
        const auto now=g_steamSettingsObserver.identitySnapshot();
        return now&&now->presence==1&&now->rootReadError==ERROR_SUCCESS&&now->windowsSessionKnown&&
            now->session.pid==view->steam.pid&&now->session.created==view->steam.birth&&
            now->session.root==view->steam.root&&now->processEpoch==view->steam.processEpoch&&
            now->windowsSession==view->steam.windowsSession&&WaitForSingleObject(held.value,0)==WAIT_TIMEOUT&&
            nativeProcessCreatedFromHandle(held.value)==view->steam.birth;
    };
    // 2: held process and immutable source publication immediately before read.
    if(!current()||!allowed())return refuse(Reason::ContextChanged);
    const auto revision=SleepOnlyFreshPort::nextReceipt();
    if(!revision)return refuse(Reason::SequenceExhausted);
    view->observation.sourceRevision=revision;view->observation.readAttempted=true;
    try {
        auto tail=SleepRecoveryApi::readTail(view->steam.root+
            (kind==SteamLogKind::GameProcess?L"\\logs\\gameprocess_log.txt":L"\\logs\\console_log.txt"),
            static_cast<DWORD>(ymcc::sleepsteam::trackerMaximumBytes));
        std::shared_ptr<const std::string> bytes;
        if(tail.bytes.size()<=ymcc::sleepsteam::trackerMaximumBytes)
            bytes=std::make_shared<const std::string>(std::move(tail.bytes));
        view->observation=SleepOnlyFreshPort::observation(tail.meta,std::move(bytes));
        view->observation.sourceRevision=revision;
    } catch(...) {return refuse(Reason::ReadException);}
    const bool metadataComplete=view->observation.metadataComplete;
    view->observation.metadataComplete=false;
    // 3: final held/current/admit check before any parsed fact or diagnostic view.
    if(!current()||!allowed())return refuse(Reason::ContextChanged);
    view->observation.metadataComplete=metadataComplete;
    const auto& observed=view->observation;
    view->complete=observed.readAttempted&&observed.readReason==Reason::None&&metadataComplete;
    view->diagnosticOnly=kind==SteamLogKind::GameProcess&&policy==SteamLogReadPolicy::TruncatedDiagnostic&&
        observed.readAttempted&&observed.readReason==Reason::None&&observed.availableKnown&&observed.available&&
        observed.truncatedKnown&&observed.truncated&&observed.bytes;
    if(kind==SteamLogKind::GameProcess&&policy!=SteamLogReadPolicy::Raw&&(view->complete||view->diagnosticOnly)){
        std::istringstream input(*observed.bytes);std::string line;
        if(view->diagnosticOnly)std::getline(input,line); // drop only the first residual line
        while(std::getline(input,line))view->lines.push_back(line);
        view->runningInventory=ymcc::sleepsteam::trackedProcessInventory(view->lines,ymcc::sleepsteam::TrackingScope::RunningListAndProcess);
        view->lifetimeInventory=ymcc::sleepsteam::trackedProcessInventory(view->lines,ymcc::sleepsteam::TrackingScope::ProcessLifetime);
    }
    return view;
}
'''
fresh_source_port=r'''
// PREPARED ONLY: not compiled, executed or imported into the mainline.
// C++ assembly insertion: after sleep_steam_recovery.h / steam_game_link_state.h,
// immediately BEFORE `namespace DenseTrackerRuntimeSeam {`, at global scope.
// Requires the real DTO header's forthcoming TrackerFreshObservation definition.
// This is the deterministic SleepOnly facade PORT, not another product producer.
#include "steam_game_tracker_observation.h"
#include "steam_game_group_lease.h"
#include "steam_game_tracker_completion.h"
#include <limits>
#include <memory>
#include <sstream>
#include <utility>
struct NativeSteamTrackerFreshCompletion {
    bool freshSourceBusy=false;
    ymcc::steamgamefacts::TrackerCompletionWitness witness;
};
namespace SleepOnlyFreshPort {
using namespace ymcc::steamgamefacts;

// Diagnostic receipt serials only. No FactKey, process proof, owner version,
// file identity, cache freshness or action authority is minted here.
static std::uint64_t nextReceipt() {
    static std::uint64_t serial = 0;
    if (serial == (std::numeric_limits<std::uint64_t>::max)()) return 0;
    return ++serial;
}

// Convert only fields actually emitted by the ORIGINAL readTail. In particular,
// missing byte counts/errors remain unknown; absent errors are not invented.
// No clock reads: GetTickCount64 is an injected budget clock in this fixture.
static TrackerSourceObservation observation(const json& meta,
    std::shared_ptr<const std::string> bytes = {}) {
    TrackerSourceObservation out;
    out.readAttempted = true;
    out.bytes = std::move(bytes);
    const auto field = [&](const char* name) -> const json* {
        if (!meta.is_object()) return nullptr;
        const auto found = meta.find(name);
        return found == meta.end() ? nullptr : &*found;
    };
    const auto boolean = [&](const char* name, bool& known) {
        const auto* value = field(name);
        known = value && value->is_boolean();
        return known ? value->get<bool>() : false;
    };
    const auto number = [&](const char* name, bool& known) -> std::uint64_t {
        const auto* value = field(name);
        known = false;
        if (!value || !value->is_number_integer()) return 0;
        if (value->is_number_unsigned()) {
            known = true;
            return value->get<std::uint64_t>();
        }
        const auto result = value->get<std::int64_t>();
        if (result < 0) return 0;
        known = true;
        return static_cast<std::uint64_t>(result);
    };
    out.available = boolean("available", out.availableKnown);
    out.truncated = boolean("truncated", out.truncatedKnown);
    out.originalBytes = number("originalBytes", out.originalBytesKnown);
    out.copiedBytes = number("copiedBytes", out.copiedBytesKnown);
    out.limitBytes = number("limitBytes", out.limitBytesKnown);
    const auto error = number("win32Error", out.win32ErrorKnown);
    if (error > (std::numeric_limits<std::uint32_t>::max)())
        out.win32ErrorKnown = false;
    if (out.win32ErrorKnown) out.win32Error = static_cast<std::uint32_t>(error);
    // readNativePrimary exposes the original copied-byte count, not console
    // contents. Never perform a second console read to manufacture bytes.
    out.returnedBytes = out.bytes ? out.bytes->size() :
        (out.copiedBytesKnown ? out.copiedBytes : 0);
    using Reason = TrackerSourceObservation::ReadReason;
    const auto* reason = field("reason");
    if (!reason && out.availableKnown && out.available) out.readReason = Reason::None;
    else if (reason && reason->is_string()) {
        const auto& text = reason->get_ref<const std::string&>();
        if (text == "missing-or-not-regular-file") out.readReason = Reason::MissingOrNotRegular;
        else if (text == "read-denied") out.readReason = Reason::ReadDenied;
        else if (text == "size-unavailable") out.readReason = Reason::SizeUnavailable;
        else if (text == "read-failed") out.readReason = Reason::ReadFailed;
    }
    out.metadataComplete = out.bytes && out.availableKnown && out.available &&
        out.truncatedKnown && !out.truncated && out.originalBytesKnown &&
        out.copiedBytesKnown && out.limitBytesKnown &&
        out.limitBytes == ymcc::sleepsteam::trackerMaximumBytes &&
        out.originalBytes == out.copiedBytes && out.copiedBytes == out.returnedBytes &&
        out.returnedBytes <= out.limitBytes;
    return out;
}

static std::shared_ptr<const TrackerSnapshot> receipt(
    const TrackerSourceObservation& source, std::uint64_t serial,
    std::shared_ptr<const TrackerParsedSource> parsed = {}) {
    TrackerCacheProvenance provenance;
    provenance.sourceReadThisFlight = source.readAttempted;
    provenance.observationSequence = serial;
    provenance.source = "sleep-only-fixture-receipt-no-game-key";
    // Empty key, currentSource=false, processValidated=false, no historical
    // binding status and no top-level certified game identity. Only parsedSource
    // holds the original parser's log observations for this fixture consumer.
    return std::make_shared<const TrackerSnapshot>(TrackerStatus::NoExecutionToken,
        TrackerKey{}, source, provenance, false, 0, 0, false, 0,
        std::string{}, std::string{}, std::string{}, std::move(parsed));
}
} // namespace SleepOnlyFreshPort

static ymcc::steamgamefacts::TrackerFreshObservation nativeSteamGameTrackerReadFresh(
    const SleepSteamRecovery::Session& client, const SleepSteamRecovery::Game& game,
    ymcc::steamgamefacts::TrackerLogScope requestedScope,json* diagnostic=nullptr,
    ymcc::steamgamefacts::TrackerGroupCapturePolicy groupPolicy=ymcc::steamgamefacts::TrackerGroupCapturePolicy::None,
    const ymcc::steamgamefacts::TrackerOwnerCurrent& requestCurrent={},NativeSteamTrackerFreshCompletion* completion=nullptr) {
    if(completion)*completion={}; // No fabricated completion witness or handoff.
    const auto requestAllowed=[&]()noexcept{try{return !requestCurrent||requestCurrent();}catch(...){return false;}};
    if(!requestAllowed()){
        if(diagnostic)*diagnostic={{"stage","sleep-only-controlled-port"},{"reason","retired-request"}};
        return {};
    }
    // Capture is optional for a direct primary match. Keep the base source
    // observation, but never issue a group lease from this fixture port.
    if(diagnostic)*diagnostic={{"stage","sleep-only-controlled-port"},{"groupCaptureRequested",groupPolicy==ymcc::steamgamefacts::TrackerGroupCapturePolicy::Capture},{"groupCaptureModeled",false}};
    using namespace ymcc::steamgamefacts;
    using ymcc::sleepsteam::TrackingScope;
    TrackerFreshObservation result;
    TrackingScope scope;
    if (requestedScope == TrackerLogScope::ProcessLifetime) scope = TrackingScope::ProcessLifetime;
    else if (requestedScope == TrackerLogScope::RunningListAndProcess) scope = TrackingScope::RunningListAndProcess;
    else return result;

    const auto revision = SleepOnlyFreshPort::nextReceipt();
    if (!revision) return result;
    auto tail = SleepRecoveryApi::readTail(client.root + L"\\logs\\gameprocess_log.txt");
    const auto source = SleepOnlyFreshPort::observation(tail.meta,
        std::make_shared<const std::string>(std::move(tail.bytes)));
    result.tracker = SleepOnlyFreshPort::receipt(source, revision);
    // EXACT original early refusal: no parser/native-primary read after a
    // missing or truncated tracker. metadataComplete is diagnostic, not a new gate.
    if (!ymcc::sleepsteam::flag(tail.meta, "available") ||
        ymcc::sleepsteam::flag(tail.meta, "truncated")) return result;

    std::vector<std::string> lines;
    std::string line;
    std::istringstream input(*source.bytes);
    while (std::getline(input, line)) lines.push_back(line);
    auto parsed = std::make_shared<TrackerParsedSource>();
    parsed->sourceRevision = revision;
    parsed->processLifetime.inventory.scope = parsed->processLifetime.binding.scope = TrackerLogScope::ProcessLifetime;
    parsed->runningList.inventory.scope = parsed->runningList.binding.scope = TrackerLogScope::RunningListAndProcess;
    auto& projected = requestedScope == TrackerLogScope::ProcessLifetime ?
        parsed->processLifetime : parsed->runningList;
    projected.inventory.sourceRevision = projected.binding.sourceRevision = revision;
    const auto inventory = ymcc::sleepsteam::trackedProcessInventory(lines, scope);
    projected.inventory.complete = inventory.complete;
    projected.inventory.reason = inventory.reason;
    for (const auto& member : inventory.rows)
        projected.inventory.members.push_back({member.appid, member.pid});
    if (!inventory.complete) {
        result.tracker = SleepOnlyFreshPort::receipt(source, revision, parsed);
        return result;
    }

    const auto binding = ymcc::sleepsteam::track(lines, game.pid, W2U(game.path),
        SleepSteamRecovery::localSecond(game.created > 20000000ULL ? game.created - 20000000ULL : 0),
        SleepSteamRecovery::localSecond(game.created <= (std::numeric_limits<ULONGLONG>::max)() - 30000000ULL ?
            game.created + 30000000ULL : game.created), scope);
    projected.binding.status = binding.status;
    projected.binding.at = binding.at;
    projected.binding.appid = binding.appid;
    projected.binding.sourceLine = binding.line;
    projected.binding.exactPath = binding.exactPath;
    // Preserve old tracking()'s exact-row raw GameID extraction, including short
    // and signed AppIDs. Never synthesize a decimal GameID from an AppID.
    if (binding.status == "tracked" && binding.line && binding.line <= lines.size()) {
        const auto& row = lines[binding.line - 1];
        const auto begin = row.find("AppID ");
        if (begin != std::string::npos) {
            const auto end = row.find(' ', begin + 6);
            if (end != std::string::npos) {
                const auto raw = row.substr(begin + 6, end - begin - 6);
                std::uint32_t canonical = 0;
                if (ymcc::sleepsteam::appId(raw, canonical) && canonical == binding.appid) {
                    projected.binding.gameIdRaw = raw;
                    std::uint64_t full = 0;
                    // DTO metadata only: the same exact GameID shape, without
                    // loading ProcessOwner/ProcessLease or minting a FactKey.
                    if (ymcc::sleepsteam::unsignedDecimal(raw, full) &&
                        ((canonical <= 0xffffffU && full == canonical) ||
                         ((full >> 32) == canonical && (full & 0xffffffffULL) == 0x02000000ULL))) {
                        projected.binding.fullGameId = full;
                        projected.binding.fullGameIdKnown = true;
                    }
                }
            }
        }
    }
    result.tracker = SleepOnlyFreshPort::receipt(source, revision, parsed);
    // Only the requested scope is populated. The other inventory remains
    // incomplete, binding unknown and revision zero; it is not a cached result.
    const auto consoleRevision = SleepOnlyFreshPort::nextReceipt();
    if (!consoleRevision) return result;
    result.absoluteBoundary = sgNowFileTime();
    const auto primary = SleepSteamRecovery::readNativePrimary(client, result.absoluteBoundary);
    result.consoleRevision = consoleRevision;
    result.consoleObservation = SleepOnlyFreshPort::observation(primary.log);
    result.nativePrimary = std::make_shared<const ymcc::sleepsteam::NativePrimaryProcessInventory>(primary.inventory);
    // Same old meaning: complete tracker read+inventory, even for a removed or
    // unknown binding. Console failure/truncation remains in the ACTUAL primary
    // inventory for the unchanged nativePrimaryJoin; it is never upgraded here.
    result.complete = true;
    return result;
}

'''
cpp=r'''
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <tlhelp32.h>
#include <psapi.h>
#include <cassert>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <mutex>
#include <atomic>
#include <functional>
#include <set>
#include <condition_variable>
#include <deque>
#include <memory>
#include <iostream>
#include "json.hpp"
#include "steam_native_return_evidence.h"
#include "steam_request_policy.h"
#include "steam_session_observer.h"
#include "steam_command_coordinator.h"
#include "steam_failure_diagnostics.h"
#pragma comment(lib,"shell32.lib")
#include "sleep_recovery_diagnostics.h"
#include "sleep_steam_tracking.h"
#include "monitor_identity.h"
#include "game_rule_literal.h"
#include "sleep_steam_preferences.h"
using json=nlohmann::json;namespace fspath=std::filesystem;
std::wstring SG_DIR,SG_SLEEP_LEASE_DIR,steamRoot;
#ifdef YMCC_STEAM_ONLY_TEMP_CASES
// Only the default owned simulator scratch build enters this branch.
struct TemporarySteamCase {
    fspath::path parent,leaf;
    HANDLE held=INVALID_HANDLE_VALUE;
    unsigned retired=0;
    static void require(bool ok){if(!ok)throw std::runtime_error("unsafe Steam-only scratch");}
    void start(const std::wstring& root,int index){
        const auto absolute=fspath::canonical(root);
        require(absolute==fspath::absolute(root) && absolute.parent_path()==fspath::current_path() &&
                absolute.filename().wstring().starts_with(L"owned-SleepSteamOnly-20261011-fixture-") &&
                absolute.parent_path().filename().wstring().starts_with(L"hwinfo-native-scratch-"));
        if(held!=INVALID_HANDLE_VALUE){
            require(parent==absolute && leaf==absolute/(L"case-"+std::to_wstring(index-1)));
            std::vector<fspath::path> children;
            for(const auto& entry:fspath::recursive_directory_iterator(leaf)){
                const auto attrs=GetFileAttributesW(entry.path().c_str());
                require(attrs!=INVALID_FILE_ATTRIBUTES && !(attrs&FILE_ATTRIBUTE_REPARSE_POINT));
                require(children.size()<256 && (entry.is_directory() ||
                    (entry.is_regular_file() && fspath::hard_link_count(entry.path())==1)));
                children.push_back(entry.path());
            }
            for(auto it=children.rbegin();it!=children.rend();++it)require(fspath::remove(*it));
            CloseHandle(held);held=INVALID_HANDLE_VALUE;
            require(fspath::remove(leaf));++retired;
        }
        parent=absolute;
        leaf=parent/(L"case-"+std::to_wstring(index));
        require(fspath::create_directory(leaf));
        held=CreateFileW(leaf.c_str(),FILE_READ_ATTRIBUTES,FILE_SHARE_READ|FILE_SHARE_WRITE,nullptr,
                         OPEN_EXISTING,FILE_FLAG_BACKUP_SEMANTICS|FILE_FLAG_OPEN_REPARSE_POINT,nullptr);
        require(held!=INVALID_HANDLE_VALUE);
        BY_HANDLE_FILE_INFORMATION info{};
        require(GetFileInformationByHandle(held,&info) && (info.dwFileAttributes&FILE_ATTRIBUTE_DIRECTORY)
                && !(info.dwFileAttributes&FILE_ATTRIBUTE_REPARSE_POINT));
    }
    ~TemporarySteamCase(){if(held!=INVALID_HANDLE_VALUE)CloseHandle(held);}
};
static TemporarySteamCase temporarySteamCase;
#endif
std::atomic<ULONGLONG> g_sleepRecoveryAutoConfigEpoch{1};
std::atomic<bool> g_sleepRecoveryAutoEnabled{false},g_sleepRecoveryAutoPending{false},g_exitRequested{false};
enum class PowerLifecycle{Ready,Suspending,Suspended,Resuming};
std::atomic<PowerLifecycle> g_powerLifecycle{PowerLifecycle::Ready};
ULONGLONG generation=7,tick=0;bool retry=false,writes=true,modernStandby=false;
bool modernStandbyKnown=true;
std::optional<bool> sgModernStandbyRepairCapability(){
 if(!modernStandbyKnown)return std::nullopt;
 return modernStandby;
}
bool sgModernStandbyRepairSupported(){return sgModernStandbyRepairCapability().value_or(false);}
ULONGLONG fileTimeBase=134362144573220276ULL;
ULONGLONG sgNowFileTime(){return fileTimeBase+tick*10000;}
std::condition_variable g_sgWorkCv;
unsigned workNotifications=0;
void sgNotifyWork(){++workNotifications;g_sgWorkCv.notify_one();}
unsigned long long currentPowerGeneration(){return generation;}
#include "sleep_power_dispatch.h"
static ymcc::sleeppower::Dispatch g_sleepPowerDispatch;
// Feed the fixture generation into the production classification reader.
static struct FixturePowerGeneration {
 ULONGLONG load(std::memory_order) const noexcept {return currentPowerGeneration();}
} g_powerGeneration;
__SHARED_WAKE_CLASSIFICATION__
// Capture-only clock ports: elapsed boot time includes injected suspend, while
// unbiased time excludes it. Other original cases keep both clocks advancing.
std::function<void(unsigned)> fixtureCaptureTickHook;
unsigned fixtureCaptureTickReads=0;
ULONGLONG fixtureCaptureSleep100ns=0,fixtureCaptureExtra100ns=0;
bool fixtureCaptureClockAvailable=true;
ULONGLONG fakeTick(){if(fixtureCaptureTickHook)fixtureCaptureTickHook(++fixtureCaptureTickReads);return tick;}
BOOL fakeCaptureUnbiasedTime(PULONGLONG value){if(!fixtureCaptureClockAvailable)return FALSE;*value=tick*10000-fixtureCaptureSleep100ns+fixtureCaptureExtra100ns;return TRUE;}
#define QueryUnbiasedInterruptTime fakeCaptureUnbiasedTime
#define GetTickCount64 fakeTick
bool sgSleepRetryActive(){return retry;}
bool hardwareWriteAllowed(){return writes&&g_powerLifecycle==PowerLifecycle::Ready;}
bool sleepRecoveryAutoAllows(ULONGLONG gen,ULONGLONG epoch){return g_sleepRecoveryAutoEnabled&&gen==generation&&epoch==g_sleepRecoveryAutoConfigEpoch&&!g_exitRequested;}
bool sleepSteamRecoveryAllows(ULONGLONG gen,ULONGLONG epoch){return sleepRecoveryAutoAllows(gen,epoch);}
std::string W2U(const std::wstring& s){int n=WideCharToMultiByte(CP_UTF8,0,s.data(),(int)s.size(),nullptr,0,nullptr,nullptr);std::string v(n,0);if(n)WideCharToMultiByte(CP_UTF8,0,s.data(),(int)s.size(),v.data(),n,nullptr,nullptr);return v;}
std::wstring U2W(const std::string& s){int n=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s.data(),(int)s.size(),nullptr,0);std::wstring v(n,0);if(n)MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s.data(),(int)s.size(),v.data(),n);return v;}
std::wstring sgBaseName(const std::wstring& s){return nativeIdentityNormalizeName(s);}
double sgNowEpoch(){return tick/1000.0;}
bool sgEnsureMarkerDir(const std::wstring& dir){std::error_code e;fspath::create_directories(dir,e);return !e;}
// One controlled synchronous port used only by the finish-evidence helper.
std::function<void()> fixtureFinishEvidenceWriteHook;
bool fixtureFinishEvidenceWriteFailure=false;
bool sgWriteFileAtomicFlags(const std::wstring& file,const std::string& text,bool,
                           const std::function<void()>& prepare,const std::function<bool()>& current){
 if(current&&!current())return false;
 if(prepare)prepare();
 if(fixtureFinishEvidenceWriteHook&&file==SG_DIR+L"\\wake-recovery-last.json"){
  auto once=std::move(fixtureFinishEvidenceWriteHook);fixtureFinishEvidenceWriteHook={};once();
  if(fixtureFinishEvidenceWriteFailure)return false;
 }
 if(current&&!current())return false;
 std::ofstream f{fspath::path(file),std::ios::binary};f<<text;return bool(f);
}
bool sgWriteFileAtomic(const std::wstring& file,const std::string& text){return sgWriteFileAtomicFlags(file,text,true,{},{});}
std::string readFile(const std::wstring& file){std::ifstream f{fspath::path(file),std::ios::binary};return {std::istreambuf_iterator<char>(f),{}};}
std::vector<std::pair<std::string,json>> facts,events;
std::string fixtureFailNextFact;
void sgRecordFact(const char* name,json data=json::object()){
 if(fixtureFailNextFact==name){fixtureFailNextFact.clear();throw std::runtime_error("fixture-fact-write-failed");}
 facts.push_back({name,data});
}
void ipc_emit(const std::string& name,json data){events.push_back({name,data});}
namespace SleepRecoveryApi {
__TAIL__
}
struct SgSleepTarget {DWORD pid=0;ULONGLONG processCreated=0;bool markerOwned=false;};
SgSleepTarget owner;
struct NativeDetectedGame {DWORD pid=12932;ULONGLONG processCreated=134361596976806475ULL;std::wstring path=L"E:\\GAME\\TMNT.exe";std::wstring name,whitelistRule;SIZE_T workingSet=0;bool whitelisted=false,customConfigured=false;};
NativeDetectedGame selected;
enum class NativeGameDiscoveryState { Complete, Pending, Unavailable };
__VALVE_SNAPSHOT__
NativeGameValveSnapshot g_gameValveTarget;std::mutex g_gameValveMx;
std::function<void()> onValveRead;
unsigned fixtureValveReadCalls=0,fixtureWindowsQueries=0;
std::map<DWORD,NativeDetectedGame> captureProcesses;std::set<DWORD> captureWindowPids;
std::set<DWORD> captureForeignSessionPids,captureIdentityUnavailablePids;std::vector<std::wstring> captureExcludes,captureWhitelist;
std::function<void()> onCaptureRulesSnapshot;
std::function<void(DWORD)> onCaptureWindow,onOnePidMemory;bool captureSessionQueryFails=false;
std::vector<std::wstring> captureConfigured;std::map<DWORD,SIZE_T> captureWorkingSets;
std::set<DWORD> captureVmReadDeniedPids,captureImageFailsPids,captureMemoryFailsPids,capturePinDeniedPids;
std::mutex g_gameRulesMx;std::atomic<unsigned long long> g_gameRulesEpoch{1};
#include "game_original_rules_lease.h"
static std::shared_ptr<const NativeGameRulesSnapshot> g_gameRulesSnapshot;
void nativeRefreshGameRulesEpochFromDiskLocked(){
 if(onCaptureRulesSnapshot)onCaptureRulesSnapshot();
 g_gameRulesSnapshot=std::make_shared<const NativeGameRulesSnapshot>(NativeGameRulesSnapshot{captureExcludes,captureWhitelist,captureConfigured,{},true});
}
std::vector<std::wstring> nativeConfiguredGameExes(){return captureConfigured;}
bool nativeIsConfiguredGameExe(const std::wstring& name,const std::vector<std::wstring>& configured){return std::find(configured.begin(),configured.end(),name)!=configured.end();}
std::wstring sgMatchingGameWhitelistRule(const std::wstring& name,const std::vector<std::wstring>& list){return std::find(list.begin(),list.end(),name)==list.end()?L"":name;}
bool tickCostEnabled(){return false;}
std::atomic<unsigned long long> g_gameValveOnePidChecks{0},g_gameValveDetailQueries{0},g_gameValveIdentityRejects{0},g_gameValveIdentityUnverified{0};
NativeNameIdentity nativeNameIdentityVerdict(const std::wstring& name,const std::wstring& path){return nativeNameIdentityVerdictNormalized(name,sgBaseName(path));}
__WS_CONSTANTS__
std::vector<std::wstring> sgExcludes(){return captureExcludes;}
std::vector<std::wstring> sgGameWhitelist(){return captureWhitelist;}
__RULE_MATCHERS__
bool nativeMonitorExcluded(const std::wstring& name){return name==L"redengineerrorreporter"||name==L"steamwebhelper";}
BOOL fakeSessionId(DWORD pid,DWORD* out){++fixtureWindowsQueries;if(captureSessionQueryFails)return FALSE;*out=captureForeignSessionPids.count(pid)?2:1;return TRUE;}

bool gameExists=true,valveAvailable=true,accessDenied=false;
DWORD steamAccount=42,steamPid=4000,registrySteamPid=0,registryAccountOverride=0;ULONGLONG steamCreated=134361500000000000ULL;
int sessionDiscoveryCalls=0;bool sessionReadMalformed=false;
bool steamProcessAvailable=true,observerAvailable=true,registryAccountUnavailable=false,observerWrongRoot=false,observerWrongBirth=false;std::string steamReadFailure;
using SteamObservedSession=ymcc::steamsession::Session;
std::function<void(unsigned)> onObserverReceiptRead;unsigned observerReceiptReads=0;
bool observerReceiptFrozen=false,observerRootUnreadable=false;
unsigned privateSessionRegistryReads=0;
struct MockSteamObserver{
 using IdentitySnapshot=ymcc::steamsession::IdentitySnapshot;
 mutable ymcc::steamsession::Observer publisher;
 operator ymcc::steamsession::Observer&(){return publisher;}
 mutable std::shared_ptr<const ymcc::steamsession::IdentitySnapshot> cached;
 unsigned refreshes=0;
 SteamObservedSession sessionSnapshot(){const auto r=identitySnapshot();return r?r->session:SteamObservedSession{};}
 std::shared_ptr<const ymcc::steamsession::IdentitySnapshot> identitySnapshot() const{
  using Receipt=ymcc::steamsession::IdentitySnapshot;
  if(onObserverReceiptRead)onObserverReceiptRead(++observerReceiptReads);
  if(observerReceiptFrozen&&cached)return cached;
  if(!observerAvailable){if(cached)ymcc::steamsession::IdentityPublicationFixture::publish(publisher,{});cached.reset();return std::shared_ptr<const Receipt>{};}
  Receipt next;next.session={observerWrongRoot?steamRoot+L"-other":steamRoot,steamPid,registryAccountOverride?registryAccountOverride:steamAccount,steamCreated+(observerWrongBirth?1:0)};
  next.presence=steamProcessAvailable?1:-1;next.registeredPid=registrySteamPid?registrySteamPid:steamPid;
  next.rootReadError=observerRootUnreadable?ERROR_ACCESS_DENIED:ERROR_SUCCESS;next.registeredPidReadError=ERROR_SUCCESS;next.accountReadError=registryAccountUnavailable?ERROR_ACCESS_DENIED:ERROR_SUCCESS;
  // Original mock publisher Windows-session facts, without new OS/clock queries.
  next.windowsSessionKnown=steamProcessAvailable&&!captureSessionQueryFails;
  next.windowsSession=next.windowsSessionKnown?(captureForeignSessionPids.count(steamPid)?2:1):0;
  next.windowsSessionError=next.windowsSessionKnown?ERROR_SUCCESS:ERROR_NOT_READY;
  const bool same=cached&&cached->session.root==next.session.root&&cached->session.pid==next.session.pid&&cached->session.created==next.session.created&&cached->presence==next.presence&&cached->windowsSessionKnown==next.windowsSessionKnown&&cached->windowsSession==next.windowsSession;
  const bool accountSame=cached&&cached->session.account==next.session.account&&cached->accountReadError==next.accountReadError&&cached->registeredPid==next.registeredPid;
  if(same&&accountSame&&cached->rootReadError==next.rootReadError)return cached;
  ymcc::steamsession::IdentityPublicationFixture::publish(publisher,next);
  cached=publisher.identitySnapshot();return cached;
 }
__SAME_IDENTITY_EPOCH__
 struct FixtureSourceRead {
  const MockSteamObserver* owner;std::shared_ptr<const IdentitySnapshot> expected;
  explicit operator bool()const noexcept{return bool(expected);}
  const FixtureSourceRead& view()const noexcept{return *this;}
  bool current()const{return owner->sameIdentityEpoch(expected);}
 };
 FixtureSourceRead sourceRead()const{return {this,identitySnapshot()};}
 bool requestIdentityRefresh(){++refreshes;return true;}
};
MockSteamObserver g_steamSettingsObserver;
DWORD extraForegroundPid=0;ULONGLONG extraForegroundCreated=134361500000000111ULL;
std::wstring extraForegroundPath;bool extraForegroundAvailable=true;

bool sgReadSleepTarget(SgSleepTarget& t){t=owner;return bool(owner.pid);}
bool nativeValveReadCurrentTarget(NativeDetectedGame* t){++fixtureValveReadCalls;if(onValveRead)onValveRead();*t=selected;return valveAvailable&&selected.pid;}
#include "game_application_catalog.h"
__VALVE_SELECTION__
bool focusQueryProcessIdentity(DWORD pid,std::wstring* path,ULONGLONG* created){++fixtureWindowsQueries;if(captureIdentityUnavailablePids.count(pid))return false;if(captureProcesses.count(pid)){const auto& g=captureProcesses.at(pid);if(path)*path=g.path;if(created)*created=g.processCreated;return true;}if(extraForegroundPid&&pid==extraForegroundPid){if(!extraForegroundAvailable)return false;if(path)*path=extraForegroundPath;if(created)*created=extraForegroundCreated;return true;}if(pid==steamPid&&steamProcessAvailable){if(created)*created=steamCreated;if(path)*path=steamRoot+L"\\steam.exe";return true;}if(!gameExists||accessDenied||pid!=selected.pid)return false;if(path)*path=selected.path;if(created)*created=selected.processCreated;return true;}
HANDLE fakeOpen(DWORD access,BOOL,DWORD pid){++fixtureWindowsQueries;if((access&PROCESS_VM_READ)&&captureVmReadDeniedPids.count(pid))return nullptr;if(captureProcesses.count(pid))return reinterpret_cast<HANDLE>(static_cast<uintptr_t>(pid));if(pid==steamPid&&steamProcessAvailable)return reinterpret_cast<HANDLE>(static_cast<uintptr_t>(pid));return gameExists&&!accessDenied&&pid==selected.pid?reinterpret_cast<HANDLE>(static_cast<uintptr_t>(pid)):nullptr;}
HANDLE fixturePinOpen(DWORD access,BOOL inherit,DWORD pid){
 if((access&SYNCHRONIZE)&&capturePinDeniedPids.count(pid)){SetLastError(ERROR_ACCESS_DENIED);return nullptr;}
 return fakeOpen(access,inherit,pid);
}
static void fixtureUnpinnablePreferred(DWORD pid,ULONGLONG birth,const wchar_t* path){
 selected={pid,birth,path};capturePinDeniedPids.insert(pid);
}
BOOL fakeImagePath(HANDLE h,DWORD,wchar_t* image,DWORD* length){const auto pid=static_cast<DWORD>(reinterpret_cast<uintptr_t>(h));if(captureImageFailsPids.count(pid))return FALSE;std::wstring path;ULONGLONG birth=0;if(!focusQueryProcessIdentity(pid,&path,&birth)||path.size()>=*length)return FALSE;std::copy(path.begin(),path.end(),image);*length=static_cast<DWORD>(path.size());return TRUE;}
BOOL fakeMemory(HANDLE h,PROCESS_MEMORY_COUNTERS* memory,DWORD){const auto pid=static_cast<DWORD>(reinterpret_cast<uintptr_t>(h));if(onOnePidMemory)onOnePidMemory(pid);if(captureMemoryFailsPids.count(pid))return FALSE;memory->WorkingSetSize=captureWorkingSets.count(pid)?captureWorkingSets.at(pid):1024ULL*1024*1024;return TRUE;}

ULONGLONG nativeProcessCreatedFromHandle(HANDLE h){const auto pid=static_cast<DWORD>(reinterpret_cast<uintptr_t>(h));if(captureProcesses.count(pid))return captureProcesses.at(pid).processCreated;return reinterpret_cast<uintptr_t>(h)==steamPid?steamCreated:selected.processCreated;}
DWORD fakeWait(HANDLE h,DWORD){if(captureProcesses.count(static_cast<DWORD>(reinterpret_cast<uintptr_t>(h))))return WAIT_TIMEOUT;return reinterpret_cast<uintptr_t>(h)==steamPid?(steamProcessAvailable?WAIT_TIMEOUT:WAIT_OBJECT_0):(gameExists?WAIT_TIMEOUT:WAIT_OBJECT_0);}
BOOL fakeClose(HANDLE){return true;}
DWORD fakeProcessId(HANDLE h){return static_cast<DWORD>(reinterpret_cast<uintptr_t>(h));}
BOOL fakeProcessTimes(HANDLE h,FILETIME* created,FILETIME* exited,FILETIME* kernel,FILETIME* user){
 ULARGE_INTEGER birth{};birth.QuadPart=nativeProcessCreatedFromHandle(h);*created={birth.LowPart,birth.HighPart};
 *exited={};*kernel={};*user={};return birth.QuadPart!=0;
}
bool steamAvailable=true,running=false;int localStatus=4,steamReads=0,scopeCalls=0,inputCalls=0;std::string steamOverviewGameid="10307630032478011392";
bool inputContextAvailable=false,gamePaused=false,controllersObserved=true,raiseFocusesOriginal=true,deferForeground=false;DWORD steamFocusedApp=413080,foregroundPid=0,steamOverlayApp=0;unsigned foregroundWaitCalls=0;std::function<void()> onForegroundWait;
void fakeSleep(DWORD ms){tick+=ms;++foregroundWaitCalls;if(onForegroundWait)onForegroundWait();}
bool poolSubmit(std::function<void()> job);
bool focusPidIsManuallyPaused(DWORD){return gamePaused;}
std::vector<std::wstring> probeModules={L"gameoverlayrenderer64.dll",L"xinput1_3.dll"};size_t moduleIndex=0;bool moduleQueryFails=false;
HANDLE fakeModuleSnapshot(DWORD,DWORD){return moduleQueryFails?INVALID_HANDLE_VALUE:reinterpret_cast<HANDLE>(uintptr_t{200});}
BOOL fakeModuleFirst(HANDLE,MODULEENTRY32W* m){moduleIndex=0;if(probeModules.empty()){SetLastError(ERROR_NO_MORE_FILES);return false;}wcsncpy_s(m->szModule,probeModules[0].c_str(),_TRUNCATE);wcsncpy_s(m->szExePath,(steamRoot+L"\\"+probeModules[0]).c_str(),_TRUNCATE);return true;}
BOOL fakeModuleNext(HANDLE,MODULEENTRY32W* m){if(++moduleIndex>=probeModules.size()){SetLastError(ERROR_NO_MORE_FILES);return false;}wcsncpy_s(m->szModule,probeModules[moduleIndex].c_str(),_TRUNCATE);wcsncpy_s(m->szExePath,(steamRoot+L"\\"+probeModules[moduleIndex]).c_str(),_TRUNCATE);return true;}
BOOL fakeProcessToken(HANDLE,DWORD,HANDLE* out){*out=nullptr;SetLastError(ERROR_ACCESS_DENIED);return false;}
HWND fakeForeground(){return reinterpret_cast<HWND>(uintptr_t{100});}
bool pidWindowExists=false,pidWindowResponsive=true,pidApiAccepted=true,pidActivationFocusesOriginal=true,pidWindowMismatch=false,inputInteractiveIdle=true;
unsigned pidFindCalls=0,pidProbeCalls=0,pidActivateCalls=0;std::function<void()> onPidProbe,onPidActivation;
DWORD fakeWindowPid(HWND window,DWORD* out){if(reinterpret_cast<uintptr_t>(window)>=1000){if(out)*out=static_cast<DWORD>(reinterpret_cast<uintptr_t>(window)-1000);return 1;}if(out)*out=reinterpret_cast<uintptr_t>(window)==200?(pidWindowMismatch?6000:selected.pid):(foregroundPid?foregroundPid:selected.pid);return 1;}
const char* fixtureWindowMissStage=nullptr;
HWND focusFindWindowForPid(DWORD pid,const void* =nullptr,const char** lookupStage=nullptr){if(lookupStage)*lookupStage=nullptr;++pidFindCalls;if(onCaptureWindow)onCaptureWindow(pid);if(lookupStage&&fixtureWindowMissStage){*lookupStage=fixtureWindowMissStage;return nullptr;}if(captureWindowPids.count(pid))return reinterpret_cast<HWND>(uintptr_t{1000}+pid);if(captureProcesses.count(pid)||pid!=selected.pid)return nullptr;return pidWindowExists?reinterpret_cast<HWND>(uintptr_t{200}):nullptr;}
bool focusIsRestorableExactWindow(HWND w,DWORD pid,const char** rejectionStage=nullptr){const bool accepted=reinterpret_cast<uintptr_t>(w)>=1000?captureWindowPids.count(pid)&&reinterpret_cast<uintptr_t>(w)==1000+pid:w&&pidWindowExists&&!pidWindowMismatch&&pid==selected.pid;if(rejectionStage)*rejectionStage=accepted?nullptr:"window-owner-not-confirmed";return accepted;}
LRESULT fakeSendTimeout(HWND,UINT,WPARAM,LPARAM,UINT,UINT,PDWORD_PTR){++pidProbeCalls;tick+=pidWindowResponsive?1:150;if(onPidProbe)onPidProbe();return pidWindowResponsive?1:0;}
DWORD fakeCurrentThread(){return 2;}
BOOL fakeVisible(HWND){return true;}BOOL fakeIconic(HWND){return false;}BOOL fakeShowAsync(HWND,int){return true;}
BOOL fakeZOrder(HWND,HWND,int,int,int,int,UINT){return true;}
BOOL fakeActivate(HWND w){assert(reinterpret_cast<uintptr_t>(w)==200);++pidActivateCalls;if(pidActivationFocusesOriginal)foregroundPid=selected.pid;if(onPidActivation)onPidActivation();return pidApiAccepted;}
std::function<void(json&)> contextOverride;
json inputContext(){json result={{"focus",{{"available",true},{"appid",steamFocusedApp},{"overlayAppid",steamOverlayApp}}},{"controllerListValid",true},{"controllers",controllersObserved?json::array({{{"index",0},{"type",2}}}):json::array()},
 {"editor",{{"available",true},{"editingAvailable",true},{"editingActive",false},{"dirty",false},{"previewActive",false},{"updating",false}}},
 {"interactive",{{"available",true},{"idle",inputInteractiveIdle},{"lockScreen",false},{"keyboard",false},{"overlayOrVrWindow",false},{"menuOpen",inputInteractiveIdle?0:1},{"menuSuppressed",false}}}};if(contextOverride)contextOverride(result);return result;}

json lastInputRequest,preflightShapeOverride,contactReconcileReceiptOverride;int preflightRejects=0,windowPrepCalls=0;bool postMutationGuardFailure=false;
bool uiReadbackStale=false,rejectListMutation=false,keepMissingList=false;std::string listRejectReason="steam-list-readback-unconfirmed";std::function<void()> onReturn;
std::function<void(const std::string&)> onSteamCall;
void sofRegDWORD(HKEY,const wchar_t*,const wchar_t* key,DWORD* out){++privateSessionRegistryReads;*out=std::wstring(key)==L"pid"?(registrySteamPid?registrySteamPid:steamPid):(registryAccountUnavailable?0:registryAccountOverride?registryAccountOverride:steamAccount);}
std::wstring sofRegSZ(HKEY,const wchar_t*,const wchar_t*){++privateSessionRegistryReads;return steamRoot;}
json privateNativeRecordReply,nativeReturnFixture;
std::string sha256File(const std::wstring&){return {};}// no host file hashing in deterministic OS fixture
struct FixtureTransportProcess {
 ymcc::steamsession::Session expected;bool required=false;
 bool current()const{return !required||(steamProcessAvailable&&expected.pid==steamPid&&expected.created==steamCreated&&expected.root==steamRoot);}
};
json fakeSteamLiveRun(json request,const std::function<bool()>& admit={},const std::function<bool()>& ownerCurrent={},const FixtureTransportProcess& process={}) {
 using Json=json;const auto current=[&]{return !ownerCurrent||ownerCurrent();};
 const DWORD account=request.value("account",DWORD{0});
 const auto op=request.value("operation",std::string());if(onSteamCall)onSteamCall(op);
 if(!steamReadFailure.empty())return {{"ok",false},{"mutated",false},{"reason",steamReadFailure}};
 if(op=="sleep.session.inspect"){++sessionDiscoveryCalls;
   if(!steamAvailable||!steamAccount)return {{"ok",false},{"mutated",false},{"reason","steam-session-starting"}};
   return {{"ok",true},{"mutated",sessionReadMalformed},{"observedAccount",steamAccount}};}
 if(account!=steamAccount)return {{"ok",false},{"mutated",false},{"reason","steam-account-changed"}};if(!steamAvailable)return {{"ok",false},{"mutated",false},{"reason","steam-read-unavailable"}};
 if(op=="sleep.inspect"){++steamReads;json list=json::array(),overviews=json::array();if(running)list.push_back(2399932135U);
   for(const auto& id:request["appids"])overviews.push_back({{"appid",id},{"overviewAvailable",true},{"gameidString",steamOverviewGameid},{"appType",0x40000000},{"localRunning",localStatus==4||localStatus==1},{"localDisplayStatus",localStatus},{"selectedDisplayStatus",localStatus},{"inRunningList",running}});
   auto reply=json{{"ok",true},{"mutated",false},{"runningAppIDs",list},{"overviews",overviews},{"inputContext",inputContextAvailable?inputContext():json::object()},{"gameInput","unknown"}};
   if(!privateNativeRecordReply.is_null())reply["_ymccPrivateNativeRecord"]=privateNativeRecordReply;return reply;}
 if(op=="sleep.input-resume"){const auto& admitAction=admit;
 const auto menuReadObsolete=[]() noexcept {return false;}; // Sleep input is not a menu read.
 __PREDISPATCH_GUARD__
    if(preflightRejects>0){--preflightRejects;return preflightShapeOverride.is_object()?preflightShapeOverride:json{{"ok",false},{"mutated",false},{"stage","sleep-inspect"},{"reason","steam-interactive-ui-active"}};}
    ++inputCalls;const bool windowPreparation=request.value("preControllerOriginalWindow",false);if(windowPreparation)++windowPrepCalls;lastInputRequest=request;
   steamFocusedApp=uiReadbackStale?413080:2399932135U;foregroundPid=deferForeground?steamPid:raiseFocusesOriginal?request.value("originalTarget",json::object()).value("pid",selected.pid):13000;
   if(onReturn)onReturn();
   auto response=json{{"ok",!windowPreparation&&!uiReadbackStale&&!postMutationGuardFailure},{"mutated",true},{"stage","sleep-input-resume"},{"actionAcknowledged",true},{"verificationPending",!postMutationGuardFailure&&(windowPreparation||uiReadbackStale)},{"windowPreparation",windowPreparation},{"controllerReconnectPending",windowPreparation&&!controllersObserved},{"uiFocusMatched",!uiReadbackStale},
     {"runtimeAccepted",!windowPreparation&&!uiReadbackStale&&!postMutationGuardFailure},{"inputContext",inputContext()},{"after",{{"overviews",json::array({{{"appid",2399932135U},{"gameidString","10307630032478011392"},{"appType",0x40000000}}})}}},
     {"reason",postMutationGuardFailure?"steam-interactive-ui-active":windowPreparation?"steam-original-window-prepared-input-unverified":uiReadbackStale?"steam-input-ui-focus-readback-pending":"steam-input-context-refocused"}};
   if(!nativeReturnFixture.is_null())response["nativeReturn"]=nativeReturnFixture;return response;}
 assert(op=="sleep.reconcile");if(admit&&!admit())return {{"ok",false},{"reason","admission-denied"},{"mutated",false}};
 // Exercise the actual Native -> Steam request before the simulated reply.
 // A numeric power value would fail the JS gate even with a valid capture.
 if(request.value("contactRecovery",false)){
   const auto& proof=request.at("contactProof");
   assert(proof.at("connected")==true&&proof.at("power")==std::to_string(currentPowerGeneration()));
   assert(proof.at("appid")==request.at("appids").at(0)&&proof.at("pid")==selected.pid&&
          proof.at("created")==std::to_string(selected.processCreated));
   const auto& client=request.at("sleepSessionProcess");
   assert(client.at("pid")==steamPid&&client.at("created")==std::to_string(steamCreated));
   if(currentPowerGeneration()==12523239&&scopeCalls==0)
     std::cout<<"WIN5_WAKE_REQUEST "<<request.dump()<<"\n";
 }else assert(!request.contains("contactProof"));
 // Valve ScopeRunningApps derives membership from local Running state; it
 // cannot promote ReadyToLaunch by changing the test double's running flag.
 if(request.value("contactRecovery",false)&&localStatus==11){++scopeCalls;return {{"ok",false},{"mutated",true},{"runtimeAccepted",false},{"reason","steam-contact-rescope-not-confirmed"}};}
 ++scopeCalls;if(!keepMissingList)running=true;auto response=json{{"ok",!rejectListMutation},{"mutated",listRejectReason=="steam-rescope-not-confirmed"||!keepMissingList},{"runtimeAccepted",!rejectListMutation},{"reason",rejectListMutation?listRejectReason:"steam-association-current"}};
 if(request.value("contactRecovery",false)){
   const json card={{"appid",request.at("appids").at(0)},{"overviewAvailable",true},{"gameidString",steamOverviewGameid},
     {"appType",0x40000000},{"localDisplayStatus",localStatus},{"localRunning",localStatus==1||localStatus==4},{"inRunningList",running}};
   response["after"]={{"overviews",json::array({card})}};
 }
 if(request.value("contactRecovery",false))response["contactRecovery"]=contactReconcileReceiptOverride.is_null()?json{{"requested",true},{"proofAccepted",true},{"accepted",!rejectListMutation}}:contactReconcileReceiptOverride;
 return response;
}
#define GetCurrentThreadId fakeCurrentThread
#define SendMessageTimeoutW fakeSendTimeout
#define IsWindowVisible fakeVisible
#define IsIconic fakeIconic
#define ShowWindowAsync fakeShowAsync
#define SetWindowPos fakeZOrder
#define SetForegroundWindow fakeActivate
#define OpenProcessToken fakeProcessToken
#define CreateToolhelp32Snapshot fakeModuleSnapshot
#define Module32FirstW fakeModuleFirst
#define Module32NextW fakeModuleNext
#define Sleep fakeSleep
#define GetForegroundWindow fakeForeground
#define GetWindowThreadProcessId fakeWindowPid
#define ProcessIdToSessionId fakeSessionId
#define OpenProcess fakeOpen
#define WaitForSingleObject fakeWait
#define CloseHandle fakeClose
#define QueryFullProcessImageNameW fakeImagePath
#undef GetProcessMemoryInfo
#define GetProcessMemoryInfo fakeMemory
#define GetProcessId fakeProcessId
#define GetProcessTimes fakeProcessTimes
#undef OpenProcess
#define OpenProcess fixturePinOpen
#include "steam_native_read_scope.h"
#include "steam_game_tracker_facts.h"
#include "steam_native_record_win32.h"
#undef OpenProcess
#define OpenProcess fakeOpen
#undef GetProcessTimes
#undef GetProcessId
__ONE_PID__
__RULE_OWNER_FUNCTIONS__
struct MockIsolation {bool isolated=false;} g_aiFanMockSession;
namespace ymcc::steamlive {
using Json=nlohmann::json;
__STEAM_TRANSPORT_HELPERS__
struct ModeTransportObservation;
json run(const std::wstring&,const json& request,const std::function<bool()>& admit={},DWORD budget=0,
 const std::function<bool()>& ownerCurrent={},const ymcc::steamsession::Session* expected=nullptr,
 steamcommand::Disposition* disposition=nullptr,ModeTransportWait wait=ModeTransportWait::Immediate,
 ModeTransportObservation* observation=nullptr,MenuBrowserReadWindow menuWindow={}){
 if(disposition)*disposition=steamcommand::Disposition::Unavailable;
 if(wait!=ModeTransportWait::Immediate||observation||menuWindow.deadline||menuWindow.mayWait)
    throw std::logic_error("unexpected menu wait in sleep transport fixture");
 const FixtureTransportProcess process{expected?*expected:ymcc::steamsession::Session{},expected!=nullptr};
 if(!process.current()||(ownerCurrent&&!ownerCurrent()))return {{"ok",false},{"reason","steam-session-changed"},{"mutated",false}};
 auto result=fakeSteamLiveRun(request,admit,ownerCurrent,process);
 if(!process.current()||(ownerCurrent&&!ownerCurrent())){
    json refused={{"ok",false},{"reason","steam-session-changed"},{"mutated",result.value("mutated",false)}};
    if(request.value("operation",std::string())=="sleep.input-resume"){
        auto settled=ymcc::steamreturnevidence::bounded(result);
        if(!settled.is_null())refused["nativeReturn"]=std::move(settled);
    }
    return refused;
 }
 return result;
}
__STEAM_TRANSPORT_OWNED__
}
__LIVE_WRAPPER__
#include "log_snapshot_state.h"
bool domainLogEnabled(const char*){return false;}
void appendNativeLifecycleLog(const char* name,const json& data){sgRecordFact(name,data);}
__STEAM_LOG_SOURCE_PORT__
static int __cdecl readSharedSystemPower(ymcc::sleeppower::SharedPowerV1* out,std::uint32_t bytes)noexcept{
 if(!out||bytes!=sizeof(*out))return 0;
 *out={};out->generation=currentPowerGeneration();out->publicationRevision=1;
 out->phase=static_cast<unsigned>(g_powerLifecycle.load());
 out->flags=ymcc::sleeppower::kKnown|(writes?ymcc::sleeppower::kHardwareAllowed:0);return 1;
}
__GROUP_DIAGNOSTIC__
__GROUP_FUNCTION__
static std::optional<ymcc::steamrecordwin::TypedNativeRoleObservation> nativeSteamOriginalReadRoles(
 const ymcc::steamgamefacts::SteamLogIdentity&,const std::shared_ptr<ymcc::steamgamefacts::ProcessLease>&,
 DWORD,std::uint64_t,const ymcc::steamgamefacts::TrackerOwnerCurrent&,
 std::shared_ptr<ymcc::steamnative::ReadScope>* retained,NativeSteamOriginalRoleReadDiagnostic* diagnostic){
 // These log cases have no typed remote memory observation.
 if(retained)retained->reset();
 if(diagnostic)diagnostic->finish(NativeSteamOriginalRoleReadDiagnostic::Stage::NativeObservationUnavailable);
 return std::nullopt;
}
static void sleepRecoveryAutoPowerReady(unsigned long long generation);
// This offline Steam fixture has no battery history samples.
namespace sleepBatteryHistory { static void repeatedSuspend(ULONGLONG,ULONGLONG) noexcept {} }
#include "sleep_steam_recovery.h"
__TRACKER_SOURCE_PORTS__
#include "steam_game_link_state.h"
#include "steam_game_link_log_policy.h"
#include "sleep_fact_log_record.h"
#include <charconv>
#include "runtime_build_identity.h"
__STEAM_LIFECYCLE_PROJECTION__
__FRESH_SOURCE_PORT__
namespace DenseTrackerRuntimeSeam {
using namespace ymcc::sleepsteam;using namespace ymcc::steamlink;
using Game=SleepSteamRecovery::Game;using Client=SleepSteamRecovery::Session;
__LINK_DENSE_SEAM__
static bool fixtureInitialBindingCurrent(const Handle& clientHandle,const Handle& gameHandle,const TrackerRead& tracker,
    const Client& client,unsigned long long epoch,const NativeGameSelectionReceipt& selectedIdentity,
    const char** reportedStage=nullptr) {
    const auto& target=selectedIdentity.target.game;
    const Game game{target.pid,target.processCreated,target.path};
    json binding;
    __INITIAL_BINDING_GATE__
    if(reportedStage)*reportedStage=refused;
    if(refused&&binding.contains("reason"))assert(binding.at("reason")=="running-link-selected-final-check-refused");
    const bool trackerRefusal=refused&&std::string_view(refused).find("pre-bind-")==0;
    if(tracker.log.contains("fixtureExpectedPreBindRead")){
        assert(binding.contains("preBindTrackerReadV1")==trackerRefusal);
        if(trackerRefusal){
            assert(binding.at("preBindTrackerReadV1")==tracker.log.at("fixtureExpectedPreBindRead"));
            assert(!logpolicy::compact({{"binding",binding}}).contains("preBindTrackerReadV1"));
        }
    }
    return !refused;
}
}
#undef QueryFullProcessImageNameW
#undef GetProcessMemoryInfo
#undef GetCurrentThreadId
#undef SendMessageTimeoutW
#undef IsWindowVisible
#undef IsIconic
#undef ShowWindowAsync
#undef SetWindowPos
#undef SetForegroundWindow
#undef OpenProcessToken
#undef CreateToolhelp32Snapshot
#undef Module32FirstW
#undef Module32NextW
#undef Sleep
#undef GetForegroundWindow
#undef GetWindowThreadProcessId
#undef ProcessIdToSessionId
#undef OpenProcess
#undef WaitForSingleObject
#undef CloseHandle
std::vector<std::function<void()>> jobs;bool queueAllowed=true,saveAllowed=true;
bool poolSubmit(std::function<void()> job){if(!queueAllowed)return false;jobs.push_back(std::move(job));return true;}
bool ymSettingsPatchSection(const char*,const json&){return saveAllowed;}
// Native original-instance owner is independently tested; this fixture runs
// the legacy coordinator against the production consumers below.
__ORIGINAL_RECOVERY_EVENTS__
static bool steamOriginalRecoveryOwnsRunning(DWORD,ULONGLONG){return false;}
void postSleepRecoveryAutoStatus();
static ULONGLONG sgLatestKernelCancellationReadyVetoEntryFileTime() noexcept {return 0;}
#include "sleep_recovery_auto.h"
void postSleepRecoveryAutoStatus(){ipc_emit("sleep.recovery-auto",SleepRecoveryAuto::get());}
// Publish once through the shared owner, then deliver the original consumer hint.
static void fixtureKernelWake(unsigned long long gen,int id,int reason,int target,ULONGLONG at){
 ymcc::sleeppower::nativeWakeFacts.kernel(gen,id,reason,target,at,sgNowFileTime());
 sleepRecoveryAutoRecordKernelWake(gen,id,reason,target,at);
}
static void fixtureInteractiveResume(unsigned long long gen,int code,ULONGLONG receipt){
 ymcc::sleeppower::nativeWakeFacts.interactive(gen,code,receipt,tick,sgNowFileTime());
 sleepRecoveryAutoInteractiveResume(gen,code,receipt);
}
static void fixturePowerReady(unsigned long long gen){
 if(gen==currentPowerGeneration()&&g_powerLifecycle==PowerLifecycle::Ready)ymcc::sleeppower::nativeWakeFacts.ready(gen);
 sleepRecoveryAutoPowerReady(gen);
}
static auto fixtureNativeWake(){return ymcc::sleeppower::nativeWakeFacts.snapshot();}
// Rejected choices never become a prepared capture. Read their diagnostics
// directly from the same production selection, including actual pin acquisition.
static json fixtureRejectedCaptureEvidence(){
 SleepRecoveryAuto::set({{"enabled",true}});
 const auto client=SleepSteamRecovery::prepareSession();
 const auto identity=g_steamSettingsObserver.identitySnapshot();
 NativeDetectedGame target;
 SleepSteamRecovery::Game preferred;
 if(nativeValveReadCurrentTarget(&target))preferred={target.pid,target.processCreated,target.path};
 const auto held=preferred.pid?ymcc::steamgamefacts::processOwner().acquire(
     g_steamSettingsObserver,identity,{preferred.pid,preferred.created,preferred.path}):nullptr;
 const auto result=SleepSteamRecovery::selectPreSleepSteamTarget(client,sgNowFileTime(),preferred,{},held);
 assert(!result.game.pid&&!inputCalls&&!scopeCalls);
 return result.evidence;
}
int passed=0,cases=0;std::wstring base;
void pass(const char* label){++passed;std::cout<<"PASS "<<label<<"\n";}
void reset(){
 modernStandbyKnown=true;
 onObserverReceiptRead={};observerReceiptReads=0;observerReceiptFrozen=observerRootUnreadable=false;privateSessionRegistryReads=0;g_steamSettingsObserver.cached.reset();g_steamSettingsObserver.refreshes=0;
 SteamOriginalRecovery::fixtureControl=std::make_shared<SteamOriginalRecovery::Control>();
 fixtureCaptureTickHook={};fixtureCaptureTickReads=0;fixtureCaptureSleep100ns=fixtureCaptureExtra100ns=0;fixtureCaptureClockAvailable=true;
 privateNativeRecordReply=nullptr;nativeReturnFixture=nullptr;SleepSteamRecovery::nativeRecordPrefetch={};
 captureConfigured.clear();captureWorkingSets.clear();captureVmReadDeniedPids.clear();captureImageFailsPids.clear();captureMemoryFailsPids.clear();capturePinDeniedPids.clear();onOnePidMemory={};onCaptureRulesSnapshot={};g_gameRulesEpoch=1;
 captureProcesses.clear();captureWindowPids.clear();captureForeignSessionPids.clear();captureIdentityUnavailablePids.clear();captureExcludes.clear();captureWhitelist.clear();onCaptureWindow={};captureSessionQueryFails=false;
 extraForegroundPid=0;extraForegroundPath.clear();extraForegroundCreated=134361500000000111ULL;extraForegroundAvailable=true;
 contactReconcileReceiptOverride=nullptr;contextOverride={};pidWindowExists=false;pidWindowResponsive=pidApiAccepted=pidActivationFocusesOriginal=inputInteractiveIdle=true;pidWindowMismatch=false;
 pidFindCalls=pidProbeCalls=pidActivateCalls=0;onPidProbe={};onPidActivation={};steamOverviewGameid="10307630032478011392";
 probeModules={L"gameoverlayrenderer64.dll",L"xinput1_3.dll"};moduleQueryFails=false;
 registrySteamPid=registryAccountOverride=0;sessionDiscoveryCalls=0;sessionReadMalformed=false;SleepSteamRecovery::liveAccountSession={};g_aiFanMockSession.isolated=false;steamProcessAvailable=observerAvailable=true;registryAccountUnavailable=observerWrongRoot=observerWrongBirth=false;steamReadFailure.clear();
 SleepSteamRecovery::captured={};SleepSteamRecovery::cancelPreparedSuspend();inputContextAvailable=false;gamePaused=false;controllersObserved=true;raiseFocusesOriginal=true;steamFocusedApp=413080;foregroundPid=0;inputCalls=0;
 keepMissingList=false;listRejectReason="steam-list-readback-unconfirmed";preflightRejects=0;windowPrepCalls=0;preflightShapeOverride=nullptr;postMutationGuardFailure=false;lastInputRequest=nullptr;uiReadbackStale=rejectListMutation=false;onReturn={};deferForeground=false;steamOverlayApp=0;foregroundWaitCalls=0;onForegroundWait={};
#ifdef YMCC_STEAM_ONLY_TEMP_CASES
 temporarySteamCase.start(base,cases+1);
#endif
 ++cases;SG_DIR=base+L"\\case-"+std::to_wstring(cases);steamRoot=SG_DIR+L"\\steam";
 SG_SLEEP_LEASE_DIR=SG_DIR+L"\\leases";assert(sgEnsureMarkerDir(SG_SLEEP_LEASE_DIR));
 assert(sgEnsureMarkerDir(steamRoot+L"\\logs"));SleepRecoveryAuto::state={};ymcc::sleeppower::nativeWakeFacts.resetLocked();modernStandby=false;jobs.clear();facts.clear();events.clear();
 fileTimeBase=134362144573220276ULL;generation=7;tick=0;retry=false;writes=true;g_exitRequested=false;g_powerLifecycle=PowerLifecycle::Ready;
 g_sleepRecoveryAutoEnabled=false;g_sleepRecoveryAutoConfigEpoch=1;g_sleepRecoveryAutoPending=false;
 selected={};onValveRead={};fixtureValveReadCalls=fixtureWindowsQueries=0;g_gameValveTarget={};g_gameValveTarget.game=selected;
 g_gameValveTarget.qualificationPower=0; g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Complete;g_gameValveTarget.rulesEpoch=1;g_gameValveTarget.generation=g_gameValveTarget.identityGeneration=11;
 owner={};gameExists=valveAvailable=steamAvailable=true;accessDenied=false;steamAccount=42;steamPid=4000;steamCreated=134361500000000000ULL;running=false;localStatus=4;
 steamReads=scopeCalls=0;queueAllowed=saveAllowed=true;onSteamCall={};
 const auto at=SleepSteamRecovery::localSecond(selected.processCreated);
 assert(sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt","["+at+"] Client version: 1788652215\n["+at+"] AppID 10307630032478011392 adding PID 12932 as a tracked process \"\"E:\\GAME\\TMNT.exe\"\"\n"));
}
void job(){assert(!jobs.empty());auto fn=std::move(jobs.front());jobs.erase(jobs.begin());fn();}
void complete(bool simulateConnectedContext=true){
 if(simulateConnectedContext&&!inputContextAvailable){inputContextAvailable=true;controllersObserved=true;steamFocusedApp=2399932135U;}
 const auto limit=SleepRecoveryAuto::state.armed+61000;
  while(g_sleepRecoveryAutoPending&&tick<limit){tick+=1500;sleepRecoveryAutoTick();if(!jobs.empty())job();}
 assert(!g_sleepRecoveryAutoPending);
}
void begin(bool capture=true,ULONGLONG firstTick=1500){SleepRecoveryAuto::set({{"enabled",true}});if(capture){g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);if(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;steamReads=0;}sleepRecoveryAutoArm(7);tick=firstTick;sleepRecoveryAutoTick();}
// Synchronous port interleaving proves terminal snapshot attribution, not a native race crash.
static json fixtureRunFinishEvidenceSnapshotCases(){
 const char* names[]={"stable-finish","next-generation-arm","off-on-next-generation-arm","current-write-failed","off-on-same-power-generation",
  "result-journal-failed-report-saved","result-journal-failed-report-not-saved","current-report-write-threw","retired-report-write-threw"};
 json rows=json::array();unsigned checks=0,failed=0;
 for(int mode=0;mode<9;++mode){
  fixtureFinishEvidenceWriteHook={};fixtureFinishEvidenceWriteFailure=false;reset();
  const auto priorStatus=SleepRecoveryAuto::get();
  const auto saveStatus=SleepRecoveryAuto::set({{"enabled",true}});
  const auto readStatus=SleepRecoveryAuto::get();
  SleepRecoveryAuto::arm(7);
  const auto oldEpoch=g_sleepRecoveryAutoConfigEpoch.load();
  const auto previousReport=json{{"generation",6},{"configEpoch",oldEpoch},{"phase","recorded"}}.dump();
  assert(sgEnsureMarkerDir(SG_DIR)&&sgWriteFileAtomic(SleepRecoveryAuto::reportPath(),previousReport));
  const json oldReadiness={{"generation",7},{"configEpoch",oldEpoch},{"basis","finish-owned-old-episode"},{"operationAllowed",true},{"healthVerified",false}};
  const json oldAttempts={{"list",1},{"input",1},{"inputDispatches",2u}};
  {
   std::lock_guard<std::mutex> lock(SleepRecoveryAuto::mx);
   SleepRecoveryAuto::state.wakeReadiness=oldReadiness;
   SleepRecoveryAuto::state.listAttempted=true;SleepRecoveryAuto::state.inputAttempted=true;SleepRecoveryAuto::state.inputDispatches=2;
  }
  unsigned writeHookCalls=0;
  size_t statusEventsBeforeFinish=0;
  const bool journalFails=mode==5||mode==6,reportSaved=mode==0||mode==5;
  fixtureFinishEvidenceWriteFailure=mode==3||mode==6;
  fixtureFinishEvidenceWriteHook=[&,mode]{
   ++writeHookCalls;
   if(mode==2||mode==4){SleepRecoveryAuto::set({{"enabled",false}});SleepRecoveryAuto::set({{"enabled",true}});}
   if(mode==1||mode==2||mode==8){generation=8;SleepRecoveryAuto::arm(8);}
   statusEventsBeforeFinish=events.size();
   if(mode==7||mode==8)throw std::runtime_error("fixture-report-write-failed");
  };
  if(journalFails)fixtureFailNextFact="sleep-recovery-automatic-result";
  bool finishThrew=false;
  try{SleepRecoveryAuto::finish(7,oldEpoch,"recorded","finish-evidence-owned-terminal",json::object());}catch(...){finishThrew=true;}
  const bool injected=fixtureFailNextFact.empty();fixtureFailNextFact.clear();
  json result=json::object();unsigned resultFacts=0;
  for(const auto& fact:facts)if(fact.first=="sleep-recovery-automatic-result"){++resultFacts;result=fact.second;}
  const bool superseded=mode==1||mode==2||mode==8;
  const auto expectedGeneration=superseded?8ULL:7ULL,expectedEpoch=oldEpoch+(mode==2?2ULL:0ULL);
  json current;
  {
   std::lock_guard<std::mutex> lock(SleepRecoveryAuto::mx);
   current={{"generation",SleepRecoveryAuto::state.generation},{"configEpoch",SleepRecoveryAuto::state.configEpoch},
    {"phase",SleepRecoveryAuto::state.phase},{"readiness",SleepRecoveryAuto::state.wakeReadiness},
    {"list",SleepRecoveryAuto::state.listAttempted},{"input",SleepRecoveryAuto::state.inputAttempted},{"inputDispatches",SleepRecoveryAuto::state.inputDispatches}};
  }
  json assertions=json::array();unsigned caseChecks=0,caseFailed=0;
  const auto check=[&](bool ok,const char* name){++checks;++caseChecks;if(!ok){++failed;++caseFailed;}assertions.push_back({{"name",name},{"passed",ok}});};
  check(!finishThrew&&injected&&resultFacts==(journalFails?0u:1u)&&writeHookCalls==1&&!fixtureFinishEvidenceWriteHook,"one-result-attempt-and-one-write-port");
  unsigned long long lastNotice=priorStatus.value("statusRevision",0ULL);
  for(const auto& entry:events){
   if(entry.first=="sleep.recovery-auto"&&entry.second.value("statusRevision",0ULL)<saveStatus.value("statusRevision",0ULL))
    lastNotice=entry.second.value("statusRevision",0ULL);
  }
  check(priorStatus.value("statusRevision",0ULL)>0&&lastNotice>priorStatus.value("statusRevision",0ULL)&&
        saveStatus.value("statusRevision",0ULL)>lastNotice&&readStatus.value("statusRevision",0ULL)>saveStatus.value("statusRevision",0ULL),
        "notice-save-and-read-share-one-status-revision-order");
  if(!journalFails){
   check(result.value("generation",0ULL)==7,"old-result-generation-retained");
   check(result.value("configEpoch",0ULL)==oldEpoch,"old-result-config-epoch-retained");
   check(result.value("wakeReadiness",json())==oldReadiness,"old-result-wake-readiness-snapshot");
   check(result.value("attempts",json())==oldAttempts,"old-result-three-attempt-fields-snapshot");
   check(result.value("feedbackSaved",true)==reportSaved,"feedback-save-result-retained");
  }
  const auto stored=readFile(SleepRecoveryAuto::reportPath());
  check(reportSaved?json::parse(stored)["generation"]==7:stored==previousReport,"last-completed-report-preserved-on-rejection");
  check(current.value("generation",0ULL)==expectedGeneration&&current.value("configEpoch",0ULL)==expectedEpoch,"actual-current-generation-and-config-epoch");
  check(g_sleepRecoveryAutoConfigEpoch.load()==oldEpoch+((mode==2||mode==4)?2ULL:0ULL),"coordinator-configuration-epoch");
  const char* phases[]={"recorded","waiting","waiting","blocked","idle","recorded","blocked","blocked","waiting"};
  check(current.value("phase",std::string())==phases[mode],"new-state-phase-preserved");
  check(g_sleepRecoveryAutoPending.load()==superseded,"new-state-pending-preserved");
  const bool delivers=mode==0||mode==3||journalFails||mode==7;
  check(events.size()==statusEventsBeforeFinish+(delivers?1u:0u)&&
        (!delivers||(events.back().first=="sleep.recovery-auto"&&events.back().second["phase"]==phases[mode]&&
          events.back().second["reason"]==(reportSaved?"finish-evidence-owned-terminal":"log-write-failed"))),
        "only-current-finish-notifies-actual-status");
  check(current.value("list",false)==!superseded&&current.value("input",false)==!superseded&&current.value("inputDispatches",0u)==(superseded?0u:2u)&&current.value("readiness",json())==(superseded?json():oldReadiness),"current-state-counters-and-readiness-preserved");
  check(steamReads==0&&scopeCalls==0&&inputCalls==0&&pidActivateCalls==0&&jobs.empty(),"zero-steam-input-scope-pid-actions-or-jobs");
  reset();SleepRecoveryAuto::set({{"enabled",true}});SleepRecoveryAuto::arm(7);
  {
   std::lock_guard<std::mutex> lock(SleepRecoveryAuto::mx);
   SleepRecoveryAuto::state.phase="recorded";
   SleepRecoveryAuto::state.steamStatus={{"associationVerified",true}};
   SleepRecoveryAuto::state.inputStatus={{"contextMatched",true}};
  }
  const auto beforeRevoke=SleepRecoveryAuto::get();
  const auto epochBeforeRevoke=g_sleepRecoveryAutoConfigEpoch.load();
  json duringRevoke;
  const auto savedOff=SleepRecoveryAuto::set({{"enabled",false}},nullptr,[&](const std::function<void()>& action){
   action();
   if(duringRevoke.is_null()&&g_sleepRecoveryAutoConfigEpoch.load()!=epochBeforeRevoke)
    duringRevoke=SleepRecoveryAuto::get();
  });
  check(beforeRevoke["phase"]=="recorded"&&beforeRevoke["steamInputRecovery"]["contextMatched"]==true&&
        duringRevoke["enabled"]==false&&duringRevoke["phase"]=="off"&&duringRevoke["generation"]==0&&
        duringRevoke["steamRecovery"].is_null()&&duringRevoke["steamInputRecovery"].is_null()&&savedOff["phase"]=="off",
        "revoked-configuration-never-publishes-old-task-status-before-cleanup");
  rows.push_back({{"name",names[mode]},{"checks",caseChecks},{"failed",caseFailed},{"passed",caseFailed==0},{"assertions",assertions}});
  fixtureFinishEvidenceWriteHook={};fixtureFinishEvidenceWriteFailure=false;
 }
 for(const bool enable:{false,true}){
  reset();
  SleepRecoveryAuto::set({{"enabled",!enable}});
  if(!enable)SleepRecoveryAuto::arm(7);
  const auto epoch=g_sleepRecoveryAutoConfigEpoch.load();
  const auto notices=events.size();unsigned writes=0;
  json receipt=json::object();bool threw=false;
  fixtureFailNextFact="sleep-recovery-automatic-preference";
  try{receipt=SleepRecoveryAuto::set({{"enabled",enable}},[&](bool desired){++writes;return desired==enable;});}catch(...){threw=true;}
  const bool injected=fixtureFailNextFact.empty();fixtureFailNextFact.clear();
  json assertions=json::array();unsigned caseFailed=0;
  const auto check=[&](bool ok,const char* name){++checks;if(!ok){++failed;++caseFailed;}assertions.push_back({{"name",name},{"passed",ok}});};
  check(injected&&writes==1,"one-preference-save-followed-by-injected-diagnostic-failure");
  check(!threw&&receipt.value("ok",false)&&receipt.value("enabled",!enable)==enable,"saved-preference-has-success-receipt");
  check(g_sleepRecoveryAutoEnabled.load()==enable&&g_sleepRecoveryAutoConfigEpoch.load()==epoch+1,"configuration-committed-once");
  check(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0&&scopeCalls==0,"never-rearm-or-start-recovery-from-setting");
  check(events.size()==notices+1&&events.back().first=="sleep.recovery-auto"&&events.back().second["phase"]==(enable?"idle":"off"),"one-current-setting-status-notification");
  rows.push_back({{"name",enable?"enable-preference-journal-failed":"disable-preference-journal-failed"},
   {"checks",assertions.size()},{"failed",caseFailed},{"passed",caseFailed==0},{"assertions",assertions}});
 }
 for(int mode=0;mode<6;++mode){
  reset();SleepRecoveryAuto::set({{"enabled",true}});SleepRecoveryAuto::arm(7);
  SleepRecoveryAuto::finish(7,g_sleepRecoveryAutoConfigEpoch.load(),"recorded","writer-binding",json::object());
  const auto path=SleepRecoveryAuto::reportPath();auto previous=json::parse(readFile(path));
  if(mode==1)previous.erase("writerProcessCreation100ns");
  if(mode==2)previous["writerProcessCreation100ns"]="1";
  if(mode==3)previous["writerPid"]=GetCurrentProcessId()+1;
  if(mode>=1&&mode<=3)assert(sgWriteFileAtomic(path,previous.dump()));
  if(mode==4)generation=8;
  if(mode==5)++g_sleepRecoveryAutoConfigEpoch;
  const auto snapshotPath=SleepRecoveryAuto::exportCurrentSnapshot();
  const auto snapshot=json::parse(readFile(snapshotPath));
  const auto& last=snapshot.at("lastCompletedReport");
  const bool readable=last["available"]==true&&last["generation"]==7&&last["reason"]=="writer-binding";
  const bool bound=last["sameGenerationAsCurrent"]==(mode==0);
  const bool classified=snapshot["reportState"]==(mode>=4?"superseded":"terminal")&&snapshot["phase"]=="recorded";
  checks+=3;failed+=!readable+!bound+!classified;
  const char* descriptions[]={"same-writer-report","legacy-report-without-writer-birth","same-pid-other-writer-birth","same-birth-other-writer-pid",
   "terminal-report-after-power-generation-advanced","terminal-report-after-config-epoch-advanced"};
  rows.push_back({{"name",descriptions[mode]},{"checks",3},{"failed",!readable+!bound+!classified},{"passed",readable&&bound&&classified},
   {"assertions",json::array({{{"name","historical-report-remains-readable"},{"passed",readable}},
                              {{"name","same-generation-requires-current-task-and-same-writer"},{"passed",bound}},
                              {{"name","superseded-task-keeps-terminal-evidence"},{"passed",classified}}})}});
 }
 return {{"selection","finish-evidence-only"},{"tests",rows.size()},{"checks",checks},{"failed",failed},{"passed",failed==0},{"cases",rows},
  {"synchronousPortInterleave",true},{"nativeRaceCrashReproduced",false},{"fullSuiteExecuted",false}};
}

// Directed extension of this original production-header consumer. OS/CDP/file
// seams remain deterministic; no real suspend, application or device access.
static json fixtureRunCaptureBudgetCases(){
 json rows=json::array();unsigned failed=0;
 const auto record=[&](const char* name,const SleepSteamRecovery::TargetSelection& choice,bool ok){
  rows.push_back({{"name",name},{"passed",ok},{"selectedPid",choice.game.pid},{"evidence",choice.evidence},
   {"inputCalls",inputCalls},{"scopeCalls",scopeCalls}});
  if(!ok)++failed;std::cout<<(ok?"PASS ":"FAIL ")<<"CAPTURE "<<name<<"\n";
 };
 const auto select=[&](){return SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{selected.pid,selected.processCreated,selected.path});};
 const auto denied=[&](const auto& c){return !c.game.pid&&!c.evidence.value("jointBindingVerified",false)&&inputCalls==0&&scopeCalls==0;};
 for(const ULONGLONG delay:{0ULL,172ULL,500ULL,1000ULL}){
  reset();onCaptureRulesSnapshot=[=]{tick+=delay;};const auto c=select();
  record(("active-"+std::to_string(delay)+"ms-keeps-original").c_str(),c,
   c.game.pid==selected.pid&&c.evidence.value("jointBindingVerified",false)&&c.evidence.value("captureReadBudget",json::object()).value("elapsedMs",~0ULL)==delay);
 }
 reset();onCaptureRulesSnapshot=[]{tick+=1001;};{const auto c=select();record("active-1001ms-still-exceeds-budget",c,denied(c)&&c.evidence.value("reason","")=="steam-capture-read-budget-exceeded");}
 reset();onCaptureRulesSnapshot=[]{tick+=1000;fixtureCaptureExtra100ns=1;};{const auto c=select();record("active-1000ms-plus-100ns-still-exceeds-budget",c,denied(c)&&c.evidence.value("reason","")=="steam-capture-read-budget-exceeded");}
 reset();tick=10;onCaptureRulesSnapshot=[]{tick=9;};{const auto c=select();record("activity-clock-regression-refused",c,denied(c)&&c.evidence.value("captureReadBudget",json::object()).value("clockRegressed",false));}
 reset();fixtureCaptureClockAvailable=false;{const auto c=select();record("unavailable-activity-clock-refused",c,denied(c)&&c.evidence.value("reason","")=="steam-capture-activity-clock-unavailable");}
 reset();onCaptureRulesSnapshot=[]{fixtureCaptureClockAvailable=false;};{const auto c=select();record("lost-activity-clock-refused",c,denied(c)&&c.evidence.value("reason","")=="steam-capture-activity-clock-unavailable");}
 const auto suspendAtParse=[&](const std::function<void()>& change={}){
  fixtureCaptureTickHook=[=](unsigned call){if(call==4){tick+=597860;fixtureCaptureSleep100ns+=597800ULL*10000;if(change)change();}};
 };
 reset();suspendAtParse();{const auto c=select();const auto budget=c.evidence.value("captureReadBudget",json::object());
  record("tracker-parse-excludes-597800ms-suspend-same-original",c,c.game.pid==selected.pid&&c.evidence.value("jointBindingVerified",false)&&
   budget.value("clock","")=="QueryUnbiasedInterruptTime"&&budget.value("elapsedMs",~0ULL)==60&&budget.value("bootElapsedMs",0ULL)==597860&&
   budget.value("suspendGapObserved",false)&&!c.evidence.value("physicalPreSleepVerified",true));}
 reset();suspendAtParse([]{generation++;});{const auto c=select();record("10518-to-10519-during-parse-never-captures-as-original",c,denied(c)&&c.evidence.value("reason","")=="steam-capture-context-changed");}
 for(int mode=0;mode<7;++mode){reset();g_sleepRecoveryAutoEnabled=true;
  const char* names[]={"generation-change-during-rules","config-change-during-rules","disable-during-rules","exit-during-rules","suspended-during-rules","resuming-during-rules","ready-to-suspending-during-rules"};
  onCaptureRulesSnapshot=[=]{if(mode==0)generation++;if(mode==1)++g_sleepRecoveryAutoConfigEpoch;if(mode==2)g_sleepRecoveryAutoEnabled=false;
   if(mode==3)g_exitRequested=true;if(mode==4)g_powerLifecycle=PowerLifecycle::Suspended;if(mode==5)g_powerLifecycle=PowerLifecycle::Resuming;if(mode==6)g_powerLifecycle=PowerLifecycle::Suspending;};
  const auto c=select();record(names[mode],c,denied(c)&&c.evidence.value("reason","")=="steam-capture-context-changed");
 }
 for(int mode=0;mode<7;++mode){reset();const auto original=selected;
  const char* names[]={"suspend-original-exits","suspend-pid-reused","suspend-path-changed","suspend-steam-account-changed","suspend-steam-birth-changed","suspend-windows-session-changed","suspend-rules-epoch-changed"};
  suspendAtParse([=]{if(mode==0)gameExists=false;if(mode==1)selected.processCreated++;if(mode==2)selected.path=L"E:\\GAME\\Different.exe";
   if(mode==3)steamAccount++;if(mode==4)steamCreated++;if(mode==5)captureForeignSessionPids.insert(original.pid);if(mode==6)++g_gameRulesEpoch;});
  const auto client=SleepSteamRecovery::session();const auto c=SleepSteamRecovery::selectPreSleepSteamTarget(client,fileTimeBase,{original.pid,original.processCreated,original.path});
  record(names[mode],c,denied(c));
 }
 for(int mode=0;mode<2;++mode){reset();const auto original=selected;captureProcesses[original.pid]=original;captureWindowPids.insert(original.pid);
  selected={14904,original.processCreated,L"C:\\Fixtures\\Unrelated.exe"};if(mode)suspendAtParse();const auto c=select();
  record(mode?"suspend-cannot-elect-unpinned-fallback":"unpaused-existing-reverse-join-kept",c,
   mode?denied(c)&&c.evidence.value("reason","")=="steam-capture-paused-original-not-pinned":c.game.pid==original.pid&&c.evidence.value("jointBindingVerified",false));
 }

 reset();suspendAtParse();onOnePidMemory=[](DWORD){sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt","["+SleepSteamRecovery::localSecond(fileTimeBase)+"] Game process updated : AppID 2399932135 \"other\", ProcID 99999, IP 0.0.0.0:0\n");};
 {const auto c=select();record("suspend-primary-migration-still-refused",c,denied(c));}
 reset();suspendAtParse();onOnePidMemory=[](DWORD){auto text=readFile(steamRoot+L"\\logs\\gameprocess_log.txt");sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt",text+"["+SleepSteamRecovery::localSecond(fileTimeBase)+"] AppID 2399932135 no longer tracking PID 12932, exit code 0\n");};
 {const auto c=select();record("suspend-final-tracker-invalidation-still-refused",c,denied(c));}
 reset();fixtureCaptureTickHook=[](unsigned call){if(call==8)++generation;};
 {const auto c=select();record("final-checkpoint-generation-change-refused",c,denied(c)&&c.evidence.value("reason","")=="steam-capture-context-changed");}

 return {{"scope","capture-budget-only"},{"cases",rows},{"executed",rows.size()},{"failed",failed},
  {"physicalSleepPerformed",false},{"physicalPreSleepVerified",false},{"completeWakeRecoveryVerified",false}};
}

static void fixtureQueuedWakeContinuation(int mode,const std::function<void(bool,const char*)>& check){
 const bool retry107=mode>=5;
 reset();running=true;inputContextAvailable=true;modernStandby=true;SleepRecoveryAuto::set({{"enabled",true}});
 sleepRecoveryAutoPrepareSuspend();generation=8;tick=1200;sleepRecoveryAutoCaptureSuspend(8);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;
 tick=1500;
 if(retry107)sleepRecoveryAutoRecordKernelWake(8,107,0,5,sgNowFileTime());
 else sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());
 sleepRecoveryAutoArm(8);
 tick=3000;sleepRecoveryAutoTick();check(jobs.size()==1,"first-inspection-not-queued");const auto oldReads=steamReads;
 tick=3100;
 if(retry107)retry=true;else sleepRecoveryAutoRecordKernelWake(8,506,1,-1,sgNowFileTime());
 if(mode==0)job();
 const auto noticesBefore=events.size();
 if(mode==3||mode==4)fixtureFailNextFact=mode==3?"sleep-steam-wake-readiness":"sleep-steam-wake-proof-revoked-before-action";
 bool threw=false;
 try{sleepRecoveryAutoTick();}catch(...){threw=true;}
 const bool injected=fixtureFailNextFact.empty();fixtureFailNextFact.clear();
 check(!threw&&injected,"retirement-journal-failure-interrupted-consumer");
 check(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="wake-proof-wait","unused-cycle-not-parked");
 check(events.size()==noticesBefore+1&&events.back().first=="sleep.recovery-auto"&&
       events.back().second["phase"]=="wake-proof-wait"&&events.back().second["generation"]==8,
       "parked-status-not-published-exactly-once");
 check(steamReads==oldReads&&inputCalls==0&&scopeCalls==0,"old-inspection-performed-work");
 if(retry107){
  check(SleepRecoveryAuto::state.reason=="steam-retry-awaiting-new-final-wake","queued-107-not-parked");
  if(mode==6||mode==7||mode==9){
   retry=false;tick=mode==6?70000:4000;
   auto stale=std::move(jobs.front());jobs.erase(jobs.begin());
   if(mode==6)stale();
   check(!inputCalls&&!scopeCalls&&steamReads==oldReads,"expired-107-worker-ran");
   if(mode==9){
    SleepRecoveryAuto::set({{"enabled",false}});
    tick+=10;sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());
    sleepRecoveryAutoInteractiveResume(8,7,tick);sleepRecoveryAutoPowerReady(8);
    check(!g_sleepRecoveryAutoPending&&!inputCalls&&jobs.empty(),"off-accepted-retired-proof");
    SleepRecoveryAuto::set({{"enabled",true}});
    sleepRecoveryAutoArm(8);sleepRecoveryAutoPowerReady(8);
    check(!g_sleepRecoveryAutoPending&&!inputCalls&&jobs.empty(),"off-on-replayed-retired-proof");
   }
   sleepRecoveryAutoPrepareSuspend();generation=9;tick+=200;sleepRecoveryAutoCaptureSuspend(9);
   while(!jobs.empty())job();
   check(SleepSteamRecovery::capturedFor(9).generation==9,"next-generation-not-captured");
   if(mode==7||mode==9){
    sleepRecoveryAutoArm(9);sleepRecoveryAutoPowerReady(9);sleepRecoveryAutoTick();
    check(!g_sleepRecoveryAutoPending&&jobs.empty()&&!inputCalls,"previous-107-admitted-next-without-proof");
   }
   tick+=300;sleepRecoveryAutoRecordKernelWake(9,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(9);
   sleepRecoveryAutoInteractiveResume(9,7,tick);sleepRecoveryAutoPowerReady(9);
   check(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.generation==9&&SleepRecoveryAuto::state.armed==tick,
         "parked-107-blocked-next-independent-wake");
   tick+=1500;sleepRecoveryAutoTick();check(jobs.size()==1,"next-generation-worker-not-queued");
   if(mode==7||mode==9){
    const auto reads=steamReads;stale();
    check(steamReads==reads&&!inputCalls&&jobs.size()==1&&SleepRecoveryAuto::state.generation==9,
          "retired-107-worker-consumed-independent-wake");
   }
   job();check(inputCalls==1&&!scopeCalls,"next-generation-worker-did-not-restore-once");return;
  }
  tick=3200;sleepRecoveryAutoRecordKernelWake(8,506,20,-1,sgNowFileTime());retry=mode==8;
 }
 tick=mode==2?31500:3500;sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());
 sleepRecoveryAutoInteractiveResume(8,7,tick);sleepRecoveryAutoPowerReady(8);
 if(mode==8){
  check(!g_sleepRecoveryAutoPending&&!inputCalls&&jobs.size()==1,"early-507-bypassed-retry");
  retry=false;SleepRecoveryAuto::powerReady(8);
 }
 sleepRecoveryAutoTick();
 if(mode==2){check(!g_sleepRecoveryAutoPending&&jobs.size()==1,"expired-cycle-requeued");job();check(steamReads==oldReads&&inputCalls==0&&scopeCalls==0,"expired-inspection-performed-work");return;}
 check(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.armed==1500&&jobs.size()==(mode==0?1:2),"new-join-lost-first-budget-or-queue");
 if(mode!=0){job();check(steamReads==oldReads&&inputCalls==0&&scopeCalls==0&&jobs.size()==1,"stale-job-claimed-current-offer");}
 job();check(inputCalls==1&&scopeCalls==0,"new-offer-did-not-restore-once");complete(false);check(inputCalls==1,"new-offer-replayed-return");
}
static json fixtureRunWakeAdmissionCases(){
 json rows=json::array();unsigned failed=0,checks=0;
 const auto check=[&](bool ok,const char* why){++checks;if(!ok)throw std::runtime_error(why);};
 const auto test=[&](const std::string& name,const std::function<void()>& body){const auto count=checks;try{body();rows.push_back({{"name",name},{"passed",true},{"checks",checks-count}});}catch(const std::exception& e){++failed;rows.push_back({{"name",name},{"passed",false},{"checks",checks-count},{"reason",e.what()}});}};
 const auto setup=[&](){reset();running=true;inputContextAvailable=true;modernStandby=true;SleepRecoveryAuto::set({{"enabled",true}});
  sleepRecoveryAutoPrepareSuspend();g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);while(!jobs.empty())job();
  tick=598000;g_powerLifecycle=PowerLifecycle::Ready;};
 const auto component=[&](char part,int reason=5){if(part=='I')sleepRecoveryAutoInteractiveResume(7,7,tick-170);if(part=='C')sleepRecoveryAutoRecordKernelWake(7,507,reason,-1,sgNowFileTime());if(part=='R')sleepRecoveryAutoPowerReady(7);};
 const auto admitted=[&](){return g_sleepRecoveryAutoPending.load()&&SleepRecoveryAuto::state.wakeAdmission.value("status",std::string())=="admitted"&&SleepRecoveryAuto::state.wakeAdmission.value("source",std::string())=="interactive-resume-committed-ready";};
 for(const std::string mode:{"same-app","missing","malformed","float-zero","clear"})test("wake-original-window-overlay-"+mode,[&]{
  setup();steamFocusedApp=2399932135U;foregroundPid=selected.pid;
  contextOverride=[&](json& c){
   auto& focus=c["focus"];focus["overlayPid"]=0;
   if(mode=="same-app")focus["overlayAppid"]=steamFocusedApp;
   if(mode=="missing")focus.erase("overlayAppid");
   if(mode=="malformed")focus["overlayAppid"]="0";
   if(mode=="float-zero")focus["overlayAppid"]=0.0;
  };
  const auto report=SleepSteamRecovery::inspect(7);
  controllersObserved=false;
  const auto disconnected=SleepSteamRecovery::inspect(7);
  controllersObserved=true;
  contextOverride={};
  const auto& input=report.at("steamInputRecovery");
  const bool clear=mode=="clear";
  check(report.at("foreground").at("role")=="original-game"&&report.at("steamRecovery").at("associationVerified")==true,
        "original window or association unavailable");
  check(ymcc::sleepsteam::settleReason(report)==(clear?"":"steam-overlay-focus-active-or-unknown"),"unexpected settling verdict");
  check(input.at("contextMatched")==clear&&input.at("repairable")==false,"overlay reported as matched or actionable");
  const auto& waiting=disconnected.at("steamInputRecovery");
  check(waiting.at("status")=="waiting-controller"&&!waiting.at("contextMatched").get<bool>()&&
        !waiting.at("repairable").get<bool>(),"disconnected controller reported as ready");
  check(waiting.value("windowPreparationRepairable",false)==clear,"overlay allowed window preparation during reconnect");
  if(!clear){
   check(input.at("reason")=="steam-overlay-focus-active-or-unknown","wrong overlay refusal");
   const auto fresh=SleepSteamRecovery::inspect(7);
   check(fresh.at("steamInputRecovery").at("contextMatched")==true&&ymcc::sleepsteam::settleReason(fresh).empty(),
         "clear overlay observation did not restore current context");
  }
  check(!inputCalls&&!scopeCalls&&jobs.empty(),"inspection caused work");
 });
 for(const std::string order:{"ICR","IRC","CIR","CRI","RIC","RCI"})test("win5-reason5-join-order-"+order,[&]{setup();for(char part:order)component(part);check(admitted(),"completed-resume-not-admitted");
  check(SleepRecoveryAuto::state.armed==tick&&SleepRecoveryAuto::state.seenGeneration==7,"wake-budget-not-started-at-join");
  check(fixturePendingWakeCount()==1,"original-engine-not-relayed-on-new-admission");
  check(SleepSteamRecovery::captured.game.pid==selected.pid&&SleepSteamRecovery::captured.game.created==selected.processCreated,"original-instance-replaced");
  check(inputCalls==0&&scopeCalls==0&&jobs.empty(),"proof-collection-performed-actions");
  // A second PBT can precede its 506. Keep the first completed tuple in
  // memory and exercise the real prepared target transfer and wake queue.
  const auto prior=SleepSteamRecovery::capturedFor(7);
  const auto firstArmed=SleepRecoveryAuto::state.armed;
  tick+=2000;const auto boundary=sgNowFileTime();
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
  const auto current=SleepSteamRecovery::capturedFor(8);
  check(current.generation==8&&current.boundaryGeneration==7&&current.powerBoundaryFileTime==boundary&&
        current.game.pid==selected.pid&&current.game.created==selected.processCreated&&
        current.request!=prior.request&&prior.request&&prior.request->revoked,"second-target-not-transferred");
  while(!jobs.empty())job();
  tick+=2000;g_powerLifecycle=PowerLifecycle::Ready;
  const auto receipt=sgNowFileTime()-1700000ULL;
  for(char part:order){
   if(part=='I')sleepRecoveryAutoInteractiveResume(8,7,tick-170);
   if(part=='C')sleepRecoveryAutoRecordKernelWake(8,507,5,-1,sgNowFileTime());
   if(part=='R')sleepRecoveryAutoPowerReady(8);
  }
  check(admitted()&&SleepRecoveryAuto::state.seenGeneration==8&&SleepRecoveryAuto::state.armed>firstArmed&&
        SleepRecoveryAuto::state.wakeAdmission.value("eventFileTime",std::string{})==std::to_string(receipt)&&
        SleepRecoveryAuto::state.wakeAdmission.value("boundaryFileTime",std::string{})==std::to_string(boundary),
        "second-generation-not-joined-to-current-target");
  const auto secondArmed=SleepRecoveryAuto::state.armed;
  ++tick;sleepRecoveryAutoPowerReady(8);sleepRecoveryAutoInteractiveResume(8,7,tick);
  check(fixturePendingWakeCount()==2&&SleepRecoveryAuto::state.armed==secondArmed&&
        !inputCalls&&!scopeCalls&&jobs.empty(),"second-wake-not-relayed-exactly-once");
 });
 for(const int reason:{7,8,28,-1,16777220})test("completed-interactive-wide-reason-"+std::to_string(reason),[&]{setup();component('I');component('R');component('C',reason);check(admitted(),"reason-whitelist-blocked-completed-wake");check(SleepRecoveryAuto::kernelWake.eventFileTime==0,"strict-proof-was-forged");});
 for(const char missing:{'I','C','R'})test(std::string("incomplete-join-no-")+missing,[&]{setup();for(const char part:{'I','C','R'})if(part!=missing)component(part);check(!g_sleepRecoveryAutoPending&&fixturePendingWakeCount()==0,"raw-or-incomplete-proof-armed");});
 test("automatic18-never-substitutes-interactive",[&]{setup();sleepRecoveryAutoInteractiveResume(7,18,tick);component('C');component('R');check(!admitted()&&SleepRecoveryAuto::interactiveResume.eventFileTime==0,"automatic-resume-became-interactive");});
 test("late-s4-event-uses-fresh-interactive-without-rejuvenating-kernel",[&]{setup();const auto late=sgNowFileTime()-160000ULL*10000;sleepRecoveryAutoRecordKernelWake(7,107,0,5,late);
  check(SleepRecoveryAuto::kernelWake.eventFileTime==0,"stale-kernel-accepted-as-fresh");component('R');sleepRecoveryAutoInteractiveResume(7,6,tick);check(admitted(),"late-s4-dynamic-not-admitted");check(SleepRecoveryAuto::state.wakeAdmission["eventFileTime"]==std::to_string(sgNowFileTime()),"s4-fresh-proof-not-pbt");});
 for(bool queued:{false,true})test(queued?"tied-s4-during-first-queue":"tied-s4-before-first-queue",[&]{
  setup();foregroundPid=steamPid;
  g_powerLifecycle=PowerLifecycle::Resuming;
  const auto event=sgNowFileTime();
  const auto epoch=g_sleepRecoveryAutoConfigEpoch.load();
  sleepRecoveryAutoRecordKernelWake(7,507,1,-1,event);
  sleepRecoveryAutoArm(7);
  check(SleepRecoveryAuto::wakeOperationAllows(7,epoch),"initial-507-not-current");
  const auto armed=SleepRecoveryAuto::state.armed;
  if(queued)sleepRecoveryAutoTick();
  const auto offer=SleepRecoveryAuto::state.queuedInitialInspection;
  check(jobs.size()==(queued?1U:0U)&&bool(offer)==queued,"unexpected-pre-upgrade-offer");
  tick+=250;
  sleepRecoveryAutoRecordKernelWake(7,107,0,5,event);
  check(fixtureNativeWake().kernelWake.eventId==107,"tied-107-not-retained");
  check(SleepRecoveryAuto::wakeOperationAllows(7,epoch),"tied-107-stranded-original-507");
  check(SleepRecoveryAuto::state.armed==armed&&SleepRecoveryAuto::state.queuedInitialInspection==offer,
        "tied-107-replaced-wake-budget-or-queue");
  sleepRecoveryAutoTick();
  check(jobs.size()==1,"tied-107-missing-or-duplicate-worker");
  job();
  check(inputCalls==1&&scopeCalls==0,"tied-107-did-not-continue-exactly-once");
  sleepRecoveryAutoRecordKernelWake(7,107,0,5,event);
  sleepRecoveryAutoArm(7);
  check(SleepRecoveryAuto::state.armed==armed&&inputCalls==1&&jobs.empty(),"tied-107-replayed-input");
  tick=armed+60000;
  check(!SleepRecoveryAuto::wakeOperationAllows(7,epoch),"tied-107-extended-time-limit");
 });
 for(bool interactiveFirst:{false,true})test(interactiveFirst?"tied-late-s4-after-interactive":"tied-late-s4-before-interactive",[&]{
  setup();
  const auto late=sgNowFileTime()-160000ULL*10000;
  sleepRecoveryAutoRecordKernelWake(7,507,1,0,late);
  component('R');
  if(interactiveFirst)sleepRecoveryAutoInteractiveResume(7,7,tick);
  check(!g_sleepRecoveryAutoPending&&fixturePendingWakeCount()==0,"expired-507-admitted");
  const auto receipt=sgNowFileTime();
  sleepRecoveryAutoRecordKernelWake(7,107,0,5,late);
  if(!interactiveFirst){
   check(!g_sleepRecoveryAutoPending&&fixturePendingWakeCount()==0,"late-107-without-interactive-admitted");
   sleepRecoveryAutoInteractiveResume(7,7,tick);
  }
  const auto& admission=SleepRecoveryAuto::state.wakeAdmission;
  check(admitted()&&admission["completedEventId"]==107&&admission["completedEventFileTime"]==std::to_string(late)&&
        admission["eventFileTime"]==std::to_string(receipt),"tied-s4-lost-original-completion-or-receipt");
  const auto armed=SleepRecoveryAuto::state.armed;
  tick+=1000;
  sleepRecoveryAutoRecordKernelWake(7,107,0,5,late);
  sleepRecoveryAutoRecordKernelWake(7,507,1,0,late);
  component('R');
  check(!fixtureNativeWake().kernelWake.eventFileTime&&fixtureNativeWake().completedResume.eventId==107,
        "duplicate-rejuvenated-or-downgraded-s4");
  check(fixturePendingWakeCount()==1&&SleepRecoveryAuto::state.armed==armed&&inputCalls==0&&scopeCalls==0,
        "duplicate-rearmed-tied-s4");
 });
 test("entry-intermediate-pbt-can-be-replaced-by-later-real-callback",[&]{setup();tick=1;sleepRecoveryAutoInteractiveResume(7,7,tick);tick=598000;component('C');component('R');check(!admitted(),"entry-intermediate-pbt-authorized-exit");component('I');check(admitted(),"real-later-interactive-callback-lost");});
 test("delayed-gui-callback-keeps-original-receive-time",[&]{setup();sleepRecoveryAutoInteractiveResume(7,7,1);component('C');component('R');check(!admitted()&&SleepRecoveryAuto::interactiveResume.eventFileTime==0,"queued-old-pbt-rejuvenated");});
 test("duplicate-ready-pbt-kernel-do-not-refund-or-relay-again",[&]{setup();for(char part:std::string("ICR"))component(part);const auto armed=SleepRecoveryAuto::state.armed,event=SleepRecoveryAuto::interactiveResume.eventFileTime,epoch=g_sleepRecoveryAutoConfigEpoch.load();tick+=1000;
  for(char part:std::string("RICIR"))component(part);
  check(SleepRecoveryAuto::interactiveResume.eventFileTime>event,"newer-raw-callback-not-observed");
  check(admitted()&&SleepRecoveryAuto::state.armed==armed&&SleepRecoveryAuto::state.wakeAdmission["eventFileTime"]==std::to_string(event)&&SleepRecoveryAuto::wakeOperationAllows(7,epoch),"duplicate-extended-budget-or-replaced-admitted-proof");
  check(fixturePendingWakeCount()==1,"duplicate-relayed-engine-wake");});
 test("new-entry-revokes-queued-read-and-does-not-create-return",[&]{setup();for(char part:std::string("ICR"))component(part);sleepRecoveryAutoTick();check(!jobs.empty(),"first-read-not-queued");++tick;sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime());job();check(inputCalls==0&&scopeCalls==0,"new-sleep-used-old-authority");});
 const char* pendingSuspendCases[]={"pending-suspend-ingress-revokes-already-queued-steam-read",
  "ignored-suspend-reoffers-first-read-within-original-deadline",
  "ignored-suspend-does-not-reoffer-expired-first-read",
  "accepted-suspend-does-not-reoffer-old-generation-first-read"};
 for(int mode=0;mode<4;++mode)test(pendingSuspendCases[mode],[&]{
  setup();for(char part:std::string("ICR"))component(part);
  const auto waitingSince=SleepRecoveryAuto::state.stageSince;
  ++tick;
  sleepRecoveryAutoTick();check(jobs.size()==1,"first-read-not-queued");
  const auto offer=SleepRecoveryAuto::state.queuedInitialInspection;
  const auto armed=SleepRecoveryAuto::state.armed;
  const auto reads=steamReads;
  const auto epoch=g_sleepRecoveryAutoConfigEpoch.load();
  bool checkedAtIngress=false;
  ymcc::sleeppower::Dispatch::Receipt pending;
  g_sleepPowerDispatch.callback(PBT_APMSUSPEND,tick,[&](auto receipt){
   pending=receipt;
   checkedAtIngress=!SleepRecoveryAuto::wakeOperationAllows(7,epoch);
   return false; // Keep the receipt pending while forwarding is unavailable.
  },sgNowFileTime());
  check(g_sleepPowerDispatch.pendingSuspend(),"suspend-ingress-not-pending");
  job();
  const bool readRevoked=steamReads==reads&&inputCalls==0&&scopeCalls==0;
  if(mode) {
   sleepRecoveryAutoTick();
   check(jobs.empty(),"first-read-reoffered-while-suspend-pending");
   if(mode==2)tick=armed+30000;
   if(mode==3){++generation;g_powerLifecycle=PowerLifecycle::Suspended;}
  }
  auto receipt=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,tick);
  g_sleepPowerDispatch.complete(receipt,tick,mode==3?ymcc::sleeppower::Dispatch::SuspendDisposition::Accepted:
      ymcc::sleeppower::Dispatch::SuspendDisposition::Ignored);
  check(checkedAtIngress,"old-wake-authorized-before-suspend-forwarding");
  check(readRevoked,"queued-read-used-old-wake-while-suspend-pending");
  check(SleepRecoveryAuto::state.armed==armed,"pending-suspend-reset-wake-clock");
  if(mode==1)check(SleepRecoveryAuto::state.stageSince==waitingSince,"first-read-did-not-restore-original-wait-stage");
  if(mode)sleepRecoveryAutoTick();
  if(mode==1){
   check(!g_sleepPowerDispatch.pendingSuspend()&&SleepRecoveryAuto::wakeOperationAllows(7,epoch),"ignored-suspend-did-not-restore-original-admission");
   sleepRecoveryAutoTick();
   check(jobs.size()==1&&SleepRecoveryAuto::state.queuedInitialInspection!=offer,"ignored-suspend-did-not-reoffer-first-read");
   job();check(steamReads>reads&&jobs.empty(),"current-first-read-did-not-run-once");
   check(SleepRecoveryAuto::state.armed==armed,"replacement-read-did-not-keep-original-wake-clock");
  }else if(mode){
   check(jobs.empty()&&steamReads==reads&&inputCalls==0&&scopeCalls==0,"stale-first-read-reoffered");
   check(!g_sleepRecoveryAutoPending,"expired-or-replaced-first-read-left-pending");
  }
 });
 for(const bool input:{false,true})test(input?
  "ignored-suspend-before-input-dispatch-revokes-old-inspection":
  "ignored-suspend-before-list-dispatch-revokes-old-inspection",[&]{
  setup();running=input;steamFocusedApp=input?413080U:2399932135U;
  for(char part:std::string("ICR"))component(part);
  ++tick;sleepRecoveryAutoTick();check(jobs.size()==1,"first-read-not-queued");
  bool crossed=false;
  onSteamCall=[&](const auto& operation){
   if(operation!=(input?"sleep.input-resume":"sleep.reconcile"))return;
   ymcc::sleeppower::Dispatch::Receipt pending;
   g_sleepPowerDispatch.callback(PBT_APMSUSPEND,tick,[&](auto receipt){pending=receipt;return false;},sgNowFileTime());
   const auto receipt=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,tick);
   g_sleepPowerDispatch.complete(receipt,tick,ymcc::sleeppower::Dispatch::SuspendDisposition::Ignored);
   crossed=pending.sequence&&!g_sleepPowerDispatch.pendingSuspend();
  };
  job();onSteamCall={};
  check(crossed,"command-admission-boundary-not-reached");
  check(inputCalls==0&&scopeCalls==0,"command-dispatched-from-inspection-crossing-ignored-suspend");
  check(!SleepRecoveryAuto::state.commandInFlight,"command-slot-left-in-flight");
 });
 for(const int mode:{0,1,2})test(mode==2?
  "sent-input-postflight-exception-within-boundary-blocks":mode==1?
  "sent-input-postflight-exception-crossing-suspend-continues-read-only":
  "sent-input-crossing-ignored-suspend-continues-read-only",[&]{
  setup();steamFocusedApp=413080U;for(char part:std::string("ICR"))component(part);
  ++tick;sleepRecoveryAutoTick();check(jobs.size()==1,"first-read-not-queued");
  const auto armed=SleepRecoveryAuto::state.armed,stage=SleepRecoveryAuto::state.stageSince;
  const auto submitted=tick;
  bool crossed=false, postflightThrew=false;
  const auto cross=[&]{
   crossed=true;
   ymcc::sleeppower::Dispatch::Receipt pending;
   g_sleepPowerDispatch.callback(PBT_APMSUSPEND,tick,[&](auto receipt){pending=receipt;return false;},sgNowFileTime());
   const auto receipt=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,tick);
   g_sleepPowerDispatch.complete(receipt,tick,ymcc::sleeppower::Dispatch::SuspendDisposition::Ignored);
  };
  onReturn=[&]{
   if(mode==0){cross();return;}
   onSteamCall=[&](const auto& op){if(op=="sleep.inspect"&&!postflightThrew){
    if(mode==1)cross();
    postflightThrew=true;
    throw std::runtime_error("fixture-postflight-exception");
   }};
  };
  job();onReturn={};onSteamCall={};
  check(crossed==(mode!=2)&&postflightThrew==(mode!=0),"action-postflight-fault-not-reached");
  check(inputCalls==1&&SleepRecoveryAuto::state.inputDispatches==1,"sent-input-charge-lost");
  if(mode==2){
   check(SleepRecoveryAuto::state.phase=="blocked"&&SleepRecoveryAuto::state.reason=="automatic-check-exception"&&
       !SleepRecoveryAuto::state.commandInFlight&&!g_sleepRecoveryAutoPending,"current-postflight-exception-did-not-end-recovery");
   const auto reads=steamReads;
   tick+=ymcc::sleepsteam::kWakePollMs;sleepRecoveryAutoTick();
   check(jobs.empty()&&steamReads==reads&&inputCalls==1&&scopeCalls==0,"current-postflight-exception-reoffered-work");
   return;
  }
  check(SleepRecoveryAuto::get()["phase"]=="settle-wait"&&!SleepRecoveryAuto::state.commandInFlight,"sent-input-left-worker-stuck");
  check(SleepRecoveryAuto::state.armed==armed&&SleepRecoveryAuto::state.stageSince==submitted&&submitted>=stage,"sent-input-reset-wake-clock");
  check(SleepRecoveryAuto::state.receipt.is_null(),"old-action-reply-became-current-receipt");
  running=false;
  tick+=ymcc::sleepsteam::kWakePollMs;sleepRecoveryAutoTick();check(jobs.size()==1,"fresh-read-not-queued");
  job();check(inputCalls==1&&scopeCalls==0,"read-only-continuation-sent-action");
 });
 for(const int mode:{0,1,2,3})test(mode==3?
  "game-lease-release-cannot-reoffer-after-original-wait-expires":mode==2?
  "game-lease-release-discards-inspection-exception-crossing-suspend":mode==1?
  "game-lease-release-discards-inspection-crossing-suspend":
  "game-lease-release-reoffers-queued-inspection-after-ignored-suspend",[&]{
  const bool duringRead=mode==1||mode==2;
  const bool expiresWhilePending=mode==3;
  setup();for(char part:std::string("ICR"))component(part);
  owner={selected.pid,selected.processCreated,true};
  ++tick;sleepRecoveryAutoTick();check(jobs.size()==1,"initial-inspection-not-queued");job();
  check(SleepRecoveryAuto::state.phase=="game-wait","did-not-wait-for-original-sleep-lease");
  const auto armed=SleepRecoveryAuto::state.armed,stage=SleepRecoveryAuto::state.stageSince,due=SleepRecoveryAuto::state.due;
  const auto reason=SleepRecoveryAuto::state.reason;
  const auto reads=steamReads;
  owner={};tick=due;sleepRecoveryAutoTick();check(jobs.size()==1,"lease-release-inspection-not-queued");
  ymcc::sleeppower::Dispatch::Receipt pending;
  const auto ingest=[&]{g_sleepPowerDispatch.callback(PBT_APMSUSPEND,tick,
   [&](auto receipt){pending=receipt;return false;},sgNowFileTime());};
  const auto ignore=[&]{
   const auto receipt=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,tick);
   g_sleepPowerDispatch.complete(receipt,tick,ymcc::sleeppower::Dispatch::SuspendDisposition::Ignored);
  };
  if(duringRead)onSteamCall=[&](const auto& op){if(op=="sleep.inspect"&&!pending.sequence){
   ingest();ignore();
   if(mode==2)throw std::runtime_error("fixture-inspection-exception");
  }};
  else ingest();
  job();onSteamCall={};
  bool heldThroughLastTick=false;
  if(expiresWhilePending){
   tick=armed+29999;
   sleepRecoveryAutoTick();
   heldThroughLastTick=g_sleepPowerDispatch.pendingSuspend()&&g_sleepRecoveryAutoPending&&jobs.empty();
   tick=armed+30000;
  }
  if(!duringRead)ignore();
  check(pending.sequence&&inputCalls==0&&scopeCalls==0&&steamReads==reads+(mode==1?1:0),"lease-release-crossing-used-old-observation");
  check(SleepRecoveryAuto::state.phase=="game-wait"&&SleepRecoveryAuto::state.reason==reason&&
      SleepRecoveryAuto::state.armed==armed&&SleepRecoveryAuto::state.stageSince==stage&&SleepRecoveryAuto::state.due==due,
      "lease-release-inspection-lost-original-wait");
  if(expiresWhilePending){
   check(heldThroughLastTick,"pending-suspend-did-not-hold-inspection-through-last-valid-tick");
   sleepRecoveryAutoTick();sleepRecoveryAutoTick();
   check(!g_sleepRecoveryAutoPending&&jobs.empty()&&steamReads==reads&&inputCalls==0&&scopeCalls==0&&
       SleepRecoveryAuto::state.phase=="blocked"&&SleepRecoveryAuto::state.reason=="steam-original-game-sleep-release-timeout",
       "ignored-suspend-reopened-expired-game-lease-wait");
   return;
  }
  sleepRecoveryAutoTick();sleepRecoveryAutoTick();check(jobs.size()==1,"lease-release-inspection-not-reoffered-once");
  job();check(inputCalls==1&&scopeCalls==0&&SleepRecoveryAuto::state.armed==armed,"fresh-lease-release-inspection-did-not-resume-once");
 });
 const char* inFlightCases[]={"first-read-in-flight-during-pending-suspend", "ignored-suspend-crosses-in-flight-first-read"};
 for(int completed=0;completed<2;++completed)test(inFlightCases[completed],[&]{
  setup();for(char part:std::string("ICR"))component(part);
  const auto armed=SleepRecoveryAuto::state.armed;
  const auto waitingSince=SleepRecoveryAuto::state.stageSince;
  ++tick;
  sleepRecoveryAutoTick();check(jobs.size()==1,"first-read-not-queued");
  ymcc::sleeppower::Dispatch::Receipt pending;
  const auto ignore=[&]{
   const auto receipt=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,tick);
   g_sleepPowerDispatch.complete(receipt,tick,ymcc::sleeppower::Dispatch::SuspendDisposition::Ignored);
  };
  onSteamCall=[&](const std::string& op){
   if(op!="sleep.inspect"||pending)return;
   g_sleepPowerDispatch.callback(PBT_APMSUSPEND,tick,[&](auto receipt){pending=receipt;return false;},sgNowFileTime());
   if(completed)ignore();
  };
  job();onSteamCall={};
  const bool returnedToWait=SleepRecoveryAuto::state.phase=="waiting"&&
      SleepRecoveryAuto::state.armed==armed&&SleepRecoveryAuto::state.stageSince==waitingSince;
  if(!completed)ignore();
  check(bool(pending),"suspend-did-not-cross-first-read");
  check(returnedToWait&&inputCalls==0&&scopeCalls==0,"suspend-crossing-first-read-was-consumed-or-stranded");
  const auto reads=steamReads;
  sleepRecoveryAutoTick();sleepRecoveryAutoTick();
  check(jobs.size()==1,"discarded-first-read-not-requeued-once");
  job();check(steamReads>reads&&jobs.empty()&&SleepRecoveryAuto::state.armed==armed,"replacement-read-did-not-keep-original-wake-clock");
 });
 for(int mode=0;mode<3;++mode)test(mode==0?"queued-wake-worker-arrives-before-parking":mode==1?"queued-wake-worker-cannot-claim-new-offer":"queued-wake-worker-cannot-renew-expired-budget",[&]{fixtureQueuedWakeContinuation(mode,check);});
 test("readiness-log-failure-does-not-interrupt-wake-retirement",[&]{fixtureQueuedWakeContinuation(3,check);});
 test("queued-107-retry-506-final-507",[&]{fixtureQueuedWakeContinuation(5,check);});
 test("parked-107-next-independent-wake",[&]{fixtureQueuedWakeContinuation(6,check);});
 test("parked-107-late-worker-needs-independent-proof",[&]{fixtureQueuedWakeContinuation(7,check);});
 test("parked-107-final-507-before-retry-release",[&]{fixtureQueuedWakeContinuation(8,check);});
 test("parked-107-off-on-new-sleep-only",[&]{fixtureQueuedWakeContinuation(9,check);});
 test("retirement-log-failure-does-not-interrupt-wake-retirement",[&]{fixtureQueuedWakeContinuation(4,check);});
 test("dynamic-proof-expires-from-received-pbt-not-late-join",[&]{setup();component('I');component('C');tick+=59000;component('R');check(admitted(),"still-fresh-late-join-refused");tick+=1001;check(!SleepRecoveryAuto::wakeOperationAllows(7,1),"late-join-extended-proof-lifetime");});
 for(const std::string mode:{"connected","empty","invalid"})test("controller-visibility-"+mode,[&]{
  setup();controllersObserved=mode=="connected";
  if(mode=="invalid")contextOverride=[](json& c){c["controllerListValid"]=false;};
  component('I');component('C');component('R');
  check(admitted(),"controller-observation-missing-wake");
  ++tick;sleepRecoveryAutoTick();check(jobs.size()==1,"controller-observation-missing-worker");job();
  const auto& observations=SleepRecoveryAuto::state.timeline;
  check(!observations.empty(),"controller-observation-missing-report");
  const auto& last=observations.back();
  check(last.at("controllerListValid")==json(mode!="invalid")&&
        last.at("controllerCount")==json(mode=="connected"?1:0),"controller-list-validity-lost");
  if(mode=="connected"){
   auto sample=SleepRecoveryAuto::state.last;
   check(ymcc::sleepsteam::settleReason(sample).empty(),"valid-settle-control");
   sample["steamSessionState"]={{"ready",false},{"reason",""}};
   ymcc::sleepsteam::SettleWindow window;
   for(auto elapsed:{0ULL,15000ULL,30000ULL})
    check(!window.observe(sample,elapsed)&&!window.ready&&window.reason=="steam-session-not-ready",
          "empty-session-reason-cannot-settle");
   sample["steamSessionState"]["reason"]=nullptr;
   check(!window.observe(sample,32000)&&!window.ready&&window.reason=="steam-session-not-ready","null-session-reason");
   sample["steamSessionState"]["reason"]="steam-session-read-not-stable";
   check(!window.observe(sample,34000)&&window.reason=="steam-session-read-not-stable","preserve-specific-rejection");
   sample["steamSessionState"]=SleepRecoveryAuto::state.last.at("steamSessionState");
   check(!window.observe(sample,35000)&&!window.observe(sample,43999)&&window.observe(sample,44000),
         "recovered-session-requires-new-stable-window");
  }else check(SleepRecoveryAuto::state.settling.reason==(mode=="empty"?"steam-controller-reconnect-not-observed":"steam-controller-not-observed"),
              "unavailable-list-must-not-report-disconnect");
 });
 test("stable-readback-keeps-last-poll-inside-interactive-proof",[&]{setup();
  const auto received=tick-1100;
  sleepRecoveryAutoInteractiveResume(7,7,received);component('C');component('R');
  check(admitted(),"reason5-join-missing");const auto armed=SleepRecoveryAuto::state.armed;
  for(const auto elapsed:{0ULL,32000ULL,56000ULL,58000ULL}){
   tick=armed+elapsed;sleepRecoveryAutoTick();check(jobs.size()==1,"expected-single-observation-worker");job();
  }
  check(SleepRecoveryAuto::state.settling.ready,"stable-original-context-missing");
  check(SleepRecoveryAuto::waitMs(tick)==500,"last-poll-missed-original-finalization-edge");
  const auto actions=inputCalls,lists=scopeCalls;
  tick=armed+58500;sleepRecoveryAutoTick();check(jobs.size()==1,"last-observation-not-scheduled");job();
  check(SleepRecoveryAuto::get()["phase"]=="recorded"&&!g_sleepRecoveryAutoPending,"original-context-did-not-settle");
  check(inputCalls==actions&&scopeCalls==lists,"last-read-replayed-an-action");
  tick=received+60000;check(!SleepRecoveryAuto::wakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()),"interactive-proof-deadline-extended");
 });
 for(const bool settleBeforeReply:{true,false})test(settleBeforeReply?
  "live-interactive-verification-discards-reply-crossing-ignored-suspend":
  "live-interactive-verification-holds-while-suspend-awaits-disposition",[&]{setup();
  sleepRecoveryAutoInteractiveResume(7,7,tick-1100);component('C');component('R');
  check(admitted(),"reason5-join-missing");const auto armed=SleepRecoveryAuto::state.armed;
  for(const auto elapsed:{0ULL,32000ULL,56000ULL,58000ULL}){
   tick=armed+elapsed;sleepRecoveryAutoTick();check(jobs.size()==1,"expected-single-observation-worker");job();
  }
  const auto phase=SleepRecoveryAuto::state.phase;
  const auto stage=SleepRecoveryAuto::state.stageSince,due=SleepRecoveryAuto::state.due;
  const auto actions=inputCalls,lists=scopeCalls,reads=steamReads;
  tick=armed+58500;sleepRecoveryAutoTick();check(jobs.size()==1,"last-verification-not-scheduled");
  ymcc::sleeppower::Dispatch::Receipt pending;
  const auto ignoreSuspend=[&]{
   const auto receipt=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,tick);
   g_sleepPowerDispatch.complete(receipt,tick,ymcc::sleeppower::Dispatch::SuspendDisposition::Ignored);
  };
  onSteamCall=[&](const auto& op){if(op=="sleep.inspect"){
   g_sleepPowerDispatch.callback(PBT_APMSUSPEND,tick,[&](auto receipt){pending=receipt;return false;},sgNowFileTime());
   if(settleBeforeReply)ignoreSuspend();
  }};
  job();onSteamCall={};
  check(steamReads==reads+1&&SleepRecoveryAuto::get()["phase"]!="recorded","verification-recorded-stale-reply");
  check(SleepRecoveryAuto::state.phase==phase&&SleepRecoveryAuto::state.stageSince==stage&&
      SleepRecoveryAuto::state.due==due&&SleepRecoveryAuto::state.armed==armed,"verification-replaced-original-wait-clock");
  if(!settleBeforeReply){
   check(SleepRecoveryAuto::waitMs(tick)>0,"pending-ingress-left-verification-worker-spinning");
   sleepRecoveryAutoTick();check(jobs.empty()&&g_sleepRecoveryAutoPending,"pending-ingress-retired-or-reoffered-verification");
   ignoreSuspend();
  }
  sleepRecoveryAutoTick();sleepRecoveryAutoTick();check(jobs.size()==1,"fresh-verification-not-offered-once");
  job();check(steamReads==reads+2&&SleepRecoveryAuto::get()["phase"]=="recorded","fresh-verification-did-not-settle");
  check(inputCalls==actions&&scopeCalls==lists,"verification-replayed-an-action");
 });
 for(const bool terminal:{false,true})test(terminal?
  "queued-terminal-read-reoffers-after-ignored-suspend":
  "queued-verification-reoffers-after-ignored-suspend",[&]{setup();
  sleepRecoveryAutoInteractiveResume(7,7,tick-(terminal?2000:1100));component('C');component('R');
  check(admitted(),"reason5-join-missing");const auto armed=SleepRecoveryAuto::state.armed;
  for(const auto elapsed:{0ULL,32000ULL,56000ULL,57500ULL}){
   tick=armed+elapsed;sleepRecoveryAutoTick();check(jobs.size()==1,"expected-single-observation-worker");job();
  }
  const auto phase=SleepRecoveryAuto::state.phase;
  const auto stage=SleepRecoveryAuto::state.stageSince,due=SleepRecoveryAuto::state.due;
  const auto reads=steamReads,actions=inputCalls,lists=scopeCalls;
  tick=armed+58500;sleepRecoveryAutoTick();check(jobs.size()==1,"observation-not-queued");
  ymcc::sleeppower::Dispatch::Receipt pending;
  g_sleepPowerDispatch.callback(PBT_APMSUSPEND,tick,[&](auto receipt){pending=receipt;return false;},sgNowFileTime());
  job();
  const bool noRead=steamReads==reads;
  const bool sameWait=SleepRecoveryAuto::state.phase==phase&&SleepRecoveryAuto::state.stageSince==stage&&
      SleepRecoveryAuto::state.due==due&&SleepRecoveryAuto::state.armed==armed;
  sleepRecoveryAutoTick();
  const bool noOffer=jobs.empty();
  const auto receipt=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,tick);
  g_sleepPowerDispatch.complete(receipt,tick,ymcc::sleeppower::Dispatch::SuspendDisposition::Ignored);
  check(noRead,"pending-queued-observation-ran");
  check(sameWait,"pending-queued-observation-lost-original-wait");
  check(noOffer,"pending-queued-observation-reoffered");
  sleepRecoveryAutoTick();sleepRecoveryAutoTick();check(jobs.size()==1,"fresh-observation-not-reoffered-once");
  job();check(steamReads==reads+1&&SleepRecoveryAuto::get()["phase"]=="recorded","fresh-observation-did-not-settle");
  check(inputCalls==actions&&scopeCalls==lists,"fresh-observation-replayed-action");
 });
 for(const int mode:{0,1,2,3,4,5,6,7,8,9,10})test("expired-interactive-terminal-observation-"+std::to_string(mode),[&]{setup();
  const bool proofValidAtSubmit=mode>=4&&mode!=9;
  const auto received=tick-(proofValidAtSubmit?1100:2000);
  sleepRecoveryAutoInteractiveResume(7,7,received);component('C');component('R');
  check(admitted(),"reason5-join-missing");const auto armed=SleepRecoveryAuto::state.armed;
  for(const auto elapsed:{0ULL,32000ULL,56000ULL,57500ULL}){
   tick=armed+elapsed;sleepRecoveryAutoTick();check(jobs.size()==1,"expected-single-observation-worker");job();
  }
  const auto actions=inputCalls,lists=scopeCalls,reads=steamReads;
  tick=armed+58500;check(SleepRecoveryAuto::wakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load())==proofValidAtSubmit,"unexpected-proof-at-submit");
  if(mode==2)retry=true;
  sleepRecoveryAutoTick();
  if(mode==2){check(jobs.empty()&&steamReads==reads,"active-sleep-retry-admitted-terminal-read");return;}
  check(jobs.size()==1,"expired-proof-dropped-final-read-only-observation");
  if(mode==4||mode==5){tick=armed+59000;check(!SleepRecoveryAuto::wakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()),"queued-proof-still-allows-write");}
  if(mode==5)sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime());
  if(mode==1){++tick;sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime());}
  if(mode==3)onSteamCall=[](const auto& op){if(op=="sleep.inspect"){++tick;sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime());}};
  if(mode>=6)onSteamCall=[mode,armed](const auto& op){if(op=="sleep.inspect"){
   tick=armed+(mode==8?60000:59000);
   if(mode==7)sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime());
  }};
  if(mode>=9)onSteamCall=[mode,armed](const auto& op){if(op=="sleep.inspect"){
   if(mode==10)tick=armed+59000;
   ymcc::sleeppower::Dispatch::Receipt pending;
   g_sleepPowerDispatch.callback(PBT_APMSUSPEND,tick,[&](auto receipt){pending=receipt;return false;},sgNowFileTime());
   const auto receipt=g_sleepPowerDispatch.forwarded(pending.sequence,pending.type,tick);
   g_sleepPowerDispatch.complete(receipt,tick,ymcc::sleeppower::Dispatch::SuspendDisposition::Ignored);
  }};
  job();check(inputCalls==actions&&scopeCalls==lists,"terminal-read-dispatched-action");
  if(mode>=6){
   check(steamReads==reads+1,"in-flight-observation-repeated-or-lost");
   if(mode==6)check(SleepRecoveryAuto::get()["phase"]=="recorded"&&!g_sleepRecoveryAutoPending,"in-flight-proof-expiry-dropped-terminal-read");
   else check(SleepRecoveryAuto::get()["phase"]!="recorded",mode>=9?
       "terminal-reply-crossed-ignored-suspend":"expired-or-superseded-in-flight-read-was-recorded");
   if(mode>=9){
    onSteamCall={};
    sleepRecoveryAutoTick();sleepRecoveryAutoTick();
    check(jobs.size()==1&&SleepRecoveryAuto::state.armed==armed,"terminal-read-did-not-restore-original-wait");
    job();
    check(steamReads==reads+2&&SleepRecoveryAuto::get()["phase"]=="recorded","fresh-terminal-read-did-not-settle");
    check(inputCalls==actions&&scopeCalls==lists,"fresh-terminal-read-replayed-action");
   }
   return;
  }
  if(mode==1||mode==5){check(steamReads==reads&&SleepRecoveryAuto::get()["phase"]!="recorded","new-sleep-did-not-retire-queued-terminal-read");return;}
  if(mode==3){check(steamReads==reads+1&&SleepRecoveryAuto::get()["phase"]!="recorded","old-terminal-reply-survived-new-sleep");return;}
  check(steamReads==reads+1&&SleepRecoveryAuto::get()["phase"]=="recorded"&&!g_sleepRecoveryAutoPending,"did-not-finish-with-fresh-terminal-read");
 });
 for(int mode=0;mode<4;++mode)test("completed-wake-retains-current-context-"+std::to_string(mode),[&]{setup();component('I');component('C');if(mode==0)retry=true;if(mode==1)g_exitRequested=true;if(mode==2)g_sleepRecoveryAutoEnabled=false;if(mode==3)g_powerLifecycle=PowerLifecycle::Suspended;component('R');check(!g_sleepRecoveryAutoPending,"current-context-cancellation-bypassed");});
 test("prepared-generation-transfer-joins-when-capture-finishes",[&]{reset();running=true;inputContextAvailable=true;modernStandby=true;SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();tick=598000;g_powerLifecycle=PowerLifecycle::Ready;
  sleepRecoveryAutoInteractiveResume(7,7,tick);sleepRecoveryAutoRecordKernelWake(7,507,5,-1,sgNowFileTime());generation=8;sleepRecoveryAutoPowerReady(8);check(!g_sleepRecoveryAutoPending,"uncaptured-generation-armed");sleepRecoveryAutoCaptureSuspend(8);
  check(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.seenGeneration==8,"prepared-transfer-did-not-rejoin");check(SleepSteamRecovery::captured.boundaryGeneration==7&&SleepSteamRecovery::captured.game.pid==selected.pid,"transfer-replaced-original-boundary");check(fixturePendingWakeCount()==1,"capture-completion-lost-original-engine");});
 test("missing-steam-session-reports-why-preparation-produced-no-capture",[&]{
  reset();steamProcessAvailable=false;observerAvailable=false;
  SleepRecoveryAuto::set({{"enabled",true}});
  const auto boundary=sgNowFileTime();generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
  unsigned matches=0;
  for(const auto& [name,data]:facts)if(name=="sleep-steam-boundary-preparation-rejected"){
   ++matches;
   check(data.at("originGeneration")==7&&data.at("generation")==8&&data.at("boundaryFileTime100ns")==boundary,
        "rejection-not-bound-to-original-receipt");
   check(data.at("reason")=="original-target-unavailable"&&data.at("targetSelection").at("reason")=="steam-capture-session-unavailable",
        "rejection-lost-selection-reason");
  }
  check(matches==1,"missing-preparation-rejection-fact");
  check(SleepSteamRecovery::captured.generation==0&&jobs.empty(),"failure-started-work-without-a-captured-target");
 });
 test("capture-preparation-reports-rejected-origin-and-correlates-direct-confirmation",[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto boundary=sgNowFileTime();generation=8;g_powerLifecycle=PowerLifecycle::Resuming;
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  unsigned denied=0,prepared=0,committed=0;
  for(const auto& [name,data]:facts)if(name=="sleep-steam-boundary-preparation-rejected"){
   ++denied;
   check(data.value("reason",std::string{})=="adjacent-generation-not-suspending"&&
         data.value("originGeneration",0)==7&&data.value("generation",0)==8&&
         data.value("boundaryFileTime100ns",0ULL)==boundary,"rejected-origin-receipt-not-correlated");
  }
  check(denied==1&&!SleepSteamRecovery::captureRequest,"missing-admission-rejection-or-started-read");
  g_powerLifecycle=PowerLifecycle::Suspending;
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
  for(const auto& [name,data]:facts){
   if(name=="sleep-steam-boundary-prepared"){
    ++prepared;
    check(data.value("generation",0)==7&&data.value("admittedGeneration",0)==8&&
          data.value("boundaryFileTime100ns",0ULL)==boundary,"prepared-receipt-not-correlated");
   }
   if(name=="sleep-steam-original-captured"){
    ++committed;
    check(data.value("generation",0)==8&&data.value("boundaryGeneration",0)==7&&
          data.value("boundaryFileTime100ns",0ULL)==boundary,"committed-receipt-not-correlated");
   }
  }
  check(prepared==1&&committed==1&&SleepSteamRecovery::capturedFor(8).generation==8,
        "direct-confirmation-missing-current-capture");
 });
 test("confirmed-suspend-joins-in-flight-prepared-capture-with-original-boundary",[&]{
  reset();running=true;inputContextAvailable=true;SleepRecoveryAuto::set({{"enabled",true}});
  generation=7;g_powerLifecycle=PowerLifecycle::Ready;const auto boundary=sgNowFileTime();bool delivered=false;
  onValveRead=[&]{if(delivered)return;delivered=true;generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
   sleepRecoveryAutoCommitPreparedSuspend(8,boundary-1);
   check(SleepSteamRecovery::captureRequest&&SleepSteamRecovery::captureRequest->pendingCaptureGeneration==0,
         "wrong-time-commit-was-retained");
   sleepRecoveryAutoCommitPreparedSuspend(9,boundary);
   check(SleepSteamRecovery::captured.generation==0,"wrong-generation-commit-created-capture");
   check(SleepSteamRecovery::captureRequest&&SleepSteamRecovery::captureRequest->pendingCaptureGeneration==0,
         "wrong-generation-commit-was-retained");
   sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
   check(SleepSteamRecovery::captured.generation==0,"capture-published-before-original-read-completed");
   check(SleepSteamRecovery::captureRequest&&SleepSteamRecovery::captureRequest->pendingCaptureGeneration==8&&
         SleepSteamRecovery::captureRequest->pendingCaptureBoundary==boundary,
         "matching-confirmed-boundary-not-joined-to-in-flight-read");};
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  check(delivered,"prepared-target-read-not-interrupted");
  check(SleepSteamRecovery::captured.generation==8&&SleepSteamRecovery::captured.boundaryGeneration==7&&
        SleepSteamRecovery::captured.powerBoundaryFileTime==boundary&&SleepSteamRecovery::captured.game.pid==selected.pid,
        "late-prepared-target-lost-original-generation-or-boundary");
 });
 const char* readyBeforeCaptureCases[]={"ready-and-507-before-prepared-capture-rejoin",
      "ready-and-507-before-prepared-capture-rejoin-with-worker-first",
      "earlier-worker-before-confirmed-suspend-keeps-original",
      "earlier-worker-after-confirmed-suspend-keeps-original",
      "later-worker-after-confirmed-suspend-keeps-original",
      "9364-button-offset-before-confirmation-keeps-original",
      "9580-button-offset-after-confirmation-keeps-original"};
 for(int order=0;order<7;++order)test(readyBeforeCaptureCases[order],[&]{
  reset();running=true;inputContextAvailable=true;modernStandby=true;SleepRecoveryAuto::set({{"enabled",true}});
  generation=7;g_powerLifecycle=PowerLifecycle::Ready;const auto boundary=sgNowFileTime();bool delivered=false;
  onValveRead=[&]{if(delivered)return;delivered=true;
   generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
   if(order==1)sleepRecoveryAutoCaptureSuspend(8,boundary);
   if(order==2)sleepRecoveryAutoCaptureSuspend(8,boundary-10000);
   // Only the 506-to-PBT offsets are from Win5. Worker order is injected.
   if(order==5)sleepRecoveryAutoCaptureSuspend(8,boundary-(134416257921204627ULL-134416257920870189ULL));
   sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
   if(order==3)sleepRecoveryAutoCaptureSuspend(8,boundary-10000);
   if(order==4){++tick;sleepRecoveryAutoCaptureSuspend(8,boundary+10000);}
   if(order==6)sleepRecoveryAutoCaptureSuspend(8,boundary-(134416381661598988ULL-134416381661286638ULL));
   ++tick;const auto exit=sgNowFileTime();
   ymcc::sleeppower::nativeWakeFacts.kernel(8,507,1,-1,exit,exit);
   g_powerLifecycle=PowerLifecycle::Ready;
   ymcc::sleeppower::nativeWakeFacts.interactive(8,7,tick,tick,exit);
   ymcc::sleeppower::nativeWakeFacts.ready(8);
   sleepRecoveryAutoArm(8);
   sleepRecoveryAutoPowerReady(8);
   check(!g_sleepRecoveryAutoPending,"wake-admitted-before-capture");
  };
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  check(delivered&&SleepSteamRecovery::captured.generation==8&&
        SleepSteamRecovery::captured.powerBoundaryFileTime==boundary,"ready-race-lost-original-capture");
  check(fixtureValveReadCalls==1&&SleepSteamRecovery::capturedFor(8).boundaryGeneration==7&&
        SleepSteamRecovery::capturedFor(8).request&&SleepSteamRecovery::capturedFor(8).game.pid==selected.pid,
        "confirmed-boundary-replaced-by-second-target-read");
  check(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.seenGeneration==8&&
        SleepRecoveryAuto::state.wakeAdmission.value("source",std::string{})=="kernel-power-507-reason-1",
        "late-capture-did-not-rejoin-already-published-wake");
  auto armed=SleepRecoveryAuto::state.armed;++tick;
  sleepRecoveryAutoCommitPreparedSuspend(8,boundary);sleepRecoveryAutoPowerReady(8);
  check(SleepRecoveryAuto::state.armed==armed&&inputCalls==0,"duplicate-offer-reset-budget-or-sent-input");
 });
 for(const std::string mode:{"unknown","late-507","late-107"})test("unknown-platform-broadcast-"+mode,[&]{
  setup();modernStandbyKnown=false;
  sleepRecoveryAutoArm(7);sleepRecoveryAutoPowerReady(7);
  check(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.phase=="wake-proof-wait"&&
        SleepRecoveryAuto::state.seenGeneration!=7,"unknown-platform-admitted-pbt-as-s3");
  if(mode=="unknown"){
   sleepRecoveryAutoTick();
   check(!inputCalls&&!scopeCalls&&jobs.empty(),"unknown-platform-queued-work-without-proof");
   return;
  }
  ++tick;
  if(mode=="late-507")sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());
  else sleepRecoveryAutoRecordKernelWake(7,107,0,5,sgNowFileTime());
  check(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.wakeAdmission.value("source",std::string{})==
        (mode=="late-507"?"kernel-power-507-reason-1":"kernel-power-107-target-5"),
        "unknown-platform-lost-late-kernel-proof");
 });
 const auto deferredCapture=[&](bool confirmed,const std::string& stage){
 test((confirmed?"confirmed-capture-ready-":"deferred-pause-capture-ready-")+stage,[&]{
  std::shared_ptr<SleepSteamRecovery::CaptureRequest> preparing;
  const bool classic=stage=="classic"||stage=="classic-worker-takes";
  reset();running=true;inputContextAvailable=true;modernStandby=!classic;SleepRecoveryAuto::set({{"enabled",true}});
  generation=7;g_powerLifecycle=PowerLifecycle::Ready;
  const auto boundary=sgNowFileTime();bool delivered=false;
  onValveRead=[&]{
   if(delivered)return;
   delivered=true;generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
   preparing=SleepSteamRecovery::captureRequest;
   if(stage=="worker-first")sleepRecoveryAutoCaptureSuspend(8,boundary);
   if(confirmed)sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
   else sleepRecoveryAutoCaptureSuspend(8,boundary);
   if(stage=="confirmation-first")sleepRecoveryAutoCaptureSuspend(8,boundary);
   const auto request=SleepSteamRecovery::captureRequest;
   check(request&&request->pendingCaptureGeneration==8&&request->pendingPreparedOnly==confirmed&&
         request->pendingCaptureBoundary==boundary,"worker-did-not-defer-to-original-read");
   ++tick;const auto exit=sgNowFileTime();
   if(!classic&&!stage.starts_with("no-proof"))ymcc::sleeppower::nativeWakeFacts.kernel(8,507,1,-1,exit,exit);
   g_powerLifecycle=PowerLifecycle::Ready;
   ymcc::sleeppower::nativeWakeFacts.interactive(8,7,tick,tick,exit);
   ymcc::sleeppower::nativeWakeFacts.ready(8);
   sleepRecoveryAutoArm(8);sleepRecoveryAutoPowerReady(8);
   check(g_sleepRecoveryAutoPending.load()==classic,"deferred-worker-armed-before-capture");
   if(confirmed||stage=="dequeued"||stage=="no-proof"||stage=="superseded"){
    // Model the engine taking its initial offer while no target is published.
    const auto control=SteamOriginalRecovery::fixtureControl;
    std::lock_guard<std::mutex> lock(control->mx);
    const auto first=std::find_if(control->pending.begin(),control->pending.end(),[](const auto& item){
     return item.kind==ymcc::steamOriginal::Trigger::Wake&&item.generation==8;
    });
    check(first!=control->pending.end()&&control->deferredWake==8,"no-initial-offer-to-consume");
    control->pending.erase(first);
   }
   if(stage=="superseded"){
    ++tick;const auto next=sgNowFileTime();
    ymcc::sleeppower::nativeWakeFacts.kernel(8,506,1,-1,next,next);
   }
   if(stage=="new-generation")++generation;
   if(stage=="expired")tick+=ymcc::sleepsteam::kWakeObserveLimitMs+1;
  };
  bool workerTook=false;
  if(stage.ends_with("-worker-takes"))fixtureCaptureTickHook=[&](unsigned){
   if(workerTook||!delivered||!SleepSteamRecovery::preparedPending)return;
   workerTook=true;
   sleepRecoveryAutoCaptureSuspend(8,boundary);
  };
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  fixtureCaptureTickHook={};
  if(stage.ends_with("-worker-takes"))check(workerTook,"deferred-worker-not-injected");
  if(stage=="late-confirm")sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
  check(delivered&&fixtureValveReadCalls==1&&!inputCalls&&!scopeCalls,"deferred-worker-reselected-or-acted");
  if(stage=="new-generation"){
   check(!SleepSteamRecovery::preparedPending&&!SleepSteamRecovery::captureRequest&&
         !g_sleepRecoveryAutoPending&&!SleepSteamRecovery::captured.generation,
         "retired-worker-left-prepared-target");
   return;
  }
  const auto original=SleepSteamRecovery::capturedFor(8);
  check(original.powerBoundaryFileTime==boundary&&original.boundaryGeneration==7&&
        original.game.pid==selected.pid&&original.game.created==selected.processCreated,
        "deferred-worker-lost-prepared-target");
  check(preparing&&original.request==preparing&&!preparing->revoked,
        "deferred-worker-replaced-original-request");
  if(stage.starts_with("no-proof")||stage=="superseded"||stage=="expired"){
   check(!g_sleepRecoveryAutoPending,"deferred-worker-admitted-without-current-wake");
   check(!fixturePendingWakeCount(),"unconfirmed-capture-requeued-without-proof");
   return;
  }
  check(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.seenGeneration==8&&
        SleepRecoveryAuto::state.wakeAdmission.value("source",std::string{})==
          (classic?"pbt-resume-suspend-s3":"kernel-power-507-reason-1"),
        "deferred-worker-lost-already-published-ready");
  const auto armed=SleepRecoveryAuto::state.armed;
  check(fixturePendingWakeCount()==1,"deferred-worker-missed-or-duplicated-relay");
  ++tick;sleepRecoveryAutoCommitPreparedSuspend(8,boundary);sleepRecoveryAutoPowerReady(8);
  check(fixturePendingWakeCount()==1&&SleepRecoveryAuto::state.armed==armed&&!inputCalls&&!scopeCalls,
        "deferred-worker-duplicate-renewed-or-replayed");
 });
 };
 for(const auto stage:{"exact","late-confirm","no-proof","superseded","new-generation","dequeued"})
  deferredCapture(false,stage);
 for(const auto stage:{"dequeued","no-proof","superseded","expired","classic","worker-first","confirmation-first",
                       "classic-worker-takes","modern-worker-takes","no-proof-worker-takes"})
  deferredCapture(true,stage);
 test("earlier-worker-between-preparation-and-confirmation-preserves-original",[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto boundary=sgNowFileTime();
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  const auto request=SleepSteamRecovery::captureRequest;
  const auto reads=fixtureValveReadCalls;
  check(request&&SleepSteamRecovery::preparedPending&&reads,"preparation-missing-before-older-worker");
  sleepRecoveryAutoCaptureSuspend(8,boundary-10000);
  check(SleepSteamRecovery::preparedPending&&SleepSteamRecovery::captureRequest==request&&!request->revoked&&
        fixtureValveReadCalls==reads&&!SleepSteamRecovery::capturedFor(8).generation,
        "older-worker-displaced-completed-preparation");
  sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
  const auto original=SleepSteamRecovery::capturedFor(8);
  check(original.request==request&&original.boundaryGeneration==7&&original.powerBoundaryFileTime==boundary&&
        fixtureValveReadCalls==reads,"exact-confirmation-lost-original-after-older-worker");
 });
 const char* confirmedSuspendCases[]={"query-confirmed-suspend-commits-steam-capture-after-early-wake",
      "modern-join-commits-steam-capture-after-early-wake",
      "retry-confirmed-suspend-commits-steam-capture-after-early-wake",
      "retry-confirmed-suspend-retains-existing-original"};
 for(int path=0;path<4;++path)test(confirmedSuspendCases[path],[&]{
  reset();running=true;inputContextAvailable=true;modernStandby=true;SleepRecoveryAuto::set({{"enabled",true}});
  const bool retainOriginal=path==3;
  const auto originalBoundary=sgNowFileTime();
  if(retainOriginal){
   sleepRecoveryAutoPrepareSuspend(originalBoundary,generation,PowerLifecycle::Ready);
   ++generation;
   g_powerLifecycle=PowerLifecycle::Suspending;
   sleepRecoveryAutoCommitPreparedSuspend(generation,originalBoundary);
   check(SleepSteamRecovery::captured.generation==generation&&
         SleepSteamRecovery::captured.powerBoundaryFileTime==originalBoundary&&
         SleepSteamRecovery::captured.request,"retry-original-precondition");
   ++tick;
  }
  g_powerLifecycle=PowerLifecycle::Suspended;
  const auto admittedGeneration=currentPowerGeneration();
  const auto originalRequest=SleepSteamRecovery::captured.request;
  const struct { ULONGLONG fileTime100ns; } powerReceipt{sgNowFileTime()};
  const auto prepareSteamSuspend=[&]{sleepRecoveryAutoPrepareSuspend(powerReceipt.fileTime100ns,admittedGeneration,PowerLifecycle::Suspending);};
  const auto powerConsumer=[](const char*,auto&& work){work();};
  bool woke=false;
  onValveRead=[&]{if(woke)return;woke=true;++tick;const auto exit=sgNowFileTime();
   ymcc::sleeppower::nativeWakeFacts.kernel(admittedGeneration,507,1,-1,exit,exit);
   g_powerLifecycle=PowerLifecycle::Ready;
   ymcc::sleeppower::nativeWakeFacts.interactive(admittedGeneration,7,tick,tick,exit);
   ymcc::sleeppower::nativeWakeFacts.ready(admittedGeneration);
   sleepRecoveryAutoArm(admittedGeneration);
   sleepRecoveryAutoPowerReady(admittedGeneration);
  };
  const auto steamSuspendOriginGeneration=admittedGeneration;
  if(path==0){
   __QUERY_STEAM_TAIL__
  }else if(path==1){
   __MODERN_STEAM_TAIL__
  }else{
   __RETRY_STEAM_TAIL__
  }
  if(retainOriginal){
   check(!woke&&SleepSteamRecovery::captured.generation==admittedGeneration&&
         SleepSteamRecovery::captured.powerBoundaryFileTime==originalBoundary&&
         SleepSteamRecovery::captured.request==originalRequest,
         "retry-did-not-retain-existing-original");
   return;
  }
  check(woke,"wake-did-not-cross-preparation");
  check(SleepSteamRecovery::captured.generation==admittedGeneration&&
        SleepSteamRecovery::captured.powerBoundaryFileTime==powerReceipt.fileTime100ns,
        "prepared-original-left-uncommitted");
  check(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.seenGeneration==admittedGeneration&&inputCalls==0,
        "confirmed-capture-did-not-rejoin-existing-wake-proof");
 });
 test("new-sleep-generation-retires-in-flight-confirmed-preparation",[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto boundary=sgNowFileTime();bool delivered=false;
  onValveRead=[&]{if(delivered)return;delivered=true;
   generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
   sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
   check(SleepSteamRecovery::captureRequest&&SleepSteamRecovery::captureRequest->pendingCaptureGeneration==8,
         "confirmed-boundary-missing-before-successor");
   generation=9;
  };
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  check(delivered,"successor-did-not-cross-original-read");
  check(!SleepSteamRecovery::preparedPending&&!SleepSteamRecovery::captureRequest,
        "superseded-preparation-still-published");
  check(!SleepSteamRecovery::captured.generation&&jobs.empty()&&!g_sleepRecoveryAutoPending,
        "superseded-preparation-started-recovery");
 });
 for(const std::string prior:{"unfinished","unconfirmed","worker"})
 test("successor-confirmed-suspend-replaces-"+prior+"-prior-preparation",[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto first=sgNowFileTime();bool nested=false;
  onValveRead=[&]{if(nested)return;nested=true;
   generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
   if(prior=="unfinished")sleepRecoveryAutoCommitPreparedSuspend(8,first);
   if(prior=="worker")sleepRecoveryAutoCaptureSuspend(8,first);
   const auto previous=SleepSteamRecovery::captureRequest;
   tick+=5000;const auto second=sgNowFileTime();generation=9;
   sleepRecoveryAutoPrepareSuspend(second,8,PowerLifecycle::Ready);
   sleepRecoveryAutoCommitPreparedSuspend(9,second);
   check(previous->revoked,"new-confirmed-suspend-left-prior-read-authorized");
   check(SleepSteamRecovery::captured.generation==9&&SleepSteamRecovery::captured.powerBoundaryFileTime==second,
         "new-confirmed-suspend-lost-own-boundary");
  };
  sleepRecoveryAutoPrepareSuspend(first,7,PowerLifecycle::Ready);
  check(nested&&SleepSteamRecovery::captured.generation==9&&SleepSteamRecovery::captured.boundaryGeneration==8,
        "old-read-return-overwrote-successor-capture");
 });
 for(const std::string stage:{"prepared","committed","config"})test("stale-capture-before-lock-preserves-"+stage,[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  const auto first=sgNowFileTime();
  ULONGLONG next=0;unsigned reads=0;
  std::shared_ptr<SleepSteamRecovery::CaptureRequest> successor;
  fixtureCaptureTickHook=[&](unsigned call){
   if(call!=1)return;
   tick+=5000;next=sgNowFileTime();
   if(stage=="config"){
    SleepRecoveryAuto::set({{"enabled",false}});
    SleepRecoveryAuto::set({{"enabled",true}});
   }else ++generation;
   sleepRecoveryAutoPrepareSuspend(next,generation-1,PowerLifecycle::Ready);
   successor=SleepSteamRecovery::captureRequest;
   if(stage=="committed")sleepRecoveryAutoCommitPreparedSuspend(generation,next);
   reads=fixtureValveReadCalls;
  };
  SleepSteamRecovery::captureSuspend(8,{},first);
  fixtureCaptureTickHook={};
  check(next&&successor&&reads,"successor-not-staged-during-capture-admission");
  check(!successor->revoked&&SleepSteamRecovery::captureRequest==successor,
        "stale-capture-revoked-successor-before-lock");
  check(fixtureValveReadCalls==reads,"stale-capture-reread-target-after-successor");
  sleepRecoveryAutoCommitPreparedSuspend(generation,next);
  const auto current=SleepSteamRecovery::capturedFor(generation);
  check(current.request==successor&&current.powerBoundaryFileTime==next&&
        current.boundaryGeneration==generation-1,"successor-original-not-available-after-stale-capture");
 });
 for(const std::string stage:{"newer","same","older","continuation"})test("fallback-in-flight-next-suspend-"+stage,[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  const auto first=sgNowFileTime();
  const auto next=stage=="same"?first:stage=="older"?first-1:first+10000;
  bool delivered=false;
  onValveRead=[&]{
   if(delivered)return;
   delivered=true;
   const auto prior=SleepSteamRecovery::captureRequest;
   generation=9;++tick;
   sleepRecoveryAutoPrepareSuspend(next,8,stage=="continuation"?PowerLifecycle::Suspending:PowerLifecycle::Ready);
   sleepRecoveryAutoCommitPreparedSuspend(9,next);
   check(prior&&prior->revoked==(stage=="newer"),"fallback-ownership-not-bound-to-next-ready-boundary");
  };
  SleepSteamRecovery::captureSuspend(8,{},first);
  const auto current=SleepSteamRecovery::capturedFor(9);
  check(delivered&&!SleepSteamRecovery::capturePreparing&&!SleepSteamRecovery::preparedPending,
        "fallback-return-left-next-request-unsettled");
  if(stage=="newer"){
   check(current.generation==9&&current.boundaryGeneration==8&&current.powerBoundaryFileTime==next&&
         current.game.pid==selected.pid,"fallback-return-lost-next-sleep-target");
   const auto before=jobs.size();
   sleepRecoveryAutoCommitPreparedSuspend(9,next);
   check(jobs.size()==before&&SleepSteamRecovery::capturedFor(9).request==current.request,"successor-commit-repeated");
  }else check(!current.generation&&jobs.empty(),"fallback-promoted-without-new-ready-boundary");
 });
 test("fallback-capture-cannot-publish-after-generation-retired",[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  onValveRead=[] {generation=9;};
  SleepSteamRecovery::captureSuspend(8,{},sgNowFileTime());
  check(generation==9,"generation-did-not-change-during-target-read");
  check(!SleepSteamRecovery::captured.generation&&jobs.empty()&&!SleepSteamRecovery::capturePreparing,
        "retired-capture-published-or-left-preparation-busy");
 });
 for(const std::string stage:{"reading","prepared","committed","fallback-reading","fallback-committed"})
 test("older-adjacent-prepare-preserves-current-"+stage,[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto oldBoundary=sgNowFileTime();
  ++tick;const auto currentBoundary=sgNowFileTime();
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  bool injected=false;
  const auto delayed=[&]{
   if(injected)return;
   injected=true;
   const auto owner=SleepSteamRecovery::captureRequest;
   const auto reads=fixtureValveReadCalls;
   sleepRecoveryAutoPrepareSuspend(oldBoundary,7,PowerLifecycle::Ready);
   check(owner&&!owner->revoked&&owner==SleepSteamRecovery::captureRequest&&fixtureValveReadCalls==reads,
         "older-preparation-replaced-current-owner");
  };
  if(stage=="reading"||stage=="fallback-reading")onValveRead=delayed;
  if(stage.starts_with("fallback-"))SleepSteamRecovery::captureSuspend(8,{},currentBoundary);
  else{
   sleepRecoveryAutoPrepareSuspend(currentBoundary,8,PowerLifecycle::Suspending);
   if(stage=="prepared")delayed();
   sleepRecoveryAutoCommitPreparedSuspend(8,currentBoundary);
  }
  if(stage=="committed"||stage=="fallback-committed")delayed();
  const auto original=SleepSteamRecovery::capturedFor(8);
  check(injected&&original.powerBoundaryFileTime==currentBoundary&&original.boundaryGeneration==8&&
        original.game.pid==selected.pid&&original.game.created==selected.processCreated,
        "late-adjacent-preparation-lost-current-game");
 });
 for(const std::string source:{"worker","confirmed","successor","adjacent-worker","adjacent-confirmed"})
 test("pending-capture-handoff-"+source,[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto first=sgNowFileTime();
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  const bool successor=source=="successor";
  bool injected=false;
  std::shared_ptr<SleepSteamRecovery::CaptureRequest> owner;
  ULONGLONG next=0;
  onValveRead=[&]{
   if(owner)return;
   owner=SleepSteamRecovery::captureRequest;
   if(source.ends_with("worker"))sleepRecoveryAutoCaptureSuspend(8,first);
   else sleepRecoveryAutoCommitPreparedSuspend(8,first);
  };
  fixtureCaptureTickHook=[&](unsigned){
   if(!owner||injected||!SleepSteamRecovery::preparedPending)return;
   injected=true;
   ++tick;next=sgNowFileTime();
   if(successor)++generation;
   if(source.starts_with("adjacent-"))sleepRecoveryAutoPrepareSuspend(next,7,PowerLifecycle::Ready);
   else sleepRecoveryAutoPrepareSuspend(next,8,successor?PowerLifecycle::Ready:PowerLifecycle::Suspending);
   sleepRecoveryAutoCommitPreparedSuspend(generation,next);
  };
  sleepRecoveryAutoPrepareSuspend(first,7,PowerLifecycle::Ready);
  fixtureCaptureTickHook={};
  const auto current=SleepSteamRecovery::capturedFor(generation);
  check(injected&&owner&&current.request,"missing-deferred-capture-handoff");
  check(!current.request->pendingCaptureGeneration&&!current.request->pendingCaptureBoundary&&
        !current.request->pendingPreparedOnly&&!SleepSteamRecovery::preparedPending,
        "completed-capture-retained-deferred-claim");
  check(owner->revoked==successor&&(owner!=current.request)==successor&&
        fixtureValveReadCalls==1u+unsigned(successor),"deferred-confirmation-lost-in-handoff");
  check(current.powerBoundaryFileTime==(successor?next:first)&&current.boundaryGeneration==(successor?8u:7u),
        "deferred-confirmation-wrong-boundary");
 });
 for(const std::string order:{"older","duplicate","newer","confirmed","worker"})
 test("current-origin-during-read-"+order,[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto boundary=sgNowFileTime();
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  const bool newer=order=="newer";
  const auto incoming=order=="older"?boundary-1:order=="duplicate"?boundary:boundary+10000;
  std::shared_ptr<SleepSteamRecovery::CaptureRequest> first;
  onValveRead=[&]{
   if(first)return;
   first=SleepSteamRecovery::captureRequest;
   if(order=="confirmed")sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
   if(order=="worker")sleepRecoveryAutoCaptureSuspend(8,boundary);
   ++tick;
   sleepRecoveryAutoPrepareSuspend(incoming,8,PowerLifecycle::Suspending);
   sleepRecoveryAutoCommitPreparedSuspend(8,incoming);
  };
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
  const auto current=SleepSteamRecovery::capturedFor(8);
  check(first&&current.request&&first->revoked==newer&&(current.request!=first)==newer&&
        fixtureValveReadCalls==1u+unsigned(newer),"current-origin-read-owner-out-of-order");
  check(current.powerBoundaryFileTime==(newer?incoming:boundary)&&current.boundaryGeneration==(newer?8u:7u)&&
        current.game.pid==selected.pid&&current.game.created==selected.processCreated,
        "current-origin-read-lost-boundary");
 });
 for(const std::string order:{"older","duplicate","newer"})
 test("current-origin-before-commit-"+order,[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto boundary=sgNowFileTime();
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  const auto prior=SleepSteamRecovery::captureRequest;
  const auto reads=fixtureValveReadCalls;
  check(prior&&SleepSteamRecovery::preparedPending&&reads,"missing-adjacent-preparation");
  ++tick;
  const bool newer=order=="newer";
  const auto incoming=newer?sgNowFileTime():order=="older"?boundary-1:boundary;
  sleepRecoveryAutoPrepareSuspend(incoming,8,PowerLifecycle::Suspending);
  sleepRecoveryAutoCommitPreparedSuspend(8,incoming);
  sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
  const auto current=SleepSteamRecovery::capturedFor(8);
  check(current.request&&prior->revoked==newer&&(current.request!=prior)==newer&&
        fixtureValveReadCalls==reads+unsigned(newer),"current-origin-displaced-original-preparation");
  check(current.powerBoundaryFileTime==(newer?incoming:boundary)&&current.boundaryGeneration==(newer?8u:7u)&&
        current.game.pid==selected.pid&&current.game.created==selected.processCreated,
        "current-origin-lost-prepared-boundary");
 });
 for(const std::string order:{"older","duplicate","newer"})
 test("adjacent-origin-after-commit-"+order,[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto boundary=sgNowFileTime();
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
  const auto prior=SleepSteamRecovery::capturedFor(8);
  const auto reads=fixtureValveReadCalls;
  check(prior.request&&prior.boundaryGeneration==7&&prior.powerBoundaryFileTime==boundary,
        "missing-initial-adjacent-capture");
  ++tick;
  const bool newer=order=="newer";
  const auto incoming=newer?sgNowFileTime():order=="older"?boundary-1:boundary;
  sleepRecoveryAutoPrepareSuspend(incoming,7,PowerLifecycle::Ready);
  sleepRecoveryAutoCommitPreparedSuspend(8,incoming);
  const auto current=SleepSteamRecovery::capturedFor(8);
  check(current.request&&prior.request->revoked==newer&&(current.request!=prior.request)==newer&&
        fixtureValveReadCalls==reads+unsigned(newer),"adjacent-commit-owner-replaced-out-of-order");
  check(current.powerBoundaryFileTime==(newer?incoming:boundary)&&current.boundaryGeneration==7&&
        current.game.pid==selected.pid&&current.game.created==selected.processCreated,
        "adjacent-commit-lost-boundary-or-identity");
 });
 test("new-confirmed-suspend-replaces-older-completed-preparation",[&]{
  reset();running=true;SleepRecoveryAuto::set({{"enabled",true}});
  const auto oldBoundary=sgNowFileTime();
  sleepRecoveryAutoPrepareSuspend(oldBoundary,7,PowerLifecycle::Ready);
  const auto previous=SleepSteamRecovery::captureRequest;
  check(previous&&SleepSteamRecovery::preparedPending,"initial-preparation-missing");
  generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  sleepRecoveryAutoPrepareSuspend(oldBoundary,7,PowerLifecycle::Ready);
  check(SleepSteamRecovery::captureRequest==previous,"same-boundary-preparation-repeated");
  tick+=5000;const auto newBoundary=sgNowFileTime();
  sleepRecoveryAutoPrepareSuspend(newBoundary,7,PowerLifecycle::Suspending);
  check(SleepSteamRecovery::captureRequest==previous,"non-Ready-origin-replaced-preparation");
  sleepRecoveryAutoPrepareSuspend(newBoundary,7,PowerLifecycle::Ready);
  check(previous->revoked&&SleepSteamRecovery::prepared.powerBoundaryFileTime==newBoundary,
        "older-completed-preparation-blocked-confirmed-boundary");
  sleepRecoveryAutoCommitPreparedSuspend(8,oldBoundary);
  check(!SleepSteamRecovery::captured.generation,"old-confirmation-consumed-new-preparation");
  sleepRecoveryAutoCommitPreparedSuspend(8,newBoundary);
  check(SleepSteamRecovery::captured.generation==8&&SleepSteamRecovery::captured.powerBoundaryFileTime==newBoundary,
        "matching-confirmation-did-not-consume-replacement");
 });
 return {{"selection","wake-admission-only"},{"tests",rows.size()},{"checks",checks},{"failed",failed},{"passed",failed==0},{"cases",rows},{"fullSuiteExecuted",false},{"physicalSleepPerformed",false},{"inputAndContinueVerified",false}};
}
static void fixtureRunSharedAccountCases(){
 reset();SleepRecoveryAuto::set({{"enabled",true}});generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
 const auto boundary=sgNowFileTime();
 sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
 assert(SleepSteamRecovery::preparedPending);
 sleepRecoveryAutoCommitPreparedSuspend(8,boundary-1);
 assert(SleepSteamRecovery::captured.generation==0&&jobs.empty());
 sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
 assert(SleepSteamRecovery::captured.generation==8&&SleepSteamRecovery::captured.boundaryGeneration==7);
 assert(SleepSteamRecovery::captured.powerBoundaryFileTime==boundary&&SleepSteamRecovery::captured.game.pid==selected.pid);
 const auto queuedReads=jobs.size();
 sleepRecoveryAutoCommitPreparedSuspend(8,boundary);
 assert(SleepSteamRecovery::captured.generation==8&&jobs.size()==queuedReads);
 pass("confirmed suspend commits only the exact prepared original to the successor boundary once");
 reset();SleepRecoveryAuto::set({{"enabled",true}});generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
 sleepRecoveryAutoCommitPreparedSuspend(8,sgNowFileTime());
 assert(SleepSteamRecovery::captured.generation==0&&jobs.empty());
 pass("confirmed suspend with no exact prepared original cannot invent a new game target");
 // Exercise the production session() replacement against the published pure
 // epoch predicate. These subcases extend this original R27 selector only.
 for(int mode=0;mode<8;++mode){
  reset();
  if(mode==0)observerAvailable=false;
  if(mode==1)observerRootUnreadable=true;
  if(mode==2){registryAccountUnavailable=true;}
  if(mode==3){g_steamSettingsObserver.identitySnapshot();observerReceiptFrozen=true;++steamCreated;}
  if(mode==4)onObserverReceiptRead=[](unsigned n){if(n==2)++steamCreated;};
  if(mode==5)onObserverReceiptRead=[](unsigned n){if(n==2)registryAccountOverride=43;};
  if(mode==6)onObserverReceiptRead=[](unsigned n){if(n==2&&g_steamSettingsObserver.cached){auto copy=std::make_shared<ymcc::steamsession::IdentitySnapshot>(*g_steamSettingsObserver.cached);++copy->revision;g_steamSettingsObserver.cached=copy;}};
  const auto session=SleepSteamRecovery::session();
  assert(privateSessionRegistryReads==0&&sessionDiscoveryCalls==0&&inputCalls==0&&scopeCalls==0);
  if(mode<6)assert(!SleepSteamRecovery::validSession(session));
  else assert(SleepSteamRecovery::validSession(session)&&session.pid==steamPid&&session.created==steamCreated&&session.account==42);
  if(mode==0||mode==1||mode==3)assert(g_steamSettingsObserver.refreshes>0);
 }
 std::cout << "SHARED_RECEIPT_BOUNDARIES=8 private-session-registry-reads=0\n";

 // R27: execute the production main.cpp request wrapper, not a mock account gate.
 reset();running=true;inputContextAvailable=true;registrySteamPid=selected.pid;registryAccountOverride=99;
 begin();assert(SleepSteamRecovery::captured.client.account==42&&SleepSteamRecovery::captured.client.liveAccountPinned&&sessionDiscoveryCalls==1);
 job();assert(inputCalls==1&&scopeCalls==0&&lastInputRequest["sleepSessionProcess"]["pid"]==steamPid&&lastInputRequest["account"]==42);
 assert(SleepSteamRecovery::captured.client.foreignRegistryAccountIgnored&&!SleepRecoveryAuto::state.receipt.value("healthVerified",false));
 pass("foreign game registry PID/account and corrupt observer account bind only the verified Steam UI account; actual wrapper admits original-game resume");
 reset();registrySteamPid=selected.pid;registryAccountOverride=99;SleepRecoveryAuto::set({{"enabled",true}});
 SleepSteamRecovery::prepareSuspend();const auto pinned=SleepSteamRecovery::prepared.client;assert(pinned.account==42&&sessionDiscoveryCalls==1);
 steamAccount=43;SleepSteamRecovery::prepareSuspend();g_powerLifecycle=PowerLifecycle::Suspending;SleepSteamRecovery::captureSuspend(7);
 SleepSteamRecovery::captureSuspend(7);assert(sessionDiscoveryCalls==1&&SleepSteamRecovery::captured.client.account==42&&SleepSteamRecovery::liveAccountSession.account==42);
 while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Resuming;
 auto pinnedRead=SleepSteamRecovery::inspect(7);assert(!pinnedRead["steam"]["ok"].get<bool>()&&inputCalls==0&&scopeCalls==0&&sessionDiscoveryCalls==1);
 pass("duplicate preparation and queued capture preserve the earliest account; actual UI account change is rejected without wake discovery");
 for(int mode=0;mode<9;++mode){reset();registrySteamPid=selected.pid;registryAccountOverride=99;
   auto client=SleepSteamRecovery::prepareSession();assert(client.account==42&&sessionDiscoveryCalls==1);
   json witness={{"pid",client.pid},{"created",std::to_string(client.created)},{"root",W2U(client.root)}};
   if(mode==0)witness["pid"]=selected.pid;
   if(mode==1)witness["created"]=std::to_string(client.created+1);
   if(mode==2)witness["root"]=W2U(client.root+L"-wrong");
   if(mode==3)steamCreated++;
   if(mode==4)steamPid++;
   if(mode==5)steamAccount=43;
   if(mode==6)steamProcessAvailable=false;
   if(mode==7)witness["created"]="+"+std::to_string(client.created);
   if(mode==8)witness["pid"]=0U;
   auto denied=steamLiveRequest(42,{{"operation","sleep.inspect"},{"appids",json::array()},{"sleepSessionProcess",witness}});
   assert(!denied.value("ok",true)&&!denied.value("mutated",true)&&inputCalls==0&&scopeCalls==0&&sessionDiscoveryCalls==1);
 }
 pass("production wrapper rejects foreign PID, wrong birth/root, restart/account switch, exited Steam and malformed witness");
 for(int mode=0;mode<8;++mode){reset();registrySteamPid=selected.pid;registryAccountOverride=99;
   if(mode==0)steamAccount=0;
   if(mode==1)steamReadFailure="live-timeout";
   if(mode==2)sessionReadMalformed=true;
   if(mode==3)onSteamCall=[](const auto& op){if(op=="sleep.session.inspect")steamCreated++;};
   if(mode==4)onSteamCall=[](const auto& op){if(op=="sleep.session.inspect")registrySteamPid=steamPid;};
   if(mode==5)onSteamCall=[](const auto& op){if(op=="sleep.session.inspect")g_powerLifecycle=PowerLifecycle::Resuming;};
   if(mode==6)onSteamCall=[](const auto& op){if(op=="sleep.session.inspect")generation++;};
   if(mode==7)onSteamCall=[](const auto& op){if(op=="sleep.session.inspect")g_sleepRecoveryAutoConfigEpoch++;};
   auto failed=SleepSteamRecovery::prepareSession();assert(!SleepSteamRecovery::validSession(failed)&&!SleepSteamRecovery::liveAccountSession.liveAccountPinned);
 }
 pass("zero/mutating/unavailable UI discovery and process/registry/wake/generation/epoch swap never pin a replacement account");
 for(auto lifecycle:{PowerLifecycle::Resuming,PowerLifecycle::Suspended}){reset();registrySteamPid=selected.pid;registryAccountOverride=99;g_powerLifecycle=lifecycle;
   auto unbound=SleepSteamRecovery::prepareSession();assert(!SleepSteamRecovery::validSession(unbound)&&sessionDiscoveryCalls==0);
 }
 pass("unbound resumed or suspended client cannot discover or adopt an account");
 reset();registrySteamPid=selected.pid;registryAccountOverride=99;auto client=SleepSteamRecovery::prepareSession();g_powerLifecycle=PowerLifecycle::Resuming;
 assert(SleepSteamRecovery::prepareSession().account==42&&sessionDiscoveryCalls==1);registryAccountOverride=101;
 assert(SleepSteamRecovery::session().account==42&&SleepSteamRecovery::sameSession(client));
 auto ordinary=steamLiveRequest(42,{{"operation","overlay.get"},{"sleepSessionProcess",{{"pid",steamPid},{"created",std::to_string(steamCreated)},{"root",W2U(steamRoot)}}}});
 assert(!ordinary.value("ok",true)&&ordinary["reason"]=="steam-account-changed");
 assert(!steamLiveRequest(0,{{"operation","sleep.session.inspect"}}).value("ok",true));
 pass("pinned fallback account survives foreign registry noise; ordinary feature gates and required process witness remain enforced");
 reset();registrySteamPid=selected.pid;registryAccountOverride=99;SleepSteamRecovery::prepareSuspend();SleepSteamRecovery::captureSuspend(7);
 assert(sessionDiscoveryCalls==0&&inputCalls==0&&scopeCalls==0);pass("disabled owner performs no account discovery or recovery actions");
 reset();registrySteamPid=selected.pid;registryAccountOverride=99;auto readClient=SleepSteamRecovery::prepareSession();
 steamReadFailure="live-transport-uncertain";auto noWrite=SleepSteamRecovery::liveRequest(readClient,{{"operation","sleep.inspect"},{"appids",json::array()}});
 assert(!noWrite.value("ok",true)&&!noWrite.value("mutated",true)&&noWrite["reason"]=="live-read-unavailable");
 pass("bounded sleep account and inspection reads preserve fixed read-only transport uncertainty mapping");

 reset();running=false;inputContextAvailable=true;registrySteamPid=selected.pid;registryAccountOverride=99;SleepRecoveryAuto::set({{"enabled",true}});
 g_powerLifecycle=PowerLifecycle::Suspending;SleepSteamRecovery::captureSuspend(7);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;
 auto boundInspection=SleepSteamRecovery::inspect(7);auto listReceipt=SleepSteamRecovery::reconcile(boundInspection,7,g_sleepRecoveryAutoConfigEpoch);
 assert(listReceipt.value("accepted",false)&&scopeCalls==1&&sessionDiscoveryCalls==1&&SleepSteamRecovery::captured.client.account==42);
 pass("foreign registry account also permits exact same-session native list rescope through the production wrapper without invented Running state");
 reset();json exactWitness={{"pid",steamPid},{"created",std::to_string(steamCreated)},{"root",W2U(steamRoot)+"/"}};
 auto normalizedRead=steamLiveRequest(42,{{"operation","sleep.inspect"},{"appids",json::array()},{"sleepSessionProcess",exactWitness}});
 assert(normalizedRead.value("ok",false)&&!normalizedRead.value("mutated",true));
 pass("normalized install-root separators keep the same verified Steam birth/image witness");
}
static void fixtureRunDenseTrackerConsumers(){
 using namespace ymcc::sleepsteam;
 {
  // All five production wrappers, with filesystem/OS/CDP mocks only.
  for(int ending=0;ending<4;++ending){
   reset();running=true;inputContextAvailable=true;pidWindowExists=true;
   const auto original=selected;const auto at=SleepSteamRecovery::localSecond(original.processCreated);
   const std::string add="["+at+"] AppID 10307630032478011392 adding PID "+std::to_string(original.pid)+" as a tracked process \"\""+W2U(original.path)+"\"\"\n";
   std::string dense;for(unsigned i=0;i<20001;++i)dense+="["+at+"] unrelated observation\n";dense+=add;
   const std::string primary="["+SleepSteamRecovery::localSecond(fileTimeBase)+"] Game process updated : AppID 2399932135 \"fixture\", ProcID "+std::to_string(original.pid)+", IP 0.0.0.0:0\n";
   assert(dense.size()<trackerMaximumBytes&&sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt",dense));
   assert(sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",primary));
   const auto client=SleepSteamRecovery::session();const SleepSteamRecovery::Game game{original.pid,original.processCreated,original.path};
   assert(SleepSteamRecovery::nativePrimaryAllowsOriginal(client,game,2399932135U,true));
   auto choice=SleepSteamRecovery::selectPreSleepSteamTarget(client,fileTimeBase,game);assert(choice.game.pid==game.pid&&choice.evidence["jointBindingVerified"]==true);
   auto tracked=DenseTrackerRuntimeSeam::tracking(client,game);assert(tracked.complete&&tracked.binding.status=="tracked"&&tracked.binding.line==20002);
   json discovery;const auto discovered=DenseTrackerRuntimeSeam::discoverGame(client,1,discovery);
   if(discovered.pid!=game.pid)std::cerr<<discovery.dump()<<'\n';
   assert(discovered.pid==game.pid);
   assert(discovery.at("trackerStatus")=="tracked"&&discovery.at("trackerLog").is_object());
   assert(discovery.at("nativePrimary").at("nativePrimaryVerified")==true&&discovery.at("nativePrimary").at("originalAllowed")==true);
   begin();assert(SleepSteamRecovery::captured.game.pid==game.pid);
   if(ending){dense+="["+at+"] "+(ending==1?"AppID 2399932135 no longer tracking PID "+std::to_string(original.pid)+", exit code 0":ending==2?"Remove 2399932135 from running list":"Client version: 1")+"\n";assert(sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt",dense));}
   const auto inspected=SleepSteamRecovery::inspect(7);
   assert(inspected["originalGameRecovery"]["jointBindingVerified"]==(ending==0));
   auto after=DenseTrackerRuntimeSeam::tracking(client,game,TrackingScope::RunningListAndProcess);assert(after.complete&&(after.binding.status=="tracked")==!ending);
   const auto retained=DenseTrackerRuntimeSeam::tracking(client,game);assert(retained.complete&&(retained.binding.status=="tracked")==(!ending||ending==2));
   assert(SleepSteamRecovery::nativePrimaryAllowsOriginal(client,game,2399932135U,true)==!ending);
   assert((DenseTrackerRuntimeSeam::discoverGame(client,1,discovery).pid==game.pid)==!ending);
   assert(inputCalls==0&&scopeCalls==0&&pidActivateCalls==0);
  }
  pass("all5 production tracker consumers read dense complete snapshots and late invalidation without app input scope or focus writes");
  {
   using namespace ymcc::steamgamefacts;
   const auto file=steamRoot+L"\\logs\\console-buffer-test.txt";
   std::string storage;
   std::shared_ptr<const std::string> delayed;
   {
    ConsoleTailScope active(storage);
    assert(!ConsoleTailScope::storage(SteamLogKind::GameProcess));
    auto read=[&](){
     auto tail=SleepRecoveryApi::readTailCore<true>(file,128,ConsoleTailScope::storage(SteamLogKind::Console));
     assert(tail.status==SleepRecoveryApi::TailStatus::Ok);
     return ConsoleTailScope::publish(SteamLogKind::Console,std::move(tail.bytes));
    };
    assert(sgWriteFileAtomic(file,std::string(160,'A')));
    delayed=read();
    assert(*delayed==std::string(128,'A')&&storage.empty());
    assert(sgWriteFileAtomic(file,std::string(128,'B')));
    {auto second=read();assert(*second==std::string(128,'B'));}
    assert(storage.size()==128);
    const auto prior=storage.data();
    assert(sgWriteFileAtomic(file,std::string(128,'C')));
    {auto same=read();assert(same->data()==prior&&*same==std::string(128,'C'));}
    assert(sgWriteFileAtomic(file,"short")&&*read()=="short");
    // After a real growth miss, the next small append must reuse storage.
    std::string{}.swap(storage);
    assert(sgWriteFileAtomic(file,std::string(32,'D'))&&*read()==std::string(32,'D'));
    assert(sgWriteFileAtomic(file,std::string(80,'E'))&&*read()==std::string(80,'E'));
    assert(storage.capacity()>=128);
    const auto grown=storage.data();
    assert(sgWriteFileAtomic(file,std::string(90,'F')));
    {auto next=read();assert(next->data()==grown&&*next==std::string(90,'F'));}
    assert(*delayed==std::string(128,'A'));
    assert(DeleteFileW(file.c_str()));
    const auto missing=SleepRecoveryApi::readTailCore<true>(file,128,&storage);
    assert(missing.status==SleepRecoveryApi::TailStatus::MissingOrNotRegular&&missing.bytes.empty());
   }
   assert(!ConsoleTailScope::storage(SteamLogKind::Console)&&*delayed==std::string(128,'A'));
   pass("console tail storage rereads replacements and keeps outstanding readers immutable");
   std::string gameStorage;
   {
    ConsoleTailScope both(storage,&gameStorage);
    const auto game=SteamLogKind::GameProcess;
    const auto originalConsole=storage;
    auto readGame=[&](){
     auto tail=SleepRecoveryApi::readTailCore<true>(file,128,ConsoleTailScope::storage(game));
     assert(tail.status==SleepRecoveryApi::TailStatus::Ok);
     return ConsoleTailScope::publish(game,std::move(tail.bytes));
    };
    assert(sgWriteFileAtomic(file,std::string(100,'G')));
    auto retained=readGame();
    assert(sgWriteFileAtomic(file,std::string(100,'H')));
    {auto newer=readGame();assert(*newer==std::string(100,'H'));}
    assert(gameStorage==std::string(100,'H')&&storage==originalConsole);
    const auto reused=gameStorage.data();
    assert(sgWriteFileAtomic(file,std::string(70,'I')));
    {auto current=readGame();assert(current->data()==reused&&*current==std::string(70,'I'));}
    assert(*retained==std::string(100,'G')&&*delayed==std::string(128,'A'));
    {ConsoleTailScope nested(storage);assert(!ConsoleTailScope::storage(game));}
    assert(ConsoleTailScope::storage(game)==&gameStorage);
    gameStorage.clear();
    std::thread release([owned=std::move(retained)]() mutable {owned.reset();});release.join();
    assert(gameStorage.empty()&&storage==originalConsole);
    delayed=readGame();
    assert(DeleteFileW(file.c_str()));
   }
   assert(!ConsoleTailScope::storage(SteamLogKind::GameProcess)&&*delayed==std::string(70,'I'));
   delayed.reset();assert(gameStorage.empty());
   pass("game-process buffer reuses released bytes only within an active worker, isolated from console reads");
  }
  for(int kind=0;kind<2;++kind){reset();const auto client=SleepSteamRecovery::session();const SleepSteamRecovery::Game game{selected.pid,selected.processCreated,selected.path};
   const auto file=steamRoot+L"\\logs\\gameprocess_log.txt";
   if(kind==0)assert(DeleteFileW(file.c_str()));else assert(sgWriteFileAtomic(file,std::string(trackerMaximumBytes+1,'x')));
   assert(!SleepSteamRecovery::nativePrimaryAllowsOriginal(client,game,2399932135U));
   assert(!SleepSteamRecovery::selectPreSleepSteamTarget(client,fileTimeBase,game).game.pid);
   assert(!DenseTrackerRuntimeSeam::tracking(client,game).complete);
   pidWindowExists=true;
   json evidence;assert(!DenseTrackerRuntimeSeam::discoverGame(client,1,evidence).pid);
   assert(evidence.at("stageV1")=="association-tracker-incomplete");
   assert(inputCalls==0&&scopeCalls==0);
  }
  pass("dense fix preserves unavailable and file-truncated tracker refusal in production readers");
 }
}
static void fixtureLinkRequire(bool value,const char* name){
 if(!value){std::cout<<"FAIL GAME_LINK "<<name<<"\n";std::exit(3);}
 pass(name);
}
static SleepSteamRecovery::Session fixtureLinkSetup(){
 reset();running=true;inputContextAvailable=true;pidWindowExists=true;g_sleepRecoveryAutoEnabled=true;
 const auto primary="["+SleepSteamRecovery::localSecond(fileTimeBase)+"] Game process updated : AppID 2399932135 \"fixture\", ProcID "+std::to_string(selected.pid)+", IP 0.0.0.0:0\n";
 assert(sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",primary));
 return SleepSteamRecovery::session();
}
static void fixtureRunGameLinkSelectionCases(){
 using namespace DenseTrackerRuntimeSeam;
 {
  const auto client=fixtureLinkSetup();json detail;NativeGameSelectionReceipt receipt;
  std::pair<DWORD,ULONGLONG> miss{};
  for(const auto* stage:{"window-no-eligible-candidate","window-enumeration-incomplete","window-lookup-tool-style","window-lookup-cloaked"}){
   fixtureWindowMissStage=stage;
   const auto found=discoverGame(client,1,detail,&receipt,&miss);
   const bool eligible=std::string_view(stage)=="window-no-eligible-candidate";
   fixtureLinkRequire(!found.pid&&!receipt.target.identityGeneration&&detail.at("stageV1")==stage&&
    (eligible?(miss.first==selected.pid&&miss.second==selected.processCreated):(!miss.first&&!miss.second)),stage);
  }
  fixtureWindowMissStage=nullptr;
  miss={selected.pid,selected.processCreated};
  fixtureLinkRequire(discoverGame(client,1,detail,&receipt,&miss).pid==selected.pid&&!miss.first&&!miss.second,
   "late-window-enters-original-binding-and-retires-retry-hint");
 }
 {
  reset();captureExcludes={L"blocked"};captureWhitelist={L"allowed"};captureConfigured={L"configured"};
  const auto rules=SleepSteamRecovery::captureGameRules();
  const auto* published=g_gameRulesSnapshot.get();
  ++g_gameRulesEpoch;captureWhitelist.clear();const auto updated=SleepSteamRecovery::captureGameRules();
  g_gameRulesSnapshot.reset();
  fixtureLinkRequire(rules.snapshot.get()==published&&rules.snapshot!=updated.snapshot&&rules.epoch+1==updated.epoch&&
   rules.snapshot->excludes==captureExcludes&&rules.snapshot->whitelist==std::vector<std::wstring>{L"allowed"}&&
   rules.snapshot->configured==captureConfigured&&updated.snapshot->whitelist.empty(),
   "rule-capture-borrows-the-exact-publication-and-keeps-it-alive-across-replacement");
 }
 {
  const char* field="bindingSelectionReadCheckpointV1";
  const auto project=[&](const char* stage,const char* checkpoint){
   return nativeSteamGameLinkLogDetail({{"phase","idle"},{"reason","waiting-unique-original-instance"},
    {"active",false},{"linked",false},{"bindingStageV1",stage},{field,checkpoint}});
  };
  fixtureLinkRequire(project("selection-qualified-no-game","before-client-discovery").value(field,"")=="before-client-discovery"&&
   project("selection-observation-pending","after-client-discovery").value(field,"")=="after-client-discovery"&&
   !project("selection-qualified-no-game","after-client-discovery").contains(field)&&
   !project("window-unavailable","before-client-discovery").contains(field)&&
   !project("selection-cached-empty","unknown").contains(field),"final-native-lifecycle-projection-preserves-only-valid-read-checkpoints");
 }
 {
  const auto client=fixtureLinkSetup();const auto original=selected;json detail;NativeGameSelectionReceipt receipt;
  const auto scans=g_gameValveOnePidChecks.load();const auto found=discoverGame(client,1,detail,&receipt);
  fixtureLinkRequire(found.pid==original.pid&&found.created==original.processCreated&&found.path==original.path&&
   receipt.target.identityGeneration==11&&detail.value("gameIdentitySource","")=="ymcc-unique-game-valve"&&
   detail.value("acceptedCandidateCount",0)==1&&!detail.value("repairAuthorized",true)&&fixtureValveReadCalls==0&&!receipt.processValidated&&
   g_gameValveOnePidChecks.load()==scans,"selected-exact-pid-birth-path-is-consumed-once-without-second-election");
  const auto tracked=tracking(client,found);Handle clientHandle(reinterpret_cast<HANDLE>(uintptr_t{client.pid})),gameHandle(reinterpret_cast<HANDLE>(uintptr_t{found.pid}));
  fixtureLinkRequire(fixtureInitialBindingCurrent(clientHandle,gameHandle,tracked,client,1,receipt),"actual-initial-binding-predicate-accepts-current-selection");
  auto refusedTracker=tracked;
  refusedTracker.complete=false;refusedTracker.binding.status="unknown";refusedTracker.gameId.clear();
  refusedTracker.log={{"available",true},{"truncated",false},{"ignored","not-exported"},
   {"reason","read-denied"},{"win32Error",5u},
   {"sharedFresh",{{"stage","claim"},{"reason","fresh-source-busy"},{"ignored",true}}},
   {"fixtureExpectedPreBindRead",{{"available",true},{"truncated",false},{"reason","read-denied"},{"win32Error",5u},
       {"sharedFresh",{{"stage","claim"},{"reason","fresh-source-busy"}}}}}};
  const auto checkRefusal=[&](const Handle& c,const Handle& g,const char* expected){
   const char* stage=nullptr;
   const bool rejected=!fixtureInitialBindingCurrent(c,g,refusedTracker,client,1,receipt,&stage);
   const auto projected=logpolicy::compact({{"binding",{{"stageV1",stage?stage:""}}}});
   fixtureLinkRequire(rejected&&stage&&std::string_view(stage)==expected&&
    projected.value("bindingStageV1","")==expected,expected);
  };
  const Handle missing;
  checkRefusal(missing,missing,"client-pin-unavailable");
  checkRefusal(clientHandle,missing,"game-pin-unavailable");
  checkRefusal(clientHandle,gameHandle,"pre-bind-tracker-incomplete");
  refusedTracker.complete=true;
  checkRefusal(clientHandle,gameHandle,"pre-bind-target-not-tracked");
  refusedTracker.binding.status="tracked";
  checkRefusal(clientHandle,gameHandle,"pre-bind-game-id-unavailable");
  ++g_gameValveTarget.generation;
  fixtureLinkRequire(nativeValveSelectionCurrent(receipt)&&fixtureInitialBindingCurrent(clientHandle,gameHandle,tracked,client,1,receipt),"ordinary-publication-heartbeat-keeps-selection-lease");
  g_gameValveTarget.game.path=L"e:\\game\\tmnt.EXE";
  fixtureLinkRequire(nativeValveSelectionCurrent(receipt),"selection-path-case-does-not-revoke-identical-windows-exe");
  g_gameValveTarget.game=original;g_gameValveTarget.identityGeneration+=2;
  fixtureLinkRequire(!nativeValveSelectionCurrent(receipt)&&!fixtureInitialBindingCurrent(clientHandle,gameHandle,tracked,client,1,receipt),"aba-before-worker-begin-cannot-bind-old-selection");
 }
 {
  const auto client=fixtureLinkSetup();const auto original=selected;
  NativeDetectedGame other=original;other.pid=14904;other.path=L"E:\\Other\\Other.exe";captureProcesses[other.pid]=other;captureWindowPids.insert(other.pid);
  const auto at=SleepSteamRecovery::localSecond(other.processCreated);
  assert(sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt","["+at+"] Client version: 1788652215\n["+at+"] AppID 945360 adding PID "+std::to_string(other.pid)+" as a tracked process \"\""+W2U(other.path)+"\"\"\n"));
  assert(sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt","["+SleepSteamRecovery::localSecond(fileTimeBase)+"] Game process updated : AppID 945360 \"other\", ProcID "+std::to_string(other.pid)+", IP 0.0.0.0:0\n"));
  json detail;NativeGameSelectionReceipt receipt;receipt.target.identityGeneration=123;
  fixtureLinkRequire(!discoverGame(client,1,detail,&receipt).pid&&!receipt.target.identityGeneration&&selected.pid==original.pid&&
   detail.value("acceptedCandidateCount",0)==0&&detail.at("stageV1")=="association-target-not-tracked",
   "steam-tracked-game-b-never-replaces-ymcc-selected-game-a");
 }
 for(int mode=0;mode<9;++mode){
  const auto client=fixtureLinkSetup();const auto original=selected;json detail;NativeGameSelectionReceipt receipt;
  const char* names[]={"missing-target-is-unknown-not-exited","zero-pid-cannot-authorize-binding","missing-birth-cannot-authorize-binding",
   "missing-path-cannot-authorize-binding","pending-discovery-cannot-authorize-binding","unavailable-discovery-cannot-authorize-binding",
   "foreign-windows-session-rejected","game-older-than-steam-rejected","missing-selection-lease-rejected"};
  if(mode==0){valveAvailable=false;g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Unavailable;}
  if(mode==1)selected.pid=g_gameValveTarget.game.pid=0;
  if(mode==2)selected.processCreated=g_gameValveTarget.game.processCreated=0;
  if(mode==3)selected.path=g_gameValveTarget.game.path=L"";
  if(mode==4)g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Pending;
  if(mode==5)g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Unavailable;
  if(mode==6)captureForeignSessionPids.insert(original.pid);
  if(mode==7)selected.processCreated=g_gameValveTarget.game.processCreated=client.created-1;
  if(mode==8)g_gameValveTarget.identityGeneration=0;
  fixtureLinkRequire(!discoverGame(client,1,detail,&receipt).pid&&!receipt.target.identityGeneration&&
   detail.value("acceptedCandidateCount",0)==0&&!detail.value("repairAuthorized",true)&&
   ((mode==6||mode==7)?!detail.contains("selectionReadCheckpointV1"):
      detail.value("selectionReadCheckpointV1","")=="after-client-discovery"&&
      logpolicy::compact({{"binding",detail}}).value("bindingSelectionReadCheckpointV1","")=="after-client-discovery"),names[mode]);
 }
 for(int mode=0;mode<8;++mode){
  const auto client=fixtureLinkSetup();json detail;NativeGameSelectionReceipt receipt;
  const char* names[]={"aba-during-association-revokes-old-selection","target-switch-during-association-revokes-old-selection",
   "pid-birth-reuse-during-association-revokes-old-selection","exe-path-change-during-association-revokes-old-selection",
   "rules-change-during-association-revokes-old-selection","pending-during-association-revokes-old-selection",
   "selection-clear-during-association-revokes-old-selection","unknown-during-association-revokes-old-selection"};
  onCaptureWindow=[mode](DWORD){if(mode==0)g_gameValveTarget.identityGeneration+=2;
   if(mode==1)g_gameValveTarget.game.pid=14904;
   if(mode==2)++g_gameValveTarget.game.processCreated;
   if(mode==3)g_gameValveTarget.game.path=L"E:\\Other.exe";
   if(mode==4)++g_gameRulesEpoch;
   if(mode==5)g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Pending;
   if(mode==6)g_gameValveTarget.game.pid=0;
   if(mode==7)g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Unavailable;};
  fixtureLinkRequire(!discoverGame(client,1,detail,&receipt).pid&&!receipt.target.identityGeneration&&
   detail.value("reason","")=="running-link-selected-identity-changed"&&
   detail.at("stageV1")== (mode==4?"selection-cache-rules-epoch-unverified":
     (mode==5||mode==7)?"selection-cache-current-observation-incomplete":"selection-cache-current-identity-differs"),names[mode]);
 }
 for(int mode=0;mode<4;++mode){
  fixtureLinkSetup();NativeGameSelectionReceipt receipt;
  const char* names[]={"aba-inside-shared-reader-revokes-receipt","rules-change-inside-shared-reader-revokes-receipt",
   "birth-change-inside-shared-reader-revokes-receipt","path-change-inside-shared-reader-revokes-receipt"};
  onValveRead=[mode]{if(mode==0)g_gameValveTarget.identityGeneration+=2;if(mode==1)++g_gameRulesEpoch;
   if(mode==2)++selected.processCreated;if(mode==3)selected.path=L"E:\\Other.exe";};
  fixtureLinkRequire(!nativeValveReadCurrentSelection(&receipt)&&!receipt.target.identityGeneration,names[mode]);
 }
 for(int mode=0;mode<4;++mode){
  const auto client=fixtureLinkSetup();json detail;NativeGameSelectionReceipt receipt;const auto found=discoverGame(client,1,detail,&receipt);
  assert(found.pid);const auto tracked=tracking(client,found);Handle clientHandle(reinterpret_cast<HANDLE>(uintptr_t{client.pid})),gameHandle(reinterpret_cast<HANDLE>(uintptr_t{found.pid}));
  const char* names[]={"off-before-initial-binding-rejected","config-change-before-initial-binding-rejected","sleep-before-initial-binding-rejected","rules-change-before-initial-binding-rejected"};
  if(mode==0)g_sleepRecoveryAutoEnabled=false;if(mode==1)++g_sleepRecoveryAutoConfigEpoch;
  if(mode==2)g_powerLifecycle=PowerLifecycle::Resuming;if(mode==3)++g_gameRulesEpoch;
  const char* refusal=nullptr;
  fixtureLinkRequire(!fixtureInitialBindingCurrent(clientHandle,gameHandle,tracked,client,1,receipt,&refusal)&&
   refusal&&std::string_view(refusal)==(mode<2?"config-changed":mode==2?"power-not-ready":"selection-cache-rules-epoch-unverified"),names[mode]);
 }
 {
  const auto client=fixtureLinkSetup();json detail;NativeGameSelectionReceipt receipt;
  ++generation;
  fixtureLinkRequire(discoverGame(client,1,detail,&receipt).pid==selected.pid&&receipt.powerGeneration==generation&&g_gameValveTarget.qualificationPower==0,"fresh-validation-admits-positive-target-without-borrowing-empty-proof-power");
 }
 {
  const auto client=fixtureLinkSetup();json detail;NativeGameSelectionReceipt receipt;
  onCaptureWindow=[](DWORD){++generation;};
  fixtureLinkRequire(!discoverGame(client,1,detail,&receipt).pid&&!receipt.target.identityGeneration,"power-change-during-association-revokes-selection");
 }
 {
  const auto client=fixtureLinkSetup();json detail;NativeGameSelectionReceipt receipt;const auto found=discoverGame(client,1,detail,&receipt);
  assert(found.pid);const auto tracked=tracking(client,found);Handle clientHandle(reinterpret_cast<HANDLE>(uintptr_t{client.pid})),gameHandle(reinterpret_cast<HANDLE>(uintptr_t{found.pid}));
  ++generation;g_gameValveTarget.qualificationPower=0;
  fixtureLinkRequire(!fixtureInitialBindingCurrent(clientHandle,gameHandle,tracked,client,1,receipt),"ready-to-ready-power-generation-change-revokes-queued-binding");
 }
 fixtureLinkRequire(inputCalls==0&&scopeCalls==0&&pidActivateCalls==0,"selection-integration-does-not-write-game-input-focus-or-steam-scope");
}

static void fixtureRunGameSelectionCacheCases(){
 using namespace DenseTrackerRuntimeSeam;
 {
  fixtureLinkSetup();fixtureWindowsQueries=fixtureValveReadCalls=0;const auto beforeChecks=g_gameValveOnePidChecks.load();
  for(unsigned i=0;i<1001;++i){NativeGameSelectionReceipt cached;
   assert(nativeValveReadCachedSelection(&cached)&&cached.target.game.pid==selected.pid&&cached.target.game.processCreated==selected.processCreated&&
    cached.target.game.path==selected.path&&!cached.processValidated&&nativeValveSelectionCurrent(cached));}
  fixtureLinkRequire(fixtureWindowsQueries==0&&fixtureValveReadCalls==0&&g_gameValveOnePidChecks.load()==beforeChecks,
   "1001-game-cache-reads-use-zero-windows-process-or-fresh-rule-queries");
 }
 {
  fixtureLinkSetup();fixtureWindowsQueries=fixtureValveReadCalls=0;NativeGameSelectionReceipt cached,fresh;
  assert(nativeValveReadCachedSelection(&cached));assert(nativeValveReadCurrentSelection(&fresh));
  fixtureLinkRequire(!cached.processValidated&&fresh.processValidated&&fixtureValveReadCalls==1&&
   cached.target.game.pid==fresh.target.game.pid&&cached.target.identityGeneration==fresh.target.identityGeneration,
   "cached-observation-and-fresh-process-validation-remain-explicitly-different");
 }
 {
  const auto client=fixtureLinkSetup();fixtureWindowsQueries=fixtureValveReadCalls=0;json detail;NativeGameSelectionReceipt cached;
  const auto found=discoverGame(client,1,detail,&cached);
  fixtureLinkRequire(found.pid==selected.pid&&!cached.processValidated&&fixtureValveReadCalls==0&&
   detail.value("selectionRead","")=="cached-observation"&&!detail.value("processValidatedAtSelectionRead",true),
   "actual-steam-link-consumer-no-longer-repeats-game-layer-fresh-pid-read");
 }
 for(int mode=0;mode<11;++mode){
  fixtureLinkSetup();fixtureWindowsQueries=fixtureValveReadCalls=0;NativeGameSelectionReceipt cached;cached.target.identityGeneration=123;cached.processValidated=true;
  const char* names[]={"cached-pending-is-unknown","cached-unavailable-is-unknown","cached-zero-pid-is-unknown","cached-zero-birth-is-unknown",
   "cached-empty-path-is-unknown","cached-zero-identity-generation-is-unknown","cached-rule-epoch-change-is-unknown",
   "cached-exit-in-progress-is-unknown","cached-sleep-in-progress-is-unknown","cached-zero-rule-epoch-is-unknown","cached-zero-power-generation-is-unknown"};
  if(mode==0)g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Pending;
  if(mode==1)g_gameValveTarget.discoveryState=NativeGameDiscoveryState::Unavailable;
  if(mode==2)g_gameValveTarget.game.pid=0;if(mode==3)g_gameValveTarget.game.processCreated=0;
  if(mode==4)g_gameValveTarget.game.path.clear();if(mode==5)g_gameValveTarget.identityGeneration=0;
  if(mode==6)++g_gameRulesEpoch;if(mode==7)g_exitRequested=true;if(mode==8)g_powerLifecycle=PowerLifecycle::Resuming;
  if(mode==9)g_gameValveTarget.rulesEpoch=0;if(mode==10)generation=0;
  fixtureLinkRequire(!nativeValveReadCachedSelection(&cached)&&!cached.target.identityGeneration&&!cached.processValidated&&
   fixtureWindowsQueries==0&&fixtureValveReadCalls==0,names[mode]);
 }
 {
  fixtureLinkSetup();fixtureWindowsQueries=fixtureValveReadCalls=0;NativeGameSelectionReceipt cached;
  assert(nativeValveReadCachedSelection(&cached));++g_gameValveTarget.generation;
  fixtureLinkRequire(nativeValveSelectionCurrent(cached)&&fixtureWindowsQueries==0&&fixtureValveReadCalls==0,
   "cached-current-check-short-circuits-ordinary-heartbeat-without-refresh");
  g_gameValveTarget.identityGeneration+=2;
  fixtureLinkRequire(!nativeValveSelectionCurrent(cached)&&fixtureWindowsQueries==0&&fixtureValveReadCalls==0,
   "cached-a-b-a-receipt-cannot-authorize-new-selection");
 }
 {
  fixtureLinkSetup();fixtureWindowsQueries=fixtureValveReadCalls=0;NativeGameSelectionReceipt old,current;
  assert(nativeValveReadCachedSelection(&old));++generation;
  assert(nativeValveReadCachedSelection(&current));
  fixtureLinkRequire(!nativeValveSelectionCurrent(old)&&current.powerGeneration==generation&&!current.processValidated&&
   fixtureWindowsQueries==0&&fixtureValveReadCalls==0,"new-power-scope-can-observe-cached-game-but-cannot-borrow-old-validation");
 }
 {
  const auto client=fixtureLinkSetup();fixtureWindowsQueries=fixtureValveReadCalls=0;json detail;NativeGameSelectionReceipt cached;
  NativeDetectedGame other=selected;other.pid=14904;other.path=L"E:\\Other\\Other.exe";
  const auto at=SleepSteamRecovery::localSecond(other.processCreated);
  assert(sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt","["+at+"] AppID 945360 adding PID "+std::to_string(other.pid)+" as a tracked process \"\""+W2U(other.path)+"\"\"\n"));
  fixtureLinkRequire(!discoverGame(client,1,detail,&cached).pid&&selected.pid!=other.pid&&fixtureValveReadCalls==0,
   "cache-fast-path-does-not-redirect-current-game-to-another-steam-candidate");
 }
 fixtureLinkRequire(inputCalls==0&&scopeCalls==0&&pidActivateCalls==0,"cache-query-and-association-retain-zero-control-writes");
}

int wmain(int argc,wchar_t** argv){std::cout<<std::unitbuf;assert(argc==9);base=fspath::absolute(argv[1]).wstring();assert(base.find(L"SleepSteamOnly-20261011")!=std::wstring::npos);assert(sgEnsureMarkerDir(base));
 ymcc::steamcommand::Coordinator fixtureCommands;ymcc::steamcommand::Provider fixtureProvider(fixtureCommands);assert(fixtureProvider);
 if(__GAME_SELECTION_CACHE_ONLY__){fixtureRunGameSelectionCacheCases();fixtureRunGameLinkSelectionCases();std::cout<<"GAME_SELECTION_CACHE_ONLY groups="<<passed<<" realSteamOperations=0\n";return 0;}
 if(__GAME_LINK_SELECTION_ONLY__){fixtureRunDenseTrackerConsumers();fixtureRunGameLinkSelectionCases();std::cout<<"GAME_LINK_SELECTION_ONLY groups="<<passed<<" realSteamOperations=0\n";return 0;}
 if(__SHARED_ACCOUNT_ONLY__){fixtureRunSharedAccountCases();std::cout<<"SHARED_ACCOUNT_ONLY groups="<<passed<<" realSteamOperations=0\n";return 0;}
 if(__WAKE_ADMISSION_ONLY__){const auto r=fixtureRunWakeAdmissionCases();std::cout<<"WAKE_ADMISSION_ONLY "<<r.dump()<<"\n";return r.value("failed",0u)==0?0:3;}
 if(__CAPTURE_BUDGET_ONLY__){const auto r=fixtureRunCaptureBudgetCases();std::cout<<"CAPTURE_BUDGET_ONLY "<<r.dump()<<"\n";return r.value("failed",0u)==0?0:3;}
 if(__FINISH_EVIDENCE_ONLY__){const auto finishEvidenceResult=fixtureRunFinishEvidenceSnapshotCases();std::cout<<"FINISH_EVIDENCE_ONLY "<<finishEvidenceResult.dump()<<"\n";return finishEvidenceResult.value("failed",0u)==0?0:3;}
 using namespace ymcc::sleepsteam;
 {
   std::string_view at="unchanged";
   assert(!timestampView("[2026-12-17 12:34:56]",at)&&at=="unchanged");
   assert(timestampView("[0000-01-01 00:00:00] ",at)&&at=="0000-01-01 00:00:00");
   assert(timestampView("[9999-12-31 23:59:59] ",at));
   assert(timestampView("[2026-02-31 00:00:00] ",at)); // Field bounds only.
   for(auto invalid:{"2026-00-01 00:00:00","2026-13-01 00:00:00","2026-01-00 00:00:00",
       "2026-01-32 00:00:00","2026-01-01 24:00:00","2026-01-01 00:60:00","2026-01-01 00:00:60"}){
     const std::string line=std::string("[")+invalid+"] ";
     assert(!timestampView(line,at)&&at==invalid&&at.data()==line.data()+1);
   }
   for(size_t i=1;i<=19;++i){
     std::string line="[2026-12-17 12:34:56] ";
     line[i]=static_cast<char>(0xff);
     assert(!timestampView(line,at)&&at.data()==line.data()+1);
   }
   pass("Steam timestamp field bounds, byte validation and view lifetime contract");
 }
 std::uint32_t app=0;assert(appId("2399932135",app)&&app==2399932135U);assert(appId("-1895035161",app)&&app==2399932135U);assert(appId("10307630032478011392",app)&&app==2399932135U);assert(appId("945360",app)&&app==945360);
 pass("three exact TMNT shortcut identities normalize to one app without 64bit rounding");
 reset();{
  const auto priorEpoch=g_sleepRecoveryAutoConfigEpoch.load();const bool priorEnabled=g_sleepRecoveryAutoEnabled.load();unsigned saves=0;
  const auto same=SleepRecoveryAuto::set({{"enabled",priorEnabled}},[&](bool value){++saves;return value==priorEnabled;});
  assert(same.value("ok",false)&&saves==1&&g_sleepRecoveryAutoConfigEpoch==priorEpoch&&jobs.empty());
  const auto failed=SleepRecoveryAuto::set({{"enabled",!priorEnabled}},[&](bool){++saves;return false;});
  assert(!failed.value("ok",true)&&saves==2&&g_sleepRecoveryAutoConfigEpoch==priorEpoch&&g_sleepRecoveryAutoEnabled==priorEnabled&&jobs.empty());
 }
 pass("explicit same-state preference save never rearms recovery and failed save changes no admission or epoch");
 reset();begin(true,0);assert(jobs.size()==1);pass("confirmed ready wake inspects immediately without separate 1500ms grace");
 reset();assert(sleepRecoveryAutoWaitMs(tick)==~ULONGLONG{0});begin(true,0);
 assert(SleepRecoveryAuto::get()["phase"]=="inspecting"&&sleepRecoveryAutoWaitMs(tick)==45001);
 job();assert(SleepRecoveryAuto::get()["phase"]=="confirm-wait"&&sleepRecoveryAutoWaitMs(tick)==1500);
 tick=1499;assert(sleepRecoveryAutoWaitMs(tick)==1);tick=1500;assert(sleepRecoveryAutoWaitMs(tick)==0);
 sleepRecoveryAutoTick();assert(SleepRecoveryAuto::get()["phase"]=="verifying"&&sleepRecoveryAutoWaitMs(tick)>40000);
 pass("actual automatic owner sleeps to its observation or worker deadline instead of 50ms heartbeats");
 reset();running=true;begin(true,0);job();unsigned deadlineWakes=0;
 while(g_sleepRecoveryAutoPending){const auto delay=sleepRecoveryAutoWaitMs(tick);assert(delay!=~ULONGLONG{0});tick+=delay;sleepRecoveryAutoTick();while(!jobs.empty())job();assert(++deadlineWakes<=45);}
 std::cout<<"CPU_SCHEDULE_OBSERVED "<<json({{"deadlineWakes",deadlineWakes},{"tick",tick},{"scopeCalls",scopeCalls},{"inputCalls",inputCalls},{"notifications",workNotifications},{"phase",SleepRecoveryAuto::get()["phase"]}}).dump()<<"\n";
 assert(deadlineWakes==40&&tick==60000&&SleepRecoveryAuto::get()["phase"]=="blocked"&&scopeCalls==0&&inputCalls==0&&workNotifications>0);
 pass("actual sixty-second unchanged observation window uses at most forty scheduled wakes, formerly about twelve hundred");
 if(__COORDINATOR_COST_ONLY__){std::cout<<"Steam-only coordinator cost selected: "<<passed<<" groups PASS\n";return 0;}

 reset();begin();jobs.clear();SleepRecoveryAuto::state.phase="game-wait";
 SleepRecoveryAuto::state.due=tick+750;sleepRecoveryAutoGameReleased(8);
 assert(SleepRecoveryAuto::state.due==tick+750);sleepRecoveryAutoGameReleased(7);
 assert(SleepRecoveryAuto::state.due==tick);pass("game-release hint advances only the same generation and reuses ordinary inspection");

 for(auto bad:{"","0","-0","+1","1.0"," 1","-2147483649","18446744073709551616","10307630032478011393","4294967296","-999999999999999999999"})assert(!appId(bad,app));
 assert(appId("-2147483648",app)&&app==2147483648U);assert(appId("-1",app)&&app==4294967295U);pass("signed/unsigned boundaries, overflow and wrong shortcut GameID layouts fail closed");
 const std::string row="[2026-10-11 10:34:57] AppID 10307630032478011392 adding PID 12932 as a tracked process \"\"E:\\GAME\\TMNT.exe\"\"";
 auto binding=track({row},12932,"e:/GAME/TMNT.exe","2026-10-11 10:34:55","2026-10-11 10:35:00");assert(binding.status=="tracked"&&binding.appid==2399932135U&&binding.exactPath);pass("log-proven PID/path/creation-time window binds shortcut without user AppID entry");
 for(int mode=0;mode<4;++mode){auto v=track({row},mode==0?100:12932,mode==1?"E:\\GAME\\other.exe":"E:\\GAME\\TMNT.exe",mode==2?"2026-10-11 10:35:00":"2026-10-11 10:34:55",mode==3?"2026-10-11 10:34:56":"2026-10-11 10:35:00");assert(v.status!="tracked");}pass("wrong PID/path and reused PID creation window never bind target");
 assert(track({row,"[2026-10-11 10:36:00] AppID -1895035161 no longer tracking PID 12932, exit code 0"},12932,"E:\\GAME\\TMNT.exe","2026-10-11 10:34:55","2026-10-11 10:35:00").status=="removed");
 assert(track({row,"[2026-10-11 10:36:00] Remove 2399932135 from running list"},12932,"E:\\GAME\\TMNT.exe","2026-10-11 10:34:55","2026-10-11 10:35:00").status=="removed");
 assert(track({row,"[2026-10-11 10:36:00] Client version: 1"},12932,"E:\\GAME\\TMNT.exe","2026-10-11 10:34:55","2026-10-11 10:35:00").status=="unknown");pass("untracking/removal and Steam client restart invalidate stale tracking evidence");
 auto duplicate=row;duplicate.replace(duplicate.find("10307630032478011392"),20,"945360");assert(track({row,duplicate},12932,"E:\\GAME\\TMNT.exe","2026-10-11 10:34:55","2026-10-11 10:35:00").status=="ambiguous");
 assert(track(std::vector<std::string>(20001,row),12932,"E:\\GAME\\TMNT.exe","2026-10-11 10:34:55","2026-10-11 10:35:00").status=="incomplete");pass("ambiguous/multiple apps and bounded log scan cannot authorize repair");
 // Production native postflight must not discard bounded settled RETURN evidence.
 for(int mode=0;mode<4;++mode){reset();SleepRecoveryAuto::set({{"enabled",true}});const auto pinnedClient=SleepSteamRecovery::prepareSession();
  nativeReturnFixture={{"source","SteamClient.Apps.RaiseWindowForGame"},{"kind","uint32"},{"observed",true},{"code",3},{"booleanValue",nullptr},{"authority","diagnostic-only-no-admission"},{"nativeMeaningVerified",false},{"gameInputVerified",false},{"continueVerified",false},{"untrustedSecret","NEVER_EXPORT_NATIVE_PRIVATE"}};
  if(mode==2)nativeReturnFixture["code"]="NEVER_EXPORT_NATIVE_PRIVATE";
  if(mode==3)nativeReturnFixture=nullptr;
  onReturn=[mode]{if(mode==1)steamCreated++;else steamAccount=43;};
  const auto refused=SleepSteamRecovery::liveRequest(pinnedClient,{{"operation","sleep.input-resume"},{"appids",json::array({2399932135U})}});
  assert(!refused["ok"].get<bool>()&&refused["mutated"].get<bool>()&&!refused.contains("actionAcknowledged")&&!refused.contains("accepted")&&!refused.contains("verificationPending"));
  assert(refused["reason"]==(mode==1?"steam-session-changed":"steam-account-changed"));
  if(mode<2)assert(refused["nativeReturn"]["code"]==3&&refused["nativeReturnEvidenceVersion"]=="steam-native-return-evidence-v1");else assert(!refused.contains("nativeReturn"));
  assert(refused.dump().find("NEVER_EXPORT_NATIVE_PRIVATE")==std::string::npos&&inputCalls==1);
 }
 pass("native process/account postflight refusal keeps only bounded settled return, with no ACK or replay and no secret leakage");
 // Optional R50 diagnostic identity cannot leak or alter existing admission.
 reset();SleepRecoveryAuto::set({{"enabled",true}});
 privateNativeRecordReply={{"status","observed"},{"source","steam-ui-exact-native-record-identity"},{"steamid64","76561197960265770"},{"gameid64","10307630032478011392"},{"appid",2399932135U}};
 ymcc::steamrecordidentity::Read privateRead;
 auto publicReply=SleepSteamRecovery::liveRequest(SleepSteamRecovery::prepareSession(),{{"operation","sleep.inspect"},{"appids",json::array({2399932135U})}},{},&privateRead);
 assert(privateRead.available&&privateRead.gameId64==10307630032478011392ULL&&!publicReply.contains("_ymccPrivateNativeRecord")&&publicReply.dump().find("76561197960265770")==std::string::npos);
 publicReply=SleepSteamRecovery::liveRequest(SleepSteamRecovery::prepareSession(),{{"operation","sleep.inspect"},{"appids",json::array({2399932135U})}});
 assert(!publicReply.contains("_ymccPrivateNativeRecord"));pass("optional private identity is consumed before public export even when unrequested");
 reset();SleepRecoveryAuto::set({{"enabled",true}});tick=10000;
 const auto savedClient=SleepSteamRecovery::prepareSession();const auto savedGame=SleepSteamRecovery::currentGame();
 SleepSteamRecovery::Captured diagnosticCapture;diagnosticCapture.generation=diagnosticCapture.boundaryGeneration=7;diagnosticCapture.configEpoch=g_sleepRecoveryAutoConfigEpoch.load();diagnosticCapture.at=tick;diagnosticCapture.powerBoundaryFileTime=sgNowFileTime();diagnosticCapture.client=savedClient;diagnosticCapture.game=savedGame;
 diagnosticCapture.targetSelection={{"jointBindingVerified",true},{"selectedAppid",2399932135U}};
 auto& prefetch=SleepSteamRecovery::nativeRecordPrefetch;prefetch.client=savedClient;prefetch.game=savedGame;prefetch.identity={76561197960265770ULL,10307630032478011392ULL,2399932135U,1,true,"native-record-pre-capture-ui-bound"};
 prefetch.witness={7,diagnosticCapture.configEpoch,tick-1500,sgNowFileTime()-15000000};prefetch.nativeBefore={{"authority","diagnostic-only-no-admission"},{"recordState","not-observed"}};
 SleepSteamRecovery::bindNativeRecordIdentity(diagnosticCapture);assert(diagnosticCapture.nativeRecord.bound&&diagnosticCapture.inputBefore.is_object());
 assert(diagnosticCapture.inputBefore["nativeRecordPrefetchBefore"]["recordState"]=="not-observed");assert(diagnosticCapture.inputBefore.dump().find("76561197960265770")==std::string::npos);
 pass("pre-capture diagnostic cache binds exact identity with bounded earlier witness, no physical sleep or native presence proof");
 for(int mode=0;mode<7;++mode){auto denied=diagnosticCapture;denied.nativeRecord={};denied.inputBefore=nullptr;auto prior=prefetch;
  if(mode==0)prefetch.witness.observedTick=tick+1;if(mode==1)prefetch.witness.observedFileTime=sgNowFileTime()+1;if(mode==2)prefetch.witness.generation=8;
  if(mode==3)prefetch.witness.epoch++;if(mode==4)prefetch.game.created++;if(mode==5)prefetch.client.account++;if(mode==6)denied.targetSelection["jointBindingVerified"]=false;
  SleepSteamRecovery::bindNativeRecordIdentity(denied);assert(!denied.nativeRecord.bound);prefetch=prior;
 }
 pass("late, future, changed generation/account/game or rejected target never adopts diagnostic cache as original");
 reset();localStatus=11;begin();auto withoutDiagnostic=SleepSteamRecovery::inspect(7);auto& owned=SleepSteamRecovery::captured;
 owned.nativeRecord={76561197960265770ULL,10307630032478011392ULL,2399932135U,1,true,"native-record-pre-capture-ui-bound"};
 auto withDiagnostic=SleepSteamRecovery::inspect(7);assert(withDiagnostic["steamRecovery"]==withoutDiagnostic["steamRecovery"]&&withDiagnostic["steamInputRecovery"]==withoutDiagnostic["steamInputRecovery"]);
 assert(withDiagnostic["nativeRecordDiagnostic"]["status"]=="unavailable"&&withDiagnostic["nativeRecordDiagnostic"]["recordState"]=="unknown");
 assert(scopeCalls==0&&inputCalls==0);pass("native record diagnostic unavailability cannot modify association/input action admission or issue a repair");
 reset();auto observed=SleepSteamRecovery::inspect(7);assert(observed["tracker"]["status"]=="tracked"&&observed["steamRecovery"]["repairable"]);assert(observed["game"]["identityMatches"]&&scopeCalls==0);pass("real Steam-only observer derives bound target and stale UI from process/creation/path + tracker + backend");
 reset();running=true;observed=SleepSteamRecovery::inspect(7);assert(observed["steamRecovery"]["status"]=="current"&&observed["steamRecovery"]["associationVerified"]&&!observed["healthVerified"]);pass("already-current association is positively observed without a write or game-input claim");
  reset();localStatus=11;steamOverviewGameid="wrong";observed=SleepSteamRecovery::inspect(7);assert(observed["steamRecovery"]["status"]=="blocked"&&!observed["steamRecovery"]["repairable"]&&!observed["steamRecovery"]["contactRepairable"]);pass("backend ReadyToLaunch without exact contact proof remains blocked, not repaired by fabricating running state");
 reset();gameExists=false;observed=SleepSteamRecovery::inspect(7);assert(!observed["steamRecovery"]["repairable"]&&!observed["steamRecovery"]["associationVerified"]);reset();accessDenied=true;observed=SleepSteamRecovery::inspect(7);assert(!observed["steamRecovery"]["repairable"]);pass("exited/inaccessible original game remains unknown, no launch or PID substitution");
 reset();observed=SleepSteamRecovery::inspect(7);SleepRecoveryAuto::set({{"enabled",true}});auto receipt=SleepSteamRecovery::reconcile(observed,7,g_sleepRecoveryAutoConfigEpoch);assert(receipt["accepted"]&&scopeCalls==1&&running);pass("native caller rebinds fresh identities before a single admitted Valve UI rescope");
 for(int mode=0;mode<6;++mode){reset();observed=SleepSteamRecovery::inspect(7);SleepRecoveryAuto::set({{"enabled",true}});if(mode==0)selected.processCreated++;if(mode==1)steamAccount=43;if(mode==2)steamPid=4001;if(mode==3){localStatus=11;steamOverviewGameid="wrong";}if(mode==4)generation=8;if(mode==5)steamCreated++;
 receipt=SleepSteamRecovery::reconcile(observed,7,g_sleepRecoveryAutoConfigEpoch);assert(!receipt["accepted"]&&scopeCalls==0);}pass("changed game/Steam account/client PID/backend/generation refuses stale write");
 reset();observed=SleepSteamRecovery::inspect(7);SleepRecoveryAuto::set({{"enabled",true}});onSteamCall=[](const auto& op){if(op=="sleep.reconcile")gameExists=false;};receipt=SleepSteamRecovery::reconcile(observed,7,g_sleepRecoveryAutoConfigEpoch);assert(!receipt["accepted"]&&scopeCalls==0);pass("game death after fresh inspection but before CDP admission vetoes mutation");
 reset();SleepRecoveryAuto::set({{"enabled",true}});assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&steamReads==0);pass("enable persists future-wake intent only, no startup/current-game repair");
 reset();saveAllowed=false;auto value=SleepRecoveryAuto::set({{"enabled",true}});assert(!value["ok"]&&!g_sleepRecoveryAutoEnabled);pass("failed preference save does not admit automatic repair");
 reset();begin();assert(jobs.size()==1);job();assert(scopeCalls==1&&SleepRecoveryAuto::get()["phase"]=="confirm-wait");tick=3000;sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending);complete();value=SleepRecoveryAuto::get();assert(value["phase"]=="recorded"&&value["scope"]=="steam"&&value["steamRecovery"]["associationVerified"]);
 const auto evidence=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(evidence["scope"]=="steam"&&!evidence["healthVerified"]&&!evidence["uploaded"]&&evidence.contains("after"));pass("Steam-only automatic wake performs guarded rescope then bounded native verification and local evidence");
  reset();running=true;begin();job();assert(g_sleepRecoveryAutoPending);complete();assert(scopeCalls==0&&SleepRecoveryAuto::get()["phase"]=="recorded"&&SleepRecoveryAuto::get()["steamRecovery"]["associationVerified"]);pass("already-running game gets explicit Steam-current verdict, not generic no-safe-action");
  for(int receiptMode=0;receiptMode<4;++receiptMode){
    reset();localStatus=11;begin();auto contactInspected=SleepSteamRecovery::inspect(7);
    if(receiptMode==1)contactReconcileReceiptOverride={{"requested",true},{"proofAccepted",false},{"accepted",true}};
    if(receiptMode==2)contactReconcileReceiptOverride=true;
    if(receiptMode==3)contactReconcileReceiptOverride={{"proofAccepted",true},{"accepted",true}};
    onSteamCall=[](const auto& op){if(op=="sleep.reconcile")localStatus=4;};
    const auto checkedContact=SleepSteamRecovery::reconcile(contactInspected,7,g_sleepRecoveryAutoConfigEpoch);
    assert(scopeCalls==1&&checkedContact["accepted"]==(receiptMode==0));
    if(receiptMode)assert(checkedContact["ok"]==false&&checkedContact["reason"]=="steam-contact-rescope-not-confirmed");
  }
  pass("R47 native requires a consistent positive contact receipt; missing/wrong-type/contradictory proof cannot be accepted");
  reset();localStatus=11;begin();auto reloginStopped=SleepSteamRecovery::inspect(7);
  onSteamCall=[](const auto& op){if(op=="sleep.reconcile")localStatus=1;};
  const auto pendingCard=SleepSteamRecovery::reconcile(reloginStopped,7,g_sleepRecoveryAutoConfigEpoch);
  assert(scopeCalls==1&&running&&!pendingCard.at("accepted").get<bool>()&&pendingCard.at("reason")=="steam-contact-rescope-not-confirmed");
  auto launching=SleepSteamRecovery::inspect(7);
  assert(!launching.at("steamRecovery").at("associationVerified").get<bool>()&&scopeCalls==1);
  localStatus=4;auto launched=SleepSteamRecovery::inspect(7);
  assert(launched.at("steamRecovery").at("associationVerified").get<bool>()&&scopeCalls==1);
  pass("SSGL startup acknowledgement and state 1 plus list cannot confirm recovery before the exact Running read");
  reset();generation=12523239;running=true;inputContextAvailable=true;controllersObserved=false;
  foregroundPid=selected.pid;steamOverlayApp=steamFocusedApp=2399932135U;SleepRecoveryAuto::set({{"enabled",true}});
  g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(generation);while(!jobs.empty())job();
  g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoArm(generation);
  for(auto elapsed:{94ULL,1766ULL}){tick=elapsed;sleepRecoveryAutoTick();job();assert(scopeCalls==0&&inputCalls==0);}
  running=false;localStatus=11;tick=3328;sleepRecoveryAutoTick();job();
  assert(SleepRecoveryAuto::state.associationHistory.at("firstCurrentAssociationElapsedMs")==94&&
         SleepRecoveryAuto::state.associationHistory.at("firstLossAfterCurrentElapsedMs")==3328);
  assert(scopeCalls==1&&!running&&inputCalls==0);
  complete(false);assert(!SleepRecoveryAuto::get()["steamRecovery"].value("associationVerified",false)&&scopeCalls==1&&inputCalls==0);
  pass("Win5 wake 12523239 sends the exact contact power and both process identities, and a stopped reply stays unconfirmed");
  // Win5 12/28: wall-clock deltas between the first loss observation and
  // the original-route receipt. Keep the fixture's own original identity.
  const auto setupPeer=[](){
    reset();running=true;inputContextAvailable=true;controllersObserved=false;
    foregroundPid=selected.pid;steamOverlayApp=steamFocusedApp=2399932135U;
    begin(true,94);job();assert(scopeCalls==0&&inputCalls==0);
    running=false;localStatus=11;
  };
  const auto peer=[](bool completed){
    const auto c=SleepSteamRecovery::capturedFor(7);
    SleepRecoveryAuto::noteContactPeer(7,c.configEpoch,2399932135U,c.game.pid,c.game.created,c.client,completed);
  };
  const auto observeAt=[](ULONGLONG ms){tick=ms;sleepRecoveryAutoTick();job();};
  struct PeerOrder {ULONGLONG loss,reply;};
  for(const auto order:{PeerOrder{1766,5237},PeerOrder{15391,18878},PeerOrder{23156,22450},
                        PeerOrder{6485,6986},PeerOrder{8032,9553}}){
    for(const bool lateRunning:{false,true}){
      setupPeer();peer(false);bool delivered=false;
      onSteamCall=[&](const auto& op){if(op=="sleep.reconcile"&&lateRunning&&tick>=order.reply+5000)localStatus=4;};
      ULONGLONG sent=0;
      for(auto ms=order.loss;ms<order.loss+12000;ms+=ymcc::sleepsteam::kWakePollMs){
        if(!delivered&&order.reply<=ms){tick=order.reply;peer(true);delivered=true;}
        const auto reads=steamReads;observeAt(ms);
        if(scopeCalls){sent=ms;break;}
        assert(steamReads==reads+1&&inputCalls==0&&!SleepRecoveryAuto::state.listAttempted);
      }
      std::cout<<"WIN5_CONTACT_ORDER "<<order.loss<<" "<<order.reply<<" "<<sent<<" "<<lateRunning<<"\n";
      if(!delivered||sent<order.reply+5000||sent>=order.reply+5000+ymcc::sleepsteam::kWakePollMs)return 23;
      assert(scopeCalls==1&&inputCalls==0&&running==lateRunning);
      complete(false);assert(scopeCalls==1&&inputCalls==0&&SleepRecoveryAuto::get()["steamRecovery"].value("associationVerified",false)==lateRunning);
    }
  }
  pass("Win5 010152/010843/012822 automatic and loss owners spend separate windows; late Running succeeds, persistent 11 never passes");
  setupPeer();peer(false);observeAt(1800);observeAt(3300);observeAt(4800);
  assert(scopeCalls==0);observeAt(6300);assert(scopeCalls==1&&!running);complete(false);assert(scopeCalls==1);
  setupPeer();peer(false);observeAt(1800);localStatus=4;observeAt(3300);
  assert(scopeCalls==1&&running&&inputCalls==0);
  setupPeer();peer(false);observeAt(1800);running=true;localStatus=4;complete(false);assert(!scopeCalls&&!inputCalls);
  setupPeer();peer(false);observeAt(1800);tick=1900;peer(true);observeAt(3300);
  tick=6500;peer(true);observeAt(6900);assert(scopeCalls==1);
  pass("Missing loss notification has a finite grace; list-only is immediate, spontaneous recovery sends nothing, duplicate cannot slide the window");
  for(int mode=0;mode<8;++mode){
    setupPeer();auto c=SleepSteamRecovery::capturedFor(7);
    if(mode==0)++c.game.created;if(mode==1)++c.client.created;if(mode==2)++c.client.account;
    if(mode==3)++c.configEpoch;if(mode==4)++c.generation;if(mode==5)++c.game.pid;
    if(mode==6)c.client.root+=L"-other";
    SleepRecoveryAuto::noteContactPeer(c.generation,c.configEpoch,mode==7?730u:2399932135U,c.game.pid,c.game.created,c.client,true);
    observeAt(1800);assert(scopeCalls==1&&inputCalls==0);
  }
  for(int mode=0;mode<7;++mode){
    setupPeer();peer(false);observeAt(1800);assert(!scopeCalls);tick=1900;peer(true);
    if(mode==0)++selected.processCreated;if(mode==1)++steamCreated;if(mode==2)++steamAccount;
    if(mode==3)generation=8;if(mode==4)steamOverviewGameid="wrong";if(mode==5)SleepRecoveryAuto::set({{"enabled",false}});
    if(mode==6){tick=61000;sleepRecoveryAutoTick();}
    complete(false);assert(!scopeCalls&&!inputCalls);
  }
  // Win5 075209: RunningLost completed at +8.55s, then manual QAM
  // and Home pushed the replay window past the original +14.17s poll.
  for(bool late:{false,true}){
    setupPeer();peer(false);observeAt(7921);tick=8553;peer(true);observeAt(9453);
    const auto captured=SleepSteamRecovery::capturedFor(7);
    const auto manual=[&](ULONGLONG ms){
      tick=ms;SleepRecoveryAuto::noteManualContact(7,captured.configEpoch,2399932135U,captured.game.pid,captured.game.created);
    };
    manual(10048);observeAt(10984);manual(12038);observeAt(12500);observeAt(14171);observeAt(15687);
    assert(!scopeCalls&&!SleepRecoveryAuto::state.listAttempted&&inputCalls==0);
    onSteamCall=[&](const auto& op){if(op=="sleep.reconcile"&&late)localStatus=4;};
    observeAt(17218);
    assert(scopeCalls==1&&SleepRecoveryAuto::state.listAttempted&&running==late&&!inputCalls);
    std::cout<<"WIN5_MANUAL_ORDER "<<tick<<" "<<late<<"\n";
    complete(false);assert(scopeCalls==1&&running==late&&!inputCalls);
  }
  for(int mode=0;mode<9;++mode){
    setupPeer();const auto c=SleepSteamRecovery::capturedFor(7);if(mode!=0)peer(false);
    if(mode==6)SleepRecoveryAuto::state.listAttempted=true;
    if(mode==7)SleepRecoveryAuto::state.commandInFlight=true;
    if(mode==8)SleepRecoveryAuto::state.observeOnlyAfterActionBoundary=true;
    SleepRecoveryAuto::noteManualContact(7+(mode==1),c.configEpoch+(mode==2),2399932135U+(mode==3),
        c.game.pid+(mode==4),c.game.created+(mode==5));
    assert(!SleepRecoveryAuto::state.contactPeerComplete&&!inputCalls&&!scopeCalls);
  }
  pass("Win5 075209 manual QAM/Home complete receipts pace only the original matching pending automatic slot");
  setupPeer();observeAt(30000); // No peer: preserve the existing immediate path.
  assert(scopeCalls==1);
  setupPeer();running=true;localStatus=4;observeAt(30000);peer(false);running=false;localStatus=11;observeAt(58000);
  assert(scopeCalls==1&&!inputCalls);
  pass("Foreign peer cannot hold the list slot; new power/account/Steam/game, disabled, expired and changed GameID cannot spend deferred work");
  reset();localStatus=11;onSteamCall=[](const auto& op){if(op=="sleep.reconcile")localStatus=4;};begin();job();assert(scopeCalls==1&&SleepRecoveryAuto::get()["steamRecovery"]["contactConnected"]==true);complete(false);assert(SleepRecoveryAuto::get()["steamRecovery"]["associationVerified"]==true&&inputCalls==0);pass("R47 exact contact proof permits one Valve scope and requires Running readback before any input path");
  reset();localStatus=11;steamOverviewGameid="wrong";begin();job();assert(g_sleepRecoveryAutoPending);complete(false);assert(scopeCalls==0&&SleepRecoveryAuto::get()["phase"]=="blocked");tick=999999;sleepRecoveryAutoTick();assert(jobs.empty());pass("backend-not-running without exact contact proof is visible blocked, terminal, and never loops/restarts Steam");
 reset();steamAvailable=false;begin();job();complete(false);assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&scopeCalls==0);pass("missing Steam read channel remains unknown/blocked, never auto-enables CDP");
 reset();begin();SleepRecoveryAuto::set({{"enabled",false}});job();assert(scopeCalls==0&&steamReads==0);pass("disable cancels queued Steam-only worker before read/write");
 reset();begin();generation=8;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoTick();job();assert(!g_sleepRecoveryAutoPending&&scopeCalls==0);pass("new sleep cancels stale Steam repair without touching device owners");
 reset();SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoArm(7);g_powerLifecycle=PowerLifecycle::Resuming;tick=30000;sleepRecoveryAutoTick();assert(!g_sleepRecoveryAutoPending&&jobs.empty());pass("power-never-ready wait is bounded, not an input or fan readiness gate");
 reset();queueAllowed=false;begin();assert(g_sleepRecoveryAutoPending&&jobs.empty());
 tick+=ymcc::sleepsteam::kWakePollMs;sleepRecoveryAutoTick();assert(g_sleepRecoveryAutoPending&&jobs.empty());
 tick=SleepRecoveryAuto::state.armed+30000;sleepRecoveryAutoTick();
 assert(SleepRecoveryAuto::get()["reason"]=="automatic-worker-queue-full"&&!g_sleepRecoveryAutoPending&&jobs.empty());
 pass("persistently full worker queue terminates at the original deadline without extra threads");
 reset();begin();tick=50001;sleepRecoveryAutoTick();job();assert(scopeCalls==0&&steamReads==0);pass("late worker cannot repair after its stage timeout");
 reset();running=true;begin();job();complete();sleepRecoveryAutoArm(7);tick+=10000;sleepRecoveryAutoTick();assert(jobs.empty());generation=8;sleepRecoveryAutoArm(8);tick+=1500;sleepRecoveryAutoTick();assert(jobs.size()==1);pass("one Steam check per explicit generation, future legitimate wake remains eligible");


 // MSI 14:12 wake: cached app focus at +1.5s, controller returns at +21s.
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;controllersObserved=false;foregroundPid=steamPid;begin();job();
 assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="settle-wait"&&SleepRecoveryAuto::get()["steamInputRecovery"]["status"]=="waiting-controller"&&inputCalls==0);
 tick=21000;controllersObserved=true;steamFocusedApp=413080;sleepRecoveryAutoTick();job();assert(inputCalls==1&&scopeCalls==0&&g_sleepRecoveryAutoPending);
 complete(false);auto msiEvidence=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(msiEvidence["phase"]=="recorded"&&msiEvidence["settling"]["lastElapsedMs"]>=30000&&msiEvidence["observations"].size()>=3&&msiEvidence["attempts"]["input"]==1);
 pass("MSI empty-controller cached focus cannot finish early; +21s reconnect gets one original-game return and stable rechecks");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;controllersObserved=false;begin();job();complete(false);
 assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::get()["reason"]=="steam-controller-reconnect-not-observed"&&inputCalls==1&&windowPrepCalls==1&&scopeCalls==0);
 pass("no controller reconnect within 60 seconds is bounded failure, never falsely context-current");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();assert(g_sleepRecoveryAutoPending);tick=28500;sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending);
 steamFocusedApp=413080;tick=30000;sleepRecoveryAutoTick();job();assert(inputCalls==1);complete(false);assert(SleepRecoveryAuto::get()["phase"]=="recorded");
 pass("already-current first sample is watched through late focus drift before completing; not an immediate library-only success");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();controllersObserved=false;tick=28500;sleepRecoveryAutoTick();job();controllersObserved=true;tick=30000;sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending);
 tick=39000;sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending);complete(false);assert(SleepRecoveryAuto::get()["phase"]=="recorded");
 pass("a late controller disappearance resets the stable window even when cached focus never changes");
 reset();SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();selected.pid=13000;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);assert(SleepSteamRecovery::captured.game.pid==12932&&SleepSteamRecovery::captured.boundary=="power-suspend-notification");
 if(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoArm(7);tick=1500;sleepRecoveryAutoTick();job();assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0&&scopeCalls==0);
 pass("early suspend notification pins old PID even when delayed queue sees a new game after wake; no replacement launch");
 reset();SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();generation=8;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(8);assert(SleepSteamRecovery::captured.game.pid==12932&&SleepSteamRecovery::captured.generation==8);
 // Bare PBT admission owns hardware first but Steam must still transfer the original witness.
 reset();SleepRecoveryAuto::set({{"enabled",true}});
 {const auto boundary=sgNowFileTime();generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
  sleepRecoveryAutoPrepareSuspend(boundary,7,PowerLifecycle::Ready);
  assert(SleepSteamRecovery::preparedPending&&SleepSteamRecovery::prepared.boundaryGeneration==7&&SleepSteamRecovery::prepared.request->boundaryGeneration==7);
  sleepRecoveryAutoCaptureSuspend(8);
  assert(SleepSteamRecovery::captured.game.pid==12932&&SleepSteamRecovery::captured.generation==8&&SleepSteamRecovery::captured.boundaryGeneration==7&&SleepSteamRecovery::captured.powerBoundaryFileTime==boundary);}
 reset();SleepRecoveryAuto::set({{"enabled",true}});generation=9;g_powerLifecycle=PowerLifecycle::Suspending;
 sleepRecoveryAutoPrepareSuspend(sgNowFileTime(),7,PowerLifecycle::Ready);
 assert(!SleepSteamRecovery::preparedPending&&!SleepSteamRecovery::captureRequest);
 pass("early suspend identity transfers only into the same or immediately next power generation");
 reset();SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();sleepRecoveryAutoCancelPreparedSuspend();g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);assert(SleepSteamRecovery::captured.boundary=="queued-suspend");
 pass("aborted suspend discards early identity receipt, not a stale original-game authority");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();SleepRecoveryAuto::set({{"enabled",false}});tick=21000;sleepRecoveryAutoTick();assert(jobs.empty()&&!g_sleepRecoveryAutoPending&&inputCalls==0);
 pass("single switch off cancels settling checks and late reconnect actions");

 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();
 auto continueReport=SleepSteamRecovery::inspect(7);assert(continueReport["continueRecovery"]["candidate"]&&!continueReport["continueRecovery"]["continueButtonVerified"].get<bool>());
 auto selectedDrift=continueReport["steam"];selectedDrift["overviews"][0]["selectedDisplayStatus"]=11;
 auto continueWaiting=continueVerdict(selectedDrift,continueReport["steamRecovery"]);assert(!continueWaiting["candidate"].get<bool>()&&continueWaiting["reason"]=="steam-selected-client-not-running"&&scopeCalls==0);
 selectedDrift["overviews"][0]["selectedDisplayStatus"]=nullptr;assert(!continueVerdict(selectedDrift,continueReport["steamRecovery"])["candidate"].get<bool>());
 pass("Continue diagnostics require selected and local Running, never turn association alone into a button proof or fake selected state");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();tick=21000;controllersObserved=true;selected.processCreated++;sleepRecoveryAutoTick();job();assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0&&scopeCalls==0);
 pass("same PID with a new creation time during late reconnect cannot recover a replacement game");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();tick=21000;generation=8;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoTick();assert(!g_sleepRecoveryAutoPending&&jobs.empty());
 pass("a new sleep during settling cancels all old-generation reconnect checks");

 for(const auto delay:{0ULL,21000ULL,45000ULL}){
     reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;controllersObserved=false;begin();job();
     tick=std::max<ULONGLONG>(3000,delay);controllersObserved=true;sleepRecoveryAutoTick();job();complete(false);
     assert(SleepRecoveryAuto::get()["phase"]=="recorded"&&inputCalls==1&&windowPrepCalls==1&&scopeCalls==0);
 }
 pass("brand-neutral Steam observation tolerates immediate, 21-second and 45-second enumeration without device rebuilds");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();auto overlaySample=SleepSteamRecovery::inspect(7);overlaySample["steam"]["inputContext"]["focus"]["overlayAppid"]=2399932135U;
 assert(settleReason(overlaySample)=="steam-overlay-focus-active-or-unknown");
 pass("cached original-game focus plus active overlay cannot satisfy the stable game-context window");

 reset();SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();selected.pid=13000;sleepRecoveryAutoPrepareSuspend();g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);
 assert(SleepSteamRecovery::captured.game.pid==12932);sleepRecoveryAutoPrepareSuspend();assert(!SleepSteamRecovery::preparedPending);
 pass("duplicate or delayed suspend broadcast never replaces the earliest original-game identity with a post-wake process");

 reset();running=true;inputContextAvailable=true;registrySteamPid=1736;begin();job();assert(inputCalls==1&&SleepSteamRecovery::captured.client.pid==4000);
 auto staleRegistry=SleepSteamRecovery::inspect(7);assert(staleRegistry["steamClient"]["registeredPid"]==1736&&staleRegistry["steamClient"]["pid"]==4000&&staleRegistry["steamClient"]["source"]=="verified-session-observer"&&staleRegistry["game"]["identityMatches"]==true);
 complete(false);assert(SleepRecoveryAuto::get()["phase"]=="recorded");
 pass("MSI dead registry PID 1736 resolves only to verified Steam observer PID/image/birth, never a game or stale PID");
 reset();running=true;inputContextAvailable=true;begin();steamReadFailure="steam-session-starting";owner={12932,selected.processCreated,true};job();
 assert(SleepRecoveryAuto::get()["phase"]=="game-wait"&&inputCalls==0&&scopeCalls==0);
 tick=10032;owner={};sleepRecoveryAutoTick();job();assert(SleepRecoveryAuto::get()["phase"]=="session-wait"&&inputCalls==0&&g_sleepRecoveryAutoPending);
 tick=13000;steamReadFailure.clear();sleepRecoveryAutoTick();job();assert(inputCalls==1&&scopeCalls==0);complete(false);assert(SleepRecoveryAuto::get()["phase"]=="recorded");
 pass("19:47 ordering: original lease release at +10s then same-account reconnect at +13s does not terminate at +1.5s");
 reset();running=true;inputContextAvailable=true;begin();steamProcessAvailable=false;job();
 assert(SleepRecoveryAuto::get()["phase"]=="session-wait"&&inputCalls==0);auto unknownClient=SleepSteamRecovery::inspect(7);
 assert(unknownClient["game"]["identityMatches"]==true&&unknownClient["game"]["recoveryBindingMatches"]==false&&unknownClient["steamSessionState"]["status"]=="waiting");
 tick=12000;steamProcessAvailable=true;sleepRecoveryAutoTick();job();assert(inputCalls==1);complete(false);
 pass("temporary unreadable Steam identity is separated from live original-game identity and can resume only on the same verified client");
 reset();running=true;inputContextAvailable=true;begin();steamReadFailure="steam-session-starting";job();steamAccount=43;steamReadFailure.clear();tick=13000;sleepRecoveryAutoTick();job();
 assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::get()["reason"]=="steam-original-session-changed"&&inputCalls==0&&scopeCalls==0);
 pass("a real account switch during bounded reconnect refuses original wake authority; no rebinding to another user");
 reset();running=true;inputContextAvailable=true;begin();steamReadFailure="steam-session-starting";job();steamPid++;steamCreated++;steamReadFailure.clear();tick=13000;sleepRecoveryAutoTick();job();
 assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0&&scopeCalls==0);
 pass("Steam restart/PID-birth change during reconnect is not a temporary outage and cannot authorize an old wake");
 reset();running=true;inputContextAvailable=true;begin();steamReadFailure="steam-account-changed";job();assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::get()["reason"]=="steam-live-account-changed"&&inputCalls==0);
 pass("a nonzero live UI account mismatch still terminates; JS/native account checks are never bypassed");
 reset();running=true;inputContextAvailable=true;begin();steamReadFailure="steam-session-starting";job();complete(false);assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&tick<=61000&&inputCalls==0&&scopeCalls==0);
 pass("Steam reconnect never ready is bounded by the original 60s wake deadline without a write or replay");
 reset();running=true;inputContextAvailable=true;begin();steamReadFailure="steam-session-starting";job();SleepRecoveryAuto::set({{"enabled",false}});tick=13000;steamReadFailure.clear();sleepRecoveryAutoTick();assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0);
 pass("disable cancels pending session wait without deferred Steam mutation");
 reset();running=true;inputContextAvailable=true;begin();steamReadFailure="steam-session-starting";job();selected.processCreated++;tick=13000;steamReadFailure.clear();sleepRecoveryAutoTick();job();assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0);
 pass("same PID with a new game birth cannot exploit a session-read retry to substitute the original instance");
 reset();registrySteamPid=selected.pid;steamProcessAvailable=false;auto foreignRegistry=SleepSteamRecovery::session();assert(foreignRegistry.registeredPid==selected.pid&&foreignRegistry.pid==0&&foreignRegistry.reason=="steam-process-unverified");
 pass("registry PID pointing at an actual game is rejected by exact steam.exe image proof, not just liveness");
 reset();registrySteamPid=1736;observerAvailable=false;running=true;inputContextAvailable=true;begin();
 assert(!SleepSteamRecovery::validSession(SleepSteamRecovery::capturedFor(7).client));
 observerAvailable=true;registrySteamPid=steamPid;job();
 const auto unboundWake=SleepRecoveryAuto::get();
 if(unboundWake.value("phase",std::string())!="blocked"||inputCalls||scopeCalls||sessionDiscoveryCalls)
   std::cout<<"UNBOUND_WAKE "<<json({{"phase",unboundWake.value("phase",json())},{"reason",unboundWake.value("reason",json())},{"inputCalls",inputCalls},{"scopeCalls",scopeCalls},{"sessionDiscoveryCalls",sessionDiscoveryCalls}}).dump()<<"\n";
 assert(unboundWake["phase"]=="blocked"&&inputCalls==0&&scopeCalls==0&&sessionDiscoveryCalls==0);
 pass("no verified client at suspend cannot acquire a new post-wake session as if it were the original");

 for(int mode=0;mode<2;++mode){reset();registrySteamPid=1736;if(mode==0)observerWrongRoot=true;else observerWrongBirth=true;
   auto wrongObserver=SleepSteamRecovery::session();assert(!SleepSteamRecovery::validSession(wrongObserver)&&wrongObserver.pid==0);
 }
 pass("observer fallback rejects another install root or stale cached process birth; no blind trust in cached PID");
 reset();running=true;inputContextAvailable=true;registrySteamPid=1736;begin();registryAccountUnavailable=true;steamReadFailure="steam-session-starting";job();
 assert(SleepRecoveryAuto::get()["phase"]=="session-wait"&&inputCalls==0);tick=13000;registryAccountUnavailable=false;steamReadFailure.clear();sleepRecoveryAutoTick();job();assert(inputCalls==1);complete(false);
 pass("cached account only selects a read target during registry outage; zero live account still blocks every write until exact user is ready");

 // Round15: 21:43 failure has a live tracked original but local UI non-running.
 reset();localStatus=11;inputContextAvailable=true;begin();job();
 assert(inputCalls==1&&scopeCalls==1&&SleepRecoveryAuto::get()["steamInputRecovery"]["contextMatched"]==true&&!SleepRecoveryAuto::get()["steamRecovery"]["associationVerified"].get<bool>());
 assert(lastInputRequest["originalTarget"]["pid"]==12932&&lastInputRequest["originalTarget"]["created"]==std::to_string(selected.processCreated)&&lastInputRequest["originalTarget"]["basis"]=="captured-original-tracker");
 complete(false);auto fallbackEvidence=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(fallbackEvidence["phase"]=="blocked"&&fallbackEvidence["attempts"]["input"]==1&&fallbackEvidence["attempts"]["list"]==1&&!fallbackEvidence["after"]["continueRecovery"]["candidate"].get<bool>()&&!fallbackEvidence["healthVerified"].get<bool>());
 pass("live captured original may get ONE native return while ReadyToLaunch; secondary remains blocked, never fabricated recorded");
 for(int status:{0,12,999}){reset();localStatus=status;inputContextAvailable=true;begin();job();assert(inputCalls==0&&scopeCalls==0);}
 pass("unknown/non-ReadyToLaunch overview states never get original-tracker return authority");
  reset();localStatus=11;inputContextAvailable=true;begin(false);job();assert(inputCalls==0&&SleepRecoveryAuto::get()["phase"]=="blocked");
 pass("ReadyToLaunch original-tracker path still requires a real suspend capture");
  for(int mode=0;mode<4;++mode){reset();localStatus=11;inputContextAvailable=true;begin();if(mode==0)selected.processCreated++;if(mode==1)steamPid++;if(mode==2)gamePaused=true;if(mode==3)foregroundPid=13000;job();assert(inputCalls==0&&scopeCalls==(mode==3?1:0));}
 pass("tracker fallback never substitutes game/client identity, resumes manual pause or steals another OS window");
 reset();selected.pid=0;begin();job();auto emptyCapture=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(emptyCapture["after"]["suspendCapture"]["available"]==false&&emptyCapture["after"]["game"]["identityMatches"]==false);
 pass("two zero-PID empty identities cannot be recorded as an available original suspend capture");
  reset();localStatus=11;inputContextAvailable=true;
 assert(sgWriteFileAtomic(SleepRecoveryAuto::reportPath(),json{{"schema",4},{"generation",6},{"configEpoch",1},{"phase","blocked"},{"reason","old-no-game"}}.dump()));
 begin();job();const int savedReads=steamReads,savedInput=inputCalls,savedScope=scopeCalls;const auto savedJobs=jobs.size();
 auto livePath=SleepRecoveryAuto::exportCurrentSnapshot();assert(!livePath.empty());auto liveSnapshot=json::parse(readFile(livePath));
 assert(liveSnapshot["generation"]==7&&liveSnapshot["reportState"]=="pending"&&liveSnapshot["lastCompletedReport"]["generation"]==6&&liveSnapshot["lastCompletedReport"]["sameGenerationAsCurrent"]==false);
 assert(liveSnapshot["after"]["steam"]["overviews"][0]["localDisplayStatus"]==11&&liveSnapshot["observations"][0]["overviews"][0]["localDisplayStatus"]==11);
 assert(liveSnapshot["repairTriggered"]==false&&liveSnapshot["readOnly"]==true&&liveSnapshot["healthVerified"]==false&&liveSnapshot["after"]["repairTicketReusable"]==false);
 assert(steamReads==savedReads&&inputCalls==savedInput&&scopeCalls==savedScope&&jobs.size()==savedJobs&&g_sleepRecoveryAutoPending);
 pass("export copies pending exact statuses and distinguishes old final generation, without inspect/repair/queue/state mutation");
 complete(false);liveSnapshot=json::parse(readFile(SleepRecoveryAuto::exportCurrentSnapshot()));assert(liveSnapshot["reportState"]=="terminal"&&liveSnapshot["lastCompletedReport"]["sameGenerationAsCurrent"]==true);
 pass("terminal copied export agrees with saved final generation while input success cannot imply Continue");
  reset();localStatus=11;inputContextAvailable=true;begin();job();generation=8;g_powerLifecycle=PowerLifecycle::Suspending;
 liveSnapshot=json::parse(readFile(SleepRecoveryAuto::exportCurrentSnapshot()));assert(liveSnapshot["reportState"]=="superseded"&&liveSnapshot["currentPowerGeneration"]==8&&liveSnapshot["generation"]==7&&inputCalls==1);
 sleepRecoveryAutoTick();sleepRecoveryAutoCaptureSuspend(8);if(!jobs.empty())job();running=false;steamFocusedApp=413080;foregroundPid=0;g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoArm(8);tick+=1500;sleepRecoveryAutoTick();job();
 liveSnapshot=json::parse(readFile(SleepRecoveryAuto::exportCurrentSnapshot()));assert(liveSnapshot["generation"]==8&&liveSnapshot["reportState"]=="pending"&&liveSnapshot["attempts"]["input"]==1&&inputCalls==2&&scopeCalls==2);
 pass("two nearby sleeps cancel stale generation then independently return exact same original once in new generation");
 reset();SleepRecoveryAuto::set({{"enabled",true}});const auto idleJobs=jobs.size();liveSnapshot=json::parse(readFile(SleepRecoveryAuto::exportCurrentSnapshot()));assert(liveSnapshot["reportState"]=="idle"&&steamReads==0&&inputCalls==0&&scopeCalls==0&&jobs.size()==idleJobs);
 pass("idle export is pure cached evidence, not an implicit repair or live Steam inspection");

 // Round16: cached AppID != actual original OS foreground. No double action.
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=steamPid;begin();job();
 assert(inputCalls==1&&lastInputRequest["originalWindowReturn"]==true&&lastInputRequest["originalTarget"]["basis"]=="current-association"&&SleepRecoveryAuto::get()["steamInputRecovery"]["contextMatched"]==true);
 complete(false);assert(SleepRecoveryAuto::get()["phase"]=="recorded"&&inputCalls==1);pass("cached original Steam focus with verified Steam foreground gets ONE actual original-window return instead of a no-op");
  reset();localStatus=11;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=steamPid;begin();job();
 assert(inputCalls==1&&lastInputRequest["originalWindowReturn"]==true&&lastInputRequest["originalTarget"]["basis"]=="captured-original-tracker"&&SleepRecoveryAuto::get()["steamInputRecovery"]["contextMatched"]==true);
 complete(false);assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==1&&scopeCalls==1);pass("cached original focus ReadyToLaunch can return original OS window but never changes Continue or counts as recorded");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=steamPid;deferForeground=true;begin();
 onForegroundWait=[](){if(foregroundWaitCalls==2)foregroundPid=selected.pid;};job();assert(inputCalls==1&&foregroundWaitCalls==2&&SleepRecoveryAuto::get()["phase"]=="confirm-wait");
 auto delayedWindow=json::parse(readFile(SleepRecoveryAuto::exportCurrentSnapshot()));assert(delayedWindow["receipt"]["inputResume"]["foregroundWaitMs"]==50&&delayedWindow["receipt"]["inputResume"]["originalWindowFocused"]==true);
 pass("cached JS focus readback waits for a genuinely delayed original OS foreground rather than accepting it early or replaying");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=steamPid;deferForeground=true;begin();job();
 assert(inputCalls==1&&foregroundWaitCalls==30&&g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.receipt["inputResume"]["reason"]=="steam-original-window-not-confirmed");complete(false);assert(inputCalls==1&&foregroundWaitCalls==30&&tick<=61000&&SleepRecoveryAuto::get()["phase"]=="blocked");
 pass("immediate original-window wait remains750ms/30 reads; remaining wake reads end bounded and cannot accept cached AppID or replay");
 for(int mode=0;mode<2;++mode){reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=mode==0?6000:GetCurrentProcessId();begin();job();
  assert(inputCalls==0&&SleepRecoveryAuto::get()["steamInputRecovery"]["repairable"]==false&&SleepRecoveryAuto::get()["steamInputRecovery"]["contextMatched"]==false);}
 pass("cached original AppID cannot steal another application or an active YeManCC settings window");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=steamPid;steamOverlayApp=2399932135U;begin();job();
 assert(inputCalls==0&&SleepRecoveryAuto::get()["steamInputRecovery"]["reason"]=="steam-overlay-focus-active-or-unknown");pass("matching cached AppID plus actual Steam foreground does not bypass active Overlay ownership");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=steamPid;deferForeground=true;begin();onForegroundWait=[](){foregroundPid=6000;};job();
 assert(inputCalls==1&&foregroundWaitCalls==1&&g_sleepRecoveryAutoPending);complete(false);assert(inputCalls==1&&foregroundWaitCalls==1&&foregroundPid==6000&&SleepRecoveryAuto::get()["phase"]=="blocked");pass("user focus change stops native window actions immediately; remaining original-game reads never steal focus or replay");
 for(int mode=0;mode<3;++mode){reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=steamPid;deferForeground=true;begin();
  onForegroundWait=[mode](){if(mode==0)gamePaused=true;if(mode==1){generation=8;g_powerLifecycle=PowerLifecycle::Suspending;}if(mode==2)selected.processCreated++;};
  auto cachedReport=SleepSteamRecovery::inspect(7);auto windowChanged=SleepSteamRecovery::resumeInputContext(cachedReport,7,g_sleepRecoveryAutoConfigEpoch.load());
  assert(inputCalls==1&&foregroundWaitCalls==1&&windowChanged["accepted"]==false&&windowChanged["reason"]=="steam-input-state-changed-after-request");}
 pass("manual pause/new sleep/original birth change during OS foreground confirmation revokes acceptance without releasing owners");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=steamPid;begin(false);job();assert(inputCalls==0);pass("cached-focus actual-window return cannot acquire authority without the original suspend capture");

 // Round32: the exact original native window can be observed in the fresh read
 // immediately after a zero-wait window miss. Retain the failed receipt and
 // the remaining bounded observations, never replay the already sent action.
 const auto delayedField=json::parse(readFile(argv[8]));
 assert(delayedField["implementation"]=="steam-wake-round31-native-predispatch-wait");
 assert(delayedField["inputResume"]["mutated"]==true&&delayedField["inputResume"]["actionAcknowledged"]==true);
 assert(delayedField["inputResume"]["accepted"]==false&&delayedField["inputResume"]["foregroundWaitMs"]==0);
 assert(delayedField["inputResume"]["originalWindowFocused"]==false&&delayedField["after"]["originalGameRecovery"]["originalWindowFocused"]==true);
 assert(delayedField["after"]["steam"]["overviews"][0]["localDisplayStatus"]==11&&!delayedField["actualInputVerified"].get<bool>());
 pass("R31 MSI023942 complete field receipt retains zero-wait miss and later exact original native foreground separately");
 const auto delayedBegin=[](){
   reset();running=false;localStatus=11;inputContextAvailable=true;uiReadbackStale=true;
   extraForegroundPid=6000;extraForegroundPath=L"C:\\Other\\foreign.exe";
   begin();onReturn=[]{foregroundPid=extraForegroundPid;};
   onSteamCall=[](const auto& op){if(op=="sleep.inspect"&&std::any_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-steam-input-resume-result";}))foregroundPid=selected.pid;};
   job();onReturn={};onSteamCall={};
   assert(inputCalls==1&&scopeCalls==1&&pidActivateCalls==0);
   assert(SleepRecoveryAuto::state.receipt["inputResume"]["reason"]=="steam-original-window-not-confirmed");
   assert(SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false&&SleepRecoveryAuto::state.receipt["inputResume"]["foregroundWaitMs"]==0);
   assert(SleepRecoveryAuto::state.last["foreground"]["role"]=="original-game");
 };
 delayedBegin();
#if __DELAYED_WINDOW_BASELINE__
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="blocked");
 assert(SleepRecoveryAuto::state.timeline.empty());
 pass("baseline reproduces early owner termination despite the fresh read already matching the original window");
#else
 assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.postReturnDelayedWindowObserved);
 assert(SleepRecoveryAuto::state.timeline.size()==1&&SleepRecoveryAuto::state.inputAttempted);
 complete(false);auto delayedLost=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(delayedLost["phase"]=="blocked"&&delayedLost["recordEpoch"]==60.0);
 assert(delayedLost["settling"]["lastElapsedMs"]==58500&&delayedLost["settling"]["samples"]==39&&delayedLost["observations"].size()==39);
 assert(delayedLost["receipt"]["inputResume"]["accepted"]==false&&delayedLost["after"]["steam"]["overviews"][0]["localDisplayStatus"]==11);
 assert(delayedLost["postReturnObservation"]["delayedOriginalWindowObserved"]==true);
 assert(!delayedLost["healthVerified"].get<bool>()&&inputCalls==1&&scopeCalls==1&&pidActivateCalls==0);
 pass("delayed original readback retains native11 observations to the original deadline without promoting receipt or sending a second return");
 delayedBegin();tick=35000;localStatus=4;running=true;steamFocusedApp=2399932135U;sleepRecoveryAutoTick();job();complete(false);
 auto delayedHealthy=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(delayedHealthy["phase"]=="recorded"&&delayedHealthy["settling"]["lastElapsedMs"]>=58500);
 assert(delayedHealthy["receipt"]["inputResume"]["accepted"]==false&&!delayedHealthy["healthVerified"].get<bool>());
 assert(inputCalls==1&&scopeCalls==1&&pidActivateCalls==0);
 pass("later genuine synthetic original context convergence is observable while the failed action receipt stays unchanged and gameplay unverified");
 delayedBegin();foregroundPid=steamPid;localStatus=4;running=false;tick=3000;sleepRecoveryAutoTick();job();
 assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.postReturnForegroundWait&&scopeCalls==1&&inputCalls==1&&pidActivateCalls==0);
 assert(SleepRecoveryAuto::state.timeline.back()["stage"]=="post-return-foreground-wait");
 pass("foreground loss after delayed readback keeps reads and blocks rescope or PID activation from stealing the foreground");
 for(int mode=0;mode<6;++mode){delayedBegin();if(mode==0)SleepRecoveryAuto::set({{"enabled",false}});
   if(mode==1)generation++;if(mode==2)selected.processCreated++;if(mode==3)steamCreated++;if(mode==4)steamAccount++;if(mode==5)gamePaused=true;
   tick=3000;sleepRecoveryAutoTick();if(!jobs.empty())job();assert(!g_sleepRecoveryAutoPending&&inputCalls==1&&scopeCalls==1&&pidActivateCalls==0);}
 pass("off/new sleep/original PID birth/Steam birth/account/manual pause revoke delayed-readback observations with no replay");
 assert(SleepRecoveryAuto::delayedOriginalWindowReadback(delayedField["inputResume"],delayedField["before"],delayedField["after"]));
 for(int mode=0;mode<22;++mode){auto q=delayedField["inputResume"],b=delayedField["before"],a=delayedField["after"];
   if(mode==0)q["mutated"]=false;if(mode==1)q["actionAcknowledged"]=false;if(mode==2)q["accepted"]=true;
   if(mode==3)q["reason"]="live-readback-failed";if(mode==4)q["stage"]="sleep-inspect";if(mode==5)q["originalIdentityStable"]=false;
   if(mode==6)q["nativeAdmissionReason"]="steam-input-foreground-changed";if(mode==7)q["originalPid"]=10945;if(mode==8)q["originalCreated"]="134363901017334320";
   if(mode==9)a["game"]["identityMatches"]=false;if(mode==10)a["game"]["recoveryBindingMatches"]=false;
   if(mode==11)a["suspendCapture"]["available"]=false;if(mode==12)a["steamSessionState"]["ready"]=false;
   if(mode==13)a["gamePause"]["paused"]=true;if(mode==14)a["gamePause"]["available"]=false;
   if(mode==15)a["foreground"]["role"]="steam-ui";if(mode==16)a["foreground"]["pid"]=10945;if(mode==17)a["foreground"]["created"]="134363901017334320";
   if(mode==18)a["steamClient"]["created"]="134363898746040363";if(mode==19)a["originalGameRecovery"]["jointBindingVerified"]=false;
   if(mode==20)q["mutated"]="true";if(mode==21)q.erase("actionAcknowledged");
   assert(!SleepRecoveryAuto::delayedOriginalWindowReadback(q,b,a));}
 pass("field-bound delayed-readback predicate rejects wrong stage/type/identity/session/pause/foreground and missing native evidence");
 assert(std::none_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-recovery-automatic-accepted"&&f.second.value("observationOnly",false)==false;}));
#endif
 // Round17: UI-focus cache uncertainty must not terminate exact YMCC PID postflight.
 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;foregroundPid=steamPid;begin();job();
 assert(inputCalls==1&&scopeCalls==0&&g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="confirm-wait");
 assert(SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false&&SleepRecoveryAuto::state.receipt["inputResume"]["verificationPending"]==true);
 assert(SleepRecoveryAuto::state.receipt["inputResume"]["windowReturnObserved"]==true&&SleepRecoveryAuto::state.last["foreground"]["pid"]==12932);
 assert(SleepRecoveryAuto::state.last["originalGameRecovery"]["originalInstanceMatched"]==true&&SleepRecoveryAuto::state.last["originalGameRecovery"]["steamUiInputFocusMatched"]==false);
 assert(lastInputRequest["originalTarget"]["basis"]=="current-association"&&lastInputRequest["originalTarget"]["pid"]==12932);
 assert(std::any_of(facts.begin(),facts.end(),[](const auto& e){return e.first=="sleep-recovery-automatic-observing";}));
 assert(std::none_of(facts.begin(),facts.end(),[](const auto& e){return e.first=="sleep-recovery-automatic-accepted";}));
 pass("exact original YMCC PID window survives stale Desktop UI readback; pending is NOT an input ACK and logs a fresh after");
 steamFocusedApp=2399932135U;complete(false);auto delayedUiEvidence=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(inputCalls==1&&delayedUiEvidence["phase"]=="recorded"&&delayedUiEvidence["receipt"]["inputResume"]["accepted"]==false&&delayedUiEvidence["attempts"]["input"]==1);
 assert(delayedUiEvidence["after"]["steamInputRecovery"]["contextMatched"]==true&&!delayedUiEvidence["healthVerified"].get<bool>());
 pass("late UI cache catch-up is observed without RETURN replay or rewriting the original uncertain receipt into accepted");
 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;begin();job();complete(false);
 assert(inputCalls==1&&scopeCalls==0&&SleepRecoveryAuto::get()["phase"]=="blocked"&&tick<=61000);
 assert(SleepRecoveryAuto::state.last["originalGameRecovery"]["originalWindowFocused"]==true&&SleepRecoveryAuto::state.last["steamInputRecovery"]["contextMatched"]==false);
 pass("UI cache never catches up: observe until the original 60s deadline, distinguish native window from unverified input, no success fabrication");
 reset();localStatus=11;inputContextAvailable=true;uiReadbackStale=true;foregroundPid=steamPid;begin();job();
 assert(g_sleepRecoveryAutoPending&&inputCalls==1&&scopeCalls==1);complete(false);auto s0Evidence=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(s0Evidence["phase"]=="blocked"&&s0Evidence["after"]["steam"]["overviews"][0]["localDisplayStatus"]==11&&s0Evidence["after"]["originalGameRecovery"]["originalInstanceMatched"]==true);
 assert(s0Evidence["after"]["foreground"]["pid"]==12932&&s0Evidence["before"]["foreground"]["pid"]==4000&&!s0Evidence["after"]["continueRecovery"]["candidate"].get<bool>());
 pass("23:06 S0 shape: stable original PID/window plus stale UI and status11 remains separate from genuine Continue recovery; after is not before");
 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;deferForeground=true;begin();job();
 assert(inputCalls==1&&foregroundWaitCalls==30&&g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false);complete(false);assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==1&&foregroundWaitCalls==30);
 pass("UI pending preserves only bounded reads and never bypasses native original-window confirmation");
 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;deferForeground=true;begin();
 onForegroundWait=[]{if(foregroundWaitCalls==3)foregroundPid=selected.pid;};job();assert(g_sleepRecoveryAutoPending&&inputCalls==1&&foregroundWaitCalls==3);
 pass("UI-cache miss still permits 750ms read-only original-PID foreground postflight, not a second RETURN");
 for(int mode=0;mode<5;++mode){reset();running=true;inputContextAvailable=true;uiReadbackStale=true;begin();
   onReturn=[mode]{if(mode==0)selected.processCreated++;if(mode==1)gameExists=false;if(mode==2)steamCreated++;if(mode==3)gamePaused=true;if(mode==4)foregroundPid=6000;};job();
   if(mode==4){assert(g_sleepRecoveryAutoPending);complete(false);}
   assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==1&&SleepRecoveryAuto::state.receipt["inputResume"]["verificationPending"]==false);
 }
 pass("post-RETURN game death/PID reuse, Steam restart, manual pause or user foreground change revokes pending authority");
 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;begin();job();SleepRecoveryAuto::set({{"enabled",false}});tick=13000;sleepRecoveryAutoTick();
 assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==1);pass("explicit off cancels UI-cache observation without deferred action");
 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;begin();job();selected.processCreated++;tick=3000;sleepRecoveryAutoTick();job();
 assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==1&&SleepRecoveryAuto::state.last["game"]["identityMatches"]==false);
 pass("read-only pending observation refuses later PID-birth substitution using the same original game contract");
 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;begin();onReturn=[]{steamReadFailure="steam-read-unavailable";};job();
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.last["steamSessionState"]["ready"]==false&&SleepRecoveryAuto::state.last["foreground"]["pid"]==12932);
 pass("failed post-action read stays a fresh unavailable after, not a retained pre-action snapshot or a false PID/input success");
 reset();rejectListMutation=true;foregroundPid=steamPid;begin();job();auto failedListEvidence=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(scopeCalls==1&&failedListEvidence["phase"]=="blocked"&&failedListEvidence["before"]["steamRecovery"]["associationVerified"]==false&&failedListEvidence["after"]["steamRecovery"]["associationVerified"]==true);
 assert(failedListEvidence["receipt"]["accepted"]==false);pass("even rejected list receipts retain actual new after without converting rejected ACK into success");

 // Round18: an acknowledged Steam RETURN that did not restore the OS window
 // may use the SAME captured YMCC PID, once, with fresh positive UI guards.
 reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;writes=false;begin();job();
 assert(inputCalls==1&&scopeCalls==0&&pidActivateCalls==1&&pidProbeCalls==1&&foregroundWaitCalls==30&&g_sleepRecoveryAutoPending);
 auto directPidReceipt=SleepRecoveryAuto::state.receipt["inputResume"];
 assert(directPidReceipt["accepted"]==true&&directPidReceipt["pidWindowActivation"]["attempted"]==true&&directPidReceipt["originalWindowFocused"]==true);
 complete(false);auto directPidEvidence=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(directPidEvidence["phase"]=="recorded"&&directPidEvidence["attempts"]["input"]==1&&directPidEvidence["attempts"]["pidWindow"]==1&&!directPidEvidence["healthVerified"].get<bool>());
 assert(pidActivateCalls==1&&inputCalls==1&&directPidEvidence["after"]["originalGameRecovery"]["originalWindowFocused"]==true);
 pass("acknowledged Steam no-op gets one existing YMCC PID window handoff, no input-device gate or process thaw; stable readback never replays it");
 reset();localStatus=11;inputContextAvailable=true;uiReadbackStale=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;begin();job();
  assert(pidActivateCalls==1&&inputCalls==1&&scopeCalls==1&&g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false&&SleepRecoveryAuto::state.receipt["inputResume"]["verificationPending"]==true);
 complete(false);auto readyPidEvidence=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(readyPidEvidence["phase"]=="blocked"&&readyPidEvidence["attempts"]["pidWindow"]==1&&readyPidEvidence["after"]["steam"]["overviews"][0]["localDisplayStatus"]==11&&!readyPidEvidence["after"]["continueRecovery"]["candidate"].get<bool>());
 pass("ReadyToLaunch primary PID handoff can restore the original window without fabricating Running/Continue or an uncertain Steam input ACK");
 reset();running=true;inputContextAvailable=true;pidWindowExists=true;begin();job();assert(inputCalls==1&&pidActivateCalls==0&&pidFindCalls==0);complete(false);
 pass("original game already foreground after RETURN gets no duplicate PID activation/probe");
 for(int mode=0;mode<3;++mode){reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;
   if(mode==0)pidWindowExists=false;if(mode==1)pidWindowResponsive=false;if(mode==2)pidWindowMismatch=true;begin();job();if(g_sleepRecoveryAutoPending)complete(false);
   assert(pidActivateCalls==0&&inputCalls==1&&SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::state.receipt["inputResume"]["pidWindowActivation"]["attempted"]==false);
 }
 pass("missing/unresponsive/reused window cannot authorize a PID handoff or success, no fallback process discovery");
 for(int mode=0;mode<6;++mode){reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;begin();
   onPidProbe=[mode]{if(mode==0)selected.processCreated++;if(mode==1)gameExists=false;if(mode==2)steamCreated++;if(mode==3)gamePaused=true;if(mode==4)generation=8;if(mode==5)g_sleepRecoveryAutoEnabled=false;};job();
   assert(pidActivateCalls==0&&inputCalls==1);
 }
 pass("PID probe race: game birth/death, Steam restart, manual pause, new power generation or off all revoke the native action");
 reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;begin();onPidProbe=[]{inputInteractiveIdle=false;};job();if(g_sleepRecoveryAutoPending)complete(false);
 assert(pidActivateCalls==0&&SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::state.receipt["inputResume"]["pidWindowActivation"]["reason"]=="steam-interactive-ui-active-or-unknown");
 pass("menu opened during bounded WM_NULL probe is seen by a NEW Steam read and prevents direct native foreground activation");
 reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;begin();onPidProbe=[]{foregroundPid=GetCurrentProcessId();};job();if(g_sleepRecoveryAutoPending)complete(false);
 assert(pidActivateCalls==0&&SleepRecoveryAuto::get()["phase"]=="blocked");pass("user foreground change during native probe cannot borrow earlier idle guards");
 reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;begin();onReturn=[]{foregroundPid=GetCurrentProcessId();};job();
 assert(pidActivateCalls==0&&pidProbeCalls==0);pass("changing to another allowed YeManCC foreground AFTER Valve RETURN still cannot authorize stealing that window with the PID fallback");
 reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;begin();onPidProbe=[]{controllersObserved=false;};job();
 assert(pidActivateCalls==0&&inputCalls==1);pass("controller disappearance during PID probe denies native handoff instead of rebuilding or assuming a device");
 reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;pidApiAccepted=false;pidActivationFocusesOriginal=false;begin();job();if(g_sleepRecoveryAutoPending)complete(false);
 assert(pidActivateCalls==1&&foregroundWaitCalls==60&&SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::state.receipt["inputResume"]["pidWindowActivation"]["apiAccepted"]==false);
 tick=99999;sleepRecoveryAutoTick();assert(pidActivateCalls==1&&jobs.empty());pass("Windows foreground-lock refusal gets bounded after-checks, no Alt injection/AttachThreadInput/repeated focus or accepted gameplay claim");
 for(int mode=0;mode<3;++mode){reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;begin();
   onPidActivation=[mode]{if(mode==0)selected.processCreated++;if(mode==1)gamePaused=true;if(mode==2)steamCreated++;};job();
   assert(pidActivateCalls==1&&SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false&&SleepRecoveryAuto::state.receipt["inputResume"]["verificationPending"]==false);
 }
 pass("identity/session/pause change while Windows accepts a PID foreground request remains failed, never healthy input or retained Continue");
 reset();running=true;inputContextAvailable=true;auto guardSteam=json{{"ok",true},{"inputContext",inputContext()}};assert(pidWindowReturnBlock(guardSteam,2399932135U).empty());
 for(int mode=0;mode<14;++mode){auto denied=guardSteam;auto& c=denied["inputContext"];
   if(mode==0)c["focus"]["appid"]=-3;if(mode==1)c["focus"]["overlayAppid"]=2399932135U;if(mode==2)c["controllers"]=json::array();if(mode==3)c["controllers"][0]["index"]=0xffffffffU;
   if(mode==4)c["editor"]["dirty"]=true;if(mode==5)c["editor"]["updating"]=true;if(mode==6)c["interactive"].erase("available");if(mode==7)c["interactive"]["lockScreen"]=true;
   if(mode==8)c["interactive"]["menuOpen"]=1;if(mode==9)c["interactive"]["keyboard"]=true;
   if(mode==10)c["interactive"]="idle";if(mode==11)c["editor"]=nullptr;if(mode==12)c["focus"]=json::array();if(mode==13)c["controllers"]=json::array({nullptr});
   assert(!pidWindowReturnBlock(denied,2399932135U).empty());
 }
 pass("positive native PID guard rejects malformed/unknown UI, active overlay/editor/lock/menu/keyboard and invalid controller identity; a bare idle boolean is insufficient");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;
 const auto controllerReport=SleepSteamRecovery::inspect(7);
 assert(controllerReport["steamInputRecovery"]["contextMatched"]==true);
 for(int mode=0;mode<5;++mode){
   auto bad=controllerReport;
   auto& controllers=bad["steam"]["inputContext"]["controllers"];
   if(mode==0)controllers[0].erase("type");
   if(mode==1)controllers.push_back(controllers[0]);
   if(mode==2)controllers[0]["type"]=-1;
   if(mode==3)controllers[0]["index"]=0xffffffffU;
   if(mode==4)for(unsigned index=1;index<=16;++index)controllers.push_back({{"index",index},{"type",2}});
   Binding binding;binding.status="tracked";binding.appid=2399932135U;
   const auto input=inputVerdict(bad["steam"],binding,bad["steamRecovery"],true,true,true,true);
   assert(input["contextMatched"]==false&&input["repairable"]==false&&input["reason"]=="steam-controller-list-not-exact");
   bad["game"]["identityMatches"]=true;
   bad["suspendCapture"]["available"]=true;
   assert(settleReason(bad)=="steam-controller-list-not-exact");
 }
 pass("malformed nonempty controller data cannot authorize input return or count as a settled reconnect");

 reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;begin();onPidProbe=[]{steamOverviewGameid="14259554480910499840";};job();
 assert(pidActivateCalls==0&&inputCalls==1&&SleepRecoveryAuto::state.receipt["inputResume"]["pidWindowActivation"]["reason"]=="original-pid-return-binding-changed");
 pass("fresh native PID handoff cannot borrow another 64bit GameID even when the original process is still alive");
 reset();running=true;inputContextAvailable=true;deferForeground=true;foregroundPid=steamPid;pidWindowExists=true;begin();onPidProbe=[]{auto at=SleepSteamRecovery::localSecond(selected.processCreated);sgWriteFileAtomic((fspath::path(steamRoot)/L"logs"/L"gameprocess_log.txt").wstring(),"["+at+"] AppID 2399932135 no longer tracking PID 12932\n");};job();
 assert(pidActivateCalls==0&&inputCalls==1&&SleepRecoveryAuto::get()["phase"]=="blocked");
 pass("removing native gameprocess tracking during a PID probe revokes the Steam handoff instead of focusing an unrelated or unbound application");
 // Actual verified identity, not discovery metadata, owns Steam admission.
 for(int mode=0;mode<2;++mode){reset();running=true;inputContextAvailable=true;registrySteamPid=mode?steamPid:1736;begin();
   onSteamCall=[mode](const std::string& op){if(op=="sleep.inspect"&&steamReads==0)registrySteamPid=mode?1736:steamPid;};job();
   assert(inputCalls==1&&SleepRecoveryAuto::get()["phase"]=="confirm-wait");complete(false);assert(SleepRecoveryAuto::get()["phase"]=="recorded");
 }
 pass("registry PID/source recovery changes during initial read cannot veto a RETURN bound to the unchanged verified Steam process/birth/account/root");
 reset();registrySteamPid=1736;begin();onSteamCall=[](const std::string& op){if(op=="sleep.inspect"&&steamReads==0)registrySteamPid=steamPid;};job();
 assert(scopeCalls==1&&SleepRecoveryAuto::state.steamStatus["associationVerified"]==true);
 pass("the same provenance-only transition cannot falsely block a native list rescope either");
 reset();auto originalEvidence=SleepSteamRecovery::clientIdentity(SleepSteamRecovery::session());auto diagnosticChange=originalEvidence;
 diagnosticChange["source"]="verified-session-observer";diagnosticChange["reason"]="diagnostic-not-identity";diagnosticChange["registeredPid"]=1736;diagnosticChange["registeredPidMatchesVerified"]=false;diagnosticChange["integrityRid"]=nullptr;
 assert(SleepSteamRecovery::sameClientEvidence(originalEvidence,diagnosticChange));
 for(int mode=0;mode<9;++mode){auto changed=originalEvidence;
   if(mode==0)changed["pid"]=0;if(mode==1)changed["pid"]=4001;if(mode==2)changed["created"]="134361500000000001";if(mode==3)changed["identityToken"]="different-session";
   if(mode==4)changed["processVerified"]=false;if(mode==5)changed["accountKnown"]=false;if(mode==6)changed.erase("created");if(mode==7)changed["created"]="0";if(mode==8)changed["created"]=134361500000000000ULL;
   assert(!SleepSteamRecovery::sameClientEvidence(originalEvidence,changed));
 }
 pass("discovery/probe fields are diagnostic only; absent/unverified process/account, zero/reused PID, invalid birth or another real session still cannot pass native admission");
 auto normalizedSession=SleepSteamRecovery::session();auto spellingChange=normalizedSession;
 std::transform(spellingChange.root.begin(),spellingChange.root.end(),spellingChange.root.begin(),[](wchar_t ch){return ch==L'\\'?L'/':static_cast<wchar_t>(towlower(ch));});
 assert(SleepSteamRecovery::sameClientEvidence(SleepSteamRecovery::clientIdentity(normalizedSession),SleepSteamRecovery::clientIdentity(spellingChange)));
 spellingChange.root+=L"-other-install";assert(!SleepSteamRecovery::sameClientEvidence(SleepSteamRecovery::clientIdentity(normalizedSession),SleepSteamRecovery::clientIdentity(spellingChange)));
 pass("same verified Steam root path spelling/case is canonical identity; another install remains a different Steam session");
 auto anotherAccount=normalizedSession;anotherAccount.account++;
 assert(!SleepSteamRecovery::sameClientEvidence(SleepSteamRecovery::clientIdentity(normalizedSession),SleepSteamRecovery::clientIdentity(anotherAccount)));
 pass("same client PID/birth with a different actual account still produces a different session identity token");

 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();auto stableIdentityReport=SleepSteamRecovery::inspect(7);SettleWindow provenanceWindow;bool provenanceComplete=false;
 {
   SettleWindow window;
   auto disconnected=stableIdentityReport;
   disconnected["steam"]["inputContext"]["controllers"]=json::array();
   assert(!window.observe(stableIdentityReport,1500));
   assert(!window.observe(disconnected,48000));
   assert(!window.observe(stableIdentityReport,49000));
   assert(!window.observe(stableIdentityReport,58500)&&"two observations after reconnect cannot borrow earlier samples");
   assert(window.observe(stableIdentityReport,59500));
   assert(window.samples==5&&window.summary().at("stableSamples")==3);
   assert(!window.observe(stableIdentityReport,49000)&&window.stableSamples==1);
   assert(!window.observe(stableIdentityReport,49000)&&window.stableSamples==1);
   assert(!window.observe(stableIdentityReport,58000)&&window.stableSamples==2);
   assert(window.observe(stableIdentityReport,59000));
   auto replacement=stableIdentityReport;
   replacement["steamClient"]["pid"]=4001;
   assert(!window.observe(replacement,59500)&&window.stableSamples==1);
   pass("controller reconnect requires three matching observations in the new stable interval");
 }
 for(unsigned i=1;i<=20;++i){auto sample=stableIdentityReport;sample["steamClient"]["registeredPid"]=i%2?1736:4000;sample["steamClient"]["source"]=i%2?"verified-session-observer":"verified-active-process";sample["steamClient"]["integrityRid"]=i%2?json():json(12288);provenanceComplete=provenanceWindow.observe(sample,i*1500);}
 assert(provenanceComplete&&provenanceWindow.stableSince==1500);pass("alternating discovery PID/source/probe metadata cannot perpetually reset the 9s stable window of the same verified Steam identity");
 for(const auto key:{"pid","created","identityToken"}){auto changed=stableIdentityReport;if(std::string(key)=="pid")changed["steamClient"][key]=4001;else changed["steamClient"][key]="134361500000000001";
   SettleWindow genuineChange;assert(!genuineChange.observe(stableIdentityReport,1500));assert(!genuineChange.observe(stableIdentityReport,15000));assert(genuineChange.observe(stableIdentityReport,30000));assert(!genuineChange.observe(changed,31500)&&genuineChange.stableSince==31500);}
 pass("actual Steam PID/birth/session-token changes still reset the stable identity observation; ignoring discovery metadata does not erase session changes");
 auto pairedControllers=stableIdentityReport;
 auto& pairedContext=pairedControllers["steam"]["inputContext"];
 pairedContext["controllers"].push_back({{"index",1},{"type",3}});
 pairedContext["configQueries"]=json::array({{{"index",0},{"status","available"},{"urlIdentity",41}},
                                              {{"index",1},{"status","available"},{"urlIdentity",42}}});
 auto swappedControllers=pairedControllers;
 auto& swappedContext=swappedControllers["steam"]["inputContext"];
 std::reverse(swappedContext["controllers"].begin(),swappedContext["controllers"].end());
 std::reverse(swappedContext["configQueries"].begin(),swappedContext["configQueries"].end());
 SettleWindow controllerOrder;
 assert(!controllerOrder.observe(pairedControllers,1500));
 assert(!controllerOrder.observe(swappedControllers,15000));
 assert(controllerOrder.observe(pairedControllers,30000)&&controllerOrder.stableSince==1500);
 for(auto field:{"controllers","configQueries"}){
   auto changed=swappedControllers;
   changed["steam"]["inputContext"][field][0][std::string_view(field)=="controllers"?"type":"urlIdentity"]=99;
   auto changedWindow=controllerOrder;
   assert(!changedWindow.observe(changed,31500)&&changedWindow.stableSince==31500);
 }
 pass("controller and config order alone does not restart stable observation; content changes still restart it");

 // Input-context recovery is a distinct production path, independent of list repair.
 auto captureOriginal=[](){SleepRecoveryAuto::set({{"enabled",true}});g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);assert(jobs.size()==1);job();g_powerLifecycle=PowerLifecycle::Ready;};
 reset();sleepRecoveryAutoCaptureSuspend(7);assert(SleepSteamRecovery::captured.generation==0&&jobs.empty());pass("disabled preference never captures or queues pre-sleep Steam work");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;captureOriginal();
 unsigned transientInspectCalls=0;onSteamCall=[&](const std::string& op){if(op=="sleep.inspect"){++transientInspectCalls;steamAccount=transientInspectCalls==1?99:42;}};
 auto transientSession=SleepSteamRecovery::inspect(7);
 assert(transientSession["steamSessionRetry"]["attempted"]==true&&transientSession["steamSessionRetry"]["attempts"]==2&&transientSession["steamSessionRetry"]["recovered"]==true);
 assert(transientSession["steamSessionState"]["status"]=="current"&&transientSession["steamRecovery"]["status"]=="current");
 pass("transient Steam ActiveUser/session read race gets two bounded read-only retries and recovers without mutating or changing the captured account");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;captureOriginal();
 onSteamCall=[](const std::string& op){if(op=="sleep.inspect")steamAccount=99;};
 auto persistentSession=SleepSteamRecovery::inspect(7);
 assert(persistentSession["steamSessionRetry"]["attempted"]==true&&persistentSession["steamSessionRetry"]["attempts"]==1&&persistentSession["steamSessionRetry"]["recovered"]==false);
 assert(persistentSession["steamSessionState"]["status"]=="changed"&&!persistentSession["steamRecovery"]["repairable"].get<bool>());
 pass("persistent Steam account change remains fail-closed after bounded retries, with explicit retry/current-state evidence and no repair action");
reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;captureOriginal();
 assert(SleepSteamRecovery::captured.game.pid==12932&&SleepSteamRecovery::captured.inputBefore["steam"]["inputContext"]["focus"]["appid"]==2399932135U);
 assert(!SleepSteamRecovery::captured.inputBefore["physicalPreSleepVerified"].get<bool>());sleepRecoveryAutoCaptureSuspend(7);assert(jobs.empty());pass("sleep boundary captures original instance once plus paired read, without claiming physical pre-sleep proof");
 reset();running=true;inputContextAvailable=true;captureOriginal();steamFocusedApp=413080;begin();job();assert(inputCalls==1&&scopeCalls==0&&SleepRecoveryAuto::get()["phase"]=="confirm-wait");tick=3000;sleepRecoveryAutoTick();job();
 complete();auto inputSaved=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(inputSaved["schema"]==4&&inputSaved["after"]["steamInputRecovery"]["contextMatched"]==true&&!inputSaved["healthVerified"].get<bool>()&&inputSaved["after"]["steamInputRecovery"]["gameInputVerified"]==false);
 pass("automatic wake returns to exact original Steam input context even when running list was already current; actual input remains unverified");
 reset();running=true;inputContextAvailable=true;captureOriginal();running=false;begin();job();assert(inputCalls==1&&scopeCalls==1);tick=3000;sleepRecoveryAutoTick();job();assert(SleepRecoveryAuto::get()["steamInputRecovery"]["contextMatched"]==true);pass("UI rescope and original input return have separate bounded actions and one verification");
 reset();running=true;inputContextAvailable=true;begin(false);job();assert(inputCalls==0&&SleepRecoveryAuto::get()["steamInputRecovery"]["reason"]=="steam-original-target-not-captured-at-suspend");pass("no sleep-bound original identity means no speculative focus override");
 reset();running=true;inputContextAvailable=true;captureOriginal();foregroundPid=6000;auto userReport=SleepSteamRecovery::inspect(7);assert(!userReport["steamInputRecovery"]["repairable"].get<bool>());assert(userReport["foreground"]["role"]=="unknown"&&inputCalls==0);pass("foreground owned by another application is never stolen by automatic Steam return");
 reset();running=true;inputContextAvailable=true;captureOriginal();auto staleInput=SleepSteamRecovery::inspect(7);onSteamCall=[](const std::string& op){if(op=="sleep.input-resume")foregroundPid=6000;};auto deniedInput=SleepSteamRecovery::resumeInputContext(staleInput,7,g_sleepRecoveryAutoConfigEpoch.load());assert(!deniedInput["accepted"].get<bool>()&&inputCalls==0);pass("native admission rechecks foreground just before CDP and refuses intervening user focus");
 reset();running=true;inputContextAvailable=true;captureOriginal();auto pausedInput=SleepSteamRecovery::inspect(7);gamePaused=true;auto pausedReceipt=SleepSteamRecovery::resumeInputContext(pausedInput,7,g_sleepRecoveryAutoConfigEpoch.load());assert(!pausedReceipt["accepted"].get<bool>()&&inputCalls==0);gamePaused=false;sgWriteFileAtomic(SG_SLEEP_LEASE_DIR+L"\\12932.txt","owned lease");pausedReceipt=SleepSteamRecovery::resumeInputContext(pausedInput,7,g_sleepRecoveryAutoConfigEpoch.load());assert(!pausedReceipt["accepted"].get<bool>()&&inputCalls==0);pass("manual or sleep-pause ownership blocks input refocus without releasing another owner");
 reset();running=true;inputContextAvailable=true;captureOriginal();selected.pid=13000;auto replaced=SleepSteamRecovery::inspect(7);assert(replaced["game"]["pid"]==12932&&!replaced["game"]["identityMatches"].get<bool>()&&!replaced["steamInputRecovery"]["repairable"].get<bool>());pass("a new detected game after wake cannot replace the captured original Steam target");
 reset();running=true;inputContextAvailable=true;captureOriginal();steamPid++;auto newClient=SleepSteamRecovery::inspect(7);assert(newClient["suspendCapture"]["available"].get<bool>()&&!newClient["suspendCapture"]["clientMatched"].get<bool>()&&newClient["game"]["identityMatches"].get<bool>()&&newClient["steamSessionState"]["status"]=="changed"&&!newClient["steamInputRecovery"]["repairable"].get<bool>());pass("changed Steam client/session invalidates captured input-return authority");
 reset();running=true;inputContextAvailable=true;captureOriginal();auto liveInput=SleepSteamRecovery::inspect(7);onSteamCall=[](const std::string& op){if(op=="sleep.input-resume")gameExists=false;};auto deathInput=SleepSteamRecovery::resumeInputContext(liveInput,7,g_sleepRecoveryAutoConfigEpoch.load());assert(!deathInput["accepted"].get<bool>()&&inputCalls==0);pass("original game death during input admission never focuses or launches a substitute");
 reset();running=true;inputContextAvailable=true;captureOriginal();begin();job();assert(inputCalls==1);steamFocusedApp=413080;tick=3000;sleepRecoveryAutoTick();job();complete(false);assert(inputCalls==1&&SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::get()["reason"]=="steam-input-context-not-retained");pass("lost context after native return is a terminal failure, not a current-library success or a refocus loop");
 reset();running=true;inputContextAvailable=true;captureOriginal();controllersObserved=false;auto noDevice=SleepSteamRecovery::inspect(7);assert(!noDevice["steamInputRecovery"]["repairable"].get<bool>()&&!noDevice["steamInputRecovery"]["gameInputVerified"].get<bool>());pass("Steam cannot observe a controller: input remains unknown, no virtual-device recovery guessed");
  reset();running=true;inputContextAvailable=true;captureOriginal();localStatus=11;steamOverviewGameid="wrong";auto noBackend=SleepSteamRecovery::inspect(7);assert(noBackend["steamRecovery"]["status"]=="blocked"&&noBackend["steamInputRecovery"]["repairable"].get<bool>()&&noBackend["continueRecovery"]["candidate"]==false&&inputCalls==0);pass("ReadyToLaunch may authorize primary original-tracker RETURN without exact contact proof, but never list repair or a false Continue label");

 reset();begin(false);job();assert(scopeCalls==0&&inputCalls==0&&SleepRecoveryAuto::get()["reason"]=="steam-original-target-not-captured-at-suspend");pass("automatic list repair also refuses an unbound post-wake replacement target");
 reset();begin();onSteamCall=[](const std::string& op){if(op=="sleep.inspect"&&steamReads==1){tick=50001;sleepRecoveryAutoTick();}};job();assert(scopeCalls==0&&SleepRecoveryAuto::get()["reason"]=="automatic-worker-timeout");pass("stage timeout during fresh pre-write read revokes UI-rescope admission");
 reset();running=true;inputContextAvailable=true;begin();onSteamCall=[](const std::string& op){if(op=="sleep.inspect"&&steamReads==1){tick=50001;sleepRecoveryAutoTick();}};job();assert(inputCalls==0&&SleepRecoveryAuto::get()["reason"]=="automatic-worker-timeout");pass("stage timeout during fresh input read revokes native return admission");
 reset();auto apiProbe=SleepSteamRecovery::inspect(7)["gameApiProbe"];assert(apiProbe["available"].get<bool>()&&apiProbe["steamOverlayModulePresent"].get<bool>()&&apiProbe["overlayFromCurrentSteamRoot"].get<bool>()&&apiProbe["inputLibrariesObserved"][0]=="xinput1_3.dll"&&!apiProbe["hookHealthVerified"].get<bool>()&&!apiProbe["gameInputVerified"].get<bool>());pass("bound process probe observes Steam renderer/input DLLs without treating their presence as healthy input");
 reset();moduleQueryFails=true;apiProbe=SleepSteamRecovery::inspect(7)["gameApiProbe"];assert(!apiProbe["available"].get<bool>()&&apiProbe["steamOverlayModulePresent"].is_null());pass("module query denied/incomplete leaves overlay health unknown, never absent or recovered");
 reset();probeModules={L"dinput8.dll",L"private-custom.dll"};apiProbe=SleepSteamRecovery::inspect(7)["gameApiProbe"];assert(apiProbe["available"].get<bool>()&&!apiProbe["steamOverlayModulePresent"].get<bool>()&&apiProbe["inputLibrariesObserved"].size()==1);assert(apiProbe.dump().find("private-custom")==std::string::npos&&apiProbe.dump().find(W2U(steamRoot))==std::string::npos);pass("game probe exports only an input-API allowlist, no arbitrary module paths or source-device data");
 reset();probeModules.assign(513,L"xinput1_3.dll");probeModules.back()=L"gameoverlayrenderer64.dll";apiProbe=SleepSteamRecovery::inspect(7)["gameApiProbe"];assert(apiProbe["available"].get<bool>()&&apiProbe["moduleTruncated"].get<bool>()&&apiProbe["moduleCount"]==512&&apiProbe["steamOverlayModulePresent"].is_null());pass("bounded module truncation cannot falsely declare the Steam renderer absent");
 reset();running=true;inputContextAvailable=true;begin();owner={12932,selected.processCreated,true};job();assert(SleepRecoveryAuto::get()["phase"]=="game-wait"&&inputCalls==0&&scopeCalls==0);tick=7000;sleepRecoveryAutoTick();assert(jobs.empty());owner={};tick=10032;sleepRecoveryAutoTick();assert(jobs.size()==1);job();assert(inputCalls==1);tick=11532;sleepRecoveryAutoTick();job();assert(SleepRecoveryAuto::get()["steamInputRecovery"]["contextMatched"]==true);pass("provided 10:36 ordering: power Ready precedes sleep lease release; Steam waits then returns once after original lease is released");
 reset();running=true;inputContextAvailable=true;begin();sgWriteFileAtomic(SG_SLEEP_LEASE_DIR+L"\\12932.txt","owned sleep");job();assert(SleepRecoveryAuto::get()["phase"]=="game-wait");tick=30000;sleepRecoveryAutoTick();assert(SleepRecoveryAuto::get()["reason"]=="steam-original-game-sleep-release-timeout"&&inputCalls==0&&fspath::exists(SG_SLEEP_LEASE_DIR+L"\\12932.txt"));pass("original sleep ownership wait is bounded and never removes or resumes the sleep lease");
 reset();running=true;inputContextAvailable=true;begin();owner={12932,selected.processCreated,true};job();gamePaused=true;tick=2500;sleepRecoveryAutoTick();assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0&&gamePaused&&owner.markerOwned);pass("manual pause inserted during original sleep wait vetoes Steam return and remains owned by the user");
 reset();running=true;inputContextAvailable=true;begin();gamePaused=true;job();assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0&&scopeCalls==0&&gamePaused);pass("pre-existing manual pause is not converted into an automatic Steam wake repair");
 reset();running=true;inputContextAvailable=true;begin();owner={12932,selected.processCreated,true};job();SleepRecoveryAuto::set({{"enabled",false}});owner={};tick=10032;sleepRecoveryAutoTick();assert(jobs.empty()&&inputCalls==0&&!g_sleepRecoveryAutoPending);pass("disable while waiting for original game release cancels the pending Steam action");
 reset();running=true;inputContextAvailable=true;begin();raiseFocusesOriginal=false;job();assert(inputCalls==1&&g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.receipt["inputResume"]["reason"]=="steam-original-window-not-confirmed");complete(false);assert(inputCalls==1&&SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false);pass("same AppID acknowledgement cannot substitute for foreground confirmation of the original OS PID/creation instance");
 reset();running=true;inputContextAvailable=true;writes=false;begin();job();assert(inputCalls==1&&SleepRecoveryAuto::get()["phase"]=="confirm-wait");pass("Steam-only wake does not wait for unrelated hardware write/fan readiness gates");
 reset();sgWriteFileAtomic(steamRoot+L"\\logs\\controller_ui.txt","[2026-10-11 10:36:09] game focus\n");sgWriteFileAtomic(steamRoot+L"\\logs\\gameoverlay_renderer.txt","overlay trace\n");auto exportedSteam=SleepSteamRecovery::exportLogTails();assert(exportedSteam.size()==4&&inputCalls==0&&scopeCalls==0&&steamReads==0);auto exportManifest=json::parse(readFile(SG_DIR+L"\\steam-input-log-tails\\steam-input-export-manifest.json"));assert(exportManifest["files"].size()==7&&!exportManifest["gameInputVerified"].get<bool>()&&!exportManifest["automaticUpload"].get<bool>());assert(exportManifest.dump().find("localconfig")==std::string::npos);pass("existing exportAll gets bounded Steam focus/overlay/tracker evidence, missing-file metadata and no credentials or repair");
 reset();sgWriteFileAtomic(steamRoot+L"\\logs\\controller_ui.txt",std::string(3*1024*1024,'x'));exportedSteam=SleepSteamRecovery::exportLogTails();exportManifest=json::parse(readFile(SG_DIR+L"\\steam-input-log-tails\\steam-input-export-manifest.json"));assert(exportManifest["files"][2]["truncated"]==true);assert(readFile(SG_DIR+L"\\steam-input-log-tails\\steam-controller-ui.log").size()<=2*1024*1024);pass("Steam export files stay byte bounded, preserving truncation evidence instead of copying unlimited logs");
 reset();running=true;inputContextAvailable=true;begin();job();assert(inputCalls==1);gamePaused=true;tick=3000;sleepRecoveryAutoTick();job();assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==1&&gamePaused);pass("delayed input verification cannot claim context retained while a new manual pause owns the original game");
 reset();running=true;inputContextAvailable=true;begin();job();assert(inputCalls==1);foregroundPid=6000;tick=3000;sleepRecoveryAutoTick();job();
  assert(g_sleepRecoveryAutoPending&&inputCalls==1&&SleepRecoveryAuto::state.postReturnForegroundWait);complete(false);
  assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==1&&scopeCalls==0&&pidActivateCalls==0);
  pass("stale Steam focus cannot hide original foreground loss: bounded read-only wait, no focus theft or false readiness");
 std::vector<std::string> realLines;std::istringstream realSteam(readFile(argv[2]));std::string realLine;
 while(std::getline(realSteam,realLine))realLines.push_back(realLine);
 const auto add=std::find_if(realLines.begin(),realLines.end(),[](const auto& line){return line.find("adding PID 12932")!=std::string::npos;});assert(add!=realLines.end());
 const auto processMarker=add->find(" as a tracked process ");assert(processMarker!=std::string::npos);
 const auto actual=track(realLines,12932,commandExe(add->substr(processMarker+22)),"2026-10-11 10:34:55","2026-10-11 10:35:00");
 assert(actual.status=="tracked"&&actual.appid==2399932135U);pass("replay provided Steam log: exact TMNT PID/shortcut binding persists through 10:36 wake");
 const auto unavailable=verdict({{"ok",true},{"runningAppIDs",json::array()},{"overviews",json::array()}},actual,true);
 assert(unavailable["status"]=="unknown"&&!unavailable["repairable"]&&!unavailable["associationVerified"]);
 pass("provided empty overview snapshot cannot be promoted to Steam exited or recovery success");

 const auto realMsi=json::parse(readFile(argv[3]));Binding msiBinding;msiBinding.status="tracked";msiBinding.appid=3320061248U;
 auto msiAssociation=verdict(realMsi["steam"],msiBinding,true);
 auto msiInput=inputVerdict(realMsi["steam"],msiBinding,msiAssociation,true,true,true,true);
 assert(msiAssociation["associationVerified"].get<bool>()&&msiInput["status"]=="waiting-controller"&&!msiInput["contextMatched"].get<bool>());
 assert(continueVerdict(realMsi["steam"],msiAssociation)["candidate"].get<bool>());
 auto replayMsi=realMsi;replayMsi["steamInputRecovery"]=msiInput;replayMsi["continueRecovery"]=continueVerdict(realMsi["steam"],msiAssociation);
 SettleWindow msiWindow;assert(!msiWindow.observe(replayMsi,1500)&&msiWindow.reason=="steam-controller-reconnect-not-observed");
 pass("replay actual MSI 2077 snapshot: local/selected Running and cached focus with zero controllers never completes input recovery");


 const auto latestMsi=json::parse(readFile(argv[4]));const auto actualS4=latestMsi["s4"]["details"],actualS0=latestMsi["s0"]["details"];
 const auto trackedPid=static_cast<DWORD>(number(latestMsi["game"],"pid"));
 const auto trackerText=latestMsi.value("trackerLine",std::string());const auto trackerMarker=trackerText.find(" as a tracked process ");assert(trackerMarker!=std::string::npos);
 const auto latestBinding=track({trackerText},trackedPid,commandExe(trackerText.substr(trackerMarker+22)),"2026-10-11 23:00:46","2026-10-11 23:00:51");
 assert(latestBinding.status=="tracked"&&latestBinding.appid==3320061248U&&trackedPid==4284);
 json s4Steam={{"ok",true},{"overviews",json::array({actualS4["overview"]})},{"inputContext",{{"focus",actualS4["inputFocus"]},{"controllerListValid",true},{"controllers",json::array({{{"index",0}}})}}}};
 const auto s4Association=verdict(s4Steam,latestBinding,true),s4Input=inputVerdict(s4Steam,latestBinding,s4Association,true,false,true,true);
 assert(s4Association["associationVerified"]==true&&continueVerdict(s4Steam,s4Association)["candidate"]==true&&s4Input["contextMatched"]==false&&s4Input["repairable"]==false);
 pass("replay 23:03 actual S4: same original2077 PID and true Running4/4 retained, but absent capture prevents claiming automatic repair success");
 json s0Steam={{"ok",true},{"overviews",json::array({actualS0["overview"]})},{"inputContext",{{"focus",actualS0["inputFocus"]},{"controllerListValid",true},{"controllers",json::array({{{"index",0}}})}}}};
 const auto s0Association=verdict(s0Steam,latestBinding,true),s0Input=inputVerdict(s0Steam,latestBinding,s0Association,true,true,true,false);
 assert(s0Association["associationVerified"]==false&&s0Association["reason"]=="steam-backend-not-running"&&s0Input["repairable"]==false&&s0Input["returnBasis"]=="captured-original-tracker");
 assert(s0Input["status"]=="waiting-controller"&&s0Input["reason"]=="steam-controller-list-not-exact");
 // The historical projection supplies no controller type. Use an explicit
 // fixture controller to separately exercise the unknown-editor guard.
 s0Steam["inputContext"]["controllers"][0]["type"]=2;
 const auto editorUnknown=inputVerdict(s0Steam,latestBinding,s0Association,true,true,true,false);
 assert(editorUnknown["status"]=="waiting-interaction"&&editorUnknown["reason"]=="steam-input-editor-busy-or-unknown");
  const auto contactGameId=(static_cast<std::uint64_t>(latestBinding.appid)<<32)|0x02000000ULL;
  json contactOverview={{"appid",latestBinding.appid},{"overviewAvailable",true},{"gameidString",std::to_string(contactGameId)},
      {"appType",0x40000000U},{"localDisplayStatus",11},{"localRunning",false},{"inRunningList",false}};
  const auto contactAssociation=verdict({{"ok",true},{"overviews",json::array({contactOverview})}},latestBinding,true,true);
  assert(contactAssociation["status"]=="contact-degraded"&&contactAssociation["reason"]=="steam-running-consumer-missing"&&
      contactAssociation["contactConnected"]==true&&contactAssociation["contactRepairable"]==true&&
      !contactAssociation["associationVerified"].get<bool>());
  const auto unboundContact=verdict({{"ok",true},{"overviews",json::array({contactOverview})}},latestBinding,true,false);
  assert(unboundContact["reason"]=="steam-backend-not-running"&&!unboundContact["contactRepairable"].get<bool>());
  pass("R47 contact proof distinguishes the same tracked original from ordinary backend loss before any Scope call");
  reset();json contactSteam={{"ok",true},{"overviews",json::array({contactOverview})},{"inputContext",inputContext()}};
  const auto contactInput=inputVerdict(contactSteam,latestBinding,contactAssociation,true,true,true,false);
  assert(contactInput["repairable"]==true&&contactInput["returnBasis"]=="captured-original-tracker"&&contactInput["associationVerified"]==false);
  assert(inputVerdict(contactSteam,latestBinding,contactAssociation,true,false,true,false)["repairable"]==false);
  for(const char* proof:{"contactConnected","contactRepairable"}){auto missingProof=contactAssociation;missingProof[proof]=false;
    assert(inputVerdict(contactSteam,latestBinding,missingProof,true,true,true,false)["repairable"]==false);}
  auto wrongContactSteam=contactSteam;wrongContactSteam["overviews"][0]["gameidString"]="wrong";
  assert(inputVerdict(wrongContactSteam,latestBinding,contactAssociation,true,true,true,false)["repairable"]==false);
  pass("R47 contact-degraded retains captured original RETURN independently of list readback, while missing capture/proof or wrong GameID cannot borrow it");

 // The historical row did not capture positive editor/UI guards. Supply them
 // ONLY in an explicitly synthetic policy probe; never promote the raw log.
 auto supplementedS0=s0Steam;supplementedS0["inputContext"]["editor"]=inputContext()["editor"];supplementedS0["inputContext"]["interactive"]=inputContext()["interactive"];
 const auto guardedS0=inputVerdict(supplementedS0,latestBinding,s0Association,true,true,true,false);
 assert(guardedS0["repairable"]==true&&guardedS0["returnBasis"]=="captured-original-tracker"&&continueVerdict(supplementedS0,s0Association)["candidate"]==false);
 pass("historical incomplete UI guards wait; an explicitly synthetic idle supplement admits the same original tracker basis without faking Running");
 assert(continueVerdict(s0Steam,s0Association)["candidate"]==false&&latestMsi["s0OldReceipt"]["originalWindowFocused"]==true&&latestMsi["s0OldReceipt"]["accepted"]==false);
 assert(latestMsi.value("s0NativeInputFocusLine",std::string()).find("AppID 3320061248")!=std::string::npos&&actualS0["inputFocus"]["appid"]==413080);
 pass("replay 23:06 actual S0: same PID tracker, ReadyToLaunch11/11 and native original-game focus disagree with UI Desktop; no fabricated Continue/input success");
 assert(ymcc::sleepprefs::kAutoWakeRecoveryDefaultEnabled&&ymcc::sleepprefs::autoWakePreference(json::object()));
 assert(ymcc::sleepprefs::autoWakePreference({{"steamOverlayOffFix",true}}));
 pass("fresh/missing auto preference defaults enabled independently of obsolete overlay intent");
 assert(!ymcc::sleepprefs::autoWakePreference({{"autoWakeRecovery",false}})&&ymcc::sleepprefs::autoWakePreference({{"autoWakeRecovery",true}}));
 pass("explicit saved off remains off; default-on does not overwrite the user's choice");
 for(const auto& malformed:{json(nullptr),json("true"),json(1)})assert(!ymcc::sleepprefs::autoWakePreference({{"autoWakeRecovery",malformed}}));
 pass("malformed saved auto preference cannot silently authorize a Steam write");
 const auto retired=ymcc::sleepprefs::retiredOverlayReply();assert(ymcc::sleepprefs::kOverlayOffFixDeprecated&&!ymcc::sleepprefs::kOverlayOffFixDefaultEnabled&&retired["deprecated"]==true&&retired["accepted"]==false&&retired["enabled"]==false&&retired["mutated"]==false&&retired["userReachable"]==false);
 pass("abandoned overlay strategy stays disabled and rejects compatibility activation without Steam mutation");

 // Replay 01:49 package: entering S0 produces PBT 18/7 before the final
 // Reason=1 exit. These are candidates, not authority or budget consumption.
 auto s0Capture=[](){modernStandby=true;SleepRecoveryAuto::set({{"enabled",true}});g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoPrepareSuspend();sleepRecoveryAutoCaptureSuspend(7);if(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;steamReads=0;};
 reset();running=true;inputContextAvailable=true;s0Capture();sleepRecoveryAutoArm(7);tick=2000;sleepRecoveryAutoTick();
 assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0&&scopeCalls==0&&steamReads==0&&SleepRecoveryAuto::state.seenGeneration==0);
 assert(SleepRecoveryAuto::get()["phase"]=="wake-proof-wait"&&SleepRecoveryAuto::state.armed==0);
 auto candidateSnapshot=json::parse(readFile(SleepRecoveryAuto::exportCurrentSnapshot()));
 assert(candidateSnapshot["reportState"]=="waiting-confirmed-wake"&&candidateSnapshot["attempts"]["input"]==0&&!candidateSnapshot["repairTriggered"].get<bool>());
 sleepRecoveryAutoArm(7);assert(facts.size()>0&&SleepRecoveryAuto::state.wakeCandidateAt==0);
 pass("S0 intermediate RESUMESUSPEND queues no CDP work and consumes neither RETURN, generation nor 60s budget; export is honestly waiting for proof");
 tick=23000;sleepRecoveryAutoRecordKernelWake(7,507,16777220,-1,sgNowFileTime());sleepRecoveryAutoArm(7);
 assert(!g_sleepRecoveryAutoPending&&inputCalls==0&&SleepRecoveryAuto::state.seenGeneration==0);
 const auto userExitAt=sgNowFileTime();
 ymcc::sleeppower::nativeWakeFacts.kernel(7,507,1,-1,userExitAt,userExitAt);
 assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0);
 sleepRecoveryAutoRecordKernelWake(7,507,1,-1,userExitAt);
 assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.armed==23000&&SleepRecoveryAuto::state.wakeAdmission["candidateWaitMs"]==23000);
 controllersObserved=false;foregroundPid=steamPid;tick=24500;sleepRecoveryAutoTick();job();assert(inputCalls==0&&scopeCalls==0&&g_sleepRecoveryAutoPending);
 controllersObserved=true;tick=26000;sleepRecoveryAutoTick();job();assert(inputCalls==1&&SleepRecoveryAuto::get()["phase"]=="confirm-wait");
 auto confirmedArmed=SleepRecoveryAuto::state.armed;sleepRecoveryAutoArm(7);assert(inputCalls==1&&SleepRecoveryAuto::state.armed==confirmedArmed);
 complete(false);auto finalWakeReport=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(finalWakeReport["phase"]=="recorded"&&finalWakeReport["wakeAdmission"]["source"]=="kernel-power-507-reason-1"&&finalWakeReport["settling"]["lastElapsedMs"]>=30000&&!finalWakeReport["healthVerified"].get<bool>());
 pass("01:48 replay: automatic exit does not arm; true user exit starts a fresh budget, empty controller list waits, then exactly one original-PID RETURN follows reconnect");
 for(int mode=0;mode<4;++mode){reset();running=true;inputContextAvailable=true;s0Capture();tick=1000;
   auto boundary=SleepSteamRecovery::captured.powerBoundaryFileTime;auto event=mode==0?0:mode==1?boundary-1:mode==2?boundary:sgNowFileTime()+10000;
   sleepRecoveryAutoRecordKernelWake(7,507,1,-1,event);sleepRecoveryAutoArm(7);assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0&&scopeCalls==0);}
 pass("missing, pre-boundary, equal-boundary and future Kernel wake timestamps cannot authorize Steam recovery");
 reset();running=true;inputContextAvailable=true;s0Capture();tick=2000;sleepRecoveryAutoRecordKernelWake(7,107,0,4,sgNowFileTime());sleepRecoveryAutoArm(7);assert(!g_sleepRecoveryAutoPending);
 sleepRecoveryAutoRecordKernelWake(7,107,0,5,sgNowFileTime());sleepRecoveryAutoArm(7);assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.wakeAdmission["source"]=="kernel-power-107-target-5");
 tick=3500;sleepRecoveryAutoTick();job();assert(inputCalls==1);pass("hibernate on an S0-capable machine accepts correlated Kernel107/Target5 without requiring a nonexistent S0 exit event");
 reset();running=true;inputContextAvailable=true;s0Capture();tick=2000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());
 g_powerLifecycle=PowerLifecycle::Suspended;sleepRecoveryAutoArm(7);tick=3500;sleepRecoveryAutoTick();assert(g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0);
 g_powerLifecycle=PowerLifecycle::Ready;tick=4000;sleepRecoveryAutoTick();job();assert(inputCalls==1);pass("a correlated final wake witness may arrive before shared Ready; only the Steam first-read waits, without modifying shared power or game leases");
 reset();running=true;inputContextAvailable=true;s0Capture();tick=2000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());generation=8;sleepRecoveryAutoArm(7);assert(!g_sleepRecoveryAutoPending&&inputCalls==0);
 g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(8);if(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoArm(8);assert(!g_sleepRecoveryAutoPending);
 pass("wake proof from a preceding generation cannot admit a newly captured sleep transaction");
 reset();running=true;inputContextAvailable=true;s0Capture();tick=2000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());SleepRecoveryAuto::set({{"enabled",false}});sleepRecoveryAutoArm(7);
 assert(!g_sleepRecoveryAutoPending&&inputCalls==0);SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoArm(7);assert(!g_sleepRecoveryAutoPending&&jobs.empty());
 pass("disable/re-enable invalidates old capture and Kernel proof epochs; toggling alone never launches a repair");
 reset();running=true;inputContextAvailable=true;begin();assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.wakeAdmission["source"]=="pbt-resume-suspend-s3");job();assert(inputCalls==1);
 pass("S3 machines retain their explicit RESUMESUSPEND path and do not wait for S0-only Kernel506/507 events");
 {
  reset();running=true;inputContextAvailable=true;begin();assert(jobs.size()==1);
  auto oldRead=std::move(jobs.front());jobs.clear();
  generation=8;tick=2000;g_powerLifecycle=PowerLifecycle::Suspending;
  sleepRecoveryAutoCaptureSuspend(8);
  while(!jobs.empty())job();
  assert(SleepSteamRecovery::captured.generation==8&&inputCalls==0);
  tick=3000;g_powerLifecycle=PowerLifecycle::Ready;
  ymcc::sleeppower::nativeWakeFacts.interactive(8,7,tick,tick,sgNowFileTime());
  ymcc::sleeppower::nativeWakeFacts.ready(8);
  sleepRecoveryAutoArm(8);
  assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.wakeAdmission["source"]=="pbt-resume-suspend-s3");
  oldRead();
  assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.generation==8&&inputCalls==0);
  tick=4500;sleepRecoveryAutoTick();job();assert(inputCalls==1);
  pass("second classic wake keeps its own interactive receipt when the first queued read returns late");
 }
 reset();running=true;inputContextAvailable=true;begin();assert(g_sleepRecoveryAutoPending&&jobs.size()==1);
 modernStandby=true;generation=8;tick=2000;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(8);
 while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoArm(8);
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="wake-proof-wait"&&SleepRecoveryAuto::state.seenGeneration==7&&SleepRecoveryAuto::state.armed==0&&inputCalls==0);
 tick=3000;sleepRecoveryAutoTick();assert(jobs.empty());
 sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(8);assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.armed==3000&&SleepRecoveryAuto::state.seenGeneration==8);
 tick=4500;sleepRecoveryAutoTick();job();assert(inputCalls==1);pass("a new S0 candidate cancels the previous generation pending worker instead of inheriting its active flag or budget");
 reset();running=true;inputContextAvailable=true;s0Capture();tick=90000;sleepRecoveryAutoTick();assert(!g_sleepRecoveryAutoPending);
 sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(7);assert(SleepRecoveryAuto::state.armed==90000&&SleepRecoveryAuto::state.settling.samples==0);
 tick=91500;sleepRecoveryAutoTick();job();assert(inputCalls==1&&g_sleepRecoveryAutoPending);complete(false);
 auto longSleepReport=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(longSleepReport["phase"]=="recorded"&&longSleepReport["settling"]["lastElapsedMs"]>=30000&&longSleepReport["settling"]["lastElapsedMs"]<60000);
 pass("sleep longer than 60s does not exhaust observation: the bounded budget begins at admitted final wake, not intermediate entry broadcasts");


 // Protected windows delay admission, not the original PID identity or final
 // wake budget. Closing them may permit ONE RETURN, never an override.
  reset();running=true;inputContextAvailable=true;inputInteractiveIdle=false;begin();job();
 assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="settle-wait"&&inputCalls==0&&scopeCalls==0&&!SleepRecoveryAuto::state.inputAttempted);
 assert(SleepRecoveryAuto::get()["steamInputRecovery"]["status"]=="waiting-interaction");
 tick=18000;sleepRecoveryAutoTick();job();assert(inputCalls==0&&g_sleepRecoveryAutoPending);
 inputInteractiveIdle=true;tick=21000;sleepRecoveryAutoTick();job();assert(inputCalls==1&&scopeCalls==0);complete(false);
 auto interactiveReport=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(interactiveReport["phase"]=="recorded"&&interactiveReport["attempts"]["input"]==1&&!interactiveReport["healthVerified"].get<bool>());
 pass("a transient protected Steam UI waits without consuming RETURN; closing it permits one original-PID action within the same bounded wake");
 reset();running=true;inputContextAvailable=true;inputInteractiveIdle=false;begin();job();complete(false);
 auto protectedReport=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(protectedReport["phase"]=="blocked"&&protectedReport["reason"]=="steam-interactive-ui-active-or-unknown"&&inputCalls==0&&scopeCalls==0);
 assert(protectedReport["attempts"]["input"]==0&&protectedReport["observations"][0]["interactive"]["menuOpen"]==1&&!protectedReport["healthVerified"].get<bool>());
 pass("a real Steam menu remaining open for the full wake budget is untouched and reported, not silently dismissed or repeatedly RETURNed");
 for(int mode=0;mode<8;++mode){reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;foregroundPid=selected.pid;
   contextOverride=[mode](json& c){if(mode==0)c.erase("interactive");if(mode==1)c["interactive"]["available"]=false;if(mode==2)c["interactive"]["keyboard"]=true;
     if(mode==3)c["interactive"]["overlayOrVrWindow"]=true;if(mode==4)c["editor"]["dirty"]=true;if(mode==5)c["editor"]["previewActive"]=true;
     if(mode==6){c["editor"]["editingActive"]=true;c["editor"]["editingAppid"]=123;}if(mode==7)c["interactive"]["lockScreen"]=true;};
   begin();job();assert(inputCalls==0&&scopeCalls==0&&!SleepRecoveryAuto::state.inputAttempted&&g_sleepRecoveryAutoPending);
   assert(!SleepRecoveryAuto::get()["steamInputRecovery"]["contextMatched"].get<bool>());
   auto blockedObservation=SleepSteamRecovery::inspect(7);ymcc::sleepsteam::SettleWindow protectedStable;
   assert(!protectedStable.observe(blockedObservation,1500)&&!protectedStable.observe(blockedObservation,15000)&&!protectedStable.observe(blockedObservation,30000));
 }
 pass("unknown guards, keyboard/Overlay/lock, dirty/preview/foreign editor cannot satisfy readiness even when cached AppID and original OS window both match");
 reset();running=true;inputContextAvailable=true;contextOverride=[](json& c){c["editor"]["editingActive"]=true;c["editor"]["editingAppid"]=2399932135U;};begin();job();assert(inputCalls==1);complete(false);
 pass("a clean cached loaded configuration for the original AppID remains allowed; waiting does not confuse it with a visible controller configurator");
 for(int mode=0;mode<4;++mode){reset();running=true;inputContextAvailable=true;inputInteractiveIdle=false;begin();job();
   if(mode==0)selected.processCreated++;if(mode==1)steamAccount++;if(mode==2)generation++;if(mode==3)SleepRecoveryAuto::set({{"enabled",false}});
   inputInteractiveIdle=true;tick=21000;sleepRecoveryAutoTick();if(!jobs.empty())job();assert(inputCalls==0&&scopeCalls==0&&!g_sleepRecoveryAutoPending);
 }
 pass("waiting for protected UI does not renew authority after PID birth/account/generation change or saved switch off");
 reset();running=true;inputContextAvailable=true;inputInteractiveIdle=false;begin();job();
 assert(SleepRecoveryAuto::state.associationHistory["firstCurrentAssociationElapsedMs"]==1500);
 localStatus=11;running=false;tick=15000;sleepRecoveryAutoTick();job();assert(inputCalls==0&&scopeCalls==1&&g_sleepRecoveryAutoPending);
 assert(SleepRecoveryAuto::state.associationHistory["firstLossAfterCurrentElapsedMs"]==15000);
 auto lossFact=std::find_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-steam-running-association-transition"&&f.second.value("lostAfterCurrent",false);});
 assert(lossFact!=facts.end()&&lossFact->second["returnMutationPreviouslyMarked"]==false&&lossFact->second["from"]["localDisplayStatus"]==4&&lossFact->second["to"]["localDisplayStatus"]==11);
 inputInteractiveIdle=true;tick=21000;sleepRecoveryAutoTick();job();assert(inputCalls==1&&scopeCalls==1&&localStatus==11&&!running);
 assert(SleepRecoveryAuto::state.receipt["inputResume"]["returnBasis"]=="captured-original-tracker");complete(false);
 auto delayedLossReport=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(delayedLossReport["phase"]=="blocked"&&delayedLossReport["associationHistory"]["firstLossAfterCurrentElapsedMs"]==15000&&!delayedLossReport["healthVerified"].get<bool>());
 pass("delayed native 4-to-11 loss is recorded before any RETURN; idle UI still permits primary original-PID handoff without fabricating the secondary Running state");
  reset();running=true;inputContextAvailable=true;begin();owner={selected.pid,selected.processCreated,true};job();assert(SleepRecoveryAuto::get()["phase"]=="game-wait");
 localStatus=11;running=false;owner={};tick=10032;sleepRecoveryAutoTick();job();assert(SleepRecoveryAuto::state.associationHistory["firstCurrentAssociationElapsedMs"]==1500&&SleepRecoveryAuto::state.associationHistory["firstLossAfterCurrentElapsedMs"]==10032&&inputCalls==1);
 pass("first native association evidence is retained while original sleep lease delays action, not overwritten by the first post-thaw snapshot");



 // Field R30: original TMNT identity survives; native live cancellation sends
 // zero Runtime.evaluate requests but the owner used to finish around 12 seconds.
 // Run the production CDP guard extracted above, with a late OS foreground race.
  reset();running=false;localStatus=11;inputContextAvailable=true;begin();foregroundPid=selected.pid;tick=__FIELD_PREDISPATCH_ELAPSED__;
 onSteamCall=[](const std::string& op){if(op=="sleep.input-resume")foregroundPid=steamPid;};job();
 assert(inputCalls==0&&scopeCalls==1&&SleepRecoveryAuto::state.inputDispatches==1);
 if(__PREDISPATCH_BASELINE__){
   assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::get()["reason"]=="live-action-cancelled"&&!g_sleepRecoveryAutoPending);
   pass("baseline reproduces terminal owner cancellation after exact original-PID foreground races the unsent CDP dispatch");
 }else{
   assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="interaction-wait"&&!SleepRecoveryAuto::state.inputAttempted);
   const auto receipt=SleepRecoveryAuto::state.preflightRejections.at(0);
   assert(receipt["nativeAdmissionReason"]=="steam-input-foreground-changed"&&receipt["nativePreDispatchCancelled"]==true&&receipt["requestDispatched"]==false&&receipt["mutated"]==false&&receipt["accepted"]==false);
   onSteamCall={};foregroundPid=selected.pid;tick=21000;sleepRecoveryAutoTick();job();
   assert(inputCalls==1&&scopeCalls==1&&localStatus==11&&!running&&SleepRecoveryAuto::state.inputDispatches==2);
   assert(SleepRecoveryAuto::state.receipt["inputResume"]["returnBasis"]=="captured-original-tracker");
   complete(false);assert(inputCalls==1&&!g_sleepRecoveryAutoPending&&!SleepRecoveryAuto::get()["healthVerified"].get<bool>());
   pass("unsent foreground-only cancellation retains original-PID authority for one fresh return; native11 stays11 and actual input remains unverified");
 }

 if(!__PREDISPATCH_BASELINE__){
    reset();running=false;localStatus=11;inputContextAvailable=true;begin();foregroundPid=selected.pid;
   onSteamCall=[](const std::string& op){if(op=="sleep.input-resume")foregroundPid=foregroundPid==steamPid?selected.pid:steamPid;};job();
   for(int retry=2;retry<=3;++retry){tick=18000+retry*1500;sleepRecoveryAutoTick();job();}
   assert(g_sleepRecoveryAutoPending&&inputCalls==0&&scopeCalls==1&&SleepRecoveryAuto::state.inputDispatches==3&&SleepRecoveryAuto::state.inputAttempted);
   assert(SleepRecoveryAuto::state.preflightRejections.size()==3);
   onSteamCall={};foregroundPid=selected.pid;complete(false);
   assert(inputCalls==0&&scopeCalls==1&&SleepRecoveryAuto::state.inputDispatches==3&&!g_sleepRecoveryAutoPending);
   pass("three proven zero-send foreground cancellations exhaust reservations but retain read-only observation to the original deadline; never dispatch a fourth action");

    reset();running=false;localStatus=11;inputContextAvailable=true;begin();foregroundPid=selected.pid;
   extraForegroundPid=9100;extraForegroundPath=L"C:\\Other\\Editor.exe";
   onSteamCall=[](const std::string& op){if(op=="sleep.input-resume")foregroundPid=extraForegroundPid;};job();
   assert(g_sleepRecoveryAutoPending&&inputCalls==0&&pidActivateCalls==0&&SleepRecoveryAuto::state.last["foreground"]["role"]=="unknown");
   onSteamCall={};tick=21000;sleepRecoveryAutoTick();job();assert(inputCalls==0&&SleepRecoveryAuto::state.inputDispatches==1&&g_sleepRecoveryAutoPending);
   foregroundPid=selected.pid;tick=23000;sleepRecoveryAutoTick();job();assert(inputCalls==1&&scopeCalls==1&&SleepRecoveryAuto::state.inputDispatches==2);
   pass("unrelated foreground after an unsent cancellation preserves original identity observations without input or PID-window focus theft until the original foreground returns");

   for(int mode=0;mode<6;++mode){
      reset();running=false;localStatus=11;inputContextAvailable=true;begin();foregroundPid=selected.pid;
     onSteamCall=[mode](const std::string& op){if(op!="sleep.input-resume")return;
       if(mode==0)selected.processCreated++;if(mode==1)steamCreated++;if(mode==2)steamAccount++;
       if(mode==3)generation++;if(mode==4)SleepRecoveryAuto::set({{"enabled",false}});if(mode==5)gamePaused=true;};
     job();onSteamCall={};tick=21000;sleepRecoveryAutoTick();if(!jobs.empty())job();
     assert(inputCalls==0&&scopeCalls==1&&SleepRecoveryAuto::state.preflightRejections.empty());
     assert(!g_sleepRecoveryAutoPending);
   }
   pass("PID birth, Steam instance/account, new generation, user off and pause ownership vetoes cannot be relabeled foreground-only or refund authority");

   for(int mode=0;mode<5;++mode){
      reset();running=false;localStatus=11;inputContextAvailable=true;preflightRejects=1;
     preflightShapeOverride={{"ok",false},{"reason","live-action-cancelled"},{"mutated",false},{"stage","native-live-pre-dispatch"},{"requestDispatched",false}};
     if(mode==0)preflightShapeOverride.erase("requestDispatched");if(mode==1)preflightShapeOverride["requestDispatched"]="false";
     if(mode==2)preflightShapeOverride["stage"]="sleep-input-resume";if(mode==3)preflightShapeOverride["reason"]="live-transport-uncertain";
     if(mode==4){preflightShapeOverride["nativeAdmissionReason"]="steam-input-foreground-changed";preflightShapeOverride["nativePreDispatchCancelled"]=true;}
     begin();job();assert(inputCalls==0&&SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::state.preflightRejections.empty());
     assert(SleepRecoveryAuto::state.receipt["inputResume"]["nativeAdmissionReason"]=="admitted");
     tick=21000;sleepRecoveryAutoTick();assert(jobs.empty());
   }
   pass("generic cancellation, malformed no-send proofs, timeout/post-action stages and forged JS evidence cannot refund a reservation without the local native foreground veto");
 }
 reset();running=true;inputContextAvailable=true;begin();onSteamCall=[](const std::string& op){if(op=="sleep.inspect"&&steamReads==1)inputInteractiveIdle=false;};job();
 assert(inputCalls==0&&SleepRecoveryAuto::get()["phase"]=="interaction-wait"&&!SleepRecoveryAuto::state.inputAttempted&&SleepRecoveryAuto::state.inputDispatches==1);
 assert(SleepRecoveryAuto::state.preflightRejections.size()==1&&SleepRecoveryAuto::state.preflightRejections[0]["accepted"]==false&&SleepRecoveryAuto::state.preflightRejections[0]["mutated"]==false);
 onSteamCall={};inputInteractiveIdle=true;tick=21000;sleepRecoveryAutoTick();job();assert(inputCalls==1&&SleepRecoveryAuto::state.inputDispatches==2);complete(false);
 auto nativeRaceReport=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(nativeRaceReport["phase"]=="recorded"&&nativeRaceReport["preflightRejections"][0]["accepted"]==false&&nativeRaceReport["attempts"]["inputDispatches"]==2);
 pass("UI opening between the coordinator read and fresh native admission defers without CDP/RETURN; exact idle authority is reissued later, original rejection retained");
 for(int refusals=1;refusals<=3;++refusals){reset();running=true;inputContextAvailable=true;preflightRejects=refusals;begin();job();
   while(g_sleepRecoveryAutoPending&&inputCalls==0){tick+=1500;sleepRecoveryAutoTick();if(!jobs.empty())job();}
   assert(SleepRecoveryAuto::state.inputDispatches<=3&&SleepRecoveryAuto::state.preflightRejections.size()==static_cast<size_t>(refusals));
   if(refusals<3){assert(inputCalls==1&&SleepRecoveryAuto::state.inputDispatches==static_cast<unsigned>(refusals+1));complete(false);assert(SleepRecoveryAuto::get()["phase"]=="recorded");}
   else assert(inputCalls==0&&SleepRecoveryAuto::get()["phase"]=="blocked");
 }
 pass("known JS guard races before mutation are bounded at three dispatches, never more than one executed RETURN; persistent races terminate honestly");
 for(int mode=0;mode<5;++mode){reset();running=true;inputContextAvailable=true;preflightRejects=1;preflightShapeOverride={{"ok",false},{"mutated",false},{"stage","sleep-inspect"},{"reason","steam-interactive-ui-active"}};
   if(mode==0)preflightShapeOverride.erase("mutated");if(mode==1)preflightShapeOverride["mutated"]="false";if(mode==2)preflightShapeOverride["mutated"]=true;
   if(mode==3)preflightShapeOverride["stage"]="sleep-input-resume";if(mode==4)preflightShapeOverride["reason"]="live-readback-failed";
   begin();job();assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::state.inputDispatches==1&&inputCalls==0);
   tick=21000;sleepRecoveryAutoTick();assert(jobs.empty()&&SleepRecoveryAuto::state.inputDispatches==1);
 }
 pass("missing/wrong-type/true mutated, post-action stage and unknown readback errors cannot be relabeled safe preflight or cause a repeated action");
 reset();running=true;inputContextAvailable=true;postMutationGuardFailure=true;begin();job();assert(inputCalls==1&&SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::state.preflightRejections.empty());
 auto postActionReport=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(postActionReport["receipt"]["inputResume"]["mutated"]==true&&postActionReport["receipt"]["inputResume"]["preflightDeferred"]==false);
 tick=21000;sleepRecoveryAutoTick();assert(jobs.empty()&&inputCalls==1);pass("the same protected-UI error after an actual RETURN keeps its rejected mutated receipt and is never replayed");
 for(int mode=0;mode<3;++mode){reset();running=true;inputContextAvailable=true;preflightRejects=1;begin();
   onSteamCall=[mode](const std::string& op){if(op=="sleep.inspect"&&steamReads==2){if(mode==0)selected.processCreated++;if(mode==1)steamAccount++;if(mode==2)gamePaused=true;}};
   job();assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0&&SleepRecoveryAuto::state.inputDispatches==1&&!g_sleepRecoveryAutoPending);
 }
 pass("a pure UI preflight receipt cannot reacquire authority if the postflight PID/session or manual-pause owner changed");


 // List repair is SECONDARY, never the authority for the captured local-running
 // original-PID return. Preserve every rejected list receipt honestly.
 for(const char* error:{"steam-rescope-unavailable","steam-rescope-schema-changed","steam-rescope-not-confirmed"}){
   reset();running=false;inputContextAvailable=true;rejectListMutation=keepMissingList=true;listRejectReason=error;begin();job();
   assert(scopeCalls==1&&inputCalls==1&&!running&&localStatus==4&&g_sleepRecoveryAutoPending);
   assert(SleepRecoveryAuto::state.receipt["accepted"]==false&&SleepRecoveryAuto::state.secondaryRejection["accepted"]==false);
   assert(SleepRecoveryAuto::state.receipt["inputResume"]["returnBasis"]=="captured-original-local-running");
   assert(!SleepRecoveryAuto::get()["steamRecovery"]["associationVerified"].get<bool>());
   assert(std::any_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-recovery-automatic-partial-observing";}));
   complete(false);auto partial=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(partial["phase"]=="blocked"&&partial["secondaryRejection"]["accepted"]==false&&partial["attempts"]["list"]==1&&partial["attempts"]["input"]==1);
   assert(scopeCalls==1&&inputCalls==1&&!partial["healthVerified"].get<bool>());
 }
 pass("known unavailable/schema/not-confirmed secondary list failures still allow one exact local-running original-PID RETURN, never fake membership or overall acceptance");
 reset();running=false;localStatus=1;inputContextAvailable=true;rejectListMutation=keepMissingList=true;listRejectReason="steam-rescope-unavailable";begin();job();assert(inputCalls==1&&scopeCalls==1&&!running&&localStatus==1);
 pass("Launching1 with a captured live original window uses its own current local evidence rather than requiring library membership");
 reset();running=false;inputContextAvailable=true;controllersObserved=false;rejectListMutation=keepMissingList=true;listRejectReason="steam-rescope-unavailable";begin();job();
 assert(scopeCalls==1&&inputCalls==0&&g_sleepRecoveryAutoPending);controllersObserved=true;tick=21000;sleepRecoveryAutoTick();job();assert(inputCalls==1&&scopeCalls==1);
 assert(facts.back().first!="sleep-recovery-automatic-accepted");assert(SleepRecoveryAuto::state.secondaryRejection["accepted"]==false);
 pass("secondary rejection stays partial through a later controller reconnect; it never consumes/replays list action or blocks primary return");
 reset();running=false;inputContextAvailable=true;inputInteractiveIdle=false;rejectListMutation=keepMissingList=true;listRejectReason="steam-rescope-not-confirmed";begin();job();assert(inputCalls==0&&scopeCalls==1&&g_sleepRecoveryAutoPending);
 inputInteractiveIdle=true;tick=21000;sleepRecoveryAutoTick();job();assert(inputCalls==1&&scopeCalls==1&&!running);
 pass("secondary-independent credential cannot bypass interactive UI protections; it waits for idle original authority then returns once");
 reset();running=false;inputContextAvailable=true;pidWindowExists=true;deferForeground=true;foregroundPid=steamPid;rejectListMutation=keepMissingList=true;listRejectReason="steam-rescope-unavailable";begin();job();
 assert(inputCalls==1&&scopeCalls==1&&pidActivateCalls==1&&SleepRecoveryAuto::state.receipt["inputResume"]["windowReturnObserved"]==true&&SleepRecoveryAuto::state.receipt["inputResume"]["returnBasis"]=="captured-original-local-running");
 pass("exact original-PID native window postflight accepts local-running basis without deriving authority from missing library membership");
 reset();running=false;inputContextAvailable=true;rejectListMutation=keepMissingList=true;listRejectReason="steam-rescope-not-confirmed";begin();job();running=true;complete(false);
 auto independentlyCurrent=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(independentlyCurrent["phase"]=="recorded"&&independentlyCurrent["after"]["steamRecovery"]["associationVerified"]==true);
 assert(independentlyCurrent["secondaryRejection"]["accepted"]==false&&independentlyCurrent["receipt"]["accepted"]==false&&scopeCalls==1&&inputCalls==1);
 pass("a later genuine synthetic backend observation may become current, but never promotes the rejected rescope receipt via GET/readback");
 for(int mode=0;mode<4;++mode){reset();running=false;inputContextAvailable=true;rejectListMutation=keepMissingList=true;listRejectReason="steam-rescope-unavailable";begin();
   onSteamCall=[mode](const std::string& op){if(op=="sleep.reconcile"){if(mode==0)selected.processCreated++;if(mode==1)steamAccount++;if(mode==2)generation++;if(mode==3)gamePaused=true;}};
   job();if(g_sleepRecoveryAutoPending){tick=3000;sleepRecoveryAutoTick();}assert(inputCalls==0);
 }
 pass("secondary recovery failure is never softened after actual original PID/account/generation/manual-pause authority changes");
 reset();running=false;inputContextAvailable=true;begin(false);job();assert(inputCalls==0&&SleepRecoveryAuto::get()["phase"]=="blocked");
 pass("local native Running without captured original identity cannot authorize the independent primary path");


 // Early mode is a WINDOW operation only. It never proves input and cannot
 // move the OS foreground away from a different application.
 reset();running=true;inputContextAvailable=true;controllersObserved=false;foregroundPid=selected.pid;begin();job();
 assert(inputCalls==1&&windowPrepCalls==1&&scopeCalls==0&&g_sleepRecoveryAutoPending);
 assert(lastInputRequest["preControllerOriginalWindow"]==true&&lastInputRequest["originalWindowReturn"]==true);
 assert(SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false&&SleepRecoveryAuto::state.receipt["inputResume"]["verificationPending"]==true&&SleepRecoveryAuto::state.receipt["inputResume"]["windowReturnObserved"]==true);
 assert(SleepRecoveryAuto::get()["steamInputRecovery"]["repairable"]==false&&!SleepRecoveryAuto::get()["steamInputRecovery"]["contextMatched"].get<bool>());
 tick=15000;sleepRecoveryAutoTick();job();assert(inputCalls==1&&g_sleepRecoveryAutoPending);controllersObserved=true;tick=21000;sleepRecoveryAutoTick();job();complete(false);
 auto earlyWindowReport=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(earlyWindowReport["phase"]=="recorded"&&earlyWindowReport["receipt"]["inputResume"]["accepted"]==false&&earlyWindowReport["attempts"]["input"]==1&&inputCalls==1&&!earlyWindowReport["healthVerified"].get<bool>());
 pass("current captured Running4 original window can be reasserted before controller enumeration; ACK remains rejected/input-unverified and later device arrival never replays RETURN");
  reset();running=true;inputContextAvailable=true;controllersObserved=false;foregroundPid=selected.pid;begin();owner={selected.pid,selected.processCreated,true};job();assert(inputCalls==0&&SleepRecoveryAuto::get()["phase"]=="game-wait");
 tick=10032;owner={};sleepRecoveryAutoTick();job();assert(inputCalls==1&&windowPrepCalls==1&&tick<15000&&!controllersObserved);
 localStatus=11;running=false;tick=15000;sleepRecoveryAutoTick();job();assert(inputCalls==1&&windowPrepCalls==1&&!running&&localStatus==11);
 assert(SleepRecoveryAuto::state.associationHistory["firstLossAfterCurrentElapsedMs"]==15000);controllersObserved=true;tick=21000;sleepRecoveryAutoTick();job();complete(false);
 assert(inputCalls==1&&scopeCalls==1&&SleepRecoveryAuto::get()["phase"]=="blocked");
 pass("window-only preparation can fit between actual lease release and the observed delayed 4-to-11 loss; it does not bypass the lease, fake preservation or repeat after real loss");
  for(int mode=0;mode<8;++mode){reset();running=true;inputContextAvailable=true;controllersObserved=false;foregroundPid=selected.pid;
   if(mode==0)foregroundPid=steamPid;if(mode==1)localStatus=1;if(mode==2){localStatus=11;running=false;}if(mode==3)steamOverlayApp=2399932135U;
   if(mode==4)inputInteractiveIdle=false;if(mode==5)contextOverride=[](json& c){c["controllerListValid"]=false;};if(mode==6)contextOverride=[](json& c){c["editor"]["dirty"]=true;};
   begin(mode!=7);job();assert(windowPrepCalls==0&&inputCalls==0);
 }
 pass("early window eligibility cannot come from Steam/user foreground, Launching/Ready11, active Overlay/menu, invalid controller list, dirty editor or missing original capture");
 reset();running=true;inputContextAvailable=true;controllersObserved=false;foregroundPid=selected.pid;begin();gamePaused=true;job();assert(windowPrepCalls==0&&inputCalls==0&&gamePaused);
 pass("pre-controller preparation never releases or ignores a manual pause owner");
 reset();running=true;inputContextAvailable=true;controllersObserved=false;foregroundPid=selected.pid;pidWindowExists=true;deferForeground=true;begin();job();
 assert(inputCalls==1&&windowPrepCalls==1&&pidActivateCalls==0&&g_sleepRecoveryAutoPending);complete(false);assert(inputCalls==1&&windowPrepCalls==1&&pidActivateCalls==0&&SleepRecoveryAuto::get()["phase"]=="blocked");
 pass("an early already-foreground window operation that loses original focus cannot borrow the later PID-activation fallback or fight the changed foreground");
 reset();running=true;inputContextAvailable=true;controllersObserved=false;foregroundPid=selected.pid;begin();onReturn=[]{controllersObserved=true;};job();
 assert(windowPrepCalls==1&&inputCalls==1&&SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false&&SleepRecoveryAuto::state.receipt["inputResume"]["verificationPending"]==true);complete(false);assert(inputCalls==1);
 pass("controller arrival during window-only operation remains observation-only and cannot promote the original window ACK into input success");
 reset();running=true;inputContextAvailable=true;controllersObserved=false;foregroundPid=selected.pid;begin();onReturn=[]{steamAccount++;};job();assert(inputCalls==1&&SleepRecoveryAuto::get()["phase"]=="blocked"&&pidActivateCalls==0);
 pass("early window request does not survive a real Steam account change during its native postflight");


 // Final wake/capture ordering is independent of source timestamp ordering.
 // The kernel callback can preserve a candidate, never create action authority.
 auto prepareBeforeCapture=[](){modernStandby=true;SleepRecoveryAuto::set({{"enabled",true}});g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoPrepareSuspend();g_powerLifecycle=PowerLifecycle::Ready;};
 reset();running=true;inputContextAvailable=true;prepareBeforeCapture();tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());
 assert(SleepSteamRecovery::captured.generation==0&&SleepRecoveryAuto::kernelWake.awaitedCapture&&!g_sleepRecoveryAutoPending&&jobs.empty());
 sleepRecoveryAutoArm(7);assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="wake-proof-wait"&&SleepRecoveryAuto::state.seenGeneration==0);
 tick=1200;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.armed==1200&&SleepRecoveryAuto::state.wakeAdmission["proofOriginallyAwaitedCapture"]==true);
 while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;tick=2700;sleepRecoveryAutoTick();job();assert(inputCalls==1&&scopeCalls==0);complete(false);
 pass("a true final Kernel507 before the original capture worker is preserved as candidate-only; prior explicit request and matched prepared boundary admit after capture, not at kernel callback");
 reset();running=true;inputContextAvailable=true;prepareBeforeCapture();tick=1000;sleepRecoveryAutoRecordKernelWake(7,107,0,5,sgNowFileTime());
 tick=1200;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;
 assert(!g_sleepRecoveryAutoPending&&inputCalls==0);sleepRecoveryAutoArm(7);assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.wakeAdmission["source"]=="kernel-power-107-target-5");
 pass("S4 final event before capture is retained too, but capture alone cannot arm without the explicit wake entry");
 reset();running=true;inputContextAvailable=true;prepareBeforeCapture();auto preparedTime=SleepSteamRecovery::prepared.powerBoundaryFileTime;
 tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(7);generation=8;tick=1200;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(8);
 assert(SleepSteamRecovery::captured.boundaryGeneration==7&&SleepSteamRecovery::captured.powerBoundaryFileTime==preparedTime&&g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.generation==8);
 assert(SleepRecoveryAuto::state.wakeAdmission["proofFollowedPreparedBoundary"]==true&&SleepRecoveryAuto::state.wakeAdmission["proofObservedGeneration"]==7);
 while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;tick=2700;sleepRecoveryAutoTick();job();assert(inputCalls==1);
 pass("a raw final wake may follow ONLY the identical prepared sleep boundary across its legitimate one-generation capture transfer");
 for(int mode=0;mode<4;++mode){reset();running=true;inputContextAvailable=true;prepareBeforeCapture();tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(7);
   if(mode==0)generation=9;else generation=8;
   if(mode==1){sleepRecoveryAutoCancelPreparedSuspend();tick=1200;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoPrepareSuspend();}
   if(mode==2){sleepRecoveryAutoCancelPreparedSuspend();}
   if(mode==3){SleepRecoveryAuto::set({{"enabled",false}});SleepRecoveryAuto::set({{"enabled",true}});}
   tick=1300;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(generation);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoArm(generation);
   assert(!g_sleepRecoveryAutoPending&&inputCalls==0&&scopeCalls==0);
 }
 pass("old raw proof cannot bind after skipped generation, another newly prepared boundary, aborted preparation or config epoch toggle");
 reset();running=true;inputContextAvailable=true;modernStandby=true;SleepRecoveryAuto::set({{"enabled",true}});tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(7);
 tick=1200;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;
 assert(!g_sleepRecoveryAutoPending&&inputCalls==0&&SleepRecoveryAuto::get()["phase"]=="wake-proof-wait");
 pass("a capture first created after the true exit without an earlier prepared boundary cannot retroactively authorize that wake candidate");
 reset();running=true;inputContextAvailable=true;begin();job();complete(false);assert(SleepRecoveryAuto::state.seenGeneration==7&&inputCalls==1);
 modernStandby=true;tick=70000;g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoPrepareSuspend();
 tick=71000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());
 const auto preparedAt=SleepSteamRecovery::prepared.powerBoundaryFileTime;
 assert(preparedAt&&fixtureNativeWake().kernelWake.awaitedCapture&&fixtureNativeWake().kernelWake.eventFileTime==sgNowFileTime());
 {
   auto& wake=ymcc::sleeppower::nativeWakeFacts;std::lock_guard lock(wake.mutex);
   const auto attached=wake.snapshotForLocked(8,g_sleepRecoveryAutoConfigEpoch.load(),preparedAt,7);
   assert(attached.kernelWake.boundaryFileTime==preparedAt&&attached.kernelWake.eventFileTime==sgNowFileTime());
 }
 sleepRecoveryAutoArm(7);assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::kernelWake.uiWakeRequested&&inputCalls==1);
 generation=8;tick=71200;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(8);assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.seenGeneration==8);
 while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;steamFocusedApp=413080;tick=72700;sleepRecoveryAutoTick();job();assert(inputCalls==2);
 sleepRecoveryAutoCaptureSuspend(8);sleepRecoveryAutoArm(8);assert(inputCalls==2);
 pass("a fresh prepared boundary outranks the completed prior capture still under pre-increment generation; its explicit request transfers once without replaying the prior cycle");
 reset();running=true;inputContextAvailable=true;prepareBeforeCapture();tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,0);sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime()+10000);
 assert(SleepRecoveryAuto::kernelWake.eventFileTime==0&&!g_sleepRecoveryAutoPending);tick=1100;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());auto rawWake=SleepRecoveryAuto::kernelWake.eventFileTime;
 sleepRecoveryAutoRecordKernelWake(7,507,1,-1,rawWake-100);assert(SleepRecoveryAuto::kernelWake.eventFileTime==rawWake);
 pass("missing/future pre-capture events are rejected and an older duplicate cannot overwrite the one bounded final-wake candidate");


 // Round24: a verified exact-PID RETURN remains a receipt, not an input proof.
 // Later transient foreground does not revoke the immutable capture or stop READS.
 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;begin();job();assert(inputCalls==1);
 foregroundPid=steamPid;steamFocusedApp=769;tick=3000;sleepRecoveryAutoTick();job();
 assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.postReturnForegroundWait&&inputCalls==1&&scopeCalls==0&&pidActivateCalls==0);
 assert(SleepRecoveryAuto::state.timeline.back()["stage"]=="post-return-foreground-wait"&&SleepRecoveryAuto::state.timeline.back()["game"]["pid"]==12932);
 tick=18000;sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.postReturnForegroundSamples==2);
 foregroundPid=selected.pid;steamFocusedApp=2399932135U;tick=21000;sleepRecoveryAutoTick();job();complete(false);
 auto foregroundRecovered=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(foregroundRecovered["phase"]=="recorded"&&foregroundRecovered["settling"]["lastElapsedMs"]>=30000&&inputCalls==1&&scopeCalls==0);
 assert(foregroundRecovered["receipt"]["inputResume"]["accepted"]==false&&foregroundRecovered["postReturnObservation"]["foregroundDeferredSamples"]==2);
 assert(foregroundRecovered["postReturnObservation"]["waitingOriginalForeground"]==false&&!foregroundRecovered["healthVerified"].get<bool>());
 pass("completed original-PID RETURN survives later Steam foreground until genuine context converges, without replay or promoting the uncertain receipt");

 reset();running=true;inputContextAvailable=true;begin();job();foregroundPid=6000;running=false;
 tick=3000;sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending&&scopeCalls==0&&inputCalls==1);
 auto blockedForUser=SleepRecoveryAuto::exportCurrentSnapshot();auto exportedUser=json::parse(readFile(blockedForUser));
 assert(exportedUser["reportState"]=="pending"&&exportedUser["postReturnObservation"]["waitingOriginalForeground"]==true);
 assert(exportedUser["after"]["foreground"]["pid"]==6000&&exportedUser["after"]["game"]["pid"]==12932&&exportedUser["attempts"]["list"]==0);
 complete(false);assert(foregroundPid==6000&&tick<=61000&&inputCalls==1&&scopeCalls==0&&pidActivateCalls==0);
 assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&!SleepRecoveryAuto::state.settling.ready);
 pass("foreign user foreground cannot authorize even an unused secondary rescope: retain bounded original-game reads and end unverified without stealing focus");

 // R49: a dispatched native RETURN may still be moving its window after its immediate postflight.
 reset();running=true;inputContextAvailable=true;deferForeground=true;pidApiAccepted=false;pidActivationFocusesOriginal=false;
 begin();job();assert(inputCalls==1&&g_sleepRecoveryAutoPending);
 auto asynchronousReturn=SleepRecoveryAuto::state.receipt["inputResume"];
 assert(SleepRecoveryAuto::state.postReturnObservationSummary()["waitingInitialOriginalWindow"]==true&&SleepRecoveryAuto::state.postReturnObservationSummary()["initialWindowReadbackSamples"]==1);
 assert(asynchronousReturn["reason"]=="steam-original-window-not-confirmed"&&asynchronousReturn["accepted"]==false&&asynchronousReturn["originalIdentityStable"]==true);
 const auto spentPidActivations=pidActivateCalls;
 foregroundPid=selected.pid;steamFocusedApp=2399932135U;tick+=3000;sleepRecoveryAutoTick();job();complete(false);
 auto lateOriginalWindow=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(lateOriginalWindow["phase"]=="recorded"&&lateOriginalWindow["receipt"]["inputResume"]["accepted"]==false&&inputCalls==1&&pidActivateCalls==spentPidActivations&&scopeCalls==0);
 assert(lateOriginalWindow["postReturnObservation"]["delayedOriginalWindowObserved"]==true&&lateOriginalWindow["postReturnObservation"]["waitingInitialOriginalWindow"]==false);
 assert(lateOriginalWindow["healthVerified"]==false&&tick<=61000);
 pass("late original window after dispatched native RETURN remains observable without any action replay or receipt promotion");

 reset();running=true;inputContextAvailable=true;deferForeground=true;pidApiAccepted=false;pidActivationFocusesOriginal=false;
 begin();job();assert(g_sleepRecoveryAutoPending&&inputCalls==1);const auto noWindowPidActions=pidActivateCalls;complete(false);
 auto neverWindow=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(neverWindow["phase"]=="blocked"&&neverWindow["receipt"]["inputResume"]["accepted"]==false&&neverWindow["postReturnObservation"]["initialWindowReadbackSamples"].get<unsigned>()>1);
 assert(neverWindow["postReturnObservation"]["delayedOriginalWindowObserved"]==false&&inputCalls==1&&pidActivateCalls==noWindowPidActions&&scopeCalls==0&&tick<=61000);
 foregroundPid=selected.pid;steamFocusedApp=2399932135U;tick=65000;sleepRecoveryAutoTick();assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==1&&pidActivateCalls==noWindowPidActions);
 pass("initial original window never returns: remaining observations end at original wake deadline without replay or success");
 reset();running=true;inputContextAvailable=true;deferForeground=true;pidApiAccepted=false;pidActivationFocusesOriginal=false;
 begin();job();const auto late45PidActions=pidActivateCalls;
 while(tick<45000){tick+=1500;sleepRecoveryAutoTick();if(!jobs.empty())job();assert(g_sleepRecoveryAutoPending&&inputCalls==1&&scopeCalls==0&&pidActivateCalls==late45PidActions);}
 foregroundPid=selected.pid;steamFocusedApp=2399932135U;tick+=1500;sleepRecoveryAutoTick();job();complete(false);
 auto late45=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(late45["phase"]=="recorded"&&late45["receipt"]["inputResume"]["accepted"]==false&&inputCalls==1&&scopeCalls==0&&pidActivateCalls==late45PidActions&&tick<=61000);
 assert(late45["postReturnObservation"]["initialWindowReadbackSamples"].get<unsigned>()>20&&late45["postReturnObservation"]["delayedOriginalWindowObserved"]==true);
 pass("45-second original window convergence stays within the same wake deadline with one RETURN and no PID replay");
 reset();running=true;inputContextAvailable=true;deferForeground=true;pidApiAccepted=false;pidActivationFocusesOriginal=false;
 begin();job();const auto lateScopePidActions=pidActivateCalls;localStatus=11;running=false;tick+=3000;sleepRecoveryAutoTick();job();
 assert(g_sleepRecoveryAutoPending&&scopeCalls==0&&inputCalls==1&&pidActivateCalls==lateScopePidActions);
 foregroundPid=selected.pid;steamFocusedApp=2399932135U;tick+=3000;sleepRecoveryAutoTick();job();complete(false);
 auto lateScope=json::parse(readFile(SleepRecoveryAuto::reportPath()));assert(scopeCalls==1&&inputCalls==1&&pidActivateCalls==lateScopePidActions&&lateScope["receipt"]["inputResume"]["accepted"]==false&&lateScope["phase"]=="blocked"&&lateScope["after"]["steam"]["overviews"][0]["localDisplayStatus"]==11);
 pass("late original window does not suppress an unused independently guarded single scope; missing Running still ends unverified");

 for(int mode=0;mode<7;++mode){reset();running=true;inputContextAvailable=true;deferForeground=true;pidApiAccepted=false;pidActivationFocusesOriginal=false;
   begin();job();assert(g_sleepRecoveryAutoPending&&inputCalls==1);const auto spent=pidActivateCalls;
   if(mode==0)gameExists=false;if(mode==1)selected.processCreated++;if(mode==2)steamCreated++;if(mode==3)gamePaused=true;if(mode==4)generation++;if(mode==5)SleepRecoveryAuto::set({{"enabled",false}});if(mode==6)steamAccount++;
   tick+=3000;sleepRecoveryAutoTick();if(!jobs.empty())job();assert(!g_sleepRecoveryAutoPending&&inputCalls==1&&pidActivateCalls==spent&&scopeCalls==0);
 }
 pass("initial-window read-only wait stops on original death/PID reuse, Steam replacement/account change, pause, new sleep or user off");
 reset();running=true;inputContextAvailable=true;deferForeground=true;postMutationGuardFailure=true;begin();job();
 assert(inputCalls==1&&!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false);
 pass("unrelated post-action guard failures cannot borrow the exact original-window-miss observation path");

 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;bool switchedAfterPostflight=false;
 onSteamCall=[&](const std::string& op){if(op=="sleep.inspect"&&!switchedAfterPostflight&&std::any_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-steam-input-resume-result";})){foregroundPid=steamPid;steamFocusedApp=769;switchedAfterPostflight=true;}};
 begin();job();assert(switchedAfterPostflight&&g_sleepRecoveryAutoPending&&inputCalls==1&&SleepRecoveryAuto::state.postReturnForegroundWait);
 const auto inputReceiptFact=std::find_if(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-steam-input-resume-result";});
 assert(inputReceiptFact!=facts.end()&&inputReceiptFact->second["generation"]==7&&
        inputReceiptFact->second.value("configEpoch",0ULL)==g_sleepRecoveryAutoConfigEpoch.load());
 assert(SleepRecoveryAuto::state.receipt["inputResume"]["windowReturnObserved"]==true&&SleepRecoveryAuto::state.last["originalGameRecovery"]["originalWindowFocused"]==false);
 onSteamCall={};foregroundPid=selected.pid;steamFocusedApp=2399932135U;complete(false);
 assert(SleepRecoveryAuto::get()["phase"]=="recorded"&&inputCalls==1&&SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false);
 pass("foreground change between successful native PID postflight and the NEW after read resets readiness instead of discarding a genuine pending receipt");

 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;begin();job();
 foregroundPid=steamPid;controllersObserved=false;steamFocusedApp=769;tick=3000;sleepRecoveryAutoTick();job();
 tick=18000;sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending&&inputCalls==1&&!SleepRecoveryAuto::state.settling.ready);
 controllersObserved=true;foregroundPid=selected.pid;steamFocusedApp=2399932135U;
 contextOverride=[](json& c){c["controllers"]=json::array({{{"index",15},{"type",4}}});};tick=21000;sleepRecoveryAutoTick();job();complete(false);
 auto reconnectObserved=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(reconnectObserved["phase"]=="recorded"&&reconnectObserved["after"]["steam"]["inputContext"]["controllers"][0]["index"]==15&&inputCalls==1);
 assert(reconnectObserved["observations"][1]["inputControllers"].empty()&&reconnectObserved["observations"].back()["inputControllers"][0]["type"]==4);
 pass("Steam-side late controller-index/type convergence is observed on the same captured game without controller operations or RETURN replay");

 for(int mode=0;mode<6;++mode){reset();running=true;inputContextAvailable=true;begin();job();foregroundPid=steamPid;tick=3000;sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending);
   if(mode==0)gameExists=false;if(mode==1)selected.processCreated++;if(mode==2)steamCreated++;if(mode==3)gamePaused=true;if(mode==4)generation++;if(mode==5)SleepRecoveryAuto::set({{"enabled",false}});
   tick=6000;sleepRecoveryAutoTick();if(!jobs.empty())job();assert(!g_sleepRecoveryAutoPending&&inputCalls==1&&scopeCalls==0&&pidActivateCalls==0);
 }
 pass("post-RETURN read-only foreground wait still stops on original death/PID reuse, Steam replacement, manual pause, new sleep generation or user off");

 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;begin();job();foregroundPid=steamPid;running=false;
 tick=3000;sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending&&scopeCalls==0&&inputCalls==1);
 foregroundPid=selected.pid;steamFocusedApp=2399932135U;tick=6000;sleepRecoveryAutoTick();job();
 assert(scopeCalls==1&&inputCalls==1&&SleepRecoveryAuto::state.last["steamRecovery"]["associationVerified"]==true);
 assert(SleepRecoveryAuto::state.receipt["inputResume"]["accepted"]==false);complete(false);
 assert(SleepRecoveryAuto::get()["phase"]=="recorded"&&scopeCalls==1&&inputCalls==1&&pidActivateCalls==0);
 pass("when original foreground genuinely returns, the unused positively guarded native list rescope still works once without replaying input or promoting its pending receipt");

 // The production game-name helper strips .exe. A filename-returning mock
 // hid Steam UI admission failures in all previous foreground tests.
 for(int mode=0;mode<3;++mode){reset();extraForegroundPid=5000;foregroundPid=extraForegroundPid;
   extraForegroundPath=steamRoot+(mode==0?L"\\bin\\cef\\cef.win7x64\\steamwebhelper.exe":mode==1?L"\\gameoverlayui.exe":L"/BIN/CEF/SteamWebHelper.Exe");
   const auto stem=sgBaseName(extraForegroundPath);assert(stem==L"steamwebhelper"||stem==L"gameoverlayui");
   auto ui=SleepSteamRecovery::foreground(SleepSteamRecovery::currentGame(),SleepSteamRecovery::session());
   assert(ui.role=="steam-ui"&&ui.pid==5000&&ui.created==extraForegroundCreated&&SleepSteamRecovery::allowedForeground(ui));
 }
 pass("real production name normalizer and exact verified install-path Steam UI executable agree for webhelper/overlay UI and mixed-case paths");
 // Same root and leaf observed in the Steam game-overlay registration.
 for(int mode=0;mode<6;++mode){
   reset();extraForegroundPid=5000;foregroundPid=extraForegroundPid;
   extraForegroundPath=steamRoot+L"\\GameOverlayUI64.exe";
   if(mode==1)extraForegroundPath=steamRoot+L"\\other\\gameoverlayui64.exe";
   if(mode==2)extraForegroundPath=steamRoot+L"-fake\\gameoverlayui64.exe";
   if(mode==3)extraForegroundPath+=L".bak";
   if(mode==4)extraForegroundCreated=0;
   if(mode==5)extraForegroundAvailable=false;
   const auto ui=SleepSteamRecovery::foreground(SleepSteamRecovery::currentGame(),SleepSteamRecovery::session());
   assert(ui.role==(mode==0?"steam-ui":"unknown")&&SleepSteamRecovery::allowedForeground(ui)==(mode==0));
 }
 pass("64-bit overlay foreground requires exact Steam root and verified process identity");
 reset();running=true;inputContextAvailable=true;extraForegroundPid=5000;extraForegroundPath=steamRoot+L"\\gameoverlayui64.exe";foregroundPid=5000;
 begin();job();assert(inputCalls==1&&scopeCalls==0&&SleepRecoveryAuto::state.receipt["inputResume"]["originalPid"]==12932);
 assert(SleepRecoveryAuto::state.before["foreground"]["role"]=="steam-ui"&&SleepRecoveryAuto::state.last["game"]["pid"]==12932);complete(false);
 assert(SleepRecoveryAuto::get()["phase"]=="recorded"&&inputCalls==1);
 pass("idle verified 64-bit overlay returns only to the original captured game PID once");
 reset();running=true;inputContextAvailable=true;extraForegroundPid=5000;extraForegroundPath=steamRoot+L"\\gameoverlayui64.exe";foregroundPid=5000;inputInteractiveIdle=false;
 begin();job();assert(inputCalls==0&&scopeCalls==0&&g_sleepRecoveryAutoPending);complete(false);
 assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0&&pidActivateCalls==0);
 pass("interactive 64-bit overlay retains its focus and blocks game return");
 for(int mode=0;mode<7;++mode){reset();extraForegroundPid=5000;foregroundPid=extraForegroundPid;
   if(mode==0)extraForegroundPath=steamRoot+L"-fake\\steamwebhelper.exe";
   if(mode==1)extraForegroundPath=L"D:\\OtherSteam\\steamwebhelper.exe";
   if(mode==2)extraForegroundPath=steamRoot+L"\\steamwebhelper.exe.bak";
   if(mode==3)extraForegroundPath=steamRoot+L"\\unrelated.exe";
   if(mode==4)extraForegroundPath=steamRoot+L"\\steamwebhelper";
   if(mode==5){extraForegroundPath=steamRoot+L"\\steamwebhelper.exe";extraForegroundAvailable=false;}
   if(mode==6){extraForegroundPath=steamRoot+L"\\steamwebhelper.exe";extraForegroundCreated=0;}
   auto other=SleepSteamRecovery::foreground(SleepSteamRecovery::currentGame(),SleepSteamRecovery::session());
   assert(other.role=="unknown"&&!SleepSteamRecovery::allowedForeground(other));
 }
 pass("similar root, other install, backup/extensionless executable, unrelated leaf or unverifiable/zero-birth image cannot borrow Steam UI foreground admission");
 reset();running=true;inputContextAvailable=true;extraForegroundPid=5000;extraForegroundPath=steamRoot+L"\\bin\\cef\\steamwebhelper.exe";foregroundPid=5000;
 begin();job();assert(inputCalls==1&&scopeCalls==0&&SleepRecoveryAuto::state.receipt["inputResume"]["originalPid"]==12932);
 assert(SleepRecoveryAuto::state.before["foreground"]["role"]=="steam-ui"&&SleepRecoveryAuto::state.last["game"]["pid"]==12932);complete(false);
 assert(SleepRecoveryAuto::get()["phase"]=="recorded"&&inputCalls==1);
 pass("verified real Big Picture foreground can dispatch one original captured-PID RETURN without using the UI process as the game target");
 reset();localStatus=11;inputContextAvailable=true;extraForegroundPid=5000;extraForegroundPath=steamRoot+L"\\bin\\cef\\steamwebhelper.exe";foregroundPid=5000;
 begin();job();assert(inputCalls==1&&scopeCalls==1&&SleepRecoveryAuto::state.receipt["inputResume"]["returnBasis"]=="captured-original-tracker");
 assert(SleepRecoveryAuto::state.last["originalGameRecovery"]["originalWindowFocused"]==true);complete(false);
 assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&localStatus==11&&!running&&inputCalls==1);
 pass("Big Picture classification no longer blocks primary original-game return after secondary Running loss, while no native state or Continue is fabricated");
 reset();running=true;inputContextAvailable=true;extraForegroundPid=5000;extraForegroundPath=steamRoot+L"\\gameoverlayui.exe";foregroundPid=5000;inputInteractiveIdle=false;
 begin();job();assert(inputCalls==0&&scopeCalls==0&&g_sleepRecoveryAutoPending);complete(false);
 assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0&&pidActivateCalls==0);
 pass("correct overlay-UI executable classification is not authority to bypass a visible interactive overlay/editor/menu guard");

 // Real 07:31 log replay uses production verdicts, plus a deterministic coordinator
 // seam mapped onto the fixture PID. Any later recovery here is synthetic, not field proof.
 const auto fieldR23=json::parse(readFile(argv[5]));assert(fieldR23["implementation"]=="steam-wake-round23-ordered-wake-proof"&&fieldR23["game"]["pid"]==10100);
 Binding fieldBinding;fieldBinding.status="tracked";fieldBinding.appid=3320061248U;
 auto fieldAssociation=verdict(fieldR23["after"]["steam"],fieldBinding,true);
 assert(!fieldAssociation["associationVerified"].get<bool>()&&fieldR23["after"]["steam"]["overviews"][0]["localDisplayStatus"]==11);
 assert(fieldR23["after"]["game"]["identityMatches"]==true&&fieldR23["inputResume"]["windowReturnObserved"]==true&&fieldR23["inputResume"]["accepted"]==false);
 pass("replay actual 07:31 R23 report: acknowledged original-PID RETURN and live same instance are not evidence of retained Steam running association or gameplay");
 reset();running=true;inputContextAvailable=true;uiReadbackStale=true;begin();tick=fieldR23["observations"][0]["elapsedMs"].get<ULONGLONG>();job();
 localStatus=fieldR23["observations"][1]["overviews"][0]["localDisplayStatus"].get<int>();running=false;controllersObserved=false;steamFocusedApp=2399932135U;
 tick=fieldR23["observations"][1]["elapsedMs"].get<ULONGLONG>();sleepRecoveryAutoTick();job();assert(g_sleepRecoveryAutoPending);
 assert(SleepRecoveryAuto::state.associationHistory["firstLossAfterCurrentElapsedMs"]==12687&&SleepRecoveryAuto::state.last["game"]["identityMatches"]==true);
 foregroundPid=steamPid;steamFocusedApp=769;controllersObserved=true;
 contextOverride=[&](json& c){c["controllers"]=fieldR23["after"]["steam"]["inputContext"]["controllers"];};
 tick=fieldR23["associationHistory"]["lastReliableElapsedMs"].get<ULONGLONG>();sleepRecoveryAutoTick();job();
 assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.postReturnForegroundWait&&inputCalls==1&&scopeCalls==1);
 assert(SleepRecoveryAuto::state.timeline.back()["tracker"]["status"]=="tracked"&&SleepRecoveryAuto::state.timeline.back()["inputControllers"][0]["index"]==15);
 complete(false);auto persistentLoss=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(persistentLoss["phase"]=="blocked"&&tick>=60000&&tick<=61000&&inputCalls==1&&scopeCalls==1&&pidActivateCalls==0);
 assert(persistentLoss["after"]["steam"]["overviews"][0]["localDisplayStatus"]==11&&persistentLoss["associationHistory"]["firstLossAfterCurrentElapsedMs"]==12687);
 assert(persistentLoss["postReturnObservation"]["foregroundDeferredSamples"]>1&&!persistentLoss["healthVerified"].get<bool>());
 pass("07:30:06 association-loss/07:30:07 Steam-foreground shape keeps PID-bound evidence until the original deadline, never invents Running or retries the action");

 {
 // R25 capture inventory parses existing exact tracker rows; it grants no writes.
 const auto captureField=json::parse(readFile(argv[6]));std::vector<std::string> fieldLines;
 std::istringstream fieldStream(captureField["gameprocessLog"].get<std::string>());std::string fieldLine;while(std::getline(fieldStream,fieldLine))fieldLines.push_back(fieldLine);
 auto fieldInventory=trackedProcessInventory(fieldLines);
 assert(fieldInventory.complete&&std::any_of(fieldInventory.rows.begin(),fieldInventory.rows.end(),[](const auto& row){return row.pid==17060&&row.appid==3320061248U&&pathKey(row.path)==pathKey("E:\\GAME\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe");}));
 assert(std::none_of(fieldInventory.rows.begin(),fieldInventory.rows.end(),[](const auto& row){return row.pid==14904||row.pid==6700||row.pid==5228;}));
 pass("actual 21:38 tracker rows discover Cyberpunk PID17060, never MSI14904 or already-untracked Wukong instances");
 auto logRow=[](DWORD pid,const std::wstring& path,std::uint32_t app,ULONGLONG birth){return "["+SleepSteamRecovery::localSecond(birth)+"] AppID "+std::to_string(app)+" adding PID "+std::to_string(pid)+" as a tracked process \"\""+W2U(path)+"\"\"\n";};
 const auto liveInventory=trackedProcessInventory({"[2026-10-12 21:32:33] AppID 14259554480910499840 adding PID 17060 as a tracked process \"\"E:\\GAME\\Cyberpunk2077.exe\"\"", "[2026-10-12 21:32:34] AppID 14259554480910499840 adding PID 2836 as a tracked process \"REDEngineErrorReporter.exe 17060\""});
 assert(liveInventory.complete&&liveInventory.rows.size()==2);
 for(int mode=0;mode<3;++mode){auto rows=std::vector<std::string>{"[2026-10-12 21:32:33] AppID 3320061248 adding PID 17060 as a tracked process \"\"E:\\GAME\\Cyberpunk2077.exe\"\""};
  rows.push_back(mode==0?"[2026-10-12 21:33:00] Remove -974906048 from running list":mode==1?"[2026-10-12 21:33:00] AppID 14259554480910499840 no longer tracking PID 17060, exit code 1":"[2026-10-12 21:33:00] Client version: 123");
  assert(trackedProcessInventory(rows).rows.empty());
 }
 assert(trackedProcessInventory(std::vector<std::string>(20001,"noise")).complete);
  assert(!trackedProcessInventory({std::string(trackerMaximumBytes+1,'x')}).complete);
 pass("capture discovery normalizes shortcut IDs and clears true drops/removals/client epochs; malformed or over-limit logs do not grant process authority");
 reset();running=true;inputContextAvailable=true;auto real=selected;captureProcesses[real.pid]=real;captureWindowPids.insert(real.pid);
 selected={14904,real.processCreated,L"C:\\Fixtures\\MSI Center M.exe"};owner={selected.pid,selected.processCreated,true};foregroundPid=steamPid;
 {
   const auto identity=g_steamSettingsObserver.identitySnapshot();
   const auto held=ymcc::steamgamefacts::processOwner().acquire(g_steamSettingsObserver,identity,{selected.pid,selected.processCreated,selected.path});
   assert(held&&held->processCurrent());
   const auto rejected=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),sgNowFileTime(),
       {selected.pid,selected.processCreated,selected.path},{},held);
   assert(!rejected.game.pid&&rejected.evidence["reason"]=="steam-capture-held-original-not-bound"&&inputCalls==0&&scopeCalls==0);
   assert(rejected.evidence.at("heldOriginalBlockerV1")=="not-tracked");
 }
 pass("a held but untracked original cannot transfer its lease to the other tracked process or trigger Steam work");
 // The existing reverse join starts only when the preferred PID cannot be pinned.
 capturePinDeniedPids.insert(selected.pid);
 begin();job();assert(inputCalls==1&&scopeCalls==0&&SleepSteamRecovery::captured.game.pid==real.pid);
 assert(SleepSteamRecovery::captured.selectedProcess&&SleepSteamRecovery::captured.selectedProcess->selectedGameWitness().pid==real.pid);
 assert(SleepSteamRecovery::captured.targetSelection["source"]=="unique-exact-tracked-own-window-before-suspend"&&SleepSteamRecovery::captured.targetSelection["preferredPid"]==14904);
 assert(lastInputRequest["originalTarget"]["pid"]==real.pid&&selected.pid==14904&&owner.pid==14904&&owner.markerOwned);
 assert(SleepSteamRecovery::captured.targetSelection["jointBindingVerified"]==true&&SleepSteamRecovery::captured.targetSelection["sharedCandidateMatched"]==false);
 assert(SleepSteamRecovery::captured.targetSelection["sharedCandidateStatus"]=="different-instance"&&SleepSteamRecovery::captured.targetSelection["ymccPidValidation"]["source"]=="nativeScanGameOnePid");
 assert(SleepSteamRecovery::captured.targetSelection["ymccSteamJoin"]["ymccValidatedPid"]==real.pid&&SleepSteamRecovery::captured.targetSelection["ymccSteamJoin"]["steamTrackedPid"]==real.pid);
 assert(!SleepSteamRecovery::capturedPauseState(7)["waitForSleepRelease"].get<bool>());complete(false);
 assert(SleepRecoveryAuto::get()["phase"]=="recorded"&&inputCalls==1&&SleepRecoveryAuto::state.last["game"]["pid"]==real.pid);
 pass("misclassified MSI current candidate cannot receive Steam repair: unique exact live tracked game is pinned, RETURN uses it, and shared game/lease owner remain untouched");
 reset();auto localReal=selected;captureProcesses[localReal.pid]=localReal;captureWindowPids.insert(localReal.pid);fixtureUnpinnablePreferred(14904,localReal.processCreated,L"C:\\Fixtures\\MSI Center M.exe");
 SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();assert(SleepSteamRecovery::prepared.game.pid==localReal.pid&&steamReads==0&&inputCalls==0&&scopeCalls==0);
 selected={15000,localReal.processCreated,L"C:\\Fixtures\\Other.exe"};captureProcesses.erase(localReal.pid);generation=8;g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(8);
 assert(SleepSteamRecovery::captured.game.pid==localReal.pid&&SleepSteamRecovery::captured.boundaryGeneration==7&&SleepSteamRecovery::captured.targetSelection["preferredPid"]==14904);
 assert(SleepSteamRecovery::inspect(8)["game"]["identityMatches"]==false&&inputCalls==0);
 pass("Steam target selection is pre-boundary only: prepared identity transfers unchanged and a later exit/UI candidate cannot replace it");
 for(int mode=0;mode<12;++mode){reset();real=selected;captureProcesses[real.pid]=real;captureWindowPids.insert(real.pid);fixtureUnpinnablePreferred(14904,real.processCreated,L"C:\\Fixtures\\MSI Center M.exe");
  if(mode==0)captureWindowPids.clear();
  if(mode==1)captureProcesses[real.pid].path=L"E:\\GAME\\Other.exe";
  if(mode==2)captureProcesses[real.pid].processCreated+=1000000000ULL;
  if(mode==3)captureProcesses[real.pid].processCreated=sgNowFileTime()+10000;
  if(mode==4)captureForeignSessionPids.insert(real.pid);
  if(mode==5)captureSessionQueryFails=true;
  if(mode==6)captureExcludes.push_back(L"tmnt");
  if(mode==7)onCaptureWindow=[](DWORD){steamCreated++;};
  if(mode==8)onCaptureWindow=[&](DWORD pid){captureProcesses[pid].processCreated++;};
  if(mode==9)onCaptureWindow=[](DWORD){tick+=1001;};
  if(mode==10)sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt","[2026-10-12 21:00:00] Client version: 123\n");
  if(mode==11)steamProcessAvailable=false;
  const auto rejected=fixtureRejectedCaptureEvidence();assert(rejected["status"]=="unbound"&&inputCalls==0&&scopeCalls==0);
 }
 pass("fallback capture fails closed on missing own window, wrong path/birth, post-boundary birth, another Windows session, excludes, death/session races, budget, missing tracker or Steam");
 reset();real=selected;captureProcesses[real.pid]=real;captureWindowPids.insert(real.pid);fixtureUnpinnablePreferred(14904,real.processCreated,L"C:\\Fixtures\\MSI Center M.exe");
 NativeDetectedGame second{15000,real.processCreated,L"E:\\GAME\\Second.exe"};captureProcesses[second.pid]=second;captureWindowPids.insert(second.pid);
 auto log=readFile(steamRoot+L"\\logs\\gameprocess_log.txt");sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt",log+logRow(second.pid,second.path,2399932135U,second.processCreated));
 const auto ambiguousCapture=fixtureRejectedCaptureEvidence();
 assert(ambiguousCapture["reason"]=="steam-original-target-native-primary-unverifiable"&&ambiguousCapture["nativePrimaryRejectedCount"]==2);
 sleepRecoveryAutoPrepareSuspend();assert(!SleepSteamRecovery::preparedPending&&!SleepSteamRecovery::prepared.game.pid);
 pass("two tracked members of one AppID without native primary proof remain unbound, never resolved by foreground/title heuristics");
 {
  reset();
  const auto at=SleepSteamRecovery::localSecond(selected.processCreated);
  const auto file=steamRoot+L"\\logs\\gameprocess_log.txt";
  assert(sgWriteFileAtomic(file,readFile(file)+logRow(8840,L"E:\\GAME\\Start.exe",2399932135U,selected.processCreated)+
      logRow(13980,L"E:\\GAME\\Helper.exe",2399932135U,selected.processCreated)));
  assert(sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt","["+at+"] Game process added : AppID 2399932135 \"fixture\", ProcID 8840, IP 0.0.0.0:0\n"));
  const auto rejected=fixtureRejectedCaptureEvidence();
  // The controlled tracker port supplies parsed logs only, no capture attempt.
  assert(rejected.at("preferredNativePrimary").at("nativePrimaryPid")==8840&&
         rejected.at("preferredNativePrimary").at("trackedMemberCount")==3&&
         rejected.at("heldOriginalBlockerV1")=="group-unobserved"&&
         !rejected.contains("groupRejectionCode")&&
         !rejected.contains("heldGroupCount"));
  pass("three tracked members with a different primary and no held group cannot transfer capture to the launcher");
 }
 reset();real=selected;captureProcesses[real.pid]=real;captureWindowPids.insert(real.pid);fixtureUnpinnablePreferred(14904,real.processCreated,L"C:\\Fixtures\\MSI Center M.exe");
 captureExcludes.push_back(L"tmnt");captureWhitelist.push_back(L"tmnt");SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();
 assert(SleepSteamRecovery::prepared.game.pid==real.pid&&selected.pid==14904);
 pass("Steam-only fallback uses existing explicit whitelist/exclude precedence without modifying shared game selection");
 reset();real=selected;captureProcesses[real.pid]=real;captureWindowPids.insert(real.pid);captureProcesses[real.pid].processCreated++;
 SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();assert(!SleepSteamRecovery::prepared.game.pid);
 pass("same PID/path with a changed birth cannot borrow pre-sleep fallback to replace a stale preferred instance within the log timestamp tolerance");
 reset();real=selected;captureProcesses[real.pid]=real;captureWindowPids.insert(real.pid);fixtureUnpinnablePreferred(14904,real.processCreated,L"C:\\Fixtures\\MSI Center M.exe");
 sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt",std::string(2*1024*1024+1,'x')+readFile(steamRoot+L"\\logs\\gameprocess_log.txt"));
 const auto truncatedCapture=fixtureRejectedCaptureEvidence();assert(truncatedCapture["reason"]=="steam-capture-tracker-not-complete");
 pass("truncated tracker cannot establish uniqueness for capture or authorize a guessed original target");
 reset();NativeDetectedGame actual;actual.pid=17060;actual.path=U2W(captureField["actualSteamGame"]["path"].get<std::string>());
 SYSTEMTIME at{};at.wYear=2026;at.wMonth=10;at.wDay=12;at.wHour=21;at.wMinute=32;at.wSecond=33;SYSTEMTIME utc{};FILETIME ft{};
 assert(TzSpecificLocalTimeToSystemTime(nullptr,&at,&utc)&&SystemTimeToFileTime(&utc,&ft));actual.processCreated=(static_cast<ULONGLONG>(ft.dwHighDateTime)<<32)|ft.dwLowDateTime;
 fileTimeBase=std::stoull(captureField["wakeAdmission"]["boundaryFileTime"].get<std::string>());
 fixtureUnpinnablePreferred(14904,std::stoull(captureField["wrongCapturedGame"]["created"].get<std::string>()),L"C:\\Fixtures\\MSI Center M.exe");
 captureProcesses[actual.pid]=actual;captureWindowPids.insert(actual.pid);sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt",captureField["gameprocessLog"].get<std::string>());
 sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt","["+SleepSteamRecovery::localSecond(actual.processCreated)+"] Game process added : AppID 3320061248 \"simulated-native-primary\", ProcID 17060, IP 0.0.0.0:0\n");
 SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();assert(SleepSteamRecovery::prepared.game.pid==17060&&SleepSteamRecovery::prepared.targetSelection["selectedAppid"]==3320061248U);
 assert(SleepSteamRecovery::prepared.targetSelection["preferredPid"]==14904&&inputCalls==0&&steamReads==0);
 pass("replay actual 21:38 tracker rows plus simulated native primary/PID/birth/window: pre-sleep binding chooses2077 notMSI; no real gameplay recovery claimed");

 }
 {
 for(int mode=0;mode<3;++mode){reset();auto real=selected;captureProcesses[real.pid]=real;captureWindowPids.insert(real.pid);fixtureUnpinnablePreferred(14904,real.processCreated,L"C:\\Fixtures\\MSI Center M.exe");
  NativeDetectedGame second{15000,real.processCreated,L"E:\\GAME\\Second.exe"};captureProcesses[second.pid]=second;captureWindowPids.insert(second.pid);
  const auto at=SleepSteamRecovery::localSecond(second.processCreated);auto log=readFile(steamRoot+L"\\logs\\gameprocess_log.txt");
  log+="["+at+"] AppID 945360 adding PID 15000 as a tracked process \"\"E:\\GAME\\Second.exe\"\"\n";
  if(mode==0)captureIdentityUnavailablePids.insert(second.pid);
  if(mode==1)log+="["+at+"] AppID 2399932135 adding PID 15000 as a tracked process \"\"E:\\GAME\\Second.exe\"\"\n";
  if(mode==2)captureForeignSessionPids.insert(second.pid);
  sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt",log);
  const auto rejected=fixtureRejectedCaptureEvidence();assert(rejected["unresolvedOwnWindowCount"]>0&&inputCalls==0);
 }
 pass("another tracked own-window app with unknown identity, ambiguous AppID or foreign/unverifiable session prevents silently selecting the only accessible game");
 }

 // R25 joint-PID amendment consumes the actual shared one-PID implementation,
 // not a hand-written permissive surrogate for YMCC game recognition.
 {
 auto capture=[](){SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoPrepareSuspend();};
 auto reversed=[](){auto game=selected;captureProcesses[game.pid]=game;captureWindowPids.insert(game.pid);fixtureUnpinnablePreferred(14904,game.processCreated,L"C:\\Fixtures\\MSI Center M.exe");return game;};
 reset();capture();auto evidence=SleepSteamRecovery::prepared.targetSelection;
 assert(SleepSteamRecovery::prepared.game.pid==selected.pid&&evidence["jointBindingVerified"]==true&&evidence["sharedCandidateMatched"]==true);
 assert(evidence["ymccPidValidation"]["exactProcessIdentity"]==true&&evidence["ymccPidValidation"]["workingSetBytes"]==1024ULL*1024*1024);
 assert(evidence["ymccSteamJoin"]["gameInputVerified"]==false&&evidence["ymccSteamJoin"]["continueButtonVerified"]==false);
 pass("direct binding joins the actual YMCC one-PID detector, Steam tracked PID and original OS instance, never equates linkage to gameplay/Continue");
 reset();auto game=reversed();captureWorkingSets[game.pid]=SG_MIN_WS-1;evidence=fixtureRejectedCaptureEvidence();
 assert(!SleepSteamRecovery::prepared.game.pid&&evidence["reason"]=="steam-original-target-ymcc-pid-not-admitted"&&evidence["jointBindingVerified"]==false);
 assert(evidence["ymccRejectedCandidates"][0]["status"]=="rejected"&&selected.pid==14904&&steamReads==0&&inputCalls==0);
 pass("Steam row plus own window is insufficient: reverse join applies YMCC ordinary-game working-set threshold without publishing a shared candidate");
 reset();game=reversed();captureWorkingSets[game.pid]=SG_CAPTURE_MIN_WS;captureWhitelist.push_back(L"tmnt");capture();evidence=SleepSteamRecovery::prepared.targetSelection;
 assert(SleepSteamRecovery::prepared.game.pid==game.pid&&evidence["jointBindingVerified"]==true&&evidence["sharedCandidateMatched"]==false&&evidence["ymccPidValidation"]["whitelisted"]==true);
 reset();game=reversed();captureWorkingSets[game.pid]=SG_CAPTURE_MIN_WS-1;captureWhitelist.push_back(L"tmnt");capture();assert(!SleepSteamRecovery::prepared.game.pid);
 pass("reverse join honors the same production YMCC whitelist threshold including its lower bound, not Steam presence alone");
 reset();game=reversed();captureWorkingSets[game.pid]=0;captureConfigured.push_back(L"tmnt");capture();evidence=SleepSteamRecovery::prepared.targetSelection;
 assert(SleepSteamRecovery::prepared.game.pid==game.pid&&evidence["ymccPidValidation"]["customConfigured"]==true&&evidence["jointBindingVerified"]==true);
 pass("configured-game exception is inherited from the actual YMCC one-PID implementation rather than silently replaced by Steam-only heuristics");
 for(int mode=0;mode<3;++mode){reset();game=reversed();if(mode==0)captureVmReadDeniedPids.insert(game.pid);if(mode==1)captureImageFailsPids.insert(game.pid);if(mode==2)captureMemoryFailsPids.insert(game.pid);
  assert(fixtureRejectedCaptureEvidence()["jointBindingVerified"]==false&&inputCalls==0&&scopeCalls==0);
 }
 pass("inaccessible detector process/name/working-set evidence fails the join even when Steam tracking and the separate OS identity reader succeed");
 reset();game=reversed();onOnePidMemory=[game](DWORD pid){if(pid==game.pid)++g_gameRulesEpoch;};
 const auto changedRules=fixtureRejectedCaptureEvidence();
 // The shared rule owner declines to qualify the PID before the final epoch check.
 if(changedRules["reason"]!="steam-original-target-ymcc-pid-not-admitted")std::cerr<<changedRules.dump()<<'\n';
 assert(changedRules["reason"]=="steam-original-target-ymcc-pid-not-admitted"&&changedRules["jointBindingVerified"]==false);
 assert(changedRules["eligibleCandidateCount"]==0&&changedRules["ymccRejectedCandidates"][0]["pid"]==game.pid&&g_gameRulesEpoch.load()>1);
 reset();game=reversed();onOnePidMemory=[game](DWORD pid){if(pid==game.pid)++g_gameRulesEpoch;};capture();
 assert(g_gameRulesEpoch.load()>1&&!SleepSteamRecovery::prepared.game.pid&&inputCalls==0&&scopeCalls==0);
 pass("game-rule epoch changes during the join cannot use mixed old/new YMCC recognition policy to authorize Steam repair");
 reset();game=reversed();onOnePidMemory=[game](DWORD pid){if(pid==game.pid)captureProcesses[pid].processCreated++;};
 assert(fixtureRejectedCaptureEvidence()["ymccRejectedCandidates"][0]["status"]=="identity-mismatch");
 pass("PID reuse between Steam/OS discovery and YMCC handle validation is refused despite identical executable path and PID");
 reset();game=reversed();onOnePidMemory=[game](DWORD pid){if(pid==game.pid)tick+=1001;};
 assert(fixtureRejectedCaptureEvidence()["reason"]=="steam-capture-read-budget-exceeded");
 pass("additional directed YMCC recognition stays inside the pre-sleep soft time budget and cannot authorize a late partial join");
 reset();captureWorkingSets[selected.pid]=SG_MIN_WS-1;
 assert(fixtureRejectedCaptureEvidence()["reason"]=="steam-original-target-ymcc-pid-not-admitted");
 pass("a stale permissive shared candidate does not bypass the common detector on the preferred-PID branch");
 }
 // R28: rejection diagnostics must never turn the follow-up observation
 // into admission or silently adopt a different live instance.
 {
 auto reversed=[](){auto game=selected;captureProcesses[game.pid]=game;captureWindowPids.insert(game.pid);selected.pid=0;return game;};
 const auto sample=[](){return fixtureRejectedCaptureEvidence()["ymccRejectedCandidates"][0];};
 reset();auto game=reversed();captureWorkingSets[game.pid]=SG_MIN_WS-1;const auto rejected=sample();auto observed=rejected["rejectionObservation"];
 assert(observed["reason"]=="working-set-below-current-rule-minimum"&&observed["workingSetBytes"]==SG_MIN_WS-1&&observed["minimumWorkingSetBytes"]==SG_MIN_WS);
 assert(observed["identityMatched"]==true&&observed["authoritative"]==false&&observed["admissionGranted"]==false&&!SleepSteamRecovery::prepared.game.pid);
 assert(rejected["appid"]==2399932135U&&rejected["steamTrackerStatus"]=="tracked"&&rejected["ownWindowObserved"]==true&&rejected["sharedCandidateStatus"]=="not-available");
 pass("exact tracked own-window game denied by the actual shared detector records observed threshold and preserves zero repair admission");
 reset();game=reversed();captureMemoryFailsPids.insert(game.pid);observed=sample()["rejectionObservation"];
 assert(observed["reason"]=="working-set-query-unavailable"&&observed["workingSetKnown"]==false&&observed["workingSetBytes"].is_null()&&!SleepSteamRecovery::prepared.game.pid);
 pass("unavailable working-set reads are reported separately from a measured zero or low working set");
 reset();game=reversed();captureVmReadDeniedPids.insert(game.pid);observed=sample()["rejectionObservation"];
 assert(observed["reason"]=="process-query-denied-or-unavailable"&&!SleepSteamRecovery::prepared.game.pid&&inputCalls==0&&scopeCalls==0);
 pass("Steam diagnostic reports VM_READ denial without weakening directed YMCC validation or issuing repair writes");
 reset();game=reversed();captureImageFailsPids.insert(game.pid);observed=sample()["rejectionObservation"];
 assert(observed["reason"]=="process-identity-unavailable"&&observed["workingSetBytes"].is_null());
 pass("unknown handle image cannot attribute even a readable working set to the original game");
 reset();game=reversed();captureWorkingSets[game.pid]=SG_MIN_WS-1;unsigned reads=0;
 onOnePidMemory=[&](DWORD pid){if(pid==game.pid&&++reads==2)captureWorkingSets[pid]=SG_MIN_WS;};observed=sample()["rejectionObservation"];
 assert(observed["reason"]=="no-blocker-observed-in-followup"&&observed["admissionGranted"]==false&&!SleepSteamRecovery::prepared.game.pid&&inputCalls==0&&scopeCalls==0);
 pass("a later memory sample meeting the threshold cannot erase the real detector rejection or authorize recovery");
 reset();game=reversed();captureWorkingSets[game.pid]=SG_MIN_WS-1;reads=0;
 onOnePidMemory=[&](DWORD pid){if(pid==game.pid&&++reads==2)captureProcesses[pid].processCreated++;};observed=sample()["rejectionObservation"];
 assert(observed["reason"]=="process-instance-changed-or-unavailable"&&observed["workingSetBytes"].is_null()&&!SleepSteamRecovery::prepared.game.pid);
 pass("PID reuse during rejection sampling never reports the replacement's memory as the original game");
 reset();game=reversed();captureWhitelist.push_back(L"tmnt");captureWorkingSets[game.pid]=SG_CAPTURE_MIN_WS-1;observed=sample()["rejectionObservation"];
 assert(observed["whitelisted"]==true&&observed["minimumWorkingSetBytes"]==SG_CAPTURE_MIN_WS&&observed["reason"]=="working-set-below-current-rule-minimum");
 pass("rejection observation derives the whitelist working-set threshold from unchanged shared constants");
 reset();captureWorkingSets[selected.pid]=SG_MIN_WS-1;
 const auto preferredEvidence=fixtureRejectedCaptureEvidence()["ymccPidValidation"];
 assert(preferredEvidence["sharedCandidateIdentityMatched"]==true&&preferredEvidence["sharedCandidateStatus"]=="same-instance"&&preferredEvidence["rejectionObservation"]["admissionGranted"]==false);
 pass("preferred-PID rejection preserves shared-candidate agreement separately from successful joint admission");
 }
 // R29: early stability must not hide a later loss inside the existing
 // sixty-second wake budget. These exercise the production owner and guards.
 {
 auto stableToThirty=[](){
   reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();
   for(tick=3000;tick<=30000;tick+=1500){sleepRecoveryAutoTick();if(!jobs.empty())job();}
   tick=30000;assert(g_sleepRecoveryAutoPending&&inputCalls==0&&scopeCalls==0);
 };
 auto sampleAt=[](ULONGLONG at){tick=at;sleepRecoveryAutoTick();assert(jobs.size()==1);job();};
 stableToThirty();complete(false);auto healthy=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(healthy["phase"]=="recorded"&&healthy["settling"]["lastElapsedMs"]>=58500&&healthy["settling"]["lastElapsedMs"]<60000&&inputCalls==0&&scopeCalls==0);
 running=false;tick=61000;sleepRecoveryAutoTick();assert(jobs.empty()&&inputCalls==0&&scopeCalls==0);
 pass("early healthy context is observed until the last poll interval before sixty seconds, with no writes when intact or new authority after the deadline");
 reset();running=true;inputContextAvailable=true;steamFocusedApp=2399932135U;begin();job();
 for(ULONGLONG at=3000;at<=25500;at+=1500)sampleAt(at);
 assert(SleepRecoveryAuto::state.settling.ready);
 owner={selected.pid,selected.processCreated,true};sampleAt(27000);
 assert(SleepRecoveryAuto::get()["phase"]=="game-wait"&&inputCalls==0&&scopeCalls==0);
 assert(!SleepRecoveryAuto::state.settling.ready&&SleepRecoveryAuto::state.settling.stableSince==27000);
 owner={};sampleAt(28500);
 assert(SleepRecoveryAuto::state.settling.ready&&SleepRecoveryAuto::state.settling.stableSince==28500&&inputCalls==0&&scopeCalls==0);
 complete(false);
 pass("an observed original-game sleep lease breaks stable input context until a fresh post-release sample");
 stableToThirty();steamFocusedApp=413080;sampleAt(35000);
 assert(inputCalls==1&&scopeCalls==0&&SleepSteamRecovery::captured.game.pid==12932&&g_sleepRecoveryAutoPending);
 complete(false);auto focusLoss=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(focusLoss["phase"]=="recorded"&&focusLoss["settling"]["lastElapsedMs"]>=58500&&inputCalls==1&&focusLoss["after"]["game"]["pid"]==12932);
 pass("Steam input focus drifting at thirty-five seconds still receives the existing one original-PID recovery instead of being ignored after early settlement");
 for(bool loseList:{false,true}){
   stableToThirty();
   if(loseList)running=false;else steamFocusedApp=413080;
   sampleAt(52500);
   assert(inputCalls==(loseList?0:1)&&scopeCalls==(loseList?1:0));
   assert(SleepRecoveryAuto::state.settling.ready&&SleepRecoveryAuto::state.settling.stableSince==52500);
   complete(false);
   const auto lateRepair=json::parse(readFile(SleepRecoveryAuto::reportPath()));
   assert(lateRepair["phase"]=="blocked"&&lateRepair["reason"]=="steam-wake-stability-not-confirmed");
 }
 pass("late Steam focus or running-list repair starts a fresh stability window even when postflight immediately looks healthy");
 stableToThirty();running=false;sampleAt(48000);assert(scopeCalls==1&&g_sleepRecoveryAutoPending);
 complete(false);auto listLoss=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(listLoss["phase"]=="recorded"&&listLoss["associationHistory"]["firstLossAfterCurrentElapsedMs"]==48000&&listLoss["after"]["game"]["pid"]==12932&&scopeCalls==1);
 pass("a genuine running-list loss at forty-eight seconds is logged and reconciled to the same game before the unchanged deadline");
 stableToThirty();controllersObserved=false;sampleAt(35000);complete(false);auto controllerLoss=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(controllerLoss["phase"]=="blocked"&&controllerLoss["reason"]=="steam-controller-reconnect-not-observed"&&scopeCalls==0&&!controllerLoss["healthVerified"].get<bool>());
 pass("controller absence appearing after thirty seconds prevents a stale stable receipt from being reported as current");
 stableToThirty();selected.processCreated++;sampleAt(35000);
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="blocked"&&inputCalls==0&&scopeCalls==0);
 pass("late PID reuse is refused even after an initially stable original-instance observation");
 stableToThirty();steamCreated++;sampleAt(35000);
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="blocked"&&sessionDiscoveryCalls==0&&inputCalls==0&&scopeCalls==0);
 pass("a new Steam birth after early stability cannot be adopted or rebound during the extended observation");
 stableToThirty();tick=45000;SleepRecoveryAuto::set({{"enabled",false}});sleepRecoveryAutoTick();
 assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0&&scopeCalls==0);
 pass("user disabling the single setting at forty-five seconds cancels the late observation without actions");
 stableToThirty();generation=8;g_powerLifecycle=PowerLifecycle::Suspending;tick=40000;sleepRecoveryAutoTick();
 assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0&&scopeCalls==0);
 pass("a new sleep generation supersedes the late observation and never repairs the preceding wake");
 }
 // R25 real-time kernel freshness: the 21:38 Wukong cycle admitted a
 // 20:29:56 exit at20:45. Its borrowed proof cannot spend this wake's budget.
 {
 auto prepare=[](){modernStandby=true;SleepRecoveryAuto::set({{"enabled",true}});g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoPrepareSuspend();g_powerLifecycle=PowerLifecycle::Suspending;};
 reset();running=true;inputContextAvailable=true;prepare();tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(7);
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.seenGeneration==0);
 tick=16*60*1000;generation=8;sleepRecoveryAutoCaptureSuspend(8);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoArm(8);
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.seenGeneration==0&&SleepRecoveryAuto::get()["phase"]=="wake-proof-wait"&&inputCalls==0);
 assert(SleepRecoveryAuto::state.wakeAdmission["proofFresh"]==false&&SleepRecoveryAuto::state.wakeAdmission["proofMaximumAgeMs"]==60000);
 tick+=1000;sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(8);assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.armed==tick);
 tick+=1500;sleepRecoveryAutoTick();job();assert(inputCalls==1);complete(false);
 pass("16-minute-old exit cannot follow prepared boundary into another capture or consume seen-generation; actual fresh final wake starts the real budget once");
 reset();running=true;inputContextAvailable=true;prepare();tick=1000;auto stale=sgNowFileTime();tick=62000;
 sleepRecoveryAutoRecordKernelWake(7,507,1,-1,stale);assert(SleepRecoveryAuto::kernelWake.eventFileTime==0&&!g_sleepRecoveryAutoPending);
 pass("already-stale kernel log delivery cannot create a raw wake candidate, irrespective of collection-time freshness");
 reset();running=true;inputContextAvailable=true;prepare();tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());
 tick=1200;sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime());generation=8;sleepRecoveryAutoCaptureSuspend(8);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoArm(8);
 assert(!g_sleepRecoveryAutoPending&&inputCalls==0&&SleepRecoveryAuto::state.wakeAdmission["proofFresh"]==false);
 tick=1500;sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(8);assert(g_sleepRecoveryAutoPending);
 pass("a newer actual Kernel506 entry invalidates an earlier button-exit candidate even inside60s and under legitimate prepared-generation transfer");
 reset();running=true;inputContextAvailable=true;prepare();generation=8;tick=1200;sleepRecoveryAutoCaptureSuspend(8);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;
 tick=1500;sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(8);assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.seenGeneration==8);
 const auto firstArmed=SleepRecoveryAuto::state.armed,firstStage=SleepRecoveryAuto::state.stageSince;
 tick=1700;sleepRecoveryAutoRecordKernelWake(8,506,1,-1,sgNowFileTime());sleepRecoveryAutoTick();
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.seenGeneration==8&&SleepRecoveryAuto::get()["phase"]=="wake-proof-wait"&&inputCalls==0&&scopeCalls==0);
 tick=2000;sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(8);
 assert(!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0&&scopeCalls==0);
 sleepRecoveryAutoInteractiveResume(8,7,tick);assert(!g_sleepRecoveryAutoPending);
 sleepRecoveryAutoPowerReady(8);
 assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.armed==firstArmed&&SleepRecoveryAuto::state.stageSince==firstStage);
 tick=3500;sleepRecoveryAutoTick();job();assert(inputCalls==1);complete(false);
 pass("late entry parks an unused cycle; only the joined later wake can resume it within the original clocks");
 for(int mode=0;mode<3;++mode)fixtureQueuedWakeContinuation(mode,[](bool ok,const char* why){if(!ok)throw std::runtime_error(why);});
 pass("a newer entry retires a queued first inspection; only the new joined wake can use the original budget, even if the old job starts late");
 reset();running=true;inputContextAvailable=true;prepare();generation=8;tick=1200;sleepRecoveryAutoCaptureSuspend(8);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;
 tick=1500;sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(8);tick=3000;sleepRecoveryAutoTick();job();assert(inputCalls==1);
 tick=3100;sleepRecoveryAutoRecordKernelWake(8,506,1,-1,sgNowFileTime());sleepRecoveryAutoTick();
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["reason"]=="steam-new-entry-after-action-no-replay"&&SleepRecoveryAuto::state.seenGeneration==8);
 tick=4000;sleepRecoveryAutoRecordKernelWake(8,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(8);assert(!g_sleepRecoveryAutoPending&&inputCalls==1&&scopeCalls==0);
 pass("new entry after any completed RETURN never refunds seen-generation or replays an action under uncertain shared-generation ownership");
 reset();running=true;inputContextAvailable=true;prepare();tick=2000;const auto finalEvent=sgNowFileTime();sleepRecoveryAutoRecordKernelWake(7,507,1,-1,finalEvent);
 sleepRecoveryAutoRecordKernelWake(7,506,1,-1,finalEvent-1000000);generation=8;sleepRecoveryAutoCaptureSuspend(8);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Ready;sleepRecoveryAutoArm(8);
 assert(g_sleepRecoveryAutoPending&&SleepRecoveryAuto::state.wakeAdmission["proofFresh"]==true);
 pass("late collection of an older Kernel506 cannot invalidate a genuinely later final wake: real event timestamp, not receipt order, is authoritative");
 reset();running=true;inputContextAvailable=true;prepare();tick=1000;sleepRecoveryAutoRecordKernelWake(7,506,1,-1,0);sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime()+10000);
 assert(SleepRecoveryAuto::kernelSleepEntry.eventFileTime==0&&SleepRecoveryAuto::state.seenGeneration==0&&!g_sleepRecoveryAutoPending);
 sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime());auto entry=SleepRecoveryAuto::kernelSleepEntry.eventFileTime;
 sleepRecoveryAutoRecordKernelWake(7,506,1,-1,entry-10000);assert(SleepRecoveryAuto::kernelSleepEntry.eventFileTime==entry&&jobs.empty()&&inputCalls==0);
 pass("missing/future/older duplicate entry observations cannot arm repair, move the final-wake budget or overwrite latest true entry");
 }


 // R26 ROG field shape: correctly joined target, final Kernel507 proof,
 // shared lifecycle stuck Resuming, zero automatic dispatches in R25.
 {
 const auto rog=json::parse(readFile(argv[7]));unsigned joins=0,blocked=0;
 for(const auto& fact:rog["facts"]){if(fact["event"]=="sleep-steam-original-captured"){
   const auto& join=fact["details"]["targetSelection"];assert(join["jointBindingVerified"]==true&&join["sharedCandidateMatched"]==true);++joins;
  }else if(fact["event"]=="sleep-recovery-automatic-result"){assert(fact["details"]["reason"]=="steam-power-not-ready");++blocked;}}
 assert(joins==3&&blocked==2&&rog["automaticAttempts"]["inputDispatches"]==0&&rog["automaticAttempts"]["list"]==0);
 assert(rog["powerObservations"].back()["powerLifecycle"]=="resuming"&&rog["fieldInputVerified"]==false);
 pass("actual ROG R25 field evidence proves joint-PID capture but two zero-dispatch shared-Ready timeouts, not an executed Steam repair failure");
 reset();modernStandby=true;running=true;inputContextAvailable=true;foregroundPid=steamPid;
 SleepRecoveryAuto::set({{"enabled",true}});g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);while(!jobs.empty())job();
 tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());g_powerLifecycle=PowerLifecycle::Resuming;sleepRecoveryAutoArm(7);
 tick=2500;sleepRecoveryAutoTick();assert(jobs.size()==1);job();assert(inputCalls==1&&scopeCalls==0&&g_powerLifecycle==PowerLifecycle::Resuming);
 complete(false);assert(SleepRecoveryAuto::get()["phase"]=="recorded"&&inputCalls==1&&g_powerLifecycle==PowerLifecycle::Resuming);
 pass("bound final Kernel wake authorizes Steam-only original-game repair while shared lifecycle remains Resuming, with no shared power write or action replay");
 reset();modernStandby=true;running=false;inputContextAvailable=true;foregroundPid=steamPid;
 SleepRecoveryAuto::set({{"enabled",true}});g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);while(!jobs.empty())job();
 tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());g_powerLifecycle=PowerLifecycle::Resuming;sleepRecoveryAutoArm(7);
 tick=2500;sleepRecoveryAutoTick();assert(jobs.size()==1);job();assert(scopeCalls==1&&inputCalls==1&&g_powerLifecycle==PowerLifecycle::Resuming);
 complete(false);auto rescopeDuringResume=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(rescopeDuringResume["attempts"]["list"]==1&&rescopeDuringResume["attempts"]["input"]==1&&rescopeDuringResume["wakeReadiness"]["sharedReady"]==false);
 assert(!rescopeDuringResume["healthVerified"].get<bool>()&&!rescopeDuringResume["postReturnObservation"]["continueButtonVerified"].get<bool>());
 assert(rescopeDuringResume["after"]["continueRecovery"]["candidate"]==true&&rescopeDuringResume["after"]["continueRecovery"]["status"]=="runtime-running-unverified");
 pass("non-Steam missing running-list membership can invoke Valve native rescope and one original-input return while shared lifecycle is Resuming, without claiming Continue");
 }

 // R26 negative/TOCTOU guards: alternative readiness is NOT a blanket
 // permission to act during Resuming or ignore original game/client/UI state.
 {
 auto prepare=[](){modernStandby=true;running=true;inputContextAvailable=true;foregroundPid=steamPid;
  SleepRecoveryAuto::set({{"enabled",true}});g_powerLifecycle=PowerLifecycle::Suspending;sleepRecoveryAutoCaptureSuspend(7);while(!jobs.empty())job();};
 auto admit=[](int id=507){tick=1000;sleepRecoveryAutoRecordKernelWake(7,id,1,id==107?5:-1,sgNowFileTime());g_powerLifecycle=PowerLifecycle::Resuming;sleepRecoveryAutoArm(7);};
 auto start=[](){tick+=1500;sleepRecoveryAutoTick();assert(jobs.size()==1);job();};
 reset();prepare();admit();assert(sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));start();complete(false);
 auto saved=json::parse(readFile(SleepRecoveryAuto::reportPath()));
 assert(saved["implementation"]=="steam-wake-round50-native-record-diagnostic"&&saved["wakeReadiness"]["basis"]=="bound-final-kernel-wake-during-resuming");
 assert(std::any_of(facts.begin(),facts.end(),[&](const auto& f){return f.first=="sleep-recovery-automatic-armed"&&
     f.second.value("generation",0ULL)==7&&f.second.value("configEpoch",json())==saved["configEpoch"];}));
 assert(saved["wakeReadiness"]["sharedReady"]==false&&saved["wakeReadiness"]["sharedStateModified"]==false&&saved["wakeReadiness"]["inputDeviceGateUsed"]==false);
 assert(std::any_of(facts.begin(),facts.end(),[](const auto& f){return f.first=="sleep-recovery-automatic-result"&&f.second.contains("wakeReadiness")&&f.second.contains("attempts");}));
 {
  const auto terminal=std::find_if(facts.rbegin(),facts.rend(),[](const auto& f){return f.first=="sleep-recovery-automatic-result";});
  assert(terminal!=facts.rend()&&terminal->second.at("controllerObservationsV1")==SleepRecoveryAuto::controllerObservationCounts(saved));
  json row={{"controllerListValid",true},{"inputControllers",json::array()},{"foreground",{{"role","yeman-ui"}}}};
  json sequence=json::array({row});
  row["foreground"]["role"]="original-game";sequence.push_back(row);
  row["controllerListValid"]=false;sequence.push_back(row);
  row["controllerListValid"]=true;row["inputControllers"].push_back({{"id","private"}});sequence.push_back(row);
  sequence.push_back(nullptr);
  const auto result=SleepRecoveryAuto::controllerObservationCounts({{"observations",sequence}});
  assert(result.at("empty")==2&&result.at("unknown")==2&&result.at("nonempty")==1&&
         result.at("emptyWhileYmccForeground")==1&&result.at("emptyWhileGameForeground")==1&&
         result.dump().find("private")==std::string::npos);
 }
 assert(saved["after"]["game"]["pid"]==selected.pid&&saved["after"]["originalGameRecovery"]["jointBindingVerified"]==true&&saved["after"]["originalGameRecovery"]["gameInputVerified"]==false);
 assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load())&&g_powerLifecycle==PowerLifecycle::Resuming);
 SleepRecoveryAuto::exportCurrentSnapshot();auto exported=json::parse(readFile(SG_DIR+L"\\wake-recovery-current.json"));
 assert(exported["wakeReadiness"]["basis"]==saved["wakeReadiness"]["basis"]&&exported["attempts"]["input"]==1);
 const auto finishEvidenceSnapshot=fixtureRunFinishEvidenceSnapshotCases();assert(finishEvidenceSnapshot["tests"]==17&&finishEvidenceSnapshot["checks"]==162&&finishEvidenceSnapshot["failed"]==0);
 pass("automatic result/current export retain true shared-Resuming/Steam-only wake basis and joint PID evidence without claiming device admission or gameplay success");
 reset();prepare();tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());g_powerLifecycle=PowerLifecycle::Resuming;
 assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load())&&!g_sleepRecoveryAutoPending&&jobs.empty());
 sleepRecoveryAutoArm(7);assert(sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));
 pass("raw Kernel witness cannot authorize Resuming operation without explicit correlated arm and its native UI-wake request");
 for(int reason:{7,8,28,16777220}){reset();prepare();tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,reason,-1,sgNowFileTime());g_powerLifecycle=PowerLifecycle::Resuming;sleepRecoveryAutoArm(7);
  tick=2500;sleepRecoveryAutoTick();assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load())&&!g_sleepRecoveryAutoPending&&jobs.empty()&&inputCalls==0);}
 pass("non-user/device/entry-failure exits never gain Steam Resuming readiness from generic PBT or unqualified Kernel exit");
 for(auto phase:{PowerLifecycle::Suspending,PowerLifecycle::Suspended}){reset();prepare();admit();g_powerLifecycle=phase;
  assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));tick=2500;sleepRecoveryAutoTick();assert(jobs.empty()&&inputCalls==0&&scopeCalls==0);}
 pass("valid final proof cannot bypass an actually Suspending/Suspended shared lifecycle");
 reset();prepare();admit();retry=true;assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));tick=2500;sleepRecoveryAutoTick();assert(jobs.empty()&&!g_sleepRecoveryAutoPending&&inputCalls==0);
 pass("active sleep retry revokes the Steam-only alternative without canceling or changing the shared retry transaction");
 for(int mode=0;mode<6;++mode){reset();prepare();admit();
  if(mode==0)++g_sleepRecoveryAutoConfigEpoch;
  if(mode==1)fixtureKernelWake(7,507,1,-1,++fileTimeBase+tick*10000);
  if(mode==2)ymcc::sleeppower::nativeWakeFacts.resetLocked();
  if(mode==3){std::lock_guard lock(ymcc::sleeppower::nativeWakeFacts.mutex);ymcc::sleeppower::nativeWakeFacts.requestedLocked(8,7);}
  if(mode==4)SleepRecoveryAuto::state.wakeAdmission["boundaryFileTime"]=std::to_string(SleepSteamRecovery::captured.powerBoundaryFileTime+1);
  if(mode==5)fixtureKernelWake(7,506,1,-1,++fileTimeBase+tick*10000);
  assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));tick=2500;sleepRecoveryAutoTick();assert(jobs.empty()&&inputCalls==0);
 }
 pass("exported admission booleans alone cannot substitute for the native witness: epoch/event/request/boundary/kind mismatch refuses Resuming operation");
 reset();prepare();admit();SleepRecoveryAuto::state.wakeAdmission["source"]="pbt-resume-suspend-s3";
 assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));tick=2500;sleepRecoveryAutoTick();assert(jobs.empty()&&inputCalls==0);
 reset();prepare();admit();SleepRecoveryAuto::state.wakeAdmission["boundaryFileTime"]="0";assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));
 pass("S3/PBT-only or missing boundary credentials do not borrow the stronger final-Kernel Resuming route");
 reset();prepare();admit();SleepRecoveryAuto::state.wakeAdmission["eventFileTime"]=SleepRecoveryAuto::state.wakeAdmission["boundaryFileTime"];
 assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));
 reset();prepare();admit();fileTimeBase+=61000ULL*10000;assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));
 reset();prepare();admit();tick=61000;assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));
 reset();prepare();admit();tick=999;assert(!sleepSteamWakeOperationAllows(7,g_sleepRecoveryAutoConfigEpoch.load()));
 pass("pre-boundary/equal/stale native clock proof or exhausted/rollback monotonic budget cannot authorize a Resuming action");
 reset();prepare();admit();tick=2500;sleepRecoveryAutoTick();assert(jobs.size()==1);generation=8;job();assert(inputCalls==0&&scopeCalls==0);
 reset();prepare();admit();tick=2500;sleepRecoveryAutoTick();SleepRecoveryAuto::set({{"enabled",false}});job();assert(inputCalls==0&&scopeCalls==0);
 pass("new power generation or user disable cancels a queued Resuming Steam worker before any mutation");
 reset();prepare();admit();tick=2500;sleepRecoveryAutoTick();auto reads=steamReads;
 tick=2600;sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime());job();assert(steamReads==reads&&inputCalls==0);
 sleepRecoveryAutoTick();assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["phase"]=="wake-proof-wait");
 pass("new native entry invalidates a queued Resuming worker before its first CDP read and retains the original zero-action deadline");
 reset();prepare();admit();onSteamCall=[](const std::string& op){if(op=="sleep.input-resume"){++tick;sleepRecoveryAutoRecordKernelWake(7,506,1,-1,sgNowFileTime());}};
 start();assert(inputCalls==0&&SleepRecoveryAuto::state.inputAttempted);sleepRecoveryAutoTick();
 assert(!g_sleepRecoveryAutoPending&&SleepRecoveryAuto::get()["reason"]=="steam-new-entry-after-action-no-replay"&&SleepRecoveryAuto::state.seenGeneration==7);
 pass("new entry between original-game inspection and RETURN native preflight prevents the mutation and never refunds an already-reserved action");
 reset();prepare();admit();owner={selected.pid,selected.processCreated,true};start();
 assert(inputCalls==0&&scopeCalls==0&&SleepRecoveryAuto::get()["phase"]=="game-wait");
 tick+=1500;sleepRecoveryAutoTick();assert(jobs.empty()&&owner.markerOwned);
 owner={};gamePaused=false;tick+=1500;sleepRecoveryAutoTick();assert(jobs.size()==1);job();assert(inputCalls==1&&g_powerLifecycle==PowerLifecycle::Resuming);
 pass("bound final wake does not release the exact original game's sleep lease; Steam waits until its existing owner genuinely releases it");
 reset();prepare();admit();gamePaused=true;start();assert(inputCalls==0&&scopeCalls==0);
 pass("manual pause ownership stays protected even with positive alternative Steam wake readiness");
 reset();prepare();admit();inputInteractiveIdle=false;start();assert(inputCalls==0&&scopeCalls==0&&g_sleepRecoveryAutoPending);
 inputInteractiveIdle=true;tick+=1500;sleepRecoveryAutoTick();assert(jobs.size()==1);job();assert(inputCalls==1);
 pass("interactive Steam UI protection remains before the first Resuming RETURN and closing the menu permits only one normal original-instance action");
 reset();prepare();admit();onSteamCall=[](const std::string& op){if(op=="sleep.inspect")++steamAccount;};start();assert(inputCalls==0&&scopeCalls==0);
 assert(SleepRecoveryAuto::get()["phase"]=="blocked"&&SleepRecoveryAuto::get()["reason"]=="steam-original-session-changed"&&inputCalls==0&&scopeCalls==0);
 reset();prepare();admit();steamReadFailure="steam-account-changed";start();assert(inputCalls==0&&scopeCalls==0&&SleepRecoveryAuto::get()["reason"]=="steam-live-account-changed");
 pass("Steam account/session change remains a hard rejection in the Resuming path, including the ROG pre-sleep account-changed symptom");
 reset();prepare();admit();onSteamCall=[](const std::string& op){if(op=="sleep.input-resume")g_powerLifecycle=PowerLifecycle::Suspending;};start();assert(inputCalls==0&&scopeCalls==0);
 pass("actual new shared suspend racing the native RETURN preflight revokes the alternative immediately");
 reset();prepare();admit();onReturn=[](){g_powerLifecycle=PowerLifecycle::Suspended;};start();assert(inputCalls==1);
 sleepRecoveryAutoTick();assert(!g_sleepRecoveryAutoPending&&inputCalls==1&&scopeCalls==0);
 pass("new suspend immediately after a RETURN prevents confirmation and keeps the single-action reservation, never replaying on uncertainty");
 reset();prepare();admit(107);start();assert(inputCalls==1&&SleepRecoveryAuto::state.wakeAdmission["source"]=="kernel-power-107-target-5"&&g_powerLifecycle==PowerLifecycle::Resuming);
 pass("exact hibernate Kernel107/Target5 receipt supports the same bounded Resuming operation without a fictitious S0 Kernel507");
 reset();modernStandby=true;running=true;inputContextAvailable=true;foregroundPid=steamPid;SleepRecoveryAuto::set({{"enabled",true}});
 sleepRecoveryAutoPrepareSuspend();g_powerLifecycle=PowerLifecycle::Suspending;tick=1000;sleepRecoveryAutoRecordKernelWake(7,507,1,-1,sgNowFileTime());sleepRecoveryAutoArm(7);
 generation=8;tick=2000;sleepRecoveryAutoCaptureSuspend(8);while(!jobs.empty())job();g_powerLifecycle=PowerLifecycle::Resuming;
 assert(SleepRecoveryAuto::state.wakeAdmission["proofFollowedPreparedBoundary"]==true&&sleepSteamWakeOperationAllows(8,g_sleepRecoveryAutoConfigEpoch.load()));
 tick=3500;sleepRecoveryAutoTick();assert(jobs.size()==1);job();assert(inputCalls==1&&lastInputRequest["originalTarget"]["pid"]==selected.pid);
 pass("only the existing exact prepared-boundary gen+1 transfer can carry the original native proof into the Resuming route");
 reset();prepare();admit();tick=2500;sleepRecoveryAutoTick();tick=61001;job();sleepRecoveryAutoTick();assert(inputCalls==0&&scopeCalls==0&&!g_sleepRecoveryAutoPending);
 pass("queued worker delayed beyond the unchanged sixty-second final-wake observation budget performs no late CDP mutation");
 }

 fixtureRunSharedAccountCases();

 {
  reset();std::ifstream pf{fspath::path(argv[2]).parent_path()/"sleep_steam_msi_tmnt_r31_primary_split_080143.json"};json field;pf>>field;
  selected.pid=field["sharedPreferredPid"].get<DWORD>();selected.path=U2W(field["path"].get<std::string>());selected.processCreated=std::stoull(field["sharedPreferredCreated"].get<std::string>());
  fileTimeBase=std::stoull(field["captureBoundary"].get<std::string>());
  auto sibling=selected;sibling.pid=field["nativePrimaryPid"].get<DWORD>();sibling.processCreated+=field["simulatedNewBirthOffset100ns"].get<ULONGLONG>();
  captureProcesses[selected.pid]=selected;captureProcesses[sibling.pid]=sibling;captureWindowPids.insert(sibling.pid);
  assert(sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt",field["gameprocessLog"].get<std::string>()));
  assert(sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",field["consoleLog"].get<std::string>()));
  const SleepSteamRecovery::Game preferred{selected.pid,selected.processCreated,selected.path};
  const auto choice=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,preferred);
  if(__NATIVE_PRIMARY_BASELINE__){assert(choice.game.pid==preferred.pid);pass("baseline reproduces stale tracked/shared PID surviving a newer native primary process update");}
  else{assert(choice.game.pid==sibling.pid&&choice.game.created==sibling.processCreated&&choice.evidence["jointBindingVerified"]==true&&choice.evidence["sharedCandidateMatched"]==false);pass("field-shaped primary split selects exact new native primary only after OS and YMCC admission, preserving shared disagreement");}
 }

 {
  std::ifstream pf{fspath::path(argv[2]).parent_path()/"sleep_steam_msi_tmnt_r31_primary_split_080143.json"};json field;pf>>field;
  auto setupField=[&]{
   reset();selected.pid=field["sharedPreferredPid"].get<DWORD>();selected.path=U2W(field["path"].get<std::string>());selected.processCreated=std::stoull(field["sharedPreferredCreated"].get<std::string>());
   fileTimeBase=std::stoull(field["captureBoundary"].get<std::string>());auto sibling=selected;sibling.pid=field["nativePrimaryPid"].get<DWORD>();sibling.processCreated+=field["simulatedNewBirthOffset100ns"].get<ULONGLONG>();
   captureProcesses[selected.pid]=selected;captureProcesses[sibling.pid]=sibling;captureWindowPids.insert(sibling.pid);
   assert(sgWriteFileAtomic(steamRoot+L"\\logs\\gameprocess_log.txt",field["gameprocessLog"].get<std::string>()));assert(sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",field["consoleLog"].get<std::string>()));return sibling;
  };
  for(int mode=0;mode<7;++mode){auto sibling=setupField();
   if(mode==0)captureProcesses[sibling.pid].processCreated=fileTimeBase+1;
   if(mode==1)captureForeignSessionPids.insert(sibling.pid);
   if(mode==2)captureProcesses[sibling.pid].path=L"E:\\Different.exe";
   if(mode==3)captureWorkingSets[sibling.pid]=SG_MIN_WS-1;
   if(mode==4)captureVmReadDeniedPids.insert(sibling.pid);
   if(mode==5)captureIdentityUnavailablePids.insert(sibling.pid);
   if(mode==6)captureWindowPids.erase(sibling.pid);
   auto choice=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{selected.pid,selected.processCreated,selected.path});
   assert(!choice.game.pid&&!choice.evidence["jointBindingVerified"].get<bool>()&&selected.pid==11168&&inputCalls==0&&scopeCalls==0);
  }
  pass("native primary never bypasses post-boundary birth, Windows session, OS path, working set, process rights, unavailable identity or own-window checks");
  auto sibling=setupField();selected=captureProcesses[sibling.pid];
  auto agrees=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{selected.pid,selected.processCreated,selected.path});
  assert(agrees.game.pid==sibling.pid&&agrees.evidence["sharedCandidateMatched"]==true&&agrees.evidence["nativePrimary"]["status"]=="matched");
  pass("shared/native primary agreement is separately logged from the field-shaped old shared PID divergence");
  sibling=setupField();onOnePidMemory=[&](DWORD pid){if(pid==sibling.pid)sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt","["+SleepSteamRecovery::localSecond(fileTimeBase)+"] Game process updated : AppID 2399932135 \"race\", ProcID 11168, IP 0.0.0.0:0\n");};
  auto raced=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{selected.pid,selected.processCreated,selected.path});
  assert(!raced.game.pid&&raced.evidence["reason"]=="steam-capture-binding-changed");
  pass("primary update during one-PID validation invalidates final pre-sleep capture instead of publishing an outdated target");
  sibling=setupField();onOnePidMemory=[](DWORD){tick+=1001;};
  auto budget=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{selected.pid,selected.processCreated,selected.path});
  assert(!budget.game.pid&&budget.evidence["reason"]=="steam-capture-read-budget-exceeded"&&budget.evidence["captureReadBudget"]["maximumMs"]==(__CAPTURE_BUDGET_BASELINE__?150:1000)&&budget.evidence["captureReadBudget"]["elapsedMs"].get<unsigned>()>=1001);
  pass("capture budget remains bounded, reports elapsed time and refuses incomplete work beyond its configured maximum");
 }
 {
  const std::string t="[2026-10-11 10:34:57] ";
  auto added=t+"Game process added : AppID 2399932135 \"fixture\", ProcID 12932, IP 0.0.0.0:0";
  auto primary=nativePrimaryProcessInventory({added+"\r"},"2026-10-11 10:30:00","2026-10-11 10:40:00");assert(primary.complete&&primary.rows.at(2399932135U).local);
  pass("Windows CRLF native diagnostic preserves local primary evidence");
  for(auto bad:{t+"Game process updated : AppID 2399932135 \"x\", ProcID 0, IP 0.0.0.0:0",t+"Game process updated : AppID 2399932135 \"x\", ProcID 4294967296, IP 0.0.0.0:0",t+"Game process updated : AppID 2399932135 \"x\", ProcID 100",std::string("bad-time Game process updated : AppID 2399932135 \"x\", ProcID 100, IP 0.0.0.0:0")})assert(!nativePrimaryProcessInventory({bad},"2026-10-11 10:30:00","2026-10-11 10:40:00").complete);
  assert(!nativePrimaryProcessInventory({std::string(nativePrimaryMaximumBytes+1,'x')},"2026-10-11 10:30:00","2026-10-11 10:40:00").complete);
  assert(!nativePrimaryProcessInventoryText(std::string(nativePrimaryMaximumBytes+1,'x'),"2026-10-11 10:30:00","2026-10-11 10:40:00").complete);
  pass("malformed primary diagnostics, invalid PID and byte-budget overflow fail closed");
  auto dense=std::vector<std::string>(24696,"noise");dense.push_back(added);
  auto late=nativePrimaryProcessInventory(dense,"2026-10-11 10:30:00","2026-10-11 10:40:00");
  assert(late.complete&&late.rows.at(2399932135U).pid==12932&&late.rows.at(2399932135U).line==24697);
  pass("primary beyond 20000 unrelated lines is read with its original line number");
  dense.push_back(t+"Game process removed: AppID 2399932135 \"fixture\", ProcID 12932 ");
  late=nativePrimaryProcessInventory(dense,"2026-10-11 10:30:00","2026-10-11 10:40:00");assert(late.complete&&late.rows.at(2399932135U).removed);
  dense.back()=t+"Game process updated : AppID 2399932135 \"fixture\", ProcID 20000, IP 0.0.0.0:0";
  late=nativePrimaryProcessInventory(dense,"2026-10-11 10:30:00","2026-10-11 10:40:00");assert(late.complete&&late.rows.at(2399932135U).pid==20000);
  dense.back()="bad-time Game process updated : AppID 2399932135 \"fixture\", ProcID 12932, IP 0.0.0.0:0";
  assert(!nativePrimaryProcessInventory(dense,"2026-10-11 10:30:00","2026-10-11 10:40:00").complete);
  pass("late removal, replacement and malformed evidence cannot be skipped after a valid primary");
  for(unsigned noise:{0U,7U,8U,9U,256U}){
    const auto prefix=std::string(noise,'G')+"\r\n";
    const auto found=nativePrimaryProcessInventoryText(prefix+added+"\n"+prefix+"Game proces","2026-10-11 10:30:00","2026-10-11 10:40:00");
    assert(found.complete&&found.rows.at(2399932135U).line==2&&found.rows.at(2399932135U).pid==12932);
    const auto bad=nativePrimaryProcessInventoryText(prefix+added+"\n"+std::string(noise,'G')+"bad "+added,"2026-10-11 10:30:00","2026-10-11 10:40:00");
    assert(!bad.complete&&bad.reason=="steam-native-primary-diagnostic-malformed");
  }
  pass("console marker scan preserves physical lines and malformed records after noisy prefixes");
  const auto exactCap=std::string(nativePrimaryMaximumBytes-added.size()-1,'x')+"\n"+added;
  auto atCap=nativePrimaryProcessInventoryText(exactCap,"2026-10-11 10:30:00","2026-10-11 10:40:00");
  assert(atCap.complete&&atCap.rows.at(2399932135U).pid==12932);
  assert(!nativePrimaryProcessInventoryText(exactCap+"x","2026-10-11 10:30:00","2026-10-11 10:40:00").complete);
  pass("full 2MiB snapshot is accepted and one extra byte fails closed");
  reset();sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",std::string(24696,'\n')+"["+SleepSteamRecovery::localSecond(fileTimeBase)+"] Game process added : AppID 2399932135 \"fixture\", ProcID "+std::to_string(selected.pid)+", IP 0.0.0.0:0\r\n");
  auto fullRead=SleepSteamRecovery::readNativePrimary(SleepSteamRecovery::session(),fileTimeBase);
  assert(fullRead.inventory.complete&&fullRead.inventory.rows.at(2399932135U).pid==selected.pid&&fullRead.inventory.rows.at(2399932135U).line==24697);
  auto fullChoice=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{selected.pid,selected.processCreated,selected.path});
  assert(fullChoice.game.pid==selected.pid&&fullChoice.evidence["nativePrimary"]["status"]=="matched");
  pass("production read wrapper and exact pre-sleep join inspect a bounded log past the former row limit");
  assert(nativePrimaryProcessInventory({added},"2026-10-11 10:35:00","2026-10-11 10:40:00").rows.empty());
  assert(nativePrimaryProcessInventory({added},"2026-10-11 10:30:00","2026-10-11 10:34:56").rows.empty());
  pass("primary diagnostic outside verified Steam birth or snapshot boundary cannot bind the original");
  auto inventory=trackedProcessInventory({t+"AppID 10307630032478011392 adding PID 12932 as a tracked process \"\"E:\\GAME\\TMNT.exe\"\""});
  SleepSteamRecovery::NativePrimaryRead read;read.inventory=primary;
  assert(SleepSteamRecovery::nativePrimaryJoin(read,inventory,2399932135U,12932)["originalAllowed"]==true);
  for(int mode=0;mode<3;++mode){read.inventory=nativePrimaryProcessInventory({mode==0?t+"Game process removed: AppID 2399932135 \"fixture\", ProcID 12932 ":mode==1?t+"Game process updated : AppID 2399932135 \"fixture\", ProcID 12932, IP 192.168.1.2:1234":t+"Game process updated : AppID 2399932135 \"fixture\", ProcID 20000, IP 0.0.0.0:0"},"2026-10-11 10:30:00","2026-10-11 10:40:00");assert(SleepSteamRecovery::nativePrimaryJoin(read,inventory,2399932135U,12932)["originalAllowed"]==false);}
  read.inventory.complete=false;assert(SleepSteamRecovery::nativePrimaryJoin(read,inventory,2399932135U,12932)["originalAllowed"]==false);
  pass("removed, nonlocal, changed or incomplete primary proof blocks a unique surviving tracker member");
  reset();sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",std::string(2*1024*1024+1,'x'));
  auto choice=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{selected.pid,selected.processCreated,selected.path});assert(!choice.game.pid);
  pass("truncated native-primary file cannot use unique tracker fallback");
 }
 {
  auto diagnostic=[&](DWORD pid){return "["+SleepSteamRecovery::localSecond(fileTimeBase)+"] Game process updated : AppID 2399932135 \"fixture\", ProcID "+std::to_string(pid)+", IP 0.0.0.0:0\n";};
  for(int mode=0;mode<4;++mode){reset();running=true;inputContextAvailable=true;steamFocusedApp=769;sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",diagnostic(selected.pid));begin();
   const auto original=SleepSteamRecovery::captured.game;assert(original.pid==selected.pid);
   if(mode==0){sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",diagnostic(20000));auto changed=SleepSteamRecovery::inspect(7);assert(changed["steamRecovery"]["reason"]=="steam-native-primary-game-changed"&&changed["originalGameRecovery"]["jointBindingVerified"]==false);job();assert(inputCalls==0&&scopeCalls==0);}
   if(mode==1){onSteamCall=[&](const std::string& op){if(op=="sleep.input-resume")sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",diagnostic(20000));};auto inspected=SleepSteamRecovery::inspect(7);auto receipt=SleepSteamRecovery::resumeInputContext(inspected,7,g_sleepRecoveryAutoConfigEpoch);assert(inputCalls==0&&receipt["nativeAdmissionReason"]=="steam-native-primary-game-changed"&&receipt["nativePreDispatchCancelled"]==false);}
   if(mode==2){onReturn=[&]{sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",diagnostic(20000));};auto inspected=SleepSteamRecovery::inspect(7);auto receipt=SleepSteamRecovery::resumeInputContext(inspected,7,g_sleepRecoveryAutoConfigEpoch);assert(inputCalls==1&&receipt["mutated"]==true&&receipt["accepted"]==false);}
   if(mode==3){running=false;steamFocusedApp=2399932135U;onSteamCall=[&](const std::string& op){if(op=="sleep.reconcile")sgWriteFileAtomic(steamRoot+L"\\logs\\console_log.txt",diagnostic(20000));};job();assert(scopeCalls==0);}
   assert(SleepSteamRecovery::captured.game.pid==original.pid&&SleepSteamRecovery::captured.game.created==original.created&&selected.pid==original.pid);
  }
  pass("wake primary change blocks association, input predispatch, postflight acceptance and list dispatch without retargeting or refunding an identity veto");
 }
 {
  for(int mode=0;mode<2;++mode){reset();running=true;inputContextAvailable=true;steamFocusedApp=769;
   const auto file=steamRoot+L"\\logs\\console_log.txt";
   assert(sgWriteFileAtomic(file,"["+SleepSteamRecovery::localSecond(fileTimeBase)+"] Game process added : AppID 2399932135 \"fixture\", ProcID 12932, IP 0.0.0.0:0\n"));begin();
   assert(SleepSteamRecovery::captured.targetSelection["nativePrimary"]["nativePrimaryVerified"]==true);
   if(mode==0)assert(DeleteFileW(file.c_str()));else assert(sgWriteFileAtomic(file,"noise\n"));
   const auto lost=SleepSteamRecovery::inspect(7);assert(lost["nativePrimary"]["originalAllowed"]==false&&lost["nativePrimary"]["reason"]=="steam-native-primary-proof-lost");
   job();assert(inputCalls==0&&scopeCalls==0&&SleepSteamRecovery::captured.game.pid==12932);
  }
  pass("previously verified native primary cannot downgrade to a unique legacy tracker if the wake log disappears or loses its record");
 }
 {
  // The fixture delays a read-only seam by the FIELD-OBSERVED total172ms.
  // This tests admission, not that rules/mutex caused the measured delay.
  for(const ULONGLONG delay:{172ULL,500ULL,1000ULL}){
   reset();const auto original=selected;onCaptureRulesSnapshot=[delay](){tick+=delay;};
   auto choice=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{original.pid,original.processCreated,original.path});
   if(__CAPTURE_BUDGET_BASELINE__){assert(!choice.game.pid&&choice.evidence["reason"]=="steam-capture-read-budget-exceeded");}
   else{assert(choice.game.pid==original.pid&&choice.evidence["jointBindingVerified"]==true&&choice.evidence["captureReadBudget"]["maximumMs"]==1000&&choice.evidence["captureReadBudget"]["elapsedMs"]==delay);
    assert(choice.evidence["captureReadBudget"]["checkpoints"][0]["stage"]=="ymcc-rules-snapshot"&&choice.evidence["captureReadBudget"]["checkpoints"][0]["stageElapsedMs"]==delay);}
  }
  pass("field-measured172ms plus500ms and exact1000ms capture delay retain the same validated original within widened budget; baseline reproduces premature rejection");
  if(!__CAPTURE_BUDGET_BASELINE__){
   reset();onCaptureRulesSnapshot=[](){tick+=1001;};
   auto over=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{selected.pid,selected.processCreated,selected.path});
   assert(!over.game.pid&&over.evidence["reason"]=="steam-capture-read-budget-exceeded"&&over.evidence["captureReadBudget"]["stage"]=="ymcc-rules-snapshot"&&over.evidence["captureReadBudget"]["elapsedMs"]==1001&&inputCalls==0&&scopeCalls==0);
   pass("1001ms snapshot exceeds the whole-capture budget and grants no partial target or repair");
   reset();tick=10;onCaptureRulesSnapshot=[](){tick=9;};
   auto back=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{selected.pid,selected.processCreated,selected.path});
   assert(!back.game.pid&&back.evidence["captureReadBudget"]["clockRegressed"]==true);
   pass("a regressed capture clock remains invalid after widening the latency allowance");
   for(int mode=0;mode<4;++mode){
    reset();const auto original=selected;onCaptureRulesSnapshot=[](){tick+=172;};
    onOnePidMemory=[&,mode](DWORD pid){if(pid!=original.pid)return;if(mode==0)captureProcesses[pid]={pid,original.processCreated+1,original.path};if(mode==1)++g_gameRulesEpoch;if(mode==2)steamAccount=43;if(mode==3)steamCreated++;};
    auto invalid=SleepSteamRecovery::selectPreSleepSteamTarget(SleepSteamRecovery::session(),fileTimeBase,{original.pid,original.processCreated,original.path});
    assert(!invalid.game.pid&&invalid.evidence["jointBindingVerified"]==false&&inputCalls==0&&scopeCalls==0);
   }
   pass("172ms grace preserves PID birth, rule epoch, Steam account and Steam process birth refusal");
  }
 }

 {
  // Dense complete tracker snapshots: positive proof and late invalidation.
  const std::string prefix="[2026-10-11 10:34:57] unrelated observation";
  std::vector<std::string> dense(20001,prefix);dense.push_back(row);
  auto lookup=[&](const std::vector<std::string>& rows){return track(rows,12932,"E:\\GAME\\TMNT.exe","2026-10-11 10:34:55","2026-10-11 10:35:00");};
  auto found=lookup(dense);auto inventory=trackedProcessInventory(dense);
  assert(found.status=="tracked"&&found.line==20002&&found.exactPath&&inventory.complete&&inventory.rows.size()==1);
  pass("dense complete tracker below2MiB binds after20000 lines and retains exact original row number");
  for(int mode=0;mode<4;++mode){auto rejected=track(dense,mode==0?100:12932,mode==1?"E:\\GAME\\other.exe":"E:\\GAME\\TMNT.exe",mode==2?"2026-10-11 10:35:00":"2026-10-11 10:34:55",mode==3?"2026-10-11 10:34:56":"2026-10-11 10:35:00");assert(rejected.status!="tracked");}
  auto ambiguous=dense;ambiguous.push_back(duplicate);assert(lookup(ambiguous).status=="ambiguous");
  pass("dense tracker keeps wrong PID path birth-window and multiple-AppID refusal");
  for(const std::string end:{"[2026-10-11 10:36:00] AppID -1895035161 no longer tracking PID 12932, exit code 0","[2026-10-11 10:36:00] Remove 2399932135 from running list","[2026-10-11 10:36:00] Client version: 1"}){
   auto ended=dense;ended.push_back(end);assert(lookup(ended).status!="tracked");auto cleared=trackedProcessInventory(ended);assert(cleared.complete&&cleared.rows.empty());
  }
  pass("dense tracker consumes final untrack removal and client reset instead of trusting earlier add");
  std::vector<std::string> exact{std::string(trackerMaximumBytes-row.size()-1,'x'),row};
  assert(trackerLinesWithinBudget(exact)&&lookup(exact).status=="tracked"&&trackedProcessInventory(exact).complete);
  exact[0].push_back('x');assert(!trackerLinesWithinBudget(exact)&&lookup(exact).status=="incomplete"&&trackedProcessInventory(exact).reason=="steam-tracker-byte-limit");
  assert(trackerLinesWithinBudget({std::string(trackerMaximumBytes,'x')}));
  assert(!trackerLinesWithinBudget({std::string(trackerMaximumBytes,'x'),""}));
  assert(trackerLinesWithinBudget({std::string(trackerMaximumBytes-1,'x'),""}));
  assert(trackerLinesWithinBudget({}));
  pass("tracker exact2MiB accepted and2MiBplus1 rejected including empty-row separators");
  auto many=dense;for(unsigned pid=1;pid<=32;++pid)many.push_back("[2026-10-11 10:34:57] AppID 945360 adding PID "+std::to_string(pid)+" as a tracked process \"\"E:\\GAME\\other.exe\"\"");
  assert(!trackedProcessInventory(many).complete&&trackedProcessInventory(many).reason=="steam-tracker-live-process-limit");
  pass("dense tracker retains32-live-process discovery cap");
 }
 fixtureRunDenseTrackerConsumers();
 fixtureRunGameLinkSelectionCases();
 fixtureRunGameSelectionCacheCases();

 std::cout<<"Steam-only production-header selftest: "<<passed<<" groups PASS\n";
}
'''.replace('__GAME_SELECTION_CACHE_ONLY__','true' if args.game_selection_cache_only else 'false').replace('__GAME_LINK_SELECTION_ONLY__','true' if args.game_link_selection_only else 'false').replace('__VALVE_SNAPSHOT__',valve_snapshot).replace('__VALVE_SELECTION__',valve_selection).replace('__INITIAL_BINDING_GATE__',initial_binding_gate).replace('__SAME_IDENTITY_EPOCH__',same_identity_epoch).replace('__SHARED_ACCOUNT_ONLY__','true' if args.shared_account_only else 'false').replace('__ORIGINAL_RECOVERY_EVENTS__',queue_consumer).replace('__WAKE_ADMISSION_ONLY__','true' if args.wake_admission_only else 'false').replace('__CAPTURE_BUDGET_ONLY__','true' if args.capture_budget_only else 'false').replace('__COORDINATOR_COST_ONLY__','true' if args.coordinator_cost_only else 'false').replace('__LINK_DENSE_SEAM__',link_dense_seam).replace('__STEAM_LOG_SOURCE_PORT__',steam_log_source_port).replace('__FRESH_SOURCE_PORT__',fresh_source_port).replace('__CAPTURE_BUDGET_BASELINE__','true' if args.expect_capture_budget_rejected else 'false').replace('__TAIL__',tail).replace('__ONE_PID__',one_pid).replace('__WS_CONSTANTS__',ws_constants).replace('__LIVE_WRAPPER__',live_wrapper).replace('__PREDISPATCH_GUARD__',cancel_guard).replace('__PREDISPATCH_BASELINE__','true' if args.expect_native_predispatch_blocked else 'false').replace('__FIELD_PREDISPATCH_ELAPSED__',str(field_predispatch['terminalElapsedMs'])).replace('__DELAYED_WINDOW_BASELINE__','1' if args.expect_delayed_window_blocked else '0').replace('__NATIVE_PRIMARY_BASELINE__','true' if args.expect_native_primary_old_target else 'false').replace('__FINISH_EVIDENCE_ONLY__','true' if args.finish_evidence_only else 'false')
cpp=cpp.replace('__RULE_MATCHERS__',rule_matchers).replace('__STEAM_TRANSPORT_HELPERS__',transport_helpers).replace('__STEAM_TRANSPORT_OWNED__',transport_owned).replace('__RULE_OWNER_FUNCTIONS__',rule_owner_functions).replace('__GROUP_DIAGNOSTIC__',group_diagnostic).replace('__GROUP_FUNCTION__',group_function).replace('__TRACKER_SOURCE_PORTS__',tracker_source_ports)
cpp=cpp.replace('__STEAM_LIFECYCLE_PROJECTION__',steam_lifecycle_projection,1)
cpp=cpp.replace('__QUERY_STEAM_TAIL__',query_steam_tail,1).replace('__MODERN_STEAM_TAIL__',modern_steam_tail,1).replace('__RETRY_STEAM_TAIL__',retry_steam_tail,1)
fixture_start=cpp.index('static auto fixtureNativeWake()')
fixture_cases=cpp[fixture_start:]
for consumer,fixture in (('sleepRecoveryAutoRecordKernelWake','fixtureKernelWake'),('sleepRecoveryAutoInteractiveResume','fixtureInteractiveResume'),('sleepRecoveryAutoPowerReady','fixturePowerReady')):
    fixture_cases=fixture_cases.replace(consumer+'(',fixture+'(')
for fact in ('kernelWake','kernelSleepEntry','interactiveResume'):
    fixture_cases=fixture_cases.replace('SleepRecoveryAuto::'+fact,'fixtureNativeWake().'+fact)
cpp=cpp[:fixture_start]+fixture_cases
classification_path=root/'native/sleep_resume_classification_native.inc'
classification=classification_path.read_text(encoding='utf-8-sig')
classification, separator, _=classification.partition('static void sgBlockSharedWakeClassification(')
assert separator and classification.count('static bool sharedSleepWakeClassified(')==1
cpp=cpp.replace('__SHARED_WAKE_CLASSIFICATION__',classification)
(out/classification_path.name).write_text(classification,encoding='utf-8')
# Quoted native includes share one private tree and one Observer definition.
native=root/'native'; fixture_headers=out/'native'; seen=set()
def copy_native_includes(text,parent=Path()):
    for name in re.findall(r'^\s*#\s*include\s+"([^"\n]+)"',text,re.M):
        path=(native/parent/name).resolve()
        if not path.is_relative_to(native) or not path.is_file() or path in seen:continue
        seen.add(path);relative=path.relative_to(native)
        data=path.read_bytes()
        copy_native_includes(data.decode('utf-8-sig'),relative.parent)
        target=fixture_headers/relative;target.parent.mkdir(parents=True,exist_ok=True)
        target.write_bytes(data)
copy_native_includes(cpp)
observer_js='import fs from "node:fs";import {steamSessionObserverPublication} from "./tools/fixtures/steam_session_observer_publication.mjs";const p=steamSessionObserverPublication(fs.readFileSync(process.argv[1]));fs.writeFileSync(process.argv[2],p.bytes);delete p.bytes;process.stdout.write(JSON.stringify(p));'
publication=subprocess.check_output([node_executable,'--input-type=module','-e',observer_js,str(fixture_headers/'steam_session_observer.h'),str(fixture_headers/'steam_session_observer.h')],cwd=root)
(out/'observer-publication.json').write_bytes(publication)
if temporary_cases:
    cpp='#define YMCC_STEAM_ONLY_TEMP_CASES 1\n'+cpp
source=out/'sleep_steam_only_selftest.cpp';source.write_text(re.sub(r'(^\s*#include ")([^"\n]+)(")',lambda m:m[1]+('native/' if (fixture_headers/m[2]).is_file() else '')+m[2]+m[3],cpp,flags=re.M),'utf-8')
if args.prepare_only:
    print(json.dumps({'status':'PREPARED_ONLY','source':str(source),'selection':'game-selection-cache-only' if args.game_selection_cache_only else 'game-link-selection-only' if args.game_link_selection_only else 'shared-account-only' if args.shared_account_only else 'existing','businessExecuted':False}))
    raise SystemExit(0)
exe=out/'sleep_steam_only_selftest.exe';fixtureDir=out/("owned-SleepSteamOnly-20261011-fixture-"+uuid.uuid4().hex[:12])
cmd=out/'run-steam-only.cmd'
toolchain_prefix=calibration_preamble()
cmd.write_text(toolchain_prefix+f'cl /nologo /std:c++20 /utf-8 /EHsc /MT /W3 "{source}" /I"{root / "native"}" /I"{root / "deps/json"}" /Fo"{out / "sleep_steam_only_selftest.obj"}" /Fe"{exe}" /link advapi32.lib\r\nif errorlevel 1 exit /b 1\r\n"{exe}" "{fixtureDir}" "{root / "tools/fixtures/sleep_steam_tmnt_gameprocess_20261011.txt"}" "{root / "tools/fixtures/sleep_steam_msi_2077_wake_20261011.json"}" "{root / "tools/fixtures/sleep_steam_msi_2077_s4_s0_20261011.json"}" "{root / "tools/fixtures/sleep_steam_msi_2077_r23_073143_20261012.json"}" "{root / "tools/fixtures/sleep_steam_msi_wrong_target_213819.json"}" "{root / "tools/fixtures/sleep_steam_rog_r25_014614_20261013.json"}" "{root / "tools/fixtures/sleep_steam_msi_tmnt_r31_delayed_window_023942.json"}"\r\n',encoding='ascii')
res=subprocess.run(['cmd.exe','/d','/c',str(cmd)],cwd=out,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
if temporary_cases and res.returncode == 0:
    children=list(fixtureDir.glob('case-*'))
    if len(children)>1:
        raise RuntimeError('unexpected retained simulation cases')
    if children and not re.fullmatch(r'case-[1-9][0-9]*',children[0].name):
        raise RuntimeError('unexpected simulation directory name')
    print('TEMP_CASE_RETIREMENT remaining='+str(len(children))+' final='+str(children[0].name if children else 'none'))
(out/'sleep-steam-only-selftest.log').write_bytes(res.stdout);print(res.stdout.decode('utf-8',errors='replace'));print('nativeReturn',res.returncode)
raise SystemExit(res.returncode)
