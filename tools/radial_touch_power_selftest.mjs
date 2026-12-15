import assert from 'node:assert/strict';
import { build } from 'esbuild';
const {outputFiles}=await build({stdin:{contents:`export {createRadialTouchDemand} from './src/radial/touchDemand'; export {IpcPostError} from './src/bridge/ipc'; export {createSharedPowerLifecycleSource} from './src/bridge/powerLifecycleState'`,resolveDir:process.cwd(),loader:'ts'},
  bundle:true,write:false,format:'esm',platform:'node',alias:{'@':'./src'}});
const {createRadialTouchDemand,IpcPostError,createSharedPowerLifecycleSource}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].text).toString('base64'));
const cases=[],test=(label,fn)=>{fn();cases.push(label);};
const ready=(generation,publicationRevision)=>({known:true,phase:'ready',generation,suspendSerial:generation,observedNotificationSequence:generation,hardwareWritesAllowed:true,publicationRevision});
const flush=async()=>{for(let i=0;i<12;++i)await Promise.resolve();};
let live=null,enabled=true,delayed=false,lateEnable,lateRead; const sent=[];
const prefs=()=>({enabled,monitorHold:true,holdMs:700,fullScreenHold:true});
const owner=createRadialTouchDemand({current:()=>live,load:async()=>delayed?new Promise(resolve=>{lateRead=resolve;}):prefs(),
  send:async a=>{sent.push(a);if(a.enabled&&sent.length===1)return new Promise(resolve=>{lateEnable=resolve;});return {ok:true};},reconcilePower:()=>{},fault:e=>{throw e;}});
await owner.refresh();test('unknown power does not install',()=>assert.equal(sent.length,0));
live={...ready(1,2),scopeReadbackPending:true};owner.reconcile();test('a scope hint without readback does not install',()=>assert.equal(sent.length,0));
live=ready(1,3);owner.reconcile();test('first Ready installs with exact original publication',()=>{assert.deepEqual(sent[0].powerScope,[1,1,1]);assert.equal(sent[0].powerPublicationRevision,3);});
live=ready(1,4);owner.reconcile();test('metadata-only Ready does not churn a live observer',()=>assert.equal(sent.length,1));
live=null;owner.reconcile();lateEnable({ok:true});await flush();test('late ACK in hold does not reopen',()=>assert.equal(sent.length,1));
live=ready(2,5);owner.reconcile();await flush();test('wake reissues only current durable demand',()=>{assert.deepEqual(sent.at(-1).powerScope,[2,2,2]);assert.equal(sent.at(-1).powerPublicationRevision,5);});
delayed=true;const oldLoad=owner.refresh();live=null;owner.reconcile();live=ready(3,6);owner.reconcile();
test('a newer pending settings read prevents wake from replaying the old preference',()=>assert.equal(sent.length,2));
delayed=false;enabled=false;live=null;await owner.refresh();await flush();test('new OFF does not require power scope',()=>{assert.equal(sent.at(-1).enabled,false);assert(!('powerScope' in sent.at(-1)));});
lateRead({...prefs(),enabled:true});await oldLoad;live=ready(4,7);owner.reconcile();test('late older config result cannot re-enable',()=>assert.equal(sent.length,3));
enabled=true;await owner.refresh();await flush();live=null;owner.reconcile();owner.stop();owner.reconcile();
test('teardown can turn off an owned observer while held; stop is final',()=>{assert.equal(sent.length,5);assert.equal(sent.at(-1).enabled,false);});
const raced=[];
let racePower=ready(5,8);
const racing=createRadialTouchDemand({current:()=>racePower,load:async()=>prefs(),
  send:args=>new Promise(resolve=>raced.push({args,resolve})),reconcilePower:()=>{},fault:e=>{throw e;}});
await racing.refresh();
racePower=ready(5,9);racing.reconcile();
test('new publication alone does not duplicate a pending installation',()=>assert.equal(raced.length,1));
raced[0].resolve({ok:false,reason:'radial-power-transition'});await flush();
test('late native transition refusal catches up to the current publication',()=>{
  assert.equal(raced.length,2);assert.equal(raced[1].args.powerPublicationRevision,9);
});
raced[1].resolve({ok:false,reason:'radial-power-transition'});await flush();
test('a refusal on the current publication does not loop',()=>assert.equal(raced.length,2));
racePower=ready(5,10);racing.reconcile();
test('a publication arriving after the refusal can recover',()=>assert.equal(raced[2].args.powerPublicationRevision,10));
racePower=null;racing.reconcile();
raced[2].resolve({ok:false,reason:'radial-power-transition'});await flush();
test('a refusal that settles during hold does not reopen observers',()=>assert.equal(raced.length,3));
racePower=ready(6,11);racing.reconcile();
racePower=ready(6,12);
enabled=false;await racing.refresh();
raced[3].resolve({ok:false,reason:'radial-power-transition'});await flush();
test('an older refusal cannot supersede a newer OFF preference',()=>{
  assert.equal(raced.length,5);assert.equal(raced[4].args.enabled,false);
});
const uncertain=[];
let faults=0;
enabled=true;
const transport=createRadialTouchDemand({current:()=>racePower,load:async()=>prefs(),
  send:args=>new Promise((resolve,reject)=>uncertain.push({args,resolve,reject})),reconcilePower:()=>{},fault:()=>{++faults;}});
await transport.refresh();racePower=ready(6,13);transport.reconcile();
uncertain[0].reject(new Error('timeout'));await flush();
test('uncertain transport failure does not take the explicit-refusal retry path',()=>{
  assert.equal(uncertain.length,1);assert.equal(faults,1);
});
racePower=ready(6,14);transport.reconcile();
test('later metadata publication does not replay a request with unknown outcome',()=>assert.equal(uncertain.length,1));
racePower={...ready(6,15),admissionRevision:1};transport.reconcile();
test('a new admission can install the retained preference despite the old timeout',()=>{
  assert.equal(uncertain.length,2);assert.equal(uncertain[1].args.powerPublicationRevision,15);
});
uncertain[1].resolve({ok:false,reason:'radial-power-transition'});await flush();
transport.reconcile();
test('repeated observation of an explicitly refused publication does not resend',()=>assert.equal(uncertain.length,2));
racePower=ready(7,16);transport.reconcile();
uncertain[2].resolve({ok:false});await flush();
racePower=ready(7,17);transport.reconcile();
test('a non-power configuration failure does not retry on metadata publications',()=>assert.equal(uncertain.length,3));
const unsent=[];
let confirmed=ready(8,18);
delete confirmed.known;
const authority=createRadialTouchDemand({current:()=>confirmed,load:async()=>prefs(),
  send:args=>new Promise((resolve,reject)=>unsent.push({args,resolve,reject})),reconcilePower:()=>{},fault:()=>{}});
await authority.refresh();
test('legacy Ready without explicit authority cannot install',()=>assert.equal(unsent.length,0));
confirmed=ready(8,19);authority.reconcile();
confirmed=ready(8,20);authority.reconcile();
unsent[0].reject(new IpcPostError('postMessage failed'));await flush();
test('an unsent request catches up to the newer authorized publication',()=>{
  assert.equal(unsent.length,2);assert.equal(unsent[1].args.powerPublicationRevision,20);
});
unsent[1].reject(new IpcPostError('postMessage failed'));await flush();authority.reconcile();
test('failed post never retries on the same publication',()=>assert.equal(unsent.length,2));
confirmed=ready(8,21);authority.reconcile();
test('later Ready can repair an unsent request under the new publication',()=>{
  assert.equal(unsent.length,3);assert.equal(unsent[2].args.powerPublicationRevision,21);
});
let nativeFact=ready(9,22), powerReads=0;
const recovered=[];
const source=createSharedPowerLifecycleSource({
  read:async()=>{++powerReads;return nativeFact;},
  listen:()=>()=>{},
});
const missed=createRadialTouchDemand({
  current:source.getSharedPowerLifecycle,
  load:async()=>prefs(),
  send:args=>new Promise(resolve=>recovered.push({args,resolve})),
  reconcilePower:()=>source.requestSharedPowerLifecycleReconcile('radial-touch-configure-refused'),
  fault:error=>{throw error;},
});
const stopPower=source.onSharedPowerLifecycle(missed.reconcile,{observePublicationRevision:true});
try {
  await flush();
  await missed.refresh();
  assert.equal(recovered.length,1);
  nativeFact=ready(10,23);
  recovered[0].resolve({ok:false,reason:'radial-power-transition'});
  await flush();
  test('Native refusal recovers even when the Ready notification was lost',()=>{
    assert.equal(powerReads,2);
    assert.deepEqual(recovered[1]?.args.powerScope,[10,10,10]);
    assert.equal(recovered[1]?.args.powerPublicationRevision,23);
  });
  recovered[1].resolve({ok:false,reason:'radial-power-transition'});
  await flush();
  test('a matching Ready readback does not replay a refused publication',()=>{
    assert.equal(powerReads,3);
    assert.equal(recovered.length,2);
  });
} finally {
  missed.stop();
  stopPower();
}
for (const action of ['OFF', 'stop']) {
  let enabled = true;
  let finishReadback;
  const requests = [];
  const power = createSharedPowerLifecycleSource({
    read: () => requests.length === 0
      ? Promise.resolve(ready(11, 24))
      : new Promise(resolve => { finishReadback = resolve; }),
    listen: () => () => {},
  });
  const demand = createRadialTouchDemand({
    current: power.getSharedPowerLifecycle,
    load: async () => ({...prefs(), enabled}),
    send: args => new Promise(resolve => requests.push({args, resolve})),
    reconcilePower: () => power.requestSharedPowerLifecycleReconcile('radial-touch-configure-refused'),
    fault: error => { throw error; },
  });
  const unsubscribe = power.onSharedPowerLifecycle(demand.reconcile, {observePublicationRevision: true});
  try {
    await flush();
    await demand.refresh();
    assert.equal(requests[0].args.powerPublicationRevision, 24);
    requests[0].resolve({ok:false, reason:'radial-power-transition'});
    await flush();
    assert.equal(typeof finishReadback, 'function');
    if (action === 'stop') demand.stop();
    else {
      enabled = false;
      await demand.refresh();
    }
    assert.deepEqual(requests.map(({args}) => args.enabled), [true, false]);
    assert(!('powerScope' in requests[1].args));
    requests[1].resolve({ok:true});
    finishReadback(ready(12, 25));
    await flush();
    test(`${action} with a power readback in flight cannot reinstall touch observers`, () => {
      assert.equal(power.getSharedPowerLifecycle()?.publicationRevision, 25);
      assert.equal(requests.length, 2);
    });
  } finally {
    demand.stop();
    unsubscribe();
  }
}
console.log(JSON.stringify({allPassed:true,checks:cases.length,cases}));
