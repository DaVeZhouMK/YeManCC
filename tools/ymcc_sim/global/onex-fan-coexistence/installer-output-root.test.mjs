import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {randomUUID,createHash} from 'node:crypto';import {spawnSync} from 'node:child_process';import test,{after} from 'node:test';import assert from 'node:assert/strict';import {runInstallerProof} from './installer-proof.mjs';
import {createFixtureCaseScratch,displayOwnerDirectory,fixturePowerShellJobEnvironment} from '../../../boot_modes_fixture/harness.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),repo=path.resolve(here,'../../../..'),fixture=path.join(here,'InstallerCases.ps1'),source=path.join(repo,'PowerControl/fan-host/install-fan-host-payload.ps1'),engine=path.join(process.env.SystemRoot??'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),kind='ymcc-original-fan-parent-build-handoff',rows=[];
const legacyRoots=[6,7].map(levels=>path.resolve(here,'../'.repeat(levels),'Build'));
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex'),fixtureBefore=hash(fixture),sourceBefore=hash(source);
const json=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n',{flag:'wx'}),read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
function contains(root,dir){const rel=path.relative(root,dir);return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);}
function retainedEvidenceRoot(value){
 const out=displayOwnerDirectory(value);
 assert(![repo,...legacyRoots].some(root=>contains(root,out)||contains(out,root)),'Evidence directory must be separate from source and legacy Build roots');
 return out;
}
const requested=process.env.YMCC_SIM_TEST_EVIDENCE_ROOT;
const scratch=requested===undefined?createFixtureCaseScratch(simulationCorePath('Workspace')):null;
const base=scratch?scratch.root:retainedEvidenceRoot(requested);
if(!scratch){
 assert(!fs.lstatSync(base,{throwIfNoEntry:false}),'Fresh test evidence directory required');
 fs.mkdirSync(base);
}
function records(name,mutate=()=>{},labelRoot=null){const root=path.join(base,name);fs.mkdirSync(root);const bound=labelRoot??root,ownerPath=path.join(bound,'.ymcc-parent-build-owner.json'),manifestPath=path.join(bound,'PARENT-BUILD-PREPARED.json'),executionPath=path.join(bound,'.ymcc-parent-execution.json'),id=randomUUID(),owner={schemaVersion:1,kind,ownerId:id,repoRoot:repo,evidenceDir:bound},manifest={schemaVersion:1,kind,repoRoot:repo,evidenceDir:bound,owner:{path:ownerPath,sha256:''},sourcePins:[{path:fixture,sha256:fixtureBefore}],scope:'Synthetic path-admission fixture only; no compiler or full parent evidence'},execution={schemaVersion:1,kind,ownerId:id,prepared:{path:manifestPath,sha256:''},startedAt:new Date().toISOString(),state:'running',pid:process.pid};mutate({root:bound,owner,manifest,execution});json(path.join(root,path.basename(ownerPath)),owner);manifest.owner.sha256=hash(path.join(root,path.basename(ownerPath)));json(path.join(root,path.basename(manifestPath)),manifest);execution.prepared.sha256=hash(path.join(root,path.basename(manifestPath)));json(path.join(root,path.basename(executionPath)),execution);return{root,bound,output:path.join(bound,'installer-admission','positive'),owner,manifest,execution};}
function runChild(exe,args,timeout){return spawnSync(exe,args,{env:fixturePowerShellJobEnvironment(base),cwd:repo,shell:false,windowsHide:true,encoding:'utf8',timeout,maxBuffer:3*1024*1024});}
function invoke(output,installer=source){return runChild(engine,['-NoProfile','-ExecutionPolicy','Bypass','-File',fixture,'-InstallerSource',installer,'-OutputDirectory',output],30000);}
function reject(name,mutate=()=>{},alter=f=>f.output){test(name,()=>{const f=records(name,mutate),output=alter(f),r=invoke(output);assert(!r.error&&!r.signal);assert.notEqual(r.status,0);assert.match(r.stdout+r.stderr,/Installer fixture output/);assert(!fs.existsSync(output),'Admission rejection must precede output creation');rows.push({id:name,passed:true,exitCode:r.status,output,outputCreated:false});});}
test('original installer trio in owned G evidence',()=>{const f=records('original-trio');const proof=runInstallerProof({repo,out:f.root,run:(exe,args,log,timeout,expected=0)=>{const r=runChild(exe,args,timeout);fs.writeFileSync(path.join(f.root,log),(r.stdout??'')+'\n'+(r.stderr??'')+'\n'+(r.error?.message??''));assert(!r.error&&!r.signal);assert.equal(r.status,expected,r.stdout+r.stderr);}});assert.equal(proof.proof.status,'PASS');assert.deepEqual(proof.proof.executions.map(r=>r.failedCount),[0,1,1]);for(const r of proof.proof.executions){const actual=read(r.resultPath);assert.equal(actual.caseCount,9);assert.equal(actual.outputRootAdmission.kind,'owned-parent');assert.equal(actual.fullInstallerExecuted,false);assert.equal(actual.deploymentPerformed,false);}rows.push({id:'original-installer-trio',passed:true,casesEach:9,expectedFailureCounts:[0,1,1],proof:path.join(f.root,'installer-admission','proof.json'),fullInstallerExecuted:false});});
reject('owner id mismatch',({execution})=>execution.ownerId=randomUUID());
reject('wrong repository',({owner,manifest})=>{owner.repoRoot=repo+'-lookalike';manifest.repoRoot=repo+'-lookalike';});
reject('wrong manifest path',({execution})=>execution.prepared.path=path.join(base,'elsewhere','PARENT-BUILD-PREPARED.json'));
reject('wrong fixture hash',({manifest})=>manifest.sourcePins[0].sha256='0'.repeat(64));
reject('dead owner process',({execution})=>execution.pid=2147483647);
reject('terminal parent receipt',()=>{},f=>{json(path.join(f.root,'PARENT-BUILD-EXECUTION.json'),{state:'terminal'});return f.output;});
reject('owner marker tampered after binding',()=>{},f=>{fs.appendFileSync(path.join(f.root,'.ymcc-parent-build-owner.json'),' ');return f.output;});
reject('manifest tampered after binding',()=>{},f=>{fs.appendFileSync(path.join(f.root,'PARENT-BUILD-PREPARED.json'),' ');return f.output;});
reject('unknown installer mode',()=>{},f=>path.join(f.root,'installer-admission','other'));
reject('prefix lookalike stage',()=>{},f=>path.join(f.root,'installer-admission-lookalike','positive'));
test('unowned directory rejected',()=>{const output=path.join(base,'unowned','installer-admission','positive'),r=invoke(output);assert(!r.error&&!r.signal);assert.notEqual(r.status,0);assert.match(r.stdout+r.stderr,/Installer fixture output/);assert(!fs.existsSync(output));rows.push({id:'unowned-directory',passed:true,exitCode:r.status,outputCreated:false});});
test('junction output rejected before creation',()=>{
 const link=path.join(base,'junction-link'),f=records('junction-target',()=>{},link);
 displayOwnerDirectory(base);fs.symlinkSync(f.root,link,'junction');
 const id=fs.lstatSync(link,{bigint:true}),reference=fs.readlinkSync(link);
 try{
  const r=invoke(f.output);assert(!r.error&&!r.signal);assert.notEqual(r.status,0);assert.match(r.stdout+r.stderr,/reparse point/);assert(!fs.existsSync(path.join(f.root,'installer-admission','positive')));rows.push({id:'junction-output',passed:true,exitCode:r.status,outputCreated:false});
 }finally{
  displayOwnerDirectory(base);const current=fs.lstatSync(link,{bigint:true});
  assert(current.isSymbolicLink()&&current.dev===id.dev&&current.ino===id.ino&&current.birthtimeNs===id.birthtimeNs&&fs.readlinkSync(link)===reference);
  fs.unlinkSync(link);assert(fs.existsSync(f.root));
 }
});
test('legacy Build output stays accepted',()=>{
 const legacy=createFixtureCaseScratch(legacyRoots[0]),output=path.join(legacy.root,'positive');
 try{
  const r=invoke(output);assert(!r.error&&!r.signal);assert.equal(r.status,0,r.stdout+r.stderr);
  const result=path.join(output,'result.json'),report=read(result);
  assert.equal(report.caseCount,9);assert.equal(report.status,'PASS');assert.equal(report.outputRootAdmission.kind,'legacy-build');
  // Preserve the original receipt only when the caller explicitly requested evidence.
  const retainedResultPath=scratch?null:path.join(base,'legacy-build-result.json');
  if(retainedResultPath)fs.copyFileSync(result,retainedResultPath,fs.constants.COPYFILE_EXCL);
  rows.push({id:'legacy-build',passed:true,cases:9,output,retainedResultPath,resultSha256:hash(result)});
 }finally{legacy.remove();}
});
after(()=>{
 try{
  assert.equal(hash(fixture),fixtureBefore);assert.equal(hash(source),sourceBefore);
  if(!scratch){
   const allPassed=rows.length===14;
   json(path.join(base,'RESULTS.json'),{schemaVersion:1,status:allPassed?'PASS_INSTALLER_OUTPUT_ROOT_AND_ORIGINAL_AST_CONSUMER_CONTROLS':'INCOMPLETE_INSTALLER_OUTPUT_ROOT_CONTROLS',fixture:{path:fixture,sha256:fixtureBefore},installerSource:{path:source,sha256:sourceBefore},evidenceRoot:base,rows,total:rows.length,allPassed,sourceUnchangedDuringRun:true,fullParentExecuted:false,fullInstallerExecuted:false,deviceOperations:false,installedApplicationMutated:false});
  }
 }finally{scratch?.remove();}
});
