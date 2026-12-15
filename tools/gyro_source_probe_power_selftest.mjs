import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';

const read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
const power=read('src/bridge/powerLifecycleState.ts').split('type Listener=')[0].replace(/^import .*$/gm,'').replace(/^export /gm,'');
const page=read('src/views/GyroMotionView.vue');
const view=page.split('const sourceProbeRunning = ref(false);')[1].split('</script>')[0];
const confirmation=read('src/bridge/powerLifecycleState.ts').split('export async function confirmSharedPowerPublication')[1];
assert(confirmation);
const {code}=transformSync(power+'\nasync function confirmSharedPowerPublication'+confirmation+'\nconst sourceProbeRunning = ref(false);'+view+'\nObject.assign(globalThis,{sourceProbeRunning,sourceProbeMessage,retireSourceProbe});',{loader:'ts'});
const ready={known:true,phase:'ready',hardwareWritesAllowed:true,generation:3,suspendSerial:2,observedNotificationSequence:6,publicationRevision:20,admissionRevision:1};
const ack={ok:true,requestId:7}, receipt={busy:false,lastObservation:{requestId:7},currentPairEvidence:[{parts:[{kind:'gyro',rawSourceCurrent:true}]}]};
function setup(value=ready){
  const ref=value=>({value}),calls=[],timers=[],cleared=[];
  const c={ref,loaded:ref(true),controlsLocked:ref(false),calibrating:ref(false),calibrationStarting:ref(false),isNativeRuntime:true,power:{...value},cues:0,
    AbortController,gyroPageActive:true,
    window:{setTimeout:callback=>{timers.push(callback);return timers.length;},clearTimeout:id=>cleared.push(id)},captureGyroConfirmation:()=>()=>++c.cues};
  c.getSharedPowerLifecycle=()=>c.power;
  let nativePower;
  c.beginSharedPowerLifecycleReadback=()=>()=>{};
  c.invoke=(name,args,{signal}={})=>name==="power.lifecycle" ? Promise.resolve({...nativePower??c.power}) : new Promise((resolve,reject)=>{
    const abort=()=>reject(Error('IPC request retired'));
    signal?.addEventListener('abort',abort,{once:true});
    calls.push({name,args,signal,resolve:value=>{signal?.removeEventListener('abort',abort);resolve(value);}});
  });
  vm.runInNewContext(code,c);
  return {c,calls,timers,cleared,advanceNative:()=>{nativePower={...c.power,publicationRevision:c.power.publicationRevision+1};},publish:patch=>{Object.assign(c.power,patch);c.reconcileSourceProbePower?.();},
    run:()=>c.detectMotionSources({}),tick:()=>new Promise(resolve=>setImmediate(resolve))};
}
{
  const f=setup({...ready,scopeReadbackPending:true});await f.run();assert.equal(f.calls.length,0);
}
{
  const f=setup(),p=f.run();assert.equal(f.calls[0].args.powerPublicationRevision,20);assert.deepEqual(Array.from(f.calls[0].args.powerScope),[3,2,6]);
  ++f.c.power.publicationRevision;f.calls[0].resolve(ack);await p;
  assert.equal(f.c.cues,0);assert.equal(f.calls.length,1);assert.equal(f.c.sourceProbeRunning.value,false);
}
{
  const f=setup(),p=f.run();f.calls[0].resolve(ack);await f.tick();f.timers.shift()();await f.tick();
  assert.equal(f.calls[1].name,'gyro.windowsSourceProbe.get');++f.c.power.admissionRevision;
  f.calls[1].resolve(receipt);await p;assert.doesNotMatch(f.c.sourceProbeMessage.value,/已检测到/);assert.equal(f.c.sourceProbeRunning.value,false);
}
{
  const f=setup(),p=f.run();f.calls[0].resolve(ack);await f.tick();f.timers.shift()();await f.tick();
  f.calls[1].resolve(receipt);await p;assert.equal(f.c.cues,1);assert.match(f.c.sourceProbeMessage.value,/已检测到 1/);
}
{
  const f=setup(),old=f.run();
  f.publish({publicationRevision:21});
  assert.equal(f.c.sourceProbeRunning.value,false,'revocation must release UI while start ACK is missing');
  assert.equal(f.calls[0].signal?.aborted,true);
  const fresh=f.run();assert.equal(f.calls[1].args.powerPublicationRevision,21);
  f.calls[0].resolve(ack);await old;assert.equal(f.c.sourceProbeRunning.value,true);
  f.calls[1].resolve({ok:false,reason:'busy'});await fresh;assert.match(f.c.sourceProbeMessage.value,/已有检测/);
}
{
  const f=setup(),p=f.run();f.calls[0].resolve(ack);await f.tick();const timer=f.timers[0];
  f.publish({notificationPending:true});await f.tick();
  assert.deepEqual(f.cleared,[1]);assert.equal(f.c.sourceProbeRunning.value,false);
  await p;timer();await f.tick();assert.equal(f.calls.length,1);
}
{
  const f=setup(),p=f.run();f.calls[0].resolve(ack);await f.tick();f.timers[0]();await f.tick();
  f.publish({known:false});await p;assert.equal(f.calls[1].signal?.aborted,true);
  assert.equal(f.c.sourceProbeRunning.value,false);assert.match(f.c.sourceProbeMessage.value,/电源状态变化/);
}
{
  const f=setup(),p=f.run();f.calls[0].resolve(ack);await f.tick();
  f.c.gyroPageActive=false;f.c.retireSourceProbe();await p;
  assert.deepEqual(f.cleared,[1]);assert.equal(f.c.sourceProbeRunning.value,false);
  await f.run();assert.equal(f.calls.length,1);
}
{
  const f=setup(),p=f.run();f.publish({publicationRevision:20});
  assert.equal(f.c.sourceProbeRunning.value,true);assert.equal(f.calls[0].signal?.aborted,false);
  f.calls[0].resolve({ok:false,reason:'busy'});await p;
}
{
  const f=setup(),p=f.run();
  f.advanceNative();
  f.calls[0].resolve(ack);
  await f.tick();
  assert.equal(f.c.cues,0,'a retired start ACK must not confirm the probe');
  assert.equal(f.timers.length,0,'a retired start ACK must not start polling');
  await p;
  assert.match(f.c.sourceProbeMessage.value,/电源状态变化/);
}
{
  const f=setup(),p=f.run();
  f.calls[0].resolve(ack);
  await f.tick();
  f.timers[0]();
  await f.tick();
  f.advanceNative();
  f.calls[1].resolve(receipt);
  await p;
  assert.match(f.c.sourceProbeMessage.value,/电源状态变化/,'a retired result must not publish detected sources');
  assert.equal(f.c.sourceProbeRunning.value,false);
}
assert.match(page,/function observeVirtualPower\([^\n]*\{\s*reconcileSourceProbePower\(\);/);
assert.match(page,/onSharedPowerLifecycle\(observeVirtualPower, \{ observeSuspendSerial: true, observeNotificationSequence: true, observePublicationRevision: true \}\)/);
for(const hook of ['onDeactivated','onBeforeUnmount'])
  assert.match(page.split(hook+'(() => {')[1].split('\n});')[0],/retireSourceProbe\(\)/);
console.log('GYRO_SOURCE_PROBE_POWER_OK scenarios=11 ports=memory owner-wiring=verified');
