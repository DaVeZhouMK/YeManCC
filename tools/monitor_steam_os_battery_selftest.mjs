import {build} from 'esbuild';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const root=process.cwd();
const {outputFiles}=await build({stdin:{resolveDir:root,contents:`
export {default as Bar} from './src/components/MonitorSteamOs.vue';
export {createMonitorDataHub} from './src/bridge/monitorData';
export {ageHudData} from './src/bridge/monitorHudFreshness';
export {boundedHudData,hudFromUniformSnapshot,sameHudData,sameHudRenderData,hudLayoutFields} from './src/bridge/monitorHudModel';
`},bundle:true,platform:'node',format:'cjs',external:['vue'],write:false,plugins:[monitorHudVuePlugin(root)],define:{'import.meta.env':'{}'}});
const require=createRequire(import.meta.url),api={};
new Function('module','require',outputFiles[0].text)(api,require);
const {Bar,createMonitorDataHub,ageHudData,boundedHudData,hudFromUniformSnapshot,sameHudData,sameHudRenderData,hudLayoutFields}=api.exports;
const {h}=require('vue'),{renderToString}=require('vue/server-renderer');
const now=Date.now(),hub=createMonitorDataHub({now:()=>now,invoke:async()=>{throw Error('unexpected IPC')},readTextFile:async()=>{throw Error('unexpected file')},setTimer:()=>0,clearTimer:()=>{}});
let seq=0;
function sample(ac,hasBattery=true,percent=46){
 const top={ac,hasBattery,batteryPercent:percent,batteryStatusTs:now,ts:now,batteryPowerValid:false,batteryTimeValid:false};
 const snap=hub.admitDisplayPublication({schema:1,available:true,generation:1,seq:++seq,collectedAt:now,hwinfoOkAt:0,heartbeatAt:0,topActive:true,fpsActive:false,hwDown:true,top:JSON.stringify(top),fps:null});
 return boundedHudData(hudFromUniformSnapshot(snap,now));
}
const render=data=>renderToString(h(Bar,{data,scale:1,viewportWidth:1280,paths:[],fpsValid:false,losslessFps:false}));
const ac=sample(1),dc=sample(0),fields=hudLayoutFields({layout:'steamOs'});
assert(!sameHudData(ac,dc,fields)&&!sameHudRenderData(ac,dc,fields));
for(const data of [ac,sample(1,true,100)]){
 const svg=await render(data);
 assert.match(svg,/data-battery-plug/);assert.match(svg,/batteryPercent/);assert.doesNotMatch(svg,/batteryPower|batteryTime/);
}
for(const data of [dc,sample(255),sample(undefined),sample(1,false),ageHudData(ac,now+6001)])assert.doesNotMatch(await render(data),/data-battery-plug/);
assert.doesNotMatch(await render(sample(1,false)),/BATT/);
const unplugged=await render({...dc,values:{...dc.values,batteryPower:-23.3,batteryTime:69}});
assert.match(unplugged,/23.3/);assert.match(unplugged,/01:09/);
console.log('PASS SteamOS battery: AC, full, unplug, missing/unknown source, no battery, expiry, power/time, display invalidation');

