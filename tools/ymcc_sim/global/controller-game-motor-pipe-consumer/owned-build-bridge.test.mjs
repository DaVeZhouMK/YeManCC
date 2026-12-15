import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {prepareOwnedBuildCase,verifyOwnedBuildCase,runOwnedBuildBridge} from './owned-build-bridge.mjs';
import {checkStructuredEvidence} from '../runner.mjs';
import {REPO,WORKSPACE,sourceFiles as motorSources,artifactFiles as motorTools,MANAGED_SOURCES as motorManaged} from '../../../fixtures/controller_game_motor_pipe/contract.mjs';
import {sourceFiles as writerSources,artifactFiles as writerTools,MANAGED_SOURCES as writerManaged} from '../../../fixtures/controller_game_feedback_writer/contract.mjs';
import {execute as motorProducer} from '../../../fixtures/controller_game_motor_pipe/driver.mjs';
import {execute as writerProducer} from '../../../fixtures/controller_game_feedback_writer/driver.mjs';
import {getControllerGameMotorPipeConsumerAdapters} from './adapter.mjs';
import {getControllerGameFeedbackWriterConsumerAdapters} from '../controller-game-feedback-writer-consumer/adapter.mjs';
import {execute as writerWrapper} from '../controller-game-feedback-writer-consumer/run.mjs';
import {execute as motorWrapper} from './run.mjs';
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const MOTOR='controller.game-motor-private-pipe-consumer',WRITER='controller.game-feedback-writer-consumer';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
function parent(t){
 const {root,remove}=createFixtureCaseScratch(path.join(WORKSPACE,'Testing/YMCC/Workspace'));
 t.after(remove);
 const build=path.join(root,'Build'), evidence=path.join(root,'Testing/YMCC/Evidence');
 fs.mkdirSync(build);fs.mkdirSync(evidence,{recursive:true});
 return {root:evidence,build,workspace:root,out:path.join(evidence,'evidence')};
}
// All injected reports below are explicitly schema-only path/archiving tests.
// They never compile a managed fixture or verify real feedback business cases.
function sampleProducer(t,p,{id=MOTOR,edit,fail}={}){return async root=>{
 assert(path.relative(p.build,root).startsWith('ymcc-fb-'));assert(!fs.existsSync(root));fs.mkdirSync(root);fs.writeFileSync(path.join(root,'payload.dll'),'schema-only-dll-not-a-loadable-assembly');
 const artifact=path.join(root,'payload.dll'),r={schemaVersion:1,id,status:'PASS',passed:true,testPurpose:'BRIDGE_SCHEMA_ONLY_NOT_BUSINESS_ACCEPTANCE',normal:{profiles:[{mode:'Release',checks:281},{mode:'Checked',checks:281}]},positive:{profiles:[{mode:'Release',cases:41,checks:1130},{mode:'Checked',cases:41,checks:1130}]},loadedAssemblyPaths:[artifact],formalGlobalAcceptance:false,sourceMode:'current-production-source',sourceHashes:[{path:artifact,sha256:hash(artifact)}]};
 if(fail){fs.writeFileSync(path.join(root,'failure.json'),JSON.stringify({status:'BLOCKED',reason:'schema-only producer failure'}));throw Object.assign(Error('SCHEMA_PRODUCER_BLOCKED'),{exitCode:7});}
 if(edit)edit(r,root);fs.writeFileSync(path.join(root,'result.json'),JSON.stringify(r,null,2)+'\n');return r;
 };}
for(const id of [MOTOR,WRITER])test('G outer evidence preserves actual fresh Build execution and byte-identical original report for '+id,async t=>{
 const p=parent(t),r=await runOwnedBuildBridge({evidenceDir:p.out,caseId:id,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p,{id})});assert.equal(r.status,'PASS');assert.equal(r.kind,'existing-feedback-owned-build-bridge');assert.equal(r.executionBridge.closureComplete,true);
 const ref=r.executionBridge.originalResult;assert.equal(path.relative(p.build,ref.actualPath).startsWith('ymcc-fb-'),true);assert(fs.readFileSync(ref.actualPath).equals(fs.readFileSync(ref.archivedPath)));assert.equal(r.loadedAssemblyPaths[0],path.join(r.executionBridge.actualExecutionRoot,'payload.dll'));assert(!r.loadedAssemblyPaths[0].startsWith(p.out));assert(r.sourceHashes.every(row=>row.path.startsWith(p.out)||!path.isAbsolute(row.path)));assert.equal(r.positive.profiles[0].checks,1130);assert.equal(r.positive.profiles[0].cases,41);assert.equal(r.formalGlobalAcceptance,false);
 const descriptor={resultFiles:['evidence/result.json']},proof=checkStructuredEvidence(p.root,descriptor,REPO);assert.equal(proof.missing,false);assert.equal(proof.failed,false,JSON.stringify(proof));
 const meta=JSON.parse(fs.readFileSync(r.executionBridge.manifest));assert(meta.archivedFiles.every(row=>hash(row.actualPath)===row.sha256&&hash(row.archivedPath)===row.sha256));assert.equal(hash(ref.actualPath),ref.sha256);assert.equal(hash(ref.archivedPath),ref.sha256);
});
test('same byte closure under core Evidence is still rejected if its archived payload is changed later',async t=>{const p=parent(t),r=await runOwnedBuildBridge({evidenceDir:p.out,caseId:MOTOR,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p)});const meta=JSON.parse(fs.readFileSync(r.executionBridge.manifest)),payload=meta.archivedFiles.find(row=>path.basename(row.actualPath)==='payload.dll');fs.appendFileSync(payload.archivedPath,'changed');const proof=checkStructuredEvidence(p.root,{resultFiles:['evidence/result.json']},REPO);assert.equal(proof.failed,true);assert(proof.paths[0].sourceMismatches.includes(payload.archivedPath));});
test('fresh core Evidence directory is mandatory and cannot reuse an old business result',async t=>{const p=parent(t);fs.mkdirSync(p.out);let called=false;await assert.rejects(()=>runOwnedBuildBridge({evidenceDir:p.out,caseId:MOTOR,repo:REPO,workspace:p.workspace,produce:async()=>{called=true;}}),/BRIDGE_FRESH_EVIDENCE_REQUIRED/);assert.equal(called,false);});
test('outer path cannot choose arbitrary drive, installed tree, repository, UNC or a relative location',t=>{for(const evidenceDir of ['relative-case','C:/Windows/bridge-case','C:/SOFT/YeMan/bridge-case',REPO+'/.bridge-case','D:/bridge-case','\\\\example\\share\\case'])assert.throws(()=>prepareOwnedBuildCase({evidenceDir,caseId:MOTOR,repo:REPO,workspace:WORKSPACE}));});
test('unknown new leaf cannot use the bridge allocator',t=>{const p=parent(t);assert.throws(()=>prepareOwnedBuildCase({evidenceDir:p.out,caseId:'new-capability',repo:REPO,workspace:p.workspace}),/BRIDGE_KNOWN_EXISTING_LEAF_REQUIRED/);});
test('the unchanged original drivers still reject an unowned root before business execution',async t=>{const p=parent(t);await assert.rejects(()=>motorProducer(path.join(p.root,'motor')),/^Error: FRESH_CASE_OWNED_BUILD_OR_EVIDENCE_ROOT_REQUIRED$/);await assert.rejects(()=>writerProducer(path.join(p.root,'writer')),/^Error: FRESH_OWNED_BUILD_CASE_REQUIRED$/);assert(!fs.existsSync(path.join(p.root,'motor')));assert(!fs.existsSync(path.join(p.root,'writer')));});
test('actual Build owner nonce cannot be replaced or borrowed',async t=>{
 const p=parent(t);const c=prepareOwnedBuildCase({evidenceDir:p.out,caseId:MOTOR,repo:REPO,workspace:p.workspace});assert(verifyOwnedBuildCase(c));const owner=JSON.parse(fs.readFileSync(c.ownerFile));owner.nonce='foreign-owner';fs.writeFileSync(c.ownerFile,JSON.stringify(owner));assert.throws(()=>verifyOwnedBuildCase(c),/BRIDGE_BUILD_OWNER_MISMATCH/);
});
test('a prototype result is archived as failure, never promoted to formal source',async t=>{const p=parent(t);await assert.rejects(()=>runOwnedBuildBridge({evidenceDir:p.out,caseId:WRITER,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p,{id:WRITER,edit:r=>{r.sourceMode='explicit-prototype-source';}})}),/BRIDGE_FORMAL_SOURCE_REQUIRED/);const r=JSON.parse(fs.readFileSync(p.out+'/result.json'));assert.equal(r.status,'FAIL');assert.equal(r.passed,false);assert(fs.existsSync(p.out+'/producer-files/result.json'));});
test('source identity failure cannot be hidden by archiving newer bytes',async t=>{const p=parent(t);await assert.rejects(()=>runOwnedBuildBridge({evidenceDir:p.out,caseId:MOTOR,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p,{edit:(r,root)=>{fs.appendFileSync(path.join(root,'payload.dll'),'changed after report pin');}})}),/BRIDGE_ORIGINAL_SOURCE_CHANGED/);assert.equal(JSON.parse(fs.readFileSync(p.out+'/result.json')).status,'FAIL');});
test('unreported output cannot silently extend an existing producer closure',async t=>{const p=parent(t);await assert.rejects(()=>runOwnedBuildBridge({evidenceDir:p.out,caseId:MOTOR,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p,{edit:(r,root)=>{fs.writeFileSync(path.join(root,'unreported.bin'),'extra');}})}),/BRIDGE_ORIGINAL_OWNED_CLOSURE_DIFFERS/);});
test('missing producer result cannot be represented by a fabricated successful outer report',async t=>{const p=parent(t);await assert.rejects(()=>runOwnedBuildBridge({evidenceDir:p.out,caseId:MOTOR,repo:REPO,workspace:p.workspace,produce:async root=>{fs.mkdirSync(root);return{id:MOTOR,status:'PASS',passed:true};}}));const r=JSON.parse(fs.readFileSync(p.out+'/result.json'));assert.equal(r.status,'FAIL');assert.equal(r.executionBridge.originalResult,null);});
test('original blocked exit7 and failure evidence survive the bridge',async t=>{const p=parent(t);await assert.rejects(()=>runOwnedBuildBridge({evidenceDir:p.out,caseId:WRITER,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p,{id:WRITER,fail:true})}),error=>error.exitCode===7);const r=JSON.parse(fs.readFileSync(p.out+'/result.json'));assert.equal(r.status,'BLOCKED');assert.equal(r.failure.code,'SCHEMA_PRODUCER_BLOCKED');assert(fs.existsSync(p.out+'/producer-files/failure.json'));});
test('Build output junctions cannot expose foreign payloads or escape the evidence closure',async t=>{
 const p=parent(t),other=path.join(p.root,'foreign');fs.mkdirSync(other);fs.writeFileSync(path.join(other,'not-owned.bin'),'foreign');
 let alias,identity;
 try{
  await assert.rejects(()=>runOwnedBuildBridge({evidenceDir:p.out,caseId:MOTOR,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p,{edit:(r,root)=>{alias=path.join(root,'foreign-link');fs.symlinkSync(other,alias,'junction');identity=fs.lstatSync(alias,{bigint:true});}})}),/BRIDGE_OUTPUT_REPARSE/);
  assert.equal(JSON.parse(fs.readFileSync(p.out+'/result.json')).status,'FAIL');
 }finally{
  if(identity){const current=fs.lstatSync(alias,{bigint:true});assert(current.isSymbolicLink()&&current.dev===identity.dev&&current.ino===identity.ino&&current.birthtimeNs===identity.birthtimeNs);assert.equal(path.relative(other,fs.realpathSync.native(alias)),'');fs.unlinkSync(alias);}
 }
});
test('both registered leaves retain their complete current source and tool declarations',()=>{
 const helper='tools/ymcc_sim/global/controller-game-motor-pipe-consumer/owned-build-bridge.mjs';
 for(const [adapter,sources,tools,managed,sourceCount,toolCount] of [
  [getControllerGameMotorPipeConsumerAdapters()[0],motorSources(),motorTools(),motorManaged,99,1011],
  [getControllerGameFeedbackWriterConsumerAdapters()[0],writerSources(),writerTools(),writerManaged,139,1020],
 ]){
  assert.equal(sources.length,sourceCount);assert.equal(tools.length,toolCount);assert.equal(managed.length,26);
  assert.equal(new Set(sources).size,sourceCount);assert.equal(new Set(tools).size,toolCount);assert.equal(new Set(managed).size,26);
  assert(sources.includes(helper));assert(managed.every(file=>sources.includes(file)));
  for(const file of ['InputHost/PsEndpointOwnership.cs','InputHost/HostRuntimeBinaryIdentity.cs','InputHost/CompactFrameReplyBinding.cs','InputHost/HostTerminalCleanup.cs'])assert(managed.includes(file),file);
  assert.deepEqual(adapter.evidenceInputs,sources);assert.deepEqual(adapter.artifactInputs,tools);
  assert.equal(adapter.timeoutMs,900000);assert.equal(adapter.resultFiles.length,1);assert.equal(adapter.kind,'node');
 }
});

test('global wrappers never silently turn a contract/prototype option into a full run',async t=>{const p=parent(t);for(const execute of [writerWrapper,motorWrapper])await assert.rejects(()=>execute(p.out,{mode:'contract'}),/GLOBAL_BRIDGE_FORMAL_ONLY/);assert(!fs.existsSync(p.out));});
test('real repository source rows retain their original path/hash while Build artifacts are archived',async t=>{const p=parent(t),relative='tools/ymcc_sim/global/controller-game-motor-pipe-consumer/owned-build-bridge.mjs';const r=await runOwnedBuildBridge({evidenceDir:p.out,caseId:MOTOR,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p,{edit:r=>r.sourceHashes.push({path:relative,sha256:hash(path.join(REPO,relative))})})});assert(r.sourceHashes.some(row=>row.path===relative&&row.sha256===hash(path.join(REPO,relative))));assert.equal(checkStructuredEvidence(p.root,{resultFiles:['evidence/result.json']},REPO).failed,false);});

test('legacy global evidence below Build keeps working without using it as the producer root',async t=>{const p=parent(t),outerContainer=path.join(p.build,'outer-fixture');fs.mkdirSync(outerContainer);const out=path.join(outerContainer,'evidence');const r=await runOwnedBuildBridge({evidenceDir:out,caseId:MOTOR,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p)});assert.equal(r.status,'PASS');assert.notEqual(path.dirname(r.executionBridge.actualExecutionRoot),outerContainer);assert.equal(checkStructuredEvidence(outerContainer,{resultFiles:['evidence/result.json']},REPO).failed,false);});

// Archive tamper controls use the isolated core evidence layout.
for(const id of [MOTOR,WRITER])test('core evidence retains original Build owner and archive closure for '+id,async t=>{
 const p=parent(t);
 const r=await runOwnedBuildBridge({evidenceDir:p.out,caseId:id,repo:REPO,workspace:p.workspace,produce:sampleProducer(t,p,{id})});
 assert.equal(r.status,'PASS');assert.equal(r.formalGlobalAcceptance,false);
 assert(r.executionBridge.actualExecutionRoot.startsWith(p.build+path.sep));
 assert(r.executionBridge.actualExecutionRoot!==p.out&&!r.executionBridge.actualExecutionRoot.startsWith(p.out+path.sep));
 const original=r.executionBridge.originalResult;assert(fs.readFileSync(original.actualPath).equals(fs.readFileSync(original.archivedPath)));
 assert.equal(checkStructuredEvidence(p.root,{resultFiles:['evidence/result.json']},REPO).failed,false);
 const meta=JSON.parse(fs.readFileSync(r.executionBridge.manifest));const payload=meta.archivedFiles.find(row=>path.basename(row.actualPath)==='payload.dll');
 fs.appendFileSync(payload.archivedPath,'changed');
 assert.equal(checkStructuredEvidence(p.root,{resultFiles:['evidence/result.json']},REPO).failed,true,'core path must not bypass archived byte checks');
});
test('core evidence rejects siblings and unowned paths before allocating a Build child',()=>{
 const core=path.join(WORKSPACE,'Testing/YMCC/Evidence');
 assert.throws(()=>prepareOwnedBuildCase({evidenceDir:'D:/bridge-case',caseId:MOTOR,repo:REPO,workspace:WORKSPACE}),/^Error: BRIDGE_G_WORKSPACE_REQUIRED$/);
 for(const evidenceDir of [core,core+'-sibling/case',path.join(WORKSPACE,'Testing/foreign-case'),'C:/Windows/bridge-case','C:/SOFT/YeMan/bridge-case',REPO+'/.bridge-case','relative-case','\\\\example\\share\\case'])
  assert.throws(()=>prepareOwnedBuildCase({evidenceDir,caseId:MOTOR,repo:REPO,workspace:WORKSPACE}));
});
