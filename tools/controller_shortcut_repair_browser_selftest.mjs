// Actual editor round trips for explicit input repairs and independent output/trigger editing.
import path from 'node:path';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {buildEditorPreview} from './controller_shortcut_editor_preview.mjs';
import {launchBootBrowser,writeBootFixtureFile,fixtureOutputDirectory} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
const args=process.argv.slice(2);
const requested=args[0]&&!args[0].startsWith('--')?args.shift():process.env.YMCC_UI_BROWSER_OUT;
if(args.length>1||args.length&&args[0]!=='--normalized-repairs')throw Error('Unknown repair selection');
const focused=args.length===1;
const selection=focused?'normalized-repairs':'full';
// Compare only finished reports, never use a prior result to skip execution.
function sameFailure(out,reports){
 const current=path.dirname(fixtureOutputDirectory(out));
 if(!/^scratch-[a-z0-9]{6}$/i.test(path.basename(out))||!/^boot-file-ui-[a-z0-9]{6}$/i.test(path.basename(current)))return;
 const parent=path.dirname(current);
 let budget=4*1024*1024;
 for(const item of fs.readdirSync(parent,{withFileTypes:true})){
  if(!item.isDirectory()||!/^boot-file-ui-[a-z0-9]{6}$/i.test(item.name))continue;
  const owner=path.join(parent,item.name);
  if(!path.relative(current,owner))continue;
  try{
   fixtureOutputDirectory(owner);
   const children=fs.readdirSync(owner);
   const dir=children.length===1&&/^scratch-[a-z0-9]{6}$/i.test(children[0])
     ?fixtureOutputDirectory(path.join(owner,children[0])):owner;
   if(reports.every(([name,bytes])=>{
    const file=path.join(dir,name);
    const stat=fs.lstatSync(file,{throwIfNoEntry:false});
    if(!stat?.isFile()||stat.nlink!==1||stat.size!==bytes.length||budget<stat.size)return false;
    budget-=stat.size;
    return bytes.equals(fs.readFileSync(file));
   }))return dir;
  }catch{ /* Missing or inaccessible evidence cannot replace a fresh report. */ }
 }
}
await withBrowserFixtureOutput(requested,async out=>{
const root=process.cwd();
let model;
if(!focused){
 const req=createRequire(path.join(root,'package.json')),m={exports:{}};new Function('module','exports','require',req('esbuild').buildSync({entryPoints:[path.join(root,'src/bridge/controllerShortcutRules.ts')],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text)(m,m.exports,req);model=m.exports;
}
const memorySettings={input:{},gamepad:{enabled:false},quickApps:{apps:[]}};
const {html}=await buildEditorPreview({root,memorySettings});
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR;
if(!runtime)throw Error('Set YMCC_UI_BROWSER_MODULE_DIR to the workspace browser tools node_modules directory');
const {chromium}=createRequire(path.join(runtime,'_task.cjs'))('playwright');
const run=await launchBootBrowser(()=>chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
const {browser}=run,checks=[],failures=[],errors=[],receipts=[];let page;const check=(ok,name)=>{checks.push({name,pass:!!ok});if(!ok)failures.push(name)},same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const row=(patch={})=>({id:'repair',origin:'custom',enabled:true,actionId:'monitor.toggle',inputs:[{source:'controller',code:'a'}],trigger:'press',holdMs:500,doubleWindowMs:500,intervalMs:150,params:{operation:'hide',future:{keep:7}},metadata:{keep:19},...patch});
try{page=await browser.newPage({viewport:{width:1280,height:720}});page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(String(e)));
const url='http://ymcc-fixture.invalid/editor';
await page.route('**/*',route=>route.request().url()===url?route.fulfill({contentType:'text/html; charset=utf-8',body:html}):route.abort());
await page.goto(url);await page.locator('.rule-row').first().waitFor();await page.evaluate(()=>{const p=window.__editorPreview;p.originalSave=p.save});
const reset=async rows=>{await page.evaluate(async rows=>{const p=window.__editorPreview;p.save=p.originalSave;p.settings.input.revision++;p.settings.input.buttonMapping.rules={shortcutRules:rows,shortcutRulesInitialized:true,futureContainer:{keep:23}};await p.setCatalog('two')},rows);await page.locator('.rule-row').first().waitFor()};const state=()=>page.evaluate(()=>structuredClone(window.__editorPreview.settings.input));const writes=()=>page.evaluate(()=>window.__editorPreview.writes);const select=async i=>{await page.locator('.rule-row').nth(i).click();await page.locator('.action-manage-cancel').click()};
const record=async(inputs,creating=false)=>{await page.locator(creating?'.creation-record-entry':'.record-action').click();await page.waitForFunction(()=>window.__editorPreview.recording);await page.evaluate(inputs=>{const p=window.__editorPreview;p.emit('shortcut.recording.gamepad',{inputs,released:false});p.emit('shortcut.recording.gamepad',{inputs,released:true})},inputs);await page.waitForFunction(()=>!window.__editorPreview.recording)};
const apply=async name=>{
 const n=await writes();
 const button=page.locator('[data-editor-action=apply]');
 if(await button.isDisabled()){
  const input=await state();
  receipts.push({name,input,applied:false});
  check(false,name+' Apply disabled; no save performed');
  return input.buttonMapping.rules.shortcutRules;
 }
 await button.click();
 await page.waitForFunction(n=>window.__editorPreview.writes>n,n);
 await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]')?.disabled);
 const result=await state();
 receipts.push({name,input:result});
 return result.buttonMapping.rules.shortcutRules;
};
async function normalizedRepairs(height){
 for(const valid of [false,true])for(const field of ['trigger','params']){
  const trigger=field==='trigger';
  const name=(valid?'unchanged-':'repair-')+field+'-'+height;
  const expected=trigger?'press':'toggle';
  const raw=valid?row({params:{operation:'toggle',future:{keep:7}}}):row(trigger?{trigger:'future-trigger'}:{params:null});
  await reset([raw]);
  await select(0);
  const before=await writes();
  const original=(await state()).buttonMapping.rules.shortcutRules[0][field];
  if(trigger){
   await page.locator('.action-trigger-bubble .seg-btn').filter({hasText:'按下'}).click();
  }else{
   const dropdown=page.locator('.parameter-grid .dd-trigger').first();
   await dropdown.click();
   const menu=await dropdown.getAttribute('aria-controls');
   if(!menu)throw Error(name+' missing dropdown menu');
   await page.locator('[role="listbox"][id="'+menu+'"]').getByRole('option',{name:'显示 / 隐藏切换',exact:true}).click();
  }
  const button=page.locator('[data-editor-action=apply]');
  const disabled=await button.isDisabled();
  if(valid){
   const current=(await state()).buttonMapping.rules.shortcutRules[0];
   const writeCount=await writes()-before;
   check(disabled&&writeCount===0&&same(current,raw),name+' valid selection is a no-op');
   receipts.push({name,disabled,writeCount,unchanged:same(current,raw)});
   continue;
  }
  if(!disabled){
   await button.click();
   await page.waitForFunction(n=>window.__editorPreview.writes>n,before);
   await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]')?.disabled);
  }
  const input=await state();
  const rule=input.buttonMapping.rules.shortcutRules[0];
  const actual=trigger?rule?.trigger:rule?.params?.operation;
  const writeCount=await writes()-before;
  const outcome=disabled?'apply-disabled':writeCount!==1?'unexpected-write-count':actual!==expected?'wrong-value':'saved';
  receipts.push({name,input,original,expected,actual:actual??null,disabled,writeCount,outcome,applied:!disabled&&writeCount>0});
  check(outcome==='saved',name+' '+outcome);
  if(outcome==='saved'){
   const untouched=Object.keys(raw).filter(key=>key!==field);
   check(untouched.every(key=>same(rule[key],raw[key])),name+' preserves unrelated fields');
   await reset([rule]);
   await select(0);
   check(await button.isDisabled()&&await writes()===before+1,name+' clean after reopening');
  }
 }
}
for(const height of[720,800]){await page.setViewportSize({width:1280,height});
 if(focused){
  await normalizedRepairs(height);
  continue;
 }
 for(const trigger of model.CONTROLLER_TRIGGER_OPTIONS){await reset([row({actionId:'keyboard.letter',trigger:trigger.value,params:{key:'KeyJ',future:{keep:7}}})]);await select(0);await page.locator('.output-summary').click();await page.locator('.keyboard-hit-layer button[data-key-code="KeyK"]').click();const saved=(await apply('key-change-'+height+'-'+trigger.value))[0];check(saved.trigger===trigger.value,height+' keyboard key change preserves '+trigger.value);check(saved.params.key==='KeyK'&&same(saved.params.future,{keep:7}),height+' keyboard key change preserves future parameters '+trigger.value);check(saved.holdMs===500&&saved.doubleWindowMs===500&&saved.intervalMs===150,height+' key change preserves timing '+trigger.value);}
 await reset([row()]);await select(0);const beforeSame=await writes();await page.locator('.output-summary').click();await page.locator('.output-categories').getByRole('button',{name:'系统动作',exact:true}).click();await page.locator('.output-choice').filter({hasText:model.actionById('monitor.toggle').label}).click();
 check(await page.locator('[data-editor-action=apply]').isDisabled()&&await writes()===beforeSame,height+' same output alone makes no edit');
 await page.locator('.action-trigger-bubble .seg-btn').filter({hasText:'长按'}).click();
 let saved=(await apply('same-action-'+height))[0];check(saved.trigger==='hold'&&saved.params.operation==='hide'&&same(saved.params.future,{keep:7}),height+' selecting the same output retains parameter values and extensions');
 await reset([row()]);await page.locator('.new-action').click();await record([{source:'controller',code:'x'}],true);await page.locator('.action-trigger-bubble .seg-btn').filter({hasText:'长按'}).click();await page.locator('.creation-next').click();await page.locator('.output-summary').click();await page.locator('.output-categories').getByRole('button',{name:'键盘按键',exact:true}).click();await page.locator('.keyboard-hit-layer button[data-key-code="KeyK"]').click();await page.locator('.creation-finish').click();saved=(await apply('new-keyboard-hold-'+height)).at(-1);check(saved.trigger==='hold'&&saved.params.key==='KeyK',height+' newly chosen keyboard output respects the previous trigger step');
 const over=row({inputs:['a','b','x','y','lb'].map(code=>({source:'controller',code}))});await reset([over]);await select(0);await record(over.inputs.slice(0,4));saved=(await apply('repair-over-limit-'+height))[0];check(same(saved.inputs,over.inputs.slice(0,4)),height+' explicitly re-recording the visible four repairs the stored five');check(same(saved.metadata,{keep:19}),height+' input repair preserves rule metadata');
 await normalizedRepairs(height);
 await reset([row(),{id:'repair',actionId:null,metadata:{opaque:31}}]);await page.locator('.rule-row').first().click();await page.locator('.action-delete').click();saved=await apply('delete-collision-'+height);check(saved.length===1&&saved[0].actionId===null&&saved[0].metadata.opaque===31,height+' deleting a valid row leaves colliding opaque data intact');
 // Cancelling explicit repair must not carry input replacement intent into another change.
 await reset([over]);await select(0);await record(over.inputs.slice(0,4));await page.locator('[data-editor-action=discard]').click();await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]').disabled);await page.locator('.rule-row').first().click();await page.getByRole('switch').click();await page.locator('.action-manage-cancel').click();saved=(await apply('discard-repair-'+height))[0];check(saved.enabled===false&&same(saved.inputs,over.inputs),height+' discard clears explicit repair intent before a later enable switch save');
 // A same-value input repair is still an edit when a concurrent writer changes that input.
 await reset([over]);await select(0);await record(over.inputs.slice(0,4));await page.evaluate(()=>{const p=window.__editorPreview;p.attempts=0;p.save=(revision,patch)=>{p.attempts++;if(p.attempts>1)return p.originalSave(revision,patch);p.settings.input.revision++;p.settings.input.buttonMapping.rules.shortcutRules[0].inputs=[{source:'controller',code:'rb'}];return{ok:false,reason:'revision-conflict',currentRevision:p.settings.input.revision,value:structuredClone(p.settings.input)}}});const n=await writes();await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(()=>window.__editorPreview.attempts>=1);check(await page.evaluate(()=>window.__editorPreview.attempts===1)&&await writes()===n&&!await page.locator('[data-editor-action=apply]').isDisabled()&&(await page.locator('.status-bubble').innerText()).includes('草稿已保留'),height+' explicit same-value re-record detects a concurrent changed input and retains the draft');
 // Changing output type removes only the previous schema's owned parameters.
 await reset([row()]);await select(0);await page.locator('.output-summary').click();await page.locator('.output-categories').getByRole('button',{name:'系统动作',exact:true}).click();await page.locator('.output-choice').filter({hasText:model.actionById('fan.switchPreset').label}).click();saved=(await apply('change-type-'+height))[0];check(saved.actionId==='fan.switchPreset'&&saved.params.preset==='next'&&same(saved.params.future,{keep:7})&&saved.params.operation===undefined,height+' output type change retains unknown params and removes the old known operation');
 const defaultBroken={...model.nativeDefaultRule('returnDesktop'),trigger:'future-trigger',params:{future:{keep:91}},metadata:{keep:17}};await reset([defaultBroken]);await page.locator('[data-editor-action=restore]').click();saved=(await apply('repair-native-restore-'+height)).find(r=>r.defaultKey==='returnDesktop');check(saved.trigger==='press'&&same(saved.params.future,{keep:91})&&saved.metadata?.keep===17,height+' restore defaults repairs normalized raw fields and retains extension data');
 await reset([over,row({id:'remote'})]);await select(0);await record(over.inputs.slice(0,4));await page.evaluate(()=>{const p=window.__editorPreview;p.attempts=0;p.save=(revision,patch)=>{p.attempts++;if(p.attempts>1)return p.originalSave(revision,patch);p.settings.input.revision++;p.settings.input.buttonMapping.rules.shortcutRules[1].params.operation='show';return{ok:false,reason:'revision-conflict',currentRevision:p.settings.input.revision,value:structuredClone(p.settings.input)}}});const mergedRows=await apply('repair-disjoint-retry-'+height);check(mergedRows[0].inputs.length===4&&mergedRows[1].params.operation==='show'&&same(mergedRows[1].params.future,{keep:7}),height+' explicit repair survives a disjoint conflict retry and preserves remote parameters');
 if(requested)writeBootFixtureFile(out,'verified-'+height+'.png',await page.screenshot());
}
if(!focused){
await page.evaluate(rows=>window.__editorPreview.setPreset({name:'元数据预设',rules:rows,apps:[]}),[{...model.nativeDefaultRule('returnDesktop'),params:{future:{keep:91}},metadata:{keep:17}}]);await page.locator('.rule-row').first().waitFor();const presetBeforeWrites=await writes();await page.locator('[data-editor-action=restore]').click();await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(()=>!!window.__editorPreview.presetApplied);const preset=await page.evaluate(()=>structuredClone(window.__editorPreview.presetApplied));const restoredPreset=preset.find(r=>r.defaultKey==='returnDesktop');check(restoredPreset.metadata?.keep===17&&same(restoredPreset.params.future,{keep:91}),'preset restore preserves metadata and unknown parameters before returning its draft');check(await writes()===presetBeforeWrites,'preset restore does not perform a global write');
await page.evaluate(async rows=>{const p=window.__editorPreview;delete p.presetApplied;await p.setPreset({name:'输出切换预设',rules:rows,apps:[]})},[row()]);await page.locator('.rule-row').first().waitFor();await select(0);await page.locator('.output-summary').click();await page.locator('.output-categories').getByRole('button',{name:'系统动作',exact:true}).click();await page.locator('.output-choice').filter({hasText:model.actionById('fan.switchPreset').label}).click();await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(()=>!!window.__editorPreview.presetApplied);const changedPreset=await page.evaluate(()=>structuredClone(window.__editorPreview.presetApplied[0]));check(changedPreset.params.preset==='next'&&same(changedPreset.params.future,{keep:7})&&changedPreset.params.operation===undefined,'preset changing output preserves future params and removes only the previous owned parameter');
}
check(errors.length===0,'actual data round trips have no browser exceptions');
if(requested||failures.length){
 const sha256=data=>createHash('sha256').update(data).digest('hex');
 const identity={editor:sha256(html),fixture:sha256(fs.readFileSync(new URL(import.meta.url))),browser:browser.version()};
 const report={selection,identity,pass:!failures.length,checks,failures,errors,resolutions:[720,800],productionSettingsWritten:false};
 const reports=[['ACCEPTANCE.json',report],['SAVED-INPUTS.json',receipts]]
  .map(([name,value])=>[name,Buffer.from(JSON.stringify(value,null,2))]);
 const existing=!requested&&!process.env.YMCC_SIM_MANAGED_RUN&&sameFailure(out,reports);
 if(existing)console.error('Identical failure evidence reused: '+existing);
 else for(const [name,bytes] of reports)writeBootFixtureFile(out,name,bytes);
}
console.log(JSON.stringify({selection,checks:checks.length,failures},null,2));
if(failures.length)process.exitCode=1;
}catch(e){
 writeBootFixtureFile(out,'FAILURE.json',JSON.stringify({selection,error:String(e),checks,failures,errors},null,2));
 if(page)await page.screenshot().then(bytes=>writeBootFixtureFile(out,'failure.png',bytes)).catch(()=>{});
 throw e;
}finally{await run.close()}
});
