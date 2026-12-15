import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const text=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
const strip=source=>transformSync(source.replace(/^import .*$/gm,'').replace(/^export /gm,''),{loader:'ts'}).code;
const lifecycle=text('src/bridge/powerLifecycleState.ts');
const source=strip(lifecycle.slice(lifecycle.indexOf('export interface SharedPowerLifecycleSnapshot'),lifecycle.indexOf('type Listener=')))+
  strip(text('src/bridge/customTouch.ts'))+
  strip(text('src/components/CustomTouchSettings.vue').split('<script setup lang="ts">')[1].split('</script>')[0]);
const ready={known:true,phase:'ready',hardwareWritesAllowed:true,generation:6,suspendSerial:2,observedNotificationSequence:5,admissionRevision:1,publicationRevision:10};
const ref=value=>({value});
class Element{isConnected=true;contains(){return true;}}
class Input extends Element{}
function setup(){
  const calls=[],cues=[],events=new Map(),powerListeners=new Set();let mount,unmount,resolveWrite,persisted;
  const input=new Input(),panel=new Element(),target=new Element();
  const c={power:{...ready},isNativeRuntime:true,structuredClone,TextEncoder,ref,shallowRef:ref,queueMicrotask,
    computed:fn=>({get value(){return fn();}}),watch:()=>{},nextTick:async()=>{},HTMLElement:Element,HTMLInputElement:Input,
    window:{dispatchEvent(){}},CustomEvent:class{},document:{},onMounted:fn=>mount=fn,onBeforeUnmount:fn=>unmount=fn,onDeactivated:()=>{},
    onSharedPowerLifecycle:fn=>{powerListeners.add(fn);return()=>powerListeners.delete(fn);},onUiVisibilityChange:()=>()=>{},isUiVisible:()=>true,isControlAvailable:()=>true,topGamepadModal:()=>null,
    captureKeyFeedbackPopupActivation:()=>({}),captureKeyFeedbackActivationPower:()=>({}),sendKeyFeedback:(...args)=>cues.push(args),
    keyFeedbackNativeActivation:()=>null,keyboardOutputKeyLabel:key=>key.code,
    CONTROLLER_SHORTCUT_ACTIONS:[{id:'keyboard.rightFunction',parameters:[{id:'key',options:[{value:'Insert'},{value:'Delete'}]}]}],
    on:(name,fn)=>{events.set(name,fn);return()=>events.delete(name);}};
  c.getSharedPowerLifecycle=()=>c.power;
  let nativePower, confirmation;
  const publishPower = power => {c.power=power;for(const notify of [...powerListeners])if(powerListeners.has(notify))notify(power);};
  c.confirmSharedPowerPublication=async permit=>{
    await confirmation?.();
    if(nativePower){const next=nativePower;nativePower=undefined;publishPower(next);}
    return permit.current();
  };
  const state=(config=c.defaults)=>({ok:true,scope:'global',config,editing:false,settingsSaved:false});
  c.invoke=(name,args)=>{
    calls.push({name,args});
    if(name==='customTouch.set')return new Promise(resolve=>{resolveWrite=resolve;});
    if(name==='customTouch.edit'&&args.action==='begin')return Promise.resolve({...state(),editing:true,editorTicket:23});
    return Promise.resolve(state(persisted));
  };
  vm.createContext(c);
  vm.runInContext(source+'\nObject.assign(globalThis,{defaults:customTouchDefaults(),root,stored,scaleDraft,picker,editing});',c);
  c.root.value=new Element();mount();
  return {c,calls,cues,input,panel,target,events,unmount,ready:()=>new Promise(resolve=>setImmediate(resolve)),
    publishPower,advanceNative(power){nativePower=power;},setConfirmation(fn){confirmation=fn;},
    reply(config){resolveWrite({...state(config),settingsSaved:true});},persist(config){persisted=config;}};
}

{
  const f=setup();await f.ready();
  f.c.beginScale('buttonScale',{target:f.input,currentTarget:f.panel});
  assert(f.c.scaleDraft.value);f.c.previewScale('buttonScale',110);
  ++f.c.power.publicationRevision;f.c.commitScale('buttonScale',110);
  assert.equal(f.c.scaleDraft.value,undefined);
  assert.equal(f.calls.filter(x=>x.name==='customTouch.set').length,0);
}
{
  const f=setup();await f.ready();
  f.c.edit(f.c.defaults.keys[0],{currentTarget:f.target});assert(f.c.picker.value);
  ++f.c.power.publicationRevision;
  await f.c.chooseKeys([{actionId:'keyboard.rightFunction',code:'Delete'}],{});
  assert.equal(f.calls.filter(x=>x.name==='customTouch.set').length,0);
  assert.equal(f.cues.length,0);
}
{
  const f=setup();await f.ready();
  const old=f.c.commitTemplate('ps5',{currentTarget:f.target});
  const request=f.calls.at(-1);assert.equal(request.name,'customTouch.set');assert.equal(request.args.powerPublicationRevision,10);
  ++f.c.power.publicationRevision;
  f.events.get('customTouch.updated')({ok:true,scope:'global',config:request.args.config,powerScope:[6,2,5],powerPublicationRevision:10});
  assert.equal(f.c.stored.value.template,'steamdeck');
  f.reply(request.args.config);await old;await f.ready();
  assert.equal(f.calls.at(-1).name,'customTouch.get');assert.equal(f.calls.at(-1).args.powerPublicationRevision,11);
  assert.equal(f.c.stored.value.template,'steamdeck');assert.equal(f.cues.length,0);
  const fresh=f.c.commitTemplate('xbox',{currentTarget:f.target});
  assert.equal(f.calls.at(-1).args.powerPublicationRevision,11);
  f.reply(f.calls.at(-1).args.config);await fresh;
  assert.equal(f.c.stored.value.template,'xbox');assert.equal(f.cues.length,1);
}
{
  const f=setup();await f.ready();
  await f.c.adjust({currentTarget:f.target});assert(f.c.editing.value);
  ++f.c.power.publicationRevision;f.unmount();
  assert.equal(f.calls.at(-1).name,'customTouch.edit');
  assert.deepEqual({...f.calls.at(-1).args},{action:'cancel',editorTicket:23});
}
{
  const f=setup();await f.ready();
  const event={currentTarget:f.target};
  const pending=f.c.commitTemplate('ps5',event);
  const old=f.calls.at(-1);
  assert.equal(old.name,'customTouch.set');
  const retired={...ready,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:3,observedNotificationSequence:6,publicationRevision:11};
  f.publishPower(retired);
  const suspendedCalls=f.calls.length;
  await f.c.commitTemplate('xbox',event);
  assert.equal(f.calls.length,suspendedCalls);
  f.publishPower({...retired,phase:'ready',hardwareWritesAllowed:true,generation:7,publicationRevision:12});
  await f.ready();
  assert.equal(f.calls.length,suspendedCalls+1);
  assert.equal(f.calls.at(-1).name,'customTouch.get');
  assert.equal(f.calls.at(-1).args.powerPublicationRevision,12);
  f.reply(old.args.config);await pending;await f.ready();
  assert.equal(f.calls.length,suspendedCalls+1);
  assert.equal(f.c.stored.value.template,'steamdeck');
  assert.equal(f.cues.length,0);
  const fresh=f.c.commitTemplate('xbox',event);
  assert.equal(f.calls.at(-1).name,'customTouch.set');
  assert.equal(f.calls.at(-1).args.powerPublicationRevision,12);
  f.reply(f.calls.at(-1).args.config);await fresh;
  assert.equal(f.calls.filter(x=>x.name==='customTouch.set').length,2);
  assert.equal(f.c.stored.value.template,'xbox');
  assert.equal(f.cues.length,1);
}
{
  const f=setup();await f.ready();
  const before=f.calls.length;
  f.publishPower({...ready,hardwareWritesAllowed:false,admissionRevision:2});
  f.publishPower({...ready,admissionRevision:2,publicationAdmissionReused:true});
  const receive=f.events.get('customTouch.updated');
  const old={ok:true,scope:'global',config:{...f.c.defaults,template:'ps5'},editing:true,editorTicket:20,
    powerScope:[6,2,5],powerPublicationRevision:10};
  receive(old);receive(old);
  assert.equal(f.c.stored.value.template,'steamdeck','queued event cannot install an old template after readmission');
  assert.equal(f.c.editing.value,false,'queued event cannot restore the old editor ticket');
  await f.ready();
  assert.equal(f.calls.length,before+2,'initial read and one coalesced current read serve the renewed scope');
  assert(f.calls.slice(before).every(call=>call.name==='customTouch.get'));
  assert.equal(f.c.stored.value.template,'steamdeck');
  const fresh=f.c.commitTemplate('xbox',{currentTarget:f.target});
  const write=f.calls.at(-1);
  assert.equal(write.name,'customTouch.set');
  const newer={...old,config:write.args.config,editing:false};
  receive(newer);
  assert.equal(f.calls.at(-1),write,'a hint during mutation waits for its receipt');
  f.persist(write.args.config);
  f.reply(write.args.config);
  await fresh;
  assert.equal(f.c.stored.value.template,'xbox');
  assert.equal(f.cues.length,1,'fresh scoped save still confirms normally');
  assert.equal(f.calls.at(-1).name,'customTouch.get');
  await f.ready();
  f.publishPower({...ready,admissionRevision:2,publicationRevision:11});
  f.persist(old.config);
  receive({...old,editing:false,powerPublicationRevision:11});
  await f.ready();
  assert.equal(f.c.stored.value.template,'ps5','a new Native broadcast refreshes the persisted state');
  f.unmount();
}
{
  const f=setup();await f.ready();
  const pending=f.c.commitTemplate('ps5',{currentTarget:f.target});
  const write=f.calls.at(-1);
  f.advanceNative({...ready,publicationRevision:11});
  f.reply(write.args.config);await pending;await f.ready();
  assert.equal(f.c.stored.value.template,'steamdeck','write receipt preceded a delayed power notice');
  assert.equal(f.cues.length,0);
  assert.equal(f.calls.at(-1).args.powerPublicationRevision,11);
  f.unmount();
}
{
  const f=setup();await f.ready();
  const editing=f.c.adjust({currentTarget:f.target});
  f.advanceNative({...ready,publicationRevision:11});
  await editing;await f.ready();
  assert.equal(f.c.editing.value,false);
  assert.equal(f.calls.filter(call=>call.name==='customTouch.edit'&&call.args.action==='cancel').length,1);
  const cancel=f.calls.findLast(call=>call.name==='customTouch.edit');
  assert.equal(cancel.args.editorTicket,23);
  f.unmount();
}
{
  const f = setup();
  await f.ready();
  const confirmation = Promise.withResolvers();
  let confirming = false;
  f.setConfirmation(() => {
    confirming = true;
    return confirmation.promise;
  });
  const pending = f.c.commitTemplate('ps5', {currentTarget:f.target});
  const write = f.calls.at(-1);
  assert.equal(write.name, 'customTouch.set');
  f.reply(write.args.config);
  await f.ready();
  assert.equal(confirming, true);
  const callCount = f.calls.length;
  f.unmount();
  confirmation.resolve();
  await pending;
  assert.equal(f.c.stored.value.template, 'steamdeck');
  assert.equal(f.cues.length, 0);
  assert.equal(f.calls.length, callCount);
}
console.log('CUSTOM_TOUCH_POWER_OK scenarios=9 ports=memory');
