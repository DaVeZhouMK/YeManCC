// Actual editor plus production gamepad engine; memory-only native/storage ports.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import{createRequire}from'node:module';import{buildEditorPreview}from'./controller_shortcut_editor_preview.mjs';
import {launchBootBrowser,writeBootFixtureFile,fixtureOutputDirectory} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
const args=process.argv.slice(2);
const requested=args[0]&&!args[0].startsWith('--')?args.shift():process.env.YMCC_UI_BROWSER_OUT;
assert(!args.length||args.length===1&&args[0]==='--baseline','Unknown scale selection');
const baseline=args.length===1,root=process.cwd();
assert(!baseline||requested,'Baseline requires an explicit output directory');
await withBrowserFixtureOutput(requested,async out=>{
let prior;
if(requested&&!baseline){
 const dir=path.join(path.dirname(out),'baseline');
 if(fs.existsSync(dir)){
  const file=path.join(fixtureOutputDirectory(dir),'ACCEPTANCE.json');
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(stat){
   assert(stat.isFile()&&stat.size<=16*1024*1024,'Invalid scale baseline');
   prior=JSON.parse(fs.readFileSync(file,'utf8')).measurements;
   assert(Array.isArray(prior),'Missing baseline measurements');
  }
 }
}
const req=createRequire(path.join(root,'package.json')),mod={exports:{}};new Function('module','exports','require',req('esbuild').buildSync({entryPoints:['src/bridge/controllerShortcutRules.ts'],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text)(mod,mod.exports,req);const model=mod.exports,rows=model.NATIVE_DEFAULT_SHORTCUTS.map(d=>model.nativeDefaultRule(d.defaultKey));
const memorySettings={input:{buttonMapping:{rules:{shortcutRules:rows,shortcutRulesInitialized:true}}},gamepad:Object.fromEntries(rows.map(r=>[r.defaultKey,true])),quickApps:{apps:[]}};
const {html}=await buildEditorPreview({root,memorySettings,withGamepadEngine:true});
async function openEditor(page){
 const url='http://ymcc-fixture.invalid/editor';
 await page.route('**/*',route=>route.request().url()===url?route.fulfill({contentType:'text/html; charset=utf-8',body:html}):route.abort());
 await page.goto(url);
}
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR;
assert(runtime,'Set YMCC_UI_BROWSER_MODULE_DIR to workspace browser tools');
const {chromium}=createRequire(path.join(runtime,'_task.cjs'))('playwright');
const run=await launchBootBrowser(()=>chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
const {browser}=run,checks=[],failures=[],measurements=[],errors=[],receipts=[];let page;
const check=(ok,name,detail)=>{checks.push({name,pass:!!ok,detail});if(!ok)failures.push({name,detail})};
try{
 for(const item of [{w:1280,h:720,dpr:1},{w:1280,h:800,dpr:1},{w:1280,h:720,dpr:1.5},{w:1920,h:1080,dpr:1},{w:1536,h:864,dpr:1.25},{w:2560,h:1440,dpr:1},{w:3840,h:2160,dpr:1}]){
  const context=await browser.newContext({viewport:{width:item.w,height:item.h},deviceScaleFactor:item.dpr});page=await context.newPage();page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(String(e)));await openEditor(page);await page.locator('.record-action').waitFor();await page.evaluate(()=>window.__editorPreview.setCatalog('rog'));await page.locator('.record-action').waitFor();await page.waitForTimeout(60);
  const scale=Math.max(1,Math.min(item.w/1280,item.h/720));const geometry=await page.evaluate(()=>{const b=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}},root=document.querySelector('.editor-dialog'),first=document.querySelector('.rule-row b');return {root:b(root),title:b(first),font:parseFloat(getComputedStyle(first).fontSize),stageZoom:parseFloat(getComputedStyle(document.querySelector('.editor-stage')).zoom)||1,rootWidth:root.clientWidth,preview:b(document.querySelector('.preview-column')),edit:b(document.querySelector('.edit-column')),overlayBlur:getComputedStyle(document.querySelector('.editor-overlay')).backdropFilter}});
  if(item.w===1280&&prior){const previous=prior.find(m=>m.viewport.w===item.w&&m.viewport.h===item.h&&m.viewport.dpr===item.dpr);if(previous)check(Math.abs(geometry.title.h-previous.geometry.title.h)<.5&&Math.abs(geometry.preview.w-previous.geometry.preview.w)<.5&&Math.abs(geometry.edit.w-previous.geometry.edit.w)<.5,'approved baseline font and column geometry unchanged '+item.h+'@'+item.dpr,{before:previous.geometry,after:geometry});}
  check(Math.abs(geometry.stageZoom-scale)<.02,`${item.w}x${item.h}@${item.dpr} viewport-derived scale`,{expected:scale,geometry});check(geometry.root.x>=-1&&geometry.root.y>=-1&&geometry.root.x+geometry.root.w<=item.w+1&&geometry.root.y+geometry.root.h<=item.h+1,`${item.w}x${item.h} complete editor inside viewport`);
  check(Math.abs(geometry.root.w-(item.w-24*scale))<3&&Math.abs(geometry.root.h-(item.h-24*scale))<3,`${item.w}x${item.h} zoom uses the complete window without double shrinking`,geometry);
  if(item.w===1280)check(Math.abs(geometry.stageZoom-1)<.01,`${item.h} baseline and 150-percent DPI retain original sizes`);
  // Production engine must keep controller focus after the chosen button disables itself.
  await page.getByRole('button',{name:'专用键 / 背键',exact:true}).click();await page.locator('[data-oem-key="lib"]').filter({has:page.locator('small')}).count();await page.locator('button[data-oem-key="lib"]').click();await page.locator('.confirm-oem-input').focus();await page.evaluate(()=>window.__editorPreview.controllerAction('confirm'));
  const focus=await page.evaluate(()=>({tag:document.activeElement.tagName,classes:document.activeElement.className,disabled:document.activeElement.hasAttribute('disabled'),focused:document.activeElement.classList.contains('focused')}));check(!focus.disabled&&focus.focused&&focus.tag==='BUTTON',`${item.w}x${item.h} manual confirmation leaves visible usable controller focus`,focus);
  // Search the actual geometry resolver once, then replay every step through the real engine.
  const route=await page.evaluate(()=>{const p=window.__editorPreview,root=document.querySelector('.editor-overlay'),targets=[...root.querySelectorAll('button:not(:disabled):not([data-gp-ignore])')].filter(el=>{const r=el.getBoundingClientRect();return r.width&&r.height}),goal=root.querySelector('[data-editor-action=apply]'),start=document.activeElement;let q=[{el:start,steps:[]}],seen=new Set([start]);for(let n=0;n<q.length;n++){const {el,steps}=q[n];if(el===goal){el.focus();start.focus();return steps}for(const [action,dx,dy]of [['nav-up',0,-1],['nav-right',1,0],['nav-down',0,1],['nav-left',-1,0]]){el.focus();p.navigate(dx,dy);const next=document.activeElement;if(!seen.has(next)){seen.add(next);q.push({el:next,steps:[...steps,action]})}}}start.focus();return null});
  check(route!==null,`${item.w}x${item.h} Apply reachable by controller directions`,route);
  if(route&&!focus.disabled&&focus.focused){for(const action of route)await page.evaluate(action=>window.__editorPreview.controllerAction(action),action);const target=await page.evaluate(()=>document.activeElement.getAttribute('data-editor-action'));check(target==='apply',`${item.w}x${item.h} real engine reaches Apply`,target);if(target==='apply'){const n=await page.evaluate(()=>window.__editorPreview.writes);await page.evaluate(()=>window.__editorPreview.controllerAction('confirm'));await page.waitForFunction(n=>window.__editorPreview.writes>n,n);receipts.push(await page.evaluate(name=>({name,input:structuredClone(window.__editorPreview.settings.input)}),`viewport-${item.w}x${item.h}-${item.dpr}`));check(await page.evaluate(()=>window.__editorPreview.settings.input.buttonMapping.rules.shortcutRules[0].inputs[0].code==='lib'),`${item.w}x${item.h} real controller applies chosen LIB`);}}
  // Dropdown geometry must inherit editor zoom, including teleported options.
  await page.getByRole('button',{name:'手柄图示',exact:true}).click();const menu=await page.locator('[role=listbox]').boundingBox();const option=await page.getByRole('option',{name:'Steam Deck',exact:true}).boundingBox();check(menu&&option&&option.height>=25*scale,`${item.w}x${item.h} teleported menu matches editor scale`,{menu,option});await page.keyboard.press('Escape');await page.locator('[role=listbox]').waitFor({state:'detached'});
  if(requested)writeBootFixtureFile(out,`editor-${item.w}x${item.h}-${item.dpr}.png`,await page.screenshot());
  // The existing full keyboard must retain scale and real A/B ownership too.
  await page.locator('.output-summary').click();await page.getByRole('button',{name:'键盘按键',exact:true}).click();const keyboard=await page.locator('.keyboard-output-dialog').boundingBox();check(keyboard&&keyboard.x>=0&&keyboard.y>=0&&keyboard.x+keyboard.width<=item.w+1&&keyboard.y+keyboard.height<=item.h+1,`${item.w}x${item.h} entire keyboard popup remains inside viewport`,keyboard);await page.evaluate(()=>window.__editorPreview.controllerAction('back'));check(await page.locator('.keyboard-output-dialog').count()===0&&await page.evaluate(()=>document.activeElement.classList.contains('focused')),`${item.w}x${item.h} real B returns from keyboard with controller focus`);
  // Layout-read count is deterministic; no timing threshold hides a slow runner.
  const perf=await page.evaluate(async()=>{let reads=0;const counters=JSON.stringify([window.__editorPreview.settingsReads,window.__editorPreview.catalogReads]);const orig=Element.prototype.getBoundingClientRect;Element.prototype.getBoundingClientRect=function(){reads++;return orig.call(this)};const list=[...document.querySelectorAll('.rule-row')],p=window.__editorPreview;p.focusMeasurements=[];const t=performance.now();for(let i=0;i<20;i++){list[i%list.length].focus();await p.controllerAction(i%2?'nav-right':'nav-left')}const ms=performance.now()-t;Element.prototype.getBoundingClientRect=orig;return {ms,rectReads:reads,unexpectedReloads:counters!==JSON.stringify([p.settingsReads,p.catalogReads])}});check(!perf.unexpectedReloads,`${item.w}x${item.h} controller navigation never reloads data or OEM catalog`,perf);check(geometry.overlayBlur==='none',`${item.w}x${item.h} no full-window backdrop capture on input`);await page.locator('.new-action').click();await page.locator('[data-editor-action=close]').click();await page.locator('.editor-close-dialog').waitFor();
  const exitDialog=await page.locator('.editor-close-dialog').evaluate(n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height,zoom:Number(getComputedStyle(n).zoom),buttons:[...n.querySelectorAll('button')].map(b=>{const r=b.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})}});
  check(Math.abs(exitDialog.zoom-scale)<.02,`${item.w}x${item.h} exit prompt shares the viewport-derived editor scale`,exitDialog);
  check(Math.abs(exitDialog.x+exitDialog.w/2-item.w/2)<1&&Math.abs(exitDialog.y+exitDialog.h/2-item.h/2)<1,`${item.w}x${item.h} exit prompt stays centered`,exitDialog);
  check(exitDialog.x>=0&&exitDialog.y>=0&&exitDialog.x+exitDialog.w<=item.w+1&&exitDialog.y+exitDialog.h<=item.h+1&&exitDialog.buttons.every(b=>b.w>0&&b.h>=43*scale),`${item.w}x${item.h} all three exit choices retain full-sized visible buttons`,exitDialog);
  if(requested)writeBootFixtureFile(out,`unsaved-${item.w}x${item.h}-${item.dpr}.png`,await page.screenshot());await page.evaluate(()=>window.__editorPreview.controllerAction('back'));check(await page.locator('.editor-close-dialog').count()===0&&await page.locator('.rule-row.creating').count()===1,`${item.w}x${item.h} B cancels exit while preserving pending action`);
  measurements.push({viewport:item,geometry,focus,navigationRoute:route,perf,exitDialog});await context.close();
 }
 // Resize an open draft through non-preset sizes: no remount, reset or native reads.
 const resizeContext=await browser.newContext({viewport:{width:1280,height:720}});page=await resizeContext.newPage();await page.addInitScript(()=>{window.__editorPreviewKeepAlive=true});await openEditor(page);await page.locator('.record-action').waitFor();await page.waitForTimeout(30);
 const readCounts=await page.evaluate(()=>({settings:window.__editorPreview.settingsReads,native:window.__editorPreview.summonReads,catalog:window.__editorPreview.catalogReads}));check(readCounts.settings===1&&readCounts.native===2&&readCounts.catalog===1,'KeepAlive initial activation loads editor state once plus one native engine startup read',readCounts);
 await page.getByRole('button',{name:'专用键 / 背键',exact:true}).click();const beforeResize=await page.evaluate(()=>JSON.stringify(window.__editorPreview.settings.input));
 for(const size of [{width:1733,height:975},{width:1920,height:1200},{width:1280,height:800},{width:2560,height:1080},{width:1280,height:720}]){await page.setViewportSize(size);await page.waitForTimeout(30);const expected=Math.max(1,Math.min(size.width/1280,size.height/720)),observed=await page.locator('.editor-dialog').getAttribute('data-controller-editor-scale');check(Math.abs(Number(observed)-expected)<.001,'live resize uses the measured aspect ratio '+size.width+'x'+size.height,{observed,expected});}
 check(await page.evaluate(before=>JSON.stringify(window.__editorPreview.settings.input)===before,beforeResize),'live resizing never writes or replaces shortcut data');check(await page.evaluate(()=>window.__editorPreview.settingsReads===1&&window.__editorPreview.catalogReads===1),'resize never reloads settings or native catalogs');
 await page.evaluate(async rows=>{const p=window.__editorPreview;p.settings.input.buttonMapping.rules.shortcutRules=[...rows,...Array.from({length:3},(_,i)=>({...rows[0],id:'page-'+i,origin:'custom'}))];await p.setCatalog('rog')},rows);await page.waitForTimeout(30);check(await page.locator('.rule-row').count()===10&&(await page.locator('.rule-pagination').innerText()).includes('1 / 2'),'left list retains ten actions per page');await page.locator('.rule-pagination button').last().click();check(await page.locator('.rule-row').count()===1&&(await page.locator('.rule-pagination').innerText()).includes('2 / 2'),'the eleventh action moves to the next page');await resizeContext.close();
 // Card management is a controller-owned nested scope, independent of the editor.
 const cardContext=await browser.newContext({viewport:{width:1280,height:720}}),cardPage=await cardContext.newPage();cardPage.setDefaultTimeout(6000);cardPage.on('pageerror',e=>errors.push(String(e)));
 await openEditor(cardPage);await cardPage.locator('.rule-row').first().waitFor();
 const tenRows=[...rows,...Array.from({length:Math.max(0,10-rows.length)},(_,i)=>({...rows[0],id:'card-route-'+i,origin:'custom',defaultKey:undefined}))];
 const resetCards=async()=>{await cardPage.evaluate(async entries=>{const p=window.__editorPreview;p.settings.input.buttonMapping.rules={shortcutRules:entries,shortcutRulesInitialized:true};await p.setCatalog('rog')},tenRows);await cardPage.locator('.rule-row').nth(9).waitFor();await cardPage.waitForTimeout(30)};
 for(const size of[{width:1280,height:720},{width:1280,height:800},{width:1920,height:1080}]){
  await cardPage.setViewportSize(size);await resetCards();
  for(let index=0;index<10;index++){
   await cardPage.locator('.rule-row').nth(index).focus();await cardPage.evaluate(()=>window.__editorPreview.controllerAction('nav-right'));
   const route=await cardPage.evaluate(index=>{const el=document.activeElement,cards=[...document.querySelectorAll('.rule-row')];return {index:cards.indexOf(el),edit:!!el?.closest('.edit-column'),enabled:!el?.matches(':disabled'),owner:!!el?.closest('[data-gp-modal="controller-action-management"]')}},index);
   check(index%2===0?route.index===index+1:route.edit&&route.enabled,'all ten action cards can move right '+index+' @'+size.height,route);
   if(index%2){for(let n=0;n<6;n++){if(await cardPage.evaluate(()=>document.activeElement?.matches('.rule-row')))break;await cardPage.evaluate(()=>window.__editorPreview.controllerAction('nav-left'))}check(await cardPage.evaluate(()=>document.activeElement?.matches('.rule-row')),'right editor returns to action list from row '+index+' @'+size.height);}
  }
  for(const layout of['popover','inline','dock']){
   await resetCards();await cardPage.evaluate(layout=>window.__editorPreview.setLayout(layout),layout);await cardPage.locator('.rule-row').first().focus();await cardPage.evaluate(()=>window.__editorPreview.controllerAction('confirm'));
   check(await cardPage.evaluate(()=>document.activeElement?.matches('[data-gp-modal="controller-action-management"] [role="switch"].focused')),layout+' A enters enable switch @'+size.height);
   await cardPage.locator('.rule-row').nth(1).focus();await cardPage.evaluate(()=>window.__editorPreview.controllerAction('confirm'));
   check(await cardPage.evaluate(()=>document.activeElement?.closest('[data-gp-modal="controller-action-management"]')!==null&&document.querySelector('.rule-row.active')===document.querySelector('.rule-row')),layout+' controller A recovers into owner instead of selecting another card @'+size.height);
   await cardPage.evaluate(async()=>{await window.__editorPreview.controllerAction('page-next');await window.__editorPreview.controllerAction('page-prev')});check(await cardPage.locator('[data-gp-modal="controller-action-management"]').count()===1,layout+' shoulder paging cannot escape management scope @'+size.height);

   const popup=cardPage.locator('[data-gp-modal="controller-action-management"]');check((await popup.locator('.action-manage-cancel').textContent()).replace(/\s+/g,'').includes('B取消'),layout+' cancel has B affordance @'+size.height);
   const graph=await cardPage.evaluate(async()=>{const root=document.querySelector('[data-gp-modal="controller-action-management"]'),nodes=[...root.querySelectorAll('button:not(:disabled)')],edges=[],escapes=[];for(let i=0;i<nodes.length;i++)for(const action of['nav-up','nav-down','nav-left','nav-right']){nodes[i].focus();await window.__editorPreview.controllerAction(action);const next=nodes.indexOf(document.activeElement);edges.push([i,next]);if(next<0)escapes.push(action+':'+i)}const reached=new Set([0]);for(let pass=0;pass<nodes.length;pass++)for(const[from,to]of edges)if(reached.has(from)&&to>=0)reached.add(to);nodes[0].focus();return{escapes,reached:reached.size,count:nodes.length}});
   check(graph.escapes.length===0&&graph.count===3&&graph.reached===3,layout+' directions reach switch/delete/cancel and cannot leave card @'+size.height,graph);
   await cardPage.keyboard.press('Shift+Tab');check(await cardPage.evaluate(()=>document.activeElement?.matches('.action-manage-cancel')),layout+' reverse Tab stays in card @'+size.height);await cardPage.keyboard.press('Tab');
   const writesBefore=await cardPage.evaluate(()=>window.__editorPreview.writes);await cardPage.evaluate(()=>window.__editorPreview.controllerAction('confirm'));
   check(await popup.getByRole('switch').getAttribute('aria-checked')==='false'&&await cardPage.evaluate(()=>document.activeElement?.closest('.action-controls')!==null),layout+' A toggles enabled without losing card ownership @'+size.height);
   await cardPage.evaluate(()=>window.__editorPreview.controllerAction('back'));
   check(await cardPage.locator('.editor-dialog').count()===1&&await cardPage.locator('[data-gp-modal="controller-action-management"]').count()===0&&await cardPage.locator('.rule-row').first().evaluate(el=>el===document.activeElement),layout+' first B exits only selection and restores same card @'+size.height);
   check(await cardPage.evaluate(()=>window.__editorPreview.writes)===writesBefore,layout+' B does not save or discard draft @'+size.height);
   await cardPage.evaluate(()=>window.__editorPreview.controllerAction('confirm'));await cardPage.keyboard.press('Escape');check(await cardPage.locator('.editor-dialog').count()===1&&await popup.count()===0,layout+' Escape exits only card operation @'+size.height);
   await cardPage.evaluate(()=>window.__editorPreview.controllerAction('confirm'));await popup.locator('.action-manage-cancel').focus();await cardPage.evaluate(()=>window.__editorPreview.controllerAction('confirm'));check(await cardPage.locator('.rule-row').first().evaluate(el=>el===document.activeElement),layout+' cancel button restores same card @'+size.height);
   await cardPage.evaluate(()=>window.__editorPreview.controllerAction('confirm'));await popup.locator('.action-delete').focus();await cardPage.evaluate(()=>window.__editorPreview.controllerAction('confirm'));check(await cardPage.locator('.rule-row').count()===9&&await cardPage.evaluate(()=>document.activeElement?.matches('.rule-row.focused')),layout+' delete recovers to a remaining card @'+size.height);
   await cardPage.locator('.rule-row').last().focus();await cardPage.evaluate(()=>window.__editorPreview.controllerAction('confirm'));
   const visiblePopup=await popup.evaluate(root=>[...root.querySelectorAll('button:not(:disabled)')].every(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&!!hit&&(el===hit||el.contains(hit))}));check(visiblePopup,layout+' last-card operation buttons remain visible and hit-testable @'+size.height);
   if(requested&&layout==='popover'&&size.width===1280)writeBootFixtureFile(out,'card-operation-last-'+size.height+'.png',await cardPage.screenshot());
   await cardPage.evaluate(()=>window.__editorPreview.controllerAction('back'));check(await cardPage.locator('.rule-row').last().evaluate(el=>el===document.activeElement),layout+' B returns to the last card @'+size.height);
   await cardPage.evaluate(()=>window.__editorPreview.controllerAction('back'));await cardPage.locator('.editor-close-dialog').waitFor();check(true,layout+' next B protects unsaved card changes @'+size.height);await cardPage.locator('[data-close-choice=discard]').click();await cardPage.locator('.editor-dialog').waitFor({state:'detached'});
  }
 }
 await cardContext.close();
 if(requested)writeBootFixtureFile(out,'SAVED-INPUTS.json',JSON.stringify(receipts,null,2));
 // Teleported editor focus must leave the covered page's scroll correction alone.
 // Ordinary app-content navigation must still recompute that correction.
 const focusContext=await browser.newContext({viewport:{width:1280,height:720}}),focusPage=await focusContext.newPage();
 focusPage.on('pageerror',error=>errors.push(String(error)));
 await openEditor(focusPage);await focusPage.locator('.rule-row').first().waitFor();
 await focusPage.evaluate(()=>{const content=document.createElement('main');content.className='app-content';content.style.cssText='height:400px;overflow-y:auto;scroll-padding:24px;--gamepad-clip-bottom:37px';const app=document.getElementById('app');app.before(content);content.append(app)});
 await focusPage.locator('.rule-row').first().focus();
 await focusPage.evaluate(async()=>{await window.__editorPreview.controllerAction('nav-right');await window.__editorPreview.controllerAction('nav-left')});
 check(await focusPage.locator('.app-content').evaluate(el=>el.style.getPropertyValue('--gamepad-clip-bottom'))==='37px','editor directions do not rewrite the covered app-content safe area');
 await focusPage.locator('.output-summary').click();await focusPage.getByRole('button',{name:'键盘按键',exact:true}).click();await focusPage.locator('.keyboard-hit-layer button[data-key-code="KeyA"]').focus();
 await focusPage.evaluate(()=>window.__editorPreview.controllerAction('nav-right'));
 check(await focusPage.locator('.app-content').evaluate(el=>el.style.getPropertyValue('--gamepad-clip-bottom'))==='37px','keyboard popup navigation preserves covered app-content correction');
 check(await focusPage.locator('.keyboard-hit-layer button[data-key-code="KeyS"]').evaluate(el=>el===document.activeElement),'production engine inline container navigation follows keyboard A to S');
 await focusPage.locator('.keyboard-close').click();await focusPage.locator('[data-editor-action="close"]').click();await focusPage.locator('.editor-dialog').waitFor({state:'detached'});
 await focusPage.evaluate(()=>{const scope=document.createElement('div');scope.dataset.gpScope='scroll-proof';scope.style.cssText='display:flex;gap:12px;padding:40px';for(let i=0;i<2;i++){const button=document.createElement('button');button.id='scroll-proof-'+i;button.textContent='Navigation '+i;button.dataset.gpRow='0';button.dataset.gpCol=String(i);scope.append(button)}document.querySelector('.app-content').append(scope);document.documentElement.style.setProperty('--gamepad-viewport-bottom-gap','99px')});
 await focusPage.locator('#scroll-proof-0').focus();await focusPage.evaluate(()=>window.__editorPreview.controllerAction('nav-right'));
 check(await focusPage.evaluate(()=>document.activeElement?.id==='scroll-proof-1'&&document.querySelector('.app-content').style.getPropertyValue('--gamepad-clip-bottom')===''&&document.documentElement.style.getPropertyValue('--gamepad-viewport-bottom-gap')!=='99px'),'normal app-content directions still refresh viewport and clipping corrections');
 await focusContext.close();
 check(errors.length===0,'no actual editor/engine browser errors',errors);if(requested||failures.length)writeBootFixtureFile(out,'ACCEPTANCE.json',JSON.stringify({pass:failures.length===0,checks,failures,measurements,errors,productionGamepadEngine:true,hardwareIo:false},null,2));console.log(JSON.stringify({checks:checks.length,failures:failures.length,examples:failures.slice(0,5),perf:measurements.map(m=>({viewport:m.viewport,...m.perf}))},null,2));if(!baseline)assert.equal(failures.length,0);
}catch(error){
 if(!fs.existsSync(path.join(out,'ACCEPTANCE.json')))writeBootFixtureFile(out,'FAILURE.json',JSON.stringify({error:String(error),checks,failures,errors},null,2));
 throw error;
}finally{await run.close()}
});
