import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import{fileURLToPath}from'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),args=process.argv.slice(2);
import {returnProjectionSource,returnSourceHash,runReturnReplay,prepareReturnReplay,returnSourceCopier,returnFileHash as hash,readReturnJson as read,saveReturnJson as save,saveReturnLog} from './fixtures/virtual_return_replay.mjs';
import {pinReturnExportBuild} from './fixtures/baseline_build_storage.mjs';
const transient=args.length===1&&args[0]==='--workspace-export-replay';
const preview=args.length===1&&args[0]==='--check-projection';
if(preview)assert(!process.env.YMCC_SIM_MANAGED_RUN,'Standalone projection only');
assert(preview||transient||args.length===4&&args[0]==='--out'&&args[2]==='--toolchain'&&path.isAbsolute(args[1])&&path.isAbsolute(args[3]),'Use --workspace-export-replay or --out ABS_FRESH_PRIVATE --toolchain ABS_CAPTURED_TOOLCHAIN');
if(transient)args[0]='--workspace-msvc';
function project(){
const source=returnProjectionSource(path.join(repo,'native/main.cpp')),main=source.text;
const begin=main.indexOf('        auto addFile = [&](const std::wstring& path) {'),end=main.indexOf('        auto addRotated =',begin);
assert(begin>=0&&end>begin&&main.lastIndexOf('        auto addFile = [&](const std::wstring& path) {')===begin);
const actualAdd=main.slice(begin,end);
const calls=['addFile(dataDir + L"\\\\controller-return\\\\target-return.json");','addFile(dataDir + L"\\\\controller-return\\\\hidhide-cli-writer.json");','addFile(dataDir + L"\\\\controller-return\\\\native-refresh-writer.json");'];
const collectorLines=main.split(/\r?\n/).map(line=>line.trim()).filter(line=>
 line.startsWith('addFile(dataDir')&&line.includes('controller-return'));
assert.deepEqual(collectorLines,calls,'all historical return files must be exercised');
for(const call of calls)assert.equal(main.split(call).length,2,'exact existing-file collector call');
const a=main.indexOf(calls[0]),z=main.indexOf(calls[2])+calls[2].length,selection=main.slice(a,z);
assert.equal(selection.trim().split(/\r?\n/).map(x=>x.trim()).join('\n'),calls.join('\n'),'unconditional exact historical file selection only');
assert(main.includes('const std::wstring dataDir = yemancc_data_dir();')&&main.includes('virtualReturnEvidence=target-return.json;hidhide-cli-writer.json;native-refresh-writer.json;existingHistoricalBytesOnly=true;noRepairOrDeviceQuery=true;notCurrentInputProof=true'));
const inputs=['native/main.cpp','native/log_export_evidence.h','native/buffered_domain_log.h','native/log_jsonl_boundary.h','native/diagnostic_log_epoch.h','deps/json/json.hpp','tools/fixtures/virtual_return_export/fixture.cpp','tools/virtual_return_export_selftest.mjs'].map(relative=>({relative,path:path.join(repo,relative),sha256:relative==='native/main.cpp'?source.sha256:returnSourceHash(path.join(repo,relative))}));
const bytes=Buffer.byteLength(actualAdd)+Buffer.byteLength(selection);
assert(bytes>0&&bytes<=64*1024,'Export projection size limit');
return {actualAdd,selection,inputs,bytes};
}
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
if(preview){
 const {bytes,inputs}=project();
 console.log(JSON.stringify({mode:'source-only',nativeExecuted:false,projectedBytes:bytes,inputs:inputs.length}));
}else await runReturnReplay(repo,args,true,async spawnSync=>{
const {actualAdd,selection,inputs}=project();
const {out,cl,env,byTool,inventory}=await prepareReturnReplay(repo,args,transient);
const copy=returnSourceCopier(out);
for(const i of inputs){
 // Only the two generated fragments enter the translation unit. Captured
 // evidence still retains the complete main source and the runner itself.
 if(transient&&['native/main.cpp','tools/virtual_return_export_selftest.mjs'].includes(i.relative)){
  assert.equal(returnSourceHash(i.path),i.sha256);
  i.snapshot=null;
  continue;
 }
 i.snapshot=path.join(out,path.basename(i.path));
 copy(i.path,i.snapshot,i.sha256);
}
for(const [leaf,text] of [['actual-add-file.inc',actualAdd],['actual-return-files.inc',selection]]){
 const file=path.join(out,leaf);
 fs.writeFileSync(file,text,{flag:'wx'});
 assert.equal(hash(file),sha(text));
}
const generated=[...['buffered_domain_log.h','log_jsonl_boundary.h','diagnostic_log_epoch.h','fixture.cpp','log_export_evidence.h','json.hpp','actual-add-file.inc','actual-return-files.inc'].map(name=>({path:path.join(out,name),sha256:hash(path.join(out,name))}))];
const exe=out+'/ExportFixture.exe',command=['/nologo','/std:c++20','/utf-8','/EHsc','/MT','/O2','/DUNICODE','/D_UNICODE','/sourceDependencies',out+'/dependencies.json',out+'/fixture.cpp','/I'+out,'/Fo'+out+'/fixture.obj','/Fe'+exe,...(transient?['/link','/VERBOSE:LIB']:[])];
const build=spawnSync(cl,command,{cwd:out,env,encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:8*1024*1024});saveReturnLog(out+'/build.log',(build.stdout??'')+(build.stderr??''));save(out+'/COMMAND.json',{executable:cl,arguments:command,exit:build.status});assert.equal(build.status,0,'actual collector fixture compile failed; retain build.log');
const byGenerated=new Map(generated.map(x=>[path.resolve(x.path).toLowerCase(),x])),dep=read(out+'/dependencies.json');const compilerInputs=[dep.Data.Source,...dep.Data.Includes].map(file=>{const key=path.resolve(file).toLowerCase(),binding=byGenerated.get(key)??byTool.get(key);assert(binding&&hash(file)===binding.sha256,'actual compiler identity '+file);return{path:file,sha256:hash(file)};});save(out+'/COMPILE-CLOSURE.json',{compilerInputs,generated});
const binary=hash(exe);
let linked;
if(transient){
 const libs=new Set([...((build.stdout??'')+'\n'+(build.stderr??'')).matchAll(/([A-Za-z]:[\\/][^\r\n]*?\.lib)(?=[:\s(]|$)/gi)].map(m=>m[1].trim()));
 assert(libs.size,'Missing link evidence');
 for(const file of libs)assert.equal(inventory.hash(file),byTool.get(path.resolve(file).toLowerCase())?.sha256);
 linked=pinReturnExportBuild(out);
 assert.equal(linked.executableSha256,binary);
 linked.releaseObject();
}
const run=spawnSync(exe,[out+'/private-files'],{cwd:out,env,encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:2*1024*1024});saveReturnLog(out+'/stderr.log',run.stderr??'');const result=JSON.parse(run.stdout??'{}');save(out+'/stdout.json',result);assert.equal(run.status,0,'actual collected files assertions failed');
assert.equal(hash(exe),binary);
assert.equal(result.status,'PASS');assert.equal(result.failures,0);
assert.equal(result.checkCount,23);assert.equal(result.checks.length,result.checkCount);
assert(result.checks.every(c=>c.passed===true)&&result.deviceCalls===0&&result.zipExporterOrLifecycleExecuted===false);
const masks=result.checks.filter(c=>c.assertion.startsWith('return availability mask '));
assert.deepEqual(masks.map(c=>c.assertion).sort(),Array.from({length:8},(_,i)=>'return availability mask '+i));
assert.equal(result.checks.at(-1).assertion,'directory collision excluded without repair');
if(transient)inventory.verify();
const drift=inputs.filter(x=>returnSourceHash(x.path)!==x.sha256||(x.snapshot!==null&&hash(x.snapshot)!==x.sha256)).map(x=>x.relative);assert.equal(drift.length,0);
const receipt={toolchainMode:transient?"workspace":"captured",status:result.status,recordedAt:new Date().toISOString(),checks:result.checkCount,inputs,actualSnippetHashes:{addFile:sha(actualAdd),selection:sha(selection)},compilerInputs:compilerInputs.length,executable:{path:exe,sha256:hash(exe)},fixtureResult:{path:out+'/stdout.json',sha256:hash(out+'/stdout.json')},sourceDrift:drift,actualCollectionAndExistingStagedInspector:true,fullExporterOrProductExecuted:false,deviceExecuted:false};save(out+'/RESULT.json',receipt);console.log(JSON.stringify(receipt));
if(linked){
 assert(!fs.existsSync(path.join(out,'main.cpp'))&&!fs.existsSync(path.join(out,'virtual_return_export_selftest.mjs')));
 linked.retire(false);
}
});
