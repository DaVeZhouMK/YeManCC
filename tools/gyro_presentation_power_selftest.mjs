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
