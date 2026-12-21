// Offline tests of the production component and bridge parser. No native API or registry access.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import {createHash,randomInt} from 'node:crypto';
import {startBatteryControllerBridge} from './ymcc_sim/global/battery-signals/controller-proxy.mjs';
import {runLiveBatteryCases} from './ymcc_sim/global/battery-signals/live-browser-cases.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
import {launchBootBrowser,workspaceChromium,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
const receiptOnly = process.argv.includes('--receipt-only');
const explicit=receiptOnly?null:process.env.YMCC_BATTERY_TEST_OUT;
const executablePath=process.env.YMCC_UI_BROWSER_EXE?resolveHwinfoInput(process.env.YMCC_UI_BROWSER_EXE):null;
assert(!receiptOnly || !process.env.YMCC_BATTERY_BRIDGE_DLL, '--receipt-only requires offline browser IPC');
await withBrowserFixtureOutput(explicit?path.resolve(explicit):null,async out=>{
const req = createRequire(path.join(root,'package.json'));
const { build } = req('esbuild');
const { parse, compileScript, compileStyle } = req('vue/compiler-sfc');
const usedSourceHashes={};
const recordSource=(file,bytes)=>{const relative=path.relative(root,file).replaceAll('\\','/');if(relative.startsWith('src/'))usedSourceHashes[relative]=createHash('sha256').update(bytes).digest('hex');};
const tokenBytes=fs.readFileSync(path.join(root,'src/styles/tokens.css'));recordSource(path.join(root,'src/styles/tokens.css'),tokenBytes);
const styles = [tokenBytes.toString('utf8')];
const fixture = `
import {createApp,h,ref,KeepAlive} from 'vue';
import Component from './src/components/BatteryChargeSettings.vue';
import * as model from './src/bridge/batteryCharge';
import {getSharedPowerLifecycleDiagnostics,onSharedPowerLifecycle} from './src/bridge/powerLifecycleState';
import {startForegroundPowerSourceRefresh} from './src/bridge/powerSource';
window.__startPowerSource=()=>startForegroundPowerSourceRefresh(()=>{});
window.__model=model;window.__powerDiagnostics=getSharedPowerLifecycleDiagnostics;
window.__fixture={calls:[],state:null,defer:false,fail:false,failSet:false,pending:[],actualController:new URLSearchParams(location.search).get('actual-controller')==='1',power:{phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:1,suspendSerial:0,observedNotificationSequence:1}};
window.__publishPower=(generation,phase,notificationPending=false,suspendSerial=window.__fixture.power.suspendSerial,observedNotificationSequence=window.__fixture.power.observedNotificationSequence)=>{const f=window.__fixture;f.power={phase,generation,known:true,inputReady:phase==='ready',hardwareWritesAllowed:phase==='ready',notificationPending,suspendSerial,observedNotificationSequence,publicationRevision:f.power.publicationRevision+1};window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:structuredClone(f.power)}));};
const stopReentry=onSharedPowerLifecycle(power=>{
 const f=window.__fixture;
 if(!f.reenterReady||power.phase!=='resuming')return;
 f.reenterReady=false;
 f.retiredAdmissionRevision=power.admissionRevision;
 window.__publishPower(power.generation,'ready');
});
const fixtureApp=createApp({setup(){const shown=ref(true),version=ref(0);window.__show=v=>shown.value=v;window.__reset=v=>{window.__fixture.state=v;shown.value=true;version.value++};return()=>h(KeepAlive,{key:version.value},{default:()=>shown.value?h(Component):null})}});window.__destroy=()=>{fixtureApp.unmount();stopReentry()};fixtureApp.mount('#app');
`;
const ipcMock = `export const isNativeRuntime=true;export class IpcTimeoutError extends Error {} export function emitNativeEvent(event,data){window.__fixture.calls.push({event,data});} export function on(name,handler){const listener=event=>handler(event.detail);window.addEventListener('ipc:'+name,listener);return()=>window.removeEventListener('ipc:'+name,listener);}export async function invoke(cmd,args,options){const f=window.__fixture;f.calls.push({cmd,args,options});
if(cmd==='power.lifecycle'){const fact=f.nextPowerRead??f.power;f.nextPowerRead=undefined;return structuredClone(fact);}
if(cmd==='diagnostics.frontendError')return {ok:true};
if(f.actualController){const response=await fetch('/controller',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command:cmd,args:args??{}})});if(!response.ok)throw Error('controller bridge rejected request');return await response.json();}
if(cmd==='battery.charge.refresh'&&f.state.verification==='unconfirmed'&&!f.fail){f.state={...f.state,ok:true,supported:true,verification:'readback',fence:'b'.repeat(64),reason:''}}
 if(cmd==='battery.charge.get'||cmd==='battery.charge.refresh'){if(f.fail)throw Error('fixture read failure');if(f.defer)return new Promise((resolve,reject)=>{const signal=options?.signal;const abort=()=>reject(Error('IPC request retired'));if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});f.pending.push(value=>{signal?.removeEventListener('abort',abort);resolve(value)});});return structuredClone(f.state)}
if(cmd==='battery.charge.set'){
 if(f.failSet)throw Error('fixture lost acknowledgement');
 if(f.deferSet)return new Promise((resolve,reject)=>{f.pendingSet=resolve;f.rejectPendingSet=reject;});
 const software=f.state.kind==='software-bypass-threshold',ack=f.state.family==='ASUS';
 f.state={...f.state,requestedLimit:args.target,currentLimit:software||ack?null:args.target,managed:!software||args.target<100,verification:software?(args.target===100?'unmanaged':'software-active'):ack?'acknowledged':'readback',preferenceSaved:!f.failPreference,preferenceReason:f.failPreference?'开机全局充电偏好未保存':''};return structuredClone(f.state);
}
if(cmd==='battery.charge.release'){if(f.deferRelease)return new Promise(resolve=>{f.pendingRelease=resolve;});f.state={...f.state,ok:true,supported:true,managed:false,requestedLimit:100,reason:'',verification:'unmanaged'};return structuredClone(f.state)}
throw Error('unexpected command '+cmd)}`;
const output = await build({metafile:true,absWorkingDir:root,stdin:{contents:fixture,resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},plugins:[{
 name:'battery-charge-offline',setup(b){
  b.onResolve({filter:/.*/},args=>{
    const normalized=args.importer.replaceAll('\\','/');
    if(args.path==='@/bridge/ipc'||(args.path==='./ipc'&&normalized.includes('/src/bridge/')))return {path:'ipc',namespace:'mock'};
    if(args.path==='@/gamepad/focus')return {path:'focus',namespace:'mock'};
    return null;
  });
  b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:args.path==='ipc'?ipcMock:`export const focusGamepadElement=el=>el?.focus();export const getGamepadPopupPlacement=()=>({style:{left:'24px',top:'180px',maxHeight:'360px'}});`,loader:'ts'}));
  b.onResolve({filter:/^@\//},args=>({path:path.join(root,'src',args.path.slice(2))+(path.extname(args.path)?'':'.ts')}));
  b.onLoad({filter:/\.[cm]?[jt]sx?$/},args=>{
    const relative=path.relative(root,args.path).replaceAll('\\','/');if(!relative.startsWith('src/'))return;
    const bytes=fs.readFileSync(args.path);recordSource(args.path,bytes);
    const extension=path.extname(args.path).slice(1);
    return {contents:bytes.toString('utf8'),loader:extension.replace(/^[cm](?=[jt]s$)/,''),resolveDir:path.dirname(args.path)};
  });
  b.onLoad({filter:/\.(?:png|svg)$/},args=>{const bytes=fs.readFileSync(args.path);recordSource(args.path,bytes);return {contents:bytes,loader:'dataurl'};});
  b.onLoad({filter:/\.vue$/},args=>{
    const bytes=fs.readFileSync(args.path);recordSource(args.path,bytes);const {descriptor}=parse(bytes.toString('utf8'));
    const id='data-v-'+path.basename(args.path).replace(/\W/g,'');
    for(const style of descriptor.styles){const compiled=compileStyle({source:style.content,id,scoped:style.scoped});assert.deepEqual(compiled.errors,[]);styles.push(compiled.code)}
    const code=compileScript(descriptor,{id,inlineTemplate:true}).content.replace('export default','const component=')+`\ncomponent.__scopeId=${JSON.stringify(id)};export default component;`;
    return {contents:code,loader:'ts',resolveDir:path.dirname(args.path)};
  });
 }
}]});
const html=`<!doctype html><meta charset="utf-8"><style>${styles.join('\n')}body{background:#0b1016;color:var(--text);font-family:system-ui;padding:24px}.card{padding:20px;background:var(--bg-panel);border-radius:12px;max-width:700px}.muted{color:var(--text-dim)}.card-title{margin:0;font-size:18px}</style><div id="app"></div><script src="/fixture.js"></script>`;
let liveBridge=null;
const server=createServer(async(request,response)=>{
 if(request.url==='/controller'){
  try{if(!liveBridge||request.method!=='POST')throw Error('NO_LIVE_CONTROLLER');let text='';for await(const chunk of request){text+=chunk.toString();if(text.length>16384)throw Error('REQUEST_TOO_LARGE');}const input=JSON.parse(text),reply=await liveBridge.request(input.command,input.args??{});response.setHeader('Content-Type','application/json');response.end(JSON.stringify(reply));}
  catch{response.writeHead(400);response.end(JSON.stringify({error:'CONTROLLER_FIXTURE_REQUEST_FAILED'}));}return;
 }
 response.setHeader('Content-Type',request.url==='/fixture.js'?'text/javascript':'text/html;charset=utf-8');response.end(request.url==='/fixture.js'?output.outputFiles[0].text:html);
});
// Keep the existing browser environment on safe high loopback ports.
for(let attempt=0;attempt<32&&!server.listening;attempt++){
 try{await new Promise((resolve,reject)=>{const bad=e=>{server.off('listening',ready);reject(e)};const ready=()=>{server.off('error',bad);resolve()};server.once('error',bad);server.once('listening',ready);server.listen(randomInt(49152,65536),'127.0.0.1')});}
 catch(error){if(!['EADDRINUSE','EACCES'].includes(error.code))throw error;}
}
if(!server.listening)throw Error('BATTERY_BROWSER_PORT_UNAVAILABLE');
const sourceFiles=new Set(['tools/battery_charge_browser_selftest.mjs','tools/boot_modes_fixture/harness.mjs','tools/fixtures/browser_fixture_output.mjs','tools/fixtures/hwinfo_fixture_output.mjs','tools/fixtures/fixture_failure_budget.mjs','src/styles/tokens.css']);
for(const input of Object.keys(output.metafile.inputs)){const absolute=path.resolve(root,input),relative=path.relative(root,absolute).replaceAll('\\','/');if(relative.startsWith('src/')&&fs.existsSync(absolute))sourceFiles.add(relative);}
const hash=file=>createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');
const sourceHashes=Object.fromEntries([...sourceFiles].sort().map(file=>[file,usedSourceHashes[file]??hash(file)]));
let receipt;
const state={schema:1,ok:true,supported:true,batteryPresent:true,model:'Fixture',family:'Lenovo',kind:'firmware-fixed',choices:[80,100],currentLimit:100,requestedLimit:null,managed:false,verification:'readback',fence:'a'.repeat(64),reason:''};
let session;const cases=[],errors=[];
try{
 if(process.env.YMCC_BATTERY_BRIDGE_DLL)liveBridge=await startBatteryControllerBridge({dll:process.env.YMCC_BATTERY_BRIDGE_DLL,evidenceDir:path.join(out,'live-controller'),dotnet:process.env.YMCC_BATTERY_TEST_DOTNET});
 session=await launchBootBrowser(workspaceChromium,{executablePath});
 const page=await session.browser.newPage({viewport:{width:900,height:650}});await page.clock.install();page.on('pageerror',e=>errors.push(e.message));await page.goto(`http://127.0.0.1:${server.address().port}`);
 const panel=page.getByTestId('battery-charge-settings');
 const refresh=async value=>{await page.evaluate(v=>{window.__fixture.state=v;window.dispatchEvent(new Event('focus'));},value);await page.waitForTimeout(80)};
 const choose=async text=>{await page.getByRole('button',{name:'充电上限档位',exact:true}).click();await page.getByRole('option',{name:text,exact:true}).click()};
 assert.equal(await panel.count(),1);assert.match(await panel.textContent(),/当前读取失败/);cases.push('charging card stays visible during initial unknown or failed read');
 const win5={...state,ok:false,supported:false,batteryPresent:false,model:'G1618-05',family:'',kind:'unsupported',choices:[],currentLimit:null,requestedLimit:null,verification:'unknown',reason:'此设备暂无可确认的充电上限接口'};
 await refresh(win5);assert.equal(await panel.count(),1);assert.match(await panel.textContent(),/不支持（未检测到内置电池）/);
 await refresh({...win5,batteryPresent:true});assert.equal(await panel.count(),1);assert.match(await panel.textContent(),/此设备暂不支持充电上限/);assert.equal(await page.getByRole('button',{name:'应用',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'充电上限档位',exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')).length),0);cases.push('unsupported and no-battery devices retain the card with explicit unsupported state, no invented route or write');

 await refresh(state);await panel.waitFor();await page.getByRole('button',{name:'充电上限档位',exact:true}).click();assert.equal(await page.getByRole('option').count(),2);await page.getByRole('option',{name:'80%',exact:true}).click();
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')).length),0);cases.push('fixed 80/100 dropdown; selecting never writes');
 await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);assert.equal(await page.evaluate(()=>window.__fixture.calls.find(c=>c.cmd.endsWith('.set')).args.target),80);assert.match(await panel.textContent(),/当前：80%/);cases.push('explicit apply submits selected fixed target');
 await page.evaluate(()=>window.__fixture.failPreference=true);await choose('100%');
 const partialWrites=await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')).length);
 await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);
 assert.match(await panel.textContent(),/设备充电设置已接受，但开机全局充电偏好未保存/);
 assert.equal(await page.evaluate(()=>window.__fixture.state.currentLimit),100);
 assert.match(await page.getByRole('button',{name:'充电上限档位',exact:true}).textContent(),/100%/);
 await page.setViewportSize({width:420,height:720});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'partial-save warning overflows the handheld card');await page.setViewportSize({width:900,height:650});
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(60);
 assert.match(await panel.textContent(),/开机全局充电偏好未保存/);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')).length),partialWrites+1,'preference save failure caused an automatic device retry');
 await page.evaluate(()=>window.__fixture.failPreference=false);await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);
 assert.doesNotMatch(await panel.textContent(),/开机全局充电偏好未保存/);cases.push('partial global preference save remains visible through passive reads without automatic device replay');
 await page.evaluate(async()=>{await window.__model.batteryCharge.set('a'.repeat(64),80,{origin:'boot-mode'});await window.__model.batteryCharge.release({origin:'boot-mode'});});
 const originCalls=await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')||c.cmd.endsWith('.release')).slice(-2));
 assert.deepEqual(originCalls.map(c=>c.args),[{fence:'a'.repeat(64),target:80,origin:'boot-mode'},{origin:'boot-mode'}]);
 assert.deepEqual(await page.evaluate(()=>window.__fixture.calls.find(c=>c.cmd.endsWith('.set')).args),{fence:'a'.repeat(64),target:80,powerScope:[1,0,1],powerPublicationRevision:1});
 cases.push('ordinary bridge arguments remain compatible and explicit boot origin reaches both write commands');
 assert.equal(await panel.locator('.description').textContent(),'部分厂家理解的[旁路供电]');assert.equal(await page.getByRole('button',{name:'重新读取',exact:true}).count(),0);assert.equal(await panel.locator('.charge-controls').getByRole('button').count(),2);
 assert.equal(await panel.locator('.health-row').getByRole('button',{name:'开始检测',exact:true}).count(),1);
 // Disk stats share this panel. Keep the exact count scoped to the battery controls.
 assert.equal(await panel.locator('.charge-controls, .health-row:not(.disk-heading)').getByRole('button').count(),3);
 cases.push('charge controls contain dropdown and Apply only, with separate manual health check');
 const jupiter={...state,model:'Jupiter',family:'Valve Steam Deck',kind:'firmware-percent',choices:[50,80,90,100],currentLimit:null,verification:'unknown'};
 await refresh(jupiter);
 assert.match(await panel.textContent(),/当前上限未知，可手动选择后应用/);
 const deckWrites=await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd?.endsWith('.set')).length);
 await choose('80%');
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd?.endsWith('.set')).length),deckWrites);
 await page.getByRole('button',{name:'应用',exact:true}).click();
 await page.waitForTimeout(80);
 assert.match(await panel.textContent(),/当前：80%/);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd?.endsWith('.set')).length),deckWrites+1);
 await refresh({...jupiter,ok:false,supported:false,reason:'Steam Deck 充电上限读数异常 (0xFF)'});
 assert.match(await panel.textContent(),/0xFF/);
 assert.equal(await page.getByRole('button',{name:'充电上限档位',exact:true}).isEnabled(),false);
 await refresh(state);
 cases.push('Jupiter unknown limit allows explicit 80% once, invalid byte disables selection');
 const x2Probe={...jupiter,model:'ONEXPLAYER X2Mini PRO',family:'OneXPlayer X2 Mini Pro',currentLimit:80,verification:'probe-readback'};
 const writesBeforeObservation=await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd?.endsWith('.set')).length);
 await refresh({...x2Probe,supported:false,choices:[],verification:'probe-observe'});
 assert.match(await panel.textContent(),/候选读数 80%/);
 assert.equal(await panel.getByRole('button',{name:'应用',exact:true}).isDisabled(),true);
 assert.equal(await panel.getByRole('button',{name:'充电上限档位',exact:true}).isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd?.endsWith('.set')).length),writesBeforeObservation);
 await refresh(x2Probe);
 const applyLimit=page.getByRole('button',{name:'应用',exact:true});
 assert.match(await panel.textContent(),/当前：80%，首次请选择不同档位并手动应用/);
 assert.equal(await applyLimit.isEnabled(),false);
 const countChargeSets=()=>page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd?.endsWith('.set')).length);
 const beforeProbe=await countChargeSets();
 await choose('90%');
 assert.equal(await applyLimit.isEnabled(),true);
 assert.equal(await countChargeSets(),beforeProbe);
 await applyLimit.click();await page.waitForTimeout(80);
 assert.equal(await countChargeSets(),beforeProbe+1);
 await refresh({...x2Probe,currentLimit:null,supported:false,ok:false,reason:'充电上限读数不稳定，请重新读取'});
 assert.match(await panel.textContent(),/读数异常/);
 assert.equal(await applyLimit.isEnabled(),false);
 await refresh(state);
 cases.push('X2 Mini Pro probe requires a different manually submitted target and blocks unstable readings');
 const staleChoices=await page.evaluate(s=>window.__model.batteryChargeOptions({...s,kind:'firmware-percent',choices:[20,40,50,80,100],currentLimit:40}),state);
 assert.deepEqual(staleChoices.filter(x=>!x.disabled).map(x=>x.value),[50,80,100]);assert.equal(staleChoices[0].disabled,true);cases.push('product floor filters old choices while retaining actual low current value as read-only');
 const gpdChoices=await page.evaluate(s=>window.__model.batteryChargeOptions(window.__model.parseBatteryChargeState({...s,model:'G1618-05',family:'GPD WIN 5',kind:'firmware-percent',choices:[70,80,90,100],currentLimit:80})),state);
 assert.deepEqual(gpdChoices.map(x=>x.value),[70,80,90,100]);assert.ok(gpdChoices.every(x=>!x.disabled));cases.push('GPDTool charge exposes only the four reviewed choices');
 const percent={...state,family:'OneXPlayer',kind:'firmware-percent',choices:[50,60,70,80,90,100],currentLimit:77};
 await refresh(percent);assert.match(await page.getByRole('button',{name:'充电上限档位',exact:true}).textContent(),/77%/);assert.equal(await page.getByRole('button',{name:'应用',exact:true}).isDisabled(),true);cases.push('nonpreset 77 readback preserved without rounding');
 const msiUnknown={...percent,family:'MSI Claw',model:'MS-1T91',choices:Array.from({length:11},(_,i)=>50+i*5),currentLimit:null,verification:'unknown'};
 await refresh(msiUnknown);assert.match(await panel.textContent(),/当前上限未知/);const beforeMsi=await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')).length);
 await choose('80%');assert.equal(await page.getByRole('button',{name:'应用',exact:true}).isEnabled(),true);assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')).length),beforeMsi);
 await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);assert.match(await panel.textContent(),/当前：80%/);cases.push('MSI flag-only unknown limit allows explicit apply without fabricating or auto-writing a value');
 await refresh({...msiUnknown,managed:true,requestedLimit:95});
 assert.equal(await panel.getByRole('status').textContent(),'当前：未确认，请手动应用所选档位');
 assert.match(await panel.getByRole('button',{name:'充电上限档位',exact:true}).textContent(),/95%/);
 const beforeReapply=await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')).length);
 await panel.getByRole('button',{name:'应用',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="battery-charge-settings"] [role="status"]')?.textContent==='当前：95%');
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')).length),beforeReapply+1);
 cases.push('saved MSI 95 is a selection, not a verified limit; the same target can be reapplied');
 const a8={...msiUnknown,model:'MS-1T8K'};
 await refresh(a8);
 const applyA8=panel.getByRole('button',{name:'应用',exact:true});
 const countSets=()=>page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.set')).length);
 const countBefore=await countSets();
 assert.match(await panel.getByRole('status').textContent(),/当前上限未知，可手动选择后应用/);
 assert.ok(await applyA8.isDisabled());
 await choose('80%');assert.equal(await countSets(),countBefore);
 await applyA8.click();
 await page.waitForFunction(()=>document.querySelector('[data-testid="battery-charge-settings"] [role="status"]')?.textContent==='当前：80%');
 assert.equal(await countSets(),countBefore+1);
 await refresh({...a8,ok:false,supported:false,reason:'未找到厂商接口：MSI_ACPI'});
 assert.match(await panel.getByRole('status').textContent(),/MSI_ACPI/);assert.ok(await applyA8.isDisabled());
 cases.push('Claw A8 unknown allows only manual apply, missing MSI_ACPI disables it');
 const asus={...percent,family:'ASUS',currentLimit:null};await refresh(asus);assert.match(await panel.textContent(),/当前上限未知/);await choose('80%');await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(70);assert.match(await panel.textContent(),/当前设置：80%（已接受）/);assert.doesNotMatch(await panel.textContent(),/当前：80%/);cases.push('ASUS write acknowledgement does not fabricate readback');
 const soft={...percent,kind:'software-bypass-threshold',family:'AYANEO',currentLimit:null,requestedLimit:null,verification:'unknown'};await refresh(soft);await choose('80%');await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);assert.match(await panel.textContent(),/当前目标：80%/);
 const releases=await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.release')).length);await page.evaluate(()=>window.__show(false));await page.waitForTimeout(50);await page.evaluate(()=>window.__show(true));await page.waitForTimeout(70);assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd.endsWith('.release')).length),releases);cases.push('KeepAlive navigation leaves software policy active');
 await choose('100%');await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);assert.equal(await page.getByRole('button',{name:'停止软件限充'}).count(),0);assert.match(await page.getByRole('button',{name:'充电上限档位',exact:true}).textContent(),/100%/);cases.push('software 100 means stopped and remains selected');await choose('80%');await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);
 await page.evaluate(()=>window.__fixture.failSet=true);await choose('70%');await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);assert.match(await panel.textContent(),/当前设置未确认/);assert.equal(await page.getByRole('button',{name:'充电上限档位',exact:true}).isEnabled(),true);assert.equal(await page.getByRole('button',{name:'应用',exact:true}).isDisabled(),true);cases.push('unknown software set result keeps 100 percent release available');
 await choose('100%');await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);assert.equal(await page.getByRole('button',{name:'停止软件限充'}).count(),0);assert.match(await page.getByRole('button',{name:'充电上限档位',exact:true}).textContent(),/100%/);cases.push('100 percent Apply releases software ownership after uncertain write');
 await page.evaluate(()=>{window.__fixture.failSet=false;window.__fixture.defer=true;window.dispatchEvent(new Event('focus'))});await page.waitForTimeout(50);await page.evaluate(()=>window.__show(false));await page.waitForTimeout(30);await page.evaluate(()=>window.__show(true));await page.waitForTimeout(30);await page.evaluate(v=>{const f=window.__fixture;f.defer=false;f.state=v;for(const resolve of f.pending.splice(0))resolve(v)},state);await page.waitForTimeout(100);assert.equal(await page.getByRole('button',{name:'应用',exact:true}).isEnabled(),true);cases.push('reactivation during pending read refreshes and releases loading state');
 await page.evaluate(()=>{window.__fixture.fail=true;window.dispatchEvent(new Event('focus'))});await page.waitForTimeout(60);assert.equal(await page.getByRole('button',{name:'应用',exact:true}).isDisabled(),true);cases.push('read failure disables mutation');
 const failures=await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd==='diagnostics.frontendError').map(c=>c.args.where));assert.ok(failures.includes('battery-charge.get')&&failures.includes('battery-charge.set'));cases.push('frontend read and write failures reach the exported error log');
 await page.evaluate(()=>window.__fixture.fail=false);await refresh({...state,supported:false,reason:'此设备暂无可确认的充电上限接口'});assert.match(await panel.textContent(),/当前不可用/);assert.equal(await page.getByRole('button',{name:'应用',exact:true}).isDisabled(),true);cases.push('unsupported battery shows concise unavailable status');
 await refresh({...percent,ok:false,supported:false,currentLimit:null,verification:'unconfirmed'});
 const recoveryStart=await page.evaluate(()=>window.__fixture.calls.length);await choose('80%');
 assert.equal(await page.evaluate(n=>window.__fixture.calls.slice(n).filter(x=>x.cmd.endsWith('.refresh')||x.cmd.endsWith('.set')).length,recoveryStart),0);
 await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);
 const recoveryCalls=await page.evaluate(n=>window.__fixture.calls.slice(n).filter(x=>x.cmd.endsWith('.refresh')||x.cmd.endsWith('.set')),recoveryStart);
 assert.deepEqual(recoveryCalls.map(x=>x.cmd),['battery.charge.refresh','battery.charge.set']);assert.equal(recoveryCalls[1].args.fence,'b'.repeat(64));cases.push('explicit Apply rereads uncertain firmware result and uses the fresh fence');
 await refresh({...percent,ok:false,supported:false,currentLimit:null,verification:'unconfirmed'});
 await choose('80%');
 const beforeLatePreflight=await page.evaluate(()=>{
   const fixture=window.__fixture;
   fixture.defer=true;
   return fixture.calls.filter(call=>call.cmd==='battery.charge.set').length;
 });
 await page.getByRole('button',{name:'应用',exact:true}).click();
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 await page.evaluate(()=>{
   const fixture=window.__fixture;
   fixture.defer=false;
   fixture.power={...fixture.power,publicationRevision:fixture.power.publicationRevision+1};
   fixture.pending.shift()(structuredClone(fixture.state));
 });
 await page.getByRole('button',{name:'应用',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(call=>call.cmd==='battery.charge.set').length),beforeLatePreflight,
   'a recovery preflight with a retired power publication must not dispatch set');
 cases.push('late recovery preflight cannot submit a charge write');
 await refresh({...percent,ok:false,supported:false,currentLimit:null,verification:'unconfirmed'});await choose('80%');await page.evaluate(()=>window.__fixture.fail=true);
 const blockedStart=await page.evaluate(()=>window.__fixture.calls.filter(x=>x.cmd.endsWith('.set')).length);await page.getByRole('button',{name:'应用',exact:true}).click();await page.waitForTimeout(60);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(x=>x.cmd.endsWith('.set')).length),blockedStart);await page.evaluate(()=>window.__fixture.fail=false);cases.push('failed recovery read never sends a setting');
 if(process.env.YMCC_BATTERY_FEEDBACK_FILE){
  const native=JSON.parse(fs.readFileSync(process.env.YMCC_BATTERY_FEEDBACK_FILE,'utf8').replace(/^\uFEFF/,''));
  assert.equal(native.status,'PASS');const feedback=native.controllerFeedback;
  assert.equal(feedback.consumer,'YeManBatteryHost.Controller.Apply');assert.equal(feedback.physicalWrites,0);
  await refresh(feedback.before);assert.match(await panel.textContent(),/当前：100%/);
  await refresh(feedback.after);assert.match(await panel.textContent(),/当前：80%/);
  const parsed=await page.evaluate(value=>window.__model.parseBatteryChargeState(value),feedback.after);
  assert.equal(parsed.currentLimit,80);assert.equal(parsed.fence,feedback.after.fence);
  cases.push('actual Controller snapshot JSON reaches the production bridge parser and component');
 }
 const parser=await page.evaluate(s=>{
  const m=window.__model;let rejected=0;for(const bad of [{...s,choices:[75,100]},{...s,currentLimit:101},{...s,fence:''},{...s,choices:[80,80]},{...s,managed:'yes'}]){try{m.parseBatteryChargeState(bad)}catch{rejected++}}return rejected;
 },state);assert.equal(parser,5);cases.push('malformed IPC schemas rejected');
 await refresh({...percent,currentLimit:80});await page.setViewportSize({width:420,height:720});if(!receiptOnly)await page.screenshot({path:path.join(out,'battery-charge-settings.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);cases.push('compact settings card fits handheld layout');
 await refresh({...soft,managed:true,requestedLimit:80,verification:'software-active'});
 const released=await page.evaluate(()=>window.__model.batteryCharge.release());assert.equal(released.managed,false);cases.push('production release bridge consumes an unmanaged receipt');
 for (const operation of ['set','release']) {
  const previous=operation==='set'?{...percent,currentLimit:77}:{...soft,managed:true,requestedLimit:80,verification:'software-active'};
  await refresh(previous);
  await choose(operation==='set'?'80%':'100%');
  const [deferKey,pendingKey]=operation==='set'?['deferSet','pendingSet']:['deferRelease','pendingRelease'];
  await page.evaluate(key=>{window.__fixture[key]=true;},deferKey);
  await panel.getByRole('button',{name:'应用',exact:true}).click();
  await page.waitForFunction(key=>typeof window.__fixture[key]==='function',pendingKey);
  await page.evaluate(([deferKey,pendingKey,operation])=>{
   const f=window.__fixture;
   f[deferKey]=false;
   f.power={...f.power,publicationRevision:f.power.publicationRevision+1};
   f[pendingKey](operation==='set'?{...f.state,currentLimit:80,requestedLimit:80}:
    {...f.state,managed:false,requestedLimit:100,verification:'unmanaged'});
   f[pendingKey]=undefined;
  },[deferKey,pendingKey,operation]);
  await panel.getByRole('button',{name:'应用',exact:true}).waitFor();
  const expected=operation==='set'?/当前：77%/:/当前目标：80%/;
  assert.match(await panel.textContent(),expected,`late ${operation} acknowledgement must not settle the card`);
  cases.push(`late charge ${operation} acknowledgement preserves current display`);
 }
 await refresh({...percent,currentLimit:77});
 await choose('80%');
 await page.evaluate(()=>{window.__fixture.deferSet=true;});
 await panel.getByRole('button',{name:'应用',exact:true}).click();
 await page.waitForFunction(()=>typeof window.__fixture.rejectPendingSet==='function');
 await page.evaluate(()=>{
  const f=window.__fixture;
  f.deferSet=false;
  f.power={...f.power,notificationPending:true,hardwareWritesAllowed:false,
   observedNotificationSequence:f.power.observedNotificationSequence+1,publicationRevision:f.power.publicationRevision+1};
  f.rejectPendingSet(Error('fixture lost acknowledgement after Native suspend ingress'));
  f.pendingSet=f.rejectPendingSet=undefined;
 });
 await panel.getByRole('button',{name:'应用',exact:true}).waitFor();
 assert.match(await panel.textContent(),/当前：77%/,'late write failure must preserve the last observed charge state');
 await page.evaluate(()=>{const p=window.__fixture.power;window.__publishPower(p.generation,'ready',false,p.suspendSerial,p.observedNotificationSequence);});
 await refresh({...percent,currentLimit:77});
 cases.push('late charge failure waits for shared admission without changing the displayed observation');
 await choose('80%');
 assert.equal(await panel.getByRole('button',{name:'应用',exact:true}).isEnabled(),true,'the fixture starts with a valid draft');
 const lateReadStart=await page.evaluate(()=>({
  calls:window.__fixture.calls.length,
  publication:window.__fixture.power.publicationRevision,
 }));
 await page.evaluate(()=>{window.__fixture.defer=true;window.dispatchEvent(new Event('focus'));});
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 await page.evaluate(()=>{
  const f=window.__fixture;
  f.nextPowerRead={...f.power,publicationRevision:f.power.publicationRevision+1};
  f.pending.shift()({...f.state,currentLimit:80});
 });
 await page.waitForTimeout(40);
 assert.match(await panel.textContent(),/当前：77%/,'a read received before the power notice cannot replace the display');
 const attemptsWhileRetired=await page.evaluate(()=>{
  const f=window.__fixture;
  const button=document.querySelector('.charge-controls > button');
  const disabled=button.disabled;
  const start=f.calls.length;
  button.dispatchEvent(new MouseEvent('click',{bubbles:true}));
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new CustomEvent('ipc:window.hidden'));
  window.dispatchEvent(new CustomEvent('ipc:window.shown'));
  return {disabled, operations:f.calls.slice(start).filter(call=>call.cmd.startsWith('battery.charge.')).map(call=>call.cmd)};
 });
 assert.deepEqual(attemptsWhileRetired,{disabled:true,operations:[]},'a retired publication cannot admit reads or writes, even after hide/show');
 await page.clock.runFor(31000);
 assert.equal(await panel.getByRole('button',{name:'应用',exact:true}).isDisabled(),true,'the old publication does not regain admission when polling time elapses');
 assert.match(await panel.textContent(),/当前：77%/,'timer expiry preserves the last confirmed value');
 await page.evaluate(()=>{
  const f=window.__fixture;
  f.power={...f.power,publicationRevision:f.power.publicationRevision+1};
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:structuredClone(f.power)}));
 });
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 assert.equal(await panel.getByRole('button',{name:'应用',exact:true}).isDisabled(),true,'Apply waits for the new battery read');
 await page.evaluate(()=>{const f=window.__fixture;f.defer=false;f.pending.shift()({...f.state,currentLimit:95});});
 await page.waitForFunction(()=>document.querySelector('.charge-status')?.textContent.includes('当前：95%'));
 assert.equal(await panel.getByRole('button',{name:'应用',exact:true}).isEnabled(),true,'the current read restores Apply for the preserved draft');
 assert.match(await panel.getByRole('button',{name:'充电上限档位',exact:true}).textContent(),/80%/,'the current read preserves the draft selection');
 const lateReadCalls=await page.evaluate(start=>window.__fixture.calls.slice(start)
  .filter(call=>call.cmd?.startsWith('battery.charge.'))
  .map(call=>[call.cmd,call.args?.powerPublicationRevision]),lateReadStart.calls);
 assert.deepEqual(lateReadCalls,[
  ['battery.charge.get',lateReadStart.publication],
  ['battery.charge.get',lateReadStart.publication+1],
 ],'the stale read and its replacement use separate publications without replaying a write');
 cases.push('late charge read preserves the displayed value until a current read settles');
 const transfer=await page.evaluate(()=>window.__fixture.calls.filter(call=>call.cmd.startsWith('battery.charge.')).map(call=>({operation:call.cmd,target:call.args?.target??null,hasFence:typeof call.args?.fence==='string',timeoutMs:call.options?.timeoutMs??null})));
 const executedOperations=[...new Set(transfer.map(call=>call.operation))].sort();
 assert.deepEqual(executedOperations,['battery.charge.get','battery.charge.refresh','battery.charge.release','battery.charge.set']);assert(transfer.every(call=>call.timeoutMs===35000));cases.push('all four production bridge commands carry the bounded request budget');
 // Charging UI recovery uses the actual component, real virtual timers and
 // read-only IPC mocks. No route switch, focus event or write can rescue reads.
 await page.evaluate(()=>{window.__fixture.fail=false;window.__fixture.failSet=false;window.__fixture.defer=false;window.__show(false)});await page.waitForTimeout(30);
 await page.evaluate(v=>window.__reset(v),state);await page.waitForTimeout(60);
 const reads=()=>page.evaluate(()=>window.__fixture.calls.filter(x=>x.cmd==='battery.charge.get').length);
 const writes=()=>page.evaluate(()=>window.__fixture.calls.filter(x=>x.cmd==='battery.charge.set'||x.cmd==='battery.charge.refresh'||x.cmd==='battery.charge.release').length);
 const recoveryWrites=await writes();
 await page.evaluate(()=>window.__fixture.fail=true);await page.clock.runFor(15010);await page.waitForTimeout(40);
 assert.match(await panel.textContent(),/当前读取失败/);const failedReads=await reads();
 await page.evaluate(v=>{window.__fixture.fail=false;window.__fixture.state={...v,currentLimit:80}},state);
 await page.clock.runFor(15010);await page.waitForTimeout(40);
 assert((await reads())>failedReads,'temporary read failure permanently stopped automatic refresh until route/focus switch');
 assert.match(await panel.textContent(),/当前：80%/);assert.equal(await writes(),recoveryWrites);cases.push('temporary read failure heals read-only without tab or focus switch');
 await page.evaluate(()=>window.__fixture.state.currentLimit=100);await page.clock.runFor(15010);await page.waitForTimeout(40);
 assert.match(await panel.textContent(),/当前：100%/);cases.push('visible page automatically rereads external limit changes without remount');
 const pauseReads=await reads();await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.minimized')));await page.clock.runFor(60000);await page.waitForTimeout(40);
 assert.equal(await reads(),pauseReads,'native-hidden page still polls');
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.restored')));await page.waitForTimeout(50);assert.equal(await reads(),pauseReads+1);cases.push('native hidden stops owned timer and restore reads once');
 await page.evaluate(()=>{window.__fixture.fail=true;window.dispatchEvent(new Event('focus'))});await page.waitForTimeout(40);
 const exhaustedStart=await reads();for(const ms of [1600,5100,15100,60000]){await page.clock.runFor(ms);await page.waitForTimeout(30)}
 const exhaustedEnd=await reads();assert.equal(exhaustedEnd-exhaustedStart,3,'transient read retry episode must have exactly three bounded retries');
 await page.clock.runFor(120000);await page.waitForTimeout(30);assert.equal(await reads(),exhaustedEnd,'exhausted retry must remain idle');
 await page.evaluate(v=>{window.__fixture.fail=false;window.__fixture.state=v;window.dispatchEvent(new CustomEvent('ipc:window.focus'))},state);await page.waitForTimeout(50);
 assert.match(await panel.textContent(),/当前：100%/);assert((await reads())>exhaustedEnd);cases.push('bounded retry exhaustion remains idle and native foreground reopens read budget');
 await page.evaluate(()=>{window.__publishPower(7,'suspending');window.dispatchEvent(new CustomEvent('ipc:power.suspending',{detail:{generation:7}}));});const suspendedReads=await reads();await page.clock.runFor(60000);await page.waitForTimeout(30);assert.equal(await reads(),suspendedReads);
 await page.evaluate(()=>{window.__fixture.state.currentLimit=80;window.__publishPower(7,'ready');window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:{generation:7}}))});await page.waitForTimeout(50);assert.match(await panel.textContent(),/当前：80%/);cases.push('logical sleep pauses reads; native resumed refreshes actual displayed value');
 await page.evaluate(()=>{window.__fixture.defer=true;window.dispatchEvent(new Event('focus'))});await page.waitForTimeout(30);
 const stoppedReads=await reads();await page.evaluate(()=>window.__show(false));await page.waitForTimeout(30);
 await page.evaluate(v=>{const f=window.__fixture;f.defer=false;for(const done of f.pending.splice(0))done(v)},state);await page.clock.runFor(60000);await page.waitForTimeout(40);assert.equal(await reads(),stoppedReads);assert.equal(await panel.count(),0);
 await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new CustomEvent('ipc:window.focus'));window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:{generation:7}}));});await page.clock.runFor(60000);await page.waitForTimeout(30);assert.equal(await reads(),stoppedReads);cases.push('deactivation cancels owned timers and rejects late read and wake/focus callbacks');
 await page.evaluate(v=>{window.__fixture.state=v;window.__show(true)},state);await page.waitForTimeout(40);assert.match(await panel.textContent(),/当前：100%/);
 await choose('80%');await page.evaluate(()=>window.__fixture.state.currentLimit=100);await page.clock.runFor(15010);await page.waitForTimeout(30);assert.match(await page.getByRole('button',{name:'充电上限档位',exact:true}).textContent(),/80%/);assert.equal(await writes(),recoveryWrites);cases.push('background read preserves unapplied selection and never acknowledges or replays a write');
 await page.evaluate(v=>window.__reset(v),win5);await page.waitForTimeout(40);const unsupportedReads=await reads();await page.clock.runFor(60000);await page.waitForTimeout(30);
 assert.equal(await panel.count(),1);assert.match(await panel.textContent(),/不支持/);assert.equal(await reads(),unsupportedReads);cases.push('permanent unsupported card remains idle with no repeated hardware read');
 await page.evaluate(()=>{window.__fixture.fail=true;window.__reset(null)});await page.waitForTimeout(30);assert.equal(await panel.count(),1);assert.match(await panel.textContent(),/当前读取失败/);
 await page.evaluate(v=>{window.__fixture.fail=false;window.__fixture.state=v},state);await page.clock.runFor(1600);await page.waitForTimeout(40);assert.match(await panel.textContent(),/当前：100%/);cases.push('failed first read recovers in place while card stays visible');
 for(const event of ['ipc:window.shown','ipc:window.maximized','ipc:window.summoned']) {
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.hidden')));const hiddenReads=await reads();await page.clock.runFor(60000);await page.waitForTimeout(30);assert.equal(await reads(),hiddenReads);
  await page.evaluate(name=>{window.__fixture.state.currentLimit=80;window.dispatchEvent(new CustomEvent(name))},event);await page.waitForTimeout(40);assert.equal(await reads(),hiddenReads+1);assert.match(await panel.textContent(),/当前：80%/);
 }
 cases.push('shown maximized and summoned each refresh once on appearance without background polling');
 await page.evaluate(()=>{window.__publishPower(9,'suspending');window.dispatchEvent(new CustomEvent('ipc:power.suspending',{detail:{generation:9}}));});const staleResumeReads=await reads();
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:{generation:8}})));await page.clock.runFor(60000);await page.waitForTimeout(30);assert.equal(await reads(),staleResumeReads);
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:power.resume-ready',{detail:{generation:9}})));await page.waitForTimeout(40);assert.equal(await reads(),staleResumeReads,'resume-ready hint cannot commit Ready');await page.evaluate(()=>window.__publishPower(9,'ready'));await page.waitForTimeout(40);assert.match(await panel.textContent(),/当前：80%/);cases.push('older power wake cannot resume a newer suspended read session');
 const pendingApply=page.getByRole('button',{name:'应用',exact:true});assert.equal(await pendingApply.isEnabled(),true);
 await page.evaluate(()=>{window.__fixture.defer=true;window.dispatchEvent(new Event('focus'))});
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 await page.evaluate(()=>{const f=window.__fixture;window.__publishPower(9,'ready',true);f.defer=false;for(const done of f.pending.splice(0))done({...f.state,currentLimit:100});});
 const pendingReads=await reads(),pendingWrites=await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd==='battery.charge.set'||c.cmd==='battery.charge.release').length);
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.clock.runFor(100);
 assert.equal(await reads(),pendingReads,'same-generation pending notice must pause reads');
 assert.match(await panel.textContent(),/当前：80%/,'late read from before the pending notice must not publish');
 assert.equal(await pendingApply.isDisabled(),true,'pending notice must disable Apply');
 await page.evaluate(()=>window.__publishPower(9,'ready'));
 await page.waitForFunction(expected=>window.__fixture.calls.filter(c=>c.cmd==='battery.charge.get').length>=expected,pendingReads+1);
 assert.equal(await reads(),pendingReads+1,'same-generation Ready must restart reads once');
 assert.equal(await pendingApply.isEnabled(),true,'Ready must re-enable manual Apply');
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c.cmd==='battery.charge.set'||c.cmd==='battery.charge.release').length),pendingWrites,'Ready must not replay writes');
 cases.push('same-generation pending notice retires stale reads and resumes one read without replaying writes');
 await page.evaluate(()=>{window.__fixture.defer=true;window.dispatchEvent(new Event('focus'));});
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 const coalescedReads=await reads(),coalescedWrites=await writes();
  await page.evaluate(()=>window.__publishPower(9,'ready',false,1));
  await page.waitForFunction(()=>window.__fixture.pending.length===2,undefined,{timeout:2000});
  await page.evaluate(()=>{const f=window.__fixture;f.pending.shift()({...f.state,currentLimit:100});});
 assert.match(await panel.textContent(),/当前：80%/,'coalesced same-generation Ready must discard the old read');
  assert.equal(await reads(),coalescedReads+1,'coalesced Ready must request one fresh read before the old reply arrives');
 await page.evaluate(()=>{const f=window.__fixture;window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:structuredClone(f.power)}));window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{...f.power,suspendSerial:0,publicationRevision:f.power.publicationRevision+1}}));f.defer=false;f.pending.shift()({...f.state,currentLimit:100});});
 await page.waitForFunction(()=>document.querySelector('.charge-status')?.textContent.includes('当前：100%'));
 assert.equal(await reads(),coalescedReads+1,'duplicate or delayed Ready must not start another read');
 assert.equal(await writes(),coalescedWrites,'coalesced Ready must not replay a write');
 cases.push('coalesced same-generation Ready retires the old read and accepts one current read without replaying writes');
 const notificationWrites=await writes(),idleNotificationReads=await reads();
 await page.evaluate(()=>window.__publishPower(9,'ready',false,1,2));
 assert.equal(await reads(),idleNotificationReads,'a notification-only Ready with no outstanding work must not read');
 await page.evaluate(()=>{window.__fixture.defer=true;window.dispatchEvent(new Event('focus'));});
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 const notificationReads=await reads();
 const replacementRequested=await page.evaluate(()=>{const f=window.__fixture;window.__publishPower(9,'ready',false,1,3);const requested=f.pending.length===2;f.pending.shift()({...f.state,currentLimit:50});return requested;});
 assert.match(await panel.textContent(),/当前：100%/,'the earlier notification reply must not publish');
 assert.equal(replacementRequested,true,'a new notification must replace the read without waiting for its old result');
 await page.evaluate(()=>{const f=window.__fixture;window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:structuredClone(f.power)}));window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{...f.power,observedNotificationSequence:2,publicationRevision:f.power.publicationRevision+1}}));f.defer=false;f.pending.shift()({...f.state,currentLimit:80});});
 await page.waitForFunction(()=>document.querySelector('.charge-status')?.textContent.includes('当前：80%'));
 assert.equal(await reads(),notificationReads+1,'duplicate or older notification must not start another read');
 assert.equal(await writes(),notificationWrites,'nothing replays a charge write');
 cases.push('notification-only Ready retires the old read once without polling or replaying writes');
 await page.evaluate(()=>{window.__fixture.deferSet=true;});
 await choose('100%');await pendingApply.click();
 await page.waitForFunction(()=>typeof window.__fixture.pendingSet==='function');
 const applyReads=await reads();
 await page.evaluate(()=>window.__publishPower(9,'ready',false,1,4));
 assert.equal(await writes(),notificationWrites+1,'an unresolved write must stay unique');
 assert.equal(await reads(),applyReads,'the follow-up read must wait for the write to settle');
 await page.evaluate(()=>{const f=window.__fixture;f.defer=true;f.deferSet=false;f.pendingSet({...f.state,currentLimit:100,requestedLimit:100});f.pendingSet=undefined;});
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 assert.match(await panel.textContent(),/当前：80%/,'a prior notification write receipt must not replace the readback');
 await page.evaluate(()=>{const f=window.__fixture;f.defer=false;f.pending.shift()({...f.state,currentLimit:100,requestedLimit:100});});
 await page.waitForFunction(()=>document.querySelector('.charge-status')?.textContent.includes('当前：100%'));
 assert.equal(await reads(),applyReads+1);assert.equal(await writes(),notificationWrites+1);
 assert.equal(await pendingApply.isEnabled(),true,'current readback returns control to the page');
 cases.push('notification-only Ready rechecks a settled write without publishing its old receipt or replaying it');
 const scopedHint=(serial,sequence)=>page.evaluate(([suspendSerial,notificationSequence])=>{
  const {generation}=window.__fixture.power;
  window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:{generation,readbackScope:{suspendSerial,notificationSequence}}}));
 },[serial,sequence]);
 const scopedWrites=await writes();
 await page.evaluate(()=>{window.__fixture.defer=true;window.dispatchEvent(new Event('focus'));});
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 const scopedReads=await reads();
 await scopedHint(2,5);
 const oldChargeReadRetired=await page.evaluate(()=>window.__fixture.calls.findLast(c=>c.cmd==='battery.charge.get')?.options?.signal?.aborted);
 await page.evaluate(()=>{const f=window.__fixture;f.defer=false;f.pending.shift()({...f.state,currentLimit:50});});
 await page.waitForTimeout(45);
 assert.match(await panel.textContent(),/当前：100%/,'the old charging read must not publish while the new power scope awaits confirmation');
 assert.equal(oldChargeReadRetired,true,'the old battery IPC wait must release at the hint');
 assert.equal(await pendingApply.isDisabled(),true,'cached Ready cannot enable Apply while the new scope awaits confirmation');
 await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.clock.runFor(3500);
 assert.equal(await reads(),scopedReads,'focus cannot start a replacement before public confirmation');
 assert.equal(await writes(),scopedWrites);
 // The readback can identify the new scope before it grants hardware admission.
 await page.evaluate(()=>{const f=window.__fixture;f.state={...f.state,currentLimit:80,requestedLimit:80};f.power={...f.power,suspendSerial:2,observedNotificationSequence:5,publicationRevision:f.power.publicationRevision+1,inputReady:false,hardwareWritesAllowed:false};});
 await page.clock.runFor(10000);
 assert.equal(await reads(),scopedReads,'Ready without shared hardware admission cannot start a battery read');
 assert.equal(await pendingApply.isDisabled(),true,'Apply stays disabled until shared admission opens');
 await page.evaluate(()=>{
  const f=window.__fixture;
  f.power={...f.power,publicationRevision:f.power.publicationRevision+1,hardwareWritesAllowed:true};
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:structuredClone(f.power)}));
 });
 await page.waitForFunction(()=>document.querySelector('.charge-status')?.textContent.includes('当前：80%'));
 assert.equal(await reads(),scopedReads+1,'opening shared admission starts one read while input remains unready');
 assert.equal(await pendingApply.isEnabled(),true);
 cases.push('battery reads wait for shared hardware admission and resume independently of input readiness');
 const acdcReads=await reads();
 await page.evaluate(()=>{
  window.__stopPowerSource=window.__startPowerSource();
  const {generation,suspendSerial,observedNotificationSequence}=window.__fixture.power;
  for(const name of ['power.sourceChanged','power.acChanged','power.sourceHeartbeat'])window.dispatchEvent(new CustomEvent('ipc:'+name,{detail:{known:true,ac:true,generation,revision:1,suspendSerial:suspendSerial-1,observedNotificationSequence:observedNotificationSequence-1}}));
 });
 await page.waitForTimeout(40);
 assert.equal(await reads(),acdcReads,'old AC/DC events cannot restart charge reads after a newer Ready');
 await page.evaluate(()=>{
  const {generation,suspendSerial,observedNotificationSequence}=window.__fixture.power;
  window.dispatchEvent(new CustomEvent('ipc:power.sourceChanged',{detail:{known:true,ac:true,generation,revision:2,suspendSerial,observedNotificationSequence}}));
 });
 await page.waitForTimeout(40);
 assert.equal(await reads(),acdcReads+1,'a current AC/DC transition preserves the charge read');
 await page.evaluate(()=>{
  const {generation,suspendSerial,observedNotificationSequence}=window.__fixture.power;
  window.dispatchEvent(new CustomEvent('ipc:power.sourceHeartbeat',{detail:{known:true,ac:false,generation,revision:3,suspendSerial,observedNotificationSequence}}));
 });
 await page.waitForTimeout(40);
 assert.equal(await reads(),acdcReads+2,'a current heartbeat continues the read after a missed unplug notification');
 await page.evaluate(()=>{
  const {generation,suspendSerial,observedNotificationSequence}=window.__fixture.power;
  for(const name of ['power.sourceChanged','power.acChanged','power.sourceHeartbeat'])window.dispatchEvent(new CustomEvent('ipc:'+name,{detail:{known:true,ac:false,generation,revision:3,suspendSerial,observedNotificationSequence}}));
  window.__stopPowerSource();
 });
 await page.waitForTimeout(40);
 assert.equal(await reads(),acdcReads+2,'delayed plug notifications and heartbeat duplicates cannot repeat the read');
 cases.push('new scope fences old charge data and matching readback restarts the local observer once');
 await page.evaluate(()=>window.__fixture.deferSet=true);
 await choose('100%');await pendingApply.click();
 await page.waitForFunction(()=>typeof window.__fixture.pendingSet==='function');
 const heldSetReads=await reads();
 await scopedHint(2,6);
 await page.evaluate(()=>{const f=window.__fixture;f.deferSet=false;f.pendingSet({...f.state,currentLimit:100,requestedLimit:100});f.pendingSet=undefined;});
 await page.waitForTimeout(40);
 assert.match(await panel.textContent(),/当前：80%/,'the old write receipt must not settle UI state for the new scope');
 assert.equal(await reads(),heldSetReads,'no battery read until the shared scope is confirmed');
 assert.equal(await writes(),scopedWrites+1,'the single set keeps its original owner and is never replayed');
 await page.evaluate(()=>window.__publishPower(9,'ready',false,2,6));
 await page.waitForFunction(count=>window.__fixture.calls.filter(c=>c.cmd==='battery.charge.get').length>=count,heldSetReads+1);
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('.battery-charge-card button')).some(button=>button.textContent.trim()==='应用'&&!button.disabled));
 assert.equal(await reads(),heldSetReads+1);assert.equal(await writes(),scopedWrites+1);
 cases.push('new scope fences an already submitted charge write receipt without replaying the write');
 for(const boundary of ['suspend-and-ready','notification-only-ready']){
  await refresh({...percent,ok:false,supported:false,currentLimit:null,verification:'unconfirmed'});
  await choose('80%');
  await page.evaluate(()=>{window.__fixture.defer=true;});
  const preflightWrites=await writes();
  await pendingApply.click();
  await page.waitForFunction(()=>window.__fixture.pending.length===1);
  const preflightReads=await reads();
  await page.evaluate(mode=>{
   const f=window.__fixture;
   const {generation,suspendSerial,observedNotificationSequence}=f.power;
   f.defer=false;
   f.state={...f.state,currentLimit:77};
   if(mode==='suspend-and-ready')window.__publishPower(generation+1,'suspended',false,suspendSerial+1,observedNotificationSequence+1);
  },boundary);
  assert.equal(await reads(),preflightReads,'no charge read before the new public Ready');
  await page.evaluate(mode=>{
   const {generation,suspendSerial,observedNotificationSequence}=window.__fixture.power;
   window.__publishPower(generation,'ready',false,suspendSerial,observedNotificationSequence+(mode==='notification-only-ready'?1:0));
  },boundary);
  assert.equal(await reads(),preflightReads+1,`${boundary}: current charge reading cannot wait for a retired Apply preflight reply`);
  await page.waitForFunction(()=>document.querySelector('.charge-status')?.textContent.includes('当前：77%'));
  assert.equal(await panel.getByRole('button',{name:'正在应用…',exact:true}).isDisabled(),true,'the posted acknowledgement keeps exclusive Apply ownership');
  assert.equal(await writes(),preflightWrites+1,'only the original refresh was posted');
  await page.evaluate(()=>{
   const f=window.__fixture;
   f.defer=true;
   f.pending.shift()({...f.state,currentLimit:50});
  });
  await page.waitForFunction(()=>window.__fixture.pending.length===1);
  assert.match(await panel.textContent(),/当前：77%/,'the old acknowledgement cannot publish stale battery state');
  await page.evaluate(()=>{
   const f=window.__fixture;
   f.defer=false;
   f.pending.shift()({...f.state,currentLimit:100});
  });
  await page.waitForFunction(()=>document.querySelector('.charge-status')?.textContent.includes('当前：100%'));
  assert.equal(await reads(),preflightReads+2,'settlement requests one authoritative read');
  assert.equal(await writes(),preflightWrites+1,'the retired Apply cannot send set or release');
  assert.equal(await pendingApply.isEnabled(),true,'current readback returns Apply control');
  cases.push(`${boundary} resumes battery observation during a retired Apply preflight without replaying it`);
 }
 await page.evaluate(()=>{window.__fixture.defer=true;window.dispatchEvent(new Event('focus'));});
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 const reentryReads=await reads(), reentryWrites=await writes();
 const reentered=await page.evaluate(()=>{
  const f=window.__fixture;
  const oldRead=f.calls.findLast(c=>c.cmd==='battery.charge.get');
  f.defer=false;
  f.state={...f.state,currentLimit:80,requestedLimit:80};
  f.reenterReady=true;
  window.__publishPower(f.power.generation,'resuming');
  return {revision:f.retiredAdmissionRevision,aborted:oldRead.options?.signal?.aborted};
 });
 assert.ok(reentered.revision>0,'the production source must observe loss of admission');
 assert.equal(reentered.aborted,true,'same-scope Ready must retire the old battery read before it replies');
 await page.waitForFunction(()=>document.querySelector('.charge-status')?.textContent.includes('当前：80%'));
 await page.evaluate(()=>{
  const f=window.__fixture;
  f.pending.shift()({...f.state,currentLimit:50});
  f.power={...f.power,publicationRevision:f.power.publicationRevision+1};
  window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:structuredClone(f.power)}));
 });
 await page.waitForTimeout(40);
 assert.match(await panel.textContent(),/当前：80%/,'a late read cannot overwrite the replacement');
 assert.equal(await reads(),reentryReads+1,'readmission replaces the read once; publication revision alone does not refresh');
 assert.equal(await writes(),reentryWrites,'readmission never submits a charge action');
 cases.push('same-scope reentrant Ready retires the missed pause read and refreshes once without replaying writes');
 await page.evaluate(()=>{window.__fixture.fail=true;window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(40);
 const repairStart=await reads(), repairWrites=await writes();
 for(const ms of [1600,5100,15100]){await page.clock.runFor(ms);await page.waitForTimeout(30);}
 assert.equal(await reads(),repairStart+3,'the existing retry budget is exhausted before the newer Ready');
 const advanceReady=()=>page.evaluate(()=>{const p=window.__fixture.power;window.__publishPower(p.generation,'ready',false,p.suspendSerial,p.observedNotificationSequence+1);});
 await advanceReady();await page.waitForTimeout(40);
 assert.equal(await reads(),repairStart+4,'a newer same-scope Ready should repair one exhausted charging read');
 await advanceReady();await page.clock.runFor(60000);await page.waitForTimeout(40);
 assert.equal(await reads(),repairStart+4,'a failed repair cannot renew the retry budget');
 assert.equal(await writes(),repairWrites,'Ready repair is read-only');
 await page.evaluate(()=>{window.__fixture.fail=false;});
 cases.push('new same-scope Ready repairs one exhausted charging read without renewing the retry budget');
 await page.evaluate(()=>{window.__fixture.fail=true;window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(40);
 const confirmedStart=await reads(), confirmedWrites=await writes();
 for(const ms of [1600,5100,15100]){await page.clock.runFor(ms);await page.waitForTimeout(30);}
 assert.equal(await reads(),confirmedStart+3);
 await page.evaluate(()=>{
  const f=window.__fixture;
  f.fail=false;f.state.currentLimit=100;
  window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:f.power}));
 });
 await page.waitForTimeout(50);
 assert.equal(await reads(),confirmedStart+4,'an authoritative same-scope recheck should repair an exhausted charging read');
 assert.match(await panel.textContent(),/当前：100%/);
 assert.equal(await writes(),confirmedWrites);
 cases.push('same-scope authoritative Ready recheck restores exhausted charging status without a sequence change or device write');
 const heldWrites=await writes();
 await page.evaluate(()=>{
  const f=window.__fixture,p=f.power;f.fail=true;
  window.__publishPower(p.generation+1,'suspended',false,p.suspendSerial+1,p.observedNotificationSequence+1);
  window.__publishPower(p.generation+1,'ready',false,p.suspendSerial+1,p.observedNotificationSequence+1);
 });
 await page.waitForTimeout(40);
 const heldStart=await reads();
 for(const ms of [1600,5100]){await page.clock.runFor(ms);await page.waitForTimeout(30);}
 await page.evaluate(()=>{const f=window.__fixture;f.fail=false;f.defer=true;});
 await page.clock.runFor(15100);
 await page.waitForFunction(()=>window.__fixture.pending.length===1);
 assert.equal(await reads(),heldStart+3);
 const powerReads=()=>page.evaluate(()=>window.__fixture.calls.filter(x=>x.cmd==='power.lifecycle').length);
 const beforeHint=await powerReads();
 await page.evaluate(()=>{const f=window.__fixture;window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:f.power}));});
 await page.waitForTimeout(50);
 assert.equal(await powerReads(),beforeHint+1,'the public source must confirm while the last retry is in flight');
 assert.equal(await reads(),heldStart+3,'confirmation must not start a concurrent charging read');
 await page.evaluate(()=>{
  const f=window.__fixture;f.defer=false;f.state.currentLimit=80;
  f.pending.shift()({...f.state,ok:false,supported:false,currentLimit:null});
 });
 await page.waitForTimeout(40);
 assert.equal(await reads(),heldStart+4,'a failed final retry must consume the retained confirmation once');
 assert.match(await panel.textContent(),/当前：80%/);
 assert.equal(await writes(),heldWrites);
 cases.push('Ready confirmation while the last charging retry is in flight is retained for failure without overlapping reads');
 await page.evaluate(()=>{window.__fixture.defer=true;window.dispatchEvent(new Event('focus'))});await page.waitForTimeout(30);const destroyedReads=await reads();await page.evaluate(()=>window.__destroy());
 await page.evaluate(v=>{const f=window.__fixture;f.defer=false;for(const done of f.pending.splice(0))done(v);for(const name of ['focus','ipc:window.focus','ipc:window.restored','ipc:power.resumed'])window.dispatchEvent(new CustomEvent(name,{detail:{generation:10}}));},state);
 await page.clock.runFor(120000);await page.waitForTimeout(40);assert.equal(await reads(),destroyedReads);assert.equal(await panel.count(),0);const powerAfterUnmount=await page.evaluate(()=>window.__powerDiagnostics());assert.equal(powerAfterUnmount.subscriberCount,0);assert.equal(powerAfterUnmount.active,false);assert.equal(powerAfterUnmount.read.retryTimerActive,false);cases.push('unmount removes owned event listeners and timer; late read and wake cannot recreate the card or refresh');
 const liveController=liveBridge?await runLiveBatteryCases({browser:session.browser,url:'http://127.0.0.1:'+server.address().port+'/',bridge:liveBridge}):null;
 assert.deepEqual(errors,[]);receipt={liveController,ok:true,status:'PASS',cases,errors,hardwareWrites:false,sourceHashes,browserPort:server.address().port,executedOperations,inputConsumerStateFeedback:transfer,transportScope:'memory IPC only; native pipe and physical provider IO not executed'};
}catch(error){receipt={ok:false,status:'FAIL',cases,errors,failure:'BATTERY_BROWSER_ASSERTION_FAILED',sourceHashes,browserPort:server.address()?.port};process.exitCode=2;console.error(error);}
finally{
 try{await session?.close();}finally{await new Promise(resolve=>server.close(resolve));}
 if(liveBridge){const liveResult=await liveBridge.close();receipt??={ok:false,status:'FAIL',cases,errors};receipt.liveControllerProcess=liveResult;if(liveResult.status!=='PASS'){receipt.ok=false;receipt.status='FAIL';process.exitCode=2;}}
 receipt??={ok:false,status:'FAIL',cases,errors,failure:'BROWSER_RECEIPT_MISSING'};
 receipt.ownServerClosed=!server.listening;
 receipt.sourceChanges=Object.entries(sourceHashes).filter(([file,before])=>hash(file)!==before).map(([file])=>file);
 if(!receipt.ownServerClosed||receipt.sourceChanges.length){receipt.ok=false;receipt.status='FAIL';process.exitCode=2;}
 if (!receiptOnly) writeBootFixtureFile(out,'result.json',JSON.stringify(receipt,null,2));
}
console.log(JSON.stringify(receiptOnly ? receipt : {ok:receipt.ok,groups:cases.length,cases,out:explicit?out:null},null,2));
assert(receipt.ok,'Battery browser failure after '+cases.length+' checks');
});
