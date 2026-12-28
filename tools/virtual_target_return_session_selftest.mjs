import {pinReturnFiles,returnStoreHeaders} from './fixtures/virtual_return_replay.mjs';
import fs from 'node:fs';
import path from 'node:path';

import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2);
import {returnFileHash as sha,returnSourceHash,saveReturnLog,returnSourceCopier,runReturnReplay,prepareReturnReplay,pinReturnReplay,readReturnJson as json,saveReturnJson as save} from './fixtures/virtual_return_replay.mjs';
const transient=args[0]==='--workspace-msvc';
await runReturnReplay(repo,args,true,execute);
async function execute(spawnSync,confirmChildren,checkpoint){
assert((args.length===4||args.length===6&&args[4]==='--baseline-session'&&path.isAbsolute(args[5]))&&args[0]==='--out'&&args[2]==='--toolchain'&&path.isAbsolute(args[1])&&path.isAbsolute(args[3]),'Use --out ABS_FRESH_DIRECTORY --toolchain ABS_CAPTURED_TOOLCHAIN_DIRECTORY [--baseline-session ABS_PRE_FIX_HEADER]');
const baselineSession=args.length===6?path.resolve(args[5]):null;

const sourceFiles=['tools/fixtures/virtual_return_replay.mjs','native/virtual_target_return_record.h','native/virtual_target_return_store.h','native/virtual_target_return_session.h','tools/fixtures/virtual_target_return_session/fixture.cpp','tools/virtual_target_return_session_selftest.mjs','deps/json/json.hpp'];
const sourcePath=relative=>baselineSession&&relative==='native/virtual_target_return_session.h'?baselineSession:path.join(repo,relative);
const inputs=sourceFiles.map(relative=>({relative,path:sourcePath(relative),sha256:returnSourceHash(sourcePath(relative))}));
const {out,toolchain,cl,dump,env,byTool,inventory}=await prepareReturnReplay(repo,args,transient);
const copySource=returnSourceCopier(out);
save(out+'/SOURCES.json',{inputs,claimedScopeOnly:true});
const variants=baselineSession?[{name:'Release-before-fix',flags:['/O2'],expectedFailure:true,requiredCases:['lock/creation-crash-old-record','lock/creation-crash-missing']},{name:'Checked-before-fix',flags:['/Od','/RTC1'],expectedFailure:true,requiredCases:['lock/creation-crash-old-record','lock/creation-crash-missing']}]:[{name:'Release',flags:['/O2']},{name:'Checked',flags:['/Od','/RTC1']},
{name:'negative-owner-shared',flags:['/O2'],file:'virtual_target_return_session.h',before:'ownerShareMode=0;',after:'ownerShareMode=FILE_SHARE_READ|FILE_SHARE_WRITE|FILE_SHARE_DELETE;',expectedFailure:true,requiredCase:'lock/other-process-writer-blocked'},
{name:'negative-publish-on-failure',flags:['/O2'],file:'virtual_target_return_session.h',before:'if(!saved.committed())return setError',after:'if(!saved.committed())record_=candidate;\n        if(!saved.committed())return setError',expectedFailure:true,requiredCase:'store-fault/flush-preserves-old'},
{name:'negative-repeat-noop-write',flags:['/O2'],file:'virtual_target_return_session.h',before:'if(candidate.revision==record_->revision)return clearError();',after:'if(false&&candidate.revision==record_->revision)return clearError();',expectedFailure:true,requiredCase:'store/idempotent-no-writes'},
{name:'negative-nonempty-owner',flags:['/O2'],file:'virtual_target_return_session.h',before:'if(before.nFileSizeHigh||before.nFileSizeLow!=0)',after:'if(false&&(before.nFileSizeHigh||before.nFileSizeLow!=0))',expectedFailure:true,requiredCase:'owner/unknown-existing-content'}];
const results=[];
const shared=returnStoreHeaders(out,transient,copySource,inputs,variants,'session');
try{for(const variant of variants){
 const dir=out+'/'+variant.name;fs.mkdirSync(dir+'/files',{recursive:true});const generated=shared.stage(dir);
 const retireFiles=transient?pinReturnFiles(dir,checkpoint,'session'):null;
 if(variant.file){const file=dir+'/'+variant.file,text=fs.readFileSync(file,'utf8');assert.equal(text.split(variant.before).length,2,'precise semantic fault anchor');fs.writeFileSync(file,text.replace(variant.before,variant.after));generated.find(g=>path.resolve(g.path)===path.resolve(file)).sha256=sha(file);}
 save(dir+'/GENERATED.json',{generated,mutation:variant.expectedFailure?variant:null});
 const exe=dir+'/SessionFixture.exe',command=['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/W4','/DUNICODE','/D_UNICODE',...variant.flags,'/sourceDependencies',dir+'/dependencies.json',dir+'/fixture.cpp','/I'+dir,...shared.includes,'/Fo'+dir+'/fixture.obj','/Fe'+exe,...(transient?['/link','/VERBOSE:LIB']:[])];
 const built=spawnSync(cl,command,{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:16*1024*1024});saveReturnLog(dir+'/build.log',(built.stdout??'')+(built.stderr??''));save(dir+'/COMMAND.json',{executable:cl,arguments:command,exit:built.status,error:built.error?.message});assert.equal(built.status,0,'actual compilation failed: '+dir+'/build.log');
 const byGenerated=new Map(generated.map(f=>[path.resolve(f.path).toLowerCase(),f]));const dependency=json(dir+'/dependencies.json');
 const actualInputs=[dependency.Data.Source,...dependency.Data.Includes].map(file=>{const key=path.resolve(file).toLowerCase(),bound=byGenerated.get(key)??byTool.get(key);assert(bound&&sha(file)===bound.sha256,'unbound/changed actual compiler input: '+file);return {path:file,sha256:bound.sha256,scope:byGenerated.has(key)?'actual frozen source':transient?'workspace SDK prebound':'captured toolchain'};});
 shared.verify(actualInputs,byGenerated);
 const imports=spawnSync(dump,['/imports',exe],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:10000});saveReturnLog(dir+'/imports.log',imports.stdout+imports.stderr);assert.equal(imports.status,0);const dlls=[...new Set([...imports.stdout.matchAll(/^\s+([A-Za-z0-9_.-]+\.dll)\s*$/gm)].map(m=>m[1].toLowerCase()))];assert.deepEqual(dlls,['kernel32.dll'],'fixture statically imports no device/SDK libraries');
 save(dir+'/COMPILE-CLOSURE.json',{inputs:actualInputs,unbound:[],compiler:cl,compilerSha256:sha(cl),binarySha256:sha(exe),staticImportedDlls:dlls,scope:'Static imports and exact compiler inputs; runtime CRT module loading is not traced.'});
 const linked=transient?await pinReturnReplay(dir,exe,built,inventory,true):null;
 const ran=spawnSync(exe,baselineSession?['--owner-create-crash-tests',dir+'/files',dir+'/RESULT.json']:[dir+'/files',dir+'/RESULT.json'],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:45000},true);saveReturnLog(dir+'/run.log',(ran.stdout??'')+(ran.stderr??''));assert(fs.existsSync(dir+'/RESULT.json'),'fixture ended without a terminal report');const result=json(dir+'/RESULT.json');
 assert(Number.isInteger(ran.pid)&&ran.pid>0&&result.fixturePid===ran.pid,'session receipt belongs to another process');
 confirmChildren(result);
 assert(result.terminalRows.every(row=>!row.forcedCleanup),'unexpected cleanup termination');
 assert.equal(result.terminalRows.filter(row=>row.exitCode===83).length,result.abnormallyTerminatedOwnedFixtureProcesses,'owned crash receipts');
 assert(!result.failures.some(f=>f.assertion.startsWith('scenario exception:')),'fixture exceptions do not count as semantic detection');
 if(variant.expectedFailure){assert.equal(ran.status,1,'semantic fault must fail assertions, not compile or crash');for(const required of variant.requiredCases??[variant.requiredCase])assert(result.failures.some(f=>f.case===required),'fault must trip intended scenario: '+required);}
 else{assert.equal(ran.status,0,'actual fixture assertions failed: '+dir+'/RESULT.json');assert(result.pass);assert(result.realMultiProcessLock&&result.ownedFixtureProcesses>=13&&result.abnormallyTerminatedOwnedFixtureProcesses===3,'actual own-child exclusion and abnormal-exit lock release');assert(result.childRuns.every(c=>c.pass),'all independent child session probes passed');}
 const receipt={variant:variant.name,passed:!variant.expectedFailure?result.pass:undefined,expectedSemanticFailure:!!variant.expectedFailure,caseCount:result.caseCount,assertions:result.assertions,failures:result.failures.length,compilerInputs:actualInputs.length,binarySha256:sha(exe),result:dir+'/RESULT.json',realMultiProcessLock:!variant.expectedFailure,ownedFixtureProcesses:result.ownedFixtureProcesses,terminalFixtureProcesses:result.terminalFixtureProcesses,abnormallyTerminatedOwnedFixtureProcesses:result.abnormallyTerminatedOwnedFixtureProcesses};results.push(receipt);console.log(JSON.stringify(receipt));
 if(linked){
  const retired=retireFiles();
  console.log(JSON.stringify({sessionDataRetired:retired,variant:variant.name}));
  linked.retire(false);
 }
 }
 if(transient){inventory.verify();shared.finish();}
 const drift=inputs.filter(b=>sha(b.path)!==b.sha256);assert.equal(drift.length,0,'claimed source changed during tests');save(out+'/RESULT.json',{pass:true,results,inputs,toolchain:transient?{path:toolchain,mode:'workspace-prebound',files:byTool.size}:{path:toolchain,manifestSha256:sha(toolchain+'/toolchain-manifest.json')},sourceDrift:drift,baselineSession,expectedPreFixCrashFailures:!!baselineSession,realPrivateFileIo:true,physicalDevicesOpened:false,productOrHostLaunched:false,runtimeIntegrated:false});
}catch(error){save(out+'/FAILED.json',{pass:false,error:error.stack,results,inputs});throw error;}

}
