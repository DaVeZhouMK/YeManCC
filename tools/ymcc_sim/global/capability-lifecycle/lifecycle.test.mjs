import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {simulationCorePath} from '../release-host-environment.mjs';
import {auditLifecycleAcceptance,applyLifecycleVerdict,lifecycleContractFingerprint,normalizeLifecycleContract,readLifecycleExecutionReceipts,EXIT_REQUIREMENTS,PERSISTENT_REQUIREMENTS} from './index.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
const prefix='ymcc-lifecycle-gate-controls-';
function directoryIdentity(dir) {
 const stat=fs.lstatSync(dir,{bigint:true});
 assert(stat.isDirectory()&&!stat.isSymbolicLink()&&path.relative(dir,fs.realpathSync.native(dir))==='','Redirected lifecycle control directory: '+dir);
 return stat;
}

// Synthetic gate inputs, never product acceptance. Real consumers are separate adapters.
function fixture(t) {
 const parent=simulationCorePath('Workspace'),parentIdentity=directoryIdentity(parent);
 const root=fs.mkdtempSync(path.join(parent,prefix)),rootIdentity=directoryIdentity(root);
 t.after(()=>{
   assert.equal(path.dirname(root),parent);assert(path.basename(root).startsWith(prefix));
   for(const [dir,expected] of [[parent,parentIdentity],[root,rootIdentity]]){
     const current=directoryIdentity(dir);
     assert(current.dev===expected.dev&&current.ino===expected.ino,'Lifecycle control directory identity changed: '+dir);
   }
   fs.rmSync(root,{recursive:true});
 });
 const write=(file,value)=>{const target=path.join(root,file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,typeof value==='string'?value:JSON.stringify(value));return target;};
 const feature={id:'fixture.resident',persistence:'persistent',rationale:'Synthetic gate control: owns a resident window and retains event subscriptions across power generations.',sourceInputs:['src/resident.ts'],resources:['windows','timers','subscriptions'],evidenceFile:'lifecycle/result.json'};
 const adapter={id:'fixture.resident-lifecycle',path:'tools/fixture.mjs',evidenceInputs:['src/resident.ts','tools/ymcc_sim/global/capability-lifecycle/index.mjs'],resultFiles:[feature.evidenceFile],lifecycleContract:{schemaVersion:1,features:[feature]}};
 const sourceInputs=[adapter.path,...adapter.evidenceInputs].map(file=>({path:file,sha256:sha(file),status:'OK'}));
 for (const file of sourceInputs) write(file.path,file.path);
 const requirements=[...EXIT_REQUIREMENTS,...PERSISTENT_REQUIREMENTS];
 const evidence={status:'PASS',sourceHashes:{'src/resident.ts':sha('src/resident.ts')},cases:requirements.map(id=>({id,passed:true})),lifecycleEvidence:{schemaVersion:1,contractFingerprint:lifecycleContractFingerprint(adapter.lifecycleContract),features:[{id:feature.id,observations:requirements.map(requirement=>({requirement,caseId:requirement,passed:true,measurements:{remainingOwnedResources:{windows:0,timers:0,subscriptions:0},ownerRevoked:true,bounded:true,fallbackExercised:true,fallbackOwnedOnly:true,lateCallbacksDelivered:2,restartsAfterExit:0,desiredEnabled:requirement!=='explicitOffStaysOff',recovered:true,healthObserved:true,currentGeneration:true,attempts:2,maxAttempts:3,unconfirmedWritesReplayed:0,sleepObserved:true,readyGranted:true,limitReached:true,additionalStarts:0,explicitOffHonored:true}}))}]}};
 const caseDir=path.join(root,'runs','r1','cases',adapter.id);
 const result={id:adapter.id,status:'PASS',exitCode:0,evidenceDir:caseDir,sourceInputs,structuredEvidence:[]};
 const save=()=>{const file=write(path.relative(root,path.join(caseDir,feature.evidenceFile)),evidence);result.structuredEvidence=[{path:file,sha256:sha(fs.readFileSync(file)),failed:false}];};
 const audit=(options={})=>{save();return auditLifecycleAcceptance({repoRoot:root,adapters:[adapter],results:[result],...options});};
 const observation=id=>evidence.lifecycleEvidence.features[0].observations.find(row=>row.requirement===id);
 return {root,write,feature,adapter,evidence,result,save,audit,observation};
}
test('disk admission skips lifecycle receipts for both roles without file access',t=>{
 const feature={id:'fixture.resident',persistence:'persistent',rationale:'Synthetic memory-only control for skipped lifecycle execution.',sourceInputs:['src/resident.ts'],resources:['windows'],evidenceFile:'lifecycle/result.json',requiredComponents:['fixture.component']};
 const parent={id:'fixture.parent',lifecycleContract:{schemaVersion:1,features:[feature]}};
 const component={id:'fixture.component',lifecycleComponent:{featureId:feature.id,parentAdapterId:parent.id,persistence:'persistent',role:'native-exit-component',rationale:feature.rationale,sourceInputs:['src/component.ts'],resources:['windows'],evidenceFile:'component/result.json',fullPersistentAcceptance:false}};
 const reason='BUDGET_INSUFFICIENT_DISK_SPACE';
 const results=[parent,component].map(({id})=>({id,status:'NOT_RUN_DISK_SPACE',reason,executedThisRun:false,actualPassedThisRun:false}));
 for(const method of ['readFileSync','realpathSync','mkdirSync'])t.mock.method(fs,method,()=>{throw Error('UNEXPECTED_EVIDENCE_IO:'+method);});
 const report=auditLifecycleAcceptance({adapters:[parent,component],results,requireAll:true});
 assert.equal(report.status,'INCOMPLETE');
 assert.equal(report.softwareAcceptance,false);
 assert.equal(report.executedTests,0);
 assert.deepEqual(report.features[0].diagnostics,[{code:'LIFECYCLE_RUNTIME_NOT_RUN',reason}]);
 assert.deepEqual(report.components[0].diagnostics,[{code:'LIFECYCLE_COMPONENT_NOT_RUN',reason}]);
 assert.equal(report.components[0].componentExecutionStatus,'NOT_RUN');
});
test('synthetic complete evidence passes only the declared software scope',t=>{const f=fixture(t),r=f.audit();assert.equal(r.status,'PASS');assert.equal(r.softwareAcceptance,true);assert.equal(r.physicalHardwareAcceptance,false);assert.equal(r.executedTests,0);});
test('missing classification is open, and blocks a full gate even if every process exited 0',t=>{const f=fixture(t);delete f.adapter.lifecycleContract;const r=f.audit({requireAll:true});assert.equal(r.status,'INCOMPLETE');assert.deepEqual(r.unclassifiedAdapterIds,[f.adapter.id]);assert.equal(applyLifecycleVerdict({status:'PASS_SELECTED_SCOPE',exitCode:0},r,{requireAll:true}).exitCode,10);});
test('unknown persistence cannot be admitted as a one-shot default',t=>{const f=fixture(t);f.feature.persistence='unknown';assert.equal(f.audit().status,'INCOMPLETE');});
test('persistent subscriptions cannot be relabelled as one-shot',t=>{const f=fixture(t);f.feature.persistence='one-shot';assert.throws(()=>normalizeLifecycleContract(f.adapter.lifecycleContract),/PERSISTENT_RESOURCE_MISCLASSIFIED/);});
test('a remaining notification window fails despite producer PASS',t=>{const f=fixture(t);f.observation('destroyOnExit').measurements.remainingOwnedResources.windows=1;assert.equal(f.audit().status,'FAIL');});
test('omitting a resource count cannot masquerade as destruction',t=>{const f=fixture(t);delete f.observation('destroyOnExit').measurements.remainingOwnedResources.subscriptions;assert.equal(f.audit().status,'FAIL');});
test('unbounded graceful close cannot meet forced destruction',t=>{const f=fixture(t);f.observation('destroyWhenStopStalls').measurements.fallbackExercised=false;assert.equal(f.audit().status,'FAIL');});
test('destroying nonowned resources is rejected',t=>{const f=fixture(t);f.observation('destroyWhenStopStalls').measurements.fallbackOwnedOnly=false;assert.equal(f.audit().status,'FAIL');});
test('late callbacks must actually be delivered, not merely absent',t=>{const f=fixture(t);f.observation('preventResurrectionAfterExit').measurements.lateCallbacksDelivered=0;assert.equal(f.audit().status,'FAIL');});
test('a late callback restart fails the exit gate',t=>{const f=fixture(t);f.observation('preventResurrectionAfterExit').measurements.restartsAfterExit=1;assert.equal(f.audit().status,'FAIL');});
test('user OFF must remain OFF during recovery callbacks',t=>{const f=fixture(t);f.observation('explicitOffStaysOff').measurements.desiredEnabled=true;assert.equal(f.audit().status,'FAIL');});
test('requested or connected without observed health is rejected',t=>{const f=fixture(t);f.observation('recoverAfterSleep').measurements.healthObserved=false;assert.equal(f.audit().status,'FAIL');});
test('a stale power or Steam generation cannot prove recovery',t=>{const f=fixture(t);f.observation('recoverAfterSleep').measurements.currentGeneration=false;assert.equal(f.audit().status,'FAIL');});
test('a raw resume event without committed Ready cannot prove recovery',t=>{const f=fixture(t);f.observation('recoverAfterSleep').measurements.readyGranted=false;assert.equal(f.audit().status,'FAIL');});
test('retry budget overflow and uncertain write replay are rejected',t=>{const f=fixture(t);f.observation('recoverAfterTransientFailure').measurements.attempts=4;f.observation('recoverAfterTransientFailure').measurements.unconfirmedWritesReplayed=1;assert.equal(f.audit().status,'FAIL');});
test('fatal/off and crash limit protections remain mandatory',t=>{const f=fixture(t);f.observation('respectRecoveryLimits').measurements.additionalStarts=1;assert.equal(f.audit().status,'FAIL');});
test('missing or duplicated lifecycle observations cannot pass',t=>{const f=fixture(t);f.evidence.lifecycleEvidence.features[0].observations.pop();assert.equal(f.audit().status,'FAIL');f.evidence.lifecycleEvidence.features[0].observations.push(f.observation('destroyOnExit'));assert.equal(f.audit().status,'FAIL');});
test('a named receipt must point to a unique actually passing business case',t=>{const f=fixture(t);f.evidence.cases.find(row=>row.id==='destroyOnExit').passed=false;assert.equal(f.audit().status,'FAIL');});
test('stale product source invalidates an otherwise green receipt',t=>{const f=fixture(t);f.write('src/resident.ts','changed current source');const r=f.audit();assert.equal(r.status,'INCOMPLETE');assert.equal(r.features[0].diagnostics[0].code,'LIFECYCLE_SOURCE_CHANGED');});
test('a changed ownership contract invalidates old lifecycle evidence',t=>{const f=fixture(t);f.feature.rationale+=' changed';assert.equal(f.audit().status,'INCOMPLETE');});
test('changed raw evidence, missing hash binding, and missing gate source are rejected',t=>{const f=fixture(t);f.save();fs.appendFileSync(f.result.structuredEvidence[0].path,' ');assert.equal(auditLifecycleAcceptance({repoRoot:f.root,adapters:[f.adapter],results:[f.result]}).status,'INCOMPLETE');f.adapter.evidenceInputs.pop();assert.equal(f.audit().status,'INCOMPLETE');});
test('reference-only product declarations cannot count as executed source',t=>{const f=fixture(t);f.result.sourceInputs=f.result.sourceInputs.filter(row=>row.path!=='src/resident.ts');assert.equal(f.audit().status,'INCOMPLETE');});
test('an old result lacking runtime lifecycle proof cannot pass',t=>{const f=fixture(t);delete f.evidence.lifecycleEvidence;assert.equal(f.audit().status,'INCOMPLETE');});
test('existing nonzero and UNKNOWN verdicts remain unchanged',t=>{const f=fixture(t),r=f.audit();for(const exitCode of [2,10,34]){const old={status:'ORIGINAL_FAILURE_OR_UNKNOWN',exitCode};assert.equal(applyLifecycleVerdict(old,r,{requireAll:true}),old);}});
test('a targeted unrelated test keeps its original scoped verdict, with lifecycle explicitly unassessed',t=>{const f=fixture(t);delete f.adapter.lifecycleContract;const r=f.audit();const old={status:'PASS_SELECTED_SCOPE',exitCode:0};assert.equal(r.softwareAcceptance,false);assert.equal(applyLifecycleVerdict(old,r),old);});
test('receipt reader preserves caller order and anchors evidence to each original case',t=>{const f=fixture(t);const mk=(name,status)=>f.write('runs/'+name+'/result.json',{tool:'ymcc_sim-global',schemaVersion:1,mode:'run',results:[{...f.result,status,evidenceDir:'UNTRUSTED'}]});const r=readLifecycleExecutionReceipts([mk('a','PASS'),mk('b','FAIL')]);assert.equal(r[0].status,'FAIL');assert.equal(r[0].evidenceDir,path.join(f.root,'runs','b','cases',f.result.id));});

test('UNKNOWN with passed=true is missing proof, not lifecycle success',t=>{const f=fixture(t);f.evidence.status='UNKNOWN';assert.equal(f.audit().status,'INCOMPLETE');});
test('contradictory failing verdict or failed count cannot be hidden by a PASS status',t=>{const f=fixture(t);f.evidence.verdict='FAIL';f.evidence.failedCount=1;assert.equal(f.audit().status,'INCOMPLETE');});

test('explicit OFF may retain inert controller listeners while never restarting the feature',t=>{const f=fixture(t);const m=f.observation('explicitOffStaysOff').measurements;m.remainingOwnedResources.subscriptions=8;delete m.ownerRevoked;assert.equal(f.audit().status,'PASS');});
import {normalizeLifecycleComponent} from './index.mjs';
// Component controls remain synthetic. They cannot provide product acceptance.
function componentFixture(f){
 const declaration={featureId:f.feature.id,parentAdapterId:f.adapter.id,persistence:'persistent',role:'native-exit-component',rationale:'Synthetic component control: owns resident resources under the same reviewed persistent parent.',sourceInputs:['src/component.ts'],resources:['resident-windows','periodic-timers'],evidenceFile:'component/result.json',fullPersistentAcceptance:false};
 const adapter={id:'fixture.native-component',path:'tools/component-fixture.mjs',evidenceInputs:['src/component.ts','tools/ymcc_sim/global/capability-lifecycle/index.mjs'],resultFiles:[declaration.evidenceFile],lifecycleComponent:declaration};
 const sourceInputs=[adapter.path,...adapter.evidenceInputs].map(file=>({path:file,sha256:sha(file),status:'OK'}));for(const row of sourceInputs)f.write(row.path,row.path);
 const raw={status:'PASS',passed:true,fullPersistentAcceptance:false,lifecycleComponent:{featureId:declaration.featureId,parentAdapterId:declaration.parentAdapterId,persistence:declaration.persistence,role:declaration.role},sourceHashes:{'src/component.ts':sha('src/component.ts')},cases:[{id:'synthetic-native-exit',passed:true}]};
 const caseDir=path.join(f.root,'runs','r1','cases',adapter.id),result={id:adapter.id,status:'PASS',exitCode:0,evidenceDir:caseDir,sourceInputs,structuredEvidence:[]};
 const save=()=>{const file=f.write(path.relative(f.root,path.join(caseDir,declaration.evidenceFile)),raw);result.structuredEvidence=[{path:file,sha256:sha(fs.readFileSync(file)),failed:false}];};
 return {adapter,declaration,raw,result,save};
}
function requireComponent(f,c){f.feature.requiredComponents=[c.adapter.id];f.evidence.lifecycleEvidence.contractFingerprint=lifecycleContractFingerprint(f.adapter.lifecycleContract);}
function jointAudit(f,c,options={}){f.save();c.save();return auditLifecycleAcceptance({repoRoot:f.root,adapters:[f.adapter,c.adapter],results:[f.result,c.result],requireAll:true,...options});}
test('reviewed components are classified under their parent without becoming independent features',t=>{const f=fixture(t),c=componentFixture(f),r=jointAudit(f,c);assert.equal(r.components.length,1);assert.equal(r.unclassifiedAdapterIds.length,0);assert.equal(r.features.length,1);assert.equal(r.components[0].componentExecutionStatus,'PASS');assert.equal(r.components[0].fullFeatureAcceptance,false);assert.equal(r.status,'INCOMPLETE');});
test('a passing component alone cannot pass a full lifecycle gate',t=>{const f=fixture(t),c=componentFixture(f);c.save();const r=auditLifecycleAcceptance({repoRoot:f.root,adapters:[c.adapter],results:[c.result],requireAll:true});assert.equal(r.status,'INCOMPLETE');assert.equal(r.components[0].componentExecutionStatus,'PASS');assert.equal(r.components[0].parentAcceptance,'INCOMPLETE');});
test('explicit parent requirements consume current passing components in addition to all seven original observations',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);const r=jointAudit(f,c);assert.equal(r.status,'PASS');assert.equal(r.features[0].requirements.length,7);assert.equal(r.features[0].componentRequirements[0].status,'PASS');assert.equal(r.components[0].fullFeatureAcceptance,true);});
test('component success cannot replace a missing parent recovery observation',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);f.evidence.lifecycleEvidence.features[0].observations=f.evidence.lifecycleEvidence.features[0].observations.filter(row=>row.requirement!=='recoverAfterTransientFailure');const r=jointAudit(f,c);assert.equal(r.status,'FAIL');assert.equal(r.components[0].componentExecutionStatus,'PASS');assert.equal(r.components[0].fullFeatureAcceptance,false);});
test('missing required component execution keeps a green parent incomplete',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);const r=jointAudit(f,c,{results:[f.result]});assert.equal(r.status,'INCOMPLETE');assert.equal(r.features[0].status,'INCOMPLETE');});
test('failed original component execution cannot be converted to parent success',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);c.result.status='FAIL';c.result.exitCode=2;const r=jointAudit(f,c);assert.equal(r.status,'FAIL');assert.equal(r.components[0].componentExecutionStatus,'FAIL');});
test('source drift in a passing component invalidates the combined feature',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);f.write('src/component.ts','changed component source');const r=jointAudit(f,c);assert.equal(r.status,'INCOMPLETE');assert(r.components[0].diagnostics.some(row=>row.code==='LIFECYCLE_COMPONENT_SOURCE_CHANGED'));});
test('unbound or changed raw component evidence cannot pass',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);f.save();c.save();fs.appendFileSync(c.result.structuredEvidence[0].path,' ');const r=auditLifecycleAcceptance({repoRoot:f.root,adapters:[f.adapter,c.adapter],results:[f.result,c.result],requireAll:true});assert.equal(r.status,'INCOMPLETE');assert(r.components[0].diagnostics.some(row=>row.code==='LIFECYCLE_COMPONENT_RAW_EVIDENCE_NOT_BOUND'));});
test('component source must be reported by the actual consumer',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);delete c.raw.sourceHashes['src/component.ts'];assert.equal(jointAudit(f,c).status,'INCOMPLETE');});
test('missing component gate-source binding is not tolerated',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);c.adapter.evidenceInputs=c.adapter.evidenceInputs.filter(file=>!file.endsWith('/index.mjs'));assert.equal(jointAudit(f,c).status,'INCOMPLETE');});
test('component identity cannot be borrowed from another feature',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);c.raw.lifecycleComponent.featureId='fixture.other-feature';assert.equal(jointAudit(f,c).status,'INCOMPLETE');});
test('component declaration requires a reviewed ownership rationale',t=>{const f=fixture(t),c=componentFixture(f);delete c.declaration.rationale;assert.equal(jointAudit(f,c).status,'FAIL');});
test('component cannot claim whole-feature or product acceptance',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);c.raw.fullProductAcceptance=true;assert.equal(jointAudit(f,c).status,'INCOMPLETE');c.declaration.fullPersistentAcceptance=true;assert.throws(()=>normalizeLifecycleComponent(c.declaration,c.adapter.id));});
test('component persistence cannot downgrade a persistent parent',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);c.declaration.persistence='one-shot';c.declaration.resources=['handles'];c.raw.lifecycleComponent.persistence='one-shot';assert.equal(jointAudit(f,c).status,'INCOMPLETE');});
test('explicit resident component resources cannot be classified one-shot',t=>{const f=fixture(t),c=componentFixture(f);c.declaration.persistence='one-shot';assert.throws(()=>normalizeLifecycleComponent(c.declaration,c.adapter.id),/PERSISTENT_RESOURCE_MISCLASSIFIED/);});
test('unknown components are never one-shot by default',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);c.declaration.persistence='unknown';assert.equal(jointAudit(f,c).status,'INCOMPLETE');});
test('required component membership is part of the executed parent contract fingerprint',t=>{const f=fixture(t),c=componentFixture(f),before=lifecycleContractFingerprint(f.adapter.lifecycleContract);f.feature.requiredComponents=[c.adapter.id];assert.notEqual(lifecycleContractFingerprint(f.adapter.lifecycleContract),before);assert.equal(jointAudit(f,c).status,'INCOMPLETE');});
test('duplicate, empty or invalid required component IDs are rejected',t=>{const f=fixture(t);for(const ids of [[],['fixture.child','fixture.child'],['../child']]){f.feature.requiredComponents=ids;assert.throws(()=>normalizeLifecycleContract(f.adapter.lifecycleContract),/REQUIRED_COMPONENTS_INVALID/);}});
test('component parent cannot point to itself or an outside source',t=>{const f=fixture(t),c=componentFixture(f);c.declaration.parentAdapterId=c.adapter.id;assert.throws(()=>normalizeLifecycleComponent(c.declaration,c.adapter.id));c.declaration.parentAdapterId=f.adapter.id;c.declaration.sourceInputs=['../unowned.ts'];assert.throws(()=>normalizeLifecycleComponent(c.declaration,c.adapter.id));});
test('an adapter cannot be both a standalone feature and its own component',t=>{const f=fixture(t),c=componentFixture(f);c.adapter.lifecycleContract=f.adapter.lifecycleContract;assert.equal(jointAudit(f,c).status,'FAIL');});
test('a raw UNKNOWN component producer cannot hide behind passed=true',t=>{const f=fixture(t),c=componentFixture(f);requireComponent(f,c);c.raw.status='UNKNOWN';assert.equal(jointAudit(f,c).status,'INCOMPLETE');});
test('old parent contracts without components keep their original fingerprint shape',t=>{const f=fixture(t),normalized=normalizeLifecycleContract(f.adapter.lifecycleContract);assert(!Object.hasOwn(normalized.features[0],'requiredComponents'));assert.equal(f.audit().status,'PASS');});

const unsuccessfulReceipts={timedOut:true,cancelled:true,skipped:true,executedThisRun:false,actualPassedThisRun:false,exitCode:-1};
function contradictoryReceiptControls(row,accepted) {
 const misaccepted=[];
 for(const [field,value] of Object.entries(unsuccessfulReceipts)){
   row[field]=value;
   if(accepted())misaccepted.push(field);
   delete row[field];
 }
 assert.deepEqual(misaccepted,[]);
}
test('a passing raw producer cannot contradict its own execution outcome',t=>{
 const f=fixture(t);assert.equal(f.audit().status,'PASS');
 contradictoryReceiptControls(f.evidence,()=>{
   const r=f.audit();
   return r.status!=='INCOMPLETE'||!r.features[0].diagnostics.some(row=>row.code==='LIFECYCLE_PRODUCER_NOT_PASS');
 });
});
test('a named recovery case cannot pass without a successful execution',t=>{
 const f=fixture(t),requirement='recoverAfterTransientFailure',row=f.evidence.cases.find(row=>row.id===requirement);
 assert.equal(f.audit().status,'PASS');
 contradictoryReceiptControls(row,()=>{
   const r=f.audit(),check=r.features[0].requirements.find(row=>row.requirement===requirement);
   return r.status!=='FAIL'||!check?.diagnostics.includes('LIFECYCLE_BUSINESS_CASE_NOT_PASS');
 });
});
test('a required component raw result cannot hide a contradictory execution outcome',t=>{
 const f=fixture(t),c=componentFixture(f);requireComponent(f,c);assert.equal(jointAudit(f,c).status,'PASS');
 contradictoryReceiptControls(c.raw,()=>{
   const r=jointAudit(f,c);
   return r.status!=='INCOMPLETE'||!r.components[0].diagnostics.some(row=>row.code==='LIFECYCLE_COMPONENT_PRODUCER_NOT_PASS');
 });
});
test('expected child failure during a successful recovery is not the outcome of the named case',t=>{
 const f=fixture(t),requirement='recoverAfterTransientFailure',row=f.evidence.cases.find(row=>row.id===requirement);
 Object.assign(row,{exitCode:0,timedOut:false,cancelled:false,skipped:false,executedThisRun:true,actualPassedThisRun:true});
 f.observation(requirement).measurements.childExecution={exitCode:37,timedOut:true};
 assert.equal(f.audit().status,'PASS');
});
