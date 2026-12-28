import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
// Actual shared native exclusions and admission expression; synthetic candidates.
// No process launch/control, sensor reads, saved settings, or Steam requests.
import {extract as extractNative} from './fixtures/legion_motion_consumer/extract_main.mjs';
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import cp from 'node:child_process';import assert from 'node:assert/strict';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {bootFixtureChildEnvironment} from './boot_modes_fixture/harness.mjs';
const root=process.cwd();
const systemRules=fs.readFileSync('PowerControl/Sleep/system-blacklist.txt','utf8').split(/\r?\n/).map(s=>s.trim().toLowerCase());
for(const name of ['gpdkeyboardtools.exe','gpd.keyboardsrv.exe','gpdtool.exe','gpdtoolservice.exe'])
 assert.equal(systemRules.filter(rule=>rule===name).length,1,'Win5 system exclusion: '+name);
await withHwinfoFixtureOutput(process.env.YMCC_MONITOR_REPAIR_OUT,'process-exclusions',(out)=>{
 if(fs.readdirSync(out).length||/[%"\r\n]/.test(out))throw Error('Fresh ordinary fixture output required');
 const env=bootFixtureChildEnvironment(out);
const source=fs.readFileSync('native/main.cpp','utf8');
const literalRuleFile=path.join(root,'native/game_rule_literal.h'),literalRuleBytes=fs.readFileSync(literalRuleFile);
function extract(start){const i=source.indexOf(start);assert(i>=0,start);let depth=0,opened=false;for(let j=source.indexOf('{',i);j<source.length;++j){if(source[j]==='{'){depth++;opened=true}else if(source[j]==='}'&&--depth===0&&opened)return source.slice(i,j+1)}throw Error('Unclosed function '+start)}
const matcher=extract('static bool sgNamePatternMatches('),excludes=extract('static bool sgNameExcludedBy(');
const monitorRules=extract('static constexpr std::wstring_view nativeMonitorBlacklist[]');
const builtin='#include "game_application_catalog.h"\n#include <array>\n'+monitorRules+';\n'+extract('static bool nativeMonitorExcluded(');
const exclusion='(nativeMonitorExcluded(name) || sgNameExcludedBy(name, userExcludes))';
assert(source.replace(/\s+/g,' ').includes('whitelistMatch == whitelist.end() && '+exclusion));
const predicate='(!isWhitelisted && '+exclusion+')';
const rulesArray=extract('static constexpr const wchar_t* SG_BLACKLIST[]');
const reducedRules=extract('static constexpr auto SG_BLACKLIST_WITHOUT_MONITOR_DUPLICATES = []');
const scan=extractNative(source,'nativeScanGame').code;
const shortlist=scan.match(/memo\.withRows\(\[&\]\(const auto& rows\) \{[\s\S]*?candidates\.rank\(\);/g);
assert.equal(shortlist?.length,1,'expected one ordinary candidate pass');
const configuredScan=extractNative(source,'nativeScanGameConfiguredBest').code;
const configuredPass=configuredScan.match(/memo\.withRows\(\[&\]\(const auto& rows\) \{[\s\S]*?candidates\.rank\(\);/g);
assert.equal(configuredPass?.length,1,'expected one configured candidate pass');
const thresholds=[...source.matchAll(/^static const uint64_t\s+SG_(?:CAPTURE_)?MIN_WS\s*=[^;]+;/gm)];
assert.equal(thresholds.length,2);
const functions=['sgBaseName','sgNormalizeGameRule','sgExcludesFromText','sgExcludes','nativeIsConfiguredGameExe','nativeValveTargetStillValid','nativeValveReadCurrentTarget'];
const bodies=functions.map(symbol=>extractNative(source,symbol));
const structs=['NativeDetectedGame','NativeGameValveSnapshot'].map(symbol=>extractNative(source,symbol,'struct'));
const policyFiles=['PowerControl/Sleep/system-blacklist.txt','native/game_application_catalog.h','native/game_detection_blacklist_entries.h','native/game_library_blacklist_entries.h','native/monitor_identity.h','native/game_process_inventory.h','native/process_inventory.h'];
const policyPins=Object.fromEntries(policyFiles.map(p=>[p,crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')]));
const nativeRoot=path.join(root,'native').split(path.sep).join('/');
const workingSetBodies=['nativeGameDiscoveryReadWorkingSet','nativeGameDiscoveryWorkingSetHint','nativeGameDiscoveryWorkingSetBatch'].map(symbol=>extractNative(source,symbol));
const rulesCpp=String.raw`
#include <atomic>
#include <clocale>
#include <optional>
#include <mutex>
#include <sstream>
#include "${nativeRoot}/monitor_identity.h"
#include "${nativeRoot}/game_process_inventory.h"
namespace workingSetFixture {
 using namespace ymcc::gameInventory;
 namespace ev=ymcc::gameInventory::fallbackEvidence;
 static DWORD failAt,failCode,opened,closed,waits,memoryCalls,timeCalls;
 static ev::FailureStage fault;
 static std::atomic<unsigned> g_gameValveDetailQueries{};
 static bool tickCostEnabled(){return true;}
 struct PROCESS_MEMORY_COUNTERS { DWORD cb; SIZE_T WorkingSetSize; };
 using PROCESS_MEMORY_COUNTERS_EX=PROCESS_MEMORY_COUNTERS;
 HANDLE OpenProcess(DWORD rights,BOOL inherit,DWORD pid){
   assert(rights==(PROCESS_QUERY_LIMITED_INFORMATION|SYNCHRONIZE)&&!inherit);
   if(fault==ev::FailureStage::Open&&pid==failAt){SetLastError(failCode);return nullptr;}
   ++opened;return reinterpret_cast<HANDLE>(uintptr_t(pid));
 }
 BOOL CloseHandle(HANDLE h){assert(h&&closed<opened);++closed;return TRUE;}
 BOOL GetProcessMemoryInfo(HANDLE h,PROCESS_MEMORY_COUNTERS* m,DWORD){
   ++memoryCalls;
   if(fault==ev::FailureStage::Memory&&uintptr_t(h)==failAt){SetLastError(failCode);return FALSE;}
   m->WorkingSetSize=uintptr_t(h)*1024;return TRUE;
 }
 BOOL GetProcessTimes(HANDLE h,FILETIME* birth,FILETIME*,FILETIME*,FILETIME*){
   ++timeCalls;
   if(fault==ev::FailureStage::Times&&uintptr_t(h)==failAt){SetLastError(failCode);return FALSE;}
   birth->dwLowDateTime=fault==ev::FailureStage::Birth&&uintptr_t(h)==failAt?0:DWORD(uintptr_t(h))+50;
   return TRUE;
 }
 DWORD WaitForSingleObject(HANDLE h,DWORD timeout){
   assert(!timeout);
   if(fault==ev::FailureStage::Wait&&uintptr_t(h)==failAt){
     if(!failCode)return WAIT_OBJECT_0;
     SetLastError(failCode);return WAIT_FAILED;
   }
   return WAIT_TIMEOUT;
 }
 DWORD WaitForMultipleObjects(DWORD n,const HANDLE*,BOOL all,DWORD timeout){
   assert(!all&&!timeout&&n&&n<=16&&n==opened-closed);++waits;
   if(fault==ev::FailureStage::Wait&&opened==failAt){SetLastError(failCode);return WAIT_FAILED;}
   return WAIT_TIMEOUT;
 }
 #define GetProcessTimes workingSetFixture::GetProcessTimes
 ${workingSetBodies.map(b=>b.code).join('\n')}
 #undef GetProcessTimes
 void check(){
   using S=ev::FailureStage;
   std::vector<TopologyEntry> topology;
   for(DWORD id=1;id<=35;++id)topology.push_back({id,L"long-process-name-"+std::to_wstring(id),id+100ULL});
   auto run=[&](S stage,DWORD at,DWORD code){
     fault=stage;failAt=at;failCode=code;
     opened=closed=waits=memoryCalls=timeCalls=0;g_gameValveDetailQueries=0;
     ev::Capture capture;ev::Failure failure;capture.pendingFailure=&failure;ev::Scope scope(&capture);
     std::vector<OwnedEntry> rows{{99,L"untouched",7,8,9}};
     auto input=topology;
     if(stage==S::Name)input.at(at-1).name.clear();
     SetLastError(1234);
     const auto status=nativeGameDiscoveryWorkingSetBatch(input,rows);
     assert(GetLastError()==1234&&opened==closed&&memoryCalls==g_gameValveDetailQueries.load());
     assert(status.complete==(stage==S::None)&&failure.stage==stage);
     if(!status.complete){
       assert(opened==at-(stage==S::Open)&&memoryCalls==opened-(stage==S::Name));
       assert(timeCalls==memoryCalls-(stage==S::Memory));
       assert(status.invalidOpenPid==(stage==S::Open&&code==ERROR_INVALID_PARAMETER?at:0));
       assert(rows.size()==1&&rows[0].pid==99&&rows[0].name==L"untouched");
       if(stage!=S::Wait)assert(failure.pid==at&&failure.sequence==at+100ULL);
       assert(failure.code==code);return;
     }
     assert(rows.size()==35&&waits==3&&opened==35);
     input.clear();
     for(size_t i=0;i<rows.size();++i){
       const auto& r=rows[i];assert(r.pid==i+1&&r.name==topology[i].name&&r.sequence==i+101);
       assert(r.workingSet==(i+1)*1024&&r.processCreated==i+51);
     }
   };
   for(DWORD at:{1u,16u,17u,35u}){
     run(S::Open,at,ERROR_ACCESS_DENIED);run(S::Open,at,ERROR_INVALID_PARAMETER);
     run(S::Name,at,0);run(S::Memory,at,5);run(S::Times,at,5);run(S::Birth,at,0);
   }
   run(S::Wait,16,5);run(S::Wait,35,5);run(S::None,0,0);
   OwnedEntry single{};
   assert(nativeGameDiscoveryWorkingSetHint(topology.front(),single)==WorkingSetRead::Read);
   assert(single.name==topology.front().name&&single.processCreated==51&&opened==closed);
   // Fail before the live topology check. The foreground reader retains
   // neither partial rows nor a pointer to an earlier diagnostic owner.
   for(const auto stage:{S::Open,S::Memory,S::Times,S::Birth,S::Wait}){
     for(const DWORD code:{DWORD(0),DWORD(ERROR_ACCESS_DENIED)}){
       if(!code&&stage!=S::Wait&&stage!=S::Birth)continue;
       if(code&&stage==S::Birth)continue;
       for(const bool enabled:{false,true}){
         ev::Capture capture;ev::Failure outer{},failure{};
         capture.pendingFailure=&outer;
         ev::Scope observation(enabled?&capture:nullptr);
         fault=stage;failAt=5;failCode=code;
         opened=closed=waits=memoryCalls=timeCalls=0;g_gameValveDetailQueries=0;
         std::vector<OwnedEntry> result{{99,L"untouched",7,8,9}};
         ymcc::processInventory::Snapshot before;
         std::vector<OwnedEntry> previous;
         SetLastError(1234);
         {
           ev::FailureScope target(ev::current,failure);
           assert(!refreshForegroundWorkingSets(topology,previous,nativeGameDiscoveryWorkingSetHint,before,result));
           assert(GetLastError()==1234);
           if(enabled)ev::fail(S::Name,0,12,112);
         }
         assert(capture.pendingFailure==&outer&&outer.stage==S::None);
         assert(failure.stage==(enabled?stage:S::None));
         if(enabled)assert(failure.code==code&&failure.pid==5&&failure.sequence==105);
         assert(result.size()==1&&result[0].pid==99&&opened==closed&&opened==5-(stage==S::Open));
         assert(memoryCalls==opened&&timeCalls==memoryCalls-(stage==S::Memory));
         assert(g_gameValveDetailQueries==memoryCalls);
       }
     }
   }
   ev::Capture capture;ev::Failure outer{},inner{};
   capture.pendingFailure=&outer;
   try{ev::FailureScope nested(&capture,inner);throw 1;}catch(int){}
   assert(capture.pendingFailure==&outer);
   fault=S::None;
 }
}
${rulesArray};
${reducedRules}();
static std::wstring selfBase=L"yemancc";
static std::wstring sgSelfBase(){return selfBase;}
// Only ASCII is used in the synthetic rule-file inputs.
static std::wstring U2W(const std::string& s){return {s.begin(),s.end()};}
static const std::wstring SG_GAME_SYSTEM_BLACKLIST=L"system",SG_GAME_PLAYER_BLACKLIST=L"player";
static std::string playerRules;
static std::string sgReadGameRulesText(const std::wstring& p){return p==SG_GAME_PLAYER_BLACKLIST?playerRules:std::string{};}
${bodies.slice(0,5).map(b=>b.code).join('\n')}
enum class NativeGameDiscoveryState { Complete, Pending, Unavailable };
${structs.map(b=>b.code).join('\n')}
static NativeGameValveSnapshot g_gameValveTarget;
static std::mutex g_gameValveMx,g_gameRulesMx;
static std::atomic<unsigned long long> g_gameRulesEpoch{1};
static std::vector<std::wstring> explicitWhitelist;
static std::vector<std::wstring> sgGameWhitelist(){return explicitWhitelist;}
static std::vector<std::wstring> nativeConfiguredGameExes(){return {};}
static void nativeRefreshGameRulesEpochFromDiskLocked(){}
${thresholds.map(m=>m[0]).join('\n')}
static void checkRuleSnapshot(){
 using Rows=std::vector<std::wstring>;
 using Lease=std::shared_ptr<const Rows>;
 auto read=[](const std::string& text){
   Lease lease;
   auto owned=sgExcludesFromText(text,"player.exe",&lease);
   if(lease)return lease;
   return std::make_shared<const Rows>(std::move(owned));
 };
 const auto cold=read("one.exe"), first=read("one.exe"), hit=read("one.exe");
 assert(*cold==*first&&hit==first);
 auto complete=sgExcludesFromText("one.exe","player.exe");
 assert(complete.size()>hit->size());
 complete.clear();
 assert(read("one.exe")==hit);
 const auto replacement=read("two.exe");
 assert(replacement!=hit&&replacement->at(replacement->size()-2)==L"two");
 assert(hit->at(hit->size()-2)==L"one");
 const auto warm=read("two.exe");
 selfBase=L"other";
 auto renamed=read("two.exe");
 assert(renamed!=warm&&renamed->at(SG_BLACKLIST_WITHOUT_MONITOR_DUPLICATES.second)==selfBase);
 selfBase=L"yemancc";
}
static void checkBatchRules(){
 using namespace ymcc::gameInventory;
 std::vector<std::wstring> patterns{L"@exe:two.exe.exe",L"@exe:bad",L"abc*",L"c?3",L"游戏",L""};
 for(int i=0;i<58;++i) patterns.push_back(L"entry"+std::to_wstring(i));
 // Find two different names routed to the same exact-name bucket.
 std::vector<std::wstring> buckets(patterns.size());
 std::wstring first,second;
 for(unsigned i=0;i<=patterns.size();++i){
   auto name=L"collision"+std::to_wstring(i);
   auto& prior=buckets[std::hash<std::wstring_view>{}(name)%patterns.size()];
   if(!prior.empty()){first=prior;second=name;break;}
   prior=name;
 }
 assert(!first.empty()&&!second.empty());
 patterns[6]=first;
 patterns[7]=second;
 std::vector<std::wstring> none;
 const RuleKeyView rules{none,patterns,none};
 unsigned calls=0;
 auto match=[&](const std::wstring& name,const std::wstring& rule){++calls;return sgNamePatternMatches(name,rule);};
 for(int i=0;i<8;++i)assert(!rules.whiteNames.contains(L"absent",match));
 calls=0;
 assert(rules.whiteNames.contains(first,match)&&rules.whiteNames.contains(second,match)&&calls==0);
 for(const auto* probe:{L"",L"abcde",L"two.exe",L"two",L"ck3",L"@exe:bad",L"游戏",L"entry57",L"absent"})
    assert(rules.whiteNames.contains(probe,match)==sgNameExcludedBy(probe,patterns));
 assert(!rules.excludedNames.contains(first,match));
 const RuleKeyView brief{none,patterns,none};
 calls=0;
 for(int i=0;i<12;++i)assert(!brief.whiteNames.contains(L"absent",match,11-i));
 assert(calls==12*patterns.size());
 auto changed=patterns;
 changed[6]=L"updated";
 const RuleKeyView next{none,changed,none};
 assert(!next.whiteNames.contains(first,match)&&next.whiteNames.contains(L"updated",match));
}
static void checkShortlist(){
 using namespace ymcc::gameInventory;
 const std::vector<std::wstring> names{L"",L"ab",L"游戏",L"abc.exe",std::wstring(64,L'x')};
 const ConfiguredLengths lengths(names);
 assert(!lengths.possible(L"longprocess.exe"));
 for(const auto& stem:names){
    for(const auto* prefix:{L"",L"C:\\目录\\",L"custom/game/"})
     for(const auto* suffix:{L"",L".Exe",L".EXE"}){
        const auto raw=prefix+stem+suffix;
        const auto normalized=nativeIdentityNormalizeNameView(raw);
        if(nativeIsConfiguredGameExe(normalized,names))assert(lengths.possible(raw));
     }
 }
 assert(lengths.possible(L"AB.eXe"));
 assert(lengths.possible(std::wstring(66,L'y'))); // mask collision never authorizes
 assert(!nativeIsConfiguredGameExe(std::wstring(66,L'y'),names));
 const std::vector<std::wstring> whitelist{L"yes",L"steam",L"msi center *",L"externalcontroller*",L"commandcenter",L"gpd*"}, configuredGameExes{L"cfg",L"ban",L"steam"}, userExcludes{L"ban",L"yes"};
 const RuleKeyView rules{userExcludes,whitelist,configuredGameExes};
 Memo memo;
 const auto add=[&](DWORD id,const wchar_t* name,SIZE_T ws){memo.rows.push_back({id,name,ws,id+100ULL,id+200ULL});};
 add(70001,L"foo.exe",SG_MIN_WS-1);
 add(70002,L"foo.exe",SG_MIN_WS);
 add(70003,L"yes.exe",SG_CAPTURE_MIN_WS-1);
 add(70004,L"yes.exe",SG_CAPTURE_MIN_WS);
 add(70005,L"cfg.exe",0);
 add(70006,L"ban.exe",SG_MIN_WS);
 add(70007,L"ban.exe",0);
 add(70008,L"steam.exe",0);
 add(70009,L"FOO.EXE",SG_MIN_WS+1);
 add(70010,L"noo.exe",SG_MIN_WS-1);
 add(70011,L"yes.exe",SG_CAPTURE_MIN_WS);
 add(70012,L"MSI Center M.exe",SG_MIN_WS*10);
 add(70013,L"ArmouryCrateSE.exe",SG_MIN_WS*10);
 add(70015,L"ExternalControllerHelper.exe",SG_MIN_WS*10);
 add(70014,L"CommandCenter.exe",SG_MIN_WS*10);
 add(70016,L"GPDKeyboardTools.EXE",SG_MIN_WS*10);
 add(70017,L"GPD.KeyboardSrv.exe",SG_MIN_WS*10);
 add(70018,L"GPDTool.exe",SG_MIN_WS*10);
 add(70019,L"GPDToolService.exe",SG_MIN_WS*10);
 auto verify=[&](){
 {
 Candidates candidates;
 ${shortlist[0]}
 const DWORD expected[]={70005,70008,70004,70011,70009,70002};
 assert(candidates.ranked.size()==std::size(expected));
 for(size_t i=0;i<std::size(expected);++i){
    const auto& hint=candidates.ranked[i];
    assert(hint.pid==expected[i]&&hint.group==i/2);
    assert(hint.snapshotBirth==hint.pid+100ULL&&hint.snapshotSequence==hint.pid+200ULL);
 }
 }
 {
    Candidates candidates;
    ${configuredPass[0]}
    const DWORD expectedConfigured[]={70006,70005,70007,70008};
    assert(candidates.ranked.size()==std::size(expectedConfigured));
    for(size_t i=0;i<std::size(expectedConfigured);++i){
       const auto& hint=candidates.ranked[i];
       assert(hint.pid==expectedConfigured[i]&&hint.group==0);
       assert(hint.snapshotBirth==hint.pid+100ULL&&hint.snapshotSequence==hint.pid+200ULL);
    }
 }
 };
 verify();
 auto source=std::make_shared<ymcc::processInventory::DetailSnapshot>();
 for(const auto& row:memo.rows){
    source->rows.push_back({row.pid,row.name,row.workingSet,row.processCreated});
    memo.topology.push_back({row.pid,row.name,row.sequence});
 }
 memo.detailSource=source;
 verify();
 const auto& first=source->rows.front();
 auto mismatch=first;
 mismatch.name=L"FOO.exe";
 assert(sequenceFor(mismatch,memo.topology)==0);
 mismatch.pid=99999;
 assert(sequenceFor(mismatch,memo.topology)==0);
 assert(sequenceFor(first,{})==0);
 assert(sequenceFor(memo.rows.front(),{})==first.pid+200ULL);
 // A mismatched sequence must fail before the live post-read topology query.
 std::vector<OwnedEntry> refreshed;
 const auto wrongSequence=[](const TopologyEntry& entry,OwnedEntry& out){
    out={entry.pid,entry.name,1,entry.pid+100ULL,entry.sequence+1};
    return WorkingSetRead::Read;
 };
 const ymcc::processInventory::Snapshot emptyBasic;
 assert(!refreshForegroundWorkingSets(memo.topology,source->rows,wrongSequence,emptyBasic,refreshed));
 assert(!refreshForegroundWorkingSets(memo.topology,memo.rows,wrongSequence,emptyBasic,refreshed));
 assert(refreshed.empty());
 memo.clearRows();
 assert(!memo.detailSource&&memo.rows.empty());
}
static DWORD sessionForTarget=7;
static ULONGLONG actualCreation=0;
static NativeDetectedGame targetIdentity;
namespace fakeOs {
 static unsigned nameChecks=0,workingSetQueries=0;
 static SIZE_T workingSetBytes=0;
 static bool sgNameExcludedBy(const std::wstring& name,const std::vector<std::wstring>& patterns){++nameChecks;return ::sgNameExcludedBy(name,patterns);}
 struct PROCESS_MEMORY_COUNTERS { SIZE_T cb; SIZE_T WorkingSetSize; };
 using PROCESS_MEMORY_COUNTERS_EX=PROCESS_MEMORY_COUNTERS;
 DWORD GetCurrentProcessId(){return 77;}
 BOOL ProcessIdToSessionId(DWORD pid,DWORD* out){*out=pid==77?7:sessionForTarget;return TRUE;}
 HANDLE OpenProcess(DWORD,BOOL,DWORD){++workingSetQueries;return reinterpret_cast<HANDLE>(1);}
 BOOL GetProcessMemoryInfo(HANDLE,PROCESS_MEMORY_COUNTERS* memory,DWORD){memory->WorkingSetSize=workingSetBytes;return TRUE;}
 BOOL CloseHandle(HANDLE){return TRUE;}
 static bool focusQueryProcessIdentity(DWORD pid,std::wstring* p,ULONGLONG* created){if(pid!=targetIdentity.pid)return false;*p=targetIdentity.path;*created=actualCreation;return true;}
 ${bodies.slice(5).map(b=>b.code).join('\n')}
}
static void publishSyntheticTarget(const wchar_t* path){
 g_gameValveTarget={};
 g_gameValveTarget.game.pid=5732;
 g_gameValveTarget.game.processCreated=134396567340745940ULL;
 g_gameValveTarget.game.name=sgBaseName(path);
 g_gameValveTarget.game.path=path;
 g_gameValveTarget.rulesEpoch=1;
 g_gameValveTarget.generation=9;
 g_gameValveTarget.identityGeneration=8;
 targetIdentity=g_gameValveTarget.game;
 actualCreation=targetIdentity.processCreated;
}
static json storePauseAdmissions(){
 json result=json::array();
 const auto check=[&](const char* name,bool pass){result.push_back({{"name",name},{"pass",pass}});};
 publishSyntheticTarget(L"C:/Program Files/WindowsApps/B9ECED6F.ASUSCommandCenter_3.1.8.0_x64__qmba6cd70vzyy/CommandCenter.exe");
 check("ROG Command Center cannot be a sleep pause target",!fakeOs::nativeValveReadCurrentTarget());
 explicitWhitelist={L"commandcenter"};
 check("a saved whitelist cannot revive the ROG frontend",!fakeOs::nativeValveReadCurrentTarget());
 for(const auto* path:{L"D:/SteamLibrary/steamapps/common/DSX/Main_v3_Beta/DSX.exe",
     L"D:/DSX/DSX.Steam.EXE",L"D:/DSX/DSX.Engine.Tray.Windows.exe"}){
    publishSyntheticTarget(path);
    explicitWhitelist={sgBaseName(path)};
    check("saved DSX membership cannot revive a controller utility",!fakeOs::nativeValveReadCurrentTarget());
    explicitWhitelist={L"dsx*"};
    check("wildcard cannot revive a DSX tool",!fakeOs::nativeValveReadCurrentTarget());
 }
 for(const auto* path:{L"C:/Apps/红果短剧.exe",L"C:/Apps/红果免费短剧.exe",L"C:/Apps/HongGuo.exe",
                       L"C:/Apps/HongGuoDuanJu.EXE",L"C:/Apps/hongguo-desktop.exe",L"C:/Apps/hongguo-player.exe"}){
    publishSyntheticTarget(path);
    const auto stem=sgBaseName(path);
    explicitWhitelist.clear();
    check("short drama is not a game or monitor target",nativeMonitorExcluded(stem)&&!fakeOs::nativeValveReadCurrentTarget());
    explicitWhitelist={stem};
    check("short drama cannot be restored by saved membership",!fakeOs::nativeValveReadCurrentTarget());
    explicitWhitelist={L"*"};
    check("short drama cannot be restored by wildcard",!fakeOs::nativeValveReadCurrentTarget());
 }
 publishSyntheticTarget(L"D:/Games/HongGuo-Racing.exe");
 check("unrelated game with a similar prefix remains eligible",fakeOs::nativeValveReadCurrentTarget());
 for(const auto* image:{L"C:/Program Files (x86)/GamePad Digital/GPDKeyboardAssistantTool/GPDKeyboardTools.EXE",
                        L"GPD.KeyboardSrv.exe",L"GPDTool.exe",L"GPDToolService.exe"}){
    publishSyntheticTarget(image);
    const auto stem=sgBaseName(image);
    explicitWhitelist.clear();
    check("Win5 utility has both exact built-in exclusions",nativeMonitorExcluded(stem)&&
       std::count(std::begin(SG_BLACKLIST),std::end(SG_BLACKLIST),stem)==1&&!fakeOs::nativeValveReadCurrentTarget());
    explicitWhitelist={stem};
    check("Win5 saved helper whitelist cannot capture FPS",!fakeOs::nativeValveReadCurrentTarget());
    auto saved=g_gameValveTarget;
    saved.game.customConfigured=saved.game.whitelisted=true;
    saved.game.whitelistRule=stem;
    check("Win5 retained custom plus whitelisted utility is revoked",
       !fakeOs::nativeValveTargetStillValid(saved,{},explicitWhitelist,{stem}));
    explicitWhitelist={L"gpd*"};
    check("Win5 wildcard cannot restore helper",!fakeOs::nativeValveReadCurrentTarget());
 }
 publishSyntheticTarget(L"D:/Games/GPDKeyboardTools-Racing.exe");
 check("GPD lookalike game remains eligible",fakeOs::nativeValveReadCurrentTarget());
 explicitWhitelist={L"zenlesszonezero",L"gpdkeyboardtools"};
 publishSyntheticTarget(L"D:/Games/ZenlessZoneZero.exe");
 check("Win5 real game can still own the target",fakeOs::nativeValveReadCurrentTarget());
 publishSyntheticTarget(L"C:/Program Files/360/360Safe/safemon/360Tray.EXE");
 explicitWhitelist.clear();
 check("tray is not a game even with no rule file",!fakeOs::nativeValveReadCurrentTarget());
 explicitWhitelist={L"360tray"};
 check("archived 360tray whitelist cannot pause background updates",!fakeOs::nativeValveReadCurrentTarget());
 explicitWhitelist={L"360*"};
 check("wildcard cannot revive the tray",!fakeOs::nativeValveReadCurrentTarget());
 publishSyntheticTarget(L"D:/Games/360Tray-Racing.exe");
 check("a similarly named game stays eligible",fakeOs::nativeValveReadCurrentTarget());
 explicitWhitelist={L"dsx*"};
 publishSyntheticTarget(L"D:/Games/DSX-Racing.exe");
 check("DSX lookalike game retains whitelist precedence",fakeOs::nativeValveReadCurrentTarget());
 explicitWhitelist.clear();
 publishSyntheticTarget(L"D:/GAME/LittleKittyBigCity/Little Kitty, Big City.exe");
 check("ROG foreground game remains eligible for sleep pause",fakeOs::nativeValveReadCurrentTarget());
 publishSyntheticTarget(L"D:/Games/CommandCenter-Racing.exe");
 check("ROG exclusion is an exact basename",fakeOs::nativeValveReadCurrentTarget());
 publishSyntheticTarget(L"C:/Program Files/WindowsApps/Microsoft.GamingApp_2701.1001.26.0_x64__8wekyb3d8bbwe/XboxPcApp.Exe");
 check("stock game rules reject the retained Xbox store target",!fakeOs::nativeValveReadCurrentTarget());
 explicitWhitelist={L"xboxpcapp"};
 check("explicit whitelist retains precedence for the same identity",fakeOs::nativeValveReadCurrentTarget());
 ++actualCreation;
 check("an explicit entry cannot admit reused PID with changed birth",!fakeOs::nativeValveReadCurrentTarget());
 explicitWhitelist.clear();
 publishSyntheticTarget(L"C:/Program Files/WindowsApps/Microsoft.GamingApp/XboxPcAppFT.exe");
 check("existing Xbox FT exclusion is retained",!fakeOs::nativeValveReadCurrentTarget());
 publishSyntheticTarget(L"D:/Games/xboxpcapp-adventure.exe");
 NativeDetectedGame matched;unsigned long long generation=0;
 const bool accepted=fakeOs::nativeValveReadCurrentTarget(&matched,&generation);
 check("exact-name rule keeps a similarly named independent game and its identity",accepted&&matched.pid==5732&&matched.processCreated==134396567340745940ULL&&generation==9);
 sessionForTarget=8;
 check("other logon session cannot consume that game lease",!fakeOs::nativeValveReadCurrentTarget());
 sessionForTarget=7;
 playerRules="xboxpcapp-adventure";
 check("existing player exclusion still applies",!fakeOs::nativeValveReadCurrentTarget());
 g_gameValveTarget.game.whitelisted=true;
 fakeOs::nameChecks=0;
 const bool whitelisted=fakeOs::nativeValveTargetStillValid(g_gameValveTarget,{}, {L"xboxpcapp-*"}, {});
 check("retained whitelist is matched once without reading the working set",whitelisted&&fakeOs::nameChecks==1&&fakeOs::workingSetQueries==0);
 fakeOs::nameChecks=0;fakeOs::workingSetBytes=SG_MIN_WS-1;
 const bool below=fakeOs::nativeValveTargetStillValid(g_gameValveTarget,{}, {}, {});
 check("removed whitelist still checks working set without rescanning the list",!below&&fakeOs::nameChecks==2&&fakeOs::workingSetQueries==1);
 fakeOs::workingSetBytes=SG_MIN_WS;
 check("removed whitelist keeps the exact ordinary working-set threshold",fakeOs::nativeValveTargetStillValid(g_gameValveTarget,{}, {}, {})&&fakeOs::workingSetQueries==2);
 return result;
}`;
const code=`#include <algorithm>\n#include <string>\n#include <vector>\n#include <iostream>\n#include <cassert>\n#include <fstream>\n#include "${root.replaceAll('\\','/')}/deps/json/json.hpp"\nusing json=nlohmann::json;\n#include "${root.replaceAll('\\','/')}/native/monitor_frame_output.h"\n#include "${root.replaceAll('\\','/')}/native/game_rule_literal.h"\n${matcher}\n${excludes}\n${builtin}\n${rulesCpp}\nint main(int argc,char**argv){assert(argc==2);json checks=json::array();
 const auto denied=[&](const std::wstring&name,bool isWhitelisted,const std::vector<std::wstring>&userExcludes){return ${predicate};};
 for(const auto*name:{L"cl",L"clang",L"clang-cl",L"clang++",L"gcc",L"g++",L"cc1",L"cc1plus",L"link",L"lld",L"lld-link",L"ld",L"rustc",L"msbuild",L"cmake",L"ninja",L"python3",L"python3.13",L"python3.13t",L"python3.14",L"pythonw3.13",L"python",L"pythonw",L"node",L"dotnet"}){assert(denied(name,false,{}));assert(!denied(name,true,{}));}
 checks.push_back("Known build/interpreter processes are rejected by the actual shared predicate; explicit whitelist keeps precedence");
 for(auto name:ymcc::gameApplications::kOemFrontendIndex.first){
   assert(denied(std::wstring(name),false,{}));
   assert(std::count(std::begin(SG_BLACKLIST),std::end(SG_BLACKLIST),name)==1);
 }
 assert(!denied(L"ayaspace-racing",false,{}));
 checks.push_back("OEM UI cannot outrank games including with an old MSI Center wildcard, similar games remain eligible");
 for(const auto* exe:{L"DSX.exe",L"DSX.Steam.EXE",L"DSX.Engine.Tray.Windows.exe"}){
   const auto stem=sgBaseName(exe);
   assert(denied(stem,false,{})&&!denied(stem,true,{}));
   assert(std::count(std::begin(SG_BLACKLIST),std::end(SG_BLACKLIST),stem)==1);
 }
 assert(!denied(L"dsx-racing",false,{})&&!denied(L"dsx.steam.game",false,{}));
 checks.push_back("Exact DSX base list; effective whitelist veto tested through the live-target reader");
 const auto accelerator=sgBaseName(L"Steam++.EXE");
 assert(accelerator==L"steam++" && denied(accelerator,false,{}) && !denied(accelerator,true,{}) && !denied(L"metaphor",false,{}));
 assert(std::count(std::begin(SG_BLACKLIST),std::end(SG_BLACKLIST),accelerator)==1);
 assert(!denied(L"steam++game",false,{}));
 checks.push_back("RC71L Steam++ cannot displace METAPHOR by working set, explicit whitelist remains authoritative");
 {
  using namespace ymcc::gameInventory;
  using Row = ymcc::processInventory::Entry;
  Memo memo;
  auto old = std::make_shared<ymcc::processInventory::Snapshot>();
  old->rows = {{20,L"old",1,5},{0,L"",2,0},{10,L"game",3,4}};
  memo.rawOrder = orderFreshRows(memo,old->rows);
  memo.rawSource = old;
  auto checkOrder = [&](const std::vector<Row>& rows) {
   std::vector<const Row*> reference;
   for (const auto& row:rows) reference.push_back(&row);
   std::sort(reference.begin(),reference.end(),[](const Row* a,const Row* b){return a->pid<b->pid;});
   assert(orderFreshRows(memo,rows)==reference);
  };
  auto rows=old->rows;
  rows[0]={20,L"new",90,6};
  checkOrder(rows);
  std::swap(rows[0],rows[2]); checkOrder(rows);
  rows[2].pid=10; checkOrder(rows);
  rows.pop_back(); checkOrder(rows); checkOrder({});
  checks.push_back("PID sorting uses fresh rows across PID reuse, reordering, ties and exits");
 }
 assert(denied(L"optiscalerclient",false,{}));assert(!denied(L"optiscalerclient",true,{}));assert(!denied(L"optiscaler-adventure",false,{}));
 checks.push_back("Optiscaler Client is a tool; an explicit whitelist and unrelated similarly named games keep the shared policy");
 for(const auto*name:{L"cyberpunk2077",L"ace7game",L"eldenring",L"ff7rebirth",L"my-custom-game",L"clangame",L"pythonquest",L"link-adventure"})assert(!denied(name,false,{}));
 checks.push_back("Actual game stems and similarly prefixed custom names remain candidates");
 assert(denied(L"cyberpunk2077",false,{L"cyberpunk*"}));assert(!denied(L"cyberpunk2077",true,{L"cyberpunk*"}));
 checks.push_back("Existing user exclusions and explicit whitelist behavior stay intact");
 // Reproduce the observed large-build-worker competition using the actual
 // predicate. Working-set ordering is a synthetic model, not a live scanner.
 struct Candidate{const wchar_t*name;unsigned memory;};std::vector<Candidate> candidates{{L"cl",8192},{L"python3.13",4096},{L"cyberpunk2077",2048}};const wchar_t*best=nullptr;unsigned memory=0;for(const auto&v:candidates)if(!denied(v.name,false,{})&&v.memory>memory){best=v.name;memory=v.memory;}assert(best&&std::wstring(best)==L"cyberpunk2077");
 checks.push_back("Observed compiler/interpreter names cannot displace a real game solely through a large working set");
 ymcc::monitorframe::Output frames;const unsigned long long at=1700000000000ULL;
 frames.bind(77,99);frames.hardware(at/1000,120,80,10,30,"cyberpunk2077",at,8.333,1000);assert(!frames.packet(at).is_null());
 for(const auto*name:{L"cl",L"python3.13"}){const bool reject=denied(name,false,{});frames.bind(reject?0:88,reject?0:100);frames.hardware(at/1000,120,80,10,30,"compiler",at,8.333,1000);assert(frames.packet(at).is_null());}
 frames.bind(77,99);frames.hardware(at/1000+1,120,80,10,30,"cyberpunk2077",at+1000,8.333,1000);assert(frames.packet(at+1000)["fps"]==120);
 checks.push_back("Shared exclusion plus actual FPS Output clears compiler-associated data and admits a genuine game afterward");
 checkRuleSnapshot();
 checks.push_back("Immutable valve exclusions survive replacement; mutable full lists, self changes and same-length edits stay independent");
 checkBatchRules();
 checks.push_back("Batch lookup verifies exact names, collisions, tags, globs, short scans and independent rule sets");
 checkShortlist();
 workingSetFixture::check();
 checks.push_back("Same-name thresholds, same-length collisions, custom and whitelist priorities preserve PID ranking and birth");
 const auto sleepTargetAdmission=storePauseAdmissions();
 for(const auto& row:sleepTargetAdmission)if(row.at("pass")!=true)std::cerr<<"FAIL "<<row.dump()<<std::endl;
 const bool ok=std::all_of(sleepTargetAdmission.begin(),sleepTargetAdmission.end(),[](const auto& row){return row.at("pass")==true;});
 json result={{"ok",ok},{"checks",checks},{"sleepTargetAdmission",sleepTargetAdmission},{"scope","Extracted shared rules, game selection reader and identity validation; OS process ports and rule storage synthetic."}};
 std::ofstream(argv[1])<<result.dump(2);std::cout<<"Shared game exclusions: "<<checks.size()<<" original cases and "<<sleepTargetAdmission.size()<<" sleep target cases\\n";
 return ok?0:26;
}`;
fs.writeFileSync(path.join(out,'process-exclusions.cpp'),code);
fs.writeFileSync(path.join(out,'build-process-exclusions.cmd'),calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat',{boundInheritedPath:true})+`cl /nologo /std:c++20 /utf-8 /EHsc /W4 /DNOMINMAX /DUNICODE /D_UNICODE "${out}/process-exclusions.cpp" /I"${nativeRoot}" /Fo"${out}/process-exclusions.obj" /Fe"${out}/process-exclusions.exe"\r\nif errorlevel 1 exit /b 1\r\n"${out}/process-exclusions.exe" "${out}/PROCESS-EXCLUSIONS-RESULT.json"\r\nexit /b %errorlevel%\r\n`);
const run=cp.spawnSync(process.env.ComSpec||'cmd.exe',['/d','/c',path.join(out,'build-process-exclusions.cmd')],{encoding:'utf8',cwd:out,env,windowsHide:true,timeout:60000,maxBuffer:3e6});fs.writeFileSync(path.join(out,'PROCESS-EXCLUSIONS-BUILD.log'),run.stdout+run.stderr);if(run.status!==0)throw Error(run.stdout+run.stderr);
const report=JSON.parse(fs.readFileSync(path.join(out,'PROCESS-EXCLUSIONS-RESULT.json'),'utf8'));assert(report.ok);for(const [file,hash] of Object.entries(policyPins))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash,`Policy input changed during compile: ${file}`);
assert.deepEqual(fs.readFileSync(literalRuleFile),literalRuleBytes,'Literal rule dependency changed during native compile/consumer');
fs.writeFileSync(path.join(out,'PROCESS-EXCLUSIONS-PIN.json'),JSON.stringify({generatedAt:new Date().toISOString(),source:'native/main.cpp',policyPins,
 shortlistSha256:crypto.createHash('sha256').update(shortlist[0]).digest('hex'),thresholds:thresholds.map(m=>m[0]),
 workingSetSources:workingSetBodies.map(({symbol,sha256})=>({symbol,sha256})),
 pauseReaderSources:[...bodies,...structs].map(({symbol,sha256})=>({symbol,sha256})),matcherSha256:crypto.createHash('sha256').update(matcher).digest('hex'),literalRuleHeader:{path:literalRuleFile,sha256:crypto.createHash('sha256').update(literalRuleBytes).digest('hex')},exclusionsSha256:crypto.createHash('sha256').update(builtin).digest('hex')},null,2));
console.log('Shared game exclusions PASS:',report.checks.length,'exclusion and ranking cases and',report.sleepTargetAdmission.length,'target admission cases');
});
