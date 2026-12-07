import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {extract} from '../legion_motion_consumer/extract_main.mjs';
import {runWithWallBudget} from '../../ymcc_sim/optimization/execution-budget.mjs';

const [outArg, tcArg, worker] = process.argv.slice(2);
assert((process.argv.length === 4 || (process.argv.length === 5 && worker === '--worker')) && path.isAbsolute(outArg) && path.isAbsolute(tcArg), 'Absolute fresh output and captured toolchain required');
const root=path.resolve(outArg), tc=fs.realpathSync(tcArg);
const repo=path.resolve(import.meta.dirname,'../../..'),core=path.resolve(repo,'../../../Testing/YMCC');
const source=path.join(repo,'native/virtual_target_return_cold_runtime.h');
const capture=path.join(tc,'build-environment.json'),manifest=path.join(tc,'toolchain-manifest.json');
const template=path.join(import.meta.dirname,'live-offer.cpp.in'),self=fileURLToPath(import.meta.url);
const within=(candidate,base)=>{const rel=path.relative(base,candidate);return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);};
assert(within(root,path.join(core,'Evidence'))&&!within(root,repo)&&!within(root,tc),'Output must be in core Evidence outside source and toolchain');
assert.equal(fs.realpathSync(path.dirname(root)).toLowerCase(),path.dirname(root).toLowerCase(),'Plain evidence parent required');
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
const key=p=>path.resolve(p).toLowerCase();
const inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS,deadline=inherited===undefined?Infinity:Number(inherited);
assert(inherited===undefined||(/^[1-9]\d*$/.test(inherited)&&Number.isSafeInteger(deadline)),'LIVE_OFFER_INVALID_DEADLINE');
function stageTimeout(cap,stage){
 const remaining=deadline-Date.now();
 assert(remaining>0,'LIVE_OFFER_DEADLINE_EXHAUSTED:'+stage);
 return Math.min(cap,remaining);
}
stageTimeout(1,'admission');
if(!worker){
 assert(stageTimeout(60000,'job-admission')>=1000,'LIVE_OFFER_INSUFFICIENT_JOB_BUDGET');
 fs.mkdirSync(root);
 const result=await runWithWallBudget([],{repoRoot:repo,coreRoot:core,budgetMs:stageTimeout(60000,'job-launch'),outDir:path.join(root,'guard'),command:{executable:process.execPath,args:[self,root,tc,'--worker'],sourceInputs:[source,template,self,capture,manifest],forwardCaseDeadline:true}});
 process.exitCode=result.exitCode;
}else{
 const {environment,tools}=read(capture),m=read(manifest),cl=tools['cl.exe'].paths[0];
 const link=tools['link.exe'].paths[0];
 for(const p of [cl,link])assert.equal(hash(p),m.tools.find(row=>row.original===p)?.sha256);
 const env={...environment};
 for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_)$/i.test(key))delete env[key];
 for(const key of ['INCLUDE','LIB'])env[key]=m.roots.filter(row=>row.category===key).map(row=>row.frozen).join(';');
 env.LIBPATH=env.LIB;
 const out=path.join(root,'out');fs.mkdirSync(out);env.TMP=env.TEMP=out;
 fs.writeFileSync(path.join(out,'production.inc'),extract(fs.readFileSync(source,'utf8'),'win5PsLiveReclaimAllowed').code+'\n',{flag:'wx'});
 fs.writeFileSync(path.join(out,'offer.inc'),extract(fs.readFileSync(source,'utf8'),'offerWin5PsLiveQuarantineReclaim').code+'\n',{flag:'wx'});
 fs.copyFileSync(template,path.join(out,'gate.cpp'),fs.constants.COPYFILE_EXCL);
 function run(executable,args,log){
  const timeoutMs=stageTimeout(20000,log),started=performance.now();
  const r=spawnSync(executable,args,{cwd:out,env,windowsHide:true,encoding:'utf8',timeout:timeoutMs});
  fs.writeFileSync(path.join(out,log+'.timing.json'),JSON.stringify({timeoutMs,elapsedMs:performance.now()-started,exit:r.status})+'\n',{flag:'wx'});
  fs.writeFileSync(path.join(out,log),(r.stdout??'')+(r.stderr??''),{flag:'wx'});
  assert.equal(r.status,0,`${log}: ${r.error?.message??'nonzero exit'}`);
  return r.stdout;
 }
 const local=['gate.cpp','production.inc','offer.inc'].map(name=>path.join(out,name));
 const generated=new Map(local.map(file=>[key(file),{sha256:hash(file)}]));
 const frozen=new Map(m.files.map(row=>[key(row.frozen),row]));
 function bind(file,allowed){
  const row=allowed.get(key(file));
  assert(row&&hash(file)===row.sha256,'Unbound or changed build input: '+file);
  return {path:file,sha256:row.sha256};
 }
 run(cl,['/nologo','/std:c++17','/O2','/MT','/c','/sourceDependencies','dependencies.json','gate.cpp','/Fogate.obj'],'compile.log');
 const {Data:deps}=read(path.join(out,'dependencies.json'));
 const inputs=[deps.Source,...deps.Includes].map(file=>bind(file,generated.has(key(file))?generated:frozen));
 for(const file of local)assert(inputs.some(row=>key(row.path)===key(file)),'Missing compiled source: '+file);
 const linker=run(link,['/nologo','/VERBOSE:LIB','/out:gate.exe','gate.obj'],'link.log');
 const libraries=[...new Set([...linker.matchAll(/([A-Za-z]:[\\/][^\r\n]*?\.lib)(?=[:\s(]|$)/gi)].map(match=>match[1].trim()))].map(file=>bind(file,frozen));
 assert(libraries.length>0,'No observed link libraries');
 fs.writeFileSync(path.join(out,'COMPILE-CLOSURE.json'),JSON.stringify({inputs,libraries,binarySha256:hash(path.join(out,'gate.exe'))},null,2)+'\n',{flag:'wx'});
 assert.match(run(path.join(out,'gate.exe'),[],'scenario.log'),/^checks=14 failures=0\r?\nchecks=12 failures=0\s*$/);
 for(const {path:file,sha256} of [...inputs,...libraries])assert.equal(hash(file),sha256,'Build input changed during run: '+file);
 fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify({checks:26,failures:0,sourceHash:hash(source),extractedHash:hash(path.join(out,'offer.inc')),scope:'Production offer and gate with controlled facts and recording submit; no worker or device calls.'},null,2)+'\n',{flag:'wx'});
}
