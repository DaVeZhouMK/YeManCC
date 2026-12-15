// Real creation wizard at physical sizes and Windows scaling equivalents.
// Native recording/settings boundaries are memory-only.
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {buildEditorPreview} from './controller_shortcut_editor_preview.mjs';
import {launchBootBrowser,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
const args=process.argv.slice(2);
const requested=args[0]&&!args[0].startsWith('--')?args.shift():process.env.YMCC_UI_BROWSER_OUT;
if(args.length>1||args.length&&args[0]!=='--output-step-focus')throw Error('Unknown creation selection');
const outputStepFocus=args.length===1;
await withBrowserFixtureOutput(requested,async out=>{
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR;
assert(runtime,'Set YMCC_UI_BROWSER_MODULE_DIR to the workspace browser tools node_modules directory');
const {chromium}=createRequire(path.join(runtime,'_creation.cjs'))('playwright');
const memorySettings={input:{},gamepad:{enabled:true,bDoubleMinimize:true,startDoubleF7:true,tdpShortcut:true,fpsShortcut:true,killGame:true,openKeyboard:true,returnDesktop:true,mouseToggle:true,mouseBackend:'joyxoff'},quickApps:{apps:[]}};
const {html,manifest}=await buildEditorPreview({memorySettings,withGamepadEngine:outputStepFocus});
const run=await launchBootBrowser(()=>chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
const {browser}=run,results=[],errors=[],checks=[],failures=[];let page;
async function openEditor(page){
 const url='http://ymcc-fixture.invalid/editor';
 await page.route('**/*',route=>route.request().url()===url?route.fulfill({contentType:'text/html; charset=utf-8',body:html}):route.abort());
 await page.goto(url);
}
const capture=async name=>writeBootFixtureFile(out,name,await page.screenshot({type:'png',fullPage:true}));
const matrix=[{width:1280,height:720,name:'1280x720'},{width:1280,height:800,name:'1280x800'},{width:1920,height:1080,name:'1920x1080'},{width:2560,height:1440,name:'2560x1440'},{width:3840,height:2160,name:'3840x2160'},{width:1024,height:576,dpr:1.25,name:'1280x720-at-125pct'},{width:1024,height:640,dpr:1.25,name:'1280x800-at-125pct'},{width:853,height:480,dpr:1.5,name:'1280x720-at-150pct'},{width:853,height:533,dpr:1.5,name:'1280x800-at-150pct'},{width:960,height:540,dpr:2,name:'1920x1080-at-200pct'},{width:1366,height:768,name:'1366x768'},{width:1600,height:900,name:'1600x900'}];
function check(ok,name,detail){checks.push({name,pass:!!ok});if(!ok)failures.push({name,detail})}
async function inspect(name,size){
 const metrics=await page.evaluate(()=>{const root=document.querySelector('.rule-editor-card');const rect=el=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}};const shown=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'};
 const r=rect(root),children=[...root.children].filter(shown).map(el=>({tag:el.className,...rect(el)}));
 const selectors=['.recorder-bubble','.action-trigger-bubble','.output-bubble','.creation-guide','.creation-controls','.io-flow'];const panels=selectors.flatMap(s=>[...root.querySelectorAll(s)].filter(shown).map(el=>({selector:s,...rect(el),scroll:el.scrollWidth,client:el.clientWidth})));
 const clipped=[...root.querySelectorAll('.seg-main,.dd-selected-label,.field-label,.creation-guide b,.creation-controls button,.record-action,.combo-section-head strong,.output-change')].filter(shown).filter(el=>el.scrollWidth>el.clientWidth+2||el.scrollHeight>el.clientHeight+2).map(el=>({tag:el.className,text:el.textContent,...rect(el),scroll:[el.scrollWidth,el.scrollHeight],client:[el.clientWidth,el.clientHeight]}));
 const buttons=[...root.querySelectorAll('.action-trigger-bubble .seg-btn,.creation-controls button,.record-actions button,.creation-record-entry')].filter(shown).map(el=>({text:el.textContent,...rect(el)}));const overlaps=[];for(let i=0;i<buttons.length;i++)for(let j=i+1;j<buttons.length;j++){const a=buttons[i],b=buttons[j];if(Math.min(a.right,b.right)-Math.max(a.x,b.x)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>1)overlaps.push([a.text,b.text])}
 const outside=panels.filter(p=>p.x<r.x-1||p.right>r.right+1);const thin=buttons.filter(b=>b.w<35||b.h<32);const overlapPanels=[];for(let i=1;i<children.length;i++)if(children[i].y<children[i-1].bottom-1)overlapPanels.push([children[i-1].tag,children[i].tag]);
 const scale=r.w/root.offsetWidth;
 const style=getComputedStyle(root);
 const leftInset=(parseFloat(style.paddingLeft)+parseFloat(style.borderLeftWidth))*scale;
 const rightInset=(parseFloat(style.paddingRight)+parseFloat(style.borderRightWidth))*scale;
 return{card:r,scale,leftInset,rightInset,panels,clipped,overlaps,outside,thin,overlapPanels,dialog:{scroll:document.querySelector('.editor-dialog').scrollWidth,client:document.querySelector('.editor-dialog').clientWidth},body:{scroll:document.documentElement.scrollWidth,client:innerWidth},step:document.querySelector('.creation-guide b')?.textContent,trigger:[...root.querySelectorAll('.seg-btn')].filter(shown).find(el=>el.classList.contains('active'))?.textContent};});
 results.push({size:size.name,state:name,...metrics});check(metrics.panels.length>0&&metrics.panels.every(p=>
  p.w>=metrics.card.w-40*metrics.scale&&
  Math.abs(p.x-metrics.card.x-metrics.leftInset)<=1&&
  Math.abs(metrics.card.right-p.right-metrics.rightInset)<=1),size.name+' '+name+' all step panels fill available width',metrics);check(!metrics.clipped.length,size.name+' '+name+' complete labels',metrics.clipped);check(!metrics.overlaps.length&&!metrics.overlapPanels.length,size.name+' '+name+' controls and sections do not overlap',{buttons:metrics.overlaps,panels:metrics.overlapPanels});check(!metrics.outside.length&&!metrics.thin.length,size.name+' '+name+' controls retain usable dimensions',{outside:metrics.outside,thin:metrics.thin});check(metrics.dialog.scroll<=metrics.dialog.client+2&&metrics.body.scroll<=metrics.body.client+2,size.name+' '+name+' no horizontal overflow',metrics.dialog);return metrics;
}
if(outputStepFocus){
 try{
  for(const size of [{width:1280,height:720,name:'1280x720'},{width:1280,height:800,name:'1280x800'},{width:1920,height:1080,name:'1080p100pct'},{width:1280,height:720,dpr:1.5,name:'1080p150pct'}]){
   const context=await browser.newContext({viewport:{width:size.width,height:size.height},deviceScaleFactor:size.dpr||1});page=await context.newPage();page.on('pageerror',error=>errors.push(String(error)));
   await openEditor(page);await page.locator('.rule-row').first().waitFor();await page.locator('.new-action').click();await page.locator('.creation-record-entry').click();
   await page.evaluate(()=>{const p=window.__editorPreview,inputs=[{source:'controller',code:'a'}];p.emit('shortcut.recording.gamepad',{inputs,released:false});p.emit('shortcut.recording.gamepad',{inputs,released:true})});await page.locator('.creation-next').waitFor();await page.locator('.creation-next').focus();
   await page.evaluate(()=>window.__editorPreview.controllerAction('confirm'));await page.waitForFunction(()=>document.querySelector('.creation-guide b')?.textContent.includes('3 / 4'));
   const focus=await page.evaluate(()=>({target:document.activeElement?.className,focused:document.activeElement?.classList.contains('focused'),output:document.activeElement?.matches('.output-summary'),text:document.activeElement?.tagName==='BODY'?'[body]':document.activeElement?.textContent?.slice(0,120)}));results.push({size,focus});check(focus.output&&focus.focused,size.name+' next-step controller confirm focuses change-output action',focus);
   if(failures.length)break;
   await page.evaluate(()=>window.__editorPreview.controllerAction('confirm'));check(await page.locator('.output-picker').count()===1,size.name+' following A opens output picker');
   await page.evaluate(()=>window.__editorPreview.controllerAction('back'));check(await page.locator('.output-picker').count()===0&&await page.locator('.editor-dialog').count()===1,size.name+' B only closes output picker');
   await page.waitForFunction(()=>document.activeElement?.matches('.output-summary.focused'));
   check(await page.locator('.output-summary').evaluate(el=>el===document.activeElement&&el.classList.contains('focused')),size.name+' B restores change-output focus');
   check(await page.locator('.rule-row.creating').count()===1&&await page.evaluate(()=>window.__editorPreview.writes===0),size.name+' retains new action without saving or cancelling');
   await context.close();
  }
  check(errors.length===0,'no browser exceptions',errors);
  writeBootFixtureFile(out,'OUTPUT-STEP-FOCUS.json',JSON.stringify({pass:failures.length===0,checks,failures,results,errors,selection:'output-step-focus',defaultLayoutExecuted:false,sourceManifest:manifest},null,2));
  console.log(JSON.stringify({checks:checks.length,failures,results},null,2));assert.equal(failures.length,0,'output-step focus regression');
 }finally{await run.close()}
 return;
}
try{
 for(const size of matrix){const context=await browser.newContext({viewport:{width:size.width,height:size.height},deviceScaleFactor:size.dpr||1});page=await context.newPage();page.on('pageerror',e=>errors.push({size:size.name,message:String(e)}));await openEditor(page);await page.locator('.new-action').click();await inspect('1-record',size);
 await page.locator('.creation-record-entry').click();await page.evaluate(()=>{const p=window.__editorPreview,inputs=[{source:'controller',code:'a'}];p.emit('shortcut.recording.gamepad',{inputs,released:false});p.emit('shortcut.recording.gamepad',{inputs,released:true})});await page.locator('.action-trigger-bubble').waitFor();
 for(const trigger of ['按下','长按','松开','双击','连发']){await page.locator('.action-trigger-bubble .seg-btn').filter({hasText:trigger}).click();await inspect('2-trigger-'+trigger,size);const dd=page.locator('.action-trigger-bubble .dd-trigger').first();if(await dd.count()){await dd.click();await page.getByRole('listbox').last().waitFor();const menu=await page.getByRole('listbox').last().boundingBox();check(menu.x>=-1&&menu.x+menu.width<=size.width+1&&menu.y>=-1&&menu.y+menu.height<=size.height+1,size.name+' '+trigger+' dropdown fits viewport',menu);await page.getByRole('listbox').last().getByRole('option').first().click();await page.waitForFunction(()=>!document.querySelector('[role=listbox]'));}}
 await page.locator('.action-trigger-bubble').scrollIntoViewIfNeeded();if(requested)await capture('trigger-'+size.name+'.png');
 await page.locator('.creation-next').click();await inspect('3-output',size);if(!await page.locator('.output-picker').isVisible())await page.locator('.output-summary').click();await page.locator('.output-choice').filter({hasText:'调节 TDP'}).click();await inspect('4-confirm',size);if(requested)await capture('finish-'+size.name+'.png');
 const beforeFinish=await page.evaluate(()=>JSON.stringify(window.__editorPreview.settings));await page.locator('.creation-finish').click();check(await page.locator('.creation-guide').count()===0,size.name+' finishing removes tutorial');check(await page.evaluate(()=>JSON.stringify(window.__editorPreview.settings))===beforeFinish,size.name+' finishing draft does not save implicitly');
 await page.locator('.new-action').click();await page.locator('.creation-cancel').click();check(await page.locator('.rule-row.creating').count()===0,size.name+' cancel removes draft');check(await page.evaluate(()=>window.__editorPreview.writes===0),size.name+' layout interactions never persist settings');
 console.log(size.name+' completed');await context.close();
 }
 check(errors.length===0,'no browser exceptions',errors);writeBootFixtureFile(out,'CREATION-LAYOUT-ACCEPTANCE.json',JSON.stringify({pass:!failures.length,matrix,checks,failures,errors,results,physicalInputInjected:false,productionSettingsWritten:false,sourceManifest:manifest},null,2));console.log(JSON.stringify({checks:checks.length,states:results.length,failures:failures.length,firstFailures:failures.slice(0,5)},null,2));assert.equal(failures.length,0,'Creation layout failed; inspect acceptance evidence');
}catch(error){
 writeBootFixtureFile(out,'FAILURE.json',JSON.stringify({error:String(error),checks,failures,results,errors},null,2));
 if(page&&!page.isClosed())await capture('failure.png');
 throw error;
}finally{await run.close()}
});
