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
const styles=[],sources=new Map(),cases=[],screenshotHashes={};
const hash=value=>createHash('sha256').update(value).digest('hex');
async function bound(file){const buf=await fs.readFile(file);const h=hash(buf);assert(!sources.has(file)||sources.get(file)===h,`changed: ${file}`);sources.set(file,h);return buf;}
const presetTool=path.resolve(process.argv[3]);
await bound(presetTool);
const presets=JSON.parse(execFileSync(presetTool,['--presets'],{encoding:'utf8'}));
const mock={
  '@/router':`export const ROUTES=[];`,
  '@/bridge/ipc':`export const isNativeRuntime=true;export const getLastGamepadState=()=>null;export const on=()=>()=>{};export const emitNativeEvent=()=>{};export const invoke=async(method,args)=>window.mock(method,args);`,
  '@/bridge/yeman':`export const summonGet=async()=>({mouseBackend:'ymcc'});export const oemKeysGet=async()=>({keys:[]});export const summonSet=async()=>({});`,
  '@/bridge/api':`export const dialog={};export const keyboard={};export const windowApi={controllerEditorWidth:(owner,enabled,scale)=>window.mock('window.controllerEditorWidth',{owner,enabled,scale})};`,
  '@/bridge/gameproc':`export const getMouseModeState=async()=>window.mock('mouseMode.get');export const setMouseModePolicy=async mode=>window.mock('mouseMode.setPolicy',{mode});export const setMouseBackend=async backend=>window.mock('mouseMode.setBackend',{backend});`,
  '@/bridge/settingsRepository':`export const loadSettings=async()=>({});export const compareAndSwapInputSettings=async()=>({});`,
  '@/bridge/controllerShortcutStorage':`export function preserveControllerShortcutRecords(){}`,
  '@/bridge/bootModeSharedShortcuts':`export function globalShortcutContainer(){};export function effectiveShortcutContainer(){};export function hasModeShortcutOverride(){};export function hasStoredGlobalShortcuts(){}`,
  '@/components/GamepadVisualizer.vue':`export default {render(){return null}};`,
  '@/components/SteamDeckMouseSensitivity.vue':`export default {render(){return null}};`,
  '@/robust/frontendDiagnostics':`export function reportFrontendTrace(){};export function observeGamepadOverlaySessionEntry(){}`,
};
const result=await build({stdin:{resolveDir:root,loader:'ts',contents:`
  import {createApp} from 'vue';import Card from '@/components/ControllerShortcutsCard.vue';import {startGamepad} from '@/gamepad/engine';
  import {acceptMouseModeState} from '@/bridge/mouseModeState';
  const presets=${JSON.stringify(presets)};let saved=structuredClone(presets[0]),sequence=0,mode='auto',backend='ymcc';
  const variant=new URLSearchParams(location.search).get('variant');
  const ymccAvailable=variant!=='physical-deck';let provider=variant==='steam'?'steam':'ymcc';
  const state=()=>({ok:true,mode,backend,on:false,stateKnown:provider!=='steam',controlAllowed:provider!=='steam'&&(ymccAvailable||backend==='joyxoff'),ymccAvailable,provider,scene:'ymcc',sequence:++sequence});
  window.setProvider=next=>{provider=next;acceptMouseModeState(state());};
  window.writes=[];window.widths=[];window.calls=[];window.mock=async(name,args)=>{
    window.calls.push(name);
    if(name==='window.controllerEditorWidth'){
      window.widths.push(args);
      if(args.enabled){window.activeWidthOwner=args.owner;return {ok:true,active:true};}
      if(window.dropWidthReleases>0){--window.dropWidthReleases;throw Error('simulated width IPC timeout');}
      const ok=window.activeWidthOwner===args.owner;
      if(ok)window.activeWidthOwner=null;
      if(window.holdWidthRelease){
        window.holdWidthRelease=false;
        await new Promise((_,reject)=>{window.rejectWidthRelease=()=>reject(Error('simulated lost width reply'));});
      }
      return {ok,active:!!window.activeWidthOwner};
    }
    if(name==='mouseMode.profile.set'){saved=structuredClone(args.profile);window.writes.push(saved);}
    if(name.startsWith('mouseMode.profile'))return {ok:true,profile:structuredClone(saved),presets};
    if(name==='mouseMode.rules.get')return {ok:true,blacklist:[],whitelist:[]};
    if(name==='mouseMode.setPolicy')mode=args.mode;if(name==='mouseMode.setBackend')backend=args.backend;
    return state();
  };
  const router={currentRoute:{value:{path:'/mouse'}},push:async()=>{window.navigated=true;}};
  startGamepad({router});createApp(Card,{mouseSettingsOnly:true}).mount('#app');
  window.pad=(action)=>window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action}}));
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
const html=`<!doctype html><meta charset="utf-8"><style>${appStyles}\n${styles.join('\n')}\nbody{background:var(--bg-solid)}#app{width:min(370px,calc(100% - 50px));margin:25px}</style><main class="app-root"><div class="integrated-page-body" id="app"></div></main><script src=/fixture.js></script>`;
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
  const url=`http://127.0.0.1:${server.address().port}`;
  for(const variant of ['steam','physical-deck']){
    const page=await browser.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    // The native mouse reply can arrive before the page's virtual-controller prop.
    await page.goto(`${url}/?variant=${variant}`);
    const steam=page.getByRole('button',{name:'SteamDeck',exact:true});
    await page.getByRole('status').filter({hasText:variant==='steam'?/Steam/:/真机/}).waitFor();
    const backend=page.getByRole('button',{name:'YMCC 鼠标',exact:true});
    const joy=page.getByRole('button',{name:'JoyXoff',exact:true});
    assert(await backend.isDisabled(),`${variant}: YMCC cannot be selected`);
    assert(await page.getByRole('button',{name:'开启',exact:true}).isDisabled(),`${variant}: YMCC cannot be started`);
    assert.equal(await page.getByRole('button',{name:'编辑配置',exact:true}).count(),0);
    assert(!(await page.evaluate(()=>window.calls.some(name=>name.startsWith('mouseMode.profile')))));
    if(variant==='steam'){
      assert(await joy.isDisabled());assert.equal(await steam.getAttribute('aria-pressed'),'true');
    }else{
      await joy.click();
      await page.waitForFunction(()=>document.querySelector('[data-mouse-policy=on]:enabled'));
      assert.equal(await steam.getAttribute('aria-pressed'),'false');assert(await backend.isDisabled());
    }
    assert.deepEqual(errors,[]);cases.push({variant,passed:true});await page.close();
  }
  for(const closeWith of ['back','provider']){
    const page=await browser.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const trigger=page.getByRole('button',{name:'编辑配置',exact:true});
    const modal=page.getByRole('dialog',{name:'编辑 YMCC 鼠标配置'});
    await trigger.click();await modal.waitFor();
    await page.waitForFunction(()=>window.activeWidthOwner);
    await page.evaluate(()=>{window.dropWidthReleases=1;});
    if(closeWith==='back')await modal.getByRole('button',{name:'返回'}).click();
    else await page.evaluate(()=>window.setProvider('steam'));
    await modal.waitFor({state:'detached'});
    await page.waitForFunction(()=>window.activeWidthOwner===null,null,{timeout:2500});
    const requests=await page.evaluate(()=>window.widths);
    assert.deepEqual(requests.map(w=>w.enabled),[true,false,false]);
    assert(requests.every(w=>w.owner===requests[0].owner));
    assert.deepEqual(errors,[]);cases.push({variant:`width-release-${closeWith}`,passed:true});await page.close();
  }
  {
    const page=await browser.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const trigger=page.getByRole('button',{name:'编辑配置',exact:true});
    const modal=page.getByRole('dialog',{name:'编辑 YMCC 鼠标配置'});
    const close=modal.getByRole('button',{name:'返回'});
    await trigger.click();await page.waitForFunction(()=>window.activeWidthOwner);
    await page.evaluate(()=>{window.holdWidthRelease=true;});
    await close.click();await modal.waitFor({state:'detached'});
    await page.waitForFunction(()=>window.rejectWidthRelease&&window.activeWidthOwner===null);
    await trigger.click();await modal.waitFor();
    await page.evaluate(()=>window.rejectWidthRelease());
    await page.waitForFunction(()=>window.activeWidthOwner);
    await close.click();await modal.waitFor({state:'detached'});
    await page.waitForFunction(()=>window.activeWidthOwner===null);
    const requests=await page.evaluate(()=>window.widths);
    assert.deepEqual(requests.map(w=>w.enabled),[true,false,true,false]);
    assert(requests.every(w=>w.owner===requests[0].owner));
    assert.deepEqual(errors,[]);cases.push({variant:'width-release-reopen',passed:true});await page.close();
  }
  for(const width of [320,480]){
    const height=560,page=await browser.newPage({viewport:{width,height}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const trigger=page.getByRole('button',{name:'编辑配置',exact:true});
    await page.getByRole('button',{name:'关闭',exact:true}).click();await trigger.waitFor({state:'detached'});
    const on=page.getByRole('button',{name:'开启',exact:true});
    await on.click();await trigger.click();assert.equal(await on.getAttribute('aria-pressed'),'true');
    const modal=page.getByRole('dialog',{name:'编辑 YMCC 鼠标配置'});await modal.waitFor();
    const bounds=await modal.boundingBox();
    assert(bounds.x>=0&&bounds.x+bounds.width<=width&&bounds.y>=0&&bounds.y+bounds.height<=height,`dialog fits ${width}x${height}`);
    const body=modal.locator('.editor-body');
    assert(await body.evaluate(el=>el.scrollWidth<=el.clientWidth),'editor should not require horizontal scrolling');
    const clipped=await modal.locator('.dd-value').evaluateAll(labels=>labels.filter(el=>el.scrollWidth>el.clientWidth).map(el=>el.textContent.trim()));
    assert.deepEqual(clipped,[],`mapped actions should remain readable at ${width}px`);
    await page.waitForFunction(()=>[...document.querySelectorAll('[data-gp-modal] img')].every(i=>i.complete&&i.naturalWidth>0));
    const png=await page.screenshot({path:path.join(out,`mouse-editor-${width}x${height}.png`)});screenshotHashes[`${width}x${height}`]=hash(png);
    await modal.getByRole('button',{name:'A',exact:true}).click();const choices=page.getByRole('listbox');await choices.waitFor();
    await page.waitForFunction(()=>window.widths[0]?.enabled&&window.widths[0].scale===2);
    await page.evaluate(()=>window.setProvider('steam'));
    await modal.waitFor({state:'detached'});await trigger.waitFor({state:'detached'});await choices.waitFor({state:'detached'});
    await page.waitForFunction(()=>window.widths.length===2&&!window.widths[1].enabled&&window.widths[1].owner===window.widths[0].owner);
    assert.equal(await page.evaluate(()=>window.writes.length),0);
    await page.evaluate(()=>window.setProvider('ymcc'));await trigger.waitFor();
    assert.deepEqual(errors,[]);cases.push({variant:'narrow',width,height,passed:true});await page.close();
  }
  for(const height of [720,800]){
    const page=await browser.newPage({viewport:{width:1280,height}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url);
    const trigger=page.getByRole('button',{name:'编辑配置',exact:true});
    const presetControl=page.getByRole('button',{name:'鼠标配置',exact:true});
    const colors=el=>{const s=getComputedStyle(el);return {background:s.backgroundColor,text:s.color};};
    await page.waitForFunction(()=>document.querySelector('[data-desktop-mouse-profile] > button:enabled'));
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
    const pad=async action=>{await page.evaluate(action=>window.pad(action),action);await page.waitForTimeout(85);};
    await pad('confirm');
    const modal=page.getByRole('dialog',{name:'编辑 YMCC 鼠标配置'});await modal.waitFor();
    await page.waitForFunction(()=>window.widths.some(w=>w.enabled&&w.scale===2));
    assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'返回');
    await pad('page-next');assert.equal(await page.evaluate(()=>window.navigated),undefined);
    await pad('nav-down');assert(await modal.evaluate(el=>el.contains(document.activeElement)));
    const primary=modal.getByRole('button',{name:'主键层'}),secondary=modal.getByRole('button',{name:'次键层'});
    await primary.focus();await pad('nav-left');assert(await primary.evaluate(el=>el===document.activeElement));
    await pad('nav-right');assert(await secondary.evaluate(el=>el===document.activeElement));
    await pad('nav-left');assert(await primary.evaluate(el=>el===document.activeElement));
    await pad('nav-right');
    await page.waitForFunction(()=>[...document.querySelectorAll('[data-gp-modal] img')].every(i=>i.complete&&i.naturalWidth>0));
    const png=await page.screenshot({path:path.join(out,`mouse-editor-1280x${height}.png`)});screenshotHashes[height]=hash(png);
    const a=modal.getByRole('button',{name:'A',exact:true});await a.focus();await pad('confirm');
    await page.getByRole('listbox').waitFor();await pad('nav-down');await pad('confirm');
    await page.getByRole('listbox').waitFor({state:'detached'});
    await pad('back');await modal.waitFor({state:'detached'});
    await page.waitForFunction(()=>window.widths.length===2&&!window.widths[1].enabled&&window.widths[1].owner===window.widths[0].owner);
    assert(await trigger.evaluate(el=>el===document.activeElement));assert.equal(await page.evaluate(()=>window.writes.length),0);
    await pad('confirm');await modal.waitFor();
    const speed=modal.getByRole('slider',{name:'指针速度'});await speed.focus();await pad('confirm');await pad('slider-increase');
    assert(Number(await speed.inputValue())>100);
    await pad('back');assert(await modal.isVisible());
    assert.equal(await speed.inputValue(),'100');
    await pad('confirm');await pad('slider-increase');await pad('confirm');assert(Number(await speed.inputValue())>100);
    await modal.getByRole('button',{name:'保存配置'}).focus();await pad('confirm');await modal.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.writes[0].preset),2);
    await page.getByRole('button',{name:'鼠标配置',exact:true}).click();await page.getByRole('option',{name:'Steam Xbox 桌面'}).click();
    await page.waitForFunction(()=>window.writes.length===2&&window.writes[1].right===1);
    await trigger.focus();await pad('confirm');await modal.waitFor();assert(await modal.getByRole('button',{name:'次键层'}).isDisabled());
    await modal.getByRole('button',{name:'主键层'}).focus();await pad('nav-right');
    assert(!(await modal.getByRole('button',{name:'次键层'}).evaluate(el=>el===document.activeElement)));
    await pad('back');await modal.waitFor({state:'detached'});
    await page.getByRole('button',{name:'关闭',exact:true}).click();await trigger.waitFor({state:'detached'});
    await page.getByRole('button',{name:'自动',exact:true}).click();await trigger.waitFor();
    await page.getByRole('button',{name:'JoyXoff',exact:true}).click();await trigger.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);cases.push({width:1280,height,passed:true});await page.close();
  }
  for(const [file,digest] of [...sources])assert.equal(hash(await fs.readFile(file)),digest,`source changed: ${file}`);
  await fs.writeFile(path.join(out,'browser-result.json'),JSON.stringify({cases,screenshotHashes,jsSha256:hash(js),sources:Object.fromEntries(sources)},null,2));
  console.log(`DESKTOP_MOUSE_BROWSER=${cases.length} SCENARIOS`);
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
}
