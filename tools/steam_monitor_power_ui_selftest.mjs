import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/components/SteamMonitorSettings.vue', import.meta.url), 'utf8');
const bridgeSource = fs.readFileSync(new URL('../src/bridge/steamSettings.ts', import.meta.url), 'utf8');
const bridgeBody = bridgeSource.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
const body = source.slice(source.indexOf('const props='), source.indexOf('</script>'));
const script = ts.transpile(body + '\nglobalThis.view={change,values,available,status};');
const flush = () => new Promise(resolve => setImmediate(resolve));
const ready = (generation, publication=generation) => ({generation,publication});
const state = (position) => ({ok:true,available:true,position,detail:1,scale:1,saturation:1,opacity:1});
const calls = [];
let power = ready(1), mount, activate, deactivate, unmount, powerNotice, steamNotice;
let confirmHook;
const request = (op, patch, owner) => new Promise((resolve,reject) => calls.push({op,patch,owner,resolve,reject}));
const context = vm.createContext({ref:value=>({value}),reactive:value=>value,defineProps:()=>({}),withDefaults:value=>value,
  onMounted:fn=>{mount=fn;},onActivated:fn=>{activate=fn;},onDeactivated:fn=>{deactivate=fn;},onUnmounted:fn=>{unmount=fn;},
  AbortController, captureSharedPowerPublicationPermit:()=>{
    const start=power;
    return start?{operationKey:String(start.generation),wire:{powerScope:[start.generation,0,0],powerPublicationRevision:start.publication},current:()=>power===start}:null;
  },
  confirmSharedPowerPublication:async (permit,signal)=>{
    if(confirmHook)return await confirmHook(permit,signal);
    return !signal.aborted&&permit.current();
  },
  onSharedPowerLifecycle:fn=>{powerNotice=fn;return ()=>{powerNotice=undefined;};},
  on:(_name,fn)=>{steamNotice=fn;return ()=>{steamNotice=undefined;};},
  invoke:(command,payload,options)=>{
    if(command==='steam.settings.get'){
      assert.equal(payload.scope,'monitor');
      assert.ok(options?.signal instanceof AbortSignal);
      return request('get',payload,options.signal);
    }
    assert.equal(command,'steam.settings.set');
    return request('set',payload.monitor,payload);
  }});
vm.runInContext(ts.transpile(bridgeBody),context);
vm.runInContext(script,context);
const {change,values,available,status} = context.view;
mount();activate();
assert.deepEqual(calls.map(c=>c.op),['get']);
calls[0].resolve(state(1));await flush();
const oldWrite=change({position:4});
await change({detail:3});
assert.equal(calls[1].owner.powerPublicationRevision,1);
power=null;powerNotice();
assert.equal(available.value,false);
power=ready(2);powerNotice();
assert.deepEqual(calls.map(c=>c.op),['get','set','get'],'successor Ready reads while a retired save is pending');
calls[2].resolve(state(1));await flush();
assert.equal(available.value,true);
const successor=change({position:2});
assert.equal(calls[3].owner.powerPublicationRevision,2);
calls[1].resolve(state(4));await oldWrite;
assert.equal(values.position,2,'late old save cannot overwrite the current edit');
assert.equal(values.detail,1,'retired queue discarded its old edit');
calls[3].resolve(state(2));await successor;
assert.deepEqual(calls.map(c=>c.op),['get','set','get','set','get']);
const oldRead=calls[4];
power=null;powerNotice();
assert.equal(oldRead.owner.aborted,true);
power=ready(3);powerNotice();
oldRead.resolve(state(4));await flush();
assert.equal(available.value,false,'only the current read can reopen the controls');
calls[5].resolve(state(3));await flush();
assert.equal(values.position,3);
const leavingWrite=change({position:2});
await change({detail:4});
deactivate();activate();
assert.equal(calls[7].op,'get');
calls[6].resolve(state(2));await leavingWrite;
assert.equal(values.position,2);
power=ready(3,4);powerNotice();
assert.equal(calls[7].owner.aborted,true,'same-scope Ready retires the original read');
assert.equal(calls.length,9,'same-scope Ready starts a successor before the old receipt');
assert.equal(calls[8].patch.powerPublicationRevision,4);
assert.deepEqual(Array.from(calls[8].patch.powerScope),[3,0,0]);
calls[8].resolve(state(4));await flush();
calls[7].resolve(state(5));await flush();
assert.equal(values.position,4,'retired metadata-only publication cannot overwrite controls');
power=ready(3,5);powerNotice();
assert.equal(calls.length,9,'an idle view does not read on metadata-only publication');
for(const rejectReceipt of [false,true]) {
  steamNotice({monitor:true});
  const old=calls.at(-1);
  assert.equal(old.op,'get');
  let releaseConfirmation;
  const heldConfirmation=new Promise(resolve=>{releaseConfirmation=resolve;});
  confirmHook=(permit,signal)=>{
    assert.equal(signal,old.owner);
    assert.ok(permit.current());
    confirmHook=undefined;
    power=ready(power.generation+1,power.publication+1);
    powerNotice();
    return heldConfirmation;
  };
  if(rejectReceipt)old.reject(Error('retired get'));else old.resolve(state(8));
  await flush();
  assert.equal(old.owner.aborted,true);
  assert.equal(available.value,false);
  assert.equal(values.position,4);
  assert.doesNotMatch(status.value,/retired get/);
  const fresh=calls.at(-1);
  assert.notEqual(old,fresh);
  fresh.resolve(state(4));await flush();
  assert.equal(available.value,true);
  // A successful confirmation reply can already be queued when its signal is aborted.
  releaseConfirmation(true);await flush();
  assert.equal(available.value,true);
  assert.equal(values.position,4,'late confirmation cannot overwrite the successor value');
  assert.doesNotMatch(status.value,/retired get/);
}
steamNotice({monitor:true});
const closingRead=calls.at(-1);
unmount();
assert.equal(closingRead.owner.aborted,true);
closingRead.resolve(state(5));await flush();
assert.equal(available.value,false);assert.equal(powerNotice,undefined);assert.equal(steamNotice,undefined);
console.log('Steam monitor UI power: successor read, late writes and reads, published scope, and view retirement passed');
