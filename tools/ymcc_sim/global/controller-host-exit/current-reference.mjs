import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {REPO,contract,sourceInputs} from './adapter.mjs';
import {readNativeExitChildReceipt,validateHelper,validateParent} from './receipts.mjs';
import {fixedBuildSelection,validateFixedBuildGraphs} from './fixed-build-receipts.mjs';
import {nativeExitChildArgs,nativeExitPythonFlags,readNativeExitTools} from './tool-profile.mjs';

const scopeRoot=path.resolve(REPO,'../../../Testing/YMCC/Evidence');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=bytes=>JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
const read=f=>json(fs.readFileSync(f));
function evidenceFile(file){
 assert(path.isAbsolute(file)&&path.relative(scopeRoot,file)&&!path.relative(scopeRoot,file).startsWith('..')&&
  !path.isAbsolute(path.relative(scopeRoot,file))&&path.relative(file,fs.realpathSync.native(file))==='', 'NATIVE_EXIT_REFERENCE_PATH');
 return file;
}
function pinned(row){
 assert(/^[a-f0-9]{64}$/.test(row?.sha256)&&Number.isSafeInteger(row.bytes)&&row.bytes>0,'NATIVE_EXIT_REFERENCE_PIN');
 const file=evidenceFile(row.path);
 assert.equal(fs.statSync(file).size,row.bytes,'NATIVE_EXIT_REFERENCE_PIN');
 const receipt=readNativeExitChildReceipt(file,row.sha256);
 return receipt.value;
}
const serialRoutes=['ready','no-window-loop','fast-completed-top','fast-completed-after-wait'];
const hostRoutes=['current','delete-ready-host-gate','delete-no-window-host-gate'];
export function inspectCurrentExitReferences(manifest){
 const m=readNativeExitChildReceipt(evidenceFile(manifest)).value;
 assert([1,2].includes(m.schemaVersion)&&m.id===contract.id,'NATIVE_EXIT_REFERENCE_MANIFEST');
 const tools=readNativeExitTools(REPO), sources=Object.fromEntries(sourceInputs.map(n=>[n,hash(fs.readFileSync(path.join(REPO,n)))]));
 const named={host:pinned(m.host),serial:pinned(m.serial)};
 assert.equal(named.host.status,'PASS_SCOPED_CURRENT_GATES');
 assert.equal(named.serial.status,'PASS_SCOPED_SERIAL_GATE_DELETIONS');
 let owners;
 if(m.schemaVersion===1){
  const legacy=pinned(m.owners);
  assert.equal(legacy.status,'PASS_CURRENT_HELPER_AND_PARENT_SCOPED');
  assert.deepEqual(legacy.referencedGates.receipt,named.host.receipt);
  owners=legacy.rows;
 }else{
  assert(Array.isArray(m.owners)&&m.owners.length===2,'NATIVE_EXIT_REFERENCE_OWNER_ROWS');
  owners=m.owners;
 }
 const checkJob=row=>{
  const guard=pinned(row);
  assert(guard.status==='ORIGINAL_DOMAIN_EXITED'&&guard.processStarted&&guard.processExitCode===0&&
   !guard.timedOut&&guard.sourceIdentity.status==='MATCH'&&guard.resourceNaturalZeroVerified===true,'NATIVE_EXIT_REFERENCE_GUARD');
  return guard;
 };
 const reports={};
 assert.deepEqual(owners.map(r=>r.name),['helper','parent']);
 const parentRaw=pinned(owners[1].raw);
 assert(parentRaw.mainSha256===sources['native/main.cpp'],
  'NATIVE_EXIT_REFERENCE_SOURCE_DRIFT:native/main.cpp');
 for(const row of owners){
  checkJob(row.guard);
  const raw=row.name==='parent'?parentRaw:pinned(row.raw), output=path.dirname(row.raw.path);
  assert.equal(row.output,output);
  if(m.schemaVersion===2){
   const args=pinned(row.arguments);
   assert.equal(row.arguments.path,path.join(path.dirname(row.guard.path),'budget-arguments.json'),'NATIVE_EXIT_REFERENCE_GUARD_ARGUMENT_PATH');
   const main=row.name==='parent'?sources['native/main.cpp']:undefined;
   assert.deepEqual(args,nativeExitChildArgs(REPO,contract.routes[row.name],output,main,{fixedBuild:true}),'NATIVE_EXIT_REFERENCE_GUARD_ARGUMENTS');
  }
  const v=(row.name==='helper'?validateHelper:validateParent)(raw,{repo:REPO,sources,tools,requireFixedBuild:true},output);
  reports[row.name]={raw:row.raw,guard:row.guard,profiles:v.profiles,casesPerProfile:v.casesPerProfile??v.scenariosPerProfile};
 }
 for(const [name,intake,variants,status] of [
  ['host',named.host,hostRoutes,'PASS_CURRENT_HOST_EXIT_COMPLETION_GATES_ONLY'],
  ['serial',named.serial,['current',...serialRoutes.map(n=>'delete-'+n+'-serial-gate')],'PASS_ACTUAL_SERIAL_UI_COMPLETION_GATES'],
 ]){
  const artifact=intake.receipt??intake.raw;
  const guard=checkJob(intake.guard);
  const q=pinned(artifact), output=path.dirname(artifact.path);
  if(m.schemaVersion===2){
   const argumentPin=m.gateArguments?.[name];
   assert.equal(argumentPin?.path,path.join(path.dirname(intake.guard.path),'budget-arguments.json'),'NATIVE_EXIT_REFERENCE_GUARD_ARGUMENT_PATH');
   const args=pinned(argumentPin), consumer=contract.routes.gates.consumer;
   const script=evidenceFile(args[nativeExitPythonFlags.length]);
   assert(script.endsWith(path.sep+consumer.replaceAll('/',path.sep))&&
    guard.sourcePins.some(pin=>pin.path===script&&pin.sha256===q.sourceHashes[consumer])&&
    hash(fs.readFileSync(script))===q.sourceHashes[consumer],'NATIVE_EXIT_REFERENCE_GATE_SCRIPT');
   assert.deepEqual(args,[...nativeExitPythonFlags,script,'--output-root',output,'--fixed-native-build',`--${name}-only`],
    'NATIVE_EXIT_REFERENCE_GUARD_ARGUMENTS');
  }
  evidenceFile(q.run);
  assert(q.status===status&&q.pass&&q.sourceStable&&q.wholeMainSourceStable&&q.runtimeEvidenceComplete&&
   q.historicalSourceStatus==='NOT_RUN_UNSELECTED'&&!q.originalHostAndHistoricalControlsExecuted&&
   q.realSerialWorkerExecuted===false&&q.processExitUsedAsCleanup===false&&q.wholeLifecycleAcceptance===false,'NATIVE_EXIT_REFERENCE_GATE_SCOPE');
  const reviewed=read(path.join(REPO,contract.completionContract));
  assert.deepEqual(q.actualScopeRawHashes,reviewed.scopeRawHashes);
  const expectedSources=['native/main.cpp',contract.routes.gates.consumer,'tools/fixtures/input_host_exit_completion_gates/fixture.cpp.in',
   contract.completionContract,...Object.keys(reviewed.dependencyHashes),'tools/input_host_exit_build_inputs.py',
   'tools/ymcc_sim/global/controller-host-exit/tool-profile.json'];
  assert.deepEqual(Object.keys(q.sourceHashes).sort(),expectedSources.sort());
  for(const n of expectedSources){
   const file=evidenceFile(path.join(q.run,'source',n)), bytes=fs.readFileSync(file);
   assert.equal(hash(bytes),q.sourceHashes[n]);
   assert.equal(q.sourceHashes[n],sources[n],'NATIVE_EXIT_REFERENCE_SOURCE_DRIFT:'+n);
  }
  const selection=fixedBuildSelection('gates',Object.fromEntries(variants.map(n=>[n,0])));
  assert.equal(q.profiles.length,selection.length);
  const graphs=validateFixedBuildGraphs(q,{sources,tools},output,'gates',selection,selection.length);
  for(const row of q.profiles)assert(row.allPrivateResourcesZeroBeforeExit&&row.privateHandlesRemaining===0&&row.privateThreadsStillRunning===0&&
   row.privateThreadsStarted===row.privateThreadsSignalledAndObserved&&row.fixtureForcedRealCleanupCount===0&&
   (row.route==='current'?row.exitCode===0&&row.failures===0:row.exitCode===1&&row.specifiedNegativeObserved));
  reports[name]={raw:artifact,guard:intake.guard,graphs:graphs.length};
 }
 return {schemaVersion:1,id:contract.id,status:'CURRENT_SCOPED_REFERENCES_VERIFIED',pass:false,actualPassedThisRun:0,
  executedThisRun:0,formalAggregate:'NOT_RUN',historical:'NOT_RUN',fullLifecycleAcceptance:'INCOMPLETE',physicalReturnVerified:false,reports};
}
