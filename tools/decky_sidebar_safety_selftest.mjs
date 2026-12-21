// Execute the actual bridge with IPC replaced. Native fault presentation is covered by the owner fixture.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const root=path.resolve(import.meta.dirname,'..'),req=createRequire(path.join(root,'package.json')),{transformSync,buildSync}=req('esbuild'),listeners=new Set(),calls=[],cases=[];
const option=name=>{
 const indices=process.argv.flatMap((value,index)=>value===name?[index]:[]);
 assert(indices.length<=1,'Duplicate '+name);
 if(!indices.length)return null;
 const value=process.argv[indices[0]+1];
 assert(typeof value==='string'&&value.trim()&&!value.startsWith('--'),'Missing or empty '+name);
 return value;
};
const bridgeOption=option('--bridge-source'),selected=option('--case');
const artifactRoot=process.env.YMCC_DECKY_ARTIFACT_ROOT;
let receiptPath;
if(artifactRoot!==undefined){
 assert(artifactRoot.trim(),'Decky safety artifact root must not be blank');
 receiptPath=path.resolve(artifactRoot,'SAFETY-NOTIFICATION.json');
 assert(!fs.lstatSync(receiptPath,{throwIfNoEntry:false}),'Decky safety receipt already exists');
}
const bridgeSource=bridgeOption===null?path.join(root,'src/bridge/deckySidebar.ts'):path.resolve(bridgeOption);
const ready={phase:'ready',known:true,hardwareWritesAllowed:true,generation:4,suspendSerial:7,observedNotificationSequence:9,publicationRevision:11,admissionRevision:1};
const stamp={powerScope:[4,7,9],powerPublicationRevision:11};
let live={...ready},nativeFact={...ready},onRequest;
const powers={exports:{}};
const sourcePower=fs.readFileSync(path.join(root,'src/bridge/powerLifecycleState.ts'),'utf8');
const fnSlice=sourcePower.slice(sourcePower.indexOf('export function isSharedPowerLifecycleAdmitted('),sourcePower.indexOf('type Listener='));
vm.runInNewContext(transformSync(fnSlice,{loader:'ts',format:'cjs'}).code,{module:powers,exports:powers.exports});
const module={exports:{}};vm.runInNewContext(transformSync(fs.readFileSync(bridgeSource,'utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,Error,structuredClone,require:name=>{
 if(name==='./powerLifecycleState')return {...powers.exports,getSharedPowerLifecycle:()=>live,beginSharedPowerLifecycleReadback:({confirmReady})=>{assert.equal(confirmReady,true);return ()=>{};}};
 assert.equal(name,'./ipc');return {invoke:async (...v)=>{calls.push(v);const result=await onRequest?.(...v);return v[0]==='power.lifecycle'?nativeFact:result??true;},on:(event,fn)=>{assert.equal(event,'deckySidebar.updated');listeners.add(fn);return()=>listeners.delete(fn);}};
}});
const preferences={exports:{}};vm.runInNewContext(buildSync({entryPoints:[path.join(root,'src/bridge/bootModeGlobalPreferences.ts')],bundle:true,write:false,platform:'browser',format:'cjs'}).outputFiles[0].text,{module:preferences,exports:preferences.exports,structuredClone,TextEncoder,TextDecoder});
const registered=[];
const api=module.exports,check=(name,fn)=>registered.push({name,fn});
check('the renderer has no second safety notification owner',()=>{
 assert.equal(api.startDeckySafetyNotifications,undefined);assert.equal(listeners.size,0);assert.equal(calls.length,0);
});
check('network/plugin/unknown reasons cannot show global safety closure',()=>{for(const reason of ['HTTP-429','plugin-error','live-debug-unavailable',undefined])assert.equal(api.deckySidebarSafetyReason(reason),'');});
check('disabled fatal state retains the YMCC upgrade action',()=>assert.match(api.deckySidebarSafetyReason('decky-render-failed'),/致命渲染错误.*已自动关闭.*更新 YMCC/));
check('disabled state description retains reason when opening settings later',()=>assert.match(api.deckySidebarDescription({enabled:false,reason:'decky-render-failed'}),/已自动关闭/));
check('startup error reports possible Steam incompatibility without claiming proof',()=>assert.match(api.deckySidebarSafetyReason('decky-frontend-incompatible'),/可能与当前 Steam 不兼容/));
check('repeated process crashes advise inspecting plugins as well as updating YMCC',()=>assert.match(api.deckySidebarSafetyReason('loader-crash-loop'),/最近安装的插件.*更新 YMCC/));
check('explicit off without fault keeps normal opt-in description',()=>assert.match(api.deckySidebarDescription({enabled:false}),/^开启后/));
check('ordinary and startup bridge writes retain provenance and legacy ordinary arguments',async()=>{
 const start=calls.length;
 await api.deckySidebar.setEnabled(false);await api.deckySidebar.setEnabled(true,{origin:'boot-mode'});
 const wake={exports:{}};
 const facts={exports:{}};
 vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,'src/bridge/steamInstallationFacts.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module:facts,exports:facts.exports});
 vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,'src/bridge/api.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module:wake,exports:wake.exports,Error,require:name=>{
  if(name==='./bootModeGlobalPreferences')return preferences.exports;
  if(name==='./steamInstallationFacts')return facts.exports;
  if(name==='./powerLifecycleState')return {}; // This contract supplies an explicit admission, not a power source.
  if(name==='../bug-report/availability')return {BUG_REPORTING_AVAILABLE:true};
  if(name==='../bug-report/client')return {captureBug:()=>assert.fail('Unexpected bug report during wake preference write')};
  assert.equal(name,'./ipc');return {invoke:(...v)=>{calls.push(v);return Promise.resolve(true);}};
 }});
 const powerAdmission={expectedPowerGeneration:12,expectedPowerNotificationSequence:4,powerPublicationRevision:7};
 await wake.exports.wakePassword.set(true,{powerAdmission});await wake.exports.wakePassword.set(false,{origin:'boot-mode',powerAdmission});
 const recovery={exports:{}};
 vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,'src/bridge/sleepRecovery.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module:recovery,exports:recovery.exports,Error,require:name=>{if(name==='./bootModeGlobalPreferences')return preferences.exports;assert.equal(name,'./ipc');return {isNativeRuntime:true,invoke:(...v)=>{calls.push(v);return Promise.resolve(true);}};}});
 const permit={current:()=>true,wire:stamp};
 await assert.rejects(recovery.exports.setAutomaticSleepRecovery(true,{}, {...permit,current:()=>false}),/电源状态已改变/);
 await recovery.exports.setAutomaticSleepRecovery(true,{},permit);await recovery.exports.setAutomaticSleepRecovery(false,{origin:'boot-mode'},permit);
 assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(start).map(([method,args])=>({method,args})))),[
  {method:'deckySidebar.setEnabled',args:{enabled:false}},
  {method:'deckySidebar.setEnabled',args:{enabled:true,origin:'boot-mode',...stamp}},
  {method:'power.lifecycle',args:{}},
  {method:'power.wakePassword.set',args:{enabled:true,...powerAdmission}},
  {method:'power.wakePassword.set',args:{enabled:false,origin:'boot-mode',...powerAdmission}},
  {method:'sleepRecovery.autoSet',args:{enabled:true,...stamp}},
  {method:'sleepRecovery.autoSet',args:{enabled:false,origin:'boot-mode',...stamp}},
 ]);
 const context={input:{revision:8,outputTarget:{persona:'elite'}},extensions:{bootModes:{schema:1,revision:3,current:'steam'}}};
 const original=structuredClone(context),options={origin:'boot-mode',bootContext:context};
 const request=api.deckySidebar.setEnabled(true,options);context.input.revision=99;context.extensions.bootModes.current='global';options.origin='ordinary';
 assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1)[1])),{enabled:true,origin:'boot-mode',bootContext:original,...stamp},'actual Decky bridge must carry an immutable boot owner to native');
 await request;
});
const isolatedPowerCase=(name,run)=>check(name,async()=>{const start=calls.length;try{await run(start);}finally{live={...ready};nativeFact={...ready};onRequest=undefined;}});
isolatedPowerCase('Decky ON does not dispatch while suspended; OFF needs no permit',async start=>{
 live={...ready,phase:'suspended',hardwareWritesAllowed:false};await assert.rejects(api.deckySidebar.setEnabled(true),/DECKY_ENABLE_POWER_EXPIRED/);
 assert.equal(calls.length,start);await api.deckySidebar.setEnabled(false);assert.deepEqual(JSON.parse(JSON.stringify(calls[start].slice(0,2))),['deckySidebar.setEnabled',{enabled:false}]);assert.equal(calls.length,start+1);
});
isolatedPowerCase('old ON receipt cannot borrow next Ready',async start=>{
 onRequest=op=>{if(op==='deckySidebar.setEnabled')live={...ready,publicationRevision:12};};
 await assert.rejects(api.deckySidebar.setEnabled(true),/DECKY_ENABLE_POWER_EXPIRED/);assert.equal(calls.length,start+1);
});
isolatedPowerCase('late renderer notification cannot mask Native denial',async start=>{
 nativeFact={...ready,phase:'suspended',hardwareWritesAllowed:false};
 await assert.rejects(api.deckySidebar.setEnabled(true),/DECKY_ENABLE_POWER_EXPIRED/);assert.equal(calls.length,start+2);
});
isolatedPowerCase('late remote error does not launch successor diagnostics',async start=>{
 onRequest=()=>{live={...ready,publicationRevision:12};throw new Error('old environment error');};
 await assert.rejects(api.deckySidebar.setEnabled(true),/DECKY_ENABLE_POWER_EXPIRED/);assert.equal(calls.length,start+1);
});
isolatedPowerCase('environment bridge retains same scoped lifecycle confirmation after helper sharing',async start=>{
 await api.deckySidebar.environment();assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(start).map(row=>row.slice(0,2)))),[['deckySidebar.environment',stamp],['power.lifecycle',{}]]);
});
const repair=()=>api.deckySidebar.repairConnection(123,'456',3);
const acceptedRepair={ok:true,mutated:true,requestDispatched:true};
isolatedPowerCase('manual repair wire pins explicit identity and exact Ready',async start=>{
 onRequest=op=>op==='deckySidebar.repairConnection'?acceptedRepair:undefined;
 assert.equal(await repair(),acceptedRepair);assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(start).map(x=>x.slice(0,2)))),
  [['deckySidebar.repairConnection',{userInitiated:true,pid:123,birth:'456',revision:3,...stamp}],['power.lifecycle',{}]]);
});
isolatedPowerCase('manual repair never recaptures a newer Ready for a retired click',async start=>{
 live={...ready,publicationRevision:12};
 const result=await api.deckySidebar.repairConnection(123,'456',3,{wire:stamp,current:()=>false});
 assert.equal(result.reason,'decky-repair-power-expired');assert.equal(calls.length,start);
});
isolatedPowerCase('manual repair sends the original click publication and confirms its receipt',async start=>{
 onRequest=op=>op==='deckySidebar.repairConnection'?acceptedRepair:undefined;
 const permit={wire:stamp,current:()=>live.publicationRevision===stamp.powerPublicationRevision};
 assert.equal(await api.deckySidebar.repairConnection(123,'456',3,permit),acceptedRepair);
 assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(start).map(row=>row.slice(0,2)))),
  [['deckySidebar.repairConnection',{userInitiated:true,pid:123,birth:'456',revision:3,...stamp}],['power.lifecycle',{}]]);
});
isolatedPowerCase('manual repair while suspended is a local no-op',async start=>{
 live={...ready,phase:'suspended',hardwareWritesAllowed:false};const result=await repair();
 assert.equal(calls.length,start);assert.equal(result.requestDispatched,false);assert.equal(result.reason,'decky-repair-power-expired');
});
isolatedPowerCase('Native refusal preserves a documented no-op with no additional work',async start=>{
 onRequest=()=>({ok:false,mutated:false,requestDispatched:false,reason:'decky-repair-power-expired'});
 assert.equal((await repair()).mutated,false);assert.equal(calls.length,start+1);
});
isolatedPowerCase('old positive manual repair receipt is uncertain, not successful or retried',async start=>{
 nativeFact={...ready,publicationRevision:12};onRequest=op=>op==='deckySidebar.repairConnection'?acceptedRepair:undefined;
 const r=await repair();assert.equal(r.ok,false);assert.equal(r.uncertain,true);assert.equal(r.mutated,true);assert.equal(calls.length,start+2);
});
isolatedPowerCase('unproven no-op after transition is uncertain',async start=>{
 onRequest=()=>{live={...ready,admissionRevision:2};return {ok:false,mutated:false};};
 const r=await repair();assert.equal(r.uncertain,true);assert.equal(calls.length,start+1);
});
isolatedPowerCase('IPC loss is not retried under successor Ready',async start=>{
 onRequest=()=>{live={...ready,publicationRevision:12};throw Error('transport lost');};
 await assert.rejects(repair(),/transport lost/);assert.equal(calls.length,start+1);
});
const chosen=selected===null?registered:registered.filter(row=>row.name===selected);
assert(chosen.length>0,'Unknown or empty exact Decky safety selection');
assert(new Set(registered.map(row=>row.name)).size===registered.length,'Duplicate Decky safety case');
for(const {name,fn} of chosen){await fn();cases.push(name);}
const report={passed:true,cases:cases.length,results:cases,nativeSettingsWrites:0,realSteam:false};
const text=JSON.stringify(report,null,2);
if(receiptPath){
 fs.mkdirSync(path.dirname(receiptPath),{recursive:true});
 fs.writeFileSync(receiptPath,text,{flag:'wx'});
 console.log('Decky safety notification tests passed: '+cases.length);
}else{
 console.log(text);
}
