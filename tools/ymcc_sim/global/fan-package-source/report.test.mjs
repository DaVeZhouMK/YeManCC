import {LINKED_SOURCE_PINS,COMPILED_SOURCE_PINS,CASES,SOURCE_BUNDLE,SOURCE_BUNDLE_SHA256}from'./contracts.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {spawnSync}from'node:child_process';
import {validatePackageReport,parseArguments,outputRoot,receiptSourceRows,hash,verifyPackageFiles}from'./run.mjs';import {packageInputs,REPO,MODULE}from'./adapter.mjs';
import {checkStructuredEvidence}from'../runner.mjs';
import {bootFixtureChildEnvironment,createFixtureCaseScratch} from '../../../boot_modes_fixture/harness.mjs';
const fixture=()=>JSON.parse(fs.readFileSync(new URL('./fixtures/report-schema.json',import.meta.url),'utf8'));
function scratchDir(t){
 const scratch=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');
 t.after(()=>scratch.remove());
 return scratch.root;
}
test('actual PackageSource schema keeps all twenty-one distinct cases and the intended gate scopes',()=>{const f=fixture();assert.equal(validatePackageReport(f).status,'PASS');assert.equal(f.cases.find(c=>c.label==='positive-generated-bin-obj-excluded').gates.length,2);assert.equal(f.cases.find(c=>c.label==='positive-official-source-and-copy').gates.length,3);});
const negatives=[
 ['missing source case',f=>f.cases.pop()],['duplicate id masking a missing rejection',f=>f.cases[12]=f.cases[11]],['counter-only pass',f=>f.cases=[]],['missing actual pre-gate',f=>f.cases[0].gates.shift()],['negative accepted its bad payload',f=>f.cases[4].gates[0].rejected=false],['negative has no production error',f=>f.cases[4].gates[0].actualProductionError=''],['positive copy lacks the approved bytes',f=>f.cases[0].stagedFiles.find(v=>v.path==='YeManFanHost.dll').sha256='0'.repeat(64)],['positive copy silently empty',f=>f.cases[1].stagedFiles=[]],['source changed while gate ran',f=>f.readOnlyInputs[0].after='b'.repeat(64)],['source hash missing',f=>delete f.readOnlyInputs[0].before],['Host actually started',f=>f.hostStarted=true],['normal full package accidentally invoked',f=>f.fullBuildOrPackageInvoked=true],['real session was read',f=>f.realSessionOrLeaseRead=true],['wrong frozen candidate',f=>f.expectedPayload['YeManFanHost.dll']='7f4136c87fe97b10c375b1e2e53d2074f6fc1899e34a4b2a37203ea633adcc5f'],['missing source closures',f=>f.compiledSourcePins={}],['production AST absent',f=>f.extractions=[]],['input mutation hidden by a PASS',f=>f.cases[0].inputAfter=[]],
];for(const[name,change]of negatives)test('reject '+name,()=>{const f=fixture();change(f);assert.equal(validatePackageReport(f).status,'FAIL');});
test('malformed structures are rejected without losing the diagnostic',()=>{for(const f of [null,{},'PASS',{cases:[null]}])assert.doesNotThrow(()=>assert.equal(validatePackageReport(f).status,'FAIL'));});
test('fixed current source, code imports and original legacy payload inputs are all recorded',()=>{const i=packageInputs();assert.deepEqual(i.problems,[]);assert.equal(Object.keys(i.pins).length,31);for(const name of ['tools/ymcc_sim/global/runner.mjs','tools/ymcc_sim/global/host-process.ps1','tools/fan_promotion_gate_selftest.ps1','native/main.cpp','src/bridge/fanHost.ts','src/bridge/fanHost/startupConfiguration.ts','src/bridge/fanHost/deployment.ts','src/bridge/fanHost/capabilityAdmission.ts'])assert(i.sources.includes(name));assert.equal(i.artifacts.filter(f=>f.startsWith(i.legacy+path.sep)).length,10);});
test('all package wrapper repository imports stay within its declared source closure',()=>{const i=packageInputs();for(const name of ['adapter.mjs','contracts.mjs','run.mjs']){const file=path.join(REPO,MODULE,name),text=fs.readFileSync(file,'utf8');for(const m of text.matchAll(/from\s*['"](\.[^'"]+)['"]/g)){const relative=path.relative(REPO,path.resolve(path.dirname(file),m[1])).replaceAll('\\','/');assert(i.sources.includes(relative),relative);}}});
test('output rejection occurs before any repository folder is created',t=>{const f=path.join(REPO,'.package-output-reject-'+process.pid);assert(!fs.existsSync(f));const r=spawnSync(process.execPath,[path.join(REPO,MODULE,'run.mjs'),'--evidence-dir',f],{cwd:REPO,env:bootFixtureChildEnvironment(scratchDir(t)),encoding:'utf8',windowsHide:true,timeout:10000});assert.equal(r.status,3);assert(!fs.existsSync(f));});
test('CLI accepts only an explicit output directory, never code, roots or a mode override',()=>{for(const args of [[],['--mode','LegacyFull'],['--evidence-dir'],['--evidence-dir','--mode'],['--evidence-dir','x','--mode','LegacyFull']])assert.throws(()=>parseArguments(args));assert.throws(()=>outputRoot(REPO));assert.throws(()=>outputRoot(path.dirname(REPO)));});

test('global proof reader accepts relative repo hashes and owned absolute outputs without relaxing the fixture boundary',t=>{const dir=scratchDir(t);const emitted=path.join(dir,'emitted.txt');fs.writeFileSync(emitted,'owned generated evidence');const rows=[{path:path.join(REPO,'native/main.cpp'),sha256:hash(path.join(REPO,'native/main.cpp'))},{path:emitted,sha256:hash(emitted)}];const target=path.join(dir,'result.json');fs.writeFileSync(target,JSON.stringify({status:'PASS',cases:[{passed:true}],sourceHashes:rows}));assert.equal(checkStructuredEvidence(dir,{resultFiles:['result.json']},REPO).failed,true);fs.writeFileSync(target,JSON.stringify({status:'PASS',cases:[{passed:true}],sourceHashes:receiptSourceRows(rows)}));assert.equal(checkStructuredEvidence(dir,{resultFiles:['result.json']},REPO).failed,false);});

// Preserve the external Compile/Link escape, including cases with unchanged pin counts.
for(const [source,sha]of Object.entries(LINKED_SOURCE_PINS)){
 test('linked source recorded in current adapter: '+source,()=>{const i=packageInputs();assert.equal(i.pins[source],sha);assert(i.sources.includes(SOURCE_BUNDLE+'/source/'+source));assert(!i.sources.includes(source));assert(i.references.includes(source));});
 test('reject same-count unrelated replacement for '+source,()=>{const f=fixture();delete f.compiledSourcePins[source];f.compiledSourcePins['FanLab/real-host/Unrelated.cs']='a'.repeat(64);assert.equal(Object.keys(f.compiledSourcePins).length,31);assert.equal(validatePackageReport(f).status,'FAIL');});
 test('reject unapproved linked checksum for '+source,()=>{const f=fixture();f.compiledSourcePins[source]='0'.repeat(64);assert.equal(validatePackageReport(f).status,'FAIL');});
 test('reject producer omission of compiled source '+source,()=>{const f=fixture();const before=f.readOnlyInputs.length;f.readOnlyInputs=f.readOnlyInputs.filter(r=>!r.path.replaceAll('\\','/').endsWith('/'+source));assert(f.readOnlyInputs.length<before);assert.equal(validatePackageReport(f).status,'FAIL');});
}
for(const label of Object.keys(CASES).filter(n=>n.startsWith('negative-linked-source-')))test('reject false linked-source acceptance: '+label,()=>{const f=fixture(),c=f.cases.find(c=>c.label===label);assert(c);c.gates[0].rejected=false;assert.equal(validatePackageReport(f).status,'FAIL');});
test('adapter rejects same-count approved-source table that omits a linked dependency',t=>{
 const dir=scratchDir(t),tools=path.join(dir,'tools');fs.mkdirSync(tools);
 const script=path.join(tools,'verify-r5v9-fan-host-payload.ps1');
 const writePins=pins=>fs.writeFileSync(script,"$compiledSourcePins = [ordered] @{\n"+
  Object.entries(pins).map(([file,sha])=>`  '${file}' = '${sha}'`).join('\n')+'\n}\n');
 writePins(COMPILED_SOURCE_PINS);
 const baseline=packageInputs(dir);
 assert.deepEqual(baseline.pins,COMPILED_SOURCE_PINS);
 const source=Object.keys(LINKED_SOURCE_PINS)[0],replacement='FanLab/real-host/Unrelated.cs';
 assert(!Object.hasOwn(baseline.pins,replacement));
 const {[source]:sha,...remaining}=baseline.pins;
 writePins({...remaining,[replacement]:sha});
 const inputs=packageInputs(dir);
 assert.equal(Object.keys(inputs.pins).length,Object.keys(baseline.pins).length);
 assert(!Object.hasOwn(inputs.pins,source));
 assert.equal(inputs.pins[replacement],sha);
 assert(inputs.problems.includes('SOURCE_LINKED_PIN_MISSING_OR_NOT_APPROVED'));
});

test('approved component metadata cannot select live or re-signed sources',()=>{for(const change of [{archiveRelative:'FanLab'},{manifestSha256:'0'.repeat(64)},{liveSourceAcceptanceClaimed:true}]){const f=fixture();Object.assign(f.componentSourceSelection,change);assert.equal(validatePackageReport(f).status,'FAIL');}});
test('all source-bundle admission cases remain required',()=>{for(const label of ['positive-live-source-drift-keeps-approved-package','negative-source-bundle-missing','negative-source-bundle-manifest-changed','negative-source-bundle-artifact-pair-changed']){const f=fixture();f.cases=f.cases.filter(x=>x.label!==label);assert.equal(validatePackageReport(f).status,'FAIL');}});

test('all 31 approved compiled inputs require exact membership and checksums',()=>{for(const [source,sha] of Object.entries(COMPILED_SOURCE_PINS)){const changed=fixture();changed.compiledSourcePins[source]='0'.repeat(64);assert.equal(validatePackageReport(changed).status,'FAIL',source);const substituted=fixture();delete substituted.compiledSourcePins[source];substituted.compiledSourcePins['FanLab/real-host/Unreviewed.cs']=sha;assert.equal(Object.keys(substituted.compiledSourcePins).length,31);assert.equal(validatePackageReport(substituted).status,'FAIL',source);}});

test('all three refactored frontend modules must be declared before package bytes are accepted',t=>{
 const dir=scratchDir(t);
 const i=packageInputs(),members=['startupConfiguration.ts','deployment.ts','capabilityAdmission.ts'].map(name=>'src/bridge/fanHost/'+name);
 const rows=members.map(relative=>{assert.equal(i.sources.filter(x=>x===relative).length,1);const file=path.join(REPO,relative);return{path:file,sha256:hash(file)};});
 const report={sandboxRoot:dir,legacyPayloadRoot:i.legacy,readOnlyInputs:rows.map(row=>({path:row.path,before:row.sha256,after:row.sha256})),cases:[],extractions:[]};
 assert.doesNotThrow(()=>verifyPackageFiles(report,path.join(dir,'report.json'),rows,i.legacy));
 for(const omitted of rows)assert.throws(()=>verifyPackageFiles(report,path.join(dir,'report.json'),rows.filter(row=>row!==omitted),i.legacy),/PACKAGE_UNRECORDED_OR_CHANGED_INPUT/);
});
