import{MAX_ARTIFACT_INPUTS,defaultEvidenceRoot,evidenceParent,makeRunDirectory}from'./runner.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {createHash}from'node:crypto';import{auditReceipts}from'./receipt-audit.mjs';
import {createFixtureCaseScratch} from '../../boot_modes_fixture/harness.mjs';

const sha=s=>createHash('sha256').update(s).digest('hex');
function fixture(t){const scratch=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace'),{root}=scratch;t.after(()=>scratch.remove());const repo=path.join(root,'repo');fs.mkdirSync(repo);fs.writeFileSync(path.join(repo,'a.ts'),'actual');return{repo,root,write(name,rows){const run=path.join(root,name);fs.mkdirSync(run,{recursive:true});const data={schemaVersion:1,tool:'ymcc_sim-global',mode:'run',runId:name,results:rows};const file=path.join(run,'result.json');fs.writeFileSync(file,JSON.stringify(data));return file;}};}

const passed=id=>({id,status:'PASS',exitCode:0,sourceInputs:[{path:'a.ts',sha256:sha('actual')}],structuredEvidence:[]});
test('local evidence allocation rejects foreign or redirected roots before mkdir',async t=>{
 const {main}=await import('./cli.mjs'),f=fixture(t),alias=path.join(f.root,'alias');
 assert.equal(defaultEvidenceRoot(),path.resolve('G:/YeManCC-Work/Testing/YMCC/Evidence/GlobalSimulator'));
 assert.equal(evidenceParent(),defaultEvidenceRoot());
 const local=makeRunDirectory(path.join(f.root,'ordinary','parent'));
 assert.equal(path.dirname(local.runDir),path.join(f.root,'ordinary','parent'));
 assert.deepEqual(fs.readdirSync(local.runDir),[]);
 fs.symlinkSync(local.runDir,alias,'junction');
 const identity=()=>fs.lstatSync(alias,{bigint:true}),id=identity(),reference=fs.readlinkSync(alias);
 const allocate=t.mock.method(fs,'mkdirSync',()=>assert.fail('Rejected evidence root reached mkdir'));
 try{
  for(const [out,error] of [['C:/never-create-sim-evidence',/inside G:/],[path.join(alias,'output'),/ordinary directories/]]){
   assert.throws(()=>makeRunDirectory(out),error);
   await assert.rejects(main(['--mode','inventory','--out-dir',out]),error);
  }
  assert.equal(allocate.mock.callCount(),0);
  assert.deepEqual(fs.readdirSync(local.runDir),[]);
 }finally{
  const current=identity();
  assert(current.isSymbolicLink()&&current.dev===id.dev&&current.ino===id.ino&&current.birthtimeNs===id.birthtimeNs&&fs.readlinkSync(alias)===reference);
  fs.unlinkSync(alias);
 }
});

test('missing mode inputs and invalid signal domains fail before any evidence allocation', async t=>{
 const {main}=await import('./cli.mjs');
 const f=fixture(t),out=path.join(f.root,'not-created');
 for(const [mode,args,message] of [
  ['audit',[],'AUDIT_REQUIRES_RECEIPTS'],
  ['compare',['--baseline','unread.json'],'COMPARE_REQUIRES_BASELINE_AND_CANDIDATE'],
  ['corpus',[],'CORPUS_REQUIRES_LOG_ROOT'],
  ['replay-plan',[],'REPLAY_PLAN_REQUIRES_ARCHIVE'],
  ['replay',[],'REPLAY_REQUIRES_LOG_PATH'],
  ['log-check',[],'LOG_CHECK_REQUIRES_ARCHIVE'],
  ['signal-check',[],'SIGNAL_CHECK_REQUIRES_ARCHIVE'],
  ['signal-check',['--archive','unread.zip','--domain','unknown'],'INVALID_SIGNAL_DOMAIN'],
 ]){
  await assert.rejects(main(['--mode',mode,'--out-dir',out,...args]),{message});
  assert.equal(fs.existsSync(out),false,mode);
 }
});

test('compare rejects unreadable or malformed inputs without allocating evidence', async t=>{
 const {main}=await import('./cli.mjs');
 const f=fixture(t),baseline=f.write('old',[passed('a')]),out=path.join(f.root,'not-created');
 const missing=path.join(f.root,'missing.json'),invalid=path.join(f.root,'invalid.json');
 fs.writeFileSync(invalid,'{');
 for(const [candidate,error] of [[missing,{code:'ENOENT'}],[invalid,SyntaxError]]){
  await assert.rejects(main(['--mode','compare','--baseline',baseline,'--candidate',candidate,'--out-dir',out]),error);
  assert.equal(fs.existsSync(out),false);
 }
 const candidate=f.write('new',[passed('a')]);
 assert.equal(await main(['--mode','compare','--baseline',baseline,'--candidate',candidate,'--out-dir',out]),0);
 const [run]=fs.readdirSync(out);
 assert.deepEqual(fs.readdirSync(path.join(out,run)),['diff.json']);
 const raw=fs.readFileSync(path.join(out,run,'diff.json'),'utf8'),diff=JSON.parse(raw);
 assert.equal(raw,JSON.stringify(diff));
 assert.equal(diff.regressions,0);
 assert.equal(diff.inputs[1].sha256,sha(fs.readFileSync(candidate)));
});

test('compare and audit default to stdout and support explicit evidence', async t=>{
 const {main}=await import('./cli.mjs');
 const f=fixture(t),baseline=f.write('old',[passed('a')]),failed=f.write('new',[{id:'a',status:'FAIL'}]),
  blocked=f.write('blocked',[{id:'a',status:'BLOCKED'}]);
 const read=fs.readFileSync, baselineBytes=read(baseline), log=[];
 let baselineReads=0;
 const reader=t.mock.method(fs,'readFileSync',(file,...args)=>{
  if(file===baseline)baselineReads++;
  return read(file,...args);
 });
 t.mock.method(fs,'mkdirSync',()=>assert.fail('stdout-only created a directory'));
 t.mock.method(fs,'writeFileSync',()=>assert.fail('stdout-only wrote a file'));
 t.mock.method(console,'log',line=>log.push(JSON.parse(line)));
 for(const [candidate,code,regressions,scopeGaps] of [[failed,2,1,0],[blocked,10,0,1]]){
  assert.equal(await main(['--mode','compare','--baseline',baseline,'--candidate',candidate,...(code===10?['--stdout-only']:[])]),code);
  const result=log.shift();
  assert.deepEqual([result.regressions,result.scopeGaps],[regressions,scopeGaps]);
  assert.equal(result.inputs[0].sha256,sha(baselineBytes));
 }
 assert.equal(baselineReads,2);
 reader.mock.restore();
 assert.equal(await main(['--mode','audit','--receipt',baseline],{repoRoot:f.repo}),0);
 const report=log.shift();
 assert.equal(report.status,'CURRENT_RECEIPTS_VALID');
 assert.equal(report.executedTests,0);
 assert.equal(report.fullProductAcceptance,false);
 assert.deepEqual(log,[]);
 t.mock.restoreAll();
 const out=path.join(f.root,'audit-output');
 assert.equal(await main(['--mode','audit','--receipt',baseline,'--out-dir',out],{repoRoot:f.repo}),0);
 const [run]=fs.readdirSync(out),dir=path.join(out,run);
 assert.deepEqual(fs.readdirSync(dir),['receipt-audit.json']);
 const raw=fs.readFileSync(path.join(dir,'receipt-audit.json'),'utf8'),retained=JSON.parse(raw);
 assert.equal(raw,JSON.stringify(retained));
 assert.equal(new Date(retained.generatedAt).toISOString(),retained.generatedAt);
 assert.deepEqual(retained,{...report,generatedAt:retained.generatedAt});
});

test('current receipts are scope validation only and execute no tests',t=>{const f=fixture(t);const r=auditReceipts([f.write('one',[passed('a')])],{repoRoot:f.repo});assert.equal(r.status,'CURRENT_RECEIPTS_VALID');assert.equal(r.executedTests,0);assert.equal(r.fullProductAcceptance,false);});
test('first report publication failure reclaims only newly created output directories', async t=>{
 const {main}=await import('./cli.mjs');
 const f=fixture(t),baseline=f.write('original',[passed('a')]);
 const replay=path.join(f.root,'empty.jsonl');
 fs.writeFileSync(replay,'',{flag:'wx'});
 const parent=path.join(f.root,'caller-owned');
 fs.mkdirSync(parent);
 const out=path.join(parent,'new','nested');
 for(const [args,name] of [
  [['--mode','compare','--baseline',baseline,'--candidate',baseline],'diff.json'],
  [['--mode','audit','--receipt',baseline],'receipt-audit.json'],
  [['--mode','replay','--log-path',replay],'sleep-replay.json'],
 ]){
  const publish=t.mock.method(fs,'linkSync',(pending,final)=>{
   assert.equal(path.basename(final),name);
   assert.doesNotThrow(()=>JSON.parse(fs.readFileSync(pending,'utf8')));
   throw Object.assign(Error('injected report publish failure'),{code:'ENOSPC'});
  });
  try {
   await assert.rejects(main([...args,'--out-dir',out],{repoRoot:f.repo}),{code:'ENOSPC'});
   assert.deepEqual(fs.readdirSync(parent),[]);
  } finally { publish.mock.restore(); }
 }
});

test('changed source produces a precise dirty list; latest partial run preserves omitted cases',t=>{const f=fixture(t),one=f.write('one',[passed('a'),passed('b')]),two=f.write('two',[passed('b')]);fs.writeFileSync(path.join(f.repo,'a.ts'),'changed');const r=auditReceipts([one,two],{repoRoot:f.repo});assert.equal(r.summary.cases,2);assert.deepEqual(r.needsRerun,['a','b']);assert.equal(r.status,'REVALIDATION_REQUIRED');});
test('blocked latest result cannot fall back to historical pass',t=>{const f=fixture(t);const r=auditReceipts([f.write('one',[passed('a')]),f.write('two',[{id:'a',status:'BLOCKED'}])],{repoRoot:f.repo});assert.equal(r.summary.currentPass,0);assert.equal(r.summary.blocked,1);});
test('empty, invalid, traversal and inventory receipts cannot certify anything',t=>{const f=fixture(t);assert.equal(auditReceipts([],{repoRoot:f.repo}).status,'BLOCKED');assert.equal(auditReceipts([f.write('one',[{...passed('a'),id:'../outside'}])],{repoRoot:f.repo}).status,'BLOCKED');const invalid=f.write('two',[]);assert.equal(auditReceipts([invalid],{repoRoot:f.repo}).status,'BLOCKED');});
test('nested JSON cannot escape its own case and contradicting pass is a failure',t=>{const f=fixture(t);const r=auditReceipts([f.write('one',[{...passed('a'),structuredEvidence:[{path:path.join(f.root,'settings.json')}]},{...passed('b'),exitCode:2}])],{repoRoot:f.repo});assert.equal(r.cases[0].status,'BLOCKED');assert.equal(r.cases[1].status,'FAIL');});
test('the same candidate bytes are read once but each case must match its own hash',t=>{
 const f=fixture(t),file=path.join(f.root,'candidate.bin');
 fs.writeFileSync(file,'fixture artifact');
 const row=(id,expected)=>({...passed(id),candidateArtifacts:[{path:file,sha256:sha(expected)}]});
 const run=f.write('shared',[row('a','fixture artifact'),row('b','fixture artifact'),row('c','other expected bytes')]);
 const result=auditReceipts([run],{repoRoot:f.repo});
 assert.deepEqual(result.candidateArtifactAudit,{hashed:1,reused:2});
 assert.deepEqual(result.cases.map(item=>item.status),['PASS','PASS','STALE_SOURCE']);
 assert.equal(result.cases[2].sourceMismatches[0].actual,sha('fixture artifact'));
 assert.equal(result.executedTests,0);
});

test('a candidate replaced between cases is rehashed, including same-size replacement',t=>{
 const f=fixture(t),file=path.join(f.root,'candidate.bin'),replacement=path.join(f.root,'replacement.bin');
 fs.writeFileSync(file,'old');fs.writeFileSync(replacement,'new');
 const row=id=>({...passed(id),candidateArtifacts:[{path:file,sha256:sha('old')}]});
 const run=f.write('replace',[row('a'),row('b')]);
 const read=fs.readFileSync;let sourceReads=0;
 t.mock.method(fs,'readFileSync',function(filePath,...args){
  if(filePath===path.join(f.repo,'a.ts')&&++sourceReads===2)fs.renameSync(replacement,file);
  return read.call(this,filePath,...args);
 });
 const result=auditReceipts([run],{repoRoot:f.repo});
 assert.deepEqual(result.candidateArtifactAudit,{hashed:2,reused:0});
 assert.deepEqual(result.cases.map(item=>item.status),['PASS','STALE_SOURCE']);
 assert.equal(result.cases[1].sourceMismatches[0].actual,sha('new'));
});

test('a candidate changing during its read cannot supply a shared observation',t=>{
 const f=fixture(t),file=path.join(f.root,'candidate.bin');
 fs.writeFileSync(file,'old');
 const row=(id,value)=>({...passed(id),candidateArtifacts:[{path:file,sha256:sha(value)}]});
 const run=f.write('inflight',[row('a','old'),row('b','replacement')]);
 const read=fs.readFileSync;let first=true;
 t.mock.method(fs,'readFileSync',function(filePath,...args){
  const bytes=read.call(this,filePath,...args);
  if(filePath===file&&first){first=false;fs.writeFileSync(file,'replacement');}
  return bytes;
 });
 const result=auditReceipts([run],{repoRoot:f.repo});
 assert.deepEqual(result.candidateArtifactAudit,{hashed:2,reused:0});
 assert.deepEqual(result.cases.map(item=>item.status),['STALE_SOURCE','PASS']);
 assert.equal(result.cases[0].sourceMismatches[0].actual,null);
});


test('explicit Host binary identity is rechecked without pretending to rerun CLR compatibility',t=>{
 const f=fixture(t),payload=path.join(f.root,'payload');fs.mkdirSync(payload);
 const binaries=['YeManFanHost.exe','YeManFanHost.dll'].map(name=>{fs.writeFileSync(path.join(payload,name),'approved');return{name,sha256:sha('approved')};});
 const file=f.write('one',[{...passed('a'),scope:'host-mock'}]);const value=JSON.parse(fs.readFileSync(file,'utf8'));value.hostPayload={root:payload,binaries};fs.writeFileSync(file,JSON.stringify(value));
 assert.equal(auditReceipts([file],{repoRoot:f.repo}).status,'CURRENT_RECEIPTS_VALID');
 fs.writeFileSync(path.join(payload,'YeManFanHost.dll'),'changed');const result=auditReceipts([file],{repoRoot:f.repo});
 assert.equal(result.status,'REVALIDATION_REQUIRED');assert.equal(result.binaryCompatibilityReexecuted,false);assert.equal(result.cases[0].sourceMismatches[0].role,'explicit-host-binary');
});

// A stable Host DLL cannot certify a subsequently replaced Backend/WinRT dependency.
test('captured Backend and platform dependency changes expire the Host receipt',t=>{
 const f=fixture(t),payload=path.join(f.root,'payload');fs.mkdirSync(payload);
 const names=['YeManFanHost.exe','YeManFanHost.dll','YeManFanBackend.dll','WinRT.Runtime.dll'];
 const binaries=names.map(name=>{fs.writeFileSync(path.join(payload,name),'approved');return{name,sha256:sha('approved')};});
 const file=f.write('dependencies',[{...passed('a'),scope:'host-mock'}]);
 const value=JSON.parse(fs.readFileSync(file,'utf8'));value.hostPayload={root:payload,binaries};fs.writeFileSync(file,JSON.stringify(value));
 assert.equal(auditReceipts([file],{repoRoot:f.repo}).status,'CURRENT_RECEIPTS_VALID');
 for(const name of ['YeManFanBackend.dll','WinRT.Runtime.dll']){
  fs.writeFileSync(path.join(payload,name),'changed');const result=auditReceipts([file],{repoRoot:f.repo});
  assert.equal(result.status,'REVALIDATION_REQUIRED');assert(result.cases[0].sourceMismatches.some(x=>x.path===name&&x.role==='explicit-host-binary'));
  fs.writeFileSync(path.join(payload,name),'approved');
 }
});

test('explicit runtime, shared and lighting candidate bytes expire an otherwise passing receipt',t=>{
 const f=fixture(t),candidate=path.join(f.root,'YeManLightSetter.dll');fs.writeFileSync(candidate,'approved');
 const file=f.write('candidate',[{...passed('lighting.signal-consumer'),candidateArtifacts:[{path:candidate,sha256:sha('approved'),status:'OK'}]}]);
 assert.equal(auditReceipts([file],{repoRoot:f.repo}).status,'CURRENT_RECEIPTS_VALID');
 for(const action of ['replace','remove']){
  if(action==='replace')fs.writeFileSync(candidate,'replaced');else fs.rmSync(candidate);
  const result=auditReceipts([file],{repoRoot:f.repo});assert.equal(result.status,'REVALIDATION_REQUIRED');
  assert.equal(result.cases[0].sourceMismatches[0].role,'explicit-candidate-artifact');assert.equal(result.executedTests,0);
 }
});
test('contradictory candidate change and malformed artifact receipts never reuse a PASS',t=>{
 const f=fixture(t);
 for(const [index,candidateArtifacts] of [[0,[{path:'relative.dll',sha256:sha('approved')}]],[1,'invalid']]){
  const report=auditReceipts([f.write(`malformed-${index}`,[{...passed('a'),candidateArtifacts}])],{repoRoot:f.repo});
  assert.notEqual(report.status,'CURRENT_RECEIPTS_VALID');
 }
 const report=auditReceipts([f.write('contradictory',[{...passed('a'),candidateArtifactChanged:true}])],{repoRoot:f.repo});assert.equal(report.cases[0].status,'FAIL');
});
// Execution evidence is immutable even when its replacement still says PASS.
function structuredFixture(f,name='structured'){
 const caseDir=path.join(f.root,name,'cases','a');fs.mkdirSync(caseDir,{recursive:true});
 const proof=path.join(caseDir,'proof.json');fs.writeFileSync(proof,JSON.stringify({passed:true,checks:12}));
 const row={...passed('a'),structuredEvidence:[{path:proof,sha256:sha(fs.readFileSync(proof)),failed:false}]};
 return {proof,row,file:f.write(name,[row])};
}
test('unchanged executed structured bytes pass and successful replacements expire the receipt',t=>{
 const f=fixture(t),s=structuredFixture(f);
 assert.equal(auditReceipts([s.file],{repoRoot:f.repo}).status,'CURRENT_RECEIPTS_VALID');
 fs.writeFileSync(s.proof,JSON.stringify({passed:true,checks:1}));
 const report=auditReceipts([s.file],{repoRoot:f.repo});assert.equal(report.status,'REVALIDATION_REQUIRED');
 assert.equal(report.cases[0].status,'STALE_OR_INVALID_EVIDENCE');assert.deepEqual(report.needsRerun,['a']);
 assert(report.cases[0].diagnostics.some(row=>row.code==='STRUCTURED_EVIDENCE_CHANGED_SINCE_EXECUTION'));
});
test('missing or malformed executed evidence hashes cannot be filled from current successful JSON',t=>{
 const f=fixture(t);
 for(const [index,hash]of [undefined,null,'not-a-hash'].entries()){
  const name=`missing-hash-${index}`,s=structuredFixture(f,name);s.row.structuredEvidence[0].sha256=hash;
  const report=auditReceipts([f.write(name,[s.row])],{repoRoot:f.repo});assert.equal(report.status,'REVALIDATION_REQUIRED');
  assert(report.cases[0].diagnostics.some(row=>row.code==='STRUCTURED_EVIDENCE_SCHEMA_INVALID'));
 }
});
test('missing required Host executables with null identities never match missing files',t=>{
 const f=fixture(t),payload=path.join(f.root,'empty-host');fs.mkdirSync(payload);
 for(const [index,hash]of [null,undefined,'invalid'].entries()){
  const file=f.write(`empty-host-${index}`,[{...passed('a'),scope:'host-mock'}]);const value=JSON.parse(fs.readFileSync(file));
  value.hostPayload={root:payload,binaries:['YeManFanHost.exe','YeManFanHost.dll'].map(name=>({name,sha256:hash}))};fs.writeFileSync(file,JSON.stringify(value));
  const report=auditReceipts([file],{repoRoot:f.repo});assert.equal(report.status,'REVALIDATION_REQUIRED');
  assert(report.cases[0].diagnostics.some(row=>row.code==='HOST_PAYLOAD_IDENTITY_MISSING'));
 }
});
test('an optional Host library captured as absent stays valid until a file appears',t=>{
 const f=fixture(t),payload=path.join(f.root,'optional-host');fs.mkdirSync(payload);
 const binaries=['YeManFanHost.exe','YeManFanHost.dll'].map(name=>{fs.writeFileSync(path.join(payload,name),'approved');return{name,sha256:sha('approved')};});
 binaries.push({name:'WinRT.Runtime.dll',sha256:null});const file=f.write('optional-host',[{...passed('a'),scope:'host-mock'}]);const value=JSON.parse(fs.readFileSync(file));value.hostPayload={root:payload,binaries};fs.writeFileSync(file,JSON.stringify(value));
 assert.equal(auditReceipts([file],{repoRoot:f.repo}).status,'CURRENT_RECEIPTS_VALID');
 fs.writeFileSync(path.join(payload,'WinRT.Runtime.dll'),'new');assert.equal(auditReceipts([file],{repoRoot:f.repo}).status,'REVALIDATION_REQUIRED');
});
test('PASS cannot contradict launch, signal, missing-input or build failures',t=>{
 const f=fixture(t);
 for(const [index,flags]of [{launchError:'ENOENT'},{signal:'SIGTERM'},{missingInputs:true},{buildError:true}].entries()){
  const report=auditReceipts([f.write(`contradiction-${index}`,[{...passed('a'),...flags}])],{repoRoot:f.repo});
  assert.equal(report.status,'FAIL');assert.equal(report.cases[0].status,'FAIL');assert(report.cases[0].diagnostics.some(row=>row.code==='CONTRADICTORY_PASS_RECEIPT'));
 }
});
test('duplicate case ids invalidate the whole run instead of erasing its failure',t=>{
 const f=fixture(t),file=f.write('duplicates',[{...passed('a'),status:'FAIL',exitCode:2},passed('a')]);
 const report=auditReceipts([file],{repoRoot:f.repo});assert.equal(report.status,'BLOCKED');assert.equal(report.summary.currentPass,0);
 assert(report.diagnostics.some(row=>row.code==='RUN_RECEIPT_INVALID'));
 // An invalid later run must not silently fall back to the historical pass.
 const merged=auditReceipts([f.write('earlier',[passed('a')]),file],{repoRoot:f.repo});assert.equal(merged.status,'BLOCKED');
});
test('malformed source rows produce reviewable blocked diagnostics instead of throwing',t=>{
 const f=fixture(t);
 for(const [index,input]of [null,123,{}, {path:123,sha256:sha('actual')}].entries()){
  for(const key of ['sourceInputs','dependencyInputs']){
   const file=f.write(`malformed-source-${key}-${index}`,[{...passed('a'),[key]:[input]}]);let report;
   assert.doesNotThrow(()=>{report=auditReceipts([file],{repoRoot:f.repo});});assert.equal(report.cases[0].status,'BLOCKED');
   assert(report.cases[0].diagnostics.some(row=>row.code==='SOURCE_INPUT_SCHEMA_INVALID'));
  }
 }
});
test('malformed structured evidence rows are blocked without throwing',t=>{
 const f=fixture(t);
 for(const [index,proofs]of [null,'not-an-array',[null],[{}]].entries()){
  const file=f.write(`malformed-proof-${index}`,[{...passed('a'),structuredEvidence:proofs}]);let report;
  assert.doesNotThrow(()=>{report=auditReceipts([file],{repoRoot:f.repo});});assert.equal(report.cases[0].status,'BLOCKED');
  assert(report.cases[0].diagnostics.some(row=>row.code==='STRUCTURED_EVIDENCE_SCHEMA_INVALID'));
 }
});
test('a directory named as structured JSON cannot crash the read-only audit',t=>{
 const f=fixture(t),name='directory-proof',caseDir=path.join(f.root,name,'cases','a');fs.mkdirSync(caseDir,{recursive:true});
 const proof=path.join(caseDir,'proof.json');fs.mkdirSync(proof);
 const file=f.write(name,[{...passed('a'),structuredEvidence:[{path:proof,sha256:sha('actual')}]}]);let report;
 assert.doesNotThrow(()=>{report=auditReceipts([file],{repoRoot:f.repo});});assert.equal(report.cases[0].status,'STALE_OR_INVALID_EVIDENCE');
});

test('compiler dependency receipts verify the last member beyond the old512 bound',t=>{
 const f=fixture(t),common=path.join(f.root,'common.dll'),last=path.join(f.root,'last.dll');
 fs.writeFileSync(common,'approved');fs.writeFileSync(last,'approved');
 const candidateArtifacts=[...Array.from({length:570},()=>({path:common,sha256:sha('approved'),status:'OK'})),{path:last,sha256:sha('approved'),status:'OK'}];
 const file=f.write('large-closure',[{...passed('a'),candidateArtifacts}]);
 assert.equal(auditReceipts([file],{repoRoot:f.repo}).cases[0].status,'PASS');
 fs.writeFileSync(last,'changed');const changed=auditReceipts([file],{repoRoot:f.repo});
 assert(changed.cases[0].sourceMismatches.some(x=>x.path===last&&x.role==='explicit-candidate-artifact'));
 fs.writeFileSync(last,'approved');const tooMany=f.write('over-bound',[{...passed('a'),candidateArtifacts:Array(MAX_ARTIFACT_INPUTS+1).fill(candidateArtifacts[0])}]);
 const rejected=auditReceipts([tooMany],{repoRoot:f.repo});assert.equal(rejected.cases[0].status,'BLOCKED');assert(rejected.cases[0].diagnostics.some(x=>x.code==='CANDIDATE_ARTIFACT_SCHEMA_INVALID'));
});


test('more than32 original receipt roots preserve latest partial results without new containers',t=>{
 const f=fixture(t),files=[];
 for(let i=0;i<40;i++)files.push(f.write('original-'+i,[passed('case.'+i)]));
 const final=f.write('latest-partial',[{...passed('case.0'),status:'FAIL',exitCode:1}]);
 const r=auditReceipts([...files,final],{repoRoot:f.repo});
 assert.equal(r.sourceRuns.length,41);assert.equal(r.summary.cases,40);
 assert.equal(r.summary.currentPass,39);assert.equal(r.summary.failed,1);assert.equal(r.status,'FAIL');
 const first=r.cases.find(row=>row.id==='case.0');assert.equal(first.sourceRunId,'latest-partial');
 assert.equal(first.caseDir,path.join(f.root,'latest-partial','cases','case.0'));
 assert.equal(r.cases.find(row=>row.id==='case.39').sourceRunId,'original-39');
 assert.equal(r.executedTests,0);assert.equal(r.fullProductAcceptance,false);
});


test('bounded128 original receipts are accepted and a129th is refused before reading',t=>{
 const f=fixture(t),files=[];
 for(let i=0;i<128;i++)files.push(f.write('bound-'+i,[passed('bound.'+i)]));
 const r=auditReceipts(files,{repoRoot:f.repo});assert.equal(r.status,'CURRENT_RECEIPTS_VALID');
 assert.equal(r.sourceRuns.length,128);assert.equal(r.summary.currentPass,128);assert.equal(r.receiptBytesRead,files.reduce((n,p)=>n+fs.statSync(p).size,0));
 const blocked=auditReceipts([...files,files[0]],{repoRoot:f.repo});assert.equal(blocked.status,'BLOCKED');
 assert.equal(blocked.sourceRuns.length,0);assert.equal(blocked.cases.length,0);assert.equal(blocked.receiptBytesRead,0);
 assert(blocked.diagnostics.some(row=>row.code==='RECEIPT_LIST_REQUIRED_MAX_128'));
});

test('aggregate bytes use actual receipt sizes and never certify a budget-truncated subset',t=>{
 const f=fixture(t),a=f.write('bytes-a',[passed('a')]),b=f.write('bytes-b',[passed('b')]);
 const aBytes=fs.statSync(a).size,total=aBytes+fs.statSync(b).size;
 const exact=auditReceipts([a,b],{repoRoot:f.repo,maxTotalReceiptBytes:total});assert.equal(exact.status,'CURRENT_RECEIPTS_VALID');assert.equal(exact.receiptBytesRead,total);
 const blocked=auditReceipts([a,b],{repoRoot:f.repo,maxTotalReceiptBytes:aBytes});assert.equal(blocked.status,'BLOCKED');assert.equal(blocked.cases.length,0);assert.equal(blocked.sourceRuns.length,1);assert.equal(blocked.receiptBytesRead,aBytes);
 assert(blocked.diagnostics.some(row=>row.code==='RECEIPT_TOTAL_SIZE_LIMIT'));assert.equal(blocked.executedTests,0);
});

test('malformed bytes count toward the aggregate bound and callers cannot raise the fixed budget',t=>{
 const f=fixture(t),a=f.write('bad-json',[passed('a')]),b=f.write('good-json',[passed('b')]);fs.writeFileSync(a,'not json but still bytes read');const size=fs.statSync(a).size;
 const blocked=auditReceipts([a,b],{repoRoot:f.repo,maxTotalReceiptBytes:size});assert.equal(blocked.status,'BLOCKED');assert.equal(blocked.receiptBytesRead,size);assert.equal(blocked.cases.length,0);assert(blocked.diagnostics.some(row=>row.code==='RUN_RECEIPT_INVALID'));assert(blocked.diagnostics.some(row=>row.code==='RECEIPT_TOTAL_SIZE_LIMIT'));
 for(const limit of [0,-1,1.5,Infinity,NaN,512*1024*1024+1]){const r=auditReceipts([b],{repoRoot:f.repo,maxTotalReceiptBytes:limit});assert.equal(r.status,'BLOCKED');assert.equal(r.receiptBytesRead,0);assert(r.diagnostics.some(row=>row.code==='RECEIPT_TOTAL_SIZE_LIMIT_INVALID'));}
});

test('the original single-file32MiB refusal remains bounded before JSON parsing',t=>{
 const f=fixture(t),file=f.write('oversize',[passed('a')]);fs.truncateSync(file,32*1024*1024+1);
 const r=auditReceipts([file],{repoRoot:f.repo});assert.equal(r.status,'BLOCKED');assert.equal(r.receiptBytesRead,0);assert.equal(r.cases.length,0);assert(r.diagnostics.some(row=>row.code==='RUN_RECEIPT_INVALID'));
});


test('BOM JSON receipts retain exact byte budgeting and original-container identity',t=>{
 const f=fixture(t),file=f.write('utf8-bom',[passed('a')]),json=fs.readFileSync(file);fs.writeFileSync(file,Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),json]));
 const original=sha(fs.readFileSync(file)),bytes=fs.statSync(file).size,r=auditReceipts([file],{repoRoot:f.repo,maxTotalReceiptBytes:bytes});
 assert.equal(r.status,'CURRENT_RECEIPTS_VALID');assert.equal(r.receiptBytesRead,bytes);assert.equal(r.sourceRuns[0].sha256,original);assert.equal(sha(fs.readFileSync(file)),original);
 assert.equal(auditReceipts([file],{repoRoot:f.repo,maxTotalReceiptBytes:bytes-1}).status,'BLOCKED');
});

test('receipt SHA and parsed cases come from one byte read',t=>{
 const f=fixture(t),file=f.write('single-read',[passed('a')]),original=fs.readFileSync(file);
 const read=fs.readFileSync;let reads=0;
 t.mock.method(fs,'readFileSync',function(filePath,...args){
  if(filePath===file)reads++;
  return read.call(this,filePath,...args);
 });
 const result=auditReceipts([file],{repoRoot:f.repo});
 assert.equal(result.status,'CURRENT_RECEIPTS_VALID');
 assert.equal(result.sourceRuns[0].sha256,sha(original));
 assert.equal(result.receiptBytesRead,original.length);
 assert.equal(reads,1);
});

test('same-size receipt replaced during its read cannot certify either revision',t=>{
 const f=fixture(t),file=f.write('drifting',[passed('a')]);
 const replacement=f.write('replace1',[passed('b')]);
 const original=fs.readFileSync(file),next=fs.readFileSync(replacement);
 assert.equal(original.length,next.length);
 const read=fs.readFileSync;let changed=false;
 t.mock.method(fs,'readFileSync',function(filePath,...args){
  const bytes=read.call(this,filePath,...args);
  if(filePath===file&&!changed){changed=true;fs.renameSync(replacement,file);}
  return bytes;
 });
 const result=auditReceipts([file],{repoRoot:f.repo});
 assert(changed);
 assert.equal(result.status,'BLOCKED');
 assert.equal(result.sourceRuns.length,0);
 assert.equal(result.cases.length,0);
 assert.equal(result.receiptBytesRead,original.length);
 assert.deepEqual(result.diagnostics,[{code:'RUN_RECEIPT_CHANGED_DURING_READ',file}]);
});

test('all original1024 distinct compiler artifacts still check925 and1024 with the shared upper bound',t=>{
 const f=fixture(t),artifacts=[];
 for(let n=0;n<1024;n++){const file=path.join(f.root,'compiler-'+n+'.dll');fs.writeFileSync(file,'reviewed-'+n);artifacts.push({path:file,sha256:sha('reviewed-'+n),status:'OK'});}
 const receipt=f.write('actual-combined-tool-unit-fixture',[{...passed('a'),candidateArtifacts:artifacts}]);
 assert.equal(auditReceipts([receipt],{repoRoot:f.repo}).cases[0].status,'PASS');
 for(const index of [924,1023]){
  fs.writeFileSync(artifacts[index].path,'changed-at-'+index);
  const changed=auditReceipts([receipt],{repoRoot:f.repo});
  assert.equal(changed.cases[0].status,'STALE_SOURCE');
  assert(changed.cases[0].sourceMismatches.some(row=>row.path===artifacts[index].path&&row.role==='explicit-candidate-artifact'));
  fs.writeFileSync(artifacts[index].path,'reviewed-'+index);
 }
 assert.equal(auditReceipts([receipt],{repoRoot:f.repo}).cases[0].status,'PASS');
 const over=f.write('over1024-unit-fixture',[{...passed('a'),candidateArtifacts:[...artifacts,...Array(MAX_ARTIFACT_INPUTS+1-artifacts.length).fill(artifacts[0])]}]);
 const refused=auditReceipts([over],{repoRoot:f.repo});assert.equal(refused.cases[0].status,'BLOCKED');
 assert(refused.cases[0].diagnostics.some(row=>row.code==='CANDIDATE_ARTIFACT_SCHEMA_INVALID'));
});

test('mounted native Host UI closures verify every3072 member including actual2375 boundary and reject3073',t=>{
 const f=fixture(t),artifacts=[];
 for(let index=0;index<MAX_ARTIFACT_INPUTS;index++){
  const file=path.join(f.root,'full-ui-tool-'+index+'.dll');fs.writeFileSync(file,'owned-tool-'+index);artifacts.push({path:file,sha256:sha('owned-tool-'+index),status:'OK'});
 }
 const original=f.write('actual3072-owned-tool-unit-fixture',[{...passed('a'),candidateArtifacts:artifacts}]);
 assert.equal(auditReceipts([original],{repoRoot:f.repo}).cases[0].status,'PASS');
 const private2375=f.write('actual2375-count-owned-tool-unit-fixture',[{...passed('a'),candidateArtifacts:artifacts.slice(0,2375)}]);
 assert.equal(auditReceipts([private2375],{repoRoot:f.repo}).cases[0].status,'PASS');
 for(const index of [2374,MAX_ARTIFACT_INPUTS-1]){
  fs.writeFileSync(artifacts[index].path,'source-tool-tampered-'+index);const changed=auditReceipts([original],{repoRoot:f.repo});assert.equal(changed.cases[0].status,'STALE_SOURCE');assert(changed.cases[0].sourceMismatches.some(row=>row.path===artifacts[index].path&&row.role==='explicit-candidate-artifact'));
  fs.writeFileSync(artifacts[index].path,'owned-tool-'+index);
 }
 assert.equal(auditReceipts([original],{repoRoot:f.repo}).cases[0].status,'PASS');
 const over=f.write('over3072-owned-tool-unit-fixture',[{...passed('a'),candidateArtifacts:[...artifacts,artifacts[0]]}]);const denied=auditReceipts([over],{repoRoot:f.repo});assert.equal(denied.cases[0].status,'BLOCKED');assert(denied.cases[0].diagnostics.some(row=>row.code==='CANDIDATE_ARTIFACT_SCHEMA_INVALID'));
});
