import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {getSupplementalAdapter} from '../../ymcc_sim/global/controller-coordinator-lifecycle/supplemental.mjs';
import {failedStartCase,inspectFailedStartSelection,selectFailedStartFixture} from './failed_start_selection.mjs';

const fixture=fs.readFileSync(new URL('./fixture.cpp',import.meta.url),'utf8');
const start=` cases.push_back({{"name","${failedStartCase}"}});`;
const end=' for(const bool naturalOrder:{false,true}){';
const reviewed=JSON.parse(fs.readFileSync(new URL('../../ymcc_sim/global/controller-coordinator-pipe/r3-terminal26-switch-expectations.json',import.meta.url),'utf8'));
const originalGrammar=reviewed.cases.find(row=>row.name===failedStartCase).grammar;

test('the private fixture routes one case and retains the exact original case code',()=>{
 const projected=selectFailedStartFixture(fixture), from=fixture.indexOf(start), to=fixture.indexOf(end,from);
 assert(projected.text.includes(fixture.slice(from,to)));
 assert.equal(projected.text.split(start).length,2);
 assert(projected.text.includes('if(cliBoundaryOnly==5){runSelectedFailedStart();return;}'));
 assert(projected.text.includes('static void switchRecoveryCases(int cliBoundaryOnly=5)'));
 assert.equal(projected.receipt.assertionsModified,false);
 assert.equal(projected.receipt.sourceCaptureModified,false);
});

test('missing or ambiguous original case or dispatch is not projected',()=>{
 for(const bad of [fixture.replace(start,''),fixture+start,fixture.replace('if(cliBoundaryOnly && cliBoundaryOnly!=4){','')])
  assert.throws(()=>selectFailedStartFixture(bad),/FAILED_START_.*ANCHOR/);
});

function example(){
 const timeline=['failed-start-candidate','failed-start-at9999','failed-start-at10000-before-reserve','failed-start-fallback-spent','failed-start-healthy-final']
  .map((stage,i)=>({stage,requestId:1,elapsedMs:[0,9999,10000,10000,10000][i],
   remainingMs:[30000,20001,20000,20000,0][i],phase:i===4?'success':'verifying',
   fallbackAttempts:i<3?0:1,episodeAttempts:i<3?0:1,spent:i>=3,stopCount:i<3?1:2,createCount:i<3?1:2}));
 return [{mode:'switch-recovery',exitCode:0,result:{status:'PASS',forbiddenIo:0,failures:[],checks:originalGrammar.length,
  cases:[{name:failedStartCase,timeline,cleanup:{hostHandle:false,prepared:false,quarantined:false,
   active:false,creationPossible:false,journalActive:false,routeArmed:false,readPaused:false,personaHandoffActive:false,startBlocked:false,transportFault:false,epoch:0,runId:''}}],
  assertionTrace:originalGrammar.map((label,i)=>({case:failedStartCase,assertion:reviewed.labels[label],checkIndex:i+1,passed:true}))}}];
}

test('only the original selected case with the actual assertion trace and release qualifies',()=>{
 assert.equal(inspectFailedStartSelection(example()).status,'PASS');
 for(const mutate of [r=>r[0].result.cases.push(r[0].result.cases[0]),r=>r[0].result.assertionTrace.pop(),
  r=>r[0].result.assertionTrace[1].passed=false,r=>r[0].result.cases[0].timeline.pop(),
  r=>r[0].result.assertionTrace[1].assertion='unrelated passing assertion',
  r=>r[0].result.cases[0].cleanup.hostHandle=true,r=>r[0].exitCode=3,r=>r[0].result.forbiddenIo=1]){
  const rows=example();mutate(rows);assert.equal(inspectFailedStartSelection(rows).status,'FAIL');
 }
});

test('a green trace cannot override failed-start timing, ownership or teardown evidence',()=>{
 for(const [label,mutate] of [
  ['early charge',r=>{r.timeline[1].fallbackAttempts=1;}],
  ['late inspection',r=>{r.timeline[2].elapsedMs=10001;}],
  ['renewed deadline',r=>{r.timeline[3].remainingMs=30000;}],
  ['different request',r=>{r.timeline[4].requestId=2;}],
  ['second shared attempt',r=>{r.timeline[4].episodeAttempts=2;}],
  ['early stop',r=>{r.timeline[2].stopCount++;}],
  ['missing replacement create',r=>{r.timeline[3].createCount--;}],
  ['late duplicate create',r=>{r.timeline[4].createCount++;}],
  ['active target',r=>{r.cleanup.active=true;}],
  ['creation privilege retained',r=>{r.cleanup.creationPossible=true;}],
  ['journal retained',r=>{r.cleanup.journalActive=true;}],
  ['route still armed',r=>{r.cleanup.routeArmed=true;}],
  ['read still paused',r=>{r.cleanup.readPaused=true;}],
  ['persona handoff still active',r=>{r.cleanup.personaHandoffActive=true;}],
  ['start protection still blocked',r=>{r.cleanup.startBlocked=true;}],
  ['transport fault retained',r=>{r.cleanup.transportFault=true;}],
  ['transport fault evidence missing',r=>{delete r.cleanup.transportFault;}],
  ['retired epoch retained',r=>{r.cleanup.epoch=1;}],
  ['retired run identity retained',r=>{r.cleanup.runId='old-run';}],
  ['cleanup fact missing',r=>{delete r.cleanup.routeArmed;}],
 ]){
  const rows=example();mutate(rows[0].result.cases[0]);
  assert.equal(inspectFailedStartSelection(rows).status,'FAIL',label);
 }
});

test('malformed receipts and process errors are rejected without throwing',()=>{
 for(const mutate of [r=>r[0].result.cases={},r=>r[0].result.failures='',
  r=>r[0].result.assertionTrace={length:22},r=>{r[0].error={code:'EIO'};}]){
  const rows=example();mutate(rows);
  assert.equal(inspectFailedStartSelection(rows).status,'FAIL');
 }
});

test('the canonical adapter only selects the native case and rejects managed or unknown input',()=>{
 const plan=getSupplementalAdapter({caseName:failedStartCase,planning:true});
 assert.equal(plan.id,'controller.coordinator-lifecycle');
 assert.deepEqual(plan.args.slice(-6),['--suite','switch-recovery','--case',failedStartCase,'--native-optimization','Od']);
 assert.deepEqual(plan.selectionDetails.expectedCases,[failedStartCase]);
 assert.equal(plan.selectionDetails.nativeOptimization,'Od');
 for(const file of ['native/main.cpp','tools/fixtures/input_coordinator_lifecycle/pipe_cases.inc'])
  assert.equal(plan.evidenceInputs.filter(input=>input===file).length,1);
 assert.equal(plan.evidenceInputs.filter(file=>file==='tools/ymcc_sim/global/controller-coordinator-pipe/r3-terminal26-switch-expectations.json').length,1);
 assert.equal(plan.cacheAcceptance,false);
 assert.throws(()=>getSupplementalAdapter({caseName:failedStartCase,planning:true,managedDll:'wrong.dll'}),/FAILED_START_REQUIRES_NATIVE_ONLY/);
 assert.throws(()=>getSupplementalAdapter({caseName:failedStartCase}),/INHERITED_FUTURE_DEADLINE_REQUIRED/);
 assert.throws(()=>getSupplementalAdapter({caseName:failedStartCase+':unknown',planning:true}),/UNKNOWN_COORDINATOR_CASE/);
});
