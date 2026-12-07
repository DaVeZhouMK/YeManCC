import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {stripTypeScriptTypes} from 'node:module';
import {createHash} from 'node:crypto';

const repo=path.resolve(import.meta.dirname,'..');
const workspace=path.resolve(repo,'../../..');
const [flag,output,...extra]=process.argv.slice(2);
const frontendOnly=flag==='--frontend-only';
assert(frontendOnly?output===undefined:flag==='--out'&&output&&!extra.length,'Use --frontend-only or --out ABS_NEW_ROOT');
let out,cl;
if(!frontendOnly){
 out=path.resolve(output);
 const relative=path.relative(workspace,out);
 assert(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)&&!fs.existsSync(out));
 cl=fs.realpathSync(process.env.YMCC_OFFLINE_CL);
 assert(cl.startsWith(workspace+path.sep),'Use the workspace offline compiler');
 fs.mkdirSync(out,{recursive:true});
}
const names=['native/main.cpp','native/network_acceleration_wake.h','src/bridge/yeman.ts','src/bridge/networkAccelerationStartup.ts','src/views/SettingsView.vue'];
const sources=names.map(name=>fs.readFileSync(path.join(repo,name),'utf8'));
const [main,owner,front,boot,settingsView]=sources;
function between(source,from,to){
 const start=source.indexOf(from),end=source.indexOf(to,start+from.length);
 assert(start>=0&&end>start&&source.indexOf(from,start+from.length)<0,from);
 return source.slice(start,end);
}
assert(main.includes('ipc_on("updateAccel.set", dispatchNetworkAccelerationToggle);'));
const fragments=[
 between(main,'struct PowerWriteAdmissionRejected :','struct HardwareWriteLease'),
 between(main,'class PowerPolicyWriteScope {','static bool isPowerRegistryPath('),
 between(main,'static bool stopUpdateAccel(','#include "network_acceleration_wake.h"'),
 between(owner,'static bool startUpdateAccel(','#else\nstatic bool networkAccelerationWakeTaskEnabled'.replace('\n',owner.includes('\r\n')?'\r\n':'\n')),
 between(front,'export async function updateAccelToggle()','// ── 自动更新'),
 between(owner,'static bool setNetworkAccelerationTaskEnabled(','static bool networkAccelerationWakeTaskEnabled('),
];
const cpp=String.raw`
#define NOMINMAX
#include <windows.h>
#include <json.hpp>
#include <filesystem>
#include <iostream>
#include <memory>
#include <mutex>
#include <optional>
#include <vector>
using json=nlohmann::json;
namespace fspath=std::filesystem;
static fspath::path g_updateAccelPath;
static constexpr wchar_t kNetworkAccelerationDir[]=L"fixture";
static constexpr wchar_t kNetworkAccelerationServiceArgs[]=L"fixture-args";
static unsigned sequence=11,revision=8,edge=0,launches=0,stops=0,closes=0,reads=0;
static bool running=false,known=true;
namespace ymcc::sleeppower {struct SharedPowerV1 {unsigned generation,suspendSerial,observedNotificationSequence,publicationRevision;};
struct RevocationMirrors {struct Registration { unsigned observed; explicit operator bool()const{return true;} bool cancelled()const{return observed!=sequence;} };};
static bool samePowerRevocation(const SharedPowerV1& a,const SharedPowerV1& b){return a.generation==b.generation&&a.suspendSerial==b.suspendSerial&&a.observedNotificationSequence==b.observedNotificationSequence&&a.publicationRevision<=b.publicationRevision;}
}
static auto observeSharedPowerRevocation(const ymcc::sleeppower::SharedPowerV1& p){return ymcc::sleeppower::RevocationMirrors::Registration{p.observedNotificationSequence};}
static bool captureSharedPowerLifecycle(ymcc::sleeppower::SharedPowerV1& p){p={4,7,sequence,revision};return true;}
static bool sharedPowerLifecycleCurrent(const ymcc::sleeppower::SharedPowerV1& p) noexcept{return p.observedNotificationSequence==sequence;}
namespace ymcc::processInventory {enum class Status{Complete};static void invalidate(){}}
namespace ymcc::processEfficiency {
static HINSTANCE shellExecute(HWND,LPCWSTR,LPCWSTR,LPCWSTR,LPCWSTR,INT){++launches;running=true;if(edge==3)++sequence;if(edge==17)++revision;return reinterpret_cast<HINSTANCE>(33);}
}
struct Snapshot {ymcc::processInventory::Status status{};struct Row {DWORD pid;std::wstring name;};std::vector<Row> rows;};
using UpdateAccelProcessSnapshot=std::shared_ptr<const Snapshot>;
static std::wstring nativeIdentityNormalizeName(const fspath::path& p){return p.filename().wstring();}
static UpdateAccelProcessSnapshot readUpdateAccelProcesses(ULONGLONG){
 ++reads;if(edge==1)++sequence;if(edge==15)++revision;if(!known)return {};
 auto p=std::make_shared<Snapshot>();if(running)p->rows={{1,g_updateAccelPath.filename().wstring()},{2,g_updateAccelPath.filename().wstring()}};return p;
}
static std::optional<bool> updateAccelRunningIn(const UpdateAccelProcessSnapshot& s){if(!s)return {};return !s->rows.empty();}
static std::optional<bool> readUpdateAccelRunning(ULONGLONG age){if(edge==6)++sequence;if(edge==20)++revision;return updateAccelRunningIn(readUpdateAccelProcesses(age));}
struct NetworkAccelerationTasks {unsigned present=1,enabled=0;};
static constexpr const wchar_t* kNetworkAccelerationTaskNames[]={L"new",L"old"};
static unsigned taskEnabled=0,taskWrites=0,taskReads=0;
struct IRegisteredTask {
 unsigned slot;
 HRESULT put_Enabled(VARIANT_BOOL value){
  ++taskWrites;
  if((edge==10||edge==11)&&taskWrites==2){if(edge==11)++sequence;return E_FAIL;}
  const unsigned bit=1u<<slot;taskEnabled=value!=VARIANT_FALSE?taskEnabled|bit:taskEnabled&~bit;
  if(edge==9)++sequence;
  if(edge==14)++revision;
  return S_OK;
 }
};
template<class F> static bool oemVendorTaskAccess(const wchar_t* name,F f,bool& exists){
 exists=true;IRegisteredTask task{static_cast<unsigned>(name[0]==L'o')};return f(&task);
}
static HRESULT networkAccelerationTaskValidate(IRegisteredTask*,unsigned slot,VARIANT_BOOL& live){
 live=(taskEnabled&(1u<<slot))?VARIANT_TRUE:VARIANT_FALSE;if(edge==8)++sequence;if(edge==13)++revision;return S_OK;
}
static bool readNetworkAccelerationTasks(NetworkAccelerationTasks& facts){
 if(edge==2||edge==12)++sequence;
 if(edge==16)++revision;
 ++taskReads;facts.present=3;facts.enabled=taskEnabled;return true;
}
static HANDLE fixtureOpen(DWORD,BOOL,DWORD id){return reinterpret_cast<HANDLE>(static_cast<uintptr_t>(id));}
static BOOL fixtureImage(HANDLE,DWORD,LPWSTR out,PDWORD size){if(edge==4)++sequence;if(edge==18)++revision;const auto p=g_updateAccelPath.wstring();return wcscpy_s(out,*size,p.c_str())==0;}
static BOOL fixtureExit(HANDLE,LPDWORD code){*code=STILL_ACTIVE;return TRUE;}
static BOOL fixtureStop(HANDLE,UINT){++stops;running=false;if(edge==5)++sequence;if(edge==19)++revision;return TRUE;}
static DWORD fixtureWait(HANDLE,DWORD){return WAIT_OBJECT_0;}
static BOOL fixtureClose(HANDLE){++closes;return TRUE;}
#define OpenProcess fixtureOpen
#define QueryFullProcessImageNameW fixtureImage
#define GetExitCodeProcess fixtureExit
#define TerminateProcess fixtureStop
#define WaitForSingleObject fixtureWait
#define CloseHandle fixtureClose
`+fragments.slice(0,2).join('\n')+'\n'+fragments[5]+'\n'+fragments.slice(2,4).join('\n')+String.raw`
int wmain(int argc,wchar_t** argv){
 g_updateAccelPath=argv[0];json checks=json::array();bool pass=true;
 for(const auto& [name,e,initial,isKnown,stamp,started,stopped,closed,confirmed]:
  std::vector<std::tuple<const char*,unsigned,bool,bool,int,unsigned,unsigned,unsigned,bool>>{
   {"normal-start",0,false,true,11,1,0,0,true},{"normal-stop",0,true,true,11,0,2,2,true},
   {"missing",0,false,true,-1,0,0,0,false},{"old-scope",0,false,true,10,0,0,0,false},
   {"process-unknown",0,false,false,11,0,0,0,false},{"process-read",1,false,true,11,0,0,0,false},
   {"task-read",2,false,true,11,0,0,0,false},{"after-launch",3,false,true,11,1,0,0,false},
   {"exact-image-read",4,true,true,11,0,0,1,false},{"after-first-stop",5,true,true,11,0,1,1,false},
   {"final-status",6,false,true,11,1,0,0,false},
   {"missing-publication",0,false,true,11,0,0,0,false},{"old-publication",0,true,true,11,0,0,0,false},
   {"publication-during-process-read",15,false,true,11,0,0,0,false},{"publication-during-task-read",16,false,true,11,0,0,0,false},
   {"publication-after-launch",17,false,true,11,1,0,0,false},{"publication-during-exact-image-read",18,true,true,11,0,0,1,false},
   {"publication-after-first-stop",19,true,true,11,0,1,1,false},{"publication-during-final-status",20,false,true,11,1,0,0,false}}){
  sequence=11;revision=8;edge=e;launches=stops=closes=reads=0;running=initial;known=isKnown;
  const auto label=std::string(name);
  json args=json::object();if(stamp>=0)args["powerScope"]={4,7,stamp};
  if(label!="missing-publication")args["powerPublicationRevision"]=label=="old-publication"?7u:8u;
  const auto result=dispatchNetworkAccelerationToggle(args);
  const bool deniedAtIngress=stamp!=11||label=="missing-publication"||label=="old-publication";
  const bool ok=result["ok"]==confirmed&&result["known"]==confirmed&&launches==started&&stops==stopped&&closes==closed&&
   (!deniedAtIngress||reads==0)&&((!deniedAtIngress&&sequence==11&&revision==8)||result.value("reason",std::string{})=="network-acceleration-power-expired");
  pass&=ok;checks.push_back({{"name",name},{"pass",ok},{"result",result},{"launches",launches},{"stops",stops},{"closedHandles",closes}});
 }
 json bootChecks=json::array();
 for(const auto& [name,e,request,enabled,writes,accepted,rollback]:
  std::vector<std::tuple<const char*,unsigned,json,unsigned,unsigned,bool,int>>{
   {"read-without-scope",0,json::object(),2,0,true,-1},
   {"missing-write-scope",0,{{"enabled",true},{"powerPublicationRevision",8u}},2,0,false,1},
   {"missing-publication",0,{{"enabled",true},{"powerScope",{4,7,11}}},2,0,false,1},
   {"stale-publication",0,{{"enabled",true},{"powerScope",{4,7,11}},{"powerPublicationRevision",7u}},2,0,false,1},
   {"stale-write-scope",0,{{"enabled",true},{"powerScope",{4,7,10}}},2,0,false,1},
   {"prefer-new-task",0,{{"enabled",true},{"powerScope",{4,7,11}}},1,2,true,-1},
   {"retire-during-task-facts",12,{{"enabled",true},{"powerScope",{4,7,11}}},2,0,false,1},
   {"retire-during-final-validation",8,{{"enabled",true},{"powerScope",{4,7,11}}},2,0,false,1},
   {"retire-after-first-write",9,{{"enabled",true},{"powerScope",{4,7,11}}},0,1,false,0},
   {"publication-change-before-write",13,{{"enabled",true},{"powerScope",{4,7,11}}},2,0,false,1},
   {"publication-change-after-write",14,{{"enabled",true},{"powerScope",{4,7,11}}},0,1,false,0},
   {"ordinary-failure-rolls-back",10,{{"enabled",true},{"powerScope",{4,7,11}}},2,3,false,1},
   {"retired-failure-does-not-roll-back",11,{{"enabled",true},{"powerScope",{4,7,11}}},0,2,false,0},
   {"explicit-restore-uses-original-scope",0,{{"restore",0u},{"expectedPresent",3u},{"expectedEnabled",2u},{"powerScope",{4,7,11}}},0,1,true,-1},
   {"restore-compare-and-set",0,{{"restore",0u},{"expectedPresent",3u},{"expectedEnabled",1u},{"powerScope",{4,7,11}}},2,0,false,-1}}){
  edge=e;sequence=11;revision=8;taskEnabled=2;taskWrites=taskReads=0;
  auto args=request;
  if(std::string(name)!="missing-publication"&&args.contains("powerScope")&&!args.contains("powerPublicationRevision")) args["powerPublicationRevision"]=8u;
  const auto result=networkAccelerationBootTask(args);
  const bool ok=result["ok"]==accepted&&taskEnabled==enabled&&taskWrites==writes&&
   (rollback<0||result["rollbackOk"]==(rollback!=0));
  pass&=ok;bootChecks.push_back({{"name",name},{"pass",ok},{"result",result},{"writes",taskWrites},{"enabled",taskEnabled}});
 }
 std::cout<<json{{"pass",pass},{"checks",checks},{"bootChecks",bootChecks},{"realProcessMutation",false},{"realTaskMutation",false}}.dump(2);return pass?0:1;
}
`;
let nativeResult;
if(!frontendOnly){
const source=path.join(out,'fixture.cpp'),exe=path.join(out,'fixture.exe');
fs.writeFileSync(source,cpp);
const options={cwd:out,encoding:'utf8',windowsHide:true,timeout:45000};
const build=spawnSync(cl,['/nologo','/EHsc','/std:c++20','/utf-8','/MT',`/I${path.join(repo,'deps/json')}`,source,`/Fo${path.join(out,'fixture.obj')}`,`/Fe${exe}`],options);
fs.writeFileSync(path.join(out,'build.log'),(build.stdout??'')+(build.stderr??'')+(build.error?.message??''));
assert.equal(build.status,0,'Fixture compiler failed');
const run=spawnSync(exe,[],options);
fs.writeFileSync(path.join(out,'native.json'),run.stdout??'');
assert.equal(run.status,0,'Native assertions failed');
nativeResult=JSON.parse(run.stdout);
}

const typeFree=stripTypeScriptTypes(fragments[4].replace('export async function','async function'));
const make=new Function('getSharedPowerLifecycle','sharedPowerWriteScope','sharedPowerOperationKey','isSharedPowerLifecycleAdmitted','beginSharedPowerLifecycleReadback','invoke',typeFree+'\nreturn updateAccelToggle;');
const frontChecks=[];
for(const kind of ['current','pending-at-start','same-scope-readmission','publication-at-receipt','publication-at-readback','native-first-denial','wrong-notification']){
 const fact={known:true,generation:4,suspendSerial:7,observedNotificationSequence:11,publicationRevision:8,admissionRevision:1,hardwareWritesAllowed:true};
 let shared={...fact,scopeReadbackPending:kind==='pending-at-start'},calls=[];
 const admitted=s=>s?.known===true&&s.hardwareWritesAllowed;
 const scope=s=>admitted(s)?[s.generation,s.suspendSerial,s.observedNotificationSequence]:null;
 const toggle=make(()=>shared,scope,s=>admitted(s)?[...scope(s),s.admissionRevision].join(':'):undefined,admitted,()=>value=>{shared={...value};},async(cmd,args)=>{
  calls.push(cmd);
  if(cmd==='updateAccel.set'){
   assert.deepEqual(args,{powerScope:[4,7,11],powerPublicationRevision:shared.publicationRevision});
   if(kind==='same-scope-readmission')shared={...shared,admissionRevision:2};
   if(kind==='publication-at-receipt')shared={...shared,publicationRevision:9};
   return {ok:true,known:true,running:true,exists:true};
  }
  assert.equal(cmd,'power.lifecycle');
  return kind==='native-first-denial'?{...fact,hardwareWritesAllowed:false}:kind==='wrong-notification'?{...fact,observedNotificationSequence:12}:kind==='publication-at-readback'?{...fact,publicationRevision:9}:fact;
 });
 const result=await toggle();
 assert.equal(result.ok,kind==='current',kind);
 assert.equal(calls.length,kind==='pending-at-start'?0:['same-scope-readmission','publication-at-receipt'].includes(kind)?1:2,kind);
 frontChecks.push(kind);
}
const settingsCode=stripTypeScriptTypes(between(settingsView,'async function onUpdateAccelToggle(', 'async function toggleFanDiagnosticLogging('));
const makeSettings=new Function('ports',`const {settingsFeedbackEpoch,getSharedPowerLifecycle,sharedPowerOperationKey,uaBusy,uaReading,errMsg,updateAccel,updateAccelToggle}=ports;${settingsCode};return onUpdateAccelToggle;`);
const settingsChecks=[];
for(const mode of ['current', 'stale-reply', 'stale-error']){
 let shared={publicationRevision:8};
 const original={exists:true,known:true,running:false}, next={exists:true,known:true,running:true,ok:true};
 const updateAccel={value:original},errMsg={value:''},uaBusy={value:false};
 let accepted=0, dispatched=0;
 const run=makeSettings({settingsFeedbackEpoch:1,getSharedPowerLifecycle:()=>shared,sharedPowerOperationKey:()=> 'same-scope',
   uaBusy,uaReading:{value:false},errMsg,updateAccel,updateAccelToggle:async()=>{
    if(++dispatched>1)return next;
    if(mode!=='current')shared={publicationRevision:9};
    if(mode==='stale-error')throw Error('obsolete');
    return mode==='current'?next:{exists:false,known:false,running:false,ok:false};
 }});
 await run(true,()=>{++accepted;});
 assert.equal(updateAccel.value,mode==='current'?next:original);
 assert.equal(accepted,mode==='current'?1:0);
 assert.equal(errMsg.value,'');
 assert.equal(uaBusy.value,false);
 if(mode!=='current'){
  await run(true,()=>{++accepted;});
  assert.equal(dispatched,2);
  assert.equal(updateAccel.value,next);
  assert.equal(accepted,1);
 }
 settingsChecks.push(mode);
}
const bootCode=stripTypeScriptTypes(boot.replace(/^import\s+[\s\S]*?\sfrom\s+['"][^'"]+['"];\r?\n/gm,'').replace(/^export /gm,''));
const bootMake=new Function('ports',`const {loadSettings,updateSettings,getSettingsGeneration,assertSettingsGeneration,getSettingsRecoveryState,createTask,invoke,beginSharedPowerLifecycleReadback,getSharedPowerLifecycle,isSharedPowerLifecycleAdmitted,onSharedPowerLifecycle,sharedPowerOperationKey,sharedPowerWriteScope,window,CustomEvent}=ports;${bootCode};return {setNetworkAccelerationStartup,ensureNetworkAccelerationStartupDefault};`);
const registrationCode=stripTypeScriptTypes(between(front,'export async function createTask(', '// 从 TaskDef.asset').replace('export async','async'));
const admissionCode=stripTypeScriptTypes(between(front,'function taskShellAdmission(', 'export function captureTaskBatchPower('));
const registration=new Function('ports',`const {getTaskDef,join,PC_DIR,fs,resolveAssetAbsolutePath,shell,taskPath,taskExistsAtPath}=ports;${admissionCode}${registrationCode};return createTask;`);
const bootFrontChecks=[];
for(const mode of ['create-and-save','ordinary-rollback','ambiguous-save','queued-old-scope','queued-old-publication','stale-parent-publication','retired-after-apply','cold-first-ready','cold-abort','native-denial-before-register']){
 const ready={known:true,phase:'ready',generation:4,suspendSerial:7,observedNotificationSequence:11,publicationRevision:8,admissionRevision:1,hardwareWritesAllowed:true};
 const deny={...ready,phase:'suspending',hardwareWritesAllowed:false};
 let power=mode.startsWith('cold-')?deny:ready, present=['ordinary-rollback','ambiguous-save','retired-after-apply'].includes(mode)?2:0, enabled=0;
 let releaseRead, releases=0, listener, saved=0, restores=0, events=0, shellCalls=0;
 const scope=s=>s?.known&&s.hardwareWritesAllowed?[s.generation,s.suspendSerial,s.observedNotificationSequence]:null;
 const createTask=registration({getTaskDef:()=>({xml:'task.xml',asset:'task.exe'}),join:(a,b)=>a+b,PC_DIR:'fixture/',fs:{exists:async()=>true},resolveAssetAbsolutePath:x=>x,taskPath:x=>x,taskExistsAtPath:async()=>true,shell:{run:async(program,args,_timeout,_tdp,admission)=>{
  ++shellCalls;assert.equal(program,'schtasks');assert(!args.includes('/F'));
  assert.deepEqual(admission,{expectedPowerGeneration:4,expectedPowerSuspendSerial:7,expectedPowerNotificationSequence:11,expectedPowerPublicationRevision:power.publicationRevision});
  present=enabled=2;return {exitCode:0};
 }}});
 const api=bootMake({loadSettings:async()=>({startupDesired:{}}),getSettingsGeneration:()=>1,assertSettingsGeneration:g=>assert.equal(g,1),getSettingsRecoveryState:()=>({status:'ready'}),createTask,
  getSharedPowerLifecycle:()=>power,isSharedPowerLifecycleAdmitted:s=>!!scope(s),sharedPowerWriteScope:scope,sharedPowerOperationKey:s=>scope(s)&&[...scope(s),s.admissionRevision].join(':'),
  beginSharedPowerLifecycleReadback:()=>v=>{power=v;},onSharedPowerLifecycle:fn=>{listener=fn;fn(power);return()=>{++releases;};},
  window:{dispatchEvent:()=>{++events;}},CustomEvent:class {},
  updateSettings:async(write,_options,admission)=>{
   admission.check();write({startupDesired:{}});assert.deepEqual(admission.powerScope,[4,7,11]);assert.equal(admission.powerPublicationRevision,power.publicationRevision);
   if(mode==='ordinary-rollback')throw Error('settings-before-submit');
   await admission.confirm();++saved;
   if(mode==='ambiguous-save')throw Error('settings-ack-lost');
  },
  invoke:async(cmd,args)=>{
   if(cmd==='power.lifecycle')return mode==='native-denial-before-register'?deny:power;
   assert.equal(cmd,'updateAccel.bootTask');
   if(mode.startsWith('queued-old-')&&!releaseRead)await new Promise(resolve=>{releaseRead=resolve;});
   if('enabled' in args||'restore' in args){assert.deepEqual(args.powerScope,[4,7,11]);assert.equal(args.powerPublicationRevision,power.publicationRevision);}
   if('enabled' in args){enabled=args.enabled?2:0;if(mode==='retired-after-apply')power={...ready,publicationRevision:9};}
   if('restore' in args){++restores;assert.equal(args.expectedPresent,present);assert.equal(args.expectedEnabled,enabled);enabled=args.restore;}
   return {ok:true,present,enabled};
  }});
 if(mode.startsWith('cold-')){
  const controller=new AbortController(), running=api.ensureNetworkAccelerationStartupDefault(controller.signal);
  assert.equal(shellCalls,0);
  if(mode==='cold-abort')controller.abort();else { power=ready;listener(power); }
  await running;assert.equal(releases,1);
 }else if(mode.startsWith('queued-old-')){
  const first=api.setNetworkAccelerationStartup(true),second=api.setNetworkAccelerationStartup(false);
  const both=Promise.allSettled([first,second]);await Promise.resolve();assert(releaseRead);
  power=mode==='queued-old-publication'?{...ready,publicationRevision:9}:{...ready,admissionRevision:2};
  releaseRead();assert((await both).every(r=>r.status==='rejected'),mode);
 }else if(mode==='stale-parent-publication'){
  power={...ready,publicationRevision:9};
  await assert.rejects(api.setNetworkAccelerationStartup(true,{powerScope:[4,7,11],publicationRevision:8,check(){},async confirm(){}}),/电源状态已变化/);
 }else if(mode==='create-and-save')await api.setNetworkAccelerationStartup(true);
 else await assert.rejects(api.setNetworkAccelerationStartup(true));
 const success=mode==='create-and-save'||mode==='cold-first-ready';
 assert.equal(events,success?1:0,mode);
 assert.equal(saved,success||mode==='ambiguous-save'?1:0,mode);
 assert.equal(restores,mode==='ordinary-rollback'?1:0,mode);
 assert.equal(shellCalls,success?1:0,mode);
 if(mode==='retired-after-apply')assert.equal(enabled,2,'submitted task write settles without stale rollback');
 if(mode==='queued-old-publication'){
  await api.setNetworkAccelerationStartup(true);
  assert.equal(shellCalls,1);assert.equal(saved,1);assert.equal(events,1);
 }
 bootFrontChecks.push(mode);
}
const sha=s=>createHash('sha256').update(s).digest('hex');
assert.deepEqual(names.map(name=>fs.readFileSync(path.join(repo,name),'utf8')),sources,'source drift');
const report={pass:true,nativeChecks:nativeResult?.checks.length??0,nativeBootChecks:nativeResult?.bootChecks.length??0,frontChecks,settingsChecks,bootFrontChecks,processApis:frontendOnly?'NOT_RUN':'controlled fixture',frontendPowerAndIpc:'controlled fixture',sourceHashes:Object.fromEntries(names.map((name,i)=>[name,sha(sources[i])]))};
if(!frontendOnly)fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
