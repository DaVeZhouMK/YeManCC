import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {compile,createSSRApp} from 'vue';
import {renderToString} from 'vue/server-renderer';
import {buildSync,transformSync} from 'esbuild';
import {fileURLToPath} from 'node:url';
// Read-only JUPITER regression trace, not live hardware.
const file = process.argv[2] || new URL('../../../../Testing/YMCC/Evidence/DeckVirtual-133537/field.json', import.meta.url);
const {events, motion, steam, sha256} = JSON.parse(fs.readFileSync(file, 'utf8'));
assert.equal(sha256, '7e013d255bfc0023d01d56ba72e8faddedfc950dc1f54cfd43f0bea72e75cccc');
assert(events.every(e => e.pid === 5456 && e.writerProcessCreation100ns === '134419589661814023'));
const select = name => events.filter(e => e.event === name);
const switches = select('input-host-switch-verification');
assert.deepEqual(switches.map(e=>e.persona), ['dualsense-edge','elite','dualsense-edge','disabled']);
assert(switches.every(e=>e.outcome==='success' && e.healthyChecks>0 && e.knownFaultChecks===0));
assert.equal(select('input-host-transport-fault').length,0);
assert.deepEqual(select('gamepad-vibrate-request').map(e=>[e.backend,e.strength,e.attempted,e.ok,e.rc]),
  Array.from({length:2},()=>['neptune-hid',70,true,true,0]));
const restore = select('hidhide.p-hid-restore').at(-1);
assert(restore.status==='restored' && restore.remaining===0 && restore.durablePhysicalSettlementComplete &&
  restore.deckPsRetirementProven && restore.time < switches.at(-1).time);
assert(steam.some(s=>s.includes('Steam Deck Controller')));
assert.equal(motion.provider,'neptune-hid');
assert.equal(motion.reportsWithMotion,68354);
assert(motion.sampleObserved && !motion.sampleCurrent && motion.neptuneDiagnosticsV1.rawCurrent);
assert.equal(motion.neptuneDiagnosticsV1.currentZeroRun,1826);
console.log('PASS: JUPITER PS5 -> Elite -> PS5 -> OFF, physical return, two motor receipts, live HID with zero IMU tail');

const src=process.argv[3] || fileURLToPath(new URL('../src',import.meta.url));
const page=fs.readFileSync(src+'/views/GyroMotionView.vue','utf8');
const part=(a,b)=>{
  const start=page.indexOf(a), end=page.indexOf(b,start+1);
  assert(start>=0 && end>start);
  return page.slice(start,end);
};
const contract={exports:{}};
vm.runInNewContext(buildSync({entryPoints:[src+'/bridge/inputContracts.ts'],bundle:true,
  write:false,format:'cjs',platform:'node'}).outputFiles[0].text,{module:contract});
let now=10, expiry;
const context={ref:value=>({value}),computed:get=>({get value(){return get();}}),
  performance:{now:()=>now},window:{setTimeout(fn){expiry=fn;return 1;},clearTimeout(){expiry=null;}},
  sampleSequence:{},sampleTimestamp:{},gyroAxes:{},gyroOrientation:{},previewPointerDown:false};
const code=part('const gyroConnected = ref(false);','// HC 静态校准')+
  part('function applyTelemetry(', '// Consume the native admitted')+
  'return [gyroConnected.value,deckMotionLabel.value,gyroAxes.value.x];}'+
  'function expired(){return [gyroConnected.value,deckMotionLabel.value]}';
vm.runInNewContext(transformSync(code,{loader:'ts'}).code,context);
function send(current,present,x=0){
  const frame=contract.exports.normalizeGyroTelemetry({neptuneBuiltIn:true,neptuneRawCurrent:current,
    sequence:++now,sensorPresent:present,gyro:{x,y:0,z:0},accel:{x:0,y:0,z:present?1:0}});
  return Array.from(context.applyTelemetry(frame,now));
}
assert.deepEqual(send(true,true,-0.1),[true,'有读数',-0.1]);
assert.deepEqual(send(true,true),[true,'有读数',0]);
assert.deepEqual(send(true,false),[false,'原始六轴全零',0]);
now+=1001;expiry();
assert.deepEqual(Array.from(context.expired()),[false,'等待读数']);
assert.deepEqual(send(true,true,2),[true,'有读数',2]);
assert.deepEqual(send(false,false),[false,'等待读数',0]);
console.log('PASS: independent page preview, stationary, raw zero, timeout, recovery and loss');

// Render the real header and power row with virtual output off, as in the field screenshot.
const legacy=page.includes('<div v-if="deckSteamDirect" class="deck-steam-status"');
const render=compile('<div>'+part('<div class="gyro-heading-status"', '</header>')+
  part(legacy?'<div v-if="deckSteamDirect" class="deck-steam-status"':'<div class="gyro-gate">', '<p v-if="busy ||')+'</div>');
if(!legacy){
  Object.assign(context,{shortcutVirtualTarget:{value:null},virtualPadEnabled:{value:false},
    virtualPersona:{value:'elite'},targetPolicy:{value:null}});
  vm.runInNewContext(transformSync(
    part('const shortcutTargetUnconfirmed =','function retireVirtualTarget(')+
    part('const physicalDeck =','const steamOnline ='),{loader:'ts'}).code,context);
}
const direct=vm.runInNewContext('() => deckSteamDirect.value', context);
async function checkStatus(preset, tone, expected, builtIn=true) {
  context.preset={value:preset};
  if(!legacy){
    context.virtualPadEnabled.value=tone==='warning';
    vm.runInNewContext('shortcutTargetUnconfirmed.value='+String(tone==='pending'),context);
  }
  context.virtualControllerStatus={value:{tone}};
  vm.runInNewContext('deckBuiltIn.value='+builtIn,context);
  const state={deckSteamDirect:direct(),deckBuiltIn:builtIn,gyroConnected:vm.runInNewContext('gyroConnected.value',context),
    deckMotionLabel:vm.runInNewContext('deckMotionLabel.value',context),virtualControllerReady:false,
    virtualControllerStatus:{tone,detail:'detail',text:'虚拟手柄状态'},gyroPowerState:'warning',gyroPowerLabel:'虚拟手柄不可用',
    gyroRequested:true,virtualPadLink:true,controlsLocked:false,openSimulation(){},toggleVirtualPadLink(){},toggleGyroPower(){},
    targetLocked:false,commitGyroPower(){},switching:false,draftTarget:null,displayedTarget:'disabled',outputChoices:[],
    commitTarget(){},steamWarning:false};
  const app=createSSRApp({render,setup:()=>state});
  for(const name of ['InlineIcon','Toggle','Dropdown'])app.component(name,{render:()=>null});
  const html=await renderToString(app);
  if(!legacy){
    const native=preset==='steam'&&builtIn&&tone==='off';
    assert.equal(state.deckSteamDirect,native,html);
    assert.equal(html.includes('Steam Deck 真机手柄'),native,html);
    assert.equal(html.includes('gyro-simulation-open'),!native,html);
    if(expected==='读取成功') expected='Steam Deck 内置陀螺仪 · 有读数';
    if(expected==='虚拟手柄不可用'&&tone==='off')expected='未启用虚拟手柄';
  }
  assert(html.includes(expected),html);
  assert.equal(html.includes('读取成功'),expected==='读取成功');
  assert.equal(html.includes('虚拟手柄不可用'),expected==='虚拟手柄不可用');
  if (state.deckSteamDirect) assert(!/未启用虚拟手柄|虚拟手柄联动|体感映射/.test(html));
}
send(true,true,0);
await checkStatus('steam','off','读取成功');
await checkStatus('fps','off','虚拟手柄不可用');
await checkStatus('steam','warning','虚拟手柄不可用');
await checkStatus('steam','off','虚拟手柄不可用',false);
send(true,false);
await checkStatus('steam','off','原始六轴全零');
now+=1001;expiry();
await checkStatus('steam','off','等待读数');
send(true,true,-0.1);
await checkStatus('steam','off','读取成功');
if(!legacy)await checkStatus('steam','pending','等待手柄就绪');
console.log('PASS:',legacy?7:8,'Steam Deck status renders including virtual fault and non-Deck controls');
