import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import { createRequire } from 'node:module';import { createServer } from 'node:http';import { createHash } from 'node:crypto';const root=process.cwd(), req=createRequire(path.join(root,'package.json'));const {build}=req('esbuild'), {parse,compileScript,compileStyle}=req('vue/compiler-sfc');const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';const {chromium}=createRequire(path.join(runtime,'_startup-ui-selftest.cjs'))('playwright');const out=process.env.YMCC_FAN_UI_BROWSER_OUT || 'G:/YeManCC-Work/Mainline/Build/Validation/fan-view-single-switch-20261006';fs.mkdirSync(out,{recursive:true});const curves=`{soft:[{tempC:0,dutyPercent:0},{tempC:40,dutyPercent:0},{tempC:70,dutyPercent:20},{tempC:100,dutyPercent:80}],balanced:[{tempC:0,dutyPercent:0},{tempC:40,dutyPercent:20},{tempC:70,dutyPercent:45},{tempC:100,dutyPercent:90}],aggressive:[{tempC:0,dutyPercent:0},{tempC:40,dutyPercent:30},{tempC:70,dutyPercent:75},{tempC:100,dutyPercent:100}]}`;const mocks={  '@/bridge/topmon':`export const topMonitorData={value:{tempC:55}};`,  '@/bridge/fanFeature':`export const FAN_FORCE_PREVIEW=false;const curves=${curves};export function getFanFeatureSettings(){return {configured:true,preset:'balanced',presetCurves:curves,nodes:structuredClone(curves.balanced),motionEnabled:false};}export function getFanPresetCurve(n){return structuredClone(curves[n]||curves.balanced);}export async function recordFanHandshake(){}export async function saveFanPresetSelection(name){const nodes=getFanPresetCurve(name);await saveFanCurve(nodes,name);return nodes;}export async function saveFanCurve(){}export function setFanDiagnosticLoggingEnabled(){}export function setFanControlActive(v){window.__fixture.lastControlActive=v;}export function setFanNavigationDuty(v){window.__fixture.lastNavDuty=v;}export async function setFanMotionEnabled(){}`,  '@/bridge/fanHost':`export const fanHostLifecycle={  state:'stopped',phase:'idle',controlReady:false,coordinatorSnapshot:{powerGeneration:1},get recoveryActive(){return window.__fixture.recoveryActive===true;},get hasControlIntent(){return window.__fixture.hasControlIntent===true;},currentLease:null,startStage:'',controlCancellationRevision:0,  needsManualRecoveryForControl(){return window.__fixture.needsManualRecovery===true;},  async needsManualRecoveryForControlAsync(){return window.__fixture.needsManualRecovery===true;},  async requestRecoveryAfterObservedHostState(reason){window.__fixture.calls.push('requestRecovery:'+reason);if(window.__fixture.autoRecoveryExpected){window.__fixture.recoveryActive=true;return true;}return false;},  async start(){return window.__fixture.on.start();},  async apply(nodes){return window.__fixture.on.apply(nodes);},  async applyPreset(name,nodes){return window.__fixture.on.applyPreset(name,nodes);},  async disable(){this.controlCancellationRevision++;return window.__fixture.on.disable();},  async getState(){return window.__fixture.on.getState();},  stagePendingControlCurve(){window.__fixture.hasControlIntent=true;},  stageRecoveryCurve(nodes){return window.__fixture.on.stageRecoveryCurve(nodes);},};window.__fanHost=fanHostLifecycle;export function resolveFanEntryAction(){return 'idle';}`,  '@/bridge/fanCurve':`export function normalizeFanNodes(source){return source.map((n)=>({...n}));}`,  '@/bridge/fanDiagnostics':`export function fanDiagnosticLog(){}`,  '@/bridge/settingsRepository':`export async function readSettingsSection(){return {};}export async function saveSettingsSection(){}`,  '@/bridge/ipc':`export function emitNativeEvent(){}`,};const entry=`import {createApp} from 'vue';import Page from './src/views/FanView.vue';const fx=window.__fixture={calls:[],appliedNodes:[],staged:null,lastControlActive:null,lastNavDuty:null,holdApply:true,liveWrites:false,releaseApply:null,needsManualRecovery:false,hasControlIntent:false,recoveryActive:false,autoRecoveryExpected:false,throwGetState:false,  on:{    async start(){fx.calls.push('start');const h=window.__fanHost;h.state='ready';h.phase='idle';h.controlReady=true;return {allowed:true,writeReady:true};},    async apply(nodes){fx.calls.push('apply');fx.hasControlIntent=true;fx.appliedNodes.push(nodes.map((n)=>({...n})));if(fx.holdApply)await new Promise((r)=>{fx.releaseApply=r;});fx.liveWrites=true;window.__fanHost.state='ready';},    async applyPreset(){fx.calls.push('applyPreset');},    async disable(){fx.calls.push('disable');fx.liveWrites=false;fx.hasControlIntent=false;fx.recoveryActive=false;if(fx.holdDisable)await new Promise((resolve,reject)=>{fx.releaseDisable=resolve;fx.rejectDisable=reject;});},    async getState(){fx.calls.push('getState');if(fx.throwGetState)throw new Error('HOST_STATE_TIMEOUT');return {state:window.__fanHost.state==='fault-locked'?'FaultLocked':fx.liveWrites?'Ready':'Stopped',hardwareWritesEnabled:fx.liveWrites,unknownState:false,hcCloseCleanupPending:false,oemRestoreConfirmed:!fx.liveWrites};},    stageRecoveryCurve(nodes){fx.calls.push('stageRecoveryCurve');fx.staged=nodes.map((n)=>({...n}));},  },};createApp(Page).mount('#app');`;const styles=[];const result=await build({stdin:{resolveDir:root,loader:'ts',contents:entry},bundle:true,write:false,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fan-view-handler-fixture',setup(b){  b.onResolve({filter:/.*/},args=>{if(args.path in mocks)return {path:args.path,namespace:'fixture'};});  b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));  b.onLoad({filter:/\.vue$/},args=>{const {descriptor,errors}=parse(fs.readFileSync(args.path,'utf8'),{filename:args.path});assert.equal(errors.length,0);const id='data-v-'+createHash('sha256').update(args.path).digest('hex').slice(0,8),compiled=compileScript(descriptor,{id,inlineTemplate:true});    for(const style of descriptor.styles){const css=compileStyle({source:style.content,filename:args.path,id,scoped:style.scoped});assert.equal(css.errors.length,0);styles.push(css.code);}    return {contents:compiled.content.replace('export default','const _component =')+`\n_component.__scopeId=${JSON.stringify(id)};export default _component;`,loader:'ts',resolveDir:path.dirname(args.path)};  });}}]});const js=result.outputFiles[0].text,css=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\n'+styles.join('\n');const html=`<!doctype html><meta charset="utf-8"><title>Fan control handler isolated validation</title><style>${css}\nbody{background:var(--bg-solid);margin:0;padding:16px;}#app{max-width:760px;margin:0 auto;}</style><main id="app" class="app-content"></main><script src="/fixture.js"></script>`;const server=createServer((q,r)=>{r.setHeader('Content-Type',q.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');r.end(q.url==='/fixture.js'?js:html);});await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;const cases=[],screenshots=[],errors=[];
const url=()=>'http://127.0.0.1:'+server.address().port;
try {
 browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 const page=await browser.newPage({viewport:{width:1280,height:800}});page.on('pageerror',e=>errors.push(e.message));
 const button=()=>page.locator('.fan-toggle');
 const enabled=()=>page.waitForFunction(()=>!document.querySelector('.fan-toggle').disabled,null,{timeout:6500});
 const text=async()=>((await button().textContent())||'').trim();
 const active=()=>button().evaluate(n=>n.classList.contains('fan-toggle-active'));
 const top=async()=> (await page.locator('.chart-card').boundingBox()).y;
 await page.goto(url());await button().waitFor();await enabled();const initialTop=await top();
 assert.equal(await text(),'点击启用');assert.equal(await active(),false);assert.deepEqual(await page.evaluate(()=>window.__fixture.calls),[]);
 assert.equal(await page.locator('.fan-close').count(),0);assert.equal(await page.locator('.fan-status-banner span').count(),0);
 assert.equal(await button().getAttribute('data-gp-col'),'0');assert.equal(await button().getAttribute('aria-pressed'),'false');
 cases.push('Single idle switch: requested label, controller coordinate, no second control or helper line; mount sends no Host request');
 await button().click();
 await page.evaluate(()=>{const b=document.querySelector('.fan-toggle');for(let i=0;i<8;i++)b.dispatchEvent(new MouseEvent('click',{bubbles:true}));});
 await page.waitForTimeout(300);
 assert.equal(await button().isDisabled(),true);assert.equal(await text(),'正在开启…');
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='disable').length),0);
 cases.push('First enable is committed; eight repeat clicks during the four-second lock issue no disable');
 await page.waitForTimeout(4200);assert.equal(await button().isDisabled(),false,'fixed guard ends while initial ON remains pending');assert.equal(await text(),'正在开启…');assert.equal(await active(),false);assert.equal(await button().getAttribute('aria-pressed'),'false');assert.equal(await page.evaluate(()=>window.__fixture.lastControlActive),false);
 assert.match((await page.locator('.fan-status-banner').textContent()).trim(),/应用风扇曲线|握手成功/);
 assert.equal(await top(),initialTop,'pending recovery must not move the curve card');
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='apply').length),1);
 const pendingShot=path.join(out,'fan-single-switch-recovering.png');await page.screenshot({path:pendingShot,fullPage:true});screenshots.push(pendingShot);
 cases.push('Pending initial ON stays visibly opening and becomes clickable after the fixed guard; no false control or layout jump');
 await page.evaluate(async()=>{window.__fixture.recoveryActive=true;document.querySelector('.fan-toggle').dispatchEvent(new MouseEvent('click',{bubbles:true}));});assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='disable').length),0);
 await page.evaluate(async()=>{await window.__fanHost.disable();window.dispatchEvent(new CustomEvent('fan:guard-state',{detail:{active:false,state:'ready'}}));});await enabled();
 assert.equal(await text(),'点击启用');assert.equal(await active(),false);assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='disable').length),1);
 assert.equal(await top(),initialTop);cases.push('Duplicate initial click cannot cancel; an external explicit OFF still retires the intent without a second control button');
 await page.evaluate(()=>window.__fixture.releaseApply&&window.__fixture.releaseApply());await page.waitForTimeout(250);
 assert.equal(await text(),'点击启用');assert.equal(await active(),false);assert.equal(await page.evaluate(()=>window.__fixture.appliedNodes.length),1);
 cases.push('Late apply reply cannot turn the canceled switch back on');
 await page.evaluate(()=>{window.__fixture.holdApply=false;window.__fixture.throwGetState=false;});await button().click();await enabled();
 assert.equal(await text(),'点击关闭');assert.equal(await active(),true);assert.equal(await page.evaluate(()=>window.__fixture.appliedNodes.length),2);
 const activeShot=path.join(out,'fan-single-switch-active.png');await page.screenshot({path:activeShot,fullPage:true});screenshots.push(activeShot);
 cases.push('Switch can re-enable after cancellation and sends a new curve apply');
 await page.evaluate(()=>{window.__fixture.throwGetState=true;window.__fixture.autoRecoveryExpected=true;});
 await page.waitForFunction(()=>window.__fixture.calls.includes('requestRecovery:telemetry-host-state-unavailable'),null,{timeout:6500});
 assert.equal(await text(),'正在恢复…');assert.equal(await active(),false);assert.equal(await button().getAttribute('aria-busy'),'true');assert.equal(await page.evaluate(()=>window.__fixture.lastControlActive),false);await enabled();
 const applyBeforeRetry=await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='apply').length);
 await button().click();await enabled();assert.equal(await text(),'正在恢复…');assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='disable').length),1);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='apply').length),applyBeforeRetry+1,'recovering switch retries ON after a failed observation; it must not cancel recovery');
 cases.push('Host state timeout shows a visible recovering switch; optional retry attempts ON and never disables retained recovery');
 await page.reload();await button().waitFor();await enabled();await button().click();assert.equal(await button().isDisabled(),true);
 await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:power.suspending',{detail:{generation:1}})));
 await page.waitForFunction(()=>document.querySelector('.fan-toggle').textContent.trim()==='点击启用');
 assert((await page.locator('.fan-status-banner').textContent()).includes('睡眠中'));await page.evaluate(()=>window.__fixture.releaseApply&&window.__fixture.releaseApply());await page.waitForTimeout(250);
 assert.equal(await text(),'点击启用');assert.equal(await active(),false);
 cases.push('New sleep invalidates the in-flight page commit; its late reply cannot resurrect the switch');
 // Reported FAN955 state: retained intent + terminal fault is NOT an active recovery.
 await page.reload();await button().waitFor();await enabled();
 await page.evaluate(()=>{const fx=window.__fixture;fx.holdApply=false;fx.hasControlIntent=true;fx.recoveryActive=false;fx.needsManualRecovery=true;window.__fanHost.state='fault-locked';window.dispatchEvent(new CustomEvent('fan:guard-state',{detail:{active:false,state:'fault-locked'}}));});
 assert.equal(await text(),'点击启用');assert.equal(await active(),false);assert.equal(await button().isDisabled(),false);
 await button().click();await enabled();
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='disable').length),0);
 assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='apply').length),1);
 assert.equal(await text(),'点击关闭');assert.equal(await active(),true);
 cases.push('FAN955 FaultLocked with saved intent: one click restarts; no disable; only live Host confirmation promotes button');
 // A successful apply callback without live Host writes is insufficient.
 await page.reload();await button().waitFor();await enabled();
 await page.evaluate(()=>{const fx=window.__fixture;fx.holdApply=false;fx.on.apply=async()=>{fx.calls.push('apply');fx.hasControlIntent=true;fx.liveWrites=false;window.__fanHost.state='fault-locked';};});
 await button().click();await enabled();
 assert.equal(await text(),'点击启用');assert.equal(await active(),false);assert.equal(await button().isDisabled(),false);assert.equal(await page.evaluate(()=>window.__fixture.lastControlActive),false);
 cases.push('FAN955 resolved apply plus FaultLocked state cannot display enabled or lock out manual retry');
 // FAN-941: the real DOM close handler must release its busy latch even
 // when the serialized/native boundary is still pending. A late success or
 // failure must not erase a newer explicit enable intent.
 for(const terminal of ['success','failure']){
  await page.reload();await button().waitFor();await enabled();
  await page.evaluate(()=>{window.__fixture.holdApply=false;});await button().click();await enabled();
  await page.evaluate(()=>{window.__fixture.holdDisable=true;});
  const before=Date.now();await button().click();await enabled();
  assert(Date.now()-before<5500,'FAN-947 close UI exceeded the bounded four-second switch lock plus scheduling tolerance');
  assert.equal(await text(),'点击启用');assert.equal(await active(),false);
  assert((await page.locator('.fan-status-banner').textContent()).includes('交还仍在进行'));
  assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c==='disable').length),1);
  await button().click();await enabled();assert.equal(await text(),'点击关闭');
  await page.evaluate(terminal=>{const fx=window.__fixture;if(terminal==='success')fx.releaseDisable();else fx.rejectDisable(new Error('FAN941_LATE_CLOSE_FAILURE'));},terminal);
  await page.waitForTimeout(250);
  assert.equal(await text(),'点击关闭');assert.equal(await active(),true);
  assert.equal(await page.evaluate(()=>window.__fixture.appliedNodes.length),2);
  cases.push('FAN-941 pending disable: switch clickable within budget; one disable; late '+terminal+' cannot clear a newer enable');
 }
 assert.deepEqual(errors,[]);const shot=path.join(out,'fan-single-switch-final.png');await page.screenshot({path:shot,fullPage:true});screenshots.push(shot);
 const report={suite:'Fan single switch browser UI',passed:cases.length,cases,screenshots,pageErrors:errors,scope:'real FanView.vue and DOM handler; bridge boundary mocked; no Host or hardware'};
 fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
} finally {if(browser)await browser.close();await new Promise(r=>server.close(r));}
