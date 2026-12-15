import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import{createRequire}from'node:module';
import {launchBootBrowser,writeBootFixtureFile,displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import{buildEditorPreview}from'./controller_shortcut_editor_preview.mjs';
const requested=process.env.YMCC_DATA_AUDIT_OUT??process.env.YMCC_UI_BROWSER_OUT;
await withBrowserFixtureOutput(requested,async out=>{
const baseline=process.env.YMCC_DATA_AUDIT_BASELINE;
let memorySettings;
if(baseline){
 const file=path.join(displayOwnerDirectory(baseline),'yeman-settings.json');
 const stat=fs.lstatSync(file);
 assert(stat.isFile()&&!stat.isSymbolicLink()&&stat.size<=16*1024*1024,'Invalid data audit baseline');
 memorySettings=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
}else{
 memorySettings={input:{},gamepad:{enabled:true},quickApps:{apps:Array.from({length:5},(_,i)=>({id:'audit-'+i,name:'App '+i,future:{keep:i}}))}};
}
const {html}=await buildEditorPreview({memorySettings});
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR;
assert(runtime,'Set YMCC_UI_BROWSER_MODULE_DIR to the workspace browser tools node_modules directory');
const {chromium}=createRequire(path.join(runtime,'_task.cjs'))('playwright');
const run=await launchBootBrowser(()=>chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
const {browser:b}=run,checks=[],errors=[],check=(v,n)=>{assert(v,n);checks.push(n)};
let page;try{
page=await b.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1});page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
const url='http://ymcc-fixture.invalid/editor';
await page.route('**/*',route=>route.request().url()===url?route.fulfill({contentType:'text/html; charset=utf-8',body:html}):route.abort());
await page.goto(url);await page.locator('.rule-row').first().waitFor();
await page.evaluate(async()=>{const p=window.__editorPreview;p.originalSave=p.save;p.state({});for(const key of Object.keys(p.settings.gamepad))if(typeof p.settings.gamepad[key]==='boolean')p.settings.gamepad[key]=false;
const make=(id,actionId,inputs,params)=>({id,origin:'custom',enabled:true,actionId,inputs:inputs.map(([source,code])=>({source,code})),params,trigger:'press',holdMs:500,doubleWindowMs:500,intervalMs:150,extensionMetadata:{owner:id,future:[1,false,null]}});
const a=make('audit-A','monitor.toggle',[['controller','back'],['controller','y']],{operation:'toggle',extraParam:{opaque:17}}),b=make('audit-B','fan.switchPreset',[['controller','leftThumb']],{preset:'next'}),c=make('audit-C','keyboard.letter',[['keyboard','ControlLeft'],['keyboard','KeyK']],{key:'KeyJ'}),d=make('audit-D','display.frameRateControl',[['oem','m1'],['controller','a'],['keyboard','F14']],{operation:'set',fps:'60'}),over=make('audit-over','monitor.toggle',['a','b','x','y','lb'].map(code=>['controller',code]),{operation:'show'});
p.settings.input.buttonMapping.rules={...p.settings.input.buttonMapping.rules,futureContainer:{keep:19},shortcutRules:[a,b,c,d,over,{id:'audit-future',origin:'future',enabled:true,actionId:'future.vendor.action',inputs:[{source:'future',code:'raw-code'}],params:{opaque:17},metadata:{keep:true}},null,'opaque-raw',...Array.from({length:7},(_,i)=>make('audit-page-'+i,'monitor.toggle',[['controller',['a','b','x','y','lb','rb','start'][i]]],{operation:'toggle'}))]};p.settings.input.auditOtherOwner={untouched:[7,8]};p.auditInitial=structuredClone(p.settings);await p.setCatalog('two')});
await page.locator('.rule-row').first().waitFor();
const neutral=async()=>{await page.mouse.move(1,1);await page.evaluate(()=>document.activeElement.blur())};const select=async i=>{await page.locator('.rule-row').nth(i).click();await page.locator('.action-manage-cancel').click();await neutral()};
const param=async name=>{await page.waitForFunction(()=>!document.querySelector('.dd-menu'));await page.locator('.parameter-grid').getByRole('button',{name:'操作',exact:true}).click();await page.getByRole('option',{name,exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.dd-menu'))};
const state=()=>page.evaluate(()=>structuredClone(window.__editorPreview.settings));const summary=()=>page.locator('.output-summary b').innerText();
check((await page.locator('.rule-pagination').innerText()).includes('1 / 2'),'audit starts on first real page with hidden/opaque entries excluded');
const start=await state(),summaryBefore=await summary();
for(let i=0;i<60;i++){await page.locator('.rule-row').nth(i%4).hover();await page.locator('.rule-row').nth((i+1)%4).focus()}
check(JSON.stringify(await state())===JSON.stringify(start),'120 real DOM hover/focus operations preserve every settings field');check(await summary()===summaryBefore,'hover and controller focus do not change output edit target');check(await page.locator('.rule-context-popover').count()===0,'preview activity never opens action management');check(await page.locator('[data-editor-action=apply]').isDisabled(),'preview activity does not dirty a rule or enable Apply');
check(await page.evaluate(()=>window.__editorPreview.writes===0&&window.__editorPreview.nativeWrites===0),'hover/focus produces no durable or native writes');
await select(0);await param('隐藏监控');await page.locator('.rule-row').nth(1).hover();check(await page.locator('.device-vector [data-fill-for~=leftThumb][data-fill-active=true]').count()>0,'different action can be previewed while the first action has an unapplied edit');const draftSummary=await summary();const beforeApply=await state();await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(()=>window.__editorPreview.writes===1);
let saved=await state(),raw=saved.input.buttonMapping.rules.shortcutRules;
check(raw.find(r=>r?.id==='audit-A').params.operation==='hide','Apply saves the editing rule even when a different rule was being previewed');
check(JSON.stringify(raw.find(r=>r?.id==='audit-B'))===JSON.stringify(beforeApply.input.buttonMapping.rules.shortcutRules.find(r=>r?.id==='audit-B')),'hovered rule is not overwritten by Apply');
for(const id of ['audit-future','audit-over'])check(JSON.stringify(raw.find(r=>r?.id===id))===JSON.stringify(start.input.buttonMapping.rules.shortcutRules.find(r=>r?.id===id)),'unrelated save retains exact raw '+id+' record');
check(raw.includes(null)&&raw.includes('opaque-raw')&&raw.find(r=>r?.id==='audit-A').params.extraParam.opaque===17,'opaque entries and nested future parameter survive actual SFC save');
check(JSON.stringify(saved.input.buttonMapping.rules.futureContainer)===JSON.stringify(start.input.buttonMapping.rules.futureContainer)&&JSON.stringify(saved.input.auditOtherOwner)===JSON.stringify(start.input.auditOtherOwner),'original CAS deep merge preserves rule-container metadata and other input owners');
check(JSON.stringify(saved.quickApps)===JSON.stringify(start.quickApps),'shortcut Apply never touches the five quick-app records');
await page.evaluate(()=>window.__editorPreview.setCatalog('two'));await select(0);check((await page.locator('.parameter-grid').innerText()).includes('隐藏监控'),'saved parameter reopens as the exact same choice');
// Inject a real revision conflict at the repository boundary; execute the actual SFC merge/retry.
await param('显示监控');await page.evaluate(()=>{const p=window.__editorPreview;p.attempts=0;p.save=(revision,patch)=>{p.attempts++;if(p.attempts===1){const input=p.settings.input;input.revision++;input.buttonMapping.rules.shortcutRules.find(r=>r?.id==='audit-B').params.preset='aggressive';input.buttonMapping.rules.shortcutRules.find(r=>r?.id==='audit-future').metadata.latestOwner=88;input.auditOtherOwner.latest=99;return{ok:false,reason:'revision-conflict',currentRevision:input.revision,value:structuredClone(input)}}return p.originalSave(revision,patch)}});
const priorWrites=await page.evaluate(()=>window.__editorPreview.writes);await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(n=>window.__editorPreview.writes>n,priorWrites);
saved=await state();raw=saved.input.buttonMapping.rules.shortcutRules;check(await page.evaluate(()=>window.__editorPreview.attempts===2),'actual Apply retries a disjoint revision conflict exactly once');
check(raw.find(r=>r?.id==='audit-A').params.operation==='show'&&raw.find(r=>r?.id==='audit-B').params.preset==='aggressive','disjoint merge preserves current local edit and latest remote rule');
check(raw.find(r=>r?.id==='audit-future').metadata.latestOwner===88&&saved.input.auditOtherOwner.latest===99,'retry preserves latest unknown raw metadata and unrelated owner state');
// Concurrent same-rule edits must keep the current draft and show a human-readable conflict.
await param('隐藏监控');await page.evaluate(()=>{const p=window.__editorPreview;p.attempts=0;p.save=()=>{p.attempts++;p.settings.input.revision++;p.settings.input.buttonMapping.rules.shortcutRules.find(r=>r?.id==='audit-A').params.operation='toggle';return{ok:false,reason:'revision-conflict',currentRevision:p.settings.input.revision,value:structuredClone(p.settings.input)}}});
const beforeConflict=await page.evaluate(()=>window.__editorPreview.writes);await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(()=>window.__editorPreview.attempts===1);
check(await page.evaluate(n=>window.__editorPreview.writes===n,beforeConflict),'same-rule conflict does not perform another durable write');check((await state()).input.buttonMapping.rules.shortcutRules.find(r=>r?.id==='audit-A').params.operation==='toggle','same-rule conflict keeps the externally saved rule');
check((await page.locator('.parameter-grid').innerText()).includes('隐藏监控')&&!await page.locator('[data-editor-action=apply]').isDisabled(),'same-rule conflict retains the local draft for recovery');
check((await page.locator('.status-bubble').innerText()).includes('其他页面'),'same-rule conflict is actually visible in the editor instead of only internal status');
// Re-read the true saved state; failed saves must retain draft and report failure.
await page.evaluate(()=>{window.__editorPreview.save=window.__editorPreview.originalSave});await page.locator('[data-editor-action=discard]').click();await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]').disabled);await select(0);await param('显示监控');
await page.evaluate(()=>{const p=window.__editorPreview;p.save=()=>({ok:false,reason:'write-failed',currentRevision:p.settings.input.revision,value:structuredClone(p.settings.input)})});const failedBefore=await state();await page.locator('[data-editor-action=apply]').click();
check(JSON.stringify(await state())===JSON.stringify(failedBefore),'write failure preserves the entire original settings document');check((await page.locator('.status-bubble').innerText()).includes('保存失败'),'failed save reports failure without claiming Apply succeeded');check((await page.locator('.parameter-grid').innerText()).includes('显示监控'),'failed save leaves the user draft intact');await page.evaluate(()=>{window.__editorPreview.save=window.__editorPreview.originalSave});
// Page changes clear transient preview ownership and keep the saved rule identity.
await page.locator('[data-editor-action=discard]').click();await page.getByRole('button',{name:'下一页',exact:true}).click();check((await page.locator('.rule-pagination').innerText()).includes('2 / 2'),'second page contains only overflow actions');await page.locator('.rule-row').first().hover();await neutral();await page.getByRole('button',{name:'上一页',exact:true}).click();check(await page.locator('.rule-row').count()===10,'returning to first page keeps original row count without stale hover data');
check(errors.length===0,'no browser runtime errors in data/conflict simulations');
if(requested)writeBootFixtureFile(out,'BROWSER-DATA-ACCEPTANCE.json',JSON.stringify({checks,errors,actualSettingsWritten:false,nativeInputInjected:false,simulatedRepository:'original input CAS + actual SFC preservation and conflict merge',fixtureRawRecords:start.input.buttonMapping.rules.shortcutRules.length},null,2));console.log('PASS '+checks.length+' actual editor data/save/conflict checks');
}catch(error){
 writeBootFixtureFile(out,'FAILURE.json',JSON.stringify({error:String(error),checks,errors},null,2));
 if(page)await page.screenshot().then(bytes=>writeBootFixtureFile(out,'failure.png',bytes)).catch(()=>{});
 throw error;
}finally{await run.close()}
});
