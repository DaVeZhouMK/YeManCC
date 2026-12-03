import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {getControllerCoordinatorLifecycleAdapters,CURRENT29_LIFECYCLE_DECLARATION_ENV,FROZEN29_LIFECYCLE_DECLARATION_ENV,FROZEN29_LIFECYCLE_DECLARATION_SHA_ENV,FROZEN29_LIFECYCLE_MANIFEST_SHA_ENV} from './adapter.mjs';
import {frozen29LifecycleRegistration,frozen29ManagedCaptureOrigin,observeRegisteredFrozen29Lifecycle} from './frozen29.mjs';
import {TERMINAL_SHARED_INPUT_POWER_MANAGED_CONTRACT} from '../controller-coordinator-pipe/r3-managed-input-contract.mjs';
import {hash} from 'node:crypto';
import {currentLifecycleModePlan,currentLifecyclePreparedRegistration} from '../controller-coordinator-pipe/r3-current-run.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';
import {executeAdapter,verdictFor} from '../runner.mjs';

const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..');
const prefix='ymcc-coordinator-prerequisite-';

test('frozen Terminal29 declaration rejects foreign fixture roots and missing hashes',()=>{
 const foreign=path.join(repo,'outside-workspace.json'), pin='1'.repeat(64);
 assert.throws(()=>frozen29LifecycleRegistration(path.dirname(repo),foreign,pin,pin),/trusted fixture primary/);
 assert.throws(()=>frozen29LifecycleRegistration(repo,foreign,pin,'bad'),/declaration and capture hashes required/);
 assert.throws(()=>frozen29LifecycleRegistration(repo,foreign,pin,pin),/within candidate owner required/);
});

test('frozen Terminal29 configuration never falls through to the current or legacy route',()=>{
 const keys=[CURRENT29_LIFECYCLE_DECLARATION_ENV,FROZEN29_LIFECYCLE_DECLARATION_ENV,FROZEN29_LIFECYCLE_DECLARATION_SHA_ENV,FROZEN29_LIFECYCLE_MANIFEST_SHA_ENV];
 const previous=keys.map(key=>process.env[key]);
 try{
  for(const key of keys)delete process.env[key];
  process.env[keys[1]]=path.join(repo,'outside-workspace.json');
  const blocked=()=>{
   const [adapter]=getControllerCoordinatorLifecycleAdapters();
   assert.equal(adapter.id,'controller.coordinator-lifecycle');
   assert.equal(adapter.timeoutMs,90000);
   assert.deepEqual(adapter.artifactInputs,[]);
   return adapter.blockedReason;
  };
  assert.match(blocked(),/EXPLICIT_FROZEN_LIFECYCLE_REQUIRES_ALL_THREE_PINS_WITHOUT_CURRENT/);
  process.env[keys[2]]=process.env[keys[3]]='1'.repeat(64);
  assert.match(blocked(),/within candidate owner required/);
  process.env[keys[0]]=process.env[keys[1]];
  assert.match(blocked(),/EXPLICIT_FROZEN_LIFECYCLE_REQUIRES_ALL_THREE_PINS_WITHOUT_CURRENT/);
 }finally{
  for(let i=0;i<keys.length;i++)if(previous[i]===undefined)delete process.env[keys[i]];else process.env[keys[i]]=previous[i];
 }
});

test('current registration reads each original polarity once for both lists',()=>{
 const roles=[...new Set(currentLifecycleModePlan().map(row=>row.role))], seen=[];
 const registration=currentLifecyclePreparedRegistration(repo,{readRole(role,root){
  assert.equal(root,repo);assert(!seen.includes(role));seen.push(role);
  return {sources:['common-source',role+'-source'],artifacts:['common-artifact',role+'-artifact']};
 }});
 assert.equal(roles.length,5);assert.deepEqual(seen,roles);
 assert.deepEqual(registration,{evidenceInputs:['common-source',...roles.map(role=>role+'-source')],artifactInputs:['common-artifact',...roles.map(role=>role+'-artifact')]});
});

test('combined current registration keeps role refusal and the aggregate artifact cap',()=>{
 const seen=[];
 assert.throws(()=>currentLifecyclePreparedRegistration(repo,{readRole(role){
  seen.push(role);
  if(role==='bypassAdmission')throw Error('ORIGINAL_ROLE_MISSING');
  return {sources:[],artifacts:[]};
 }}),/ORIGINAL_ROLE_MISSING/);
 assert.deepEqual(seen,['positive','bypassAdmission']);
 const fixture=count=>({readRole(role){return {sources:[],artifacts:Array.from({length:count},(_,i)=>role+'-artifact-'+i)};}});
 assert.equal(currentLifecyclePreparedRegistration(repo,fixture(614)).artifactInputs.length,3070);
 assert.throws(()=>currentLifecyclePreparedRegistration(repo,fixture(615)),/ORIGINAL_GLOBAL_ARTIFACT_LIMIT3072/);
});
function directoryIdentity(dir){
 const stat=fs.lstatSync(dir,{bigint:true});
 assert(stat.isDirectory()&&!stat.isSymbolicLink()&&path.relative(dir,fs.realpathSync.native(dir))==='','Redirected coordinator prerequisite directory: '+dir);
 return stat;
}
function outputRoot(t,{acceptExplicit=true}={}){
 const explicit=acceptExplicit?process.env.YMCC_ADAPTER_PREREQUISITE_EVIDENCE:undefined;
 if(explicit){
  const out=path.resolve(explicit);
  directoryIdentity(path.dirname(out));
  // Explicit evidence is retained at the requested path, so never reuse it.
  fs.mkdirSync(out);
  return out;
 }
 const parent=simulationCorePath('Workspace'),parentIdentity=directoryIdentity(parent);
 const out=fs.mkdtempSync(path.join(parent,prefix)),outIdentity=directoryIdentity(out);
 t.after(()=>{
  assert.equal(path.relative(parent,path.dirname(out)),'');assert(path.basename(out).startsWith(prefix));
  for(const [dir,expected] of [[parent,parentIdentity],[out,outIdentity]]){
   const actual=directoryIdentity(dir);
   assert(actual.dev===expected.dev&&actual.ino===expected.ino,'Coordinator prerequisite directory identity changed: '+dir);
  }
  fs.rmSync(out,{recursive:true});
 });
 return out;
}

test('frozen Terminal29 continuation pins the same original capture',t=>{
 const owner=outputRoot(t,{acceptExplicit:false}), build=owner, source=path.join(owner,'source');
 const manifest={path:path.join(source,'manifest.json'),sha256:'1'.repeat(64)};
 const tools={path:path.join(source,'node-tools-binding.json'),sha256:'2'.repeat(64)};
 const layout={manifestSha256:manifest.sha256,nodeBindingSha256:tools.sha256};
 const selected={build,owner,source,manifest,tools,snapshot:{copyVerifiedFiles:3}};
 const layoutPin={path:path.join(build,'LAYOUT-terminal29.json'),sha256:'3'.repeat(64)};
 const original={schemaVersion:1,status:'SOURCE_CAPTURED_NOT_COMPILED',preparationStage:'capture',sourceCaptureOnly:true,
  managedBuiltThisRun:false,managedInputContract:TERMINAL_SHARED_INPUT_POWER_MANAGED_CONTRACT,errors:[],
  sourceApprovalGranted:false,publicRuntimeAccepted:false,normalHostMainExecuted:false,realSdkLoaded:false,deviceIo:false,
  primaryRoot:repo,workspaceRoot:owner,sourceRoot:source,authorizedBuildRoot:build,layoutMode:'G_CORE_WORKSPACE_OWNER',layout:layoutPin,
  capture:{status:'PASS',manifestFile:manifest.path,copyVerifiedFiles:3},nodeBinding:{status:'PASS',path:tools.path}};
 const bytes=Buffer.from(JSON.stringify(original)), origin={path:path.join(build,'PREPARATION.json'),sha256:hash('sha256',bytes)};
 const prepared={layout:layoutPin,preparationStage:'resume-frozen-managed',sourceCopiesThisRun:0,continuedFromCapture:origin,
  captureReadback:{status:'FROZEN_SOURCE_VERIFIED',created:'PASS',fileCount:3}};
 const validate=(row=prepared,inputs=selected)=>frozen29ManagedCaptureOrigin(row,layout,inputs);
 assert.throws(()=>validate(),/ENOENT/);
 fs.writeFileSync(origin.path,bytes,{flag:'wx'});
 assert.deepEqual(validate(),origin);
 assert.throws(()=>validate({...prepared,continuedFromCapture:{...origin,sha256:'4'.repeat(64)}}),/member changed/);
 assert.throws(()=>validate({...prepared,continuedFromCapture:{...origin,path:path.join(owner,'foreign','PREPARATION.json')}}),/same-owner/);
 assert.throws(()=>validate(prepared,{...selected,source:path.join(owner,'foreign')}),/does not bind/);
 assert.throws(()=>validate({...prepared,layout:{...layoutPin,sha256:'4'.repeat(64)}}),/does not bind/);
 assert.throws(()=>validate({...prepared,captureReadback:{...prepared.captureReadback,fileCount:4}}),/snapshot and Node binding/);
 assert.throws(()=>validate(prepared,{...selected,tools:{...tools,path:path.join(source,'other-binding.json')}}),/snapshot and Node binding/);
 const adoptedCapture={manifestSha256:manifest.sha256,nodeBindingSha256:tools.sha256};
 assert.equal(validate({adoptedCapture}),null);
 assert.throws(()=>validate({...prepared,adoptedCapture}),/same-owner/);
});

test('frozen Terminal29 direct observer rejects an invalid batch without reserving output',async t=>{
 const owner=outputRoot(t,{acceptExplicit:false});
 const evidence=path.join(simulationCorePath('Evidence'),path.basename(owner)+'-rejected-frozen');
 const file=path.join(owner,'declaration.json'), missing=path.join(owner,'missing.json'), sha256='a'.repeat(64);
 const declaration=Buffer.from(JSON.stringify({schemaVersion:1,kind:'TERMINAL29_LIFECYCLE_BATCH_COMPILED_INPUTS',
  batch:{path:missing,sha256,bytes:2},budget:{path:missing,sha256,bytes:2}}));
 fs.writeFileSync(file,declaration,{flag:'wx'});
 assert(!fs.existsSync(evidence));
 try{
  await assert.rejects(observeRegisteredFrozen29Lifecycle(repo,{path:file,sha256:hash('sha256',declaration)},evidence,sha256),/ENOENT/);
  assert.equal(fs.existsSync(evidence),false,'invalid declaration reserved the requested evidence root');
  assert.deepEqual(fs.readdirSync(owner),['declaration.json'],'invalid declaration created a workspace observation directory');
 }finally{
  if(fs.existsSync(evidence)){directoryIdentity(evidence);fs.rmdirSync(evidence);}
 }
});

test('coordinator prerequisite isolation preserves BLOCKED and ready registration identity',async t=>{
 const out=outputRoot(t);
 let artifactReads=0;
 const blocked=getControllerCoordinatorLifecycleAdapters({readSources(){throw Error('fixture manifest unavailable')},readArtifacts(){artifactReads++;throw Error('must not manufacture artifacts')}})[0];
 assert.match(blocked.blockedReason,/COORDINATOR_LIFECYCLE_PREREQUISITE_UNAVAILABLE/);
 assert.deepEqual(blocked.artifactInputs,[]);assert.equal(artifactReads,0);
 const artifactBlocked=getControllerCoordinatorLifecycleAdapters({readSources:()=>['current-source'],readArtifacts(){throw Error('fixture binary unavailable')}})[0];
 assert.match(artifactBlocked.blockedReason,/fixture binary unavailable/);
 const ready=getControllerCoordinatorLifecycleAdapters({readSources:()=>['current-source'],readArtifacts:()=>['pinned-artifact']})[0];
 assert.equal(ready.blockedReason,undefined);
 assert.deepEqual(ready.evidenceInputs,['current-source']);assert.deepEqual(ready.artifactInputs,['pinned-artifact']);

 const result=await executeAdapter(blocked,{repoRoot:repo,runDir:out});
 assert.equal(result.status,'BLOCKED');assert.equal(result.claims.installedApplicationExercised,false);
 const verdict=verdictFor({results:[result],selectedCount:1});assert.notEqual(verdict.status,'PASS');
 fs.writeFileSync(path.join(out,'PREREQUISITE-ISOLATION.json'),JSON.stringify({pass:true,missingFixtureRemainsBlocked:true,selectedMissingFixtureCannotPass:verdict.status,readyIdentityPreserved:true,productProcessesStarted:0},null,2),{flag:'wx'});
 console.log('ADAPTER_PREREQUISITE_ISOLATION_PASS');
});
