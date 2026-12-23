import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transform} from 'esbuild';
import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
await withMonitorModelOutput(null,'gamepad-host-blur-power',async()=>{
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const engine=read('src/gamepad/engine.ts');
function part(from,to){const a=engine.indexOf(from),b=engine.indexOf(to,a+1);assert(a>=0&&b>a);return engine.slice(a,b);}
const power=read('src/bridge/powerLifecycleState.ts').split('type Listener=')[0].replace(/^import .*$/gm,'').replace(/^export /gm,'');
const latch=part('let inputHostTargetActive','const inputOwnerRuntime');
const receipt=part("  const observeHostFrame =",'  onUiVisibilityChange(');
const blur=part("  window.addEventListener('ipc:window.blur'",'  // WM_SETFOCUS');
const code=(await transform(power+'\n'+latch+'\n'+receipt+blur,{loader:'ts'})).code;
const ready={phase:'ready',known:true,hardwareWritesAllowed:true,generation:4,suspendSerial:2,observedNotificationSequence:8,admissionRevision:1,publicationRevision:30};
function harness(native=true){
 const handlers=new Map(),stops=[];
 const c={isNativeRuntime:native,power:{...ready},overlayPresentationActive:false,summonActive:true,document:{visibilityState:'visible'},
  window:{addEventListener:(name,fn)=>handlers.set(name,fn)},clearSummonState:reason=>stops.push(reason)};
 c.getSharedPowerLifecycle=()=>c.power;
 vm.runInNewContext(code,c);
 assert.equal(typeof handlers.get('input:motion-telemetry'),'function');
 assert.equal(handlers.get('ipc:input.hostFrameState'),handlers.get('input:motion-telemetry'));
 const telemetry=(scope,active=true)=>handlers.get('input:motion-telemetry')({detail:{inputReceiptPowerScope:scope,hostFrame:{hostActive:active,firstFrame:active}}});
 const compact=(scope,firstFrame)=>handlers.get('ipc:input.hostFrameState')({detail:{inputReceiptPowerScope:scope,hostFrame:{hostActive:true,firstFrame}}});
 return {c,stops,telemetry,compact,blur:()=>handlers.get('ipc:window.blur')()};
}
{
 const f=harness();f.telemetry([4,2,8]);f.c.power.observedNotificationSequence++;f.blur();
 assert.deepEqual(f.stops,[],'old input-host status must not force strict blur after a change of power scope');
 f.telemetry([4,2,8]);f.blur();assert.deepEqual(f.stops,[],'late old-scope telemetry must not renew strict blur');
 f.telemetry([4,2,9]);f.blur();assert.deepEqual(f.stops,['blur']);
 f.telemetry([4,2,8],false);f.blur();assert.deepEqual(f.stops,['blur','blur'],'stale neutral cannot erase current target evidence');
 f.telemetry([4,2,9],false);f.blur();assert.equal(f.stops.length,2);
}
{
 const f=harness();
 f.compact([4,2,8],false);f.blur();assert.deepEqual(f.stops,[]);
 f.compact([4,2,8],true);f.blur();assert.deepEqual(f.stops,['blur']);
 f.telemetry([4,2,8],false);f.blur();assert.equal(f.stops.length,1);
 f.compact([4,2,7],true);f.blur();assert.equal(f.stops.length,1);
}
for(const change of [{notificationPending:true},{scopeReadbackPending:true},{known:false},{admissionRevision:2},{generation:5},{suspendSerial:3}]){
 const f=harness();f.telemetry([4,2,8]);Object.assign(f.c.power,change);f.blur();assert.deepEqual(f.stops,[],JSON.stringify(change));
}
{
 const f=harness();f.telemetry([4,2,8]);f.c.power.publicationRevision++;f.blur();assert.deepEqual(f.stops,['blur']);
 f.c.overlayPresentationActive=true;f.blur();assert.equal(f.stops.length,1);
 f.c.overlayPresentationActive=false;f.c.power.observedNotificationSequence++;f.c.document.visibilityState='hidden';f.blur();assert.equal(f.stops.length,2);
}
{
 const f=harness(false);f.telemetry(undefined);f.blur();assert.deepEqual(f.stops,['blur'],'browser fallback unchanged');
}
const suppressionCode = (await transform(power + '\n' + part('let mouseModeSuppress', 'let startUsedAsModifier').replace(/^export /gm, '') +
 '\nconst observeMouseMode = ' + part('  mouseModeCleanup = watchMouseModeState(', '  // 仅检测到手柄')
   .trim().replace(/^mouseModeCleanup = watchMouseModeState\(/, '').replace(/\);$/, '') +
 '\nglobalThis.mouseTest = { observeMouseMode, isMouseModeSuppressed, reconcilePendingMouseMode, capturePermit: captureSharedPowerPublicationPermit };', {loader:'ts'})).code;
for (const native of [true,false]) {
 const requests=[];
 const c={isNativeRuntime:native,power:{...ready},requestSharedPowerLifecycleScopedReadback:scope=>requests.push(scope)};
 c.getSharedPowerLifecycle=()=>c.power;
 vm.runInNewContext(suppressionCode,c);
 const {observeMouseMode:observe, isMouseModeSuppressed:blocked, reconcilePendingMouseMode:reconcile}=c.mouseTest;
 observe({on:true,noticePowerScope:[4,2,8]});
 assert.equal(blocked(),true);
 c.power.publicationRevision++;
 assert.equal(blocked(),true,'a metadata publication preserves the current mouse scope');
 if (!native) continue;
 c.power.observedNotificationSequence++;
 assert.equal(blocked(),false,'navigation must not stay suppressed by the old Ready');
 observe({on:true,noticePowerScope:[4,2,8]});
 assert.equal(blocked(),false,'late old mouse state cannot restore suppression');
 observe({on:true,noticePowerScope:[4,2,9]});
 assert.equal(blocked(),true);
 observe({on:false,noticePowerScope:[4,2,8]});
 assert.equal(blocked(),true,'late old off cannot clear current suppression');
 c.power.admissionRevision++;
 assert.equal(blocked(),false,'same wire scope after local readmission needs fresh evidence');
 observe({on:true,noticePowerScope:[5,3,10]});
 observe({on:false,noticePowerScope:[4,2,9]});
 assert.equal(blocked(),false,'a newer mouse observation cannot grant Ready');
 observe({on:true,noticePowerScope:[5,3,10]});
 assert.deepEqual(requests,[[5,3,10]]);
 Object.assign(c.power,{generation:5,suspendSerial:3,observedNotificationSequence:10});
 assert.equal(blocked(),true,'matching Ready admits the early observation without a second mouse event');
 observe({on:false,noticePowerScope:[5,3,11]});
 observe({on:true,noticePowerScope:[5,3,12]});
 observe({on:false,noticePowerScope:[5,3,11]});
 Object.assign(c.power,{observedNotificationSequence:12});
 assert.equal(blocked(),true,'older pending observations cannot replace the newest one');
 observe({on:true,noticePowerScope:[5,3,13]});
 Object.assign(c.power,{observedNotificationSequence:13,publicationAdmissionReused:true});
 reconcile(c.power);
 assert.equal(blocked(),false,'reused Ready cannot validate a queued observation');
 delete c.power.publicationAdmissionReused;
 assert.equal(blocked(),false,'a rejected pending observation is retired');
 c.power.publicationAdmissionReused=true;
 const proof=c.mouseTest.capturePermit(()=>c.power);
 assert(proof?.current());
 observe({on:true,stateKnown:true},proof);
 assert.equal(blocked(),true,'confirmed readback restores suppression after reused Ready');
 observe({on:false,stateKnown:true},proof);
 assert.equal(blocked(),false,'confirmed off readback releases suppression');
 c.power.admissionRevision++;
 observe({on:true,stateKnown:true},proof);
 assert.equal(blocked(),false,'old readback cannot change input in a later admission');
}
const connectionReceipt = part("  window.addEventListener('ipc:gamepad.state'", '  // 插入/切换手柄');
const powerReconcile = part('    if (engineOpts === opts) {\n      const power = getSharedPowerLifecycle();', '    const scope = gamepadWakeScope(state);');
const connectionCode = (await transform(power + '\n' + part('function inputPowerScopeFloor(', 'function reconcilePendingMouseMode(') + part('function padPresenceMatchesPower(', '// Native owns the controller state') +
 '\nlet gamepadConnected = false;\n' + part('let nativePadConnected = false;', '// This is a native decision mirror') + connectionReceipt +
 '\nglobalThis.presence = () => nativePadPresence; globalThis.connected = hasConnectedPad; globalThis.publish = () => { const opts = engineOpts; ' + powerReconcile + ' };', {loader:'ts'})).code;
for (const native of [true, false]) {
 const handlers = new Map(), readbacks = [];
 const c = { isNativeRuntime: native, power: { ...ready }, engineOpts: null, summonActive: false,
  requestSharedPowerLifecycleScopedReadback: scope => readbacks.push(Array.from(scope)), reconcilePendingMouseMode: () => {},
  stopGamepadLoop: () => {}, window: { addEventListener: (name, fn) => handlers.set(name, fn) } };
 c.getSharedPowerLifecycle = () => c.power;
 vm.runInNewContext(connectionCode, c);
 const emit = (connected, sequence = 8, revision = 30) => handlers.get('ipc:gamepad.state')({ detail: {
  connected, ...(native && { inputReceiptPowerScope: [4, 2, sequence], inputReceiptPowerPublicationRevision: revision })
 } });
 emit(true);
 assert.equal(c.connected(), true, 'current connected receipt');
 if (!native) { emit(false); assert.equal(c.connected(), false, 'browser fallback'); continue; }
 const initial = c.presence();
 for (let i = 0; i < 1000; ++i) emit(true);
 assert.equal(c.presence(), initial, 'axis-only frames reuse the admitted connection');
 c.power.admissionRevision++;
 assert.equal(c.connected(), false, 'previous admission is no longer live');
 emit(true);
 assert.notEqual(c.presence(), initial, 'same wire must be admitted again after an admission change');
 assert.equal(c.connected(), true);
 emit(false);
 assert.equal(c.connected(), false, 'same publication can disconnect');
 emit(true);
 assert.equal(c.connected(), true, 'same publication can reconnect');
 c.power.publicationRevision++;
 assert.equal(c.connected(), true, 'metadata-only publication preserves current presence');
 c.power.observedNotificationSequence++;
 emit(true, 9, 31);
 emit(false);
 assert.equal(c.connected(), true, 'late disconnect must not overwrite current presence');
 c.power.notificationPending = true;
 assert.equal(c.connected(), false, 'pending power retires previously admitted presence');
 delete c.power.notificationPending;
 c.power.admissionRevision++;
 c.power.publicationAdmissionReused = true;
 emit(true, 9, 31);
 assert.equal(c.connected(), false, 'reused publication cannot renew the old presence');
 delete c.power.publicationAdmissionReused;
 c.power.publicationRevision = 32;
 emit(true, 11, 34);
 emit(false, 10, 33);
 assert.equal(c.connected(), false, 'early presence has no Ready authority');
 assert.deepEqual(readbacks, [[4,2,11]], 'new scope requests one shared readback');
 Object.assign(c.power,{observedNotificationSequence:11,publicationRevision:34});
 c.publish();
 assert.equal(c.connected(), true, 'matching Ready must admit the early packet without a second gamepad event');
 emit(false, 11, 33);
 assert.equal(c.connected(), true, 'older publication must not overwrite accepted presence');
 emit(false, 12, 35);
 Object.assign(c.power,{observedNotificationSequence:13,publicationRevision:36});
 c.publish();
 assert.equal(c.connected(), false, 'skipped scope retires both its pending packet and the previous connection');
 emit(true, 13, 37);
 assert.equal(c.connected(), false, 'future publication cannot be applied within the same scope');
 c.power.publicationRevision = 37;
 c.power.publicationAdmissionReused = true;
 c.publish();
 delete c.power.publicationAdmissionReused;
 c.publish();
 assert.equal(c.connected(), false, 'discarded pending packet cannot be revived after reused Ready');
 emit(true, 13, 38);
 c.power.publicationRevision = 38;
 c.publish();
 assert.equal(c.connected(), true, 'a new same-scope publication settles its own packet');
}
console.log('GAMEPAD_HOST_BLUR_POWER_OK; original scenarios plus Native and browser presence cases; actual handler slices with inert event and window ports');

});
