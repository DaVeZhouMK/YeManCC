import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {readNativeExitTools} from './tool-profile.mjs';
import {readBoundedChildReceipt} from './receipts.mjs';
import {compositionArtifactRows} from '../controller-signal-evidence/owned-cleanup-composition-receipts.mjs';
export const MODULE='tools/ymcc_sim/global/controller-host-exit';
export const nativeExitCaseLimitMs=900000;
export const REPO=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\uFEFF/,''));
export const contract=read(new URL('./contract.json',import.meta.url));
export const sourceInputs=Object.freeze([...new Set([...contract.sourceFiles,...['adapter.mjs','run.mjs','receipts.mjs','fixed-build-receipts.mjs','current-reference.mjs','contract.json','tool-profile.mjs','tool-profile.json'].map(n=>MODULE+'/'+n)])].sort());
const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
export function completionDependencyMismatches(scope,sources){
 const pins=scope?.dependencyHashes;
 assert(scope?.schemaVersion===1&&pins&&typeof pins==='object'&&!Array.isArray(pins)&&Object.keys(pins).length,'NATIVE_EXIT_GATE_DEPENDENCY_CONTRACT');
 return Object.entries(pins).flatMap(([name,expected])=>{
  assert(Object.hasOwn(sources,name)&&/^[a-f0-9]{64}$/.test(expected)&&/^[a-f0-9]{64}$/.test(sources[name]),'NATIVE_EXIT_GATE_DEPENDENCY_UNDECLARED:'+name);
  const actual=sources[name];
  return actual===expected?[]:[{path:name,expectedSha256:expected,actualSha256:actual}];
 });
}
export function historicalArtifactRows(repo=REPO,scope=read(path.join(repo,contract.completionContract))){
 const direct=[...contract.originalEvidence,contract.historicalFailure,scope.historicalMain,{path:scope.syntaxR2Provenance.receipt,sha256:scope.syntaxR2Provenance.receiptRawSha256}];
 const issues=[];
 for(const row of direct){
  assert(row&&path.win32.isAbsolute(row.path)&&/^[a-f0-9]{64}$/.test(row.sha256),'NATIVE_EXIT_HISTORICAL_PIN_INVALID');
  let actual;
  try{actual=createHash('sha256').update(readBoundedChildReceipt(row.path)).digest('hex');}catch(error){
   const reason=error.message.match(/^NATIVE_EXIT_ACTUAL_CHILD_RECEIPT_(PATH|LIMIT|CHANGED):/)?.[1];
   issues.push({path:row.path,status:error.code==='ENOENT'?'MISSING':'UNREADABLE',code:reason??error.code??null});continue;
  }
  if(actual!==row.sha256)issues.push({path:row.path,status:'HASH_MISMATCH',expected:row.sha256,actual});
 }
 if(issues.length)throw Error('NATIVE_EXIT_HISTORICAL_DIRECT_PRECHECK:'+JSON.stringify(issues));
 const composition=compositionArtifactRows(repo);
 const seen=new Map();
 for(const row of composition)if(hash(row.path)!==row.sha256)throw Error('NATIVE_EXIT_ARTIFACT_CHANGED:'+row.path);
 for(const row of [...composition,...direct]){
  const key=path.win32.resolve(row.path).toLowerCase(),prior=seen.get(key);
  if(prior&&prior.sha256!==row.sha256)throw Error('NATIVE_EXIT_ARTIFACT_CONFLICT');
  seen.set(key,{path:row.path,sha256:row.sha256});
 }
 return [...seen.values()];
}
export function artifactRows(repo=REPO,tools){
 // A missing historical pin must block registration before reading the tool closure.
 const historical=historicalArtifactRows(repo);
 const verifiedTools=tools===undefined?readNativeExitTools(repo):tools;
 const seen=new Map();for(const r of [...verifiedTools.files,...historical]){const k=path.win32.resolve(r.path).toLowerCase(),prior=seen.get(k);if(prior&&prior.sha256!==r.sha256)throw Error('NATIVE_EXIT_ARTIFACT_CONFLICT');seen.set(k,r);}return [...seen.values()];
}
export function getControllerHostExitAdapters(){
 let artifacts=[],blockedReason;
 try{
  const scope=read(path.join(REPO,contract.completionContract));
  const sources=Object.fromEntries(sourceInputs.filter(n=>Object.hasOwn(scope?.dependencyHashes??{},n)).map(n=>[n,hash(path.join(REPO,n))]));
  const mismatches=completionDependencyMismatches(scope,sources);
  if(mismatches.length)throw Error('NATIVE_EXIT_GATE_DEPENDENCY_PRECHECK:'+mismatches.map(r=>r.path).join(','));
  artifacts=artifactRows().map(r=>r.path);
 }catch(e){blockedReason=e.message;}
 return [{id:contract.id,domain:'controller',title:'Actual owned Host exit retirement, complete cleanup/Ensure and both completion callsites',kind:'node',path:MODULE+'/run.mjs',args:['--out','{outDir}/host-exit-owned'],profiles:['desktop','full'],timeoutMs:nativeExitCaseLimitMs,inheritExecutionDeadline:true,scope:'behavioral-mock',evidenceInputs:sourceInputs,artifactInputs:artifacts,...(blockedReason?{blockedReason}:{}),resultFiles:['host-exit-owned/result.json'],lifecycleContract:{schemaVersion:1,features:[{id:'controller.native-host-local-exit',persistence:'persistent',rationale:'The virtual Host, pipe and callbacks own resident resources across focus/power events; this exit case proves scoped local returns and leaves persistent recovery incomplete.',sourceInputs:['native/main.cpp','native/input_host_exit_retirement.h','native/input_host_exit_owner_runtime.h','native/input_host_pipe_transport.h'],resources:['resident-processes','threads','streams','handles'],evidenceFile:'host-exit-owned/result.json'}]},boundary:'Actual source with private real child processes, creation threads, cleanup threads, checked Close and real pipe Runtime. SDK/physical protocol and other-module/UI cleanup are named memory leaves. Permanent OS stalls, complete main, driver/OEM/HidHide/physical return and ON sleep remain unaccepted.'}];
}
