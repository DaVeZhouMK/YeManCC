import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transform} from 'esbuild';
import {parse} from 'vue/compiler-sfc';
import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
await withMonitorModelOutput(null,'steam-deck-mouse-sleep-readback',async()=>{

// Run the production setup and mouse bridge with simulated Vue and IPC.
const file=new URL('../src/components/SteamDeckMouseSensitivity.vue',import.meta.url);
const {descriptor,errors}=parse(fs.readFileSync(file,'utf8'));
assert.deepEqual(errors,[]);
const body=descriptor.scriptSetup.content+'\nexport {value,loading,commit};';
const {code}=await transform(body,{loader:'ts',format:'cjs'});
const bridgeFile=new URL('../src/bridge/steamDeckMouse.ts',import.meta.url);
const {code:bridgeCode}=await transform(fs.readFileSync(bridgeFile,'utf8'),{loader:'ts',format:'cjs'});
const flush=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
let checks=0;
for(const scenario of ['hint','retired-hint','silent-read','silent-write','unmount-confirmation']){
 let power={known:true,publicationRevision:1,key:'first'},powerEvent,updated,mount,unmount;
 let nativePower = power, pendingConfirmation;
 const requests=[], writes=[];
 const publish = snapshot => { power = snapshot; powerEvent(power); };
 const module={exports:{}}, bridgeModule={exports:{}};
 const imports={
  vue:{ref:value=>({value}),computed:fn=>({get value(){return fn();}}),watch(){},onActivated(){},onMounted:fn=>mount=fn,onBeforeUnmount:fn=>unmount=fn},
  '@/bridge/ipc':{
    isNativeRuntime:true,
    on:(_key,fn)=>{updated=fn;return ()=>{updated=undefined;};},
    invoke(command,payload,options){
      assert.ok(options?.signal instanceof AbortSignal);
      if(command==='steam.settings.get'){
        assert.equal(payload.scope,'mouse');
        return new Promise(resolve=>requests.push({resolve,signal:options.signal,payload}));
      }
      assert.equal(command,'steam.settings.set');
      return new Promise(resolve=>writes.push({resolve,signal:options.signal,percent:payload.mousePercent,payload}));
    },
  },
  '@/bridge/powerLifecycleState':{getSharedPowerLifecycle:()=>power,
    captureSharedPowerPublicationPermit:()=>{
      const original=power;
      const generation=original.key==='first'?7:8;
      return {current:()=>power===original,wire:{powerScope:[generation,2,4],powerPublicationRevision:original.publicationRevision}};
    },
    confirmSharedPowerPublication:async (permit,signal)=>{
      if(scenario==='unmount-confirmation')await new Promise(resolve=>{pendingConfirmation={resolve,signal};});
      if(signal.aborted)return false;
      if(nativePower!==power)publish(nativePower);
      return permit.current();
    },sharedPowerOperationKey:s=>s?.key,onSharedPowerLifecycle:fn=>{powerEvent=fn;return ()=>{powerEvent=undefined;};}},
 };
 vm.runInNewContext(bridgeCode,{module:bridgeModule,require:name=>imports[`@/bridge/${name.slice(2)}`]});
 imports['@/bridge/steamDeckMouse']=bridgeModule.exports;
 vm.runInNewContext(code,{module,AbortController,defineProps:()=>({}),withDefaults:props=>props,require:name=>imports[name]});
 mount();assert.equal(requests.length,1);
 assert.deepEqual(Array.from(requests[0].payload.powerScope),[7,2,4]);
 assert.equal(requests[0].payload.powerPublicationRevision,1,'GET carries the original Ready publication');
 const next=percent=>({ok:true,available:true,percent});
 if (scenario === 'unmount-confirmation') {
  requests[0].resolve(next(299));await flush();
  assert.equal(pendingConfirmation?.signal,requests[0].signal);
  assert.equal(pendingConfirmation.signal.aborted,false);
  unmount();
  assert.equal(pendingConfirmation.signal.aborted,true);
  pendingConfirmation.resolve();await flush();
  assert.equal(module.exports.value.value,100);
  assert.equal(requests.length,1);
  assert.equal(writes.length,0);
  ++checks;continue;
 }
 if (scenario === 'silent-read') {
  nativePower = {...power,publicationRevision:2};
  requests[0].resolve(next(299));await flush();
  assert.equal(module.exports.value.value,100,'unpublished power change retires the old read');
  assert.equal(requests.length,2);
  assert.equal(requests[1].payload.powerPublicationRevision,2,'successor GET carries the new Ready publication');
  requests[1].resolve(next(120));await flush();
  assert.equal(module.exports.value.value,120);
  unmount();++checks;continue;
 }
 if (scenario === 'silent-write') {
  requests[0].resolve(next(120));await flush();
  const first=module.exports.commit(150);
  await module.exports.commit(175);
  assert.equal(writes.length,1);
  assert.equal(writes[0].payload.powerPublicationRevision,1);
  assert.deepEqual(Array.from(writes[0].payload.powerScope),[7,2,4]);
  nativePower = {...power,publicationRevision:2};
  writes[0].resolve(next(150));await first;await flush();
  assert.equal(writes.length,1,'retired write cannot replay a queued slider edit');
  assert.equal(module.exports.value.value,120);
  assert.equal(requests.length,2);
  requests[1].resolve(next(150));await flush();
  assert.equal(module.exports.value.value,150);
  unmount();++checks;continue;
 }
 const retire = scenario === 'retired-hint';
 for(let i=0;i<20;i++)updated(next(299));
 assert.equal(requests.length,1,'hint burst waits behind the active read');
 if(retire){
  nativePower={known:true,publicationRevision:1,key:'second'};publish(nativePower);
  assert.equal(requests[0].signal.aborted,true);
  assert.equal(requests.length,2);
 }
 requests[0].resolve(next(110));await flush();
 assert.equal(requests.length,2,retire?'retired hint cannot start another read':'overtaking hint needs one fresh read after settlement');
 assert.equal(module.exports.loading.value,true);
 requests[1].resolve(next(120));await flush();
 assert.equal(module.exports.value.value,120);
 assert.equal(module.exports.loading.value,false);
 assert.equal(requests.length,2);assert.equal(writes.length,0);unmount();++checks;
}
console.log(JSON.stringify({ok:true,cases:checks,scope:'production SteamDeck sensitivity setup and bridge; simulated IPC and Vue lifecycle'}));
});
