import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { transform } from 'esbuild';
import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
await withMonitorModelOutput(null,'gamepad-manual-vibration-power',async()=>{

const card = fs.readFileSync(new URL('../src/components/ControllerFeedbackCapabilitiesCard.vue', import.meta.url), 'utf8');
const api = fs.readFileSync(new URL('../src/bridge/api.ts', import.meta.url), 'utf8');
const trigger = card.slice(card.indexOf('async function triggerVibration('), card.indexOf('// 能力探测进行中'));
const vibrate = api.match(/^  vibrate: [\s\S]*?\n\};/m)?.[0].slice(0, -3);
assert(trigger.includes('async function triggerVibration(') && vibrate);
const ready = {known:true, phase:'ready', generation:3, suspendSerial:2, observedNotificationSequence:10, publicationRevision:7};
const compiled0 = (await transform(`const gamepadFeedback = {${vibrate}}; ${trigger}`, {loader:'ts'})).code;
const initial = () => {
  const calls = [], timers = new Set(), ref = value => ({value});
  let confirmed = 0;
  const context = {
    power:{...ready}, feedbackActive:true, vibrationAvailable:ref(true), vibrationTestBusy:ref(false),
    vibrationTestFailed:ref(false), vibrationTestMessage:ref(''), feedbackEpoch:1, retireVibrationTest:undefined,
    settings:ref({vibrationStrength:36}), AbortController,
    sharedPowerWriteScope:p => p?.phase === 'ready' ? [p.generation,p.suspendSerial,p.observedNotificationSequence] : null,
    sharedPowerOperationKey:p => p?.phase === 'ready' ? [p.generation,p.suspendSerial,p.observedNotificationSequence].join(':') : undefined,
    currentFeedbackSession:epoch => epoch === 1, vibrationFailure:reason => reason,
    captureKeyFeedbackAction:() => () => { confirmed++; }, onSharedPowerLifecycle:() => () => {},
    invoke:(cmd,args) => new Promise(resolve => calls.push({cmd,args,resolve})),
    window:{setTimeout:fn => (timers.add(fn),fn),clearTimeout:fn => timers.delete(fn)},
  };
  context.getSharedPowerLifecycle = () => context.power;
  context.captureSharedPowerPublicationPermit = () => {
    const p=context.power;
    const wire={powerScope:context.sharedPowerWriteScope(p),powerPublicationRevision:p.publicationRevision};
    return {wire,current:()=>context.sharedPowerOperationKey(context.power)===wire.powerScope.join(':') &&
      context.power.publicationRevision===wire.powerPublicationRevision};
  };
  context.confirmSharedPowerPublication=async permit=>permit.current();
  vm.createContext(context);
  vm.runInContext(compiled0,context);
  return {context,calls,timers,confirmed:() => confirmed};
};
const flush = async () => { for(let i=0;i<10;i++) await Promise.resolve(); };
const payload = call => JSON.parse(JSON.stringify(call.args));
const expected = {strength:36,feedbackSource:'manual-test',powerScope:[3,2,10],powerPublicationRevision:7};
{
  const {context,calls,confirmed} = initial();
  const run=context.triggerVibration({});
  context.power.publicationRevision++;
  calls[0].resolve({ok:true}); await run;
  assert.equal(calls.length,1);
  assert.equal(confirmed(),0);
  assert.equal(context.vibrationTestMessage.value,'power-transition');
}
{
  const {context,calls,timers,confirmed} = initial();
  const run=context.triggerVibration({});
  assert.deepEqual(payload(calls[0]),expected);
  calls[0].resolve({ok:true}); await flush();
  assert.equal(timers.size,1); [...timers][0](); await flush();
  assert.deepEqual(payload(calls[1]),expected);
  calls[1].resolve({ok:true}); await run;
  assert.equal(confirmed(),1);
}
{
  const {context,calls,timers} = initial();
  const run=context.triggerVibration({}); calls[0].resolve({ok:true}); await flush();
  context.power.publicationRevision++;
  [...timers][0](); await run;
  assert.equal(calls.length,1);
}
console.log('MANUAL_VIBRATION_POWER_OK cases=3 ports=memory');
});
