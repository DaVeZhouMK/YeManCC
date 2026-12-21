// Real settings controls in the memory-only navigation preview.
import assert from 'node:assert/strict';
import {buildProductPreview} from './ymcc_sim/global/ui-navigation/templates/build.mjs';
import {withHwinfoFixtureOutput,withFreshFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
import {displayOwnerDirectory} from './boot_modes_fixture/harness.mjs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { radialGestureCases } from './ymcc_sim/global/ui-navigation/templates/radialGestureCases.mjs';
import { fanBootFeedback, fanCurveFeedback, sleepControlFeedback } from './key_feedback_fan_sleep_cases.mjs';
import { topMusicNoticeFeedback } from './key_feedback_top_music_notice_cases.mjs';
import { controllerPersonaFeedback } from './key_feedback_controller_persona_cases.mjs';
import { controllerOwnershipFeedback } from './key_feedback_controller_ownership_cases.mjs';
import { shortcutEditorLayerFeedback } from './key_feedback_shortcut_editor_layer_cases.mjs';
import { radialReturnFeedback } from './key_feedback_radial_return_cases.mjs';
import { steamMappingReturnFeedback } from './key_feedback_steam_mapping_return_cases.mjs';

const root=path.resolve(import.meta.dirname,'..');
const [requested,...extra]=process.argv.slice(2);
const usage='Usage: node tools/key_feedback_section_navigation_browser_selftest.mjs [absolute-fresh-directory]';
assert(!extra.length,usage);
if(requested==='--help')console.log(usage);
else if(requested===undefined)await scratch();
else{
 assert(path.isAbsolute(requested),usage);
 await withFreshFixtureOutput(requested,out=>scratch(out),{boundedOutput:true});
}
async function scratch(output){
 return withHwinfoFixtureOutput(null,'browser',async (dir,env)=>{
  const keys=['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR','YMCC_UI_INCLUDE_NOTICE_ROUTER'];
  const prior=keys.map(key=>process.env[key]);
  try{
   for(const key of keys.slice(0,4))process.env[key]=dir;
   await run(output||dir,env);
  }finally{
   keys.forEach((key,i)=>{if(prior[i]===undefined)delete process.env[key];else process.env[key]=prior[i];});
  }
 },{logCleanup:()=>{}});
}
async function run(out,env){
const routeFilter=process.env.YMCC_SECTION_FEEDBACK_ROUTE;
const modeFilter=process.env.YMCC_SECTION_FEEDBACK_MODE;
process.env.YMCC_UI_INCLUDE_NOTICE_ROUTER=(!routeFilter||routeFilter==='/sleep'||routeFilter==='/schedule')&&(!modeFilter||modeFilter==='undervolt-actions')?'1':'0';
const workspace=path.resolve(root,'../../..');
const runtime=displayOwnerDirectory(process.env.YMCC_UI_BROWSER_MODULE_DIR||path.join(workspace,'Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps'));
const load=createRequire(path.join(runtime,'_section-feedback.cjs'));
const driver=fs.realpathSync.native(load.resolve('playwright'));
displayOwnerDirectory(path.dirname(driver));
const {chromium}=load(driver);
const defaults=['monitor-historical-browser-20261213-intake/browsers','WakePasswordPw-20261207']
 .map(folder=>path.join(workspace,'Temp',folder,'chromium_headless_shell-1194/chrome-win/headless_shell.exe'));
const executablePath=process.env.YMCC_UI_BROWSER_EXE||defaults.find(file=>fs.existsSync(file));
assert(executablePath&&path.isAbsolute(executablePath),'Missing local headless browser');
displayOwnerDirectory(path.dirname(executablePath));
assert(fs.lstatSync(executablePath).isFile()&&!path.relative(executablePath,fs.realpathSync.native(executablePath)));
const {assets,receipt}=await buildProductPreview({sourceRoot:root,memoryOnly:true,includeLibraryEntry:modeFilter==='library-handoff'});
assert.equal(receipt.pass,true,'Production preview build');
fs.writeFileSync(path.join(out,'build-result.json'),JSON.stringify(receipt),{flag:'wx'});
const types={'/product.html':'text/html','/product.js':'text/javascript','/product.css':'text/css'};
const server=createServer((request,response)=>{
  const name=new URL(request.url,'http://127.0.0.1').pathname;
  if(!Object.hasOwn(types,name)){response.writeHead(404).end();return;}
  response.setHeader('Content-Type',types[name]+'; charset=utf-8');
  response.end(assets[name]);
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const cases=[],failures=[];
async function lightingTuningFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.lightingTuning={writes:[],applies:[]};});
  await page.locator('[data-controller-section="feedback"]').tap();
  const enable=page.getByRole('switch',{name:'启用控制',exact:true});
  const light=page.getByRole('switch',{name:'灯光亮度',exact:true});
  const effect=page.getByRole('button',{name:'灯光效果',exact:true});
  const brightness=page.getByRole('slider',{name:'亮度',exact:true});
  const speed=page.getByRole('slider',{name:'速度',exact:true});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;window.__fixture.lightingTuning.writes=[];window.__fixture.lightingTuning.applies=[];});
  const state=()=>page.evaluate(()=>{const f=window.__fixture.lightingTuning;return {writes:f.writes,applies:f.applies};});
  const hold=()=>page.evaluate(()=>{window.__fixture.lightingTuning.hold=true;});
  const held=()=>page.waitForFunction(()=>window.__fixture.lightingTuning.release);
  const reply=value=>page.evaluate(value=>window.__fixture.lightingTuning.release(value),value);
  const waitApplied=()=>page.waitForFunction(()=>window.__fixture.lightingTuning.applies.length===1);
  await enable.focus();await clear();await hold();
  assert.deepEqual(await input('confirm'),[]);await held();assert.deepEqual(await sounds(),[]);
  await reply('accepted');await waitApplied();assert.deepEqual(await sounds(),expected('ToggleOn'));
  await clear();await light.tap();await waitApplied();assert.deepEqual(await sounds(),expected('ToggleOff'));
  assert.ok(await brightness.isDisabled(),'The switch disables rather than navigates into brightness');
  await clear();await light.tap();await waitApplied();assert.deepEqual(await sounds(),expected('ToggleOn'));
  await clear();await hold();await light.tap();await held();await reply('reject');
  await page.locator('.feedback-save-receipt').waitFor();
  assert.equal(await light.getAttribute('aria-checked'),'true');
  assert.deepEqual(await sounds(),[],'A refused lighting switch does not play ToggleOff');
  assert.deepEqual(await state(),{writes:[{off:true}],applies:[]});
  await clear();
  assert.ok(await speed.isDisabled(),'Solid has no adjustable speed');
  await effect.tap();await page.getByRole('option',{name:/呼吸/}).tap();
  await page.waitForFunction(()=>!document.querySelector('input[aria-label="速度"]').disabled);
  await waitApplied();
  await brightness.focus();await clear();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await speed.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await brightness.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('nav-right'),expected('SliderUp'));
  assert.deepEqual(await input('nav-right'),expected('SliderUp'));
  assert.equal(await brightness.inputValue(),'67');
  assert.deepEqual(await input('back'),[]);
  assert.deepEqual({value:await brightness.inputValue(),...await state()},{value:'65',writes:[],applies:[]},'B must undo draft and never save LED steps');

  const step=async slider=>{await slider.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));assert.deepEqual(await input('nav-right'),expected('SliderUp'));};
  await step(speed);assert.deepEqual(await input('confirm'),expected('DefaultOk'));await waitApplied();
  assert.deepEqual((await state()).writes,[{speed:56}]);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'The save never adds another cue');

  await clear();await step(brightness);
  await page.evaluate(()=>window.__fixture.lightingTuning.editDisk({brightness:43,speed:71}));
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await page.waitForFunction(()=>document.querySelector('input[aria-label="亮度"]').value==='43');
  assert.equal(await speed.inputValue(),'71');
  assert.deepEqual(await state(),{writes:[],applies:[]},'A same-field conflict keeps the newer value and sends no LED request');

  await clear();await step(speed);await hold();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await held();await reply('mismatch');
  await page.locator('.feedback-save-receipt').waitFor();
  assert.equal(await speed.inputValue(),'71');
  assert.deepEqual(await state(),{writes:[{speed:72}],applies:[]});
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Unconfirmed receipt cannot add accepted feedback');

  await clear();await step(speed);await hold();assert.deepEqual(await input('confirm'),expected('DefaultOk'));await held();
  await page.evaluate(()=>window.__fixture.lightingTuning.editDisk({speed:78}));
  await reply('accepted');await page.waitForFunction(()=>!document.querySelector('input[aria-label="速度"]').disabled);
  assert.deepEqual({speed:await speed.inputValue(),...await state()},{speed:'78',writes:[{speed:72}],applies:[]},'A late same-field edit must win without retry or LED output');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'The conflict must not add a cue');

  await clear();await step(brightness);await hold();await input('confirm');await held();
  await page.evaluate(()=>window.__fixture.lightingTuning.editDisk({color:'#f4d89d',speed:75}));
  await reply('accepted');await waitApplied();
  assert.deepEqual((await state()).writes,[{brightness:44}]);
  assert.equal((await state()).applies[0].color,'#f4d89d');
  assert.equal((await state()).applies[0].speed,75,'Apply the confirmed document, not stale siblings');

  await clear();await speed.scrollIntoViewIfNeeded();
  const track=await speed.boundingBox();assert.ok(track);
  await page.touchscreen.tap(track.x+track.width*.25,track.y+track.height/2);
  await waitApplied();
  assert.equal((await state()).writes.length,1);
  assert.deepEqual(await sounds(),expected('SliderDown'));

  await clear();await step(brightness);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.hidden')));
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.shown')));
  assert.equal(await brightness.inputValue(),'44');
  await brightness.evaluate(el=>{el.value='95';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
  assert.equal(await brightness.inputValue(),'44');
  assert.deepEqual(await state(),{writes:[],applies:[]});

  await step(brightness);await hold();assert.deepEqual(await input('confirm'),expected('DefaultOk'));await held();
  await page.evaluate(()=>{
    window.dispatchEvent(new CustomEvent('ipc:window.hidden'));
    window.dispatchEvent(new CustomEvent('ipc:window.shown'));
  });
  await reply('accepted');
  await page.waitForFunction(()=>!document.querySelector('input[aria-label="亮度"]').disabled);
  assert.deepEqual(await state(),{writes:[{brightness:45}],applies:[]},'A committed value survives hiding without replaying hardware');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'A late save never emits a second cue');
  await clear();
  await step(brightness);await clear();
  const power=await page.evaluate(()=>{
    const f=window.__uiPowerFixture;
    const state={...f.state,generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11};
    f.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);return [4,3,11];
  });
  await page.waitForFunction(stamp=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify(stamp),power);
  assert.equal(await brightness.inputValue(),'45');
  assert.deepEqual(await state(),{writes:[],applies:[]});
}
async function manualVibrationFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.manualVibrationFeedback={calls:[]};});
  const tab=page.locator('[data-controller-section="feedback"]');
  const other=page.locator('[data-controller-section="calibration"]');
  const test=page.locator('.vibrate-button');
  const strength=page.locator('.rumble-row input[type=range]');
  const status=page.locator('.vibration-test-receipt');
  const active=el=>el.evaluate(node=>node===document.activeElement);
  const history=()=>page.evaluate(()=>({sounds:window.__sectionFeedback.sounds.slice(),
    confirms:window.__sectionFeedback.confirms.slice(),calls:window.__fixture.manualVibrationFeedback.calls.slice()}));
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=window.__sectionFeedback.confirms.length=0;});
  const reset=()=>page.evaluate(()=>{window.__fixture.manualVibrationFeedback.calls.length=0;});
  const waitCall=()=>page.waitForFunction(()=>window.__fixture.manualVibrationFeedback.release);
  const reply=result=>page.evaluate(result=>window.__fixture.manualVibrationFeedback.release(result),result);
  const ok={ok:true};
  await other.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.ok(await active(tab));
  assert.deepEqual(await input('confirm',[3,2,10],true),expected('InnerTabs'));
  assert.equal((await history()).confirms.length,1,'An ordinary A still requests configured key vibration');
  await page.waitForFunction(()=>!document.querySelector('.vibrate-button')?.disabled);
  await strength.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.ok(await active(test),'Direction reaches the manual test from vibration strength');
  const args={strength:Number(await strength.inputValue()),feedbackSource:'manual-test'};
  assert.deepEqual((await history()).calls,[],'Direction alone never starts the manual test');
  await clear();
  const immediate=await input('confirm',[3,2,10],true);
  await waitCall();
  assert.deepEqual({immediate,...await history()},{immediate:[],sounds:[],confirms:[],calls:[args]},'A must not play early or request competing key vibration');
  assert.ok(await test.isDisabled());
  assert.deepEqual(await input('confirm',[3,2,10],true),[]);
  await test.evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true})));
  assert.deepEqual(await history(),{sounds:[],confirms:[],calls:[args]},'Busy test has only one request owner');
  await reply(ok);await waitCall();
  assert.deepEqual(await history(),{sounds:[],confirms:[],calls:[args,args]},'Wait for both requests');
  await reply(ok);
  await status.filter({hasText:'实际震感仍需手动确认'}).waitFor();
  assert.deepEqual(await history(),{sounds:expected('DefaultOk'),confirms:[],calls:[args,args]});

  const touch=async()=>{await clear();await reset();await test.tap();await waitCall();assert.deepEqual(await history(),{sounds:[],confirms:[],calls:[args]});};
  await touch();await reply(ok);await waitCall();await reply(ok);
  await status.filter({hasText:'实际震感仍需手动确认'}).waitFor();
  assert.deepEqual(await history(),{sounds:expected('DefaultOk'),confirms:[],calls:[args,args]},'Touch owns the same single cue');
  for(const [result,message] of [[{ok:false,reason:'source-pending'},'未就绪'],[{},'未被确认'],['timeout','未取得震动回执']]){
    await touch();await reply(result);await status.filter({hasText:message}).waitFor();
    assert.deepEqual(await history(),{sounds:[],confirms:[],calls:[args]});
  }
  await touch();await reply(ok);await waitCall();await reply({ok:false,reason:'source-changed'});
  await status.filter({hasText:'后段请求未完成'}).waitFor();
  assert.deepEqual(await history(),{sounds:[],confirms:[],calls:[args,args]});

  await touch();await reply(ok);await waitCall();
  await page.evaluate(()=>{window.__sectionFeedback.setSound(false);window.__sectionFeedback.setSound(true);});
  await reply(ok);await status.filter({hasText:'实际震感仍需手动确认'}).waitFor();
  assert.deepEqual(await history(),{sounds:[],confirms:[],calls:[args,args]},'Off/on retires the cue, not explicit motor testing');
  await touch();await reply(ok);await waitCall();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('ipc:window.keyFeedbackEpoch',{detail:{epoch:'2'}})));
  await reply(ok);await status.filter({hasText:'实际震感仍需手动确认'}).waitFor();
  assert.deepEqual(await history(),{sounds:[],confirms:[],calls:[args,args]},'A retired window cannot replay its cue');

  await touch();await other.tap();await test.waitFor({state:'detached'});await tab.tap();
  await page.waitForFunction(()=>!document.querySelector('.vibrate-button')?.disabled);
  await clear();await reply(ok);
  await page.waitForTimeout(160);
  assert.deepEqual(await history(),{sounds:[],confirms:[],calls:[args]},'Return to the section does not resume a departed test');

  await test.focus();
  const returned=await input('back');
  assert.ok(await active(tab));
  assert.deepEqual(returned,[{...expected('BasicNav')[0],windowEpoch:'2'}]);
  await touch();
  const nextPower=await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11};
    window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
    return [4,3,11];
  });
  await page.waitForFunction(stamp=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify(stamp),nextPower);
  await reply(ok);
  await status.filter({hasText:'电源或输入状态已变化'}).waitFor();
  assert.deepEqual(await history(),{sounds:[],confirms:[],calls:[args]},'An old accepted reply cannot dispatch another pulse after wake');
}
async function calibrationFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.calibrationFeedback={calls:[],failNextObserve:true};});
  const tab=page.locator('[data-controller-section="calibration"]');
  const panel=page.locator('.calibration-panel');
  const master=panel.getByRole('switch',{name:'开启修正',exact:true});
  const apply=panel.locator('[data-calibration-apply]');
  const status=panel.getByRole('status');
  const start=panel.getByRole('slider',{name:'起始死区'});
  const max=panel.getByRole('slider',{name:'满输出行程'});
  const stickMenu=panel.getByRole('button',{name:'选择摇杆',exact:true});
  const triggerMenu=panel.getByRole('button',{name:'选择扳机',exact:true});
  const shape=panel.getByRole('button',{name:'摇杆输出形状',exact:true});
  const inner=panel.getByRole('slider',{name:'内圈死区',exact:true});
  const listing=page.locator('[role=listbox][data-gp-dropdown-menu]:not([inert])');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=(kind='apply')=>page.evaluate(kind=>window.__fixture.calibrationFeedback.calls.filter(c=>c.cmd==='controller.axisCalibration.'+kind),kind);
  const active=el=>el.evaluate(node=>node===document.activeElement);
  const open=async button=>{
    await button.focus(); assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    await listing.waitFor();
  };
  const edit=async el=>{
    await el.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    assert.deepEqual(await input('nav-right'),expected('SliderUp'));
  };
  const pressApply=async (touch=false)=>{
    const count=(await calls()).length;
    if(touch){await clear();await apply.tap();assert.deepEqual(await sounds(),[]);}
    else {await apply.focus();assert.deepEqual(await input('confirm'),[],'Apply must wait for the Native receipt');}
    await page.waitForFunction(()=>window.__fixture.calibrationFeedback.releaseApply);
    assert.equal((await calls()).length,count+1);
    assert.equal(await apply.isEnabled(),false);
    await apply.evaluate(el=>el.click());
    assert.equal((await calls()).length,count+1,'A busy save has one owner');
    return (await calls()).at(-1).args;
  };
  const release=behavior=>page.evaluate(behavior=>window.__fixture.calibrationFeedback.releaseApply(behavior),behavior);
  await tab.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  const ready=()=>page.waitForFunction(()=>document.querySelector('.calibration-master button:enabled'));
  await status.filter({hasText:'校对状态暂不可用'}).waitFor();
  const failed=(await calls('observe'))[0].args.watchId;
  assert.deepEqual((await calls('observe')).map(c=>c.args),[{active:true,watchId:failed},{active:false,watchId:failed}]);
  await page.evaluate(()=>window.__emitNativeEvent('window.focus',{}));
  await ready();
  const registrations=(await calls('observe')).filter(c=>c.args.active);
  assert.equal(registrations.length,2);
  assert.notEqual(registrations[1].args.watchId,failed);
  assert.equal((await calls()).length,0,'Ready only restores observation, it does not apply settings');
  await master.focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(stickMenu),true);
  await open(stickMenu);
  assert.deepEqual(await input('confirm'),[],'Selecting the current side only closes the menu');
  await open(stickMenu);
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.match(await stickMenu.textContent(),/右摇杆/);
  await open(triggerMenu);
  assert.deepEqual(await input('back'),expected('DefaultOk'));
  await open(triggerMenu);await clear();await listing.getByRole('option',{name:'右扳机 RT'}).tap();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await start.inputValue(),'0');
  await open(triggerMenu);await clear();await listing.getByRole('option',{name:'右扳机 RT'}).tap();
  assert.deepEqual(await sounds(),[]);
  await open(triggerMenu);await input('nav-up');assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await open(shape);await clear();await listing.getByRole('option',{name:/方形输出/}).tap();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await open(shape);await clear();await listing.getByRole('option',{name:/方形输出/}).tap();
  assert.deepEqual(await sounds(),[]);
  await edit(inner);assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await edit(start);
  assert.deepEqual([await start.inputValue(),await max.inputValue()],['31','32']);
  assert.deepEqual(await input('back'),[]);
  assert.deepEqual([await start.inputValue(),await max.inputValue()],['30','31']);
  assert.equal((await calls()).length,0);
  assert.equal(await inner.inputValue(),'1','B restores only the in-flight edit');
  await edit(start);await input('confirm');
  for(const behavior of ['reject','wrong-id','mismatch']){
    const args=await pressApply();
    assert.equal(args.expectedInputRevision,10);
    await clear();await release(behavior);await ready();
    assert.deepEqual(await sounds(),[]);
    assert.equal(await apply.isEnabled(),true,'Failed save retains this draft');
    assert.deepEqual([await start.inputValue(),await max.inputValue()],['31','32']);
  }
  const args=await pressApply(true);
  assert.equal(args.config.sticks.left.innerDeadzonePct,0);
  assert.equal(args.config.sticks.right.innerDeadzonePct,1);
  assert.equal(args.config.sticks.right.outputShape,'circle-to-square');
  assert.deepEqual(args.config.triggers,{lt:{startDeadzonePct:31,fullScalePct:32},rt:{startDeadzonePct:0,fullScalePct:100}});
  await release('saved');
  await status.filter({hasText:'参数已保存'}).waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await apply.isEnabled(),false);

  const sample=panel.locator('[data-calibrate]');
  const releaseCenter=behavior=>page.evaluate(behavior=>window.__fixture.calibrationFeedback.releaseCenter(behavior),behavior);
  const beginSample=async()=>{
    await sample.focus();assert.deepEqual(await input('confirm'),[]);
    await page.waitForFunction(()=>window.__fixture.calibrationFeedback.releaseCenter);
  };
  await beginSample();
  const savedCount=(await calls()).length;
  const center=(await calls('center.start')).at(-1).args;
  assert.equal(center.side,'right');assert.equal(center.expectedInputRevision,11);
  await releaseCenter('reject');await status.filter({hasText:'fixture sampling rejected'}).waitFor();
  assert.deepEqual(await sounds(),[]);
  await beginSample();await releaseCenter('early');
  await status.filter({hasText:'轴心采样完成'}).waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Early valid sampling result does not add a second cue');
  assert.equal((await calls()).length,savedCount,'Sampling never saves calibration');
  await beginSample();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'),'Explicit cancel owns its own single cue');
  await clear();await releaseCenter('early');
  await page.waitForFunction(()=>!window.__fixture.calibrationFeedback.releaseCenter);
  assert.deepEqual(await sounds(),[],'An ACK after cancellation cannot replay the start cue');

  const publish=change=>page.evaluate(change=>{
    const f=window.__fixture.calibrationFeedback;
    const snapshot={...f.snapshot,observerId:f.watchId};
    if(change==='hash')Object.assign(snapshot,{inputRevision:snapshot.inputRevision+1,inputConfigHash:'contradicts-receipt'});
    else {snapshot.source={...snapshot.source,deviceKey:'fixture-B'};f.snapshot=structuredClone(snapshot);}
    window.__emitNativeEvent('controller.axisCalibration.changed',snapshot);
  },change);
  await edit(start);await input('confirm');await pressApply();
  await publish('hash');await release('saved');await ready();
  await status.filter({hasText:'应用回执已过期'}).waitFor();
  assert.deepEqual(await sounds(),[],'Same revision with a different observed hash does not confirm');
  await pressApply();await publish('source');await release('reject');await ready();
  assert.deepEqual(await sounds(),[],'Physical replacement retires the old receipt');
  assert.equal(await apply.isEnabled(),false);

  await edit(start);await input('confirm');await pressApply();
  await page.evaluate(()=>{
    const cover=document.createElement('div');cover.id='calibration-cover';cover.dataset.gpModal='true';
    cover.style.cssText='position:fixed;inset:0;z-index:1200';document.body.append(cover);
  });
  await release('saved');await status.filter({hasText:'参数已保存'}).waitFor();
  assert.deepEqual(await sounds(),[],'A covered page may receive a saved value but cannot play confirmation');
  await page.evaluate(()=>document.getElementById('calibration-cover').remove());
  const reset=panel.getByRole('button',{name:'恢复默认',exact:true});
  await clear();await reset.tap();assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal((await calls()).length,savedCount+3,'Reset edits only the draft');
  assert.equal(await master.getAttribute('aria-checked'),'false');
  await master.focus();assert.deepEqual(await input('confirm'),expected('ToggleOn'));
  await pressApply();
  await page.locator('[data-controller-section="controller"]').tap();
  await panel.waitFor({state:'detached'});
  await clear();await release('saved');
  await page.waitForFunction(()=>!window.__fixture.calibrationFeedback.releaseApply);
  assert.deepEqual(await sounds(),[],'Leaving calibration retires the sound even when the transaction finishes');

  await clear();await tab.tap();await ready();
  assert.deepEqual(await sounds(),expected('InnerTabs'));
  await edit(start);
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,observedNotificationSequence:12,publicationRevision:12};
    window.__uiPowerFixture.state=state;
    window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  await page.waitForFunction(()=>window.__sectionFeedback.scope()?.[0]===4);
  assert.equal(await start.inputValue(),'0','A coalesced Ready retires an unconfirmed edit');
  await start.evaluate(el=>{el.value='90';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
  assert.equal(await start.inputValue(),'0');
  assert.equal(await apply.isEnabled(),false);
  const next=[4,3,12];
  await start.focus();await input('confirm',next);await input('nav-right',next);await input('confirm',next);
  await pressApply(true);
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:5,suspendSerial:4,observedNotificationSequence:14,publicationRevision:14};
    window.__uiPowerFixture.state=state;
    window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  await page.waitForFunction(()=>window.__sectionFeedback.scope()?.[0]===5);
  await release('saved');await status.filter({hasText:'参数已保存'}).waitFor();
  assert.deepEqual(await sounds(),[],'A save receipt cannot borrow the next power generation');
  await page.evaluate(()=>window.__sectionFeedback.setSound(false));
  const muted=[5,4,14];
  await start.focus();assert.deepEqual(await input('confirm',muted),[]);
  assert.deepEqual(await input('nav-right',muted),[]);assert.deepEqual(await input('confirm',muted),[]);
  await pressApply(true);await release('saved');await status.filter({hasText:'参数已保存'}).waitFor();
  assert.equal(await start.inputValue(),'2','Muting feedback does not block an otherwise valid save');
  assert.deepEqual(await sounds(),[]);
}
async function gameRulesBackFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.gameRulesFeedback={lists:{blacklist:['blocked'],whitelist:['allowed']},writes:[]};});
  const panel=page.locator('[data-gp-game-rules]');
  const entry=panel.locator('[data-gp-game-rules-entry]');
  const active=control=>control.evaluate(el=>el===document.activeElement);
  await input('edit-game');
  await panel.waitFor();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(entry),true);
  await input('confirm');
  await panel.locator('[data-gp-game-rules-body]').waitFor();
  for(const [kind,stamp] of [['blacklist',undefined],['whitelist',[2,2,9]]]){
    const editor=panel.locator(`[data-gp-rule-focus="editor-${kind}"]`);
    const list=panel.locator(`[data-gp-rule-editor-kind="${kind}"]`);
    const item=list.locator('[data-gp-rule-focus="rule-item"]');
    if(kind==='blacklist')assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    else assert.deepEqual(await input('nav-right'),expected('BasicNav'));
    assert.equal(await active(editor),true);
    await input('confirm');
    await item.waitFor();
    assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    assert.equal(await active(item),true);
    assert.deepEqual(await input('back',stamp),stamp?[]:expected('BasicNav'));
    await list.waitFor({state:'detached'});
    assert.equal(await active(editor),true);
    assert.equal(await panel.getAttribute('data-gp-expanded'),'true');
  }
  await input('confirm');
  assert.deepEqual(await input('back'),[],'Closing a list while still on its entry does not move focus');
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.equal(await active(entry),true);
  assert.equal(await panel.getAttribute('data-gp-expanded'),'false');
  assert.deepEqual(await page.evaluate(()=>window.__fixture.gameRulesFeedback.writes),[]);
}
async function gameRuleEditFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.gameRulesFeedback={allowEdits:true,holdRead:true,lists:{blacklist:['blocked'],whitelist:['allowed']},writes:[],picks:0};});
  const panel=page.locator('[data-gp-game-rules]');
  const entry=panel.locator('[data-gp-game-rules-entry]');
  const body=panel.locator('[data-gp-game-rules-body]');
  const pick=key=>body.locator(`[data-gp-rule-focus="${key}"]`);
  const active=el=>el.evaluate(node=>node===document.activeElement);
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const writes=()=>page.evaluate(()=>window.__fixture.gameRulesFeedback.writes);
  const pending=kind=>page.waitForFunction(kind=>!!window.__fixture.gameRulesFeedback['release'+kind],kind);
  const release=(kind,value)=>page.evaluate(([kind,value])=>window.__fixture.gameRulesFeedback['release'+kind](value),[kind,value]);
  const idle=()=>body.locator('xpath=self::*[@aria-busy="false"]').waitFor();
  const draft=pick('manual-input'), confirm=pick('manual-confirm'), file=pick('file-add');
  const speed=page.getByRole('button',{name:'游戏变速倍率',exact:true});
  const speedOptions=page.locator('[role=listbox][data-gp-dropdown-menu]:not([inert])');
  const settle=()=>page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
  const openSpeed=async()=>{
    await clear();await speed.tap();await speedOptions.waitFor();
    assert.deepEqual(await sounds(),expected('DefaultOk'));
    await clear();
  };
  const closeSpeed=async()=>{
    assert.deepEqual(await input('back'),expected('DefaultOk'));
    await speedOptions.waitFor({state:'detached'});
    assert.equal(await active(speed),true,'B returns to the speed trigger, not the rule editor');
    assert.equal(await body.isVisible(),true);
    await clear();
  };
  const row=label=>body.getByRole('button',{name:new RegExp(`移除.* ${label}\\.exe`)});
  const status=text=>body.locator('.game-rules-message').filter({hasText:text}).waitFor();
  const nav=async (direction,to)=>{
    assert.deepEqual(await input(`nav-${direction}`),expected('BasicNav'));
    assert.equal(await active(to),true,`Direction ${direction} must reach the expected control`);
  };
  await input('edit-game');await panel.waitFor();
  await input('nav-down');await nav('down',entry);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await body.waitFor();await pending('Read');
  assert.equal(await active(pick('current-blacklist')),true,'Pending load must not change the initial row');
  assert.deepEqual(await input('confirm'),[],'No A cue when the rule snapshot is still unknown');
  assert.deepEqual(await writes(),[]);
  await release('Read',false);await status('读取黑白名单失败');
  assert.deepEqual(await input('confirm'),[]);await pending('Read');
  await release('Read',true);await idle();
  assert.deepEqual(await writes(),[],'Snapshot recovery must not repeat the write');
  await page.evaluate(()=>{window.__fixture.gameRulesFeedback.holdRead=false;});

  await nav('right',pick('current-whitelist'));await nav('down',pick('editor-whitelist'));
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await nav('down',row('allowed'));
  assert.deepEqual(await input('confirm'),[],'Removal must not sound before save');
  await pending('Write');
  assert.deepEqual(await input('confirm'),[],'Repeated A during save is silent');
  assert.deepEqual(await writes(),[{edit:{kind:'whitelist',rule:'allowed',present:false,expected:{blacklist:false,whitelist:true}}}]);
  await release('Write','saved');await row('allowed').waitFor({state:'detached'});await idle();
  assert.equal(await active(draft),true,'Removing the last rule keeps focus inside the editor');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Successful removal, without a second sound from restored focus');

  await draft.fill('blocked.exe');await nav('right',confirm);
  assert.deepEqual(await input('confirm'),[]);await pending('Write');
  await page.evaluate(()=>window.__fixture.gameRulesFeedback.lists.blacklist.push('unrelated'));
  await release('Write','saved');await row('blocked').waitFor();await idle();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.deepEqual(await page.evaluate(()=>window.__fixture.gameRulesFeedback.lists),{blacklist:['unrelated'],whitelist:['blocked']});
  await draft.fill('blocked.exe');await clear();await confirm.tap();
  assert.equal((await writes()).length,2,'Duplicate rule is a local no-op');
  assert.deepEqual(await sounds(),[]);

  await draft.fill('covered-draft.exe');
  await openSpeed();
  await draft.evaluate(el=>el.focus({preventScroll:true}));
  assert.equal(await active(draft),true);
  await page.keyboard.press('Enter');await settle();
  assert.equal((await writes()).length,2,'A stale Enter cannot save a rule beneath the speed dropdown');
  assert.equal(await draft.inputValue(),'covered-draft.exe');
  assert.deepEqual(await sounds(),[]);
  await closeSpeed();

  await draft.fill('contended.exe');await draft.press('Enter');await pending('Write');
  await page.evaluate(()=>window.__fixture.gameRulesFeedback.lists.blacklist.push('contended'));
  await release('Write','saved');await status('请核对后重试');
  assert.equal(await draft.inputValue(),'contended.exe');
  assert.deepEqual(await sounds(),[],'Conflict does not confirm or automatically resubmit');
  assert.equal((await writes()).length,3);
  await draft.press('Enter');await pending('Write');await release('Write','saved');await row('contended').waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'An explicit retry honors the fresh membership for both lists');

  await nav('down',file);assert.deepEqual(await input('confirm'),[]);await pending('Pick');
  await release('Pick',null);await idle();
  assert.deepEqual(await sounds(),[]);assert.equal((await writes()).length,4);
  await clear();await file.tap();await pending('Pick');
  await release('Pick','C:\\Fixture\\Picked.exe');await pending('Write');assert.deepEqual(await sounds(),[]);
  await release('Write','saved');await row('picked').waitFor();assert.deepEqual(await sounds(),expected('DefaultOk'));

  await clear();await file.tap();await pending('Pick');
  await openSpeed();
  await release('Pick','C:/Fixture/Covered-Picker.exe');await settle();
  assert.equal((await writes()).length,5,'A picker result cannot start a write after the dropdown takes over');
  assert.deepEqual(await sounds(),[]);
  await closeSpeed();

  await draft.fill('broken.exe');await clear();await confirm.tap();await pending('Write');
  await release('Write','malformed');await status('保存名单失败');
  assert.deepEqual(await sounds(),[],'Claimed changes without matching state are not accepted');
  await confirm.tap();await idle();assert.equal((await writes()).length,6,'Reload after a bad receipt is not an implicit second write');
  await confirm.tap();await pending('Write');await release('Write','system');await status('名单未变更');
  assert.deepEqual(await sounds(),[]);

  await draft.fill('covered.exe');await confirm.tap();await pending('Write');
  await page.evaluate(()=>{const modal=document.createElement('div');modal.id='rules-test-cover';modal.dataset.gpModal='';modal.style='position:fixed;inset:0;z-index:99999';document.body.append(modal);});
  await release('Write','saved');await idle();assert.deepEqual(await sounds(),[]);
  await page.evaluate(()=>document.getElementById('rules-test-cover').remove());

  await draft.fill('covered-receipt.exe');await confirm.tap();await pending('Write');
  const admitted=(await writes()).length;
  await openSpeed();
  await release('Write','saved');await row('covered-receipt').waitFor();await idle();
  assert.equal((await writes()).length,admitted,'A covered receipt still settles the original write, without retry');
  assert.deepEqual(await sounds(),[],'The rule receipt cannot sound beneath an active dropdown');
  await closeSpeed();

  await draft.fill('stale-power.exe');await draft.focus();await nav('right',confirm);
  assert.deepEqual(await input('confirm',[2,2,9]),[]);
  await pending('Write');await release('Write','saved');await row('stale-power').waitFor();
  assert.deepEqual(await sounds(),[],'A stale input stamp cannot borrow the current sound scope');
  await page.evaluate(()=>window.__sectionFeedback.setSound(false));
  await draft.fill('muted.exe');await confirm.tap();await pending('Write');
  await release('Write','saved');await row('muted').waitFor();
  assert.deepEqual(await sounds(),[],'Disabling sound does not block a real save');
  await page.evaluate(()=>window.__sectionFeedback.setSound(true));

  await draft.fill('old-owner.exe');await confirm.tap();await pending('Write');
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.deepEqual(await input('back'),expected('BasicNav'));
  await entry.tap();await body.waitFor();await clear();
  await release('Write','saved');await idle();
  assert.deepEqual(await sounds(),[],'Old edit does not confirm in a reopened panel');
  assert.equal(await active(pick('current-blacklist')),true);

  await nav('right',pick('current-whitelist'));assert.deepEqual(await input('confirm'),[]);
  await pending('Write');await release('Write','saved');await idle();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await nav('left',pick('current-blacklist'));assert.deepEqual(await input('confirm'),[]);
  await pending('Write');await release('Write','saved');await body.waitFor({state:'detached'});
  await page.evaluate(()=>window.__setPolicyGame(null));
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Own rule receipt confirms before recognition retires the current game');
}
async function appearanceTuningFeedback(page,input,expected,power){
  const opacity=page.getByRole('slider',{name:'背景可见度',exact:true});
  const blur=page.getByRole('slider',{name:'背景模糊',exact:true});
  const tab=page.locator('[data-settings-section="appearance"]');
  const device=page.locator('[data-settings-section="device"]');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const writes=()=>page.evaluate(()=>window.__fixture.appearanceTuning.writes.slice());
  const value=async slider=>Number(await slider.inputValue());
  const active=slider=>slider.evaluate(el=>el===document.activeElement);
  const frame=()=>page.evaluate(()=>new Promise(requestAnimationFrame));
  const arm=()=>page.evaluate(()=>{window.__fixture.appearanceTuning.hold=true;});
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.appearanceTuning.release==='function');
  const release=reply=>page.evaluate(reply=>window.__fixture.appearanceTuning.release(reply),reply);
  const start=async slider=>{await slider.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));};
  const step=()=>input('nav-right');
  await page.evaluate(()=>{window.__fixture.appearanceTuning={writes:[]};});
  await opacity.focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));assert.equal(await active(blur),true);
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));assert.equal(await active(opacity),true);
  assert.deepEqual(await input('back'),expected('BasicNav'));assert.equal(await active(tab),true);

  const original=[await value(opacity),await value(blur)],cancelled=[];
  for(const slider of [opacity,blur]){
    await start(slider);assert.deepEqual(await step(),expected('SliderUp'));
    assert.deepEqual(await input('back'),[]);
    cancelled.push(await value(slider));
  }
  assert.deepEqual(cancelled,original,'B cancels both drafts, not only the edit mode');
  assert.deepEqual(await writes(),[]);

  await start(opacity);assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await frame();assert.deepEqual(await writes(),[],'Unchanged edit closes without writing');
  await start(opacity);assert.deepEqual(await step(),expected('SliderUp'));
  await device.tap();await opacity.waitFor({state:'hidden'});await tab.tap();await opacity.waitFor();
  assert.equal(await value(opacity),original[0]);
  await clear();
  const lateInput=slider=>slider.evaluate(el=>{el.value=String(Number(el.value)+3);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
  await lateInput(opacity);
  await frame();assert.deepEqual(await writes(),[]);assert.deepEqual(await sounds(),[]);

  const waitEnabled=slider=>page.waitForFunction(name=>{
    const el=[...document.querySelectorAll('.background-tuning input')].find(el=>el.getAttribute('aria-label')===name);
    return el&&!el.disabled;
  },slider===opacity?'背景可见度':'背景模糊');
  for(const [index,slider] of [opacity,blur].entries()){
    const getWritten=row=>index===0?Math.round(row.opacity*100):row.blur;
    let saved=original[index];
    for(const reply of ['match','reject','mismatch']){
      const count=(await writes()).length;
      await start(slider);assert.deepEqual(await step(),expected('SliderUp'));await arm();
      assert.deepEqual(await input('confirm'),expected('DefaultOk'));
      await held();assert.equal(await slider.isDisabled(),true,'Only a completed request may unlock the slider');
      assert.equal((await writes()).length,count+1);assert.equal(getWritten((await writes()).at(-1)),saved+1);
      await clear();await release(reply);await waitEnabled(slider);
      if(reply==='match')saved++;
      assert.equal(await value(slider),saved);assert.deepEqual(await sounds(),[],'No cue belongs to the save receipt');
    }
    const count=(await writes()).length;
    await start(slider);assert.deepEqual(await step(),expected('SliderUp'));
    await page.evaluate(({index,saved})=>window.__setAppearanceUiPreference(index===0?{backgroundOpacity:(saved+3)/100}:{backgroundBlur:saved+3}),{index,saved});
    assert.equal(await value(slider),saved+3,'A new saved value retires the prior draft');
    assert.deepEqual(await input('confirm'),expected('DefaultOk'),'A starts a fresh draft after conflict');
    assert.deepEqual(await input('back'),[]);
    assert.equal((await writes()).length,count+1,'An old draft cannot overwrite the new source');
  }

  const touch=await page.context().newCDPSession(page);
  try{
    await blur.scrollIntoViewIfNeeded();
    const rect=await blur.boundingBox(),saved=await value(blur),count=(await writes()).length;
    const gesture=async kind=>{
      await clear();
      await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:rect.x+rect.width*.35,y:rect.y+rect.height/2}]});
      await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:rect.x+rect.width*.62,y:rect.y+rect.height/2}]});
      await page.waitForFunction(saved=>Number(document.querySelector('[aria-label="背景模糊"]').value)>saved,saved);
      assert.deepEqual(await sounds(),[]);assert.equal((await writes()).length,count);
      await touch.send('Input.dispatchTouchEvent',{type:kind,touchPoints:[]});
    };
    await gesture('touchCancel');assert.equal(await value(blur),saved);assert.deepEqual(await sounds(),[]);
    await arm();await gesture('touchEnd');await held();
    assert.deepEqual(await sounds(),expected('SliderUp'));
    assert.equal((await writes()).length,count+1);
    await release('match');await waitEnabled(blur);
    assert.deepEqual(await sounds(),expected('SliderUp'));
  }finally{await touch.detach();}

  await opacity.scrollIntoViewIfNeeded();
  const opacityRect=await opacity.boundingBox(),beforeTap=(await writes()).length;
  await arm();await clear();
  await opacity.tap({position:{x:Math.round(opacityRect.width*.4),y:Math.floor(opacityRect.height/2)}});
  await held();assert.deepEqual(await sounds(),expected('SliderDown'));
  assert.equal((await writes()).length,beforeTap+1);
  assert.equal((await writes()).at(-1).blur,await value(blur),'The opacity write preserves saved blur');
  await release('match');await waitEnabled(opacity);
  assert.deepEqual(await sounds(),expected('SliderDown'));

  for(const scope of ['hidden','power']){
    const saved=await value(opacity),count=(await writes()).length;
    await start(opacity);assert.deepEqual(await step(),expected('SliderUp'));
    await page.evaluate(scope=>{
      window.__sectionFeedback.sounds.length=0;
      if(scope==='hidden'){
        window.dispatchEvent(new Event('ipc:window.hidden'));
        window.dispatchEvent(new Event('ipc:window.shown'));
      }else{
        const state={...window.__uiPowerFixture.state,generation:4,observedNotificationSequence:11,publicationRevision:11};
        window.__uiPowerFixture.state=state;
        window.__emitNativeEvent('power.lifecycleChanged',state);
      }
    },scope);
    if(scope==='power')await page.waitForFunction(old=>window.__sectionFeedback.scope()?.[0]!==old,power[0]);
    assert.equal(await value(opacity),saved);
    await lateInput(opacity);await frame();
    assert.equal(await value(opacity),saved);assert.equal((await writes()).length,count);assert.deepEqual(await sounds(),[]);
  }
}

async function appearancePreferenceFeedback(page,input,expected){
  const device=page.locator('[data-settings-section="device"]');
  const appearance=page.locator('[data-settings-section="appearance"]');
  const names=['悬浮呼出','离电暂停视频','跟随当前游戏背景'];
  const [floating,video,dynamic]=names.map(name=>page.getByRole('switch',{name,exact:true}));
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const writes=()=>page.evaluate(()=>window.__fixture.appearancePreferences.writes.slice());
  const events=()=>page.evaluate(()=>window.__fixture.appearancePreferences.events.slice());
  const active=locator=>locator.evaluate(el=>el===document.activeElement);
  const move=async (action,target)=>{
    assert.deepEqual(await input(action),expected('BasicNav'));
    assert.equal(await active(target),true,`${action} must reach ${target}`);
  };
  await page.evaluate(initialVideo=>{
    const prefs=window.__fixture.appearancePreferences={writes:[],events:[]};
    window.__fixture.game=null;
    let lastVideo=initialVideo;
    window.addEventListener('ui-settings:changed', evt=>{
      const next=evt.detail?.videoBatteryPause;
      if(prefs.key==='videoBatteryPause'&&typeof next==='boolean'&&next===prefs.expected&&next!==lastVideo)
        prefs.events.push('ui-settings:videoBatteryPause');
      if(typeof next==='boolean')lastVideo=next;
    });
    window.addEventListener('dynamic-background:settings-changed',()=>prefs.events.push('dynamic-background:settings-changed'));
  }, (await video.getAttribute('aria-checked')) === 'true');
  await page.locator('.window-placement-options button').last().focus();
  await move('nav-down',floating);
  await move('back',appearance);
  await dynamic.focus();
  await move('nav-left',video);
  await move('nav-right',dynamic);
  await move('back',appearance);
  const observations=[];
  const wanted=[];
  for(const [key,control,event] of [
    ['floatingSummonEnabled',floating,null],
    ['videoBatteryPause',video,'ui-settings:videoBatteryPause'],
    ['dynamicBackgroundEnabled',dynamic,'dynamic-background:settings-changed'],
  ]){
    for(const mode of ['confirm','touch','reject','mismatch','roundtrip']){
      const checked=async()=>(await control.getAttribute('aria-checked'))==='true';
      const before=await checked(),next=!before,count=(await writes()).length,eventCount=(await events()).length;
      await page.evaluate(patch=>Object.assign(window.__fixture.appearancePreferences,patch),{key,expected:next,reply:mode});
      if(mode==='touch'){await clear();await control.tap();}
      else{await control.focus();assert.deepEqual(await input('confirm'),[]);}
      await page.waitForFunction(()=>typeof window.__fixture.appearancePreferences.release==='function')
        .catch(error=>{throw new Error(`${key} ${mode}: write did not reach the hold point`,{cause:error});});
      assert.deepEqual(await sounds(),[],'No switch cue before the receipt');
      if(mode==='confirm'){
        observations.push({key,mode:'pending',value:await checked(),disabled:await control.isDisabled()});
        wanted.push({key,mode:'pending',value:before,disabled:true});
        if(await control.isDisabled())await control.evaluate(el=>el.click());
      }
      assert.deepEqual((await writes()).slice(count),[{key,value:next}]);
      if(mode==='roundtrip'){
        await device.tap();await control.waitFor({state:'hidden'});
        await appearance.tap();await control.waitFor({state:'visible'});await clear();
      }
      await page.evaluate(()=>window.__fixture.appearancePreferences.release());
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const accepted=!['reject','mismatch'].includes(mode);
      assert.equal(await checked(),accepted?next:before,`${key} ${mode}: displayed readback`);
      assert.deepEqual((await events()).slice(eventCount),accepted&&event?[event]:[],`${key} ${mode}: business event`);
      assert.equal((await writes()).length,count+1,`${key} ${mode}: one write`);
      const cue=await sounds();
      if(mode==='roundtrip'){
        observations.push({key,mode,cue});wanted.push({key,mode,cue:[]});
      }else assert.deepEqual(cue,accepted?expected(next?'ToggleOn':'ToggleOff'):[],`${key} ${mode}`);
      await page.evaluate(()=>{window.__fixture.appearancePreferences.key=null;});
    }
  }
  assert.deepEqual(observations,wanted,'A busy switch cannot publish an unconfirmed value or play a stale cue');
}

async function settingsSwitchReceiptsFeedback(page,input,expected){
  const appearance=page.locator('[data-settings-section="appearance"]');
  const device=page.locator('[data-settings-section="device"]');
  const updates=page.locator('[data-settings-section="updates"]');
  const msi=page.getByRole('switch',{name:'微星前端屏蔽',exact:true});
  const predownload=page.getByRole('switch',{name:'自动后台预下载',exact:true});
  const clearCache=page.getByRole('button',{name:'清理更新缓存',exact:true});
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const calls=()=>page.evaluate(()=>window.__fixture.settingsSwitchReceipts.calls.slice());
  const checked=async control=>(await control.getAttribute('aria-checked'))==='true';
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const go=async tab=>{
    await tab.focus();
    assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  };
  const visibleEnabled=async control=>{
    await control.waitFor();
    const name=await control.getAttribute('aria-label');
    await page.waitForFunction(name=>{
      const button=[...document.querySelectorAll('[role="switch"]')].find(el=>el.getAttribute('aria-label')===name);
      return button&&!button.disabled;
    },name);
  };
  const retirement=[];
  for(const [key,tab,control] of [['msi',device,msi],['predownload',updates,predownload]]){
    await go(tab);
    if(key==='predownload'){
      assert.equal(await control.isDisabled(),true,'An unavailable provider is not a usable switch');
      await page.evaluate(()=>window.__openPredownloadFeedbackProvider());
    }
    await visibleEnabled(control);
    if(key==='msi'){
      await control.focus();
      assert.deepEqual(await input('nav-up'),expected('BasicNav'));
      assert.equal(await active(control),false);
      assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    }else{
      await clearCache.focus();
      assert.deepEqual(await input('nav-up'),expected('BasicNav'));
    }
    assert.equal(await active(control),true,`${key} must be reachable by direction`);
    assert.deepEqual(await input('back'),expected('BasicNav'));
    assert.equal(await active(tab),true);

    const endCases=key==='msi'?['roundtrip','on','malformed']:['malformed','roundtrip','muted'];
    for(const mode of ['confirm','touch','on','reject','mismatch',...endCases]){
      const before=await checked(control),next=!before,count=(await calls()).length;
      const noncommit=['reject','mismatch','malformed'].includes(mode);
      if(mode==='muted')await page.evaluate(()=>window.__sectionFeedback.setSound(false));
      if(mode==='touch'){await clear();await control.tap();}
      else{await control.focus();assert.deepEqual(await input('confirm'),[],`${key} must wait for a receipt`);}
      await page.waitForFunction(()=>typeof window.__fixture.settingsSwitchReceipts.release==='function')
        .catch(error=>{throw new Error(`${key} ${mode}: commit did not reach the hold point`,{cause:error});});
      assert.deepEqual(await sounds(),[]);
      assert.equal(await control.isDisabled(),true);
      await control.evaluate(el=>el.click());
      assert.deepEqual((await calls()).slice(count),[{key,enabled:next}]);
      if(mode==='roundtrip'){
        await appearance.tap();await control.waitFor({state:'hidden'});
        await tab.tap();await control.waitFor({state:'visible'});await clear();
      }
      await page.evaluate(reply=>window.__fixture.settingsSwitchReceipts.release(reply),noncommit?mode:'match');
      await visibleEnabled(control);
      const cue=await sounds(),value=await checked(control);
      assert.equal(await page.evaluate(key=>window.__fixture.settingsSwitchReceipts[key],key),noncommit?before:next,'Persisted input');
      if(mode==='roundtrip'||mode==='malformed')retirement.push({key,mode,cue,value,wanted:noncommit?before:next});
      else{
        assert.deepEqual(cue,noncommit||mode==='muted'?[]:expected(next?'ToggleOn':'ToggleOff'),`${key} ${mode}`);
        assert.equal(value,noncommit?before:next,`${key} ${mode}`);
      }
      assert.equal((await calls()).length,count+1);
      if(mode==='muted')await page.evaluate(()=>window.__sectionFeedback.setSound(true));
    }
  }
  assert.deepEqual(retirement,
    retirement.map(({key,mode,wanted})=>({key,mode,cue:[],value:wanted,wanted})),
    'A missing value or an old section receipt must not produce switch feedback');
  assert.equal(await page.evaluate(()=>window.__fixture.settingsSwitchReceipts.cancels),2,
    'Only the two actual predownload OFF commits request cancellation');
}

async function diagnosticPreferencesFeedback(page,input,expected){
  const diagnostics=page.locator('[data-settings-section="diagnostics"]');
  const appearance=page.locator('[data-settings-section="appearance"]');
  const fx=page.getByRole('switch',{name:'FxSound 自动修复',exact:true});
  const radial=page.getByRole('switch',{name:'轮盘侧边栏',exact:true});
  const exportLogs=page.getByRole('button',{name:'导出日志',exact:true});
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  await page.evaluate(()=>{window.__fixture.diagnosticPreferences={writes:[]};});
  const config=patch=>page.evaluate(patch=>Object.assign(window.__fixture.diagnosticPreferences,patch),patch);
  const writes=()=>page.evaluate(()=>window.__fixture.diagnosticPreferences.writes.slice());
  const checked=async control=>(await control.getAttribute('aria-checked'))==='true';
  await diagnostics.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await exportLogs.focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(fx),true);
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(radial),true);
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));
  assert.equal(await active(fx),true);
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.equal(await active(diagnostics),true);

  const stale=[];
  for(const [key,control,modes] of [
    ['fxSoundAutoRepair',fx,['confirm','touch','reject','mismatch','covered','roundtrip']],
    ['radialTestingEnabled',radial,['confirm','touch','radial-reject','radial-mismatch','roundtrip','power']],
  ]){
    for(const mode of modes){
      const before=await checked(control),next=!before,count=(await writes()).length;
      const radialReply=mode.startsWith('radial-')?mode.slice(7):null;
      assert(!radialReply||next,'Radial denial cases must attempt to enable admission');
      await config({key,expected:next,reply:mode,radialReply});
      if(mode==='touch'){
        await clear();
        await control.tap();
      }else{
        await control.focus();
        assert.deepEqual(await input('confirm'),[]);
      }
      await page.waitForFunction(()=>typeof window.__fixture.diagnosticPreferences.release==='function')
        .catch(error=>{throw new Error(`${key} ${mode}: write did not reach the hold point`,{cause:error});});
      assert.deepEqual(await sounds(),[],'No cue before a receipt');
      assert.equal(await control.isDisabled(),true);
      await control.evaluate(el=>el.click());
      assert.deepEqual((await writes()).slice(count),[{key,value:next}]);
      if(mode==='roundtrip'){
        await appearance.tap();
        await control.waitFor({state:'hidden'});
        await diagnostics.tap();
        await control.waitFor({state:'visible'});
        await clear();
      }
      if(mode==='covered')await page.evaluate(()=>{
        const cover=document.createElement('div');cover.id='diagnostic-preference-cover';cover.dataset.gpModal='';
        cover.style='position:fixed;inset:0;z-index:99999';document.body.append(cover);
      });
      if(mode==='power')await page.evaluate(()=>{
        const state={...window.__uiPowerFixture.state,generation:4,observedNotificationSequence:11,publicationRevision:11};
        window.__uiPowerFixture.state=state;
        window.__emitNativeEvent('power.lifecycleChanged',state);
      });
      await page.evaluate(()=>window.__fixture.diagnosticPreferences.release());
      await page.waitForFunction(name=>{
        const control=[...document.querySelectorAll('[role="switch"]')].find(el=>el.getAttribute('aria-label')===name);
        return control&&!control.disabled;
      },key==='fxSoundAutoRepair'?'FxSound 自动修复':'轮盘侧边栏');
      assert.equal(await checked(control),['reject','mismatch','radial-reject','radial-mismatch'].includes(mode)?before:next,`${key} ${mode}: observed state`);
      const actual=await sounds();
      if(mode==='roundtrip')stale.push({key,actual});
      else assert.deepEqual(actual,['confirm','touch'].includes(mode)?expected(next?'ToggleOn':'ToggleOff'):[],`${key} ${mode}`);
      assert.equal((await writes()).length,count+1,'Feedback must not repeat the write');
      await config({key:null,radialReply:null});
      if(mode==='covered')await page.locator('#diagnostic-preference-cover').evaluate(el=>el.remove());
    }
  }
  assert.deepEqual(stale,[{key:'fxSoundAutoRepair',actual:[]},{key:'radialTestingEnabled',actual:[]}],
    'A returning section must not play either old switch receipt');
}

async function diagnosticControlsFeedback(page,input,expected){
  const diagnostics=page.locator('[data-settings-section="diagnostics"]');
  const appearance=page.locator('[data-settings-section="appearance"]');
  const gate=page.getByRole('button',{name:/^高频日志 ·/});
  const remove=page.getByRole('button',{name:'删除日志',exact:true});
  const exportLogs=page.getByRole('button',{name:'导出日志',exact:true});
  const modal=page.getByRole('dialog',{name:'删除当前诊断日志'});
  const cancel=modal.getByRole('button',{name:/取消/});
  const confirm=modal.getByRole('button',{name:'确认删除',exact:true});
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const fixture=patch=>page.evaluate(patch=>Object.assign(window.__settingsFeedback,patch),patch);
  const held=()=>page.waitForFunction(()=>typeof window.__settingsFeedback.release==='function');
  const release=()=>page.evaluate(()=>window.__settingsFeedback.release());
  const deleteCalls=()=>page.evaluate(()=>window.__settingsFeedback.deleteCalls);
  const ready=()=>page.locator('.fan-log-actions .diagnostic-log-delete-button:enabled').waitFor();
  const closed=()=>modal.waitFor({state:'detached'});
  const addCover=()=>page.evaluate(()=>{
    const cover=document.createElement('div');cover.id='diagnostic-delete-cover';cover.dataset.gpModal='';
    cover.style.cssText='position:fixed;inset:0;z-index:9999';
    const button=document.createElement('button');button.textContent='Cover';cover.append(button);document.body.append(cover);
  });
  const cover=page.locator('#diagnostic-delete-cover');
  const removeCover=()=>cover.evaluate(el=>el.remove());
  const settle=()=>page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
  await diagnostics.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await gate.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(remove),true);
  assert.deepEqual(await input('confirm'),expected('ShowModal'));
  await modal.waitFor();
  assert.equal(await active(cancel),true);
  assert.deepEqual(await input('back'),expected('HideModal'));
  await closed();
  assert.equal(await active(remove),true);

  await addCover();
  await clear();await page.keyboard.press('Space');await settle();
  assert.equal(await modal.count(),0,'A covered opener with stale keyboard focus cannot open the delete dialog');
  assert.deepEqual(await sounds(),[]);
  assert.equal(await active(remove),true);
  await removeCover();

  // Simulate a teleported dropdown using the same ownership contract as Dropdown.
  await remove.evaluate(el=>{
    const menu=document.createElement('div');menu.id='diagnostic-delete-menu';menu.dataset.gpDropdownMenu='';
    menu.setAttribute('role','listbox');menu.style.cssText='position:fixed;top:0;right:0;width:120px;height:40px';
    const trigger=document.createElement('button');trigger.id='diagnostic-delete-menu-trigger';trigger.dataset.gpDropdown='';
    trigger.setAttribute('aria-controls',menu.id);trigger.setAttribute('aria-haspopup','listbox');trigger.setAttribute('aria-expanded','true');
    trigger.textContent='Fixture dropdown';el.parentElement.append(trigger);document.body.append(menu);
  });
  await clear();await page.keyboard.press('Space');await settle();
  assert.equal(await modal.count(),0,'An open dropdown also owns input ahead of the stale opener');
  assert.deepEqual(await sounds(),[]);
  await page.locator('#diagnostic-delete-menu, #diagnostic-delete-menu-trigger').evaluateAll(elements=>elements.forEach(el=>el.remove()));

  for(const dismiss of ['touch','Escape','confirm','stale-back']){
    await clear();await remove.tap();await modal.waitFor();
    assert.deepEqual(await sounds(),expected('ShowModal'));
    await clear();
    if(dismiss==='touch')await cancel.tap();
    else if(dismiss==='Escape')await page.keyboard.press('Escape');
    else if(dismiss==='confirm')await input('confirm');
    else await input('back',[2,2,9]);
    await closed();
    assert.deepEqual(await sounds(),dismiss==='stale-back'?[]:expected('HideModal'));
  }
  assert.equal(await deleteCalls(),0,'No cancellation can delete logs');

  for(const mode of ['match','touch-match','malformed','restore-fail','leave','hidden','covered','new-focus']){
    await fixture({hold:true,deleteReply:mode});
    await remove.focus();assert.deepEqual(await input('confirm'),expected('ShowModal'));
    assert.deepEqual(await input('nav-right'),expected('BasicNav'));
    assert.equal(await active(confirm),true);
    await clear();
    if(mode==='malformed'||mode==='touch-match')await confirm.tap();
    else assert.deepEqual(await input('confirm'),[]);
    await held();
    assert.equal(await confirm.isDisabled(),true);
    assert.deepEqual(await input('back'),[]);
    await page.keyboard.press('Escape');
    assert.equal(await modal.isVisible(),true,'Busy B and Esc must not dismiss the dialog');
    assert.equal(await active(diagnostics),false,'Busy B must not return to the section title');
    assert.deepEqual(await sounds(),[]);
    if(mode==='leave'){
      await appearance.evaluate(el=>el.click());
      assert.equal(await diagnostics.getAttribute('aria-pressed'),'true','A programmatic click still cannot activate a covered title');
      assert.equal(await modal.isVisible(),true);
      await page.evaluate(()=>window.__navigate('/settings?section=device'));
      await closed();
      assert.equal(await page.locator('[data-settings-section="device"]').getAttribute('aria-pressed'),'true');
      assert.deepEqual(await sounds(),[],'An explicit route-driven selection is not a key cue');
      await diagnostics.tap();await clear();
    }
    if(mode==='hidden')await page.evaluate(()=>{
      window.dispatchEvent(new Event('ipc:window.hidden'));
      window.dispatchEvent(new Event('ipc:window.shown'));
    });
    const nextFocus=mode==='covered'?cover.getByRole('button'):mode==='new-focus'?diagnostics:null;
    if(mode==='covered')await addCover();
    if(nextFocus){await nextFocus.focus();assert.equal(await active(nextFocus),true,`${mode}: focus must move before completing the request`);}
    await release();await closed();await ready();
    assert.deepEqual(await sounds(),['match','touch-match','new-focus'].includes(mode)?expected('DefaultOk'):[]);
    if(nextFocus)assert.equal(await active(nextFocus),true,`${mode}: finishing deletion must not steal a newer focus`);
    if(mode==='covered')await removeCover();
  }
  assert.equal(await deleteCalls(),8,'At most one request per explicit confirmation');

  await remove.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(exportLogs),true);
  for(const mode of ['match','no-path','empty','unverified','reject','leave']){
    await fixture({hold:true,exportReply:mode});
    await clear();
    if(mode==='match')assert.deepEqual(await input('confirm'),[]);
    else await exportLogs.tap();
    await held();assert.deepEqual(await sounds(),[]);
    if(mode==='leave'){await appearance.tap();await diagnostics.tap();await clear();}
    await release();await ready();
    assert.deepEqual(await sounds(),mode==='match'?expected('DefaultOk'):[]);
  }
  assert.equal(await page.evaluate(()=>window.__settingsFeedback.exportCalls),6);

  for(const [mode,cue,state] of [['mismatch',null,false],['fail',null,false],['match','ToggleOn',true],['match','ToggleOff',false]]){
    await fixture({hold:true,logGateReply:mode});
    await gate.focus();assert.deepEqual(await input('confirm'),[]);
    await held();await release();await ready();
    assert.equal(await gate.getAttribute('aria-pressed'),String(state));
    assert.deepEqual(await sounds(),cue?expected(cue):[]);
  }
  await gate.focus();assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.equal(await active(diagnostics),true);
}
async function settingsUpdateActionsFeedback(page,input,expected){
  const tab=page.locator('[data-settings-section="updates"]');
  const other=page.locator('[data-settings-section="appearance"]');
  const check=page.locator('.update-check-btn');
  const clear=page.locator('.update-cache-clear-btn');
  const install=page.locator('.update-install-btn');
  const uninstall=page.getByRole('button',{name:'卸载 YeManCC…',exact:true});
  const link=page.locator('.support-settings-card button').first();
  const manifest={version:'99.0.0',sha256:'A'.repeat(64)};
  const cache={ok:true,busy:false,bytesFreed:4096,message:'fixture cache cleared'};
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clearSounds=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=()=>page.evaluate(()=>window.__fixture.updateActionsFeedback.calls);
  const tick=()=>page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
  let mostRecent;
  const finish=async (reply,cue,cmd=mostRecent)=>{
    await page.evaluate(({cmd,reply})=>window.__fixture.updateActionsFeedback.pending[cmd](reply),{cmd,reply});
    await tick();
    assert.deepEqual(await sounds(),cue?expected(cue):[]);
  };
  const start=async (button,command,touch=false)=>{
    const count=(await calls()).length;
    if(touch){await clearSounds();await button.tap();assert.deepEqual(await sounds(),[]);}
    else {await button.focus();assert.deepEqual(await input('confirm'),[],`${command} must wait for its own receipt`);}
    await page.waitForFunction(cmd=>window.__fixture.updateActionsFeedback.pending[cmd],command);
    const observed=await calls();
    assert.equal(observed.length,count+1);
    assert.equal(observed.at(-1).cmd,command);
    mostRecent=command;
  };
  const reach=async (button,dir='nav-down')=>{
    const trace=[];
    for(let count=0;count<16;count++){
      if(await button.evaluate(el=>document.activeElement===el))return;
      const cue=await input(dir);
      trace.push(await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,170)));
      assert.deepEqual(cue,expected('BasicNav'),`${dir}: ${trace.join(' -> ')}`);
    }
    assert.fail(`Direction could not reach ${button}: ${trace.join(' -> ')}`);
  };
  await tab.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await reach(check);
  await reach(clear);
  await reach(uninstall);
  await reach(link);
  await reach(uninstall,'nav-up');

  await start(check,'app.checkUpdate');
  assert.equal((await calls()).at(-1).args.background,false);
  await finish(manifest,'DefaultOk');
  await start(check,'app.checkUpdate',true);await finish({version:'malformed'});
  await start(check,'app.checkUpdate');
  await other.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await tab.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await clearSounds();await finish(manifest);

  await page.evaluate(()=>Object.assign(window.__updater.updateSnapshot,{phase:'downloaded',stage:'install'}));
  await check.focus();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await install.evaluate(el=>document.activeElement===el),true);
  await start(install,'app.installUpdate');
  assert.equal((await calls()).at(-1).args.version,manifest.version);
  await finish('MODULE_MAINTENANCE_BUSY: fixture install denied');
  await start(install,'app.installUpdate');await finish({accepted:true});
  await page.evaluate(()=>Object.assign(window.__updater.updateSnapshot,{phase:'downloaded',stage:'install'}));
  await start(install,'app.installUpdate',true);await finish(true,'DefaultOk');
  await page.evaluate(()=>Object.assign(window.__updater.updateSnapshot,{phase:'idle',stage:'download'}));

  await start(clear,'app.clearUpdateCache');
  const clearCount=(await calls()).length;
  assert.equal(await clear.isDisabled(),true);
  await clear.evaluate(el=>el.click());assert.equal((await calls()).length,clearCount);
  await finish(cache,'DefaultOk');
  await start(clear,'app.clearUpdateCache',true);await finish({...cache,ok:false,bytesFreed:512});
  await start(clear,'app.clearUpdateCache');await finish({...cache,busy:true,bytesFreed:0});
  await start(clear,'app.clearUpdateCache',true);await finish({...cache,bytesFreed:0},'DefaultOk');
  await start(clear,'app.clearUpdateCache');
  await page.evaluate(()=>{const modal=document.createElement('div');modal.id='update-cover';modal.dataset.gpModal='';modal.style.cssText='position:fixed;inset:0;z-index:9999'; document.body.append(modal);});
  await finish(cache);await page.locator('#update-cover').evaluate(el=>el.remove());

  await start(check,'app.checkUpdate');
  await start(clear,'app.clearUpdateCache');
  await finish(cache,'DefaultOk');
  await clearSounds();await finish(manifest,undefined,'app.checkUpdate');
  assert.equal(await page.evaluate(()=>window.__updater.updateInfo.value),null,'Retired check cannot restore the cleared update target');

  await start(link,'shell.open');await finish(false);
  await start(link,'shell.open',true);await finish(true,'DefaultOk');
  await start(uninstall,'app.openUninstall');await finish(false);
  await start(uninstall,'app.openUninstall',true);await finish(true,'DefaultOk');
  await clearSounds();await link.evaluate(el=>el.click());
  await page.waitForFunction(()=>window.__fixture.updateActionsFeedback.pending['shell.open']);
  mostRecent='shell.open';
  await finish(true); // DOM click is not an activation proof.
}

async function deviceActionFeedback(page,input,expected){
  const tab=page.locator('[data-settings-section="device"]');
  const other=page.locator('[data-settings-section="appearance"]');
  const battery=page.getByTestId('battery-charge-settings');
  const gpu=page.getByRole('region',{name:'专用显存设置'});
  const chargeChoice=battery.getByRole('button',{name:'充电上限档位'});
  const gpuChoice=gpu.getByRole('button',{name:'专用显存容量'});
  const apply=battery.getByRole('button',{name:'应用',exact:true});
  const read=gpu.getByRole('button',{name:'读取',exact:true});
  const save=gpu.getByRole('button',{name:'保存',exact:true});
  const menu=page.getByRole('listbox');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=cmd=>page.evaluate(cmd=>window.__deviceActions.calls.filter(c=>c.cmd===cmd).map(c=>c.args),cmd);
  const batteryState=()=>page.evaluate(()=>window.__batteryChargeFixture.state);
  const gpuState=()=>page.evaluate(()=>window.__deviceActions.gpu);
  const changeBattery=patch=>page.evaluate(patch=>Object.assign(window.__batteryChargeFixture.state,patch),patch);
  const move=async (direction,target)=>{
    assert.deepEqual(await input(direction),expected('BasicNav'));
    assert.equal(await target.evaluate(el=>document.activeElement===el),true,`${direction} must reach ${target}`);
  };
  const start=async (button,cmd,mode='gamepad',focus=true)=>{
    const before=(await calls(cmd)).length;
    await page.evaluate(cmd=>{window.__deviceActions.hold=cmd;},cmd);
    await clear();
    if(mode==='touch')await button.tap();
    else if(mode==='script')await button.evaluate(el=>el.click());
    else {if(focus)await button.focus();assert.deepEqual(await input('confirm'),[],`${cmd} must wait for its own receipt`);}
    await page.waitForFunction(()=>window.__deviceActions.release);
    assert.deepEqual(await sounds(),[]);
    const observed=await calls(cmd);
    assert.equal(observed.length,before+1);
    return observed.at(-1);
  };
  const finish=async(reply,cue)=>{
    await page.evaluate(reply=>window.__deviceActions.release(reply),reply);
    await page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
    assert.deepEqual(await sounds(),cue?expected(cue):[]);
  };
  const choose=async(trigger,name)=>{
    await clear();await trigger.tap();assert.deepEqual(await sounds(),expected('DefaultOk'));
    await clear();await menu.getByRole('option',{name,exact:true}).tap();
    assert.deepEqual(await sounds(),expected('DefaultOk'),'Choosing a draft only acknowledges the menu');
    await menu.waitFor({state:'detached'});
  };
  const cover=()=>page.evaluate(()=>{
    const m=document.createElement('div');m.id='device-cover';m.dataset.gpModal='';
    m.style.cssText='position:fixed;inset:0;z-index:9999';document.body.append(m);
  });
  const uncover=()=>page.locator('#device-cover').evaluate(el=>el.remove());
  const phase=()=>page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
  const rejectCovered=async(button,cmd)=>{
    assert.equal(await button.isEnabled(),true);
    const before=await calls(cmd);
    await clear();await button.evaluate(el=>el.click());await phase();
    assert.deepEqual(await calls(cmd),before,`A covered ${cmd} action must not dispatch`);
    assert.deepEqual(await sounds(),[]);
  };

  await tab.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await gpu.waitFor();await apply.isEnabled().then(enabled=>assert.equal(enabled,true));
  await chargeChoice.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await move('nav-up',menu.getByRole('option',{name:'95%'}));
  assert.deepEqual(await input('back'),expected('DefaultOk'));await menu.waitFor({state:'detached'});
  assert.deepEqual(await calls('battery.charge.set'),[],'B discards the menu without writing');
  await choose(chargeChoice,'80%');
  assert.deepEqual(await calls('battery.charge.set'),[]);
  await move('nav-right',apply);
  const b=await batteryState();
  const chargeSaved={...b,managed:true,currentLimit:80,requestedLimit:80,preferenceSaved:true};
  await cover();await rejectCovered(apply,'battery.charge.set');await rejectCovered(read,'gpu.dedicatedMemory.get');await uncover();
  await chargeChoice.tap();await menu.waitFor();
  await rejectCovered(apply,'battery.charge.set');await rejectCovered(read,'gpu.dedicatedMemory.get');
  await input('back');await menu.waitFor({state:'detached'});await apply.focus();
  assert.deepEqual(await start(apply,'battery.charge.set','gamepad',false),{fence:b.fence,target:80});
  await finish(chargeSaved,'DefaultOk');
  await start(apply,'battery.charge.set','touch');await finish(chargeSaved,'DefaultOk'); // Same target can persist preference.
  await start(apply,'battery.charge.set','touch');await finish({...chargeSaved,preferenceSaved:false});
  await start(apply,'battery.charge.set');await finish({...chargeSaved,currentLimit:75});
  await choose(chargeChoice,'80%');
  await start(apply,'battery.charge.set');await finish({...chargeSaved,ok:false,reason:'fixture fence changed'});
  await start(apply,'battery.charge.set','script');await finish(chargeSaved);
  await start(apply,'battery.charge.set');await finish({...chargeSaved,currentLimit:null,verification:'acknowledged'},'DefaultOk');
  await start(apply,'battery.charge.set');await cover();await finish(chargeSaved);await uncover();
  for(const mode of ['covered','other-device','same-device']){
    await changeBattery({...b,ok:false,supported:false,currentLimit:null,verification:'unconfirmed'});
    await other.tap();await tab.tap();await choose(chargeChoice,'80%');
    const before=await calls('battery.charge.set');
    await start(apply,'battery.charge.refresh');
    if(mode==='covered')await cover();
    if(mode==='same-device')await page.evaluate(()=>{window.__deviceActions.hold='battery.charge.set';});
    const fresh={...b,model:mode==='other-device'?'OtherDevice':b.model,fence:'f'.repeat(64)};
    await finish(fresh);
    if(mode==='same-device'){
      await page.waitForFunction(()=>window.__deviceActions.release);
      assert.deepEqual((await calls('battery.charge.set')).slice(before.length),[{fence:fresh.fence,target:80}]);
      await finish({...chargeSaved,fence:fresh.fence},'DefaultOk');
    }else{
      assert.deepEqual(await calls('battery.charge.set'),before,`${mode} preflight cannot write`);
      if(mode==='covered')await uncover();
    }
  }
  await changeBattery({...b,kind:'software-bypass-threshold',verification:'software-active',managed:true,requestedLimit:80,currentLimit:null,choices:[80,85,100]});
  await other.tap();await tab.tap();await chargeChoice.waitFor();
  await choose(chargeChoice,'85%');
  const software={...await batteryState(),requestedLimit:85,preferenceSaved:true};
  await start(apply,'battery.charge.set','touch');await finish(software,'DefaultOk');
  await choose(chargeChoice,'100%');
  await start(apply,'battery.charge.release');await finish({...software,requestedLimit:100});
  const released={...software,requestedLimit:100,managed:false,verification:'unmanaged'};
  // Restore the still-owned state after the contradictory fixture reply.
  await other.tap();await tab.tap();await chargeChoice.waitFor();await choose(chargeChoice,'100%');
  // Transport loss hides the last device identity but must not remove release.
  await changeBattery({ok:false,supported:false,model:'',family:'',kind:'unsupported',choices:[],fence:'',
    currentLimit:null,requestedLimit:null,managed:false,verification:'unknown'});
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await menu.waitFor({state:'detached'});
  await page.waitForFunction(()=>document.querySelector('.charge-status')?.textContent==='当前不可用');
  await start(apply,'battery.charge.release','touch');await finish(released,'DefaultOk');

  const g=await gpuState();
  await gpuChoice.focus();await move('nav-up',read);
  assert.deepEqual(await start(read,'gpu.dedicatedMemory.get','gamepad',false),{});
  await finish(g,'DefaultOk');
  await start(read,'gpu.dedicatedMemory.get','touch');await finish(g,'DefaultOk');
  await start(read,'gpu.dedicatedMemory.get');await cover();await finish(g);await uncover();
  await start(read,'gpu.dedicatedMemory.get','script');await finish(g);
  await start(read,'gpu.dedicatedMemory.get');
  const readCount=(await calls('gpu.dedicatedMemory.get')).length;
  await read.tap();assert.deepEqual(await sounds(),[]);
  assert.equal((await calls('gpu.dedicatedMemory.get')).length,readCount);
  await finish(g,'DefaultOk');
  await start(read,'gpu.dedicatedMemory.get');await finish({...g,pnpId:'PCI\\REPLACEMENT'});
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await choose(gpuChoice,'8 GiB');assert.deepEqual(await calls('gpu.dedicatedMemory.set'),[]);
  await move('nav-right',save);
  const gpuSaved={...g,selected:'mib:8192',pendingOption:'mib:8192',verification:'pending_restart',writeDiagnostics:{configurationReadback:true}};
  await cover();await rejectCovered(save,'gpu.dedicatedMemory.set');await uncover();await save.focus();
  assert.deepEqual(await start(save,'gpu.dedicatedMemory.set','gamepad',false),{fence:g.fence,option:'mib:8192',confirmed:true});
  await finish(gpuSaved,'DefaultOk');
  assert.equal(await gpu.getByTestId('dedicated-current').textContent(),'2 GiB','Configuration save must not claim hardware adoption');
  for(const reply of [{...gpuSaved,writeDiagnostics:{configurationReadback:false}},{...gpuSaved,pendingOption:'auto'},
    {...gpuSaved,driverVersion:'2.0'},{...gpuSaved,ok:false,reason:'fixture conflict'},'fixture GPU error']){
    await choose(gpuChoice,'8 GiB');await start(save,'gpu.dedicatedMemory.set','touch');await finish(reply);
  }
  // A refresh in flight is retired by a newer write, not coalesced into its cue.
  await start(read,'gpu.dedicatedMemory.get');await choose(gpuChoice,'8 GiB');
  const readReply=await page.evaluateHandle(()=>window.__deviceActions.release);
  await start(save,'gpu.dedicatedMemory.set','touch');await finish(gpuSaved,'DefaultOk');
  await clear();await readReply.evaluate((reply,g)=>reply(g),g);await readReply.dispose();
  assert.deepEqual(await sounds(),[]);
  await start(read,'gpu.dedicatedMemory.get');await other.tap();await tab.tap();await gpu.waitFor();
  await clear();await finish(g);
  await changeBattery(b);
  await other.tap();await tab.tap();await choose(chargeChoice,'80%');
  await start(apply,'battery.charge.set','touch');
  const chargeReply=await page.evaluateHandle(()=>window.__deviceActions.release);
  await start(read,'gpu.dedicatedMemory.get','touch');
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,observedNotificationSequence:12,publicationRevision:12};
    window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  await finish(g);
  await chargeReply.evaluate((reply,value)=>reply(value),chargeSaved);await chargeReply.dispose();
  await apply.waitFor();assert.deepEqual(await sounds(),[],'Retired charging Apply cannot acknowledge after power scope changes');
}
async function undervoltActionFeedback(page,input,expected,settings){
  const device=page.locator('[data-settings-section="device"]');
  const appearance=page.locator('[data-settings-section="appearance"]');
  const toggle=page.getByRole('button',{name:'降压',exact:true});
  const restore=page.getByRole('button',{name:'恢复默认',exact:true});
  const cancel=page.getByRole('button',{name:'取消本次调整',exact:true});
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const calls=()=>page.evaluate(()=>window.__uvActions.calls.map(({cmd,args})=>({cmd,args})));
  const trial=()=>page.evaluate(()=>window.__uvActions.trial);
  const phase=()=>page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
  const start=async(button,port,source='a',focus=true)=>{
    await page.evaluate(key=>{window.__uvActions.hold=key;},port);
    await clear();
    if(source==='tap')await button.tap();
    else if(source==='script')await button.evaluate(el=>el.click());
    else {if(focus)await button.focus();assert.deepEqual(await input('confirm'),[],`${port}: no acknowledgment before the Native reply`);}
    await page.waitForFunction(()=>window.__uvActions.release);
    assert.deepEqual(await sounds(),[]);
  };
  const finish=async(mode,cue)=>{
    await page.evaluate(mode=>window.__uvActions.release(mode),mode);
    await phase();assert.deepEqual(await sounds(),cue?expected(cue):[]);
  };
  if(!settings){
    await toggle.filter({hasText:'关闭'}).waitFor();
    await start(toggle,'arm');await finish('failed');
    assert.equal(await toggle.getAttribute('aria-pressed'),'true','The helper may accept voltage before the timer fails');
    await start(toggle,'arm','tap');await finish('ok','ToggleOff');
    const link=page.getByRole('button',{name:/前往设置/});
    const selected=page.locator('[data-settings-section="device"][aria-pressed="true"]');
    const active=button=>button.evaluate(el=>el===document.activeElement);
    const route=()=>page.evaluate(()=>window.__currentAuditRoute());
    const goBack=()=>page.evaluate(()=>window.__settingsNoticeRoute.router.push('/schedule'));
    const attemptCount=()=>page.evaluate(()=>window.__settingsNoticeRoute.attempts.length);
    const setGuard=mode=>page.evaluate(mode=>{
      const f=window.__settingsNoticeRoute;
      f.guard=()=>mode==='deny'?false:mode==='redirect'?'/quick':new Promise(resolve=>{f.release=resolve;});
    },mode);
    const waitGuard=()=>page.waitForFunction(()=>window.__settingsNoticeRoute.release);
    const release=()=>page.evaluate(()=>{const f=window.__settingsNoticeRoute;const release=f.release;f.release=null;release(true);});
    await page.evaluate(()=>window.__settingsNoticeRoute.ready);
    await toggle.focus();
    assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    assert.equal(await active(link),true,'The current panel can reach the notice by direction');
    assert.deepEqual(await input('nav-up'),expected('BasicNav'));
    assert.equal(await active(toggle),true);
    assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    assert.deepEqual(await input('back'),[]);
    assert.equal(await route(),'/schedule');
    assert.equal(await attemptCount(),0,'B must not follow the link');
    await toggle.focus();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    await setGuard('hold');
    assert.deepEqual(await input('confirm'),[],'No ordinary A cue before the router accepts');
    await waitGuard();assert.equal(await route(),'/schedule');
    assert.deepEqual(await input('confirm'),[]);
    assert.equal(await attemptCount(),1,'Repeated A cannot start a second navigation while the first is held');
    await release();await selected.waitFor();await phase();assert.deepEqual(await sounds(),expected('DefaultOk'));
    await goBack();await clear();await setGuard('deny');
    await link.tap();await phase();assert.equal(await route(),'/schedule');assert.deepEqual(await sounds(),[]);
    await setGuard('redirect');await link.tap();await page.waitForFunction(()=>window.__currentAuditRoute()==='/quick');
    await phase();assert.deepEqual(await sounds(),[]);await goBack();
    await link.evaluate(el=>el.click());await selected.waitFor();await phase();assert.deepEqual(await sounds(),[]);
    await goBack();await link.tap();await selected.waitFor();await phase();assert.deepEqual(await sounds(),expected('DefaultOk'));
    await goBack();await clear();await setGuard('hold');
    await link.tap();await waitGuard();
    await page.evaluate(()=>{
      const state={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,observedNotificationSequence:12,publicationRevision:12};
      window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
    });
    await release();await selected.waitFor();await phase();assert.deepEqual(await sounds(),[],'Old power must not confirm a valid route');
    return;
  }
  await device.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await toggle.filter({hasText:'关闭'}).waitFor();
  await toggle.focus();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await restore.evaluate(el=>document.activeElement===el),true);
  await start(restore,'arm','a',false);await finish('ok','DefaultOk');
  assert.equal((await trial()).pending,true);
  assert.deepEqual((await calls()).filter(c=>c.cmd==='uv.set').map(c=>c.args.args),[['uv','set','0','--receipt']]);
  await restore.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await cancel.evaluate(el=>document.activeElement===el),true);
  await start(cancel,'cancel','a',false);
  const t=await trial(),sent=(await calls()).at(-1);
  assert.deepEqual(sent,{cmd:'cancel',args:{token:t.token}});
  await finish('ok','DefaultOk');
  assert.equal((await trial()).token,t.token+1);
  assert.equal((await trial()).pending,false);
  await start(restore,'arm','tap');await finish('ok','DefaultOk');
  await page.evaluate(()=>{
    const u=window.__uvActions;
    u.trial.saved={schema:1,enabled:true,value:-7,vendor:'amd',unit:'co_step',identity:u.probe.identity};
  }); // A concurrent saved baseline change has not been published to the renderer.
  await start(cancel,'cancel','tap');
  assert.deepEqual((await calls()).filter(c=>c.cmd==='uv.set').at(-1).args.args,['uv','set','-7','--receipt']);
  await finish('reply-only','DefaultOk');
  for(const failure of ['failed','wrong-token','wrong-candidate','reject']){
    await start(restore,'arm','tap');await finish(failure);
  }
  const priorArm=(await calls()).filter(c=>c.cmd==='arm').length;
  await start(restore,'uv.set','tap');await finish('wrong');
  assert.equal((await calls()).filter(c=>c.cmd==='arm').length,priorArm);
  await start(restore,'arm','script');await finish('ok');
  for(const failure of ['wrong-token','reject','transport']){
    await start(cancel,'cancel','tap');await finish(failure);
  }
  await start(cancel,'cancel','tap');await finish('ok','DefaultOk');
  await start(restore,'arm','tap');await finish('ok','DefaultOk');
  await start(toggle,'arm','tap');await finish('ok','ToggleOn');
  await start(toggle,'arm');await finish('failed');
  await start(restore,'arm','tap');
  await appearance.tap();await device.tap();await restore.waitFor();
  await clear();await finish('ok');
  await start(restore,'arm','tap');
  await page.evaluate(()=>{
    const s={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,observedNotificationSequence:12,publicationRevision:12};
    window.__uiPowerFixture.state=s;window.__emitNativeEvent('power.lifecycleChanged',s);
  });
  await finish('ok');
}
async function settingsControlsFeedback(page,input,expected){
  await themeSelectionFeedback(page,input,expected);
  const appearance=page.locator('[data-settings-section="appearance"]');
  const updates=page.locator('[data-settings-section="updates"]');
  const position=page.getByRole('group',{name:'窗口位置',exact:true});
  const left=position.getByRole('button',{name:'左侧',exact:true});
  const right=position.getByRole('button',{name:'右侧',exact:true});
  const accel=page.locator('.update-accel-btn');
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const fixture=patch=>page.evaluate(patch=>Object.assign(window.__settingsFeedback,patch),patch);
  const waitEnabled=control=>page.locator(control===accel?'.update-accel-btn:enabled':'.window-placement-options button:enabled').first().waitFor();
  const held=()=>page.waitForFunction(()=>typeof window.__settingsFeedback.release==='function');
  const release=()=>page.evaluate(()=>window.__settingsFeedback.release());
  const writes=()=>page.evaluate(()=>window.__settingsFeedback.placementWrites);
  await right.waitFor();
  assert.equal(await right.getAttribute('aria-pressed'),'true');
  await right.focus();
  assert.deepEqual(await input('confirm'),[],'Current position is a no-op');
  assert.deepEqual(await writes(),[]);
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await active(left),true);
  await fixture({hold:true});
  assert.deepEqual(await input('confirm'),[]);
  await held();
  assert.deepEqual(await writes(),['left']);
  assert.equal(await left.isDisabled(),true);
  await release();
  await waitEnabled(left);
  assert.equal(await left.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),expected('DefaultOk'));

  for(const mode of ['fail','mismatch']){
    await fixture({hold:true,placementReply:mode});
    await clear();await right.tap();await held();
    assert.deepEqual(await sounds(),[]);
    await release();await waitEnabled(right);
    assert.equal(await left.getAttribute('aria-pressed'),'true');
    assert.deepEqual(await sounds(),[]);
  }
  await fixture({hold:true,placementReply:'match'});
  await clear();await right.tap();await held();
  assert.deepEqual(await sounds(),[]);
  await release();await waitEnabled(right);
  assert.equal(await right.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await right.focus();
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.equal(await active(appearance),true);

  await updates.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await waitEnabled(accel);
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(accel),true);
  for(const [mode,cue,running] of [['match','ToggleOn',true],['mismatch',null,true],['fail',null,false],['match','ToggleOn',true]]){
    await fixture({hold:true,accelReply:mode});
    await accel.focus();assert.deepEqual(await input('confirm'),[]);await held();
    assert.deepEqual(await sounds(),[]);
    await release();await waitEnabled(accel);
    assert.equal(await accel.getAttribute('aria-pressed'),String(running));
    assert.deepEqual(await sounds(),cue?expected(cue):[]);
  }
  await fixture({hold:true,accelReply:'match'});
  await clear();await accel.tap();await held();assert.deepEqual(await sounds(),[]);
  await release();await waitEnabled(accel);
  assert.equal(await accel.getAttribute('aria-pressed'),'false');
  assert.deepEqual(await sounds(),expected('ToggleOff'));

  // Leaving and returning while the original receipt is held cannot revive it.
  await fixture({hold:true});
  await clear();await accel.tap();await held();
  await appearance.tap();await updates.tap();await clear();
  await release();await waitEnabled(accel);
  assert.equal(await accel.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),[]);
  await fixture({hold:true,accelReply:'unknown'});
  await clear();await accel.tap();await held();await release();
  await page.getByRole('button',{name:'状态读取失败',exact:true}).waitFor();
  assert.equal(await accel.isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.__settingsFeedback.accelWrites),7);
  assert.deepEqual(await sounds(),[]);

  await diagnosticControlsFeedback(page,input,expected);
  await keyFeedbackTierControls(page,input,expected);
}
async function keyFeedbackTierControls(page,input,expected){
  const fixture=patch=>page.evaluate(patch=>Object.assign(window.__settingsFeedback,patch),patch);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const appearance=page.locator('[data-settings-section="appearance"]');
  const device=page.locator('[data-settings-section="device"]');
  await device.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  const sound=page.getByRole('button',{name:'声音强度',exact:true});
  const vibration=page.getByRole('button',{name:'震动强度',exact:true});
  const option=name=>page.getByRole('listbox').getByRole('option',{name,exact:true});
  const menuClosed=()=>page.getByRole('listbox').waitFor({state:'detached'});
  await page.locator('.key-feedback-settings .dd-trigger:enabled').first().waitFor();
  await clear();
  await sound.focus();
  assert.deepEqual(await sounds(),[],'Programmatic focus is not directional input');
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(vibration),true);
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));
  assert.equal(await active(sound),true);
  assert.deepEqual(await input('nav-down',[2,2,9]),[],'Old input can move focus but cannot play');
  assert.equal(await active(vibration),true);
  assert.deepEqual(await input('confirm'),[]);
  await option('关闭').waitFor();
  assert.equal(await active(option('关闭')),true);
  assert.deepEqual(await input('nav-right'),[]);
  assert.equal(await active(option('关闭')),true);
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(option('轻')),true);
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));
  assert.equal(await active(option('关闭')),true);
  assert.deepEqual(await input('back'),[]);
  assert.equal(await active(vibration),true);
  await menuClosed();
  const nextPolicy=async n=>{
    await page.waitForFunction(n=>window.__sectionFeedback.policies.length===n,n);
    return page.evaluate(()=>window.__sectionFeedback.policies.at(-1));
  };
  await fixture({latePolicyDelta:{vibration:true,intensity:0,future:{keep:42}}});
  await clear();await sound.tap();await page.getByRole('option',{name:'重',exact:true}).tap();
  assert.deepEqual(await nextPolicy(1),{sound:true,volume:130,vibration:true,intensity:0,document:'section-feedback',revision:1});
  assert.match(await vibration.textContent(),/轻/);
  assert.deepEqual(await sounds(),[]);
  await menuClosed();
  await vibration.focus();
  assert.deepEqual(await input('confirm',undefined,true),[]);
  await option('轻').waitFor();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(option('重')),true);
  assert.deepEqual(await input('confirm',undefined,true),[]);
  assert.deepEqual(await nextPolicy(2),{sound:true,volume:130,vibration:true,intensity:2,document:'section-feedback',revision:2});
  assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.confirms),[],'Neither the opener nor the teleported option may preview vibration');
  assert.deepEqual(await page.evaluate(()=>window.__settingsFeedback.policyFields),[['soundIntensity'],['intensity']]);
  assert.deepEqual(await sounds(),[]);
  await menuClosed();
  await sound.tap();await option('关闭').tap();
  const muted={sound:false,volume:130,vibration:true,intensity:2,document:'section-feedback'};
  // The immediate safety mute precedes the policy publication after persistence.
  assert.deepEqual(await nextPolicy(4),{...muted,revision:4});
  assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.policies[2]),{...muted,revision:3});
  await menuClosed();
  await sound.focus();
  assert.deepEqual(await input('nav-down'),[],'Turning sound off must also mute settings navigation');
  assert.equal(await active(vibration),true);
  await appearance.focus();
  assert.deepEqual(await input('confirm',undefined,true),[]);
  assert.equal(await appearance.getAttribute('aria-pressed'),'true');
  assert.equal(await page.evaluate(()=>window.__sectionFeedback.confirms.length),1,'An ordinary A still requests vibration');
  await device.focus();
  assert.deepEqual(await input('confirm'),[]);
  await page.locator('.key-feedback-settings .dd-trigger:enabled').first().waitFor();

  await fixture({latePolicyDelta:{volume:0}});
  await sound.focus();assert.deepEqual(await input('confirm'),[]);
  await option('关闭').waitFor();
  assert.deepEqual(await input('nav-down'),[]);
  assert.equal(await active(option('轻')),true);
  assert.deepEqual(await input('confirm'),[]);
  assert.deepEqual(await nextPolicy(5),{...muted,volume:0,revision:5},'The stale enable must not change the persisted off or new zero gain');
  await menuClosed();
  assert.match(await sound.textContent(),/关闭/);
  assert.match(await page.locator('.key-feedback-error').textContent({timeout:1000}),/已在别处更改/,
    'An enabled tier is not a successful enable when the committed gain is zero');
  await clear();await sound.tap();await option('轻').tap();
  assert.deepEqual(await nextPolicy(6),{...muted,sound:true,volume:70,revision:6});
  await menuClosed();
  assert.match(await sound.textContent(),/轻/);
  assert.equal(await page.locator('.key-feedback-error').count(),0);
  assert.deepEqual(await sounds(),[],'Explicit retry does not preview a sound');
  assert.deepEqual(await page.evaluate(()=>window.__settingsFeedback.policyFields),
    [['soundIntensity'],['intensity'],['sound'],['sound','soundIntensity','volume']]);
  assert.deepEqual(await page.evaluate(()=>window.__settingsFeedback.policyRequests),['sound','vibration','sound','sound','sound'],
    'Only explicit choices write; the conflict is not retried and B does not write');
  await sound.focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'),'The first valid action after enabling can play');
  assert.equal(await active(vibration),true);

  await fixture({policyReply:'mismatch'});
  await sound.tap();await option('重').tap();
  assert.match(await page.locator('.key-feedback-error').textContent({timeout:1000}),/未能保存/);
  assert.match(await sound.textContent(),/轻/);
  assert.equal(await page.evaluate(()=>window.__sectionFeedback.policies.length),6,'A wrong success receipt is not published');
  assert.deepEqual(await sounds(),expected('BasicNav'),'The rejected choice must not play a cue');
}
async function mousePolicyFeedback(page,input,expected){
  const controls=mode=>page.locator(`[data-mouse-policy="${mode}"]`);
  const off=controls('off'), auto=controls('auto'), on=controls('on');
  const mouse=page.locator('[data-touch-mouse-section="mouse"]');
  const touch=page.locator('[data-touch-mouse-section="touch"]');
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const set=reply=>page.evaluate(reply=>{window.__fixture.mousePolicyFeedback=reply;},reply);
  const counts=()=>page.evaluate(()=>window.__fixture.mousePolicyCalls??0);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.mousePolicyRelease==='function');
  const release=()=>page.evaluate(()=>window.__fixture.mousePolicyRelease());
  const ready=()=>page.locator('[data-mouse-policy="auto"]:enabled').waitFor();
  const listEntry=page.locator('[data-mouse-add="blacklist"]');
  const reads=()=>page.evaluate(()=>window.__fixture.mousePolicyReads??0);
  await ready();
  await set('accepted');
  await off.focus();
  assert.deepEqual(await input('confirm'),[],'Same settled policy is not sent');
  assert.equal(await counts(),0);
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(auto),true);
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await active(off),true);
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.deepEqual(await input('confirm'),[],'A must wait for the native policy receipt');
  await held();assert.deepEqual(await sounds(),[]);
  await release();await ready();
  assert.equal(await auto.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await clear();await off.tap();await held();assert.deepEqual(await sounds(),[]);
  await release();await ready();
  assert.equal(await off.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  for(const [reply,target] of [['denied',on],['pending',on],['superseded',on],['observed',off]]){
    await set(reply);await target.focus();assert.deepEqual(await input('confirm'),[]);
    const initialReads=await reads();
    await held().catch(error=>{throw new Error(`No mouse policy request for ${reply}`,{cause:error});});
    await release();await ready();
    assert.deepEqual(await sounds(),[],`${reply} is not a confirmation`);
    assert.equal(await reads(),initialReads,`${reply} does not start a readback`);
    if(reply==='denied'){
      assert.equal(await off.getAttribute('aria-pressed'),'true','Known refusal preserves the observed mode');
      assert.ok(await listEntry.isEnabled());
      assert.ok(await active(on),'Recoverable failure leaves the original action reachable');
    }
  }
  await set('accepted');await auto.focus();assert.deepEqual(await input('confirm',[2,2,9]),[]);
  await held();await release();await ready();
  assert.equal(await auto.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),[],'A valid operation may finish without a cue for old input');
  await on.focus();assert.deepEqual(await input('confirm'),[]);await held();
  await touch.tap();assert.equal(await touch.getAttribute('aria-pressed'),'true');
  await clear();await release();
  await page.waitForFunction(()=>window.__fixture.mousePolicyRelease===null);
  assert.deepEqual(await sounds(),[],'A retired mouse section cannot confirm');
  await mouse.tap();await ready();
  assert.equal(await on.getAttribute('aria-pressed'),'true');
  assert.equal(await counts(),8);
  await set('retained');await off.focus();assert.deepEqual(await input('confirm'),[]);
  await held();await release();await ready();
  assert.deepEqual(await sounds(),[]);
  await touch.tap();await mouse.tap();await ready();
  assert.equal(await on.getAttribute('aria-pressed'),'true','A failed but known explicit readback is usable on reentry');
  assert.ok(await listEntry.isEnabled());
  for(const reply of ['revoked','unknown','steam']){
    const previous=await page.evaluate(()=>window.__fixture.mouseModeState);
    await set(reply);await off.focus();assert.deepEqual(await input('confirm'),[]);
    await held();await release();
    await page.locator('.mouse-settings-error').filter({hasText:reply==='steam'?'Fixture Steam owns mouse mode':'Fixture refused mouse mode'}).waitFor();
    assert.ok(await off.isDisabled());
    if(reply==='steam')await listEntry.waitFor({state:'detached'});
    else assert.ok(await listEntry.isDisabled(),`${reply} keeps the visible rule list disabled`);
    assert.deepEqual(await sounds(),[],`${reply} cannot confirm or admit another action`);
    assert.deepEqual(await input('confirm'),[]);
    await page.evaluate(previous=>{window.__fixture.mouseModeState={...previous,sequence:previous.sequence+2};},previous);
    await touch.tap();await mouse.tap();await ready();
  }
  await set('accepted');await off.focus();assert.deepEqual(await input('confirm'),[]);
  await held();
  await page.evaluate(()=>{
    const cover=document.createElement('div');cover.id='mouse-policy-cover';cover.dataset.gpModal='';
    cover.style.cssText='position:fixed;inset:0;z-index:99999';cover.append(document.createElement('button'));document.body.append(cover);
  });
  await release();await ready();
  assert.equal(await off.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),[],'An otherwise successful application does not confirm through a modal');
  await page.locator('#mouse-policy-cover').evaluate(el=>el.remove());
  assert.equal(await counts(),13);
  const saveMarker=()=>page.evaluate(()=>window.__fixture.mousePolicyExpectedMode);
  const readCount=await reads();
  await set('save-conflict');await auto.focus();assert.deepEqual(await input('confirm'),[]);
  await held();await release();await ready();
  assert.equal(await saveMarker(),'off');
  assert.equal(await off.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),[],'A changed saved mode cannot confirm or overwrite');
  await set('accepted');await auto.tap();await held();await release();await ready();
  assert.equal(await saveMarker(),'on','Explicit retry consumes the conflict value, not the old runtime mode');
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await clear();await set('save-failed-off');await off.focus();assert.deepEqual(await input('confirm'),[]);
  await held();await release();await ready();
  assert.equal(await off.getAttribute('aria-pressed'),'true','Runtime Off is distinct from saving Off');
  assert.deepEqual(await sounds(),[]);
  await set('accepted');await off.tap();await held();await release();await ready();
  assert.equal(await saveMarker(),'auto','A failed release save does not impersonate a committed value');
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await clear();await set('no-saved-receipt');await on.focus();assert.deepEqual(await input('confirm'),[]);
  await held();await release();await ready();
  assert.deepEqual(await sounds(),[],'A runtime change without the matching saved receipt is silent');
  assert.equal(await reads(),readCount);
  assert.equal(await counts(),18);
}
async function mouseRuleFeedback(page,input,expected){
  const add=kind=>page.locator(`[data-mouse-add="${kind}"]`);
  const editor=page.locator('.mouse-rule-editor');
  const textbox=editor.locator('input');
  const submit=editor.getByRole('button',{name:'保存',exact:true});
  const choose=editor.getByRole('button',{name:'选择 EXE',exact:true});
  const remove=page.getByRole('button',{name:'移除 moved.exe',exact:true});
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const setup=reply=>page.evaluate(reply=>{window.__fixture.mouseRuleFeedback=reply;},reply);
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.mouseRuleRelease==='function');
  const release=()=>page.evaluate(()=>window.__fixture.mouseRuleRelease());
  const rules=()=>page.evaluate(()=>window.__fixture.mouseRules);
  const calls=()=>page.evaluate(()=>window.__fixture.mouseRuleCalls??[]);
  const active=control=>control.evaluate(el=>el===document.activeElement);
  async function open(kind,value){
    await add(kind).focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    await textbox.fill(value);
  }
  await clear();await add('blacklist').tap();await editor.waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Touch opens the same editor with one cue');
  assert.ok(await active(textbox));
  await clear();await add('blacklist').tap();await editor.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Touch collapses the editor with one cue');
  assert.ok(await active(add('blacklist')));
  await add('blacklist').focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await add('blacklist').focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await editor.count(),0);
  await clear();await add('blacklist').evaluate(el=>el.click());await editor.waitFor();
  assert.deepEqual(await sounds(),[],'Scripted opening does not confirm');
  await page.evaluate(()=>{window.__fixture.mouseKeyboardFeedback={calls:0};});
  const keyboard=editor.getByRole('button',{name:'键盘',exact:true});
  await choose.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.ok(await active(keyboard),'The real engine can reach the keyboard button');
  const keyboardHeld=()=>page.waitForFunction(()=>window.__fixture.mouseKeyboardFeedback?.release);
  const keyboardReply=launched=>page.evaluate(launched=>window.__fixture.mouseKeyboardFeedback.release(launched),launched);
  assert.deepEqual(await input('confirm'),[],'Keyboard A must wait for its launch receipt');
  await keyboardHeld();assert.ok(await keyboard.isDisabled());await keyboardReply(true);
  await keyboard.waitFor();await page.waitForFunction(()=>document.querySelector('[data-mouse-keyboard]:enabled'));
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await clear();await keyboard.tap();await keyboardHeld();await keyboardReply(false);
  await page.waitForFunction(()=>document.querySelector('[data-mouse-keyboard]:enabled'));
  assert.deepEqual(await sounds(),[],'A failed keyboard launch is silent');
  await clear();await keyboard.tap();await keyboardHeld();await add('blacklist').tap();
  await editor.waitFor({state:'detached'});await clear();await keyboardReply(true);
  await add('blacklist').tap();await editor.waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Only reopening, not the old keyboard launch, confirms');
  assert.equal(await page.evaluate(()=>window.__fixture.mouseKeyboardFeedback.calls),3);
  await add('blacklist').tap();await editor.waitFor({state:'detached'});
  assert.deepEqual(await calls(),[],'Disclosure and keyboard do not save a list');
  await page.evaluate(()=>{window.__fixture.mouseRules={blacklist:['moved.exe'],whitelist:[]};});
  // Reload through the real owner so the initial cross-list membership is visible.
  await page.locator('[data-touch-mouse-section="touch"]').tap();
  await page.locator('[data-touch-mouse-section="mouse"]').tap();
  await remove.waitFor();
  await setup('accepted');await open('whitelist','MOVED.EXE');
  await textbox.focus();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  for(let i=0;i<2&&!await active(submit);i++)assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(submit),true,'The save button is reachable by direction');
  assert.deepEqual(await input('confirm'),[],'A cannot confirm before the Native write receipt');
  await held();assert.deepEqual(await sounds(),[]);
  assert.deepEqual(await rules(),{blacklist:['moved.exe'],whitelist:[]});
  await release();await editor.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await active(add('whitelist')),true);
  assert.deepEqual(await rules(),{blacklist:[],whitelist:['moved.exe']});
  assert.deepEqual(await calls(),[{whitelist:['moved.exe'],expected:{blacklist:['moved.exe'],whitelist:[]}}]);
  // Touch remove uses the same receipt; a failed or contradictory save has no cue.
  await clear();await remove.tap();await held();assert.deepEqual(await sounds(),[]);
  await release();await remove.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.deepEqual(await rules(),{blacklist:[],whitelist:[]});
  for(const reply of ['denied','mismatch','overlap']){
    await setup(reply);await open('blacklist','other.exe');await submit.focus();
    assert.deepEqual(await input('confirm'),[]);await held();await release();
    await editor.locator('button[type="submit"]:enabled').waitFor();
    assert.deepEqual(await sounds(),[],`${reply} cannot confirm`);
    assert.deepEqual(await rules(),{blacklist:[],whitelist:[]});
    assert.deepEqual(await input('back'),expected('BasicNav'));
  }
  await setup('accepted');await open('blacklist','invalid');await submit.focus();
  assert.deepEqual(await input('confirm'),[],'Invalid draft is silent');
  assert.equal((await calls()).length,5);
  await textbox.fill('valid.exe');await submit.focus();
  assert.deepEqual(await input('confirm',[2,2,9]),[]);await held();await release();
  await editor.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),[],'Valid durable write cannot borrow a newer input stamp');
  await open('blacklist','VALID.EXE');await submit.focus();
  assert.deepEqual(await input('confirm'),[]);
  assert.equal((await calls()).length,6,'Duplicate leaves both lists unchanged and never writes');
  await choose.focus();assert.deepEqual(await input('confirm'),[],'Cancelling the picker is not a save');
  assert.equal((await calls()).length,6);
  await page.evaluate(()=>{window.__fixture.selectedBackground='C:\\Fixture\\From-Picker.EXE';});
  assert.deepEqual(await input('confirm'),[]);await held();await release();
  await editor.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'),'The picker confirms its durable write only once');
  assert.deepEqual((await calls()).at(-1),{blacklist:['valid.exe','from-picker.exe'],expected:{blacklist:['valid.exe'],whitelist:[]}});
  await open('whitelist','keyboard.exe');await clear();await textbox.press('Enter');
  await held();assert.deepEqual(await sounds(),[]);await release();
  await editor.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Implicit keyboard submit uses the same receipt');
  const base=await rules();
  await open('blacklist','conflict.exe');await submit.focus();
  assert.deepEqual(await input('confirm'),[]);await held();
  const external={blacklist:[...base.blacklist,'external.exe'],whitelist:[...base.whitelist,'opposite.exe']};
  await page.evaluate(observed=>{window.__fixture.mouseRules=observed;},external);
  const conflictCalls=(await calls()).length;
  await release();
  const conflictAlert=page.locator('.mouse-settings-error');
  await conflictAlert.or(add('blacklist').filter({hasText:'添加程序'})).first().waitFor();
  assert.deepEqual(await conflictAlert.allTextContents(),['鼠标名单已更新，本次未保存。'],JSON.stringify({base,external,latest:await rules(),request:(await calls()).at(-1)}));
  assert.deepEqual(await sounds(),[]);assert.deepEqual(await rules(),external);
  assert.equal((await calls()).length,conflictCalls,'Conflicting save must not retry automatically');
  assert.equal(await textbox.inputValue(),'conflict.exe');
  assert.ok(await active(submit),'Only the live editor recovers its original confirmation focus');
  assert.deepEqual(await input('confirm'),[]);await held();await release();
  await editor.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.deepEqual(await rules(),{...external,blacklist:[...external.blacklist,'conflict.exe']});
  assert.deepEqual((await calls()).at(-1).expected,external);
  await open('blacklist','after-leave.exe');
  await textbox.fill('after-leave.exe');await submit.focus();
  assert.deepEqual(await input('confirm'),[]);await held();
  await page.locator('[data-touch-mouse-section="touch"]').tap();await clear();await release();
  await page.waitForFunction(()=>window.__fixture.mouseRules?.blacklist.includes('after-leave.exe'));
  assert.deepEqual(await sounds(),[],'Late success may save but cannot confirm in another section');
}
async function gyroFeedback(page,input,expected){
  const open=page.getByRole('button',{name:'模拟陀螺仪',exact:true});
  const modal=page.getByRole('dialog',{name:'模拟陀螺仪',exact:true});
  const scene=modal.locator('.gyro-scene-tabs');
  const fps=scene.getByRole('button',{name:'FPS 射击'});
  const moto=scene.getByRole('button',{name:'暴力摩托'});
  const active=locator=>locator.evaluate(el=>el===document.activeElement);
  const playing=()=>modal.locator('.gyro-scene-viewport').getAttribute('data-playing');
  const tap=async (control,cue)=>{
    await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
    await control.tap();
    assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),cue?expected(cue):[]);
  };
  await open.focus();
  assert.deepEqual(await input('confirm'),expected('ShowModal'),'Opening the simulation owns the visible modal cue');
  await modal.waitFor();
  await fps.focus();
  assert.deepEqual(await input('confirm'),[],'Active tabs are no-ops');
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(moto),true);
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  assert.equal(await moto.getAttribute('aria-pressed'),'true');
  await tap(fps,'InnerTabs');
  const demo=scene.locator('button').last();
  await moto.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(demo),true);
  assert.deepEqual(await input('confirm'),expected('ToggleOn'));
  assert.equal(await demo.getAttribute('aria-pressed'),'true');
  await tap(scene.getByRole('button',{name:'停止演示'}),'ToggleOff');
  const drop=modal.locator('.gyro-simulation-editor .dd-trigger:enabled').first();
  await drop.focus();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await page.getByRole('listbox').waitFor();
  assert.deepEqual(await input('debug'),[]);
  assert.equal(await playing(),'false');
  assert.deepEqual(await input('back'),expected('DefaultOk'),'Dropdown B must not also close the simulation');
  assert.equal(await modal.count(),1);
  const play=modal.locator('[data-gyro-enter-play]');
  await modal.locator('.gyro-game-pedal').first().focus();
  assert.deepEqual(await input('confirm'),[],'A on a game pedal must not act as LT or emit a cue');
  assert.equal(await playing(),'false');
  await play.focus();
  assert.deepEqual(await input('confirm'),[],'A on the Start-only game control must not synthesize a cue');
  assert.deepEqual(await input('debug'),expected('DefaultOk'));
  assert.equal(await playing(),'true');
  for(const action of ['nav-left','confirm','debug'])assert.deepEqual(await input(action),[]);
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.equal(await playing(),'false');
  assert.equal(await active(play),true);
  assert.deepEqual(await input('back'),expected('HideModal'));
  assert.equal(await modal.count(),0);
  assert.equal(await active(open),true);
  assert.deepEqual(await input('confirm'),expected('ShowModal'));
  await modal.waitFor();
  assert.deepEqual(await input('debug',[2,2,9]),[],'Old Start does not acquire feedback in the new power scope');
  assert.equal(await playing(),'true');
  await page.evaluate(()=>window.dispatchEvent(new Event('ipc:window.blur')));
  assert.equal(await playing(),'false');
  assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),[],'Automatic stop must not emit a return cue');
  assert.deepEqual(await input('back',[2,2,9]),[],'Old B can dismiss the window without sound');
  assert.equal(await modal.count(),0);
  await tap(open,'ShowModal');
  await tap(modal.locator('.gyro-simulation-heading > button'),'HideModal');
  assert.equal(await modal.count(),0);
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;document.querySelector('.gyro-simulation-open').click();});
  await modal.waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),[]);
  assert.deepEqual(await input('back'),[],'A programmatic modal open cannot create a late closing cue');
  assert.equal(await modal.count(),0);
}
async function gyroPresetActionFeedback(page,input,expected){
  const preset=name=>page.locator('.gyro-preset-field').getByRole('button',{name,exact:true});
  const fps=preset('FPS射击');
  const racing=preset('赛车');
  const linear=page.getByRole('button',{name:'线性',exact:true});
  const velocity=page.getByRole('button',{name:'加速度',exact:true});
  const left=page.getByRole('button',{name:'左摇杆',exact:true});
  const right=page.getByRole('button',{name:'右摇杆',exact:true});
  const expand=page.locator('.gyro-integrated-page .advanced-head .expand');
  const reset=page.getByRole('button',{name:'重置此预设',exact:true});
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const writes=()=>page.evaluate(()=>window.__gyroPresetFixture.writes);
  const motion=()=>page.evaluate(()=>window.__gyroPresetFixture.last.input.gyroMotion);
  const prepare=(extra={})=>page.evaluate(extra=>Object.assign(window.__gyroPresetFixture,{armed:true,holdNext:true},extra),extra);
  const held=()=>page.waitForFunction(()=>window.__gyroPresetFixture.pending);
  const release=()=>page.evaluate(()=>window.__gyroPresetFixture.release());
  const idle=()=>page.locator('.gyro-power-btn.link:enabled').waitFor();
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const finish=async cues=>{
    await held();assert.deepEqual(await sounds(),[],'Unconfirmed settings must not announce success');
    await release();await idle();assert.deepEqual(await sounds(),cues);
  };

  await fps.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));assert.equal(await active(racing),true);
  await prepare({conflictNext:true});assert.deepEqual(await input('confirm'),[]);
  await finish(expected('DefaultOk'));
  assert.deepEqual((await writes()).map(row=>row.kind),['conflict','committed']);
  assert.equal((await motion()).activePreset,'racing');
  await racing.focus();assert.deepEqual(await input('confirm'),[],'Already saved preset is not a new action');

  await racing.focus();assert.deepEqual(await input('nav-left'),expected('BasicNav'));assert.equal(await active(fps),true);
  await prepare();assert.deepEqual(await input('confirm'),[]);
  // Selecting another preset during the held write supersedes its confirmation,
  // not the write queue. A receipt for the new request is the sole success cue.
  await held();await racing.focus();assert.deepEqual(await input('confirm'),[]);
  await release();await idle();
  await page.waitForFunction(()=>window.__gyroPresetFixture.writes.length===4);
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal((await motion()).activePreset,'racing');
  await clear();await prepare();await fps.tap();await finish(expected('DefaultOk'));

  await linear.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));assert.equal(await active(velocity),true);
  await prepare();assert.deepEqual(await input('confirm'),[]);await finish(expected('DefaultOk'));
  assert.equal((await motion()).velocityMode,'velocity');
  await right.focus();assert.deepEqual(await input('nav-left'),expected('BasicNav'));assert.equal(await active(left),true);
  await prepare();assert.deepEqual(await input('confirm',[2,2,9]),[]);await finish([]);
  assert.equal((await motion()).outputStick,'left');
  await clear();await prepare();await right.tap();await finish(expected('DefaultOk'));
  assert.equal((await motion()).outputStick,'right');

  await expand.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await page.locator('.gyro-integrated-page button[data-gp-row="27"]').focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));assert.equal(await active(reset),true);
  const racingBefore=(await motion()).presets.racing;
  await prepare();assert.deepEqual(await input('confirm'),[]);await finish(expected('DefaultOk'));
  assert.equal((await motion()).presets.fps.velocityMode,'default');
  assert.deepEqual((await motion()).presets.racing,racingBefore,'Reset must preserve the other preset');
  const count=(await writes()).length;
  await reset.focus();assert.deepEqual(await input('confirm'),[]);
  await expand.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal((await writes()).length,count);
  await page.evaluate(()=>{window.__gyroPresetFixture.writes.length=0;});
}
async function gyroDropdownFeedback(page,input,expected){
  const trigger=(row,col=0)=>page.locator(`.gyro-integrated-page .dd-trigger[data-gp-row="${row}"][data-gp-col="${col}"]`);
  const option=name=>page.getByRole('listbox').getByRole('option',{name});
  const expand=page.locator('.gyro-integrated-page .advanced-head .expand');
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const writes=()=>page.evaluate(()=>window.__gyroPresetFixture.writes.length);
  const initialWrites=await writes();
  const choose=async({control, name, direction, before, verify, stamp})=>{
    await control.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    const item=option(name);
    if(before){
      assert.equal(await active(option(before)),true);
      assert.deepEqual(await input(direction),expected('BasicNav'));
      assert.equal(await active(item),true);
    }
    await page.evaluate(()=>{window.__gyroPresetFixture.holdNext=true;});
    if(before) assert.deepEqual(await input('confirm',stamp),[]);
    else {await clear();await item.tap();}
    await page.waitForFunction(()=>window.__gyroPresetFixture.pending);
    assert.deepEqual(await sounds(),[]);
    await page.evaluate(()=>window.__gyroPresetFixture.release());
    await control.waitFor();
    await page.locator('.gyro-power-btn.link:enabled').waitFor();
    assert.deepEqual(await sounds(),stamp?[]:expected('DefaultOk'));
    const motion=await page.evaluate(()=>window.__gyroPresetFixture.last.input.gyroMotion);
    verify(motion);
  };
  const mode=trigger(3);
  await mode.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('back'),expected('DefaultOk'));
  assert.equal(await active(mode),true);
  assert.equal(await writes(),initialWrites);
  await choose({control:mode,before:'按住触发',name:'按住抑制',direction:'nav-down',verify:motion=>{
    assert.equal(motion.motionMode,'on');assert.equal(motion.motionTrigger,'LT');assert.equal(motion.presets.fps.motionMode,'suppress');
  }});
  await mode.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));assert.equal(await active(trigger(3,1)),true);
  await choose({control:trigger(3,1),before:'LT',name:'RT',direction:'nav-up',verify:motion=>assert.equal(motion.motionTrigger,'RT'),stamp:[2,2,9]});
  await choose({control:trigger(3,2),name:'RB',verify:motion=>assert.equal(motion.aimingSightsTrigger,'RB')});
  await choose({control:trigger(3,2),name:'无',verify:motion=>assert.equal(motion.aimingSightsTrigger,null)});
  const inputMode=trigger(5);
  await choose({control:inputMode,name:/玩家空间/,verify:motion=>assert.equal(motion.motionInput,'player-space')});
  await choose({control:inputMode,name:/本地空间/,verify:motion=>assert.equal(motion.motionInput,'local-space')});
  await expand.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await choose({control:trigger(23),name:/横轴/,verify:motion=>assert.equal(motion.steeringAxis,'yaw')});
  await choose({control:trigger(27),name:'十字',verify:motion=>assert.equal(motion.outputShape,'cross')});
  const count=await writes();
  await trigger(27).focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('confirm'),[],'Selecting the same option closes without a success cue or a write');
  await expand.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await writes(),count);
  await page.evaluate(()=>{window.__gyroPresetFixture.writes.length=0;});
}
async function gyroCommandFeedback(page,input,expected){
  const start=page.locator('.gyro-integrated-page .calib-btn[data-gp-row="16"]');
  const probe=page.locator('.gyro-integrated-page .calib-btn[data-gp-row="17"]');
  const expand=page.locator('.gyro-integrated-page .advanced-head .expand');
  const prepare=(cmd,response)=>page.evaluate(({cmd,response})=>{
    const fixture=window.__gyroCommandFixture;
    fixture.armed=true;fixture.holdNext=true;fixture.responses[cmd]=response;
  },{cmd,response});
  const release=()=>page.evaluate(()=>window.__gyroCommandFixture.release());
  const held=()=>page.waitForFunction(()=>typeof window.__gyroCommandFixture.release==='function');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=()=>page.evaluate(()=>window.__gyroCommandFixture.calls.slice());
  const ready=async control=>page.waitForFunction(row=>document.querySelector(`.calib-btn[data-gp-row="${row}"]`)?.disabled===false,await control.getAttribute('data-gp-row'));
  await page.getByRole('switch',{name:'自动校准',exact:true}).focus();
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await start.evaluate(el=>el===document.activeElement),true);
  await prepare('gyro.calibrate',{ok:true,provider:'controller',requestId:41});
  assert.deepEqual(await input('confirm'),[]);await held();
  assert.equal(await start.isEnabled(),false,'Second start is disabled while its original receipt is pending');
  await start.evaluate(el=>el.click());assert.deepEqual(await calls(),['gyro.calibrate']);
  await page.evaluate(()=>window.__emitNativeEvent('gyro.calibrate.result',{ok:true,saved:true,provider:'controller',requestId:40,powerScope:[3,2,10],powerPublicationRevision:10}));
  assert.deepEqual(await sounds(),[]);
  await release();await page.getByRole('button',{name:'校准中',exact:true}).waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await page.evaluate(()=>window.__emitNativeEvent('gyro.calibrate.result',{ok:true,saved:true,provider:'controller',requestId:41,confidence:1,powerScope:[3,2,10],powerPublicationRevision:10}));
  await page.getByRole('button',{name:'开始校准',exact:true}).waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'A completion event must not replay the start cue');

  await prepare('gyro.calibrate',{ok:true,provider:'controller',requestId:0});
  await clear();await start.tap();await held();await release();await ready(start);
  assert.deepEqual(await sounds(),[]);
  await prepare('gyro.calibrate',{ok:false,reason:'in-progress'});
  await start.focus();assert.deepEqual(await input('confirm'),[]);await held();await release();await ready(start);
  assert.deepEqual(await sounds(),[]);

  const request={ok:true,requestId:14};
  await page.evaluate(()=>{window.__gyroCommandFixture.responses['gyro.windowsSourceProbe.get']={busy:false,lastObservation:{requestId:14},currentPairEvidence:[{parts:[{kind:'gyro',rawSourceCurrent:true}]}]};});
  await start.focus();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await probe.evaluate(el=>el===document.activeElement),true);
  await prepare('gyro.windowsSourceProbe.start',request);
  assert.deepEqual(await input('confirm'),[]);await held();assert.deepEqual(await sounds(),[]);
  await release();await page.getByText(/已检测到 1 路角速度/).waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'));

  await prepare('gyro.windowsSourceProbe.start',{ok:false,reason:'source-not-active'});
  await clear();await probe.tap();await held();await release();await ready(probe);
  assert.deepEqual(await sounds(),[]);
  await prepare('gyro.windowsSourceProbe.start',request);
  await probe.focus();assert.deepEqual(await input('confirm',[2,2,9]),[]);await held();await release();await ready(probe);
  assert.deepEqual(await sounds(),[],'A request triggered by an old power receipt cannot borrow a cue');
  await prepare('gyro.windowsSourceProbe.start',request);
  await probe.focus();assert.deepEqual(await input('confirm'),[]);await held();
  const getCount=(await calls()).filter(cmd=>cmd==='gyro.windowsSourceProbe.get').length;
  await expand.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));await clear();
  await release();
  await page.waitForFunction(count=>window.__gyroCommandFixture.calls.filter(cmd=>cmd==='gyro.windowsSourceProbe.get').length===count+1,getCount);
  assert.deepEqual(await sounds(),[]);
  await expand.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await ready(probe);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Only the expand command may sound after closing the diagnostic section');
}
async function gyroCalibrationPowerFeedback(page){
  const start=page.locator('.gyro-integrated-page .calib-btn[data-gp-row="16"]');
  await page.locator('.gyro-integrated-page .advanced-head .expand').tap();
  await start.and(page.locator(':enabled')).waitFor();
  await page.evaluate(()=>{
    Object.assign(window.__gyroCommandFixture,{armed:true,holdNext:true,responses:{'gyro.calibrate':{ok:true,provider:'controller',requestId:41}}});
    window.__sectionFeedback.sounds.length=0;
  });
  await start.tap();
  await page.waitForFunction(()=>typeof window.__gyroCommandFixture.release==='function');
  const power=async ready=>{
    await page.evaluate(ready=>{
      const sequence=ready?12:11;
      const state={...window.__uiPowerFixture.state,phase:ready?'ready':'suspended',generation:4,suspendSerial:3,
        observedNotificationSequence:sequence,publicationRevision:sequence,hardwareWritesAllowed:ready,inputReady:ready};
      window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
    },ready);
    await page.waitForFunction(ready=>ready?window.__sectionFeedback.scope()?.[2]===12:window.__sectionFeedback.scope()===null,ready);
  };
  await power(false);await power(true);
  await page.evaluate(()=>{
    window.__gyroCommandFixture.release();
    window.__gyroCommandFixture.responses['gyro.calibrate']={ok:true,provider:'windows',requestId:42};
  });
  await start.and(page.locator(':enabled')).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),[]);
  await start.tap();
  await page.getByRole('button',{name:'校准中',exact:true}).waitFor();
  await page.evaluate(()=>window.__emitNativeEvent('gyro.calibrate.result',{ok:true,saved:true,provider:'windows',requestId:42,powerScope:[3,2,10],powerPublicationRevision:10}));
  assert.equal(await start.isEnabled(),false,'Even a matching ID cannot adopt an older publication');
  await page.evaluate(()=>window.__emitNativeEvent('gyro.calibrate.result',{ok:true,saved:true,provider:'controller',requestId:42,powerScope:[4,3,12],powerPublicationRevision:12}));
  assert.equal(await start.isEnabled(),false,'A result from the wrong provider cannot complete this request');
  await page.evaluate(()=>window.__emitNativeEvent('gyro.calibrate.result',{ok:true,saved:true,provider:'windows',requestId:42,powerScope:[4,3,12],powerPublicationRevision:12,confidence:1}));
  await start.and(page.locator(':enabled')).waitFor();
}
async function gyroAdvancedDisclosureFeedback(page,input,expected){
  const expand=page.locator('.gyro-integrated-page .advanced-head .expand');
  const start=page.locator('.gyro-integrated-page .calib-btn[data-gp-row="16"]');
  const auto=page.getByRole('switch',{name:'自动校准',exact:true});
  const active=locator=>locator.evaluate(el=>el===document.activeElement);
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const requests=()=>page.evaluate(()=>({writes:window.__gyroPresetFixture.writes.length,
    commands:window.__gyroCommandFixture.calls.length}));
  const before=await requests();
  await start.focus();
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));
  assert.equal(await active(expand),true);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await expand.getAttribute('aria-expanded'),'false');
  assert.equal(await start.count(),0);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await expand.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.ok(await active(start)||await active(auto),'Down from the disclosure must enter its calibration row');
  await clear();await expand.tap();
  assert.equal(await expand.getAttribute('aria-expanded'),'false');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Touch collapse must match A');
  await clear();await expand.tap();
  assert.equal(await expand.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Touch expansion must match A');
  await expand.focus();
  assert.deepEqual(await input('confirm',[2,2,9]),[],'An old A cannot claim the new power scope');
  assert.equal(await expand.getAttribute('aria-expanded'),'false');
  await expand.evaluate(el=>el.click());
  assert.equal(await expand.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await sounds(),[],'A programmatic expansion must not play a cue');
  assert.deepEqual(await requests(),before,'Disclosure must not write settings or run a diagnostic');
}
async function gyroRangeFeedback(page,input,expected){
  const expand=page.locator('.gyro-integrated-page .advanced-head .expand');
  await page.locator('.gyro-power-btn.link:enabled').waitFor();
  await page.evaluate(()=>{window.__gyroPresetFixture.armed=true;});
  await expand.tap();
  const x=page.getByRole('slider',{name:'水平',exact:true});
  const y=page.getByRole('slider',{name:'垂直',exact:true});
  const value=async()=>Number(await x.inputValue());
  const writes=()=>page.evaluate(()=>window.__gyroPresetFixture.writes.map(row=>row.kind));
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const start=async()=>{
    await y.focus();
    assert.deepEqual(await input('nav-up'),expected('BasicNav'));
    assert.equal(await x.evaluate(el=>el===document.activeElement),true);
    assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    const before=await value();
    assert.deepEqual(await input('nav-right'),expected('SliderUp'));
    assert.ok(await value()>before);
  };
  const idle=()=>page.locator('.gyro-power-btn.link:enabled').waitFor();
  const delayedInput=()=>x.evaluate(el=>{
    el.value='2.8';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
  });

  const base=await value();
  await start();
  assert.deepEqual(await input('back'),[]);
  assert.equal(await value(),base,'B restores the value instead of saving the direction preview');
  await delayedInput();assert.equal(await value(),base);
  // Wait beyond the existing write debounce; an immediate zero is not proof of cancellation.
  await page.waitForTimeout(3200);
  assert.deepEqual(await writes(),[]);

  await start();
  const committed=await value();
  assert.deepEqual(await writes(),[]);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await page.waitForFunction(()=>window.__gyroPresetFixture.writes.length===1);await idle();
  assert.deepEqual(await writes(),['committed']);
  assert.equal(await page.evaluate(()=>window.__gyroPresetFixture.last.input.gyroMotion.motionSensitivityX),committed);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'The save receipt must not replay the edit confirmation');

  await clear();await x.scrollIntoViewIfNeeded();
  const bounds=await x.boundingBox();assert.ok(bounds);
  await page.touchscreen.tap(bounds.x+bounds.width*.25,bounds.y+bounds.height/2);
  const touched=await value();assert.ok(touched<committed);
  assert.deepEqual(await sounds(),expected('SliderDown'));
  await page.waitForFunction(()=>window.__gyroPresetFixture.writes.length===2);await idle();
  assert.equal(await page.evaluate(()=>window.__gyroPresetFixture.last.input.gyroMotion.motionSensitivityX),touched);
  assert.deepEqual(await sounds(),expected('SliderDown'));

  await start();await clear();
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('ipc:window.hidden'));
    window.dispatchEvent(new Event('ipc:window.shown'));
  });
  assert.equal(await value(),touched);await delayedInput();assert.equal(await value(),touched);
  assert.deepEqual(await sounds(),[]);

  await start();
  await page.evaluate(()=>Object.assign(window.__gyroPresetFixture,{conflictNext:true,conflictSwitch:'motionSensitivityX'}));
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await page.getByText(/被其他操作更改/).waitFor();await idle();
  assert.deepEqual(await writes(),['committed','committed','conflict']);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Conflict neither retries the changed field nor plays an accepted-write cue');

  const beforePower=await value();
  assert.notEqual(beforePower,touched,'A rejected write leaves a local draft before the power transition');
  await start();await clear();
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:4,observedNotificationSequence:11,publicationRevision:11};
    window.__uiPowerFixture.state=state;
    window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  await page.waitForFunction(expected=>window.__gyroSettingsAudit.loaded&&
    Number(document.querySelector('input[type="range"][aria-label="水平"]')?.value)===expected,touched);
  assert.equal(await value(),touched,'New Ready reloads the confirmed preset rather than the rejected draft');
  await delayedInput();assert.equal(await value(),touched);
  assert.deepEqual(await sounds(),[]);
  await page.waitForTimeout(3200);
  assert.deepEqual(await writes(),['committed','committed','conflict']);
}
async function gyroSwitchFeedback(page,input,expected){
  const powerButton=page.locator('.gyro-power-btn:not(.link)');
  const link=page.locator('.gyro-power-btn.link');
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const prepare=(extra={})=>page.evaluate(extra=>Object.assign(window.__gyroPresetFixture,{armed:true,holdNext:true},extra),extra);
  const held=()=>page.waitForFunction(()=>window.__gyroPresetFixture.pending);
  const release=()=>page.evaluate(()=>window.__gyroPresetFixture.release());
  const idle=()=>page.locator('.gyro-power-btn.link:enabled').waitFor();
  const trace=()=>page.evaluate(()=>window.__gyroPresetFixture.writes.map(row=>row.kind));
  await powerButton.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await link.evaluate(el=>el===document.activeElement),true);
  await prepare();
  assert.deepEqual(await input('confirm'),[],'Draft link change must not announce the write');
  await held();assert.deepEqual(await sounds(),[]);
  await release();await idle();
  assert.deepEqual(await sounds(),expected('ToggleOff'));
  assert.deepEqual(await trace(),['committed']);

  await clear();await prepare();await link.tap();
  await held();assert.deepEqual(await sounds(),[]);
  await release();await idle();
  assert.deepEqual(await sounds(),expected('ToggleOn'));

  const expand=page.locator('.gyro-integrated-page .advanced-head .expand');
  await expand.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  const startCalibration=page.getByRole('button',{name:'开始校准',exact:true});
  const auto=page.getByRole('switch',{name:'自动校准',exact:true});
  await startCalibration.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await auto.evaluate(el=>el===document.activeElement),true);
  await prepare();assert.deepEqual(await input('confirm'),[]);
  await held();await release();await idle();
  assert.deepEqual(await sounds(),expected('ToggleOff'));

  // A queued input from an old power scope may operate, but must not borrow sound eligibility.
  await auto.focus();await prepare();assert.deepEqual(await input('confirm',[2,2,9]),[]);
  await held();await release();await idle();
  assert.deepEqual(await sounds(),[]);
  assert.equal(await auto.getAttribute('aria-checked'),'true');

  const horizontal=page.getByRole('switch',{name:'水平反转',exact:true});
  const vertical=page.getByRole('switch',{name:'垂直反转',exact:true});
  await horizontal.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await vertical.evaluate(el=>el===document.activeElement),true);
  await prepare();assert.deepEqual(await input('confirm'),[]);
  await held();assert.deepEqual(await sounds(),[]);await release();await idle();
  assert.deepEqual(await sounds(),expected('ToggleOn'));
  await clear();await prepare();await horizontal.tap();
  await held();assert.deepEqual(await sounds(),[]);await release();await idle();
  assert.deepEqual(await sounds(),expected('ToggleOn'));
  assert.equal(await horizontal.getAttribute('aria-checked'),'true');
  assert.equal(await vertical.getAttribute('aria-checked'),'true');

  await powerButton.focus();await prepare();assert.deepEqual(await input('confirm'),[]);
  await held();assert.deepEqual(await sounds(),[]);await release();await idle();
  assert.deepEqual(await sounds(),expected('ToggleOff'));
  assert.equal(await powerButton.getAttribute('aria-pressed'),'false');

  await link.focus();await prepare({conflictNext:true,conflictSwitch:'virtualPadLink',holdNext:false});
  assert.deepEqual(await input('confirm'),[]);
  await page.getByText(/被其他操作更改/).waitFor();
  assert.deepEqual(await trace(),[...Array(7).fill('committed'),'conflict']);
  assert.deepEqual(await sounds(),[],'Write conflict must not become a successful retry or play a cue');
}
async function gyroSavePowerFeedback(page){
  const link=page.locator('.gyro-power-btn.link');
  const horizontal=page.getByRole('switch',{name:'水平反转',exact:true});
  const trace=()=>page.evaluate(()=>({writes:window.__gyroPresetFixture.writes,clears:window.__gyroPresetFixture.clears,sounds:window.__sectionFeedback.sounds}));
  const power=async(ready,sequence)=>{
    await page.evaluate(({ready,sequence})=>{
      const state={...window.__uiPowerFixture.state,phase:ready?'ready':'suspended',generation:sequence<13?4:5,
        suspendSerial:sequence<13?3:4,observedNotificationSequence:sequence,publicationRevision:sequence,
        hardwareWritesAllowed:ready,inputReady:ready};
      window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
    },{ready,sequence});
    await page.waitForFunction(({ready,sequence})=>ready?window.__sectionFeedback.scope()?.[2]===sequence:window.__sectionFeedback.scope()===null,{ready,sequence});
  };
  await link.and(page.locator(':enabled')).waitFor();
  await page.locator('.gyro-integrated-page .advanced-head .expand').tap();
  await horizontal.and(page.locator(':enabled')).waitFor();
  const baseline=await horizontal.getAttribute('aria-checked');
  await page.evaluate(()=>{window.__gyroPresetFixture.armed=true;window.__sectionFeedback.sounds.length=0;});
  await horizontal.tap();assert.notEqual(await horizontal.getAttribute('aria-checked'),baseline);
  await power(false,11);await power(true,12);
  await horizontal.and(page.locator(`[aria-checked="${baseline}"]`)).waitFor();
  await page.waitForTimeout(3150);
  assert.deepEqual(await trace(),{writes:[],clears:[],sounds:[]},'Retired debounce must not write after Ready');

  await page.evaluate(()=>{window.__gyroPresetFixture.holdAfterCommit=true;});
  await link.tap();
  await page.waitForFunction(()=>window.__gyroPresetFixture.pending);
  assert.deepEqual((await trace()).writes.map(row=>[row.scope,row.publication]),[[[4,3,12],12]]);
  await power(false,13);await power(true,14);
  await page.evaluate(()=>window.__gyroPresetFixture.release());
  await link.and(page.locator(':enabled')).waitFor();
  assert.deepEqual((await trace()).clears,[]);assert.deepEqual((await trace()).sounds,[]);

  await link.tap();
  await page.waitForFunction(()=>window.__gyroPresetFixture.clears.length===1);
  const result=await trace();
  assert.deepEqual(result.writes.map(row=>[row.scope,row.publication]),[[[4,3,12],12],[[5,4,14],14]]);
  assert.deepEqual(result.clears,[{powerScope:[5,4,14],powerPublicationRevision:14}]);
}
async function performanceChoicesFeedback(page,input,expected){
  const menu=page.locator('[role=listbox]:not([inert])');
  const manual=page.getByRole('button',{name:'手动模式',exact:true});
  const auto=page.getByRole('button',{name:'自动模式',exact:true});
  const dc=page.getByRole('button',{name:'电池模式',exact:false});
  const tdp=page.getByRole('slider',{name:'TDP',exact:true});
  const ceiling=page.getByRole('button',{name:'最大 TDP',exact:true});
  const fps=page.getByRole('button',{name:'帧率上限',exact:true});
  const core=page.getByRole('button',{name:'低于分界的核心方案',exact:true});
  const lowPower=page.locator('.power-schemes').getByRole('button',{name:'节能',exact:true});
  const read=()=>page.evaluate(()=>({controls:window.__fixture.controls,frames:window.__fixture.frames,writes:window.__fixture.writes}));
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const hold=async(reply='ok')=>page.evaluate(reply=>{
    window.__fixture.holdPerformanceWrite=true;window.__fixture.performanceWriteReply=reply;
    delete window.__fixture.resumePerformanceWrite;
  },reply);
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.resumePerformanceWrite==='function');
  const release=()=>page.evaluate(()=>{window.__fixture.holdPerformanceWrite=false;window.__fixture.resumePerformanceWrite();});
  const focus=el=>el.evaluate(node=>node===document.activeElement);
  const open=async el=>{
    await el.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));await menu.waitFor();
  };
  await tdp.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await focus(ceiling),true);
  await open(ceiling);
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  const changed=Number((await menu.locator('[data-hl=true]').textContent()).match(/\d+/)[0]);
  const initial=await read(), before=await ceiling.innerText();
  await hold();
  const sent=await input('confirm');await held();
  assert.deepEqual(sent,[],'TDP selection cannot play before the matching setting receipt');
  assert.equal(await ceiling.innerText(),before);
  assert.equal(await tdp.isEnabled(),false,'Slider cannot enter a discrete selection write');
  assert.deepEqual(await read(),initial);
  await release();
  await ceiling.filter({hasText:`最大 ${changed} W`}).waitFor();
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  const saved=await read();
  assert.equal(saved.controls.ac.tdp,changed);
  assert.deepEqual(saved.controls.dc,initial.controls.dc,'AC write cannot reach the DC bank');
  assert.equal(saved.writes.length,initial.writes.length+1);
  await open(ceiling);assert.deepEqual(await input('confirm'),[],'Selecting the current option is silent');
  assert.deepEqual(await read(),saved);
  await open(ceiling);assert.deepEqual(await input('back'),expected('DefaultOk'));
  assert.equal(await focus(ceiling),true);
  assert.deepEqual(await read(),saved);

  for(const reply of ['reject','mismatch']){
    await open(fps);
    await hold(reply);await clear();
    await menu.locator('[role=option][aria-selected=false]').first().tap();
    await held();assert.deepEqual(await sounds(),[]);
    await release();
    await page.locator('[data-performance-status]').filter({hasText:/写入失败|回读不一致/}).waitFor();
    assert.deepEqual(await read(),saved);
    assert.deepEqual(await sounds(),[]);
  }
  await page.evaluate(()=>{window.__fixture.performanceWriteReply='ok';});
  await open(fps);await hold();await clear();
  await menu.getByRole('option',{name:'关闭锁帧',exact:true}).tap();
  await held();assert.deepEqual(await sounds(),[]);
  await release();await fps.filter({hasText:'关闭锁帧'}).waitFor();
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  const unlocked=await read();
  assert.deepEqual(unlocked.frames.ac,{fps:0,ceiling:0,lastFps:saved.frames.ac.fps});
  assert.deepEqual(unlocked.frames.dc,saved.frames.dc);
  assert.equal(unlocked.writes.length,saved.writes.length+1);

  await dc.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  assert.equal(await dc.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await input('confirm'),[]);

  await open(core);
  await clear();await menu.locator('[role=option][aria-selected=false]').first().tap();
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  const afterCore=await read();
  assert.notEqual(afterCore.controls.dc.auto.coreLow,saved.controls.dc.auto.coreLow);
  assert.deepEqual(afterCore.controls.ac,saved.controls.ac);
  assert.deepEqual(afterCore.frames,unlocked.frames,'A core write cannot overwrite the confirmed frame rates');
  await manual.focus();await hold();assert.deepEqual(await input('confirm'),[]);await held();
  assert.equal((await read()).controls.dc.mode,'auto');
  await release();await lowPower.waitFor();
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
  assert.deepEqual(await sounds(),expected('InnerTabs'));
  const manualCore=page.getByRole('button',{name:'大小核心',exact:true});
  await open(manualCore);await hold();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.deepEqual(await input('confirm'),[]);await held();
  await release();await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.notEqual((await read()).controls.dc.manual.coreMode,afterCore.controls.dc.manual.coreMode);

  await lowPower.focus();await hold();assert.deepEqual(await input('confirm'),[]);await held();
  assert.equal(await lowPower.getAttribute('aria-pressed'),'false');
  await release();await page.waitForFunction(()=>window.__fixture.powerSchemes?.dc==='besteff');
  await page.waitForFunction(()=>document.querySelector('.power-schemes button[aria-pressed=true]:enabled')?.textContent.trim()==='节能');
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await lowPower.focus();assert.deepEqual(await input('confirm'),[]);
  await auto.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));

  const addCover=()=>page.evaluate(()=>{
    const cover=document.createElement('div');cover.id='performance-mode-cover';cover.dataset.gpModal='';
    cover.style.cssText='position:fixed;inset:0;z-index:99999';
    cover.append(document.createElement('button'));document.body.append(cover);
  });
  const removeCover=()=>page.locator('#performance-mode-cover').evaluate(el=>el.remove());
  await page.waitForFunction(()=>document.querySelector('.control-modes button[aria-pressed=true]:enabled')?.textContent==='自动模式');
  const beforeCover=await read();
  for(const key of [manual,auto]){
    await key.focus();await addCover();
    assert.deepEqual(await input('confirm'),[]);
    await key.press('Space');
    await page.evaluate(()=>new Promise(requestAnimationFrame));
    assert.deepEqual(await read(),beforeCover,'A covered mode cannot change or resume the schedule');
    assert.deepEqual(await sounds(),[]);
    await removeCover();
  }

  await auto.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await focus(manual),true);
  await hold();assert.deepEqual(await input('confirm'),[]);await held();
  await addCover();await release();
  await page.waitForFunction(()=>document.querySelector('.control-modes button[aria-pressed=true]:enabled')?.textContent==='手动模式');
  const acceptedCovered=await read();
  assert.equal(acceptedCovered.controls.dc.mode,'manual');
  assert.equal(acceptedCovered.writes.length,beforeCover.writes.length+1);
  assert.deepEqual(acceptedCovered.controls.ac,beforeCover.controls.ac);
  assert.deepEqual(await sounds(),[],'A formerly valid write can finish under a cover without a late title cue');
  await removeCover();
  await clear();await auto.tap();
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
  assert.deepEqual(await sounds(),expected('InnerTabs'));
  assert.equal((await read()).writes.length,acceptedCovered.writes.length+1);
}
async function performanceChoiceConflicts(page,input,expected){
  const menu=page.locator('[role=listbox]:not([inert])');
  const fps=page.getByRole('button',{name:'帧率上限',exact:true});
  const read=()=>page.evaluate(()=>structuredClone({frames:window.__fixture.frames,writes:window.__fixture.writes}));
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const openAndSelect=async (hold, label)=>{
    await fps.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    await page.evaluate(hold=>{const f=window.__fixture;f[`holdPerformance${hold}`]=true;delete f[`resumePerformance${hold}`];window.__sectionFeedback.sounds.length=0;},hold);
    await menu.getByRole('option',{name:label,exact:true}).tap();
    await page.waitForFunction(hold=>typeof window.__fixture[`resumePerformance${hold}`]==='function',hold);
    assert.deepEqual(await sounds(),[]);
  };
  const release=hold=>page.evaluate(hold=>{
    const f=window.__fixture;f[`holdPerformance${hold}`]=false;f[`resumePerformance${hold}`]();
  },hold);
  const mutate=change=>page.evaluate(change=>{
    const f=window.__fixture;
    if(change==='game')f.game={...f.game,pid:f.game.pid+1,processCreated:'100078'};
    if(change==='supply')f.side=f.side==='ac'?'dc':'ac';
    if(change==='config')f.performanceGeneration=(f.performanceGeneration??1)+1;
    for(const notify of f.listeners)notify();
  },change);
  const initial=await read();
  for(const change of ['game','supply','config']){
    await openAndSelect('Write','15 FPS');
    await mutate(change);
    await release('Write');
    await fps.locator('visible=true').waitFor();
    await page.waitForFunction(()=>document.querySelector('button[aria-label="帧率上限"]:enabled'));
    assert.deepEqual(await read(),initial,`A ${change} change prevents a queued selection from writing`);
    assert.deepEqual(await sounds(),[]);
  }
  for(const [condition,label,watts] of [['cover','15 FPS',15],['mute','30 FPS',30],['leave','45 FPS',45]]){
    await openAndSelect('Receipt',label);
    assert.equal((await read()).frames.dc.fps,watts,'The accepted write precedes the delayed reply');
    if(condition==='cover')await page.evaluate(()=>{
      const cover=document.createElement('div');cover.id='performance-choice-cover';cover.dataset.gpModal='covered';
      cover.style.cssText='position:fixed;inset:0;z-index:9999';document.body.append(cover);
    });
    if(condition==='mute')await page.evaluate(()=>{window.__sectionFeedback.setSound(false);window.__sectionFeedback.setSound(true);});
    if(condition==='leave')await page.evaluate(()=>window.__unmount());
    await release('Receipt');
    if(condition==='leave')await fps.waitFor({state:'detached'});
    else await fps.filter({hasText:label}).waitFor();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.deepEqual(await sounds(),[],`A choice cannot replay after ${condition}`);
    if(condition==='cover')await page.evaluate(()=>document.getElementById('performance-choice-cover').remove());
  }
  const final=await read();
  assert.deepEqual(final.frames.ac,initial.frames.ac);
  assert.equal(final.writes.length,initial.writes.length+3);
}
async function settingsCcdFeedback(page,input,expected){
  const device=page.locator('[data-settings-section="device"]'),appearance=page.locator('[data-settings-section="appearance"]');
  const card=page.locator('[data-cpu-setting="ccd"]'),range=card.getByRole('button',{name:'CCD 调度范围'});
  const apply=card.locator('[data-cpu-apply="ccd"]'),cancel=card.getByRole('button',{name:'取消',exact:true});
  const status=card.getByRole('status');
  const state=patch=>page.evaluate(patch=>Object.assign(window.__fixture.ccdFeedback,patch),patch);
  const writes=()=>page.evaluate(()=>window.__fixture.ccdFeedback.writes.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.ccdFeedback.release==='function');
  const release=()=>page.evaluate(()=>{const f=window.__fixture.ccdFeedback;f.hold=false;const done=f.release;delete f.release;done();});
  const focused=control=>control.evaluate(el=>el===document.activeElement);
  const choose=async(mode)=>{
    await range.tap();await clear();await page.getByRole('option',{name:new RegExp('CCD · '+mode)}).tap();
    await page.getByRole('listbox').waitFor({state:'hidden'});
  };
  const reachApply=async()=>{
    await range.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));
    assert.ok(await focused(apply));
  };
  await device.tap();await card.waitFor();
  await choose(1);await reachApply();await state({hold:true,reply:'pending'});
  assert.deepEqual(await input('confirm'),[],'A must wait for the CCD receipt');
  await held();assert.ok(await apply.isDisabled());
  await apply.evaluate(el=>el.dispatchEvent(new MouseEvent('click',{bubbles:true})));
  assert.deepEqual(await writes(),[1]);
  await release();await status.filter({hasText:'首轮目标尚未全部确认'}).waitFor();assert.deepEqual(await sounds(),[]);
  await state({reply:'applied'});await clear();await apply.tap();
  await status.filter({hasText:'首轮目标已回读'}).waitFor();assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.ok(await apply.isDisabled());assert.deepEqual(await writes(),[1,1]);

  await choose(1);assert.deepEqual(await sounds(),[]);
  await choose(2);assert.deepEqual(await sounds(),expected('DefaultOk'));
  await reachApply();assert.deepEqual(await input('nav-right'),expected('BasicNav'));assert.ok(await focused(cancel));
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));assert.match(await range.innerText(),/CCD · 1/);
  await choose(2);await clear();await cancel.tap();assert.deepEqual(await sounds(),expected('DefaultOk'));
  await choose(2);await range.focus();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await page.getByRole('listbox').waitFor({state:'visible'});
  assert.deepEqual(await input('back'),expected('DefaultOk'));
  await page.getByRole('listbox').waitFor({state:'hidden'});
  assert.match(await range.innerText(),/CCD · 2/,'The first B belongs to the open dropdown');
  await cancel.focus();assert.ok(await focused(cancel));
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.ok(await focused(range),'CCD must handle a dirty B before the parent section');
  assert.match(await range.innerText(),/CCD · 1/);
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.ok(await focused(device),'The next B returns to the section');
  assert.ok(await cancel.isDisabled());assert.deepEqual(await writes(),[1,1]);

  for(const [kind,reply] of [['rejected','reject'],['mismatched','applied'],['covered','applied'],['dropdown','applied'],['stale','applied'],['inactive','applied'],['success','applied']]){
    await appearance.tap();await card.waitFor({state:'detached'});
    await state({mode:1,hold:true,reply,receiptMode:kind==='mismatched'?1:undefined});
    await device.tap();await card.waitFor();await choose(2);await reachApply();
    assert.deepEqual(await input('confirm',kind==='stale'?[2,2,9]:undefined),[]);
    await held();
    if(kind==='covered')await page.evaluate(()=>{
      const overlay=document.createElement('div');overlay.id='ccd-feedback-cover';overlay.dataset.gpModal='';
      overlay.style.cssText='position:fixed;inset:0;z-index:99999';overlay.append(document.createElement('button'));document.body.append(overlay);
    });
    const soundLevel=page.getByRole('button',{name:'声音强度'});
    if(kind==='dropdown'){
      await soundLevel.tap();await page.getByRole('listbox').waitFor({state:'visible'});await clear();
    }
    if(kind==='inactive'){await appearance.tap();await card.waitFor({state:'detached'});await clear();}
    await release();
    if(kind==='rejected'||kind==='mismatched'){
      await card.getByRole('alert').waitFor();assert.match(await status.innerText(),/上次请求：CCD · 1/);
      assert.match(await range.innerText(),/CCD · 2/);
    }else if(kind!=='inactive')await status.filter({hasText:'首轮目标已回读'}).waitFor();
    else await page.waitForFunction(()=>window.__fixture.ccdFeedback.mode===2);
    assert.deepEqual(await sounds(),kind==='success'?expected('DefaultOk'):[],kind);
    if(kind==='covered')await page.locator('#ccd-feedback-cover').evaluate(el=>el.remove());
    if(kind==='dropdown'){
      await soundLevel.tap();await page.getByRole('listbox').waitFor({state:'hidden'});
      assert.deepEqual(await sounds(),[],'Closing another dropdown must not replay a CCD confirmation');
    }
  }
  assert.deepEqual(await writes(),[1,1,2,2,2,2,2,2,2]);
}
async function performanceCcdFeedback(page,input,expected){
  const ccd=page.getByRole('button',{name:'CCD 调度',exact:true});
  const menu=page.locator('[role=listbox]:not([inert])');
  const calls=()=>page.evaluate(()=>window.__fixture.ccdFeedback.writes.slice());
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const open=async()=>{
    await ccd.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));await menu.waitFor();
  };
  const hold=reply=>page.evaluate(reply=>{
    const f=window.__fixture.ccdFeedback;f.hold=true;f.reply=reply;delete f.release;
  },reply);
  const release=async label=>{
    await page.waitForFunction(()=>typeof window.__fixture.ccdFeedback.release==='function');
    assert.deepEqual(await sounds(),[],'CCD must not play before its application receipt');
    await page.evaluate(()=>{window.__fixture.ccdFeedback.hold=false;window.__fixture.ccdFeedback.release();});
    await page.locator('[data-performance-status]').filter({hasText:label}).waitFor();
  };
  const smt=page.getByRole('button',{name:'超线程',exact:true});
  await ccd.waitFor();await ccd.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await smt.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await ccd.evaluate(el=>el===document.activeElement),true);
  await open();assert.deepEqual(await input('confirm'),[]);assert.deepEqual(await calls(),[]);
  await open();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  await hold('pending');assert.deepEqual(await input('confirm'),[]);
  await release(/部分目标尚未确认/);assert.deepEqual(await sounds(),[]);assert.deepEqual(await calls(),[1]);
  await open();await hold('applied');assert.deepEqual(await input('confirm'),[]);
  await release(/首轮目标亲和性已回读/);assert.deepEqual(await sounds(),expected('DefaultOk'));assert.deepEqual(await calls(),[1,1]);
  await open();assert.deepEqual(await input('confirm'),[]);assert.deepEqual(await calls(),[1,1]);
  await open();await hold('reject');
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await menu.getByRole('option',{name:'CCD · 全部',exact:true}).tap();
  await release(/fixture CCD rejection/);assert.deepEqual(await sounds(),[]);assert.deepEqual(await calls(),[1,1,0]);
}
async function performanceSimulationFeedback(page,input,expected){
  const entry=page.locator('[data-performance-simulation-entry]');
  const workbench=page.getByRole('dialog',{name:'模拟测试/重置',exact:true});
  const reset=workbench.getByRole('button',{name:'重置预设',exact:true});
  const save=workbench.getByRole('button',{name:'保存当前设置',exact:true});
  const detail=workbench.getByRole('button',{name:'查看估算依据'});
  const writes=()=>page.evaluate(()=>window.__fixture.writes.length);
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const tdp=workbench.getByRole('slider',{name:'TDP',exact:true});
  const before=await writes();
  const cover=()=>page.evaluate(()=>{
    const upper=document.createElement('section');upper.id='simulation-test-cover';upper.dataset.gpModal='simulation-test-cover';
    upper.style.cssText='position:fixed;inset:0;z-index:99999';
    const button=upper.appendChild(document.createElement('button'));button.textContent='Upper layer';
    document.body.append(upper);button.focus();
  });
  const uncover=()=>page.locator('#simulation-test-cover').evaluate(el=>el.remove());
  const protectedFocus=()=>page.locator('#simulation-test-cover button').evaluate(el=>el===document.activeElement);
  const stale=control=>control.evaluate(el=>el.click());
  const confirmThrough=async(control,cues)=>{
    await control.focus();
    assert.deepEqual(await input('confirm'),cues);
  };
  await cover();await stale(entry);
  assert.equal(await workbench.count(),0,'An old entry cannot open the workbench above another modal');
  assert.equal(await protectedFocus(),true);
  assert.deepEqual(await sounds(),[]);
  await uncover();
  await page.getByRole('button',{name:'电池模式',exact:true}).focus();
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));
  assert.equal(await entry.evaluate(el=>el===document.activeElement),true,'The schedule directions reach the simulation entry');
  assert.deepEqual(await input('confirm'),expected('ShowModal'));
  await tdp.waitFor();
  await confirmThrough(tdp,expected('DefaultOk'));
  assert.deepEqual(await input('back'),[],'First B exits slider editing');
  assert.equal(await workbench.count(),1);
  const scrubber=workbench.getByRole('slider',{name:'查看瓦数',exact:true});
  const originalWatts=await scrubber.inputValue();
  await confirmThrough(scrubber,expected('DefaultOk'));
  assert.deepEqual(await input('nav-right'),expected('SliderUp'));
  assert.equal(Number(await scrubber.inputValue()),Number(originalWatts)+1);
  assert.deepEqual(await input('back'),[]);
  assert.equal(await scrubber.inputValue(),originalWatts,'B discards the uncommitted reference watts');
  const drop=workbench.locator('.dd-trigger:enabled').first();
  await confirmThrough(drop,expected('DefaultOk'));
  await page.getByRole('listbox').waitFor();
  const close=workbench.getByRole('button',{name:/关闭页面/});
  const restore=workbench.getByRole('button',{name:'恢复当前',exact:true});
  const watts=workbench.locator('[data-view-watts]');
  const inactiveCheckpoint=workbench.locator('.row-watt:visible:not([aria-pressed="true"])').first();
  const previousWatts=await watts.textContent();
  await stale(inactiveCheckpoint);
  assert.equal(await watts.textContent(),previousWatts,'An open dropdown rejects a stale checkpoint');
  await scrubber.evaluate(el=>{el.value=String(Number(el.value)+1);el.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal(await scrubber.inputValue(),originalWatts,'A late slider input cannot move the covered draft');
  await stale(workbench.getByRole('button',{name:'固定当前为 A',exact:true}));
  assert.equal(await workbench.getByRole('button',{name:'原版 A',exact:true}).count(),0,'An open dropdown rejects a stale baseline change');
  for(const target of [restore,reset,save,detail,close])await stale(target);
  assert.equal(await workbench.count(),1,'A stale close cannot dismiss the workbench under an open dropdown');
  assert.equal(await workbench.getByRole('dialog').count(),0,'A stale action cannot open a nested dialog');
  assert.equal(await writes(),before);
  assert.deepEqual(await input('back'),expected('DefaultOk'),'Dropdown B cannot close the workbench');
  assert.equal(await workbench.count(),1);
  await confirmThrough(detail,expected('ShowModal'));
  const details=workbench.getByRole('dialog',{name:'TS 估算依据'});
  await details.waitFor();
  assert.equal(await details.getByRole('button',{name:/返回/}).evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('back'),expected('HideModal'));
  assert.equal(await details.count(),0);
  const sweep=workbench.getByRole('button',{name:'逐瓦播放'});
  await confirmThrough(sweep,expected('ToggleOn'));
  assert.equal(await sweep.getAttribute('aria-pressed'),'true');
  await confirmThrough(sweep,expected('ToggleOff'));
  await confirmThrough(workbench.locator('.row-watt:visible:not([aria-pressed="true"])').first(),expected('DefaultOk'));
  await confirmThrough(workbench.locator('.row-watt[aria-pressed="true"]'),[]);
  await confirmThrough(workbench.getByRole('button',{name:'固定当前为 A',exact:true}),expected('DefaultOk'));
  const original=workbench.getByRole('button',{name:'原版 A',exact:true});
  await confirmThrough(original,expected('DefaultOk'));
  assert.equal(await original.count(),0);
  await confirmThrough(reset,expected('ShowModal'));
  const resetDialog=workbench.getByRole('dialog',{name:'重置预设'});
  await resetDialog.waitFor();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await resetDialog.getByRole('button',{name:'确认',exact:true}).evaluate(el=>el===document.activeElement),true);
  await input('confirm');
  await resetDialog.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await writes(),before,'Reset and preview only change the draft');
  await confirmThrough(save,expected('ShowModal'));
  const saveDialog=workbench.getByRole('dialog',{name:'保存当前设置'});
  await page.evaluate(()=>{window.__fixture.controls.ac.tdp+=1;});
  await saveDialog.getByRole('button',{name:'确认',exact:true}).focus();
  await input('confirm');
  await saveDialog.getByRole('alert').filter({hasText:/正式供电、游戏或设置已变化/}).waitFor();
  assert.deepEqual(await sounds(),[],'A refused save must not sound successful');
  assert.equal(await writes(),before);
  assert.deepEqual(await input('back',[2,2,9]),[]);
  assert.equal(await saveDialog.count(),0);
  await restore.focus();
  await input('confirm');
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length===1);
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await confirmThrough(save,expected('ShowModal'));
  await page.evaluate(()=>{window.__fixture.holdPerformanceWrite=true;});
  await saveDialog.getByRole('button',{name:'确认',exact:true}).focus();
  await input('confirm');
  await page.waitForFunction(()=>typeof window.__fixture.resumePerformanceWrite==='function');
  assert.equal(await writes(),before);
  assert.deepEqual(await sounds(),[],'A pending save is not a success');
  assert.deepEqual(await input('back'),[],'Busy B does not close either layer');
  assert.equal(await saveDialog.count(),1);
  await page.evaluate(()=>window.__fixture.resumePerformanceWrite());
  await saveDialog.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await writes(),before+1);
  await confirmThrough(workbench.getByRole('button',{name:'配置已保存',exact:true}),expected('ShowModal'));
  await page.evaluate(()=>{delete window.__fixture.resumePerformanceWrite;});
  await saveDialog.getByRole('button',{name:'确认',exact:true}).focus();
  await input('confirm');
  await page.waitForFunction(()=>typeof window.__fixture.resumePerformanceWrite==='function');
  await cover();
  await page.evaluate(()=>window.__fixture.resumePerformanceWrite());
  await saveDialog.waitFor({state:'detached'});
  assert.equal(await writes(),before+2,'An already admitted save still completes');
  assert.deepEqual(await sounds(),[],'A covered save cannot confirm');
  assert.equal(await protectedFocus(),true,'The old acknowledgement cannot take the new focus');
  await uncover();assert.deepEqual(await sounds(),[],'Removing the cover does not replay the cue');
  assert.deepEqual(await input('back'),expected('HideModal'));
  assert.equal(await workbench.count(),0);
  assert.equal(await entry.evaluate(el=>el===document.activeElement),true);
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await entry.tap();
  await workbench.waitFor();
  assert.deepEqual(await sounds(),expected('ShowModal'));
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await close.tap();
  assert.equal(await workbench.count(),0);
  assert.deepEqual(await sounds(),expected('HideModal'));
}
async function profileCreateFeedback(page,input,expected){
  const menu=page.locator('[data-gp-game-quick-menu]');
  const btn=menu.locator('[data-gp-custom-entry]');
  const status=text=>page.locator('.game-recognition-popover > .game-recognition-message').filter({hasText:text}).waitFor();
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const held=(key='release')=>page.waitForFunction(key=>typeof window.__fixture.profileCreateFeedback[key]==='function',key);
  const release=(value,key='release')=>page.evaluate(([key,value])=>window.__fixture.profileCreateFeedback[key](value),[key,value]);
  const calls=()=>page.evaluate(()=>{
    const f=window.__fixture;return [f.profileCreateFeedback.calls,f.profileCreateFeedback.applyCalls,f.writes.filter(w=>w.scope==='create-profile').length];
  });
  const absent=()=>page.evaluate(async()=>{window.__fixture.profileDeleted=true;await window.__profileChanged();});
  const ready=()=>page.waitForFunction(()=>document.querySelector('[data-gp-custom-entry]:enabled'));
  await page.evaluate(()=>{window.__fixture.profileCreateFeedback={calls:0,applyCalls:0};});
  await absent();await input('edit-game');await menu.waitFor();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await btn.evaluate(el=>el===document.activeElement),true,'Direction must reach Add Profile');
  assert.deepEqual(await input('confirm'),[],'A must not confirm an uncommitted profile');
  await held();await btn.evaluate(el=>el.click());assert.deepEqual(await calls(),[1,0,0]);
  await release('reject');await status('添加专属失败');await ready();
  assert.deepEqual(await sounds(),[]);
  assert.equal(await btn.evaluate(el=>el===document.activeElement),true,'A write rejection keeps the origin reachable');

  await clear();await btn.tap();await held();assert.deepEqual(await sounds(),[]);
  await release('exists');await status('当前游戏已有专属配置');await ready();
  assert.deepEqual(await calls(),[2,0,0],'An existing record is neither created nor reapplied');
  assert.deepEqual(await sounds(),[]);

  await absent();await clear();await btn.tap();await held();assert.deepEqual(await sounds(),[]);
  await release('saved');await held('releaseApply');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Confirmed persistence owns the cue even while apply is pending');
  await release(false,'releaseApply');await status('已保存，应用尚未完成');await ready();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Apply failure must not add a second sound');

  await absent();await btn.focus();await btn.press('Enter');await held();await clear();
  await page.evaluate(()=>{const modal=document.createElement('div');modal.id='profile-test-cover';modal.dataset.gpModal='';modal.style='position:fixed;inset:0';document.body.append(modal);});
  await release('saved');await held('releaseApply');assert.deepEqual(await sounds(),[]);
  await release(true,'releaseApply');await ready();
  await page.evaluate(()=>document.getElementById('profile-test-cover').remove());

  await absent();await btn.focus();assert.deepEqual(await input('confirm'),[]);await held();
  await input('back');await menu.waitFor({state:'detached'});await clear();
  await release('saved');await held('releaseApply');await release(true,'releaseApply');
  assert.deepEqual(await sounds(),[],'The original menu cannot confirm after it closes');
  assert.deepEqual(await calls(),[5,3,3]);
}
async function profileRemovalFeedback(page,input,expected,trigger,dedicated){
  const dialog=page.getByRole('dialog',{name:'解除专属游戏模式'});
  const cancel=dialog.getByRole('button',{name:/取消/});
  const confirm=dialog.getByRole('button',{name:'确认解除'});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const writes=()=>page.evaluate(()=>window.__fixture.writes.filter(w=>w.scope==='remove-profile').length);
  const before=await writes();
  const cover=()=>page.evaluate(()=>{
    const layer=document.createElement('div');layer.id='remove-cover';layer.dataset.gpModal='';
    layer.style.cssText='position:fixed;inset:0;z-index:22000';
    const button=document.createElement('button');button.id='remove-cover-focus';layer.append(button);
    document.body.append(layer);button.focus();
  });
  const uncover=()=>page.locator('#remove-cover').evaluate(el=>el.remove());
  const flush=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await cover();
  await trigger.evaluate(el=>el.click());
  await flush();
  assert.equal(await dialog.count(),0,'A covered remove opener must not create a second dialog');
  assert.equal(await page.locator('#remove-cover-focus').evaluate(el=>el===document.activeElement),true);
  await uncover();
  if(dedicated){
    await page.evaluate(()=>{window.__fixture.holdNextProfileRead=true;});
    await trigger.tap();
    await page.waitForFunction(()=>typeof window.__fixture.resumeProfileRead==='function');
    await cover();
    await page.evaluate(()=>window.__fixture.resumeProfileRead());
    await flush();
    assert.equal(await dialog.count(),0,'A covered asynchronous read must not open a modal');
    assert.equal(await page.locator('#remove-cover-focus').evaluate(el=>el===document.activeElement),true);
    assert.deepEqual(await sounds(),[]);
    await uncover();
  }
  async function open(){
    await trigger.focus();
    await input('confirm');
    await cancel.waitFor();
    assert.deepEqual(await sounds(),expected('ShowModal'));
    assert.equal(await cancel.evaluate(el=>el===document.activeElement),true);
  }
  await open();
  assert.deepEqual(await input('back'),expected('HideModal'));
  assert.equal(await dialog.count(),0);
  assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
  assert.equal(await writes(),before);
  await trigger.evaluate(el=>el.click());
  await cancel.waitFor();
  assert.deepEqual(await sounds(),expected('HideModal'),'Programmatic open cannot create a cue');
  assert.deepEqual(await input('back'),[],'A programmatic open cannot create a closing cue');
  assert.equal(await dialog.count(),0);
  await open();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await confirm.evaluate(el=>el===document.activeElement),true);
  // Update the stored document without changing the visible confirmation.
  await page.evaluate(()=>{window.__fixture.profileInput.displayName='External config update';});
  await input('confirm');
  await dialog.getByRole('alert').filter({hasText:/专属配置已变化/}).waitFor();
  assert.deepEqual(await sounds(),[],'Conflicting revisions must not sound successful');
  assert.equal(await writes(),before);
  assert.deepEqual(await input('back',[2,2,9],false,[2,2,9]),[]);
  assert.equal(await dialog.count(),1,'A retired input cannot dismiss the live dialog');
  assert.deepEqual(await input('back',[2,2,9]),[]);
  assert.equal(await dialog.count(),0);
  await page.evaluate(()=>window.__profileChanged());
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await trigger.tap();
  await cancel.waitFor();
  assert.deepEqual(await sounds(),expected('ShowModal'));
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  await page.evaluate(()=>{window.__fixture.holdProfileRemoval=true;});
  await input('confirm');
  await page.waitForFunction(()=>typeof window.__fixture.resumeProfileRemoval==='function');
  assert.deepEqual(await sounds(),[],'No success cue before the write returns');
  assert.equal(await writes(),before);
  assert.deepEqual(await input('back'),[],'Busy B cannot close either layer or play');
  assert.equal(await dialog.count(),1);
  await page.evaluate(()=>window.__fixture.resumeProfileRemoval());
  await dialog.waitFor({state:'detached'}).catch(async error=>{
    throw new Error(`Removal did not finish: ${await dialog.textContent()}`,{cause:error});
  });
  assert.deepEqual(await sounds(),expected('DefaultOk'),'No close or restore sound on acknowledged removal');
  assert.equal(await writes(),before+1);
  async function reopenForTouch(pending){
    await page.evaluate(async pending=>{
      window.__fixture.profileDeleted=false;window.__fixture.holdProfileRemoval=pending;
      delete window.__fixture.resumeProfileRemoval;await window.__profileChanged();
    },pending);
    await trigger.waitFor();await clear();await trigger.tap();await cancel.waitFor();
    assert.deepEqual(await sounds(),expected('ShowModal'));
    await clear();await confirm.tap();
  }
  await reopenForTouch(false);
  await dialog.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Trusted touch confirms exactly once');
  assert.equal(await writes(),before+2);
  await reopenForTouch(true);
  await page.waitForFunction(()=>typeof window.__fixture.resumeProfileRemoval==='function');
  await cover();
  await page.evaluate(()=>window.__fixture.resumeProfileRemoval());
  await dialog.waitFor({state:'detached'});await flush();
  assert.deepEqual(await sounds(),[],'Covered deletion receipt must be silent');
  assert.equal(await writes(),before+3);
  assert.equal(await page.locator('#remove-cover-focus').evaluate(el=>el===document.activeElement),true);
  await uncover();
  if(dedicated){
    await page.evaluate(async()=>{window.__fixture.profileDeleted=false;window.__fixture.holdProfileRemoval=true;delete window.__fixture.resumeProfileRemoval;await window.__profileChanged();});
    await trigger.waitFor();await clear();await open();
    assert.deepEqual(await input('nav-right'),expected('BasicNav'));
    await input('confirm');
    await page.waitForFunction(()=>typeof window.__fixture.resumeProfileRemoval==='function');
    await page.evaluate(()=>window.__navigate('/settings'));
    await page.locator('[data-route="/settings"]').waitFor();
    await cover();
    assert.equal(await dialog.count(),0,'A cached page must retire its Teleported confirmation on leave');
    await page.evaluate(()=>window.__fixture.resumeProfileRemoval());
    await flush();
    assert.deepEqual(await sounds(),[],'The old receipt is silent after leaving a cached page');
    assert.equal(await writes(),before+4,'An already admitted deletion can settle');
    assert.equal(await page.locator('#remove-cover-focus').evaluate(el=>el===document.activeElement),true);
    await uncover();
    await page.evaluate(()=>window.__navigate('/schedule'));
    await page.locator('[data-route="/schedule"]').waitFor();
    assert.equal(await dialog.count(),0);
    assert.deepEqual(await sounds(),[]);
  }
}
async function customTouchRanges(page,input,expected){
  await page.evaluate(()=>{window.__customTouchMemory.config.gamepad=true;});
  await page.locator('[data-touch-mouse-section="custom"]').tap();
  const button=page.getByRole('slider',{name:'按键大小',exact:true});
  const stick=page.getByRole('slider',{name:'左右摇杆大小',exact:true});
  const snapshot=()=>page.evaluate(()=>{
    const {config,writes}=window.__customTouchMemory;
    return {button:config.buttonScale,stick:config.stickScale,template:config.template,writes:writes.length};
  });
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const publish=patch=>page.evaluate(patch=>{
    const {config}=window.__customTouchMemory;
    Object.assign(config,patch);
    window.__emitNativeEvent('customTouch.updated',{ok:true,scope:'global',config:structuredClone(config)});
  },patch);
  const late=slider=>slider.evaluate(el=>{
    el.value='140';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));
  });
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const begin=async control=>{
    const other=control===stick?button:stick;
    await other.focus();
    assert.deepEqual(await input(control===stick?'nav-right':'nav-left'),expected('BasicNav'));
    assert.ok(await active(control));
    assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    assert.deepEqual(await input('nav-right'),expected('SliderUp'));
  };
  const idle=()=>page.locator('[data-touch-template="steamdeck"]:enabled').waitFor();
  await idle();

  await begin(button);
  assert.equal(await button.inputValue(),'105');
  assert.deepEqual(await input('back'),[]);
  assert.equal(await button.inputValue(),'100');
  await late(button);await idle();
  assert.deepEqual(await snapshot(),{button:100,stick:100,template:'steamdeck',writes:0},'A late event after B must not save');
  assert.equal(await button.inputValue(),'100');
  assert.deepEqual(await sounds(),[]);

  await begin(stick);
  await clear();await publish({stickScale:80});
  assert.equal(await stick.inputValue(),'80');
  await late(stick);await idle();
  assert.deepEqual(await snapshot(),{button:100,stick:80,template:'steamdeck',writes:0},'A newer field publication must not become the baseline for an old gesture');
  assert.deepEqual(await sounds(),[]);

  await begin(stick);
  await publish({template:'ps5'});
  assert.equal(await stick.inputValue(),'85','Unrelated changes must not erase an admissible draft');
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));await idle();
  assert.deepEqual(await snapshot(),{button:100,stick:85,template:'ps5',writes:1});
  assert.deepEqual(await sounds(),expected('DefaultOk'),'A save receipt must not replay the edit cue');

  await clear();await button.scrollIntoViewIfNeeded();
  const bounds=await button.boundingBox();assert.ok(bounds);
  await page.touchscreen.tap(bounds.x+bounds.width*.3,bounds.y+bounds.height/2);await idle();
  const touched=Number(await button.inputValue());assert.ok(touched<100);
  assert.deepEqual(await snapshot(),{button:touched,stick:85,template:'ps5',writes:2});
  assert.deepEqual(await sounds(),expected('SliderDown'));

  await begin(stick);
  await page.evaluate(()=>{
    const memory=window.__customTouchMemory;
    window.__customTouchScaleAttempts=0;
    memory.nextSet=()=>{
      window.__customTouchScaleAttempts++;
      memory.config.stickScale=75;
      return {ok:false,scope:'global',settingsSaved:false,reason:'custom-touch-settings-conflict'};
    };
  });
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));await idle();
  await page.getByRole('alert').filter({hasText:'配置已变化'}).waitFor();
  assert.equal(await stick.inputValue(),'75');
  assert.equal(await page.evaluate(()=>window.__customTouchScaleAttempts),1);
  assert.deepEqual(await snapshot(),{button:touched,stick:75,template:'ps5',writes:2});
  assert.deepEqual(await sounds(),expected('DefaultOk'),'The refused write must not add an acceptance cue');

  await begin(button);await clear();
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('ipc:window.hidden'));
    window.dispatchEvent(new Event('ipc:window.shown'));
  });
  assert.equal(await button.inputValue(),String(touched));await late(button);await idle();
  assert.deepEqual(await snapshot(),{button:touched,stick:75,template:'ps5',writes:2});
  assert.deepEqual(await sounds(),[]);

  await begin(stick);await clear();await publish({gamepad:false});
  assert.ok(await stick.isDisabled());await late(stick);await idle();
  assert.equal(await stick.inputValue(),'75');
  assert.deepEqual(await snapshot(),{button:touched,stick:75,template:'ps5',writes:2});
  assert.deepEqual(await sounds(),[]);

  await publish({gamepad:true});await begin(button);await clear();
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:4,observedNotificationSequence:11,publicationRevision:11};
    window.__uiPowerFixture.state=state;
    window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  assert.equal(await button.inputValue(),String(touched));await late(button);await idle();
  assert.deepEqual(await snapshot(),{button:touched,stick:75,template:'ps5',writes:2});
  assert.deepEqual(await sounds(),[]);
}
async function customTouchSwitches(page,input,expected,power){
  const master=page.getByRole('switch',{name:'自定义触摸按键',exact:true});
  const pad=page.getByRole('switch',{name:'触摸手柄按键',exact:true});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const reads=()=>page.evaluate(()=>structuredClone(window.__customTouchMemory.config));
  const writes=()=>page.evaluate(()=>window.__customTouchMemory.writes.length);
  const ready=()=>page.waitForFunction(()=>document.querySelector('[role="switch"][aria-label="触摸手柄按键"]:enabled'));
  const holdReply=()=>page.evaluate(()=>{
    window.__customTouchMemory.nextSet=commit=>new Promise(resolve=>{
      const reply=commit();
      window.__releaseCustomTouchReply=()=>{delete window.__releaseCustomTouchReply;resolve(reply);};
    });
  });
  const release=()=>page.evaluate(()=>window.__releaseCustomTouchReply());
  const before=await writes();
  await master.focus();
  await input('confirm');
  await ready();
  assert.equal((await reads()).enabled,false);
  assert.equal(await writes(),before+1);
  assert.deepEqual(await sounds(),expected('ToggleOff'),'Gamepad saved the switch but did not send one ToggleOff');

  await clear();
  await holdReply();
  await master.tap();
  await page.waitForFunction(()=>typeof window.__releaseCustomTouchReply==='function');
  assert.equal(await master.getAttribute('aria-checked'),'true');
  assert.deepEqual(await sounds(),[],'A broadcast is not a write acknowledgement');
  await release();
  await ready();
  assert.deepEqual(await sounds(),expected('ToggleOn'));

  await clear();
  await page.evaluate(()=>{window.__customTouchMemory.config.template='xbox';});
  await pad.tap();
  await ready();
  assert.match(await page.getByRole('alert').textContent(),/配置已变化/);
  assert.equal(await page.getByRole('button',{name:'Xbox 按键模板'}).getAttribute('aria-pressed'),'true');
  assert.equal(await writes(),before+2);
  assert.deepEqual(await sounds(),[]);

  for(const ok of [true,false]){
    await clear();
    await page.evaluate(ok=>{
      const memory=window.__customTouchMemory;
      memory.nextSet=async commit=>{
        if(!ok)return commit({ok:false,reason:'native-custom-touch-failed'});
        return {ok:true,scope:'global',settingsSaved:true,config:structuredClone(memory.config)};
      };
    },ok);
    await pad.tap();
    await ready();
    assert.deepEqual(await sounds(),[],ok?'A mismatched acknowledgement must not play':'A failed application must not play');
    if(!ok)assert.match(await page.getByRole('alert').textContent(),/窗口未能应用/);
  }
  assert.equal((await reads()).gamepad,true);
  assert.equal(await writes(),before+3);

  await clear();
  await holdReply();
  await pad.tap();
  await page.waitForFunction(()=>typeof window.__releaseCustomTouchReply==='function');
  await page.evaluate(()=>{
    const memory=window.__customTouchMemory;
    memory.config.gamepad=true;
    memory.config.template='ps5';
    window.__emitNativeEvent('customTouch.updated',{ok:true,scope:'global',config:structuredClone(memory.config)});
  });
  await release();
  await ready();
  assert.equal(await pad.getAttribute('aria-checked'),'true');
  assert.equal(await page.getByRole('button',{name:'PS 按键模板'}).getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),[],'A superseded value must not be restored or confirmed');

  await clear();
  await holdReply();
  await pad.tap();
  await page.waitForFunction(()=>typeof window.__releaseCustomTouchReply==='function');
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,
      observedNotificationSequence:12,publicationRevision:12};
    window.__uiPowerFixture.state=state;
    window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  await page.waitForFunction(()=>window.__sectionFeedback.scope()?.[0]===4);
  await release();
  await ready();
  assert.equal((await reads()).gamepad,false);
  assert.deepEqual(await sounds(),[],'An acknowledgement in a later power generation must not play');
  await page.evaluate(()=>{window.__customTouchMemory.nextSet=async commit=>{
    const reply=commit(undefined,false);
    await new Promise(requestAnimationFrame);
    return reply;
  };});
  await pad.tap();
  await ready();
  assert.equal(await writes(),before+6);
  assert.deepEqual(await sounds(),[{cue:'ToggleOn',document:'section-feedback',power:[4,3,12]}],
    'A successful acknowledgement without a broadcast must still play');
  // Use the fresh generation for the caller's remaining navigation checks.
  power.splice(0,power.length,4,3,12);

  const template=value=>page.locator(`[data-touch-template="${value}"]`);
  const initialWrites=await writes();
  await template('ps5').focus();
  assert.deepEqual(await input('confirm'),[],'The current template is not another edit');
  await ready();assert.equal(await writes(),initialWrites);
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await template('xbox').evaluate(el=>el===document.activeElement),true);
  await holdReply();
  assert.deepEqual(await input('confirm'),[],'A template confirmation waits for the direct receipt');
  await page.waitForFunction(()=>typeof window.__releaseCustomTouchReply==='function');
  assert.equal(await template('xbox').getAttribute('aria-pressed'),'true');
  await release();await ready();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await writes(),initialWrites+1);

  await clear();
  await page.evaluate(()=>{window.__customTouchMemory.failNext=true;});
  await template('ps5').tap();await ready();
  assert.deepEqual(await sounds(),[]);
  assert.equal((await reads()).template,'xbox');
  assert.equal(await writes(),initialWrites+1);
  await clear();await template('ps5').tap();await ready();
  assert.equal((await reads()).template,'ps5');
  assert.equal(await writes(),initialWrites+2);
  assert.deepEqual(await sounds(),expected('DefaultOk'));

  await clear();await holdReply();await template('steamdeck').tap();
  await page.waitForFunction(()=>typeof window.__releaseCustomTouchReply==='function');
  await page.evaluate(()=>{
    const memory=window.__customTouchMemory;
    memory.config.template='xbox';
    window.__emitNativeEvent('customTouch.updated',{ok:true,scope:'global',config:structuredClone(memory.config)});
  });
  await release();await ready();
  assert.equal(await template('xbox').getAttribute('aria-pressed'),'true');
  assert.deepEqual(await sounds(),[],'A newer published template must not be overwritten or confirmed by the retired reply');

  await holdReply();await template('ps5').tap();
  await page.waitForFunction(()=>typeof window.__releaseCustomTouchReply==='function');
  await page.locator('[data-touch-mouse-section="touch"]').tap();
  await page.locator('[data-touch-mouse-section="custom"]').tap();await ready();
  await clear();await release();
  await page.evaluate(()=>new Promise(requestAnimationFrame));
  assert.equal(await template('ps5').getAttribute('aria-pressed'),'true');
  assert.equal(await writes(),initialWrites+4);
  assert.deepEqual(await sounds(),[],'A recreated panel cannot play the previous panel\'s template cue');
}
async function customTouchActions(page,input,expected,power){
  const add=page.locator('[data-add-touch-key]');
  const pick=page.locator('[data-touch-key="key-1"]');
  const remove=page.getByRole('button',{name:'删除按键 1',exact:true});
  const reset=page.locator('[data-reset-layout]');
  const keyboard=page.locator('.keyboard-output-dialog');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const read=()=>page.evaluate(()=>({config:structuredClone(window.__customTouchMemory.config),writes:window.__customTouchMemory.writes.length}));
  const ready=()=>page.waitForFunction(()=>!document.querySelector('[data-add-touch-key]').disabled);
  const hold=()=>page.evaluate(()=>{
    window.__customTouchMemory.nextSet=commit=>new Promise(resolve=>{
      const result=commit();window.__releaseAction=()=>{delete window.__releaseAction;resolve(result);};
    });
  });
  const pending=()=>page.waitForFunction(()=>typeof window.__releaseAction==='function');
  const release=()=>page.evaluate(()=>window.__releaseAction());
  const fail=()=>page.evaluate(()=>{window.__customTouchMemory.failNext=true;});
  const active=el=>el.evaluate(node=>document.activeElement===node);
  const publishPositions=positions=>page.evaluate(positions=>{
    const memory=window.__customTouchMemory;memory.config.positions=positions;
    window.__emitNativeEvent('customTouch.updated',{ok:true,scope:'global',config:structuredClone(memory.config)});
  },positions);

  const before=(await read()).writes;
  await pick.focus();assert.deepEqual(await input('confirm'),expected('ShowModal'));
  assert.equal(await active(keyboard.locator('button[data-key-code="Insert"]')),true);
  assert.deepEqual(await input('confirm'),[],'Reselecting the same key closes without saving');
  await keyboard.waitFor({state:'detached'});assert.equal((await read()).writes,before);

  assert.deepEqual(await input('confirm'),expected('ShowModal'));
  const start=await page.evaluate(()=>document.activeElement.dataset.keyCode);
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  const selected=await page.evaluate(()=>document.activeElement.dataset.keyCode);
  assert.ok(selected&&selected!==start);
  await hold();assert.deepEqual(await input('confirm'),[],'Keyboard save waits for the direct reply');
  await pending();await keyboard.waitFor({state:'detached'});assert.deepEqual(await sounds(),[]);
  assert.equal((await read()).config.keys[0].keys[0].code,selected);
  await release();await ready();assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal((await read()).writes,before+1);

  await clear();await pick.tap();await keyboard.waitFor();assert.deepEqual(await sounds(),expected('ShowModal'));
  await fail();await clear();await keyboard.locator('button[data-key-code="Insert"]').tap();
  await ready();assert.equal((await read()).config.keys[0].keys[0].code,selected);
  assert.deepEqual(await sounds(),[]);assert.equal((await read()).writes,before+1);

  const positions={'1280x720':{'key-1':{x:.2,y:.3},'summon-y':{x:.6,y:.7}},'1280x800':{'key-1':{x:.3,y:.4}}};
  await publishPositions(positions);
  await pick.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));assert.equal(await active(remove),true);
  await fail();assert.deepEqual(await input('confirm'),[]);await ready();
  assert.deepEqual((await read()).config.positions,positions);assert.equal(await active(remove),true);
  await hold();assert.deepEqual(await input('confirm'),[]);await pending();
  assert.deepEqual((await read()).config.positions,{'1280x720':{'summon-y':{x:.6,y:.7}},'1280x800':{}});
  assert.equal((await read()).config.keys.some(key=>key.id==='key-1'),false);
  await release();await ready();assert.deepEqual(await sounds(),expected('DefaultOk'));assert.equal(await active(add),true);

  await hold();await clear();await reset.tap();await pending();assert.deepEqual(await sounds(),[]);
  assert.deepEqual((await read()).config.positions,{});
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:5,suspendSerial:4,
      observedNotificationSequence:13,publicationRevision:13};
    window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  await page.waitForFunction(()=>window.__sectionFeedback.scope()?.[0]===5);
  await release();await ready();assert.deepEqual(await sounds(),[],'Reset does not confirm into a new power generation');
  power.splice(0,power.length,5,4,13);
  await reset.focus();assert.deepEqual(await input('confirm'),[]);assert.equal((await read()).writes,before+3);
  await publishPositions({'1280x800':{'summon-y':{x:.2,y:.3}}});
  await clear();await reset.tap();await ready();assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.deepEqual((await read()).config.positions,{});assert.equal((await read()).writes,before+4);

  await add.focus();assert.deepEqual(await input('confirm'),expected('ShowModal'));
  const combo=keyboard.getByRole('button',{name:'单个按键',exact:true});
  const single=keyboard.getByRole('button',{name:'组合键',exact:true});
  await combo.focus();
  await page.evaluate(()=>{
    const cover=document.createElement('section');
    cover.setAttribute('data-gp-modal','test-cover');
    cover.style.cssText='position:fixed;inset:0;z-index:99999';
    document.body.append(cover);
    window.addEventListener('ipc:gamepad-back',event=>{
      event.preventDefault();
      cover.remove();
    },{once:true});
  });
  assert.deepEqual(await input('confirm'),[],'A cannot confirm a covered keyboard mode');
  assert.equal(await combo.getAttribute('aria-pressed'),'false');
  await combo.evaluate(el=>el.click());
  assert.equal(await combo.getAttribute('aria-pressed'),'false','A delivered click must not change a covered keyboard');
  assert.deepEqual(await input('back'),[],'B belongs to the covering modal, not the old keyboard');
  assert.equal(await page.locator('[data-gp-modal="test-cover"]').count(),0);
  await keyboard.waitFor();
  await keyboard.getByRole('button',{name:/符号层/}).focus();
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await active(combo),true);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await single.getAttribute('aria-pressed'),'true');
  await clear();await single.tap();
  assert.equal(await combo.getAttribute('aria-pressed'),'false');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Touch and A share one keyboard mode cue');
  await combo.focus();
  assert.deepEqual(await input('confirm',[2,2,9]),[],'Old input cannot borrow the current cue');
  assert.equal(await single.getAttribute('aria-pressed'),'true');
  await clear();await single.evaluate(el=>el.click());
  assert.equal(await combo.getAttribute('aria-pressed'),'false');
  assert.deepEqual(await sounds(),[],'An untrusted click cannot make a mode cue');
  await page.evaluate(()=>window.__sectionFeedback.setSound(false));
  await combo.focus();
  assert.deepEqual(await input('confirm'),[],'Muting sound must not disable the mode control');
  assert.equal(await single.getAttribute('aria-pressed'),'true');
  assert.equal((await read()).writes,before+4,'Mode changes are drafts, not another configuration write');
  await page.evaluate(()=>window.__sectionFeedback.setSound(true));
  await clear();await keyboard.locator('button[data-key-code="KeyS"]').tap();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Selecting one chord key is a draft edit');
  assert.equal((await read()).writes,before+4);
  const commit=keyboard.getByRole('button',{name:'使用组合按键'});
  await hold();await commit.focus();assert.deepEqual(await input('confirm'),[]);await pending();
  assert.deepEqual((await read()).config.keys.at(-1).keys.map(key=>key.code),['Insert','KeyS']);
  await release();await ready();assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal((await read()).writes,before+5);

  const adjust=page.getByRole('button',{name:'调整触控位置'});
  const requests=()=>page.evaluate(()=>structuredClone(window.__customTouchMemory.editRequests));
  await reset.focus();assert.deepEqual(await input('nav-left'),expected('BasicNav'));assert.equal(await active(adjust),true);
  await page.evaluate(()=>{window.__customTouchMemory.failEdit=true;});
  assert.deepEqual(await input('confirm'),[],'The WebView never confirms the native editor prematurely');
  await ready();assert.deepEqual(await requests(),[{action:'begin',activation:{document:'section-feedback',power}}]);
  assert.match(await page.getByRole('alert').textContent(),/无法进入位置调整/);
  assert.deepEqual(await input('confirm',[2,2,9]),[]);
  assert.deepEqual((await requests()).at(-1),{action:'begin'},'Old input cannot borrow the current activation');
  await page.evaluate(()=>{window.__customTouchMemory.failEdit=false;});
  await clear();await adjust.tap();
  assert.deepEqual((await requests()).at(-1),{action:'begin',activation:{document:'section-feedback',power}});
  assert.deepEqual(await sounds(),[],'The existing native output owns the accepted handoff');
  assert.equal(await adjust.isDisabled(),true);
  await page.evaluate(()=>window.__customTouchMemory.finish({},false));await ready();
  assert.equal((await read()).writes,before+5);
}
let browser;
async function shortcutEditorDraftFeedback(page,input,expected){
  const opener=page.getByRole('button',{name:'设置手柄快捷键',exact:true});
  const editor=page.getByRole('dialog',{name:'自定义快捷规则编辑器'});
  const unsaved=page.getByRole('dialog',{name:'退出前保存修改'});
  const rows=editor.locator('.rule-list .rule-row');
  const pager=editor.locator('.rule-pagination');
  const next=pager.getByRole('button',{name:'下一页'}),prev=pager.getByRole('button',{name:'上一页'});
  const add=editor.locator('.new-action'),record=editor.locator('.creation-record-entry');
  const redo=editor.locator('.creation-back'),advance=editor.locator('.creation-next');
  const finish=editor.locator('.creation-finish'),cancel=editor.locator('.creation-cancel');
  const output=editor.locator('.output-summary');
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const snapshot=()=>page.evaluate(()=>window.__shortcutFixture.read().input);
  const landed=async (number,id)=>{
    assert.match(await pager.locator('span').innerText(),new RegExp(`^${number} / 2$`));
    assert.equal(await rows.first().getAttribute('data-rule-id'),id);
    assert.ok(await rows.first().evaluate(el=>el===document.activeElement),'New page must focus its first rule');
  };
  const tap=async (control,cue='DefaultOk')=>{
    await clear();await control.tap();assert.deepEqual(await sounds(),cue?expected(cue):[]);
  };
  const recorded=async ()=>{
    await clear();await record.tap();await editor.locator('.record-action.recording').waitFor();
    await page.evaluate(()=>{
      const inputs=[{source:'controller',code:'x'},{source:'controller',code:'lb'}];
      window.__emitNativeEvent('shortcut.recording.gamepad',{inputs,released:false});
      window.__emitNativeEvent('shortcut.recording.gamepad',{inputs,released:true});
    });
    await advance.waitFor();
  };
  const choose=async label=>{
    await tap(output);
    await tap(editor.locator('.output-choice').filter({hasText:label}));
    await finish.waitFor();
  };
  await opener.focus();assert.deepEqual(await input('confirm'),expected('ShowModal'));
  await rows.first().waitFor();
  const before=await snapshot();
  assert.ok(await prev.isDisabled());
  await reachByDirection(page,input,expected,rows.last(),next,['down','down','right']);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await landed(2,'pager-rule-9');
  assert.ok(await next.isDisabled());
  await clear();await next.evaluate(el=>el.click());assert.deepEqual(await sounds(),[]);
  await tap(prev);await landed(1,'feedback-rule');
  await tap(next);await landed(2,'pager-rule-9');
  await reachByDirection(page,input,expected,rows.first(),prev,['down','down']);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await landed(1,'feedback-rule');
  await tap(next);await landed(2,'pager-rule-9');
  await prev.focus();assert.deepEqual(await input('confirm',[2,2,9]),[]);
  await landed(1,'feedback-rule');

  await reachByDirection(page,input,expected,rows.last(),add,['down']);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await record.waitFor();
  await clear();await add.evaluate(el=>el.click());assert.deepEqual(await sounds(),[]);
  assert.equal(await editor.locator('.rule-row.creating').count(),1);
  await recorded();
  await reachByDirection(page,input,expected,redo,advance,['right','down']);
  await reachByDirection(page,input,expected,advance,redo,['left','up']);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await record.waitFor();await recorded();
  await reachByDirection(page,input,expected,redo,advance,['right','down']);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.ok(await output.evaluate(el=>el===document.activeElement));
  await tap(redo);
  await record.waitFor();await recorded();
  await tap(advance);
  await choose('启动快捷应用');
  await reachByDirection(page,input,expected,finish,cancel,['right','down']);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await editor.locator('.rule-row.creating').count(),0);
  await tap(add);await recorded();await tap(advance);await choose('启动快捷应用');
  await tap(finish,null);
  await record.waitFor();
  assert.equal(await editor.locator('.rule-row.creating').count(),1,'Invalid completion keeps the draft');
  await tap(cancel);
  await add.waitFor();
  await tap(add);await recorded();await tap(advance);await choose('调节 TDP');
  await reachByDirection(page,input,expected,redo,finish,['right','down']);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await editor.locator('.rule-row.creating').count(),0);
  await tap(add);await recorded();await tap(advance);await choose('调节 TDP');
  await tap(finish);
  assert.equal(await editor.locator('.rule-row.creating').count(),0);
  assert.deepEqual(await snapshot(),before,'Pagination and draft commands must not write settings or advance the revision');

  await add.focus();
  await page.evaluate(()=>{
    const cover=document.createElement('div');cover.id='shortcut-draft-cover';cover.dataset.gpModal='';
    cover.style.cssText='position:fixed;inset:0;z-index:99999';document.body.append(cover);
  });
  assert.deepEqual(await input('confirm'),[]);
  await add.evaluate(el=>el.click());assert.equal(await editor.locator('.rule-row.creating').count(),0);
  assert.deepEqual(await sounds(),[]);
  await page.locator('#shortcut-draft-cover').evaluate(el=>el.remove());
  await page.evaluate(()=>window.__sectionFeedback.setSound(false));
  await tap(add,null);await tap(cancel,null);
  await page.evaluate(()=>window.__sectionFeedback.setSound(true));
  assert.deepEqual(await input('back'),expected('ShowModal'));
  await unsaved.waitFor();
  assert.deepEqual(await input('back'),expected('HideModal'));
  await unsaved.waitFor({state:'detached'});
  assert.deepEqual(await snapshot(),before);
}
async function shortcutEditorFeedback(page,input,expected){
  const opener=page.getByRole('button',{name:'设置手柄快捷键'});
  const editor=page.getByRole('dialog',{name:'自定义快捷规则编辑器'});
  const unsaved=page.getByRole('dialog',{name:'退出前保存修改'});
  const action=name=>editor.locator('[data-editor-action="'+name+'"]');
  const rule=editor.locator('[data-rule-id="feedback-rule"]');
  const manage=editor.locator('[data-gp-modal="controller-action-management"]');
  const parameter=editor.getByRole('switch',{name:/线性加速/});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const saved=()=>page.evaluate(()=>window.__shortcutFixture.read().input);
  const open=async()=>{
    await opener.focus();
    assert.deepEqual(await input('confirm'),expected('ShowModal'));
    await rule.waitFor();
    await parameter.waitFor();
  };
  await open();
  const beforeReselect=await saved();
  const output=editor.locator('.output-summary');
  await output.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  const picker=editor.locator('.output-picker');
  await picker.locator('.output-choice[aria-pressed=true]').focus();
  assert.deepEqual(await input('confirm'),[]);
  await picker.waitFor({state:'detached'});
  assert.ok(await action('apply').isDisabled(),'Reselecting a saved action must not dirty the draft');
  assert.deepEqual(await saved(),beforeReselect);
  await input('back');
  await editor.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('HideModal'));
  await open();
  await rule.focus();
  assert.deepEqual(await input('confirm'),expected('ShowModal'));
  await manage.getByRole('switch').waitFor();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.ok(await manage.evaluate(el=>el.contains(document.activeElement)));
  await manage.getByRole('switch').focus();
  assert.deepEqual(await input('confirm'),expected('ToggleOff'));
  assert.deepEqual(await input('back'),expected('HideModal'));
  assert.ok(await rule.evaluate(el=>el===document.activeElement));
  assert.deepEqual(await input('confirm'),expected('ShowModal'));
  await manage.getByRole('switch').focus();
  assert.deepEqual(await input('confirm'),expected('ToggleOn'));
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await manage.locator('.action-manage-cancel').tap();
  assert.deepEqual(await sounds(),expected('HideModal'));
  await parameter.focus();
  const before=await saved();
  const trigger=editor.locator('.action-trigger-grid');
  const press=trigger.getByRole('button',{name:'按下',exact:true});
  const hold=trigger.getByRole('button',{name:'长按',exact:true});
  await press.focus();assert.deepEqual(await input('confirm'),[]);
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await hold.evaluate(el=>document.activeElement===el),true);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await hold.getAttribute('aria-pressed'),'true');
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await press.tap();assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await press.getAttribute('aria-pressed'),'true');
  assert.deepEqual(await saved(),before,'Trigger selection changes only the draft');
  await parameter.focus();
  assert.deepEqual(await input('confirm'),expected('ToggleOff'));
  assert.equal((await saved()).revision,before.revision,'A draft toggle does not write');

  await page.evaluate(()=>{window.__fixture.scrollSaveDelay=700;window.__fixture.shortcutSyncFailure=true;});
  await action('apply').focus();
  assert.deepEqual(await input('confirm'),[],'No confirmation before the write and native sync');
  assert.deepEqual(await input('back'),[],'Busy editor owns B but cannot exit');
  await editor.getByText(/默认快捷开关未同步/).waitFor();
  assert.deepEqual(await sounds(),[]);
  assert.equal((await saved()).buttonMapping.rules.shortcutRules[0].params.linearAcceleration,false);

  await page.evaluate(()=>{window.__fixture.shortcutSyncFailure=false;});
  await action('apply').focus();
  assert.deepEqual(await input('confirm'),[]);
  await page.evaluate(()=>window.dispatchEvent(new Event('ipc:window.hidden')));
  await editor.getByText(/全局规则已保存/).waitFor();
  assert.deepEqual(await sounds(),[],'An old presentation cannot regain a save cue');
  await page.evaluate(()=>{window.dispatchEvent(new Event('ipc:window.shown'));window.dispatchEvent(new Event('ipc:window.focus'));});
  assert.deepEqual(await input('back',[2,2,9]),[],'Old B closes without an audio request');
  await page.locator('.editor-overlay').waitFor({state:'detached'});

  await open();
  await parameter.focus();
  assert.deepEqual(await input('confirm'),expected('ToggleOn'));
  assert.deepEqual(await input('back'),expected('ShowModal'));
  await unsaved.locator('[data-close-choice="save"]').focus();
  assert.deepEqual(await input('confirm'),[]);
  assert.deepEqual(await input('back'),[],'Saving and closing cannot accept a second B');
  await editor.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Save and exit emits one confirmation and no closing cue');
  assert.ok(await opener.evaluate(el=>el===document.activeElement),'Save and exit silently restores the opener');

  await open();
  await parameter.focus();
  assert.deepEqual(await input('confirm'),expected('ToggleOff'));
  await page.evaluate(()=>{window.__fixture.shortcutRemoteDelete=true;});
  await action('apply').focus();
  assert.deepEqual(await input('confirm'),[]);
  await editor.getByText(/当前草稿已保留/).waitFor();
  assert.equal(await parameter.getAttribute('aria-checked'),'false');
  assert.deepEqual((await saved()).buttonMapping.rules.shortcutRules,[],'Conflicting remote data is not overwritten');
  assert.deepEqual(await sounds(),[],'A conflict must never emit success');
  await page.evaluate(()=>window.__unmount());
  await editor.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),[],'Teardown cannot create a closing sound');
}
async function radialEditorFeedback(page,input,expected){
  const entry=page.locator('[data-radial-edit]');
  const modal=page.getByRole('dialog',{name:'编辑触摸轮盘'});
  const first=modal.locator('[data-radial-select="ymcc"]');
  const second=modal.locator('[data-radial-select="windows"]');
  const action=name=>modal.locator(`[data-editor-action="${name}"]`);
  const name=modal.getByRole('textbox',{name:'显示名称'});
  const saved=()=>page.evaluate(()=>window.__sectionFeedback.radialSettings());
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const active=el=>el.evaluate(node=>node===document.activeElement);
  const preview=page.locator('[data-radial-preview]');
  const requests=()=>page.evaluate(()=>window.__previewCalls.filter(row=>row.cmd==='radial.request').map(row=>row.args));
  await page.getByRole('button',{name:/录制呼出按键/}).focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(preview),true);
  assert.deepEqual(await input('confirm'),[],'An admitted settings summon is not proof of display');
  await page.waitForFunction(()=>window.__previewCalls.some(row=>row.cmd==='radial.request'));
  await page.evaluate(()=>{window.__fixture.radialRequestRefused=true;});
  await clear();
  await preview.tap();
  await page.getByRole('status').filter({hasText:'轮盘呼出被拒绝'}).waitFor();
  assert.deepEqual(await sounds(),[],'A refused settings summon does not click');
  await preview.focus();
  await preview.press('Enter');
  assert.deepEqual(await requests(),Array(3).fill({source:'settings'}));
  assert.deepEqual(await sounds(),[],'Keyboard activation is owned by actual Native presentation too');
  const open=async()=>{
    await entry.focus();
    assert.deepEqual(await input('confirm'),expected('ShowModal'));
    await page.waitForFunction(()=>document.activeElement?.matches('[data-radial-select="ymcc"]'));
  };
  const closed=async()=>{await modal.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement?.matches('[data-radial-edit]'));};
  await open();
  assert.deepEqual(await input('confirm'),[],'Already-selected sector is a no-op');
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(second),true);
  const cover=()=>page.evaluate(()=>{
    const panel=document.createElement('div');panel.id='radial-editor-cover';panel.dataset.gpModal='';
    panel.style.cssText='position:fixed;inset:0;z-index:99999';
    panel.append(document.createElement('button'));document.body.append(panel);
  });
  const uncover=()=>page.locator('#radial-editor-cover').evaluate(el=>el.remove());
  const writes=()=>page.evaluate(()=>window.__previewCalls.filter(row=>row.cmd==='settings.write').length);
  await cover();
  assert.deepEqual(await input('confirm'),[]);
  await second.press('Space');
  assert.equal(await first.getAttribute('aria-pressed'),'true','A covered editor cannot change the selected sector');
  assert.deepEqual(await sounds(),[]);
  await uncover();
  await second.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  assert.equal(await name.inputValue(),'Windows');
  const children=modal.locator('.child-list [data-radial-select]');
  await children.first().focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(children.nth(1)),true);
  const childLabel=(await children.nth(1).innerText()).split('编辑')[0].trim();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  assert.equal(await name.inputValue(),childLabel);
  assert.deepEqual(await input('confirm'),[],'The same child does not produce another selection cue');
  await clear();
  await modal.getByRole('button',{name:'编辑 呼出 YMCC',exact:true}).tap();
  assert.deepEqual(await sounds(),expected('InnerTabs'));
  const enabled=modal.getByRole('button',{name:'已启用',exact:true});
  await enabled.focus();
  assert.deepEqual(await input('confirm'),expected('ToggleOff'));
  assert.equal(await modal.getByRole('button',{name:'已停用',exact:true}).getAttribute('aria-pressed'),'false');
  const dropdown=modal.locator('.dd-trigger');
  await dropdown.focus();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await page.getByRole('listbox').waitFor();
  await second.evaluate(el=>el.focus({preventScroll:true}));
  await second.press('Space');
  assert.equal(await first.getAttribute('aria-pressed'),'true','The open dropdown owns activation ahead of the sector list');
  assert.deepEqual(await input('back'),expected('DefaultOk'),'B belongs only to the dropdown');
  assert.equal(await modal.count(),1);
  await second.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await clear();
  await modal.getByRole('button',{name:'编辑 呼出 YMCC',exact:true}).tap();
  assert.deepEqual(await sounds(),expected('InnerTabs'),'A disabled runtime sector must still be editable by touch');
  assert.equal(await first.getAttribute('aria-pressed'),'true');

  await name.fill('轮盘回执');
  const original=await saved();
  const writesBeforeSave=await writes();
  await action('apply').focus();await cover();
  assert.deepEqual(await input('confirm'),[]);
  await action('apply').press('Space');
  assert.equal(await writes(),writesBeforeSave,'A covered save button cannot dispatch a write');
  assert.deepEqual(await saved(),original);
  assert.deepEqual(await sounds(),[]);
  await uncover();
  await page.evaluate(()=>{window.__fixture.scrollSaveDelay=1400;});
  await action('apply').focus();
  assert.deepEqual(await input('confirm'),[],'Save cannot play before acknowledgement');
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-editor-action="apply"]')].some(el=>el.textContent.includes('保存中')));
  await name.evaluate(el=>{el.value='无效的晚输入';el.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal(await name.inputValue(),'轮盘回执','An in-flight save cannot admit a new name draft');
  assert.deepEqual(await input('back'),[],'B during save does not close the editor');
  assert.equal(await modal.count(),1);
  await modal.getByRole('status').filter({hasText:'已保存轮盘菜单'}).waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await page.evaluate(()=>{window.__fixture.scrollSaveDelay=0;});
  const committed=await saved();
  assert.equal(committed.revision,original.revision+1);
  assert.equal(committed.pages[0].items[0].label,'轮盘回执');
  await page.evaluate(()=>window.__sectionFeedback.concurrentRadialEdit());
  await name.fill('冲突草稿');
  await action('apply').focus();
  await input('confirm');
  await modal.getByRole('status').filter({hasText:'已在其他窗口修改'}).waitFor();
  assert.deepEqual(await sounds(),[]);
  assert.equal((await saved()).pages[0].items[0].label,'轮盘回执');
  assert.equal(await name.inputValue(),'冲突草稿');
  await action('discard').focus();
  await input('confirm');
  assert.equal(await name.inputValue(),'轮盘回执');
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  const retained=await saved();
  assert.equal(retained.feedback,true);
  await action('restore').focus();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('confirm'),[],'Repeating default restore is a no-op');
  assert.deepEqual(await saved(),retained,'Restore only changes the editor draft');
  await page.evaluate(()=>{window.__fixture.scrollSaveDelay=1400;});
  await action('apply').focus();
  assert.deepEqual(await input('confirm'),[]);
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-editor-action="apply"]')].some(el=>el.textContent.includes('保存中')));
  await cover();
  await modal.getByRole('status').filter({hasText:'已保存轮盘菜单'}).waitFor();
  assert.deepEqual(await sounds(),[],'A valid write can settle under a later cover without replaying its cue');
  assert.equal((await saved()).feedback,true,'Restoring menu content cannot turn off the outer touch-feedback setting');
  assert.equal((await saved()).revision,retained.revision+1);
  await uncover();
  await page.evaluate(()=>{window.__fixture.scrollSaveDelay=0;});
  assert.deepEqual(await input('back'),expected('HideModal'));
  await closed();

  await open();
  await clear();
  await action('close').tap();
  await closed();
  assert.deepEqual(await sounds(),expected('HideModal'));
  await open();
  assert.deepEqual(await input('back',[2,2,9]),[],'Old B can close but never plays');
  await closed();
  await clear();
  await entry.evaluate(el=>el.click());
  await modal.waitFor();
  assert.deepEqual(await sounds(),[]);
  assert.deepEqual(await input('back'),[],'Programmatic open has no closing cue');
  await closed();

  await open();
  const record=modal.locator('[data-radial-record]');
  await page.waitForFunction(()=>window.__editorWidthFixture.owner.startsWith('radial-editor-'));
  await record.focus();
  const recordOpening=await input('confirm');
  await page.locator('.editor-overlay').waitFor();
  await page.waitForFunction(()=>window.__editorWidthFixture.owner.startsWith('controller-editor-'));
  await page.locator('.editor-save-state').filter({hasText:'正在新建'}).waitFor();
  assert.ok(recordOpening.length<=1);
  assert.deepEqual(await sounds(),expected('ShowModal'),'Recorder presentation, not the parent button, owns the cue');
  const unsaved=page.getByRole('dialog',{name:'退出前保存修改'});
  assert.deepEqual(await input('back'),expected('ShowModal'),'Only the unsaved prompt opens');
  await unsaved.waitFor();
  await unsaved.locator('[data-close-choice="save"]').focus();
  assert.deepEqual(await input('confirm'),[],'An unfinished input cannot be saved and must stay silent');
  await unsaved.getByRole('alert').waitFor();
  assert.deepEqual(await input('back'),expected('HideModal'));
  await unsaved.waitFor({state:'detached'});
  assert.deepEqual(await input('back'),expected('ShowModal'));
  const discardRecorder=unsaved.getByRole('button',{name:'放弃变动并退出'});
  await discardRecorder.focus();
  await input('confirm');
  await page.locator('.editor-overlay').waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('HideModal'),'Discard closes only the recorder branch; no stacked close cue');
  await page.waitForFunction(()=>document.activeElement?.matches('[data-radial-record]'));
  assert.equal(await modal.count(),1);
  assert.deepEqual(await input('back'),expected('HideModal'));
  await closed();

  const feedbackSwitch=page.locator('.setting-row').filter({hasText:'触觉反馈'}).getByRole('button');
  assert.equal(await feedbackSwitch.getAttribute('aria-pressed'),'true');
  await page.evaluate(()=>window.__sectionFeedback.concurrentRadialEdit());
  await feedbackSwitch.focus();
  await input('confirm');
  await page.getByRole('status').filter({hasText:'已在其他窗口修改'}).waitFor();
  assert.equal(await feedbackSwitch.getAttribute('aria-pressed'),'false');
  assert.deepEqual(await sounds(),[],'Readback matching a rejected toggle is not a successful write');
  const current=await saved();
  await feedbackSwitch.focus();
  await input('confirm');
  await page.waitForFunction(()=>[...document.querySelectorAll('.setting-row')].some(row=>row.textContent.includes('触觉反馈')&&row.querySelector('button')?.getAttribute('aria-pressed')==='true'));
  assert.deepEqual(await sounds(),expected('ToggleOn'));
  assert.equal((await saved()).revision,current.revision+1);

  const hold=page.getByRole('slider',{name:'长按呼出时长'});
  const applyHold=page.getByRole('button',{name:'应用长按时长'});
  const priorHold=(await saved()).holdMs;
  await hold.focus();
  await input('confirm');
  assert.deepEqual(await input('nav-right'),expected('SliderUp'));
  await input('confirm');
  assert.equal((await saved()).holdMs,priorHold,'Slider edits its draft before applying');
  const beforeCoveredWrite=await writes(),beforeCoveredPreview=await requests();
  await cover();await clear();
  await applyHold.dispatchEvent('click');
  await preview.dispatchEvent('click');
  assert.equal(await writes(),beforeCoveredWrite,'Covered hold application cannot write');
  assert.deepEqual(await requests(),beforeCoveredPreview,'Covered preview cannot issue a Native request');
  assert.deepEqual(await sounds(),[]);
  await uncover();
  await applyHold.focus();
  await input('confirm');
  await applyHold.evaluate(el=>{if(!el.disabled)throw Error('Hold draft was not committed');});
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal((await saved()).holdMs,priorHold+50);
}
async function themeSelectionFeedback(page,input,expected,checkCovered=false){
  const blue=page.getByRole('button',{name:'蓝黑',exact:true});
  const red=page.getByRole('button',{name:'红黑',exact:true});
  const yellow=page.getByRole('button',{name:'黄黑',exact:true});
  const theme=()=>page.locator('html').getAttribute('data-theme');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const arm=reply=>page.evaluate(reply=>Object.assign(window.__settingsFeedback,{themeReply:reply,hold:true}),reply);
  const held=()=>page.waitForFunction(()=>typeof window.__settingsFeedback.release==='function');
  const release=()=>page.evaluate(()=>window.__settingsFeedback.release());
  await page.evaluate(()=>{window.__settingsFeedback.themeWrites=[];});
  await blue.focus();
  assert.deepEqual(await input('confirm'),[],'The current theme is not another commit');
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await red.evaluate(el=>document.activeElement===el),true);
  await arm('match');
  assert.deepEqual(await input('confirm'),[],'Selecting a theme cannot confirm before readback');
  await held();assert.equal(await theme(),'blue-black');
  await release();await page.waitForFunction(()=>document.documentElement.dataset.theme==='red-black');
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  for(const mode of ['fail','mismatch','match']){
    await arm(mode);await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
    await yellow.tap();await held();assert.equal(await theme(),'red-black');assert.deepEqual(await sounds(),[]);
    await release();await page.waitForFunction(()=>document.querySelector('[data-settings-section="appearance"][aria-pressed=true]')&&[...document.querySelectorAll('.seg-btn')].some(e=>e.textContent.trim()==='黄黑'&&!e.disabled));
    assert.equal(await theme(),mode==='match'?'cyberpunk':'red-black');
    assert.deepEqual(await sounds(),mode==='match'?expected('DefaultOk'):[]);
  }
  if(!checkCovered){
    assert.deepEqual(await page.evaluate(()=>window.__settingsFeedback.themeWrites),['red-black','cyberpunk','cyberpunk','cyberpunk']);
    await blue.tap();await page.waitForFunction(()=>document.documentElement.dataset.theme==='blue-black');
    await page.evaluate(()=>{window.__settingsFeedback.themeWrites=undefined;});
    return;
  }
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await blue.focus();await arm('match');
  assert.deepEqual(await input('confirm'),[]);await held();
  await page.evaluate(()=>{
    const cover=document.createElement('section');cover.id='fixture-theme-cover';cover.dataset.gpModal='';
    cover.style.cssText='position:fixed;inset:0;z-index:99999';cover.append(document.createElement('button'));
    document.body.append(cover);
  });
  await release();await page.waitForFunction(()=>document.documentElement.dataset.theme==='blue-black');
  await page.locator('#fixture-theme-cover').evaluate(el=>el.remove());
  assert.deepEqual(await sounds(),[],'The covered action is saved but cannot confirm from behind the new modal');

  await arm('match');await clear();await red.tap();await held();
  await page.evaluate(()=>{window.__sectionFeedback.setSound(false);window.__sectionFeedback.setSound(true);});
  await release();await page.waitForFunction(()=>document.documentElement.dataset.theme==='red-black');
  assert.deepEqual(await sounds(),[],'Re-enabling sound does not revive the held confirmation');
  await clear();await blue.tap();await page.waitForFunction(()=>document.documentElement.dataset.theme==='blue-black');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'A new uncovered action still confirms');
  assert.deepEqual(await page.evaluate(()=>window.__settingsFeedback.themeWrites),
    ['red-black','cyberpunk','cyberpunk','cyberpunk','blue-black','red-black','blue-black']);
  await page.evaluate(()=>{window.__settingsFeedback.themeWrites=undefined;});
}
async function monitorSelectionFeedback(page,input,expected){
  const modes=page.locator('.monitor-overview-output-modes');
  const manual=modes.getByRole('button',{name:'自定义监控',exact:true});
  const rtss=modes.getByRole('button',{name:'RTSS监控',exact:true});
  const simple=page.locator('.monitor-overview-rtss').getByRole('button',{name:'极端简单',exact:true});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const read=()=>page.evaluate(()=>({writes:window.__monitorWriteFixture.writes.slice(),applies:window.__monitorWriteFixture.applies.slice(),...window.__monitorPreview}));
  const writesBefore=(await read()).writes.length;
  const hold=ports=>page.evaluate(ports=>{for(const port of ports)window.__monitorWriteFixture['next'+port]=()=>new Promise((resolve,reject)=>{window['__releaseMonitor'+port]=ok=>{delete window['__releaseMonitor'+port];if(ok)resolve();else reject(Error('fixture rejected '+port));};});},ports);
  const wait=port=>page.waitForFunction(port=>typeof window['__releaseMonitor'+port]==='function',port);
  const release=(port,ok)=>page.evaluate(([p,ok])=>window['__releaseMonitor'+p](ok),[port,ok]);
  await manual.focus();assert.deepEqual(await input('confirm'),[],'The current output is not a new operation');
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await rtss.evaluate(el=>document.activeElement===el),true);
  await hold(['Save','Apply']);assert.deepEqual(await input('confirm'),[]);await wait('Save');
  assert.equal((await read()).preferences.output,'ymcc');
  await release('Save',true);await wait('Apply');assert.deepEqual(await sounds(),[]);
  assert.equal((await read()).preferences.output,'rtss');
  await release('Apply',true);await page.waitForFunction(()=>document.querySelector('.monitor-overview-rtss .seg-btn:enabled'));
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await clear();await hold(['Save','Apply']);await simple.tap();await wait('Save');assert.deepEqual(await sounds(),[]);
  await release('Save',true);await wait('Apply');await release('Apply',false);
  await page.locator('.monitor-overview-error').waitFor();assert.deepEqual(await sounds(),[]);
  assert.equal((await read()).preferences.rtssTemplate,'J','Keep saved intent even if application failed');
  assert.deepEqual((await read()).writes.slice(writesBefore),['rtss:W','rtss:J']);
  await clear();await simple.tap();await page.locator('.monitor-overview-error').waitFor({state:'hidden'});
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Retry applies the same saved intent without a second write');
  await page.evaluate(()=>{window.__monitorWriteFixture.mismatch=true;});
  await clear();await manual.tap();await page.locator('.monitor-overview-error').waitFor();
  assert.deepEqual(await sounds(),[]);assert.deepEqual((await read()).applies,['rtss:W','rtss:J','rtss:J']);
  assert.equal((await read()).preferences.output,'rtss');
  await clear();await manual.tap();await page.locator('[data-monitor-edit]').waitFor();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await hold(['Apply']);await clear();await rtss.tap();await wait('Apply');
  await page.evaluate(()=>window.dispatchEvent(new Event('ipc:window.hidden')));
  await release('Apply',true);await page.waitForFunction(()=>document.querySelector('.monitor-overview-rtss .seg-btn:enabled'));
  assert.equal((await read()).applied,'rtss');
  assert.deepEqual(await sounds(),[],'A retired presentation cannot announce a successful apply');
  await page.evaluate(()=>{window.dispatchEvent(new Event('ipc:window.shown'));window.dispatchEvent(new Event('ipc:window.focus'));});
  await manual.tap();await page.locator('[data-monitor-edit]').waitFor();
}
async function monitorDropdownFeedback(page,input,expected){
  const trigger=page.locator('.monitor-overview-visibility .dd-trigger');
  const list=page.locator('[role=listbox]:not([inert])');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const writes=()=>page.evaluate(()=>window.__monitorWriteFixture.writes.length);
  const saved=()=>page.evaluate(()=>window.__monitorPreview.preferences.ymcc.visibility);
  const hold=()=>page.evaluate(()=>{window.__monitorWriteFixture.nextSave=()=>new Promise((resolve,reject)=>{
    window.__releaseChoice=ok=>{delete window.__releaseChoice;if(ok)resolve();else reject(Error('fixture rejected choice'));};
  });});
  const held=()=>page.waitForFunction(()=>typeof window.__releaseChoice==='function');
  const release=ok=>page.evaluate(ok=>window.__releaseChoice(ok),ok);
  const ready=()=>page.waitForFunction(()=>document.querySelector('.monitor-overview-visibility .dd-trigger:enabled'));
  await ready();
  await page.locator('.monitor-overview-controls [role="switch"]').nth(0).focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await trigger.evaluate(el=>document.activeElement===el),true);
  const before=await trigger.innerText(), initial=await saved(), count=await writes();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await list.waitFor();
  assert.deepEqual(await input('confirm'),[],'Confirming the current value is silent');
  assert.equal(await writes(),count);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('back'),expected('DefaultOk'));
  assert.equal(await trigger.evaluate(el=>document.activeElement===el),true);
  assert.equal(await writes(),count);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  await hold();
  const during=await input('confirm');
  await held();
  assert.deepEqual(during,[],'A on a changed option must wait for the matching write receipt');
  assert.equal(await trigger.innerText(),before);
  assert.equal(await saved(),initial);
  await release(true);await ready();
  assert.notEqual(await saved(),initial);
  assert.notEqual(await trigger.innerText(),before);
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await writes(),count+1);
  const accepted=await trigger.innerText(), acceptedValue=await saved();
  for(const mismatch of [false,true]){
    await hold();
    await trigger.tap();await list.waitFor();await clear();
    await list.getByRole('option').filter({hasText:before}).tap();
    await held();assert.deepEqual(await sounds(),[]);
    if(mismatch)await page.evaluate(()=>{window.__monitorWriteFixture.mismatch=true;});
    await release(mismatch);await ready();
    await page.locator('.monitor-overview-error').waitFor();
    assert.equal(await trigger.innerText(),accepted);
    assert.equal(await saved(),acceptedValue);
    assert.deepEqual(await sounds(),[]);
  }
  await clear();await page.getByRole('switch',{name:'弹出提示'}).tap();
  await page.locator('.monitor-overview-error').waitFor({state:'hidden'});
  await page.waitForFunction(count=>window.__monitorWriteFixture.writes.length===count+4,count);
  assert.equal(await saved(),acceptedValue,'A different edit cannot carry a previously rejected value');

  await trigger.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  const crosshair=page.locator('.monitor-overview-crosshair .dd-trigger');
  assert.equal(await crosshair.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  await hold();assert.deepEqual(await input('confirm'),[]);await held();
  await page.evaluate(()=>{
    const cover=document.createElement('div');cover.id='monitor-choice-cover';cover.dataset.gpModal='covered';
    cover.style.cssText='position:fixed;inset:0;z-index:9999';document.body.append(cover);
  });
  await release(true);await ready();
  assert.equal(await page.evaluate(()=>window.__monitorPreview.preferences.ymcc.crosshair),'dot');
  assert.deepEqual(await sounds(),[],'A matching receipt cannot play from under a newer modal');
  await page.evaluate(()=>document.getElementById('monitor-choice-cover').remove());
  assert.deepEqual(await sounds(),[],'A suppressed receipt cannot replay on uncover');
}
async function monitorLayerFeedback(page,input,expected){
  const entry=page.locator('[data-monitor-edit]');
  const visibility=page.locator('.monitor-overview-visibility .dd-trigger');
  const rtss=page.getByRole('button',{name:'RTSS监控',exact:true});
  const ymcc=page.getByRole('button',{name:'自定义监控',exact:true});
  const editor=page.locator('[data-gp-modal="monitor-editor"]');
  const back=editor.getByRole('button',{name:'返回',exact:true});
  const initialTemplate=await entry.evaluate(()=>document.querySelector('[data-monitor-overview-template][aria-pressed="true"]').dataset.monitorOverviewTemplate);
  const otherTemplate=initialTemplate==='A'?'B':'A';
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const writes=()=>page.evaluate(()=>window.__monitorWriteFixture.writes.length);
  const applied=()=>page.evaluate(()=>window.__monitorPreview.applied);
  const lateClick=el=>el.evaluate(node=>node.click());
  const cover=()=>page.evaluate(()=>{
    const overlay=document.createElement('div');overlay.id='monitor-test-cover';overlay.dataset.gpModal='test-cover';
    overlay.style.cssText='position:fixed;inset:0;z-index:9999';
    const button=overlay.appendChild(document.createElement('button'));button.textContent='Test cover';
    document.body.append(overlay);button.focus();
  });
  const uncover=()=>page.evaluate(()=>document.querySelector('#monitor-test-cover')?.remove());
  const coverOwnsFocus=()=>page.evaluate(()=>document.activeElement?.parentElement?.id==='monitor-test-cover');
  const count=await writes();
  await visibility.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await clear();await lateClick(rtss);
  assert.equal(await writes(),count,'An open dropdown rejects an old output activation before any write');
  await lateClick(page.locator(`[data-monitor-overview-template="${otherTemplate}"]`));
  assert.equal(await writes(),count,'An open dropdown rejects an old template activation');
  await lateClick(entry);assert.equal(await editor.count(),0,'An open dropdown blocks an old edit activation');
  assert.deepEqual(await sounds(),[]);
  await input('back');await page.locator('[role=listbox]:not([inert])').waitFor({state:'hidden'});
  await visibility.focus();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await entry.evaluate(node=>node===document.activeElement),true);
  assert.deepEqual(await input('confirm'),expected('ShowModal'));
  await back.waitFor();
  await cover();await clear();await lateClick(back);assert.equal(await editor.count(),1,'A covered editor cannot start closing');
  assert.equal(await coverOwnsFocus(),true);assert.deepEqual(await sounds(),[]);
  await lateClick(editor.locator(`[data-monitor-template="${otherTemplate}"]`));
  assert.equal(await writes(),count,'A covered editor cannot start saving a template');
  await uncover();await back.focus();assert.deepEqual(await input('back'),expected('HideModal'));
  await entry.waitFor();await page.waitForFunction(()=>document.activeElement?.matches('[data-monitor-edit]'));

  await entry.tap();await back.waitFor();
  await page.evaluate(()=>{window.__monitorWriteFixture.nextSave=()=>new Promise(resolve=>{window.__releaseMonitorLayerSave=resolve;});});
  await clear();await editor.locator(`[data-monitor-template="${otherTemplate}"]`).tap();
  await page.waitForFunction(()=>typeof window.__releaseMonitorLayerSave==='function');
  await back.tap();await editor.locator('[data-monitor-editor-viewport][inert]').waitFor();
  await cover();await page.evaluate(()=>window.__releaseMonitorLayerSave());
  await editor.waitFor({state:'detached'});await entry.waitFor();
  assert.equal(await page.evaluate(()=>window.__monitorPreview.preferences.ymccTemplate),otherTemplate,'Closing does not undo an admitted edit');
  assert.deepEqual(await sounds(),[],'The covered save and close cannot confirm');
  assert.equal(await coverOwnsFocus(),true,'Completion never steals focus from the new owner');
  await uncover();await page.locator(`[data-monitor-overview-template="${initialTemplate}"]`).tap();
  await page.waitForFunction(value=>document.querySelector(`[data-monitor-overview-template="${value}"][aria-pressed="true"]:enabled`),initialTemplate);
  assert.deepEqual(await sounds(),expected('InnerTabs'),'A fresh template change still gets its own cue');

  const outputCount=await writes();
  await ymcc.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await rtss.evaluate(node=>node===document.activeElement),true);
  await page.evaluate(()=>{window.__monitorWriteFixture.nextApply=()=>new Promise(resolve=>{window.__releaseMonitorLayerApply=resolve;});});
  assert.deepEqual(await input('confirm'),[]);
  await page.waitForFunction(()=>typeof window.__releaseMonitorLayerApply==='function');
  await cover();await page.evaluate(()=>window.__releaseMonitorLayerApply());
  await page.waitForFunction(()=>document.querySelector('.monitor-overview-rtss .seg-btn:enabled'));
  assert.equal(await applied(),'rtss','An admitted output change still applies under a cover');
  assert.equal(await writes(),outputCount+1);assert.deepEqual(await sounds(),[],'The old layer cannot announce a late apply');
  assert.equal(await coverOwnsFocus(),true);
  await uncover();assert.deepEqual(await sounds(),[],'Removing a cover never replays an old cue');
  await ymcc.focus();assert.deepEqual(await input('confirm',null),[],'Missing cue provenance does not block an admitted action');
  await entry.waitFor();assert.equal(await applied(),'ymcc');assert.equal(await writes(),outputCount+2);
  await page.evaluate(()=>{window.__monitorWriteFixture.applies.length=0;});
}
async function monitorEditorFeedback(page,input,expected){
  await monitorLayerFeedback(page,input,expected);
  await monitorDropdownFeedback(page,input,expected);
  await monitorSelectionFeedback(page,input,expected);
  const entry=page.locator('[data-monitor-edit]');
  const modal=page.getByRole('dialog',{name:'编辑自定义监控'});
  const viewport=modal.locator('[data-monitor-editor-viewport]');
  const back=modal.getByRole('button',{name:'返回',exact:true});
  const appearance=modal.locator('[data-settings-section="appearance"]');
  const radius=modal.getByRole('slider',{name:'圆角',exact:true});
  const original=modal.getByRole('button',{name:'原始尺寸',exact:true});
  const fit=modal.getByRole('button',{name:'完整可见',exact:true});
  const reset=modal.locator('.monitor-fields-reset');
  const popup=page.getByRole('switch',{name:'弹出提示',exact:true});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const active=el=>el.evaluate(node=>node===document.activeElement);
  const closed=async()=>{await modal.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement?.matches('[data-monitor-edit]'));};
  const holdSave=()=>page.evaluate(()=>{window.__monitorWriteFixture.nextSave=()=>new Promise((resolve,reject)=>{
    window.__resumeMonitorSave=ok=>{delete window.__resumeMonitorSave;if(ok)resolve();else reject(Error('monitor-fixture-rejected'));};
  });});
  const held=()=>page.waitForFunction(()=>typeof window.__resumeMonitorSave==='function');
  const release=ok=>page.evaluate(ok=>window.__resumeMonitorSave(ok),ok);
  const open=async()=>{
    await entry.focus();
    assert.deepEqual(await input('confirm'),expected('ShowModal'),'A opens the visible editor with just the modal cue');
    await page.waitForFunction(()=>document.activeElement?.matches('.monitor-editor-close'));
  };
  const tap=async(el,cue)=>{await clear();await el.tap();assert.deepEqual(await sounds(),cue?expected(cue):[]);};
  await open();
  const fields=modal.locator('[data-settings-section="fields"]');
  const preset=modal.getByRole('slider',{name:'数据预设',exact:true});
  const readPreset=()=>page.evaluate(()=>({
    count:window.__monitorWriteFixture.writes.length,
    preferences:window.__monitorPreview.preferences,
  }));
  await fields.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  const presetTrail=[];
  for(let i=0;i<4 && !await active(preset);i++){
    assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    presetTrail.push(await page.evaluate(()=>document.activeElement?.outerHTML.slice(0,220)));
  }
  assert.equal(await active(preset),true,'Direction path to the data preset: '+presetTrail.join(' → '));
  const beforePreset=await readPreset();
  const presetStep=Number(await preset.inputValue());
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('nav-right'),expected('SliderUp'));
  assert.equal(Number(await preset.inputValue()),presetStep+1);
  assert.deepEqual(await readPreset(),beforePreset,'A direction step changes only the local slider draft');
  assert.deepEqual(await input('back'),[]);
  assert.equal(Number(await preset.inputValue()),presetStep);
  assert.deepEqual(await readPreset(),beforePreset,'B cancels without saving preset fields');
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.equal(await active(fields),true);
  const presetTrack=modal.locator('.monitor-data-preset-slider');
  const presetLabel=()=>presetTrack.locator('.slider-val').textContent();
  const presetReady=()=>page.waitForFunction(()=>document.querySelector('.monitor-data-preset-slider input:enabled'));
  const stepTo=async cue=>{await preset.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    assert.deepEqual(await input(cue==='SliderUp'?'nav-right':'nav-left'),expected(cue));};
  await preset.focus();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('confirm'),expected('DefaultOk'),'Unchanged A is only the edit-mode cue');
  assert.deepEqual(await readPreset(),beforePreset);

  await stepTo('SliderUp');
  assert.equal((await presetLabel()).trim(),'简约');
  await holdSave();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'),'A exits editing without a second preset sound');
  await held();
  assert.equal((await readPreset()).preferences.ymcc.dataPreset,'minimal');
  await clear();await release(true);await presetReady();
  assert.deepEqual(await sounds(),[],'The preset receipt does not replay the edit cue');
  const afterA=await readPreset();
  assert.equal(afterA.count,beforePreset.count+1);
  assert.equal(afterA.preferences.ymcc.dataPreset,'simple');
  assert.deepEqual(afterA.preferences.ymcc.fields,beforePreset.preferences.ymcc.dataPresetFields.simple);
  assert.deepEqual(afterA.preferences.ymccTemplates.A,beforePreset.preferences.ymccTemplates.A);

  const bounds=await preset.boundingBox();
  const touchPreset=async x=>{await clear();await preset.tap({position:{x:Math.round(bounds.width*x),y:Math.floor(bounds.height/2)}});};
  await holdSave();await touchPreset(.03);await held();
  assert.deepEqual(await sounds(),expected('SliderDown'),'Touch release plays one directional slider cue');
  assert.equal((await readPreset()).preferences.ymcc.dataPreset,'simple');
  await release(true);await presetReady();
  assert.equal((await readPreset()).preferences.ymcc.dataPreset,'minimal');
  assert.equal((await readPreset()).count,afterA.count+1);
  assert.deepEqual(await sounds(),expected('SliderDown'));
  await touchPreset(.03);
  assert.deepEqual(await sounds(),[],'Tapping the same step is silent');
  assert.equal((await readPreset()).count,afterA.count+1);
  const touch=await page.context().newCDPSession(page);
  try{
    const track=await preset.boundingBox();
    await clear();
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:track.x+12,y:track.y+track.height/2}]});
    await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:track.x+track.width*.65,y:track.y+track.height/2}]});
    await page.waitForFunction(step=>Number(document.querySelector('.monitor-data-preset-slider input').value)>step,presetStep);
    assert.equal((await readPreset()).count,afterA.count+1,'Dragging has not entered the save queue');
    assert.deepEqual(await sounds(),[],'Dragging does not play before release');
    await touch.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
    assert.equal(Number(await preset.inputValue()),presetStep);
    assert.equal((await readPreset()).count,afterA.count+1);
    assert.deepEqual(await sounds(),[]);
  }finally{await touch.detach();}

  for(const reply of ['reject','mismatch']){
    const before=await readPreset();
    await stepTo('SliderUp');await holdSave();
    if(reply==='mismatch')await page.evaluate(()=>{window.__monitorWriteFixture.mismatch=true;});
    assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    await held();await clear();await release(reply==='mismatch');await presetReady();
    assert.deepEqual(await sounds(),[]);
    assert.equal(Number(await preset.inputValue()),presetStep);
    assert.deepEqual(await readPreset(),{count:before.count+1,preferences:before.preferences});
  }
  await stepTo('SliderUp');
  await page.evaluate(()=>window.dispatchEvent(new Event('ipc:window.hidden')));
  await page.waitForFunction(step=>Number(document.querySelector('.monitor-data-preset-slider input').value)===step,presetStep);
  const retired=await readPreset();
  await preset.evaluate(el=>{el.value='2';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));});
  assert.deepEqual(await readPreset(),retired,'Late browser input/change cannot restart a hidden edit');
  await page.evaluate(()=>{window.dispatchEvent(new Event('ipc:window.shown'));window.dispatchEvent(new Event('ipc:window.focus'));});
  // Clear the failed-save state via a genuine retry before exercising normal close.
  await stepTo('SliderUp');assert.deepEqual(await input('confirm'),expected('DefaultOk'));await presetReady();
  assert.equal((await readPreset()).preferences.ymcc.dataPreset,'simple');
  await stepTo('SliderDown');
  await page.evaluate(()=>{
    const p=window.__monitorPreview.preferences;
    return window.__monitorSetPreferences({...p,ymccTemplateRevision:(p.ymccTemplateRevision??0)+1,ymcc:{...p.ymcc,font:'mono'}});
  });
  assert.equal(Number(await preset.inputValue()),presetStep+1,'A new template revision invalidates the old edit');
  const newBank=await readPreset();
  await preset.evaluate(el=>{el.value='0';el.dispatchEvent(new Event('change',{bubbles:true}));});
  assert.deepEqual(await readPreset(),newBank);
  await stepTo('SliderDown');
  await tap(back,null);
  await closed();
  assert.equal((await readPreset()).preferences.ymcc.dataPreset,'simple','Closing the editor drops the unconfirmed draft');

  await open();
  const list=page.locator('[role=listbox]:not([inert])');
  async function selectChoice(label,key,withPad){
    const trigger=modal.getByRole('button',{name:label,exact:true});
    const prev=await page.evaluate(key=>window.__monitorPreview.preferences.ymcc[key],key);
    const priorWrites=await page.evaluate(()=>window.__monitorWriteFixture.writes.length);
    await trigger.focus();
    assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    await list.waitFor();
    await holdSave();
    if(withPad){
      assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      assert.deepEqual(await input('confirm'),[]);
    }else{
      await clear();
      await list.locator('[role=option][aria-selected=false]').first().tap();
    }
    await held();assert.deepEqual(await sounds(),[]);
    assert.equal(await page.evaluate(key=>window.__monitorPreview.preferences.ymcc[key],key),prev);
    await release(true);
    await page.waitForFunction(([label,key,prev])=>document.querySelector(`.dd-trigger[aria-label="${label}"]:enabled`) && window.__monitorPreview.preferences.ymcc[key]!==prev,[label,key,prev]);
    assert.deepEqual(await sounds(),expected('DefaultOk'),label);
    assert.equal(await page.evaluate(()=>window.__monitorWriteFixture.writes.length),priorWrites+1);
  }
  await selectChoice('监控出现','visibility',true);
  await selectChoice('屏幕准星','crosshair',false);
  await selectChoice('监控样式','layout',true);
  await selectChoice('正文字体','font',false);
  await selectChoice('FPS 大字字体','fpsFont',true);

  const picture=modal.locator('.monitor-image-underlay--top .dd-trigger');
  await page.evaluate(()=>{window.__fixture.monitorUnderlayPicker={opens:0,png:''};});
  await picture.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await holdSave();
  await clear();await list.getByRole('option',{name:'自定义图片',exact:true}).tap();
  await held();
  assert.equal(await page.evaluate(()=>window.__fixture.monitorUnderlayPicker.opens),1,'The picker opens without waiting for the preference write');
  assert.deepEqual(await sounds(),[],'Canceling the file selection does not confirm an import');
  await release(true);
  await page.waitForFunction(()=>document.querySelector('.monitor-image-underlay--top .dd-trigger:enabled') && window.__monitorPreview.preferences.ymcc.underlayPreset==='custom');
  assert.equal(await page.evaluate(()=>window.__monitorPreview.preferences.ymcc.underlay),'none');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Only the custom mode was accepted');
  const browse=modal.getByRole('button',{name:'选择图片',exact:true});
  const imageState=()=>page.evaluate(()=>({image:window.__monitorPreview.preferences.ymcc.underlayImage,
    writes:window.__monitorWriteFixture.writes.length,opens:window.__fixture.monitorUnderlayPicker.opens}));
  const pickerImage=color=>page.evaluate(color=>{
    if (!color) { window.__fixture.monitorUnderlayPicker.png='';return; }
    const canvas=document.createElement('canvas');canvas.width=8;canvas.height=8;
    const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,8,8);
    window.__fixture.monitorUnderlayPicker.png=canvas.toDataURL('image/png').split(',')[1];
  },color);
  await pickerImage('red');
  await picture.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(browse),true,'Right reaches the explicit picture picker');
  await holdSave();
  assert.deepEqual(await input('confirm'),[],'A must not confirm before the image is saved');
  await held();assert.deepEqual(await sounds(),[]);await release(true);
  await page.waitForFunction(()=>window.__monitorPreview.preferences.ymcc.underlay==='custom');
  await browse.waitFor();
  const red=await imageState();
  assert.equal(red.opens,2);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Explicit A confirms only its own import');

  const importTouch=async(color,reply)=>{
    await pickerImage(color);await clear();await holdSave();await browse.tap();await held();
    assert.deepEqual(await sounds(),[],'Touch also waits for its own receipt');
    if(reply==='mismatch')await page.evaluate(()=>{window.__monitorWriteFixture.mismatch=true;});
    await release(reply!=='reject');await browse.waitFor();
  };
  await importTouch('green','saved');
  const green=await imageState();
  assert.notEqual(green.image,red.image);assert.equal(green.writes,red.writes+1);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Touch uses the same single confirmation');
  for(const color of ['green',null]){
    const before=await imageState();
    await pickerImage(color);await clear();await browse.tap();await browse.waitFor();
    assert.deepEqual(await imageState(),{...before,opens:before.opens+1},'Duplicate and cancel must not write');
    assert.deepEqual(await sounds(),[]);
  }
  await importTouch('white','reject');assert.deepEqual(await sounds(),[]);
  assert.equal((await imageState()).image,green.image);
  await importTouch('white','mismatch');assert.deepEqual(await sounds(),[]);
  assert.equal((await imageState()).image,green.image);

  await pickerImage('white');await clear();await holdSave();await browse.tap();await held();
  await page.evaluate(image=>{const p=structuredClone(window.__monitorPreview.preferences);
    p.ymcc.underlayImage=image;return window.__monitorSetPreferences(p);
  },red.image);
  await release(true);await browse.waitFor();
  assert.equal((await imageState()).image,red.image,'A queued import cannot overwrite a newer saved picture');
  assert.deepEqual(await sounds(),[],'Same-field conflict cannot confirm');

  await pickerImage('white');await clear();await holdSave();await browse.tap();await held();
  await page.evaluate(()=>{const cover=document.createElement('div');cover.id='monitor-underlay-cover';cover.dataset.gpModal='';cover.style='position:fixed;inset:0;z-index:99999';document.body.append(cover);});
  await release(true);await browse.waitFor();
  assert.notEqual((await imageState()).image,red.image,'A committed import may still take effect when covered');
  assert.deepEqual(await sounds(),[],'The covered editor cannot confirm late');
  await page.locator('#monitor-underlay-cover').evaluate(el=>el.remove());

  // A background mode change with its own auto-opened file must not confirm twice.
  await picture.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await clear();
  await list.getByRole('option',{name:'不使用',exact:true}).tap();
  await page.waitForFunction(()=>window.__monitorPreview.preferences.ymcc.underlayPreset==='none');
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await pickerImage('blue');await picture.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  const beforeMode=await imageState();
  await clear();await list.getByRole('option',{name:'自定义图片',exact:true}).tap();
  await page.waitForFunction(image=>window.__monitorPreview.preferences.ymcc.underlayImage!==image,beforeMode.image);
  await browse.waitFor();
  assert.equal((await imageState()).writes,beforeMode.writes+2);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'The mode owns the only cue for the combined path');
  await page.evaluate(()=>{delete window.__fixture.monitorUnderlayPicker;});
  await fit.focus();
  assert.deepEqual(await input('confirm'),[],'The selected preview mode is a no-op');
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(original),true);
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  assert.equal(await original.getAttribute('aria-pressed'),'true');
  await tap(fit,'InnerTabs');
  const dropdown=modal.locator('.monitor-image-underlay--top .dd-trigger');
  await dropdown.focus();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await list.waitFor();
  assert.deepEqual(await input('back'),expected('DefaultOk'),'Dropdown B must not dismiss the editor');
  assert.equal(await modal.count(),1);
  await radius.focus();
  await input('confirm');
  assert.deepEqual(await input('back'),[],'B exits slider edit before returning to the section');
  assert.equal(await active(radius),true);
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.equal(await active(appearance),true);
  assert.deepEqual(await input('back'),expected('HideModal'));
  await closed();

  await tap(entry,'ShowModal');
  await tap(back,'HideModal');
  await closed();
  await open();
  assert.deepEqual(await input('confirm'),expected('HideModal'),'A on Return owns only the dismiss cue');
  await closed();
  await tap(entry,'ShowModal');
  await clear();
  await page.keyboard.press('Escape');
  await closed();
  assert.deepEqual(await sounds(),expected('HideModal'));
  await clear();
  await entry.evaluate(el=>el.click());
  await page.waitForFunction(()=>document.activeElement?.matches('.monitor-editor-close'));
  assert.deepEqual(await sounds(),[],'Programmatic open must be silent');
  assert.deepEqual(await input('back'),[],'Programmatically opened editor has no sound pair');
  await closed();

  await open();
  const resetBank=await page.evaluate(()=>window.__monitorPreview.preferences.ymccTemplate);
  const resetRevision=()=>page.evaluate(bank=>window.__monitorPreview.preferences.ymccTemplateResets?.[bank]??0,resetBank);
  const resetBefore=await resetRevision();
  await holdSave();
  await reset.focus();
  assert.deepEqual(await input('confirm'),[],'Reset must not play before its write receipt');
  await held();
  assert.equal(await resetRevision(),resetBefore);
  await release(true);
  await page.waitForFunction(()=>document.querySelector('.monitor-fields-reset:enabled'));
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  const savedReset=await resetRevision();
  assert.ok(savedReset>resetBefore);
  await holdSave();
  await reset.focus();
  assert.deepEqual(await input('confirm'),[]);
  await held();
  await release(false);
  await page.waitForFunction(()=>document.querySelector('.monitor-fields-reset:enabled'));
  assert.deepEqual(await sounds(),[],'Failed reset must stay silent');
  assert.equal(await resetRevision(),savedReset);

  await fields.focus();
  await input('confirm');
  const groupTabs=modal.locator('.monitor-field-tab');
  const firstGroup=groupTabs.and(modal.locator('[aria-selected="true"]'));
  await firstGroup.focus();await clear();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  const where=()=>page.evaluate(()=>document.activeElement?.id);
  const secondId=await where();
  assert.match(secondId,/^monitor-field-tab-/);
  const second=modal.locator(`#${secondId}`);
  assert.equal(await second.getAttribute('aria-selected'),'false');
  const firstId=await firstGroup.getAttribute('id');
  const originalGroup=modal.locator(`#${firstId}`);
  await holdSave();assert.deepEqual(await input('confirm'),[]);await held();
  assert.equal(await second.getAttribute('aria-selected'),'false','A waits for saved group');
  await release(true);await second.and(modal.locator('[aria-selected="true"]')).waitFor();
  assert.deepEqual(await sounds(),expected('InnerTabs'));
  await clear();await holdSave();await originalGroup.tap();await held();
  assert.deepEqual(await sounds(),[],'Touch waits for saved group');
  await release(false);await modal.locator('.monitor-feedback--failed').waitFor({state:'attached'});
  assert.equal(await second.getAttribute('aria-selected'),'true');
  assert.deepEqual(await sounds(),[],'Failed group change stays silent');
  await holdSave();await originalGroup.tap();await held();await release(true);
  await originalGroup.and(modal.locator('[aria-selected="true"]')).waitFor();
  assert.deepEqual(await sounds(),expected('InnerTabs'));

  for(const [ok,old] of [[false,false],[true,false],[true,true]]){
    if(!await modal.count())await open();
    await holdSave();
    await popup.focus();
    assert.deepEqual(await input('confirm'),[]);
    await held();
    await back.focus();
    assert.deepEqual(await input('back'),[],'Closing must wait for edits to settle');
    assert.notEqual(await viewport.getAttribute('inert'),null);
    assert.deepEqual(await input('back'),[],'A repeated B during a flush cannot play');
    if(old)await page.evaluate(()=>window.dispatchEvent(new Event('ipc:window.hidden')));
    await release(ok);
    if(ok){
      await closed();
      assert.deepEqual(await sounds(),old?[]:expected('HideModal'),old?'Old window presentation must not acquire a closing sound':'Only the accepted close plays after the flush');
      if(old)await page.evaluate(()=>{
        window.dispatchEvent(new Event('ipc:window.shown'));
        window.dispatchEvent(new Event('ipc:window.focus'));
      });
    }
    else{
      await modal.getByRole('alert').filter({hasText:/监控修改未完成/}).waitFor();
      assert.equal(await viewport.getAttribute('inert'),null);
      await page.waitForFunction(()=>document.activeElement?.matches('.monitor-editor-close'));
      assert.deepEqual(await sounds(),[],'Failed close must restore focus without playing');
    }
  }
  await open();
  assert.deepEqual(await input('back',[2,2,9]),[],'A stale B may close but must not play');
  await closed();
  await open();
  await fields.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  const beforeWake=await readPreset();
  const beforeWakeStep=Number(await preset.inputValue());
  await stepTo(beforeWakeStep===3?'SliderDown':'SliderUp');
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,observedNotificationSequence:12,publicationRevision:12};
    window.__uiPowerFixture.state=state;
    window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  await page.waitForFunction(step=>Number(document.querySelector('.monitor-data-preset-slider input').value)===step,beforeWakeStep);
  await preset.evaluate(el=>el.dispatchEvent(new Event('change',{bubbles:true})));
  assert.deepEqual(await readPreset(),beforeWake,'A coalesced Ready from a new sleep generation retires the old edit');
  await clear();
  await page.evaluate(()=>window.__unmount());
  await modal.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),[],'Unmount never manufactures a closing cue');
}
async function steamLinkedConfigFeedback(page,input,expected,power){
  const integration=page.locator('[data-settings-section="integration"]');
  const library=page.locator('[data-settings-section="library"]');
  const list=page.locator('#steam-addon-list');
  const scale=list.getByRole('switch',{name:/Lossless Scaling/});
  const cheat=list.getByRole('switch',{name:/Game-Cheats-Manager/});
  const custom=list.locator('.custom-addon-row');
  const row=name=>custom.filter({has:page.getByRole('switch',{name,exact:true})});
  const toggle=name=>row(name).getByRole('switch');
  const launch=name=>row(name).getByRole('button',{name:'启动',exact:true});
  const remove=name=>row(name).locator('.custom-addon-delete');
  const add=list.locator('.add-addon-btn');
  const seed='Fixture Existing.exe', added='Fixture Added.exe';
  const exe=`C:\\Fixture\\${added}`;
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const observe=()=>page.evaluate(()=>{
    const f=window.__fixture.steamLinkedConfigFeedback;
    return structuredClone({config:f.config,reads:f.reads,picks:f.picks.length,edits:f.edits,expired:f.expired});
  });
  const held=kind=>page.waitForFunction(kind=>typeof window.__fixture.steamLinkedConfigFeedback[`release${kind}`]==='function',kind,{timeout:4000});
  const release=(kind,value)=>page.evaluate(({kind,value})=>window.__fixture.steamLinkedConfigFeedback[`release${kind}`](value),{kind,value});
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const idle=()=>page.locator('#steam-addon-list[aria-busy="false"]').waitFor();
  const ready=async()=>{await idle();await list.locator('.add-addon-btn:enabled').waitFor();await settle();};
  const reach=async(from,direction,to)=>{
    await from.focus();
    assert.deepEqual(await input(direction),expected('BasicNav'));
    assert.equal(await to.evaluate(node=>node===document.activeElement),true,'Direction must land on the intended link control');
  };
  const press=async(control,touch)=>{
    if(touch){await clear();await control.tap();}
    else assert.deepEqual(await input('confirm'),[],'A must not acknowledge the intent');
  };
  const repeatTap=async control=>{
    const box=await control.boundingBox();
    assert.ok(box,'The pending control stays visible');
    await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
    await settle();
  };
  async function pendingEdit(before,request){
    await held('Edit');
    const now=await observe();
    const requestId=now.edits.at(-1)?.requestId;
    // The settlement protocol adds an ID; a plain edit has no settlement notification.
    if(requestId!==undefined||process.env.YMCC_STEAM_LINK_REQUEST_IDS==='1'){
      assert.equal(typeof requestId,'string');
      assert.match(requestId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.ok(before.edits.every(edit=>edit.requestId!==requestId),'A new edit must not reuse a request ID');
    }
    assert.deepEqual(now.edits,[...before.edits,{...request,powerScope:power,...(requestId!==undefined?{requestId}:{})}]);
    assert.deepEqual(now.config,before.config,'Memory persistence must not happen before the edit is released');
    assert.deepEqual(await sounds(),[],'No cue while persistence is held');
    return now;
  }
  async function completeEdit(reply,cue){
    await release('Edit',reply);
    await ready();
    assert.deepEqual(await sounds(),cue?expected(cue):[]);
  }
  async function pendingPicker(before){
    await held('Pick');
    const now=await observe();
    assert.equal(now.picks,before.picks+1);
    assert.deepEqual(now.edits,before.edits,'Opening the picker must not submit a write');
    assert.deepEqual(await sounds(),[],'No persistence cue for opening a picker');
  }

  await integration.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await page.waitForFunction(()=>window.__fixture.steamLinkedConfigFeedback.reads.length>0,null,{timeout:4000});
  await toggle(seed).waitFor();await ready();
  const initial=await observe();
  assert.ok(initial.reads.every(args=>JSON.stringify(args)==='{}'),'Read uses the Native empty-argument contract');
  assert.equal(await scale.getAttribute('aria-checked'),'false');
  assert.equal(await cheat.getAttribute('aria-checked'),'true');
  assert.equal(await toggle(seed).getAttribute('aria-checked'),'true');

  await reach(cheat,'nav-up',scale);
  await press(scale,false);
  const fixedRequest={op:'fixed',key:'steamscale',enabled:true,expected:initial.config.fixed.steamscale.token};
  const fixed=await pendingEdit(initial,fixedRequest);
  assert.equal(await scale.getAttribute('aria-checked'),'false');
  await repeatTap(scale);
  assert.deepEqual((await observe()).edits,fixed.edits,'No second fixed edit while the first is held');
  await completeEdit('persist','ToggleOn');
  assert.equal(await scale.getAttribute('aria-checked'),'true');
  const afterFixed=await observe();
  assert.equal(afterFixed.config.fixed.steamscale.enabled,true);
  assert.notEqual(afterFixed.config.fixed.steamscale.token,initial.config.fixed.steamscale.token);
  assert.deepEqual(afterFixed.config.fixed.steamcheat,initial.config.fixed.steamcheat);

  const seedRow=initial.config.custom[0];
  for(const [reply,touch] of [['conflict',true],['unconfirmed',true],['persist',false]]){
    const before=await observe();
    if(!touch)await reach(launch(seed),'nav-left',toggle(seed));
    await press(toggle(seed),touch);
    const pending=await pendingEdit(before,{op:'toggle',id:seedRow.id,enabled:false,expected:before.config.custom[0].token});
    assert.equal(await toggle(seed).getAttribute('aria-checked'),'true');
    if(reply==='conflict'){
      // Replace the file identity without changing the enabled value while the old token is held.
      await page.evaluate(()=>{window.__fixture.steamLinkedConfigFeedback.config.custom[0].token='external-replacement';});
      const id=afterFixed.edits.at(-1)?.requestId;
      if(id){
        await page.evaluate(requestId=>window.__emitNativeEvent('steam.links.config.editCompleted',{requestId}),id);
        const stillPending=await observe();
        assert.deepEqual(stillPending.reads,pending.reads,'An older completion cannot recover the currently held edit');
        assert.deepEqual(stillPending.edits,pending.edits);
        assert.deepEqual(await sounds(),[]);
      }
    }
    const external=(await observe()).config;
    // Let the exact CAS check in the memory port produce the conflict; do not inject its outcome.
    await completeEdit(reply==='conflict'?'persist':reply,reply==='persist'?'ToggleOff':null);
    assert.equal(await toggle(seed).getAttribute('aria-checked'),reply==='persist'?'false':'true');
    const settled=await observe();
    assert.deepEqual(settled.edits,pending.edits,'Readback never resubmits the write');
    if(reply!=='persist'){
      assert.deepEqual(settled.config,external);
      assert.deepEqual(settled.reads,[...pending.reads,{}],'A direct refusal only reads the authoritative config once');
    }
  }
  const disabled=await observe();
  assert.equal(disabled.config.custom[0].enabled,false);
  assert.notEqual(disabled.config.custom[0].token,seedRow.token);
  await press(toggle(seed),true);
  await pendingEdit(disabled,{op:'toggle',id:seedRow.id,enabled:true,expected:disabled.config.custom[0].token});
  assert.equal(await toggle(seed).getAttribute('aria-checked'),'false');
  await completeEdit('persist','ToggleOn');
  assert.equal(await toggle(seed).getAttribute('aria-checked'),'true');
  assert.equal((await observe()).config.custom[0].enabled,true);

  const beforeAdd=await observe();
  await reach(toggle(seed),'nav-down',add);
  await press(add,false);await pendingPicker(beforeAdd);
  await repeatTap(add);
  assert.equal((await observe()).picks,beforeAdd.picks+1,'No duplicate picker while the first is held');
  await release('Pick',exe);
  const adding=await pendingEdit(beforeAdd,{op:'add',exe});
  assert.equal(await row(added).count(),0);
  await repeatTap(add);
  assert.deepEqual((await observe()).edits,adding.edits,'No duplicate add during persistence');
  assert.equal((await observe()).picks,beforeAdd.picks+1);
  await completeEdit('persist','DefaultOk');
  assert.equal(await toggle(added).getAttribute('aria-checked'),'true');
  const afterAdd=await observe();
  assert.deepEqual(afterAdd.config.custom.map(row=>row.exe),[seedRow.exe,exe]);
  assert.deepEqual(afterAdd.edits,adding.edits,'Held activation cannot replay after release');

  await press(add,true);await pendingPicker(afterAdd);await release('Pick',exe);
  await pendingEdit(afterAdd,{op:'add',exe});
  await completeEdit('persist',null);
  assert.deepEqual((await observe()).config,afterAdd.config,'A previously added path is an unchanged receipt, not another row');
  assert.equal(await row(added).count(),1);

  const beforeCancel=await observe();
  await press(add,true);await pendingPicker(beforeCancel);await release('Pick',null);await ready();
  assert.deepEqual(await sounds(),[],'Cancel does not own a persistence cue');
  assert.deepEqual((await observe()).edits,beforeCancel.edits);

  const beforeRetire=await observe();
  await press(add,true);await pendingPicker(beforeRetire);
  await library.tap();await list.waitFor({state:'hidden'});
  await integration.tap();await list.waitFor();await clear();
  await release('Pick','C:\\Fixture\\Retired.exe');await ready();
  assert.deepEqual(await sounds(),[],'Picker result from a replaced section is silent');
  assert.deepEqual((await observe()).edits,beforeRetire.edits,'A retired picker must not submit an edit');
  assert.deepEqual((await observe()).config,beforeRetire.config);

  // Touch removes the added row; A then removes the final row and must leave usable focus.
  for(const [name,touch] of [[added,true],[seed,false]]){
    const before=await observe();
    const target=remove(name);
    if(!touch)await reach(launch(name),'nav-right',target);
    await press(target,touch);
    const {id,token}=before.config.custom.find(row=>row.name===name);
    const deleting=await pendingEdit(before,{op:'delete',id,expected:token});
    assert.equal(await row(name).count(),1);
    await repeatTap(target);
    assert.deepEqual((await observe()).edits,deleting.edits,'Held delete has exactly one edit');
    await completeEdit('persist','DefaultOk');
    await row(name).waitFor({state:'detached'});
    assert.deepEqual((await observe()).config.custom,before.config.custom.filter(row=>row.id!==id));
    assert.deepEqual((await observe()).edits,deleting.edits,'No replay after deleting a focused row');
  }
  assert.equal(await add.evaluate(node=>node===document.activeElement),true,'Deleting the last row silently restores focus to Add');

  const beforeUnavailable=await observe();
  await reach(scale,'nav-down',cheat);
  await press(cheat,false);
  await pendingEdit(beforeUnavailable,{op:'fixed',key:'steamcheat',enabled:false,expected:beforeUnavailable.config.fixed.steamcheat.token});
  await release('Edit','unavailable');await idle();await settle();
  assert.equal(await cheat.getAttribute('aria-checked'),'true');
  assert.deepEqual((await observe()).config,beforeUnavailable.config);
  assert.deepEqual(await sounds(),[],'An unavailable write must be silent even when no recovery read follows');
  const beforeLate=await observe();
  await reach(scale,'nav-down',cheat);
  await press(cheat,false);
  const late=await pendingEdit(beforeLate,{op:'fixed',key:'steamcheat',enabled:false,expected:beforeLate.config.fixed.steamcheat.token});
  await library.tap();await list.waitFor({state:'hidden'});
  await integration.tap();await list.waitFor();await clear();
  await completeEdit('persist',null);
  assert.equal(await cheat.getAttribute('aria-checked'),'false','A valid late edit still updates the committed configuration');
  const settledLate=await observe();
  assert.deepEqual(settledLate.edits,late.edits,'Navigating away and back cannot replay the held edit');
  assert.deepEqual(settledLate.config.fixed.steamscale,beforeLate.config.fixed.steamscale);
  assert.deepEqual((await observe()).expired,[]);
}
async function steamLinkedLaunchFeedback(page,input,expected){
  const integration=page.locator('[data-settings-section="integration"]');
  const library=page.locator('[data-settings-section="library"]');
  const list=page.locator('#steam-addon-list');
  const fixed=list.locator('.addon-row').first();
  const custom=list.locator('.custom-addon-row');
  const launch=row=>row.getByRole('button',{name:'启动',exact:true});
  const calls=()=>page.evaluate(()=>window.__fixture.steamLinkedLaunchFeedback.calls.slice());
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const held=()=>page.waitForFunction(()=>window.__fixture.steamLinkedLaunchFeedback.release);
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const release=async result=>{
    await page.evaluate(result=>window.__fixture.steamLinkedLaunchFeedback.release(result),result);
    await settle();
  };
  const reach=async row=>{
    await row.getByRole('switch').focus();
    assert.deepEqual(await input('nav-right'),expected('BasicNav'));
    assert.equal(await launch(row).evaluate(node=>document.activeElement===node),true);
  };
  await integration.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await launch(custom).waitFor();
  await reach(fixed);
  assert.deepEqual(await input('confirm'),[],'A must not confirm before the linked executable is dispatched');
  await held();
  assert.deepEqual(await calls(),[{cmd:'shell.execute',program:'C:\\SOFT\\Lossless.Scaling\\LosslessScaling.exe',args:[]}]);
  assert.deepEqual(await input('confirm'),[]);
  await launch(custom).tap();assert.equal((await calls()).length,1,'One dispatch across either button while pending');
  await release(true);assert.deepEqual(await sounds(),expected('DefaultOk'));

  for(const result of [false,{ok:true}]){
    await reach(fixed);assert.deepEqual(await input('confirm'),[]);await held();
    await release(result);assert.deepEqual(await sounds(),[]);
  }
  await clear();await launch(fixed).tap();await held();assert.deepEqual(await sounds(),[]);
  await release(true);assert.deepEqual(await sounds(),expected('DefaultOk'));

  await reach(custom);assert.deepEqual(await input('confirm'),[]);await held();
  assert.deepEqual((await calls()).at(-1),{cmd:'steam.ui.launch',userInitiated:true,selectedExecutable:'C:\\Fixture\\Steam.exe'});
  await release({ok:true,alreadyRunning:true,dispatched:false});assert.deepEqual(await sounds(),[]);
  await reach(custom);assert.deepEqual(await input('confirm'),[]);await held();
  await release({ok:true,alreadyRunning:false,dispatched:true});assert.deepEqual(await sounds(),expected('DefaultOk'));

  await reach(custom);assert.deepEqual(await input('confirm'),[]);await held();
  await library.tap();await integration.tap();await clear();
  await release({ok:true,alreadyRunning:false,dispatched:true});
  assert.deepEqual(await sounds(),[],'A replaced section does not replay a launch confirmation');

  await reach(fixed);assert.deepEqual(await input('confirm'),[]);await held();
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('ipc:window.minimized'));
    window.dispatchEvent(new Event('ipc:window.restored'));
  });
  await release(true);assert.deepEqual(await sounds(),[]);
  assert.equal((await calls()).length,8);
}
async function steamSessionFeedback(page,input,expected){
  const status=page.locator('.steam-state-card');
  const powerButton=page.locator('.steam-power-button');
  const active=button=>button.evaluate(el=>el===document.activeElement);
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const hold=cmd=>page.evaluate(cmd=>{window.__fixture.steamSessionFeedback.hold=cmd;},cmd);
  const held=()=>page.waitForFunction(()=>window.__fixture.steamSessionFeedback.release);
  const release=(reply,state)=>page.evaluate(({reply,state})=>window.__fixture.steamSessionFeedback.release(reply,state),{reply,state});
  const calls=()=>page.evaluate(()=>window.__fixture.steamSessionFeedback.calls.slice());
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const desktop={known:true,running:true,mode:'desktop',pid:100,birth:'456',reason:''};
  const stopped={known:true,running:false,mode:'stopped',pid:0,birth:'0',reason:''};
  const bigpicture={...desktop,mode:'bigpicture'};
  await status.locator('.sc-text').filter({hasText:'大屏Steam运行中'}).waitFor();
  await page.evaluate(()=>{window.__fixture.steamSessionFeedback={calls:[]};});
  await status.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(powerButton),true);
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await active(status),true);
  await hold('steam.ui.showBigPicture');
  assert.deepEqual(await input('confirm'),[],'A must not confirm before the Big Picture command receipt');
  await held();
  assert.deepEqual((await calls()).at(-1),{cmd:'steam.ui.showBigPicture',pid:100,birth:'456',userInitiated:true,powerScope:[3,2,10],powerPublicationRevision:10});
  await release({ok:false,requestedMode:'bigpicture',commandSubmitted:true,reason:'steam-session-changed'});
  await settle();assert.deepEqual(await sounds(),[]);

  await hold('steam.ui.showBigPicture');await status.tap();await held();
  assert.deepEqual(await sounds(),[]);
  await release({ok:true,requestedMode:'bigpicture'});await settle();
  assert.deepEqual(await sounds(),expected('DefaultOk'));

  await page.locator('[data-settings-section="integration"]').tap();
  const threshold=page.getByRole('button',{name:'自动下载 CPU 暂停阈值',exact:true});
  await hold('steam.ui.showBigPicture');await status.focus();assert.deepEqual(await input('confirm'),[]);await held();
  const submitted=await calls();
  assert.deepEqual(submitted.at(-1),{cmd:'steam.ui.showBigPicture',pid:100,birth:'456',userInitiated:true,powerScope:[3,2,10],powerPublicationRevision:10});
  await threshold.focus();assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await threshold.getAttribute('aria-expanded'),'true');await clear();
  await release({ok:true,requestedMode:'bigpicture'});await settle();
  assert.equal(await status.isEnabled(),true);
  assert.equal(await threshold.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await sounds(),[],'An already dispatched top-bar action cannot sound through the current dropdown');
  assert.deepEqual(await input('back'),expected('DefaultOk'));
  assert.deepEqual(await calls(),submitted,'Dismissing the dropdown cannot replay the Steam command');

  await hold('steam.ui.showBigPicture');await status.focus();assert.deepEqual(await input('confirm'),[]);await held();
  await page.locator('[data-settings-section="theme"]').tap();
  await page.locator('[data-settings-section="library"]').tap();await clear();
  await release({ok:true,requestedMode:'bigpicture'});await settle();
  assert.deepEqual(await sounds(),[],'A stale section cannot confirm a valid submission');

  await hold('steam.uiMode.set');await powerButton.focus();assert.deepEqual(await input('confirm'),[]);await held();
  assert.deepEqual((await calls()).at(-1),{cmd:'steam.uiMode.set',mode:'desktop',pid:100,birth:'456',userInitiated:true,powerScope:[3,2,10],powerPublicationRevision:10});
  await release({ok:true,requestedMode:'desktop'},desktop);await settle();
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  await status.locator('.sc-text').filter({hasText:'桌面Steam运行中'}).waitFor();

  await hold('steam.uiState');await powerButton.focus();assert.deepEqual(await input('confirm'),[]);await held();
  const before=(await calls()).length;
  await release(bigpicture,bigpicture);await settle();
  assert.deepEqual(await sounds(),[],'An independently completed mode change is not an action confirmation');
  assert.equal((await calls()).length,before);
  await status.locator('.sc-text').filter({hasText:'大屏Steam运行中'}).waitFor();

  await hold('steam.uiMode.set');await powerButton.focus();assert.deepEqual(await input('confirm'),[]);await held();
  await release({ok:true,requestedMode:'bigpicture'},desktop);await settle();
  assert.deepEqual(await sounds(),[],'A mismatched action receipt does not sound even if the observation later matches');
  await status.locator('.sc-text').filter({hasText:'桌面Steam运行中'}).waitFor();

  await hold('steam.uiState');await status.focus();assert.deepEqual(await input('confirm'),[]);await held();
  await release(stopped,stopped);await settle();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'An explicitly requested known status refresh confirms its own read');

  await hold('steam.ui.launch');await powerButton.focus();assert.deepEqual(await input('confirm'),[]);await held();
  await release({ok:true,alreadyRunning:true,dispatched:false});await settle();
  assert.deepEqual(await sounds(),[],'Already running is not a new launch');
  await hold('steam.ui.launch');await powerButton.tap();await held();
  assert.deepEqual(await sounds(),[]);
  await release({ok:true,alreadyRunning:false,dispatched:true},desktop);await settle();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'One confirmation for the accepted dispatch, not for later observation');
}
async function steamLibraryHandoffFeedback(page,input,expected){
  const button=page.locator('.custom-library-open-button');
  const library=page.locator('[data-settings-section="library"]');
  const calls=()=>page.evaluate(()=>window.__fixture.steamLibraryHandoffFeedback.calls.slice());
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const pending=()=>page.waitForFunction(()=>!!window.__fixture.steamLibraryHandoffFeedback.release);
  const release=ok=>page.evaluate(ok=>window.__fixture.steamLibraryHandoffFeedback.release(ok),ok);
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await button.waitFor();
  await page.evaluate(()=>{window.__fixture.steamLibraryHandoffFeedback={ticket:0,calls:[],foreground:true};});
  await library.focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await button.evaluate(el=>el===document.activeElement?true:document.activeElement.outerHTML.slice(0,240)),true,
    'Direction reaches the native library handoff button');
  assert.deepEqual(await input('confirm'),[],'A must not send a generic confirmation before the handoff');
  await pending();
  assert.equal(await button.isEnabled(),false);
  await button.evaluate(el=>el.click());
  assert.equal((await calls()).filter(({cmd})=>cmd==='shell.hidden').length,1);
  await release(false);
  await page.waitForFunction(()=>document.querySelector('.custom-library-open-button:enabled'));
  await settle();
  assert.deepEqual(await sounds(),[],'A refused process creation must be silent');
  assert.equal((await calls()).filter(({cmd})=>cmd==='window.minimize').length,0);

  await clear();
  await button.tap();await pending();
  assert.deepEqual(await sounds(),[],'Touch owns the same handoff, not a frontend cue');
  await release(true);
  await page.waitForFunction(()=>window.__fixture.steamLibraryHandoffFeedback.calls.some(({cmd})=>cmd==='window.minimize'));
  await settle();
  assert.deepEqual(await sounds(),[],'Only a real Native window edge may confirm the handoff');
  assert.equal((await calls()).filter(({cmd})=>cmd==='window.minimize').length,1);
  assert.match(await button.innerText(),/重新打开/);

  await button.focus();
  assert.deepEqual(await input('confirm'),[],'Reopen uses the same ownership rule');
  await pending();
  await page.evaluate(()=>{
    const next={...window.__uiPowerFixture.state,phase:'suspended',generation:4,publicationRevision:11,hardwareWritesAllowed:false,inputReady:false};
    window.__uiPowerFixture.state=next;
    window.__emitNativeEvent('power.lifecycleChanged',next);
  });
  await release(true);
  await page.waitForFunction(()=>document.querySelector('.custom-library-open-button:enabled'));
  await settle();
  assert.deepEqual(await sounds(),[],'A late creation receipt after power retirement does not send a cue');
  assert.equal((await calls()).filter(({cmd})=>cmd==='window.minimize').length,1,'Retired request does not start a new minimize');
}
async function steamRepairFeedback(page,input,expected){
  const integration=page.locator('[data-settings-section="integration"]');
  const library=page.locator('[data-settings-section="library"]');
  const from=page.getByRole('switch',{name:'Steam 插件商店',exact:true});
  const repair=page.locator('[data-gp-id="steam-decky-repair"]');
  const active=control=>control.evaluate(el=>document.activeElement===el);
  const state={enabled:true,pid:123,revision:21,connectionRevision:1,phase:'loader-started',steamKnown:true,steamRunning:true,powerReady:true};
  const update=patch=>page.evaluate(state=>window.__emitNativeEvent('deckySidebar.updated',state),{...state,...patch});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=()=>page.evaluate(()=>window.__previewCalls.filter(row=>row.cmd==='deckySidebar.repairConnection').map(row=>row.args));
  const success={ok:true,requestDispatched:true,mutated:true};
  await integration.focus();
  assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await update({});
  await page.waitForFunction(()=>document.querySelector('[data-gp-id="steam-decky-repair"]:enabled'));
  assert.deepEqual(await calls(),[],'Status updates cannot dispatch repairs');
  await from.focus();
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await active(repair),true);
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(from),true);

  const modes=['success','progress','denied','missing-dispatch','uncertain','loader-roundtrip','section-roundtrip','touch','old-input','power'];
  for(const [i,mode] of modes.entries()){
    const revision=21+3*i;
    await update({revision,connectionRevision:1});
    const receipt=mode==='denied'?{ok:false,reason:'decky-repair-wait'}:mode==='missing-dispatch'?{ok:true}:
      mode==='uncertain'?{...success,uncertain:true}:success;
    await page.evaluate(receipt=>Object.assign(window.__fixture,{deckyRepairHold:true,deckyRepairReceipt:receipt}),receipt);
    await from.focus();
    assert.deepEqual(await input('nav-left'),expected('BasicNav'),mode);
    assert.equal(await active(repair),true,mode);
    if(mode==='touch'){await clear();await repair.tap();}
    else assert.deepEqual(await input('confirm',mode==='old-input'?[2,2,9]:undefined),[],mode);
    await page.waitForFunction(()=>typeof window.__fixture.releaseDeckyRepair==='function');
    assert.deepEqual(await sounds(),[],mode);
    assert.equal(await repair.isDisabled(),true,mode);
    assert.deepEqual((await calls()).at(-1),{userInitiated:true,pid:100,birth:'456',revision,powerScope:[3,2,10],powerPublicationRevision:10},mode);
    if(mode==='progress') await update({revision:revision+1,connectionRevision:2,mirrorConnected:true});
    if(mode==='loader-roundtrip'){
      await update({revision:revision+1,pid:999});
      await update({revision:revision+2});
    }
    if(mode==='section-roundtrip'){
      await library.tap();await integration.tap();await clear();
    }
    if(mode==='power'){
      await page.evaluate(()=>{
        const old=window.__uiPowerFixture.state;
        const next={...old,generation:4,suspendSerial:3,observedNotificationSequence:12,publicationRevision:12};
        window.__uiPowerFixture.state=next;
        window.__emitNativeEvent('power.lifecycleChanged',next);
      });
      await page.waitForFunction(()=>window.__sectionFeedback.scope()?.[0]===4);
    }
    await page.evaluate(()=>window.__fixture.releaseDeckyRepair());
    await page.waitForFunction(()=>document.querySelector('[data-gp-id="steam-decky-repair"]:enabled'));
    assert.deepEqual(await sounds(),['success','progress','touch'].includes(mode)?expected('DefaultOk'):[],mode);
    if(mode==='success')assert.match(await page.locator('.decky-connection-detail').innerText(),/已请求恢复，等待连接/);
    if(mode==='missing-dispatch'||mode==='uncertain')assert.match(await page.locator('.decky-connection-detail').innerText(),/正在确认恢复结果/);
    assert.equal((await calls()).length,i+1,mode);
  }
}
async function steamWallpaperManualFeedback(page,input,expected){
  const wallpaper=page.locator('[data-settings-section="integration"]');
  const library=page.locator('[data-settings-section="library"]');
  const threshold=page.getByRole('button',{name:'自动下载 CPU 暂停阈值',exact:true});
  const manual=page.locator('[data-gp-id="steam-wallpaper-download-now"]');
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=()=>page.evaluate(()=>window.__fixture.wallpaperManualFeedback.calls);
  const seed={enabled:false,statusRevision:1,checkpointReadable:true};
  await page.evaluate(state=>{
    window.__fixture.wallpaperManualFeedback={state,calls:[]};
    window.__sectionFeedback.startWallpaperDownloads();
  },seed);
  await wallpaper.focus();assert.deepEqual(await input('confirm'),expected('InnerTabs'));
  await threshold.focus();assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(manual),true);
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));
  assert.equal(await active(threshold),true);
  for(const [i,mode] of ['start','cancel','duplicate','stale-stop','replaced-start','replaced-in-reply','section-roundtrip','touch','covered-start','covered-cancel'].entries()){
    const rev=10+3*i;
    const stop=mode==='cancel'||mode==='stale-stop'||mode==='covered-cancel';
    const covered=mode.startsWith('covered-');
    const previous=stop?'batch-visible':undefined;
    const batch=stop?previous:'batch-'+mode;
    const state={...seed,statusRevision:rev,manualRequestId:previous,manualUntil:stop?Date.now()+60000:0};
    await page.evaluate(state=>{
      window.__fixture.wallpaperManualFeedback.state=state;
      window.__emitNativeEvent('gameMedia.downloadsChanged',state);
    },state);
    const label=stop?'停止下载':'立即补齐';
    await page.getByRole('button',{name:label,exact:true}).waitFor();
    await threshold.focus();
    assert.deepEqual(await input('nav-down'),expected('BasicNav'),mode);
    assert.equal(await active(manual),true,mode);
    if(mode==='touch'||mode==='covered-cancel'){await clear();await manual.tap();}
    else assert.deepEqual(await input('confirm'),[],mode);
    await page.waitForFunction(()=>typeof window.__fixture.wallpaperManualFeedback.release==='function');
    assert.equal(await manual.isDisabled(),true,mode);
    assert.deepEqual(await sounds(),[],mode);
    assert.deepEqual((await calls()).at(-1),stop?{cancelManual:true,expectedManualRequestId:previous}:{manual:true,powerScope:[3,2,10],powerPublicationRevision:10},mode);
    const result={...seed,statusRevision:rev+1,manualRequestId:mode==='replaced-in-reply'?'batch-replacement':batch,manualUntil:stop?0:Date.now()+60000,
      ...(['duplicate','stale-stop'].includes(mode)?{}:{manualReceipt:{action:stop?'cancel':'start',requestId:batch}})};
    if(mode==='stale-stop'||mode==='replaced-start'){
      const replacement={...result,statusRevision:rev+2,manualRequestId:'batch-replacement',manualUntil:Date.now()+60000};
      delete replacement.manualReceipt;
      await page.evaluate(state=>{
        window.__fixture.wallpaperManualFeedback.state=state;
        window.__emitNativeEvent('gameMedia.downloadsChanged',state);
      },replacement);
      assert.deepEqual(await sounds(),[],mode);
    }
    if(mode==='section-roundtrip'){await library.tap();await wallpaper.tap();await clear();}
    if(covered){
      await threshold.focus();
      assert.deepEqual(await input('confirm'),expected('DefaultOk'),'CPU menu opens with its own cue');
      assert.equal(await threshold.getAttribute('aria-expanded'),'true');
      await clear();
    }
    await page.evaluate(result=>window.__fixture.wallpaperManualFeedback.release(result),result);
    await page.waitForFunction(()=>document.querySelector('[data-gp-id="steam-wallpaper-download-now"]:enabled'));
    if(covered){
      await page.getByRole('button',{name:stop?'立即补齐':'停止下载',exact:true}).waitFor();
      assert.equal(await threshold.getAttribute('aria-expanded'),'true','The batch update must not close the current menu');
    }
    assert.deepEqual(await sounds(),['start','cancel','touch'].includes(mode)?expected('DefaultOk'):[],mode);
    assert.equal((await calls()).length,i+1,mode);
    if(covered){
      assert.deepEqual(await input('back'),expected('DefaultOk'),'Only the CPU menu acknowledges B');
      assert.equal(await threshold.getAttribute('aria-expanded'),'false');
      assert.equal((await calls()).length,i+1,'Closing the menu cannot replay the batch command');
    }
  }
}
async function optiPickerFeedback(page,input,expected){
  await input('edit-game');
  const menu=page.locator('[data-gp-game-quick-menu]');
  const entry=menu.locator('[data-gp-game-control="fsr-import"]');
  const panel=page.locator('.quick-dialog').filter({hasText:'选择 OptiScaler 方案'});
  const fsr=panel.getByRole('button',{name:'FSR4',exact:true});
  const xess=panel.getByRole('button',{name:'XeSS',exact:true});
  const cancel=panel.getByRole('button',{name:'取消',exact:true});
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  async function open(stamp){
    await entry.focus();
    await input('confirm',stamp);
    await panel.waitFor();
    assert.equal(await active(fsr),true);
    assert.deepEqual(await sounds(),stamp?[]:expected('ShowModal'));
  }
  await open();
  await page.evaluate(()=>{const modal=document.createElement('div');modal.setAttribute('data-gp-modal','opti-test');modal.style.height='10px';document.body.append(modal);});
  assert.deepEqual(await input('back'),[],'Covered Opti dialog does not own B');
  assert.equal(await panel.count(),1);
  await page.locator('[data-gp-modal="opti-test"]').evaluate(el=>el.remove());
  assert.deepEqual(await input('back'),expected('HideModal'),'B owns one closing cue on the currently presented dialog');
  await panel.waitFor({state:'detached'});
  await menu.waitFor();
  assert.equal(await active(entry),true,'B restores the Opti entry rather than the first control of the whole menu');

  await open();
  assert.deepEqual(await input('confirm'),[],'Confirming the already selected draft is silent');
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(xess),true);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.equal(await xess.getAttribute('aria-pressed'),'true');
  await clear();await xess.tap();assert.deepEqual(await sounds(),[]);
  await fsr.tap();assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await fsr.getAttribute('aria-pressed'),'true');
  await cancel.focus();
  assert.deepEqual(await input('confirm',[2,2,9]),[],'A stale dismissal must not borrow the current power scope');
  await panel.waitFor({state:'detached'});

  await open([2,2,9]);
  assert.deepEqual(await input('back'),[],'A stale presentation cannot acquire a close cue');
  await panel.waitFor({state:'detached'});
  await open();
  await clear();await cancel.evaluate(el=>el.click());
  await panel.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),[],'A programmatic dismissal cannot borrow live feedback scope');
  await open();
  await clear();await cancel.tap();
  await panel.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('HideModal'));
  assert.equal(await active(entry),true);
  const help=panel.getByRole('button',{name:'反作弊离线说明',exact:true});
  const accept=panel.getByRole('button',{name:'确认方案并继续',exact:true});
  const guide=page.locator('.quick-dialog').filter({has:page.locator('.quick-dialog-title').filter({hasText:'反作弊离线使用说明'})});
  for(const method of ['controller','stale-controller','touch','script']){
    await open();await clear();await help.tap();
    assert.deepEqual(await sounds(),expected('DefaultOk'),'Only the draft change is confirmed');
    await clear();
    if(method==='touch')await accept.tap();
    else if(method==='script')await accept.evaluate(el=>el.click());
    else{await accept.focus();await input('confirm',method==='stale-controller'?[2,2,9]:undefined);}
    await guide.waitFor();
    const audible=method==='controller'||method==='touch';
    assert.deepEqual(await sounds(),audible?expected('ShowModal'):[],'Handoff never stacks close/open sounds or borrows fresh scope');
    await panel.waitFor({state:'detached'});
    assert.deepEqual(await input('back'),audible?expected('HideModal'):[]);
    await guide.waitFor({state:'detached'});
    assert.equal(await active(entry),true);
  }
  assert.deepEqual(await page.evaluate(()=>window.__previewCalls.filter(x=>/optiscaler|gameproc\.close|dialog\.openFile/.test(x.cmd))),[]);
}
async function losslessFeedback(page,input,expected){
  await input('edit-game');
  const entry=page.locator('[data-gp-game-control="lossless-scaling"]');
  const panel=page.locator('[data-lossless-menu]');
  const off=panel.locator('[data-lossless-off]');
  const remove=panel.locator('[data-gp-game-control="lossless-remove"]');
  const cancel=panel.locator('.lossless-menu-cancel');
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const snapshot=()=>page.evaluate(()=>{
    const m=window.__losslessMemory;
    return {xml:m.read(),launches:m.launches,closes:m.closes,writes:m.writes.length};
  });
  const ready=()=>page.waitForFunction(()=>document.querySelector('[data-gp-game-control="lossless-scaling"]:enabled'));
  const cover=()=>page.evaluate(()=>{
    const el=document.createElement('div');el.dataset.gpModal='lossless-cover';el.style.height='10px';document.body.append(el);
  });
  const uncover=()=>page.locator('[data-gp-modal="lossless-cover"]').evaluate(el=>el.remove());
  const assertDetached=()=>panel.waitFor({state:'detached'});
  const holdScaling=windowRefreshed=>page.evaluate(windowRefreshed=>{
    const m=window.__losslessMemory;
    m.nextScalingReply=()=>new Promise(resolve=>{
      m.releaseScaling=()=>{delete m.releaseScaling;resolve({ok:true,enabled:true,windowRefreshed,invoked:true,pending:false,cancelled:false});};
    });
  },windowRefreshed);
  const held=()=>page.waitForFunction(()=>!!window.__losslessMemory.releaseScaling);
  const release=()=>page.evaluate(()=>window.__losslessMemory.releaseScaling());
  const sound=value=>page.evaluate(value=>window.__sectionFeedback.setSound(value),value);
  async function open(stamp){
    await entry.focus();
    assert.deepEqual(await input('confirm',stamp),stamp?[]:expected('ShowModal'));
    await panel.waitFor();
    assert.equal(await active(off),true);
  }
  await ready();
  await page.locator('[data-gp-game-control="fsr-import"]').focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(entry),true);
  assert.deepEqual(await input('confirm'),[],'A cannot report success before the scaling receipt');
  await ready();
  assert.match((await snapshot()).xml,/Cyberpunk2077/,JSON.stringify(await page.evaluate(()=>({
    status:document.querySelector('.game-recognition-message')?.textContent,
    modals:[...document.querySelectorAll('[data-gp-modal]')].map(el=>({className:el.className,visible:el.getClientRects().length,ownership:!!el.querySelector('.quick-lossless')})),
    power:window.__uiPowerState(),calls:window.__previewCalls?.slice(-16),
  }))));
  assert.equal((await snapshot()).launches,1);
  assert.deepEqual(await sounds(),[],'The program and saved profile do not confirm scaling');

  const before=await snapshot();
  await open();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(remove),true);
  assert.deepEqual(await input('nav-right'),expected('FailedNav'),'A blocked direction keeps its existing boundary cue');
  assert.equal(await active(remove),true);
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(cancel),true);
  await cover();
  assert.deepEqual(await input('back'),[]);
  await page.keyboard.press('Escape');
  await remove.evaluate(el=>el.click());
  assert.equal(await panel.count(),1,'A covered popup does not own B, Escape or an old action');
  assert.deepEqual(await snapshot(),before);
  await uncover();
  assert.deepEqual(await input('back'),expected('HideModal'));
  await assertDetached();
  assert.equal(await active(entry),true);

  await open();
  await cancel.focus();
  assert.deepEqual(await input('confirm'),expected('HideModal'),'A on Close owns the closing cue, not a second confirm');
  await assertDetached();
  await open([2,2,9]);
  assert.deepEqual(await input('back'),[],'An uncredited presentation cannot produce a closing cue');
  await assertDetached();
  await open();
  await clear();await cancel.evaluate(el=>el.click());
  await assertDetached();
  assert.deepEqual(await sounds(),[],'Programmatic dismissal cannot borrow live input');
  await entry.tap();await panel.waitFor();
  assert.deepEqual(await sounds(),expected('ShowModal'));
  await clear();await page.keyboard.press('Escape');await assertDetached();
  assert.deepEqual(await sounds(),expected('HideModal'));
  assert.deepEqual(await snapshot(),before,'Dismissals do not write any configuration');

  await open();
  await clear();await off.tap();await assertDetached();await ready();
  assert.deepEqual(await sounds(),expected('ToggleOff'),'Touch off owns one confirmed cue, not a closing cue');
  assert.match((await snapshot()).xml,/<AutoScale>false<\/AutoScale>/);

  const disabled=await snapshot();
  await page.evaluate(()=>{window.__losslessMemory.rejectNextWrite=true;});
  await entry.focus();assert.deepEqual(await input('confirm'),[]);await ready();
  assert.match(await page.locator('.game-recognition-message').innerText(),/操作失败/);
  assert.deepEqual(await sounds(),[],'A rejected write does not confirm the action');
  assert.deepEqual(await snapshot(),disabled);

  for(const [reason,windowRefreshed] of [['unconfirmed window',false],['covered',true],['muted then re-enabled',true],['confirmed',true]]){
    await holdScaling(windowRefreshed);
    await entry.focus();assert.deepEqual(await input('confirm'),[]);
    await held();
    if(reason==='covered')await cover();
    if(reason==='muted then re-enabled'){await sound(false);await sound(true);}
    await release();await ready();
    assert.deepEqual(await sounds(),reason==='confirmed'?expected('ToggleOn'):[],reason);
    assert.match(await page.locator('.game-recognition-message').innerText(),windowRefreshed?/缩放请求已应用/:/实际插帧状态待确认/);
    if(reason==='covered')await uncover();
    if(reason==='confirmed')break;
    await open();
    await input('confirm');
    await assertDetached();await ready();
    assert.deepEqual(await sounds(),expected('ToggleOff'),'Handheld A and touch use the same confirmed off cue');
  }
  await open();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(remove),true);
  await input('confirm');
  await assertDetached();await ready();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Only removal of the original EXE produces the remove cue');
  assert.doesNotMatch((await snapshot()).xml,/Cyberpunk2077/);
  assert.match((await snapshot()).xml,/Other\.exe/);

  await entry.focus();assert.deepEqual(await input('confirm'),[]);await ready();
  await open();
  const beforeSwitch=await snapshot();
  await clear();
  await page.evaluate(()=>{
    window.__fixture.game={name:'Other.exe',title:'Other',path:'C:/Games/Other.exe',pid:88,processCreated:'100088'};
    window.dispatchEvent(new CustomEvent('ipc:game.target.changed'));
  });
  await assertDetached();
  assert.deepEqual(await sounds(),[],'Changing games retires the popup without a closing cue');
  assert.deepEqual(await snapshot(),beforeSwitch);
}

async function gameMenuFeedback(page,input,expected){
  const trigger=page.locator('.game-recognition-status');
  const quick=page.locator('[data-gp-game-quick-menu]');
  const close=quick.getByRole('button',{name:/关闭页面/});
  const refresh=quick.getByRole('button',{name:/刷新游戏获取/});
  const speed=quick.getByRole('button',{name:'游戏变速倍率',exact:true});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const opened=()=>close.waitFor();
  const closed=()=>quick.waitFor({state:'detached'});

  assert.deepEqual(await input('edit-game'),expected('ShowModal'),'Y must acknowledge the new menu, not a refresh');
  await opened();
  assert.deepEqual(await sounds(),expected('ShowModal'),'Lazy child mounting adds no second cue');
  await page.evaluate(()=>{
    const panel=document.createElement('div');panel.dataset.gpModal='quick-cover';panel.style.height='10px';document.body.append(panel);
  });
  assert.deepEqual(await input('back'),[],'B cannot close a covered root');
  assert.equal(await quick.isVisible(),true);
  await page.locator('[data-gp-modal="quick-cover"]').evaluate(el=>el.remove());
  await speed.focus();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('back'),expected('DefaultOk'),'The dropdown owns the first B, not the root');
  assert.equal(await quick.isVisible(),true);
  assert.deepEqual(await input('back'),expected('HideModal'));
  await closed();

  assert.deepEqual(await input('edit-game'),expected('ShowModal'));
  await opened();await refresh.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await close.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('confirm'),expected('HideModal'),'A closes the menu without a generic confirmation');
  await closed();

  await clear();await trigger.tap();await opened();
  assert.deepEqual(await sounds(),expected('ShowModal'));
  await clear();await close.tap();await closed();
  assert.deepEqual(await sounds(),expected('HideModal'));

  await clear();await trigger.evaluate(el=>el.click());await opened();
  assert.deepEqual(await sounds(),[],'Programmatic presentation does not create an opening cue');
  assert.deepEqual(await input('back'),[],'Do not invent an opening lease when dismissing a silent menu');
  await closed();

  assert.deepEqual(await input('edit-game',[2,2,9]),[]);
  await opened();
  assert.deepEqual(await input('back'),[]);
  await closed();

  assert.deepEqual(await input('edit-game'),expected('ShowModal'));
  await opened();
  await page.evaluate(()=>{const f=window.__sectionFeedback;f.setSound(false);f.setSound(true);});
  assert.deepEqual(await input('back'),[],'Turning sound back on cannot reuse the previous opening');
  await closed();

  assert.deepEqual(await input('edit-game'),expected('ShowModal'));
  await opened();await clear();
  await page.evaluate(()=>{
    const f=window.__fixture;
    f.game={...f.game,title:'Game menu replacement',processCreated:String(Number(f.game.processCreated)+1)};
    window.dispatchEvent(new CustomEvent('ipc:game.target.changed'));
  });
  await trigger.filter({hasText:'Game menu replacement'}).waitFor();await closed();
  assert.deepEqual(await sounds(),[],'An automatic close on a different process is silent');
}

async function gameRefreshFeedback(page,input,expected){
  await input('edit-game');
  const quick=page.locator('[data-gp-game-quick-menu]');
  const button=quick.getByRole('button',{name:/刷新游戏获取/});
  const close=quick.getByRole('button',{name:/关闭页面/});
  const speed=quick.getByRole('button',{name:'游戏变速倍率',exact:true});
  const status=page.locator('.game-recognition-message');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=()=>page.evaluate(()=>window.__fixture.gameRefreshFeedback.calls);
  const held=()=>page.waitForFunction(()=>window.__fixture.gameRefreshFeedback.release);
  const setup=()=>page.evaluate(()=>{window.__fixture.gameRefreshFeedback={hold:true,calls:0,background:0};});
  const cover=()=>page.evaluate(()=>{
    const panel=document.createElement('div');panel.dataset.gpModal='refresh-cover';panel.style.height='10px';document.body.append(panel);
  });
  async function release(reply='ok',text='已刷新游戏识别'){
    await page.evaluate(reply=>window.__fixture.gameRefreshFeedback.release(reply),reply);
    if(text)await status.filter({hasText:text}).waitFor();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  }

  await close.focus();
  await setup();
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await button.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('confirm'),[],'A cannot acknowledge recognition before the result');
  await held();
  assert.deepEqual(await input('edit-game'),[],'Busy Y cannot add a second refresh');
  await button.tap();
  assert.deepEqual(await sounds(),[]);
  assert.equal(await calls(),1);
  await release();
  assert.deepEqual(await sounds(),expected('DefaultOk'));

  await clear();
  await button.tap();
  await held();
  assert.deepEqual(await sounds(),[]);
  await release();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Touch uses the same result cue');
  assert.equal(await calls(),2);

  await close.focus();
  assert.deepEqual(await input('edit-game'),[]);
  await held();await release();
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Y refreshes with one cue without moving focus');
  assert.equal(await close.evaluate(el=>el===document.activeElement),true);
  assert.equal(await calls(),3);

  await speed.focus();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('edit-game'),[],'Y does not refresh behind an open dropdown');
  assert.equal(await calls(),3);
  assert.deepEqual(await input('back'),expected('DefaultOk'));

  assert.deepEqual(await input('edit-game'),[]);
  await held();await cover();await release();
  assert.deepEqual(await sounds(),[],'A covered result cannot talk over the new modal');
  await page.locator('[data-gp-modal="refresh-cover"]').evaluate(el=>el.remove());

  assert.deepEqual(await input('edit-game'),[]);
  await held();
  await page.evaluate(()=>{const f=window.__sectionFeedback;f.setSound(false);f.setSound(true);});
  await release();
  assert.deepEqual(await sounds(),[],'Re-enabling sound does not reacquire an old Y request');

  assert.deepEqual(await input('edit-game',[2,2,9]),[]);
  await held();await release();
  assert.deepEqual(await sounds(),[],'Stale feedback stamps do not cancel a permitted recognition read');

  await clear();
  await button.tap();
  await held();await release('failed','Fixture game recognition rejected');
  assert.deepEqual(await sounds(),[]);

  await clear();
  const before=await calls();
  const background=await page.evaluate(()=>{
    const f=window.__fixture;
    const count=f.gameRefreshFeedback.background;
    window.dispatchEvent(new CustomEvent('ipc:game.target.changed'));
    return count;
  });
  await page.waitForFunction(before=>window.__fixture.gameRefreshFeedback.background>before,background);
  assert.equal(await calls(),before);
  assert.deepEqual(await sounds(),[],'Background detection has no button activation');

  assert.deepEqual(await input('edit-game'),[]);
  await held();
  await input('back');
  await quick.waitFor({state:'detached'});
  await input('edit-game');
  await button.waitFor();
  await clear();
  await release('ok',null);
  assert.equal(await calls(),8);
  assert.deepEqual(await sounds(),[],'Closing and reopening retires the original refresh');

  assert.deepEqual(await input('edit-game'),[]);
  await held();
  await page.evaluate(()=>{window.__fixture.game=null;});
  await release('ok','刷新完成，当前未识别游戏');
  assert.equal(await calls(),9);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'An authoritative no-game result still completes the refresh');
}

async function shellHandoffFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.shellHandoffFeedback={calls:[]};});
  const quick=page.locator('[data-gp-game-quick-menu]');
  const program=quick.locator('[data-gp-game-control="switch-program"]');
  const desktop=quick.locator('[data-gp-game-control="return-desktop"]');
  const message=page.locator('.game-recognition-message');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=()=>page.evaluate(()=>window.__fixture.shellHandoffFeedback.calls);
  const held=kind=>page.waitForFunction(kind=>{
    const f=window.__fixture.shellHandoffFeedback;
    return f.release&&f.calls.at(-1)?.kind===kind;
  },kind);
  const reply=value=>page.evaluate(value=>window.__fixture.shellHandoffFeedback.release(value),value);
  const settle=async text=>{
    await message.filter({hasText:text}).waitFor();
    await program.and(page.locator(':enabled')).waitFor();
    assert.deepEqual(await sounds(),[]);
  };
  const active=button=>button.evaluate(el=>el===document.activeElement);
  const delivered={downAccepted:true,upAccepted:true,reason:'fixture accepted'};

  assert.deepEqual(await input('edit-game'),expected('ShowModal'));
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-gp-game-control')==='switch-program');
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(desktop),true);
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await active(program),true);

  assert.deepEqual(await input('confirm'),[],'A must not play a generic cue before the system touch or Shell receipt');
  await held('window.touchTaskViewButton');
  assert.deepEqual((await calls()).map(c=>c.kind),['prepare','window.touchTaskViewButton']);
  await reply({downAccepted:false,upAccepted:false,reason:'fixture declined'});
  await settle('Windows 未接受触控切换');

  assert.equal(await active(program),true);
  assert.deepEqual(await input('confirm'),[]);
  await held('window.touchTaskViewButton');
  const {x,y,diagnosticActionId}= (await calls()).at(-1).args;
  await reply(delivered);
  assert.deepEqual(await sounds(),[],'An accepted injection alone is not a button activation');
  await page.touchscreen.tap(x,y);
  await held('shell.taskView');
  const padAction=(await calls()).at(-1).args;
  assert.equal(padAction.diagnosticActionId,diagnosticActionId);
  assert.equal(padAction.diagnosticInputRoute,'system-touch');
  assert.deepEqual(await sounds(),[]);
  await reply(true);
  await held('window.minimize');
  assert.deepEqual((await calls()).at(-1).args,padAction);
  await reply(false);
  await settle('YMCC 未能收起');

  await clear();await program.tap();await held('shell.taskView');
  const touchAction=(await calls()).at(-1).args;
  assert.notEqual(touchAction.diagnosticActionId,diagnosticActionId);
  assert.deepEqual(await sounds(),[]);
  await reply('fixture rejected Shell');await settle('fixture rejected Shell');
  assert.equal((await calls()).filter(c=>c.kind==='window.minimize').length,1);

  await clear();await program.tap();await held('shell.taskView');
  await reply(true);await held('window.minimize');await reply(true);
  await settle('已请求切换程序'); // A renderer request receipt is not a Native hide edge.

  await program.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(desktop),true);
  assert.deepEqual(await input('confirm'),[],'Desktop handoff delegates to the actual Native window edge too');
  await held('shell.returnDesktop');
  assert.deepEqual(await input('confirm'),[]);
  assert.equal((await calls()).filter(c=>c.kind==='shell.returnDesktop').length,1);
  await reply(false);await settle('返回桌面失败');

  await clear();await desktop.tap();await held('shell.returnDesktop');await reply(true);
  await quick.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),[],'Closing the menu after Win+D is not a second HideModal cue');
  await page.evaluate(()=>window.__sectionFeedback.setSound(false));
  assert.deepEqual(await input('edit-game'),[]);
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-gp-game-control')==='switch-program');
  assert.deepEqual(await input('nav-right'),[]);
  assert.equal(await active(desktop),true);
  assert.deepEqual(await input('confirm'),[]);
  await held('shell.returnDesktop');await reply(true);
  await quick.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),[],'Muted handoff still closes the menu');
  assert.equal((await calls()).filter(c=>c.kind==='shell.returnDesktop').length,3);
}

async function gameControlsFeedback(page,input,expected){
  await input('edit-game');
  const quick=page.locator('[data-gp-game-quick-menu]');
  const desktop=quick.locator('[data-gp-game-control="return-desktop"]');
  const pause=quick.getByRole('button',{name:/暂停游戏/});
  const resume=quick.getByRole('button',{name:/继续游戏/});
  const close=quick.getByRole('button',{name:/关闭游戏/});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=()=>page.evaluate(()=>window.__fixture.gameControlsFeedback.calls);
  const held=()=>page.waitForFunction(()=>window.__fixture.gameControlsFeedback.release);
  const release=async reply=>{
    await page.evaluate(reply=>window.__fixture.gameControlsFeedback.release(reply),reply);
    await page.waitForFunction(()=>document.querySelector('[data-gp-game-control="return-desktop"]:enabled'));
  };
  const active=button=>button.evaluate(el=>el===document.activeElement);
  const reachPause=async (button=pause)=>{
    await button.and(page.locator(':enabled')).waitFor();
    await desktop.focus();
    assert.deepEqual(await input('nav-right'),expected('BasicNav'));
    assert.equal(await active(button),true);
  };
  const startClose=async (touch=false)=>{
    await reachPause();
    assert.deepEqual(await input('nav-right'),expected('BasicNav'));
    assert.equal(await active(close),true);
    if(touch){await clear();await close.tap();assert.deepEqual(await sounds(),[]);}
    else assert.deepEqual(await input('confirm'),[],'A cannot confirm a process exit before the receipt');
    await held();
  };
  const publishGame=async replacement=>{
    await page.evaluate(replacement=>{
      const f=window.__fixture,g=f.game;
      f.game=replacement?{...g,valid:true,title:'Replacement game',processCreated:'100078',generation:2,identityGeneration:2}:
        {valid:false,pid:0,generation:3,identityGeneration:3};
      window.dispatchEvent(new CustomEvent('ipc:game.target.changed',{detail:{generation:f.game.generation}}));
    },replacement);
  };
  const exited={ok:true,attempted:true,exited:true};

  await startClose();
  assert.equal(await close.isEnabled(),false);
  assert.deepEqual(await input('confirm'),[]);
  assert.equal((await calls()).length,1);
  await release({ok:true,attempted:true,exited:false});
  assert.deepEqual(await sounds(),[],'Accepted termination is not confirmed exit');

  await reachPause();
  assert.deepEqual(await input('confirm'),[],'Pause does not emit an eager generic A cue');
  await held();await release({paused:false,okCount:0,failCount:1});
  assert.deepEqual(await sounds(),[]);
  await clear();await pause.tap();await held();
  const owner={pid:77,processCreated:'100077'};
  const companion={pid:78,processCreated:'100079'};
  await release({paused:true,okCount:2,failCount:0,pids:[77,78],processes:[owner,companion]});
  assert.deepEqual(await sounds(),[],'Quick pause success leaves confirmation to the native window exit');
  await reachPause(resume);
  assert.deepEqual(await input('confirm'),[],'Resume also delegates feedback to the native handoff');
  await held();await release({resumed:1,failedPids:[77],stalePids:[]});
  assert.deepEqual(await sounds(),[],'Partial resume does not produce a renderer success cue');
  await clear();await resume.tap();await held();
  await release({resumed:1,failedPids:[],stalePids:[]});
  assert.deepEqual(await sounds(),[],'Full resume cannot duplicate the native exit cue');

  await startClose(true);
  await page.evaluate(()=>{window.__fixture.gameControlsFeedback.rejectNextRecognition=true;});
  await release(exited);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'A proven exit is independent of the later recognition refresh');
  await input('edit-game');
  await page.locator('.game-recognition-message').filter({hasText:'已刷新游戏识别'}).waitFor();

  await startClose();
  await page.evaluate(()=>{
    const panel=document.createElement('div');panel.dataset.gpModal='game-controls-cover';panel.style.height='10px';document.body.append(panel);
  });
  await release(exited);
  assert.deepEqual(await sounds(),[],'A covered result cannot talk over another modal');
  await page.locator('[data-gp-modal="game-controls-cover"]').evaluate(el=>el.remove());

  await startClose();
  await page.evaluate(()=>{const f=window.__sectionFeedback;f.setSound(false);f.setSound(true);});
  await release(exited);
  assert.deepEqual(await sounds(),[],'Turning sound back on does not resurrect an old action');

  await startClose();
  await publishGame(true);
  await page.getByRole('button',{name:/Replacement game/}).waitFor();
  await quick.waitFor({state:'detached'});
  await input('edit-game');
  await pause.waitFor();
  await clear();
  await release(exited);
  assert.deepEqual(await sounds(),[],'A different creation time on the same PID cannot inherit the receipt');

  await startClose();
  await publishGame(false);
  await page.getByRole('button',{name:/未识别游戏/}).waitFor();
  await release(exited);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'An exit published before its own receipt still confirms the original request');

  const all=await calls();
  const resumes=all.filter(call=>call.cmd==='game.resume');
  assert.deepEqual(resumes.map(call=>call.pids),[[owner,companion],[owner]]);
  assert.ok(resumes.every(call=>call.quickMenu===true));
  const dispatched=all.filter(call=>call.cmd!=='game.resume');
  assert.deepEqual(dispatched.map(({cmd,processCreated,identityGeneration})=>[cmd,processCreated,identityGeneration]),[
    ['game.close','100077',1],['game.suspend','100077',1],['game.suspend','100077',1],
    ['game.close','100077',1],['game.close','100077',1],['game.close','100077',1],['game.close','100077',1],['game.close','100078',2],
  ]);
  assert.ok(dispatched.every(call=>call.pid===77&&call.path==='C:/Games/Cyberpunk2077.exe'));
  assert.ok(dispatched.filter(call=>call.cmd==='game.suspend').every(call=>call.quickMenu===true));
}

async function gameSpeedFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.gameSpeedFeedback={calls:[]};});
  await input('edit-game');
  const trainer=page.locator('[data-gp-game-control="trainer-menu"]');
  const entry=page.getByRole('button',{name:'游戏变速倍率',exact:true});
  const quick=page.locator('[data-gp-game-quick-menu]');
  const menu=page.locator('[role=listbox][data-gp-dropdown-menu]:not([inert])');
  const option=factor=>menu.getByRole('option',{name:`${factor}×`,exact:true});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const calls=()=>page.evaluate(()=>window.__fixture.gameSpeedFeedback.calls);
  const retire=()=>menu.waitFor({state:'detached'});
  const active=el=>el.evaluate(node=>node===document.activeElement);
  const ready=()=>page.waitForFunction(()=>document.querySelector('button[aria-label="游戏变速倍率"]:enabled'));
  const relaunch=title=>page.evaluate(title=>{
    const f=window.__fixture;
    f.game={...f.game,title,processCreated:String(Number(f.game.processCreated)+1)};
    window.dispatchEvent(new CustomEvent('ipc:game.target.changed'));
  },title);
  async function waitForTarget(title){
    await page.locator('.game-recognition-status').filter({hasText:title}).waitFor();
    await quick.waitFor({state:'detached'});
  }
  async function open(touch=false){
    if(touch){await clear();await entry.tap();assert.deepEqual(await sounds(),expected('DefaultOk'));}
    else assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    await menu.waitFor();
  }
  async function submit(factor,{touch=false,birth='100078'}={}){
    const before=await calls();
    if(touch){await clear();await option(factor).tap();assert.deepEqual(await sounds(),[]);}
    else assert.deepEqual(await input('confirm'),[],'Selection must wait for the game receipt');
    await page.waitForFunction(()=>window.__fixture.gameSpeedFeedback.release);
    assert.deepEqual(await calls(),[...before,{pid:77,processCreated:birth,factor}]);
    await retire();
    assert.equal(await entry.isEnabled(),false);
    await entry.evaluate(el=>el.click());
    assert.deepEqual(await input('confirm'),[]);
    assert.deepEqual(await calls(),[...before,{pid:77,processCreated:birth,factor}],'Busy A cannot dispatch again');
  }
  async function settle(reply,cues){
    await page.evaluate(reply=>window.__fixture.gameSpeedFeedback.release(reply),reply);
    await ready();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.deepEqual(await sounds(),cues);
  }

  await trainer.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(entry),true,'D-pad must reach the speed dropdown from its neighbor');
  await open();
  assert.equal(await active(option(1)),true);
  assert.deepEqual(await input('confirm'),[],'Selecting 1× when already at 1× must not play the closing cue');
  await retire();
  assert.deepEqual(await calls(),[]);

  await open();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(option(1.2)),true);
  assert.deepEqual(await input('back'),expected('DefaultOk'));
  await retire();
  assert.equal(await active(entry),true);
  assert.deepEqual(await calls(),[]);

  await open();
  const oldOption=await option(2).elementHandle();
  const oldMenu=await menu.elementHandle();
  await clear();
  await relaunch('Relaunched game');
  await waitForTarget('Relaunched game');
  await retire();
  assert.equal(await oldMenu.evaluate(el=>!el.isConnected||el.inert),true);
  await oldOption.evaluate(el=>el.click());
  assert.deepEqual(await calls(),[],'An old option cannot operate on the new process with the same PID');
  assert.deepEqual(await sounds(),[],'Game replacement is not a user dismissal');

  await input('edit-game');
  await entry.focus();
  await open();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  await submit(1.2);
  await settle('conflict',[]);
  assert.match(await entry.textContent(),/1×/);

  await entry.focus();
  await open();
  for(const factor of [1.2,1.5,2]){
    assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    assert.equal(await active(option(factor)),true);
  }
  await submit(2);
  await settle('ok',expected('DefaultOk'));
  assert.match(await entry.textContent(),/2×/);

  const beforeRepeat=await calls();
  await entry.focus();
  await open();
  assert.equal(await active(option(2)),true);
  assert.deepEqual(await input('confirm'),[],'Confirmed non-default factor cannot be reapplied by selecting it again');
  await retire();
  assert.deepEqual(await calls(),beforeRepeat);

  await open(true);
  await submit(1,{touch:true});
  await page.evaluate(()=>{
    const cover=document.createElement('div');cover.dataset.gpModal='speed-cover';cover.style.height='10px';document.body.append(cover);
  });
  await settle('ok',[]);
  await page.locator('[data-gp-modal="speed-cover"]').evaluate(el=>el.remove());
  assert.match(await entry.textContent(),/1×/,'Covering the original control only suppresses sound');

  await open(true);
  await submit(4,{touch:true});
  await page.evaluate(()=>{const feedback=window.__sectionFeedback;feedback.setSound(false);feedback.setSound(true);});
  await settle('ok',[]);
  assert.match(await entry.textContent(),/4×/,'Muting does not affect the business result');

  await open(true);
  await submit(1,{touch:true});
  await settle('ok',expected('DefaultOk'));
  assert.match(await entry.textContent(),/1×/);

  await open(true);
  await submit(8,{touch:true});
  await settle('failed',[]);
  assert.match(await entry.textContent(),/待确认/,'Denied confirmation must not show the attempted factor');

  await open(true);
  await submit(1,{touch:true});
  await relaunch('Replacement game');
  await waitForTarget('Replacement game');
  assert.deepEqual(await input('edit-game'),expected('ShowModal'),'Reopening belongs to the new menu, not the old speed request');
  await clear();
  await settle('ok',[]);
  assert.match(await entry.textContent(),/1×/);
  assert.deepEqual(await calls(),[1.2,2,1,4,1,8,1].map(factor=>({pid:77,processCreated:'100078',factor})));
}

async function trainerMenuFeedback(page,input,expected){
  await input('edit-game');
  const entry=page.locator('[data-gp-game-control="trainer-menu"]');
  const dialog=page.locator('[data-trainer-menu]');
  const launch=dialog.locator('button[data-gp-row="0"]');
  const manager=dialog.locator('button[data-gp-row="1"]');
  const scan=dialog.locator('[data-trainer-value-scan]');
  const ce=dialog.locator('[data-trainer-ce]');
  const auto=dialog.locator('button[aria-pressed]');
  const cancel=dialog.locator('.trainer-menu-cancel');
  const active=control=>control.evaluate(el=>el===document.activeElement);
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const cover=()=>page.evaluate(()=>{
    const node=document.createElement('div');node.dataset.gpModal='trainer-cover';node.style.height='10px';document.body.append(node);
  });
  const uncover=()=>page.locator('[data-gp-modal="trainer-cover"]').evaluate(el=>el.remove());
  const shut=()=>dialog.waitFor({state:'detached'});
  const arm=(kind,reply)=>page.evaluate(({kind,reply})=>{
    window.__fixture.trainerFeedback??={writes:[],dispatches:[]};
    window.__fixture.trainerFeedback[kind]=reply;
  },{kind,reply});
  const pending=()=>page.waitForFunction(()=>!!window.__fixture.trainerFeedback?.release);
  const release=()=>page.evaluate(()=>window.__fixture.trainerFeedback.release());
  async function open(stamp){
    await entry.focus();
    assert.deepEqual(await input('confirm',stamp),stamp?[]:expected('ShowModal'));
    await dialog.waitFor();await scan.waitFor();
    assert.equal(await active(launch),true);
  }

  await page.locator('[data-gp-game-control="fsr-import"]').focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(entry),true);
  assert.deepEqual(await input('confirm'),expected('ShowModal'),'Trainer presentation owns A');
  await dialog.waitFor();await scan.waitFor();
  for(const control of [manager,scan,ce,auto,cancel]){
    assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    assert.equal(await active(control),true);
  }
  await cover();
  assert.deepEqual(await input('back'),[]);
  await page.keyboard.press('Escape');
  await manager.evaluate(el=>el.click());
  await auto.evaluate(el=>el.click());
  await scan.evaluate(el=>el.click());
  assert.equal(await dialog.isVisible(),true,'The covered trainer cannot consume return or act');
  assert.equal(await page.locator('[data-value-scan]').count(),0);
  assert.deepEqual(await page.evaluate(()=>window.__trainerLaunchUi?.dispatches??[]),[]);
  await uncover();
  assert.deepEqual(await input('back'),expected('HideModal'));await shut();
  assert.equal(await active(entry),true);

  await open([2,2,9]);
  assert.deepEqual(await input('back'),[]);await shut();
  await open();await cancel.focus();
  assert.deepEqual(await input('confirm'),expected('HideModal'));await shut();
  await clear();await entry.tap();await dialog.waitFor();
  assert.deepEqual(await sounds(),expected('ShowModal'));
  await clear();await cancel.tap();await shut();
  assert.deepEqual(await sounds(),expected('HideModal'));

  await open();
  assert.equal(await auto.getAttribute('aria-pressed'),'true');
  await arm('writeReply','reject');await auto.focus();assert.deepEqual(await input('confirm'),[]);
  await pending();await release();await page.waitForFunction(()=>document.querySelector('[data-trainer-menu] button[aria-pressed]:enabled'));
  assert.equal(await auto.getAttribute('aria-pressed'),'true');assert.deepEqual(await sounds(),[]);
  await arm('writeReply','accept');await clear();await auto.tap();await pending();await cover();await release();
  await page.waitForFunction(()=>document.querySelector('[data-trainer-menu] button[aria-pressed="false"]:enabled'));
  assert.deepEqual(await sounds(),[],'A saved setting behind another modal stays silent');
  await uncover();
  await arm('writeReply','accept');await auto.focus();assert.deepEqual(await input('confirm'),[]);
  await pending();await release();await page.waitForFunction(()=>document.querySelector('[data-trainer-menu] button[aria-pressed="true"]:enabled'));
  assert.deepEqual(await sounds(),expected('ToggleOn'));
  await arm('writeReply','accept');await clear();await auto.tap();await pending();await release();
  await page.waitForFunction(()=>document.querySelector('[data-trainer-menu] button[aria-pressed="false"]:enabled'));
  assert.deepEqual(await sounds(),expected('ToggleOff'));
  assert.deepEqual(await page.evaluate(()=>window.__fixture.trainerFeedback.writes),[false,false,true,false]);

  for(const result of ['uncertain','unconfirmed-window','reject','confirm','covered','muted','cancelled']){
    await arm('launchReply',['uncertain','unconfirmed-window','reject'].includes(result)?result:'confirm');
    await launch.focus();assert.deepEqual(await input('confirm'),[],'Do not confirm a pending trainer launch');
    await pending();
    if(result==='covered')await cover();
    if(result==='muted')await page.evaluate(()=>{const f=window.__sectionFeedback;f.setSound(false);f.setSound(true);});
    if(result==='cancelled'){
      assert.deepEqual(await input('confirm'),expected('DefaultOk'),'Explicit cancel acknowledges only the local cancellation decision');
      assert.deepEqual(await input('confirm'),[],'Repeated cancel does not confirm again');
    }
    await release();
    await page.waitForFunction(()=>document.querySelector('[data-trainer-menu] button[data-gp-row="0"]')?.textContent.includes('启动 Cyberpunk'));
    assert.deepEqual(await sounds(),result==='confirm'?expected('DefaultOk'):[],result);
    if(result==='covered')await uncover();
  }
  for(const control of [manager,ce]){
    await arm('launchReply','reject');await clear();await control.tap();await pending();await release();
    await page.waitForFunction(()=>document.querySelector('[data-trainer-menu] [data-trainer-ce]:enabled'));
    assert.deepEqual(await sounds(),[]);assert.equal(await dialog.count(),1);
    await arm('launchReply','confirm');await control.focus();assert.deepEqual(await input('confirm'),[]);
    await pending();await release();await shut();
    assert.deepEqual(await sounds(),expected('DefaultOk'),'Only the accepted external launch sounds, not the automatic dismissal');
    assert.equal(await active(entry),true);await open();
  }
  await arm('launchReply','confirm');await launch.focus();assert.deepEqual(await input('confirm'),[]);await pending();
  assert.deepEqual(await input('back'),expected('HideModal'));await shut();
  await open();await clear();await release();
  await page.waitForFunction(()=>document.querySelector('[data-trainer-menu] button[data-gp-row="0"]')?.textContent.includes('启动 Cyberpunk'));
  assert.deepEqual(await sounds(),[],'A re-opened menu cannot inherit the old launch acknowledgement');
  assert.deepEqual(await input('back'),expected('HideModal'));await shut();
  assert.deepEqual(await page.evaluate(()=>window.__fixture.trainerFeedback.dispatches),
    ['Trainer','Trainer','Trainer','Trainer','Trainer','Trainer','Trainer','Manager','Manager','CheatEngine','CheatEngine','Trainer']);
}

async function valueScannerFeedback(page,input,expected){
  const trainer=page.locator('[data-gp-game-control="trainer-menu"]');
  const menu=page.locator('[data-trainer-menu]'), entry=menu.locator('[data-trainer-value-scan]');
  const scanner=page.locator('[data-value-scan]');
  const active=control=>control.evaluate(el=>el===document.activeElement);
  await input('edit-game');
  await trainer.focus();
  assert.deepEqual(await input('confirm'),expected('ShowModal'),'Parent menu owns its presentation');
  await entry.waitFor();
  await entry.focus();
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(entry),true);
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  for(const close of ['back','stale','confirm','touch']){
    await input('confirm');
    await scanner.waitFor();
    assert.deepEqual(await sounds(),expected('ShowModal'),'Only the mounted scanner owns the opening cue');
    if(close==='back'){
      await page.evaluate(()=>{const modal=document.createElement('div');modal.setAttribute('data-gp-modal','scanner-test');modal.style.height='10px';document.body.append(modal);});
      assert.deepEqual(await input('back'),[],'A covered scanner must not close or sound');
      assert.equal(await scanner.count(),1);
      await page.locator('[data-gp-modal="scanner-test"]').evaluate(el=>el.remove());
    }
    if(close==='confirm')await scanner.locator('.value-close').focus();
    if(close==='touch'){
      await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
      await scanner.locator('.value-close').tap();
    } else {
      const cues=await input(close==='confirm'?'confirm':'back',close==='stale'?[2,2,9]:undefined);
      assert.deepEqual(cues,close==='stale'?[]:expected('HideModal'),`close=${close}; scanner DOM count=${await scanner.count()}`);
    }
    await scanner.waitFor({state:'detached'});
    await menu.waitFor();
    assert.equal(await active(entry),true,'Only the inner scanner closes; return focus does not add a cue');
    assert.deepEqual(await sounds(),close==='stale'?[]:expected('HideModal'));
  }
  assert.deepEqual(await page.evaluate(()=>window.__trainerScanUi.launches),[]);
}
async function valueScannerReturnFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.shellHandoffFeedback={calls:[]};});
  const menu=page.locator('[data-trainer-menu]');
  const scanner=page.locator('[data-value-scan]');
  const back=scanner.locator('.value-close'), target=scanner.locator('[data-value-return]');
  const port=()=>window.__fixture.shellHandoffFeedback;
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const calls=()=>page.evaluate(port).then(f=>f.calls.map(x=>x.kind));
  const reply=async value=>{
    await page.waitForFunction(()=>typeof window.__fixture.shellHandoffFeedback.release==='function');
    await page.evaluate(result=>window.__fixture.shellHandoffFeedback.release(result),value);
  };
  await input('edit-game');
  await page.locator('[data-gp-game-control="trainer-menu"]').focus();
  assert.deepEqual(await input('confirm'),expected('ShowModal'));
  await menu.locator('[data-trainer-value-scan]').focus();
  assert.deepEqual(await input('confirm'),expected('ShowModal'));
  await scanner.getByRole('button',{name:'重新开始'}).waitFor();
  await back.focus();
  assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await target.evaluate(el=>el===document.activeElement),true);
  const cues=await input('confirm');
  await reply(false);
  await scanner.getByRole('alert').filter({hasText:'未能返回游戏'}).waitFor();
  assert.deepEqual(cues,[],'Controller A must not pre-play a generic cue for a window transition');
  assert.deepEqual(await sounds(),[]);
  assert.deepEqual(await calls(),['window.minimize']);

  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await target.tap();
  await reply(true);
  await target.locator('xpath=self::button[not(@disabled)]').waitFor();
  assert.deepEqual(await calls(),['window.minimize','window.minimize']);
  assert.deepEqual(await sounds(),[],'An accepted IPC request is not a native presentation edge');
  assert.deepEqual(await input('back'),expected('HideModal'));
  await scanner.waitFor({state:'detached'});
}
async function reachByDirection(page,input,expected,anchor,target,directions){
  await anchor.focus();
  for(const direction of directions){
    const cues=await input('nav-'+direction);
    if(await target.evaluate(el=>el===document.activeElement)){
      assert.deepEqual(cues,expected('BasicNav'));
      return;
    }
  }
  assert.fail('Direction did not reach '+await target.textContent());
}
async function shortcutCardSyncFeedback(page,input,expected){
  const card=page.locator('.shortcuts-card');
  const toggle=card.locator('.shortcut-toggle').first();
  const retry=card.getByRole('button',{name:'重试同步',exact:true});
  const press=card.getByRole('button',{name:'设置手柄快捷键',exact:true});
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const saved=()=>page.evaluate(()=>window.__shortcutFixture.read());
  const calls=()=>page.evaluate(()=>window.__fixture.shortcutCard.calls.slice());
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.shortcutCard.release==='function');
  const release=reply=>page.evaluate(reply=>window.__fixture.shortcutCard.release(reply),reply);
  const enabled=async()=>await toggle.locator('xpath=self::button[not(@disabled)]').waitFor();
  await toggle.waitFor();
  await page.evaluate(()=>{window.__fixture.shortcutCard={calls:[],read:{calls:0,mode:'normal'}};});
  await reachByDirection(page,input,expected,press,toggle,['down','left']);
  const initial=(await saved()).input.revision;
  assert.deepEqual(await input('confirm'),[]);await held();
  assert.equal((await saved()).input.revision,initial+1);
  assert.equal((await saved()).input.buttonMapping.rules.shortcutRules[0].enabled,false);
  assert.deepEqual(await sounds(),[]);await release('accept');await enabled();
  assert.deepEqual(await sounds(),expected('ToggleOff'));
  assert.equal((await saved()).gamepad.returnDesktop,false);
  await clear();await toggle.tap();await held();assert.deepEqual(await sounds(),[]);
  await release('accept');await enabled();assert.deepEqual(await sounds(),expected('ToggleOn'));
  assert.equal((await saved()).gamepad.returnDesktop,true);

  await page.evaluate(()=>{window.__fixture.shortcutCard.cas='conflict';});
  await clear();await toggle.tap();await enabled();
  await card.getByText(/配置已被其它页面更新/).waitFor();
  assert.equal((await calls()).length,2);assert.deepEqual(await sounds(),[]);
  assert.equal((await saved()).input.buttonMapping.rules.shortcutRules[0].enabled,true);

  await toggle.focus();assert.deepEqual(await input('confirm'),[]);await held();
  await release('failed');await retry.waitFor();assert.deepEqual(await sounds(),[]);
  const retryRevision=(await saved()).input.revision;
  const retryCount=(await calls()).length;

  await page.evaluate(()=>{window.__fixture.shortcutCard.read.mode='fail';});
  await clear();await retry.tap();await card.getByText(/已保存的快捷规则未能读取/).waitFor();
  assert.equal((await calls()).length,retryCount);assert.deepEqual(await sounds(),[]);
  await page.evaluate(()=>{window.__fixture.shortcutCard.read.mode='hold';});
  await clear();await retry.tap();
  await page.waitForFunction(()=>typeof window.__fixture.shortcutCard.read.release==='function');
  await page.locator('[data-controller-section=feedback]').tap();
  await retry.waitFor({state:'hidden'});
  await page.locator('[data-controller-section=controller]').tap();
  await page.evaluate(()=>window.__fixture.shortcutCard.read.release());
  await retry.locator('xpath=self::button[not(@disabled)]').waitFor();
  assert.equal((await calls()).length,retryCount,'An old presentation cannot dispatch after a held settings read');

  for(const failure of ['conflict','wrong','missing']){
    await clear();await retry.tap();await held();await release(failure);
    await retry.locator('xpath=self::button[not(@disabled)]').waitFor();
    assert.deepEqual(await sounds(),[],failure);
    assert.equal((await saved()).input.revision,retryRevision);
  }
  await reachByDirection(page,input,expected,toggle,retry,['down','down']);
  assert.deepEqual(await input('confirm'),[]);await held();
  await release('accept');await retry.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal((await saved()).input.revision,retryRevision);

  await clear();await toggle.tap();await held();await release('failed');await retry.waitFor();
  assert.deepEqual(await sounds(),[]);
  const touchRetryRevision=(await saved()).input.revision;
  await retry.tap();await held();assert.deepEqual(await sounds(),[]);
  await release('accept');await retry.waitFor({state:'detached'});
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal((await saved()).input.revision,touchRetryRevision);

  // Genuine work continues when its sound expires; neither A nor touch can
  // restore an admission that belonged to the old window/power/section.
  for(const kind of ['stale','covered','section','window','muted','sleep']){
    await toggle.focus();await clear();
    if(kind==='stale')assert.deepEqual(await input('confirm',[2,2,9]),[]);
    else await toggle.tap();
    await held();
    if(kind==='section'){
      await page.locator('[data-controller-section=feedback]').tap();
      await toggle.waitFor({state:'hidden'});
      await page.locator('[data-controller-section=controller]').tap();
    }
    if(kind==='covered')await page.evaluate(()=>{
      const cover=document.createElement('div');cover.id='shortcut-sync-cover';cover.dataset.gpModal='';
      cover.style.cssText='position:fixed;inset:0;z-index:99999';document.body.append(cover);
    });
    if(kind==='window')await page.evaluate(()=>{
      window.dispatchEvent(new Event('ipc:window.hidden'));
      window.dispatchEvent(new Event('ipc:window.shown'));window.dispatchEvent(new Event('ipc:window.focus'));
    });
    if(kind==='muted')await page.evaluate(()=>{const f=window.__sectionFeedback;f.setSound(false);f.setSound(true);});
    if(kind==='sleep'){
      await page.evaluate(()=>{
        const previous=window.__uiPowerFixture.state;
        const state={...previous,generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11};
        window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
      });
      await page.waitForFunction(()=>window.__sectionFeedback.scope()?.[0]===4);
    }
    await clear();await release('accept');await enabled();assert.deepEqual(await sounds(),[],kind);
    if(kind==='covered')await page.locator('#shortcut-sync-cover').evaluate(el=>el.remove());
  }
  assert.equal((await calls()).length,retryCount+12);
  assert.ok((await calls()).every(args=>Object.keys(args).length===1&&Array.isArray(args.expectedRules)));
}
async function shortcutPagerFeedback(page,input,expected){
  const card=page.locator('.shortcuts-card'), rules=card.locator('.shortcut-toggle');
  const next=card.getByRole('button',{name:/下一页/}), previous=card.getByRole('button',{name:/上一页/});
  const label=card.locator('.shortcut-pager span'), first=rules.first();
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const snapshot=()=>page.evaluate(()=>window.__shortcutFixture.read().input);
  const landed=async number=>{
    assert.match(await label.innerText(),new RegExp(`第 ${number}/2 页`));
    assert.ok(await first.evaluate(el=>el===document.activeElement),'First control receives actual focus after page change');
  };
  await next.waitFor();
  const before=await snapshot();
  assert.equal(await previous.isDisabled(),true);
  await reachByDirection(page,input,expected,rules.last(),next,['down','down']);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await landed(2);
  assert.equal(await next.isDisabled(),true);
  await clear();await next.evaluate(el=>el.click());assert.deepEqual(await sounds(),[]);

  await reachByDirection(page,input,expected,first,previous,['down','down']);
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  await landed(1);
  assert.deepEqual(await input('back'),expected('BasicNav'));
  assert.ok(await page.locator('[data-controller-section=controller]').evaluate(el=>el===document.activeElement));

  await clear();await next.tap();await landed(2);assert.deepEqual(await sounds(),expected('DefaultOk'));
  await clear();await previous.tap();await landed(1);assert.deepEqual(await sounds(),expected('DefaultOk'));
  await next.focus();assert.deepEqual(await input('confirm',[2,2,9]),[]);await landed(2);
  await page.evaluate(()=>{window.__sectionFeedback.setSound(false);});
  await clear();await previous.tap();await landed(1);assert.deepEqual(await sounds(),[]);
  await page.evaluate(()=>{window.__sectionFeedback.setSound(true);});

  await next.focus();
  await page.evaluate(()=>{
    const cover=document.createElement('div');cover.id='shortcut-pager-cover';cover.dataset.gpModal='';
    cover.style.cssText='position:fixed;inset:0;z-index:99999';document.body.append(cover);
  });
  assert.deepEqual(await input('confirm'),[]);
  await next.evaluate(el=>el.click());
  assert.match(await label.innerText(),/第 1\/2 页/);
  assert.deepEqual(await sounds(),[]);
  await page.locator('#shortcut-pager-cover').evaluate(el=>el.remove());
  assert.deepEqual(await snapshot(),before,'Pagination cannot change shortcut settings');
}
async function explicitReadsFeedback(page,input,expected){
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const power=()=>page.evaluate(()=>window.__sectionFeedback.scope());
  await page.evaluate(()=>{window.__fixture.musicFeedback={};});
  await page.locator('.music-folder-btn').tap();
  const music=page.getByRole('button',{name:'重新扫描',exact:true}), display=page.getByRole('button',{name:'刷新',exact:true});
  await page.locator('.music-err').waitFor();
  for(const [key,target,anchor,directions,data,invalid] of [
    ['music',music,page.getByRole('button',{name:'更换文件夹',exact:true}),['right'],[{name:'fixture.mp3',isFile:true}],{bad:true}],
    ['display',display,page.getByRole('button',{name:/缩放和布局/}),['up','up'],{known:true,current:'1280x800@60/0',modes:[{id:'1280x800@60/0',width:1280,height:800,refresh:60,orientation:0}]},{known:false,current:'',modes:[]}],
  ]){
    const stamp=await power();
    const expectedCurrent=cue=>expected(cue).map(receipt=>({...receipt,power:stamp}));
    const currentInput=action=>input(action,stamp);
    await page.evaluate(key=>{window.__fixture.explicitReads={[key]:{calls:0}};},key);
    const held=()=>page.waitForFunction(key=>typeof window.__fixture.explicitReads[key].release==='function',key);
    const release=value=>page.evaluate(({key,value})=>window.__fixture.explicitReads[key].release(value),{key,value});
    const calls=()=>page.evaluate(key=>window.__fixture.explicitReads[key].calls,key);
    for(const [kind,value,success] of [['A',data,true],['touch',key==='music'?[]:data,true],['invalid',invalid,false],['reject','reject',false],['stale',data,false],['covered',data,false],['away',data,false],['muted',data,false],['sleep',data,false]]){
      if(kind==='A')await reachByDirection(page,currentInput,expectedCurrent,anchor,target,directions);
      else if(kind==='stale')await target.focus();
      await clear();
      if(kind==='A'||kind==='stale')assert.deepEqual(await input('confirm',kind==='stale'?[2,2,9]:stamp),[]);
      else await target.tap();
      await held();assert.deepEqual(await sounds(),[]);
      const before=await calls();
      await target.evaluate(el=>el.click());assert.equal(await calls(),before);
      if(kind==='covered')await page.evaluate(()=>{
        const cover=document.createElement('div');cover.id='fixture-read-cover';cover.dataset.gpModal='';
        cover.style.cssText='position:fixed;inset:0;z-index:99999';document.body.append(cover);
      });
      if(kind==='away'){
        await page.evaluate(()=>window.__navigate('/settings'));
        await target.waitFor({state:'hidden'});
        await page.evaluate(()=>window.__navigate('/quick'));
        await target.waitFor();await clear();
      }
      if(kind==='muted')await page.evaluate(()=>{const f=window.__sectionFeedback;f.setSound(false);f.setSound(true);});
      if(kind==='sleep'){
        const next=await page.evaluate(()=>{
          const previous=window.__uiPowerFixture.state;
          const state={...previous,generation:previous.generation+1,suspendSerial:previous.suspendSerial+1,
            observedNotificationSequence:previous.observedNotificationSequence+1,publicationRevision:previous.publicationRevision+1};
          window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
          return [state.generation,state.suspendSerial,state.observedNotificationSequence];
        });
        await page.waitForFunction(next=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify(next),next);
      }
      await release(value);
      await target.locator('xpath=self::button[not(@disabled)]').waitFor();
      assert.deepEqual(await sounds(),success?expectedCurrent('DefaultOk'):[],`${key}: ${kind}`);
      if(kind==='covered')await page.locator('#fixture-read-cover').evaluate(el=>el.remove());
    }
    assert.equal(await calls(),9);
    if(key==='music'){
      await clear();await music.tap();await held();
      await page.evaluate(()=>{window.__fixture.musicFeedback.directory='C:/fixture/new-music';});
      await page.getByRole('button',{name:'更换文件夹',exact:true}).tap();
      await page.locator('.music-name').filter({hasText:/^current\.mp3$/}).waitFor();
      await clear();await release([{name:'retired.mp3',isFile:true}]);
      await music.locator('xpath=self::button[not(@disabled)]').waitFor();
      assert.equal(await page.locator('.music-name').innerText(),'current.mp3');
      assert.deepEqual(await sounds(),[],'Retired directory cannot replace the active list or confirm');
      assert.equal(await calls(),10);
    }
  }
}
async function musicTransportFeedback(page,input,expected){
  const pick=page.locator('.music-folder-btn');
  const change=page.getByRole('button',{name:'更换文件夹',exact:true});
  const scan=page.getByRole('button',{name:'重新扫描',exact:true});
  const prev=page.getByTitle('上一首',{exact:true});
  const play=page.locator('.music-btn.play');
  const next=page.getByTitle('下一首',{exact:true});
  const name=page.locator('.music-name');
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const ok=expected('DefaultOk');
  await page.evaluate(()=>{window.__fixture.musicTransport={picks:0,writes:[],tracks:['A.mp3','B.mp3','C.mp3']};});
  const held=key=>page.waitForFunction(key=>typeof window.__fixture.musicTransport[key]==='function',key);
  const finish=(key,value)=>page.evaluate(([key,value])=>{
    const f=window.__fixture.musicTransport, cb=f[key];delete f[key];cb(value);
  },[key,value]);
  const reach=(anchor,target,...directions)=>reachByDirection(page,input,expected,anchor,target,directions);
  const begin=(button,kind)=>kind==='A'?input('confirm'):button.tap();
  const firstFolder='C:/fixture/transport-1', otherFolder='C:/fixture/transport-2';
  for(const [kind,folder,reply,cues] of [
    ['A',null,null,[]],['touch',firstFolder,'reject',[]],['touch',firstFolder,'mismatch',[]],['A',firstFolder,'accept',ok],
    ['A',firstFolder,'accept',[]],['touch',otherFolder,'accept',ok],
  ]){
    const first=await pick.isVisible();
    const target=first?pick:change;
    if(kind==='A')await (first?reach(page.locator('.launch-card').first(),target,'down','down','down'):reach(scan,target,'left'));
    await clear();await begin(target,kind);await held('finishPick');assert.deepEqual(await sounds(),[]);
    const counts=await page.evaluate(()=>{const f=window.__fixture.musicTransport;return [f.picks,f.writes.length];});
    // A second activation cannot overlap the picker, including across its write phase.
    await target.evaluate(el=>el.click());
    assert.deepEqual(await page.evaluate(()=>{const f=window.__fixture.musicTransport;return [f.picks,f.writes.length];}),counts);
    await finish('finishPick',folder);
    if(reply){
      await held('finishWrite');assert.deepEqual(await sounds(),[]);
      await target.evaluate(el=>el.click());
      assert.equal(await page.evaluate(()=>window.__fixture.musicTransport.picks),counts[0]);
      await finish('finishWrite',reply);
    }
    assert.deepEqual(await sounds(),cues,`${kind} folder ${folder} ${reply}`);
    if(reply==='accept')await name.filter({hasText:/^A\.mp3$/}).waitFor();
  }

  const settle=(success=true,position=0)=>page.evaluate(([success,position])=>window.__musicTransportAudio.settle(success,position),[success,position]);
  const pending=()=>page.evaluate(()=>window.__musicTransportAudio.pending.length);
  for(const [button,anchor,direction,kind,track] of [
    [play,prev,'right','A','A.mp3'],[next,play,'right','A','B.mp3'],[prev,play,'left','A','A.mp3'],
    [next,play,'right','touch','B.mp3'],[prev,play,'left','touch','A.mp3'],
  ]){
    if(kind==='A')await reach(anchor,button,direction);
    await clear();await begin(button,kind);
    assert.deepEqual(await sounds(),[]);assert.equal(await pending(),1);
    await settle();assert.equal(await name.innerText(),track);assert.deepEqual(await sounds(),ok);
  }
  await reach(prev,play,'right');assert.deepEqual(await input('confirm'),ok);
  assert.equal(await play.getAttribute('title'),'播放');
  await clear();await play.tap();await settle();assert.deepEqual(await sounds(),ok);
  await clear();await play.tap();assert.deepEqual(await sounds(),ok);
  assert.equal(await play.getAttribute('title'),'播放');
  await clear();await play.tap();await settle(false);assert.deepEqual(await sounds(),[],'Rejected play');
  await clear();await next.tap();await settle(false);assert.deepEqual(await sounds(),[],'Rejected track change');

  await clear();await next.tap();await prev.tap();assert.equal(await pending(),2);
  await settle(false,0);assert.deepEqual(await sounds(),[]);
  await settle();assert.deepEqual(await sounds(),ok,'Only the latest confirmed play owns feedback');
  await clear();await next.tap();await prev.tap();await settle();assert.deepEqual(await sounds(),[],'Superseded success is silent');
  await settle();assert.deepEqual(await sounds(),ok);

  for(const kind of ['away','covered','muted','old-input','sleep']){
    await clear();
    if(kind==='muted')await page.evaluate(()=>window.__sectionFeedback.setSound(false));
    if(kind==='old-input'){await next.focus();assert.deepEqual(await input('confirm',[2,2,9]),[]);}
    else await next.tap();
    if(kind==='away'){
      await page.evaluate(()=>window.__navigate('/settings'));await next.waitFor({state:'hidden'});
      await page.evaluate(()=>window.__navigate('/quick'));await next.waitFor();await clear();
    }
    if(kind==='covered')await page.evaluate(()=>{
      const cover=document.createElement('div');cover.id='fixture-music-cover';cover.dataset.gpModal='';
      cover.style.cssText='position:fixed;inset:0;z-index:99999';document.body.append(cover);
    });
    if(kind==='sleep'){
      const power=await page.evaluate(()=>{
        const previous=window.__uiPowerFixture.state;
        const state={...previous,generation:previous.generation+1,suspendSerial:previous.suspendSerial+1,
          observedNotificationSequence:previous.observedNotificationSequence+1,publicationRevision:previous.publicationRevision+1};
        window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
        return [state.generation,state.suspendSerial,state.observedNotificationSequence];
      });
      await page.waitForFunction(power=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify(power),power);
    }
    await settle();assert.equal(await play.getAttribute('title'),'暂停');assert.deepEqual(await sounds(),[],kind);
    if(kind==='covered')await page.locator('#fixture-music-cover').evaluate(el=>el.remove());
    if(kind==='muted')await page.evaluate(()=>window.__sectionFeedback.setSound(true));
  }
  await clear();await page.evaluate(()=>window.__musicTransportAudio.dispatchEvent(new Event('ended')));
  assert.equal(await pending(),1);await settle();assert.deepEqual(await sounds(),[],'Automatic continuation is silent');
  await clear();await next.tap();
  await page.evaluate(()=>window.__musicTransportAudio.dispatchEvent(new Event('error')));
  assert.equal(await pending(),2);await settle(false);await settle();assert.deepEqual(await sounds(),[],'Automatic fallback does not inherit manual confirmation');
  await next.tap();
  for(let i=0;i<3;i++){
    await page.evaluate(()=>window.__musicTransportAudio.dispatchEvent(new Event('error')));
    await settle(false);
  }
  await page.locator('.music-err').filter({hasText:'所有曲目都无法播放'}).waitFor();
  assert.equal(await pending(),0,'Three failed tracks stop rather than looping forever');
  assert.deepEqual(await sounds(),[]);

  for(const tracks of [['Only.mp3'],[]]){
    await page.evaluate(tracks=>{window.__fixture.musicTransport.tracks=tracks;},tracks);
    await scan.tap();await name.filter({hasText:tracks[0]??'未选择曲目'}).waitFor();
    for(const button of [next,prev,...(tracks.length?[]:[play])]){
      await clear();await button.tap();
      assert.equal(await pending(),tracks.length?1:0);
      if(tracks.length)await settle();
      assert.deepEqual(await sounds(),[],'Same track or empty directory');
    }
  }
  const currentPower=await page.evaluate(()=>window.__sectionFeedback.scope());
  await next.focus();const leave=await input('back',currentPower);
  assert.equal(await next.evaluate(el=>el!==document.activeElement),true);
  assert.ok(leave.every(event=>event.cue==='BasicNav'),'B must never confirm a music action');
  assert.equal(await pending(),0);
}

async function musicControlsFeedback(page,input,expected){
  const mode=page.locator('.music-btn.mode');
  const next=page.getByTitle('下一首',{exact:true});
  const mute=page.locator('.vol-btn');
  const slider=page.locator('input.vol-slider,.vol-slider input[type=range]');
  const calls=()=>page.evaluate(()=>window.__fixture.musicFeedback.calls);
  const held=()=>page.waitForFunction(()=>typeof window.__fixture.musicFeedback.release==='function');
  const release=()=>page.evaluate(()=>window.__fixture.musicFeedback.release());
  const reply=value=>page.evaluate(value=>{window.__fixture.musicFeedback.reply=value;},value);
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  const ready=()=>page.waitForFunction(()=>document.querySelector('.music-btn.mode')?.getAttribute('aria-busy')==='false');
  await page.evaluate(()=>{window.__fixture.musicFeedback={calls:[],saved:'sequential',reply:'accepted'};});
  await page.locator('.music-folder-btn').tap();
  await mode.waitFor();
  await next.focus();assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await mode.evaluate(el=>document.activeElement===el),true);
  assert.deepEqual(await input('confirm'),[],'A may not announce a mode before the write receipt');
  await held();assert.equal(await mode.innerText(),'顺序');
  assert.deepEqual(await input('confirm'),[],'A second press cannot overlap the pending mode write');
  assert.deepEqual(await calls(),['random']);
  await release();await ready();
  assert.equal(await mode.innerText(),'随机');assert.deepEqual(await sounds(),expected('DefaultOk'));
  for(const result of ['denied','mismatch']){
    await reply(result);await clear();await mode.tap();await held();assert.deepEqual(await sounds(),[]);
    await release();await ready();
    assert.equal(await mode.innerText(),'随机');assert.deepEqual(await sounds(),[],result);
  }
  await reply('accepted');await clear();await mode.tap();await held();
  assert.deepEqual(await sounds(),[]);await release();await ready();
  assert.equal(await mode.innerText(),'顺序');assert.deepEqual(await sounds(),expected('DefaultOk'));
  await mode.focus();assert.deepEqual(await input('confirm',[2,2,9]),[]);await held();await release();await ready();
  assert.equal(await mode.innerText(),'随机');assert.deepEqual(await sounds(),[],'Old input still writes without feedback');
  await clear();await mode.tap();await held();
  await page.evaluate(()=>window.__navigate('/settings'));
  await mode.waitFor({state:'detached'});await clear();await release();
  await page.evaluate(()=>window.__navigate('/quick'));await ready();
  assert.equal(await mode.innerText(),'顺序');assert.deepEqual(await sounds(),[],'A late save cannot replay after leaving the page');
  assert.deepEqual(await calls(),['random','sequential','sequential','sequential','random','sequential']);

  // Zero volume is a slider value, not the independent mute flag.
  await slider.focus();await input('confirm');
  await slider.evaluate(el=>{el.value='0';el.dispatchEvent(new Event('input',{bubbles:true}));});
  await input('confirm');
  assert.equal(await mute.getAttribute('aria-checked'),'false');
  await slider.focus();assert.deepEqual(await input('nav-left'),expected('BasicNav'));
  assert.equal(await mute.evaluate(el=>document.activeElement===el),true);
  assert.deepEqual(await input('confirm'),expected('ToggleOn'));
  assert.equal(await mute.getAttribute('aria-checked'),'true');
  await clear();await mute.tap();assert.deepEqual(await sounds(),expected('ToggleOff'));
  assert.equal(await mute.getAttribute('aria-checked'),'false');
  assert.equal(await slider.inputValue(),'0');
  await clear();await mute.evaluate(el=>el.click());
  assert.equal(await mute.getAttribute('aria-checked'),'true');assert.deepEqual(await sounds(),[],'Synthetic click is silent');
  assert.equal(await page.evaluate(()=>window.__fixture.musicFeedback.saved),'sequential');
}
async function musicVolumeFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.musicFeedback={volumeWrites:[],volumeReply:'accepted'};});
  await page.locator('.music-folder-btn').tap();
  const mute=page.getByRole('switch',{name:'音乐静音'});
  const slider=page.locator('input.vol-slider,.vol-slider input[type=range]');
  const writes=()=>page.evaluate(()=>window.__fixture.musicFeedback.volumeWrites);
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds);
  await slider.waitFor();assert.equal(await slider.inputValue(),'80');
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const bounds=await slider.boundingBox();
  await slider.tap({position:{x:Math.round(bounds.width*0.45),y:Math.floor(bounds.height/2)}});
  assert.deepEqual(await sounds(),expected('SliderDown'),'A real touch adjustment needs exactly one slider cue');
  const value=Number(await slider.inputValue());assert(value>0&&value<80);
  assert.deepEqual(await writes(),[value/100]);
  await mute.focus();assert.deepEqual(await input('confirm'),expected('ToggleOn'));
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await slider.evaluate(el=>el===document.activeElement),true);
  await input('confirm');assert.deepEqual(await input('nav-right'),expected('SliderUp'));
  assert.equal(await slider.inputValue(),String(value+1));
  assert.equal(await mute.getAttribute('aria-checked'),'true','Preview cannot unmute the music');
  assert.deepEqual(await input('back'),[]);
  assert.equal(await slider.inputValue(),String(value));
  assert.deepEqual(await writes(),[value/100]);
  assert.equal(await mute.getAttribute('aria-checked'),'true');
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await input('confirm'),expected('DefaultOk'));
  assert.deepEqual(await writes(),[value/100],'Unchanged confirmation is not a save');
  for(const reply of ['denied','mismatch','accepted']){
    await page.evaluate(reply=>{window.__fixture.musicFeedback.volumeReply=reply;},reply);
    await slider.focus();await input('confirm');
    assert.deepEqual(await input('nav-right'),expected('SliderUp'));
    assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    await page.waitForFunction(()=>!document.querySelector('.vol-slider input').disabled);
    assert.equal(await slider.inputValue(),String(reply==='accepted'?value+1:value));
    assert.equal(await mute.getAttribute('aria-checked'),reply==='accepted'?'false':'true');
    assert.deepEqual(await sounds(),expected('DefaultOk'),'Persistence never adds another cue');
  }
  assert.deepEqual(await writes(),[value/100,...Array(3).fill((value+1)/100)]);
  await page.evaluate(()=>{window.__fixture.musicFeedback.holdVolume=true;});
  await slider.focus();await input('confirm');await input('nav-right');await input('confirm');
  await page.waitForFunction(()=>typeof window.__fixture.musicFeedback.releaseVolume==='function');
  assert.equal(await slider.isEnabled(),false);
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await mute.tap();assert.deepEqual(await sounds(),expected('ToggleOn'));
  await page.evaluate(()=>window.__fixture.musicFeedback.releaseVolume());
  await slider.waitFor();await page.waitForFunction(()=>!document.querySelector('.vol-slider input').disabled);
  assert.equal(await mute.getAttribute('aria-checked'),'true','A later explicit mute survives the volume receipt');
  assert.equal(await slider.inputValue(),String(value+2));
  assert.deepEqual(await sounds(),expected('ToggleOn'));

  await slider.focus();await input('confirm');await input('nav-right');await input('confirm');
  await page.waitForFunction(()=>document.querySelector('.vol-slider input').disabled);
  await mute.focus();
  await page.evaluate(()=>{
    const cover=document.createElement('div');cover.dataset.gpModal='';cover.id='music-mute-cover';
    cover.style.cssText='position:fixed;inset:0;z-index:99999';
    cover.append(document.createElement('button'));document.body.append(cover);
  });
  assert.deepEqual(await input('confirm'),[]);
  await mute.press('Space');
  assert.equal(await mute.getAttribute('aria-checked'),'true','Covered keyboard input cannot toggle mute');
  assert.deepEqual(await sounds(),[]);
  await page.evaluate(()=>window.__fixture.musicFeedback.releaseVolume());
  await page.waitForFunction(()=>!document.querySelector('.vol-slider input').disabled);
  assert.equal(await mute.getAttribute('aria-checked'),'false','Blocked input is not a newer mute intent');
  assert.equal(await slider.inputValue(),String(value+3));
  assert.deepEqual(await sounds(),[]);
  await page.locator('#music-mute-cover').evaluate(el=>el.remove());

  await page.evaluate(()=>{window.__fixture.musicFeedback.holdVolume=false;window.__sectionFeedback.setSound(false);});
  assert.deepEqual(await input('nav-right'),[]);
  assert.equal(await slider.evaluate(el=>el===document.activeElement),true);
  for(const action of ['confirm','nav-right','confirm'])assert.deepEqual(await input(action),[]);
  await page.waitForFunction(()=>!document.querySelector('.vol-slider input').disabled);
  assert.equal(await slider.inputValue(),String(value+4),'Disabling feedback does not change the volume operation');
  assert.deepEqual(await writes(),[value/100,...Array(3).fill((value+1)/100),(value+2)/100,(value+3)/100,(value+4)/100]);
  assert.deepEqual(await input('nav-left'),[]);
  assert.equal(await mute.evaluate(el=>el===document.activeElement),true);
}
async function launchMenuFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.launchMenuFeedback={calls:[],conflicts:0};});
  const card=page.locator('.launch-card').first();
  const menu=page.locator('.launch-menu[data-gp-modal]');
  const launch=menu.getByRole('button',{name:'启动',exact:true});
  const calls=()=>page.evaluate(()=>window.__fixture.launchMenuFeedback.calls.slice());
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const cover=()=>page.evaluate(()=>{
    const modal=document.createElement('section');modal.id='fixture-launch-menu-cover';modal.dataset.gpModal='';
    modal.style.cssText='position:fixed;inset:0;z-index:99999;background:black';
    modal.append(document.createElement('button'));document.body.append(modal);
  });
  const uncover=()=>page.locator('#fixture-launch-menu-cover').evaluate(el=>el.remove());
  const active=el=>el.evaluate(node=>node===document.activeElement);
  const open=async()=>{
    await card.focus();assert.deepEqual(await input('confirm'),expected('OpenSideMenu'));
    assert.equal(await active(launch),true);
  };
  await open();
  for(const name of ['重命名','删除','取消']){
    assert.deepEqual(await input('nav-down'),expected('BasicNav'));
    assert.equal(await active(menu.getByRole('button',{name,exact:true})),true);
  }
  for(const name of ['删除','重命名','启动']){
    assert.deepEqual(await input('nav-up'),expected('BasicNav'));
    assert.equal(await active(menu.getByRole('button',{name,exact:true})),true);
  }
  await cover();
  await launch.evaluate(el=>el.click());
  assert.deepEqual(await calls(),[],'A covered option cannot dispatch a stale click');
  assert.deepEqual(await input('back'),[],'Covered launcher must not claim B or emit CloseSideMenu');
  assert.equal(await menu.count(),1);
  await uncover();
  const leaveStyle=await page.addStyleTag({content:'.launch-menu.pop-leave-active{transition-duration:30s!important}'});
  const oldCancel=await menu.getByRole('button',{name:'取消',exact:true}).elementHandle();
  const oldMask=await page.locator('.launch-menu-mask').elementHandle();
  assert.deepEqual(await input('back'),expected('CloseSideMenu'));
  assert.equal(await active(card),true);
  assert.equal(await menu.count(),0,'Leaving menu already lost gamepad modal ownership');
  await oldCancel.evaluate(el=>el.click());
  assert.deepEqual(await sounds(),expected('CloseSideMenu'),'A stale retained node may not close twice');
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await active(page.locator('.launch-card').nth(1)),true);
  assert.equal(await oldCancel.evaluate(el=>el.isConnected),true,'The old menu has a real leave transition');
  await open();
  await oldCancel.evaluate(el=>el.click());
  await oldCancel.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));
  await oldMask.evaluate(el=>el.click());
  assert.equal(await menu.count(),1,'Only current menu nodes can dismiss the replacement');
  assert.equal(await active(launch),true);
  assert.deepEqual(await sounds(),expected('OpenSideMenu'),'Retired nodes must not emit another cue');
  await leaveStyle.evaluate(el=>el.remove());
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await page.locator('.launch-menu-mask').click({position:{x:3,y:3}});
  assert.equal(await menu.count(),0);
  assert.deepEqual(await sounds(),expected('CloseSideMenu'),'The current mask can still dismiss the menu');
  await open();
  await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  await launch.press('Escape');
  assert.equal(await menu.count(),0);
  assert.equal(await active(card),true);
  assert.deepEqual(await sounds(),expected('CloseSideMenu'),'Escape can still dismiss the current menu');

  const held=()=>page.waitForFunction(()=>window.__fixture.launchMenuFeedback.release);
  const release=accepted=>page.evaluate(accepted=>window.__fixture.launchMenuFeedback.release(accepted),accepted);
  for(const [accepted,covered] of [[false,false],[true,true],[true,false]]){
    await open();assert.deepEqual(await input('confirm'),[],'Launch waits for the existing dispatch receipt');
    await held();assert.equal(await menu.count(),0);
    if(covered)await cover();
    await release(accepted);
    await page.getByText(accepted?'已发送启动请求：此电脑':'启动失败：原生组件未确认启动请求',{exact:true}).waitFor();
    assert.deepEqual(await sounds(),accepted&&!covered?expected('DefaultOk'):[]);
    if(covered)await uncover();
  }
  assert.deepEqual(await calls(),Array(3).fill('C:\\Windows\\explorer.exe'));

  const before=await page.locator('.launch-card').allTextContents();
  await page.evaluate(()=>{
    const f=window.__fixture.launchMenuFeedback;
    f.retry={reads:0,generalWrites:0,baselines:[]};
  });
  await open();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await active(menu.getByRole('button',{name:'删除',exact:true})),true);
  assert.deepEqual(await input('confirm'),[]);
  await page.getByText(/保存自定义应用失败.*应用列表已在别处更新/).waitFor();
  assert.deepEqual(await sounds(),[],'A conflicting list write is not a confirmation');
  assert.deepEqual(await page.locator('.launch-card').allTextContents(),before);
  assert.equal(await page.evaluate(()=>window.__fixture.launchMenuFeedback.conflicts),1);

  const retry=page.getByRole('button',{name:'重试读取',exact:true});
  const restore=page.getByRole('button',{name:'恢复默认',exact:true});
  const music=page.locator('.music-folder-btn');
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const readState=()=>page.evaluate(()=>{
    const f=window.__fixture.launchMenuFeedback;
    return {reads:f.retry.reads,generalWrites:f.retry.generalWrites,conflicts:f.conflicts,baselines:f.retry.baselines};
  });
  const setRemote=remoteList=>page.evaluate(remoteList=>{window.__fixture.launchMenuFeedback.retry.remoteList=remoteList;},remoteList);
  const conflict=async remoteList=>{
    await setRemote(remoteList);
    const power=await page.evaluate(()=>window.__sectionFeedback.scope());
    await card.focus();
    assert.deepEqual(await input('confirm',power),expected('OpenSideMenu').map(r=>({...r,power})));
    assert.ok(await active(launch));
    await clear();
    await menu.getByRole('button',{name:'删除',exact:true}).tap();
    await retry.waitFor();
    assert.deepEqual(await sounds(),[]);
  };
  let previousRemote;
  for(const [index,kind] of ['A-fail','touch','A','covered','focus-moved','away','muted','stale','programmatic','sleep','empty'].entries()){
    const remote=[{name:'Remote App '+index,path:'C:/Fixture/Remote'+index+'.exe',future:{unchanged:index}}];
    if(index>1){
      await conflict(kind==='empty'?[]:remote);
      if(previousRemote!==undefined)assert.deepEqual((await readState()).baselines.at(-1),previousRemote,'The next guarded write sees the newer verified baseline');
    }
    const oldList=await page.locator('.launch-card').allTextContents();
    const pre=await readState();
    const power=await page.evaluate(()=>window.__sectionFeedback.scope());
    const cues=cue=>expected(cue).map(r=>({...r,power}));
    const currentInput=action=>input(action,power);
    if(kind==='A'||kind==='A-fail')await reachByDirection(page,currentInput,cues,music,retry,['up','up','right','up']);
    await page.evaluate(()=>{window.__fixture.launchMenuFeedback.retry.armed=true;});
    if(kind==='covered'){
      await cover();await clear();await retry.evaluate(el=>el.click());
      assert.ok(await retry.isEnabled());
      assert.deepEqual(await readState(),pre,'A covered retry cannot launch a read');
      assert.deepEqual(await sounds(),[]);await uncover();
    }
    await clear();
    if(kind==='A'||kind==='A-fail')assert.deepEqual(await currentInput('confirm'),[],'A cannot confirm before the read');
    else if(kind==='stale'){await retry.focus();assert.deepEqual(await input('confirm',[2,2,9]),[]);}
    else if(kind==='programmatic')await retry.evaluate(el=>el.click());
    else await retry.tap();
    await page.waitForFunction(()=>typeof window.__fixture.launchMenuFeedback.retry.release==='function');
    assert.deepEqual(await sounds(),[],'Neither input confirms a pending read');
    await retry.evaluate(el=>el.click());
    assert.equal((await readState()).reads,pre.reads+1);
    if(kind==='covered')await cover();
    if(kind==='focus-moved')await music.focus();
    if(kind==='away'){
      await page.evaluate(()=>window.__navigate('/settings'));
      await retry.waitFor({state:'hidden'});
      await page.evaluate(()=>window.__navigate('/quick'));
      await retry.waitFor();await clear();
    }
    if(kind==='muted')await page.evaluate(()=>{const f=window.__sectionFeedback;f.setSound(false);f.setSound(true);});
    if(kind==='sleep'){
      await page.evaluate(()=>{
        const state={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11};
        window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
      });
      await page.waitForFunction(()=>JSON.stringify(window.__sectionFeedback.scope())==='[4,3,11]');
    }
    await page.evaluate(valid=>window.__fixture.launchMenuFeedback.retry.release(valid),kind!=='A-fail');
    if(kind==='A-fail'){
      await page.getByText(/读取自定义应用失败/).waitFor();
      await retry.locator('xpath=self::button[not(@disabled)]').waitFor();
      assert.deepEqual(await page.locator('.launch-card').allTextContents(),oldList,'A read fault must not publish fallback data');
    }else{
      await retry.waitFor({state:'detached'});
      if(kind==='touch'){
        assert.deepEqual(await page.locator('.launch-card').allTextContents(),oldList);
        previousRemote=undefined;
      }else{
        const labels=await page.locator('.launch-name').allTextContents();
        assert.deepEqual(labels,kind==='empty'?[]:[remote[0].name]);
        previousRemote=kind==='empty'?[]:remote;
      }
    }
    assert.deepEqual(await sounds(),['touch','A','focus-moved','empty'].includes(kind)?cues('DefaultOk'):[],kind);
    if(kind==='A')assert.ok(await active(restore),'Removed retry hands focus to the next toolbar control');
    if(kind==='focus-moved')assert.ok(await active(music),'A new focus owner cannot be displaced');
    if(kind==='covered')await uncover();
    const after=await readState();
    assert.equal(after.conflicts,pre.conflicts,'Retry does not replay the conflicted edit');
    assert.equal(after.generalWrites,pre.generalWrites,'No additional general settings write for a verified complete document');
  }

  const power=await page.evaluate(()=>window.__sectionFeedback.scope());
  const cues=cue=>expected(cue).map(r=>({...r,power}));
  const act=action=>input(action,power);
  const dialog=page.locator('[data-gp-modal][role="alertdialog"][aria-label="确认恢复默认应用"]');
  const confirm=dialog.getByRole('button',{name:'确认恢复',exact:true});
  const cancel=dialog.getByRole('button',{name:'取消',exact:true});
  const add=page.getByRole('button',{name:'+ 添加应用',exact:true});
  const phase=()=>page.evaluate(async()=>{await new Promise(requestAnimationFrame);await new Promise(requestAnimationFrame);});
  await page.evaluate(()=>{window.__fixture.launchMenuFeedback.restore={writes:[]};});
  const writes=()=>page.evaluate(()=>window.__fixture.launchMenuFeedback.restore.writes.slice());
  const heldRestore=()=>page.waitForFunction(()=>window.__fixture.launchMenuFeedback.restore.release);
  const replyRestore=mode=>page.evaluate(mode=>window.__fixture.launchMenuFeedback.restore.release(mode),mode);
  await reachByDirection(page,act,cues,add,restore,['left']);
  assert.deepEqual(await act('confirm'),cues('ShowModal'));
  assert.ok(await active(cancel));
  assert.deepEqual(await act('nav-right'),cues('BasicNav'));
  assert.ok(await active(confirm));
  await cover();await clear();
  await confirm.evaluate(el=>el.click());
  await phase();
  assert.deepEqual(await writes(),[],'Covered restore confirmation must not reach the settings write');
  assert.deepEqual(await act('back'),[]);
  assert.equal(await dialog.count(),1,'B must not dismiss the covered dialog');
  assert.deepEqual(await sounds(),[]);
  await uncover();
  const leave=await page.addStyleTag({content:'.fsr-pop-leave-active{transition-duration:30s!important}'});
  const oldConfirm=await confirm.elementHandle();
  assert.deepEqual(await act('back'),cues('HideModal'));
  assert.ok(await active(restore));
  assert.equal(await dialog.count(),0,'Retiring panel is immediately gone from the input layer');
  assert.equal(await oldConfirm.evaluate(el=>el.isConnected&&!!el.closest('[inert]')),true);
  assert.deepEqual(await act('confirm'),cues('ShowModal'));
  await oldConfirm.evaluate(el=>el.click());await phase();
  assert.deepEqual(await writes(),[],'A retired dialog must not confirm its replacement');
  assert.ok(await active(cancel));
  assert.deepEqual(await sounds(),cues('ShowModal'));
  await leave.evaluate(el=>el.remove());
  await clear();await cancel.tap();
  await dialog.waitFor({state:'hidden'});assert.deepEqual(await sounds(),cues('HideModal'));

  await cover();await clear();await restore.evaluate(el=>el.click());
  assert.equal(await dialog.count(),0,'A covered opener must not raise another dialog');
  assert.deepEqual(await sounds(),[]);await uncover();
  for(const reply of ['mismatch','ok']){
    await restore.focus();assert.deepEqual(await act('confirm'),cues('ShowModal'));
    assert.deepEqual(await act('nav-right'),cues('BasicNav'));
    assert.ok(await active(confirm));await clear();
    if(reply==='ok'&&page.viewportSize().height===800)await confirm.tap();
    else assert.deepEqual(await act('confirm'),[]);
    await heldRestore();assert.deepEqual(await sounds(),[]);
    assert.equal((await writes()).at(-1).length,5);
    if(reply==='mismatch'){
      await cover();await page.locator('#fixture-launch-menu-cover button').focus();
    }
    await replyRestore(reply);
    if(reply==='mismatch'){
      await dialog.getByRole('alert').filter({hasText:'配置写入回执未确认请求的更改'}).waitFor();
      assert.deepEqual(await sounds(),[]);
      assert.equal(await page.locator('.launch-card').count(),0);
      assert.ok(await active(page.locator('#fixture-launch-menu-cover button')),'A failed older save does not steal focus');
      assert.deepEqual(await act('back'),[]);
      assert.equal(await dialog.count(),1);
      await uncover();
      assert.deepEqual(await act('back'),cues('HideModal'));
      await dialog.waitFor({state:'hidden'});
    }else{
      await dialog.waitFor({state:'hidden'});
      assert.equal(await page.locator('.launch-card').count(),5);
      assert.deepEqual(await sounds(),cues('DefaultOk'));
    }
  }
  assert.equal((await writes()).length,2);
  await restore.focus();assert.deepEqual(await act('confirm'),cues('ShowModal'));
  assert.deepEqual(await act('nav-right'),cues('BasicNav'));
  assert.deepEqual(await act('confirm'),[]);
  await dialog.waitFor({state:'hidden'});
  assert.equal((await writes()).length,2,'Restoring the current default list is a no-op');
  assert.deepEqual(await sounds(),[]);

  await page.evaluate(()=>{window.__fixture.launchMenuFeedback.picker={calls:0};});
  const pickerCalls=()=>page.evaluate(()=>window.__fixture.launchMenuFeedback.picker.calls);
  const heldPicker=()=>page.waitForFunction(()=>window.__fixture.launchMenuFeedback.picker.release);
  const replyPicker=path=>page.evaluate(path=>window.__fixture.launchMenuFeedback.picker.release(path),path);
  const addReady=()=>add.locator('xpath=self::*[not(@disabled)]').waitFor({timeout:3000});
  const beginAdd=async touch=>{
    await clear();
    if(touch)await add.tap();
    else{
      await reachByDirection(page,act,cues,restore,add,['right']);
      assert.deepEqual(await act('confirm'),[]);
    }
    await heldPicker();assert.deepEqual(await sounds(),[]);
  };
  await beginAdd(false);
  await cover();
  await replyPicker('C:\\Fixture\\Covered.exe');
  await phase();
  assert.equal((await writes()).length,2,'A covered picker result must not write the application list');
  await addReady();assert.deepEqual(await sounds(),[]);await uncover();

  await cover();await clear();await add.evaluate(el=>el.click());await phase();
  assert.equal(await pickerCalls(),1,'A covered Add opener must not launch a picker');
  assert.deepEqual(await sounds(),[]);await uncover();

  await beginAdd(false);await replyPicker(null);await addReady();
  assert.equal((await writes()).length,2);assert.deepEqual(await sounds(),[]);
  for(const [touch,path] of [[false,'c:\\WINDOWS\\EXPLORER.EXE'],[true,'C:/Windows/explorer.exe']]){
    await beginAdd(touch);await replyPicker(path);await phase();
    assert.equal((await writes()).length,2,'An equivalent Windows application path must not enter the write queue');
    await addReady();await page.getByText('该应用已在列表中。',{exact:true}).waitFor({timeout:3000});
    assert.deepEqual(await sounds(),[],'Duplicate paths do not play a success cue');
  }
  for(const [touch,reply,path] of [
    [false,'mismatch','C:\\Fixture\\Unconfirmed.exe'],
    [false,'ok','C:\\Fixture\\Handheld.exe'],
    [true,'ok','C:\\Fixture\\Touch.exe'],
  ]){
    await beginAdd(touch);await replyPicker(path);await heldRestore();
    assert.equal((await writes()).at(-1).at(-1).path,path);
    assert.deepEqual(await sounds(),[],'Picking a file is not a save receipt');
    await replyRestore(reply);await addReady();
    assert.deepEqual(await sounds(),reply==='ok'?cues('DefaultOk'):[]);
  }
  await beginAdd(true);await replyPicker('C:\\Fixture\\CommittedUnderCover.exe');await heldRestore();
  assert.equal((await writes()).at(-1).at(-1).path,'C:\\Fixture\\CommittedUnderCover.exe');
  await cover();await replyRestore('ok');await addReady();
  await page.getByText('CommittedUnderCover',{exact:true}).waitFor({timeout:3000});
  assert.equal((await writes()).length,6,'Each admitted changed list is submitted once');
  assert.deepEqual(await sounds(),[],'An already submitted write can commit under the cover but cannot beep');
  await uncover();assert.deepEqual(await sounds(),[]);
}
async function displayTopologyFeedback(page,input,expected){
  await page.evaluate(()=>{window.__fixture.displayTopologyFeedback={calls:[]};});
  const buttons=page.locator('.topology-grid button');
  const [internal,external,clone,extend]=[0,1,2,3].map(index=>buttons.nth(index));
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const held=()=>page.waitForFunction(()=>window.__fixture.displayTopologyFeedback.release);
  const settle=async(result)=>{
    await page.evaluate(result=>window.__fixture.displayTopologyFeedback.release(result),result);
    await page.waitForFunction(()=>document.querySelector('.topology-grid button:enabled'));
  };
  await internal.focus();
  assert.deepEqual(await input('nav-right'),expected('BasicNav'));
  assert.equal(await external.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('confirm'),[],'Wait for the Shell receipt');
  await held();await settle(true);
  assert.deepEqual(await sounds(),expected('DefaultOk'));

  // The same Shell request remains available even when Windows changed externally.
  await clear();await external.tap();await held();await settle(true);
  const repeated=await sounds();

  await clear();await clone.tap();await held();await settle(true);
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Touch shares the single cue');

  await clear();await extend.tap();await held();await settle(false);
  assert.deepEqual(await sounds(),[],'Rejected Shell requests cannot confirm');
  assert.equal(await clone.evaluate(el=>el.classList.contains('on')),true);

  await clear();await extend.tap();await held();
  await page.evaluate(()=>{
    const cover=document.createElement('div');cover.id='fixture-topology-cover';cover.dataset.gpModal='';
    cover.style.cssText='position:fixed;inset:0;z-index:99999';document.body.append(cover);
  });
  await settle(true);
  const covered=await sounds();
  await page.locator('#fixture-topology-cover').evaluate(el=>el.remove());
  assert.equal(await extend.evaluate(el=>el.classList.contains('on')),true,'Feedback cannot gate the original request');

  await clear();await internal.tap();await held();
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11};
    window.__uiPowerFixture.state=state;window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  await page.waitForFunction(()=>JSON.stringify(window.__sectionFeedback.scope())==='[4,3,11]');
  await settle(true);
  assert.deepEqual(await sounds(),[],'A receipt from before the power generation change cannot confirm');
  assert.equal(await internal.evaluate(el=>el.classList.contains('on')),true);

  await page.evaluate(()=>window.__sectionFeedback.setSound(false));
  await internal.focus();
  assert.deepEqual(await input('nav-right',[4,3,11]),[]);
  assert.equal(await external.evaluate(el=>el===document.activeElement),true,'Muting sound does not change reachability');
  assert.deepEqual(await input('confirm',[4,3,11]),[]);
  await held();await settle(true);
  assert.deepEqual(await sounds(),[]);
  assert.equal(await external.evaluate(el=>el.classList.contains('on')),true,'Muting sound does not gate Shell');
  assert.deepEqual(await page.evaluate(()=>window.__fixture.displayTopologyFeedback.calls),
    [['/external'],['/external'],['/clone'],['/extend'],['/extend'],['/internal'],['/external']]);
  assert.deepEqual({repeated,covered},{repeated:[],covered:[]});
}

async function wallpaperSelectionFeedback(page,input,expected){
  const appearance=page.locator('[data-settings-section="appearance"]');
  const diagnostics=page.locator('[data-settings-section="diagnostics"]');
  const actions=page.locator('.background-actions');
  const choose=actions.locator('button').first(), remove=actions.getByRole('button',{name:'清除背景'});
  const idle=()=>actions.locator('xpath=self::*[@aria-busy="false"]').waitFor();
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const held=which=>page.waitForFunction(which=>!!window.__fixture.backgroundSelectionFeedback['release'+which],which);
  const release=(which,value)=>page.evaluate(([which,value])=>window.__fixture.backgroundSelectionFeedback['release'+which](value),[which,value]);
  const writes=()=>page.evaluate(()=>window.__fixture.backgroundSelectionFeedback.writes);
  await actions.waitFor();await choose.focus();
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await remove.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));
  assert.equal(await choose.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('confirm'),[],'Opening the picker is not a saved wallpaper');
  await held('Pick');await release('Pick',null);await idle();
  assert.deepEqual(await sounds(),[]);assert.deepEqual(await writes(),[]);

  await choose.tap();await held('Pick');await diagnostics.tap();await appearance.tap();await clear();
  await release('Pick','C:/fixture/late.png');await idle();
  assert.deepEqual(await writes(),[],'A picked file from the old tab cannot start an install');
  assert.deepEqual(await sounds(),[]);

  await choose.tap();await held('Pick');
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('ipc:window.minimized'));
    window.dispatchEvent(new Event('ipc:window.restored'));
  });
  await release('Pick','C:/fixture/old-window.png');await idle();
  assert.deepEqual(await writes(),[],'A picked file from before hide/restore cannot start an install');
  assert.deepEqual(await sounds(),[]);

  await choose.focus();assert.deepEqual(await input('confirm'),[]);await held('Pick');
  await release('Pick','C:/fixture/new.png');await held('Write');assert.deepEqual(await sounds(),[]);
  assert.deepEqual(await writes(),[{cmd:'background.install',source:'C:/fixture/new.png',expectedSelector:'initial'}]);
  await release('Write','saved');await idle();assert.deepEqual(await sounds(),expected('DefaultOk'));

  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await remove.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('confirm'),[]);await held('Write');
  await page.evaluate(()=>Object.assign(window.__fixture.backgroundState,{selector:'external',file:'external.png'}));
  await release('Write','saved');await idle();
  await page.getByRole('alert').filter({hasText:'壁纸已被其他操作更改'}).waitFor();
  await page.getByText('external.png',{exact:true}).waitFor();
  assert.deepEqual(await sounds(),[]);assert.equal((await writes()).length,2);

  await clear();await remove.press('Enter');await held('Write');await release('Write','malformed');await idle();
  assert.deepEqual(await sounds(),[]);
  assert.equal(await remove.isEnabled(),true,'Bad reply does not hide the still selected wallpaper');
  await remove.focus();assert.deepEqual(await input('confirm'),[]);await held('Write');
  assert.deepEqual((await writes()).at(-1),{cmd:'background.clear',expectedSelector:'external'});
  await release('Write','saved');await idle();
  assert.deepEqual(await sounds(),expected('DefaultOk'));assert.equal(await remove.isEnabled(),false);
  assert.equal(await choose.evaluate(el=>el===document.activeElement),true,'Clearing the last wallpaper silently restores usable focus');

  await choose.focus();assert.deepEqual(await input('confirm'),[]);await held('Pick');
  await release('Pick','C:/fixture/covered.png');await held('Write');
  await page.evaluate(()=>{const modal=document.createElement('div');modal.dataset.gpModal='';modal.style='position:fixed;inset:0';document.body.append(modal);});
  await release('Write','saved');await idle();assert.deepEqual(await sounds(),[]);
  assert.equal(await remove.isEnabled(),true,'Already submitted work keeps its real result under another modal');
}
async function wallpaperPositionFeedback(page,input,expected){
  await page.evaluate(()=>{
    const url='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#993600"/></svg>');
    Object.assign(window.__fixture,{selectedBackground:'/memory/wallpaper.svg',selectedBackgroundState:{enabled:true,kind:'image',url},wallpaperPositionFeedback:{reply:'accepted',writes:[]}});
  });
  await page.locator('[data-settings-section="appearance"]').tap();
  await page.getByRole('button',{name:'选择背景',exact:true}).tap();
  const trigger=page.getByRole('button',{name:'动态预览，按 A 调整壁纸位置',exact:true});
  const center=page.getByRole('button',{name:'居中',exact:true});
  const position=page.locator('.wallpaper-preview-media');
  const current=()=>position.evaluate(el=>el.style.objectPosition);
  const sounds=()=>page.evaluate(()=>window.__sectionFeedback.sounds.slice());
  const clear=()=>page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
  const hold=reply=>page.evaluate(reply=>{window.__fixture.wallpaperPositionFeedback.reply=reply;window.__settingsFeedback.hold=true;},reply);
  const held=()=>page.waitForFunction(()=>window.__settingsFeedback.release);
  const release=()=>page.evaluate(()=>{window.__settingsFeedback.release();});
  const writes=()=>page.evaluate(()=>window.__fixture.wallpaperPositionFeedback.writes);
  const settingsWrites=()=>page.evaluate(()=>window.__previewCalls.filter(call=>call.cmd==='settings.write'||call.cmd==='settings.wallpaperPosition.write').length);
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const waitPosition=expectedPosition=>page.waitForFunction(expectedPosition=>document.querySelector('.wallpaper-preview-media')?.style.objectPosition===expectedPosition,expectedPosition);
  const startDraft=async()=>{
    await trigger.focus();
    assert.deepEqual(await input('confirm'),expected('DefaultOk'));
    assert.deepEqual(await input('nav-right'),expected('SliderUp'));
  };
  await trigger.scrollIntoViewIfNeeded();
  await position.evaluate(el=>el.decode());
  const untouchedWrites=await settingsWrites();
  await trigger.focus();
  assert.deepEqual(await input('confirm'),expected('DefaultOk'),'A acknowledges entry into position editing');
  assert.deepEqual(await input('confirm'),[]);
  await settle();
  assert.equal(await trigger.getAttribute('aria-pressed'),'false');
  assert.deepEqual({writes:await settingsWrites(),sounds:await sounds()},{writes:untouchedWrites,sounds:[]},
    'An untouched draft cannot save or sound like a successful write');
  await startDraft();
  assert.deepEqual(await input('nav-left'),expected('SliderDown'));
  assert.equal(await current(),'50% 50%');
  assert.deepEqual(await input('confirm'),[]);
  await settle();
  assert.deepEqual({writes:await settingsWrites(),sounds:await sounds()},{writes:untouchedWrites,sounds:[]},
    'A draft restored to its original coordinates also exits without a save');
  await startDraft();
  assert.deepEqual(await input('nav-up'),expected('SliderDown'));
  assert.equal(await current(),'52% 48%');
  assert.deepEqual(await input('back'),[],'Cancel behaves like a slider and does not write');
  assert.equal(await current(),'50% 50%');
  assert.deepEqual(await writes(),[]);

  for(const reply of ['mismatch','fail','accepted']){
    await startDraft();
    await hold(reply);
    assert.deepEqual(await input('confirm'),[],'A must not acknowledge an unconfirmed save');
    await held();
    await release();
    if(reply==='accepted'){
      await page.waitForFunction(()=>window.__sectionFeedback.sounds.length>0);
      assert.equal(await current(),'52% 50%');
      assert.deepEqual(await sounds(),expected('DefaultOk'));
    }else{
      await waitPosition('50% 50%');
      assert.deepEqual(await sounds(),[]);
    }
  }
  await hold('accepted');await clear();
  await center.tap();await held();assert.deepEqual(await sounds(),[]);
  await release();
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length>0);
  assert.equal(await current(),'50% 50%');
  assert.deepEqual(await sounds(),expected('DefaultOk'),'Touch recenter shares the save confirmation');

  await startDraft();await hold('accepted');assert.deepEqual(await input('confirm'),[]);
  await held();await release();
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length>0);
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await center.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('nav-up'),expected('BasicNav'));
  assert.equal(await trigger.evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await input('nav-down'),expected('BasicNav'));
  assert.equal(await center.evaluate(el=>el===document.activeElement),true);
  await hold('accepted');assert.deepEqual(await input('confirm'),[]);
  await held();await release();
  await page.waitForFunction(()=>window.__sectionFeedback.sounds.length>0);
  assert.deepEqual(await sounds(),expected('DefaultOk'));
  assert.equal(await center.isEnabled(),false,'A cannot save centering twice');

  await startDraft();await hold('accepted');assert.deepEqual(await input('confirm'),[]);
  await held();
  await page.locator('[data-settings-section="device"]').tap();
  await trigger.waitFor({state:'detached'});
  await clear();
  await page.evaluate(()=>{
    window.__fixture.wallpaperConfirmationObserved=false;
    window.addEventListener('background:position-changed',()=>{window.__fixture.wallpaperConfirmationObserved=true;},{once:true});
  });
  await release();
  await page.waitForFunction(()=>window.__fixture.wallpaperConfirmationObserved);
  assert.deepEqual(await sounds(),[],'Returning a successful write after departing does not replay the cue');
  assert.deepEqual(await writes(),[[52,50],[52,50],[52,50],[50,50],[52,50],[50,50],[52,50]]);

  await page.locator('[data-settings-section="appearance"]').tap();
  await trigger.scrollIntoViewIfNeeded();
  const saved=await current();
  await startDraft();
  assert.notEqual(await current(),saved);
  const preSleepWrites=await settingsWrites();
  await clear();
  const ready=[4,3,12];
  await page.evaluate(()=>{
    const prior=window.__uiPowerFixture.state;
    for(const state of [
      {...prior,phase:'suspended',generation:4,suspendSerial:3,observedNotificationSequence:11,publicationRevision:11,hardwareWritesAllowed:false,inputReady:false},
      {...prior,generation:4,suspendSerial:3,observedNotificationSequence:12,publicationRevision:12},
    ]){
      window.__uiPowerFixture.state=state;
      window.__emitNativeEvent('power.lifecycleChanged',state);
    }
  });
  await page.waitForFunction(stamp=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify(stamp),ready);
  await settle();
  assert.deepEqual({editing:await trigger.getAttribute('aria-pressed'),value:await current(),sounds:await sounds()},
    {editing:'false',value:saved,sounds:[]},'The old draft must retire silently across suspend and wake');
  await trigger.focus();
  const wakeCue=cue=>[{...expected(cue)[0],power:ready}];
  assert.deepEqual(await input('confirm',ready),wakeCue('DefaultOk'),'A in the new scope starts a new draft');
  assert.equal(await current(),saved);
  assert.deepEqual(await input('back',ready),[]);
  assert.equal(await settingsWrites(),preSleepWrites,'Retiring the old and new drafts never writes settings');

  const frame=page.locator('.wallpaper-preview-frame');
  await trigger.focus();
  await page.keyboard.down('ArrowRight');
  assert.notEqual(await current(),saved);
  await page.evaluate(()=>{
    const state={...window.__uiPowerFixture.state,generation:5,observedNotificationSequence:13,publicationRevision:13};
    window.__uiPowerFixture.state=state;
    window.__emitNativeEvent('power.lifecycleChanged',state);
  });
  const awake=[5,3,13];
  await page.waitForFunction(stamp=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify(stamp),awake);
  await page.keyboard.up('ArrowRight');
  await settle();
  assert.deepEqual({value:await current(),writes:await settingsWrites(),sounds:await sounds()},
    {value:saved,writes:preSleepWrites,sounds:[]},'An old physical keyup cannot commit the pre-wake draft');

  await page.keyboard.down('ArrowLeft');
  await page.keyboard.press('Escape');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.up('ArrowLeft');
  assert.notEqual(await current(),saved);
  await settle();
  assert.equal(await settingsWrites(),preSleepWrites,'Releasing a key from the retired draft cannot submit its successor');
  await page.locator('[data-settings-section="appearance"]').focus();
  await page.keyboard.up('ArrowRight');await settle();
  assert.deepEqual({value:await current(),writes:await settingsWrites(),sounds:await sounds()},
    {value:saved,writes:preSleepWrites,sounds:[]},'Focus loss cancels rather than saving a held keyboard draft');

  const latestCue=cue=>[{...expected(cue)[0],power:awake}];
  await hold('accepted');
  await trigger.press('ArrowRight');await held();assert.deepEqual(await sounds(),[]);
  await trigger.press('ArrowRight');
  assert.deepEqual(await input('confirm',awake),[]);
  assert.equal(await settingsWrites(),preSleepWrites+1,'One write in flight, with no repeat by keyboard or A');
  await release();await page.waitForFunction(()=>window.__sectionFeedback.sounds.length>0);
  assert.deepEqual(await sounds(),latestCue('SliderUp'),'Physical arrow confirms only the effective saved change');
  await clear();
  const beforePointer=await current(),pointerWrites=await settingsWrites();
  await frame.scrollIntoViewIfNeeded();
  const rect=await frame.boundingBox(),x=rect.x+rect.width*.5,y=rect.y+rect.height*.5;
  const touch=await page.context().newCDPSession(page);
  try{
    const point=(type,x)=>touch.send('Input.dispatchTouchEvent',{type,touchPoints:x===undefined?[]:[{x,y}]});
    const drag=async original=>{await point('touchStart',x);await point('touchMove',x+32);assert.notEqual(await current(),original);};
    await point('touchStart',x);await point('touchEnd');await settle();
    assert.equal(await settingsWrites(),pointerWrites,'Tap without displacement must not save');
    await drag(beforePointer);await point('touchCancel');await settle();
    assert.deepEqual({value:await current(),writes:await settingsWrites(),sounds:await sounds()},
      {value:beforePointer,writes:pointerWrites,sounds:[]});

    await drag(beforePointer);
    await page.evaluate(()=>window.__setAppearanceUiPreference({backgroundPositionX:72,backgroundPositionY:45}));
    await point('touchEnd');await settle();
    assert.deepEqual({value:await current(),writes:await settingsWrites(),sounds:await sounds()},
      {value:'72% 45%',writes:pointerWrites+1,sounds:[]},'A same-field update retires the drag without replaying it');

    await hold('accepted');await drag('72% 45%');await point('touchEnd');await held();
    assert.deepEqual(await sounds(),[],'No slider cue until the pointer save is confirmed');
    await release();await page.waitForFunction(()=>window.__sectionFeedback.sounds.length>0);
    assert.deepEqual(await sounds(),latestCue('SliderDown'));
    await clear();
    const pointerSaved=await current(),beforeSuspend=await settingsWrites();
    await drag(pointerSaved);
    await page.evaluate(()=>{
      const prior=window.__uiPowerFixture.state;
      for(const state of [
        {...prior,phase:'suspended',generation:6,suspendSerial:4,observedNotificationSequence:14,publicationRevision:14,hardwareWritesAllowed:false,inputReady:false},
        {...prior,generation:6,suspendSerial:4,observedNotificationSequence:15,publicationRevision:15},
      ]){
        window.__uiPowerFixture.state=state;
        window.__emitNativeEvent('power.lifecycleChanged',state);
      }
    });
    await page.waitForFunction(()=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify([6,4,15]));
    await point('touchEnd');await settle();
    assert.deepEqual({value:await current(),writes:await settingsWrites(),sounds:await sounds()},
      {value:pointerSaved,writes:beforeSuspend,sounds:[]},'A pre-suspend drag cannot commit after wake');
  }finally{await touch.detach();}
  await startDraftAt([6,4,15]);
  const proposed=await current(),beforePeer=await settingsWrites();
  await hold('peer');
  assert.deepEqual(await input('confirm',[6,4,15]),[]);
  await held();await release();
  await page.getByText('壁纸位置未保存：配置已变化，请重试。',{exact:true}).waitFor();
  assert.equal(await current(),proposed,'Apply the peer coordinates from the conflict receipt');
  assert.equal(await settingsWrites(),beforePeer+1,'No retry or unguarded write on conflict');
  assert.deepEqual(await sounds(),[],'Even equal coordinates cannot acknowledge a peer write');
  async function startDraftAt(power){
    await trigger.focus();
    const cue=name=>[{...expected(name)[0],power}];
    assert.deepEqual(await input('confirm',power),cue('DefaultOk'));
    assert.deepEqual(await input('nav-right',power),cue('SliderUp'));
  }
}
try{
  browser=await chromium.launch({headless:true,executablePath,env});
  const settingsSwitchCases=[['/settings','feedback-tiers'],['/settings','diagnostic-preferences'],['/settings','switch-receipts'],['/settings','appearance-preferences'],['/settings','appearance-tuning'],['/settings','ccd-settings']];
  if(modeFilter==='diagnostic-controls')settingsSwitchCases.push(['/settings','diagnostic-controls']);
  const personaCases=['persona-layer','persona-runtime','persona-conflict','persona-late-write','persona-late-clear','ownership-sound','ownership-conflict','ownership-late-success','shortcut-editor-entry-layer','shortcut-editor-late-layer'].map(mode=>['/button-mapping',mode]);
  personaCases.push(...['radial-return-entry','radial-return-late'].map(mode=>['/radial',mode]));
  personaCases.push(['/steam','mapping-return'], ['/gyro-motion','gyro-save-power'], ['/gyro-motion','gyro-calibration-power']);
  for(const height of [720,800])for(const [route,mode] of [...personaCases,['/fan'],['/sleep'],['/settings'],...settingsSwitchCases,['/settings','update-actions'],['/settings','device-actions'],['/settings','undervolt-actions'],['/settings','wallpaper-position'],['/settings','wallpaper-selection'],['/settings','theme-covered'],['/settings','top-music-notice'],['/settings','top-music-notice-late'],['/button-mapping'],['/button-mapping','shortcuts'],['/button-mapping','shortcut-pager'],['/button-mapping','shortcut-editor-draft'],['/button-mapping','shortcut-card-sync'],['/button-mapping','calibration'],['/button-mapping','manual-vibration'],['/button-mapping','lighting-tuning'],['/touch-mouse'],['/touch-mouse','mouse-rules'],['/touch-mouse','custom-touch-ranges'],['/gyro-motion'],['/gyro-motion','ranges'],['/schedule','dedicated'],['/schedule','undervolt-actions'],['/schedule','top'],['/schedule','profile-create'],['/schedule','rules'],['/schedule','rules-edit'],['/schedule','simulation'],['/schedule','choices'],['/schedule','choices-conflicts'],['/schedule','choices-ccd'],['/rtss'],['/radial'],['/steam'],['/steam','wallpaper'],['/steam','session-actions'],['/steam','library-handoff'],['/steam','linked-launch'],['/steam','linked-config'],['/quick','scanner'],['/quick','scanner-return'],['/quick','trainer-feedback'],['/quick','game-speed'],['/quick','game-refresh'],['/quick','game-menu'],['/quick','game-controls'],['/quick','shell-handoff'],['/quick','opti'],['/quick','lossless'],['/quick','music'],['/quick','music-transport'],['/quick','explicit-reads'],['/quick','music-volume'],['/quick','launch-menu'],['/quick','display-topology']]){
    if(routeFilter&&route!==routeFilter)continue;
    if(modeFilter&&mode!==modeFilter&&!(route==='/steam'&&!mode&&modeFilter==='repair'))continue;
    if((mode==='library-handoff'||mode==='mouse-rules')&&modeFilter!==mode)continue;
    const name=`${route}${mode?' '+mode:''} 1280x${height}`;
    const page=await browser.newPage({viewport:{width:1280,height},hasTouch:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(8000);
    try{
      const controller=route==='/button-mapping';
      if(mode==='music-transport')await page.addInitScript(()=>{
        window.Audio=class extends EventTarget {
          src='';paused=true;ended=false;error=null;pending=[];
          constructor(){super();window.__musicTransportAudio=this;}
          getAttribute(){return this.src||null;}
          removeAttribute(){this.src='';}
          load(){}
          play(){return new Promise((resolve,reject)=>this.pending.push({resolve,reject}));}
          pause(){this.paused=true;this.dispatchEvent(new Event('pause'));}
          settle(success,position){
            const [request]=this.pending.splice(position,1);
            if(!success){request.reject(Error('fixture playback failure'));return;}
            this.paused=false;this.dispatchEvent(new Event('play'));request.resolve();
          }
        };
      });
      const params=new URLSearchParams({route,nativeWidth:'1',sectionFeedback:'1',controllerScope:mode&&mode!=='simulation'&&!settingsSwitchCases.some(([,name])=>name===mode)?'dedicated':'global'});
      if(route==='/schedule'&&mode==='dedicated')params.set('keepAlive','1');
      if(route==='/settings')params.set('settingsFeedback','1');
      if(mode?.startsWith('top-music-notice'))params.set('topMusicNotice','1');
      if(mode==='device-actions')params.set('deviceActions','1');
      if(mode==='appearance-tuning'||mode==='wallpaper-position')params.set('appearanceTuning','1');
      if(mode==='switch-receipts'){
        params.set('settingsSwitchReceipts','1');
        params.set('deviceActions','1');
        await page.addInitScript(()=>{
          let fixture;
          Object.defineProperty(window,'__fixture',{configurable:true,get:()=>fixture,set:value=>{
            fixture=value;fixture.settingsSwitchReceipts={msi:false,predownload:false,calls:[],cancels:0};
          }});
        });
      }
      if(mode==='undervolt-actions')params.set('uvActions','1');
      if(mode==='update-actions')await page.addInitScript(()=>{
        let fixture;
        Object.defineProperty(window,'__fixture',{configurable:true,get:()=>fixture,set:value=>{
          fixture=value;fixture.updateActionsFeedback={calls:[],pending:{}};
        }});
      });
      if(mode==='wallpaper-selection')await page.addInitScript(()=>{
        let fixture;
        Object.defineProperty(window,'__fixture',{configurable:true,get:()=>fixture,set:value=>{
          fixture=value;
          const url='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
          fixture.backgroundState={enabled:true,kind:'image',url,file:'existing.png',selector:'initial'};
          fixture.backgroundSelectionFeedback={url,picks:0,writes:[]};
        }});
      });
      if(mode==='linked-launch')await page.addInitScript(()=>{
        let fixture;
        Object.defineProperty(window,'__fixture',{configurable:true,get:()=>fixture,set:value=>{
          fixture=value;fixture.steamLinkedLaunchFeedback={calls:[],exe:'C:\\Fixture\\Steam.exe'};
        }});
      });
      if(mode==='linked-config')await page.addInitScript(()=>{
        let fixture;
        Object.defineProperty(window,'__fixture',{configurable:true,get:()=>fixture,set:value=>{
          fixture=value;
          fixture.steamLinkedConfigFeedback={reads:[],picks:[],edits:[],expired:[],serial:0,config:{ok:true,
            fixed:{steamscale:{enabled:false,token:'scale-0'},steamcheat:{enabled:true,token:'cheat-0'}},
            custom:[{id:'fixture-existing',name:'Fixture Existing.exe',exe:'C:\\Fixture\\Fixture Existing.exe',enabled:true,token:'existing-0'}],
          }};
        }});
      });
      if(route==='/touch-mouse')params.set('steamMouseSeed','standard');
      if(mode==='shortcuts'||mode==='shortcut-pager'||mode==='shortcut-card-sync'||mode==='shortcut-editor-draft'){params.set('shortcutSeed','empty');params.set('shortcutFeedback','1');}
      if(mode==='shortcut-editor-draft')params.set('shortcutEditorPager','1');
      if(mode?.startsWith('radial-return-')){params.set('shortcutSeed','empty');params.set('shortcutFeedback','1');params.set('controllerScope','global');}
      if(mode==='mapping-return'){params.set('shortcutSeed','empty');params.set('shortcutFeedback','1');params.set('controllerScope','global');}
      if(mode?.endsWith('-layer')&&mode.startsWith('shortcut-editor-')){params.set('shortcutSeed','empty');params.set('shortcutFeedback','1');params.set('controllerScope','global');}
      if(mode==='shortcut-pager')params.set('shortcutPager','1');
      if(mode==='shortcut-card-sync')params.set('shortcutCardSync','1');
      if(mode==='scanner'||mode==='scanner-return'){params.set('trainerMenu',mode==='scanner'?'scanner-close':'scanner-restart');params.set('controllerScope','global');}
      if(mode==='trainer-feedback'){params.set('trainerMenu','launch-uncertain');params.set('controllerScope','global');}
      if(mode==='lossless'){params.set('trainerMenu','lossless-xbox');params.set('controllerScope','global');}
      if(mode==='opti'||mode==='launch-menu'||mode==='display-topology'||mode==='game-speed'||mode==='game-refresh'||mode==='game-menu'||mode==='game-controls'||mode==='shell-handoff')params.set('controllerScope','global');
      if(mode==='game-controls')await page.addInitScript(()=>{
        let fixture;
        Object.defineProperty(window,'__fixture',{configurable:true,get:()=>fixture,set:value=>{
          fixture=value;
          Object.assign(fixture.game,{valid:true,generation:1,identityGeneration:1});
          fixture.gameControlsFeedback={calls:[]};
        }});
      });
      if(mode?.startsWith('choices'))params.set('controllerScope','global');
      if(mode==='calibration')params.set('controllerScope','global');
      if(mode?.startsWith('persona-')||mode?.startsWith('ownership-')){params.set('controllerScope','global');params.set('virtualStartSeed','global');}
      if(mode?.startsWith('ownership-')||mode?.startsWith('persona-'))params.set('controllerPower','1');
      if(mode==='gyro-save-power')params.set('controllerPower','1');
      if(mode==='choices-ccd'||mode==='ccd-settings'){
        params.set('device','uniform');
        await page.addInitScript(()=>{
          let fixture;
          Object.defineProperty(window,'__fixture',{configurable:true,get:()=>fixture,set:value=>{
            fixture=value;fixture.ccdFeedback={mode:0,writes:[],reply:'applied'};
          }});
        });
      }
      if(mode==='music'||mode==='explicit-reads'||mode==='launch-menu'){params.set('controllerScope','global');params.set('keepAlive','1');}
      await page.goto(`http://127.0.0.1:${server.address().port}/product.html?${params}`);
      await page.waitForFunction(()=>window.__previewReady);
      await page.evaluate(vibration=>{
        const state={phase:'ready',known:true,generation:3,suspendSerial:2,observedNotificationSequence:10,
          publicationRevision:10,notificationPending:false,hardwareWritesAllowed:true,inputReady:true,hibernateAvailable:true};
        window.__uiPowerFixture.state=state;
        window.__emitNativeEvent('power.lifecycleChanged',state);
        window.__sectionFeedback.start(vibration);
      },mode==='manual-vibration');
      const power=[3,2,10];
      await page.waitForFunction(stamp=>JSON.stringify(window.__sectionFeedback.scope())===JSON.stringify(stamp),power);
      let seq=0;
      const input=(action,stamp=power,keyFeedbackConfirm=false,inputScope)=>page.evaluate(async ({action,stamp,keyFeedbackConfirm,uiSeq,inputScope})=>{
        const f=window.__sectionFeedback;
        f.sounds.length=0;
        window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action,uiSeq,repeat:false,
          provenance:{session:'section-fixture',keyFeedbackPower:stamp,keyFeedbackConfirm,
            inputPowerScope:inputScope??f.scope(),inputPowerPublicationRevision:window.__uiPowerFixture.state.publicationRevision}}}));
        while(f.pending())await new Promise(requestAnimationFrame);
        return f.sounds.slice();
      },{action,stamp,keyFeedbackConfirm,uiSeq:++seq,inputScope});
      const expected=cue=>[{cue,document:'section-feedback',power}];
      if(mode==='mapping-return'){
        await steamMappingReturnFeedback(page,input,expected,reachByDirection);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(mode?.startsWith('persona-')||mode?.startsWith('ownership-')){
        await (mode.startsWith('persona-')?controllerPersonaFeedback:controllerOwnershipFeedback)(page,input,expected,mode);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(mode?.startsWith('top-music-notice')){
        await topMusicNoticeFeedback(page,input,expected,mode.endsWith('-late'));
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(mode?.startsWith('radial-return-')||mode?.endsWith('-layer')&&mode.startsWith('shortcut-editor-')){
        await (mode.startsWith('radial-return-')?radialReturnFeedback:shortcutEditorLayerFeedback)(page,input,expected,reachByDirection,mode);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(mode==='shortcut-editor-draft'){
        await shortcutEditorDraftFeedback(page,input,expected);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(mode==='explicit-reads'||mode==='shortcut-pager'||mode==='shortcut-card-sync'){
        await (mode==='explicit-reads'?explicitReadsFeedback:mode==='shortcut-pager'?shortcutPagerFeedback:shortcutCardSyncFeedback)(page,input,expected);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(route==='/touch-mouse'&&mode==='mouse-rules'){
        await page.locator('[data-mouse-add="blacklist"]:enabled').waitFor();
        await mouseRuleFeedback(page,input,expected);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(route==='/touch-mouse'&&mode==='custom-touch-ranges'){
        await customTouchRanges(page,input,expected);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(mode==='gyro-save-power'||mode==='gyro-calibration-power'){
        await (mode==='gyro-save-power'?gyroSavePowerFeedback:gyroCalibrationPowerFeedback)(page);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);console.log('PASS '+name);continue;
      }
      if(route==='/gyro-motion'&&mode==='ranges'){
        await gyroRangeFeedback(page,input,expected);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(mode==='manual-vibration'||mode==='lighting-tuning'){
        await (mode==='manual-vibration'?manualVibrationFeedback:lightingTuningFeedback)(page,input,expected);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(route==='/fan'||route==='/sleep'||route==='/rtss'||route==='/radial'||route==='/settings'||route==='/steam'||mode==='shortcuts'||mode==='calibration'||mode==='undervolt-actions'){
        if(route==='/fan'){
          await fanBootFeedback(page,input,expected);
          await fanCurveFeedback(page,input,expected);
        }
        else if(route==='/sleep')await sleepControlFeedback(page,input,expected);
        else if(route==='/steam'&&mode==='linked-config')await steamLinkedConfigFeedback(page,input,expected,power);
        else if(route==='/steam'&&mode==='library-handoff')await steamLibraryHandoffFeedback(page,input,expected);
        else if(route==='/steam')await (mode==='linked-launch'?steamLinkedLaunchFeedback:mode==='session-actions'?steamSessionFeedback:mode==='wallpaper'?steamWallpaperManualFeedback:steamRepairFeedback)(page,input,expected);
        else if(mode==='calibration')await calibrationFeedback(page,input,expected);
        else if(mode==='update-actions')await settingsUpdateActionsFeedback(page,input,expected);
        else if(mode==='diagnostic-preferences')await diagnosticPreferencesFeedback(page,input,expected);
        else if(mode==='diagnostic-controls')await diagnosticControlsFeedback(page,input,expected);
        else if(mode==='switch-receipts')await settingsSwitchReceiptsFeedback(page,input,expected);
        else if(mode==='feedback-tiers')await keyFeedbackTierControls(page,input,expected);
        else if(mode==='appearance-preferences')await appearancePreferenceFeedback(page,input,expected);
        else if(mode==='appearance-tuning')await appearanceTuningFeedback(page,input,expected,power);
        else if(mode==='device-actions')await deviceActionFeedback(page,input,expected);
        else if(mode==='ccd-settings')await settingsCcdFeedback(page,input,expected);
        else if(mode==='undervolt-actions')await undervoltActionFeedback(page,input,expected,route==='/settings');
        else if(mode==='wallpaper-position')await wallpaperPositionFeedback(page,input,expected);
        else if(mode==='wallpaper-selection')await wallpaperSelectionFeedback(page,input,expected);
        else if(mode==='theme-covered')await themeSelectionFeedback(page,input,expected,true);
        else await (mode==='shortcuts'?shortcutEditorFeedback:route==='/rtss'?monitorEditorFeedback:route==='/settings'?settingsControlsFeedback:radialEditorFeedback)(page,input,expected);
        if(route==='/radial'){
          fs.mkdirSync(path.join(out,'evidence'),{recursive:true});
          await radialGestureCases({browser,url:`http://127.0.0.1:${server.address().port}`,height,task:out,
            actionCase:async(label,size,test)=>{await test();cases.push(`${label} 1280x${size}`);}});
        }
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(mode){
        if(mode==='top'){
          await input('edit-game');
          await page.locator('[data-gp-game-quick-menu]').waitFor().catch(async error=>{
            const state=await page.evaluate(()=>({errors:window.__previewErrors,focus:document.activeElement?.className,
              game:document.querySelector('.game-recognition-status')?.innerText,
              popup:document.querySelector('.game-recognition-popover')?.innerText,modal:document.querySelector('[data-gp-modal]')?.className}));
            throw Error('Y menu did not open: '+JSON.stringify(state),{cause:error});
          });
        }
        const trigger=mode==='top'?page.locator('[data-gp-game-quick-menu]').getByRole('button',{name:'全局模式',exact:true}):page.locator('[data-performance-remove]');
        if(mode==='rules')await gameRulesBackFeedback(page,input,expected);
        else if(mode==='rules-edit')await gameRuleEditFeedback(page,input,expected);
        else if(mode==='profile-create')await profileCreateFeedback(page,input,expected);
        else if(mode==='scanner')await valueScannerFeedback(page,input,expected);
        else if(mode==='scanner-return')await valueScannerReturnFeedback(page,input,expected);
        else if(mode==='trainer-feedback')await trainerMenuFeedback(page,input,expected);
        else if(mode==='game-speed')await gameSpeedFeedback(page,input,expected);
        else if(mode==='game-refresh')await gameRefreshFeedback(page,input,expected);
        else if(mode==='game-menu')await gameMenuFeedback(page,input,expected);
        else if(mode==='game-controls')await gameControlsFeedback(page,input,expected);
        else if(mode==='shell-handoff')await shellHandoffFeedback(page,input,expected);
        else if(mode==='opti')await optiPickerFeedback(page,input,expected);
        else if(mode==='lossless')await losslessFeedback(page,input,expected);
        else if(mode==='music')await musicControlsFeedback(page,input,expected);
        else if(mode==='music-transport')await musicTransportFeedback(page,input,expected);
        else if(mode==='music-volume')await musicVolumeFeedback(page,input,expected);
        else if(mode==='launch-menu')await launchMenuFeedback(page,input,expected);
        else if(mode==='display-topology')await displayTopologyFeedback(page,input,expected);
        else if(mode==='simulation')await performanceSimulationFeedback(page,input,expected);
        else if(mode==='choices')await performanceChoicesFeedback(page,input,expected);
        else if(mode==='choices-conflicts')await performanceChoiceConflicts(page,input,expected);
        else if(mode==='choices-ccd')await performanceCcdFeedback(page,input,expected);
        else await profileRemovalFeedback(page,input,expected,trigger,mode==='dedicated');
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      if(route==='/gyro-motion'){
        const open=page.locator('.gyro-simulation-open');
        await open.waitFor();
        const virtualReceipt=power=>page.evaluate(power=>window.__emitNativeEvent('gamepad.state',{
          connected:true,inputReceiptPowerScope:power,virtualOutput:{state:'active',
            requestedPersona:'steamdeck',boundPersona:'steamdeck',hostEpoch:1,hostAlive:true,
            prepared:true,neutralized:true,frameAccepted:true,sourceLive:true,sourceCurrent:true,steamRunning:true},
        }),power);
        await virtualReceipt([2,2,9]);
        assert.equal(await open.isEnabled(),false,'Old virtual output must not enable the simulation');
        await open.evaluate(el=>el.click());
        assert.equal(await page.locator('.gyro-simulation-window').count(),0);
        assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),[]);
        await virtualReceipt(power);
        await gyroFeedback(page,input,expected);
        await gyroPresetActionFeedback(page,input,expected);
        await gyroDropdownFeedback(page,input,expected);
        await gyroSwitchFeedback(page,input,expected);
        await gyroCommandFeedback(page,input,expected);
        await gyroAdvancedDisclosureFeedback(page,input,expected);
        assert.deepEqual(errors,[]);
        assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
        cases.push(name);
        console.log('PASS '+name);
        continue;
      }
      const first=page.locator(controller?'[data-controller-section="controller"]':'[data-touch-mouse-section="mouse"]');
      const second=page.locator(controller?'[data-controller-section="calibration"]':'[data-touch-mouse-section="touch"]');
      const tab=page.locator(controller?'[data-controller-section="feedback"]':'[data-touch-mouse-section="custom"]');
      const within=controller?page.getByRole('slider',{name:'震动强度',exact:true}):page.locator('[data-add-touch-key]');
      const active=locator=>locator.evaluate(el=>el===document.activeElement);
      await first.focus();
      assert.deepEqual(await input('nav-right'),expected('BasicNav'));
      assert.equal(await active(second),true);
      assert.deepEqual(await input('nav-right'),expected('BasicNav'));
      assert.equal(await active(tab),true);
      assert.deepEqual(await input('confirm'),expected('InnerTabs'));
      assert.equal(await tab.getAttribute('aria-pressed'),'true');
      await within.waitFor({state:'visible'});
      assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      assert.equal(await page.evaluate(()=>!document.activeElement.closest('nav')&&document.activeElement!==document.body),true);
      const returned=await input('back');
      assert.equal(await active(tab),true);
      assert.deepEqual(returned,expected('BasicNav'),'B focused the current title but did not emit exactly one navigation cue');
      assert.deepEqual(await input('confirm'),[],'Selected title is not another section change');
      assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      assert.deepEqual(await input('back',[2,2,9]),[],'An old input must not acquire a new cue');
      assert.equal(await active(tab),true);
      assert.deepEqual(await input('nav-down'),expected('BasicNav'));
      await tab.evaluate(el=>el.setAttribute('data-gp-disable-nav-sounds',''));
      assert.deepEqual(await input('back'),[]);
      assert.equal(await active(tab),true);
      await tab.evaluate(el=>el.removeAttribute('data-gp-disable-nav-sounds'));
      await within.focus();
      assert.deepEqual(await input('confirm'),expected(controller?'DefaultOk':'ShowModal'));
      if(controller){
        assert.equal(await page.evaluate(()=>window.__gamepadAudit.editing()),true);
        assert.deepEqual(await input('back'),[],'The first B only cancels slider editing');
        assert.equal(await page.evaluate(()=>window.__gamepadAudit.editing()),false);
      }else{
        const keyboard=page.locator('.keyboard-output-dialog');
        await keyboard.waitFor();
        assert.deepEqual(await input('back'),expected('HideModal'));
        await keyboard.waitFor({state:'detached'});
        assert.equal(await page.evaluate(()=>window.__customTouchMemory.writes.length),0);
        assert.equal(await active(within),true);
        assert.deepEqual(await input('confirm'),expected('ShowModal'));
        await keyboard.waitFor();
        assert.deepEqual(await input('back',[2,2,9]),[],'Stale B can dismiss without producing a cue');
        await keyboard.waitFor({state:'detached'});
        await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
        await within.tap();
        await keyboard.waitFor();
        assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),expected('ShowModal'));
        const close=keyboard.locator('.keyboard-close');
        await close.focus();
        assert.deepEqual(await input('confirm'),expected('HideModal'));
        await keyboard.waitFor({state:'detached'});
        assert.deepEqual(await input('confirm'),expected('ShowModal'));
        await keyboard.waitFor();
        await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
        await keyboard.getByRole('button',{name:'选择 KeyF',exact:true}).tap();
        await keyboard.waitFor({state:'detached'});
        await page.waitForFunction(()=>window.__customTouchMemory.writes.length===1);
        assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),expected('DefaultOk'));
        assert.equal(await page.evaluate(()=>window.__customTouchMemory.config.keys.at(-1).keys[0].code),'KeyF');
        await customTouchSwitches(page,input,expected,power);
        await customTouchActions(page,input,expected,power);
        await within.focus();
      }
      assert.equal(await active(within),true);
      assert.deepEqual(await input('back'),expected('BasicNav'));
      assert.equal(await active(tab),true);
      await page.evaluate(()=>{window.__sectionFeedback.sounds.length=0;});
      await second.tap();
      assert.equal(await second.getAttribute('aria-pressed'),'true');
      assert.deepEqual(await page.evaluate(()=>window.__sectionFeedback.sounds),expected('InnerTabs'));
      if(!controller){
        await first.tap();
        const add=page.locator('[data-mouse-add="blacklist"]');
        const editor=page.locator('.mouse-rule-editor');
        await page.waitForFunction(()=>document.querySelector('[data-mouse-add="blacklist"]:enabled')).catch(async error=>{
          const state=await page.evaluate(()=>({panel:document.querySelector('.touch-mouse-page')?.dataset.touchMousePanel,
            persona:document.querySelector('.touch-mouse-persona')?.textContent,hints:[...document.querySelectorAll('.mouse-settings-hint')].map(el=>el.textContent),power:window.__uiPowerState()}));
          throw new Error(`Mouse editor unavailable: ${JSON.stringify(state)}`,{cause:error});
        });
        await mousePolicyFeedback(page,input,expected);
        const rules=()=>page.evaluate(()=>window.__fixture.mouseRules??{blacklist:[],whitelist:[]});
        const before=await rules();
        await add.focus();
        assert.deepEqual(await input('confirm'),expected('DefaultOk'));
        await editor.locator('input').fill('uncommitted.exe');
        assert.deepEqual(await input('back'),expected('BasicNav'),'Inline editor B owns exactly one return cue');
        assert.equal(await editor.count(),0);
        assert.equal(await active(add),true);
        assert.deepEqual(await rules(),before);
        assert.deepEqual(await input('confirm'),expected('DefaultOk'));
        assert.deepEqual(await input('back',[2,2,9]),[],'Old B may collapse the editor, but must not play');
        assert.equal(await editor.count(),0);
        assert.equal(await active(add),true);
        await mouseRuleFeedback(page,input,expected);
      }
      assert.deepEqual(errors,[]);
      assert.deepEqual(await page.evaluate(()=>window.__previewErrors),[]);
      cases.push(name);
      console.log('PASS '+name);
    }catch(error){
      failures.push({name,error:String(error),errors});
      console.error(name,error);
    }finally{await page.close();}
  }
}finally{
  await browser?.close();
  await new Promise(resolve=>server.close(resolve));
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({cases,failures,routeFilter:routeFilter||null,scope:'Real Vue and gamepad engine, memory IPC, no device or audio output'},null,2),{flag:'wx'});
}
assert.deepEqual(failures,[]);
if(routeFilter)assert.ok(cases.length>0,'The route filter matched no scenarios');

}
