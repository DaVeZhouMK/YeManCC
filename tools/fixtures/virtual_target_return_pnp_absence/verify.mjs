import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
const key=file=>path.resolve(file).toLowerCase();
export const VARIANTS=[
 ['Release',null],['Checked',null],
 ['negative-deck-skip-ancestry','neptune/only-exact-local-composite-can-be-excluded'],
 ['negative-enum-error-absent','enumeration/error-before-first'],
 ['negative-property-error-absent','property/read-error'],
 ['negative-observed-id-authority-alphabet','id/opaque-colon-before-live-target'],
 ['negative-forget-family','family/new-epoch-0'],
 ['negative-ps-unclassified-absent','ps/unclassified-generic-root'],
];
export function verifyArtifact(row,expected,receipt=false) {
 assert(row&&path.isAbsolute(row.path)&&/^[a-f0-9]{64}$/i.test(row.sha256),'EVIDENCE_INCOMPLETE: artifact identity');
 assert.equal(key(row.path),key(expected),'EVIDENCE_INCOMPLETE: unexpected artifact path');
 assert.equal(key(fs.realpathSync(row.path)),key(path.resolve(expected)),'EVIDENCE_INCOMPLETE: redirected artifact');
 // Compiler inputs and PE files need only a digest. Retain bytes only
 // for the small JSON receipt parsed by the caller, using the same handle.
 const limit=(receipt?4:128)*1024**2;
 assert(Number.isSafeInteger(row.bytes)&&row.bytes>=0&&row.bytes<=limit,'EVIDENCE_INCOMPLETE: artifact limit');
 const fd=fs.openSync(row.path,'r');
 try{
  const before=fs.fstatSync(fd,{bigint:true});
  assert(before.isFile()&&before.size===BigInt(row.bytes),'EVIDENCE_INCOMPLETE: artifact size');
  const buffer=Buffer.alloc(receipt?row.bytes:Math.min(row.bytes,256*1024));
  const sha=crypto.createHash('sha256');
  for(let offset=0;offset<row.bytes;){
   const start=receipt?offset:0;
   const n=fs.readSync(fd,buffer,start,Math.min(256*1024,row.bytes-offset),null);
   assert(n>0,'EVIDENCE_INCOMPLETE: artifact truncated');
   sha.update(buffer.subarray(start,start+n));
   offset+=n;
  }
  const after=fs.fstatSync(fd,{bigint:true});
  for(const k of ['ino','dev','size','mtimeNs','ctimeNs'])
   assert.equal(after[k],before[k],'EVIDENCE_INCOMPLETE: artifact changed');
  assert.equal(sha.digest('hex'),row.sha256,'EVIDENCE_INCOMPLETE: artifact SHA256');
  if(receipt)return buffer;
 }finally{fs.closeSync(fd);}
}
// Verify while each executable and its raw receipt still exist. Captured
// toolchain authority is a separate requirement of the global runner.
export function pnpSequence(root){
 let positiveCases,index=0;
 function accept(row){
  assert(index<VARIANTS.length,'Unexpected PnP variant');
  assert.equal(row.variant,VARIANTS[index][0],'PnP variant order differs');
  assert.equal(row.positive,index<2,'PnP positive flag differs');

  const requiredCase=VARIANTS[index][1],positive=index<2;
  assert.equal(row.pass,true,'Compiled variant failed: '+row.variant);
  assert.equal(row.requiredCase,requiredCase,'Original semantic case selector required');
  assert(Number.isSafeInteger(row.assertions)&&row.assertions>0,'Actual fixture assertions required');
  verifyArtifact(row.binary,path.join(root,row.variant,'PnpAbsenceFixture.exe'));
  const bytes=verifyArtifact(row.result,path.join(root,row.variant,'RESULT.json'),true);
  const raw=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  assert.equal(raw.caseCount,row.cases,'Raw case count differs from summary');
  assert.equal(raw.assertions,row.assertions,'Raw assertions differ from summary');
  assert.equal(raw.failures.length,row.failureCount,'Raw failures differ from summary');
  assert.equal(raw.cases.length,raw.caseCount);
  const names=raw.cases.map(item=>item.case);
  assert(names.every(name=>typeof name==='string'&&name.length>0));
  assert.equal(new Set(names).size,names.length,'Raw case names must be unique');
  assert(raw.cases.every(item=>typeof item.pass==='boolean'&&Number.isSafeInteger(item.checks)&&item.checks>0));
  const total=raw.cases.reduce((sum,item)=>sum+item.checks,0);
  for(const flag of ['realDeviceApiExecuted','hardwareAccepted','physicalOrOwnershipAuthority','deviceWritesThreadsTimersRetries']) assert.equal(raw[flag],false,'Software scope only: '+flag);
  for(const flag of ['productionReaderCompiledAndExportedNotCalled','productionPsProfileReaderCompiledAndExportedNotCalled']) assert.equal(raw[flag],true,'Actual compile-only API required: '+flag);
  if(positive) {
   assert.equal(row.cases,128,'Complete original and PS positive set required');
   assert.equal(row.assertions,1466,'Complete positive assertions required');
   assert.equal(raw.pass,true);assert.equal(raw.caseFilter,null);assert.equal(row.failureCount,0);
   assert(raw.cases.every(item=>item.pass));
   assert.equal(raw.cases.find(c=>c.case==='neptune/production-bus-predicate')?.checks,40,'Missing Deck bus decisions');
   assert(raw.cases.find(c=>c.case==='neptune/only-exact-local-composite-can-be-excluded')?.checks>=8,'Missing Deck composite decisions');
   for(const [,name] of VARIANTS.slice(2)) assert(names.includes(name),'Original negative case absent from positive coverage: '+name);
   const counts=Object.fromEntries(raw.cases.map(c=>[c.case,c.checks]));
   if(positiveCases) assert.deepEqual(counts,positiveCases,'Release/Checked actual case sets differ');
   else positiveCases=counts;
  } else {
   assert.equal(row.cases,1,'Semantic fault must execute exactly one case');
   assert.equal(raw.pass,false);assert.equal(raw.caseFilter,requiredCase);
   assert.deepEqual(names,[requiredCase],'Semantic fault actual selection differs');
   assert.equal(raw.cases[0].pass,false);
   assert(raw.failures.every(item=>!('exception' in item)),'Exception is not semantic evidence');
   if(row.variant==='negative-deck-skip-ancestry')
    assert(raw.failures.some(item=>item.message==='unverified USB ancestry'),'Deck negative must reject unverified ancestry');
   assert(row.failureCount>0&&raw.failures.every(item=>item.case===requiredCase),'Every semantic failure must belong to the original required case');
  }
   // Only filtered executions add the two selector checks outside run().
  assert.equal(total+(positive?0:2),raw.assertions,'Unaccounted PnP assertions');
  index++;
 }
 return {accept,finish(){
  assert.equal(index,VARIANTS.length,'Incomplete PnP receipt sequence');
  return index;
 }};
}

// Historical Windows paths are labels only. Never open them or treat a
// matching header/library subset as proof of the captured compiler or SDK.
export function bindHistoricalSdk(spec,root,inventory){
 assert(spec.schemaVersion===1&&spec.inventorySource?.boundInputs===280&&
        spec.dependencies?.length===280,'PNP_HISTORY_COUNT');
 const labels=[
  ['C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Tools/MSVC/14.44.35207/','vc'],
  ['C:/Program Files (x86)/Windows Kits/10/','sdk']
 ];
 const matched=new Map();
 for(const {original,sha256} of spec.dependencies){
  const name=original.replaceAll('\\','/');
  const label=labels.find(([prefix])=>name.startsWith(prefix));
  assert(label,'PNP_HISTORY_ROOT');
  const parts=name.slice(label[0].length).split('/');
  assert(parts.every(part=>part&&!/[:*?"<>|]|[. ]$/.test(part)),'PNP_HISTORY_PATH');
  const id=key(path.join(root,label[1],...parts));
  assert(!matched.has(id),'PNP_HISTORY_DUPLICATE');
  assert(/^[0-9a-f]{64}$/.test(sha256)&&inventory.get(id)?.sha256===sha256,'PNP_HISTORY_DRIFT: '+parts.join('/'));
  matched.set(id,sha256);
 }
 return actual=>{
  let used=0;
  const additional=[];
  for(const [id,item] of actual){
   assert(inventory.has(id)&&inventory.get(id).sha256===item.sha256,'PNP_ACTUAL_DRIFT');
   if(matched.has(id))used++;
   else additional.push(path.relative(root,item.path));
  }
  return {registered:matched.size,used,unused:matched.size-used,additional:additional.length,
    additionalExamples:additional.sort().slice(0,5),capturedToolchainVerified:false};
 };
}
