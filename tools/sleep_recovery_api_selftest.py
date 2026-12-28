"""Compile actual diagnostic/feedback IPC headers against owned-process mocks.
No sleep, live process enumeration/resume, device writes or Steam operations.
The wake suite is run first to generate the shared production fixture.
"""
from pathlib import Path
import argparse, subprocess, re, hashlib, json, runpy, sys

def extract_native_function(text, name):
    """Unique complete C++ definition; comments, strings and raw strings are masked."""
    tokens = re.compile(r'//[^\n]*|/\*.*?\*/|(?:u8|u|U|L)?R"(?P<rawtag>[^ ()\\\t\r\n]{0,16})\(.*?\)(?P=rawtag)"|"(?:\\.|[^"\\])*"|\x27(?:\\.|[^\x27\\])*\x27', re.S)
    masked = tokens.sub(lambda match: ''.join('\n' if c == '\n' else ' ' for c in match.group()), text)
    definitions = list(re.finditer(r'\bstatic\s+void\s+' + re.escape(name) + r'\s*\([^;{}]*\)\s*\{', masked))
    if len(definitions) != 1:
        raise RuntimeError('expected one complete native definition: ' + name)
    match = definitions[0]; opening = masked.index('{', match.start()); depth = 1; end = opening + 1
    while depth and end < len(masked):
        depth += (masked[end] == '{') - (masked[end] == '}'); end += 1
    if depth:
        raise RuntimeError('unterminated native definition: ' + name)
    return text[match.start():end]

# The extractor must reject ambiguous/incomplete definitions and ignore decoys.
_example = 'static void target(); /* static void target(){} */ static void target(){const char* s=R"tag(} static void target(){)tag"; if(true){}} static void unrelated(){}'
assert extract_native_function(_example, 'target').endswith('if(true){}}')
for _bad in ['static void target(){', 'static void target(){} static void target(){}']:
    try: extract_native_function(_bad, 'target')
    except RuntimeError: pass
    else: raise AssertionError('native extraction accepted incomplete/ambiguous definition')

p=argparse.ArgumentParser();p.add_argument('--output',help='Retain this run in a fresh workspace directory; default cleans scratch')
p.add_argument('--wake-cpp-reference',type=Path,help='Wake CPP or fixed workspace recovery ZIP; SHA-256 always identifies the CPP')
p.add_argument('--wake-cpp-sha256')
p.add_argument('--api-only',action='store_true',help='Run original API groups from a pinned original wake CPP; default full chain is unchanged')
p.add_argument('--retain-native-build',action='store_true',help='Keep successful standalone API EXE/OBJ with --output')
p.add_argument('--identity-compatibility-only',action='store_true',help='Run only actual API shared-identity compatibility from a pinned wake CPP; no original groups')
p.add_argument('--identity-compatibility-stage',choices=['all','export'],default='all',help='Continue only affected export compatibility; requires identity-compatibility-only')
args=p.parse_args()
if args.retain_native_build and not args.output:
    p.error('--retain-native-build requires --output')
root=Path(__file__).resolve().parents[1]
workspace=root.parents[2] if (root.parent.name.lower(),root.parents[1].name.lower())==('yemancc-source','mainline') else root
scope=runpy.run_path(str(root/'tools/fixtures/sleep_residency/output_scope.py'))
if bool(args.wake_cpp_reference)!=bool(args.wake_cpp_sha256) or ((args.api_only or args.identity_compatibility_only) and not args.wake_cpp_reference) or (args.api_only and args.identity_compatibility_only) or (args.identity_compatibility_stage!='all' and not args.identity_compatibility_only):
    p.error('pinned wake CPP reference pair required for api-only')
if args.output is None:
    # Reserve before creating scratch so the directory counts against this run.
    if (args.api_only or args.identity_compatibility_only) and len(scope['simulator_areas'](p,workspace) or [])==2:
        node=workspace/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
        launcher=root/'tools/fixtures/sleep_residency/standalone.mjs'
        raise SystemExit(subprocess.call([str(node),str(launcher),Path(__file__).name,
                                         'scratch','-',sys.executable,*sys.argv[1:]]))
    raise SystemExit(scope['run_ephemeral'](p,workspace,args,Path(__file__).resolve(),
                                            'sleep-api-',output_flag='--output'))
if args.api_only or args.identity_compatibility_only:
    out=scope['simulator_output'](p,workspace,args.output)
    if not scope['standalone_output'](p,workspace,out,Path(__file__)):
        out=scope['reserve_output'](p,workspace,out)
else:
    out=scope['reserve_output'](p,workspace,args.output)
if args.wake_cpp_reference:
    reference=args.wake_cpp_reference.resolve(strict=True)
    source_name=str(reference)
    if reference==workspace/'模拟夹具-唯一保留/恢复.zip' and (args.api_only or args.identity_compatibility_only):
        import os
        member='Testing/YMCC/Evidence/Build/Sim/Runs/SleepTie-133043-117/wake/sleep_wake_resume_native_selftest.cpp'
        if reference.stat().st_size>16*1024*1024 or args.wake_cpp_sha256!='655741bad989736b28d6272d59976df92bcfa0b1ded185198d2f717b87453bd9':
            raise RuntimeError('wake archive size or identity mismatch')
        env = dict(os.environ, TEMP=str(out), TMP=str(out), TMPDIR=str(out),
                   YMCC_REPLAY_READER=str(root/'tools/fixtures/open_recovery_zip.ps1'),
                   YMCC_REPLAY_ARCHIVE=str(reference), YMCC_REPLAY_NAME=member)
        command = r'''
        $ErrorActionPreference='Stop'
        $z=& $env:YMCC_REPLAY_READER $env:YMCC_REPLAY_ARCHIVE
        try {
            $entries=@($z.Entries | Where-Object FullName -CEQ $env:YMCC_REPLAY_NAME)
            if($entries.Count -ne 1 -or $entries[0].Length -ne 164098){throw 'Invalid wake member'}
            $s=$entries[0].Open()
            try {
                $data=[byte[]]::new(164098)
                $s.ReadExactly($data,0,$data.Length)
                if($s.ReadByte() -ne -1){throw 'Unexpected wake length'}
                [Console]::OpenStandardOutput().Write($data,0,$data.Length)
            } finally {$s.Dispose()}
        } finally {$z.Dispose()}
        '''
        raw=subprocess.run([str(workspace/'Environment/Toolchains/PowerShell/7.4.6/pwsh.exe'),
                            '-NoProfile','-NonInteractive','-Command',command],
                           env=env,cwd=out,stdout=subprocess.PIPE,check=True,timeout=20).stdout
        if len(raw)!=164098:
            raise RuntimeError('wake archive member wrong size')
        source_name+='!/'+member
    elif reference.name=='sleep_wake_resume_native_selftest.cpp':
        raw=reference.read_bytes()
    else:
        raise RuntimeError('unexpected wake CPP reference')
    if not re.fullmatch('[0-9a-f]{64}',args.wake_cpp_sha256) or hashlib.sha256(raw).hexdigest()!=args.wake_cpp_sha256:
        raise RuntimeError('wake CPP reference identity mismatch')
    (out/'api-wake-reference.json').write_text(json.dumps({'source':source_name,'sha256':args.wake_cpp_sha256,'apiOnly':args.api_only,'upstreamExecutedThisRun':False})+'\n',encoding='utf-8')
    cpp=raw.decode('utf-8')
else:
    upstream=out/'wake'
    result=subprocess.run([sys.executable,'-B',str(root/'tools/sleep_wake_resume_selftest.py'),
                           '--output',str(upstream)],capture_output=True)
    if result.returncode:
        print((result.stdout+result.stderr).decode('utf-8',errors='replace'))
        raise SystemExit(result.returncode)
    cpp=(upstream/'sleep_wake_resume_native_selftest.cpp').read_text('utf-8')
cpp=cpp.replace('\r\n','\n')
# The coupled API run owns a different fresh state directory. Adapt only
# known fixture-only path checks, not the pinned production function bodies.
api_path_guard='assert(fspath::path(SG_DIR).filename()==L"owned-api-fixture-state"&&!fspath::exists(SG_DIR));'
for wake_path_guard in (
    'assert(SG_DIR.find(L"SleepResumeRetry-20261003")!=std::wstring::npos);',
    'assert(fspath::path(SG_DIR).filename()==L"owned-fixture-state"&&!fspath::exists(SG_DIR));',
):
    if wake_path_guard in cpp:
        assert cpp.count(wake_path_guard)==1
        cpp=cpp.replace(wake_path_guard,api_path_guard,1)
        break
# The original wake wait closure and the API share one explicit UTC port.
# Retain only its declaration here; the original API definition below owns it.
# Keep one explicit UTC port for the API fixture. The wake fixture's clock
# body has changed shape over time, so remove the first complete definition
# instead of depending on one historical literal.
cpp,clock_replacements=re.subn(r'ULONGLONG\s+sgNowFileTime\s*\(\)\s*\{[^{}]*\}', 'ULONGLONG sgNowFileTime();', cpp, count=1)
assert clock_replacements==1

# The wake fixture has either the original empty port or the counted replay port.
arm_ports=('void sleepRecoveryAutoArm(ULONGLONG){}',
           'void sleepRecoveryAutoArm(ULONGLONG){++fixtureAutoArmCalls;}')
assert sum(cpp.count(port) for port in arm_ports)==1
for port in arm_ports:
    cpp=cpp.replace(port,'static void sleepRecoveryAutoArm(ULONGLONG);',1)
# Newer wake inputs also stub the two callbacks defined by sleep_recovery_auto.h.
for signature,body in (
    ('static void sleepRecoveryAutoTick()', '{auto hook=std::exchange(fixtureAutoTickHook,{});if(hook)hook();}'),
    ('static void sleepRecoveryAutoGameReleased(unsigned long long)', '{}'),
):
    cpp=cpp.replace(signature+body,signature+';',1)
cpp=cpp.replace('#include <windows.h>','#include <windows.h>\n#include <shlobj.h>\n#include <sstream>\n#include <functional>\n#include "sleep_fact_log_record.h"\n#include "sleep_recovery_diagnostics.h"',1)

# This also protects a direct original fixture run without the adapter's /FI guard.
# It intercepts only OS ports. The production queryThreads algorithm still returns unknown.
query_ports=r'''
#include <cstdio>
#include <cstdlib>
#include <tlhelp32.h>
#ifndef GetProcAddress
static unsigned sleepFixtureUnknownQueries=0,sleepFixtureDeniedOsCalls=0;
static FARPROC WINAPI sleepFixtureResolve(HMODULE,LPCSTR name){
 if(name&&reinterpret_cast<uintptr_t>(name)>65535&&std::strcmp(name,"NtQueryInformationThread")==0){++sleepFixtureUnknownQueries;return nullptr;}
 ++sleepFixtureDeniedOsCalls;std::fputs("SLEEP_API_UNEXPECTED_DYNAMIC_OS_PORT\n",stderr);ExitProcess(91);
}
static HANDLE WINAPI sleepFixtureNoSnapshot(DWORD,DWORD){++sleepFixtureDeniedOsCalls;std::fputs("SLEEP_API_REAL_ENUMERATION_REFUSED\n",stderr);ExitProcess(91);}
static HANDLE WINAPI sleepFixtureNoThread(DWORD,BOOL,DWORD){++sleepFixtureDeniedOsCalls;std::fputs("SLEEP_API_REAL_THREAD_REFUSED\n",stderr);ExitProcess(91);}
#define GetProcAddress sleepFixtureResolve
#ifdef CreateToolhelp32Snapshot
#undef CreateToolhelp32Snapshot
#endif
#define CreateToolhelp32Snapshot sleepFixtureNoSnapshot
#define OpenThread sleepFixtureNoThread
#endif
'''
assert cpp.count('#include "wake_game_resume.h"')==1
cpp=cpp.replace('#include "wake_game_resume.h"',query_ports+'\n#include "wake_game_resume.h"',1)

mocks=r'''
std::atomic<bool> g_sleepRecoveryOutputWanted{true};
#include "input_host_transaction_mutex.h"
#include "input_host_lifecycle_claim.h"
using InputHostMutex=ymcc::inputHost::TransactionMutex<>;
InputHostMutex g_inputHostMx;std::mutex g_sgFactMx;
std::vector<std::string> g_sgFacts;
std::atomic<ULONGLONG> g_inputHostEpochMirror{99},g_wakeKeptTargetGeneration{0};
ULONGLONG g_inputHostBoundPowerGeneration=7;
// Mock only the native owner proof snapshot. Actual main helper is covered by full-pipe cases.
ULONGLONG inputHostWakeBindingProofLocked(){return g_wakeKeptTargetGeneration.load();}
bool g_inputHostPrepared=true,g_inputHostReleaseQuarantined=false,g_inputHostTransportFault=false,hostAlive=true;
std::atomic<bool> g_inputHostFaultHoldsStart{false},g_inputHostPowerAdmissionRevoked{false};
struct {bool isolated=false;} g_aiFanMockSession;
bool writesAllowed=true;
std::vector<std::string> queuedInput;
bool hardwareWriteAllowed(){return writesAllowed&&g_powerLifecycle==PowerLifecycle::Ready&&!g_aiFanMockSession.isolated;}
bool inputHostProcessAliveLocked(){return hostAlive;}
bool inputHostQueueLifecycleWork(const char* reason){queuedInput.push_back(reason);return true;}
static bool inputHostQueueSleepRepair(const char* reason,
 const std::shared_ptr<ymcc::inputHost::sharedPower::Scope>& admission){
 return admission&&admission->current()&&inputHostQueueLifecycleWork(reason);
}
bool nativeValveReadCurrentTarget(NativeDetectedGame*){return false;}
std::string W2U(const std::wstring& s){return std::string(s.begin(),s.end());}
std::wstring sofRegSZ(HKEY,const wchar_t*,const wchar_t*){return {};}
void sofRegDWORD(HKEY,const wchar_t*,const wchar_t*,DWORD* d){*d=0;}
json steamLiveRequest(DWORD,json){return {{"ok",false},{"reason","steam-unavailable"},{"mutated",false}};}
// Isolated memory-only shape mock, independent of the real Steam publisher.
// Published receipts are immutable; views retain the publication cell, not an owner address.
namespace SleepApiIdentityFixture {
struct Session {std::wstring root;DWORD pid=0,account=0;ULONGLONG created=0;bool operator==(const Session&)const=default;};
struct Snapshot {Session session;int presence=-1;LSTATUS accountReadError=ERROR_NOT_READY,rootReadError=ERROR_NOT_READY;
 std::uint64_t processEpoch=0,accountEpoch=0;std::wstring registryRoot;};
using Cell=std::atomic<std::shared_ptr<const Snapshot>>;
struct ReadView {std::shared_ptr<const Cell> cell;std::shared_ptr<const Snapshot> identitySnapshot()const noexcept{return cell->load(std::memory_order_acquire);}};
struct Publisher {std::shared_ptr<Cell> cell=std::make_shared<Cell>();
 ReadView identityReadView()const noexcept{return {cell};}
 void publish(std::shared_ptr<const Snapshot> value){cell->store(std::move(value),std::memory_order_release);}};
}
SleepApiIdentityFixture::Publisher g_steamSettingsObserver;
static std::wstring getKnownFolder(REFKNOWNFOLDERID){return SG_DIR;}
std::wstring yemancc_data_dir(){return SG_DIR;}
std::wstring SG_FACT_LOG;
std::set<HANDLE> apiFileHandles;
#undef CloseHandle
HANDLE apiCreateFileW(LPCWSTR file,DWORD access,DWORD share,LPSECURITY_ATTRIBUTES security,DWORD disposition,DWORD attrs,HANDLE tmpl){
 const auto h=::CreateFileW(file,access,share,security,disposition,attrs,tmpl);if(h!=INVALID_HANDLE_VALUE)apiFileHandles.insert(h);return h;}
BOOL apiClose(HANDLE h){if(apiFileHandles.erase(h))return ::CloseHandle(h);return fakeClose(h);}
#define CreateFileW apiCreateFileW
#define CloseHandle apiClose
#include "sleep_recovery_api.h"
std::vector<std::function<void()>> autoJobs;
bool autoQueueAllowed=true,preferenceSaveAllowed=true;
bool poolSubmit(std::function<void()> job){if(!autoQueueAllowed)return false;autoJobs.push_back(std::move(job));return true;}
bool ymSettingsPatchSection(const char*,const json&){return preferenceSaveAllowed;}
bool sleepSteamRecoveryAllows(ULONGLONG gen,ULONGLONG epoch){return g_sleepRecoveryAutoEnabled&&epoch!=0&&epoch==g_sleepRecoveryAutoConfigEpoch&&gen==currentPowerGeneration()&&!g_exitRequested;}
#include <optional>
std::optional<bool> sgModernStandbyRepairCapability(){return false;}
ULONGLONG sgNowFileTime(){return 134362144573220276ULL+GetTickCount64()*10000;}
#include "sleep_steam_command_attempt.h"
namespace SleepSteamRecovery {
bool sameClientEvidence(const json& a,const json& b){return a==b;}
/* EXACT_SESSION_DECLARATION */
struct CaptureRequest {ULONGLONG serial=0;};
struct Captured {ULONGLONG generation=0,configEpoch=0,boundaryGeneration=0,powerBoundaryFileTime=0;struct Game {DWORD pid=0;ULONGLONG created=0;}game;Session client;std::shared_ptr<CaptureRequest> request;};
bool originalTargetCurrent(const Captured&){return false;} // Fixed inactive API port, never action authority.
static Captured fixtureCapture;
Captured capturedFor(ULONGLONG gen){return gen==fixtureCapture.generation?fixtureCapture:Captured{};}
Captured wakeBoundaryFor(ULONGLONG){return {};}
void prepareSuspend(ULONGLONG,ULONGLONG=0,PowerLifecycle=PowerLifecycle::Ready){}
void cancelPreparedSuspend(){}
std::mutex captureMx;
unsigned long long repeatedSuspendGeneration=0,repeatedSuspendEpoch=0;
/* EXACT_MEMORY_EPISODE_CLOSE_FUNCTION */
json inspect(ULONGLONG,const char* = "observation"){return {{"scope","steam"},{"steamRecovery",{{"status","unknown"},{"reason","fixture-not-used"}}}};}
// Compatibility-only declarations. Actual Steam wake/input actions are covered
// by sleep_steam_only_selftest.py against the production headers, not this stub.
void captureSuspend(ULONGLONG,const std::shared_ptr<void>&,ULONGLONG,bool=false){}
json capturedPauseState(ULONGLONG){return {{"available",false}};}
json reconcile(const json&,ULONGLONG,ULONGLONG,const std::function<bool()>& gate={},ymcc::sleepsteam::CommandAttempt* = nullptr){return {{"accepted",false}};}
json resumeInputContext(const json&,ULONGLONG,ULONGLONG,const std::function<bool()>& gate={},ymcc::sleepsteam::CommandAttempt* = nullptr){return {{"accepted",false}};}
}
// Compatibility boundaries only; the original Steam owner is not executed here.
bool steamOriginalRecoveryOwnsRunning(DWORD,ULONGLONG){return false;}
void steamOriginalRecoverySuspend(ULONGLONG){}
void steamOriginalRecoveryWake(ULONGLONG){}
void steamOriginalRecoveryPowerReady(ULONGLONG){}
// Fixed inactive fixture inputs only; no real classification or Steam owner execution.
bool sharedSleepWakeClassified(ULONGLONG gen) noexcept{return gen==currentPowerGeneration();}
void steamOriginalRecoveryBusinessCommit(bool,const std::function<void()>& publication){publication();}
void postSleepRecoveryAutoStatus(){}
bool sgWriteFileAtomicFlags(const std::wstring& path,const std::string& text,bool,
    const std::function<void()>& prepare,const std::function<bool()>& current){
    if(current&&!current())return false;
    if(prepare)prepare();
    return (!current||current())&&sgWriteFileAtomic(path,text);
}
static ULONGLONG sgLatestKernelCancellationReadyVetoEntryFileTime() noexcept {return 0;}
#include "sleep_recovery_auto.h"
std::atomic<bool> g_xinputDiscoveryDirty{false};int sensorRefreshCalls=0;
void inputCaptureResumeSensorsForPower(bool,const std::shared_ptr<ymcc::inputHost::sharedPower::Scope>& admission){
 if(admission&&admission->current())++sensorRefreshCalls;
}

void resetApi(){reset();SleepRecoveryAuto::state={};ymcc::sleeppower::nativeWakeFacts.resetLocked();autoJobs.clear();autoQueueAllowed=preferenceSaveAllowed=true;fspath::remove(SleepRecoveryAuto::reportPath());SleepRecoveryApi::latest={};SleepRecoveryApi::serial=0;writesAllowed=true;
 g_aiFanMockSession.isolated=false;g_wakeKeptTargetGeneration=0;g_inputHostEpochMirror=99;g_inputHostBoundPowerGeneration=7;hostAlive=true;
 g_inputHostPrepared=true;g_inputHostReleaseQuarantined=g_inputHostTransportFault=false;
 g_inputHostFaultHoldsStart=g_inputHostPowerAdmissionRevoked=false;g_sleepRecoveryOutputWanted=true;
 queuedInput.clear();g_sgFacts.clear();fspath::remove(SG_FACT_LOG);}
void executeAutoJob(){assert(!autoJobs.empty());auto job=std::move(autoJobs.front());autoJobs.erase(autoJobs.begin());job();}
void beginAuto(){SleepRecoveryAuto::set({{"enabled",true}});sleepRecoveryAutoArm(generation);tick=1500;sleepRecoveryAutoTick();}

'''
# resetApi needs original reset declaration; API itself does not.
native=(root/'native/main.cpp').read_text('utf-8-sig')
worker=extract_native_function(native,'inputHostPerformSleepRepair')
episode_source=(root/'native/sleep_steam_recovery.h').read_text('utf-8-sig')
session_defs=re.findall(r'^struct Session \{[^{}]*\};',episode_source,re.M)
if len(session_defs)!=1 or mocks.count('/* EXACT_SESSION_DECLARATION */')!=1:
    raise RuntimeError('expected one plain Steam session declaration')
mocks=mocks.replace('/* EXACT_SESSION_DECLARATION */',session_defs[0],1)
episode_close=extract_native_function(episode_source,'closeSuspendEpisode')
assert 'std::lock_guard<std::mutex> lock(captureMx);' in episode_close
assert 'repeatedSuspendGeneration=0;repeatedSuspendEpoch=0;' in episode_close
assert mocks.count('/* EXACT_MEMORY_EPISODE_CLOSE_FUNCTION */')==1
mocks=mocks.replace('/* EXACT_MEMORY_EPISODE_CLOSE_FUNCTION */',episode_close,1)
assert '#include' not in worker
assert 'std::lock_guard<InputHostMutex> lock(g_inputHostMx);' in worker
assert 'ymcc::sleeprecovery::inputGate(' in worker and 'inputBindingAllowed(' in worker
assert '!g_inputHostFaultHoldsStart.load()' in worker and 'sleepRecoveryAutoAllows(generation,autoEpoch)' in worker
(out/'native-sleep-repair-source-binding.json').write_text(json.dumps({
    'source':'native/main.cpp','sourceSha256':hashlib.sha256((root/'native/main.cpp').read_bytes()).hexdigest(),
    'function':'inputHostPerformSleepRepair','functionSha256':hashlib.sha256(worker.encode('utf-8')).hexdigest(),
    'exactFunctionText':worker,'uniqueCompleteDefinition':True,'allCurrentGuardsRetained':True,
    'unrelatedNeighborCodeIncluded':False,'productSourceChanged':False,
    'memoryDependencies':['native/input_host_transaction_mutex.h','native/input_host_lifecycle_claim.h'],
    'steamEpisodeClose':{'source':'native/sleep_steam_recovery.h','sourceSha256':hashlib.sha256((root/'native/sleep_steam_recovery.h').read_bytes()).hexdigest(),'sessionDeclarationSha256':hashlib.sha256(session_defs[0].encode('utf-8')).hexdigest(),'exactFunctionText':episode_close,'functionSha256':hashlib.sha256(episode_close.encode('utf-8')).hexdigest(),'memoryContextOnly':True,'realSteamExecuted':False}
},indent=2)+'\n',encoding='utf-8')
assert 'static auto fixtureSleepRepairAdmission()' in cpp, 'wake CPP reference predates public admission'
cpp=cpp.replace('int passed=0;','void reset();\n'+mocks+'\n'+worker+r'''
static void inputHostPerformSleepRepair(const std::string& reason){
 inputHostPerformSleepRepair(reason,fixtureSleepRepairAdmission());
}
int passed=0;''',1)
anchor=' std::cout<<"sleep wake recovery production-header selftest:'
tests=r'''
 SG_FACT_LOG=SG_DIR+L"\\sleep-facts.log";
 using namespace ymcc::sleeprecovery;
 assert(repairGate(false,false,false,true,true,false,false,true,0,0,7,7,true)=="confirmation-required");
 assert(repairGate(true,false,false,true,true,false,false,true,0,30001,7,7,true)=="inspection-expired");
 assert(repairGate(true,false,false,true,true,false,false,true,0,0,7,8,true)=="state-changed");
 for(int i=0;i<6;++i)assert(!inputGate(i==0,i==1,true,i!=2,true,true,true,true,i==3,i==4,7,7,99,i==5?100:99));
 ULONGLONG gen=0,epoch=0;assert(inputReason("sleep-repair-input:7:99",gen,epoch)&&gen==7&&epoch==99);
 for(auto s:{"sleep-repair-input:7:99:1","sleep-repair-input:0:99","sleep-repair-input:7:-1","power-rearm:7"})assert(!inputReason(s,gen,epoch));
 assert(field("created=1|created=2","created").empty());pass("pure policy gates reject unsafe input/generation/TTL and ambiguous fields");
 resetApi();g_inputHostPowerAdmissionRevoked=true;g_xinputDiscoveryDirty=false;sensorRefreshCalls=0;
 inputHostPerformSleepRepair("sleep-repair-input:7:99");assert(!g_inputHostPowerAdmissionRevoked&&g_xinputDiscoveryDirty&&sensorRefreshCalls==1);
 assert(facts.back().first=="sleep-input-user-repair-result"&&!facts.back().second["healthVerified"]&&!facts.back().second["targetRecreated"]);
 pass("actual input lifecycle execution refreshes original admitted Host without target recreation or health claim");
 for(int n=0;n<9;++n){resetApi();g_xinputDiscoveryDirty=false;sensorRefreshCalls=0;g_inputHostPowerAdmissionRevoked=true;
   if(n==0)hostAlive=false;if(n==1)g_inputHostPrepared=false;if(n==2)g_inputHostTransportFault=true;if(n==3)g_inputHostReleaseQuarantined=true;
   if(n==4)g_inputHostFaultHoldsStart=true;if(n==5)g_inputHostBoundPowerGeneration=6;if(n==6)g_sleepRecoveryOutputWanted=false;if(n==7)writesAllowed=false;if(n==8)g_inputHostEpochMirror=100;
   inputHostPerformSleepRepair("sleep-repair-input:7:99");assert(g_inputHostPowerAdmissionRevoked&&!g_xinputDiscoveryDirty&&sensorRefreshCalls==0&&!facts.back().second["applied"]);}
 pass("actual lifecycle worker refuses dead/unprepared/fault/quarantine/disabled/stale sessions without hardware writes");
 resetApi();g_inputHostBoundPowerGeneration=6;g_wakeKeptTargetGeneration=7;g_inputHostPowerAdmissionRevoked=true;
 inputHostPerformSleepRepair("sleep-repair-input:7:99");assert(facts.back().second["applied"]&&!g_inputHostPowerAdmissionRevoked&&g_inputHostBoundPowerGeneration==6);
 assert(!inputBindingAllowed(6,7,0)&&!inputBindingAllowed(6,7,8)&&!inputBindingAllowed(8,7,7)&&!inputBindingAllowed(0,7,7));
 pass("kept Modern Standby Host preserves old binding; only exact current-wake native proof authorizes refresh");
 resetApi();marker(100);auto report=sleepRecoveryInspect({});assert(report["ok"]&&report["repair"]["allowed"]);
 assert(procs[100].calls==0&&queuedInput.empty()&&exists(100));assert(!report["healthVerified"]);
 assert(report["games"][0]["created"]=="1234");assert(!report["steam"]["ok"]);pass("inspection reads original PID/thread/lease only, never resumes/launches or verifies game input");
 auto token=report["inspectionToken"].get<std::string>();auto denied=sleepRecoveryRepair({{"inspectionToken",token}});assert(!denied["accepted"]);
 denied=sleepRecoveryRepair({{"inspectionToken","wrong"},{"confirmed",true}});assert(!denied["accepted"]&&procs[100].calls==0);pass("repair requires explicit confirmation and server-owned latest ticket");
 auto receipt=sleepRecoveryRepair({{"inspectionToken",token},{"confirmed",true}});assert(receipt["accepted"]&&receipt["gameQueued"]&&receipt["inputQueued"]&&!receipt["healthVerified"]);
 assert(procs[100].calls==0&&g_sgWakeRecovery.requestId==token&& !g_sgWakeRecovery.focusOnComplete&&g_sgLastGameWakeGeneration==0);
 assert(!sleepRecoveryRepair({{"inspectionToken",token},{"confirmed",true}})["accepted"]);window();assert(procs[100].calls==1&&focusCalls==0&&!exists(100));pass("single-use user ticket queues bounded original-game recovery without focus/automatic wake dedupe changes");
 resetApi();marker(100);report=sleepRecoveryInspect({});tick=30001;assert(!sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}})["accepted"]);assert(procs[100].calls==0);pass("30s expired inspection cannot resume");
 resetApi();marker(100);report=sleepRecoveryInspect({});generation=8;assert(!sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}})["accepted"]);pass("new power generation rejects old ticket");
 resetApi();marker(100);report=sleepRecoveryInspect({});g_sharedPowerRevocations.revoke();
 receipt=sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}});
 assert(receipt["reason"]=="power-admission-revoked"&&!receipt["accepted"]&&queuedInput.empty()&&procs[100].calls==0&&exists(100));
 pass("same-generation public revocation refuses the old inspection ticket on both repair paths");
 resetApi();marker(100);report=sleepRecoveryInspect({});g_inputHostEpochMirror=100;assert(!sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}})["accepted"]);pass("new input Host epoch rejects old ticket");
 resetApi();marker(100);report=sleepRecoveryInspect({});marker(101);assert(!sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}})["accepted"]);assert(procs[101].calls==0);pass("new marker cannot be silently added to an inspected repair");
 resetApi();marker(100);report=sleepRecoveryInspect({});sgWriteFileAtomic(SG_SLEEP_LEASE_DIR+L"\\100.txt",sgReadFile(SG_SLEEP_LEASE_DIR+L"\\100.txt")+"|replacement=yes");assert(!sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}})["accepted"]);pass("changed marker content is fail-closed");
 resetApi();marker(100);marker(101,true);g_manualPausedPid=101;report=sleepRecoveryInspect({});receipt=sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}});window();assert(receipt["gameQueued"]&&procs[101].calls==0&&exists(101,true)&&g_manualPausedPid==101);pass("user repair excludes unrelated manual pause and preserves manual UI state");
 resetApi();marker(100);report=sleepRecoveryInspect({});marker(100,true);receipt=sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}});assert(!receipt.value("gameQueued",false)&&procs[100].calls==0);pass("manual pause inserted before acceptance prevents game repair");
 resetApi();marker(100);report=sleepRecoveryInspect({});sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}});marker(100,true);window();assert(procs[100].calls==0&&exists(100,true)&&exists(100));pass("manual pause inserted AFTER acceptance vetoes each user recovery attempt");
 resetApi();marker(100);fspath::remove(SG_SLEEP_LEASE_DIR+L"\\100.txt");report=sleepRecoveryInspect({});assert(!exists(100));receipt=sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}});assert(receipt["gameQueued"]&&exists(100));window();assert(!owner.markerOwned);pass("inspection never reconstructs missing marker; confirmed repair uses exact memory owner identity");
 resetApi();marker(100);fspath::remove(SG_SLEEP_LEASE_DIR+L"\\100.txt");report=sleepRecoveryInspect({});owner.powerGeneration=9;receipt=sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}});assert(!receipt["accepted"]&&!exists(100));pass("changed memory owner cannot authorize synthetic-marker reconstruction");
 resetApi();hostAlive=false;g_inputHostPrepared=false;report=sleepRecoveryInspect({});receipt=sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}});assert(receipt["flagsReconciled"]&&!receipt["inputQueued"]&&queuedInput.empty()&&!g_sgInSuspend&&!g_sgGameActuallySuspended);pass("stale flags reconcile without creating a dead or disabled input target");
 resetApi();marker(100);retry=true;report=sleepRecoveryInspect({});assert(!report["repair"]["allowed"]);retry=false;sgBeginWakeGameRecovery(7);report=sleepRecoveryInspect({});assert(!report["repair"]["allowed"]);pass("re-sleep and automatic pending recovery disable user repair");
 resetApi();marker(100);marker(101,true);report=sleepRecoveryInspect({});assert(report["repair"]["allowed"]);
 assert(sgBeginWakeGameRecovery(7));fixturePublicGameWakeAllowed=false;at(10000);
 assert(g_sgWakeRecoveryParked&&!g_sgWakeRecoveryPending);fixturePublicGameWakeAllowed=true;
 auto parkedRepair=sleepRecoveryRepair({{"inspectionToken",report["inspectionToken"]},{"confirmed",true}});
 assert(!parkedRepair["accepted"]&&g_sgWakeRecoveryParked&&fixtureNtDispatches.empty()&&queuedInput.empty());
 assert(!sleepRecoveryInspect({})["repair"]["allowed"]);
 sgNotifyParkedWakeGameRecovery();at(12500);
 assert(!sgWakeGameRecoveryHasWork()&&!owner.markerOwned&&!exists(100)&&!exists(101,true)&&fixtureOpenHandles==0);
 resetApi();for(int n=0;n<65;++n)marker(100+n);report=sleepRecoveryInspect({});assert(report["state"]["markerLimit"]&&!report["repair"]["allowed"]);pass("lease scanning is bounded and incomplete scan never authorizes repair");
 resetApi();procs[100]={};sgWriteFileAtomic(SG_SLEEP_LEASE_DIR+L"\\100.txt","pid=100|created=1234|created=5678|state=suspended|generation=7");report=sleepRecoveryInspect({});assert(!report["repair"]["allowed"]);pass("ambiguous persisted marker is retained and reported, never recovered");
 resetApi();std::string big(2*1024*1024+100,'x');sgWriteFileAtomic(SG_FACT_LOG,big);auto tail=SleepRecoveryApi::readTail(SG_FACT_LOG);assert(tail.bytes.size()==2*1024*1024&&tail.meta["truncated"]);pass("feedback log tails are byte bounded with explicit truncation evidence");
 resetApi();marker(100);report=sleepRecoveryInspect({});json fb={{"gameInput","broken"},{"guide","unknown"},{"bigPicture","start"},{"overlay","enabled"},{"note","owned fixture, no live devices"}};
 const std::string feedbackCurrent="CURRENT-FACT-EXPORT\n",feedbackPrevious="CANONICAL-PREVIOUS-FACT-EXPORT\n",feedbackLegacy="LEGACY-DOT-ONE-DISTINCT-FACT-EXPORT\n";
 sgWriteFileAtomic(SG_FACT_LOG,feedbackCurrent);sgWriteFileAtomic(SG_FACT_LOG+L".previous",feedbackPrevious);sgWriteFileAtomic(SG_FACT_LOG+L".1",feedbackLegacy);
 auto bundle=sleepRecoveryExport(fb);assert(bundle["ok"]&&!bundle["uploaded"]);auto dir=fspath::path(std::wstring(bundle["path"].get<std::string>().begin(),bundle["path"].get<std::string>().end()));
 // Use one stable string for iterators (separate get() temporaries would be undefined behavior).
 const auto pathText=bundle["path"].get<std::string>();dir=std::wstring(pathText.begin(),pathText.end());
 auto manifest=json::parse(sgReadFile((dir/L"manifest.json").wstring()));assert(!manifest["uploaded"]&&!manifest["healthVerified"]);
 assert(sgReadFile((dir/L"sleep-facts.log").wstring())==feedbackCurrent);
 assert(sgReadFile((dir/L"sleep-facts.log.previous").wstring())==feedbackPrevious);
 assert(sgReadFile((dir/L"sleep-facts.log.1").wstring())==feedbackLegacy);
 for(const char* file:{"sleep-facts.log","sleep-facts.log.previous","sleep-facts.log.1"}){
  const auto count=std::count_if(manifest["files"].begin(),manifest["files"].end(),[file](const json& row){return row.value("file","")==file;});assert(count==1);
  const auto row=std::find_if(manifest["files"].begin(),manifest["files"].end(),[file](const json& value){return value.value("file","")==file;});assert(row!=manifest["files"].end()&&row->value("available",false)&&row->value("saved",false));
 }
 auto diag=json::parse(sgReadFile((dir/L"diagnosis.json").wstring()));assert(diag["inspectionToken"].is_null());
 auto human=json::parse(sgReadFile((dir/L"operator-feedback.json").wstring()));assert(human["source"]=="operator-reported-not-automatic-verification");
 assert(procs[100].calls==0&&queuedInput.empty());auto another=sleepRecoveryExport(fb);assert(another["path"]!=bundle["path"]);pass("feedback uses unique local folder, no upload/credentials and separates manual claims from diagnostics");
 bool invalid=false;try{sleepRecoveryInspect({{"appid",4294967296ULL}});}catch(...){invalid=true;}assert(invalid);
 invalid=false;try{fb["gameInput"]="verified";sleepRecoveryExport(fb);}catch(...){invalid=true;}assert(invalid);pass("native AppID and manual feedback inputs are validated before work");
 json state={{"leaseCount",0},{"ownerPresent",false},{"inSuspend",true},{"gameSuspended",true},{"inputReady",true},{"steamAvailable",false}};
 auto findings=checks(state,{"{bad json}",R"({"event":"sleep-game-pause-skipped","details":{"alreadyPaused":true}})",R"({"event":"sleep-game-recovery-queued","details":{"targets":0}})"});
 assert(std::any_of(findings.begin(),findings.end(),[](const auto& v){return v["id"]=="historical-empty-recovery";}));
 assert(std::any_of(findings.begin(),findings.end(),[](const auto& v){return v["id"]=="game-input-unverified";}));pass("diagnostic findings distinguish historical clues, stale flags and unverified real input");
 {
  const json current={{"writerPid",8980},{"writerProcessCreation100ns","134415604140080546"},
                      {"generation",13862},{"inputEpoch",4},{"leaseCount",1}};
  const auto record=[](const char* event,unsigned seq,json details){
    details["generation"]=13862;
    return json{{"event",event},{"writerPid",8980},{"writerProcessCreation100ns","134415604140080546"},
                {"writerPowerGeneration",13862},{"writerSequence",seq},{"details",details}};
  };
  const auto has=[&](const char* id,std::initializer_list<json> records){
    std::vector<std::string> lines;
    for(const auto& r:records)lines.push_back(r.dump());
    const auto result=checks(current,lines);
    return std::any_of(result.begin(),result.end(),[&](const auto& item){return item["id"]==id;});
  };
  const auto applied=record("sleep-input-user-repair-result",1,{{"epoch",4},{"applied",true}});
  const auto denied=record("sleep-input-user-repair-result",2,{{"epoch",4},{"applied",false}});
  auto previous=applied;previous["writerProcessCreation100ns"]="134415604140080545";
  auto invalid=applied;invalid["details"].erase("applied");
  auto foreign=applied;foreign["writerPid"]=8981;
  auto oldPower=applied;oldPower["writerPowerGeneration"]=13861;
  assert(!has("input-refresh-applied",{previous,foreign,oldPower}));
  assert(!has("input-refresh-rejected",{invalid}));
  assert(has("input-refresh-applied",{applied,applied}));
  assert(has("input-refresh-rejected",{denied,applied,denied}));
  assert(!has("input-refresh-applied",{denied,applied}));
  auto conflict=denied;conflict["writerSequence"]=1;
  assert(!has("input-refresh-applied",{conflict,applied}));
  assert(!has("input-refresh-rejected",{applied,conflict}));
  auto otherEpoch=applied;otherEpoch["details"]["epoch"]=5;
  const auto otherEvent=record("power-broadcast",1,{{"code",7}});
  assert(!has("input-refresh-applied",{applied,otherEpoch}));
  assert(!has("input-refresh-applied",{otherEvent,applied,applied}));
  assert(!has("input-refresh-applied",{applied,oldPower}));
  assert(has("input-refresh-applied",{applied,previous,foreign}));
  assert(has("input-refresh-rejected",{otherEvent,applied,denied}));
  auto skip=record("sleep-game-pause-skipped",3,{{"alreadyPaused",true}});
  auto empty=record("sleep-game-recovery-queued",4,{{"targets",0}});
  assert(has("historical-empty-recovery",{skip,empty}));
  assert(!has("historical-empty-recovery",{skip,empty,record("other",3,json::object())}));
  assert(!has("historical-empty-recovery",{record("other",4,json::object()),skip,empty}));
  const json legacySkip={{"event","sleep-game-pause-skipped"},{"details",{{"alreadyPaused",true}}}};
  assert(!has("historical-empty-recovery",{legacySkip,empty}));
  empty["details"]["generation"]=13861;empty["writerPowerGeneration"]=13861;
  assert(!has("historical-empty-recovery",{skip,empty}));
  auto retained=record("sleep-game-recovery-complete",5,{{"retainedTargets",1}});
  auto done=record("sleep-game-recovery-complete",6,{{"retainedTargets",0}});
  assert(has("recovery-retained",{retained}));
  assert(!has("recovery-retained",{retained,record("other",5,json::object())}));
  assert(!has("recovery-retained",{retained,done,record("other",6,json::object())}));
  assert(!has("recovery-retained",{done,retained}));
  retained["writerProcessCreation100ns"]=nullptr;
  assert(!has("recovery-retained",{retained}));
 }

 // New context checks follow every pre-existing assertion in its original order.
 resetApi();assert(!g_inputHostMx.ownedByCurrentThread());
 {std::lock_guard<InputHostMutex> held(g_inputHostMx);assert(g_inputHostMx.ownedByCurrentThread());assert(!g_inputHostMx.try_lock());}
 assert(!g_inputHostMx.ownedByCurrentThread()&&g_inputHostMx.try_lock());g_inputHostMx.unlock();
 pass("actual production transaction mutex rejects recursive ownership and releases its memory owner");
 std::atomic<bool> requested{false},inFlight{true};
 {ymcc::inputHost::LifecycleClaimGuard complete(requested,inFlight);assert(inFlight.load());}
 assert(!inFlight.load()&&!requested.load());inFlight=true;
 try{ymcc::inputHost::LifecycleClaimGuard complete(requested,inFlight);throw std::runtime_error("owned claim fault");}catch(const std::runtime_error&){}
 assert(!inFlight.load()&&requested.load());
 pass("actual production memory claim guard retires ownership and retains pending work after an exception");
 for(int n=0;n<8;++n){resetApi();g_inputHostPowerAdmissionRevoked=true;g_xinputDiscoveryDirty=false;sensorRefreshCalls=0;
  std::string reason="sleep-repair-input:7:99";
  if(n==0)g_aiFanMockSession.isolated=true;if(n==1)g_exitRequested=true;if(n==2)g_powerLifecycle=PowerLifecycle::Suspending;
  if(n==3)g_inputReady=false;if(n==4)g_inputHostBoundPowerGeneration=0;if(n==5)reason="sleep-repair-input:8:99";
  if(n==6)reason="sleep-repair-input:7:0";if(n==7)reason="sleep-repair-input:7:99:extra";
  inputHostPerformSleepRepair(reason);assert(!facts.back().second["applied"]&&g_inputHostPowerAdmissionRevoked&&!g_xinputDiscoveryDirty&&sensorRefreshCalls==0);
 }
 pass("exact current native repair function refuses isolation exit power input missing binding and stale malformed generations");
 resetApi();g_sleepRecoveryAutoEnabled=true;g_sleepRecoveryAutoConfigEpoch=5;g_inputHostPowerAdmissionRevoked=true;sensorRefreshCalls=0;
 inputHostPerformSleepRepair("sleep-auto-input:7:99:4");assert(!facts.back().second["applied"]&&sensorRefreshCalls==0&&g_inputHostPowerAdmissionRevoked);
 inputHostPerformSleepRepair("sleep-auto-input:7:99:5");assert(facts.back().second["applied"]&&sensorRefreshCalls==1&&!g_inputHostPowerAdmissionRevoked);
 generation=8;inputHostPerformSleepRepair("sleep-auto-input:7:99:5");assert(!facts.back().second["applied"]&&sensorRefreshCalls==1);
 pass("current automatic configuration epoch and power generation gate the real repair function");
 resetApi();marker(100);report=sleepRecoveryInspect({});assert(!report["games"][0]["threadsKnown"]&&!report["games"][0]["allRunning"]&&!report["healthVerified"]);
 assert(procs[100].calls==0&&queuedInput.empty());
 pass("actual diagnostic query returns unknown at its unavailable OS port without fabricating running or input success");
 {
  auto& capture=SleepSteamRecovery::fixtureCapture;
  capture.generation=7;capture.configEpoch=9;capture.game={100,101};
  capture.request=std::make_shared<SleepSteamRecovery::CaptureRequest>();
  auto& client=capture.client;client.account=19;client.pid=23;client.created=42;client.root=L"fixture";
  auto& peer=SleepRecoveryAuto::state;peer.generation=7;peer.configEpoch=9;
  const bool pending=g_sleepRecoveryAutoPending.exchange(true);
  auto offer=[&](auto session){SleepRecoveryAuto::noteContactPeer(7,9,33,100,101,session,true);};
  auto other=client;other.created++;offer(other);
  other=client;other.account++;offer(other);
  other=client;other.root=L"other";offer(other);
  SleepRecoveryAuto::noteContactPeer(7,9,33,100,102,client,true);
  assert(!peer.contactPeerApp&&!peer.contactPeerComplete);
  SleepRecoveryAuto::noteContactPeer(7,9,33,100,101,client,false);
  assert(peer.contactPeerApp==33&&!peer.contactPeerComplete);
  SleepRecoveryAuto::noteContactPeer(7,9,34,100,101,client,true);
  assert(!peer.contactPeerComplete);
  offer(client);assert(peer.contactPeerComplete.has_value()&&!peer.listAttempted&&!peer.inputAttempted);
  capture={};peer={};g_sleepRecoveryAutoPending=pending;
  pass("Steam peer pacing rejects reused PID, wrong account, root, game birth and app; matching receipt is not an action");
 }
 SleepSteamRecovery::repeatedSuspendGeneration=7;SleepSteamRecovery::repeatedSuspendEpoch=9;
 sleepRecoveryAutoCloseSuspendEpisode();assert(SleepSteamRecovery::repeatedSuspendGeneration==0&&SleepSteamRecovery::repeatedSuspendEpoch==0);
 SleepSteamRecovery::repeatedSuspendGeneration=8;SleepSteamRecovery::repeatedSuspendEpoch=10;
 sleepRecoveryAutoArm(generation);assert(SleepSteamRecovery::repeatedSuspendGeneration==0&&SleepSteamRecovery::repeatedSuspendEpoch==0);
 pass("actual Steam episode memory close retains its mutex and resets both repeated-suspend identities");
 std::cout<<"NATIVE_API_CONTEXT_BOUNDARY "<<json({{"sourceFunctionExact",true},{"memoryMutexAndClaimExecuted",true},{"fullLifecycleQueueExecuted",false},{"actualEpisodeMemoryResetExecuted",true},{"realSteamExecuted",false},{"realThreadEnumeration",false}}).dump()<<"\n";

'''
# Steam-only automatic coordinator is covered in sleep_steam_only_selftest.py.

# Correct stable-path construction before compiling.
tests=tests.replace('auto dir=fspath::path(std::wstring(bundle["path"].get<std::string>().begin(),bundle["path"].get<std::string>().end()));','fspath::path dir;')
if args.identity_compatibility_only:
    tests=r'''
 SG_FACT_LOG=SG_DIR+L"\\sleep-facts.log";
 resetApi();g_steamSettingsObserver.publish(nullptr);
 const auto view=g_steamSettingsObserver.identityReadView();assert(!view.identitySnapshot());
 if(IDENTITY_COMPATIBILITY_INSPECT){
 auto report=sleepRecoveryInspect({});assert(report["ok"]&&!report["steam"]["ok"]&&report["steam"]["requestDispatched"]==false);
 assert(queuedInput.empty()&&procs.empty());
 pass("identity-compatibility actual inspect accepts an unknown immutable publication without Steam dispatch");
 }
 json fb={{"gameInput","unknown"},{"guide","unknown"},{"bigPicture","unknown"},{"overlay","unknown"},{"note","isolated identity compatibility"}};
 auto exported=sleepRecoveryExport(fb);auto pathText=exported["path"].get<std::string>();
 auto dir=fspath::path(std::wstring(pathText.begin(),pathText.end()));
 auto manifest=json::parse(sgReadFile((dir/L"manifest.json").wstring()));
 unsigned missing=0;for(const auto& row:manifest["files"])if(row.value("file","")=="steam-gameprocess.log"||row.value("file","")=="steam-controller.log"){
  assert(!row["available"]&&row["reason"]=="steam-root-unavailable");++missing;}
 assert(missing==2&&!manifest["uploaded"]&&!manifest["healthVerified"]);
 pass("identity-compatibility actual export lists unknown Steam root unavailable");
 auto receipt=std::make_shared<SleepApiIdentityFixture::Snapshot>();receipt->presence=0;receipt->rootReadError=ERROR_SUCCESS;
 receipt->registryRoot=SG_DIR+L"\\owned-steam-installation";receipt->accountReadError=ERROR_ACCESS_DENIED;
 fspath::create_directories(fspath::path(receipt->registryRoot)/L"logs");
 assert(sgWriteFileAtomic(receipt->registryRoot+L"\\logs\\gameprocess_log.txt","OWNED-GAMEPROCESS\n"));
 assert(sgWriteFileAtomic(receipt->registryRoot+L"\\logs\\controller.txt","OWNED-CONTROLLER\n"));
 g_steamSettingsObserver.publish(receipt);assert(view.identitySnapshot()==receipt);
 exported=sleepRecoveryExport(fb);pathText=exported["path"].get<std::string>();dir=std::wstring(pathText.begin(),pathText.end());
 assert(sgReadFile((dir/L"steam-gameprocess.log").wstring())=="OWNED-GAMEPROCESS\n");
 assert(sgReadFile((dir/L"steam-controller.log").wstring())=="OWNED-CONTROLLER\n");
 assert(receipt->session.root.empty()&&receipt->presence==0&&queuedInput.empty()&&procs.empty()&&apiFileHandles.empty());
 pass("identity-compatibility actual export copies owned logs from readable installation root with no Steam process");
 g_steamSettingsObserver.publish(nullptr);assert(!view.identitySnapshot());
 std::cout<<"SLEEP_API_IDENTITY_COMPATIBILITY "<<json({{"groups",passed},{"stage",IDENTITY_COMPATIBILITY_STAGE},{"actualApiHeader",true},{"isolatedPublisherMock",true},{"realPublisherExecuted",false},{"oldApiGroupsExecuted",0},{"oldWakeGroupsExecuted",0},{"realSteam",false},{"fullNative",false}}).dump()<<"\n";
 return 0;
'''
    tests=tests.replace('IDENTITY_COMPATIBILITY_INSPECT','true' if args.identity_compatibility_stage=='all' else 'false').replace('IDENTITY_COMPATIBILITY_STAGE',json.dumps(args.identity_compatibility_stage))
    tests=' try{\n'+tests+'\n}catch(const std::exception& e){std::cerr<<"IDENTITY_COMPATIBILITY_EXCEPTION "<<e.what()<<"\\n";return 2;}\n'
if args.api_only or args.identity_compatibility_only:
    start=' reset();marker(100);procs[100].threadTotal=54;'
    assert cpp.count(start)==1 and cpp.count(anchor)==1
    cpp=cpp.replace(start,' if(false){\n'+start,1).replace(anchor,' }\n'+anchor,1)
assert cpp.count(anchor)==1;cpp=cpp.replace(anchor,tests+'\n'+anchor,1)
cpp=cpp.replace('int wmain(int argc,wchar_t** argv){','int wmain(int argc,wchar_t** argv){std::cout<<std::unitbuf;')
source=out/'sleep_recovery_api_selftest.cpp';source.write_text(cpp,'utf-8')
vs=Path(r'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat');exe=out/'sleep_recovery_api_selftest.exe';cmd=out/'run-sleep-recovery-api.cmd'
toolchain_js='import {calibrationToolchainPreamble} from "./tools/fixtures/hc_reviewed_calibration/toolchain.mjs";process.stdout.write(calibrationToolchainPreamble(process.argv[1]));'
node=workspace/'Environment/Toolchains/nodejs/node-v22.14.0-win-x64/node.exe'
toolchain_prefix=subprocess.check_output([str(node) if node.is_file() else 'node','--input-type=module',
                                         '-e',toolchain_js,str(vs)],cwd=root,text=True,encoding='utf-8')
runtime_state=str(out/'owned-api-fixture-state')
if args.identity_compatibility_only:
    runtime_state='\\\\?\\'+runtime_state
journal_lib=' crypt32.lib' if '#include "sleep_legacy_resume_journal.h"' in cpp else ''
cmd.write_text(toolchain_prefix+f'cl /nologo /std:c++20 /utf-8 /EHsc /MT /W3 "{source}" /I"{root / "native"}" /I"{root / "deps/json"}" /Fo"{out / "sleep_recovery_api_selftest.obj"}" /Fe"{exe}" /link advapi32.lib ole32.lib shell32.lib{journal_lib}\r\nif errorlevel 1 exit /b 1\r\n"{exe}" "{runtime_state}"\r\n',encoding='ascii')
res=subprocess.run(['cmd.exe','/d','/c',str(cmd)],cwd=out,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
(out/'sleep-recovery-api-selftest.log').write_bytes(res.stdout)
print(res.stdout.decode('utf-8',errors='replace'))
print('Native fixture return:',res.returncode)
# The full-chain consumer fingerprints both binaries after this process exits.
if res.returncode == 0 and (args.api_only or args.identity_compatibility_only) and not args.retain_native_build:
    retire=scope['retire_native_wake_build']
    stem='sleep_recovery_api_selftest'
    linked=retire(p,workspace,out,stem=stem,linked_record=True)
    artifacts=retire(p,workspace,out,stem=stem,expected_executable=linked[0])+linked[1:]
    print(json.dumps({'removedBuildFiles':artifacts}))
raise SystemExit(res.returncode)
