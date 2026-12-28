import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
const root=process.cwd(), req=createRequire(path.join(root,'package.json'));
const {build}=req('esbuild'), {parse,compileScript,compileStyle}=req('vue/compiler-sfc');
import {withFanBrowser} from './fixtures/fan_browser_output.mjs';
await withFanBrowser(root,process.env.YMCC_FAN_OBSERVATION_CANCEL_EVIDENCE_DIR,async(out,chromium,executablePath)=>{
const readyOnly=process.argv.slice(2).length===1&&process.argv[2]==='--merged-ready-only';
assert.ok(!process.argv[2]||readyOnly,'unknown fan observation selection');
const fixture=path.join(root,'tools/fan_view_bridge_wake_fixture.ts');
const mocks={
  '@/bridge/fanHost':`export {fanHostLifecycle,resolveFanEntryAction} from ${JSON.stringify(fixture)};`,
  '@/bridge/topmon':'export const topMonitorData={value:{tempC:55}};',
  '@/bridge/fanFeature':`import ${JSON.stringify(fixture)};export const FAN_FORCE_PREVIEW=false;export function getFanFeatureSettings(){return {configured:true,preset:'balanced',presetCurves:window.__chain.curves,nodes:structuredClone(window.__chain.curves.balanced),motionEnabled:false};}export function getFanPresetCurve(n){return structuredClone(window.__chain.curves[n]);}export async function recordFanHandshake(){}export async function saveFanPresetSelection(name){const nodes=getFanPresetCurve(name);await saveFanCurve(nodes,name);return nodes;}export async function saveFanCurve(){}export function setFanDiagnosticLoggingEnabled(){}export function setFanControlActive(v){window.__chain.lastControlActive=v;}export function setFanNavigationDuty(v){window.__chain.lastNavDuty=v;}export async function setFanMotionEnabled(){}`,
  '@/bridge/settingsRepository':'export async function readSettingsSection(){return {};}export async function saveSettingsSection(){}export async function saveFanBootPreference(){throw Error("unexpected boot preference write")}',
};
const styles=[];
const result=await build({stdin:{resolveDir:root,loader:'ts',contents:"import {createApp} from 'vue';import Page from './src/views/FanView.vue';createApp(Page).mount('#app');"},bundle:true,write:false,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'real-fan-chain-with-platform-boundaries',setup(b){
 if(process.env.YMCC_FAN_BRIDGE_SOURCE_BEFORE)b.onLoad({filter:/src[\\/]bridge[\\/]fanHost\.ts$/},a=>({contents:fs.readFileSync(process.env.YMCC_FAN_BRIDGE_SOURCE_BEFORE,'utf8'),loader:'ts',resolveDir:path.dirname(a.path)}));

  b.onResolve({filter:/.*/},a=>a.path in mocks?{path:a.path,namespace:'ui-boundary'}:undefined);
  b.onLoad({filter:/.*/,namespace:'ui-boundary'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:root}));
  b.onLoad({filter:/\.vue$/},a=>{const pageSource=process.env.YMCC_FAN_VIEW_SOURCE_BEFORE&&/[\\/]FanView\.vue$/.test(a.path)?process.env.YMCC_FAN_VIEW_SOURCE_BEFORE:a.path;const {descriptor,errors}=parse(fs.readFileSync(pageSource,'utf8'),{filename:a.path});assert.equal(errors.length,0);const id='data-v-'+createHash('sha256').update(a.path).digest('hex').slice(0,8),code=compileScript(descriptor,{id,inlineTemplate:true});for(const s of descriptor.styles){const css=compileStyle({source:s.content,filename:a.path,id,scoped:s.scoped});assert.equal(css.errors.length,0);styles.push(css.code);}return {contents:code.content.replace('export default','const component=')+`\ncomponent.__scopeId=${JSON.stringify(id)};export default component;`,loader:'ts',resolveDir:path.dirname(a.path)};});
}}]});
const js=result.outputFiles[0].text,css=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\n'+styles.join('\n');
const html=`<!doctype html><meta charset="utf-8"><title>Real Fan UI and lifecycle wake chain</title><style>${css}</style><div id="app"></div><script src="/chain.js"></script>`;
const server=createServer((q,r)=>{r.setHeader('Content-Type',q.url==='/chain.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');r.end(q.url==='/chain.js'?js:html);});
await new Promise(r=>server.listen(0,'127.0.0.1',r));


const errors=[],cases=[];let browser,page;
try{
 browser=await chromium.launch({headless:true,executablePath});
 page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{const original=window.setInterval.bind(window),clear=window.clearInterval.bind(window),ticks=new Map();window.__fanPageObservationTicks=ticks;window.setInterval=(fn,ms,...args)=>{const id=original(fn,ms,...args);if(ms===5000&&typeof fn==='function')ticks.set(id,()=>fn(...args));return id;};window.clearInterval=id=>{ticks.delete(id);clear(id);};});
 const snapshot=()=>page.evaluate(()=>({pressed:document.querySelector('.fan-toggle [role=switch]').getAttribute('aria-checked'),text:document.querySelector('.fan-toggle [role=switch]').title,disabled:document.querySelector('.fan-toggle [role=switch]').disabled,notice:document.querySelector('.fan-status-banner')?.textContent,globalActive:window.__chain.lastControlActive,writes:window.__chain.boundary.writes,intent:window.__chain.lifecycle.hasControlIntent,recovery:window.__chain.lifecycle.recoveryActive,enables:window.__chain.trace.filter(t=>t.op==='enable').length}));
 if(!readyOnly)for(const shape of ['error','not-ready'])for(const action of ['new-manual','new-bridge-curve','off','hide']){
  await page.goto('http://127.0.0.1:'+server.address().port+'/?family=ROGAlly&cold=1');await page.waitForSelector('.fan-toggle [role=switch]');
  await page.evaluate(()=>{const f=window.__chain;f.setNative(6,'ready');f.lifecycle.setPowerGeneration(6);f.lifecycle.observePowerBoundary('resume-ready',6);});
  await page.locator('.fan-toggle [role=switch]').click();await page.waitForFunction(()=>document.querySelector('.fan-toggle [role=switch]').getAttribute('aria-checked')==='true'&&!document.querySelector('.fan-toggle [role=switch]').disabled,null,{timeout:7000});
  await page.evaluate(shape=>{
   const f=window.__chain,original=f.boundary.getState.bind(f.boundary),readPower=f.lifecycle.readNativePowerState.bind(f.lifecycle);let read=true,native=true;
   const test=window.__observationCancel={entered:false,release:null};
   f.boundary.getState=async()=>{if(read){read=false;if(shape==='error')throw new Error('fixture current GET error');return {...f.boundary.snapshot(),hardwareWritesEnabled:false,hardwareWrites:false};}return original();};
   f.lifecycle.readNativePowerState=async()=>{if(native){native=false;test.entered=true;return new Promise(resolve=>{test.release=()=>resolve({...f.native});});}return readPower();};
   for(const tick of window.__fanPageObservationTicks.values())tick();
  },shape);
  await page.waitForFunction(()=>window.__observationCancel.entered);
  if(action==='new-manual'){
   await page.locator('.fan-toggle [role=switch]').click();await page.waitForFunction(()=>document.querySelector('.fan-toggle [role=switch]').getAttribute('aria-checked')==='true',null,{timeout:7000});
  }else if(action==='new-bridge-curve'){
   await page.evaluate(async()=>window.__chain.lifecycle.apply(window.__chain.curves.aggressive));
  }else if(action==='off'){
   await page.evaluate(async()=>{await window.__chain.lifecycle.disable();window.dispatchEvent(new CustomEvent('fan:guard-state',{detail:{active:false,state:'awaiting-control'}}));});
  }else{
   await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
  }
  const before=await snapshot();await page.evaluate(()=>window.__observationCancel.release());await page.waitForTimeout(120);const after=await snapshot();
  let ok=true,error='';try{
   assert.equal(after.pressed,before.pressed,'late observation changed current control button');assert.equal(after.globalActive,before.globalActive,'late observation changed the current global control mirror');assert.equal(after.notice,before.notice,'late observation overwrote the current notice');
   assert.equal(after.enables,before.enables,'obsolete observation reissued a curve');
   if(action==='new-manual'||action==='new-bridge-curve'){assert.equal(after.writes,true);if(action==='new-manual')assert.equal(after.pressed,'true');assert.equal(after.recovery,false,'obsolete observation created an owner after newer manual success');}
   if(action==='off'){assert.equal(after.intent,false);assert.equal(after.writes,false);assert.equal(after.recovery,false,'OFF was followed by a newly registered recovery');}
  }catch(e){ok=false;error=String(e);}
  cases.push({shape,action,ok,error,before,after});
 }
 {
  await page.goto('http://127.0.0.1:'+server.address().port+'/?family=GPDWin5&cold=1');await page.waitForSelector('.fan-toggle [role=switch]');
  await page.evaluate(()=>{const f=window.__chain;f.setNative(6,'ready');f.lifecycle.setPowerGeneration(6);f.lifecycle.observePowerBoundary('resume-ready',6);});
  await page.locator('.fan-toggle [role=switch]').click();await page.waitForFunction(()=>document.querySelector('.fan-toggle [role=switch]').getAttribute('aria-checked')==='true'&&!document.querySelector('.fan-toggle [role=switch]').disabled,null,{timeout:7000});
  await page.evaluate(()=>{
   const f=window.__chain,original=f.boundary.getState.bind(f.boundary);
   const test=window.__mergedReady={reads:[],release:null};
   f.boundary.getState=(timeout,source)=>{
    if(source!=='page-telemetry')return original(timeout,source);
    test.reads.push(f.native.generation);
    if(test.reads.length!==1)return original(timeout,source);
    const old=f.boundary.snapshot();return new Promise(resolve=>{test.release=()=>resolve(old);});
   };
   for(const tick of window.__fanPageObservationTicks.values())tick();
  });
  await page.waitForFunction(()=>window.__mergedReady.release!==null,null,{timeout:1000});
  await page.evaluate(async()=>{
   const f=window.__chain;
   await f.sleep(7,false);f.setNative(7,'ready');
   window.__mergedReady.wake=f.lifecycle.resumeAfterNativeReady(7).catch(e=>String(e.message));
  });
   let ok=true,error='',admission,wake,before,after;
  try{
    // Native Ready starts asynchronous reconciliation; inspect admission
    // only once the coordinator has published Ready for this generation.
    await page.waitForFunction(()=>{
      const s=window.__chain.lifecycle.coordinatorSnapshot;
      return s.phase==='ready'&&s.powerGeneration===7&&s.wakeReadyGeneration===7&&window.__mergedReady.reads.includes(7);
    },null,{timeout:1250});
    admission=await page.evaluate(()=>{const {phase,powerGeneration,wakeReadyGeneration}=window.__chain.lifecycle.coordinatorSnapshot;return {phase,powerGeneration,wakeReadyGeneration};});
    assert.deepEqual(admission,{phase:'ready',powerGeneration:7,wakeReadyGeneration:7});
   assert(await page.evaluate(()=>window.__mergedReady.reads.includes(7)));
    wake=await page.evaluate(()=>window.__mergedReady.wake);
    before=await snapshot();
   await page.evaluate(()=>window.__mergedReady.release());await page.waitForTimeout(120);
    after=await snapshot();assert.deepEqual(after,before,'retired observation changed current controls, status, or writes');
  }catch(e){ok=false;error=String(e);}
   cases.push({shape:'merged-ready',action:'retire-old-page-status',ok,error,admission,wake,before,after,reads:await page.evaluate(()=>window.__mergedReady.reads)});
 }
 assert.deepEqual(errors,[]);const result={ok:cases.every(c=>c.ok)&&!errors.length,selection:readyOnly?'merged-ready-only':'default',checks:cases.length,cases,pageErrors:errors,hardwareCalls:0,scope:'actual FanView + actual bridge; held pre-wake/page recovery reads; inert Host and Native; no device or CPU benchmark'};
 if(out)fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({ok:result.ok,checks:result.checks,failed:cases.filter(c=>!c.ok).map(c=>c.shape+'/'+c.action+': '+c.error),evidenceRoot:out}));if(!result.ok)process.exitCode=1;
}finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
});
