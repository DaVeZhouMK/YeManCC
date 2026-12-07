import assert from 'node:assert/strict';import test from 'node:test';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';
import {verifyMode,read,hash} from './contract.mjs';
import {createHash} from 'node:crypto';
const spec=read(path.join(import.meta.dirname,'spec.json')),privateRoot=path.dirname(spec.fault.preExecutionPrediction);
const requiredOriginals=['result.json','managed-runtime-boundary.json','node/node-runtime-boundary.json','owned-managed-execution.json','bridge-host-chain.out'];
const archived=process.env.YMCC_FAN_OFF_ARCHIVED_REVIEW;
const archiveInputs=new Map();
if(archived){
 assert(path.isAbsolute(archived),'ARCHIVED_REVIEW_REQUIRES_ABSOLUTE_PATH');
 const positive=read(path.join(archived,'ARCHIVED-CONTRACT-READBACK.json'));
 const negative=read(path.join(archived,'ARCHIVED-FAULT-ENCODING-READBACK.json'));
 // These archived receipts bind the original spec, not the current source pins.
 const specSha='031972d0bca255db5f368a7f52cb6e77aa068f9cd8b92b1b98d5eb2c3e3f00d0';
 assert.equal(positive.scope,'OFFLINE_ARCHIVED_CONTRACT');
 assert.equal(negative.status,'OFFLINE_ARCHIVED_FAULT_VERIFIED');
 assert.equal(positive.specSha256,specSha);
 assert.equal(negative.specSha256,specSha);
 for(const key of [...spec.modes.map(r=>r.mode),'fault-allowed']){
  const fault=key==='fault-allowed', pins=fault?negative.inputs:positive.rows.find(r=>r.mode===key&&r.fault===false)?.inputs;
  assert.equal(pins?.length,requiredOriginals.length,'ARCHIVED_REVIEW_INPUT_COUNT:'+key);
  archiveInputs.set(key,pins.map(({file,sha256},i)=>{
   const directory=fault?key:'positive-'+key;
   assert(path.isAbsolute(file)&&file.endsWith(path.sep+path.join(directory,requiredOriginals[i])),'ARCHIVED_REVIEW_INPUT_PATH:'+key);
   const bytes=fs.readFileSync(file);
   assert.equal(createHash('sha256').update(bytes).digest('hex'),sha256,'ARCHIVED_REVIEW_INPUT_HASH:'+file);
   return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
  }));
 }
}
const missingOriginals=archived?[]:[...spec.modes.map(({mode})=>'original-'+mode),'fault-allowed'].flatMap(directory=>requiredOriginals.map(file=>path.join(privateRoot,directory,file))).filter(file=>{
 try{fs.accessSync(file,fs.constants.R_OK);return false;}catch(error){if(error.code==='ENOENT'||error.code==='EACCES'||error.code==='EPERM')return true;throw error;}
});
if(missingOriginals.length)throw Error(`EXPLICIT_CHAIN_HISTORICAL_INPUT_UNAVAILABLE: ${missingOriginals.length} missing or unreadable; no contract cases executed\n${missingOriginals.join('\n')}`);
function originalInputs(mode='allowed',fault=false){const key=fault?'fault-allowed':mode,directory=path.join(privateRoot,fault?key:'original-'+mode);
 const [managed,boundary,node,execution,originalOutput]=archived?structuredClone(archiveInputs.get(key)):requiredOriginals.map(file=>read(path.join(directory,file)));
 if(fault){const projected=new TextDecoder('gbk').decode(Buffer.from(spec.fault.expectedTsError,'utf8'));assert.equal(originalOutput.error,projected,'independent byte-encoding projection must match the retained original CSharp text');originalOutput.error=spec.fault.expectedTsError;}
 return{value:{managed,boundary,node,originalOutput,execution},options:{mode,fault,hostSha256:managed.hostAssemblySha256}};
}
function verify(value,options){return verifyMode(value,spec,options);}
function clone(value){return structuredClone(value);}
test(archived?'offline archive: five retained mode receipts and one semantic fault; current Host NOT_RUN':'five actually executed original modes and exact one semantic fault remain accepted',()=>{for(const mode of spec.modes){const{value,options}=originalInputs(mode.mode);assert.equal(verify(value,options).checks,mode.checks);}const{value,options}=originalInputs('allowed',true);assert.equal(verify(value,options).failedChecks[0].name,spec.fault.expectedManagedFailure);});
test('managed missing or reordered original checks are rejected',()=>{const{value,options}=originalInputs();value.managed.checks.reverse();assert.throws(()=>verify(value,options),/ORIGINAL_MANAGED_CHECK_ORDER/);});
test('an unrelated original managed assertion failure is not semantic fault detection',()=>{const{value,options}=originalInputs('allowed',true);value.managed.checks.find(row=>row.name===spec.fault.expectedManagedFailure).passed=true;value.managed.checks[0].passed=false;assert.throws(()=>verify(value,options),/EXACT_ORIGINAL_FAULT_CHECK/);});
test('launch or timeout endpoint cannot stand in for original behavioral fault',()=>{const{value,options}=originalInputs('allowed',true);value.execution.naturalExit=false;assert.throws(()=>verify(value,options),/OWNED_ORIGINAL_CHILD_ENDPOINT/);});
test('runtime boundary denials cannot stand in for semantic fault',()=>{const{value,options}=originalInputs('allowed',true);value.node.denied.push({kind:'FORBIDDEN'});assert.throws(()=>verify(value,options),/NODE_BOUNDARY_DENIAL_OR_TIMER/);});
test('actual HC or native attempts prevent acceptance',()=>{const{value,options}=originalInputs();value.boundary.targetNativeAttempts.push('kernel32');assert.throws(()=>verify(value,options),/MANAGED_BOUNDARY_DENIAL/);});
test('wrong actual loaded Host identity is rejected',()=>{const{value,options}=originalInputs();value.boundary.loadedTargetAssemblies.find(row=>path.basename(row.path)==='YeManFanHost.dll').sha256='0'.repeat(64);assert.throws(()=>verify(value,options),/ACTUAL_LOADED_HOST_IDENTITY/);});
test('an unrelated network connection is rejected',()=>{const{value,options}=originalInputs();value.node.connections[0].host='192.0.2.1';assert.throws(()=>verify(value,options),/OWNED_LOOPBACK_CONNECTIONS/);});
test('missing explicit cancel feedback is rejected',()=>{const{value,options}=originalInputs();value.node.requests[1].response.controlIntentCancelled=false;assert.throws(()=>verify(value,options),/DISABLE_CANCEL_REAL_HTTP_SEAM/);});
test('sleeping or stale native may not enter any control write endpoint',()=>{const{value,options}=originalInputs('sleep');const row=clone(value.node.requests[2]);row.path='/api/enable';value.node.requests.splice(2,0,row);value.node.requests.forEach((request,index)=>request.sequence=index+1);assert.throws(()=>verify(value,options),/FORBIDDEN_CONTROL_AFTER_REFUSAL_OR_FAULT/);});
test('the exact original TS suspended feedback is required for the source fault',()=>{const{value,options}=originalInputs('allowed',true);value.originalOutput.error='compiler failed';assert.throws(()=>verify(value,options),/ORIGINAL_TS_FAULT_FEEDBACK/);});
test('original listener failure and retained timeout resources prevent acceptance',()=>{const{value,options}=originalInputs();value.managed.checks.find(row=>row.name==='cancel-http-listener-stops-within-bound').passed=false;assert.throws(()=>verify(value,options));const another=originalInputs();another.value.node.activeResources.push('Timeout');assert.throws(()=>verify(another.value,another.options),/NODE_BOUNDARY_DENIAL_OR_TIMER/);});

// Strict alternative for a current Host whose original mock resume already finished before client startup.
function existingReadySessionInputs(){
 const input=originalInputs(),requests=input.value.node.requests;
 input.value.node.requests=requests.filter(row=>!['/api/open','/api/open-events'].includes(row.path));input.value.node.requests.forEach((row,i)=>row.sequence=i+1);
 const acquire=input.value.node.requests.find(row=>row.path==='/api/acquire-control'),state=input.value.node.requests.filter(row=>row.path==='/api/state'&&row.sequence<acquire.sequence).at(-1);
 assert(state);state.response.state={...state.response.state,state:'Ready',powerState:'On',openCalled:true,openEventsCalled:true,controlAccepting:true,unknownState:false,hcCloseCleanupPending:false,powerOperationGeneration:2,resumePhaseGeneration:2,powerOperationStatus:'completed',lease:null};return input;
}
test('already-ready session needs exact actual pre-acquire state and retains one acquire/enable',()=>{const{value,options}=existingReadySessionInputs();assert.equal(verify(value,options).controlSessionPath,'existing-ready-session');});
test('no-open admission rejects missing or stale actual session proof',()=>{for(const change of ['missing','generation','open-events','unknown','cleanup']){const{value,options}=existingReadySessionInputs(),acquire=value.node.requests.find(row=>row.path==='/api/acquire-control'),row=value.node.requests.filter(r=>r.path==='/api/state'&&r.sequence<acquire.sequence).at(-1);if(change==='missing')delete row.response.state;else if(change==='generation')row.response.state.powerOperationGeneration=1;else if(change==='open-events')row.response.state.openEventsCalled=false;else if(change==='unknown')row.response.state.unknownState=true;else row.response.state.hcCloseCleanupPending=true;assert.throws(()=>verify(value,options),/EXISTING_READY_SESSION_NOT_PROVEN/);}});
test('unpaired open cannot borrow a ready snapshot',()=>{const{value,options}=existingReadySessionInputs();const row=structuredClone(value.node.requests.find(r=>r.path==='/api/state'));row.path='/api/open';value.node.requests.splice(3,0,row);value.node.requests.forEach((r,i)=>r.sequence=i+1);assert.throws(()=>verify(value,options),/UNPAIRED_OR_REPEATED_SESSION_OPEN/);});
test('already-ready evidence never permits a sleeping-mode control',()=>{const{value,options}=originalInputs('sleep'),ready=existingReadySessionInputs();value.node.requests=ready.value.node.requests;assert.throws(()=>verify(value,options),/FORBIDDEN_CONTROL_AFTER_REFUSAL_OR_FAULT/);});

test('ready reply from another session cannot prove this acquire',()=>{const{value,options}=existingReadySessionInputs(),acquire=value.node.requests.find(r=>r.path==='/api/acquire-control'),proof=value.node.requests.filter(r=>r.path==='/api/state'&&r.sequence<acquire.sequence).at(-1);proof.sessionTokenSha256='f'.repeat(64);assert.throws(()=>verify(value,options),/EXISTING_READY_SESSION_NOT_PROVEN/);});
test('future ready response cannot cure an unproven pre-acquire session',()=>{const{value,options}=existingReadySessionInputs(),acquire=value.node.requests.find(r=>r.path==='/api/acquire-control'),before=value.node.requests.filter(r=>r.path==='/api/state'&&r.sequence<acquire.sequence).at(-1),future=structuredClone(before);before.response.state.controlAccepting=false;value.node.requests.splice(value.node.requests.indexOf(acquire)+1,0,future);value.node.requests.forEach((r,i)=>r.sequence=i+1);assert.throws(()=>verify(value,options),/EXISTING_READY_SESSION_NOT_PROVEN/);});
