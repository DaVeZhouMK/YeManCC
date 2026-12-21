import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {repo,runtimeBundle,hash,require,evidenceInputs,fingerprints} from './harness.mjs';
import {pathToFileURL} from 'node:url';
import {prepareDiskSettings,nativeInputs,createDiskEvidence} from './diskSettings.mjs';
import * as touchProfilePreparation from './touchProfilesNative.mjs';
export async function runTouchProfilesFileEntry(out,args=[],{temporary=false}={}){
 const selectors=args.filter(arg=>arg.startsWith('--touch-profiles-')&&arg!=='--touch-profiles-only'&&arg!=='--touch-profiles-producer');
 assert(selectors.every(arg=>arg.startsWith('--touch-profiles-from=')||arg.startsWith('--touch-profiles-cases=')),'Unknown touch-profile selection');
 const from=selectors.filter(arg=>arg.startsWith('--touch-profiles-from=')),only=selectors.filter(arg=>arg.startsWith('--touch-profiles-cases='));
 assert(from.length<=1&&only.length<=1&&!(from.length&&only.length),'Choose one exact touch-profile selector');
 const selection={from:from[0]?.split('=').slice(1).join('='),only:only[0]?.split('=').slice(1).join('=')};
 assert(!from.length||selection.from,'Empty touch-profile continuation');assert(!only.length||selection.only,'Empty touch-profile selection');
 const report={schema:1,caseId:'settings.boot-modes-file-ui',scope:'native-touch-profiles',wholeSuite:'NOT_RUN',pass:false,assertions:[],physicalReboot:false,installedApplication:false};
 const sourceFiles=[...nativeInputs,'tools/boot_modes_file_ui_selftest.mjs','tools/boot_modes_fixture/diskSettings.mjs','tools/boot_modes_fixture/touchProfilesNative.mjs','tools/boot_modes_fixture/touchProfilesFileCases.mjs','tools/boot_modes_fixture/harness.mjs','PowerControl/settings-defaults-v1.json'];
 if(args.includes('--touch-profiles-producer'))sourceFiles.push('tools/boot_modes_fixture/preparation.mjs');
 const pins=Object.fromEntries(sourceFiles.map(file=>[file,hash(path.join(repo,file))]));let native;
 try{
  native=prepareDiskSettings(path.join(out,'native'),{storageRoot:out,touchProfiles:true,touchProfilePreparation});
  report.native=native.evidence;
  const frozen=JSON.parse(fs.readFileSync(path.join(out,'native/touch-source.json'),'utf8'));
  Object.assign(pins,Object.fromEntries(frozen.headers.map(row=>[row.path,row.sha256])));
  report.coverage=args.includes('--touch-profiles-producer')?await runTouchProfileProducerCases(native,out,report.assertions,selection):await runTouchProfilesFileCases(native,out,report.assertions,selection);report.pass=true;
 }catch(error){report.error=error.stack||String(error);}
 finally{
  await native?.close();report.sourceHashes=pins;
  report.sourceDrift=Object.entries(pins).filter(([file,sha])=>!fs.existsSync(path.join(repo,file))||hash(path.join(repo,file))!==sha).map(([file])=>file);
  report.pass=report.pass&&report.sourceDrift.length===0;report.counts={passed:report.assertions.filter(row=>row.pass).length,failed:report.assertions.filter(row=>!row.pass).length};
  if(report.pass&&args.includes('--touch-profiles-producer')&&!args.includes('--keep-copies')){
   try{
    const {packTouchProducerCases}=await import('./preparation.mjs');
    report.fileEvidence=await packTouchProducerCases(out,report);
   }catch(error){report.error=String(error.stack||error);report.pass=false;}
  }
  fs.writeFileSync(path.join(out,'boot-modes-file-ui.json'),JSON.stringify(report,null,2));
 }
 console.log(JSON.stringify({pass:report.pass,scope:report.scope,wholeSuite:report.wholeSuite,counts:report.counts,error:report.error?.split('\n')[0],sourceDrift:report.sourceDrift,report:temporary?null:path.join(out,'boot-modes-file-ui.json')},null,2));
 if(!report.pass)process.exitCode=1;return report;
}
export async function runTouchProfilesFileCases(native,out,assertions,selection={}){
 const keepBundles=process.argv.includes('--keep-bundles');
 const seedOut=path.join(out,'touch-seed');
 if(keepBundles)fs.mkdirSync(seedOut,{recursive:true});
 const runtime=await runtimeBundle(seedOut,{inMemory:!keepBundles}),model=runtime.model;
 const defaults=JSON.parse(fs.readFileSync(path.join(repo,'PowerControl/settings-defaults-v1.json'),'utf8'));
 const first=path.join(native.root,'touch-profiles','defaults','yeman-settings.json');fs.mkdirSync(path.dirname(first),{recursive:true});fs.writeFileSync(first,JSON.stringify(defaults));
 const bank=await native.invoke(first,{operation:'touchDefaults'});
 const seed=await runtime.boot.captureBootModeSnapshot();seed.touch.profiles=structuredClone(bank.profiles);
 let serial=0;
 const scenarios=[],one=async(name,mode,mutate,verify)=>{scenarios.push({name,mode,mutate,verify,key:mode+'/'+name});};
 const execute=async(name,mode,mutate,verify)=>{
  const directory=path.join(native.root,'touch-profiles',String(++serial));fs.mkdirSync(directory,{recursive:true});
  const file=path.join(directory,'yeman-settings.json'),document=model.createBootModeDocument(seed);
  document.boot=mode;document.current=mode;document.revision=7;
  const value=structuredClone(defaults);value.screenTouchpads=structuredClone(bank);value.input.startupObservedBoot='file-fixture-boot-1';
  value.extensions={...value.extensions,peerExtension:{retained:true},bootModes:document};
  const args={profiles:Object.fromEntries(Object.keys(bank.profiles).map(persona=>[persona,{transparency:65}])),expectedProfiles:structuredClone(bank.profiles),origin:'boot-mode',bootContext:{boot:'file-fixture-boot-1',mode,revision:7,input:structuredClone(value.input),extensions:{bootModes:structuredClone(document)}},powerScope:[4,7,11]};
  const controls={active:-1};mutate?.({value,args,controls});
  const before=JSON.stringify(value,null,2);fs.writeFileSync(file,before);
  const row={name,mode,pass:false};
  const standalone=path.resolve(native.root)===path.resolve(out);
  let after,receipt;
  const saveEvidence=()=>{
   const relative=standalone?'touch-profiles/'+serial:'touch-failure-'+serial;
   const target=standalone?directory:path.join(out,relative);
   if(!standalone)fs.mkdirSync(target);
   const evidence=createDiskEvidence(target,!process.argv.includes('--keep-copies'));
   evidence.save('before.json',before);
   if(after!==undefined)evidence.save('after.json',after);
   if(receipt!==undefined)evidence.save('receipt.json',JSON.stringify(receipt,null,2));
   row.fileEvidence={...evidence.receipt(),directory:relative};
  };
  try{
   receipt=await native.invoke(file,{operation:'touchProfiles',args,controls});
   row.receipt=receipt;
   after=fs.readFileSync(file,'utf8');
   const saved=JSON.parse(after);
   assert.equal(receipt.runtime.initialized,controls.ownerInitialized??(controls.active>=0));assert.equal(receipt.runtime.presentationSuspended,true);
   assert.equal(receipt.runtime.touchWindows,false);assert.equal(receipt.runtime.windowCreateAttempts,0);assert.equal(receipt.runtime.injectedInputs,0);
   if(receipt.result.settingsSaved){
    assert.ok(['not-requested','pending','applied'].includes(receipt.result.activeApplication));
    assert.equal(receipt.result.applicationConfirmed,receipt.result.activeApplication==='applied');
    for(const {event,data} of receipt.events){
     assert.equal(event,'screenTouchpads.updated');assert.equal(data.settingsSaved,true);
     assert.equal(data.activeApplication,receipt.result.activeApplication);assert.equal(data.applicationConfirmed,receipt.result.applicationConfirmed);
     if(receipt.result.activeApplication!=='not-requested'){
      assert.equal(data.ok,receipt.result.ok);assert.equal(data.reason,receipt.result.reason);
      assert.deepEqual(receipt.result.activeResult,data,'return and event must contain the same complete owner observation');
     }
    }
   }
   await verify({receipt,before,after,value,saved,args,file});row.pass=true;
  }catch(error){row.error=error.stack||String(error);throw error;}
  finally{
   assertions.push(row);
   if(standalone||!row.pass){
    try{saveEvidence();}
    catch(error){row.pass=false;row.evidenceError=error.message;throw error;}
   }
  }
 };
 const committed=({receipt,saved,value,args})=>{
  assert.equal(receipt.result.settingsSaved,true);assert.equal(receipt.mainCommits,1);assert.equal(receipt.settingsLocks,1);
  if(args.origin)assert.deepEqual(saved.extensions,value.extensions,'boot/runtime batch must preserve global and independent preferences');
  for(const [persona,patch]of Object.entries(args.profiles))if(patch.transparency!==undefined)assert.equal(saved.screenTouchpads.profiles[persona].transparency,patch.transparency);
 };
 const rejected=({receipt,before,after})=>{assert.equal(receipt.result.settingsSaved,false);assert.equal(receipt.result.ok,false);assert.equal(receipt.mainCommits,0);assert.equal(after,before,'rejected batch partly changed real main bytes');assert.deepEqual(receipt.events,[]);};
 for(const mode of model.BOOT_MODE_IDS){
  await one('all four inactive persona patches commit one bank without live output devices',mode,null,context=>{committed(context);assert.equal(context.receipt.result.ok,true);assert.equal(context.receipt.runtime.appliedProfile,-1);assert.deepEqual(context.receipt.events,[]);});
  for(const kind of ['introduced','replaced','cleared','unchanged'])await one('boot claim '+kind,mode,({value,args})=>{
   if(kind!=='introduced')args.bootContext.extensions.bootModesClaimWriteId='fixture-claim-before';
   if(kind!=='cleared')value.extensions.bootModesClaimWriteId=kind==='unchanged'?'fixture-claim-before':'fixture-claim-after';
  },context=>{
   if(kind==='unchanged')committed(context);
   else {rejected(context);assert.equal(context.receipt.result.reason,'boot-mode-context-changed');}
  });
  await one('invalid final persona leaves every earlier persona and actual main file untouched',mode,({args})=>{args.profiles.steamdeck.transparency=-1;},rejected);
  await one('conflicting expected field rejects the entire bank',mode,({value})=>{value.screenTouchpads.profiles.elite.transparency=77;},context=>{rejected(context);assert.equal(context.receipt.result.reason,'profile-settings-conflict');});
  await one('unrelated profile edit survives a batch built from an older baseline',mode,({value})=>{value.screenTouchpads.profiles.disabled.scale=175;},context=>{committed(context);assert.equal(context.saved.screenTouchpads.profiles.disabled.scale,175);});
  for(const [where,broken] of [['touch',null],['profiles',{profiles:null}],['persona',{profiles:{elite:null}}]]){
   await one('ordinary touch save rejects a malformed '+where+' branch',mode,({value,args})=>{
    delete args.origin;delete args.bootContext;
    value.extensions.bootModes.global.touch=broken;
   },rejected);
  }
  await one('first ordinary touch edit keeps a missing global profile partial after reopen',mode,({value,args})=>{
   delete args.origin;delete args.bootContext;
   args.profiles={elite:{transparency:61}};
   const doc=value.extensions.bootModes;
   delete doc.global.touch;
   doc.unresolvedGlobal=['monitor'];
   Object.assign(value.screenTouchpads.profiles.elite,{summonPosition:'off',summonEnabled:false,summonPlacementVersion:1});
  },context=>{
   committed(context);
   const {saved,value,args}=context,doc=saved.extensions.bootModes;
   assert.equal(doc.revision,value.extensions.bootModes.revision+1);
   assert.deepEqual(doc.unresolvedGlobal,['monitor','touch']);
   assert.deepEqual(doc.global.touch,{profiles:args.profiles});
   assert.deepEqual(doc.scenes,value.extensions.bootModes.scenes);
   assert.equal(saved.screenTouchpads.profiles.elite.summonPosition,'off');
   const reference={...seed,touch:{profiles:saved.screenTouchpads.profiles}};
   const reopened=runtime.boot.readStoredBootMode(saved,reference);
   assert.deepEqual(reopened.global.touch,doc.global.touch);
   const preview=model.previewBootMode(reopened,mode,reference).touch.profiles.elite;
   assert.equal(preview.transparency,61);assert.equal(preview.summonPosition,'off');assert.equal(preview.summonEnabled,false);
  });
 }
 for(const field of ['boot','mode','revision'])await one('changed boot context '+field+' refuses every profile', 'global',({args})=>{args.bootContext[field]=field==='revision'?8:'wrong';},context=>{rejected(context);assert.equal(context.receipt.result.reason,'boot-mode-context-changed');});
 for(const field of ['origin','bootContext'])await one('incomplete runtime origin '+field+' cannot bypass its ownership check','steam',({args})=>{delete args[field];},context=>{rejected(context);assert.equal(context.receipt.result.reason,'invalid-profile-batch');});
 await one('new native Windows boot rejects the old batch identity','steam',({controls})=>{controls.observedBoot='file-fixture-boot-2';},rejected);
 await one('denied actual replacement commits neither the first nor last persona','xbox-steam',({controls})=>{controls.denyReplace=true;},context=>{rejected(context);assert.equal(context.receipt.settingsLocks,1);});
 for(const field of ['revision','hash','observed-boot'])await one('changed input '+field+' after request capture refuses the whole bank','steam',({value})=>{
  if(field==='revision')value.input.revision++;
  else if(field==='hash')value.input.outputTarget.persona='elite';
  else value.input.startupObservedBoot='file-fixture-boot-2';
 },rejected);
 for(const field of ['bootModesAppliedBoot','bootModesActiveBoot','bootModesStartupResult'])await one('changed ownership '+field+' after request capture refuses the whole bank','xbox',({value})=>{
  value.extensions[field]=field==='bootModesStartupResult'?{schema:1,boot:'new-result',mode:'xbox',sourceRevision:7,revision:8,status:'partial',applied:[],skipped:[],pending:[]}: 'new-owner-boot';
 },rejected);
 const markers={bootModesDeferredBoot:'deferred-boot',bootModesGlobalClaimBoot:'claim-boot',bootModesIdentityMigration:{from:'old',to:'new'}};
 for(const field of [null,...Object.keys(markers)])await one(field?'changed startup marker '+field+' refuses the touch bank':'unchanged startup markers allow the touch bank','xbox',({value,args})=>{
  Object.assign(args.bootContext.extensions,structuredClone(markers));
  Object.assign(value.extensions,structuredClone(markers));
  if(field)delete value.extensions[field];
 },context=>{
  if(field){rejected(context);assert.equal(context.receipt.result.reason,'boot-mode-context-changed');}
  else committed(context);
 });
 await one('same input ACK progress does not cancel the owned touch bank','steam',({value})=>{Object.assign(value.input,{appliedRevision:value.input.revision,appliedConfigHash:'fixture-proof',pendingConfigHash:'fixture-proof',hostAcknowledgedRevision:value.input.revision,hostAcknowledgedConfigHash:'fixture-proof',applyStatus:'active'});},context=>{committed(context);assert.equal(context.saved.input.hostAcknowledgedConfigHash,'fixture-proof');});
 await one('unrelated settings change remains outside touch ownership','global',({value})=>{value.extensions.peerExtension.current='retained-new-value';},context=>{committed(context);assert.equal(context.saved.extensions.peerExtension.current,'retained-new-value');});
 await one('reordered current mode object remains the same touch owner','global',({value})=>{value.extensions.bootModes=Object.fromEntries(Object.entries(value.extensions.bootModes).reverse());},committed);
 await one('uninitialized active owner saves but cannot confirm the configuration','global',({controls})=>{controls.active=0;controls.ownerInitialized=false;},context=>{committed(context);assert.equal(context.receipt.result.ok,false);assert.equal(context.receipt.result.activeApplication,'pending');assert.equal(context.receipt.result.applicationConfirmed,false);assert.equal(context.receipt.runtime.appliedProfile,-1);});
 await one('active profile uses the original configure path and emits its complete state','global',({controls})=>{controls.active=0;},context=>{committed(context);assert.equal(context.receipt.result.ok,true);assert.equal(context.receipt.runtime.appliedProfile,0);assert.equal(context.receipt.runtime.config.transparency,65);assert.equal(context.receipt.events.length,1);const event=context.receipt.events[0];assert.equal(event.event,'screenTouchpads.updated');assert.equal(event.data.persona,'disabled');assert.equal(event.data.transparency,65);assert.equal(typeof event.data.masterEnabled,'boolean');assert.equal(typeof event.data.layout,'string');});
 await one('unavailable active SteamDeck output saves the bank but never publishes a successful application','steam',({args,controls})=>{args.profiles.steamdeck={transparency:65,masterEnabled:true,enabled:true,layout:'dual',leftMode:'steamdeck',rightMode:'steamdeck'};controls.active=1;},context=>{committed(context);assert.equal(context.receipt.result.ok,false);assert.equal(context.receipt.result.reason,'active-profile-output-not-ready');assert.equal(context.receipt.runtime.appliedProfile,-1);assert.equal(context.receipt.events.length,1);assert.equal(context.receipt.events[0].data.ok,false,'event contradicted the failed active output result');});
 await one('retiring input owner keeps the saved bank pending instead of reporting applied','global',({controls})=>{controls.active=0;controls.teardown=true;},context=>{committed(context);assert.equal(context.receipt.result.ok,false,'retiring owner falsely acknowledged configuration');assert.equal(context.receipt.runtime.appliedProfile,-1);assert.equal(context.receipt.events[0].data.ok,false);});
 await one('native application failure preserves durable settings and an honest event','global',({controls})=>{controls.active=0;controls.windowError=5;},context=>{committed(context);assert.equal(context.receipt.result.ok,false);assert.equal(context.receipt.result.reason,'native-apply-failed');assert.equal(context.receipt.events[0].data.ok,false);});
 await one('native input failure is not hidden by a successful settings commit','global',({controls})=>{controls.active=0;controls.inputError=5;},context=>{committed(context);assert.equal(context.receipt.result.ok,false);assert.equal(context.receipt.result.activeResult.error,5);});
 for(const available of [false,true])await one('active PS5 mapping checks its actual output capability '+available,'xbox-steam',({args,controls})=>{args.profiles['dualsense-edge']={transparency:65,masterEnabled:true,enabled:true,layout:'single',singleMode:'dualsense'};controls.active=2;controls.psAvailable=available;},context=>{committed(context);assert.equal(context.receipt.result.ok,available);assert.equal(context.receipt.result.activeApplication,available?'applied':'pending');});
 await one('saving only inactive personas neither reapplies nor confirms the unrelated active profile','global',({args,controls})=>{args.profiles={steamdeck:{transparency:65}};controls.active=0;},context=>{committed(context);assert.equal(context.receipt.result.ok,true);assert.equal(context.receipt.result.activeApplication,'not-requested');assert.equal(context.receipt.runtime.appliedProfile,-1);});
 for(const change of ['active-profile','teardown','configuration','deck-output'])await one('owner observation changed during configure '+change+' cannot acknowledge the old request','steam',({args,controls})=>{controls.active=change==='deck-output'?1:0;controls.afterConfigure=change;if(change==='deck-output'){controls.steamDeckAvailable=true;args.profiles.steamdeck={transparency:65,masterEnabled:true,enabled:true,layout:'dual',leftMode:'steamdeck',rightMode:'steamdeck'};}},context=>{committed(context);assert.equal(context.receipt.result.ok,false);assert.equal(context.receipt.result.activeApplication,'pending');});
 for(const mode of model.BOOT_MODE_IDS)await one('ordinary whole-bank save projects only user fields into global in the same commit',mode,({args,value})=>{delete args.origin;delete args.bootContext;value.extensions.bootModesClaimWriteId='fixture-claim-current';value.extensions.bootModes.global.touch.profiles.disabled.scale=135;},context=>{committed(context);const before=context.value.extensions.bootModes,after=context.saved.extensions.bootModes;for(const persona of Object.keys(bank.profiles))assert.equal(after.global.touch.profiles[persona].transparency,65);assert.equal(after.global.touch.profiles.disabled.scale,135);assert.deepEqual(after.scenes,before.scenes);assert.deepEqual(context.saved.extensions.peerExtension,context.value.extensions.peerExtension);assert.equal(context.saved.extensions.bootModesClaimWriteId,context.value.extensions.bootModesClaimWriteId);});
 for(const [persona,patch]of [['disabled',{leftMode:'steamdeck'}],['elite',{singleMode:'dualsense'}],['disabled',{specialMask:3}],['elite',{rearMask:1}]])await one('inactive '+persona+' still rejects unsupported static persona mapping '+JSON.stringify(patch),'global',({args})=>{Object.assign(args.profiles[persona],patch);},context=>{rejected(context);assert.equal(context.receipt.result.reason,'persona-mapping-not-supported');});
 for(const kind of ['missing','older','powerClosed','retireBeforeReplace','retireAfterCommit','duringConfigure'])await one('shared power '+kind,'global',({args,controls})=>{
  controls.active=0;
  if(kind==='missing')delete args.powerScope;
  else if(kind==='older')args.powerScope=[4,7,10];
  else if(kind==='duringConfigure')controls.afterConfigure='power';
  else controls[kind]=true;
 },context=>{
  const {receipt}=context;
  if(kind==='retireAfterCommit'||kind==='duringConfigure')committed(context);else rejected(context);
  assert.equal(receipt.result.ok,false);assert.equal(receipt.result.reason,'touchpad-power-expired');
  assert.equal(receipt.runtime.appliedProfile,kind==='duringConfigure'?0:-1);assert.deepEqual(receipt.events,[]);
 });
 assert(!(selection.from!==undefined&&selection.only!==undefined),'Choose touch-profile exact cases or continuation');
 const names=scenarios.map(row=>row.key);assert.equal(new Set(names).size,names.length,'Duplicate original touch-profile key');
 const start=selection.from===undefined?0:names.indexOf(selection.from);assert(start>=0,'Unknown exact touch-profile continuation');
 const requested=selection.only?.split(',');if(requested)assert(requested.length&&new Set(requested).size===requested.length&&requested.every(key=>names.includes(key)),'Unknown or duplicate touch-profile case');
 const selected=requested?scenarios.filter(row=>requested.includes(row.key)):scenarios.slice(start);assert(selected.length,'Empty touch-profile execution');
 fs.writeFileSync(path.join(out,'touch-profile-selection.json'),JSON.stringify({declaredNames:names,selectedNames:selected.map(row=>row.key),selection},null,2),{flag:'wx'});
 for(const row of selected)await execute(row.name,row.mode,row.mutate,row.verify);
 return {nativeIpcExecuted:true,actualFileGuard:true,atomicPrimaryCommitMeasured:true,scenarios:serial,declaredScenarios:scenarios.length,selectedNames:selected.map(row=>row.key),deviceEnumeration:false,physicalController:false};
}

/** Production frontend serialization only. Native final-lock behavior is the
 * existing native-touch scope, never substituted by this IPC transport port. */
export async function productionTouchBridge(out){
 const esbuild=require('esbuild'),file=path.join(out,'touch-production-wire.mjs');
 const result=await esbuild.build({stdin:{contents:`export * from './src/bridge/screenTouchpads';
 export {onSharedPowerLifecycle,beginSharedPowerLifecycleReadback} from './src/bridge/powerLifecycleState';
 export {project} from 'touch-test-port';`,resolveDir:repo},bundle:true,platform:'node',format:'esm',write:false,metafile:true,plugins:[{name:'touch-owned-ipc-port',setup(build){
  build.onResolve({filter:/^touch-test-port$|^\.\/ipc$/},args=>args.path==='touch-test-port'||/[/\\](screenTouchpads|powerLifecycleState)\.ts$/.test(args.importer)?{path:'ipc',namespace:'touch-wire'}:undefined);
  build.onLoad({filter:/.*/,namespace:'touch-wire'},()=>({contents:`export const isNativeRuntime=true;
   const listeners=new Map();let state={phase:'ready',known:true,generation:4,suspendSerial:7,observedNotificationSequence:11,publicationRevision:19,hardwareWritesAllowed:true,notificationPending:false};
   export const on=(name,cb)=>{listeners.set(name,cb);return()=>listeners.delete(name);};
   export const project=(patch,emit=true)=>{state={...state,...patch};if(emit)listeners.get('power.lifecycleChanged')?.(structuredClone(state));return structuredClone(state);};
   export const invoke=(op,args)=>op==='power.lifecycle'?Promise.resolve(structuredClone(state)):globalThis.__bootTouchWire.invoke(op,args);`,loader:'js'}));
 }}]});
 fs.writeFileSync(file,result.outputFiles[0].text,{flag:'wx'});const bridge=await import(pathToFileURL(file));
 const inputs=evidenceInputs(result.metafile);assert(inputs.includes('touch-wire:ipc'),'Missing explicit IPC transport port');
 const sourceHashes=fingerprints([...inputs.filter(name=>name!=='touch-wire:ipc'),'tools/boot_modes_fixture/touchProfilesFileCases.mjs']);
 const stopPower=bridge.onSharedPowerLifecycle(()=>{}, {observeNotificationSequence:true,observeSuspendSerial:true});
 await new Promise(resolve=>setImmediate(resolve));
 return {bridge,sourceHashes,stopPower};
}
export async function runTouchProfileFrontendWire(out){
 const esbuild=require('esbuild'),{bridge,sourceHashes,stopPower}=await productionTouchBridge(out),seedDirectory=path.join(out,'wire-seed');fs.mkdirSync(seedDirectory);
 const runtime=await runtimeBundle(seedDirectory),rows=[];
 const before=globalThis.__bootTouchWire;let call,release,count=0;
 globalThis.__bootTouchWire={invoke(op,args){count++;call={op,args:structuredClone(args)};return new Promise(resolve=>release=resolve);}};
 try{
  for(const mode of runtime.model.BOOT_MODE_IDS){
   const document=runtime.model.createBootModeDocument(await runtime.boot.captureBootModeSnapshot());document.current=mode;document.revision=7;
   const context={boot:'fixture-windows-boot-1',mode,revision:7,input:structuredClone(runtime.ports.settings.input),extensions:{bootModes:document}};
   const patch={disabled:{transparency:65}},expected={disabled:{transparency:80}},original=structuredClone(context),start=count;
   const pending=bridge.screenTouchpadsSaveProfiles(patch,expected,context);
   assert.equal(count,start+1);assert.equal(call.op,'screenTouchpads.saveProfiles');assert.equal(call.args.origin,'boot-mode');assert.deepEqual(call.args.bootContext,original);
   assert.deepEqual(call.args.powerScope,[4,7,11]);
   context.input.revision++;context.extensions.bootModes.revision++;patch.disabled.transparency=1;expected.disabled.transparency=2;
   assert.deepEqual(call.args.bootContext,original);assert.equal(call.args.profiles.disabled.transparency,65);assert.equal(call.args.expectedProfiles.disabled.transparency,80);
   release({ok:true,settingsSaved:true,reason:'saved',activeApplication:'not-requested',applicationConfirmed:false});assert.equal((await pending).settingsSaved,true);
   rows.push({mode,fullContextForwarded:true,submittedInputAndModeDetached:true,patchAndBaselineDetached:true});
  }
  const pending=bridge.screenTouchpadsSaveProfiles({disabled:{transparency:65}},{disabled:{transparency:80}});assert.equal('origin' in call.args,false);assert.equal('bootContext' in call.args,false);release({ok:true,settingsSaved:true,reason:'saved'});await pending;
  const beforeInvalid=count;await assert.rejects(()=>bridge.screenTouchpadsSaveProfiles({disabled:{transparency:65}},{disabled:{transparency:80}},{boot:'fixture',mode:'global',revision:7,input:{revision:-1},extensions:{bootModes:{schema:1}}}),/INVALID_BOOT_PREFERENCE_CONTEXT/);assert.equal(count,beforeInvalid);
  const oldKey=bridge.screenTouchpadWriteKey();
  const oldWrite=bridge.screenTouchpadsSet({scale:115},'disabled');
  assert.equal(call.op,'screenTouchpads.set');assert.deepEqual(call.args.powerScope,[4,7,11]);
  const accept=bridge.beginSharedPowerLifecycleReadback({confirmReady:true});
  accept(bridge.project({hardwareWritesAllowed:false},false));
  assert.throws(()=>bridge.screenTouchpadWriteKey(),/尚未就绪/);
  bridge.project({hardwareWritesAllowed:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.notEqual(bridge.screenTouchpadWriteKey(),oldKey);
  release({ok:true,settingsSaved:true});await assert.rejects(oldWrite,/未确认/);
  await assert.rejects(()=>bridge.screenTouchpadsSaveProfiles({disabled:{transparency:65}},{disabled:{transparency:80}},undefined,oldKey),/旧触摸板修改/);
  assert.equal(count,beforeInvalid+1);
  const current=fingerprints(Object.keys(sourceHashes));assert.deepEqual(current,sourceHashes);
  const summary={rows,ordinaryPayloadOmitsBootContext:true,invalidOwnerRejectedBeforeIpc:true,actualBridge:true,expiredSameStampReceiptRejected:true,oldBatchNotDispatched:true,nativeRequests:0,sourceHashes};
  fs.writeFileSync(path.join(out,'touch-production-wire.json'),JSON.stringify(summary,null,2),{flag:'wx'});return summary;
 }finally{stopPower();globalThis.__bootTouchWire=before;esbuild.stop();}
}

/** Original boot producer -> actual serializer -> native configuration IPC.
 * Other feature owners remain the existing isolated fixture endpoints. */
export async function runTouchProfileProducerCases(native,out,assertions,selection={}){
 const {createDiskRuntime}=await import('./diskSettings.mjs'),{bridge,sourceHashes,stopPower}=await productionTouchBridge(out),rows=[];
 const modes=['global','xbox','steam','xbox-steam'];
 const original=modes.flatMap(mode=>['current','late-input','late-claim','active','pending','retired-reply'].map(kind=>({mode,kind,name:mode+'/'+kind,restore:false})));
 const cases=[...original,...modes.flatMap(mode=>['current','active','pending','retired-reply'].map(kind=>({mode,kind,name:mode+'/startup-'+kind,restore:true})))];
 const names=selection.only?.split(',')??original.map(row=>row.name);
 assert(!selection.from&&names.length&&new Set(names).size===names.length&&names.every(name=>cases.some(row=>row.name===name)),'Unknown or duplicate touch producer case');
 const prior=globalThis.__bootTouchWire;
 try{
  for(const {mode,kind,name,restore} of cases.filter(row=>names.includes(row.name))){
   const dir=path.join(out,'producer',name);
   const disk=await createDiskRuntime(dir,native,{moduleDirectory:path.join(out,'producer-runtime')});
   const a=disk.a,r=a.repository;
   const boot='file-fixture-boot-1';
   await r.loadSettings();Object.assign(a.ports.settings,await r.loadSettings());
   const bank=await native.invoke(disk.file,{operation:'touchDefaults'}),seed=disk.read();
   seed.screenTouchpads=structuredClone(bank);seed.input.startupObservedBoot=boot;disk.writeRaw(seed);
   Object.assign(a.ports.settings,await r.loadSettings());a.ports.state.touch=structuredClone(bank.profiles);
   const doc=a.model.createBootModeDocument(await a.boot.captureBootModeSnapshot());doc.current=mode;doc.boot=mode;doc.revision=7;
   for(const profile of Object.values(doc.global.touch.profiles))profile.transparency=65;
   for(const scene of Object.values(doc.scenes))delete scene.overrides.touch;
   if(restore){doc.current=mode==='global'?'xbox':'global';doc.bootEnabled=true;}
   const start=disk.read();start.extensions.bootModes=structuredClone(doc);
   if(!restore)start.extensions.bootModesClaimWriteId='fixture-current-producer-claim';
   disk.writeRaw(start);
   if(restore){
    assert.equal((await disk.startup(boot,'touch-startup-initial')).ok,true);
    a.ports.hooks.bootIdentity=()=>boot;
   }
   Object.assign(a.ports.settings,await r.loadSettings());
   let calls=0,reply,beforeNative,wireArgs,replacement;
   globalThis.__bootTouchWire={async invoke(op,args){
    assert.equal(op,'screenTouchpads.saveProfiles');calls++;wireArgs=structuredClone(args);
    if(kind==='late-input'){
     const current=await r.loadSettings(),cas=await r.compareAndSwapInputSettings(current.input.revision,{gyroMotion:{gyroWeight:current.input.gyroMotion.gyroWeight+.25}},undefined,{origin:'runtime'});assert(cas.ok,'Peer input save must precede stale touch request');
    }
    if(kind==='late-claim'){
     const peer=disk.read();peer.extensions.bootModesClaimWriteId='fixture-peer-producer-claim';disk.writeRaw(peer);
    }
    const active=['active','pending','retired-reply'].includes(kind)?0:-1;
    beforeNative=disk.read();reply=await native.invoke(disk.file,{operation:'touchProfiles',args,controls:{active,...(kind==='pending'?{ownerInitialized:false}:{})}});
    if(kind==='retired-reply'){
     replacement=disk.read();replacement.extensions.bootModesClaimWriteId='fixture-peer-after-touch-commit';
     if(restore){
      replacement.extensions.bootModesStartupResult={schema:1,boot,mode,sourceRevision:doc.revision,revision:doc.revision+1,status:'partial',applied:[],skipped:[],pending:['peer startup result'],modules:{touch:{state:'waiting',detail:'peer owns this result'}}};
     }
     disk.writeRaw(replacement);
    }
    Object.assign(a.ports.settings,await r.loadSettings());return reply.result;
   }};
   a.ports.hooks.touchWrite=async context=>{const request=a.ports.calls.filter(row=>row.op==='touch.saveProfiles').at(-1).value;return bridge.screenTouchpadsSaveProfiles(request.profiles,request.expectedProfiles,context);};
   let result,error;try{if(restore)await a.boot.restoreSelectedBootMode();else result=await a.boot.applyBootMode(mode,doc,{startup:true});}catch(e){error=String(e);}
   assert.equal(calls,1,'Actual producer did not reach original native touch handler');
   assert.equal(wireArgs.bootContext.extensions.bootModesClaimWriteId,restore?beforeNative.extensions.bootModesClaimWriteId:start.extensions.bootModesClaimWriteId);
   const after=disk.read();assert.equal(reply.runtime.windowCreateAttempts,0);assert.equal(reply.runtime.touchWindows,false);assert.equal(reply.runtime.injectedInputs,0);
   const receipt=restore?after.extensions.bootModesStartupResult:result?.receipt;
   if(!['late-input','late-claim'].includes(kind)){
    assert.equal(reply.result.settingsSaved,true);assert.equal(reply.mainCommits,1);
    assert.equal(reply.result.activeApplication,kind==='current'?'not-requested':kind==='pending'?'pending':'applied');
    assert.equal(reply.result.applicationConfirmed,['active','retired-reply'].includes(kind));
    if(kind==='retired-reply'){
     assert.match(error??'',/未提交旧快照/);assert.equal(after.extensions.bootModesClaimWriteId,'fixture-peer-after-touch-commit');
     if(restore){assert.deepEqual(after,replacement,'Late renderer replaced the peer result or published its own active marker');assert.notEqual(after.extensions.bootModesActiveBoot,boot);}
    }else{
     assert.equal(error,undefined,error);assert.equal(receipt.modules.touch.state,kind==='active'?'active':kind==='pending'?'waiting':'saved');
     assert.equal(receipt.applied.includes('屏幕触摸配置'),kind==='active');
     assert.equal(receipt.pending.some(message=>message.startsWith('屏幕触摸：整组已保存')),kind==='pending');
     if(restore){
      assert.equal(after.extensions.bootModesActiveBoot,boot);assert.equal(after.extensions.bootModesAppliedBoot,boot);
      assert.equal(receipt.boot,boot);assert.equal(receipt.mode,mode);assert.equal(receipt.sourceRevision,doc.revision);
      assert.equal(receipt.revision,doc.revision+1);assert.equal(receipt.revision,after.extensions.bootModes.revision);
      assert.equal(receipt.revision,wireArgs.bootContext.revision);
     }
    }
    for(const profile of Object.values(after.screenTouchpads.profiles))assert.equal(profile.transparency,65);
   }else{
    assert(error,'Stale producer was accepted');assert.equal(reply.result.settingsSaved,false);assert.equal(reply.result.reason,'boot-mode-context-changed');assert.equal(reply.mainCommits,0);assert.deepEqual(after,beforeNative,'Old producer changed files after ownership changed');
    for(const [persona,profile]of Object.entries(after.screenTouchpads.profiles))assert.equal(profile.transparency,bank.profiles[persona].transparency);
   }
   assert.equal(after.input.revision,beforeNative.input.revision);assert.deepEqual(after.gameProfiles,start.gameProfiles);
   if(restore)assert.equal((await disk.startup(boot,'touch-startup-reopen')).ok,true);
   const reopened=await disk.moduleAt('reopened');
   assert.notEqual(reopened.repository,r,'Reopened touch settings require a fresh repository');
   assert.notEqual(reopened.ports,a.ports,'Reopened touch settings require fresh ports');
   const loaded=await reopened.repository.loadSettings();assert.deepEqual(loaded.screenTouchpads,after.screenTouchpads);
   let overview=null;
   if(restore){
    reopened.ports.hooks.bootIdentity=()=>boot;
    const stable=disk.read(),writesBefore=disk.trace.filter(row=>row.op==='write').length;
    await reopened.boot.restoreSelectedBootMode();
    overview=(await reopened.boot.loadBootModes({overviewOnly:true})).startupResult;
    assert.deepEqual(overview,receipt,'Fresh overview did not retain the diagnostic receipt');
    assert.deepEqual(disk.read(),stable,'Same-boot relaunch touched the saved configuration');
    assert.equal(disk.trace.filter(row=>row.op==='write').length,writesBefore,'Same-boot relaunch attempted a duplicate settings write');
    assert.equal(reopened.ports.calls.some(row=>row.op==='touch.saveProfiles'),false,'Same-boot relaunch replayed the touch owner');
   }
   const row={name,mode,kind,restore,pass:true,actualNativeRequests:calls,error:error??null,moduleReceipt:receipt?.modules.touch??null,overview,reply,wireArgs,after};rows.push(row);assertions.push(row);disk.flush();
   a.boot.cancelBootModeLaunches();a.boot.cancelBootModeDeferredMouse();
  }
  assert.deepEqual(fingerprints(Object.keys(sourceHashes)),sourceHashes);
  fs.writeFileSync(path.join(out,'touch-production-integration.json'),JSON.stringify({rows,actualRows:rows.length,sourceHashes},null,2),{flag:'wx'});
  return {actualProducerRows:rows.length,actualSerializedNativeIpc:true,actualRepositoryAndFiles:true,physicalInput:false};
 }finally{stopPower();globalThis.__bootTouchWire=prior;}
}
