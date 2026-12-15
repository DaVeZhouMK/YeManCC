import fs from'node:fs';import path from'node:path';import assert from'node:assert/strict';import test from'node:test';import{validateParentBuildRequest,requireFreshParentBuildRoot,claimPreparedParentBuild,completePreparedParentBuild,replayPreparedParentCompile,verifyPreparedParentBuild,PARENT_BUILD_KIND}from'./parent-build-handoff.mjs';import{parseArgs}from'./inputs.mjs';
import {createFixtureCaseScratch,displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
import {simulationCorePath} from '../release-host-environment.mjs';
const {root,remove}=createFixtureCaseScratch(simulationCorePath('Workspace'));
test.after(remove);
const repo=path.join(root,'repo');fs.mkdirSync(repo);const out=name=>path.join(root,name);
test('fresh outside-source owner root is accepted without creating it',()=>{const folder=out('fresh');assert.equal(requireFreshParentBuildRoot(repo,folder),folder);assert.equal(fs.existsSync(folder),false);});
test('an existing unowned directory cannot become preparation output',()=>{const folder=out('unowned');fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'sentinel'),'unchanged');assert.throws(()=>requireFreshParentBuildRoot(repo,folder),/FRESH_OUTPUT_REQUIRED/);assert.equal(fs.readFileSync(path.join(folder,'sentinel'),'utf8'),'unchanged');});
test('source descendants, ancestors and foreign volumes cannot become output',()=>{for(const folder of [repo,path.join(repo,'output'),root,path.parse(root).root,`D:/never-create-${path.basename(root)}`])assert.throws(()=>requireFreshParentBuildRoot(repo,folder),/OUTPUT_SCOPE/);});
test('junction forwarding is rejected before touching its target',()=>{
 const target=out('junction-target'),alias=out('junction-alias');fs.mkdirSync(target);fs.symlinkSync(target,alias,'junction');
 const identity=fs.lstatSync(alias,{bigint:true});
 try{
  assert.throws(()=>requireFreshParentBuildRoot(repo,path.join(alias,'output')),/REDIRECTED_PATH/);
  assert.equal(fs.existsSync(path.join(target,'output')),false);
 }finally{
  displayOwnerDirectory(path.dirname(alias));
  const current=fs.lstatSync(alias,{bigint:true});
  assert(current.isSymbolicLink()&&current.dev===identity.dev&&current.ino===identity.ino&&current.birthtimeNs===identity.birthtimeNs);
  assert.equal(path.relative(target,fs.realpathSync.native(alias)),'');fs.unlinkSync(alias);
 }
});
test('request schema cannot carry arbitrary command or environment overrides',()=>{const request={schemaVersion:1,kind:PARENT_BUILD_KIND,repoRoot:repo,toolchain:{},cecil:{},auditTargets:{},command:'arbitrary'};assert.throws(()=>validateParentBuildRequest(request),/REQUEST_SCHEMA/);delete request.command;request.env={};assert.throws(()=>validateParentBuildRequest(request),/REQUEST_SCHEMA/);});
test('a fabricated context cannot claim a directory or create an execution record',()=>{const folder=out('no-claim');fs.mkdirSync(folder);assert.throws(()=>claimPreparedParentBuild({evidenceDir:folder}),/VERIFIED_CONTEXT_REQUIRED/);assert.equal(fs.readdirSync(folder).length,0);});
test('unclaimed contexts cannot complete or replace real build commands',()=>{assert.throws(()=>completePreparedParentBuild({},{status:'PASS'}),/CLAIMED_CONTEXT_REQUIRED/);assert.throws(()=>replayPreparedParentCompile({},['build','outside.csproj']),/CLAIMED_CONTEXT_REQUIRED/);});
test('missing prepared manifest cannot authorize resume',()=>{assert.throws(()=>verifyPreparedParentBuild({repoRoot:repo,manifestPin:{path:out('absent.json'),sha256:'a'.repeat(64)}}),/INPUT_CHANGED/);});
test('strict CLI accepts separate prepare and resume arguments with hashes',()=>{const prepare=parseArgs(['--prepare-parent-build-only','--parent-build-request','D:/request.json','--parent-build-request-sha256','a'.repeat(64),'--evidence-dir','D:/fresh']);assert.equal(prepare.prepareParentBuildOnly,true);const resume=parseArgs(['--prepared-parent-build','D:/manifest.json','--prepared-parent-build-sha256','b'.repeat(64),'--evidence-dir','D:/owned']);assert.equal(resume.preparedParentBuild,'D:/manifest.json');});
test('CLI rejects missing paired pins, duplicate preparation and mixed modes',()=>{for(const args of [['--prepare-parent-build-only'],['--parent-build-request','D:/request.json'],['--prepared-parent-build','D:/manifest.json'],['--prepare-parent-build-only','--prepare-parent-build-only'],['--prepare-only','--prepare-parent-build-only']])assert.throws(()=>parseArgs([...args,'--evidence-dir','D:/owned']));});
