// Actual retired routes, bridge implementations and startup guards; all device/IO calls mocked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {createFixtureCaseScratch,hash} from './boot_modes_fixture/harness.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const require=createRequire(path.join(root,'package.json'));
const {transformSync,build}=require('esbuild'),ts=require('typescript');
const args=process.argv.slice(2);
const explicit=args[0]==='--evidence-dir'?args[1]:process.env.YMCC_LEGACY_CPU_RETIRE_OUT;
if(args[0]==='--evidence-dir'){
 assert(explicit&&path.isAbsolute(explicit),'Expected absolute evidence directory');
 args.splice(0,2);
}
assert(!args.length||(args.length===2&&args[0]==='--scope'&&['bridge','ccd'].includes(args[1])),
 'Use [--evidence-dir <absolute path>] [--scope bridge|ccd]');
assert(!process.env.YMCC_CCD_FIXTURE_VCVARS&&!process.env.YMCC_CCD_FIXTURE_SDK,'CCD uses the shared offline workspace toolchain');
const bridgeOnly=args.length===2,ccdOnly=bridgeOnly&&args[1]==='ccd';
const reportName='retired-power-pages-test.json';
// Only the offline, non-retained CCD pair uses the shared native scratch
// reservation. Measure both builds together before retiring their objects.
const scratchPair=ccdOnly&&!explicit;
const report=await withHwinfoFixtureOutput(explicit,scratchPair?'native-scratch':'ccd',async (directory,_env,measure)=>{
 const out=scratchPair?path.join(directory,'ccd'):path.resolve(directory);
 if(scratchPair)fs.mkdirSync(out);
 for(const name of [reportName,'native-pure','native-lifecycle']){
  assert(!fs.lstatSync(path.join(out,name),{throwIfNoEntry:false}),'CCD evidence already exists: '+name);
 }
 const builds=[];
 let result,failure;
 try{result=await runChecks(out,builds);}catch(error){failure=error;}
 const cleanupErrors=[];
 if(scratchPair)try{measure(out);}catch(error){cleanupErrors.push(error);}
 for(const scratch of builds){
  try{scratch.remove();}catch(error){cleanupErrors.push(error);}
 }
 if(cleanupErrors.length)throw new AggregateError(failure?[failure,...cleanupErrors]:cleanupErrors,
  'CCD compiler scratch cleanup failed',{cause:failure??cleanupErrors[0]});
 if(failure)throw failure;
 for(const row of [result.nativeFixture,result.nativeLifecycle]){
  assert(!fs.existsSync(row.ownedWorkDir),'CCD build directory not returned');
  row.ownedWorkDir=path.dirname(row.ownedRunLog);
  row.ownedObject=null;
  row.build.retained=false;
 }
 if(explicit){
  const bytes=JSON.stringify(result,null,2);
  assert(Buffer.byteLength(bytes)<=1024*1024,'CCD receipt exceeds 1 MiB');
  fs.writeFileSync(path.join(out,reportName),bytes,{flag:'wx'});
 }
 return result;
});
console.log(JSON.stringify(report,null,2));
console.log('Legacy CPU inactive selftest: PASS');

async function runChecks(out,builds){
function compileCcd(kind,body){
 const dir=path.join(out,'native-'+kind);
 fs.mkdirSync(dir);
 const scratch=createFixtureCaseScratch(dir);
 builds.push(scratch);
 const workDir=scratch.root,stem='ccd-native-'+kind;
 const fixture=path.join(dir,stem+'.cpp'),exe=path.join(workDir,stem+'.exe'),obj=path.join(workDir,stem+'.obj');
 const logStem=kind==='pure'?'ccd-native':stem;
 const runLog=path.join(dir,logStem+'-run.log'),compileLog=path.join(dir,logStem+'-compile.log');
 const {vc,env}=monitorWorkspaceMsvc(workDir);
 fs.writeFileSync(fixture,body,{flag:'wx'});
 const deadline=performance.now()+60000;
 function invoke(program,argv,log){
  const timeout=Math.floor(deadline-performance.now());
  assert(timeout>0,'CCD compile and run deadline exceeded');
  const child=spawnSync(program,argv,{env,cwd:dir,windowsHide:true,timeout,maxBuffer:1024*1024});
  const output=Buffer.concat([child.stdout??Buffer.alloc(0),child.stderr??Buffer.alloc(0)]);
  fs.writeFileSync(log,output,{flag:'wx'});
  const failure=child.error??(child.status!==0||child.signal?Error('exit '+child.status+' signal '+child.signal):null);
  if(failure)nativeCommandFailure(failure,log===runLog?output.toString('utf8'):'',fs.readFileSync(compileLog,'utf8'));
 }
 const includes=kind==='pure'?['deps/json','native','capabilities']:['deps/json'];
 invoke(vc,['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2',fixture,
  ...includes.map(folder=>'/I'+path.join(root,folder)),'/Fo'+obj,'/Fe'+exe],compileLog);
 const fingerprint=file=>{
  const stat=fs.lstatSync(file);
  assert(stat.isFile()&&stat.nlink===1&&stat.size>0,'Missing or invalid CCD build artifact');
  return {bytes:stat.size,sha256:hash(file)};
 };
 const identity=()=>({source:fingerprint(fixture),object:fingerprint(obj),executable:fingerprint(exe)});
 const build=identity();
 invoke(exe,[],runLog);
 assert.deepEqual(identity(),build,'CCD build changed during execution');
 assert.deepEqual(fs.readdirSync(workDir).sort(),[stem+'.exe',stem+'.obj']);
 return {workDir,obj,runLog,build};
}
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const normalize=value=>JSON.parse(JSON.stringify(value));
const checks=[];
async function check(name,run){if(ccdOnly&&!/CCD|dormant core|native fixture producer/.test(name))return;await run();checks.push(name);}
function nativeCommandFailure(failure,runLogText,compileLogText){
 if(!failure)return;
 throw new Error('native fixture command failed: '+String(failure?.message||failure)+'\nRUNLOG:\n'+runLogText+'\nCOMPILE:\n'+compileLogText);
}
function extractNative(source,start,end){const s=source.indexOf(start),e=source.indexOf(end,s);assert(s>=0&&e>s,'native extract '+start.slice(0,40));return source.slice(s,e);}
function runNativeCcdFixture(out){
 const source=read('native/main.cpp');
 const blocks=[
  extractNative(source,'static int popcountPtr(ULONG_PTR m) {','static std::vector<ULONG_PTR> ccdProcessorRelationMasks('),
  extractNative(source,'struct CcdTopology {','static CcdTopology detectCcdTopology('),
  extractNative(source,'static CcdHardwareLayout ccdReadHardwareLayout() {','static bool ccdTopologySupported(const CcdTopology& t) {'),
  extractNative(source,'static bool ccdTopologySupported(const CcdTopology& t) {','static std::atomic<int>       g_ccdMode{0};'),
  extractNative(source,'static CcdTopology detectCcdTopology(','static CcdHardwareLayout ccdReadHardwareLayout() {'),
  extractNative(source,'struct CcdRestoreRecord {','struct CcdSweepResult {'),
  extractNative(source,'static bool ccdSkipProcessValue(DWORD pid','static bool ccdSkipProcess(DWORD pid'),
  extractNative(source,'static bool ccdGenerationMatches(unsigned long long sweepGeneration,','static bool ccdGenerationCurrent(unsigned long long generation) {'),
  extractNative(source,'static bool ccdRestoreAllowed(const CcdRestoreRecord& record,','struct CcdRestoreResult {'),
 ];
 // The same generated source is compiled in an owned build directory.
 const body=[
  ...String.raw`
#define NOMINMAX
#include <Windows.h>
#include <array>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <functional>
#include <mutex>
#include "json.hpp"
#include "log_snapshot_state.h"
#include "log_frequency_policy.h"
#include "monitor_notice_log.h"
#include "tdp_static_observation.h"
#include "sleep_fact_log_record.h"
#include "log_jsonl_boundary.h"
#include "TdpCapabilityCatalog.generated.h"
using json=nlohmann::json;
#include <algorithm>
#include <cctype>
#include <cwctype>
#include <iostream>
#include <string>
#include <thread>
#include <vector>
std::vector<std::array<int,4>> cpuLevels, cacheLevels;
unsigned maxExt=0x80000026u, currentIndex=0, groupCount=1;
DWORD activeLogical=32;
ULONG_PTR systemAffinity=0xffffffff;
WORD cacheGroupCount=1;bool truncateCache=false;
ULONG_PTR fakeAffinity=0xffffffff, failPinMask=0;
bool wrongProcessor=false, failRestore=false, mixedArchitecture=false, architectureKnown=true, badApicSubleaf=false;
unsigned pinCalls=0;
std::vector<unsigned> apicIds;
std::vector<ULONG_PTR> osCaches, osDies, osPackages, osCores;
static void fixtureCpuid(int* r,int leaf){for(int i=0;i<4;++i)r[i]=0;if(!leaf){r[1]=0x68747541;r[3]=0x69746E65;r[2]=0x444D4163;}else r[0]=static_cast<int>(maxExt);}
static void fixtureCpuidex(int* r,int leaf,int sub){
 for(int i=0;i<4;++i)r[i]=0;
 const bool topology=static_cast<unsigned>(leaf)==0x80000026u;
 const auto& rows=topology?cpuLevels:cacheLevels;
 if(sub>=0&&static_cast<size_t>(sub)<rows.size()){
  std::copy(rows[sub].begin(),rows[sub].end(),r);
  if(topology)r[3]=(apicIds.empty()?currentIndex:apicIds.at(currentIndex))+(badApicSubleaf&&sub==2?1:0);
 }
}
static ULONG_PTR fixtureSetThreadAffinityMask(HANDLE,ULONG_PTR mask){
 ++pinCalls;if(mask==failPinMask||(!(mask&(mask-1))?false:failRestore))return 0;
 const auto old=fakeAffinity;fakeAffinity=mask;
 if(mask&&!(mask&(mask-1))){currentIndex=0;while(!(mask&(static_cast<ULONG_PTR>(1)<<currentIndex)))++currentIndex;}
 return old;
}
static DWORD fixtureGetCurrentProcessorNumber(){return wrongProcessor?63:currentIndex;}
static WORD fixtureGetActiveProcessorGroupCount(){return static_cast<WORD>(groupCount);}
static DWORD fixtureGetActiveProcessorCount(WORD){return activeLogical;}
static BOOL fixtureGetProcessAffinityMask(HANDLE,PDWORD_PTR process,PDWORD_PTR system){*process=fakeAffinity;*system=systemAffinity;return TRUE;}
struct CoreArchitecture{bool detected=true,heterogeneous=false;std::string source="fixture-windows";std::vector<int> classes;};
static CoreArchitecture detectCoreArchitecture(){return {architectureKnown,mixedArchitecture};}
struct SmtLive{int logic=0;};static SmtLive detectSmtLive(){return {};}
static std::vector<ULONG_PTR> ccdProcessorRelationMasks(LOGICAL_PROCESSOR_RELATIONSHIP relation){return relation==RelationProcessorPackage?osPackages:osDies;}
static BOOL fixtureGetLogicalProcessorInformationEx(LOGICAL_PROCESSOR_RELATIONSHIP relation,PSYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX out,DWORD* bytes){
 const auto& masks=relation==RelationCache?osCaches:osCores;
 const auto needed=static_cast<DWORD>(masks.size()*sizeof(SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX));
 if(!out||*bytes<needed){*bytes=needed;SetLastError(ERROR_INSUFFICIENT_BUFFER);return FALSE;}
 for(size_t i=0;i<masks.size();++i){
  auto& row=out[i];ZeroMemory(&row,sizeof(row));row.Size=sizeof(row);row.Relationship=relation;
  if(relation==RelationCache){row.Cache.Level=3;row.Cache.GroupCount=cacheGroupCount;row.Cache.GroupMasks[0].Mask=masks[i];if(truncateCache)row.Size=offsetof(SYSTEM_LOGICAL_PROCESSOR_INFORMATION_EX,Cache)+offsetof(CACHE_RELATIONSHIP,GroupMasks);}
  else {row.Processor.GroupCount=1;row.Processor.GroupMask[0].Mask=masks[i];}
 }
 *bytes=needed;return TRUE;
}
#define __cpuid fixtureCpuid
#define __cpuidex fixtureCpuidex
#define SetThreadAffinityMask fixtureSetThreadAffinityMask
#define GetCurrentProcessorNumber fixtureGetCurrentProcessorNumber
#define GetActiveProcessorGroupCount fixtureGetActiveProcessorGroupCount
#define GetActiveProcessorCount fixtureGetActiveProcessorCount
#define GetProcessAffinityMask fixtureGetProcessAffinityMask
#define GetLogicalProcessorInformationEx fixtureGetLogicalProcessorInformationEx
`.split(String.fromCharCode(10)),
  ...blocks,
  String.raw`
namespace architectureFixture {
static std::vector<BYTE> classes;
static BOOL readSets(PSYSTEM_CPU_SET_INFORMATION out,ULONG bytes,PULONG length,HANDLE,ULONG){
 *length=static_cast<ULONG>(classes.size()*sizeof(SYSTEM_CPU_SET_INFORMATION));
 if(!out||bytes<*length){SetLastError(ERROR_INSUFFICIENT_BUFFER);return FALSE;}
 for(size_t i=0;i<classes.size();++i){
  auto& row=out[i];ZeroMemory(&row,sizeof(row));row.Size=sizeof(row);row.Type=CpuSetInformation;
  row.CpuSet.EfficiencyClass=classes[i];
 }
 return TRUE;
}
#define GetSystemCpuSetInformation readSets
`,
  extractNative(source,'struct CoreArchitecture {','static void ccdForgetProcess(DWORD pid);'),
  '#undef GetSystemCpuSetInformation',
  '}',
  ...String.raw`
struct CcdLeaseState{bool active=false;unsigned long long generation=0;int mode=0;};
static CcdLeaseState g_ccdLease;
static std::mutex g_ccdMutex;
static struct {std::string processor="fixture AMD",deviceClass="fixture";} g_machineIdentity;
static std::vector<json> capabilityRows;
static std::function<json(const json&)> topologyHandler;
struct PowerWriteAdmissionRejected:std::runtime_error{using std::runtime_error::runtime_error;};
static unsigned expireAfterPins=0;
struct PowerPolicyWriteScope {
 unsigned revision;
 explicit PowerPolicyWriteScope(const json& args):revision(args.at("powerPublicationRevision").get<unsigned>()){}
 bool publicationCurrent() const { return revision==9&&(!expireAfterPins||pinCalls<expireAfterPins); }
};
static void ipc_on(const char*,std::function<json(const json&)> fn){topologyHandler=fn;}
#include "${path.join(root,'native/runtime_build_identity.h').replaceAll('\\','/')}"
static void appendNativeLifecycleLog(const char* event,const json& row){auto copy=row;copy["event"]=event;capabilityRows.push_back(copy);}
static void registerFixtureTopology(){
`.split(String.fromCharCode(10)),
  extractNative(source,'    ipc_on("cpu.topology", [](const json& args) -> json {','    // ── cpu.architecture：'),
  '}',
  ...String.raw`
namespace fspath=std::filesystem;
static std::mutex g_webviewFailureLogMx;
static std::atomic<unsigned long long> g_webviewGeneration{1},g_powerGeneration{1};
static std::atomic<bool> g_domainLogEnabled[2]{};
static int g_webviewGpuMode=0;
static std::string g_webviewRouteStatus="fixture";
static const char* webViewGpuModeName(int){return "fixture";}
static std::wstring webview_data_dir(){return L"owned-ccd-trace";}
static std::string webViewLocalTimestamp(bool){return "2000-01-01T00:00:00.000";}
static void rotateOneLogFile(const std::wstring&,unsigned long long){}
`.split(String.fromCharCode(10)),
  extractNative(source,'static void decorateFrontendLogWriter(json& entry) {','static void appendWebViewDiagnostic(json entry) {'),
  extractNative(source,'static std::string boundedJsonString(const json& value, const char* key, size_t limit) {','static bool appendFrontendDiagnostic(const json& input) noexcept {'),
  'int main(){int failed=0;auto check=[&](const char* name,bool ok){std::cout<<name<<(ok?"=PASS":"=FAIL")<<"\\n";if(!ok)++failed;};',
  String.raw`
 {
  const auto testArchitecture=[&](const char* name,std::vector<BYTE> classes,std::vector<ULONG_PTR> cores,
      const char* source,int threads,bool mixed){
   architectureFixture::classes=classes;osCores=cores;
   const auto a=architectureFixture::detectCoreArchitecture();
   check(name,a.source==source&&a.logical==threads&&a.physical==static_cast<int>(cores.size())&&
       a.heterogeneous==mixed&&a.detected==(threads>0));
  };
  testArchitecture("architecture_hybrid_no_double_count",{2,2,0,0},{3,4,8},"cpu-set",4,true);
  testArchitecture("architecture_uniform_fallback",{0,0,0,0},{3,12},"processor-relationship",4,false);
  testArchitecture("architecture_relationship_only",{},{3,12},"processor-relationship",4,false);
  testArchitecture("architecture_sets_only",{0,0,0,0},{},"cpu-set",4,false);
  testArchitecture("architecture_count_from_preferred_sets",{1,1,0,0},{3},"cpu-set",4,true);
  testArchitecture("architecture_count_from_relationship_fallback",{0,0},{3,12},"processor-relationship",4,false);
  testArchitecture("architecture_no_sources",{},{},"none",0,false);
 }
`,
  'CcdTopology valid;valid.architectureDetected=true;valid.multiCcdConfirmed=true;valid.logical=24;valid.l3Domains=3;valid.groupRepresentable=true;valid.ccdMasks={"0xff","0xff00","0xff0000"};valid.domainLogical={8,8,8};check("real_three_domains",ccdTopologySupported(valid));',
  'check("uniform_multi_ccd_performance",ccdPerformanceSupported(valid));',
  ...String.raw`
 CcdHardwareLayout halo;halo.ccdShift=4;halo.socketShift=5;halo.l3Sharing=16;halo.ccdLogical=16;halo.socketLogical=32;
 auto samplesFor=[](CcdHardwareLayout layout,std::vector<ULONG_PTR> masks){
  std::vector<CcdHardwareSample> samples;
  for(size_t domain=0;domain<masks.size();++domain){unsigned local=0;for(unsigned i=0;i<64;++i){auto bit=static_cast<ULONG_PTR>(1)<<i;if(masks[domain]&bit){auto row=layout;row.apicId=(static_cast<unsigned>(domain)<<layout.ccdShift)+local++;samples.push_back({bit,row});}}}
  return samples;
 };
 auto haloSamples=samplesFor(halo,{0xffff,0xffff0000});
 check("395_without_os_die_uses_cpuid",ccdHardwareMasksMatchL3(haloSamples,{0xffff,0xffff0000},0xffffffff));
 CcdHardwareLayout cut=halo;cut.ccdLogical=12;cut.socketLogical=24;auto cutSamples=samplesFor(cut,{0xfff,0xfff000});
 check("partial_cores_noncontiguous_apic_model",ccdHardwareMasksMatchL3(cutSamples,{0xfff,0xfff000},0xffffff));
 check("unequal_active_ccd_masks",ccdHardwareMasksMatchL3(samplesFor(halo,{0xff,0xffff00}),{0xff,0xffff00},0xffffff));
 check("disabled_cores_capacity_not_equal_active",ccdHardwareMasksMatchL3(samplesFor(halo,{0xfff,0xfff000}),{0xfff,0xfff000},0xffffff));
 CcdHardwareLayout sharing12=cut;sharing12.l3Sharing=12;
 check("non_power_two_sharing_uses_address_width",ccdHardwareMasksMatchL3(samplesFor(sharing12,{0xfff,0xfff000}),{0xfff,0xfff000},0xffffff));
 auto asymmetric=samplesFor(halo,{0xfff,0xffff000});
 for(size_t i=0;i<asymmetric.size();++i){asymmetric[i].layout.socketLogical=28;if(i<12){asymmetric[i].layout.ccdLogical=12;asymmetric[i].layout.l3Sharing=12;}}
 check("different_ccds_can_report_different_sharing_and_counts",ccdHardwareMasksMatchL3(asymmetric,{0xfff,0xffff000},0xfffffff));
 auto inconsistent=samplesFor(cut,{0xfff,0xfff000});inconsistent[0].layout.l3Sharing=15;
 check("same_ccd_inconsistent_l3_sharing_hidden",!ccdHardwareMasksMatchL3(inconsistent,{0xfff,0xfff000},0xffffff));
 inconsistent=samplesFor(cut,{0xfff,0xfff000});inconsistent[0].layout.ccdLogical=14;
 check("same_ccd_inconsistent_logical_count_hidden",!ccdHardwareMasksMatchL3(inconsistent,{0xfff,0xfff000},0xffffff));
 CcdHardwareLayout smtOff=halo;smtOff.ccdLogical=8;smtOff.socketLogical=16;
 check("smt_disabled_retains_hardware_address_width_model",ccdHardwareMasksMatchL3(samplesFor(smtOff,{0xff,0xff00}),{0xff,0xff00},0xffff));
 check("single_os_die_does_not_hide_hardware_ccds",!ccdDieMasksMatchL3({0xffffffff},{0xffff,0xffff0000},0xffffffff)&&ccdHardwareMasksMatchL3(haloSamples,{0xffff,0xffff0000},0xffffffff));
 CcdHardwareLayout split=halo;split.l3Sharing=8;
 check("old_two_ccx_per_ccd_still_hidden",!ccdHardwareMasksMatchL3(samplesFor(split,{0xff,0xff00,0xff0000,0xff000000}),{0xff,0xff00,0xff0000,0xff000000},0xffffffff));
 CcdHardwareLayout one=halo;one.socketShift=4;one.socketLogical=16;
 check("single_ccd_two_l3_not_promoted",!ccdHardwareMasksMatchL3(samplesFor(one,{0xff,0xff00}),{0xff,0xff00},0xffff));
 check("no_cpuid_samples_hidden",!ccdHardwareMasksMatchL3({}, {0xffff,0xffff0000},0xffffffff));
 check("cpuid_overlapping_masks_hidden",!ccdHardwareMasksMatchL3(haloSamples,{0xffff,0xffff0001},0xffffffff));
 check("cpuid_incomplete_masks_hidden",!ccdHardwareMasksMatchL3(haloSamples,{0xffff,0xff0000},0xffffffff));
 auto corrupt=haloSamples;corrupt[16].layout.apicId=0;
 check("duplicate_apic_id_hidden",!ccdHardwareMasksMatchL3(corrupt,{0xffff,0xffff0000},0xffffffff));
 corrupt=haloSamples;corrupt[16].layout.apicId=32;
 check("different_socket_hidden",!ccdHardwareMasksMatchL3(corrupt,{0xffff,0xffff0000},0xffffffff));
 corrupt=haloSamples;std::swap(corrupt[0].layout.apicId,corrupt[16].layout.apicId);
 check("capacity_without_l3_identity_match_rejected",!ccdHardwareMasksMatchL3(corrupt,{0xffff,0xffff0000},0xffffffff));
 corrupt=haloSamples;corrupt.pop_back();
 check("missing_processor_sample_hidden",!ccdHardwareMasksMatchL3(corrupt,{0xffff,0xffff0000},0xffffffff));
 corrupt=haloSamples;corrupt[0].processorMask|=2;
 check("nonsingle_processor_mask_hidden",!ccdHardwareMasksMatchL3(corrupt,{0xffff,0xffff0000},0xffffffff));
 corrupt=haloSamples;corrupt[0].layout.socketShift=31;
 check("cpuid_overflow_shift_hidden",!ccdHardwareMasksMatchL3(corrupt,{0xffff,0xffff0000},0xffffffff));
 cpuLevels={{{1,2,0x100,0}},{{4,16,0x201,0}},{{4,16,0x302,0}},{{5,32,0x403,0}}};cacheLevels={{{0x3c163,0,0,0}}};
 auto decoded=ccdReadHardwareLayout();check("actual_cpuid_reader_395_dump",decoded.ccdLogical==16&&decoded.socketLogical==32&&decoded.l3Sharing==16);
 badApicSubleaf=true;check("cross_subleaf_apic_mismatch_unknown",ccdReadHardwareLayout().ccdLogical==0);badApicSubleaf=false;
 maxExt=0x8000001e;check("unsupported_cpuid_leaf_unknown",ccdReadHardwareLayout().ccdLogical==0);maxExt=0x80000026u;
 cacheLevels={{{0x3c163,0,0,0}},{{0x1c163,0,0,0}}};check("conflicting_l3_capacity_unknown",ccdReadHardwareLayout().ccdLogical==0);
 cacheLevels={{{0x3c163,0,0,0}}};cpuLevels.push_back({4,12,0x304,0});check("duplicate_ccd_topology_level_unknown",ccdReadHardwareLayout().ccdLogical==0);cpuLevels.pop_back();
 auto configure=[&](bool partial){
  cpuLevels[2][1]=partial?12:16;cpuLevels[3][1]=partial?24:32;currentIndex=0;
  osCaches=partial?std::vector<ULONG_PTR>{0xfff,0xfff000}:std::vector<ULONG_PTR>{0xffff,0xffff0000};
  fakeAffinity=partial?0xffffff:0xffffffff;systemAffinity=fakeAffinity;activeLogical=partial?24:32;osPackages={fakeAffinity};osDies.clear();osCores.clear();apicIds.clear();
  for(unsigned i=0;i<(partial?24u:32u);++i){apicIds.push_back(partial&&i>=12?i+4:i);if(!(i%2))osCores.push_back(static_cast<ULONG_PTR>(3)<<i);}
  failPinMask=0;wrongProcessor=failRestore=false;pinCalls=0;groupCount=1;architectureKnown=true;mixedArchitecture=false;cacheGroupCount=1;truncateCache=false;
 };
 configure(false);auto observed=ccdReadHardwareSamples(0xffffffff);
 check("actual_sampler_reads_every_lp_and_restores",observed.size()==32&&fakeAffinity==0xffffffff&&pinCalls==33&&ccdHardwareMasksMatchL3(observed,osCaches,0xffffffff));
 configure(true);observed=ccdReadHardwareSamples(0xffffff);
 check("actual_sampler_handles_apic_holes",observed.size()==24&&observed[12].layout.apicId==16&&fakeAffinity==0xffffff&&ccdHardwareMasksMatchL3(observed,osCaches,0xffffff));
 configure(true);failPinMask=0x1000;check("sampler_pin_failure_unknown",ccdReadHardwareSamples(0xffffff).empty()&&fakeAffinity==0xffffff);
 configure(true);wrongProcessor=true;check("sampler_wrong_lp_unknown",ccdReadHardwareSamples(0xffffff).empty()&&fakeAffinity==0xffffff);
 configure(true);failRestore=true;check("sampler_restore_failure_unknown",ccdReadHardwareSamples(0xffffff).empty());
 configure(false);cacheGroupCount=0;auto topology=detectCcdTopology();
 check("legacy_zero_group_count_reads_actual_masks",ccdPerformanceSupported(topology)&&topology.legacyCacheRecords==2&&topology.ccdMasks==std::vector<std::string>{"0xFFFF","0xFFFF0000"}&&topology.hardwareSampleCount==32);
 check("legacy_mask_diagnostics_report_available",ccdPerformanceReason(topology)=="available"&&topology.cacheGroupCounts==std::vector<int>{0,0});
 configure(false);cacheGroupCount=0;osCaches={0xff00ff,0xff00ff00};topology=detectCcdTopology();
 check("legacy_records_do_not_guess_equal_masks",!ccdPerformanceSupported(topology)&&ccdPerformanceReason(topology)=="cpuid_l3_identity_mismatch");
 configure(false);truncateCache=true;topology=detectCcdTopology();
 check("truncated_legacy_cache_record_rejected",!ccdPerformanceSupported(topology)&&ccdPerformanceReason(topology)=="truncated_cache_record");
 configure(false);cacheGroupCount=64;topology=detectCcdTopology();
 check("group_count_exceeds_record_bytes_rejected",!ccdPerformanceSupported(topology)&&ccdPerformanceReason(topology)=="invalid_cache_group_count");
 configure(false);cacheGroupCount=0;groupCount=2;topology=detectCcdTopology();
 check("legacy_cross_group_remains_rejected",!ccdPerformanceSupported(topology)&&ccdPerformanceReason(topology)=="cross_group_unrepresentable");
 configure(false);topology=detectCcdTopology();
 check("actual_detector_missing_die_cpuid_wired",ccdPerformanceSupported(topology)&&topology.multiCcdSource=="amd_cpuid_80000026_and_l3"&&topology.physicalCores==16);
 configure(true);osDies=osPackages;topology=detectCcdTopology();
 check("actual_detector_single_os_die_partial_model",ccdPerformanceSupported(topology)&&topology.logical==24&&topology.physicalCores==12&&topology.multiCcdSource=="amd_cpuid_80000026_and_l3");
 configure(false);osDies=osCaches;topology=detectCcdTopology();
 check("actual_detector_existing_windows_die_fastpath",ccdPerformanceSupported(topology)&&topology.multiCcdSource=="windows_processor_die"&&pinCalls==0);
 configure(false);for(auto& apic:apicIds)apic%=16;topology=detectCcdTopology();check("actual_detector_l3_only_not_promoted",!ccdPerformanceSupported(topology));
 configure(false);mixedArchitecture=true;topology=detectCcdTopology();check("actual_detector_hybrid_no_probe",!ccdPerformanceSupported(topology)&&pinCalls==0&&ccdPerformanceReason(topology)=="heterogeneous_efficiency_classes");
 configure(false);architectureKnown=false;topology=detectCcdTopology();check("actual_detector_unknown_architecture_no_probe",!ccdPerformanceSupported(topology)&&pinCalls==0&&ccdPerformanceReason(topology)=="core_architecture_unknown");
 configure(false);groupCount=2;topology=detectCcdTopology();check("actual_detector_cross_group_no_probe",!ccdPerformanceSupported(topology)&&pinCalls==0);
 configure(false);maxExt=0x8000001e;topology=detectCcdTopology();check("actual_detector_missing_leaf_hidden",!ccdPerformanceSupported(topology));maxExt=0x80000026u;
 configure(false);osCaches={0xffffffff};topology=detectCcdTopology();
 check("aggregated_windows_l3_independent_hardware_masks",ccdPerformanceSupported(topology)&&topology.hardwareSampleCount==32&&topology.reportedCacheMasks==std::vector<std::string>{"0xFFFFFFFF"}&&topology.ccdMasks==std::vector<std::string>{"0xFFFF","0xFFFF0000"}&&topology.maskSource=="amd_cpuid_80000026_and_8000001d");
 configure(false);osCaches={0xffff};topology=detectCcdTopology();
 check("missing_second_windows_cache_is_recovered_without_equal_split",ccdPerformanceSupported(topology)&&topology.logical==32&&topology.reportedCacheMasks==std::vector<std::string>{"0xFFFF"});
 configure(false);osCaches={0xffffffff};osPackages={0xffff};topology=detectCcdTopology();
 check("incomplete_package_uses_observed_system_mask_for_complete_hardware_proof",ccdPerformanceSupported(topology)&&topology.reportedPackageMasks==std::vector<std::string>{"0xFFFF"}&&topology.hardwareSampleCount==32);
 configure(false);osCaches={0xffff};activeLogical=16;fakeAffinity=systemAffinity=0xffff;osPackages={0xffff};osCores.resize(8);topology=detectCcdTopology();
 check("field_one_cache_8c16t_does_not_invent_an_offline_ccd",!ccdPerformanceSupported(topology)&&topology.hardwareSampleCount==16&&topology.physicalCores==8&&topology.activeLogical==16&&ccdPerformanceReason(topology)=="single_active_ccd");
 configure(false);osCaches={0xffff};activeLogical=16;fakeAffinity=systemAffinity=0xffff;osPackages={0xffff};osCores.resize(8);for(unsigned i=8;i<16;++i)apicIds[i]=i+8;topology=detectCcdTopology();
 check("field_16_active_lps_across_two_real_ccds_remain_usable",ccdPerformanceSupported(topology)&&topology.logical==16&&topology.ccdMasks==std::vector<std::string>{"0xFF","0xFF00"});
 configure(false);osCaches={0xffff};failPinMask=0x10000;topology=detectCcdTopology();
 check("single_cache_failed_pin_is_unknown_never_guessed",!ccdPerformanceSupported(topology)&&topology.hardwareSampleCount==0&&ccdPerformanceReason(topology)=="cpuid_sampling_unavailable");
 configure(false);osCaches={0xff00ff};topology=detectCcdTopology();
 check("single_conflicting_partial_cache_is_not_overridden",!ccdPerformanceSupported(topology)&&ccdPerformanceReason(topology)=="cpuid_l3_identity_mismatch");
 configure(false);osCaches={0xffff};activeLogical=16;topology=detectCcdTopology();
 check("active_processor_count_mismatch_blocks_partial_proof",!ccdPerformanceSupported(topology)&&pinCalls==0&&ccdPerformanceReason(topology)=="active_processor_coverage_mismatch");
 configure(false);cacheGroupCount=0;registerFixtureTopology();
 const json power={{"powerScope",json::array({1,0,0})},{"powerPublicationRevision",9}};
 const auto denied=[](const json& args){try{topologyHandler(args);}catch(const PowerWriteAdmissionRejected&){return true;}return false;};
 auto oldPower=power;oldPower["powerPublicationRevision"]=8;
 check("ccd_missing_or_old_publication_never_pins",denied(json::object())&&denied(oldPower)&&pinCalls==0);
 expireAfterPins=1;
 check("ccd_revoke_stops_next_pin_and_restores_original",denied(power)&&pinCalls==2&&fakeAffinity==0xffffffff&&capabilityRows.empty());
 expireAfterPins=0;
 auto response=topologyHandler(power);
 check("actual_ipc_reports_legacy_masks_and_reason",response["performanceReason"]=="available"&&response["readerRevision"]=="ccd-independent-hardware-20261111-r3"&&response["readDiagnostics"]["legacySingleMaskRecords"]==2&&response["readDiagnostics"]["hardwareSampleCount"]==32&&response["readDiagnostics"]["activeLogical"]==32&&response["readDiagnostics"]["reportedCacheMasks"]==response["ccdMasks"]);
 check("native_capability_log_preserves_actual_diagnostics",capabilityRows.size()==1&&capabilityRows.back()["event"]=="machine-capability"&&capabilityRows.back()["capability"]=="cpu.ccd"&&capabilityRows.back()["ccdMasks"]==response["ccdMasks"]);
 topologyHandler(power);
 check("unchanged_probe_and_lease_do_not_repeat_capability_logs",capabilityRows.size()==1);
 g_ccdLease.active=true;g_ccdLease.generation=1;auto leased=topologyHandler(power);topologyHandler(power);
 check("changed_lease_has_one_current_capability_log",capabilityRows.size()==2&&capabilityRows.back()["lease"]==leased["lease"]&&leased["lease"]["active"]==true&&leased["lease"]["generation"]==1);
 configure(false);mixedArchitecture=true;response=topologyHandler(power);
 check("native_hidden_reason_is_durable_change",capabilityRows.size()==3&&capabilityRows.back()["performanceReason"]==response["performanceReason"]&&response["performanceReason"]=="heterogeneous_efficiency_classes"&&!response["performanceSupported"].get<bool>());
 json visibility={{"schema",1},{"scope","global"},{"hybrid",false},{"visible",true},{"reason","visible"},{"readerRevision","ccd-real-mask-compat-20261110-r2"},{"multiCcdSource","amd_cpuid_80000026_and_l3"},{"supported",true},{"available",true},{"performanceSupported",true},{"logical",32},{"l3Domains",2},{"masks",{"0xFFFF","0xFFFF0000"}}};
 auto sendVisibility=[&](const json& row){return appendFrontendTrace({{"where","cpu-ccd-visibility"},{"message",row.dump()}});};
 check("actual_frontend_native_sink_accepts_ccd_trace",sendVisibility(visibility));
 auto tracePath=fspath::path(webview_data_dir())/L"frontend-trace.log";auto bytesBefore=fspath::file_size(tracePath);sendVisibility(visibility);
 check("actual_native_sink_deduplicates_same_visibility",bytesBefore==fspath::file_size(tracePath));
 visibility["visible"]=false;visibility["reason"]="core_architecture_unknown";visibility["performanceSupported"]=false;check("actual_native_sink_records_hidden_reason",sendVisibility(visibility));
 std::ifstream traceIn(tracePath);std::vector<json> traceRows;for(std::string line;std::getline(traceIn,line);)traceRows.push_back(json::parse(line));
 check("actual_native_trace_file_has_both_decisions",traceRows.size()==2&&traceRows[0]["trace"]["visible"]==true&&traceRows[1]["trace"]["reason"]=="core_architecture_unknown"&&traceRows[1]["origin"]=="renderer-observation");
 auto invalid=visibility;invalid.erase("visible");check("native_sink_rejects_missing_visibility",!sendVisibility(invalid));
 invalid=visibility;invalid["masks"]=json::array();for(int i=0;i<65;++i)invalid["masks"].push_back("0x1");check("native_sink_rejects_excess_masks",!sendVisibility(invalid));
 invalid=visibility;invalid["reason"]=std::string(5000,'x');check("native_sink_rejects_oversize_payload",!sendVisibility(invalid));
 check("native_sink_rejects_unregistered_trace",!appendFrontendTrace({{"where","not-registered"},{"message",visibility.dump()}}));

`.split(String.fromCharCode(10)),
  'CcdTopology ccx=valid;ccx.multiCcdConfirmed=false;check("multi_l3_without_ccd_proof_hidden",!ccdPerformanceSupported(ccx));',
  'check("die_l3_matches_reordered",ccdDieMasksMatchL3({0xff00,0xff},{0xff,0xff00},0xffff));',
  'check("single_die_two_ccx_hidden",!ccdDieMasksMatchL3({0xffff},{0xff,0xff00},0xffff));',
  'check("unknown_die_hidden",!ccdDieMasksMatchL3({},{0xff,0xff00},0xffff));',
  'check("die_mask_mismatch_hidden",!ccdDieMasksMatchL3({0xff,0xff0000},{0xff,0xff00},0xffffff));',
  'check("overlapping_dies_hidden",!ccdDieMasksMatchL3({0xff,0xffff},{0xff,0xffff},0xffff));',
  'check("package_coverage_mismatch_hidden",!ccdDieMasksMatchL3({0xff,0xff00},{0xff,0xff00},0xffffff));',
  'CcdTopology hybrid=valid;hybrid.heterogeneous=true;check("hybrid_hidden",!ccdPerformanceSupported(hybrid));',
  'CcdTopology unknown=valid;unknown.architectureDetected=false;check("unknown_architecture_hidden",!ccdPerformanceSupported(unknown));',
  'CcdTopology single=valid;single.l3Domains=1;single.ccdMasks={"0xff"};single.domainLogical={8};single.logical=8;check("single_domain_hidden",!ccdTopologySupported(single));',
  'CcdTopology empty;empty.logical=32;empty.l3Domains=0;check("empty_masks_unknown",!ccdTopologySupported(empty));',
  'CcdTopology wide;wide.architectureDetected=true;wide.logical=64;wide.l3Domains=2;wide.ccdMasks={"0xffffffff","0xffffffff00000000"};wide.domainLogical={32,32};check("exact_64bit",ccdTopologySupported(wide));',
  'CcdTopology cross=valid;cross.groupRepresentable=false;check("cross_group_rejected",!ccdTopologySupported(cross));',
  'CcdTopology overlap=valid;overlap.ccdMasks={"0xff","0xff","0xff0000"};check("overlap_rejected",!ccdTopologySupported(overlap));',
  'CcdTopology mismatch=valid;mismatch.domainLogical={8,8,7};check("logical_mismatch_rejected",!ccdTopologySupported(mismatch));',
  'std::wstring self=L"yemancc.exe";',
  'check("self_pid_skipped",ccdSkipProcessValue(42,L"yemancc.exe",42,self,999));',
  'check("self_exe_skipped",ccdSkipProcessValue(7,L"YeManCC.exe",42,self,999));',
  'check("game_pid_skipped",ccdSkipProcessValue(999,L"game.exe",42,self,999));',
  'check("system_skipped",ccdSkipProcessValue(4,L"system",42,self,0));',
  'check("normal_target",!ccdSkipProcessValue(7,L"notepad.exe",42,self,999));',
  'check("generation_current",ccdGenerationMatches(5,5,true));',
  'check("generation_stale",!ccdGenerationMatches(4,5,true));',
  'check("generation_inactive",!ccdGenerationMatches(5,5,false));',
  'check("generation_zero",!ccdGenerationMatches(0,0,true));',
  'CcdRestoreRecord rec;rec.pid=7;rec.created=100;rec.originalMask=0xff;rec.lastWrittenMask=0xff00;',
  'check("restore_owned",ccdRestoreAllowed(rec,100,0xff00));',
  'check("restore_pid_reused",!ccdRestoreAllowed(rec,101,0xff00));',
  'check("restore_external_takeover",!ccdRestoreAllowed(rec,100,0xff));',
  'CcdRestoreRecord noOriginal;noOriginal.created=100;noOriginal.lastWrittenMask=0xff00;',
  'check("restore_no_original",!ccdRestoreAllowed(noOriginal,100,0xff00));',
  'std::cout<<"failed="<<failed<<"\\n";return failed==0?0:1;}',
 ].join('\n');
 const {workDir,obj,runLog,build}=compileCcd('pure',body);
 if(!fs.existsSync(runLog))throw new Error('native CCD fixture did not run: missing owned run log '+runLog);
 const output=fs.readFileSync(runLog,'utf8');
 const lines=output.split(/\r?\n/).filter(Boolean);
 assert(lines.includes('failed=0'),output);
 const names=lines.filter(line=>line.endsWith('=PASS')).map(line=>line.slice(0,-5));
 const applyIndex=source.indexOf('static CcdSweepResult ccdApplyMode(int mode');
 const applySlice=source.slice(applyIndex,applyIndex+500);
 const ensureIndex=applySlice.indexOf('ccdEnsureSelfIdentity();');
 const snapshotIndex=applySlice.indexOf('ymcc::processInventory::read(');
 assert(ensureIndex>=0&&snapshotIndex>ensureIndex,'first sweep must establish self identity before enumeration');
 assert(/ccdEnsureSelfIdentity\(\);\r?\n    return ccdSkipProcessValue/.test(source));
 assert(!source.includes('masks.empty() && l3Records >= 2'),'guessed topology fallback removed');
 assert(source.includes('std::lock_guard<std::mutex> writeLock(g_ccdWriteMutex);'));
 assert(source.includes('const bool backgroundRefresh = ccdStartWorker();'));
 assert(source.includes('r["backgroundRefresh"] = backgroundRefresh;'));
 const applyToPidOwner=source.slice(source.indexOf('static bool ccdApplyToPid(DWORD pid'),source.indexOf('static CcdSweepResult ccdApplyMode'));
 const generationAnchor=applyToPidOwner.indexOf('ccdGenerationCurrent(generation)');
 const writeAnchor=applyToPidOwner.indexOf('SetProcessAffinityMask(h, mask)');
 assert(generationAnchor>=0&&writeAnchor>=0&&generationAnchor<writeAnchor,'generation/write anchors must exist before ordering');
 assert(source.includes('WaitForSingleObject(thread, 1500)'));
 const shutdown=extractNative(source,'static void ccdShutdown() {','// SMT 开关的真正实现');
 assert(shutdown.includes('if (!thread && !running)'));
 const waitIdx=shutdown.indexOf('if (wait != WAIT_OBJECT_0)');
 assert(waitIdx>=0 && shutdown.indexOf('ccdRestoreOriginals();',waitIdx)>waitIdx);
 assert(shutdown.includes('handle retained'));
 assert(applyToPidOwner.includes('std::lock_guard<std::mutex> ownerLock(g_gameCorePolicyMutex);'));
 assert(applyToPidOwner.includes('result.ownerChanged++;'));
 assert(source.includes('ccdRestoreAllowed(record, created'));
 assert(source.includes('lastWrittenMask'));
 return {status:'PASS',checks:names.length,names,compiled:true,hardwareCalls:0,ownedWorkDir:workDir,ownedObject:obj,ownedRunLog:runLog,build};
}
function runNativeCcdLifecycleFixture(out){
 const source=read('native/main.cpp');
 const blocks=[
  extractNative(source,'static std::atomic<int>       g_ccdMode{0};','static void ccdEnsureSelfIdentity() {'),
  extractNative(source,'static void ccdEnsureSelfIdentity() {','static bool ccdSkipProcessValue('),
  extractNative(source,'static void gameCoreReleaseLeaseLocked() {','struct GameCorePolicyProcess {'),
  extractNative(source,'static bool ccdSkipProcessValue(DWORD pid','static bool ccdGenerationMatches('),
  extractNative(source,'static bool ccdGenerationMatches(unsigned long long sweepGeneration,','static bool ccdGenerationCurrent(unsigned long long generation) {'),
  extractNative(source,'static bool ccdGenerationCurrent(unsigned long long generation) {','static ULONGLONG ccdProcessCreated(HANDLE process) {'),
  extractNative(source,'static ULONGLONG ccdProcessCreated(HANDLE process) {','static bool ccdApplyToPid(DWORD pid,'),
  extractNative(source,'static bool ccdApplyToPid(DWORD pid,','static bool ccdRestoreAllowed('),
  extractNative(source,'static bool ccdRestoreAllowed(const CcdRestoreRecord& record,','struct CcdRestoreResult {'),
  extractNative(source,'static DWORD WINAPI ccdWorker(','static void ccdShutdown() {'),
  extractNative(source,'static void ccdShutdown() {','// SMT 开关的真正实现'),
 ];
 const handler=extractNative(source,'    ipc_on("cpu.setCcdMode"','    static ymcc::shellcleanup::Completions');
 // Keep the lifecycle helper isolated from the pure checks.
 const body=[
  '#include <algorithm>','#include <atomic>','#include <cctype>','#include <cwchar>','#include <cwctype>','#include <filesystem>','#include <functional>','#include <iostream>','#include <mutex>','#include <string>','#include <unordered_map>','#include <unordered_set>','#include <vector>','#include '+JSON.stringify(path.join(root,'deps/json/json.hpp').replaceAll('\\','/')),
  'using DWORD = unsigned long;','using ULONGLONG = unsigned long long;','using ULONG_PTR = unsigned long long;','using DWORD_PTR = unsigned long long;','using HANDLE = void*;','using BOOL = int;','using LPVOID = void*;',
  '#define WINAPI','#define FALSE 0','#define TRUE 1','#define MAX_PATH 260','#define PROCESS_SET_INFORMATION 0x0200','#define PROCESS_QUERY_INFORMATION 0x0400','#define PROCESS_QUERY_LIMITED_INFORMATION 0x1000','#define WAIT_OBJECT_0 0','#define WAIT_TIMEOUT 258',
  'struct FILETIME { DWORD dwLowDateTime=0; DWORD dwHighDateTime=0; };',
  'struct FakeProc { DWORD pid=0; ULONGLONG created=0; DWORD_PTR affinity=0; };',
  'static std::vector<FakeProc> g_fakeProcs;',
  'static int g_fakeWrites=0; static int g_fakeWarn=0; static int g_fakeRestore=0; static bool g_fakeCreateFail=false; static DWORD g_fakeWait=WAIT_OBJECT_0;',
  'static unsigned g_powerEpoch=1; static bool g_revokeInTopology=false; static int g_inventoryReads=0,g_failedInventories=0; static std::function<void()> g_onSleep;',
  'static bool holdingSettings=false,scannedWhileLocked=false;',
  'static bool g_failAffinity=false,g_failAffinityRead=false;',
  'static bool g_fakeTakeover=false; static bool g_powerCurrent=true,g_revokeOnRead=false; static DWORD g_fakeTakeoverPid=0;',
  'static std::atomic<DWORD> g_gameCorePolicyPid{0}; static std::mutex g_gameCorePolicyMutex;',
  'static FakeProc* fakeProc(DWORD pid){for(auto& p:g_fakeProcs)if(p.pid==pid)return &p;return nullptr;}',
  'static DWORD GetCurrentProcessId(){return 42;}',
  'static DWORD GetModuleFileNameW(void*,wchar_t* path,DWORD size){const wchar_t* name=L"yemancc.exe";DWORD n=(DWORD)wcslen(name);if(size<n+1)return 0;wmemcpy(path,name,n+1);return n;}',
  'static HANDLE OpenProcess(DWORD,DWORD,DWORD pid){if(!fakeProc(pid))return nullptr;if(g_fakeTakeover&&pid==g_fakeTakeoverPid)g_gameCorePolicyPid.store(pid);return (HANDLE)(ULONG_PTR)pid;}',
  'static BOOL CloseHandle(HANDLE){return TRUE;}',
  'static BOOL GetProcessTimes(HANDLE h,FILETIME* c,FILETIME*,FILETIME*,FILETIME*){auto* p=fakeProc((DWORD)(ULONG_PTR)h);if(!p)return FALSE;c->dwLowDateTime=(DWORD)p->created;c->dwHighDateTime=(DWORD)(p->created>>32);return TRUE;}',
  'static BOOL GetProcessAffinityMask(HANDLE h,DWORD_PTR* cur,DWORD_PTR* sys){auto* p=fakeProc((DWORD)(ULONG_PTR)h);if(!p||g_failAffinityRead)return FALSE;*cur=p->affinity;*sys=0xffff;if(g_revokeOnRead)g_powerCurrent=false;return TRUE;}',
  'static BOOL SetProcessAffinityMask(HANDLE h,DWORD_PTR mask){auto* p=fakeProc((DWORD)(ULONG_PTR)h);if(!p||g_failAffinity)return FALSE;p->affinity=mask;++g_fakeWrites;return TRUE;}',
  'static HANDLE CreateThread(void*,size_t,DWORD(*)(LPVOID),void*,DWORD,DWORD*){return g_fakeCreateFail?nullptr:(HANDLE)(ULONG_PTR)1;}',
  'static DWORD WaitForSingleObject(HANDLE,DWORD){return g_fakeWait;}',
  'static void Sleep(DWORD){if(g_onSleep)g_onSleep();}',
  'static void writeLog(const std::string&,const std::string&){++g_fakeWarn;}',
  'static ULONGLONG focusFileTimeTicks(FILETIME t){return ((ULONGLONG)t.dwHighDateTime<<32)|t.dwLowDateTime;}',
  'namespace ymcc::sleeppower {struct SharedPowerV1{unsigned epoch=0;};}',
  'static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& p){p.epoch=g_powerEpoch;return g_powerCurrent;}',
  'static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& p){return g_powerCurrent&&p.epoch==g_powerEpoch;}',
  'struct Revocation {unsigned epoch; explicit operator bool()const{return epoch!=0;} bool cancelled()const{return epoch!=g_powerEpoch;}};',
  'static Revocation observeSharedPowerRevocation(const ymcc::sleeppower::SharedPowerV1& p){return {p.epoch};}',
  'namespace ymcc::processInventory {enum class Status {Complete,Failed}; struct Row{DWORD pid;std::wstring name;}; struct View{Status status=Status::Complete;std::vector<Row> rows;};',
  'static int resolveQuery(){return 0;} static int currentTime=0; static auto read(int,int,int){++g_inventoryReads;if(holdingSettings)scannedWhileLocked=true;auto r=std::make_shared<View>();if(g_failedInventories>0){--g_failedInventories;r->status=Status::Failed;}for(auto& p:g_fakeProcs)r->rows.push_back({p.pid,L"fixture.exe"});return r;} }',
  'namespace ymcc::capabilities::tdp {constexpr auto ccdOperation="process_affinity",ccdEffectScope="test",ccdMechanism="fixture";constexpr bool ccdPhysicalPowerOff=false;}',
  'using json=nlohmann::json;struct PowerWriteAdmissionRejected:std::runtime_error{using std::runtime_error::runtime_error;};',
  '#include "'+path.join(root,'native/runtime_build_identity.h').replaceAll('\\','/')+'"',
  'static void appendNativeLifecycleLog(const char*,const json&){}',
  'struct PowerPolicyWriteScope{unsigned epoch;explicit PowerPolicyWriteScope(const json& a):epoch(a.at("powerScope").at(0).get<unsigned>()){check();}bool current()const{return g_powerCurrent&&epoch==g_powerEpoch;}void check()const{if(!current())throw PowerWriteAdmissionRejected("retired");}};',
  '#include <optional>',
  '#include <fstream>',
  '#include "'+path.join(root,'native/settings_baseline.h').replaceAll('\\','/')+'"',
  'static const std::wstring YM_SETTINGS_FILE=L"owned-primary.json";',
  'static json savedCcd(int mode){return {{"schemaVersion",1},{"configurationBaseline",{{"id","ymcc-settings"},{"revision",1},{"legacyImported",true}}},{"cpu",{{"ccdMode",mode}}}};}',
  'static int settingsReads=0;static bool revokeDuringRead=false;',
  'static void replacePrimary(const std::string& raw){std::ofstream out(std::filesystem::path(YM_SETTINGS_FILE),std::ios::binary|std::ios::trunc);out<<raw;out.close();if(!out)throw std::runtime_error("fixture primary write failed");}',
  'struct SettingsFileGuard{SettingsFileGuard(){holdingSettings=true;}~SettingsFileGuard(){holdingSettings=false;}};',
  'static std::string ymSettingsReadRaw(const std::wstring& p){if(!holdingSettings||p!=YM_SETTINGS_FILE)throw std::runtime_error("not a guarded primary read");++settingsReads;if(revokeDuringRead)g_powerCurrent=false;std::ifstream in(std::filesystem::path(p),std::ios::binary);if(!in)throw std::runtime_error("fixture primary read failed");return std::string(std::istreambuf_iterator<char>(in),{});}',
  'struct CcdTopology{std::vector<std::string> ccdMasks;}; static CcdTopology detectCcdTopology(const std::function<bool()>&){if(g_revokeInTopology)g_powerCurrent=false;return {{"00ff","ff00"}};}',
  extractNative(source,'static std::string toHexU(ULONG_PTR v) {','static std::vector<ULONG_PTR> ccdProcessorRelationMasks('),
  'static bool ccdTopologySupported(const CcdTopology&){return true;}static ULONGLONG GetTickCount64(){return 10;}',
  'static std::function<json(const json&)> ccdHandler; static void ipc_on(const char*,std::function<json(const json&)> cb){ccdHandler=std::move(cb);}',
  'static void ccdRestoreOriginals(){++g_fakeRestore;}',
  'using ULONG=unsigned long;',
  extractNative(source,'struct GameCorePolicyLease {','static std::mutex g_gameCorePolicyMutex;'),
  'static GameCorePolicyLease g_gameCorePolicyLease;struct GameCorePolicyAdmission {bool current()const{return g_powerCurrent;}};',
  'static ULONGLONG nativeProcessCreatedFromHandle(HANDLE h){return fakeProc((DWORD)(ULONG_PTR)h)->created;}',
  'static bool g_failCpuSets=false;static auto gameCoreSetProcessDefaultCpuSets(){return +[](HANDLE,ULONG*,ULONG){return g_failCpuSets?FALSE:TRUE;};}',
  ...blocks,
  extractNative(source,'static bool gameCoreRestoreLeaseOnHandleLocked(HANDLE process,','static bool gameCoreRestoreLeaseLocked('),
  'static void bindCcd(){',handler,'}',
  'int main(){const std::function<bool()> current=[] {return g_powerCurrent;};int failed=0;auto check=[&](const char* name,bool ok){std::cout<<name<<(ok?"=PASS":"=FAIL")<<"\\n";if(!ok)++failed;};',
  'auto reset=[&](){g_fakeProcs={{100,5,0xff00},{200,6,0xff00}};g_fakeWrites=0;g_fakeWarn=0;g_fakeRestore=0;g_fakeCreateFail=false;g_fakeWait=WAIT_OBJECT_0;g_fakeTakeover=false;g_fakeTakeoverPid=0;g_powerCurrent=true;g_revokeOnRead=false;g_powerEpoch=1;g_inventoryReads=0;g_failedInventories=0;g_revokeInTopology=false;g_onSleep={};std::lock_guard<std::mutex> lk(g_ccdMutex);g_ccdOriginal.clear();g_ccdLease={true,7,1};g_ccdThread=nullptr;g_ccdRunning.store(false);g_ccdStop.store(false);g_ccdNeedsFull.store(false);g_ccdSeen.clear();g_ccdMasks={0x00ff};g_ccdMode.store(0);g_gameCorePolicyPid.store(0);};',
  'reset();CcdSweepResult a;bool ok=ccdApplyToPid(100,0x00ff,7,a,current);check("apply_verified",ok&&a.verified==1&&g_fakeWrites==1&&fakeProc(100)->affinity==0x00ff);',
  'reset();g_fakeTakeover=true;g_fakeTakeoverPid=100;fakeProc(100)->affinity=0xff00;CcdSweepResult b;bool okb=ccdApplyToPid(100,0x00ff,7,b,current);check("game_takeover_zero_write",!okb&&b.ownerChanged==1&&g_fakeWrites==0&&fakeProc(100)->affinity==0xff00);',
  'reset();g_ccdLease.generation=8;CcdSweepResult c;bool okc=ccdApplyToPid(100,0x00ff,7,c,current);check("stale_generation_zero_write",!okc&&c.staleAborted==1&&g_fakeWrites==0);',
  'reset();g_revokeOnRead=true;CcdSweepResult revoked;bool wrote=ccdApplyToPid(100,0x00ff,7,revoked,current);check("ccd_revoke_after_original_capture",!wrote&&revoked.staleAborted==1&&g_fakeWrites==0&&!ccdRestoreAllowed(g_ccdOriginal.at(100),5,0x00ff));',
  'g_revokeOnRead=false;g_powerCurrent=true;fakeProc(100)->affinity=0xf000;CcdSweepResult fresh;check("ccd_never_written_record_refreshes_original",ccdApplyToPid(100,0x00ff,7,fresh,current)&&g_ccdOriginal.at(100).originalMask==0xf000);',
  'bindCcd();const json req={{"mode",1},{"powerScope",json::array({1,0,0})},{"powerPublicationRevision",1}};',
  'auto denied=[](const json& request){try{(void)ccdHandler(request);return false;}catch(const PowerWriteAdmissionRejected&){return true;}};',
  'reset();check("ccd_unscoped_ipc_denied",denied({{"mode",1}})&&g_ccdLease.generation==7&&g_fakeWrites==0);',
  'reset();g_powerEpoch=2;check("ccd_queued_old_ipc_cannot_reuse_new_ready",denied(req)&&g_ccdLease.generation==7&&g_fakeWrites==0);',
  'reset();g_revokeInTopology=true;check("ccd_topology_revoke_preserves_committed_lease",denied(req)&&g_ccdLease.generation==7&&g_ccdMasks.size()==1&&g_fakeWrites==0);',
  'reset();auto receipt=ccdHandler(req);check("ccd_current_ipc_commits_and_verifies",receipt.at("applied")==true&&g_ccdLease.generation==8&&g_fakeWrites==2&&!g_ccdNeedsFull.load());',
  'auto startup=req;startup["origin"]="startup-restore";startup["mode"]=2;',
  'check("ccd_manual_does_not_read_settings",settingsReads==0);',
  'auto staleMask=[&](const char* name,json request,json mask){reset();replacePrimary(savedCcd(2).dump());const int beforeReads=settingsReads;request["expectedTargetMask"]=mask;auto rejected=ccdHandler(request);check(name,!rejected.value("accepted",true)&&rejected.value("reason","")=="ccd_topology_changed"&&g_ccdLease.generation==7&&g_ccdLease.mode==1&&g_ccdMasks.size()==1&&g_fakeWrites==0&&g_inventoryReads==0&&settingsReads==beforeReads);};',
  'staleMask("ccd_manual_reject_changed_mask",req,"0xFF00");staleMask("ccd_restore_reject_changed_mask",startup,"0xFF");',
  'auto allGuard=req;allGuard["mode"]=0;staleMask("ccd_all_reject_partial_union",allGuard,"0xFF");staleMask("ccd_reject_numeric_mask",req,255);',
  'reset();allGuard["expectedTargetMask"]="0xFFFF";auto allOk=ccdHandler(allGuard);check("ccd_matches_full_union",allOk.at("targetMask")=="0xFFFF"&&allOk.at("accepted")==true);',
  'startup["expectedTargetMask"]="0xFF00";',
  'auto rejectChanged=[&](const char* name,std::string raw){reset();g_ccdLease={};replacePrimary(raw);auto stale=ccdHandler(startup);check(name,!stale.value("accepted",true)&&!g_ccdLease.active&&!g_ccdLease.generation&&g_ccdMode.load()==0&&g_ccdMasks.size()==1&&g_fakeWrites==0&&g_inventoryReads==0&&!g_ccdThread&&!holdingSettings);};',
  'rejectChanged("ccd_saved_all_supersedes_queued_restore_without_a_lease",savedCcd(0).dump());',
  'rejectChanged("ccd_saved_other_supersedes_queued_restore_without_a_lease",savedCcd(1).dump());',
  'auto missing=savedCcd(2);missing["cpu"].erase("ccdMode");rejectChanged("ccd_missing_saved_preference",missing.dump());',
  'auto future=savedCcd(2);future["schemaVersion"]=2;rejectChanged("ccd_future_primary_rejected",future.dump());',
  'auto unstamped=savedCcd(2);unstamped.erase("configurationBaseline");rejectChanged("ccd_unconfirmed_primary_rejected",unstamped.dump());',
  'auto badType=savedCcd(2);badType["cpu"]["ccdMode"]="2";rejectChanged("ccd_malformed_saved_preference",badType.dump());',
  'rejectChanged("ccd_unreadable_primary_no_backup_restore","{");',
  'replacePrimary(savedCcd(2).dump());reset();g_ccdLease={};revokeDuringRead=true;check("ccd_power_revoked_during_settings_check",denied(startup)&&!g_ccdLease.active&&g_fakeWrites==0&&!holdingSettings);revokeDuringRead=false;',
  'reset();g_ccdLease={};auto restored=ccdHandler(startup);check("ccd_first_startup_restores_saved_mode",restored.at("accepted")==true&&g_ccdLease.generation==1&&g_ccdLease.mode==2&&g_ccdMode.load()==2);',
  'check("ccd_settings_released_before_first_sweep",g_inventoryReads==1&&!scannedWhileLocked&&!holdingSettings);',
  'auto repeated=ccdHandler(startup);check("ccd_startup_cannot_reclaim_existing_lease",!repeated.value("accepted",true)&&g_ccdLease.generation==1&&g_ccdMode.load()==2);',
  'reset();g_ccdLease={};auto manual=ccdHandler(req);const auto manualWrites=g_fakeWrites;auto late=ccdHandler(startup);check("ccd_late_startup_preserves_new_manual_selection",manual.at("accepted")==true&&!late.value("accepted",true)&&g_ccdLease.generation==1&&g_ccdLease.mode==1&&g_ccdMode.load()==1&&g_fakeWrites==manualWrites);',
  'reset();auto all=req;all["mode"]=0;auto released=ccdHandler(all);const auto allWrites=g_fakeWrites;auto afterAll=ccdHandler(startup);check("ccd_late_startup_preserves_explicit_all",released.at("accepted")==true&&!afterAll.value("accepted",true)&&g_ccdLease.generation==8&&g_ccdLease.mode==0&&g_ccdMode.load()==0&&g_fakeWrites==allWrites);',
  'reset();g_revokeOnRead=true;check("ccd_committed_but_retired_ipc_has_no_success_receipt",denied(req)&&g_ccdLease.generation==8&&g_fakeWrites==0&&g_ccdNeedsFull.load());',
  'int ticks=0;bool stoppedWhileDenied=false;g_onSleep=[&]{if(++ticks==1){stoppedWhileDenied=g_inventoryReads==1&&g_fakeWrites==0;g_revokeOnRead=false;g_powerCurrent=true;++g_powerEpoch;}else g_ccdStop.store(true);};ccdWorker(nullptr);check("ccd_worker_resumes_only_committed_policy_in_a_fresh_scope",stoppedWhileDenied&&g_inventoryReads==2&&g_fakeWrites==2&&!g_ccdNeedsFull.load());',
  'GameCorePolicyAdmission gameAdmission;auto releaseGame=[&](const GameCorePolicyAdmission* gate){std::lock_guard<std::mutex> lock(g_gameCorePolicyMutex);return gameCoreRestoreLeaseOnHandleLocked((HANDLE)(ULONG_PTR)100,true,gate);};',
  'auto takeGame=[&](){reset();ccdHandler(req);g_fakeWait=WAIT_TIMEOUT;g_gameCorePolicyPid.store(100);g_gameCorePolicyLease={true,100,5,fakeProc(100)->affinity,true,{},true};fakeProc(100)->affinity=0x0003;ccdHandler(all);};',
  'takeGame();check("ccd_all_skips_active_game",fakeProc(100)->affinity==3&&fakeProc(200)->affinity==0xffff);',
  'check("ccd_all_release_does_not_restore_stale_domain",releaseGame(&gameAdmission)&&fakeProc(100)->affinity==0xffff&&g_ccdOriginal.at(100).lastWrittenMask==0xffff&&g_ccdOriginal.at(100).originalMask==0xff00);',
  'takeGame();g_failAffinity=true;check("ccd_handoff_failure_keeps_game_and_previous_mask",!releaseGame(&gameAdmission)&&g_gameCorePolicyPid.load()==100&&g_gameCorePolicyLease.affinityPending&&g_ccdOriginal.at(100).lastWrittenMask==0xff);',
  'g_failAffinity=false;auto second=req;second["mode"]=2;ccdHandler(second);check("ccd_handoff_retry_uses_newest_domain",fakeProc(100)->affinity==3&&releaseGame(&gameAdmission)&&fakeProc(100)->affinity==0xff00&&g_ccdOriginal.at(100).lastWrittenMask==0xff00&&g_gameCorePolicyPid.load()==0);',
  'auto partialRelease=[&](){takeGame();ccdHandler(second);g_failCpuSets=true;const bool restored=releaseGame(&gameAdmission);g_failCpuSets=false;const bool partial=!restored&&g_gameCorePolicyPid.load()==100&&g_gameCorePolicyLease.cpuSetsPending&&!g_gameCorePolicyLease.affinityPending&&fakeProc(100)->affinity==0xff00;ccdHandler(all);return partial&&fakeProc(100)->affinity==0xff00;};',
  'check("ccd_partial_release_keeps_game_while_cpu_sets_pending",partialRelease());',
  'check("ccd_partial_release_rechecks_latest_all",releaseGame(&gameAdmission)&&fakeProc(100)->affinity==0xffff&&g_ccdOriginal.at(100).lastWrittenMask==0xffff&&g_gameCorePolicyPid.load()==0);',
  'partialRelease();fakeProc(100)->affinity=0x0f00;const int beforeExternal=g_fakeWrites;check("ccd_partial_release_external_change_wins",releaseGame(&gameAdmission)&&fakeProc(100)->affinity==0x0f00&&g_fakeWrites==beforeExternal);',
  'partialRelease();g_failAffinity=true;check("ccd_partial_release_failed_retarget_keeps_owner",!releaseGame(&gameAdmission)&&g_gameCorePolicyPid.load()==100&&g_ccdOriginal.at(100).lastWrittenMask==0xff00);g_failAffinity=false;',
  'check("ccd_partial_release_retry_after_write_failure",releaseGame(&gameAdmission)&&fakeProc(100)->affinity==0xffff&&g_gameCorePolicyPid.load()==0);',
  'partialRelease();const int beforeReadFail=g_fakeWrites;g_failAffinityRead=true;check("ccd_partial_unreadable_keeps_owner",!releaseGame(&gameAdmission)&&g_gameCorePolicyPid.load()==100&&g_fakeWrites==beforeReadFail);g_failAffinityRead=false;',
  'g_revokeOnRead=true;check("ccd_partial_power_retired_after_read",!releaseGame(&gameAdmission)&&g_gameCorePolicyPid.load()==100&&g_fakeWrites==beforeReadFail);g_revokeOnRead=false;g_powerCurrent=true;',
  'check("ccd_partial_fresh_retry_after_read",releaseGame(&gameAdmission)&&fakeProc(100)->affinity==0xffff&&g_fakeWrites==beforeReadFail+1);',
  'partialRelease();ccdHandler(second);const int beforeSame=g_fakeWrites;check("ccd_partial_same_mask_no_repeat_write",releaseGame(&gameAdmission)&&g_fakeWrites==beforeSame&&g_gameCorePolicyPid.load()==0);',
  'partialRelease();const int beforeReuse=g_fakeWrites;fakeProc(100)->created=88;check("ccd_partial_pid_reuse_no_write",releaseGame(&gameAdmission)&&g_fakeWrites==beforeReuse);',
  'partialRelease();const int beforeExit=g_fakeWrites;check("ccd_partial_teardown_no_new_global_write",releaseGame(nullptr)&&g_fakeWrites==beforeExit&&g_gameCorePolicyPid.load()==0);',
  'takeGame();g_ccdOriginal.clear();check("ccd_release_no_owned_baseline",releaseGame(&gameAdmission)&&fakeProc(100)->affinity==0xff&&g_ccdOriginal.empty());',
  'takeGame();fakeProc(100)->created=9;const int writesBeforeReuse=g_fakeWrites;check("ccd_release_pid_reuse_zero_writes",releaseGame(&gameAdmission)&&fakeProc(100)->affinity==3&&g_fakeWrites==writesBeforeReuse);',
  'takeGame();g_gameCorePolicyLease.originalAffinity=0x0f00;check("ccd_release_preserves_external_baseline",releaseGame(&gameAdmission)&&fakeProc(100)->affinity==0x0f00);',
  'takeGame();g_ccdOriginal.at(100).created=4;check("ccd_release_rejects_old_ccd_pid",releaseGame(&gameAdmission)&&fakeProc(100)->affinity==0xff);',
  'takeGame();g_powerCurrent=false;check("ccd_release_revoked_keeps_owner",!releaseGame(&gameAdmission)&&fakeProc(100)->affinity==3&&g_gameCorePolicyPid.load()==100);',
  'check("ccd_teardown_restores_captured_mask_before_global_cleanup",releaseGame(nullptr)&&fakeProc(100)->affinity==0xff);',
  'reset();ticks=0;g_failedInventories=2;auto unavailable=ccdHandler(all);',
  'check("ccd_inventory_failure_pending_no_partial_writes",unavailable.at("applicationState")=="pending"&&unavailable.at("reason")=="process_inventory_unavailable"&&g_fakeWrites==0&&g_ccdNeedsFull.load());',
  'bool retained=false;g_onSleep=[&]{if(++ticks==1)retained=g_ccdNeedsFull.load()&&g_inventoryReads==2&&g_fakeWrites==0;if(ticks==3)g_ccdStop.store(true);};ccdWorker(nullptr);',
  'check("ccd_all_inventory_recovers_then_idle",retained&&g_inventoryReads==3&&g_fakeWrites==2&&fakeProc(100)->affinity==0xffff&&fakeProc(200)->affinity==0xffff&&!g_ccdNeedsFull.load());',
  'reset();g_fakeProcs.clear();auto empty=ccdHandler(all);check("ccd_complete_empty_inventory_does_not_spin",empty.at("reason")=="no_current_process_targets"&&!g_ccdNeedsFull.load()&&g_fakeWrites==0);',
  'reset();g_failedInventories=1;ccdHandler(all);auto newer=ccdHandler(req);check("ccd_new_domain_supersedes_delayed_all",newer.at("applied")==true&&!g_ccdNeedsFull.load()&&g_ccdMode.load()==1&&g_fakeWrites==2&&fakeProc(100)->affinity==0xff);',
  'reset();ticks=0;g_ccdNeedsFull.store(true);g_revokeOnRead=true;g_onSleep=[&]{if(++ticks==1){g_revokeOnRead=false;g_powerCurrent=true;++g_powerEpoch;}else g_ccdStop.store(true);};ccdWorker(nullptr);check("ccd_mode_zero_interrupted_sweep_retries_without_losing_seen_targets",g_inventoryReads==2&&g_fakeWrites==2&&!g_ccdNeedsFull.load());',
  'reset();g_ccdLease.active=false;g_ccdNeedsFull.store(true);g_onSleep=[] {g_ccdStop.store(true);};ccdWorker(nullptr);check("ccd_worker_cannot_create_a_lease_after_ready",g_inventoryReads==0&&g_fakeWrites==0&&!g_ccdNeedsFull.load());',
  'reset();g_ccdThread=nullptr;g_ccdRunning.store(false);g_ccdOriginal[100]={100,5,0xff00,0x00ff};ccdShutdown();check("no_worker_quiet_restore",g_fakeRestore==1&&g_fakeWarn==0&&g_ccdThread==nullptr);',
  'reset();g_fakeCreateFail=true;bool started=ccdStartWorker();check("create_thread_fail_reported",!started&&!g_ccdRunning.load()&&g_ccdThread==nullptr);g_ccdOriginal[100]={100,5,0xff00,0x00ff};g_fakeRestore=0;ccdShutdown();check("sync_record_restore_after_create_fail",g_fakeRestore==1);',
  'reset();g_ccdThread=(HANDLE)(ULONG_PTR)1;g_ccdRunning.store(true);g_fakeWait=WAIT_TIMEOUT;g_ccdOriginal[100]={100,5,0xff00,0x00ff};ccdShutdown();check("timeout_keeps_handle_and_skips_restore",g_ccdThread==(HANDLE)(ULONG_PTR)1&&g_fakeRestore==0&&g_fakeWarn>=1);g_fakeWait=WAIT_OBJECT_0;ccdShutdown();check("later_confirmation_restores",g_ccdThread==nullptr&&g_fakeRestore==1);',
  'std::cout<<"failed="<<failed<<"\\n";return failed==0?0:1;}',
 ].join('\n');
 const {workDir,obj,runLog,build}=compileCcd('lifecycle',body);
 if(!fs.existsSync(runLog))throw new Error('native lifecycle fixture did not run: missing owned run log '+runLog);
 const output=fs.readFileSync(runLog,'utf8');const lines=output.split(/\r?\n/).filter(Boolean);assert(lines.includes('failed=0'),output);
 const names=lines.filter(line=>line.endsWith('=PASS')).map(line=>line.slice(0,-5));
 return {status:'PASS',checks:names.length,names,compiled:true,hardwareCalls:0,ownedWorkDir:workDir,ownedObject:obj,ownedRunLog:runLog,build};
}
function evaluate(file,imports,extra={}){const module={exports:{}};vm.runInNewContext(transformSync(read(file),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,console,AbortController,...extra,require:name=>{assert(name in imports,'unexpected import '+name);return imports[name];}});return module.exports;}
// Compile the actual card once in this original case, then execute its setup and
// render with real Vue refs/computeds/VNodes. Lifecycle/DOM/bridge ports are inert.
// Slider is an import stub: this does not claim its input or viewport acceptance.
let uvCardCompiled=null,uiReceiptConsumer=null;
function undervoltCardConsumer(bridge,createTrial){
 const vue=require('vue'),sfc=require('vue/compiler-sfc');
 const filename=path.join(root,'src/components/UndervoltCard.vue');
 if(!uvCardCompiled){
  const parsed=sfc.parse(read('src/components/UndervoltCard.vue'),{filename});assert.deepEqual(parsed.errors,[]);
  const script=sfc.compileScript(parsed.descriptor,{id:'uv-receipt-consumer'});
  const template=sfc.compileTemplate({source:parsed.descriptor.template.content,filename,id:'uv-receipt-consumer',compilerOptions:{bindingMetadata:script.bindings}});assert.deepEqual(template.errors,[]);
  uvCardCompiled={script:transformSync(script.content,{loader:'ts',format:'cjs'}).code,template:transformSync(template.code,{loader:'js',format:'cjs'}).code};
 }
 const hooks={},listeners=new Map();
 const document={activeElement:{},querySelector:()=>null};
 const port={...vue,onMounted:fn=>hooks.mounted=fn,onActivated:fn=>hooks.activated=fn,onDeactivated:fn=>hooks.deactivated=fn,onBeforeUnmount:fn=>hooks.beforeUnmount=fn};
 const imports={'vue':port,'./Slider.vue':{__esModule:true,default:{name:'InertSlider'}},'@/bridge/cpuctl':bridge};
 if(createTrial){
  imports['@/bridge/keyFeedback']={captureKeyFeedbackAction:()=>null};
  imports['@/bridge/undervoltRuntime']=createTrial({...port,inject:()=>null});
 }
 class InertKeyboardEvent{constructor(key){this.key=key;this.defaultPrevented=false;}preventDefault(){this.defaultPrevented=true;}}
 const globals={document,KeyboardEvent:InertKeyboardEvent,CustomEvent:class{constructor(type,options){this.type=type;this.options=options;}},window:{addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name);}}};
 const load=code=>{const module={exports:{}};vm.runInNewContext(code,{...globals,module,exports:module.exports,console,require:name=>{assert(name in imports,'unexpected card import '+name);return imports[name];}});return module.exports;};
 const component=load(uvCardCompiled.script).default;
 const state=component.setup({}, {expose(){}}),render=load(uvCardCompiled.template).render,proxy=vue.proxyRefs(state);
 const vnode=()=>render({},[],{},proxy,{},{});
 function walk(node,visit){if(Array.isArray(node)){for(const n of node)walk(n,visit);}else if(node&&typeof node==='object'&&node.type!==vue.Comment){visit(node);walk(node.children,visit);}}
 const text=()=>{const parts=[];function readText(n){if(typeof n==='string'||typeof n==='number')parts.push(String(n));else if(Array.isArray(n))n.forEach(readText);else if(n&&typeof n==='object'&&n.type!==vue.Comment)readText(n.children);}readText(vnode());return parts.join(' ');};
 const buttons=()=>{const rows=[];walk(vnode(),node=>{if(node.type==='button')rows.push(node);});return rows;};
 const dependencies=new Set();
 const dependency=file=>{if(dependencies.has(file))return;dependencies.add(file);for(const child of require.cache[file]?.children??[])dependency(child.filename);};
 dependency(require.resolve('vue'));dependency(require.resolve('vue/compiler-sfc'));
 uiReceiptConsumer={source:'src/components/UndervoltCard.vue',actualSetupAndCompiledTemplate:true,realVueReactivity:true,slider:'IMPORT_STUB_NO_SOURCE_READ',realDomViewportAndGamepadAcceptance:'NOT_RUN',runtimeDependencies:[...new Set([...(uiReceiptConsumer?.runtimeDependencies??[]),require.resolve('vue'),require.resolve('vue/compiler-sfc'),...dependencies])].sort()};
 return {state,hooks,listeners,text,buttons,back:()=>{const event=new InertKeyboardEvent('Escape');listeners.get('keydown')?.(event);return event;}};
}
const policy=evaluate('src/bridge/legacyCpuFeaturePolicy.ts',{});
await check('retired CCD/UV policy is a fixed inactive flag',()=>assert.equal(policy.LEGACY_CCD_UNDERVOLT_ACTIVE,false));
const manualPolicy=evaluate('src/bridge/cpuCapabilityPolicy.generated.ts',{});
await check('manual CCD and CPU offset enabled while legacy startup stays inactive',()=>{assert.equal(manualPolicy.CCD_MANUAL_CONTROL_ACTIVE,true);assert.equal(manualPolicy.CPU_VOLTAGE_OFFSET_ACTIVE,true);assert.equal(policy.LEGACY_CCD_UNDERVOLT_ACTIVE,false);});
const calls={native:[],shell:[],read:[],write:[]};
const raw={autostart:{ccd:{enabled:true,mode:2},uv:{enabled:true,preset:'risk',vendor:'intel'}}};
const rawBefore=JSON.stringify(raw);
const bridge=evaluate('src/bridge/cpuctl.ts',{
 './powerLifecycleState':{captureSharedPowerPublicationPermit:()=>null},
 './cpuCapabilityPolicy.generated':{CCD_MANUAL_CONTROL_ACTIVE:false,CPU_VOLTAGE_OFFSET_ACTIVE:false},
 './ipc':{invoke:async(...args)=>{calls.native.push(args);return {l3Domains:2,physicalCores:16,logical:32,ccdMasks:['ffff','ffff0000']};}},
 './api':{shell:{run:async(...args)=>{calls.shell.push(args);return {exitCode:0,stdout:'{"supported":true,"vendor":"intel","current":-75}',stderr:''};}}},
});
const settings={readSettingsSection:async key=>{calls.read.push(key);return raw;},saveSettingsSection:async(...args)=>{calls.write.push(args);}};
const autostart=evaluate('src/bridge/autostart.ts',{'./legacyCpuFeaturePolicy':policy,'./cpuctl':bridge,'./settingsRepository':settings,'./powerLifecycleState':{}});
await check('inactive CCD probe makes no topology query',async()=>{assert.equal((await bridge.probeCcd()).supported,false);assert.equal(calls.native.length,0);});
await check('inactive undervolt probe starts no external helper',async()=>{assert.equal((await bridge.probeUndervolt()).reason,'feature_inactive');assert.equal(calls.shell.length,0);});
for(const mode of [0,1,2,-1,NaN])await check('CCD command stays inactive for mode '+mode,async()=>{assert.equal((await bridge.setCcdMode(mode)).ok,false);assert.equal(calls.native.length,0);});
for(const value of [0,-8,-25,-75])await check('undervolt command stays inactive for value '+value,async()=>{assert.equal((await bridge.setUndervolt(value)).ok,false);assert.equal(calls.shell.length,0);});
await check('historic enabled preferences cannot activate either feature',async()=>{const cfg=await autostart.readCpuAutostart();assert.equal(cfg.ccd.enabled,false);assert.equal(cfg.uv.enabled,false);await autostart.applyCpuAutostart();await autostart.applyCpuAutostart();assert.equal(calls.read.length,0);assert.equal(calls.native.length+calls.shell.length,0);});
await check('retired autostart saves do not alter stored preferences',async()=>{await autostart.writeCcdAutostart(true,2);await autostart.writeUvAutostart(true,'risk','intel');assert.equal(calls.write.length,0);assert.equal(JSON.stringify(raw),rawBefore);});
await check('pure legacy preset conversion remains available',()=>{assert.equal(bridge.uvPresetValue('intel','risk'),-75);assert.equal(bridge.uvPresetValue('amd','safe'),-8);assert.equal(bridge.uvPresetValue('amd','unknown'),0);});
// Test-only active import verifies retained implementation without enabling the production flag.
const activePolicy={LEGACY_CCD_UNDERVOLT_ACTIVE:true};
const ccdTopology=(l3Domains,physicalCores,logical,ccdMasks,domains)=>({available:true,supported:true,coreArchitectureDetected:true,heterogeneous:false,performanceSupported:true,multiCcdConfirmed:true,reason:'',logical,physicalCores,l3Domains,ccdMasks,domains,operation:'process_affinity',effectScope:'global_process_affinity_by_l3_domain',mechanism:'SetProcessAffinityMask',physicalCcdPowerOff:false,topologySource:'windows_relation_cache_l3',lease:{owner:'native.ccd',generation:0,mode:0,active:false}});
const ccdReceipt=(overrides={})=>({ok:true,requestId:'ccd-1-123',generation:1,mode:2,operation:'process_affinity',effectScope:'global_process_affinity_by_l3_domain',mechanism:'SetProcessAffinityMask',physicalCcdPowerOff:false,targetMask:'0xffff0000',accepted:true,applicationState:'applied',applied:true,observed:null,verification:'per_process_affinity_readback',affected:{attempted:4,verified:4,openFailed:0,setFailed:0,verifyFailed:0},backgroundRefresh:true,lease:{owner:'native.ccd',generation:1,mode:2,active:true},...overrides});
let topology=ccdTopology(2,16,32,['ffff','ffff0000'],[{index:1,mask:'ffff',logical:16},{index:2,mask:'ffff0000',logical:16}]);
let ccdReply=ccdReceipt();
const intelProbe=(overrides={})=>({supported:true,available:true,vendor:'intel',current:-75,readback:true,current_semantics:'oc_mailbox_per_plane_offset',family:'retained-intel',operation:'static_offset',unit:'mv',offset:{min:-150,max:0,step:1,signed:true},scope:{kind:'intel_fivr_plane',planes:['core','cache']},encoding:'msr_0x150_offset_bits_31_21_signed11_scale1.024',command:'set_vf_direct',readbackCapability:true,identity:{vendor:'intel',family:'retained-intel',cpuid:{family:6,model:186}},planes:{core:-75,cache:-45},...overrides});
const amdProbe=(overrides={})=>({supported:true,available:true,vendor:'amd',current:0,readback:false,current_semantics:'not_readable',family:'StrixHalo',operation:'static_offset',unit:'co_step',offset:{min:-60,max:60,step:1,signed:true},scope:{kind:'amd_all_core',planes:[]},encoding:'u20',command:'set-coall-mp1-0x4C',readbackCapability:false,identity:{vendor:'amd',family:'StrixHalo',familyTag:'apu_ft6_new',cpuid:{family:26,model:112}},planes:{},...overrides});
let probeReply=intelProbe();
let uvExitCode=0,uvStderr='',uvEchoRequest=true;
let uvSetReply={vendor:'intel',ok:true,accepted:true,operation:'static_offset',unit:'mv',requested:{value:-75,scope:'intel_fivr_plane',planes:['core','cache']},applicationState:'unknown',applied:null,readback:false,observed:null,reason:'uxtu_direct_write',verification:'no_readback'};
let runtimeRoot='G:\\YMCC-Test\\PowerControl';
const shellReply=(program,args)=>{calls.shell.push([program,args]);if(args[0]==='uv'&&args[1]==='probe')return {exitCode:0,stdout:JSON.stringify(probeReply),stderr:''};if(args[0]==='uv'&&args[1]==='set')return {exitCode:uvExitCode,stdout:JSON.stringify(uvEchoRequest?{...uvSetReply,requested:{...uvSetReply.requested,value:Number(args[2])}}:uvSetReply),stderr:uvStderr};return {exitCode:0,stdout:'{}',stderr:''};};
let ccdReadAdmitted=true,ccdReadCurrent=true;
const ccdReadWire={powerScope:[1,0,0],powerPublicationRevision:9};
const retainedBridge=evaluate('src/bridge/cpuctl.ts',{'./powerLifecycleState':{captureSharedPowerPublicationPermit:()=>ccdReadAdmitted?{wire:ccdReadWire,current:()=>ccdReadCurrent}:null},'./cpuCapabilityPolicy.generated':{CCD_MANUAL_CONTROL_ACTIVE:true,CPU_VOLTAGE_OFFSET_ACTIVE:true},'./ipc':{invoke:async(...args)=>{calls.native.push(args);if(args[0]==='app.powerControlDir')return runtimeRoot;if(args[0]==='cpu.setCcdMode')return ccdReply;return topology;}},'./api':{shell:{run:async(program,args,timeout,cwd,admission)=>{if(args[1]==='set')assert.deepEqual(normalize(admission),{expectedPowerGeneration:1,expectedPowerSuspendSerial:0,expectedPowerNotificationSequence:0,expectedPowerPublicationRevision:9});return shellReply(program,args);}}}});
const uvPermit={wire:ccdReadWire,current:()=>ccdReadCurrent};
const retained={...retainedBridge,setUndervolt:(value,expected,scope=ccdReadWire.powerScope,permit=uvPermit)=>
 retainedBridge.setUndervolt(value,expected,scope,permit)};
await check('UV helper cannot start after the captured power publication retires',async()=>{
 const count=calls.shell.length;
 try{
  const pending=retained.setUndervolt(-10);
  ccdReadCurrent=false;
  const result=await pending;
  assert.equal(result.accepted,false);
  assert.equal(calls.shell.length,count);
 }finally{ccdReadCurrent=true;}
});
await check('CCD probe carries the original publication and rejects a retired reply',async()=>{
 const before=calls.native.length;
 try{
  ccdReadAdmitted=false;assert.equal((await retained.probeCcd()).reason,'power-transition');assert.equal(calls.native.length,before);
  ccdReadAdmitted=true;
  const controller=new AbortController();
  const pending=retained.probeCcd(controller.signal);ccdReadCurrent=false;
  assert.equal((await pending).reason,'power-transition');
  assert.deepEqual(normalize(calls.native.at(-1).slice(0,2)),['cpu.topology',ccdReadWire]);
  assert.equal(calls.native.at(-1)[2].signal,controller.signal);
 }finally{ccdReadAdmitted=ccdReadCurrent=true;}
});
await check('future gated CCD implementation retains validation and wire command',async()=>{assert.equal((await retained.probeCcd()).supported,true);const n=calls.native.length;assert.equal((await retained.setCcdMode(-1)).ok,false);assert.equal(calls.native.length,n);assert.equal((await retained.setCcdMode(2)).ok,true);assert.deepEqual(normalize(calls.native.at(-1)),['cpu.setCcdMode',{mode:2,...ccdReadWire}]);});
await check('future gated UV implementation retains probe and set receipt arguments',async()=>{for(const value of [1,20,60]){const shellCount=calls.shell.length,nativeCount=calls.native.length;const r=await retained.setUndervolt(value);assert.equal(r.ok,false);assert.equal(r.accepted,false);assert.match(r.msg,/仅允许降压/);assert.equal(calls.shell.length,shellCount,'positive offsets cannot start a helper');assert.equal(calls.native.length,nativeCount,'positive offsets cannot dispatch native IPC');}assert.equal((await retained.probeUndervolt()).supported,true);assert.equal((await retained.setUndervolt(-75)).ok,true);assert.deepEqual(normalize(calls.shell.at(-1)[1]),['uv','set','-75','--receipt']);});
await check('CCD write cannot dispatch or acknowledge after its power publication retires',async()=>{
 const before=calls.native.length;
 try{
  ccdReadAdmitted=false;assert.equal((await retained.setCcdMode(2)).ok,false);assert.equal(calls.native.length,before);
  ccdReadAdmitted=true;ccdReadCurrent=false;
  assert.equal((await retained.setCcdMode(2)).ok,false);assert.equal(calls.native.length,before);
  ccdReadCurrent=true;const pending=retained.setCcdMode(2);ccdReadCurrent=false;
  assert.equal((await pending).ok,false);assert.deepEqual(normalize(calls.native.at(-1)),['cpu.setCcdMode',{mode:2,...ccdReadWire}]);
 }finally{ccdReadAdmitted=ccdReadCurrent=true;}
});
await check('CCD quick action waiting behind the panel probe cannot borrow a later Ready',async()=>{
 let finishProbe;
 const admitted={wire:ccdReadWire,current:()=>ccdReadCurrent};
 const ui=evaluate('src/bridge/ccdRuntime.ts',{
  'vue':require('vue'),'@/robust/frontendDiagnostics':{reportFrontendTrace(){}},
  './powerLifecycleState':{captureSharedPowerPublicationPermit:()=>admitted},
  './settingsRepository':{getSettingsGeneration:()=>1},
  './cpuctl':{probeCcd:()=>new Promise(resolve=>{finishProbe=resolve;}),setCcdMode(){assert.fail('old selection dispatched after losing its scope');}}
 });
 const probe=ui.refreshCcdRuntime();
 const pending=ui.selectCcdMode(1);
 ccdReadCurrent=false;
 try{
  finishProbe({supported:true,available:true,performanceSupported:true,domains:[{index:1,logical:8}]});
  await probe;assert.equal(await pending,false);
 }finally{ccdReadCurrent=true;}
});
await check('CCD accepted pending receipt is not promoted to applied',async()=>{
 const empty={applicationState:'pending',applied:false,reason:'no_current_process_targets'};
 ccdReply=ccdReceipt(empty);
 assert.equal((await retained.setCcdMode(2)).ok,false,'empty sweep cannot report four verified targets');
 ccdReply=ccdReceipt({...empty,affected:{...ccdReply.affected,attempted:0,verified:0}});
 const r=await retained.setCcdMode(2);
 assert.equal(r.ok,true);assert.equal(r.receipt.applicationState,'pending');
 assert.equal(r.receipt.applied,false);assert.equal(r.receipt.observed,null);
 ccdReply=ccdReceipt();
});
await check('CCD receipt rejects physical power-off, missing identity, invalid state and not-accepted claims',async()=>{for(const reply of [ccdReceipt({physicalCcdPowerOff:true}),ccdReceipt({requestId:''}),ccdReceipt({operation:'firmware_power_off'}),ccdReceipt({applicationState:'inline',applied:false}),ccdReceipt({accepted:false}),ccdReceipt({generation:0})]){ccdReply=reply;assert.equal((await retained.setCcdMode(2)).ok,false,JSON.stringify(reply));}ccdReply=ccdReceipt();});
await check('CCD runtime native refusal cannot be promoted by otherwise valid library-domain masks',async()=>{
 const saved=topology;const valid=ccdTopology(2,16,32,['ffff','ffff0000'],[{index:1,mask:'ffff',logical:16},{index:2,mask:'ffff0000',logical:16}]);
 try{for(const override of [{supported:false},{available:false},{singleGroupRepresentable:false},{supported:'true'},{available:undefined}]){topology={...valid,...override,reason:'native-unrepresentable'};const p=await retained.probeCcd();assert.equal(p.supported,false);assert.equal(p.available,false);assert.equal(p.reason,'native-unrepresentable');}topology={...valid,singleGroupRepresentable:true};assert.equal((await retained.probeCcd()).supported,true);}finally{topology=saved;}
});
await check('CCD native refusal preserves observed diagnostics without granting control',async()=>{
 const saved=topology;
 try {
  topology={...ccdTopology(1,8,16,['0xFFFF'],[{index:1,mask:'0xFFFF',logical:16}]),
    supported:false,available:false,performanceSupported:false,multiCcdConfirmed:false,
    reason:'fewer_than_two_domains',performanceReason:'single_active_ccd',readerRevision:'ccd-independent-hardware-20261111-r3'};
  const p=await retained.probeCcd();
  assert.equal(p.supported,false);assert.equal(p.available,false);assert.equal(p.performanceSupported,false);
  assert.equal(p.readerRevision,topology.readerRevision);assert.equal(p.performanceReason,'single_active_ccd');
  assert.equal(p.l3Domains,1);assert.equal(p.logical,16);assert.equal(p.physicalCores,8);
  assert.deepEqual(normalize(p.ccdMasks),['0xFFFF']);assert.equal(p.lease,null);assert.equal(p.operation,'');
  topology={...topology,logical:Infinity,ccdMasks:['x'.repeat(1000),1,'0xFFFF'],readerRevision:'r'.repeat(1000)};
  const bounded=await retained.probeCcd();assert.equal(bounded.logical,0);assert.equal(bounded.readerRevision.length,160);
  assert.deepEqual(normalize(bounded.ccdMasks),['0xFFFF']);
 } finally {topology=saved;}
});
await check('CCD requires confirmed uniform architecture and unique matching domain metadata',async()=>{
 const valid=topology;try{
  for(const override of [{coreArchitectureDetected:false},{coreArchitectureDetected:undefined},{heterogeneous:true},{heterogeneous:undefined},{multiCcdConfirmed:false},{multiCcdConfirmed:undefined},{performanceSupported:false}]){topology={...valid,...override};const p=await retained.probeCcd();assert.equal(p.supported,true,'Settings keeps original L3 capability');assert.equal(p.performanceSupported,false);}
  for(const domains of [[valid.domains[0],valid.domains[0]],[{...valid.domains[0],logical:15},valid.domains[1]]]){topology={...valid,domains};assert.equal((await retained.probeCcd()).supported,false);}
 }finally{topology=valid;}
});
await check('dormant core capability accepts three Windows L3 domains without half splitting',async()=>{topology=ccdTopology(3,12,24,['ff','ff00','ff0000'],[{index:1,mask:'ff',logical:8},{index:2,mask:'ff00',logical:8},{index:3,mask:'ff0000',logical:8}]);const p=await retained.probeCcd();assert.equal(p.supported,true);assert.equal(p.l3Domains,3);assert.deepEqual(normalize(p.ccdMasks),topology.ccdMasks);});
await check('dormant core capability preserves exact 64-bit masks',async()=>{topology=ccdTopology(2,32,64,['ffffffff','ffffffff00000000'],[{index:1,mask:'ffffffff',logical:32},{index:2,mask:'ffffffff00000000',logical:32}]);const p=await retained.probeCcd();assert.equal(p.supported,true);assert.deepEqual(normalize(p.ccdMasks),topology.ccdMasks);});
await check('dormant core capability rejects incomplete zero overlapping or wider-than-64 masks',async()=>{for(const ccdMasks of [['ffff'],['0','ffff'],['ffff','ffff'],['10000000000000000','ffff'],['bad-mask','ffff']]){topology=ccdTopology(2,16,32,ccdMasks,ccdMasks.map((mask,index)=>({index:index+1,mask,logical:16})));assert.equal((await retained.probeCcd()).supported,false,JSON.stringify(ccdMasks));}});
await check('dormant core setter requires matching applied native receipt',async()=>{for(const reply of [{applied:false,mode:2},{ok:false,error:'native rejected'},{ok:false,applied:true,mode:2},{applied:true,mode:1},null]){ccdReply=reply;assert.equal((await retained.setCcdMode(2)).ok,false);}ccdReply=ccdReceipt();});
await check('dormant UV follows native runtime root rather than fixed installation path',async()=>{await retained.probeUndervolt();assert.equal(calls.shell.at(-1)[0],runtimeRoot+'\\pawnio\\YeManTdpCtl.exe');await retained.setUndervolt(-25);assert.equal(calls.shell.at(-1)[0],runtimeRoot+'\\pawnio\\YeManTdpCtl.exe');});
await check('dormant Intel capability preserves family and verified per-plane offsets',async()=>{const p=await retained.probeUndervolt();assert.equal(p.family,'retained-intel');assert.equal(p.readback,true);assert.equal(p.currentVerified,-75);assert.equal(p.currentSemantics,'oc_mailbox_per_plane_offset');assert.deepEqual(normalize(p.planes),{core:-75,cache:-45});});
await check('dormant AMD capability never presents unreadable current as verified zero',async()=>{probeReply=amdProbe({planes:{core:0}});const p=await retained.probeUndervolt();assert.equal(p.supported,true);assert.equal(p.family,'StrixHalo');assert.equal(p.currentVerified,null);assert.equal(p.readback,false);assert.equal(p.currentSemantics,'not_readable');assert.deepEqual(normalize(p.planes),{});});
await check('dormant voltage capability distinguishes AMD co_step from Intel mV',async()=>{probeReply=intelProbe();let p=await retained.probeUndervolt();assert.equal(p.unit,'mv');assert.equal(p.currentVerified,-75);assert.deepEqual(normalize(p.offset),{min:-150,max:0,step:1,signed:true});assert.equal(p.scope.kind,'intel_fivr_plane');probeReply=amdProbe();p=await retained.probeUndervolt();assert.equal(p.unit,'co_step');assert.equal(p.currentVerified,null);assert.deepEqual(normalize(p.offset),{min:-60,max:0,step:1,signed:true});assert.equal(p.scope.kind,'amd_all_core');probeReply=intelProbe({unit:'co_step'});p=await retained.probeUndervolt();assert.equal(p.supported,false);assert.equal(p.currentVerified,null);probeReply=intelProbe({scope:{kind:'amd_all_core',planes:[]}});p=await retained.probeUndervolt();assert.equal(p.supported,false);probeReply=intelProbe();});
await check('dormant UV capability rejects truthy support unknown vendor and nonfinite fake readbacks',async()=>{for(const reply of [intelProbe({supported:'true'}),intelProbe({vendor:'unknown'}),intelProbe({current:null}),intelProbe({current:'0'})]){probeReply=reply;const p=await retained.probeUndervolt();assert.equal(p.currentVerified,null);if(reply.supported!==true||reply.vendor==='unknown')assert.equal(p.supported,false);}probeReply=intelProbe();});
await check('dormant UV set receipt keeps accepted separate from applied',async()=>{const good=await retained.setUndervolt(-75);assert.equal(good.ok,true);assert.equal(good.accepted,true);assert.equal(good.applicationState,'unknown');assert.equal(good.applied,null);assert.equal(good.receipt.readback,false);for(const reply of [{...uvSetReply,applied:true},{...uvSetReply,applicationState:'applied'},{...uvSetReply,accepted:false},{...uvSetReply,unit:'co_step'},{...uvSetReply,readback:true}]){uvSetReply=reply;assert.equal((await retained.setUndervolt(-75)).ok,false,JSON.stringify(reply));}uvSetReply={vendor:'intel',ok:true,accepted:true,operation:'static_offset',unit:'mv',requested:{value:-75,scope:'intel_fivr_plane',planes:['core','cache']},applicationState:'unknown',applied:null,readback:false,observed:null,reason:'uxtu_direct_write',verification:'no_readback'};});
await check('CPU voltage consumer rejects GPU and SA capabilities and receipts',async()=>{for(const plane of ['igpu','sa']){probeReply=intelProbe({scope:{kind:'intel_fivr_plane',planes:[plane]}});assert.equal((await retained.probeUndervolt()).supported,false);const saved=uvSetReply;uvSetReply={...saved,requested:{...saved.requested,planes:[plane]}};assert.equal((await retained.setUndervolt(-75)).ok,false);uvSetReply=saved;}probeReply=intelProbe();});
await check('dormant UV setter rejects noninteger nonfinite requests before native or helper IO',async()=>{for(const value of [NaN,Infinity,-Infinity,0.5]){const n=calls.native.length+sCalls();assert.equal((await retained.setUndervolt(value)).ok,false);assert.equal(calls.native.length+sCalls(),n);}function sCalls(){return calls.shell.length;}});
await check('legacy ROG rc6 is explained without claiming BIOS lock or an applied offset',async()=>{
 const saved=uvSetReply;uvExitCode=6;uvSetReply={...saved,vendor:'amd',unit:'co_step',ok:false,accepted:false,applicationState:'failed',requested:{value:-10,scope:'amd_all_core',planes:[]},reason:'smu_write_failed_rc_6'};
 try{const n=calls.shell.length;const r=await retained.setUndervolt(-10);assert.equal(r.ok,false);assert.equal(r.accepted,false);assert.equal(r.applied,null);assert.match(r.msg,/助手.*6/);assert.match(r.msg,/未.*(?:确认|提供|细分)|无法.*(?:区分|判断)/);assert(!/BIOS.*(?:已锁定|已禁止)/.test(r.msg));assert.equal(calls.shell.length,n+1,'failure never retries the write');}finally{uvSetReply=saved;uvExitCode=0;}
});
await check('each explicit CPU voltage attempt records one bounded terminal observation through exported app log',async()=>{
 const n=calls.native.length;await retained.setUndervolt(-25);const logs=calls.native.slice(n).filter(row=>row[0]==='log.write');assert.equal(logs.length,1);assert.match(logs[0][1].message,/^\[cpu\.voltage-offset\] /);const row=JSON.parse(logs[0][1].message.slice('[cpu.voltage-offset] '.length));assert.equal(row.requested,-25);assert.equal(row.accepted,true);assert.equal(row.applied,null);assert.equal(row.applicationState,'unknown');assert.equal(row.readback,false);assert.equal(row.unit,'mv');assert(!row.stdout&&!row.stderr,'raw output is not copied into app log');
});
await check('AMD UV distinguishes firmware response from local timeout even with the same historical status marker',async()=>{
 const saved=uvSetReply;uvExitCode=6;
 try{for(const [origin,stage,status,state,pattern] of [
  ['firmware_response','response',0xFC,'failed',/固件响应 0xFC/],
  ['firmware_response','response',0xFD,'failed',/固件响应 0xFD/],
  ['ready_wait','mailbox_ready',null,'failed',/未发送.*通道空闲超时/],
  ['response_wait','mailbox_response',null,'unknown',/已发送.*是否已应用未知/],
  ['transport','response_read',null,'unknown',/读取命令响应.*未确认应用/],
  ['gate','acquire',null,'failed',/未发送.*写入锁/],
  ['driver','open',null,'failed',/PawnIO/],
  ['module','load',null,'failed',/RyzenSMU/],
 ]){uvExitCode=origin==='driver'?3:origin==='module'?4:6;const failure={origin,stage,helperExitCode:uvExitCode,mailboxStatus:status};uvSetReply={...saved,vendor:'amd',unit:'co_step',ok:false,accepted:false,applicationState:state,requested:{value:-10,scope:'amd_all_core',planes:[]},reason:'amd_uv_'+origin+'_'+stage,failure};const n=calls.shell.length;const r=await retained.setUndervolt(-10);assert.equal(r.ok,false);assert.equal(r.accepted,false);assert.equal(r.applied,null);assert.equal(r.applicationState,state);assert.match(r.msg,pattern);assert.deepEqual(normalize(r.failure),failure);assert.equal(calls.shell.length,n+1);const log=calls.native.filter(row=>row[0]==='log.write').at(-1);const detail=JSON.parse(log[1].message.slice('[cpu.voltage-offset] '.length));assert.deepEqual(detail.failure,failure);assert.equal(detail.unit,'co_step');assert.equal(detail.readback,false);}}
 finally{uvSetReply=saved;uvExitCode=0;}
});
await check('AMD UV unverified failure never poisons the next explicit successful request',async()=>{
 const saved=uvSetReply;uvExitCode=6;uvSetReply={...saved,vendor:'amd',unit:'co_step',ok:false,accepted:false,applicationState:'unknown',requested:{value:-10,scope:'amd_all_core',planes:[]},reason:'amd_uv_response_wait_mailbox_response',failure:{origin:'response_wait',stage:'mailbox_response',helperExitCode:6,mailboxStatus:null}};
 try{const n=calls.shell.length;assert.equal((await retained.setUndervolt(-10)).accepted,false);uvExitCode=0;uvSetReply={...uvSetReply,ok:true,accepted:true,reason:'smu_command_accepted_no_readback',failure:null};const r=await retained.setUndervolt(-10);assert.equal(r.ok,true);assert.equal(r.accepted,true);assert.equal(r.applied,null);assert.equal(r.applicationState,'unknown');assert.equal(r.receipt.readback,false);assert.equal(calls.shell.length,n+2);}finally{uvSetReply=saved;uvExitCode=0;}
});
await check('CPU voltage receipt and ordinary log retain actual library alternate route without declaring applied',async()=>{
 const saved=uvSetReply;const attempts=[{transport:'mp1',command:0x4C,origin:'firmware_response',mailboxStatus:0xFE,accepted:false},{transport:'rsmu',command:0x5D,origin:'firmware_response',mailboxStatus:1,accepted:true}];const route={transport:'rsmu',command:0x5D};
 uvSetReply={...saved,vendor:'amd',unit:'co_step',requested:{value:-10,scope:'amd_all_core',planes:[]},reason:'smu_command_accepted_no_readback',attempts,route};
 try{const n=calls.shell.length;const result=await retained.setUndervolt(-10);assert.equal(calls.shell.length,n+1,'one helper owns candidate selection');assert.equal(result.accepted,true);assert.equal(result.applied,null);assert.equal(result.applicationState,'unknown');assert.deepEqual(normalize(result.receipt.attempts),attempts);assert.deepEqual(normalize(result.receipt.route),route);const log=calls.native.filter(row=>row[0]==='log.write').at(-1);const row=JSON.parse(log[1].message.slice('[cpu.voltage-offset] '.length));assert.deepEqual(row.attempts,attempts);assert.deepEqual(row.route,route);assert.equal(row.accepted,true);assert.equal(row.readback,false);}finally{uvSetReply=saved;}
});
await check('CPU voltage unknown-command error retains both library candidates and their actual firmware statuses',async()=>{
 const saved=uvSetReply;const attempts=[{transport:'mp1',command:0x4C,origin:'firmware_response',mailboxStatus:0xFE,accepted:false},{transport:'rsmu',command:0x5D,origin:'firmware_response',mailboxStatus:0xFE,accepted:false}];uvExitCode=6;
 uvSetReply={...saved,vendor:'amd',unit:'co_step',ok:false,accepted:false,applicationState:'failed',requested:{value:-10,scope:'amd_all_core',planes:[]},reason:'amd_uv_firmware_response_0xFE',failure:{origin:'firmware_response',stage:'response',helperExitCode:6,mailboxStatus:0xFE},attempts,route:{transport:'rsmu',command:0x5D}};
 try{
  const result=await retained.setUndervolt(-10);assert.equal(result.accepted,false);assert.match(result.msg,/未识别该命令/);assert.deepEqual(normalize(result.attempts),attempts);assert.equal(result.receipt.accepted,false);assert.equal(result.receipt.requested.value,-10);assert.equal(result.receipt.unit,'co_step');assert.deepEqual(normalize(result.receipt.failure),normalize(result.failure));const log=calls.native.filter(row=>row[0]==='log.write').at(-1);assert.deepEqual(JSON.parse(log[1].message.slice('[cpu.voltage-offset] '.length)).attempts,attempts);
  await verifyUndervoltCardConsumer();
 }finally{uvSetReply=saved;uvExitCode=0;}
});
async function verifyTrialCard(base,intel,plane,deferred){
 const vue=require('vue');
 const exercise=async (probe,run)=>{
  probeReply=probe;
  const ready={known:true,phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:0,publicationRevision:9};
  const timers=new Set(),events=[];
  let trial,pending,hold,token=1,probes=0;
  const snapshot=(stage,extra={})=>({ok:true,token,stage,pending:stage==='pending',remaining:stage==='pending'?30:0,
   error:'',saved:null,excluded:false,...extra});
  const candidate={schema:1,enabled:true,value:0,identity:probe.identity,vendor:probe.vendor,unit:probe.unit};
  let current=snapshot('pending',{candidate});
  const power={
   getSharedPowerLifecycle:()=>ready,onSharedPowerLifecycle:fn=>{fn(ready);return ()=>{};},
   sharedPowerOperationKey:()=> '1:0:0',sharedPowerPublicationKey:()=> '1:0:0:9',
   sharedPowerWriteScope:()=>ccdReadWire.powerScope,captureSharedPowerPublicationPermit:()=>uvPermit,
  };
  const ipc={on:()=>()=>{},async invoke(cmd,args){
   events.push(cmd);
   if(cmd==='cpu.undervolt.state')return current;
   if(cmd==='cpu.undervolt.begin'){
    assert.deepEqual(normalize(args),args.restoreTrialToken===undefined?ccdReadWire:{...ccdReadWire,restoreTrialToken:token});
    if(args.restoreTrialToken!==undefined)assert(current.pending);
    token++;
    return current=snapshot('applying');
   }
   assert.equal(args.token,token);
   if(cmd==='cpu.undervolt.cancel'){token++;return current=snapshot('cancelled');}
   assert.equal(cmd,'cpu.undervolt.arm');
   assert.equal(args.receipt.accepted,true);
   return current=snapshot('pending',{candidate:args.preference});
  }};
  const bridge={
   probeUndervolt(){probes++;return retained.probeUndervolt();},
   setUndervolt(...args){
    assert.equal(args[3],uvPermit);
    assert.deepEqual(normalize(args[2]),ccdReadWire.powerScope);
    return hold?hold.promise:retainedBridge.setUndervolt(...args);
   },
  };
  const scope=vue.effectScope();
  const h=scope.run(()=>undervoltCardConsumer(bridge,port=>{
   trial=evaluate('src/bridge/undervoltRuntime.ts',{vue:port,'./ipc':ipc,'./cpuctl':bridge,'./powerLifecycleState':power},
    {setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn)});
   return {...trial,applyUndervoltOffset:value=>pending=trial.applyUndervoltOffset(value)};
  }));
  try{
   await trial.startUndervoltRuntime();h.hooks.mounted();h.hooks.activated();await vue.nextTick();await new Promise(resolve=>setImmediate(resolve));
   const state=trial.undervoltState;
   assert.equal(probes,1);assert(state.enabled&&state.ready);assert.equal(h.buttons().length,3);
   const commit=async value=>{
    pending=null;h.state.draft.value=value;h.state.commit(value);assert(pending);
    await pending;await vue.nextTick();
   };
   await run({h,state,commit,trial,events,setHold:value=>{hold=value;}});
  }finally{
   trial.stopUndervoltRuntime();scope.stop();assert.equal(timers.size,0);
  }
 };
 uvExitCode=6;uvEchoRequest=true;uvSetReply=base;
 await exercise(amdProbe(),async({h,state,commit,events,setHold})=>{
  await commit(-10);
  assert.equal(state.receipt.accepted,false);assert.equal(state.value,0);
  assert.equal(state.receipt.route.command,0x4C);assert.equal(state.receipt.failure.mailboxStatus,0xFF);
  assert.match(h.text(),/本次请求未确认，本次不保存/);assert.match(h.text(),/无法回读/);
  uvSetReply={...base,applicationState:'unknown',reason:'amd_uv_response_wait_mailbox_response',failure:{origin:'response_wait',stage:'mailbox_response',helperExitCode:6,mailboxStatus:null},attempts:[{...base.attempts[0],origin:'response_wait',mailboxStatus:null}]};
  await commit(-10);assert.equal(state.receipt.applicationState,'unknown');assert.equal(state.receipt.failure.mailboxStatus,null);
  uvSetReply={...base,requested:{...base.requested,value:-11}};uvEchoRequest=false;
  await commit(-10);assert.equal(state.receipt,null);assert(!h.text().includes('MP1 0x4C'));
  assert(!events.includes('cpu.undervolt.arm'));
  uvEchoRequest=true;uvExitCode=0;
  uvSetReply={...base,ok:true,accepted:true,applicationState:'unknown',reason:'smu_command_accepted_no_readback',failure:null,
   attempts:[base.attempts[0],{transport:'rsmu',command:0x5D,origin:'firmware_response',mailboxStatus:1,accepted:true}],route:{transport:'rsmu',command:0x5D}};
  await commit(-10);assert.equal(state.value,-10);assert(state.pending);assert.equal(state.remaining,30);
  assert.equal(state.receipt.route.command,0x5D);assert.equal(state.receipt.observed,null);
  assert.match(h.text(),/不代表实际偏移或稳定性已验证/);
  h.hooks.deactivated();h.hooks.activated();await vue.nextTick();assert.equal(state.remaining,30);
  const gate=deferred(),late=await retained.setUndervolt(-9);
  setHold(gate);const old=commit(-9);await new Promise(resolve=>setImmediate(resolve));
  assert(state.busy);assert(h.buttons()[2].props.disabled);
  ccdReadCurrent=false;gate.resolve(late);await old;ccdReadCurrent=true;setHold(null);
  assert.equal(state.receipt,null);assert.equal(state.value,-10);
  assert.equal(events.filter(c=>c==='cpu.undervolt.arm').length,1);
  await commit(-7);assert.equal(state.receipt.requested.value,-7);
  await h.buttons()[2].props.onClick({});assert.equal(state.stage,'cancelled');assert(!state.pending);
 });
 uvSetReply=intel;uvExitCode=6;
 await exercise(intelProbe({current:null,readback:false}),async({state,h,commit,events})=>{
  await commit(-75);assert.equal(state.receipt.accepted,false);assert.equal(state.applicationState,'unknown');assert.equal(state.value,0);
  assert.equal(state.receipt.planes.core.ioctl_written,true);assert.equal(state.receipt.planes.core.firmware_accepted,null);
  assert.equal(state.receipt.planes.cache.readback_mv,null);assert(!events.includes('cpu.undervolt.arm'));
  assert.match(h.text(),/本次请求未确认，本次不保存/);
  uvSetReply={...intel,ok:true,accepted:true,reason:'uxtu_direct_write',planes:{core:plane(true),cache:plane(true)}};uvExitCode=0;
  await commit(-75);assert.equal(state.value,-75);assert(state.pending);assert.equal(state.receipt.observed,null);
  assert.match(h.text(),/不代表实际偏移或稳定性已验证/);
 });
 uiReceiptConsumer.runtime='src/bridge/undervoltRuntime.ts';
 uiReceiptConsumer.legacyCard='NOT_RUN_REPLACED_BY_TRIAL_UI';
}
async function verifyUndervoltCardConsumer(){
 const original={reply:uvSetReply,probe:probeReply,exit:uvExitCode,echo:uvEchoRequest};let setOverride=null,probeOverride=null,h;
 const base={vendor:'amd',ok:false,accepted:false,operation:'static_offset',unit:'co_step',requested:{value:-10,scope:'amd_all_core',planes:[]},applicationState:'failed',applied:null,readback:false,observed:null,reason:'amd_uv_firmware_response_0xFF',verification:'no_readback',attempts:[{transport:'mp1',command:0x4C,origin:'firmware_response',mailboxStatus:0xFF,accepted:false}],route:{transport:'mp1',command:0x4C},failure:{origin:'firmware_response',stage:'response',helperExitCode:6,mailboxStatus:0xFF}};
 const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
 try{
  const trialCard=read('src/components/UndervoltCard.vue').includes('@/bridge/undervoltRuntime');
  const plane=(written,reason=written?'uxtu_direct_write':'write_failed')=>({ioctl_written:written,firmware_accepted:null,readback:false,readback_mv:null,reason});
  const intel={vendor:'intel',ok:false,accepted:false,operation:'static_offset',unit:'mv',requested:{value:-75,scope:'intel_fivr_plane',planes:['core','cache']},applicationState:'unknown',applied:null,readback:false,observed:null,reason:'uxtu_direct_write_failed',verification:'no_readback',planes:{core:plane(true),cache:plane(false)}};
  if(trialCard){
   await verifyTrialCard(base,intel,plane,deferred);
   uvSetReply=intel;uvExitCode=6;
   await retained.setUndervolt(-75);
  }else{
  probeReply=amdProbe();uvSetReply=base;uvExitCode=6;uvEchoRequest=true;
  h=undervoltCardConsumer({probeUndervolt:()=>probeOverride?probeOverride():retained.probeUndervolt(),setUndervolt:(value,target)=>setOverride?setOverride(value,target):retained.setUndervolt(value,target)});
  const opening=calls.shell.length;await h.state.activate();h.hooks.mounted();h.hooks.activated();assert.equal(calls.shell.length,opening+1,'open/activation only probe once');assert.equal(h.buttons().length,2,'receipt display adds no interactive controls');assert.equal(h.state.observed.value,null);assert.match(h.text(),/尚未提交本次请求/);
  h.state.root.value={contains:()=>true,dispatchEvent:()=>true};
  h.state.draft.value=-10;const beforeCancel=calls.shell.length;h.buttons()[1].props.onClick();assert.equal(h.state.draft.value,0);h.state.draft.value=-10;assert.equal(h.back().defaultPrevented,true);assert.equal(h.state.draft.value,0);assert.equal(calls.shell.length,beforeCancel,'button and B/Escape cancel do not submit');
  h.state.draft.value=-10;await h.buttons()[0].props.onClick();assert.equal(h.state.receipt.value.accepted,false);assert.equal(h.state.baseline.value,0);assert.equal(h.state.observed.value,null);assert.match(h.text(),/请求 -10 CO 步进 失败/);assert.match(h.text(),/本次失败回执/);assert.match(h.text(),/MP1 0x4C/);assert.match(h.text(),/固件响应 0xFF/);assert(!h.text().includes('尚无本次应用回执'));assert(!h.state.receiptText.value.includes('已接受'));assert.match(h.state.readbackText.value,/无法回读/);
  uvSetReply={...base,applicationState:'unknown',reason:'amd_uv_response_wait_mailbox_response',failure:{origin:'response_wait',stage:'mailbox_response',helperExitCode:6,mailboxStatus:null},attempts:[{...base.attempts[0],origin:'response_wait',mailboxStatus:null}]};await h.state.apply();assert.match(h.state.receiptText.value,/请求 -10 CO 步进 未确认/);assert.match(h.text(),/未取得固件响应/);assert.equal(h.state.receipt.value.applicationState,'unknown');
  uvSetReply={...base,requested:{...base.requested,value:-11}};uvEchoRequest=false;await h.state.apply();assert.equal(h.state.receipt.value,null);assert.match(h.state.receiptText.value,/未取得与本次请求匹配的有效回执/);assert(!h.text().includes('MP1 0x4C'));uvEchoRequest=true;
  uvSetReply={...base,ok:true,accepted:true,applicationState:'unknown',reason:'smu_command_accepted_no_readback',failure:null,attempts:[base.attempts[0],{transport:'rsmu',command:0x5D,origin:'firmware_response',mailboxStatus:1,accepted:true}],route:{transport:'rsmu',command:0x5D}};uvExitCode=0;await h.state.apply();assert.equal(h.state.baseline.value,-10);assert.equal(h.state.error.value,'');assert.match(h.state.receiptText.value,/已接受.*实际应用尚未确认/);assert.match(h.text(),/最终尝试通道：RSMU 0x5D/);assert.equal(h.state.observed.value,null);
  // A previous page's completion/finally cannot overwrite a new page's pending action.
  const stale=await retained.setUndervolt(-9),fresh=await retained.setUndervolt(-7),oldGate=deferred(),newGate=deferred();
  setOverride=()=>oldGate.promise;h.state.draft.value=-9;const oldTask=h.state.apply();assert.equal(h.state.busy.value,true);h.hooks.deactivated();assert.equal(h.state.submitted.value,null);assert.equal(h.state.receipt.value,null);
  await h.state.activate();setOverride=()=>newGate.promise;h.state.draft.value=-7;const newTask=h.state.apply();h.state.cancel();assert.equal(h.state.draft.value,-7);assert.equal(h.buttons()[1].props.disabled,true);assert.match(h.state.receiptText.value,/正在等待回执/);
  oldGate.resolve(stale);await oldTask;assert.equal(h.state.busy.value,true);assert.equal(h.state.submitted.value.value,-7);assert.equal(h.state.receipt.value,null);
  newGate.resolve(fresh);await newTask;assert.equal(h.state.busy.value,false);assert.equal(h.state.baseline.value,-7);assert.equal(h.state.receipt.value.requested.value,-7);
  // An obsolete read-only probe is subject to the same generation boundary.
  h.hooks.deactivated();const lateProbe=deferred();probeOverride=()=>lateProbe.promise;const oldProbe=h.state.activate();h.hooks.deactivated();probeOverride=null;await h.state.activate();lateProbe.resolve({...await retained.probeUndervolt(),vendor:'intel',currentVerified:-99});await oldProbe;assert.equal(h.state.capability.value.vendor,'amd');assert.equal(h.state.observed.value,null);
  setOverride=()=>Promise.reject(new Error('private-helper-output'));h.state.draft.value=-8;await h.state.apply();assert.equal(h.state.receipt.value,null);assert.match(h.state.receiptText.value,/未取得.*有效回执/);assert(!h.text().includes('private-helper-output'));
  // Intel records are driver write observations, including a partial failure.
  h.hooks.deactivated();setOverride=null;probeReply=intelProbe({current:null,readback:false});await h.state.activate();h.state.draft.value=-75;
  uvSetReply=intel;uvExitCode=6;await h.state.apply();assert.equal(h.state.receipt.value.accepted,false);assert.equal(h.state.receipt.value.applicationState,'unknown');assert.equal(h.state.baseline.value,0);assert.equal(h.state.observed.value,null);assert.match(h.text(),/请求 -75 mV 失败/);assert.match(h.text(),/核心请求已写入/);assert.match(h.text(),/缓存写入失败/);assert.match(h.state.error.value,/核心请求已写入.*缓存写入失败.*实际偏移未知/);assert.equal(h.state.receipt.value.planes.core.ioctl_written,true);assert.equal(h.state.receipt.value.planes.core.firmware_accepted,null);assert.equal(h.state.receipt.value.planes.cache.readback_mv,null);
  }
  const partialLog=JSON.parse(calls.native.filter(row=>row[0]==='log.write').at(-1)[1].message.slice('[cpu.voltage-offset] '.length));assert.equal(partialLog.accepted,false);assert.equal(partialLog.applicationState,'unknown');assert.deepEqual(partialLog.planes,intel.planes);
  uvSetReply={...intel,applicationState:'failed',planes:{core:plane(false),cache:plane(false)}};const allFailed=await retained.setUndervolt(-75);assert.equal(allFailed.accepted,false);assert.equal(allFailed.applicationState,'unknown');assert.equal(allFailed.receipt.planes.core.ioctl_written,false);
  uvSetReply={...intel,requested:{...intel.requested,planes:['core']},planes:{core:plane(true)}};const interrupted=await retained.setUndervolt(-75);assert.equal(interrupted.accepted,false);assert.equal(interrupted.applicationState,'unknown');assert.equal(interrupted.receipt.planes.cache,undefined,'unattempted cache has no invented result');
  // No unknown plane or invented readback/firmware acceptance enters trusted data.
  for(const planes of [{core:plane(true)},{...intel.planes,igpu:plane(true)},{...intel.planes,sa:plane(true)},{...intel.planes,mystery:plane(true)},{...intel.planes,core:{...plane(true),readback:true}},{...intel.planes,core:{...plane(true),readback_mv:0}},{...intel.planes,core:{...plane(true),firmware_accepted:true}},{...intel.planes,core:{...plane(true),ioctl_written:'true'}}]){
   uvSetReply={...intel,planes};const r=await retained.setUndervolt(-75);assert.equal(r.ok,false);assert.equal(r.receipt,undefined);assert.equal(r.route,undefined);assert.equal(r.reason,'invalid_receipt');
  }
  uvSetReply={...intel,requested:{...intel.requested,planes:[]},planes:{}};const empty=await retained.setUndervolt(-75);assert.deepEqual(normalize(empty.receipt.planes),{});assert.equal(empty.accepted,false);
  uvSetReply={...intel,ok:true,accepted:true,reason:'uxtu_direct_write',planes:{core:plane(true),cache:plane(true)}};uvExitCode=0;if(!trialCard){await h.state.apply();assert.equal(h.state.baseline.value,-75);assert.equal(h.state.error.value,'');assert.equal(h.state.receipt.value.accepted,true);assert.match(h.state.receiptText.value,/驱动写请求已提交.*固件是否接受及实际偏移未知/);assert(!h.state.receiptText.value.includes('已接受'));assert.equal(h.state.observed.value,null);}
  for(const planes of [{core:plane(true)},{core:plane(true),cache:plane(false)}]){uvSetReply={...uvSetReply,planes};assert.equal((await retained.setUndervolt(-75)).receipt,undefined,'overall success cannot override missing/failed domain');}
 }finally{ccdReadCurrent=true;h?.hooks.beforeUnmount();if(h)assert.equal(h.listeners.size,0);uvSetReply=original.reply;probeReply=original.probe;uvExitCode=original.exit;uvEchoRequest=original.echo;}
}
await check('CPU voltage diagnostic rejects malformed provenance and excludes raw stderr from ordinary log',async()=>{
 const saved=uvSetReply;uvExitCode=6;uvStderr='private-token=never-copy-this';uvSetReply={...saved,ok:false,accepted:false,applicationState:'failed',reason:'smu_write_failed_rc_6',failure:{origin:'firmware_response',stage:'response',helperExitCode:999,mailboxStatus:0xFD}};
 try{
  const r=await retained.setUndervolt(-10);assert.equal(r.failure,undefined);assert.match(r.msg,/旧回执未提供/);const log=calls.native.filter(row=>row[0]==='log.write').at(-1);assert(!log[1].message.includes('never-copy-this'));assert(log[1].message.length<1024);
  const attempt={transport:'mp1',command:0x4C,origin:'firmware_response',mailboxStatus:0xFF,accepted:false};
  const good={vendor:'amd',ok:false,accepted:false,operation:'static_offset',unit:'co_step',requested:{value:-10,scope:'amd_all_core',planes:[]},applicationState:'failed',applied:null,readback:false,observed:null,reason:'amd_uv_firmware_response_0xFF',verification:'no_readback',attempts:[attempt],route:{transport:'mp1',command:0x4C},failure:{origin:'firmware_response',stage:'response',helperExitCode:6,mailboxStatus:0xFF}};
  uvEchoRequest=false;
  for(const bad of [
   {...good,requested:{...good.requested,value:-11}}, {...good,vendor:'other'}, {...good,unit:'mv'},
   {...good,requested:{...good.requested,scope:'intel_fivr_plane'}}, {...good,requested:{...good.requested,planes:['core']}},
   {...good,applied:true}, {...good,observed:0}, {...good,readback:true}, {...good,applicationState:'applied'},
   {...good,route:{transport:'rsmu',command:0x5D}}, {...good,attempts:[]},
   {...good,attempts:[{...attempt,origin:'local_io',mailboxStatus:0xFE}]},
   {...good,attempts:[{...attempt,mailboxStatus:1}]}, {...good,attempts:[{...attempt,accepted:'false'}]},
   {...good,attempts:[{...attempt,accepted:true,mailboxStatus:1},attempt]},
   {...good,failure:{...good.failure,mailboxStatus:0xFD}}, {...good,failure:{...good.failure,helperExitCode:999}},
   {...good,failure:{...good.failure,stage:'not_a_firmware_response'}}, {...good,attempts:Array(9).fill(attempt)}
  ]){
   uvSetReply=bad;const n=calls.shell.length;const result=await retained.setUndervolt(-10);
   assert.equal(calls.shell.length,n+1,'no diagnostic can request another helper');assert.equal(result.ok,false);assert.equal(result.accepted,false);assert.equal(result.applicationState,'unknown');assert.equal(result.applied,null);assert.equal(result.reason,'invalid_receipt');
   assert.equal(result.receipt,undefined);assert.equal(result.failure,undefined);assert.equal(result.route,undefined);assert.equal(result.attempts,undefined);
   const row=JSON.parse(calls.native.filter(row=>row[0]==='log.write').at(-1)[1].message.slice('[cpu.voltage-offset] '.length));assert.deepEqual(row.attempts,[]);assert.equal(row.route,null);assert.equal(row.failure,null);assert.equal(row.vendor,'');
  }
  uvSetReply=good;const wrongContext={vendor:'intel',unit:'mv',scope:{kind:'intel_fivr_plane',planes:['core','cache']}};assert.equal((await retained.setUndervolt(-10,wrongContext)).receipt,undefined);
 }finally{uvSetReply=saved;uvExitCode=0;uvStderr='';uvEchoRequest=true;}
});
await check('dormant UV refuses unavailable runtime root without fixed-path fallback',async()=>{runtimeRoot='';const n=calls.shell.length;assert.equal((await retained.probeUndervolt()).supported,false);assert.equal((await retained.setUndervolt(-25)).ok,false);assert.equal(calls.shell.length,n);});
let nativeFixture=null;
await check('actual native CCD production helpers reject guessed topology, self/game targets, stale generations and foreign restores',()=>{nativeFixture=runNativeCcdFixture(out);});
let nativeLifecycle=null;
await check('actual native CCD lifecycle handles no-worker, create failure, timeout and game takeover with fake Win32',()=>{nativeLifecycle=runNativeCcdLifecycleFixture(out);});
await check('native fixture producer rejects exit/timeout even with PASS logs and uses owned object/run outputs',()=>{
 for(const failure of [new Error('exit 9'),new Error('ETIMEDOUT')]){
  assert.throws(()=>nativeCommandFailure(failure,'',''));
  assert.throws(()=>nativeCommandFailure(failure,'failed=0\nname=PASS',''));
  assert.throws(()=>nativeCommandFailure(failure,'failed=0\nname=PASS','COMPILE_OK'));
 }
 for(const result of [nativeFixture,nativeLifecycle]){
  assert(result.ownedWorkDir.startsWith(path.join(out,'native-')));
  assert(fs.existsSync(result.ownedObject));
  assert(fs.existsSync(result.ownedRunLog));
  assert(path.dirname(result.ownedObject)===result.ownedWorkDir);
 }
});
const nav=evaluate('src/bridge/residentNavigation.ts',{});
for(const mode of [false,true])await check('sidebar and controller policy excludes retired pages in mode '+mode,()=>{const entries=[{path:'/schedule'},{path:'/tdp'},{path:'/cpu'},{path:'/fan'},{path:'/hidden',hidden:true}];assert.deepEqual(Array.from(nav.residentNavigationRoutes(entries,mode),r=>r.path),['/schedule','/fan']);assert.equal(entries.length,5);});
const source=read('src/App.vue').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)?.[1];assert(source);
const app=ts.createSourceFile('App.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
let guardedCalls=0;function visit(node,ancestors=[]){if(ts.isCallExpression(node)&&node.expression.getText(app)==='applyCpuAutostart'){assert(ancestors.some(p=>ts.isIfStatement(p)&&p.expression.getText(app).includes('LEGACY_CCD_UNDERVOLT_ACTIVE')),'autostart call lacks inactive guard');guardedCalls++;}ts.forEachChild(node,child=>visit(child,[...ancestors,node]));}visit(app);
await check('both boot and wake legacy activation owners are removed; resident restore and sleep optimization remain',()=>{assert.equal(guardedCalls,2);assert(source.includes('scheduleSleepPowerPlanOptimization();'));assert(!source.includes('applyCpuAutoEnable'));assert(!source.includes('applyAutoTdpIfNeeded'));assert(source.includes('restorePerformanceScheduleIfConfigured'));});
await check('retired source modules are physically absent and App has no direct TDP bypass',()=>{
 assert.equal(fs.existsSync(path.join(root,'src/views/CpuView.vue')),false);
 assert.equal(fs.existsSync(path.join(root,'src/views/TdpView.vue')),false);
 assert.equal(fs.existsSync(path.join(root,'src/bridge/tdpAutoApply.ts')),false);
 assert(!source.includes('readTdp(mode)'));
 assert(!source.includes("setTdp(mode, next"));
});
const loaded=[];
if(!bridgeOnly){
const vueRouter=require('vue-router');
const bundled=await build({stdin:{contents:read('src/router.ts'),loader:'ts',resolveDir:path.join(root,'src')},bundle:true,platform:'node',format:'cjs',write:false,external:['vue-router'],plugins:[{name:'isolated-views',setup(b){b.onResolve({filter:/\.vue$/},args=>({path:args.path,namespace:'views'}));b.onLoad({filter:/.*/,namespace:'views'},args=>({contents:`globalThis.__loadedPages.push(${JSON.stringify(args.path)});export default {name:${JSON.stringify(path.basename(args.path,'.vue'))}};`}));b.onResolve({filter:/^\.\/bridge\/customSteamLibraryRoute$/},()=>({path:'library-contract',namespace:'contract'}));b.onLoad({filter:/.*/,namespace:'contract'},()=>({contents:"export const CUSTOM_STEAM_LIBRARY_ROUTE='/custom-steam-library';export const CUSTOM_STEAM_LIBRARY_INTEGRATION_ENABLED=true;"}));}}]});
const module={exports:{}};
vm.runInNewContext(bundled.outputFiles[0].text,{module,exports:module.exports,__loadedPages:loaded,console,require:name=>{assert.equal(name,'vue-router');return {...vueRouter,createWebHashHistory:()=>vueRouter.createMemoryHistory()};}});
const routes=module.exports;
await check('retired pages are absent from active route catalog and lazy imports',()=>{assert(!Array.from(routes.ROUTES,r=>r.path).some(p=>p==='/cpu'||p==='/tdp'));assert(!/import\(['"]\.\/views\/(?:CpuView|TdpView)\.vue/.test(read('src/router.ts')));});
for(const old of ['/cpu','/tdp'])await check('old direct URL '+old+' resolves to performance schedule without mounting legacy UI',async()=>{await routes.router.push(old+'?from=bookmark');assert.equal(routes.router.currentRoute.value.path,'/schedule');assert.equal(routes.router.currentRoute.value.query.from,'bookmark');assert.equal(routes.router.currentRoute.value.matched.at(-1).name,'schedule');});
for(const name of ['cpu','tdp'])await check('old named link '+name+' redirects safely',async()=>{await routes.router.push({name});assert.equal(routes.router.currentRoute.value.path,'/schedule');});
await check('startup and legacy URL redirects load the schedule and no other lazy page',()=>{assert(loaded.some(p=>p.endsWith('/PerformanceScheduleView.vue')));assert(loaded.every(p=>/\/(?:FanView|PerformanceScheduleView)\.vue$/.test(p)));});
}
const report={status:'PASS',passed:checks.length,routeRuntimeAcceptance:bridgeOnly?'NOT_RUN_BRIDGE_SCOPE':'EXECUTED',selection:ccdOnly?'ccd':bridgeOnly?'bridge':'all',checks,retiredPages:['/cpu','/tdp'],nativeHardwareCalls:0,externalHelpersStarted:0,installedSettingsWritten:0,productionPolicyActive:policy.LEGACY_CCD_UNDERVOLT_ACTIVE,futureBranchTestUsedFakeServices:true,loadedViewModules:loaded,guardedAutostartCalls:guardedCalls,nativeFixture,nativeLifecycle,uiReceiptConsumer,scope:ccdOnly?'Actual CCD bridge and extracted native pure/lifecycle helpers; all hardware/OS write ports mocked; UV/routes/real DOM NOT_RUN':bridgeOnly?'Actual inactive/test-only-active bridge, compiled UndervoltCard setup/template receipt consumers, startup guards and extracted native CCD pure/lifecycle functions; router runtime/real DOM/viewport/gamepad NOT_RUN; all OS/device services mocked':'Actual source modules, compiled UndervoltCard setup/template receipt consumers and Vue Router with memory history; real DOM/viewport/gamepad NOT_RUN; OS, IPC and filesystem mocked; no product/device run'};
return report;
}
