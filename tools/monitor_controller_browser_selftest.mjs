// Production Vue controls + complete production gamepad engine, synthetic native actions.
// All native/storage/output dependencies are mocks: no installed app, controller or game I/O.
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';
import {createRequire} from 'node:module';import {createServer} from 'node:http';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
const root=process.cwd(),req=createRequire(path.join(root,'package.json')),{build}=req('esbuild');
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
import {launchBootBrowser,writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
const requested=process.env.YMCC_MONITOR_CONTROLLER_OUT??process.env.YMCC_UI_BROWSER_OUT;
await withBrowserFixtureOutput(requested,async out=>{
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR;
assert(runtime,'Set YMCC_UI_BROWSER_MODULE_DIR to workspace browser tools');
const {chromium}=createRequire(path.join(runtime,'_monitor-controller.cjs'))('playwright');
const shared=fs.readFileSync('tools/monitor_page_layout_browser_selftest.mjs','utf8'),start=shared.indexOf('const mocks={'),end=shared.indexOf('\n};',start)+3;
assert(start>=0&&end>start);const mocks=vm.runInNewContext('(function(){'+shared.slice(start,end)+'return mocks;})()');
mocks['@/bridge/yeman']+=`
 export const summonGet=async()=>({});
 export const captureRtssOverlayPower=()=>({powerScope:[1,0,0],publicationRevision:1,check(){},async confirm(){}});
`;
mocks['@/bridge/ipc']=mocks['@/bridge/ipc'].replace('const f=window.__fixture;', 'if(command==="power.lifecycle")return window.__power; const f=window.__fixture;')+`
 export class IpcRemoteError extends Error{}
 export function emitNativeEvent(event,data){window.dispatchEvent(new CustomEvent('ipc:'+event,{detail:data}))}
`;
mocks['@/bridge/settingsRepository']+=`
 export class SettingsPowerSuperseded extends Error{}
 export class MonitorUnderlayWriteConflict extends Error{}
 export const cachedBootStartupReceiptOwner=()=>null;
 export const loadSettings=async()=>structuredClone(window.__fixture.settings);
 export const loadScopedSettings=loadSettings;
 export const readPersistedMonitorOutput=async()=>structuredClone(window.__fixture.settings.rtss.monitorOutput);
 export async function updateMonitorEditorWithReceipt(edit,select,confirm,power){
  const next=await loadSettings();power?.check();edit(next);
  const selected=select(next);await confirm(selected);power?.check();
  window.__fixture.settings=next;
  return selected;
 }
 export function updateSettings(){throw Error('Unexpected general settings write')}
 export const updateSettingsWithReceipt=updateSettings,updateMonitorUnderlayWithReceipt=updateSettings;
`;
Object.assign(mocks,{
 '@/bridge/performanceSchedule':`
  export const loadPerformanceSchedule=async()=>({enabled:false});
  export function continuousControlsFromSchedule(){throw Error('Unexpected performance controls')}
  export function snapshotPerformanceSchedule(){throw Error('Unexpected performance snapshot')}
 `,
 '@/router': 'export const ROUTES=[{path:"/monitor",title:"监控"}];',
 '@/bridge/uiLifecycle':'export const isUiVisible=()=>true;export const onUiVisibilityChange=()=>()=>{};export const getUiVisibilityState=()=>({visible:true,reason:"fixture"});',
 '@/robust/frontendDiagnostics':'export const reportFrontendTrace=()=>{},observeGamepadOverlaySessionEntry=()=>{};',
 '@/bridge/residentNavigation':'export const residentNavigationRoutes=routes=>routes;',
});
const entry=String.raw`
import {createApp,nextTick} from 'vue';
import Settings from './src/components/MonitorOutputSettings.vue';
import Dropdown from './src/components/Dropdown.vue';import Slider from './src/components/Slider.vue';import Toggle from './src/components/Toggle.vue';import SegButton from './src/components/SegButton.vue';import Icon from './src/components/InlineIcon.vue';import Hud from './src/components/MonitorHudTemplate.vue';
import {focusGamepadElement} from './src/gamepad/focus.ts';import {startGamepad} from './src/gamepad/engine.ts';import {normalizeMonitorOutput} from './src/bridge/monitorHudModel.ts';
import {registerYmccHudOutputAdapter} from './src/bridge/monitorOutput.ts';
import {spatialNavigationTarget} from './src/gamepad/spatial.ts';
window.__fixture={calls:[],backend:true,layout:'YeManOBS-W-1.ovl',zoom:5,customVisible:true,customReady:true,settings:{rtss:{monitorOutput:normalizeMonitorOutput()}},steam:{ok:true,available:true,pending:false,via:'live',liveConfirmed:true,applicationConfirmed:true,position:0,detail:4,scale:1,saturation:1,opacity:.86}};
registerYmccHudOutputAdapter({async available(){return true},async visible(){return window.__fixture.customVisible},async setVisible(value){window.__fixture.customVisible=value;return true;}});
for(const component of [Settings,Dropdown,Slider,Toggle,SegButton,Icon,Hud]){const style=document.createElement('style');style.textContent=component.__ymccHudCss||'';document.head.append(style)}
window.__power={known:true,phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:0,publicationRevision:1,notificationPending:false,hardwareWritesAllowed:true};
createApp(Settings,{previewOnly:true,overviewOnly:location.search==='?overview'}).mount('#app');
startGamepad({router:{currentRoute:{value:{path:'/monitor'}},push:async()=>{}},onAction:()=>{}});
let seq=0;
window.__send=async action=>{window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq:++seq,provenance:{session:'monitor-offline-test',inputPowerScope:[1,0,0],inputPowerPublicationRevision:1}}}));await new Promise(r=>setTimeout(r,3));await nextTick();window.__controls();return {id:document.activeElement?.dataset?.testNav||null,group:window.__group()};};
const selector='button:not(:disabled):not([tabindex="-1"]),input:not(:disabled):not([tabindex="-1"]),[tabindex]:not([tabindex="-1"])';let id=0;
window.__controls=()=>[...document.querySelectorAll('#app '+selector)].filter(el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return el.checkVisibility()&&r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';}).map(el=>{if(!el.dataset.testNav)el.dataset.testNav='nav-'+(++id);return {id:el.dataset.testNav,label:el.getAttribute('aria-label')||el.textContent.trim(),panel:el.closest('[data-field-group]')?.dataset.fieldGroup||null,rect:el.getBoundingClientRect().toJSON()}});
window.__group=()=>document.querySelector('[role=tab][aria-selected="true"] span')?.textContent.trim()||null;
window.__focus=async state=>{const el=document.querySelector('[data-test-nav="'+state.id+'"]');if(state.group){const tab=[...document.querySelectorAll('[role=tab]')].find(t=>t.querySelector('span')?.textContent.trim()===state.group);tab?.click();await nextTick();}focusGamepadElement(el);await nextTick();};window.__focusElement=focusGamepadElement;
window.__spatial=spatialNavigationTarget;
`;
const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'isolated-native-output-mocks',setup(b){
 b.onResolve({filter:/.*/},args=>{let key=args.path;if(key.startsWith('./')&&args.importer.replaceAll('\\','/').includes('/src/bridge/'))key='@/bridge/'+key.slice(2).replace(/\.ts$/,'');return mocks[key]?{path:key,namespace:'mock'}:null;});
 b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));
}},monitorHudVuePlugin(root)]});
const css=fs.readFileSync('src/styles/tokens.css','utf8')+'\nhtml,body{margin:0;background:#17212d}#app{padding:14px;box-sizing:border-box;max-width:100%}';
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="app"></div><script src="/test.js"></script></html>';
if(requested){
 writeBootFixtureFile(out,'index.html',html);
 writeBootFixtureFile(out,'test.js',bundle.outputFiles[0].text);
}
const server=createServer((request,response)=>{response.setHeader('Content-Type',request.url==='/test.js'?'text/javascript':'text/html;charset=utf-8');response.end(request.url==='/test.js'?bundle.outputFiles[0].text:html)});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let session,browser;const cases=[],errors=[];
async function controls(page){return page.evaluate(()=>__controls())}
async function send(page,action){return page.evaluate(a=>__send(a),action)}
async function focus(page,id){await page.evaluate(state=>__focus(state),typeof id==='string'?{id}:id)}
async function traverse(page,label){
 const list=await controls(page),initial={id:list[0].id,group:await page.evaluate(()=>__group())};
 const queue=[initial],key=state=>state.id+'|'+state.group,states=new Set([key(initial)]),seen=new Set([initial.id]);let edges=0;
 for(let i=0;i<queue.length;i++){
  await focus(page,queue[i]);const isTab=await page.evaluate(()=>document.activeElement?.getAttribute('role')==='tab');
  for(const action of ['nav-up','nav-down','nav-left','nav-right',...(isTab?['confirm']:[])]){
   await focus(page,queue[i]);await controls(page);const next=await send(page,action);++edges;
   if(next.id){seen.add(next.id);if(!states.has(key(next))){states.add(key(next));queue.push(next);}}
  }
 }
 const tabs=await page.locator('[role=tab]').count();let required=[];
 for(let i=0;i<Math.max(1,tabs);i++){
  if(tabs){await page.locator('[role=tab]').nth(i).focus();await send(page,'confirm');}required.push(...await controls(page));
 }
 const missing=[...new Map(required.filter(c=>!seen.has(c.id)).map(c=>[c.id,c.label])).values()];
 if(missing.length)writeBootFixtureFile(out,'failure.json',JSON.stringify({label,seen:[...seen],required,missing},null,2));
 assert.deepEqual(missing,[],label+': all controls reachable through production native gamepad actions');
 cases.push({label,reachable:seen.size,states:states.size,edges});
}
try{
 session=await launchBootBrowser(()=>chromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
 browser=session.browser;
 for(const width of [1920,1280,580]){
  const page=await browser.newPage({viewport:{width,height:width===1280?720:width===580?780:1080}});page.on('pageerror',e=>errors.push(String(e)));
  page.setDefaultTimeout(6000);await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.waitForFunction(()=>window.__send&&!document.querySelector('button.monitor-template-choice:disabled,.monitor-overview-output-modes button:disabled'));
  await traverse(page,width+' default');
  const toggle=page.getByRole('switch',{name:'显示监控',exact:true});await toggle.focus();const toggleState=toggle;const prior=await toggleState.getAttribute('aria-checked');await send(page,'confirm');await page.waitForFunction(()=>!document.querySelector('button.monitor-template-choice:disabled,.monitor-overview-output-modes button:disabled'));assert.notEqual(await toggleState.getAttribute('aria-checked'),prior);await send(page,'confirm');await page.waitForFunction(()=>!document.querySelector('button.monitor-template-choice:disabled,.monitor-overview-output-modes button:disabled'));
  const scale=page.locator('input[aria-label="监控文字倍率"]');await scale.focus();const old=Number(await scale.inputValue());await send(page,'confirm');await send(page,'nav-right');await send(page,'confirm');assert(Number(await scale.inputValue())>old);await send(page,'back');
  const summary=page.locator('.monitor-refinements summary');if(await summary.count()){await summary.focus();await send(page,'confirm');assert(await page.locator('details').evaluate(el=>el.open));await traverse(page,width+' expanded appearance');await summary.focus();await send(page,'confirm');assert(!await page.locator('details').evaluate(el=>el.open));}else{assert(await page.locator('section.monitor-refinements').isVisible());await traverse(page,width+' expanded appearance');}
  const groups=await page.locator('[data-metric-group]').evaluateAll(nodes=>nodes.map(n=>({
   name:n.dataset.metricGroup, switches:[...n.querySelectorAll('button[role=switch]')].filter(b=>b.tabIndex===0&&!b.disabled).length
  })));
  assert.deepEqual(groups.map(g=>g.name),['帧率','TDP','CPU','GPU','内存','读写','电池']);
  assert(groups.every(g=>g.switches>0),'each metric group exposes focusable switches');
  const template=page.getByRole('button',{name:'监控样式',exact:true});await template.scrollIntoViewIfNeeded();await template.evaluate(el=>window.__focusElement(el));
  // Flush the fixture's programmatic scroll before native A, as normal separate controller presses do.
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await send(page,'confirm');assert.equal(await template.getAttribute('aria-expanded'),'true');
  const menuId=await template.getAttribute('aria-controls');
  const cinema=page.locator('[id="'+menuId+'"]').getByRole('option',{name:'电影黑条',exact:true});
  await cinema.waitFor();
  for(let i=0;i<6&&await cinema.getAttribute('data-hl')!=='true';i++)await send(page,'nav-up');
  assert.equal(await cinema.getAttribute('data-hl'),'true');
  await send(page,'confirm');
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控样式"]')?.textContent.includes('电影黑条'));
  await traverse(page,width+' cinema');
  await page.goto('http://127.0.0.1:'+server.address().port+'/?overview');
  const menu=page.locator('.monitor-overview-output-modes .seg-btn');
  await menu.first().waitFor();
  assert.deepEqual((await menu.allTextContents()).map(x=>x.trim()),['自定义监控','RTSS监控']);
  await menu.filter({hasText:'RTSS'}).focus();await send(page,'confirm');await page.waitForSelector('.monitor-overview-rtss');await page.waitForFunction(()=>!document.querySelector('button.monitor-template-choice:disabled,.monitor-overview-output-modes button:disabled'));await traverse(page,width+' RTSS');assert.equal(await page.locator('.monitor-overview-rtss .seg-btn').count(),3);assert.equal(await page.locator('.preview-card').count(),0);
  await menu.filter({hasText:'自定义监控'}).focus();await send(page,'confirm');
  await page.locator('.monitor-overview-editor-bar').waitFor();
  assert.equal(await page.locator('.monitor-overview-rtss').count(),0);
  await traverse(page,width+' custom overview');
  if(requested)writeBootFixtureFile(out,width+'-controller.png',await page.screenshot({fullPage:true}));
  await page.close();
 }
 assert.deepEqual(errors,[]);const result={ok:true,cases,errors,scope:'production renderer/gamepad native-event entry in an isolated browser with mocked outputs; not physical controller/battery/game acceptance'};if(requested)writeBootFixtureFile(out,'result.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}catch(error){
 if(!fs.existsSync(path.join(out,'failure.json')))writeBootFixtureFile(out,'failure.json',JSON.stringify({error:String(error.stack||error),cases,errors},null,2));
 const active=browser?.contexts().flatMap(c=>c.pages()).find(p=>!p.isClosed());
 if(active)await active.screenshot({fullPage:true}).then(bytes=>writeBootFixtureFile(out,'failure.png',bytes)).catch(()=>{});
 throw error;
}finally{try{await session?.close()}finally{await new Promise(r=>server.close(r))}}
});
