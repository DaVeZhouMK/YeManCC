import {pinReturnFiles,returnStoreHeaders} from './fixtures/virtual_return_replay.mjs';
import fs from 'node:fs';
import path from 'node:path';

import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2);
import {returnFileHash as sha,returnSourceHash,saveReturnLog,returnSourceCopier,recordReceiptVerifier,verifyRecordBeforeReader,verifyRecordChild,runReturnReplay,prepareReturnReplay,pinReturnReplay,readReturnJson as json,saveReturnJson as save} from './fixtures/virtual_return_replay.mjs';
const transient=args[0]==='--workspace-msvc';
await runReturnReplay(repo,args,false,execute);
async function execute(spawnSync,descendants,checkpoint){
const storm=args.length===5&&args[4]==='--storm';
assert((args.length===4||storm)&&args[0]==='--out'&&args[2]==='--toolchain'&&path.isAbsolute(args[1])&&path.isAbsolute(args[3]),'Use --out ABS_FRESH_DIRECTORY --toolchain ABS_CAPTURED_TOOLCHAIN_DIRECTORY');

const sourceFiles=['tools/fixtures/virtual_return_replay.mjs','native/virtual_target_return_record.h','native/virtual_target_return_store.h','native/virtual_target_return_session.h','native/external_controller_priority_ledger.h','tools/fixtures/virtual_target_return_record/fixture.cpp','tools/virtual_target_return_record_selftest.mjs','deps/json/json.hpp'];
const inputs=sourceFiles.map(relative=>({relative,path:path.join(repo,relative),sha256:returnSourceHash(path.join(repo,relative))}));
const {out,toolchain,cl,dump,env,byTool,inventory}=await prepareReturnReplay(repo,args,transient);
const copySource=returnSourceCopier(out);
save(out+'/SOURCES.json',{inputs,claimedScopeOnly:true});
const variants=[{name:'Release',flags:['/O2']},{name:'Checked',flags:['/Od','/RTC1']},
{name:'negative-stale-revision',flags:['/O2'],file:'virtual_target_return_record.h',before:'r.revision==expected||',after:'true||',expectedFailure:true,requiredCase:'consume/exact-origin-revision'},
{name:'negative-duplicate-keys',flags:['/O2'],file:'virtual_target_return_record.h',before:'if(duplicate||depthInvalid||',after:'if(depthInvalid||',expectedFailure:true,requiredCase:'decode/duplicate-nested-origin'},
{name:'negative-ignore-flush',flags:['/O2'],file:'virtual_target_return_store.h',before:'if(!FlushFileBuffers(h.value))return fail',after:'if(false && !FlushFileBuffers(h.value))return fail',expectedFailure:true,requiredCase:'IO/failure-flush'}];
const verifyReceipt=recordReceiptVerifier(storm);
const results=[],started=performance.now();
const shared=returnStoreHeaders(out,transient,copySource,inputs,variants,'record');
try{for(const variant of variants){
 const dir=out+'/'+variant.name;fs.mkdirSync(dir+'/files',{recursive:true});const generated=shared.stage(dir);
 const retireFiles=transient?pinReturnFiles(dir,checkpoint,'record'):null;
 if(variant.file){const file=dir+'/'+variant.file,text=fs.readFileSync(file,'utf8');assert.equal(text.split(variant.before).length,2,'precise semantic fault anchor');fs.writeFileSync(file,text.replace(variant.before,variant.after));generated.find(g=>path.resolve(g.path)===path.resolve(file)).sha256=sha(file);}
 save(dir+'/GENERATED.json',{generated,mutation:variant.expectedFailure?variant:null});
 const exe=dir+'/RecordFixture.exe',command=['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/W4','/DUNICODE','/D_UNICODE',...variant.flags,'/sourceDependencies',dir+'/dependencies.json',dir+'/fixture.cpp','/I'+dir,...shared.includes,'/Fo'+dir+'/fixture.obj','/Fe'+exe,...(transient?['/link','/VERBOSE:LIB']:[])];
 const buildStarted=performance.now(),built=spawnSync(cl,command,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:16*1024*1024});saveReturnLog(dir+'/build.log',(built.stdout??'')+(built.stderr??''));save(dir+'/COMMAND.json',{executable:cl,arguments:command,exit:built.status,error:built.error?.message});assert.equal(built.status,0,'actual compilation failed: '+dir+'/build.log');const buildMs=performance.now()-buildStarted;
 const byGenerated=new Map(generated.map(f=>[path.resolve(f.path).toLowerCase(),f]));const dependency=json(dir+'/dependencies.json');
 const actualInputs=[dependency.Data.Source,...dependency.Data.Includes].map(file=>{const key=path.resolve(file).toLowerCase(),bound=byGenerated.get(key)??byTool.get(key);assert(bound&&sha(file)===bound.sha256,'unbound/changed actual compiler input: '+file);return {path:file,sha256:bound.sha256,scope:byGenerated.has(key)?'actual frozen source':transient?'workspace SDK prebound':'captured toolchain'};});
 shared.verify(actualInputs,byGenerated);
 const importsStarted=performance.now(),imports=spawnSync(dump,['/imports',exe],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:10000});saveReturnLog(dir+'/imports.log',imports.stdout+imports.stderr);assert.equal(imports.status,0);const dlls=[...new Set([...imports.stdout.matchAll(/^\s+([A-Za-z0-9_.-]+\.dll)\s*$/gm)].map(m=>m[1].toLowerCase()))];assert.deepEqual(dlls,['kernel32.dll'],'fixture statically imports no device/SDK libraries');
 const importsMs=performance.now()-importsStarted;
 save(dir+'/COMPILE-CLOSURE.json',{inputs:actualInputs,unbound:[],compiler:cl,compilerSha256:sha(cl),binarySha256:sha(exe),staticImportedDlls:dlls,scope:'Static imports and exact compiler inputs; runtime CRT module loading is not traced.'});
 const linked=transient?await pinReturnReplay(dir,exe,built,inventory,false):null;
 const runArgs=[dir+'/files',dir+'/RESULT.json',...(variant.expectedFailure?['--case',variant.requiredCase]:storm?['--storm']:[])];
 const runStarted=performance.now(),ran=spawnSync(exe,runArgs,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:20000});saveReturnLog(dir+'/run.log',(ran.stdout??'')+(ran.stderr??''));assert(fs.existsSync(dir+'/RESULT.json'),'fixture ended without a terminal report');const result=json(dir+'/RESULT.json'),runMs=performance.now()-runStarted;let childMs=0;
 verifyRecordBeforeReader(verifyReceipt,result,variant.requiredCase,ran,retireFiles);
 if(variant.expectedFailure){assert.equal(ran.status,1,'semantic fault must fail assertions, not compile or crash');assert(result.failures.some(f=>f.case===variant.requiredCase),'fault must trip intended original assertions');}
 else{assert.equal(ran.status,0,'actual fixture assertions failed: '+dir+'/RESULT.json');assert(result.pass);if(!storm){
  const childStarted=performance.now();
  let stage='pin';
  try{
   const files=['cross-process.json','target-witness-cross-process.json','native-owned-set-cross-process.json']
    .map(name=>path.join(dir,'files',name));
   const pins=files.map(returnSourceHash);
   const options={cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:10000};
   stage='launch';
   const child=spawnSync(exe,['--child-read',files[0]],options);
   stage='receipt';
   saveReturnLog(dir+'/cross-process.log',child.stdout+child.stderr);
   const report=JSON.parse(child.stdout);
   assert.equal(child.status,0,'read failed: '+JSON.stringify(report.loads).slice(0,300));
   verifyRecordChild(report,child.pid);
   save(dir+'/CROSS-PROCESS.json',report);
   childMs=performance.now()-childStarted;
   if(transient){
    stage='missing-ledger control';
    const missing=path.join(dir,'files','missing-child-ledger.json');
    assert(!fs.existsSync(missing));
    const denied=spawnSync(exe,['--child-read',missing],options);
    const invalid=JSON.parse(denied.stdout);
    assert.equal(denied.status,1);
    assert.equal(invalid.readerPid,denied.pid);
    assert.equal(invalid.pass,false);
    assert.deepEqual(invalid.loads,[{state:'missing',error:2,matched:false},...report.loads.slice(1)]);
    assert(!fs.existsSync(missing),'child repaired an absent record');
   }
   stage='read-only check';
   assert.deepEqual(files.map(returnSourceHash),pins);
  }catch(error){
   const reason='record '+variant.name+' independent reader '+stage+': '+error.message.slice(0,400);
   console.error(reason);
   throw Error(reason,{cause:error});
  }
 }}
 const receipt={variant:variant.name,buildMs,importsMs,runMs,childMs,passed:!variant.expectedFailure?result.pass:undefined,expectedSemanticFailure:!!variant.expectedFailure,caseCount:result.caseCount,assertions:result.assertions,failures:result.failures.length,compilerInputs:actualInputs.length,binarySha256:sha(exe),result:dir+'/RESULT.json',crossProcessRead:!variant.expectedFailure&&!storm,scope:storm?'journal-storm':'original-normal',runArguments:runArgs};results.push(receipt);console.log(JSON.stringify(receipt));
 if(linked){
  console.log(JSON.stringify({recordDataRetired:retireFiles(),variant:variant.name}));
  linked.retire(false);
 }
 }
 if(transient){inventory.verify();shared.finish();}
 const drift=inputs.filter(b=>sha(b.path)!==b.sha256);assert.equal(drift.length,0,'claimed source changed during tests');save(out+'/RESULT.json',{pass:true,elapsedMs:performance.now()-started,results,inputs,toolchain:transient?{path:toolchain,mode:'workspace-prebound',files:byTool.size}:{path:toolchain,manifestSha256:sha(toolchain+'/toolchain-manifest.json')},sourceDrift:drift,realPrivateFileIo:true,physicalDevicesOpened:false,productOrHostLaunched:false,runtimeIntegrated:false,scope:storm?'target return Session/store and external debt journal isolated storm':'original record suite',storm});
}catch(error){save(out+'/FAILED.json',{pass:false,elapsedMs:performance.now()-started,error:error.stack,results,inputs});throw error;}

}
