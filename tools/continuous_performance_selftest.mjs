import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { preparePerformanceEvidence } from './fixtures/performance_entry_evidence.mjs';
const preferences=process.argv.includes('--boot-preferences-only');
const observationFlags=process.argv.slice(2).filter(arg=>arg==='--gzip-observations'||arg==='--plain-observations');
assert(!observationFlags.length||(preferences&&observationFlags.length===1),
 'Choose at most one observation format with --boot-preferences-only');
assert(preferences||!process.argv.includes('--boot-performance-resident-only'),'Resident capture requires boot preferences');
if(preferences){
 const out=process.argv[2];
 assert(out&&!out.startsWith('--')&&!process.argv.some(arg=>['--startup-preview-only','--gamepad-tdp-power-scope-only','--fps-commit-scope-only','--wake-admission-only'].includes(arg)),'Expected one preference evidence directory and scope');
 const {withPerformanceOutput}=await import('./fixtures/hwinfo_fixture_output.mjs');
 await withPerformanceOutput(out,async (directory,env)=>{
  assert(!fs.readdirSync(directory).length,'Preference evidence requires an empty directory');
  for(const key of ['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR'])process.env[key]=env.TEMP;
  await runPerformance();
 });
}else await runPerformance();

async function runPerformance(){
const require = createRequire(path.resolve('package.json'));
const { transformSync } = require('esbuild');
const serviceSourceIndex=process.argv.indexOf('--performance-service-source');
const serviceSource=serviceSourceIndex<0?'src/bridge/performanceSchedule.ts':process.argv[serviceSourceIndex+1];
assert(serviceSourceIndex<0||typeof serviceSource==='string'&&path.isAbsolute(serviceSource)&&process.argv.includes('--boot-preferences-only')&&(process.argv.includes('--boot-performance-partial-only')||process.argv.includes('--boot-performance-events-only')||process.argv.includes('--boot-performance-resident-only')||process.argv.includes('--boot-performance-lifecycle-only')&&process.argv.some(value=>value.startsWith('--boot-performance-lifecycle-case='))),'Explicit service candidate requires a selected partial/event/resident group or exact lifecycle case');
const clone = x => structuredClone(x);
function evaluate(file, imports = {}, globals = {}, suffix = '') {
  const module = {exports:{}};
  const exactInput=fs.readFileSync(file,'utf8')+'\n'+suffix,transformed=transformSync(exactInput,{loader:'ts',format:'cjs'}).code;
  if(process.argv.includes('--boot-performance-resident-only')){const directory=path.join(process.argv[2],'evaluated-inputs');fs.mkdirSync(directory,{recursive:true});const serial=String(fs.readdirSync(directory).length/3).padStart(4,'0'),stem=path.join(directory,serial);fs.writeFileSync(stem+'.input.ts',exactInput,{flag:'wx'});fs.writeFileSync(stem+'.output.cjs',transformed,{flag:'wx'});fs.writeFileSync(stem+'.mapping.json',JSON.stringify({file:path.resolve(file),suffix,loader:'ts',format:'cjs'}),{flag:'wx'});}
  vm.runInNewContext(transformed,
    {module,exports:module.exports,require:n=>{if(n in imports)return imports[n];throw Error('Unexpected import '+n)},console,structuredClone,performance,Date,setTimeout,clearTimeout,TextEncoder,TextDecoder,...globals});
  return module.exports;
}
function profileTargetHelpers(){
 return evaluate('src/bridge/gameCustomProfileTarget.ts',{'./gamePolicyHysteresis':evaluate('src/bridge/gamePolicyHysteresis.ts')});
}
const models = evaluate('src/bridge/performanceControls.ts');
const frameModel = evaluate('src/bridge/frameRateModel.ts');
let afterSettingsCommit=null;
let scopedFrameCommit=null;
let beforeTdpSnapshot=null,afterTdpDispatch=null;
let tdpWriteMode='ack';let residentOwner=null;const ownerReads={settings:0,files:0,source:0};const sectionRevisions=new Map();
let side='ac', game=null, generation=1, flipOnTdp=false, failSave=false, acceptedLimit=150, clockMs=Date.now(), deviceTemplate='portable';
class TestDate extends Date { static now(){return clockMs} }
let settings={input:{},rtss:{frameRates:frameModel.frameRatePair({}),future:'KEEP'},performanceSchedule:{configured:false,enabled:false},other:{keep:42}};
const source={value:'ac'}, files=new Map(), writes=[], listeners=new Set();
const sourcePath='C:\\SOFT\\YeMan\\PowerControl\\game-custom.json';
let beforeCustomFileRead;
files.set(sourcePath,JSON.stringify({version:1,entries:{},rtss:{}}));
const frames={...frameModel,loadGlobalFrameRates:async()=>settings.rtss.templateDefaults===true?frameModel.frameRatePair(null,deviceTemplate==='desktop'?200:120,60):frameModel.frameRatePair(settings.rtss.frameRates),ensureGlobalFrameRates:async()=>settings.rtss.templateDefaults===true?frameModel.frameRatePair(null,deviceTemplate==='desktop'?200:120,60):frameModel.frameRatePair(settings.rtss.frameRates),
  applyIndependentFrameRates:async()=>{writes.push({kind:'fps'});return true},publishFrameRatesChanged(){}};
const target={getPolicyGame:()=>game,detectPolicyGame:async()=>game,gamePolicyKey:g=>(g.path||g.name).split(/[\\/]/).pop().toLowerCase(),isPolicyTargetCurrent:t=>!!game&&game.pid===t.pid&&game.processCreated===t.processCreated};
let gameStatusCurrent=true;
let wakePowerFact={phase:'ready',known:true,generation:4,hardwareWritesAllowed:true,suspendSerial:0,observedNotificationSequence:20,publicationRevision:20};
const wakePowerHandlers=new Map();
const wakePower=evaluate('src/bridge/powerLifecycleState.ts',{'./ipc':{
 invoke:async()=>clone(wakePowerFact),on(name,listener){wakePowerHandlers.set(name,listener);return()=>wakePowerHandlers.delete(name);},
}},{window:{},queueMicrotask,AbortController});
function publishWakePower(patch){
 wakePowerFact={...wakePowerFact,publicationRevision:wakePowerFact.publicationRevision+1,...patch};
 wakePowerHandlers.get('power.lifecycleChanged')?.(clone(wakePowerFact));
}
const gameCore={detectGameCorePolicy:async()=>{if(beforeTdpSnapshot)await beforeTdpSnapshot();return {detected:true,heterogeneous:true,smtAvailable:true}},applyGameCorePolicy:async(t,m,h,power)=>{writes.push({kind:'smt',pid:t.pid,h,...clone(power)});return {ok:true,applied:true}}};
const repository={loadSettings:async()=>{ownerReads.settings++;return clone(settings)},SETTINGS_FILE:'C:\\SOFT\\YeMan\\PowerControl\\yeman-settings.json',getSettingsGeneration:()=>generation,assertSettingsGeneration:g=>{if(g!==generation)throw Error('generation')},
  async readPerformanceScheduleSettings(includeStartupSettings){
    const document=await repository.loadSettings();
    return {performanceSchedule:document.performanceSchedule,bootMode:document.extensions?.bootModes?.current??null,
      activeBoot:document.extensions?.bootModesActiveBoot??null,startupSettings:includeStartupSettings?document:undefined};
  },
  validateSettingsRead:async()=>{},
  getSettingsSectionRevision:key=>{const json=JSON.stringify(settings[key]||{}),prev=sectionRevisions.get(key);if(prev?.json!==json)sectionRevisions.set(key,{json,revision:(prev?.revision??0)+1});return sectionRevisions.get(key).revision},
  readSettingsSection:async key=>{ownerReads.settings++;return clone(settings[key]||{})},mergeSettings:(a,b)=>({...a,...b}),
  saveSettingsSection:async(key,value)=>{if(failSave)throw Error('disk full');settings[key]=clone(value)},replaceSettingsSection:async(key,value)=>{settings[key]=clone(value)},
  updateSettings:async(mutate,_options,scope)=>{const next=clone(settings);mutate(next);if(scopedFrameCommit)await scopedFrameCommit(scope);if(failSave)throw Error('disk full');settings=next;afterSettingsCommit?.()}};
const yeman={detectPerformanceTemplate:async()=>deviceTemplate,detectPowerMode:async()=>side,detectPowerModeReliable:async()=>{ownerReads.source++;return side},ensureRememberedYemanSchemeActive:async()=>{},ensureSelectedPowerScheme:async(_scheme,checkpoint)=>{checkpoint?.();},
  getTdpHardwareMinimum:()=>2,getTdpHardwareMaximum:()=>150,getTdpExecutionCapability:async()=>({selected:'fixture'}),
  detectCoreArchitecture:async()=>({heterogeneous:true}),PW:{YEMAN:'test-yeman'},getActiveScheme:async()=> 'test-yeman',setActiveScheme:async()=>{},
  setCoreModeAc:async mode=>writes.push({kind:'core',side:'ac',mode}),setCoreModeDc:async mode=>writes.push({kind:'core',side:'dc',mode}),
  setCoreModeForPowerScope:async(side,mode)=>writes.push({kind:'core',side,mode}),setActiveSchemeForPowerScope:async()=>{},
  setTdp:async(s,w,opts={})=>{if(tdpWriteMode==='throw')throw Error('TDP transport unavailable');writes.push({kind:'tdp',side:s,w});if(afterTdpDispatch)await afterTdpDispatch();if(tdpWriteMode!=='none')opts.onAccepted?.(Math.min(acceptedLimit,w));if(flipOnTdp){side='dc';source.value='dc';flipOnTdp=false}return tdpWriteMode!=='false'},
  applyManualPowerParams:async p=>{writes.push({kind:'cpu',...clone(p)});return true},applyCpuProfilePowerParams:async()=>{},rebuildYemanScheme:async()=>{},setRtssLimit:async()=>{},readRtssLimit:async()=>120};
let realFloatBackend=null;
const performanceReceipts=[];
yeman.sliderAggrToWindowsValue = slider => Math.max(0, Math.min(100, 100 - Math.round(slider)));
function freshSchedule(powerSource=wakePower,readPower=async()=>clone(wakePowerFact)){return evaluate(serviceSource,{
 './tdpStaticDiagnostics':{observePerformanceReceipt:(event,detail)=>performanceReceipts.push({event,detail:clone(detail)})},
 './controllerPersona':evaluate('src/bridge/controllerPersona.ts'),
 './bootModeGlobalPreferences':evaluate('src/bridge/bootModeGlobalPreferences.ts',{'./inputConfigHash':evaluate('src/bridge/inputConfigHash.ts'),'./settingsBaseline':evaluate('src/bridge/settingsBaseline.ts',{'../../PowerControl/settings-baseline.json':JSON.parse(fs.readFileSync('PowerControl/settings-baseline.json','utf8'))})}),
  './performanceControls':models,'./powerSource':{powerSourceMode:source},'./powerLifecycleState':powerSource,'./gameCorePolicy':gameCore,
  './gamePolicyTarget':target,'./api':{powerLifecycle:{get:readPower},fs:{gameCustomWriteCurrent:async()=>({ticket:0,state:'unknown',remainingMs:0}),gameCustomWriteTicket:async()=>1,exists:async p=>files.has(p),readTextFile:async(p,_max,options)=>{ownerReads.files++;if(beforeCustomFileRead)await beforeCustomFileRead(p,options);return files.get(p)},writeTextFileAtomic:async(p,v)=>{files.set(p,v)},writeTextFile:async(p,v)=>{files.set(p,v)}}},
  './settingsSnapshot':evaluate('src/bridge/settingsSnapshot.ts',{'vue':require('vue')}),'./frameRateLimits':frames,'./settingsRepository':repository,'./gamedetect':{isGameStatusCurrent:()=>gameStatusCurrent,detectGame:async()=>game,validateGameTarget:async()=>true,isCurrentGameTarget:t=>!!game&&game.pid===t.pid&&game.processCreated===t.processCreated},'./yeman':yeman,'./cpuProfiles':{loadCpuProfiles:async()=>clone(settings.cpu??{profiles:{}})},
  './autofloat':realFloatBackend??{pauseContinuousFloatForTdpEdit:async()=>{const owner=residentOwner;if(!owner)return null;return {current:()=>residentOwner===owner,accept:(requested,accepted)=>{owner.lastReceipt={requested,accepted}},release(){}}},disableFloat:async()=>{writes.push({kind:'stop'})},enableContinuousFloat:async(bank,s,t,current,applyCore,receipt)=>{residentOwner={current,applyCore,bank};writes.push({kind:'float',side:s,tdp:bank.tdp,target:t,receipt})},setFloatRtssLinked(){},getFloatInfo:()=>({enabled:false}),updateContinuousFloatCoreRules(){},holdContinuousFloatAfterCoreChange(){},cancelPendingRtssSync(){},notifyTdpMaxChanged:async()=>{},applyFloatSettings:async()=>{},enableFloat:async()=>{},setFloatTarget:async()=>{}},
},{Date:TestDate,AbortController});}
const schedule=freshSchedule();
function gamepadTdpApp(schedule, handleIpc) {
 const ts=require('typescript'),script=fs.readFileSync('src/App.vue','utf8').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)[1];
 const tree=ts.createSourceFile('app.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 const functions=tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&['applyGamepadTdp','onGamepadTdpDelta','gamepadTdpScope','dispatchGamepadTdp','continueGamepadTdp','clearGamepadTdpTickets'].includes(n.name?.text)||
  ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(tree)==='gamepadTdpTickets')).map(n=>n.getText(tree)).join('\n');
 const serial=evaluate('src/gamepad/serial.ts'),module={exports:{}},feedback=[],events=[],refresh={value:0};
 const invoke=async(name,args,options)=>{feedback.push({name,args});return handleIpc ? handleIpc(name,args,options) : name==='power.lifecycle' ? clone(wakePowerFact) : {ok:true}};
 vm.runInNewContext(transformSync(functions+'\nmodule.exports={onGamepadTdpDelta,applyGamepadTdp,continueGamepadTdp,clearGamepadTdpTickets}',{loader:'ts',format:'cjs'}).code,{
  module,exports:module.exports,...wakePower,AbortController,SkipApplyError:schedule.SkipApplyError,invoke,
  adjustContinuousPerformanceTdp:schedule.adjustContinuousPerformanceTdp,enqueueGamepadTaskDetached:serial.enqueueGamepadTaskDetached,globalRefreshKey:refresh,
  window:{dispatchEvent:e=>events.push(e)},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail}},console:{error(...args){if(process.env.YMCC_TDP_TEST_TRACE)console.error(...args)}},
 });
 const scope=()=>[wakePowerFact.generation,wakePowerFact.suspendSerial,wakePowerFact.observedNotificationSequence];
 const stop=wakePower.onSharedPowerLifecycle(module.exports.continueGamepadTdp,{observeSuspendSerial:true,observeNotificationSequence:true});
 return {feedback,events,refresh,apply:(delta,id)=>module.exports.applyGamepadTdp(delta,id??'direct',scope(),wakePowerFact.publicationRevision,wakePower.getSharedPowerLifecycle()?.admissionRevision??0),
  press:(delta,feedbackId,powerScope=scope(),powerPublicationRevision=wakePowerFact.publicationRevision)=>module.exports.onGamepadTdpDelta({detail:{delta,feedbackId,powerScope,powerPublicationRevision}}),
  idle:()=>serial.enqueueGamepadTask(async()=>{}),pending:serial.gamepadSerialPending,stop:()=>{stop();module.exports.clearGamepadTdpTickets();}};
}
async function verifyGamepadTdpSteps(schedule){
 const {apply,feedback,events,refresh,stop}=gamepadTdpApp(schedule);
 try{
 game=null;side='ac';source.value='ac';
 for(const mode of ['auto','manual']){
  const snapshot=await schedule.getContinuousPerformanceSnapshot('global');await schedule.updateContinuousPerformanceControls(snapshot.identity,{mode,tdp:20,tdpCeiling:30});const dcBefore=JSON.stringify(settings.performanceSchedule.controls.dc);
  clockMs+=3100;await apply(5,'plus-five');assert.equal(settings.performanceSchedule.controls.ac.tdp,25);assert.equal(feedback.at(-1).args.outcome.value.number,25);assert.equal(feedback.at(-1).args.outcome.sliderDirection,1);
  clockMs+=3100;await apply(-10,'minus-ten');assert.equal(settings.performanceSchedule.controls.ac.tdp,15);assert.equal(feedback.at(-1).args.outcome.sliderDirection,-1);
  clockMs+=3100;await apply(20);assert.equal(settings.performanceSchedule.controls.ac.tdp,30);
  clockMs+=3100;await apply(-20);assert.equal(settings.performanceSchedule.controls.ac.tdp,10);assert.equal(JSON.stringify(settings.performanceSchedule.controls.dc),dcBefore);
 }
 assert.equal(refresh.value,8);assert.equal(events.length,8);
 const oldMode=tdpWriteMode,oldLimit=acceptedLimit;
 try{
  for(const [mode,limit,expected] of [['none',150,11],['throw',150,12],['ack',8,13]]){
   tdpWriteMode=mode;acceptedLimit=limit;clockMs+=3100;
   await apply(1,'saved-'+mode);
   const outcome=feedback.at(-1).args.outcome;
   assert.equal(settings.performanceSchedule.controls.ac.tdp,expected);
   assert.equal(outcome.state,'saved');assert.ok(outcome.message.includes(expected+' W'));
   assert.ok(outcome.message.includes('硬件生效未确认'));assert.equal(outcome.sliderDirection,undefined);
   assert.equal(outcome.value,undefined);
  }
  assert.equal(refresh.value,11);assert.equal(events.length,11);
 }finally{tdpWriteMode=oldMode;acceptedLimit=oldLimit;}
 for(const delta of [0,NaN,Infinity,-Infinity,.5,21,-21])await assert.rejects(schedule.adjustContinuousPerformanceTdp(delta));
 }finally{stop()}
}
async function verifyGamepadTdpRepeat(schedule){
 const {press,idle,pending,feedback,events,refresh,stop}=gamepadTdpApp(schedule);
 try{
 for(const owner of ['global','dedicated'])for(const powerSide of ['ac','dc'])for(const mode of ['auto','manual']){
  side=powerSide;source.value=powerSide;game=owner==='dedicated'?{pid:29,processCreated:'tdp-repeat-29',name:'repeat.exe',path:'C:/Games/repeat.exe'}:null;
  if(game){const config=await schedule.loadGameCustomConfig();const global=await schedule.loadPerformanceSchedule();config.entries['repeat.exe']={enabled:true,displayName:'repeat',controls:models.normalizeContinuousControls(undefined),ac:clone(global.profiles.ac.eco),dc:clone(global.profiles.dc.eco),padPersona:'elite',gyroOverride:'racing',future:{keep:true}};await schedule.saveGameCustomConfig(config);}
  let snapshot=await schedule.getContinuousPerformanceSnapshot('effective');await schedule.updateContinuousPerformanceControls(snapshot.identity,{mode,tdp:20,tdpCeiling:45});
  const other=powerSide==='ac'?'dc':'ac',before=await schedule.getContinuousPerformanceSnapshot('effective'),untouched=JSON.stringify(before.controls[other]),framesBefore=JSON.stringify(before.frameRates),globalBefore=game?JSON.stringify((await schedule.getContinuousPerformanceSnapshot('global')).controls):'';
  const expected=[21,22,23,24,25,24,29,19];const deltas=[1,1,1,1,1,-1,5,-10];
  for(let i=0;i<deltas.length;i++){
   clockMs+=i<3?150:40;press(deltas[i],owner+'-'+powerSide+'-'+mode+'-'+i);await idle();
   snapshot=await schedule.getContinuousPerformanceSnapshot('effective');assert.equal(snapshot.bank.tdp,expected[i],owner+'/'+powerSide+'/'+mode+' repeat '+i);assert.equal(snapshot.bank.mode,mode);assert.equal(JSON.stringify(snapshot.controls[other]),untouched);assert.equal(JSON.stringify(snapshot.frameRates),framesBefore);assert.equal(feedback.at(-1).args.outcome.value.number,expected[i]);
  }
  // Multiple already-admitted repeat events still run through the existing serial lane.
  for(let i=0;i<4;i++)press(1,'burst-'+owner+powerSide+mode+i);await idle();snapshot=await schedule.getContinuousPerformanceSnapshot('effective');assert.equal(snapshot.bank.tdp,23);
  const reopened=game?(await schedule.loadGameCustomConfig()).entries['repeat.exe'].controls[powerSide]:(await schedule.loadPerformanceSchedule()).controls[powerSide];assert.equal(reopened.tdp,23);assert.equal(reopened.mode,mode);
  const persisted=game?JSON.parse(files.get(sourcePath)).entries['repeat.exe'].controls[powerSide]:settings.performanceSchedule.controls[powerSide];assert.equal(persisted.tdp,23);assert.equal(persisted.mode,mode);
  if(game){const entry=(await schedule.loadGameCustomConfig()).entries['repeat.exe'];assert.equal(entry.padPersona,'elite');assert.equal(entry.gyroOverride,'racing');assert.equal(entry.future.keep,true);assert.equal(JSON.stringify((await schedule.getContinuousPerformanceSnapshot('global')).controls),globalBefore);}
 }
 assert.equal(refresh.value,72);assert.equal(events.length,72);assert.equal(pending(),0);game=null;side='ac';source.value='ac';
 }finally{stop()}
}
if(process.argv.includes('--gamepad-tdp-power-scope-only')) {
 const args=process.argv.slice(2).filter(arg=>arg!=='--gamepad-tdp-power-scope-only');
 assert(args.length<=1&&!args[0]?.startsWith('--'),'Expected at most one evidence directory');
 const writeEvidence=preparePerformanceEvidence(args[0],'result.json',{allowExisting:true});
 const results=[];
 const defer=()=>{let release;const pending=new Promise(resolve=>{release=resolve});return {pending,release}};
 const within=async promise=>{let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('serial task did not settle')),600)})])}finally{clearTimeout(timer)}};
 for(const scenario of ['claim-reply','held-snapshot','held-validation-snapshot','same-scope-claim','same-scope-snapshot','native-ingress-before-save','save-settled','silent-native-after-save','held-write','unmount-held-claim','unmount-held-write','completion-refused','metadata','cache-behind','publication-cache-behind','compat-relative','compat-absolute','ticket-before-ready','ticket-before-ready-superseded','ticket-before-ready-unmount','unbound-event','steps-and-bounds','burst-banks','released-slow-tdp','released-reverse-tdp','released-limit-tdp','released-limit-reverse']) {
  const schedule=freshSchedule();game=null;side='ac';source.value='ac';residentOwner=null;
  settings.performanceSchedule={controls:models.normalizeContinuousControls({ac:{mode:'manual',tdp:20}}),configured:true,enabled:true};
  writes.length=0;
  publishWakePower({phase:'ready',hardwareWritesAllowed:true,notificationPending:false,generation:wakePowerFact.generation+1,suspendSerial:wakePowerFact.suspendSerial+1,observedNotificationSequence:wakePowerFact.observedNotificationSequence+1});
  const sameScope=scenario.startsWith('same-scope-');
  const holdClaim=['claim-reply','same-scope-claim','ticket-before-ready','unmount-held-claim'].includes(scenario);
  const off=wakePower.onSharedPowerLifecycle(state=>{
   if(sameScope&&state.notificationPending)publishWakePower({notificationPending:false});
  },{observeSuspendSerial:true,observeNotificationSequence:true});
  await new Promise(setImmediate);
  const arrived=defer(),reply=defer(),advance=()=>publishWakePower({phase:'suspending',hardwareWritesAllowed:false,suspendSerial:wakePowerFact.suspendSerial+1,observedNotificationSequence:wakePowerFact.observedNotificationSequence+1});
  const ready=()=>publishWakePower({phase:'ready',hardwareWritesAllowed:true,generation:wakePowerFact.generation+1});
  let oldClaimSignal;
  const app=gamepadTdpApp(schedule,async(name,{id},options)=>{
   if(name==='input.shortcutAction.claim'&&id==='old'&&holdClaim){oldClaimSignal=options.signal;arrived.release();await reply.pending;}
   if(name==='input.shortcutAction.complete'&&scenario==='completion-refused')return {ok:false};
   return name==='power.lifecycle'?clone(wakePowerFact):{ok:true};
  });
  try {
   const before=JSON.stringify(settings), watts=()=>settings.performanceSchedule.controls.ac.tdp;
   const assertOldQuiet=()=>{assert.equal(app.events.length,0,'old UI success');assert.equal(app.feedback.filter(f=>f.name==='input.shortcutAction.complete').length,0,'old result publication');};
   if(sameScope||['claim-reply','held-snapshot','held-validation-snapshot'].includes(scenario)){
    let reads=0;
    if(!holdClaim)beforeTdpSnapshot=async()=>{if(++reads!==(scenario==='held-validation-snapshot'?2:1))return;arrived.release();await reply.pending};
    app.press(2,'old');await within(arrived.pending);
    if(sameScope){app.press(2,'queued-old');publishWakePower({notificationPending:true});}else{advance();ready();}
    app.press(1,'new');await within(app.idle());
    assert.equal(watts(),21,'only the new press saves');assert.equal(writes.filter(w=>w.kind==='tdp').length,1);
    assert.equal(app.events.length,1);assert.equal(app.feedback.some(f=>f.args.id==='old'&&f.name==='input.shortcutAction.complete'),false);
    assert.equal(app.feedback.some(f=>f.args.id==='queued-old'),false);
    reply.release();await new Promise(setImmediate);assert.equal(watts(),21);
   } else if(scenario==='native-ingress-before-save'){
    beforeTdpSnapshot=async()=>{beforeTdpSnapshot=null;wakePowerFact={...wakePowerFact,notificationPending:true,observedNotificationSequence:wakePowerFact.observedNotificationSequence+1};};
    app.press(2,'old');await within(app.idle());assert.equal(JSON.stringify(settings),before);assert.equal(writes.length,0);assertOldQuiet();
   } else if (scenario==='save-settled'||scenario==='silent-native-after-save'){
    afterSettingsCommit=()=>{if(scenario==='save-settled')advance();else wakePowerFact={...wakePowerFact,notificationPending:true,observedNotificationSequence:wakePowerFact.observedNotificationSequence+1}};
    app.press(2,'old');await within(app.idle());assert.equal(watts(),22);assert.equal(writes.length,0,'completed save did not authorize a hardware write');assertOldQuiet();
   } else if(scenario==='unmount-held-claim'){
    app.press(2,'old');await within(arrived.pending);app.stop();
    assert.equal(oldClaimSignal.aborted,true,'unmount must retire the outstanding claim wait');
    await within(app.idle());reply.release();await new Promise(setImmediate);
    assert.equal(watts(),20);assert.equal(writes.length,0);assertOldQuiet();
   } else if(scenario==='unmount-held-write'){
    afterTdpDispatch=async()=>{arrived.release();await reply.pending};app.press(2,'old');await within(arrived.pending);
    app.stop();let finished=false;const end=app.idle().then(()=>{finished=true});await new Promise(setImmediate);
    assert.equal(finished,false,'unmount must not release an already submitted write');
    reply.release();await within(end);assert.equal(watts(),22);assert.equal(writes.filter(w=>w.kind==='tdp').length,1);assertOldQuiet();
   } else if(scenario==='held-write'){
    afterTdpDispatch=async()=>{arrived.release();await reply.pending};app.press(2,'old');await within(arrived.pending);advance();ready();
    let finished=false;const end=app.idle().then(()=>{finished=true});await new Promise(setImmediate);assert.equal(finished,false,'dispatched write still owns its receipt');
    reply.release();await within(end);assert.equal(watts(),22);assert.equal(writes.filter(w=>w.kind==='tdp').length,1);assert.equal(writes.filter(w=>w.kind==='cpu').length,0);assertOldQuiet();
   } else if(scenario==='ticket-before-ready'){
    app.press(2,'old');await within(arrived.pending);
    const scope=[wakePowerFact.generation+1,wakePowerFact.suspendSerial+1,wakePowerFact.observedNotificationSequence+1];
    app.press(1,'new',scope,wakePowerFact.publicationRevision+1);app.press(1,'new',scope,wakePowerFact.publicationRevision+1);
    await within(app.idle());
    assert.equal(oldClaimSignal.aborted,true,'new scope did not retire the old claim wait');
    assert.equal(watts(),20);assert.equal(writes.length,0);assertOldQuiet();
    assert(!app.feedback.some(f=>f.args.id==='new'),'new ticket claimed before Ready');
    publishWakePower({generation:scope[0],suspendSerial:scope[1],observedNotificationSequence:scope[2]});
    await within(app.idle());
    assert.equal(watts(),21);assert.equal(writes.filter(w=>w.kind==='tdp').length,1);assert.equal(app.events.length,1);
    reply.release();await new Promise(setImmediate);assert.equal(watts(),21);
   } else if(scenario.startsWith('ticket-before-ready-')){
    const scope=[wakePowerFact.generation+1,wakePowerFact.suspendSerial+1,wakePowerFact.observedNotificationSequence+1];
    app.press(1,'new',scope,wakePowerFact.publicationRevision+1);
    if(scenario.endsWith('unmount'))app.stop();
    const step=scenario.endsWith('unmount')?0:1;
    publishWakePower({generation:scope[0]+step,suspendSerial:scope[1]+step,observedNotificationSequence:scope[2]+step});
    await new Promise(setImmediate);await within(app.idle());
    assert.equal(watts(),20);assert.equal(writes.length,0);assert.equal(app.feedback.length,0);
   } else if(scenario==='cache-behind'){
    wakePowerFact={...wakePowerFact,generation:wakePowerFact.generation+1,suspendSerial:wakePowerFact.suspendSerial+1,observedNotificationSequence:wakePowerFact.observedNotificationSequence+1,publicationRevision:wakePowerFact.publicationRevision+1};
    app.press(1,'current');await new Promise(setImmediate);await within(app.idle());assert.equal(watts(),21);assert.equal(app.events.length,1);
   } else if(scenario==='publication-cache-behind'){
    const prior=wakePowerFact.publicationRevision;
    wakePowerFact={...wakePowerFact,publicationRevision:prior+1};
    app.press(1,'current');await new Promise(setImmediate);await within(app.idle());assert.equal(watts(),21);
    app.press(1,'late',undefined,prior);await within(app.idle());assert.equal(watts(),21);
    assert(!app.feedback.some(f=>f.args.id==='late'),'late publication must not claim');
   } else if(scenario.startsWith('compat-')){
    const perform=()=>scenario==='compat-relative'?schedule.adjustContinuousPerformanceTdp(1):schedule.setContinuousPerformanceTdp(21);
    beforeTdpSnapshot=async()=>{beforeTdpSnapshot=null;publishWakePower({});};
    await assert.rejects(perform(),error=>error instanceof schedule.SkipApplyError);
    assert.equal(JSON.stringify(settings),before);assert.equal(writes.length,0);
    assert.equal((await perform()).applied,true);assert.equal(watts(),21);
   } else if(scenario==='completion-refused'){
    app.press(2,'old');await within(app.idle());assert.equal(watts(),22);assert.equal(writes.filter(w=>w.kind==='tdp').length,1);
    assert.equal(app.feedback.filter(f=>f.name==='input.shortcutAction.complete').length,1);assert.equal(app.events.length,0);assert.equal(app.refresh.value,0);
   } else if(scenario==='unbound-event'){
    app.press(2,'unbound',null);await within(app.idle());assert.equal(JSON.stringify(settings),before);assert.equal(writes.length,0);assert.equal(app.feedback.length,0);
   } else if(scenario==='released-limit-tdp'||scenario==='released-limit-reverse'){
    const reverse=scenario==='released-limit-reverse';
    settings.performanceSchedule.controls.ac.tdpCeiling=21;
    afterTdpDispatch=async()=>{afterTdpDispatch=null;arrived.release();await reply.pending;};
    app.press(1,'first');await within(arrived.pending);
    app.press(1,'more');
    if(reverse)app.press(-1,'back');
    reply.release();await within(app.idle());
    const visible=app.feedback.filter(f=>f.name==='input.shortcutAction.complete'&&!f.args.outcome.silent);
    assert.equal(visible.length,1);
    assert.equal(visible[0].args.id,reverse?'back':'first');
    assert.equal(watts(),reverse?20:21);assert.equal(visible[0].args.outcome.value.number,watts());
   } else if(scenario==='released-slow-tdp'||scenario==='released-reverse-tdp'){
    const reverse=scenario==='released-reverse-tdp';
    afterTdpDispatch=async()=>{afterTdpDispatch=null;arrived.release();await reply.pending;};
    app.press(1,'first');await within(arrived.pending);
    for(let i=0;i<12;i++)app.press(1,'repeat-'+i);
    if(reverse)for(let i=0;i<3;i++)app.press(-1,'reverse-'+i);
    // No more input after this point. Unblock the slow writer and drain the actual lane.
    assert.equal(app.pending(),reverse?3:2);
    reply.release();await within(app.idle());
    const completed=app.feedback.filter(f=>f.name==='input.shortcutAction.complete');
    assert.equal(completed.length,reverse?16:13);
    const visible=completed.filter(f=>!f.args.outcome.silent);
    assert.equal(visible.length,1);
    assert.equal(visible[0].args.id,reverse?'reverse-2':'repeat-11');
    assert.equal(watts(),reverse?30:33);assert.equal(visible[0].args.outcome.value.number,watts());
    assert.equal(writes.filter(w=>w.kind==='tdp').length,reverse?3:2);
   } else if(scenario==='burst-banks'){
    await verifyGamepadTdpRepeat(schedule);
   } else if(scenario==='steps-and-bounds'){
    await verifyGamepadTdpSteps(schedule);
   } else {
    beforeTdpSnapshot=async()=>{beforeTdpSnapshot=null;publishWakePower({})};app.press(1,'old');await within(app.idle());
    assert.equal(watts(),20);assert.equal(writes.length,0);assertOldQuiet();
    app.press(1,'current');await within(app.idle());assert.equal(watts(),21);assert.equal(app.events.length,1);
   }
   results.push({scenario,pass:true});
  } catch(error) {results.push({scenario,pass:false,error:String(error.stack??error)});}
  finally {beforeTdpSnapshot=afterSettingsCommit=afterTdpDispatch=null;reply.release();await within(app.idle());app.stop();off();}
 }
 const pass=results.every(r=>r.pass);writeEvidence?.({pass,results});
 for(const r of results)console.log(`${r.pass?'PASS':'FAIL'} ${r.scenario}${r.pass?'':' '+r.error.split('\n')[0]}`);
 process.exit(pass?0:1);
}
const fpsCommitCase='FPS保存回执跨电源范围时保留设置，但旧操作不另派硬件应用';
async function verifyFpsCommitScope(schedule){
 game=null;side='ac';source.value='ac';
 const snapshot=await schedule.getContinuousPerformanceSnapshot('global');
 const before=writes.filter(w=>w.kind==='fps').length;
 const nextFps=snapshot.frameRates.ac.fps===45?60:45;
 let allowed=true,commits=0;
 afterSettingsCommit=()=>{commits++;allowed=false};
 try{
  const saved=await schedule.updateContinuousPerformanceControls(snapshot.identity,{frameRate:{fps:nextFps,ceiling:60,lastFps:nextFps}},()=>allowed);
  assert.equal(commits,1);assert.equal(saved.frameRateSaved,true);
  assert.equal(saved.frameRates.ac.fps,nextFps);
  assert.equal(settings.rtss.frameRates.ac.fps,nextFps);
  assert.equal(writes.filter(w=>w.kind==='fps').length,before);
  assert.equal(saved.frameRateApplied,false);
 }finally{afterSettingsCommit=null}
 const fresh=await schedule.getContinuousPerformanceSnapshot('global');
 const successorFps=nextFps===45?60:45;
 const applied=await schedule.updateContinuousPerformanceControls(fresh.identity,{frameRate:{fps:successorFps,ceiling:60,lastFps:successorFps}},()=>true);
 assert.equal(applied.frameRateSaved,true);assert.equal(applied.frameRates.ac.fps,successorFps);
 assert.equal(applied.frameRateApplied,true);
 assert.equal(writes.filter(w=>w.kind==='fps').length,before+1);
}
if (process.argv.includes('--startup-preview-only')) {
  const before = JSON.stringify({settings, files: [...files], writes});
  let gameReads = 0;
  target.detectPolicyGame = async () => {
    gameReads++;
    throw Error('Game target observation pending');
  };
  const service = freshSchedule();
  const preview = await service.getContinuousPerformanceSnapshot('global', undefined, undefined, 'read-only', undefined, undefined, 'global-preview');
  assert.equal(preview.identity.scope, 'global');
  assert.equal(preview.identity.pid, 0);
  assert.equal(preview.bank.tdp, 55);
  assert.equal(preview.frameRates.ac.fps, 120);
  assert.equal(gameReads, 0);
  assert.equal(ownerReads.files, 0);
  assert.equal(JSON.stringify({settings, files: [...files], writes}), before);
  await assert.rejects(service.getContinuousPerformanceSnapshot('global', undefined, undefined, 'ensure', undefined, undefined, 'global-preview'), /read-only global snapshot/);
  await assert.rejects(service.getContinuousPerformanceSnapshot('effective', undefined, undefined, 'read-only', undefined, undefined, 'observe'), /Game target observation pending/);
  assert.equal(gameReads, 1);
  console.log('PASS: read-only global performance preview does not wait for or publish a game target');
  process.exit(0);
}
if(process.argv.includes('--fps-commit-scope-only')) {
 const out=process.argv[2];assert(out&&!out.startsWith('--')&&process.argv.length===4,'Expected one evidence directory and --fps-commit-scope-only');
 const writeEvidence=preparePerformanceEvidence(out,'state-tests.json',{allowExisting:true,createParents:true});
 const stopPower=wakePower.onSharedPowerLifecycle(()=>{});
 try {
 await new Promise(resolve=>setImmediate(resolve));
 assert(wakePower.isSharedPowerLifecycleAdmitted(wakePower.getSharedPowerLifecycle()));
 await verifyFpsCommitScope(freshSchedule());
 const cases=[fpsCommitCase];
 for(const boundary of ['before-commit','after-commit','current']){
  const service=freshSchedule(),snapshot=await service.getContinuousPerformanceSnapshot('global',undefined,undefined,'read-only');
  const prior=settings.rtss.frameRates.ac.fps,fps=prior===45?60:45;
  const before=writes.filter(w=>w.kind==='fps').length;
  const scope=[4,0,20],publication=20;
  let live=true,commits=0,attempts=0;
  const check=()=>{if(!live)throw Error('shortcut-publication-retired');};
  const edit={powerScope:scope,admit:()=>live,read:work=>work(),confirm:async()=>check()};
  const owner={scope,publication,key:'shortcut-fps',current:()=>live};
  scopedFrameCommit=async wire=>{
   assert.deepEqual(wire.powerScope,scope);assert.equal(wire.powerPublicationRevision,publication);++attempts;
   if(boundary==='before-commit')live=false;
   await wire.confirm();
  };
  afterSettingsCommit=()=>{++commits;if(boundary==='after-commit')live=false;};
  try{
   const change=service.updateContinuousPerformanceControls(snapshot.identity,{frameRate:{fps,ceiling:60,lastFps:fps}},edit.admit,edit,owner);
   if(boundary==='current')assert.equal((await change).frameRateApplied,true);
   else await assert.rejects(change,/outdated|shortcut-publication-retired/);
   assert.equal(attempts,1);
   assert.equal(commits,boundary==='before-commit'?0:1);
   assert.equal(settings.rtss.frameRates.ac.fps,boundary==='before-commit'?prior:fps);
   assert.equal(writes.filter(w=>w.kind==='fps').length,before+(boundary==='current'?1:0));
   cases.push(`explicit FPS original publication: ${boundary}`);
  }finally{scopedFrameCommit=afterSettingsCommit=null;}
 }
 const result={pass:true,count:cases.length,cases};
 writeEvidence(result);
 console.log(JSON.stringify(result));
 } finally {stopPower();}
 process.exit(0);
}
if(process.argv.includes('--wake-admission-only')) {
 const out=process.argv[2];assert(out&&!out.startsWith('--')&&process.argv.length===4,'Expected one evidence directory and --wake-admission-only');
 const writeEvidence=preparePerformanceEvidence(out,'wake-admission.json',{allowExisting:true,createParents:true});
 let reenterReady=false;
 const off=wakePower.onSharedPowerLifecycle(state=>{
  if(reenterReady&&state.notificationPending)publishWakePower({notificationPending:false});
 });
 const flush=()=>new Promise(resolve=>setImmediate(resolve));
 await flush();assert(wakePower.isSharedPowerLifecycleAdmitted(wakePower.getSharedPowerLifecycle()));
 settings.input={};
 settings.performanceSchedule={configured:true,enabled:true,controls:{ac:models.defaultContinuousBank('ac'),dc:models.defaultContinuousBank('dc')}};
 const defer=()=>{let resolve;const promise=new Promise(done=>{resolve=done});return{promise,resolve};};
 let admitted=true;
 const powerEntered=defer(),powerRelease=defer(),readPower=yeman.detectPowerModeReliable;
 yeman.detectPowerModeReliable=async()=>{powerEntered.resolve();await powerRelease.promise;return 'ac';};
 const abandoned=schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted);
 await powerEntered.promise;admitted=false;powerRelease.resolve();
 assert.equal(await abandoned,'retry-on-ready');assert.deepEqual(writes,[]);
 assert.equal(performanceReceipts.at(-1).detail.outcome,'retry-on-ready');
 assert.equal(performanceReceipts.at(-1).detail.verificationScope,'not-observed');
 yeman.detectPowerModeReliable=readPower;
 admitted=true;assert.equal(await schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted),'settled');
 assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
 assert.equal(writes.filter(row=>row.kind==='cpu').length,1);
 const wakeReceipt=performanceReceipts.at(-1);
 assert.equal(wakeReceipt.event,'performance.wake-restore');
 assert.equal(wakeReceipt.detail.scope,'global');
 assert.equal(wakeReceipt.detail.requestedMode,'ac');
 assert.equal(wakeReceipt.detail.verificationScope,'write-ack');
 assert.equal(wakeReceipt.detail.acceptedW,writes.find(row=>row.kind==='tdp').w);
 const cpuReceipt=performanceReceipts.findLast(row=>row.event==='performance.auto-cpu').detail;
 const cpuWrite=writes.find(row=>row.kind==='cpu');
 assert.equal(cpuReceipt.maxMHz,cpuWrite.acFreq);
 assert.equal(cpuReceipt.eppIndex,yeman.sliderAggrToWindowsValue(cpuWrite.acAggr));
 assert.equal(cpuReceipt.cpuReceipt,'batch-ack');
 assert.equal(cpuReceipt.activationReceipt,'command-ack');

 writes.length=0;
 const priorWriteMode=tdpWriteMode;
 try {
  tdpWriteMode='none';
  assert.equal(await schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted),'unconfirmed');
  const partialWake=performanceReceipts.at(-1).detail;
  assert.equal(partialWake.outcome,'unconfirmed');
  assert.equal(partialWake.cpuReceipt,'applied');
  assert.equal(partialWake.verificationScope,'unconfirmed');
  assert.equal(partialWake.acceptedW,null);
  assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
  assert.equal(writes.filter(row=>row.kind==='cpu').length,1);
  writes.length=0;
  side=source.value='dc';tdpWriteMode=priorWriteMode;
  assert.equal(await schedule.restorePerformanceScheduleAfterWake('dc',false,()=>admitted),'settled');
  const recovered=performanceReceipts.at(-1).detail;
  assert.equal(recovered.observedMode,'dc');
  assert.equal(recovered.verificationScope,'write-ack');
  assert.equal(recovered.acceptedW,settings.performanceSchedule.controls.dc.tdp);
  assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
 }finally{side=source.value='ac';tdpWriteMode=priorWriteMode;writes.length=0;}
 const tdpEntered=defer(),tdpRelease=defer(),setTdp=yeman.setTdp;
 yeman.setTdp=async(...args)=>{const result=await setTdp(...args);tdpEntered.resolve();await tdpRelease.promise;return result;};
 let partialResult;
 const partial=schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted).then(result=>{partialResult=result;});
 try {
  await tdpEntered.promise;
  publishWakePower({observedNotificationSequence:wakePowerFact.observedNotificationSequence+1});
  await flush();
  assert.equal(partialResult,undefined,'revocation cannot release an issued TDP write before its receipt');
  assert.equal(schedule.isPerformanceScheduleBusy(),true);
  assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
  assert.equal(writes.filter(row=>row.kind==='cpu').length,0);
 } finally { tdpRelease.resolve();await partial;yeman.setTdp=setTdp; }
 assert.equal(partialResult,'unconfirmed');
 assert.equal(performanceReceipts.at(-1).detail.outcome,'unconfirmed');
 assert.equal(performanceReceipts.at(-1).detail.cpuReceipt,'not-observed');
 assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
 assert.equal(writes.filter(row=>row.kind==='cpu').length,0);
 assert.equal(schedule.isPerformanceScheduleBusy(),false);
 writes.length=0;
 const architectureEntered=defer(),architectureRelease=defer(),readArchitecture=yeman.detectCoreArchitecture;
 let architectureReads=0,architectureResult,architectureSignal,nextArchitectureResult;
 yeman.detectCoreArchitecture=async signal=>{
  if(++architectureReads===1){architectureSignal=signal;architectureEntered.resolve();await architectureRelease.promise;}
  return readArchitecture(signal);
 };
 const oldArchitecture=schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted).then(value=>{architectureResult=value;});
 let nextArchitecture;
 try{
  await Promise.race([architectureEntered.promise,flush()]);assert.equal(architectureReads,1);
  assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
  assert.equal(writes.filter(row=>row.kind==='cpu').length,1);
  assert.equal(writes.filter(row=>row.kind==='core').length,0);
  publishWakePower({generation:wakePowerFact.generation+1,suspendSerial:wakePowerFact.suspendSerial+1,
    observedNotificationSequence:wakePowerFact.observedNotificationSequence+1});await flush();
  assert.equal(architectureResult,'unconfirmed','retired architecture read must release the queue after the issued writes have settled');
  assert.equal(architectureSignal?.aborted,true);
  assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
  nextArchitecture=schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted).then(value=>{nextArchitectureResult=value;});
  await flush();assert.equal(nextArchitectureResult,'settled');assert.equal(architectureReads,2);
  assert.equal(writes.filter(row=>row.kind==='tdp').length,2);
  const completed=clone(writes);
  architectureRelease.resolve();await oldArchitecture;await flush();assert.deepEqual(clone(writes),completed);
 }finally{architectureRelease.resolve();await oldArchitecture;await nextArchitecture;yeman.detectCoreArchitecture=readArchitecture;}
 writes.length=0;
 admitted=true;
 game={pid:79,processCreated:'134400010000000079',name:'wakegame',path:'C:\\Games\\wakegame.exe',source:'whitelist'};
 gameStatusCurrent=false;
 const waiting=await schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted);
 assert.deepEqual(writes,[],'unconfirmed game identity admits zero performance actions');
 assert.equal(waiting,'retry-on-game-ready');
 assert.equal(schedule.isPerformanceScheduleBusy(),false);
 gameStatusCurrent=true;
 assert.equal(await schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted),'settled');
 assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
 for(const boundary of ['publication','notification','readmission']){
 writes.length=0;
 const coreEntered=defer(),coreRelease=defer(),readCore=gameCore.detectGameCorePolicy;
 let reads=0,firstResult,nextResult,oldSignal;
 gameCore.detectGameCorePolicy=async signal=>{if(++reads===1){oldSignal=signal;coreEntered.resolve();await coreRelease.promise;}return readCore();};
 const old=schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted).then(value=>{firstResult=value;});
 let next;
 try{
  await coreEntered.promise;publishWakePower({publicationRevision:wakePowerFact.publicationRevision});await flush();
  assert.equal(firstResult,undefined,'duplicate Ready must leave the original read current');
  assert.equal(oldSignal?.aborted,false);
  if(boundary==='readmission'){reenterReady=true;publishWakePower({notificationPending:true});reenterReady=false;}
  else if(boundary==='notification')publishWakePower({observedNotificationSequence:wakePowerFact.observedNotificationSequence+1});
  else publishWakePower({});
  await flush();
  assert.equal(firstResult,'retry-on-ready',boundary+' must retire the core read before its reply');
  assert.equal(oldSignal?.aborted,true);
  assert.deepEqual(writes,[]);
  next=schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted).then(value=>{nextResult=value;});
  await flush();assert.equal(nextResult,'settled');assert.equal(reads,2);assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
  coreRelease.resolve();await old;await next;assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
 }finally{coreRelease.resolve();await old;await next;gameCore.detectGameCorePolicy=readCore;}
 }
 for(const checkpoint of ['settings','custom file']){
 writes.length=0;
 const checkpointEntered=defer(),checkpointRelease=defer(),readSettings=repository.readPerformanceScheduleSettings;
 let heldCheckpoint=false,checkpointResult,newCheckpointResult,customReads=0,customSignal;
 if(checkpoint==='settings')repository.readPerformanceScheduleSettings=async includeStartup=>{
  if(includeStartup&&!heldCheckpoint){heldCheckpoint=true;checkpointEntered.resolve();await checkpointRelease.promise;}
  return readSettings(includeStartup);
 };
 else beforeCustomFileRead=async(file,options)=>{
  if(file===sourcePath&&++customReads===3){customSignal=options?.signal;heldCheckpoint=true;checkpointEntered.resolve();await checkpointRelease.promise;}
 };
 const duringCheckpoint=schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted).then(value=>{checkpointResult=value;});
 let newCheckpoint;
 try{
  await Promise.race([checkpointEntered.promise,flush()]);assert(heldCheckpoint);
  assert.deepEqual(writes,[]);
  publishWakePower({observedNotificationSequence:wakePowerFact.observedNotificationSequence+1});await flush();
  assert.equal(checkpointResult,'retry-on-ready',`the retired ${checkpoint} checkpoint must release the queue before its reply`);
  if(checkpoint==='custom file')assert.equal(customSignal?.aborted,true);
  newCheckpoint=schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted).then(value=>{newCheckpointResult=value;});
  await flush();assert.equal(newCheckpointResult,'settled');assert.equal(writes.filter(row=>row.kind==='tdp').length,1);
  const count=writes.length;
  checkpointRelease.resolve();await duringCheckpoint;await flush();assert.equal(writes.length,count);
 }finally{checkpointRelease.resolve();await duringCheckpoint;await newCheckpoint;repository.readPerformanceScheduleSettings=readSettings;beforeCustomFileRead=undefined;}
 }
 game=null;
 settings.performanceSchedule={configured:true,enabled:true,controls:{ac:models.defaultContinuousBank('ac'),dc:models.defaultContinuousBank('dc')}};
 assert.equal(await schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted),'settled');
 const setCoreAc=yeman.setCoreModeAc,setScopedCore=yeman.setCoreModeForPowerScope;
 const activate=yeman.setActiveScheme,activateScoped=yeman.setActiveSchemeForPowerScope;
 const coreWrites=[],activations=[];
 let flip=true;
 const recordCore=async(side,mode,scope)=>{
  coreWrites.push({side,mode,scope:scope&&Array.from(scope)});
  if(flip){
   flip=false;
   publishWakePower({generation:wakePowerFact.generation+1,suspendSerial:wakePowerFact.suspendSerial+1,
    observedNotificationSequence:wakePowerFact.observedNotificationSequence+1});
   await flush();
  }
 };
 yeman.setCoreModeAc=mode=>recordCore('ac',mode);
 yeman.setCoreModeForPowerScope=recordCore;
 yeman.setActiveScheme=async()=>{activations.push(null);};
 yeman.setActiveSchemeForPowerScope=async(_guid,scope)=>{activations.push(Array.from(scope));};
 try {
  const before=Array.from(wakePower.sharedPowerWriteScope(wakePower.getSharedPowerLifecycle()));
  const editCore=async mode=>{
   const snapshot=await schedule.getContinuousPerformanceSnapshot('global');
   await schedule.updateContinuousPerformanceControls(snapshot.identity,{auto:{coreLow:mode,coreHigh:mode}});
  };
  await editCore('littleOnly');
  assert.equal(coreWrites.length,1,'the old rule must reach the first write');
  assert.deepEqual(activations,[],'an older Ready must not activate the scheme after the core write returns');
  assert.deepEqual(coreWrites[0].scope,before);
  await editCore('bigOnly');
  assert.equal(coreWrites.length,1,'an old owner must not take the new suspend serial');
  assert.equal(await schedule.restorePerformanceScheduleAfterWake('ac',false,()=>admitted),'settled');
  coreWrites.length=activations.length=0;
  await editCore('littleOnly');
  const current=Array.from(wakePower.sharedPowerWriteScope(wakePower.getSharedPowerLifecycle()));
  assert.deepEqual(coreWrites.map(write=>write.scope),[current]);
  assert.deepEqual(activations,[current]);
  const readEntered=defer(),readRelease=defer();
  let hold=false,readSignal,done=false,successor;
  const service=freshSchedule(wakePower,async(_timeout,signal)=>{
   const state=clone(wakePowerFact);
   if(hold){hold=false;readSignal=signal;readEntered.resolve();await readRelease.promise;}
   return state;
  });
  assert.equal(await service.restorePerformanceScheduleAfterWake('ac',false,()=>admitted),'settled');
  coreWrites.length=activations.length=0;
  const changeRule=async mode=>{
   const snapshot=await service.getContinuousPerformanceSnapshot('global');
   return service.updateContinuousPerformanceControls(snapshot.identity,{auto:{coreLow:mode,coreHigh:mode}});
  };
  hold=true;
  const pendingEdit=changeRule('bigOnly').then(()=>{done=true;});
  try{
   await Promise.race([readEntered.promise,flush()]);
   assert(readSignal,'the edit must enter its scoped power read');
   assert.equal(settings.performanceSchedule.controls.ac.auto.coreLow,'bigOnly');
   publishWakePower({publicationRevision:wakePowerFact.publicationRevision});await flush();
   assert.equal(readSignal.aborted,false,'duplicate Ready must not retire the edit');
   publishWakePower({});await flush();
   assert.equal(readSignal.aborted,true,'a new publication must release the held core read');
   assert.equal(done,true,'the retired read must release the schedule queue before its reply');
   assert.deepEqual(coreWrites,[]);
   assert.deepEqual(activations,[]);
   successor=changeRule('bigFirst');
   await flush();
   assert.equal(coreWrites.length,1);
   assert.equal(activations.length,1);
  }finally{readRelease.resolve();await pendingEdit;await successor;}
  await flush();
  assert.equal(settings.performanceSchedule.controls.ac.auto.coreLow,'bigFirst');
  assert.equal(coreWrites.length,1,'a late reply must not replay the old core rule');
  assert.equal(activations.length,1);
 } finally {
  admitted=false;off();yeman.setCoreModeAc=setCoreAc;yeman.setCoreModeForPowerScope=setScopedCore;
  yeman.setActiveScheme=activate;yeman.setActiveSchemeForPowerScope=activateScoped;
 }
 const rows=['revoked before actions; current wake can reapply once','revoked after TDP dispatch; later CPU phase stopped and original TDP not replayed','unconfirmed non-Steam identity returns a zero-action retry and the confirmed target can resume','duplicate Ready retains a held core read; a new publication, notification or readmission retires it before dispatch','resident core update cannot activate on a newer sleep boundary; a rebuilt owner completes once'];
 rows.push('unconfirmed TDP keeps the confirmed CPU receipt without replay or a settled result');
 rows.push('next battery wake confirms its own DC target after an unconfirmed AC request');
 rows.push('retired final settings checkpoint releases the queue before its reply and cannot replay writes');
 rows.push('retired final custom file checkpoint releases both queues before its reply and cannot replay writes');
 rows.push('retired post-write architecture read releases the queue without replaying the settled writes');
 rows.push('same-scope readmission retires a held core read and the successor writes once');
 rows.push('new publication releases a saved core edit before its old read replies; the successor activates once');
 writeEvidence({pass:true,rows});
 console.log(JSON.stringify({pass:true,rows}));process.exit(0);
}
if(process.argv.includes('--boot-preferences-only')){
 const {runPerformancePreferenceOwners}=await import('./boot_modes_fixture/performancePreferences.mjs');
 const out=process.argv[2];if(!out)throw Error('Explicit preference evidence path required');
 const stopPower=wakePower.onSharedPowerLifecycle(()=>{});
 try {
 await new Promise(resolve=>setImmediate(resolve));
 assert(wakePower.isSharedPowerLifecycleAdmitted(wakePower.getSharedPowerLifecycle()),'Fixture power owner did not publish Ready');
 const report=await runPerformancePreferenceOwners({out,schedule,models,frameModel,repository,evaluate,source,target,yeman,freshSchedule,wakePower,
  configureTdp:(mode='ack',limit=150)=>{tdpWriteMode=mode;acceptedLimit=limit;},publishWakePower,hardwareWrites:()=>writes,
  configureFloat:backend=>{realFloatBackend=backend;},
  frameService:frames,
  configure:(value,epoch,template,policyGame=null)=>{settings=value;generation=epoch;if(template)deviceTemplate=template;side='ac';source.value='ac';game=policyGame;residentOwner=null;},currentSettings:()=>settings});
 console.log(JSON.stringify({pass:report.pass,actualCases:report.rows.length,scope:'boot-preferences-only'}));
 } finally { stopPower(); }
 return;
}
const sliderOnly=process.argv.includes('--slider-only');
const outputArgs=process.argv.slice(2).filter(arg=>arg!=='--slider-only');
assert(outputArgs.length<=1&&!outputArgs.some(arg=>arg.startsWith('--')&&arg!=='--stdout-only')&&(!sliderOnly||process.argv.length===outputArgs.length+3),'Expected [evidence directory | --stdout-only] [--slider-only]');
const output=outputArgs[0]==='--stdout-only'?undefined:outputArgs[0];
const evidenceOptions={allowExisting:true,createParents:true};
const writePrimary=preparePerformanceEvidence(output,sliderOnly?'slider-schedule-tests.json':'state-tests.json',evidenceOptions);
if(!sliderOnly)preparePerformanceEvidence(output,'profile-input-hotkey-interleave.json',evidenceOptions);
let profileReport;
const stopFixturePower=wakePower.onSharedPowerLifecycle(()=>{});
try {
await new Promise(resolve=>setImmediate(resolve));
assert(wakePower.isSharedPowerLifecycleAdmitted(wakePower.getSharedPowerLifecycle()),'Fixture power owner did not publish Ready');
const cases=[];
async function check(name,run){await run();cases.push(name)}
await check('读取新配置不启用、不写硬件；默认掌机55/30与AC120/DC60',async()=>{const before=JSON.stringify(settings);const s=await schedule.getContinuousPerformanceSnapshot();assert.equal(s.bank.mode,'auto');assert.equal(s.bank.tdp,55);assert.equal(s.frameRates.dc.fps,60);assert.equal(JSON.stringify(settings),before);assert.equal(writes.length,0);
 const baseline=clone(await schedule.getContinuousPerformanceSnapshot());const b={...ownerReads};
 const plain=clone(await schedule.getContinuousPerformanceSnapshot());const plainReads=Object.fromEntries(Object.keys(b).map(k=>[k,ownerReads[k]-b[k]]));const c={...ownerReads},timings=[];
 const traced=clone(await schedule.getContinuousPerformanceSnapshot('effective',undefined,(stage,elapsedMs)=>{timings.push({stage,elapsedMs});}));
 assert.deepEqual(traced,plain);assert.deepEqual(plain,baseline);assert.deepEqual(Object.fromEntries(Object.keys(c).map(k=>[k,ownerReads[k]-c[k]])),plainReads);
 assert.deepEqual(timings.map(x=>x.stage).sort(),['performanceSchedule','performanceGameConfig','performancePowerMode','performanceGame','performanceCore','performanceTdpCapability','performanceCpuProfiles','performanceFrameRates'].sort());
 assert(timings.every(x=>Number.isFinite(x.elapsedMs)&&x.elapsedMs>=0));let throws=0;
 const isolated=clone(await schedule.getContinuousPerformanceSnapshot('effective',undefined,()=>{throws++;throw Error('PRIVATE diagnostic unavailable');}));
 assert.equal(throws,8);assert.deepEqual(isolated,plain);assert.equal(JSON.stringify(settings),before);assert.equal(writes.length,0);
});
await check('手动/自动共用当前侧TDP；当前侧CPU写入不污染DC',async()=>{const s=await schedule.getContinuousPerformanceSnapshot();const result=await schedule.updateContinuousPerformanceControls(s.identity,{mode:'manual',tdp:28,manual:{frequencyMHz:3100,aggressiveness:63,turbo:false}});assert.equal(result.bank.tdp,28);assert.equal(result.bank.manual.frequencyMHz,3100);assert.equal(result.controls.dc.tdp,30);const cpu=writes.filter(w=>w.kind==='cpu').at(-1);assert.deepEqual(Array.from(cpu.sides),['ac']);assert.equal(cpu.acMinState,62);assert.equal(cpu.acTurbo,false);
 const manual=performanceReceipts.findLast(row=>row.event==='performance.manual-cpu').detail;
 assert.equal(manual.requestedMode,'ac');assert.equal(manual.maxMHz,3100);assert.equal(manual.minState,62);
 assert.equal(manual.eppIndex,37);assert.equal(manual.turboIndex,0);assert.equal(manual.activationReceipt,'command-ack');
 const r=await schedule.updateContinuousPerformanceControls(result.identity,{mode:'auto'});assert.equal(r.bank.tdp,28);assert.equal(r.bank.manual.frequencyMHz,3100)});
await check('无游戏/无GPU/无帧率时手动倾向照常写CPU，最右限制最左放开且不改另一侧',async()=>{
 const before=await schedule.getContinuousPerformanceSnapshot(),prior=clone(before.bank),dc=clone(before.controls.dc);
 for(const [bias,freq,aggr,turbo] of [[100,1200,10,false],[0,0,100,true],[50,2900,55,true]]){
  const s=await schedule.getContinuousPerformanceSnapshot(),count=writes.length;
  const next=await schedule.updateContinuousPerformanceControls(s.identity,{mode:'auto',auto:{bias,saving:'none',floatProtection:false}});
  const issued=writes.slice(count),cpu=issued.filter(w=>w.kind==='cpu').at(-1);assert.ok(cpu,'Slider commit must reach the real schedule CPU path');
  assert.equal(cpu.acFreq,freq);assert.equal(cpu.acAggr,aggr);assert.equal(cpu.acTurbo,turbo);assert.deepEqual(Array.from(cpu.sides),['ac']);assert.equal(next.bank.auto.bias,bias);
  assert.deepEqual(clone(next.controls.dc),dc);assert.equal(issued.filter(w=>w.kind==='float').length,0,'Both savings and CPU protection off means no automatic owner');
 }
 const s=await schedule.getContinuousPerformanceSnapshot();await schedule.updateContinuousPerformanceControls(s.identity,{mode:prior.mode,auto:prior.auto});
});
// Explicit minimal scope for the slider regression; the normal full selftest remains unchanged.
if (sliderOnly) {
 const result={pass:true,count:cases.length,cases,scope:'Direct production schedule commit with in-memory hardware; no game/FPS/GPU; slider scope only; later full-selftest cases NOT_RUN'};
 writePrimary?.(result);console.log(JSON.stringify(result));
} else {
await check('旧revision与PID复用/切游戏/切电源提交均拒绝',async()=>{let s=await schedule.getContinuousPerformanceSnapshot();await schedule.updateContinuousPerformanceControls(s.identity,{tdp:27});await assert.rejects(schedule.updateContinuousPerformanceControls(s.identity,{tdp:26}));s=await schedule.getContinuousPerformanceSnapshot();side='dc';source.value='dc';await assert.rejects(schedule.updateContinuousPerformanceControls(s.identity,{tdp:26}));side='ac';source.value='ac';s=await schedule.getContinuousPerformanceSnapshot();game={pid:9,processCreated:'1009',name:'a.exe',path:'C:/Games/a.exe'};await assert.rejects(schedule.updateContinuousPerformanceControls(s.identity,{tdp:26}))});
await check('专属从全局复制一次，后续两套TDP和CPU参数独立保存',async()=>{const global=await schedule.loadPerformanceSchedule();const controls=schedule.continuousControlsFromSchedule(global);const profile=global.profiles.ac.performance;await schedule.saveGameCustomConfig({version:1,entries:{'a.exe':{enabled:false,displayName:'A',ac:profile,dc:profile,controls,padPersona:'dualsense-edge',gyroOverride:'racing'}},rtss:{}});let dedicated=await schedule.getContinuousPerformanceSnapshot('dedicated');await schedule.updateContinuousPerformanceControls(dedicated.identity,{tdp:18,auto:{bias:75}});const shared=await schedule.getContinuousPerformanceSnapshot('global');await schedule.updateContinuousPerformanceControls(shared.identity,{tdp:32});dedicated=await schedule.getContinuousPerformanceSnapshot('dedicated');assert.equal(dedicated.bank.tdp,18);assert.equal(dedicated.bank.auto.bias,75);const entry=(await schedule.loadGameCustomConfig()).entries['a.exe'];assert.equal(entry.padPersona,'dualsense-edge');assert.equal(entry.gyroOverride,'racing')});
await check('仅帧率/SMT不启用未配置性能，不改TDP；公用SMT保存后只作用识别EXE',async()=>{
 const off=wakePower.onSharedPowerLifecycle(()=>{});await new Promise(resolve=>setImmediate(resolve));
 try{
  settings.performanceSchedule={configured:false,enabled:false};let s=await schedule.getContinuousPerformanceSnapshot('global');const before=writes.length;
  await schedule.updateContinuousPerformanceControls(s.identity,{frameRate:{fps:30,ceiling:45,lastFps:30}});assert.equal(settings.performanceSchedule.configured,false);
  assert.equal(writes.slice(before).filter(w=>w.kind==='tdp'||w.kind==='cpu').length,0);s=await schedule.getContinuousPerformanceSnapshot('global');
  await schedule.updateContinuousPerformanceControls(s.identity,{hyperThreadMode:'off'});assert.equal(settings.performanceSchedule.configured,false);
  const entry=(await schedule.loadGameCustomConfig()).entries['a.exe'];assert.equal(entry.enabled,false);assert.equal(entry.smtIndependent,false);
  assert.equal(settings.performanceSchedule.hyperThreadPolicy,'off');assert.deepEqual(writes.filter(w=>w.kind==='smt').at(-1),{kind:'smt',pid:9,h:'off',powerScope:[4,0,20],powerPublicationRevision:20});
 }finally{off();}
});
await check('FPS/TDP同一事务保存；保存失败不先写硬件或部分提交',async()=>{let s=await schedule.getContinuousPerformanceSnapshot('global');const next=await schedule.updateContinuousPerformanceControls(s.identity,{tdp:24,frameRate:{fps:45,ceiling:60,lastFps:45}});assert.equal(next.bank.tdp,24);assert.equal(next.frameRates.ac.fps,45);const before=JSON.stringify(settings),count=writes.length;failSave=true;await assert.rejects(schedule.updateContinuousPerformanceControls(next.identity,{tdp:22,frameRate:{fps:60,ceiling:60,lastFps:60}}));failSave=false;assert.equal(JSON.stringify(settings),before);assert.equal(writes.length,count)});
await check('未改动的DC、RTSS扩展字段和其他模块保留',async()=>{assert.equal(settings.other.keep,42);assert.equal(settings.rtss.future,'KEEP');assert.equal(settings.rtss.frameRates.dc.fps,60);assert.equal(settings.performanceSchedule.controls.dc.tdp,30)});
await check('硬件写TDP期间切电源，不能继续CPU写入旧侧',async()=>{const s=await schedule.getContinuousPerformanceSnapshot('global'),before=writes.length;flipOnTdp=true;await assert.rejects(schedule.updateContinuousPerformanceControls(s.identity,{tdp:26}));assert.equal(writes.slice(before).filter(w=>w.kind==='cpu').length,0);side='ac';source.value='ac'});
await check('150W应用上限、非法数值和无效核心开关有边界',async()=>{let s=await schedule.getContinuousPerformanceSnapshot('global');const r=await schedule.updateContinuousPerformanceControls(s.identity,{tdpCeiling:200,tdp:200});assert.equal(r.bank.tdp,150);s=r;for(const patch of [{tdp:NaN},{manual:{turbo:'yes'}},{auto:{coreLow:'imaginary'}},{frameRate:{fps:10,lastFps:60,ceiling:30}}])await assert.rejects(schedule.updateContinuousPerformanceControls(s.identity,patch))});
await check('各bias/saving组合保持自动>=1.2GHz，积极性为反EPP；无浮动100/激进0最小状态',()=>{for(const bias of Array.from({length:21},(_,i)=>i*5))for(const saving of models.SAVING_LEVELS){const b=models.defaultContinuousBank('ac');b.auto={...b.auto,bias,saving};const c=models.automaticCpuControls(b);assert(c.minMHz>=1200);assert(c.maxMHz===0||c.maxMHz>=c.minMHz);assert(c.aggressiveness>=10&&c.aggressiveness<=100)}const b=models.defaultContinuousBank('ac');b.auto.saving='none';assert.equal(models.automaticCpuControls(b).minState,100);b.auto.saving='aggressive';assert.equal(models.automaticCpuControls(b).minState,0)});
await check('单项五秒验收、未知CPU/Low不授权节能；低帧先撤回TDP',()=>{
 const b=models.defaultContinuousBank('ac');b.auto.bias=0;b.auto.saving='aggressive';b.tdp=28;
 let st={watts:28,frequencyMHz:0,aggressiveness:100,stable:0,lastDown:0,recoverUntil:0};
 for(let t=1000;t<=90000;t+=1000)st=models.stepContinuousFloat(b,st,{now:t,fps:60,low:60,target:60,minimum:2,cpuBusy:0});
 assert.equal(st.watts,14);
 const sample={now:91000,fps:40,low:29,target:60,minimum:2,cpuBusy:0};
 for(const [savingBackoff,until] of [[false,93000],[true,96000]]){
  const recovered=models.stepContinuousFloat(b,{...st,trial:null,savingBackoff},sample);
  assert.equal(recovered.action,'restore-tdp');assert.equal(recovered.watts,28);assert.equal(recovered.recoverUntil,until);
 }
 for(const sample of [{cpuBusy:null,low:60},{cpuBusy:0,low:null}]){const held=models.stepContinuousFloat(b,{...st,trial:null},{now:91000,fps:60,target:60,minimum:2,...sample});assert.equal(held.watts,st.watts)}
 const noCap=models.stepContinuousFloat(b,st,{now:91000,fps:300,low:100,target:0,minimum:2,cpuBusy:0});assert.equal(noCap.watts,st.watts);
});
await check('允许两边相同核心模式；旧专属快照不再引用全局挡位',()=>{const global=schedule.defaultPerformanceScheduleConfig();const entry={ac:clone(global.profiles.ac.eco),dc:clone(global.profiles.dc.eco),acMode:'eco',dcMode:'eco'};entry.ac.tdpMax=11;global.profiles.ac.eco.tdpMax=99;assert.equal(schedule.resolveGameCustomProfiles(entry,global).ac.tdpMax,11);const b=models.defaultContinuousBank('ac');b.auto.coreLow=b.auto.coreHigh='bigOnly';assert.equal(models.continuousCoreAt(b,5),'bigOnly');assert.equal(models.continuousCoreAt(b,50),'bigOnly')});
await check('设置目录代数变化使旧请求失效',async()=>{const s=await schedule.getContinuousPerformanceSnapshot('global');generation++;await assert.rejects(schedule.updateContinuousPerformanceControls(s.identity,{tdp:25}))});
await check('旧专属恢复来源不接管全局bank；明确恢复已记忆配置的来源仍可执行',async()=>{
 const previous={settings:clone(settings),game,side,source:source.value,scheme:yeman.getActiveScheme};
 try{
  game=null;side='ac';source.value='ac';yeman.getActiveScheme=async()=> 'external-scheme';
  const config=await schedule.loadPerformanceSchedule();config.configured=true;config.enabled=true;config.suspended=false;
  config.controls=schedule.continuousControlsFromSchedule(config);config.controls.ac.mode='auto';
  await schedule.savePerformanceSchedule(config,{origin:'runtime'});
  const before=JSON.stringify(settings),count=writes.length;
  assert.equal(await schedule.restorePerformanceScheduleIfConfigured('ac',{dedicatedOnly:true}),'none');
  assert.equal(JSON.stringify(settings),before);assert.equal(writes.length,count,'passive dedicated-only recovery wrote the global bank');
  assert.equal(await schedule.restorePerformanceScheduleIfConfigured('ac',{dedicatedOnly:true,restoreRemembered:true}),'auto');
  assert(writes.slice(count).some(row=>row.kind==='tdp'),'explicit remembered restore did not reach the existing TDP owner');
  assert(writes.slice(count).some(row=>row.kind==='cpu'),'explicit remembered restore did not reach the existing CPU owner');
 }finally{
  settings=previous.settings;game=previous.game;side=previous.side;source.value=previous.source;yeman.getActiveScheme=previous.scheme;
  await schedule.loadPerformanceSchedule();
 }
});
await check('手柄自动/手动都写同一连续bank，不嵌套队列且遵守当前滑块上限',async()=>{
 game=null;side='ac';source.value='ac';clockMs+=3100;
 let current=await schedule.getContinuousPerformanceSnapshot('global');
 await schedule.updateContinuousPerformanceControls(current.identity,{mode:'manual',tdp:28,tdpCeiling:30});
 let timer;const result=await Promise.race([schedule.adjustContinuousPerformanceTdp(1),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('controller transaction deadlocked')),1000)})]).finally(()=>clearTimeout(timer));
 assert.equal(result.applied,true);assert.equal(settings.performanceSchedule.controls.ac.tdp,29);
 current=await schedule.getContinuousPerformanceSnapshot('global');await schedule.updateContinuousPerformanceControls(current.identity,{mode:'auto',tdp:30});clockMs+=3100;
 const boundary=await schedule.adjustContinuousPerformanceTdp(1);assert.equal(boundary.blocked,'boundary');assert.equal(settings.performanceSchedule.controls.ac.tdp,30);
});
await check('OEM实际接受较小瓦数时，浮动从已接受基准开始而保存请求值不被改写',async()=>{
 acceptedLimit=20;let current=await schedule.getContinuousPerformanceSnapshot('global');
 await schedule.updateContinuousPerformanceControls(current.identity,{mode:'auto',tdp:30,auto:{saving:'aggressive'}});
 assert.equal(settings.performanceSchedule.controls.ac.tdp,30);const float=writes.filter(w=>w.kind==='float').at(-1);
 assert.equal(float.tdp,20);assert.deepEqual(clone(float.receipt),{requested:30,accepted:20});acceptedLimit=150;
});
await check('延迟核心刷新只改核心，不重启浮动或重放TDP和CPU',async()=>{
 const off=wakePower.onSharedPowerLifecycle(()=>{});
 try{
  await new Promise(resolve=>setImmediate(resolve));const scope=wakePower.sharedPowerWriteScope(wakePower.getSharedPowerLifecycle());assert(scope);
  const before=writes.length;assert.equal(await schedule.refreshPerformanceScheduleCoreMode(scope,wakePower.getSharedPowerLifecycle().publicationRevision),true);
  assert.deepEqual(writes.slice(before).map(w=>w.kind),['core']);
 }finally{off()}
});
await check('Deck first selection only: AC/DC 16 W, standard 150 W edit survives reload, no repair of saved banks',async()=>{
 const saved=clone(settings),original=yeman.getTdpExecutionCapability,oldTemplate=deviceTemplate;
 let reads=0;
 try{
  yeman.getTdpExecutionCapability=async()=>{reads++;return {provider:'default',ready:true,selected:false,minPL1:2,maxPL1:200,initialTdpWatts:16}};
  const fresh={version:2,configured:true,enabled:true,templateDefaults:true,profiles:{},active:{ac:'elite',dc:'medium'}};
  settings.performanceSchedule=clone(fresh);
  const owner=freshSchedule(),before=writes.length;
  const seed=await owner.loadPerformanceSchedule();
  assert.deepEqual([seed.controls.ac.tdp,seed.controls.ac.tdpCeiling,seed.controls.dc.tdp,seed.controls.dc.tdpCeiling],[16,16,16,16]);
  assert.equal(writes.length,before);assert.deepEqual(settings.performanceSchedule,fresh);
  const first=await owner.getContinuousPerformanceSnapshot('global');
  assert.equal(first.hardwareMaximum,150);
  const updated=await owner.updateContinuousPerformanceControls(first.identity,{tdpCeiling:150,tdp:150});
  assert.equal(updated.bank.tdp,150);
  const count=reads,reloaded=await freshSchedule().loadPerformanceSchedule();
  assert.deepEqual([reloaded.controls.ac.tdp,reloaded.controls.ac.tdpCeiling,reloaded.controls.dc.tdp],[150,150,16]);
  settings.performanceSchedule.controls.dc.tdp=11;settings.performanceSchedule.templateDefaults=true;
  assert.equal((await freshSchedule().loadPerformanceSchedule()).controls.dc.tdp,11);
  delete settings.performanceSchedule.controls.ac;
  assert.equal((await freshSchedule().loadPerformanceSchedule()).controls.dc.tdp,11);
  assert.equal(reads,count);
  settings.performanceSchedule=clone(fresh);
  yeman.getTdpExecutionCapability=async()=>{settings.performanceSchedule=clone(saved.performanceSchedule);return {ready:true,initialTdpWatts:16}};
  await assert.rejects(freshSchedule().loadPerformanceSchedule(),/已变化/);
 }finally{settings=saved;yeman.getTdpExecutionCapability=original;deviceTemplate=oldTemplate;}
});
await check('只按电池识别两套新模板，已保存参数不被台式机模板覆盖',async()=>{
 const saved=clone(settings.performanceSchedule);settings.performanceSchedule={configured:false,enabled:false};deviceTemplate='portable';
 let s=await schedule.getContinuousPerformanceSnapshot('global');
 assert.equal(s.controls.ac.auto.floatProtection,true);assert.equal(s.controls.dc.auto.floatProtection,true);
 assert.deepEqual([s.controls.ac.tdp,s.controls.ac.tdpCeiling,s.controls.ac.auto.bias,s.controls.ac.auto.saving],[55,55,25,'medium']);
 assert.deepEqual([s.controls.dc.tdp,s.controls.dc.auto.bias,s.controls.dc.auto.saving,s.controls.dc.auto.coreSplit],[30,50,'large',15]);
 deviceTemplate='desktop';s=await schedule.getContinuousPerformanceSnapshot('global');assert.deepEqual([s.controls.ac.tdp,s.controls.ac.auto.bias,s.controls.ac.auto.saving],[120,0,'medium']);
 settings.performanceSchedule=saved;s=await schedule.getContinuousPerformanceSnapshot('global');assert.equal(s.controls.ac.tdp,saved.controls.ac.tdp);deviceTemplate='portable';
});
await check('编辑非当前DC侧只保存该bank，切电源后旧编辑身份被拒绝',async()=>{
 side='ac';source.value='ac';game=null;let s=await schedule.getContinuousPerformanceSnapshot('global','dc');assert.equal(s.side,'dc');assert.equal(s.actualSide,'ac');
 const before=writes.length,ac=clone(settings.performanceSchedule.controls.ac);s=await schedule.updateContinuousPerformanceControls(s.identity,{tdp:23,auto:{bias:40}});
 assert.equal(s.bank.tdp,23);assert.equal(s.bank.auto.bias,40);assert.deepEqual(clone(settings.performanceSchedule.controls.ac),ac);assert.equal(writes.length,before);
 side='dc';source.value='dc';await assert.rejects(schedule.updateContinuousPerformanceControls(s.identity,{tdp:22}));side='ac';source.value='ac';
});
await check('旧公用与专属各自迁移CPU倾向/频率/积极性/睿频/核心，连续配置优先不被旧档回写',()=>{
 const global=schedule.defaultPerformanceScheduleConfig();global.configured=true;global.enabled=true;
 const cpuProfiles={active:'balanced',profiles:{balanced:{acFreq:3000,dcFreq:2100,acAggr:64,dcAggr:32,acTurbo:false,dcTurbo:true}}};
 const profile={...global.profiles.ac.performance,cpuPreset:'balanced',cpuTarget:'none',coreMode:'only-small',tdpMax:19,tdpStrategy:'aggressive'};
 global.profiles.ac[global.active.ac]=profile;
 const expected=schedule.continuousControlsFromSchedule(global,cpuProfiles).ac;
 const entry={enabled:true,ac:clone(profile),dc:{...profile,tdpMax:12,coreMode:'only-big'}};
 const dedicated=schedule.continuousControlsForEntry(entry,global,cpuProfiles);
 assert.equal(dedicated.ac.auto.bias,expected.auto.bias);assert.equal(dedicated.ac.manual.frequencyMHz,3000);assert.equal(dedicated.ac.manual.aggressiveness,64);assert.equal(dedicated.ac.manual.turbo,false);assert.equal(dedicated.ac.manual.coreMode,'littleOnly');assert.equal(dedicated.dc.manual.coreMode,'bigOnly');assert.equal(dedicated.ac.tdp,19);assert.equal(dedicated.ac.auto.saving,'aggressive');assert.equal(dedicated.ac.auto.coreLow,'littleOnly');assert.equal(dedicated.ac.auto.coreHigh,'littleOnly');assert.equal(expected.auto.coreLow,'littleOnly');assert.equal(expected.auto.coreHigh,'littleOnly');
 entry.controls=clone(dedicated);entry.ac.cpuTarget='eco';entry.ac.coreMode='big';entry.ac.tdpMax=99;
 assert.deepEqual(clone(schedule.continuousControlsForEntry(entry,global,cpuProfiles)),clone(dedicated));
 global.controls=clone(dedicated);global.profiles.ac[global.active.ac].tdpMax=88;assert.deepEqual(clone(schedule.continuousControlsFromSchedule(global,cpuProfiles)),clone(dedicated));
});
await check('手柄TDP按已启用专属和当前AC/DC写入，专属关闭后才回到公用bank',async()=>{
 side='ac';source.value='ac';game={name:'a.exe',path:'C:/Games/a.exe',pid:77,processCreated:'100077'};
 const global=await schedule.getContinuousPerformanceSnapshot('global'),base=await schedule.loadPerformanceSchedule(),controls=clone(global.controls);controls.ac.tdp=18;controls.ac.tdpCeiling=30;controls.dc.tdp=12;controls.dc.tdpCeiling=30;
 await schedule.saveGameCustomConfig({version:1,entries:{'a.exe':{enabled:true,displayName:'A',controls,ac:clone(base.profiles.ac.performance),dc:clone(base.profiles.dc.performance),padPersona:'elite',gyroOverride:'racing',future:{keep:true}}},rtss:{'a.exe':{enabled:true,acFps:90,dcFps:45,acCeiling:120,dcCeiling:60}}});
 const beforeGlobal=JSON.stringify((await schedule.getContinuousPerformanceSnapshot('global')).controls);clockMs+=3100;let result=await schedule.adjustContinuousPerformanceTdp(1);assert.equal(result.applied,true);assert.equal(result.tdp,19);let entry=(await schedule.loadGameCustomConfig()).entries['a.exe'];assert.equal(entry.controls.ac.tdp,19);assert.equal(entry.controls.dc.tdp,12);assert.equal(JSON.stringify((await schedule.getContinuousPerformanceSnapshot('global')).controls),beforeGlobal);
 side='dc';source.value='dc';clockMs+=3100;result=await schedule.adjustContinuousPerformanceTdp(-1);assert.equal(result.tdp,11);entry=(await schedule.loadGameCustomConfig()).entries['a.exe'];assert.equal(entry.controls.ac.tdp,19);assert.equal(entry.controls.dc.tdp,11);assert.equal(entry.padPersona,'elite');assert.equal(entry.gyroOverride,'racing');assert.equal(entry.future.keep,true);
 side='ac';source.value='ac';
});
await check('已下线的游戏专属输入字段被拒，旧启用编辑与手柄TDP交错仍保留最新AC/DC、CPU及FPS',async()=>{
 const target=profileTargetHelpers().captureGameCustomProfileTarget(game,generation);
 const initial=clone(await schedule.loadGameCustomConfig()),entry=initial.entries['a.exe'];
 const originalFile=files.get(sourcePath),originalSettings=clone(settings),originalWrites=writes.length;
 for(const patch of [{padPersona:'dualsense-edge'},{gyroOverride:'fps'},{gyroPreset:'fps'},
   {inputOverrides:{outputTarget:{persona:'elite'}}},{enabled:false,padPersona:'elite'}]){
  await assert.rejects(schedule.patchGameCustomProfile(target,patch),/游戏专属不再支持手柄和陀螺仪配置/);
 }
 assert.equal(files.get(sourcePath),originalFile);assert.deepEqual(clone(settings),originalSettings);assert.equal(writes.length,originalWrites);
 const edit={enabled:false},expectedEnabled=entry.enabled;
 clockMs+=3100;const hotkey=await schedule.adjustContinuousPerformanceTdp(1);
 assert.equal(hotkey.applied,true);assert.equal(hotkey.tdp,entry.controls.ac.tdp+1);
 entry.controls.ac.tdp=hotkey.tdp;
 assert.deepEqual(clone(await schedule.loadGameCustomConfig()),initial);
 await schedule.patchGameCustomProfile(target,edit,undefined,{expectedEnabled});
 entry.enabled=false;
 assert.deepEqual(clone(await schedule.loadGameCustomConfig()),initial);
 assert.deepEqual(clone(settings),originalSettings);
 await schedule.patchGameCustomProfile(target,{enabled:true},undefined,{expectedEnabled:false});
 entry.enabled=true;
 assert.deepEqual(clone(await schedule.loadGameCustomConfig()),initial);
 profileReport={pass:true,historicalPanelReplay:'not-run-retired-entry',after:{tdpAfterHotkey:hotkey.tdp,
  savedTdp:entry.controls.ac.tdp,retiredInputRejections:5,otherPerformanceFieldsPreserved:true,framesPreserved:true}};
});
await check('专属启用事务拒绝过期PID/出生时间/设置代次和启用状态，重复创建不覆盖性能',async()=>{
 const target=profileTargetHelpers().captureGameCustomProfileTarget(game,generation),before=clone(await schedule.loadGameCustomConfig());
 const entry=before.entries['a.exe'],originalFile=files.get(sourcePath),originalSettings=clone(settings),originalWrites=writes.length;
 const disable=()=>schedule.patchGameCustomProfile(target,{enabled:false},undefined,{expectedEnabled:true});
 await assert.rejects(schedule.patchGameCustomProfile(target,{controls:entry.controls}),/游戏专属不再支持/);
 await assert.rejects(schedule.patchGameCustomProfile(target,{enabled:'false'}),/专属配置启用状态无效/);
 const originalGame=game,originalGeneration=generation;
 try{
  game={...originalGame,pid:target.pid+1};await assert.rejects(disable(),e=>e instanceof schedule.SkipApplyError);
  game={...originalGame,processCreated:'reused'};await assert.rejects(disable(),e=>e instanceof schedule.SkipApplyError);
  game=originalGame;generation++;await assert.rejects(disable(),/^Error: generation$/);
 }finally{game=originalGame;generation=originalGeneration}
 await assert.rejects(schedule.patchGameCustomProfile(target,{enabled:false},undefined,{expectedEnabled:false}),/专属配置启用状态已变化/);
 assert.equal(files.get(sourcePath),originalFile);assert.deepEqual(clone(settings),originalSettings);assert.equal(writes.length,originalWrites);
 const seed=clone(entry);seed.controls.ac.tdp=3;
 await schedule.patchGameCustomProfile(target,{enabled:false},seed,{createOnly:true});
 assert.deepEqual(clone(await schedule.loadGameCustomConfig()),before);
 await disable();entry.enabled=false;
 await assert.rejects(disable(),/专属配置启用状态已变化/);
 const global=await schedule.getContinuousPerformanceSnapshot('global');clockMs+=3100;
 const result=await schedule.adjustContinuousPerformanceTdp(-1);assert.equal(result.applied,true);assert.equal(result.tdp,global.bank.tdp-1);
 assert.deepEqual(clone(await schedule.loadGameCustomConfig()),before);game=null;
});
await check('自定义手柄TDP的真实App入口保留5W/10W步长，自动手动均遵守硬件与滑块边界，非法步长拒绝',()=>verifyGamepadTdpSteps(schedule));

await check('手柄连续调节移除旧调档冷却，40/150ms连发在自动手动/ACDC/全局专属均保存同一滑块值',()=>verifyGamepadTdpRepeat(schedule));
await check('连续TDP保持上下限和持久化失败保护，不因连发溢出或回退到另一供电侧',async()=>{
 game=null;side='ac';source.value='ac';let snapshot=await schedule.getContinuousPerformanceSnapshot('global');await schedule.updateContinuousPerformanceControls(snapshot.identity,{mode:'manual',tdp:29,tdpCeiling:30});const dcBefore=JSON.stringify((await schedule.getContinuousPerformanceSnapshot('global')).controls.dc);
 clockMs+=40;assert.equal((await schedule.adjustContinuousPerformanceTdp(5)).tdp,30);clockMs+=40;assert.equal((await schedule.adjustContinuousPerformanceTdp(1)).blocked,'boundary');clockMs+=40;assert.equal((await schedule.adjustContinuousPerformanceTdp(-20)).tdp,10);clockMs+=40;assert.equal((await schedule.adjustContinuousPerformanceTdp(-20)).tdp,2);clockMs+=40;assert.equal((await schedule.adjustContinuousPerformanceTdp(-1)).blocked,'boundary');assert.equal(JSON.stringify(settings.performanceSchedule.controls.dc),dcBefore);
 const before=JSON.stringify(settings);failSave=true;clockMs+=40;await assert.rejects(schedule.adjustContinuousPerformanceTdp(1));failSave=false;assert.equal(JSON.stringify(settings),before);clockMs+=40;assert.equal((await schedule.adjustContinuousPerformanceTdp(1)).tdp,3);
});


await check('轮盘 TDP 回执绑定本次原始写入，保存和 Promise 不代替写入确认',async()=>{
 game=null;side='ac';source.value='ac';acceptedLimit=150;
 for(const [index,mode] of ['ack','none','false','throw','ack'].entries()){
   const requested=18+index; // Receipts require an actual adjustment, not an unchanged resubmission.
  tdpWriteMode=mode;const before=writes.filter(w=>w.kind==='tdp').length;
  const snapshot=await schedule.getContinuousPerformanceSnapshot('effective');
  const result=await schedule.updateContinuousPerformanceControls(snapshot.identity,{tdp:requested});
  assert.ok(result.tdpWriteReceipt);assert.equal(result.tdpWriteReceipt.requested,requested);
  assert.equal(result.tdpWriteReceipt.ok,mode==='ack');assert.equal(result.tdpWriteReceipt.proof,mode==='ack'?'write-ack':'unconfirmed');
  assert.equal(result.tdpWriteReceipt.accepted,mode==='ack'?requested:null);
  if(mode==='ack')assert.equal(writes.filter(w=>w.kind==='tdp').length,before+1);
 }
 tdpWriteMode='ack';
});

await check('轮盘排队操作撤回后不能继续保存或写入',async()=>{
 const snapshot=await schedule.getContinuousPerformanceSnapshot('effective'),before=writes.length;
 await assert.rejects(schedule.updateContinuousPerformanceControls(snapshot.identity,{tdp:19},()=>false));assert.equal(writes.length,before);
});
// The mocked float tick, like autofloat.ts, supplies its captured power publication.
function captureFixtureFloatPower(){
 const state=wakePower.getSharedPowerLifecycle(),scope=wakePower.sharedPowerWriteScope(state),
  key=wakePower.sharedPowerOperationKey(state),publication=state?.publicationRevision;
 assert(scope&&key&&publication!==undefined&&!state?.scopeReadbackPending);
 return {scope,publication,current(){
  const latest=wakePower.getSharedPowerLifecycle();
  return !latest?.scopeReadbackPending&&wakePower.sharedPowerOperationKey(latest)===key&&latest?.publicationRevision===publication;
 }};
}
await check('常驻浮动100次所有权检查与核心保持不重复读配置/探测电源',async()=>{
 game=null;side='ac';source.value='ac';tdpWriteMode='ack';acceptedLimit=150;
 let snapshot=await schedule.getContinuousPerformanceSnapshot('global');
 await schedule.updateContinuousPerformanceControls(snapshot.identity,{mode:'auto',tdp:27,tdpCeiling:35,auto:{saving:'aggressive'}});
 assert.ok(residentOwner);await residentOwner.current();
 ownerReads.settings=ownerReads.files=ownerReads.source=0;
 const origin=captureFixtureFloatPower();assert.equal(origin.current(),true);
 for(let i=0;i<100;i++){assert.equal(await residentOwner.current(),true);await residentOwner.applyCore(27,origin)}
 assert.deepEqual(ownerReads,{settings:0,files:0,source:0});
 settings.input={unrelated:'changed'};assert.equal(await residentOwner.current(),true);
 assert.deepEqual(ownerReads,{settings:0,files:0,source:0});
});
await check('浮动检查不再分支ACDC，游戏出生/目录失效仍内存立即拒绝',async()=>{
 const prior={...ownerReads};source.value='dc';assert.equal(await residentOwner.current(),true);source.value='ac';
 game={pid:99,processCreated:'new-birth',name:'fixture.exe'};assert.equal(await residentOwner.current(),false);game=null;
 generation++;assert.equal(await residentOwner.current(),false);generation--;
 assert.deepEqual(ownerReads,prior);
});
await check('已观察的配置变化才重核，控制库变化拒绝旧浮动所有者',async()=>{
 settings.performanceSchedule.controls.ac.tdp=26;
 assert.equal(await residentOwner.current(),false);assert.ok(ownerReads.settings>0);
});
await check('电源事件撤销回调后，旧核心链也立即失效且不检测供电侧',async()=>{
 const before={...ownerReads},offset=writes.length,origin=captureFixtureFloatPower();assert.equal(typeof residentOwner.current.revoke,'function');residentOwner.current.revoke();
 assert.equal(await residentOwner.current(),false);await residentOwner.applyCore(27,origin);assert.deepEqual(ownerReads,before);assert.equal(writes.length,offset);
});

await check('只改TDP的连续编辑不重套CPU、不停止重启浮动或FPS资源',async()=>{
 const cost=[];game=null;side='ac';source.value='ac';tdpWriteMode='ack';acceptedLimit=150;
 for(const mode of ['manual','auto']){
  let snapshot=await schedule.getContinuousPerformanceSnapshot('effective');
  await schedule.updateContinuousPerformanceControls(snapshot.identity,{mode,tdp:20,tdpCeiling:50,auto:{saving:'aggressive'}});
  const offset=writes.length,reads={...ownerReads},started=performance.now();
  for(let n=0;n<50;n++){snapshot=await schedule.getContinuousPerformanceSnapshot('effective');const updated=await schedule.updateContinuousPerformanceControls(snapshot.identity,{tdp:21+n%5});assert.equal(updated.bank.tdp,21+n%5);assert.equal(updated.tdpWriteReceipt.accepted,21+n%5);assert.equal(updated.tdpWriteReceipt.ok,true);}
  const delta=writes.slice(offset),row={mode,edits:50,cpuWrites:delta.filter(w=>w.kind==='cpu').length,floatStops:delta.filter(w=>w.kind==='stop').length,floatStarts:delta.filter(w=>w.kind==='float').length,fpsActions:delta.filter(w=>w.kind==='fps').length,tdpWrites:delta.filter(w=>w.kind==='tdp').length,settingsReads:ownerReads.settings-reads.settings,fileReads:ownerReads.files-reads.files,sourceReads:ownerReads.source-reads.source,wallMs:performance.now()-started};cost.push(row);
 }
 console.log('TDP_ONLY_COST '+JSON.stringify(cost));
 assert.ok(cost.every(c=>c.tdpWrites===c.edits),'each changed TDP still writes exactly once');
 assert.ok(cost.every(c=>c.cpuWrites===0&&c.floatStops===0&&c.floatStarts===0&&c.fpsActions===0),'TDP-only edits must preserve the existing CPU/monitor/FPS owner');
});

await check('TDP字段提交后快捷操作撤销，旧增量不能绕过新admit写硬件',async()=>{
 game=null;side='ac';source.value='ac';tdpWriteMode='ack';acceptedLimit=150;
 let snapshot=await schedule.getContinuousPerformanceSnapshot('effective');await schedule.updateContinuousPerformanceControls(snapshot.identity,{mode:'auto',tdp:30,tdpCeiling:50,auto:{saving:'aggressive'}});
 snapshot=await schedule.getContinuousPerformanceSnapshot('effective');const before=writes.filter(w=>w.kind==='tdp').length;let allowed=true;afterSettingsCommit=()=>{allowed=false};
 try{await assert.rejects(schedule.updateContinuousPerformanceControls(snapshot.identity,{tdp:31},()=>allowed));}
 finally{afterSettingsCommit=null}
 assert.equal(writes.filter(w=>w.kind==='tdp').length,before);assert.equal(settings.performanceSchedule.controls.ac.tdp,31);
 const current=await schedule.getContinuousPerformanceSnapshot('effective');const recovered=await schedule.updateContinuousPerformanceControls(current.identity,{tdp:32},()=>true);assert.equal(recovered.tdpWriteReceipt.accepted,32);
});

await check(fpsCommitCase,()=>verifyFpsCommitScope(schedule));

await check('Remembered manual core mode restores without a TDP receipt; automatic mode still requires the initial wattage', async()=>{
 game=null;side='ac';source.value='ac';tdpWriteMode='ack';acceptedLimit=150;
 const editor=freshSchedule();
 const initial=await editor.getContinuousPerformanceSnapshot('global');
 const manual=await editor.updateContinuousPerformanceControls(initial.identity,{mode:'manual',manual:{coreMode:'littleOnly'}});
 if(manual.powerScheme!=='yeman') await editor.updateContinuousPerformanceControls(manual.identity,{powerScheme:'yeman'});
 assert.equal(settings.performanceSchedule.controls.ac.manual.coreMode,'littleOnly');
 const restarted=freshSchedule(), offset=writes.length;
 try {
  tdpWriteMode='none';
  const result=await restarted.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true,restoreRemembered:true,withReceipt:true});
  assert.equal(result.application.tdp.accepted,null);
  assert.equal(result.application.tdp.ok,false);
  assert.deepEqual(writes.slice(offset).filter(row=>row.kind==='core'),[{kind:'core',side:'ac',mode:'only-small'}]);
  tdpWriteMode='ack';
  const count=writes.length;
  assert.equal(await restarted.reconcilePerformanceScheduleTdp(),true);
  assert.deepEqual(writes.slice(count).map(row=>row.kind),['tdp']);
  const beforeCore=await restarted.getContinuousPerformanceSnapshot('global');
  const coreStart=writes.length;
  const edited=await restarted.updateContinuousPerformanceControls(beforeCore.identity,{manual:{coreMode:'bigOnly'}});
  assert.equal(edited.bank.manual.coreMode,'bigOnly');
  assert.equal(settings.performanceSchedule.controls.ac.manual.coreMode,'bigOnly');
  const coreEdit=writes.slice(coreStart);
  assert.deepEqual(coreEdit.filter(row=>row.kind==='core'),[{kind:'core',side:'ac',mode:'only-big'}]);
  assert.deepEqual(coreEdit.filter(row=>['cpu','tdp','stop','float','fps'].includes(row.kind)).map(row=>row.kind),[],
    'manual core edits must not reapply unrelated performance controls');
  const snapshot=await editor.getContinuousPerformanceSnapshot('global');
  await editor.updateContinuousPerformanceControls(snapshot.identity,{mode:'auto'});
  tdpWriteMode='none';
  const autoOffset=writes.length;
  const auto=await freshSchedule().restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true,restoreRemembered:true,withReceipt:true});
  assert.equal(auto.ownership,'auto');
  assert.equal(auto.application.tdp.ok,false);
  assert.deepEqual(writes.slice(autoOffset).filter(row=>row.kind==='core'),[]);
 } finally {tdpWriteMode='ack';}
});

await check('Manual core edits belong to the current panel, even without a TDP acknowledgement',async()=>{
 game=null;side='ac';source.value='ac';tdpWriteMode='none';
 const service=freshSchedule();
 const saved=()=>service.getContinuousPerformanceSnapshot('global');
 let panelOpen=true;
 try{
  const initial=await saved();
  const manual=await service.updateContinuousPerformanceControls(initial.identity,{mode:'manual',manual:{coreMode:'littleOnly'}},()=>panelOpen);
  assert.equal(manual.powerScheme,'yeman');
  assert.equal(manual.tdpWriteReceipt.ok,false);
  const verifyCore=async(mode,expected)=>{
   const before=await saved(),start=writes.length;
   await service.updateContinuousPerformanceControls(before.identity,{manual:{coreMode:mode}},()=>true);
   assert.equal((await saved()).bank.manual.coreMode,mode);
   assert.deepEqual(writes.slice(start),[{kind:'core',side:'ac',mode:expected}]);
  };
  await verifyCore('bigOnly','only-big');
  panelOpen=false;
  await verifyCore('littleOnly','only-small');
  let admitted=true;
  const current=await saved(),start=writes.length;
  afterSettingsCommit=()=>{admitted=false;};
  await assert.rejects(service.updateContinuousPerformanceControls(current.identity,{manual:{coreMode:'bigOnly'}},()=>admitted));
  assert.equal(settings.performanceSchedule.controls.ac.manual.coreMode,'bigOnly');
  assert.deepEqual(writes.slice(start),[]);
 }finally{afterSettingsCommit=null;tdpWriteMode='ack';}
});

await check('Core-only edits preserve saved watts when a temporary device limit is lower, including before runtime restore',async()=>{
 game=null;side='ac';source.value='ac';tdpWriteMode='ack';
 const max=yeman.getTdpHardwareMaximum;
 try{
  for(const mode of ['manual','auto']){
   const editor=freshSchedule();
   const initial=await editor.getContinuousPerformanceSnapshot('global');
   const prior=await editor.updateContinuousPerformanceControls(initial.identity,{
    mode,tdp:30,tdpCeiling:50,manual:{coreMode:'bigFirst'},auto:{coreSplit:25,coreLow:'bigFirst',coreHigh:'bigFirst'}
   });
   assert.equal(prior.bank.tdp,30);
   const cold=freshSchedule();
   yeman.getTdpHardwareMaximum=()=>20;
   const current=await cold.getContinuousPerformanceSnapshot('global');
   assert.equal(current.hardwareMaximum,20);
   const start=writes.length;
   const patch=mode==='manual'?{manual:{coreMode:'littleOnly'}}:{auto:{coreHigh:'littleOnly'}};
   const result=await cold.updateContinuousPerformanceControls(current.identity,patch);
   const expected=clone(prior.bank);
   if(mode==='manual')expected.manual.coreMode='littleOnly';
   else expected.auto.coreHigh='littleOnly';
   assert.deepEqual(clone(result.bank),expected);
   assert.deepEqual(clone(settings.performanceSchedule.controls.ac),expected);
   assert.deepEqual(writes.slice(start),[],'a saved core rule cannot start an idle schedule');
   const capped=await cold.updateContinuousPerformanceControls(result.identity,{tdpCeiling:45});
   assert.equal(capped.bank.tdpCeiling,20,'an explicit wattage change still observes the device limit');
   assert.equal(capped.bank.tdp,20);
   yeman.getTdpHardwareMaximum=max;
  }
 }finally{yeman.getTdpHardwareMaximum=max;}
});

await check('CPU and mode edits keep saved watts through a temporary hardware cap and restart',async()=>{
 game=null;side='ac';source.value='ac';tdpWriteMode='ack';acceptedLimit=150;
 const max=yeman.getTdpHardwareMaximum;
 try{
  const service=freshSchedule(),initial=await service.getContinuousPerformanceSnapshot('global');
  let current=await service.updateContinuousPerformanceControls(initial.identity,{
   mode:'auto',tdp:30,tdpCeiling:50,auto:{bias:50,coreSplit:25},manual:{frequencyMHz:4000,unlimited:false}
  });
  const other=clone(current.controls.dc);
  yeman.getTdpHardwareMaximum=()=>20;
  for(const patch of [{auto:{bias:75}},{mode:'manual'},{manual:{frequencyMHz:3500}},{mode:'auto'}]){
   const start=writes.length;
   current=await service.updateContinuousPerformanceControls(current.identity,patch);
   assert.deepEqual(writes.slice(start).filter(row=>row.kind==='tdp').map(row=>row.w),[20]);
   const saved=settings.performanceSchedule.controls.ac;
   assert.deepEqual([saved.tdp,saved.tdpCeiling,saved.auto.coreSplit],[30,50,25],JSON.stringify(patch));
   assert.deepEqual(clone(current.controls.dc),other);
  }
  yeman.getTdpHardwareMaximum=max;
  const restarted=freshSchedule(),start=writes.length;
  await restarted.restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true,restoreRemembered:true});
  assert.deepEqual(writes.slice(start).filter(row=>row.kind==='tdp').map(row=>row.w),[30]);
  const {bank}=await restarted.getContinuousPerformanceSnapshot('global');
  assert.deepEqual([bank.tdp,bank.tdpCeiling,bank.auto.coreSplit,bank.auto.bias,bank.manual.frequencyMHz],[30,50,25,75,3500]);
  yeman.getTdpHardwareMaximum=()=>20;
  const snapshot=await restarted.getContinuousPerformanceSnapshot('global');
  const targetOnly=await restarted.updateContinuousPerformanceControls(snapshot.identity,{tdp:18});
  assert.deepEqual([targetOnly.bank.tdp,targetOnly.bank.tdpCeiling,targetOnly.bank.auto.coreSplit],[18,50,25]);
  const ceiling=await restarted.updateContinuousPerformanceControls(targetOnly.identity,{tdpCeiling:16});
  assert.deepEqual([ceiling.bank.tdp,ceiling.bank.tdpCeiling,ceiling.bank.auto.coreSplit],[16,16,16]);
 }finally{yeman.getTdpHardwareMaximum=max;}
});

await check('Temporary hardware minimum does not raise a saved target or invalidate it on a CPU edit', async()=>{
 game=null;side='ac';source.value='ac';tdpWriteMode='ack';acceptedLimit=150;
 const minimum=yeman.getTdpHardwareMinimum;
 try{
  const editor=freshSchedule(),initial=await editor.getContinuousPerformanceSnapshot('global');
  const prior=await editor.updateContinuousPerformanceControls(initial.identity,{mode:'auto',tdp:8,tdpCeiling:30,auto:{bias:50}});
  yeman.getTdpHardwareMinimum=()=>12;
  const from=writes.length;
  const result=await editor.updateContinuousPerformanceControls(prior.identity,{auto:{bias:70}});
  assert.deepEqual(writes.slice(from).filter(row=>row.kind==='tdp'),[]);
  assert.equal(result.tdpWriteReceipt.ok,false);
  assert.equal(result.bank.auto.bias,70);
  assert.equal(settings.performanceSchedule.controls.ac.tdp,8);
  assert.notEqual(settings.performanceSchedule.controls.ac.tdpValid,false);
  yeman.getTdpHardwareMinimum=minimum;
  const start=writes.length;
  await freshSchedule().restorePerformanceScheduleIfConfigured('ac',{automaticOnly:true,restoreRemembered:true});
  assert.deepEqual(writes.slice(start).filter(row=>row.kind==='tdp').map(row=>row.w),[8]);
 }finally{yeman.getTdpHardwareMinimum=minimum;}
});

await check('A legacy boot performance preset preserves saved SMT, while an explicit default can clear it', async()=>{
 const editor=freshSchedule();
 const initial=await editor.getContinuousPerformanceSnapshot('global');
 await editor.updateContinuousPerformanceControls(initial.identity,{hyperThreadMode:'off'});
 assert.equal(settings.performanceSchedule.hyperThreadPolicy,'off');
 const legacy=clone(settings.performanceSchedule);
 delete legacy.hyperThreadPolicy;
 const frames=frameModel.frameRatePair(settings.rtss.frameRates);
 const boot=freshSchedule();
 await boot.applyPerformanceConfiguration(legacy,frames,{withReceipt:true});
 assert.equal(settings.performanceSchedule.hyperThreadPolicy,'off');
 assert.equal((await boot.getContinuousPerformanceSnapshot('global')).hyperThreadMode,'off');
 await boot.applyPerformanceConfiguration({...legacy,hyperThreadPolicy:'default'},frames,{withReceipt:true});
 assert.equal(settings.performanceSchedule.hyperThreadPolicy,'default');
 assert.equal((await boot.getContinuousPerformanceSnapshot('global')).hyperThreadMode,'default');
});

await check('Manual power scheme retains the submitted publication at the scheduler commit',async()=>{
 game=null;side='ac';source.value='ac';
 const editor=freshSchedule();
 let current=await editor.getContinuousPerformanceSnapshot('global');
 if(current.bank.mode!=='manual')current=await editor.updateContinuousPerformanceControls(current.identity,{mode:'manual'});
 const scheme=current.powerScheme==='besteff'?'bal':'besteff';
 const before=JSON.stringify(settings);
 const run=(owner)=>editor.updateContinuousPerformanceControls(current.identity,{powerScheme:scheme},owner.current,undefined,owner);
 const originalSelection=yeman.ensureSelectedPowerScheme;
 let forwarded;
 yeman.ensureSelectedPowerScheme=async (selected,checkpoint,_read,permit)=>{
  assert.equal(selected,scheme);
  assert.equal(await checkpoint(),true);
  forwarded=permit;
 };
 try{
  const old=captureFixtureFloatPower();
  scopedFrameCommit=async scoped=>{assert.equal(scoped.powerPublicationRevision,old.publication);publishWakePower({});await scoped.confirm();};
  await assert.rejects(run(old));assert.equal(JSON.stringify(settings),before);
  assert.equal(forwarded,undefined);
  const fresh=captureFixtureFloatPower();
  scopedFrameCommit=async scoped=>{assert.equal(scoped.powerPublicationRevision,fresh.publication);await scoped.confirm();};
  assert.equal((await run(fresh)).powerScheme,scheme);
  assert.equal(forwarded?.operationKey,fresh.key);
  assert.equal(forwarded.wire.powerPublicationRevision,fresh.publication);
  assert.deepEqual(forwarded.wire.powerScope,fresh.scope);
 }finally{scopedFrameCommit=undefined;yeman.ensureSelectedPowerScheme=originalSelection;}
});

await check('浮动保护: AC/DC 缺项默认开，显式关闭持久化，旧专属独立，手动不触发',()=>{
 for(const side of ['ac','dc']){
  const original=models.defaultContinuousBank(side);
  assert.equal(original.auto.floatProtection,true);
  assert.equal(models.defaultContinuousBank(side,'desktop').auto.floatProtection,true);
  const absent=clone(original);delete absent.auto.floatProtection;
  assert.equal(models.normalizeContinuousBank(absent,side).auto.floatProtection,true);
  for(const value of [undefined,null,'true',1,false,{}]){
   const input=clone(original);input.auto.floatProtection=value;
   assert.notEqual(models.normalizeContinuousBank(input,side).auto.floatProtection,true);
   if(typeof value!=='boolean')assert.throws(()=>models.patchContinuousBank(original,{auto:{floatProtection:value}},side));
  }
  const enabled=models.patchContinuousBank(original,{auto:{floatProtection:true}},side);
  assert.equal(enabled.auto.floatProtection,true);assert.deepEqual(clone(enabled.manual),clone(original.manual));
  const manual=models.patchContinuousBank(enabled,{mode:'manual'},side);
  assert.throws(()=>models.patchContinuousBank(manual,{auto:{floatProtection:true}},side));
  const disabled=models.patchContinuousBank(enabled,{auto:{floatProtection:false}},side);
  assert.equal(disabled.auto.floatProtection,false);
  assert.equal(models.normalizeContinuousBank(clone(disabled),side).auto.floatProtection,false);
  assert.equal(models.patchContinuousBank(disabled,{auto:{bias:65}},side).auto.floatProtection,false);
  assert.deepEqual(clone(models.patchContinuousBank(disabled,{auto:{floatProtection:true}},side)),clone(original));
  const global=schedule.defaultPerformanceScheduleConfig();global.controls=models.normalizeContinuousControls();global.controls[side]=disabled;
  const legacy={enabled:true,ac:global.profiles.ac.performance,dc:global.profiles.dc.performance};
  assert.equal(schedule.continuousControlsForEntry(legacy,global)[side].auto.floatProtection,true);
 }
});
await check('CPU保护: Win5 缺电池项和旧档位实际接管，双侧独立关闭后重新读取',async()=>{
 const saved=clone(settings),previous=game,originalFile=files.get(sourcePath);
 try{
  acceptedLimit=150;tdpWriteMode='ack';
  for(const path of ['win5','legacy','dedicated'])for(const supply of ['ac','dc']){
   const legacy=path!=='win5';
   game=path==='dedicated'?{name:'legacy-guard.exe',path:'C:/Games/legacy-guard.exe',pid:700,processCreated:'100700'}:null;
   side=source.value=supply;residentOwner=null;
   const cfg=schedule.defaultPerformanceScheduleConfig();cfg.enabled=cfg.configured=true;cfg.suspended=false;
   if(legacy){
    delete cfg.controls;
    settings.cpu={active:'balanced',profiles:{balanced:{acFreq:2900,dcFreq:2100,acAggr:64,dcAggr:32,acTurbo:true,dcTurbo:false}}};
    for(const key of ['ac','dc'])Object.assign(cfg.profiles[key][cfg.active[key]],{cpuPreset:'balanced',cpuTarget:'none'});
    if(game)files.set(sourcePath,JSON.stringify({version:1,entries:{[game.name]:{enabled:true,ac:cfg.profiles.ac[cfg.active.ac],dc:cfg.profiles.dc[cfg.active.dc]}},rtss:{}}));
   }else {
    cfg.controls=models.normalizeContinuousControls();
    cfg.controls.ac.auto.bias=80;cfg.controls.dc.auto.bias=65;
    cfg.controls[supply].auto.saving='none';
    delete cfg.controls.dc.auto.floatProtection;
   }
   settings.performanceSchedule=clone(cfg);
   const service=freshSchedule(),snap=await service.getContinuousPerformanceSnapshot('effective',supply);
   assert.equal(snap.identity.scope,game?'dedicated':'global');
   assert.equal(snap.controls.ac.auto.floatProtection,true);assert.equal(snap.controls.dc.auto.floatProtection,true);
   assert.equal(await service.restorePerformanceScheduleIfConfigured(supply,{restoreRemembered:true}),'auto');
   assert.equal(residentOwner?.bank.auto.floatProtection,true,supply+'/'+legacy);
   assert.equal(residentOwner.current.isCurrent(),true);
   if(legacy){
    assert.equal(residentOwner.bank.manual.frequencyMHz,supply==='ac'?2900:2100);
    assert.equal(await residentOwner.current(),true);
    settings.cpu={...settings.cpu,revisionProbe:path+supply};
    assert.equal(residentOwner.current.isCurrent(),false);assert.equal(await residentOwner.current(),false);continue;
   }
   assert.equal(residentOwner.bank.auto.saving,'none');
   const snapshot=await service.getContinuousPerformanceSnapshot('global',supply);
   await service.updateContinuousPerformanceControls(snapshot.identity,{auto:{floatProtection:false}});
   const reread=await freshSchedule().getContinuousPerformanceSnapshot('global',supply);
   assert.equal(reread.bank.auto.floatProtection,false);assert.equal(reread.controls[supply==='ac'?'dc':'ac'].auto.floatProtection,true);
  }
 }finally{settings=saved;game=previous;files.set(sourcePath,originalFile);side=source.value='ac';residentOwner=null;}
});
await check('浮动保护: 公用 AC/DC 和游戏专属分别保存、读回、关闭；旧常驻不能授权原保护',async()=>{
 game=null;side='ac';source.value='ac';tdpWriteMode='ack';acceptedLimit=150;
 const editor=freshSchedule();let s=await editor.getContinuousPerformanceSnapshot('global');
 s=await editor.updateContinuousPerformanceControls(s.identity,{mode:'auto',tdp:30,tdpCeiling:35,auto:{bias:65,saving:'aggressive',floatProtection:false}});
 const before=clone(s.controls),manual=clone(s.bank.manual);
 s=await editor.updateContinuousPerformanceControls(s.identity,{auto:{floatProtection:true}});
 assert.equal(s.bank.auto.floatProtection,true);assert.equal(settings.performanceSchedule.controls.ac.auto.floatProtection,true);
 assert.equal((await freshSchedule().getContinuousPerformanceSnapshot('global')).bank.auto.floatProtection,true);
 assert.equal(s.bank.auto.bias,65);assert.deepEqual(clone(s.bank.manual),manual);assert.deepEqual(clone(s.controls.dc),before.dc);
 const old=residentOwner;assert.equal(await old.current(),true);assert.equal(old.current.isCurrent(),true);
 s=await editor.updateContinuousPerformanceControls(s.identity,{auto:{floatProtection:false}});
 assert.equal(old.current.isCurrent(),false);assert.deepEqual(clone(s.controls),before);
 assert.equal(settings.performanceSchedule.controls.ac.auto.floatProtection,false);
 assert.equal((await freshSchedule().getContinuousPerformanceSnapshot('global','ac')).bank.auto.floatProtection,false);
 const off=await editor.getContinuousPerformanceSnapshot('global','dc'),writeCount=writes.length;
 const dc=await editor.updateContinuousPerformanceControls(off.identity,{mode:'auto',auto:{floatProtection:true}});
 assert.equal(dc.bank.auto.floatProtection,true);assert.notEqual(dc.controls.ac.auto.floatProtection,true);assert.equal(writes.length,writeCount);
 const savedGlobal=JSON.stringify(settings.performanceSchedule.controls);
 game={name:'fp-guard.exe',path:'C:/Games/fp-guard.exe',pid:695,processCreated:'100695'};
 const config=await editor.loadPerformanceSchedule(),file=clone(await editor.loadGameCustomConfig());
 file.entries['fp-guard.exe']={enabled:true,displayName:'Guard',controls:before,ac:clone(config.profiles.ac.performance),dc:clone(config.profiles.dc.performance)};
 await editor.saveGameCustomConfig(file);
 const initial=await editor.getContinuousPerformanceSnapshot('effective');assert.equal(initial.identity.scope,'dedicated');
 const active=await editor.updateContinuousPerformanceControls(initial.identity,{auto:{floatProtection:true}});
 assert.equal(active.bank.auto.floatProtection,true);assert.equal((await freshSchedule().getContinuousPerformanceSnapshot('effective')).bank.auto.floatProtection,true);
 const offAgain=await editor.updateContinuousPerformanceControls(active.identity,{auto:{floatProtection:false}});
 assert.notEqual(offAgain.bank.auto.floatProtection,true);assert.equal(JSON.stringify(settings.performanceSchedule.controls),savedGlobal);
 assert.notEqual((await freshSchedule().getContinuousPerformanceSnapshot('effective')).bank.auto.floatProtection,true);
 const mirror=evaluate('src/bridge/deckyPerformanceActions.ts',{
  './performanceControls':models,'../../decky-plugin/src/performanceModel':evaluate('decky-plugin/src/performanceModel.ts')
 });
 let revision=0;
 const project=s=>mirror.performanceMirrorView(s,String(++revision));
 const guard=v=>v.controls.find(c=>c.key==='floatProtection');
 for(const supply of ['ac','dc']){
  side=source.value=supply;
  const owner=freshSchedule();
  let current=await owner.getContinuousPerformanceSnapshot('effective');
  if(current.bank.mode==='manual'){
   assert.equal(guard(project(current)),undefined);
   current=await owner.updateContinuousPerformanceControls(current.identity,mirror.performanceMirrorPatch({mode:'auto'},project(current)));
  }
  const view=project(current),other=supply==='ac'?'dc':'ac';
  assert.equal(view.scope,'game');assert.equal(view.side,supply);
  const prior=current.bank.auto.floatProtection;
  assert.equal(guard(view)?.value,prior);
  await owner.updateContinuousPerformanceControls(current.identity,mirror.performanceMirrorPatch({floatProtection:!prior},view));
  const reopened=freshSchedule(),saved=await reopened.getContinuousPerformanceSnapshot('effective');
  assert.equal(saved.bank.auto.floatProtection,!prior);
  assert.deepEqual(clone(saved.controls[other]),clone(current.controls[other]));
  await reopened.updateContinuousPerformanceControls(saved.identity,{auto:{floatProtection:prior}});
  assert.equal(guard(project(await freshSchedule().getContinuousPerformanceSnapshot('effective'))).value,prior);
  assert.equal(JSON.stringify(settings.performanceSchedule.controls),savedGlobal);
 }
 game=null;
 for(const supply of ['dc','ac']){
  side=source.value=supply;
  const restored=project(await freshSchedule().getContinuousPerformanceSnapshot('effective'));
  assert.equal(restored.scope,'global');
  assert.equal(guard(restored).value,JSON.parse(savedGlobal)[supply].auto.floatProtection);
 }
});
await check('自动概览合并普通回执，保留故障和其他操作反馈',()=>{
 const s={configured:true,side:'ac',actualSide:'ac',bank:models.defaultContinuousBank('ac')};
 const ack={mode:'ac',watts:30};
 assert.equal(models.continuousPerformanceDataNotice(s,ack,true),'');
 assert.match(models.continuousPerformanceDataNotice(s,ack),/当前写入回执 30 W/);
 s.bank.tdpValid=false;s.bank.cpuValid=false;
 assert.match(models.continuousPerformanceDataNotice(s,ack,true),/TDP 源数据异常.*CPU 参数未确认/);
 const receipt={requested:30,accepted:30,ok:true,proof:'write-ack'};
 assert.equal(models.continuousPerformanceSaveNotice({tdpWriteReceipt:receipt},true),'设置已保存');
 assert.match(models.continuousPerformanceSaveNotice({tdpWriteReceipt:{...receipt,ok:false},frameRateDispatchError:'失败'},true),/写入未确认.*RTSS 下发失败/);
});
await check('浮动保护: 实际调度与浮动联动，已确认例外只在同侧生效；关闭后不再越限',async()=>{
 const {floatFixture:ff}=await import('./continuous_float_runtime_selftest.mjs');
 await ff.reset();realFloatBackend=ff.runtime;
 const service=freshSchedule(),events=[];game={name:'guard-owner.exe',path:'C:/Games/guard-owner.exe',pid:101,processCreated:'100101'};
 side=source.value='ac';acceptedLimit=150;tdpWriteMode='ack';
 ff.bind({game:()=>game,repository,yeman,monitor:()=>{
  const ts=ff.now();
  return {topActive:true,fpsActive:true,hwDown:false,collectedAt:ts,heartbeatAt:ts,hwinfoOkAt:ts,
   top:{ts,tdpW:20,cpuPowerValid:true,cpuUsage:15,cpuUsageValid:true,cpuUsageTs:ts,coreUsage:[12,78.5,8,10],coreUsageTs:ts,
    gpuName:'Selected iGPU',gpuSelectionPresent:true,gpuUsagePct:50,
    displayedFramerate:{source:'pm-game-app',pid:game.pid,processCreated:game.processCreated,game:game.name,
     fps:43,fps1:9.6,frameCount:43,observedAt:ts,validUntil:ts+2500,pollPeriodMs:1000}}};
 }});
 const stop=service.subscribeFloatProtection(value=>events.push(value?.limitMHz??null));
 try{
  const current=await service.getContinuousPerformanceSnapshot('effective');
  // Pin the target instead of inheriting an earlier FPS test's setting.
  // Force a real bank transition; an unchanged bank with only an FPS edit does not start an owner.
  const baseline=await service.updateContinuousPerformanceControls(current.identity,{mode:'auto',auto:{floatProtection:false,bias:65,saving:'aggressive'},tdp:current.bank.tdp===30?29:30,tdpCeiling:35,
   frameRate:{fps:60,lastFps:60,ceiling:60}});
  const firstReads=async()=>{
   await ff.runtime.__test.settled();assert.equal(ff.runtime.getFloatInfo().target,60);
   const before={...ownerReads};await ff.step();
   // The post-commit readback can change the cached game document identity.
   // Compare its single reconciliation against the ordinary OFF path.
   return Object.fromEntries(Object.keys(before).map(k=>[k,ownerReads[k]-before[k]]));
  };
  const normal=await firstReads();assert.deepEqual(events,[]);
  const active=await service.updateContinuousPerformanceControls(baseline.identity,{auto:{floatProtection:true}});
  assert.equal(active.frameRates.ac.fps,60);assert.equal(active.bank.auto.floatProtection,true);
  const saved=JSON.stringify(settings),guarded=await firstReads();
  assert.deepEqual(guarded,normal);assert(guarded.source<=1&&guarded.settings<=1&&guarded.files<=2);
  const before={...ownerReads};for(let i=0;i<6;i++)await ff.step();
  console.log('FLOAT_PROTECTION_READS '+JSON.stringify({previousTarget:current.frameRates.ac.fps,normal,guarded,steady:Object.fromEntries(Object.keys(before).map(k=>[k,ownerReads[k]-before[k]]))}));
  assert.deepEqual(events,[3800],JSON.stringify({info:ff.runtime.getFloatInfo(),state:ff.runtime.__test.state(),bank:ff.runtime.__test.bank(),writes:ff.writes()}));assert.equal(ff.writes().cpu.at(-1).acFreq,3800);
  assert.deepEqual(ownerReads,before);assert.equal(JSON.stringify(settings),saved);
  const off=await service.updateContinuousPerformanceControls(active.identity,{auto:{floatProtection:false}});
  await ff.runtime.__test.settled();
  assert.notEqual(off.bank.auto.floatProtection,true);assert.equal(ff.writes().cpu.at(-1).acFreq,2300);
  for(let n=0;n<35;n++)await ff.step();
  assert.deepEqual(events,[3800,null]);assert.equal(ff.writes().cpu.filter(p=>p.acFreq>2300).length,1);
  // Re-enter through the schedule with neither game, savings, nor a frame target.
  game=null;
  const desktop=await service.getContinuousPerformanceSnapshot('effective');
  ff.bind({monitor:()=>{
   const ts=ff.now();
   return {topActive:true,fpsActive:false,heartbeatAt:ts,collectedAt:ts,hwDown:false,
    top:{ts,cpuUsage:12,cpuUsageTs:ts,cpuUsageValid:true,coreUsageTs:ts,coreUsage:[98,4,9],tdpW:10}};
  }});
  const daily=await service.updateContinuousPerformanceControls(desktop.identity,{mode:'auto',auto:{floatProtection:true,bias:100,saving:'none'},
   frameRate:{fps:0,lastFps:60,ceiling:0}});
  await ff.runtime.__test.settled();assert.equal(ff.runtime.getFloatInfo().target,0);
  await ff.step();assert.equal(events.at(-1),2700);assert.equal(ff.runtime.getFloatInfo().protection.pid,0);
  assert.equal(daily.bank.auto.saving,'none');assert.equal(daily.bank.auto.bias,100);
  await service.updateContinuousPerformanceControls(daily.identity,{auto:{floatProtection:false}});
  assert.equal(ff.runtime.getFloatInfo().enabled,false);assert.equal(events.at(-1),null);
  assert.equal(writes.filter(x=>x.kind==='cpu').at(-1).acFreq,1200);
 }finally{stop();await ff.runtime.disableFloat();realFloatBackend=null;game=null;}
});
const result={pass:true,count:cases.length,cases};
writePrimary?.(result);
preparePerformanceEvidence(output,'profile-input-hotkey-interleave.json',evidenceOptions)?.(profileReport);
console.log(JSON.stringify(result,null,2));
}
} finally { stopFixturePower(); }
}

