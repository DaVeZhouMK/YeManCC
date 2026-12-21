// Actual editor acceptance for best-effort OEM recording and the mutually exclusive manual picker.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire}from'node:module';import{buildEditorPreview}from'./controller_shortcut_editor_preview.mjs';
import {launchBootBrowser,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
const requested=process.argv[2]&&!process.argv[2].startsWith('--')?process.argv[2]:process.env.YMCC_UI_BROWSER_OUT;
await withBrowserFixtureOutput(requested,async out=>{
const definitionCase=process.argv.includes('--case')?process.argv[process.argv.indexOf('--case')+1]:'';assert(['','definitions','rog-front'].includes(definitionCase),'Unknown recording browser selection');
const catalogReport=definitionCase==='definitions'?JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--native-catalog-report')+1],'utf8')):null;if(definitionCase==='definitions')assert(catalogReport?.pass&&catalogReport.selection==='definitions','Verified native definition report required');
const profiles=catalogReport?structuredClone(catalogReport.modelCatalogs):{};if(catalogReport){profiles.legacy=structuredClone(profiles['HandheldCompanion.Devices.GPDWin5']);for(const key of profiles.legacy.keys)delete key.keyboardContributions;}
const memorySettings={input:{virtualEnabled:false,outputTarget:{persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false}},gamepad:{enabled:false},quickApps:{apps:[]}};
const {html}=await buildEditorPreview({memorySettings,catalogProfiles:profiles,withGamepadEngine:!!definitionCase});
const url='http://ymcc-fixture.invalid/editor';
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR;
assert(runtime,'Set YMCC_UI_BROWSER_MODULE_DIR to the workspace browser tools node_modules directory');
const {chromium}=createRequire(path.join(runtime,'_task.cjs'))('playwright');
const run=await launchBootBrowser(()=>chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
const {browser}=run,checks=[],errors=[],receipts=[];let page;const check=(ok,name)=>{assert(ok,name);checks.push(name)},same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const base=()=>({id:'oem-recording-audit',origin:'custom',enabled:true,actionId:'window.summon',inputs:[{source:'controller',code:'lb'},{source:'controller',code:'rb'}],trigger:'press',holdMs:500,doubleWindowMs:500,intervalMs:150,params:{future:{keep:31}},metadata:{keep:91}});
try{page=await browser.newPage({viewport:{width:1280,height:720}});page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(String(e)));
await page.route('**/*',route=>route.request().url()===url?route.fulfill({contentType:'text/html; charset=utf-8',body:html}):route.abort());
await page.goto(url);await page.locator('.rule-row').first().waitFor();
const state=()=>page.evaluate(()=>structuredClone(window.__editorPreview.settings.input));const writes=()=>page.evaluate(()=>window.__editorPreview.writes);const reset=async profile=>{await page.evaluate(async({profile,row})=>{const p=window.__editorPreview;p.recordingDelay=0;p.failRecording=false;p.failRecordingStatus=false;delete p.nativeRecordingStateActive;p.failNativeSync=false;p.recordingSuppression={requested:true,pending:false,applied:false,failed:true};p.settings.input.revision++;p.settings.input.buttonMapping.rules={shortcutRules:[row],shortcutRulesInitialized:true,future:{keep:17}};await p.setCatalog(profile)},{profile,row:base()});await page.locator('.rule-row').first().waitFor()};
const start=async()=>{await page.locator('.record-action').click();await page.waitForFunction(()=>window.__editorPreview.recording);await page.waitForFunction(()=>document.querySelector('.combo-input-editor')?.dataset.recording==='true')};
const emit=async(inputs,released=true)=>page.evaluate(({inputs,released})=>window.__editorPreview.emit('shortcut.recording.gamepad',{inputs,released}),{inputs,released});
const rawKey=async(code,down)=>page.evaluate(({code,down})=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,key:code,bubbles:true})),{code,down});
const apply=async name=>{const n=await writes();await page.locator('[data-editor-action=apply]').click();await page.waitForFunction(n=>window.__editorPreview.writes>n,n);await page.waitForFunction(()=>document.querySelector('[data-editor-action=apply]')?.disabled);const input=await state();receipts.push({name,input});return input.buttonMapping.rules.shortcutRules.at(-1)};
const manual=()=>page.getByRole('button',{name:'专用键 / 背键',exact:true});const recorder=()=>page.getByRole('button',{name:'录制输入',exact:true});

if(definitionCase==='rog-front'){
 await page.evaluate(()=>{
  const profiles=window.__editorPreview.profiles;
  profiles.rogXbox=structuredClone(profiles.rog);
  profiles.rogXbox.familyId='asus-rog-ally-x';
  profiles.rogXbox.keys.push({keyId:'rog-xbox-guide',label:'Xbox',backIndex:null,physicalForm:'embedded',triggerCapability:'click-only',captureImplemented:true});
  profiles.win5={familyId:'gpd',supported:true,deviceClass:'HandheldCompanion.Devices.GPDWin5',
   keys:[['gamepad','Gamepad'],['keyboard','Keyboard'],['home','Home'],['gpd-menu','GPD Menu']].map(([keyId,label])=>({
    keyId,label,backIndex:null,physicalForm:keyId==='gpd-menu'?'embedded':'keyboard-vk',
    triggerCapability:keyId==='gpd-menu'?'click-only':'full',captureImplemented:true,
   }))};
 });
 const panels={
  rogXbox:[['cc','控制中心按键','command-center'],['lib','媒体库按键','library'],['rog-xbox-guide','Xbox 按键','xbox']],
  win5:[['gamepad','手柄键鼠切换','gamepad-mouse'],['keyboard','屏幕键盘','keyboard'],['home','返回桌面','home'],['gpd-menu','Menu','menu']],
 };
 for(const [profile,keys] of Object.entries(panels)){
  for(const [id,label,icon] of keys){
   await reset(profile);
   await manual().click();
   for(const selector of ['.oem-special-exterior .oem-capsule','.oem-input-group:first-child button']){
    const rows=await page.locator(selector).evaluateAll(items=>items.map(item=>[
     item.dataset.oemKey,item.textContent.trim(),item.querySelector('svg[aria-hidden=true]')?.dataset.icon]));
    check(same(rows,keys),profile+' '+selector+' physical IDs, names and glyphs '+JSON.stringify(rows));
   }
   await page.locator('.oem-input-keys [data-oem-key="'+id+'"]').click();
   const chip=page.locator('.combo-chip[data-input-source=oem]').filter({hasText:label});
   check(await chip.locator('svg[data-icon="'+icon+'"]').count()===1,id+' selected chip icon and name');
   if(id===keys[0][0]){
    for(const width of [1152,1280]){
     await page.setViewportSize({width,height:720});
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
     const fit=await page.locator('.oem-capsule,.oem-input-keys,.combo-chip,.oem-special-exterior,.oem-choice').evaluateAll(items=>items.every(item=>{
      const rect=item.getBoundingClientRect();
      return item.scrollWidth<=item.clientWidth+1&&item.scrollHeight<=item.clientHeight+1&&rect.left>=0&&rect.right<=innerWidth+1&&rect.top>=0&&rect.bottom<=innerHeight+1;
     }));
     check(fit,profile+' '+width+' labels fit');
     if(requested)writeBootFixtureFile(out,profile+'-'+width+'-keys.png',await page.screenshot({animations:'disabled'}));
    }
   }
   await page.locator('.confirm-oem-input').click();
   const saved=await apply(profile+' '+id);
   check(same(saved.inputs,[{source:'oem',code:id}]),id+' localized choice preserves key identity');
  }
 }
 for(const [code,key] of [['cc','F19'],['lib','F20']]){
  for(const order of ['only','keyboard-first','native-first','hid-and-keyboard','external','wrong-session','unverified-hid']){
   await reset('rogXbox');await start();
   await page.evaluate(({code,key,order})=>{
    const record=window.__editorPreview;
    const keyboard=down=>window.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code:key,key,bubbles:true}));
    const press={inputs:[{source:'oem',code}],released:true};
    const send=p=>record.emit('shortcut.recording.gamepad',p);
    if(order==='hid-and-keyboard'||order==='unverified-hid')send(press);
    if(order!=='only'&&order!=='native-first'&&order!=='unverified-hid')keyboard(true);
    if(order==='wrong-session')send({...press,session:'previous',rogSourceKey:key});
    if(!['wrong-session','external','unverified-hid'].includes(order))send({...press,rogSourceKey:key});
    if(order==='native-first')keyboard(true);
    if(order!=='only'&&order!=='unverified-hid')keyboard(false);
   },{code,key,order});
   await page.waitForFunction(()=>!window.__editorPreview.recording);
   const saved=await apply(code+' '+order);
   const external=order==='external'||order==='wrong-session';
   check(same(saved.inputs,external?[{source:'keyboard',code:key}]:[{source:'oem',code}]),code+' '+order+' canonical source');
   check(saved.params.rogSourceKey===(external||order==='unverified-hid'?undefined:key),code+' '+order+' preserves device qualification');
   check(saved.params.future.keep===31&&saved.actionId==='window.summon'&&saved.metadata.keep===91,code+' '+order+' preserves action and extensions');
  }
 }
 for(const shared of [false,true])for(const kind of ['record','manual']){
  const source=shared?'SharedVolumeDown':'VolumeDown';
  await page.evaluate(({shared,source})=>{
   const profiles=window.__editorPreview.profiles;
   profiles.vol=structuredClone(profiles.rogXbox);
   profiles.vol.deviceClass='HandheldCompanion.Devices.XboxROGAllyX';
   for(const k of profiles.vol.keys)if(k.keyId==='cc'||(shared&&k.keyId==='lib'))k.rogVolumeKey=source;
  },{shared,source});
  await reset('vol');
  if(kind==='manual'){
   await manual().click();
   await page.locator('.oem-input-keys [data-oem-key="cc"]').click();
   await page.locator('.confirm-oem-input').click();
  }else{
   await start();
   await page.evaluate(({shared,source})=>{
    const emit=p=>window.__editorPreview.emit('shortcut.recording.gamepad',p);
    const row={released:true,inputs:shared?[]:[{source:'oem',code:'cc'}],rogSourceKey:source};
    emit({...row,session:'stale'});emit({...row,released:false});emit(row);
   },{shared,source});
   await page.waitForFunction(()=>!window.__editorPreview.recording);
  }
  const saved=await apply(kind+' '+source);
  check(same(saved.inputs,[{source:'oem',code:'cc'}])&&saved.params.rogSourceKey===(kind==='manual'?undefined:source),kind+' '+source+' persisted');
  check(saved.params.future.keep===31&&saved.actionId==='window.summon',kind+' '+source+' action intact');
  check(await page.locator('.action-trigger-bubble').getByText(shared?'两键共用音量减':'音量减',{exact:true}).count()===1,kind+' '+source+' visible');
 }
 check(errors.length===0,'no ROG editor exceptions');
 if(requested)writeBootFixtureFile(out,'ACCEPTANCE.json',JSON.stringify({pass:true,selection:definitionCase,checks,receipts,errors},null,2));
 console.log('ROG front recorder checks:',checks.length);
}else if(definitionCase){
 for(const height of [720,800]){await page.setViewportSize({width:1280,height});
  await reset('HandheldCompanion.Devices.GPDWin5');await start();await rawKey('F13',true);await rawKey('F13',false);await page.waitForFunction(()=>!window.__editorPreview.recording);
  check((await page.locator('.combo-chip').innerText()).includes('F13')&&(await page.locator('.combo-chip').innerText()).includes('Gamepad'),height+' raw F13 explains native Gamepad contribution');
  let saved=await apply(height+'-f13-press');check(same(saved.inputs,[{source:'keyboard',code:'F13'}])&&saved.trigger==='press'&&saved.actionId==='window.summon',height+' successful F13 binding remains raw keyboard press');
  let input=await state();check(input.outputTarget.persona==='disabled'&&input.virtualEnabled===false,height+' recording and Apply preserve virtual disabled');
  check(saved.metadata.keep===91&&saved.params.future.keep===31,height+' source description preserves opaque saved metadata');
  const title=await page.locator('.combo-chip').getAttribute('title');check(title.includes('键盘')&&title.includes('F13')&&title.includes('保留'),height+' recorder states saved source and code');
  await reset('HandheldCompanion.Devices.GPDWin5');await start();await emit([{source:'oem',code:'gamepad'}],false);await emit([{source:'oem',code:'gamepad'}],true);await page.waitForFunction(()=>!window.__editorPreview.recording);
  saved=await apply(height+'-canonical-gamepad');check(same(saved.inputs,[{source:'oem',code:'gamepad'}]),height+' canonical Gamepad is never replaced by a guessed raw chord');
  check((await page.locator('.combo-chip').getAttribute('title')).includes('完整专用状态'),height+' canonical definition states exact configured-state boundary');
  await reset('HandheldCompanion.Devices.GPDWin5');await start();await rawKey('F13',true);await emit([{source:'oem',code:'gamepad'}],false);await rawKey('F13',false);await emit([{source:'oem',code:'gamepad'}],true);await page.waitForFunction(()=>!window.__editorPreview.recording);
  saved=await apply(height+'-mixed-retained');check(saved.inputs.length===2&&saved.inputs.some(i=>i.source==='keyboard'&&i.code==='F13')&&saved.inputs.some(i=>i.source==='oem'&&i.code==='gamepad'),height+' ambiguous raw and OEM events stay distinct inputs instead of a physical alias');
  await reset('HandheldCompanion.Devices.GPDWin5');await start();await emit([{source:'oem',code:'home'}],false);await emit([{source:'oem',code:'home'}],true);await page.waitForFunction(()=>!window.__editorPreview.recording);saved=await apply(height+'-home-distinct');check(same(saved.inputs,[{source:'oem',code:'home'}]),height+' real Home never aliases Gamepad');
  await reset('legacy');await start();await rawKey('F13',true);await rawKey('F13',false);await page.waitForFunction(()=>!window.__editorPreview.recording);check(!(await page.locator('.combo-chip').innerText()).includes('Gamepad'),height+' old hosts without definitions retain raw F13');saved=await apply(height+'-legacy-f13');check(same(saved.inputs,[{source:'keyboard',code:'F13'}]),height+' optional metadata absence cannot block no-virtual recording');
  await reset('HandheldCompanion.Devices.ClawG3E');await start();await emit([{source:'oem',code:'claw'}],false);await emit([{source:'oem',code:'claw'}],true);await page.waitForFunction(()=>!window.__editorPreview.recording);const triggers=await page.locator('.action-trigger-bubble').innerText();check(triggers.includes('按下')&&triggers.includes('双击')&&!triggers.includes('长按'),height+' MSI click-only forms are unchanged by keyboard expressions');
  await reset('HandheldCompanion.Devices.GPDWin5');await start();await rawKey('ControlLeft',true);await rawKey('F13',true);await rawKey('F13',false);await rawKey('ControlLeft',false);await page.waitForFunction(()=>!window.__editorPreview.recording);saved=await apply(height+'-modifier-kept');check(saved.inputs.some(i=>i.source==='keyboard'&&i.code==='ControlLeft')&&saved.inputs.some(i=>i.source==='keyboard'&&i.code==='F13'),height+' contributing chord metadata never swallows an explicit modifier');
  const boxes=await page.locator('.combo-chip,.record-action').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom}}));check(boxes.every(b=>b.x>=0&&b.right<=1280&&b.y>=0&&b.bottom<=height),height+' definition labels stay inside handheld viewport');
  await page.locator('.record-action').focus();await page.evaluate(()=>window.__editorPreview.controllerAction('nav-left'));check(await page.evaluate(()=>document.activeElement?.closest('.editor-dialog')!==null),height+' actual gamepad navigation retains editor ownership');
  if(requested)writeBootFixtureFile(out,'definitions-'+height+'.png',await page.screenshot());
 }
 check(errors.length===0,'definition editor has no runtime errors');if(requested)writeBootFixtureFile(out,'ACCEPTANCE.json',JSON.stringify({pass:true,selection:'definitions',checks,errors,resolutions:[720,800],hardwareInput:false,productionSettingsWritten:false,actualGamepadEngine:true},null,2));if(requested)writeBootFixtureFile(out,'SAVED-INPUTS.json',JSON.stringify(receipts,null,2));console.log('PASS '+checks.length+' no-virtual recording definition checks');
}
if(!definitionCase){
for(const height of[720,800]){await page.setViewportSize({width:1280,height});
 // Every available front/rear catalog key, including LIB, has the same fallback across an external focus edge.
 for(const profile of['rog','two','four']){await reset(profile);const keys=await page.evaluate(()=>structuredClone(window.__editorPreview.catalog.keys));
  for(const key of keys){await reset(profile);await start();if(key.keyId==='lib'){await page.waitForTimeout(300);check(await page.evaluate(()=>window.__editorPreview.recording),height+' suppression failure does not cancel LIB recording');check((await page.locator('.capture-status').innerText()).includes('仍可正常录制'),height+' failed suppression clearly permits fallback recording');}
   await page.evaluate(key=>{const p=window.__editorPreview,inputs=[{source:'oem',code:key}];p.emit('shortcut.recording.gamepad',{inputs,released:true});window.dispatchEvent(new Event('blur'));p.emit('shortcut.recording.stopped',{reason:'focus-lost'})},key.keyId);
   await page.waitForFunction(()=>!window.__editorPreview.recording);check((await page.locator('.combo-input-editor').innerText()).includes('已保留识别到的专用按键'),height+' '+profile+' '+key.keyId+' survives default-action focus loss');const r=await apply(height+'-'+profile+'-'+key.keyId+'-fallback');check(same(r.inputs,[{source:'oem',code:key.keyId}])&&r.metadata.keep===91,height+' '+key.keyId+' saves exact OEM identity and metadata after fallback');
  }
 }
 await reset('rog');await start();await page.evaluate(()=>{window.dispatchEvent(new Event('blur'));const p=window.__editorPreview,inputs=[{source:'oem',code:'lib'}];p.emit('shortcut.recording.gamepad',{inputs,released:true});p.emit('shortcut.recording.stopped',{reason:'focus-lost'})});await page.waitForFunction(()=>!window.__editorPreview.recording);check(!await page.locator('[data-editor-action=apply]').isDisabled(),height+' queued OEM receipt arriving just after blur is retained');await apply(height+'-blur-before-receipt');
 await reset('rog');const before=JSON.stringify(await state());await start();await page.evaluate(()=>{window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyK',key:'k',bubbles:true}));window.dispatchEvent(new Event('blur'))});await page.waitForTimeout(180);check(await page.locator('.combo-input-editor').getAttribute('data-recording')==='false'&&JSON.stringify(await state())===before&&await page.locator('[data-editor-action=apply]').isDisabled(),height+' ordinary keyboard focus loss still cancels and retains original binding');
 // Manual mode entirely replaces recording; catalog IDs remain source identities.
 await reset('rog');await manual().click();check(await page.locator('.record-action').count()===0&&await page.locator('[data-oem-picker]').count()===1,height+' manual method replaces the recorder');check(await page.locator('[data-oem-picker] [data-oem-key]').count()===5,height+' manual method contains all three ROG special and two rear keys');const n=await writes();await page.locator('[data-oem-picker] [data-oem-key=lib]').click();await page.locator('[data-oem-picker] [data-oem-key=m1]').click();check(await writes()===n&&!await page.evaluate(()=>window.__editorPreview.recording),height+' manual selection never arms native recording or writes settings');check((await page.locator('.combo-chips').innerText()).includes('LIB')&&(await page.locator('.mirror-selection').innerText()).includes('LIB'),height+' manual choice updates combination preview');await page.getByRole('button',{name:'使用所选按键',exact:true}).click();const manualRule=await apply(height+'-manual-lib-rear');check(same(manualRule.inputs,[{source:'oem',code:'lib'},{source:'oem',code:'m1'}]),height+' confirmed manual special/rear combination saves exact IDs');await page.evaluate(()=>window.__editorPreview.setCatalog('rog'));await page.locator('.rule-row').first().waitFor();check((await page.locator('.combo-chips').innerText()).includes('LIB'),height+' manual data reopens using the same saved rule');
 await manual().click();await page.locator('[data-oem-picker] [data-oem-key=ac]').click();await page.getByRole('button',{name:'取消选择',exact:true}).click();check((await page.locator('.combo-chips').innerText()).includes('LIB')&&!(await page.locator('.combo-chips').innerText()).includes('AC'),height+' cancel manual candidate restores the saved combo');await page.locator('[data-oem-picker] [data-oem-key=ac]').click();await recorder().click();check(await page.locator('[data-oem-picker]').count()===0&&await page.locator('.record-action').count()===1,height+' switching back removes manual selection and restores recording controls');check((await page.locator('.combo-chips').innerText()).includes('LIB'),height+' method switching does not erase the existing binding');
 await reset('four');await manual().click();await page.locator('[data-oem-picker] [data-oem-key=legionfrontl]').click();await page.locator('[data-oem-picker] [data-oem-key=legionr]').click();await page.locator('[data-oem-picker] [data-oem-key=legionm3]').click();await page.locator('[data-oem-picker] [data-oem-key=legiony2]').click();await page.locator('[data-oem-picker] [data-oem-key=legiony3]').click();check(await page.locator('.combo-chip').count()===4&&(await page.locator('.capture-status').last().innerText()).includes('最多选择 4'),height+' manual picker enforces four inputs without truncating existing selections');await page.getByRole('button',{name:'使用所选按键',exact:true}).click();await apply(height+'-manual-four');
 await reset('unavailable');await manual().click();check(await page.locator('[data-oem-picker] [data-oem-key=claw]').isDisabled()&&await page.locator('[data-oem-picker] [data-oem-key=m1]').isDisabled()&&!await page.locator('[data-oem-picker] [data-oem-key=qs]').isDisabled(),height+' unavailable keys are shown but cannot be selected');
 await reset('none');await manual().click();check(await page.locator('[data-oem-picker] [data-oem-key]').count()===0&&(await page.locator('[data-oem-picker]').innerText()).includes('当前设备没有'),height+' missing machine catalog does not fabricate OEM keys');
 await reset('rog');await start();await emit([{source:'oem',code:'lib'}],false);await manual().click();await page.waitForFunction(()=>!window.__editorPreview.recording);check(await page.locator('.record-action').count()===0&&await page.locator('[data-oem-picker]').count()===1,height+' switching method stops an active recording');check(await page.locator('[data-editor-action=apply]').isDisabled(),height+' method switch cancels the in-progress recording without changing original data');
 await reset('rog');await page.locator('.new-action').click();await manual().click();check(await page.locator('.creation-record-entry').count()===0,height+' new manual action has no second recording entry');await page.locator('[data-oem-picker] [data-oem-key=lib]').click();await page.locator('[data-oem-picker] [data-oem-key=m2]').click();await page.getByRole('button',{name:'使用所选按键',exact:true}).click();await page.locator('.creation-next').click();await page.locator('.output-summary').click();await page.locator('.output-categories').getByRole('button',{name:'系统动作',exact:true}).click();await page.locator('.output-choice').filter({hasText:'呼出 YMCC'}).click();await page.locator('.creation-finish').click();const created=await apply(height+'-new-manual');check(same(created.inputs,[{source:'oem',code:'lib'},{source:'oem',code:'m2'}]),height+' manual method participates in the original create/output/apply path');
 await reset('rog');await manual().click();await page.locator('[data-oem-picker] [data-oem-key=lib]').click();const bounds=await page.locator('.input-methods button,.oem-input-keys button,.oem-input-actions button').evaluateAll(nodes=>nodes.map(n=>{const b=n.getBoundingClientRect();return{x:b.x,y:b.y,right:b.right,bottom:b.bottom,height:b.height,width:b.width}}));check(bounds.every(b=>b.x>=0&&b.right<=1280&&b.y>=0&&b.bottom<=height&&b.height>=34&&b.width>30),height+' manual controls retain usable dimensions inside handheld viewport');await page.locator('[data-oem-picker] [data-oem-key=lib]').focus();check(await page.locator('[data-oem-picker] [data-oem-key=lib]').evaluate(n=>document.activeElement===n),height+' manual keys are real focusable controller buttons');const outputBounds=await page.locator('.output-summary').boundingBox();check(outputBounds.y+outputBounds.height<=height-16,height+' manual selector keeps the complete output action visible');await page.evaluate(()=>window.__editorPreview.navigate(-1,0));check(await page.locator('[data-oem-picker] [data-oem-key=ac]').evaluate(n=>document.activeElement===n),height+' shared controller spatial navigation moves LIB to AC');await page.evaluate(()=>document.activeElement.click());check(await page.locator('[data-oem-picker] [data-oem-key=ac]').getAttribute('aria-pressed')==='true',height+' controller confirmation toggles the focused real OEM choice');
 if(requested)writeBootFixtureFile(out,'manual-'+height+'.png',await page.screenshot());
}
// Status polling is optional for capture, and a real native stop cannot leave a phantom recorder.
await reset('rog');await page.evaluate(()=>window.__editorPreview.failRecordingStatus=true);await start();await page.waitForTimeout(300);check(await page.locator('.combo-input-editor').getAttribute('data-recording')==='true','failed suppression-status read does not cancel fallback recording');await emit([{source:'oem',code:'lib'}]);await page.waitForFunction(()=>!window.__editorPreview.recording);await apply('status-read-fallback');
await reset('rog');await start();await page.evaluate(()=>window.__editorPreview.nativeRecordingStateActive=false);await page.waitForTimeout(350);check(await page.locator('.combo-input-editor').getAttribute('data-recording')==='false'&&await page.locator('[data-editor-action=apply]').isDisabled(),'a confirmed stopped native recorder leaves no phantom active capture');
// A delayed start must not reactivate a closed editor.
await reset('rog');await page.evaluate(()=>window.__editorPreview.recordingDelay=250);await page.locator('.record-action').click();await page.locator('[data-editor-action=close]').click();await page.waitForTimeout(350);check(await page.evaluate(()=>window.__editorPreview.closed&&!window.__editorPreview.recording),'late arming receipt cannot reactivate recording after closing');
check(errors.length===0,'no browser exceptions in OEM recording and manual selection flows');if(requested)writeBootFixtureFile(out,'ACCEPTANCE.json',JSON.stringify({pass:true,checks,errors,resolutions:[720,800],hardwareInput:false,productionSettingsWritten:false},null,2));if(requested)writeBootFixtureFile(out,'SAVED-INPUTS.json',JSON.stringify(receipts,null,2));console.log('PASS '+checks.length+' actual OEM recording/manual picker checks');
}
}catch(e){
 writeBootFixtureFile(out,'FAILURE.json',JSON.stringify({error:String(e),checks,errors},null,2));
 if(page)await page.screenshot().then(bytes=>writeBootFixtureFile(out,'failure.png',bytes)).catch(()=>{});
 throw e;
}finally{await run.close()}
});
