import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const engine=read('src/gamepad/engine.ts');
function part(from,to){const a=engine.indexOf(from),b=engine.indexOf(to,a+1);assert(a>=0&&b>a);return engine.slice(a,b);}
const power=read('src/bridge/powerLifecycleState.ts').split('type Listener=')[0].replace(/^import .*$/gm,'').replace(/^export /gm,'');
const latch=part('let inputHostTargetActive','const inputOwnerRuntime');
const receipt=part("  window.addEventListener('input:motion-telemetry'",'  onUiVisibilityChange(');
const blur=part("  window.addEventListener('ipc:window.blur'",'  // WM_SETFOCUS');
const code=transformSync(power+'\n'+latch+'\n'+receipt+blur,{loader:'ts'}).code;
const ready={phase:'ready',known:true,hardwareWritesAllowed:true,generation:4,suspendSerial:2,observedNotificationSequence:8,admissionRevision:1,publicationRevision:30};
function harness(native=true){
 const handlers=new Map(),stops=[];
 const c={isNativeRuntime:native,power:{...ready},overlayPresentationActive:false,summonActive:true,document:{visibilityState:'visible'},
  window:{addEventListener:(name,fn)=>handlers.set(name,fn)},clearSummonState:reason=>stops.push(reason)};
 c.getSharedPowerLifecycle=()=>c.power;
 vm.runInNewContext(code,c);
 const telemetry=(scope,active=true)=>handlers.get('input:motion-telemetry')({detail:{inputReceiptPowerScope:scope,hostFrame:{hostActive:active,firstFrame:active}}});
 return {c,stops,telemetry,blur:()=>handlers.get('ipc:window.blur')()};
}
{
 const f=harness();f.telemetry([4,2,8]);f.c.power.observedNotificationSequence++;f.blur();
 assert.deepEqual(f.stops,[],'old input-host status must not force strict blur after a change of power scope');
 f.telemetry([4,2,8]);f.blur();assert.deepEqual(f.stops,[],'late old-scope telemetry must not renew strict blur');
 f.telemetry([4,2,9]);f.blur();assert.deepEqual(f.stops,['blur']);
 f.telemetry([4,2,8],false);f.blur();assert.deepEqual(f.stops,['blur','blur'],'stale neutral cannot erase current target evidence');
 f.telemetry([4,2,9],false);f.blur();assert.equal(f.stops.length,2);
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
console.log('GAMEPAD_HOST_BLUR_POWER_OK 9 scenarios; actual handler slices with inert event and window ports');

