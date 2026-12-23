import assert from 'node:assert/strict';import path from 'node:path';import {createRequire} from 'node:module';import {createPerformancePreviewServer} from './lib/continuousPerformancePreview.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {fixtureBrowserExecutable} from './fixtures/hwinfo_fixture_output.mjs';
import {launchBootBrowser,displayOwnerDirectory,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
assert(process.argv.length<=3);
const requested=process.argv[2]||null;
const runtime=displayOwnerDirectory(process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(import.meta.dirname,'../../../../Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps'));
const {chromium}=createRequire(path.join(runtime,'_continuous_ui.cjs'))('playwright');
const executablePath=fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE);
await withBrowserFixtureOutput(requested,async out=>{
const report={pass:false,cases:[],routes:[],errors:[]};
const server=await createPerformancePreviewServer(0,{realNavigation:true,simulationPower:true});
let session;
try{
 session=await launchBootBrowser(()=>chromium,{executablePath});
 const page=await session.browser.newPage({serviceWorkers:'block',viewport:{width:1280,height:720}});page.on('pageerror',e=>{report.errors.push(e.stack);console.error(e.message.slice(0,240));});
 const origin='http://127.0.0.1:'+server.address().port;
 await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 const move=async(dx,dy)=>{await page.evaluate(({dx,dy})=>__move(dx,dy),{dx,dy});return page.evaluate(()=>({row:document.activeElement.dataset.gpRow,col:document.activeElement.dataset.gpCol,menu:document.activeElement.closest('[data-gp-game-row]')?.dataset.gpGameRow,inPanel:!!document.activeElement.closest('[data-gp-performance-panel]'),text:document.activeElement.getAttribute('aria-label')||document.activeElement.textContent}));};
 for(const dedicated of [false,true])for(const uniform of [false,true]){
  await page.goto('http://127.0.0.1:'+server.address().port+'/?dedicated='+(dedicated?'1':'0')+'&uniform='+(uniform?'1':'0'));await page.waitForSelector('.continuous-performance .limits-bubble');
  for(const height of [720,800]){
   await page.setViewportSize({width:1280,height});
   for(const mode of ['auto','manual']){
    await page.locator('.control-modes button').nth(mode==='auto'?0:1).click();await page.waitForSelector(mode==='auto'?'.auto-bubble':'.manual-bubble');
    if(dedicated){await page.locator('[data-gp-custom-entry]').focus();const target=await move(0,1);assert(target.inPanel&&target.row==='0','专用入口向下跳过新性能面板: '+JSON.stringify(target));await page.locator('.control-modes button').nth(0).focus();const up=await move(0,-1);assert.equal(up.menu,'custom-entry');}
    const rows=await page.locator('.continuous-performance').evaluate(panel=>{const map=new Map();for(const el of __auditFocusables().filter(el=>panel.contains(el))){if(el.dataset.gpRow===undefined)continue;const row=Number(el.dataset.gpRow);if(!map.has(row))map.set(row,[]);map.get(row).push({row,col:Number(el.dataset.gpCol),label:el.getAttribute('aria-label')||el.textContent});}return [...map].sort((a,b)=>a[0]-b[0]).map(([row,items])=>items.sort((a,b)=>a.col-b.col));});
    const select=item=>page.locator('.continuous-performance [data-gp-row="'+item.row+'"][data-gp-col="'+item.col+'"]').focus();
    for(let i=0;i<rows.length;i++)for(const item of rows[i]){
     const index=rows[i].indexOf(item);for(const [dx,expected]of [[-1,rows[i][index-1]],[1,rows[i][index+1]]]){await select(item);const target=await move(dx,0);assert.equal(Number(target.row),expected?.row??item.row);assert.equal(Number(target.col),expected?.col??item.col);}
     if(i>0){await select(item);const target=await move(0,-1);assert.equal(Number(target.row),rows[i-1][0].row);}if(i+1<rows.length){await select(item);const target=await move(0,1);assert.equal(Number(target.row),rows[i+1][0].row);}
    }
    if(dedicated){
     // Uniform hardware can expose just one last-row control. Its rendered
     // center, not the CPU topology flag, determines the nearest input.
     const last=rows.at(-1);
     const geometry=await page.evaluate(last=>{
      const center=el=>{const r=el.getBoundingClientRect();if(!r.width)throw Error('Hidden candidate');return r.x+r.width/2;};
      return {
       controls:last.map(({row,col})=>center(document.querySelector('.continuous-performance [data-gp-row="'+row+'"][data-gp-col="'+col+'"]'))),
       inputs:['custom-input-pad','custom-input-gyro'].map(menu=>({menu,x:center(document.querySelector('[data-gp-game-row="'+menu+'"]'))}))
      };
     },last);
     const {controls,inputs}=geometry;
     assert(controls.length&&inputs[0].x<inputs[1].x);
     for(const [index,item] of last.entries()){
      await select(item);
      const expected=controls[index]>(inputs[0].x+inputs[1].x)/2?inputs[1]:inputs[0];
      assert.equal((await move(0,1)).menu,expected.menu,JSON.stringify({uniform,height,mode,item,geometry}));
     }
     // These preview buttons declare distinct game rows. Horizontal input
     // must not cross their row keys; reach each from its action column.
     for(const [index,{menu,x}] of inputs.entries()){
      await page.locator('[data-gp-custom-actions] button').nth(index).focus();
      assert.equal((await move(0,-1)).menu,menu);
      for(const dx of [-1,1])assert.equal((await move(dx,0)).menu,menu);
      const target=await move(0,-1);
      const distances=controls.map(center=>Math.abs(x-center));
      const expected=last[distances.indexOf(Math.min(...distances))];
      assert(target.inPanel);
      assert.deepEqual([target.row,target.col],[String(expected.row),String(expected.col)]);
     }
     await page.locator('[data-gp-game-row="rules-entry"]').focus();const outer=await move(0,-1);assert.equal(outer.menu,'custom-actions');
    }
    if(requested&&!uniform&&height===720)writeBootFixtureFile(out,'navigation-'+(dedicated?'dedicated':'global')+'-'+mode+'-1280x720.png',await page.screenshot({fullPage:true}));
    report.routes.push({dedicated,uniform,height,mode,rows:rows.map(row=>row.map(v=>[v.row,v.col]))});
   }
  }
 }
 for(const dedicated of [false,true]){
  await page.goto('http://127.0.0.1:'+server.address().port+'/?dedicated='+(dedicated?'1':'0'));await page.waitForSelector('.continuous-performance .limits-bubble');
  const scope=dedicated?'dedicated':'global',other=dedicated?'controls':'dedicatedControls',bank=dedicated?'dedicatedControls':'controls',otherBefore=await page.evaluate(key=>JSON.stringify(__fixture[key]),other),tdp=page.locator('.continuous-performance [data-gp-row="2"][data-gp-col="0"]');
  const stored=()=>page.evaluate(key=>__fixture[key].ac.tdp,bank);const initial=await stored();await tdp.focus();
  await page.evaluate(()=>__press('nav-right'));assert.equal(await page.evaluate(()=>document.activeElement.dataset.gpCol),'1');assert.equal(await stored(),initial);await page.evaluate(()=>__press('nav-left'));
  await page.evaluate(()=>{window.__backEscapes=0;window.addEventListener('ipc:gamepad-back',()=>__backEscapes++);__press('confirm');__press('nav-left');});assert.equal(await page.evaluate(()=>__readEdit()),true);assert.equal(Number(await tdp.inputValue()),initial-1);assert.equal(await stored(),initial);
  await page.evaluate(()=>__press('back'));await page.waitForFunction(({key,initial})=>Number(document.querySelector('.continuous-performance [data-gp-row="2"][data-gp-col="0"]').value)===initial,{key:bank,initial});assert.equal(await page.evaluate(()=>__readEdit()),false);assert.equal(await page.evaluate(()=>__backEscapes),0);assert.equal(await stored(),initial);
  await tdp.focus();await page.evaluate(()=>{__press('confirm');__press('nav-left');__press('nav-up');});await page.waitForFunction(value=>Number(document.querySelector('.continuous-performance [data-gp-row="2"][data-gp-col="0"]').value)===value,initial);assert.equal(await page.evaluate(()=>__readEdit()),false);assert.equal(await stored(),initial);
  await tdp.focus();await page.evaluate(()=>{__press('confirm');__press('nav-left');__press('confirm');});await page.waitForFunction(({key,value})=>__fixture[key].ac.tdp===value,{key:bank,value:initial-1});assert.equal(await page.evaluate(()=>__fixture.writes.at(-1).scope),scope);assert.equal(await page.evaluate(key=>JSON.stringify(__fixture[key]),other),otherBefore);
  await tdp.focus();await page.evaluate(()=>{__press('confirm');__press('nav-left');});await page.evaluate(async({scope,value})=>__externalTdp(scope,'ac',value),{scope,value:initial-3});await page.evaluate(()=>__press('back'));await page.waitForFunction(value=>Number(document.querySelector('.continuous-performance [data-gp-row="2"][data-gp-col="0"]').value)===value,initial-3);assert.equal(await stored(),initial-3);
  const writes=await page.evaluate(()=>__fixture.writes.length);await page.locator('.continuous-performance [data-gp-row="2"][data-gp-col="1"]').focus();await page.evaluate(()=>__press('confirm'));await page.waitForSelector('[role="listbox"]');await page.evaluate(()=>__press('nav-down'));await page.evaluate(()=>__press('back'));await page.waitForSelector('[role="listbox"]',{state:'detached'});assert.equal(await page.evaluate(()=>__fixture.writes.length),writes);
  await page.locator('.power-modes button').nth(1).focus();await page.evaluate(()=>__press('confirm'));await page.waitForSelector('.continuous-performance.dc');const acBefore=await page.evaluate(key=>JSON.stringify(__fixture[key].ac),bank);await tdp.focus();await page.evaluate(()=>{__press('confirm');__press('nav-left');__press('confirm');});await page.waitForFunction(key=>__fixture[key].dc.tdp===29,bank);assert.equal(await page.evaluate(key=>JSON.stringify(__fixture[key].ac),bank),acBefore);assert.equal(await page.locator('.integrated-supply').textContent(),'插电 · AC');
 }
 report.cases.push('Production native-action dispatcher: unarmed directions only navigate;A arms/commits, B cancels without escaping the page, latest externalTDP survives cancellation, dropdownB only closes, AC/DC and global/dedicated storage stay isolated');
 report.cases.push('Production moveFocus with real focusables/performance/menu resolvers: entry/panel/pad/gyro/action/rules boundaries and both directions across16 configurations');
 assert.equal(report.routes.length,16);assert.deepEqual(report.errors,[]);report.pass=true;
}catch(error){report.failure=error.stack;throw error;}finally{
 try{await session?.close();}finally{await new Promise(resolve=>server.close(resolve));}
 if(requested)writeBootFixtureFile(out,'navigation-scope-verification.json',JSON.stringify(report,null,2));
}
console.log(JSON.stringify({pass:report.pass,configurations:report.routes.length,cases:report.cases,errors:report.errors},null,2));
});
