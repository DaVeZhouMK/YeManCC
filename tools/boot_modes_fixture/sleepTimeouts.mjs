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
 const registry={read:async(_hive,regPath,name)=>{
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
 return {api,state,stored,live,other};
}
function ui(f){
 const script=fs.readFileSync(viewFile,'utf8').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const busy={value:false},timeoutLoading={value:false},msg={value:''},sleepTimeouts={acScreen:60,dcScreen:60,acSleep:60,dcSleep:60,acHibernate:60,dcHibernate:60};
 const wanted=['refreshSleepTimeouts','reconcileSleepTimeouts','staticWakeReadbackKey','onSleepTimeout','timeoutOptions'];if(script.includes('function showSleepPreferenceResult('))wanted.push('showSleepPreferenceResult');
 const ports={setSleepTimeout:f.api.setSleepTimeout,readSleepTimeouts:f.api.readSleepTimeouts};
 const functions=evaluate(select(script,wanted),{busy,timeoutLoading,msg,sleepTimeouts,sleepPreferenceWarnings:{},isYemanScheme:{value:true},hibernateOn:{value:true},timeoutWriting:false,timeoutReadRevision:0,timeoutReadbackPending:{value:false},timeoutReadbackInFlight:false,readSleepTimeouts:(...args)=>ports.readSleepTimeouts(...args),setSleepTimeout:(...args)=>ports.setSleepTimeout(...args),staticWakeViewActive:true,staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,getSharedPowerLifecycle:()=>f.state.power,...powerHelpers});
 return {functions,busy,timeoutLoading,msg,sleepTimeouts,ports};
}
export {fixture as createSleepTimeoutOwnerFixture,ui as createSleepTimeoutUiFixture};
export function createSleepPowerOwnerFixture(source,preferences={}){
 const state={calls:[],buttons:{ac:0,dc:0},size:40,enabled:true,enabledKnown:true,battery:true,shellExit:0,failVerb:'',buttonMismatch:false,sizeMismatch:false,hibernateMismatch:false,afterWrite:null};
 const registry={read:async(_hive,path,name)=>{
  state.calls.push({kind:'read',path,name});
  state.onBoundary?.('registry-read');
  if(name==='HiberFileSizePercent')return state.size;
  if(name==='ACSettingIndex'||name==='DCSettingIndex')return state.buttons[name==='ACSettingIndex'?'ac':'dc'];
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
 if(source.includes('function captureSleepPowerWrite('))wanted.push(...powerBodies(source));
 const api=evaluate(select(source,wanted),{registry,shell,hasBatteryDevice:async()=>{state.onBoundary?.('battery-read');return state.battery;},systemHibernate:{get:async()=>{state.calls.push({kind:'hibernate-read'});state.onBoundary?.('hibernate-read');const observed={enabled:state.enabled,enabledKnown:state.enabledKnown,supported:true,supportedKnown:true,fullS4Available:state.enabled,source:'registry'};return state.hibernateState?state.hibernateState(observed):observed;}},updateSettings:async()=>{throw Error('Unexpected preference write without repository');},...publicPowerGlobals(state),...ownershipGlobals(),...preferences});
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
 return {cases,sourceSha256:createHash('sha256').update(source).digest('hex'),scope:'Actual bridge declarations and simulated Windows ports only'};
}
export async function runSleepButtonApplyStatus(){
 const script=fs.readFileSync(viewFile,'utf8').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const template=fs.readFileSync(viewFile,'utf8');
 const cases=[];
 for(const mode of ['success','failure','revoked-before','revoked-during','superseded']){
  const status={value:false},timers=new Map();
  let id=0,power=readyPower(),calls=0,finish,fail;
  const functions=evaluate(select(script,['staticWakeReadbackKey','schedulePwrActivate']),{
   ...powerHelpers,getSharedPowerLifecycle:()=>power,staticWakeViewActive:true,pwrActivateRevision:0,pwrActivateTimer:null,
   powerButtonApplyUnconfirmed:status,window:{setTimeout(fn){timers.set(++id,fn);return id;},clearTimeout(timer){timers.delete(timer);}},
   reactivateCurrentScheme:()=>{calls++;return new Promise((resolve,reject)=>{finish=resolve;fail=reject;});},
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
  if(mode==='superseded'){
   run();finish();await Promise.resolve();await Promise.resolve();
   assert.equal(status.value,false,'only the newest activation may clear the warning');
  }
  cases.push(mode);
 }
 assert.match(template,/v-if="powerButtonApplyUnconfirmed"[^>]*role="status"/);
 return {pass:true,cases,sourceHashes:Object.fromEntries([viewFile,powerSourceFile].map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')])),scope:'Actual page declarations and template binding; memory timers and power ports',realWindowsWrites:0};
}

export function createSleepPowerUiFixture(owner){
 const script=fs.readFileSync(viewFile,'utf8').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const ref=value=>({value}),busy=ref(false),msg=ref(''),acBtnIdx=ref(2),dcBtnIdx=ref(2),hibSize=ref(null),hibernateOn=ref(owner.state.enabled),hibernateSupported=ref(true),confirmOff=ref(false),sleepPreferenceWarnings={};
 const refreshHibernateState=async()=>{const result=await owner.api.readHibernateState();hibernateOn.value=result.enabledKnown?result.enabled:null;return hibernateOn.value;};
 const wanted=['onPwrBtn','onHibernate','confirmHibernateOff','onHibSize','powerButtonOptions'];
 if(script.includes('function sleepPowerReceiptOwner('))wanted.push('sleepPowerReceiptOwner');
 if(script.includes('function showSleepPreferenceResult('))wanted.push('showSleepPreferenceResult');
 const functions=evaluate(select(script,wanted),{busy,msg,acBtnIdx,dcBtnIdx,hibSize,hibernateOn,hibernateSupported,confirmOff,sleepPreferenceWarnings,refreshHibernateState,isYemanScheme:ref(true),powerButtonReadRevision:0,powerButtonWriting:false,
  setPowerBtnIdx:owner.api.setPowerBtnIdx,getPowerBtnIdx:owner.api.getPowerBtnIdx,setHibernate:owner.api.setHibernate,setHibernateSize:owner.api.setHibernateSize,readHibernateSize:owner.api.readHibernateSize,
  captureSleepPowerWrite:owner.api.captureSleepPowerWrite,schedulePwrActivate:submitted=>owner.state.delayedRefresh=submitted,nextTick:async()=>{},document:{querySelector:()=>null},focusGamepadElement:()=>{},staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,getSharedPowerLifecycle:()=>owner.state.power,...powerHelpers});
 return {functions,busy,msg,acBtnIdx,dcBtnIdx,hibSize,hibernateOn,sleepPreferenceWarnings};
}

export async function runSleepButtonHibernatePublication(out){
 const source=fs.readFileSync(yemanFile,'utf8'),cases=[];
 const renew=f=>{f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};};
 const writes=f=>f.state.calls.filter(call=>call.kind==='shell');
 const test=async(name,run)=>{await run();cases.push(name);};
 await test('Button S4 linkage shares one submission across index, enable, full, size and delayed refresh',async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;
  const ui=createSleepPowerUiFixture(f);ui.hibSize.value=60;
  let feedback=0;await ui.functions.onPwrBtn(true,1,()=>feedback++);
  assert.equal(feedback,1);assert.equal(f.state.enabled,true);assert.equal(f.state.size,60);
  await f.api.reactivateCurrentScheme(f.state.delayedRefresh);
  assert.deepEqual(writes(f).map(c=>c.args[0]==='/setacvalueindex'?'button':c.args.join(' ')),['button','/hibernate on','/hibernate /type full','/hibernate /size 60','/setactive SCHEME_CURRENT']);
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
 await test('Old button result cannot start the S4 linkage or schedule a refresh',async()=>{
  const f=createSleepPowerOwnerFixture(source);f.state.enabled=false;
  let finish,feedback=0;
  const ui=createSleepPowerUiFixture({...f,api:{...f.api,setPowerBtnIdx:()=>new Promise(resolve=>{finish=resolve;})}});
  const pending=ui.functions.onPwrBtn(true,1,()=>feedback++);renew(f);finish({saved:true});await pending;
  assert.equal(ui.acBtnIdx.value,2);assert.equal(feedback,0);assert.equal(ui.busy.value,false);assert.equal(f.state.delayedRefresh,undefined);assert.equal(writes(f).length,0);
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
 const writeS4=(f,kind,ac)=>kind==='button'?f.api.setPowerBtnIdx(ac,1):f.api.setSleepTimeout('hibernate',ac,1);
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
 for(const mode of ['repair','remains-incomplete','revoked','unknown-file','already-full','not-enabled','unsupported','busy','loading','readback','confirm-off'])await check(`explicit full hibernate repair: ${mode}`,async()=>{
  const ref=value=>({value}),f=createSleepPowerOwnerFixture(source);
  const busy=ref(mode==='busy'),msg=ref(''),hibernateOn=ref(mode!=='not-enabled'),hibernateSupported=ref(mode!=='unsupported');
  const hibSize=ref(null),hibLoading=ref(mode==='loading'),hibReadbackPending=ref(mode==='readback'),confirmOff=ref(mode==='confirm-off');
  const fullS4Available=ref(mode==='unknown-file'?null:mode==='already-full');
  f.state.hibernateState=state=>({...state,fullS4Available:mode==='repair'});
  const scope={busy,msg,hibernateOn,hibernateSupported,fullS4Available,hibSize,hibLoading,hibReadbackPending,confirmOff,
   computed:get=>({get value(){return get();}}),staticWakeFeedbackEpoch:0,ownsSleepProtectionFeedback:()=>true,
   getSharedPowerLifecycle:()=>f.state.power,...powerHelpers,canUseHibernate:{get value(){return hibernateOn.value&&fullS4Available.value===true;}},
   captureSleepPowerWrite:f.api.captureSleepPowerWrite,setHibernate:f.api.setHibernate,setHibernateSize:f.api.setHibernateSize,readHibernateSize:f.api.readHibernateSize,
   refreshHibernateState:async owns=>{const state=await f.api.readHibernateState();if(owns()){hibernateOn.value=state.enabled;fullS4Available.value=state.fullS4Available;}return hibernateOn.value;},
   beginHibernateStateWrite:()=>{},finishHibernateStateWrite:()=>{},
  };
  const {restoreFullHibernate,hibernateNeedsFullRepair,canRepairFullHibernate}=evaluate(select(page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1],
   ['staticWakeReadbackKey','sleepPowerReceiptOwner','hibernateNeedsFullRepair','canRepairFullHibernate','restoreFullHibernate','onHibernate']),scope);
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
 await check('Actual UI retains saved 1 minute when apply fails and displays that failure',async()=>{const f=fixture(source),v=ui(f);f.state.activateExit=5;await v.functions.onSleepTimeout('screen',true,1);assert.equal(v.sleepTimeouts.acScreen,1);assert.match(v.msg.value,/已保存.*刷新未完成/);assert.equal(v.busy.value,false);assert.equal(v.sleepTimeouts.dcScreen,60);});
 await check('UI rereads denied writes then permits one explicit successful retry',async()=>{const f=fixture(source),v=ui(f);f.state.writeExit=5;await v.functions.onSleepTimeout('screen',true,1);assert.equal(v.sleepTimeouts.acScreen,60);assert.match(v.msg.value,/写入失败/);f.state.writeExit=0;await v.functions.onSleepTimeout('screen',true,1);assert.equal(v.sleepTimeouts.acScreen,1);assert.equal(v.msg.value,'');assert.equal(applied(f).length,1);});
 await check('Busy/loading UI suppresses duplicate mutations',async()=>{for(const stateKey of ['busy','timeoutLoading']){const f=fixture(source),v=ui(f);v[stateKey].value=true;await v.functions.onSleepTimeout('screen',true,1);assert.equal(f.state.calls.length,0);}});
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
 await check('UI discards a late success after same-tuple Ready and does not replay',async()=>{
  const f=fixture(source),v=ui(f);let finish,feedback=0,writes=0,reads=0;
  v.ports.setSleepTimeout=()=>new Promise(resolve=>{writes++;finish=resolve;});
  v.ports.readSleepTimeouts=async()=>{reads++;return {acScreen:60};};
  const pending=v.functions.onSleepTimeout('screen',true,1,()=>{feedback++;});
  f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};finish({saved:true,applied:true});await pending;
  await new Promise(setImmediate);
  assert.equal(v.sleepTimeouts.acScreen,60);assert.equal(feedback,0);assert.equal(v.busy.value,false);
  assert.equal(writes,1);assert.equal(reads,1);assert.equal(f.state.calls.length,0);
 });
 await check('UI discards an error readback retired while it was in flight',async()=>{
  const f=fixture(source),v=ui(f);let finish,start,reads=0;
  const reading=new Promise(resolve=>{start=resolve;});
  v.ports.setSleepTimeout=async()=>{throw Error('apply denied');};
  v.ports.readSleepTimeouts=()=>++reads===1?new Promise(resolve=>{finish=resolve;start();}):Promise.resolve({acScreen:60});
  const pending=v.functions.onSleepTimeout('screen',true,1,()=>assert.fail('No success feedback'));
  await reading;f.state.power={...f.state.power,publicationRevision:19,admissionRevision:1};finish({acScreen:1});await pending;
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
