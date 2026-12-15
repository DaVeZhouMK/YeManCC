import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync as spawn } from 'node:child_process';
import { bootFixtureChildEnvironment, createFixtureCaseScratch } from '../../boot_modes_fixture/harness.mjs';
import { configureCandidateAdapters } from './candidate-options.mjs';
import { applyJointTriageVerdict, frozenJointEvidencePlan, parseArgs, planAdapter, runFrozenJointAdapters, writeReport } from './cli.mjs';
import { auditLifecycleAcceptance } from './capability-lifecycle/index.mjs';
import { lifecycleContract as deckyContract } from './decky-persistent-lifecycle/contract.mjs';
import { getExtraAdapters } from './extra-adapters.mjs';
import { runProcess, executeAdapter, validateAdapters, verdictFor, compareRuns, makeCoverageWorkItems, MAX_ARTIFACT_INPUTS } from './runner.mjs';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const coreWorkspace = path.resolve(repo, '../../../Testing/YMCC/Workspace');
const scratch = createFixtureCaseScratch(coreWorkspace), { root: temp } = scratch;
after(() => scratch.remove());
const spawnSync = (executable, args, options = {}) => spawn(executable, args, {
  ...options, env: bootFixtureChildEnvironment(temp, options.env),
});
const pin = 'a'.repeat(64);
test('single-case regression cannot suppress inventory for full acceptance or wider selections',()=>{
 const exact=['--mode','run','--test','fan.parent-exit-contract'];
 assert.equal(parseArgs(exact).singleCase,undefined);
 assert.equal(parseArgs([...exact,'--single-case']).singleCase,true);
 for(const suffix of [['--require-all'],['--profile','full'],['--profile','sleep'],['--test','network.http-deadline'],['--capability','fan'],['--domain','fan'],['--receipt','prior.json']]){
  assert.throws(()=>parseArgs([...exact,'--single-case',...suffix]),/SINGLE_CASE_REQUIRES_EXACT_DESKTOP_RUN/);
 }
 assert.throws(()=>parseArgs(['--mode','run','--single-case']),/SINGLE_CASE_REQUIRES_EXACT_DESKTOP_RUN/);
 assert.throws(()=>parseArgs(['--mode','plan','--test','fan.parent-exit-contract','--single-case']),/SINGLE_CASE_REQUIRES_EXACT_DESKTOP_RUN/);
 assert.throws(()=>parseArgs([...exact,'--single-case','--single-case']),/DUPLICATE_ARGUMENT:single-case/);
});
const options = { payloadRoot:'D:/candidate fan', lightingPayloadRoot:'D:/candidate light', expectedHelperSha256:pin,
  runtimeRoot:'D:/candidate runtime', sharedRuntimeRoot:'D:/candidate shared', hcProfile:'D:/profile.json', hcVersion:'future-candidate' };
const byId = rows => Object.fromEntries(rows.map(row => [row.id,row]));
test('frozen joint keeps both Decky registrations in one local evidence root', () => {
 const core=path.dirname(coreWorkspace),localCore=path.join(coreWorkspace,'local-frozen-core');
 const runDir=path.join(core,'Evidence','fixture','run'),controller={id:'controller.coordinator-lifecycle'};
 const parent={id:'plugins.decky-persistent-lifecycle'},owned={id:'plugins.decky-owned-runtime-lifecycle'};
 assert.deepEqual(frozenJointEvidencePlan({selected:[controller,parent,owned],runDir,localCore}),
  {main:runDir,decky:path.join(localCore,'Evidence','run')});
 assert.deepEqual(frozenJointEvidencePlan({selected:[controller],runDir,localCore}),{main:runDir});
 for(const row of [parent,owned])assert.throws(()=>frozenJointEvidencePlan({selected:[controller,row],runDir,localCore}),/REQUIRES_DECKY_PAIR/);
 assert.throws(()=>frozenJointEvidencePlan({selected:[controller,parent,owned],runDir,localCore:core}),/REQUIRES_LOCAL_CORE/);
 assert.throws(()=>frozenJointEvidencePlan({selected:[controller,parent,owned],runDir:path.join(localCore,'Evidence','run'),localCore}),/REQUIRES_CORE_EVIDENCE/);
});
test('frozen joint triage requires explicit Decky pair and rejects full acceptance', () => {
 const selection='controller.coordinator-lifecycle,plugins.decky-persistent-lifecycle,plugins.decky-owned-runtime-lifecycle';
 const args=['--frozen-controller-joint','--mode','run','--out-dir',temp,'--test',selection];
 assert.equal(parseArgs(args).jointTriage,undefined);
 assert.equal(parseArgs([...args,'--joint-triage']).jointTriage,true);
 assert.throws(()=>parseArgs([...args,'--require-all','--joint-triage']),/JOINT_TRIAGE_REQUIRES/);
 assert.throws(()=>parseArgs(['--joint-triage']),/JOINT_TRIAGE_REQUIRES/);
 assert.throws(()=>parseArgs([...args.slice(0,-1),'controller.coordinator-lifecycle','--joint-triage']),/JOINT_TRIAGE_REQUIRES/);
});
test('frozen joint triage preserves dispatch, lifecycle reporting and non-acceptance', async () => {
 const controller={id:'controller.coordinator-lifecycle'},monitor={id:'lifecycle.monitor-notice-real-webview'};
 const decky=[{id:'plugins.decky-persistent-lifecycle',lifecycleContract:deckyContract},
  {id:'plugins.decky-owned-runtime-lifecycle',lifecycleComponent:{
   featureId:'plugins.decky',parentAdapterId:'plugins.decky-persistent-lifecycle',role:'fixture-owned-component',
   persistence:'persistent',rationale:'Models skipped component dispatch without probing host tools.',
   sourceInputs:['native/decky_sidebar_runtime.h'],resources:['workers'],evidenceFile:'result.json',fullPersistentAcceptance:false,
  }}];
 const all=[controller,monitor,...decky];
 for(const [tag,jointTriage,status,skip,exitCode] of [['default',false,'FAIL',false,2],['default-pass',false,'PASS',false,0],['fail',true,'FAIL',true,2],
  ['timeout',true,'TIMEOUT',true,2],['pass',true,'PASS',false,10],['blocked',true,'BLOCKED',false,10]]){
  const deckyDir=path.join(temp,'decky-'+tag), calls=[];
  const actual=await runFrozenJointAdapters(all,{jointTriage,onProgress:()=>{}},{controller},{decky:deckyDir},{
   execute:async row=>{calls.push(row.id);return {id:row.id,status:'PASS'};},
   run:async rows=>{calls.push(...rows.map(r=>r.id));return rows.map(r=>({id:r.id,status:r===monitor?status:'PASS'}));},
  });
  assert.deepEqual(actual.map(r=>r.id),all.map(r=>r.id));
  assert.deepEqual(calls,(skip?all.slice(0,2):all).map(r=>r.id));
  assert.equal(fs.existsSync(deckyDir),!skip);
  const verdict=applyJointTriageVerdict(verdictFor({results:actual,selectedCount:all.length}),jointTriage);
  assert.equal(verdict.exitCode,exitCode);
  if(tag==='pass')assert.equal(verdict.status,'JOINT_TRIAGE_ONLY_NOT_ACCEPTANCE');
  if(skip){
   const skipped=actual.slice(2);
   assert(skipped.every(r=>r.status==='NOT_RUN'&&r.executedThisRun===false&&r.actualPassedThisRun===false&&r.stoppedAfter.id===monitor.id&&r.stoppedAfter.status===status));
   assert.equal(verdictFor({results:skipped,selectedCount:skipped.length}).exitCode,10);
   const lifecycleAcceptance=auditLifecycleAcceptance({repoRoot:repo,adapters:decky,results:skipped});
   assert.equal(lifecycleAcceptance.softwareAcceptance,false);
   assert.equal(lifecycleAcceptance.summary.passed,0);
   assert(lifecycleAcceptance.features.some(row=>row.diagnostics.some(d=>d.code==='LIFECYCLE_RUNTIME_NOT_RUN')));
   assert(lifecycleAcceptance.components.some(row=>row.componentExecutionStatus==='NOT_RUN'&&row.diagnostics.some(d=>d.code==='LIFECYCLE_COMPONENT_NOT_RUN')));
   const reportDir=fs.mkdirSync(path.join(temp,'report-'+tag),{recursive:true});
   writeReport({runId:tag,mode:'run',profile:'desktop',results:actual,verdict,lifecycleAcceptance},reportDir);
   const report=fs.readFileSync(path.join(reportDir,'report.md'),'utf8');
   assert.match(report,/记录 4 项，1 项本轮通过，2 项未运行/);
   assert(report.includes(`${monitor.id} (${status})`));
  }
 }
});
test('global report counts a parent-dependent skip as not run',()=>{
 const out=fs.mkdtempSync(path.join(temp,'parent-skip-report-'));
 const results=[{id:'fixture.child',domain:'plugins',source:'tools/child.mjs',scope:'behavioral-mock',status:'NOT_RUN_PARENT',executedThisRun:false,actualPassedThisRun:false,durationMs:0}];
 const verdict=verdictFor({results,selectedCount:1});
 const report={runId:'parent-skip',mode:'run',profile:'desktop',results,verdict};
 writeReport(report,out);
 assert.equal(verdict.status,'BLOCKED');
 assert.match(fs.readFileSync(path.join(out,'report.md'),'utf8'),/记录 1 项，0 项本轮通过，1 项未运行/);
 const original=fs.readFileSync(path.join(out,'report.md'));
 assert.throws(()=>writeReport({...report,runId:'replacement'},out),{code:'EEXIST'});
 assert.deepEqual(fs.readFileSync(path.join(out,'report.md')),original);
 assert.deepEqual(fs.readdirSync(out),['report.md']);
 const prior={...results[0],status:'PASS',executedThisRun:true,actualPassedThisRun:true,durationMs:100};
 const diff=compareRuns({results:[prior]},{results});
 assert.equal(diff.comparisonComplete,false);
 assert.deepEqual(diff.differences.map(r=>[r.comparableCase,r.regressed,r.durationDeltaMs]),[[false,false,null]]);
 const queue=makeCoverageWorkItems({surfaces:[{domain:'plugins',path:'native/source.h',adapterIds:[prior.id]}]},results);
 assert.deepEqual(queue.items[0].pendingAdapterIds,[prior.id]);
});
test('global plan reports invalid core before loading adapters', () => {
 const output=path.join(temp,'invalid-core-plan');
 const picked='sleep.exit-inflight-consumer';
 const child=spawnSync(process.execPath,[path.join(repo,'tools/ymcc_sim/global/cli.mjs'),
  '--mode','plan','--test',picked,'--out-dir',output],{
  cwd:repo,env:{...process.env,YMCC_SIM_CORE_ROOT:repo},encoding:'utf8',windowsHide:true,timeout:8000});
 assert.equal(child.status,10,child.stderr);
 const [run]=fs.readdirSync(output);
 assert.deepEqual(fs.readdirSync(path.join(output,run)),['environment-blocked.json']);
 const raw=fs.readFileSync(path.join(output,run,'environment-blocked.json'),'utf8');
 assert.equal(raw,JSON.stringify({
  schemaVersion:1,status:'BLOCKED',reason:'SIMULATION_CORE_INVALID',detail:'SIMULATION_CORE_SCOPE_INVALID',
  noTestsExecuted:true,requestedTests:[picked],fullProductAcceptance:false}));
});
test('Decky parent plan reports both declared payloads without changing execution admission', () => {
 const root=path.join(temp,'decky-payload-plan');
 const inputs=['PowerControl/decky/LICENSE.decky-loader','PowerControl/decky/PluginLoader_noconsole.exe'];
 fs.mkdirSync(path.dirname(path.join(root,inputs[0])),{recursive:true});
 const item={id:'plugins.decky-persistent-lifecycle',kind:'node',scope:'behavioral-mock',args:[],evidenceInputs:inputs};
 const plan=()=>planAdapter(item,{mode:'plan'},root);
 const ready={...item,runnableHere:true};
 assert.deepEqual(plan(),{...item,blockedReason:'REQUIRED_INPUT_MISSING',missingRequiredInputs:inputs,runnableHere:false});
 fs.writeFileSync(path.join(root,inputs[0]),'inert plan input');
 fs.mkdirSync(path.join(root,inputs[1]));
 assert.deepEqual(plan().missingRequiredInputs,[inputs[1]]);
 assert.deepEqual(planAdapter(item,{mode:'run'},root),ready);
 assert.deepEqual(planAdapter(item,{mode:'inventory'},root),ready);
 const refused={...item,blockedReason:'EXISTING_REFUSAL'};
 assert.deepEqual(planAdapter(refused,{mode:'plan'},root),{...refused,runnableHere:false});
 const undeclared={...item,evidenceInputs:[]};
 assert.deepEqual(planAdapter(undeclared,{mode:'plan'},root),{...undeclared,runnableHere:true});
 const owned={...item,id:'plugins.decky-owned-runtime-lifecycle'};
 assert.deepEqual(planAdapter(owned,{mode:'plan'},root),{...owned,runnableHere:true});
 fs.rmdirSync(path.join(root,inputs[1]));
 fs.writeFileSync(path.join(root,inputs[1]),'inert plan input');
 assert.deepEqual(plan(),ready);
});
// Load only the registrations exercised by each candidate wiring test.
function candidateRegistrations(...ids){return getExtraAdapters(repo,{selectedIds:ids}).filter(row=>ids.includes(row.id));}
test('source-only regressions retain their original arguments and do not mutate registrations', () => {
  const registered=candidateRegistrations('fan.runtime-connection','lighting.signal-consumer'), before=structuredClone(registered);
  const configured=byId(configureCandidateAdapters(registered));
  for(const id of ['fan.runtime-connection','lighting.signal-consumer']) {
    assert.deepEqual(configured[id].args, byId(before)[id].args);
    assert(configured[id].evidenceInputs.includes('tools/ymcc_sim/global/candidate-options.mjs'));
  }
  assert.deepEqual(registered,before);
});
test('Host and lighting candidates reach their distinct public consumer flags', () => {
  const original=byId(candidateRegistrations('fan.runtime-connection','lighting.signal-consumer'));const rows=byId(configureCandidateAdapters(Object.values(original),options));
  assert.deepEqual(rows['fan.runtime-connection'].args.slice(original['fan.runtime-connection'].args.length),
    ['-RuntimeRoot',options.runtimeRoot,'-SharedRuntimeRoot',options.sharedRuntimeRoot,'-HostPayloadRoot',options.payloadRoot]);
  assert.deepEqual(rows['lighting.signal-consumer'].args.slice(original['lighting.signal-consumer'].args.length),
    ['--runtime-root',options.runtimeRoot,'--shared-runtime-root',options.sharedRuntimeRoot,'--hc-version',options.hcVersion,'--hc-profile',options.hcProfile,'--host-payload-root',options.lightingPayloadRoot,'--expected-helper-sha256',pin]);
  assert(!rows['lighting.signal-consumer'].args.includes(options.payloadRoot));
});
test('a lighting payload requires a reviewed pin, and a pin cannot be silently ignored', () => {
  for(const item of [{lightingPayloadRoot:'D:/light'},{expectedHelperSha256:pin},{lightingPayloadRoot:'D:/light',expectedHelperSha256:'invalid'}])
    assert.throws(()=>configureCandidateAdapters(candidateRegistrations('lighting.signal-consumer'),item),/CANDIDATE|PIN/);
});
test('candidate inputs reject control characters without interpreting path characters', () => {
  for(const key of ['runtimeRoot','sharedRuntimeRoot','payloadRoot','hcVersion','hcProfile'])
    for(const value of ['',null,[], 'D:/candidate\n--unsafe','D:/candidate\0'])
      assert.throws(()=>configureCandidateAdapters(candidateRegistrations('fan.runtime-connection','lighting.signal-consumer'),{[key]:value}),/INVALID_CANDIDATE_INPUT/);
});
test('CLI parses explicit candidates without pinning a version or rewriting roots', () => {
 const parsed=parseArgs(['--runtime-root',options.runtimeRoot,'--shared-runtime-root',options.sharedRuntimeRoot,
 '--lighting-payload-root',options.lightingPayloadRoot,'--expected-helper-sha256',pin,'--hc-profile',options.hcProfile,'--hc-version',options.hcVersion]);
 for(const key of ['runtimeRoot','sharedRuntimeRoot','lightingPayloadRoot','expectedHelperSha256','hcProfile','hcVersion'])assert.equal(parsed[key],options[key]);
 assert.throws(()=>parseArgs(['--lighting-payload-root','one','--lighting-payload-root','two']),/DUPLICATE_ARGUMENT/);
});
test('actual CLI plan persists both candidate argument lists and explicit identities', () => {
 const output=path.join(temp,'plan');
 const args=['--mode','plan','--profile','full','--test','fan.runtime-connection,lighting.signal-consumer','--out-dir',output,
 '--payload-root',options.payloadRoot,'--runtime-root',options.runtimeRoot,'--shared-runtime-root',options.sharedRuntimeRoot,
 '--lighting-payload-root',options.lightingPayloadRoot,'--expected-helper-sha256',pin,'--hc-profile',options.hcProfile,'--hc-version',options.hcVersion];
 const child=spawnSync(process.execPath,[path.join(repo,'tools/ymcc_sim/global/cli.mjs'),...args],{cwd:repo,encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(child.status,12,child.stderr);
 const resultFile=child.stdout.match(/^RESULT (.+)$/m)?.[1].trim();assert(resultFile,child.stdout);
 const result=JSON.parse(fs.readFileSync(resultFile,'utf8'));
 assert.deepEqual(result.candidateInputs,options);
 const plan=JSON.parse(fs.readFileSync(path.join(path.dirname(resultFile),'plan.json'),'utf8'));
 const rows=byId(plan.adapters);
 assert(rows['lighting.signal-consumer'].args.includes(options.lightingPayloadRoot));
 assert(rows['lighting.signal-consumer'].args.includes(pin));
 assert(rows['fan.runtime-connection'].args.includes(options.runtimeRoot));
 assert.equal(result.results.length,0);assert.equal(plan.noTestsExecuted,true);
});
const parentExit='fan.parent-exit-contract';
test('parent exit contract plans an explicit Host root and only its own payload artifacts', () => {
 const payloadRoot=path.join(temp,'private fan Host');
 fs.mkdirSync(payloadRoot);
 const names=['YeManFanHost.exe','YeManFanHost.dll','YeManFanBackend.dll','YeManFanHost.deps.json','YeManFanHost.runtimeconfig.json','WinRT.Runtime.dll'];
 for(const name of names)fs.writeFileSync(path.join(payloadRoot,name),'synthetic plan input');
 const child=spawnSync(process.execPath,[path.join(repo,'tools/ymcc_sim/global/cli.mjs'),'--mode','plan','--profile','desktop',
  '--test',parentExit,'--payload-root',payloadRoot,'--runtime-root',path.join(temp,'unrelated HC'),'--out-dir',path.join(temp,'parent-plan')],
  {cwd:repo,encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(child.status,12,child.stderr);
 const resultFile=child.stdout.match(/^RESULT (.+)$/m)?.[1].trim();assert(resultFile,child.stdout);
 const plan=JSON.parse(fs.readFileSync(path.join(path.dirname(resultFile),'plan.json'),'utf8'));
 assert.deepEqual(plan.adapters.map(row=>row.id),[parentExit]);
 const [adapter]=plan.adapters;
 assert.deepEqual(adapter.args,['-EvidenceDir','{outDir}/parent-exit','-HostPayloadRoot',payloadRoot]);
 assert.deepEqual(adapter.artifactInputs,names.map(name=>path.join(payloadRoot,name)));
 assert.equal(adapter.runnableHere,true);
 assert.equal(adapter.blockedReason,undefined);
 assert.equal(adapter.timeoutMs,120000);
 assert.equal(plan.noTestsExecuted,true);
});
test('parent exit contract plan lists missing or non-file Host artifacts without starting a Host', () => {
 const payloadRoot=path.join(temp,'incomplete fan plan');
 fs.mkdirSync(payloadRoot);
 fs.mkdirSync(path.join(payloadRoot,'YeManFanHost.exe'));
 for(const name of ['YeManFanHost.dll','YeManFanHost.deps.json','YeManFanHost.runtimeconfig.json'])
  fs.writeFileSync(path.join(payloadRoot,name),'synthetic plan input');
 const child=spawnSync(process.execPath,[path.join(repo,'tools/ymcc_sim/global/cli.mjs'),'--mode','plan','--profile','desktop',
  '--test',parentExit,'--payload-root',payloadRoot,'--out-dir',path.join(temp,'parent-plan-missing')],
  {cwd:repo,encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(child.status,12,child.stderr);
 const resultFile=child.stdout.match(/^RESULT (.+)$/m)?.[1].trim();assert(resultFile,child.stdout);
 const plan=JSON.parse(fs.readFileSync(path.join(path.dirname(resultFile),'plan.json'),'utf8'));
 assert.deepEqual(plan.adapters.map(row=>row.id),[parentExit]);
 const [adapter]=plan.adapters;
 assert.equal(adapter.runnableHere,false);
 assert.equal(adapter.blockedReason,'EXPLICIT_CANDIDATE_ARTIFACT_MISSING');
 assert.deepEqual(adapter.missingCandidateArtifacts,['YeManFanHost.exe','YeManFanBackend.dll'].map(name=>path.join(payloadRoot,name)));
 assert.equal(plan.noTestsExecuted,true);
 assert.deepEqual(JSON.parse(fs.readFileSync(resultFile,'utf8')).results,[]);
});
test('parent exit contract blocks absent or incomplete roots without starting a Host', async () => {
 const [registered]=getExtraAdapters(repo,{selectedIds:[parentExit]}).filter(row=>row.id===parentExit);
 assert(registered);
 const [unconfigured]=configureCandidateAdapters([registered]);
 const runDir=path.join(temp,'parent-absent');
 const absent=await executeAdapter(unconfigured,{repoRoot:repo,runDir,env:{YEMAN_SIM_PAYLOAD_ROOT:'must-not-use'}});
 assert.equal(absent.status,'BLOCKED');assert.equal(absent.reason,'EXPLICIT_CURRENT_HOST_PAYLOAD_REQUIRED');
 assert(!fs.existsSync(path.join(absent.evidenceDir,'arguments.json')));
 const payloadRoot=path.join(temp,'incomplete Host');fs.mkdirSync(payloadRoot);
 const [configured]=configureCandidateAdapters([registered],{payloadRoot});
 const missing=await executeAdapter(configured,{repoRoot:repo,runDir:path.join(temp,'parent-incomplete'),payloadRoot});
 assert.equal(missing.status,'BLOCKED');assert.equal(missing.reason,'EXPLICIT_CANDIDATE_ARTIFACT_MISSING');
 assert(!fs.existsSync(path.join(missing.evidenceDir,'arguments.json')));
 const [templated]=configureCandidateAdapters([registered],{payloadRoot:path.join(temp,'{outDir}')});
 assert.equal(templated.blockedReason,'INVALID_PARENT_EXIT_PAYLOAD_ROOT');
});
test('the actual child process receives spaces, dollar signs and shell syntax as literal arguments', async () => {
 const value='D:/candidate space/$() `literal` & no-shell';
 const rows=byId(configureCandidateAdapters(candidateRegistrations('lighting.signal-consumer'),{lightingPayloadRoot:value,expectedHelperSha256:pin}));
 const args=rows['lighting.signal-consumer'].args.slice(2);
 const file=path.join(temp,'capture.mjs');fs.writeFileSync(file,'console.log(JSON.stringify({args:process.argv.slice(2),temp:process.env.TEMP,cache:process.env.NODE_DISABLE_COMPILE_CACHE}));');
 const result=await runProcess(process.execPath,[file,...args],{cwd:repo,env:bootFixtureChildEnvironment(temp,{SystemRoot:process.env.SystemRoot}),timeoutMs:3000});
 assert.equal(result.exitCode,0,result.stderr);
 assert.deepEqual(JSON.parse(result.stdout),{args:['--host-payload-root',value,'--expected-helper-sha256',pin],temp,cache:'1'});
});

function artifactFixture(id,body) {
 const root=path.join(temp,id);fs.mkdirSync(root);const entry=path.join(root,'case.mjs');fs.writeFileSync(entry,body);
 const candidate=path.join(root,'candidate.dll');
 const adapter={id,domain:'fixture',title:id,kind:'node',scope:'behavioral-mock',path:'case.mjs',args:[],profiles:['desktop'],timeoutMs:3000,evidenceInputs:[],artifactInputs:[candidate]};
 return {root,candidate,adapter,runDir:path.join(root,'results')};
}
test('missing explicit candidate blocks before its consumer is launched', async () => {
 const f=artifactFixture('missing-candidate',"throw Error('must not launch');");
 const result=await executeAdapter(f.adapter,{repoRoot:f.root,runDir:f.runDir});
 assert.equal(result.status,'BLOCKED');assert.equal(result.reason,'EXPLICIT_CANDIDATE_ARTIFACT_MISSING');assert.equal(result.pid,undefined);
});
test('unchanged explicit candidate bytes are captured by the actual runner', async () => {
 const f=artifactFixture('stable-candidate',"console.log('consumer executed');");fs.writeFileSync(f.candidate,'original');
 const result=await executeAdapter(f.adapter,{repoRoot:f.root,runDir:f.runDir});
 assert.equal(result.status,'PASS');assert.equal(result.candidateArtifactChanged,false);
 assert.equal(result.candidateArtifacts[0].path,f.candidate);assert.match(result.candidateArtifacts[0].sha256,/^[a-f0-9]{64}$/);
});
test('a candidate changed during the real process cannot pass or hide behind opt-in BLOCKED', async () => {
 for(const exit of [0,10]){
  const id=`changed-candidate-${exit}`;const root=path.join(temp,id);const target=path.join(root,'candidate.dll');
  const f=artifactFixture(id,`import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(target)},'changed');process.exitCode=${exit};`);
  fs.writeFileSync(f.candidate,'original');f.adapter.blockedExitCodes=[10];
  const result=await executeAdapter(f.adapter,{repoRoot:f.root,runDir:f.runDir});
  assert.equal(result.status,'FAIL');assert.equal(result.candidateArtifactChanged,true);assert.equal(result.sourceChanged,false);
 }
});
test('artifact paths must be explicit absolute files with a bounded schema', () => {
 const f=artifactFixture('schema-candidate','');
 for(const artifactInputs of [['relative.dll'],['x\ninvalid'],[null],Array(MAX_ARTIFACT_INPUTS+1).fill(f.candidate),'not-an-array'])
   assert.throws(()=>validateAdapters([{...f.adapter,artifactInputs}],f.root),/ARTIFACT_INPUTS_INVALID/);
});

test('a newly installed candidate never replaces the pinned old Host failure control', () => {
 const source=candidateRegistrations('fan.open-side-effect-isolation');const oldRoot='D:/immutable old baseline';
 const rows=byId(configureCandidateAdapters(source,{...options,legacyHostRoot:oldRoot}));
 const args=rows['fan.open-side-effect-isolation'].args;
 assert(args.includes(oldRoot));assert(!args.includes(options.payloadRoot));
 assert.equal(args[args.indexOf('--hc-assembly')+1],path.join(options.runtimeRoot,'HandheldCompanion.dll'));
 const noOverride=byId(configureCandidateAdapters(source,options))['fan.open-side-effect-isolation'];
 assert(!noOverride.args.includes('--legacy-host-root'));assert(!noOverride.args.includes(options.payloadRoot));
});
test('the CLR compatibility consumer receives the same exact runtime, shared and new Host roots', () => {
 const rows=byId(configureCandidateAdapters(candidateRegistrations('lifecycle.runtime-connectivity'),options));
 const args=rows['lifecycle.runtime-connectivity'].args;
 for(const [flag,value] of [['--runtime-root',options.runtimeRoot],['--shared-runtime-root',options.sharedRuntimeRoot],['--host-payload-root',options.payloadRoot]])
  assert.equal(args[args.indexOf(flag)+1],value);
 assert(rows['lifecycle.runtime-connectivity'].artifactInputs.some(file=>file.endsWith('YeManFanHost.dll')));
});

test('OneX coexistence consumes the explicit current candidate and never reuses the MSI pre-fix override',()=>{
 const result=byId(configureCandidateAdapters(candidateRegistrations('fan.onex-lighting-coexistence'),{...options,legacyHostRoot:'D:/MSI-old-5e'}))['fan.onex-lighting-coexistence'];
 assert.equal(result.args[result.args.indexOf('--candidate-host-root')+1],options.payloadRoot);
 assert.equal(result.args[result.args.indexOf('--hc-assembly')+1],path.join(options.runtimeRoot,'HandheldCompanion.dll'));
 assert(!result.args.includes('D:/MSI-old-5e'));assert(!result.args.includes('--legacy-root'));
 assert(result.artifactInputs.some(file=>file===path.resolve(options.payloadRoot,'YeManFanHost.dll')));
});

function wholeHostSelection(){
 const contractPath=path.join(temp,'complete-host-reviewed.json');
 const contract=JSON.parse(fs.readFileSync(path.join(repo,'tools/ymcc_sim/global/complete-host-selftest/fixtures/98-success-contract.json'),'utf8'));
 fs.writeFileSync(contractPath,JSON.stringify(contract));return {contractPath,contract};
}
test('whole Host stays blocked until a complete reviewed contract is explicitly selected',()=>{
 const a=candidateRegistrations('fan.complete-host-selftest').find(x=>x.id==='fan.complete-host-selftest');assert(a);
 const current=configureCandidateAdapters([a],{payloadRoot:'D:/reviewed candidate'})[0];
 assert.equal(current.blockedReason,'EXPLICIT_COMPLETE_HOST_CONTRACT_REQUIRED');assert.deepEqual(current.args,[]);
});
test('whole Host candidate binds all payload members and actual Node from its explicit contract',()=>{
 const {contractPath,contract}=wholeHostSelection(),payloadRoot=path.join(temp,'whole payload');
 const a=configureCandidateAdapters(candidateRegistrations('fan.complete-host-selftest'),{payloadRoot,completeHostContract:contractPath}).find(x=>x.id==='fan.complete-host-selftest');
 assert.equal(a.blockedReason,undefined);assert.equal(a.requiresExclusiveHost,true);assert.equal(a.requiresPayloadRoot,true);
 assert.deepEqual(a.args,['-EvidenceDir','{outDir}','-ContractPath',contractPath,'-NodeExe',process.execPath]);
 assert.equal(a.artifactInputs.length,contract.payloadFiles.length+2);
 assert(contract.payloadFiles.every(f=>a.artifactInputs.includes(path.join(payloadRoot,f.name))));
 assert(a.artifactInputs.includes(contractPath));assert(a.artifactInputs.includes(process.execPath));
});
test('whole Host cannot infer its candidate or accept relative, unsafe, or non-selftest contracts',()=>{
 const {contractPath,contract}=wholeHostSelection();
 assert.throws(()=>configureCandidateAdapters(candidateRegistrations('fan.complete-host-selftest'),{completeHostContract:contractPath}),/REQUIRES_PAYLOAD_ROOT/);
 for(const completeHostContract of ['relative.json','D:/contract\ninvalid'])assert.throws(()=>configureCandidateAdapters(candidateRegistrations('fan.complete-host-selftest'),{completeHostContract,payloadRoot:temp}),/EXPLICIT_COMPLETE_HOST_CONTRACT_REQUIRED/);
 contract.hostArguments.push('--real-backend');fs.writeFileSync(contractPath,JSON.stringify(contract));
 assert.throws(()=>configureCandidateAdapters(candidateRegistrations('fan.complete-host-selftest'),{completeHostContract:contractPath,payloadRoot:temp}),/ONLY_COMPLETE_SELFTEST_ARGUMENT_ALLOWED/);
});
test('whole Host contract CLI option is explicit and cannot be provided twice',()=>{
 const p=path.join(temp,'contract.json');assert.equal(parseArgs(['--complete-host-contract',p]).completeHostContract,p);
 assert.throws(()=>parseArgs(['--complete-host-contract',p,'--complete-host-contract',p]),/DUPLICATE_ARGUMENT/);
});

test('actual registered audit rejects an explicitly malformed Host contract before any execution',()=>{
 const contract=path.join(temp,'malformed-audit-contract.json');fs.writeFileSync(contract,JSON.stringify({schemaVersion:1}));
 const child=spawnSync(process.execPath,[path.join(repo,'tools/ymcc_sim/global/cli.mjs'),'--mode','audit','--profile','full','--test','fan.complete-host-selftest','--audit-registered','--receipt',path.join(temp,'no-execution-receipt.json'),'--complete-host-contract',contract,'--payload-root',path.join(temp,'unused-payload'),'--out-dir',path.join(temp,'audit-malformed-contract')],{cwd:repo,encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(child.status,3,child.stdout+child.stderr);assert.match(child.stderr,/CONTRACT_SCHEMA_INVALID/);
 assert(!child.stdout.includes('RECEIPT_AUDIT '),'invalid explicit contract must not be silently replaced by the default registry');
});

test('actual registered audit requires the explicit payload paired with a valid Host contract',()=>{
 const {contractPath}=wholeHostSelection();
 const child=spawnSync(process.execPath,[path.join(repo,'tools/ymcc_sim/global/cli.mjs'),'--mode','audit','--profile','full','--test','fan.complete-host-selftest','--audit-registered','--receipt',path.join(temp,'no-execution-receipt.json'),'--complete-host-contract',contractPath,'--out-dir',path.join(temp,'audit-missing-payload')],{cwd:repo,encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(child.status,3,child.stdout+child.stderr);assert.match(child.stderr,/COMPLETE_HOST_CONTRACT_REQUIRES_PAYLOAD_ROOT/);
});

test('actual registered audit preserves reviewed lighting candidate pin validation',()=>{
 const child=spawnSync(process.execPath,[path.join(repo,'tools/ymcc_sim/global/cli.mjs'),'--mode','audit','--profile','full','--test','lighting.signal-consumer','--audit-registered','--receipt',path.join(temp,'no-execution-receipt.json'),'--lighting-payload-root',path.join(temp,'unused-lighting'),'--expected-helper-sha256','not-a-reviewed-hash','--out-dir',path.join(temp,'audit-invalid-lighting-pin')],{cwd:repo,encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(child.status,3,child.stdout+child.stderr);assert.match(child.stderr,/INVALID_HELPER_CANDIDATE_PIN/);
});
