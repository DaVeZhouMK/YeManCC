import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import vm from 'node:vm';import {createRequire} from 'node:module';import {pinEarlyStartBuild} from './fixtures/baseline_build_storage.mjs';import {createHash} from 'node:crypto';
const repo=path.resolve(import.meta.dirname,'..'),require=createRequire(path.join(repo,'package.json'));
import {withTrackedMotionOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {createFixtureCaseScratch} from './boot_modes_fixture/harness.mjs';
import {resolveHwinfoInput,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
import {monitorWorkspaceMsvc} from './fixtures/monitor_workspace_msvc.mjs';
const seenOptions=new Set();
for(let i=2;i<process.argv.length;i+=2){
 const flag=process.argv[i],value=process.argv[i+1];
 assert(['--out-dir','--before-gaming-policy','--before-yeman'].includes(flag)&&
   !seenOptions.has(flag)&&value&&!value.startsWith('--'),'Missing, duplicate or unsupported fixture argument');
 seenOptions.add(flag);
 if(flag!=='--out-dir')resolveHwinfoInput(value);
}
const index=process.argv.indexOf('--out-dir');
await withTrackedMotionOutput(path.resolve(repo,'../../..'),index<0?undefined:process.argv[index+1],async (root,keep,spawnSync,terminal)=>{
const scratch=keep?createFixtureCaseScratch(root):null;
const out=scratch?.root??root;
try{
const inputs=['tools/fixtures/baseline_build_storage.mjs','tools/fixtures/hc_reviewed_calibration/toolchain.mjs','native/early_start_service.h','native/steam_native_launch_windows.h','native/steam_launch_path.h','native/boot_mode_platform.h','native/maintenance_registry_receipt.h','native/main.cpp','src/bridge/yeman.ts','src/bridge/bootModes.ts','src/bridge/gamingHomePolicy.ts','src/components/BootModesPanel.vue','tools/early_start_service_selftest.cpp','tools/early_start_service_selftest.mjs'];
const captureHashes=()=>Object.fromEntries(inputs.map(file=>[file,createHash('sha256').update(fs.readFileSync(path.join(repo,file))).digest('hex')]));
const sourceHashes=captureHashes();
const ts=require('typescript'),{transformSync}=require('esbuild'),cases=[];
const check=async(name,run)=>{await run();cases.push({name,pass:true});};
function functionSource(file,name){const source=fs.readFileSync(file,'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);const fn=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);assert(fn,'Missing function '+name);return fn.getText(ast);}
function evaluate(source,bindings={}){const module={exports:{}};vm.runInNewContext(transformSync(source,{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,console,...bindings});return module.exports;}
const bridgeSource=functionSource(path.join(repo,'src/bridge/yeman.ts'),'steamMasterSet');
const ready=()=>({current:()=>true,wire:{powerScope:[7,8,9],powerPublicationRevision:12}});
const bridge=(reply)=>{const calls=[];const fn=evaluate(bridgeSource,{captureBootPreferenceWrite:options=>options,confirmSharedPowerPublication:async permit=>permit.current(),invoke:async(...args)=>{calls.push(args);return typeof reply==='function'?reply():reply;}}).steamMasterSet;return {fn:(on,repair=false,permit=ready())=>fn(on,repair,{},permit),calls};};
await check('Steam startup cannot dispatch under a successor Ready publication',async()=>{const f=bridge({ok:true,enabled:true,service:{ok:true}});await assert.rejects(f.fn(true,false,{...ready(),current:()=>false}),/电源/);assert.equal(f.calls.length,0);});
await check('Steam startup IPC carries the originating publication',async()=>{const f=bridge({ok:true,enabled:false});await f.fn(false);assert.equal(f.calls[0][1].powerPublicationRevision,12);assert.equal(Array.from(f.calls[0][1].powerScope).join(','),'7,8,9');});
await check('Revocation after command commit preserves partial service result',async()=>{const f=bridge({ok:true,enabled:true,service:{ok:false,reason:'service-power-expired'}});await assert.rejects(f.fn(true),/命令已保存.*电源/);assert.equal(f.calls.length,1);});
await check('Late success does not confirm service under a different publication',async()=>{let current=true;const f=bridge(()=>{current=false;return {ok:true,enabled:true,service:{ok:true}};});await assert.rejects(f.fn(true,false,{...ready(),current:()=>current}),/命令已保存.*电源/);assert.equal(f.calls.length,1);});
await check('Steam enable confirms automatic running service with bounded native timeout',async()=>{const f=bridge({ok:true,enabled:true,service:{ok:true,known:true,installed:true,automatic:true,running:true}});await f.fn(true);assert.equal(f.calls.length,1);assert.equal(f.calls[0][0],'steam.startup.set');assert.equal(f.calls[0][2].timeoutMs,6000);});
for(const [reason,error,text] of [['service-missing',1060,/未安装/],['service-enable-failed',5,/权限不足/],['service-start-pending',0,/正在启动/],['service-start-failed',1053,/service-start-failed/]])await check('Service failure remains visible: '+reason,async()=>{const f=bridge({ok:true,enabled:true,service:{ok:false,known:true,installed:reason!=='service-missing',automatic:false,running:false,reason,win32Error:error}});await assert.rejects(f.fn(true),text);});
await check('Old native response without service evidence cannot claim Steam startup success',async()=>{await assert.rejects(bridge({ok:true,enabled:true}).fn(true),/未提供服务检查/);});
await check('Disabling startup accepts missing service and never asks for repair',async()=>{const f=bridge({ok:true,enabled:false});await f.fn(false);assert.equal(f.calls.length,1);assert.equal(f.calls[0][1].enabled,false);});
const policy=evaluate(fs.readFileSync(path.join(repo,'src/bridge/gamingHomePolicy.ts'),'utf8'));
const make=({device=3,startup=0,home='Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App',fail=false}={})=>{
 const values={DeviceForm:device,StartupToGamingHome:startup,GamingHomeApp:home},events=[];
 return {values,events,port:{read:async(_root,_key,name)=>values[name]??null,write:async(root,key,name,value)=>{events.push({op:'write',root,key,name,value});if(fail&&name==='StartupToGamingHome')return false;values[name]=value;return true;},remove:async(root,key,name)=>{events.push({op:'remove',root,key,name});delete values[name];return true;},saveBackup:async(state)=>events.push({op:'backup',state})}};
};
await check('Xbox self-heal backs up then repairs handheld identity and Windows setting',async()=>{const f=make();const result=await policy.setGamingHomeStartup(f.port,true);assert.equal(result.deviceForm,46);assert.equal(result.startupValue,1);assert.equal(f.events[0].op,'backup');assert.deepEqual(f.events.filter(row=>row.op==='write').map(row=>row.name),['DeviceForm','StartupToGamingHome']);assert.equal(result.homeApp,'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App');});
await check('Already repaired Xbox settings are idempotent',async()=>{const f=make({device:46,startup:1});await policy.setGamingHomeStartup(f.port,true);assert.equal(f.events.length,0);});
await check('standalone startup-only disable preserves handheld identity and custom home app',async()=>{const f=make({device:46,startup:1,home:'ArtemShpynov.AnyFSE_by4wjhxmygwn4!App'});const result=await policy.setGamingHomeStartup(f.port,false);assert.equal(result.deviceForm,46);assert.equal(result.startupValue,0);assert.equal(result.homeApp,'ArtemShpynov.AnyFSE_by4wjhxmygwn4!App');assert.deepEqual(f.events.filter(row=>row.op==='write').map(row=>row.name),['StartupToGamingHome']);});
await check('legacy startup toggle is independent of model/support detection and preserves home selection',async()=>{
 const f=make({device:3,startup:0,home:'Custom.Home!App'}),reads=[];const rawRead=f.port.read;
 f.port.read=async(root,key,name)=>{reads.push({root,key,name});assert(['DeviceForm','StartupToGamingHome','GamingHomeApp'].includes(name),'Unexpected hardware eligibility read');return rawRead(root,key,name);};
 await policy.setGamingHomeStartup(f.port,true);assert.equal(f.values.DeviceForm,0x2e);assert.equal(f.values.StartupToGamingHome,1);assert.equal(f.values.GamingHomeApp,'Custom.Home!App');
 f.events.length=0;await policy.setGamingHomeStartup(f.port,false);assert.equal(f.values.DeviceForm,0x2e);assert.equal(f.values.StartupToGamingHome,0);assert.deepEqual(f.events.filter(e=>e.op==='write').map(e=>e.name),['StartupToGamingHome']);
 f.values.DeviceForm=3;await policy.setGamingHomeStartup(f.port,true);assert.equal(f.values.DeviceForm,46);assert.equal(f.values.StartupToGamingHome,1);assert.equal(f.values.GamingHomeApp,'Custom.Home!App');assert(reads.length>0);
});
await check('Failed user setting rolls handheld identity back to its original value',async()=>{const f=make({fail:true});await assert.rejects(policy.setGamingHomeStartup(f.port,true));assert.equal(f.values.DeviceForm,3);assert.equal(f.values.StartupToGamingHome,0);});
await check('Registry inspection is read-only and type-invalid values cannot be repaired blindly',async()=>{const f=make();await policy.readGamingHomeState(f.port);assert.equal(f.events.length,0);const bad=make({startup:'1'});await assert.rejects(policy.setGamingHomeStartup(bad.port,true),/DWORD/);assert.equal(bad.events.length,0);});
// Compatibility: standalone callers omit explicit home selection. Fixed modes are covered below.
await check('legacy repairHandheld option without selection preserves GamingHomeApp',async()=>{for(const device of [null,3,46]){const f=make({device,startup:1,home:'Custom.Home!App'});const result=await policy.setGamingHomeStartup(f.port,false,true);assert.equal(result.deviceForm,46);assert.equal(result.startupValue,0);assert.equal(result.homeApp,'Custom.Home!App');assert(!f.events.some(e=>e.name==='GamingHomeApp'));}});
await check('Steam repair is idempotent for 46/0 and a failed startup write rolls back handheld repair',async()=>{const same=make({device:46,startup:0});await policy.setGamingHomeStartup(same.port,false,true);assert.equal(same.events.length,0);const f=make({device:3,startup:1,fail:true});await assert.rejects(policy.setGamingHomeStartup(f.port,false,true));assert.equal(f.values.DeviceForm,3);assert.equal(f.values.StartupToGamingHome,1);});
const homeWriteSource=functionSource(path.join(repo,'src/bridge/yeman.ts'),'writeGamingHomeStartup');
const homeBridge=()=>{const f=make({device:3,startup:1,home:'Custom.Home!App'});const taskPower={powerScope:[7,8,9],publicationRevision:12,check:()=>{},confirm:async()=>{}};
 const fn=evaluate(homeWriteSource,{gamingHomeWriteTail:Promise.resolve(),gamingHomeRegistry:f.port,setGamingHomeStartup:policy.setGamingHomeStartup,retireLegacyGamingTask:async()=>{},
  captureTaskBatchPower:()=>taskPower,bindScheduledTaskPower:power=>power,saveGamingRegistryBackup:f.port.saveBackup,
  invoke:async(name,args)=>{assert.deepEqual(Array.from(args.powerScope),taskPower.powerScope);assert.equal(args.powerPublicationRevision,taskPower.publicationRevision);if(name==='gamingHome.write')return f.port.write(args.root,args.path,args.name,args.value);assert.equal(name,'gamingHome.delete');return f.port.remove(args.root,args.path,args.name);}}).writeGamingHomeStartup;return {f,fn};};
await check('legacy two-argument Windows bridge callers preserve the existing home without app discovery',async()=>{for(const enabled of [true,false]){const {f,fn}=homeBridge();await fn(enabled,true);assert.equal(f.values.DeviceForm,46);assert.equal(f.values.StartupToGamingHome,enabled?1:0);assert.equal(f.values.GamingHomeApp,'Custom.Home!App');}});
await check('explicit advanced preparation sends silent command repair, ordinary toggle omits repair',async()=>{const f=bridge({ok:true,enabled:true,service:{ok:true,known:true,installed:true,automatic:true,running:true}});await f.fn(true,true);assert.equal(f.calls[0][1].enabled,true);assert.equal(f.calls[0][1].repairCommand,true);const ordinary=bridge({ok:true,enabled:false});await ordinary.fn(false);assert.deepEqual(Object.keys(ordinary.calls[0][1]),['enabled','powerScope','powerPublicationRevision']);});
await check('explicit mode 2/4 selects Xbox and mode 3 selects None immediately, including the screenshot flag-on/home-missing state',async()=>{
 for(const home of [null,'',policy.XBOX_GAMING_HOME_AUMID,'ArtemShpynov.AnyFSE_by4wjhxmygwn4!App'])for(const enabled of [true,false]){
  const f=make({device:3,startup:1,home});const selected=enabled?'xbox':'none';const result=await policy.setGamingHomeStartup(f.port,enabled,true,selected);
  assert.equal(result.deviceForm,46);assert.equal(result.startupValue,enabled?1:0);assert.equal(result.homeApp,enabled?policy.XBOX_GAMING_HOME_AUMID:'');
  assert.equal(f.values.GamingHomeApp,enabled?policy.XBOX_GAMING_HOME_AUMID:'');assert.equal(f.events[0]?.op,'backup');
  const writes=f.events.filter(e=>e.op==='write');if(enabled&&writes.some(e=>e.name==='StartupToGamingHome'))assert(writes.findIndex(e=>e.name==='GamingHomeApp')<writes.findIndex(e=>e.name==='StartupToGamingHome'));
 }
});
await check('explicit Xbox selection precedes enabling startup, and disabling startup precedes selecting None',async()=>{
 const f=make({device:3,startup:0,home:null});await policy.setGamingHomeStartup(f.port,true,true,'xbox');assert.deepEqual(f.events.filter(e=>e.op==='write').map(e=>e.name),['DeviceForm','GamingHomeApp','StartupToGamingHome']);
 f.events.length=0;await policy.setGamingHomeStartup(f.port,false,true,'none');assert.deepEqual(f.events.filter(e=>e.op==='write').map(e=>e.name),['StartupToGamingHome','GamingHomeApp']);
});
await check('explicit home selection is idempotent while standalone startup toggle still preserves an existing home',async()=>{
 const xbox=make({device:46,startup:1,home:policy.XBOX_GAMING_HOME_AUMID});await policy.setGamingHomeStartup(xbox.port,true,true,'xbox');assert.equal(xbox.events.length,0);
 const none=make({device:46,startup:0,home:''});await policy.setGamingHomeStartup(none.port,false,true,'none');assert.equal(none.events.length,0);
 const ordinary=make({home:'Custom.Home!App'});await policy.setGamingHomeStartup(ordinary.port,true);assert.equal(ordinary.values.GamingHomeApp,'Custom.Home!App');
});
await check('all explicit home write failure points roll back only their own attempted values',async()=>{
 for(const failAt of ['DeviceForm','GamingHomeApp','StartupToGamingHome'])for(const partial of [false,true]){
  const f=make({device:3,startup:0,home:null});const write=f.port.write;let failed=false;f.port.write=async(root,key,name,value)=>{if(name===failAt&&!failed){failed=true;if(partial)await write(root,key,name,value);return false;}return write(root,key,name,value);};
  await assert.rejects(policy.setGamingHomeStartup(f.port,true,true,'xbox'),new RegExp(failAt));assert.equal(f.values.DeviceForm,3);assert.equal(f.values.StartupToGamingHome,0);assert.equal(f.values.GamingHomeApp??null,null);
 }
});
await check('None selection failure restores original Xbox home and startup flag',async()=>{
 const f=make({device:46,startup:1,home:policy.XBOX_GAMING_HOME_AUMID});const write=f.port.write;let failed=false;f.port.write=async(root,key,name,value)=>{if(name==='GamingHomeApp'&&value===''&&!failed){failed=true;await write(root,key,name,value);return false;}return write(root,key,name,value);};
 await assert.rejects(policy.setGamingHomeStartup(f.port,false,true,'none'),/GamingHomeApp/);assert.equal(f.values.GamingHomeApp,policy.XBOX_GAMING_HOME_AUMID);assert.equal(f.values.StartupToGamingHome,1);
});
await check('backup and home-type failures stop before mutation; dropped home writes fail readback',async()=>{
 const backup=make({home:''});backup.port.saveBackup=async()=>{throw Error('backup-failed');};await assert.rejects(policy.setGamingHomeStartup(backup.port,true,true,'xbox'),/backup-failed/);assert.equal(backup.events.length,0);
 const bad=make({home:17});await assert.rejects(policy.setGamingHomeStartup(bad.port,true,true,'xbox'),/GamingHomeApp/);assert.equal(bad.events.length,0);
 const dropped=make({device:46,startup:1,home:''});dropped.port.write=async()=>true;await assert.rejects(policy.setGamingHomeStartup(dropped.port,true,true,'xbox'),/GamingHomeApp/);
});
await check('failure rollback preserves a concurrent home owner instead of restoring stale Xbox selection',async()=>{
 const f=make({device:3,startup:0,home:'Old.Home!App'});const write=f.port.write;f.port.write=async(root,key,name,value)=>{if(name==='StartupToGamingHome'&&value===1){f.values.GamingHomeApp='Concurrent.Home!App';return false;}return write(root,key,name,value);};
 await assert.rejects(policy.setGamingHomeStartup(f.port,true,true,'xbox'));assert.equal(f.values.GamingHomeApp,'Concurrent.Home!App');assert.equal(f.values.DeviceForm,3);assert.equal(f.values.StartupToGamingHome,0);
});
await check('real Windows bridge forwards explicit Xbox/None selection through serialized immediate preparation',async()=>{
 const {f,fn}=homeBridge();await Promise.all([fn(true,true,'xbox'),fn(false,true,'none'),fn(true,true,'xbox')]);assert.equal(f.values.GamingHomeApp,policy.XBOX_GAMING_HOME_AUMID);assert.equal(f.values.StartupToGamingHome,1);
});
const previousPolicyIndex=process.argv.indexOf('--before-gaming-policy');let homeSelectionNegative=null;
if(previousPolicyIndex>=0){
 const old=evaluate(fs.readFileSync(path.resolve(process.argv[previousPolicyIndex+1]),'utf8'));
 const f=make({device:46,startup:1,home:''});await old.setGamingHomeStartup(f.port,true,true,'xbox');
 await assert.rejects(async()=>assert.equal(f.values.GamingHomeApp,policy.XBOX_GAMING_HOME_AUMID));
 homeSelectionNegative={pass:true,oldStartupOnlyImplementationRejected:true,oldHome:f.values.GamingHomeApp};
}
// Old bridge is a semantic negative: it must accept the same failed service reply.
const before=process.argv.indexOf('--before-yeman');let bridgeNegative=null;
if(before>=0){const old= functionSource(path.resolve(process.argv[before+1]),'steamMasterSet');let accepted=false;await evaluate(old,{invoke:async()=>({ok:true,enabled:true,service:{ok:false,known:true,installed:false,reason:'service-missing'}})}).steamMasterSet(true).then(()=>accepted=true);assert(accepted,'Expected previous bug to accept missing service');bridgeNegative={detected:true,previousIncorrectlyAcceptedMissingService:true};}
const main=fs.readFileSync(path.join(repo,'native/main.cpp'),'utf8'),setAt=main.indexOf('ipc_on("steam.startup.set"'),setEnd=main.indexOf('ipc_on("steam.uiState"',setAt),setter=main.slice(setAt,setEnd),getAt=main.indexOf('ipc_on("steam.startup.get"'),getter=main.slice(getAt,setAt);
const trackedRepair = 'ymcc::maintenance::repairEarlyStartService(';
assert(setter.includes('enabled?'+trackedRepair));assert(setter.includes('):ymcc::earlystart::read()'));assert(!getter.includes(trackedRepair));assert(!getter.includes('repair()'));assert(setter.includes('g_aiFanMockSession.isolated'));
const ordered=['captureTdpPowerPublication(args,power)','observeSharedPowerRevocation(power)','powerPublicationCurrent(&readSharedSystemPower,power)','!enabled || ymcc::earlystart::launchFilePresent(POWER_CONTROL_DIR)','if(enabled&&(!ymcc::earlystart::available()||!commandCurrent()))','startup.set(enabled,args.value("repairCommand",false),commandCurrent)',trackedRepair, '},commandCurrent):ymcc::earlystart::read()'];
let position=-1;for(const anchor of ordered){position=setter.indexOf(anchor,position+1);assert(position>=0,'Missing ordered startup proof: '+anchor);}
const bootSource=path.join(repo,'src/bridge/bootModes.ts');
assert.match(functionSource(bootSource,'chooseBootMode'),/return prepareBootSelection\(id, document, enabled, source\)/);
assert.match(functionSource(bootSource,'resetBootModeBanks'),/await prepareBootSelection\('global',\s*state.document,\s*false,\s*state.initialSource,\s*true\)/);
const manualChoose=functionSource(bootSource,'prepareBootSelection');
const autoClaim=functionSource(path.join(repo,'src/bridge/bootModes.ts'),'restoreSelectedBootMode');
const captureAt=manualChoose.indexOf('const preparationPower = captureSharedPowerPublicationPermit();');
assert(captureAt>=0&&captureAt<manualChoose.indexOf('return serialized('));
assert.match(manualChoose,/steamMasterSet\(on, !reset, [^\n]+, preparationPower\)/);
assert.match(autoClaim,/steamMasterSet\(enabled, false, [^\n]+, power\)/);
assert.doesNotMatch(autoClaim,/steamMasterSet\(enabled, true,/);
const {vc,env}=monitorWorkspaceMsvc(out);
env.INCLUDE+=';'+path.join(repo,'deps/json');
const original=fs.readFileSync(path.join(repo,'native/early_start_service.h'),'utf8');let cpp=fs.readFileSync(path.join(repo,'tools/early_start_service_selftest.cpp'),'utf8');
const startupHeader=fs.readFileSync(path.join(repo,'native/steam_native_launch_windows.h'),'utf8');
const startupNamespace=[...startupHeader.matchAll(/^namespace ymcc::steamlaunch \{/gm)];
const startupEnd=[...startupHeader.matchAll(/^class WindowsPorts \{/gm)];
assert.equal(startupNamespace.length,1,'Unique Startup namespace');
assert.equal(startupEnd.length,1,'Unique WindowsPorts boundary');
assert(startupNamespace[0].index<startupEnd[0].index,'Startup must precede WindowsPorts');
const launchPathHeader=JSON.stringify(path.join(repo,'native/steam_launch_path.h').replaceAll('\\','/'));
const startupPrefix='#include '+launchPathHeader+'\n'+startupHeader.slice(startupNamespace[0].index,startupEnd[0].index)+'\n}\n';
const getterBody=getter.slice(getter.indexOf('-> json {')+'-> json {'.length,getter.lastIndexOf('});'));
assert.equal(getterBody.split('startup(POWER_CONTROL_DIR);').length,2);assert.equal(getterBody.split('ymcc::earlystart::read()').length,2);
const adaptedGetter=getterBody.replace('startup(POWER_CONTROL_DIR);','startup(LR"(C:\\SOFT\\YeMan\\PowerControl)",LR"(C:\\fixture\\YeManCC.exe)",fixtureStartupProfile);')
 .replace('ymcc::earlystart::read()','fixtureEarlyStartState()')
 .replaceAll('POWER_CONTROL_DIR','fixturePowerControl');
const getterFixture='static std::wstring fixtureStartupProfile,fixturePowerControl;\nstatic nlohmann::json fixtureEarlyStartState(){return {{"known",true},{"installed",false},{"automatic",false},{"running",false}};}\nstatic nlohmann::json fixtureStartupGet(const nlohmann::json& args){'+adaptedGetter+'}\n';
fs.writeFileSync(path.join(out,'getter-adaptation.json'),JSON.stringify({productionBodySha256:createHash('sha256').update(getterBody).digest('hex'),adaptedBodySha256:createHash('sha256').update(adaptedGetter).digest('hex'),changes:['Own test profile and executable/root parameters only','Memory-only service observation terminal'],productionBody:getterBody,adaptedBody:adaptedGetter},null,2));
const guardAt=setter.indexOf('const auto commandCurrent=');
const guardEnd=setter.indexOf('const auto writeStartup=',guardAt);
assert(guardAt>=0&&guardEnd>guardAt);
const commandGuard=setter.slice(guardAt,guardEnd);
assert.equal(commandGuard.split('POWER_CONTROL_DIR').length,2);
const startupFixture=String.raw`
#include <fstream>
namespace {
void advancedStartupCases(){
 namespace fs=std::filesystem;using ymcc::steamlaunch::Startup;
 const auto root=fs::current_path()/L"owned-startup-fixture";fs::create_directories(root);
 struct Cleanup{fs::path p;~Cleanup(){std::error_code ec;fs::remove_all(p,ec);}}cleanup{root};
 const auto a=root/L"profile-a",b=root/L"profile-b";fs::create_directories(a);fs::create_directories(b);
 fixtureStartupProfile=a.wstring();
 const auto powerRoot=root/L"power",bat=powerRoot/L"YeManSteam.bat";
 fs::create_directories(powerRoot);fixturePowerControl=powerRoot.wstring();
 const auto rpcAbsent=fixtureStartupGet(nlohmann::json::object());
 const auto batReady=[](){return fixtureStartupGet(nlohmann::json::object()).value("launchFilePresent",false);};
 check(!batReady(),"absent launch BAT cannot be ready");
 fs::create_directory(bat);
 check(!batReady(),"directory cannot stand in for launch BAT");
 fs::remove(bat);
 {std::ofstream empty(bat);}
 check(!batReady(),"empty launch BAT cannot be ready");
 {std::ofstream valid(bat);valid<<"@rem fixture only";}
 check(batReady(),"nonempty fixed launch BAT observed without execution");
 fs::remove(bat);
 check(!batReady(),"deleted launch BAT invalidates previous readiness");
 const auto guardedProfile=root/L"guarded";fs::create_directories(guardedProfile);
 const auto& POWER_CONTROL_DIR=fixturePowerControl;
 Startup guarded(POWER_CONTROL_DIR,L"fixture",guardedProfile.wstring());
 bool enabled=true,removeOnCommit=false;
 int calls=0;
 const auto current=[&]{
   if(++calls==2&&removeOnCommit)fs::remove(bat);
   return true;
 };
 ${commandGuard}
 check(!guarded.set(enabled,true,commandCurrent)&&fs::is_empty(guardedProfile),"missing launch BAT prevents an enable");
 {std::ofstream valid(bat);valid<<"@rem fixture only";}
 removeOnCommit=true;calls=0;
 check(!guarded.set(enabled,true,commandCurrent)&&calls==2&&fs::is_empty(guardedProfile),"BAT loss during staging cannot publish a command");
 {std::ofstream valid(bat);valid<<"@rem fixture only";}
 removeOnCommit=false;
 check(guarded.set(enabled,true,commandCurrent)&&guarded.authorized(),"present launch BAT allows owned command");
 fs::remove(bat);enabled=false;
 check(guarded.set(enabled,false,commandCurrent)&&fs::is_empty(guardedProfile),"missing launch BAT never blocks disable");
 check(rpcAbsent["known"]==true&&rpcAbsent["file"]["exists"]==false&&rpcAbsent["service"]["installed"]==false,"actual startup getter returns owned file and independent service observations");
 bool invalidRejected=false;try{fixtureStartupGet(nlohmann::json::array());}catch(const std::exception&){invalidRejected=true;}
 check(invalidRejected,"actual startup getter rejects invalid RPC arguments");
 const std::wstring expected=L"\"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.bat\"\r\n";
 Startup first(L"C:\\SOFT\\YeMan\\PowerControl",L"C:\\fixture\\YeManCC.exe",a.wstring());
 std::wstring text;check(first.read(text)&&text.empty(),"absent advanced command is an empty owned profile observation");
 check(!first.set(true,true,[]{return false;})&&!fs::exists(first.file),"revoked origin cannot create earlystart");
 unsigned permissionChecks=0;
 check(!first.set(true,true,[&]{return ++permissionChecks==1;})&&permissionChecks==2&&fs::is_empty(a),"revocation before replacement removes the staged file");
 check(first.set(true,true)&&first.read(text)&&text==expected&&first.authorized(),"actual earlystart file contains exactly quoted original BAT with CRLF");
 permissionChecks=0;
 check(!first.set(false,true,[&]{return ++permissionChecks==1;})&&permissionChecks==2&&first.read(text)&&text==expected,"revocation before delete preserves the existing command");
 for(bool enable:{false,true}){
  const std::wstring peer=L"C:\\Tools\\ChangedWhileSaving.exe\r\n";
  unsigned calls=0;
  check(!first.set(enable,true,[&]{
   if(++calls==2)return ymcc::steamlaunch::writeText(first.file,peer);
   return true;
  })&&calls==2&&first.read(text)&&text==peer,"late peer command survives mode change");
  check(ymcc::steamlaunch::writeText(first.file,expected),"reset owned command for next race");
 }
 Startup second(L"C:\\SOFT\\YeMan\\PowerControl",L"C:\\fixture\\YeManCC.exe",b.wstring());
 check(second.read(text)&&text.empty()&&first.file!=second.file,"profile belongs to current passed account, never hardcoded developer profile");
 check(ymcc::steamlaunch::writeText(first.file,L"C:\\Tools\\Previous.exe\r\n")&&!first.set(true)&&first.read(text)&&text==L"C:\\Tools\\Previous.exe\r\n","ordinary toggle retains custom-command protection");
 check(!first.set(false,false)&&first.read(text)&&text==L"C:\\Tools\\Previous.exe\r\n","automatic disable retains unrelated command without backup or deletion");
 check(first.set(true,true)&&first.read(text)&&text==expected,"explicit mode repair replaces stale advanced command without confirmation");
 unsigned backups=0;bool content=false;for(const auto& file:fs::directory_iterator(a)){if(file.path().filename().wstring().rfind(L".earlystart.ymcc-before-",0)==0){++backups;std::wstring value;content=ymcc::steamlaunch::readText(file.path(),value)&&value==L"C:\\Tools\\Previous.exe\r\n";}}
 check(backups==1&&content,"exact previous advanced command is backed up before repair");
 check(first.set(true,true)&&first.read(text)&&text==expected,"repeated explicit preparation keeps exact canonical BAT");
 check(ymcc::steamlaunch::writeText(first.file,L"C:\\Tools\\OldBoot.bat\r\n")&&first.set(false,true)&&first.read(text)&&text.empty(),"explicit Xbox-only preparation backs up and clears an unknown old BAT command");
 unsigned repairedBackups=0;for(const auto& file:fs::directory_iterator(a))if(file.path().filename().wstring().rfind(L".earlystart.ymcc-before-",0)==0)++repairedBackups;
 check(repairedBackups==2,"explicit enable and disable repairs each retain the prior command");
 check(first.set(false)&&first.read(text)&&text.empty()&&!first.authorized(),"Xbox-only clears own earlystart command without running BAT");
 check(ymcc::steamlaunch::writeText(first.file,L"\"C:\\SOFT\\YeMan\\PowerControl\\YeManSteam.vbs\"\r\n")&&first.set(true,true)&&first.read(text)&&text==expected,"recognized older VBS entry migrates back to original BAT");
 check(first.set(false,false)&&!fs::exists(first.file),"automatic disable still removes the recognized YMCC command");
 check(first.set(true,false)&&first.read(text)&&text==expected,"automatic enable still repairs absent YMCC command");
 check(fs::exists(first.file)&&!fs::exists(second.file),"only owned fixture profile is written; second profile remains untouched");
 const auto absent=second.observation();
 check(absent["known"]==true&&absent["enabled"]==false&&absent["file"]["exists"]==false&&absent["file"]["bytes"]==0,"absent file is distinguished from an existing empty command");
 auto observed=first.observation();
 check(observed["file"]["canonical"]==true&&observed["file"]["encoding"]=="utf-8"&&observed["file"]["bytes"]==expected.size(),"canonical command reports exact UTF8 byte length and CRLF");
 const auto rpcCanonical=fixtureStartupGet(nlohmann::json::object());
 check(rpcCanonical["file"]==observed["file"]&&rpcCanonical["enabled"]==true&&rpcCanonical["service"]["installed"]==false,"actual getter cannot turn canonical command into ready service proof");
 check(ymcc::steamlaunch::writeText(second.file,L""),"owned empty file preparation");
 const auto empty=second.observation();check(empty["known"]==true&&empty["enabled"]==false&&empty["file"]["exists"]==true&&empty["file"]["bytes"]==0,"empty file is not absent preparation proof");
 check(ymcc::steamlaunch::writeText(first.file,first.command),"owned missing CRLF command preparation");
 observed=first.observation();check(observed["enabled"]==true&&observed["file"]["canonical"]==false,"recognized command without exact CRLF is not canonical proof");
 check(first.set(true,true),"restore canonical file before exclusive handle check");
 HANDLE held=CreateFileW(first.file.c_str(),GENERIC_READ,0,nullptr,OPEN_EXISTING,FILE_ATTRIBUTE_NORMAL,nullptr);
 check(held!=INVALID_HANDLE_VALUE,"own file exclusive handle acquired");const auto unavailable=first.observation();CloseHandle(held);
 check(unavailable["known"]==false&&unavailable["file"]["known"]==false&&unavailable["file"]["exists"].is_null()&&unavailable["file"]["bytes"].is_null(),"sharing failure is unknown and never false absence");
 check(ymcc::steamlaunch::writeText(first.file,L"C:\\Tools\\Other.exe\r\n"),"owned conflicting command preparation");
 observed=first.observation();check(observed["known"]==true&&observed["conflict"]==true&&observed["file"]["canonical"]==false,"custom command has explicit conflict without returning its content");
 const auto c=root/L"profile-c";fs::create_directories(c/L".earlystart");Startup directory(L"C:\\SOFT\\YeMan\\PowerControl",L"C:\\fixture\\YeManCC.exe",c.wstring());
 check(directory.observation()["known"]==false,"directory command target remains unreadable");
 const auto d=root/L"profile-d";fs::create_directories(d);
 Startup raced(L"C:\\SOFT\\YeMan\\PowerControl",L"C:\\fixture\\YeManCC.exe",d.wstring());
 unsigned requests=0;
 check(!raced.set(true,true,[&]{
  if(++requests==2)return ymcc::steamlaunch::writeText(raced.file,L"");
  return true;
 })&&fs::exists(raced.file)&&fs::file_size(raced.file)==0,"new empty command is distinct from absent at commit");
 for(bool enable:{false,true}){
  {std::ofstream broken(raced.file,std::ios::binary);broken.put(char(0xff));}
  unsigned calls=0;
  const std::wstring replacement=L"Other app\r\n";
  check(!raced.set(enable,true,[&]{
   if(++calls==3)return ymcc::steamlaunch::writeText(raced.file,replacement);
   return true;
  })&&calls==3&&raced.read(text)&&text==replacement,"repair cannot discard a newer command after preserving malformed bytes");
 }
 unsigned rawBackups=0;
 for(const auto& item:fs::directory_iterator(d))if(item.path().filename().wstring().rfind(L".earlystart.ymcc-before-",0)==0){
  std::ifstream raw(item.path(),std::ios::binary);
  if(raw.get()==255&&raw.get()==EOF)++rawBackups;
 }
 check(rawBackups==2,"both failed repairs preserved exact malformed bytes");
}
}
`;
cpp=cpp.replace('int main()', '#include <filesystem>\n#include <vector>\n#include <array>\n#include <cstring>\n#include <algorithm>\n#include <cwctype>\n#include <shlobj.h>\n'+startupPrefix+getterFixture+startupFixture+'\nint main()').replace('int main(){try{','int main(){try{advancedStartupCases();');
const native=[];
for(const [name,header,expected] of [['current',original,true],['negative-no-auto',original.replace('if(result.state.startType!=SERVICE_AUTO_START){','if(false){'),false],['negative-no-start',original.replace('if(result.state.status==SERVICE_STOPPED){','if(false){'),false]]){
 const dir=path.join(out,name);fs.mkdirSync(dir,{recursive:true});const h=path.join(dir,'early_start_service.h');fs.writeFileSync(h,header);const source=cpp.replace('"../native/early_start_service.h"',JSON.stringify(h.replaceAll('\\','/'))).replace('"../native/boot_mode_platform.h"',JSON.stringify(path.join(repo,'native/boot_mode_platform.h').replaceAll('\\','/')));const file=path.join(dir,'consumer.cpp'),exe=path.join(dir,'consumer.exe');fs.writeFileSync(file,source);
 const compile=spawnSync(vc,['/nologo','/EHsc','/std:c++20','/utf-8','/W4','/DNOMINMAX','/DUNICODE','/D_UNICODE',file,'/Fo'+path.join(dir,'consumer.obj'),'/Fe'+exe,'/link','Advapi32.lib','User32.lib','Shell32.lib','Ole32.lib'],{cwd:dir,env,windowsHide:true,encoding:'utf8',timeout:45000});fs.writeFileSync(path.join(dir,'build.log'),(compile.stdout||'')+(compile.stderr||''));assert.equal(compile.status,0,compile.stdout+compile.stderr);
 const artifacts=pinEarlyStartBuild(dir);
 artifacts.releaseObject();
 const run=spawnSync(exe,[],{cwd:dir,env,windowsHide:true,encoding:'utf8',timeout:10000});fs.writeFileSync(path.join(dir,'result.log'),(run.stdout||'')+(run.stderr||''));assert.ifError(run.error);assert.notEqual(run.status,null);assert.equal(run.status===0,expected,name+' unexpected result '+run.stdout+run.stderr);if(!expected)assert.match(run.stderr,/disabled stopped service becomes automatic and running/);artifacts.retire(false);native.push({name,pass:expected?run.status===0:run.status!==0,negative:!expected});
}
assert.deepEqual(captureHashes(),sourceHashes,'Early start source drift');
const nativeOutput=fs.readFileSync(path.join(out,'current/result.log'),'utf8'),countLine=nativeOutput.trim().split(/\r?\n/).findLast(line=>line.startsWith('{'));
const nativeCount=JSON.parse(countLine);assert.equal(nativeCount.pass,true);assert.equal(nativeOutput.split(/\r?\n/).filter(line=>line.startsWith('PASS ')).length,nativeCount.passed);
const result={pass:true,cases,native,nativeCount,bridgeNegative,homeSelectionNegative,sourceHashes,scope:'actual native service policy plus compiled Win32 adapter; memory service/registry/IPC terminals; no real services, registry, applications or keyboard input executed'};if(keep)fs.writeFileSync(path.join(root,'RESULT.json'),monitorReportJson(result),{flag:'wx'});console.log(JSON.stringify({pass:true,bridgeAndRegistryCases:cases.length,nativeCases:nativeCount.passed,negativeCases:native.filter(row=>row.negative).length+(bridgeNegative?1:0)}));

}finally{
 if(scratch&&terminal()){
  try{
   for(const name of ['getter-adaptation.json',...['current','negative-no-auto','negative-no-start'].flatMap(n=>[n+'/build.log',n+'/result.log'])]){
    const source=path.join(out,name);
    if(!fs.existsSync(source))continue;
    assert(fs.statSync(source).size<=1024*1024,'Early-start diagnostic exceeds 1 MiB');
    const dest=path.join(root,name);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.copyFileSync(source,dest,fs.constants.COPYFILE_EXCL);
   }
  }finally{scratch.remove();}
 }
}
});
