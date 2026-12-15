import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createFixtureCaseScratch} from '../../boot_modes_fixture/harness.mjs';
import { fileURLToPath } from 'node:url';
import { sourcePath, validateAdapters, executeAdapter, evaluateResult, verdictFor, compareRuns, runProcess, runAdapters, orderDeckyOwnedAfterParent, makeCoverageWorkItems, MAX_ARTIFACT_INPUTS, sha256File } from './runner.mjs';test('candidate drift reports the exact changed artifact without accepting the run', async () => {  const opts=options();  const artifact=path.join(opts.runDir,'tool-input');  fs.writeFileSync(artifact,'before');  const before=sha256File(artifact);  const item=fixture('fixture.artifact-drift',`import fs from 'node:fs'; fs.writeFileSync(process.argv[2],'after');`);  const row=await executeAdapter({...item,args:[artifact],artifactInputs:[artifact]},opts);  assert.equal(row.exitCode,0);  assert.equal(row.status,'FAIL');  assert.equal(row.candidateArtifactChanged,true);  assert.deepEqual(row.candidateArtifactChanges,[{path:artifact,    before:{path:artifact,sha256:before,status:'OK'},    after:{path:artifact,sha256:sha256File(artifact),status:'OK'}}]);});test('Decky schedules the canonical owned consumer after its parent without changing selection order',()=>{ const prefix='tools/ymcc_sim/global/decky-persistent-lifecycle/'; const parent={id:'plugins.decky-persistent-lifecycle',kind:'node',path:prefix+'current-parent-global.mjs',args:['--mode','run','--evidence-dir','{outDir}/decky-persistent-lifecycle']}; const owned={id:'plugins.decky-owned-runtime-lifecycle',kind:'node',path:prefix+'owned-run.mjs',args:['--evidence-dir','{outDir}/decky-owned-runtime-lifecycle']}; const other={id:'unrelated'},selection=[owned,other,parent]; assert.deepEqual(orderDeckyOwnedAfterParent(selection),[other,parent,owned]); assert.deepEqual(selection,[owned,other,parent]); assert.deepEqual(orderDeckyOwnedAfterParent([owned,{...parent,blockedReason:'missing input'}]).map(row=>row.id),[parent.id,owned.id]); for(const unchanged of [[owned],[parent,owned],[{...owned,args:[]},parent]])  assert.equal(orderDeckyOwnedAfterParent(unchanged),unchanged);});import {BASELINE_ENVIRONMENT_KEYS,baselineEnvironment} from './decky-persistent-lifecycle/baseline-environment.mjs';import {deckyOwnedParentNotRun} from './runner.mjs';test('Decky owned skips a busy parent but can consume an executed failed parent',()=>{ const prefix='tools/ymcc_sim/global/decky-persistent-lifecycle/'; const parent={id:'plugins.decky-persistent-lifecycle',kind:'node',path:prefix+'current-parent-global.mjs',args:['--mode','run','--evidence-dir','{outDir}/decky-persistent-lifecycle']}; const owned={id:'plugins.decky-owned-runtime-lifecycle',kind:'node',path:prefix+'owned-run.mjs',args:['--evidence-dir','{outDir}/decky-owned-runtime-lifecycle']}; const pair=[owned,parent]; const skipped=deckyOwnedParentNotRun(owned,pair,[{id:parent.id,status:'NOT_RUN_BUSY',executedThisRun:false}]); assert.deepEqual([skipped.status,skipped.blockingStatus,skipped.attemptedThisRun,skipped.actualPassedThisRun],['NOT_RUN_PARENT','NOT_RUN_BUSY',false,false]); assert.equal(deckyOwnedParentNotRun(owned,pair,[{id:parent.id,status:'FAIL',executedThisRun:true}]),null); assert.equal(deckyOwnedParentNotRun(owned,[owned],[]),null); const blocked=deckyOwnedParentNotRun(owned,[owned,{...parent,blockedReason:'missing input'}],[{id:parent.id,status:'BLOCKED',executedThisRun:false}]); assert.deepEqual([blocked.status,blocked.blockingStatus,blocked.executedThisRun,blocked.actualPassedThisRun],['NOT_RUN_PARENT','BLOCKED',false,false]);});
import { parseArgs } from './cli.mjs';
const runnerScratch = createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace');
const temp = runnerScratch.root;
test.after(() => runnerScratch.remove());
function fixture(id, body) {
  const file = `${id}.mjs`; fs.writeFileSync(path.join(temp, file), body);
  return { id, domain: 'fixture', title: id, kind: 'node', path: file, args: [], profiles: ['desktop'], scope: 'behavioral-mock', timeoutMs: 1500, evidenceInputs: [] };
}
function options() { return { repoRoot: temp, runDir: fs.mkdtempSync(path.join(temp, 'run-')) }; }

const workspaceRelative = path.relative('G:/YeManCC-Work', temp);const workspaceOnly = {skip:process.platform !== 'win32' || path.isAbsolute(workspaceRelative) ||  workspaceRelative === '..' || workspaceRelative.startsWith('..' + path.sep)};test('G workspace children use case-owned scratch and remove it after normal exit', workspaceOnly, async () => {  const item = fixture('fixture.child-scratch', `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import path from 'node:path';
    const dir = process.env.TEMP;
    assert.equal(path.dirname(dir), process.env.YMCC_SIM_EVIDENCE_DIR);
    for (const key of ['TMP','TMPDIR','ESBUILD_TEMP_DIR']) assert.equal(process.env[key], dir);
    for (const key of Object.keys(process.env)) assert(!['NODE_OPTIONS','NODE_V8_COVERAGE','NODE_COMPILE_CACHE'].includes(key.toUpperCase()));
    assert.equal(process.env.NODE_DISABLE_COMPILE_CACHE, '1');
    fs.writeFileSync(path.join(dir, 'owned.txt'), 'temporary');
    console.log(dir);    process.exitCode = Number(process.argv[2]);`);  for (const exitCode of [0, 23]) {    const row = await executeAdapter({...item,args:[String(exitCode)]}, {...options(), env:{...process.env, Temp:'C:/never-use-temp',      Node_Options:'--not-an-option', NODE_V8_COVERAGE:'C:/never-use-coverage', NODE_COMPILE_CACHE:'C:/never-use-cache'}});    assert.equal(row.exitCode,exitCode,fs.readFileSync(path.join(row.evidenceDir,'stderr.log'),'utf8'));    assert.equal(row.status,exitCode === 0 ? 'PASS' : 'FAIL');    const scratch = fs.readFileSync(path.join(row.evidenceDir,'stdout.log'),'utf8').trim();    assert.equal(path.dirname(scratch),row.evidenceDir);    assert.equal(fs.existsSync(scratch),false);  }});

test('G workspace child timeout records retained scratch in the owned case', workspaceOnly, async () => {  const item = fixture('fixture.child-scratch-timeout', 'setInterval(() => {}, 1000);');
  const row = await executeAdapter({...item,timeoutMs:500},options());
  assert.equal(row.timedOut,true);
  assert.equal(row.childScratch.status,'RETAINED_PROCESS_TERMINATION');
  assert.equal(path.dirname(row.childScratch.path),row.evidenceDir);
  assert.equal(fs.statSync(row.childScratch.path).isDirectory(),true);
});

test('G workspace child scratch cleanup closes before a budget receipt is written', workspaceOnly, async t => {  const make = fs.mkdtempSync;  let scratch;  let replace = false;  t.mock.method(fs,'mkdtempSync',(prefix,...args)=>{    const dir = make(prefix,...args);    if (path.basename(prefix) === 'scratch-') scratch = dir;    return dir;  });  for (replace of [false,true]) {    scratch = undefined;    const f = baselineLaunchFixture(`scratch-budget-${replace}`,'throw Error("must not start");');    const row = await executeAdapter(f.item,{...f.options,remainingMs:()=>{      if (!scratch) return 1000;      if (replace) {        fs.renameSync(scratch,scratch+'-moved');        fs.mkdirSync(scratch);        fs.writeFileSync(path.join(scratch,'replacement.txt'),'preserve');      }      return 0;    }});    assert.equal(row.reason,'PARENT_WALL_BUDGET_EXHAUSTED');    assert.equal(row.executedThisRun,false);    assert.equal(row.pid,undefined);    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(row.evidenceDir,'result.json'),'utf8')),row);    if (replace) {      assert.equal(row.status,'FAIL');      assert.equal(row.childScratch.status,'CLEANUP_FAILED');      assert.equal(row.childScratch.path,scratch);      assert.match(row.childScratch.error,/Refusing to remove replaced/);      assert.equal(fs.readFileSync(path.join(scratch,'replacement.txt'),'utf8'),'preserve');      assert(fs.statSync(scratch+'-moved').isDirectory());    } else {      assert.equal(row.status,'NOT_RUN_BUDGET');      assert.equal(row.childScratch,undefined);      assert.deepEqual(fs.readdirSync(row.evidenceDir),['result.json']);    }  }});test('structured receipt verdict and hash use the same read', async t => {
  const {checkStructuredEvidence}=await import('./runner.mjs');
  const file=path.join(temp,'single-read.json');
  fs.writeFileSync(file,'\uFEFF{"status":"PASS"}');
  const expected=sha256File(file),read=fs.readFileSync;
  let reads=0;
  t.mock.method(fs,'readFileSync',(p,...args)=>{
    if(p===file)assert.equal(++reads,1);
    return read(p,...args);
  });
  const result=checkStructuredEvidence(temp,{resultFiles:['single-read.json']},temp);
  assert.equal(reads,1);
  assert.deepEqual([result.missing,result.failed,result.paths[0]?.sha256],[false,false,expected]);
});

for(const inputType of ['source','reference'])test(`${inputType} fingerprinting stops between files when the parent budget expires`, async t => {
  const first=fixture(`fixture.${inputType}-a`,'process.exit(99);');
  const second=fixture(`fixture.${inputType}-b`,'process.exit(99);');
  const item=inputType==='source'?{...first,evidenceInputs:[second.path]}:
    {...fixture('fixture.reference-entry','process.exit(99);'),referenceInputs:[second.path,first.path]};
  const firstPath=path.join(temp,first.path),secondPath=path.join(temp,second.path);
  const expected=sha256File(firstPath),read=fs.readFileSync,reads=[];
  t.mock.method(fs,'readFileSync',(file,...args)=>{
    if(file===firstPath||file===secondPath)reads.push(file);
    return read(file,...args);
  });
  const row=await executeAdapter(item,{...options(),remainingMs:()=>reads.length?0:1000});
  assert.deepEqual(reads,[firstPath]);
  assert.deepEqual(row[`${inputType}Inputs`],[{path:first.path,sha256:expected,status:'OK'}]);
  assert.equal(row[`${inputType}InputsIncomplete`],true);
  assert.deepEqual([row.status,row.reason,row.executedThisRun,row.actualPassedThisRun],
    ['NOT_RUN_BUDGET','PARENT_WALL_BUDGET_EXHAUSTED',false,false]);
});

test('candidate fingerprinting stops between files when the parent budget expires', async t => {
  const item=fixture('fixture.artifact-budget','process.exit(99);');
  const first=path.join(temp,'artifact-a'),second=path.join(temp,'artifact-b');
  fs.writeFileSync(first,'first');fs.writeFileSync(second,'second');
  const expected=sha256File(first),read=fs.readFileSync;
  let exhausted=false;
  const reads=[];
  t.mock.method(fs,'readFileSync',(file,...args)=>{
    if(file===first||file===second)reads.push(file);
    const value=read(file,...args);
    if(file===first)exhausted=true;
    return value;
  });
  const row=await executeAdapter({...item,artifactInputs:[second,first]}, {...options(),remainingMs:()=>exhausted?0:1000});
  assert.deepEqual(reads,[first]);
  assert.deepEqual([row.status,row.reason,row.executedThisRun,row.actualPassedThisRun,row.candidateArtifactsIncomplete],
    ['NOT_RUN_BUDGET','PARENT_WALL_BUDGET_EXHAUSTED',false,false,true]);
  assert.deepEqual(row.candidateArtifacts,[{path:first,sha256:expected,status:'OK'}]);
  assert.deepEqual(JSON.parse(read(path.join(row.evidenceDir,'result.json'),'utf8')),row);
});

test('global adapter times out when an exited child still has open output streams', {timeout:3000}, async () => {
  const {default:childProcess}=await import('node:child_process');
  const {syncBuiltinESMExports}=await import('node:module');
  const {EventEmitter}=await import('node:events');
  const {PassThrough}=await import('node:stream');
  const item=fixture('fixture.descendant-output','process.exit(99);');
  const child=Object.assign(new EventEmitter(),{pid:123,exitCode:0,signalCode:null,
    stdout:new PassThrough(),stderr:new PassThrough(),kill:()=>assert.fail('direct child already exited')});
  let streamsClosed=0;
  for(const stream of [child.stdout,child.stderr])stream.once('close',()=>{
    if(++streamsClosed===2)child.emit('close',0,null);
  });
  const original=childProcess.spawn;
  let row;
  childProcess.spawn=()=>child;
  syncBuiltinESMExports();
  // Keep a finite fallback so a regression cannot strand this test or the mock.
  const fallback=setTimeout(()=>child.emit('close',0,null),1000);
  try{row=await executeAdapter({...item,timeoutMs:150},options());}
  finally{
    clearTimeout(fallback);
    childProcess.spawn=original;
    syncBuiltinESMExports();
    child.stdout.destroy();child.stderr.destroy();
  }
  assert.deepEqual([row.status,row.exitCode,row.timedOut,row.outputTruncated],['TIMEOUT',0,true,true]);
  assert.deepEqual([row.timeoutOutput.closedEarly,row.timeoutOutput.killRequested],[true,false]);
});

test('case replay refuses an existing owner before starting a second child', async () => {
  const opts=options();
  const marker=path.join(opts.runDir,'launch-count');
  const item=fixture('fixture.case-owner', `import fs from 'node:fs'; fs.appendFileSync(process.argv[2],'launch;'); console.log('original');`);
  const adapter={...item,args:[marker]};
  const first=await executeAdapter(adapter,opts);
  assert.equal(first.status,'PASS');
  const files=['result.json','stdout.log','stderr.log'];
  const snapshot=()=>files.map(file=>fs.readFileSync(path.join(first.evidenceDir,file)));
  const original=snapshot();
  await assert.rejects(executeAdapter(adapter,opts),{code:'EEXIST'});
  assert.equal(fs.readFileSync(marker,'utf8'),'launch;');
  assert.deepEqual(snapshot(),original);
});

test('direct runner suppresses active parent coverage without writing coverage files', async () => {  const opts=options();  const directory=path.join(opts.runDir,'inherited-coverage');  const previous=process.env.NODE_V8_COVERAGE;  try {    process.env.NODE_V8_COVERAGE=directory;    const item=fixture('fixture.coverage-isolation',`import assert from 'node:assert/strict'; assert.equal(process.env.NODE_V8_COVERAGE,'');`);    const result=await executeAdapter(item,opts);    assert.equal(result.status,'PASS',fs.readFileSync(path.join(result.evidenceDir,'stderr.log'),'utf8'));    assert.equal(fs.existsSync(directory),false);    assert.equal(process.env.NODE_V8_COVERAGE,directory);  }finally{    if(previous===undefined)delete process.env.NODE_V8_COVERAGE;    else process.env.NODE_V8_COVERAGE=previous;  }});test('direct PowerShell fixture uses case-owned module cache and removes its scratch', async () => {  const opts=options();  const helper='tools/ymcc_sim/global/host-process.ps1';  const localHelper=path.join(opts.repoRoot,helper);  fs.mkdirSync(path.dirname(localHelper),{recursive:true});  fs.copyFileSync(fileURLToPath(new URL('./host-process.ps1',import.meta.url)),localHelper,fs.constants.COPYFILE_EXCL);  const entry='cache-probe.ps1';  fs.writeFileSync(path.join(opts.repoRoot,entry),    '[ordered]@{temp=$env:TEMP;moduleCache=$env:PSModuleAnalysisCachePath;telemetry=$env:POWERSHELL_TELEMETRY_OPTOUT}|ConvertTo-Json -Compress', {flag:'wx'});  const adapter={...fixture('fixture.ps-module-cache',''),kind:'powershell',path:entry,timeoutMs:10000};  const inherited=path.join(opts.runDir,'ambient-module-cache');  const row=await executeAdapter(adapter,{...opts,powershell:'G:/YeManCC-Work/Environment/Toolchains/PowerShell/7.4.6/pwsh.exe',    env:{...process.env,psmoduleanalysiscachepath:inherited}});  assert.equal(row.status,'PASS',fs.readFileSync(path.join(row.evidenceDir,'stderr.log'),'utf8'));  const text=fs.readFileSync(path.join(row.evidenceDir,'stdout.log'),'utf8');  const observed=JSON.parse(text.trim().split(/\r?\n/).find(line=>line.startsWith('{"temp":')));  assert.equal(path.dirname(observed.temp),row.evidenceDir);  assert.equal(observed.moduleCache,path.join(observed.temp,'ps-module-analysis-cache'));  assert.equal(observed.telemetry,'1');  assert.equal(fs.existsSync(observed.temp),false);  assert.equal(fs.existsSync(inherited),false);});test('direct runners reject an outside or missing run directory before dispatch', async () => {  const item=fixture('fixture.outside-run','throw Error("must not start");');  let started=0;  for(const [runDir, error] of [['C:/ymcc-outside-run',/inside G:/],[undefined,/RUN_DIRECTORY_REQUIRED/]]) {    const opts={repoRoot:temp,runDir,onProgress:()=>started++};    await assert.rejects(executeAdapter(item,opts),error);    await assert.rejects(runAdapters([item],opts),error);  }  assert.equal(started,0);});test('batch replay preserves existing progress even with a disjoint selection', async () => {  const opts=options();  const first=fixture('fixture.batch-original','console.log("original");');  const second=fixture('fixture.batch-reentry','throw Error("must not start");');  const [row]=await runAdapters([first],opts);  assert.equal(row.status,'PASS');  const progress=path.join(opts.runDir,'progress.json');  const original=fs.readFileSync(progress);  let started=0;  await assert.rejects(runAdapters([second],{...opts,onProgress:()=>started++}),/RUN_PROGRESS_ALREADY_EXISTS/);  assert.equal(started,0);  assert.deepEqual(fs.readFileSync(progress),original);  assert.deepEqual(fs.readdirSync(path.join(opts.runDir,'cases')),[first.id]);  const interrupted=options();  fs.mkdirSync(path.join(interrupted.runDir,'cases'));  await assert.rejects(runAdapters([second],interrupted),{code:'EEXIST'});  assert.deepEqual(fs.readdirSync(interrupted.runDir),['cases']);});test('case deadline replaces stale environment only for opted-in child processes', async () => {  const item = fixture('fixture.case-deadline', `import fs from 'node:fs';
    fs.writeFileSync(process.argv[2], JSON.stringify(process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS ?? null));`);
  item.args = ['{outDir}/deadline.json'];
  const env = {...process.env, YMCC_SIM_CASE_DEADLINE_EPOCH_MS:'123'};
  for (const inheritExecutionDeadline of [true, false]) {
    const row = await executeAdapter({...item, inheritExecutionDeadline}, {...options(), env, remainingMs:()=>1000});
    assert.equal(row.status,'PASS');
    assert.equal(row.executionBudget.effectiveTimeoutMs,1000);
    const seen = JSON.parse(fs.readFileSync(path.join(row.evidenceDir,'deadline.json'),'utf8'));
    if (inheritExecutionDeadline) {
      assert(Number.isSafeInteger(row.executionBudget.deadlineEpochMs));
      assert.equal(seen,String(row.executionBudget.deadlineEpochMs));
    } else assert.equal(seen,null);
  }
});
test('nonzero process exit is failure even when stdout says PASS', async () => {
  const item = fixture('false-green', "console.log('PASS');process.exitCode=2;");
  const result = await executeAdapter(item, options());
  assert.equal(result.status, 'FAIL'); assert.equal(result.exitCode, 2);
});
test('successful actual process stores current-run evidence and hashes', async () => {
  const result = await executeAdapter(fixture('normal', "console.log('executed');"), options());
  assert.equal(result.status, 'PASS'); assert.equal(result.sourceInputs.length, 1);
  assert.match(result.sourceInputs[0].sha256, /^[a-f0-9]{64}$/);
  assert.equal(fs.readFileSync(path.join(result.evidenceDir, 'stdout.log'), 'utf8').trim(), 'executed');
  assert.equal(result.claims.physicalHardwareValidated, false);
});
test('missing entry point is retained as BLOCKED', async () => {
  const item = fixture('removed-entry', ''); fs.unlinkSync(path.join(temp, item.path));
  const result = await executeAdapter(item, options());
  assert.equal(result.status, 'BLOCKED'); assert.equal(result.reason, 'REQUIRED_INPUT_MISSING');
});
test('missing covered source is blocked before test runs', async () => {
  const item = fixture('source-missing', 'throw Error("must not run")'); item.evidenceInputs=['missing.ts'];
  assert.equal((await executeAdapter(item, options())).status, 'BLOCKED');
});
test('a live hung child times out and cannot pass', async () => {
  const item = fixture('timeout', 'setInterval(()=>{},500)'); item.timeoutMs=180;
  const result=await executeAdapter(item, options());
  assert.equal(result.status,'TIMEOUT'); assert.equal(result.timedOut,true);  assert.equal(result.timeoutOutput.killRequested,true);
});
test('required result JSON missing or false overrides successful exit', async () => {
  const item=fixture('missing-json', ''); item.resultFiles=['receipt.json'];
  let result=await executeAdapter(item, options());
  assert.equal(result.status,'FAIL'); assert.equal(result.requiredEvidenceMissing,true);
  fs.writeFileSync(path.join(temp,item.path), "import fs from 'node:fs';import path from 'node:path';fs.writeFileSync(path.join(process.env.YMCC_SIM_EVIDENCE_DIR,'receipt.json'),JSON.stringify({ok:false}));");
  result=await executeAdapter(item, options());
  assert.equal(result.status,'FAIL'); assert.equal(result.requiredEvidenceFailed,true);
});
test('a source changed while running invalidates the receipt', async () => {
  const item=fixture('source-drift', "import fs from 'node:fs';fs.appendFileSync(new URL(import.meta.url),'\\n// changed');");
  const result=await executeAdapter(item, options());
  assert.equal(result.sourceChanged,true); assert.equal(result.status,'FAIL');
});
test('UTF-8 capture preserves split characters independently in stdout and stderr', async () => {
  const expected = { stdout: '中🙂', stderr: '文🚀' };
  const body = `const out=Buffer.from(${JSON.stringify(expected.stdout)}),err=Buffer.from(${JSON.stringify(expected.stderr)});let i=0;function next(){if(i===out.length)return;process.stdout.write(out.subarray(i,i+1));process.stderr.write(err.subarray(i,i+1));i++;setTimeout(next,60);}next();`;
  const result = await runProcess(process.execPath, ['-e', body], { timeoutMs: 5000, outputLimit: 14 });
  assert.equal(result.exitCode, 0); assert.equal(result.timedOut, false);
  assert.equal(result.stdout, expected.stdout); assert.equal(result.stderr, expected.stderr);
  assert.equal(result.outputTruncated, false);
});

test('UTF-8 capture retains the byte cap when a character crosses the cap', async () => {
  const body = "process.stdout.write(Buffer.from([0xe4,0xb8]));setTimeout(()=>process.stdout.write(Buffer.from([0xad])),60);";
  const result = await runProcess(process.execPath, ['-e', body], { timeoutMs: 5000, outputLimit: 2 });
  assert.equal(result.exitCode, 0); assert.equal(result.timedOut, false);
  assert.equal(result.stdout, Buffer.from([0xe4,0xb8]).toString('utf8'));
  assert.equal(result.stderr, ''); assert.equal(result.outputTruncated, true);
  assert.equal(evaluateResult(result), 'FAIL');
});

test('UTF-8 capture flushes incomplete tails and preserves malformed-byte replacement', async () => {
  const body = "process.stdout.write(Buffer.from([0xe4,0xb8]));process.stderr.write(Buffer.from([0xff,0x61,0xc3]));";
  const result = await runProcess(process.execPath, ['-e', body], { timeoutMs: 5000 });
  assert.equal(result.exitCode, 0); assert.equal(result.timedOut, false);
  assert.equal(result.stdout, Buffer.from([0xe4,0xb8]).toString('utf8'));
  assert.equal(result.stderr, Buffer.from([0xff,0x61,0xc3]).toString('utf8'));
  assert.equal(result.outputTruncated, false);
});

test('truncated stdout cannot silently hide a failure', async () => {
  const result=await runProcess(process.execPath,['-e',"console.log('x'.repeat(2000))"],{timeoutMs:1500,outputLimit:100});
  assert.equal(result.outputTruncated,true); assert.equal(evaluateResult(result),'FAIL');
});
test('duplicate ids, unsafe host args, traversal cannot enter the registry', () => {
  const item=fixture('registry', '');
  assert.throws(()=>validateAdapters([item,item],temp),/DUPLICATE/);
  assert.throws(()=>validateAdapters([{...item,referenceInputs:'not-an-array'}],temp),/REFERENCE_INPUTS_INVALID/);
  assert.throws(()=>sourcePath(temp,'../outside'),/OUTSIDE/);
  assert.throws(()=>validateAdapters([{...item,kind:'powershell',args:['--real-backend']}],temp),/UNSAFE/);
});
test('host mock requires explicit payload and does not spawn when absent', async () => {
  const item=fixture('host-payload', '');item.kind='powershell';item.scope='host-mock';
  const result=await executeAdapter(item,options());
  assert.equal(result.status,'BLOCKED');assert.equal(result.reason,'EXPLICIT_CURRENT_HOST_PAYLOAD_REQUIRED');assert.equal(result.pid,undefined);
});
test('zero tests, omitted result, NOT_RUN or blocked required test never pass', () => {
  assert.equal(verdictFor({results:[],selectedCount:0}).exitCode,10);
  assert.equal(verdictFor({results:[],selectedCount:1}).exitCode,10);
  assert.equal(verdictFor({results:[{status:'NOT_RUN'}],selectedCount:1}).exitCode,10);
  assert.equal(verdictFor({results:[{status:'BLOCKED'}],selectedCount:1}).exitCode,10);
  assert.equal(verdictFor({results:[{status:'FAIL'}],selectedCount:1}).exitCode,2);
});
test('passing selected tests does not satisfy require-all while coverage is missing', () => {
  const input={results:[{status:'PASS'}],selectedCount:1,uncoveredCount:2};
  assert.equal(verdictFor(input).status,'PASS_SELECTED_SCOPE');
  assert.equal(verdictFor({...input,requireAll:true}).status,'INCOMPLETE_COVERAGE');
});
test('diff records regressions, removed tests, source changes and honest timing semantics', () => {
  const before={results:[{id:'a',status:'PASS',source:'a',scope:'source-contract',sourceInputs:['old'],durationMs:10},{id:'removed',status:'PASS'}]};
  const after={results:[{id:'a',status:'FAIL',source:'a',scope:'source-contract',sourceInputs:['new'],durationMs:20}]};
  const diff=compareRuns(before,after);
  assert.equal(diff.regressions,1);assert.equal(diff.scopeGaps,1);assert.equal(diff.comparisonComplete,false);assert.equal(diff.differences[0].sourceChanged,true);assert.equal(diff.performanceImprovementProven,false);
});
test('CLI rejects unknown switches and duplicate or incomplete values', () => {
  assert.throws(()=>parseArgs(['--execute','evil']),/INVALID_ARGUMENT/);
  assert.throws(()=>parseArgs(['--mode']),/INVALID_ARGUMENT/);
  assert.throws(()=>parseArgs(['--mode','run','--mode','plan']),/DUPLICATE/);
  assert.throws(()=>parseArgs(['--profile','anything']),/INVALID_PROFILE/);
  assert.deepEqual(parseArgs(['--domain','fan,input']).domains,['fan','input']);
});
test('empty or malformed comparison cannot report no regressions', () => {
  assert.throws(()=>compareRuns({},{}),/EVIDENCE_REQUIRED/);
  assert.throws(()=>compareRuns({results:[{id:'x',status:'UNKNOWN'}]},{results:[{id:'x',status:'PASS'}]}),/RESULT_INVALID/);
});

test('an explicitly blocked adapter stays blocked without starting its entry point', async () => {
 const item=fixture('blocked-adapter','throw Error("must not start")');item.blockedReason='DEVICE_LOG_REQUIRED';
 const result=await executeAdapter(item,options());
 assert.equal(result.status,'BLOCKED');assert.equal(result.reason,'DEVICE_LOG_REQUIRED');assert.equal(result.pid,undefined);
});
test('TypeScript receipt fingerprints the exact transitive source used by the bundle', async () => {
 const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
 const prefix='tools/ymcc_sim/global/fixtures/ts-import-graph';
 const item={...fixture('bundled-current-root',''),kind:'typescript',path:prefix+'/entry.ts'};
 const result=await executeAdapter(item,{...options(),repoRoot:repo});
 assert.equal(result.status,'PASS',JSON.stringify(result));
 assert.ok(result.dependencyInputs.some(input=>input.path===prefix+'/transitive.ts'&&/^[a-f0-9]{64}$/.test(input.sha256)));
 assert.equal(result.sourceChanged,false);
 assert.equal(result.bundledToolProof.toolAuthorityVerified,true);
 assert.equal(result.candidateArtifactChanged,false);
});

test('a copied TypeScript entry with forwarded packages and no local tool-authority implementation remains blocked',async t=>{ const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
 fs.writeFileSync(path.join(temp,'package.json'),'{}');
 const modules=path.join(temp,'node_modules'),target=fs.realpathSync(path.join(repo,'node_modules')); fs.symlinkSync(target,modules,'junction'); t.after(()=>{  assert(fs.lstatSync(modules).isSymbolicLink());  assert.equal(path.relative(target,fs.realpathSync(modules)),'');  fs.rmdirSync(modules); }); fs.writeFileSync(path.join(temp,'transitive.ts'),'export const answer:number=42;');
 fs.writeFileSync(path.join(temp,'bundled.ts'),"import {answer} from './transitive';if(answer!==42)throw Error('incorrect');");
 const result=await executeAdapter({...fixture('bundled-forwarded',''),kind:'typescript',path:'bundled.ts'},options());
 assert.equal(result.status,'BLOCKED');assert.equal(result.reason,'REQUIRED_INPUT_MISSING');assert.equal(result.bundle,undefined);
});

test('a syntactically valid but empty receipt cannot certify success', async () => {
 const item=fixture('empty-receipt',"import fs from 'node:fs';import path from 'node:path';fs.writeFileSync(path.join(process.env.YMCC_SIM_EVIDENCE_DIR,'receipt.json'),'{}');");
 item.resultFiles=['receipt.json'];
 const result=await executeAdapter(item,options());
 assert.equal(result.status,'FAIL');assert.equal(result.requiredEvidenceFailed,true);
});
test('coverage queue retains unknown, dynamic, static-only and failing source associations',()=>{
 const catalog={surfaces:[
  {domain:'unclassified',path:'src/new.ts',line:2,coverage:'NOT_COVERED',dynamic:true,adapterIds:[],evidenceScopes:[]},
  {domain:'sleep',path:'native/gate.h',line:1,coverage:'REGISTERED_TEST',dynamic:false,operation:'sleep.resume',adapterIds:['static'],evidenceScopes:['source-contract']},
 ]};
 const queue=makeCoverageWorkItems(catalog,[{id:'static',status:'FAIL'}]);
 assert.equal(queue.fullBehaviorAcceptanceProven,false);
 assert.equal(queue.items.length,2);assert.equal(queue.items[0].failedAdapterIds[0],'static');
 assert.equal(queue.items.find(item=>item.path==='src/new.ts').uncovered,1);
 assert.equal(queue.items.find(item=>item.path==='src/new.ts').dynamic,1);
 assert.equal(queue.items[0].sourceContractOnly,1);
});
test('a descriptive verdict cannot hide valid PASS status or an explicit failure',async()=>{
 const receipts=[{status:'PASS',verdict:'SOFTWARE_CHAIN_PASS_PHYSICAL_GAPS_REMAIN'},
 {status:'FAIL',verdict:'PASS'},{status:'PASS',verdict:'BLOCKED_COMPATIBILITY_DIFFERENCE'},
 {status:'PASS',cases:[{status:'FAIL'}]}];
 for(const[index,receipt]of receipts.entries()){
  const item=fixture('dual-status-'+index,`import fs from 'node:fs';import path from 'node:path';fs.writeFileSync(path.join(process.env.YMCC_SIM_EVIDENCE_DIR,'receipt.json'),${JSON.stringify(JSON.stringify(receipt))});`);
  item.resultFiles=['receipt.json'];const result=await executeAdapter(item,options());assert.equal(result.status,index===0?'PASS':'FAIL');
 }
});

test('structured product-source hashes are verified even when absent from adapter metadata',async()=>{
 const product='indirect-product.txt';fs.writeFileSync(path.join(temp,product),'current-product');
 const {createHash}=await import('node:crypto');const digest=createHash('sha256').update('current-product').digest('hex');
 for(const stale of [false,true]){
  const item=fixture('nested-source-'+stale,`import fs from 'node:fs';import path from 'node:path';fs.writeFileSync(path.join(process.env.YMCC_SIM_EVIDENCE_DIR,'receipt.json'),${JSON.stringify(JSON.stringify({status:'PASS',sourceHashes:[{path:product,sha256:stale?'0'.repeat(64):digest}]}))});`);
  item.resultFiles=['receipt.json'];const result=await executeAdapter(item,options());assert.equal(result.status,stale?'FAIL':'PASS');
  assert.equal(result.structuredEvidence[0].sourceMismatches.length,stale?1:0);
 }
});

test('run-local fixture hashes are bound to this exact case and cannot read unrelated absolute sources',async()=>{
 for(const outside of [false,true]){
  const item=fixture('owned-fixture-'+outside,`import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';const file=path.join(${outside?'process.cwd()':'process.env.YMCC_SIM_EVIDENCE_DIR'},'owned-template.txt');fs.writeFileSync(file,'fixture');const sha256=crypto.createHash('sha256').update('fixture').digest('hex');fs.writeFileSync(path.join(process.env.YMCC_SIM_EVIDENCE_DIR,'receipt.json'),JSON.stringify({status:'PASS',sourceHashes:[{path:file,sha256}]}));`);
  item.resultFiles=['receipt.json'];const result=await executeAdapter(item,options());assert.equal(result.status,outside?'FAIL':'PASS');
 }
});

test('unexecuted lineage is explicit and cannot masquerade as tested source or cause unrelated behavior invalidation',async()=>{
 const lineage='native-lineage.txt';fs.writeFileSync(path.join(temp,lineage),'before');
 const item=fixture('lineage-only',`import fs from 'node:fs';fs.writeFileSync(${JSON.stringify(path.join(temp,lineage))},'changed-elsewhere');`);
 item.referenceInputs=[lineage];const result=await executeAdapter(item,options());
 assert.equal(result.status,'PASS');assert.equal(result.sourceChanged,false);assert.equal(result.claims.referenceSourcesBehaviorVerified,false);
 assert.equal(result.referenceClosure,'UNVERIFIED_NOT_EXECUTED_BY_THIS_TEST');assert.deepEqual(result.referenceInputChanges,[lineage]);
 assert(!result.sourceInputs.some(row=>row.path===lineage));
});

test('Node preflight blocking requires explicit descriptor opt-in', async () => {
  const item=fixture('node-blocked-opt-in', 'process.exitCode=10;');
  assert.equal((await executeAdapter(item,options())).status,'FAIL');
  item.blockedExitCodes=[10];
  assert.equal((await executeAdapter(item,options())).status,'BLOCKED');
  const ordinary=fixture('node-real-failure', 'process.exitCode=1;');ordinary.blockedExitCodes=[10];
  assert.equal((await executeAdapter(ordinary,options())).status,'FAIL');
});
test('opt-in blocking cannot mask timeout, source drift or truncated output', async () => {
  const drift=fixture('blocked-drift', "import fs from 'node:fs';fs.appendFileSync(new URL(import.meta.url),'\n// changed');process.exitCode=10;");drift.blockedExitCodes=[10];
  assert.equal((await executeAdapter(drift,options())).status,'FAIL');
  const hung=fixture('blocked-timeout', 'process.exitCode=10;setInterval(()=>{},500);');hung.timeoutMs=180;hung.blockedExitCodes=[10];
  assert.equal((await executeAdapter(hung,options())).status,'TIMEOUT');
  const noisy=fixture('blocked-truncated', "console.log('x'.repeat(3000000));process.exitCode=10;");noisy.blockedExitCodes=[10];
  const result=await executeAdapter(noisy,options());assert.equal(result.outputTruncated,true);assert.equal(result.status,'FAIL');
});
test('blocked-exit metadata cannot redefine success or use malformed values', () => {
  const item=fixture('blocked-metadata', '');
  for(const codes of [[0],[-1],['10'],[10,10],null])assert.throws(()=>validateAdapters([{...item,blockedExitCodes:codes}],temp),/BLOCKED_EXITS_INVALID/);
  assert.equal(validateAdapters([{...item,blockedExitCodes:[10]}],temp).length,1);
});


test('a compiler closure keeps absolute file validation and a bounded member count', () => {
  const item=fixture('compiler-closure','');
  const absolute=path.join(temp,item.path), reviewed=Array(572).fill(absolute);
  assert.doesNotThrow(()=>validateAdapters([{...item,artifactInputs:reviewed}],temp));
  for(const entries of [[...reviewed,'relative.dll'],[...reviewed,absolute+'\0bad'],Array(MAX_ARTIFACT_INPUTS+1).fill(absolute)])
    assert.throws(()=>validateAdapters([{...item,artifactInputs:entries}],temp),/ADAPTER_ARTIFACT_INPUTS_INVALID/);
});

test('null completion proof fails without throwing or aborting the batch',()=>{
 assert.doesNotThrow(()=>evaluateResult({exitCode:0,completionProof:null}));
 assert.equal(evaluateResult({exitCode:0,completionProof:null}),'FAIL');
});

test('native managed and mounted UI closures accept2375 and the finite3072 bound while refusing the next member',()=>{
 const item=fixture('combined-closure',''),absolute=path.join(temp,item.path);
 for(const count of [640,925,1024,2375,MAX_ARTIFACT_INPUTS])assert.doesNotThrow(()=>validateAdapters([{...item,artifactInputs:Array(count).fill(absolute)}],temp));
 assert.throws(()=>validateAdapters([{...item,artifactInputs:Array(MAX_ARTIFACT_INPUTS+1).fill(absolute)}],temp),/ADAPTER_ARTIFACT_INPUTS_INVALID/);
});
// Inert launch-recorder controls only. The original baseline and its native suite never run here.
const baselineControlPreamble = `
import fs from 'node:fs';
import path from 'node:path';
const out=process.argv[process.argv.indexOf('--evidence-dir')+1];
fs.mkdirSync(out,{recursive:true});
const raw={fixtureKind:'INERT_LAUNCH_PROOF_CONTROL_NOT_BASELINE_ACCEPTANCE',passed:true};
`;
test('invalid parent budget never launches a fixture',async()=>{ for(const [index,value] of [NaN,Infinity,undefined,'1000'].entries()){  for(const stage of [1,3]){   let checks=0;   const item=fixture(`invalid-budget-${index}-${stage}`,'throw Error("must not execute");');   const result=await executeAdapter(item,{...options(),remainingMs:()=>++checks===stage?value:1000});   assert.deepEqual([result.status,result.reason,result.executedThisRun,result.pid],    ['NOT_RUN_BUDGET','PARENT_WALL_BUDGET_INVALID',false,undefined]);  } }});function baselineLaunchFixture(name,body) {  const root=fs.mkdtempSync(path.join(temp,'baseline-launch-'+name+'-'));
  const entry='tools/ymcc_sim/global/decky-update-recovery/run.mjs';
  fs.mkdirSync(path.dirname(path.join(root,entry)),{recursive:true});
  fs.writeFileSync(path.join(root,entry),baselineControlPreamble+body);
  const tool=path.join(root,'declared-tool.bin');fs.writeFileSync(tool,'INERT declared tool identity; never executed');
  return {root,tool,item:{id:'plugins.decky-update-recovery',domain:'fixture',title:'Inert original launch recorder control',
    kind:'node',path:entry,args:['--evidence-dir','{outDir}/decky-update-recovery'],profiles:['desktop','full'],
    scope:'behavioral-mock',timeoutMs:240000,evidenceInputs:[],artifactInputs:[process.execPath,tool],
    resultFiles:['decky-update-recovery/result.json']},
    options:{repoRoot:root,runDir:path.join(root,'owned-run')}};
}
function readBaselineLaunch(result) {
  assert(result.baselineLaunchReceipt,'launch receipt missing');
  assert.equal(sha256File(result.baselineLaunchReceipt.path),result.baselineLaunchReceipt.sha256);
  const proof=JSON.parse(fs.readFileSync(result.baselineLaunchReceipt.path,'utf8'));
  assert.equal(proof.sharingAuthorized,false);assert.equal(proof.sameInvocationQualified,false);
  assert.equal(proof.parentToolScopeVerified,false);assert.notEqual(proof.status,'PASS');
  return proof;
}
test('baseline launch records actual argv env pid timing and non-UTF8 raw bytes without sharing authority',async()=>{
  const f=baselineLaunchFixture('bytes',`
process.stdout.write(Buffer.from([0,255,195,40,10]));
process.stderr.write(Buffer.from([0,254,226,130,172]));
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(raw));
`);
  const env={...process.env,YMCC_DECKY_ARTIFACT_ROOT:'INERT-declared-environment',UNRECORDED_LAUNCH_SECRET:'do-not-store-launch-secret'};
  const result=await executeAdapter(f.item,{...f.options,env,remainingMs:()=>1500});
  assert.equal(result.status,'PASS');const proof=readBaselineLaunch(result);
  assert.equal(proof.status,'RECORDED');assert.equal(proof.recordingComplete,true);
  assert.equal(proof.program.path,path.resolve(process.execPath));assert.equal(proof.program.sha256,sha256File(process.execPath));
  assert.deepEqual(proof.programAfter,proof.toolArtifactsAfter.find(row=>row.path===process.execPath));
  assert.deepEqual(proof.arguments,[path.join(f.root,f.item.path),'--evidence-dir',result.evidenceDir+'/decky-update-recovery']);
  assert.equal(proof.cwd,f.root);assert.equal(proof.originalBudgetMs,240000);assert.equal(proof.expectedOriginalBudgetMs,240000);
  assert.equal(proof.originalBudgetMatchesContract,true);assert.equal(proof.timeoutMs,1500);assert.equal(proof.pid,result.pid);assert(proof.pid>0);assert.equal(proof.processStarted,true);
  assert.equal(proof.birthTimeUtc,null);assert.equal(proof.birthTimeStatus,'NOT_OBSERVED_BY_NODE_CHILD_PROCESS');
  assert(Number.isFinite(Date.parse(proof.spawnObservedAt)));assert(Date.parse(proof.spawnObservedAt)>=Date.parse(proof.startedAt));
  assert.equal(Date.parse(proof.finishedAt)-Date.parse(proof.startedAt),proof.elapsedMs);assert.equal(proof.elapsedMs,result.durationMs);
  assert.deepEqual(Object.keys(proof.baselineEnvironment),[...BASELINE_ENVIRONMENT_KEYS]);
  assert.deepEqual(proof.baselineEnvironment,baselineEnvironment(env));
  assert.equal(fs.readFileSync(result.baselineLaunchReceipt.path,'utf8').includes(env.UNRECORDED_LAUNCH_SECRET),false);
  for(const [kind,bytes]of [['stdout',[0,255,195,40,10]],['stderr',[0,254,226,130,172]]]){
    assert.deepEqual(fs.readFileSync(proof[kind].path),Buffer.from(bytes));
    assert.equal(proof[kind].sha256,sha256File(proof[kind].path));
    assert.equal(proof[kind].bytes,bytes.length);assert.equal(proof[kind].observedBytes,bytes.length);assert.equal(proof[kind].complete,true);
  }
  assert.equal(proof.rawOutputComplete,true);assert.equal(proof.sourceUnchanged,true);assert.equal(proof.toolsUnchanged,true);
  assert.deepEqual(proof.boundSourceInputs,proof.sourceInputsAfter);assert.deepEqual(proof.toolArtifacts,proof.toolArtifactsAfter);
  assert.equal(proof.originalResult.sha256,sha256File(proof.originalResult.path));
  assert.equal(JSON.parse(fs.readFileSync(proof.originalResult.path,'utf8')).fixtureKind,'INERT_LAUNCH_PROOF_CONTROL_NOT_BASELINE_ACCEPTANCE');
});
test('baseline launch preserves actual nonzero raw failure and before-after source and tool drift',async()=>{
  const f=baselineLaunchFixture('drift',`
fs.appendFileSync(process.argv[1],'\\n// actual source drift');
fs.appendFileSync(path.join(process.cwd(),'declared-tool.bin'),'actual tool drift');
raw.passed=false;fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(raw));
process.stdout.write(Buffer.from([255,0]));process.exitCode=7;
`);
  const result=await executeAdapter(f.item,{...f.options,remainingMs:()=>1500});
  assert.equal(result.status,'FAIL');const proof=readBaselineLaunch(result);
  assert.equal(proof.exitCode,7);assert.equal(proof.adapterStatus,'FAIL');assert.equal(proof.sourceUnchanged,false);assert.equal(proof.toolsUnchanged,false);
  assert.notDeepEqual(proof.boundSourceInputs,proof.sourceInputsAfter);assert.notDeepEqual(proof.toolArtifacts,proof.toolArtifactsAfter);
  assert.equal(JSON.parse(fs.readFileSync(proof.originalResult.path,'utf8')).passed,false);
  assert.deepEqual(fs.readFileSync(proof.stdout.path),Buffer.from([255,0]));
});
test('baseline launch retains original 240s and records a clipped effective timeout as TIMEOUT',async()=>{
  const f=baselineLaunchFixture('timeout','setInterval(()=>{},1000);');
  const result=await executeAdapter(f.item,{...f.options,remainingMs:()=>150});
  assert.equal(result.status,'TIMEOUT');const proof=readBaselineLaunch(result);
  assert.equal(proof.originalBudgetMs,240000);assert.equal(proof.timeoutMs,150);assert.equal(proof.timedOut,true);
  assert.equal(proof.originalResult,null);assert.equal(proof.adapterStatus,'TIMEOUT');
});
test('baseline launch raw output uses the original finite cap and labels truncation',async()=>{
  const f=baselineLaunchFixture('truncated',`
process.stdout.write(Buffer.alloc(2*1024*1024+512,255));
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(raw));
`);
  const result=await executeAdapter(f.item,{...f.options,remainingMs:()=>3000});
  assert.equal(result.status,'FAIL');const proof=readBaselineLaunch(result);
  assert.equal(proof.outputTruncated,true);assert.equal(proof.outputCaptureLimitBytes,2*1024*1024);
  assert.equal(proof.stdout.bytes,2*1024*1024);assert.equal(proof.stdout.observedBytes,2*1024*1024+512);
  assert.equal(proof.stdout.complete,false);assert.equal(proof.rawOutputComplete,false);
  assert.equal(proof.stdout.sha256,sha256File(proof.stdout.path));
});
test('baseline launch recording collision preserves historical bytes and cannot claim a complete proof',async()=>{
  const f=baselineLaunchFixture('collision',"fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(raw));");
  const caseDir=path.join(f.options.runDir,'cases',f.item.id);fs.mkdirSync(caseDir,{recursive:true});
  const prior=path.join(caseDir,'original.plugins.decky-update-recovery.stdout.bin');
  fs.writeFileSync(prior,'HISTORICAL RAW MUST REMAIN');
  const result=await executeAdapter(f.item,{...f.options,remainingMs:()=>1500});
  const proof=readBaselineLaunch(result);assert.equal(proof.status,'INCOMPLETE');assert.equal(proof.recordingComplete,false);
  assert(proof.recordingErrors.some(row=>row.stage==='stdout'&&row.code==='EEXIST'));
  assert.equal(fs.readFileSync(prior,'utf8'),'HISTORICAL RAW MUST REMAIN');assert.equal(proof.stdout,undefined);
});
test('other adapters and altered baseline entry retain their original output contract without launch receipts',async()=>{
  for(const altered of ['other-id','other-entry']){
    const f=baselineLaunchFixture(altered,"fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(raw));");
    if(altered==='other-id')f.item.id='fixture.other-original';
    else {fs.copyFileSync(path.join(f.root,f.item.path),path.join(f.root,'altered-entry.mjs'));f.item.path='altered-entry.mjs';}
    const result=await executeAdapter(f.item,{...f.options,remainingMs:()=>1500});
    assert.equal(result.status,'PASS');assert.equal(result.baselineLaunchReceipt,undefined);assert.equal(result.baselineLaunchReceiptError,undefined);
    assert(!fs.existsSync(path.join(result.evidenceDir,'original.plugins.decky-update-recovery.json')));
    assert(!fs.existsSync(path.join(result.evidenceDir,'original.plugins.decky-update-recovery.stdout.bin')));
    assert(fs.existsSync(path.join(result.evidenceDir,'stdout.log')));
  }
});
test('budget exhausted after registered input hashing does not prepare a process',async()=>{  const f=fixture('budget-after-inputs','throw Error("must not start");');  const o=options();let checks=0;  const result=await executeAdapter(f,{...o,remainingMs:()=>++checks===1?1000:0});  assert.equal(checks,2);assert.equal(result.sourceInputs[0].status,'OK');  assert.deepEqual([result.status,result.executedThisRun,result.actualPassedThisRun,result.executionBudget],['NOT_RUN_BUDGET',false,false,undefined]);  assert.deepEqual(fs.readdirSync(result.evidenceDir),['result.json']);});test('baseline launch without remaining budget creates no process or launch receipt',async()=>{  const f=baselineLaunchFixture('no-budget','throw Error("must not execute");');
  const result=await executeAdapter(f.item,{...f.options,remainingMs:()=>0});
  assert.equal(result.status,'NOT_RUN_BUDGET');assert.equal(result.pid,undefined);assert.equal(result.baselineLaunchReceipt,undefined);
  assert.equal(result.sourceInputs,undefined);  assert.equal(result.executedThisRun,false);assert.equal(result.actualPassedThisRun,false);  assert(!fs.existsSync(path.join(result.evidenceDir,'original.plugins.decky-update-recovery.stdout.bin')));
});


function parentFirstFixture(name,{parentExit=7}={}){
 const f=baselineLaunchFixture('parent-first-'+name,
  "fs.appendFileSync(path.join(process.cwd(),'launch-counts.txt'),'baseline;');fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(raw));");
 const entry='tools/ymcc_sim/global/decky-persistent-lifecycle/current-parent-global.mjs';
 fs.mkdirSync(path.dirname(path.join(f.root,entry)),{recursive:true});
 fs.writeFileSync(path.join(f.root,entry),"import fs from 'node:fs';import path from 'node:path';fs.appendFileSync(path.join(process.cwd(),'launch-counts.txt'),'parent;');process.exitCode="+parentExit+";");
 f.parent={id:'plugins.decky-persistent-lifecycle',domain:'fixture',title:'Inert parent-first scheduler control',kind:'node',path:entry,
  args:['--mode','run','--evidence-dir','{outDir}/decky-persistent-lifecycle'],profiles:['desktop','full'],scope:'behavioral-mock',
  timeoutMs:480000,evidenceInputs:[],artifactInputs:[process.execPath,f.tool],resultFiles:[]};
 f.events=()=>{const file=path.join(f.root,'launch-counts.txt');return fs.existsSync(file)?fs.readFileSync(file,'utf8').split(';').filter(Boolean):[];};
 return f;
}
test('global Decky pair writes a child skip receipt when the parent is blocked',async()=>{ for(const preblocked of [false,true]){ const f=parentFirstFixture('blocked-parent-'+preblocked); const parent={...f.parent,...(preblocked?{blockedReason:'DECLARED_BLOCKED'}:{evidenceInputs:['missing-input.mjs']})}; const entry='tools/ymcc_sim/global/decky-persistent-lifecycle/owned-run.mjs'; fs.writeFileSync(path.join(f.root,entry),"throw Error('owned must not start');"); const owned={...f.parent,id:'plugins.decky-owned-runtime-lifecycle',path:entry,args:['--evidence-dir','{outDir}/decky-owned-runtime-lifecycle']}; const [child,blocked]=await runAdapters([owned,parent],f.options); assert.equal(blocked.reason,preblocked?'DECLARED_BLOCKED':'REQUIRED_INPUT_MISSING'); assert.deepEqual([child.status,child.blockingStatus,child.executedThisRun,child.actualPassedThisRun],['NOT_RUN_PARENT','BLOCKED',false,false]); assert.deepEqual(f.events(),[]); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(child.evidenceDir,'result.json'),'utf8')),child); }});test('expired budget batches progress while retaining every individual receipt',async t=>{ const first=fixture('fixture.budget-tail','throw Error("must never launch")'); const selected=Array.from({length:24},(_,i)=>({...first,id:`fixture.budget-tail-${i}`})); const run=options(),progress=path.join(run.runDir,'progress.json'); const write=fs.writeFileSync;let progressWrites=0; fs.writeFileSync=function(file,...args){  if(file===progress)progressWrites++;  return write.call(this,file,...args); }; t.after(()=>{fs.writeFileSync=write;}); let rows; try{rows=await runAdapters(selected,{...run,remainingMs:()=>0});} finally{fs.writeFileSync=write;} assert.equal(progressWrites,1); assert.deepEqual(rows.map(row=>row.id),selected.map(row=>row.id)); const snapshot=JSON.parse(fs.readFileSync(progress,'utf8')); assert.deepEqual([snapshot.schemaVersion,snapshot.completed,snapshot.total],[2,rows.length,selected.length]); assert.deepEqual(snapshot.results,rows.map(({id,status,executedThisRun,actualPassedThisRun})=>({id,status,executedThisRun,actualPassedThisRun,receiptPath:`cases/${id}/result.json`}))); assert.deepEqual(snapshot.results.map(({receiptPath})=>JSON.parse(fs.readFileSync(path.join(run.runDir,receiptPath),'utf8'))),rows); for(const row of rows){  assert.deepEqual([row.status,row.executedThisRun,row.actualPassedThisRun],['NOT_RUN_BUDGET',false,false]);  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(row.evidenceDir,'result.json'),'utf8')),row); }});test('Decky runner delivers the mandatory parent receipt flag only for a paired selection',async()=>{ for(const paired of [true,false]){  const f=parentFirstFixture('decky-owned-route-'+paired);  const entry='tools/ymcc_sim/global/decky-persistent-lifecycle/owned-run.mjs';  fs.writeFileSync(path.join(f.root,entry),`import fs from 'node:fs';fs.appendFileSync('launch-counts.txt',process.env.YMCC_DECKY_REQUIRE_SAME_RUN_PARENT==='1'?'owned-requires-parent;':'owned-standalone;');`);  const owned={...f.parent,id:'plugins.decky-owned-runtime-lifecycle',path:entry,timeoutMs:150000,   args:['--evidence-dir','{outDir}/decky-owned-runtime-lifecycle']};  const selection=paired?[owned,f.parent]:[owned];  const env={...process.env,YMCC_DECKY_REQUIRE_SAME_RUN_PARENT:paired?'0':'1'};  const results=await runAdapters(selection,{...f.options,env});  assert.deepEqual(f.events(),paired?['parent','owned-requires-parent']:['owned-standalone']);  assert.deepEqual(results.map(row=>row.id),selection.map(row=>row.id)); }});test('parent-first baseline skips the independent producer after actual parent failure and preserves selected result order',async()=>{ const f=parentFirstFixture('baseline-first');
 const unrelated={id:'fixture.parent-first-unrelated',domain:'fixture',title:'Inert independent consumer',kind:'node',path:'unrelated.mjs',
  args:[],profiles:['desktop'],scope:'behavioral-mock',timeoutMs:1500,evidenceInputs:[]};
 fs.writeFileSync(path.join(f.root,unrelated.path),"import fs from 'node:fs';import path from 'node:path';fs.appendFileSync(path.join(process.cwd(),'launch-counts.txt'),'unrelated;');");
 const progress=[],results=await runAdapters([f.item,unrelated,f.parent],{...f.options,onProgress:row=>progress.push(row)});
 assert.deepEqual(f.events(),['unrelated','parent']);assert.deepEqual(results.map(row=>row.id),[f.item.id,unrelated.id,f.parent.id]);
 assert.deepEqual(results.map(row=>row.status),['BLOCKED','PASS','FAIL']);
 assert.equal(results[0].reason,'BASELINE_NOT_RUN_PARENT_NOT_PASS');assert.equal(results[0].executedThisRun,false);
 assert.equal(results[0].actualPassedThisRun,false);assert.equal(results[0].verificationExecuted,false);assert.equal(results[0].originalProducerExecutionsByThisReference,0);
 assert.equal(progress.some(row=>row.id===f.item.id&&row.phase==='start'),false);
 assert.equal(verdictFor({results,selectedCount:3}).exitCode,2);
});
test('parent-first baseline also avoids a producer when the parent occurs first in the selection',async()=>{
 const f=parentFirstFixture('parent-first');const results=await runAdapters([f.parent,f.item],f.options);
 assert.deepEqual(f.events(),['parent']);assert.deepEqual(results.map(row=>row.id),[f.parent.id,f.item.id]);
 assert.deepEqual(results.map(row=>row.status),['FAIL','BLOCKED']);assert.equal(results[1].pid,undefined);
});
test('parent-first baseline selection alone still executes its original producer exactly once',async()=>{
 const f=parentFirstFixture('standalone');const results=await runAdapters([f.item],f.options);
 assert.deepEqual(f.events(),['baseline']);assert.equal(results[0].status,'PASS');assert(results[0].pid>0);
 assert.equal(results[0].sharedReference,undefined);assert.equal(readBaselineLaunch(results[0]).sharingAuthorized,false);
});
test('parent-first baseline preserves explicit blocked descriptors and does not reinterpret altered parent arguments',async()=>{
 for(const variant of ['blocked','altered-arguments']){
  const f=parentFirstFixture(variant,{parentExit:0});
  if(variant==='blocked')f.parent.blockedReason='ORIGINAL_DECLARED_PREREQUISITE_MISSING';else f.parent.args.push('--fixture-marker','inert');
  const results=await runAdapters([f.item,f.parent],f.options);
  assert.equal(results[0].status,'PASS');assert.equal(results[0].sharedReference,undefined);
  assert.deepEqual(f.events(),variant==='blocked'?['baseline']:['baseline','parent']);
  assert.equal(results[1].status,variant==='blocked'?'BLOCKED':'PASS');
 }
});
test('parent-first baseline exhausted shared budget starts neither producer nor parent',async()=>{
 assert.deepEqual(await runAdapters([],{}),[]);
 const f=parentFirstFixture('no-budget');const results=await runAdapters([f.item,f.parent],{...f.options,remainingMs:()=>0});
 assert.deepEqual(f.events(),[]);assert.deepEqual(results.map(row=>row.status),['NOT_RUN_BUDGET','NOT_RUN_BUDGET']);
 assert(results.every(row=>row.pid===undefined));assert.equal(verdictFor({results,selectedCount:2}).exitCode,10);
});
test('parent-first reference refuses invalid budget after the parent completes',async()=>{ const f=parentFirstFixture('invalid-reference-budget',{parentExit:0}); let parentComplete=false; const [reference,parent]=await runAdapters([f.item,f.parent],{...f.options,  remainingMs:()=>parentComplete?NaN:10000,  onProgress:row=>{if(row.id===f.parent.id&&row.phase==='complete')parentComplete=true;}}); assert.deepEqual(f.events(),['parent']); assert.equal(parent.status,'PASS'); assert.deepEqual([reference.status,reference.reason,reference.verificationExecuted,reference.executedThisRun],  ['NOT_RUN_BUDGET','PARENT_WALL_BUDGET_INVALID',false,false]);});test('parent-first reference does not verify when preparation exhausts the budget',async()=>{ const f=parentFirstFixture('reference-preparation-budget',{parentExit:0}); let parentComplete=false,referenceChecks=0; const [reference,parent]=await runAdapters([f.item,f.parent],{...f.options,  remainingMs:()=>!parentComplete||++referenceChecks===1?10000:0,  onProgress:row=>{if(row.id===f.parent.id&&row.phase==='complete')parentComplete=true;}}); assert.deepEqual(f.events(),['parent']); assert.equal(parent.status,'PASS'); assert.equal(referenceChecks,2); assert.deepEqual([reference.status,reference.reason,reference.verificationExecuted,reference.executedThisRun],  ['NOT_RUN_BUDGET','PARENT_WALL_BUDGET_EXHAUSTED',false,false]);});test('parent-first baseline typed reference completes evidence without inventing a new business pass',()=>{ const reference={id:'plugins.decky-update-recovery',source:'tools/ymcc_sim/global/decky-update-recovery/run.mjs',status:'SHARED_REFERENCE',
  executedThisRun:false,actualPassedThisRun:false,verificationExecuted:true,requiredEvidenceMissing:false,requiredEvidenceFailed:false,
  referenceRequiredEvidenceCount:1,structuredEvidence:[{path:'inert-original-result.json'}],sharedReference:{status:'SHARED_REFERENCE',
   canonicalTestId:'plugins.decky-update-recovery',parentId:'plugins.decky-persistent-lifecycle',originalProducerExecutionsWithinParent:1,
   originalProducerExecutionsByThisReference:0,verificationExecuted:true,cached:false,originalResult:{path:'inert-original-result.json',sha256:'a'.repeat(64)},
   parentResult:{path:'inert-parent-result.json',sha256:'b'.repeat(64)}}};
 assert.equal(verdictFor({results:[{status:'PASS'},reference],selectedCount:2}).status,'PASS_SELECTED_SCOPE');
 assert.equal(reference.status,'SHARED_REFERENCE');assert.equal(reference.actualPassedThisRun,false);assert.equal(reference.executedThisRun,false);
 for(const alter of [row=>delete row.sharedReference,row=>row.sharedReference.cached=true,row=>row.actualPassedThisRun=true,
   row=>row.sharedReference.originalProducerExecutionsByThisReference=1,row=>row.requiredEvidenceMissing=true,row=>row.structuredEvidence=[]]){
  const bad=structuredClone(reference);alter(bad);assert.equal(verdictFor({results:[{status:'PASS'},bad],selectedCount:2}).exitCode,10);
 }
});
test('parent-first baseline passes an actual parent observation to the real verifier and rejects a missing producer proof without fallback',async t=>{ const {simulationCorePath}=await import('./release-host-environment.mjs'); const evidence=fs.realpathSync(path.join(simulationCorePath(),'Evidence')); const runDir=fs.mkdtempSync(path.join(evidence,'runner-parent-proof-')); t.after(()=>{  assert.equal(path.dirname(runDir),evidence);  assert.equal(fs.realpathSync(runDir),runDir);  fs.rmSync(runDir,{recursive:true}); }); const f=parentFirstFixture('missing-parent-proof',{parentExit:0}); const results=await runAdapters([f.item,f.parent],{...f.options,runDir}); assert.deepEqual(f.events(),['parent']);assert.equal(results[1].status,'PASS');assert.equal(results[0].status,'FAIL');
 assert.equal(results[0].executedThisRun,false);assert.equal(results[0].actualPassedThisRun,false);
 assert.match(results[0].reason,/BASELINE_PARENT_REFERENCE_REJECTED:.*CURRENT_RUN_BASELINE_REFERENCE_PARENT_PIN_MISSING/);
 assert.equal(results[0].sharedReference,undefined);assert.equal(verdictFor({results,selectedCount:2}).exitCode,2);
});
test('joint triage reports non-execution as a comparison gap and a pending coverage item',()=>{ const ids=['failed','timed-out','decky','budget','reference','blocked']; const rows=ids.map((id,i)=>({id,source:`tools/${id}.mjs`,scope:'behavioral-mock',status:'PASS',durationMs:100+i})); const results=rows.map((row,i)=>({...row,status:['FAIL','TIMEOUT','NOT_RUN','NOT_RUN_BUDGET','SHARED_REFERENCE','BLOCKED'][i],durationMs:0,...(i===5?{reason:'EXPLICIT_CURRENT_HOST_PAYLOAD_REQUIRED'}:{})})); const diff=compareRuns({results:rows},{results}); assert.equal(diff.regressions,2); assert.equal(diff.scopeGaps,4); assert.equal(diff.comparisonComplete,false); for(const row of diff.differences.slice(2))assert.deepEqual([row.comparableCase,row.regressed,row.recovered,row.durationDeltaMs],[false,false,false,null]); assert.equal(diff.differences[5].currentBlockReason,'EXPLICIT_CURRENT_HOST_PAYLOAD_REQUIRED'); const reverse=compareRuns({results},{results:rows}); assert(reverse.differences.slice(2).every(row=>row.scopeGap&&!row.recovered)); assert.equal(reverse.differences[5].previousBlockReason,'EXPLICIT_CURRENT_HOST_PAYLOAD_REQUIRED'); const queue=makeCoverageWorkItems({surfaces:[{domain:'plugins',path:'native/source.h',adapterIds:ids}]},results); assert.deepEqual(queue.items[0].failedAdapterIds,['failed','timed-out']); assert.deepEqual(queue.items[0].pendingAdapterIds,['decky','budget','blocked']); assert.deepEqual(queue.items[0].referencedAdapterIds,['reference']);});