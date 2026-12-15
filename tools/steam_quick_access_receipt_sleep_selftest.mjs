import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {buildSync,transformSync} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {parse} from 'vue/compiler-sfc';

const file=new URL('../src/components/SteamQuickAccessMapping.vue',import.meta.url);
const {descriptor,errors}=parse(fs.readFileSync(file,'utf8'));
assert.deepEqual(errors,[]);
const {code}=transformSync(descriptor.scriptSetup.content+'\nexport {receipt};',{loader:'ts',format:'cjs'});
const lifecycle={exports:{}};
const lifecycleSource=buildSync({
  entryPoints:[fileURLToPath(new URL('../src/bridge/powerLifecycleState.ts',import.meta.url))],
  bundle:true,external:['./ipc'],platform:'node',format:'cjs',write:false,
}).outputFiles[0].text;
vm.runInNewContext(lifecycleSource,{module:lifecycle,require:name=>{
  assert.equal(name,'./ipc');
  return {invoke:()=>assert.fail('permit must not read Native'),on:()=>assert.fail('permit must not subscribe to Native')};
}});
const ready={known:true,phase:'ready',hardwareWritesAllowed:true,generation:3,suspendSerial:2,observedNotificationSequence:10,publicationRevision:1,admissionRevision:1};
let power=ready,updatePower,receive,mount,stop,reads=0;
const module={exports:{}};
const imports={
 vue:{ref:value=>({value}),computed:fn=>({get value(){return fn();}}),defineAsyncComponent(){},onMounted:fn=>mount=fn,onBeforeUnmount:fn=>stop=fn,onActivated(){},onDeactivated(){}},
 '@/bridge/ipc':{isNativeRuntime:true,on:(_name,fn)=>{receive=fn;return()=>{receive=undefined;};}},
 '@/bridge/powerLifecycleState':{getSharedPowerLifecycle:()=>power,isUiPowerReady:lifecycle.exports.isUiPowerReady,captureSharedPowerPublicationPermit:lifecycle.exports.captureSharedPowerPublicationPermit,onSharedPowerLifecycle:fn=>{updatePower=fn;fn(power);return()=>{};}},
 '@/bridge/settingsRepository':{onInputSettingsChanged:()=>()=>{},readSettingsSection:async()=>{reads++;return {};},getSettingsRecoveryState:()=>({status:'ready',persisted:true})},
 '@/bridge/controllerShortcutRules':{readControllerShortcutRules:()=>[]},
};
vm.runInNewContext(code,{module,window:new EventTarget(),defineProps:()=>({enabled:true}),require:name=>imports[name]??{}});
mount();
await Promise.resolve();
const receipt=module.exports.receipt;
const sent={button:5,ok:true,powerScope:[3,2,10],powerPublicationRevision:1};
receive(sent);assert.equal(receipt.value,'已发送 Steam 三点键指令');
power=null;updatePower(power);
power={...ready,admissionRevision:2,publicationAdmissionReused:true};updatePower(power);
const readsBefore=reads;
receive(sent);receive({...sent,ok:false});
assert.equal(receipt.value,'','retired transient receipt cannot publish under a reused stamp');
assert.equal(reads,readsBefore,'an ambiguous receipt triggers no action or read');
await Promise.resolve();
const readsBeforePublication=reads;
power={...power,publicationRevision:2,publicationAdmissionReused:undefined};updatePower(power);
receive(sent);assert.equal(receipt.value,'','an older publication with the same tuple stays retired');
const current={...sent,powerPublicationRevision:2};
receive({...current,powerPublicationRevision:undefined});assert.equal(receipt.value,'');
receive({...current,ok:false,reason:'steam-menu-unavailable'});assert.match(receipt.value,/Steam 菜单通道暂不可用/);
receive({...current,powerScope:[3,2,9]});assert.match(receipt.value,/Steam 菜单通道暂不可用/);
power={...power,publicationRevision:3};updatePower(power);
assert.equal(receipt.value,'','publication-only update clears visible confirmation');
receive(current);assert.equal(receipt.value,'');
receive({...current,powerPublicationRevision:3});assert.equal(receipt.value,'已发送 Steam 三点键指令');
assert.equal(reads,readsBeforePublication,'publication-only changes do not trigger settings reads');
stop();assert.equal(receipt.value,'');assert.equal(receive,undefined);
console.log('PASS: production mapping receipt consumer; matching receipt, reused admission, old and missing publication, retired tuple, and publication-only advance');
