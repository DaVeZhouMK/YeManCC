import {build} from 'esbuild';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const root=process.cwd();
const {outputFiles}=await build({stdin:{resolveDir:root,contents:`
export {normalizeMonitorOutput,selectMonitorStyle,sameHudAppearance,makeHudFixture} from './src/bridge/monitorHudModel';
export {default as Retro} from './src/components/MonitorRtssClassic.vue';
export {default as Bar} from './src/components/MonitorSteamOs.vue';
export {default as Hud} from './src/components/MonitorHudTemplate.vue';
export {HUD_LAYOUTS,HUD_METRICS} from './src/bridge/monitorHudModel';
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


const {normalizeMonitorOutput,selectMonitorStyle,sameHudAppearance,makeHudFixture,Retro}=api.exports;
assert(fields.cpuTemp && fields.gpuTemp);
const fixture=makeHudFixture();
for(const gpuName of ['iGPU AMD','dGPU NVIDIA','eGPU Radeon','']){
 const svg=await render({...fixture,gpuName});
 assert.match(svg,/data-hud-metric="cpuTemp"/);
 assert.equal(svg.includes('data-hud-metric="gpuTemp"'),/^[de]GPU/.test(gpuName));
}
const prefs=normalizeMonitorOutput();
selectMonitorStyle(prefs,'retro');
prefs.ymcc.retroBackdrop=0;
selectMonitorStyle(prefs,'steamOs');
prefs.ymcc.steamBackdrop=.55;
const saved=normalizeMonitorOutput(JSON.parse(JSON.stringify(prefs)));
assert.equal(saved.ymcc.steamBackdrop,.55);
assert(!sameHudAppearance(saved.ymcc,{...saved.ymcc,steamBackdrop:0}));
selectMonitorStyle(saved,'retro');
assert.equal(saved.ymcc.retroBackdrop,0);
for(const component of [Bar,Retro])for(const backdrop of [0,.55,1]){
 const svg=await renderToString(h(component,{data:fixture,scale:1,backdrop,paths:[],fpsValid:true,losslessFps:false}));
 assert(svg.includes('fill-opacity="'+backdrop+'"'));
}
console.log('PASS SteamOS temperatures, independent fixed-bar opacity, persistence and rendering');

const {Hud,HUD_LAYOUTS,HUD_METRICS}=api.exports;
const pluggedData=boundedHudData({...fixture,batteryPlugged:true,values:{...fixture.values,batteryPower:18,batteryTime:null}});
const unpluggedData=boundedHudData({...fixture,values:{...fixture.values,batteryPower:18,batteryTime:null}});
const plugPaths=svg=>[...svg.matchAll(/<g [^>]*data-battery-plug[^>]*>(.*?)<\/g>/gs)].map(match=>
  [...match[1].matchAll(/<path [^>]*d="([^"]+)"/g)].map(path=>path[1]));
const reference=plugPaths(await render(pluggedData));
assert.equal(reference.length,1);assert.equal(reference[0].length,2);
const allStyles=[...HUD_LAYOUTS.map(x=>x.value),'steamOs'];
for(const layout of allStyles){
 const fixed=['steamOs','rtssClassic'].includes(layout);
 const selections=[['batteryPercent','batteryTime','batteryPower','batteryBar']];
 if(!fixed)selections.push(['batteryPercent'],['batteryTime'],['batteryPower'],['batteryBar']);
 for(const selected of selections){
  const fields=Object.fromEntries(HUD_METRICS.map(({id})=>[id,selected.includes(id)]));
  const appearance=normalizeMonitorOutput({ymcc:{layout,fields,hideUnavailable:true}}).ymcc;
  const draw=data=>renderToString(h(Hud,{data,appearance,fields,viewportWidth:1280}));
  const ac=await draw(pluggedData);
  assert.deepEqual(plugPaths(ac),reference,layout+'/'+selected);
  const position=layout==='rtssClassic'?'translate(1044 18) scale(.64) ':layout==='steamOs'?'translate(188 20) ':'';
  assert(ac.includes('transform="'+position+'rotate(45)"'),layout+' plug placement');
  assert.deepEqual(plugPaths(await draw(unpluggedData)),[],layout);
  assert.deepEqual(plugPaths(await draw({...pluggedData,stale:true})),[],layout);
  assert(!sameHudData(pluggedData,unpluggedData,fields));
  assert(!sameHudRenderData(pluggedData,unpluggedData,fields));
  if(layout==='rtssClassic')assert.match(ac,/18(?:\.0)?W/);
 }
}
for(const layout of allStyles)for(const lang of ['en','zh-CN','ja']){
 const appearance=normalizeMonitorOutput({ymccLanguage:lang,ymcc:{layout,fields:Object.fromEntries(HUD_METRICS.map(({id})=>[id,true]))}}).ymcc;
 const html=await renderToString(h(Hud,{data:pluggedData,appearance,fields:appearance.fields,viewportWidth:1280}));
 const text=html.replace(/<[^>]*>/g,'');
 assert(text.includes(({en:'FPS','zh-CN':'帧率',ja:'毎秒描画'})[lang]),layout+' '+lang);
 if(lang==='ja')assert(!/[A-Za-zァ-ヿ]/.test(text),layout+': '+text);
 assert.deepEqual(plugPaths(html),reference,layout+' '+lang);
}
console.log('PASS all '+allStyles.length+' HUDs share one SteamOS plug on AC, none on DC/stale; independent battery toggles and retro watts');
