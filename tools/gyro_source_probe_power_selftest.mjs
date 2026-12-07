import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';

const read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
const power=read('src/bridge/powerLifecycleState.ts').split('type Listener=')[0].replace(/^import .*$/gm,'').replace(/^export /gm,'');
const view=read('src/views/GyroMotionView.vue').split('const sourceProbeRunning = ref(false);')[1].split('</script>')[0];
const {code}=transformSync(power+'\nconst sourceProbeRunning = ref(false);'+view+'\nObject.assign(globalThis,{sourceProbeRunning,sourceProbeMessage});',{loader:'ts'});
const ready={known:true,phase:'ready',hardwareWritesAllowed:true,generation:3,suspendSerial:2,observedNotificationSequence:6,publicationRevision:20,admissionRevision:1};
const ack={ok:true,requestId:7}, receipt={busy:false,lastObservation:{requestId:7},currentPairEvidence:[{parts:[{kind:'gyro',rawSourceCurrent:true}]}]};
function setup(value=ready){
  const ref=value=>({value}),calls=[],timers=[];
  const c={ref,loaded:ref(true),controlsLocked:ref(false),calibrating:ref(false),calibrationStarting:ref(false),isNativeRuntime:true,power:{...value},cues:0,
    window:{setTimeout:callback=>timers.push(callback)},captureGyroConfirmation:()=>()=>++c.cues};
  c.getSharedPowerLifecycle=()=>c.power;
  c.invoke=(name,args)=>new Promise(resolve=>calls.push({name,args,resolve}));
  vm.runInNewContext(code,c);
  return {c,calls,timers,run:()=>c.detectMotionSources({}),tick:()=>new Promise(resolve=>setImmediate(resolve))};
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
console.log('GYRO_SOURCE_PROBE_POWER_OK scenarios=4 ports=memory');
