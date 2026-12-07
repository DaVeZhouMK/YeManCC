import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {HERE,FILES,MODULE,spec,selectSpec,json,save,checkedFile,fingerprint,semanticVerdict,verifyReceipt} from './contract.mjs';
import {prepareCase,executeCase,evaluateCase,runSuite} from './run.mjs';
import {getAdapter} from './adapter.mjs';
const source=fs.realpathSync(process.env.YMCC_WORKSPACE_TEST_REPO||path.resolve(HERE,'../../../..'));
const tool=json(path.join(HERE,'toolchain-inputs.json')).node;
assert.ok(process.version===tool.version&&fingerprint(process.execPath).sha256===tool.sha256,
  `NODE_IDENTITY_MISMATCH: run maintenance with ${tool.path}`);
const sources=spec.sourceInputs.map(relative=>checkedFile(source,relative));
assert.ok(selectSpec(fingerprint(sources[0]).sha256),'PRODUCER_IDENTITY_MISMATCH');
const explicitOutput=process.env.YMCC_WORKSPACE_TEST_OUTPUT;
const evidence=path.resolve(HERE,'../../../../../../..','Testing','YMCC','Evidence');
const output=explicitOutput?path.resolve(explicitOutput):fs.mkdtempSync(path.join(evidence,'workspace-datachain-maintenance-'));
if(explicitOutput)fs.mkdirSync(output,{recursive:false});
const fixture=path.join(output,'finite-source');fs.mkdirSync(fixture);
for(const [i,file] of spec.sourceInputs.entries()){const dst=path.join(fixture,file);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.copyFileSync(sources[i],dst);}
let sequence=0;
const next=(faultId=null,repo=fixture)=>prepareCase({repoRoot:repo,caseDir:path.join(output,'control-'+(++sequence)),faultId});
const rejectPre=plan=>assert.throws(()=>executeCase(plan),/PRE_EXECUTION_INPUT_CHANGED/);
let baseline;
function getBaseline(){
  if(!baseline){
    const result=runSuite({repoRoot:fixture,outDir:path.join(output,'suite')});
    assert.equal(result.ok,true);assert.equal(result.receipts.length,3);
    baseline=result;
  }
  return baseline;
}
const reviewedSpec=repo=>{
  const selected=selectSpec(fingerprint(path.join(repo,spec.sourceInputs[0])).sha256);
  assert.ok(selected,'Expected a pinned producer specification');
  return selected;
};
test('original positive plus exactly two original named semantic failures',()=>{
  const baseline=getBaseline();
  const selected=reviewedSpec(fixture);
  for(const receipt of baseline.receipts){assert.equal(verifyReceipt(receipt),true);const trace=json(path.join(receipt.caseDir,'trace.json'));assert.equal(trace.vm.length,selected.vmCount??6);assert.ok(trace.calls.normalizeWorkspaceSnapshot.calls>=1000);assert.ok(trace.calls.artworkEntry.calls>=3000);}
});
test('adapter separates source/artifact/output and preserves 30000ms budget',()=>{
  const adapter=getAdapter(fixture);assert.equal(adapter.timeoutMs,30000);assert.equal(adapter.artifactInputs.length,1);assert.ok(adapter.artifactInputs.length<=3072);
  assert.equal(adapter.path,MODULE+'/run.mjs');assert.equal(adapter.evidenceInputs.length,FILES.length+3);assert.equal(adapter.blockedReason,undefined);
  assert.ok(adapter.evidenceInputs.includes(MODULE+'/current-vm.mjs'));
  assert.ok(adapter.evidenceInputs.includes(MODULE+'/current-spec.json'));
  assert.ok(!adapter.evidenceInputs.some(file=>/(?:\.test\.mjs|README\.md)$/.test(file)));
  assert.equal(adapter.artifactInputs[0],process.execPath);assert.ok(!adapter.evidenceInputs.some(f=>path.isAbsolute(f)));assert.deepEqual(adapter.resultFiles,['workspace-datachain/result.json']);
});
test('fresh output directory is mandatory',()=>assert.throws(()=>runSuite({repoRoot:fixture,outDir:path.join(output,'suite')}),/EEXIST/));
test('stale original report cannot be replayed',()=>{const plan=next();fs.mkdirSync(path.dirname(plan.report),{recursive:true});fs.copyFileSync(getBaseline().receipts[0].caseDir+'/Build/CustomSteamLibrary/ui-datachain-summary.json',plan.report);assert.throws(()=>executeCase(plan),/FRESH_OUTPUT_REQUIRED/);});
test('copied product source tamper is control failure',()=>{const plan=next();fs.appendFileSync(plan.viewInputs[1].path,'\n// tamper');rejectPre(plan);});
test('original producer tamper is control failure',()=>{const plan=next();fs.appendFileSync(plan.viewInputs[0].path,'\n// tamper');rejectPre(plan);});
test('upstream owned source change after capture is rejected',()=>{
  const repo=path.join(output,'upstream-tamper');fs.mkdirSync(repo);for(const file of spec.sourceInputs){const dst=path.join(repo,file);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.copyFileSync(path.join(fixture,file),dst);}
  const plan=next(null,repo);fs.appendFileSync(path.join(repo,spec.sourceInputs[1]),'\n// tamper');rejectPre(plan);
});
test('exact saved VM code input tamper is control failure',()=>{const plan=next();fs.appendFileSync(plan.vmIdentity.path,' ');rejectPre(plan);});
test('observer config tamper is control failure',()=>{const plan=next();fs.appendFileSync(plan.configFile,' ');rejectPre(plan);});
test('actual reviewed helper tool tamper is control failure',async()=>{
  const cloned=path.join(output,'module-clone');fs.mkdirSync(cloned);for(const file of FILES)fs.copyFileSync(path.join(HERE,file),path.join(cloned,file));
  const module=await import(pathToFileURL(path.join(cloned,'run.mjs')).href);
  const plan=module.prepareCase({repoRoot:fixture,caseDir:path.join(output,'helper-tamper')});fs.appendFileSync(path.join(cloned,'observe.cjs'),'\n// tamper');assert.throws(()=>module.executeCase(plan),/PRE_EXECUTION_INPUT_CHANGED/);
});
test('wrong executable identity is rejected before launch',()=>{const plan=next();plan.tools[0].sha256='0'.repeat(64);rejectPre(plan);});
test('actual VM code differs from observer expected input: never semantic detection',()=>{
  const plan=next(spec.faults[0].id),cfg=json(plan.configFile);cfg.vm[0].code+='\n// wrong VM';cfg.vm[0].sha256='0'.repeat(64);
  fs.writeFileSync(plan.configFile,JSON.stringify(cfg));plan.configIdentity=fingerprint(plan.configFile);
  const receipt=executeCase(plan);assert.equal(receipt.accepted,false);assert.equal(receipt.semanticDetected,false);assert.equal(receipt.controlStatus,'FAIL');
});
test('source syntax error after VM entry is not a semantic negative',()=>{
  const repo=path.join(output,'syntax-source');fs.mkdirSync(repo);for(const file of spec.sourceInputs){const dst=path.join(repo,file);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.copyFileSync(path.join(fixture,file),dst);}
  const file=path.join(repo,spec.sourceInputs[1]);fs.writeFileSync(file,fs.readFileSync(file,'utf8').replace('function isWorkspaceRecord(value) {','function isWorkspaceRecord(value) { @'));
  const plan=next(spec.faults[0].id,repo),receipt=executeCase(plan);assert.equal(receipt.semanticDetected,false);assert.equal(receipt.accepted,false);assert.ok(receipt.controlFailures.includes('FRESH_REPORT_OR_TRACE_MISSING'));
});
test('a different semantic fault cannot satisfy the requested fault',()=>{
  const receipt=getBaseline().receipts[1],report=json(path.join(receipt.caseDir,'Build/CustomSteamLibrary/ui-datachain-summary.json')),trace=json(path.join(receipt.caseDir,'trace.json'));
  assert.equal(semanticVerdict({report,trace,exitCode:1,faultId:spec.faults[1].id,controlsOk:true}),false);
});
test('positive report cannot count as semantic detection',()=>{
  const receipt=getBaseline().receipts[0];assert.equal(semanticVerdict({report:json(path.join(receipt.caseDir,'Build/CustomSteamLibrary/ui-datachain-summary.json')),trace:json(path.join(receipt.caseDir,'trace.json')),exitCode:1,faultId:spec.faults[0].id,controlsOk:true}),false);
});
test('missing newly produced output is control failure',()=>{
  const plan=next(spec.faults[0].id),receipt=executeCase(plan);assert.equal(receipt.accepted,true);fs.renameSync(plan.report,plan.report+'.original-archived');
  const reevaluated=evaluateCase(plan,receipt.child);assert.equal(reevaluated.semanticDetected,false);assert.ok(reevaluated.controlFailures.includes('FRESH_REPORT_OR_TRACE_MISSING'));assert.equal(verifyReceipt(receipt),false);
});
test('output tamper invalidates the receipt even if stdout is also forged',t=>{
  const plan=next(),read=fs.readFileSync;
  let reportReads=0;
  const observer=t.mock.method(fs,'readFileSync',(file,...args)=>{
    if(file===plan.report)reportReads++;
    return read(file,...args);
  });
  const receipt=executeCase(plan);
  observer.mock.restore();
  assert.equal(reportReads,1,'parsing, stdout comparison and report pin use one read');
  assert.equal(verifyReceipt(receipt),true);
  assert.equal(verifyReceipt({accepted:true,sourceBefore:[],vmInputBefore:[],toolBefore:[],outputAfter:[]}),false);
  assert.equal(verifyReceipt({...receipt,outputAfter:receipt.outputAfter.filter(row=>path.basename(row.path)!=='trace.json')}),false);
  assert.equal(verifyReceipt({...receipt,outputAfter:[...receipt.outputAfter.slice(1),receipt.outputAfter[1]]}),false);
  assert.equal(verifyReceipt({...receipt,vmInputAfter:[]}),false);
  assert.equal(verifyReceipt({...receipt,controlStatus:'FAIL'}),false);
  const trace=json(plan.trace);
  const original=fs.readFileSync(plan.trace);
  trace.vm[0].code+='\n// not the reviewed VM input';
  fs.writeFileSync(plan.trace,JSON.stringify(trace));
  const repinned={...receipt,outputAfter:receipt.outputAfter.map(row=>row.path===plan.trace?fingerprint(plan.trace):row)};
  assert.equal(verifyReceipt(repinned),false);
  fs.writeFileSync(plan.trace,original);
  assert.equal(verifyReceipt(receipt),true);
  fs.appendFileSync(plan.report,' ');fs.appendFileSync(path.join(plan.caseDir,'stdout.txt'),' ');assert.equal(verifyReceipt(receipt),false);
});
test('incomplete VM and non-assertion failures cannot count as detection',()=>{
  const receipt=getBaseline().receipts[1],report=json(path.join(receipt.caseDir,'Build/CustomSteamLibrary/ui-datachain-summary.json')),trace=json(path.join(receipt.caseDir,'trace.json'));
  trace.assertions.forEach(a=>a.code='ERR_TOOL_FAILURE');assert.equal(semanticVerdict({report,trace,exitCode:1,faultId:spec.faults[0].id,controlsOk:true}),false);
  trace.vm[0].completed=false;assert.equal(semanticVerdict({report,trace,exitCode:1,faultId:spec.faults[0].id,controlsOk:true}),false);
});
test('existing symlink source escaping the finite repo is rejected',()=>{
  const repo=path.join(output,'escape-source');fs.mkdirSync(repo);fs.symlinkSync(path.join(fixture,'tools'),path.join(repo,'tools'),'junction');assert.throws(()=>next(null,repo),/SOURCE_OUTSIDE_ROOT/);
});
test('forwarded output ancestor is rejected before producer execution',()=>{
  const actual=path.join(output,'actual-owned-output');fs.mkdirSync(actual);const link=path.join(output,'forwarded-output');fs.symlinkSync(actual,link,'junction');
  assert.throws(()=>runSuite({repoRoot:fixture,outDir:path.join(link,'run')}),/OUTPUT_FORWARDING_FORBIDDEN/);assert.deepEqual(fs.readdirSync(actual),[]);
});
test('timeout cannot count as the expected named assertion failure',()=>{
  const plan=next(spec.faults[0].id),receipt=executeCase(plan);assert.equal(receipt.semanticDetected,true);
  assert.equal(verifyReceipt(receipt),true);
  assert.equal(verifyReceipt({...receipt,child:{...receipt.child,exitCode:0}}),false);
  assert.equal(verifyReceipt({...receipt,originalResult:{allPassed:true,caseCount:spec.caseNames.length,failed:[]}}),false);
  const reevaluated=evaluateCase(plan,{...receipt.child,exitCode:null,signal:'SIGTERM',error:{code:'ETIMEDOUT'}});assert.equal(reevaluated.semanticDetected,false);assert.ok(reevaluated.controlFailures.includes('CHILD_EXECUTION_INCOMPLETE'));
});
test('expired suite budget refuses a prepared negative before producer launch',()=>{
  const plan=next(spec.faults[0].id),receipt=executeCase(plan,0);
  assert.equal(receipt.accepted,false);
  assert.equal(receipt.semanticDetected,false);
  assert.equal(receipt.child.error.code,'SUITE_BUDGET_EXHAUSTED');
  assert.equal(receipt.child.exitCode,null);
  assert.equal(fs.existsSync(plan.report),false);
  assert.equal(fs.existsSync(plan.trace),false);
  assert.equal(verifyReceipt(receipt),false);
});
test('VM source changes after execution invalidate saved receipts',()=>{
  const plan=next(spec.faults[1].id),receipt=executeCase(plan);assert.equal(receipt.semanticDetected,true);fs.appendFileSync(plan.viewInputs[1].path,'\n// post-execution tamper');assert.equal(verifyReceipt(receipt),false);
});

// Historical creation failures retain their status; this consumer proves only its declared source bytes.
function historicalView(){
  const dir=path.join(output,'historical-source-'+(++sequence));fs.mkdirSync(dir);
  for(const file of spec.sourceInputs){const dst=path.join(dir,file);fs.mkdirSync(path.dirname(dst),{recursive:true});fs.copyFileSync(path.join(fixture,file),dst);}
  const metadata=path.join(dir,'.ymcc-source-snapshot');fs.mkdirSync(metadata);
  const manifest={schemaVersion:1,kind:'ymcc-fixed-source-snapshot',status:'FAIL',snapshotRoot:dir,sourceRoot:'C:/historical-unavailable-primary',files:spec.sourceInputs.map(relative=>({path:relative,size:fs.statSync(path.join(dir,relative)).size,sha256:fingerprint(path.join(dir,relative)).sha256}))};
  const file=path.join(metadata,'manifest.json');fs.writeFileSync(file,JSON.stringify(manifest));return {dir,file,manifest};
}
test('historical failed capture remains failed metadata while exact consumed sources pass original cases',t=>{
  const old=historicalView(),read=fs.readFileSync,before=fingerprint(old.file);
  let manifestReads=0;
  const observer=t.mock.method(fs,'readFileSync',(file,...args)=>{
    if(file===old.file)manifestReads++;
    return read(file,...args);
  });
  const result=runSuite({repoRoot:old.dir,outDir:path.join(output,'historical-pass-'+(++sequence))});
  observer.mock.restore();
  assert.equal(manifestReads,2,'one manifest admission read and one post-run verification read');
  assert.equal(result.snapshot.sha256,before.sha256);
  assert.equal(result.ok,true);assert.equal(result.snapshot.status,'FAIL');assert.equal(result.snapshot.wholeSnapshotReverifiedByThisModule,false);assert.equal(result.receipts[0].originalResult.caseCount,reviewedSpec(old.dir).caseNames.length);assert(result.receipts.slice(1).every(row=>row.semanticDetected));assert.equal(json(old.file).status,'FAIL');
});
test('historical wrong repository, unknown capture status and duplicate consumed source refuse before VM',()=>{
  for(const mutate of [row=>row.manifest.snapshotRoot=fixture,row=>row.manifest.status='IN_PROGRESS',row=>row.manifest.files.push({...row.manifest.files[0]})]){
    const old=historicalView();mutate(old);fs.writeFileSync(old.file,JSON.stringify(old.manifest));const out=path.join(output,'historical-reject-'+(++sequence));
    assert.throws(()=>runSuite({repoRoot:old.dir,outDir:out}),/COMPLETED_SNAPSHOT_REQUIRED|SNAPSHOT_SOURCE_IDENTITY_MISMATCH/);assert.equal(fs.existsSync(path.join(out,'positive')),false);
  }
});
test('historical changed consumed source is refused without changing pinned manifest or starting VM',t=>{
  const old=historicalView(),before=fingerprint(old.file),changed=path.join(old.dir,spec.sourceInputs[2]);
  fs.appendFileSync(changed,'\n<!-- changed after capture -->');const out=path.join(output,'historical-source-reject-'+(++sequence));
  const read=fs.readFileSync;
  let sourceReads=0;
  t.mock.method(fs,'readFileSync',(file,...args)=>{
    if(file===changed)sourceReads++;
    return read(file,...args);
  });
  assert.throws(()=>runSuite({repoRoot:old.dir,outDir:out}),/SNAPSHOT_SOURCE_IDENTITY_MISMATCH/);assert.equal(fingerprint(old.file).sha256,before.sha256);assert.equal(fs.existsSync(path.join(out,'positive')),false);
  assert.equal(sourceReads,1,'Snapshot preflight must reuse the initial source fingerprint');
});
