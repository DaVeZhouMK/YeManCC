import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.resolve(process.argv[2]);
const req=createRequire(path.join(root,'package.json'));
const {build}=req('esbuild'),{parse,compileScript,compileStyle}=req('vue/compiler-sfc');
const rt=process.env.YMCC_UI_BROWSER_MODULE_DIR||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=createRequire(path.join(rt,'fixture.cjs'))('playwright');
const styles=[],sources=new Map(),cases=[],availabilityCases=[],rangeCases=[],conflictCases=[],customCases=[],screenshotHashes={};
const hash=value=>createHash('sha256').update(value).digest('hex');
async function bound(file){const buf=await fs.readFile(file);const h=hash(buf);assert(!sources.has(file)||sources.get(file)===h,`changed: ${file}`);sources.set(file,h);return buf;}
const presetTool=path.resolve(process.argv[3]);
await bound(presetTool);
const presets=JSON.parse(execFileSync(presetTool,['--presets'],{encoding:'utf8'}));
const mock={
  '@/router':`export const ROUTES=[];`,
  '@/bridge/ipc':`export const isNativeRuntime=true;export const getLastGamepadState=()=>null;export const on=(name,fn)=>{const listener=e=>fn(e.detail);window.addEventListener('fixture:'+name,listener);return ()=>window.removeEventListener('fixture:'+name,listener);};export const emitNativeEvent=(name,value)=>{if(name==='keyFeedback.sound')window.sounds.push(value);};export const invoke=async(method,args)=>window.mock(method,args);`,
  '@/bridge/yeman':`export const summonGet=async()=>({mouseBackend:'ymcc'});export const oemKeysGet=async()=>({keys:[]});export const summonSet=async()=>({});export const syncSummonShortcutRules=summonGet;`,
  '@/bridge/api':`export const dialog={openFile:()=>window.mock('dialog.openFile')};export const keyboard={};export const windowApi={controllerEditorWidth:(owner,enabled,scale)=>window.mock('window.controllerEditorWidth',{owner,enabled,scale})};`,
  '@/bridge/gameproc':`export const getMouseModeState=async()=>window.mock('mouseMode.get');export const setMouseModePolicy=async mode=>window.mock('mouseMode.setPolicy',{mode});export const setMouseBackend=async backend=>window.mock('mouseMode.setBackend',{backend});`,
  '@/bridge/settingsRepository':`export const loadSettings=async()=>({});export const compareAndSwapInputSettings=async()=>({});export const getSettingsRecoveryState=()=>({status:'ready',persisted:true,source:'main'});`,
  '@/bridge/controllerShortcutStorage':`export function preserveControllerShortcutRecords(){}`,
  '@/bridge/bootModeSharedShortcuts':`export function globalShortcutContainer(){};export function effectiveShortcutContainer(){};export function hasModeShortcutOverride(){};export function hasStoredGlobalShortcuts(){}`,
  '@/components/GamepadVisualizer.vue':`export default {render(){return null}};`,
  '@/robust/frontendDiagnostics':`export function reportFrontendTrace(){};export function observeGamepadOverlaySessionEntry(){}`,
};
const result=await build({stdin:{resolveDir:root,loader:'ts',contents:`
  import {createApp,h,KeepAlive,nextTick,ref} from 'vue';import Card from '@/components/ControllerShortcutsCard.vue';import {startGamepad} from '@/gamepad/engine';
  import Sensitivity from '@/components/SteamDeckMouseSensitivity.vue';
  import {gamepadSerialPending} from '@/gamepad/serial';import {bindKeyFeedbackDocument} from '@/bridge/keyFeedback';
  import {getSharedPowerLifecycle,requestSharedPowerLifecycleReadyConfirmation,sharedPowerWriteScope} from '@/bridge/powerLifecycleState';
  import {controllerEditorBackgroundHoldKey} from '@/bridge/backgroundPolicy';
  import {acceptMouseModeState} from '@/bridge/mouseModeState';
  const presets=${JSON.stringify(presets)};let saved=structuredClone(presets[0]),sequence=0,inputSequence=0,mode='auto',backend='ymcc';
  const custom=presets.map((p,i)=>({...structuredClone(p),preset:i+2}));
  const profileState=()=>({profile:structuredClone(saved),presets,custom:structuredClone(custom)});
  const session='desktop-mouse-fixture';
  const persona=ref('disabled'),visible=ref(true);
  const state=()=>({ok:true,mode,backend,on:false,stateKnown:persona.value!=='steamdeck',controlAllowed:persona.value==='disabled',desktopVirtualBlocked:persona.value==='elite'||persona.value==='dualsense-edge',ymccAvailable:true,provider:persona.value==='steamdeck'?'steam':'ymcc',scene:'ymcc',sequence:++sequence});
  const MousePage={render:()=>h(KeepAlive,null,{default:()=>visible.value?h(Card,{mouseSettingsOnly:true,persona:persona.value,steamDeckActive:persona.value==='steamdeck'}):null})};
  window.setPersona=next=>{persona.value=next;};window.setVisible=next=>{visible.value=next;};
  window.publishBackendFixture=()=>acceptMouseModeState(state());
  let power={phase:'ready',known:true,generation:3,suspendSerial:2,observedNotificationSequence:10,publicationRevision:1,inputReady:true,hardwareWritesAllowed:true,notificationPending:false};
  window.publishPower=patch=>{
    power={...power,...patch};window.dispatchEvent(new CustomEvent('fixture:power.lifecycleChanged',{detail:power}));
  };
  window.advancePower=()=>window.publishPower({generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11});
  window.confirmPower=()=>new Promise(resolve=>requestSharedPowerLifecycleReadyConfirmation(resolve));
  window.profileReads=0;
  window.sensitivity={ok:true,available:true,percent:100};window.sensitivityWrites=[];window.sensitivityReads=0;
  window.sounds=[];window.writes=[];window.widths=[];window.backendCalls=[];window.availabilityReads=0;window.mock=async(name,args)=>{
    if(name==='power.lifecycle')return power;
    if(name==='steam.settings.get'){
      window.sensitivityReads++;
      if(window.holdSensitivityRead){
        window.holdSensitivityRead=false;
        await new Promise((resolve,reject)=>{window.finishSensitivityRead=ok=>{
          window.finishSensitivityRead=null;
          if(ok)resolve();else reject(Error('fixture sensitivity read lost'));
        };});
      }
      return {...window.sensitivity};
    }
    if(name==='steam.settings.set'){
      window.sensitivityWrites.push(args.mousePercent);
      if(window.holdSensitivity)await new Promise(resolve=>{window.releaseSensitivity=resolve;});
      return {...window.sensitivity,percent:args.mousePercent};
    }
    if(name==='window.controllerEditorWidth'){window.widths.push(args);return {ok:true};}
    if(name==='mouseMode.get'){
      window.availabilityReads++;
      if(window.holdModeRead){
        const snapshot=state();window.holdModeRead=false;
        await new Promise((resolve,reject)=>{window.releaseModeRead=(ok=true)=>{window.releaseModeRead=null;if(ok)resolve();else reject(Error('fixture mode read lost'));};});
        return snapshot;
      }
    }
    if(name==='mouseMode.profile.set'){
      const profile=structuredClone(args.profile),reply=window.profileReply;
      window.writes.push(profile);
      if(reply){await new Promise(resolve=>{window.releaseProfile=resolve;});window.releaseProfile=null;}
      if(reply==='denied')return {ok:false,error:'Fixture rejected profile save'};
      if(reply==='mismatch')return {ok:true,...profileState(),profile:{...profile,speed:saved.speed}};
      if(reply==='conflict')saved=custom[0]={...saved,preset:2,speed:140};
      if(JSON.stringify(args.expected)!==JSON.stringify(saved)||JSON.stringify(args.expectedCustom)!==JSON.stringify(custom))
        return {ok:false,reason:'desktop-mouse-profile-conflict',...profileState()};
      if(profile.preset>=2)custom[profile.preset-2]=profile;
      saved=profile;
    }
    if(name==='mouseMode.profile.get'){
      window.profileReads++;
      if(window.holdProfileRead){
        window.holdProfileRead=false;
        await new Promise((resolve,reject)=>{window.finishProfileRead=ok=>{
          window.finishProfileRead=null;
          if(ok)resolve();else reject(Error('fixture profile read lost'));
        };});
      }
    }
    if(name.startsWith('mouseMode.profile'))return {ok:true,...profileState()};
    if(name==='mouseMode.rules.get'){
      if(window.holdRulesRead){
        window.holdRulesRead=false;
        await new Promise((resolve,reject)=>{window.releaseRulesRead=()=>{window.releaseRulesRead=null;reject(Error('fixture rules read lost'));};});
      }
      return {ok:true,blacklist:[],whitelist:[]};
    }
    if(name==='mouseMode.get'&&window.denyModeRead)return {...state(),ok:false,error:'Fixture rejected mode read'};
    if(name==='mouseMode.rules.set'){
      (window.ruleWrites??=[]).push(args);
      if(window.holdRules)await new Promise(resolve=>{window.releaseRules=resolve;});
      return {ok:true,blacklist:[],whitelist:[],...args};
    }
    if(name==='dialog.openFile')return await new Promise(resolve=>{window.releaseFile=resolve;});
    if(name==='mouseMode.setPolicy'){
      (window.modeWrites??=[]).push(args.mode);
      if(window.holdMode){await new Promise(resolve=>{window.releaseMode=resolve;});return {...state(),mode:args.mode,policyChanged:true};}
      mode=args.mode;
    }
    if(name==='mouseMode.setBackend'){
      window.backendCalls.push(args.backend);
      const prior=state(),reply=window.backendReply;
      if(reply)await new Promise(resolve=>{window.releaseBackend=()=>{window.releaseBackend=null;resolve();};});
      if(reply==='denied')return {...prior,ok:false,error:'Fixture refused backend',fallbackRestored:true};
      if(reply==='timeout')throw Error('IPC command timed out: mouseMode.setBackend');
      if(reply==='mismatch')return prior;
      if(reply==='late-success')return {...state(),backend:args.backend};
      if(reply==='pending')return {...prior,pending:true};
      if(reply==='matching-pending'||reply==='unknown')return {...prior,backend:args.backend,pending:reply==='matching-pending',stateKnown:reply!=='unknown'};
      if(reply==='superseded')return {...prior,backend:args.backend};
      backend=args.backend;
    }
    return state();
  };
  const router={currentRoute:{value:{path:'/mouse'}},push:async()=>{window.navigated=true;}};
  bindKeyFeedbackDocument(session,{sound:true,volume:100,vibration:false,intensity:1});
  window.feedbackScope=()=>sharedPowerWriteScope(getSharedPowerLifecycle());
  window.editorHolds=0;
  startGamepad({router});const app=createApp(location.search==='?sensitivity'?Sensitivity:MousePage).provide(controllerEditorBackgroundHoldKey,()=>{
    window.editorHolds++;return ()=>{window.editorHolds--;};
  });app.mount('#app');
  window.unmountSensitivity=()=>app.unmount();
  window.pad=async(action,stamp)=>{
    window.sounds.length=0;
    window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq:++inputSequence,repeat:false,provenance:{session,keyFeedbackPower:stamp}}}));
    while(gamepadSerialPending())await new Promise(requestAnimationFrame);
    await nextTick();
    return window.sounds.slice();
  };
`},bundle:true,write:false,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'desktop-mouse-test',setup(b){
  b.onResolve({filter:/.*/},args=>{
    if(args.path in mock)return {path:args.path,namespace:'mock'};
    if(args.path.startsWith('.')&&path.isAbsolute(args.importer)){
      const target=path.resolve(path.dirname(args.importer),args.path).replace(/\.ts$/,'');
      const key='@/'+path.relative(path.join(root,'src'),target).replaceAll('\\','/');
      if(key in mock)return {path:key,namespace:'mock'};
    }
  });
  b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mock[args.path],loader:'ts'}));
  b.onLoad({filter:/\.(ts|json|svg|png)$/},async args=>{
    if(!args.path.startsWith(path.join(root,'src')+path.sep))return;
    const ext=path.extname(args.path).slice(1);return {contents:await bound(args.path),loader:ext==='svg'||ext==='png'?'dataurl':ext,resolveDir:path.dirname(args.path)};
  });
  b.onLoad({filter:/\.vue$/},async args=>{
    const {descriptor,errors}=parse((await bound(args.path)).toString('utf8'),{filename:args.path});assert.deepEqual(errors,[]);
    const id='data-v-'+hash(args.path).slice(0,8);
    const compiled=compileScript(descriptor,{id,inlineTemplate:true});
    for(const style of descriptor.styles){const css=compileStyle({source:style.content,filename:args.path,id,scoped:style.scoped});assert.deepEqual(css.errors,[]);styles.push(css.code);}
    return {contents:compiled.content.replace('export default','const _component =')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(args.path)};
  });
}}]});
await bound(fileURLToPath(import.meta.url));
const appStyles=(await Promise.all(['tokens.css','gamepad.css','integratedConsole.css'].map(file=>bound(path.join(root,'src/styles',file))))).join('\n');
const js=result.outputFiles[0].text;
const html=`<!doctype html><meta charset="utf-8"><style>${appStyles}\n${styles.join('\n')}\nbody{background:var(--bg-solid)}#app{width:370px;margin:25px}</style><main class="app-root"><div class="integrated-page-body" id="app" data-gp-scope="touch-mouse-page" data-gp-spatial="nearest"></div></main><script src=/fixture.js></script>`;
const server=createServer(async(req,res)=>{
  try{
    if(/^\/(?:desktop-mouse-glyphs\/[a-z_]+\.png|controller-diagrams\/xbox\.svg)$/.test(req.url)){
      res.setHeader('Content-Type',req.url.endsWith('.png')?'image/png':'image/svg+xml');res.end(await bound(path.join(root,'public',req.url)));return;
    }
    res.setHeader('Content-Type',req.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');res.end(req.url==='/fixture.js'?js:html);
  }catch(e){res.statusCode=500;res.end(String(e));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
await fs.mkdir(out,{recursive:true});
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  const retryOnly=process.argv.includes('--retry-only'),rangesOnly=process.argv.includes('--ranges-only');
  const sensitivityOnly=process.argv.includes('--sensitivity-only');
  const toolbarOnly=process.argv.includes('--toolbar-only');
  if(!toolbarOnly){
  const power=[3,2,10],sound=cue=>[{cue,document:'desktop-mouse-fixture',power}];
  if(!sensitivityOnly){
  if(!retryOnly&&!rangesOnly){
    const page=await browser.newPage({viewport:{width:1280,height:720},hasTouch:true});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const trigger=page.getByRole('button',{name:'编辑配置',exact:true});
    const modal=page.getByRole('dialog',{name:'编辑 YMCC 鼠标配置'});
    const save=modal.getByRole('button',{name:'保存配置'});
    const primary=modal.getByRole('button',{name:'主键层'}),secondary=modal.getByRole('button',{name:'次键层'});
    const a=modal.getByRole('button',{name:'A',exact:true}),view=modal.getByRole('button',{name:'视图',exact:true});
    const pad=action=>page.evaluate(action=>window.pad(action,[3,2,10]),action);
    const writes=()=>page.evaluate(()=>window.writes);
    await trigger.tap();await save.tap();await modal.waitFor({state:'detached'});
    assert.deepEqual(await writes(),[],'An unchanged built-in preset must never become custom');
    assert.equal(await page.getByRole('button',{name:'鼠标配置',exact:true}).innerText(),'JoyXoff 风格');
    const bindA=async action=>{
      await a.focus();await pad('confirm');
      const item=page.getByRole('option',{name:action,exact:true});
      await item.focus();await pad('confirm');
      await page.getByRole('listbox').waitFor({state:'detached'});
    };
    await trigger.tap();await bindA('鼠标中键');await secondary.tap();
    assert(await view.isDisabled());assert.equal(await view.innerText(),'切层键');
    await bindA('Tab');await modal.getByRole('button',{name:'取消',exact:true}).tap();
    await modal.waitFor({state:'detached'});
    assert.deepEqual(await writes(),[],'Abandoning two edited banks never saves');
    await trigger.tap();assert.equal(await a.innerText(),'鼠标左键');
    await secondary.tap();assert.equal(await a.innerText(),'Enter');await primary.tap();
    await bindA('鼠标中键');await secondary.tap();await bindA('Tab');await save.tap();
    await modal.waitFor({state:'detached'});
    const result=await writes();
    assert.deepEqual(result,[{...presets[0],preset:2,buttons:presets[0].buttons.map((n,i)=>i===0?3:n),
      alternate:presets[0].alternate.map((n,i)=>i===0?18:n)}],'Saving commits only the edited actions in their respective banks');
    await trigger.tap();assert.equal(await a.innerText(),'鼠标中键');
    await secondary.tap();assert.equal(await a.innerText(),'Tab');
    assert.deepEqual(errors,[]);await page.close();
    console.log('YMCC_MOUSE_BUTTON_EDIT=PASS');
  }
  if(!retryOnly&&!rangesOnly)for(const height of [720,800]){
    const page=await browser.newPage({viewport:{width:1280,height},hasTouch:true});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const trigger=page.getByRole('button',{name:'编辑配置',exact:true});
    const presetControl=page.getByRole('button',{name:'鼠标配置',exact:true});
    const colors=el=>{const s=getComputedStyle(el);return {background:s.backgroundColor,text:s.color};};
    await page.waitForFunction(()=>document.querySelector('[data-desktop-mouse-profile] > button:enabled'));
    assert.equal(await page.locator('.mouse-policy-modes + [role="status"]').count(),0,
      'ordinary mode has no redundant controller status row');
    const power=[3,2,10];
    await page.waitForFunction(stamp=>JSON.stringify(window.feedbackScope())===JSON.stringify(stamp),power);
    const defaultColors=await trigger.evaluate(colors);
    assert.deepEqual(defaultColors,await presetControl.evaluate(colors),'edit button uses the preset control palette');
    const setTheme=theme=>presetControl.evaluate(async(el,theme)=>{
      if(theme)document.documentElement.dataset.theme=theme;
      else delete document.documentElement.dataset.theme;
      void getComputedStyle(el).backgroundColor;
      await Promise.all(el.getAnimations().map(animation=>animation.finished));
    },theme);
    for(const theme of ['red-black','cyberpunk']){
      await setTheme(theme);
      const themedColors=await trigger.evaluate(colors);
      assert.notDeepEqual(themedColors,defaultColors,`${theme} changes the edit button palette`);
      assert.deepEqual(themedColors,await presetControl.evaluate(colors),`edit button follows ${theme}`);
    }
    await setTheme(null);
    await trigger.hover();
    assert.notEqual((await trigger.evaluate(colors)).background,defaultColors.background,'hover uses the accent surface');
    await page.mouse.move(0,0);
    await page.keyboard.press('Tab');
    await trigger.focus();
    assert.deepEqual(await trigger.evaluate(colors),defaultColors,'focus keeps the themed fill');
    assert(await trigger.evaluate(el=>el.matches(':focus-visible')&&getComputedStyle(el).boxShadow!=='none'),'keyboard focus keeps the theme ring');
    if(height===800){
      const controlPng=await page.locator('.backend-bubble').screenshot({path:path.join(out,'mouse-profile-action.png')});
      screenshotHashes.profileAction=hash(controlPng);
    }
    const pad=(action,stamp=power)=>page.evaluate(({action,stamp})=>window.pad(action,stamp),{action,stamp});
    const sound=cue=>[{cue,document:'desktop-mouse-fixture',power}];
    const sounds=()=>page.evaluate(()=>window.sounds);
    const clear=()=>page.evaluate(()=>{window.sounds.length=0;});
    const reply=value=>page.evaluate(value=>{window.profileReply=value;},value);
    const held=()=>page.waitForFunction(()=>typeof window.releaseProfile==='function');
    const release=()=>page.evaluate(()=>window.releaseProfile());
    const openSound=await pad('confirm');
    const modal=page.getByRole('dialog',{name:'编辑 YMCC 鼠标配置'});await modal.waitFor();
    await page.waitForFunction(()=>window.widths.some(w=>w.enabled&&w.scale===2));
    assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'取消');
    await pad('page-next');assert.equal(await page.evaluate(()=>window.navigated),undefined);
    await pad('nav-down');assert(await modal.evaluate(el=>el.contains(document.activeElement)));
    const primary=modal.getByRole('button',{name:'主键层'}),secondary=modal.getByRole('button',{name:'次键层'});
    await primary.focus();assert.deepEqual(await pad('nav-left'),[]);assert(await primary.evaluate(el=>el===document.activeElement));
    assert.deepEqual(await pad('nav-right'),sound('BasicNav'));assert(await secondary.evaluate(el=>el===document.activeElement));
    assert.deepEqual(await pad('confirm'),sound('InnerTabs'));assert.equal(await secondary.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await pad('confirm'),[],'Confirming the same layer is silent');
    await clear();await primary.tap();assert.deepEqual(await sounds(),sound('InnerTabs'));
    assert.equal(await primary.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await pad('nav-right'),sound('BasicNav'));
    assert.equal(await page.evaluate(()=>window.writes.length),0,'Layer changes are not configuration writes');
    await page.waitForFunction(()=>[...document.querySelectorAll('[data-gp-modal] img')].every(i=>i.complete&&i.naturalWidth>0));
    const png=await page.screenshot({path:path.join(out,`mouse-editor-1280x${height}.png`)});screenshotHashes[height]=hash(png);
    const a=modal.getByRole('button',{name:'A',exact:true});await a.focus();await pad('confirm');
    await page.getByRole('listbox').waitFor();
    assert.deepEqual(await pad('back'),sound('DefaultOk'),'The dropdown, not the editor, owns the first B');
    await page.getByRole('listbox').waitFor({state:'detached'});
    assert(await modal.isVisible());assert(await a.evaluate(el=>el===document.activeElement));
    await pad('confirm');
    await page.getByRole('listbox').waitFor();await pad('nav-down');await pad('confirm');
    await page.getByRole('listbox').waitFor({state:'detached'});
    const backSound=await pad('back');await modal.waitFor({state:'detached'});
    await page.waitForFunction(()=>window.widths.length===2&&!window.widths[1].enabled&&window.widths[1].owner===window.widths[0].owner);
    assert(await trigger.evaluate(el=>el===document.activeElement));assert.equal(await page.evaluate(()=>window.writes.length),0);
    assert.deepEqual(backSound,sound('HideModal'),'B closes the editor and returns focus with exactly one modal cue');
    assert.deepEqual(openSound,sound('ShowModal'),'A opens the editor with no generic confirmation cue');
    assert.deepEqual(await pad('confirm'),sound('ShowModal'));
    assert.deepEqual(await pad('back',[2,2,9]),[],'A stale B still closes, but cannot play the cue');
    await modal.waitFor({state:'detached'});
    assert(await trigger.evaluate(el=>el===document.activeElement));
    assert.equal(await page.evaluate(()=>window.writes.length),0);
    const returnButton=modal.getByRole('button',{name:'取消',exact:true});
    for(const dismiss of ['confirm','click','escape']){
      assert.deepEqual(await pad('confirm'),sound('ShowModal'));
      await returnButton.focus();
      if(dismiss==='confirm')assert.deepEqual(await pad('confirm'),sound('HideModal'));
      else{
        await page.evaluate(()=>{window.sounds.length=0;});
        if(dismiss==='click')await returnButton.click();
        else await page.keyboard.press('Escape');
        assert.deepEqual(await page.evaluate(()=>window.sounds),sound('HideModal'));
      }
      await modal.waitFor({state:'detached'});
      assert(await trigger.evaluate(el=>el===document.activeElement));
    }
    await page.evaluate(()=>{window.sounds.length=0;});
    await trigger.evaluate(el=>el.click());await modal.waitFor();
    assert.deepEqual(await page.evaluate(()=>window.sounds),[],'Programmatic opening must be silent');
    assert.deepEqual(await pad('back'),[],'A programmatically opened editor has no sound pair');
    await modal.waitFor({state:'detached'});
    await pad('confirm');await modal.waitFor();
    const speed=modal.getByRole('slider',{name:'指针速度'});await speed.focus();await pad('confirm');await pad('slider-increase');
    assert(Number(await speed.inputValue())>100);
    assert.deepEqual(await pad('back'),[],'The slider consumes B without closing the editor');assert(await modal.isVisible());
    assert.equal(await speed.inputValue(),'100');
    await pad('confirm');await pad('slider-increase');await pad('confirm');assert(Number(await speed.inputValue())>100);
    const save=modal.getByRole('button',{name:'保存配置'});
    const addCover=()=>page.evaluate(()=>{
      const cover=document.createElement('section');cover.id='mouse-action-cover';cover.dataset.gpModal='';
      cover.style.cssText='position:fixed;inset:0;z-index:1100';cover.tabIndex=0;document.body.append(cover);
    });
    const removeCover=()=>page.locator('#mouse-action-cover').evaluate(el=>el.remove());
    const writesBeforeCover=await page.evaluate(()=>window.writes.length);
    await save.focus();await addCover();await clear();await page.keyboard.press('Space');
    assert.equal(await page.evaluate(()=>window.writes.length),writesBeforeCover,'Covered Space cannot dispatch the old save');
    await returnButton.focus();await page.keyboard.press('Space');await page.keyboard.press('Escape');
    assert(await modal.isVisible(),'Covered Space and Escape cannot dismiss the editor');
    assert.deepEqual(await sounds(),[],'Covered actions yield no cue');
    await removeCover();
    await reply('accepted');await save.focus();
    assert.deepEqual(await pad('confirm'),[],'Saving a draft must wait for its Native receipt');
    await held();assert.deepEqual(await sounds(),[]);assert(await modal.isVisible());
    await release();await modal.waitFor({state:'detached'});assert.deepEqual(await sounds(),sound('DefaultOk'));
    assert.equal(await page.evaluate(()=>window.writes[0].preset),2);
    await presetControl.focus();assert.deepEqual(await pad('confirm'),sound('DefaultOk'));
    assert.deepEqual(await pad('nav-up'),sound('BasicNav'));
    assert.deepEqual(await pad('confirm'),[],'Selecting a preset does not confirm while the write is pending');
    await held();assert.equal(await presetControl.innerText(),'自定义 1');
    await release();await page.waitForFunction(()=>document.querySelector('[aria-label="鼠标配置"]:enabled')?.textContent.trim()==='Steam Deck');
    assert.deepEqual(await sounds(),sound('DefaultOk'));
    await page.waitForFunction(()=>window.writes.length===2&&window.writes[1].right===1);
    await presetControl.tap();await page.getByRole('option',{name:'Steam Deck',exact:true}).tap();
    await page.getByRole('listbox').waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.writes.length),2,'Confirming the existing preset is not a write');
    await reply('denied');await presetControl.tap();await clear();
    await page.getByRole('option',{name:'JoyXoff 风格'}).tap();await held();await release();
    await page.getByRole('alert').filter({hasText:'Fixture rejected profile save'}).waitFor();
    assert.equal(await presetControl.innerText(),'Steam Deck');assert.deepEqual(await sounds(),[]);
    await trigger.focus();await pad('confirm');await modal.waitFor();assert(await modal.getByRole('button',{name:'次键层'}).isDisabled());
    await modal.getByRole('button',{name:'主键层'}).focus();await pad('nav-right');
    assert(!(await modal.getByRole('button',{name:'次键层'}).evaluate(el=>el===document.activeElement)));
    await speed.focus();await pad('confirm');await pad('slider-increase');await pad('confirm');
    await reply('mismatch');await clear();await save.tap();await held();await release();
    await modal.getByRole('alert').waitFor();assert(await modal.isVisible());assert.deepEqual(await sounds(),[]);
    await reply('accepted');await save.focus();assert.deepEqual(await pad('confirm',[2,2,9]),[]);
    await held();await release();await modal.waitFor({state:'detached'});assert.deepEqual(await sounds(),[]);
    await trigger.focus();assert.deepEqual(await pad('confirm'),sound('ShowModal'));
    await save.focus();assert.deepEqual(await pad('confirm'),[],'Saving identical custom settings is silent');
    await modal.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>window.writes.length),5);
    await presetControl.tap();await clear();await page.getByRole('option',{name:'JoyXoff 风格'}).tap();await held();
    await page.evaluate(()=>{
      const cover=document.createElement('section');cover.id='fixture-cover';cover.dataset.gpModal='';
      cover.style.cssText='position:fixed;inset:0';document.body.append(cover);
    });
    await release();await page.waitForFunction(()=>document.querySelector('[aria-label="鼠标配置"]:enabled')?.textContent.trim()==='JoyXoff 风格');
    assert.deepEqual(await sounds(),[],'The preset can finish saving but cannot confirm behind a new modal');
    await page.locator('#fixture-cover').evaluate(el=>el.remove());
    await page.getByRole('button',{name:'关闭',exact:true}).click();await trigger.waitFor({state:'detached'});
    await page.getByRole('button',{name:'自动',exact:true}).click();await trigger.waitFor();
    const ymcc=page.getByRole('button',{name:'YMCC 鼠标',exact:true}),joy=page.getByRole('button',{name:'JoyXoff',exact:true});
    const setBackendReply=value=>page.evaluate(value=>{window.backendReply=value;},value);
    const heldBackend=()=>page.waitForFunction(()=>typeof window.releaseBackend==='function');
    const finishBackend=async()=>{
      await page.evaluate(()=>window.releaseBackend());
      await page.locator('.mouse-backend-buttons button:enabled').first().waitFor();
    };
    const backendCalls=()=>page.evaluate(()=>window.backendCalls.slice());
    const active=control=>control.evaluate(el=>el===document.activeElement);
    const selected=control=>control.evaluate(el=>el.classList.contains('active'));
    const closeNotice=page.getByRole('button',{name:'关闭提示',exact:true});
    await ymcc.focus();const sameSound=await pad('confirm');
    assert.deepEqual(await backendCalls(),[]);
    assert.deepEqual(await pad('nav-right'),sound('BasicNav'));assert.ok(await active(joy));
    await setBackendReply('accepted');
    const earlyA=await pad('confirm');
    await heldBackend();const pendingA=await sounds();assert.ok(await selected(ymcc));
    await finishBackend();assert.ok(await selected(joy));const settledA=await sounds();
    await trigger.waitFor({state:'detached'});
    await clear();await ymcc.tap();await heldBackend();const pendingTouch=await sounds();
    await finishBackend();assert.ok(await selected(ymcc));
    assert.deepEqual({sameSound,earlyA,pendingA,settledA,pendingTouch,settledTouch:await sounds()},
      {sameSound:[],earlyA:[],pendingA:[],settledA:sound('DefaultOk'),pendingTouch:[],settledTouch:sound('DefaultOk')});

    for(const result of ['pending','mismatch','superseded','denied','timeout']){
      await setBackendReply(result);await joy.focus();
      assert.deepEqual(await pad('confirm'),[]);await heldBackend();
      if(result==='superseded')await page.evaluate(()=>window.publishBackendFixture());
      await finishBackend();assert.ok(await selected(ymcc));
      assert.deepEqual(await sounds(),[],result+' must not confirm a backend switch');
      if(result==='denied'){
        await closeNotice.waitFor();await clear();await closeNotice.tap();
        assert.deepEqual(await sounds(),sound('DefaultOk'),'Touch acknowledgement owns a distinct cue');
        await closeNotice.waitFor({state:'detached'});
        assert.ok(await active(joy),'Closing the focused notice restores the rejected choice');
      }
    }
    await closeNotice.waitFor();await joy.focus();
    assert.deepEqual(await pad('nav-down'),sound('BasicNav'));assert.ok(await active(closeNotice));
    assert.deepEqual(await pad('back'),sound('DefaultOk'));await closeNotice.waitFor({state:'detached'});assert.ok(await active(joy));

    await setBackendReply('denied');assert.deepEqual(await pad('confirm'),[]);await heldBackend();await finishBackend();
    await closeNotice.focus();assert.deepEqual(await pad('confirm'),sound('DefaultOk'));await closeNotice.waitFor({state:'detached'});
    await setBackendReply('denied');await joy.focus();assert.deepEqual(await pad('confirm'),[]);await heldBackend();await finishBackend();
    await closeNotice.focus();assert.deepEqual(await pad('back',[2,2,9]),[]);await closeNotice.waitFor({state:'detached'});
    await setBackendReply('accepted');await joy.focus();assert.deepEqual(await pad('confirm',[2,2,9]),[]);await heldBackend();await finishBackend();
    assert.ok(await selected(joy));assert.deepEqual(await sounds(),[],'An old A may operate without borrowing sound');
    assert.deepEqual(await backendCalls(),['joyxoff','ymcc',...Array(8).fill('joyxoff')]);

    for(const result of ['matching-pending','unknown']){
      await setBackendReply(result);await ymcc.focus();assert.deepEqual(await pad('confirm'),[]);await heldBackend();
      await finishBackend();assert.ok(await selected(ymcc));assert.deepEqual(await sounds(),[],'Backend identity alone is not a settled confirmation');
      await setBackendReply('accepted');await joy.focus();assert.deepEqual(await pad('confirm'),[]);await heldBackend();
      await finishBackend();assert.ok(await selected(joy));assert.deepEqual(await sounds(),sound('DefaultOk'));
    }
    await ymcc.focus();assert.deepEqual(await pad('confirm'),[]);await heldBackend();
    await page.evaluate(()=>{
      window.dispatchEvent(new Event('ipc:window.hidden'));
      window.dispatchEvent(new Event('ipc:window.shown'));
    });
    await finishBackend();assert.ok(await selected(ymcc));assert.deepEqual(await sounds(),[],'Leaving the window retires a pending cue');
    assert.deepEqual((await backendCalls()).slice(10),['ymcc','joyxoff','ymcc','joyxoff','ymcc']);
    await trigger.click();await modal.waitFor();
    const originalSpeed=Number(await speed.inputValue());
    await speed.focus();await pad('confirm');await pad('slider-increase');await pad('confirm');
    assert.notEqual(Number(await speed.inputValue()),originalSpeed,'the interrupted save changes the draft');
    await reply('accepted');await save.click();await held();
    assert.equal(await page.evaluate(()=>window.editorHolds),1);
    const before=await page.evaluate(()=>({reads:window.profileReads,writes:window.writes.length,widths:window.widths.length}));
    await page.evaluate(()=>window.publishPower({phase:'suspending',generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:2,inputReady:false,hardwareWritesAllowed:false}));
    await modal.waitFor({state:'detached',timeout:2000}).catch(()=>assert.fail('the sleep boundary must close the editor before the old save returns'));
    assert.equal(await trigger.and(page.locator('button:enabled')).count(),0,'the suspended editor must not offer an enabled trigger');
    assert.equal(await page.evaluate(()=>window.editorHolds),0);
    await page.waitForFunction(count=>window.widths.slice(count).some(w=>!w.enabled),before.widths);
    await page.evaluate(()=>window.publishPower({phase:'ready',observedNotificationSequence:12,publicationRevision:3,inputReady:true,hardwareWritesAllowed:true}));
    await trigger.and(page.locator('button:enabled')).waitFor();
    await clear();await release();
    await trigger.evaluate(el=>el.click());await modal.waitFor();
    assert.equal(Number(await speed.inputValue()),originalSpeed,'an old save receipt must not replace the new readback');
    assert.deepEqual(await sounds(),[],'a retired receipt cannot confirm the old edit');
    assert.deepEqual(await page.evaluate(()=>({reads:window.profileReads,writes:window.writes.length})),{reads:before.reads+1,writes:before.writes});
    await speed.focus();await pad('confirm');await pad('slider-increase');await pad('confirm');
    await reply('denied');await save.click();await held();
    assert.equal(await page.evaluate(()=>window.editorHolds),1);
    const beforeMerged=await page.evaluate(()=>({reads:window.profileReads,writes:window.writes.length,widths:window.widths.length}));
    await page.evaluate(()=>window.publishPower({generation:5,suspendSerial:4,observedNotificationSequence:14,publicationRevision:5}));
    await modal.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.editorHolds),0);
    await page.waitForFunction(count=>window.widths.slice(count).some(w=>!w.enabled),beforeMerged.widths);
    await trigger.and(page.locator('button:enabled')).waitFor();
    await release();
    await trigger.evaluate(el=>el.click());await modal.waitFor();
    assert.equal(await page.getByRole('alert').filter({hasText:'Fixture rejected profile save'}).count(),0);
    assert.deepEqual(await page.evaluate(()=>({reads:window.profileReads,writes:window.writes.length})),{reads:beforeMerged.reads+1,writes:beforeMerged.writes});
    assert.deepEqual(errors,[]);cases.push({width:1280,height,passed:true,editorOpenCue:openSound,editorBackCue:backSound,sleepInterruptedSave:true,coalescedReady:true});await page.close();
  }
  const backendPage=await browser.newPage({viewport:{width:1280,height:800}});
  await backendPage.goto(`http://127.0.0.1:${server.address().port}`);
  const backendJoy=backendPage.getByRole('button',{name:'JoyXoff',exact:true});
  const backendYmcc=backendPage.getByRole('button',{name:'YMCC 鼠标',exact:true});
  await backendPage.evaluate(()=>{window.backendReply='late-success';});
  await backendJoy.click();
  await backendPage.waitForFunction(()=>typeof window.releaseBackend==='function');
  await backendPage.evaluate(()=>window.publishPower({generation:4,suspendSerial:3,observedNotificationSequence:12,publicationRevision:3}));
  await backendPage.locator('.mouse-backend-buttons button:enabled').first().waitFor({timeout:2000}).catch(()=>assert.fail('new power scope must release the pending backend switch'));
  await backendPage.evaluate(()=>{window.releaseBackend();window.backendReply='accepted';window.sounds.length=0;});
  assert.equal(await backendYmcc.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await backendPage.evaluate(()=>({calls:window.backendCalls,sounds:window.sounds})),{calls:['joyxoff'],sounds:[]});
  await backendJoy.click();
  await backendPage.waitForFunction(()=>typeof window.releaseBackend==='function');
  await backendPage.evaluate(()=>window.releaseBackend());
  await backendPage.waitForFunction(()=>document.querySelector('.mouse-backend-buttons button:nth-child(2)')?.getAttribute('aria-pressed')==='true');
  await backendPage.close();
  const rulePage=await browser.newPage({viewport:{width:1280,height:800}});
  await rulePage.goto(`http://127.0.0.1:${server.address().port}`);
  const addRule=rulePage.locator('[data-mouse-add="blacklist"]');
  const ruleEditor=rulePage.locator('.mouse-rule-editor');
  await addRule.click();
  await ruleEditor.locator('input').fill('old.exe');
  await rulePage.evaluate(()=>{window.holdRules=true;});
  await ruleEditor.getByRole('button',{name:'保存',exact:true}).click();
  await rulePage.waitForFunction(()=>typeof window.releaseRules==='function');
  await rulePage.evaluate(()=>window.publishPower({phase:'suspending',generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:2,inputReady:false,hardwareWritesAllowed:false}));
  await ruleEditor.waitFor({state:'detached',timeout:1500}).catch(()=>assert.fail('public suspend must retire the rule editor while save is pending'));
  assert.ok(await addRule.isDisabled());
  await rulePage.evaluate(()=>window.publishPower({phase:'ready',observedNotificationSequence:12,publicationRevision:3,inputReady:true,hardwareWritesAllowed:true}));
  await addRule.click();
  await rulePage.evaluate(()=>{window.holdRules=false;window.releaseRules();});
  assert.ok(await ruleEditor.isVisible());
  assert.equal(await rulePage.getByText('old.exe',{exact:true}).count(),0);
  await ruleEditor.getByRole('button',{name:'选择 EXE'}).click();
  await rulePage.waitForFunction(()=>typeof window.releaseFile==='function');
  await rulePage.evaluate(()=>window.publishPower({generation:5,suspendSerial:4,observedNotificationSequence:14,publicationRevision:5}));
  await ruleEditor.waitFor({state:'detached'});
  await addRule.click();
  await rulePage.evaluate(()=>window.releaseFile('late.exe'));
  assert.deepEqual(await rulePage.evaluate(()=>window.ruleWrites),[{blacklist:['old.exe']}]);
  await ruleEditor.locator('input').fill('current.exe');
  await ruleEditor.getByRole('button',{name:'保存',exact:true}).click();
  await rulePage.getByText('current.exe',{exact:true}).waitFor();
  const modeOff=rulePage.locator('[data-mouse-policy="off"]'), modeAuto=rulePage.locator('[data-mouse-policy="auto"]');
  await rulePage.evaluate(()=>{window.holdMode=true;});
  await modeOff.click();
  await rulePage.waitForFunction(()=>typeof window.releaseMode==='function');
  await rulePage.evaluate(()=>window.publishPower({generation:6,suspendSerial:5,observedNotificationSequence:16,publicationRevision:7}));
  await rulePage.waitForFunction(()=>document.querySelector('[data-mouse-policy="auto"]:enabled'));
  await rulePage.evaluate(()=>{window.holdMode=false;window.sounds.length=0;window.releaseMode();});
  assert.equal(await modeAuto.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await rulePage.evaluate(()=>({writes:window.modeWrites,sounds:window.sounds})),{writes:['off'],sounds:[]});
  await modeOff.click();
  await rulePage.waitForFunction(()=>document.querySelector('[data-mouse-policy="off"]')?.getAttribute('aria-pressed')==='true');
  await rulePage.evaluate(()=>{window.denyModeRead=true;window.publishPower({generation:7,suspendSerial:6,observedNotificationSequence:18,publicationRevision:9});});
  await rulePage.getByRole('alert').filter({hasText:'Fixture rejected mode read'}).waitFor();
  assert.ok(await modeAuto.isDisabled());
  assert.equal(await rulePage.getByRole('button',{name:'重新读取',exact:true}).count(),0);
  await rulePage.evaluate(()=>{window.denyModeRead=false;window.setVisible(false);});
  await modeAuto.waitFor({state:'detached'});
  await rulePage.evaluate(()=>window.setVisible(true));
  await rulePage.waitForFunction(()=>document.querySelector('[data-mouse-policy="auto"]:enabled'));
  await rulePage.close();
  for(const outcome of ['failure','rules-failure','success','new-suspend']){
    const page=await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const enabled=page.locator('[data-mouse-policy="auto"]:enabled');
    await enabled.waitFor();
    const before=await page.evaluate(()=>window.availabilityReads);
    await page.evaluate(outcome=>{
      window.publishPower({phase:'suspending',generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:2,inputReady:false,hardwareWritesAllowed:false});
      if(outcome==='rules-failure')window.holdRulesRead=true;else window.holdModeRead=true;
      window.publishPower({phase:'ready',observedNotificationSequence:12,publicationRevision:3,inputReady:true,hardwareWritesAllowed:true});
    },outcome);
    await page.waitForFunction(()=>typeof window.releaseModeRead==='function'||typeof window.releaseRulesRead==='function');
    const scope=await page.evaluate(async()=>{
      const receipt=await window.confirmPower();
      await window.confirmPower();
      return [receipt.generation,receipt.suspendSerial,receipt.observedNotificationSequence,window.availabilityReads];
    });
    assert.deepEqual(scope,[4,3,12,before+1]);
    await page.evaluate(outcome=>{
      if(outcome==='new-suspend')window.publishPower({phase:'suspending',generation:5,suspendSerial:4,observedNotificationSequence:13,publicationRevision:4,inputReady:false,hardwareWritesAllowed:false});
      if(outcome==='rules-failure')window.releaseRulesRead();else window.releaseModeRead(outcome==='success');
    },outcome);
    if(outcome!=='new-suspend') await page.locator('[data-mouse-add="blacklist"]:enabled').waitFor({timeout:2000}).catch(()=>assert.fail(`held Ready must restore mouse settings after ${outcome}`));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.deepEqual(await page.evaluate(()=>[window.availabilityReads,window.modeWrites??[],window.ruleWrites??[]]),[before+(outcome.endsWith('failure')?2:1),[],[]],outcome);
    if(outcome==='new-suspend'){
      assert.equal(await enabled.count(),0);
      await page.evaluate(()=>window.publishPower({phase:'ready',observedNotificationSequence:14,publicationRevision:5,inputReady:true,hardwareWritesAllowed:true}));
      await enabled.waitFor();
      assert.equal(await page.evaluate(()=>window.availabilityReads),before+2);
    }
    await page.close();
  }
  for(const outcome of ['failure','success','new-suspend']){
    const page=await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const enabled=page.locator('.profile-action:enabled');
    await enabled.waitFor();
    await page.evaluate(()=>{
      window.publishPower({phase:'suspending',generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:2,inputReady:false,hardwareWritesAllowed:false});
      window.holdProfileRead=true;
      window.publishPower({phase:'ready',observedNotificationSequence:12,publicationRevision:3,inputReady:true,hardwareWritesAllowed:true});
    });
    await page.waitForFunction(()=>window.profileReads===2&&typeof window.finishProfileRead==='function');
    const scope=await page.evaluate(async()=>{
      const receipt=await window.confirmPower();
      await window.confirmPower();
      return [receipt.generation,receipt.suspendSerial,receipt.observedNotificationSequence,window.profileReads];
    });
    assert.deepEqual(scope,[4,3,12,2]);
    await page.evaluate(outcome=>{
      if(outcome==='new-suspend')window.publishPower({phase:'suspending',generation:5,suspendSerial:4,observedNotificationSequence:13,publicationRevision:4,inputReady:false,hardwareWritesAllowed:false});
      window.finishProfileRead(outcome==='success');
    },outcome);
    if(outcome!=='new-suspend') await enabled.waitFor({timeout:2000}).catch(()=>assert.fail(`held Ready must restore profile after ${outcome}`));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.deepEqual(await page.evaluate(()=>[window.profileReads,window.writes]),[outcome==='failure'?3:2,[]],outcome);
    if(outcome==='new-suspend'){
      assert.equal(await enabled.count(),0);
      await page.evaluate(()=>window.publishPower({phase:'ready',observedNotificationSequence:14,publicationRevision:5,inputReady:true,hardwareWritesAllowed:true}));
      await enabled.waitFor();
      assert.deepEqual(await page.evaluate(()=>[window.profileReads,window.writes]),[3,[]]);
    }
    await page.close();
  }
  }
  const sensitivityPage=await browser.newPage({viewport:{width:1280,height:720}});
  await sensitivityPage.goto(`http://127.0.0.1:${server.address().port}/?sensitivity`);
  const sensitivity=sensitivityPage.getByRole('slider',{name:'SteamDeck鼠标灵敏度'});
  await sensitivityPage.locator('input[type=range]:enabled').waitFor();
  const editSensitivity=(value,commit)=>sensitivity.evaluate((el,{value,commit})=>{
    el.value=String(value);el.dispatchEvent(new Event('input',{bubbles:true}));
    if(commit)el.dispatchEvent(new Event('change',{bubbles:true}));
  },{value,commit});
  await sensitivityPage.evaluate(()=>{window.holdSensitivity=true;});
  await editSensitivity(120,true);
  await sensitivityPage.waitForFunction(()=>typeof window.releaseSensitivity==='function');
  await editSensitivity(135,true);
  await sensitivityPage.evaluate(()=>window.publishPower({phase:'suspending',generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:2,inputReady:false,hardwareWritesAllowed:false}));
  await sensitivityPage.locator('input[type=range]:disabled').waitFor({timeout:1500}).catch(()=>assert.fail('SteamDeck slider must retire an in-flight save on public suspend'));
  await sensitivityPage.evaluate(()=>{window.sensitivity.percent=115;window.publishPower({phase:'ready',observedNotificationSequence:12,publicationRevision:3,inputReady:true,hardwareWritesAllowed:true});});
  await sensitivityPage.locator('input[type=range]:enabled').waitFor();
  await sensitivityPage.evaluate(()=>{window.holdSensitivity=false;window.releaseSensitivity();});
  assert.equal(await sensitivity.inputValue(),'115');
  assert.deepEqual(await sensitivityPage.evaluate(()=>window.sensitivityWrites),[120]);
  await editSensitivity(145,false);
  await sensitivityPage.evaluate(()=>window.publishPower({generation:5,suspendSerial:4,observedNotificationSequence:14,publicationRevision:5}));
  await sensitivityPage.waitForFunction(()=>window.sensitivityReads===3);
  await sensitivityPage.waitForTimeout(240);
  assert.deepEqual(await sensitivityPage.evaluate(()=>window.sensitivityWrites),[120]);
  await sensitivityPage.evaluate(()=>window.dispatchEvent(new CustomEvent('fixture:steamDeckMouse.updated',{
    detail:{ok:true,available:true,percent:135},
  })));
  await sensitivityPage.waitForFunction(()=>window.sensitivityReads===4);
  assert.equal(await sensitivity.inputValue(),'115','an unscoped update may request a read but cannot apply an old value');
  await editSensitivity(150,true);
  await sensitivityPage.waitForFunction(()=>window.sensitivityWrites.length===2);
  assert.equal(await sensitivity.inputValue(),'150');
  await sensitivity.evaluate(el=>{
    el.value='160';el.dispatchEvent(new Event('input',{bubbles:true}));
    window.sensitivity.percent=155;
    window.publishPower({publicationRevision:6});
  });
  await sensitivityPage.waitForFunction(()=>window.sensitivityReads===5&&document.querySelector('input[type=range]')?.value==='155');
  await sensitivityPage.waitForTimeout(240);
  assert.deepEqual(await sensitivityPage.evaluate(()=>window.sensitivityWrites),[120,150]);
  await editSensitivity(165,true);
  await sensitivityPage.waitForFunction(()=>window.sensitivityWrites.length===3);
  assert.deepEqual(await sensitivityPage.evaluate(()=>window.sensitivityWrites),[120,150,165]);
  await sensitivityPage.close();
  for(const outcome of ['failure','success','new-suspend','unmount']){
    const page=await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/?sensitivity`);
    const enabled=page.locator('input[type=range]:enabled');
    await enabled.waitFor();
    await page.evaluate(()=>{
      window.publishPower({phase:'suspending',generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:2,inputReady:false,hardwareWritesAllowed:false});
      window.holdSensitivityRead=true;
      window.publishPower({phase:'ready',observedNotificationSequence:12,publicationRevision:3,inputReady:true,hardwareWritesAllowed:true});
    });
    await page.waitForFunction(()=>window.sensitivityReads===2&&typeof window.finishSensitivityRead==='function');
    const scope=await page.evaluate(async()=>{
      const receipt=await window.confirmPower();
      await window.confirmPower();
      return [receipt.generation,receipt.suspendSerial,receipt.observedNotificationSequence,window.sensitivityReads];
    });
    assert.deepEqual(scope,[4,3,12,2]);
    await page.evaluate(outcome=>{
      if(outcome==='new-suspend')window.publishPower({phase:'suspending',generation:5,suspendSerial:4,observedNotificationSequence:13,publicationRevision:4,inputReady:false,hardwareWritesAllowed:false});
      if(outcome==='unmount')window.unmountSensitivity();
      window.sensitivity.percent=137;
      window.finishSensitivityRead(outcome==='success');
    },outcome);
    if(outcome==='failure'||outcome==='success'){
      await enabled.waitFor({timeout:3000});
      assert.equal(await enabled.inputValue(),'137');
    }
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.deepEqual(await page.evaluate(()=>[window.sensitivityReads,window.sensitivityWrites]),[outcome==='failure'?3:2,[]],outcome);
    if(outcome==='new-suspend'){
      assert.equal(await enabled.count(),0);
      await page.evaluate(()=>window.publishPower({phase:'ready',observedNotificationSequence:14,publicationRevision:5,inputReady:true,hardwareWritesAllowed:true}));
      await enabled.waitFor({timeout:3000});
      assert.equal(await enabled.inputValue(),'137');
      assert.deepEqual(await page.evaluate(()=>[window.sensitivityReads,window.sensitivityWrites]),[3,[]]);
    }
    if(outcome==='unmount') assert.equal(await page.locator('input[type=range]').count(),0);
    await page.close();
  }
  if(!sensitivityOnly&&!rangesOnly){
    const page=await browser.newPage({viewport:{width:1280,height:720}});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const on=page.locator('[data-mouse-policy="on"]');
    await page.waitForFunction(()=>document.querySelector('[data-mouse-policy="on"]:enabled'));
    const reads=()=>page.evaluate(()=>window.availabilityReads);
    const first=await reads();
    await page.evaluate(()=>{window.holdModeRead=true;window.setPersona('steamdeck');});
    await page.getByRole('status').filter({hasText:'由 Steam 管理'}).waitFor();
    await page.waitForFunction(()=>typeof window.releaseModeRead==='function');
    assert.ok(await on.isDisabled());
    await page.evaluate(()=>{window.setPersona('elite');window.releaseModeRead();});
    await page.waitForFunction(count=>window.availabilityReads===count,first+2);
    await page.getByRole('status').filter({hasText:'由 Steam 管理'}).waitFor({state:'detached'});
    assert.equal(await reads(),first+2);
    assert.ok(await on.isDisabled());
    await page.evaluate(()=>window.setPersona('dualsense-edge'));
    await page.waitForFunction(count=>window.availabilityReads===count,first+3);
    assert.ok(await on.isDisabled());
    assert.equal(await page.locator('.mouse-policy-modes + [role="status"]').count(),0);
    await page.evaluate(()=>window.setVisible(false));
    await on.waitFor({state:'detached'});
    await page.evaluate(()=>window.setPersona('disabled'));
    assert.equal(await reads(),first+3);
    await page.evaluate(()=>window.setVisible(true));
    await page.waitForFunction(()=>document.querySelector('[data-mouse-policy="on"]:enabled'));
    assert.equal(await reads(),first+4);
    for(const label of ['重试','重新读取'])assert.equal(await page.getByRole('button',{name:label,exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(()=>[window.writes,window.backendCalls,window.sounds]),[[],[],[]]);
    assert.deepEqual(errors,[]);
    await page.screenshot({path:path.join(out,'mouse-availability-return.png')});
    availabilityCases.push({personaSequence:['disabled','steamdeck','elite','dualsense-edge','disabled'],reads:first+4,noWrites:true,staleSteamRejected:true});
    await page.close();
  }
  if(!sensitivityOnly&&!retryOnly)for(const height of [720,800])for(const retirement of ['back','hidden','power','blur','unconfirmed-save']){
    const page=await browser.newPage({viewport:{width:1280,height},hasTouch:true});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    let stamp=power;
    const pad=action=>page.evaluate(({action,stamp})=>window.pad(action,stamp),{action,stamp});
    const active=el=>el===document.activeElement;
    const trigger=page.getByRole('button',{name:'编辑配置',exact:true});
    await page.waitForFunction(stamp=>JSON.stringify(window.feedbackScope())===JSON.stringify(stamp),power);
    await trigger.focus();assert.deepEqual(await pad('confirm'),sound('ShowModal'));
    const modal=page.getByRole('dialog',{name:'编辑 YMCC 鼠标配置'});
    const save=modal.getByRole('button',{name:'保存配置'});
    const speed=modal.getByRole('slider',{name:'指针速度'}),deadzone=modal.getByRole('slider',{name:'摇杆死区'});
    const startSpeed=Number(await speed.inputValue()),startDeadzone=Number(await deadzone.inputValue());
    await speed.focus();
    assert.deepEqual(await pad('confirm'),sound('DefaultOk'));
    assert.deepEqual(await pad('slider-increase'),sound('SliderUp'));
    const confirmedSpeed=Number(await speed.inputValue());assert.ok(confirmedSpeed>startSpeed);
    assert.deepEqual(await pad('confirm'),sound('DefaultOk'));
    assert.deepEqual(await pad('nav-right'),sound('BasicNav'));assert.ok(await deadzone.evaluate(active));
    if(retirement!=='unconfirmed-save'){
      const rect=await deadzone.boundingBox();
      await page.evaluate(()=>{window.sounds.length=0;});
      await page.touchscreen.tap(rect.x+rect.width*0.85,rect.y+rect.height*0.5);
      assert.deepEqual(await page.evaluate(()=>window.sounds),sound('SliderUp'),'Touch range release uses one slider cue');
    }
    const confirmedDeadzone=Number(await deadzone.inputValue());
    assert.ok(retirement==='unconfirmed-save'||confirmedDeadzone>startDeadzone);
    assert.deepEqual(await page.evaluate(()=>window.writes),[],'Range confirmation only updates the editor draft');
    assert.deepEqual(await pad('confirm'),sound('DefaultOk'));
    assert.deepEqual(await pad('slider-decrease'),sound('SliderDown'));
    const pending=Number(await deadzone.inputValue());assert.ok(pending<confirmedDeadzone);
    if(retirement==='back')assert.deepEqual(await pad('back'),[]);
    if(retirement==='hidden')await page.evaluate(()=>{
      window.dispatchEvent(new Event('ipc:window.hidden'));
      window.dispatchEvent(new Event('ipc:window.shown'));
    });
    if(retirement==='power'){
      await page.evaluate(()=>window.advancePower());stamp=[4,3,11];
      await page.waitForFunction(stamp=>JSON.stringify(window.feedbackScope())===JSON.stringify(stamp),stamp);
      await modal.waitFor({state:'detached'});
      assert.deepEqual(await page.evaluate(()=>window.writes),[],'Power change retires the entire draft without a write');
      await page.waitForFunction(()=>!document.querySelector('[data-desktop-mouse-profile] .profile-action')?.disabled);
      await trigger.focus();
      assert.deepEqual(await pad('confirm'),[{cue:'ShowModal',document:'desktop-mouse-fixture',power:stamp}]);
      assert.equal(Number(await speed.inputValue()),startSpeed);
      assert.equal(Number(await deadzone.inputValue()),startDeadzone);
      assert.deepEqual(errors,[]);
      rangeCases.push({height,retirement,retired:true});
      await page.close();continue;
    }
    if(retirement==='blur')await save.focus();
    if(retirement!=='unconfirmed-save')await deadzone.evaluate(el=>{
      el.value='12';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
    });
    const visual=Number(await deadzone.inputValue());
    // Direct touch can activate Save even while an earlier direction edit is outstanding.
    if(retirement==='unconfirmed-save')await save.tap();
    else{await save.focus();await pad('confirm');}
    await modal.waitFor({state:'detached'});
    const writes=await page.evaluate(()=>window.writes);assert.equal(writes.length,1);
    assert.deepEqual(errors,[]);
    rangeCases.push({height,retirement,confirmedSpeed,confirmedDeadzone,pending,visual,savedSpeed:writes[0].speed,savedDeadzone:writes[0].deadzone});
    await page.close();
  }
  if(!sensitivityOnly&&!retryOnly)for(const height of [720,800])for(const input of ['A','touch']){
    const page=await browser.newPage({viewport:{width:1280,height},hasTouch:true});
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const pad=action=>page.evaluate(({action,stamp})=>window.pad(action,stamp),{action,stamp:power});
    const trigger=page.getByRole('button',{name:'编辑配置',exact:true});
    await page.waitForFunction(stamp=>JSON.stringify(window.feedbackScope())===JSON.stringify(stamp),power);
    await trigger.focus();assert.deepEqual(await pad('confirm'),sound('ShowModal'));
    const modal=page.getByRole('dialog',{name:'编辑 YMCC 鼠标配置'}),save=modal.getByRole('button',{name:'保存配置'});
    const speed=modal.getByRole('slider',{name:'指针速度'});
    await speed.focus();assert.deepEqual(await pad('confirm'),sound('DefaultOk'));
    assert.deepEqual(await pad('slider-increase'),sound('SliderUp'));
    assert.deepEqual(await pad('confirm'),sound('DefaultOk'));
    await page.evaluate(()=>{window.profileReply='conflict';window.sounds.length=0;});
    if(input==='A'){await save.focus();assert.deepEqual(await pad('confirm'),[]);}else await save.tap();
    await page.waitForFunction(()=>typeof window.releaseProfile==='function');
    assert.deepEqual(await page.evaluate(()=>window.sounds),[]);
    await page.evaluate(()=>window.releaseProfile());
    await modal.waitFor({state:'detached'});
    await page.getByRole('alert').filter({hasText:'鼠标配置已更新，本次未保存。'}).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.sounds),[],'Conflict is not success or a user exit');
    assert.equal(await page.evaluate(()=>window.writes.length),1,'A stale edit never retries itself');
    await trigger.focus();assert.deepEqual(await pad('confirm'),sound('ShowModal'));
    assert.equal(await speed.inputValue(),'140','Reopen from the authoritative conflict receipt');
    conflictCases.push({height,input,writes:1,cues:[],reopenedSpeed:140});
    await page.close();
  }
  }
  if(!sensitivityOnly)for(const [width,height] of [[1280,720],[480,580],[360,540]]){
    const page=await browser.newPage({viewport:{width,height},hasTouch:true});
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const editor=page.getByRole('dialog',{name:'编辑 YMCC 鼠标配置'});
    const edit=page.getByRole('button',{name:'编辑配置',exact:true});
    const pick=async(control,name)=>{
      await control.tap();await page.getByRole('option',{name,exact:true}).tap();
      await page.getByRole('listbox').waitFor({state:'detached'});
    };
    const open=async()=>{await edit.tap();await editor.waitFor();};
    const cancel=async()=>{await editor.getByRole('button',{name:'取消',exact:true}).tap();await editor.waitFor({state:'detached'});};
    const save=async()=>{await editor.getByRole('button',{name:'保存配置'}).tap();await editor.waitFor({state:'detached'});};
    const template=editor.getByRole('button',{name:'预设模板',exact:true});
    const repeat=editor.getByRole('button',{name:'方向键连发',exact:true});
    const binding=editor.getByRole('button',{name:'Y',exact:true});
    const target=editor.getByRole('button',{name:'保存到',exact:true});
    const active=page.getByRole('button',{name:'鼠标配置',exact:true});
    await open();
    const toolbar=editor.locator('header');
    const body=editor.locator('.editor-body');
    const actions=[template,target,editor.getByRole('button',{name:'取消',exact:true}),editor.getByRole('button',{name:'保存配置'})];
    for(const control of actions)assert.ok(await control.evaluate(el=>!!el.closest('header')),'Keep the full profile toolbar at the top');
    const pad=action=>page.evaluate(({action,power})=>window.pad(action,power),{action,power});
    const focused=el=>el===document.activeElement;
    await actions[3].focus();
    assert.deepEqual(await pad('nav-left'),sound('BasicNav'));
    assert.ok(await actions[2].evaluate(focused),'Cancel is reachable next to Save');
    assert.deepEqual(await pad('nav-down'),sound('BasicNav'));
    assert.ok(await template.evaluate(focused)||await target.evaluate(focused),'Down enters the profile selectors');
    const before=await toolbar.boundingBox();
    assert.ok(before.y+before.height<=(await body.boundingBox()).y,'Toolbar must not cover the mappings');
    await body.evaluate(el=>{el.scrollTop=el.scrollHeight;});
    if(width<590)assert.ok(await body.evaluate(el=>el.scrollTop>0),'Mappings should scroll independently');
    assert.deepEqual(await toolbar.boundingBox(),before,'Toolbar must stay fixed as mappings scroll');
    for(const control of actions){
      const rect=await control.boundingBox();
      assert.ok(rect.x>=before.x&&rect.x+rect.width<=before.x+before.width,'Toolbar controls must fit without clipping');
    }
    await page.getByRole('img',{name:'Xbox 手柄示意图'}).evaluate(el=>el.decode());
    await pick(template,'Steam Deck');await pick(repeat,'关闭');await cancel();
    assert.equal(await active.innerText(),'JoyXoff 风格');assert.equal(await page.evaluate(()=>window.writes.length),0);
    await open();await pick(repeat,'慢');await pick(binding,'空格');await save();assert.equal(await active.innerText(),'自定义 1');
    await open();await pick(template,'Steam Deck');await pick(repeat,'快');await pick(target,'自定义 2');
    const size=`${width}x${height}`;
    const png=await page.screenshot({path:path.join(out,`mouse-editor-custom-${size}.png`)});screenshotHashes[`custom-${size}`]=hash(png);
    await pick(binding,'Page Down');await save();assert.equal(await active.innerText(),'自定义 2');
    await open();await pick(template,'自定义 1');assert.equal(await repeat.innerText(),'慢');assert.equal(await binding.innerText(),'空格');await save();
    await open();await pick(template,'自定义 2');assert.equal(await repeat.innerText(),'快');assert.equal(await binding.innerText(),'Page Down');await cancel();
    assert.equal(await active.innerText(),'自定义 1');
    assert.deepEqual(await page.evaluate(()=>window.writes.map(({preset,arrowRepeat})=>[preset,arrowRepeat])),[[2,1],[3,3],[2,1]]);
    customCases.push(`${size}: toolbar stays visible; cancel is read-only; both slots retain independent bindings and repeat`);
    await page.close();
  }
  for(const [file,digest] of [...sources])assert.equal(hash(await fs.readFile(file)),digest,`source changed: ${file}`);
  const otherCases=sensitivityOnly?{}:{backendSleepCase:'coalesced-ready-retires-old-success-and-allows-fresh-switch',mouseRulesCases:['suspend-retires-save','coalesced-ready-rejects-old-file-choice','fresh-save','old-policy-receipt-is-silent-and-fresh-policy-works','mode-read-refusal-rechecks-on-reopen'],modeReadyCases:['held-ready-mode-failure-retries-once','held-ready-rules-failure-retries-once','held-ready-success-does-not-retry','held-ready-new-suspend-retires-retry'],profileReadyCases:['held-ready-failure-retries-once','held-ready-success-does-not-retry','held-ready-new-suspend-retires-retry']};
  await fs.writeFile(path.join(out,'browser-result.json'),JSON.stringify({sensitivityOnly,cases,availabilityCases,rangeCases,conflictCases,customCases,...otherCases,sensitivityCases:['in-flight-save-and-queued-edit-retired','coalesced-ready-clears-debounce','unscoped-update-requires-readback','fresh-manual-save','same-tuple-new-publication-retires-debounce-and-admits-fresh-write','held-ready-failure-retries-once','held-ready-success-does-not-retry','held-ready-new-suspend-retires-retry','held-ready-unmount-retires-retry'],screenshotHashes,jsSha256:hash(js),sources:Object.fromEntries(sources)},null,2));
  for(const {height,retirement,confirmedSpeed,confirmedDeadzone,visual,savedSpeed,savedDeadzone} of rangeCases){
    if(retirement==='power')continue;
    if(retirement!=='unconfirmed-save')assert.equal(visual,confirmedDeadzone,`${height} ${retirement}: late input must not change a retired draft`);
    assert.deepEqual([savedSpeed,savedDeadzone],[confirmedSpeed,confirmedDeadzone],`${height} ${retirement}: save only confirmed values`);
  }
  console.log(`DESKTOP_MOUSE_BROWSER=${cases.length} VIEWPORTS; AVAILABILITY_CASES=${availabilityCases.length}; RANGE_CASES=${rangeCases.length}; CONFLICT_CASES=${conflictCases.length}; TOOLBAR_CASES=${customCases.length}`);
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
