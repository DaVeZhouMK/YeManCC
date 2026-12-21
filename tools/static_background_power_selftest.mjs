import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
function slice(source,start,end){
  const i=source.indexOf(start),j=source.indexOf(end,i+start.length);
  assert(i>=0&&j>i,start);return source.slice(i,j).replace(/^export /gm,'');
}
const view=process.env.YMCC_BACKGROUND_READ_BEFORE_VIEW?fs.readFileSync(process.env.YMCC_BACKGROUND_READ_BEFORE_VIEW,'utf8'):read('src/views/SettingsView.vue');
const bridge=process.env.YMCC_BACKGROUND_READ_BEFORE_BRIDGE?fs.readFileSync(process.env.YMCC_BACKGROUND_READ_BEFORE_BRIDGE,'utf8'):read('src/bridge/background.ts');
const {code}=transformSync([
  slice(read('src/bridge/powerLifecycleState.ts'),'export interface SharedPowerLifecycleSnapshot','type Listener='),
  slice(bridge,'export const backgroundReadSelection','export const dynamicBackgroundGet'),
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
  const c={power:{...power},settingsActive:ref(true),settingsSection:ref('wallpaper'),wallMode:ref('image'),customMedia:ref(updated),settingsFeedbackEpoch:1,
    backgroundSelector:'old',backgroundReadRevision:0,backgroundSelectionReadPending:false,backgroundNeedsReconcile:false,bgBusy:ref(false),bgEnabled:ref(true),errMsg:ref(''),cues:0,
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
{
  const f=setup({...ready,scopeReadbackPending:true});
  const blocked=f.c.loadBackgroundState();assert.equal(f.calls.length,0);await blocked;assert.equal(f.c.backgroundSelectionReadPending,true);
  assert.equal(f.c.backgroundSelector,'old');
  f.c.power.scopeReadbackPending=false;
  const p=f.c.loadBackgroundState();assert.deepEqual(Array.from(f.calls[0].args.powerScope),[4,2,8]);
  assert.equal(f.calls[0].args.powerPublicationRevision,12);
  f.calls[0].resolve(updated);await p;
  assert.deepEqual(f.applied,[updated]);assert.deepEqual(f.events,[]);
}
{
  const f=setup(),p=f.c.loadBackgroundState();
  ++f.c.power.publicationRevision;
  f.calls[0].resolve({...updated,selector:'retired'});await p;
  assert.deepEqual(f.applied,[]);assert.equal(f.c.backgroundSelector,'old');assert.equal(f.calls[1].args.powerPublicationRevision,13);
  f.calls[1].resolve(updated);await tick();assert.deepEqual(f.applied,[updated]);
}
{
  const f=setup(),p=f.c.loadBackgroundState();
  // Inject a Native denial before the Renderer receives new power state.
  f.calls[0].reject(vm.runInNewContext('Error("BACKGROUND_POWER_SUPERSEDED")',f.c));await p;
  assert.equal(f.calls.length,1);assert.equal(f.c.backgroundSelectionReadPending,true);assert.equal(f.c.backgroundSelector,'old');
}
{
  const f=setup(),p=f.c.loadBackgroundState();f.c.settingsActive.value=false;
  f.calls[0].resolve(updated);await p;
  assert.deepEqual(f.applied,[]);assert.deepEqual(f.events,[]);
}
console.log('STATIC_BACKGROUND_POWER_OK scenarios=9 ports=memory');
