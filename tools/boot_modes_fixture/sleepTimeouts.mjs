// Explicit scoped mode of boot_modes_selftest; production function slices,
// memory Windows terminals only. No real powercfg, installed UI or devices.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
const require=createRequire(path.resolve('package.json'));
const ts=require('typescript'),{transformSync}=require('esbuild');
const yemanFile='src/bridge/yeman.ts',viewFile='src/views/SleepGuardView.vue';
const names=['PW','SLEEP_TIMEOUT_POWER','SLEEP_TIMEOUT_FIELDS','readPlanPowerIndex','timeoutSecondsToMinutes','readSleepTimeouts','getActiveScheme','reactivateCurrentScheme','setSleepTimeout'];
function select(text,wanted){
 const ast=ts.createSourceFile('actual.ts',text,ts.ScriptTarget.Latest,true),found=new Map();
 for(const n of ast.statements){
  if(ts.isFunctionDeclaration(n)&&n.name&&wanted.includes(n.name.text))found.set(n.name.text,n.getText(ast).replace(/^export\s+/,''));
  if(ts.isVariableStatement(n))for(const d of n.declarationList.declarations)if(ts.isIdentifier(d.name)&&wanted.includes(d.name.text))found.set(d.name.text,'const '+d.getText(ast)+';');
 }
 for(const name of wanted)assert(found.has(name),'Actual declaration missing: '+name);
 return [...found.values()].join('\n')+'\nexport {'+wanted.join(',')+'};';
}
function evaluate(text,globals){const module={exports:{}};vm.runInNewContext(transformSync(text,{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,console,AbortController,hibReadbackController:undefined,...globals},{timeout:1000});return module.exports;}
const publicPowerBodies=['captureStaticWakeAdmission','captureSleepPowerWrite','requireSleepPowerAdmission','runSleepPowerCommand'];
const declaresFunction=(source,name)=>new RegExp('\\b(?:async\\s+)?function\\s+'+name+'\\s*(?:<|\\()').test(source);
const powerBodies=source=>declaresFunction(source,'currentSleepPowerAdmission')?[...publicPowerBodies,'currentSleepPowerAdmission']:publicPowerBodies;
const powerSourceFile='src/bridge/powerLifecycleState.ts';
const readyPower=()=>({phase:'ready',known:true,hardwareWritesAllowed:true,generation:41,observedNotificationSequence:8,suspendSerial:2,publicationRevision:17,admissionRevision:0,notificationPending:false});
const powerSource=fs.readFileSync(powerSourceFile,'utf8');
const powerHelpers=evaluate(select(powerSource,['isSharedPowerLifecycleAdmitted','sharedPowerWriteScope','sharedPowerOperationKey',...(declaresFunction(powerSource,'formatPowerOperationKey')?['formatPowerOperationKey']:[])]),{});
function publicPowerGlobals(state){
 state.power=readyPower();
 return {...powerHelpers,getSharedPowerLifecycle:()=>state.power,pcieWriteAdmission:()=>null};
}
function checkPublicPower(state,admission){
 if(!admission)return; // Historical source controls did not carry admission.
 const current=state.power;
 if(admission.expectedPowerPublicationRevision!==undefined&&admission.expectedPowerPublicationRevision!==current?.publicationRevision)throw Error('shell.run original power publication expired');
 if(!current?.known||current.notificationPending||current.phase!=='ready'||!current.hardwareWritesAllowed||admission.expectedPowerGeneration!==current.generation||admission.expectedPowerNotificationSequence!==current.observedNotificationSequence||(admission.expectedPowerSuspendSerial!==undefined&&admission.expectedPowerSuspendSerial!==current.suspendSerial))throw Error('Native public power admission retired');
}
let actualOwnership;
function ownershipGlobals(){
 if(!actualOwnership){const built=require('esbuild').buildSync({stdin:{contents:"export {captureBootPreferenceWrite,assertBootPreferenceOwner} from './src/bridge/bootModeGlobalPreferences.ts';",resolveDir:process.cwd(),sourcefile:'owned-sleep-preferences.ts',loader:'ts'},absWorkingDir:process.cwd(),bundle:true,platform:'node',format:'cjs',write:false,metafile:true});
  const module={exports:{}};vm.runInNewContext(built.outputFiles[0].text,{module,exports:module.exports,structuredClone,TextEncoder,TextDecoder,console},{timeout:1000});
  actualOwnership={...module.exports,loadSettings:async()=>{throw Error('Unexpected scoped sleep settings read without owned port');},inputs:Object.keys(built.metafile.inputs).filter(name=>name!=='owned-sleep-preferences.ts')};
 }
 return actualOwnership;
}
const key=(guid,sub,item,ac)=>[guid.toLowerCase(),sub,item,ac?'ACSettingIndex':'DCSettingIndex'].join('|');
const clone=value=>structuredClone(value);
// Independent Windows setting contract: do not seed expected addresses from the product under test.
const expectedFields={screen:{subGroup:'7516b95f-f776-4464-8c53-06167f40cc99',setting:'3c0bc021-c8a8-4e07-a973-6b14cbcb2b7e'},sleep:{subGroup:'238c9fa8-0aad-41ed-83f4-97be242c8f20',setting:'29f6c1db-86da-48c5-9fdb-f2b67b1f44da'},hibernate:{subGroup:'238c9fa8-0aad-41ed-83f4-97be242c8f20',setting:'9d7815a6-7ee4-497e-8888-515a05f02364'}};
function fixture(source,preferences={updateSettings:async mutator=>mutator({extensions:{}})}){
 const state={calls:[],values:new Map(),live:new Map(),active:'',writeExit:0,activateExit:0,readbackWrong:false,activeUnknown:false,afterWrite:null,beforeActivate:null};
 const policies=new Map();
 const setPolicy=(field,ac,value)=>policies.set(`${expectedFields[field].setting}|${ac?'ACSettingIndex':'DCSettingIndex'}`,value);
 const registry={read:async(_hive,regPath,name)=>{
  const policy=regPath.match(/^SOFTWARE\\Policies\\Microsoft\\Power\\PowerSettings\\([^\\]+)$/);
  if(policy){state.onBoundary?.('policy-read');return policies.get(`${policy[1]}|${name}`)??null;}
  state.calls.push({kind:'read',path:regPath,name});const m=regPath.match(/PowerSchemes\\([^\\]+)\\([^\\]+)\\([^\\]+)$/);assert(m,'Actual registry path');
  state.onBoundary?.('registry-read');
  return state.readbackWrong?999999:state.values.get(key(m[1],m[2],m[3],name==='ACSettingIndex'))??null;
 }};
 const shell={run:async(exe,args,timeout,_observation,admission,bootContext)=>{
  assert.equal(exe,'powercfg');state.calls.push({kind:'shell',args:[...args],timeout,...(admission?{admission:clone(admission)}:{}),...(bootContext?{bootContext:clone(bootContext)}:{})});
  state.onBoundary?.('native-dispatch');if(bootContext)ownershipGlobals().assertBootPreferenceOwner(await preferences.loadSettings(),{origin:'boot-mode',bootContext});
  checkPublicPower(state,admission);
  if(['/setacvalueindex','/setdcvalueindex'].includes(args[0])){
   if(!state.writeExit)state.values.set(key(args[1],args[2],args[3],args[0]==='/setacvalueindex'),Number(args[4]));
   state.afterWrite?.();state.onBoundary?.('shell-return');return {exitCode:state.writeExit,stdout:'',stderr:state.writeExit?'write denied':''};
  }
  if(args[0]==='/setactive'){
   state.beforeActivate?.();assert.equal(args[1],'SCHEME_CURRENT','Never activate a stale captured GUID');
   if(!state.activateExit)state.live=new Map([...state.values].filter(([k])=>k.startsWith(state.active.toLowerCase()+'|')));
   state.onBoundary?.('shell-return');return {exitCode:state.activateExit,stdout:'',stderr:state.activateExit?'apply denied':''};
  }
  if(args[0]==='/getactivescheme')return {exitCode:state.activeUnknown?1:0,stdout:state.activeUnknown?'':'Power Scheme GUID: '+state.active,stderr:''};
  throw Error('Unexpected powercfg operation '+args.join(' '));
 }};
 const invoke=async(command,args)=>{
  if(command==='registry.read'){
   assert.equal(args.root,'HKLM');assert.equal(args.strictDword,true);
   return {value:await registry.read(args.root,args.path,args.name)};
  }
  assert.equal(command,'power.activeScheme');state.calls.push({kind:'active'});state.onBoundary?.('scheme-read');return state.activeUnknown?'':state.active;
 };
 const selected=[...names];for(const name of ['readSchemeStep','rememberSleepTimeoutPreference','rememberSleepPreference'])if(declaresFunction(source,name))selected.push(name);

 if(declaresFunction(source,'assertPowerWriteOwner'))selected.push('assertPowerWriteOwner');
 if(declaresFunction(source,'captureSleepPowerWrite'))selected.push(...powerBodies(source));
 if(source.includes('未提交电源超时设置'))selected.push('captureTaskBatchPower','taskShellAdmission');
 if(source.includes('function readSleepTimeoutPolicyIndex('))selected.push('readSleepTimeoutPolicyIndex');
 if(source.includes('readPowerPolicyIndex(spec.setting, ac)'))selected.push('readPowerPolicyIndex');
 if(source.includes('function readSleepTimeoutPolicyConflict('))selected.push('readSleepTimeoutPolicyConflict');
 if(declaresFunction(source,'readSchemeStep')&&!selected.includes('readSchemeStep'))selected.push('readSchemeStep');
 const systemHibernate={get:async()=>{
  state.calls.push({kind:'hibernate-read'});state.onBoundary?.('hibernate-read');
  const observed={enabled:true,enabledKnown:true,supported:true,supportedKnown:true,fullS4Available:true};
  return state.hibernateState?state.hibernateState(observed):observed;
 }};
 const api=evaluate(select(source,selected),{registry,shell,invoke,systemHibernate,...publicPowerGlobals(state),...ownershipGlobals(),...preferences});state.active=api.PW.YEMAN;
 const other='d18873c2-a73f-4d8a-a174-7cdb56832798';
 for(const guid of [api.PW.YEMAN,other,api.PW.WIN_BAL])for(const spec of Object.values(expectedFields))for(const ac of [true,false])state.values.set(key(guid,spec.subGroup,spec.setting,ac),3600);
 state.live=new Map([...state.values].filter(([k])=>k.startsWith(state.active+'|')));
 const stored=(field,ac,guid=api.PW.YEMAN)=>{const s=expectedFields[field];return state.values.get(key(guid,s.subGroup,s.setting,ac));};
 const live=(field,ac,guid=api.PW.YEMAN)=>{const s=expectedFields[field];return state.live.get(key(guid,s.subGroup,s.setting,ac));};
 return {api,state,stored,live,other,setPolicy};
}
function ui(f){
 const script=fs.readFileSync(viewFile,'utf8').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const busy={value:false},timeoutLoading={value:false},timeoutApplyUnconfirmed={value:false},timeoutReadbackPending={value:null},msg={value:''},sleepTimeouts={acScreen:60,dcScreen:60,acSleep:60,dcSleep:60,acHibernate:60,dcHibernate:60};
 const activeSchemeGuid={value:f.api.PW.YEMAN},powerButtonReadbackPending={value:false};
 const wanted=['refreshSleepTimeouts','reconcileSleepTimeouts','retireSleepTimeoutReadback','observeSleepTimeoutScope','staticWakeReadbackKey','onSleepTimeout','timeoutOptions','bindFixtureReadback','sleepPowerReceiptOwner','retrySleepTimeoutActivation','retrySleepTimeoutReadback','timeoutHasUnreadValues'];if(script.includes('function showSleepPreferenceResult('))wanted.push('showSleepPreferenceResult');
 const ports={setSleepTimeout:f.api.setSleepTimeout,readSleepTimeouts:f.api.readSleepTimeouts,getActiveScheme:async()=>f.state.active,refreshHibernateState:async()=>true,reactivateCurrentScheme:async()=>{throw Error('Unexpected activation');}};
 const bind='\nfunction bindFixtureReadback(){const power=getSharedPowerLifecycle(); observeSleepTimeoutScope(staticWakeReadbackKey(power),power?.publicationRevision); return reconcileSleepTimeouts();}';
 const functions=evaluate(select(script+bind,wanted),{computed:read=>({get value(){return read();}}),busy,timeoutLoading,timeoutApplyUnconfirmed,msg,sleepTimeouts,sleepPreferenceWarnings:{},isYemanScheme:{value:true},hibernateOn:{value:true},canUseHibernate:{value:true},refreshHibernateState:(...args)=>ports.refreshHibernateState(...args),timeoutWriting:false,timeoutReadRevision:0,timeoutReadbackPending,timeoutReadbackInFlight:false,readSleepTimeouts:(...args)=>ports.readSleepTimeouts(...args),setSleepTimeout:(...args)=>ports.setSleepTimeout(...args),staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,getSharedPowerLifecycle:()=>f.state.power,
  PW:f.api.PW,captureSleepPowerWrite:f.api.captureSleepPowerWrite,getActiveScheme:()=>ports.getActiveScheme(),invalidatePowerButtonReadback:()=>{},reconcilePowerButtons:async()=>{},
  activeSchemeGuid,powerButtonReadbackPending,retryPowerButtonReadback:()=>ports.retryPowerButtonReadback(),reactivateCurrentScheme:(...args)=>ports.reactivateCurrentScheme(...args),
  readSleepTimeoutPolicyConflict:f.api.readSleepTimeoutPolicyConflict,timeoutUnconfirmedWrite:undefined,
  timeoutReadPublication:f.state.power?.publicationRevision,timeoutReadPowerKey:{value:evaluate(select(script,['staticWakeReadbackKey']),powerHelpers).staticWakeReadbackKey(f.state.power)},sleepTimeoutMenus:{value:[]},...powerHelpers});
 return {functions,busy,timeoutLoading,timeoutApplyUnconfirmed,timeoutReadbackPending,msg,sleepTimeouts,ports,activeSchemeGuid,powerButtonReadbackPending};
}
export {fixture as createSleepTimeoutOwnerFixture,ui as createSleepTimeoutUiFixture};
export function createSleepPowerOwnerFixture(source,preferences={}){
 const state={calls:[],buttons:{ac:0,dc:0},size:40,enabled:true,enabledKnown:true,battery:true,shellExit:0,failVerb:'',buttonMismatch:false,sizeMismatch:false,hibernateMismatch:false,afterWrite:null};
 const invoke=async(command,args)=>{
  if(command==='registry.read'){
   assert.equal(args.root,'HKLM');assert.equal(args.strictDword,true);
   const value=await registry.read(args.root,args.path,args.name);
   if(state.buttonPolicyFault==='missing-envelope')return {};
   if(state.buttonPolicyFault==='null-envelope')return null;
   return {value};
  }
  assert.equal(command,'power.activeScheme');state.onBoundary?.('scheme-read');return state.active??api.PW.YEMAN;
 };
 const registry={read:async(_hive,path,name)=>{
  state.calls.push({kind:'read',path,name});
  const side=name==='ACSettingIndex'?'ac':'dc';
  if(path.startsWith('SOFTWARE\\Policies\\Microsoft\\Power\\PowerSettings\\')){
   state.onBoundary?.('button-policy-read');return state.buttonPolicy?.[side]??null;
  }
  state.onBoundary?.('registry-read');
  if(name==='HiberFileSizePercent')return state.size;
  if(name==='ACSettingIndex'||name==='DCSettingIndex')return state.buttons[side];
  throw Error('Unexpected sleep registry read '+name);
 }};
 const shell={run:async(program,args,_timeout,_observation,admission,bootContext)=>{
  assert.equal(program,'powercfg');state.calls.push({kind:'shell',args:clone(args),...(admission?{admission:clone(admission)}:{}),...(bootContext?{bootContext:clone(bootContext)}:{})});
  state.onBoundary?.('native-dispatch');if(bootContext)ownershipGlobals().assertBootPreferenceOwner(await preferences.loadSettings(),{origin:'boot-mode',bootContext});
  checkPublicPower(state,admission);
  if(state.shellExit&&(!state.failVerb||args.join(' ').includes(state.failVerb)))return {exitCode:state.shellExit,stdout:'',stderr:'denied'};
  if(args[0]==='/setacvalueindex'||args[0]==='/setdcvalueindex'){
   assert.equal(args[2],'4f971e89-eebd-4455-a8de-9e59040e7347');assert.equal(args[3],'7648efa3-dd9c-4e3e-b566-50f929386280');
   if(!state.buttonMismatch)state.buttons[args[0]==='/setacvalueindex'?'ac':'dc']=Number(args[4]);
  }else if(args[0]==='/hibernate'){
   if(args[1]==='on'||args[1]==='off'){if(!state.hibernateMismatch)state.enabled=args[1]==='on';}
   else if(args[1]==='/size'){if(!state.sizeMismatch)state.size=Number(args[2]);}
   else assert.equal(args.join(' '),'/hibernate /type full');
  }else if(args[0]==='/setactive')assert.equal(args[1],'SCHEME_CURRENT');
  else throw Error('Unexpected sleep command '+args.join(' '));
  await state.afterWrite?.();state.onBoundary?.('shell-return');return {exitCode:0,stdout:'',stderr:''};
 }};
 const wanted=['PW','POWER_BTN_QUEUE','PW_BTN_SUB','PW_BTN_ITEM','readPlanPowerIndex','readSchemeIndex','setAcValueIndex','setDcValueIndex','setPowerValueIndex','getPowerBtnIdx','setPowerBtnIdx','readHibernateState','setHibernate','readHibernateSize','setHibernateSize'];
 for(const name of ['rememberSleepTimeoutPreference','rememberSleepPreference'])if(declaresFunction(source,name))wanted.push(name);
 wanted.push('reactivateCurrentScheme');if(declaresFunction(source,'assertPowerWriteOwner'))wanted.push('assertPowerWriteOwner');
 for(const name of ['assertSleepPowerWritePublication','assertHibernateWritePublication'])
  if(declaresFunction(source,name))wanted.push(name);
 if(declaresFunction(source,'assertPowerButtonPolicy'))wanted.push('assertPowerButtonPolicy','readPowerPolicyIndex');
 if(source.includes('readSleepTimeoutPolicyIndex(PW_BTN_ITEM, isAC)'))wanted.push('readSleepTimeoutPolicyIndex');
 if(declaresFunction(source,'assertPowerButtonBattery'))wanted.push('assertPowerButtonBattery');
 if(source.includes('options.requireActiveYemanPlan === true')){
  wanted.push('getActiveScheme');
  if(declaresFunction(source,'readSchemeStep'))wanted.push('readSchemeStep');
 }
 if(declaresFunction(source,'captureSleepPowerWrite'))wanted.push(...powerBodies(source));
 const api=evaluate(select(source,wanted),{registry,shell,invoke,hasBatteryDevice:async()=>{state.onBoundary?.('battery-read');return state.battery;},systemHibernate:{get:async()=>{state.calls.push({kind:'hibernate-read'});state.onBoundary?.('hibernate-read');const observed={enabled:state.enabled,enabledKnown:state.enabledKnown,supported:true,supportedKnown:true,fullS4Available:state.enabled,source:'registry'};return state.hibernateState?state.hibernateState(observed):observed;}},updateSettings:async()=>{throw Error('Unexpected preference write without repository');},...publicPowerGlobals(state),...ownershipGlobals(),...preferences});
 return {api,state};
}
export async function runHibernateSizeBridge(){
 const source=fs.readFileSync(yemanFile,'utf8'),cases=[];
 const test=async(name,run)=>{await run(createSleepPowerOwnerFixture(source));cases.push(name);};
 const trace=f=>f.state.calls.map(c=>c.kind==='shell'?c.args.join(' '):c.kind);
 const retire=f=>{f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
 for(const full of [false,null,undefined])await test(`full S4 lost during matching size read (${full})`,async f=>{
  let matches=0;
  f.state.onBoundary=stage=>{
   if(stage==='registry-read'&&f.state.size===60){matches++;f.state.hibernateState=observed=>({...observed,fullS4Available:full});}
  };
  await assert.rejects(f.api.setHibernateSize(60),/回读不一致/);
  assert.equal(matches,1);assert.equal(f.state.size,60);
  assert.equal(trace(f).filter(call=>call==='/hibernate /size 60').length,1,'rejection does not replay the Windows write');
 });
 await test('full before and after',async f=>{
  const receipt=await f.api.setHibernateSize(60);
  assert.equal(receipt.saved,true);assert.equal(receipt.applied,true);assert.equal(f.state.size,60);
  assert.deepEqual(trace(f),['hibernate-read','/hibernate /size 60','read','hibernate-read']);
 });
 for(const full of [false,null,undefined])await test(`initial full state ${full} rejected`,async f=>{
  f.state.hibernateState=observed=>({...observed,fullS4Available:full});
  await assert.rejects(f.api.setHibernateSize(60),/完整 S4/);
  assert.deepEqual(trace(f),['hibernate-read']);assert.equal(f.state.size,40);
 });
 await test('post-write incomplete S4 rejects receipt',async f=>{
  f.state.afterWrite=()=>{f.state.hibernateState=observed=>({...observed,fullS4Available:false});};
  await assert.rejects(f.api.setHibernateSize(60),/回读不一致/);
  assert.deepEqual(trace(f),['hibernate-read','/hibernate /size 60','read','hibernate-read']);assert.equal(f.state.size,60);
 });
 await test('expired draft rejects before querying Windows',async f=>{
  const draft=f.api.captureSleepPowerWrite({},true);retire(f);
  await assert.rejects(f.api.setHibernateSize(60,draft),/电源状态/);
  assert.deepEqual(trace(f),[]);assert.equal(f.state.size,40);
 });
 await test('scope retires during post-write size read',async f=>{
  f.state.onBoundary=stage=>{if(stage==='registry-read')retire(f);};
  await assert.rejects(f.api.setHibernateSize(60),/电源状态/);
  assert.deepEqual(trace(f),['hibernate-read','/hibernate /size 60','read']);assert.equal(f.state.size,60);
 });
 await test('scope retires during final full S4 read',async f=>{
  let reads=0;
  f.state.onBoundary=stage=>{if(stage==='hibernate-read'&&++reads===2)retire(f);};
  await assert.rejects(f.api.setHibernateSize(60),/电源状态/);
  assert.deepEqual(trace(f),['hibernate-read','/hibernate /size 60','read','hibernate-read']);
 });
 const view=fs.readFileSync(viewFile,'utf8'),script=view.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const uiCases=[];
 for(const mode of ['retired-write','lost-write-ack','lost-write-ack-without-switch']){
  const f=createSleepPowerOwnerFixture(source),ref=value=>({value}),size=ref(40),pending=ref(false),draft=ref(null);
  const statePending=ref(false),noSwitch=mode==='lost-write-ack-without-switch';
  let writes=0,stateReads=0,stateInvalidations=0,stateReconciles=0,read=async()=>noSwitch?60:null,finish;
  const functions=evaluate(select(script+'\nfunction seedFixtureEdit(value){hibSizeDraft.value=value;hibSizeEdit={powerKey:staticWakeReadbackKey(getSharedPowerLifecycle()),submitted:captureSleepPowerWrite({},true)};}',
   ['seedFixtureEdit','staticWakeReadbackKey','cancelHibernateSizeDraft','onHibSize','reconcileHibernateSize','rememberHibernateSize']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   captureSleepPowerWrite:f.api.captureSleepPowerWrite,hibSize:size,hibSizePowerKey:undefined,hibStateWriting:false,hibSizeReadbackPending:pending,hibSizeReadbackInFlight:ref(null),hibSizeDraft:draft,hibSizePending:ref(null),hibSizeEdit:undefined,hibSizeRevision:0,
   canUseHibernate:ref(true),busy:ref(false),confirmOff:ref(false),msg:ref(''),
   hibReadbackPending:statePending,hibernateSupported:ref(true),
   refreshHibernateState:async()=>++stateReads===2&&noSwitch?null:true,readHibernateSize:()=>read(),
   invalidateHibernateState:()=>{++stateInvalidations;},reconcileHibernateState:()=>{++stateReconciles;},
   setHibernateSize:()=>{writes++;return mode==='retired-write'?new Promise(resolve=>{finish=resolve;}):Promise.reject(Error('result lost'));},
  });
  functions.seedFixtureEdit(60);const first=functions.onHibSize(60);await new Promise(setImmediate);
  if(mode==='retired-write'){retire(f);finish({saved:true});}
  await first;await new Promise(setImmediate);assert.equal(writes,1);
  assert.equal(stateInvalidations,Number(mode==='retired-write'));
  assert.equal(stateReconciles,stateInvalidations);
  assert.equal(statePending.value,noSwitch,'a size read cannot settle an unknown S4 switch after a lost write receipt');
  if(noSwitch){
   assert.equal(size.value,60);assert.equal(pending.value,false);assert.equal(stateReads,2);
   uiCases.push(mode);continue;
  }
  assert.equal(pending.value,true,'null read does not settle size');assert.equal(size.value,null);
  functions.seedFixtureEdit(65);await functions.onHibSize(65);assert.equal(writes,1);
  read=async()=>{throw Error('read failed');};await functions.reconcileHibernateSize();assert.equal(pending.value,true);
  read=async()=>60;await functions.reconcileHibernateSize();assert.equal(pending.value,false);assert.equal(size.value,60);
  uiCases.push(mode);
 }
 for(const mode of ['missing-size','late-publication','stale-start','changed-size','same-size']){
  const f=createSleepPowerOwnerFixture(source),ref=value=>({value}),size=ref(40),pending=ref(false),draft=ref(55);
  const deferredSizeRead = mode === 'changed-size' || mode === 'same-size';
  let finishSizeRead;
  let observed=null,reads=0,writes=0,invalidations=0;
  const noOp=()=>{};
  const readKey=evaluate(select(script,['staticWakeReadbackKey']),powerHelpers).staticWakeReadbackKey(f.state.power);
  const functions=evaluate(select(script,['refresh','staticWakeReadbackKey','rememberHibernateSize','reconcileHibernateSize',
   'retireHibernateSizeDraft','beginHibernateSizeDraft','cancelHibernateSizeDraft','updateHibernateSizeDraft','onHibSize','cachedHibernateSize']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   observeHibernateScope:noOp,hibStateWriting:false,hibReadbackPending:ref(false),reconcileHibernateState:noOp,refreshHibernateState:async()=>true,
   refreshStaticWakeStatus:noOp,refreshStaticWakePreference:noOp,refreshSleepPlanPreference:noOp,refreshSleepGuardConfig:noOp,sleepGuardReadbackPending:ref(false),
   observePowerButtonScope:noOp,powerButtonWriting:false,powerButtonReadbackPending:ref(false),reconcilePowerButtons:noOp,
   observeSleepTimeoutScope:noOp,timeoutWriting:false,timeoutReadbackPending:ref(null),reconcileSleepTimeouts:noOp,readTotalMemoryGB:async()=>16,memGB:ref(null),memoryReadRevision:0,
   hibSize:size,hibSizePowerKey:readKey,hibSizeReadbackPending:pending,hibSizeReadbackInFlight:ref(null),hibSizeDraft:draft,hibSizePending:ref(null),
   hibSizeReadPublication:f.state.power.publicationRevision,hibSizeEdit:mode==='stale-start'||deferredSizeRead?undefined:{powerKey:readKey,submitted:{}},hibSizeRevision:0,hibernateSizePanel:ref({dispatchEvent(){++invalidations;}}),CustomEvent:class {},
   canUseHibernate:ref(true),busy:ref(false),confirmOff:ref(false),msg:ref(''),captureSleepPowerWrite:f.api.captureSleepPowerWrite,
   readHibernateSize:async()=>{
    ++reads;
    if (deferredSizeRead) return new Promise(resolve => { finishSizeRead = resolve; });
    if(mode==='late-publication' && reads<=3){
     f.state.power={...f.state.power,publicationRevision:f.state.power.publicationRevision+1};
     return 80;
    }
    return observed;
   },setHibernateSize:async()=>{++writes;return {saved:true};},
  });
  if (deferredSizeRead) {
   const changed = mode === 'changed-size';
   draft.value = null;
   const refresh = functions.refresh();
   functions.beginHibernateSizeDraft();
   functions.updateHibernateSizeDraft(55);
   assert.equal(draft.value, 55);
   finishSizeRead(changed ? 45 : 40);
   await refresh;
   assert.equal(size.value, changed ? 45 : 40);
   assert.equal(pending.value, false);
   await functions.onHibSize(55);
   assert.equal(writes, changed ? 0 : 1, `${mode}: release must respect the latest saved size`);
   assert.equal(invalidations, changed ? 1 : 0);
   if (changed) {
    functions.beginHibernateSizeDraft();
    functions.updateHibernateSizeDraft(60);
    await functions.onHibSize(60);
    assert.equal(writes, 1);
    assert.equal(size.value, 60);
   }
   uiCases.push('ordinary-refresh-' + mode);
   continue;
  }
  if(mode==='stale-start'){
   f.state.power={...f.state.power,publicationRevision:18};
   functions.beginHibernateSizeDraft();
   functions.updateHibernateSizeDraft(60);
   await functions.onHibSize(60);
   await new Promise(setImmediate);
   assert.equal(writes,0,'the slider must not write from an old size read');
   assert.equal(pending.value,true);
   observed=45;
   await functions.reconcileHibernateSize();
   assert.equal(size.value,45);
   assert.equal(pending.value,false);
   functions.beginHibernateSizeDraft();functions.updateHibernateSizeDraft(60);await functions.onHibSize(60);
   assert.equal(writes,1);
   assert.equal(size.value,60);
   uiCases.push(mode);
   continue;
  }
  await functions.refresh();
  await new Promise(setImmediate);
  assert.equal(pending.value,true,`${mode}: a refresh without a current size must require readback`);
  assert.equal(size.value,null);assert.equal(draft.value,null);assert.equal(invalidations,1);
  await functions.onHibSize(55);assert.equal(writes,0);
  if(mode==='missing-size') await functions.reconcileHibernateSize();
  assert.equal(pending.value,true);assert.equal(reads,mode==='missing-size'?2:3);
  observed=45;
  await functions.reconcileHibernateSize();assert.equal(pending.value,false);assert.equal(size.value,45);
  assert.equal(writes,0);
  functions.beginHibernateSizeDraft();functions.updateHibernateSizeDraft(60);await functions.onHibSize(60);
  assert.equal(writes,1);assert.equal(size.value,60);
  uiCases.push('ordinary-refresh-'+mode);
 }
 for(const mode of ['same-ready','full-s4-unavailable','retired-ready']){
  const f=createSleepPowerOwnerFixture(source),ref=value=>({value}),size=ref(40),available=ref(true),enabled=ref(true),supported=ref(true),msg=ref('');
  const noOp=()=>{};
  const key=evaluate(select(script,['staticWakeReadbackKey']),powerHelpers).staticWakeReadbackKey(f.state.power);
  let completePreflight,reads=0;
  const functions=evaluate(select(script,['refresh','staticWakeReadbackKey','rememberHibernateSize','reconcileHibernateSize',
   'retireHibernateSizeDraft','cancelHibernateSizeDraft','onHibSize','refreshHibernateState',
   'observeHibernateScope','invalidateHibernateState','reconcileHibernateState']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   hibStatePowerKey:key,hibStateWriting:false,hibReadbackPending:ref(false),hibReadbackInFlight:ref(null),retireHibernateConfirmation:noOp,
   hibernateOn:enabled,hibernateSupported:supported,fullS4Available:available,hibLoading:ref(false),hibStateRevision:0,sleepCapabilities:ref(null),
   refreshStaticWakeStatus:noOp,refreshStaticWakePreference:noOp,refreshSleepPlanPreference:noOp,refreshSleepGuardConfig:noOp,sleepGuardReadbackPending:ref(false),
   observePowerButtonScope:noOp,powerButtonWriting:false,powerButtonReadbackPending:ref(false),reconcilePowerButtons:noOp,
   observeSleepTimeoutScope:noOp,timeoutWriting:false,timeoutReadbackPending:ref(null),reconcileSleepTimeouts:noOp,readTotalMemoryGB:async()=>16,memGB:ref(null),memoryReadRevision:0,
   hibSize:size,hibSizePowerKey:key,hibSizeReadbackPending:ref(false),hibSizeReadbackInFlight:ref(null),hibSizeDraft:ref(60),hibSizePending:ref(null),
   hibSizeEdit:{powerKey:key,submitted:f.api.captureSleepPowerWrite({},true)},hibSizeRevision:0,
   canUseHibernate:{get value(){return available.value===true&&enabled.value===true&&supported.value===true;}},busy:ref(false),confirmOff:ref(false),msg,
   readHibernateState:()=>++reads===1?new Promise(resolve=>{completePreflight=resolve;}):f.api.readHibernateState(),
   readHibernateSize:f.api.readHibernateSize,setHibernateSize:f.api.setHibernateSize,
  });
  const commit=functions.onHibSize(60);
  assert.equal(reads,1);
  if(mode==='retired-ready')retire(f);
  await functions.refresh();
  assert.equal(reads,mode==='retired-ready'?2:1,'only a new scope may replace the pending read');
  completePreflight({supported:true,supportedKnown:true,enabled:true,enabledKnown:true,fullS4Available:mode!=='full-s4-unavailable'});
  await commit;
  await new Promise(setImmediate);
  const permitted=mode==='same-ready';
  assert.equal(trace(f).filter(call=>call==='/hibernate /size 60').length,Number(permitted),mode);
  assert.equal(f.state.size,permitted?60:40);
  assert.equal(size.value,permitted?60:40);
  if(mode==='full-s4-unavailable')assert.equal(available.value,false);
  if(permitted){
   assert.equal(msg.value,'');
   await functions.refresh();
   assert.equal(reads,2,'routine state refresh resumes after commit');
  }
  uiCases.push('refresh-during-size-preflight-'+mode);
 }
 assert.match(view,/@click="reconcileHibernateSize\(\)"/);
 for(const stage of ['after-size-write','during-size-read']){
  const f=createSleepPowerOwnerFixture(source),ref=value=>({value}),available=ref(null),enabled=ref(null),supported=ref(null),size=ref(40),msg=ref('');
  const loseFullS4=()=>{f.state.hibernateState=state=>({...state,fullS4Available:false});};
  if(stage==='after-size-write')f.state.afterWrite=loseFullS4;
  else f.state.onBoundary=boundary=>{if(boundary==='registry-read'&&f.state.size===60)loseFullS4();};
  const functions=evaluate(select(script+'\nfunction seedFixtureEdit(value){hibSizeDraft.value=value;hibSizeEdit={powerKey:staticWakeReadbackKey(getSharedPowerLifecycle()),submitted:captureSleepPowerWrite({},true)};}',
   ['seedFixtureEdit','staticWakeReadbackKey','cancelHibernateSizeDraft','onHibSize','refreshHibernateState','rememberHibernateSize']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   captureSleepPowerWrite:f.api.captureSleepPowerWrite,hibSize:size,hibSizePowerKey:undefined,hibSizeReadbackPending:ref(false),hibSizeDraft:ref(null),hibSizePending:ref(null),hibSizeEdit:undefined,hibSizeRevision:0,
   hibernateOn:enabled,hibernateSupported:supported,fullS4Available:available,hibLoading:ref(false),hibStateRevision:0,sleepCapabilities:ref(null),
   canUseHibernate:{get value(){return available.value===true&&enabled.value===true&&supported.value===true;}},busy:ref(false),confirmOff:ref(false),msg,
   readHibernateState:f.api.readHibernateState,readHibernateSize:f.api.readHibernateSize,setHibernateSize:f.api.setHibernateSize,
  });
  await functions.refreshHibernateState();assert.equal(available.value,true);
  functions.seedFixtureEdit(60);await functions.onHibSize(60);
  assert.equal(available.value,false,'failed size write must not leave old full S4 status visible');
  assert.equal(enabled.value,true,'feature switch and full file are separate');
  assert.equal(size.value,60);assert.match(msg.value,/已读回所选休眠文件大小，但完整 S4 休眠未确认/);
  assert.equal(trace(f).filter(call=>call==='/hibernate /size 60').length,1);
  uiCases.push('full-s4-lost-'+stage);
 }
 return {cases,uiCases,sourceSha256:createHash('sha256').update(source).digest('hex'),scope:'Actual bridge and Vue declarations with simulated Windows ports only'};
}
export async function runSleepButtonApplyStatus(){
 const script=fs.readFileSync(viewFile,'utf8').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const template=fs.readFileSync(viewFile,'utf8');
 const cases=[];
 for(const mode of ['success','failure','revoked-before','revoked-during','superseded']){
  const status={value:false},timers=new Map();
  let id=0,power=readyPower(),calls=0,invalidations=0,reads=0,finish,fail;
  const functions=evaluate(select(script,['staticWakeReadbackKey','markPowerButtonApplyUnconfirmed','schedulePwrActivate']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>power,staticWakeViewActive:true,pwrActivateRevision:0,pwrActivateTimer:null,
   acBtnIdx:{value:2},dcBtnIdx:{value:2},retiredPowerButtonWrites:new Map(),
   getPowerBtnIdx:async()=>2,getActiveScheme:async()=>'fixture-plan',assertPowerButtonPolicy:async()=>{},
   powerButtonApplyUnconfirmed:status,powerButtonActivationPending:{value:false},PW:{YEMAN:'fixture-plan'},window:{setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(timer){timers.delete(timer);}},
   reactivateCurrentScheme:(_,scheme)=>{assert.equal(scheme,'fixture-plan');calls++;return new Promise((resolve,reject)=>{finish=resolve;fail=reject;});},
   invalidatePowerButtonReadback:()=>{invalidations++;},reconcilePowerButtons:async()=>{reads++;},
  });
  const run=()=>{const [timer,fn]=timers.entries().next().value;timers.delete(timer);fn();};
  const revoke=()=>{power={...power,admissionRevision:1};};
  const schedule=()=>functions.schedulePwrActivate({publicationBinding:{revision:power.publicationRevision}},functions.staticWakeReadbackKey(power));
  schedule();
  assert.equal(status.value,true,'saving a button action must not imply application');
  if(mode==='revoked-before')revoke();
  run();
  if(mode==='revoked-before')assert.equal(calls,0);
  else if(mode==='failure')fail(new Error('fixture activation failed'));
  else {
   if(mode==='revoked-during')revoke();
   if(mode==='superseded')schedule();
   finish();
  }
  await new Promise(setImmediate);
  assert.equal(status.value,mode!=='success',mode+' activation status');
  assert.equal(invalidations,mode==='failure'?1:0);assert.equal(reads,invalidations);
  if(mode==='superseded'){
   run();finish();await new Promise(setImmediate);
   assert.equal(status.value,false,'only the newest activation may clear the warning');
  }
  cases.push(mode);
 }
 {
  const ref=value=>({value}),power=readyPower(),slot=ref(2),msg=ref('');
  let indexReads=0,writes=0;
  const {onPwrBtn}=evaluate(select(script,['powerButtonOptions','staticWakeReadbackKey','onPwrBtn']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>power,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   staticWakeViewActive:true,acBtnIdx:slot,dcBtnIdx:ref(2),busy:ref(false),powerButtonReadbackPending:ref(false),
   powerButtonReadKey:ref(evaluate(select(script,['staticWakeReadbackKey']),powerHelpers).staticWakeReadbackKey(power)),
   powerButtonReadPublication:power.publicationRevision,
   isYemanScheme:ref(true),msg,powerButtonReadRevision:0,powerButtonWriting:false,powerButtonActivationPending:ref(false),
   canAssignPowerButtonHibernate:ref(true),hibernateSupported:ref(true),refreshHibernateState:async()=>null,
   captureSleepPowerWrite:()=>({}),getPowerBtnIdx:async()=>{indexReads++;return null;},
   setPowerBtnIdx:async()=>{writes++;},
  });
  await onPwrBtn(true,1);
  assert.equal(writes,0);
  assert.equal(indexReads,0,'an unavailable S4 preflight must not start a post-write index read');
  assert.equal(slot.value,2,'a failed S4 preflight must retain the confirmed button action');
  assert.equal(msg.value,'电源按钮设置失败：休眠状态未确认，未修改电源按钮');
  cases.push('unavailable S4 state keeps confirmed button action');
 }
 for(const observed of [3,2,null]){
  const ref=value=>({value}),power=readyPower(),status=ref(false),msg=ref(''),slot=ref(2);
  let explicitWrites=0,automaticRefresh=0,feedback=0;
  const {onPwrBtn}=evaluate(select(script,['powerButtonOptions','staticWakeReadbackKey','markPowerButtonApplyUnconfirmed','onPwrBtn']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>power,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   staticWakeViewActive:true,acBtnIdx:slot,dcBtnIdx:ref(2),busy:ref(false),powerButtonReadbackPending:ref(false),
   powerButtonReadKey:ref(evaluate(select(script,['staticWakeReadbackKey']),powerHelpers).staticWakeReadbackKey(power)),
   powerButtonReadPublication:power.publicationRevision,
   isYemanScheme:ref(true),msg,powerButtonReadRevision:0,powerButtonWriting:false,powerButtonApplyUnconfirmed:status,powerButtonActivationPending:ref(false),pwrActivateRevision:0,pwrActivateTimer:null,
   getActiveScheme:async()=>'fixture-plan',PW:{YEMAN:'fixture-plan'},retiredPowerButtonWrites:new Map(),
   captureSleepPowerWrite:()=>({}),setPowerBtnIdx:async()=>{explicitWrites++;throw Error('lost acknowledgement');},
   getPowerBtnIdx:async()=>observed,schedulePwrActivate:()=>{automaticRefresh++;},
  });
  await onPwrBtn(true,3,()=>feedback++);
  assert.equal(explicitWrites,1);assert.equal(automaticRefresh,0);assert.equal(feedback,0);
  assert.equal(slot.value,observed);assert.equal(status.value,observed===3);
  if(observed===3)assert.equal(msg.value,'');else assert.match(msg.value,/设置失败/);
  cases.push('lost acknowledgement with button readback '+observed);
 }
 const bridgeSource=fs.readFileSync(yemanFile,'utf8');
 const bridgeCases=[];
 for(const mode of ['target-stays-active','switched-before-dispatch','unknown-before-dispatch','switched-during-dispatch','unknown-after-dispatch','power-revoked-after-query']){
  const {api,state}=fixture(bridgeSource),target=api.PW.YEMAN;
  if(mode==='switched-before-dispatch')state.active=api.PW.WIN_BAL;
  if(mode==='unknown-before-dispatch')state.activeUnknown=true;
  if(mode==='switched-during-dispatch')state.beforeActivate=()=>{state.active=api.PW.WIN_BAL;};
  if(mode==='unknown-after-dispatch')state.beforeActivate=()=>{state.activeUnknown=true;};
  if(mode==='power-revoked-after-query')state.onBoundary=stage=>{if(stage==='scheme-read')state.power={...state.power,publicationRevision:state.power.publicationRevision+1};};
  const flight=api.reactivateCurrentScheme({},target);
  if(mode==='target-stays-active')await flight;
  else await assert.rejects(flight,/活动电源方案|电源状态/,mode);
  const shell=state.calls.filter(call=>call.kind==='shell'&&call.args[0]!=='/getactivescheme');
  assert.deepEqual(shell.map(call=>call.args),['switched-before-dispatch','unknown-before-dispatch','power-revoked-after-query'].includes(mode)?[]:[['/setactive','SCHEME_CURRENT']],mode);
  bridgeCases.push(mode);
 }
 // The real page and bridge share one owner while the new asynchronous scheme probe is pending.
 for(const mode of ['superseded-during-query','unmounted-during-query']){
  const {api,state}=fixture(bridgeSource),status={value:false},timers=new Map(),flights=[];
  let id=0;
  const functions=evaluate(select(script+'\nfunction retireFixtureView(){staticWakeViewActive=false;}',['staticWakeReadbackKey','markPowerButtonApplyUnconfirmed','schedulePwrActivate','retireFixtureView']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>state.power,pwrActivateRevision:0,pwrActivateTimer:null,
   acBtnIdx:{value:null},dcBtnIdx:{value:null},
   staticWakeViewActive:true,powerButtonApplyUnconfirmed:status,powerButtonActivationPending:{value:false},PW:api.PW,
   getPowerBtnIdx:async()=>0,assertPowerButtonPolicy:async()=>{},getActiveScheme:api.getActiveScheme,
   retiredPowerButtonWrites:new Map(),
   window:{setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(timer){timers.delete(timer);}},
   reactivateCurrentScheme:(...args)=>{const flight=api.reactivateCurrentScheme(...args);flights.push(flight);return flight;},
  });
  const schedule=()=>functions.schedulePwrActivate(api.captureSleepPowerWrite({},true),functions.staticWakeReadbackKey(state.power));
  const run=()=>{const [timer,fn]=timers.entries().next().value;timers.delete(timer);fn();};
  schedule();
  const schemeEntered=new Promise(resolve=>{state.onBoundary=stage=>{if(stage==='scheme-read')resolve();};});
  // The invocation of power.activeScheme has entered but its promise has not resumed.
  run();await Promise.race([schemeEntered,flights[0].then(()=>assert.fail('scheme read was not observed'))]);
  assert.equal(state.calls.filter(call=>call.kind==='active').length,1);
  if(mode==='superseded-during-query')schedule();
  else functions.retireFixtureView();
  await assert.rejects(flights[0],/请求已失效/,mode);
  const writes=()=>state.calls.filter(call=>call.args?.[0]==='/setactive').length;
  assert.equal(writes(),0);assert.equal(status.value,true);
  if(mode==='superseded-during-query'){run();await flights[1];await new Promise(setImmediate);assert.equal(writes(),1);assert.equal(status.value,false);}
  bridgeCases.push(mode);
 }
 for(const change of [{publicationRevision:18},{generation:42,publicationRevision:18}]){
  const {api,state}=fixture(bridgeSource),timers=[],reads=[];
  const key='[41,2,8,0]';
  const functions=evaluate(select(script,['staticWakeReadbackKey','sleepPowerReceiptOwner','markPowerButtonApplyUnconfirmed','schedulePwrActivate','retryPowerButtonActivation']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>state.power,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   staticWakeViewActive:true,busy:{value:false},powerButtonReadbackPending:{value:false},isYemanScheme:{value:true},
   powerButtonReadbackIncomplete:{value:false},powerButtonReadKey:{value:key},powerButtonReadPublication:17,
   powerButtonApplyUnconfirmed:{value:true},powerButtonActivationPending:{value:false},pwrActivateRevision:0,pwrActivateTimer:null,
   acBtnIdx:{value:0},dcBtnIdx:{value:0},captureSleepPowerWrite:api.captureSleepPowerWrite,
   observePowerButtonScope:scope=>reads.push(scope),invalidatePowerButtonReadback:()=>reads.push('invalidate'),
   reconcilePowerButtons:async()=>{reads.push('read');},window:{setTimeout(fn){timers.push(fn);return timers.length;}},
  });
  state.power={...state.power,...change};
  functions.retryPowerButtonActivation();
  assert.equal(timers.length,0,'an old retry control cannot schedule power scheme activation');
  assert.deepEqual(reads,[change.generation===undefined?'invalidate':functions.staticWakeReadbackKey(state.power),'read']);
  bridgeCases.push(change.generation===undefined?'explicit refresh rejects a stale publication':'explicit refresh rejects a stale generation');
 }
 // Explicit retry refreshes the active scheme, not the saved button index, and does not duplicate an in-flight retry.
 {
  const {api,state}=fixture(bridgeSource),status={value:true},pending={value:false},timers=[];let flight;
  const functions=evaluate(select(script,['staticWakeReadbackKey','sleepPowerReceiptOwner','markPowerButtonApplyUnconfirmed','schedulePwrActivate','retryPowerButtonActivation']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>state.power,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   staticWakeViewActive:true,busy:{value:false},powerButtonReadbackPending:{value:false},isYemanScheme:{value:true},PW:api.PW,
   pwrActivateRevision:0,pwrActivateTimer:null,powerButtonApplyUnconfirmed:status,powerButtonActivationPending:pending,
   acBtnIdx:{value:0},dcBtnIdx:{value:0},powerButtonReadbackIncomplete:{value:false},
   powerButtonReadKey:{value:'[41,2,8,0]'},powerButtonReadPublication:17,
   captureSleepPowerWrite:api.captureSleepPowerWrite,
   getPowerBtnIdx:async()=>0,assertPowerButtonPolicy:async()=>{},getActiveScheme:api.getActiveScheme,
   retiredPowerButtonWrites:new Map(),
   reactivateCurrentScheme:(...args)=>flight=api.reactivateCurrentScheme(...args),
   window:{setTimeout(fn,delay){assert.equal(delay,0);timers.push(fn);return timers.length;},clearTimeout(){assert.fail('unexpected retry replacement');}},
  });
  functions.retryPowerButtonActivation();functions.retryPowerButtonActivation();assert.equal(timers.length,1);
  timers.shift()();await flight;await new Promise(setImmediate);
  assert.deepEqual(state.calls.filter(c=>c.kind==='shell').map(c=>c.args),[['/setactive','SCHEME_CURRENT']]);
  assert.equal(status.value,false);assert.equal(pending.value,false);
  functions.retryPowerButtonActivation();assert.equal(timers.length,0);
  assert.match(template,/@click="retryPowerButtonActivation"/);
  bridgeCases.push('explicit refresh only, one dispatch');
 }
 for(const mode of ['success','policy-before','policy-after','policy-unreadable-before','policy-unreadable-after','policy-malformed','index-before','explicit-policy','index-during-plan-probe','policy-during-plan-probe','explicit-policy-during-plan-probe','plan-switch-during-button-check','missing-cache','missing-before','missing-after','changed-after-missing-cache']){
  const {api,state}=createSleepPowerOwnerFixture(bridgeSource),status={value:true},pending={value:false},msg={value:''},timers=[];
  let flight;
  state.buttons={ac:4,dc:1};
  const functions=evaluate(select(script,['staticWakeReadbackKey','sleepPowerReceiptOwner','markPowerButtonApplyUnconfirmed','schedulePwrActivate','retryPowerButtonActivation']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>state.power,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   staticWakeViewActive:true,busy:{value:false},powerButtonReadbackPending:{value:false},isYemanScheme:{value:true},PW:api.PW,
   pwrActivateRevision:0,pwrActivateTimer:null,powerButtonApplyUnconfirmed:status,powerButtonActivationPending:pending,msg,
   acBtnIdx:{value:3},dcBtnIdx:{value:mode.includes('missing')?null:0},powerButtonReadbackIncomplete:{value:false},
   powerButtonReadKey:{value:'[41,2,8,0]'},powerButtonReadPublication:17,
   getActiveScheme:api.getActiveScheme,retiredPowerButtonWrites:new Map(),
   getPowerBtnIdx:async ac=>!ac&&(mode==='missing-before'||(mode==='missing-after'&&state.calls.some(c=>c.args?.[0]==='/setactive')))?null:api.getPowerBtnIdx(ac),
   assertPowerButtonPolicy:api.assertPowerButtonPolicy,
   captureSleepPowerWrite:api.captureSleepPowerWrite,reactivateCurrentScheme:(...args)=>flight=api.reactivateCurrentScheme(...args),
   invalidatePowerButtonReadback:()=>{},reconcilePowerButtons:async()=>{},
   window:{setTimeout(fn){timers.push(fn);return timers.length;},clearTimeout(){assert.fail('unexpected replacement');}},
  });
  if(mode.startsWith('explicit-policy'))functions.retryPowerButtonActivation();
  else functions.schedulePwrActivate(api.captureSleepPowerWrite({},true),functions.staticWakeReadbackKey(state.power));
  if(mode==='policy-before'||mode==='explicit-policy')state.buttonPolicy={dc:0};
  let changedDuringProbe=false;
  if(mode.endsWith('during-plan-probe'))state.onBoundary=stage=>{
   if(stage==='scheme-read'&&!changedDuringProbe){
    changedDuringProbe=true;
    if(mode.startsWith('index'))state.buttons.ac=2; // Hibernate under the same active GUID and Ready receipt.
    else state.buttonPolicy={ac:0};
   }
  };
  if(mode==='plan-switch-during-button-check'){
   let originalPlanProbed=false;
   state.onBoundary=stage=>{
    if(stage==='scheme-read')originalPlanProbed=true;
    if(stage==='button-policy-read'&&originalPlanProbed){changedDuringProbe=true;state.active=api.PW.WIN_BAL;}
   };
  }
  if(mode==='policy-after')state.afterWrite=()=>{state.buttonPolicy={ac:0};};
  if(mode==='policy-unreadable-before'||mode==='policy-unreadable-after')state.onBoundary=stage=>{
   if(stage==='button-policy-read'&&(mode==='policy-unreadable-before'||state.calls.some(call=>call.args?.[0]==='/setactive')))throw Error('policy read unavailable');
  };
  if(mode==='policy-malformed')state.buttonPolicy={dc:'not-an-index'};
  if(mode==='index-before')state.buttons.ac=0;
  if(mode==='changed-after-missing-cache')state.afterWrite=()=>{state.buttons.dc=4;};
  assert.equal(timers.length,1);timers.shift()();
  const success=['success','missing-cache'].includes(mode);
  if(success)await flight;
  else await assert.rejects(flight,mode==='plan-switch-during-button-check'?/活动电源方案/:mode.includes('policy')?/Windows 策略/:/电源按钮已变化/);
  await new Promise(setImmediate);
  const writes=state.calls.filter(c=>c.kind==='shell').map(c=>c.args);
  if(mode.endsWith('during-plan-probe')||mode==='plan-switch-during-button-check')assert.equal(changedDuringProbe,true);
  assert.deepEqual(writes,success||['policy-after','policy-unreadable-after','missing-after','changed-after-missing-cache'].includes(mode)?[['/setactive','SCHEME_CURRENT']]:[],mode);
  assert.equal(status.value,!success);assert.equal(pending.value,false);
  if(mode.includes('policy'))assert.match(msg.value,/Windows 策略/);
  bridgeCases.push('button refresh '+mode);
 }
 for(const mode of ['S4-conflict-after-plan-probe','S4-lost-after-refresh','S4-unknown-before-refresh','S4-lost-at-final-plan-read','S4-healthy','no-S4-configured']){
  const {api,state}=createSleepPowerOwnerFixture(bridgeSource),status={value:true},pending={value:false},msg={value:''},timers=[];
  const hibernateSupported={value:true},fullS4Available={value:true};
  let flight,reads=0,feedback=0;
  state.buttons={ac:4,dc:mode==='no-S4-configured'?1:2};
  if(mode==='S4-conflict-after-plan-probe')state.onBoundary=stage=>{
   if(stage==='scheme-read')state.hibernateState=state=>({...state,fullS4Available:false});
  };
  if(mode==='S4-lost-after-refresh')state.afterWrite=()=>{state.enabled=false;};
  if(mode==='S4-unknown-before-refresh')state.hibernateState=state=>({...state,fullS4Available:null});
  const functions=evaluate(select(script,['staticWakeReadbackKey','markPowerButtonApplyUnconfirmed','schedulePwrActivate']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>state.power,staticWakeViewActive:true,PW:api.PW,
   pwrActivateRevision:0,pwrActivateTimer:null,powerButtonApplyUnconfirmed:status,powerButtonActivationPending:pending,msg,
   acBtnIdx:{value:3},dcBtnIdx:{value:mode==='no-S4-configured'?0:1},hibernateSupported,fullS4Available,
   refreshHibernateState:async current=>{
    reads++;const receipt=await api.readHibernateState();assert.equal(current(),true);
    hibernateSupported.value=receipt.supportedKnown?receipt.supported:null;fullS4Available.value=receipt.fullS4Available;
    return receipt.enabledKnown?receipt.enabled:null;
   },
   getPowerBtnIdx:api.getPowerBtnIdx,assertPowerButtonPolicy:api.assertPowerButtonPolicy, getActiveScheme:async()=>{
    const scheme=await api.getActiveScheme();
    if(mode==='S4-lost-at-final-plan-read')state.enabled=false;
    return scheme;
   }, retiredPowerButtonWrites:new Map(),
   reactivateCurrentScheme:(...args)=>flight=api.reactivateCurrentScheme(...args),
   invalidatePowerButtonReadback:()=>{},reconcilePowerButtons:async()=>{},
   window:{setTimeout(fn){timers.push(fn);return timers.length;},clearTimeout(){assert.fail('unexpected replacement');}},
  });
  functions.schedulePwrActivate(api.captureSleepPowerWrite({},true),functions.staticWakeReadbackKey(state.power),0,()=>feedback++);
  timers.shift()();
  const success=mode==='S4-healthy'||mode==='no-S4-configured';
  if(success||mode==='S4-lost-at-final-plan-read')await flight;else await assert.rejects(flight,/完整 S4 休眠未确认/,mode);
  await new Promise(setImmediate);
  const writes=state.calls.filter(c=>c.kind==='shell').map(c=>c.args);
  assert.deepEqual(writes,success||['S4-lost-after-refresh','S4-lost-at-final-plan-read'].includes(mode)?[['/setactive','SCHEME_CURRENT']]:[]);
  assert.equal(reads,mode==='no-S4-configured'?0:mode==='S4-healthy'||mode==='S4-lost-at-final-plan-read'?5:mode==='S4-lost-after-refresh'?3:1,mode);
  assert.equal(feedback,success?1:0,mode);
  assert.equal(status.value,!success);assert.equal(pending.value,false);
  if(!success)assert.match(msg.value,/完整 S4 休眠未确认/);
  bridgeCases.push('button refresh '+mode);
 }
 assert.match(template,/v-if="powerButtonApplyUnconfirmed"[^>]*role="status"/);
 return {pass:true,cases,bridgeCases,sourceHashes:Object.fromEntries([viewFile,yemanFile,powerSourceFile].map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')])),scope:'Actual page declarations and template binding; memory timers and power ports',realWindowsWrites:0};
}

export function createSleepPowerUiFixture(owner){
 const script=fs.readFileSync(viewFile,'utf8').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const ref=value=>({value}),busy=ref(false),msg=ref(''),acBtnIdx=ref(2),dcBtnIdx=ref(2),hibSize=ref(null),hibernateOn=ref(owner.state.enabled),hibernateSupported=ref(true),confirmOff=ref(false),sleepPreferenceWarnings={};
 const fullS4Available=ref(owner.state.enabled);
 const powerButtonApplyUnconfirmed=ref(false),powerButtonActivationPending=ref(false),powerButtonReadbackPending=ref(false);
 const hibLoading=ref(false),hibReadbackPending=ref(false);
 const wanted=['onPwrBtn','onHibernate','confirmHibernateOff','onHibSize','powerButtonOptions','staticWakeReadbackKey','markPowerButtonApplyUnconfirmed','reconcilePowerButtons','bindFixtureButtonReadback',
  'retryPowerButtonReadback','observePowerButtonScope','invalidatePowerButtonReadback',
  'beginHibernateStateWrite','finishHibernateStateWrite','invalidateHibernateState','observeHibernateScope','refreshHibernateState','reconcileHibernateState','retryHibernateStateRead','rememberHibernateSize','cachedHibernateSize','retireHibernateSizeRead','reconcileHibernateSize'];
 if(script.includes('function sleepPowerReceiptOwner('))wanted.push('sleepPowerReceiptOwner');
 if(script.includes('function showSleepPreferenceResult('))wanted.push('showSleepPreferenceResult');
 if(owner.buttonActivationPorts)wanted.push('schedulePwrActivate');
 const bind='\nfunction bindFixtureButtonReadback(){const power=getSharedPowerLifecycle();powerButtonReadKey.value=staticWakeReadbackKey(power);powerButtonReadPublication=power?.publicationRevision;hibStatePowerKey=powerButtonReadKey.value;hibStateReadPublication=power?.publicationRevision;}';
 const functions=evaluate(select(script+bind,wanted),{busy,msg,acBtnIdx,dcBtnIdx,hibSize,hibernateOn,hibernateSupported,confirmOff,sleepPreferenceWarnings,readHibernateState:owner.readPageHibernateState??owner.api.readHibernateState,isYemanScheme:ref(true),powerButtonReadRevision:0,powerButtonWriting:false,
  setPowerBtnIdx:owner.api.setPowerBtnIdx,getPowerBtnIdx:owner.api.getPowerBtnIdx,assertPowerButtonPolicy:owner.api.assertPowerButtonPolicy,assertPowerButtonBattery:owner.api.assertPowerButtonBattery,setHibernate:owner.api.setHibernate,setHibernateSize:owner.api.setHibernateSize,readHibernateSize:owner.api.readHibernateSize,
  staticWakeViewActive:true,hibReadbackPending,powerButtonReadbackPending,powerButtonApplyUnconfirmed,powerButtonActivationPending,pwrActivateRevision:0,pwrActivateTimer:null,
  hibStateRevision:0,hibStatePowerKey:undefined,hibStateReadPublication:undefined,hibStateWriting:false,hibLoading,hibReadbackInFlight:ref(null),hibSizePowerKey:undefined,retireHibernateConfirmation:()=>{confirmOff.value=false;},hibernateConfirmation:undefined,hibernateConfirmPanel:ref(null),ownsHibernateConfirm:()=>false,retireHibernateSizeDraft:()=>{},retiredPowerButtonWrites:new Map(),
  hibSizeRevision:0,hibSizeReadbackPending:ref(false),hibSizeReadbackInFlight:ref(null),hibSizePending:ref(null),
  fullS4Available,sleepCapabilities:ref(null),canUseHibernate:{get value(){return hibernateOn.value===true&&fullS4Available.value===true;}},
  canAssignPowerButtonHibernate:{get value(){return !hibLoading.value&&!hibReadbackPending.value&&hibernateSupported.value===true&&(hibernateOn.value===false||(hibernateOn.value===true&&fullS4Available.value===true));}},
  activeSchemeGuid:ref(owner.api.PW.YEMAN),getActiveScheme:owner.readActiveScheme??(async()=>owner.state.active??owner.api.PW.YEMAN),
  PW:owner.api.PW,acPowerButtonMenu:ref(null),dcPowerButtonMenu:ref(null),powerButtonReadKey:ref(undefined),powerButtonReadPublication:undefined,powerButtonReadbackInFlight:ref(owner.buttonReadbackIdle ? null : false),
  captureSleepPowerWrite:owner.api.captureSleepPowerWrite,...(owner.buttonActivationPorts??{schedulePwrActivate:submitted=>owner.state.delayedRefresh=submitted}),nextTick:async()=>{},document:{querySelector:()=>null},focusGamepadElement:()=>{},staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,getSharedPowerLifecycle:()=>owner.state.power,...powerHelpers});
 functions.bindFixtureButtonReadback();
 return {functions,busy,msg,acBtnIdx,dcBtnIdx,hibSize,hibernateOn,confirmOff,hibReadbackPending,sleepPreferenceWarnings,powerButtonApplyUnconfirmed,powerButtonActivationPending,powerButtonReadbackPending};
}

export async function runSleepButtonHibernatePublication(out){
 const source=fs.readFileSync(yemanFile,'utf8'),cases=[];
 const renew=f=>{f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
 const writes=f=>f.state.calls.filter(call=>call.kind==='shell');
 const test=async(name,run)=>{await run();cases.push(name);};
 for(const boundary of ['first plan probe','AC index','last plan probe'])await test('Button readback rejects a newer publication during '+boundary,async()=>{
  const f=createSleepPowerOwnerFixture(source);
  let planReads=0,indexReads=0,change=true;
  const publish=()=>{if(change)f.state.power={...f.state.power,publicationRevision:18};};
  const ui=createSleepPowerUiFixture({...f,
   readActiveScheme:async()=>{
    planReads++;
    if(boundary===(planReads===1?'first plan probe':'last plan probe'))publish();
    return f.api.PW.YEMAN;
   },
   api:{...f.api,getPowerBtnIdx:async ac=>{
    indexReads++;
    if(ac&&boundary==='AC index')publish();
    return change?3:0;
   }},
  });
  ui.functions.invalidatePowerButtonReadback();
  await ui.functions.reconcilePowerButtons();
  assert.equal(f.state.power.publicationRevision,18);
  assert.equal(ui.powerButtonReadbackPending.value,true,'stale readback must not enable editing');
  assert.equal(ui.acBtnIdx.value,2);assert.equal(ui.dcBtnIdx.value,2);
  assert.equal(planReads,boundary==='last plan probe'?2:1);
  assert.equal(indexReads,boundary==='first plan probe'?0:2);
  change=false;
  await ui.functions.reconcilePowerButtons();
  assert.equal(ui.powerButtonReadbackPending.value,false);
  assert.equal(ui.acBtnIdx.value,0);assert.equal(ui.dcBtnIdx.value,0);
  assert.equal(writes(f).length,0);
 });
 for(const mode of ['queued','in-flight','second-plan-lost'])await test('New button edit retires previous activation: '+mode,async()=>{
  const f=createSleepPowerOwnerFixture(source),timers=new Map(),edits=[],cues=[],dispatches=[];
  let nextTimer=0,nextPlan,oldApply;
  const ui=createSleepPowerUiFixture({...f,
   readActiveScheme:()=>nextPlan??Promise.resolve(f.api.PW.YEMAN),
   api:{...f.api,setPowerBtnIdx:async(ac,index)=>{edits.push([ac,index]);return {saved:true};}},
   buttonActivationPorts:{
    window:{setTimeout(fn,delay){assert.equal(delay,2000);timers.set(++nextTimer,fn);return nextTimer;},clearTimeout(id){timers.delete(id);}},
    reactivateCurrentScheme:(_submitted,_plan,current)=>new Promise(resolve=>{
     oldApply=()=>{if(current())dispatches.push('apply');resolve();};
    }),
   },
  });
  const fire=()=>{const [id,fn]=timers.entries().next().value;timers.delete(id);fn();};
  await ui.functions.onPwrBtn(true,3,()=>cues.push('AC'));
  assert.equal(timers.size,1);
  if(mode==='in-flight')fire();
  let release;
  nextPlan=new Promise(resolve=>{release=resolve;});
  const second=ui.functions.onPwrBtn(false,0,()=>cues.push('DC'));
  assert.equal(ui.busy.value,true);
  assert.equal(timers.size,0,'the first edit still has a live timer at the second edit boundary');
  if(mode==='in-flight'){
   oldApply();await new Promise(setImmediate);
   assert.deepEqual(dispatches,[],'the first edit can still apply while the second edit owns the page');
  }
  assert.equal(ui.powerButtonApplyUnconfirmed.value,true);
  assert.equal(ui.powerButtonActivationPending.value,false);
  assert.deepEqual(cues,[]);
  const failed=mode==='second-plan-lost';
  release(failed?f.api.PW.WIN_BAL:f.api.PW.YEMAN);await second;
  assert.deepEqual(edits,failed?[[true,3]]:[[true,3],[false,0]]);
  assert.equal(timers.size,failed?0:1);
  if(!failed){fire();oldApply();await new Promise(setImmediate);}
  assert.deepEqual(dispatches,failed?[]:['apply']);
  assert.deepEqual(cues,failed?[]:['DC']);
  assert.equal(ui.powerButtonApplyUnconfirmed.value,failed);
 });
 for(const side of ['ac','dc'])await test('Conflicting button policy blocks the write on '+side,async()=>{
  const f=createSleepPowerOwnerFixture(source);
  f.state.buttonPolicy={[side]:0};
  await assert.rejects(f.api.setPowerBtnIdx(side==='ac',3),/Windows 策略/);
  assert.equal(writes(f).length,0);
  await f.api.setPowerBtnIdx(side!=='ac',3);
  assert.equal(writes(f).length,1);
 });
 for(const stage of ['before','after'])await test('Interactive button requires a typed policy receipt '+stage+' save',async()=>{
  for(const ac of [true,false])for(const fault of ['unreadable','missing-envelope','string-dword','null-envelope']){
   const f=createSleepPowerOwnerFixture(source),ui=createSleepPowerUiFixture(f),side=ac?'ac':'dc';
   let feedback=0;
   const arm=()=>{f.state.buttonPolicyFault=fault;if(fault==='unreadable')f.state.onBoundary=event=>{if(event==='button-policy-read')throw Error('access denied');};
    if(fault==='string-dword')f.state.buttonPolicy={[side]:'4'};};
   if(stage==='before')arm();else f.state.afterWrite=arm;
   await ui.functions.onPwrBtn(ac,3,()=>feedback++);
   assert.equal(feedback,0);assert.equal(writes(f).length,stage==='before'?0:1);
   assert.equal(f.state.buttons[side],stage==='before'?0:4);
   assert.match(ui.msg.value,/无法确认.*电源按钮 Windows 策略/);
   assert.equal(ui.powerButtonApplyUnconfirmed.value,stage==='after');
   assert.equal(f.state.delayedRefresh,undefined);
  }
 });
 await test('Conflicting button policy does not enable hibernation as a side effect',async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;f.state.buttonPolicy={ac:0};
  const ui=createSleepPowerUiFixture(f);
  await ui.functions.onPwrBtn(true,1,()=>assert.fail('Conflict cannot accept the click'));
  assert.match(ui.msg.value,/Windows 策略/);assert.equal(f.state.enabled,false);assert.equal(writes(f).length,0);
 });
 for(const mode of ['policy-unreadable','policy-malformed','plan-switched'])await test('Unconfirmed S4 button prerequisites do not enable hibernation: '+mode,async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;
  if(mode==='policy-malformed')f.state.buttonPolicy={ac:'not-an-index'};
  f.state.onBoundary=stage=>{
   if(stage!=='button-policy-read')return;
   if(mode==='policy-unreadable')throw Error('policy read failed');
   if(mode==='plan-switched')f.state.active=f.api.PW.WIN_BAL;
  };
  const ui=createSleepPowerUiFixture(f);
  await ui.functions.onPwrBtn(true,1,()=>assert.fail('Unconfirmed prerequisites cannot accept the click'));
  assert.deepEqual(writes(f),[],mode+' must not mutate either the switch or the button');
  assert.equal(f.state.enabled,false);assert.equal(f.state.delayedRefresh,undefined);
  if(mode!=='plan-switched')assert.match(ui.msg.value,/Windows 策略/);
 });
 for(const mode of ['absent','unknown','retired','confirmed'])await test('DC button S4 preparation requires an owned battery receipt: '+mode,async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;
  if(mode!=='confirmed'&&mode!=='retired')f.state.battery=mode==='absent'?false:null;
  if(mode==='retired')f.state.onBoundary=stage=>{if(stage==='battery-read')renew(f);};
  const ui=createSleepPowerUiFixture(f);let accepted=0;
  await ui.functions.onPwrBtn(false,1,()=>accepted++);
  if(mode==='confirmed'){
   assert.deepEqual(writes(f).map(call=>call.args.slice(0,2).join(' ')),['/hibernate on','/hibernate /type','/setdcvalueindex '+f.api.PW.YEMAN]);
   assert.equal(accepted,0,'a saved index is not an activation receipt');
   assert(f.state.delayedRefresh);assert.equal(f.state.enabled,true);
  }else{
   assert.equal(f.state.enabled,false,mode+' battery must not enable S4');
   assert.deepEqual(writes(f),[]);assert.equal(accepted,0);assert.equal(f.state.delayedRefresh,undefined);
  }
 });
 await test('Publication retired during button policy read cannot dispatch a write',async()=>{
  const f=createSleepPowerOwnerFixture(source);
  f.state.onBoundary=stage=>{if(stage==='button-policy-read')renew(f);};
  await assert.rejects(f.api.setPowerBtnIdx(true,3),/电源状态/);
  assert.equal(writes(f).length,0);
 });
 await test('Policy arriving during the write cannot accept a matching stored index',async()=>{
  const f=createSleepPowerOwnerFixture(source),ui=createSleepPowerUiFixture(f);
  f.state.afterWrite=()=>{f.state.buttonPolicy={ac:0};};
  await ui.functions.onPwrBtn(true,3,()=>assert.fail('Conflict cannot accept the click'));
  assert.equal(f.state.buttons.ac,4);assert.equal(writes(f).length,1);
  assert.equal(ui.powerButtonApplyUnconfirmed.value,true);assert.match(ui.msg.value,/Windows 策略/);
  assert.equal(f.state.delayedRefresh,undefined);
 });
 await test('Button S4 linkage shares one submission across index, enable, full, size and delayed refresh',async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;
  const ui=createSleepPowerUiFixture(f);ui.functions.rememberHibernateSize(60,ui.functions.staticWakeReadbackKey(f.state.power));
  let feedback=0;await ui.functions.onPwrBtn(true,1,()=>feedback++);
  assert.equal(feedback,0,'a saved index is not an activation receipt');
  assert(f.state.delayedRefresh);assert.equal(f.state.enabled,true);assert.equal(f.state.size,60);
  await f.api.reactivateCurrentScheme(f.state.delayedRefresh);
  assert.deepEqual(writes(f).map(c=>c.args[0]==='/setacvalueindex'?'button':c.args.join(' ')),['/hibernate on','/hibernate /type full','/hibernate /size 60','button','/setactive SCHEME_CURRENT']);
  for(const c of writes(f))assert.equal(c.admission.expectedPowerPublicationRevision,17);
 });
 await test('Renewed Ready cannot revive the delayed refresh',async()=>{
  const f=createSleepPowerOwnerFixture(source),ui=createSleepPowerUiFixture(f);
  await ui.functions.onPwrBtn(true,3);assert(f.state.delayedRefresh);renew(f);
  await assert.rejects(f.api.reactivateCurrentScheme(f.state.delayedRefresh),/电源状态/);
  assert.equal(writes(f).length,1);assert.equal(ui.acBtnIdx.value,3);
 });
 await test('Revocation after hibernate-on commit stops full-file and size writes without rollback',async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;f.state.afterWrite=()=>renew(f);
  await assert.rejects(f.api.setHibernate(true),/电源状态/);
  assert.equal(f.state.enabled,true);assert.deepEqual(writes(f).map(c=>c.args.join(' ')),['/hibernate on']);
 });
 await test('Size draft cannot borrow renewed Ready before its first write',async()=>{
  const f=createSleepPowerOwnerFixture(source),draft=f.api.captureSleepPowerWrite({},true);renew(f);
  await assert.rejects(f.api.setHibernateSize(60,draft),/电源状态/);assert.equal(writes(f).length,0);assert.equal(f.state.size,40);
 });
 await test('Late DC request is rejected before the queued native mutation',async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.onBoundary=stage=>{if(stage==='native-dispatch')renew(f);};
  await assert.rejects(f.api.setPowerBtnIdx(false,1),/original power publication expired/);assert.equal(f.state.buttons.dc,0);
 });
 for(const boundary of ['write-return','final-plan-return','before-first-write'])await test('Same-scope publication replaces button click at '+boundary,async()=>{
  const f=createSleepPowerOwnerFixture(source); let plans=0,writes=0,cues=0;
  const republish=()=>{f.state.power={...f.state.power,publicationRevision:18};};
  const ui=createSleepPowerUiFixture({...f,readActiveScheme:async()=>{
   if(++plans===(boundary==='before-first-write'?1:2)&&boundary!=='write-return')republish();
   return f.api.PW.YEMAN;
  },api:{...f.api,
   setPowerBtnIdx:async()=>{
    writes++;f.state.buttons.ac=4;
    if(boundary==='write-return')republish();
    return {saved:true};
   },
  }});
  await ui.functions.onPwrBtn(true,3,()=>cues++);
  assert.equal(cues,0);assert.equal(f.state.delayedRefresh,undefined);
  assert.equal(writes,boundary==='before-first-write'?0:1);
  if(writes){
   // Same-key retirement starts a readback in finally; let it finish first.
   await new Promise(setImmediate);
   ui.functions.bindFixtureButtonReadback();await ui.functions.reconcilePowerButtons();
   assert.equal(ui.acBtnIdx.value,3);assert.equal(ui.powerButtonApplyUnconfirmed.value,true);
  }
 });
 await test('Retired button receipt cannot schedule activation; fresh readback does not claim application',async()=>{
  const f=createSleepPowerOwnerFixture(source);
  let finish,submitted,feedback=0;
  const entered=new Promise(resolve=>{submitted=resolve;});
  const ui=createSleepPowerUiFixture({...f,api:{...f.api,setPowerBtnIdx:()=>new Promise(resolve=>{finish=resolve;submitted();})}});
  const pending=ui.functions.onPwrBtn(true,3,()=>feedback++);
  assert.equal(await Promise.race([entered.then(()=>true),pending.then(()=>false)]),true,'fixture must reach button dispatch');
  renew(f);f.state.buttons.ac=4;finish({saved:true});await pending;
  assert.equal(ui.acBtnIdx.value,null);assert.equal(feedback,0);assert.equal(ui.busy.value,false);assert.equal(f.state.delayedRefresh,undefined);
  ui.functions.bindFixtureButtonReadback();await ui.functions.reconcilePowerButtons();
  assert.equal(ui.acBtnIdx.value,3);assert.equal(ui.powerButtonApplyUnconfirmed.value,true);
  assert.equal(feedback,0);assert.equal(f.state.delayedRefresh,undefined);assert.equal(writes(f).length,0);
 });
 for(const ac of [true,false])await test('Unreadable button write remains unconfirmed after explicit readback: '+(ac?'AC':'DC'),async()=>{
  const f=createSleepPowerOwnerFixture(source);
  let unreadable=true,feedback=0,attempts=0;
  const ui=createSleepPowerUiFixture({...f,api:{...f.api,
   setPowerBtnIdx:async(isAc)=>{attempts++;assert.equal(isAc,ac);f.state.buttons[ac?'ac':'dc']=4;throw Error('fixture lost write receipt');},
   getPowerBtnIdx:isAc=>isAc===ac&&unreadable?Promise.resolve(null):f.api.getPowerBtnIdx(isAc),
  }});
  const selected=ac?ui.acBtnIdx:ui.dcBtnIdx;
  await ui.functions.onPwrBtn(ac,3,()=>feedback++);
  assert.equal(selected.value,null);assert.equal(ui.powerButtonApplyUnconfirmed.value,false);
  unreadable=false;ui.functions.retryPowerButtonReadback();await new Promise(setImmediate);
  assert.equal(selected.value,3);assert.equal(ui.powerButtonApplyUnconfirmed.value,true);
  assert.equal((ac?ui.dcBtnIdx:ui.acBtnIdx).value,2);
  assert.equal(attempts,1);assert.equal(feedback,0);assert.equal(f.state.delayedRefresh,undefined);assert.equal(writes(f).length,0);
 });
 const inputs=Object.fromEntries([yemanFile,viewFile,powerSourceFile,'tools/boot_modes_fixture/sleepTimeouts.mjs'].map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
 fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({status:'PASS',cases,inputs,scope:'Actual bridge and page function slices; native dispatch, Windows writes and scheduling are memory ports.'},null,2)+'\n',{flag:'wx'});
 return cases.length;
}
/** Original boot-sleep case: actual producer, actual setter and repository,
 * original native file lock/writer. No scan/worker/power terminal is invoked. */
export async function runSleepStaticBootPreferences(out,args=[],options={}){
 const native=options.native;assert(native&&typeof native.invoke==='function','Original owned native file writer required');
 const modes=['global','xbox','steam','xbox-steam'],kinds=['apply','absent','stale-input','stale-mode','unrelated','ordinary'];
 const specs=modes.flatMap(mode=>[true,false].flatMap(enabled=>kinds.map(kind=>({mode,enabled,kind,key:mode+'/'+(enabled?'on':'off')+'/'+kind}))));
 for(const mode of modes.filter(mode=>mode!=='global'))for(const enabled of [true,false])specs.push({mode,enabled,kind:'follow',key:mode+'/'+(enabled?'on':'off')+'/follow'});
 for(const mode of modes)specs.push({mode,enabled:true,kind:'invalid',key:mode+'/invalid'});
 const extra=[];for(const mode of modes){for(const enabled of [true,false])extra.push({mode,enabled,kind:'capture-missing',key:mode+'/'+(enabled?'on':'off')+'/capture-missing'});for(const kind of ['stale-input-native','stale-mode-native'])extra.push({mode,enabled:true,kind,key:mode+'/on/'+kind});}
 specs.push(...extra);
 const only=args.filter(arg=>arg.startsWith('--sleep-static-only='));assert(only.length<=1,'Duplicate static sleep selector');
 const supplement=args.includes('--sleep-static-supplement');assert(!supplement||!only.length,'Choose exact static sleep case or supplement');
 const selected=supplement?extra:only.length?specs.filter(s=>s.key===only[0].slice('--sleep-static-only='.length)):specs;assert(selected.length,'Unknown static sleep selection');
 const source=fs.readFileSync(yemanFile,'utf8'),selectedSetter=select(source,['setStaticWakeAutoScanEnabled']);
 fs.writeFileSync(path.join(out,'actual-static-wake-setter.ts'),selectedSetter,{flag:'wx'});
 const {createDiskRuntime}=await import('./diskSettings.mjs');
 const disk=await createDiskRuntime(path.join(out,'sleep-static-disk'),native,{moduleDirectory:path.join(out,'sleep-static-runtime')});
 const initial=await disk.a.repository.loadSettings();Object.assign(disk.a.ports.settings,clone(initial));
 const seed=clone(initial);seed.input.startupObservedBoot='sleep-static-configuration-boot';
 const rows=[];let complete=false;
 try{
  for(const s of selected){
   disk.writeRaw(seed);const a=await disk.moduleAt('case-'+rows.length),q=a.ports,r=a.repository;
   if(s.kind==='capture-missing'){
    const data=clone(seed);data.sleep.staticWakeAutoScanEnabled=s.enabled;disk.writeRaw(data);r.clearSettingsCache();const before=await r.loadSettings();Object.assign(q.settings,clone(before));
    delete q.settings.sleep.staticWakeAutoScanEnabled; // Native guard status does not own this durable preference.
    const captured=await a.boot.captureBootModeSnapshot(),after=disk.read(),reopened=await disk.moduleAt('capture-reopen-'+rows.length),loaded=await reopened.repository.loadSettings();
    rows.push({key:s.key,before,after,reopened:clone(loaded),captured:captured.sleep??null,writes:[],error:null});
    assert.equal(captured.sleep,undefined,'Shared sleep must not be captured '+s.key);
    assert.deepEqual(after,before);assert.equal(loaded.sleep.staticWakeAutoScanEnabled,s.enabled);continue;
   }
   const input=await r.loadSettings();Object.assign(q.settings,clone(input));
   const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());
   doc.current=s.mode;doc.boot=s.mode;doc.bootEnabled=true;
   for(const scene of Object.values(doc.scenes))delete scene.overrides.sleep;
   const rootValue=!s.enabled;
   doc.global.sleep={config:{staticWakeAutoScanEnabled:!s.enabled}};
   if(s.kind==='apply'||s.kind==='unrelated'||s.kind.startsWith('stale-')){
    if(s.mode==='global')doc.global.sleep.config.staticWakeAutoScanEnabled=s.enabled;
    else doc.scenes[s.mode].overrides.sleep={...clone(doc.global.sleep),config:{...clone(doc.global.sleep.config),staticWakeAutoScanEnabled:s.enabled}};
   }else if(s.kind==='follow')doc.global.sleep.config.staticWakeAutoScanEnabled=s.enabled;
   else if(s.kind==='absent')delete doc.global.sleep.config.staticWakeAutoScanEnabled;
   else if(s.kind==='invalid')doc.global.sleep.config.staticWakeAutoScanEnabled='true';
   const data=clone(seed);data.sleep.staticWakeAutoScanEnabled=rootValue;data.extensions.bootModes=clone(doc);
   data.gameProfiles={...data.gameProfiles,'C:/fixture/retain-static-game.exe':{sentinel:'dedicated-retained'}};
   disk.writeRaw(data);r.clearSettingsCache();const before=await r.loadSettings();Object.assign(q.settings,clone(before));
   const setter=evaluate(selectedSetter,{saveSettingsSection:r.saveSettingsSection});
   const writes=[];
   q.hooks.sleepStaticWrite=async(enabled,origin)=>{writes.push({enabled,origin:clone(origin)});};
   let result;
   if(s.kind==='ordinary')await setter.setStaticWakeAutoScanEnabled(s.enabled);
   else{
    if(s.kind==='unrelated'){
     await r.saveSettingsSection('startupDesired',{fanControl:!before.startupDesired.fanControl});
     Object.assign(q.settings,clone(await r.loadSettings()));
    }
    result=await a.boot.applyBootMode(s.mode,doc,{startup:true});
   }
   const after=disk.read(),reopened=await disk.moduleAt('reopen-'+rows.length),loaded=await reopened.repository.loadSettings();
   rows.push({key:s.key,before:clone(before),after:clone(after),reopened:clone(loaded),writes,receipt:result?.receipt??null});
   assert.deepEqual(writes,[],'Four modes reached the retired static wake writer '+s.key);
   if(s.kind==='ordinary'){
    assert.equal(after.sleep.staticWakeAutoScanEnabled,s.enabled);
    assert.deepEqual(after.extensions.bootModes,before.extensions.bootModes,'Shared setting modified mode data '+s.key);
   }else{
    assert.equal(after.sleep.staticWakeAutoScanEnabled,rootValue,'Legacy mode changed shared sleep '+s.key);
    assert.equal(result.document.activeSnapshot.sleep,undefined);assert.equal(result.receipt.modules.sleep,undefined);
    if(s.kind==='unrelated')assert.equal(after.startupDesired.fanControl,!before.startupDesired.fanControl,'Common fan edit was lost');
   }
   assert.equal(loaded.sleep.staticWakeAutoScanEnabled,after.sleep.staticWakeAutoScanEnabled);
   assert.deepEqual(after.gameProfiles,before.gameProfiles);assert.deepEqual(after.games,before.games);
   a.boot.cancelBootModeDeferredMouse();a.boot.cancelBootModeLaunches();
  }
  complete=true;
 }finally{
  disk.a.boot.cancelBootModeDeferredMouse();disk.a.boot.cancelBootModeLaunches();disk.flush();
  fs.writeFileSync(path.join(out,'sleep-static-config.json'),JSON.stringify({complete,actualRows:rows.length,selectedNames:selected.map(s=>s.key),rows,
   sourceHashes:{[yemanFile]:createHash('sha256').update(source).digest('hex')},actualSetter:selectedSetter,realScans:0,realPowerCommands:0,
   scope:'Actual boot producer and actual setStaticWakeAutoScanEnabled, real repository/native file transactions and fresh reopens; no scan or sleep engine'},null,2)+'\n',{flag:'wx'});
 }
 return {actualRows:rows.length,selectedNames:selected.map(s=>s.key),realScans:0};
}

export async function runSleepPowerBootOwner(out,args=[]){
 const choice=name=>args.find(value=>value.startsWith('--sleep-power-owner-'+name+'='))?.split('=').slice(1).join('=');
 const sourceFile=choice('source')||yemanFile,source=fs.readFileSync(sourceFile,'utf8');
 const modes=['global','xbox','steam','xbox-steam'],kinds=['revision','hash','mode','result','observed','ack','unrelated','current'];
 const writes=['native-dispatch-1','shell-return-1'],operations=[];
 const sizeBody=select(source,['setHibernateSize']);
 const sizeStages=sizeBody.includes('fullS4Available')
  ?['hibernate-read-1',...writes,...(sizeBody.includes('confirmedSize')?['registry-read-1','hibernate-read-2']:['hibernate-read-2','registry-read-1'])]
  :[...writes,'native-dispatch-2','shell-return-2','hibernate-read-1','registry-read-1'];
 for(const field of ['screen','sleep','hibernate'])for(const ac of [true,false])operations.push({name:'timeout-'+field+'-'+(ac?'ac':'dc'),stages:[...writes,'registry-read-1','scheme-read-1','native-dispatch-2','shell-return-2','scheme-read-2'],timeout:true,run:(api,options)=>api.setSleepTimeout(field,ac,1,options)});
 for(const ac of [true,false])operations.push({name:'button-'+(ac?'ac':'dc'),stages:[...(ac?[]:['battery-read-1']),...writes,'registry-read-1'],run:(api,options)=>api.setPowerBtnIdx(ac,3,options)});
 const hibernateEnablePreflight=select(source,['setHibernate']).includes('before.supportedKnown');
 const hibernateOnStages=hibernateEnablePreflight
  ?['hibernate-read-1',...writes,'native-dispatch-2','shell-return-2','hibernate-read-2']
  :[...writes,'native-dispatch-2','shell-return-2','hibernate-read-1'];
 operations.push({name:'hibernate-on',stages:hibernateOnStages,run:(api,options)=>api.setHibernate(true,options)},
  {name:'hibernate-off',stages:[...writes,'hibernate-read-1'],run:(api,options)=>api.setHibernate(false,options)},
  {name:'hibernate-size',stages:sizeStages,run:(api,options)=>api.setHibernateSize(60,options)},
  {name:'refresh',stages:writes,run:(api,options)=>api.reactivateCurrentScheme(options)});
 const selected={mode:choice('mode'),operation:choice('operation'),stage:choice('stage'),kind:choice('kind')};
 for(const [name,values]of Object.entries({mode:modes,operation:operations.map(o=>o.name),stage:[...new Set(operations.flatMap(o=>o.stages))],kind:kinds}))assert(!selected[name]||values.includes(selected[name]),'Unknown sleep owner '+name);
 const defaults=JSON.parse(fs.readFileSync('PowerControl/settings-defaults-v1.json','utf8')),rows=[],ordinary=[];
 const raw=out===undefined?null:path.join(out,'sleep-power-owner-observations.jsonl');
 if(raw)fs.closeSync(fs.openSync(raw,'wx'));
 const fixtures=new Map(),make=(operation,mode)=>{
  if(!fixtures.has(operation.name)){
   const settings={},counter={reads:0},preferences={loadSettings:async()=>{counter.reads++;return clone(settings);}};
   const f=operation.timeout?fixture(source,preferences):createSleepPowerOwnerFixture(source,preferences);
   fixtures.set(operation.name,{...f,settings,counter,reads:()=>counter.reads});
  }
  const f=fixtures.get(operation.name);for(const key of Object.keys(f.settings))delete f.settings[key];Object.assign(f.settings,clone(defaults));
  f.settings.input.revision=7;f.settings.extensions={bootModes:{schema:1,revision:3,current:mode,boot:mode}};f.counter.reads=0;f.state.calls=[];delete f.state.onBoundary;
  f.context={input:clone(f.settings.input),extensions:clone(f.settings.extensions)};return f;
 };
 for(const mode of modes)for(const operation of operations)for(const stage of operation.stages)for(const kind of kinds){
  if(Object.entries(selected).some(([name,value])=>value&&value!==({mode,operation:operation.name,stage,kind})[name]))continue;
  const f=make(operation,mode),counts={},allowed=['ack','unrelated','current'].includes(kind);let changed=false,at=0;
  f.state.onBoundary=boundary=>{const label=boundary+'-'+(counts[boundary]=(counts[boundary]||0)+1);if(changed||label!==stage)return;changed=true;at=f.state.calls.length;
   if(kind==='revision')f.settings.input.revision++;
   if(kind==='hash')f.settings.input.diagnostics.inputLoggingEnabled=!f.settings.input.diagnostics.inputLoggingEnabled;
   if(kind==='mode')f.settings.extensions.bootModes.revision++;
   if(kind==='result')f.settings.extensions.bootModesStartupResult={schema:1,revision:99};
   if(kind==='observed')f.settings.input.startupObservedBoot='replacement-boot';
   if(kind==='ack')f.settings.input.hostAcknowledgedRevision=17;
   if(kind==='unrelated')f.settings.extensions.peer={keep:true};
  };
  let result,error='';try{result=await operation.run(f.api,{origin:'boot-mode',bootContext:f.context});}catch(e){error=String(e);}
  const late=f.state.calls.slice(at).filter(c=>c.kind==='shell'),row={mode,operation:operation.name,stage,kind,changed,allowed,error,result,lateCommands:late.map(c=>c.args),requests:f.state.calls.filter(c=>c.kind==='shell').map(c=>({args:c.args,bootContextPresent:!!c.bootContext})),ownerReads:f.reads()};
  if(raw)fs.appendFileSync(raw,JSON.stringify(row)+'\n');
  assert(changed,'Sleep boundary not reached '+JSON.stringify(row));
  if(allowed){assert(!error,JSON.stringify(row));assert(row.requests.every(r=>r.bootContextPresent),'Sleep context missing on actual writer call');}
  else{assert(error,'Expired sleep request was accepted '+JSON.stringify(row));assert.match(error,/BOOT_PREFERENCE_REQUEST_EXPIRED/,'Unrelated error is not owner rejection '+JSON.stringify(row));assert.equal(late.length,0,'Expired sleep request reached later command '+JSON.stringify(row));}
  rows.push(row);
 }
 assert(rows.length,'No selected operation/stage pair');
 for(const operation of operations){const f=make(operation,'global');await operation.run(f.api,{origin:'runtime'});assert.equal(f.reads(),0);assert(f.state.calls.filter(c=>c.kind==='shell').every(c=>!c.bootContext));ordinary.push({operation:operation.name,ownerReads:0,unscopedWirePreserved:true});}
 const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const inputs=[...new Set([sourceFile,yemanFile,viewFile,'tools/boot_modes_selftest.mjs','tools/boot_modes_fixture/sleepTimeouts.mjs','PowerControl/settings-defaults-v1.json',...ownershipGlobals().inputs])].map(file=>({path:path.resolve(file),bytes:fs.statSync(file).size,sha256:hash(file)}));
 const result={status:'PASS',actualRows:rows.length,expectedAllRows:modes.length*kinds.length*operations.reduce((n,o)=>n+o.stages.length,0),selected,operations:operations.map(o=>({name:o.name,stages:o.stages})),ordinaryControls:ordinary,inputs,sourceFile:path.resolve(sourceFile),scope:'Original AST sleep writers and actual preference guard; inert Windows shell/registry/native-owner terminal. No real powercfg, device, sleep, installed UI or full native main execution.'};
 if(out!==undefined)fs.writeFileSync(path.join(out,'sleep-power-owner-result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 return result;
}
export async function checkSleepTimeoutGesturePublication(source=fs.readFileSync(yemanFile,'utf8')){
 const f=fixture(source),v=ui(f);let release,feedback=0;
 v.ports.getActiveScheme=()=>new Promise(resolve=>{release=resolve;v.ports.getActiveScheme=async()=>f.state.active;});
 const first=v.functions.onSleepTimeout('sleep',true,1,()=>{feedback++;});
 assert.equal(typeof release,'function');
 f.state.power={...f.state.power,publicationRevision:18};
 release(f.state.active);await first;
 assert.equal(f.state.calls.filter(c=>c.kind==='shell').length,0);
 assert.equal(v.sleepTimeouts.acSleep,60);assert.match(v.msg.value,/电源状态已变化/);assert.equal(feedback,0);
 await v.functions.bindFixtureReadback();
 await v.functions.onSleepTimeout('sleep',true,1,()=>{feedback++;});
 assert.equal(f.stored('sleep',true),60);assert.equal(f.live('sleep',true),60);assert.equal(feedback,1);
 assert.deepEqual(f.state.calls.filter(c=>c.kind==='shell').map(c=>c.admission.expectedPowerPublicationRevision),[18,18]);
 return {pass:true,staleGestureWrites:0,freshGestureWrites:2,realWindowsWrites:0};
}

export async function runSleepTimeouts(out,args=[]){
 const guardPorts=()=>({standbyFanLease:{value:false},deckS3Device:{value:false},deckS3Saving:{value:false},deckConfirmAt:undefined,
  document:{activeElement:null},HTMLElement:class {}});
 const beforeDir=args.includes('--before-dir')?args[args.indexOf('--before-dir')+1]:null;
 const s4Only=args.includes('--s4-admission-only');
 assert(beforeDir||s4Only||args.includes('--publication-only'),'--before-dir is required for the historical idle-fix control');
 const source=fs.readFileSync(yemanFile,'utf8'),old=beforeDir&&fs.readFileSync(path.join(beforeDir,yemanFile),'utf8');
 const files=[yemanFile,viewFile,powerSourceFile,'tools/boot_modes_selftest.mjs','tools/boot_modes_fixture/sleepTimeouts.mjs'];
 const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex'),pins=Object.fromEntries(files.map(file=>[file,hash(file)]));
 const report={pass:false,scope:'Actual AST declaration slices of timeout bridge/current-plan refresh/readback and Vue save handler; memory Windows terminals. No installed app, hardware, real powercfg or browser. Boot-mode dispatcher and full UI engine NOT_RUN.',cases:[],sourceHashes:pins,realWindowsWrites:0,actualWindowsIdleAcceptance:'NOT_RUN'};
 const check=async(name,run)=>{try{await run();report.cases.push({name,pass:true});}catch(error){report.cases.push({name,pass:false,error:error.stack||String(error)});}};
 const shellCalls=f=>f.state.calls.filter(c=>c.kind==='shell'),applied=f=>shellCalls(f).filter(c=>c.args[0]==='/setactive');
 await check('Conflicting policy blocks all six timeout setting writes',async()=>{
  for(const field of Object.keys(expectedFields))for(const ac of [true,false]){
   const f=fixture(source);f.setPolicy(field,ac,120);
   await assert.rejects(f.api.setSleepTimeout(field,ac,1),error=>
    /系统策略.*120 秒/.test(error.message)&&error.sleepTimeoutApplyUnconfirmed===undefined);
   assert.equal(shellCalls(f).length,0);assert.equal(f.stored(field,ac),3600);
  }
 });
 await check('Matching policy does not block a matching user setting',async()=>{
  const f=fixture(source);f.setPolicy('sleep',true,60);
  assert.deepEqual(clone(await f.api.setSleepTimeout('sleep',true,1)),{saved:true,applied:true});
  assert.equal(applied(f).length,1);
 });
 for(const field of ['sleep','hibernate'])for(const phase of ['save','refresh'])
  await check(`Interactive ${field} timeout stops on a policy change during ${phase} admission`,async()=>{
   for(const ac of [true,false]){
    const f=fixture(source);let probes=0,changed=false;
    const saved=phase==='refresh';
    f.state.onBoundary=stage=>{
     const s4=field==='hibernate';
     if(stage!==(s4?'hibernate-read':'scheme-read')||++probes!==(saved?(s4?4:2):(s4?2:1)))return;
     changed=true;f.setPolicy(field,ac,120);
    };
    await assert.rejects(f.api.setSleepTimeout(field,ac,1,{requireActiveYemanPlan:true}),error=>
     /系统策略.*120 秒/.test(error.message)&&error.sleepTimeoutApplyUnconfirmed===(saved?true:undefined));
    assert.equal(changed,true);
    assert.equal(shellCalls(f).length,saved?1:0);
    assert.equal(applied(f).length,0);
    assert.equal(f.stored(field,ac),saved?60:3600);
   }
  });
 await check('Interactive timeout refuses index writes when the plan changes during the last pre-save policy read',async()=>{
  for(const field of Object.keys(expectedFields))for(const ac of [true,false]){
   const f=fixture(source);let policyReads=0;
   f.state.onBoundary=stage=>{
    if(stage==='policy-read'&&++policyReads===2)f.state.active=f.other;
   };
   await assert.rejects(f.api.setSleepTimeout(field,ac,1,{requireActiveYemanPlan:true}),error=>
    /活动电源方案/.test(error.message)&&error.sleepTimeoutApplyUnconfirmed===undefined);
   assert.equal(policyReads,2);assert.equal(shellCalls(f).length,0);
   assert.equal(f.stored(field,ac),3600);assert.equal(f.stored(field,ac,f.other),3600);
  }
 });
 for(const phase of ['before-write','after-write','after-activation'])for(const failure of ['unreadable','malformed'])
  await check(`Interactive timeout ${phase} rejects ${failure} policy`,async()=>{
   for(const field of Object.keys(expectedFields))for(const ac of [true,false]){
    const f=fixture(source),v=ui(f);let accepted=0,failRead=phase==='before-write';
    const writesBeforeFailure={'before-write':0,'after-write':1,'after-activation':2}[phase];
    if(phase==='after-write')f.state.afterWrite=()=>{failRead=true;};
    if(phase==='after-activation')f.state.beforeActivate=()=>{failRead=true;};
    f.state.onBoundary=stage=>{
     if(stage!=='policy-read'||!failRead)return;
     failRead=false;
     if(failure==='unreadable')throw Error('access denied');
     f.setPolicy(field,ac,'60');
    };
    await v.functions.onSleepTimeout(field,ac,1,()=>accepted++);
    assert.equal(accepted,0);
    assert.match(v.msg.value,phase==='before-write'?/无法确认空闲超时策略值/:/已保存.*无法确认空闲超时策略值/);
    assert.equal(v.timeoutApplyUnconfirmed.value,phase!=='before-write');
    assert.equal(shellCalls(f).length,writesBeforeFailure);
    assert.equal(f.stored(field,ac),phase==='before-write'?3600:60);
   }
  });
 await check('All six timeout indexes must still match after active-plan refresh',async()=>{
  for(const field of Object.keys(expectedFields))for(const ac of [true,false]){
   const f=fixture(source),spec=expectedFields[field];
   f.state.beforeActivate=()=>f.state.values.set(key(f.api.PW.YEMAN,spec.subGroup,spec.setting,ac),120);
   await assert.rejects(f.api.setSleepTimeout(field,ac,1,{requireActiveYemanPlan:true}),error=>
    error.sleepTimeoutApplyUnconfirmed===true&&/期望 60 秒.*120 秒/.test(error.message));
   assert.equal(f.stored(field,ac),120);assert.equal(f.live(field,ac),120);
   assert.equal(shellCalls(f).length,2);
  }
 });
 await check('An intervening edit to any saved timeout blocks interactive refresh',async()=>{
  for(const field of Object.keys(expectedFields))for(const ac of [true,false]){
   const f=fixture(source),spec=expectedFields[field];let firstRead=false,changed=false;
   f.state.onBoundary=stage=>{
    if(stage==='registry-read')firstRead=true;
    if(stage==='policy-read'&&firstRead&&!changed){
     changed=true;f.state.values.set(key(f.api.PW.YEMAN,spec.subGroup,spec.setting,ac),120);
    }
   };
   await assert.rejects(f.api.setSleepTimeout(field,ac,1,{requireActiveYemanPlan:true}),error=>
    error.sleepTimeoutApplyUnconfirmed===true&&/期望 60 秒.*120 秒/.test(error.message));
   assert.equal(changed,true);assert.equal(f.stored(field,ac),120);
   assert.equal(f.live(field,ac),3600);assert.equal(shellCalls(f).length,1);
  }
 });
 await check('Publication revoked on refreshed timeout read prevents success',async()=>{
  const f=fixture(source);let revoked=false;
  f.state.onBoundary=stage=>{
   if(stage==='registry-read'&&shellCalls(f).some(c=>c.args[0]==='/setactive')){
    revoked=true;f.state.power={...f.state.power,publicationRevision:18};
   }
  };
  await assert.rejects(f.api.setSleepTimeout('sleep',false,1,{requireActiveYemanPlan:true}),error=>
   error.sleepTimeoutApplyUnconfirmed===true);
  assert.equal(revoked,true);assert.equal(shellCalls(f).length,2);
 });
 for(const [hook,refreshes] of [['afterWrite',0],['beforeActivate',1]])await check(`Policy appearing at ${hook} prevents an applied receipt`,async()=>{
  const f=fixture(source);f.state[hook]=()=>f.setPolicy('sleep',true,120);
  await assert.rejects(f.api.setSleepTimeout('sleep',true,1),error=>/已保存.*系统策略.*120 秒/.test(error.message)&&error.sleepTimeoutApplyUnconfirmed===true);
  assert.equal(f.stored('sleep',true),60);assert.equal(applied(f).length,refreshes);
 });
 for(const [hook,refreshes] of [['afterWrite',0],['beforeActivate',1]])await check(`UI keeps a saved timeout unconfirmed when policy appears at ${hook}`,async()=>{
  const f=fixture(source),v=ui(f);let accepted=0,activationAttempts=0;
  f.state[hook]=()=>f.setPolicy('sleep',false,120);
  v.ports.reactivateCurrentScheme=async()=>{activationAttempts++;};
  await v.functions.onSleepTimeout('sleep',false,1,()=>{accepted++;});
  assert.equal(v.sleepTimeouts.dcSleep,1);assert.equal(v.sleepTimeouts.acSleep,60);
  assert.equal(accepted,0);assert.match(v.msg.value,/已保存.*系统策略.*120 秒/);
  assert.equal(v.timeoutApplyUnconfirmed.value,true);
  const calls=shellCalls(f).length;
  await v.functions.retrySleepTimeoutActivation();
  assert.equal(activationAttempts,0);assert.equal(applied(f).length,refreshes);
  assert.equal(shellCalls(f).length,calls);assert.equal(v.timeoutApplyUnconfirmed.value,true);
 });
 await check('An unrelated applied timeout cannot clear an earlier unconfirmed timeout',async()=>{
  const f=fixture(source),v=ui(f);
  f.state.afterWrite=()=>f.setPolicy('sleep',false,120);
  await v.functions.onSleepTimeout('sleep',false,1);
  assert.equal(v.timeoutApplyUnconfirmed.value,true);
  f.state.afterWrite=null;
  let accepted=0;
  await v.functions.onSleepTimeout('screen',true,2,()=>{accepted++;});
  assert.equal(accepted,1);assert.equal(v.sleepTimeouts.acScreen,2);assert.equal(v.sleepTimeouts.dcSleep,1);
  assert.equal(v.timeoutApplyUnconfirmed.value,true,'AC screen receipt does not confirm DC sleep');
  v.ports.reactivateCurrentScheme=f.api.reactivateCurrentScheme;
  const before=shellCalls(f).length;
  await v.functions.retrySleepTimeoutActivation();
  assert.equal(shellCalls(f).length,before);assert.equal(v.timeoutApplyUnconfirmed.value,true);
  f.setPolicy('sleep',false,null);
  await v.functions.retrySleepTimeoutActivation();
  assert.deepEqual(shellCalls(f).slice(before).map(c=>c.args[0]),['/setactive']);
  assert.equal(v.timeoutApplyUnconfirmed.value,false);
 });
 await check('Publication revoked on policy read prevents any write',async()=>{
  const f=fixture(source);f.state.onBoundary=stage=>{if(stage==='policy-read')f.state.power={...f.state.power,publicationRevision:18};};
  await assert.rejects(f.api.setSleepTimeout('screen',true,1));assert.equal(shellCalls(f).length,0);
 });
 await check('Interactive sleep timeout rejects an external plan before any mutation',async()=>{
  const f=fixture(source);f.state.active=f.other;
  await assert.rejects(f.api.setSleepTimeout('sleep',true,1,{requireActiveYemanPlan:true}),/活动电源方案已变更或未确认/);
  assert.equal(shellCalls(f).length,0);assert.equal(f.stored('sleep',true),3600);assert.equal(f.stored('sleep',true,f.other),3600);
 });
 for(const ac of [true,false])await check(`Interactive ${ac?'AC':'DC'} timeout skips refresh when the plan changes during final index readback`,async()=>{
  const f=fixture(source);let reads=0;
  f.state.onBoundary=stage=>{
   if(stage==='registry-read'&&++reads===2)f.state.active=f.other;
  };
  await assert.rejects(f.api.setSleepTimeout('sleep',ac,1,{requireActiveYemanPlan:true}),error=>
   /活动电源方案已变更或未确认/.test(error.message)&&error.sleepTimeoutApplyUnconfirmed===true);
  assert.equal(reads,2);assert.equal(f.stored('sleep',ac),60);
  assert.equal(f.stored('sleep',ac,f.other),3600);assert.equal(f.state.active,f.other);
  assert.equal(applied(f).length,0);
 });
 await check('Interactive S4 timeout probes active plan after the bridge S4 read',async()=>{
  const f=fixture(source);f.state.onBoundary=stage=>{if(stage==='hibernate-read')f.state.active=f.other;};
  await assert.rejects(f.api.setSleepTimeout('hibernate',false,1,{requireActiveYemanPlan:true}),/活动电源方案已变更或未确认/);
  assert.deepEqual(f.state.calls.map(call=>call.kind),['hibernate-read','active']);
  assert.equal(f.stored('hibernate',false),3600);
 });
 for(const [probe,writes] of [[1,0],[3,1]])await check(`Interactive S4 timeout stops if full S4 is lost during scheme probe ${probe}`,async()=>{
  for(const ac of [true,false]){
   const f=fixture(source);let probes=0;
   f.state.onBoundary=stage=>{
    if(stage==='scheme-read'&&++probes===probe)f.state.hibernateState=s=>({...s,fullS4Available:ac?false:null});
   };
   await assert.rejects(f.api.setSleepTimeout('hibernate',ac,1,{requireActiveYemanPlan:true}),error=>
    /完整 S4/.test(error.message)&&error.sleepTimeoutApplyUnconfirmed===(writes?true:undefined));
   assert.equal(shellCalls(f).length,writes);assert.equal(applied(f).length,0);
   assert.equal(f.stored('hibernate',ac),writes?60:3600);
  }
 });
 for(const [stage,refreshes] of [['afterWrite',0],['beforeActivate',1]])await check(`Interactive positive S4 timeout does not claim application on S4 loss at ${stage}`,async()=>{
  for(const ac of [true,false]){
   const f=fixture(source),v=ui(f);let accepted=0;
   f.state[stage]=()=>{f.state.hibernateState=s=>({...s,fullS4Available:ac ? false : null});};
   await v.functions.onSleepTimeout('hibernate',ac,1,()=>accepted++);
   assert.equal(f.stored('hibernate',ac),60);
   assert.equal(v.sleepTimeouts[ac?'acHibernate':'dcHibernate'],1);
   assert.equal(applied(f).length,refreshes);
   assert.equal(shellCalls(f).filter(c=>c.args[0].endsWith('valueindex')).length,1);
   assert.equal(accepted,0);assert.equal(v.timeoutApplyUnconfirmed.value,true);
   assert.match(v.msg.value,/已保存.*完整 S4/);
  }
 });
 await check('Interactive timeout does not refresh a different plan selected during the S4 recheck',async()=>{
  const f=fixture(source);let switched=false;
  f.state.onBoundary=stage=>{
   if(stage==='hibernate-read'&&!switched&&f.stored('hibernate',true)===60){switched=true;f.state.active=f.other;}
  };
  await assert.rejects(f.api.setSleepTimeout('hibernate',true,1,{requireActiveYemanPlan:true}),error=>
   error.sleepTimeoutApplyUnconfirmed===true&&/活动电源方案已变更/.test(error.message));
  assert.equal(switched,true);assert.equal(f.stored('hibernate',true),60);assert.equal(applied(f).length,0);
 });
 for(const [mode,expected] of [['missing-before',0],['lost-at-final-plan-read',0],['retired-during-final-s4-read',0],['lost-after',1],['lost-during-final-page-plan-read',1],['confirmed',1]])await check(`Retry of all timeout values verifies positive S4 capability: ${mode}`,async()=>{
  const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;
  let full=mode!=='missing-before',reads=0,schemeReads=0;
  f.state.onBoundary=stage=>{
   if(stage==='scheme-read'&&++schemeReads===2&&mode==='lost-at-final-plan-read')full=false;
  };
  v.ports.refreshHibernateState=async()=>{
   reads++;
   if(mode==='retired-during-final-s4-read'&&reads===2){
    assert.equal(schemeReads,2,'retire during the pre-dispatch S4 read');
    f.state.power={...f.state.power,publicationRevision:18};
   }
   return full ? true : null;
  };
  v.ports.reactivateCurrentScheme=f.api.reactivateCurrentScheme;
  if(mode==='lost-after')f.state.beforeActivate=()=>{full=false;};
  if(mode==='lost-during-final-page-plan-read')v.ports.getActiveScheme=async()=>{
   full=false;
   return f.state.active;
  };
  await v.functions.retrySleepTimeoutActivation();
  assert.deepEqual(shellCalls(f).map(c=>c.args[0]),Array(expected).fill('/setactive'));
  assert.equal(v.timeoutApplyUnconfirmed.value,mode!=='confirmed');
  assert.equal(reads,mode==='missing-before'?1:expected===0?2:mode==='lost-after'?3:4);
  assert.equal(v.busy.value,false);
  if(mode!=='confirmed'&&mode!=='retired-during-final-s4-read')assert.match(v.msg.value,/完整 S4 休眠未确认/);
 });
 await check('Retry with neither S4 timeout configured does not read S4 capability',async()=>{
  const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;
  for(const ac of [true,false]){const spec=expectedFields.hibernate;f.state.values.set(key(f.api.PW.YEMAN,spec.subGroup,spec.setting,ac),0);}
  v.ports.refreshHibernateState=async()=>assert.fail('No S4 receipt is needed for zero values');
  v.ports.reactivateCurrentScheme=f.api.reactivateCurrentScheme;
  await v.functions.retrySleepTimeoutActivation();
  assert.deepEqual(shellCalls(f).map(c=>c.args[0]),['/setactive']);
  assert.equal(v.timeoutApplyUnconfirmed.value,false);
 });
 await check('Interactive timeout preserves a switch after save without activating either plan',async()=>{
  const f=fixture(source);f.state.afterWrite=()=>{f.state.active=f.other;};
  assert.deepEqual(clone(await f.api.setSleepTimeout('sleep',true,1,{requireActiveYemanPlan:true})),{saved:true,applied:false});
  assert.equal(f.stored('sleep',true),60);assert.equal(f.stored('sleep',true,f.other),3600);
  assert.equal(f.state.active,f.other);assert.equal(applied(f).length,0);
 });
 const writeS4=(f,kind,ac)=>kind==='button'?f.api.setPowerBtnIdx(ac,1):f.api.setSleepTimeout('hibernate',ac,1);
 for(const [name,stage,verbs,run] of [
  ['enable continuation','shell-return',['/hibernate on'],api=>api.setHibernate(true)],
  ['disable receipt','hibernate-read',['/hibernate off'],api=>api.setHibernate(false)],
  ['size precheck','hibernate-read',[],api=>api.setHibernateSize(60)],
  ['size registry receipt','registry-read',['/hibernate /size 60'],api=>api.setHibernateSize(60)],
 ])await check(`Hibernate ${name} cannot borrow a newer publication`,async()=>{
  const f=createSleepPowerOwnerFixture(source);
  f.state.onBoundary=boundary=>{if(boundary===stage)f.state.power={...f.state.power,publicationRevision:18};};
  await assert.rejects(run(f.api),/电源状态已变化/);
  assert.deepEqual(shellCalls(f).map(call=>call.args.join(' ')),verbs);
 });
 for(const miss of [1,2])await check('Unreadable active plan keeps button readback pending at probe '+miss,async()=>{
  const f=createSleepPowerOwnerFixture(source);let plans=0,indices=0,unreadable=true;
  const ui=createSleepPowerUiFixture({...f,buttonReadbackIdle:true,readActiveScheme:async()=>++plans===miss&&unreadable?'':f.api.PW.YEMAN,
   api:{...f.api,getPowerBtnIdx:async()=>{++indices;return 0;}}});
  ui.functions.invalidatePowerButtonReadback();
  await ui.functions.reconcilePowerButtons();
  assert.equal(ui.powerButtonReadbackPending.value,true);assert.equal(ui.acBtnIdx.value,null);assert.equal(ui.dcBtnIdx.value,null);
  assert.equal(indices,miss===1?0:2);
  unreadable=false;
  ui.functions.retryPowerButtonReadback();await new Promise(setImmediate);
  assert.equal(ui.powerButtonReadbackPending.value,false);assert.equal(ui.acBtnIdx.value,0);assert.equal(ui.dcBtnIdx.value,0);
  assert.deepEqual(shellCalls(f),[]);
 });
 for(const [ac,idx,stage] of [[false,3,'battery-read'],[true,1,'hibernate-read']])await check(`Interactive button rejects a plan switch during ${stage}`,async()=>{
  const f=createSleepPowerOwnerFixture(source);
  f.state.onBoundary=boundary=>{if(boundary===stage)f.state.active=f.api.PW.WIN_BAL;};
  await assert.rejects(f.api.setPowerBtnIdx(ac,idx,{requireActiveYemanPlan:true}),/活动电源方案已变更或未确认/);
  assert.equal(shellCalls(f).length,0);assert.deepEqual(f.state.buttons,{ac:0,dc:0});
 });
 await check('Power button readback follows two successive Ready publications and commits both fresh indexes',async()=>{
  const f=createSleepPowerOwnerFixture(source);
  const planReads=[],indexReads=[];
  const ui=createSleepPowerUiFixture({...f,buttonReadbackIdle:true,
   readActiveScheme:()=>new Promise(resolve=>planReads.push(resolve)),
   api:{...f.api,getPowerBtnIdx:async ac=>{indexReads.push(ac);return ac?3:0;}},
  });
  const publish=revision=>{
   f.state.power={...f.state.power,publicationRevision:revision};
   return ui.functions.reconcilePowerButtons();
  };
  ui.functions.invalidatePowerButtonReadback();
  const first=ui.functions.reconcilePowerButtons();
  await publish(18);
  assert.equal(planReads.length,1);
  planReads[0](f.api.PW.YEMAN);
  await first;
  assert.equal(planReads.length,2);
  await publish(19);
  assert.equal(planReads.length,2);
  planReads[1](f.api.PW.YEMAN);
  await new Promise(setImmediate);
  assert.equal(ui.powerButtonReadbackPending.value,true);
  assert.equal(ui.acBtnIdx.value,2);
  assert.equal(ui.dcBtnIdx.value,2);
  assert.deepEqual(indexReads,[]);
  assert.equal(planReads.length,3);
  planReads[2](f.api.PW.YEMAN);
  await new Promise(setImmediate);
  assert.deepEqual(indexReads,[true,false]);
  assert.equal(planReads.length,4);
  assert.equal(ui.powerButtonReadbackPending.value,true);
  planReads[3](f.api.PW.YEMAN);
  await new Promise(setImmediate);
  assert.equal(ui.powerButtonReadbackPending.value,false);
  assert.equal(ui.acBtnIdx.value,3);
  assert.equal(ui.dcBtnIdx.value,0);
  assert.equal(ui.powerButtonApplyUnconfirmed.value,false);
  assert.equal(shellCalls(f).length,0);
 });
 await check('Interactive button rejects a retired publication during the final scheme read',async()=>{
  const f=createSleepPowerOwnerFixture(source);
  f.state.onBoundary=stage=>{if(stage==='scheme-read')f.state.power={...f.state.power,publicationRevision:18};};
  await assert.rejects(f.api.setPowerBtnIdx(true,3,{requireActiveYemanPlan:true}),/电源状态已变化/);
  assert.equal(shellCalls(f).length,0);
 });
 await check('Interactive button keeps a valid save separate from activation',async()=>{
  const f=createSleepPowerOwnerFixture(source);
  const receipt=await f.api.setPowerBtnIdx(false,1,{requireActiveYemanPlan:true});
  assert.deepEqual(clone(receipt),{saved:true,applied:false});
  assert.equal(f.state.buttons.dc,2);assert.equal(f.state.buttons.ac,0);
  assert.deepEqual(shellCalls(f).map(c=>c.args[0]),['/setdcvalueindex']);
 });
 await check('Interactive button rejects new policy during the final scheme read on AC and DC',async()=>{
  for(const ac of [true,false])for(const invalid of [false,true]){
   const f=createSleepPowerOwnerFixture(source);
   const side=ac?'ac':'dc';
   f.state.onBoundary=stage=>{
    if(stage!=='scheme-read')return;
    if(invalid)f.state.buttonPolicyFault='missing-envelope';
    else f.state.buttonPolicy={[side]:0};
   };
   await assert.rejects(f.api.setPowerBtnIdx(ac,3,{requireActiveYemanPlan:true}),/Windows 策略/);
   assert.equal(shellCalls(f).length,0);
   assert.deepEqual(f.state.buttons,{ac:0,dc:0});
  }
 });
 for(const stage of ['shell-return','registry-read'])await check(`Interactive button does not report a retired save at ${stage}`,async()=>{
  const f=createSleepPowerOwnerFixture(source),v=createSleepPowerUiFixture(f);
  let feedback=0;
  f.state.onBoundary=boundary=>{if(boundary===stage)f.state.power={...f.state.power,publicationRevision:18};};
  await v.functions.onPwrBtn(true,3,()=>feedback++);
  assert.equal(f.state.buttons.ac,4,'Do not roll back the Windows write');
  assert.equal(f.state.delayedRefresh,undefined);
  assert.equal(feedback,0);
  assert.deepEqual(shellCalls(f).map(c=>c.args[0]),['/setacvalueindex']);
 });
 for(const ac of [true,false])for(const fullS4Available of [false,null])
  await check(`Interactive ${ac?'AC':'DC'} hibernate button preserves its action on late S4 loss (${fullS4Available})`,async()=>{
   const f=createSleepPowerOwnerFixture(source),side=ac?'ac':'dc';
   f.state.buttons[side]=1; // Existing Sleep action.
   let changed=false;
   f.state.onBoundary=stage=>{
    if(stage!=='scheme-read')return;
    changed=true;f.state.hibernateState=state=>({...state,fullS4Available});
   };
   await assert.rejects(f.api.setPowerBtnIdx(ac,1,{requireActiveYemanPlan:true}),/完整 S4 休眠未确认/);
   assert.equal(changed,true);assert.equal(f.state.buttons[side],1);assert.equal(shellCalls(f).length,0);
  });
 for(const mode of ['unsupported','unknown','renewed'])await check('Hibernate enable rejects stale capability before its first command: '+mode,async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;
  f.state.hibernateState=state=>{
   if(mode==='renewed')f.state.power={...f.state.power,publicationRevision:18};
   return {...state,supported:mode!=='unsupported',supportedKnown:mode!=='unknown'};
  };
  await assert.rejects(f.api.setHibernate(true),mode==='renewed'?/电源状态/:/S4 休眠/);
  assert.equal(f.state.enabled,false);
  assert.deepEqual(shellCalls(f),[]);
 });
 for(const fullS4Available of [false,null,undefined,true])await check(`hibernate enable requires final full S4 readback (${fullS4Available})`,async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;
  f.state.hibernateState=state=>({...state,fullS4Available});
  if(fullS4Available===true)assert.equal((await f.api.setHibernate(true)).applied,true);
  else await assert.rejects(f.api.setHibernate(true),/完整 S4/);
  assert.equal(f.state.enabled,true);
  assert.deepEqual(shellCalls(f).map(call=>call.args.join(' ')),['/hibernate on','/hibernate /type full']);
 });
 await check('hibernate disable needs confirmed off, not a full S4 file',async()=>{
  const f=createSleepPowerOwnerFixture(source);
  f.state.hibernateState=state=>({...state,fullS4Available:false});
  assert.equal((await f.api.setHibernate(false)).applied,true);
  assert.equal(f.state.enabled,false);
  assert.deepEqual(shellCalls(f).map(call=>call.args.join(' ')),['/hibernate off']);
 });
 const hibernateView=fs.readFileSync(viewFile,'utf8').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 for (const transition of ['new-ready','temporarily-not-ready','late-publication','click-before-publication-delivery']) await check('Sleep plan repair scopes preference reads: '+transition,async()=>{
  const f=createSleepPowerOwnerFixture(source),ref=value=>({value}),noOp=()=>{};
  const enabled=ref(null),next=Promise.withResolvers(),initial=f.state.power;
  let reads=0,writes=0;
  const api=evaluate(select(hibernateView,['staticWakeReadbackKey','staticWakePreferenceScope','reconcileSleepPowerReceipts','refreshSleepPlanPreference','onSleepPowerPlanOptimization']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,
   sleepPlanWriting:false,sleepPlanRevision:0,sleepPlanLastReadKey:undefined,sleepPlanReadPublication:undefined,sleepPlanReadInFlight:ref(null),
   sleepPowerPlanOptimizationEnabled:enabled,wakePrompt:ref(null),wakePasswordMixed:ref(null),sleepCapabilities:ref(null),sleepGuardReady:ref(false),sleepGuardReadbackInFlight:ref(null),
   staticWakePreferenceObservedScope:undefined,staticWakePreferenceWriting:false,refreshStaticWakePreference:noOp,
   powerButtonActivationScope:undefined,powerButtonReadbackPending:ref(true),hibReadbackPending:ref(true),hibernateConfirmation:undefined,hibSize:ref(null),
   hibSizeReadbackInFlight:ref(null),retireHibernateSizeRead:noOp,
   staticWakePendingRequest:ref(null),busy:ref(false),msg:ref(''),ownsSleepProtectionFeedback:()=>true,
   reconcileStaticWakeReadScope:noOp,observeSleepTimeoutScope:noOp,reconcileSleepTimeouts:noOp,observePowerButtonScope:noOp,
   reconcilePowerButtons:noOp,observeHibernateScope:noOp,reconcileHibernateState:noOp,reconcileHibernateSize:noOp,reconcileSleepGuardConfig:noOp,
   getSleepPowerPlanOptimizationEnabled:async()=>{
    ++reads;
    if(transition==='late-publication'){
     if(reads>2)return next.promise;
     f.state.power={...initial,publicationRevision:initial.publicationRevision+reads};
     return true;
    }
    return reads===1?true:next.promise;
   },
   setSleepPowerPlanOptimizationEnabled:async()=>{++writes;},
  });
  await api.refreshSleepPlanPreference();
  if(transition==='late-publication'){
   await new Promise(setImmediate);
   assert.equal(enabled.value,null,'retired replies must not settle this switch');
   assert.equal(reads,3,'the latest Ready needs a read after the earlier followup retires');
   await api.onSleepPowerPlanOptimization(false,()=>assert.fail('Outdated preference accepted a gesture'));
   assert.equal(writes,0);
   next.resolve(false);
   await new Promise(setImmediate);
   assert.equal(enabled.value,false);assert.equal(reads,3);
   return;
  }
  assert.equal(enabled.value,true);
  if (transition === 'click-before-publication-delivery') {
   f.state.power = {...initial, publicationRevision: 18};
   await api.onSleepPowerPlanOptimization(false, () => assert.fail('A stale gesture was accepted'));
   assert.equal(writes, 0);
   assert.equal(enabled.value, null, 'the stale switch must be cleared immediately');
   assert.equal(reads, 2, 'the gesture must start a current readback');
   api.reconcileSleepPowerReceipts(f.state.power);
   assert.equal(reads, 2, 'publication delivery must share the pending read');
   next.resolve(true);
   await new Promise(setImmediate);
   assert.equal(enabled.value, true);
   await api.onSleepPowerPlanOptimization(false, () => {});
   assert.equal(writes, 1, 'only a fresh gesture may save');
   return;
  }
  f.state.power={...initial,...(transition==='new-ready'?{publicationRevision:18,admissionRevision:1}:{scopeReadbackPending:true})};
  api.reconcileSleepPowerReceipts(f.state.power);
  if(transition==='temporarily-not-ready'){
   assert.equal(reads,1);assert.equal(enabled.value,null);
   f.state.power=initial;api.reconcileSleepPowerReceipts(f.state.power);
  }
  await api.onSleepPowerPlanOptimization(false,()=>assert.fail('Old preference accepted a new gesture'));
  assert.equal(writes,0);assert.equal(enabled.value,null);assert.equal(reads,2);
  next.resolve(false);await new Promise(setImmediate);
  assert.equal(enabled.value,false);assert.equal(reads,2);
 });
 for(const mode of ['enabled','already-off','unknown','unsupported','republication','suspend','late-republication','before-click-republication','before-click-suspend'])
  await check(`Hibernate confirmation rechecks Windows before disabling (${mode})`,async()=>{
   const f=createSleepPowerOwnerFixture(source),ref=value=>({value}),panel={},msg=ref(''),pending=ref(false),enabled=ref(true),confirmOff=ref(true);
   if(mode==='already-off')f.state.enabled=false;
   let reads=0,pageReads=0,feedback=0,reconciles=0;
   f.state.hibernateState=state=>{
    if(++reads!==1)return state;
    if(mode==='already-off')return {...state,enabled:false};
    if(mode==='unknown')return {...state,enabledKnown:false};
    if(mode==='unsupported')return {...state,supported:false};
    if(mode==='republication')f.state.power={...f.state.power,publicationRevision:18};
    if(mode==='suspend')f.state.power={...f.state.power,suspendSerial:3};
    return state;
   };
   const functions=evaluate(select(hibernateView,['confirmHibernateOff','refreshHibernateState','sleepPowerReceiptOwner','staticWakeReadbackKey',
    'beginHibernateStateWrite','finishHibernateStateWrite','invalidateHibernateState','hibernateClosedNotice','dismissHibernateOff']),{
    ...powerHelpers,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,getSharedPowerLifecycle:()=>f.state.power,
    hibernateConfirmPanel:ref(panel),confirmOff,canConfirmHibernateOff:ref(true),ownsHibernateConfirm:value=>value===panel,
    hibernateConfirmation:{powerKey:evaluate(select(hibernateView,['staticWakeReadbackKey']),powerHelpers).staticWakeReadbackKey(f.state.power),publication:f.state.power.publicationRevision},
    captureKeyFeedbackPopupActivation:()=>({}),hibernateConfirmFeedback:{close:()=>{}},sendKeyFeedback:()=>feedback++,restoreHibernateFocus:()=>{},
    msg,busy:ref(false),hibernateSupported:ref(true),hibernateOn:enabled,hibReadbackPending:pending,
    hibStateWriting:false,hibSizeRevision:0,hibSizeReadbackPending:ref(false),rememberHibernateSize:()=>{},retireHibernateSizeRead:()=>{},
    reconcileHibernateState:()=>{reconciles++;},reconcileHibernateSize:()=>{},
    fullS4Available:ref(true),sleepCapabilities:ref(null),hibLoading:ref(false),hibStateRevision:0,
    captureSleepPowerWrite:f.api.captureSleepPowerWrite,setHibernate:f.api.setHibernate,
    readHibernateState:async()=>{
     const result=await f.api.readHibernateState();
     if(++pageReads===2&&mode==='late-republication')f.state.power={...f.state.power,publicationRevision:18};
     return result;
    },
   });
   if(mode==='before-click-republication')f.state.power={...f.state.power,publicationRevision:18};
   if(mode==='before-click-suspend')f.state.power={...f.state.power,phase:'suspending',hardwareWritesAllowed:false};
   await functions.confirmHibernateOff({});
   assert.equal(confirmOff.value,false,'the submitted confirmation must close');
   if(mode.startsWith('before-click-'))assert.equal(pageReads,0,'a retired confirmation cannot begin readback or a Windows write');
   assert.deepEqual(shellCalls(f).map(call=>call.args.join(' ')),['enabled','late-republication'].includes(mode)?['/hibernate off']:[]);
   assert.equal(feedback,mode==='enabled'?1:0);
   assert.equal(pending.value,['unknown','suspend','republication','late-republication'].includes(mode));
   assert.equal(reconciles,['suspend','republication','late-republication'].includes(mode)?1:0);
   assert.equal(f.state.enabled,!['enabled','already-off','late-republication'].includes(mode));
   if(mode==='already-off')assert.match(msg.value,/已关闭/);
   if(mode==='unknown'||mode==='unsupported')assert.match(msg.value,/未确认/);
   if(mode==='republication')assert.match(msg.value,/电源状态已变化/);
  });
 for(const change of ['publication','generation'])await check('Button edit requires readback after '+change+' advances before the click',async()=>{
  const f=createSleepPowerOwnerFixture(source);
  const writes=[];
  const ui=createSleepPowerUiFixture({...f,buttonReadbackIdle:true,
   api:{...f.api,setPowerBtnIdx:async(ac,index)=>{writes.push([ac,index]);return {saved:true};}},
  });
  f.state.power={...f.state.power,publicationRevision:18,generation:change==='generation'?42:41};
  await ui.functions.onPwrBtn(true,3,()=>assert.fail('stale click feedback'));
  assert.deepEqual(writes,[],'a click based on retired button values cannot dispatch a write');
  await new Promise(setImmediate);
  assert.equal(ui.powerButtonReadbackPending.value,false);
  await ui.functions.onPwrBtn(true,3);
  assert.deepEqual(writes,[[true,3]],'a fresh gesture works after current readback');
 });
 const page=fs.readFileSync(viewFile,'utf8');
 await check('Initial protection read rejects legacy defaults and recovers only from an explicit receipt',async()=>{
  const f=fixture(source),ref=value=>({value}),ready=ref(false),pending=ref(false),cfg={};
  let reply={enabled:true,retryOnSleepTimeout:true},reads=0;
  const api=evaluate(select(source,['sleepGuardGet']),{invoke:async command=>{
   assert.equal(command,'sleepGuard.get');++reads;return reply;
  }});
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const view=evaluate(select(script,['staticWakeReadbackKey','refreshSleepGuardConfig','reconcileSleepGuardConfig']),{
   ...guardPorts(),
   ...api,...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,
   cfg,sleepGuardReady:ready,sleepGuardReadbackPending:pending,sleepGuardReadbackInFlight:ref(false),
   sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardConfigPowerKey:undefined,
   wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,wakePasswordOn:ref(null),wakePasswordUnconfirmed:ref(null),
  });
  await view.refreshSleepGuardConfig();
  assert.equal(ready.value,false);assert.equal(pending.value,true);assert.deepEqual(cfg,{});assert.equal(reads,1);
  reply={enabled:true,pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnSleepTimeout:true,retryOnNonUserWake:false};
  await view.reconcileSleepGuardConfig();
  assert.equal(ready.value,true);assert.equal(pending.value,false);assert.equal(cfg.retryOnSleepTimeout,true);assert.equal(reads,2);
  reply={enabled:true};await view.refreshSleepGuardConfig();
  assert.equal(ready.value,false);assert.equal(pending.value,true);assert.equal(cfg.retryOnSleepTimeout,true);assert.equal(reads,3);
  assert.equal(cfg.drainBudgetPercent,undefined);
  reply={enabled:true,pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnSleepTimeout:true,retryOnNonUserWake:false};
  assert.equal(cfg.standbyFanMinimum,undefined);
  reply.standbyFanExecution='release-only';reply.standbyFanLease=true;
  for(const value of [true,false,1,'true',null]){
   reply.standbyFanMinimum=value;
   await view.refreshSleepGuardConfig();
   assert.equal(cfg.standbyFanMinimum,undefined); // Retired even on legacy true readback.
  }
  reply.standbyFanMinimum=true;reply.standbyFanExecution='unknown';
  await view.refreshSleepGuardConfig();assert.equal(cfg.standbyFanMinimum,undefined);
  for(const percent of [5,10,50,4,51,9.5,'10',null,true]){
   reply.drainBudgetExecution='statistics-only';reply.drainBudgetPercent=percent;
   await view.refreshSleepGuardConfig();
   assert.equal(cfg.drainBudgetPercent,undefined);
  }
  for(const value of [false,true,'true',1,null]){
   reply.drainBudgetExecution='s0-threshold-v1';reply.drainBudgetPercent=10;reply.drainBudgetEnabled=value;
   await view.refreshSleepGuardConfig();
   assert.equal(cfg.drainBudgetEnabled,undefined);
  }
  reply.drainBudgetEnabled=true;reply.drainBudgetExecution='statistics-only';
  await view.refreshSleepGuardConfig();assert.equal(cfg.drainBudgetEnabled,undefined);
  reply.drainBudgetExecution='unknown';reply.drainBudgetPercent=10;
  await view.refreshSleepGuardConfig();assert.equal(cfg.drainBudgetPercent,undefined);
 });
 await check('Sleep protection readback cannot settle after its publication retires at completion',async()=>{
  const f=fixture(source),ref=value=>({value}),ready=ref(false),pending=ref(true);
  const successor=Promise.withResolvers();
  let reads=0;
  const cfg=new Proxy({}, {set(target,key,value){
   if(key==='retryOnNonUserWake'&&reads===1)queueMicrotask(()=>{
    f.state.power={...f.state.power,publicationRevision:18};
   });
   return Reflect.set(target,key,value);
  }});
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const view=evaluate(select(script,['staticWakeReadbackKey','refreshSleepGuardConfig','reconcileSleepGuardConfig']),{
   ...guardPorts(),
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,
   cfg,sleepGuardReady:ready,sleepGuardReadbackPending:pending,sleepGuardReadbackInFlight:ref(null),
   sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardConfigPowerKey:undefined,
   wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,wakePasswordOn:ref(null),wakePasswordUnconfirmed:ref(null),
   sleepGuardGet:async strict=>{
    assert.equal(strict,true);
    if(++reads===2)await successor.promise;
    return {pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnSleepTimeout:reads===1,retryOnNonUserWake:false};
   },
  });
  await view.reconcileSleepGuardConfig();
  try{assert.equal(pending.value,true);assert.equal(ready.value,false);assert.equal(reads,2);}
  finally{successor.resolve();}
  await new Promise(setImmediate);
  assert.equal(pending.value,false);assert.equal(ready.value,true);assert.equal(cfg.retryOnSleepTimeout,false);assert.equal(reads,2);
 });
 await check('Sleep protection reconciles two successive Ready publications with no preference writes',async()=>{
  const f=fixture(source),ref=value=>({value}),ready=ref(false),pending=ref(true),cfg={};
  const reads=[];
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const view=evaluate(select(script,['staticWakeReadbackKey','refreshSleepGuardConfig','reconcileSleepGuardConfig']),{
   ...guardPorts(),
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,
   cfg,sleepGuardReady:ready,sleepGuardReadbackPending:pending,sleepGuardReadbackInFlight:ref(null),
   sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardConfigPowerKey:undefined,sleepGuardConfigPublication:undefined,
   wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,wakePasswordOn:ref(null),wakePasswordUnconfirmed:ref(null),
   sleepGuardGet:strict=>{
    assert.equal(strict,true);
    return new Promise(resolve=>reads.push(resolve));
   },
  });
  const publish=publicationRevision=>{
   f.state.power={...f.state.power,publicationRevision};
   return view.reconcileSleepGuardConfig();
  };
  const first=view.reconcileSleepGuardConfig();
  const retired={pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnSleepTimeout:false,retryOnNonUserWake:false};
  await publish(18);
  assert.equal(reads.length,1);
  reads[0](retired);
  await first;
  assert.equal(reads.length,2);
  await publish(19);
  assert.equal(reads.length,2);
  reads[1](retired);
  await new Promise(setImmediate);
  assert.deepEqual(cfg,{});
  assert.equal(ready.value,false);
  assert.equal(pending.value,true);
  assert.equal(reads.length,3);
  const current={...retired,pauseGameOnSleep:true,retryOnSleepTimeout:true,sleepBluetooth:"temporary",deckS3Shelf:true};
  reads[2](current);
  await new Promise(setImmediate);
  assert.deepEqual(cfg,current);
  assert.equal(pending.value,false);
  assert.equal(ready.value,true);
  assert.equal(reads.length,3);
  assert.equal(shellCalls(f).length,0);
 });
 const passwordSuccess={ok:true,known:true,enabled:true,mixed:false,ac:1,dc:1,win32Error:0,reactivated:true,reactivationError:0};
 for(const [mode,receipt,expected,success,requested=true] of [
  ['known true pair',passwordSuccess,true,true],
  ['known false pair',{...passwordSuccess,enabled:false,ac:0,dc:0},false,true,false],
  ['contradictory enabled',{...passwordSuccess,enabled:false},false,false],
  ['contradictory mixed',{...passwordSuccess,mixed:true},false,false],
  ['non-boolean flags',{...passwordSuccess,ok:1,known:1},false,false],
  ['ok with error',{...passwordSuccess,win32Error:5},false,false],
  ['ok with wrong indexes',{...passwordSuccess,enabled:false,ac:0,dc:0},false,false],
  ['failure with mixed observed pair',{...passwordSuccess,ok:false,mixed:true,ac:0,win32Error:5},true,false],
  ['failure with invalid observed pair',{...passwordSuccess,ok:false,ac:2,win32Error:5},false,false],
  ['missing receipt',null,false,false],
 ])await check('Wake password write receipt: '+mode,async()=>{
  const f=fixture(source),ref=value=>({value}),on=ref(!requested),msg=ref('');let calls=0,feedback=0;
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const {onWakePassword}=evaluate(select(script,['onWakePassword','staticWakeReadbackKey']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   busy:ref(false),msg,wakePasswordOn:on,wakePasswordUnconfirmed:ref(null),wakePasswordApplyPending:ref(null),wakePasswordMixed:ref(null),wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,
   wakePassword:{set:async(enabled,options)=>{++calls;assert.equal(enabled,requested);assert.equal(options.powerAdmission.powerPublicationRevision,17);return receipt;}},
  });
  await onWakePassword(requested,()=>{feedback++;});
  assert.equal(calls,1);assert.equal(on.value,expected);assert.equal(feedback,Number(success));
  if(success)assert.equal(msg.value,'');else assert.match(msg.value,mode==='failure with mixed observed pair'?/错误 5/:/回执未确认/);
 });
 for(const [mode,application] of [
  ['inactive scheme',{reactivated:false,reactivationError:0}],
  ['missing application fields',{reactivated:undefined,reactivationError:undefined}],
  ['missing application error',{reactivated:true,reactivationError:undefined}],
  ['malformed application fields',{reactivated:1,reactivationError:'0'}],
  ['contradictory application fields',{reactivated:true,reactivationError:5}],
 ])await check('Wake password saved with '+mode+' waits for explicit apply',async()=>{
  const f=fixture(source),ref=value=>({value}),on=ref(false),pending=ref(null),msg=ref('');let writes=0,feedback=0;
  const {onWakePassword}=evaluate(select(hibernateView,['onWakePassword','staticWakeReadbackKey']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   busy:ref(false),msg,wakePasswordOn:on,wakePasswordUnconfirmed:ref(null),wakePasswordApplyPending:pending,wakePasswordMixed:ref(null),
   wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,
   wakePassword:{set:async enabled=>{assert.equal(enabled,true);return ++writes===1?{...passwordSuccess,...application}:passwordSuccess;}},
  });
  await onWakePassword(true,()=>feedback++);
  assert.equal(on.value,true);assert.equal(feedback,0);assert.equal(pending.value,true);assert.match(msg.value,/未应用|未确认应用/);
  await onWakePassword(true,()=>feedback++);
  assert.equal(writes,2);assert.equal(feedback,1);assert.equal(pending.value,null);
 });
 for(const retired of [false,true])await check('Explicit mixed password unification uses the current admitted scope: '+retired,async()=>{
  const f=fixture(source),ref=value=>({value}),on=ref(false),mixed=ref(null),calls=[];
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const {onWakePassword}=evaluate(select(script,['onWakePassword','staticWakeReadbackKey']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   busy:ref(false),msg:ref(''),wakePasswordOn:on,wakePasswordUnconfirmed:ref(null),wakePasswordApplyPending:ref(null),wakePasswordMixed:mixed,wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,
   wakePassword:{set:async (enabled,options)=>{calls.push({enabled,...options.powerAdmission});return calls.length===1?{...passwordSuccess,ok:false,mixed:true,ac:0,win32Error:5}:passwordSuccess;}},
  });
  await onWakePassword(true,()=>assert.fail('partial write is not an accepted toggle'));
  assert.equal(on.value,true);assert.equal(mixed.value.ac,false);
  if(retired){
   f.state.power={...f.state.power,phase:'suspended',hardwareWritesAllowed:false,generation:42,suspendSerial:3,observedNotificationSequence:9,publicationRevision:18};
   await onWakePassword(true,()=>assert.fail('suspended scope has no write authority'));
   assert.equal(calls.length,1);
   assert.equal(mixed.value.ac,false);
   f.state.power={...f.state.power,phase:'ready',hardwareWritesAllowed:true,publicationRevision:19};
   assert.equal(calls.length,1);
  }
  let accepted=0;
  await onWakePassword(true,()=>accepted++);
  assert.equal(accepted,1);
  assert.deepEqual(clone(calls),[
   {enabled:true,expectedPowerGeneration:41,expectedPowerSuspendSerial:2,expectedPowerNotificationSequence:8,powerPublicationRevision:17},
   {enabled:true,expectedPowerGeneration:retired?42:41,expectedPowerSuspendSerial:retired?3:2,
    expectedPowerNotificationSequence:retired?9:8,powerPublicationRevision:retired?19:17},
  ]);
  assert.equal(mixed.value,null);
  await onWakePassword(true,()=>assert.fail('same confirmed value'));
  assert.equal(calls.length,2);
 });
 for(const failure of ['unknown','malformed','transport']) await check('Ambiguous password unification stays explicitly retryable: '+failure,async()=>{
  const f=fixture(source),ref=value=>({value}),on=ref(false),mixed=ref(null),msg=ref('');let writes=0,feedback=0;
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const {onWakePassword}=evaluate(select(script,['onWakePassword','staticWakeReadbackKey']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   busy:ref(false),msg,wakePasswordOn:on,wakePasswordUnconfirmed:ref(null),wakePasswordApplyPending:ref(null),wakePasswordMixed:mixed,wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,
   wakePassword:{set:async()=>{switch(++writes){
    case 1:return {...passwordSuccess,ok:false,mixed:true,ac:0,win32Error:5};
    case 2:if(failure==='transport')throw Error('transport');return failure==='malformed'?null:{ok:false,known:false,enabled:false,mixed:false,win32Error:2};
    default:return passwordSuccess;
   }}},
  });
  const accept=()=>{feedback++;};
  await onWakePassword(true,accept);await onWakePassword(true,accept);
  assert.equal(on.value,true);assert.equal(mixed.value?.ac,false);assert.equal(mixed.value?.unconfirmed,true);
  assert.equal(writes,2);assert.equal(feedback,0);
  await onWakePassword(true,accept);
  assert.equal(mixed.value,null);assert.equal(writes,3);assert.equal(feedback,1);
 });
 for(const receipt of [{...passwordSuccess,preferenceSaved:false},{...passwordSuccess,ok:false,mixed:true,ac:0,win32Error:5}])
  await check('Remembered preference cannot replace a known wake-password pair: '+(receipt.ok?'preference save lost':'known partial failure'),async()=>{
   const f=fixture(source),ref=value=>({value}),on=ref(null);let writes=0,feedback=0;
   const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
   const view=evaluate(select(script,['onWakePassword','refreshSleepGuardConfig','staticWakeReadbackKey']),{
   ...guardPorts(),
    ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
    busy:ref(false),msg:ref(''),wakePasswordOn:on,wakePasswordUnconfirmed:ref(null),wakePasswordApplyPending:ref(null),wakePasswordMixed:ref(null),wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,
    sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardReady:ref(false),sleepGuardConfigPowerKey:undefined,cfg:{},sleepGuardGet:async()=>({wakePasswordEnabled:false}),
    wakePassword:{set:async()=>{++writes;return receipt;}},
   });
   await view.refreshSleepGuardConfig();assert.equal(on.value,false);
   await view.onWakePassword(true,()=>{feedback++;});assert.equal(on.value,true);
   await view.refreshSleepGuardConfig();assert.equal(on.value,true,'remembered off is not a current AC/DC readback');
   assert.equal(writes,1);assert.equal(feedback,Number(receipt.ok));
  });
 await check('Missing remembered wake-password value does not arm the switch',async()=>{
  let storedPassword = 'false';
  const api=evaluate(select(source,['sleepGuardGet']),{invoke:async()=>({enabled:true,pauseGameOnSleep:true,
   retryOnEntryFailure:true,retryOnSleepTimeout:true,retryOnNonUserWake:false,wakePasswordEnabled:storedPassword})});
  const on={value:null},script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const f=fixture(source);
  const view=evaluate(select(script,['refreshSleepGuardConfig','staticWakeReadbackKey']),{
   ...guardPorts(),
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,sleepGuardConfigPowerKey:undefined,
   sleepGuardGet:api.sleepGuardGet,staticWakeViewActive:true,sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardReady:{value:false},cfg:{},
   sleepGuardReadbackPending:{value:false},wakePasswordUnconfirmed:{value:null},
   wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,wakePasswordOn:on,
  });
  await view.refreshSleepGuardConfig();assert.equal(on.value,null);
  storedPassword = true;
  await view.refreshSleepGuardConfig();assert.equal(on.value,true);
  storedPassword = undefined;
  f.state.power = {...f.state.power, publicationRevision: f.state.power.publicationRevision + 1};
  await view.refreshSleepGuardConfig();
  assert.equal(on.value,null,'a missing preference must not keep a previously remembered switch armed');
  storedPassword = false;
  await view.refreshSleepGuardConfig();assert.equal(on.value,false);
 });
 await check('S0-only preferences refuse new enables without a confirmed capability but allow turning off',async()=>{
  const f=fixture(source),ref=value=>({value}),cfg={pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnSleepTimeout:false,retryOnNonUserWake:false};
  const hibReadbackPending=ref(true), sleepCapabilities=ref(null),writes=[];
  let accepted=0, capabilityReads=0;
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const bind='\nfunction bindGuardFixtureScope(){sleepGuardConfigPowerKey=staticWakeReadbackKey(getSharedPowerLifecycle());sleepGuardConfigPublication=getSharedPowerLifecycle().publicationRevision;}\nfunction bindFixtureCapability(){const power=getSharedPowerLifecycle();sleepCapabilities.value={key:staticWakeReadbackKey(power),publication:power.publicationRevision,modern:true,classic:false};}';
  const deck=guardPorts();
  const canUseHibernate=ref(false);
  const view=evaluate(select(script+bind,['staticWakeReadbackKey','setSleepGuardOption','bindGuardFixtureScope','bindFixtureCapability','sleepCapabilityPending','canEnableS0Repairs','canEnableDeckShelf','filterDeckS3Confirm','setDeckS3Repair']),{
   ...deck,
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   busy:ref(false),msg:ref(''),cfg,sleepGuardReady:ref(true),sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardConfigPowerKey:undefined,
   sleepGuardConfigPublication:undefined,hibLoading:ref(false),hibReadbackPending,sleepCapabilities,canUseHibernate,
   observeHibernateScope:()=>{},
   reconcileHibernateState:async refresh=>{assert.equal(refresh,true);capabilityReads++;hibReadbackPending.value=true;},
   computed:get=>({get value(){return get();}}),sleepGuardReadbackPending:ref(false),reconcileSleepGuardConfig:async()=>{},sleepGuardSetConfig:async value=>writes.push({...value}),
  });
  view.bindGuardFixtureScope();
  for(const option of ['retryOnEntryFailure','retryOnSleepTimeout','retryOnNonUserWake']){
   const accept=()=>accepted++;
   const previous=writes.length;
   sleepCapabilities.value=null;
   await view.setSleepGuardOption(option,true,accept);
   assert.equal(writes.length,previous,option+' must not use a cached S0 capability while its current readback is pending');
   assert.equal(cfg[option],false);
   view.bindFixtureCapability();
   hibReadbackPending.value=false;
   await view.setSleepGuardOption(option,true,accept);
   assert.equal(cfg[option],true);
   hibReadbackPending.value=true;
   await view.setSleepGuardOption(option,false,accept);
   assert.equal(cfg[option],false);
   assert.deepEqual(writes.slice(previous),[{mode:'custom',[option]:true},{mode:'custom',[option]:false}]);
  }
  await view.setSleepGuardOption('pauseGameOnSleep',true,()=>accepted++);
  assert.deepEqual(writes.at(-1),{mode:'custom',pauseGameOnSleep:true});
  assert.equal(accepted,7);
  {
   const before=writes.length,option='hibernateOnEntryRejection';
   let feedback=0;
   const choose=v=>view.setSleepGuardOption(option,v,()=>feedback++);
   hibReadbackPending.value=false;view.bindFixtureCapability();
   await choose(true);
   cfg[option]=false;await choose(true);
   canUseHibernate.value=true;await choose(true);
   assert.equal(writes.length,before,'absent host option, absent full S4 or no ordinary retry cannot enable');
   cfg.retryOnEntryFailure=true;
   await choose(true);
   assert.equal(cfg[option],true);
   canUseHibernate.value=false;hibReadbackPending.value=true;
   await choose(false);
   assert.equal(feedback,2);
   assert.deepEqual(writes.slice(before),[{[option]:true},{[option]:false}]);
   cfg.retryOnEntryFailure=false;delete cfg[option];
  }
  hibReadbackPending.value=false;
  f.state.power={...f.state.power,publicationRevision:18};
  view.bindGuardFixtureScope(); // Preference recovery finished before the capability read.
  const count=writes.length;
  await view.setSleepGuardOption('retryOnNonUserWake',true,()=>accepted++);
  assert.equal(writes.length,count,'the old S0 capability must not allow re-sleep');
  assert.equal(capabilityReads,1);
  view.bindFixtureCapability();
  hibReadbackPending.value=false;
  await view.setSleepGuardOption('retryOnNonUserWake',true,()=>accepted++);
  assert.deepEqual(writes.slice(count),[{mode:'custom',retryOnNonUserWake:true}]);
  assert.equal(accepted,8);
  const baseline=writes.length,selectDeck=value=>view.setDeckS3Repair(value,()=>accepted++);
  cfg.deckS3Shelf=false;
  deck.deckS3Device.value=true;
  await selectDeck(true); // S0 hardware
  assert.equal(writes.length,baseline);
  sleepCapabilities.value={...sleepCapabilities.value,modern:false,classic:true};
  // 48928, 23:53:54.058 / .124 / .233: 3 synthetic confirms, one toggle.
  const click=async (timeStamp,isTrusted=false)=>{
   let stopped=false;
   view.filterDeckS3Confirm({timeStamp,isTrusted,detail:0,stopPropagation(){stopped=true;}});
   if(!stopped)await selectDeck(!cfg.deckS3Shelf);
  };
  await click(1000);await click(1066);await click(1175);
  assert.equal(cfg.deckS3Shelf,true);
  assert.equal(writes.length,baseline+1);
  await click(1561);await click(1629);
  assert.equal(cfg.deckS3Shelf,false);
  await click(1640,true); // a trusted click is not controller echo
  assert.equal(cfg.deckS3Shelf,true);
  sleepCapabilities.value=null;
  await selectDeck(false);
  await selectDeck(true);
  assert.equal(cfg.deckS3Shelf,false);
  assert.deepEqual(writes.slice(baseline),[true,false,true,false].map(deckS3Shelf=>({mode:'custom',deckS3Shelf})));
  assert.equal(accepted,12);assert.equal(deck.deckS3Saving.value,false);
 });
 for(const mode of ['lost-ack','retired-ack','metadata-after-bridge','game-metadata-after-bridge'])await check('Sleep protection recovery rejects a compatibility-only snapshot: '+mode,async()=>{
  const option=mode==='game-metadata-after-bridge'?'pauseGameOnSleep':'retryOnSleepTimeout';
  const postBridge=mode==='metadata-after-bridge'||mode==='game-metadata-after-bridge';
  const f=fixture(source),ref=value=>({value}),ready=ref(true),cfg={pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnSleepTimeout:false,retryOnNonUserWake:false};
  let calls=[],reply={enabled:true},finish,feedback=0,permitChecks=0;
  const api=evaluate(select(source,['sleepGuardGet','sleepGuardSetConfig']),{
   captureBootPreferenceWrite:options=>options,captureSharedPowerPublicationPermit:()=>{
    const p=f.state.power;
    return {wire:{powerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],powerPublicationRevision:p.publicationRevision},current:()=>{
     // Bridge has validated its exact receipt; queue a publication before the
     // distinct page continuation, without changing its operation key.
     if(++permitChecks===2&&postBridge)queueMicrotask(()=>{f.state.power={...f.state.power,publicationRevision:18};});
     return f.state.power===p;
    }};
   },invoke:async(command,args)=>{
    calls.push(command);if(command==='sleepGuard.get')return reply;
    assert.deepEqual({...args,powerScope:[...args.powerScope]},{mode:'custom',[option]:true,powerScope:[41,2,8],powerPublicationRevision:17});
    if(mode==='lost-ack')throw Error('transport');
    if(postBridge)return true;
    return new Promise(resolve=>{finish=resolve;});
   },
  });
  assert.equal((await api.sleepGuardGet()).retryOnSleepTimeout,true,'ordinary legacy read still uses its default');calls=[];
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1],readState=name=>script.includes(name+'.value')?ref(false):false;
  const bind='\nfunction bindGuardFixtureScope(){sleepGuardConfigPowerKey=staticWakeReadbackKey(getSharedPowerLifecycle());sleepGuardConfigPublication=getSharedPowerLifecycle().publicationRevision;}';
  const view=evaluate(select(script+bind,['staticWakeReadbackKey','refreshSleepGuardConfig','reconcileSleepGuardConfig','setSleepGuardOption','bindGuardFixtureScope']),{
   ...guardPorts(),
   ...api,...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   busy:ref(false),msg:ref(''),cfg,canEnableS0Repairs:ref(true),sleepCapabilities:ref({key:JSON.stringify([41,2,8,0]),publication:17}),sleepGuardReady:ready,sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardConfigPowerKey:undefined,sleepGuardConfigPublication:undefined,
   wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,wakePasswordOn:ref(true),wakePasswordUnconfirmed:ref(null),sleepGuardReadbackPending:readState('sleepGuardReadbackPending'),sleepGuardReadbackInFlight:readState('sleepGuardReadbackInFlight'),
  });
  view.bindGuardFixtureScope();
  const write=view.setSleepGuardOption(option,true,()=>{feedback++;});
  if(mode==='retired-ack'){f.state.power={...f.state.power,admissionRevision:1,publicationRevision:19};finish(true);}
  await write;await new Promise(setImmediate);
  assert.equal(ready.value,false);assert.equal(cfg[option],false);assert.equal(feedback,0);
  await view.setSleepGuardOption(option,true,()=>assert.fail('no confirmation'));
  assert.deepEqual(calls,['sleepGuard.setConfig','sleepGuard.get']);
  reply={enabled:true,...cfg,retryOnSleepTimeout:0};await view.reconcileSleepGuardConfig();assert.equal(ready.value,false);
  reply={enabled:true,...cfg,[option]:true};await view.reconcileSleepGuardConfig();
  assert.equal(ready.value,true);assert.equal(cfg[option],true);
  assert.deepEqual(calls,['sleepGuard.setConfig','sleepGuard.get','sleepGuard.get','sleepGuard.get']);
  assert.match(page,/@click="reconcileSleepGuardConfig\(\)"/);
 });
 for(const stage of ['current','before-write','write-return'])await check('S4 size keeps the slider publication: '+stage,async()=>{
  let power=readyPower(),writes=0,reads=0,stateReads=0;
  const ref=value=>({value}),size=ref(40),pending=ref(false),msg=ref(''),fullS4=ref(true),statePending=ref(false);
  const key=evaluate(select(hibernateView,['staticWakeReadbackKey']),powerHelpers).staticWakeReadbackKey(power);
  const functions=evaluate(select(hibernateView,['staticWakeReadbackKey','cancelHibernateSizeDraft','onHibSize','reconcileHibernateSize','rememberHibernateSize',
   'invalidateHibernateState','reconcileHibernateState','refreshHibernateState']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   hibSize:size,hibSizePowerKey:key,hibStateWriting:false,hibSizeReadbackPending:pending,hibSizeReadbackInFlight:ref(null),hibSizeDraft:ref(60),hibSizePending:ref(null),hibSizeRevision:0,
   hibSizeEdit:{powerKey:key,submitted:{publicationBinding:{revision:17}}},canUseHibernate:ref(true),busy:ref(false),confirmOff:ref(false),msg,
   hibStateRevision:0,hibLoading:ref(false),hibernateSupported:ref(true),hibernateOn:ref(true),fullS4Available:fullS4,
   sleepCapabilities:ref(null),hibReadbackPending:statePending,hibReadbackInFlight:ref(null),
   readHibernateState:async()=>{
    if(++stateReads===1&&stage==='before-write')power={...power,publicationRevision:18};
    return {supportedKnown:true,supported:true,enabledKnown:true,enabled:true,fullS4Available:stateReads===1};
   },
   setHibernateSize:async()=>{writes++;if(stage==='write-return')power={...power,publicationRevision:18};return {saved:true};},
   readHibernateSize:async()=>{reads++;return 55;},
  });
  await functions.onHibSize(60);await new Promise(setImmediate);
  assert.equal(writes,stage==='before-write'?0:1);
  assert.equal(stateReads,stage==='write-return'?2:1,'an uncertain dispatched write invalidates the pre-write S4 state');
  assert.equal(fullS4.value,stage!=='write-return');
  assert.equal(statePending.value,false);
  assert.equal(reads,stage==='write-return'?1:0);
  assert.equal(size.value,stage==='current'?60:stage==='write-return'?55:40);
  assert.equal(pending.value,false);
  assert.equal(msg.value,'');
 });
 for(const [label,patch,enable] of [
  ['new publication before enable',{publicationRevision:18},true],
  ['new generation before disable',{generation:42,publicationRevision:18},false],
 ])await check('S4 switch rereads before a fresh gesture: '+label,async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=!enable;
  const release=Promise.withResolvers(),read=f.api.readHibernateState;
  let reads=0,feedback=0;
  f.readPageHibernateState=async()=>{if(++reads===1)await release.promise;return read();};
  const v=createSleepPowerUiFixture(f);
  f.state.power={...f.state.power,...patch};
  const click=v.functions.onHibernate(enable,()=>feedback++);
  await new Promise(setImmediate);
  const duringRead={writes:shellCalls(f).length,feedback,confirmOff:v.confirmOff.value,reads,pending:v.hibReadbackPending.value};
  release.resolve();
  await click;
  await new Promise(setImmediate);
  assert.deepEqual(duringRead,{writes:0,feedback:0,confirmOff:false,reads:1,pending:true});
  assert.equal(v.hibReadbackPending.value,false);
  if(enable){
   await v.functions.onHibernate(true,()=>feedback++);
   assert.deepEqual(shellCalls(f).map(call=>call.args.join(' ')),['/hibernate on','/hibernate /type full']);
   assert.equal(feedback,1);
  }
 });
 for(const late of [false,true])await check('S4 enable delivers only its own publication: '+(late?'late-read':'current'),async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;
  let reads=0,cues=0;
  f.readPageHibernateState=async()=>{
   const state=await f.api.readHibernateState();
   if(++reads===1&&late)f.state.power={...f.state.power,publicationRevision:18};
   return state;
  };
  const v=createSleepPowerUiFixture(f);
  await v.functions.onHibernate(true,()=>cues++);
  await new Promise(setImmediate);
  assert.deepEqual(shellCalls(f).map(call=>call.args.join(' ')),['/hibernate on','/hibernate /type full']);
  assert.equal(cues,late?0:1);
  assert.equal(reads,late?2:1);
  assert.equal(v.hibernateOn.value,true);
  assert.equal(v.hibReadbackPending.value,false);
 });
 await check('An unreadable S4 write must be read back before another gesture can write',async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;
  f.state.afterWrite=()=>{f.state.enabledKnown=false;};
  const v=createSleepPowerUiFixture(f);
  const accepted=()=>assert.fail('An unknown result cannot confirm the original gesture');
  const writes=()=>f.state.calls.filter(call=>call.kind==='shell').map(call=>call.args.join(' '));
  await v.functions.onHibernate(true,accepted);
  assert.equal(v.hibernateOn.value,null);
  assert.equal(v.hibReadbackPending.value,true);
  assert.deepEqual(writes(),['/hibernate on','/hibernate /type full']);
  await v.functions.onHibernate(true,accepted);
  assert.deepEqual(writes(),['/hibernate on','/hibernate /type full']);
  f.state.enabledKnown=true;
  v.functions.retryHibernateStateRead();await new Promise(setImmediate);
  assert.equal(v.hibernateOn.value,true);
  assert.equal(v.hibReadbackPending.value,false);
  assert.deepEqual(writes(),['/hibernate on','/hibernate /type full']);
 });
 for(const mode of ['failed-read','unknown-switch','unsupported','known-off','post-scope-successor','invalidated-same-scope','new-publication-same-scope','ordinary-page-refresh'])await check('Hibernate state recovery requires a definitive switch receipt: '+mode,async()=>{
  const routine=mode==='ordinary-page-refresh',noOp=()=>{};
  const followsPublication=routine||mode==='new-publication-same-scope';
  const successor=Promise.withResolvers();
  const f=fixture(source),ref=value=>({value}),pending=ref(!routine),enabled=ref(null),supported=ref(null);
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const base={supportedKnown:true,supported:true,enabledKnown:true,enabled:false,fullS4Available:false};
  let count=0;
  const {reconcileHibernateState,invalidateHibernateState,refresh,canEnableS0Repairs}=evaluate(select(script,['staticWakeReadbackKey','refreshHibernateState','reconcileHibernateState','invalidateHibernateState','sleepCapabilityPending','canEnableS0Repairs',...(routine?['refresh']:[])]),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,hibReadbackPending:pending,computed:get=>({get value(){return get();}}),
   hibReadbackInFlight:ref(null),hibStateWriting:false,hibStateRevision:0,
   hibLoading:ref(false),hibernateOn:enabled,hibernateSupported:supported,fullS4Available:ref(null),sleepCapabilities:ref(null),
   observeHibernateScope:noOp,hibSizePending:ref(null),refreshStaticWakeStatus:noOp,refreshStaticWakePreference:noOp,refreshSleepPlanPreference:noOp,
   refreshSleepGuardConfig:noOp,sleepGuardReadbackPending:ref(false),observePowerButtonScope:noOp,powerButtonWriting:false,
   powerButtonReadbackPending:ref(false),reconcilePowerButtons:noOp,observeSleepTimeoutScope:noOp,timeoutWriting:false,
   timeoutReadbackPending:ref(null),reconcileSleepTimeouts:noOp,readTotalMemoryGB:async()=>16,memGB:ref(null),memoryReadRevision:0,
   hibSizeReadbackPending:ref(true),hibSizeRevision:0,reconcileHibernateSize:noOp,
   readHibernateState:async()=>{
    if(++count>1){if(followsPublication)await successor.promise;return base;}
    if(mode==='invalidated-same-scope'){
     invalidateHibernateState();
     return {...base,enabled:true,fullS4Available:true};
    }
    if(mode==='failed-read')throw Error('unavailable');
    if(mode==='unknown-switch')return {...base,enabledKnown:false,modernStandbySupported:true,traditionalS3Supported:false};
    if(mode==='unsupported')return {...base,supported:false,enabledKnown:false};
    if(mode==='post-scope-successor')f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};
    if(mode==='new-publication-same-scope'||routine){
     f.state.power={...f.state.power,publicationRevision:19};
     return {...base,enabled:true,fullS4Available:true};
    }
    return base;
   },
  });
  await (routine?refresh():reconcileHibernateState());await new Promise(setImmediate);
  if(followsPublication){
   try{assert.equal(count,2);assert.equal(pending.value,true);assert.equal(enabled.value,null);}
   finally{successor.resolve();}
   await new Promise(setImmediate);
  }
  const unknown=['failed-read','unknown-switch'].includes(mode);
  assert.equal(pending.value,unknown);assert.equal(count,followsPublication||['post-scope-successor','invalidated-same-scope'].includes(mode)?2:1);
  assert.equal(canEnableS0Repairs.value,mode==='unknown-switch','current S0 capability is independent of the S4 switch');
  if(unknown){assert.equal(enabled.value,null);await reconcileHibernateState();assert.equal(count,2);assert.equal(pending.value,false);}
  if(mode==='unsupported')assert.equal(supported.value,false);
  else assert.equal(enabled.value,false);
  assert.match(page,/@click="retryHibernateStateRead"/);
 });
 for(const kind of ['state','size'])await check('Hibernate '+kind+' readback follows two successive Ready publications',async()=>{
  const f=fixture(source),ref=value=>({value}),pending=ref(true),enabled=ref(null),size=ref(null),caps=ref(null);
  const reads=[];
  const hold=()=>new Promise(resolve=>reads.push(resolve));
  const script=fs.readFileSync(viewFile,'utf8').split('<script setup lang="ts">')[1].split('</script>')[0];
  const api=evaluate(select(script,['staticWakeReadbackKey','refreshHibernateState','reconcileHibernateState','retryHibernateStateRead','invalidateHibernateState','reconcileHibernateSize','rememberHibernateSize']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,busy:ref(false),
   hibReadbackPending:pending,hibReadbackInFlight:ref(null),hibStateWriting:false,hibStateRevision:0,hibStateReadPublication:undefined,
   hibLoading:ref(false),hibernateOn:enabled,hibernateSupported:ref(null),fullS4Available:ref(null),sleepCapabilities:caps,
   hibSizeReadbackPending:pending,hibSizeReadbackInFlight:ref(null),hibSizePending:ref(null),hibSizeRevision:0,
   hibSize:size,hibSizePowerKey:undefined,hibSizeReadPublication:undefined,readHibernateState:hold,readHibernateSize:hold,
  });
  const reconcile=kind==='state'?api.reconcileHibernateState:api.reconcileHibernateSize;
  const stale=kind==='state'?{supportedKnown:true,supported:true,enabledKnown:true,enabled:true,fullS4Available:true,modernStandbySupported:true}:70;
  const current=kind==='state'?{supportedKnown:true,supported:true,enabledKnown:true,enabled:false,fullS4Available:false,modernStandbySupported:false,traditionalS3Supported:true}:45;
  const publish=revision=>{
   f.state.power={...f.state.power,publicationRevision:revision};
   return reconcile();
  };
  const first=reconcile();
  await publish(18);
  assert.equal(reads.length,1);
  reads[0](stale);
  await first;
  assert.equal(reads.length,2);
  await publish(19);
  assert.equal(reads.length,2);
  reads[1](stale);
  await new Promise(setImmediate);
  assert.equal(pending.value,true);
  assert.equal(enabled.value,null);
  assert.equal(size.value,null);
  assert.equal(caps.value,null);
  if(kind==='state'){
   // The capability owner only follows one retired publication. No S3
   // permission or unbounded reads until the user asks to refresh again.
   assert.equal(reads.length,2);
   api.retryHibernateStateRead();
  }
  assert.equal(reads.length,3);
  reads[2](current);
  await new Promise(setImmediate);
  assert.equal(pending.value,false);
  if(kind==='state'){
   assert.equal(enabled.value,false);
   assert.deepEqual(clone(caps.value),{key:api.staticWakeReadbackKey(f.state.power),publication:19,modern:false,classic:true});
  }else assert.equal(size.value,45);
  assert.equal(reads.length,3);
  assert.equal(shellCalls(f).length,0);
 });
 await check('Partial S4 readback exposes a read-only retry and retires it when the missing fact arrives',async()=>{
  const f=fixture(source),ref=value=>({value});
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const supported=ref(true),enabled=ref(null),full=ref(null),pending=ref(false),loading=ref(false);
  let reads=0;
  const {hibernateStateNeedsRead,retryHibernateStateRead}=evaluate(select(script,[
   'hibernateStateNeedsRead','retryHibernateStateRead','reconcileHibernateState','refreshHibernateState','staticWakeReadbackKey',
  ]),{
   ...powerHelpers,computed:get=>({get value(){return get();}}),getSharedPowerLifecycle:()=>f.state.power,
   staticWakeViewActive:true,hibReadbackPending:pending,hibReadbackInFlight:ref(null),hibStateWriting:false,hibStateRevision:0,
   busy:ref(false),hibLoading:loading,hibernateOn:enabled,hibernateSupported:supported,fullS4Available:full,sleepCapabilities:ref(null),
   readHibernateState:async()=>({supportedKnown:true,supported:true,enabledKnown:true,enabled:true,fullS4Available:++reads===1?null:true}),
  });
  assert.match(page,/v-if="hibernateStateNeedsRead"[\s\S]*?@click="retryHibernateStateRead"/);
  assert.equal(hibernateStateNeedsRead.value,true,'known support does not settle an unknown switch');
  retryHibernateStateRead();retryHibernateStateRead();await new Promise(setImmediate);
  assert.equal(reads,1);assert.equal(enabled.value,true);assert.equal(full.value,null);assert.equal(hibernateStateNeedsRead.value,true);
  retryHibernateStateRead();await new Promise(setImmediate);
  assert.equal(reads,2);assert.equal(full.value,true);assert.equal(hibernateStateNeedsRead.value,false);
  for(const [support,on,file,expected] of [[true,false,null,false],[true,true,false,false],[false,null,null,false],[null,true,true,true]]){
   supported.value=support;enabled.value=on;full.value=file;assert.equal(hibernateStateNeedsRead.value,expected);
  }
 });
 for(const mode of ['repair','remains-incomplete','revoked','unknown-file','already-full','not-enabled','unsupported','busy','loading','readback','confirm-off'])await check(`explicit full hibernate repair: ${mode}`,async()=>{
  const ref=value=>({value}),f=createSleepPowerOwnerFixture(source);
  const busy=ref(mode==='busy'),msg=ref(''),hibernateOn=ref(mode!=='not-enabled'),hibernateSupported=ref(mode!=='unsupported');
  const hibSize=ref(null),hibLoading=ref(mode==='loading'),hibReadbackPending=ref(mode==='readback'),confirmOff=ref(mode==='confirm-off');
  const fullS4Available=ref(mode==='unknown-file'?null:mode==='already-full');
  f.state.hibernateState=state=>({...state,fullS4Available:mode==='repair'});
  const scope={busy,msg,hibernateOn,hibernateSupported,fullS4Available,hibSize,hibLoading,hibReadbackPending,confirmOff,
   computed:get=>({get value(){return get();}}),staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,hibSizePowerKey:undefined,
   getSharedPowerLifecycle:()=>f.state.power,...powerHelpers,canUseHibernate:{get value(){return hibernateOn.value&&fullS4Available.value===true;}},
   captureSleepPowerWrite:f.api.captureSleepPowerWrite,setHibernate:f.api.setHibernate,setHibernateSize:f.api.setHibernateSize,readHibernateSize:f.api.readHibernateSize,
   refreshHibernateState:async owns=>{const state=await f.api.readHibernateState();if(owns()){hibernateOn.value=state.enabled;fullS4Available.value=state.fullS4Available;}return hibernateOn.value;},
   beginHibernateStateWrite:()=>{},finishHibernateStateWrite:()=>{},
   staticWakeViewActive:true,hibStateReadPublication:f.state.power.publicationRevision,
   hibStatePowerKey:JSON.stringify([f.state.power.generation,f.state.power.suspendSerial,f.state.power.observedNotificationSequence,f.state.power.admissionRevision]),
  };
  const {restoreFullHibernate,hibernateNeedsFullRepair,canRepairFullHibernate}=evaluate(select(page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1],
   ['staticWakeReadbackKey','sleepPowerReceiptOwner','hibernateNeedsFullRepair','canRepairFullHibernate','restoreFullHibernate','onHibernate','cachedHibernateSize']),scope);
  assert.match(page,/v-if="hibernateNeedsFullRepair"[^>]*>\s*<button[^>]+:disabled="!canRepairFullHibernate"[^>]+@click="onFullHibernateRepairClick"/);
  const eligible=['repair','remains-incomplete','revoked'].includes(mode);
  assert.equal(canRepairFullHibernate.value,eligible);
  if(mode==='revoked')f.state.afterWrite=()=>{f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
  await restoreFullHibernate();
  assert.deepEqual(shellCalls(f).map(call=>call.args.join(' ')),!eligible?[]:mode==='revoked'?['/hibernate on']:['/hibernate on','/hibernate /type full']);
  if(mode==='repair'){assert.equal(hibernateNeedsFullRepair.value,false);assert.equal(msg.value,'');}
  if(mode==='remains-incomplete'){assert.equal(hibernateNeedsFullRepair.value,true);assert.match(msg.value,/完整 S4/);}
 });
 for(const kind of ['button','timeout'])for(const ac of [true,false]) {
  const create=()=>kind==='button'?createSleepPowerOwnerFixture(source):fixture(source);
  for(const fullS4Available of [false,null,undefined])await check(`${kind}/${ac?'AC':'DC'} refuses incomplete S4 (${fullS4Available}) before an index write`,async()=>{
   const f=create();f.state.hibernateState=state=>({...state,fullS4Available});
   await assert.rejects(writeS4(f,kind,ac),/完整 S4/);assert.equal(shellCalls(f).length,0);
  });
  await check(`${kind}/${ac?'AC':'DC'} refuses a retired power scope during the S4 read`,async()=>{
   const f=create();f.state.onBoundary=stage=>{if(stage==='hibernate-read')f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
   await assert.rejects(writeS4(f,kind,ac),/电源状态/);assert.equal(shellCalls(f).length,0);
  });
  await check(`${kind}/${ac?'AC':'DC'} writes once when complete S4 is confirmed`,async()=>{
   const f=create();const result=await writeS4(f,kind,ac);
   assert.equal(result.saved,true);assert.equal(f.state.calls.filter(c=>c.kind==='hibernate-read').length,1);
   assert.equal(shellCalls(f).filter(c=>c.args[0]===(ac?'/setacvalueindex':'/setdcvalueindex')).length,1);
  });
 }
 for(const ac of [true,false]){
  const side=ac?'AC':'DC',command=ac?'/setacvalueindex':'/setdcvalueindex';
  await check(ac?'S4 timeout can be cleared without checking S4 availability':'S4 timeout/DC clears only the battery side without checking S4 availability',async()=>{
   const f=fixture(source);f.state.hibernateState=()=>assert.fail('Disabling the timeout needs no capability read');
   const {saved,applied:refreshed}=await f.api.setSleepTimeout('hibernate',ac,0);
   assert.equal(saved,true);assert.equal(refreshed,true);
   assert.equal(f.stored('hibernate',ac),0);assert.equal(f.live('hibernate',ac),0);
   assert.equal(f.stored('hibernate',!ac),3600);assert.equal(f.live('hibernate',!ac),3600);
   assert.deepEqual(shellCalls(f).map(c=>c.args[0]),[command,'/setactive']);
  });
  await check(`S4 timeout/${side} refuses to clear under a retired power publication`,async()=>{
   const f=fixture(source);f.state.hibernateState=()=>assert.fail('Disabling the timeout needs no capability read');
   f.state.onBoundary=stage=>{if(stage==='native-dispatch')f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
   await assert.rejects(f.api.setSleepTimeout('hibernate',ac,0),/original power publication expired/);
   assert.deepEqual(shellCalls(f).map(c=>c.args[0]),[command]);
   for(const selected of [ac,!ac]){
    assert.equal(f.stored('hibernate',selected),3600);assert.equal(f.live('hibernate',selected),3600);
   }
  });
 }
 if(!s4Only){
 for(const patch of [{publicationRevision:18},{generation:42,publicationRevision:18}]){
  await check('Old manual timeout reapply control must read the current settings first: '+JSON.stringify(patch),async()=>{
   const f=fixture(source),v=ui(f);
   v.timeoutApplyUnconfirmed.value=true;
   v.ports.reactivateCurrentScheme=f.api.reactivateCurrentScheme;
   f.state.power={...f.state.power,...patch};
   await v.functions.retrySleepTimeoutActivation();
   assert.deepEqual(shellCalls(f),[]);
   await new Promise(setImmediate);
   assert.equal(v.timeoutReadbackPending.value,null);
   assert.equal(v.timeoutApplyUnconfirmed.value,true);
   await v.functions.retrySleepTimeoutActivation();
   assert.deepEqual(shellCalls(f).map(call=>call.args),[['/setactive','SCHEME_CURRENT']]);
   assert.equal(v.timeoutApplyUnconfirmed.value,false);
  });
 }
 await check('Manual timeout activation reads the saved values again without rewriting indexes',async()=>{
  const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;
  const spec=expectedFields.sleep;
  f.state.values.set(key(f.api.PW.YEMAN,spec.subGroup,spec.setting,true),120);
  let activations=0;
  v.ports.reactivateCurrentScheme=async(_submitted,scheme,current)=>{assert.equal(scheme,f.api.PW.YEMAN);assert.equal(current(),true);activations++;};
  await v.functions.retrySleepTimeoutActivation();
  assert.equal(activations,1);assert.equal(v.sleepTimeouts.acSleep,2);assert.equal(v.sleepTimeouts.dcSleep,60);
  assert.equal(v.timeoutApplyUnconfirmed.value,false);assert.equal(v.msg.value,'');assert.equal(shellCalls(f).length,0);
 });
 await check('Timeout readback can recover an unreadable active scheme from the same section',async()=>{
  const f=fixture(source),v=ui(f);
  v.activeSchemeGuid.value='';
  v.powerButtonReadbackPending.value=true;
  let schemeRetries=0,timeoutReads=0;
  v.ports.retryPowerButtonReadback=()=>{schemeRetries++;v.activeSchemeGuid.value=f.api.PW.YEMAN;v.powerButtonReadbackPending.value=false;};
  v.ports.readSleepTimeouts=async()=>{timeoutReads++;return {...v.sleepTimeouts,acSleep:2};};
  v.functions.retrySleepTimeoutReadback();
  await new Promise(setImmediate);
  assert.equal(schemeRetries,1);
  assert.equal(timeoutReads,1);
  assert.equal(v.timeoutReadbackPending.value,null);
  assert.equal(v.sleepTimeouts.acSleep,2);
  v.functions.retrySleepTimeoutReadback();
  await new Promise(setImmediate);
  assert.equal(schemeRetries,1,'known active scheme does not need a repeat probe');
  assert.equal(timeoutReads,2);
  assert.deepEqual(shellCalls(f),[]);
 });
 await check('Manual timeout activation preserves unknown indexes when readback fails',async()=>{
  const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;let activations=0;
  v.ports.reactivateCurrentScheme=async()=>{activations++;};
  v.ports.readSleepTimeouts=async()=>{throw Error('read unavailable');};
  await v.functions.retrySleepTimeoutActivation();
  assert(Object.values(v.sleepTimeouts).every(value=>value===null));
  assert.equal(activations,0);assert.equal(v.timeoutApplyUnconfirmed.value,true);assert.match(v.msg.value,/未能读回/);
 });
 for(const phase of ['before','after'])await check('Manual timeout activation checks six policies '+phase+' refresh',async()=>{
  for(const field of Object.keys(expectedFields))for(const ac of [true,false]){
   const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;
   v.ports.reactivateCurrentScheme=f.api.reactivateCurrentScheme;
   if(phase==='before')f.setPolicy(field,ac,0);
   else f.state.beforeActivate=()=>f.setPolicy(field,ac,0);
   await v.functions.retrySleepTimeoutActivation();
   assert.equal(v.timeoutApplyUnconfirmed.value,true);
   assert.match(v.msg.value,/系统策略.*0 秒/);
   assert.equal(shellCalls(f).length,phase==='before'?0:1);
   assert.equal(applied(f).length,phase==='before'?0:1);
   assert.equal(f.stored(field,ac),3600);
  }
 });
 await check('Manual timeout activation rechecks policy and saved values after the plan probe',async()=>{
  for(const lateChange of ['policy','value','unreadable-policy','plan-during-validation','plan-during-final-validation']){
   const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;
   v.ports.reactivateCurrentScheme=f.api.reactivateCurrentScheme;
   let reachedProbe=false,challengeApplied=false,schemeProbes=0;
   f.state.onBoundary=stage=>{
    if(stage==='scheme-read')++schemeProbes;
    if(stage==='scheme-read'&&!reachedProbe){
     reachedProbe=true;
     if(lateChange==='policy'){f.setPolicy('sleep',false,120);challengeApplied=true;}
     if(lateChange==='value'){const spec=expectedFields.sleep;f.state.values.set(key(f.api.PW.YEMAN,spec.subGroup,spec.setting,false),120);challengeApplied=true;}
    }
    if(reachedProbe&&stage==='policy-read'&&lateChange==='unreadable-policy'){challengeApplied=true;throw Error('late policy read failed');}
    if(reachedProbe&&stage==='policy-read'&&lateChange==='plan-during-validation'){f.state.active=f.other;challengeApplied=true;}
    if(schemeProbes===2&&stage==='policy-read'&&lateChange==='plan-during-final-validation'){f.state.active=f.other;challengeApplied=true;}
   };
   await v.functions.retrySleepTimeoutActivation();
   assert.equal(reachedProbe,true,lateChange);
   assert.equal(challengeApplied,true,lateChange);
   assert.equal(shellCalls(f).length,0,lateChange);
   assert.equal(v.timeoutApplyUnconfirmed.value,true,lateChange);
   assert.match(v.msg.value,lateChange==='policy'?/系统策略.*120 秒/:lateChange==='value'?/发生变化/:/未能确认应用/);
  }
 });
 await check('Manual timeout activation accepts an exact seconds policy and rejects failed policy reads',async()=>{
  const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;
  const spec=expectedFields.sleep;
  f.state.values.set(key(f.api.PW.YEMAN,spec.subGroup,spec.setting,false),15);
  f.setPolicy('sleep',false,15);
  v.ports.reactivateCurrentScheme=f.api.reactivateCurrentScheme;
  await v.functions.retrySleepTimeoutActivation();
  assert.equal(v.timeoutApplyUnconfirmed.value,false);
  assert.equal(applied(f).length,1);
  v.timeoutApplyUnconfirmed.value=true;
  f.state.onBoundary=stage=>{if(stage==='policy-read')throw Error('transport failure');};
  await v.functions.retrySleepTimeoutActivation();
  assert.equal(v.timeoutApplyUnconfirmed.value,true);
  assert.match(v.msg.value,/未能确认应用/);
  assert.equal(applied(f).length,1);
 });
 await check('Manual timeout activation stops policy reads after its power receipt retires',async()=>{
  const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;
  let reads=0;
  f.state.onBoundary=stage=>{if(stage==='policy-read'){reads++;f.state.power={...f.state.power,suspendSerial:3};}};
  await v.functions.retrySleepTimeoutActivation();
  assert.equal(reads,1);
  assert.equal(v.timeoutApplyUnconfirmed.value,true);
  assert.equal(shellCalls(f).length,0);
 });
 for(const boundary of ['registry-read','policy-read','shell-return'])await check('Manual timeout reapply keeps the click publication at '+boundary,async()=>{
  const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;
  v.ports.reactivateCurrentScheme=f.api.reactivateCurrentScheme;
  let injected=false;
  f.state.onBoundary=stage=>{if(stage===boundary&&!injected){injected=true;f.state.power={...f.state.power,publicationRevision:18};}};
  await v.functions.retrySleepTimeoutActivation();
  assert.equal(injected,true,boundary);
  assert.equal(applied(f).length,boundary==='shell-return'?1:0,'stale click cannot use Ready 18');
  assert.equal(v.timeoutApplyUnconfirmed.value,true,'a retired click cannot clear the pending warning');
  assert.equal(v.busy.value,false);
  assert.deepEqual(applied(f).map(c=>c.admission.expectedPowerPublicationRevision),boundary==='shell-return'?[17]:[]);
  f.state.onBoundary=null;
  await v.functions.bindFixtureReadback();
  await v.functions.retrySleepTimeoutActivation();
  assert.deepEqual(applied(f).map(c=>c.admission.expectedPowerPublicationRevision),boundary==='shell-return'?[17,18]:[18]);
  assert(shellCalls(f).every(c=>c.args[0]==='/setactive'),'manual reapply never rewrites timeout indices');
  assert.equal(v.timeoutApplyUnconfirmed.value,false);
 });
 for(const reason of ['partial','changed','plan'])await check('Manual timeout activation stays unconfirmed after '+reason,async()=>{
  const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;
  let reads=0,activations=0;
  v.ports.reactivateCurrentScheme=async()=>{activations++;};
  v.ports.readSleepTimeouts=async()=>{
   const values=await f.api.readSleepTimeouts();
   if(++reads===1)return values;
   if(reason==='plan')f.state.active=f.other;
   return {...values,dcSleep:reason==='partial'?null:reason==='changed'?2:values.dcSleep};
  };
  await v.functions.retrySleepTimeoutActivation();
  assert.equal(activations,1);assert.equal(reads,2);
  assert.equal(v.timeoutApplyUnconfirmed.value,true);
  assert.match(v.msg.value,reason==='partial'?/未能读回/:reason==='changed'?/发生变化/:/未能确认应用/);
  assert.equal(shellCalls(f).length,0);
 });
 await check('Manual timeout activation discards a readback from before a newer sleep scope',async()=>{
  const f=fixture(source),v=ui(f);v.timeoutApplyUnconfirmed.value=true;v.ports.reactivateCurrentScheme=async()=>{};
  v.ports.readSleepTimeouts=async()=>{f.state.power={...f.state.power,suspendSerial:3};return {...v.sleepTimeouts,acSleep:2};};
  await v.functions.retrySleepTimeoutActivation();
  assert.equal(v.sleepTimeouts.acSleep,60);assert.equal(v.timeoutApplyUnconfirmed.value,true);
  assert.equal(v.busy.value,false);assert.equal(v.timeoutLoading.value,false);
 });
 for(const field of ['all','acSleep'])await check(`Ordinary timeout readback keeps ${field} pending across a same-scope publication`,async()=>{
  const f=fixture(source),v=ui(f);let reads=0,finishFollowup;
  v.timeoutReadbackPending.value=field;
  v.ports.readSleepTimeouts=async()=>{
   if(++reads===1){
    f.state.power={...f.state.power,publicationRevision:18};
    v.functions.bindFixtureReadback();
    return {...v.sleepTimeouts,acSleep:2,dcSleep:3};
   }
   return new Promise(resolve=>{finishFollowup=resolve;});
  };
  await v.functions.reconcileSleepTimeouts();
  assert.equal(v.timeoutReadbackPending.value,field,'the retired read cannot settle pending values');
  assert.equal(v.sleepTimeouts.acSleep,60);assert.equal(v.sleepTimeouts.dcSleep,60);
  assert.equal(v.timeoutLoading.value,true);assert.equal(reads,2);
  finishFollowup({...v.sleepTimeouts,acSleep:4,dcSleep:5});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(v.timeoutReadbackPending.value,null);
  assert.equal(v.sleepTimeouts.acSleep,4);assert.equal(v.sleepTimeouts.dcSleep,5);
  assert.equal(v.timeoutLoading.value,false);
  assert.equal(reads,2);assert.equal(shellCalls(f).length,0);
 });
 await check('Timeout readback replaces stalled reads on successive Ready publications',async()=>{
  const f=fixture(source),v=ui(f),reads=[];
  v.timeoutReadbackPending.value='all';
  v.ports.readSleepTimeouts=signal=>new Promise(resolve=>reads.push({signal,resolve}));
  const first=v.functions.reconcileSleepTimeouts();
  const publish=revision=>{
   f.state.power={...f.state.power,publicationRevision:revision};
   return v.functions.bindFixtureReadback();
  };
  const second=publish(18);
  assert.equal(reads.length,2,'the newer Ready must start without the old response');
  assert.equal(reads[0].signal.aborted,true);
  const third=publish(19);
  assert.equal(reads.length,3);
  assert.equal(reads[1].signal.aborted,true);
  reads[0].resolve({...v.sleepTimeouts,acSleep:2});
  reads[1].resolve({...v.sleepTimeouts,acSleep:4});
  await Promise.all([first,second]);
  assert.equal(v.sleepTimeouts.acSleep,60);
  assert.equal(v.timeoutReadbackPending.value,'all');
  assert.equal(v.timeoutLoading.value,true);
  reads[2].resolve({...v.sleepTimeouts,acSleep:6});
  await third;
  assert.equal(v.sleepTimeouts.acSleep,6);
  assert.equal(v.timeoutReadbackPending.value,null);
  assert.equal(v.timeoutLoading.value,false);
  assert.equal(reads.length,3);
  assert.equal(shellCalls(f).length,0);
 });
 await check('Screen/sleep/hibernate addresses match independent Windows GUIDs',async()=>{assert.deepEqual(clone(fixture(source).api.SLEEP_TIMEOUT_FIELDS),expectedFields);});
 if(beforeDir){
  await check('Original report contains the screen setting and the 666-second value',async()=>{const reportText=fs.readFileSync(path.join(beforeDir,'../Report.1.html'),'utf8');assert(reportText.includes(expectedFields.screen.subGroup+'\\'+expectedFields.screen.setting));assert(reportText.includes('0000029a'));assert.equal(parseInt('29a',16),666);});
  await check('Old source reproduces saved 60s but live policy remains 3600s',async()=>{const f=fixture(old);await f.api.setSleepTimeout('screen',true,1);assert.equal(f.stored('screen',true),60);assert.equal(f.live('screen',true),3600);assert.equal(applied(f).length,0);});
 }
 for(const field of ['screen','sleep','hibernate'])for(const ac of [true,false])await check(`${field}/${ac?'AC':'DC'} one minute updates only its 60-second live policy`,async()=>{
  const f=fixture(source),before=clone(f.state.values);await f.api.setSleepTimeout(field,ac,1);assert.equal(f.stored(field,ac),60);assert.equal(f.live(field,ac),60);assert.equal(applied(f).length,1);
  const spec=expectedFields[field],edited=key(f.api.PW.YEMAN,spec.subGroup,spec.setting,ac);
  for(const [k,v]of before)if(k!==edited)assert.equal(f.state.values.get(k),v,'Other row/side/plan preserved');
  assert.deepEqual(shellCalls(f).map(c=>c.args[0]),[ac?'/setacvalueindex':'/setdcvalueindex','/setactive']);
  assert.deepEqual(shellCalls(f).map(c=>c.admission),Array(2).fill({expectedPowerGeneration:41,expectedPowerSuspendSerial:2,expectedPowerNotificationSequence:8,expectedPowerPublicationRevision:17}));
 });
 await check('Six fields read correct AC/DC values without writes or activation',async()=>{const f=fixture(source);let n=1;for(const field of ['screen','sleep','hibernate'])for(const ac of [true,false]){const s=expectedFields[field];f.state.values.set(key(f.api.PW.YEMAN,s.subGroup,s.setting,ac),60*n++);}assert.deepEqual(clone(await f.api.readSleepTimeouts()),{acScreen:1,dcScreen:2,acSleep:3,dcSleep:4,acHibernate:5,dcHibernate:6});assert.equal(shellCalls(f).length,0);});
 await check('Never=0 stays zero in six fields; no direct screen-off/sleep commands',async()=>{for(const field of ['screen','sleep','hibernate'])for(const ac of [true,false]){const f=fixture(source);await f.api.setSleepTimeout(field,ac,0);assert.equal(f.stored(field,ac),0);assert.equal(f.live(field,ac),0);assert.equal(shellCalls(f).length,2);}});
 await check('Inactive alternative with a similar name stays untouched and inactive YeMan is only saved',async()=>{const f=fixture(source);f.state.active=f.other;const before=clone([...f.state.values].filter(([k])=>k.startsWith(f.other)));await f.api.setSleepTimeout('screen',true,1);assert.equal(f.stored('screen',true),60);assert.equal(applied(f).length,0);assert.equal(f.state.active,f.other);assert.deepEqual([...f.state.values].filter(([k])=>k.startsWith(f.other)),before);});
 await check('User scheme change while saving is preserved without switching to YeMan',async()=>{const f=fixture(source);f.state.afterWrite=()=>{f.state.active=f.api.PW.WIN_BAL;};await f.api.setSleepTimeout('screen',true,1);assert.equal(f.state.active,f.api.PW.WIN_BAL);assert.equal(applied(f).length,0);assert.equal(f.stored('screen',true,f.api.PW.WIN_BAL),3600);});
 await check('Last-moment scheme change stays active through SCHEME_CURRENT',async()=>{const f=fixture(source);f.state.beforeActivate=()=>{f.state.active=f.api.PW.WIN_BAL;};await f.api.setSleepTimeout('screen',true,1);assert.equal(f.state.active,f.api.PW.WIN_BAL);assert.equal(applied(f)[0].args[1],'SCHEME_CURRENT');assert.equal(f.stored('screen',true,f.api.PW.WIN_BAL),3600);});
 await check('Denied write fails before activation with original values preserved',async()=>{const f=fixture(source);f.state.writeExit=5;await assert.rejects(f.api.setSleepTimeout('screen',true,1),/写入失败/);assert.equal(applied(f).length,0);assert.equal(f.stored('screen',true),3600);assert.equal(f.live('screen',true),3600);});
 await check('Readback mismatch refuses an applied-success claim',async()=>{const f=fixture(source);f.state.readbackWrong=true;await assert.rejects(f.api.setSleepTimeout('screen',true,1),/回读不一致/);assert.equal(applied(f).length,0);assert.equal(f.live('screen',true),3600);});
 await check('Activation failure reports saved but incomplete and keeps old live policy',async()=>{const f=fixture(source);f.state.activateExit=5;await assert.rejects(f.api.setSleepTimeout('screen',true,1),/已保存.*刷新未完成/);assert.equal(f.stored('screen',true),60);assert.equal(f.live('screen',true),3600);});
 await check('Unknown active plan refuses to switch or falsely report completed activation',async()=>{const f=fixture(source);f.state.activeUnknown=true;await assert.rejects(f.api.setSleepTimeout('screen',true,1),/已保存.*无法确认/);assert.equal(applied(f).length,0);});
 await check('Nonfinite value and unsupported field fail before all Windows terminals',async()=>{for(const [field,minutes]of [['screen',NaN],['screen',Infinity],['other',1]]){const f=fixture(source);await assert.rejects(f.api.setSleepTimeout(field,true,minutes),/参数无效/);assert.equal(f.state.calls.length,0);}});
 await check('Actual UI retains saved 1 minute when apply fails and displays that failure',async()=>{const f=fixture(source),v=ui(f);f.state.activateExit=5;await v.functions.onSleepTimeout('screen',true,1);assert.equal(v.sleepTimeouts.acScreen,1);assert.match(v.msg.value,/已保存.*刷新未完成/);assert.equal(v.timeoutApplyUnconfirmed.value,true);assert.equal(v.busy.value,false);assert.equal(v.sleepTimeouts.dcScreen,60);});
 await check('UI rereads denied writes then permits one explicit successful retry',async()=>{const f=fixture(source),v=ui(f);f.state.writeExit=5;await v.functions.onSleepTimeout('screen',true,1);assert.equal(v.sleepTimeouts.acScreen,60);assert.match(v.msg.value,/写入失败/);f.state.writeExit=0;await v.functions.onSleepTimeout('screen',true,1);assert.equal(v.sleepTimeouts.acScreen,1);assert.equal(v.msg.value,'');assert.equal(applied(f).length,1);});
 await check('Busy/loading UI suppresses duplicate mutations',async()=>{for(const stateKey of ['busy','timeoutLoading']){const f=fixture(source),v=ui(f);v[stateKey].value=true;await v.functions.onSleepTimeout('screen',true,1);assert.equal(f.state.calls.length,0);}});
 for(const ac of [true,false])await check('Unconfirmed write readback keeps idle timeout application pending: '+(ac?'AC':'DC'),async()=>{
  const f=fixture(source),v=ui(f);let feedback=0;
  f.state.afterWrite=()=>{f.state.readbackWrong=true;};
  v.ports.readSleepTimeouts=async()=>{f.state.readbackWrong=false;return f.api.readSleepTimeouts();};
  await v.functions.onSleepTimeout('sleep',ac,1,()=>{feedback++;});
  assert.equal(v.sleepTimeouts[ac?'acSleep':'dcSleep'],1);
  assert.equal(v.sleepTimeouts[ac?'dcSleep':'acSleep'],60);
  assert.equal(f.live('sleep',ac),3600);
  assert.equal(applied(f).length,0);
  assert.equal(feedback,0);
  assert.equal(v.timeoutApplyUnconfirmed.value,true);
  v.ports.reactivateCurrentScheme=f.api.reactivateCurrentScheme;
  await v.functions.retrySleepTimeoutActivation();
  assert.deepEqual(shellCalls(f).map(c=>c.args[0]),[ac?'/setacvalueindex':'/setdcvalueindex','/setactive']);
  assert.equal(f.live('sleep',ac),60);
  assert.equal(f.live('sleep',!ac),3600);
  assert.equal(v.timeoutApplyUnconfirmed.value,false);
 });
 await check('Common current-plan activation validates nonzero exit for existing callers',async()=>{const f=fixture(source);f.state.activateExit=5;await assert.rejects(f.api.reactivateCurrentScheme(),/刷新失败/);});
 await check('An absent publication makes no powercfg request',async()=>{const f=fixture(source);delete f.state.power.publicationRevision;await assert.rejects(f.api.setSleepTimeout('screen',true,1),/未提交/);assert.equal(f.state.calls.length,0);});
 await check('Queued write cannot borrow a new Ready publication with the same tuple',async()=>{
  const f=fixture(source);f.state.onBoundary=stage=>{if(stage==='native-dispatch')f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
  await assert.rejects(f.api.setSleepTimeout('screen',true,1),/original power publication expired/);
  assert.equal(f.stored('screen',true),3600);assert.equal(applied(f).length,0);
 });
 await check('Revocation after commit keeps the saved index and prevents plan refresh',async()=>{
  const f=fixture(source);f.state.afterWrite=()=>{f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
  await assert.rejects(f.api.setSleepTimeout('screen',true,1),/电源状态/);
  assert.equal(f.stored('screen',true),60);assert.equal(f.live('screen',true),3600);assert.equal(applied(f).length,0);
 });
 await check('Metadata publication cannot renew the second write contract',async()=>{
  const f=fixture(source);f.state.onBoundary=stage=>{if(stage==='scheme-read')f.state.power={...f.state.power,publicationRevision:18};};
  await assert.rejects(f.api.setSleepTimeout('screen',true,1),/已保存.*original power publication expired/);
  assert.equal(applied(f)[0].admission.expectedPowerPublicationRevision,17);
  assert.equal(f.stored('screen',true),60);assert.equal(f.live('screen',true),3600);
 });
 await check('An idle-timeout gesture cannot borrow a newer publication after the page plan read',()=>checkSleepTimeoutGesturePublication(source));
 for(const [field,patch] of [['screen',{publicationRevision:18}],['sleep',{generation:42,publicationRevision:18}]]){
  await check('An old timeout menu requires a new read before changing '+field,async()=>{
   const f=fixture(source),v=ui(f);
   const read=Promise.withResolvers();
   let reads=0,feedback=0;
   v.ports.readSleepTimeouts=()=>{reads++;return read.promise;};
   f.state.power={...f.state.power,...patch};
   await v.functions.onSleepTimeout(field,true,1,()=>{feedback++;});
   assert.equal(shellCalls(f).length,0);
   assert.equal(feedback,0);
   assert.equal(reads,1);
   assert.equal(v.timeoutReadbackPending.value,'all');
   await v.functions.onSleepTimeout(field,true,1,()=>{feedback++;});
   assert.equal(shellCalls(f).length,0);
   read.resolve({...v.sleepTimeouts});
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(v.timeoutReadbackPending.value,null);
   await v.functions.onSleepTimeout(field,true,1,()=>{feedback++;});
   assert.deepEqual(shellCalls(f).map(c=>c.admission.expectedPowerPublicationRevision),[18,18]);
   assert.equal(feedback,1);
  });
 }
 for(const boundary of ['before-write','write-return','final-plan-return'])await check('Idle timeout keeps original publication through '+boundary,async()=>{
  const f=fixture(source),v=ui(f);let plans=0,writes=0,reads=0,cues=0;
  const republish=()=>{f.state.power={...f.state.power,publicationRevision:18};};
  v.ports.getActiveScheme=async()=>{
   const stage=++plans;
   if((boundary==='before-write'&&stage===1)||(boundary==='final-plan-return'&&stage===2))republish();
   return f.state.active;
  };
  v.ports.setSleepTimeout=async()=>{writes++;if(boundary==='write-return')republish();return {saved:true,applied:true};};
  v.ports.readSleepTimeouts=async()=>{reads++;return {acScreen:1};};
  await v.functions.onSleepTimeout('screen',true,1,()=>{cues++;});
  await new Promise(setImmediate);
  assert.equal(cues,0);assert.equal(writes,boundary==='before-write'?0:1);
  assert.equal(reads,writes);assert.equal(v.sleepTimeouts.acScreen,writes?1:60);
  assert.equal(v.timeoutApplyUnconfirmed.value,writes>0);
  assert.equal(v.busy.value,false);
 });
 await check('UI discards a late success after same-tuple Ready and does not replay',async()=>{
  const f=fixture(source),v=ui(f);let finish,feedback=0,writes=0,reads=0;
  v.ports.setSleepTimeout=()=>new Promise(resolve=>{writes++;finish=resolve;});
  v.ports.readSleepTimeouts=async()=>{reads++;return {acScreen:60};};
  const pending=v.functions.onSleepTimeout('screen',true,1,()=>{feedback++;});
  await new Promise(setImmediate);
  f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};v.functions.bindFixtureReadback();finish({saved:true,applied:true});await pending;
  await new Promise(setImmediate);
  assert.equal(v.sleepTimeouts.acScreen,60);assert.equal(feedback,0);assert.equal(v.busy.value,false);
  assert.equal(writes,1);assert.equal(reads,1);assert.equal(f.state.calls.length,0);
 });
 for(const mode of ['retired-success','failed-write'])await check('UI holds ambiguous timeout until its own field reads back: '+mode,async()=>{
  const f=fixture(source),v=ui(f);let finish,writes=0,feedback=0,reads=0;
  v.ports.setSleepTimeout=()=>{writes++;return mode==='failed-write'?Promise.reject(Error('write acknowledgement lost')):new Promise(resolve=>{finish=resolve;});};
  v.ports.readSleepTimeouts=async()=>{reads++;return {acScreen:null,dcScreen:60};};
  const first=v.functions.onSleepTimeout('screen',true,1,()=>{feedback++;});
  await new Promise(setImmediate);
  if(mode==='retired-success'){f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};v.functions.bindFixtureReadback();finish({saved:true,applied:true});}
  await first;await new Promise(setImmediate);
  assert.equal(v.sleepTimeouts.acScreen,null);assert.equal(v.sleepTimeouts.dcScreen,60);assert.equal(feedback,0);
  v.ports.setSleepTimeout=async()=>{writes++;return {saved:true,applied:true};};
  await v.functions.onSleepTimeout('screen',true,2);assert.equal(writes,1,'partial read must not authorize a second write');
  v.ports.readSleepTimeouts=async()=>{reads++;throw Error('read transport lost');};
  await v.functions.reconcileSleepTimeouts();await v.functions.onSleepTimeout('screen',true,2);assert.equal(writes,1);
  v.ports.readSleepTimeouts=async()=>{reads++;return {acScreen:0,dcScreen:null};};
  await v.functions.reconcileSleepTimeouts();assert.equal(v.sleepTimeouts.acScreen,0);
  await v.functions.onSleepTimeout('screen',true,2,()=>{feedback++;});assert.equal(writes,2);assert.equal(feedback,1);
  assert.equal(reads,mode==='retired-success'?3:4);
 });
 await check('UI discards an error readback retired while it was in flight',async()=>{
  const f=fixture(source),v=ui(f);let finish,start,reads=0;
  const reading=new Promise(resolve=>{start=resolve;});
  v.ports.setSleepTimeout=async()=>{throw Error('apply denied');};
  v.ports.readSleepTimeouts=()=>++reads===1?new Promise(resolve=>{finish=resolve;start();}):Promise.resolve({acScreen:60});
  const pending=v.functions.onSleepTimeout('screen',true,1,()=>assert.fail('No success feedback'));
  await reading;f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};v.functions.bindFixtureReadback();finish({acScreen:1});await pending;
  await new Promise(setImmediate);assert.equal(reads,2);
  assert.equal(v.sleepTimeouts.acScreen,60);assert.equal(v.msg.value,'');assert.equal(v.timeoutLoading.value,false);assert.equal(v.busy.value,false);
 });
 }
 assert.deepEqual(Object.fromEntries(files.map(file=>[file,hash(file)])),pins,'Source changed during regression');
 report.passed=report.cases.filter(c=>c.pass).length;report.failed=report.cases.length-report.passed;report.pass=report.failed===0;
 if(out!==undefined){
  fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'sleep-timeouts.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({pass:report.pass,passed:report.passed,failed:report.failed,output:out},null,2));if(!report.pass)process.exitCode=1;
 }
 return report;
}

// Direct production bridge with a memory IPC port; never runs a scan or a restore.
export async function runStaticWakeReceiptValidation(){
 const source=fs.readFileSync(yemanFile,'utf8');
 const api=evaluate(select(source,['validStaticWakeRequestId','checkedStaticWakeStatus','getStaticWakeStatus','captureStaticWakeActionAdmission','staticWakeAction','scanStaticWakeSources','restoreStaticWakeSources']),{
  ...powerHelpers,getSharedPowerLifecycle:()=>power,
  invoke:async(command,args,options)=>{calls.push({command,args,options});return reply;}
 });
 const base={enabled:false,phase:'idle',lastScanEpoch:0,devices:0,software:0,timers:0,protectedDevices:0,failed:0,restorePending:0,diagnosticSourceReady:true,lastError:''};
 const id='current-op',action='restore',command='sleep.staticWake.restore';
 const unknown={requestId:id,action:'',state:'unknown'},running={requestId:id,action,state:'running'},done={...running,state:'completed',ok:false};
 const calls=[],cases=[]; let reply,power,statusReply;
 const check=async(name,run)=>{try{await run();cases.push({name,pass:true});}catch(error){cases.push({name,pass:false,error:String(error)});}};
 const read=operation=>{reply=operation===undefined?base:{...base,operation};return api.getStaticWakeStatus(id);};
 for(const [name,operation] of [['missing',undefined],['foreign ID',{...done,requestId:'other'}],['coerced ID',{...done,requestId:123}],['null',null],['false',false],['premature running result',{...running,ok:false}],['contradictory unknown result',{...unknown,ok:true}],['untyped completed result',{...done,ok:0}]])
  await check('keyed status rejects '+name,async()=>assert.rejects(read(operation),/回执|未确认/));
 for(const operation of [unknown,running,done])await check('accept exact native '+operation.state,async()=>assert.equal((await read(operation)).operation,operation));
 await check('unkeyed read accepts a status without operation',async()=>{reply=base;assert.equal(await api.getStaticWakeStatus(),base);});
 await check('invalid request ID is refused before IPC',async()=>{const before=calls.length;await assert.rejects(api.getStaticWakeStatus('bad id'),/请求标识/);assert.equal(calls.length,before);});
 await check('direct exact completed result still rejects contradictory result flag',async()=>{reply={ok:true,status:{...base,operation:done}};await assert.rejects(api.staticWakeAction(command,id,{}),/未确认/);});
 await check('direct exact completed failure is returned, not turned into success',async()=>{reply={ok:false,status:{...base,operation:done}};assert.equal((await api.staticWakeAction(command,id,{})).ok,false);});
 const script=fs.readFileSync(viewFile,'utf8').split('<script setup lang="ts">')[1].split('</script>')[0];
 const view=(save=async()=>{},readPreference=()=>assert.fail('unexpected preference recovery'))=>{
  const flag=value=>({value});
  const state={staticWakeAutoScanEnabled:flag(true),staticWakePreferenceLoading:flag(false),staticWakePendingRequest:flag(null),
   staticWakeError:flag(''),staticWakeStatusReadFailed:flag(false),staticWakeAction:flag(null),staticWakeStatus:flag(null),staticWakeLoading:flag(false),busy:flag(false),msg:flag('')};
  const selected=['staticWakeReadbackKey','staticWakePreferenceScope','captureStaticWakeGesture','staticWakeScopeAdvanced','applyStaticWake','onStaticWakeRestore','onStaticWakeAutoScan','refreshStaticWakePreference','refreshStaticWakeStatus','reconcileStaticWakeReadScope','onStaticWakeUpdated','setStaticWakeActionError','staticWakeJournalBlock','staticWakeRestoreDeviceBlock','staticWakeFailure','staticWakeSummary','staticWakeDiagnostic','staticWakeRestorePending','staticWakeNeedsRestore'];
  if(declaresFunction(script,'retryStaticWakeStatus'))selected.push('retryStaticWakeStatus');
  if(declaresFunction(script,'retryStaticWakePreference'))selected.push('retryStaticWakePreference');
  const functions=evaluate(select(script,selected),{
   ...api,...powerHelpers,...state,computed:get=>({get value(){return get();}}),getSharedPowerLifecycle:()=>power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,staticWakePreferenceRevision:0,
   getStaticWakeStatus:(...args)=>statusReply ? statusReply(...args) : api.getStaticWakeStatus(...args),staticWakeStatusReadKey:undefined,staticWakeStatusReadPublication:undefined,staticWakeLastObservedScanEpoch:undefined,staticWakeWarning:undefined,
   staticWakeRevision:0,staticWakeRefreshPending:false,staticWakeInFlight:undefined,staticWakePreferenceWriting:false,staticWakePreferenceReadyReadPending:false,staticWakePreferenceConfirmedScope:JSON.stringify([JSON.stringify([41,2,8,0]),17]),ownsSleepProtectionFeedback:()=>true,
   setStaticWakeAutoScanEnabled:save,getStaticWakeAutoScanEnabled:readPreference,
   captureKeyFeedbackPopupActivation:()=>null,crypto:{randomUUID:()=>id},AbortController});
  return {...state,...functions};
 };
 await check('Wake row shows only retained total across phases',async()=>{
  const v=view();
  for(const phase of ['partial','applied','restore-pending']){
   v.staticWakeStatus.value={...base,phase,devices:2,software:946,timers:2,failed:2,restorePending:1,protectedDevices:4};
   assert.equal(v.staticWakeSummary.value,'已屏蔽 950 项');
  }
  v.staticWakeStatus.value=null;
  assert.equal(v.staticWakeSummary.value,'已屏蔽 — 项');
 });
 await check('Current restore prerequisite takes precedence over the previous action error',async()=>{
  const v=view();
  v.setStaticWakeActionError('上次操作结果未确认，电源状态已变化');
  v.staticWakeStatus.value={...base,phase:'restore-pending',restorePending:1,lastError:'restore-read: device-name-or-instance-identity-changed'};
  assert.match(v.staticWakeDiagnostic.value,/自动扫描受阻.*原设备身份.*待恢复 1/);
  v.staticWakeStatus.value={...base,phase:'restore-pending',restorePending:1,lastError:'journal-load: journal-file-security-read:5'};
  assert.match(v.staticWakeDiagnostic.value,/自动扫描受阻.*无法读取恢复记录权限/);
  v.staticWakeAutoScanEnabled.value=false;
  assert.equal(v.staticWakeDiagnostic.value,'操作受阻 · 无法读取恢复记录权限');
 });
 await check('Restore read failures explain ambiguous wake aliases and invalid state',async()=>{
  const v=view();
  for(const [phase,label] of [['restore-read','恢复前读取'],['restore-prewrite-read','写入前复核'],['restore-readback','恢复后读回']]){
   v.staticWakeStatus.value={...base,phase:'restore-pending',restorePending:2,lastError:`${phase}: invalid-state`};
   assert.equal(v.staticWakeDiagnostic.value,`自动扫描受阻 · 恢复受阻：${label}返回无效状态 · 待恢复 2`);
  }
  v.staticWakeStatus.value={...base,phase:'restore-pending',restorePending:1,lastError:'restore-readback: wake-armed-target-alias-ambiguous'};
  assert.equal(v.staticWakeDiagnostic.value,'自动扫描受阻 · 恢复受阻：恢复后读回无法确认唤醒名称对应的设备 · 待恢复 1');
  assert.equal(v.staticWakeFailure('restore',v.staticWakeStatus.value),'恢复受阻：恢复后读回无法确认唤醒名称对应的设备 · 待恢复 1');
 });
 await check('Same-scope read failure stops presenting the previous automatic blocker as current',async()=>{
  power=readyPower();const v=view();calls.length=0;
  reply={...base,phase:'restore-pending',restorePending:1,lastError:'restore-read: device-name-or-instance-identity-changed'};
  await v.refreshStaticWakeStatus();
  assert.match(v.staticWakeDiagnostic.value,/自动扫描受阻.*待恢复 1/);
  const prior=v.staticWakeStatus.value;
  v.setStaticWakeActionError('上次操作结果未确认，电源状态已变化');
  reply=null;await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakeDiagnostic.value,'屏蔽状态读取失败，当前状态未确认');
  assert.equal(v.staticWakeStatus.value,prior); // Retain recovery and scan-epoch evidence, not a current display claim.
  assert.equal(v.staticWakeRestorePending.value,true);
  assert.match(v.staticWakeError.value,/上次操作结果未确认/);
  reply={...base,enabled:true,phase:'applied',lastScanEpoch:prior.lastScanEpoch+1};
  await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakeSummary.value,'已屏蔽 0 项');
  assert.deepEqual(calls.map(call=>call.command),Array(3).fill('sleep.staticWake.get'));
 });
 for(const epoch of [100,101])await check('Ready scope keeps only the comparison baseline for a clean scan '+epoch,async()=>{
  power=readyPower();const v=view();calls.length=0;
  reply={...base,lastScanEpoch:100,phase:'restore-pending',restorePending:1,lastError:'restore-read: device-instance-id-mismatch'};
  await v.refreshStaticWakeStatus();
  const oldError='上次恢复结果未确认，请查看普通日志';v.setStaticWakeActionError(oldError);
  power={...power,scopeReadbackPending:true};v.reconcileStaticWakeReadScope(v.staticWakeReadbackKey(power));
  assert.equal(v.staticWakeStatus.value,null,'the old scope cannot supply current coverage');
  power={...power,scopeReadbackPending:false,suspendSerial:3};
  reply={...base,enabled:true,phase:'applied',lastScanEpoch:epoch,devices:2};
  v.reconcileStaticWakeReadScope(v.staticWakeReadbackKey(power));await new Promise(setImmediate);
  assert.equal(v.staticWakeError.value,epoch===101?'':oldError);
  assert.equal(v.staticWakeSummary.value,'已屏蔽 2 项');
  assert.equal(v.staticWakeDiagnostic.value,epoch===101?'':oldError);
  assert.deepEqual(calls.map(x=>x.command),['sleep.staticWake.get','sleep.staticWake.get']);
 });
 await check('A completed restore failure with debt retires only on a current clean journal',async()=>{
  power=readyPower();const v=view();calls.length=0;
  v.staticWakePendingRequest.value={requestId:id,action,scope:api.captureStaticWakeActionAdmission(power)};
  reply={...base,lastScanEpoch:100,phase:'restore-pending',restorePending:1,failed:1,
   lastError:'restore-read: device-label-not-found',operation:done};
  await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakePendingRequest.value,null);
  const warning=v.staticWakeError.value;
  assert.match(warning,/找不到原名称/);
  for(const partial of [{lastScanEpoch:99},{failed:1},{lastError:'read-error'},{phase:'partial'},{restorePending:1}]){
   reply={...base,lastScanEpoch:100,...partial};
   await v.refreshStaticWakeStatus();
   assert.equal(v.staticWakeError.value,warning);
  }
  reply={...base,lastScanEpoch:100};
  await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakeError.value,'');
  assert.equal(v.staticWakeNeedsRestore.value,false);
  assert.deepEqual(calls.map(x=>x.command),Array(7).fill('sleep.staticWake.get'));
 });
 await check('A failed restore from a newer publication keeps its own scan epoch as a floor',async()=>{
  power=readyPower();const v=view();calls.length=0;
  reply={...base,lastScanEpoch:100};await v.refreshStaticWakeStatus();
  v.setStaticWakeActionError('恢复未完成',{...base,lastScanEpoch:101,phase:'restore-pending',restorePending:1,failed:1});
  await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakeError.value,'恢复未完成');
  reply={...base,lastScanEpoch:101};await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakeError.value,'');
  assert.deepEqual(calls.map(x=>x.command),Array(3).fill('sleep.staticWake.get'));
 });
 await check('An idle read without known debt cannot acknowledge an uncertain restore',async()=>{
  power=readyPower();const v=view();calls.length=0;
  reply={...base,lastScanEpoch:100};await v.refreshStaticWakeStatus();
  v.setStaticWakeActionError('恢复结果未确认，请查看普通日志');
  await v.refreshStaticWakeStatus();
  assert.match(v.staticWakeDiagnostic.value,/恢复结果未确认/);
  assert.deepEqual(calls.map(x=>x.command),['sleep.staticWake.get','sleep.staticWake.get']);
 });
 await check('A later partial scan cannot clear a previously unconfirmed recovery',async()=>{
  power=readyPower();const v=view();calls.length=0;
  reply={...base,lastScanEpoch:100};await v.refreshStaticWakeStatus();
  const oldError='上次恢复结果未确认，请查看普通日志';v.setStaticWakeActionError(oldError);
  power={...power,scopeReadbackPending:true};v.reconcileStaticWakeReadScope(v.staticWakeReadbackKey(power));
  power={...power,scopeReadbackPending:false,suspendSerial:3};
  reply={...base,lastScanEpoch:101,phase:'restore-pending',restorePending:1,lastError:'restore-read: device-instance-id-mismatch'};
  v.reconcileStaticWakeReadScope(v.staticWakeReadbackKey(power));await new Promise(setImmediate);
  assert.equal(v.staticWakeError.value,oldError);
  assert.match(v.staticWakeDiagnostic.value,/自动扫描受阻.*同名设备.*待恢复 1/);
  assert.equal(v.staticWakeNeedsRestore.value,true);
  assert.deepEqual(calls.map(x=>x.command),['sleep.staticWake.get','sleep.staticWake.get']);
 });
 for(const newFailure of [false,true])await check('A scan can finish in its own batch without clearing that batch\'s newer warning: '+newFailure,async()=>{
  power=readyPower();const v=view();calls.length=0;
  reply={...base,lastScanEpoch:100};await v.refreshStaticWakeStatus();
  await v.applyStaticWake('restore',null); // No write; record a warning in batch 100.
  const warning=v.staticWakeError.value;assert.notEqual(warning,'');
  reply={...base,lastScanEpoch:101,enabled:true,phase:'partial',failed:1,lastError:'scan-incomplete-or-interrupted'};
  await v.refreshStaticWakeStatus();assert.equal(v.staticWakeError.value,warning);
  if(newFailure)await v.applyStaticWake('restore',null); // A newer request gets its own batch-101 baseline.
  reply={...base,lastScanEpoch:101,enabled:true,phase:'applied',devices:2};
  await v.refreshStaticWakeStatus();assert.equal(v.staticWakeError.value,newFailure?warning:'');
  if(newFailure){reply={...reply,lastScanEpoch:102};await v.refreshStaticWakeStatus();assert.equal(v.staticWakeError.value,'');}
  assert.deepEqual(calls.map(x=>x.command),Array(newFailure?4:3).fill('sleep.staticWake.get'));
 });
 await check('A clean scan does not release an exact handoff still pending',async()=>{
  power=readyPower();const v=view();calls.length=0;
  reply={...base,lastScanEpoch:100};await v.refreshStaticWakeStatus();
  await v.applyStaticWake('restore',null);
  const warning=v.staticWakeError.value;
  const pending={requestId:id,action,scope:api.captureStaticWakeActionAdmission()};
  v.staticWakePendingRequest.value=pending;
  reply={...base,lastScanEpoch:101,enabled:true,phase:'applied',operation:running};
  await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakePendingRequest.value,pending);assert.equal(v.staticWakeError.value,warning);
  reply={...reply,operation:{...done,ok:true}};
  await v.refreshStaticWakeStatus();assert.equal(v.staticWakePendingRequest.value,null);assert.equal(v.staticWakeError.value,'');
  assert.deepEqual(calls.map(x=>[x.command,x.args?.requestId]),[['sleep.staticWake.get',undefined],['sleep.staticWake.get',id],['sleep.staticWake.get',id]]);
 });
 await check('A completion event queued during the final keyed read refreshes current coverage once',async()=>{
  power=readyPower();const v=view(),reads=[];
  v.staticWakePendingRequest.value={requestId:id,action,scope:api.captureStaticWakeActionAdmission()};
  let complete;
  try{
   statusReply=(requestId)=>{
    reads.push(requestId);
    if(requestId===id)return new Promise(resolve=>{complete=resolve;});
    return Promise.resolve({...base,lastScanEpoch:101,phase:'applied',enabled:true,devices:2});
   };
   const previous=v.refreshStaticWakeStatus();
   v.onStaticWakeUpdated();v.onStaticWakeUpdated();
   assert.deepEqual(reads,[id]);
   complete({...base,lastScanEpoch:100,operation:{...done,ok:true}});
   await previous;await new Promise(setImmediate);
   assert.equal(v.staticWakePendingRequest.value,null);
   assert.deepEqual(reads,[id,undefined]);
   assert.equal(v.staticWakeStatus.value.lastScanEpoch,101);
   assert.equal(v.staticWakeStatus.value.devices,2);
   assert.equal(v.staticWakeLoading.value,false);
  }finally{statusReply=undefined;}
 });
 await check('A failed keyed read preserves the original request and reports an unconfirmed result',async()=>{
  power=readyPower();const v=view(),reads=[];
  const pending={requestId:id,action,scope:api.captureStaticWakeActionAdmission()};
  v.staticWakePendingRequest.value=pending;
  try{
   statusReply=async (requestId)=>{reads.push(requestId);throw new Error('unavailable');};
   await v.refreshStaticWakeStatus();
   assert.equal(v.staticWakePendingRequest.value,pending);
   assert.equal(v.staticWakeDiagnostic.value,'上次恢复结果未确认，屏蔽状态读取失败');
   assert.match(fs.readFileSync(viewFile,'utf8'),/<div v-if="staticWakeStatusReadFailed\|\|staticWakePendingRequest"[^>]*>\s*<button[^>]+@click="retryStaticWakeStatus"[^>]*>重新读取屏蔽状态<\/button>/);
   let complete;
   statusReply=(requestId)=>{reads.push(requestId);return new Promise(resolve=>{complete=resolve;});};
   v.busy.value=true;
   await v.retryStaticWakeStatus();
   assert.deepEqual(reads,[id]);
   v.busy.value=false;
   power={...power,scopeReadbackPending:true};
   await v.retryStaticWakeStatus();
   assert.deepEqual(reads,[id]);
   power=readyPower();
   const retry=v.retryStaticWakeStatus();
   await v.retryStaticWakeStatus();
   assert.equal(v.staticWakePendingRequest.value,pending);
   assert.deepEqual(reads,[id,id]);
   complete({...base,operation:{...done,ok:true}});
   await retry;
   assert.equal(v.staticWakePendingRequest.value,null);
   await v.retryStaticWakeStatus();
   assert.deepEqual(reads,[id,id]);
   assert.equal(v.staticWakeStatusReadFailed.value,false);
  }finally{statusReply=undefined;}
 });
 await check('Unknown automatic scan preference can be read again without a write',async()=>{
  power=readyPower();calls.length=0;
  let reads=0,finish;
  const v=view(()=>assert.fail('read must not save'),()=>{
   if(++reads===1)throw new Error('unavailable');
   return new Promise(resolve=>{finish=resolve;});
  });
  await v.refreshStaticWakePreference();
  assert.equal(v.staticWakeAutoScanEnabled.value,null);
  assert.match(fs.readFileSync(viewFile,'utf8'),/<div v-if="staticWakeAutoScanEnabled === null && !staticWakePreferenceLoading"[^>]*>[\s\S]*?@click="retryStaticWakePreference"/);
  power={...power,scopeReadbackPending:true};
  await v.retryStaticWakePreference();
  assert.equal(reads,1);
  power=readyPower();
  const retry=v.retryStaticWakePreference();
  assert.equal(v.staticWakePreferenceLoading.value,true);
  assert.equal(v.retryStaticWakePreference(),undefined);
  assert.equal(reads,2);
  finish(false);await retry;
  assert.equal(v.staticWakeAutoScanEnabled.value,false);
  assert.equal(v.staticWakePreferenceLoading.value,false);
  assert.equal(v.retryStaticWakePreference(),undefined);
  assert.equal(calls.length,0);
 });
 await check('Read failure preserves explicit restore eligibility only with preference OFF or a known recovery hint',async()=>{
  power=readyPower();const v=view();reply=base;await v.refreshStaticWakeStatus();
  reply=null;await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakeNeedsRestore.value,false);
  v.staticWakeAutoScanEnabled.value=false;
  assert.equal(v.staticWakeNeedsRestore.value,true);
  reply=base;await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakeNeedsRestore.value,false);
 });
 await check('An older failed read cannot invalidate a newer successful status',async()=>{
  power=readyPower();const v=view();let rejectOld,oldSignal;
  try{
   statusReply=(_requestId,signal)=>new Promise((_,reject)=>{rejectOld=reject;oldSignal=signal;});
   const first=v.refreshStaticWakeStatus();
   power={...power,publicationRevision:power.publicationRevision+1};
   statusReply=async()=>({...base,enabled:true,phase:'applied',lastScanEpoch:1,devices:1});
   await v.refreshStaticWakeStatus();
   assert.equal(oldSignal.aborted,true);
   rejectOld(new Error('old failure'));await first;
   assert.equal(v.staticWakeDiagnostic.value,'');
   assert.equal(v.staticWakeStatusReadFailed.value,false);
  }finally{statusReply=undefined;}
 });
 await check('Idle status does not claim a scheduled scan or a successful restoration',async()=>{
  const v=view();
  for(const lastScanEpoch of [0,123]){
   v.staticWakeStatus.value={...base,lastScanEpoch};
   assert.equal(v.staticWakeDiagnostic.value,'自动扫描已开启 · 当前未屏蔽');
  }
 });
 await check('Outstanding restore hides stale coverage and reports activity only during its read',async()=>{
  power=readyPower();const v=view(),gate=Promise.withResolvers();calls.length=0;
  v.staticWakeStatus.value={...base,enabled:true,phase:'applied'};
  const pending={requestId:id,action:'restore',scope:api.captureStaticWakeActionAdmission()};
  v.staticWakePendingRequest.value=pending;
  assert.equal(v.staticWakeDiagnostic.value,'上次恢复结果尚未确认');
  let reads=0;
  try{
   statusReply=async requestId=>{assert.equal(requestId,id);++reads;await gate.promise;return {...base,operation:running};};
   const read=v.retryStaticWakeStatus();
   assert.equal(v.staticWakeDiagnostic.value,'正在确认上次恢复结果…');
   await v.retryStaticWakeStatus();
   gate.resolve();await read;
   assert.equal(v.staticWakeDiagnostic.value,'上次恢复结果尚未确认');
   assert.equal(v.staticWakePendingRequest.value,pending);
   assert.equal(reads,1);assert.equal(calls.length,0);
  }finally{gate.resolve();statusReply=undefined;}
 });
 await check('journal permission failures distinguish unreadable from rejected without reporting success',async()=>{
  const v=view();
  for(const phase of ['load','persist'])for(const target of ['directory','file'])for(const [reason,expected] of [
   ['security-read:5','无法读取恢复记录权限'],['security-rejected','恢复记录权限未通过校验'],
   ['owner-or-ACL-untrusted','恢复记录权限检查未完成'],
  ]){
   const status={...base,lastError:`journal-${phase}: journal-${target}-${reason}`};
   assert.equal(v.staticWakeJournalBlock(status.lastError),`操作受阻 · ${expected}`);
   for(const action of ['scan','restore'])assert.equal(v.staticWakeFailure(action,status),`操作受阻 · ${expected}`);
  }
  assert.equal(v.staticWakeJournalBlock(''), '');
  assert.equal(v.staticWakeJournalBlock('journal-load: unrelated'), '');
 });
 await check('Pending restore reports unmatched device identity without claiming the device is gone',async()=>{
  const v=view();
  const before=calls.length;
  const status={...base,restorePending:1,failed:1,lastError:'restore-read: device-name-or-instance-identity-changed'};
  assert.equal(v.staticWakeFailure('restore',status),'恢复受阻：无法确认原设备身份 · 待恢复 1');
  assert.equal(v.staticWakeFailure('scan',status),'恢复受阻：无法确认原设备身份 · 待恢复 1');
  assert.equal(v.staticWakeRestoreDeviceBlock({...status,restorePending:0}),'');
  assert.equal(calls.length,before);
 });
 for(const [label,patch,enabled] of [
  ['new publication before OFF',{publicationRevision:18},false],
  ['new generation before ON',{generation:42,publicationRevision:18},true],
 ])await check('Stale automatic scan toggle waits for current preference: '+label,async()=>{
  power=readyPower();calls.length=0;let saves=0,accepted=0,reads=0;
  const read=Promise.withResolvers();
  const v=view(async(value)=>{assert.equal(value,enabled);saves++;},()=>{reads++;return read.promise;});
  v.staticWakeAutoScanEnabled.value=!enabled;
  power={...power,...patch}; // Shared snapshot changes before the page subscriber refreshes.
  await v.onStaticWakeAutoScan(enabled,()=>accepted++);
  assert.equal(saves,0);assert.equal(accepted,0);assert.deepEqual(calls,[]);
  assert.equal(reads,1);assert.equal(v.staticWakePreferenceLoading.value,true);
  read.resolve(!enabled);
  await new Promise(setImmediate);
  reply={ok:true,status:{...base,operation:{...done,ok:true}}};
  await v.onStaticWakeAutoScan(enabled,()=>accepted++);
  assert.equal(saves,1);assert.equal(accepted,1);assert.equal(v.staticWakeAutoScanEnabled.value,enabled);
  assert.deepEqual(calls.map(call=>call.command),enabled?[]:[command]);
 });
 for(const [label,patch] of [['same-generation publication',{publicationRevision:18}],['new generation',{generation:42,publicationRevision:18}]]){
  await check('Old manual restore control requires a current status read: '+label,async()=>{
   power=readyPower();calls.length=0;
   const v=view();
   const restorePending={...base,phase:'restore-pending',restorePending:1};
   reply=restorePending;
   await v.refreshStaticWakeStatus();
   assert.equal(v.staticWakeNeedsRestore.value,true);
   power={...power,...patch};
   // The view still has a valid-looking restore button from the old publication.
   // A write here would be a fresh restore request based on that old status.
   const event={currentTarget:null};
   reply={...restorePending,ok:true,status:{...base,operation:{...done,ok:true}}};
   await v.onStaticWakeRestore(event);
   assert.deepEqual(calls.map(call=>call.command),['sleep.staticWake.get','sleep.staticWake.get']);
   await new Promise(setImmediate);
   assert.equal(v.staticWakeLoading.value,false);
   assert.equal(v.staticWakeNeedsRestore.value,true);
   await v.onStaticWakeRestore(event);
   assert.deepEqual(calls.map(call=>call.command),['sleep.staticWake.get','sleep.staticWake.get',command]);
  });
 }
 for(const hasDebt of [true,false])await check('Failed status read cannot authorize a restore; current debt='+hasDebt,async()=>{
  power=readyPower();calls.length=0;
  const v=view();
  v.staticWakeAutoScanEnabled.value=false;
  reply={...base,phase:'restore-pending',restorePending:1};
  await v.refreshStaticWakeStatus();
  power={...power,publicationRevision:18};
  reply=null;
  await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakeStatusReadFailed.value,true);
  assert.equal(v.staticWakeNeedsRestore.value,true);
  const event={currentTarget:null};
  reply={...(hasDebt?{...base,phase:'restore-pending',restorePending:1}:base),ok:true,status:{...base,operation:{...done,ok:true}}};
  await v.onStaticWakeRestore(event);
  assert.deepEqual(calls.map(call=>call.command),Array(3).fill('sleep.staticWake.get'));
  await new Promise(setImmediate);
  assert.equal(v.staticWakeStatusReadFailed.value,false);
  assert.equal(v.staticWakeNeedsRestore.value,hasDebt);
  await v.onStaticWakeRestore(event);
  assert.deepEqual(calls.map(call=>call.command),[...Array(3).fill('sleep.staticWake.get'),...(hasDebt?[command]:[])]);
 });
 await check('Current OFF confirms preference and submits a single admitted restore',async()=>{
  power=readyPower();calls.length=0;let accepted=0,saves=0;
  const v=view(async (enabled,options)=>{
   assert.equal(enabled,false);assert.equal(options?.requireReadyPublication,true);saves++;
  });
  reply={ok:true,status:{...base,operation:{...done,ok:true}}};
  await v.onStaticWakeAutoScan(false,()=>accepted++);
  assert.equal(saves,1);assert.equal(accepted,1);assert.equal(v.staticWakeAutoScanEnabled.value,false);
  assert.equal(v.msg.value,'');assert.equal(v.busy.value,false);assert.equal(v.staticWakePendingRequest.value,null);
  assert.equal(calls.length,1);assert.equal(calls[0].command,command);assert.deepEqual({...calls[0].args},
   {requestId:id,expectedPowerGeneration:41,expectedPowerSuspendSerial:2,expectedPowerNotificationSequence:8});
 });
 await check('Explicit restore keeps its receipt across publication and reads fresh coverage',async()=>{
  power=readyPower();calls.length=0;let accepted=0,finishRead;
  const v=view();reply={ok:true,status:{...base,operation:{...done,ok:true}}};
  const pending=v.applyStaticWake('restore',v.captureStaticWakeGesture(),()=>accepted++);
  assert.equal(v.staticWakePendingRequest.value.requestId,id);
  assert.equal(calls.length,1);assert.equal(calls[0].args.requestId,id);
  try {
   statusReply=requestId=>{assert.equal(requestId,undefined);return new Promise(resolve=>{finishRead=resolve;});};
   power={...power,publicationRevision:18};await pending;
   assert.equal(accepted,1);assert.equal(v.staticWakePendingRequest.value,null);
   assert.deepEqual(calls.map(call=>call.command),[command]);
   assert.equal(v.staticWakeStatus.value,null);
   assert.equal(v.staticWakeLoading.value,true);
   assert.equal(typeof finishRead,'function');
   finishRead({...base,phase:'restore-pending',restorePending:1});
   await new Promise(setImmediate);
   assert.equal(v.staticWakeStatus.value.restorePending,1);
   assert.equal(v.staticWakeLoading.value,false);
  } finally {statusReply=undefined;}
 });
 for(const [name,patch,enabled,persisted] of [
  ['new suspend serial',{suspendSerial:3},false,false],
  ['renewed local admission in the same Native scope',{admissionRevision:1},false,false],
  ['unconfirmed scope',{scopeReadbackPending:true},false,false],
  ['metadata-only publication',{publicationRevision:18},false,false],
  ['metadata-only publication with newer persisted value',{publicationRevision:18},false,true],
  ['metadata-only publication after ON',{publicationRevision:18},true,true],
 ])await check('Publication changes after successful save settles, before page delivery: '+name,async()=>{
  power=readyPower();calls.length=0;let acknowledge,accepted=0,reads=0,saves=0;
  const v=view((value,options)=>{
   assert.equal(value,enabled);assert.equal(options?.requireReadyPublication,true);saves++;
   return new Promise(resolve=>{acknowledge=resolve;});
  },async()=>{reads++;return persisted;});
  v.staticWakeAutoScanEnabled.value=!enabled;
  const pending=v.onStaticWakeAutoScan(enabled,()=>accepted++);
  assert.equal(typeof acknowledge,'function');assert.equal(calls.length,0);
  assert.deepEqual(power,readyPower());acknowledge(); // Valid bridge acknowledgement in the original publication.
  power={...power,...patch}; // Publication changes before the already queued page continuation.
  reply={...base};await pending;
  assert.equal(saves,1);assert.equal(accepted,0);assert.equal(reads,patch.scopeReadbackPending?0:1);
  const expectStatusRead=!enabled&&!persisted&&!patch.scopeReadbackPending;
  assert.deepEqual(calls.map(call=>[call.command,call.args?.requestId]),expectStatusRead?[['sleep.staticWake.get',undefined]]:[]);
  assert.equal(v.staticWakeAutoScanEnabled.value,patch.scopeReadbackPending?null:persisted);
  if(expectStatusRead)assert.match(v.msg.value,/如有待恢复项，请手动恢复/);
  if(patch.scopeReadbackPending)assert.match(v.msg.value,/保存结果未确认/);
  assert.equal(v.busy.value,false);assert.equal(v.staticWakePendingRequest.value,null);
 });
 await check('OFF recovery drops a preference read superseded before completion',async()=>{
  power=readyPower();calls.length=0;
  const entered=Promise.withResolvers(),finish=Promise.withResolvers();let accepted=0,saves=0;
  const v=view(async()=>{++saves;throw Error('save acknowledgement lost');},()=>{
   entered.resolve();return finish.promise;
  });
  const pending=v.onStaticWakeAutoScan(false,()=>accepted++);
  await entered.promise;
  power={...power,publicationRevision:18};
  finish.resolve(false);await pending;
  assert.equal(v.staticWakeAutoScanEnabled.value,null);
  assert.match(v.msg.value,/保存结果未确认/);
  assert.equal(v.staticWakePreferenceLoading.value,false);
  assert.equal(v.busy.value,false);
  assert.equal(saves,1);assert.equal(accepted,0);assert.deepEqual(calls,[]);
 });
 await check('Lost OFF acknowledgement cannot settle the switch while power scope is pending',async()=>{
  power=readyPower();calls.length=0;
  let saves=0,reads=0;
  const v=view(async()=>{
   ++saves;power={...power,scopeReadbackPending:true};throw Error('save acknowledgement lost');
  },async()=>{++reads;return false;});
  await v.onStaticWakeAutoScan(false,()=>assert.fail('unconfirmed action'));
  assert.equal(v.staticWakeAutoScanEnabled.value,null);
  assert.equal(v.staticWakePreferenceLoading.value,false);
  assert.equal(v.busy.value,false);
  assert.equal(reads,0);assert.deepEqual(calls,[]);
  power=readyPower();
  await v.retryStaticWakePreference();
  assert.equal(v.staticWakeAutoScanEnabled.value,false);
  assert.equal(saves,1);assert.equal(reads,1);assert.deepEqual(calls,[]);
 });
 for(const status of ['applied','idle']) await check('Retired OFF reads back current restore eligibility without submitting a restore: '+status,async()=>{
  power=readyPower();calls.length=0;let submits=0,reads=0,accepted=0;
  const v=view(async (enabled,options)=>{
   assert.equal(enabled,false);assert.equal(options?.requireReadyPublication,true);submits++;
   power={...power,suspendSerial:3,publicationRevision:18};
   throw Error('电源状态已变化，睡眠设置保存结果未确认');
  },async()=>{reads++;return false;});
  v.staticWakeStatus.value={...base,enabled:status!=='applied',phase:status==='applied'?'idle':'applied'};
  reply={...base,enabled:status==='applied',phase:status,devices:status==='applied'?1:0};
  await v.onStaticWakeAutoScan(false,()=>accepted++);
  await new Promise(setImmediate);
  assert.equal(submits,1);assert.equal(reads,1);assert.equal(accepted,0);
  assert.deepEqual(calls.map(call=>[call.command,call.args?.requestId]),[['sleep.staticWake.get',undefined]]);
  assert.equal(v.staticWakeStatusReadFailed.value,false);assert.equal(v.staticWakeStatus.value.phase,status);
  assert.equal(v.staticWakeAutoScanEnabled.value,false);assert.equal(v.staticWakeNeedsRestore.value,status==='applied');
  assert.match(v.msg.value,/如有待恢复项，请手动恢复/);assert.equal(v.busy.value,false);
 });
 await check('unknown receipt retires only under a confirmed newer scope; running survives serial change',async()=>{
  power=readyPower();const scope=api.captureStaticWakeActionAdmission();const v=view();
  const pending={requestId:id,action,scope};v.staticWakePendingRequest.value=pending;
  reply={...base,operation:unknown};power={...power,publicationRevision:18};await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakePendingRequest.value,pending);
  power={...power,suspendSerial:3};reply={...base,operation:running};await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakePendingRequest.value,pending);
  reply={...base,operation:unknown};await v.refreshStaticWakeStatus();
  assert.equal(v.staticWakePendingRequest.value,null);assert.match(v.staticWakeError.value,/结果未确认/);
 });
 await check('An unkeyed status read cannot publish across a new Ready scope',async()=>{
  power=readyPower();const v=view();let finish;
  try{
   statusReply=()=>new Promise(resolve=>{finish=resolve;});
   const stale=v.refreshStaticWakeStatus();
   assert.equal(typeof finish,'function');
   power={...power,suspendSerial:3};
   finish({...base,enabled:true,phase:'applied'});await stale;
   assert.equal(v.staticWakeStatus.value,null);
   assert.equal(v.staticWakeLoading.value,false);
  }finally{statusReply=undefined;}
 });
 await check('Static wake view reads once on the next Ready and never replays a write',async()=>{
  power=readyPower();const v=view();calls.length=0;reply={...base,enabled:true,phase:'applied'};
  await v.refreshStaticWakeStatus();assert.equal(v.staticWakeStatus.value.enabled,true);
  power={...power,scopeReadbackPending:true};
  v.reconcileStaticWakeReadScope(v.staticWakeReadbackKey(power));
  assert.equal(v.staticWakeStatus.value,null);assert.equal(calls.length,1);
  power={...power,scopeReadbackPending:false,suspendSerial:3};reply={...base,restorePending:1};
  const next=v.staticWakeReadbackKey(power);
  v.reconcileStaticWakeReadScope(next,power.publicationRevision);v.reconcileStaticWakeReadScope(next,power.publicationRevision);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(v.staticWakeStatus.value.restorePending,1);
  assert.deepEqual(calls.map(call=>call.command),['sleep.staticWake.get','sleep.staticWake.get']);
 });
 for (const patch of [{suspendSerial:3,publicationRevision:18},{publicationRevision:18}])
  await check('A status event renews an in-flight manual receipt read on '+JSON.stringify(patch),async()=>{
   power=readyPower();const v=view(),reads=[];
   v.staticWakePendingRequest.value={requestId:id,action,scope:api.captureStaticWakeActionAdmission()};
   try{
    statusReply=(requestId,signal)=>new Promise(resolve=>reads.push({requestId,signal,resolve}));
    const previous=v.refreshStaticWakeStatus();
    await v.refreshStaticWakeStatus();
    assert.equal(reads.length,1,'same-publication notifications share the original read');
    power={...power,...patch};
    const successor=v.refreshStaticWakeStatus();
    assert.deepEqual(reads.map(read=>read.requestId),[id,id]);
    assert.equal(reads[0].signal.aborted,true);
    reads[1].resolve({...base,operation:{...done,ok:true}});
    await successor;
    reads[0].resolve({...base,operation:done,restorePending:1});
    await previous;
    assert.equal(v.staticWakePendingRequest.value,null);
    assert.equal(v.staticWakeStatus.value.restorePending,0);
   }finally{statusReply=undefined;}
  });
 await check('A new Ready scope reads the original manual request without replaying it',async()=>{
  power=readyPower();const v=view(),scope=api.captureStaticWakeActionAdmission(),reads=[];
  v.staticWakePendingRequest.value={requestId:id,action,scope};
  try{
   statusReply=(requestId,signal)=>new Promise(resolve=>reads.push({requestId,signal,resolve}));
   const previous=v.refreshStaticWakeStatus();
   power={...power,scopeReadbackPending:true};v.reconcileStaticWakeReadScope(v.staticWakeReadbackKey(power));
   power={...power,scopeReadbackPending:false,suspendSerial:3};v.reconcileStaticWakeReadScope(v.staticWakeReadbackKey(power));
   assert.deepEqual(reads.map(read=>read.requestId),[id,id]);
   assert.equal(reads[0].signal.aborted,true);
   reads[1].resolve({...base,operation:{...done,ok:true}});
   await new Promise(resolve=>setImmediate(resolve));
   assert.equal(v.staticWakePendingRequest.value,null);
   reads[0].resolve({...base,operation:done,restorePending:1});await previous;
   assert.equal(v.staticWakeStatus.value.restorePending,0);
   assert.equal(v.staticWakeError.value,'');
  }finally{statusReply=undefined;}
 });
 const failed=cases.filter(c=>!c.pass).length;
 return {pass:failed===0,passed:cases.length-failed,failed,cases};
}
