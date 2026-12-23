import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {resolveHwinfoInput} from './fixtures/hwinfo_fixture_output.mjs';
import {withMonitorModelOutput} from './fixtures/hwinfo_fixture_output.mjs';
await withMonitorModelOutput(null,'top-presence-hotpath',async()=>{
const currentOnly=process.argv[2]==='--current-only';
assert.equal(process.argv.length,currentOnly?3:2);
const inputs=new Map();
function read(file){
 if(!inputs.has(file))inputs.set(file,fs.readFileSync(file,'utf8'));
 return inputs.get(file);
}
const root=process.cwd(),task=path.resolve('../../../Build/Tasks/YMCC-Steam-HUD-Probe/monitor-read-shell-share-20261017');
const {build}=createRequire(path.join(root,'package.json'))('esbuild');const beforePath=path.join(task,'before-monitorData.ts'),beforeSource=currentOnly?null:read(resolveHwinfoInput(beforePath));const ipc=`export async function invoke(){return {ok:true}} export function on(){return ()=>{}}`,api=`export const fs={readTextFile:async()=>''};`;
async function bundle(side){const before=side==='before';const r=await build({stdin:{resolveDir:root,loader:'ts',contents:before?`export * from 'monitorData-before';`:`export * from './src/bridge/monitorData.ts';`},bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'top-presence-fixture',setup(x){x.onResolve({filter:/^monitorData-before$/},()=>({path:beforePath,namespace:'before'}));x.onLoad({filter:/.*/,namespace:'before'},()=>({contents:beforeSource,loader:'ts',resolveDir:path.join(root,'src/bridge')}));x.onResolve({filter:/^\.\/(ipc|api)$/},a=>({path:a.path,namespace:'mock'}));x.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='./ipc'?ipc:api,loader:'ts'}));x.onLoad({filter:/\.ts$/,namespace:'file'},a=>({contents:read(a.path),loader:'ts',resolveDir:path.dirname(a.path)}));
}}]});
const js=r.outputFiles[0].text+'\n//# sourceURL=ymcc-top-presence-'+side+'.mjs';
return import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));}
const top=(variant)=>JSON.stringify({ts:200000,hwDown:false,cpuUsage:20,hasBattery:false,gpuPowerW:variant==='absent'?null:40,gpuClockMhz:variant==='absent'?null:1200,...(variant==='null'?{gpuUsagePct:null,gpuName:null,gpuSelectionPresent:null}:variant==='present'?{gpuUsagePct:55,gpuName:'AMD Radeon',gpuSelectionPresent:true}:{}),coreUsage:[],coreLabels:[]});const fps=JSON.stringify({ts:200000,fps:120,fps1:90,pid:2077,game:'fixture',gpu:80,packagePower:30});
async function exercise(m,variants=['absent','null','present']){const hub=m.createMonitorDataHub({now:()=>300000,invoke:async()=>({ok:true}),readTextFile:async()=>'',setTimer:()=>1,clearTimer:()=>{}});const original=Object.prototype.hasOwnProperty;let calls=0,gpuChecks=0;Object.prototype.hasOwnProperty=function(...args){++calls;if(['gpuUsagePct','gpuName','gpuSelectionPresent'].includes(args[0]))++gpuChecks;return original.apply(this,args)};try{const outputs=[];for(const [i,variant] of variants.entries()){const raw={schema:1,available:true,session:1,relayEpoch:1,generation:1,seq:i+1,collectedAt:200000,heartbeatAt:200000,hwinfoOkAt:200000,topActive:true,fpsActive:true,hwDown:false,top:typeof variant==='string'?top(variant):JSON.stringify({...JSON.parse(top('absent')),gpuPowerW:40,...variant}),fps};const value=hub.admitDisplayPublication(raw);assert(value?.top);outputs.push({variant,gpuUsage:value.top.gpuUsagePct,gpuName:value.top.gpuName,gpuPresent:value.top.gpuSelectionPresent,gpuPower:value.top.gpuPowerW});}return {hasOwnPropertyCalls:calls,gpuChecks,outputs};}finally{Object.prototype.hasOwnProperty=original;}}
const before=currentOnly?null:await exercise(await bundle('before'));
const current=await bundle('after'),after=await exercise(current);
if(before){
assert.deepEqual(after.outputs,before.outputs);assert(after.hasOwnPropertyCalls<before.hasOwnPropertyCalls,`hasOwnProperty ${before.hasOwnPropertyCalls} -> ${after.hasOwnPropertyCalls}`);
}
assert.deepEqual(after.outputs,[
 {variant:'absent',gpuUsage:undefined,gpuName:undefined,gpuPresent:undefined,gpuPower:null},
 {variant:'null',gpuUsage:null,gpuName:null,gpuPresent:false,gpuPower:40},
 {variant:'present',gpuUsage:55,gpuName:'AMD Radeon',gpuPresent:true,gpuPower:40}
]);
const variants=[];
for(const gpuUsagePct of [undefined,null,55,101])
 for(const gpuName of [undefined,null,'AMD Radeon',false])
  for(const gpuSelectionPresent of [undefined,null,false,true])
   variants.push({gpuUsagePct,gpuName,gpuSelectionPresent});
const matrix=await exercise(current,variants);
for(const {variant:v,gpuUsage,gpuName,gpuPresent,gpuPower} of matrix.outputs){
 const legacy=Object.values(v).every(value=>value===undefined);
 const disabled=v.gpuSelectionPresent===false;
 assert.equal(gpuPower,disabled?null:40);
 assert.equal(gpuUsage,legacy?undefined:!disabled&&v.gpuUsagePct===55?55:null);
 assert.equal(gpuName,legacy?undefined:typeof v.gpuName==='string'?v.gpuName:null);
 assert.equal(gpuPresent,legacy?undefined:v.gpuSelectionPresent===true);
}
assert.equal(after.gpuChecks+matrix.gpuChecks,0,'GPU presence checks returned to the property lookup path');
const result={ok:true,before,after,matrixCases:matrix.outputs.length,scope:'Actual top payload admission with pre-change/current GPU packet presence check. Synthetic JSON payloads, no hardware/IPC/CPU timing.'};if(currentOnly)result.scope='Current GPU packet presence only; historical call reduction not tested';
for(const [file,source] of inputs)assert.equal(fs.readFileSync(file,'utf8')===source,true,'changed input: '+file);
console.log(JSON.stringify(result));
});
