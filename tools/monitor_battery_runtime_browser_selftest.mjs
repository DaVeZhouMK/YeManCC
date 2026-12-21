// Actual native publisher fixtures -> uniform hub -> production Vue HUD.
// Offline browser test: no hardware IO, installed app, Steam or game interaction.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createServer} from 'node:http';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {launchBootBrowser,displayOwnerDirectory,captureBootFixturePng,fixtureOutputDirectory} from './boot_modes_fixture/harness.mjs';
import {withHwinfoFixtureOutput,resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
import {publishBatteryFixtures} from './monitor_battery_publication_selftest.mjs';
const root=path.resolve(import.meta.dirname,'..'),workspace=path.resolve(root,'../../..');
assert.equal(path.relative(root,process.cwd()),'');
assert.equal(process.argv.length,2);
const requested=process.env.YMCC_BATTERY_BROWSER_OUT;
if(requested)fixtureOutputDirectory(requested);
const historical=process.env.YMCC_BATTERY_CHAIN_FIXTURE;
const runtime=displayOwnerDirectory(process.env.YMCC_UI_BROWSER_MODULE_DIR||path.join(workspace,'Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps'));
const executablePath=resolveHwinfoInput(process.env.YMCC_UI_BROWSER_EXE||path.join(workspace,'Temp/WakePasswordPw-20261207/chromium_headless_shell-1194/chrome-win/headless_shell.exe'));
function readHistorical(file){
 const input=resolveHwinfoInput(file);
 assert(fs.statSync(input).size<=1024*1024,'Oversize battery chain');
 return JSON.parse(fs.readFileSync(input,'utf8'));
}
const fixtures=historical?readHistorical(historical):await withHwinfoFixtureOutput(null,'monitor-native',publishBatteryFixtures);
assert(Array.isArray(fixtures)&&fixtures.length===8&&new Set(fixtures.map(row=>row.name)).size===8);
await withBrowserFixtureOutput(requested,async out=>{
const {chromium}=createRequire(path.join(runtime,'_battery-runtime.cjs'))('playwright');
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const entry=`import {createMonitorDataHub} from './src/bridge/monitorData.ts';import {hudFromUniformSnapshot,normalizeMonitorOutput,HUD_METRICS,HUD_LAYOUTS} from './src/bridge/monitorHudModel.ts';import {mountMonitorHud} from './src/bridge/monitorHudRenderer.ts';
const fixtures=JSON.parse(${JSON.stringify(JSON.stringify(fixtures))}),now=Date.now(),offset=now-1700000000000;let seq=0;const hub=createMonitorDataHub({now:()=>now,invoke:async()=>{throw Error('no IPC')},readTextFile:async()=>{throw Error('no file reads')},setTimer:()=>0,clearTimer:()=>{}});
function makeData(name){const top={...fixtures.find(f=>f.name===name).top};for(const key of ['ts','coreUsageTs','batteryStatusTs','batteryPowerTs','batteryTimeTs'])if(typeof top[key]==='number'&&top[key]>0)top[key]+=offset;const snapshot=hub.admitDisplayPublication({schema:1,available:true,generation:1,seq:++seq,collectedAt:now,hwinfoOkAt:0,heartbeatAt:0,topActive:true,fpsActive:false,hwDown:true,top:JSON.stringify(top),fps:null});return hudFromUniformSnapshot(snapshot,now);}
function prefs(layout,hide){const p=normalizeMonitorOutput({ymcc:{layout,scale:1,hideUnavailable:hide}});for(const m of HUD_METRICS)p.ymcc.fields[m.id]=['batteryPercent','batteryPower','batteryTime'].includes(m.id);return p;}
const renderer=mountMonitorHud(document.querySelector('#surface'),{preferences:prefs('corner',false),data:makeData('model')});window.__layouts=HUD_LAYOUTS.map(row=>row.value);
window.__set=async(layout,name,hide=false)=>{
 renderer.update(prefs(layout,hide),makeData(name));
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
};window.__dispose=()=>renderer.dispose();`;
const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,platform:'browser',format:'iife',define:{'import.meta.env':'{}'},write:false,plugins:[monitorHudVuePlugin(root)]});
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>监控电池链路回归 · 合成测试数据</title><style>body{margin:0;padding:28px;background:#172231;color:white;font-family:Segoe UI}h1{font-size:16px}#surface{pointer-events:none}</style><h1>测试用合成数据 · 真实生产渲染器 · 不是实机读数</h1><div id="surface"></div><script>${bundle.outputFiles[0].text.replaceAll('</script','<\\/script')}</script></html>`;
if(requested)fs.writeFileSync(path.join(out,'runtime-chain.html'),html,{flag:'wx'});const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
let session;const errors=[],cases=[];
try{session=await launchBootBrowser(()=>chromium,{executablePath});const browser=session.browser;const page=await browser.newPage({viewport:{width:1280,height:720}});page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.waitForSelector('[data-monitor-hud]');
 const scenarios=[['model','≈-57.0','≈63'],['real','-24.0','≈150'],['no-capacity','≈-57.0','—'],['percentage-with-reported-full-capacity','≈-57.0','≈63'],['no-battery-stale-power','—','—'],['unknown-percent','—','—'],['charging','24.0','—'],['empty','≈-57.0','≈0']];
 const layouts=await page.evaluate(()=>window.__layouts);
 assert.equal(new Set(layouts).size,layouts.length);
 for(const id of ['cinema','singleRow','rtssClassic','verticalLedger','capsule','transparent','honeycomb'])assert(layouts.includes(id),id);
 const hud=page.locator('[data-monitor-hud]');
 // Classic uses a single SVG label (integer watts and decimal hours).
 const classicLabels={
   model:'75% | \u2248-57W | \u22481.1H',real:'75% | -24W | \u22482.5H',
   'no-capacity':'75% | \u2248-57W',
   'percentage-with-reported-full-capacity':'75% | \u2248-57W | \u22481.1H',
   'no-battery-stale-power':null,'unknown-percent':null,
   charging:'75% | 24W',empty:'0% | \u2248-57W | \u22480.0H'
 };
 for(const layout of layouts){
 if(layout==='rtssClassic'){
   for(const [name,hide] of [...scenarios.map(([id])=>[id,false]),['no-capacity',true],['empty',true]]){
     await page.evaluate(([l,n,h])=>window.__set(l,n,h),[layout,name,hide]);
     assert.equal(await hud.getAttribute('data-hud-layout'),layout);
     const label=hud.locator('[data-hud-metric="batteryPercent"] text');
     const expected=classicLabels[name];
     if(expected===null)assert.equal(await label.count(),0,name);
     else{
       assert.equal(await label.isVisible(),true,name);
       assert.equal(await label.textContent(),expected,name);
     }
     assert.equal(await hud.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
     cases.push(layout+': '+name+(hide?' hidden-unavailable':''));
   }
   continue;
 }
 for(const [name,power,time] of scenarios){await page.evaluate(([l,n])=>window.__set(l,n),[layout,name]);const values=await page.locator('[data-monitor-hud]').evaluate(el=>{
   const read=id=>{
     const metric=el.querySelector('[data-hud-metric="'+id+'"]');
     if(!metric)throw Error('Missing '+id+' on '+el.dataset.hudLayout+': '+el.outerHTML.slice(0,280));
     const reserve=metric.querySelector('.hud-number-reserve');
     const digits=metric.querySelectorAll('.hud-number-live .hud-value-digits');
     if(reserve.getAttribute('aria-hidden')!=='true'||getComputedStyle(reserve).visibility!=='hidden'||
        digits.length!==1||getComputedStyle(digits[0]).visibility!=='visible'||!digits[0].getClientRects().length)
       throw Error('Invalid live/reserved value visibility: '+id);
     return digits[0].textContent;
   };
   return {layout:el.dataset.hudLayout,power:read('batteryPower'),time:read('batteryTime'),pointer:getComputedStyle(el).pointerEvents};
 });assert.equal(values.layout,layout);assert.equal(values.power,power,layout+': '+name+' power');assert.equal(values.time,time,layout+': '+name+' time');assert.equal(values.pointer,'none');assert.equal(await page.locator('[data-monitor-hud]').count(),1);cases.push(layout+': '+name);}
 await page.evaluate(l=>window.__set(l,'no-capacity',true),layout);assert.equal(await page.locator('[data-hud-metric="batteryTime"]').count(),0);assert.equal(await page.locator('[data-hud-metric="batteryPower"]').count(),1);cases.push(layout+': unknown runtime alone auto-hides; selected power stays');
 await page.evaluate(l=>window.__set(l,'empty',true),layout);assert.equal(await page.locator('[data-hud-metric="batteryTime"]').count(),1);assert.equal(await hud.getAttribute('data-hud-layout'),layout);
 assert.equal(await hud.locator('[data-hud-metric="batteryTime"] .hud-number-live .hud-value-digits').textContent(),'\u22480');
 cases.push(layout+': valid approximate zero runtime recovers');
 }
 for(const [alias,expected] of [['corner','capsule'],['bar','cinema'],['circuit','verticalLedger']]){
   await page.evaluate(l=>window.__set(l,'model'),alias);
   assert.equal(await hud.getAttribute('data-hud-layout'),expected,alias);
   cases.push(alias+' migrated to '+expected);
 }
 await page.evaluate(()=>window.__set('capsule','empty',true));
 if(requested)await captureBootFixturePng(page,out,'empty-approx-runtime.png');await page.evaluate(()=>window.__set('corner','model'));if(requested)await captureBootFixturePng(page,out,'model-runtime.png');assert.deepEqual(errors,[]);
 const report={ok:true,layouts,passed:cases.length,cases,pageErrors:errors,actualGame:false,actualNativeWindow:false,hardwareIo:false,nativeExecutedThisRun:!historical,scope:historical?'Historical chain replay only':'Actual native constructor payloads parsed through production uniform hub and rendered by production Vue HUD in headless browser.'};fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({ok:true,layouts,passed:cases.length,nativeExecutedThisRun:!historical,pageErrors:errors}));
}finally{try{await session?.close();}finally{await new Promise(r=>server.close(r));}}
});
