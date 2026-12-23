// Real feedback card/controls; IPC, settings, and backend calls are in-memory only.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createServer} from 'node:http';import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
// Lifecycle and feedback adapters generate a copy beside their own receipts.
const probe=['browser-probe.mjs','real-component-feedback-probe.mjs'].includes(path.basename(import.meta.filename));
const repo=probe?process.cwd():path.resolve(import.meta.dirname,'..');
assert(!path.relative('G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC',repo));
const helper=file=>import(pathToFileURL(path.join(repo,'tools',file)).href);
const {withBrowserFixtureOutput}=await helper('fixtures/browser_fixture_output.mjs');
const {fixtureBrowserExecutable}=await helper('fixtures/hwinfo_fixture_output.mjs');
const {displayOwnerDirectory,launchBootBrowser,captureBootFixturePng,writeBootFixtureFile}=await helper('boot_modes_fixture/harness.mjs');
const requested=process.argv[2]??null;
assert(process.argv.length<=3 && (requested===null || (requested && !requested.startsWith('--'))));
if(probe){
 assert(requested && !path.relative(import.meta.dirname,displayOwnerDirectory(requested)));
 const rel=path.relative(path.resolve(repo,'../../../Testing/YMCC/Evidence'),import.meta.dirname);
 assert(rel&&!path.isAbsolute(rel)&&!rel.startsWith('..'));
}
const anchor=process.env.YMCC_UI_TEST_REQUIRE_ANCHOR;
const runtime=displayOwnerDirectory(anchor!==undefined?path.dirname(anchor):process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(repo,'../../../Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps'));
const executablePath=fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE);
await withBrowserFixtureOutput(probe?null:requested,async scratch=>{
const out=probe?import.meta.dirname:scratch;
const req=createRequire(path.join(repo,'package.json'));
const {build}=req('esbuild'),{parse,compileScript,compileStyle}=req('vue/compiler-sfc');const{chromium}=createRequire(path.join(runtime,'_lighting.cjs'))('playwright');
const styles=[],errors=[],cases=[];
const mocks={
 '@/bridge/api':`export const gamepadFeedback={capabilities:async()=>structuredClone(window.f.caps),setLed:async a=>{window.f.applies.push(structuredClone(a));if(window.f.failure!==undefined)return {ok:false,reason:window.f.failure,note:window.f.note};if(window.f.busy>0){window.f.busy--;return {ok:false,reason:"owner-lease-busy"}}return {ok:true,physicalEffectVerified:false}},vibrate:async()=>{throw Error('Unexpected vibration')}};`,
 '@/bridge/ipc':`export async function invoke(){return {}};`,
 '@/bridge/powerLifecycleState':`export function captureSharedPowerPublicationPermit(){return {wire:{},current:()=>true,check(){}}}export async function confirmSharedPowerPublication({current}){return current()}export function onSharedPowerLifecycle(){return ()=>{}}`,
 '@/bridge/settingsRepository':`export async function loadScopedSettings(scope){scope.check();if(window.__settingsRuntimeFallback)throw Error('settings unavailable');return structuredClone(window.f.settings)};export async function saveSettingsSection(section,value){window.f.saved.push({section,value:JSON.parse(JSON.stringify(value))});Object.assign(window.f.settings[section].feedback.lighting,JSON.parse(JSON.stringify(value.feedback.lighting)))};`,
};
mocks['@/bridge/settingsRepository']+='export async function saveControllerLightingTuning(field,value,baseline,current){if(!current())return;const lighting=window.f.settings.gamepad.feedback.lighting;if(lighting.mode!==baseline.mode||lighting[field]!==baseline.value)throw Error("unexpected lighting baseline");lighting[field]=value;return {confirmed:true,lighting:structuredClone(lighting)}}';
const bundle=await build({stdin:{resolveDir:repo,loader:'ts',contents:`import{createApp,h}from'vue';import Card from './src/components/ControllerFeedbackCapabilitiesCard.vue';let app;
window.mount=(scenario)=>{app?.unmount();const supported=scenario==='onex';window.f={applies:[],saved:[],caps:{ledAvailable:true,supportsSecondColor:scenario==='x2mini',secondaryBreathingOnly:scenario==='x2mini',lightingFixedSpeed:scenario==='x2mini',brightnessAvailable:scenario!=='loki',ledEffects:scenario==='x2mini'?['solid','breathing']:supported?['solid','preset']:['solid','rainbow'],ledPresets:supported?Array.from({length:11},(_,i)=>({id:'LEDPreset_OneXPlayerX1_Preset'+String(i+1).padStart(2,'0'),label:'预设 '+(i+1)})):[],presetDeclared:scenario==='x2mini'||scenario==='mini'||supported,presetImplemented:supported,vibrationAvailable:false,physicalPrimarySlot:-1},settings:{gamepad:{feedback:{vibrationStrength:70,lighting:{enabled:true,off:false,mode:supported?'preset':'solid',presetId:'LEDPreset_OneXPlayerX1_Preset09',color:'#112233',color2:'#445566',speed:65,brightness:42}}}}};app=createApp({render:()=>h(Card)});app.mount('#app')};window.mount('onex');`},bundle:true,write:false,format:'iife',platform:'browser',loader:{'.png':'dataurl','.svg':'dataurl'},alias:{'@':path.join(repo,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'lighting-fixture',setup(b){
 b.onResolve({filter:/.*/},a=>a.path in mocks?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:repo}));
 b.onLoad({filter:/\.vue$/},a=>{const{descriptor}=parse(fs.readFileSync(a.path,'utf8'),{filename:a.path}),id='data-v-'+crypto.createHash('sha1').update(a.path).digest('hex').slice(0,8);const c=compileScript(descriptor,{id,inlineTemplate:true});for(const s of descriptor.styles){const css=compileStyle({source:s.content,filename:a.path,id,scoped:s.scoped});assert.deepEqual(css.errors,[]);styles.push(css.code)}return{contents:c.content.replace('export default','const C =')+'\nC.__scopeId='+JSON.stringify(id)+';export default C;',loader:'ts',resolveDir:path.dirname(a.path)}});
}}]});
const html='<!doctype html><meta charset="utf-8"><style>'+fs.readFileSync(path.join(repo,'src/styles/tokens.css'),'utf8')+styles.join('\n')+'body{background:var(--bg-solid);color:var(--text);font-family:system-ui;margin:20px}#app{max-width:1000px;margin:auto}.card{border:1px solid #293745;border-radius:12px;padding:20px;background:var(--bg-panel)}</style><main id="app"></main><script src="/fixture.js"></script>';
const server=createServer((r,s)=>{s.setHeader('Content-Type',r.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');s.end(r.url==='/fixture.js'?bundle.outputFiles[0].text:html)});// Port 0 can select a browser-forbidden low port on this desktop. Keep the
// listener in the high dynamic range and retry occupied/denied candidates.
async function listenForBrowser(){
 for(let attempt=0;attempt<32;attempt++){
  const candidate=crypto.randomInt(49152,65536);
  try{
   await new Promise((resolve,reject)=>{
    const failed=error=>{server.removeListener('listening',ready);reject(error)};
    const ready=()=>{server.removeListener('error',failed);resolve()};
    server.once('error',failed);server.once('listening',ready);server.listen(candidate,'127.0.0.1');
   });
   return;
  }catch(error){if(error.code!=='EADDRINUSE'&&error.code!=='EACCES')throw error;}
 }
 throw new Error('Could not reserve a browser-compatible loopback port');
}
await listenForBrowser();let session;
try{
 session=await launchBootBrowser(()=>chromium,{executablePath});const page=await session.browser.newPage({serviceWorkers:'block',viewport:{width:1280,height:900}});page.on('pageerror',e=>errors.push(e.message));const origin='http://127.0.0.1:'+server.address().port;
 await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 await page.goto(origin);
 await page.locator('.preset-field').waitFor();await page.waitForFunction(()=>window.f.applies.length===1);await page.getByRole('status').filter({hasText:'实体效果仍需手动确认'}).waitFor();cases.push('successful lighting receipt without physical proof stays visibly unconfirmed');assert.equal(await page.locator('.preset-field button').first().textContent().then(s=>s.trim()),'预设 9');let call=await page.evaluate(()=>window.f.applies[0]);assert.equal(call.mode,'preset');assert.equal(call.presetId,'LEDPreset_OneXPlayerX1_Preset09');assert.equal(call.brightness,42);assert.equal(await page.locator('.color-field').count(),0);cases.push('persisted stable preset ID reaches real card/API args, not enum128 or array position');
 await page.locator('.preset-field button').first().click();assert.equal(await page.getByRole('option').count(),11);await page.getByRole('option',{name:'预设 11',exact:true}).click();await page.waitForFunction(()=>window.f.applies.length===2);call=await page.evaluate(()=>window.f.applies[1]);assert.equal(call.presetId,'LEDPreset_OneXPlayerX1_Preset11');const saved=await page.evaluate(()=>window.f.saved.at(-1).value.feedback.lighting.presetId);assert.equal(saved,call.presetId);cases.push('real preset selection persists and applies the same stable ID');if(requested)await captureBootFixturePng(page,out,'onex-preset-card.png');
 await page.locator('.effect-field button').first().click();await page.getByRole('option',{name:'常亮',exact:true}).click();await page.waitForFunction(()=>window.f.applies.length===3);assert.equal(await page.locator('.preset-field').count(),0);assert.equal(await page.locator('.color-field').count(),1);call=await page.evaluate(()=>window.f.applies.at(-1));assert.equal(call.mode,'solid');assert.equal(call.presetId,undefined);cases.push('normal color mode resumes its existing route without preset ID');
 await page.evaluate(()=>window.mount('loki'));await page.waitForFunction(()=>window.f.applies.length===1);assert.equal(await page.getByRole('slider',{name:'亮度',exact:true}).count(),0);assert.equal(await page.locator('.color-field').count(),1);assert.equal(await page.locator('.preset-field').count(),0);cases.push('Loki keeps normal color and on/off controls without a no-op brightness slider');if(requested)await captureBootFixturePng(page,out,'loki-color-without-fake-brightness.png');
 await page.evaluate(()=>window.mount('mini'));await page.waitForFunction(()=>window.f.applies.length===1);assert.equal(await page.getByRole('slider',{name:'亮度',exact:true}).count(),1);assert.equal(await page.locator('.preset-field').count(),0);assert.equal(await page.locator('.unavailable-hint').filter({hasText:'预设暂不可用'}).count(),1);await page.locator('.effect-field button').first().click();assert.equal(await page.getByRole('option',{name:'预设',exact:true}).count(),0);assert.equal(await page.getByRole('option',{name:'彩虹',exact:true}).count(),1);cases.push('Mini retains HID light/brightness with explicit unsupported preset rather than serial fallback');
 await page.evaluate(()=>window.mount('x2mini'));
 await page.waitForFunction(()=>window.f.applies.length===1);
 assert.equal(await page.locator('.color-field').count(),2);
 assert.equal(await page.getByRole('slider',{name:'亮度',exact:true}).count(),1);
 await page.locator('.effect-field button').first().click();
 assert.equal(await page.getByRole('option').count(),2);
 await page.getByRole('option',{name:'副灯呼吸',exact:true}).click();
 await page.waitForFunction(()=>window.f.applies.length===2);
 call=await page.evaluate(()=>window.f.applies[1]);
 assert.equal(call.mode,'breathing');
 assert.equal(call.brightness,42);
 assert.equal(call.color,'#112233');
 assert.equal(call.color2,'#445566');
 cases.push('X2 Mini Pro exposes two effects and submits separate primary and secondary colors');
 const brightness=page.getByRole('slider',{name:'亮度',exact:true});
 assert.equal(await page.getByRole('slider',{name:'速度',exact:true}).isDisabled(),true);
 await brightness.evaluate(el=>{
   el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:8,button:0}));
   el.value='65';el.dispatchEvent(new Event('input',{bubbles:true}));
   el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:8,button:0}));
 });
 const expectApply=async(count,enabled)=>{
   await page.waitForFunction(n=>window.f.applies.length>=n,count,{timeout:4000});
   const calls=await page.evaluate(()=>window.f.applies);
   assert.equal(calls.length,count);
   assert.equal(calls.at(-1).enabled,enabled);
   assert.equal(calls.at(-1).brightness,enabled?65:0);
   assert.equal(calls.at(-1).mode,'breathing');
   assert.equal(calls.at(-1).color2,'#445566');
 };
 await expectApply(3,true);
 cases.push('X2 Mini Pro active breathing survives 65 percent brightness commit');
 for(const [index,count] of [[1,4],[0,6]]){
   const toggle=page.locator('.light-switch').nth(index).locator('button').first();
   await toggle.click({timeout:3000});await expectApply(count,false);
   await toggle.click({timeout:3000});await expectApply(count+1,true);
 }
 cases.push('X2 Mini Pro restores breathing after brightness and control switches');
 // A previous helper may still own the endpoint. A new edit must win
 // while its predecessor is waiting for a pre-write refusal to clear.
 await page.evaluate(()=>{window.f.busy=4});
 const choose=async label=>{
   await page.locator('.effect-field button').first().click();
   const option=page.getByRole('option',{name:label,exact:true});
   await option.waitFor({state:'visible',timeout:2000});
   await option.click({timeout:1500});
 };
 await choose('常亮');
 await page.waitForFunction(()=>window.f.applies.length>=8,null,{timeout:4000});
 await choose('副灯呼吸');
 await page.waitForFunction(()=>window.f.applies.length>=12,null,{timeout:6000});
 await page.waitForTimeout(1300);
 const pending=await page.evaluate(()=>window.f.applies.slice(7));
 assert.equal(pending[0].mode,'solid');
 const firstBreathing=pending.findIndex(x=>x.mode==='breathing');
 assert.ok(firstBreathing>0);
 assert.ok(pending.slice(firstBreathing).every(x=>x.mode==='breathing'&&x.brightness===65&&x.enabled));
 assert.equal(pending.length,5);
 cases.push('Rapid solid to breathing edits keep the last request after four pre-write refusals');
 for(const [reason,message] of [
   ['aura-reopen-failed','ROG Aura 灯光接口未连接或无法打开'],
   ['aura-interface-mismatch','ROG Aura 接口信息已变化'],
   ['aura-probe-failed','ROG Aura 灯光接口未响应'],
   ['aura-output-failed','ROG Aura 灯效写入失败'],
   ['aura-short-write','ROG Aura 灯效数据未完整发送'],
   ['aura-brightness-failed','ROG Aura 亮度写入失败'],
   ['','设备未返回失败原因'],
 ]) {
   await page.evaluate(value=>{window.mount('rog');window.f.failure=value;},reason);
   await page.locator('.feedback-status').filter({hasText:message}).waitFor({timeout:3000});
   assert.equal(await page.evaluate(()=>window.f.applies.length),1);
 }
 cases.push('Aura failures identify the affected operation, without automatic replay');
 cases.push('Legacy empty failure reason remains actionable');
 for(const [note,message] of [
   ["Access to the path 'COM3' is denied.",'灯光串口访问被拒绝'],
   ['OneX lighting serial port not found; expectedDescriptor=private','未找到可用的灯光串口'],
   ['onex-write-queue-timeout','灯光写入未确认'],
   ["Access to the path 'COM3/private' is denied.",'灯光组件未完成设置'],
 ]) {
   await page.evaluate(value=>{window.mount('onex');window.f.failure='light-setter-result-not-ok';window.f.note=value;},note);
   const status=page.locator('.feedback-status').filter({hasText:message});
   await status.waitFor({timeout:3000});
   assert.doesNotMatch(await status.textContent(),/private|COM3/);
   assert.equal(await page.evaluate(()=>window.f.applies.length),1);
 }
 cases.push('OneX serial denial, absent port, queue failure and untrusted note are distinct with no raw path exposure');
 assert.deepEqual(errors,[]);if(requested)writeBootFixtureFile(out,'browser-results.json',JSON.stringify({ok:true,cases,errors,browserPort:server.address().port,hardwareIo:false,HCAssemblyLoaded:false,scope:'real Vue card and controls with IPC/settings memory fakes'},null,2));console.log('LIGHTING_OPERATIONS_BROWSER_OK groups='+cases.length+' deviceOperations=0');
}finally{try{await session?.close();}finally{await new Promise(r=>server.close(r));}}
});
