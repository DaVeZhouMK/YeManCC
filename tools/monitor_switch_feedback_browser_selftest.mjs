// Real overview, editor, switch components and live-edit queue with inert output ports.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
const root=process.cwd(), require=createRequire(path.join(root,'package.json'));
const {build}=require('esbuild'), {parse,compileScript}=require('vue/compiler-sfc');
const runtime=process.env.YMCC_UI_BROWSER_MODULE_DIR||'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const {chromium}=createRequire(path.join(runtime,'_monitor-feedback.cjs'))('playwright');
const stubs={
  '@/bridge/monitorOutput':`const f=()=>window.fixture;
    export async function readMonitorOutputPreferences(){return structuredClone(f().saved)}
    export async function readMonitorOutputRuntime(){return {applied:'ymcc',backend:true,ymccAvailable:true}}
    export async function saveMonitorOutputPreferences(value){
      f().saves.push(value);const result=await new Promise(resolve=>f().finishSave=resolve);
      if(!result)throw Error('fixture-save-failed');f().saved=result===true?value:result;return f().saved;
    }
    export const monitorOutputCoordinator={async apply(value){
      f().applies++;const ok=await new Promise(resolve=>f().finishApply=resolve);
      return {ok,phase:'done',applied:ok?(value.enabled?'ymcc':'off'):'unknown',reason:'fixture-apply-failed'};
    }};
    export const onMonitorOutputPreferencesChanged=()=>()=>{};
    export const onMonitorHudAvailability=()=>()=>{};`,
  '@/bridge/monitorHardwareMetadata':`export async function readMonitorCpuName(){return ''}`,
  '@/bridge/performanceSchedule':`const f=()=>window.fixture;
    export async function loadGameCustomConfig(access,options){
      if(f().fallbackReads>0){
        f().fallbackReads--;
        if(options?.requireReady)throw Error('fixture fallback is not confirmed');
        return {version:1,entries:{},rtss:{},autoMemory:false};
      }
      if(f().persistentFault){f().failedReads++;throw Error('fixture persistent read failure')}
      if(f().failRead){f().failRead=false;throw Error('fixture profile read failed')}
      const snapshot={version:1,entries:{...f().entries},rtss:{...f().rtss},autoMemory:f().autoMemory,autoMemoryExcluded:f().excluded};
      if(f().holdProfileRead){
        f().holdProfileRead=false;
        await new Promise(resolve=>f().releaseProfileRead=resolve);
      }
      return snapshot;
    }
    export const isGameCustomAutoMemoryExcluded=(config,key)=>config.autoMemoryExcluded?.includes(key)===true;
    export const allowsGameCustomAutoMemory=(config,key)=>config.autoMemory&&!isGameCustomAutoMemoryExcluded(config,key);
    export async function setGameCustomAutoMemory(value){
      if(!await new Promise(resolve=>f().finishGameSave=resolve))throw Error('fixture-game-save-failed');
      f().autoMemory=value;
    }
    export const onGameCustomConfigChanged=cb=>{
      f().publishProfiles=()=>cb({version:1,entries:{...f().entries},rtss:{...f().rtss},autoMemory:f().autoMemory,autoMemoryExcluded:f().excluded});
      return ()=>{delete f().publishProfiles};
    };
    export async function createGameCustomProfile(target,name,options){
      if(f().rejectCreate)throw Error('fixture create rejected');
      if(f().entries[target.exe]?.enabled===false &&
        options.restoreRevision!==JSON.stringify([f().entries[target.exe],f().rtss[target.exe]]))throw Error('stale restore');
      f().creates.push(target.exe);f().entries[target.exe]={enabled:true};
      if(f().persistentAfterWrite)f().persistentFault=true;
      if(f().failAfterWrite)f().failRead=true;
      return true;
    }
    export async function removeGameCustomProfile(target,revision,power,exclude){
      if(exclude!==allowsGameCustomAutoMemory(await loadGameCustomConfig(),target.exe))throw Error('请重新确认解除专属');
      f().removes.push(target.exe);delete f().entries[target.exe];
      if(f().persistentAfterWrite)f().persistentFault=true;
      if(f().failAfterWrite)f().failRead=true;
      if(f().holdAfterRemove)f().holdProfileRead=true;
    }
    export async function restorePerformanceScheduleIfConfigured(){f().restores++;return 'manual'}`,
  '@/bridge/gameCustomProfileTarget':`export const captureGameCustomProfileTarget=(game,generation)=>({...game,generation})`,
  '@/bridge/gamedetect':`export const detectedGameName=()=>'';`,
  '@/bridge/gamePolicyHysteresis':`export const gamePolicyKey=g=>g.exe;`,
  '@/bridge/settingsRepository':`export const getSettingsGeneration=()=>window.fixture?.generation??7;`,
  '@/bridge/quickActionLock':`export const tryAcquireQuickAction=()=>()=>{};`,
  '@/bridge/monitorData':`export const subscribeMonitorSnapshot=()=>()=>{};export const subscribeMonitorTdpState=()=>()=>{};`,
  '@/bridge/monitorGameLogo':`export const subscribeMonitorGameLogo=()=>()=>{};`,
  '@/bridge/yeman':`export async function setRtssZoom(){}`,
  '@/bridge/monitorHudUnderlayImport':`export async function prepareHudUnderlayFile(){}`,
  '@/bridge/monitorHudUnderlayPicker':`export async function pickNativeHudUnderlayFile(){}`,
  '@/bridge/ipc':`export const isNativeRuntime=false;export function emitNativeEvent(name,data){if(name==='keyFeedback.sound')window.fixture.sounds.push(data)}`,
  'fixture-power':`export const getSharedPowerLifecycle=()=>({});export const sharedPowerWriteScope=()=>[7,2,11];`,
  'profile-runtime':`export const isNativeRuntime=location.hash==='#profile-power';`,
  'profile-power':`
    let revision=1,ready=true;
    export function captureSharedPowerPublicationPermit(){
      const captured=revision;
      return ready?{operationKey:'fixture',wire:{powerPublicationRevision:captured},current:()=>ready&&captured===revision}:null;
    }
    export async function confirmSharedPowerPublication(permit){return permit.current()}
    export function onSharedPowerLifecycle(cb){
      window.fixture.power=value=>{ready=value;revision++;cb()};
      return ()=>{delete window.fixture.power};
    }`,
  'fixture-child':`export default {template:'<div/>'};`,
};
const baseline=process.env.YMCC_MONITOR_FEEDBACK_BASELINE;
const profileOnly=process.argv.includes('--game-profile-only');
if(profileOnly){
  stubs['@/robust/frontendDiagnostics']='export const reportFrontendTrace=()=>{},observeGamepadOverlaySessionEntry=()=>{}';
  stubs['@/router']='export const ROUTES=[]';
  stubs['@/bridge/yeman']+=';export const summonGet=async()=>({})';
  stubs['@/bridge/mouseModeState']='export const watchMouseModeState=()=>()=>{}';
}
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:`
 ${profileOnly?"import {moveFocus} from './src/gamepad/engine.ts';window.moveProfile=moveFocus;":''}
 import {createApp,h,ref} from 'vue';import Monitor from './src/components/MonitorOutputSettings.vue';
 import GameProfile from './src/components/GameCustomProfilePanel.vue';
 import {normalizeMonitorOutput} from './src/bridge/monitorHudModel';
 import {bindKeyFeedbackDocument,readKeyFeedback,withKeyFeedbackInputPower} from './src/bridge/keyFeedback';
 import {withGamepadActivation} from './src/gamepad/activationEvidence';
 const mounted=ref(true),instance=ref(null);
 const f=window.fixture={saved:normalizeMonitorOutput({enabled:true,output:'ymcc',popupEnabled:true}),sounds:[],saves:[],applies:0,autoMemory:false};
 f.press=el=>withKeyFeedbackInputPower([7,2,11],undefined,()=>withGamepadActivation(el,()=>el.click()));
 f.flush=()=>instance.value.flushEdits();f.unmount=()=>mounted.value=false;
 bindKeyFeedbackDocument('monitor-feedback',readKeyFeedback(undefined));
 const game=ref(null),open=ref(true);
 f.setOpen=value=>open.value=value;
 Object.assign(f,{entries:{},rtss:{},excluded:['b.exe'],creates:[],removes:[],game:exe=>game.value={exe,path:exe,pid:exe==='a.exe'?1:2}});
 f.refreshGame=patch=>{game.value={...game.value,...patch}};
 f.status=[];
 f.restores=0;
 if(location.hash==='#cold'){
   f.game('a.exe');f.holdProfileRead=true;f.entries['a.exe']={enabled:true};f.autoMemory=true;
 }
 createApp({render:()=>mounted.value?(location.search==='?game'?h(GameProfile,{game:game.value,open:open.value,onStatus:s=>f.status.push(s)}):h(Monitor,{overviewOnly:!location.search,previewOnly:true,ref:instance})):null}).mount('#app');`},
 write:false,bundle:true,format:'iife',platform:'browser',alias:{'@':path.join(root,'src')},
 define:{'process.env.NODE_ENV':'"production"'},loader:{'.png':'dataurl','.svg':'dataurl'},
 plugins:[{name:'monitor-switch-feedback',setup(b){
   b.onResolve({filter:/.*/},a=>{
     let key=a.path;
     if(a.importer.endsWith('GameCustomProfilePanel.vue')&&key==='@/bridge/ipc')key='profile-runtime';
     if(a.importer.endsWith('GameCustomProfilePanel.vue')&&key==='@/bridge/powerLifecycleState')key='profile-power';
     if(process.argv.includes('--game-profile-only')&&key.endsWith('/MonitorOutputSettings.vue'))key='fixture-child';
     if(a.importer.endsWith('keyFeedback.ts')&&key==='./powerLifecycleState')key='fixture-power';
     else if(a.importer.endsWith('keyFeedback.ts')&&key==='./ipc')key='@/bridge/ipc';
     else if(/\/(MonitorHudPreview|MonitorCrosshair|InlineIcon|AppIcon|OverflowGameName)\.vue$/.test(key))key='fixture-child';
     if(key in stubs)return {path:key,namespace:'stub'};
   });
   b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'ts'}));
   if(profileOnly)b.onLoad({filter:/gamepad[\\/]engine\.ts$/},a=>({contents:fs.readFileSync(a.path,'utf8')+'\nexport {moveFocus};',loader:'ts'}));
   b.onLoad({filter:/\.vue$/},a=>{
     const src=baseline&&a.path.endsWith('MonitorOutputSettings.vue')?baseline:a.path;
     const {descriptor,errors}=parse(fs.readFileSync(src,'utf8'));assert.deepEqual(errors,[]);
     return {contents:compileScript(descriptor,{id:'monitor-feedback',inlineTemplate:true}).content,loader:'ts'};
   });
 }}],
});
const server=createServer((req,res)=>{
  res.setHeader('Content-Type',req.url==='/test.js'?'text/javascript':'text/html; charset=utf-8');
  res.end(req.url==='/test.js'?bundle.outputFiles[0].text:'<!doctype html><div id="app"></div><script src="/test.js"></script>');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const cases=[],errors=[];
let browser;
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.YMCC_UI_BROWSER_EXE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  const page=await browser.newPage();page.setDefaultTimeout(4500);page.on('pageerror',e=>errors.push(e.message));
  const sw=name=>page.getByRole('switch',{name,exact:true});
  const held=async port=>page.waitForFunction(port=>typeof window.fixture[port]==='function',port);
  const settle=async (port,value)=>page.evaluate(([port,value])=>{const done=window.fixture[port];delete window.fixture[port];done(value)},[port,value]);
  const sounds=()=>page.evaluate(()=>window.fixture.sounds.map(data=>data.cue));
  const flush=()=>page.evaluate(()=>window.fixture.flush().catch(()=>{}));
  const reset=()=>page.goto(`http://127.0.0.1:${server.address().port}`);
  if(process.argv.includes('--game-profile-only')) {
    await page.goto('http://127.0.0.1:'+server.address().port+'/?game');
    const entry=page.locator('[data-gp-custom-entry]');
    const globalMode=page.locator('[data-gp-custom-remove]');
    const waitMode=async(dedicated,excluded=false)=>{
      await page.locator('[data-gp-custom-entry][aria-pressed="'+dedicated+'"]'+(excluded?'[title*="已排除"]':'')).waitFor();
      assert.equal(await globalMode.getAttribute('aria-pressed'),String(!dedicated));
    };
    const coldAuto=page.locator('[data-gp-custom-auto-memory]');
    await page.evaluate(()=>{fixture.rejectCreate=true;fixture.game('b.exe')});
    await waitMode(false,true);
    await entry.focus();await entry.evaluate(el=>fixture.press(el));
    await page.waitForFunction(()=>fixture.status.some(s=>s.error?.includes('fixture create rejected')));
    assert(await entry.evaluate(el=>document.activeElement===el),'failed restore must leave focus on the retry button');
    assert.deepEqual(await page.evaluate(()=>[fixture.creates,fixture.restores]),[[],0]);
    cases.push('rejected manual restore leaves the excluded game button focused');
    await page.reload();
    await page.evaluate(()=>{fixture.entries['a.exe']={enabled:false};fixture.game('a.exe')});
    await waitMode(false);
    await globalMode.click();
    assert.equal(await page.getByRole('dialog').count(),0);
    await entry.click();await waitMode(true);
    assert.deepEqual(await page.evaluate(()=>fixture.creates),['a.exe']);
    cases.push('disabled presets show global until manually restored');
    await globalMode.click();
    await page.getByRole('dialog').waitFor();
    await page.evaluate(()=>fixture.refreshGame({title:'Updated title'}));
    assert.equal(await page.getByRole('dialog').count(),1,'same-process metadata must not cancel confirmation');
    await page.evaluate(()=>fixture.refreshGame({processCreated:'new-birth'}));
    await page.getByRole('dialog').waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>fixture.removes),[]);
    cases.push('same game metadata preserves confirmation but PID reuse cancels it');
    await globalMode.focus();await page.keyboard.down('Space');
    await page.evaluate(()=>fixture.refreshGame({identityGeneration:2}));
    await page.keyboard.up('Space');
    assert.equal(await page.getByRole('dialog').count(),0);
    await globalMode.focus();await page.keyboard.down('Space');
    await page.evaluate(()=>fixture.refreshGame({title:'Another title'}));
    await page.keyboard.up('Space');
    await page.getByRole('dialog').waitFor();
    cases.push('held global mode follows process identity rather than metadata refreshes');
    await page.reload();
    await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-auto-memory]').disabled);
    await page.evaluate(()=>{
      const menu=document.querySelector('#app');
      menu.setAttribute('data-gp-game-quick-menu','');
      menu.insertAdjacentHTML('beforeend','<button data-gp-game-row="rules-entry" data-gp-game-rules-entry>Rules</button>');
      menu.querySelector('[data-gp-game-rules-entry]').focus();
      window.moveProfile(0,-1);
    });
    assert(await coldAuto.evaluate(el=>document.activeElement===el),'up from rules must reach auto-memory when no game is detected');
    cases.push('disabled profile entry does not block the available auto-memory button');
    await page.evaluate(()=>{
      document.querySelector('#app').insertAdjacentHTML('afterbegin','<button data-gp-game-row="controls">Controls</button>');
    });
    const navigate=(dx,dy)=>page.evaluate(([dx,dy])=>{
      window.moveProfile(dx,dy);
      const el=document.activeElement;
      return el.hasAttribute('data-gp-custom-auto-memory')?'auto':el.hasAttribute('data-gp-custom-entry')?'profile':el.hasAttribute('data-gp-custom-remove')?'global':el.dataset.gpGameRow;
    },[dx,dy]);
    for(const height of [720,800]){
      await page.setViewportSize({width:1280,height});
      for(const [exe,label] of [['a.exe','global'],['b.exe','excluded'],['c.exe','dedicated']]){
        await page.evaluate(exe=>{fixture.entries['c.exe']={enabled:true};fixture.game(exe)},exe);
        await waitMode(label==='dedicated',label==='excluded');
        await page.locator('[data-gp-game-row="controls"]').focus();
        for(const [x,y,expected] of [[0,1,'profile'],[-1,0,'profile'],[1,0,'global'],[1,0,'auto'],[1,0,'auto'],[-1,0,'global'],[-1,0,'profile'],[0,1,'rules-entry'],[0,-1,'profile'],[0,-1,'controls']]){
          assert.equal(await navigate(x,y),expected,height+' '+label+' direction '+x+','+y);
        }
        cases.push(height+' '+label+' keeps horizontal bounds and vertical profile navigation');
      }
    }
    for(const action of ['add','auto']){
      await page.reload();
      await page.evaluate(()=>fixture.game('a.exe'));
      await waitMode(false);
      await page.evaluate(()=>{
        fixture.entries['a.exe']={enabled:true};fixture.autoMemory=true;fixture.generation=8;
      });
      if(action==='add')await entry.click();
      else await coldAuto.evaluate(el=>fixture.press(el));
      assert.deepEqual(await page.evaluate(()=>[fixture.creates,fixture.removes,typeof fixture.finishGameSave]),[[],[],'undefined'],'stale menu action after directory switch: '+action);
      await waitMode(true);
      assert.equal(await coldAuto.getAttribute('aria-pressed'),'true');
      assert.equal(await page.getByRole('dialog').count(),0);
      cases.push('directory change reloads instead of submitting stale '+action);
    }
    await globalMode.click();await page.getByRole('dialog').waitFor();
    await page.evaluate(()=>{fixture.generation=9;fixture.entries={};fixture.autoMemory=false});
    await page.getByText('确认解除').click();
    await page.getByRole('dialog').waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>[fixture.removes,fixture.restores]),[[],0]);
    await waitMode(false);
    assert.equal(await coldAuto.getAttribute('aria-pressed'),'false');
    cases.push('directory change dismisses stale deletion without dispatch or restore');
    await page.goto('http://127.0.0.1:'+server.address().port+'/?game#profile-power');
    await page.reload();
    await page.evaluate(()=>{fixture.entries['a.exe']={enabled:true};fixture.game('a.exe')});
    await waitMode(true);
    await globalMode.click();await page.getByRole('dialog').waitFor();
    await page.evaluate(()=>fixture.power(false));
    await page.getByRole('dialog').waitFor({state:'detached'});
    assert(await entry.isDisabled()&&await coldAuto.isDisabled(),'suspend must retire old profile actions');
    await page.evaluate(()=>{fixture.holdProfileRead=true;delete fixture.entries['a.exe'];fixture.power(true)});
    await held('releaseProfileRead');
    assert(await entry.isDisabled()&&await coldAuto.isDisabled(),'wake must wait for current profile data');
    await settle('releaseProfileRead',true);
    await waitMode(false);
    await entry.hover();await page.mouse.down();
    await page.evaluate(()=>fixture.power(true));
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(()=>[fixture.creates,fixture.removes]),[[],[]],'held press cannot borrow a new Ready');
    await entry.click();await waitMode(true);
    assert.deepEqual(await page.evaluate(()=>fixture.creates),['a.exe']);
    cases.push('power transition retires dialog and held actions until fresh profile read');
    await page.goto('http://127.0.0.1:'+server.address().port+'/?game#cold');
    await page.reload();
    await held('releaseProfileRead');
    assert(await entry.isDisabled()&&await coldAuto.isDisabled(),'first read must precede profile actions');
    await entry.evaluate(el=>fixture.press(el));await coldAuto.evaluate(el=>fixture.press(el));
    assert.deepEqual(await page.evaluate(()=>[fixture.creates,fixture.removes,typeof fixture.finishGameSave]),[[],[],'undefined']);
    await settle('releaseProfileRead',true);
    await waitMode(true);
    assert(await entry.isEnabled()&&await coldAuto.isEnabled());
    assert.equal(await coldAuto.getAttribute('aria-pressed'),'true');
    cases.push('first confirmed profile read enables both actions with the saved labels');
    await page.evaluate(()=>fixture.setOpen(false));
    await page.evaluate(()=>{fixture.failRead=true;fixture.setOpen(true)});
    await page.waitForFunction(()=>fixture.status.some(s=>s.error?.includes('读取专属配置失败')));
    assert(await entry.isDisabled()&&await coldAuto.isDisabled());
    assert.equal(await coldAuto.getAttribute('aria-pressed'),null);
    await page.evaluate(()=>fixture.setOpen(false));
    await page.evaluate(()=>{delete fixture.entries['a.exe'];fixture.autoMemory=false;fixture.setOpen(true)});
    await waitMode(false);
    assert(await entry.isEnabled()&&await coldAuto.isEnabled());
    assert.equal(await coldAuto.getAttribute('aria-pressed'),'false');
    assert.deepEqual(await page.evaluate(()=>[fixture.creates,fixture.removes,fixture.restores]),[[],[],0]);
    cases.push('failed reopen blocks stale actions until a confirmed reopen without mutations');
    await page.goto('http://127.0.0.1:'+server.address().port+'/?game');
    await page.reload();
    await page.evaluate(()=>fixture.game('a.exe'));
    await waitMode(false);
    await page.evaluate(()=>fixture.failAfterWrite=true);
    await globalMode.click();
    assert.deepEqual(await page.evaluate(()=>fixture.creates),[]);
    await entry.click();
    await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-entry]').disabled);
    assert.equal(await page.evaluate(()=>fixture.restores),1,'failed add readback skipped performance restore');
    assert.equal(await entry.getAttribute('aria-pressed'),'true');
    await entry.click();
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.deepEqual(await page.evaluate(()=>fixture.creates),['a.exe']);
    cases.push('selecting the active mode never writes or opens deletion');
    await globalMode.click();await page.getByText('确认解除').click();
    await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-entry]').disabled);
    assert.equal(await page.evaluate(()=>fixture.restores),2,'failed removal readback skipped performance restore');
    assert.equal(await entry.getAttribute('aria-pressed'),'false');
    assert.deepEqual(await page.evaluate(()=>[fixture.creates,fixture.removes]),[['a.exe'],['a.exe']]);
    cases.push('one failed display read never repeats a profile mutation or skips schedule reconciliation');
    for(const remove of [false,true]){
      await page.reload();
      await page.evaluate(remove=>{
        if(remove)fixture.entries['a.exe']={enabled:true};
        fixture.game('a.exe');fixture.failedReads=0;fixture.persistentAfterWrite=true;
      },remove);
      await waitMode(remove);
      await (remove?globalMode:entry).click();
      if(remove)await page.getByText('确认解除').click();
      await page.waitForFunction(()=>fixture.status.some(s=>s.error?.includes('界面状态未确认')));
      const result=await page.evaluate(()=>({reads:fixture.failedReads,restores:fixture.restores,creates:fixture.creates,removes:fixture.removes,status:fixture.status}));
      assert.equal(result.reads,2);assert.equal(result.restores,1);
      assert.deepEqual(result.creates,remove?[]:['a.exe']);
      assert.deepEqual(result.removes,remove?['a.exe']:[]);
      assert.match(result.status.at(-1).error,/界面状态未确认/);
      assert(!(await sounds()).includes('DefaultOk'));
      assert(await entry.isDisabled()&&await coldAuto.isDisabled(),'a failed readback must not re-enable stale actions');
      await entry.evaluate(el=>fixture.press(el));
      await coldAuto.evaluate(el=>fixture.press(el));
      assert.deepEqual(await page.evaluate(()=>[fixture.creates,fixture.removes,typeof fixture.finishGameSave]),[result.creates,result.removes,'undefined']);
      await page.evaluate(()=>fixture.setOpen(false));
      await page.evaluate(()=>{fixture.persistentFault=false;fixture.setOpen(true)});
      await waitMode(!remove);
      assert(await entry.isEnabled()&&await coldAuto.isEnabled());
      assert.equal(await page.evaluate(()=>fixture.restores),1);
      cases.push((remove?'remove':'add')+' keeps reconciliation and suppresses success after two failed display reads');
    }
    await page.reload();
    await page.evaluate(()=>{fixture.holdProfileRead=true;fixture.game('a.exe')});
    await held('releaseProfileRead');
    await page.evaluate(()=>{fixture.entries['a.exe']={enabled:true};fixture.publishProfiles()});
    await waitMode(true);
    await settle('releaseProfileRead',true);
    assert.equal(await entry.getAttribute('aria-pressed'),'true','late menu read replaced a newer profile');
    cases.push('a late menu read cannot erase a published profile');
    await page.reload();
    await page.evaluate(()=>fixture.game('a.exe'));
    await waitMode(false);
    await page.evaluate(()=>fixture.holdProfileRead=true);
    await entry.click();await held('releaseProfileRead');
    await page.evaluate(()=>{delete fixture.entries['a.exe'];fixture.publishProfiles()});
    await settle('releaseProfileRead',true);
    await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-entry]').disabled);
    assert.equal(await entry.getAttribute('aria-pressed'),'false','late add readback resurrected a deleted profile');
    assert.deepEqual(await page.evaluate(()=>fixture.status),[]);
    cases.push('a late add readback cannot resurrect a deleted profile');
    await page.evaluate(()=>{fixture.entries['a.exe']={enabled:true};fixture.publishProfiles()});
    await globalMode.click();
    await page.evaluate(()=>{fixture.holdAfterRemove=true});
    await page.getByText('确认解除').click();await held('releaseProfileRead');
    await page.evaluate(()=>{fixture.entries['a.exe']={enabled:true};fixture.publishProfiles()});
    await settle('releaseProfileRead',true);
    await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-entry]').disabled);
    assert.equal(await entry.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await page.evaluate(()=>fixture.status),[]);
    cases.push('a late deletion receipt cannot hide a replacement profile');
    await page.reload();
    await page.evaluate(()=>fixture.game('a.exe'));
    await waitMode(false);
    await entry.focus();await page.keyboard.down('Space');
    await page.evaluate(()=>fixture.game('b.exe'));
    await waitMode(false,true);
    await page.keyboard.down('Space');await page.keyboard.up('Space');
    assert.deepEqual(await page.evaluate(()=>fixture.creates),[],'held Space cannot create a different game profile');
    await entry.press('Space');
    await waitMode(true);
    assert.deepEqual(await page.evaluate(()=>fixture.creates),['b.exe']);
    cases.push('held Space is scoped to its first game; a fresh Space restores the excluded game');
    await page.reload();await page.evaluate(()=>fixture.game('a.exe'));
    await entry.focus();await page.keyboard.down('Enter');
    await waitMode(true);
    await page.keyboard.down('Enter');await page.keyboard.up('Enter');
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.deepEqual(await page.evaluate(()=>fixture.creates),['a.exe']);
    cases.push('held Enter cannot turn a successful add into a delete prompt');
    await page.evaluate(()=>fixture.game('b.exe'));
    await entry.focus();await page.keyboard.down('Space');
    await page.evaluate(()=>{fixture.entries['b.exe']={enabled:true};fixture.publishProfiles()});
    await waitMode(true);
    await page.keyboard.up('Space');
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.deepEqual(await page.evaluate(()=>fixture.removes),[]);
    cases.push('background profile creation cancels a held restore action');
    await page.reload();
    await page.evaluate(()=>fixture.game('a.exe'));
    await waitMode(false);
    await entry.hover();await page.mouse.down();
    await page.evaluate(()=>fixture.game('b.exe'));
    await waitMode(false,true);
    await page.mouse.up();
    assert.deepEqual(await page.evaluate(()=>fixture.creates),[],'pointer down on A cannot create B');
    await entry.evaluate(el=>fixture.press(el));
    await waitMode(true);
    assert.deepEqual(await page.evaluate(()=>fixture.creates),['b.exe']);
    await page.evaluate(()=>fixture.game('a.exe'));
    await entry.click();
    await waitMode(true);
    assert.deepEqual(await page.evaluate(()=>fixture.creates),['b.exe','a.exe']);
    cases.push('game switch cancels held action; excluded and normal entries both add');
    const dialog=page.getByRole('dialog');
    await globalMode.hover();await page.mouse.down();
    await page.evaluate(()=>{fixture.entries['a.exe']={enabled:true,displayName:'replacement'};fixture.publishProfiles()});
    await page.mouse.up();
    assert.equal(await dialog.count(),0,'replacing the same game profile must retire the held delete action');
    assert.deepEqual(await page.evaluate(()=>fixture.removes),[]);
    cases.push('held delete does not target a replacement profile with the same game key');
    await globalMode.focus();await page.keyboard.down('Space');
    await page.evaluate(()=>{fixture.rtss['a.exe']={fps:72};fixture.publishProfiles()});
    await page.keyboard.up('Space');
    assert.equal(await dialog.count(),0,'a new FPS setting also retires a held delete');
    await globalMode.hover();await page.mouse.down();
    await page.evaluate(()=>{fixture.rtss['b.exe']={fps:60};fixture.publishProfiles()});
    await page.mouse.up();await dialog.waitFor();
    cases.push('FPS revision guard applies only to the pressed game');
    await dialog.getByText(/取消/).click();await dialog.waitFor({state:'detached'});
    assert(await globalMode.evaluate(el=>document.activeElement===el),'cancel must return to the global mode button');
    await page.keyboard.down('Space');
    await page.evaluate(()=>{fixture.autoMemory=true;fixture.publishProfiles()});
    await page.keyboard.up('Space');
    assert.equal(await dialog.count(),0,'a changed exclusion policy retires the held switch to global');
    await page.evaluate(()=>{fixture.autoMemory=false;fixture.publishProfiles()});
    cases.push('cancel returns to global and a changed exclusion policy cancels held Space');
    await globalMode.evaluate(el=>fixture.press(el));await dialog.waitFor();
    await page.evaluate(()=>fixture.game('b.exe'));await dialog.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>fixture.removes),[]);
    await globalMode.click();await dialog.waitFor();
    await dialog.getByText('确认解除').click();await dialog.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>fixture.removes),['b.exe']);
    assert.deepEqual(await page.evaluate(()=>Object.keys(fixture.entries)),['a.exe']);
    assert(await globalMode.evaluate(el=>document.activeElement===el),'confirmed removal must keep global mode focused');
    cases.push('delete requires confirmation; cancel and switching games keep the original entry');
    await page.evaluate(()=>fixture.game('a.exe'));
    await globalMode.click();await dialog.waitFor();
    await page.evaluate(()=>{fixture.autoMemory=true;fixture.publishProfiles()});
    assert.doesNotMatch(await dialog.innerText(),/拒绝名单/);
    await dialog.getByText('确认解除').click();
    await dialog.getByRole('alert').waitFor();
    assert.deepEqual(await page.evaluate(()=>fixture.removes),['b.exe']);
    await dialog.getByText(/取消/).click();await dialog.waitFor({state:'detached'});
    await globalMode.click();await dialog.waitFor();
    assert.match(await dialog.innerText(),/拒绝名单/);
    await dialog.getByText('确认解除').click();await dialog.waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>fixture.removes),['b.exe','a.exe']);
    cases.push('changed exclusion outcome requires a fresh confirmation');
    await page.reload();
    const auto=page.locator('[data-gp-custom-auto-memory]');
    await auto.click();await held('finishGameSave');
    await page.evaluate(()=>fixture.fallbackReads=2);
    await settle('finishGameSave',true);
    await page.waitForFunction(()=>fixture.status.some(s=>s.error?.includes('界面状态未确认')));
    assert(await auto.isDisabled());
    assert.equal(await auto.getAttribute('aria-pressed'),null);
    await page.evaluate(()=>fixture.publishProfiles());
    await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-auto-memory]').disabled);
    assert.equal(await auto.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await sounds(),[]);
    cases.push('a fresh publication unlocks an unconfirmed auto-memory change without another write');
    await page.reload();
    await page.evaluate(()=>{fixture.entries['a.exe']={enabled:true};fixture.game('a.exe')});
    await waitMode(true);
    await auto.click();await held('finishGameSave');
    await page.evaluate(()=>fixture.fallbackReads=1);
    await settle('finishGameSave',true);
    await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-auto-memory]').disabled);
    assert.equal(await auto.getAttribute('aria-pressed'),'true','a fallback read must not reverse the saved auto setting');
    assert.equal(await entry.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await sounds(),['ToggleOn']);
    cases.push('auto-memory retries an unconfirmed read without clearing the profile');
    await page.evaluate(()=>{fixture.fallbackReads=1;fixture.game('b.exe')});
    await page.waitForFunction(()=>fixture.fallbackReads===0);
    assert.match(await globalMode.innerText(),/已排除/,'an unconfirmed reload cannot erase the exclusion list');
    assert.equal(await auto.getAttribute('aria-pressed'),'true');
    cases.push('menu reload never imports empty fallback state');
    await page.reload();
    await auto.click();await held('finishGameSave');
    await page.evaluate(()=>fixture.holdProfileRead=true);
    await settle('finishGameSave',true);await held('releaseProfileRead');
    await page.evaluate(()=>{fixture.autoMemory=false;fixture.publishProfiles()});
    await settle('releaseProfileRead',true);
    await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-auto-memory]').disabled);
    assert.equal(await auto.getAttribute('aria-pressed'),'false');
    assert.deepEqual(await page.evaluate(()=>fixture.status),[]);
    assert.deepEqual(await sounds(),[]);
    cases.push('a late auto-memory readback does not reverse a newer choice or cue success');
    await auto.hover();await page.mouse.down();
    await page.evaluate(()=>{fixture.autoMemory=true;fixture.publishProfiles()});
    await page.mouse.up();
    assert.equal(await page.evaluate(()=>typeof fixture.finishGameSave),'undefined','old pointer release must not turn auto off');
    assert.equal(await auto.getAttribute('aria-pressed'),'true');
    await auto.focus();await page.keyboard.down('Space');
    await page.evaluate(()=>{fixture.autoMemory=false;fixture.publishProfiles()});
    await page.keyboard.up('Space');
    assert.equal(await page.evaluate(()=>typeof fixture.finishGameSave),'undefined','old Space release must not turn auto on');
    assert.equal(await auto.getAttribute('aria-pressed'),'false');
    assert.deepEqual(await sounds(),[]);
    cases.push('pointer and Space releases preserve a newer auto-memory choice');
    await auto.click(); await held('finishGameSave'); assert.deepEqual(await sounds(),[]);
    await settle('finishGameSave',false); await page.waitForFunction(()=>!document.querySelector('[data-gp-custom-auto-memory]').disabled);
    assert.equal(await auto.getAttribute('aria-pressed'),'false'); assert.deepEqual(await sounds(),[]); cases.push('rejected auto-memory stays silent');
    await auto.focus();
    await auto.evaluate(el=>window.fixture.press(el)); await held('finishGameSave'); assert.deepEqual(await sounds(),[]);
    await settle('finishGameSave',true); await page.waitForFunction(()=>document.querySelector('[data-gp-custom-auto-memory]').getAttribute('aria-pressed')==='true');
    assert.deepEqual(await sounds(),['ToggleOn']); cases.push('gamepad auto-memory cues once after readback');
    assert(await auto.evaluate(el=>document.activeElement===el),'auto-memory loses focus after gamepad confirmation');
    cases.push('gamepad auto-memory returns focus to the initiating button');
    await auto.click(); await held('finishGameSave');
    await page.evaluate(()=>{
      const next=document.createElement('button');
      next.id='other-control';document.body.append(next);next.focus();
    });
    await settle('finishGameSave',true);
    await page.waitForFunction(()=>document.querySelector('[data-gp-custom-auto-memory]').getAttribute('aria-pressed')==='false');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'other-control');
    cases.push('a later focus choice wins over auto-memory completion');
    assert.deepEqual(await sounds(),['ToggleOn','ToggleOff']); cases.push('pointer auto-memory OFF cues once after readback');
    await auto.click(); await held('finishGameSave'); await page.evaluate(()=>window.fixture.unmount()); await settle('finishGameSave',true);
    await page.waitForFunction(()=>window.fixture.autoMemory===true && !document.querySelector('[data-gp-custom-auto-memory]'));
    assert.deepEqual(await sounds(),['ToggleOn','ToggleOff']); cases.push('closed game panel drops late cue');
  } else {
  await reset();await sw('弹出提示').click();await held('finishSave');assert.deepEqual(await sounds(),[]);
  await settle('finishSave',false);await flush();assert.deepEqual(await sounds(),[]);cases.push('failed popup save stays silent');
  await reset();await sw('弹出提示').evaluate(el=>window.fixture.press(el));await held('finishSave');assert.deepEqual(await sounds(),[]);
  await settle('finishSave',true);await flush();assert.deepEqual(await sounds(),['ToggleOff']);cases.push('gamepad popup acknowledges settings once');
  await reset();await sw('显示监控').click();await held('finishSave');await settle('finishSave',true);
  await held('finishApply');assert.deepEqual(await sounds(),[]);await settle('finishApply',true);await flush();
  assert.deepEqual(await sounds(),['ToggleOff']);cases.push('display switch waits for output acknowledgement');
  await reset();await sw('显示监控').click();await held('finishSave');await settle('finishSave',true);
  await held('finishApply');await settle('finishApply',false);await flush();assert.deepEqual(await sounds(),[]);cases.push('display output failure stays silent');
  await reset();await sw('弹出提示').click();await held('finishSave');await sw('弹出提示').click();
  await settle('finishSave',true);await held('finishSave');assert.deepEqual(await sounds(),[]);
  await settle('finishSave',true);await flush();assert.deepEqual(await sounds(),['ToggleOn']);cases.push('only latest queued change of the same switch acknowledges');
  await reset();await sw('弹出提示').click();await held('finishSave');await page.evaluate(()=>{window.fixture.heldFlush=window.fixture.flush();window.fixture.unmount()});
  await settle('finishSave',true);await page.evaluate(()=>window.fixture.heldFlush);assert.deepEqual(await sounds(),[]);cases.push('unmounted monitor does not acknowledge old save');
  await page.goto('http://127.0.0.1:'+server.address().port+'/?editor'); await page.locator('[data-settings-section="fields"]').click();
  await page.evaluate(()=>{window.fixture.sounds.length=0});
  const hide=page.getByRole('button',{name:'无数据自动隐藏',exact:true});
  const enabled=(await hide.getAttribute('aria-pressed'))==='true';
  await hide.evaluate(el=>window.fixture.press(el)); await held('finishSave'); assert.deepEqual(await sounds(),[]);
  await settle('finishSave',true); await flush();
  assert.deepEqual(await sounds(),[enabled?'ToggleOff':'ToggleOn']); cases.push('gamepad hide-unavailable cues once after save');
  await hide.click(); await held('finishSave'); await settle('finishSave',false); await flush();
  assert.deepEqual(await sounds(),[enabled?'ToggleOff':'ToggleOn']); cases.push('rejected hide-unavailable save stays silent');
  }
  assert.deepEqual(errors,[]);console.log(JSON.stringify({cases,errors}));
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
