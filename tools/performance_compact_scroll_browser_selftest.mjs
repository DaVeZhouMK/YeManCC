import assert from 'node:assert/strict';import path from 'node:path';import {createRequire} from 'node:module';import {createPerformancePreviewServer} from './lib/continuousPerformancePreview.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {fixtureBrowserExecutable} from './fixtures/hwinfo_fixture_output.mjs';
import {launchBootBrowser,displayOwnerDirectory,writeBootFixtureFile,captureBootFixturePng} from './boot_modes_fixture/harness.mjs';
const heightOnly=process.argv.includes('--height-only');
const currentProfile=process.argv.includes('--current-profile');
assert(!(heightOnly&&currentProfile));
const args=process.argv.slice(2).filter(arg=>arg!=='--height-only'&&arg!=='--current-profile');
assert(args.length<=1&&!args[0]?.startsWith('--'));
const requested=args[0]||null;
const runtime=displayOwnerDirectory(process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(import.meta.dirname,'../../../../Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps'));
const {chromium}=createRequire(path.join(runtime,'_continuous_ui.cjs'))('playwright');
const executablePath=fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE);
await withBrowserFixtureOutput(requested,async out=>{
// Performance-Compact-Scroll-20261018-015303/height-baseline.json
const baselineSha256='3e8cd9ed8ee161ad9524c55c55b90f62bb9315f18731085d0fbe69e5a1d5aa5b';
const baseline=[{"dedicated":false,"mode":"auto","width":445,"height":856,"controlHeight":35,"summaryHeight":79},{"dedicated":false,"mode":"manual","width":445,"height":654,"controlHeight":35,"summaryHeight":79},{"dedicated":true,"mode":"auto","width":445,"height":856,"controlHeight":35,"summaryHeight":79},{"dedicated":true,"mode":"manual","width":445,"height":654,"controlHeight":35,"summaryHeight":79}];
const report={pass:false,baselineSha256,heightOnly,currentProfile,heights:[],menus:[],errors:[],cases:[]};
const failures=[];
function check(name,actual,expected){
 if(actual!==expected)failures.push({index:report.heights.length-1,name,actual,expected});
}
let session,standard,top;
try{
 session=await launchBootBrowser(()=>chromium,{executablePath});
 const page=await session.browser.newPage({serviceWorkers:'block',viewport:{width:1280,height:720}});
 page.setDefaultTimeout(7000);
 page.on('pageerror',e=>{report.errors.push(e.stack);console.error(e.message.slice(0,240));});
 const origins=new Set();
 await page.route('**/*',route=>origins.has(new URL(route.request().url()).origin)?route.continue():route.abort());
 if(!currentProfile){
 standard=await createPerformancePreviewServer(0,{simulationPower:true,realNavigation:true});
 origins.add('http://127.0.0.1:'+standard.address().port);
 for(const dedicated of [false,true]){await page.goto('http://127.0.0.1:'+standard.address().port+'/?dedicated='+(dedicated?1:0));await page.waitForSelector('.limits-bubble');for(const mode of ['auto','manual']){
  await page.locator('.control-modes button').nth(mode==='auto'?0:1).click();await page.waitForSelector('.'+mode+'-bubble');const shape=await page.locator('.continuous-performance').evaluate(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height,controlHeight:el.querySelector('.control-modes button').getBoundingClientRect().height,summaryHeight:el.querySelector('.parameter-summary')?.getBoundingClientRect().height??0,font:Number.parseFloat(getComputedStyle(el).fontSize)}));const previous=baseline.find(v=>v.dedicated===dedicated&&v.mode===mode),ratio=shape.height/previous.height;
  report.heights.push({dedicated,mode,...shape,beforeHeight:previous.height,ratio});
  check('width',shape.width,previous.width);
  check('controlHeight',shape.controlHeight,previous.controlHeight*.8);
  check('font',shape.font,13);
  if(dedicated)check('summaryHeight',shape.summaryHeight,0);
  else{
   check('summaryVisible',shape.summaryHeight>0,true);
   check('heightRatio',ratio>=.77&&ratio<=.83,true);
  }
  if(requested&&!dedicated)await captureBootFixturePng(page,out,'compact-global-'+mode+'-1280x720.png');
 }}
 assert.equal(report.heights.length,4);
 report.heightFailures=failures;
 console.log(JSON.stringify({heights:report.heights,failures}));
 }
 if(!heightOnly){
 top=await createPerformancePreviewServer(0,{realNavigation:true,topProfile:true,simulationPower:true,profileNavigation:true});
 origins.add('http://127.0.0.1:'+top.address().port);
 for(const height of [720,800])for(const zoom of [.9,1,1.25]){
  await page.setViewportSize({width:1280,height});await page.goto('http://127.0.0.1:'+top.address().port+'/?zoom='+zoom);await page.locator('.game-recognition-status').click();
  if(currentProfile){
   const popup=page.locator('.game-recognition-popover[data-gp-modal]');
   const keys=['custom-entry','custom-remove','custom-auto-memory'];
   const controls=keys.map(key=>popup.locator('[data-gp-'+key+']'));
   await controls[0].waitFor();
   await page.waitForFunction(()=>document.querySelector('[data-gp-custom-entry]')?.getAttribute('aria-pressed')==='true');
   const state=()=>popup.evaluate(el=>[...el.querySelectorAll('[data-gp-game-row="custom-entry"]')].map(button=>button.getAttribute('aria-pressed')));
   assert.deepEqual(await page.evaluate(()=>[innerHeight,Number(getComputedStyle(document.querySelector('.app-stage')).zoom)]),[height,zoom]);
   const before=await state();
   assert.equal(before.length,3);assert.deepEqual(before.slice(0,2),['true','false']);assert(['true','false'].includes(before[2]));
   await controls[0].focus();
   for(const [dx,index] of [[-1,0],[1,1],[1,2],[1,2],[-1,1],[-1,0]]){
    await page.evaluate(dx=>window.__move(dx,0),dx);
    assert(await controls[index].evaluate(el=>{
     const box=el.getBoundingClientRect();
     return el===document.activeElement&&!el.disabled&&box.width>0&&box.height>0&&
       box.left>=0&&box.top>=0&&box.right<=innerWidth+1&&box.bottom<=innerHeight+1&&
       el.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
    }),JSON.stringify({height,zoom,dx,index}));
   }
   assert.deepEqual(await state(),before);
   assert(await page.evaluate(()=>!window.__profileWriteAttempted&&!window.__fixture.writes.length));
   report.menus.push({height,zoom,before,transitions:6});
   continue;
  }
  await page.waitForSelector('[data-gp-custom-panel]');
  assert(await page.locator('.custom-top-head').count(),'Historical expandable profile header missing; footer scrolling not verified');
  await page.waitForSelector('.custom-top-head');await page.locator('.custom-top-head').click();await page.waitForSelector('.auto-bubble');assert.equal(await page.locator('.parameter-summary').count(),0);
  const popup=page.locator('.game-recognition-popover'),read=()=>popup.evaluate(el=>({rect:el.getBoundingClientRect().toJSON(),scrollTop:el.scrollTop,clientHeight:el.clientHeight,scrollHeight:el.scrollHeight,overflow:getComputedStyle(el).overflowY,bodyScroll:document.scrollingElement.scrollTop}));let state=await read();assert.equal(state.overflow,'auto');assert(state.rect.bottom<=height-23);assert(state.scrollHeight>state.clientHeight);
  await popup.evaluate(el=>{el.scrollTop=0});await page.mouse.move(state.rect.left+state.rect.width/2,state.rect.top+70);await page.mouse.wheel(0,3000);await page.waitForFunction(()=>{const el=document.querySelector('.game-recognition-popover');return el.scrollTop>0&&el.scrollTop>=el.scrollHeight-el.clientHeight-2});state=await read();assert.equal(state.bodyScroll,0);
  const last=await page.locator('.custom-top-actions button').last().boundingBox();assert(last.y>=state.rect.top&&last.y+last.height<=state.rect.bottom+1,JSON.stringify({last,state}));
  await page.mouse.wheel(0,-3000);await page.waitForFunction(()=>document.querySelector('.game-recognition-popover').scrollTop===0);
  await page.locator('[data-gp-custom-entry]').focus();await page.evaluate(()=>__move(0,1));assert.equal(await page.evaluate(()=>document.activeElement.dataset.gpRow),'0');let reached=false;
  for(let n=0;n<16;n++){const row=await page.evaluate(()=>document.activeElement.closest('[data-gp-game-row]')?.dataset.gpGameRow);if(row==='custom-actions'){reached=true;break;}await page.evaluate(()=>__move(0,1));}
  assert(reached,'controller must reach dedicated footer');const focused=await page.evaluate(()=>document.activeElement.getBoundingClientRect().toJSON());state=await read();assert(focused.top>=state.rect.top&&focused.bottom<=state.rect.bottom);assert.equal(await page.evaluate(()=>__fixture.writes.length),0);
  if(zoom===1){for(const mode of ['auto','manual']){await page.locator('.control-modes button').nth(mode==='auto'?0:1).evaluate(el=>el.click());await page.waitForSelector('.'+mode+'-bubble');await popup.evaluate(el=>{el.scrollTop=0});if(requested)await captureBootFixturePng(page,out,'compact-dedicated-'+mode+'-1280x'+height+'.png');}}
  report.menus.push({height,zoom,...state,controllerFooterVisible:true,wheelBothDirections:true});
 }
 assert.equal(report.menus.length,6);
 }
 assert.deepEqual(report.errors,[]);
 assert.deepEqual(failures,[],'Historical compact layout mismatch');
 if(currentProfile)report.cases.push('Current profile mode row: focus only, no preference writes');
 else report.cases.push('Historical compact editor dimensions');
 if(!heightOnly&&!currentProfile)report.cases.push('Wheel and controller footer navigation across six viewport and zoom combinations');
 report.pass=true;
 }catch(error){
 report.failure=error.stack;
 if(Array.isArray(error.errors)){
  report.buildErrors=[...new Set(error.errors.map(item=>item.text.slice(0,200)))].slice(0,32);
  console.error(JSON.stringify({heightFailures:failures.length,menus:report.menus.length,buildErrors:report.buildErrors}));
 }
 throw error;
}finally{
 try{await session?.close();}finally{
  await Promise.all([standard,top].filter(Boolean).map(server=>new Promise(resolve=>server.close(resolve))));
 }
 if(requested)writeBootFixtureFile(out,'compact-scroll-browser-verification.json',JSON.stringify(report,null,2));
}
console.log(JSON.stringify({pass:report.pass,heights:report.heights,menuConfigurations:report.menus.length,cases:report.cases},null,2));
});
