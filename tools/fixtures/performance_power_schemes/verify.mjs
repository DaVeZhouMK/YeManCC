// Explicit extension of performance_entry_parity_selftest; no parent gate or hardware access.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {preparePerformanceEvidence} from '../performance_entry_evidence.mjs';
import {createPerformanceMemoryFixture as fixture,evaluatePerformanceModule as evaluate,models,frames} from '../performance_memory_fixture.mjs';
const require=createRequire(path.resolve('package.json')),ts=require('typescript');
const read=file=>fs.readFileSync(file,'utf8'),clone=x=>structuredClone(x),plain=x=>JSON.parse(JSON.stringify(x));
const schemes=['yeman','besteff','bal','bestperf'],sides=['ac','dc'];
const tracked=[
 'tools/performance_entry_parity_selftest.mjs','tools/fixtures/performance_memory_fixture.mjs','tools/fixtures/performance_power_schemes/verify.mjs',
 'tools/fixtures/performance_entry_evidence.mjs',
 'src/bridge/performanceControls.ts','src/bridge/frameRateModel.ts','src/bridge/controllerPersona.ts','src/bridge/settingsSnapshot.ts',
 'src/bridge/performanceSchedule.ts','src/bridge/gamePolicyRuntime.ts','src/bridge/gameCorePolicy.ts','src/bridge/deckyPerformanceActions.ts','decky-plugin/src/performanceModel.ts','src/components/ContinuousPerformancePanel.vue',
 'src/App.vue','src/bridge/yeman.ts','src/bridge/pcieLinkSavings.ts','src/bridge/quickActionLock.ts','src/bridge/bootModes.ts','src/bridge/bootModeModel.ts','src/bridge/bootModeSharedShortcuts.ts','src/bridge/screenTouchpadDefaults.ts',
 'src/bridge/powerLifecycleState.ts','src/bridge/inputConfigHash.ts','src/bridge/inputApplicationReceipt.ts','src/bridge/settingsBaseline.ts','PowerControl/settings-baseline.json',
];
const hash=file=>({path:path.resolve(file),bytes:fs.statSync(file).size,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex')});
const identity=inputs=>Array.from(inputs,hash);
const mirror=evaluate(read('decky-plugin/src/performanceModel.ts'));
const adapter=evaluate(read('src/bridge/deckyPerformanceActions.ts'),{'../../decky-plugin/src/performanceModel':mirror,'./performanceControls':models});
function gateway(f,onUpdate){
 const lock=evaluate(read('src/bridge/quickActionLock.ts'));
 const power={phase:'ready',known:true,hardwareWritesAllowed:true,generation:1,suspendSerial:0,observedNotificationSequence:0,publicationRevision:0};
 const performancePowerPermit={operationKey:f.sharedPowerOperationKey(power),wire:{powerScope:[1,0,0],powerPublicationRevision:0},current:()=>true};
 const actual=adapter.createPerformanceMirrorActions({allowed:()=>true,read:()=>f.schedule.getContinuousPerformanceSnapshot(),
  update:(identity,patch,admit,permit)=>{
   onUpdate?.(identity,patch,admit,permit);
   return f.schedule.updateContinuousPerformanceControls(identity,patch,admit,undefined,{scope:permit.wire.powerScope,publication:permit.wire.powerPublicationRevision,key:permit.operationKey,current:permit.current});
  },power:async()=>power,acquire:lock.tryAcquireQuickAction});
 return {async send(patch,snapshot){const current=snapshot??await f.schedule.getContinuousPerformanceSnapshot();return actual.execute({patch},{generation:1,performancePowerPermit,controlAdmission:{performance:adapter.performanceMirrorSource(current)},checkpoint(){}})}};
}
async function edit(f,patch,scope='effective',side){const s=await f.schedule.getContinuousPerformanceSnapshot(scope,side);return f.schedule.updateContinuousPerformanceControls(s.identity,patch)}
function seedPair(f,pair){f.settings.performanceSchedule.powerSchemes=clone(pair)}
function clear(f){f.effects.length=0;f.hardwareWrites.length=0;f.schemeAttempts.length=0;f.corePolicyCalls.length=0}
function counts(f){return {tdp:f.hardwareWrites.filter(w=>w.kind==='tdp').length,cpu:f.hardwareWrites.filter(w=>w.kind==='cpu').length,core:f.hardwareWrites.filter(w=>w.kind==='core').length,
 schemeAttempts:clone(f.schemeAttempts),schemeWrites:f.hardwareWrites.filter(w=>w.kind==='selected-scheme'),floating:f.floating,ownerSide:f.ownerSide,activeScheme:f.activeScheme,effects:clone(f.effects),tasks:[...f.tasks.keys()],corePolicy:clone(f.corePolicyCalls)}}
function noCpuTdp(f){assert.deepEqual(f.hardwareWrites.filter(w=>['cpu','tdp','core','active-scheme'].includes(w.kind)),[]);assert(!f.effects.includes('start-float'))}
async function settle(f,retry=false){for(let i=0;i<1800;i++)await Promise.resolve();if(retry)for(const run of [...f.tasks.values()])await run();for(let i=0;i<1800;i++)await Promise.resolve()}
async function settleResidentTdp(f,ports){
 const steps=[];
 for(const ms of [3000,7000,30000]){
  const before=f.hardwareWrites.length;ports.now+=ms;await settle(f,true);
  steps.push({ms,writes:clone(f.hardwareWrites.slice(before)),tasks:[...f.tasks.keys()]});
 }
 return steps;
}
function assertBootTdpSettling(steps,watts){
 const write={kind:'tdp',side:'ac',watts};
 assert.deepEqual(steps.map(s=>s.writes),[[write],[write],[]]);
 assert.deepEqual(steps.map(s=>s.tasks),[['game-policy-runtime-retry'],[],[]]);
}
// Include the current model's transitive pure helpers. Keep the scheduler
// behind the same memory ports as the other consumers of this fixture.
let modelBundle;
function bootModel(schedule=fixture().schedule){
 return evaluate(modelBundle.outputFiles[0].text,{'./performanceSchedule':schedule},{},'js');
}
function bootConsumer(f,extractions){
 const file='src/bridge/bootModes.ts',source=read(file),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true);
 const nodes=['recordModule','requireBootActionOwner','ownedBootAction','bootPreferenceWrite','startupOwners','applyRuntimeModule'].map(name=>{
  const node=ast.statements.find(n=>ts.isFunctionDeclaration(n)?n.name?.text===name:ts.isVariableStatement(n)&&n.declarationList.declarations.some(d=>d.name.getText(ast)===name));
  assert(node,'actual Boot runtime entry '+name);return extractedNode(file,ast,node,extractions,name);
 });
 const boot=bootModel(f.schedule);
 const {bootPerformanceBanks}=evaluate(read('src/bridge/bootModePerformance.ts'),{'./performanceSchedule':f.schedule,'./performanceControls':models});
 return evaluate(nodes.join('\n')+'\nexport {applyRuntimeModule};',{}, {
  bootPerformanceBanks,cloneBootValue:boot.cloneBootValue,normalizeBootConfig:boot.normalizeBootConfig,
  normalizeControlPowerSchemes:models.normalizeControlPowerSchemes,normalizeContinuousControls:models.normalizeContinuousControls,frameRatePair:frames.frameRatePair,
  applyPerformanceConfiguration:f.schedule.applyPerformanceConfiguration,LABELS:{performance:'performance'},
 }).applyRuntimeModule;
}

function extractedNode(file,ast,node,extractions,label,offset=0){
 const text=node.getText(ast),start=node.getStart(ast)+offset,end=node.end+offset;
 const raw=read(file);assert.equal(raw.slice(start,end),text,'exact extracted source bytes');
 extractions.push({file,function:label,text,start,end,startLine:raw.slice(0,start).split('\n').length,sha256:createHash('sha256').update(text).digest('hex'),selection:'Actual complete AST node; dependency terminals are memory only.'});return text;
}
function actualPowerReconcile(f,ports,extractions){
 const file='src/bridge/yeman.ts',ast=ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,true);
 const variables=['PW','SCHEMES','powerSchemeEnsureQueue','schemeProtectionSuspendUntil','schemeProtectionSuspendMode'];
 const names=['isGuid','readRememberedPowerScheme','readRememberedPowerSchemeForPublication','saveRememberedScheme','rememberYemanScheme','rememberManualScheme','assertPowerSchemeSelectionCurrent','ensureRememberedYemanSchemeActive','reconcileRememberedPowerScheme','reconcilePowerSchemeAfterWake','runScopedRememberedPowerScheme','queueRememberedPowerScheme','captureStaticWakeAdmission','captureSchemeSelectionPower','selectedPowerSchemeBase','ensureSelectedPowerScheme','switchSchemeUnsafe','readSchemeStep','wakeSchemePublicationBinding','activatePublishedScheme'];
 const selected=[...variables,...names].map(name=>{const node=ast.statements.find(node=>ts.isFunctionDeclaration(node)?node.name?.text===name:ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>d.name.getText(ast)===name));assert(node,'actual power declaration '+name);return extractedNode(file,ast,node,extractions,name)});
 const pcieFile='src/bridge/pcieLinkSavings.ts',pcieAst=ts.createSourceFile(pcieFile,read(pcieFile),ts.ScriptTarget.Latest,true);
 const pcie=pcieAst.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='pcieWriteAdmission');
 assert(pcie,'actual PCIe admission declaration');
 selected.push(extractedNode(pcieFile,pcieAst,pcie,extractions,'pcieWriteAdmission'));
 const terminal=f.powerTerminals;let actual;
 const realActive=()=>f.activeScheme==='test-yeman'?actual.PW.YEMAN:['test-bal','test-besteff','test-bestperf'].includes(f.activeScheme)?actual.PW.WIN_BAL:f.activeScheme;
 actual=evaluate(selected.join('\n')+'\nexport {readRememberedPowerScheme,rememberManualScheme};',{}, {
  readSettingsSection:async key=>{
   await ports.beforeRememberedSchemeRead?.();
   return f.settingsRepository.readSettingsSection(key);
  },
  loadScopedSettings:async scope=>{
   scope.check();
   const document=clone(f.settings);
   document.power??={scheme:{}}; // Same empty bank as PowerControl/settings-defaults-v1.json.
   await ports.beforeRememberedSchemeRead?.(scope);
   scope.check();
   return document;
  },
  getSettingsGeneration:()=>1,getSettingsRecoveryState:()=>({status:'ready'}),
  schemeExists:async()=>true,
  saveSettingsSection:f.settingsRepository.saveSettingsSection,
  ensureYemanScheme:async()=>{f.effects.push('ensure-yeman-base')},getActiveScheme:async()=>{await ports.beforeSchemeActiveRead?.();return realActive();},
  setActiveScheme:async (guid,_isCurrent,_submitted,wake)=>{
   const submit=async()=>{
    await terminal.setActiveScheme(guid===actual.PW.YEMAN?'test-yeman':guid===actual.PW.WIN_BAL?'test-bal':guid);
    await ports.afterRememberedSchemeActivation?.();
   };
   return wake ? wake.write(submit) : submit();
  },
  setActiveSchemeForPowerScope:async(guid,scope,revision)=>{
   await terminal.setActiveSchemeForPowerScope(guid===actual.PW.YEMAN?'test-yeman':guid===actual.PW.WIN_BAL?'test-bal':guid,scope,revision);
   await ports.afterRememberedSchemeActivation?.();
  },
  captureSleepPowerWrite:options=>options,
  getSharedPowerLifecycle:f.readRuntimePower,isSharedPowerLifecycleAdmitted:f.isPowerAdmitted,
  sharedPowerWriteScope:f.powerWriteScope,sharedPowerOperationKey:f.sharedPowerOperationKey,onSharedPowerLifecycle:f.observePower,AbortController,AbortSignal,
  setOverlay:async key=>{f.effects.push('overlay-'+key)},
 });
 terminal.ensureRememberedYemanSchemeActive=actual.ensureRememberedYemanSchemeActive;
 ports.onSelectedScheme=async key=>key==='yeman'?actual.rememberYemanScheme('yeman'):actual.rememberManualScheme(key,actual.PW.WIN_BAL);
 return actual;
}
function appStartupConsumer(f,{restoreBoot,onStage,reconcileScheme=(current,scope)=>f.actualReconcile.reconcileRememberedPowerScheme(current,scope),restoreSchedule=f.schedule.restorePerformanceScheduleIfConfigured,beginReadback=f.beginPowerReadback,readNativePower=async()=>f.readRuntimePower(),refreshCore=async()=>{throw Error('timer NOT_RUN')}},extractions){
 const file='src/App.vue',raw=read(file),match=/<script setup[^>]*>([\s\S]*?)<\/script>/.exec(raw);assert(match,'actual App setup script');
 const offset=raw.indexOf(match[1]),ast=ts.createSourceFile(file,match[1],ts.ScriptTarget.Latest,true);
 const hasCall=(node,name)=>{let found=false;const visit=n=>{if(ts.isCallExpression(n)&&n.expression.getText(ast)===name)found=true;ts.forEachChild(n,visit)};visit(node);return found};
 const mount=ast.statements.find(node=>ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&node.expression.expression.getText(ast)==='onMounted'&&node.expression.arguments.some(arg=>ts.isArrowFunction(arg)&&hasCall(arg,'startGamePolicyRuntime')));
 assert(mount,'actual asynchronous App mounted owner');const body=mount.expression.arguments.find(ts.isArrowFunction).body;assert(ts.isBlock(body));
 const start=body.statements.find(node=>ts.isExpressionStatement(node)&&node.expression.getText(ast)==='startGamePolicyRuntime()');
 const boot=body.statements.find(node=>ts.isWhileStatement(node)&&hasCall(node,'restoreSelectedBootMode'));
 const bootSetup=body.statements.filter(node=>ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>['bootModeSignal','rejectedPublication'].includes(d.name.getText(ast))));
 assert.equal(bootSetup.length,2);
 const subscribe=body.statements.find(node=>ts.isExpressionStatement(node)&&node.getText(ast).startsWith('stopSchemeWatch = on('));
 const fallback=body.statements.find(node=>(ts.isIfStatement(node)||ts.isTryStatement(node))&&node.getText(ast).includes('const schemeOwnerAtBoot ='));
 assert(start&&boot&&subscribe&&fallback,'complete actual App startup performance boundaries');
 const receiptNodes=body.statements.filter(node=>node.pos<start.pos&&(ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>['startupPerformanceIntent','startupPerformanceResumeGeneration'].includes(d.name.getText(ast)))||hasCall(node,'onContinuousPerformanceApplied')));
 assert.equal(receiptNodes.length,3,'actual listener declarations and installation before runtime start');
 const rootNodes=['stopSchemeWatch','stopStartupPerformanceWatch','latestResumeGeneration'].map(name=>{const node=ast.statements.find(node=>ts.isVariableStatement(node)&&node.declarationList.declarations.some(d=>d.name.getText(ast)===name));assert(node,'actual App root variable '+name);return node});
 const unmount=ast.statements.find(node=>ts.isExpressionStatement(node)&&ts.isCallExpression(node.expression)&&node.expression.expression.getText(ast)==='onUnmounted'&&hasCall(node,'stopStartupPerformanceWatch'));
 assert(unmount,'actual App unmount fallback');const cleanup=unmount.expression.arguments.find(ts.isArrowFunction).body.statements.filter(node=>node.getText(ast).startsWith('stopStartupPerformanceWatch'));
 assert.equal(cleanup.length,2,'actual unmount unsubscribe and clear');
 const extract=(node,label)=>extractedNode(file,ast,node,extractions,label,offset);
 const helpers=['matchesOrdinaryPowerScope','powerLifecycleReadyForWrites','waitForBootModePower','runOrdinaryPowerRestore'].map(name=>{
  const node=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);assert(node,'actual App scope helper '+name);return extract(node,name);
 }).join('\n');
 const roots=rootNodes.map(node=>extract(node,'App.root-lifecycle-variable')).join('\n'),receipts=receiptNodes.map(node=>extract(node,'App.startup-receipt-listener')).join('\n'),dispose=cleanup.map(node=>extract(node,'App.unmount-receipt-cleanup')).join('\n');
 const nodes=[start,boot,subscribe,fallback].map((node,index)=>extract(node,['App.runtime-start','App.boot-call','App.scheme-subscribe','App.startup-fallback'][index]));
 nodes[1]=bootSetup.map(n=>extract(n,'App.boot-gate-setup')).join('\n')+'\n'+nodes[1];
 const powerFile='src/bridge/powerLifecycleState.ts',powerTree=ts.createSourceFile(powerFile,read(powerFile),ts.ScriptTarget.Latest,true);
 const confirm=powerTree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='confirmSharedPowerPublication');
 const {confirmSharedPowerPublication}=evaluate(extractedNode(powerFile,powerTree,confirm,extractions,'confirmSharedPowerPublication'),{},{
  beginSharedPowerLifecycleReadback:beginReadback,isSharedPowerLifecycleAdmitted:f.isPowerAdmitted,
  invoke:async(cmd,args,options)=>{assert.equal(cmd,'power.lifecycle');return readNativePower(undefined,options.signal)}
 });
 const startupTaskLifetime=new AbortController(),ccdRequests=[];
 const events=new Map(),timers=[],warnings=[],restores=[],fallbacks=[],reconciles=[],watch={subscribed:0,disposed:0,active:0,notifications:0,invalidations:0};
 const module=evaluate(`${roots}\n${helpers}\nexport async function run(){${receipts}\n${nodes[0]}\nawait onStage('runtime-started');\n${nodes[1]}\nawait onStage('boot-returned');\n${nodes[2]}\nawait onStage('before-app-fallback');\n${nodes[3]}\nawait onStage('app-fallback-returned');}\nexport function advanceResumeGeneration(){latestResumeGeneration++;}\nexport function unmountWatch(){${dispose}}\nexport function stop(){stopSchemeWatch?.();${dispose}}`,{}, {
  startGamePolicyRuntime:f.runtime.startGamePolicyRuntime,restoreSelectedBootMode:restoreBoot,onStage,
  onContinuousPerformanceApplied:(callback,onInvalidated)=>{watch.subscribed++;watch.active++;const stop=f.schedule.onContinuousPerformanceApplied(key=>{watch.notifications++;callback(key)},()=>{watch.invalidations++;onInvalidated?.()});let active=true;return()=>{if(active){active=false;watch.active--;watch.disposed++;stop()}}},
  aiFanMockActive:false,aiCpuIsolated:false,AbortController,powerLifecycle:{get:readNativePower},
  startupTaskLifetime,confirmSharedPowerPublication,captureSharedPowerPublicationPermit:f.capturePowerPermit,
  restoreRememberedCcdMode:async current=>{ccdRequests.push(current());},
  beginSharedPowerLifecycleReadback:beginReadback,onSharedPowerLifecycle:f.observePower,
  on:(name,callback)=>{events.set(name,callback);return()=>events.delete(name)},scheduleSleepPowerPlanOptimization(){},globalRefreshKey:{value:0},
  reconcileRememberedPowerScheme:async (current,scope)=>{const owner=await reconcileScheme(current,scope);reconciles.push(owner);return owner},
  restorePerformanceScheduleIfConfigured:async(...args)=>{const entry={options:Object.fromEntries(Object.entries(args[1]??{}).map(([key,value])=>[key,typeof value==='function'?'[live callback]':clone(value)])),intentAtCall:args[1]?.completedStartupIntent?.()??null};restores.push(entry);try{const result=await restoreSchedule(...args);entry.result=result;return result}catch(error){entry.error=String(error);throw error}},
  window:{setTimeout:(run,ms)=>{timers.push({run,ms});return timers.length}},refreshPerformanceScheduleCoreMode:refreshCore,
  getSharedPowerLifecycle:f.readRuntimePower,sharedPowerWriteScope:f.powerWriteScope,resumeLifecycleActive:true,
  sharedPowerOperationKey:f.sharedPowerOperationKey,
  applyProgramControls:async()=>{fallbacks.push('legacy-no-owner-fallback')},console:{warn:(...args)=>warnings.push(args.map(String)),log:console.log},
 });
 return {...module,events,timers,warnings,restores,fallbacks,reconciles,watch,ccdRequests,startupTaskLifetime};
}

async function applyBoot(f,apply,value,expected='applied'){
 const receipt={pending:[],skipped:[],applied:[]};await apply('performance',value,{},receipt);
 assert.deepEqual(receipt.pending,[]);assert.deepEqual(receipt.skipped,[]);
 if(expected==='saved'){
  assert.deepEqual(receipt.applied,[]);assert.equal(receipt.modules.performance.state,'saved');
 }else assert.deepEqual(receipt.applied,['performance']);
 return receipt;
}
export async function verifyPowerSchemes({output,wakeOnly=false}={}){
 const writeEvidence=preparePerformanceEvidence(output,'performance-power-schemes.json');
 const started=performance.now(),inputs=new Set(tracked);
 if(!wakeOnly){
  modelBundle=require('esbuild').buildSync({entryPoints:['src/bridge/bootModeModel.ts'],bundle:true,platform:'node',
   format:'cjs',write:false,metafile:true,external:['./performanceSchedule','vue']});
  for(const file of Object.keys(modelBundle.metafile.inputs))inputs.add(file);
 }
 const sourceBefore=identity(inputs),cases=[],extractions=[],observations=[];
 const check=async(id,run)=>{assert(!cases.some(c=>c.id===id),'duplicate selected case ID: '+id);const start=performance.now();try{await run();cases.push({id,pass:true,executedThisRun:true,elapsedMs:performance.now()-start})}catch(error){cases.push({id,pass:false,executedThisRun:true,elapsedMs:performance.now()-start,error:String(error.stack||error)})}};
 for(const boundary of ['read-revoked','receipt-pending','auto-read-revoked','selected-wake-read-revoked','selected-resident-read-revoked','selected-receipt-pending'])await check('wake-remembered-scheme/'+boundary,async()=>{
  const ports={},f=fixture({ports}),off=f.observePower();
  const actual=actualPowerReconcile(f,ports,extractions);
  const wake=()=>actual.reconcilePowerSchemeAfterWake();
  const auto=boundary==='auto-read-revoked', selected=boundary.startsWith('selected-'), holdsRead=!boundary.endsWith('receipt-pending');
  const nextReady=()=>f.publishRuntimePower({publicationRevision:11});
  let release;
  const pending=new Promise(resolve=>{release=resolve});
  try{
   await settle(f);
   f.publishRuntimePower({publicationRevision:10});
   const old=boundary==='read-revoked'?'8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c':'9e9bb687-3220-430b-b39e-4acaf5249575';
   const fresh='e73a6a55-7836-4e7f-aaa9-e69c4589ed06';
   const submitted=!holdsRead ? [selected ? 'test-bal' : old] : [];
   const remember=guid=>{f.settings.power={scheme:{version:2,guid,mode:'manual',remembered:true}}};
   const reads=[];
   ports.beforeRememberedSchemeRead=scope=>{
    reads.push(scope);
    if(holdsRead&&reads.length===1)return pending;
   };
   if(!holdsRead)ports.afterRememberedSchemeActivation=()=>pending;
   if(selected) f.settings.power={scheme:{version:2,guid:actual.PW.YEMAN,mode:'yeman',remembered:true}};
   else remember(old);
   let firstResult,secondResult;
   const selectedRead=boundary==='selected-wake-read-revoked' ? {read:work=>work()} : undefined;
   const retireResult=promise=>promise.then(()=>{firstResult='completed'},()=>{firstResult='retired'});
   const first=selected
    ? retireResult(actual.ensureSelectedPowerScheme(holdsRead?'yeman':'bal',async()=>true,selectedRead))
    : auto
      ? retireResult(actual.ensureRememberedYemanSchemeActive({current:()=>true,read:work=>work()}))
      : wake().then(result=>{firstResult=result});
   await settle(f);
   assert.equal(reads.length,1);
   assert.deepEqual(f.hardwareWrites.map(w=>w.guid),submitted);
   remember(fresh);
   nextReady();
   const second=wake().then(result=>{secondResult=result});
   await settle(f);
   if(holdsRead){
    assert.equal(secondResult,'manual','new Ready must finish before the old settings reply');
    assert.equal(firstResult,auto||selected?'retired':'retry-on-ready');
    assert.equal(reads[0].signal.aborted,true);
   }else{
    assert.equal(secondResult,undefined,'new Ready must await the submitted operation');
    assert.equal(reads.length,1);
    assert.deepEqual(f.hardwareWrites.map(w=>w.guid),submitted);
   }
   ports.afterRememberedSchemeActivation=undefined;
   release();
   await Promise.all([first,second]);
   assert.equal(firstResult,auto||selected?'retired':holdsRead?'retry-on-ready':'unconfirmed');
   assert.equal(secondResult,'manual');
   assert.deepEqual(reads.map(scope=>scope.powerPublicationRevision),[10,11]);
   assert.deepEqual(f.hardwareWrites.map(w=>w.guid),[...submitted,fresh]);
   assert.equal(f.effects.some(effect=>effect.startsWith('overlay-')),false);
   assert.equal(f.effects.includes('settings-save'),false);
  }finally{release();off();}
 });
 for(const boundary of ['read-pending','tdp-receipt-pending'])await check('wake-performance-publication/'+boundary,async()=>{
  const ports={},f=fixture({ports}),off=f.observePower();
  const holdsRead=boundary==='read-pending';
  let release;
  const pending=new Promise(resolve=>{release=resolve});
  const restore=()=>f.schedule.restorePerformanceScheduleAfterWake('ac',false,()=>true);
  try{
   await settle(f);
   f.publishRuntimePower({publicationRevision:10});
   let held=false;
   if(holdsRead){
    f.settings.performanceSchedule.suspended=true;
    ports.beforeReliablePowerModeRead=()=>{if(!held){held=true;return pending}};
   }else{
    ports.afterTdpWrite=()=>{held=true;return pending};
   }
   let firstResult,secondResult;
   const first=restore().then(result=>{firstResult=result});
   await settle(f);
   assert.equal(held,true);
   const committed=f.hardwareWrites.length;
   if(holdsRead)assert.equal(committed,0);
   else assert.equal(f.hardwareWrites.filter(write=>write.kind==='tdp').length,1);
   f.settings.performanceSchedule.suspended=true;
   f.publishRuntimePower({publicationRevision:11});
   const second=restore().then(result=>{secondResult=result});
   await settle(f);
   if(holdsRead){
    assert.equal(secondResult,'settled','new Ready must finish before the old read responds');
    assert.equal(firstResult,'retry-on-ready');
   }else{
    assert.equal(firstResult,undefined,'a submitted TDP operation still owns its receipt');
    assert.equal(secondResult,undefined,'the successor must await the submitted receipt');
   }
   release();
   await Promise.all([first,second]);
   assert.equal(firstResult,holdsRead?'retry-on-ready':'unconfirmed');
   assert.equal(secondResult,'settled');
   assert.equal(f.hardwareWrites.length,committed);
  }finally{release();off();}
 });
 if(!wakeOnly){
 for(const side of sides)await check('defaults/'+side,async()=>{
  const f=fixture({side}),s=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(s.powerScheme,'yeman');assert.equal('scheme' in s.bank.manual,false);
  assert.deepEqual(plain((await f.schedule.loadPerformanceSchedule()).powerSchemes),{ac:'yeman',dc:'yeman'});assert.equal(f.hardwareWrites.length,0);
  f.settings.performanceSchedule.powerSchemes={ac:'invalid',dc:'bestperf'};
  assert.deepEqual(plain((await f.schedule.loadPerformanceSchedule()).powerSchemes),{ac:'yeman',dc:'bestperf'});
 });
 for(const dedicated of [false,true])for(const side of sides)for(const scheme of schemes)await check(`standalone/${dedicated?'dedicated':'global'}/${side}/${scheme}`,async()=>{
  const f=fixture({side,dedicated});seedPair(f,{ac:'besteff',dc:'bestperf'});if(scheme===(side==='ac'?'besteff':'bestperf'))f.settings.performanceSchedule.powerSchemes[side]='bal';
  const before=await f.schedule.getContinuousPerformanceSnapshot(),custom=plain(await f.schedule.loadGameCustomConfig()),banks=clone(before.controls),pair=clone(f.settings.performanceSchedule.powerSchemes),events=[];
  const stop=f.schedule.onPerformanceScheduleChanged(c=>events.push(clone(c)));events.length=0;clear(f);
  const result=await f.schedule.updateContinuousPerformanceControls(before.identity,{powerScheme:scheme});
  assert.deepEqual(plain(f.settings.performanceSchedule.powerSchemes),{...pair,[side]:scheme});assert.equal(result.powerScheme,scheme);assert.notEqual(result.identity.revision,before.identity.revision);
  assert.deepEqual(plain(result.controls),plain(banks));assert.deepEqual(plain(await f.schedule.loadGameCustomConfig()),custom);assert(!f.effects.includes('file-save'));noCpuTdp(f);
  assert.deepEqual(f.schemeAttempts.map(x=>x.key),[scheme]);assert.equal(f.schemeAttempts[0].accepted,true);assert.equal(events.at(-1).powerSchemes[side],scheme);
  let immediate;f.schedule.onPerformanceScheduleChanged(c=>{immediate=c})();assert.equal(immediate.powerSchemes[side],scheme);stop();
  const saved=JSON.stringify(f.settings);clear(f);await edit(f,{powerScheme:scheme});assert.equal(JSON.stringify(f.settings),saved);assert.equal(f.effects.length,0);assert.equal(f.schemeAttempts.length,0);assert.equal(f.tasks.size,0);
 });
 await check('global-pair/game-change-and-fresh-module',async()=>{
  const f=fixture({dedicated:true});await edit(f,{powerScheme:'besteff'});const controls=clone((await f.schedule.getContinuousPerformanceSnapshot()).controls);
  const saved=clone(f.settings),custom=clone(await f.schedule.loadGameCustomConfig());
  f.setGame({pid:23,processCreated:'new-23',name:'other.exe',path:'C:/Games/other.exe'});
  const other=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(other.identity.scope,'global');assert.equal(other.powerScheme,'besteff');
  const fresh=fixture({dedicated:true});Object.assign(fresh.settings,clone(saved));await fresh.setEntry(custom.entries['game.exe']);clear(fresh);
  assert.equal((await fresh.schedule.getContinuousPerformanceSnapshot()).powerScheme,'besteff');assert.deepEqual(plain((await fresh.schedule.loadPerformanceSchedule()).powerSchemes),{ac:'besteff',dc:'yeman'});
  await fresh.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});noCpuTdp(fresh);assert.deepEqual(fresh.schemeAttempts.map(x=>x.key),['besteff']);
  assert.deepEqual(plain((await fresh.schedule.getContinuousPerformanceSnapshot()).controls),plain(controls));
 });
 for(const side of sides)await check('inactive-side/'+side,async()=>{
  const actual=side==='ac'?'dc':'ac',f=fixture({side:actual});await edit(f,{powerScheme:'bal'},'global',side);
  assert.equal((await f.schedule.getContinuousPerformanceSnapshot('global',side)).powerScheme,'bal');assert.equal(f.schemeAttempts.length,0);assert.equal(f.hardwareWrites.length,0);
  f.sourceMode.value=side;await f.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true});noCpuTdp(f);assert.deepEqual(f.schemeAttempts.map(x=>x.key),['bal']);
 });
 for(const dedicated of [false,true])await check('passive-runtime/ac-dc/'+dedicated,async()=>{
  const ports={now:1_000_000},f=fixture({dedicated,ports}),phases=[];
  const ac=dedicated?43:41,dc=dedicated?27:25;
  f.settings.performanceSchedule.controls.ac.tdp=41;f.settings.performanceSchedule.controls.dc.tdp=25;
  if(dedicated){
   const entry=clone((await f.schedule.loadGameCustomConfig()).entries['game.exe']);
   entry.controls.ac.tdp=ac;entry.controls.dc.tdp=dc;await f.setEntry(entry);
  }
  const record=phase=>{phases.push({phase,writes:clone(f.hardwareWrites),...counts(f)});clear(f)};
  seedPair(f,{ac:'besteff',dc:'bestperf'});clear(f);f.runtime.startGamePolicyRuntime();try{
   await settle(f,true);record('ac-start');
   ports.now+=1000;f.sourceMode.value='dc';for(const notify of [...f.powerListeners])notify('dc','ac');
   await settle(f,true);record('dc-switch');
   for(const [phase,ms] of [['old-ac-deadline',2000],['dc-first-settle',1000],['dc-second-settle',7000],['steady',30000]]){
    ports.now+=ms;await settle(f,true);record(phase);
   }
   observations.push({id:'passive-runtime/ac-dc/'+dedicated,phases});
   const tdp=(side,watts)=>({kind:'tdp',side,watts}),scheme=key=>({kind:'selected-scheme',key});
   assert.deepEqual(phases.map(p=>p.writes),[[scheme('besteff'),tdp('ac',ac)],[scheme('bestperf'),tdp('dc',dc)],[],[tdp('dc',dc)],[tdp('dc',dc)],[]]);
   assert.deepEqual(phases.map(p=>p.schemeAttempts),[[{key:'besteff',accepted:true}],[{key:'bestperf',accepted:true}],[],[],[],[]]);
   assert.deepEqual(phases.map(p=>p.activeScheme),['test-besteff',...Array(5).fill('test-bestperf')]);
   assert(phases.every(p=>!p.floating&&!p.effects.includes('start-float')));
   assert.deepEqual(phases.map(p=>p.tasks),[...Array(4).fill(['game-policy-runtime-retry']),[],[]]);
  }finally{f.runtime.stopGamePolicyRuntime()}assert.equal(f.tasks.size,0);assert.equal(f.powerListeners.size,0);
 });

 await check('observer/inactive-choice-no-consumption',async()=>{
  const run=async(change)=>{
   const ports={now:1_000_000},f=fixture({ports}),phases=[];
   const record=(phase)=>{phases.push({phase,writes:clone(f.hardwareWrites),schemes:clone(f.schemeAttempts),tasks:[...f.tasks.keys()],effects:clone(f.effects)});clear(f)};
   seedPair(f,{ac:'bal',dc:'yeman'});f.runtime.startGamePolicyRuntime();try{
    await settle(f,true);record('startup');
    if(change){await edit(f,{powerScheme:'besteff'},'global','dc');assert.equal(f.settings.performanceSchedule.powerSchemes.dc,'besteff')}
    await settle(f,true);record('early');
    for(const ms of [3000,7000]){ports.now+=ms;await settle(f,true);record('settle-'+ms)}
    if(change)await edit(f,{powerScheme:'bestperf'},'global','dc');
    await settle(f,true);record('late');
    const pair=plain(f.settings.performanceSchedule.powerSchemes);
    f.sourceMode.value='dc';for(const notify of [...f.powerListeners])notify('dc','ac');
    await settle(f,true);
    return {phases,pair,afterSwitch:{active:f.activeScheme,schemes:clone(f.schemeAttempts),writes:clone(f.hardwareWrites)}};
   }finally{f.runtime.stopGamePolicyRuntime()}
  };
  const control=await run(false),edited=await run(true);
  observations.push({id:'observer-inactive-choice-paired',control,edited});
  assert.deepEqual(control.pair,{ac:'bal',dc:'yeman'});
  assert.deepEqual(edited.pair,{ac:'bal',dc:'bestperf'});
  const activity=({phases})=>phases.map(({phase,writes,schemes,tasks})=>({phase,writes,schemes,tasks}));
  assert.deepEqual(activity(edited),activity(control),'inactive edits must not add hardware writes, scheme activations, or retries');
  const late=edited.phases.at(-1);
  assert.deepEqual(late.writes,[],'stable inactive edit must not write hardware');
  assert.deepEqual(late.schemes,[],'stable inactive edit must not activate any scheme');
  assert.deepEqual(late.tasks,[],'stable inactive edit must not leave a retry');
  assert.equal(edited.afterSwitch.active,'test-bestperf');
  assert.deepEqual(edited.afterSwitch.schemes,[{key:'bestperf',accepted:true}]);
  assert(!edited.afterSwitch.writes.some(write=>write.side==='ac'),'switch must not replay AC writes');
 });
 for(const patch of [{powerScheme:'bal',tdp:20},{powerScheme:'bal',manual:{turbo:false}},{powerScheme:'invalid'}])await check('validation/standalone/'+JSON.stringify(patch),async()=>{
  const f=fixture(),saved=JSON.stringify(f.settings);await assert.rejects(edit(f,patch));assert.equal(JSON.stringify(f.settings),saved);assert.equal(f.hardwareWrites.length,0);
 });
 await check('validation/auto-cannot-select',async()=>{const f=fixture({mode:'auto'}),saved=JSON.stringify(f.settings);await assert.rejects(edit(f,{powerScheme:'bal'}));assert.equal(JSON.stringify(f.settings),saved);assert.equal(f.hardwareWrites.length,0)});
 for(const kind of ['side','settings-generation','game-birth','game-path','game-generation','scheme'])await check('lazy-terminal/revoke/'+kind,async()=>{
  const ports={},f=fixture({gameActive:true,ports});ports.beforeSelectedScheme=async()=>{
   if(kind==='side')f.sourceMode.value='dc';if(kind==='settings-generation')ports.generation=2;
   if(kind==='game-birth')f.setGame({...f.game,processCreated:'replacement'});if(kind==='game-path')f.setGame({...f.game,path:'C:/Other/game.exe'});
   if(kind==='game-generation')f.setGame({...f.game,identityGeneration:88});if(kind==='scheme')f.settings.performanceSchedule.powerSchemes.ac='bestperf';
  };
  await assert.rejects(edit(f,{powerScheme:'bal'}));assert.equal(f.hardwareWrites.length,0);assert.equal(f.schemeAttempts.length,1);assert.equal(f.schemeAttempts[0].accepted,false);assert(!f.effects.includes('start-float'));
 });
 for(const kind of ['side','settings-generation','birth','path','native-generation','revision'])await check('old-identity/'+kind,async()=>{
  const ports={},f=fixture({gameActive:true,ports}),s=await f.schedule.getContinuousPerformanceSnapshot(),saved=JSON.stringify(f.settings);
  if(kind==='side')f.sourceMode.value='dc';if(kind==='settings-generation')ports.generation=2;if(kind==='birth')f.setGame({...f.game,processCreated:'replacement'});
  if(kind==='path')f.setGame({...f.game,path:'C:/Other/game.exe'});if(kind==='native-generation')f.setGame({...f.game,identityGeneration:88});if(kind==='revision')s.identity.revision='stale';
  await assert.rejects(f.schedule.updateContinuousPerformanceControls(s.identity,{powerScheme:'bal'}));assert.equal(JSON.stringify(f.settings),saved);assert.equal(f.hardwareWrites.length,0);assert.equal(f.schemeAttempts.length,0);
 });
 await check('switch-failure/persist-without-followup-or-poll',async()=>{
  const f=fixture();f.setSwitchFailure(true);await assert.rejects(edit(f,{powerScheme:'bestperf'}),/switch rejected/);assert.equal(f.settings.performanceSchedule.powerSchemes.ac,'bestperf');assert.equal(f.hardwareWrites.length,0);assert.equal(f.tasks.size,0);
  f.setSwitchFailure(false);clear(f);await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});noCpuTdp(f);assert.equal(f.activeScheme,'test-bestperf');
 });
 const forbidden=[{manual:{frequencyMHz:2000}},{manual:{aggressiveness:40}},{manual:{unlimited:true}},{manual:{turbo:false}},{manual:{coreMode:'littleOnly'}},
  {auto:{bias:60}},{auto:{saving:'none'}},{auto:{coreSplit:12}},{auto:{coreLow:'bigOnly'}},{auto:{coreHigh:'littleOnly'}}];
 for(const dedicated of [false,true])for(const scheme of schemes.slice(1))for(const patch of forbidden)await check('windows-cpu-reject/'+(dedicated?'dedicated':'global')+'/'+scheme+'/'+JSON.stringify(patch),async()=>{
  const f=fixture({gameActive:true,dedicated});seedPair(f,{ac:scheme,dc:'yeman'});const saved=JSON.stringify(f.settings),custom=plain(await f.schedule.loadGameCustomConfig());
  await assert.rejects(edit(f,patch),/Windows/);assert.equal(JSON.stringify(f.settings),saved);assert.deepEqual(plain(await f.schedule.loadGameCustomConfig()),custom);assert.equal(f.hardwareWrites.length,0);
 });
 // The desktop SMT control is a process policy, not a Windows scheme CPU parameter.
 for(const scope of ['global','dedicated'])for(const scheme of schemes.slice(1))for(const mode of ['off','on','default'])await check(`windows-process-smt/${scope}/${scheme}/${mode}`,async()=>{
  const lifecycle={known:true,phase:'ready',hardwareWritesAllowed:true,generation:4,suspendSerial:2,observedNotificationSequence:9,publicationRevision:3};
  const f=fixture({gameActive:true,dedicated:scope==='dedicated',ports:{smtAvailable:true,lifecycle}});
  const release=f.observePower();
  try {
  await new Promise(resolve=>setImmediate(resolve));
  const admission=plain(f.powerWriteScope(f.readRuntimePower()));
  assert.deepEqual(admission,[4,2,9]);
  seedPair(f,{ac:scheme,dc:'yeman'});
  if(mode!=='off')await edit(f,{hyperThreadMode:'off'},scope);
  const before=await f.schedule.getContinuousPerformanceSnapshot(scope);
  assert.equal(before.powerScheme,scheme);
  assert.equal(before.hyperThreadMode,mode==='off'?'default':'off');
  clear(f);
  const after=await edit(f,{hyperThreadMode:mode},scope);
  assert.equal(after.hyperThreadMode,mode==='off'?'off':'default');
  assert.equal(after.powerScheme,scheme);
  assert.deepEqual(plain(after.controls),plain(before.controls));
  assert.deepEqual(plain((await f.schedule.loadPerformanceSchedule()).powerSchemes),{ac:scheme,dc:'yeman'});
  const [call]=f.corePolicyCalls;
  assert.equal(f.corePolicyCalls.length,1);
  assert.equal(call.kind,mode==='off'?'apply':'clear');
  assert.equal((mode==='off'?call.args[0]:call.target).pid,f.game.pid);
  assert.deepEqual(mode==='off'?call.args[3]:call.powerScope,admission);
  if(mode==='off')assert.deepEqual(call.args.slice(1,3),['default','off']);
  assert.equal(f.schemeAttempts.length,0);
  noCpuTdp(f);
  } finally {release();}
 });
 for(const scheme of schemes.slice(1))await check('windows-allowed/tdp-ceiling-fps/'+scheme,async()=>{
  const f=fixture();seedPair(f,{ac:scheme,dc:'yeman'});const tdp=await edit(f,{tdp:35});assert.equal(tdp.bank.tdp,35);assert.equal(tdp.tdpWriteReceipt.ok,true);
  assert.equal(f.hardwareWrites.filter(x=>x.kind==='tdp').length,1);assert.equal(f.hardwareWrites.filter(x=>['cpu','core','active-scheme'].includes(x.kind)).length,0);assert(!f.effects.includes('start-float'));
  clear(f);const ceiling=await edit(f,{tdpCeiling:40});assert.equal(ceiling.bank.tdpCeiling,40);assert.equal(f.hardwareWrites.filter(x=>['cpu','core','active-scheme'].includes(x.kind)).length,0);
  clear(f);const fps=await edit(f,{frameRate:{fps:90,lastFps:90,ceiling:120}});assert.equal(fps.frameRateApplied,true);assert.equal(fps.frameRates.ac.fps,90);assert.equal(f.effects.filter(e=>e==='fps').length,1);assert.equal(f.hardwareWrites.length,0);
 });
 for(const side of sides)for(const scheme of schemes)await check('actual-decky/four-choice/'+side+'/'+scheme,async()=>{
  const f=fixture({side});seedPair(f,{ac:scheme==='yeman'?'bal':'yeman',dc:scheme==='yeman'?'bal':'yeman'});let called=0,mapped;
  const bridge=gateway(f,(_identity,patch)=>{called++;mapped=clone(patch)}),view=adapter.performanceMirrorView(await f.schedule.getContinuousPerformanceSnapshot(),'actual');
  assert.deepEqual(plain(view.controls.find(c=>c.key==='powerScheme').choices.map(c=>c.data)),schemes);assert.equal((await bridge.send({powerScheme:scheme})).saved,true);
  assert.equal(called,1);assert.deepEqual(plain(mapped),{powerScheme:scheme});assert.equal((await f.schedule.getContinuousPerformanceSnapshot()).powerScheme,scheme);noCpuTdp(f);
 });
 for(const key of ['frequencyMHz','aggressiveness','unlimited','turbo','coreMode','hyperThreadMode','bias','saving','coreSplit','coreLow','coreHigh'])await check('actual-decky/old-request-reject/'+key,async()=>{
  const f=fixture({gameActive:true});seedPair(f,{ac:'bal',dc:'besteff'});let called=0;
  const bridge=gateway(f,()=>called++),view=adapter.performanceMirrorView(await f.schedule.getContinuousPerformanceSnapshot(),'actual');
  assert(!view.controls.some(c=>c.key===key));await assert.rejects(bridge.send({[key]:({frequencyMHz:2000,aggressiveness:40,unlimited:true,turbo:false,coreMode:'littleOnly',hyperThreadMode:'off',bias:50,saving:'none',coreSplit:10,coreLow:'bigOnly',coreHigh:'bigOnly'})[key]}));
  assert.equal(called,0);assert.equal(f.hardwareWrites.length,0);
 });
 await check('actual-decky/admission-revision-includes-scheme',async()=>{const f=fixture(),s=await f.schedule.getContinuousPerformanceSnapshot(),bridge=gateway(f);await edit(f,{powerScheme:'bal'});clear(f);await assert.rejects(bridge.send({tdp:20},s),/SOURCE_CHANGED/);assert.equal(f.hardwareWrites.length,0)});
 await check('return-yeman/explicit-cpu-and-auto',async()=>{
  const f=fixture();seedPair(f,{ac:'bal',dc:'bestperf'});await edit(f,{powerScheme:'yeman'});noCpuTdp(f);clear(f);
  await edit(f,{manual:{frequencyMHz:2400}});assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);assert.equal(f.hardwareWrites.find(w=>w.kind==='cpu').params.acFreq,2400);
  clear(f);await edit(f,{mode:'auto'});assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);assert.equal(f.floating,true);assert(f.effects.includes('ensure-scheme'));assert.deepEqual(plain(f.settings.performanceSchedule.powerSchemes),{ac:'yeman',dc:'bestperf'});
 });
 await check('automatic/remember-manual-choice',async()=>{
  const f=fixture();seedPair(f,{ac:'besteff',dc:'bestperf'});await edit(f,{mode:'auto'});assert.equal(f.floating,true);assert(f.effects.includes('ensure-scheme'));assert.equal(f.schemeAttempts.length,0);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);
  assert.deepEqual(plain(f.settings.performanceSchedule.powerSchemes),{ac:'besteff',dc:'bestperf'});clear(f);await edit(f,{mode:'manual'});assert.equal(f.floating,false);assert.equal(f.activeScheme,'test-besteff');assert.equal(f.hardwareWrites.filter(w=>['cpu','core','active-scheme'].includes(w.kind)).length,0);
 });
 await check('observer/current-scheme-event-preserves-process-smt-ownership',async()=>{
  const ports={smtAvailable:true,now:1_000_000},f=fixture({gameActive:true,ports});
  await f.setEntry({displayName:'old SMT only',enabled:false,smtIndependent:true,hyperThreadPolicyEnabled:true,hyperThreadPolicy:'off'});
  const drain=async()=>{await settle(f,true);for(const ms of [3000,7000]){ports.now+=ms;await settle(f,true)}};
  f.runtime.startGamePolicyRuntime();try{
   await drain();const startup=counts(f);clear(f);
   const defaultMode=(await f.schedule.getContinuousPerformanceSnapshot()).hyperThreadMode;
   await edit(f,{powerScheme:'bal'});await drain();const legacy=counts(f);clear(f);
   await edit(f,{hyperThreadMode:'off'},'global');await drain();const applied=counts(f);clear(f);
   await edit(f,{powerScheme:'bestperf'});await drain();const retained=counts(f);
   const entry=(await f.schedule.loadGameCustomConfig()).entries['game.exe'];
   observations.push({id:'observer-process-smt-ownership',defaultMode,startup,legacy,applied,retained});
   assert.equal(defaultMode,'default');assert.deepEqual(startup.corePolicy.map(x=>x.kind),['clear']);
   assert.deepEqual(legacy.corePolicy,[]);assert.equal(legacy.activeScheme,'test-bal');
   assert.equal(applied.corePolicy.length,1);const call=applied.corePolicy[0];
   assert.equal(call.kind,'apply');assert.equal(call.args[0].pid,f.game.pid);assert.equal(call.args[0].processCreated,f.game.processCreated);assert.equal(call.args[2],'off');
   assert.equal(f.settings.performanceSchedule.hyperThreadPolicy,'off');assert.equal(entry.enabled,false);assert.equal(entry.smtIndependent,true);
   assert.deepEqual(retained.corePolicy,[]);assert.equal(retained.activeScheme,'test-bestperf');
   for(const phase of [legacy,retained]){assert.equal(phase.cpu,0);assert.equal(phase.core,0);assert(!phase.floating);assert.deepEqual(phase.tasks,[])}
  }finally{f.runtime.stopGamePolicyRuntime()}
 });

 for(const side of sides)await check('fresh-legacy-global/manual-default/'+side,async()=>{
  const f=fixture({side,legacy:true}),legacy=f.schedule.defaultPerformanceScheduleConfig();
  f.settings.performanceSchedule.profiles=clone(legacy.profiles);f.settings.performanceSchedule.active=clone(legacy.active);seedPair(f,{ac:'besteff',dc:'bestperf'});
  const loaded=await f.schedule.loadPerformanceSchedule();assert.equal(loaded.controls,undefined,'legacy profiles must be present before the first settings read');assert.equal(loaded.enabled,false);
  const first=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(first.bank.mode,'manual');assert.equal(first.powerScheme,side==='ac'?'besteff':'bestperf');
  await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});noCpuTdp(f);assert.equal(f.schemeAttempts.at(-1).key,side==='ac'?'besteff':'bestperf');
 });
 await check('legacy-dedicated/automatic-without-mode',async()=>{
  const f=fixture({gameActive:true}),config=await f.schedule.loadPerformanceSchedule();seedPair(f,{ac:'bal',dc:'besteff'});
  await f.setEntry({displayName:'legacy automatic',enabled:true,ac:config.profiles.ac[config.active.ac],dc:config.profiles.dc[config.active.dc]});clear(f);
  const s=await f.schedule.getContinuousPerformanceSnapshot();assert.equal(s.bank.mode,'auto');assert.equal(s.powerScheme,'bal');
  await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});assert(f.effects.includes('ensure-scheme'));assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);assert.equal(f.schemeAttempts.length,0);
 });
 await check('standalone/admission-revoked-before-and-during-terminal',async()=>{
  const ports={},f=fixture({ports}),s=await f.schedule.getContinuousPerformanceSnapshot(),saved=JSON.stringify(f.settings);
  await assert.rejects(f.schedule.updateContinuousPerformanceControls(s.identity,{powerScheme:'bal'},()=>false));assert.equal(JSON.stringify(f.settings),saved);assert.equal(f.schemeAttempts.length,0);
  let allowed=true;ports.beforeSelectedScheme=async()=>{allowed=false};await assert.rejects(f.schedule.updateContinuousPerformanceControls(s.identity,{powerScheme:'bal'},()=>allowed));
  assert.equal(f.settings.performanceSchedule.powerSchemes.ac,'bal');assert.equal(f.hardwareWrites.length,0);assert.equal(f.schemeAttempts[0].accepted,false);
 });
 const bm=bootModel();
 for(const id of ['global','xbox','steam','xbox-steam'])for(const representation of ['root','schedule','root-precedence','legacy-default'])await check('actual-boot/normalize-reload/'+id+'/'+representation,async()=>{
  const f=fixture(),controls=clone((await f.schedule.getContinuousPerformanceSnapshot()).controls),baseline=Object.fromEntries(bm.BOOT_MODE_MODULES.map(key=>[key,{}]));baseline.performance={controls,schedule:{configured:true,enabled:true,controls},frames:clone(f.settings.rtss.frameRates)};
  const raw=bm.createBootModeDocument(baseline),pair={ac:'besteff',dc:'bestperf'},value=clone(baseline.performance);
  if(['root','root-precedence'].includes(representation))value.powerSchemes=pair;if(representation==='schedule')value.schedule.powerSchemes=pair;
  if(representation==='root-precedence')value.schedule.powerSchemes={ac:'bal',dc:'bal'};
  if(id==='global')raw.global.performance=value;else raw.scenes[id].overrides.performance=value;
  const normalized=bm.normalizeBootModeDocument(JSON.parse(JSON.stringify(raw)),baseline),reloaded=bm.normalizeBootModeDocument(JSON.parse(JSON.stringify(normalized)),baseline),resolved=bm.resolveBootMode(reloaded,id);
  const expected=representation==='legacy-default'?{ac:'yeman',dc:'yeman'}:pair;
  if(representation!=='legacy-default')assert.deepEqual(plain(representation!=='schedule'?resolved.performance.powerSchemes:resolved.performance.schedule.powerSchemes),pair);
  await applyBoot(f,bootConsumer(f,extractions),resolved.performance);assert.deepEqual(plain((await f.schedule.loadPerformanceSchedule()).powerSchemes),expected);
  assert.deepEqual(plain(f.settings.performanceSchedule.powerSchemes),expected);assert.equal(await f.schedule.getPerformanceScheduleOwnership(),'manual');
  const fresh=fixture();Object.assign(fresh.settings,JSON.parse(JSON.stringify(f.settings)));const actual=await fresh.schedule.loadPerformanceSchedule();assert.deepEqual(plain(actual.powerSchemes),expected);
  for(const side of sides){assert.equal((await fresh.schedule.getContinuousPerformanceSnapshot('global',side)).powerScheme,expected[side]);
   fresh.sourceMode.value=side;clear(fresh);await fresh.schedule.restorePerformanceScheduleIfConfigured(side,{automaticOnly:true});assert.deepEqual(fresh.schemeAttempts.map(x=>x.key),[expected[side]]);noCpuTdp(fresh);}
 });
 for(const mode of ['auto','manual'])await check('actual-boot/live-observer/single-owner/'+mode,async()=>{
  const ports={now:1_000_000},f=fixture({mode,ports}),apply=bootConsumer(f,extractions),completed=[];let unsubscribe=()=>{};f.runtime.startGamePolicyRuntime();try{
   await settle(f,true);await settleResidentTdp(f,ports);assert.equal(f.tasks.size,0);clear(f);unsubscribe=f.schedule.onContinuousPerformanceApplied(key=>completed.push(key));const controls=clone((await f.schedule.getContinuousPerformanceSnapshot()).controls);controls.ac.tdp=42;controls.ac.manual.frequencyMHz=2300;
   const value={powerSchemes:{ac:mode==='manual'?'bal':'besteff',dc:'bestperf'},controls,frames:{ac:{fps:100,lastFps:100,ceiling:120},dc:{fps:60,lastFps:60,ceiling:60}}};
   let bootError;try{await applyBoot(f,apply,value)}catch(error){bootError=error}
   await settle(f,true);const observation={id:'boot-live-'+mode,completed:clone(completed),...counts(f),owner:await f.schedule.getPerformanceScheduleOwnership(),bootError:bootError?String(bootError.stack||bootError):null};observations.push(observation);
   assert.ifError(bootError);assert.equal(completed.length,1,'one successful transaction must publish exactly one completion');assert.equal(f.effects.filter(effect=>effect==='settings-save').length,1,'performance and frames commit together');
   assert.equal(observation.owner,mode);assert.equal(observation.tdp,1,'one Boot transaction must have one TDP writer');assert.equal(observation.cpu,mode==='auto'?1:0,'one actual CPU owner');assert.equal(f.floating,mode==='auto');
   observation.settling=await settleResidentTdp(f,ports);assertBootTdpSettling(observation.settling,42);assert.equal(completed.length,1);
  }finally{unsubscribe();f.runtime.stopGamePolicyRuntime()}
 });

 await check('actual-boot/live-observer/failure-no-completion-receipt',async()=>{
  const ports={now:1_000_000},f=fixture({ports}),apply=bootConsumer(f,extractions),completed=[];
  f.runtime.startGamePolicyRuntime();await settle(f,true);await settleResidentTdp(f,ports);assert.equal(f.tasks.size,0);clear(f);
  const unsubscribe=f.schedule.onContinuousPerformanceApplied(key=>completed.push(key));
  try{
   const controls=clone((await f.schedule.getContinuousPerformanceSnapshot()).controls);controls.ac.tdp=39;
   const value={powerSchemes:{ac:'bal',dc:'besteff'},controls,frames:clone(f.settings.rtss.frameRates)};
   f.setSwitchFailure(true);await assert.rejects(applyBoot(f,apply,value),/switch rejected/);await settle(f,true);
   observations.push({id:'boot-failure-no-completion',completed:clone(completed),...counts(f)});
   assert.equal(completed.length,0,'failed Boot must not emit an applied completion');assert.equal(f.settings.performanceSchedule.powerSchemes.ac,'bal');
   assert.equal(f.schemeAttempts.length>0,true);assert.equal(f.schemeAttempts.some(attempt=>attempt.accepted),false);noCpuTdp(f);
   f.setSwitchFailure(false);clear(f);await applyBoot(f,apply,value);await settle(f,true);
   assert.equal(completed.length,1,'recovery must consume once instead of acknowledging the failed attempt');
   assert.equal(f.hardwareWrites.filter(write=>write.kind==='tdp').length,1);assert.equal(f.schemeAttempts.length,1);
   const settling=await settleResidentTdp(f,ports);observations.push({id:'boot-failure-recovery-settling',settling});
   assertBootTdpSettling(settling,39);assert.equal(completed.length,1);
  }finally{unsubscribe();f.runtime.stopGamePolicyRuntime()}
 });

 await check('actual-boot/live-observer/atomic-write-failure-no-events',async()=>{
  const ports={now:1_000_000},f=fixture({ports}),apply=bootConsumer(f,extractions),configured=[],completed=[],drafts=[];
  f.runtime.startGamePolicyRuntime();await settle(f,true);await settleResidentTdp(f,ports);assert.equal(f.tasks.size,0);clear(f);
  const stopConfig=f.schedule.onPerformanceScheduleChanged(config=>configured.push(clone(config))),stopApplied=f.schedule.onContinuousPerformanceApplied(key=>completed.push(key));configured.length=0;
  try{
   const controls=clone((await f.schedule.getContinuousPerformanceSnapshot()).controls);controls.ac.tdp=37;
   const value={powerSchemes:{ac:'bal',dc:'bestperf'},controls,frames:{ac:{fps:95,lastFps:95,ceiling:120},dc:{fps:55,lastFps:55,ceiling:60}}},before=clone(f.settings);
   ports.beforeSettingsCommit=async draft=>{drafts.push(draft);throw Error('injected atomic settings commit failure')};
   await assert.rejects(applyBoot(f,apply,value),/injected atomic settings commit failure/);await settle(f,true);
   observations.push({id:'boot-atomic-write-failure',configuredEvents:configured.length,completed:clone(completed),drafts:clone(drafts),...counts(f)});
   assert.equal(drafts.length,1);assert.equal(drafts[0].performanceSchedule.powerSchemes.ac,'bal');assert.equal(drafts[0].rtss.frameRates.ac.fps,95);
   assert.deepEqual(plain(f.settings),plain(before),'both settings sections must remain at the previous committed value');
   assert.equal(configured.length,0,'failed persistence must not emit a configuration event');assert.equal(completed.length,0,'failed persistence must not acknowledge application');
   assert.equal(f.effects.length,0);assert.equal(f.schemeAttempts.length,0);assert.equal(f.hardwareWrites.length,0);assert.equal(f.tasks.size,0);
  }finally{stopConfig();stopApplied();f.runtime.stopGamePolicyRuntime()}
 });

 const appScenarios=[
  {id:'dedicated-auto/boot-applied',dedicated:true,mode:'auto',boot:'apply',expected:0},
  {id:'global-auto/boot-applied',mode:'auto',boot:'apply',expected:0},
  {id:'global-manual/boot-applied',mode:'manual',boot:'apply',expected:0},
  {id:'global-auto/boot-no-application',mode:'auto',boot:'noop',expected:0},
  {id:'dedicated-auto/boot-no-application',dedicated:true,mode:'auto',boot:'noop',expected:0},
  {id:'global-manual/boot-no-application',mode:'manual',boot:'noop',expected:0},
  {id:'unconfigured/boot-atomic-failed',mode:'auto',configured:false,boot:'atomic-fail',expected:0},
  {id:'global-auto/boot-driver-failed-recovery',mode:'auto',boot:'driver-fail',expected:1},
  {id:'dedicated-auto/resume-generation-mismatch',dedicated:true,mode:'auto',boot:'apply',expected:1,advanceGeneration:true},
  {id:'global-auto/resume-generation-mismatch',mode:'auto',boot:'apply',expected:1,advanceGeneration:true},
  {id:'global-auto/same-intent-failed-after-success',mode:'auto',boot:'driver-fail',expected:1,sameIntent:true},
  {id:'dedicated-auto/same-intent-failed-after-success',dedicated:true,mode:'auto',boot:'driver-fail',expected:1,sameIntent:true},
 ];
 for(const scenario of appScenarios)await check('actual-app/startup/'+scenario.id,async()=>{
  const ports={},f=fixture({mode:scenario.mode,dedicated:!!scenario.dedicated,configured:scenario.configured!==false,ports}),apply=bootConsumer(f,extractions);
  f.actualReconcile=actualPowerReconcile(f,ports,extractions);
  const completed=[],phases=[],stopApplied=f.schedule.onContinuousPerformanceApplied(key=>completed.push(key));let app,bootReceipt;
  const stage=name=>phases.push({name,completed:clone(completed),writes:clone(f.hardwareWrites),...counts(f)});
  const value={powerSchemes:{ac:scenario.mode==='manual'?'bal':'besteff',dc:'bestperf'},controls:clone((await f.schedule.getContinuousPerformanceSnapshot('global')).controls),frames:clone(f.settings.rtss.frameRates)};
  if(scenario.sameIntent)value.powerSchemes={ac:'yeman',dc:'yeman'};else value.controls.ac.tdp=42;
  app=appStartupConsumer(f,{restoreBoot:async()=>{
   if(scenario.boot==='noop')return;
   if(scenario.boot==='atomic-fail')ports.beforeSettingsCommit=async()=>{throw Error('injected App Boot atomic failure')};
   if(scenario.boot==='driver-fail')ports.beforeCpuWrite=async()=>{throw Error('injected App Boot strict CPU failure')};
   try{bootReceipt=await applyBoot(f,apply,value,scenario.dedicated?'saved':'applied')}finally{delete ports.beforeSettingsCommit;delete ports.beforeCpuWrite}
  },onStage:async name=>{if(name==='runtime-started')await settle(f,true);if(name==='before-app-fallback'&&scenario.advanceGeneration)app.advanceResumeGeneration();if(name==='app-fallback-returned')await settle(f,true);stage(name)}},extractions);
  try{
   await app.run();const startup=phases[0],before=phases.find(phase=>phase.name==='boot-returned'),after=phases.at(-1);
   const observation={id:'app-startup/'+scenario.id,scenario,phases,reconciles:clone(app.reconciles),directRestores:clone(app.restores),caughtBootWarnings:clone(app.warnings),registeredEvents:[...app.events.keys()],deferredCoreTimerMs:app.timers.map(timer=>timer.ms),legacyFallbacks:clone(app.fallbacks),delta:{tdp:after.tdp-before.tdp,cpu:after.cpu-before.cpu,completed:after.completed.length-before.completed.length},finalOwner:await f.schedule.getPerformanceScheduleOwnership(),startupWatch:clone(app.watch)};observations.push(observation);
   observation.bootReceipt=bootReceipt?clone(bootReceipt):null;
   assert.equal(app.watch.subscribed,1);assert.equal(app.watch.active,0);assert.equal(app.watch.disposed,1);if(scenario.mode==='auto'&&scenario.configured!==false)assert(app.watch.notifications>0,'watch precedes the original automatic observer consumption');
   if(scenario.advanceGeneration)assert.equal(app.restores.at(-1).intentAtCall,'','old resume generation must pass an empty token');
   assert.equal(app.warnings.length,scenario.boot.endsWith('fail')?1:0,'App must expose only the injected Boot failure warning');
   assert.equal(observation.delta.tdp,scenario.expected,'App final restore must not replay an already completed automatic intent; failed unconsumed intent still restores');
   assert.equal(observation.delta.cpu,scenario.expected,'App final CPU consumption count');
   if(scenario.dedicated&&scenario.boot==='apply'){
    const policyWrites=writes=>writes.filter(write=>write.kind==='cpu'||write.kind==='tdp');
    const original=policyWrites(startup.writes);
    assert.deepEqual(original.map(write=>write.kind),['tdp','cpu']);
    assert.deepEqual(original[0],{kind:'tdp',side:'ac',watts:55});
    assert.deepEqual(policyWrites(before.writes.slice(startup.writes.length)),original,'Boot restores the same dedicated bank, not the saved global bank');
    assert.equal(before.completed.length-startup.completed.length,1);
    assert.equal(JSON.parse(before.completed.at(-1))[0][0],'dedicated');
    assert.equal(f.settings.performanceSchedule.controls.ac.tdp,42);
   }
   if(scenario.mode==='manual'){
    assert.equal(startup.cpu,1);assert.equal(startup.activeScheme,'test-yeman');
    assert.equal(after.cpu,startup.cpu);assert.equal(after.core,startup.core);
    assert.equal(after.activeScheme,scenario.boot==='apply'?'test-bal':'test-yeman');
   }
   if(scenario.mode==='auto'&&scenario.configured!==false)assert.equal(after.floating,true,'automatic owner must remain active or recover after a failed rewrite');
   if(scenario.boot==='driver-fail')assert.equal(observation.delta.completed,1,'failed Boot must leave fallback recovery admissible');
  }finally{stopApplied();app.stop();f.runtime.stopGamePolicyRuntime()}
 });


 for(const fault of ['none','both-first-reads','fallback-unavailable'])await check('app-startup/joint-power/'+fault,async()=>{
  const f=fixture({mode:'manual'}),reads=[0,0],grants=[];
  let stage=0;
  const app=appStartupConsumer(f,{
   restoreBoot:async permit=>{grants.push(permit.current());},
   onStage:async name=>{if(name==='boot-returned')stage=1;await settle(f,true);},
   readNativePower:async()=>{
    reads[stage]++;
    if((fault==='both-first-reads'&&reads[stage]===1)||(fault==='fallback-unavailable'&&stage===1))throw Error('lost power reply');
    return f.readRuntimePower();
   },
   reconcileScheme:async()=> 'manual',restoreSchedule:async()=> 'manual'
  },extractions);
  try{
   await app.run();
   assert.deepEqual(reads,fault==='none'?[1,1]:fault==='both-first-reads'?[2,2]:[1,2]);
   assert.deepEqual(grants,[true]);
   const admitted=fault!=='fallback-unavailable';
   assert.deepEqual(app.ccdRequests,admitted?[true]:[]);
   assert.equal(app.restores.length,Number(admitted));
   assert.equal(app.warnings.length,0);
  }finally{app.stop();f.runtime.stopGamePolicyRuntime()}
 });

 for(const boundary of ['same-scope-readmission','metadata-only','cancel-successor'])await check('app-startup/boot-readback/'+boundary,async()=>{
  const initial={known:true,phase:'ready',hardwareWritesAllowed:true,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
  const ports={lifecycle:initial},f=fixture({mode:'auto',ports});
  f.actualReconcile=actualPowerReconcile(f,ports,extractions);
  const claims=[],bootReads=[];
  let inGate=true;
  const off=f.observePower(state=>{
   if(state.notificationPending)f.publishRuntimePower({notificationPending:false,publicationRevision:4});
  });
  const app=appStartupConsumer(f,{restoreBoot:async(permit,signal)=>{
   claims.push([permit.wire.powerPublicationRevision,permit.current(),signal.aborted]);
  },onStage:async name=>{if(name==='boot-returned')inGate=false;await settle(f,true)},readNativePower:async()=>{
   const state=f.readRuntimePower();
   if(inGate){
    bootReads.push(state.publicationRevision);
    if(bootReads.length===1)f.publishRuntimePower({publicationRevision:3,...(boundary!=='metadata-only'?{notificationPending:true}:{})});
    else if(boundary==='cancel-successor')app.startupTaskLifetime.abort();
   }
   return state;
  }},extractions);
  try{
   await app.run();
   const successor=boundary==='metadata-only'?3:4;
   assert.deepEqual(bootReads,[2,successor],'successor must have an independent Native confirmation');
   assert.equal(claims.filter(([revision])=>revision===2).length,0,'retired boot read must not start the scene');
   assert.deepEqual(claims,boundary==='cancel-successor'?[]:[[successor,true,false]]);
   assert.equal(app.warnings.length,0);
  }finally{off();app.stop();f.runtime.stopGamePolicyRuntime()}
 });

 for(const boundary of ['new-scope','same-scope-readmission','metadata-only'])await check('app-startup/delayed-core/'+boundary,async()=>{
  const initial={known:true,phase:'ready',hardwareWritesAllowed:true,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
  const ports={lifecycle:initial},f=fixture({mode:'auto',ports}),called=[];
  const off=f.observePower();
  const app=appStartupConsumer(f,{restoreBoot:async()=>{},onStage:async()=>settle(f,true),reconcileScheme:async()=> 'auto',restoreSchedule:async()=> 'auto',refreshCore:async (scope,revision)=>{
   called.push({scope:clone(scope),revision,result:await f.schedule.refreshPerformanceScheduleCoreMode(scope,revision)});
  }},extractions);
  try{
   await app.run();assert.equal(app.timers.length,1);assert.equal(app.timers[0].ms,3000);
   if(boundary==='new-scope')f.publishRuntimePower({generation:3,suspendSerial:3,observedNotificationSequence:3,publicationRevision:3});
   else if(boundary==='same-scope-readmission'){
    f.publishRuntimePower({notificationPending:true,publicationRevision:3});
    f.publishRuntimePower({notificationPending:false,publicationRevision:4});
   }else f.publishRuntimePower({publicationRevision:3});
   await settle(f,true);clear(f);app.timers[0].run();await settle(f,true);
   if(boundary==='metadata-only')assert.deepEqual(called,[{scope:[2,2,2],revision:2,result:false}]);
   else assert.deepEqual(called,[]);
   assert.deepEqual(f.hardwareWrites,[]);
  }finally{off();app.stop();f.runtime.stopGamePolicyRuntime()}
 });

 for(const boundary of ['native-read','scheme-read','same-scope-native-read','same-scope-scheme-read'])await check('actual-app/scheme-change/reject-superseded-'+boundary,async()=>{
  const initial={known:true,phase:'ready',hardwareWritesAllowed:true,generation:2,suspendSerial:2,observedNotificationSequence:2,publicationRevision:2};
  const ports={lifecycle:initial},f=fixture({mode:'auto',ports});
  f.actualReconcile=actualPowerReconcile(f,ports,extractions);
  await f.actualReconcile.rememberYemanScheme('auto');
  const advance=()=>f.publishRuntimePower({generation:3,suspendSerial:3,observedNotificationSequence:3,publicationRevision:3});
  let triggered=false;
  const app=appStartupConsumer(f,{restoreBoot:async()=>{},onStage:async()=>settle(f,true),readNativePower:async()=>{
   const reading=f.readRuntimePower();
   if(triggered&&boundary.endsWith('native-read')){
    triggered=false;
    if(boundary.startsWith('same-scope'))f.publishRuntimePower({notificationPending:true,publicationRevision:3});else advance();
   }
   return reading;
  }},extractions);
  try{
   await app.run();
   f.runtime.stopGamePolicyRuntime();
   const off=f.observePower(state=>{
   if(boundary.startsWith('same-scope')&&state.notificationPending)f.publishRuntimePower({notificationPending:false,publicationRevision:4});
  });
   try{
    await settle(f,true);clear(f);
    if(boundary.endsWith('scheme-read'))ports.beforeSchemeActiveRead=async()=>{ports.beforeSchemeActiveRead=undefined;
     if(boundary.startsWith('same-scope'))f.publishRuntimePower({notificationPending:true,publicationRevision:3});else advance();};
    triggered=true;
    const previous=app.restores.length;
    await app.events.get('power.schemeChanged')();
    assert.equal(app.restores.length,previous,'old scheme notification must not restore performance on the newer Ready');
    await app.events.get('power.schemeChanged')();
    assert.equal(app.restores.length,previous+1,'a current scheme notification can restore once');
    assert.equal(app.restores.at(-1).result,'auto');
   }finally{off();}
  }finally{app.stop();f.runtime.stopGamePolicyRuntime();}
 });

 for(const dedicated of [false,true])await check('startup-receipt/exact-auto-no-reconsume/'+(dedicated?'dedicated':'global'),async()=>{
  const f=fixture({dedicated,mode:'auto'}),completed=[],stop=f.schedule.onContinuousPerformanceApplied(key=>completed.push(key));
  try{
   await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});assert.equal(completed.length,1);const receipt=completed[0],lease=f.ownerLease;
   clear(f);completed.length=0;
   assert.equal(await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true,completedStartupIntent:()=>receipt}),'auto');
   assert.equal(f.hardwareWrites.length,0);assert.equal(f.effects.length,0,'skip must occur before disableFloat or scheme terminals');assert.equal(completed.length,0,'skip must not fabricate a new completion');assert.equal(f.floating,true);assert.equal(f.ownerLease,lease);
   clear(f);await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});
   assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,1,'ordinary wake/AC-style caller without startup token must restore');assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);assert.equal(completed.length,1);
  }finally{stop()}
 });
 const invalidReceipts=['empty','different-string','side','bank','fps','scheme','pid','birth','path','native-generation','owner'];
 for(const dedicated of [false,true])for(const change of invalidReceipts)await check('startup-receipt/mismatch/'+(dedicated?'dedicated':'global')+'/'+change,async()=>{
  const f=fixture({dedicated,gameActive:true,mode:'auto'}),completed=[],stop=f.schedule.onContinuousPerformanceApplied(key=>completed.push(key));
  try{
   await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});assert.equal(completed.length,1);let receipt=completed[0];
   if(change==='empty')receipt='';if(change==='different-string')receipt+='-invalid';if(change==='side')f.sourceMode.value='dc';
   if(change==='bank'){
    if(dedicated){const config=await f.schedule.loadGameCustomConfig(),entry=clone(config.entries['game.exe']);entry.controls.ac.tdp=41;await f.setEntry(entry)}else f.settings.performanceSchedule.controls.ac.tdp=41;
   }
   if(change==='fps'){if(dedicated){const config=await f.schedule.loadGameCustomConfig();config.rtss['game.exe']={enabled:true,acFps:95,dcFps:60};await f.schedule.saveGameCustomConfig(config)}else f.settings.rtss.frameRates.ac.fps=95;assert.equal((await f.schedule.getContinuousPerformanceSnapshot()).frameRates.ac.fps,95,'changed effective FPS reaches actual snapshot');}if(change==='scheme')seedPair(f,{ac:'bestperf',dc:'yeman'});
   if(change==='pid')f.setGame({...f.game,pid:33});if(change==='birth')f.setGame({...f.game,processCreated:'new-birth'});if(change==='path')f.setGame({...f.game,path:'C:/Other/game.exe'});if(change==='native-generation')f.setGame({...f.game,identityGeneration:99});
   if(change==='owner'){
    if(dedicated){const config=await f.schedule.loadGameCustomConfig();await f.setEntry({...config.entries['game.exe'],enabled:false})}
    else{const snapshot=await f.schedule.getContinuousPerformanceSnapshot();await f.setEntry({enabled:true,displayName:'new dedicated',controls:clone(snapshot.controls)})}
   }
   clear(f);completed.length=0;await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true,completedStartupIntent:()=>receipt});
   assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,1,'mismatched current intent must restore TDP');assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);assert.equal(completed.length,1);
  }finally{stop()}
 });
 await check('startup-receipt/manual-still-restores-scheme',async()=>{
  const f=fixture({mode:'auto'}),completed=[],stop=f.schedule.onContinuousPerformanceApplied(key=>completed.push(key));
  try{
   await f.schedule.restorePerformanceScheduleIfConfigured();const receipt=completed.at(-1);
   f.settings.performanceSchedule.controls.ac.mode='manual';seedPair(f,{ac:'bal',dc:'yeman'});clear(f);completed.length=0;
   assert.equal(await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true,completedStartupIntent:()=>receipt}),'manual');
   assert.deepEqual(f.schemeAttempts.map(attempt=>attempt.key),['bal']);noCpuTdp(f);assert.equal(completed.length,0);assert.equal(f.floating,false);
  }finally{stop()}
 });


 for(const ending of ['normal','gate-closed','fallback-throws','unmount-before-fallback'])await check('actual-app/startup/listener-disposed/'+ending,async()=>{
  const ports={},f=fixture({mode:'auto',ports}),completed=[];f.actualReconcile=actualPowerReconcile(f,ports,extractions);
  let app;
  app=appStartupConsumer(f,{restoreBoot:async()=>{},readNativePower:async()=>{
   if(app?.phasesBeforeFallback&&ending==='gate-closed')return null;
   return f.readRuntimePower();
  },beginReadback:()=>{
   if(app?.phasesBeforeFallback&&ending==='fallback-throws')throw Error('injected final startup gate failure');
   return f.beginPowerReadback();
  },onStage:async stage=>{
   if(stage==='runtime-started')await settle(f,true);
   if(stage==='before-app-fallback'){app.phasesBeforeFallback=true;if(ending==='unmount-before-fallback'){app.unmountWatch();assert.equal(app.watch.active,0);assert.equal(app.watch.disposed,1)}}
   if(stage==='app-fallback-returned')await settle(f,true);
  }},extractions);
  const stop=f.schedule.onContinuousPerformanceApplied(key=>completed.push(key));
  try{
   if(ending==='fallback-throws')await assert.rejects(app.run(),/injected final startup gate failure/);else await app.run();
   assert.equal(app.watch.active,0);assert.equal(app.watch.disposed,1);const before=app.watch.notifications;
   clear(f);await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});
   assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,1);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);assert.equal(app.watch.notifications,before,'disposed listener must not observe a later ordinary restore');
   app.unmountWatch();assert.equal(app.watch.disposed,1,'unmount fallback remains idempotent after finally');
   observations.push({id:'app-watch-disposal/'+ending,startupWatch:clone(app.watch),ordinaryRestore:counts(f)});
  }finally{stop();app.stop();f.runtime.stopGamePolicyRuntime()}
 });


 await check('startup-receipt/invalidation-failure-and-unsubscribe',async()=>{
  const ports={},f=fixture({mode:'auto',ports}),events=[];let token='';
  const stop=f.schedule.onContinuousPerformanceApplied(key=>{token=key;events.push('completed')},()=>{token='';events.push('invalidated')});
  try{
   await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});assert.deepEqual(events,['invalidated','completed']);const first=token;
   events.length=0;clear(f);await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true,completedStartupIntent:()=>token});assert.equal(token,first);assert.equal(events.length,0);assert.equal(f.effects.length,0);
   ports.beforeCpuWrite=async()=>{throw Error('injected strict same-bank rewrite failure')};
   await assert.rejects(f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true}),/injected strict same-bank rewrite failure/);
   assert.deepEqual(events,['invalidated'],'failed rewrite invalidates and never publishes success');assert.equal(token,'');assert.equal(f.floating,false);
   delete ports.beforeCpuWrite;events.length=0;clear(f);await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true,completedStartupIntent:()=>token});
   assert.deepEqual(events,['invalidated','completed']);assert.equal(f.hardwareWrites.filter(w=>w.kind==='tdp').length,1);assert.equal(f.hardwareWrites.filter(w=>w.kind==='cpu').length,1);assert.equal(f.floating,true);
   stop();events.length=0;await f.schedule.restorePerformanceScheduleIfConfigured(undefined,{automaticOnly:true});assert.equal(events.length,0,'one unsubscribe disposes both callbacks');
  }finally{stop()}
 });

 }
 const sourceAfter=identity(inputs),drift=sourceBefore.filter((v,i)=>v.sha256!==sourceAfter[i].sha256).map(v=>v.path);
 if(drift.length)cases.push({id:'identity/source-stable',pass:false,executedThisRun:true,error:'Source changed during selected regression: '+drift.join(',')});
 const esbuildRequire=createRequire(require.resolve('esbuild'));
 const dependencies=[...new Set([process.execPath,esbuildRequire.resolve('@esbuild/win32-x64/esbuild.exe'),...Object.keys(require.cache)])].filter(file=>fs.existsSync(file)).map(hash);
 const report={schema:1,pass:cases.every(c=>c.pass),count:cases.length,failed:cases.filter(c=>!c.pass).length,executedThisRun:cases.length,startedAt:new Date(Date.now()-(performance.now()-started)).toISOString(),finishedAt:new Date().toISOString(),elapsedMs:performance.now()-started,
  canonicalEntry:'tools/performance_entry_parity_selftest.mjs --power-schemes-only'+(wakeOnly?' --wake-only':''),module:'performance',parentGate:'NOT_RUN; explicit selected extension only; no registration/minimum expansion',
  reuseSearch:['Existing performance_entry_parity_selftest covers actual Decky/backend parity; extended by an explicit branch.','Existing performance_memory_fixture keeps actual schedule/runtime; only terminal ports added.','No existing performance_power_schemes verifier or registered four-choice regression found.'],
  scope:'Actual performanceSchedule, gamePolicyRuntime observers, Decky adapter/model, Boot normalize/resolve and AST-extracted complete applyRuntimeModule performance branch; actual App startup performance AST nodes and real yeman reconcile/remember helper AST with memory terminals. Terminal filesystem/settings/IPC/power/TDP/CPU/RTSS are memory only.',
  bootModelBundleSha256:wakeOnly?null:createHash('sha256').update(modelBundle.outputFiles[0].contents).digest('hex'),
  notRun:['CCD dispatch and settings: startup handoff counted only','Real hardware and installed app','Actual yeman helper implementation/hardware semantics (peer owned)','Decky TSX renderer and Vue UI','Other Boot module branches and native launch pipeline; Boot once-per-Windows-boot claim uses a controlled test adapter','Whole App mount, live power.schemeChanged delivery and real-time timer duration are NOT_RUN','Default suite, parent/release gates, whole-system lifecycle'],realHardwareCalls:0,
  cases,observations,sourceBefore,sourceAfter,drift,dependencies,extractions:[...new Map(extractions.map(e=>[e.sha256,e])).values()],command:{executable:process.execPath,argv:process.argv,cwd:process.cwd()}};
 writeEvidence?.(report);
 return report;
}
