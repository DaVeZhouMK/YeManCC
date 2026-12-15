// Extract current production shared-settings functions for an isolated C++ test.
// Settings/filesystem ports are isolated; game rules retain the real FilesGuard
// and WinAPI mutex in an owned Evidence namespace, with counting/failure ports.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
const ruleEditOnly=process.argv.includes('--game-rule-edit-only');
const summonOnly=process.argv.includes('--summon-registration-power');
const rulesOnly=ruleEditOnly||summonOnly||process.argv.includes('--game-rules-only');
const startupOnly=process.argv.includes('--startup-config-only');
if(rulesOnly&&startupOnly)throw Error('Choose only one native configuration scope');
if(process.env.YMCC_GAME_RULES_SOURCE&&!rulesOnly)throw Error('YMCC_GAME_RULES_SOURCE requires --game-rules-only');
const rulesCase=Object.hasOwn(process.env,'YMCC_GAME_RULES_CASE')?process.env.YMCC_GAME_RULES_CASE:null;
if(rulesCase!==null&&(!rulesOnly||ruleEditOnly||!rulesCase))throw Error('YMCC_GAME_RULES_CASE requires --game-rules-only and a nonempty exact case name');
const sourceOverride=rulesOnly?process.env.YMCC_GAME_RULES_SOURCE:startupOnly?process.env.YMCC_STARTUP_CONFIG_SOURCE:null;
const sourceSelection=sourceOverride?(rulesOnly?'YMCC_GAME_RULES_SOURCE':'YMCC_STARTUP_CONFIG_SOURCE'):'default-mainline';
const root=process.cwd(),sourcePath=sourceOverride?path.resolve(sourceOverride):path.join(root,'native/main.cpp'),sourceBytes=fs.readFileSync(sourcePath),source=sourceBytes.toString('utf8');
const rulesSpecPath=path.join(root,'tools/ymcc_sim/global/game-rule-storage-consumer/spec.json');
if(rulesCase!==null){const cases=JSON.parse(fs.readFileSync(rulesSpecPath,'utf8')).originalCases;if(!Array.isArray(cases)||cases.filter(name=>name===rulesCase).length!==1)throw Error('Unknown/ambiguous YMCC_GAME_RULES_CASE: '+rulesCase);}
const coreMode=Boolean(process.env.YMCC_SIM_EVIDENCE_DIR);
const artifactRoot=process.env.YMCC_GLOBAL_CONFIG_ARTIFACT_ROOT||process.env.YMCC_SIM_EVIDENCE_DIR;
const artifactRootSource=process.env.YMCC_GLOBAL_CONFIG_ARTIFACT_ROOT?'YMCC_GLOBAL_CONFIG_ARTIFACT_ROOT':coreMode?'YMCC_SIM_EVIDENCE_DIR':'legacy-default';
const out=artifactRoot?path.resolve(artifactRoot,'native-current'):path.resolve(root,'../../../_scratch/global-cache-config-audit-20261006/native-current');
if(rulesOnly){fs.mkdirSync(path.dirname(out),{recursive:true});fs.mkdirSync(out);}else fs.mkdirSync(out,{recursive:true});
const writeArtifact=(file,data)=>fs.writeFileSync(path.join(out,file),data,rulesOnly?{flag:'wx'}:undefined);
function fn(name){const matches=[...source.matchAll(new RegExp('^static [^'+String.fromCharCode(10)+']+ '+name+'[(]', 'gm'))].filter(hit=>{const a=hit.index,brace=source.indexOf('{',a),semi=source.indexOf(';',a);if(brace<0||(semi>=0&&semi<brace))return false;return name!=='W2U'||source.startsWith('static std::string W2U(const wchar_t*',a)});if(matches.length!==1)throw Error('Missing/ambiguous definition '+name);const a=matches[0].index,b=source.indexOf(String.fromCharCode(10)+'}',a);if(b<0)throw Error('Missing function end '+name);return source.slice(a,b+2)}
const guard=rulesOnly?'':source.slice(source.indexOf('class SettingsFileGuard {'),source.indexOf('\n};',source.indexOf('class SettingsFileGuard {'))+3);
const stampHelpers=source.includes('static std::string ymSettingsFileStamp(')?['ymSettingsFileStamp','ymSettingsReadPreimageMatches']:[];
const names=['ymSettingsApplyDelta','ymSettingsFillMissing','ymSettingsReadUnlocked','ymSettingsHasCompatibleWriteBase','ymSettingsPreserveMainBeforeWrite','ymSettingsArchiveDamagedSources',...stampHelpers,'ymSettingsWriteDocumentUnlocked','ymSettingsWriteDocument','ymSettingsReadSnapshot','ymSettingsResetApplication','ymSettingsRead','ymSettingsWriteSection','ymSettingsSection','ymSettingsPatchSection'];
// ymSettingsSection has a forward declaration before the definition.
function body(name){if(name!=='ymSettingsSection')return fn(name);const a=source.indexOf('static json ymSettingsSection(const char* section) {');return source.slice(a,source.indexOf('\n}',a)+2)}
const rulesPrefix=source.slice(source.indexOf('static const std::wstring SG_GAME_RULE_JOURNAL'),source.indexOf('// Validate the complete rollback record'));
const rulesFunctions=['sgValidateGameRuleText','sgGameRuleJournalValid','sgParseGameRuleDocument','sgParseGameRuleJournal','sgManagedGameRuleJournal','sgFutureGameRuleJournal','sgGameRuleArchivePath','sgGameRuleImageMatches','sgWriteGameRuleVerified','sgRestoreGameRuleFile','sgRemoveGameRuleJournal','sgArchiveGameRuleJournal','sgRecoverGameRuleFilesUnlocked','sgReadGameRulesTextUnlocked','sgReadGameRulesText','sgExcludesFromText','sgExcludes','sgNormalizeGameRule','sgParseGameRuleText','sgReadGameRuleFile','sgGameSystemBlacklist','sgGamePlayerBlacklist','sgGameWhitelist','sgReadRecognitionGameRules','sgRemoveSameGameRules','sgGameRuleFileContent','sgGameRuleWhitelistContent','sgWriteGameRuleFiles','sgWriteGameRuleFile','sgGameRulesSnapshot'];
const raw=rulesOnly?'':fn('ymSettingsReadRaw');
const utf8Functions=fn('W2U')+'\n'+source.match(/^static std::string W2U\(const std::wstring& w\).*$/m)[0];
const ruleNames=['trim_ascii','sgBaseName','sgNamePatternMatches','sgNameExcludedBy'].map(fn).join('\n\n');
function ipcBody(name){const start=source.indexOf('    ipc_on("'+name+'",');if(start<0)throw Error('Missing native IPC '+name);const begin=source.indexOf('{',start),end=source.indexOf('\n    });',begin);if(end<0)throw Error('Missing IPC end');return source.slice(begin+1,end)}
const ruleEditPower=ipcBody('game.rules.set').includes('power.publicationCurrent()');
const powerClassStart=source.indexOf('class PowerPolicyWriteScope {');
const rulePowerClass=ruleEditPower?source.slice(powerClassStart,source.indexOf('\n};',powerClassStart)+3):'';
const rulePowerPorts=ruleEditPower?String.raw`
using namespace ymcc::sleeppower;
static SharedPowerV1 fixtureRulePower;
static RevocationMirrors fixtureRulePowerMirrors;
static bool fixtureRevokeOnPowerRead=false;
static int __cdecl fixtureReadRulePower(SharedPowerV1* dst,std::uint32_t size){if(size!=sizeof(*dst))return 0;*dst=fixtureRulePower;if(std::exchange(fixtureRevokeOnPowerRead,false))fixtureRulePowerMirrors.revoke();return 1;}
static bool captureSharedPowerLifecycle(SharedPowerV1& p) noexcept{return capturePower(fixtureReadRulePower,p);}
static bool sharedPowerLifecycleCurrent(const SharedPowerV1& p) noexcept{return powerCurrent(fixtureReadRulePower,p);}
static RevocationMirrors::Registration observeSharedPowerRevocation(const SharedPowerV1& p) noexcept{return fixtureRulePowerMirrors.observe(fixtureReadRulePower,p);}
struct PowerWriteAdmissionRejected:std::runtime_error{using std::runtime_error::runtime_error;};
`+rulePowerClass:'';
function ruleEditPublishSource(){
 const sync=source.indexOf('// ── 同步路径（原行为）──');
 const post=source.indexOf('        ipc_post_json(targetChildId, resp);',sync);
 const end=source.indexOf('        if (libraryCompleted) ipc_post_json(targetChildId,',post);
 const asyncGate=fn('ipc_cmd_async');
 if(sync<0||post<0||end<0||!asyncGate.includes('if (cmd == "game.rules.set") return false;'))throw Error('Rule edit must use the ordered synchronous publisher');
 return source.slice(post,end);
}
const pathWire=rulesOnly?fn('U2W'):fn('normalizeWindowsPathForCompare')+'\n'+fn('sameWindowsPath')+'\n'+fn('U2W')+'\nstatic const std::wstring POWER_CONTROL_DIR=L"fixture-native-root";\n'+['location','read','reset'].map(name=>'static json fixtureSettings'+name+'(const json& a){'+ipcBody('settings.'+name)+'\n}').join('\n');

const ruleOwnerNames=["nativeGameRulesDiskStamp", "nativeGameRulesDiskStampEquals", "nativeCustomExeStem", "nativeConfiguredGameExes", "nativeReadGameRulesSnapshotLocked", "nativeGameRulesUnknownLocked", "nativeReconcileGameRulesLocked", "nativeWriteGameRulesLocked"];
if(source.includes('static void sgReadRecognitionGameRulesImpl('))rulesFunctions.splice(rulesFunctions.indexOf('sgReadRecognitionGameRules'),0,'sgReadRecognitionGameRulesImpl');
if(source.includes('static std::vector<std::wstring> sgParseRecognitionWhitelist('))rulesFunctions.splice(rulesFunctions.indexOf('sgGameWhitelist'),0,'sgParseRecognitionWhitelist');
const ruleTable=(start,end)=>{
 const first=source.indexOf(start),last=source.indexOf(end,first);
 if(first<0||last<first)throw Error('Missing rule declaration '+start);
 return source.slice(first,last);
};
const ruleTables=ruleTable('static constexpr std::wstring_view nativeMonitorBlacklist[]','static bool nativeMonitorExcluded(')+
 ruleTable('static constexpr const wchar_t* SG_BLACKLIST[]','static std::wstring sgNormalizeGameRule(const std::string& raw);')+
 ruleTable('static void sgReadRecognitionGameRules(','static std::wstring sgMatchingGameWhitelistRule(');
const ruleStamp=source.slice(source.indexOf("struct NativeGameRulesFileStamp {"),source.indexOf("\n};",source.indexOf("struct NativeGameRulesFileStamp {"))+3);
const ruleStampType=source.match(/^using NativeGameRulesDiskStamp = [^;]+;/m)?.[0]??'using NativeGameRulesDiskStamp = std::vector<NativeGameRulesFileStamp>;';
const ruleOwner=ruleStamp+"\n"+ruleStampType+"\nstatic NativeGameRulesDiskStamp g_gameRulesDiskStamp;static bool g_gameRulesDiskStampReady=false;\n"+ruleOwnerNames.map(fn).join("\n\n");
let cpp=(rulesOnly?'#define YMCC_FIXTURE_RULES_ONLY\n':'')+(ruleEditOnly?'#define YMCC_FIXTURE_RULE_EDIT_ONLY\n':'')+String.raw`#define NOMINMAX
#include <windows.h>
#include <string>
#include <array>
#include <atomic>
#include <set>
#include <map>
#include <mutex>
#include <iostream>
#include <functional>
#include <stdexcept>
#include <system_error>
#include <vector>
#include <sstream>
#include <clocale>
#include <thread>
#include <cstdlib>
#include <memory>
#include <algorithm>
#include <climits>
#include "game_original_rules_lease.h"
#include "json.hpp"
#include "monitor_identity.h"
#include "game_rule_literal.h"
#if defined(YMCC_FIXTURE_RULE_EDIT_POWER)
#include "sleep_power_revocation.h"
#endif
static std::wstring sgNormalizeGameRule(const std::string&);
#ifdef YMCC_FIXTURE_RULES_ONLY
#include "game_application_catalog.h"
#endif
// Only the real rule guard's four WinAPI calls pass through these ports.
// The success/abandoned paths always use actual kernel mutex ownership.
struct FixtureRuleGuardCounts { unsigned creates=0,opens=0,waits=0,releases=0,closes=0,held=0,abandoned=0; };
static FixtureRuleGuardCounts fixtureRuleGuard;
static int fixtureRuleGuardFault=0; // 1=create failure, 2=wait failure, 3=timeout.
static HANDLE fixtureRuleCreateMutexW(LPSECURITY_ATTRIBUTES a,BOOL owner,LPCWSTR name){
 ++fixtureRuleGuard.creates;if(fixtureRuleGuardFault==1){SetLastError(ERROR_ACCESS_DENIED);return nullptr;}
 const auto handle=::CreateMutexW(a,owner,name);if(handle)++fixtureRuleGuard.opens;return handle;
}
static DWORD fixtureRuleWaitForSingleObject(HANDLE handle,DWORD timeout){
 ++fixtureRuleGuard.waits;if(fixtureRuleGuardFault==2){SetLastError(ERROR_INVALID_HANDLE);return WAIT_FAILED;}if(fixtureRuleGuardFault==3)return WAIT_TIMEOUT;
 const auto waited=::WaitForSingleObject(handle,timeout);if(waited==WAIT_OBJECT_0||waited==WAIT_ABANDONED){++fixtureRuleGuard.held;if(waited==WAIT_ABANDONED)++fixtureRuleGuard.abandoned;}return waited;
}
static BOOL fixtureRuleReleaseMutex(HANDLE handle){const auto ok=::ReleaseMutex(handle);if(ok){++fixtureRuleGuard.releases;--fixtureRuleGuard.held;}return ok;}
static BOOL fixtureRuleCloseHandle(HANDLE handle){const auto ok=::CloseHandle(handle);if(ok)++fixtureRuleGuard.closes;return ok;}
#define CreateMutexW fixtureRuleCreateMutexW
#define WaitForSingleObject fixtureRuleWaitForSingleObject
#define ReleaseMutex fixtureRuleReleaseMutex
#define CloseHandle fixtureRuleCloseHandle
#include "game_rule_file_guard.h"
#undef CreateMutexW
#undef WaitForSingleObject
#undef ReleaseMutex
#undef CloseHandle
#ifndef YMCC_FIXTURE_RULES_ONLY
#include "settings_baseline.h"
#include "controller_persona_settings.h"
#include "boot_mode_shortcuts.h"
#endif
#include <chrono>
#include <limits>
using json=nlohmann::json;
// Host admission is inert here; this suite validates storage/IPC only.
struct InputHostTargetWriteGuard { bool admit(const json&,const json&){return true;} void commit(){} };
// The real reset IPC schedules these software owners; they are inert here.
struct FixtureFxSound { void configure(bool){} };static FixtureFxSound g_fxSoundRecovery;
static bool fxSoundRecoveryEnabled(){return false;}
static void appendNativeLifecycleLog(const char*,const json&){}
#ifdef YMCC_FIXTURE_RULES_ONLY
#ifdef YMCC_FIXTURE_RULE_EDIT_ONLY
static unsigned ruleMouseChanges=0;
static void mousePolicyGameContextChanged(){++ruleMouseChanges;}
#else
static void mousePolicyGameContextChanged(){}
#endif
// This storage-only fixture has no active Steam recovery control. Preserve the
// synchronous publication leaf; this is not cancellation-owner coverage.
static void steamOriginalRecoveryBusinessCommit(bool,const std::function<void()>& publication){publication();}
#endif
static std::shared_ptr<const NativeGameRulesSnapshot> g_gameRulesSnapshot;
static bool g_gameRulesSnapshotInitialized=false,g_gameRulesEpochExhausted=false;
static void nativeReconcileGameRulesLocked(bool);
static void nativeGameRulesUnknownLocked();
static bool nativeWriteGameRulesLocked(const std::function<bool()>&);
static void steamOriginalRecoveryRulesCommit(const NativeGameRulesSnapshot&,unsigned long long,unsigned long long,const std::function<void()>& publication){publication();}
static HWND g_hwnd=nullptr;
namespace ymcc::gesturesummon { inline constexpr UINT kRefreshMessage=WM_APP+1; }
static BOOL fixturePostMessageW(HWND,UINT,WPARAM,LPARAM){return TRUE;}
#define PostMessageW fixturePostMessageW

`+raw.replace('ymSettingsReadRaw(', 'fixtureRealReadRaw(')+String.raw`
static const std::wstring YM_SETTINGS_FILE=L"memory-only-main";
static const std::wstring YM_SETTINGS_BACKUP_FILE=L"memory-only-backup";
static const std::wstring SG_DIR=L"memory-only-rules";
static const std::wstring SG_GAME_PLAYER_BLACKLIST=L"memory-blacklist";
static const std::wstring SG_GAME_WHITELIST=L"memory-whitelist";
static const std::wstring SG_GAME_SYSTEM_BLACKLIST=L"memory-system-blacklist";
static const std::wstring GAME_CUSTOM_CONFIG_JSON=L"memory-custom-config";
static std::function<void(const std::wstring&)> fixtureRuleReadProbe;
static std::function<void()> fixtureRuleParseProbe;
static std::wstring sgSelfBase(){if(fixtureRuleParseProbe)fixtureRuleParseProbe();return L"yemancc";}
static std::wstring fixtureRuleReadFailure;
static std::vector<std::wstring> fixtureRuleReadPaths;
static unsigned fixtureRuleJournalProbes=0;
static bool fixtureRuleJournalPath(const std::wstring& p){return p==SG_DIR+L"\\game-rules.transaction.json"||p==SG_DIR+L"\\game-rules.transaction.before.json";}
static std::mutex g_gameRulesMx;static std::atomic<unsigned long long> g_gameRulesEpoch{1};
static unsigned ruleEvents=0;
#ifdef YMCC_FIXTURE_RULE_EDIT_ONLY
static json ruleEvent;
static json ruleReply;
static std::string rulePublicationOrder;
static void ipc_post_json(int, const json& payload){ruleReply=payload.at("result");rulePublicationOrder+='R';}
static void ipc_emit(const char* name,const json& payload){++ruleEvents;ruleEvent={{"name",name},{"payload",payload}};rulePublicationOrder+='E';}
#else
static void ipc_emit(const char*,const json&){++ruleEvents;}
#endif
${ruleTables}
static std::map<std::wstring,std::string> files;
static bool failWhiteNew=false,failBlackOld=false,failJournalPrepare=false,failJournalCommit=false,failJournalDelete=false,failRulesRead=false;
static int journalWrites=0;
static bool silentRulesDrop=false,corruptRulesPrepared=false,changeRulesDuringPrepare=false,corruptRulesCommit=false,failRuleBackupCommit=false;
namespace fspath {
static void create_directories(const std::wstring&,std::error_code& ec){ec.clear();}
static bool exists(const std::wstring& p,std::error_code& ec){ec.clear();if(fixtureRuleJournalPath(p))++fixtureRuleJournalProbes;return files.count(p)>0;}
static bool exists(const std::wstring& p){if(fixtureRuleJournalPath(p))++fixtureRuleJournalProbes;return files.count(p)>0;}
}
static std::string W2U(const std::wstring& v){return std::string(v.begin(),v.end());}
static bool failBackup=false,failMain=false,failCorrupt=false,failRead=false,failReadBackup=false;
static bool failMutexCreate=false;static DWORD mutexWait=WAIT_OBJECT_0;
static unsigned long long stamp=1;static int rawReads=0;
static std::map<std::wstring,unsigned long long> fileStamps;
static std::timed_mutex g_settingsFileMtx;
static bool ymSettingsFileExceedsLimit(const std::wstring&){return false;}
static bool ymSettingsArchiveFile(const std::wstring&,const std::wstring&){return false;}
static bool ymSettingsWriteBoundedRecovery(json,const json*,json*,bool,long long,bool* handled,bool*){*handled=false;return false;}
static std::string ymSettingsReadRaw(const std::wstring& p){rawReads++;fixtureRuleReadPaths.push_back(p);if(fixtureRuleReadProbe)fixtureRuleReadProbe(p);if((p==SG_GAME_PLAYER_BLACKLIST&&failRulesRead)||(!fixtureRuleReadFailure.empty()&&p==fixtureRuleReadFailure))throw std::runtime_error("rules unreadable");if((p==YM_SETTINGS_FILE&&failRead)||(p==YM_SETTINGS_BACKUP_FILE&&failReadBackup))throw std::runtime_error("fixture unreadable main/backup");return files.count(p)?files[p]:std::string{};}
static std::function<void(const std::wstring&)> fixtureRuleWriteProbe;
static bool sgWriteFileAtomic(const std::wstring& p,const std::string& s){
 if(fixtureRuleWriteProbe)fixtureRuleWriteProbe(p);
 if(p==SG_DIR+L"\\game-rules.transaction.before.json"&&s.find("\"phase\":\"committed\"")!=std::string::npos&&failRuleBackupCommit){failRuleBackupCommit=false;return false;}
 if(p==SG_DIR+L"\\game-rules.transaction.json") {
  journalWrites++;
  if(journalWrites==2&&corruptRulesCommit){files[p]="{unconfirmed-commit";return true;}
  if(journalWrites==1&&corruptRulesPrepared){files[p]="{unconfirmed-prepare";return true;}
  if(journalWrites==1&&changeRulesDuringPrepare)files[SG_GAME_PLAYER_BLACKLIST]="foreign-changed\n";
  if((failJournalPrepare&&journalWrites==1)||(failJournalCommit&&journalWrites==2))return false;
 }
 if(p==SG_GAME_WHITELIST&&s.starts_with("new-white")&&silentRulesDrop)return true;
 if(p==SG_GAME_WHITELIST&&s.starts_with("new-white")&&failWhiteNew){failWhiteNew=false;return false;}
 if(p==SG_GAME_PLAYER_BLACKLIST&&s.starts_with("old-black")&&failBlackOld)return false;
 if((p==YM_SETTINGS_BACKUP_FILE&&failBackup)||(p==YM_SETTINGS_FILE&&failMain)||(p!=YM_SETTINGS_FILE&&p!=YM_SETTINGS_BACKUP_FILE&&failCorrupt))return false;
 files[p]=s;fileStamps[p]=++stamp;return true;
}
namespace fspath {
static std::uintmax_t file_size(const std::wstring& p,std::error_code& e){e.clear();return files.at(p).size();}
static std::chrono::system_clock::time_point last_write_time(const std::wstring& p,std::error_code& e){e.clear();return std::chrono::system_clock::time_point(std::chrono::system_clock::duration(fileStamps[p]));}
}
static std::string sgReadFile(const std::wstring& p){auto s=ymSettingsReadRaw(p);if(s.starts_with(std::string("\xef\xbb\xbf",3)))s.erase(0,3);return s;}
static BOOL fixtureDeleteFileW(LPCWSTR p){if(std::wstring(p)==SG_DIR+L"\\game-rules.transaction.json"&&failJournalDelete){SetLastError(ERROR_ACCESS_DENIED);return FALSE;}if(files.erase(p))return TRUE;SetLastError(ERROR_FILE_NOT_FOUND);return FALSE;}
static HANDLE fixtureCreateMutexW(LPSECURITY_ATTRIBUTES,BOOL,LPCWSTR){return failMutexCreate?nullptr:reinterpret_cast<HANDLE>(1);}
static DWORD fixtureWaitForSingleObject(HANDLE,DWORD){return mutexWait;}
static BOOL fixtureReleaseMutex(HANDLE){return TRUE;}
static BOOL fixtureCloseHandle(HANDLE){return TRUE;}
static std::function<DWORD(const std::wstring&)> fixtureRuleMetadataProbe;
static BOOL fixtureGetAttributes(LPCWSTR p,GET_FILEEX_INFO_LEVELS,LPVOID target){
 if(fixtureRuleMetadataProbe){const auto error=fixtureRuleMetadataProbe(p);if(error){SetLastError(error);return FALSE;}}
 if(!files.count(p)){SetLastError(ERROR_FILE_NOT_FOUND);return FALSE;}
 auto* a=static_cast<WIN32_FILE_ATTRIBUTE_DATA*>(target);*a={};a->nFileSizeLow=static_cast<DWORD>(files[p].size());a->ftLastWriteTime.dwLowDateTime=static_cast<DWORD>(fileStamps[p]);a->ftCreationTime.dwLowDateTime=1;return TRUE;
}
#define DeleteFileW fixtureDeleteFileW
#define CreateMutexW fixtureCreateMutexW
#define WaitForSingleObject fixtureWaitForSingleObject
#define ReleaseMutex fixtureReleaseMutex
#define CloseHandle fixtureCloseHandle
#define GetFileAttributesExW fixtureGetAttributes
`+(rulesOnly?'':guard+'\nstatic json ymSettingsSection(const char* section);\n'+names.map(body).join('\n\n'))+'\n'+pathWire+'\n'+ruleNames+'\n'+rulesPrefix+rulesFunctions.map(fn).join('\n\n')+'\n'+ruleOwner+'\n'+rulePowerPorts+'\nstatic json fixtureRuleHandler(const json& a){'+ipcBody('game.rules.set')+'\n}'+(ruleEditOnly?`
static json fixtureRuleSet(const json& args){
 const std::string cmd="game.rules.set";
 const int targetChildId=0;
 json resp={{"result",fixtureRuleHandler(args)}};
 ${ruleEditPublishSource()}
 return ruleReply;
}`:'\nstatic json fixtureRuleSet(const json& a){return fixtureRuleHandler(a);}')+String.raw`
#undef CloseHandle
#undef DeleteFileW
#undef CreateMutexW
#undef WaitForSingleObject
#undef ReleaseMutex
static void fixtureResetRuleObservation(){if(fixtureRuleGuard.held)throw std::runtime_error("Game-rule guard ownership leaked");fixtureRuleGuard={};fixtureRuleReadPaths.clear();fixtureRuleJournalProbes=0;rawReads=0;}
static bool fixtureRuleFilesMutexHeld(){bool held=false;std::thread peer([&]{if(g_gameRuleFilesMtx.try_lock())g_gameRuleFilesMtx.unlock();else held=true;});peer.join();return held;}
// Keep one real handle alive while a joined thread exits owning this mutex.
// Closing its handle without ReleaseMutex causes a real WAIT_ABANDONED.
struct FixtureAbandonedRuleMutex {
 HANDLE handle=nullptr;
 FixtureAbandonedRuleMutex(){const auto name=ymcc::gamerules::FilesGuard::name(SG_DIR);handle=::CreateMutexW(nullptr,FALSE,name.c_str());if(!handle)throw std::runtime_error("Cannot create abandoned rule mutex");bool owned=false;std::thread owner([&]{const auto local=::CreateMutexW(nullptr,FALSE,name.c_str());if(local){const auto waited=::WaitForSingleObject(local,2000);owned=waited==WAIT_OBJECT_0||waited==WAIT_ABANDONED;::CloseHandle(local);}});owner.join();if(!owned){::CloseHandle(handle);handle=nullptr;throw std::runtime_error("Cannot acquire abandoned rule mutex");}}
 ~FixtureAbandonedRuleMutex(){if(handle)::CloseHandle(handle);}
 FixtureAbandonedRuleMutex(const FixtureAbandonedRuleMutex&)=delete;
};
static json base;
static void reset(){g_gameRulesSnapshot.reset();g_gameRulesSnapshotInitialized=false;g_gameRulesDiskStampReady=false;g_gameRulesEpochExhausted=false;fileStamps.clear();fixtureRuleGuardFault=0;fixtureRuleReadFailure.clear();fixtureRuleReadProbe={};fixtureRuleParseProbe={};fixtureResetRuleObservation();g_gameRulesEpoch=1;ruleEvents=0;silentRulesDrop=corruptRulesPrepared=changeRulesDuringPrepare=corruptRulesCommit=failRuleBackupCommit=false;files.clear();g_gameRuleRecoveryNeeded=true;failWhiteNew=failBlackOld=failJournalPrepare=failJournalCommit=failJournalDelete=failRulesRead=false;journalWrites=0;failBackup=failMain=failCorrupt=failRead=failReadBackup=failMutexCreate=false;mutexWait=WAIT_OBJECT_0;rawReads=0;stamp++;
 base={{"schemaVersion",1},{"ui",{{"theme","blue-black"},{"opacity",0.5}}},{"background",{{"asset","old"}}},{"tdp",{{"max",37},{"float",{{"target",120}}}}},{"input",{{"revision",7},{"opaque","input-sentinel"}}},{"fan",{{"opaque","fan-sentinel"}}},{"domainLogs",{{"enabled",true}}},{"steamDeckMouse",{{"receipt","native"}}},{"future",{{"keep",1}}}};files[YM_SETTINGS_FILE]=base.dump();}
static json disk(){return json::parse(files.at(YM_SETTINGS_FILE));}
#ifndef YMCC_FIXTURE_RULES_ONLY
static bool commit(const json& next){return ymSettingsWriteDocument(next.dump(),nullptr,&base);}
#endif
static void require(bool v){if(!v)throw std::runtime_error("invariant failed");}
int main(int argc,char** argv){const bool selected=argc>1&&std::string(argv[1])=="--game-rules-only";const auto* exactCase=std::getenv("YMCC_GAME_RULES_CASE");if(exactCase&&(!selected||!*exactCase)){std::cerr<<"Invalid exact game-rule case selection";return 2;}json cases=json::array();auto check=[&](const char* name,std::function<void()> f){
#ifdef YMCC_FIXTURE_RULE_EDIT_ONLY
 if(!std::string_view(name).starts_with("game-rule edit: "))return;
 ruleMouseChanges=0;ruleEvent=nullptr;ruleReply=nullptr;rulePublicationOrder.clear();
#endif
 if(selected&&std::string(name).find("game rules")==std::string::npos&&std::string(name).find("game-rule")==std::string::npos)return;if(exactCase&&std::string(name)!=exactCase)return;reset();try{f();cases.push_back({{"name",name},{"ok",true}});}catch(const std::exception& e){cases.push_back({{"name",name},{"ok",false},{"error",e.what()}});}};

#ifdef YMCC_FIXTURE_RULE_EDIT_ONLY
 const auto editArgs=[](const char* kind,const std::string& rule,bool present,bool black,bool white){
  return json{{"edit",{{"kind",kind},{"rule",rule},{"present",present},{"expected",{{"blacklist",black},{"whitelist",white}}}}}};
 };
 const auto requireQuiet=[] {require(ruleEvents==0&&ruleMouseChanges==0&&journalWrites==0);};
 const auto requireSnapshot=[](const json& result,json blacklist,json whitelist) {
  require(result.at("blacklist")==blacklist&&result.at("whitelist")==whitelist&&result.at("applicationCategories").is_object());
 };
 const auto requireChanged=[](json result) {
  require(result.at("ok")==true&&result.at("changed")==true&&!result.contains("conflict")&&ruleEvents==1&&ruleMouseChanges==1&&journalWrites==2);
  require(rulePublicationOrder=="RE");
  result.erase("ok");result.erase("changed");
  require(ruleEvent.at("name")=="game.rules.changed"&&ruleEvent.at("payload")==result);
 };
 const auto requireUserReads=[] {
  // Once in the existing forced reconcile and once as normalized user lists.
  for(const auto& p:{SG_GAME_PLAYER_BLACKLIST,SG_GAME_WHITELIST})
   require(std::count(fixtureRuleReadPaths.begin(),fixtureRuleReadPaths.end(),p)==2);
 };
#ifdef YMCC_FIXTURE_RULE_EDIT_POWER
 const auto scopedEdit=[&]{
  fixtureRulePower={};fixtureRulePower.generation=7;fixtureRulePower.suspendSerial=2;
  fixtureRulePower.observedNotificationSequence=9;fixtureRulePower.publicationRevision=10;
  fixtureRulePower.flags=kKnown|kHardwareAllowed;
  auto a=editArgs("whitelist","sample",true,false,true);
  a["powerScope"]=json::array({7u,2u,9u});a["powerPublicationRevision"]=10u;return a;
 };
 check("game-rule edit: exact current publication commits and announces",[&]{
  auto a=scopedEdit();a["edit"]["expected"]["whitelist"]=false;requireChanged(fixtureRuleSet(a));
 });
 check("game-rule edit: shared permit rejects revocation during Ready read",[&]{
  const auto a=scopedEdit();
  const PowerPolicyWriteScope old(a);
  require(old.current());
  ++fixtureRulePower.publicationRevision;
  require(old.current()&&!old.publicationCurrent());
  fixtureRevokeOnPowerRead=true;
  const bool accepted=old.current();
  require(!fixtureRevokeOnPowerRead&&!accepted&&!old.current());
  auto freshArgs=a;freshArgs["powerPublicationRevision"]=fixtureRulePower.publicationRevision;
  const PowerPolicyWriteScope fresh(freshArgs);
  require(fresh.current()&&fresh.publicationCurrent()&&!old.current());
 });
 check("game-rule edit: rejects half permit and stale publication before reading rules",[&]{
  auto a=scopedEdit();auto partial=a;partial.erase("powerPublicationRevision");
  require(fixtureRuleHandler(partial).at("ok")==false);
  partial=a;partial.erase("powerScope");require(fixtureRuleHandler(partial).at("ok")==false);
  ++fixtureRulePower.publicationRevision;bool rejected=false;
  try{(void)fixtureRuleSet(a);}catch(const PowerWriteAdmissionRejected&){rejected=true;}
  require(rejected&&rawReads==0);requireQuiet();
 });
 check("game-rule edit: same-tuple republish after replacement restores preimage and emits nothing",[&]{
  auto a=scopedEdit();a["edit"]["expected"]["blacklist"]=true;a["edit"]["expected"]["whitelist"]=false;
  files[SG_GAME_PLAYER_BLACKLIST]="sample\n";files[SG_GAME_WHITELIST]="other\n";
  const auto before=files;unsigned revoked=0;
  fixtureRuleWriteProbe=[&](const auto& p){if(p==SG_GAME_WHITELIST&&revoked++==0)++fixtureRulePower.publicationRevision;};
  json result;
  try{result=fixtureRuleSet(a);}catch(...){fixtureRuleWriteProbe={};throw;}
  fixtureRuleWriteProbe={};
  // Rollback writes its own terminal journal after restoring both preimages.
  require(revoked>0&&result.at("ok")==false&&files==before&&journalWrites==2&&ruleEvents==0&&ruleMouseChanges==0);
 });
#endif
 check("game-rule edit: rejects malformed and mixed requests before disk reads",[&]{
  const auto valid=editArgs("whitelist","sample",true,false,false);
  std::vector<json> rejected={{{"edit",nullptr}},{{"edit",json::array()}},{{"edit",json::object()}}};
  for(const auto* key:{"blacklist","whitelist","other"}){auto a=valid;a[key]=nullptr;rejected.push_back(a);}
  for(const auto* key:{"kind","rule","present","expected"}){auto a=valid;a["edit"].erase(key);rejected.push_back(a);}
  const std::vector<std::pair<const char*,json>> invalidFields={{"kind",17},{"kind","all"},{"kind","Whitelist"},{"rule",false},
    {"present",1},{"present","false"},{"expected",json::array()},{"expected",{{"blacklist",false}}},
    {"expected",{{"blacklist",0},{"whitelist",false}}},{"expected",{{"blacklist",false},{"whitelist","true"}}},
    {"expected",{{"blacklist",false},{"whitelist",false},{"other",false}}},{"unknown",true}};
  for(const auto& [key,value]:invalidFields){auto a=valid;a["edit"][key]=value;rejected.push_back(a);}
  for(const auto& value:std::vector<std::string>{""," \t ","add#comment","a\nb","a\rb","a\tb",std::string("a\0b",3),
      "\xc0\x80","@exe:broken",std::string(1024*1024+1,'a')})
   rejected.push_back(editArgs("whitelist",value,true,false,false));
  files[SG_GAME_PLAYER_BLACKLIST]="unrelated\n";
  const auto before=files;
  for(const auto& a:rejected){const auto result=fixtureRuleSet(a);require(result.at("ok")==false&&result.at("error").is_string()&&!result.contains("conflict"));}
  require(files==before&&rawReads==0);requireQuiet();
 });
 check("game-rule edit: non-round-tripping alias cannot silently compare under a different stored key",[&]{
  const auto first=sgNormalizeGameRule("unstable .exe");
  require(first==L"unstable "&&sgNormalizeGameRule(W2U(first))==L"unstable");
  files[SG_GAME_WHITELIST]="unstable\n";
  const auto before=files;
  const auto result=fixtureRuleSet(editArgs("whitelist","unstable .exe",false,false,true));
  require(result.at("ok")==false&&result.at("error").is_string()&&!result.contains("conflict"));
  require(files==before&&rawReads==0);requireQuiet();
 });
 check("game-rule edit: conflicts on the other list even when target is already absent",[&]{
  files[SG_GAME_PLAYER_BLACKLIST]="other\n";
  files[SG_GAME_WHITELIST]="sample\n";
  const auto before=files;
  const auto result=fixtureRuleSet(editArgs("blacklist","C:\\Games\\SAMPLE.ExE",false,false,false));
  require(result.at("ok")==false&&result.at("conflict")==true&&result.at("error").is_string());
  requireSnapshot(result,json::array({"other"}),json::array({"sample"}));
  require(files==before);requireQuiet();requireUserReads();
 });
 check("game-rule edit: conflicts on target before returning a duplicate no-op",[&]{
  files[SG_GAME_WHITELIST]="sample\n";
  const auto before=files;
  const auto result=fixtureRuleSet(editArgs("whitelist","sample",true,false,false));
  require(result.at("ok")==false&&result.at("conflict")==true);
  requireSnapshot(result,json::array(),json::array({"sample"}));
  require(files==before);requireQuiet();requireUserReads();
 });
 check("game-rule edit: duplicate does not transfer a key already in both lists",[&]{
  files[SG_GAME_PLAYER_BLACKLIST]="sample\n";
  files[SG_GAME_WHITELIST]="sample\n";
  const auto before=files;
  const auto result=fixtureRuleSet(editArgs("whitelist","sample",true,true,true));
  require(result.at("ok")==true&&result.at("changed")==false);
  requireSnapshot(result,json::array({"sample"}),json::array({"sample"}));
  require(files==before);requireQuiet();requireUserReads();
 });
 check("game-rule edit: a matching pattern is not exact membership",[&]{
  files[SG_GAME_PLAYER_BLACKLIST]="sample*\n";
  const auto before=files;
  const auto result=fixtureRuleSet(editArgs("blacklist","sample",false,false,false));
  require(result.at("ok")==true&&result.at("changed")==false);
  requireSnapshot(result,json::array({"sample*"}),json::array());
  require(files==before);requireQuiet();requireUserReads();
 });
 check("game-rule edit: system-covered blacklist add keeps the whitelist override",[&]{
  files[SG_GAME_SYSTEM_BLACKLIST]="sample*\n";
  files[SG_GAME_WHITELIST]="sample\n";
  const auto before=files;
  const auto result=fixtureRuleSet(editArgs("blacklist","sample",true,false,true));
  require(result.at("ok")==true&&result.at("changed")==false);
  requireSnapshot(result,json::array(),json::array({"sample"}));
  require(files==before);requireQuiet();requireUserReads();
 });
 check("game-rule edit: single-list add does not materialize missing counterpart",[&]{
  files[SG_GAME_SYSTEM_BLACKLIST]="sample\n";
  const auto result=fixtureRuleSet(editArgs("whitelist"," SAMPLE.exe ",true,false,false));
  requireChanged(result);requireSnapshot(result,json::array(),json::array({"sample"}));
  require(files[SG_GAME_WHITELIST]=="sample\n"&&!files.count(SG_GAME_PLAYER_BLACKLIST));
 });
 check("game-rule edit: single-list removal leaves counterpart bytes and membership intact",[&]{
  files[SG_GAME_PLAYER_BLACKLIST]="sample\nstay\n";
  files[SG_GAME_WHITELIST]="# keep exact bytes\r\nsample\r\n";
  const auto result=fixtureRuleSet(editArgs("blacklist","sample",false,true,true));
  requireChanged(result);requireSnapshot(result,json::array({"stay"}),json::array({"sample"}));
  require(files[SG_GAME_WHITELIST]=="# keep exact bytes\r\nsample\r\n");
 });
 check("game-rule edit: adding whitelist transfers only the normalized key",[&]{
  files[SG_GAME_PLAYER_BLACKLIST]="sample\nsample*\nshared\n";
  files[SG_GAME_WHITELIST]="shared\n";
  const auto result=fixtureRuleSet(editArgs("whitelist","C:\\Games\\SAMPLE.ExE",true,true,false));
  requireChanged(result);requireSnapshot(result,json::array({"sample*","shared"}),json::array({"shared","sample"}));
 });
 check("game-rule edit: adding blacklist preserves remaining managed ownership",[&]{
  files[SG_GAME_WHITELIST]="manual\n# BEGIN YMCC custom-steam-library managed rules\nsample\nkeep\n# END YMCC custom-steam-library managed rules\n";
  const auto result=fixtureRuleSet(editArgs("blacklist","sample",true,false,true));
  requireChanged(result);requireSnapshot(result,json::array({"sample"}),json::array({"manual","keep"}));
  require(files[SG_GAME_WHITELIST]=="manual\n# BEGIN YMCC custom-steam-library managed rules\nkeep\n# END YMCC custom-steam-library managed rules\n");
 });
 check("game-rule edit: literal repeated-exe alias transfers the exact literal key",[&]{
  files[SG_GAME_PLAYER_BLACKLIST]="sample\n@exe:sample.exe.exe\n";
  const auto result=fixtureRuleSet(editArgs("whitelist","SAMPLE.EXE.EXE",true,true,false));
  requireChanged(result);requireSnapshot(result,json::array({"sample"}),json::array({"@exe:sample.exe.exe"}));
 });
 check("game-rule edit: second-file failure rolls back a transfer and emits nothing",[&]{
  files[SG_GAME_PLAYER_BLACKLIST]="old-black\nnew-white\n";
  files[SG_GAME_WHITELIST]="";
  const auto before=files;
  failWhiteNew=true;
  const auto result=fixtureRuleSet(editArgs("whitelist","new-white",true,true,false));
  require(result.at("ok")==false&&result.at("error").is_string()&&!result.contains("changed"));
  require(files==before&&journalWrites>0&&ruleEvents==0&&ruleMouseChanges==0);
 });
#endif

#ifndef YMCC_FIXTURE_RULES_ONLY
 check("native location response exposes exact effective settings paths",[]{auto r=fixtureSettingslocation({});require(r["directory"]==W2U(POWER_CONTROL_DIR)&&r["file"]==W2U(YM_SETTINGS_FILE)&&r["backup"]==W2U(YM_SETTINGS_BACKUP_FILE));});
 check("actual native read handler accepts its canonical path",[]{auto r=fixtureSettingsread({{"path",W2U(YM_SETTINGS_FILE)}});require(json::parse(r["content"].get<std::string>())==base);});
 check("actual native read handler rejects fixed-root alias when backend differs",[]{bool rejected=false;try{fixtureSettingsread({{"path","C:/SOFT/YeMan/PowerControl/yeman-settings.json"}});}catch(...){rejected=true;}require(rejected);});
 check("actual native read handler reads the canonical backup independently",[]{auto copy=base;copy["ui"]["theme"]="backup-theme";files[YM_SETTINGS_BACKUP_FILE]=copy.dump();auto response=fixtureSettingsread({{"path",W2U(YM_SETTINGS_BACKUP_FILE)}});require(json::parse(response["content"].get<std::string>())==copy);});
 check("backup read rejects an arbitrary backup-like path",[]{bool rejected=false;try{fixtureSettingsread({{"path",W2U(YM_SETTINGS_BACKUP_FILE+L".other")}});}catch(...){rejected=true;}require(rejected);});
 check("actual reset handler refuses missing confirmation and wrong path",[]{auto before=files;bool rejected=false;try{fixtureSettingsreset({{"path",W2U(YM_SETTINGS_FILE)}});}catch(...){rejected=true;}require(rejected&&files==before);rejected=false;try{fixtureSettingsreset({{"path","C:/wrong/yeman-settings.json"},{"confirm","reset-application-settings"}});}catch(...){rejected=true;}require(rejected&&files==before);});
 check("incomplete recovery defaults never archive or activate",[]{auto before=files;bool rejected=false;try{ymSettingsResetApplication({{"schemaVersion",1}});}catch(...){rejected=true;}require(rejected&&files==before);});
 check("explicit reset archives exact bytes and preserves all protected and unknown fields",[]{auto d=json{{"schemaVersion",1}};for(auto k:{"ui","background","music","performanceSchedule","gameCustom","tdp","rtss","cpu","sleep","quickApps","power","tray","autoclose"})d[k]=json::object();auto old=base;old["schemaVersion"]=99;old["gamepad"]={{"keep",true}};old["startupDesired"]={{"fanControl",true},{"gyroPreset","keep"}};files[YM_SETTINGS_FILE]=old.dump();files[YM_SETTINGS_BACKUP_FILE]="backup-original-bytes";auto r=fixtureSettingsreset({{"path",W2U(YM_SETTINGS_FILE)},{"confirm","reset-application-settings"},{"defaults",d}});require(r["ok"]==true&&r["backups"].size()==2);require(files[U2W(r["backups"][0].get<std::string>())]==old.dump()&&files[U2W(r["backups"][1].get<std::string>())]=="backup-original-bytes");auto now=disk();for(auto k:{"fan","input","gamepad","startupDesired","domainLogs","steamDeckMouse","future"})require(now[k]==old[k]);require(now["schemaVersion"]==1&&!now["tdp"]["autoApply"]["boot"].get<bool>()&&!now["performanceSchedule"]["enabled"].get<bool>());});
 check("recovery archive failure leaves configuration unchanged",[]{auto d=json{{"schemaVersion",1}};for(auto k:{"ui","background","music","performanceSchedule","gameCustom","tdp","rtss","cpu","sleep","quickApps","power","tray","autoclose"})d[k]=json::object();auto before=files;failCorrupt=true;bool rejected=false;try{ymSettingsResetApplication(d);}catch(...){rejected=true;}require(rejected&&files==before);});
 check("recovery activation failure preserves old main and original archive",[]{auto d=json{{"schemaVersion",1}};for(auto k:{"ui","background","music","performanceSchedule","gameCustom","tdp","rtss","cpu","sleep","quickApps","power","tray","autoclose"})d[k]=json::object();auto before=files[YM_SETTINGS_FILE];failMain=true;bool rejected=false;try{ymSettingsResetApplication(d);}catch(...){rejected=true;}require(rejected&&files[YM_SETTINGS_FILE]==before);bool archived=false;for(auto&[p,v]:files)if(p.find(L".before-user-reset-")!=std::wstring::npos&&v==before)archived=true;require(archived);});
 check("corrupt main recovery retains exact raw bytes and valid backup protected data",[]{auto d=json{{"schemaVersion",1}};for(auto k:{"ui","background","music","performanceSchedule","gameCustom","tdp","rtss","cpu","sleep","quickApps","power","tray","autoclose"})d[k]=json::object();files[YM_SETTINGS_FILE]="{broken";files[YM_SETTINGS_BACKUP_FILE]=base.dump();auto r=ymSettingsResetApplication(d);require(r["protectedDataRecovered"]==true&&disk()["fan"]==base["fan"]&&disk()["input"]==base["input"]&&files[U2W(r["backups"][0].get<std::string>())]=="{broken");});
 check("recovery read I/O failure never archives or defaults settings",[]{auto d=json{{"schemaVersion",1}};for(auto k:{"ui","background","music","performanceSchedule","gameCustom","tdp","rtss","cpu","sleep","quickApps","power","tray","autoclose"})d[k]=json::object();auto before=files;failRead=true;bool rejected=false;try{ymSettingsResetApplication(d);}catch(...){rejected=true;}require(rejected&&files==before);});
 check("explicit reset remains available for unparseable main and backup with exact archives",[]{auto d=json{{"schemaVersion",1}};for(auto k:{"ui","background","music","performanceSchedule","gameCustom","tdp","rtss","cpu","sleep","quickApps","power","tray","autoclose"})d[k]=json::object();files[YM_SETTINGS_FILE]="{broken-main";files[YM_SETTINGS_BACKUP_FILE]="{broken-backup";auto r=fixtureSettingsreset({{"path",W2U(YM_SETTINGS_FILE)},{"confirm","reset-application-settings"},{"defaults",d}});require(r["ok"]==true&&r["protectedDataRecovered"]==false&&r["backups"].size()==2);require(files[U2W(r["backups"][0].get<std::string>())]=="{broken-main"&&files[U2W(r["backups"][1].get<std::string>())]=="{broken-backup");require(disk()["schemaVersion"]==1&&!disk().contains("fan")&&!disk().contains("input"));});
 check("explicit empty existing main is archived rather than treated as absent",[]{auto d=json{{"schemaVersion",1}};for(auto k:{"ui","background","music","performanceSchedule","gameCustom","tdp","rtss","cpu","sleep","quickApps","power","tray","autoclose"})d[k]=json::object();files[YM_SETTINGS_FILE]="";files.erase(YM_SETTINGS_BACKUP_FILE);auto r=ymSettingsResetApplication(d);require(r["backups"].size()==1&&files[U2W(r["backups"][0].get<std::string>())].empty()&&disk()["schemaVersion"]==1);});
 check("transaction retains unrelated native changes",[]{auto newer=base;newer["background"]["asset"]="new";files[YM_SETTINGS_FILE]=newer.dump();auto next=base;next["ui"]["theme"]="red-black";require(commit(next));require(disk()["background"]["asset"]=="new");});
 check("transaction merges different leaves in same section",[]{auto newer=base;newer["tdp"]["float"]["target"]=75;files[YM_SETTINGS_FILE]=newer.dump();auto next=base;next["tdp"]["max"]=44;require(commit(next));require(disk()["tdp"]["float"]["target"]==75);});
 check("unknown fields and excluded opaque sections are preserved",[]{auto newer=base;newer["future"]["new"]=2;newer["fan"]["native-extra"]="opaque";newer["input"]["revision"]=8;newer["input"]["opaque"]="new-sentinel";files[YM_SETTINGS_FILE]=newer.dump();auto next=base;next["ui"]["theme"]="red-black";require(commit(next));auto d=disk();require(d["fan"]==newer["fan"]&&d["input"]==newer["input"]&&d["future"]==newer["future"]);});
 check("legacy stale input and native-owned receipts remain protected",[]{auto next=base;next["input"]["revision"]=1;next.erase("domainLogs");next.erase("steamDeckMouse");require(ymSettingsWriteDocument(next.dump()));auto d=disk();require(d["input"]==base["input"]&&d["domainLogs"]==base["domainLogs"]&&d["steamDeckMouse"]==base["steamDeckMouse"]);});
 check("backup failure prevents main commit",[]{auto before=files;failBackup=true;auto next=base;next["ui"]["theme"]="new";require(!commit(next));require(files==before);});
 check("main failure retains main and valid backup",[]{auto before=files[YM_SETTINGS_FILE];failMain=true;auto next=base;next["ui"]["theme"]="new";require(!commit(next));require(files[YM_SETTINGS_FILE]==before&&files[YM_SETTINGS_BACKUP_FILE]==before);});
 check("mutex creation failure prevents commit",[]{failMutexCreate=true;auto before=files;bool rejected=false;try{commit(base);}catch(...){rejected=true;}require(rejected&&files==before);});
 check("mutex wait failure prevents commit",[]{mutexWait=WAIT_FAILED;auto before=files;bool rejected=false;try{commit(base);}catch(...){rejected=true;}require(rejected&&files==before);});
 check("mutex timeout prevents commit",[]{mutexWait=WAIT_TIMEOUT;auto before=files;bool rejected=false;try{commit(base);}catch(...){rejected=true;}require(rejected&&files==before);});
 check("abandoned mutex is acquired and valid document can commit",[]{mutexWait=WAIT_ABANDONED;require(commit(base));});
 check("unreadable main never enters recovery or writes",[]{failRead=true;auto before=files;bool rejected=false;try{commit(base);}catch(...){rejected=true;}require(rejected&&files==before);});
 check("unreadable backup never becomes defaults on missing main",[]{files.erase(YM_SETTINGS_FILE);failReadBackup=true;auto before=files;bool rejected=false;try{commit(base);}catch(...){rejected=true;}require(rejected&&files==before);});
 check("corrupt bytes do not replace valid backup",[]{files[YM_SETTINGS_BACKUP_FILE]=base.dump();files[YM_SETTINGS_FILE]="{broken";require(commit(base));require(json::parse(files[YM_SETTINGS_BACKUP_FILE])==base);});
 check("corrupt archive failure prevents main commit",[]{files[YM_SETTINGS_BACKUP_FILE]=base.dump();files[YM_SETTINGS_FILE]="{broken";failCorrupt=true;auto before=files;require(!commit(base));require(files==before);});
 check("committed reply contains native changes",[]{auto newer=base;newer["background"]["asset"]="new";files[YM_SETTINGS_FILE]=newer.dump();auto next=base;next["ui"]["theme"]="new";json result;require(ymSettingsWriteDocument(next.dump(),nullptr,&base,&result));require(result==disk()&&result["background"]["asset"]=="new");});
 check("deleted keys and array replacement are respected",[]{base["ui"]["obsolete"]=true;base["ui"]["array"]={1,2};files[YM_SETTINGS_FILE]=base.dump();auto next=base;next["ui"].erase("obsolete");next["ui"]["array"]={3};require(commit(next));require(!disk()["ui"].contains("obsolete")&&disk()["ui"]["array"]==json::array({3}));});
 check("missing nested object accepts delta without losing disk siblings",[]{auto newer=base;newer["ui"]=json::object();newer["ui"]["external"]=42;files[YM_SETTINGS_FILE]=newer.dump();auto next=base;next["ui"]["theme"]="new";require(commit(next));require(disk()["ui"]["external"]==42&&disk()["ui"]["theme"]=="new");});
 check("native section save rejects backup failure",[]{failBackup=true;auto before=files;require(!ymSettingsWriteSection("music",{{"volume",0.7}}));require(files==before);});
 check("native patch save rejects backup failure",[]{failBackup=true;auto before=files;require(!ymSettingsPatchSection("music",{{"volume",0.7}}));require(files==before);});
 check("metadata unchanged avoids JSON read",[]{auto first=ymSettingsReadSnapshot("");int reads=rawReads;auto next=ymSettingsReadSnapshot(first["stamp"]);require(next["unchanged"]==true&&rawReads==reads&&!next.contains("content"));});
 check("same-length rapid external change is observable",[]{auto first=ymSettingsReadSnapshot("");auto changed=base;changed["background"]["asset"]="NEW";files[YM_SETTINGS_FILE]=changed.dump();stamp++;auto next=ymSettingsReadSnapshot(first["stamp"]);require(next["unchanged"]==false&&json::parse(next["content"].get<std::string>())["background"]["asset"]=="NEW");});
 check("initialization backfills without overwriting newer native fields",[]{json old={{"tdp",{{"max",55}}},{"future",{{"keep",9}}}};files[YM_SETTINGS_FILE]=old.dump();json empty=json::object();require(ymSettingsWriteDocument(base.dump(),nullptr,&empty,nullptr,true));require(disk()["tdp"]["max"]==55&&disk()["future"]["keep"]==9&&disk()["ui"]==base["ui"]);});
 check("strict real file read distinguishes a sharing violation",[]{wchar_t dir[MAX_PATH],name[MAX_PATH];require(GetTempPathW(MAX_PATH,dir)>0);require(GetTempFileNameW(dir,L"YMC",0,name)>0);HANDLE lock=CreateFileW(name,GENERIC_READ|GENERIC_WRITE,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);require(lock!=INVALID_HANDLE_VALUE);bool rejected=false;try{fixtureRealReadRaw(name);}catch(...){rejected=true;}CloseHandle(lock);DeleteFileW(name);require(rejected);});

#endif
 check("game rules journal preparation failure changes neither text file",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";auto before=files;failJournalPrepare=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));require(files==before);});
 check("unreadable game rules are not replaced by empty lists",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";auto before=files;failRulesRead=true;bool rejected=false;try{sgWriteGameRuleFiles({L"new-black"},{L"new-white"});}catch(...){rejected=true;}require(rejected&&files==before);});
 check("second game-rule file failure rolls back both files",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";auto before=files;failWhiteNew=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));require(files==before);});
 check("failed game-rule rollback retains recoverable journal and next read restores it",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";failWhiteNew=failBlackOld=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));require(files.count(SG_GAME_RULE_JOURNAL)&&g_gameRuleRecoveryNeeded);bool blocked=false;try{sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST);}catch(...){blocked=true;}require(blocked);failBlackOld=false;require(sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST)=="old-black\n");require(files[SG_GAME_WHITELIST]=="old-white\n"&&!files.count(SG_GAME_RULE_JOURNAL));});
 check("game-rule commit-receipt failure rolls back completed replacements",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";auto before=files;failJournalCommit=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));require(files==before);});
 check("retained committed game-rule receipt never rolls back a later edit",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";failJournalDelete=true;require(sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));require(files.count(SG_GAME_RULE_JOURNAL));files[SG_GAME_PLAYER_BLACKLIST]="external-after-commit";g_gameRuleRecoveryNeeded=true;require(sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST)=="external-after-commit");});
 check("game-rule transaction preserves missing-file status during rollback",[]{files[SG_GAME_WHITELIST]="old-white\n";failWhiteNew=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));require(!files.count(SG_GAME_PLAYER_BLACKLIST)&&files[SG_GAME_WHITELIST]=="old-white\n");});
 check("empty or corrupt game-rule journal blocks automatic overwrite",[]{files[SG_GAME_RULE_JOURNAL]="";files[SG_GAME_PLAYER_BLACKLIST]="old-black";auto before=files;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));require(files==before);files[SG_GAME_RULE_JOURNAL]="{broken";require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));});
 check("ordinary game-rule reads never poll or parse a completed journal",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black";sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST);int previous=rawReads;for(int i=0;i<20;i++)sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST);require(rawReads-previous==20);});

 const json validRuleJournal={{"schemaVersion",1},{"phase","prepared"},{"blacklistExisted",true},{"whitelistExisted",true},{"oldBlacklist","old-black\n"},{"oldWhitelist","old-white\n"}};
 for(const auto& field:std::vector<std::pair<std::string,json>>{{"schemaVersion",true},{"schemaVersion",1.5},{"schemaVersion","1"},{"schemaVersion",2},{"phase","unknown"},{"blacklistExisted",1},{"whitelistExisted","true"},{"oldBlacklist",json::array()},{"oldWhitelist",true}}){const auto label="game-rule invalid journal "+field.first+" "+field.second.dump();check(label.c_str(),[&]{auto bad=validRuleJournal;bad[field.first]=field.second;files[SG_GAME_RULE_JOURNAL]=bad.dump();files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});}
 for(const auto* key:{"schemaVersion","phase","blacklistExisted","oldBlacklist"}){const auto label=std::string("game-rule decoded duplicate ")+key;check(label.c_str(),[&]{auto raw=validRuleJournal.dump();raw.pop_back();raw+=",\""+std::string(key)+"\":"+validRuleJournal[key].dump()+"}";files[SG_GAME_RULE_JOURNAL]=raw;files[SG_GAME_PLAYER_BLACKLIST]="foreign-black\n";const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});}
 check("game-rule escaped duplicate field is rejected",[&]{auto raw=validRuleJournal.dump();raw.pop_back();raw+=",\"\\u0070hase\":\"prepared\"}";files[SG_GAME_RULE_JOURNAL]=raw;const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});
 check("game-rule oversized journal retained without restore",[&]{auto bad=validRuleJournal;bad["extra"]=std::string(4*1024*1024,'x');files[SG_GAME_RULE_JOURNAL]=bad.dump();const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});
 check("game-rule overdeep journal cannot authorize restore",[&]{auto raw=validRuleJournal.dump();raw.pop_back();raw+=",\"extra\":"+std::string(80,'[')+"0"+std::string(80,']')+"}";files[SG_GAME_RULE_JOURNAL]=raw;const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});
 check("game-rule corrupt committed journal cannot erase debt",[&]{auto bad=validRuleJournal;bad["phase"]="committed";bad["blacklistExisted"]=json::array();files[SG_GAME_RULE_JOURNAL]=bad.dump();const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});
 check("game-rule explicit edit rereads late journal without idle polling",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST);files[SG_GAME_RULE_JOURNAL]="{late-foreign-journal";const auto before=files;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"})&&files==before);});
 check("game-rule prepared writer independent readback precedes replacements",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";corruptRulesPrepared=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));require(files[SG_GAME_PLAYER_BLACKLIST]=="old-black\n"&&files[SG_GAME_WHITELIST]=="old-white\n");});
 check("game-rule silently dropped replacement cannot commit",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";silentRulesDrop=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));});
 check("game-rule concurrent foreign edit during prepare is preserved",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";changeRulesDuringPrepare=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));require(files[SG_GAME_PLAYER_BLACKLIST]=="foreign-changed\n"&&files[SG_GAME_WHITELIST]=="old-white\n");});
 check("game-rule trusted repair after corrupt source can retry",[&]{files[SG_GAME_RULE_JOURNAL]="{broken";require(!sgRecoverGameRuleFilesUnlocked());auto fixed=validRuleJournal;fixed["phase"]="committed";files[SG_GAME_RULE_JOURNAL]=fixed.dump();require(sgRecoverGameRuleFilesUnlocked());require(sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));});
 check("game-rule failed commit publication retains a trusted rollback image after restart",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";corruptRulesCommit=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));corruptRulesCommit=false;g_gameRuleRecoveryNeeded=true;require(sgRecoverGameRuleFilesUnlocked());require(files[SG_GAME_PLAYER_BLACKLIST]=="old-black\n"&&files[SG_GAME_WHITELIST]=="old-white\n");});

 const auto managedJournal=[&]{auto j=validRuleJournal;j["schemaVersion"]=2;j["owner"]="YMCC.GameRules";j["transactionId"]="fixture-transaction";j["newBlacklist"]="new-black\n";j["newWhitelist"]="new-white\n";return j;};
 check("game-rule trusted backup restores damaged primary and preserves bad bytes",[&]{const auto j=managedJournal();files[SG_GAME_RULE_BACKUP]=j.dump();files[SG_GAME_RULE_JOURNAL]="{damaged-primary";files[SG_GAME_PLAYER_BLACKLIST]="new-black\n";files[SG_GAME_WHITELIST]="new-white\n";require(sgRecoverGameRuleFilesUnlocked());require(files[SG_GAME_PLAYER_BLACKLIST]=="old-black\n"&&files[SG_GAME_WHITELIST]=="old-white\n");unsigned saved=0;for(const auto& item:files)if(item.first.find(L".ymcc-invalid-")!=std::wstring::npos&&item.second=="{damaged-primary")++saved;require(saved==1);});
 check("game-rule trusted primary repairs damaged backup",[&]{const auto j=managedJournal();files[SG_GAME_RULE_JOURNAL]=j.dump();files[SG_GAME_RULE_BACKUP]="{damaged-copy";files[SG_GAME_PLAYER_BLACKLIST]="new-black\n";files[SG_GAME_WHITELIST]="new-white\n";require(sgRecoverGameRuleFilesUnlocked());require(files[SG_GAME_PLAYER_BLACKLIST]=="old-black\n"&&files[SG_GAME_WHITELIST]=="old-white\n");});
 check("game-rule mismatched operation copies retain unknown ownership",[&]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";auto primary=managedJournal(),copy=primary;copy["transactionId"]="another-operation";files[SG_GAME_RULE_JOURNAL]=primary.dump();files[SG_GAME_RULE_BACKUP]=copy.dump();const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});
 for(const auto& future:std::vector<std::string>{"{\"schemaVersion\":3,\"bad\":",std::string("{\"schemaVersion\":3,\"x\":")+std::string(80,'[')+"0"+std::string(80,']')+"}"})check(("game-rule recognized future primary is not downgraded "+std::to_string(future.size())).c_str(),[&]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";files[SG_GAME_RULE_BACKUP]=managedJournal().dump();files[SG_GAME_RULE_JOURNAL]=future;const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});
 check("game-rule committed copy never rolls back a later user edit",[&]{auto j=managedJournal();j["phase"]="committed";files[SG_GAME_RULE_BACKUP]=j.dump();files[SG_GAME_RULE_JOURNAL]="{damage-after-commit";files[SG_GAME_PLAYER_BLACKLIST]="later-manual-rule\n";require(sgRecoverGameRuleFilesUnlocked());require(files[SG_GAME_PLAYER_BLACKLIST]=="later-manual-rule\n");});
 check("game-rule both invalid copies cannot invent original state",[]{files[SG_GAME_RULE_JOURNAL]="{first";files[SG_GAME_RULE_BACKUP]="{second";const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});
 check("game-rule repeated recovery failure reuses exact archived bytes",[&]{files[SG_GAME_RULE_BACKUP]=managedJournal().dump();files[SG_GAME_RULE_JOURNAL]="{archive-once";files[SG_GAME_PLAYER_BLACKLIST]="new-black\n";files[SG_GAME_WHITELIST]="new-white\n";failBlackOld=true;for(unsigned i=0;i<12;++i)require(!sgRecoverGameRuleFilesUnlocked());unsigned archives=0;for(const auto& item:files)if(item.first.find(L".ymcc-invalid-")!=std::wstring::npos)++archives;require(archives==1);failBlackOld=false;require(sgRecoverGameRuleFilesUnlocked());});

 check("game-rule future backup blocks legacy writer without changing either copy",[&]{auto j=managedJournal(),future=j;future["schemaVersion"]=3;files[SG_GAME_RULE_JOURNAL]=j.dump();files[SG_GAME_RULE_BACKUP]=future.dump();const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});
 check("game-rule missing primary can recover its owned prepared backup",[&]{auto j=managedJournal();files[SG_GAME_RULE_BACKUP]=j.dump();files[SG_GAME_PLAYER_BLACKLIST]="new-black\n";files[SG_GAME_WHITELIST]="new-white\n";require(sgRecoverGameRuleFilesUnlocked());require(files[SG_GAME_PLAYER_BLACKLIST]=="old-black\n"&&files[SG_GAME_WHITELIST]=="old-white\n");});
 check("game-rule completed primary protects new data when backup commit failed",[]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";failRuleBackupCommit=true;require(!sgWriteGameRuleFiles({L"new-black"},{L"new-white"}));g_gameRuleRecoveryNeeded=true;require(sgRecoverGameRuleFilesUnlocked());require(files[SG_GAME_PLAYER_BLACKLIST]=="new-black\n"&&files[SG_GAME_WHITELIST]=="new-white\n");});
 check("game-rule colliding archive slots preserve unknown files and retry",[&]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";files[SG_GAME_RULE_BACKUP]=managedJournal().dump();const std::string raw="{collision-original";files[SG_GAME_RULE_JOURNAL]=raw;const auto path=sgGameRuleArchivePath(SG_GAME_RULE_JOURNAL,raw);for(unsigned i=0;i<8;++i)files[i?path+L"-"+std::to_wstring(i):path]="foreign archive";const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);files[path]=raw;require(sgRecoverGameRuleFilesUnlocked());});

 for(const bool primaryForeign:{false,true})check(primaryForeign?"game-rule explicit foreign primary ownership is retained":"game-rule explicit foreign backup ownership is retained",[&]{files[SG_GAME_PLAYER_BLACKLIST]="old-black\n";files[SG_GAME_WHITELIST]="old-white\n";auto own=managedJournal(),foreign=own;foreign["owner"]="Foreign.Owner";files[SG_GAME_RULE_JOURNAL]=(primaryForeign?foreign:own).dump();files[SG_GAME_RULE_BACKUP]=(primaryForeign?own:foreign).dump();const auto before=files;require(!sgRecoverGameRuleFilesUnlocked()&&files==before);});

 check("game-rule UTF8 BOM is decoded without modifying its raw original",[]{const std::string raw=std::string("\xef\xbb\xbf",3)+"manual.exe\r\n";files[SG_GAME_PLAYER_BLACKLIST]=raw;require(sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST)=="manual.exe\r\n");require(files[SG_GAME_PLAYER_BLACKLIST]==raw);});
 check("game-rule valid Unicode comments CRLF and indentation retain bytes",[]{const std::string raw="# valid \xe6\xb8\xb8\xe6\x88\x8f\r\n\tgame*.exe\r\n";files[SG_GAME_PLAYER_BLACKLIST]=raw;require(sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST)==raw);});
 for(const auto& raw:std::vector<std::string>{std::string("\xff",1),std::string("\xc0\xaf",2),std::string("\xed\xa0\x80",3),std::string("\xf4\x90\x80\x80",4),std::string("game\0other",10),std::string("\xff\xfeg\0",4),std::string("\xfe\xff\0g",4),std::string("game\x1bname",9),std::string(1024*1024+1,'x')}){const auto name="game-rule invalid text preserved "+std::to_string(raw.size())+" "+std::to_string(static_cast<unsigned char>(raw[0]));check(name.c_str(),[&]{files[SG_GAME_PLAYER_BLACKLIST]=raw;const auto before=files;bool rejected=false;try{sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST);}catch(...){rejected=true;}require(rejected&&files==before);files[SG_GAME_PLAYER_BLACKLIST]="repaired.exe\n";require(sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST)=="repaired.exe\n");});}
 check("game-rule text byte limit exact boundary remains readable",[]{const std::string raw="#"+std::string(1024*1024-2,'x')+"\n";files[SG_GAME_PLAYER_BLACKLIST]=raw;require(sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST)==raw);});
 check("game-rule missing and empty TXT use original empty preference default",[]{require(sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST).empty()&&!files.count(SG_GAME_PLAYER_BLACKLIST));files[SG_GAME_PLAYER_BLACKLIST]="";require(sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST).empty());});
 check("game-rule text error repair storm has no permanent failure latch",[]{for(unsigned i=0;i<12;++i){files[SG_GAME_PLAYER_BLACKLIST]=std::string("\xff",1);bool refused=false;try{sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST);}catch(...){refused=true;}require(refused);files[SG_GAME_PLAYER_BLACKLIST]="safe.exe\n";require(sgReadGameRulesText(SG_GAME_PLAYER_BLACKLIST)=="safe.exe\n");}});
 for(const auto& rule:std::vector<std::wstring>{L"game\nexplorer",L"game\rexplorer",L"game\texplorer",L"game#comment",std::wstring(L"game\0other",10)})check(("game-rule formatter rejects unrepresentable entry "+std::to_string(rule.size())+" "+std::to_string(static_cast<unsigned>(rule[4]))).c_str(),[&]{bool refused=false;try{sgGameRuleFileContent({rule});}catch(...){refused=true;}require(refused);});
 check("game-rule single writer late pending metadata cannot be bypassed",[]{files[SG_GAME_PLAYER_BLACKLIST]="manual-black\n";files[SG_GAME_WHITELIST]="old-white\n";sgReadGameRulesText(SG_GAME_WHITELIST);files[SG_GAME_RULE_JOURNAL]="{late-bad";const auto before=files;require(!sgWriteGameRuleFile(SG_GAME_WHITELIST,{L"new-white"})&&files==before);});
 check("game-rule single writer verifies a silently dropped publication",[]{files[SG_GAME_PLAYER_BLACKLIST]="manual-black\n";files[SG_GAME_WHITELIST]="old-white\n";silentRulesDrop=true;require(!sgWriteGameRuleFile(SG_GAME_WHITELIST,{L"new-white"}));require(files[SG_GAME_WHITELIST]=="old-white\n");});
 check("game-rule single writer inherits durable commit-loss recovery",[]{files[SG_GAME_PLAYER_BLACKLIST]="# keep exact\r\nmanual-black\r\n";files[SG_GAME_WHITELIST]="old-white\n";corruptRulesCommit=true;require(!sgWriteGameRuleFile(SG_GAME_WHITELIST,{L"new-white"}));corruptRulesCommit=false;g_gameRuleRecoveryNeeded=true;require(sgRecoverGameRuleFilesUnlocked());require(files[SG_GAME_WHITELIST]=="old-white\n"&&files[SG_GAME_PLAYER_BLACKLIST]=="# keep exact\r\nmanual-black\r\n");});
 check("game-rule single writer preserves absent unrelated blacklist",[]{files[SG_GAME_WHITELIST]="old-white\n";require(sgWriteGameRuleFile(SG_GAME_WHITELIST,{L"new-white"}));require(!files.count(SG_GAME_PLAYER_BLACKLIST)&&files[SG_GAME_WHITELIST]=="new-white\n");});

 for(const auto& invalid:std::vector<json>{nullptr,true,42,json::object(),json::array()})check(("game-rule actual setter rejects wrong entry type "+invalid.dump()).c_str(),[&]{files[SG_GAME_PLAYER_BLACKLIST]="manual-black\n";files[SG_GAME_WHITELIST]="old-white\n";const auto before=files;const auto result=fixtureRuleSet({{"whitelist",json::array({invalid})}});require(result.at("ok")==false&&files==before&&ruleEvents==0);});
 for(const auto& invalid:std::vector<std::string>{""," \t "})check(("game-rule actual setter rejects blank instead of clearing "+std::to_string(invalid.size())).c_str(),[&]{files[SG_GAME_WHITELIST]="old-white\n";const auto before=files;const auto result=fixtureRuleSet({{"whitelist",json::array({invalid})}});require(result.at("ok")==false&&files==before&&ruleEvents==0);});
 check("game-rule actual setter explicit empty array can clear user list",[]{files[SG_GAME_WHITELIST]="old-white\n";const auto result=fixtureRuleSet({{"whitelist",json::array()}});require(result.at("ok")==true&&result.at("whitelist").empty()&&files[SG_GAME_WHITELIST].empty()&&ruleEvents==1);});
 check("game-rule actual setter Unicode names roundtrip with original codecs",[]{const std::string name="\xe6\xb8\xb8\xe6\x88\x8f";const auto result=fixtureRuleSet({{"whitelist",json::array({name+".exe"})}});require(result.at("ok")==true&&result.at("whitelist")==json::array({name})&&files[SG_GAME_WHITELIST]==name+"\n");});

 check("game-rule actual setter preserves library managed marker ownership",[]{files[SG_GAME_WHITELIST]="manual\n# BEGIN YMCC custom-steam-library managed rules\nalpha\n# END YMCC custom-steam-library managed rules\n";auto result=fixtureRuleSet({{"whitelist",json::array({"manual","alpha","new-manual"})}});require(result.at("ok")==true);const auto& text=files[SG_GAME_WHITELIST];require(text=="manual\nnew-manual\n# BEGIN YMCC custom-steam-library managed rules\nalpha\n# END YMCC custom-steam-library managed rules\n");});
 check("game-rule actual setter rejects ambiguous managed block before writes",[]{files[SG_GAME_WHITELIST]="manual\n# BEGIN YMCC custom-steam-library managed rules\nalpha\n";const auto before=files;bool refused=false;try{fixtureRuleSet({{"whitelist",json::array({"manual","alpha"})}});}catch(...){refused=true;}require(refused&&files==before&&ruleEvents==0);});
 check("game-rule managed FEFF name has no extra mid-file BOM",[]{const std::string mark="\xef\xbb\xbf";const auto original=std::string("manual\n# BEGIN YMCC custom-steam-library managed rules\n")+mark+"game\n# END YMCC custom-steam-library managed rules\n";const auto text=sgGameRuleWhitelistContent(original,{L"manual",L"\ufeffgame"});require(text==original);});

 // Extend the original group in place. No product/window/device entry is run.
 const std::array<std::wstring,3> batchPaths={SG_GAME_SYSTEM_BLACKLIST,SG_GAME_PLAYER_BLACKLIST,SG_GAME_WHITELIST};
 const auto batchDefaults=[](){std::vector<std::wstring> rules;for(const auto* rule:SG_BLACKLIST)rules.emplace_back(rule);rules.emplace_back(L"yemancc");return rules;};
 const auto batchSeed=[](){files[SG_GAME_SYSTEM_BLACKLIST]="system.exe\n";files[SG_GAME_PLAYER_BLACKLIST]="player.exe\n";files[SG_GAME_WHITELIST]="allowed.exe\n";};
 const auto batchGuardReleased=[](){require(fixtureRuleGuard.creates==1&&fixtureRuleGuard.opens==1&&fixtureRuleGuard.waits==1&&fixtureRuleGuard.releases==1&&fixtureRuleGuard.closes==1&&fixtureRuleGuard.held==0);};
 const auto batchFresh=[&](){batchGuardReleased();require(rawReads==3&&fixtureRuleReadPaths==std::vector<std::wstring>(batchPaths.begin(),batchPaths.end()));};
 check("game-rule full snapshot keeps one guard through reading and parsing",[&]{
  batchSeed();unsigned reads=0,parses=0;
  fixtureRuleReadProbe=[&](const std::wstring& p){if(std::find(batchPaths.begin(),batchPaths.end(),p)!=batchPaths.end()){++reads;require(fixtureRuleGuard.held==1&&fixtureRuleFilesMutexHeld()&&!g_gameRuleRecoveryNeeded);}};
  fixtureRuleParseProbe=[&]{++parses;require(fixtureRuleGuard.held==1&&!fixtureRuleFilesMutexHeld());};
  NativeGameRulesDiskStamp stamps;const auto rules=nativeReadGameRulesSnapshotLocked(stamps);
  batchGuardReleased();require(reads==3&&parses==1&&stamps.size()==4&&rules.known&&sgNameExcludedBy(L"player",rules.excludes)&&rules.whitelist==std::vector<std::wstring>({L"allowed"}));
 });
 check("game-rule full snapshot rejects an in-flight same-size external edit",[&]{
  batchSeed();fixtureRuleParseProbe=[&]{files[SG_GAME_WHITELIST]="changed.exe\n";fileStamps[SG_GAME_WHITELIST]=++stamp;};
  NativeGameRulesDiskStamp stamps;bool rejected=false;try{nativeReadGameRulesSnapshotLocked(stamps);}catch(const std::exception& e){rejected=std::string(e.what())=="Game rules changed during the coordinated read";}
  batchGuardReleased();require(rejected&&std::none_of(stamps.begin(),stamps.end(),[](const auto& e){return e.available;})&&files[SG_GAME_WHITELIST]=="changed.exe\n");
 });
 check("game-rule full snapshot keeps abandoned recovery fail-closed",[&]{
  batchSeed();g_gameRuleRecoveryNeeded=false;files[SG_GAME_RULE_JOURNAL]="{bad-debt";const auto before=files;FixtureAbandonedRuleMutex abandoned;
  NativeGameRulesDiskStamp stamps;bool rejected=false;try{nativeReadGameRulesSnapshotLocked(stamps);}catch(const std::exception& e){rejected=std::string(e.what())=="Game-rule recovery is pending";}
  batchGuardReleased();require(rejected&&fixtureRuleGuard.abandoned==1&&g_gameRuleRecoveryNeeded&&std::none_of(stamps.begin(),stamps.end(),[](const auto& e){return e.available;})&&files==before&&std::find(fixtureRuleReadPaths.begin(),fixtureRuleReadPaths.end(),SG_GAME_SYSTEM_BLACKLIST)==fixtureRuleReadPaths.end());
  files.erase(SG_GAME_RULE_JOURNAL);fixtureResetRuleObservation();const auto recovered=nativeReadGameRulesSnapshotLocked(stamps);
  batchGuardReleased();require(!g_gameRuleRecoveryNeeded&&recovered.known&&recovered.whitelist==std::vector<std::wstring>({L"allowed"}));
 });
 check("game-rule metadata probes all four paths and distinguishes missing from unavailable",[&]{
  batchSeed();files.erase(SG_GAME_PLAYER_BLACKLIST);fileStamps[SG_GAME_SYSTEM_BLACKLIST]=17;
  std::vector<std::wstring> observed;fixtureRuleMetadataProbe=[&](const std::wstring& p)->DWORD{observed.push_back(p);return p==SG_GAME_WHITELIST?ERROR_ACCESS_DENIED:ERROR_SUCCESS;};
  const auto result=nativeGameRulesDiskStamp();fixtureRuleMetadataProbe={};
  require(observed==std::vector<std::wstring>({SG_GAME_SYSTEM_BLACKLIST,SG_GAME_PLAYER_BLACKLIST,SG_GAME_WHITELIST,GAME_CUSTOM_CONFIG_JSON}));
  require(result.size()==4&&result[0].available&&result[0].exists&&result[0].modified==17&&result[0].size==files.at(SG_GAME_SYSTEM_BLACKLIST).size()&&
   result[1].available&&!result[1].exists&&!result[2].available&&!result[2].exists&&result[3].available&&!result[3].exists);
 });
 check("game-rule batch matches independent semantics with three fresh reads and one coordination",[&]{
  files[SG_GAME_SYSTEM_BLACKLIST]=std::string("\xef\xbb\xbf",3)+"# system\r\n C:\\Games\\SYSTEM*.EXE # comment\r\nShared.EXE\n\xe6\xb8\xb8\xe6\x88\x8f.exe\n";
  files[SG_GAME_PLAYER_BLACKLIST]="\tPlayer.EXE\r\nshared.exe\n";
  files[SG_GAME_WHITELIST]=std::string("\xef\xbb\xbf",3)+"# whitelist\r\n ALLOW*.EXE\nallow*.exe\n\xe6\xb8\xb8\xe6\x88\x8f.EXE # Unicode\n";
  const auto before=files;const auto independentExcludes=sgExcludes(),independentWhitelist=sgGameWhitelist();
  require(rawReads==3&&fixtureRuleGuard.creates==3&&fixtureRuleGuard.releases==3&&fixtureRuleGuard.closes==3);
  auto expected=batchDefaults();for(const auto* rule:{L"system*",L"shared",L"\u6e38\u620f",L"player",L"shared"})expected.emplace_back(rule);
  require(independentExcludes==expected&&independentWhitelist==std::vector<std::wstring>({L"allow*",L"\u6e38\u620f"}));
  fixtureResetRuleObservation();std::vector<std::wstring> excludes={L"old-excludes"},whitelist={L"old-whitelist"};sgReadRecognitionGameRules(excludes,whitelist);
  batchFresh();require(excludes==independentExcludes&&whitelist==independentWhitelist&&files==before&&fixtureRuleJournalProbes==0);
  std::shared_ptr<const std::vector<std::wstring>> first,second;
  for(auto* lease:{&first,&second}){
   fixtureResetRuleObservation();sgReadRecognitionGameRules(excludes,whitelist,lease);
   batchFresh();require(*lease&&excludes.empty()&&whitelist==independentWhitelist&&files==before);
  }
  require(first==second);
  auto valveExpected=independentExcludes;
  valveExpected.erase(valveExpected.begin(),valveExpected.begin()+std::size(SG_BLACKLIST));
  const auto& [prefix,count]=SG_BLACKLIST_WITHOUT_MONITOR_DUPLICATES;
  for(auto i=count;i>0;--i)valveExpected.insert(valveExpected.begin(),std::wstring(prefix[i-1]));
  require(*first==valveExpected);
  files[SG_GAME_PLAYER_BLACKLIST]="changed.exe";
  fixtureResetRuleObservation();sgReadRecognitionGameRules(excludes,whitelist,&second);
  batchFresh();require((second?*second:excludes).back()==L"changed"&&*first==valveExpected);
 });
 check("game-rule batch missing and empty files retain defaults without creating files",[&]{
  for(unsigned mask=0;mask<8;++mask){for(unsigned i=0;i<batchPaths.size();++i){files.erase(batchPaths[i]);if(mask&(1u<<i))files[batchPaths[i]]="";}const auto before=files;fixtureResetRuleObservation();std::vector<std::wstring> excludes={L"stale"},whitelist={L"stale"};sgReadRecognitionGameRules(excludes,whitelist);batchFresh();require(excludes==batchDefaults()&&whitelist.empty()&&files==before);}
 });
 check("game-rule batch sees same-size external edits on every call without journal polling",[&]{
  std::vector<std::wstring> excludes,whitelist;sgReadRecognitionGameRules(excludes,whitelist);require(!g_gameRuleRecoveryNeeded);
  for(unsigned i=0;i<6;++i){const auto suffix=std::to_string(i);files[SG_GAME_SYSTEM_BLACKLIST]="system-"+suffix+".exe\n";files[SG_GAME_PLAYER_BLACKLIST]="player-"+suffix+".exe\n";files[SG_GAME_WHITELIST]="white-"+suffix+".exe\n";const auto before=files;fixtureResetRuleObservation();sgReadRecognitionGameRules(excludes,whitelist);auto expected=batchDefaults();expected.push_back(L"system-"+std::to_wstring(i));expected.push_back(L"player-"+std::to_wstring(i));batchFresh();require(excludes==expected&&whitelist==std::vector<std::wstring>({L"white-"+std::to_wstring(i)})&&files==before&&fixtureRuleJournalProbes==0);}
 });
 check("game-rule batch holds both locks for reads and releases before parsing and publication",[&]{
  batchSeed();std::vector<std::wstring> excludes={L"old-excludes"},whitelist={L"old-whitelist"};unsigned readProbes=0,parseProbes=0;
  fixtureRuleReadProbe=[&](const std::wstring& p){require(fixtureRuleGuard.held==1&&fixtureRuleFilesMutexHeld());if(std::find(batchPaths.begin(),batchPaths.end(),p)!=batchPaths.end())++readProbes;require(excludes==std::vector<std::wstring>({L"old-excludes"})&&whitelist==std::vector<std::wstring>({L"old-whitelist"}));};
  fixtureRuleParseProbe=[&]{++parseProbes;require(fixtureRuleGuard.held==0&&!fixtureRuleFilesMutexHeld());require(excludes==std::vector<std::wstring>({L"old-excludes"})&&whitelist==std::vector<std::wstring>({L"old-whitelist"}));};
  sgReadRecognitionGameRules(excludes,whitelist);fixtureRuleReadProbe={};fixtureRuleParseProbe={};batchFresh();require(readProbes==3&&parseProbes==1&&sgNameExcludedBy(L"player",excludes)&&whitelist==std::vector<std::wstring>({L"allowed"}));
 });
 for(unsigned failed=0;failed<batchPaths.size();++failed){const auto label=std::string("game-rule batch invalid UTF8 retains both outputs at ")+std::to_string(failed);check(label.c_str(),[&]{
  batchSeed();files[batchPaths[failed]]=std::string("\xff",1);const auto before=files;std::vector<std::wstring> excludes={L"old-excludes"},whitelist={L"old-whitelist"};bool rejected=false;try{sgReadRecognitionGameRules(excludes,whitelist);}catch(const std::exception&){rejected=true;}batchGuardReleased();
  require(rejected&&rawReads==static_cast<int>(failed+1)&&excludes==std::vector<std::wstring>({L"old-excludes"})&&whitelist==std::vector<std::wstring>({L"old-whitelist"})&&files==before);
  files[batchPaths[failed]]="repaired.exe\n";fixtureResetRuleObservation();sgReadRecognitionGameRules(excludes,whitelist);batchFresh();require(excludes!=std::vector<std::wstring>({L"old-excludes"})&&whitelist!=std::vector<std::wstring>({L"old-whitelist"}));
 });}
 for(unsigned failed=0;failed<batchPaths.size();++failed){const auto label=std::string("game-rule batch IO failure retains both outputs at ")+std::to_string(failed);check(label.c_str(),[&]{
  batchSeed();fixtureRuleReadFailure=batchPaths[failed];const auto before=files;std::vector<std::wstring> excludes={L"old-excludes"},whitelist={L"old-whitelist"};bool rejected=false;try{sgReadRecognitionGameRules(excludes,whitelist);}catch(const std::exception&){rejected=true;}batchGuardReleased();
  require(rejected&&rawReads==static_cast<int>(failed+1)&&excludes==std::vector<std::wstring>({L"old-excludes"})&&whitelist==std::vector<std::wstring>({L"old-whitelist"})&&files==before);
  fixtureRuleReadFailure.clear();fixtureResetRuleObservation();sgReadRecognitionGameRules(excludes,whitelist);batchFresh();require(sgNameExcludedBy(L"player",excludes)&&whitelist==std::vector<std::wstring>({L"allowed"}));
 });}
 for(int fault:{1,2,3}){const auto label=std::string("game-rule batch coordination failure preserves outputs and closes real handles ")+std::to_string(fault);check(label.c_str(),[&]{
  batchSeed();fixtureRuleGuardFault=fault;const auto before=files;std::vector<std::wstring> excludes={L"old-excludes"},whitelist={L"old-whitelist"};bool rejected=false;try{sgReadRecognitionGameRules(excludes,whitelist);}catch(const std::exception&){rejected=true;}
  require(rejected&&rawReads==0&&fixtureRuleJournalProbes==0&&g_gameRuleRecoveryNeeded&&files==before&&excludes==std::vector<std::wstring>({L"old-excludes"})&&whitelist==std::vector<std::wstring>({L"old-whitelist"}));
  require(fixtureRuleGuard.creates==1&&fixtureRuleGuard.opens==(fault==1?0u:1u)&&fixtureRuleGuard.waits==(fault==1?0u:1u)&&fixtureRuleGuard.closes==(fault==1?0u:1u)&&fixtureRuleGuard.releases==0&&fixtureRuleGuard.held==0);
  fixtureRuleGuardFault=0;fixtureResetRuleObservation();sgReadRecognitionGameRules(excludes,whitelist);batchFresh();require(sgNameExcludedBy(L"player",excludes)&&whitelist==std::vector<std::wstring>({L"allowed"}));
 });}
 check("game-rule batch completes pending recovery before its first system read",[&]{
  files[SG_GAME_RULE_JOURNAL]=managedJournal().dump();files[SG_GAME_RULE_BACKUP]=managedJournal().dump();files[SG_GAME_PLAYER_BLACKLIST]="new-black\n";files[SG_GAME_WHITELIST]="new-white\n";unsigned restoredReads=0;
  fixtureRuleReadProbe=[&](const std::wstring& p){require(fixtureRuleGuard.held==1);if(p==SG_GAME_SYSTEM_BLACKLIST){++restoredReads;require(files[SG_GAME_PLAYER_BLACKLIST]=="old-black\n"&&files[SG_GAME_WHITELIST]=="old-white\n"&&!g_gameRuleRecoveryNeeded);}};
  std::vector<std::wstring> excludes,whitelist;sgReadRecognitionGameRules(excludes,whitelist);fixtureRuleReadProbe={};batchGuardReleased();require(restoredReads==1&&sgNameExcludedBy(L"old-black",excludes)&&!sgNameExcludedBy(L"new-black",excludes)&&whitelist==std::vector<std::wstring>({L"old-white"})&&!files.count(SG_GAME_RULE_JOURNAL)&&!files.count(SG_GAME_RULE_BACKUP));
 });
 check("game-rule batch failed restoration retains both outputs and retries pending recovery",[&]{
  files[SG_GAME_RULE_JOURNAL]=managedJournal().dump();files[SG_GAME_RULE_BACKUP]=managedJournal().dump();files[SG_GAME_PLAYER_BLACKLIST]="new-black\n";files[SG_GAME_WHITELIST]="new-white\n";const auto before=files;failBlackOld=true;
  std::vector<std::wstring> excludes={L"old-excludes"},whitelist={L"old-whitelist"};bool rejected=false;try{sgReadRecognitionGameRules(excludes,whitelist);}catch(const std::exception&){rejected=true;}batchGuardReleased();require(rejected&&g_gameRuleRecoveryNeeded&&files==before&&excludes==std::vector<std::wstring>({L"old-excludes"})&&whitelist==std::vector<std::wstring>({L"old-whitelist"})&&std::find(fixtureRuleReadPaths.begin(),fixtureRuleReadPaths.end(),SG_GAME_SYSTEM_BLACKLIST)==fixtureRuleReadPaths.end());
  failBlackOld=false;fixtureResetRuleObservation();sgReadRecognitionGameRules(excludes,whitelist);batchGuardReleased();require(!g_gameRuleRecoveryNeeded&&sgNameExcludedBy(L"old-black",excludes)&&whitelist==std::vector<std::wstring>({L"old-white"}));
 });
 check("game-rule batch real abandoned mutex reopens the completed boolean recovery gate",[&]{
  std::vector<std::wstring> excludes,whitelist;sgReadRecognitionGameRules(excludes,whitelist);require(!g_gameRuleRecoveryNeeded);
  files[SG_GAME_RULE_JOURNAL]=managedJournal().dump();files[SG_GAME_RULE_BACKUP]=managedJournal().dump();files[SG_GAME_PLAYER_BLACKLIST]="new-black\n";files[SG_GAME_WHITELIST]="new-white\n";FixtureAbandonedRuleMutex abandoned;fixtureResetRuleObservation();
  sgReadRecognitionGameRules(excludes,whitelist);batchGuardReleased();require(fixtureRuleGuard.abandoned==1&&!g_gameRuleRecoveryNeeded&&sgNameExcludedBy(L"old-black",excludes)&&!sgNameExcludedBy(L"new-black",excludes)&&whitelist==std::vector<std::wstring>({L"old-white"})&&!files.count(SG_GAME_RULE_JOURNAL)&&!files.count(SG_GAME_RULE_BACKUP));
 });
 check("game-rule batch real abandoned mutex blocks corrupt debt without partial publication",[&]{
  std::vector<std::wstring> excludes,whitelist;sgReadRecognitionGameRules(excludes,whitelist);require(!g_gameRuleRecoveryNeeded);excludes={L"old-excludes"};whitelist={L"old-whitelist"};files[SG_GAME_RULE_JOURNAL]="{late-corrupt-debt";const auto before=files;FixtureAbandonedRuleMutex abandoned;fixtureResetRuleObservation();
  bool rejected=false;try{sgReadRecognitionGameRules(excludes,whitelist);}catch(const std::exception&){rejected=true;}batchGuardReleased();require(rejected&&fixtureRuleGuard.abandoned==1&&g_gameRuleRecoveryNeeded&&files==before&&excludes==std::vector<std::wstring>({L"old-excludes"})&&whitelist==std::vector<std::wstring>({L"old-whitelist"})&&std::find(fixtureRuleReadPaths.begin(),fixtureRuleReadPaths.end(),SG_GAME_SYSTEM_BLACKLIST)==fixtureRuleReadPaths.end());
  files.erase(SG_GAME_RULE_JOURNAL);fixtureResetRuleObservation();sgReadRecognitionGameRules(excludes,whitelist);batchFresh();require(fixtureRuleGuard.abandoned==0&&!g_gameRuleRecoveryNeeded&&excludes==batchDefaults()&&whitelist.empty());
 });
 check("game-rule batch future recovery ownership retains both outputs and original bytes",[&]{
  batchSeed();auto future=managedJournal();future["schemaVersion"]=3;files[SG_GAME_RULE_BACKUP]=future.dump();const auto before=files;std::vector<std::wstring> excludes={L"old-excludes"},whitelist={L"old-whitelist"};bool rejected=false;try{sgReadRecognitionGameRules(excludes,whitelist);}catch(const std::exception&){rejected=true;}batchGuardReleased();require(rejected&&g_gameRuleRecoveryNeeded&&files==before&&excludes==std::vector<std::wstring>({L"old-excludes"})&&whitelist==std::vector<std::wstring>({L"old-whitelist"})&&std::find(fixtureRuleReadPaths.begin(),fixtureRuleReadPaths.end(),SG_GAME_SYSTEM_BLACKLIST)==fixtureRuleReadPaths.end());
 });
 if(cases.empty()||(exactCase&&cases.size()!=1)){std::cerr<<"Game-rule case selection matched no unique original assertion";return 2;}
 int failed=0;for(auto& c:cases)if(!c["ok"].get<bool>())failed++;std::cout<<json{{"passed",cases.size()-failed},{"failed",failed},{"cases",cases},{"selectedCase",exactCase?json(exactCase):json()}}.dump(2)<<"\n";return failed?1:0;
}
`;
cpp=cpp.replace('static std::string W2U(const std::wstring& v){return std::string(v.begin(),v.end());}',utf8Functions);
let startupFunctions=[];
if(startupOnly){
 startupFunctions=['startupParseJson','startupReadJsonFile','startupNormalizeAppConfig','startupNormalizeWindowState','loadConfig','saveWindowState','loadWindowState','reg_state','webViewRecoveryConfigMutex','webViewGpuStateValid','webViewBrowserFailureCooldown','webViewFailureMarkerValid','webViewPreserveDamagedState','webViewWriteStateVerified','webview_profile_dir','webview_failure_marker_path','webViewLocalTimestamp','webview_gpu_state_path','persistedWebViewGpuMode','persistSoftwareWebViewGpuMode','recordHealthyWebViewGpuBoot','webViewGpuModeName','webViewProcessKindName','webViewFailureReasonName','writeWebViewFailureMarker','isolateMarkedWebViewProfile'].filter(name=>source.includes(' '+name+'('));
 const atomicStart=source.indexOf('bool sgWriteFileAtomicFlags('),atomicEnd=source.indexOf('\n}',atomicStart);
 if(atomicStart<0||atomicEnd<0)throw Error('Missing actual window-state atomic writer');
 const packagedConfig=fs.readFileSync(path.join(root,'app.config.json'),'utf8');if(packagedConfig.includes(')YMCC_CFG_BYTES"'))throw Error('Unexpected packaged config delimiter');
 const gpuEnum=source.match(/^enum class WebViewGpuMode[^\n]+/m)[0];const infoStart=source.indexOf('struct WebViewFailureInfo {'),gpuInfo=source.slice(infoStart,source.indexOf('\n};',infoStart)+3);
 const startupSource=gpuEnum+'\nstatic WebViewGpuMode g_webviewGpuMode=WebViewGpuMode::Software;\n'+gpuInfo+'\n'+utf8Functions+'\n'+source.slice(atomicStart,atomicEnd+2)+'\n'+fn('sgWriteFileAtomic')+'\n'+fn('sgReadFile')+'\n'+startupFunctions.map(name=>name==='startupReadJsonFile'?`#define GetFileAttributesW fixtureStartupParentAttributes\n${fn(name)}\n#undef GetFileAttributesW`:fn(name)).join('\n\n');
 const boot=source.slice(source.indexOf('    g_cfg = loadConfig();'),source.indexOf('    COLORREF bgClr = currentWindowBackgroundColor();',source.indexOf('    g_cfg = loadConfig();')));
 const consumed=[...new Set(boot.match(/winCfg\.value\((?:[^()]|\([^()]*\))*\)/g)||[])];
 const pointerExpressions=[...new Set(source.match(/g_cfg\.value\("\/window\/[^"]+"_json_pointer,\s*(?:[^()]|\([^()]*\))*\)/g)||[])];
 if(consumed.length<12)throw Error('Missing actual startup configuration consumer expressions');
 const consume='static void consumeStartupConfig(const json& g_cfg){auto winCfg=g_cfg.value("window",json::object());'+[...consumed,...pointerExpressions].map(text=>'(void)('+text+');').join('\n')+'if(g_cfg.contains("permissions")&&g_cfg["permissions"].is_object())for(const auto& [_,value]:g_cfg["permissions"].items())(void)value.get<bool>();}';
 cpp=String.raw`#define NOMINMAX
#include <windows.h>
#include <filesystem>
#include <fstream>
#include <string>
#include <array>
#include <set>
#include <map>
#include <functional>
#include <iostream>
#include <climits>
#include <ctime>
#include <algorithm>
#include <atomic>
#include <mutex>
#include <cwctype>
#include <thread>
#include <cstdlib>
#include "WebView2.h"
#include "json.hpp"
using json=nlohmann::json;using namespace nlohmann::literals;namespace fspath=std::filesystem;
static std::vector<std::wstring> fixtureAssetDirs;
static std::wstring fixtureAppData,g_stateFile;
static bool g_saveWindowState=true;
static const int IDR_CONFIG=1;
static std::string fixtureEmbeddedConfig;
static std::wstring fixtureWebViewData;
static std::string fixtureRuntime="fixture-webview-runtime";
static unsigned fixtureIsolations=0,fixtureCrashReports=0;
static bool fixtureIsolationSucceeds=true;
static std::wstring webview_data_dir(){return fixtureWebViewData;}
static unsigned fixtureRuntimeQueries=0;
static std::string available_webview_runtime_version(){++fixtureRuntimeQueries;return fixtureRuntime;}
static bool isolateWebViewProfile(const char*,fspath::path* movedTo=nullptr){++fixtureIsolations;if(movedTo)*movedTo=fspath::path(fixtureWebViewData)/L"inert-isolated-profile";return fixtureIsolationSucceeds;}
static void reportBrowserCrashModule(const fspath::path&,int){++fixtureCrashReports;}

static bool fixturePlacementOk=true;
static thread_local WINDOWPLACEMENT fixturePlacement{sizeof(WINDOWPLACEMENT)};
static HWND g_hwnd=nullptr;
static struct {bool active() const {return false;}} g_gameOverlay;
static struct {bool editing=false;bool active(){return editing;}} g_controllerEditorWidth;
static int fixtureWriteFault=0;
static bool fixtureFlushFault=false,fixtureSilentReplace=false;
static BOOL fixtureWriteFile(HANDLE handle,LPCVOID data,DWORD count,LPDWORD written,LPOVERLAPPED overlap){if(fixtureWriteFault==1){SetLastError(ERROR_WRITE_FAULT);return FALSE;}return ::WriteFile(handle,data,fixtureWriteFault==2&&count?count-1:count,written,overlap);}
static BOOL fixtureFlushFileBuffers(HANDLE handle){if(fixtureFlushFault){SetLastError(ERROR_WRITE_FAULT);return FALSE;}return ::FlushFileBuffers(handle);}
static BOOL fixtureMoveFileExW(LPCWSTR from,LPCWSTR to,DWORD flags){if(fixtureSilentReplace){::DeleteFileW(from);return TRUE;}return ::MoveFileExW(from,to,flags);}
#define WriteFile fixtureWriteFile
#define FlushFileBuffers fixtureFlushFileBuffers
#define MoveFileExW fixtureMoveFileExW
static BOOL fixtureGetWindowPlacement(HWND,WINDOWPLACEMENT* result){if(!fixturePlacementOk)return FALSE;*result=fixturePlacement;return TRUE;}
#define GetWindowPlacement fixtureGetWindowPlacement
static std::map<std::string,std::function<json(const json&)>> startupIpc;
static void ipc_on(const char* name,std::function<json(const json&)> action){startupIpc[name]=std::move(action);}

static std::vector<std::wstring> production_asset_dirs(){return fixtureAssetDirs;}
static std::wstring app_data_dir(){return fixtureAppData;}
static std::string loadResourceString(int){return fixtureEmbeddedConfig;}
static thread_local unsigned startupParentProbes=0;
static DWORD fixtureStartupParentAttributes(LPCWSTR path){++startupParentProbes;return ::GetFileAttributesW(path);}
`+'\n'+startupSource+'\n'+consume+String.raw`
static void need(bool value,const char* why){if(!value)throw std::runtime_error(why);}
static void put(const fspath::path& path,const std::string& raw){fspath::create_directories(path.parent_path());std::ofstream out(path,std::ios::binary);out.write(raw.data(),static_cast<std::streamsize>(raw.size()));out.flush();need(static_cast<bool>(out),"fixture write failed");}
static std::string bytes(const fspath::path& path){std::ifstream input(path,std::ios::binary);return {std::istreambuf_iterator<char>(input),std::istreambuf_iterator<char>()};}
int main(){try{
 const fspath::path root=LR"YMCC_START_ROOT(@@ROOT@@)YMCC_START_ROOT";fspath::create_directories(root);json cases=json::array();
 const auto packaged=json::parse(R"YMCC_CFG_BYTES(@@PACKAGED_CONFIG@@)YMCC_CFG_BYTES");
 const json embedded={{"window",{{"title","embedded-default"},{"width",580},{"height",780},{"fullHeight",true},{"saveWindowState",false}}}};
 auto check=[&](const std::string& name,const std::function<void(const fspath::path&)>& action){const auto selected=std::getenv("YMCC_STARTUP_CONFIG_CASE");if(selected&&name!=selected)return;const auto scope=std::getenv("YMCC_STARTUP_CONFIG_SCOPE");if(scope&&name.rfind(std::string(scope),0)!=0)return;const auto dir=root/std::to_wstring(cases.size());fspath::create_directories(dir);fixtureAssetDirs={(dir/L"first").wstring(),(dir/L"second").wstring()};fixtureAppData=(dir/L"legacy").wstring();g_stateFile=(dir/L"window-state.json").wstring();g_saveWindowState=true;fixtureEmbeddedConfig=embedded.dump();fixtureWebViewData=(dir/L"webview").wstring();fspath::create_directories(fixtureWebViewData);fixtureRuntime="fixture-webview-runtime";fixtureIsolations=fixtureCrashReports=0;fixtureIsolationSucceeds=true;fixturePlacementOk=true;fixtureWriteFault=0;fixtureFlushFault=false;fixtureSilentReplace=false;g_controllerEditorWidth.editing=false;fixturePlacement={sizeof(WINDOWPLACEMENT)};fixturePlacement.rcNormalPosition={-120,40,580,940};fixturePlacement.showCmd=SW_SHOWNORMAL;reg_state();try{action(dir);cases.push_back({{"name",name},{"ok",true}});}catch(const std::exception& error){cases.push_back({{"name",name},{"ok",false},{"error",error.what()}});}};
 check("startup-config healthy file preserves typed window preferences",[&](const auto&){const json value={{"window",{{"title","custom"},{"width",600},{"height",900},{"fullHeight",true},{"rounded",false}}},{"unknown",{{"note","keep"}}}};put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",value.dump());const auto result=loadConfig();consumeStartupConfig(result);need(result==value,"healthy preferences changed");});
 check("startup-config read-only misses skip parent probes but legacy fallback still classifies",[&](const auto& dir){
    startupParentProbes=0;
    need(loadConfig()==embedded,"missing config did not retain embedded defaults");
    need(persistedWebViewGpuMode()==WebViewGpuMode::Default,"missing GPU state changed mode");
    recordHealthyWebViewGpuBoot();isolateMarkedWebViewProfile();
    need(startupParentProbes==0&&fixtureIsolations==0&&!fspath::exists(webview_gpu_state_path()),"read-only miss probed parents or changed state");
    json value;bool missing=false;
    need(!startupReadJsonFile((dir/L"absent"/L"settings.json").wstring(),value,&missing)&&missing&&startupParentProbes==2,"missing ancestor was not classified");
    const auto blocked=dir/L"ordinary-file";put(blocked,"{}");
    need(!startupReadJsonFile((blocked/L"settings.json").wstring(),value,&missing)&&!missing,"non-directory ancestor was classified as missing");
 });
 check("startup-config preimage survives parse rejection but not incomplete reads",[&](const auto& dir){
    const auto file=dir/L"preimage.json";
    json value;bool complete=false;std::string before;
    const std::string good="{\"note\":\""+std::string(65536,'a')+"\"}",bad=good.substr(0,good.size()-1);
    put(file,good);
    need(startupReadJsonFile(file.wstring(),value,nullptr,&before,&complete)&&complete&&before==good&&value["note"]==std::string(65536,'a'),"valid parse or original bytes changed");
    put(file,bad);
    need(!startupReadJsonFile(file.wstring(),value,nullptr,&before,&complete)&&complete&&before==bad,"malformed complete bytes lost");
    put(file,std::string((1u<<20)+1,'a'));
    need(!startupReadJsonFile(file.wstring(),value,nullptr,&before,&complete)&&!complete&&before.empty(),"oversized read published preimage");
    before="previous";complete=true;
    need(!startupReadJsonFile((dir/L"absent.json").wstring(),value,nullptr,&before,&complete)&&!complete&&before.empty(),"missing read published preimage");
 });
 for(const auto& bad:std::vector<json>{nullptr,true,7,"broken",json::array()})check("startup-config nonobject "+bad.dump(),[&,bad](const auto&){put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",bad.dump());const auto result=loadConfig();consumeStartupConfig(result);need(result==embedded,"nonobject did not reach embedded fallback");});
 for(const auto& bad:std::vector<json>{nullptr,true,42,"bad",json::array()})check("startup-config wrong window container "+bad.dump(),[&,bad](const auto&){put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",json{{"window",bad},{"unknown","keep"}}.dump());const auto result=loadConfig();consumeStartupConfig(result);need(result["window"].is_object(),"window container not repaired");});
 for(const auto& field:std::vector<std::string>{"title","width","height","minWidth","minHeight","frameless","rounded","saveWindowState","fullHeight","singleInstance","singleInstanceKey","showWhenReady","visible","allowWebviewPermissions","center","effect","backgroundColor","followSystemTheme"})check("startup-config bad consumed field "+field,[&,field](const auto&){auto value=embedded;value["window"][field]=json::array();value["unknown"]="keep";put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",value.dump());const auto result=loadConfig();consumeStartupConfig(result);need(result.value("unknown",std::string{})=="keep","valid unknown sibling lost");need(result["window"].value("title",std::string{})=="embedded-default","default title lost");need(!result["window"].contains(field)||!result["window"][field].is_array(),"invalid known field retained");});
 for(const auto& bad:std::vector<json>{nullptr,1,"false",json::array()})check("startup-config bad permission "+bad.dump(),[&,bad](const auto&){put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",json{{"permissions",{{"files",bad},{"network",false}}}}.dump());const auto result=loadConfig();consumeStartupConfig(result);need(!result["permissions"].value("files",false)&&result["permissions"]["network"]==false,"malformed permission enabled capability");});
 check("startup-config duplicate decoded key not authoritative",[&](const auto&){const auto raw=std::string("{\"window\":{\"width\":800},\"windo\\u0077\":{\"width\":900}}");put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",raw);need(loadConfig()==embedded,"duplicate config accepted");});
 check("startup-config overdeep falls back",[&](const auto&){json nested=json::object();for(unsigned i=0;i<70;++i)nested={{"n",nested}};put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",nested.dump());need(loadConfig()==embedded,"overdeep config accepted");});
 check("startup-config oversized file falls back without reading whole text",[&](const auto&){const auto path=fspath::path(fixtureAssetDirs[0])/L"app.config.json";put(path,"{}");fspath::resize_file(path,(1u<<20)+1);need(loadConfig()==embedded&&fspath::file_size(path)==(1u<<20)+1,"oversized config accepted or changed");});
 check("startup-config invalid bytes preserved and later repair read",[&](const auto&){const auto path=fspath::path(fixtureAssetDirs[0])/L"app.config.json";for(unsigned i=0;i<8;++i){const std::string bad="{\"window\":";put(path,bad);need(loadConfig()==embedded&&bytes(path)==bad,"bad config changed");put(path,embedded.dump());need(loadConfig()==embedded,"repair stuck");}});
 check("startup-config bad candidate can use second valid candidate",[&](const auto&){put(fspath::path(fixtureAssetDirs[0])/L"app.config.json","[]");const json second={{"window",{{"title","second"}}}};put(fspath::path(fixtureAssetDirs[1])/L"app.config.json",second.dump());need(loadConfig()==second,"second valid candidate ignored");});
 check("startup-config locked source defaults then recovers",[&](const auto&){const auto path=fspath::path(fixtureAssetDirs[0])/L"app.config.json";const json custom={{"window",{{"title","custom"}}}};put(path,custom.dump());HANDLE file=CreateFileW(path.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,0,nullptr);need(file!=INVALID_HANDLE_VALUE,"fixture lock failed");const auto blocked=loadConfig();CloseHandle(file);need(blocked==embedded&&loadConfig()==custom,"lock/read recovery failed");});
 const json normal={{"x",-120},{"y",40},{"w",700},{"h",900},{"maximized",false}};
 check("window-state valid geometry retained",[&](const auto&){put(g_stateFile,normal.dump());need(loadWindowState()==normal,"valid geometry changed");});
 for(const auto& bad:std::vector<json>{nullptr,true,7,"bad",json::array()})check("window-state nonobject defaults "+bad.dump(),[&,bad](const auto&){put(g_stateFile,bad.dump());need(loadWindowState().is_object()&&loadWindowState().empty(),"bad state accepted");});
 for(const auto& field:std::vector<std::string>{"x","y","w","h","maximized"})check("window-state wrong geometry type "+field,[&,field](const auto&){auto value=normal;value[field]="wrong";put(g_stateFile,value.dump());need(loadWindowState().is_object()&&loadWindowState().empty(),"wrong geometry type accepted");});
 for(const auto& dimension:std::vector<json>{0,-1,0.5,18446744073709551615ull})check("window-state invalid dimension "+dimension.dump(),[&,dimension](const auto&){auto value=normal;value["w"]=dimension;put(g_stateFile,value.dump());need(loadWindowState().is_object()&&loadWindowState().empty(),"invalid dimension accepted");});
 check("window-state corrupt primary does not revive legacy geometry",[&](const auto&){put(g_stateFile,"{bad");put(fspath::path(fixtureAppData)/L"window-state.json",normal.dump());need(loadWindowState().is_object()&&loadWindowState().empty(),"corrupt current state revived legacy");});
 check("window-state actual missing primary keeps legacy compatibility",[&](const auto&){put(fspath::path(fixtureAppData)/L"window-state.json",normal.dump());need(loadWindowState()==normal,"missing primary legacy load lost");});
 check("window-state disabled load does not read persisted state",[&](const auto&){put(g_stateFile,normal.dump());g_saveWindowState=false;need(loadWindowState().empty(),"disabled state load consumed file");});

 check("startup-config actual packaged defaults survive corrupt external file",[&](const auto&){fixtureEmbeddedConfig=packaged.dump();const auto path=fspath::path(fixtureAssetDirs[0])/L"app.config.json";put(path,"{bad");const auto actual=loadConfig();consumeStartupConfig(actual);need(actual==packaged&&actual["window"]["width"]==580&&actual["window"]["saveWindowState"]==false&&bytes(path)=="{bad","packaged defaults changed or corrupt source lost");});
 unsigned malformedIndex=0;
 for(const auto& raw:std::vector<std::string>{"", "{} trailing", "{\"x\":1,}", std::string("{\"window\":\"\xff\"}"), "{\"schemaVersion\":2}", "{\"schemaVersion\":\"1\"}"})check("startup-config additional invalid document "+std::to_string(malformedIndex++),[&,raw](const auto&){const auto path=fspath::path(fixtureAssetDirs[0])/L"app.config.json";put(path,raw);need(loadConfig()==embedded&&bytes(path)==raw,"bad document accepted or changed");});
 check("startup-config BOM Unicode and duplicate names in different objects retained",[&](const auto&){const json value={{"window",{{"title","中文"}}},{"extension",{{"title","独立"}}}};put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",std::string("\xef\xbb\xbf")+value.dump());need(loadConfig()==value,"valid BOM/Unicode rejected");});
 check("startup-config malformed embedded config still yields safe object",[&](const auto&){fixtureEmbeddedConfig="{broken";const auto result=loadConfig();consumeStartupConfig(result);need(result.is_object()&&result.empty(),"invalid embedded fallback not safe");});
 for(const auto& value:std::vector<json>{-1,0,0.5,32769,18446744073709551615ull})check("startup-config out-of-range dimension "+value.dump(),[&,value](const auto&){auto config=embedded;config["window"]["width"]=value;put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",config.dump());const auto result=loadConfig();consumeStartupConfig(result);need(result["window"]["width"]==580,"invalid dimension did not default");});
 check("window-state locked primary does not resurrect legacy and recovers",[&](const auto&){put(g_stateFile,normal.dump());put(fspath::path(fixtureAppData)/L"window-state.json",json{{"x",10},{"y",20},{"w",500},{"h",600},{"maximized",true}}.dump());HANDLE held=CreateFileW(g_stateFile.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,0,nullptr);need(held!=INVALID_HANDLE_VALUE,"fixture lock failed");const auto result=loadWindowState();CloseHandle(held);need(result.is_object()&&result.empty()&&loadWindowState()==normal,"locked primary used legacy or could not recover");});
 check("window-state non-directory parent is a fault, not missing",[&](const auto& dir){put(dir/L"blocked-parent","file");g_stateFile=(dir/L"blocked-parent"/L"window-state.json").wstring();put(fspath::path(fixtureAppData)/L"window-state.json",normal.dump());need(loadWindowState().is_object()&&loadWindowState().empty(),"invalid parent revived legacy");});
 check("window-state duplicate decoded keys not authoritative",[&](const auto&){put(g_stateFile,"{\"x\":1,\"y\":2,\"w\":700,\"h\":900,\"maximized\":false,\"\\u0077\":800}");need(loadWindowState().is_object()&&loadWindowState().empty(),"duplicate state accepted");});
 check("window-state caller saves and reads real owned file",[&](const auto&){need(startupIpc.at("window.saveState")(json::object())==true,"healthy save refused");need(startupIpc.at("window.loadState")(json::object())==normal,"actual caller roundtrip wrong");});
 check("window-state placement failure returns false without replacing",[&](const auto&){const auto original=normal.dump();put(g_stateFile,original);fixturePlacementOk=false;need(startupIpc.at("window.saveState")(json::object())==false&&bytes(g_stateFile)==original,"failed placement silently overwrote or reported success");});
 check("window-state failed replacement truthful and old bytes intact",[&](const auto&){const auto original=normal.dump();put(g_stateFile,original);HANDLE held=CreateFileW(g_stateFile.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);need(held!=INVALID_HANDLE_VALUE,"fixture lock failed");fixturePlacement.rcNormalPosition={1,2,601,802};const auto saved=startupIpc.at("window.saveState")(json::object());CloseHandle(held);need(saved==false&&bytes(g_stateFile)==original,"failed replacement changed old bytes or lied");need(startupIpc.at("window.saveState")(json::object())==true&&loadWindowState()["x"]==1,"save did not recover after lock release");});
 check("window-state writer preserves healthy extension fields",[&](const auto&){auto previous=normal;previous["extension"]={{"note","keep"}};put(g_stateFile,previous.dump());fixturePlacement.rcNormalPosition={1,2,601,802};need(startupIpc.at("window.saveState")(json::object())==true&&loadWindowState().value("extension",json::object())==previous["extension"],"healthy extension lost");});
 check("window-state writer invalid geometry never replaces",[&](const auto&){const auto original=normal.dump();put(g_stateFile,original);fixturePlacement.rcNormalPosition={2,2,1,3};need(startupIpc.at("window.saveState")(json::object())==false&&bytes(g_stateFile)==original,"invalid measured geometry saved");});
 check("window-state disabled and editor saves avoid disk",[&](const auto&){put(g_stateFile,normal.dump());g_saveWindowState=false;need(startupIpc.at("window.saveState")(json::object())==false&&bytes(g_stateFile)==normal.dump(),"disabled save reports work");g_saveWindowState=true;g_controllerEditorWidth.editing=true;need(startupIpc.at("window.saveState")(json::object())==false&&bytes(g_stateFile)==normal.dump(),"editor transient geometry saved");});
 check("window-state writer corrupt file is preserved before recovery",[&](const auto& dir){const std::string bad="{half-state";put(g_stateFile,bad);need(startupIpc.at("window.saveState")(json::object())==true&&loadWindowState()==normal,"corrupt state could not recover via actual writer");bool archived=false;for(const auto& entry:fspath::directory_iterator(dir))if(entry.is_regular_file()&&entry.path().filename().wstring().find(L"window-state.json.corrupt-")==0&&bytes(entry.path())==bad)archived=true;need(archived,"corrupt preimage lost");});

 check("startup-config exact size boundary remains readable",[&](const auto&){const auto path=fspath::path(fixtureAssetDirs[0])/L"app.config.json";const auto raw=embedded.dump()+std::string((1u<<20)-embedded.dump().size(),' ');put(path,raw);need(loadConfig()==embedded&&bytes(path)==raw,"legal boundary rejected or changed");});
 check("startup-config exact nesting boundary and next level",[&](const auto&){json value=json::object();for(unsigned depth=1;depth<64;++depth)value={{"n",value}};const auto path=fspath::path(fixtureAssetDirs[0])/L"app.config.json";put(path,value.dump());need(loadConfig()==value,"depth64 rejected");value={{"n",value}};put(path,value.dump());need(loadConfig()==embedded,"depth65 accepted");});
 for(const auto& bad:std::vector<json>{nullptr,true,"wrong",json::array()})check("startup-config wrong permissions container "+bad.dump(),[&,bad](const auto&){put(fspath::path(fixtureAssetDirs[0])/L"app.config.json",json{{"permissions",bad}}.dump());const auto result=loadConfig();consumeStartupConfig(result);need(result["permissions"].is_object()&&result["permissions"].empty(),"wrong permission container retained");});
 check("window-state writer short and failed writes keep old bytes and recover",[&](const auto&){const auto original=normal.dump();put(g_stateFile,original);fixturePlacement.rcNormalPosition={1,2,601,802};for(int fault:{1,2}){fixtureWriteFault=fault;need(startupIpc.at("window.saveState")(json::object())==false&&bytes(g_stateFile)==original,"failed/short write published");}fixtureWriteFault=0;need(startupIpc.at("window.saveState")(json::object())==true&&loadWindowState()["x"]==1,"write recovery stuck");});
 check("window-state writer flush failure keeps old bytes and recovers",[&](const auto&){const auto original=normal.dump();put(g_stateFile,original);fixturePlacement.rcNormalPosition={1,2,601,802};fixtureFlushFault=true;need(startupIpc.at("window.saveState")(json::object())==false&&bytes(g_stateFile)==original,"unflushed save published");fixtureFlushFault=false;need(startupIpc.at("window.saveState")(json::object())==true&&loadWindowState()["x"]==1,"flush recovery stuck");});
 check("window-state caller independently checks silently lost publication",[&](const auto&){const auto original=normal.dump();put(g_stateFile,original);fixturePlacement.rcNormalPosition={1,2,601,802};fixtureSilentReplace=true;need(startupIpc.at("window.saveState")(json::object())==false&&bytes(g_stateFile)==original,"write acknowledgment was mistaken for durable content");fixtureSilentReplace=false;need(startupIpc.at("window.saveState")(json::object())==true&&loadWindowState()["x"]==1,"publication loss recovery stuck");});
 check("window-state writer preserves future and unreadable documents",[&](const auto&){auto future=normal;future["schemaVersion"]=2;put(g_stateFile,future.dump());need(startupIpc.at("window.saveState")(json::object())==false&&bytes(g_stateFile)==future.dump(),"future state overwritten");put(g_stateFile,normal.dump());HANDLE held=CreateFileW(g_stateFile.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,0,nullptr);need(held!=INVALID_HANDLE_VALUE,"fixture lock failed");const auto result=startupIpc.at("window.saveState")(json::object());CloseHandle(held);need(result==false&&bytes(g_stateFile)==normal.dump(),"unreadable original overwritten");});
 check("window-state same process concurrent saves stay complete",[&](const auto&){auto value=normal;value["extension"]={{"owner","keep"}};put(g_stateFile,value.dump());std::atomic<unsigned> errors{0};auto save=[&](int x){fixturePlacement={sizeof(WINDOWPLACEMENT)};fixturePlacement.rcNormalPosition={x,2,x+600,802};for(int i=0;i<12;++i)if(startupIpc.at("window.saveState")(json::object())!=true)++errors;};std::thread a(save,10),b(save,20);for(int i=0;i<32;++i){const auto state=loadWindowState();if(!state.is_object()||(!state.empty()&&(state["extension"]!=value["extension"]||!state["x"].is_number_integer())))++errors;}a.join();b.join();const auto final=loadWindowState();need(errors==0&&final["extension"]==value["extension"]&&(final["x"]==10||final["x"]==20),"concurrent state was torn, lost extensions or falsely acknowledged");});

 const json gpuGood={{"mode","software"},{"runtimeVersion","fixture-webview-runtime"},{"healthyBoots",0},{"failureCount",1},{"reason","test"},{"time","2026-11-01T00:00:00.000"}};
 auto gpuBytes=[&]{return bytes(webview_gpu_state_path());};
 check("webview-gpu healthy matching legacy snapshot is software",[&](const auto&){put(webview_gpu_state_path(),gpuGood.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Software&&gpuBytes()==gpuGood.dump(),"healthy legacy snapshot not retained");});
 check("webview-gpu startup exposes only a version it queried",[&](const auto&){
  constexpr int64_t at=1800000000;
  std::string observed="stale-observation";
  const auto queries=fixtureRuntimeQueries;
  need(persistedWebViewGpuMode(at,&observed)==WebViewGpuMode::Default&&observed.empty()&&fixtureRuntimeQueries==queries,"missing state queried runtime");
  auto expired=gpuGood;expired["healthyBoots"]=3;put(webview_gpu_state_path(),expired.dump());
  need(persistedWebViewGpuMode(at,&observed)==WebViewGpuMode::Default&&observed.empty()&&fixtureRuntimeQueries==queries,"expired state queried runtime");
  expired["browserFailureUnixSeconds"]=at-10;put(webview_gpu_state_path(),expired.dump());
  need(persistedWebViewGpuMode(at,&observed)==WebViewGpuMode::Software&&observed==fixtureRuntime&&fixtureRuntimeQueries==queries+1,"active cooldown lost version observation");
  fixtureRuntime="other-runtime";
  need(persistedWebViewGpuMode(at,&observed)==WebViewGpuMode::Default&&observed==fixtureRuntime&&fixtureRuntimeQueries==queries+2,"mismatched version was not reported");
  fixtureRuntime.clear();
  need(persistedWebViewGpuMode(at,&observed)==WebViewGpuMode::Default&&observed.empty()&&fixtureRuntimeQueries==queries+3,"failed lookup cannot be reused");
 });
 check("webview-gpu healthy boot queries runtime only for actionable state",[&](const auto&){
  constexpr int64_t at=1800000000;
  const auto queries=fixtureRuntimeQueries;
  recordHealthyWebViewGpuBoot(at);need(fixtureRuntimeQueries==queries&&!fspath::exists(webview_gpu_state_path()),"absent state queried runtime or wrote a file");
  put(webview_gpu_state_path(),"{broken");recordHealthyWebViewGpuBoot(at);need(fixtureRuntimeQueries==queries&&gpuBytes()=="{broken","invalid state queried runtime or changed");
  auto cooling=gpuGood;cooling["browserFailureUnixSeconds"]=at-10;put(webview_gpu_state_path(),cooling.dump());recordHealthyWebViewGpuBoot(at);need(fixtureRuntimeQueries==queries&&gpuBytes()==cooling.dump(),"cooldown queried runtime or changed");
  auto stale=gpuGood;stale["runtimeVersion"]="other";put(webview_gpu_state_path(),stale.dump());recordHealthyWebViewGpuBoot(at);need(fixtureRuntimeQueries==queries+1&&gpuBytes()==stale.dump(),"runtime mismatch was not checked or preserved");
  put(webview_gpu_state_path(),gpuGood.dump());recordHealthyWebViewGpuBoot(at);need(fixtureRuntimeQueries==queries+2&&json::parse(gpuBytes())["healthyBoots"]==1,"eligible state did not check runtime and advance");
 });
 check("webview-gpu absent counters retain legacy defaults",[&](const auto&){auto value=gpuGood;value.erase("healthyBoots");value.erase("failureCount");put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Software,"legacy optional counters rejected");});
 check("webview-gpu absent or different runtime uses default",[&](const auto&){need(persistedWebViewGpuMode()==WebViewGpuMode::Default,"missing snapshot used software");auto value=gpuGood;value["runtimeVersion"]="other";put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Default&&gpuBytes()==value.dump(),"old runtime adopted");});
 for(const auto& value:std::vector<json>{nullptr,true,9,"bad",json::array()})check("webview-gpu nonobject defaults "+value.dump(),[&,value](const auto&){put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Default&&gpuBytes()==value.dump(),"bad root adopted or changed");});
 for(const auto& value:std::vector<json>{-1,0.5,"0",true,18446744073709551615ull})check("webview-gpu invalid healthy counter "+value.dump(),[&,value](const auto&){auto bad=gpuGood;bad["healthyBoots"]=value;put(webview_gpu_state_path(),bad.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Default&&gpuBytes()==bad.dump(),"invalid healthy counter adopted");});
 check("webview-gpu future schema defaults and is preserved by both writers",[&](const auto&){auto value=gpuGood;value["schemaVersion"]=2;put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Default,"future schema adopted");persistSoftwareWebViewGpuMode("new failure");recordHealthyWebViewGpuBoot();need(gpuBytes()==value.dump(),"future snapshot changed");});
 check("webview-gpu duplicate decoded key defaults",[&](const auto&){const auto text=std::string("{\"mode\":\"default\",\"mo\\u0064e\":\"software\",\"runtimeVersion\":\"fixture-webview-runtime\"}");put(webview_gpu_state_path(),text);need(persistedWebViewGpuMode()==WebViewGpuMode::Default&&gpuBytes()==text,"duplicate GPU state adopted");});
 check("webview-gpu oversized snapshot defaults and stays untouched",[&](const auto&){auto value=gpuGood;value["extension"]=std::string((1u<<20)+1,'x');put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Default,"oversized snapshot adopted");const auto before=gpuBytes();persistSoftwareWebViewGpuMode("fault");recordHealthyWebViewGpuBoot();need(gpuBytes()==before,"oversized snapshot overwritten");});
 check("webview-gpu BOM Unicode extension remains readable",[&](const auto&){auto value=gpuGood;value["extension"]={{"note","中文"}};put(webview_gpu_state_path(),std::string("\xef\xbb\xbf")+value.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Software,"BOM legacy state rejected");});
 check("webview-gpu lock defaults then next explicit read recovers",[&](const auto&){put(webview_gpu_state_path(),gpuGood.dump());HANDLE held=CreateFileW(webview_gpu_state_path().c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,0,nullptr);need(held!=INVALID_HANDLE_VALUE,"fixture lock failed");const auto mode=persistedWebViewGpuMode();CloseHandle(held);need(mode==WebViewGpuMode::Default&&persistedWebViewGpuMode()==WebViewGpuMode::Software,"lock/read recovery failed");});
 check("webview-gpu failure writer initializes and advances complete snapshot",[&](const auto&){persistSoftwareWebViewGpuMode("initial");auto state=json::parse(gpuBytes());need(state["mode"]=="software"&&state["failureCount"]==1&&state["healthyBoots"]==0,"initial failure snapshot missing");state["extension"]={{"note","keep"}};put(webview_gpu_state_path(),state.dump());persistSoftwareWebViewGpuMode("next");const auto next=json::parse(gpuBytes());need(next["failureCount"]==2&&next["extension"]==state["extension"],"failure update lost healthy extension");});
 check("webview-gpu saturated failure counter does not overflow",[&](const auto&){auto value=gpuGood;value["failureCount"]=INT_MAX;put(webview_gpu_state_path(),value.dump());persistSoftwareWebViewGpuMode("new");const auto next=json::parse(gpuBytes());need(next["failureCount"]==INT_MAX&&next["healthyBoots"]==0,"failure counter overflowed");});
 for(const auto& text:std::vector<std::string>{"{partial",std::string(""),"{\"mode\":\"software\",\"runtimeVersion\":\"fixture-webview-runtime\",\"failureCount\":\"bad\"}"})check("webview-gpu damaged snapshot recovers with preserved preimage "+std::to_string(text.size()),[&,text](const auto&){put(webview_gpu_state_path(),text);persistSoftwareWebViewGpuMode("fault");need(persistedWebViewGpuMode()==WebViewGpuMode::Software,"failure writer remained stuck on corrupt snapshot");need(json::parse(gpuBytes())["failureCount"]==1,"corrupt counter was not rebuilt");bool archived=false;for(const auto& entry:fspath::directory_iterator(fixtureWebViewData))if(entry.is_regular_file()&&entry.path().filename().wstring().find(L"webview-gpu-state.json.corrupt-")==0&&bytes(entry.path())==text)archived=true;need(archived,"corrupt GPU preimage lost");});
 check("webview-gpu valid three healthy boots expire fallback",[&](const auto&){put(webview_gpu_state_path(),gpuGood.dump());recordHealthyWebViewGpuBoot();need(json::parse(gpuBytes())["healthyBoots"]==1,"first healthy boot not recorded");recordHealthyWebViewGpuBoot();need(json::parse(gpuBytes())["healthyBoots"]==2,"second healthy boot not recorded");recordHealthyWebViewGpuBoot();need(!fspath::exists(webview_gpu_state_path())&&persistedWebViewGpuMode()==WebViewGpuMode::Default,"third healthy boot did not expire");});
 check("webview-gpu browser recovery and rapid restarts do not consume cooldown",[&](const auto&){constexpr int64_t at=1800000000;persistSoftwareWebViewGpuMode("browser-process-failed",at);const auto crash=gpuBytes();need(json::parse(crash)["browserFailureUnixSeconds"]==at,"browser failure time missing");for(int delta:{0,12,27,43,299}){need(persistedWebViewGpuMode(at+delta)==WebViewGpuMode::Software,"rapid startup lost fallback");recordHealthyWebViewGpuBoot(at+delta);need(gpuBytes()==crash,"recovery or rapid launch rewrote state");}for(int delta:{300,310,320}){need(persistedWebViewGpuMode(at+delta)==WebViewGpuMode::Software,"normal stabilization retired too early");recordHealthyWebViewGpuBoot(at+delta);}need(persistedWebViewGpuMode(at+321)==WebViewGpuMode::Default,"default was not retried after cooldown and stabilization");});
 check("webview-gpu active cooldown does not carry over to another runtime",[&](const auto&){constexpr int64_t at=1800000000;persistSoftwareWebViewGpuMode("browser-process-exited",at);const auto crash=gpuBytes();fixtureRuntime="fixture-new-runtime";need(persistedWebViewGpuMode(at+10)==WebViewGpuMode::Default,"old runtime held new one in software");recordHealthyWebViewGpuBoot(at+10);need(gpuBytes()==crash,"new runtime changed old evidence");persistSoftwareWebViewGpuMode("environment-init-failure",at+10);const auto next=json::parse(gpuBytes());need(!next.contains("browserFailureUnixSeconds")&&next["runtimeVersion"]==fixtureRuntime,"old cooldown carried into new runtime failure");});
 check("webview-gpu cooldown extends only on another browser failure",[&](const auto&){constexpr int64_t at=1800000000;persistSoftwareWebViewGpuMode("browser-process-failed",at);persistSoftwareWebViewGpuMode("gpu-process-failed",at+20);need(json::parse(gpuBytes())["browserFailureUnixSeconds"]==at,"unrelated failure changed cooldown");persistSoftwareWebViewGpuMode("browser-process-exited",at+30);const auto newer=gpuBytes();need(json::parse(newer)["browserFailureUnixSeconds"]==at+30,"second browser failure did not refresh cooldown");recordHealthyWebViewGpuBoot(at+310);need(gpuBytes()==newer,"second cooldown expired on first failure deadline");recordHealthyWebViewGpuBoot(at+330);need(json::parse(gpuBytes())["healthyBoots"]==1,"renewed cooldown did not expire");});
 check("webview-gpu future or invalid cooldown cannot pin software",[&](const auto&){constexpr int64_t at=1800000000;auto value=gpuGood;value["healthyBoots"]=3;value["browserFailureUnixSeconds"]=at+30;put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode(at)==WebViewGpuMode::Default,"clock rollback pinned fallback");for(const auto& invalid:std::vector<json>{-1,0,"1",0.5,18446744073709551615ull}){value["browserFailureUnixSeconds"]=invalid;put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode(at)==WebViewGpuMode::Default&&gpuBytes()==value.dump(),"invalid cooldown changed preference");}});
 check("webview-gpu healthy writer refuses invalid counter and recovers next call",[&](const auto&){auto value=gpuGood;value["healthyBoots"]=-2;put(webview_gpu_state_path(),value.dump());recordHealthyWebViewGpuBoot();need(gpuBytes()==value.dump(),"invalid healthy snapshot gained authority");put(webview_gpu_state_path(),gpuGood.dump());recordHealthyWebViewGpuBoot();need(json::parse(gpuBytes())["healthyBoots"]==1,"healthy writer could not recover");});
 check("webview-gpu locked failure write preserves and next call recovers",[&](const auto&){put(webview_gpu_state_path(),gpuGood.dump());HANDLE held=CreateFileW(webview_gpu_state_path().c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,0,nullptr);need(held!=INVALID_HANDLE_VALUE,"fixture lock failed");persistSoftwareWebViewGpuMode("locked");CloseHandle(held);need(gpuBytes()==gpuGood.dump(),"locked original lost");persistSoftwareWebViewGpuMode("retry");need(json::parse(gpuBytes())["failureCount"]==2,"failure writer stuck after lock release");});
 WebViewFailureInfo failure;failure.kind=COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED;failure.reason=COREWEBVIEW2_PROCESS_FAILED_REASON_CRASHED;failure.exitCode=-1;failure.description=L"test failure";failure.modulePath=L"fixture.dll";failure.generation=1;failure.browserProcessId=1234;
 auto healthyMarker=[&]{need(writeWebViewFailureMarker(failure),"valid marker could not be written");return json::parse(bytes(webview_failure_marker_path()));};
 check("webview-marker healthy actual writer and consumer",[&](const auto&){healthyMarker();isolateMarkedWebViewProfile();need(fixtureIsolations==1&&fixtureCrashReports==1,"valid marker not consumed");});
 for(const auto& text:std::vector<std::string>{"", "{broken", "null", "true", "[]", "{}", "{\"schemaVersion\":2}", "{\"kind\":\"renderer\"}"})check("webview-marker invalid document never authorizes isolation "+std::to_string(text.size())+" "+text,[&,text](const auto&){put(webview_failure_marker_path(),text);isolateMarkedWebViewProfile();need(fixtureIsolations==0&&fixtureCrashReports==0&&bytes(webview_failure_marker_path())==text,"bad marker authorized profile isolation");});
 for(const auto& key:std::vector<std::string>{"time","kind","reason","exitCode","description","module","gpuMode","generation","browserProcessId"})check("webview-marker malformed consumed field "+key,[&,key](const auto&){auto value=healthyMarker();value[key]=json::array();put(webview_failure_marker_path(),value.dump());isolateMarkedWebViewProfile();need(fixtureIsolations==0&&fixtureCrashReports==0,"malformed field authorized isolation");});
 check("webview-marker future known document stays inert",[&](const auto&){auto value=healthyMarker();value["schemaVersion"]=2;put(webview_failure_marker_path(),value.dump());isolateMarkedWebViewProfile();need(fixtureIsolations==0&&bytes(webview_failure_marker_path())==value.dump(),"future marker authorized action");});
 check("webview-marker locked file has no authority and explicit retry recovers",[&](const auto&){healthyMarker();HANDLE held=CreateFileW(webview_failure_marker_path().c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,0,nullptr);need(held!=INVALID_HANDLE_VALUE,"fixture lock failed");isolateMarkedWebViewProfile();CloseHandle(held);need(fixtureIsolations==0&&fixtureCrashReports==0,"locked marker authorized action");isolateMarkedWebViewProfile();need(fixtureIsolations==1,"marker retry did not recover");});
 check("webview-marker failed isolation is not reported as completed",[&](const auto&){healthyMarker();fixtureIsolationSucceeds=false;isolateMarkedWebViewProfile();need(fixtureIsolations==1&&fixtureCrashReports==0,"failed isolation reported as completed");fixtureIsolationSucceeds=true;isolateMarkedWebViewProfile();need(fixtureIsolations==2&&fixtureCrashReports==1,"explicit isolation retry failed");});
 check("webview-marker write acknowledgment independently verified",[&](const auto&){fixtureSilentReplace=true;const auto result=writeWebViewFailureMarker(failure);fixtureSilentReplace=false;need(!result&&!fspath::exists(webview_failure_marker_path()),"lost marker write falsely reported success");need(writeWebViewFailureMarker(failure),"marker could not recover next call");});

 check("webview-gpu future writer independently preserves document",[&](const auto&){auto value=gpuGood;value["schemaVersion"]=2;put(webview_gpu_state_path(),value.dump());persistSoftwareWebViewGpuMode("fault");recordHealthyWebViewGpuBoot();need(gpuBytes()==value.dump(),"writer overrode future ownership");});
 check("webview-gpu invalid failure counter defaults before runtime adoption",[&](const auto&){auto value=gpuGood;value["failureCount"]="bad";put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Default,"malformed failure counter adopted");});
 check("webview-gpu explicit damaged read and write storm heals each time",[&](const auto&){for(int i=0;i<8;++i){const std::string bad=i%2?std::string("{\"mode\":\"")+char(0xff)+"\"}":"{\"mode\":";put(webview_gpu_state_path(),bad);need(persistedWebViewGpuMode()==WebViewGpuMode::Default&&gpuBytes()==bad,"storm read changed or adopted corrupt bytes");persistSoftwareWebViewGpuMode("recover");need(persistedWebViewGpuMode()==WebViewGpuMode::Software&&json::parse(gpuBytes())["failureCount"]==1,"storm explicit recovery stuck");}});
 check("webview-gpu failed and short writes leave prior state then recover",[&](const auto&){put(webview_gpu_state_path(),gpuGood.dump());for(int fault:{1,2}){fixtureWriteFault=fault;persistSoftwareWebViewGpuMode("fault");need(gpuBytes()==gpuGood.dump(),"short/failed write consumed old GPU state");}fixtureWriteFault=0;fixtureFlushFault=true;persistSoftwareWebViewGpuMode("flush fault");need(gpuBytes()==gpuGood.dump(),"unflushed GPU state replaced old bytes");fixtureFlushFault=false;persistSoftwareWebViewGpuMode("retry");need(json::parse(gpuBytes())["failureCount"]==2,"GPU save retry stuck");});
 check("webview-gpu corrupt preservation failure leaves original and can retry",[&](const auto&){const std::string bad="{broken";put(webview_gpu_state_path(),bad);fixtureWriteFault=1;persistSoftwareWebViewGpuMode("fault");need(gpuBytes()==bad,"archive failure erased corrupt original");fixtureWriteFault=0;persistSoftwareWebViewGpuMode("retry");need(persistedWebViewGpuMode()==WebViewGpuMode::Software,"preservation retry failed");});
 check("webview-gpu failure writers serialize observation and counter update",[&](const auto&){auto value=gpuGood;value["extension"]={{"note","keep"}};put(webview_gpu_state_path(),value.dump());std::atomic<unsigned> errors{0};auto save=[&]{for(int i=0;i<10;++i)persistSoftwareWebViewGpuMode("concurrent");};std::thread a(save),b(save);for(int i=0;i<32;++i)if(persistedWebViewGpuMode()!=WebViewGpuMode::Software)++errors;a.join();b.join();const auto final=json::parse(gpuBytes());need(errors==0&&final["failureCount"]==21&&final["extension"]==value["extension"],"concurrent counter update lost or torn");});
 check("webview-gpu Unicode reason truncation stays valid UTF8",[&](const auto&){std::string note;for(int i=0;i<80;++i)note+="测";persistSoftwareWebViewGpuMode(note.c_str());const auto state=json::parse(gpuBytes());need(state["reason"].get<std::string>().size()<=160&&persistedWebViewGpuMode()==WebViewGpuMode::Software,"UTF8 reason truncation prevented recovery");const std::string bad(1,char(0xff));persistSoftwareWebViewGpuMode(bad.c_str());need(json::parse(gpuBytes())["reason"]=="WebView2 process failure","invalid reason did not use harmless diagnostic default");});
 check("webview-gpu actual size boundary and depth boundary accepted",[&](const auto&){auto value=gpuGood;value["pad"]="";const auto base=value.dump().size();value["pad"]=std::string((1u<<20)-base,'x');const auto raw=value.dump();need(raw.size()==(1u<<20),"fixture size wrong");put(webview_gpu_state_path(),raw);need(persistedWebViewGpuMode()==WebViewGpuMode::Software&&gpuBytes()==raw,"exact GPU byte boundary rejected");json nested=json::object();for(int i=1;i<63;++i)nested={{"n",nested}};value=gpuGood;value["extension"]=nested;put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Software,"GPU depth64 rejected");value["extension"]={{"n",nested}};put(webview_gpu_state_path(),value.dump());need(persistedWebViewGpuMode()==WebViewGpuMode::Default,"GPU depth65 adopted");});
 check("webview-gpu runtime unavailable never writes and recovers",[&](const auto&){put(webview_gpu_state_path(),gpuGood.dump());fixtureRuntime.clear();need(persistedWebViewGpuMode()==WebViewGpuMode::Default,"unknown runtime activated fallback");persistSoftwareWebViewGpuMode("fault");recordHealthyWebViewGpuBoot();need(gpuBytes()==gpuGood.dump(),"unknown runtime wrote state");fixtureRuntime="fixture-webview-runtime";need(persistedWebViewGpuMode()==WebViewGpuMode::Software,"runtime availability recovery stuck");});
 check("webview-marker future writer independently preserves document",[&](const auto&){auto value=healthyMarker();value["schemaVersion"]=2;put(webview_failure_marker_path(),value.dump());need(!writeWebViewFailureMarker(failure)&&bytes(webview_failure_marker_path())==value.dump(),"marker writer overrode future document");});
 check("webview-marker duplicate decoded keys stay inert",[&](const auto&){const auto value=healthyMarker();auto raw=value.dump();raw.pop_back();raw+=",\"ki\\u006ed\":\"browser\"}";put(webview_failure_marker_path(),raw);isolateMarkedWebViewProfile();need(fixtureIsolations==0&&bytes(webview_failure_marker_path())==raw,"duplicate marker authorized action");});
 check("webview-marker oversized or directory is inert and preserved",[&](const auto&){auto value=healthyMarker();value["pad"]=std::string((1u<<20)+1,'x');put(webview_failure_marker_path(),value.dump());isolateMarkedWebViewProfile();need(fixtureIsolations==0&&!writeWebViewFailureMarker(failure)&&bytes(webview_failure_marker_path())==value.dump(),"oversized marker gained authority or was overwritten");fspath::remove(webview_failure_marker_path());fspath::create_directory(webview_failure_marker_path());isolateMarkedWebViewProfile();need(fixtureIsolations==0&&fspath::is_directory(webview_failure_marker_path()),"directory marker authorized action");});
 check("webview-marker zero legacy process evidence remains compatible",[&](const auto&){auto zero=failure;zero.generation=0;zero.browserProcessId=0;need(writeWebViewFailureMarker(zero),"valid legacy zero evidence rejected");isolateMarkedWebViewProfile();need(fixtureIsolations==1,"legacy zero marker lost");});
 check("webview-marker writer preserves corrupt original and healthy extensions",[&](const auto&){const std::string bad="{partial";put(webview_failure_marker_path(),bad);need(writeWebViewFailureMarker(failure),"marker could not recover corrupt source");bool archived=false;for(const auto& entry:fspath::directory_iterator(webview_profile_dir()))if(entry.is_regular_file()&&entry.path().filename().wstring().find(L"yeman-browser-failure.json.corrupt-")==0&&bytes(entry.path())==bad)archived=true;need(archived,"corrupt marker preimage lost");auto value=json::parse(bytes(webview_failure_marker_path()));value["extension"]={{"note","keep"}};put(webview_failure_marker_path(),value.dump());auto next=failure;next.description=L"new";need(writeWebViewFailureMarker(next),"marker could not update");const auto confirmed=json::parse(bytes(webview_failure_marker_path()));need(confirmed["extension"]==value["extension"]&&confirmed["description"]=="new","marker known update or extension lost");});
 check("webview-marker failed and short writes remain truthful and retry",[&](const auto&){const auto original=healthyMarker().dump();put(webview_failure_marker_path(),original);auto next=failure;next.description=L"new";for(int fault:{1,2}){fixtureWriteFault=fault;need(!writeWebViewFailureMarker(next)&&bytes(webview_failure_marker_path())==original,"failed/short marker write lied or changed old bytes");}fixtureWriteFault=0;fixtureFlushFault=true;need(!writeWebViewFailureMarker(next)&&bytes(webview_failure_marker_path())==original,"marker flush fault lied");fixtureFlushFault=false;need(writeWebViewFailureMarker(next)&&json::parse(bytes(webview_failure_marker_path()))["description"]=="new","marker explicit write retry stuck");});
 check("webview-marker corrupt archive failure preserves and retries",[&](const auto&){const std::string bad="{broken";put(webview_failure_marker_path(),bad);fixtureWriteFault=1;need(!writeWebViewFailureMarker(failure)&&bytes(webview_failure_marker_path())==bad,"marker archive failure destroyed preimage");fixtureWriteFault=0;need(writeWebViewFailureMarker(failure),"marker archive retry failed");});
 check("webview-marker actual replacement lock preserves truth and recovers",[&](const auto&){const auto original=healthyMarker().dump();put(webview_failure_marker_path(),original);HANDLE held=CreateFileW(webview_failure_marker_path().c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);need(held!=INVALID_HANDLE_VALUE,"fixture lock failed");auto next=failure;next.description=L"new";const auto result=writeWebViewFailureMarker(next);CloseHandle(held);need(!result&&bytes(webview_failure_marker_path())==original,"actual marker replacement lock corrupted or lied");need(writeWebViewFailureMarker(next),"marker lock release retry failed");});

 check("webview-marker calendar values require a real timestamp",[&](const auto&){const auto original=healthyMarker();for(const auto* time:{"2026-13-01T00:00:00.000","2026-01-00T00:00:00.000","2025-02-29T00:00:00.000","2026-01-01T24:00:00.000","2026-01-01T00:60:00.000"}){auto value=original;value["time"]=time;put(webview_failure_marker_path(),value.dump());isolateMarkedWebViewProfile();need(fixtureIsolations==0&&fixtureCrashReports==0&&bytes(webview_failure_marker_path())==value.dump(),"impossible calendar time authorized isolation");}auto leap=original;leap["time"]="2024-02-29T23:59:59.999";put(webview_failure_marker_path(),leap.dump());isolateMarkedWebViewProfile();need(fixtureIsolations==1&&fixtureCrashReports==1,"valid historical leap timestamp rejected");});

 check("window-state unsigned coordinates obey signed Windows bounds",[&](const auto&){put(fspath::path(fixtureAppData)/L"window-state.json",normal.dump());for(const auto* key:{"x","y"})for(const auto& coordinate:std::vector<json>{2147483648ull,9223372036854775808ull,18446744073709551615ull}){auto value=normal;value[key]=coordinate;const auto raw=value.dump();put(g_stateFile,raw);const auto result=loadWindowState();need(result.is_object()&&result.empty()&&bytes(g_stateFile)==raw,"out-of-range unsigned coordinate accepted or original changed");}auto valid=normal;valid["x"]=static_cast<unsigned long long>(INT_MAX-1000);valid["y"]=static_cast<unsigned long long>(INT_MAX-1000);put(g_stateFile,valid.dump());need(loadWindowState()==valid,"legal unsigned coordinates changed");auto negative=normal;negative["x"]=INT_MIN;negative["y"]=INT_MIN;put(g_stateFile,negative.dump());need(loadWindowState()==negative,"legal negative monitor coordinates changed");});
 if(cases.empty())throw std::runtime_error("Startup scope matched no original cases");
 if(std::getenv("YMCC_STARTUP_CONFIG_CASE")&&cases.size()!=1)throw std::runtime_error("Single-case selection did not match exactly one original case");
 unsigned failed=0;for(const auto& row:cases)if(!row["ok"].get<bool>())++failed;std::cout<<json{{"cases",cases},{"passed",cases.size()-failed},{"failed",failed}}.dump(2)<<"\n";return failed?1:0;
}catch(const std::exception& error){std::cerr<<error.what();return 2;}}
`;
 const rootPath=path.join(out,'startup-files');if(/[\r\n]/.test(rootPath)||rootPath.includes(')YMCC_START_ROOT"'))throw Error('Invalid startup fixture output');cpp=cpp.replace('@@ROOT@@',rootPath).replace('@@PACKAGED_CONFIG@@',packagedConfig);
 fs.writeFileSync(path.join(out,'startup-consumer-identity.json'),JSON.stringify({startupFunctions,consumedExpressions:consumed,pointerExpressions,sourcePath,sourceSha256:createHash('sha256').update(source).digest('hex'),ports:['owned production_asset_dirs','owned app_data_dir','fixed embedded config bytes','no actual window/native UI creation']},null,2));
}

// In core runs, scope the real test mutex to this case's owned Evidence path.
// The filesystem remains the original in-memory port; no installed root is used.
const mutexScope=coreMode?path.join(out,'memory-only-rules'):'memory-only-rules';
if(coreMode&&!startupOnly){
 if(/["%\r\n]/.test(mutexScope)||mutexScope.includes(')YMCC_RULE_SCOPE"'))throw Error('Unsupported core fixture mutex path');
 const marker='static const std::wstring SG_DIR=L"memory-only-rules";';
 if(cpp.split(marker).length!==2)throw Error('Missing/ambiguous game-rule fixture namespace');
 cpp=cpp.replace(marker,'static const std::wstring SG_DIR=LR"YMCC_RULE_SCOPE('+mutexScope+')YMCC_RULE_SCOPE";');
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const pin=file=>({path:fs.realpathSync(file),bytes:fs.statSync(file).size,sha256:digest(fs.readFileSync(file))});
if(summonOnly){
 const testSource=fs.readFileSync(path.join(root,'tools/fixtures/summon_registration_power.cpp.in'),'utf8');
 const actual=['FocusTargetSnapshot','SummonRegistrationReceipt'].map(name=>extract(source,name,'struct').code);
 for(const name of ['nativeSummonPowerScope','summonRegistrationCurrent','nativeAutoRegisterSummonGame','queueSummonGameRegistration'])actual.push(extract(source,name).code);
 const start=source.indexOf('    case WM_GAMEPAD_SUMMON_REGISTER: {');
 const end=source.indexOf('    case WM_GAMEPAD_SERIAL_EVENT: {',start);
 if(start<0||end<=start)throw Error('Missing summon result dispatch');
 actual.push('static LRESULT dispatchSummon(LPARAM l) { switch (WM_GAMEPAD_SUMMON_REGISTER) {\n'+source.slice(start,end)+'} return 0; }');
 const replace=(text,from,to)=>{if(text.split(from).length!==2)throw Error('Non-unique summon fixture anchor: '+from);return text.replace(from,()=>to);};
 cpp=replace(cpp,'#include <windows.h>','#include <windows.h>\n#include "sleep_power_revocation.h"\n#include <psapi.h>');
 cpp=replace(cpp,'static void ipc_emit(const char*,const json&){++ruleEvents;}','static std::vector<std::pair<std::string,json>> summonEvents;\nstatic void fixtureSummonLegacyEmit(const json& value);\nstatic void ipc_emit(const char* name,const json& value){++ruleEvents;if(std::string_view(name)=="gamepad.summon.result")fixtureSummonLegacyEmit(value);else summonEvents.emplace_back(name,value);}');
 const ownerStart=cpp.indexOf('int main(int argc,char** argv)');
 if(ownerStart<0)throw Error('Missing game-rule fixture entry');
 const post=fn('ipc_post_json');
 cpp=cpp.slice(0,ownerStart)+replace(replace(testSource,'// ACTUAL_SUMMON_IPC_POST',post),'// ACTUAL_SUMMON_REGISTRATION',actual.join('\n'));
 actual.push(post);
 writeArtifact('summon-closure.json',JSON.stringify({production:actual.map(code=>digest(code)),fixture:digest(testSource),revocation:pin(path.join(root,'native/sleep_power_revocation.h'))},null,2));
}
if(ruleEditPower)cpp='#define YMCC_FIXTURE_RULE_EDIT_POWER\n'+cpp;
const file=path.join(out,'native-settings-current.cpp');writeArtifact('native-settings-current.cpp',cpp);
const rulesClosure=rulesOnly?[
 ['W2U overloads',utf8Functions],['U2W',pathWire],['name matching helpers',ruleNames],['game-rule globals',rulesPrefix],
 ['game-rule tables and read declaration',ruleTables],
 ...rulesFunctions.map(name=>[name,fn(name)]),...ruleOwnerNames.map(name=>[name,fn(name)]),['NativeGameRulesFileStamp',ruleStamp],['NativeGameRulesDiskStamp',ruleStampType],['game.rules.set',ipcBody('game.rules.set')],...(ruleEditPower?[['PowerPolicyWriteScope',rulePowerClass]]:[])
].map(([name,text])=>({name,bytes:Buffer.byteLength(text),sha256:digest(text)})):undefined;
const rulesIdentity=rulesOnly?{
 selectedCase:rulesCase,selectionSpec:rulesCase!==null?pin(rulesSpecPath):null,
 extractedClosure:rulesClosure,generatedCppSha256:digest(cpp),runner:pin(new URL(import.meta.url)),node:pin(process.execPath),
 repositoryInputs:['native/game_original_rules_lease.h','native/monitor_identity.h','native/game_rule_literal.h','native/game_application_catalog.h','native/game_library_blacklist_entries.h','native/game_detection_blacklist_entries.h','native/game_rule_file_guard.h','deps/json/json.hpp','tools/fixtures/hc_reviewed_calibration/toolchain.mjs'].map(p=>pin(path.join(root,p))),
 ports:['original in-memory filesystem/raw read/atomic write ports','fixed sgSelfBase() == L"yemancc"','real FilesGuard with counted CreateMutexW/WaitForSingleObject/ReleaseMutex/CloseHandle','precise create/wait failure ports; real WAIT_ABANDONED from joined mutex-owning thread',ruleEditOnly?'counted mouse and IPC notifications':'rulesOnly inert mousePolicyGameContextChanged notification'],
 unselectedSettingsGroupCompiled:false,
 compileEnvironment:{CL:process.env.CL||null,_CL_:process.env._CL_||null,LINK:process.env.LINK||null,VSLANG:process.env.VSLANG||null}
}:{};
writeArtifact('source-identity.json',JSON.stringify({sourceSha256:digest(sourceBytes),sourcePath,sourceSelection,sourceBytes:sourceBytes.length,sourceRealPath:fs.realpathSync(sourcePath),functions:startupOnly?startupFunctions:rulesOnly?rulesFunctions:names,gameRulesOnly:rulesOnly,startupConfigOnly:startupOnly,guardSha256:digest(guard),artifactRootSource,coreMode,mutexScope,...rulesIdentity},null,2));
const explicitEnvironment=process.env.YMCC_GLOBAL_CONFIG_ENV_CMD;
const vc=explicitEnvironment || 'C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat';
if(!fs.existsSync(vc)||/["\r\n]/.test(vc))throw Error('Invalid explicit compiler environment');
if(coreMode&&/["%\r\n]/.test(out))throw Error('Unsupported core artifact path');
const compilerEnvironmentSource=explicitEnvironment?'YMCC_GLOBAL_CONFIG_ENV_CMD':coreMode?'shared-calibration-toolchain':'legacy-vcvars';
const preamble=!explicitEnvironment&&coreMode?calibrationToolchainPreamble(vc):'@echo off\r\ncall "'+vc+'" >nul\r\nif errorlevel 1 exit /b 1\r\n';
const provenancePath=path.join(out,'compiler-environment.txt'),clPath=path.join(out,'cl-path.txt'),linkPath=path.join(out,'link-path.txt');
const provenanceCommands=[`where cl.exe > "${clPath}"`,'if errorlevel 1 exit /b 1',`where link.exe > "${linkPath}"`,'if errorlevel 1 exit /b 1',`set VCToolsInstallDir > "${provenancePath}"`,`set WindowsSdkDir >> "${provenancePath}"`,`set WindowsSDKVersion >> "${provenancePath}"`].join('\r\n')+'\r\n';
const command=`cl /nologo /EHsc /std:c++20 /utf-8 ${(startupOnly||rulesOnly)?(startupOnly?'/DSINGLE_EXE ':'')+'/sourceDependencies "'+path.join(out,'native-dependencies.json')+'" ':''}/I"${path.join(root,'deps/json')}" ${startupOnly?'/I"'+path.join(root,'deps/webview2/build/native/include')+'" ':''} /I"${path.join(root,'native')}" "${file}" /Fo:"${path.join(out,'native-settings-current.obj')}" /Fe:"${path.join(out,'native-settings-current.exe')}"`;
const buildScript=path.join(out,'compile.cmd');writeArtifact('compile.cmd',preamble+provenanceCommands+command+'\r\nexit /b %errorlevel%\r\n');
const readText=file=>fs.existsSync(file)?fs.readFileSync(file,'utf8').trim():null;
const processReceipt=(result,startedAt,t0,command,timeoutMs)=>({pid:result.pid,startedAt,endedAt:new Date().toISOString(),elapsedMs:performance.now()-t0,status:result.status,signal:result.signal,error:result.error?String(result.error):null,errorCode:result.error?.code||null,timedOut:result.error?.code==='ETIMEDOUT',command,timeoutMs});
const sourceStable=()=>fs.readFileSync(sourcePath).equals(sourceBytes);
if(rulesOnly&&!sourceStable())throw Error('Selected game-rule source changed before compile');
const buildStartedAt=new Date().toISOString(),buildT0=performance.now();const build=spawnSync('cmd.exe',['/d','/c',buildScript],{encoding:'utf8',timeout:120000});
if(startupOnly||rulesOnly)writeArtifact('compile-process.json',JSON.stringify(processReceipt(build,buildStartedAt,buildT0,['cmd.exe','/d','/c',buildScript],120000),null,2));
if(rulesOnly){writeArtifact('compile-stdout.log',build.stdout||'');writeArtifact('compile-stderr.log',build.stderr||'');}
const toolPin=text=>{const candidate=String(text||'').split(/\r?\n/)[0].trim();return candidate&&fs.existsSync(candidate)?pin(candidate):null;};
writeArtifact('compiler-provenance.json',JSON.stringify({compilerEnvironmentSource,explicitEnvironment:explicitEnvironment||null,vcvars:vc,sharedToolchainHelper:!explicitEnvironment&&coreMode?'tools/fixtures/hc_reviewed_calibration/toolchain.mjs':null,sharedToolchainHelperSha256:!explicitEnvironment&&coreMode?digest(fs.readFileSync(path.join(root,'tools/fixtures/hc_reviewed_calibration/toolchain.mjs'))):null,compilerCandidates:readText(clPath),linkerCandidates:readText(linkPath),sdkAndCompilerEnvironment:readText(provenancePath),buildExitCode:build.status,buildTimedOut:build.error?.code==='ETIMEDOUT',...(rulesOnly?{compiler:toolPin(readText(clPath)),linker:toolPin(readText(linkPath)),compilerEnvironmentScript:pin(vc)}:{}),scope:'Paths and child compiler/SDK environment observed in the actual compile command. Not a complete SDK/linker/dynamic dependency identity closure.'},null,2));
process.stdout.write(build.stdout||'');process.stderr.write(build.stderr||'');if(build.status!==0)process.exit(build.error?.code==='ETIMEDOUT'?124:(build.status||1));
if(rulesOnly&&!sourceStable())throw Error('Selected game-rule source changed during compile');
if(startupOnly||rulesOnly)writeArtifact('native-execution-identity.json',JSON.stringify({sourcePath,sourceSelection,sourceSha256:digest(sourceBytes),generatedCppSha256:digest(fs.readFileSync(file)),executablePath:path.join(out,'native-settings-current.exe'),executableSha256:digest(fs.readFileSync(path.join(out,'native-settings-current.exe'))),observation:'after successful actual compile; immediately before original native spawn',selectedCase:rulesOnly?rulesCase:process.env.YMCC_STARTUP_CONFIG_CASE||null},null,2));
const nativeStartedAt=new Date().toISOString(),nativeT0=performance.now();const run=spawnSync(path.join(out,'native-settings-current.exe'),rulesOnly?['--game-rules-only']:[],{encoding:'utf8',timeout:60000});
if(startupOnly||rulesOnly)writeArtifact('native-process.json',JSON.stringify({...processReceipt(run,nativeStartedAt,nativeT0,[path.join(out,'native-settings-current.exe'),...(rulesOnly?['--game-rules-only']:[])],60000),scope:rulesOnly?'game-rules-only':process.env.YMCC_STARTUP_CONFIG_SCOPE||null,selectedCase:rulesOnly?rulesCase:process.env.YMCC_STARTUP_CONFIG_CASE||null},null,2));
if(rulesOnly){writeArtifact('native-stderr.log',run.stderr||'');writeArtifact('source-stability.json',JSON.stringify({sourcePath,selectedSha256:digest(sourceBytes),afterRun:pin(sourcePath),unchanged:sourceStable()},null,2));}
process.stdout.write(run.stdout||'');process.stderr.write(run.stderr||'');if(run.stdout)writeArtifact('native-results.json',run.stdout);if(run.error)process.stderr.write(String(run.error));process.exitCode=run.status===0?0:run.error?.code==='ETIMEDOUT'?124:(run.status||1);
if(rulesOnly&&!sourceStable())throw Error('Selected game-rule source changed during native execution');
