import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {compileEntryBundle,createEntryFixture,repoRoot,fileHash,sha} from './fixtures/controller_input_entry_lifecycle_fixture.mjs';
import {verifyEntryToolchain,toolchainManifest} from './fixtures/controller_input_entry_toolchain.mjs';
const toolchainInputs=verifyEntryToolchain();
const args=process.argv.slice(2);assert.equal(args.length,2);assert.equal(args[0],'--out');const out=path.resolve(args[1]);assert(path.isAbsolute(args[1])&&!fs.existsSync(out));assert(!out.toLowerCase().startsWith(repoRoot.toLowerCase()+path.sep));fs.mkdirSync(out,{recursive:true});
const fixtureFile=path.join(repoRoot,'tools/fixtures/controller_input_entry_lifecycle_fixture.mjs'),self=path.join(repoRoot,'tools/controller_input_entry_lifecycle_selftest.mjs');
const harnessInputs=[self,fixtureFile,path.join(repoRoot,'tools/fixtures/controller_input_entry_toolchain.mjs'),toolchainManifest].map(p=>({path:p,sha256:fileHash(p)}));
const game={path:'C:/Games/a.exe',pid:111,processCreated:'born-111'};
async function suite(compiled){const cases=[],failures=[];let checks=0;
 const ck=(v,msg)=>{checks++;assert.ok(v,msg);};
 const check=async(name,run)=>{try{await run();cases.push({name,pass:true});}catch(e){failures.push({name,error:e.stack??String(e)});cases.push({name,pass:false});}};
 async function fixture(run){const f=await createEntryFixture(compiled);try{await run(f);}finally{f.stop();}}
 await check('actual-repository-native-protection-reply-is-not-commit',()=>fixture(async f=>{
  const before=f.disk;f.protectedReply=true;const result=await f.repo.compareAndSwapInputSettings(10,{outputTarget:{persona:'disabled'}});
  ck(result.ok===false&&result.reason==='virtual-start-protection-active','native protected reply preserved');ck(result.startProtection.locked&&result.startProtection.requestId===41,'same native lock receipt retained');ck(f.disk===before&&f.commits.length===0,'rejected native target cannot update durable state');ck((await f.repo.loadSettings()).input.outputTarget.persona==='elite','rejected target cannot enter cached input');
 }));
 for(const persona of ['disabled','dualsense-edge','steamdeck'])await check('mirror-rejected-'+persona+'-does-not-publish-save-or-clear',()=>fixture(async f=>{
  const before=f.disk;f.protectedReply=true;const r=await f.mirror(persona);
  ck(!r.ok,'mirror cannot report saved after native rejection');ck(f.disk===before&&f.commits.length===0,'mirror refusal retains original complete document');ck(f.clearShortcut===0,'rejected mirror request cannot clear current shortcut state');ck(f.events.every(e=>e.type!=='gp:pad-persona'),'no rejected-persona publish');ck(f.leases===0,'mirror ownership released on refusal');
 }));
 for(const persona of ['disabled','steamdeck'])await check('mirror-accepted-'+persona+'-is-pending-not-device-ready',()=>fixture(async f=>{
  const r=await f.mirror(persona);const d=f.document();
  ck(r.ok&&r.result.saved===true&&r.result.pending===true&&r.result.applied===false,'durable mirror save is pending, not Host or device readiness');ck(d.input.outputTarget.persona===persona&&d.input.revision===11,'actual repository commits intended persona once');ck(f.commits.length===1&&f.clearShortcut===1,'only accepted mirror save clears old shortcut once');ck(d.input.appliedRevision===f.initial.input.appliedRevision&&d.input.applyStatus==='saved-pending','durable save cannot advance applied revision');ck(d.futureDocument.retained===true,'unrelated document data retained');
 }));
 await check('mirror-cancelled-at-real-queued-CAS-boundary',()=>fixture(async f=>{
  const before=f.disk;const r=await f.mirror('disabled',{beforeCas:async invalidate=>{invalidate();}});
  ck(!r.ok,'retired mirror source refuses');ck(f.writeAttempts.length===0&&f.disk===before,'cancellation observed before native settings.write');ck(f.clearShortcut===0&&f.leases===0,'cancelled source neither clears shortcut nor retains owner');
 }));
 await check('legacy-profile-cannot-override-global-input',()=>fixture(async f=>{
  const input=f.initial.input,profile={enabled:true,padPersona:'steamdeck',gyroOverride:'off'};
  ck(f.overlay.buildGameInputOverlay(input,profile,'a.exe','memory-native-session')===null,'legacy profile cannot produce an input overlay');
  ck(f.overlay.effectiveInputPersona(input)==='elite','global persona remains authoritative');
  ck(!f.overlay.getGameInputOverrideState().locked,'legacy profile cannot lock global edits');
 }));
 await check('legacy-game-events-and-restore-do-not-write-settings',()=>fixture(async f=>{
  f.state.config.entries['a.exe']={enabled:true,padPersona:'steamdeck',gyroOverride:'off'};
  f.state.config.inputRestore={outputTarget:{...f.initial.input.outputTarget,persona:'steamdeck'},gyroMotion:structuredClone(f.initial.input.gyroMotion)};
  const original=f.disk,restore=structuredClone(f.state.config.inputRestore);
  f.startOverlay();await f.setGame(game);await f.tick();await f.setGame(null);await f.tick();
  ck(f.disk===original&&f.writeAttempts.length===0,'legacy game entry and exit cannot write input');
  ck(f.state.restoreClears===0&&JSON.stringify(restore)===JSON.stringify(f.state.config.inputRestore),'retired legacy restore is not consumed');
  ck(f.state.gameListeners.size===0&&f.state.powerListeners.size===0&&f.state.scheduled.size===0,'no retired owners are registered');
  ck(f.events.every(e=>e.type!=='gp:pad-persona'),'legacy source cannot publish persona changes');
 }));
 await check('write-failure-remains-unsaved-without-shortcut-clear',()=>fixture(async f=>{
  f.writeFailure=true;const before=f.disk;const r=await f.mirror('disabled');ck(!r.ok&&f.disk===before&&f.commits.length===0,'actual repository propagates failed write');ck(f.clearShortcut===0&&f.leases===0,'write failure cannot clear shortcut or leak mutation lease');
 }));
 return{status:failures.length?'FAIL':'PASS',passed:failures.length===0,cases,checks,failures};
}
const runs=[];try{
 for(const mutation of [null,'protected-nack-as-commit','legacy-profile-reclaims-input','mirror-ignores-rejected-save']){
  const name=mutation??'positive',dir=path.join(out,name);fs.mkdirSync(dir);const compiled=await compileEntryBundle(mutation);fs.writeFileSync(path.join(dir,'actual-entry.cjs'),compiled.code);fs.writeFileSync(path.join(dir,'COMPILED-SOURCES.json'),JSON.stringify(compiled,null,2));
  const result=await suite(compiled);fs.writeFileSync(path.join(dir,'RESULT.json'),JSON.stringify(result,null,2));const changed=compiled.sources.filter(r=>fileHash(r.path)!==r.sha256);assert.equal(changed.length,0,'Source changed during run');
  const expected=mutation!==null;assert.equal(result.passed,!expected,'Unexpected consumer result: '+name);if(expected){const required=mutation==='protected-nack-as-commit'?'actual-repository-native-protection-reply-is-not-commit':mutation==='legacy-profile-reclaims-input'?'legacy-profile-cannot-override-global-input':'mirror-rejected-disabled-does-not-publish-save-or-clear';assert(result.failures.some(x=>x.name===required),'Control missed designated assertion');}
  runs.push({name,expectedRejection:expected,status:expected?'EXPECTED_PRODUCTION_MUTATION_CAUGHT':result.status,cases:result.cases.length,checks:result.checks,assertionFailures:result.failures.length,sources:compiled.sources,mutations:compiled.modified,bundleSha256:compiled.sha256});console.log(JSON.stringify({name,status:runs.at(-1).status,cases:result.cases.length,checks:result.checks,failures:result.failures.length}));
 }
 assert(harnessInputs.every(r=>fileHash(r.path)===r.sha256),'Harness input drift');
 verifyEntryToolchain();
 const report={status:'PASS',passed:true,createdAt:new Date().toISOString(),positiveCases:runs[0].cases,positiveChecks:runs[0].checks,runs,harnessInputs,toolchainInputs,actualRepositoryApiIpcExecuted:true,actualCallerConsumersExecuted:true,nativeAlgorithmModeled:false,nativeReplyKindsAreInertBoundary:true,normalProductExecuted:false,realDevicesOrDrivers:false,realSettingsWritten:false,physicalAcceptance:false,scope:'Actual frontend caller/repository/api/ipc handling of native protection/conflict/failure replies and queued cancellation; native 30s admission/cleanup remains covered separately by actual full-TU suite.'};
 fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify(report,null,2));
}catch(error){fs.writeFileSync(path.join(out,'RESULT.json'),JSON.stringify({status:'ERROR',error:error.stack??String(error),runs},null,2));console.error(error);process.exitCode=1;}
