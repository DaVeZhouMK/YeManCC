import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import crypto from 'node:crypto';
import {getExtraAdapters} from '../extra-adapters.mjs';
import {MAX_ARTIFACT_INPUTS,validateAdapters} from '../runner.mjs';
import {ID,MODULE,REPO,SELFTEST,DEFAULT_TOOLCHAIN,TOOLCHAIN_ENV,resolveToolchain,getPnpAbsenceAdapters} from './adapter.mjs';
import {run,verifyResult} from './run.mjs';
import {createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';

function fixture(t){
 const scratch=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');
 t.after(()=>scratch.remove());
 return scratch.root;
}
const configuredToolchain=process.env[TOOLCHAIN_ENV]??DEFAULT_TOOLCHAIN;
test('exact front-door registration has source and frozen compiler/linker inputs in both profiles',()=>{
 const matches=getExtraAdapters(REPO,{selectedIds:[ID]}).filter(row=>row.id===ID);
 assert.equal(matches.length,1);
 const [adapter]=validateAdapters(matches,REPO),toolchain=resolveToolchain();
 assert.equal(adapter.blockedReason,undefined);
 assert.equal(adapter.kind,'node');assert.equal(adapter.scope,'behavioral-mock');
 assert.deepEqual(adapter.profiles,['desktop','full']);
 assert.equal(adapter.path,MODULE+'/run.mjs');
 assert.deepEqual(adapter.args,['--out','{outDir}/pnp-absence']);
 assert.deepEqual(adapter.resultFiles,['pnp-absence/RESULT.json']);
 for(const file of ['native/virtual_target_return_pnp_absence.h',SELFTEST,'InputHost/Program.cs',MODULE+'/field-record.json']) assert(adapter.evidenceInputs.includes(file));
 assert(adapter.artifactInputs.length<=MAX_ARTIFACT_INPUTS);
 for(const row of toolchain.frozen) assert(adapter.artifactInputs.includes(row.path));
 assert.equal(toolchain.frozen.length,280);
});
test('explicit absolute toolchain override wins and missing/relative captures refuse without fallback',t=>{
 const missing=path.join(fixture(t),'missing');
 assert.equal(resolveToolchain({env:{[TOOLCHAIN_ENV]:configuredToolchain}}).root,fs.realpathSync(configuredToolchain));
 assert.throws(()=>resolveToolchain({env:{[TOOLCHAIN_ENV]:'relative'}}),/ABSOLUTE/);
 assert.throws(()=>resolveToolchain({env:{[TOOLCHAIN_ENV]:missing}}),/ENOENT/);
 const [adapter]=getPnpAbsenceAdapters(REPO,{env:{[TOOLCHAIN_ENV]:missing}});
 assert.match(adapter.blockedReason,/PNP_ABSENCE_TOOLCHAIN_UNAVAILABLE/);
 let called=false;
 assert.throws(()=>run(['--out',missing+'-out'],{env:{[TOOLCHAIN_ENV]:missing},spawn(){called=true;}}),/ENOENT/);
 assert.equal(called,false);
});
test('wrapper launches the existing selftest child and propagates its real failure code',t=>{
 let called=false;
 const out=path.join(fixture(t),'missing-child');
 const exit=run(['--out',out],{spawn(executable,args,options){
  called=true;assert.equal(executable,process.execPath);
  assert.deepEqual(args,[path.join(REPO,SELFTEST),'--out',path.resolve(out),'--toolchain',fs.realpathSync(configuredToolchain)]);
  assert.equal(options.cwd,REPO);assert.equal(options.windowsHide,true);
  return {status:23,stdout:'',stderr:'',signal:null};
 }});
 assert.equal(called,true);assert.equal(exit,23);assert.equal(fs.existsSync(out),false);
 assert.throws(()=>run(['--out','relative']),/ABS_FRESH/);
 assert.throws(()=>run(['--out',REPO]),/fresh/);
});
test('acceptance uses pass, variants and fences, without interpreting the historical status label',t=>{
 checkAcceptance(t,resolveToolchain());
});
test('isolated PnP receipt rejects stale variants, missing Deck decisions and exception-only failures',t=>{
 const root=fixture(t),file=path.join(root,'identity-only.txt');
 fs.writeFileSync(file,'synthetic verifier input only',{flag:'wx'});
 checkAcceptance(t,{root,frozen:[{path:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}]});
});
function checkAcceptance(t,toolchain){
 const names=['Release','Checked','negative-deck-skip-ancestry','negative-enum-error-absent','negative-property-error-absent','negative-observed-id-authority-alphabet','negative-forget-family','negative-ps-unclassified-absent'];
 const required=[null,null,'neptune/only-exact-local-composite-can-be-excluded','enumeration/error-before-first','property/read-error','id/opaque-colon-before-live-target','family/new-epoch-0','ps/unclassified-generic-root'];
 const privateRoot=fixture(t),missing=path.join(privateRoot,'missing-input');
 const artifact=file=>{const bytes=fs.readFileSync(file);return {path:file,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};};
 const positiveNames=[...required.slice(2),'neptune/production-bus-predicate',...Array.from({length:121},(_,index)=>'positive-contract-'+index)];
 const variants=names.map((variant,index)=>{
  const positive=index<2,dir=path.join(privateRoot,variant);fs.mkdirSync(dir);
  const binary=path.join(dir,'PnpAbsenceFixture.exe');fs.writeFileSync(binary,'not-an-executable; verifier identity control only');
  const cases=(positive?positiveNames:[required[index]]).map(name=>({case:name,checks:positive?(name===positiveNames[6]?40:name===required[2]?8:1):1,pass:positive}));
  if(positive)cases.at(-1).checks+=1466-cases.reduce((n,c)=>n+c.checks,0);
  const failures=positive?[]:[{case:required[index],message:index===2?'unverified USB ancestry':'intentional original semantic rejection'}];
  const raw={pass:positive,caseCount:cases.length,assertions:positive?1466:3,cases,failures,caseFilter:positive?null:required[index],
   realDeviceApiExecuted:false,hardwareAccepted:false,physicalOrOwnershipAuthority:false,deviceWritesThreadsTimersRetries:false,
   productionReaderCompiledAndExportedNotCalled:true,productionPsProfileReaderCompiledAndExportedNotCalled:true};
  const file=path.join(dir,'RESULT.json');fs.writeFileSync(file,JSON.stringify(raw));
  return {variant,positive,pass:true,cases:cases.length,assertions:raw.assertions,failureCount:failures.length,requiredCase:required[index],binary:artifact(binary),result:artifact(file)};
 });
 const receipt={pass:true,status:'historical-label',sourceCurrent:true,selectedHostRulesCurrent:true,capturedToolchain:toolchain.root,
  variants,boundToolchainInputs:[artifact(toolchain.frozen[0].path)],scope:{deviceApisExecuted:false,productOrHostExecuted:false,deviceServiceDriverOrSteamOperations:false}};
 verifyResult(receipt,toolchain);
 verifyResult({...receipt,status:'a different historical label'},toolchain);
 assert.throws(()=>verifyResult({...receipt,pass:false},toolchain));
 assert.throws(()=>verifyResult({...receipt,sourceCurrent:false},toolchain));
 assert.throws(()=>verifyResult({...receipt,variants:receipt.variants.slice(0,5)},toolchain));
 assert.throws(()=>verifyResult({...receipt,boundToolchainInputs:[{path:missing,sha256:'0'.repeat(64)}]},toolchain));
 const field=JSON.parse(fs.readFileSync(path.join(REPO,MODULE,'field-record.json'),'utf8'));
 assert.equal(field.fieldObservation.count,29);assert.equal(field.fieldObservation.exactRejectedG3EDeviceId,null);
 assert.match(field.regressionInputs.meaning,/not captured G3E node identity/);
 assert.throws(()=>verifyResult({...receipt,variants:receipt.variants.map((row,index)=>index===6?{...row,cases:2}:row)},toolchain),/count|one case/i);
 assert.throws(()=>verifyResult({...receipt,variants:receipt.variants.map((row,index)=>index===6?{...row,requiredCase:'wrong-case'}:row)},toolchain),/selector/i);
 assert.throws(()=>verifyResult({...receipt,variants:variants.filter((_,i)=>i!==2)},toolchain),/eight/);
 function rejectChangedRaw(index,mutate,reason){
  const row=variants[index],file=row.result.path,original=fs.readFileSync(file);
  const raw=JSON.parse(original);
  mutate(raw);
  try{
   fs.writeFileSync(file,JSON.stringify(raw));
   const changed=variants.map(v=>v===row?{...v,result:artifact(file)}:v);
   assert.throws(()=>verifyResult({...receipt,variants:changed},toolchain),reason);
  }finally{fs.writeFileSync(file,original);}
 }
 rejectChangedRaw(0,r=>{r.cases.at(-1).checks--;},/Unaccounted/);
 rejectChangedRaw(1,r=>{r.cases.at(-1).checks--;r.cases.at(-2).checks++;},/Release.*Checked/);
 rejectChangedRaw(0,r=>{r.cases.find(c=>c.case==='neptune/production-bus-predicate').checks--;},/bus decisions/);
 rejectChangedRaw(2,r=>{r.failures[0].message='different failure';},/unverified ancestry/);
 rejectChangedRaw(2,r=>{r.failures[0].exception='simulated';},/Exception is not semantic/);
}

test('isolated PnP receipt distinguishes inventory overlap from capture authority',async ()=>{
 const {bindHistoricalSdk}=await import('../../../fixtures/virtual_target_return_pnp_absence/verify.mjs');
 const root=path.join(REPO,'synthetic-only');
 const dependencies=Array.from({length:280},(_,i)=>({
   original:'C:/Program Files (x86)/Windows Kits/10/Include/'+i+'.h',sha256:'a'.repeat(64)}));
 const spec={schemaVersion:1,inventorySource:{boundInputs:280},dependencies};
 const inventory=new Map(dependencies.map(({sha256},i)=>{
   const file=path.join(root,'sdk','Include',i+'.h');
   return [file.toLowerCase(),{path:file,sha256}];
 }));
 const extra=path.join(root,'sdk','extra.lib');
 inventory.set(extra.toLowerCase(),{path:extra,sha256:'b'.repeat(64)});
 const compare=bindHistoricalSdk(spec,root,inventory);
 const actual=new Map(inventory);
 actual.delete(actual.keys().next().value);
 assert.deepEqual(compare(actual),{registered:280,used:279,unused:1,additional:1,
   additionalExamples:[path.relative(root,extra)],capturedToolchainVerified:false});
 actual.set(extra.toLowerCase(),{path:extra,sha256:'c'.repeat(64)});
 assert.throws(()=>compare(actual),/PNP_ACTUAL_DRIFT/);
 for(const [replacement,reason] of [[dependencies[1],/DUPLICATE/],
   [{...dependencies[0],sha256:'f'.repeat(64)},/DRIFT/],
   [{...dependencies[0],original:dependencies[0].original.replace('Include','..')},/PATH/],
   [{...dependencies[0],original:'unknown/0.h'},/ROOT/]]){
   assert.throws(()=>bindHistoricalSdk({...spec,dependencies:[replacement,...dependencies.slice(1)]},root,inventory),reason);
 }
});
