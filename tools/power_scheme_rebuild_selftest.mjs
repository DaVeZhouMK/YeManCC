// Exercise the actual yeman.ts reset and missing-scheme recovery through in-memory WebView IPC.
// Native, powercfg, registry and filesystem commands are never executed.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,resolve,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..');
import {withFreshFixtureOutput,withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const cli=process.argv.slice(2);
const usage='Usage: node tools/power_scheme_rebuild_selftest.mjs [absolute-fresh-directory] [--memory-bundle]';
if(cli.length===1&&cli[0]==='--help')console.log(usage);
else{
 const inMemory=cli.at(-1)==='--memory-bundle';
 if(inMemory)cli.pop();
 assert(!cli.length||cli.length===1&&isAbsolute(cli[0]),usage);
 const memoryBundle=!cli.length||inMemory;
 const runFixture=async(out,env)=>{
  const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'];
  const previous=keys.map(k=>process.env[k]);
  try{
   for(const key of keys)process.env[key]=out;
   await runPowerSchemeFixture(out,{...env,ESBUILD_TEMP_DIR:out},memoryBundle);
  }finally{
   keys.forEach((key,i)=>{if(previous[i]===undefined)delete process.env[key];else process.env[key]=previous[i];});
  }
 };
 if(cli.length)await withFreshFixtureOutput(cli[0],runFixture,{boundedOutput:true});
 else await withHwinfoFixtureOutput(null,'native-scratch',runFixture,{logCleanup:()=>{}});
}
async function runPowerSchemeFixture(out,env,memoryBundle){
const {build,stop}=createRequire(resolve(repo,'package.json'))('esbuild');
const entry=String.raw`
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {stampSettingsBaseline} from './src/bridge/settingsBaseline';
const YM='1cb8b882-a900-4b9f-9bac-99d151e64441',BAL='381b4222-f694-41f0-9685-ff5bb260df2e';
const A='9e3d8a66-1513-451a-b489-f99dbdd37198',B='dfa153a8-6515-46c4-bb03-54a97e0fb8c0';
const NONE='fea3413e-7e05-4911-9a71-700331f1c294',PERSONALITY='245d8541-3943-4422-b025-13a784f679b7';
const listeners=[],windowListeners=new Map();let fixture=null,fixtureScope=0;const tests=[];const NO_REPLY=Symbol('no IPC response');
const deliver=(id,result)=>{for(const fn of listeners)fn({data:{id,result}});};
const readyPower=()=>({phase:'ready',known:true,generation:41,suspendSerial:0,hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:8,publicationRevision:12});
function publishPower(){
 for(const fn of listeners)fn({data:{event:'power.lifecycleChanged',data:{...fixture.power}}});
}
function changePower(state){
 fixture.power={...fixture.power,...state,publicationRevision:fixture.power.publicationRevision+1};
 publishPower();
}
const realSetTimeout=globalThis.setTimeout,realClearTimeout=globalThis.clearTimeout,ownedTimers=new Set();
globalThis.setTimeout=(fn,ms,...args)=>{
 fixture?.timerMs?.push(ms);
 const timer=realSetTimeout((...values)=>{ownedTimers.delete(timer);fn(...values)},fixture?.fastTimeouts?Math.min(ms,10):ms,...args);
 ownedTimers.add(timer);return timer;
};
globalThis.clearTimeout=timer=>{ownedTimers.delete(timer);realClearTimeout(timer)};
const ok=(stdout='')=>({exitCode:0,stdout,stderr:''});
const bad=(stderr='fixture failure')=>({exitCode:1,stdout:'',stderr});
function dispatch(cmd,args){
 if(!fixture)throw Error('IPC before fixture was ready: '+cmd);
 fixture.ipc.push({cmd,args});
 if(cmd==='power.lifecycle')return {...fixture.power};
 if(cmd==='power.pcieSavings'){
  assert.equal(args.operation,'ensure');
  assert.equal(args.powerScope.length,3);
  assert(Number.isSafeInteger(args.powerPublicationRevision));
  return {ok:true,stage:'confirmed',code:0,level:0,ac:0,dc:0};
 }
 if(cmd==='power.activeScheme')return fixture.active;
 if(cmd==='power.schemeExists'){
  assert.deepEqual(Object.keys(args),['scheme']);assert.equal(typeof args.scheme,'string');
  if(fixture.schemeExistsError!==undefined)throw Error(fixture.schemeExistsError);
  if(fixture.schemeExistsHang)return NO_REPLY;
  if(Object.hasOwn(fixture,'schemeExistsReceipt'))return fixture.schemeExistsReceipt;
  if(!fixture.nativeSchemeExists)throw Error('unknown command: power.schemeExists');
  const guid=args.scheme.toLowerCase()==='scheme_current'?fixture.active:args.scheme.replace(/^\{|\}$/g,'').toLowerCase();
  const receipt={ok:true,exists:fixture.plans.has(guid)&&fixture.queryMissing!==guid,code:0};
  fixture.schemeChecks.push({scheme:args.scheme,...receipt});return receipt;
 }
 if(cmd==='power.setActiveScheme'){
  if(!fixture.nativeSetActiveScheme)throw Error('unknown command: power.setActiveScheme');
  const keys=args.powerPublicationRevision!==undefined?['scheme','powerScope','powerPublicationRevision']:args.powerScope?['scheme','powerScope']:['scheme'];
  if(args.refreshCurrentOnly===true)keys.push('refreshCurrentOnly');
  if(fixture.expectedCpuTrace)keys.push('cpuPolicyBatchId');
  assert.deepEqual(Object.keys(args),keys);
  if(fixture.expectedScope)assert.deepEqual(args.powerScope,fixture.expectedScope);
  if(args.powerPublicationRevision!==undefined&&args.powerPublicationRevision!==fixture.power.publicationRevision)
   throw Error('power policy write publication expired');
  if(fixture.nativeActivationScope && args.powerScope && JSON.stringify(args.powerScope)!==JSON.stringify(fixture.nativeActivationScope))
   throw Error('power policy write scope expired');
  const guid=args.scheme;
  if(args.refreshCurrentOnly&&fixture.currentRefreshReceipt)return fixture.currentRefreshReceipt;
  if(args.refreshCurrentOnly&&fixture.active!==guid)return {ok:false,code:1237,verified:false};
  if(fixture.activationFailure===guid||fixture.activationFailure?.includes?.(guid))return {ok:false,code:5};
  if(!fixture.plans.has(guid))return {ok:false,code:87};
  if(fixture.activationIgnored!==guid&&!fixture.activationIgnored?.includes?.(guid))fixture.active=guid;
  if(fixture.personalityAfterActivation)fixture.personality=[...fixture.personalityAfterActivation];
  return {ok:true,code:0,...(args.refreshCurrentOnly?{verified:true}:{})};
 }
 if(cmd==='registry.writePowerBatch'){
  assert.deepEqual(args.powerScope,fixture.expectedScope);
  if(args.powerPublicationRevision!==undefined&&args.powerPublicationRevision!==fixture.power.publicationRevision)
   throw Error('power policy write publication expired');
  return fixture.coreBatchReceipt ?? {ok:true,written:args.entries.length,failed:[],
   ...(args.verifyPowerReadback ? {verified:true} : {})};
 }
 if(cmd==='log.write'){
  assert.equal(args.level,'info');assert(args.message.startsWith('[power.personality] '));
  fixture.logs.push(JSON.parse(args.message.slice('[power.personality] '.length)));
  if(fixture.logFailure)throw Error('log unavailable');
  return fixture.logHang?NO_REPLY:true;
 }
 if(cmd==='registry.read'){
  assert.equal(args.root,'HKLM');
  assert.equal(args.path,['SYSTEM','CurrentControlSet','Control','Power','User','PowerSchemes',YM,PERSONALITY].join('\\'));
  assert(fixture.plans.has(YM),'Personality is checked only after YMCC exists');
  assert(['ACSettingIndex','DCSettingIndex'].includes(args.name));
  const side=args.name==='ACSettingIndex'?'AC':'DC';
  if(fixture.personalityReadFailure===true||fixture.personalityReadFailure===side)throw Error('registry read denied');
  if(fixture.personalityReadHang===side)return NO_REPLY;
  return fixture.personality[args.name==='ACSettingIndex'?0:1];
 }
 if(cmd==='fs.exists')return /YM\.pow$/i.test(args.path)?fixture.hasPow:/yeman-settings\.json$/i.test(args.path);
 if(cmd==='settings.location')return {directory:fixture.directory,file:fixture.directory+'\\yeman-settings.json',backup:fixture.directory+'\\yeman-settings.json.bak'};
 if(cmd==='settings.read')return {stamp:String(fixture.revision),unchanged:false,content:JSON.stringify(fixture.settings)};
 if(cmd==='settings.write'){
  const next=JSON.parse(args.content);
  const renewal=fixture.renewReadyAtSettingsWrite;
  if(renewal&&(renewal===true?fixture.active===YM&&next.power?.scheme?.mode==='yeman':renewal(fixture,next))){
   fixture.settingsBeforeRenewal=structuredClone(fixture.settings);
   fixture.renewedSettingsRequest=args;
   fixture.renewReadyAtSettingsWrite=false;changePower({});
  }
  if(args.powerPublicationRevision!==undefined&&args.powerPublicationRevision!==fixture.power.publicationRevision)
   return {ok:false,reason:'settings-power-superseded'};
  fixture.settings=next;fixture.revision++;return true;
 }
 if(cmd==='fs.readTextFile')return /yeman-settings\.json$/i.test(args.path)?JSON.stringify(fixture.settings):'';
 if(cmd==='shell.run'){
  assert.equal(args.program,'powercfg','Only in-memory powercfg is allowed');
  const [verb,guid]=args.args;fixture.calls.push(args.args);
  if(verb===fixture.renewReadyBeforeVerb){
   fixture.renewReadyBeforeVerb=undefined;
   changePower({hardwareWritesAllowed:false});changePower({hardwareWritesAllowed:true});
  }
  if(args.expectedPowerPublicationRevision!==undefined&&args.expectedPowerPublicationRevision!==fixture.power.publicationRevision)
   throw Error('shell.run original power publication expired');
  if(verb==='/overlaysetactive'&&fixture.nativeActivationScope)return ok();
  if(verb==='/overlaysetactive'&&fixture.expectWakeOverlay)return ok();
  if(verb==='/query')return fixture.plans.has(guid) && fixture.queryMissing!==guid?ok():bad('specified power scheme does not exist');
  if(verb==='/setacvalueindex'||verb==='/setdcvalueindex'){
   const side=verb==='/setacvalueindex'?'AC':'DC';
   assert.deepEqual(args.args,[verb,YM,NONE,PERSONALITY,'1'],'Only the requested personality may be changed');
   assert(fixture.plans.has(YM));
   assert.equal(args.timeoutMs,3000,'Personality write uses a bounded native timeout');
   if(fixture.personalityWriteThrow===side)throw Error('personality IPC unavailable');
   if(fixture.personalityWriteHang===side)return NO_REPLY;
   if(fixture.personalityWriteFailure===side)return bad('personality write denied');
   if(fixture.personalityWriteIgnored!==side)fixture.personality[side==='AC'?0:1]=1;
   return ok();
  }
  if(verb==='/list')return fixture.listFailure?bad('list denied'):ok(fixture.listText??[...fixture.plans].map(g=>'Power Scheme GUID: '+g+' (Balanced)').join('\n'));
  if(verb==='/setactive'){
   if(fixture.activationFailure===guid || fixture.activationFailure?.includes?.(guid))return bad('access denied');
   if(!fixture.plans.has(guid))return bad('invalid parameters');
   if(fixture.activationIgnored!==guid && !fixture.activationIgnored?.includes?.(guid))fixture.active=guid;
   if(fixture.personalityAfterActivation)fixture.personality=[...fixture.personalityAfterActivation];
   return ok();
  }
  if(verb==='/delete'){
   assert.equal(guid,YM,'External schemes must never be deleted');assert.notEqual(fixture.active,YM,'Do not delete active YMCC');
   if(fixture.deleteFailure)return bad('delete denied');if(!fixture.deleteIgnored)fixture.plans.delete(YM);
   if(fixture.wakeAfterDelete)changePower({observedNotificationSequence:fixture.power.observedNotificationSequence+1});
   return ok();
  }
  if(verb==='/import'){
   assert.equal(args.args[2],YM);assert.notEqual(fixture.active,YM);
   if(fixture.importFailure)return bad('import denied');if(!fixture.importIgnored)fixture.plans.add(YM);
   if(fixture.wakeAfterImport)changePower({generation:fixture.power.generation+1,observedNotificationSequence:fixture.power.observedNotificationSequence+1});
   return ok();
  }
  throw Error('Unexpected powercfg mutation: '+verb);
 }
 throw Error('Unhandled memory-only IPC: '+cmd);
}
globalThis.window={chrome:{webview:{addEventListener:(_,fn)=>listeners.push(fn),postMessage:r=>queueMicrotask(()=>{
 try{const result=dispatch(r.cmd,r.args||{});if(result===NO_REPLY||fixture.deferReply?.(r,result))return;deliver(r.id,result)}
 catch(error){for(const fn of listeners)fn({data:{id:r.id,error:String(error.message)}})}
})}},addEventListener(name,fn){if(!windowListeners.has(name))windowListeners.set(name,new Set());windowListeners.get(name).add(fn)},
 removeEventListener(name,fn){windowListeners.get(name)?.delete(fn)},
 dispatchEvent(event){for(const fn of windowListeners.get(event.type)||[])fn(event);return true},setTimeout,clearTimeout};
globalThis.document={visibilityState:'visible',addEventListener(){},removeEventListener(){},querySelector(){return null},createElement(){return {content:{}}}};
globalThis.CustomEvent=class{constructor(type,opts){this.type=type;this.detail=opts?.detail}};
const yeman=await import('./src/bridge/yeman.ts');
const power=await import('./src/bridge/powerLifecycleState.ts');
function resetFixture(options={}){
 fixture={logs:[],personality:[1,1],active:YM,plans:new Set([A,B,YM]),hasPow:true,settings:{schemaVersion:1},revision:1,calls:[],ipc:[],timerMs:[],schemeChecks:[],directory:'C:\\YMCC-MEMORY-'+tests.length,...options};
 if(!options.incompleteBaseline)stampSettingsBaseline(fixture.settings);
 const offset=++fixtureScope*10;
 fixture.power={...(options.power??readyPower()),generation:41+offset,observedNotificationSequence:8+offset,publicationRevision:12+offset};
 return fixture;
}
async function run(name,options={},expectedError=null,action='rebuildYemanScheme'){
 resetFixture(options);

 const beforeExternal=[...fixture.plans].filter(g=>g!==YM).sort();
 const beforeYeman=fixture.plans.has(YM),beforeActive=fixture.active;
 const beforePersonality=[...fixture.personality];
 yeman.setPowerControlDir(fixture.directory);
 const release=power.onSharedPowerLifecycle(()=>{});
 publishPower();
 const {admissionRevision,...wirePower}=power.getSharedPowerLifecycle();
 assert(Number.isSafeInteger(admissionRevision)&&admissionRevision>=0,name+' fixture received a local admission revision');
 assert.deepEqual(wirePower,fixture.power,name+' fixture published the original wire facts');
 let error=null;
 try{await yeman[action](action==='switchScheme'?'yeman':action==='rebuildYemanScheme'?(options.mode??'yeman'):undefined)}catch(e){error=String(e.message)}finally{
  if(fixture.power.notificationPending)changePower({phase:'ready',notificationPending:false,hardwareWritesAllowed:true});
  release();
 }
 if(expectedError)assert.match(error||'',expectedError,name);else assert.equal(error,null,name);
 assert.deepEqual([...fixture.plans].filter(g=>g!==YM).sort(),beforeExternal,name+' external plans preserved');
 assert.equal(fixture.calls.some(c=>c[0]==='/restoredefaultschemes'||c[0]==='/duplicatescheme'),false,name+' no global restore/create');
 const deletes=fixture.calls.filter(c=>c[0]==='/delete');
 const imports=fixture.calls.filter(c=>c[0]==='/import');
 assert.ok(imports.every(c=>c[2]===YM),name+' fixed YMCC GUID only');
 if(action!=='rebuildYemanScheme')assert.equal(deletes.length,0,name+' recovery never deletes');
 if(!expectedError){
  assert(fixture.plans.has(YM),name+' YMCC exists');
  const manual=action==='reconcileRememberedPowerScheme' && options.settings?.power?.scheme?.mode==='manual';
  if(!manual)assert.deepEqual(fixture.personality,options.expectedPersonality??[1,1],name+' expected best-effort outcome');
  if(action==='ensureYemanScheme'){
   assert.equal(fixture.active,beforeActive,name+' ensuring existence preserves active plan');
   assert.equal(imports.length,beforeYeman?0:1,name+' import only when missing');
   assert.equal(fixture.calls.some(c=>c[0]==='/list'),false,name+' recovery does not need a transition');
   assert.equal(fixture.calls.some(c=>c[0]==='/setactive'),false,name+' personality repair never adds activation');
  }else if(manual){
   assert.equal(fixture.active,beforeActive);assert.deepEqual(fixture.personality,beforePersonality);assert.equal(fixture.calls.length,0);
  }else{
   assert.equal(fixture.active,YM);assert.equal(fixture.settings.power.scheme.guid,YM);
   if(action==='rebuildYemanScheme')assert.equal(deletes.length,beforeYeman?1:0);
  }
 }
 tests.push({name,action,pass:true,error,calls:fixture.calls,logs:fixture.logs,ipc:fixture.ipc,schemeChecks:fixture.schemeChecks});return fixture;
}
const personalityWrites=f=>f.calls.filter(c=>c[0]==='/setacvalueindex'||c[0]==='/setdcvalueindex');
const personalityReads=f=>f.ipc.filter(i=>i.cmd==='registry.read');
let p=await run('Personality already high-performance is read-only',{},null,'ensureYemanScheme');
assert.deepEqual(p.calls,[['/query',YM]]);assert.equal(personalityReads(p).length,2);assert.equal(p.logs.length,0);
p=await run('Repair AC once with no readback or activation',{personality:[2,1]},null,'ensureYemanScheme');
assert.deepEqual(personalityWrites(p),[['/setacvalueindex',YM,NONE,PERSONALITY,'1']]);assert.equal(personalityReads(p).length,2);
assert.equal(p.logs.length,1);assert.equal(p.logs[0].commandSucceeded,true);assert.equal(p.logs[0].side,'AC');
const priorCalls=p.calls.length;await yeman.ensureYemanScheme();assert.equal(p.calls.length,priorCalls+1,'Repeated check does not write matching values');
p.personality[1]=2;await yeman.ensureYemanScheme();assert.equal(personalityWrites(p).at(-1)[0],'/setdcvalueindex');
p=await run('Repair DC only',{personality:[1,0]},null,'ensureYemanScheme');assert.deepEqual(personalityWrites(p),[['/setdcvalueindex',YM,NONE,PERSONALITY,'1']]);
p=await run('Repair both sides with one initial read per side',{personality:[2,2]},null,'ensureYemanScheme');
assert.equal(personalityWrites(p).length,2);assert.equal(personalityReads(p).length,2);assert.equal(p.calls[0][0],'/query');
assert(p.logs.every(l=>l.commandSucceeded&&l.exitCode===0));
p=await run('Missing values get one write each',{personality:[null,null]},null,'ensureYemanScheme');assert.equal(personalityWrites(p).length,2);
p=await run('Inactive YMCC repair preserves the active plan',{active:B,personality:[2,0]},null,'ensureYemanScheme');assert.equal(p.calls.some(c=>c[0]==='/setactive'),false);
p=await run('Imported plan is repaired after it exists',{plans:new Set([A,B]),active:A,personality:[2,2]},null,'ensureYemanScheme');
assert(p.calls.findIndex(c=>c[0]==='/import')<p.calls.findIndex(c=>c[0]==='/setacvalueindex'));
p=await run('AC failure is logged while DC still proceeds',{personality:[2,2],personalityWriteFailure:'AC',expectedPersonality:[2,1]},null,'ensureYemanScheme');
assert.equal(personalityWrites(p).length,2);assert(p.logs.some(l=>l.side==='AC'&&!l.commandSucceeded&&l.exitCode===1));assert(p.logs.some(l=>l.side==='DC'&&l.commandSucceeded));
p=await run('DC failure does not escape the repair',{personality:[1,2],personalityWriteFailure:'DC',expectedPersonality:[1,2]},null,'ensureYemanScheme');assert.equal(p.logs[0].commandSucceeded,false);
p=await run('Exit-zero receipt is logged without readback or retry',{personality:[2,1],personalityWriteIgnored:'AC',expectedPersonality:[2,1]},null,'ensureYemanScheme');
assert.equal(personalityWrites(p).length,1);assert.equal(personalityReads(p).length,2);assert.equal(p.logs[0].commandSucceeded,true);
p=await run('One read failure is logged and does not suppress the other side',{personality:[2,2],personalityReadFailure:'AC',expectedPersonality:[2,1]},null,'ensureYemanScheme');
assert.equal(personalityWrites(p).length,1);assert(p.logs.some(l=>l.stage==='read'&&l.side==='AC'&&!l.commandSucceeded));
p=await run('Both read failures return normally',{personality:[2,2],personalityReadFailure:true,expectedPersonality:[2,2]},null,'ensureYemanScheme');assert.equal(personalityWrites(p).length,0);assert.equal(p.logs.length,2);
p=await run('IPC write exception is logged while the other side continues',{personality:[2,2],personalityWriteThrow:'AC',expectedPersonality:[2,1]},null,'ensureYemanScheme');assert.equal(personalityWrites(p).length,2);
p=await run('Unanswered registry IPC times out without blocking recovery',{personality:[2,2],personalityReadHang:'AC',fastTimeouts:true,expectedPersonality:[2,1]},null,'ensureYemanScheme');
assert(p.logs.some(l=>l.side==='AC'&&l.stage==='read'&&/timed out/.test(l.detail)));assert.equal(personalityWrites(p).length,1);
p=await run('Unanswered write IPC times out without retries',{personality:[2,2],personalityWriteHang:'AC',fastTimeouts:true,expectedPersonality:[2,1]},null,'ensureYemanScheme');
assert(p.logs.some(l=>l.side==='AC'&&l.stage==='write'&&/timed out/.test(l.detail)));assert.equal(personalityWrites(p).length,2);
p=await run('Logging failure cannot fail recovery',{personality:[2,2],logFailure:true},null,'ensureYemanScheme');assert.equal(personalityReads(p).length,2);
p=await run('Unanswered log delivery does not delay repair',{personality:[2,2],logHang:true,fastTimeouts:true},null,'ensureYemanScheme');assert.equal(p.logs.length,2);
p=await run('Personality repair does not attempt an extra activation',{personality:[2,2],activationFailure:YM},null,'ensureYemanScheme');assert.equal(p.calls.some(c=>c[0]==='/setactive'),false);
p=await run('Automatic recovery continues after a personality failure',{personality:[2,1],personalityWriteFailure:'AC',expectedPersonality:[2,1]},null,'ensureRememberedYemanSchemeActive');assert.equal(personalityWrites(p).length,1);
p=await run('Existing automatic guard repairs personality',{personality:[2,2]},null,'ensureRememberedYemanSchemeActive');assert.equal(personalityWrites(p).length,2);
p=await run('Startup and power-event reconciliation repairs personality',{personality:[2,2]},null,'reconcileRememberedPowerScheme');assert.equal(personalityWrites(p).length,2);
p=await run('Switching to YMCC only uses the original activation',{active:B,personality:[2,2]},null,'switchScheme');assert.deepEqual(p.calls.filter(c=>c[0]==='/setactive'),[['/setactive',YM]]);
p=await run('Manual Windows scheme remains owned by the user',{active:B,personality:[2,2],settings:{schemaVersion:1,power:{scheme:{version:2,guid:YM,name:'YeMan',mode:'manual',selectedGuid:B,remembered:true}}}},null,'reconcileRememberedPowerScheme');assert.equal(personalityWrites(p).length,0);
let f=await run('Reported machine: two Balanced names with custom GUIDs');
assert.deepEqual(f.calls.filter(c=>c[0]==='/setactive'),[['/setactive',A],['/setactive',YM]]);
assert.equal(f.calls.some(c=>c[0]==='/setactive'&&c[1]===BAL),false);
const boundRebuild=await run('Manual rebuild binds fallback, delete, import, both repairs and final activation',{personality:[2,2]});
const boundWrites=boundRebuild.ipc.filter(({cmd,args})=>cmd==='shell.run'&&['/setactive','/delete','/import','/setacvalueindex','/setdcvalueindex'].includes(args.args[0]));
assert.equal(boundWrites.length,6);
for(const {args} of boundWrites)assert.deepEqual([args.expectedPowerGeneration,args.expectedPowerSuspendSerial,args.expectedPowerNotificationSequence,args.expectedPowerPublicationRevision],[boundRebuild.power.generation,boundRebuild.power.suspendSerial,boundRebuild.power.observedNotificationSequence,boundRebuild.power.publicationRevision]);
const refusedDelete=await run('Renewed Ready with unchanged power tuple cannot execute queued deletion',{renewReadyBeforeVerb:'/delete'},/original power publication expired/);
assert(refusedDelete.plans.has(YM));assert.equal(refusedDelete.active,A);assert(!refusedDelete.calls.some(c=>c[0]==='/import'));
const refusedImport=await run('After committed deletion renewed Ready refuses the queued import without replay',{renewReadyBeforeVerb:'/import'},/original power publication expired/);
assert(!refusedImport.plans.has(YM));assert.equal(refusedImport.active,A);assert.equal(refusedImport.calls.filter(c=>c[0]==='/import').length,1);
f=await run('Localized list and uppercase GUIDs', {listText:'电源方案 GUID: '+A.toUpperCase()+' (平衡)\n电源方案 GUID: '+B+' (平衡)\n电源方案 GUID: '+YM+' (野蛮系统优化电源V20) *'});
assert.equal(f.calls.find(c=>c[0]==='/setactive')[1],A);
f=await run('Existing standard Balanced may serve as transition', {plans:new Set([YM,BAL,A])});assert.equal(f.calls.find(c=>c[0]==='/setactive')[1],BAL);
f=await run('Already active custom plan avoids an extra switch', {active:B});assert.deepEqual(f.calls.filter(c=>c[0]==='/setactive'),[['/setactive',YM]]);
f=await run('Stale list candidate is rechecked', {plans:new Set([B,YM]),listText:'GUID: '+A+'\nGUID: '+B+'\nGUID: '+YM});assert.equal(f.calls.find(c=>c[0]==='/setactive')[1],B);
f=await run('Overlay GUIDs cannot be a rebuild fallback', {plans:new Set([YM,'961cc777-2547-4f9d-8174-7d86181b8a7a',B])});assert.equal(f.calls.find(c=>c[0]==='/setactive')[1],B);
const ANY='01234567-89ab-cdef-0123-456789abcdef';
f=await run('Any existing scheme works without standard or reported GUIDs',{plans:new Set([YM,ANY])});assert.equal(f.calls.find(c=>c[0]==='/setactive')[1],ANY);
f=await run('First activation denied retries the next existing scheme',{activationFailure:A});assert.deepEqual(f.calls.filter(c=>c[0]==='/setactive'),[['/setactive',A],['/setactive',B],['/setactive',YM]]);
f=await run('Wrong first activation readback retries the next scheme',{activationIgnored:A});assert.equal(f.calls.filter(c=>c[0]==='/setactive')[1][1],B);
f=await run('Missing YM.pow preserves plans before any switch', {hasPow:false},/YM\.pow/);assert.equal(f.calls.length,0);assert(f.plans.has(YM));
f=await run('Only YMCC exists: stop before deletion', {plans:new Set([YM])},/临时电源方案/);assert.equal(f.calls.some(c=>c[0]==='/delete'),false);assert(f.plans.has(YM));
f=await run('List failure stops before deletion', {listFailure:true},/list denied/);assert(f.plans.has(YM));
f=await run('All candidates denied stop before deletion', {activationFailure:[A,B]},/access denied/);assert(f.plans.has(YM));assert.equal(f.calls.some(c=>c[0]==='/delete'),false);
f=await run('All candidates have wrong activation readback', {activationIgnored:[A,B]},/切换未生效/);assert(f.plans.has(YM));assert.equal(f.calls.some(c=>c[0]==='/delete'),false);
f=await run('Deletion failure is visible and keeps original YMCC', {deleteFailure:true},/delete denied/);assert(f.plans.has(YM));
f=await run('Successful deletion command without deletion is rejected',{deleteIgnored:true},/旧方案仍然存在/);assert(f.plans.has(YM));assert.equal(f.calls.some(c=>c[0]==='/import'),false);
f=await run('Import failure keeps the existing fallback usable', {importFailure:true},/import denied/);assert.equal(f.active,A);assert(f.plans.has(A));
f=await run('Import success without scheme readback is rejected',{importIgnored:true},/导入后仍未/);assert.equal(f.active,A);assert(!f.plans.has(YM));
f=await run('Activation of rebuilt YMCC failure is visible', {activationFailure:YM},/access denied/);assert.equal(f.active,A);assert(f.plans.has(YM));
f=await run('Rebuilt YMCC final readback prevents false success',{activationIgnored:YM},/激活未生效/);assert.equal(f.active,A);assert.equal(f.settings.power,undefined);
f=await run('Reset with already missing YMCC skips deletion and transition',{plans:new Set([A,B]),active:A});assert.equal(f.calls.some(c=>c[0]==='/delete'||c[0]==='/list'),false);assert.deepEqual(f.calls.filter(c=>c[0]==='/setactive'),[['/setactive',YM]]);
f=await run('Missing recovery imports only fixed YMCC',{plans:new Set([A,B]),active:A},null,'ensureYemanScheme');
f=await run('Existing YMCC recovery is a no-op even without YM.pow',{hasPow:false,active:B},null,'ensureYemanScheme');assert.deepEqual(f.calls,[['/query',YM]]);
f=await run('Missing recovery without YM.pow preserves other schemes',{plans:new Set([A,B]),active:A,hasPow:false},/YM\.pow/,'ensureYemanScheme');assert.equal(f.calls.some(c=>c[0]==='/import'),false);
f=await run('Missing recovery import denied is visible',{plans:new Set([A,B]),active:A,importFailure:true},/import denied/,'ensureYemanScheme');assert.equal(f.active,A);
f=await run('Missing recovery rejects silent failed import',{plans:new Set([A,B]),active:A,importIgnored:true},/导入后仍未/,'ensureYemanScheme');assert.equal(f.active,A);
f=await run('Selecting missing YMCC restores and activates fixed GUID',{plans:new Set([A,B]),active:A},null,'switchScheme');assert.deepEqual(f.calls.filter(c=>c[0]==='/setactive'),[['/setactive',YM]]);
f=await run('Selecting restored YMCC reports activation denied',{plans:new Set([A,B]),active:A,activationFailure:YM},/access denied/,'switchScheme');assert.equal(f.active,A);assert.equal(f.settings.power,undefined);
f=await run('Selecting restored YMCC checks final activation before remembering',{plans:new Set([A,B]),active:A,activationIgnored:YM},/切换电源方案后基方案未生效/,'switchScheme');assert.equal(f.settings.power,undefined);
f=await run('Automatic missing recovery uses the same fixed GUID',{plans:new Set([A,B]),active:A},null,'ensureRememberedYemanSchemeActive');assert.equal(f.settings.power.scheme.mode,'auto');
f=await run('Automatic existing YMCC does not import extra schemes',{},null,'ensureRememberedYemanSchemeActive');assert.equal(f.calls.some(c=>c[0]==='/import'||c[0]==='/setactive'),false);
await run('A failed reset does not poison subsequent queue entries');
f=await run('Automatic reset retains automatic mode',{mode:'auto'});assert.equal(f.settings.power.scheme.mode,'auto');
// Extend this same consumer; the original cases/assertions above remain unchanged.
const originalCaseCount=tests.length;
const schemeRequests=f=>f.ipc.filter(i=>i.cmd==='power.schemeExists');
async function checkExists(name,options,check){
 const f=resetFixture({nativeSchemeExists:true,nativeSetActiveScheme:true,...options});
 yeman.setPowerControlDir(f.directory);
 const beforeSettings=JSON.stringify(f.settings),beforePersonality=[...f.personality];
 const details=await check(f);
 assert.deepEqual(f.calls.filter(c=>c[0]!=='/query'),[],name+' no CLI writes');
 assert(f.ipc.every(i=>i.cmd==='power.schemeExists'||i.cmd==='shell.run'||i.cmd==='fs.exists'),name+' no activation/registry/settings writes');
 assert.equal(JSON.stringify(f.settings),beforeSettings);assert.deepEqual(f.personality,beforePersonality);
 const expectedTimers=f.ipc.filter(i=>i.cmd==='power.schemeExists'||i.cmd==='shell.run').map(i=>i.cmd==='power.schemeExists'?5000:i.args.timeoutMs+5000);
 assert.deepEqual(f.timerMs,expectedTimers,name+' existence IPC is bounded to 5000ms; old CLI keeps its original timeout');
 tests.push({name,action:'schemeExists',pass:true,calls:f.calls,ipc:f.ipc,timerMs:f.timerMs,details});return f;
}
for(const present of [true,false])await checkExists('Native '+(present?'present':'absent')+' is a fresh boolean on repeated reads',{plans:new Set(present?[YM]:[])},async f=>{
 for(let i=0;i<2;i++)assert.equal(await yeman.schemeExists(YM),present);
 assert.equal(schemeRequests(f).length,2);assert.deepEqual(f.calls,[]);return {present,requests:2};
});
await checkExists('Same GUID delete-create ABA never reuses presence',{},async f=>{
 const values=[await yeman.schemeExists(YM)];f.plans.delete(YM);values.push(await yeman.schemeExists(YM));f.plans.add(YM);values.push(await yeman.schemeExists(YM));
 assert.deepEqual(values,[true,false,true]);assert.equal(schemeRequests(f).length,3);assert.deepEqual(f.calls,[]);return {values};
});
await checkExists('Alternate GUIDs do not share a global presence cache',{plans:new Set([A])},async f=>{
 const guids=[A,B,A,B],values=[];for(const guid of guids)values.push(await yeman.schemeExists(guid));
 assert.deepEqual(values,[true,false,true,false]);assert.deepEqual(schemeRequests(f).map(i=>i.args.scheme),guids);assert.deepEqual(f.calls,[]);return {guids,values};
});
await checkExists('SCHEME_CURRENT is forwarded and freshly queried after current changes',{active:A,plans:new Set([A])},async f=>{
 const values=[await yeman.schemeExists('sChEmE_CuRrEnT')];f.active=B;values.push(await yeman.schemeExists('sChEmE_CuRrEnT'));
 assert.deepEqual(values,[true,false]);assert.deepEqual(schemeRequests(f).map(i=>i.args.scheme),['sChEmE_CuRrEnT','sChEmE_CuRrEnT']);assert.deepEqual(f.calls,[]);return {values,scope:'frontend forwarding only, not native alias implementation'};
});
const forwarded=[
 [YM,true],[YM.toUpperCase(),true],['{'+YM+'}',true],['{'+YM.toUpperCase()+'}',true],
 ['SCHEME_CURRENT',true],['sChEmE_bAlAnCeD',true],['SCHEME_MIN',true],['scheme_max',true],
 ['',false],['not-a-guid',false],['SCHEME_UNKNOWN',false],[YM.slice(0,-1),false],['{'+YM,false],[' '+YM,false],
];
await checkExists('GUID braces case aliases and invalid strings are forwarded unchanged',{},async f=>{
 for(const [scheme,exists] of forwarded){f.schemeExistsReceipt={ok:true,exists,code:0};assert.equal(await yeman.schemeExists(scheme),exists)}
 assert.deepEqual(schemeRequests(f).map(i=>i.args),forwarded.map(([scheme])=>({scheme})));assert.deepEqual(f.calls,[]);
 return {forwarded,scope:'frontend accepts successful native booleans; native parsing is tested separately'};
});
for(const message of ['unknown: power.schemeExists','unknown command: power.schemeExists','UnKnOwN:POWER.SCHEMEEXISTS','unknown command:\tpower.schemeExists']){
 await checkExists('Only explicit unknown permits CLI: '+JSON.stringify(message),{schemeExistsError:message,plans:new Set([YM])},async f=>{
  assert.equal(await yeman.schemeExists(YM),true);f.plans.delete(YM);assert.equal(await yeman.schemeExists(YM),false);
  assert.deepEqual(f.calls,[['/query',YM],['/query',YM]]);assert.equal(schemeRequests(f).length,2);return {message,present:true,absent:false,legacyNonzeroRemainsFalse:true};
 });
}
await checkExists('An old-shell fallback is not cached across later native errors',{schemeExistsError:'unknown: power.schemeExists'},async f=>{
 assert.equal(await yeman.schemeExists(YM),true);f.schemeExistsError='access denied';await assert.rejects(yeman.schemeExists(YM),/access denied/);
 assert.deepEqual(f.calls,[['/query',YM]]);delete f.schemeExistsError;assert.equal(await yeman.schemeExists(YM),true);
 assert.equal(schemeRequests(f).length,3);assert.equal(f.calls.length,1);return {nativeRequests:3,cliRequests:1};
});
const failures=[
 ['operation denied',{schemeExistsReceipt:{ok:false,exists:false,code:5}},/读取电源方案失败：5/],
 ['maximum unsigned DWORD error',{schemeExistsReceipt:{ok:false,exists:false,code:4294967295}},/读取电源方案失败：4294967295/],
 ['IPC denied',{schemeExistsError:'access denied'},/access denied/],
 ['native schema error',{schemeExistsError:'invalid power.schemeExists args'},/invalid power\.schemeExists args/],
 ['unanswered native IPC',{schemeExistsHang:true,fastTimeouts:true},/timed out/],
];
for(const message of ['unknown: power.schemeExists extra','prefix unknown: power.schemeExists','unknown command: power.setActiveScheme','unknown: power.schemeExists.timeout','unknown power.schemeExists',' unknown: power.schemeExists','unknown: power.schemeExists '])failures.push(['non-exact unknown '+JSON.stringify(message),{schemeExistsError:message},null]);
for(const [label,receipt] of [
 ['null',null],['undefined',undefined],['boolean',true],['number',0],['string pretending unknown','unknown: power.schemeExists'],['array',[]],['missing fields',{}],
 ['missing exists',{ok:true,code:0}],['missing ok',{exists:true,code:0}],['missing code',{ok:true,exists:false}],
 ['nonboolean ok',{ok:1,exists:false,code:0}],['nonboolean exists',{ok:true,exists:0,code:0}],['string code',{ok:true,exists:false,code:'0'}],
 ['fractional code',{ok:true,exists:false,code:0.5}],['negative code',{ok:false,exists:false,code:-1}],['overflow code',{ok:false,exists:false,code:4294967296}],
 ['NaN code',{ok:false,exists:false,code:NaN}],['infinite code',{ok:false,exists:false,code:Infinity}],
])failures.push(['malformed '+label,{schemeExistsReceipt:receipt},/回执无效/]);
for(const receipt of [
 {ok:true,exists:true,code:5},{ok:true,exists:false,code:5},{ok:false,exists:true,code:5},{ok:false,exists:false,code:0},{ok:false,exists:true,code:0},
])failures.push(['contradiction '+JSON.stringify(receipt),{schemeExistsReceipt:receipt},/回执矛盾/]);
for(const [label,options,expected] of failures)await checkExists('Fail closed before writes: '+label,options,async f=>{
 const errors=[];
 for(const action of ['schemeExists','ensureYemanScheme','rebuildYemanScheme']){
  const active=f.active,plans=[...f.plans];let error;
  try{await yeman[action](action==='schemeExists'?YM:undefined)}catch(e){error=e}
  assert(error instanceof Error,label+' '+action+' must throw');if(expected)assert.match(error.message,expected);else assert.equal(error.message,options.schemeExistsError);
  assert.deepEqual(f.calls,[],label+' no CLI fallback/import/delete/write');assert.deepEqual([...f.plans],plans);assert.equal(f.active,active);
  errors.push({action,error:error.message});
 }
 assert.equal(schemeRequests(f).length,3);return {errors};
});
f=await run('Native present recovery does not spawn CLI query or activate',{nativeSchemeExists:true,nativeSetActiveScheme:true},null,'ensureYemanScheme');
assert.deepEqual(f.calls,[]);assert.equal(schemeRequests(f).length,1);assert.equal(personalityReads(f).length,2);
f=await run('Native absent recovery confirms imported fixed GUID freshly',{nativeSchemeExists:true,nativeSetActiveScheme:true,plans:new Set([A,B]),active:A},null,'ensureYemanScheme');
assert.deepEqual(f.calls,[['/import',f.directory+'\\YM.pow',YM]]);assert.deepEqual(f.schemeChecks.map(i=>i.exists),[false,true]);assert.equal(f.active,A);
f=await run('Native rebuild freshly observes fixed GUID present absent and present',{nativeSchemeExists:true,nativeSetActiveScheme:true});
assert.equal(f.calls.some(c=>c[0]==='/query'),false);
assert.deepEqual(f.schemeChecks.filter(i=>i.scheme===YM).map(i=>i.exists),[true,false,false,true]);
const resetVerbs=['/setactive','/delete','/import'];
const resetWrites=f=>f.ipc.filter(i=>i.cmd==='shell.run'&&resetVerbs.includes(i.args.args[0]));
assert.deepEqual(resetWrites(f).map(i=>i.args.args[0]),['/setactive','/delete','/import','/setactive']);
assert.deepEqual(resetWrites(f).filter(i=>i.args.args[0]==='/setactive').map(i=>i.args.args[1]),[A,YM]);
assert(resetWrites(f).every(i=>i.args.expectedPowerGeneration===f.power.generation&&i.args.expectedPowerNotificationSequence===f.power.observedNotificationSequence));
const interrupted=await run('Same generation wake after delete cannot continue the old reset',{wakeAfterDelete:true},/电源状态未确认或已变化/);
assert.deepEqual(interrupted.calls.filter(c=>resetVerbs.includes(c[0])),[['/setactive',A],['/delete',YM]]);
assert.equal(interrupted.active,A,'A usable fallback remains active after cancellation');
assert.equal(interrupted.settings.power,undefined,'Canceled reset is not recorded as completed');
const imported=await run('A new power generation after import cannot activate the old reset',{wakeAfterImport:true},/电源状态未确认或已变化/);
assert.deepEqual(resetWrites(imported).map(i=>i.args.args[0]),['/setactive','/delete','/import']);
assert(imported.plans.has(YM));assert.equal(imported.active,A);assert.equal(imported.settings.power,undefined);
const notReady={...readyPower(),phase:'resuming',hardwareWritesAllowed:false,notificationPending:true};
const denied=await run('Pending public notification prevents any scheme reset write',{power:notReady},/电源状态未确认或已变化/);
assert.equal(resetWrites(denied).length,0);assert(denied.plans.has(YM));assert.equal(denied.active,YM);
const absent=await run('Missing scheme recovery cannot import with a pending notification',{power:notReady,plans:new Set([A,B]),active:A},/电源状态未确认或已变化/,'ensureYemanScheme');
assert.equal(resetWrites(absent).length,0);assert(!absent.plans.has(YM));assert.equal(absent.active,A);
await new Promise(resolve=>realSetTimeout(resolve,25));
assert.equal(ownedTimers.size,0,'Every fixture-owned IPC timeout is cleared or expires, including no-reply cases');
const coverage={originalCases:originalCaseCount,addedCases:tests.length-originalCaseCount,forwardedArgumentSubcases:forwarded.length,failClosedReceiptSubcases:failures.length,failClosedConsumerInvocations:failures.length*3};
const flushWake=async()=>{for(let i=0;i<240;i++)await Promise.resolve();};
const manualScheme={version:2,mode:'manual',guid:YM,selectedGuid:A,name:'Fixture',remembered:true};
const wakeScheme=()=>yeman.reconcilePowerSchemeAfterWake();
async function wakeCase(name,options,run){
 const f=resetFixture({nativeSchemeExists:true,nativeSetActiveScheme:true,active:A,settings:{schemaVersion:1,power:{scheme:manualScheme}},power:{...readyPower(),suspendSerial:0},...options});
 yeman.setPowerControlDir(f.directory);
 const off=power.onSharedPowerLifecycle(()=>{});publishPower();
 const now=Date.now;Date.now=()=>now()+60000; // Expire the earlier rebuild cases' protection window.
 try{await run(f);}finally{Date.now=now;off();}
 tests.push({name,action:'reconcilePowerSchemeAfterWake',pass:true,calls:f.calls,ipc:f.ipc});
}
await wakeCase('Incomplete settings cannot start automatic scheme recovery',{
 incompleteBaseline:true,plans:new Set([A,B]),settings:{schemaVersion:1},
},async f=>{
 const original=structuredClone(f.settings);
 await assert.rejects(yeman.ensureRememberedYemanSchemeActive(),/\u5c1a\u672a\u8bfb\u53d6\u6709\u6548\u7684\u914d\u7f6e\u6587\u6863/);
 assert.deepEqual(f.settings,original);
 assert(!f.ipc.some(r=>r.cmd==='power.setActiveScheme'||r.cmd==='settings.write'));
 assert(!f.calls.some(c=>['/import','/setactive','/setacvalueindex','/setdcvalueindex'].includes(c[0])));
});
await wakeCase('Ordinary recovery without a supplied scope binds import, repair and native activation',{
 plans:new Set([A,B]),personality:[2,2],
},async f=>{
 const revision=f.power.publicationRevision;
 await yeman.ensureRememberedYemanSchemeActive();
 const payloads=f.ipc.filter(r=>r.cmd==='shell.run'&&['/import','/setacvalueindex','/setdcvalueindex'].includes(r.args.args[0]));
 assert.equal(payloads.length,3);assert(payloads.every(r=>r.args.expectedPowerPublicationRevision===revision));
 assert.equal(f.ipc.find(r=>r.cmd==='power.setActiveScheme').args.powerPublicationRevision,revision);
 assert.equal(f.settings.power.scheme.mode,'auto');
});
await wakeCase('Ordinary remembered restore does not replace the owner after expired publication admission',{
 plans:new Set([A,B]),renewReadyBeforeVerb:'/import',settings:{schemaVersion:1},
},async f=>{
 const initial=structuredClone(f.settings);
 const revision=f.power.publicationRevision;
 await assert.rejects(yeman.reconcileRememberedPowerScheme(),/original power publication expired/);
 const imports=f.ipc.filter(r=>r.cmd==='shell.run'&&r.args.args[0]==='/import');
 assert.equal(imports.length,1);assert.equal(imports[0].args.expectedPowerPublicationRevision,revision);
 assert.equal(f.active,A);assert(!f.plans.has(YM));
 assert.deepEqual(f.settings,initial,'Expired publication must preserve the complete settings document');
 assert.equal(f.ipc.some(r=>r.cmd==='settings.write'),false);
 assert(!f.ipc.some(r=>r.cmd==='power.setActiveScheme'||(r.cmd==='shell.run'&&r.args.args[0]==='/setactive')));
});
await wakeCase('Automatic wake cannot import into a renewed Ready publication with the same tuple',{
 plans:new Set([A,B]),renewReadyBeforeVerb:'/import',
},async f=>{
 const origin={...f.power};
 await assert.rejects(yeman.ensureRememberedYemanSchemeActive({current:()=>true,read:work=>work()}),/original power publication expired/);
 assert(!f.plans.has(YM));assert.equal(f.active,A);
 const imports=f.ipc.filter(r=>r.cmd==='shell.run'&&r.args.args[0]==='/import');
 assert.equal(imports.length,1);assert.equal(imports[0].args.expectedPowerPublicationRevision,origin.publicationRevision);
 assert.equal(f.power.observedNotificationSequence,origin.observedNotificationSequence);
 assert.equal(f.settings.power?.scheme?.mode,'manual','A failed import must not replace the original scheme owner');
 assert(!f.ipc.some(r=>r.cmd==='shell.run'&&r.args.args[0]==='/setactive'));
});
await wakeCase('Scoped remembered overlay activation and refresh carry the same original publication',{
 active:B,plans:new Set([A,B,YM,BAL]),expectWakeOverlay:true,
 settings:{schemaVersion:1,power:{scheme:{...manualScheme,guid:BAL,selectedGuid:BAL,selectedKey:'besteff'}}},
},async f=>{
 const scope=power.sharedPowerWriteScope(power.getSharedPowerLifecycle());
 assert.equal(await yeman.reconcileRememberedPowerScheme(()=>true,scope),'manual');
 const actual=f.ipc.find(r=>r.cmd==='power.setActiveScheme').args;
 const overlay=f.ipc.find(r=>r.cmd==='shell.run'&&r.args.args[0]==='/overlaysetactive').args;
 assert.deepEqual(actual.powerScope,scope);
 assert.equal(actual.powerPublicationRevision,f.power.publicationRevision);
 assert.deepEqual([overlay.expectedPowerGeneration,overlay.expectedPowerSuspendSerial,overlay.expectedPowerNotificationSequence],scope);
 assert.equal(overlay.expectedPowerPublicationRevision,actual.powerPublicationRevision);
});
await wakeCase('Explicit selection queued behind old work cannot borrow same-tuple Ready',{},async f=>{
 let held;
 f.deferReply=(request,result)=>{if(!held&&request.cmd==='power.activeScheme'){held={id:request.id,result};return true;}return false;};
 const blocker=yeman.reconcileRememberedPowerScheme();
 const blocked=assert.rejects(blocker,/request retired/);
 await flushWake();assert(held);
 const selected=yeman.switchScheme('yeman');
 const outcome=assert.rejects(selected,/电源方案请求已失效/);
 try{
  changePower({hardwareWritesAllowed:false});changePower({hardwareWritesAllowed:true});
  await blocked;await outcome;
  deliver(held.id,held.result);await flushWake();
  assert(!f.ipc.some(r=>r.cmd==='power.setActiveScheme'));assert.deepEqual(f.calls,[]);
 }finally{deliver(held.id,held.result);await Promise.allSettled([blocker,selected]);}
});
await wakeCase('Explicit overlay cannot borrow renewed Ready after the base plan has committed',{
 active:B,plans:new Set([A,B,YM,BAL]),expectWakeOverlay:true,renewReadyBeforeVerb:'/overlaysetactive',
},async f=>{
 const revision=f.power.publicationRevision;
 await assert.rejects(yeman.switchScheme('bal'),/original power publication expired/);
 assert.equal(f.active,BAL);
 const activation=f.ipc.find(r=>r.cmd==='power.setActiveScheme');
 const overlays=f.ipc.filter(r=>r.cmd==='shell.run'&&r.args.args[0]==='/overlaysetactive');
 assert.equal(activation.args.powerPublicationRevision,revision);
 assert.equal(overlays.length,1);assert.equal(overlays[0].args.expectedPowerPublicationRevision,revision);
 assert.equal(f.settings.power.scheme.selectedGuid,A);
});
await wakeCase('Explicit selection cannot remember its scheme after a publication-only change during final readback',{
 active:B,plans:new Set([A,B,YM,BAL]),expectWakeOverlay:true,
},async f=>{
 let held,reads=0;
 stampSettingsBaseline(f.settings);
 f.deferReply=(request,result)=>{if(request.cmd==='power.activeScheme'&&++reads===2){held={id:request.id,result};return true;}return false;};
 const old=yeman.switchScheme('bal').then(()=>null,error=>error);
 await flushWake();assert(held);
 const prior=structuredClone(f.settings);
 changePower({});
 deliver(held.id,held.result);
 assert.match((await old)?.message??'',/电源方案请求已失效/);
 assert.deepEqual(f.settings,prior);
 assert.equal(f.active,BAL,'Retiring a receipt does not roll back a completed activation');
 await yeman.switchScheme('bal');
 assert.equal(f.settings.power.scheme.selectedKey,'bal');
});
await wakeCase('Explicit schedule selection keeps the submitted permit through scheme memory commit',{
 active:B,plans:new Set([A,B,YM,BAL]),expectWakeOverlay:true,
 renewReadyAtSettingsWrite:(f,next)=>f.active===BAL&&next.power?.scheme?.selectedKey==='bal',
},async f=>{
 stampSettingsBaseline(f.settings);
 await flushWake();
 const expired=power.captureSharedPowerPublicationPermit();assert(expired);
 changePower({});
 await assert.rejects(yeman.ensureSelectedPowerScheme('bal',undefined,undefined,expired),/公共电源准入/);
 assert.equal(f.active,B);
 assert(!f.ipc.some(r=>r.cmd==='power.setActiveScheme'));
 const submitted=power.captureSharedPowerPublicationPermit();assert(submitted);
 await assert.rejects(yeman.ensureSelectedPowerScheme('bal',undefined,undefined,submitted),/电源/);
 assert.equal(f.active,BAL);
 assert(f.settingsBeforeRenewal);
 assert.deepEqual(f.settings,f.settingsBeforeRenewal);
 assert.equal(f.renewedSettingsRequest.powerPublicationRevision,submitted.wire.powerPublicationRevision);
 assert.deepEqual(f.renewedSettingsRequest.powerScope,submitted.wire.powerScope);
 const current=power.captureSharedPowerPublicationPermit();assert(current);
 await yeman.ensureSelectedPowerScheme('bal',undefined,undefined,current);
 assert.equal(f.settings.power.scheme.selectedKey,'bal');
});
await wakeCase('Unscoped scheduled selection uses one publication for both base and overlay',{
 active:B,plans:new Set([A,B,YM,BAL]),expectWakeOverlay:true,
},async f=>{
 await yeman.ensureSelectedPowerScheme('bal');
 const activation=f.ipc.find(r=>r.cmd==='power.setActiveScheme').args;
 const overlay=f.ipc.find(r=>r.cmd==='shell.run'&&r.args.args[0]==='/overlaysetactive').args;
 assert.equal(activation.powerPublicationRevision,f.power.publicationRevision);
 assert.equal(overlay.expectedPowerPublicationRevision,activation.powerPublicationRevision);
 assert.deepEqual([overlay.expectedPowerGeneration,overlay.expectedPowerSuspendSerial,overlay.expectedPowerNotificationSequence],activation.powerScope);
});
for(const reentrant of ['publication',false,true])await wakeCase(reentrant==='publication'?'publication renewal alone retires the original active read':reentrant?'nested same scope Ready releases an old active scheme read':'same generation Ready releases an old active scheme read before its reply',{},async f=>{
 let held;let attempts=0;let first,second;
 let armed=false;
 const off=power.onSharedPowerLifecycle(state=>{
  if(armed&&!state.hardwareWritesAllowed){armed=false;changePower({hardwareWritesAllowed:true});}
 });
 f.deferReply=(r,result)=>{if(r.cmd==='power.activeScheme'&&++attempts===1){held={id:r.id,result};return true;}return false;};
 const old=wakeScheme().then(result=>{first=result;});
 try{
  await flushWake();assert(held);assert.equal(first,undefined);
  if(reentrant==='publication'){
   const before=power.getSharedPowerLifecycle();
   changePower({});await flushWake();
   const after=power.getSharedPowerLifecycle();
   assert.equal(after.admissionRevision,before.admissionRevision);
   assert.equal(after.observedNotificationSequence,before.observedNotificationSequence);
   assert.notEqual(after.publicationRevision,before.publicationRevision);
   assert.equal(first,'retry-on-ready');
  }else
  if(reentrant){
   const before=power.getSharedPowerLifecycle();
   armed=true;changePower({hardwareWritesAllowed:false});
   const after=power.getSharedPowerLifecycle();
   assert.equal(armed,false);assert.equal(after.observedNotificationSequence,before.observedNotificationSequence);
   assert.equal(after.admissionRevision,before.admissionRevision+1);
  }else changePower({observedNotificationSequence:f.power.observedNotificationSequence+1});
  const next=wakeScheme().then(result=>{second=result;});await flushWake();
  assert.equal(second,'manual','successor must finish before the old read returns');
  assert.equal(first,'retry-on-ready');assert.equal(attempts,2);assert.deepEqual(f.calls,[]);
  deliver(held.id,B);await Promise.all([old,next]);assert.deepEqual(f.calls,[]);
 }finally{off();if(held)deliver(held.id,held.result);await old;}
});
for(const activated of [false,true])await wakeCase(activated?'selected manual scheme releases a retired read after activation':'selected manual scheme releases a retired active scheme read',{
 active:activated?B:BAL,plans:new Set([A,B,YM,BAL]),settings:{schemaVersion:1,power:{scheme:{...manualScheme,guid:BAL,selectedGuid:BAL,selectedKey:'bal'}}},
},async f=>{
 let held,first,second,next;
 if(activated)f.expectedScope=power.sharedPowerWriteScope(power.getSharedPowerLifecycle());
 let reads=0;
 f.deferReply=(r,result)=>{if(r.cmd==='power.activeScheme'&&++reads===(activated?2:1)){held={id:r.id,result};return true;}return false;};
 const controller=new AbortController();
 const selected=yeman.ensureSelectedPowerScheme('bal',async()=>!controller.signal.aborted,{
  async read(work){
   if(controller.signal.aborted)throw Error('selected scheme read retired');
   let abort;
   const retired=new Promise((_,reject)=>{abort=()=>reject(Error('selected scheme read retired'));});
   controller.signal.addEventListener('abort',abort,{once:true});
   try{return await Promise.race([work(controller.signal),retired]);}
   finally{controller.signal.removeEventListener('abort',abort);}
  },
 }).then(()=>{first='settled';},error=>{first=error.message;});
 try{
  await flushWake();assert(held);assert.equal(first,undefined);
  assert.equal(f.active,BAL);
  const activations=()=>f.ipc.filter(r=>r.cmd==='power.setActiveScheme');
  assert.equal(activations().length,Number(activated));
  const calls=structuredClone(f.calls), settings=structuredClone(f.settings);
  changePower({observedNotificationSequence:f.power.observedNotificationSequence+1});
  assert.equal(power.getSharedPowerLifecycle()?.observedNotificationSequence,f.power.observedNotificationSequence);
  controller.abort();
  next=yeman.ensureSelectedPowerScheme('bal').then(()=>{second='settled';});
  await flushWake();
  assert.match(first??'',/selected scheme read retired|电源方案请求已失效/,'the old active scheme read must release the queue');
  assert.equal(second,'settled');assert.equal(reads,activated?3:2);assert.deepEqual(f.calls,calls);
  deliver(held.id,held.result);await flushWake();
  assert.deepEqual(f.calls,calls);assert.deepEqual(f.settings,settings);assert.equal(activations().length,Number(activated));
 }finally{if(held)deliver(held.id,held.result);await selected;await next;}
});
await wakeCase('selected scheme activation is denied when Native has a newer boundary than the renderer',{
 active:B,plans:new Set([A,B,YM,BAL]),settings:{schemaVersion:1,power:{scheme:{...manualScheme,guid:BAL,selectedGuid:BAL,selectedKey:'bal'}}},
},async f=>{
 f.nativeActivationScope=[f.power.generation,f.power.suspendSerial+1,f.power.observedNotificationSequence+1];
 // A legacy unscoped request still passes the generic Ready gate. Only the
 // submitted scope distinguishes this already queued request from a new one.
 await assert.rejects(yeman.ensureSelectedPowerScheme('bal',async()=>true,{read:work=>work()}), /power policy write scope expired/);
 assert.equal(f.active,B);
 assert.deepEqual(f.calls,[]);
});
await wakeCase('selected scheme cannot borrow a reopened admission with the same Native scope',{
 active:B,plans:new Set([A,B,YM,BAL]),settings:{schemaVersion:1,power:{scheme:{...manualScheme,guid:BAL,selectedGuid:BAL,selectedKey:'bal'}}},
},async f=>{
 let held;
 f.deferReply=(r,result)=>{if(r.cmd==='power.activeScheme'&&!held){held={id:r.id,result};return true;}return false;};
 const origin=power.getSharedPowerLifecycle();
 const read={read:work=>work()};
 const old=yeman.ensureSelectedPowerScheme('bal',async()=>true,read).then(()=>null,error=>error);
 let next;
 try{
  await flushWake();assert(held);
  changePower({hardwareWritesAllowed:false});
  changePower({hardwareWritesAllowed:true});
  const current=power.getSharedPowerLifecycle();
  const scope=power.sharedPowerWriteScope(current);
  assert.deepEqual(scope,power.sharedPowerWriteScope(origin));
  assert.equal(current.admissionRevision,origin.admissionRevision+1);
  f.expectedScope=scope;
  f.nativeActivationScope=scope;
  assert(!f.ipc.some(row=>row.cmd==='power.setActiveScheme'));
  let completed=false;
  next=yeman.ensureSelectedPowerScheme('bal',async()=>true,read).then(()=>{completed=true;});
  await flushWake();
  assert.equal(completed,true,'the new request must finish while the old read is still held');
  assert.match((await old)?.message??'',/电源方案请求已失效/);
  assert.equal(f.active,BAL);
  deliver(held.id,held.result);
  await flushWake();
  assert.equal(f.ipc.filter(row=>row.cmd==='power.setActiveScheme').length,1);
 }finally{if(held)deliver(held.id,held.result);await Promise.allSettled([old,next]);}
});
await wakeCase('scoped ordinary reconciliation releases a retired active scheme read',{},async f=>{
 let held,old,next;
 f.deferReply=(r,result)=>{if(!held&&r.cmd==='power.activeScheme'){held={id:r.id,result};return true;}return false;};
 const scope=()=>power.sharedPowerWriteScope(power.getSharedPowerLifecycle());
 try{
  old=yeman.reconcileRememberedPowerScheme(()=>true,scope()).then(()=>null,error=>error);
  await flushWake();assert(held);
  changePower({observedNotificationSequence:f.power.observedNotificationSequence+1});
  let result;
  next=yeman.reconcileRememberedPowerScheme(()=>true,scope()).then(value=>{result=value;});
  await flushWake();
  assert.equal(result,'manual','ordinary Ready work must finish before the retired read returns');
  assert.match((await old)?.message??'',/request retired/);
  deliver(held.id,B);await flushWake();
  assert.equal(f.active,A);assert.deepEqual(f.calls,[]);
 }finally{if(held)deliver(held.id,held.result);await Promise.allSettled([old,next]);}
});
await wakeCase('scoped ordinary reconciliation waits for an issued activation', {active:B},async f=>{
 let held,old,next;
 const scope=()=>power.sharedPowerWriteScope(power.getSharedPowerLifecycle());
 f.expectedScope=scope();
 f.deferReply=(r,result)=>{if(!held&&r.cmd==='power.setActiveScheme'){held={id:r.id,result};return true;}return false;};
 try{
  let retired,completed;
  old=yeman.reconcileRememberedPowerScheme(()=>true,scope()).then(()=>null,error=>{retired=error;});
  await flushWake();assert(held);assert.equal(f.active,A);
  changePower({observedNotificationSequence:f.power.observedNotificationSequence+1});
  next=yeman.reconcileRememberedPowerScheme(()=>true,scope()).then(value=>{completed=value;});
  await flushWake();assert.equal(retired,undefined);assert.equal(completed,undefined);
  deliver(held.id,held.result);await Promise.all([old,next]);
  assert.equal(retired?.message,'电源方案请求已失效','Activation must recheck selection ownership after its native receipt');
  assert.equal(completed,'manual');
  assert.equal(f.ipc.filter(row=>row.cmd==='power.setActiveScheme').length,1);
 }finally{if(held)deliver(held.id,held.result);await Promise.allSettled([old,next]);}
});
await wakeCase('same generation Ready preserves settlement of an issued scheme activation',{active:B},async f=>{
 let held,first,second;
 f.deferReply=(r,result)=>{if(!held&&(r.cmd==='power.setActiveScheme'||(r.cmd==='shell.run'&&r.args.args[0]==='/setactive'))){held={id:r.id,result};return true;}return false;};
 const old=wakeScheme().then(result=>{first=result;});
 try{
  await flushWake();assert(held);assert.equal(f.active,A);
  changePower({observedNotificationSequence:f.power.observedNotificationSequence+1});
  assert.equal(power.getSharedPowerLifecycle()?.observedNotificationSequence,f.power.observedNotificationSequence,'activation control must publish a newer public sequence');
  const next=wakeScheme().then(result=>{second=result;});await flushWake();
  assert.equal(first,undefined);assert.equal(second,undefined,'successor must wait for an issued write receipt');
  deliver(held.id,held.result);await Promise.all([old,next]);
  assert.equal(first,'unconfirmed');assert.equal(second,'manual');
  const activations=f.ipc.filter(r=>r.cmd==='power.setActiveScheme'||(r.cmd==='shell.run'&&r.args.args[0]==='/setactive'));
  assert.equal(activations.length,1);
  assert.equal(activations[0].args.expectedPowerGeneration,f.power.generation);
  assert.equal(activations[0].args.expectedPowerNotificationSequence,f.power.observedNotificationSequence-1);
  assert.equal(activations[0].args.expectedPowerSuspendSerial,0);
 }finally{if(held)deliver(held.id,held.result);await old;}
});
await wakeCase('revoking a DC scheme read does not release its issued AC write',{
 active:YM,personality:[2,1],settings:{schemaVersion:1,power:{scheme:{...manualScheme,mode:'auto',selectedGuid:undefined}}},
},async f=>{
 let read,write,first,second;
 f.deferReply=(r,result)=>{
  if(!read&&r.cmd==='registry.read'&&r.args.name==='DCSettingIndex'){read={id:r.id,result};return true;}
  if(!write&&r.cmd==='shell.run'&&r.args.args[0]==='/setacvalueindex'){write={id:r.id,result};return true;}
  return false;
 };
 const old=wakeScheme().then(result=>{first=result;});
 try{
  await flushWake();assert(read&&write);assert.deepEqual(f.personality,[1,1]);
  changePower({suspendSerial:1});
  const next=wakeScheme().then(result=>{second=result;});await flushWake();
  assert.equal(first,undefined);assert.equal(second,undefined);
  assert.equal(personalityReads(f).length,2,'the successor must not pass the pending write');
  deliver(write.id,write.result);await Promise.all([old,next]);
  assert.equal(first,'unconfirmed');assert.equal(second,'auto');
  assert.equal(personalityReads(f).length,4);
  deliver(read.id,2);await flushWake();
  assert.equal(personalityWrites(f).length,1,'the retired DC read cannot dispatch with its late result');
 }finally{if(write)deliver(write.id,write.result);if(read)deliver(read.id,read.result);await old;}
});
await wakeCase('automatic wake scheme loses a queued request before it touches the plan',{power:{...readyPower(),suspendSerial:2}},async f=>{
 let held;
 f.deferReply=(r,result)=>{if(!held&&r.cmd==='power.activeScheme'){held={id:r.id,result};return true;}return false;};
 const blocker=yeman.reconcileRememberedPowerScheme();
 const blocked=assert.rejects(blocker,/request retired/);
 let old;
 try{
  const handoff=()=>new Promise(resolve=>setImmediate(resolve));
  await handoff();assert(held);
  const sequence=power.getSharedPowerLifecycle()?.observedNotificationSequence;
  assert.equal(sequence,f.power.observedNotificationSequence,'Automatic request needs its own published Ready');
  const current=()=>power.getSharedPowerLifecycle()?.observedNotificationSequence===sequence;
  let outcome;
  old=yeman.ensureRememberedYemanSchemeActive({
   current,
   read:work=>work(),
  }).then(()=>{outcome=null;},error=>{outcome=error;});
  changePower({observedNotificationSequence:sequence+1});
  await handoff();
  assert.equal(power.getSharedPowerLifecycle()?.observedNotificationSequence,sequence+1);
  await blocked;
  deliver(held.id,held.result);
  await old;assert.match(outcome?.message??'',/request retired/);
  assert.equal(f.active,A);
  assert.equal(f.settings.power.scheme.mode,'manual');
  assert.equal(resetWrites(f).length,0);
  assert.equal(personalityReads(f).length,0);
  await yeman.ensureRememberedYemanSchemeActive({current:()=>true,read:work=>work()});
  assert.equal(f.active,YM);
  assert.equal(f.settings.power.scheme.mode,'auto');
  const activation=f.ipc.filter(r=>r.cmd==='shell.run'&&r.args.args[0]==='/setactive');
  assert.equal(activation.length,1);
  assert.equal(activation[0].args.expectedPowerNotificationSequence,sequence+1);
  assert.equal(activation[0].args.expectedPowerSuspendSerial,2);
 }finally{if(held)deliver(held.id,held.result);await Promise.allSettled([blocker,blocked,old]);}
});
for(const writing of [false,true])await wakeCase(writing?'automatic wake preserves settlement of an issued import':'automatic wake releases a retired missing-scheme read',{
 plans:new Set([A,B]),power:{...readyPower(),suspendSerial:2},
},async f=>{
 let held,first,second,next;
 const request=()=>yeman.ensureRememberedYemanSchemeActive({current:()=>true,read:work=>work()});
 const imports=()=>f.calls.filter(c=>c[0]==='/import').length;
 const activations=()=>f.calls.filter(c=>c[0]==='/setactive');
 const arm=writing?'issued import':'missing-scheme read';
 const retired='Wake power scheme request retired';
 f.deferReply=(r,result)=>{
  if(!held&&(writing?r.cmd==='shell.run'&&r.args.args[0]==='/import':r.cmd==='power.schemeExists')){
   held={id:r.id,result};return true;
  }
  return false;
 };
 const old=request().then(()=>{first='completed';},error=>{first=error.message;});
 try{
  await flushWake();assert(held);assert.equal(imports(),Number(writing));
  changePower({});await flushWake();assert.equal(first,writing?undefined:retired,'retire reads immediately but wait for issued imports');
  changePower({hardwareWritesAllowed:false});
  changePower({hardwareWritesAllowed:true});
  next=request().then(()=>{second='completed';},error=>{second=error.message;});
  await flushWake();
  if(writing){
   assert.equal(first,undefined);assert.equal(second,undefined);
   assert.equal(f.ipc.filter(r=>r.cmd==='power.schemeExists').length,1,'no successor reads before import settlement');
   assert.equal(activations().length,0,'no activation before import settlement');
   deliver(held.id,held.result);await Promise.all([old,next]);
  }else{
   assert.equal(first,retired,'the old read must retire before its IPC reply');
   assert.equal(second,'completed','new Ready can recover before the old missing-scheme reply');
   deliver(held.id,held.result);await flushWake();
  }
  assert.equal(first,retired,arm+' must reject at the wake owner check');
  assert.equal(second,'completed');
  assert.equal(imports(),1);assert.equal(f.active,YM);
  assert.deepEqual(activations(),[['/setactive',YM]],arm+' must activate only once');
 }finally{if(held)deliver(held.id,held.result);await Promise.all([old,next]);}
});
{
 const controls=await import('./src/bridge/performanceControls.ts');
 const scope=[4,2,8],f=resetFixture({expectedScope:scope});
 const power={scope,publication:f.power.publicationRevision};
 let stable=0;
 for(const side of ['ac','dc']){
  const bank=controls.defaultContinuousBank(side);
  const send=async(freq,aggr,turbo,minimum)=>{
   const p={acFreq:freq,dcFreq:freq,acAggr:aggr,dcAggr:aggr,acTurbo:turbo,dcTurbo:turbo,acMinState:minimum,dcMinState:minimum,sides:[side]};
   const count=f.ipc.length;
   assert.equal(await yeman.applyManualPowerParams(p,{power}),true);
   assert.equal(f.ipc.length,count+1);
   const {cmd,args}=f.ipc.at(-1);
   assert.equal(cmd,'registry.writePowerBatch');assert.equal(args.scheme,YM);assert.equal(args.cpuLatencyHints,true);
   assert.equal(args.valueName,side==='ac'?'ACSettingIndex':'DCSettingIndex');
   const values=new Map(args.entries.map(e=>[e.setting,e.value]));
   assert.equal(values.size,11);assert.equal(values.get(yeman.PW.G_SCHED1),100-aggr);
   for(const min of [yeman.PW.G_MIN1,yeman.PW.G_MIN2,yeman.PW.G_MIN3])assert.equal(values.get(min),minimum);
   assert.equal(await yeman.applyFloatPowerParams(p,{power}),true);
   assert.equal(f.ipc.length,count+2);
   const floating=f.ipc.at(-1).args;
   assert(!Object.hasOwn(floating,'cpuLatencyHints'));assert.deepEqual(floating.entries,args.entries);
   ++stable;
  };
  for(const [saving,min] of Object.entries({none:100,small:30,medium:20,large:10,aggressive:0}))for(let bias=0;bias<=100;bias+=5){
   const cpu=controls.automaticCpuControls(controls.patchContinuousBank(bank,{auto:{bias,saving}},side));
   assert.equal(cpu.minState,min);
   await send(cpu.maxMHz,cpu.aggressiveness,cpu.turbo,cpu.minState);
  }
  for(let n=0;n<=65;++n){
   const manual=controls.patchContinuousBank(bank,{mode:'manual',manual:n===65?{unlimited:true}:{frequencyMHz:800+100*n}},side);
   const min=controls.manualCpuMinimum(manual);
   assert.equal(min,n===65?100:Math.min(100,16+n*2));
   await send(n===65?0:manual.manual.frequencyMHz,manual.manual.aggressiveness,manual.manual.turbo,min);
  }
 }
 assert.equal(stable,342);
 tests.push({name:'YeMan stable AC/DC: 105 auto and 66 manual per side, identical legacy minima and no hint flag in float',stable,pass:true});
}
for(const side of ['ac','dc']){
 const expectedScope=[4,2,8],f=resetFixture({nativeSetActiveScheme:true,expectedScope});
 const revision=f.power.publicationRevision;
 await yeman.setCoreModeForPowerScope(side,'only-small',expectedScope,revision);
 await yeman.setActiveSchemeForPowerScope(YM,expectedScope,revision);
 assert.deepEqual(f.ipc.map(row=>row.cmd),['registry.writePowerBatch','power.setActiveScheme']);
 const batch=f.ipc[0].args;
 assert.equal(batch.scheme,YM);assert.equal(batch.subGroup,yeman.PW.SUB);
 assert.equal(batch.verifyPowerReadback,true);
 assert(!Object.hasOwn(batch,'cpuLatencyHints'),'core refresh is not a stable CPU policy');
 assert.equal(batch.valueName,side==='ac'?'ACSettingIndex':'DCSettingIndex');
 assert.deepEqual(batch.entries,[{setting:yeman.PW.G_CORE,value:2},{setting:yeman.PW.G_HETERO,value:3},{setting:yeman.PW.G_SHORT,value:3}]);
 assert.deepEqual(f.ipc.map(row=>row.args.powerScope),[expectedScope,expectedScope]);
 assert.deepEqual(f.ipc.map(row=>row.args.powerPublicationRevision),[revision,revision]);
 for(const receipt of [
  {ok:false,written:2,failed:[{setting:yeman.PW.G_SHORT,code:5}]},
  {ok:true,written:2,failed:[]},
  {ok:false,written:0,failed:[]},
  {ok:true,written:3,failed:[]}, // an older host only acknowledges writes
  {ok:true,written:3,verified:false,failed:[]},
  {ok:false,written:3,verified:false,failed:[{setting:yeman.PW.G_HETERO,code:13,stage:'readback'}]},
 ]){
  f.coreBatchReceipt=receipt;
  const start=f.ipc.length;
  await assert.rejects(yeman.setCoreModeForPowerScope(side,'only-small',expectedScope,revision),/大小核/);
  assert.deepEqual(f.ipc.slice(start).map(row=>row.cmd),['registry.writePowerBatch']);
 }
 tests.push({name:'Scoped delayed core refresh wire '+side,action:'setCoreModeForPowerScope',pass:true,ipc:f.ipc});
 const tq=resetFixture({nativeSetActiveScheme:true,expectedScope}),traceRevision=tq.power.publicationRevision;
 tq.expectedCpuTrace=true;tq.coreBatchReceipt={ok:true,verified:true,written:3,failed:[],cpuPolicyBatchId:247};
 const batchId=await yeman.setCoreModeForPowerScope(side,'only-small',expectedScope,traceRevision);
 await yeman.setActiveSchemeForPowerScope(YM,expectedScope,traceRevision,true,batchId);
 assert.equal(tq.ipc[1].args.cpuPolicyBatchId,247);
 const policy={acFreq:4000,dcFreq:2900,acAggr:78,dcAggr:55,acTurbo:true,dcTurbo:true,sides:[side]};
 for(const id of [248,undefined,-1,0,'248',1.5]){
  const trace={};tq.expectedCpuTrace=id===248;
  tq.coreBatchReceipt={ok:true,written:11,failed:[],cpuPolicyBatchId:id,...(id===248?{latencyStatus:'partial'}:{})};
  assert.equal(await yeman.applyManualPowerParams(policy,{power:{scope:expectedScope,publication:traceRevision},trace}),true);
  const cpu=tq.ipc.at(-1).args;
  assert.equal(cpu.cpuLatencyHints,true);
  assert.equal(cpu.scheme,YM);assert.equal(cpu.subGroup,yeman.PW.SUB);
  assert.equal(cpu.entries.length,11);assert.equal(cpu.entries.find(e=>e.setting===yeman.PW.G_SCHED1).value,side==='ac'?22:45);
  assert.equal(trace.latencyStatus,id===248?'partial':'unconfirmed');
  await yeman.setActiveSchemeForPowerScope(YM,expectedScope,traceRevision,false,trace.cpuPolicyBatchId);
  assert.equal(tq.ipc.at(-1).args.cpuPolicyBatchId,tq.expectedCpuTrace?248:undefined);
 }
}
{
 const scope=[4,2,8],f=resetFixture({expectedScope:scope});
 const publication=f.power.publicationRevision;
 const params={acFreq:1800,dcFreq:1800,acAggr:50,dcAggr:50,acTurbo:false,dcTurbo:false};
 assert.equal(await yeman.applyManualPowerParams(params,{power:{scope,publication}}),true);
 assert(f.ipc.every(row=>!Object.hasOwn(row.args,'verifyPowerReadback')),'ordinary CPU batches do not request readback');
 assert(f.ipc.every(row=>!Object.hasOwn(row.args,'cpuLatencyHints')),'two-side compatibility packets never opt in');
 assert.deepEqual(f.ipc.map(row=>[row.cmd,row.args.valueName,row.args.powerScope,row.args.powerPublicationRevision]),
  [['registry.writePowerBatch','ACSettingIndex',scope,publication],['registry.writePowerBatch','DCSettingIndex',scope,publication]]);
 f.power.publicationRevision++;
 await assert.rejects(yeman.applyManualPowerParams(params,{power:{scope,publication}}),/publication expired/);
 assert.equal(f.ipc.length,3,'Rejected AC does not dispatch DC');
 tests.push({name:'CPU batches bind both sides to the original publication',action:'applyManualPowerParams',pass:true,ipc:f.ipc});
}
{
 const scope=[4,2,8],f=resetFixture({expectedScope:scope});
 const power={scope,publication:f.power.publicationRevision};
 const params={acFreq:1800,dcFreq:1700,acAggr:50,dcAggr:45,acTurbo:false,dcTurbo:false};
 const third=[yeman.PW.G_SCHED3,yeman.PW.G_FREQ3,yeman.PW.G_MIN3];
 const failed=code=>third.map(setting=>({setting,code}));
 const arms=[];
 for(const side of ['ac','dc']){
  const apply=side==='ac'?yeman.applyManualPowerParams:yeman.applyFloatPowerParams;
  const submit=()=>apply({...params,sides:[side]},{power});
  f.coreBatchReceipt=undefined;
  assert.equal(await submit(),true);
  const packet=f.ipc.at(-1).args.entries,n=packet.length;
  assert.equal(f.ipc.at(-1).args.cpuLatencyHints,side==='ac'?true:undefined,'float trials cannot retune latency hints');
  assert(third.every(k=>packet.some(entry=>entry.setting===k)));
  for(const code of [2,50,1168]){
   f.coreBatchReceipt={ok:false,written:n-3,failed:failed(code)};
   assert.equal(await submit(),true);
  }
  f.coreBatchReceipt={ok:false,written:n-3,failed:failed(13)};
  await assert.rejects(submit(),/6865:13.*e102:13.*964e:13/);
  const invalid=[
   {ok:true,written:n-1,failed:[]},{ok:'false',written:n,failed:[]},
   {ok:true,written:n},{ok:true,written:n-3,failed:failed(50)},
   {ok:false,written:n-4,failed:failed(50)},
   {ok:false,written:n-2,failed:[failed(50)[0],failed(50)[0]]},
   {ok:false,written:n-1,failed:[{setting:yeman.PW.G_FREQ1,code:50}]},
   {ok:false,written:n-1,failed:[{setting:yeman.PW.G_MIN3,code:0}]}
  ];
  for(const receipt of invalid){
   f.coreBatchReceipt=receipt;
   const before=f.ipc.length;
   await assert.rejects(submit(),/CPU 挡位参数写入失败/);
   assert.equal(f.ipc.length,before+1,'failed write must not dispatch a fallback');
  }
  arms.push({side,invalid:invalid.length});
 }
 assert(f.ipc.every(x=>x.cmd==='registry.writePowerBatch'));
 tests.push({name:'CPU batch counts, per-setting failures and class 2 error 13',action:'applyManualPowerParams',pass:true,arms,ipc:f.ipc});
}

{
 const f=resetFixture();
 await assert.rejects(yeman.setActiveSchemeForPowerScope(YM,[4,2,8]),/unknown command/);
 assert.deepEqual(f.ipc.map(row=>row.cmd),['power.setActiveScheme']);
 tests.push({name:'Scoped activation cannot fall back to an unscoped command',action:'setActiveSchemeForPowerScope',pass:true,ipc:f.ipc});
}
{
 const scope=[4,2,8],f=resetFixture({active:YM,nativeSetActiveScheme:true,expectedScope:scope});
 const revision=f.power.publicationRevision;
 await yeman.setActiveSchemeForPowerScope(YM,scope,revision,true);
 for(const receipt of [{ok:true,code:0},{ok:true,code:0,verified:false},{ok:false,code:1237,verified:false}]){
  f.currentRefreshReceipt=receipt;
  await assert.rejects(yeman.setActiveSchemeForPowerScope(YM,scope,revision,true),/回执无效/);
 }
 assert(f.ipc.every(({cmd,args})=>cmd==='power.setActiveScheme'&&args.refreshCurrentOnly===true&&args.powerPublicationRevision===revision));
 tests.push({name:'Core refresh requires native confirmation and cannot fall back',pass:true,ipc:f.ipc});
}
for (const test of ['native','legacy','retired-before-post','retired-after-commit','retired-before-fallback']) {
 const f=resetFixture({active:A,nativeSetActiveScheme:test!=='legacy'&&test!=='retired-before-fallback',
  power:{...readyPower(),suspendSerial:(power.getSharedPowerLifecycle()?.suspendSerial??0)+1}});
 const off=power.onSharedPowerLifecycle(()=>{});publishPower();
 try {
  await flushWake();
  assert.equal(power.getSharedPowerLifecycle().publicationRevision,f.power.publicationRevision);
  const expected=[f.power.generation,f.power.suspendSerial,f.power.observedNotificationSequence];
  const revision=f.power.publicationRevision;
  const retire=()=>changePower({observedNotificationSequence:f.power.observedNotificationSequence+1});
  let checks=0;
  const validate=async()=>{++checks;if(test==='retired-before-post'||(test==='retired-before-fallback'&&checks===2))retire();return true;};
  if(test==='retired-after-commit')f.deferReply=(r,result)=>{
   if(r.cmd!=='power.setActiveScheme')return false;
   retire();deliver(r.id,result);return true;
  };
  const action=yeman.setActiveScheme(YM,validate);
  if(test.startsWith('retired'))await assert.rejects(action,/电源状态已变化/);
  else await action;
  const writes=f.ipc.filter(row=>row.cmd==='power.setActiveScheme'||row.cmd==='shell.run');
  assert.equal(writes.length,test==='retired-before-post'?0:test==='legacy'?2:1);
  if(writes.length){assert.deepEqual(writes[0].args.powerScope,expected);assert.equal(writes[0].args.powerPublicationRevision,revision);}
  if(test==='legacy')assert.deepEqual([writes[1].args.expectedPowerGeneration,writes[1].args.expectedPowerSuspendSerial,
    writes[1].args.expectedPowerNotificationSequence,writes[1].args.expectedPowerPublicationRevision],[...expected,revision]);
  assert.equal(f.active,['native','legacy','retired-after-commit'].includes(test)?YM:A);
  tests.push({name:'Original ordinary activation permit: '+test,action:'setActiveScheme',pass:true,ipc:writes});
 } finally {off();}
}
// Rebuild leaves a short broadcast protection window. Run it after wake cases.
await wakeCase('Explicit rebuild cannot remember its scheme when Ready advances at the settings commit',{
 plans:new Set([A,B]),renewReadyAtSettingsWrite:true,
 power:{...readyPower(),suspendSerial:(power.getSharedPowerLifecycle()?.suspendSerial??0)+1},
},async f=>{
 stampSettingsBaseline(f.settings);
 const revision=f.power.publicationRevision;
 await flushWake();
 assert.equal(power.getSharedPowerLifecycle().publicationRevision,revision);
 await assert.rejects(yeman.rebuildYemanScheme(),error=>{
  assert.match(error.message,/电源/,JSON.stringify({active:f.active,revision:f.power.publicationRevision,requested:revision,
   tail:f.ipc.slice(-10).map(r=>[r.cmd,r.args?.args?.[0],r.args?.expectedPowerPublicationRevision])}));
  return true;
 });
 assert(f.settingsBeforeRenewal);
 assert.deepEqual(f.settings,f.settingsBeforeRenewal);
 assert.equal(f.active,YM,'An already activated scheme is not rolled back');
 assert.equal(f.renewedSettingsRequest.powerPublicationRevision,revision);
 assert.deepEqual(f.renewedSettingsRequest.powerScope,[f.power.generation,f.power.suspendSerial,f.power.observedNotificationSequence]);
});
const runtimeClosure={remainingOwnedTimers:ownedTimers.size,memoryWebViewOnly:true,realPowercfgExecuted:false,nativeApiExecuted:false,ipcTimeoutMs:5000,timeoutClock:'No-reply cases use the original bounded fast clock (10ms); requested IPC timeout is asserted as 5000ms'};
writeFileSync(process.argv[2],JSON.stringify({passed:tests.length,total:tests.length,tests,coverage,runtimeClosure,actualBridgeModule:true,memoryIpcOnly:true,realPowercfgExecuted:false},null,2),{flag:'wx'});
console.log(tests.length+'/'+tests.length+' power-scheme rebuild tests passed');
`;
const sha256=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const sourceFile=resolve(repo,'src/bridge/yeman.ts'),sourceBefore=sha256(sourceFile);
const bundlePath=resolve(out,'fixture.mjs'),resultPath=resolve(out,'results.json');
const built=await build({stdin:{contents:entry,resolveDir:repo,loader:'js'},bundle:true,platform:'node',format:'esm',target:'node22',outfile:bundlePath,alias:{'@':resolve(repo,'src')},metafile:true,write:!memoryBundle}).finally(stop);
assert.equal(sha256(sourceFile),sourceBefore,'Shared yeman.ts must not drift during fixture bundling');
const sources=Object.keys(built.metafile.inputs).filter(file=>file!=='<stdin>').map(file=>({file:resolve(repo,file),sha256:sha256(resolve(repo,file))}));
writeFileSync(resolve(out,'bundle-metafile.json'),JSON.stringify(built.metafile,null,2));
const witness={file:sourceFile,sha256:sourceBefore,sources,consumer:{file:fileURLToPath(import.meta.url),sha256:sha256(fileURLToPath(import.meta.url))},memoryIpcOnly:true};
writeFileSync(resolve(out,'source-witness.json'),JSON.stringify(witness,null,2));
const startedAt=new Date().toISOString(),started=performance.now();
const args=memoryBundle?['--input-type=module','-',resultPath]:[bundlePath,resultPath];
const input=memoryBundle?Buffer.from(built.outputFiles[0].contents):undefined;
const bundleInput=input?{delivery:'stdin',bytes:input.length,sha256:createHash('sha256').update(input).digest('hex')}:undefined;
const run=spawnSync(process.execPath,args,{input,env,encoding:'utf8',windowsHide:true,timeout:60000});
writeFileSync(resolve(out,'process-receipt.json'),JSON.stringify({startedAt,finishedAt:new Date().toISOString(),elapsedMs:performance.now()-started,cwd:process.cwd(),node:process.execPath,nodeVersion:process.version,hostPid:process.pid,childPid:run.pid,command:[process.execPath,...args],timeoutMs:60000,status:run.status,signal:run.signal,error:run.error?String(run.error):null,esbuildStopped:true,bundleInput},null,2));
writeFileSync(resolve(out,'run.log'),(run.stdout||'')+(run.stderr||''));
assert.equal(run.status,0,run.stdout+'\n'+run.stderr);console.log(run.stdout.trim());

const report=JSON.parse(readFileSync(resultPath,'utf8'));
assert(report.passed===report.total&&report.total>0&&report.runtimeClosure.remainingOwnedTimers===0);
assert(report.realPowercfgExecuted===false&&report.runtimeClosure.nativeApiExecuted===false);
}
