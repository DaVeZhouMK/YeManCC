import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';

import {captureBootFixturePng, launchBootBrowser, writeBootFixtureFile} from './boot_modes_fixture/harness.mjs';
import {withBrowserFixtureOutput} from './fixtures/browser_fixture_output.mjs';

const requestedOutput = process.env.YMCC_MONITOR_HW_UI_OUT;
const receiptOnly = process.argv.includes('--receipt-only') || requestedOutput === undefined;
const keepHtml = process.argv.includes('--keep-html');
assert(!keepHtml || !receiptOnly, '--keep-html requires explicit screenshot output');
const root = process.cwd();
if (!receiptOnly) assert(requestedOutput.trim(), 'Browser fixture output must not be blank');
await withBrowserFixtureOutput(receiptOnly ? null : requestedOutput, async out => {
const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR;
assert(runtime,'Set YMCC_UI_BROWSER_MODULE_DIR to the browser tools node_modules directory');
const {chromium}=createRequire(path.join(runtime,'fixture.cjs'))('playwright');
const mocks={
  ipc:`export const isNativeRuntime=true;
    export function on(event,listener){const receive=e=>listener(e.detail);window.addEventListener('ipc:'+event,receive);return ()=>window.removeEventListener('ipc:'+event,receive);}
    export async function invoke(command,args){if(command!=='monitor.hwinfo.manage')throw Error(command);const f=window.__hw;
      const {powerScope,powerPublicationRevision,...action}=args;
      if(JSON.stringify(powerScope)!=='[1,0,0]'||powerPublicationRevision!==1)throw Error('Missing original HWiNFO power publication');
      if(args.mode==='status'){
        f.statusReads=(f.statusReads??0)+1;
        if(f.timeoutOnce){f.timeoutOnce=false;throw Error('fixture status timeout');}
        const state={...f.state};
        if(f.holdRead)await new Promise(resolve=>{f.releaseRead=resolve});
        return state;
      }
      f.calls.push(action);
      if(f.holdWrite)await new Promise(resolve=>{f.releaseWrite=resolve});
      else await new Promise(r=>setTimeout(r,80));
      if(args.mode==='probe-settings')return {...f.state,...f.probedState};
      if(f.fail)return {ok:false,detail:'fixture refusal'};if(args.pollPreset){const v={slow:3000,medium:1000,fast:500}[args.pollPreset];
        Object.assign(f.state,{preset:args.pollPreset,globalMs:f.savedPeriod??v,runtimePeriodMs:f.presetReadbackPeriod??v});}
      if('sensorSaving' in args){
        f.state.sensorSaving=f.retireSavingReceipt ? null : args.sensorSaving;
        f.state.sensorCheckNeeded=!!(f.drift||f.retireSavingReceipt);
        if(f.retireSavingReceipt)f.state.sensorPolicy='unconfirmed-sensor-preference-drift';
        else delete f.state.sensorPolicy;
        if(f.rejectPeriod){f.state.runtimePeriodMs=500;return {ok:false,detail:'runtime period differs'};}
      }
      f.state.monitorInputsConfirmed=Object.hasOwn(f,'readbackInputs')?f.readbackInputs:true;
      return {ok:true,configurationConfirmed:true,
        ...('sensorSaving' in args&&!f.legacyReceipt?{confirmedSensorSaving:Object.hasOwn(f,'savingReceipt')?f.savingReceipt:args.sensorSaving}:{})};}`,
  monitorOutput:`import {normalizeMonitorOutput} from '@/bridge/monitorHudModel';
    let current=normalizeMonitorOutput({enabled:true, output:'ymcc'});
    export async function readMonitorOutputPreferences(){return structuredClone(current)};
    export async function readMonitorOutputRuntime(p){return {applied:p.output,ymccAvailable:true,rtssTemplate:p.rtssTemplate,rtssScale:p.rtssScale}};
    export const onMonitorOutputPreferencesChanged=()=>()=>{}, onMonitorHudAvailability=()=>()=>{};
    export const monitorOutputCoordinator={applyScoped:async p=>({ok:true,applied:p.output})};
    export async function saveRtssOsdBlock(){throw Error('Unexpected RTSS policy write')}export async function saveMonitorEditorChanges(edits){const saved=structuredClone(current);for(const change of edits.values())change.update(saved);current=saved;return {saved}};
    export const saveMonitorHudChoice=async()=>current;`,
  settingsRepository:`import {readMonitorOutputPreferences} from './monitorOutput';export async function readPersistedMonitorOutput(scope){scope.check();return readMonitorOutputPreferences();}`,
  monitorData:`export const subscribeMonitorSnapshot=()=>()=>{},subscribeMonitorTdpState=()=>()=>{};`,
  monitorGameLogo:`export const subscribeMonitorGameLogo=()=>()=>{};`,
  monitorHardwareMetadata:`export const subscribeMonitorCpuName=()=>()=>{};`,
  yeman:`export const captureRtssOverlayPower=()=>({powerScope:[1,0,0],publicationRevision:1,check(){}});export const setRtssZoom=async()=>({mode:'live'});`,
  powerLifecycleState:`export const getSharedPowerLifecycle=()=>window.__hw.power,isUiPowerReady=power=>power?.phase==='ready';
    export const sharedPowerOperationKey=power=>isUiPowerReady(power)?String(power.admissionRevision):undefined;
    export function onSharedPowerLifecycle(listener){
      const receive=e=>{window.__hw.power=e.detail;listener(e.detail);};
      window.addEventListener('fixture:power',receive);listener(getSharedPowerLifecycle());
      return ()=>window.removeEventListener('fixture:power',receive);
    }
    export function captureSharedPowerPublicationPermit(read=getSharedPowerLifecycle){
      const operationKey=sharedPowerOperationKey(read());if(!operationKey)return null;
      return {operationKey,wire:{powerScope:[1,0,0],powerPublicationRevision:1},current:()=>sharedPowerOperationKey(read())===operationKey};
    }
    export async function confirmSharedPowerPublication(permit){
      const fixture=window.__hw;
      fixture.confirmations=(fixture.confirmations??0)+1;
      const failure=fixture.rejectNextConfirmation;
      delete fixture.rejectNextConfirmation;
      if(failure==='error')throw Error('fixture shared Ready readback unavailable');
      if(failure==='late-denied')return new Promise(resolve=>{fixture.finishRetiredConfirmation=()=>resolve(false);});
      if(failure==='hold')return new Promise(resolve=>{fixture.finishAdvisoryConfirmation=()=>resolve(permit.current());});
      return failure!=='denied'&&permit.current();
    }
    export const beginSharedPowerLifecycleReadback=()=>null,isSharedPowerLifecycleAdmitted=()=>true,sharedPowerWriteScope=()=>null;`,
  keyFeedback:`export const captureKeyFeedbackAction=()=>null,captureKeyFeedbackControlChange=()=>()=>{},captureKeyFeedbackPopupActivation=()=>null,
    sameKeyFeedbackScope=()=>true,sendKeyFeedback=()=>{},captureKeyFeedbackPower=()=>null,captureKeyFeedbackActivationPower=()=>null,captureKeyFeedbackGamepadPower=()=>null;
    export const feedbackOnGamepadReturn=()=>{};
    export function feedbackOnSwitch(event,value,read,commit){return commit(value,()=>{window.__hw.acceptedSaving=(window.__hw.acceptedSaving??0)+1})}
    export function feedbackOnChange(event,cue,expected,read,apply){return apply()}`,
};
const entry=`import {createApp,KeepAlive,h,ref} from 'vue';import Settings from './src/components/MonitorOutputSettings.vue';
  const state={preset:'slow',sensorSaving:false,sensorSavingAvailable:true,globalMs:3000,runtimePeriodMs:3000,monitorInputsConfirmed:true};
  if(location.hash==='#monitor-input-drift')Object.assign(state,{sensorSaving:true,monitorInputsConfirmed:false});
  if(location.hash==='#poll-runtime-drift')Object.assign(state,{preset:'fast',globalMs:500,runtimePeriodMs:3000});
  if(location.hash==='#cache-error')Object.assign(state,{sensorSaving:null,sensorCheckNeeded:true});
  if(location.hash==='#unconfigured')Object.assign(state,{sensorSaving:null,sensorCheckNeeded:false,sensorPolicy:'budget-unconfigured'});
  if(location.hash==='#missing-saving')delete state.sensorSaving;
  if(location.hash==='#string-saving')state.sensorSaving='false';
  if(location.hash==='#invalid-availability')state.sensorSavingAvailable='true';
  window.__hw={state,calls:[],power:{phase:'ready',admissionRevision:1}};
  const visible=ref(true);
  window.__showSettings=value=>{visible.value=value};
  const app=location.hash==='#return-during-read'
    ?createApp({render:()=>h(KeepAlive,null,{default:()=>visible.value?h(Settings,{overviewOnly:true}):null})})
    :createApp(Settings,{overviewOnly:true});
  app.mount('#app');`;
const css=[];
const plugin=monitorHudVuePlugin(root);
const result=await build({stdin:{contents:entry,resolveDir:root,loader:'ts'},bundle:true,write:false,format:'esm',plugins:[{name:'fixture',setup(b){
  b.onResolve({filter:/.*/},args=>{const name=args.path.replace(/^@\/bridge\//,'').replace(/^\.\//,'').replace(/\.ts$/,'');return mocks[name]?{path:name,namespace:'mock'}:null;});
  b.onLoad({filter:/.*/,namespace:'mock'},args=>({contents:mocks[args.path],loader:'ts',resolveDir:root}));
  plugin.setup({...b,onLoad(filter,loader){b.onLoad(filter,async args=>{const loaded=await loader(args);if(args.path.endsWith('.vue')){
    const match=loaded.contents.match(/__component\.__ymccHudCss=(.*);export default __component;$/m);if(match)css.push(JSON.parse(match[1]));
  }return loaded;});}});
}}]});
const fixtureUrl = keepHtml ? pathToFileURL(path.join(out,'fixture.html')).href : 'http://ymcc-fixture.invalid/monitor';
const fixtureDocument = `<!doctype html><meta charset="utf-8"><style>${fs.readFileSync('src/styles/tokens.css','utf8')}\n${css.join('\n')}\nbody{padding:8px;background:#20252d;color:var(--text);font:14px system-ui}#app{max-width:604px;margin:auto}</style><main id="app"></main><script type="module">${result.outputFiles[0].text.replaceAll('</script','<\\/script')}</script>`;
if (keepHtml) writeBootFixtureFile(out,'fixture.html',fixtureDocument);
const browserRun = await launchBootBrowser(() => chromium, {executablePath: process.env.YMCC_UI_BROWSER_EXE});
const {browser} = browserRun;
try{
  const page=await browser.newPage({viewport:{width:620,height:820}});const errors=[];page.on('pageerror',error=>errors.push(String(error)));
  if (!keepHtml) {
    await page.route('**/*', route => route.request().url() === fixtureUrl
      ? route.fulfill({contentType: 'text/html; charset=utf-8', body: fixtureDocument})
      : route.abort());
  }
  await page.goto(fixtureUrl);page.setDefaultTimeout(5000);
  const preset=page.getByRole('button',{name:'监控刷新率'}),saving=page.getByRole('switch',{name:'监控节能'});
  const row=page.locator('.monitor-hw-settings'),card=page.getByRole('region',{name:'监控输出'});
  await preset.waitFor();await page.waitForFunction(()=>!document.querySelector('[aria-label="监控刷新率"]').disabled);
  const choose=async (label)=>{await preset.click();await page.getByRole('option',{name:label}).click();};
  const text=async(label)=>page.waitForFunction(s=>document.querySelector('[aria-label="监控刷新率"]').textContent.includes(s),label);
  async function verifyPanel(mode){
    for(const width of [620,430,320,390]){
      await page.setViewportSize({width,height:820});
      const clipped=await card.evaluate(root=>{
        const labels=[...root.querySelectorAll('.monitor-overview-controls .toggle-label,.monitor-hw-saving .toggle-label,.monitor-hw-saving > span,.monitor-hw-settings .dd-selected-label')];
        if(labels.length<5)throw Error('missing monitor controls');
        return labels.filter(el=>{
          const range=document.createRange();
          range.selectNodeContents(el);
          const box=range.getBoundingClientRect(),parent=el.parentElement.getBoundingClientRect();
          return range.getClientRects().length!==1||box.left<parent.left-1||box.right>parent.right+1||box.right>innerWidth;
        }).map(el=>el.textContent.trim());
      });
      if(width===320&&!receiptOnly)await captureBootFixturePng(card,out,mode+'-320.png');
      assert.deepEqual(clipped,[],mode+' at '+width+'px');
    }
  }
  await verifyPanel('custom');
  for(const width of [620,390]){
    await page.setViewportSize({width,height:820});
    const r=await row.boundingBox(),p=await preset.boundingBox(),s=await saving.boundingBox();
    const display=await page.locator('.monitor-overview-controls').boundingBox(),cross=await page.getByRole('button',{name:'屏幕准星'}).boundingBox();
    assert(p.x+p.width<=s.x&&s.x+s.width<=r.x+r.width&&display.y+display.height<=r.y&&r.y+r.height<=cross.y);
  }
  if (!receiptOnly) await captureBootFixturePng(card,out,'custom-monitor.png');
  await choose('快 · 500 ms');await text('快');
  assert(await preset.evaluate(node=>node===document.activeElement),'preset focus lost after success');
  await saving.click();await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')==='true');
  await page.getByRole('button',{name:'RTSS监控'}).click();await page.locator('.monitor-overview-rtss').waitFor();await text('快');
  assert.equal(await saving.getAttribute('aria-checked'),'true');
  if (!receiptOnly) await captureBootFixturePng(card,out,'rtss-monitor.png');
  await verifyPanel('rtss');
  await page.evaluate(()=>window.__hw.fail=true);await choose('中 · 1000 ms');await page.getByRole('alert').filter({hasText:'fixture refusal'}).waitFor();await text('快');
  assert(await preset.evaluate(node=>node===document.activeElement),'preset focus lost after refusal');
  await page.keyboard.press('Enter');
  await page.getByRole('option',{name:'中 · 1000 ms'}).waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(()=>window.__hw.fail=false);await choose('中 · 1000 ms');await text('中');
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[
    {mode:'apply-preset',pollPreset:'fast'},{mode:'apply-saving',sensorSaving:true},{mode:'apply-preset',pollPreset:'medium'},{mode:'apply-preset',pollPreset:'medium'},
  ]);
  for(const desired of [false,true]){
    const before=await page.evaluate(()=>{
      const f=window.__hw;
      f.timeoutOnce=true;
      return {calls:f.calls.length,accepted:f.acceptedSaving??0};
    });
    await saving.click();
    await page.getByRole('alert').filter({hasText:'未能读取 HWiNFO 设置'}).waitFor();
    assert.equal(await saving.count(),0,'timeout must retire the old switch');
    await page.getByRole('button',{name:'检测 HWiNFO'}).click();
    await page.waitForFunction(value=>document.querySelector('[aria-label="监控节能"]:not(:disabled)')?.getAttribute('aria-checked')===String(value),desired);
    assert.equal(await page.getByRole('alert').filter({hasText:'未能读取 HWiNFO 设置'}).count(),0);
    const after=await page.evaluate(start=>({calls:window.__hw.calls.slice(start),accepted:window.__hw.acceptedSaving??0}),before.calls);
    assert.equal(after.accepted,before.accepted,'manual detection must not acknowledge a timed-out change');
    assert.deepEqual(after.calls,[{mode:'apply-saving',sensorSaving:desired},{mode:'probe-settings'}]);
  }
  console.log('PASS: ON and OFF readback timeouts recover by explicit detection without a second write');
  await page.evaluate(()=>{window.__hw.timeoutOnce=true;});
  await choose('快 · 500 ms');
  await page.getByRole('alert').filter({hasText:'未能读取 HWiNFO 设置'}).waitFor();
  assert(await page.getByRole('button',{name:'检测 HWiNFO'}).evaluate(node=>node===document.activeElement),'disabled preset must hand focus to detection');
  await page.keyboard.press('Enter');
  await text('快');
  await saving.waitFor();
  const failedStart=await page.evaluate(()=>{
    Object.assign(window.__hw,{fail:true,timeoutOnce:true});
    return window.__hw.calls.length;
  });
  await saving.click();
  await page.waitForFunction(()=>!document.querySelector('.monitor-hw-settings').matches('[aria-busy="true"]'));
  const refusal=page.getByRole('alert').filter({hasText:'fixture refusal'});
  assert.equal(await refusal.count(),1,'readback timeout masked the apply refusal');
  assert.equal(await saving.count(),0);
  await page.evaluate(()=>{
    window.__hw.fail=false;
    window.dispatchEvent(new CustomEvent('ipc:monitor.hwinfo.healthChanged',
      {detail:{healthy:true,powerScope:[1,0,0],powerPublicationRevision:0}}));
  });
  await saving.waitFor();
  assert.equal(await saving.getAttribute('aria-checked'),'true');
  assert.equal(await refusal.count(),1,'automatic status recovery erased the apply refusal');
  assert.deepEqual(await page.evaluate(i=>window.__hw.calls.slice(i),failedStart),[{mode:'apply-saving',sensorSaving:false}]);
  for(const [desired,receipt] of [[false,null],[true,false],[false,true],[true,null]]){
    const before=await page.evaluate(value=>{
      window.__hw.savingReceipt=value;
      return window.__hw.acceptedSaving??0;
    },receipt);
    await saving.click();
    await page.waitForFunction(value=>document.querySelector('[aria-label="监控节能"]:not(:disabled)')?.getAttribute('aria-checked')===String(value),desired);
    assert.equal(await page.evaluate(()=>window.__hw.acceptedSaving??0),before,'unconfirmed native saving receipt reported success');
    assert.equal(await page.getByRole('alert').filter({hasText:'节能状态未确认'}).count(),1);
  }
  await page.evaluate(()=>{delete window.__hw.savingReceipt;window.__hw.legacyReceipt=true;});
  const priorLegacy=await page.evaluate(()=>window.__hw.acceptedSaving??0);
  await saving.click();
  await page.waitForFunction(n=>window.__hw.acceptedSaving===n+1,priorLegacy);
  assert.equal(await saving.getAttribute('aria-checked'),'false');
  await page.goto(fixtureUrl+'#cache-error');
  await page.reload();
  const probe=page.getByRole('button',{name:'检测 HWiNFO'}),enableSaving=page.getByRole('button',{name:'开启监控节能'}),enableAll=page.getByRole('button',{name:'启用全部受管组'});
  const unconfirmed=page.getByText('HWiNFO 节能状态未确认。',{exact:true});
  const assertOff=async()=>{
    if(await saving.count()){
      assert.equal(await saving.getAttribute('aria-checked'),'false');
      assert.equal(await saving.evaluate(el=>el.classList.contains('mixed')),false,'confirmed off must never render a half-on switch');
    }else{
      assert(await page.getByText('未确认',{exact:true}).isVisible()||await page.getByText('不可用',{exact:true}).isVisible(),'unknown must be labeled, not rendered as off');
      const savingAvailable=await page.evaluate(()=>window.__hw.state.sensorSavingAvailable===true);
      assert.equal(await enableSaving.count(),savingAvailable?1:0,'only supported unknown state offers an explicit enable action');
      assert.equal(await enableAll.count(),savingAvailable?1:0,'only supported unknown state offers an explicit disable action');
    }
  };
  await enableSaving.waitFor();await enableAll.waitFor();await assertOff();await unconfirmed.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[]);
  await probe.click();
  await page.waitForFunction(()=>!document.querySelector('.monitor-hw-settings').matches('[aria-busy="true"]'));
  await assertOff();await unconfirmed.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[{mode:'probe-settings'}]);
  await page.evaluate(()=>window.__hw.fail=true);
  await enableSaving.click();await page.getByRole('alert').filter({hasText:'fixture refusal'}).waitFor();await assertOff();
  await page.evaluate(()=>window.__hw.fail=false);
  await enableAll.focus();
  await enableAll.press('Enter');
  await probe.waitFor({state:'hidden'});
  await assertOff();await unconfirmed.waitFor({state:'hidden'});
  assert(await saving.evaluate(node=>node===document.activeElement),'saving control lost keyboard focus after readback');
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[{mode:'probe-settings'},{mode:'apply-saving',sensorSaving:true},{mode:'apply-saving',sensorSaving:false}]);
  const burstStart=await page.evaluate(()=>{
    Object.assign(window.__hw,{holdRead:true,drift:true});
    return window.__hw.calls.length;
  });
  // Deliver both clicks in one task, before Vue flushes the disabled state.
  await saving.evaluate(button=>{button.click();button.click();});
  await page.waitForFunction(()=>typeof window.__hw.releaseRead==='function');
  await assertOff();assert(await saving.isDisabled(),'switch re-enabled before readback');
  await saving.evaluate(button=>button.click());
  const displayToggle=page.locator('.monitor-overview-controls button[aria-label="显示监控"]');
  await displayToggle.focus();
  await page.evaluate(()=>{window.__hw.releaseRead();window.__hw.holdRead=false;});
  await page.getByRole('alert').filter({hasText:'重新读取的状态与请求不一致'}).waitFor();await assertOff();
  assert(await displayToggle.evaluate(node=>node===document.activeElement),'late readback stole focus from another control');
  assert.deepEqual(await page.evaluate(start=>window.__hw.calls.slice(start),burstStart),
    [{mode:'apply-saving',sensorSaving:true}],'rapid clicks must not repeat a hardware change');
  await page.evaluate(()=>window.__hw.drift=false);
  await enableAll.click();await enableAll.waitFor({state:'hidden'});await assertOff();
  await saving.click();await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')==='true');
  for (const desired of [false, true]) {
    const savedCalls = await page.evaluate(() => {
      window.__hw.retireSavingReceipt = true;
      return window.__hw.calls.length;
    });
    await saving.click();
    await page.getByRole('alert').filter({hasText:'重新读取的状态与请求不一致'}).waitFor();
    await page.locator('.monitor-hw-saving').getByText('未确认',{exact:true}).waitFor();
    assert.equal(await saving.count(), 0, 'a retired receipt must hide the confirmed saving switch');
    await enableSaving.waitFor();
    await enableAll.waitFor();
    assert.equal(await page.getByText('HWiNFO 监控输入未确认。可重新应用刷新率。',{exact:true}).count(), 0);
    assert.deepEqual((await page.evaluate(() => window.__hw.calls)).slice(savedCalls),
      [{mode:'apply-saving', sensorSaving:desired}]);
    await page.evaluate(() => { window.__hw.retireSavingReceipt = false; });
    await (desired ? enableSaving : enableAll).click();
    await page.waitForFunction(expected =>
      document.querySelector('[aria-label="监控节能"]:not(:disabled)')?.getAttribute('aria-checked') === String(expected),
    desired);
    await page.getByRole('alert').waitFor({state:'hidden'});
    assert.deepEqual((await page.evaluate(() => window.__hw.calls)).slice(savedCalls),
      [{mode:'apply-saving', sensorSaving:desired}, {mode:'apply-saving', sensorSaving:desired}]);
  }
  await page.goto(fixtureUrl+'#unconfigured');
  await page.reload();
  await unconfirmed.waitFor();await assertOff();
  assert(await probe.isVisible(),'unconfirmed settings without a receipt must offer a read-only check');
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[]);
  await page.evaluate(()=>window.__hw.probedState={sensorSaving:true,sensorCheckNeeded:false});
  await probe.click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')==='true');
  await enableAll.waitFor({state:'hidden'});await probe.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[{mode:'probe-settings'}]);
  await page.goto(fixtureUrl);
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]:not(:disabled)'));
  await page.evaluate(()=>window.__hw.rejectPeriod=true);
  await saving.click();
  await page.getByRole('alert').filter({hasText:'runtime period differs'}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('.monitor-hw-settings').matches('[aria-busy="true"]'));
  await assertOff();
  await probe.waitFor();await enableAll.waitFor();
  await page.evaluate(()=>{window.__hw.rejectPeriod=false;window.__hw.state.runtimePeriodMs=3000;});
  await enableSaving.click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')==='true');
  await probe.waitFor({state:'hidden'});await enableAll.waitFor({state:'hidden'});
  await page.evaluate(()=>window.__hw.presetReadbackPeriod=3000);
  await choose('中 · 1000 ms');
  await page.getByRole('alert').filter({hasText:'重新读取的状态与请求不一致'}).waitFor();
  await page.evaluate(()=>delete window.__hw.presetReadbackPeriod);
  await choose('中 · 1000 ms');await text('中');
  await page.getByRole('alert').waitFor({state:'hidden'});
  await page.waitForFunction(()=>!document.querySelector('.monitor-hw-settings').matches('[aria-busy="true"]'));
  assert.deepEqual((await page.evaluate(()=>window.__hw.calls)).slice(-2),[
    {mode:'apply-preset',pollPreset:'medium'},{mode:'apply-preset',pollPreset:'medium'},
  ]);
  for(const [label,wrong] of [['快 · 500 ms',3000],['慢 · 3000 ms',1000],['中 · 1000 ms',500]]){
    await page.evaluate(ms=>Object.assign(window.__hw,{savedPeriod:ms,presetReadbackPeriod:ms}),wrong);
    await choose(label);
    await page.waitForFunction(()=>!document.querySelector('.monitor-hw-settings').matches('[aria-busy="true"]'));
    assert.equal(await page.getByRole('alert').filter({hasText:'重新读取的状态与请求不一致'}).count(),1,'matching periods contradicted the preset label');
    await text('当前配置');
    await page.evaluate(()=>{delete window.__hw.savedPeriod;delete window.__hw.presetReadbackPeriod;});
    await choose(label);
    await page.getByRole('alert').waitFor({state:'hidden'});
    await text(label[0]);
  }
  await page.goto(fixtureUrl+'#poll-runtime-drift');
  await page.reload();
  await enableSaving.waitFor();
  assert.match(await page.locator('[aria-label="监控刷新率"]').innerText(),/运行中 · 3000 ms/);
  if (!receiptOnly) await captureBootFixturePng(card,out,'runtime-drift.png');
  await verifyPanel('drift');
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[]);
  await choose('快 · 500 ms');
  await text('快');
  await saving.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[{mode:'apply-preset',pollPreset:'fast'}]);
  for(const hash of ['#missing-saving','#string-saving','#invalid-availability']){
    await page.goto(fixtureUrl+hash);
    await page.reload();
    await page.waitForFunction(()=>!document.querySelector('[aria-label="监控刷新率"]')?.disabled);
    await assertOff();
    assert.equal(await probe.isVisible(),true,hash+' must offer a read-only check');
    assert.equal(await unconfirmed.isVisible(),hash!=='#invalid-availability',hash+' has the wrong status');
    assert.equal(await enableSaving.isVisible(),hash!=='#invalid-availability',hash+' has the wrong write admission');
    assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[],hash+' must not write on load');
    await page.evaluate(()=>window.__hw.probedState={sensorSavingAvailable:true,sensorSaving:false});
    await probe.click();
    await probe.waitFor({state:'hidden'});
    await assertOff();
    assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[{mode:'probe-settings'}]);
  }
  await page.goto(fixtureUrl);
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]:not(:disabled)'));
  const sendHealth = (healthy,proof={powerScope:[1,0,0],powerPublicationRevision:1}) => page.evaluate(detail => window.dispatchEvent(new CustomEvent('ipc:monitor.hwinfo.healthChanged',{detail})), {healthy,...proof});
  // Same-scope advisory notices during a slow status call are one trailing refresh.
  const advisoryProof = {powerScope:[1,0,0],powerPublicationRevision:0};
  await page.evaluate(()=>{window.__hw.timeoutOnce=true;});
  await sendHealth(false,advisoryProof);
  const readError=page.getByRole('alert').filter({hasText:'未能读取 HWiNFO 设置'});
  await readError.waitFor();
  assert.equal(await saving.count(),0);
  await sendHealth(true,advisoryProof);
  await saving.waitFor();
  assert.equal(await readError.count(),0,'confirmed passive recovery must retire the stale read error');
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[]);
  const advisoryBefore = await page.evaluate(() => {
    window.__hw.holdRead = true;
    return {reads:window.__hw.statusReads, confirmations:window.__hw.confirmations};
  });
  await sendHealth(false, advisoryProof);
  await page.waitForFunction(() => typeof window.__hw.releaseRead === 'function');
  await page.evaluate(proof => {
    window.__hw.state.sensorSaving = true;
    for (let i = 0; i < 8; i++) {
      window.dispatchEvent(new CustomEvent('ipc:monitor.hwinfo.healthChanged', {detail:{healthy:i%2===0,...proof}}));
    }
  }, advisoryProof);
  assert.equal(await page.evaluate(() => window.__hw.statusReads), advisoryBefore.reads+1,
    'same-scope advisory burst must not submit additional status work while its read is pending');
  assert.equal(await saving.getAttribute('aria-checked'), 'false', 'an advisory notice must not clear the prior switch by itself');
  await page.evaluate(() => {window.__hw.holdRead=false;window.__hw.releaseRead();});
  await page.waitForFunction(() => document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')==='true');
  assert.deepEqual(await page.evaluate(() => ({reads:window.__hw.statusReads, confirmations:window.__hw.confirmations, writes:window.__hw.calls})),
    {reads:advisoryBefore.reads+2,confirmations:advisoryBefore.confirmations+1,writes:[]},
    'the trailing read alone must confirm and publish the current setting');
  console.log('PASS: eight advisory notices share one trailing status read with one Ready confirmation and no writes');

  const edgeBefore = await page.evaluate(() => {
    window.__hw.holdRead = true;
    delete window.__hw.releaseRead;
    return {reads:window.__hw.statusReads, confirmations:window.__hw.confirmations};
  });
  await sendHealth(false, advisoryProof);
  await page.waitForFunction(() => typeof window.__hw.releaseRead === 'function');
  await sendHealth(true, advisoryProof);
  await sendHealth(false);
  await unconfirmed.waitFor();
  assert.equal(await page.evaluate(() => window.__hw.statusReads), edgeBefore.reads+1,
    'an exact producer loss must drop the advisory retry');
  await page.evaluate(() => {window.__hw.holdRead=false;window.__hw.state.sensorSaving=false;});
  await sendHealth(true);
  await page.waitForFunction(() => document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')==='false');
  await page.evaluate(() => window.__hw.releaseRead());
  assert.equal(await saving.getAttribute('aria-checked'), 'false', 'a retired read must not restore the old switch');
  assert.deepEqual(await page.evaluate(() => ({reads:window.__hw.statusReads, confirmations:window.__hw.confirmations, writes:window.__hw.calls})),
    {reads:edgeBefore.reads+2,confirmations:edgeBefore.confirmations+1,writes:[]},
    'fresh producer proof must bypass the retired read without repeating the dropped advisory retry');
  console.log('PASS: exact producer loss retires the advisory retry and recovery bypasses the delayed reader');
  // The advisory can also arrive after status IPC has replied, during final confirmation.
  await page.goto(fixtureUrl);
  await page.waitForFunction(() => document.querySelector('[aria-label="监控节能"]:not(:disabled)'));
  const beforeHeldConfirmation = await page.evaluate(() => {
    const fixture = window.__hw;
    fixture.state.sensorSaving = null;
    fixture.rejectNextConfirmation = 'hold';
    return {reads: fixture.statusReads, confirmations: fixture.confirmations};
  });
  await sendHealth(false, advisoryProof);
  await page.waitForFunction(() => typeof window.__hw.finishAdvisoryConfirmation === 'function');
  await page.evaluate(proof => {
    window.__hw.state.sensorSaving = true;
    window.dispatchEvent(new CustomEvent('ipc:monitor.hwinfo.healthChanged', {detail:{healthy:true,...proof}}));
    window.dispatchEvent(new CustomEvent('ipc:monitor.hwinfo.healthChanged', {detail:{healthy:false,...proof}}));
  }, advisoryProof);
  const activity = () => page.evaluate(() => ({
    reads: window.__hw.statusReads, confirmations: window.__hw.confirmations, writes: window.__hw.calls,
  }));
  assert.deepEqual(await activity(), {
    reads: beforeHeldConfirmation.reads+1, confirmations: beforeHeldConfirmation.confirmations+1, writes: [],
  }, 'advisories must share the pending read during final confirmation');
  assert.equal(await saving.getAttribute('aria-checked'), 'false');
  await page.evaluate(() => window.__hw.finishAdvisoryConfirmation());
  await page.waitForFunction(() => document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')==='true');
  assert.deepEqual(await activity(), {
    reads: beforeHeldConfirmation.reads+2, confirmations: beforeHeldConfirmation.confirmations+2, writes: [],
  }, 'one trailing read must confirm the new settings after the held confirmation settles');
  for(const [enabled, failure] of [[false,'denied'],[true,'denied'],[true,'error']]){
    await page.goto(fixtureUrl+(enabled?'#monitor-input-drift':''));
    await page.reload();
    await page.waitForFunction(expected=>document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')===String(expected),enabled);
    const before=await page.evaluate(rejection=>{
      window.__hw.rejectNextConfirmation=rejection;
      return [window.__hw.statusReads,window.__hw.confirmations];
    },failure);
    // An earlier health notice requests verification without retiring the current admission.
    await sendHealth(false,{powerScope:[1,0,0],powerPublicationRevision:0});
    await page.waitForFunction(count=>window.__hw.confirmations===count,before[1]+1);
    assert.equal(await saving.count(),0,`failed shared confirmation kept a stale ${enabled?'ON':'OFF'} switch (${failure})`);
    await unconfirmed.waitFor();
    assert.equal(await enableSaving.count(),1);
    assert.equal(await enableAll.count(),1);
    assert.equal(await page.evaluate(()=>window.__hw.statusReads),before[0]+1);
    assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[],'confirmation failure must not restart HWiNFO');
    await probe.click();
    await page.waitForFunction(expected=>document.querySelector('[aria-label="监控节能"]:not(:disabled)')?.getAttribute('aria-checked')===String(expected),enabled);
    assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[{mode:'probe-settings'}]);
  }
  await page.goto(fixtureUrl);
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]:not(:disabled)'));
  await page.evaluate(()=>window.__hw.rejectNextConfirmation='late-denied');
  await sendHealth(false,{powerScope:[1,0,0],powerPublicationRevision:0});
  await page.waitForFunction(()=>typeof window.__hw.finishRetiredConfirmation==='function');
  await sendHealth(false);
  await page.evaluate(()=>window.__hw.state.sensorSaving=true);
  await sendHealth(true);
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')==='true');
  await page.evaluate(()=>window.__hw.finishRetiredConfirmation());
  assert.equal(await saving.getAttribute('aria-checked'),'true','a retired denial cannot clear more recent proof');
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[]);
  await page.goto(fixtureUrl);
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]:not(:disabled)'));
  for(const enabled of [true,false]){
    await saving.click();
    const waitForSavingState = () => page.waitForFunction(expected =>
      document.querySelector('[aria-label="监控节能"]:not(:disabled)')?.getAttribute('aria-checked') === String(expected), enabled);
    await waitForSavingState();
    for(const output of ['自定义监控','RTSS监控']){
      await page.getByRole('button',{name:output,exact:true}).click();
      const scenario = `${output} (saving ${enabled})`;
      const startingReads = await page.evaluate(()=>window.__hw.statusReads);
      const writes = await page.evaluate(()=>window.__hw.calls.length);
      await sendHealth(false);
      await unconfirmed.waitFor({timeout:2000});
      assert.equal(await saving.count(),0,scenario+' kept a confirmed switch after loss');
      assert.equal(await page.evaluate(()=>window.__hw.statusReads),startingReads,scenario+' started a read while the producer was down');
      await page.evaluate(()=>{window.__hw.holdRead=true;delete window.__hw.releaseRead;});
      await sendHealth(true);
      await page.waitForFunction(()=>typeof window.__hw.releaseRead==='function');
      await unconfirmed.waitFor();
      await sendHealth(false);
      await page.evaluate(()=>{window.__hw.holdRead=false;window.__hw.releaseRead();});
      await unconfirmed.waitFor();
      assert.equal(await saving.count(),0,scenario+' accepted a late reply after the next loss');
      await sendHealth(true);
      await waitForSavingState();
      assert.equal(await page.evaluate(()=>window.__hw.statusReads),startingReads+2,scenario+' did not read once per recovery');
      assert.equal(await page.evaluate(()=>window.__hw.calls.length),writes,scenario+' applied settings on a notification');
    }
  }
  const setPower=(phase,admissionRevision,publicationAdmissionReused)=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('fixture:power',{detail})),{phase,admissionRevision,publicationAdmissionReused});
  const wakeReads=await page.evaluate(()=>window.__hw.statusReads);
  const wakeWrites=await page.evaluate(()=>window.__hw.calls.length);
  await page.evaluate(()=>{window.__hw.holdRead=true;delete window.__hw.releaseRead;});
  await sendHealth(true);
  await page.waitForFunction(()=>typeof window.__hw.releaseRead==='function');
  await setPower('suspending',2);
  await sendHealth(true); // A late health notice cannot reopen the public hold.
  await page.evaluate(()=>{window.__hw.holdRead=false;window.__hw.releaseRead();});
  await unconfirmed.waitFor();
  assert.equal(await saving.count(),0,'a retired read cannot confirm monitoring while sleeping');
  assert.equal(await page.evaluate(()=>window.__hw.statusReads),wakeReads+1,'sleep schedules no HWiNFO read');
  await setPower('ready',2);
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]')!==null);
  await setPower('ready',2);
  assert.equal(await page.evaluate(()=>window.__hw.statusReads),wakeReads+2,'readmission starts one fresh status read');
  assert.equal(await page.evaluate(()=>window.__hw.calls.length),wakeWrites,'power readmission does not replay a management operation');
  await sendHealth(false,{powerScope:[1,0,1],powerPublicationRevision:1});
  assert.equal(await saving.count(),1,'a late health loss from another power scope cannot clear the confirmed switch');
  await sendHealth(false,{});
  assert.equal(await saving.count(),1,'an unscoped health notice cannot clear the confirmed switch');
  await sendHealth(false,{powerScope:[1,0,0],powerPublicationRevision:0});
  await page.waitForFunction(expected=>window.__hw.statusReads===expected,wakeReads+3);
  await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]')!==null);
  await setPower('ready',2,true);
  await sendHealth(false);
  await page.waitForFunction(expected=>window.__hw.statusReads===expected,wakeReads+4);
  assert.equal(await saving.count(),1,'a notice on an exactly reused admission can only request readback');
  await page.goto(fixtureUrl+'#monitor-input-drift');
  await page.reload();
  const inputWarning=page.getByText('HWiNFO 监控输入未确认。可重新应用刷新率。',{exact:true});
  await inputWarning.waitFor();
  assert.equal(await saving.getAttribute('aria-checked'),'true','independent INI drift must not turn confirmed saving into a half switch');
  for(const proof of [null,'true',true,false]){
    await setPower('suspending',2);
    await saving.waitFor({state:'hidden'});
    await page.evaluate(value=>window.__hw.state.monitorInputsConfirmed=value,proof);
    await setPower('ready',2);
    await saving.waitFor();
    assert.equal(await saving.getAttribute('aria-checked'),'true');
    assert.equal(await inputWarning.count(),proof===true?0:1,'wake must not treat malformed monitor input proof as confirmed');
  }
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[],'INI drift is not authorization for an automatic restart');
  await choose('慢 · 3000 ms');
  await inputWarning.waitFor({state:'hidden'});
  await page.waitForFunction(()=>!document.querySelector('.monitor-hw-settings').matches('[aria-busy="true"]'));
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[{mode:'apply-preset',pollPreset:'slow'}]);
  for(const [proof,target] of [[false,false],['true',true],[null,false],[true,true]]){
    await page.evaluate(value=>window.__hw.readbackInputs=value,proof);
    await saving.click();
    await page.waitForFunction(expected=>document.querySelector('[aria-label="监控节能"]:not(:disabled)')?.getAttribute('aria-checked')===String(expected),target);
    if(proof!==true)await page.getByRole('alert').filter({hasText:'重新读取的状态与请求不一致'}).waitFor();
    else await page.getByRole('alert').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>window.__hw.acceptedSaving??0),proof===true?1:0,
      'a native acknowledgement must not outrun the final monitor input readback');
  }
  const superseded=[];
  for(const phase of ['probe','apply-read','apply-confirm','apply-confirm-success','apply-confirm-disable','apply-confirm-sleep']){
    const probing=phase==='probe',disable=phase==='apply-confirm-disable',sleep=phase==='apply-confirm-sleep';
    const finalOn=phase==='apply-confirm-success'||disable;
    await page.goto(fixtureUrl+(probing?'#cache-error':''));
    await page.reload();
    if(probing)await probe.waitFor();
    else await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]:not(:disabled)'));
    if(disable){
      await page.evaluate(()=>window.__hw.state.sensorSaving=true);
      await sendHealth(true);
      await page.waitForFunction(()=>document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')==='true');
    }
    const initial=await page.evaluate(phase=>{
      const f=window.__hw;
      if(phase==='probe')f.probedState={sensorSaving:true,sensorCheckNeeded:false};
      if(phase==='apply-read')f.holdRead=true;
      else f.rejectNextConfirmation='hold';
      return f.statusReads;
    },phase);
    if(probing)await probe.click();else await saving.click();
    await page.waitForFunction(()=>!!(window.__hw.releaseRead||window.__hw.finishAdvisoryConfirmation));
    await page.evaluate(({proof,finalOn})=>{
      const f=window.__hw;
      const resume=f.releaseRead??f.finishAdvisoryConfirmation;
      delete f.releaseRead;delete f.finishAdvisoryConfirmation;
      f.holdRead=true;Object.assign(f.state,{sensorSaving:finalOn,sensorCheckNeeded:false});
      for(let i=0;i<8;i++)window.dispatchEvent(new CustomEvent('ipc:monitor.hwinfo.healthChanged',
        {detail:{healthy:i%2===0,...proof}}));
      resume();
    },{proof:advisoryProof,finalOn:sleep||finalOn});
    await page.waitForFunction(()=>typeof window.__hw.releaseRead==='function');
    const interim=await page.evaluate(()=>({
      value:document.querySelector('[aria-label="监控节能"]')?.getAttribute('aria-checked')??null,
      accepted:window.__hw.acceptedSaving??0,
      busy:document.querySelector('.monitor-hw-settings').getAttribute('aria-busy')
    }));
    if(sleep)await setPower('suspending',2);
    await page.evaluate(()=>{window.__hw.holdRead=false;window.__hw.releaseRead();});
    if(sleep){
      await unconfirmed.waitFor();
      assert.equal(await saving.count(),0);
      assert.equal(await page.evaluate(()=>window.__hw.acceptedSaving??0),0);
      await page.evaluate(()=>window.__hw.state.sensorSaving=false);
      await setPower('ready',2);
    }
    await page.waitForFunction(value=>document.querySelector('[aria-label="监控节能"]:not(:disabled)')?.getAttribute('aria-checked')===String(value),finalOn);
    const final=await page.evaluate(()=>({reads:window.__hw.statusReads,actions:window.__hw.calls,accepted:window.__hw.acceptedSaving??0}));
    assert.equal(final.reads,initial+(probing?1:2)+(sleep?1:0),'one trailing read per burst and one on wake');
    assert.deepEqual(final.actions,[probing?{mode:'probe-settings'}:{mode:'apply-saving',sensorSaving:!disable}]);
    superseded.push({phase,interim,accepted:final.accepted});
  }
  console.log('HWiNFO advisory during explicit readback',JSON.stringify(superseded));
  await page.goto(fixtureUrl+'#return-during-read');
  for(const operation of ['saving','preset'])for(const fail of [false,true]){
    await page.reload();
    await saving.waitFor();
    const start=await page.evaluate(reject=>{
      Object.assign(window.__hw,{holdWrite:true,fail:reject});
      return window.__hw.statusReads;
    },fail);
    if(operation==='saving')await saving.click();
    else await choose('快 · 500 ms');
    await page.waitForFunction(()=>typeof window.__hw.releaseWrite==='function');
    for(let i=0;i<2;i++){
      await page.evaluate(()=>window.__showSettings(false));
      await card.waitFor({state:'detached'});
      await page.evaluate(()=>window.__showSettings(true));
      await card.waitFor();
    }
    assert.equal(await page.evaluate(()=>window.__hw.statusReads),start,'read before the write completed');
    await page.evaluate(()=>window.__hw.releaseWrite());
    await saving.waitFor();
    await text(operation==='preset'&&!fail?'快':'慢');
    assert.equal(await saving.getAttribute('aria-checked'),String(operation==='saving'&&!fail));
    assert.equal(await page.getByRole('alert').count(),0,'old page displayed a late error');
    assert.equal(await page.evaluate(()=>window.__hw.statusReads),start+1,'reactivation did not coalesce reads');
    assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[operation==='saving'
      ?{mode:'apply-saving',sensorSaving:true}:{mode:'apply-preset',pollPreset:'fast'}]);
    assert.equal(await page.evaluate(()=>window.__hw.acceptedSaving??0),0);
  }
  console.log('PASS: switching pages twice during saving and preset writes, success and refusal');
  await page.reload();
  await saving.waitFor();
  await page.evaluate(()=>{window.__hw.holdRead=true;});
  await saving.click();
  await page.waitForFunction(()=>typeof window.__hw.releaseRead==='function');
  await page.evaluate(()=>window.__showSettings(false));
  await card.waitFor({state:'detached'});
  await page.evaluate(()=>{
    window.__hw.holdRead=false;
    window.__hw.state.sensorSaving=false;
    window.__showSettings(true);
  });
  await card.waitFor();
  await page.evaluate(()=>window.__hw.releaseRead());
  await page.waitForFunction(()=>document.querySelector('.monitor-hw-settings')?.getAttribute('aria-busy')==='false');
  await saving.waitFor({timeout:1500});
  assert.equal(await saving.getAttribute('aria-checked'),'false');
  assert.equal(await page.getByRole('alert').count(),0,'stale settings feedback after reactivation');
  assert.equal(await page.evaluate(()=>window.__hw.acceptedSaving??0),0);
  assert.equal(await saving.evaluate(el=>document.activeElement===el),false);
  assert.deepEqual(await page.evaluate(()=>window.__hw.calls),[{mode:'apply-saving',sensorSaving:true}]);
  for(const {phase,interim,accepted} of superseded){
    assert.equal(interim.value,phase==='probe'?null:String(phase==='apply-confirm-disable'),phase+' published an obsolete saving state');
    assert.equal(interim.accepted,0,phase+' sent success feedback before the latest read');
    assert.equal(interim.busy,'true',phase+' released control before readback');
    assert.equal(accepted,phase==='apply-confirm-success'?1:0,phase+' final feedback does not match the confirmed state');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: shared layout, binary confirmed switch, unknown never masquerades as off, explicit normalize-on/off actions, failed/mismatched readback, retired ON/OFF receipt and explicit retry, manual detection, enable-all, delayed contradiction, first-run read-only detection, preset drift, ON and OFF health edges in both outputs and late reply cancellation, advisory coalescing through status and final confirmation, shared power hold and one read after readmission, independent INI drift and explicit retry, rejected shared Ready readback invalidates prior ON/OFF without restart and cannot erase newer proof');
}finally{await browserRun.close()}
});
