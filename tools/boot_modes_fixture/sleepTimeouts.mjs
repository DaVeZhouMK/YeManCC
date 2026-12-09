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
function evaluate(text,globals){const module={exports:{}};vm.runInNewContext(transformSync(text,{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,console,...globals},{timeout:1000});return module.exports;}
const publicPowerBodies=['captureStaticWakeAdmission','captureSleepPowerWrite','requireSleepPowerAdmission','runSleepPowerCommand'];
const powerBodies=source=>source.includes('function currentSleepPowerAdmission(')?[...publicPowerBodies,'currentSleepPowerAdmission']:publicPowerBodies;
const powerSourceFile='src/bridge/powerLifecycleState.ts';
const readyPower=()=>({phase:'ready',known:true,hardwareWritesAllowed:true,generation:41,observedNotificationSequence:8,suspendSerial:2,publicationRevision:17,admissionRevision:0,notificationPending:false});
const powerHelpers=evaluate(select(fs.readFileSync(powerSourceFile,'utf8'),['isSharedPowerLifecycleAdmitted','sharedPowerWriteScope','sharedPowerOperationKey']),{});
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
 const invoke=async command=>{assert.equal(command,'power.activeScheme');state.calls.push({kind:'active'});state.onBoundary?.('scheme-read');return state.activeUnknown?'':state.active;};
 const selected=[...names];for(const name of ['readSchemeStep','rememberSleepTimeoutPreference','rememberSleepPreference'])if(source.includes('function '+name+'('))selected.push(name);
 if(source.includes('function readSchemeStep<'))selected.push('readSchemeStep');
 if(source.includes('function assertPowerWriteOwner('))selected.push('assertPowerWriteOwner');
 if(source.includes('function captureSleepPowerWrite('))selected.push(...powerBodies(source));
 if(source.includes('未提交电源超时设置'))selected.push('captureTaskBatchPower','taskShellAdmission');
 if(source.includes('const policy = await readPowerPolicyIndex(spec.setting, ac)'))selected.push('readPowerPolicyIndex');
 if(source.includes('function readSleepTimeoutPolicyConflict('))selected.push('readSleepTimeoutPolicyConflict');
 if(source.includes('function readSchemeStep<')&&!selected.includes('readSchemeStep'))selected.push('readSchemeStep');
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
 const busy={value:false},timeoutLoading={value:false},timeoutApplyUnconfirmed={value:false},msg={value:''},sleepTimeouts={acScreen:60,dcScreen:60,acSleep:60,dcSleep:60,acHibernate:60,dcHibernate:60};
 const wanted=['refreshSleepTimeouts','reconcileSleepTimeouts','observeSleepTimeoutScope','staticWakeReadbackKey','onSleepTimeout','timeoutOptions','bindFixtureReadback','sleepPowerReceiptOwner','retrySleepTimeoutActivation'];if(script.includes('function showSleepPreferenceResult('))wanted.push('showSleepPreferenceResult');
 const ports={setSleepTimeout:f.api.setSleepTimeout,readSleepTimeouts:f.api.readSleepTimeouts,getActiveScheme:async()=>f.state.active,reactivateCurrentScheme:async()=>{throw Error('Unexpected activation');}};
 const bind='\nfunction bindFixtureReadback(){observeSleepTimeoutScope(staticWakeReadbackKey(getSharedPowerLifecycle())); void reconcileSleepTimeouts();}';
 const functions=evaluate(select(script+bind,wanted),{busy,timeoutLoading,timeoutApplyUnconfirmed,msg,sleepTimeouts,sleepPreferenceWarnings:{},isYemanScheme:{value:true},hibernateOn:{value:true},timeoutWriting:false,timeoutReadRevision:0,timeoutReadbackPending:{value:false},timeoutReadbackInFlight:false,readSleepTimeouts:(...args)=>ports.readSleepTimeouts(...args),setSleepTimeout:(...args)=>ports.setSleepTimeout(...args),staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,getSharedPowerLifecycle:()=>f.state.power,
  PW:f.api.PW,captureSleepPowerWrite:f.api.captureSleepPowerWrite,getActiveScheme:()=>ports.getActiveScheme(),invalidatePowerButtonReadback:()=>{},reconcilePowerButtons:async()=>{},
  powerButtonReadbackPending:{value:false},reactivateCurrentScheme:(...args)=>ports.reactivateCurrentScheme(...args),
  readSleepTimeoutPolicyConflict:f.api.readSleepTimeoutPolicyConflict,
  timeoutReadPowerKey:{value:evaluate(select(script,['staticWakeReadbackKey']),powerHelpers).staticWakeReadbackKey(f.state.power)},sleepTimeoutMenus:{value:[]},...powerHelpers});
 return {functions,busy,timeoutLoading,timeoutApplyUnconfirmed,msg,sleepTimeouts,ports};
}
export {fixture as createSleepTimeoutOwnerFixture,ui as createSleepTimeoutUiFixture};
export function createSleepPowerOwnerFixture(source,preferences={}){
 const state={calls:[],buttons:{ac:0,dc:0},size:40,enabled:true,enabledKnown:true,battery:true,shellExit:0,failVerb:'',buttonMismatch:false,sizeMismatch:false,hibernateMismatch:false,afterWrite:null};
 const invoke=async command=>{assert.equal(command,'power.activeScheme');state.onBoundary?.('scheme-read');return state.active??api.PW.YEMAN;};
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
 for(const name of ['rememberSleepTimeoutPreference','rememberSleepPreference'])if(source.includes('function '+name+'('))wanted.push(name);
 wanted.push('reactivateCurrentScheme');if(source.includes('function assertPowerWriteOwner('))wanted.push('assertPowerWriteOwner');
 for(const name of ['assertSleepPowerWritePublication','assertHibernateWritePublication'])
  if(source.includes('function '+name+'('))wanted.push(name);
 if(source.includes('function assertPowerButtonPolicy('))wanted.push('assertPowerButtonPolicy','readPowerPolicyIndex');
 if(source.includes('if (options.requireActiveYemanPlan === true)')){
  wanted.push('getActiveScheme');
  if(source.includes('function readSchemeStep<'))wanted.push('readSchemeStep');
 }
 if(source.includes('function captureSleepPowerWrite('))wanted.push(...powerBodies(source));
 const api=evaluate(select(source,wanted),{registry,shell,invoke,hasBatteryDevice:async()=>{state.onBoundary?.('battery-read');return state.battery;},systemHibernate:{get:async()=>{state.calls.push({kind:'hibernate-read'});state.onBoundary?.('hibernate-read');const observed={enabled:state.enabled,enabledKnown:state.enabledKnown,supported:true,supportedKnown:true,fullS4Available:state.enabled,source:'registry'};return state.hibernateState?state.hibernateState(observed):observed;}},updateSettings:async()=>{throw Error('Unexpected preference write without repository');},...publicPowerGlobals(state),...ownershipGlobals(),...preferences});
 return {api,state};
}
export async function runHibernateSizeBridge(){
 const source=fs.readFileSync(yemanFile,'utf8'),cases=[];
 const test=async(name,run)=>{await run(createSleepPowerOwnerFixture(source));cases.push(name);};
 const trace=f=>f.state.calls.map(c=>c.kind==='shell'?c.args.join(' '):c.kind);
 const retire=f=>{f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
 await test('full before and after',async f=>{
  const receipt=await f.api.setHibernateSize(60);
  assert.equal(receipt.saved,true);assert.equal(receipt.applied,true);assert.equal(f.state.size,60);
  assert.deepEqual(trace(f),['hibernate-read','/hibernate /size 60','hibernate-read','read']);
 });
 for(const full of [false,null,undefined])await test(`initial full state ${full} rejected`,async f=>{
  f.state.hibernateState=observed=>({...observed,fullS4Available:full});
  await assert.rejects(f.api.setHibernateSize(60),/完整 S4/);
  assert.deepEqual(trace(f),['hibernate-read']);assert.equal(f.state.size,40);
 });
 await test('post-write incomplete S4 rejects receipt',async f=>{
  f.state.afterWrite=()=>{f.state.hibernateState=observed=>({...observed,fullS4Available:false});};
  await assert.rejects(f.api.setHibernateSize(60),/回读不一致/);
  assert.deepEqual(trace(f),['hibernate-read','/hibernate /size 60','hibernate-read']);assert.equal(f.state.size,60);
 });
 await test('expired draft rejects before querying Windows',async f=>{
  const draft=f.api.captureSleepPowerWrite({},true);retire(f);
  await assert.rejects(f.api.setHibernateSize(60,draft),/电源状态/);
  assert.deepEqual(trace(f),[]);assert.equal(f.state.size,40);
 });
 await test('scope retires during post-write size read',async f=>{
  f.state.onBoundary=stage=>{if(stage==='registry-read')retire(f);};
  await assert.rejects(f.api.setHibernateSize(60),/电源状态/);
  assert.deepEqual(trace(f),['hibernate-read','/hibernate /size 60','hibernate-read','read']);assert.equal(f.state.size,60);
 });
 const view=fs.readFileSync(viewFile,'utf8'),script=view.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const uiCases=[];
 for(const mode of ['retired-write','lost-write-ack']){
  const f=createSleepPowerOwnerFixture(source),ref=value=>({value}),size=ref(40),pending=ref(false),draft=ref(null);
  let writes=0,read=async()=>null,finish;
  const functions=evaluate(select(script+'\nfunction seedFixtureEdit(value){hibSizeDraft.value=value;hibSizeEdit={powerKey:staticWakeReadbackKey(getSharedPowerLifecycle()),submitted:{}};}',
   ['seedFixtureEdit','staticWakeReadbackKey','cancelHibernateSizeDraft','onHibSize','reconcileHibernateSize','rememberHibernateSize']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   hibSize:size,hibSizePowerKey:undefined,hibStateWriting:false,hibSizeReadbackPending:pending,hibSizeReadbackInFlight:ref(false),hibSizeDraft:draft,hibSizePending:ref(null),hibSizeEdit:undefined,hibSizeRevision:0,
   canUseHibernate:ref(true),busy:ref(false),confirmOff:ref(false),msg:ref(''),refreshHibernateState:async()=>true,readHibernateSize:()=>read(),
   setHibernateSize:()=>{writes++;return mode==='retired-write'?new Promise(resolve=>{finish=resolve;}):Promise.reject(Error('result lost'));},
  });
  functions.seedFixtureEdit(60);const first=functions.onHibSize(60);await new Promise(setImmediate);
  if(mode==='retired-write'){retire(f);finish({saved:true});}
  await first;await new Promise(setImmediate);assert.equal(writes,1);
  assert.equal(pending.value,true,'null read does not settle size');assert.equal(size.value,null);
  functions.seedFixtureEdit(65);await functions.onHibSize(65);assert.equal(writes,1);
  read=async()=>{throw Error('read failed');};await functions.reconcileHibernateSize();assert.equal(pending.value,true);
  read=async()=>60;await functions.reconcileHibernateSize();assert.equal(pending.value,false);assert.equal(size.value,60);
  uiCases.push(mode);
 }
 assert.match(view,/@click="reconcileHibernateSize"/);
 {
  const f=createSleepPowerOwnerFixture(source),ref=value=>({value}),available=ref(null),enabled=ref(null),supported=ref(null),size=ref(40),msg=ref('');
  f.state.afterWrite=()=>{f.state.hibernateState=state=>({...state,fullS4Available:false});};
  const functions=evaluate(select(script+'\nfunction seedFixtureEdit(value){hibSizeDraft.value=value;hibSizeEdit={powerKey:staticWakeReadbackKey(getSharedPowerLifecycle()),submitted:{}};}',
   ['seedFixtureEdit','staticWakeReadbackKey','cancelHibernateSizeDraft','onHibSize','refreshHibernateState','rememberHibernateSize']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   hibSize:size,hibSizePowerKey:undefined,hibSizeReadbackPending:ref(false),hibSizeDraft:ref(null),hibSizePending:ref(null),hibSizeEdit:undefined,hibSizeRevision:0,
   hibernateOn:enabled,hibernateSupported:supported,fullS4Available:available,hibLoading:ref(false),hibStateRevision:0,sleepCapabilities:ref(null),
   canUseHibernate:{get value(){return available.value===true&&enabled.value===true&&supported.value===true;}},busy:ref(false),confirmOff:ref(false),msg,
   readHibernateState:f.api.readHibernateState,readHibernateSize:f.api.readHibernateSize,setHibernateSize:f.api.setHibernateSize,
  });
  await functions.refreshHibernateState();assert.equal(available.value,true);
  functions.seedFixtureEdit(60);await functions.onHibSize(60);
  assert.equal(available.value,false,'failed size write must not leave old full S4 status visible');
  assert.equal(enabled.value,true,'feature switch and full file are separate');
  assert.equal(size.value,60);assert.match(msg.value,/回读不一致/);
  assert.equal(trace(f).filter(call=>call==='/hibernate /size 60').length,1);
  uiCases.push('full-s4-lost-after-size-write');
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
   acBtnIdx:{value:null},dcBtnIdx:{value:null},
   powerButtonApplyUnconfirmed:status,powerButtonActivationPending:{value:false},PW:{YEMAN:'fixture-plan'},window:{setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(timer){timers.delete(timer);}},
   reactivateCurrentScheme:(_,scheme)=>{assert.equal(scheme,'fixture-plan');calls++;return new Promise((resolve,reject)=>{finish=resolve;fail=reject;});},
   invalidatePowerButtonReadback:()=>{invalidations++;},reconcilePowerButtons:async()=>{reads++;},
  });
  const run=()=>{const [timer,fn]=timers.entries().next().value;timers.delete(timer);fn();};
  const revoke=()=>{power={...power,admissionRevision:1};};
  const schedule=()=>functions.schedulePwrActivate({},functions.staticWakeReadbackKey(power));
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
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(status.value,mode!=='success',mode+' activation status');
  assert.equal(invalidations,mode==='failure'?1:0);assert.equal(reads,invalidations);
  if(mode==='superseded'){
   run();finish();await Promise.resolve();await Promise.resolve();
   assert.equal(status.value,false,'only the newest activation may clear the warning');
  }
  cases.push(mode);
 }
 for(const observed of [3,2,null]){
  const ref=value=>({value}),power=readyPower(),status=ref(false),msg=ref(''),slot=ref(2);
  let explicitWrites=0,automaticRefresh=0,feedback=0;
  const {onPwrBtn}=evaluate(select(script,['powerButtonOptions','staticWakeReadbackKey','markPowerButtonApplyUnconfirmed','onPwrBtn']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>power,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   staticWakeViewActive:true,acBtnIdx:slot,dcBtnIdx:ref(2),busy:ref(false),powerButtonReadbackPending:ref(false),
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
   getPowerBtnIdx:async()=>0,assertPowerButtonPolicy:async()=>{},
   window:{setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(timer){timers.delete(timer);}},
   reactivateCurrentScheme:(...args)=>{const flight=api.reactivateCurrentScheme(...args);flights.push(flight);return flight;},
  });
  const schedule=()=>functions.schedulePwrActivate({},functions.staticWakeReadbackKey(state.power));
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
  if(mode==='superseded-during-query'){run();await flights[1];assert.equal(writes(),1);assert.equal(status.value,false);}
  bridgeCases.push(mode);
 }
 // Explicit retry refreshes the active scheme, not the saved button index, and does not duplicate an in-flight retry.
 {
  const {api,state}=fixture(bridgeSource),status={value:true},pending={value:false},timers=[];let flight;
  const functions=evaluate(select(script,['staticWakeReadbackKey','sleepPowerReceiptOwner','markPowerButtonApplyUnconfirmed','schedulePwrActivate','retryPowerButtonActivation']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>state.power,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   staticWakeViewActive:true,busy:{value:false},powerButtonReadbackPending:{value:false},isYemanScheme:{value:true},PW:api.PW,
   pwrActivateRevision:0,pwrActivateTimer:null,powerButtonApplyUnconfirmed:status,powerButtonActivationPending:pending,
   acBtnIdx:{value:null},dcBtnIdx:{value:null},
   captureSleepPowerWrite:api.captureSleepPowerWrite,
   getPowerBtnIdx:async()=>0,assertPowerButtonPolicy:async()=>{},
   reactivateCurrentScheme:(...args)=>flight=api.reactivateCurrentScheme(...args),
   window:{setTimeout(fn,delay){assert.equal(delay,0);timers.push(fn);return timers.length;},clearTimeout(){assert.fail('unexpected retry replacement');}},
  });
  functions.retryPowerButtonActivation();functions.retryPowerButtonActivation();assert.equal(timers.length,1);
  timers.shift()();await flight;await Promise.resolve();
  assert.deepEqual(state.calls.filter(c=>c.kind==='shell').map(c=>c.args),[['/setactive','SCHEME_CURRENT']]);
  assert.equal(status.value,false);assert.equal(pending.value,false);
  functions.retryPowerButtonActivation();assert.equal(timers.length,0);
  assert.match(template,/@click="retryPowerButtonActivation"/);
  bridgeCases.push('explicit refresh only, one dispatch');
 }
 for(const mode of ['success','policy-before','policy-after','index-before','explicit-policy','missing-cache','missing-before','missing-after','changed-after-missing-cache']){
  const {api,state}=createSleepPowerOwnerFixture(bridgeSource),status={value:true},pending={value:false},msg={value:''},timers=[];
  let flight;
  state.buttons={ac:4,dc:1};
  const functions=evaluate(select(script,['staticWakeReadbackKey','sleepPowerReceiptOwner','markPowerButtonApplyUnconfirmed','schedulePwrActivate','retryPowerButtonActivation']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>state.power,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   staticWakeViewActive:true,busy:{value:false},powerButtonReadbackPending:{value:false},isYemanScheme:{value:true},PW:api.PW,
   pwrActivateRevision:0,pwrActivateTimer:null,powerButtonApplyUnconfirmed:status,powerButtonActivationPending:pending,msg,
   acBtnIdx:{value:3},dcBtnIdx:{value:mode.includes('missing')?null:0},
   getPowerBtnIdx:async ac=>!ac&&(mode==='missing-before'||(mode==='missing-after'&&state.calls.some(c=>c.args?.[0]==='/setactive')))?null:api.getPowerBtnIdx(ac),
   assertPowerButtonPolicy:api.assertPowerButtonPolicy,
   captureSleepPowerWrite:api.captureSleepPowerWrite,reactivateCurrentScheme:(...args)=>flight=api.reactivateCurrentScheme(...args),
   invalidatePowerButtonReadback:()=>{},reconcilePowerButtons:async()=>{},
   window:{setTimeout(fn){timers.push(fn);return timers.length;},clearTimeout(){assert.fail('unexpected replacement');}},
  });
  if(mode==='explicit-policy')functions.retryPowerButtonActivation();
  else functions.schedulePwrActivate(api.captureSleepPowerWrite({},true),functions.staticWakeReadbackKey(state.power));
  if(mode==='policy-before'||mode==='explicit-policy')state.buttonPolicy={dc:0};
  if(mode==='policy-after')state.afterWrite=()=>{state.buttonPolicy={ac:0};};
  if(mode==='index-before')state.buttons.ac=0;
  if(mode==='changed-after-missing-cache')state.afterWrite=()=>{state.buttons.dc=4;};
  assert.equal(timers.length,1);timers.shift()();
  const success=['success','missing-cache'].includes(mode);
  if(success)await flight;
  else await assert.rejects(flight,mode.includes('policy')?/Windows 策略/:/电源按钮已变化/);
  await new Promise(setImmediate);
  const writes=state.calls.filter(c=>c.kind==='shell').map(c=>c.args);
  assert.deepEqual(writes,success||['policy-after','missing-after','changed-after-missing-cache'].includes(mode)?[['/setactive','SCHEME_CURRENT']]:[]);
  assert.equal(status.value,!success);assert.equal(pending.value,false);
  if(mode.includes('policy'))assert.match(msg.value,/Windows 策略/);
  bridgeCases.push('button refresh '+mode);
 }
 assert.match(template,/v-if="powerButtonApplyUnconfirmed"[^>]*role="status"/);
 return {pass:true,cases,bridgeCases,sourceHashes:Object.fromEntries([viewFile,yemanFile,powerSourceFile].map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')])),scope:'Actual page declarations and template binding; memory timers and power ports',realWindowsWrites:0};
}

export function createSleepPowerUiFixture(owner){
 const script=fs.readFileSync(viewFile,'utf8').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const ref=value=>({value}),busy=ref(false),msg=ref(''),acBtnIdx=ref(2),dcBtnIdx=ref(2),hibSize=ref(null),hibernateOn=ref(owner.state.enabled),hibernateSupported=ref(true),confirmOff=ref(false),sleepPreferenceWarnings={};
 const fullS4Available=ref(owner.state.enabled);
 const powerButtonApplyUnconfirmed=ref(false);
 const hibLoading=ref(false),hibReadbackPending=ref(false);
 const refreshHibernateState=async(ownsRead=()=>true)=>{const result=await owner.api.readHibernateState();if(!ownsRead())return;hibernateOn.value=result.enabledKnown?result.enabled:null;fullS4Available.value=result.fullS4Available??null;return hibernateOn.value;};
 const wanted=['onPwrBtn','onHibernate','confirmHibernateOff','onHibSize','powerButtonOptions','staticWakeReadbackKey','markPowerButtonApplyUnconfirmed','reconcilePowerButtons','bindFixtureButtonReadback',
  'retryPowerButtonReadback','observePowerButtonScope','invalidatePowerButtonReadback',
  'beginHibernateStateWrite','finishHibernateStateWrite','invalidateHibernateState','reconcileHibernateState','rememberHibernateSize','cachedHibernateSize','reconcileHibernateSize'];
 if(script.includes('function sleepPowerReceiptOwner('))wanted.push('sleepPowerReceiptOwner');
 if(script.includes('function showSleepPreferenceResult('))wanted.push('showSleepPreferenceResult');
 const bind='\nfunction bindFixtureButtonReadback(){powerButtonReadKey.value=staticWakeReadbackKey(getSharedPowerLifecycle());}';
 const functions=evaluate(select(script+bind,wanted),{busy,msg,acBtnIdx,dcBtnIdx,hibSize,hibernateOn,hibernateSupported,confirmOff,sleepPreferenceWarnings,refreshHibernateState,isYemanScheme:ref(true),powerButtonReadRevision:0,powerButtonWriting:false,
  setPowerBtnIdx:owner.api.setPowerBtnIdx,getPowerBtnIdx:owner.api.getPowerBtnIdx,assertPowerButtonPolicy:owner.api.assertPowerButtonPolicy,setHibernate:owner.api.setHibernate,setHibernateSize:owner.api.setHibernateSize,readHibernateSize:owner.api.readHibernateSize,
  staticWakeViewActive:true,hibReadbackPending,powerButtonReadbackPending:ref(false),powerButtonApplyUnconfirmed,powerButtonActivationPending:ref(false),pwrActivateRevision:0,pwrActivateTimer:null,
  hibStateRevision:0,hibStateWriting:false,hibLoading,hibReadbackInFlight:ref(false),hibSizePowerKey:undefined,retiredPowerButtonWrites:new Map(),
  hibSizeRevision:0,hibSizeReadbackPending:ref(false),hibSizeReadbackInFlight:ref(false),hibSizePending:ref(null),
  fullS4Available,sleepCapabilities:ref(null),canUseHibernate:{get value(){return hibernateOn.value===true&&fullS4Available.value===true;}},
  canAssignPowerButtonHibernate:{get value(){return !hibLoading.value&&!hibReadbackPending.value&&hibernateSupported.value===true&&(hibernateOn.value===false||(hibernateOn.value===true&&fullS4Available.value===true));}},
  activeSchemeGuid:ref(owner.api.PW.YEMAN),getActiveScheme:async()=>owner.state.active??owner.api.PW.YEMAN,
  PW:owner.api.PW,acPowerButtonMenu:ref(null),dcPowerButtonMenu:ref(null),powerButtonReadKey:ref(undefined),powerButtonReadbackInFlight:ref(false),
  captureSleepPowerWrite:owner.api.captureSleepPowerWrite,schedulePwrActivate:submitted=>owner.state.delayedRefresh=submitted,nextTick:async()=>{},document:{querySelector:()=>null},focusGamepadElement:()=>{},staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,getSharedPowerLifecycle:()=>owner.state.power,...powerHelpers});
 functions.bindFixtureButtonReadback();
 return {functions,busy,msg,acBtnIdx,dcBtnIdx,hibSize,hibernateOn,sleepPreferenceWarnings,powerButtonApplyUnconfirmed};
}

export async function runSleepButtonHibernatePublication(out){
 const source=fs.readFileSync(yemanFile,'utf8'),cases=[];
 const renew=f=>{f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
 const writes=f=>f.state.calls.filter(call=>call.kind==='shell');
 const test=async(name,run)=>{await run();cases.push(name);};
 for(const side of ['ac','dc'])await test('Conflicting button policy blocks the write on '+side,async()=>{
  const f=createSleepPowerOwnerFixture(source);
  f.state.buttonPolicy={[side]:0};
  await assert.rejects(f.api.setPowerBtnIdx(side==='ac',3),/Windows 策略/);
  assert.equal(writes(f).length,0);
  await f.api.setPowerBtnIdx(side!=='ac',3);
  assert.equal(writes(f).length,1);
 });
 await test('Conflicting button policy does not enable hibernation as a side effect',async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;f.state.buttonPolicy={ac:0};
  const ui=createSleepPowerUiFixture(f);
  await ui.functions.onPwrBtn(true,1,()=>assert.fail('Conflict cannot accept the click'));
  assert.match(ui.msg.value,/Windows 策略/);assert.equal(f.state.enabled,false);assert.equal(writes(f).length,0);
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
  assert.equal(feedback,1);assert.equal(f.state.enabled,true);assert.equal(f.state.size,60);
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
  ?['hibernate-read-1',...writes,'hibernate-read-2','registry-read-1']
  :[...writes,'native-dispatch-2','shell-return-2','hibernate-read-1','registry-read-1'];
 for(const field of ['screen','sleep','hibernate'])for(const ac of [true,false])operations.push({name:'timeout-'+field+'-'+(ac?'ac':'dc'),stages:[...writes,'registry-read-1','scheme-read-1','native-dispatch-2','shell-return-2','scheme-read-2'],timeout:true,run:(api,options)=>api.setSleepTimeout(field,ac,1,options)});
 for(const ac of [true,false])operations.push({name:'button-'+(ac?'ac':'dc'),stages:[...(ac?[]:['battery-read-1']),...writes,'registry-read-1'],run:(api,options)=>api.setPowerBtnIdx(ac,3,options)});
 operations.push({name:'hibernate-on',stages:[...writes,'native-dispatch-2','shell-return-2','hibernate-read-1'],run:(api,options)=>api.setHibernate(true,options)},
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
 await v.functions.onSleepTimeout('sleep',true,1,()=>{feedback++;});
 assert.equal(f.stored('sleep',true),60);assert.equal(f.live('sleep',true),60);assert.equal(feedback,1);
 assert.deepEqual(f.state.calls.filter(c=>c.kind==='shell').map(c=>c.admission.expectedPowerPublicationRevision),[18,18]);
 return {pass:true,staleGestureWrites:0,freshGestureWrites:2,realWindowsWrites:0};
}

export async function runSleepTimeouts(out,args=[]){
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
   await assert.rejects(f.api.setSleepTimeout(field,ac,1),/系统策略.*120 秒/);
   assert.equal(shellCalls(f).length,0);assert.equal(f.stored(field,ac),3600);
  }
 });
 await check('Matching policy does not block a matching user setting',async()=>{
  const f=fixture(source);f.setPolicy('sleep',true,60);
  assert.deepEqual(clone(await f.api.setSleepTimeout('sleep',true,1)),{saved:true,applied:true});
  assert.equal(applied(f).length,1);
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
 await check('Publication revoked on refreshed timeout read prevents success',async()=>{
  const f=fixture(source);let reads=0;
  f.state.onBoundary=stage=>{
   if(stage==='registry-read'&&++reads===2)f.state.power={...f.state.power,publicationRevision:18};
  };
  await assert.rejects(f.api.setSleepTimeout('sleep',false,1,{requireActiveYemanPlan:true}),error=>
   error.sleepTimeoutApplyUnconfirmed===true);
  assert.equal(reads,2);assert.equal(shellCalls(f).length,2);
 });
 for(const [hook,refreshes] of [['afterWrite',0],['beforeActivate',1]])await check(`Policy appearing at ${hook} prevents an applied receipt`,async()=>{
  const f=fixture(source);f.state[hook]=()=>f.setPolicy('sleep',true,120);
  await assert.rejects(f.api.setSleepTimeout('sleep',true,1),error=>/已保存.*系统策略.*120 秒/.test(error.message)&&!error.sleepTimeoutApplyUnconfirmed);
  assert.equal(f.stored('sleep',true),60);assert.equal(applied(f).length,refreshes);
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
 await check('Interactive S4 timeout probes active plan after the bridge S4 read',async()=>{
  const f=fixture(source);f.state.onBoundary=stage=>{if(stage==='hibernate-read')f.state.active=f.other;};
  await assert.rejects(f.api.setSleepTimeout('hibernate',false,1,{requireActiveYemanPlan:true}),/活动电源方案已变更或未确认/);
  assert.deepEqual(f.state.calls.map(call=>call.kind),['hibernate-read','active']);
  assert.equal(f.stored('hibernate',false),3600);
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
 for(const [ac,idx,stage] of [[false,3,'battery-read'],[true,1,'hibernate-read']])await check(`Interactive button rejects a plan switch during ${stage}`,async()=>{
  const f=createSleepPowerOwnerFixture(source);
  f.state.onBoundary=boundary=>{if(boundary===stage)f.state.active=f.api.PW.WIN_BAL;};
  await assert.rejects(f.api.setPowerBtnIdx(ac,idx,{requireActiveYemanPlan:true}),/活动电源方案已变更或未确认/);
  assert.equal(shellCalls(f).length,0);assert.deepEqual(f.state.buttons,{ac:0,dc:0});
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
 const page=fs.readFileSync(viewFile,'utf8');
 await check('Initial protection read rejects legacy defaults and recovers only from an explicit receipt',async()=>{
  const f=fixture(source),ref=value=>({value}),ready=ref(false),pending=ref(false),cfg={};
  let reply={enabled:true,retryOnSleepTimeout:true},reads=0;
  const api=evaluate(select(source,['sleepGuardGet']),{invoke:async command=>{
   assert.equal(command,'sleepGuard.get');++reads;return reply;
  }});
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const view=evaluate(select(script,['staticWakeReadbackKey','refreshSleepGuardConfig','reconcileSleepGuardConfig']),{
   ...api,...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,
   cfg,sleepGuardReady:ready,sleepGuardReadbackPending:pending,sleepGuardReadbackInFlight:ref(false),
   sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardConfigPowerKey:undefined,
   wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,wakePasswordOn:ref(null),
  });
  await view.refreshSleepGuardConfig();
  assert.equal(ready.value,false);assert.equal(pending.value,true);assert.deepEqual(cfg,{});assert.equal(reads,1);
  reply={enabled:true,pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnSleepTimeout:true,retryOnNonUserWake:false};
  await view.reconcileSleepGuardConfig();
  assert.equal(ready.value,true);assert.equal(pending.value,false);assert.equal(cfg.retryOnSleepTimeout,true);assert.equal(reads,2);
  reply={enabled:true};await view.refreshSleepGuardConfig();
  assert.equal(ready.value,false);assert.equal(pending.value,true);assert.equal(cfg.retryOnSleepTimeout,true);assert.equal(reads,3);
 });
 const passwordSuccess={ok:true,known:true,enabled:true,mixed:false,ac:1,dc:1,win32Error:0};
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
   busy:ref(false),msg,wakePasswordOn:on,wakePasswordMixed:ref(null),wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,
   wakePassword:{set:async(enabled,options)=>{++calls;assert.equal(enabled,requested);assert.equal(options.powerAdmission.powerPublicationRevision,17);return receipt;}},
  });
  await onWakePassword(requested,()=>{feedback++;});
  assert.equal(calls,1);assert.equal(on.value,expected);assert.equal(feedback,Number(success));
  if(success)assert.equal(msg.value,'');else assert.match(msg.value,mode==='failure with mixed observed pair'?/错误 5/:/回执未确认/);
 });
 for(const retired of [false,true])await check('A mixed password pair can be unified only in its original power scope: '+retired,async()=>{
  const f=fixture(source),ref=value=>({value}),on=ref(false),mixed=ref(null),calls=[];
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const {onWakePassword}=evaluate(select(script,['onWakePassword','staticWakeReadbackKey']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   busy:ref(false),msg:ref(''),wakePasswordOn:on,wakePasswordMixed:mixed,wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,
   wakePassword:{set:async enabled=>{calls.push(enabled);return calls.length===1?{...passwordSuccess,ok:false,mixed:true,ac:0,win32Error:5}:passwordSuccess;}},
  });
  await onWakePassword(true,()=>assert.fail('partial write is not an accepted toggle'));
  assert.equal(on.value,true);assert.equal(mixed.value.ac,false);
  if(retired)f.state.power={...f.state.power,suspendSerial:3};
  await onWakePassword(true,()=>{});
  assert.deepEqual(calls,retired?[true]:[true,true]);
  if(!retired){assert.equal(mixed.value,null);await onWakePassword(true,()=>assert.fail('same confirmed value'));assert.equal(calls.length,2);}
 });
 for(const failure of ['unknown','malformed','transport']) await check('Ambiguous password unification stays explicitly retryable: '+failure,async()=>{
  const f=fixture(source),ref=value=>({value}),on=ref(false),mixed=ref(null),msg=ref('');let writes=0,feedback=0;
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const {onWakePassword}=evaluate(select(script,['onWakePassword','staticWakeReadbackKey']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   busy:ref(false),msg,wakePasswordOn:on,wakePasswordMixed:mixed,wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,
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
    ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
    busy:ref(false),msg:ref(''),wakePasswordOn:on,wakePasswordMixed:ref(null),wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,
    sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardReady:ref(false),sleepGuardConfigPowerKey:undefined,cfg:{},sleepGuardGet:async()=>({wakePasswordEnabled:false}),
    wakePassword:{set:async()=>{++writes;return receipt;}},
   });
   await view.refreshSleepGuardConfig();assert.equal(on.value,false);
   await view.onWakePassword(true,()=>{feedback++;});assert.equal(on.value,true);
   await view.refreshSleepGuardConfig();assert.equal(on.value,true,'remembered off is not a current AC/DC readback');
   assert.equal(writes,1);assert.equal(feedback,Number(receipt.ok));
  });
 await check('Missing remembered wake-password value does not arm the switch',async()=>{
  const api=evaluate(select(source,['sleepGuardGet']),{invoke:async()=>({enabled:true,pauseGameOnSleep:true,
   retryOnEntryFailure:true,retryOnSleepTimeout:true,retryOnNonUserWake:false,wakePasswordEnabled:'false'})});
  const on={value:null},script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const f=fixture(source);
  const view=evaluate(select(script,['refreshSleepGuardConfig','staticWakeReadbackKey']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,sleepGuardConfigPowerKey:undefined,
   sleepGuardGet:api.sleepGuardGet,staticWakeViewActive:true,sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardReady:{value:false},cfg:{},
   wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,wakePasswordOn:on,
  });
  await view.refreshSleepGuardConfig();assert.equal(on.value,null);
 });
 for(const mode of ['lost-ack','retired-ack'])await check('Sleep protection recovery rejects a compatibility-only snapshot: '+mode,async()=>{
  const f=fixture(source),ref=value=>({value}),ready=ref(true),cfg={pauseGameOnSleep:false,retryOnEntryFailure:false,retryOnSleepTimeout:false,retryOnNonUserWake:false};
  let calls=[],reply={enabled:true},finish,feedback=0;
  const api=evaluate(select(source,['sleepGuardGet','sleepGuardSetConfig']),{
   captureBootPreferenceWrite:options=>options,invoke:async(command,args)=>{
    calls.push(command);if(command==='sleepGuard.get')return reply;
    assert.deepEqual({...args},{mode:'custom',retryOnSleepTimeout:true});
    if(mode==='lost-ack')throw Error('transport');
    return new Promise(resolve=>{finish=resolve;});
   },
  });
  assert.equal((await api.sleepGuardGet()).retryOnSleepTimeout,true,'ordinary legacy read still uses its default');calls=[];
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1],readState=name=>script.includes(name+'.value')?ref(false):false;
  const bind='\nfunction bindGuardFixtureScope(){sleepGuardConfigPowerKey=staticWakeReadbackKey(getSharedPowerLifecycle());}';
  const view=evaluate(select(script+bind,['staticWakeReadbackKey','refreshSleepGuardConfig','reconcileSleepGuardConfig','setSleepGuardOption','bindGuardFixtureScope']),{
   ...api,...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   busy:ref(false),msg:ref(''),cfg,sleepGuardReady:ready,sleepGuardWriting:false,sleepGuardReadRevision:0,sleepGuardConfigPowerKey:undefined,
   wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,wakePasswordOn:ref(true),sleepGuardReadbackPending:readState('sleepGuardReadbackPending'),sleepGuardReadbackInFlight:readState('sleepGuardReadbackInFlight'),
  });
  view.bindGuardFixtureScope();
  const write=view.setSleepGuardOption('retryOnSleepTimeout',true,()=>{feedback++;});
  if(mode==='retired-ack'){f.state.power={...f.state.power,admissionRevision:1,publicationRevision:19};finish(true);}
  await write;await new Promise(setImmediate);
  assert.equal(ready.value,false);assert.equal(cfg.retryOnSleepTimeout,false);assert.equal(feedback,0);
  await view.setSleepGuardOption('retryOnSleepTimeout',true,()=>assert.fail('no confirmation'));
  assert.deepEqual(calls,['sleepGuard.setConfig','sleepGuard.get']);
  reply={enabled:true,...cfg,retryOnSleepTimeout:0};await view.reconcileSleepGuardConfig();assert.equal(ready.value,false);
  reply={enabled:true,...cfg,retryOnSleepTimeout:true};await view.reconcileSleepGuardConfig();
  assert.equal(ready.value,true);assert.equal(cfg.retryOnSleepTimeout,true);
  assert.deepEqual(calls,['sleepGuard.setConfig','sleepGuard.get','sleepGuard.get','sleepGuard.get']);
  assert.match(page,/@click="reconcileSleepGuardConfig"/);
 });
 for(const mode of ['failed-read','unknown-switch','unsupported','known-off','post-scope-successor'])await check('Hibernate state recovery requires a definitive switch receipt: '+mode,async()=>{
  const f=fixture(source),ref=value=>({value}),pending=ref(true),enabled=ref(null),supported=ref(null);
  const script=page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
  const base={supportedKnown:true,supported:true,enabledKnown:true,enabled:false,fullS4Available:false};
  let count=0;
  const {reconcileHibernateState}=evaluate(select(script,['staticWakeReadbackKey','refreshHibernateState','reconcileHibernateState']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>f.state.power,staticWakeViewActive:true,hibReadbackPending:pending,
   hibReadbackInFlight:script.includes('hibReadbackInFlight.value')?ref(false):false,hibStateWriting:false,hibStateRevision:0,
   hibLoading:ref(false),hibernateOn:enabled,hibernateSupported:supported,fullS4Available:ref(null),sleepCapabilities:ref(null),
   readHibernateState:async()=>{
    if(++count>1)return base;
    if(mode==='failed-read')throw Error('unavailable');
    if(mode==='unknown-switch')return {...base,enabledKnown:false};
    if(mode==='unsupported')return {...base,supported:false,enabledKnown:false};
    if(mode==='post-scope-successor')f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};
    return base;
   },
  });
  await reconcileHibernateState();await new Promise(setImmediate);
  const unknown=['failed-read','unknown-switch'].includes(mode);
  assert.equal(pending.value,unknown);assert.equal(count,mode==='post-scope-successor'?2:1);
  if(unknown){assert.equal(enabled.value,null);await reconcileHibernateState();assert.equal(count,2);assert.equal(pending.value,false);}
  if(mode==='unsupported')assert.equal(supported.value,false);
  else assert.equal(enabled.value,false);
  assert.match(page,/@click="retryHibernateStateRead"/);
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
   staticWakeViewActive:true,hibReadbackPending:pending,hibReadbackInFlight:ref(false),hibStateWriting:false,hibStateRevision:0,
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
 const calls=[],cases=[]; let reply,power;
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
 const view=(save=async()=>{})=>{
  const flag=value=>({value});
  const state={staticWakeAutoScanEnabled:flag(true),staticWakePreferenceLoading:flag(false),staticWakePendingRequest:flag(null),
   staticWakeError:flag(''),staticWakeAction:flag(null),staticWakeStatus:flag(null),staticWakeLoading:flag(false),busy:flag(false),msg:flag('')};
  const functions=evaluate(select(script,['staticWakeReadbackKey','captureStaticWakeGesture','staticWakeScopeAdvanced','applyStaticWake','onStaticWakeAutoScan','refreshStaticWakeStatus','staticWakeJournalBlock','staticWakeFailure']),{
   ...api,...powerHelpers,...state,getSharedPowerLifecycle:()=>power,staticWakeViewActive:true,staticWakeFeedbackEpoch:0,staticWakePreferenceRevision:0,
   staticWakeRevision:0,staticWakeRefreshPending:false,staticWakeReceiptRead:undefined,ownsSleepProtectionFeedback:()=>true,
   setStaticWakeAutoScanEnabled:save,refreshStaticWakePreference:()=>assert.fail('unexpected preference recovery'),
   crypto:{randomUUID:()=>id},AbortController});
  return {...state,...functions};
 };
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
 for(const [name,patch,sends] of [
  ['new suspend serial',{suspendSerial:3},false],
  ['renewed local admission in the same Native scope',{admissionRevision:1},false],
  ['unconfirmed scope',{scopeReadbackPending:true},false],
  ['metadata-only publication',{publicationRevision:18},true],
 ])await check('held OFF save across '+name,async()=>{
  power=readyPower();calls.length=0;let release,accepted=0,durable=true;
  const v=view(async value=>{await new Promise(resolve=>{release=resolve;});durable=value;});
  const pending=v.onStaticWakeAutoScan(false,()=>accepted++);
  assert.equal(typeof release,'function');assert.equal(calls.length,0);
  power={...power,...patch};reply={ok:true,status:{...base,operation:{...done,ok:true}}};release();await pending;
  assert.equal(durable,false);assert.equal(v.staticWakeAutoScanEnabled.value,false);assert.equal(accepted,1);
  assert.equal(v.msg.value,'');assert.equal(v.busy.value,false);assert.equal(v.staticWakePendingRequest.value,null);
  if(sends){
   assert.equal(calls.length,1);assert.equal(calls[0].command,command);assert.deepEqual({...calls[0].args},
    {requestId:id,expectedPowerGeneration:41,expectedPowerSuspendSerial:2,expectedPowerNotificationSequence:8});
  }else{assert.equal(calls.length,0);assert.match(v.staticWakeError.value,/恢复待完成/);}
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
 const failed=cases.filter(c=>!c.pass).length;
 return {pass:failed===0,passed:cases.length-failed,failed,cases};
}
