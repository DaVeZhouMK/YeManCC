// Real controller page/card in Chromium; native, storage and recording mocked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
const featureStatusOnly=process.argv.includes('--feature-status-only');
const root=process.cwd(),req=createRequire(path.join(root,'package.json'));
const {build}=req('esbuild'),{parse,compileScript,compileStyle}=req('vue/compiler-sfc');
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
await withBrowserFixtureOutput(process.env.YMCC_UI_BROWSER_OUT, async out => {
const {launchBootBrowser,workspaceChromium}=await import('./boot_modes_fixture/harness.mjs');
const styles=[];
const mocks={
  'power-ipc':`export function on(){return ()=>{}}
    export async function invoke(name){
      if(name!=='power.lifecycle')throw Error('Unexpected power command '+name);
      return {known:true,phase:'ready',generation:3,suspendSerial:2,observedNotificationSequence:10,publicationRevision:10,hardwareWritesAllowed:true,inputReady:true,resumeReady:true};
    }`,
  '@/bridge/steamDeckMouse':`export const STEAM_DECK_MOUSE_DEFAULT=100;const get=()=>window.__fixture.mouseState??={ok:true,available:true,percent:100,pending:false,steamRunning:true};export async function steamDeckMouseGet(){return structuredClone(get())};export async function steamDeckMouseSet(percent){const f=window.__fixture;f.mouseWrites=(f.mouseWrites||0)+1;(f.mouseTargets??=[]).push(percent);if(f.mouseDelay)await new Promise(r=>setTimeout(r,f.mouseDelay));f.mouseState=f.mouseLive?{...get(),percent,pending:false,liveAvailable:true,appliedLive:true}:{...get(),pending:true,desiredPercent:percent};return structuredClone(f.mouseState)};export function steamDeckMouseMessage(){return '布局不可用'}`,
  '@/bridge/yeman':`export async function oemKeysGet(){return {familyId:'unknown',supported:false,keys:[]}};export async function summonGet(){return structuredClone(window.__fixture.gamepad)}; export async function summonSet(p){window.__fixture.nativeWrites++;Object.assign(window.__fixture.gamepad,p);return summonGet()}`,
  '@/bridge/gameproc':`export async function closeJoyxoffIfRunning(){}; export async function getGameInputRedistState(){return {mouseInterfaceAvailable:true}};export async function installGameInputRedist(){};export async function setMouseBackend(backend){return {ok:true,backend,on:true}};export async function getMouseModeState(){const f=window.__fixture;return {ok:true,mode:'auto',stateKnown:true,on:true,provider:f.deck?'steam':'ymcc',backend:'joyxoff',sequence:++f.mouseSeq,controlAllowed:true}};export async function setMouseModePolicy(){throw Error('Unexpected mouse policy write in controller fixture')}`,
  '@/bridge/settingsRepository':`import {evaluateInputCasWrite} from ${JSON.stringify(path.join(root,'src/bridge/settingsRepository.ts'))};export function onInputSettingsChanged(){return ()=>{}};export class VirtualStartProtectionActive extends Error{};export async function mergeSettings(){throw new Error('Unexpected settings merge in this fixture')};export async function loadSettings(){return structuredClone(window.__fixture.settings)};export async function compareAndSwapInputSettings(revision,patch){const f=window.__fixture;f.writes++;const r=evaluateInputCasWrite(f.settings.input,revision,patch,true);if(r.ok)f.settings.input=r.value;return r}`,
  '@/bridge/gameInputOverride':`export function getGameInputOverrideState(){return {locked:false,identity:''}};export function subscribeGameInputOverrideState(cb){cb(getGameInputOverrideState());return ()=>{}}`,
  '@/bridge/ipc':`export function setGyroTelemetryInterest(){};export function on(name,cb){const events=window.__fixture.events??={};events[name]=cb;return ()=>{if(events[name]===cb)delete events[name]}};export function isNativeRuntime(){return false};export async function invoke(name){if(name==='oem.keys.status'){window.__fixture.statusQueries=(window.__fixture.statusQueries||0)+1;return structuredClone(window.__fixture.oemUsage||{})};return {}}`,
  '@/bridge/api':`export const fs={},settingsStore={},shell={open:async()=>{}},dialog={openFile:async()=>{throw Error('Unexpected file dialog in controller fixture')}},keyboard={open:async()=>{throw Error('Unexpected OS keyboard in controller fixture')}}`,
  '@/gamepad/focus':`export function focusGamepadElement(node){node?.focus()};export function getGamepadPopupPlacement(){return {style:{},above:false}}`,
  '@/components/ControllerFeedbackCapabilitiesCard.vue':`export default {render(){return null}}`,
  '@/views/ControllerShortcutEditorView.vue':`import {h} from 'vue';export default {emits:['close'],setup(_,ctx){return ()=>h('section',{role:'dialog','aria-label':'editor fixture','data-editor-fixture':true},[h('button',{onClick:()=>ctx.emit('close')},'关闭编辑器')])}}`,
};
mocks['@/bridge/ipc']+=';export class IpcTimeoutError extends Error{}';
mocks['@/bridge/api']+=';export const windowApi={controllerEditorWidth:async()=>({ok:false})}';
mocks['@/bridge/settingsRepository']+=';export function getSettingsRecoveryState(){return {status:"ready",source:"main",persisted:true}}';
mocks['@/bridge/yeman']+=`
 import {readControllerShortcutRules,NATIVE_DEFAULT_SHORTCUTS} from '@/bridge/controllerShortcutRules';
 export async function syncSummonShortcutRules(container){
  const rows=readControllerShortcutRules(container);
  return summonSet(Object.fromEntries(NATIVE_DEFAULT_SHORTCUTS.map(({defaultKey})=>[defaultKey,
   rows.some(rule=>rule.origin==='native-default'&&rule.defaultKey===defaultKey&&rule.enabled)])));
 }`;
const result=await build({loader:{'.png':'dataurl','.svg':'dataurl'},stdin:{resolveDir:root,loader:'ts',contents:`
import {createApp} from 'vue';import Page from './src/views/ButtonMappingView.vue';
import {normalizeSettings} from './src/bridge/settingsRepository.ts';
import {normalizeOemInputUsage} from './src/bridge/controllerFeatureStatus.ts';
import {NATIVE_DEFAULT_SHORTCUTS,nativeDefaultRule,newControllerShortcutRule} from './src/bridge/controllerShortcutRules.ts';
const gamepad={enabled:true,mouseBackend:'joyxoff',...Object.fromEntries(NATIVE_DEFAULT_SHORTCUTS.map(d=>[d.defaultKey,true]))};
const custom={...newControllerShortcutRule('custom-oem','keyboard.numeric'),inputs:[{source:'oem',code:'m1'}],params:{key:'F8'}};
window.__fixture={gamepad,writes:0,nativeWrites:0,settings:normalizeSettings({input:{outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,oemRearMap:{m1:'left',m2:'right',unknown:'both'}},buttonMapping:{rules:{schemaVersion:2,shortcutRules:[...NATIVE_DEFAULT_SHORTCUTS.map(d=>nativeDefaultRule(d.defaultKey)),custom]}}}})};
import MouseCard from './src/components/ControllerShortcutsCard.vue';
import {ref,h} from 'vue';
const main=createApp(Page),instance=main.mount('#app');
window.__mountMouse=()=>{
  main.unmount();
  const f=window.__fixture;f.mouseSeq=0;f.deck=true;
  const persona=ref('steamdeck');
  window.__switchMouse=()=>{f.deck=false;persona.value='dualsense-edge'};
  createApp({render:()=>h(MouseCard,{mouseSettingsOnly:true,persona:persona.value,steamDeckActive:persona.value==='steamdeck'})}).mount('#app');
};window.__featureTest={instance,setUsage(raw){window.__fixture.oemUsage=structuredClone(raw);instance.oemUsage=normalizeOemInputUsage(raw)}};`},bundle:true,write:false,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'controller-ui-fixture',setup(b){
  b.onResolve({filter:/^\.\/ipc$/},args=>args.importer.endsWith('powerLifecycleState.ts')?{path:'power-ipc',namespace:'fixture'}:null);
  b.onResolve({filter:/.*/},args=>{if(args.path in mocks)return {path:args.path,namespace:'fixture'};
    if(args.path==='./api'&&args.importer.endsWith('settingsRepository.ts'))return {path:'@/bridge/api',namespace:'fixture'};});
  b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));
  b.onLoad({filter:/\.vue$/},args=>{
    let source=fs.readFileSync(args.path,'utf8');if(featureStatusOnly&&args.path.endsWith('ButtonMappingView.vue'))source=source.replace('</script>','defineExpose({applyInputSnapshot,oemUsage,observedOemKeys,physicalGyroSupported});\n</script>');
    const {descriptor,errors}=parse(source,{filename:args.path});assert.equal(errors.length,0);
    const id='data-v-'+createHash('sha256').update(args.path).digest('hex').slice(0,8);
    const compiled=compileScript(descriptor,{id,inlineTemplate:true});
    for(const style of descriptor.styles){const css=compileStyle({source:style.content,filename:args.path,id,scoped:style.scoped});assert.equal(css.errors.length,0);styles.push(css.code);}
    return {contents:compiled.content.replace('export default','const _component =')+`\n_component.__scopeId=${JSON.stringify(id)};export default _component;`,loader:'ts',resolveDir:path.dirname(args.path)};
  });
}}]});
const js=result.outputFiles[0].text;
const css=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\n'+styles.join('\n');
const html=`<!doctype html><meta charset="utf-8"><title>Controller UI isolated validation</title><style>${css}\nbody{background:var(--bg-solid);margin:0;padding:16px;}#app{max-width:760px;margin:0 auto;}[data-editor-fixture]{position:fixed;inset:20%;z-index:500;background:var(--bg-panel);padding:30px;border:1px solid var(--accent)}</style><main id="app"></main><script src="/fixture.js"></script>`;
const server=createServer((request,response)=>{response.setHeader('Content-Type',request.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');response.end(request.url==='/fixture.js'?js:html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const errors=[],cases=[],screenshots=[];let browser,session;
try{
  session=await launchBootBrowser(workspaceChromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
  browser=session.browser;
  const page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));
  for(const [width,height] of [[1280,720],[1280,800],[1920,1080],[580,800],[420,800]]){
    await page.setViewportSize({width,height});await page.goto('http://127.0.0.1:'+server.address().port);
    await page.waitForSelector('.shortcut-toggle');
    const layout=await page.evaluate(()=>{const title=document.querySelector('.shortcuts-card .card-title').getBoundingClientRect(),button=document.querySelector('.shortcut-editor-open').getBoundingClientRect(),head=document.querySelector('.shortcuts-card .card-head').getBoundingClientRect();
      return {title:{left:title.left,right:title.right,top:title.top,bottom:title.bottom},button:{left:button.left,right:button.right,top:button.top,bottom:button.bottom},head:{left:head.left,right:head.right},overflow:document.documentElement.scrollWidth>innerWidth,writes:window.__fixture.writes,editors:document.querySelectorAll('.shortcut-editor-open').length,duplicate:document.querySelectorAll('.rear-map-block,.editor-entry-card,.card-subtitle').length};});
    assert.equal(layout.editors,1);assert.equal(layout.duplicate,0);assert.equal(layout.writes,0);assert(!layout.overflow);
    assert(layout.button.left>layout.title.right);assert(Math.min(layout.title.bottom,layout.button.bottom)>Math.max(layout.title.top,layout.button.top));
    assert(layout.button.right<=layout.head.right+1);cases.push(`header inline/right/no overflow ${width}x${height}`);
    if(width===1280&&height===720){const p=path.join(out,'controller-shortcuts-1280x720.png');if(process.env.YMCC_UI_BROWSER_OUT){await page.screenshot({path:p,fullPage:true});screenshots.push(p);}}
  }
  if(featureStatusOnly){
    const raw={schemaVersion:1,familyId:'msi-claw',deviceClass:'HandheldCompanion.Devices.ClawCG3EM',supported:true,keys:[{keyId:'m1',label:'M1',backIndex:1,captureImplemented:true,physicalForm:'keyboard-vk'},{keyId:'m2',label:'M2',backIndex:2,captureImplemented:true,physicalForm:'keyboard-vk'},{keyId:'claw',label:'CLAW',backIndex:0,captureImplemented:true,triggerCapability:'click-only'}],runtime:{keyboardActive:true,rawKeyboardActive:false,msiWmiState:2,msiWmiCurrent:true,nativeRearAutomaticMapping:'held'}};
    const scenarios=[['MSI-native',raw,false,'disabled'],['ROG-native',{...raw,familyId:'asus-rog-ally-x',deviceClass:'HandheldCompanion.Devices.XboxROGAllyX',runtime:{rawKeyboardActive:true}},false,'disabled'],['SteamDeck',raw,true,'steamdeck'],['PS5',raw,true,'dualsense-edge'],['Xbox',raw,true,'elite']];
    let revision=100;
    for(const [width,height]of [[1280,720],[1280,800],[420,800]])for(const [name,usage,enabled,persona]of scenarios){
      await page.setViewportSize({width,height});await page.evaluate(({usage,enabled,persona,revision})=>{const t=window.__featureTest;t.setUsage(usage);t.instance.applyInputSnapshot({revision,outputTarget:{buttonMappingEnabled:enabled,persona,gyroEnabled:enabled}});},{usage,enabled,persona,revision:++revision});
      await page.waitForFunction(()=>document.querySelectorAll('.controller-channel').length===3);
      const layout=await page.locator('.controller-channel-list').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,buttons:[...el.querySelectorAll('button')].map(n=>({width:n.getBoundingClientRect().width,scroll:n.scrollWidth,client:n.clientWidth})),pageOverflow:document.documentElement.scrollWidth>innerWidth}));
      assert(!layout.pageOverflow&&layout.scroll<=layout.width+1);assert.equal(layout.buttons.length,3);assert(Math.max(...layout.buttons.map(x=>x.width))-Math.min(...layout.buttons.map(x=>x.width))<=1);assert(layout.buttons.every(x=>x.scroll<=x.client+1));
      const gyro=await page.locator('[data-feature=gyro] strong').innerText();assert.equal(gyro,enabled?'等待输入':'需虚拟手柄');
      const rear=await page.locator('[data-feature=back] strong').innerText();assert.equal(rear,'待按键确认');
      assert.equal(await page.locator('.controller-channel-detail').count(),0);
      const screenshot=path.join(out,'features-'+name+'-'+width+'x'+height+'.png');if(process.env.YMCC_UI_BROWSER_OUT){await page.screenshot({path:screenshot,fullPage:true});screenshots.push(screenshot);}cases.push('three equal compact feature controls '+name+' '+width+'x'+height);
    }
    await page.locator('[data-feature=back]').focus();await page.locator('[data-feature=back]').press('Enter');assert.equal(await page.locator('.controller-channel-detail').count(),1);assert.match(await page.locator('.controller-channel-detail').innerText(),/Xbox.*没有独立背键通道/);await page.locator('[data-feature=back]').press('Enter');assert.equal(await page.locator('.controller-channel-detail').count(),0);
    assert.equal(await page.evaluate(()=>window.__fixture.writes),0);assert.equal(await page.evaluate(()=>window.__fixture.nativeWrites),0);cases.push('keyboard expandable detail, no actual settings or native writes');
    for(const height of [720,800]){
      await page.setViewportSize({width:1280,height});
      await page.evaluate(raw=>{
        window.__featureTest.setUsage({...raw,runtime:{...raw.runtime,keyboardActive:false,msiWmiState:3,msiWmiCurrent:false}});
        window.__fixture.oemUsage=structuredClone(raw);
      },raw);
      assert.equal(await page.locator('[data-feature=dedicated] strong').innerText(),'采集受阻');
      const queries=await page.evaluate(()=>window.__fixture.statusQueries||0);
      await page.locator('[data-feature=dedicated]').click();
      await page.waitForFunction(()=>document.querySelector('[data-feature=dedicated] strong')?.textContent==='待按键确认');
      assert.equal(await page.evaluate(()=>window.__fixture.statusQueries),queries+1);
      assert.match(await page.locator('.controller-channel-detail').innerText(),/最近一次查询/);
      assert(!(await page.locator('.controller-channel-detail').innerText()).includes('WMI事件订阅失败'));
      await page.locator('[data-feature=dedicated]').click();
      await page.locator('[data-feature=gyro]').click();
      assert.equal(await page.evaluate(()=>window.__fixture.statusQueries),queries+1,'close and gyro inspection never query OEM or sensors');
      await page.locator('[data-feature=gyro]').click();
      cases.push('opening key explanation refreshes failed source snapshot without gyro query '+height);
    }
  }else{
  await page.evaluate(()=>window.__mountMouse());
  const range=page.getByRole('slider',{name:'SteamDeck鼠标灵敏度'});
  assert.equal(await range.count(),1);assert.equal(await range.getAttribute('min'),'1');assert.equal(await range.getAttribute('max'),'300');assert.equal(await range.inputValue(),'100');
  assert.equal(await range.getAttribute('step'),'any');assert.equal(await page.locator('.sensitivity-footer').count(),0);
  assert.equal(await page.getByRole('button',{name:'恢复100%',exact:true}).count(),0);
  assert(!(await page.locator('.steamdeck-mouse-bubble').textContent()).includes('默认100%'));
  cases.push('range/default/readback unchanged; removed footer and reset button');
  const backend=page.locator('.mouse-backend-buttons button');assert.deepEqual(await backend.allTextContents(),['YMCC 鼠标','JoyXoff','SteamDeck']);
  assert.equal(await backend.nth(2).isDisabled(),true);await backend.nth(2).evaluate(n=>n.focus());assert.equal(await backend.nth(2).evaluate(n=>n===document.activeElement),false);
  cases.push('exactly three backends YMCC/JoyXoff/SteamDeck mouse; SteamDeck indicator remains disabled and unfocusable');
  await range.evaluate(n=>{n.value='137';n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}));});await page.waitForFunction(()=>window.__fixture.mouseWrites===1);
  assert.equal(await page.locator('.sensitivity-hint').textContent(),'已排队135% 重新启动Steam后应用');assert.equal(await range.inputValue(),'135');assert.equal(await page.evaluate(()=>window.__fixture.writes),0);
  await range.evaluate(n=>{n.value='100';n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}));});await page.waitForFunction(()=>window.__fixture.mouseWrites===2);assert.equal(await range.inputValue(),'100');
  assert.equal(await page.locator('.sensitivity-hint').textContent(),'已排队100% 重新启动Steam后应用');
  cases.push('real slider snaps user changes to 5% grid and uses exact shortened queued text');
  await page.evaluate(()=>{const f=window.__fixture;f.mouseLive=true;f.mouseState={ok:true,available:true,percent:100,pending:false,steamRunning:true,liveAvailable:true};f.events['steamDeckMouse.updated'](f.mouseState);});
  await range.evaluate(n=>{for(const value of ['119','130','137']){n.value=value;n.dispatchEvent(new Event('input',{bubbles:true}));}});
  await page.waitForFunction(()=>window.__fixture.mouseWrites===3);await page.waitForFunction(()=>window.__fixture.mouseState.appliedLive===true && !window.__fixture.mouseState.pending && !document.querySelector('.sensitivity-hint'));
  assert.equal(await range.inputValue(),'135');assert.deepEqual(await page.evaluate(()=>window.__fixture.mouseTargets),[135,100,135]);
  cases.push('realtime drag debounce sends only final value and distinguishes live save from queue');
  await page.evaluate(()=>{window.__fixture.mouseDelay=250;});
  await range.evaluate(n=>{n.value='200';n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}));});await page.waitForFunction(()=>window.__fixture.mouseWrites===4);assert.equal(await range.isDisabled(),false);
  await range.evaluate(n=>{for(const value of ['220','250']){n.value=value;n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}));}});
  await page.waitForFunction(()=>window.__fixture.mouseWrites===5&&window.__fixture.mouseState.percent===250);assert.equal(await range.inputValue(),'250');assert.deepEqual(await page.evaluate(()=>window.__fixture.mouseTargets),[135,100,135,200,250]);
  cases.push('realtime drag remains enabled during request and serializes latest value without old response rollback');
  await page.evaluate(()=>{window.__fixture.mouseDelay=0;});
  await range.press('ArrowRight');await page.waitForFunction(()=>window.__fixture.mouseWrites===6);assert.equal(await range.inputValue(),'255');
  await range.press('ArrowLeft');await page.waitForFunction(()=>window.__fixture.mouseWrites===7);assert.equal(await range.inputValue(),'250');
  assert.deepEqual(await page.evaluate(()=>window.__fixture.mouseTargets.slice(-2)),[255,250]);
  cases.push('actual keyboard interaction moves exactly 5% each direction');
  await page.evaluate(()=>{const f=window.__fixture;f.mouseState={...f.mouseState,percent:137,pending:false};f.events['steamDeckMouse.updated'](f.mouseState);});
  assert.equal(await range.inputValue(),'137');await page.waitForTimeout(230);assert.equal(await page.evaluate(()=>window.__fixture.mouseWrites),7);
  await range.press('ArrowRight');await page.waitForFunction(()=>window.__fixture.mouseWrites===8);assert.equal(await range.inputValue(),'140');
  cases.push('existing 137% displays unchanged and only snaps on explicit user action');
  await range.evaluate(n=>{n.value='1';n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}));});await page.waitForFunction(()=>window.__fixture.mouseWrites===9);assert.equal(await range.inputValue(),'1');
  await range.evaluate(n=>{n.value='300';n.dispatchEvent(new Event('input',{bubbles:true}));n.dispatchEvent(new Event('change',{bubbles:true}));});await page.waitForFunction(()=>window.__fixture.mouseWrites===10);assert.equal(await range.inputValue(),'300');
  assert.deepEqual(await page.evaluate(()=>window.__fixture.mouseTargets.slice(-2)),[1,300]);
  cases.push('range endpoints 1% and 300% stay selectable with 5% grid');
  await page.reload();await page.waitForSelector('.shortcut-toggle');
  const open=page.locator('.shortcut-editor-open');await open.focus();assert.equal(await open.evaluate(n=>n===document.activeElement),true);
  await open.press('Enter');await page.waitForSelector('[data-editor-fixture]');assert.equal(await page.locator('[data-editor-fixture]').count(),1);
  assert.equal(await page.evaluate(()=>window.__fixture.writes),0);cases.push('merged entry keyboard focus/confirm opens exactly one editor with no save');
  await page.getByRole('button',{name:'关闭编辑器',exact:true}).click();await page.waitForSelector('[data-editor-fixture]',{state:'detached'});cases.push('existing parent close wiring removes editor');
  const before=await page.evaluate(()=>JSON.stringify(window.__fixture.settings.input.outputTarget.oemRearMap));
  await page.locator('.shortcut-toggle').first().click();await page.waitForFunction(()=>window.__fixture.nativeWrites===1);
  assert.equal(await page.evaluate(()=>window.__fixture.writes),1);assert.equal(await page.evaluate(()=>JSON.stringify(window.__fixture.settings.input.outputTarget.oemRearMap)),before);
  assert(!(await page.locator('.status-line').textContent()).includes('保存失败'));cases.push('real browser mixed custom/default save succeeds and retains OEM map');
  await page.reload();await page.waitForSelector('.shortcut-toggle');
  await page.evaluate(()=>window.__mountMouse());await page.waitForSelector('.steamdeck-mouse-bubble');await page.evaluate(()=>window.__switchMouse());await page.waitForSelector('.steamdeck-mouse-bubble',{state:'detached'});
  assert.equal(await page.locator('.mouse-backend-buttons button').nth(1).isDisabled(),false);
  assert.equal(await page.locator('.mouse-backend-buttons button').nth(2).isDisabled(),true);
  cases.push('switching away hides SteamDeck slider and restores non-Steam backend selection');
  }
  assert.deepEqual(errors,[]);
  const report={suite:'Controller shortcut UI browser',passed:cases.length,cases,screenshots,pageErrors:errors,scope:featureStatusOnly?'actual full controller page and three production status controls; existing memory IPC/storage boundaries; current-source UI-only input state; legacy mouse suite not selected; no hardware':'real Vue DOM and CSS, mocked native/storage and editor body; no hardware'};
  fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{try{await session?.close();}finally{await new Promise(resolve=>server.close(resolve));}}
});
