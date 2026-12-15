import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {createServer} from 'node:http';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
const root=process.cwd(),require=createRequire(path.join(root,'package.json'));
const {parse,compileScript,compileStyle}=require('vue/compiler-sfc');
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR || 'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=createRequire(path.join(runtime,'_steam-mapping.cjs'))('playwright');
const out=path.resolve(process.argv[2]||'G:/YeManCC-Work/Build/Validation/SteamQuickAccessMapping-20261017/browser');fs.mkdirSync(out,{recursive:true});
const mocks={
 '@/bridge/settingsRepository':String.raw`export async function readSettingsSection(section){if(section!=='input')throw Error('unexpected section');const f=window.fixture;f.reads++;if(f.hold)await new Promise(r=>f.release=()=>{f.release=null;r()});if(f.fail)throw Error('fixture read unavailable');return {buttonMapping:{rules:{shortcutRules:structuredClone(f.rules)}}}}export function getSettingsRecoveryState(){const fallback=window.fixture.fallback;return fallback?{status:'runtime-fallback',source:fallback,persisted:fallback==='cache'}:{status:'ready',source:'main',persisted:true}}export function onInputSettingsChanged(fn){window.fixture.change=fn;return()=>{window.fixture.change=null}}`,
 '@/bridge/ipc':String.raw`export const isNativeRuntime=true,getLastGamepadState=()=>null;export async function invoke(name){if(name!=='power.lifecycle')throw Error(name);return {phase:'ready',known:true,generation:3,suspendSerial:2,observedNotificationSequence:10,publicationRevision:1,inputReady:true,hardwareWritesAllowed:true};}export function emitNativeEvent(name,value){if(name==='keyFeedback.sound')window.fixture.sounds.push(value);}export function on(event,listener){const fn=e=>listener(e.detail),tracked=event==='input.frontendButton';if(tracked)window.fixture.listeners++;window.addEventListener('ipc:'+event,fn);return()=>{if(tracked)window.fixture.listeners--;window.removeEventListener('ipc:'+event,fn)}}`,
 '@/router':`export const ROUTES=[];`,
 '@/bridge/yeman':`export const summonGet=async()=>({mouseBackend:'ymcc'});`,
 '@/robust/frontendDiagnostics':`export function reportFrontendTrace(){};export function observeGamepadOverlaySessionEntry(){}`,
 '@/views/ControllerShortcutEditorView.vue':String.raw`import {h} from 'vue';export default {emits:['close'],setup(_props,{emit}){return()=>h('div',{role:'dialog','aria-label':'快捷规则编辑器'},[h('button',{onClick:()=>emit('close')},'关闭编辑器')])}}`,
};
const styles=[];
const entry=String.raw`
 import {createApp,ref,h,KeepAlive,nextTick} from 'vue';import Mapping from './src/components/SteamQuickAccessMapping.vue';
 import {startGamepad} from '@/gamepad/engine';import {gamepadSerialPending} from '@/gamepad/serial';
 import {bindKeyFeedbackDocument} from '@/bridge/keyFeedback';import {getSharedPowerLifecycle,sharedPowerWriteScope} from '@/bridge/powerLifecycleState';
 const f=window.fixture,session='steam-qam-fixture';let uiSeq=0;
 bindKeyFeedbackDocument(session,{sound:!window.fixtureMuted,volume:100,vibration:false,intensity:1});
 f.scope=()=>sharedPowerWriteScope(getSharedPowerLifecycle());
 f.publicationRevision=()=>getSharedPowerLifecycle()?.publicationRevision;
 f.pad=async(action,keyFeedbackPower)=>{
   f.sounds.length=0;
   window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq:++uiSeq,repeat:false,provenance:{session,keyFeedbackPower}}}));
   while(gamepadSerialPending())await new Promise(requestAnimationFrame);
   await nextTick();return f.sounds.slice();
 };
 startGamepad({router:{currentRoute:{value:{path:'/steam'}},push:async()=>{}}});
 createApp({setup(){const shown=ref(true),enabled=ref(true);f.show=v=>shown.value=v;f.enable=v=>enabled.value=v;return()=>h(KeepAlive,null,{default:()=>shown.value?h(Mapping,{enabled:enabled.value}):null})}}).mount('#app');`;
const bundle=await build({stdin:{contents:entry,loader:'ts',resolveDir:root},bundle:true,write:false,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'mapping-fixture',setup(b){
 b.onResolve({filter:/.*/},a=>{
   const key=a.path.startsWith('.')&&path.isAbsolute(a.importer)?'@/'+path.relative(path.join(root,'src'),path.resolve(path.dirname(a.importer),a.path)).replaceAll('\\','/'):a.path;
   if(a.path in mocks)return {path:a.path,namespace:'fixture'};
   if(key in mocks)return {path:key,namespace:'fixture'};
 });
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'ts',resolveDir:root}));
 b.onLoad({filter:/\.vue$/},a=>{const source=fs.readFileSync(a.path,'utf8'),{descriptor}=parse(source,{filename:a.path}),id='data-v-steam-qam';const c=compileScript(descriptor,{id,inlineTemplate:true});for(const style of descriptor.styles)styles.push(compileStyle({source:style.content,filename:a.path,id,scoped:style.scoped}).code);return {contents:c.content.replace('export default','const c=')+';c.__scopeId="'+id+'";export default c',loader:'ts',resolveDir:path.dirname(a.path)}});
 }}]});
fs.writeFileSync(path.join(out,'fixture.js'),bundle.outputFiles[0].text);
const tokens=fs.readFileSync('src/styles/tokens.css','utf8');
const html='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+tokens+'\n'+styles.join('\n')+'\nbody{margin:0;padding:14px;background:#141b26;color:#f2f4fa;font-family:Segoe UI,sans-serif}</style></head><body><main class="app-root"><div id="app" data-gp-scope="steam-page" data-gp-spatial="nearest"></div></main><script>window.fixture={rules:[],reads:0,listeners:0,fail:false,hold:false,sounds:[]}</script><script src="/fixture.js"></script></body></html>';
const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/fixture.js'?'text/javascript':'text/html;charset=utf-8');res.end(req.url==='/fixture.js'?bundle.outputFiles[0].text:html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;const cases=[],errors=[];const check=async(name,fn)=>{await fn();cases.push(name);console.log('PASS '+name)};
try{
 browser=await chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});const page=await browser.newPage({viewport:{width:580,height:800}});page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE_ERROR '+e.stack)});await page.goto('http://127.0.0.1:'+server.address().port);
 const feedback=page.locator('.mapping-value'),reads=()=>page.evaluate(()=>window.fixture.reads);
 const update=async(rules)=>{await page.evaluate(r=>{window.fixture.rules=r;window.dispatchEvent(new Event('ipc:controller-shortcuts.updated'))},rules)};
 const quick=(id,extra={})=>({id,actionId:'input.frontendButton',enabled:true,inputs:[{source:'controller',code:'lb'},{source:'controller',code:'start'}],trigger:'press',params:{button:'steamQuickAccess'},...extra});
 await check('empty settings report unmapped and create no shortcut on mount',async()=>{await feedback.waitFor();await page.waitForFunction(()=>document.querySelector('.mapping-value').textContent.includes('尚未映射'));assert.equal(await reads(),1);assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.evaluate(()=>window.fixture.rules.length),0)});
 await check('saved combo and trigger appear from the shared rules without including the Steam main key',async()=>{await update([quick('qam'),quick('main',{params:{button:'steam'}})]);await page.waitForFunction(()=>document.querySelector('.mapping-value').textContent.includes('LB'));assert.match(await feedback.textContent(),/LB/);assert.equal((await feedback.textContent()).split('；').length,1)});
 await check('disabled mappings remain distinct from an unmapped key',async()=>{await update([quick('off',{enabled:false})]);await page.waitForFunction(()=>document.querySelector('.mapping-value').textContent.includes('已停用'));assert.match(await feedback.textContent(),/1 条/)});
 await check('multiple enabled keyboard/controller mappings retain their timing',async()=>{await update([quick('hold',{trigger:'hold',holdMs:750}),quick('keyboard',{inputs:[{source:'keyboard',code:'F9'}],trigger:'double'}),quick('off',{enabled:false})]);await page.waitForFunction(()=>document.querySelector('.mapping-value').textContent.includes('750ms'));const text=await feedback.textContent();assert.match(text,/F9/);assert.match(text,/双击/);assert.equal(text.split('；').length,2)});
 await check('input settings notification refreshes the same display',async()=>{await page.evaluate(()=>{window.fixture.rules=[];window.fixture.change()});await page.waitForFunction(()=>document.querySelector('.mapping-value').textContent.includes('尚未映射'))});
 await check('same-page wake discards the retired mapping read and coalesces a fresh read',async()=>{
   const before=await reads(), editor=page.getByRole('button',{name:'设置映射',exact:true});
   const power=(phase,generation,publicationRevision)=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail})),{
     phase,generation,publicationRevision,known:true,suspendSerial:3,observedNotificationSequence:11,
     inputReady:phase==='ready',hardwareWritesAllowed:phase==='ready',notificationPending:false,
   });
   await page.evaluate(()=>{window.fixture.hold=true;window.fixture.change()});
   assert.equal(await reads(),before+1);
   await power('suspending',4,2);
   assert.equal(await editor.isDisabled(),true);
   await power('ready',4,3);
   assert.equal(await reads(),before+1);
   await page.evaluate(rules=>{window.fixture.rules=rules;window.fixture.release()},[quick('wake')]);
   await page.waitForFunction(expected=>window.fixture.reads===expected && typeof window.fixture.release==='function',before+2);
   assert.match(await feedback.textContent(),/正在读取/);
   await page.evaluate(()=>{window.fixture.hold=false;window.fixture.release()});
   await page.waitForFunction(()=>document.querySelector('.mapping-value').textContent.includes('LB'));
   assert.equal(await reads(),before+2);
   await page.evaluate(()=>{for(const detail of [{button:5,ok:true},{button:5,ok:true,powerScope:[3,2,10],powerPublicationRevision:3},{button:5,ok:true,powerScope:[4,3,11],powerPublicationRevision:2}])window.dispatchEvent(new CustomEvent('ipc:input.frontendButton',{detail}));});
   assert.equal(await page.locator('.mapping-receipt').count(),0);
   await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:input.frontendButton',{detail:{button:5,ok:true,powerScope:[4,3,11],powerPublicationRevision:3}})));
   assert.equal(await page.locator('.mapping-receipt').textContent(),'已发送 Steam 三点键指令');
   await page.reload();
   await page.waitForFunction(()=>document.querySelector('.mapping-value')?.textContent.includes('尚未映射'));
 });
 await check('one thousand queued change events cannot become one thousand reads',async()=>{const before=await reads();await page.evaluate(()=>{window.fixture.hold=true;for(let i=0;i<1000;i++)window.dispatchEvent(new Event('ipc:controller-shortcuts.updated'))});assert.equal(await reads(),before+1);await page.evaluate(()=>{window.fixture.hold=false;window.fixture.release()});await page.waitForTimeout(100);assert((await reads())<=before+2)});
 await check('idle does not poll rules or Steam',async()=>{const before=await reads();await page.waitForTimeout(400);assert.equal(await reads(),before)});
 await check('read failures are visible and retry requires a new user/event request',async()=>{await page.evaluate(()=>{window.fixture.fail=true;window.dispatchEvent(new Event('global:refresh'))});await page.getByRole('button',{name:'重试',exact:true}).waitFor();const before=await reads();await page.waitForTimeout(150);assert.equal(await reads(),before);await page.evaluate(()=>window.fixture.fail=false);await page.getByRole('button',{name:'重试',exact:true}).click();await page.waitForFunction(()=>document.querySelector('.mapping-value').textContent.includes('尚未映射'));assert.equal(await reads(),before+1)});
 const emitReceipt=receipt=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('ipc:input.frontendButton',{detail:{powerScope:window.fixture.scope(),powerPublicationRevision:window.fixture.publicationRevision(),...detail}})),receipt);
 await check('only a matching three-dot receipt is displayed, and sent does not imply an open menu',async()=>{await emitReceipt({button:1,ok:true});assert.equal(await page.locator('.mapping-receipt').count(),0);await emitReceipt({button:5,ok:true,reason:'steam-native-button-sent'});assert.equal(await page.locator('.mapping-receipt').textContent(),'已发送 Steam 三点键指令')});
 await check('failed receipts retain a useful reason and malformed ones cannot overwrite it',async()=>{await emitReceipt({button:5,ok:false,reason:'matching-virtual-gamepad-not-ready'});assert.match(await page.locator('.mapping-receipt').textContent(),/尚未就绪/);await emitReceipt({button:5,ok:'true'});assert.match(await page.locator('.mapping-receipt').textContent(),/尚未就绪/)});
 for(const [reason,text] of [['steam-menu-unavailable','Steam 菜单通道暂不可用'],['steam-menu-result-uncertain','Steam 接收结果未确认']])await check('native Steam channel receipt '+reason,async()=>{await emitReceipt({button:5,ok:false,reason});assert.match(await page.locator('.mapping-receipt').textContent(),new RegExp(text))});
 await check('mapping opens only the existing editor and refreshes on close',async()=>{await page.getByRole('button',{name:'设置映射',exact:true}).click();await page.getByRole('dialog',{name:'快捷规则编辑器'}).waitFor({timeout:5000});await page.evaluate(r=>window.fixture.rules=[r],quick('saved'));await page.getByRole('button',{name:'关闭编辑器'}).click();await page.waitForFunction(()=>document.querySelector('.mapping-value').textContent.includes('LB'));assert.equal(await page.getByRole('dialog').count(),0)});
 await check('disabled plugin entry preserves saved key mappings',async()=>{await page.evaluate(()=>window.fixture.enable(false));await page.waitForFunction(()=>document.querySelector('.mapping-hint').textContent.includes('映射仍保留'));assert.match(await feedback.textContent(),/LB/)});
 await check('deactivation removes subscriptions, ignores late reads and closes the editor',async()=>{await page.getByRole('button',{name:'设置映射',exact:true}).click();await page.getByRole('dialog').waitFor();await page.evaluate(()=>{window.fixture.hold=true;window.dispatchEvent(new Event('global:refresh'));window.fixture.show(false)});await page.waitForTimeout(50);assert.equal(await page.evaluate(()=>window.fixture.listeners),0);assert.equal(await page.getByRole('dialog').count(),0);await page.evaluate(()=>{window.fixture.hold=false;window.fixture.release();window.dispatchEvent(new Event('ipc:controller-shortcuts.updated'))});await page.waitForTimeout(50)});
 await check('reactivation has one listener and refreshes without replaying old receipts',async()=>{await page.evaluate(()=>window.fixture.show(true));await page.waitForFunction(()=>document.querySelector('.mapping-value').textContent.includes('LB'));assert.equal(await page.evaluate(()=>window.fixture.listeners),1);assert.equal(await page.locator('.mapping-receipt').count(),0)});
 for(const width of [580,360])await check('mapping stays within '+width+'px',async()=>{await page.setViewportSize({width,height:800});await page.waitForTimeout(40);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.equal(await page.locator('.mapping-row').evaluate(el=>getComputedStyle(el).display),'flex');assert.equal(await page.getByRole('button',{name:'设置映射',exact:true}).evaluate(el=>getComputedStyle(el).borderTopStyle),'solid');await page.screenshot({path:path.join(out,'mapping-'+width+'.png')})});
 const view=fs.readFileSync('src/views/SteamView.vue','utf8');assert(view.includes('<SteamQuickAccessMapping :enabled="deckyState?.enabled ?? true" />'));assert.equal(errors.length,0,errors.join('\n'));
 const power=[3,2,10],sound=cue=>[{cue,document:'steam-qam-fixture',power}];
 const retryFeedback=[];
 for(const height of [720,800])for(const scenario of ['A','touch','refused','cache','defaults','superseded','hidden','retired','stale','covered','automatic','muted','repeat']){
   const probe=await browser.newPage({viewport:{width:1280,height},hasTouch:true});
   probe.on('pageerror',e=>errors.push(e.message));
   if(scenario==='muted')await probe.addInitScript(()=>{window.fixtureMuted=true;});
   await probe.goto('http://127.0.0.1:'+server.address().port);
   await probe.waitForFunction(stamp=>JSON.stringify(window.fixture.scope())===JSON.stringify(stamp),power);
   const retry=probe.getByRole('button',{name:'重试',exact:true});
   const here=probe.getByRole('button',{name:'设置映射',exact:true});
   const pad=(action,stamp=power)=>probe.evaluate(({action,stamp})=>window.fixture.pad(action,stamp),{action,stamp});
   const heard=()=>probe.evaluate(()=>window.fixture.sounds);
   await probe.evaluate(()=>{window.fixture.fail=true;window.dispatchEvent(new Event('global:refresh'));});
   await retry.waitFor();assert.deepEqual(await heard(),[],'automatic failed read is silent');
   const baseline=await probe.evaluate(()=>{window.fixture.hold=true;return window.fixture.reads;});
   let navigation=[];
   if(scenario==='touch')await retry.tap();
   else if(scenario==='automatic')await probe.evaluate(()=>window.dispatchEvent(new Event('global:refresh')));
   else{
     await here.focus();navigation=await pad('nav-left');
     assert.deepEqual(navigation,scenario==='muted'?[]:sound('BasicNav'));
     assert.ok(await retry.evaluate(el=>el===document.activeElement),'real left direction reaches the retry button');
     await pad('confirm',scenario==='stale'?[2,2,9]:power);
   }
   await probe.waitForFunction(()=>typeof window.fixture.release==='function');
   const pending=await heard();
   if(scenario==='repeat')await retry.evaluate(el=>el.click());
   if(scenario==='superseded')await probe.evaluate(()=>window.fixture.change());
   if(scenario==='retired'){
     await probe.evaluate(()=>window.fixture.show(false));
     await retry.waitFor({state:'detached'});
     await probe.evaluate(()=>window.fixture.show(true));
   }
   if(scenario==='hidden')await probe.evaluate(()=>{
     window.dispatchEvent(new Event('ipc:window.hidden'));window.dispatchEvent(new Event('ipc:window.shown'));
   });
   if(scenario==='covered')await probe.evaluate(()=>{
     const modal=document.createElement('div');modal.dataset.gpModal='';modal.textContent='cover';document.body.append(modal);
   });
   await probe.evaluate(scenario=>{const f=window.fixture;f.hold=false;f.fail=scenario==='refused';f.fallback=['cache','defaults'].includes(scenario)?scenario:null;f.release();},scenario);
   await probe.waitForFunction(()=>window.fixture.release===null&&!document.querySelector('.mapping-button[data-gp-col="3"]:disabled'));
   const settled=await heard(),reads=await probe.evaluate(before=>window.fixture.reads-before,baseline);
   retryFeedback.push({height,scenario,navigation,pending,settled,reads,retryVisible:await retry.isVisible()});
   await probe.close();
 }
 const errorsByRetry=retryFeedback.filter(({scenario,pending,settled,reads,retryVisible})=>pending.length||
   retryVisible!==['refused','cache','defaults'].includes(scenario)||
   reads!==(['superseded','retired'].includes(scenario)?2:1)||
   JSON.stringify(settled)!==JSON.stringify(['A','touch','repeat'].includes(scenario)?sound('DefaultOk'):[]));
 const coveredActivations=[];
 for(const height of [720,800])for(const cover of ['modal','dropdown']){
   const probe=await browser.newPage({viewport:{width:1280,height},hasTouch:true});
   probe.on('pageerror',e=>errors.push(e.message));
   await probe.goto('http://127.0.0.1:'+server.address().port);
   await probe.waitForFunction(stamp=>JSON.stringify(window.fixture.scope())===JSON.stringify(stamp),power);
   const retry=probe.getByRole('button',{name:'重试',exact:true});
   const editor=probe.getByRole('button',{name:'设置映射',exact:true});
   await probe.evaluate(()=>{window.fixture.fail=true;window.dispatchEvent(new Event('global:refresh'));});
   await retry.waitFor();
   const coverId='mapping-test-cover';
   const addCover=()=>probe.evaluate(({id,cover})=>{
     const layer=document.createElement('div');layer.id=id;
     if(cover==='modal'){
       layer.dataset.gpModal='';layer.textContent='cover';
     }else{
       layer.innerHTML='<button data-gp-dropdown aria-expanded="true" aria-haspopup="listbox" aria-controls="mapping-test-options">menu</button><div id="mapping-test-options" data-gp-dropdown-menu role="listbox"><button role="option">choice</button></div>';
     }
     document.body.append(layer);
   },{id:coverId,cover});
   const removeCover=()=>probe.evaluate(id=>document.getElementById(id).remove(),coverId);
   const startReads=await probe.evaluate(()=>window.fixture.reads);
   await retry.focus();await addCover();await probe.keyboard.press('Enter');await removeCover();
   await editor.focus();await addCover();await probe.keyboard.press('Space');
   // Wait for a mistakenly opened async editor to mount before checking the outcome.
   await probe.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
   coveredActivations.push({height,cover,reads:await probe.evaluate(start=>window.fixture.reads-start,startReads),
     editorOpen:await probe.getByRole('dialog',{name:'快捷规则编辑器'}).count(),sounds:await probe.evaluate(()=>window.fixture.sounds)});
   await probe.close();
 }
 const errorsByCoveredActivation=coveredActivations.filter(({reads,editorOpen,sounds})=>reads||editorOpen||sounds.length);
 const report={ok:!errors.length&&!errorsByRetry.length&&!errorsByCoveredActivation.length,passed:cases.length,cases,retryFeedback,errorsByRetry,coveredActivations,errorsByCoveredActivation,pageErrors:errors,realSteamActions:0,realSettingsWrites:0,sourceSha256:createHash('sha256').update(fs.readFileSync('src/components/SteamQuickAccessMapping.vue')).digest('hex'),editorBoundary:'existing editor substituted; mapping component, rule normalization, Vue lifecycle and gamepad engine executed'};
 fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(report,null,2));
 assert.deepEqual(errors,[]);assert.deepEqual(errorsByRetry,[],'only the original completed explicit retry may play once');
 assert.deepEqual(errorsByCoveredActivation,[],'covered keyboard focus cannot read or open a mapping editor');
 console.log('STEAM_QAM_MAPPING_OK passed='+cases.length+' RETRY_FEEDBACK='+retryFeedback.length+' COVERED='+coveredActivations.length);
}finally{await browser?.close();await new Promise(r=>server.close(r))}
