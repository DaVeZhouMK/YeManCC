import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

function source(file, from, to) {
  const text = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const a = text.indexOf(from), b = text.indexOf(to, a + from.length);
  assert(a >= 0 && b > a, file);
  return transformSync(text.slice(a,b).replace(/^export /gm,''), {loader:'ts'}).code;
}
const power = source('src/bridge/powerLifecycleState.ts','export interface SharedPowerLifecycleSnapshot','type Listener=');
const view = source('src/views/SettingsView.vue','const bgPositionSaved','const bgBlurMin');
const repository = source('src/bridge/settingsRepository.ts','export function saveWallpaperPosition','/** Compare the displayed channel');
const ui = source('src/bridge/uiSettings.ts','export function setUiWallpaperPosition','async function writeUiSettings');
const center={x:50,y:50}, target={x:56,y:60};
const ready={known:true,phase:'ready',hardwareWritesAllowed:true,generation:6,suspendSerial:2,observedNotificationSequence:5,publicationRevision:10,admissionRevision:1};
const gate=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
const flush=()=>new Promise(r=>setImmediate(r));

function setup(queued=false) {
  const calls=[], confirmed=[], events=[], queue=gate(), response=gate();
  const repo={writeQueue:queued?queue.promise:Promise.resolve(),settingsGeneration:1,verifiedVersion:1,cache:{ui:{}},
    recoveryState:{persisted:true},boundedSettingsIO:value=>value,assertSettingsGeneration:n=>assert.equal(n,1),
    isObject:v=>!!v&&typeof v==='object',settingsStore:{writeWallpaperPosition(...args){calls.push(args);return response.promise;}}};
  vm.runInNewContext(repository,repo);
  const settings={writeQueue:Promise.resolve(),getSettingsGeneration:()=>1,assertSettingsGeneration:repo.assertSettingsGeneration,
    saveWallpaperPosition:repo.saveWallpaperPosition,saveWallpaperTuning:repo.saveWallpaperTuning,settings:{},window:{dispatchEvent:e=>events.push(e)},
    getUiSettings:()=>settings.settings,CustomEvent:class { constructor(name,payload){Object.assign(this,{name,payload});} }};
  vm.runInNewContext(ui,settings);
  const c={ref:value=>({value}),getBackgroundPosition:()=>center,previewBackgroundPosition:value=>value,
    settingsFeedbackEpoch:5,settingsActive:{value:true},settingsSection:{value:'appearance'},isUiVisible:()=>true,errMsg:{value:''},
    power:{...ready},setBackgroundPosition:settings.setUiWallpaperPosition};
  c.getSharedPowerLifecycle=()=>c.power;
  vm.runInNewContext(power+view,c);
  return {c,repo,settings,calls,events,confirmed,queue,response,save:()=>c.savePosition(target,()=>confirmed.push(true))};
}
for (const phase of ['during-edit','queued','late-receipt','native-retired','current']) {
  const f=setup(phase==='queued');
  f.c.previewPosition(target);
  if(phase==='during-edit')f.c.power.publicationRevision++;
  const save=f.save();
  await flush();
  if(phase==='queued'){f.c.power.publicationRevision++;f.queue.resolve();}
  if(phase==='late-receipt')f.c.power.admissionRevision++;
  if(phase==='late-receipt'||phase==='native-retired'||phase==='current'){
    assert.deepEqual(JSON.parse(JSON.stringify(f.calls)),[[center,target,{powerScope:[6,2,5],powerPublicationRevision:10}]]);
    f.response.resolve(phase==='native-retired'?{status:'power-superseded'}:{status:'changed',position:target});
  }else assert.equal(f.calls.length,0);
  await save;
  assert.equal(f.calls.length,['during-edit','queued'].includes(phase)?0:1);
  assert.deepEqual([f.events.length,f.confirmed.length],phase==='current'?[1,1]:[0,0]);
  assert.equal(f.repo.cache.ui.backgroundPositionX,phase==='current'?target.x:undefined);
  assert.equal(f.settings.settings.backgroundPositionY,phase==='current'?target.y:undefined);
}
for (const [receipt, conflict] of [
  [{status:'conflict',position:{x:50,y:65}},true],
  [{status:'changed',position:{x:56,y:65}},false],
]) {
  const f=setup();
  f.c.previewPosition(target);
  const save=f.save();
  await flush();
  assert.equal(f.calls.length,1);
  f.response.resolve(receipt);
  await save;
  assert.equal(f.calls.length,1);
  assert.equal(f.confirmed.length,0);
  assert.equal(f.events.length,conflict?1:0);
  assert.equal(f.repo.cache.ui.backgroundPositionX,conflict?50:undefined);
  assert.equal(f.settings.settings.backgroundPositionY,conflict?65:undefined);
  assert.match(f.c.errMsg.value,conflict?/配置已变化/:/回执不一致/);
}
console.log('WALLPAPER_POSITION_POWER_OK cases=7 ports=memory');

const tuningView = source('src/views/SettingsView.vue','function createBackgroundTuning','function applyBackgroundSelection');
const tuningPhases=['draft','queued','late','conflict','current','native-retired'];
for (const {channel, field, baseline, next, conflict, toPreview, readback} of [
  {channel:'opacity',field:'backgroundOpacity',baseline:64,next:72,conflict:67,toPreview:v=>v/100,readback:0.72},
  {channel:'blur',field:'backgroundBlur',baseline:0,next:8,conflict:5,toPreview:v=>v,readback:3},
]) for (const phase of tuningPhases) {
  const f=setup(phase==='queued');
  const reads=[], rendered=[], order=[];
  f.repo.settingsStore.writeWallpaperTuning=(...args)=>{order.push(args);return f.response.promise;};
  f.settings.readSettingsSection=async()=>{reads.push(true);return {backgroundOpacity:0.72,backgroundBlur:3};};
  f.settings.normalize=v=>v;
  class Input { closest(){return {}; } }
  Object.assign(f.c,{HTMLInputElement:Input,window:{dispatchEvent:()=>{}},CustomEvent:class{},
    getBackgroundOpacity:()=>f.settings.settings.backgroundOpacity??0.64,
    getBackgroundBlur:()=>f.settings.settings.backgroundBlur??0,
    previewBackgroundOpacity:v=>{if(channel==='opacity')rendered.push(v);},
    previewBackgroundBlur:v=>{if(channel==='blur')rendered.push(v);},
    saveBackgroundTuning:f.settings.setUiWallpaperTuning,refreshBackgroundTuning:f.settings.refreshUiWallpaperTuning});
  vm.runInNewContext(tuningView+`\nglobalThis.tuning=${channel}Tuning; globalThis.reconcile=reconcileBackgroundTuning;`,f.c);
  f.c.tuning.begin({target:new Input()});f.c.tuning.preview(next);
  if(phase==='draft')f.c.power.publicationRevision++;
  const commit=f.c.tuning.commit(next);
  await flush();
  if(phase==='queued'){f.c.power.scopeReadbackPending=true;f.queue.resolve();}
  if(phase==='late'){f.c.power.admissionRevision++;f.c.power.scopeReadbackPending=true;}
  if(!['draft','queued'].includes(phase)){
    assert.deepEqual(JSON.parse(JSON.stringify(order)),[[channel,baseline,next,{powerScope:[6,2,5],powerPublicationRevision:10}]]);
    f.response.resolve(phase==='conflict'?{status:'conflict',value:conflict}:phase==='native-retired'?{status:'power-superseded'}:{status:'changed',value:next});
  }
  await commit;await flush();
  if(phase==='draft'||phase==='queued')assert.equal(order.length,0);
  if(phase==='native-retired')assert.equal(reads.length,1);
  if(phase==='conflict')assert.match(f.c.errMsg.value,/配置|其他操作/);
  if(phase==='late'){
    assert.equal(f.repo.cache.ui[field],undefined);assert.equal(f.events.length,0);assert.deepEqual(rendered,[toPreview(next),toPreview(baseline)]);
    f.c.power.scopeReadbackPending=false;f.c.reconcile();await flush();
    assert.equal(reads.length,1);assert.equal(f.settings.settings[field],readback);assert.equal(order.length,1);
  }
  if(phase==='current'){
    assert.equal(f.repo.cache.ui[field],toPreview(next));
    assert.equal(f.repo.cache.ui[channel==='opacity'?'backgroundBlur':'backgroundOpacity'],undefined);
  }
}
console.log(`WALLPAPER_TUNING_POWER_OK cases=${2*tuningPhases.length} ports=memory`);
