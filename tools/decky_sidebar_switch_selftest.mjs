import { task } from './fixtures/decky_task_paths.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
const root=path.resolve(import.meta.dirname,'..');
const require=createRequire(path.join(root,'package.json'));const {transformSync}=require('esbuild');
const source=fs.readFileSync(path.join(root,'src/views/SteamView.vue'),'utf8');
const start=source.indexOf('function acceptDeckyState(');const end=source.indexOf('onMounted(() => {',start);
const fragment=source.slice(start,source.indexOf('const deckyConnection',start))+
  source.slice(source.indexOf('async function setDeckyEnabled(',start),end)+'\nexport {acceptDeckyState,setDeckyEnabled};';
const bridgeCode=transformSync(fs.readFileSync(path.join(root,'src/bridge/deckySidebar.ts'),'utf8'),{loader:'ts',format:'cjs'}).code;
function loadBridge(ipc={},power={}){const module={exports:{}};vm.runInNewContext(bridgeCode,{module,exports:module.exports,Error,require:name=>name==='./ipc'?ipc:power});return module.exports;}
const bridge=loadBridge();
function fixture(){let resolve,reject,calls=0,diagnostics=0,revision=1;const pending=new Promise((yes,no)=>{resolve=yes;reject=no;});const notices=[];
const module={exports:{}};const context=vm.createContext({module,exports:module.exports,deckyState:{value:{enabled:false,revision:10}},deckyRepairMessage:{value:null},deckyBusy:{value:false},deckyViewEpoch:1,
captureSharedPowerPublicationPermit:()=>{const captured=revision;return captured ? {wire:{powerScope:[7,8,9],powerPublicationRevision:captured},current:()=>revision===captured} : null;},
deckySidebar:{setEnabled:()=>{calls++;return pending;},environment:async()=>{diagnostics++;return null;}},deckySidebarSetupFailure:bridge.deckySidebarSetupFailure,showNotice:m=>notices.push(m)});
vm.runInContext(transformSync(fragment,{loader:'ts',format:'cjs'}).code,context);return {api:module.exports,context,resolve,reject,notices,count:()=>calls,diagnostics:()=>diagnostics,power:value=>{revision=value;}};}
const cases=[];
async function check(name,fn){try{await fn();cases.push({name,status:'passed'});}catch(error){cases.push({name,status:'failed',error:String(error)});}}
await check('older native state ignored',()=>{const f=fixture();f.api.acceptDeckyState({enabled:true,revision:9});assert.equal(f.context.deckyState.value.enabled,false);});
await check('newer native state accepted',()=>{const f=fixture();f.api.acceptDeckyState({enabled:true,revision:11});assert.equal(f.context.deckyState.value.enabled,true);});
await check('pending setting blocks duplicate invokes',async()=>{const f=fixture();let feedback=0;const p=f.api.setDeckyEnabled(true,()=>feedback++);await f.api.setDeckyEnabled(false);assert.equal(f.count(),1);assert.equal(f.context.deckyState.value.enabled,false);f.resolve({enabled:true,revision:11});await p;assert.equal(f.context.deckyState.value.enabled,true);assert.equal(f.context.deckyBusy.value,false);assert.equal(feedback,1);});
await check('save failure keeps old preference and gives error',async()=>{const f=fixture();const p=f.api.setDeckyEnabled(true);f.reject(new Error('mock save failed'));await p;assert.equal(f.context.deckyState.value.enabled,false);assert.match(f.notices[0],/设置失败/);assert.equal(f.context.deckyBusy.value,false);});
await check('late reply after unmount does not update new view',async()=>{const f=fixture();const p=f.api.setDeckyEnabled(true);f.context.deckyViewEpoch++;f.resolve({enabled:true,revision:11});await p;assert.equal(f.context.deckyState.value.enabled,false);});
await check('late failure after unmount does not create notification timer',async()=>{const f=fixture();const p=f.api.setDeckyEnabled(true);f.context.deckyViewEpoch++;f.reject(new Error('late'));await p;assert.equal(f.notices.length,0);});
await check('suspended ON sends no IPC',async()=>{const f=fixture();f.power(0);const p=f.api.setDeckyEnabled(true,()=>{});f.resolve({enabled:true,revision:11});await p;assert.equal(f.count(),0);});
await check('confirmed ON reply cannot cross a same-generation publication',async()=>{const f=fixture();let feedback=0;const p=f.api.setDeckyEnabled(true,()=>feedback++);f.resolve({enabled:true,revision:11});f.power(2);await p;assert.deepEqual([f.context.deckyState.value.enabled,feedback,f.context.deckyBusy.value],[false,0,false]);});
await check('late ON failure cannot diagnose under a successor publication',async()=>{const f=fixture();const p=f.api.setDeckyEnabled(true);f.power(2);f.reject(new Error('mock save failed'));await p;assert.deepEqual([f.diagnostics(),f.notices.length],[0,0]);});
await check('ON diagnostic reply is fenced at the final page consumer',async()=>{const f=fixture();f.context.deckySidebar.environment=async()=>{f.power(2);return null;};const p=f.api.setDeckyEnabled(true);f.reject(new Error('mock save failed'));await p;assert.equal(f.notices.length,0);});
for(const [name,initial,final] of [['suspended',0,0],['late',1,2]])await check(`${name} OFF accepts committed disable silently`,async()=>{const f=fixture();f.context.deckyState.value.enabled=true;f.power(initial);let feedback=0;const p=f.api.setDeckyEnabled(false,()=>feedback++);f.power(final);f.resolve({enabled:false,revision:11});await p;assert.deepEqual([f.count(),f.context.deckyState.value.enabled,feedback],[1,false,0]);});
await check('late OFF does not overwrite a newer owner',async()=>{const f=fixture();const p=f.api.setDeckyEnabled(false,()=>assert.fail('feedback'));f.api.acceptDeckyState({enabled:true,revision:12});f.power(2);f.resolve({enabled:false,revision:11});await p;assert.equal(f.context.deckyState.value.enabled,true);});
function wireFixture(){let revision=1;const calls=[];
const fact=()=>({known:true,generation:7,suspendSerial:8,observedNotificationSequence:9,publicationRevision:revision});
const original={wire:{powerScope:[7,8,9],powerPublicationRevision:1},current:()=>revision===1};
const {deckySidebar}=loadBridge({invoke:async(name,args)=>{calls.push([name,JSON.parse(JSON.stringify(args))]);return name==='power.lifecycle'?fact():{enabled:args.enabled};}},
  {getSharedPowerLifecycle:fact,sharedPowerWriteScope:()=>[7,8,9],sharedPowerOperationKey:()=> '7:8:9:0',isSharedPowerLifecycleAdmitted:()=>true,beginSharedPowerLifecycleReadback:()=>()=>{}});
return {deckySidebar,calls,original,power:value=>{revision=value;}};}
await check('ON and diagnostics carry the original Ready on the wire and confirm it',async()=>{const f=wireFixture();await f.deckySidebar.setEnabled(true,{},f.original);await f.deckySidebar.environment(f.original);assert.deepEqual(f.calls,[['deckySidebar.setEnabled',{enabled:true,...f.original.wire}],['power.lifecycle',{}],['deckySidebar.environment',f.original.wire],['power.lifecycle',{}]]);});
await check('revoked original blocks both bridge effects even with successor Ready',async()=>{const f=wireFixture();f.power(2);await assert.rejects(f.deckySidebar.setEnabled(true,{},f.original),/DECKY_ENABLE_POWER_EXPIRED/);await assert.rejects(f.deckySidebar.environment(f.original),/DECKY_ENVIRONMENT_POWER_EXPIRED/);assert.deepEqual(f.calls,[]);});
await check('OFF bridge sends no Ready fields or confirmation',async()=>{const f=wireFixture();f.power(0);await f.deckySidebar.setEnabled(false,{},f.original);assert.deepEqual(f.calls,[['deckySidebar.setEnabled',{enabled:false}]]);});
const failures=cases.filter(result=>result.status==='failed');
fs.writeFileSync(path.resolve(task,'validation/STEAM-SIDEBAR-SWITCH-SELFTEST.json'),JSON.stringify({project:'YMCC Decky 侧边栏',cases:cases.length,results:cases,realPreferenceWrites:false},null,2));console.log(`Sidebar switch tests: ${cases.length-failures.length}/${cases.length}`);
if(failures.length){console.error(failures);process.exitCode=1;}
