import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export const MODULE='tools/ymcc_sim/global/inputhost-protocol';
export const REPO=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..');
// Explicit relocation of the reviewed SDK is allowed only with the same
// declared bytes. External tools (for example Node) keep their original paths.
export function relocatedToolchain(repo=REPO,dotnetRoot){
 if(typeof dotnetRoot!=='string'||!path.isAbsolute(dotnetRoot))throw Error('INPUTHOST_TOOLCHAIN_ROOT_ABSOLUTE_REQUIRED');
 const spec=JSON.parse(fs.readFileSync(path.join(repo,MODULE,'toolchain-inputs.json'),'utf8').replace(/^\uFEFF/,''));
 if(!path.isAbsolute(spec.dotnetRoot)||!Array.isArray(spec.pinned)||!spec.pinned.length)throw Error('INPUTHOST_TOOLCHAIN_DECLARATION_INVALID');
 const root=path.resolve(dotnetRoot),relocate=file=>{
  if(typeof file!=='string'||!path.isAbsolute(file))throw Error('INPUTHOST_TOOLCHAIN_PATH_INVALID');
  const relative=path.relative(spec.dotnetRoot,file);
  return relative===''?root:!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep)?path.join(root,relative):path.resolve(file);
 };
 const next={...spec,dotnetRoot:root,pinned:spec.pinned.map(row=>({...row,path:relocate(row.path)})),
  expectedArtifactFiles:(spec.expectedArtifactFiles??[]).map(relocate),msbuildRuntimeAssets:(spec.msbuildRuntimeAssets??[]).map(row=>({...row,path:relocate(row.path)})),evaluatedSdkImports:(spec.evaluatedSdkImports??[]).map(relocate)};
 const declared=new Map();
 for(const row of next.pinned){
  if(!/^[0-9a-f]{64}$/.test(row.sha256)||declared.has(row.path.toLowerCase()))throw Error('INPUTHOST_TOOLCHAIN_PIN_INVALID');
  if(!fs.existsSync(row.path)||!fs.statSync(row.path).isFile())throw Error('INPUTHOST_TOOLCHAIN_FILE_MISSING:'+row.path);
  const actual=createHash('sha256').update(fs.readFileSync(row.path)).digest('hex');
  if(actual!==row.sha256)throw Error('INPUTHOST_TOOLCHAIN_BYTES_CHANGED:'+row.path);
  declared.set(row.path.toLowerCase(),row.sha256);
 }
 for(const file of toolchainFiles(repo,next)){
  const relative=path.relative(root,file),inside=relative===''||!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);
  if(inside&&!declared.has(file.toLowerCase()))throw Error('INPUTHOST_TOOLCHAIN_UNDECLARED_MEMBER:'+file);
 }
 return next;
}
export const CASES=Object.freeze({
 'controller.inputhost-cpu-cost-window':{mode:'cpu',title:'Actual InputHost cost-window consumers with fake counters and observation-window regression',sources:['InputHost/Program.cs','InputHost/HostCpuCostWindow.cs','tools/inputhost_cpu_cost_window_selftest.mjs','tools/inputhost_cpu_cost_window_selftest.cs','tools/fixtures/inputhost_cost_output.mjs','tools/fixtures/hwinfo_fixture_output.mjs','tools/fixtures/hc_reviewed_calibration/toolchain.mjs','tools/boot_modes_fixture/harness.mjs']},
 'controller.inputhost-optional-trigger-protocol':{mode:'trigger',title:'Actual InputHost envelope and optional trigger consumer with explicit fallback fault control',sources:['InputHost/Program.cs','InputHost/MsiVirtualReportChain1410.cs','InputHost/MsiSteamDeckReleaseFence1726.cs','InputHost/ScreenTouchpadReport.cs','InputHost/ScreenButtonReport.cs','InputHost/CanonicalFrameFingerprintMemo.cs','native/controller_persona.h','native/main.cpp','native/SharedSleepPower/RemotePowerContracts.cs','native/SharedSleepPower/RemoteNativePowerClient.cs','tools/inputhost_optional_trigger_selftest.py','tools/inputhost_optional_trigger_selftest.cs']}
});
export function moduleSources(repo=REPO,id){const common=['adapter.mjs','provenance.mjs','run.mjs','toolchain-inputs.json'];const files=CASES[id]?.mode==='trigger'?[...common,'extract-parser.mjs','ProtocolEntry.cs','trigger-case.mjs','CurrentTriggerFixture.cs']:common;return files.map(name=>{const rel=MODULE+'/'+name;return rel;}).sort();}
export function toolchainFiles(repo=REPO,configured){let spec=configured;try{spec??=JSON.parse(fs.readFileSync(path.join(repo,MODULE,'toolchain-inputs.json'),'utf8').replace(/^\uFEFF/,''));}catch{}spec??={dotnetRoot:'C:/Program Files/dotnet',sdkVersion:'10.0.400',runtimeVersion:'10.0.11',targetingPackVersion:'10.0.11',expectedArtifactFiles:[]};const sdk=path.join(spec.dotnetRoot,'sdk',spec.sdkVersion),pack=path.join(spec.dotnetRoot,'packs','Microsoft.NETCore.App.Ref',spec.targetingPackVersion);const result=new Set([path.resolve(process.execPath),path.join(spec.dotnetRoot,'dotnet.exe')]);
 function add(file){result.add(path.resolve(file));}
 function top(dir,extensions,fallback=[]){if(!fs.existsSync(dir)){for(const name of fallback)add(path.join(dir,name));return;}for(const e of fs.readdirSync(dir,{withFileTypes:true}))if(e.isFile()&&extensions.has(path.extname(e.name).toLowerCase()))add(path.join(dir,e.name));}
 for(const file of spec.expectedArtifactFiles??[])add(file);for(const row of spec.msbuildRuntimeAssets??[])add(row.path);for(const file of spec.evaluatedSdkImports??[])add(file);for(const file of ['MSBuild.dll','MSBuild.deps.json','MSBuild.runtimeconfig.json','Microsoft.Build.dll','Microsoft.Build.Framework.dll','Microsoft.Build.Tasks.Core.dll','Microsoft.Build.Utilities.Core.dll'])add(path.join(sdk,file));
 top(path.join(sdk,'Roslyn','bincore'),new Set(['.dll','.json']));top(path.join(sdk,'Sdks','Microsoft.NET.Sdk','analyzers'),new Set(['.dll']));for(const file of ['Microsoft.NET.Build.Tasks.dll'])add(path.join(sdk,'Sdks','Microsoft.NET.Sdk','tools','net10.0',file));
 add(path.join(sdk,'Microsoft.NET.HostModel.dll'));top(path.join(pack,'ref','net10.0'),new Set(['.dll']),['System.Runtime.dll','System.Text.Json.dll']);top(path.join(pack,'analyzers','dotnet','cs'),new Set(['.dll']));top(path.join(spec.dotnetRoot,'shared','Microsoft.NETCore.App',spec.runtimeVersion),new Set(['.dll','.json']),['System.Private.CoreLib.dll','coreclr.dll']);
return [...result].map(p=>path.resolve(p)).sort();}
export function getInputHostProtocolAdapters(repo=REPO){const artifacts=toolchainFiles(repo);return Object.entries(CASES).map(([id,c])=>({id,domain:'controller',title:c.title,kind:'node',path:MODULE+'/run.mjs',args:['--case',id,'--evidence-dir','{outDir}/inputhost-protocol'],timeoutMs:300000,profiles:['desktop','full'],scope:'behavioral-mock',resultFiles:['inputhost-protocol/result.json'],evidenceInputs:[...new Set([...moduleSources(repo,id),...c.sources])],artifactInputs:artifacts,boundary:'Only current production source slices and SDK-free fixtures; no product Main, HID SDK, driver, pipe, input or physical device; no performance reduction claim.'}));}
