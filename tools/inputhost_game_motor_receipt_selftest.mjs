// Actual Host motor decoder/lifecycle/serializer, inert SDK event/PnP boundaries.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const args=process.argv.slice(2),option=(name,fallback)=>{const i=args.indexOf(name);return i<0?fallback:args[i+1];};
const repo=path.resolve(option('--repo',path.join(path.dirname(fileURLToPath(import.meta.url)),'..')));
const source=path.resolve(option('--source-root',path.join(repo,'InputHost')));
const catalog=path.resolve(option('--game-catalog',path.join(repo,'capabilities/HcControllerGameFeedbackCapabilityCatalog.generated.cs')));
const generator=path.resolve(option('--generator',path.join(repo,'tools/msi_steamdeck_release_fence_1726_selftest.mjs')));
const observationProducer=path.resolve(option('--observation-producer',path.join(repo,'tools/inputhost_game_output_observation_selftest.mjs')));
const testSource=path.resolve(option('--test-source',path.join(path.dirname(fileURLToPath(import.meta.url)),'inputhost_game_motor_receipt_selftest.cs')));
const requested=option('--out');
if(args.includes('--out')&&(!requested||requested.startsWith('--')))throw Error('Missing --out directory');
const configs=option('--configs','Release,Debug').split(',');
if(configs.some(c=>!['Release','Debug'].includes(c)))throw Error('Unsupported configuration');

const sha=b=>createHash('sha256').update(b).digest('hex');
const inputFiles=[...fs.readdirSync(source).filter(n=>n.endsWith('.cs')).map(n=>path.join(source,n)),catalog,generator,observationProducer,testSource,fileURLToPath(import.meta.url),path.join(repo,'tools/inputhost_game_output_observation_selftest.cs'),path.join(repo,'tools/msi_steamdeck_release_fence_1726_selftest.cs'),path.join(repo,'tools/inputhost_lifecycle_selftest.cs'),path.join(repo,'capabilities/CONTROLLER-GAME-OUTPUT-OBSERVATION.json'),path.join(repo,'deps/hidmaestro/HIDMaestro.Core.dll')];
const inputs=[...new Set(inputFiles)].map(file=>({file,sha256:sha(fs.readFileSync(file))}));
const {runObservation}=await import(pathToFileURL(observationProducer));
const fault=option('--fault-case');
const stageFault=args.includes('--fault-case')?(await import('./inputhost_game_motor_receipt_faults.mjs')).motorFault(fault):undefined;

await runObservation(['--repo',repo,'--generator',generator,'--game-catalog',catalog,'--source-root',source,'--configs',configs.join(','),...(requested?['--out',requested]:[])],
 async({root:out,retained,dotnet,env,offlineSession,offlinePsGraph,result:prerequisite})=>{
function run(label,exe,argv,cwd=repo){const r=spawnSync(exe,argv,{cwd,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:4*1024*1024});if(retained)fs.writeFileSync(path.join(out,label+'.log'),(r.stdout??'')+(r.stderr??''));if(r.error)throw r.error;return r;}
if(retained)fs.writeFileSync(path.join(out,'original-observation-lifecycle.log'),JSON.stringify({status:prerequisite.status,stable:prerequisite.stable}));
const generated=path.join(out,'motor-fixture');fs.mkdirSync(generated);
for(const name of fs.readdirSync(path.join(out,'prerequisites')).filter(n=>n.endsWith('.cs')||n==='Fixture.csproj'||n==='NuGet.Config'))fs.copyFileSync(path.join(out,'prerequisites',name),path.join(generated,name));
const entry=path.join(generated,'Entry.cs'),text=fs.readFileSync(entry,'utf8');
if(text.split('private static int Main(').length!==2)throw Error('Original entry anchor');
fs.writeFileSync(entry,text.replace('private static int Main(','private static int OriginalObservationEntry(')+'\ninternal static partial class Program { private static int Main(string[] args)=>MotorMain(args[0]); }\n');
fs.writeFileSync(path.join(generated,'MotorTests.cs'),(offlinePsGraph?'#define YMCC_OBSERVATION_PS_GRAPH\n':'')+offlineSession(fs.readFileSync(testSource,'utf8')));
// Change only the compiled copy after all original prerequisites pass.
const extracted=path.join(generated,'Extracted.cs');
const original=fs.readFileSync(extracted,'utf8');
const changed=stageFault?stageFault(source,original):original;
if(stageFault){
 if(changed===original)throw Error('Motor fault did not change the compilation input');
 fs.writeFileSync(extracted,changed);
}
const mutation=stageFault?{id:fault,before:sha(original),after:sha(changed)}:undefined;
const profiles=[];
for(const config of configs){const build=run(config+'-build',dotnet,['build','Fixture.csproj','-c',config,'--nologo','-v:q','--disable-build-servers','--configfile',path.join(generated,'NuGet.Config')],generated);if(build.status!==0)throw Error('Motor fixture build failed: '+(build.stdout+build.stderr).slice(-1200));
const wire=retained?path.join(out,'wire-'+config):':memory:',execution=run(config+'-tests',dotnet,[path.join(generated,'bin',config,'net10.0/Fixture.dll'),wire],generated);let result;try{result=JSON.parse(execution.stdout.trim().split(/\r?\n/).at(-1));}catch{}
profiles.push({config,buildExit:build.status,executionExit:execution.status,result});}
const stable=sha(fs.readFileSync(extracted))===sha(changed)&&inputs.every(i=>sha(fs.readFileSync(i.file))===i.sha256)&&
 prerequisite.sources.every(i=>sha(fs.readFileSync(i.path))===i.sha256);
function complete(r){
 return r?.hostStarted===false&&r.sdkConstructed===false&&r.physicalAcceptance===false&&
  r.gameFeedbackForwardingProven===false&&Array.isArray(r.cases)&&r.cases.length===21&&
  r.cases.every(c=>typeof c?.name==='string'&&c.name.length>0&&typeof c.pass==='boolean')&&
  new Set(r.cases.map(c=>c.name)).size===r.cases.length;
}
function verified(profile){
 const r=profile.result;
 return profile.buildExit===0&&profile.executionExit===0&&r?.status==='PASS'&&
  complete(r)&&r.wireCount===12&&r.cases.every(c=>c.pass);
}
const result={status:stable&&profiles.every(verified)?'PASS':'FAIL',stable,inputs,profiles,sourceRoot:source,mutation,hostStarted:false,sdkConstructed:false,physicalAcceptance:false,gameFeedbackForwardingProven:false,fullNativeRequestExecuted:false};
if(retained)fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify({status:result.status,stable,fault,mutation,profiles:profiles.map(p=>({config:p.config,build:p.buildExit,exit:p.executionExit,wires:p.result?.wireCount,complete:complete(p.result),cases:p.result?.cases?.length,failed:p.result?.cases?.filter(c=>!c.pass).map(c=>({name:c.name,error:c.error?.split(/\r?\n/)[0]}))}))}));
if(result.status!=='PASS')process.exitCode=1;
});
