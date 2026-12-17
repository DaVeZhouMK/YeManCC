import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {launchBootBrowser,workspaceChromium,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {resolveHwinfoOutput,resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
const explicit=process.env.YMCC_FAN_REMOUNT_EVIDENCE_DIR;
const executablePath=process.env.YMCC_UI_BROWSER_EXE?resolveHwinfoInput(process.env.YMCC_UI_BROWSER_EXE):null;
await withBrowserFixtureOutput(explicit?resolveHwinfoOutput(path.resolve(explicit)):null,async out=>{
const root=process.cwd(), req=createRequire(path.join(root,'package.json'));
const {build}=req('esbuild'), {parse,compileScript,compileStyle}=req('vue/compiler-sfc');

const fixture=path.join(root,'tools/fan_view_bridge_wake_fixture.ts');
const mocks={
  '@/bridge/fanHost':`export {fanHostLifecycle,resolveFanEntryAction} from ${JSON.stringify(fixture)};`,
  '@/bridge/topmon':'export const topMonitorData={value:{tempC:55}};',
  '@/bridge/fanFeature':`import ${JSON.stringify(fixture)};export const FAN_FORCE_PREVIEW=false;export function getFanFeatureSettings(){return {configured:true,preset:'balanced',presetCurves:window.__chain.curves,nodes:structuredClone(window.__chain.curves.balanced),motionEnabled:false};}export function getFanPresetCurve(n){return structuredClone(window.__chain.curves[n]);}export async function recordFanHandshake(){}export async function saveFanPresetSelection(name){const nodes=getFanPresetCurve(name);await saveFanCurve(nodes,name);return nodes;}export async function saveFanCurve(){}export function setFanDiagnosticLoggingEnabled(){}export function setFanControlActive(v){window.__chain.lastControlActive=v;}export function setFanNavigationDuty(v){window.__chain.lastNavDuty=v;}export async function setFanMotionEnabled(){}`,
  '@/bridge/settingsRepository':'export async function readSettingsSection(){return {};}export async function saveFanBootPreference(){throw Error("unexpected fan boot write");}',
};
const styles=[];
const result=await build({stdin:{resolveDir:root,loader:'ts',contents:"import {createApp,h,ref,nextTick} from 'vue';import Page from './src/views/FanView.vue';const visible=ref(true);window.__fanRemount=async()=>{visible.value=false;await nextTick();visible.value=true;await nextTick();};createApp({setup:()=>()=>visible.value?h(Page):null}).mount('#app');"},bundle:true,write:false,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'real-fan-chain-with-platform-boundaries',setup(b){
 b.onLoad({filter:/fanDiagnostics\.ts$/},a=>({loader:'ts',resolveDir:path.dirname(a.path),contents:fs.readFileSync(a.path,'utf8').replace('export function fanDiagnosticLog(event: string, details?: unknown): void {','export function fanDiagnosticLog(event: string, details?: unknown): void { if(window.__chain)(window.__chain.diagnostics??=[]).push({event,details});')}));
 if(process.env.YMCC_FAN_BRIDGE_SOURCE_BEFORE)b.onLoad({filter:/src[\\/]bridge[\\/]fanHost\.ts$/},a=>({contents:fs.readFileSync(process.env.YMCC_FAN_BRIDGE_SOURCE_BEFORE,'utf8'),loader:'ts',resolveDir:path.dirname(a.path)}));

  b.onResolve({filter:/.*/},a=>a.path in mocks?{path:a.path,namespace:'ui-boundary'}:undefined);
  b.onLoad({filter:/.*/,namespace:'ui-boundary'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:root}));
  b.onLoad({filter:/\.vue$/},a=>{const {descriptor,errors}=parse(fs.readFileSync(process.env.YMCC_FAN_REMOUNT_UI_BEFORE&&a.path.endsWith('FanView.vue')?process.env.YMCC_FAN_REMOUNT_UI_BEFORE:a.path,'utf8'),{filename:a.path});assert.equal(errors.length,0);const id='data-v-'+createHash('sha256').update(a.path).digest('hex').slice(0,8),code=compileScript(descriptor,{id,inlineTemplate:true});for(const s of descriptor.styles){const css=compileStyle({source:s.content,filename:a.path,id,scoped:s.scoped});assert.equal(css.errors.length,0);styles.push(css.code);}return {contents:code.content.replace('export default','const component=')+`\ncomponent.__scopeId=${JSON.stringify(id)};export default component;`,loader:'ts',resolveDir:path.dirname(a.path)};});
}}]});
const js=result.outputFiles[0].text,css=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\n'+styles.join('\n');
const html=`<!doctype html><meta charset="utf-8"><title>Real Fan UI and lifecycle wake chain</title><style>${css}</style><div id="app"></div><script src="/chain.js"></script>`;
const server=createServer((q,r)=>{r.setHeader('Content-Type',q.url==='/chain.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');r.end(q.url==='/chain.js'?js:html);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));

const cases=[],errors=[];let session,page;
async function snap(){return page.evaluate(()=>({button:document.querySelector('.fan-toggle')?.textContent,disabled:document.querySelector('.fan-toggle')?.disabled,status:document.querySelector('.fan-status-banner')?.textContent,trace:window.__chain.trace,diagnostics:window.__chain.diagnostics,state:window.__chain.lifecycle.state,recoveryActive:window.__chain.lifecycle.recoveryActive,hasIntent:window.__chain.lifecycle.hasControlIntent,active:window.__chain.lastControlActive}));}
async function check(name,run){if(process.env.YMCC_FAN_REMOUNT_CASE&&!name.includes(process.env.YMCC_FAN_REMOUNT_CASE))return;try{await run();cases.push({name,ok:true});console.log('PASS '+name);}catch(error){cases.push({name,ok:false,error:String(error),snapshot:await snap().catch(()=>null)});console.log('FAIL '+name+': '+String(error));}}
async function fresh(family,cold=true){await page.goto('http://127.0.0.1:'+server.address().port+'/?family='+family+'&cold='+(cold?'1':'0'));await page.waitForSelector('.fan-toggle');await page.evaluate(()=>{window.__chain.setNative(1,'ready');window.__chain.lifecycle.setPowerGeneration(1);window.__chain.lifecycle.observePowerBoundary('resume-ready',1);
// The shared historical fixture leaves state=Stopped after Open and keeps the
// same backend object after launcher.stop. Model the real Host boundaries here.
const b=window.__chain.boundary,open=b.open.bind(b);b.open=async()=>{try{await open();}catch(error){/* FanHostEngine.Open: when no backend Open succeeded, remain AwaitingControl; not a retired Stopped process. */if(!b.opened&&!b.writesObserved)b.state='AwaitingControl';throw error;}b.state='Open';return b.snapshot();};
const launcher=window.__chain.lifecycle.launcher,stop=launcher.stop.bind(launcher);launcher.stop=async(...args)=>{await stop(...args);b.closed('Stopped');};
window.__chain.holdAt='Open';});await page.locator('.fan-toggle').click();await page.waitForFunction(()=>window.__chain.gateReached==='Open');}
try{
 session=await launchBootBrowser(workspaceChromium,{executablePath});page=await session.browser.newPage();page.setDefaultTimeout(7000);page.on('pageerror',e=>errors.push(e.message));
 for(const family of ['ClawCG3EM','ROGAlly','GPDWin5'])await check(family+' pending first ON survives unmount/remount and completes without another click',async()=>{
  await fresh(family);await page.evaluate(()=>window.__fanRemount());await page.waitForTimeout(30);
  const pending=await snap();assert.match(pending.button,/开启中|正在开启|取消开启/,'new page must display the existing ON request rather than offer a second ON');
  assert.equal(pending.active,false,'pending intent is not physical/live control');
  await page.evaluate(()=>window.__chain.releaseGate());await page.waitForFunction(()=>document.querySelector('.fan-toggle').textContent==='点击关闭',null,{timeout:1500});
  const s=await snap();for(const op of ['launch','Open','OpenEvents','acquire','enable'])assert.equal(s.trace.filter(r=>r.op===op).length,1,'exactly one '+op);
 });
 await check('latest curve edited in the remounted view is used by the one pending owner',async()=>{
  await fresh('ClawCG3EM');await page.evaluate(()=>window.__fanRemount());
  const legacy=page.locator('.node-card input');
  if(await legacy.count()){const duty=legacy.nth(1);await duty.fill('80');await duty.dispatchEvent('change');}
  else {
   const trigger=page.getByRole('button',{name:'节点 1 转速',exact:true});
   // Let the page settle before the menu installs its scroll listener.
   await trigger.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
   await trigger.click();
   const option=page.getByRole('option',{name:'80 %',exact:true});
   await option.evaluate(el=>{
     const menu=el.closest('[role=listbox]');
     menu.scrollTop+=el.getBoundingClientRect().top-menu.getBoundingClientRect().top-menu.clientHeight/2;
   });

   await option.click();}
  await page.evaluate(()=>window.__chain.releaseGate());await page.waitForFunction(()=>document.querySelector('.fan-toggle').textContent==='点击关闭',null,{timeout:1500});
  const writes=(await snap()).trace.filter(r=>r.op==='enable');assert.equal(writes.length,1);assert.equal(writes[0].nodes[0].dutyPercent,80);
 });
 await check('external OFF can cancel a remounted pending ON and later manual start remains reachable',async()=>{
  await fresh('ClawCG3EM');await page.evaluate(()=>window.__fanRemount());await page.waitForTimeout(30);
  assert.match((await snap()).button,/开启中|正在开启|取消开启/);
  assert.equal(await page.locator('.fan-toggle').isDisabled(),true);
  await page.evaluate(()=>{window.__pendingOff=window.__chain.lifecycle.disable();window.__chain.releaseGate();});await page.evaluate(()=>window.__pendingOff);
  await page.waitForFunction(()=>document.querySelector('.fan-toggle').textContent==='点击启用'&&!document.querySelector('.fan-toggle').disabled);
  assert.equal((await snap()).trace.filter(r=>r.op==='enable').length,0,'cancelled old request cannot write');
  await page.locator('.fan-toggle').click();await page.waitForFunction(()=>document.querySelector('.fan-toggle').textContent==='点击关闭');
  assert.equal((await snap()).trace.filter(r=>r.op==='enable').length,1);
 });
 await check('failed original ON retires shared admission and next manual ON remains reachable',async()=>{
  await fresh('ClawCG3EM');await page.evaluate(()=>window.__fanRemount());await page.waitForTimeout(30);
  await page.evaluate(()=>{window.__chain.fault=true;window.__chain.releaseGate();});
  // The production recovery cycle may keep the intent for up to 30 seconds.
  await page.waitForFunction(()=>!window.__chain.lifecycle.recoveryActive && !document.querySelector('.fan-toggle').disabled && document.querySelector('.fan-toggle').textContent==='点击启用',null,{timeout:35000});
  assert.equal((await snap()).trace.filter(r=>r.op==='enable').length,0);
  await page.evaluate(()=>{window.__chain.fault=false;});await page.locator('.fan-toggle').click();await page.waitForFunction(()=>document.querySelector('.fan-toggle').textContent==='点击关闭');
  assert.equal((await snap()).trace.filter(r=>r.op==='enable').length,1);
 });
 assert(cases.length>0,'No matching fan remount case');
 const sourceBinding={uiSha256:createHash('sha256').update(fs.readFileSync(process.env.YMCC_FAN_REMOUNT_UI_BEFORE||path.join(root,'src/views/FanView.vue'))).digest('hex'),bridgeSha256:createHash('sha256').update(fs.readFileSync(process.env.YMCC_FAN_BRIDGE_SOURCE_BEFORE||path.join(root,'src/bridge/fanHost.ts'))).digest('hex'),fixtureSha256:createHash('sha256').update(fs.readFileSync(fixture)).digest('hex'),bundleSha256:createHash('sha256').update(js).digest('hex')};
 const result={sourceBinding,ok:errors.length===0&&cases.every(r=>r.ok),checks:cases.length,cases,pageErrors:errors,scope:'real FanView + real lifecycle; real Vue mount/unmount; held inert HC Open/native/launcher; no device or CPU benchmark'};
 writeBootFixtureFile(out,'results.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));assert(result.ok,'Fan remount failure '+cases.filter(c=>!c.ok).map(c=>c.name).join(', '));
}finally{try{await session?.close();}finally{await new Promise(r=>server.close(r));}}
});
