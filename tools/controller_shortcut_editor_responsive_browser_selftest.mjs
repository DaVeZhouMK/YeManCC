// Real shortcut editor / shared components in Chromium. Native and user storage are mocked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
const root=process.cwd(), req=createRequire(path.join(root,'package.json'));
const {build}=req('esbuild'), {parse,compileScript,compileStyle}=req('vue/compiler-sfc');
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';
await withBrowserFixtureOutput(process.env.YMCC_UI_BROWSER_OUT, async out => {
const {launchBootBrowser,workspaceChromium}=await import('./boot_modes_fixture/harness.mjs');
const baseline=process.env.YMCC_EDITOR_BASELINE;
const styles=[];
const mocks={
  '@/bridge/ipc': 'export class IpcTimeoutError extends Error{};export function on(){return ()=>{}};export const isNativeRuntime=false;export async function invoke(){return {}}',
  '@/bridge/uiLifecycle': 'export function isUiVisible(){return true};export function isUiPowerReady(s){return !!s&&s.known!==false&&s.phase==="ready"&&!s.notificationPending};export function onUiVisibilityChange(){return ()=>{}}',
  '@/bridge/yeman': 'export async function summonGet(){return structuredClone(window.__fixture.gamepad)};export async function summonSet(p){window.__fixture.nativeWrites++;Object.assign(window.__fixture.gamepad,p);return summonGet()};export async function oemKeysGet(){return structuredClone(window.__fixture.oem)};export async function setShortcutRecording(){window.__fixture.recordingCalls++;return {ok:true}}',
  '@/bridge/settingsRepository': 'export async function loadSettings(){return structuredClone(window.__fixture.settings)};export async function compareAndSwapInputSettings(){window.__fixture.writes++;return {ok:false,reason:"fixture-only"}}',
  '@/bridge/api': 'export const fs={},settingsStore={},shell={},windowApi={controllerEditorWidth:async()=>({ok:false}),startResize:async()=>false}',
  '@/gamepad/focus': 'export function focusGamepadElement(node){node?.focus()};export function getGamepadPopupPlacement(){return {style:{},above:false}}',
};
mocks['@/bridge/yeman']+=`
 export async function getShortcutRecordingState(){return {active:false,reason:'recording-session-mismatch'}}
 export async function syncSummonShortcutRules(){window.__fixture.nativeWrites++;throw Error('unexpected layout write')}
`;
const result=await build({stdin:{resolveDir:root,loader:'ts',contents:
  "import {createApp} from 'vue';import Editor from './src/views/ControllerShortcutEditorView.vue';"+
  "import {normalizeSettings} from './src/bridge/settingsRepository.ts';"+
  "import {NATIVE_DEFAULT_SHORTCUTS,nativeDefaultRule,newControllerShortcutRule,CONTROLLER_SHORTCUT_ACTIONS} from './src/bridge/controllerShortcutRules.ts';"+
  "const gamepad={enabled:true,mouseBackend:'joyxoff',...Object.fromEntries(NATIVE_DEFAULT_SHORTCUTS.map(d=>[d.defaultKey,true]))};"+
  "const custom=CONTROLLER_SHORTCUT_ACTIONS.filter(a=>a.available&&!NATIVE_DEFAULT_SHORTCUTS.some(d=>d.actionId===a.id)).map((a,i)=>({...newControllerShortcutRule('fixture-'+i,a.id),params:Object.fromEntries((a.parameters||[]).map(p=>[p.id,p.options?.[0]?.value??p.default])),trigger:'hold',holdMs:2000,inputs:[{source:'controller',code:'lb'},{source:'controller',code:'rb'}]}));"+
  "window.__fixture={gamepad,writes:0,nativeWrites:0,recordingCalls:0,closes:0,oem:{familyId:'fixture',supported:true,keys:[...Array.from({length:4},(_,i)=>({keyId:'back'+(i+1),label:'M'+(i+1),backIndex:i+1,triggerCapability:'all'})),{keyId:'special',label:'专用键',backIndex:null,triggerCapability:'all'}]},settings:normalizeSettings({input:{buttonMapping:{rules:{schemaVersion:2,shortcutRules:[...NATIVE_DEFAULT_SHORTCUTS.map(d=>nativeDefaultRule(d.defaultKey)),...custom]}}}})};"+
  "window.__fixture.settings.input.buttonMapping.rules.shortcutRules.unshift({...newControllerShortcutRule('mixed-control','monitor.toggle'),inputs:[{source:'controller',code:'lb'},{source:'keyboard',code:'KeyK'}]});"+
  "createApp(Editor,{onClose(){window.__fixture.closes++}}).mount('#app');"},
  bundle:true,write:false,format:'iife',platform:'browser',target:'es2020',loader:{'.svg':'dataurl','.png':'dataurl'},plugins:[{name:'real-editor-fixture',setup(b){
    b.onResolve({filter:/^@\//},args=>mocks[args.path]?{path:args.path,namespace:'mock'}:{path:(()=>{const p=path.join(root,'src',args.path.slice(2));return [p,p+'.ts',p+'.js',path.join(p,'index.ts')].find(f=>fs.existsSync(f)&&fs.statSync(f).isFile())||p})()});
    b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));
    b.onLoad({filter:/\.vue$/},args=>{
      const source=baseline&&args.path.endsWith('ControllerShortcutEditorView.vue')?fs.readFileSync(baseline,'utf8'):fs.readFileSync(args.path,'utf8');
      const {descriptor}=parse(source,{filename:args.path});const id='data-v-'+createHash('sha1').update(args.path).digest('hex').slice(0,8);
      const compiled=compileScript(descriptor,{id,inlineTemplate:true});
      for(const style of descriptor.styles){const css=compileStyle({source:style.content,filename:args.path,id,scoped:style.scoped});assert.equal(css.errors.length,0);styles.push(css.code);}
      return {contents:compiled.content.replace('export default','const _component =')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(args.path)};
    });
  }}]});
const js=result.outputFiles[0].text;
const css=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\n'+styles.join('\n');
const html='<!doctype html><meta charset="utf-8"><title>Shortcut editor responsive validation</title><style>'+css+'\nbody{background:var(--bg-solid)}</style><main id="app"></main><script src="/fixture.js"></script>';
const server=createServer((request,response)=>{if(request.url?.startsWith('/gamepad-base.png')){response.setHeader('Content-Type','image/png');response.end(fs.readFileSync(path.join(root,'public/gamepad-base.png')));return}response.setHeader('Content-Type',request.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');response.end(request.url==='/fixture.js'?js:html)});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const errors=[],cases=[],layouts=[],screenshots=[],visualRects=[];let browser,session;
const matrix=[
  {name:'1080p-100',width:1920,height:1080,dpr:1},
  {name:'1200p-100',width:1920,height:1200,dpr:1},
  {name:'1200p-150',width:1280,height:800,dpr:1.5},
  {name:'1280x800-100',width:1280,height:800,dpr:1},
  {name:'1280x720-100',width:1280,height:720,dpr:1},
  {name:'1080p-portrait-150',width:720,height:1280,dpr:1.5},
  {name:'1200p-portrait-150',width:800,height:1280,dpr:1.5},
  {name:'reference-normal',width:907,height:1217,dpr:1},
  {name:'reference-normal-scaled',width:726,height:974,dpr:1.25},
  {name:'reference-problem-150',width:596,height:798,dpr:1.5},
  {name:'1280x720-150-extra',width:854,height:480,dpr:1.5},
  {name:'narrow-extra',width:420,height:800,dpr:1},
];
async function checkLayout(page,name){
  const layout=await page.evaluate(()=>{
    const dialog=document.querySelector('.editor-dialog');
    const selectors=['.rule-row b','.rule-row small','.seg-main','.rule-row i','.input-slot-number','.input-slot-value','.oem-back-slot-name','.oem-back-slot-key','.oem-action','.oem-clear','.dd-selected-label','.parameter-grid>label>span','.parameter-toggle-action','.keyboard-key-action'];
    const clipped=[];
    for(const selector of selectors)for(const n of document.querySelectorAll(selector)){
      const r=n.getBoundingClientRect(),s=getComputedStyle(n);if(!r.width||!r.height)continue;
      const range=document.createRange();range.selectNodeContents(n);const text=range.getBoundingClientRect();
      const parent=n.closest('.dd-value');
      if((s.textOverflow==='ellipsis'&&s.overflow==='hidden'&&n.scrollWidth-n.clientWidth>2)||(!parent&&n.scrollHeight>n.clientHeight+1)||(parent&&(text.right>parent.getBoundingClientRect().right+1||text.bottom>parent.getBoundingClientRect().bottom+3)))clipped.push({selector,text:n.textContent.trim(),width:r.width,scroll:n.scrollWidth,height:r.height,clientHeight:n.clientHeight,scrollHeight:n.scrollHeight,textBounds:{right:text.right,bottom:text.bottom},parentBounds:parent?{right:parent.getBoundingClientRect().right,bottom:parent.getBoundingClientRect().bottom}:null});
    }
    const outside=[];for(const n of document.querySelectorAll('.editor-dialog button,.editor-dialog input,.editor-dialog .card')){const r=n.getBoundingClientRect();if(r.width&&r.height&&(r.left<dialog.getBoundingClientRect().left-1||r.right>dialog.getBoundingClientRect().right+1))outside.push(n.className)}
    const firstRows=[...document.querySelectorAll('.rule-row')].slice(0,3).map(n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width}});
    return {firstRows,client:dialog.clientWidth,scroll:dialog.scrollWidth,clipped,outside,columns:getComputedStyle(document.querySelector('.rule-list')).gridTemplateColumns,fonts:[...document.querySelectorAll('.action-trigger-grid .seg-main')].map(n=>getComputedStyle(n).fontSize)};
  });
  layouts.push({name,...layout});
  if(!baseline){const [first,second]=layout.firstRows;const columns=layout.columns.split(' ').length;assert([1,2].includes(columns),name+': readable paged rule columns');assert(columns===1?second.y>first.y:Math.abs(first.y-second.y)<=1,name+': rules follow the displayed grid');const rows=await page.locator('.rule-row').count();assert(rows>0&&rows<=10,name+': one bounded rule page');if(await page.locator('.rule-pagination button').last().isEnabled())assert.equal(rows,10,name+': full nonfinal page');assert(layout.scroll<=layout.client+1,name+': horizontal dialog overflow');assert.deepEqual(layout.clipped,[],name+': clipped control text');assert.deepEqual(layout.outside,[],name+': controls outside dialog');}
  cases.push(name+': two columns, complete control text and horizontal bounds');
}
async function selectRow(page,row){
  await row.click();
  const cancel=page.locator('.action-manage-cancel');
  if(await cancel.isVisible())await cancel.click();
}
async function selectRuleByText(page,text){
  const previous=page.locator('.rule-pagination button').first(),next=page.locator('.rule-pagination button').last();
  while(await previous.isEnabled())await previous.click();
  for(let n=0;n<100;n++){
    const rule=text==='mixed-control'?page.locator('[data-rule-id="'+await page.evaluate(()=>window.__fixture.settings.input.buttonMapping.rules.shortcutRules[0].id)+'"]'):page.locator('.rule-row').filter({hasText:text});
    if(await rule.count()){await selectRow(page,rule.first());return;}
    if(!(await next.isEnabled()))break;
    await next.click();
  }
  throw new Error('Rule not reachable through pagination: '+text);
}
try{
  session=await launchBootBrowser(workspaceChromium,{executablePath:process.env.YMCC_UI_BROWSER_EXE});
  browser=session.browser;
  for(const size of matrix){
    const context=await browser.newContext({viewport:{width:size.width,height:size.height},deviceScaleFactor:size.dpr});
    const page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));
    await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForSelector('.rule-row');
    await selectRuleByText(page,'虚拟手柄开关');
    const modern=await page.locator('.combo-input-editor').count()>0;
    await page.locator(modern?'.edit-column .io-flow':'.edit-column .card-head').scrollIntoViewIfNeeded();
    await checkLayout(page,size.name+' / controller');
    if(modern){
      await selectRuleByText(page,'mixed-control');
      await page.locator('.mixed-notice').waitFor();
      await checkLayout(page,size.name+' / keyboard');
      await page.locator('.input-methods').getByRole('button',{name:'专用键 / 背键'}).click();
      await page.locator('[data-oem-picker]').waitFor();
      await checkLayout(page,size.name+' / oem');
      await page.locator('.input-methods').getByRole('button',{name:'录制输入'}).click();
    }else{
    for(const [mode,label] of [['keyboard','键盘 + 鼠标'],['oem','背部和专用']]){
      await page.getByRole('button',{name:label,exact:true}).click();await checkLayout(page,size.name+' / '+mode);
    }
    await page.getByRole('button',{name:'手柄录制',exact:true}).click();
    }
    // Capture the default/native view for exact before/after visual comparisons.
    await selectRuleByText(page,'呼出 YMCC');
    await page.evaluate(()=>document.querySelector('.editor-dialog').scrollTop=0);
    await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(160);
    const image=path.join(out,'editor-'+size.name+'.png');if(process.env.YMCC_UI_BROWSER_OUT){await page.screenshot({path:image});screenshots.push(image);}
    visualRects.push({name:size.name,dpr:size.dpr,preview:await page.locator('.gamepad-visualizer, .viz').first().boundingBox()});
    // Every available action, including keyboard grids and multi-parameter forms.
    if(size.name==='reference-problem-150'||size.name==='1280x720-100'||size.name==='narrow-extra'){
      let actionIndex=0;
      for(let p=0;p<100;p++){
        const count=await page.locator('.rule-row').count();
        for(let i=0;i<count;i++){await selectRow(page,page.locator('.rule-row').nth(i));await checkLayout(page,size.name+' / action '+(actionIndex++))}
        const next=page.locator('.rule-pagination button').last();if(!(await next.isEnabled()))break;await next.click();
      }
    }
    if(size.name==='reference-problem-150'){
      await selectRuleByText(page,'虚拟手柄开关');
      for(const trigger of ['按下','长按','松开','双击','连发']){
        await page.locator('.action-trigger-grid .seg-btn').filter({hasText:trigger}).click();
        await checkLayout(page,size.name+' / trigger '+trigger);
      }
      await page.setViewportSize({width:1280,height:720});
      await checkLayout(page,size.name+' / live resize');
      assert((await page.locator(modern?'.rule-row.active':'.edit-column .card-head h3').textContent()).includes('虚拟手柄开关'));
    }
    assert.equal(await page.evaluate(()=>window.__fixture.writes),0);assert.equal(await page.evaluate(()=>window.__fixture.nativeWrites),0);
    // All bottom actions remain reachable by vertical scrolling; resize never saves.
    await page.locator('.apply-action').scrollIntoViewIfNeeded();assert.equal(await page.locator('.apply-action').isVisible(),true);
    await context.close();
  }
  assert.deepEqual(errors,[]);
  const report={suite:'Shortcut editor responsive UI',baseline:Boolean(baseline),passed:cases.length,cases,layouts,screenshots,visualRects,pageErrors:errors,scope:'real Vue editor and shared CSS/components, mock native/user storage; CSS viewport + DPR, not installed WebView2'};
  fs.writeFileSync(path.join(out,'browser-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,clipped:layouts.filter(x=>x.clipped.length||x.outside.length||x.scroll>x.client+1),screenshots},null,2));
}finally{try{await session?.close();}finally{await new Promise(resolve=>server.close(resolve));}}
});
