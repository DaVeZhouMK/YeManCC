import assert from 'node:assert/strict';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {launchBootBrowser,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createPerformancePreviewServer } from './lib/continuousPerformancePreview.mjs';
await withBrowserFixtureOutput(process.env.YMCC_UI_BROWSER_OUT,async out=>{
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR;
assert(runtime,'Set YMCC_UI_BROWSER_MODULE_DIR to the workspace browser tools node_modules directory');
const {chromium}=createRequire(path.join(runtime,'_continuous_ui.cjs'))('playwright');
const server=await createPerformancePreviewServer(0,{simulationPower:true});
const report={pass:false,layouts:[],cases:[],errors:[]};let browser;
try{
 browser=await launchBootBrowser(()=>chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
 const page=await browser.browser.newPage({viewport:{width:1280,height:720}});
 page.on('pageerror',e=>report.errors.push(e.message));
 const screenshot=async name=>writeBootFixtureFile(out,name,await page.screenshot({type:'png',fullPage:true}));
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.control-modes button');
 const integrated=await page.locator('.continuous-performance.integrated-ui').count()===1;
 const supply=integrated?'.integrated-supply':'.supply-status';
 const ac=integrated?'插电 · AC':'当前插电 AC 模式';
 const checkModes=async()=>{
  assert.equal(await page.locator('.control-modes button').count(),integrated?2:3);
  if(integrated){
   assert.deepEqual(await page.locator('.control-modes button').allTextContents(),['自动模式','手动模式']);
   assert(await page.locator('.integrated-heading [data-performance-simulation-entry]').isVisible());
  }
 };
 await checkModes();assert.equal(await page.locator(supply).textContent(),ac);
 assert.equal(await page.evaluate(()=>__fixture.writes.length),0);
 for(const height of [720,800]){await page.setViewportSize({width:1280,height});assert.equal(await page.locator('#app').evaluate(el=>el.scrollWidth>el.clientWidth),false);const overflow=await page.locator('.parameter-summary').evaluate(el=>[...el.querySelectorAll('span,b')].filter(node=>{const a=node.getBoundingClientRect(),b=el.getBoundingClientRect();return a.left<b.left||a.right>b.right}).map(node=>node.textContent));assert.deepEqual(overflow,[]);const proportions=await page.locator('.control-modes button').evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {width:r.width,height:r.height}}));assert(proportions.every(r=>(integrated?r.height===32:r.height>=35&&r.height<=36)&&r.width/r.height>=3));await screenshot(`automatic-reference-${height}.png`);}await page.setViewportSize({width:1280,height:720});await page.locator('.core-section').scrollIntoViewIfNeeded();await screenshot('automatic-core-720.png');await page.locator('#app').evaluate(el=>el.scrollTop=0);
 await page.evaluate(()=>{__fixture.hybrid=false;__setPower('dc')});await page.waitForFunction(()=>document.querySelector('.core-section')?.classList.contains('unavailable'));
 if(integrated){
  assert.equal(await page.locator('.core-section .core-topology').innerText(),'全核心 · 无混合核心');
  assert.equal(await page.locator('.core-section input:visible,.core-section .dd-trigger:visible').count(),0);
  assert(await page.locator('.core-section .smt-button').isVisible());
 }else{
 assert.equal(await page.locator('.core-section input:disabled').count(),1);assert.equal(await page.locator('.core-section .dd-trigger:disabled').count(),2);
 }
 await screenshot('desktop-core-disabled-720.png');
 await page.evaluate(()=>{__fixture.hybrid=true;__setPower('ac')});await page.waitForFunction(()=>!document.querySelector('.core-section')?.classList.contains('unavailable'));
 const controlsBefore=await page.evaluate(()=>JSON.stringify(__fixture.controls.ac));await page.getByRole('button',{name:'电池模式',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.continuous-performance').classList.contains('dc'));
 assert.equal(await page.locator(supply).textContent(),ac);assert.equal(await page.evaluate(()=>JSON.stringify(__fixture.controls.ac)),controlsBefore);
 await page.getByRole('button',{name:'交流电模式',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.continuous-performance').classList.contains('ac'));
 report.cases.push('Reference summary/ACDC/TDP rows retained; nonhybrid core allocation unavailable; editing DC does not change physical AC status');
 await page.getByRole('button',{name:'手动模式',exact:true}).click();await page.waitForSelector('.manual-actions-grid');
 for(const height of[720,800]){await page.setViewportSize({width:1280,height});const layout=await page.locator('.manual-actions-grid').evaluate(el=>[...el.querySelectorAll('button')].map(node=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}}));assert.equal(layout[0].y,layout[1].y);assert.equal(layout[2].y,layout[3].y);assert.equal(layout[0].x,layout[2].x);if(integrated){
   assert.equal(layout.length,5);assert.equal(layout[3].y,layout[4].y);
   assert(layout[0].y+layout[0].height<=layout[2].y);
   for(const [a,b] of [[0,1],[2,3],[3,4]])assert(layout[a].x+layout[a].width<=layout[b].x);
  }
  assert(layout.every(r=>(integrated?r.height===32:r.height>=35&&r.height<=36)&&r.width/r.height>=4));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await page.locator('#app').evaluate(el=>el.scrollWidth>el.clientWidth),false);const alignment=await page.locator('.slider-dropdown-row').evaluateAll(rows=>rows.map(row=>{const a=row.querySelector('input'),b=row.querySelector('.dd-trigger');const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return Math.abs((x.y+x.height/2)-(y.y+y.height/2))}));assert(alignment.every(n=>n<1),JSON.stringify(alignment));report.layouts.push({height,layout,alignment});await screenshot(`manual-${height}.png`)}
 report.cases.push(integrated?'720p/800p integrated 32px controls, two plus three buttons and aligned sliders':'720p/800p 580px YMCC shell minus105px navigation: two rows/two columns,35px YMCC controls with horizontal proportions and exact slider/dropdown horizontal centers');
 const core=page.getByRole('button',{name:'大小核心',exact:true});await core.focus();assert.equal(await page.evaluate(()=>__move(1,0)),integrated?'超线程':'超线程开启');if(integrated)assert.equal(await page.locator('.manual-actions-grid .smt-button:focus').getAttribute('aria-pressed',{timeout:2000}),'true');await core.click();await page.waitForSelector('[role="listbox"]');assert.deepEqual((await page.locator('[role="option"]').allTextContents()).map(s=>s.trim()),['大核为主','仅大核','小核为主','仅小核']);assert.equal(await core.evaluate(el=>el.dispatchEvent(new CustomEvent('gp:dropdown-back',{bubbles:true,cancelable:true}))),false);await page.waitForSelector('[role="listbox"]',{state:'detached'});assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'大小核心');
 const colors=await page.evaluate(()=>{const a=getComputedStyle(document.querySelector('.core-active .dd-trigger')),b=getComputedStyle(document.querySelector('.manual-actions-grid .toggle.active'));return{core:a.color,button:b.color,coreBackground:a.backgroundColor,buttonBackground:b.backgroundColor}});assert.equal(colors.core,colors.button);assert.equal(colors.coreBackground,colors.buttonBackground);report.cases.push('Core dropdown order, B focus restoration, natural right neighbor and active color match');
 await page.evaluate(()=>__setPower('dc'));await page.waitForFunction(selector=>document.querySelector(selector).textContent.includes('DC'),supply);await checkModes();assert.equal(await page.locator('[data-side]').count(),0);assert.equal(await page.locator('.power-modes button').count(),2);report.cases.push('Actual AC/DC is status only; source switch restores the corresponding bank');
 report.cases.push('TS replacement navigation is verified by controller.ui-navigation performance cases; removed iframe assertions are RETIRED, not counted as PASS');
 await page.goto('http://127.0.0.1:'+server.address().port+'/?template=desktop&uniform=1');await page.waitForSelector('.core-section.unavailable');assert.equal(await page.locator('.metric-label').first().textContent(),'TDP120 W');assert((await page.locator('.metric-label').nth(1).textContent()).includes('200'));await screenshot('desktop-template-720.png');report.cases.push('Desktop no-battery template displays120W/200FPS and retains dimmed core controls');assert.deepEqual(report.errors,[]);report.pass=true;
}catch(error){
 report.errors.push(String(error));
 throw error;
}finally{
 try{await browser?.close();}
 finally{
  await new Promise(resolve=>server.close(resolve));
  writeBootFixtureFile(out,'verification.json',JSON.stringify(report,null,2));
 }
}
console.log(JSON.stringify(report,null,2));
});
