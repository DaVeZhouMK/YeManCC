import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {transformSync} from 'esbuild';
const read=p=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const page=read('src/views/GyroMotionView.vue');
const slice=(s,a,b)=>{const at=s.indexOf(a),end=s.indexOf(b,at+1);assert(at>=0&&end>at);return s.slice(at,end);};
const gate=slice(read('src/bridge/gyroPresentation.ts'),'export function createGyroPresentationGate','export interface StickPoint').replace('export ','');
const power=read('src/bridge/powerLifecycleState.ts').split('type Listener=')[0].replace(/^import .*$/gm,'').replace(/^export /gm,'');
const parts=[slice(page,'const gyroConnected = ref(false);','// HC 静态校准'),slice(page,'// 抖动根因 A','let loadGeneration = 0;'),slice(page,'function observeVirtualPower(','function observeVirtualOutput(')];
const refs=['gyroAxes','gyroOrientation','sampleSequence','sampleTimestamp','simulationAdmitted','simulationMotion','stickPreviewAdmitted','stickPreviewTarget','stickPreviewReceivedAt','stickPreviewMotion'];
const code=transformSync(power+gate+parts.join('\n')+'\nObject.assign(globalThis,{gyroConnected,gyroPresentation,telemetry,observeVirtualPower});',{loader:'ts'}).code;
let now=100,id=0;const frames=new Map(),timers=new Map(),ref=value=>({value});
const c={ref,performance:{now:()=>now},window:{setTimeout:f=>{timers.set(++id,f);return id;},clearTimeout:i=>timers.delete(i)},
 requestAnimationFrame:f=>{frames.set(++id,f);return id;},cancelAnimationFrame:i=>frames.delete(i),
 isNativeRuntime:true,power:{phase:'ready',known:true,hardwareWritesAllowed:true,generation:4,suspendSerial:2,observedNotificationSequence:8,admissionRevision:1},
 gyroPageActive:false,editorPower:{current:()=>true},virtualScope:null,lastReadyVirtualScope:null,virtualPower:null,virtualOperation:null,pendingVirtualReceipt:null,
 virtualOutputRuntime:ref(null),retireGyroRange(){},reconcileSourceProbePower(){},outputStick:ref('right'),
 normalizeGyroTelemetry:d=>d,gyroStickPreviewSample:d=>d.motionContribution};
for(const k of refs)c[k]=ref(null);
c.getSharedPowerLifecycle=()=>c.power;
vm.runInNewContext(code,c);
const push=(n,scope=[c.power.generation,c.power.suspendSerial,c.power.observedNotificationSequence])=>c.telemetry({detail:{inputReceiptPowerScope:scope,sequence:n,timestampUtc:String(n),gyro:{x:n,y:0,z:0},sensorPresent:true,motionAdmission:'hc-motion-admitted',motionContribution:{x:n,y:0}}});
const flush=()=>{const jobs=[...frames.values()];frames.clear();for(const f of jobs)f();};
const powerChange=patch=>{Object.assign(c.power,patch);c.observeVirtualPower(c.power);};
powerChange({});c.gyroPresentation.setActive(true);push(1);flush();assert.equal(c.gyroConnected.value,true);assert.equal(c.sampleSequence.value,1);
push(2);const staleFrame=[...frames.values()][0],staleTimer=[...timers.values()][0];
powerChange({phase:'suspended',hardwareWritesAllowed:false,observedNotificationSequence:9,admissionRevision:2});
assert.equal(c.gyroConnected.value,false,'sleep must withdraw the old connection badge before the timer/RAF wakes');
assert.equal(c.simulationAdmitted.value,false);assert.equal(c.stickPreviewAdmitted.value,false);assert.equal(frames.size,0);assert.equal(timers.size,0);
push(3);assert.equal(frames.size,0);
powerChange({phase:'ready',hardwareWritesAllowed:true});assert.equal(frames.size,0);assert.equal(c.gyroConnected.value,false);
push(90,[4,2,8]);assert.equal(frames.size,0,"old WebView-delivered receipt cannot borrow fresh Ready");
push(91,null);assert.equal(frames.size,0,"unscoped receipt denied in Native runtime");
now=200;push(4);staleFrame();assert.equal(c.sampleSequence.value,null);assert.equal(frames.size,1);flush();
assert.equal(c.sampleSequence.value,4);assert.equal(c.gyroConnected.value,true);assert.equal(timers.size,1);
staleTimer();assert.equal(timers.size,1,'late cleared timer cannot rearm or remove the new timer');
powerChange({publicationRevision:22});assert.equal(c.gyroConnected.value,true,'diagnostic revision is not a revocation');
push(5);Object.assign(c.power,{observedNotificationSequence:10});flush();assert.equal(c.sampleSequence.value,null,'RAF rechecks even before owner notification');
powerChange({});push(6);flush();assert.equal(c.sampleSequence.value,6);assert.equal(c.gyroConnected.value,true);
console.log('GYRO_PRESENTATION_POWER_OK sleep/ready, pre-notification RAF, old timer, metadata, fresh frame');

const confirmation = read('src/bridge/powerLifecycleState.ts').split('export async function confirmSharedPowerPublication')[1];
assert(confirmation);
const calibrationCode = transformSync(power + '\nasync function confirmSharedPowerPublication' + confirmation + '\n' +
  slice(page, 'const calibrating = ref(false);', 'const stickOptions = [') +
  '\nObject.assign(globalThis,{startCalibration,readCalibrationStatus,handleCalibResult,retireCalibrationPresentation,calibUiStatus,calibResult,calibrationStarting,notifyCalibStatus:detail=>receiveCalibrationEvent(detail,handleCalibStatus),notifyCalibResult:detail=>receiveCalibrationEvent(detail,handleCalibResult)});',
  {loader:'ts'}).code;
const readyCalibrationPower = {known:true,phase:'ready',hardwareWritesAllowed:true,generation:3,
  suspendSerial:2,observedNotificationSequence:6,publicationRevision:20,admissionRevision:1};
function calibrationFixture() {
  const local = {...readyCalibrationPower};
  let native = {...local}, held, heldConfirmation;
  const calls = [], requests = [], watchdogs = new Set();
  const context = {ref,computed:fn=>({get value(){return fn();}}),console:{log(){},warn(){},error(){}},
    isNativeRuntime:true,gyroPageActive:true,loaded:ref(true),controlsLocked:ref(false),cues:0,
    captureGyroConfirmation:()=>()=>context.cues++,getSharedPowerLifecycle:()=>local,
    beginSharedPowerLifecycleReadback:()=>()=>{},AbortController,
    window:{setTimeout:fn=>{watchdogs.add(fn);return fn;},clearTimeout:fn=>watchdogs.delete(fn)},
    invoke:async (cmd,args,options)=>{
      calls.push(cmd);
      requests.push({cmd,args});
      if(cmd==='power.lifecycle'){ if(context.deferPowerConfirmation) return new Promise(resolve=>{ heldConfirmation={resolve,signal:options.signal}; }); return {...native}; }
      if(cmd==='diagnostics.frontendError')return {ok:true};
      return new Promise(resolve=>{held=resolve;});
    }};
  vm.runInNewContext(calibrationCode, context);
  return {context,calls,requests,watchdogs,advanceNative:()=>{native.publicationRevision++;},resolve:value=>held(value),confirmation:()=>heldConfirmation};
}
const tick = () => new Promise(resolve=>setImmediate(resolve));
const ack = {ok:true,provider:'controller',requestId:19};
const earlyResult = {...ack,saved:true,powerScope:[3,2,6],powerPublicationRevision:20};
{
  const f = calibrationFixture();
  const work = f.context.startCalibration({});
  f.context.notifyCalibResult(earlyResult);
  f.advanceNative();
  f.resolve(ack);
  await work;
  assert.deepEqual(f.calls,['gyro.calibrate','power.lifecycle']);
  assert.equal(f.requests[0].args.powerPublicationRevision,20);
  assert.deepEqual(Array.from(f.requests[0].args.powerScope),[3,2,6]);
  assert.equal(f.context.cues,0,'late calibration ACK must not confirm the request');
  assert.equal(f.context.calibResult.value,null,'early result must not be replayed under a retired ACK');
  assert.equal(f.context.calibrationStarting.value,false);
  assert.equal(f.watchdogs.size,0);
}
{
  const f = calibrationFixture();
  f.context.readCalibrationStatus();
  f.advanceNative();
  f.resolve({status:'already-calibrated'});
  await tick();
  assert.deepEqual(f.calls,['gyro.calibrate.status','power.lifecycle']);
  assert.equal(f.context.calibUiStatus.value,'uncalibrated','late calibration readback must not publish the previous state');
}
{
  const f = calibrationFixture();
  const work = f.context.startCalibration({});
  f.context.notifyCalibResult(earlyResult);
  f.resolve(ack);
  await work;
  await tick();
  assert.equal(f.context.cues,1);
  assert.equal(f.context.calibUiStatus.value,'already-calibrated');
}
console.log('GYRO_CALIBRATION_POWER_OK late ACK and readback, current ACK and early result replay');
{
  const f = calibrationFixture();
  const work = f.context.startCalibration({});
  f.resolve(ack);
  await work;
  f.advanceNative();
  f.context.notifyCalibResult(earlyResult);
  await tick();
  assert.equal(f.context.calibResult.value,null,'terminal result after a valid ACK still needs current power');
  assert.equal(f.context.calibUiStatus.value,'uncalibrated');
  assert.equal(f.watchdogs.size,0);
}
{
  const f = calibrationFixture();
  f.advanceNative();
  f.context.notifyCalibStatus({status:'already-calibrated',powerScope:[3,2,6],powerPublicationRevision:20});
  await tick();
  assert.equal(f.context.calibUiStatus.value,'uncalibrated','unsolicited status still needs current power');
}
{
  const f = calibrationFixture();
  const work = f.context.startCalibration({});
  f.resolve(ack);
  await work;
  f.context.notifyCalibStatus({...earlyResult,status:'waiting-still'});
  f.context.notifyCalibResult(earlyResult);
  await tick();
  assert.equal(f.context.calibUiStatus.value,'already-calibrated','current status and result retain delivery order');
  assert.equal(f.watchdogs.size,0);
}
{
  const f = calibrationFixture();
  const work = f.context.startCalibration({});
  f.resolve(ack);
  await work;
  f.context.deferPowerConfirmation = true;
  f.context.notifyCalibResult(earlyResult);
  f.context.notifyCalibStatus({...earlyResult,status:'already-calibrated'});
  await tick();
  const retiredConfirmation = f.confirmation();
  assert.equal(retiredConfirmation.signal.aborted,false);
  f.context.gyroPageActive = false;
  f.context.retireCalibrationPresentation();
  assert.equal(retiredConfirmation.signal.aborted,true);
  f.context.gyroPageActive = true;
  f.context.deferPowerConfirmation = false;
  f.context.notifyCalibStatus({status:'waiting-still',powerScope:[3,2,6],powerPublicationRevision:20});
  await tick();
  assert.equal(f.context.calibUiStatus.value,'waiting-still','the reactivated page can receive status before the retired IPC reply');
  retiredConfirmation.resolve(readyCalibrationPower);
  await tick();
  assert.equal(f.context.calibResult.value,null);
  assert.equal(f.context.calibUiStatus.value,'waiting-still','retired status cannot overwrite the reactivated page');
  assert.equal(f.calls.filter(name=>name==='power.lifecycle').length,3,'only the ACK, retired result and reactivated status request confirmation');
}
console.log('GYRO_CALIBRATION_EVENT_POWER_OK late result, late unsolicited status, ordered delivery, page retirement and reactivation');
