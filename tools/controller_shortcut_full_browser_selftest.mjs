// Exercises the actual editor/card components. Storage, device capture and native sync are memory ports.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {pathToFileURL} from 'node:url';import {buildEditorPreview} from './controller_shortcut_editor_preview.mjs';
import {workspaceChromium,launchBootBrowser,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd();
const explicit=process.argv[2]&&!process.argv[2].startsWith('--')?path.resolve(process.argv[2]):null;
assert(!process.argv.includes('--case')||process.argv[process.argv.indexOf('--case')+1],'Missing editor case');
const selectedCase=process.argv.includes('--case')?process.argv[process.argv.indexOf('--case')+1]:'';
assert(!selectedCase||['aya-editor-actions','onex-editor-actions','recording-start-feedback'].includes(selectedCase),'Unknown editor selection');
const durableEndpoint=process.env.YMCC_OEM_DURABLE_ENDPOINT,durableDirectory=process.env.YMCC_OEM_DURABLE_DIRECTORY;
assert(!!durableEndpoint===!!durableDirectory,'Both explicit durable storage fields are required');
assert(!durableEndpoint||selectedCase==='aya-editor-actions','Durable storage belongs to the existing AYA editor selection');
const durableSettings=durableEndpoint?{endpoint:durableEndpoint,directory:durableDirectory}:null;
const durableRpc=async(command,args={})=>{assert(durableSettings,'Owned durable settings adapter required');const r=await fetch(durableSettings.endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command,args})});const reply=await r.json();assert(reply.ok,reply.error);return reply.result;};
await withBrowserFixtureOutput(explicit,async out=>{
const executablePath=process.env.YMCC_UI_BROWSER_EXE?resolveHwinfoInput(process.env.YMCC_UI_BROWSER_EXE):null;
const openBrowser=()=>launchBootBrowser(workspaceChromium,{executablePath});
const visited=new WeakSet();
async function openPreview(page,html){
 if(!html)return page.goto(pathToFileURL(path.join(out,'actual-editor/editor.html')).href);
 const url='http://ymcc-fixture.invalid/editor';
 if(!visited.has(page)){
  await page.route('**/*',route=>route.request().url()===url?route.fulfill({contentType:'text/html; charset=utf-8',body:html}):route.abort());
  visited.add(page);
 }
 await page.goto(url);
}
async function preparePreview(memorySettings,options){
 if(explicit||durableSettings){
   const settingsPath=path.join(out,'memory-settings.json');
   writeBootFixtureFile(out,'memory-settings.json',JSON.stringify(memorySettings));
   await buildEditorPreview({root,settingsPath,out:path.join(out,'actual-editor'),...options});
   return null;
 }
 const {html,manifest}=await buildEditorPreview({root,memorySettings,...options});
 writeBootFixtureFile(out,'source-manifest.json',JSON.stringify(manifest));
 return html;
}
if(selectedCase==='recording-start-feedback'){
 assert(!fs.existsSync(path.join(out,'ACCEPTANCE.json'))&&!fs.existsSync(path.join(out,'FAILURE.json')),'Use a fresh evidence directory');
 const rule={id:'recording-fixture-rule',origin:'custom',enabled:true,actionId:'window.summon',inputs:[{source:'controller',code:'y'}],trigger:'press',params:{}};
 const html=await preparePreview({input:{buttonMapping:{rules:{schemaVersion:2,shortcutRules:[rule],shortcutRulesInitialized:true}}},gamepad:{},quickApps:{apps:[]}},{withGamepadEngine:true,recordingFeedback:true});
 const session=await openBrowser(),{browser}=session,checks=[],errors=[];
 let scenario;
 try{
  const page=await browser.newPage({viewport:{width:1280,height:720},hasTouch:true});
  page.setDefaultTimeout(5000);page.on('pageerror',error=>errors.push(String(error)));
  const snapshot=()=>page.evaluate(()=>{const p=window.__editorPreview;return {cues:p.recordingCues,requests:p.recordingRequests,recording:p.recording,writes:p.writes,nativeWrites:p.nativeWrites};});
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const controllerAction=action=>page.evaluate(action=>window.__editorPreview.controllerAction(action),action);
  const expectedCue={cue:'DefaultOk',document:'controller-recording-fixture',power:[7,2,10]};
  const ensureUiRecording=active=>page.locator(`.combo-input-editor[data-recording="${active}"]`).waitFor();
  async function exercise(selector,input,outcome){
   scenario=`${page.viewportSize().height} ${selector} ${input} ${outcome}`;
   await openPreview(page,html);
   await page.locator('.rule-row').first().waitFor();
   if(selector==='.creation-record-entry')await page.locator('.new-action').click();
   else{await page.locator('.rule-row').first().click();await page.locator('.action-manage-cancel').click();}
   const entry=page.locator(selector);
   await entry.waitFor();await ensureUiRecording(false);
   await page.evaluate(outcome=>{
    const p=window.__editorPreview;p.recordingCues=[];p.recordingRequests=[];
    p.recordingPort=async (active,session)=>{
     p.recordingRequests.push(active);
     if(active){
      await new Promise(resolve=>p.releaseRecording=resolve);
      if(outcome==='throw')throw Error('fixture recording start rejected');
      if(outcome==='refused')return {ok:false,active:false,reason:'fixture recorder busy'};
     }
     p.recording=active;
     return {ok:true,active,session,reason:'fixture accepted',suppression:{requested:false,pending:false,applied:false,failed:true}};
    };
   },outcome);
   await entry.evaluate(el=>el.addEventListener('click',event=>{window.__editorPreview.startClickTrusted=event.isTrusted;},{once:true}));
   if(input==='A'){await entry.focus();await controllerAction('confirm');}else await entry.click();
   await page.waitForFunction(()=>typeof window.__editorPreview.releaseRecording==='function');
   assert.equal(await page.evaluate(()=>window.__editorPreview.startClickTrusted),input==='click');
   assert.equal(await entry.isDisabled(),true);
   await ensureUiRecording(false);
   assert.deepEqual(await snapshot(),{cues:[],requests:[true],recording:false,writes:0,nativeWrites:0},'no generic A or recording before the reply');
   // Try the other real start control too when the creation guide is present.
   const retry=selector==='.creation-record-entry'?page.locator('.record-action'):entry;
   assert.equal(await retry.isDisabled(),true);
   await retry.click({force:true});
   assert.deepEqual(await snapshot(),{cues:[],requests:[true],recording:false,writes:0,nativeWrites:0},'no second start while arming');
   if(outcome==='old-power')await page.evaluate(()=>{window.__editorPreview.recordingFeedbackPower=[8,2,11];});
   if(outcome==='old-presentation')await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.keyFeedbackEpoch',{detail:{epoch:'8'}})));
   await page.evaluate(()=>window.__editorPreview.releaseRecording());
   const active=outcome!=='refused'&&outcome!=='throw';
   if(!active){
    const message=outcome==='refused'?'fixture recorder busy':'fixture recording start rejected';
    await page.locator('.capture-status').filter({hasText:message}).waitFor();
    assert.equal(await entry.isEnabled(),true,'failed to start, retry stays available');
   }
   await ensureUiRecording(active);await settle();
   assert.deepEqual(await snapshot(),{cues:outcome==='accepted'?[expectedCue]:[],requests:[true],recording:active,writes:0,nativeWrites:0});
   if(outcome==='accepted'){
    const cancel=page.locator('.record-action.recording');
    if(input==='A'){await cancel.focus();await controllerAction('confirm');}else await cancel.tap();
    await ensureUiRecording(false);
    await page.waitForFunction(()=>!window.__editorPreview.recording);
    await page.locator('.capture-status').filter({hasText:'已取消录制'}).waitFor();await settle();
    assert.deepEqual(await snapshot(),{cues:[expectedCue,expectedCue],requests:[true,false],recording:false,writes:0,nativeWrites:0},'explicit cancellation confirms exactly once and stops once');
   }
   assert.deepEqual(errors,[]);checks.push(scenario);console.log('PASS '+scenario);
  }
  async function exercisePicker(input,height){
   scenario=`${height} OEM input with ${input}`;
   await openPreview(page,html);
   await page.locator('.rule-row').first().waitFor();
   await page.evaluate(()=>window.__editorPreview.setCatalog('rog'));
   await page.locator('.rule-row').first().click();
   await page.locator('.action-manage-cancel').click();
   await page.evaluate(()=>{
    const p=window.__editorPreview;
    p.recordingRequests=[];
    p.recordingPort=async active=>{p.recordingRequests.push(active);throw Error('Picker must not call the native recorder');};
   });
   const method=page.locator('.input-methods button'), key=id=>page.locator(`[data-oem-picker] [data-oem-key="${id}"]`);
   const clear=page.locator('[data-oem-picker]').getByRole('button',{name:'清空',exact:true});
   const cancel=page.getByRole('button',{name:'取消选择',exact:true});
   const apply=page.locator('[data-editor-action=apply]');
   const accept=page.locator('.confirm-oem-input');
   const chips=()=>page.locator('.combo-chip').count();
   const resetCues=()=>page.evaluate(()=>{window.__editorPreview.recordingCues=[];});
   const state=expected=>snapshot().then(s=>assert.deepEqual(s,{cues:expected,requests:[],recording:false,writes:0,nativeWrites:0},scenario));
   const navCue={...expectedCue,cue:'BasicNav'};
   async function step(control,expected=expectedCue,{from,direction,label}={}){
    scenario=`${height} ${input}: ${label||await control.innerText()}`;
    await resetCues();
    if(input==='A'){
     await (from||control).focus();
     if(from){
      await controllerAction(direction);
      assert(await control.evaluate(el=>el===document.activeElement),scenario+' direction target');
      await state([navCue]);
      await resetCues();
     }
     await controllerAction('confirm');
    }else await control.tap();
    await settle();
    await state(expected?[expected]:[]);
    checks.push(scenario);
   }
   await step(method.nth(1),expectedCue,{from:method.nth(0),direction:'nav-right',label:'switch to manual'});
   await step(method.nth(1),null,{label:'same method is silent'});
   await step(key('ac'),expectedCue,{from:key('lib'),direction:'nav-left',label:'select OEM key'});
   await step(key('ac'),expectedCue,{label:'remove OEM key from candidate'});
   assert.equal(await chips(),0);
   assert(await accept.isDisabled());
   await step(cancel,expectedCue,{label:'cancel empty candidate'});
   assert.equal(await chips(),1,'cancel restores the original chord');
   for(const id of ['ac','cc','lib','m1'])await step(key(id));
   await step(key('m2'),null,{label:'reject the fifth key'});
   assert.equal(await chips(),4);
   await step(clear,expectedCue,{label:'clear candidate only'});
   assert.equal(await chips(),0);
   assert(await clear.isDisabled());
   await step(cancel,expectedCue,{label:'restore original chord'});
   assert.equal(await chips(),1);
   assert(await apply.isDisabled(),'candidate actions never dirty the rule');
   await resetCues();
   await key('m1').evaluate(el=>el.click());
   await state([]);
   await step(accept,expectedCue,{label:'accept candidate into the draft'});
   assert(await apply.isEnabled());
   assert.equal(await page.locator('.combo-chip').getAttribute('data-input-source'),'oem');
   await step(key('m1'),expectedCue,{label:'unselect the current chord'});
   await step(key('m1'),expectedCue,{label:'reselect the same chord'});
   await step(accept,null,{label:'equivalent chord is silent'});
   await step(method.nth(0),expectedCue,{from:method.nth(1),direction:'nav-left',label:'return to recording method'});
   await step(page.locator('.clear-combination'),expectedCue,{from:page.locator('.record-action'),direction:'nav-right',label:'clear draft chord'});
   assert.equal(await chips(),0);
   assert(await page.locator('.clear-combination').isDisabled());
   assert(await apply.isEnabled());
   assert.deepEqual(errors,[]);
   console.log(`PASS ${height} OEM input with ${input}`);
  }
  for(const height of [720,800]){
   await page.setViewportSize({width:1280,height});
   for(const selector of ['.record-action','.creation-record-entry']){
    for(const input of ['A','click'])await exercise(selector,input,'accepted');
    for(const [input,outcome] of [['A','refused'],['click','throw'],['A','old-power'],['click','old-presentation']])await exercise(selector,input,outcome);
   }
   for(const input of ['A','touch'])await exercisePicker(input,height);
  }
  fs.writeFileSync(path.join(out,'ACCEPTANCE.json'),JSON.stringify({pass:true,selectedCase,checks,errors,resolutions:[720,800],recordingIo:'memory only',physicalInput:false},null,2));
 }catch(error){
  fs.writeFileSync(path.join(out,'FAILURE.json'),JSON.stringify({pass:false,selectedCase,scenario,checks,errors,error:String(error)},null,2));throw error;
 }finally{await session.close();}
}else if(selectedCase==='aya-editor-actions'||selectedCase==='onex-editor-actions'){
 assert(!fs.existsSync(path.join(out,'ACCEPTANCE.json')),'Existing editor evidence is immutable');
 const catalogPath=process.argv[process.argv.indexOf('--native-catalog-report')+1];
 assert(process.argv.includes('--native-catalog-report')&&catalogPath,'Actual native catalog report is required');
 const catalogBytes=fs.readFileSync(catalogPath),report=JSON.parse(catalogBytes);
 assert(report.pass===true&&report.modelCatalogs,'Native recorder report must have passed with catalogs');
 const oneX=selectedCase==='onex-editor-actions',familyId=oneX?'onexplayer':'ayanero';
 const selectedModels=(oneX?['OneXPlayerApex','OneXPlayer3','OneXPlayerX1','OneXPlayerX2','OneXPlayerX2MiniPro']:['AYANEOAIR1S','AYANEONEXT2','AYANEO3']).map(x=>'HandheldCompanion.Devices.'+x);
 const profiles=Object.fromEntries(selectedModels.map(model=>{const c=report.modelCatalogs[model];assert(c?.supported&&c.familyId===familyId&&c.deviceClass===model&&c.keys.length,model);return[model,c]}));
 const memorySettings={input:{buttonMapping:{rules:{shortcutRules:[],shortcutRulesInitialized:true}},virtualEnabled:false},gamepad:{},quickApps:{apps:[]}};
 const durableSeed=durableSettings?JSON.parse(fs.readFileSync(path.join(root,'PowerControl/settings-defaults-v1.json'),'utf8')):null;
 if(durableSeed){durableSeed.input.virtualEnabled=false;durableSeed.input.buttonMapping.rules={shortcutRules:[],shortcutRulesInitialized:true};durableSeed.extensions={...durableSeed.extensions,ayaDurableSentinel:{keep:'unrelated-fields-preserved',nested:[1,{v:'unchanged'}]}};await durableRpc('fixture.seed',{document:durableSeed});}
 const html=await preparePreview(memorySettings,{catalogProfiles:profiles,durableSettings});
 const session=await openBrowser(),{browser}=session,checks=[],errors=[],savedInputs=[];let page;
 const check=(ok,name)=>{assert(ok,name);checks.push(name)};
 try{
  page=await browser.newPage({viewport:{width:1280,height:720}});page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(String(e)));
  await openPreview(page,html);await page.locator('.new-action').waitFor();
  for(const height of [720,800]){await page.setViewportSize({width:1280,height});
   for(const model of selectedModels){
    if(durableSettings){await durableRpc('fixture.seed',{document:durableSeed});await page.evaluate(()=>window.__editorPreview.durableReload());}
    await page.evaluate(async model=>{const p=window.__editorPreview;p.settings.input.buttonMapping.rules={shortcutRules:[],shortcutRulesInitialized:true};await p.setCatalog(model)},model);
    for(const key of profiles[model].keys.filter(k=>k.captureImplemented!==false)){
     const label=`${height} ${model} ${key.keyId}`,beforeWrites=await page.evaluate(()=>window.__editorPreview.writes);
     await page.locator('.new-action').click();await page.locator('.creation-record-entry').click();await page.waitForFunction(()=>window.__editorPreview.recording);
     await page.evaluate(code=>{const p=window.__editorPreview,inputs=[{source:'oem',code}];p.emit('shortcut.recording.gamepad',{inputs,released:false});p.emit('shortcut.recording.gamepad',{inputs,released:true})},key.keyId);
     await page.waitForFunction(()=>!window.__editorPreview.recording);await page.locator('.creation-next').click();await page.locator('.output-summary').click();
     await page.locator('.output-categories').getByRole('button',{name:'键盘按键',exact:true}).click();
     const symbols=page.getByRole('button',{name:/^符号层 /});if((await symbols.innerText()).includes('开'))await symbols.click();
     await page.locator('.keyboard-hit-layer button[data-key-code="KeyK"]').click();await page.locator('.creation-finish').click();await page.locator('.action-trigger-bubble .seg-btn').filter({hasText:'按下'}).click();
     check(await page.evaluate(()=>window.__editorPreview.writes)===beforeWrites,label+' remains a draft until Apply');
     await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(n=>window.__editorPreview.writes>n,beforeWrites);await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]')?.disabled);
     const input=await page.evaluate(()=>structuredClone(window.__editorPreview.settings.input)),rule=input.buttonMapping.rules.shortcutRules.at(-1);
     check(rule.enabled&&rule.trigger==='press'&&rule.actionId==='keyboard.letter'&&rule.params.key==='KeyK',label+' saves the actual selected output');
     check(isDeepStrictEqual(rule.inputs,[{source:'oem',code:key.keyId}]),label+' saves one exact OEM source');
     check(input.virtualEnabled===false&&input.buttonMapping.rules.shortcutRulesInitialized===true,label+' preserves ordinary nonvirtual mode and explicit ownership');
     let diskProof;
     if(durableSettings){
      const raw=await durableRpc('fixture.snapshot'),disk=JSON.parse(raw);
      check(isDeepStrictEqual(disk.input,input),label+' actual disk input matches repository commit');
      check(isDeepStrictEqual(disk.extensions.ayaDurableSentinel,durableSeed.extensions.ayaDurableSentinel),label+' native delta commit preserves unrelated fields');
      const snapshotFile=path.join(out,'disk-snapshots',String(savedInputs.length).padStart(3,'0')+'.json');fs.mkdirSync(path.dirname(snapshotFile),{recursive:true});fs.writeFileSync(snapshotFile,raw,{flag:'wx'});
      diskProof={path:snapshotFile,bytes:Buffer.byteLength(raw),sha256:createHash('sha256').update(raw).digest('hex')};
      const reloaded=await page.evaluate(()=>window.__editorPreview.durableReload());
      check(isDeepStrictEqual(reloaded.input,disk.input),label+' cache reset reloads the actual persisted rule');
     }
     savedInputs.push({name:label,model,keyId:key.keyId,backIndex:key.backIndex,height,ruleId:rule.id,input,catalog:profiles[model],...(diskProof?{diskProof}:{} )});
     await page.evaluate(model=>window.__editorPreview.setCatalog(model),model);await page.locator('.new-action').waitFor();
     check(await page.locator('.rule-row').count()===input.buttonMapping.rules.shortcutRules.length,label+' reloads persisted rows without loss');
    }
    await page.screenshot({path:path.join(out,model.split('.').at(-1)+'-'+height+'.png')});
   }
  }
  if(durableSettings){
   const before=await durableRpc('fixture.snapshot'),disk=JSON.parse(before),revision=disk.input.revision;
   const stale=structuredClone(disk);stale.input.revision=revision+1;
   const refused=await durableRpc('settings.write',{path:durableDirectory+'\\yeman-settings.json',content:JSON.stringify(stale),baseline:disk,expectedInputRevision:revision-1});
   check(refused.ok===false&&refused.reason==='revision-conflict','actual native file-lock CAS rejects stale caller revision');
   check(await durableRpc('fixture.snapshot')===before,'native stale CAS performs no backup/main rewrite');
   const cancelled=await page.evaluate(async revision=>window.__editorPreview.durableCas(revision,{buttonMapping:{rules:{shortcutRules:[],shortcutRulesInitialized:true}}},()=>false,{globalShortcuts:true}),revision);
   check(cancelled.ok===false&&cancelled.reason==='cancelled','actual repository cancels before queued durable commit');
   check(await durableRpc('fixture.snapshot')===before,'cancelled editor transaction leaves disk unchanged');
  }
  check(errors.length===0,'no browser runtime exceptions');
  fs.writeFileSync(path.join(out,'SAVED-INPUTS.json'),JSON.stringify(savedInputs,null,2));
  fs.writeFileSync(path.join(out,'ACCEPTANCE.json'),JSON.stringify({pass:true,selectedCase,checks,errors,models:selectedModels,savedInputs:savedInputs.length,nativeCatalog:{path:catalogPath,sha256:createHash('sha256').update(catalogBytes).digest('hex')},settingsIo:durableSettings?'actual editor -> settingsRepository/API -> bounded stdio bridge -> original native Win32 storage bodies':'memory CAS using production normalizer and evaluator',physicalInput:false,actualNativeDiskCommit:!!durableSettings,storageScope:durableSettings?{directory:durableDirectory,explicitAdapter:true,nativeIpcHandler:false,runtimeRefresh:false,deviceAdmission:false}:null},null,2));
  console.log('PASS '+checks.length+' actual '+familyId+' editor save checks; '+savedInputs.length+' saved rule snapshots');
 }catch(error){fs.writeFileSync(path.join(out,'FAILURE.json'),JSON.stringify({pass:false,checks,errors,error:String(error),lastInput:page?await page.evaluate(()=>structuredClone(window.__editorPreview.settings.input)).catch(()=>null):null,savedInputs:savedInputs.length},null,2));if(page)await page.screenshot({path:path.join(out,'failure.png')}).catch(()=>{});throw error}
 finally{await session.close()}
}else{
const require=createRequire(path.join(root,'package.json')),module={exports:{}};new Function('module','exports','require',require('esbuild').buildSync({entryPoints:[path.join(root,'src/bridge/controllerShortcutRules.ts')],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text)(module,module.exports,require);const model=module.exports;
const actions=model.CONTROLLER_SHORTCUT_ACTIONS.filter(a=>a.available),defaults=model.NATIVE_DEFAULT_SHORTCUTS.map(d=>model.nativeDefaultRule(d.defaultKey));
const html=await preparePreview({input:{},gamepad:Object.fromEntries(defaults.map(d=>[d.defaultKey,true])),quickApps:{apps:[{id:'audit-app',name:'审计应用',path:'C:/Audit/demo.exe'}]}},{withGamepadEngine:true});
const session=await openBrowser(),{browser}=session,checks=[],errors=[],exports=[],controlExports=[];let page;
function check(ok,name){assert(ok,name);checks.push(name)}
try{page=await browser.newPage({viewport:{width:1280,height:720}});page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(String(e)));await openPreview(page,html);await page.locator('.rule-row').first().waitFor();
const saved=()=>page.evaluate(()=>structuredClone(window.__editorPreview.settings.input));const writes=()=>page.evaluate(()=>window.__editorPreview.writes);const reopen=async()=>{await page.evaluate(()=>window.__editorPreview.setCatalog('two'));await page.locator('.new-action').waitFor()};const select=async i=>{await page.locator('.rule-row').nth(i).click();await page.locator('.action-manage-cancel').click()};
const apply=async()=>{const n=await writes();await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(n=>window.__editorPreview.writes>n,n);await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]')?.disabled)};
const record=async(input,creation=false)=>{await page.locator(creation?'.creation-record-entry':'.record-action').click();await page.waitForFunction(()=>window.__editorPreview.recording);await page.evaluate(inputs=>{const p=window.__editorPreview;p.emit('shortcut.recording.gamepad',{inputs,released:false});p.emit('shortcut.recording.gamepad',{inputs,released:true})},input);await page.waitForFunction(()=>!window.__editorPreview.recording)};
const input=[{source:'controller',code:'x'},{source:'oem',code:'m1'}];
// Full user control: defaults are editable rows, never protected output slots.
const resetControl=async(rows,container={})=>{await page.evaluate(({rows,container})=>{const p=window.__editorPreview;p.settings.input.buttonMapping.rules={schemaVersion:2,shortcutRules:rows,shortcutRulesInitialized:true,...container};for(const key of Object.keys(p.settings.gamepad))if(key!=='mouseBackend')p.settings.gamepad[key]=true},{rows,container});await reopen()};
const captureControl=async name=>{controlExports.push({name,input:await saved()})};
for(const height of [720,800]){
 await page.setViewportSize({width:1280,height});
 for(const def of defaults){
  await resetControl([def]);await select(0);
  check(await page.locator('.output-summary').isEnabled(),`${height} ${def.defaultKey} permits replacing the default output`);
  await page.locator('.output-summary').click();await page.locator('.output-categories').getByRole('button',{name:'系统动作',exact:true}).click();await page.locator('.output-choice').filter({hasText:model.actionById('monitor.toggle').label}).click();await apply();
  let r=(await saved()).buttonMapping.rules.shortcutRules[0];check(r.actionId==='monitor.toggle'&&r.defaultKey===def.defaultKey&&r.id===def.id,`${height} ${def.defaultKey} changes output without losing its default identity`);await captureControl(`output-${height}-${def.defaultKey}`);if(def.defaultKey==='enabled')await page.screenshot({path:path.join(out,`default-output-${height}.png`)});
  await reopen();await select(0);check((await page.locator('.output-summary b').innerText())===model.actionById('monitor.toggle').label,`${height} ${def.defaultKey} reopens the selected output`);
  await page.locator('.output-summary').click();await page.locator('.output-categories').getByRole('button',{name:'键盘按键',exact:true}).click();await page.locator('.keyboard-hit-layer button[data-key-code="KeyK"]').click();await apply();r=(await saved()).buttonMapping.rules.shortcutRules[0];check(r.actionId==='keyboard.letter'&&r.params.key==='KeyK'&&r.trigger===def.trigger,`${height} ${def.defaultKey} can become a keyboard output without changing the trigger`);await captureControl(`keyboard-${height}-${def.defaultKey}`);
  await reopen();await select(0);await page.locator('.output-type-change').click();await page.locator('.output-choice').filter({hasText:model.actionById('window.summon').label}).click();await apply();check((await saved()).buttonMapping.rules.shortcutRules[0].actionId==='window.summon',`${height} ${def.defaultKey} can change back from keyboard to a system action`);
  await page.locator('.rule-row').first().click();await page.getByRole('switch').click();await page.locator('.action-manage-cancel').click();await apply();await reopen();check(await page.locator('.rule-row.disabled').count()===1,`${height} ${def.defaultKey} stays disabled after reopening`);await captureControl(`disabled-${height}-${def.defaultKey}`);
  await page.locator('.rule-row').first().click();await page.locator('.action-delete').click();await apply();await reopen();check(await page.locator('.rule-row').count()===0,`${height} ${def.defaultKey} stays deleted even when legacy settings were enabled`);await captureControl(`deleted-${height}-${def.defaultKey}`);
 }
 await resetControl(defaults);for(let i=0;i<defaults.length;i++){await page.locator('.rule-row').first().click();await page.locator('.action-delete').click()};await apply();await reopen();check(await page.locator('.rule-row').count()===0&&await page.locator('.new-action').isEnabled(),`${height} deleting every default stays intentionally empty and editable`);await captureControl(`all-deleted-${height}`);
 await page.locator('[data-editor-action=restore]').click();check(await page.locator('.rule-row').count()===8,`${height} explicit restore repairs an intentionally empty table`);await apply();await captureControl(`restored-empty-${height}`);
 // A known default slot with a future action is replaced by explicit reset,
 // while an unrecognised record remains opaque and survives unchanged.
 const hidden={...defaults[0],actionId:'future.action',params:{future:{keep:7}},futureMetadata:{owner:'test'}};
 const opaque={id:defaults[0].id,origin:'native-default',defaultKey:'enabled',enabled:true,inputs:[],futureOpaque:{keep:9}};
 await resetControl([hidden,opaque]);await page.locator('[data-editor-action=restore]').click();check(await page.locator('[data-editor-action=apply]').isEnabled(),`${height} explicit restore repairs a hidden default identity without duplicate rows`);await apply();
 const repaired=(await saved()).buttonMapping.rules.shortcutRules;check(repaired.filter(r=>r.actionId==='window.summon').length===1&&repaired.some(r=>r.futureOpaque?.keep===9),`${height} restore recreates the visible default and preserves opaque source data`);await captureControl(`restored-damaged-${height}`);
 for(const bad of [null,7,'broken',{}]){await resetControl([], {shortcutRules:bad});check(await page.locator('.rule-row').count()===0,`${height} a damaged initialized table does not silently reseed defaults`);check((await page.locator('.status-bubble').innerText()).includes('规则表格式异常'),`${height} damaged table exposes a usable recovery explanation`);await page.locator('[data-editor-action=restore]').click();await apply();check((await saved()).buttonMapping.rules.shortcutRules.length===8,`${height} explicit restore repairs a damaged initialized table`);await captureControl(`restored-table-${height}-${typeof bad}`);}
 // The choices offered by each timing menu must round-trip through the native limits.
 await resetControl([{...defaults[0],trigger:'double',doubleWindowMs:500}]);await select(0);await page.locator('.timing-row .dd-trigger').click();const doubleLabels=await page.getByRole('option').allTextContents();check(!doubleLabels.some(t=>/^(?:100|3000|5000) ms/.test(t.trim())),`${height} double-press choices all fit the 200-2000ms native window`);await page.getByRole('option',{name:'2000 ms',exact:true}).click();await apply();check((await saved()).buttonMapping.rules.shortcutRules[0].doubleWindowMs===2000,`${height} selected double-press window saves exactly`);await captureControl(`timing-double-${height}`);
 await page.locator('.action-trigger-bubble .seg-btn').filter({hasText:'连发'}).click();await page.locator('.timing-row .dd-trigger').first().click();check((await page.getByRole('option').allTextContents()).some(t=>t.includes('立即')||/^0 ms/.test(t.trim())),`${height} repeat exposes the immediate zero threshold used by TDP and brightness`);await page.getByRole('option',{name:'立即（0 ms）',exact:true}).click();await apply();await captureControl(`timing-repeat-${height}`);await page.locator('.action-trigger-bubble .seg-btn').filter({hasText:'长按'}).click();await apply();check((await saved()).buttonMapping.rules.shortcutRules[0].holdMs===100,`${height} switching immediate repeat to hold uses the real minimum threshold`);await captureControl(`timing-hold-${height}`);
}
for(const height of [720,800]){
 await page.setViewportSize({width:1280,height});await page.evaluate(rows=>{const p=window.__editorPreview;p.settings.input.buttonMapping.rules={shortcutRules:rows,shortcutRulesInitialized:true}},defaults);await reopen();
 for(let i=0;i<defaults.length;i++){
  await select(i);await record(input);const trigger=model.CONTROLLER_TRIGGER_OPTIONS[i%5];await page.locator('.action-trigger-bubble .seg-btn').filter({hasText:new RegExp('^'+trigger.label+'$')}).click();await apply();const state=await saved(),r=state.buttonMapping.rules.shortcutRules.find(r=>r.id===defaults[i].id);
  check(JSON.stringify(r.inputs)===JSON.stringify(input)&&r.trigger===trigger.value&&r.defaultKey===defaults[i].defaultKey,`${height} ${defaults[i].defaultKey} records and saves exact inputs/trigger/default identity`);await reopen();await select(i);check((await page.locator('.combo-input-editor').innerText()).includes('X'),`${height} ${defaults[i].defaultKey} reload retains remapped input`);
 }
 exports.push({name:'defaults-'+height,input:await saved()});
 const n=await writes();await page.locator('[data-editor-action=restore]').click();check(await writes()===n,`${height} restore defaults is a draft`);await page.locator('[data-editor-action=discard]').click();await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]').disabled);check(JSON.stringify((await saved()).buttonMapping.rules.shortcutRules[0].inputs)===JSON.stringify(input),`${height} discard restore preserves saved bindings`);
 await page.locator('[data-editor-action=restore]').click();await apply();check((await saved()).buttonMapping.rules.shortcutRules.filter(r=>r.origin==='native-default').length===8,`${height} explicit restore saves 8 defaults`);
 for(const action of actions){
  const n=await writes();await page.locator('.new-action').click();check(await page.locator('.rule-row.creating').count()===1&&await page.locator('.creation-finish').count()===0&&await page.locator('[data-editor-action=apply]').isDisabled(),`${height} ${action.id} unfinished creation cannot apply`);await record(input,true);await page.locator('.creation-next').click();await page.locator('.output-summary').click();
  if(action.id.startsWith('keyboard.')){await page.locator('.output-categories').getByRole('button',{name:'键盘按键',exact:true}).click();const symbolButton=page.getByRole('button',{name:/^符号层 /});const symbolsOn=(await symbolButton.innerText()).includes('开');if(symbolsOn!==(action.id==='keyboard.symbol'))await symbolButton.click();const code=({'keyboard.numeric':'Digit7','keyboard.symbol':'Digit1','keyboard.letter':'KeyJ','keyboard.leftFunction':'Enter','keyboard.rightFunction':'Home'})[action.id];await page.locator('.keyboard-hit-layer button[data-key-code="'+code+'"]').click();}
  else if(action.id==='window.summon'||action.id==='input.frontendButton'){await page.locator('.output-categories').getByRole('button',{name:'前端呼出',exact:true}).click();await page.getByRole('button',{name:action.id==='window.summon'?'呼出 YMCC':'Steam 键',exact:true}).click();}
  else {await page.locator('.output-categories').getByRole('button',{name:action.category==='输入'?'输入功能':'系统动作',exact:true}).click();await page.locator('.output-choice').filter({hasText:new RegExp('^'+action.label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$')}).click();if(action.id==='app.launchQuickApp'){const dd=page.locator('.parameter-grid .dd-trigger').first();await dd.click();await page.getByRole('option',{name:'审计应用',exact:true}).click();}}
  check(await writes()===n,`${height} ${action.id} input/output selection stays in draft`);await page.locator('.creation-finish').click();check(await writes()===n,`${height} ${action.id} finish new is still draft`);await apply();const state=await saved(),r=state.buttonMapping.rules.shortcutRules.at(-1);check(r.actionId===action.id&&JSON.stringify(r.inputs)===JSON.stringify(input),`${height} ${action.id} new saves selected output and exact sources`);await reopen();check((await saved()).buttonMapping.rules.shortcutRules.at(-1).actionId===action.id,`${height} ${action.id} persists after reload`);
 }
 exports.push({name:'all-actions-'+height,input:await saved()});await page.screenshot({path:path.join(out,'all-actions-'+height+'.png')});
 const before=JSON.stringify(await saved()),n2=await writes();await page.locator('.new-action').click();await record(input,true);await page.locator('.creation-cancel').click();check(await writes()===n2&&JSON.stringify(await saved())===before,`${height} cancel completed input never saves a half-created rule`);
 await select(0);await record([{source:'controller',code:'b'}]);await page.locator('[data-editor-action=close]').click();await page.locator('[data-close-choice=discard]').click();await page.waitForFunction(()=>window.__editorPreview.closed);await reopen();check(JSON.stringify(await saved())===before,`${height} explicit discard on close preserves saved input`);
}
// All editor close entry points use the same three-way guard and real engine.
for (const height of [720,800]) {
 await page.setViewportSize({width:1280,height});await resetControl(defaults);
 check(await page.locator('[data-editor-action=apply]').isDisabled()&&!await page.locator('[data-editor-action=apply]').evaluate(n=>n.classList.contains('has-changes')),height+' clean save stays neutral');
 await page.evaluate(()=>window.__editorPreview.controllerAction('back'));await page.waitForFunction(()=>window.__editorPreview.closed);
 check(await page.locator('.editor-close-dialog').count()===0,height+' clean B exits without confirmation');await reopen();
 await select(0);await record([{source:'controller',code:'x'}]);
 check(await page.locator('[data-editor-action=apply]').evaluate(n=>n.classList.contains('has-changes')&&getComputedStyle(n).backgroundColor==='rgb(40, 126, 189)'&&!n.disabled),height+' changed save becomes visibly blue');
 const beforeClose=JSON.stringify(await saved()),beforeCloseWrites=await writes();
 await page.locator('[data-editor-action=close]').focus();await page.locator('[data-editor-action=close]').click();
 const modal=page.locator('.editor-close-dialog');await modal.waitFor();
 check(await modal.locator('button').count()===3,height+' mouse close offers exactly discard/save/cancel');
 const box=await modal.boundingBox();check(Math.abs(box.x+box.width/2-640)<1&&Math.abs(box.y+box.height/2-height/2)<1,height+' close prompt is centered');
 check(await page.locator('[data-close-choice=cancel]').evaluate(n=>n===document.activeElement),height+' cancel receives initial controller focus');
 const graph=await modal.evaluate(async root=>{const controls=[...root.querySelectorAll('button')],edges=[],escapes=[];for(let i=0;i<controls.length;i++)for(const action of ['nav-left','nav-right','nav-up','nav-down']){controls[i].focus();await window.__editorPreview.controllerAction(action);const to=controls.indexOf(document.activeElement);edges.push([i,to]);if(to<0)escapes.push([i,action])}const reached=new Set([2]);for(let p=0;p<3;p++)for(const [a,b]of edges)if(reached.has(a)&&b>=0)reached.add(b);return{reached:reached.size,escapes}});
 check(graph.reached===3&&!graph.escapes.length,height+' all three choices are reachable and directions cannot escape');
 await page.locator('[data-close-choice=cancel]').focus();await page.keyboard.press('Tab');check(await page.locator('[data-close-choice=discard]').evaluate(n=>n===document.activeElement),height+' Tab wraps inside confirmation');await page.keyboard.press('Shift+Tab');check(await page.locator('[data-close-choice=cancel]').evaluate(n=>n===document.activeElement),height+' reverse Tab wraps inside confirmation');
 await page.evaluate(()=>window.__editorPreview.controllerAction('back'));
 check(await modal.count()===0&&await page.locator('.editor-dialog').count()===1,height+' B only cancels this exit');
 check(await page.locator('[data-editor-action=close]').evaluate(n=>n===document.activeElement),height+' cancel restores the previous editor focus');
 check(await writes()===beforeCloseWrites&&JSON.stringify(await saved())===beforeClose,height+' cancel preserves draft without settings writes');
 await page.locator('.editor-overlay').dispatchEvent('pointerdown');await modal.waitFor();await page.keyboard.press('Escape');check(await modal.count()===0,height+' backdrop exit and Esc cancel share the guard');
 await page.evaluate(()=>window.__editorPreview.controllerAction('back'));await modal.waitFor();await page.locator('[data-close-choice=discard]').click();await page.waitForFunction(()=>window.__editorPreview.closed);
 check(await writes()===beforeCloseWrites&&JSON.stringify(await saved())===beforeClose,height+' explicit discard closes without saving');
 await reopen();await select(0);await record([{source:'controller',code:'b'}]);await page.evaluate(()=>window.__editorPreview.controllerAction('back'));await modal.waitFor();
 const saveBefore=await writes();await page.locator('[data-close-choice=save]').focus();await page.evaluate(()=>window.__editorPreview.controllerAction('confirm'));await page.waitForFunction(()=>window.__editorPreview.closed);
 check(await writes()===saveBefore+1&&(await saved()).buttonMapping.rules.shortcutRules[0].inputs[0].code==='b',height+' controller A saves once and exits only after success');
 await reopen();check(await page.locator('[data-editor-action=apply]').isDisabled()&&!await page.locator('[data-editor-action=apply]').evaluate(n=>n.classList.contains('has-changes')),height+' reopened saved rules clear the blue state');
 await select(0);await record([{source:'controller',code:'x'}]);await page.evaluate(()=>{const p=window.__editorPreview;p.closeSaveOriginal=p.save;p.save=(expected,patch)=>({ok:false,reason:'write-failed',currentRevision:p.settings.input.revision,value:structuredClone(p.settings.input)})});
 await page.locator('[data-editor-action=close]').click();await page.locator('[data-close-choice=save]').click();await page.locator('.editor-close-error').waitFor();
 check((await page.locator('.editor-close-error').innerText()).includes('保存失败')&&await page.locator('.editor-dialog').count()===1,height+' failed save stays open with a visible failure');
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const afterFailure=await page.evaluate(()=>({choice:document.activeElement?.dataset.closeChoice,tag:document.activeElement?.tagName,cls:document.activeElement?.className,disabled:document.activeElement?.disabled}));
 check(['cancel','save'].includes(afterFailure.choice)&&!afterFailure.disabled,height+' immediate failure retains a usable focused control');
 // Hold the second failure until the disabled controls have actually rendered.
 await page.evaluate(()=>{const p=window.__editorPreview,fail=p.save;p.save=(...args)=>new Promise(resolve=>{p.finishFailedSave=()=>resolve(fail(...args));});});
 await page.locator('[data-close-choice=save]').click();
 await page.waitForFunction(()=>window.__editorPreview.finishFailedSave&&document.querySelectorAll('[data-close-choice]:disabled').length===3);
 await page.evaluate(()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur();});
 check(await page.evaluate(()=>document.activeElement===document.body),height+' pending failure has no focused button');
 await page.evaluate(()=>window.__editorPreview.finishFailedSave());
 await page.locator('.editor-close-error').waitFor();
 check(await page.locator('[data-close-choice=cancel]').evaluate(n=>n===document.activeElement&&!n.disabled),height+' failed save restores usable modal focus');
 await page.evaluate(()=>{const p=window.__editorPreview;p.save=p.closeSaveOriginal});await page.locator('[data-close-choice=save]').click();await page.waitForFunction(()=>window.__editorPreview.closed);
 await reopen();await select(0);await record([{source:'controller',code:'b'}]);await page.evaluate(()=>window.__editorPreview.failNativeSync=true);await page.locator('[data-editor-action=close]').click();await page.locator('[data-close-choice=save]').click();await page.locator('.editor-close-error').waitFor();
 check((await page.locator('.editor-close-error').innerText()).includes('未同步')&&await page.locator('.editor-dialog').count()===1,height+' native synchronization failure cannot silently exit');
 await page.evaluate(()=>window.__editorPreview.failNativeSync=false);await page.locator('[data-close-choice=save]').click();await page.waitForFunction(()=>window.__editorPreview.closed);
 await reopen();await select(0);await record([{source:'controller',code:'x'}]);await page.evaluate(()=>{const p=window.__editorPreview;p.closeSaveOriginal=p.save;p.closeSaveCalls=0;p.save=async(...args)=>{p.closeSaveCalls++;await new Promise(r=>setTimeout(r,140));return p.closeSaveOriginal(...args)}});await page.locator('[data-editor-action=close]').click();
 await page.locator('[data-close-choice=save]').click();check(await modal.locator('button:disabled').count()===3,height+' saving locks all exit choices');await page.evaluate(()=>window.__editorPreview.controllerAction('back'));check(await modal.count()===1,height+' B cannot discard during an active save');
 await page.waitForFunction(()=>window.__editorPreview.closed);check(await page.evaluate(()=>window.__editorPreview.closeSaveCalls)===1,height+' save-and-exit uses one transaction');await page.evaluate(()=>{const p=window.__editorPreview;p.save=p.closeSaveOriginal});
 await reopen();const pendingWrites=await writes();await page.locator('.new-action').click();await page.locator('[data-editor-action=close]').click();await page.locator('[data-close-choice=save]').click();
 check((await page.locator('.editor-close-error').innerText()).includes('新建')&&await writes()===pendingWrites,height+' unfinished action is never silently omitted by save-and-exit');
 await page.locator('[data-close-choice=cancel]').click();check(await page.locator('.rule-row.creating').count()===1,height+' cancelling exit preserves the unfinished action');await page.locator('.creation-cancel').click();
 await select(0);await record([{source:'controller',code:'y'}]);await page.locator('.rule-row').first().click();await page.evaluate(()=>window.__editorPreview.controllerAction('back'));check(await modal.count()===0&&await page.locator('.editor-dialog').count()===1,height+' first B only leaves card management');await page.evaluate(()=>window.__editorPreview.controllerAction('back'));await modal.waitFor();await page.locator('[data-close-choice=cancel]').click();
 await page.screenshot({path:path.join(out,'unsaved-editor-'+height+'.png')});await page.locator('[data-editor-action=discard]').click();await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]')?.disabled);
}
// Two consecutive CAS conflicts retain the draft and stop after one retry.
await select(0);await record([{source:'controller',code:'y'}]);await page.evaluate(()=>{const p=window.__editorPreview;p.originalSave=p.save;p.attempts=0;p.save=()=>{p.attempts++;p.settings.input.revision++;return{ok:false,reason:'revision-conflict',currentRevision:p.settings.input.revision,value:structuredClone(p.settings.input)}}});let n=await writes();await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(()=>window.__editorPreview.attempts===2);check(await writes()===n&&(await page.locator('.status-bubble').innerText()).includes('草稿已保留'), 'double revision conflict keeps draft and performs only one retry');await page.evaluate(()=>{const p=window.__editorPreview;p.save=p.originalSave});await page.locator('[data-editor-action=discard]').click();await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]').disabled);
// Durable save and runtime-sync error are distinct, and the editor can retry.
await select(0);await record([{source:'controller',code:'y'}]);await page.evaluate(()=>window.__editorPreview.failNativeSync=true);n=await writes();await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(n=>window.__editorPreview.writes>n,n);await page.locator('.status-bubble').waitFor();check((await page.locator('.status-bubble').innerText()).includes('未同步')&&!await page.locator('[data-editor-action=apply]').isDisabled(),'editor reports saved/native sync failure and keeps retry available');await page.evaluate(()=>window.__editorPreview.failNativeSync=false);await apply();
// Preset editing returns a draft to its owner and never writes global data.
const beforePreset=JSON.stringify(await saved()),beforePresetWrites=await writes();await page.evaluate(rows=>window.__editorPreview.setPreset({name:'审计预设',rules:rows,apps:[]}),defaults);await page.locator('.rule-row').first().waitFor();await select(0);await record([{source:'controller',code:'b'}]);await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(()=>!!window.__editorPreview.presetApplied);check(await writes()===beforePresetWrites&&JSON.stringify(await saved())===beforePreset,'preset apply never overwrites the global document');check(await page.evaluate(()=>window.__editorPreview.presetApplied[0].inputs[0].code==='b'),'preset apply returns the changed rule to its outer owner');await select(0);await record([{source:'controller',code:'x'}]);await page.locator('[data-editor-action=close]').click();await page.locator('.editor-close-dialog').waitFor();await page.locator('[data-close-choice=cancel]').click();check(await page.locator('.editor-close-dialog').count()===0&&!await page.locator('[data-editor-action=apply]').isDisabled(),'preset close confirmation can keep the unapplied draft');await page.locator('[data-editor-action=close]').click();await page.locator('[data-close-choice=discard]').click();check(await writes()===beforePresetWrites&&JSON.stringify(await saved())===beforePreset,'discarding preset edits leaves global data intact');
await page.evaluate(()=>window.__editorPreview.setPreset(null));await page.locator('.rule-row').first().waitFor();
// Retired mode documents must never override ordinary global shortcut editing.
await page.evaluate(rows=>{const p=window.__editorPreview;p.settings.input.startupObservedBoot='audit-boot';p.settings.input.bootModeShortcuts={schema:1,mode:'steam',boot:'audit-boot',rules:rows};p.settings.input.buttonMapping.rules={shortcutRules:rows,shortcutRulesInitialized:true}},defaults);await reopen();await page.locator('.rule-row').first().click();await page.getByRole('switch').click();await page.locator('.action-manage-cancel').click();await apply();check(await page.evaluate(()=>window.__editorPreview.settings.gamepad.enabled===false),'retired mode does not override the globally disabled summon');await reopen();check(await page.locator('.rule-row.disabled').count()===1,'reopen follows global changes despite a stale mode shortcut copy');
// A recording-start error must leave the existing input untouched and allow retry.
await select(0);const beforeRecording=JSON.stringify(await saved()),nRecording=await writes();await page.evaluate(()=>window.__editorPreview.failRecording=true);await page.locator('.record-action').click();await page.waitForFunction(()=>!document.querySelector('.record-action')?.disabled);check(await writes()===nRecording&&JSON.stringify(await saved())===beforeRecording,'recording-start failure cannot alter a saved input');await page.evaluate(()=>window.__editorPreview.failRecording=false);
// Card failure injection: retain the saved switch and retry only native synchronization.
await page.evaluate(()=>{window.__editorPreview.failNativeSync=true;return window.__editorPreview.mountCard(true)});await page.locator('.shortcut-toggle').first().waitFor();n=await writes();const old=(await saved()).buttonMapping.rules.shortcutRules[0].enabled;await page.locator('.shortcut-toggle').first().click();await page.waitForFunction(n=>window.__editorPreview.writes>n,n);check((await saved()).buttonMapping.rules.shortcutRules[0].enabled===!old,'card native sync failure preserves the successfully saved switch');check((await page.locator('.status-line').first().innerText()).includes('同步失败')&&await page.getByRole('button',{name:'重试同步',exact:true}).count()===1,'card exposes synchronization failure and retry');n=await writes();await page.evaluate(()=>window.__editorPreview.failNativeSync=false);await page.getByRole('button',{name:'重试同步',exact:true}).click();await page.getByRole('button',{name:'重试同步',exact:true}).waitFor({state:'detached'});check(await writes()===n,'card retry synchronizes native without a second settings write');
// A disabled broken binding may be retained, but the card must not silently re-enable it.
await page.evaluate(async()=>{const p=window.__editorPreview;await p.mountCard(false);p.settings.input.buttonMapping.rules={shortcutRules:[{id:'broken-disabled',origin:'native-default',defaultKey:'enabled',enabled:false,actionId:'window.summon',inputs:[],trigger:'press',params:{}}],shortcutRulesInitialized:true};await p.mountCard(true)});await page.locator('.shortcut-toggle').first().waitFor();n=await writes();await page.locator('.shortcut-toggle').first().click();await page.waitForFunction(()=>!document.querySelector('.shortcut-toggle')?.disabled);check(await writes()===n&&(await saved()).buttonMapping.rules.shortcutRules[0].enabled===false,'card cannot enable a binding with no real input');
// Failed card writes report the actual failure; a retry changes only its own rule.
await page.evaluate(async rows=>{const p=window.__editorPreview;await p.mountCard(false);p.settings.input.buttonMapping.rules.shortcutRules=[rows[0],{...rows[1],id:'disabled-unavailable',enabled:false,inputs:[{source:'oem',code:'offline'}]}];p.save=(expected,patch)=>({ok:false,reason:'write-failed',currentRevision:p.settings.input.revision,value:structuredClone(p.settings.input)});await p.mountCard(true)},defaults);await page.locator('.shortcut-toggle').first().waitFor();n=await writes();const beforeCardFail=JSON.stringify(await saved());await page.locator('.shortcut-toggle').first().click();await page.waitForFunction(()=>!document.querySelector('.shortcut-toggle')?.disabled);check(await writes()===n&&JSON.stringify(await saved())===beforeCardFail,'card write failure retains the saved document');check((await page.locator('.status-line').first().innerText()).includes('配置写入失败'),'card write failure reports a write failure rather than an invented concurrent change');await page.evaluate(()=>{const p=window.__editorPreview;p.save=p.originalSave});await page.locator('.shortcut-toggle').first().click();await page.waitForFunction(n=>window.__editorPreview.writes>n,n);check((await saved()).buttonMapping.rules.shortcutRules[1].enabled===false&& (await saved()).buttonMapping.rules.shortcutRules[1].inputs[0].code==='offline','card edits remain saveable while a disabled unavailable binding is retained');
await page.evaluate(async()=>{const p=window.__editorPreview;await p.mountCard(false);p.settings.input.buttonMapping.rules={shortcutRulesInitialized:true,shortcutRules:'damaged'};await p.mountCard(true)});await page.locator('.shortcut-editor-open').waitFor();check(await page.locator('.shortcut-toggle').count()===0&&(await page.locator('.status-line').first().innerText()).includes('规则表异常'),'control-page card never reseeds an initialized damaged table and exposes recovery');
check(errors.length===0,'no browser runtime exceptions');fs.writeFileSync(path.join(out,'SAVED-INPUTS.json'),JSON.stringify(exports,null,2));fs.writeFileSync(path.join(out,'CONTROL-SAVED-INPUTS.json'),JSON.stringify(controlExports,null,2));fs.writeFileSync(path.join(out,'ACCEPTANCE.json'),JSON.stringify({pass:true,checks,errors,defaults:8,newOutputs:actions.length,resolutions:[720,800],settingsIo:'memory',physicalInput:false},null,2));console.log('PASS '+checks.length+' actual editor/card full save checks');
}catch(error){fs.writeFileSync(path.join(out,'FAILED-ACCEPTANCE.json'),JSON.stringify({pass:false,checks,errors,error:String(error)},null,2));if(page){await page.screenshot({path:path.join(out,'failure.png')});if(explicit)fs.writeFileSync(path.join(out,'failure.html'),await page.content())}throw error}finally{await session.close()}

}
});
