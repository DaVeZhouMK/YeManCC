// Real shortcut editor + schema rendered in Chromium; native storage/recorder mocked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(root, 'package.json'));
const { build } = req('esbuild'), { parse, compileScript, compileStyle } = req('vue/compiler-sfc');
import {fixtureBrowserExecutable,resolveHwinfoInput,withHwinfoFixtureOutput,withFreshFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||path.resolve(root,'../../../Temp/YMCC-StaticBlockedUI-Dependencies/node_modules');
assert(path.isAbsolute(runtime));
resolveHwinfoInput(path.join(runtime,'playwright/package.json'));
const driver=createRequire(path.join(runtime,'_input-shortcut-test.cjs'));
const playwright=resolveHwinfoInput(driver.resolve('playwright'));
const executablePath=fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE);
// Current action picker is the default. Keep the retired select UI separately reproducible.
const mode=process.argv[2]??'--toggle-only';
assert(process.argv.length<=3&&['--toggle-only','--legacy-select'].includes(mode),'Unknown shortcut fixture mode');
const requested=process.env.YMCC_SHORTCUT_BROWSER_OUT;
if(requested)await withFreshFixtureOutput(requested,scratch,{boundedOutput:true});
else await scratch(null);
async function scratch(report){
  return withHwinfoFixtureOutput(null,'browser',async dir=>{
    const keys=['TMP','TEMP','TMPDIR','ESBUILD_TEMP_DIR','HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CHROME_CRASHPAD_DATABASE_PATH'];
    const prior=keys.map(key=>process.env[key]);
    try{
      for(const key of keys)process.env[key]=dir;
      await run(report||dir);
    }finally{
      keys.forEach((key,i)=>{if(prior[i]===undefined)delete process.env[key];else process.env[key]=prior[i];});
    }
  },{logCleanup:console.error});
}
async function run(out){
const {chromium}=driver(playwright);
const styles = [], errors = [], cases = [], screenshots = [];
const mocks = {
  '@/router':"export const ROUTES=[{path:'/schedule',title:'性能调度'},{path:'/fan',title:'风扇控制'},{path:'/button-mapping',title:'控制器'}]",
  '@/bridge/performanceSchedule':"export async function loadPerformanceSchedule(){return {enabled:false}}",
  '@/bridge/ipc': "export class IpcTimeoutError extends Error{};export const isNativeRuntime=true;const listeners=new Set(),powerListeners=new Set(),stops=new Set(),pads=new Set();window.__padCapture=data=>{for(const fn of pads)fn(data)};window.__stopCapture=session=>{for(const fn of stops)fn({session,reason:'fixture-owner-change'})};let revision=1,phase='ready',serial=0,sequence=0;const power=()=>({known:true,phase,generation:1,suspendSerial:serial,observedNotificationSequence:sequence,publicationRevision:revision,notificationPending:false,hardwareWritesAllowed:phase==='ready'});window.__advancePower=(next='ready')=>{if(phase!==next){sequence++;if(next==='suspended')serial++;phase=next}revision++;for(const fn of powerListeners)fn(power())};export function on(name,fn){const set=name==='shortcut.recording.gamepad'?pads:name==='shortcut.recording.stopped'?stops:name==='power.lifecycleChanged'?powerListeners:name==='gamepad.state'?listeners:null;set?.add(fn);return ()=>set?.delete(fn)};export function emitNativeEvent(){};let last=null;export function getLastGamepadState(){return last};window.__publishPolicy=blocked=>{last={virtualTargetPolicy:{steamDeckSelfOutputBlocked:blocked,reason:blocked?'physical-steamdeck-self-output-blocked':''}};for(const fn of listeners)fn(last)};export async function invoke(command,payload){if(command==='diagnostics.frontendTrace'){const d=JSON.parse(payload.message);if(d.stage==='nav-done')window.__navReceipt=d;if(window.__navWire&&d.action==='page-next'){if(window.__navWire.length>=17)throw Error('trace limit');window.__navWire.push(payload.message)}return {ok:true}}if(command==='power.lifecycle')return power();throw Error('Unexpected IPC: '+command)}",
  '@/bridge/yeman': "export async function summonGet(){return structuredClone(window.__fixture.gamepad)};export async function summonSet(value){Object.assign(window.__fixture.gamepad,value);return summonGet()};export async function oemKeysGet(){return structuredClone(window.__fixture.catalog??{supported:false,familyId:'fixture',keys:[]})};export async function setShortcutRecording(active,session){const f=window.__fixture;if(!session||(active?!!f.session:f.session!==session)){if(!active)f.rejectedStop=session;return {active:false,reason:'recording-session-mismatch'}}f.session=active?session:null;f.recordings.push(active);if(active&&f.holdArm){f.holdArm=false;await new Promise(resolve=>{f.releaseArm=resolve})}return {ok:true,active,session,suppression:{requested:true,applied:true}}};export async function getShortcutRecordingState(session){return {active:!!session&&window.__fixture.session===session,session,suppression:{requested:true,applied:true}}};import {NATIVE_DEFAULT_SHORTCUTS,readControllerShortcutRules} from '@/bridge/controllerShortcutRules';export async function syncSummonShortcutRules(container){const f=window.__fixture;f.syncCount=(f.syncCount||0)+1;if(f.holdSync){f.holdSync=false;await new Promise(resolve=>{f.releaseSync=resolve})}if(f.syncFail)throw Error('fixture native sync unavailable');const rules=readControllerShortcutRules(container);return summonSet(Object.fromEntries(NATIVE_DEFAULT_SHORTCUTS.map(({defaultKey})=>[defaultKey,rules.some(r=>r.origin==='native-default'&&r.defaultKey===defaultKey&&r.enabled)])))}",
  '@/bridge/settingsRepository': "import {evaluateInputCasWrite} from './src/bridge/settingsRepository.ts';export async function loadSettings(){return structuredClone(window.__fixture.settings)};export async function compareAndSwapInputSettings(revision,patch,current){const f=window.__fixture;if(f.holdWrite){f.holdWrite=false;await new Promise(resolve=>{f.releaseWrite=resolve})}if(f.blockBeforeCommit){f.blockBeforeCommit=false;window.__publishPolicy(true)}if(current&&!current())return {ok:false,reason:'cancelled',currentRevision:f.settings.input.revision,value:structuredClone(f.settings.input)};f.patches.push(JSON.parse(JSON.stringify(patch)));if(f.raceWrites>0){f.raceWrites--;f.settings.input.revision++;f.settings.input.buttonMapping.rules.futureMapping.concurrent++}const result=evaluateInputCasWrite(f.settings.input,revision,patch,!f.failSave);if(result.ok)f.settings.input=result.value;return result}",
  '@/bridge/api': "export const fs={},settingsStore={},windowApi={controllerEditorWidth:async()=>({ok:false}),startResize:async()=>false}",
  '@/gamepad/focus': "export function focusGamepadElement(n){n?.focus()}",
  '@/components/GamepadVisualizer.vue': "import {h} from 'vue';export default {render(){return h('div',{'data-fixture-mirror':true},'输入镜像')}}",
  // Native dropdown mechanics are independently covered; expose its real
  // editor props/options through a semantic select for deterministic choices.
  '@/components/Dropdown.vue': "import {h} from 'vue';export default {props:['modelValue','options','disabled','commit'],emits:['update:modelValue'],setup(p,{emit}){return ()=>h('select',{value:p.modelValue,disabled:p.disabled,onChange:e=>p.commit?p.commit(e.target.value,()=>{}):emit('update:modelValue',e.target.value)},p.options.map(o=>h('option',{value:o.value,disabled:o.disabled},o.label)))}}",
};
if(mode==='--toggle-only'){
  delete mocks['@/components/Dropdown.vue'];
  delete mocks['@/gamepad/focus'];
}
const result = await build({stdin:{resolveDir:root,loader:'ts',contents: `
  import {createApp} from 'vue';import Page from './src/views/ControllerShortcutEditorView.vue';
  import {normalizeSettings} from './src/bridge/settingsRepository.ts';
  import {NATIVE_DEFAULT_SHORTCUTS,newControllerShortcutRule,defaultParameters} from './src/bridge/controllerShortcutRules.ts';
  import {getSharedPowerLifecycle} from './src/bridge/powerLifecycleState.ts';
  window.__readPower=getSharedPowerLifecycle;
  import {startGamepad} from './src/gamepad/engine.ts';
  import {enqueueGamepadTask,gamepadSerialPending} from './src/gamepad/serial.ts';
  window.__padPending=gamepadSerialPending;
  window.__padFence=()=>enqueueGamepadTask(()=>{});
  import {nextTick} from 'vue';
  window.__startShortcutPad=()=>{
    window.__shortcutRouter={currentRoute:{value:{path:'/button-mapping'}},push:async()=>{}};
    window.__stopShortcutPad=startGamepad({router:window.__shortcutRouter});
  };
  window.__shortcutPad=async (action,offset=0)=>{
    const p=getSharedPowerLifecycle();
    const provenance={inputPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],inputPowerPublicationRevision:p.publicationRevision+offset};
    window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,provenance}}));
    await enqueueGamepadTask(()=>{});
    await nextTick();
  };
  const initial=normalizeSettings({startupDesired:{virtualGamepadPersona:'disabled',gyroPreset:'off'},input:{outputTarget:{persona:'elite',buttonMappingEnabled:true,gyroEnabled:true,futureTarget:{keep:true}},gyroMotion:{enabled:true,preset:'racing',presets:{fps:{gyroMultiplier:1.7}}},buttonMapping:{rules:{futureMapping:{keep:true},shortcutRules:[{...newControllerShortcutRule('user-switch','input.gyroToggle'),params:{preset:'fps'},futureRule:{keep:true}},...['app.exit','performance.autoAdjust','performance.editMode','performance.switchMode'].map(id=>({...newControllerShortcutRule('hidden-'+id,id),inputs:[],params:{...defaultParameters(id),legacyMarker:id}}))]}}}});
  window.__fixture={settings:initial,gamepad:Object.fromEntries(NATIVE_DEFAULT_SHORTCUTS.map(d=>[d.defaultKey,false])),patches:[],closes:0,recordings:[]};
  let app;window.__unmountShortcut=()=>app.unmount();window.__mount=()=>{app=createApp(Page,{onClose:()=>window.__fixture.closes++});app.mount('#app')};window.__remount=()=>{app.unmount();window.__mount()};window.__mount();
`},bundle:true,loader:{'.svg':'dataurl','.png':'dataurl'},write:false,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'shortcut-editor-fixture',setup(b){
  b.onResolve({filter:/.*/},args=>{
    if(args.path==='./api'&&args.importer.endsWith('settingsRepository.ts'))return {path:'@/bridge/api',namespace:'fixture'};
    if(args.path==='./ipc'&&args.importer.startsWith(path.join(root,'src','bridge')))return {path:'@/bridge/ipc',namespace:'fixture'};
    if(args.path in mocks)return {path:args.path,namespace:'fixture'};
  });
  b.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));
  b.onLoad({filter:/\.vue$/},args=>{
    const {descriptor,errors}=parse(fs.readFileSync(args.path,'utf8'),{filename:args.path});assert.deepEqual(errors,[]);
    const id='data-v-'+createHash('sha256').update(args.path).digest('hex').slice(0,8);
    const compiled=compileScript(descriptor,{id,inlineTemplate:true});
    for(const style of descriptor.styles){const css=compileStyle({source:style.content,filename:args.path,id,scoped:style.scoped});assert.deepEqual(css.errors,[]);styles.push(css.code);}
    return {contents:compiled.content.replace('export default','const _component =')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(args.path)};
  });
}}]});
const js=result.outputFiles[0].text;
const css=fs.readFileSync(path.join(root,'src/styles/tokens.css'),'utf8')+'\n'+styles.join('\n');
const html='<!doctype html><meta charset="utf-8"><title>Input shortcut editor validation</title><style>'+css+'\nbody{margin:0;background:var(--bg-solid);font-family:system-ui}select{max-width:100%;background:var(--bg-panel);color:var(--text);border:1px solid var(--accent);border-radius:6px;min-height:30px}</style><main id="app"></main><script src="/fixture.js"></script>';
const server=createServer((request,response)=>{response.setHeader('Content-Type',request.url==='/fixture.js'?'text/javascript; charset=utf-8':'text/html; charset=utf-8');response.end(request.url==='/fixture.js'?js:html)});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath});
  const page=await browser.newPage({viewport:{width:1280,height:800}});page.on('pageerror',error=>{errors.push(error.message);console.error(error.message)});
  page.setDefaultTimeout(4000);
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.locator('.output-summary').waitFor();
  const original=await page.evaluate(()=>structuredClone(window.__fixture.settings));
  if(mode==='--toggle-only'){
    const summary=page.locator('.output-summary');
    const trigger=page.locator('.parameter-grid .dd-trigger');
    const labels={fps:'FPS射击',racing:'赛车',custom:'自定义',steam:'Steam',steamdeck:'SteamDeck','dualsense-edge':'PS5',elite:'Xbox'};
    const menu=page.locator('.dd-menu:visible');
    const options=menu.locator('[role=option]');
    async function inspectOptions(read){
      await trigger.click();
      await menu.waitFor();
      const value=await read();
      await page.keyboard.press('Escape');
      await menu.waitFor({state:'hidden'});
      return value;
    }
    const optionLabels=()=>inspectOptions(()=>options.locator('.dd-opt-label').evaluateAll(nodes=>nodes.map(el=>el.textContent.trim())));
    const deckDisabled=()=>inspectOptions(()=>options.filter({hasText:/^SteamDeck/}).isDisabled());
    const preset={
      waitFor:()=>trigger.waitFor(),
      async inputValue(){
        const label=(await trigger.locator('.dd-selected-label').innerText()).replace('（本机不可用）','');
        return Object.keys(labels).find(key=>labels[key]===label);
      },
      async selectOption(value){
        await trigger.click();
        await menu.waitFor();
        await options.filter({has:page.getByText(labels[value],{exact:true})}).click();
        await menu.waitFor({state:'hidden'});
      },
    };
    const pick=async label=>{
      await summary.click();
      const picker=page.locator('.output-picker');
      await picker.getByText('输入功能',{exact:true}).click();
      await picker.locator('.output-choice').filter({hasText:label}).click();
      await picker.waitFor({state:'hidden'});
    };
    assert.match(await summary.innerText(),/陀螺仪预设切换/);
    assert.equal(await preset.inputValue(),'fps');
    assert.equal(original.input.buttonMapping.rules.shortcutRules.length,5);
    assert.equal(await page.locator('.rule-list .rule-row').count(),1);
    assert.match(await page.locator('.output-help').textContent(),/不记忆/);
    for(const value of ['racing','custom','steam','fps']){
      await preset.selectOption(value);
      assert.equal(await preset.inputValue(),value);
    }
    await pick('虚拟手柄开关');
    assert.match(await summary.innerText(),/虚拟手柄开关/);
    assert.deepEqual(await optionLabels(),['SteamDeck','PS5','Xbox']);
    assert.equal(await preset.inputValue(),'steamdeck');
    for(const value of ['elite','steamdeck','dualsense-edge']){
      await preset.selectOption(value);
      assert.equal(await preset.inputValue(),value);
    }
    cases.push('All gyro and controller presets are selectable without an implicit save');
    assert.equal(await preset.inputValue(),'dualsense-edge');
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),0);
    await page.getByText('应用保存',{exact:true}).click();
    await page.waitForFunction(()=>window.__fixture.patches.length===1);
    const verify=async(actionId,value)=>{
      const state=await page.evaluate(()=>window.__fixture.settings);
      const rules=state.input.buttonMapping.rules.shortcutRules;
      assert.equal(rules[0].actionId,actionId);
      assert.equal(rules[0].params.preset,value);
      assert.deepEqual(rules.slice(1),original.input.buttonMapping.rules.shortcutRules.slice(1));
      assert.deepEqual(state.input.gyroMotion,original.input.gyroMotion);
      assert.deepEqual(state.input.outputTarget,original.input.outputTarget);
      assert.deepEqual(state.startupDesired,original.startupDesired);
      await page.evaluate(()=>window.__remount());
      await preset.waitFor();
      assert.equal(await preset.inputValue(),value);
      cases.push(actionId+' '+value+' saved and reloaded; hidden rules and active settings unchanged');
    };
    await verify('input.virtualGamepadToggle','dualsense-edge');
    await pick('陀螺仪预设切换');
    assert.deepEqual(await optionLabels(),['FPS射击','赛车','自定义','Steam']);
    await preset.selectOption('racing');
    await page.getByText('应用保存',{exact:true}).click();
    await page.waitForFunction(()=>window.__fixture.patches.length===2);
    await verify('input.gyroToggle','racing');
    const overlay={identity:'dedicated-game',sessionId:'fixture-session',outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true},gyroMotion:{enabled:true,preset:'steam'}};
    await page.evaluate(value=>{
      const f=window.__fixture;
      f.settings.input.gameOverride=value;
      f.failSave=true;
      window.__remount();
    },overlay);
    await preset.waitFor();
    assert.equal(await preset.inputValue(),'racing');
    const snapshot=()=>page.evaluate(()=>({settings:window.__fixture.settings,gamepad:window.__fixture.gamepad}));
    const baseline=await snapshot();
    await preset.selectOption('custom');
    const apply=page.getByText('应用保存',{exact:true});
    await apply.click();
    const failure=page.getByText('保存失败，草稿已保留，请重试。',{exact:true});
    await failure.first().waitFor();
    assert.equal(await preset.inputValue(),'custom');
    assert.deepEqual(await snapshot(),baseline);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),3);
    cases.push('Failed shortcut write keeps the draft, legacy overlay and native shortcut state intact');
    await page.evaluate(()=>{window.__fixture.failSave=false;});
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.patches.length===4);
    await failure.first().waitFor({state:'hidden'});
    const committed=await snapshot();
    // evaluateInputCas retires legacy gameOverride only on successful global writes.
    assert.deepEqual(baseline.settings.input.gameOverride,overlay);
    assert.equal(committed.settings.input.gameOverride,null);
    assert.equal(committed.settings.input.applyStatus,'saved-pending');
    assert.equal(committed.settings.input.hostAcknowledgedRevision,null);
    assert.equal(committed.settings.input.revision,baseline.settings.input.revision+1);
    await verify('input.gyroToggle','custom');
    assert.deepEqual(await page.evaluate(()=>window.__fixture.recordings),[]);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),4);
    await preset.selectOption('steam');
    const concurrent=await page.evaluate(()=>{
      const input=window.__fixture.settings.input;
      input.revision++;
      input.buttonMapping.rules.futureMapping={keep:true,concurrent:17};
      return input.revision;
    });
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.patches.length===6);
    const merged=(await snapshot()).settings.input;
    assert.equal(merged.revision,concurrent+1);
    assert.deepEqual(merged.buttonMapping.rules.futureMapping,{keep:true,concurrent:17});
    assert.equal(merged.applyStatus,'saved-pending');
    await verify('input.gyroToggle','steam');
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),6);
    cases.push('One CAS retry preserves a concurrent unrelated mapping edit');
    await preset.selectOption('fps');
    await page.evaluate(()=>{window.__fixture.raceWrites=2;});
    await apply.click();
    await page.getByText('配置仍在变更，草稿已保留，请稍后再次应用。',{exact:true}).first().waitFor();
    assert.equal(await preset.inputValue(),'fps');
    const contested=(await snapshot()).settings.input;
    assert.equal(contested.revision,merged.revision+2);
    assert.equal(contested.buttonMapping.rules.shortcutRules[0].params.preset,'steam');
    assert.equal(contested.buttonMapping.rules.futureMapping.concurrent,19);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),8);
    cases.push('Repeated revision conflict stops after one retry and preserves the draft');
    await apply.click();
    await page.waitForFunction(revision=>window.__fixture.settings.input.revision===revision,contested.revision+1);
    await verify('input.gyroToggle','fps');
    const finalInput=(await snapshot()).settings.input;
    assert.equal(finalInput.revision,contested.revision+1);
    assert.deepEqual(finalInput.buttonMapping.rules.futureMapping,contested.buttonMapping.rules.futureMapping);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),10);
    const record=page.locator('.record-action');
    const startCapture=async()=>{
      await record.click();
      await page.locator('.record-action.recording').waitFor();
      return page.evaluate(()=>window.__fixture.session);
    };
    const beforeCapture=await snapshot();
    const firstSession=await startCapture();
    assert(firstSession);
    await record.click();
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.recordings),[true,false]);
    assert.deepEqual(await snapshot(),beforeCapture);
    cases.push('Cancelling keyboard recording releases exactly one capture without saving');
    const secondSession=await startCapture();
    assert(secondSession&&secondSession!==firstSession);
    await page.keyboard.press('Control+k');
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.recordings),[true,false,true,false]);
    assert.deepEqual(await snapshot(),beforeCapture);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),10);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 2\/4 个输入项：Ctrl \+ K/);
    assert.match(await page.locator('.rule-row.active').innerText(),/Ctrl \+ K/);
    await page.evaluate(()=>window.__remount());
    await preset.waitFor();
    cases.push('A fresh keyboard chord ends capture without persisting the new draft');
    assert.match(await page.locator('.rule-row.active').innerText(),/LB \+ RB/);
    await page.evaluate(()=>{window.__fixture.holdArm=true;});
    await record.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseArm==='function');
    const oldSession=await page.evaluate(()=>window.__fixture.session);
    assert(oldSession);
    await page.evaluate(()=>window.__remount());
    await page.waitForFunction(()=>!window.__fixture.session);
    await preset.waitFor();
    const liveSession=await startCapture();
    assert(liveSession&&liveSession!==oldSession);
    assert.notEqual(await page.evaluate(()=>window.__fixture.rejectedStop),oldSession);
    await page.evaluate(()=>window.__fixture.releaseArm());
    await page.waitForFunction(id=>window.__fixture.rejectedStop===id,oldSession);
    assert.equal(await page.evaluate(()=>window.__fixture.session),liveSession);
    assert(await page.locator('.record-action.recording').isVisible());
    await record.click();
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.deepEqual(await page.evaluate(()=>window.__fixture.recordings),[true,false,true,false,true,false,true,false]);
    assert.deepEqual(await snapshot(),beforeCapture);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),10);
    cases.push('Late arm receipt after remount cannot cancel or revive another capture session');
    const conflict=page.getByText('此动作已被其他页面修改，当前草稿已保留；请重新读取后再编辑。',{exact:true});
    for(const [i,operation] of ['replace','delete'].entries()){
      await preset.selectOption('custom');
      const remote=await page.evaluate(operation=>{
        const f=window.__fixture;
        const rules=f.settings.input.buttonMapping.rules.shortcutRules;
        if(operation==='replace')rules[0].params.preset='steam';
        else rules.shift();
        f.settings.input.revision++;
        return {settings:f.settings,gamepad:f.gamepad};
      },operation);
      await apply.click();
      await conflict.first().waitFor();
      assert.equal(await preset.inputValue(),'custom');
      assert.deepEqual(await snapshot(),remote);
      assert.equal(await page.evaluate(()=>window.__fixture.patches.length),11+i);
      await page.evaluate(()=>window.__remount());
      await conflict.first().waitFor({state:'hidden'});
      if(operation==='replace'){
        await preset.waitFor();
        assert.equal(await preset.inputValue(),'steam');
      }else{
        await page.getByText('Y · 新建动作',{exact:true}).first().waitFor();
        assert.equal(await page.locator('.rule-list .rule-row').count(),0);
        assert.equal(await page.locator('.output-summary').count(),0);
      }
      assert.deepEqual(await snapshot(),remote);
      cases.push('Concurrent rule '+operation+' keeps the local draft until reload and never overwrites remote state');
    }
    assert.deepEqual(errors,[]);
    const hiddenOnly=await snapshot();
    assert.equal(hiddenOnly.settings.input.buttonMapping.rules.shortcutRules.length,4);
    await page.locator('.new-action').click();
    await page.locator('.creation-cancel').waitFor();
    assert(await page.locator('.new-action').isDisabled());
    const rows=page.locator('.rule-list .rule-row');
    assert.equal(await rows.count(),1);
    assert(await rows.evaluate(el=>el.classList.contains('creating')));
    const newId=await rows.getAttribute('data-rule-id');
    assert(newId&&!hiddenOnly.settings.input.buttonMapping.rules.shortcutRules.some(rule=>rule.id===newId));
    await page.locator('.creation-cancel').click();
    await page.locator('.empty-editor').waitFor();
    assert.equal(await rows.count(),0);
    assert.deepEqual(await snapshot(),hiddenOnly);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),12);
    cases.push('Cancelling a new action never exposes or rewrites hidden shortcuts');
    // Independent baseline: the deletion scenario above intentionally left no visible rule.
    await page.evaluate(settings=>{
      window.__fixture.settings=settings;
      window.__remount();
    },original);
    await preset.waitFor();
    const choices=[
      ['steam','Steam 键','前端呼出'],
      ['steamQuickAccess','Steam 三点键','前端呼出'],
      ['ps','PS','输入功能'],
      ['xbox','Xbox','输入功能'],
      ['gamebar','Gamebar【Win+G】','输入功能'],
    ];
    const picker=page.locator('.output-picker');
    const openGroup=async group=>{
      await summary.click();
      await picker.getByText(group,{exact:true}).click();
    };
    for(const [index,[button,label,group]] of choices.entries()){
      await openGroup(group);
      const entry=picker.locator('.output-choice').filter({has:page.getByText(label,{exact:true})});
      await entry.click();
      await picker.waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>window.__fixture.patches.length),12+index);
      await apply.click();
      await page.waitForFunction(n=>window.__fixture.patches.length===n,13+index);
      const {settings}=await snapshot();
      const rules=settings.input.buttonMapping.rules.shortcutRules;
      assert.equal(rules[0].actionId,'input.frontendButton');
      assert.equal(rules[0].params.button,button);
      assert.deepEqual(rules.slice(1),original.input.buttonMapping.rules.shortcutRules.slice(1));
      assert.deepEqual(settings.input.outputTarget,original.input.outputTarget);
      assert.deepEqual(settings.input.gyroMotion,original.input.gyroMotion);
      await page.evaluate(()=>window.__remount());
      await openGroup(group);
      assert.equal(await entry.getAttribute('aria-pressed'),'true');
      assert.equal(await picker.locator('.output-choice[aria-pressed=true]').count(),1);
      await picker.getByText('取消',{exact:true}).click();
      await picker.waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>window.__fixture.patches.length),13+index);
      cases.push(button+' frontend shortcut selection persists without changing virtual or gyro intent');
    }
    await page.evaluate(()=>{
      const input=window.__fixture.settings.input;
      input.outputTarget={...input.outputTarget,persona:'disabled',buttonMappingEnabled:false,gyroEnabled:false};
      input.gyroMotion.enabled=false;
      input.revision++;
      window.__remount();
    });
    const off=await snapshot();
    for(const [index,[button,label,group]] of choices.slice(0,2).entries()){
      await openGroup(group);
      await picker.locator('.output-choice').filter({has:page.getByText(label,{exact:true})}).click();
      await apply.click();
      await page.waitForFunction(n=>window.__fixture.settings.input.revision===n,off.settings.input.revision+1+index);
      const {settings}=await snapshot();
      assert.equal(settings.input.buttonMapping.rules.shortcutRules[0].params.button,button);
      assert.deepEqual(settings.input.outputTarget,off.settings.input.outputTarget);
      assert.deepEqual(settings.input.gyroMotion,off.settings.input.gyroMotion);
      assert.equal(await page.evaluate(()=>window.__fixture.patches.length),18+index);
      await page.evaluate(()=>window.__remount());
      await openGroup(group);
      assert.equal(await picker.locator('.output-choice[aria-pressed=true] span').innerText(),label);
      await picker.getByText('取消',{exact:true}).click();
      await picker.waitFor({state:'hidden'});
      cases.push(button+' remains configurable while virtual output and gyro are disabled');
    }
    const beforeReset=await snapshot();
    for(const [width,height] of [[1280,720],[1280,800],[580,800],[420,800]]){
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'overflow '+width);
      await openGroup('前端呼出');
      const selected=picker.locator('.output-choice[aria-pressed=true]');
      assert.equal(await selected.locator('span').innerText(),'Steam 三点键');
      await selected.scrollIntoViewIfNeeded();
      assert(await selected.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.width>0&&r.left>=0&&r.right<=innerWidth&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }),'Steam quick access must be reachable at '+width+'x'+height);
      await picker.getByText('取消',{exact:true}).click();
      await picker.waitFor({state:'hidden'});
      cases.push('Quick access picker visible and reachable at '+width+'x'+height);
    }
    await page.setViewportSize({width:1280,height:800});
    await page.locator('[data-editor-action=restore]:visible').first().click();
    await page.getByText('未保存修改',{exact:true}).first().waitFor();
    assert(await page.locator('.rule-list .rule-row').count()>1);
    assert.deepEqual(await snapshot(),beforeReset);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),19);
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.patches.length===20);
    const restored=await snapshot();
    const resetRules=restored.settings.input.buttonMapping.rules.shortcutRules;
    assert.deepEqual(resetRules.filter(r=>r.id.startsWith('rule-hidden-')),original.input.buttonMapping.rules.shortcutRules.slice(1));
    assert(resetRules.some(r=>r.origin==='native-default'&&r.enabled));
    assert.deepEqual(restored.settings.input.outputTarget,beforeReset.settings.input.outputTarget);
    assert.deepEqual(restored.settings.input.gyroMotion,beforeReset.settings.input.gyroMotion);
    cases.push('Restore defaults waits for Apply and preserves hidden rules and disabled output');
    const setDeck=blocked=>page.evaluate(blocked=>window.__publishPolicy(blocked),blocked);
    await page.evaluate(settings=>{window.__fixture.settings=settings;window.__remount();},original);
    await preset.waitFor();
    await setDeck(true);
    await pick('虚拟手柄开关');

    assert(await deckDisabled());
    assert.equal(await preset.inputValue(),'dualsense-edge');
    assert.match(await page.locator('.output-help').textContent(),/真实 Steam Deck/);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),20);
    cases.push('Physical Deck policy blocks self-output and defaults a new virtual shortcut to PS5');
    await setDeck(false);
    assert(!(await deckDisabled()));
    await preset.selectOption('steamdeck');
    await setDeck(true);
    assert(await deckDisabled());
    await apply.click();
    await page.getByText(/真实 Steam Deck 不可选择/).filter({visible:true}).first().waitFor();
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),20);
    assert.deepEqual((await snapshot()).settings,original);
    cases.push('Policy arriving after selection prevents a stale SteamDeck draft from reaching storage');
    await preset.selectOption('elite');
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.patches.length===21);
    await verify('input.virtualGamepadToggle','elite');
    assert(await deckDisabled());
    await setDeck(false);
    await preset.selectOption('steamdeck');
    const priorPolicyRace=await snapshot();
    await page.evaluate(()=>{window.__fixture.blockBeforeCommit=true;});
    await apply.click();
    await page.getByText('保存已取消，草稿已保留。',{exact:true}).first().waitFor();
    assert.deepEqual(await snapshot(),priorPolicyRace);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),21);
    assert(await deckDisabled());
    assert.equal(await preset.inputValue(),'steamdeck');
    cases.push('Late Deck policy at the CAS boundary cancels storage but preserves the draft');
    await preset.selectOption('dualsense-edge');
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.patches.length===22);
    await verify('input.virtualGamepadToggle','dualsense-edge');
    // Save on a compatible machine, then reopen the exact document on a Deck.
    await setDeck(false);
    await preset.selectOption('steamdeck');
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.patches.length===23);
    const compatible=await snapshot();
    const savedToggle=state=>state.settings.input.buttonMapping.rules.shortcutRules[0];
    assert.equal(savedToggle(compatible).params.preset,'steamdeck');
    assert.equal(savedToggle(compatible).enabled,true);
    await setDeck(true);
    await page.evaluate(()=>window.__remount());
    await preset.waitFor();
    assert.equal(await preset.inputValue(),'steamdeck');
    assert(await deckDisabled());
    assert.deepEqual(await snapshot(),compatible);
    cases.push('Loading a previously saved SteamDeck rule on physical Deck retains the unavailable preset');
    const manage=page.locator('.action-controls:visible [role=switch]');
    const closeManage=page.locator('.action-controls:visible .action-manage-cancel');
    await page.locator('.rule-row.active').click();
    assert.equal(await manage.getAttribute('aria-checked'),'true');
    await manage.click();
    assert.equal(await manage.getAttribute('aria-checked'),'false');
    await closeManage.click();
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.patches.length===24);
    const disabled=await snapshot();
    assert.equal(savedToggle(disabled).enabled,false);
    assert.equal(savedToggle(disabled).params.preset,'steamdeck');
    cases.push('Physical Deck can disable a legacy self-output shortcut without rewriting the target');
    await page.evaluate(()=>window.__remount());
    await page.locator('.rule-row.active').click();
    await manage.click();
    await page.getByText(/本机不可用：真实 Steam Deck/).first().waitFor();
    assert.equal(await manage.getAttribute('aria-checked'),'false');
    assert.deepEqual(await snapshot(),disabled);
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),24);
    cases.push('Action management refuses re-enabling a blocked legacy self-output shortcut');
    await setDeck(false);
    await manage.click();
    assert.equal(await manage.getAttribute('aria-checked'),'true');
    await closeManage.click();
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.patches.length===25);
    const reenabled=await snapshot();
    assert.deepEqual(savedToggle(reenabled),savedToggle(compatible));
    assert.deepEqual(reenabled.settings.input.outputTarget,original.input.outputTarget);
    cases.push('Explicit compatible policy restores the original shortcut through a fresh user action');
    await setDeck(true);
    await startCapture();
    await page.keyboard.press('Control+k');
    await page.waitForFunction(()=>!window.__fixture.session);
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.patches.length===26);
    const rebound=await snapshot();
    assert.notDeepEqual(savedToggle(rebound).inputs,savedToggle(compatible).inputs);
    assert.equal(savedToggle(rebound).params.preset,'steamdeck');
    assert.equal(savedToggle(rebound).enabled,true);
    assert.deepEqual(rebound.settings.input.outputTarget,original.input.outputTarget);
    assert.deepEqual(rebound.settings.input.gyroMotion,original.input.gyroMotion);
    await page.evaluate(()=>window.__remount());
    await preset.waitFor();
    assert.match(await page.locator('.rule-row.active').innerText(),/Ctrl \+ K/);
    assert(await deckDisabled());
    cases.push('Editing a chord preserves an existing blocked target without changing live output intent');
    // Storage success and the native switch acknowledgement are independent.
    await page.evaluate(()=>{
      const f=window.__fixture;
      f.syncFail=true;
      f.syncCount=0;
      f.events=[];
      window.addEventListener('ipc:controller-shortcuts.updated',()=>f.events.push('rules'));
      window.addEventListener('ipc:gamepad.settings',()=>f.events.push('switches'));
    });
    const syncState=()=>page.evaluate(()=>({calls:window.__fixture.syncCount,events:window.__fixture.events}));
    await preset.selectOption('elite');
    await apply.click();
    const unsynced=page.getByText('规则已保存，但默认快捷开关未同步，草稿已保留，请再次应用。',{exact:true});
    await unsynced.first().waitFor();
    const partial=await snapshot();
    assert.equal(savedToggle(partial).params.preset,'elite');
    assert.equal(partial.settings.input.revision,rebound.settings.input.revision+1);
    assert.deepEqual(partial.gamepad,rebound.gamepad);
    assert.deepEqual(await syncState(),{calls:1,events:['rules']});
    assert.equal(await page.evaluate(()=>window.__fixture.patches.length),27);
    cases.push('Native synchronization failure after CAS publishes only the committed rule change');
    await page.evaluate(()=>{window.__fixture.syncFail=false;});
    await apply.click();
    await unsynced.first().waitFor({state:'hidden'});
    await page.waitForFunction(()=>window.__fixture.events.length>=3);
    assert.deepEqual(await syncState(),{calls:2,events:['rules','switches','rules']});
    const synced=await snapshot();
    assert.deepEqual(synced.settings.input.buttonMapping.rules,partial.settings.input.buttonMapping.rules);
    assert.deepEqual(synced.settings.input.outputTarget,rebound.settings.input.outputTarget);
    assert.deepEqual(synced.settings.input.gyroMotion,rebound.settings.input.gyroMotion);
    cases.push('Explicit retry acknowledges native switches once without changing virtual output or gyro');
    await page.evaluate(()=>{window.__fixture.holdSync=true;});
    await preset.selectOption('dualsense-edge');
    await apply.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseSync==='function');
    const inFlight=await snapshot();
    assert.equal(savedToggle(inFlight).params.preset,'dualsense-edge');
    const beforeRetire=await syncState();
    assert.equal(beforeRetire.calls,3);
    await page.evaluate(()=>window.__advancePower());
    await page.waitForFunction(()=>window.__readPower()?.publicationRevision===2);
    await page.evaluate(()=>window.__fixture.releaseSync());
    await page.waitForFunction(()=>window.__fixture.events.length===4);
    assert.deepEqual(await syncState(),{calls:3,events:['rules','switches','rules','rules']});
    assert.deepEqual((await snapshot()).settings,inFlight.settings);
    cases.push('Power publication change during native sync retains committed rules without stale switch notification');
    await preset.selectOption('elite');
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.events.length>=6);
    assert.deepEqual(await syncState(),{calls:4,events:['rules','switches','rules','rules','switches','rules']});
    assert.equal(savedToggle(await snapshot()).params.preset,'elite');
    cases.push('New publication accepts fresh user save after retiring the prior sync receipt');
    const beforeQueued=await snapshot();
    await page.evaluate(()=>{window.__fixture.holdWrite=true;});
    await preset.selectOption('dualsense-edge');
    await apply.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseWrite==='function');
    await page.evaluate(()=>window.__advancePower());
    await page.waitForFunction(()=>window.__readPower()?.publicationRevision===3);
    await page.evaluate(()=>window.__fixture.releaseWrite());
    await page.getByText('电源状态已变化，草稿已保留；请在唤醒后重新应用。',{exact:true}).first().waitFor();
    assert.deepEqual(await snapshot(),beforeQueued);
    assert.equal(await preset.inputValue(),'dualsense-edge');
    assert.equal((await syncState()).calls,4);
    await apply.click();
    await page.waitForFunction(()=>window.__fixture.events.length>=8);
    assert.equal((await snapshot()).settings.input.revision,beforeQueued.settings.input.revision+1);
    assert.equal(savedToggle(await snapshot()).params.preset,'dualsense-edge');
    assert.deepEqual(await syncState(),{calls:5,events:['rules','switches','rules','rules','switches','rules','switches','rules']});
    cases.push('Power change before CAS leaves storage untouched; one explicit retry commits the preserved draft');
    const beforeWakeRecord=await snapshot();
    const beforeWakeEvents=await syncState();
    const chord=page.locator('.rule-row.active');
    assert.match(await chord.innerText(),/Ctrl \+ K/);
    await startCapture();
    await page.keyboard.down('Shift');
    try{
      await page.evaluate(()=>window.__advancePower());
      await page.waitForFunction(()=>!window.__fixture.session);
      await page.locator('.record-action.recording').waitFor({state:'detached'});
    }finally{await page.keyboard.up('Shift');}
    assert.match(await chord.innerText(),/Ctrl \+ K/);
    assert.match(await page.locator('.capture-status').innerText(),/电源状态已变化/);
    cases.push('Power change during held keyboard capture drops the partial chord and late keyup');
    await page.evaluate(()=>{const f=window.__fixture;delete f.releaseArm;f.holdArm=true;});
    await record.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseArm==='function');
    const interrupted=await page.evaluate(()=>window.__fixture.session);
    assert(interrupted);
    await page.evaluate(()=>window.__advancePower());
    await page.waitForFunction(()=>!window.__fixture.session);
    await page.evaluate(()=>window.__fixture.releaseArm());
    await page.waitForFunction(id=>window.__fixture.rejectedStop===id,interrupted);
    assert.equal(await page.locator('.record-action.recording').count(),0);
    assert.match(await chord.innerText(),/Ctrl \+ K/);
    cases.push('Power change during arming retires the capture and rejects a late success');
    const resumed=await startCapture();
    assert(resumed&&resumed!==interrupted);
    await page.evaluate(id=>window.__stopCapture(id),interrupted);
    assert.equal(await page.evaluate(()=>window.__fixture.session),resumed);
    assert(await page.locator('.record-action.recording').isVisible());
    await page.evaluate(id=>window.__stopCapture(id),resumed);
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/录制已停止：fixture-owner-change/);
    assert.match(await chord.innerText(),/Ctrl \+ K/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    cases.push('Only the matching native stop cancels a post-wake capture, without save or sync');
    const padSession=await startCapture();
    const sendPad=(session,code,released)=>page.evaluate(({session,code,released})=>{
      window.__padCapture({session,inputs:[{source:'controller',code}],released});
    },{session,code,released});
    await sendPad(padSession,'lb',false);
    await sendPad(resumed,'rb',true);
    for(const invalid of ['false',null,0,1,{},[]])await sendPad(padSession,'rb',invalid);
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(()=>window.__fixture.session),padSession,'malformed release cannot finish a held controller chord');
    await sendPad(padSession,'lb',true);
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 1\/4 个输入项：LB$/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    cases.push('Stale and malformed controller releases neither contaminate nor complete a held chord');
    const legacySession=await startCapture();
    await page.evaluate(session=>window.__padCapture({session,codes:['lb','rb']}),legacySession);
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 2\/4 个输入项：LB \+ RB$/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    cases.push('Legacy one-shot codes without a release field remain accepted as a draft');
    const wireSession=await startCapture();
    await sendPad(wireSession,'lb',false);
    await page.evaluate(session=>{
      for(const packet of [{},{released:true},{inputs:null,codes:['rb'],released:true},
        {inputs:'broken',released:true},{codes:{},released:true}]){
        window.__padCapture({session,...packet});
      }
    },wireSession);
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(()=>window.__fixture.session),wireSession,'malformed packet cannot synthesize release or fall back to legacy codes');
    await sendPad(wireSession,'lb',true);
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 1\/4 个输入项：LB$/);
    cases.push('Malformed input container never releases a held button or injects legacy fallback codes');
    const keyboardSession=await startCapture();
    await page.evaluate(session=>window.__padCapture({session,inputs:{},released:false}),keyboardSession);
    await page.keyboard.press('Control+k');
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 2\/4 个输入项：Ctrl \+ K$/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    cases.push('Malformed held packet cannot strand a later keyboard chord');
    const neutralSession=await startCapture();
    await page.evaluate(session=>{
      window.__padCapture({session,inputs:[{source:'controller',code:'rb'}],codes:['lb'],released:false});
      window.__padCapture({session,inputs:[],codes:['lb'],released:true});
    },neutralSession);
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 1\/4 个输入项：RB$/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    cases.push('Explicit empty release ends the modern chord without merging stale legacy codes');
    const mixedSession=await startCapture();
    await sendPad(mixedSession,'lb',false);
    await page.evaluate(session=>{
      const rb={source:'controller',code:'rb'};
      for(const invalid of [null,{},42,{source:'controller',code:1},{source:'controller',code:'unknown'}]){
        window.__padCapture({session,inputs:[rb,invalid],released:true});
      }
      window.__padCapture({session,codes:['rb',null]});
      window.__padCapture({session,codes:['rb','unknown']});
    },mixedSession);
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(()=>window.__fixture.session),mixedSession,'a partially valid packet must not commit a shortened chord');
    await sendPad(mixedSession,'lb',true);
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 1\/4 个输入项：LB$/);
    cases.push('Malformed modern and legacy entries cannot commit a partial shortcut or inject a valid sibling');
    const validSession=await startCapture();
    await page.evaluate(session=>{
      const inputs=['lb','rb'].map(code=>({source:'controller',code}));
      window.__padCapture({session,inputs:inputs.slice(0,1),released:false});
      window.__padCapture({session,inputs,released:false});
      window.__padCapture({session,inputs,released:true});
    },validSession);
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 2\/4 个输入项：LB \+ RB$/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    cases.push('Cumulative native packets preserve both keys once through release');
    await page.evaluate(()=>{
      window.__fixture.catalog={supported:true,familyId:'fixture',keys:[
        {keyId:'m1',label:'M1',captureImplemented:true},
        {keyId:'m2',label:'M2',captureImplemented:false},
      ]};
      window.__remount();
    });
    await preset.waitFor();
    const rearSession=await startCapture();
    const rearPacket=code=>page.evaluate(({session,code})=>window.__padCapture({session,
      inputs:[{source:'controller',code:'lb'},{source:'oem',code}],released:true}),{session:rearSession,code});
    await rearPacket('m2');
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(()=>window.__fixture.session),rearSession);
    await rearPacket('m1');
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 2\/4 个输入项/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    cases.push('Unsupported rear key cannot silently reduce a chord to LB; supported rear key remains recordable');
    const mouseSession=await startCapture();
    await page.keyboard.down('Control');
    await summary.hover();
    await page.mouse.down({button:'right'});
    await record.hover();
    await page.mouse.up({button:'right'});
    await page.keyboard.up('Control');
    await page.waitForTimeout(150);
    assert.notEqual(await page.evaluate(()=>window.__fixture.session),mouseSession,'release over recorder controls must not strand a captured mouse button');
    const recordedMouse=await page.locator('.capture-status').innerText();
    assert.match(recordedMouse,/已录入 2\/4/);
    assert.match(recordedMouse,/鼠标右键/);
    assert.match(recordedMouse,/Ctrl/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    cases.push('Mouse release over recording controls completes the original keyboard and mouse chord');
    const foreignSession=await startCapture();
    await record.hover();
    await page.mouse.down({button:'right'});
    await summary.hover();
    await page.evaluate(()=>{
      window.__fixture.unownedUps=0;
      window.addEventListener('pointerup',()=>window.__fixture.unownedUps++,{once:true});
    });
    await page.mouse.up({button:'right'});
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(()=>window.__fixture.unownedUps),1);
    assert.equal(await page.evaluate(()=>window.__fixture.session),foreignSession);
    await page.keyboard.press('Control+k');
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 2\/4 个输入项：Ctrl \+ K$/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    cases.push('Mouse down on excluded recorder controls leaves the matching release and next keyboard chord alone');
    for(const firstUp of ['right','middle']){
      const held=await startCapture();
      await summary.hover();
      await page.mouse.down({button:'right'});
      await page.mouse.down({button:'middle'});
      await page.mouse.up({button:firstUp});
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(()=>window.__fixture.session),held);
      await page.mouse.up({button:firstUp==='right'?'middle':'right'});
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(()=>window.__fixture.session),null,'last mouse release must complete the chord: '+firstUp);
      const result=await page.locator('.capture-status').innerText();
      assert.match(result,/已录入 2\/4/);
      assert.match(result,/鼠标右键/);
      assert.match(result,/鼠标中键/);
      assert.deepEqual(await snapshot(),beforeWakeRecord);
      cases.push('Two mouse buttons release independently, first up: '+firstUp);
    }
    const interruptedMouse=await startCapture();
    await page.evaluate(()=>window.addEventListener('pointermove',e=>{window.__lastMouseId=e.pointerId;},{capture:true,once:true}));
    await summary.hover();
    await page.mouse.down({button:'right'});
    try{
      await page.evaluate(()=>{
        const id=window.__lastMouseId;
        window.dispatchEvent(new PointerEvent('pointercancel',{pointerType:'touch',pointerId:id}));
        window.dispatchEvent(new PointerEvent('pointercancel',{pointerType:'mouse',pointerId:id+1}));
      });
      assert.equal(await page.evaluate(()=>window.__fixture.session),interruptedMouse);
      await page.evaluate(()=>window.dispatchEvent(new PointerEvent('pointercancel',{pointerType:'mouse',pointerId:window.__lastMouseId})));
      await page.waitForTimeout(120);
      assert.equal(await page.evaluate(()=>window.__fixture.session),null,'pointer cancellation must not leave a captured mouse held');
    }finally{await page.mouse.up({button:'right'});}
    assert.match(await page.locator('.capture-status').innerText(),/鼠标输入已中断/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    cases.push('Only a mouse cancellation interrupts the held mouse chord without saving');
    const blurSession=await startCapture();
    // Count only timers registered synchronously by the two blur callbacks.
    const blurTimers=await page.evaluate(()=>{
      const original=window.setTimeout;
      const timers=[];
      try{
        window.setTimeout=(fn,ms,...args)=>{
          const id=original.call(window,fn,ms,...args);
          if(ms===120)timers.push(id);
          return id;
        };
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('blur'));
      }finally{window.setTimeout=original;}
      return timers.length;
    });
    assert.equal(blurTimers,1,'duplicate blur must not create orphaned recording deadlines');
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/窗口失焦/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    cases.push('Duplicate focus loss creates one bounded OEM grace window and cancels once');
    const recoveredSession=await startCapture();
    assert.notEqual(recoveredSession,blurSession);
    await page.evaluate(session=>{
      window.dispatchEvent(new Event('blur'));
      window.__padCapture({session,inputs:[{source:'oem',code:'m1'}],released:true});
    },recoveredSession);
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 1\/4/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    cases.push('A valid queued rear key during the original blur grace period remains recordable');
    await page.evaluate(()=>{const f=window.__fixture;delete f.releaseArm;f.holdArm=true;});
    await record.click();
    await page.waitForFunction(()=>typeof window.__fixture.releaseArm==='function');
    await page.evaluate(()=>{
      window.dispatchEvent(new Event('blur'));
      window.__fixture.releaseArm();
    });
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(()=>window.__fixture.session),null,'a late arm acknowledgement must not start recording after blur');
    assert.equal(await page.locator('.record-action.recording').count(),0);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    cases.push('Losing focus before the arming receipt prevents background recording');
    assert.match(await page.locator('.capture-status').innerText(),/窗口失焦/);
    await startCapture();
    await page.keyboard.press('Control+k');
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 2\/4 个输入项：Ctrl \+ K$/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    cases.push('A fresh capture works after interrupted arming without persisting a stale draft');
    for(const order of ['before-blur','after-blur']){
      await startCapture();
      await page.evaluate(order=>{
        const key=type=>window.dispatchEvent(new KeyboardEvent(type,{code:'KeyJ',key:'j',bubbles:true,cancelable:true}));
        key('keydown');
        if(order==='before-blur')key('keyup');
        window.dispatchEvent(new Event('blur'));
        if(order==='after-blur')key('keyup');
      },order);
      await page.waitForFunction(()=>!window.__fixture.session);
      assert.match(await page.locator('.capture-status').innerText(),/窗口失焦/);
      assert.match(await chord.innerText(),/Ctrl \+ K/);
      cases.push('Ordinary keyboard release '+order+' cannot commit during OEM grace');
    }
    const queuedRear=await startCapture();
    const delivered=await page.evaluate(session=>{
      window.dispatchEvent(new Event('blur'));
      const delivered=['keydown','keyup'].map(type=>window.dispatchEvent(new KeyboardEvent(type,{code:'KeyJ',key:'j',bubbles:true,cancelable:true})));
      window.__padCapture({session,inputs:[{source:'oem',code:'m1'}],released:true});
      return delivered;
    },queuedRear);
    assert.deepEqual(delivered,[true,true],'unowned keyboard input should not be swallowed during blur grace');
    await page.waitForFunction(()=>!window.__fixture.session);
    assert.match(await page.locator('.capture-status').innerText(),/已录入 1\/4/);
    assert.doesNotMatch(await chord.innerText(),/\bJ\b/);
    assert.deepEqual(await snapshot(),beforeWakeRecord);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    cases.push('Unowned post-blur keyboard events neither leak into a queued rear key nor get swallowed');
    await page.evaluate(()=>window.__remount());
    await preset.waitFor();
    const savedBeforeMenu=await snapshot();
    assert.equal(await preset.inputValue(),'dualsense-edge');
    await trigger.press('Enter');
    await menu.waitFor();
    const focusedLabel=()=>options.evaluateAll(nodes=>nodes.find(el=>el===document.activeElement)?.querySelector('.dd-opt-label')?.textContent.trim());
    assert.equal(await focusedLabel(),'PS5');
    await page.keyboard.press('ArrowUp');
    assert.equal(await focusedLabel(),'Xbox');
    await page.keyboard.press('ArrowDown');
    assert.equal(await focusedLabel(),'PS5');
    await page.keyboard.press('Escape');
    await menu.waitFor({state:'hidden'});
    assert(await trigger.evaluate(el=>el===document.activeElement));
    assert.deepEqual(await snapshot(),savedBeforeMenu);
    cases.push('Real preset menu skips disabled Deck output in both directions and restores focus on Escape');
    await setDeck(false);
    await trigger.press('Enter');
    await menu.waitFor();
    await page.keyboard.press('ArrowUp');
    assert.equal(await focusedLabel(),'SteamDeck');
    await setDeck(true);
    assert(await options.filter({hasText:/^SteamDeck/}).isDisabled());
    await page.keyboard.press('Enter');
    assert.equal(await preset.inputValue(),'dualsense-edge');
    assert.deepEqual(await snapshot(),savedBeforeMenu);
    await page.keyboard.press('Escape');
    await menu.waitFor({state:'hidden'});
    assert(await trigger.evaluate(el=>el===document.activeElement));
    cases.push('Policy invalidation while the real dropdown is open rejects Enter and permits dismissal');
    await page.evaluate(()=>window.__startShortcutPad());
    const pad=action=>page.evaluate(action=>window.__shortcutPad(action),action);
    await setDeck(false);
    await trigger.focus();
    await pad('confirm');
    await menu.waitFor();
    await pad('nav-up');
    assert.equal(await focusedLabel(),'SteamDeck');
    await setDeck(true);
    assert(await menu.evaluate(el=>el===document.activeElement));
    await pad('confirm');
    assert(await menu.isVisible());
    assert.equal(await focusedLabel(),'PS5');
    assert.equal(await preset.inputValue(),'dualsense-edge');
    await pad('nav-down');
    assert.equal(await focusedLabel(),'Xbox');
    await pad('back');
    await menu.waitFor({state:'hidden'});
    assert(await trigger.evaluate(el=>el===document.activeElement));
    assert.deepEqual(await snapshot(),savedBeforeMenu);
    await page.evaluate(()=>window.__shortcutPad('confirm',1));
    assert.equal(await menu.count(),0);
    assert(await trigger.evaluate(el=>el===document.activeElement));
    await pad('confirm');
    await menu.waitFor();
    assert.equal(await focusedLabel(),'PS5');
    await page.evaluate(()=>window.__shortcutPad('nav-up',1));
    assert.equal(await focusedLabel(),'PS5');
    // Navigation permits an earlier publication in the same Ready scope.
    await page.evaluate(()=>window.__shortcutPad('nav-up',-1));
    assert.equal(await focusedLabel(),'Xbox');
    await page.evaluate(()=>window.__shortcutPad('confirm',1));
    assert(await menu.isVisible());
    assert.equal(await preset.inputValue(),'dualsense-edge');
    await pad('confirm');
    await menu.waitFor({state:'hidden'});
    assert.equal(await preset.inputValue(),'elite');
    assert.deepEqual(await snapshot(),savedBeforeMenu);
    assert.deepEqual(await syncState(),beforeWakeEvents);
    await trigger.focus();
    const queued=await page.evaluate(async()=>{
      const prior=window.__readPower();
      const pending=window.__shortcutPad('confirm');
      const depth=window.__padPending();
      window.__advancePower('suspended');
      const suspended=window.__readPower();
      window.__advancePower('ready');
      const current=window.__readPower();
      await pending;
      return {depth,prior,suspended,current,remaining:window.__padPending()};
    });
    assert(queued.depth>=2,'both semantic action and serial fence were queued');
    assert.equal(queued.suspended.phase,'suspended');
    assert.equal(queued.current.phase,'ready');
    assert.equal(queued.current.suspendSerial,queued.prior.suspendSerial+1);
    assert.equal(queued.remaining,0);
    assert.equal(await menu.count(),0,'an action queued before suspend cannot open the picker on wake');
    assert.equal(await preset.inputValue(),'elite');
    assert.deepEqual(await snapshot(),savedBeforeMenu);
    cases.push('Queued A cannot cross a complete suspend and Ready transition');
    await trigger.focus();
    await pad('confirm');
    await menu.waitFor();
    assert.equal(await focusedLabel(),'Xbox');
    await pad('back');
    await menu.waitFor({state:'hidden'});
    assert(await trigger.evaluate(el=>el===document.activeElement));
    cases.push('Fresh controller input after wake opens and dismisses the picker');
    // Compare admission vs execution with the same serial fence in both cases.
    const sendScoped=async scope=>page.evaluate(async scope=>{
      const p=window.__readPower();
      const provenance={inputPowerScope:scope,inputPowerPublicationRevision:p.publicationRevision};
      const before=window.__padPending();
      window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action:'confirm',provenance}}));
      const delta=window.__padPending()-before;
      await window.__padFence();
      return delta;
    },scope);
    const live=queued.current;
    const scope=[live.generation,live.suspendSerial,live.observedNotificationSequence];
    for(const i of [1,2]){
      const stale=scope.slice();
      stale[i]--;
      assert.equal(await sendScoped(stale),0);
      assert.equal(await menu.count(),0);
    }
    assert.equal(await sendScoped(scope),1);
    await menu.waitFor();
    await pad('back');
    await menu.waitFor({state:'hidden'});
    assert.deepEqual(await snapshot(),savedBeforeMenu);
    cases.push('Matching revision does not admit a stale sleep serial or notification sequence');
    const stable=await page.evaluate(async()=>{
      const before=window.__readPower();
      const pending=window.__shortcutPad('confirm');
      window.__advancePower();
      await pending;
      return {before,after:window.__readPower()};
    });
    assert.equal(stable.before.admissionRevision,stable.after.admissionRevision);
    assert.equal(stable.before.publicationRevision+1,stable.after.publicationRevision);
    await menu.waitFor();
    await pad('back');
    await menu.waitFor({state:'hidden'});
    assert.deepEqual(await snapshot(),savedBeforeMenu);
    cases.push('An ordinary publication refresh within one admission preserves a queued controller action');
    const numbered=async(action,uiSeq,session='17260:134428682984208467')=>page.evaluate(async({action,uiSeq,session})=>{
      const p=window.__readPower();
      const provenance={session,inputPowerScope:[p.generation,p.suspendSerial,p.observedNotificationSequence],inputPowerPublicationRevision:p.publicationRevision};
      window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq,repeat:false,provenance}}));
      await window.__padFence();
    },{action,uiSeq,session});
    await trigger.focus();
    await numbered('confirm',101);
    await menu.waitFor();
    assert.equal(await focusedLabel(),'Xbox');
    await numbered('confirm',101);
    assert(await menu.isVisible(),'immediate duplicate cannot commit');
    await numbered('nav-up',103);
    assert.equal(await focusedLabel(),'PS5');
    await numbered('confirm',101);
    assert.equal(await trigger.getAttribute('aria-expanded'),'true','a delayed duplicate A cannot select a different preset');
    assert.equal(await preset.inputValue(),'elite');
    cases.push('Duplicate controller A before and after navigation cannot confirm a different preset');
    await numbered('nav-down',102);
    assert.equal(await focusedLabel(),'Xbox','a delayed but unseen sequence remains actionable');
    await numbered('nav-up',103,'17260:134428682984208468');
    assert.equal(await focusedLabel(),'PS5','same number in a new session is independent');
    await numbered('back',104,'17260:134428682984208468');
    await menu.waitFor({state:'hidden'});
    assert.deepEqual(await snapshot(),savedBeforeMenu);
    cases.push('Unseen out-of-order actions and sequence reuse by a new native session remain valid');
    // Reproduce the field route pair with controlled arrival conditions.
    // The router is in memory; navigation, focus and diagnostic serialization are real.
    await page.evaluate(()=>{window.__unmountShortcut();window.__navWire=[];});
    for(const [i,condition] of ['normal','focus-changed','arrival-invalid','focus-not-established'].entries()){
      await page.evaluate(condition=>{
        const router=window.__shortcutRouter;
        router.currentRoute.value={path:'/schedule'};
        window.__navReceipt=null;
        document.querySelector('#app').innerHTML=condition==='focus-not-established'?'':'<button id="first" data-gp-initial-focus="true">First</button><button id="other">Other</button>';
        router.push=async path=>{
          router.currentRoute.value={path};
          if(condition==='focus-changed')setTimeout(()=>document.querySelector('#other').focus(),5);
          if(condition==='arrival-invalid')setTimeout(()=>document.querySelector('#app').setAttribute('data-gp-page-lock',''),5);
        };
        document.querySelector('#app').removeAttribute('data-gp-page-lock');
      },condition);
      await numbered('page-next',200+i);
      await page.evaluate(()=>window.__padFence());
      const receipt=await page.evaluate(()=>window.__navReceipt);
      assert.equal(receipt?.from,'/schedule');
      assert.equal(receipt.route,'/fan');
      assert.equal(receipt.uiActionLink.sequence,200+i);
      assert.equal(receipt.initialFocusApplied,condition==='normal');
      assert.equal(receipt.initialFocusReason,condition==='normal'?undefined:condition);
      if(condition==='focus-changed')assert.equal(await page.evaluate(()=>document.activeElement.id),'other');
      cases.push('Schedule to fan initial focus: '+condition);
    }
    await page.evaluate(()=>window.__stopShortcutPad());
    cases.push('Future publication rejected; earlier same-scope navigation works, current A changes only the draft');
    cases.push('Controller A recovers focus after policy revocation without committing; navigation and B still work');
    assert.equal(cases.length,79);
    assert.deepEqual(errors,[]);
    const result={scope:'toggle-only',cases,passed:cases.length};
    if(process.env.YMCC_FIXTURE_NAV_WIRE==='1'){
      assert(!requested,'Navigation wire is stdout only');
      result.navigationWire=await page.evaluate(()=>window.__navWire);
      assert.equal(result.navigationWire.length,16);
    }
    if(requested)fs.writeFileSync(path.join(out,'editor-browser-results.json'),JSON.stringify(result),{flag:'wx'});
    console.log(JSON.stringify(result));
    assert.deepEqual(errors,[]);
    return;
  }
  const action=page.locator('.action-trigger-grid select').first();
  for(const id of ['input.gyroToggle','input.virtualGamepadToggle']){
    const option=action.locator('option[value="'+id+'"]');assert.equal(await option.count(),1);assert(!(await option.textContent()).includes('待接管'));
  }
  cases.push('Both runtime toggle actions are selectable and available in the real editor');
  const hiddenIds=['app.exit','performance.autoAdjust','performance.editMode','performance.switchMode'];
  for(const id of hiddenIds)assert.equal(await action.locator('option[value="'+id+'"]').count(),0);
  assert.equal((await page.locator('.rule-list .rule-row').count()),1);
  assert(!(await page.locator('.editor-layout').textContent()).includes('待接管'));
  const hiddenBefore=await page.evaluate(()=>window.__fixture.settings.input.buttonMapping.rules.shortcutRules.filter(r=>r.id.startsWith('rule-hidden-')));
  assert.equal(hiddenBefore.length,4);
  cases.push('All pending actions are absent from selector/list, retained only as inaccessible saved rules');
  const parameter=page.locator('.parameter-grid select');
  assert.deepEqual(await parameter.locator('option').allTextContents(),['FPS射击','赛车','自定义','Steam']);
  assert.equal(await parameter.inputValue(),'fps');assert((await page.locator('.rule-editor-card').textContent()).includes('不记忆'));
  cases.push('Gyro parameter has exactly four presets and displays runtime-only/global-and-dedicated explanation');
  assert.equal(await page.evaluate(()=>window.__fixture.patches.length),0);
  cases.push('Opening editor/reading presets never saves or toggles input');
  for(const preset of ['fps','racing','custom','steam']){
    await parameter.selectOption(preset);assert.equal(await parameter.inputValue(),preset);
  }
  await parameter.selectOption('racing');await page.getByRole('button',{name:'应用规则',exact:true}).click();

  await page.waitForFunction(()=>window.__fixture.patches.length===1);
  const saved=await page.evaluate(()=>window.__fixture.settings);
  assert.deepEqual(saved.input.outputTarget,original.input.outputTarget);assert.deepEqual(saved.input.gyroMotion,original.input.gyroMotion);assert.deepEqual(saved.startupDesired,original.startupDesired);
  assert.equal(saved.input.buttonMapping.rules.shortcutRules[0].params.preset,'racing');
  assert.deepEqual(saved.input.buttonMapping.rules.futureMapping,{keep:true});
  cases.push('Saving gyro shortcut stores only rule/preset and preserves output, gyro, startup and unknown mapping fields');
  await action.selectOption('input.virtualGamepadToggle');
  assert.deepEqual(await parameter.locator('option').allTextContents(),['SteamDeck','PS5','Xbox']);
  assert.equal(await parameter.inputValue(),'steamdeck');
  for(const persona of ['steamdeck','dualsense-edge','elite']){await parameter.selectOption(persona);assert.equal(await parameter.inputValue(),persona);}
  cases.push('Virtual toggle exposes existing three enable personas without resurrecting hidden legacy presets');
  await parameter.selectOption('dualsense-edge');await page.getByRole('button',{name:'应用规则',exact:true}).click();
  await page.waitForFunction(()=>window.__fixture.patches.length===2);
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.input.outputTarget),original.input.outputTarget);
  assert.equal(await page.evaluate(()=>window.__fixture.settings.input.buttonMapping.rules.shortcutRules[0].params.preset),'dualsense-edge');
  await page.evaluate(()=>window.__remount());await page.waitForFunction(()=>document.querySelector('.action-trigger-grid select')?.value==='input.virtualGamepadToggle');
  assert.equal(await parameter.inputValue(),'dualsense-edge');
  cases.push('Saved virtual rule/preset reloads faithfully without changing active persona');
  await page.evaluate(()=>{const f=window.__fixture;f.settings.input.gameOverride={identity:'dedicated-game',sessionId:'fixture-session',outputTarget:{persona:'steamdeck',buttonMappingEnabled:true,gyroEnabled:true},gyroMotion:{enabled:true,preset:'steam'}};window.__remount()});
  await page.waitForFunction(()=>document.querySelector('.action-trigger-grid select')?.value==='input.virtualGamepadToggle');
  const overlayBefore=await page.evaluate(()=>JSON.stringify(window.__fixture.settings.input.gameOverride));
  assert.equal(await action.isDisabled(),false);await action.selectOption('input.gyroToggle');await parameter.selectOption('custom');await page.getByRole('button',{name:'应用规则',exact:true}).click();
  await page.waitForFunction(()=>window.__fixture.patches.length===3);
  assert.equal(await page.evaluate(()=>JSON.stringify(window.__fixture.settings.input.gameOverride)),overlayBefore);
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.input.outputTarget),original.input.outputTarget);
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.input.gyroMotion),original.input.gyroMotion);
  cases.push('Dedicated game ownership does not block shortcut editing and saving never rewrites its overlay/base');
  await page.evaluate(()=>window.__fixture.failSave=true);await parameter.selectOption('steam');await page.getByRole('button',{name:'应用规则',exact:true}).click();
  await page.waitForFunction(()=>window.__fixture.patches.length===4);
  assert.equal(await page.evaluate(()=>window.__fixture.settings.input.buttonMapping.rules.shortcutRules[0].params.preset),'custom');
  cases.push('Failed rule save cannot overwrite saved preset or runtime/global/game intent');
  await page.getByRole('button',{name:'键盘 + 鼠标',exact:true}).click();
  await page.getByRole('button',{name:'开始录制',exact:true}).click();
  await page.waitForFunction(()=>window.__fixture.recordings.at(-1)===true);
  await page.keyboard.down('Control');await page.keyboard.down('K');await page.keyboard.up('K');await page.keyboard.up('Control');
  await page.waitForFunction(()=>window.__fixture.recordings.at(-1)===false);
  assert.deepEqual(await page.evaluate(()=>window.__fixture.recordings.slice(-2)),[true,false]);
  assert.equal(await page.evaluate(()=>window.__fixture.patches.length),4);
  cases.push('Native keyboard/mouse recording arms and releases shortcut suppression without saving or executing input intent');
  await page.evaluate(()=>{window.__fixture.failSave=false;window.__remount()});
  await page.waitForFunction(()=>document.querySelector('.action-trigger-grid select')?.value==='input.gyroToggle');
  await action.selectOption('input.frontendButton');
  assert.deepEqual(await parameter.locator('option').allTextContents(),['Steam','PS','Xbox','Gamebar【Win+G】']);
  assert.equal(await parameter.inputValue(),'steam');
  for(const button of ['steam','ps','xbox','gamebar']){await parameter.selectOption(button);assert.equal(await parameter.inputValue(),button)}
  assert.equal(await page.evaluate(()=>window.__fixture.patches.length),4);
  await page.getByRole('button',{name:'应用规则',exact:true}).click();
  await page.waitForFunction(()=>window.__fixture.patches.length===5);
  assert.equal(await page.evaluate(()=>window.__fixture.settings.input.buttonMapping.rules.shortcutRules[0].params.button),'gamebar');
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.input.buttonMapping.rules.shortcutRules.filter(r=>r.id.startsWith('rule-hidden-'))),hiddenBefore);
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.input.outputTarget),original.input.outputTarget);
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.input.gyroMotion),original.input.gyroMotion);
  cases.push('Frontend button exposes all four parameters; selecting never writes and saving retains hidden rules/global input intent');
  await page.evaluate(()=>window.__remount());
  await page.waitForFunction(()=>document.querySelector('.action-trigger-grid select')?.value==='input.frontendButton');
  assert.equal(await parameter.inputValue(),'gamebar');
  cases.push('Frontend button parameter round-trips after real editor reload');
  await page.getByRole('button',{name:'恢复默认快捷键',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.__fixture.patches.length),5);
  await page.getByRole('button',{name:'应用规则',exact:true}).click();
  await page.waitForFunction(()=>window.__fixture.patches.length===6);
  assert.deepEqual(await page.evaluate(()=>window.__fixture.settings.input.buttonMapping.rules.shortcutRules.filter(r=>r.id.startsWith('rule-hidden-'))),hiddenBefore);
  cases.push('Restore visible defaults preserves inaccessible legacy actions and waits for explicit Apply');
  await page.evaluate(()=>{const f=window.__fixture;f.gamepad=Object.fromEntries(Object.keys(f.gamepad).map(k=>[k,false]));f.settings.input.buttonMapping.rules.shortcutRules=f.settings.input.buttonMapping.rules.shortcutRules.filter(r=>r.id.startsWith('rule-hidden-'));window.__remount()});
  await page.waitForFunction(()=>document.querySelector('.empty-editor')!==null);
  assert.equal(await page.locator('.rule-row').count(),0);
  assert((await page.locator('.rule-list-card').count())===0 || !(await page.locator('.rule-list-card').textContent()).includes('退出软件'));
  await page.getByRole('button',{name:'+ 新建规则',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.action-trigger-grid select')!==null);
  assert.equal(await page.evaluate(()=>window.__fixture.patches.length),6);
  cases.push('Hidden-only saved rules show empty editor; user can create visible rule without exposing or deleting hidden data');
  await action.selectOption('input.frontendButton');await parameter.selectOption('xbox');
  for(const [width,height] of [[1280,800],[580,800],[420,800]]){
    await page.setViewportSize({width,height});await page.waitForTimeout(50);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
    cases.push('Editor actions/preset hint have no horizontal overflow '+width+'x'+height);
    const image=path.join(out,'shortcut-gyro-editor-'+width+'x'+height+'.png');
    // Chromium can briefly reject capture after Teleport/viewport resizing.
    for(let attempt=0;attempt<3;attempt++){try{const png=await page.screenshot({type:'png'});assert(png.length>24);if(requested)fs.writeFileSync(image,png,{flag:'wx'});break}catch(error){if(attempt===2)throw error;await page.waitForTimeout(150)}}
    if(requested)screenshots.push(image);
  }
  assert.deepEqual(errors,[]);
  const report={suite:'Input runtime shortcut editor browser',passed:cases.length,cases,screenshots,pageErrors:errors,scope:'Real editor/schema/Vue; low-level native/CAS and Dropdown rendering mocked; no user files or devices touched'};
  if(requested)fs.writeFileSync(path.join(out,'editor-browser-results.json'),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report,null,2));
 }finally{try{await browser?.close()}finally{await new Promise(resolve=>server.close(resolve))}}
}
