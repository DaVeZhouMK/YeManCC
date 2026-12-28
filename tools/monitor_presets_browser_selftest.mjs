// Production Vue controls + complete production gamepad engine, synthetic native actions.
// All native/storage/output dependencies are mocks: no installed app, controller or game I/O.
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';
import {createRequire} from 'node:module';import {createServer} from 'node:http';import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
const root=process.cwd(),req=createRequire(path.join(root,'package.json')),{build}=req('esbuild');
import {withFreshFixtureOutput,withHwinfoFixtureOutput,fixtureBrowserExecutable,resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
const requested=process.env.YMCC_MONITOR_CONTROLLER_OUT;
if(requested)await withFreshFixtureOutput(path.resolve(requested),run,{boundedOutput:true});
else await withHwinfoFixtureOutput(null,'standalone-output',run);
async function run(directory,env){
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(root,'../../../Temp/YMCC-StaticBlockedUI-Dependencies/node_modules');
resolveHwinfoInput(path.join(runtime,'playwright/package.json'));
const {chromium}=createRequire(path.join(runtime,'_monitor-controller.cjs'))('playwright');
const out=path.resolve(directory);
const underlayOnly=process.argv.includes('--underlay-only');
fs.mkdirSync(out,{recursive:true});
const shared=fs.readFileSync('tools/monitor_page_layout_browser_selftest.mjs','utf8'),start=shared.indexOf('const mocks={'),end=shared.indexOf('\n};',start)+3;
assert(start>=0&&end>start);const mocks=vm.runInNewContext('(function(){'+shared.slice(start,end)+'return mocks;})()');
mocks['@/bridge/yeman']+=';export const captureRtssOverlayPower=(_,permit)=>{const p=window.__fixture.power;const check=()=>{if(p!==window.__fixture.power||!permit.current())throw Error("power changed")};return {powerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],publicationRevision:p.publicationRevision,check,async confirm(){check()}}};export const summonGet=async()=>({});export const detectCpuName=async()=>null;';
mocks['@/bridge/settingsRepository']+=`;
export const loadSettings=async()=>structuredClone(window.__fixture.settings);
export const loadScopedSettings=async power=>{power?.check();return loadSettings()};
export class SettingsPowerSuperseded extends Error{}
export const readPersistedMonitorOutput=async scope=>(await loadScopedSettings(scope)).rtss.monitorOutput;
export class MonitorUnderlayWriteConflict extends Error{}
export async function updateMonitorEditorWithReceipt(edit,select,confirm,power){
 const next=await loadScopedSettings(power);edit(next);const selected=select(next);
 if(!await confirm(selected))throw Error('monitor receipt mismatch');
 power?.check();await saveSettingsSection('rtss',next.rtss);
 return selected;
}
export const updateMonitorUnderlayWithReceipt=updateMonitorEditorWithReceipt;
export const cachedBootStartupReceiptOwner=()=>undefined;
export async function updateSettings(mutate){const settings=await loadSettings();mutate(settings);await saveSettingsSection('rtss',settings.rtss);}
export async function updateSettingsWithReceipt(mutate,project){await updateSettings(mutate);return project(await loadSettings());}`;
// Exercise the native picker branch through the real gamepad engine and helper.
mocks['@/bridge/ipc']=mocks['@/bridge/ipc'].replace('isNativeRuntime=false','isNativeRuntime=true')
 .replace("if(command==='steam.settings.get')","if(command==='power.lifecycle')return {...f.power};if(command==='steam.settings.get')")
 .replace('export function on(){return ()=>{}}',`export function on(name,fn){const receive=event=>fn(event.detail);window.addEventListener('ipc:'+name,receive);return ()=>window.removeEventListener('ipc:'+name,receive)}`)
 + ';export class IpcRemoteError extends Error{};export const emitNativeEvent=()=>{};';
mocks['@/bridge/api'] = `export const windowApi={};export const dialog={openFile(filters){const f=window.__fixture;f.calls.push(['picture-dialog',filters]);return new Promise(resolve=>{const reply=path=>{if(f.resolvePicture===reply)delete f.resolvePicture;resolve(path)};f.resolvePicture=reply})}};export const shell={async run(program,args,timeoutMs){window.__fixture.calls.push(['picture-read']);const r=await fetch('/read-picture',{method:'POST',body:JSON.stringify({program,args,timeoutMs})});if(!r.ok)throw Error('Fixture image read rejected');return r.json()}};`;
Object.assign(mocks,{
 '@/router': 'export const ROUTES=[{path:"/monitor",title:"监控"}];',
 '@/bridge/performanceSchedule':'export const loadPerformanceSchedule=async()=>({enabled:false});',
 '@/bridge/uiLifecycle':'export const isUiVisible=()=>true;export const onUiVisibilityChange=()=>()=>{};export const getUiVisibilityState=()=>({visible:true,reason:"fixture"});',
 '@/robust/frontendDiagnostics':'export const reportFrontendTrace=(name,d)=>{if(name==="gamepad-admission"&&window.__pageTrace&&window.__pageTrace.length<6&&["page-prev","page-next"].includes(d.action))window.__pageTrace.push(d); if(name==="gamepad-admission"&&["entry-drop","exec-drop","exec-dedup"].includes(d.stage)&& (d.action==="confirm"||d.action==="nav-left")){window.__lastDrop=d;if(window.__captureDrops&&window.__captureDrops.length<4)window.__captureDrops.push([d.stage,d.entryGate,d.uiActionLink?.sequence]);}};export const observeGamepadOverlaySessionEntry=(active,rejected)=>{window.__entry=[active,rejected]};',
 '@/bridge/residentNavigation':'export const residentNavigationRoutes=routes=>routes;',
});
mocks['@/bridge/performanceSchedule']+=';export function continuousControlsFromSchedule(){throw Error("unexpected schedule")}export const snapshotPerformanceSchedule=continuousControlsFromSchedule;';
const entry=String.raw`
import {createApp,nextTick} from 'vue';
import Settings from './src/components/MonitorOutputSettings.vue';
import Sections from './src/components/SettingsSections.vue';
import Crosshair from './src/components/MonitorCrosshair.vue';
import Dropdown from './src/components/Dropdown.vue';import Slider from './src/components/Slider.vue';import Toggle from './src/components/Toggle.vue';import SegButton from './src/components/SegButton.vue';import Icon from './src/components/InlineIcon.vue';import Hud from './src/components/MonitorHudTemplate.vue';import Preview from './src/components/MonitorHudPreview.vue';
import {focusGamepadElement} from './src/gamepad/focus.ts';import {startGamepad} from './src/gamepad/engine.ts';import {hudDataPresetFields,normalizeMonitorOutput} from './src/bridge/monitorHudModel.ts';
import {registerYmccHudOutputAdapter} from './src/bridge/monitorOutput.ts';
import {spatialNavigationTarget} from './src/gamepad/spatial.ts';
window.__presetFields=hudDataPresetFields;window.__fixture={calls:[],backend:true,layout:'YeManOBS-W-1.ovl',zoom:5,customVisible:true,customReady:true,settings:{rtss:{monitorOutput:location.search==='?rtss'?{output:'rtss',rtssTemplate:'W'}:normalizeMonitorOutput({ymcc:{layout:'corner',underlayPreset:'none'}})}},steam:{ok:true,available:true,pending:false,via:'live',liveConfirmed:true,applicationConfirmed:true,position:0,detail:4,scale:1,saturation:1,opacity:.86}};
registerYmccHudOutputAdapter({async available(){return true},async visible(){return window.__fixture.customVisible},async setVisible(value){window.__fixture.customVisible=value;return true;}});
window.__fixture.power={phase:'ready',known:true,generation:10,suspendSerial:1,observedNotificationSequence:1,publicationRevision:1,notificationPending:false,hardwareWritesAllowed:true};
window.__nextPicturePower=()=>{const prior=window.__fixture.power;const power=window.__fixture.power={...prior,generation:prior.generation+1,suspendSerial:prior.suspendSerial+1,observedNotificationSequence:prior.observedNotificationSequence+1,publicationRevision:prior.publicationRevision+1};window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:power}));};
for(const component of [Sections,Crosshair,Dropdown,Slider,Toggle,SegButton,Icon,Hud,Preview,Settings]){const style=document.createElement('style');style.textContent=component.__ymccHudCss||'';document.head.append(style)}
createApp(Settings,{previewOnly:true,overviewOnly:location.search==='?rtss'}).mount('#app');
startGamepad({router:{currentRoute:{value:{path:'/monitor'}},push:async()=>{}},onAction:()=>{}});
import {enqueueGamepadTask,gamepadSerialPending} from './src/gamepad/serial';
import {getSharedPowerLifecycle,gamepadUiActionPowerCurrent,isSharedPowerLifecycleAdmitted} from './src/bridge/powerLifecycleState';
let seq=0;
const ownerEvent=(type,detail)=>window.dispatchEvent(new CustomEvent('ipc:'+type,{detail}));
window.__flushInput=()=>enqueueGamepadTask(()=>{});
window.__queuedWake=async(change='wake',pageAction)=>{
 await enqueueGamepadTask(()=>{});
 let release;
 const gate=new Promise(resolve=>{release=resolve});
 const held=enqueueGamepadTask(()=>gate);
 const receipts=[],count=change==='wake'?3:1;
 const prior=getSharedPowerLifecycle();
 let observed;
 try{
  window.__lastDrop=null;
  for(let n=0;n<count;++n){
   void window.__send(pageAction??(change.endsWith('Return')?'nav-left':'confirm'));
   receipts.push(seq);
  }
  if(gamepadSerialPending()!==count+1||window.__lastDrop)throw Error('confirm burst not admitted behind held lane');
  if(change==='repeatReturn'){
   ownerEvent('gamepad.input-owner',{owner:'main'});
   ownerEvent('window.overlayPresentation',{active:false});
  }else if(change==='childReturn'){
   ownerEvent('gamepad.input-owner',{owner:'custom-steam-library'});
   ownerEvent('gamepad.input-owner',{owner:'main'});
  }else if(change==='overlayReturn'){
   ownerEvent('window.overlayPresentation',{active:true,session:'43'});
   ownerEvent('window.overlayPresentation',{active:false});
  }else if(change==='child')ownerEvent('gamepad.input-owner',{owner:'custom-steam-library'});
  else if(change==='overlay')ownerEvent('window.overlayPresentation',{active:true,session:'42'});
  else if(change==='crash')ownerEvent('input-host.crash',{});
  else if(change==='readmit'){
   if(!isSharedPowerLifecycleAdmitted(prior))throw Error('expected initial admission');
   for(const allowed of [false,true]){
    const p=window.__fixture.power;
    const detail=window.__fixture.power={...p,publicationRevision:p.publicationRevision+1,hardwareWritesAllowed:allowed};
    window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail}));
    for(let n=0;n<30;++n){
     const live=getSharedPowerLifecycle();
     if(live?.publicationRevision===detail.publicationRevision&&isSharedPowerLifecycleAdmitted(live)===allowed)break;
     await new Promise(requestAnimationFrame);
    }
    const live=getSharedPowerLifecycle();
    if(live?.publicationRevision!==detail.publicationRevision||isSharedPowerLifecycleAdmitted(live)!==allowed)
     throw Error('admission transition missing: '+JSON.stringify({allowed,live}));
   }
  }else if(change==='wake')window.__nextPicturePower();
  else {
   const p=window.__fixture.power;
   const detail=window.__fixture.power={...p,publicationRevision:p.publicationRevision+1,
    observedNotificationSequence:p.observedNotificationSequence+Number(change==='notification')};
   window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail}));
  }
  const expected=window.__fixture.power;
  for(let n=0;n<30&&getSharedPowerLifecycle()?.publicationRevision!==expected.publicationRevision;++n)await new Promise(requestAnimationFrame);
  observed=getSharedPowerLifecycle();
  for(const key of ['generation','suspendSerial','observedNotificationSequence','publicationRevision','phase']){
   if(observed?.[key]!==expected[key])throw Error('Ready mismatch: '+change+' '+key);
  }
  if(change==='readmit'){
   const original={inputPowerScope:[prior.generation,prior.suspendSerial,prior.observedNotificationSequence],
                   inputPowerPublicationRevision:prior.publicationRevision};
   if(!gamepadUiActionPowerCurrent(original,observed)||observed.admissionRevision!==prior.admissionRevision+1)
    throw Error('readmission must change only the admission fence, not invalidate the input scope');
  }
  if(change==='publication'&&observed.admissionRevision!==prior.admissionRevision)throw Error('same wake admission lost');
 }finally{release();await held;}
 await enqueueGamepadTask(()=>{});
 if(change==='child')ownerEvent('gamepad.input-owner',{owner:'main'});
 if(change==='overlay')ownerEvent('window.overlayPresentation',{active:false});
 return {receipts,pending:gamepadSerialPending(),guard:window.__lastDrop?.execGuard,drop:window.__lastDrop?.stage??null,reason:window.__lastDrop?.entryGate??null,link:window.__lastDrop?.uiActionLink?.sequence??null};
};
window.__send=async (action,p=window.__fixture.power,id=++seq,overlaySession)=>{window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq:id,provenance:{session:'1:1',...(overlaySession===undefined?{}:{overlaySession}),inputPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],inputPowerPublicationRevision:p.publicationRevision}}}));await new Promise(r=>setTimeout(r,3));await nextTick();window.__controls();return {id:document.activeElement?.dataset?.testNav||null,group:window.__group()};};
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
const css=fs.readFileSync('src/styles/tokens.css','utf8')+'\nhtml,body{margin:0;background:#17212d}#app{height:100vh;overflow:auto;padding:14px;box-sizing:border-box;max-width:100%}';
const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><div id="app" class="app-content"></div><script src="/test.js"></script></html>';
fs.writeFileSync(path.join(out,'index.html'),html);fs.writeFileSync(path.join(out,'test.js'),bundle.outputFiles[0].text);
const fixtureImage=path.join(out,"手柄 图片 ' $safe.png");
const exec=promisify(execFile);
const server=createServer(async(request,response)=>{
 if(request.url==='/read-picture'){
  try{let body='';for await(const chunk of request)body+=chunk;const {program,args,timeoutMs}=JSON.parse(body);assert.equal(program,'powershell.exe');assert.deepEqual(args.slice(0,4),['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand']);assert.equal(timeoutMs,15000);const script=Buffer.from(args[4],'base64').toString('utf16le');assert(script.includes(Buffer.from(fixtureImage).toString('base64')),'only task fixture image may be read');assert(script.includes('[IO.File]::OpenRead'));const r=await exec(program,args,{env,timeout:15000,maxBuffer:8*1024*1024,windowsHide:true}).then(r=>({exitCode:0,...r}),e=>({exitCode:e.code||1,stdout:e.stdout||'',stderr:e.stderr||''}));response.setHeader('Content-Type','application/json');response.end(JSON.stringify(r));}
  catch(e){response.statusCode=500;response.end(String(e));}return;
 }
 response.setHeader('Content-Type',request.url==='/test.js'?'text/javascript':'text/html;charset=utf-8');response.end(request.url==='/test.js'?bundle.outputFiles[0].text:html);
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;const cases=[],errors=[];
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
 if(missing.length){console.error(await page.evaluate(ids=>__controls().filter(c=>ids.includes(c.id)).map(c=>document.querySelector('[data-test-nav="'+c.id+'"]').outerHTML),required.filter(c=>!seen.has(c.id)).map(c=>c.id)));fs.writeFileSync(path.join(out,'failure.json'),JSON.stringify({label,seen:[...seen],required,missing},null,2));await page.screenshot({path:path.join(out,'failure.png'),fullPage:true});}
 assert.deepEqual(missing,[],label+': all controls reachable through production native gamepad actions');
 cases.push({label,reachable:seen.size,states:states.size,edges});
}
try{
 browser=await chromium.launch({headless:true,executablePath:fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE),env});
 for(const [width,height] of [[580,780],[1280,800],[1280,720],[1920,1080]]){
  const firstCase=cases.length;
  const page=await browser.newPage({viewport:{width,height}});page.setDefaultTimeout(5000);page.on('pageerror',e=>errors.push(String(e)));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');await page.waitForFunction(()=>window.__send&&!document.querySelector('.output-card button:disabled'));
  const crosshair=page.locator('.monitor-crosshair-choice .dd-trigger');assert.equal(await page.locator('[data-monitor-crosshair]').count(),0);
  for(const kind of ['dot','cross','gap','ring','ring-dot']){
    await crosshair.scrollIntoViewIfNeeded();await page.mouse.move(0,0);await crosshair.evaluate(el=>window.__focusElement(el));await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await send(page,'confirm');assert.equal(await page.getByRole('option').count(),6);await send(page,'nav-down');await send(page,'confirm');await page.waitForFunction(k=>window.__fixture.settings.rtss.monitorOutput.ymcc.crosshair===k,kind);assert.equal(await page.locator('[data-monitor-crosshair]').getAttribute('data-monitor-crosshair'),kind);
  }
  await crosshair.click();await page.getByRole('option',{name:'关闭',exact:true}).click();await page.waitForFunction(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.crosshair==='none');assert.equal(await page.locator('[data-monitor-crosshair]').count(),0);await page.waitForFunction(()=>!document.querySelector('[role=option]'));cases.push({label:width+' crosshair dropdown: default off, all five styles through unified controller, live persistence and preview'});
  const fpsSwitch=page.getByRole('switch',{name:'FPS 突出显示',exact:true});assert.equal(await fpsSwitch.getAttribute('aria-checked'),'true');const beforeFocus=await page.evaluate(()=>structuredClone(window.__fixture.settings.rtss.monitorOutput.ymcc.fields));const bigFps=await page.locator('.hud-fps strong').evaluate(e=>parseFloat(getComputedStyle(e).fontSize));await fpsSwitch.click();await page.waitForFunction(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.fpsEmphasis===false);assert.equal(await fpsSwitch.getAttribute('aria-checked'),'false');assert((await page.locator('.hud-fps strong').evaluate(e=>parseFloat(getComputedStyle(e).fontSize)))<bigFps);assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.fields),beforeFocus);
  await fpsSwitch.evaluate(el=>window.__focusElement(el));await send(page,'confirm');await page.waitForFunction(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.fpsEmphasis===true);assert.equal(await fpsSwitch.getAttribute('aria-checked'),'true');cases.push({label:width+' FPS emphasis defaults on, mouse disables and unified gamepad re-enables, data fields unchanged'});
  assert.equal(await page.getByRole('switch',{name:'单色图片垫底',exact:true}).count(),0);
  const pictureDropdown=page.locator('.monitor-underlay-actions .dd-trigger');await pictureDropdown.evaluate(el=>window.__focusElement(el));await send(page,'confirm');assert.equal(await page.getByRole('option').count(),5);await send(page,'nav-down');await send(page,'nav-down');await send(page,'confirm');await page.waitForFunction(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlay==='ac8-pink');assert.equal(await page.locator('.hud-image-underlay').count(),1);
  await pictureDropdown.evaluate(el=>window.__focusElement(el));await send(page,'confirm');await send(page,'nav-up');await send(page,'nav-up');await send(page,'confirm');await page.waitForFunction(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlay==='none');assert.equal(await page.locator('.hud-image-underlay').count(),0);assert.equal(await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlayPreset),'none');cases.push({label:width+' unified controller directly selects AC8 and none without an enable switch'});
  // Controller custom selection opens the Windows-picker IPC without browser
  // user activation. Keep it pending to verify repeat A cannot open two dialogs.
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=48;c.height=64;const x=c.getContext('2d');x.fillStyle='#bf6688';x.fillRect(8,8,24,48);return c.toDataURL('image/png').split(',')[1]});fs.writeFileSync(fixtureImage,Buffer.from(png,'base64'));
  const dialogCount=()=>page.evaluate(()=>window.__fixture.calls.filter(c=>c[0]==='picture-dialog').length),readCount=()=>page.evaluate(()=>window.__fixture.calls.filter(c=>c[0]==='picture-read').length);
  await pictureDropdown.evaluate(el=>window.__focusElement(el));await send(page,'confirm');for(let step=0;step<4;step++)await send(page,'nav-down');await send(page,'confirm');await page.waitForFunction(()=>!!window.__fixture.resolvePicture);assert.equal(await dialogCount(),1);await send(page,'confirm');assert.equal(await dialogCount(),1);await page.evaluate(()=>window.__fixture.resolvePicture(null));await page.waitForFunction(()=>document.querySelector('.monitor-underlay-actions .action-btn')?.textContent==='选择图片');assert.equal(await readCount(),0);assert.equal(await page.locator('.hud-image-underlay').count(),0);
  assert(await page.evaluate(()=>{
   const picker=document.querySelector('.monitor-underlay-actions .action-btn').getBoundingClientRect();
   const layout=document.querySelector('.dd-trigger[aria-label="监控样式"]').getBoundingClientRect();
   return picker.right<=layout.left||picker.bottom<=layout.top||layout.right<=picker.left||layout.bottom<=picker.top;
  }),width+' picture picker and layout selector must not overlap');
  if(width===580){
   const original=page.viewportSize();
   for(const w of [728,729,760,800,900,1024,1280,580]){
    await page.setViewportSize({width:w,height:800});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const boxes=await page.evaluate(()=>[...document.querySelectorAll('.monitor-select-grid button')].map(el=>{
     const {left,right,top,bottom}=el.getBoundingClientRect();return {left,right,top,bottom};
    }));
    assert.equal(boxes.length,3);
    for(const [i,a] of boxes.entries()){
     assert(a.left>=0&&a.right<=w&&a.right>a.left&&a.bottom>a.top,JSON.stringify({w,boxes}));
     for(const b of boxes.slice(i+1))assert(a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top,JSON.stringify({w,boxes}));
    }
    await pictureDropdown.evaluate(el=>window.__focusElement(el));
    await send(page,'nav-right');
    assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'选择图片',w+' picker after resize');
    await send(page,'nav-left');
    assert(await pictureDropdown.evaluate(el=>el===document.activeElement),w+' return to image selector');
    cases.push({label:w+'x800 resize keeps picker separate and reachable in both directions'});
   }
   await page.setViewportSize(original);
  }
  if(underlayOnly) await page.getByRole('button',{name:'选择图片',exact:true}).evaluate(el=>window.__focusElement(el));
  else {await pictureDropdown.evaluate(el=>window.__focusElement(el));
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));

   await send(page,'nav-right');assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'选择图片','right from image dropdown reaches picker');}
  await send(page,'confirm');await page.waitForFunction(()=>!!window.__fixture.resolvePicture);assert.equal(await dialogCount(),2);await page.evaluate(p=>window.__fixture.resolvePicture(p),fixtureImage);await page.waitForFunction(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlay==='custom');const imported=await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlayImage);assert(imported.startsWith('data:image/webp;base64,'));assert(imported.length<=45000);assert.equal(await readCount(),1);assert.equal(await page.locator('.hud-image-underlay').count(),1);
  const replaceButton=page.getByRole('button',{name:'选择图片',exact:true});await replaceButton.evaluate(el=>window.__focusElement(el));await send(page,'confirm');await page.waitForFunction(()=>!!window.__fixture.resolvePicture);assert.equal(await dialogCount(),3);await page.evaluate(()=>window.__fixture.resolvePicture(null));await page.waitForFunction(()=>document.querySelector('.monitor-underlay-actions .action-btn')?.textContent==='选择图片');assert.equal(await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlayImage),imported);assert.equal(await readCount(),1);
  if(width===1920||height===800){
   await replaceButton.evaluate(el=>window.__focusElement(el));
   const beforeBurst=await dialogCount();
   const entries=await page.evaluate(async()=>{
    const ownerEvent=(type,detail)=>window.dispatchEvent(new CustomEvent('ipc:'+type,{detail}));
    const rows=[];
    const act=async(action,session)=>{
     window.__entry=null;
     await window.__send(action,undefined,undefined,session);
     await window.__flushInput();
     rows.push([...window.__entry,document.activeElement.matches('.monitor-underlay-actions .action-btn')]);
    };
    ownerEvent('window.overlayPresentation',{active:true,session:'41'});
    try{
     await act('nav-left');
     await act('nav-left','40');
     await act('nav-left','41');
     ownerEvent('window.overlayPresentation',{active:true,session:'42'});
     await act('nav-right','41');
     await act('nav-right','42');
    }finally{ownerEvent('window.overlayPresentation',{active:false});}
    await act('nav-left','42');
    await act('nav-left');
    await act('nav-right');
    return rows;
   });
   assert.deepEqual(entries,[[true,true,true],[true,true,true],[true,false,false],[true,true,false],
                             [true,false,true],[false,true,true],[false,false,false],[false,false,true]]);
   cases.push({label:'overlay session replacement and return to ordinary navigation',entries});
   for(const [change,expected] of [['overlay',[false,null,null,null]],['child',[true,true,true,true]],['crash',[true,false,null,null]]]){
    assert(await replaceButton.evaluate(el=>el===document.activeElement));
    const result=await page.evaluate(change=>window.__queuedWake(change),change);
    assert.deepEqual([result.pending,result.drop,result.link],[0,'exec-drop',result.receipts[0]],change+' cancels only the queued confirmation');
    const g=result.guard;
    assert.equal(g.schema,1);
    assert.deepEqual([g.overlaySessionMatch,g.epochMatch,g.loopAllowed,g.childOwned],expected,change+' short-circuit guard');
    assert.equal(await dialogCount(),beforeBurst);
    assert.equal(await readCount(),1);
    cases.push({label:change+' owner transition before execution rejects queued confirm',result});
   }
   for(const [change,action] of [['childReturn','page-prev'],['overlayReturn','page-next']]){
    const trace=await page.evaluate(async([change,action])=>{
     window.__pageTrace=[];
     try{
      const result=await window.__queuedWake(change,action);
      return {result,rows:window.__pageTrace};
     }finally{delete window.__pageTrace;}
    },[change,action]);
    const link={schema:1,session:'1:1',sequence:trace.result.receipts[0]};
    assert.equal(trace.result.pending,0);
    assert.deepEqual(trace.rows.map(d=>[d.action,d.stage,d.uiActionLink,d.testMode]),
     [[action,'entry-pass',link,false],[action,'exec-drop',link,false]]);
    assert.equal(trace.rows[1].entryGate,'input-owner-changed');
    assert(!Object.hasOwn(trace.rows[1],'execGuard'));
    cases.push({label:action+' owner change preserves linked entry and drop evidence',link});
   }
   const transitions=[];
   for(const change of ['childReturn','overlayReturn']){
    await replaceButton.evaluate(el=>window.__focusElement(el));
    const result=await page.evaluate(change=>window.__queuedWake(change),change);
    const stayed=await replaceButton.evaluate(el=>el===document.activeElement);
    transitions.push({change,stayed,drop:result.drop,reason:result.reason,linked:result.link===result.receipts[0],pending:result.pending});
   }
   assert.deepEqual(transitions,['childReturn','overlayReturn'].map(change=>({
    change,stayed:true,drop:'exec-drop',reason:'input-owner-changed',linked:true,pending:0
   })));
   cases.push({label:'temporary child and overlay ownership invalidate queued navigation',transitions});
   const repeat=await page.evaluate(()=>window.__queuedWake('repeatReturn'));
   assert.equal(repeat.drop,null);
   assert(await pictureDropdown.evaluate(el=>el===document.activeElement),'unchanged owner notifications preserve queued navigation');
   await send(page,'nav-right');
   assert(await replaceButton.evaluate(el=>el===document.activeElement),'new navigation remains available');
   cases.push({label:'duplicate ownership notifications do not cancel current navigation'});
   const burst=await page.evaluate(async()=>{
    window.__captureDrops=[];
    const result=await window.__queuedWake();
    const drops=window.__captureDrops;delete window.__captureDrops;
    return {...result,drops};
   });
   assert.equal(burst.pending,0);assert.equal(burst.receipts.length,3);
   assert.deepEqual(burst.drops,burst.receipts.map(id=>['exec-drop','power-scope-changed',id]));
   assert.equal(await dialogCount(),beforeBurst,'previous wake queued confirmations must not open picker');
   assert.equal(await readCount(),1);
   cases.push({label:'three admitted confirmations retired at execution after wake',burst});
   const beforeLate=await page.evaluate(()=>window.__fixture.calls.filter(c=>c[0]==='prefs').length);
   await replaceButton.evaluate(el=>window.__focusElement(el));
   const changed=await page.evaluate(()=>window.__queuedWake('notification'));
   assert.deepEqual([changed.pending,changed.drop,changed.reason,changed.link],[0,'exec-drop','power-scope-changed',changed.receipts[0]]);
   assert.equal(await dialogCount(),beforeBurst);
   cases.push({label:'same-generation notification invalidates queued confirm',changed});
   const readmit=await page.evaluate(()=>window.__queuedWake('readmit'));
   assert.deepEqual([readmit.pending,readmit.drop,readmit.reason,readmit.link],[0,'exec-drop','power-scope-changed',readmit.receipts[0]]);
   assert.equal(await dialogCount(),beforeBurst);
   assert.equal(await readCount(),1);
   assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c[0]==='prefs').length),beforeLate);
   cases.push({label:'same wake write admission revoked then restored before execution rejects queued input',readmit});
   const progress=await page.evaluate(()=>window.__queuedWake('publication'));
   assert.equal(progress.pending,0);assert.equal(progress.drop,null);
   const freshId=progress.receipts[0];
   cases.push({label:'same-wake publication advance preserves queued confirm',progress});
   await page.waitForFunction(()=>!!window.__fixture.resolvePicture);
   const replay=await page.evaluate(async id=>{
    window.__lastDrop=null;
    await window.__send('confirm',window.__fixture.power,id);
    return [window.__lastDrop?.stage,window.__lastDrop?.uiActionLink?.sequence];
   },freshId);
   assert.deepEqual(replay,['exec-dedup',freshId]);
   assert.equal(await dialogCount(),beforeBurst+1);
   cases.push({label:'fresh confirm accepted once after wake; duplicate sequence rejected',freshId});
   await page.evaluate(()=>{window.__fixture.latePicture=window.__fixture.resolvePicture;window.__priorPower=window.__fixture.power;window.__nextPicturePower();});
   assert.equal(await replaceButton.isEnabled(),true,'merged Ready releases the old picker');
   await replaceButton.evaluate(el=>window.__focusElement(el));
   const dialogs=await dialogCount();
   const drops=await page.evaluate(async()=>{
    const current=window.__fixture.power,prior=window.__priorPower;
    const results=[];
    for(const p of [prior,{...current,generation:prior.generation},{...current,suspendSerial:prior.suspendSerial},
                     {...current,observedNotificationSequence:prior.observedNotificationSequence},
                     {...current,publicationRevision:current.publicationRevision+1}]){
     window.__lastDrop=null;await window.__send('confirm',p);
     const d=window.__lastDrop;
     results.push([d?.stage,d?.entryGate,d?.uiActionLink?.sequence]);
    }
    return results;
   });
   assert.equal(new Set(drops.map(d=>d[2])).size,5);
   assert(drops.every(([stage,reason,id])=>stage==='entry-drop'&&reason==='power-scope-changed'&&Number.isSafeInteger(id)));
   assert.equal(await dialogCount(),dialogs,'old power actions cannot reopen the picker');
   await send(page,'confirm');
   await page.waitForFunction(()=>window.__fixture.resolvePicture!==window.__fixture.latePicture);
   assert.equal(await dialogCount(),dialogs+1);
   cases.push({label:'five invalid power stamps rejected, fresh confirm opens exactly one picker',drops});
   await page.evaluate(async p=>{window.__fixture.latePicture(p);await new Promise(requestAnimationFrame);},fixtureImage);
   assert.equal(await readCount(),1,'late old path must not read the image');
   assert.equal(await page.evaluate(()=>window.__fixture.calls.filter(c=>c[0]==='prefs').length),beforeLate,'late old path must not save settings');
   assert.equal(await replaceButton.count(),0,'late old reply must leave the new picker busy');
   await page.evaluate(()=>window.__fixture.resolvePicture(null));
   await replaceButton.waitFor();
   assert.equal(await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlayImage),imported);
   cases.push({label:'merged Ready releases old image picker, rejects its late file and retains the current picker'});
  }
  if(width===1920){
   // Above the native pipe cap: two bounded reads, then the existing alpha importer.
   const padded=Buffer.alloc(7*1024*1024);Buffer.from(png,'base64').copy(padded);fs.writeFileSync(fixtureImage,padded);const before=await readCount();await replaceButton.evaluate(el=>window.__focusElement(el));await send(page,'confirm');await page.waitForFunction(()=>!!window.__fixture.resolvePicture);await page.evaluate(p=>window.__fixture.resolvePicture(p),fixtureImage);await page.waitForFunction(()=>document.querySelector('.monitor-underlay-actions .action-btn')?.textContent==='选择图片');assert.equal(await readCount(),before+2);assert.equal(await page.locator('.monitor-underlay-error').count(),0);assert.equal(await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlayImage),imported);cases.push({label:'7 MiB PNG reads in two bounded chunks below the native 8 MiB pipe cap; image normalization is unchanged'});
  }
  // An invalid replacement is reported while preserving the last working image.
  const readsBeforeInvalid=await readCount();fs.writeFileSync(fixtureImage,'invalid-image');await replaceButton.evaluate(el=>window.__focusElement(el));await send(page,'confirm');await page.waitForFunction(()=>!!window.__fixture.resolvePicture);await page.evaluate(p=>window.__fixture.resolvePicture(p),fixtureImage);await page.waitForFunction(()=>document.querySelector('.monitor-underlay-error')?.textContent.includes('PNG'));assert.equal(await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlayImage),imported);assert.equal(await readCount(),readsBeforeInvalid+1);
  await pictureDropdown.evaluate(el=>window.__focusElement(el));await send(page,'confirm');for(let step=0;step<4;step++)await send(page,'nav-up');await send(page,'confirm');await page.waitForFunction(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlay==='none');cases.push({label:width+' unified controller opens custom picker and replacement button; real bounded Windows file read with CJK/quote/dollar path; cancellation, duplicate A and invalid replacement preserve image'});
  if(underlayOnly) {for(const c of cases.slice(firstCase))c.baseViewport={width,height};await page.close();continue;}
  const imageTransparency=page.locator('input[aria-label="图片透明度"]');await imageTransparency.evaluate(el=>window.__focusElement(el));const oldOpacity=await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlayOpacity);await send(page,'confirm');await send(page,'nav-right');await send(page,'confirm');await page.waitForFunction(old=>window.__fixture.settings.rtss.monitorOutput.ymcc.underlayOpacity<old,oldOpacity);await send(page,'back');cases.push({label:width+' independent image transparency adjusted through unified controller'});
  await page.locator('[data-settings-section="fields"]').click();
  const ids={'简约':'simple','精简':'minimal','标准':'standard','详细':'detailed'};
  const preset=name=>page.locator('[data-data-preset="'+ids[name]+'"]');
  for(const [name,count]of [['简约',20],['精简',3],['标准',23],['详细',await page.evaluate(()=>Object.values(window.__presetFields('detailed')).filter(Boolean).length)]]) {
    await preset(name).click();
    await page.waitForFunction(n=>Object.values(window.__fixture.settings.rtss.monitorOutput.ymcc.fields).filter(Boolean).length===n,count);
    const fields=await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.fields);
    assert.deepEqual(fields,await page.evaluate(id=>window.__presetFields(id),ids[name]));
    assert.equal(fields.cpuVoltage,name==='标准'||name==='详细');assert.equal(fields.gpuVoltage,name==='详细');
    assert(await preset(name).evaluate(el=>el.getAttribute('aria-pressed')==='true'));
    cases.push({label:width+' preset '+name,count});
  }
  await preset('标准').click();await page.waitForFunction(()=>Object.values(window.__fixture.settings.rtss.monitorOutput.ymcc.fields).filter(Boolean).length===23);
  const voltage=page.locator('[data-metric-group="CPU"] [role="switch"][data-field="cpuVoltage"]');
  assert.equal(await voltage.getAttribute('aria-checked'),'true');await voltage.click();
  await page.waitForFunction(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.fields.cpuVoltage===false);
  assert(!(await preset('详细').evaluate(el=>el.getAttribute('aria-pressed')==='true')));
  cases.push({label:width+' individual override keeps custom choice'});
  const beforeReset=await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymccTemplateResets?.B??0);
  const reset=page.locator('.monitor-fields-reset');assert.equal(await reset.count(),1);await reset.click();
  await page.waitForFunction(old=>{const p=window.__fixture.settings.rtss.monitorOutput;
   return p.ymccTemplate==='B'&&p.ymccTemplateResets?.B>old&&p.ymcc.dataPreset==='minimal'&&p.ymcc.layout==='capsule';
  },beforeReset,{timeout:4000});
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.fields),await page.evaluate(()=>window.__presetFields('minimal')));
  cases.push({label:width+' custom fields reset to template B defaults'});
  await preset('标准').click();await page.waitForFunction(()=>Object.values(window.__fixture.settings.rtss.monitorOutput.ymcc.fields).filter(Boolean).length===23);

  await traverse(page,width+' template B fields');
  const metric=page.locator('.monitor-scale-editor .dd-trigger');
  await metric.evaluate(el=>window.__focusElement(el));
  const stacked=await metric.evaluate(el=>el.getBoundingClientRect().bottom<=el.closest('.monitor-scale-editor').querySelector('.slider').getBoundingClientRect().top);
  await send(page,stacked?'nav-down':'nav-right');
  assert(await page.evaluate(()=>document.activeElement.matches('.monitor-scale-editor input[type=range]')),width+' value multiplier reachable from metric dropdown');
  cases.push({label:width+' metric dropdown to value scale',stacked});
  const toggle=page.getByRole('switch',{name:'弹出提示',exact:true});await toggle.focus();const toggleState=toggle;const prior=await toggleState.getAttribute('aria-checked');await send(page,'confirm');await page.waitForFunction(()=>!document.querySelector('.output-card button:disabled'));assert.notEqual(await toggleState.getAttribute('aria-checked'),prior);await send(page,'confirm');await page.waitForFunction(()=>!document.querySelector('.output-card button:disabled'));
  await page.locator('[data-settings-section="appearance"]').click();
  const scale=page.locator('input[aria-label="监控整体大小"]');await scale.focus();const old=Number(await scale.inputValue());await send(page,'confirm');await send(page,'nav-right');await send(page,'confirm');assert(Number(await scale.inputValue())>old);await send(page,'back');
  await traverse(page,width+' appearance with refinements');
  assert.equal(await page.locator('[data-settings-section]').count(),2);
  // Earlier pointer clicks leave a pointer over changing popup geometry. Park it
  // outside the monitor before exercising an exclusively controller-driven path.
  await page.mouse.move(0,0);
  const beforeStyles=await page.evaluate(()=>structuredClone(window.__fixture.settings.rtss.monitorOutput.ymcc.fields));
  for(const layout of ['singleRow','capsule','evaWide','cyberWide','verticalLedger','evaTall','cyberTall']){
    const trigger=page.locator('.dd-trigger[aria-label="监控样式"]');await trigger.scrollIntoViewIfNeeded();await trigger.evaluate(el=>window.__focusElement(el));
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await send(page,'confirm');assert.equal(await page.getByRole('option').count(),7);await page.waitForTimeout(50);await send(page,layout==='singleRow'?'nav-up':'nav-down');await page.waitForTimeout(50);await send(page,'confirm');
    await page.waitForFunction(l=>window.__fixture.settings.rtss.monitorOutput.ymcc.layout===l,layout,{timeout:3000}).catch(async e=>{console.error({width,target:layout,state:await page.evaluate(()=>({saved:window.__fixture.settings.rtss.monitorOutput.ymcc.layout,active:document.activeElement?.outerHTML,highlight:document.querySelector('[data-hl=true]')?.outerHTML}))});throw e});assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput.ymcc.fields),beforeStyles);
  }cases.push({label:width+' unified controller selects all seven current templates in order, including scrolled dropdown options, without changing standard fields'});
  // Current editor no longer has the legacy output selector. Load both saved modes independently.
  assert.equal(await page.locator('.output-card .seg-btn').count(),0);
  await traverse(page,width+' custom HUD');
  assert.equal(await page.locator('.monitor-live-title').count(),1);
  assert.equal(await page.locator('.monitor-crosshair-choice').count(),1);
  const saved=await page.evaluate(()=>window.__fixture.settings.rtss.monitorOutput);
  assert.equal(saved.output,'ymcc');assert.equal(saved.ymccCarrier,'desktop');
  for(const name of ['监控承载','Steam全屏内置监控','Steam 原生','性能详情等级'])assert.equal(await page.getByLabel(name,{exact:true}).count(),0);
  const rtss=await browser.newPage({viewport:page.viewportSize()});
  rtss.on('pageerror',e=>errors.push(String(e)));rtss.setDefaultTimeout(5000);
  await rtss.goto(page.url()+'?rtss');await rtss.waitForSelector('.mhome .box .seg-btn');
  const modes=rtss.locator('.mhome .box .seg-btn');
  assert.deepEqual(await modes.allTextContents(),['自定义监控','RTSS复古','SteamOS横板']);
  assert.equal(await rtss.locator('.mhome .box .seg-btn.active').textContent(),'RTSS复古');
  for(const [index,layout] of [[2,'steamOs'],[0,'capsule'],[1,'rtssClassic']]){
   await modes.nth(index).evaluate(el=>window.__focusElement(el));await send(rtss,'confirm');
   await rtss.waitForFunction(l=>window.__fixture.settings.rtss.monitorOutput.ymcc?.layout===l,layout);
  }
  assert.equal(await modes.count(),3);
  await traverse(rtss,width+' migrated RTSS overview');
  await rtss.close();
  for(const c of cases.slice(firstCase))c.baseViewport={width,height};
  await page.screenshot({path:path.join(out,width+'x'+height+'-steam-controller.png'),fullPage:true});await page.close();
 }
 assert.deepEqual(errors,[]);const result={ok:true,cases,errors,scope:'production renderer/gamepad native-event entry in an isolated browser with mocked dialogs/outputs and real task-only Windows image reads; not physical controller/battery/game acceptance'};fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
}
