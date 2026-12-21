/** Four-mode UI -> real settings repository/native file writer -> next boot.
 * Canonical ID settings.boot-modes-file-ui; complements, never substitutes for,
 * the existing browser navigation, native boundaries and runtime negatives. */
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import {createBootFileScratch,reserveBootFixtureReport,captureBootFixturePng,writeBootFixtureFile,repo,fixture,hash,fingerprints,runtimeBundle,listenBootFixture} from './boot_modes_fixture/harness.mjs';
import {withBootFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {bootPageServer,buildBrowser,launchWorkspaceBootBrowser} from './boot_modes_fixture/buildBrowser.mjs';
const compactEvidence=!process.argv.includes('--keep-copies');
const keepBundles=process.argv.includes('--keep-bundles');
import {prepareDiskSettings,createDiskRuntime,nativeInputs,bundleUiEvidence,bundleNativeEvidence,publishDiskReport} from './boot_modes_fixture/diskSettings.mjs';
import * as touchProfilePreparation from './boot_modes_fixture/touchProfilesNative.mjs';
import {productionTouchBridge,runTouchProfilesFileCases} from './boot_modes_fixture/touchProfilesFileCases.mjs';
import {editSoftwareOwner,verifySoftwareOwner} from './boot_modes_fixture/softwareOwnerUi.mjs';
import {inspectLegacyOrigin,adoptLegacyOrigin} from './boot_modes_fixture/legacyOriginUi.mjs';
const touchScratch=process.argv.includes('--touch-profiles-only')&&process.argv.includes('--touch-profiles-producer')&&
 process.argv.slice(2).every(arg=>arg.startsWith('--touch-profiles-'));
if(touchScratch){
 const {withMotionOutput}=await import('./fixtures/hc_reviewed_calibration/toolchain.mjs');
 await withMotionOutput(path.resolve(import.meta.dirname,'../../../..'),undefined,runBoot);
}else await withBootFixtureOutput(process.argv.slice(2),runBoot);
async function runBoot(out){
const softwareOwnerOnly=process.argv.includes('--software-owner-only'),legacyOriginOnly=process.argv.includes('--legacy-origin-only'),collectFailures=process.argv.includes('--collect-failures');
const uiOnly=process.argv.includes('--ui-only');
const nativeFileOnly=process.argv.includes('--native-file-only');
const boundedUiOnly=softwareOwnerOnly||legacyOriginOnly||uiOnly;
const resolutionArgs=process.argv.filter(value=>value.startsWith('--resolution='));
assert(resolutionArgs.length<=1&&resolutionArgs.every(value=>/^--resolution=(720|800)$/.test(value)),'Choose exactly one supported UI resolution');
const resolutions=resolutionArgs.length?[Number(resolutionArgs[0].split('=')[1])]:[720,800];
const selectedResolutionOnly=resolutions.length===1;
if([uiOnly,softwareOwnerOnly,legacyOriginOnly,nativeFileOnly,process.argv.includes('--touch-profiles-only'),process.argv.includes('--preparation-only')].filter(Boolean).length>1)throw Error('Choose one exact file/UI scope');
assert(!nativeFileOnly||!selectedResolutionOnly,'Native file scope does not take a resolution');
const finalReplacementOnly=process.argv.includes('--preparation-final-replacement-only');
const ownershipCases=process.argv.includes('--preparation-ownership');
assert(!ownershipCases||process.argv.includes('--preparation-only')&&!selectedResolutionOnly&&!finalReplacementOnly,'Ownership cases require the preparation file scope');
assert(!finalReplacementOnly||process.argv.includes('--preparation-only')&&!selectedResolutionOnly,'Preparation replacement requires the preparation file scope');
if(process.argv.includes('--preparation-only')){
 const {runPreparationFileEntry}=await import('./boot_modes_fixture/preparation.mjs');
 await runPreparationFileEntry(out,{finalReplacementOnly,ownershipCases});
}else if(process.argv.includes('--touch-profiles-only')){
 const {runTouchProfilesFileEntry}=await import('./boot_modes_fixture/touchProfilesFileCases.mjs');
 await runTouchProfilesFileEntry(out,process.argv.slice(2),{temporary:touchScratch});
}else{
const report={selection:softwareOwnerOnly?'software-owner':legacyOriginOnly?'legacy-origin':'all',wholeSuite:boundedUiOnly?'NOT_RUN':'executed',notRun:boundedUiOnly?['touch profile group','native-first migration group','invalid input group','transaction group',...(uiOnly?[]:['non-custom UI cases'])]:[],schema:1,suite:'boot-modes-file-ui',pass:false,caseId:'settings.boot-modes-file-ui',scope:'Actual Vue/PowerView shell and gamepad engine -> actual boot bridge/settings repository -> production Win32 atomic file IO/metadata and native delta/CAS writers -> native startup policy -> fresh frontend repository. System app mutex, InputHost admission, services, registry and hardware owners are isolated. No installed app or physical reboot.',assertions:[],policyFailures:[],presetObservations:[],navigationFailures:[],sourceHashes:{},pageErrors:[],networkRejected:[],screenshots:[],coverage:[],timing:{}};
if(nativeFileOnly){
 report.selection='native-file-only';report.wholeSuite='NOT_RUN_EXACT_SELECTION';report.notRun=['touch profile group','browser UI cases'];
 report.scope='Production Win32 settings file IO and native startup policy with the real frontend repository; isolated files and no browser, devices or installed application.';
}
const started=performance.now(),ids=['global','xbox','steam','xbox-steam'];let browser,browserRun,server,active,native;
// Keep bounded progress even if the original parent deadline terminates this
// process before its final summary. This does not change coverage or budgets.
const progressName='file-ui-progress.jsonl',progressFile=path.join(out,progressName);
const progress=(stage,detail={})=>fs.appendFileSync(progressFile,JSON.stringify({stage,elapsedMs:performance.now()-started,...detail})+'\n');
const uiCalls=[];const backendTasks=new Set();
const rangeArgs=process.argv.filter(value=>/^--case-(from|through)=/.test(value));
assert(rangeArgs.length<=2&&new Set(rangeArgs.map(value=>value.split('=')[0])).size===rangeArgs.length,'Duplicate UI range option');
const rangeFrom=rangeArgs.find(value=>value.startsWith('--case-from='))?.slice('--case-from='.length),rangeThrough=rangeArgs.find(value=>value.startsWith('--case-through='))?.slice('--case-through='.length);
assert(!rangeArgs.length||uiOnly&&selectedResolutionOnly,'Exact UI ranges require ui-only and one resolution');
const listArgs=process.argv.filter(value=>value.startsWith('--case-list='));
assert(listArgs.length<=1&&(!listArgs.length||uiOnly&&!rangeArgs.length),'Exact UI list requires ui-only and cannot be combined with a range');
let selectedUiNames;
if(selectedResolutionOnly){report.selection+='@'+resolutions[0];report.wholeSuite='NOT_RUN_SELECTED_RESOLUTION';report.notRun.push('other resolution UI cases');}
const fileRead=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const sources=new Set([...nativeInputs,'tools/boot_modes_file_ui_selftest.mjs','tools/boot_modes_fixture/diskSettings.mjs','tools/boot_modes_fixture/diskApiPort.ts','tools/boot_modes_fixture/fileBrowserPorts.ts','PowerControl/settings-defaults-v1.json','tools/boot_modes_fixture/fixtures/win5-unconfigured-20261025.json']);
const pinned=new Map();const pin=p=>{const value=hash(path.join(repo,p));if(pinned.has(p))assert.equal(value,pinned.get(p),'source changed during UI round '+p);else pinned.set(p,value);sources.add(p);};const collect=a=>a.inputs.forEach(pin);
const command=async(page,action)=>{await page.evaluate(async action=>{window.__bootGamepad.command(action);if(action==='confirm'||action==='back'){await window.__bootAfterRender();await window.__bootFileAfterIO();}},action);};
const focus=async(page,locator)=>locator.evaluate(el=>window.__bootGamepad.focus(el));
const chooseButton=page=>page.getByRole('button',{name:'设为开机模式',exact:true});
const reloadButton=page=>page.getByRole('button',{name:'重新读取',exact:true});
async function assertQuietOverviewFailure(page,warnings,from,action,detail){
 await reloadButton(page).waitFor();
 assert.equal(await page.locator('.boot-panel-content').locator('.boot-error,.boot-status,.boot-boot-notice,[role="alert"],[role="status"],[aria-live]').count(),0);
 assert.equal(await reloadButton(page).evaluate(button=>!!button.previousElementSibling?.matches('.boot-current, .boot-panel-actions')),true,'Recovery belongs below the summary');
 const observed=warnings.slice(from);
 assert(observed.some(text=>text.includes(`[开机模式] ${action}：`)&&(!detail||text.includes(detail))),JSON.stringify(observed));
}
async function retryQuietOverview(page,from){
 await focus(page,from);await command(page,'nav-down');
 assert.equal(await reloadButton(page).evaluate(button=>button===document.activeElement),true,'Down must reach the recovery button');
 await command(page,'confirm');await reloadButton(page).waitFor({state:'detached'});
 await page.waitForFunction(()=>document.querySelector('.boot-panel-actions .primary')?.disabled===false);
}
async function choose(page,mode){
 // Dispatch the same consecutive directions in the page, avoiding an IPC
 // round trip per key. Selection and navigation still cross the original
 // independent on-disk no-write assertion boundary below.
 const reached=await page.evaluate(async index=>{
  const cards=document.querySelectorAll('.boot-mode-cards button');window.__bootGamepad.focus(cards[0]);
  for(let i=0;i<index;i++)window.__bootGamepad.command('nav-right');
  const reached=cards[index]===document.activeElement;
  window.__bootGamepad.command('confirm');await window.__bootAfterRender();return reached;
 },ids.indexOf(mode));assert.equal(reached,true,'mode row gamepad reachability');
 const before=fs.readFileSync(active.file,'utf8');
 const actionReached=await page.evaluate(()=>{
  const button=document.querySelector('.boot-panel-actions .primary');
  window.__bootGamepad.command('nav-down');if(button!==document.activeElement)window.__bootGamepad.command('nav-right');return button===document.activeElement;
 });assert.equal(actionReached,true,'mode -> startup action natural direction');assert.equal(fs.readFileSync(active.file,'utf8'),before,'preview selection wrote settings');
 await command(page,'confirm');
 await page.waitForFunction(()=>document.querySelector('[data-gp-modal="boot-mode-connection"]')||document.querySelector('.boot-panel-actions > button:enabled'));
 if(await page.locator('[data-gp-modal="boot-mode-connection"]').count()){
  const modal=page.locator('[data-gp-modal="boot-mode-connection"]');await focus(page,modal.getByRole('button',{name:'仍保存开机模式',exact:true}));await command(page,'confirm');await modal.waitFor({state:'detached'});
 }
 // Mode equality may already be true before committing the same mode again.
 // Wait for the real write to finish instead of reading old settings mid-commit.
 await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled&&!document.querySelector('[data-gp-modal="boot-mode-connection"]'));
}
async function editorPeek(page,mode,height){
 const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.locator('.boot-workbench').waitFor();
 assert.equal(await page.locator('.boot-workbench').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,'editor horizontal overflow');
 await page.waitForFunction(()=>[...document.querySelectorAll('.boot-workbench img')].every(image=>image.complete&&image.naturalWidth>0));
 const file=await captureBootFixturePng(page,out,height+'-'+mode+'-editor.png');report.screenshots.push(file);
 await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));const returned=await edit.evaluate(el=>el===document.activeElement),actual=await page.evaluate(()=>({tag:document.activeElement?.tagName,text:document.activeElement?.textContent?.trim().slice(0,80),className:document.activeElement?.className}));if(!returned)report.navigationFailures.push({height,mode,expected:'edit trigger',actual,rule:'B must restore focus to the reachable opener after asynchronous loading'});return {returned,actual};
}
async function editPersonaThroughUi(page,mode,persona,softwareCheck=false,expectedAutoBackend){
 const labels={disabled:'关闭',elite:'Xbox',steamdeck:'SteamDeck','dualsense-edge':'PS5'};
 const card=page.locator('.boot-mode-cards button').nth(ids.indexOf(mode));await focus(page,card);await command(page,'confirm');
 const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.locator('.boot-workbench').waitFor();
 const category=page.locator('.boot-workbench nav button').filter({hasText:'手柄控制'});await focus(page,category);await command(page,'confirm');
 const module=page.locator('[data-boot-module="input"]');
 if(mode!=='global'){const own=module.getByRole('button',{name:'单独设置',exact:true});await focus(page,own);await command(page,'confirm');}
 const pads=page.locator('[data-field="input.persona"] button');
 const navigate=async (row,target)=>{
  const index=await row.evaluateAll((els,target)=>els.findIndex(e=>e.textContent.trim()===target),target);
  assert(index>=0);
  await focus(page,row.first());
  for(let i=0;i<index;i++)await command(page,'nav-right');
  assert(await row.nth(index).evaluate(el=>el===document.activeElement),'choice unreachable: '+target);
  await command(page,'confirm');
  assert.equal(await row.nth(index).getAttribute('aria-pressed'),'true');
 };
 await navigate(pads,labels[persona]);
 const mouse=page.locator('[data-field="input.mouse"] button[aria-pressed=true]');
 const globalProfiles=()=>(({desktopMouseProfile,desktopMouseCustomProfiles})=>({desktopMouseProfile,desktopMouseCustomProfiles}))(active.read().gamepad);
 const beforeProfiles=globalProfiles();
 let mousePreset;
 if(persona!=='steamdeck'){
  if(expectedAutoBackend)assert.equal((await mouse.innerText()).trim(),'关闭');
  await command(page,'nav-down');
  assert(await page.locator('[data-policy]:focus').count(),'Down from gamepad must reach mouse');
  await command(page,'nav-up');assert(await page.locator('[data-persona]:focus').count(),'Up from mouse must return to gamepad');
  const yn=softwareCheck&&mode!=='global';
  await navigate(page.locator('[data-policy]'),yn?'开启':'自动');
  if(yn){
   await navigate(page.locator('[data-backend]:enabled'),'YMCC 鼠标');
   const preset=page.locator('[data-field="input.desktopMousePreset"] button');
   await command(page,'nav-down');assert(await preset.evaluate(el=>el===document.activeElement),'Down from mouse must reach mouse template');
   await command(page,'nav-up');assert(await page.locator('[data-backend]:focus').count(),'Up from template must return to backend');
   await command(page,'nav-down');await command(page,'confirm');await page.locator('[role="listbox"]').waitFor();
   mousePreset=mode==='xbox'?2:3;
   const positions=await page.getByRole('option').evaluateAll((nodes,preset)=>({current:nodes.findIndex(el=>el===document.activeElement),target:nodes.findIndex(el=>el.textContent.trim()===`自定义 ${preset-1}`)}),mousePreset);
   assert(positions.current>=0&&positions.target>=0,'custom mouse template is not reachable');
   for(let n=0;n<Math.abs(positions.target-positions.current);n++)await command(page,positions.target>positions.current?'nav-down':'nav-up');
   await command(page,'confirm');await page.locator('[role="listbox"]').waitFor({state:'detached'});
   assert.equal((await preset.innerText()).trim(),`自定义 ${mousePreset-1}`);
  }
 }
 const beforeRevision=active.read().extensions?.bootModes?.revision??0,save=page.locator('.boot-workbench footer button').filter({hasText:'保存配置'});await focus(page,save);await command(page,'confirm');await page.waitForFunction(revision=>window.__bootFileDocument?.revision>revision,beforeRevision);
 const saved=active.read().extensions.bootModes;assert.equal(active.a.model.resolveBootMode(saved,mode).input.persona,persona,'save replaced the chosen persona');
 if(persona!=='steamdeck'){
  assert.equal(active.a.model.resolveBootMode(saved,mode).input.mouse,mousePreset===undefined?'auto':'ymcc','save replaced the chosen mouse policy');
  if(mousePreset!==undefined){
   assert.equal(saved.scenes[mode].overrides.input.desktopMousePreset,mousePreset);
   assert.equal(active.a.model.resolveBootMode(saved,'global').input.desktopMousePreset,undefined);
   assert.deepEqual(globalProfiles(),beforeProfiles,'saving a scene changed the global mouse profiles');
  }
  if(mode==='global')assert.equal(active.read().gamepad.mouseMode,'auto','global policy was not saved to gamepad');
 }
 if(expectedAutoBackend){
  assert.equal(active.read().gamepad.mouseBackend,expectedAutoBackend);
  const receipt=await page.evaluate(()=>window.__bootFileDocument.global.input);
  for(const input of [saved.global.input,receipt])assert.deepEqual([input.mouse,input.mousePolicy,input.mouseBackend],['auto','auto',expectedAutoBackend]);
 }
 await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});
 await focus(page,edit);await command(page,'confirm');await page.locator('.boot-workbench').waitFor();await focus(page,category);await command(page,'confirm');assert.equal((await page.locator('[data-field="input.persona"] button[aria-pressed=true]').innerText()).trim(),labels[persona],'reopening reset the saved persona');
 if(expectedAutoBackend){
  assert.equal((await mouse.innerText()).trim(),'自动','reopening reset the mouse policy');
  assert.equal(await page.evaluate(()=>window.__bootFileDocument.global.input.mouseBackend),expectedAutoBackend);
 }
 await command(page,'back');
 await page.locator('.boot-workbench').waitFor({state:'detached'});
 const softwareOwner=softwareCheck?await editSoftwareOwner({page,mode,focus,command,read:active.read,ids}):null;
 const software=softwareOwner?await verifySoftwareOwner({page,mode,owner:softwareOwner,saved:active.read().extensions.bootModes,focus,command,read:active.read}):undefined;
 return {changedThroughSegments:true,savedOnce:true,reopened:true,persona,...(software?{software}:{}),...(expectedAutoBackend?{reopenedMouseBackend:expectedAutoBackend}:{})};
}
const cases=[];
for(const target of ids)cases.push({kind:'absent',source:'global',target});
for(const target of ids)cases.push({kind:'legacy',source:'global',target});
for(const target of ids){cases.push({kind:'field-win5',source:'global',target});cases.push({kind:'field-win5',source:'global',target,custom:{global:'elite',xbox:'steamdeck',steam:'disabled','xbox-steam':'elite'}[target]});}
for(const source of ids)for(const target of ids)cases.push({kind:'transition',source,target});
for(const target of ids)cases.push({kind:'custom',source:'global',target,custom:{global:'elite',xbox:'disabled',steam:'steamdeck','xbox-steam':'dualsense-edge'}[target]});
for(const target of ids)cases.push({kind:'preparation-retry',source:'global',target});
for(const target of ids)cases.push({kind:'fault',source:'global',target,fault:'malformed-module'});
for(const fault of ['write-failure','corrupt-backup','corrupt-no-backup','future-schema'])cases.push({kind:'fault',source:'global',target:'xbox-steam',fault});
for(const [oldMouseBackend,expectedAutoBackend] of [['steam','ymcc'],['joyxoff','joyxoff']])cases.push({kind:'auto-from-'+oldMouseBackend,source:'global',target:'global',custom:'disabled',oldMouseBackend,expectedAutoBackend});
if(softwareOwnerOnly){const selected=cases.filter(row=>row.kind==='custom');assert.equal(selected.length,4);cases.splice(0,cases.length,...selected);}
if(legacyOriginOnly){const selected=cases.filter(row=>row.kind==='transition'&&row.target==='global');assert.equal(selected.length,4);cases.splice(0,cases.length,...selected);}
if(rangeArgs.length||listArgs.length){
 const names=resolutions.flatMap(height=>cases.map(c=>height+'-'+c.kind+'-'+c.source+'-to-'+c.target+(c.fault?'-'+c.fault:'')+(c.kind==='field-win5'&&c.custom?'-custom-'+c.custom:'')));
 if(listArgs.length){
  const requested=listArgs[0].slice('--case-list='.length).split(',');
  assert(new Set(requested).size===requested.length&&requested.every(name=>names.includes(name)),'Unknown or duplicate original UI case');
  selectedUiNames=names.filter(name=>requested.includes(name));report.selection+=':list';
 }else{
  const first=rangeFrom===undefined?0:names.indexOf(rangeFrom),last=rangeThrough===undefined?names.length-1:names.indexOf(rangeThrough);
  assert(first>=0&&last>=first,'Unknown, empty or reversed original UI case range');selectedUiNames=names.slice(first,last+1);report.selection+=':range:'+selectedUiNames[0]+'..'+selectedUiNames.at(-1);
 }
 report.selectedUiCaseNames=selectedUiNames;report.wholeSuite='NOT_RUN_EXACT_SELECTION';report.notRun.push('original UI cases outside explicit selection');
}
let touchBridge,ownedStorage;
const reportName='boot-modes-file-ui.json';
reserveBootFixtureReport(out,reportName,'Boot Modes file UI',{schema:1,suite:report.suite,selection:report.selection},[progressName,'boot-runtime.mjs','native','ui','files'],{screenshots:true});
fs.closeSync(fs.openSync(progressFile,'wx'));
try{
 sources.add('tools/boot_modes_fixture/softwareOwnerUi.mjs');sources.add('tools/boot_modes_fixture/legacyOriginUi.mjs');
 for(const p of ['tools/boot_modes_fixture/touchProfilesNative.mjs','tools/boot_modes_fixture/touchProfilesFileCases.mjs'])sources.add(p);
 progress('native-prepare-start');
 for(const p of sources)pin(p);
 if(process.argv.includes('--owned-native-reuse')){
  const provider=globalThis.__bootFileUiNativeProvider;assert.equal(typeof provider,'function','Explicit UI native reuse requires the owned native provider');
  const prepared=await provider(out);assert(prepared?.native&&typeof prepared.native.invoke==='function'&&typeof prepared.native.close==='function','Invalid UI owned native provider');
  report.storageWorkspace=path.resolve(prepared.native.root);native=prepared.native;
  fs.mkdirSync(out+'/native',{recursive:true});fs.copyFileSync(prepared.touchSource,out+'/native/touch-source.json',fs.constants.COPYFILE_EXCL);
 }else{
  ownedStorage=createBootFileScratch();report.storageWorkspace=ownedStorage.root;native=prepareDiskSettings(out+'/native',{storageRoot:ownedStorage.root,tempRoot:ownedStorage.root,touchProfiles:true,touchProfilePreparation});
 }
 progress('native-prepare-end');
 for(const row of JSON.parse(fs.readFileSync(out+'/native/touch-source.json','utf8')).headers)pin(row.path);
 report.touchProfileCoverage=boundedUiOnly||nativeFileOnly?[]:await runTouchProfilesFileCases(native,out,report.assertions);
 const seedRuntime=await runtimeBundle(out,{inMemory:!keepBundles}),seed=await seedRuntime.boot.captureBootModeSnapshot();collect(seedRuntime);
 if(!boundedUiOnly){
 // Native runs before the renderer on a real launch. Deliberately keep the
 // materialized cache stale; choosing/saving through the new UI first would
 // hide the v1 upgrade defect this boundary must exercise.
 const nativeEvidence=(disk,directory)=>{
  const receipt=disk.flush();
  return receipt?{fileEvidence:{directory,...receipt}}:{};
 };
 const upgradeRows=[];
 for(const mode of ids)for(const version of [1,2])for(const custom of [false,true]){
  const name=`native-first-${mode}-v${version}-${custom?'custom':'factory'}`;
  const disk=await createDiskRuntime(out+'/'+name,native,{compactEvidence,storageDirectory:path.join(report.storageWorkspace,name),moduleDirectory:out+'/runtime-module'});collect(disk.a);
  const value=fileRead(repo+'/PowerControl/settings-defaults-v1.json'),document=seedRuntime.model.createBootModeDocument(seed);
  document.boot=mode;document.bootEnabled=true;document.controllerDefaultsVersion=version;
  if(mode!=='global')document.scenes[mode].overrides.input={persona:'steamdeck',mouse:'steamdeck',outputTarget:{persona:'steamdeck',buttonMappingEnabled:true},...(custom?{mouse:'off'}:{})};
  else if(custom)document.global.input={...document.global.input,persona:'dualsense-edge'};
  value.extensions={...value.extensions,bootModes:document,bootModesAppliedBoot:'fixture-windows-boot-1'};
  value.input={...value.input,revision:7,startupAppliedBoot:'fixture-windows-boot-1',startupAppliedSession:'old-native-process',outputTarget:{...value.input.outputTarget,persona:'elite'}};
  const normalized=seedRuntime.model.normalizeBootModeDocument(document,seed),expected=seedRuntime.model.resolveBootMode(normalized,mode).input.persona;
  value.startupDesired={...value.startupDesired,virtualGamepadPersona:expected==='disabled'?'steamdeck':'disabled',gyroPreset:'off'};
  disk.writeRaw(value);
  const first=await disk.startup('fixture-windows-boot-2','native-before-renderer');assert.equal(first.ok,true,name);
  const committed=JSON.parse(first.content);assert.equal(committed.input.outputTarget.persona,expected,name+' native picked an obsolete cache/factory default');assert.equal(committed.startupDesired.virtualGamepadPersona,expected,name+' startup cache not reconciled');
  const expectedDocument=structuredClone(document);delete expectedDocument.global.controller; // Existing native retirement of the old shortcut snapshot.
  assert.deepEqual(committed.extensions.bootModes,expectedDocument,name+' native must not partially stamp the renderer touch migration');
  const context=await disk.a.boot.loadBootModes({editorOnly:true});assert.equal(disk.a.model.resolveBootMode(context.document,mode).input.persona,expected,name+' renderer disagrees with native');
  const sameBootInput={...committed.input,revision:committed.input.revision+1,outputTarget:{...committed.input.outputTarget,persona:'elite'}};disk.writeRaw({...committed,input:sameBootInput});
  const reopened=JSON.parse((await disk.startup('fixture-windows-boot-2','reopen-in-same-boot')).content);assert.equal(reopened.input.outputTarget.persona,'disabled',name+' same-boot restart inherited a live controller');
  upgradeRows.push({...nativeEvidence(disk,name),mode,version,custom,expected,nativeBeforeRenderer:true,staleCacheReconciled:true,sameBootOutputOff:true});
 }
 report.assertions.push({name:'native-first v1/v2 migration agrees with renderer and preserves custom/follow-global intent',pass:true,evidence:upgradeRows});
 const invalidInputRows=[];
 for(const mode of ids)for(const fault of ['future-boot-schema','persona-type','motion-type','scene-type','boot-switch-type','preparation-status','preparation-status-array','preparation-state-array','preparation-missing-step','preparation-incomplete','preparation-observation']){
  const name='native-invalid-'+mode+'-'+fault,disk=await createDiskRuntime(out+'/'+name,native,{compactEvidence,storageDirectory:path.join(report.storageWorkspace,name),moduleDirectory:out+'/runtime-module'});collect(disk.a);
  const document=seedRuntime.model.createBootModeDocument(seed);document.boot=mode;document.bootEnabled=true;
  if(fault==='future-boot-schema')document.schema=99;
  else if(fault==='boot-switch-type')document.bootEnabled='yes';
  else if(fault==='scene-type')document.scenes=[];
  else if(fault.startsWith('preparation-')){
   const steps=Object.fromEntries(['legacyMouse','windows','steam','audioStartup','frameStartup'].map(step=>[step,{state:mode==='global'&&step!=='steam'?'skipped':'waiting'}]));
   document.preparation={schema:1,mode,enabled:true,revision:document.revision,observedBoot:null,status:'preparing',steps};
   if(fault==='preparation-status')document.preparation.status='unknown';
   if(fault==='preparation-status-array')document.preparation.status=['preparing'];
   if(fault==='preparation-state-array')steps.steam.state=['waiting'];
   if(fault==='preparation-missing-step')delete steps.steam;
   if(fault==='preparation-incomplete')document.preparation.status='prepared';
   if(fault==='preparation-observation')steps.steam={state:'confirmed',observed:{enabled:true}};
  }
  else{const snapshot=mode==='global'?document.global:document.scenes[mode].overrides;snapshot[fault==='persona-type'?'input':'gyro']=fault==='persona-type'?{persona:{bad:true}}:{motion:[]};}
  const value=fileRead(repo+'/PowerControl/settings-defaults-v1.json');value.extensions={...value.extensions,bootModes:document};value.startupDesired={...value.startupDesired,virtualGamepadPersona:'steamdeck'};disk.writeRaw(value);const before=fs.readFileSync(disk.file,'utf8');
  if(fault.startsWith('preparation-'))await assert.rejects(disk.a.boot.loadBootModes({overviewOnly:true}),/开机准备回执无效/);
  await assert.rejects(disk.startup('fixture-next-boot','fixture-new-session'),/boot-mode-startup-data-invalid/);assert.equal(fs.readFileSync(disk.file,'utf8'),before,'native invalid intent changed the source');invalidInputRows.push({mode,fault,sourcePreserved:true,oldCacheNotApplied:true,...nativeEvidence(disk,name)});
 }
 report.assertions.push({name:'native startup rejects malformed/future boot input instead of applying stale startupDesired',pass:true,evidence:invalidInputRows});
 const transactionRows=[];
 for(const mode of ids)for(const fault of ['concurrent-before-commit','commit-ack-lost']){
  const name='transaction-'+mode+'-'+fault,disk=await createDiskRuntime(out+'/'+name,native,{compactEvidence,storageDirectory:path.join(report.storageWorkspace,name),moduleDirectory:out+'/runtime-module'});collect(disk.a);
  const value=fileRead(repo+'/PowerControl/settings-defaults-v1.json'),document=seedRuntime.model.createBootModeDocument(seed);value.extensions={...value.extensions,bootModes:document};disk.writeRaw(value);
  const loaded=await disk.a.boot.loadBootModes({overviewOnly:true}),draft=loaded.document;
  const config=mode==='global'?draft.global:(draft.scenes[mode].overrides);config.display={brightness:22};
  if(fault==='concurrent-before-commit'){
   disk.faults.holdWrite=true;const pending=disk.a.boot.saveBootModes(draft);const settled=pending.then(value=>({value}),error=>({error:String(error)}));
   for(let attempt=0;attempt<300&&!disk.faults.releaseWrite;attempt++)await new Promise(resolve=>setTimeout(resolve,1));assert(disk.faults.releaseWrite,'save did not reach isolated pre-commit boundary');
   const newer=disk.read();newer.extensions.bootModes.revision+=5;newer.extensions.bootModes.boot='xbox';const own=mode==='global'?newer.extensions.bootModes.global:newer.extensions.bootModes.scenes[mode].overrides;own.display={brightness:47};newer.concurrentOwner={keep:true};disk.writeRaw(newer);const bytes=fs.readFileSync(disk.file,'utf8'),files=fs.readdirSync(disk.config);
   disk.faults.releaseWrite();const result=await settled;assert(result.error,'stale save was accepted');assert.equal(fs.readFileSync(disk.file,'utf8'),bytes,'concurrent settings overwritten');assert.deepEqual(fs.readdirSync(disk.config),files,'rejected transaction rotated backups');
  }else{
   disk.faults.dropWriteAck=true;await assert.rejects(disk.a.boot.saveBootModes(draft),/acknowledgement lost/);assert.equal(disk.a.repository.getSettingsRecoveryState().status,'runtime-fallback');
   const onDisk=disk.read().extensions.bootModes;assert.equal(onDisk.revision,draft.revision+1);assert.equal(disk.a.model.resolveBootMode(onDisk,mode).display.brightness,22);
   const reopened=await disk.a.boot.loadBootModes({overviewOnly:true});assert.equal(reopened.document.revision,onDisk.revision);assert.equal(disk.a.repository.getSettingsRecoveryState().status,'ready');const revised=reopened.document;const own=mode==='global'?revised.global:revised.scenes[mode].overrides;own.display={brightness:23};await disk.a.boot.saveBootModes(revised);assert.equal(disk.a.model.resolveBootMode(disk.read().extensions.bootModes,mode).display.brightness,23);
  }
  transactionRows.push({mode,fault,pass:true,templatesIsolated:true,noLiveApply:true,...nativeEvidence(disk,name)});
 }
 report.assertions.push({name:'four modes reject stale atomic writes and recover after a committed acknowledgement is lost',pass:true,evidence:transactionRows});
 }
 if(!nativeFileOnly){
 progress('ui-build-start');
 const ui=out+'/ui';
 if(keepBundles)fs.mkdirSync(ui);
 const built=await buildBrowser(ui,seed,{bootBridgePath:fixture+'/fileBrowserPorts.ts',inMemory:!keepBundles});
 for(const p of built.inputs)pin(p);
 report.generated=built.generated;
 progress('ui-build-end');
 report.timing.buildMs=performance.now()-started;
 server=bootPageServer(built,name=>pin(name));
 await listenBootFixture(server);const origin='http://127.0.0.1:'+server.address().port;
 browserRun=await launchWorkspaceBootBrowser();browser=browserRun.browser;
 uiResolutionLoop: for(const height of resolutions){
  const page=await browser.newPage({viewport:{width:1280,height}});page.setDefaultTimeout(2500);page.on('pageerror',e=>report.pageErrors.push({height,error:e.message}));
  const warnings=[];page.on('console',msg=>{if(msg.type()==='warning'&&msg.text().startsWith('[开机模式]'))warnings.push(msg.text());});
  // The real Vue panel and boot bridge share opaque object identity. This
  // isolated browser/Node transport must round-trip only issued source tokens.
  const initialSources=new WeakMap();let initialSourceSequence=0;
  await page.exposeFunction('__bootFileBackend',async(operation,args)=>{
   const began=performance.now(),allowed=['loadBootModes','saveBootModes','chooseBootMode','readBootModeSupport','bootModeConnections','addBootSharedApplication'];
   assert(allowed.includes(operation),'forbidden UI call '+operation);active.bind();
   let scope=initialSources.get(active);if(!scope){scope={tokens:new Map()};initialSources.set(active,scope);}
   if(operation==='saveBootModes'||operation==='chooseBootMode'){
    const index=operation==='saveBootModes'?2:3,wire=args[index];
    if(wire!==undefined){assert(wire&&Object.keys(wire).length===1&&Number.isSafeInteger(wire.fixtureInitialSource),'Unknown fixture source token');
     assert(scope.tokens.has(wire.fixtureInitialSource),'Foreign/unissued fixture source token');args[index]=scope.tokens.get(wire.fixtureInitialSource);}
   }
   const {a}=active;
   const request=(async()=>{
    // The standalone panel omits App.vue, which owns the Ready subscription.
    const stop=['chooseBootMode','bootModeConnections'].includes(operation)?await a.ports.startAppPowerWatch():undefined;
    try{return await a.boot[operation](...args);}finally{stop?.();}
   })();backendTasks.add(request);
   let outcome='rejected';
   try{const value=await request;outcome='resolved';
    if(operation==='loadBootModes'&&value.initialSource){const id=++initialSourceSequence;scope.tokens.set(id,value.initialSource);return {...structuredClone(value),initialSource:{fixtureInitialSource:id}};}
    return structuredClone(value);
   }finally{backendTasks.delete(request);uiCalls.push({operation,outcome,elapsedMs:performance.now()-began});}
  });
  await page.route('**/*',async route=>{if(route.request().url().startsWith(origin+'/')||route.request().url().startsWith('data:'))await route.continue();else{report.networkRejected.push(route.request().url());await route.abort();}});
  for(let index=0;index<cases.length;index++){
   const c=cases[index],name=height+'-'+c.kind+'-'+c.source+'-to-'+c.target+(c.fault?'-'+c.fault:'')+(c.kind==='field-win5'&&c.custom?'-custom-'+c.custom:''),dir=out+'/files/'+name;let next;
   if(selectedUiNames&&!selectedUiNames.includes(name))continue;
   const steamTarget=c.target==='steam'||c.target==='xbox-steam';
   const entry={name,height,...c,pass:false};let began=performance.now();
   const firstWarning=warnings.length;
   const firstUiCall=uiCalls.length;progress('ui-case-start',{name});
   try{
    active=undefined;
    active=await createDiskRuntime(dir,native,{compactEvidence,storageDirectory:path.join(report.storageWorkspace,height+'-'+String(index).padStart(2,'0')),moduleDirectory:out+'/runtime-module'});collect(active.a);const defaults=JSON.parse(fs.readFileSync(repo+'/PowerControl/settings-defaults-v1.json','utf8'));
    if(c.kind==='field-win5')active.writeRaw(JSON.parse(fs.readFileSync(repo+'/tools/boot_modes_fixture/fixtures/win5-unconfigured-20261025.json','utf8')));
    else if(c.kind==='legacy')active.writeRaw({schemaVersion:1,input:{revision:7,outputTarget:{persona:'disabled',buttonMappingEnabled:false},startupAppliedSession:'legacy-native-process'},startupDesired:{virtualGamepadPersona:'disabled'},future:{sentinel:'keep'}});
    else if(c.kind!=='absent'){
     defaults.future={sentinel:'keep'};
     if(c.oldMouseBackend)Object.assign(defaults.gamepad,{mouseMode:'off',mouseBackend:c.oldMouseBackend});
     active.writeRaw(defaults);
    }
    entry.fileExistedBeforeRead=fs.existsSync(active.file);
    if(c.fault==='corrupt-no-backup'||c.fault==='future-schema'){
     const original=c.fault==='corrupt-no-backup'?'{broken-original':JSON.stringify({...defaults,schemaVersion:99});active.writeRaw(original);await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
     if(c.fault==='future-schema'){
      await assertQuietOverviewFailure(page,warnings,firstWarning,'读取未完成');assert.equal(fs.readFileSync(active.file,'utf8'),original,'unsupported original overwritten');assert.equal(await chooseButton(page).isEnabled(),false);entry.readRejected=true;
     }else{
      await chooseButton(page).waitFor();await page.waitForFunction(()=>window.__bootFileDocument!==undefined);assert.equal(await chooseButton(page).isEnabled(),true);
      const archives=fs.readdirSync(active.config).filter(name=>name.startsWith('yeman-settings.json.')&&fs.readFileSync(path.join(active.config,name),'utf8')===original);assert(archives.length>0,'recovered corrupt original has no byte-identical archive');entry.originalArchives=archives;
      assert.equal(active.a.repository.getSettingsRecoveryState().status,'ready');assert.equal(active.a.repository.getSettingsRecoveryState().persisted,true);assert.equal(active.read().extensions?.bootModesAppliedBoot,undefined,'recovery claimed boot startup');entry.safeRecoveryPersisted=true;
     }
     entry.pass=true;entry.invalidFilePreserved=true;entry.noStartupCommit=true;report.assertions.push(entry);continue;
    }
    if(c.fault==='malformed-module'){
     const document=active.a.model.createBootModeDocument(seed);document.boot=c.target;document.bootEnabled=true;
     const snapshot=c.target==='global'?document.global:(document.scenes[c.target].overrides);snapshot.softwareLaunch={paths:{bad:'not-a-list'}};
     const value={...defaults,extensions:{...defaults.extensions,bootModes:document}},original=JSON.stringify(value);active.writeRaw(original);await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await assertQuietOverviewFailure(page,warnings,firstWarning,'读取未完成','softwareLaunch.paths');assert.equal(await chooseButton(page).isEnabled(),false);
     const normalized=active.read();assert.deepEqual(normalized.extensions.bootModes,value.extensions.bootModes,'bad mode intent overwritten');assert.equal(normalized.extensions.bootModesAppliedBoot,undefined);
     const before=fs.readFileSync(active.file,'utf8');await assert.rejects(active.a.boot.chooseBootMode(c.target,document),/数据格式异常/);assert.equal(fs.readFileSync(active.file,'utf8'),before);
     snapshot.softwareLaunch={paths:[],timing:'scene',delay:0};active.writeRaw({...normalized,extensions:{...normalized.extensions,bootModes:document}});await retryQuietOverview(page,page.locator('.boot-mode-cards button').first());assert.equal(await chooseButton(page).isEnabled(),true);
     entry.pass=true;entry.badIntentPreserved=true;entry.retryRecoveredWithoutRemount=true;entry.noStartupCommit=true;report.assertions.push(entry);continue;
    }
    if(c.fault==='corrupt-backup'){fs.writeFileSync(active.file+'.bak',JSON.stringify(defaults));active.writeRaw('{broken-recoverable');}
    const loaded=await active.a.repository.loadSettings();Object.assign(active.a.ports.settings,loaded);
    if(c.kind==='transition'){
     if(steamTarget){
      // The real factory profile is already Steam keys; start from a stored
      // OFF so these transitions must actually commit the new scene value.
      const bank=await native.invoke(active.file,{operation:'touchDefaults'});
      bank.profiles.disabled.standaloneSpecialMode='off';
      active.writeRaw({...active.read(),screenTouchpads:bank});
      active.a.ports.state.touch=structuredClone(bank.profiles);
     }
     const document=active.a.model.createBootModeDocument(await active.a.boot.captureBootModeSnapshot());document.current=c.source;document.boot=c.source;document.bootEnabled=true;
     if(c.kind==='transition'&&!legacyOriginOnly){
      const mouse={mouseMode:'auto',mouseBackend:'ymcc'};
      await active.a.repository.updateSettings(s=>{Object.assign(s.gamepad,mouse);});
      Object.assign(document.global.input,{mouse:'auto',mousePolicy:mouse.mouseMode,mouseBackend:mouse.mouseBackend});
      entry.globalMouseBeforeSelection=mouse;
     }
     const originalPerformance=structuredClone(legacyOriginOnly?seed.performance:document.global.performance);
     if(legacyOriginOnly){if(c.source!=='global'){const own=structuredClone(originalPerformance);own.controls.ac.tdpCeiling=55;own.schedule.controls.ac.tdpCeiling=55;document.scenes[c.source].overrides.performance=own;}delete document.global.performance;entry.legacyGlobalMissing=true;}
     if(c.custom){const module=c.target==='global'?document.global.input:(document.scenes[c.target].overrides.input??={});Object.assign(module,{persona:c.custom,mouse:c.custom==='steamdeck'?'steamdeck':'off',outputTarget:{...document.global.input.outputTarget,persona:c.custom,buttonMappingEnabled:c.custom!=='disabled'}});}
     if(c.source==='xbox-steam'&&c.target==='global'){delete document.global.input.ownership;delete document.global.input.outputTarget.descriptorHash;entry.savedOptionalFieldsAbsent=true;}
     if(c.source==='xbox-steam'&&c.target==='xbox-steam'){document.scenes[c.source].overrides.controller={name:'Own mode rules',rules:[{id:'own-mode-shortcut',origin:'custom',enabled:true,inputs:[],actionId:'keyboard.key',params:{key:'F10'}}]};entry.ownShortcuts=true;}
     entry.templatesBeforeSelection={global:structuredClone(document.global),scenes:structuredClone(document.scenes)};
     const current=active.a.model.resolveBootMode(legacyOriginOnly?active.a.model.normalizeBootModeDocument(document,seed):document,c.source);document.activeSnapshot=current;const globalControllerRules=[{id:'ordinary-global-rule',origin:'custom',enabled:true,inputs:[],actionId:'keyboard.key',params:{key:'F8'}}];
     await active.a.repository.updateSettings(s=>{s.extensions={...s.extensions,bootModes:document,bootModesAppliedBoot:'fixture-windows-boot-1'};s.input.outputTarget={...s.input.outputTarget,...current.input.outputTarget,persona:current.input.persona};s.input.buttonMapping.rules={...s.input.buttonMapping.rules,shortcutRules:globalControllerRules,shortcutRulesInitialized:true};s.input.startupObservedBoot='fixture-windows-boot-1';s.input.bootModeShortcuts=entry.ownShortcuts?{schema:1,mode:c.source,boot:'fixture-windows-boot-1',rules:document.scenes[c.source].overrides.controller.rules}:null;s.input.startupAppliedBoot='fixture-windows-boot-1';s.startupDesired.virtualGamepadPersona='disabled';if(legacyOriginOnly){s.performanceSchedule=structuredClone(originalPerformance.schedule);s.performanceSchedule.controls.ac.tdpCeiling=49;}});
     const globalNewRule={...globalControllerRules[0],id:'saved-global-after-mode-start',origin:'custom',enabled:true};
     const ordinary=await active.a.repository.loadSettings(),globalPatch={buttonMapping:{rules:{schemaVersion:2,closure:'UNENCLOSED',shortcutRules:[...globalControllerRules,globalNewRule]}}};
     const originalBytes=fs.readFileSync(active.file,'utf8');const rejected=await active.a.repository.compareAndSwapInputSettings(ordinary.input.revision+1,globalPatch,undefined,{globalShortcuts:true});assert.equal(rejected.ok,false);assert.equal(fs.readFileSync(active.file,'utf8'),originalBytes,'failed shortcut save changed the file');
     const committed=await active.a.repository.compareAndSwapInputSettings(ordinary.input.revision,globalPatch,undefined,{globalShortcuts:true});assert.equal(committed.ok,true);assert(committed.globalShortcutRules.shortcutRules.some(r=>r.id===globalNewRule.id));assert(committed.value.buttonMapping.rules.shortcutRules.some(r=>r.id===globalNewRule.id));const nativeCurrent=await native.invoke(active.file,{operation:'shortcutRules'});assert.equal(nativeCurrent.rules.some(r=>r.id===globalNewRule.id),true);assert.equal(Object.hasOwn(active.read().extensions.bootModes.global,'controller'),false);assert.equal(active.read().extensions.bootModeGlobalShortcutsBackup,undefined);entry.retiredModeControllerParametersRemoved=true;
     Object.assign(document,(await active.a.repository.loadSettings()).extensions.bootModes);const templateView=legacyOriginOnly?active.a.model.normalizeBootModeDocument(document,seed):document;entry.sharedShortcutSaved=globalNewRule.id;entry.templatesBeforeSelection={global:structuredClone(templateView.global),scenes:structuredClone(templateView.scenes)};
     if(entry.ownShortcuts){const nativeInput=structuredClone(committed.value);for(const boot of ['another-windows-boot','fixture-windows-boot-1'])for(const rules of [[],[{id:'mode-only',enabled:true}]]){nativeInput.startupObservedBoot=boot;nativeInput.bootModeShortcuts={schema:1,mode:'xbox-steam',boot,rules};assert((await native.invoke(active.file,{operation:'shortcutRules',input:nativeInput})).rules.some(r=>r.id===globalNewRule.id),'retired mode override must always use global rules');}entry.nativeStaleEmptyAndInvalidRulesVerified=true;}
     if(c.target==='global'){
      entry.savedTemplatesBeforeLiveEdit={global:structuredClone(templateView.global),scenes:structuredClone(templateView.scenes)};
      // Ordinary controller-page edit after a preset exists. It changes current
      // input only, and must never become mode 1's next-boot intent on editor open.
      await active.a.repository.updateSettings(s=>{s.input.outputTarget={...s.input.outputTarget,persona:'steamdeck',buttonMappingEnabled:true};s.input.revision++;if(legacyOriginOnly)s.gamepad.mouseMode='on';});
      if(legacyOriginOnly){
       const persisted=active.read(),input=persisted.extensions.bootModes.global.input;
       assert.deepEqual([persisted.gamepad.mouseMode,persisted.gamepad.mouseBackend],['on','ymcc']);
       entry.storedMouseBeforeOpen=[input.mouse,input.mousePolicy,input.mouseBackend];
       entry.globalMouseBeforeSelection={mouseMode:'on',mouseBackend:'ymcc'};
       // The global mouse preference belongs to gamepad, not the legacy scene.
       for(const view of [entry.savedTemplatesBeforeLiveEdit,entry.templatesBeforeSelection]){
        Object.assign(view.global.input,{mouse:'ymcc',mouseBackend:'ymcc',mousePolicy:'on'});
       }
      }
      entry.liveEditedPersona='steamdeck';
     }
     Object.assign(active.a.ports.settings,await active.a.repository.loadSettings());
    }
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>!document.querySelector('.boot-panel-actions button')?.disabled&&!!window.__bootFileDocument);
    const before=active.read(),currentPersona=before.input.outputTarget.persona;entry.currentPersonaBefore=currentPersona;entry.homeBefore=active.a.ports.state.homeApp;entry.xboxFlagBefore=active.a.ports.state.xbox;
    if(c.kind==='field-win5'){assert.equal(before.extensions?.bootModes,undefined);assert.equal(before.startupDesired.virtualGamepadPersona,'disabled');entry.fieldState='boot marker exists without boot-mode document; legacy preference off';}
    if(c.kind==='absent'){
     const card=page.locator('.boot-mode-cards button').nth(ids.indexOf(c.target));await focus(page,card);await command(page,'confirm');entry.editorReturn=await editorPeek(page,c.target,height);assert.equal(await page.evaluate(()=>window.__bootFileCalls.includes('saveBootModes')),false);
    }
    if(c.kind==='transition'&&c.target==='global'){
     await focus(page,page.locator('.boot-mode-cards button').nth(0));await command(page,'confirm');
     const edit=page.getByRole('button',{name:'编辑配置',exact:true});await focus(page,edit);await command(page,'confirm');await page.locator('.boot-workbench').waitFor();
     const category=page.locator('[data-boot-category="input"]');await focus(page,category);await command(page,'confirm');
     assert.equal((await page.locator('[data-field="input.persona"] button[aria-pressed=true]').innerText()).trim(),'关闭','mode 1 editor imported the running SteamDeck persona');
     const loadedTemplates=await page.evaluate(()=>{const global=structuredClone(window.__bootFileDocument.global);delete global.controller;return {global,scenes:window.__bootFileDocument.scenes};});assert.deepEqual(loadedTemplates,entry.savedTemplatesBeforeLiveEdit,'opening the editor imported live settings into a saved preset');
     if(legacyOriginOnly){
      const stored=active.read().extensions.bootModes.global.input;
      assert.deepEqual([stored.mouse,stored.mousePolicy,stored.mouseBackend],entry.storedMouseBeforeOpen,'Opening the editor rewrote the legacy mouse preset');
      entry.unresolvedEditor=await inspectLegacyOrigin({page,focus,command,read:active.read});
     }
     await command(page,'back');await page.locator('.boot-workbench').waitFor({state:'detached'});entry.editorPreservedDefaultOff=true;
    }
    if(c.kind==='custom'||c.kind==='field-win5'&&c.custom||c.expectedAutoBackend){
     const stopPower=c.kind==='custom'?await active.a.ports.startAppPowerWatch():undefined;
     try{entry.realEdit=await editPersonaThroughUi(page,c.target,c.custom,c.kind==='custom',c.expectedAutoBackend);}
     finally{stopPower?.();}
     if(c.kind==='custom')await active.a.repository.updateSettings(s=>{s.extensions.bootModes.futureMetadata={provider:'fixture-peer',entries:[null,{keep:false}]};});
     const actualSettings=await active.a.repository.loadSettings(),staleContext={input:structuredClone(actualSettings.input),extensions:structuredClone(actualSettings.extensions)};staleContext.input.revision++;
     const mouseBefore=JSON.stringify(active.a.ports.state.mouse),refused=await active.a.ports.setMouseModeEnabled(false,staleContext);
     assert(refused.ok===false&&refused.superseded===true&&refused.reason==='boot_request_expired','Authoritative file mirror must still reject a stale context');assert.equal(JSON.stringify(active.a.ports.state.mouse),mouseBefore,'Expired fixture owner changed mouse state');entry.expiredMouseContextRejected=true;
    }
    entry.editorSavesBeforeSelection=await page.evaluate(()=>window.__bootFileCalls.filter(op=>op==='saveBootModes').length);const requested=await page.evaluate(()=>window.__bootFileDocument);entry.requestedPersona=active.a.model.resolveBootMode(requested,c.target).input.persona;
    if(c.fault==='write-failure')active.faults.failWrite=true;
    if(c.kind==='preparation-retry')active.a.ports.faults['startup.steam']=1;
    await choose(page,c.target);
    if(c.kind==='preparation-retry'){
     const partial=active.read(),document=partial.extensions.bootModes,receipt=document.preparation;
     assert.equal(document.boot,c.target);assert.equal(document.bootEnabled,true);assert.equal(document.current,c.source);
     assert.equal(partial.input.outputTarget.persona,currentPersona);
     assert.equal(receipt.status,'partial');assert.equal(receipt.revision,document.revision);
     assert.equal(receipt.steps.steam.state,'failed');assert.match(document.bootNotice,/injected:startup\.steam/);
     assert.deepEqual(await page.evaluate(()=>window.__bootFileDocument.preparation),receipt);
     assert.deepEqual((await active.a.boot.loadBootModes({overviewOnly:true})).document.preparation,receipt);
     active.capture('partial-preparation-settings.json');
     await choose(page,c.target);
     const retried=active.read().extensions.bootModes;
     assert.equal(retried.revision,document.revision+1);assert.equal(retried.preparation.status,'prepared');
     assert.equal(retried.preparation.revision,retried.revision);assert.equal(retried.preparation.steps.steam.state,'confirmed');
     assert.equal(retried.bootNotice,undefined);
     entry.preparationRetry={partialRevision:document.revision,preparedRevision:retried.revision,failedStep:'steam'};
    }
    if(c.fault==='write-failure'){
     await assertQuietOverviewFailure(page,warnings,firstWarning,'保存开机模式未完成');assert.equal(active.read().extensions?.bootModes?.bootEnabled??false,before.extensions?.bootModes?.bootEnabled??false,'failed commit changed startup state');assert.equal(await chooseButton(page).isEnabled(),true);
     const beforeLostAck=warnings.length;active.faults.dropWriteAck=true;await choose(page,c.target);await assertQuietOverviewFailure(page,warnings,beforeLostAck,'保存开机模式未完成','acknowledgement lost');assert.equal(active.read().extensions.bootModes.boot,c.target);assert.equal(active.a.ports.calls.some(call=>call.op==='startup.xbox'),false,'unconfirmed commit prepared OS startup');
     await retryQuietOverview(page,chooseButton(page));assert.equal(await chooseButton(page).isEnabled(),true);await choose(page,c.target);entry.lostAckRecoveredThroughUi=true;
    }
    await page.waitForFunction(mode=>window.__bootFileDocument?.boot===mode&&window.__bootFileDocument?.bootEnabled,c.target);
    const selected=active.read();assert.equal(selected.extensions.bootModes.boot,c.target);assert.equal(selected.extensions.bootModes.bootEnabled,true);assert.equal(selected.input.outputTarget.persona,currentPersona,'selection hot-applied the controller');assert.equal(selected.extensions.bootModes.current,before.extensions?.bootModes?.current||'global');assert.equal(await page.evaluate(()=>window.__bootFileCalls.filter(op=>op==='saveBootModes').length),entry.editorSavesBeforeSelection,'selection performed an extra editor save');
    if(c.kind==='custom')assert.deepEqual(selected.extensions.bootModes.futureMetadata,{provider:'fixture-peer',entries:[null,{keep:false}]},'next-boot selection discarded mode metadata');
    const expectedHome=c.target==='global'?entry.homeBefore:c.target==='xbox'||c.target==='xbox-steam'?'Microsoft.GamingApp_8wekyb3d8bbwe!Microsoft.Xbox.App':'';assert.equal(active.a.ports.state.homeApp,expectedHome,'Windows home must be prepared immediately before the simulated reboot');assert.equal(active.a.ports.state.xbox,c.target==='global'?entry.xboxFlagBefore:c.target==='xbox'||c.target==='xbox-steam');assert.equal(active.a.ports.state.steam,c.target==='steam'||c.target==='xbox-steam','advanced .earlystart must be OFF for modes 1/2 and ON for 3/4');assert.equal(active.a.ports.state.earlyCommand.length>0,c.target==='steam'||c.target==='xbox-steam');entry.advancedStartup=active.a.ports.state.steam;entry.immediateHome=active.a.ports.state.homeApp;entry.immediateXboxFlag=active.a.ports.state.xbox;
    entry.savedPersona=selected.startupDesired.virtualGamepadPersona;entry.summary=await page.locator('.boot-current').innerText();active.capture('selected-settings.json');
    const expected=c.custom??entry.requestedPersona;
    if(c.kind==='field-win5'){const expectedField=c.custom??'disabled';assert.equal(expected,expectedField,'Win5 defaults/custom intent must follow the independent four-mode contract');}
    assert.equal(entry.savedPersona,expected,'intent differs from configured/global scene');
    if(entry.editorPreservedDefaultOff){assert.equal(entry.savedPersona,'disabled');assert.equal(selected.input.outputTarget.persona,'steamdeck','returning mode 1 must not hot-apply input');assert.deepEqual({global:selected.extensions.bootModes.global,scenes:selected.extensions.bootModes.scenes},entry.savedTemplatesBeforeLiveEdit);}
    report.presetObservations.push({name,height,mode:c.target,requestedPersona:entry.requestedPersona,savedPersona:entry.savedPersona,custom:c.custom??null});
    const same=await active.startup('fixture-windows-boot-1','same-boot-new-process');assert.equal(same.ok,true);assert.equal(JSON.parse(same.content).input.outputTarget.persona,'disabled','app restart inherited virtual output');
    const first=await active.startup('fixture-windows-boot-2','first-process-after-reboot');assert.equal(first.ok,true);assert.equal(JSON.parse(first.content).input.outputTarget.persona,expected);entry.firstBootPersona=JSON.parse(first.content).input.outputTarget.persona;
    next=await active.moduleAt('next-boot');collect(next);Object.assign(next.ports.settings,await next.repository.loadSettings());next.ports.hooks.bootIdentity=()=> 'fixture-windows-boot-2';
    if(steamTarget){
     touchBridge??=await productionTouchBridge(out);Object.keys(touchBridge.sourceHashes).forEach(pin);
     const disk=active, runtime=next;
     runtime.ports.state.touch=(await native.invoke(disk.file,{operation:'touchDefaults'})).profiles;
     if(c.kind==='transition')assert.equal(runtime.ports.state.touch.disabled.standaloneSpecialMode,'off','Fixture must begin the next boot with the stored OFF profile');
     runtime.ports.hooks.touchWrite=async context=>{
      const request=runtime.ports.calls.filter(row=>row.op==='touch.saveProfiles').at(-1).value;
      const prior=globalThis.__bootTouchWire;
      let reply;
      globalThis.__bootTouchWire={async invoke(op,args){
       assert.equal(op,'screenTouchpads.saveProfiles');
       reply=await native.invoke(disk.file,{operation:'touchProfiles',args,controls:{observedBoot:'fixture-windows-boot-2',active:-1}});
       (entry.nativeTouchWrites??=[]).push(reply);
       return reply.result;
      }};
      try{
       const result=await touchBridge.bridge.screenTouchpadsSaveProfiles(request.profiles,request.expectedProfiles,context);
       // Refresh the fixture's memory mirror from the current locked file transaction.
       Object.assign(runtime.ports.settings,await runtime.repository.loadSettings());
       return result;
      }finally{globalThis.__bootTouchWire=prior;}
     };
    }
    await next.boot.restoreSelectedBootMode();const restored=active.read();assert.equal(restored.extensions.bootModes.current,c.target);assert.equal(restored.input.outputTarget.persona,expected);if(c.kind!=='absent')assert.deepEqual(restored.future,{sentinel:'keep'});entry.restoredPersona=restored.input.outputTarget.persona;
    if(c.kind==='custom'){assert.deepEqual(restored.extensions.bootModes.futureMetadata,{provider:'fixture-peer',entries:[null,{keep:false}]},'startup restore discarded mode metadata');entry.opaqueMetadataPreserved=true;}
    if(c.kind==='custom'){
     const modes=restored.extensions.bootModes;
     assert.equal(modes.global.audioOptimization.enabled,true);
     for(const scene of Object.values(modes.scenes)){
      assert.equal(scene.overrides.audioOptimization,undefined);
      assert.equal(scene.rememberedOverrides?.audioOptimization,undefined);
     }
     const startup='saved';
     assert.equal(restored.extensions.bootModesStartupResult.modules.audioOptimization.state,startup);
     assert(!next.ports.calls.some(row=>row.op==='ipc.fxsound.setEnabled'));
     entry.fxSound={global:true,rememberedOn:false,startup,requests:0};
    }
    const sceneMousePreset=restored.extensions.bootModes.scenes[c.target]?.overrides.input?.desktopMousePreset;
    if(sceneMousePreset!==undefined){
     assert.equal(next.ports.state.mouse.desktopMousePreset,sceneMousePreset,'restored mode did not select the saved mouse template');
     assert.deepEqual(restored.gamepad.desktopMouseProfile,selected.gamepad.desktopMouseProfile,'startup changed the global mouse template');
     assert.deepEqual(restored.gamepad.desktopMouseCustomProfiles,selected.gamepad.desktopMouseCustomProfiles,'startup changed the custom slots');
     entry.restoredMousePreset=sceneMousePreset;
    }
    if(!c.custom&&(c.kind==='absent'||c.kind==='legacy'||c.kind==='field-win5')){assert.equal(expected,'disabled','fresh modes must not enable virtual output');entry.defaultVirtualOff=true;}
    if(steamTarget){
     const profile=restored.extensions.bootModes.scenes[c.target].overrides.touch.profiles.disabled;
     assert.equal(profile.standaloneSpecialMode,'steamdeck');assert.equal(profile.masterEnabled,true);assert.equal(profile.layout,'off');assert.equal(profile.specialMask,0);
     assert.deepEqual((await native.invoke(active.file,{operation:'touchDefaults'})).profiles.disabled,profile,'Effective native profile differs from the Steam scene');
     assert.deepEqual(next.ports.state.touch.disabled,profile);
     if(c.kind==='transition'){
      assert.deepEqual(restored.screenTouchpads?.profiles?.disabled,profile,'Native file did not retain the Steam touch profile');
      assert.equal(entry.nativeTouchWrites?.length,1);assert.equal(entry.nativeTouchWrites[0].mainCommits,1);assert.equal(entry.nativeTouchWrites[0].result.settingsSaved,true);
     }
     entry.standaloneSteamKeysApplied=true;
    }
    if(entry.templatesBeforeSelection){assert.deepEqual({global:restored.extensions.bootModes.global,scenes:restored.extensions.bootModes.scenes},entry.templatesBeforeSelection,'startup imported current runtime values into stored mode templates');entry.templatesUnchangedThroughStartup=true;}
    if(entry.globalMouseBeforeSelection){
     assert.deepEqual({mouseMode:restored.gamepad.mouseMode,mouseBackend:restored.gamepad.mouseBackend},entry.globalMouseBeforeSelection,'startup overwrote the global mouse preference');
     entry.globalMousePreserved=true;
    }
    if(c.expectedAutoBackend)assert.deepEqual([restored.gamepad.mouseMode,restored.gamepad.mouseBackend],['auto',c.expectedAutoBackend]);
    if(entry.sharedShortcutSaved){assert.equal(Object.hasOwn(restored.extensions.bootModes.global,'controller'),false);assert.deepEqual(restored.extensions.bootModeGlobalShortcutsBackup,entry.retiredShortcutBackup,'retired backup was duplicated or replaced');assert(restored.input.buttonMapping.rules.shortcutRules.some(r=>r.id===entry.sharedShortcutSaved));const effective=await native.invoke(active.file,{operation:'shortcutRules'});assert.equal(effective.rules.some(r=>r.id===entry.sharedShortcutSaved),true,'restart lost a shared global shortcut');entry.sharedShortcutSurvivedRestart=true;entry.nativeEffectiveRulesVerified=true;entry.noModeShortcutBackup=true;}
    const revision=restored.extensions.bootModes.revision;await next.boot.restoreSelectedBootMode();assert.equal(active.read().extensions.bootModes.revision,revision,'same boot restored more than once');const reopened=await active.startup('fixture-windows-boot-2','another-process-after-wake');assert.equal(reopened.ok,true);assert.equal(JSON.parse(reopened.content).input.outputTarget.persona,'disabled');
    active.capture('restored-settings.json');
    if(c.kind==='absent'){const screenshot=await captureBootFixturePng(page,out,height+'-'+c.target+'-overview.png');report.screenshots.push(screenshot);}
    if(legacyOriginOnly){
     assert.equal(restored.extensions.bootModes.global.performance.controls,undefined);
     assert(restored.extensions.bootModes.unresolvedGlobal.includes('performance'));
     assert.equal(restored.extensions.bootModesStartupResult.modules.performance.state,'waiting');
     assert.equal(restored.performanceSchedule.controls.ac.tdpCeiling,49);
     assert.equal(next.ports.calls.filter(row=>row.op==='performance.apply').length,0);
     active.a.ports.hooks.bootIdentity=()=> 'fixture-windows-boot-2';
     entry.legacyOrigin=await adoptLegacyOrigin({page,focus,command,read:active.read,out,name});
     report.screenshots.push(...entry.legacyOrigin.screenshots);active.capture('adopted-settings.json');
    }
    entry.noExtraEditorSave=true;entry.noHotApply=true;entry.sameBootDoesNotReplay=true;entry.oneRestorePerNewBoot=true;entry.storageAndStartupPass=true;entry.pass=entry.editorReturn?.returned!==false;report.assertions.push(entry);
   }catch(error){entry.error=error.stack||String(error);entry.uiCallsAtFailure=uiCalls.slice(firstUiCall);entry.pendingUiCallsAtFailure=backendTasks.size;report.assertions.push(entry);console.error('FAIL',name,error.message);try{await captureBootFixturePng(page,out,name+'-failure.png');}catch{}}
   finally{entry.elapsedMs=performance.now()-began;if(c.fault)entry.overviewWarnings=warnings.slice(firstWarning);active?.a.boot.cancelBootModeDeferredMouse?.();next?.boot.cancelBootModeDeferredMouse?.();do{await Promise.allSettled([...backendTasks]);}while(backendTasks.size);entry.uiCalls=uiCalls.slice(firstUiCall);entry.fileEvidence=active?.flush();progress('ui-case-end',{name,pass:entry.pass,elapsedCaseMs:entry.elapsedMs,uiCallsAtFailure:entry.uiCallsAtFailure,pendingUiCallsAtFailure:entry.pendingUiCallsAtFailure,uiCalls:entry.uiCalls});}
   if(!entry.pass&&!collectFailures)break uiResolutionLoop;
  }
  await page.close();
 }
 }
 report.pass=report.assertions.every(x=>x.pass)&&report.policyFailures.length===0&&report.navigationFailures.length===0&&report.pageErrors.length===0&&report.networkRejected.length===0;
}catch(error){report.assertions.push({name:'build and initialize four-mode file UI',pass:false,error:error.stack||String(error)});}
finally{
 let closed=true;
 async function closeResource(name,close){try{await close();}catch(error){closed=false;report.pass=false;report.assertions.push({name,pass:false,error:error.stack||String(error)});}}
 await closeResource('close fixture browser',()=>browserRun?.close());
 await closeResource('close fixture native helper',()=>native?.close());
 if(server)await closeResource('close fixture server',()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
 if(ownedStorage){
  if(closed){await closeResource('remove owned file UI scratch',()=>ownedStorage.remove());report.storageWorkspaceCleanup=closed?'REMOVED':'REFUSED_OR_FAILED';}
  else report.storageWorkspaceCleanup='RETAINED_CLOSE_FAILED';
 }else if(report.storageWorkspace)report.storageWorkspaceCleanup='PROVIDER_OWNED';
 const pendingArchives=[];
 report.inputsUnchanged=[...pinned].every(([p,h])=>fs.existsSync(path.join(repo,p))&&hash(path.join(repo,p))===h);report.sourceHashes=Object.fromEntries(pinned);report.pass=report.pass&&report.inputsUnchanged;report.coverage={resolutions:[{width:1280,height:720},{width:1280,height:800}],modes:ids,configuredCasesPerResolution:cases.length,allSourceTargetTransitionsPerResolution:cases.filter(row=>row.kind==='transition').length,editorSaveRequired:false,physicalReboot:false,deviceEnumeration:false};report.expectedUiCases=[720,800].flatMap(height=>cases.map(c=>height+'-'+c.kind+'-'+c.source+'-to-'+c.target+(c.fault?'-'+c.fault:'')+(c.kind==='field-win5'&&c.custom?'-custom-'+c.custom:'')));report.notRunCases=report.expectedUiCases.filter(name=>!report.assertions.some(row=>row.name===name));report.counts={scenarios:report.assertions.length,passed:report.assertions.filter(x=>x.pass).length,failed:report.assertions.filter(x=>!x.pass).length,policyFailures:report.policyFailures.length,navigationFailures:report.navigationFailures.length,storageAndStartupPassed:report.assertions.filter(x=>x.storageAndStartupPass).length};if(compactEvidence&&report.pass){
 try{
  report.uiEvidenceBundle=bundleUiEvidence(out,report,pendingArchives);
  report.nativeEvidenceBundle=bundleNativeEvidence(out,report,pendingArchives);
  if(ownedStorage&&report.storageWorkspaceCleanup==='REMOVED')
   report.touchHeaders=touchProfilePreparation.packTouchHeaders(out,pendingArchives);
 }
 catch(error){report.pass=false;report.evidenceFailure=String(error.stack||error);}
}
report.timing.totalMs=performance.now()-started;publishDiskReport(out,reportName,report,pendingArchives,writeBootFixtureFile);}
console.log(JSON.stringify({pass:report.pass,counts:report.counts,totalMs:report.timing.totalMs,failures:report.assertions.filter(x=>!x.pass).map(x=>({name:x.name,error:x.error?.split('\n')[0]})),policyFailures:report.policyFailures,navigationFailures:report.navigationFailures},null,2));if(!report.pass)process.exitCode=1;
}
}
