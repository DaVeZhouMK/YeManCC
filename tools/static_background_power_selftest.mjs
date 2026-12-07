import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
function slice(source,start,end){
  const i=source.indexOf(start),j=source.indexOf(end,i+start.length);
  assert(i>=0&&j>i,start);return source.slice(i,j).replace(/^export /gm,'');
}
const view=read('src/views/SettingsView.vue');
const {code}=transformSync([
  slice(read('src/bridge/powerLifecycleState.ts'),'export interface SharedPowerLifecycleSnapshot','type Listener='),
  slice(read('src/bridge/background.ts'),'export const backgroundReadSelection','export const dynamicBackgroundGet'),
  slice(view,'function capturePositionPower()','let bgPositionPower'),
  slice(view,'async function loadBackgroundState()','const dynamicToggleBusy'),
].join('\n'),{loader:'ts'});
const ready={known:true,phase:'ready',hardwareWritesAllowed:true,generation:4,suspendSerial:2,observedNotificationSequence:8,publicationRevision:12,admissionRevision:1};
const updated={selector:'new',enabled:true,kind:'image',file:'new.png',url:'https://fixture.invalid/new.png'};
const cleared={selector:'cleared',enabled:false,url:''};
const ref=value=>({value});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(power=ready){
  const calls=[],applied=[],events=[];
  let pick;
  const target={isConnected:true,getClientRects:()=>[1]};
  const c={power:{...power},settingsActive:ref(true),settingsSection:ref('appearance'),settingsFeedbackEpoch:1,
    backgroundSelector:'old',backgroundReadRevision:0,backgroundNeedsReconcile:false,bgBusy:ref(false),bgEnabled:ref(true),errMsg:ref(''),cues:0,
    document:{},topGamepadModal:()=>null,isUiVisible:()=>true,getComputedStyle:()=>({visibility:'visible'}),captureKeyFeedbackPopupActivation:()=>({}),
    sendKeyFeedback:()=>++c.cues,applyBackgroundSelection:state=>{applied.push(state);c.backgroundSelector=state.selector;},
    notifyBackgroundChanged:state=>events.push(state),dialog:{openFile:()=>new Promise(resolve=>{pick=resolve;})}};
  c.getSharedPowerLifecycle=()=>c.power;
  c.invoke=(name,args)=>new Promise((resolve,reject)=>calls.push({name,args,resolve,reject}));
  vm.runInNewContext(code,c);
  return {c,calls,applied,events,pick:()=>pick('chosen.png'),change:clear=>c.changeBackground({currentTarget:target},clear)};
}
{
  const f=setup({...ready,known:false});await f.change(true);assert.equal(f.calls.length,0);
}
{
  const f=setup(),p=f.change(false);++f.c.power.publicationRevision;f.pick();await p;
  assert.equal(f.calls.length,0);assert.equal(f.c.bgBusy.value,false);
}
{
  const f=setup(),p=f.change(false);f.pick();await tick();
  assert.equal(f.calls[0].name,'background.install');assert.equal(f.calls[0].args.powerPublicationRevision,12);
  assert.deepEqual(Array.from(f.calls[0].args.powerScope),[4,2,8]);
  ++f.c.power.publicationRevision;f.calls[0].resolve({...updated,selector:'ignored'});await p;
  assert.deepEqual(f.applied,[]);assert.equal(f.c.cues,0);assert.equal(f.calls[1].name,'background.get');
  f.calls[1].resolve(updated);await tick();assert.deepEqual(f.events,[updated]);assert.equal(f.c.cues,0);
}
{
  const f=setup(),p=f.change(true);assert.equal(f.calls[0].name,'background.clear');
  f.calls[0].resolve(cleared);await p;assert.deepEqual(f.applied,[cleared]);assert.deepEqual(f.events,[cleared]);assert.equal(f.c.cues,1);
}
{
  const f=setup(),p=f.change(true);++f.c.power.admissionRevision;f.c.power.scopeReadbackPending=true;
  f.calls[0].reject(Error('BACKGROUND_POWER_SUPERSEDED'));await p;
  assert.equal(f.calls.length,1);assert.equal(f.c.backgroundNeedsReconcile,true);assert.equal(f.c.cues,0);
  f.c.power.scopeReadbackPending=false;
  const read=f.c.loadBackgroundState();assert.equal(f.calls[1].name,'background.get');f.calls[1].resolve(cleared);await read;
  assert.deepEqual(f.events,[cleared]);assert.equal(f.calls.filter(call=>call.name==='background.clear').length,1);
}
console.log('STATIC_BACKGROUND_POWER_OK scenarios=5 ports=memory');
