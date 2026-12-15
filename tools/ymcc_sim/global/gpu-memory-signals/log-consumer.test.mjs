import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {runGpuLogRegressions,replayGpuMemorySignals} from './log-consumer.mjs';
const repoRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..');
const sample={domain:'performance',event:'machine-capability',capability:'gpu.dedicatedMemory',
 ok:true,available:true,provider:'rog-apu',verification:'verified',capacityRead:true,
 dedicatedBytes:4*1024**3,selected:'mib:4096',options:[
  {id:'auto',raw:0,capacityMiB:null,removeOverride:false},
  {id:'mib:4096',raw:260,capacityMiB:4096,removeOverride:false}
 ]};
test('GPU replay keeps the complete ordered observation stream at the admission limit',async()=>{
 const events=Array.from({length:20000},(_,i)=>({...sample,id:'fixture-'+i,verification:i%2?'verified':'pending_restart'}));
 const blocked=await replayGpuMemorySignals({events:[...events,sample]});
 assert.equal(blocked.status,'BLOCKED');
 assert.equal(blocked.process,undefined);
 const result=await replayGpuMemorySignals({events});
 assert.equal(result.status,'INCOMPLETE',JSON.stringify(result.diagnostics));
 assert.equal(result.process.error,null);
 assert.equal(result.summary.actualMemoryReads,events.length);
 assert.equal(result.summary.parsedPresentation,events.length);
 assert.equal(result.summary.physicalReceipts,0);
 assert.equal(result.evidence.length,events.length);
 for(const [i,row] of result.evidence.entries()){
  assert.equal(row.eventId,events[i].id);
  assert.equal(row.state.status,i%2?'已生效':'请重启');
  assert.equal(row.feedback.bindingVerified,false);
 }
});
test('GPU memory and explicitly retained replay provide the same evidence',async t=>{
 const scratch=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');
 t.after(()=>scratch.remove());
 const workDir=path.join(scratch.root,'formal');
 const events=[sample,{...sample,provider:'intel-gmm'}];
 const memory=await replayGpuMemorySignals({events});
 const formal=await replayGpuMemorySignals({events,workDir});
 assert.equal(formal.status,'INCOMPLETE');
 assert.deepEqual(formal.evidence,memory.evidence);
 assert.deepEqual(formal.summary,memory.summary);
 const raw=JSON.parse(fs.readFileSync(path.join(workDir,'consumer-result.json'),'utf8'));
 assert.equal(raw.requests.length,events.length);
 assert.equal(raw.rows[0].state.status,'已生效');
 assert.equal(raw.rows[1].state.parsed,false);
});
test('actual current GPU bridge and IPC consume reviewed log scalars in memory; missing bindings cannot pass archive replay',async()=>{const r=await runGpuLogRegressions({repoRoot});assert.equal(r.status,'PASS',JSON.stringify(r.cases));assert.equal(r.cases.length,12);assert.equal(r.archiveReplayStatus,'INCOMPLETE');assert(r.sourceHashes.some(x=>x.path==='src/bridge/gpuDedicatedMemory.ts'));assert(r.sourceHashes.some(x=>x.path==='src/bridge/ipc.ts'));assert.equal(r.sourceChanges.length,0);});
test('empty events and repository-local work cannot execute or write a consumer receipt',async()=>{const resultFile=path.join(repoRoot,'result.json');const before=fs.existsSync(resultFile)?fs.readFileSync(resultFile):null;const empty=await replayGpuMemorySignals({repoRoot,events:[]});assert.equal(empty.status,'BLOCKED');assert.equal(empty.process,undefined);const bad=await replayGpuMemorySignals({repoRoot,events:[{domain:'performance',event:'machine-capability',capability:'gpu.dedicatedMemory',ok:false,available:false}],workDir:repoRoot});assert.equal(bad.status,'BLOCKED');assert.equal(bad.process,undefined);assert.deepEqual(fs.existsSync(resultFile)?fs.readFileSync(resultFile):null,before);});
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
