import {BUNDLED_AUTHORITY_SOURCES,lockBundledNodeTools,verifyBundledImplementation,classifyBundledInput,bundledArtifacts,verifyBundledNodeReceipt,verifyBundledToolScope,consumeRunnerBundledReceipt} from './bundled-node-tool-authority.mjs';
import {normalizeCompletionContract,verifyExecutionCompletion} from './execution-completion/index.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { StringDecoder } from 'node:string_decoder';
import { createFixtureCaseScratch, displayOwnerDirectory, fixturePowerShellJobEnvironment } from '../../boot_modes_fixture/harness.mjs';
import { hostedReleaseProfile, simulationCorePath } from './release-host-environment.mjs';

export const SCHEMA_VERSION = 1;
const MAX_OUTPUT = 2 * 1024 * 1024;
const MIN_RUN_FREE_BYTES = 768n * 1024n * 1024n;
// The reviewed InputHost compiler/runtime closure has 572 members; keep a finite bound.
export const MAX_ARTIFACT_INPUTS = 3072;
// Only the two registered real monitor runtime roles have a larger combined closure.
// Receipt rows carry source; adapter declarations carry path. Conflicting aliases reject.
export function artifactInputLimit(item) {
  const entries={
    'lifecycle.monitor-notice-real-webview':'tools/ymcc_sim/global/monitor-notice-lifecycle/real-webview-global.mjs',
    'lifecycle.monitor-notice-real-renderer':'tools/ymcc_sim/global/monitor-notice-lifecycle/real-renderer-global.mjs',
  };
  const entry=entries[item?.id];
  return entry && item.domain==='lifecycle' && (item.kind===undefined || item.kind==='node') &&
    (item.path??item.source)===entry && (item.source===undefined || item.source===entry)
    ? 4096 : MAX_ARTIFACT_INPUTS;
}

const KINDS = new Set(['node', 'typescript', 'powershell']);
const SCOPES = new Set(['behavioral-mock', 'source-contract', 'host-mock']);
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
export const sha256File = file => hash(fs.readFileSync(file));
const slash = value => value.replaceAll('\\', '/');

/** Resolve reviewed entry points only inside the checkout, including symlink targets. */
export function sourcePath(repoRoot, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) throw new Error('SOURCE_PATH_OUTSIDE_REPOSITORY');
  const root = fs.realpathSync(repoRoot);
  const target = fs.realpathSync(path.resolve(root, relative));
  const rel = path.relative(root, target);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('SOURCE_PATH_OUTSIDE_REPOSITORY');
  return target;
}
export function validateAdapters(adapters, repoRoot) {
  const ids = new Set();
  for (const item of adapters) {
    if (!/^[a-z0-9][a-z0-9.-]{0,99}$/.test(item.id) || ids.has(item.id)) throw new Error('ADAPTER_ID_INVALID_OR_DUPLICATE');
    ids.add(item.id);
    if(item.completionContract!==undefined)normalizeCompletionContract(item.completionContract);
    if(item.blockedExitCodes!==undefined && (!Array.isArray(item.blockedExitCodes)||item.blockedExitCodes.length>8||new Set(item.blockedExitCodes).size!==item.blockedExitCodes.length||item.blockedExitCodes.some(code=>!Number.isInteger(code)||code<1||code>255)))throw new Error(`ADAPTER_BLOCKED_EXITS_INVALID:${item.id}`);
    if(item.artifactInputs!==undefined && (!Array.isArray(item.artifactInputs)||item.artifactInputs.length>artifactInputLimit(item)||item.artifactInputs.some(value=>typeof value!=='string'||!path.isAbsolute(value)||/[\0\r\n]/.test(value))))throw new Error(`ADAPTER_ARTIFACT_INPUTS_INVALID:${item.id}`);
    if(item.referenceInputs!==undefined && (!Array.isArray(item.referenceInputs)||item.referenceInputs.some(value=>typeof value!=='string')))throw new Error(`ADAPTER_REFERENCE_INPUTS_INVALID:${item.id}`);
    if (!KINDS.has(item.kind) || !SCOPES.has(item.scope) || !Array.isArray(item.profiles) || !Array.isArray(item.evidenceInputs)) throw new Error(`ADAPTER_SCHEMA_INVALID:${item.id}`);
    if (!Number.isInteger(item.timeoutMs) || item.timeoutMs < 100 || item.timeoutMs > 3600000) throw new Error(`ADAPTER_TIMEOUT_INVALID:${item.id}`);
    if (!Array.isArray(item.args) || item.args.some(arg => typeof arg !== 'string' || /[\0\r\n]/.test(arg))) throw new Error(`ADAPTER_ARGUMENT_INVALID:${item.id}`);
    if (item.kind === 'powershell' && item.args.some(arg => /real-backend|allow-hardware|SetSuspendState|ExecutionPolicy|\bBypass\b|^-Attach$|^-StartApp$|^-WithApp$/i.test(arg))) throw new Error(`ADAPTER_UNSAFE_ARGUMENT:${item.id}`);
    // Missing source is represented later as BLOCKED, never dropped from the plan.
    if (fs.existsSync(path.resolve(repoRoot, item.path))) sourcePath(repoRoot, item.path);
  }
  return adapters;
}
export function fingerprintInputs(repoRoot, entries, shouldContinue = () => true) {
  const rows=[];
  for(const entry of [...new Set(entries)].sort()){
    if(!shouldContinue(rows.length))break;
    try {
      const file = sourcePath(repoRoot, entry);
      rows.push(fs.statSync(file).isFile()?{path:slash(entry),sha256:sha256File(file),status:'OK'}:{path:slash(entry),sha256:null,status:'NOT_A_FILE'});
    } catch { rows.push({path:slash(entry),sha256:null,status:'MISSING_OR_OUTSIDE_REPOSITORY'}); }
  }
  return rows;
}
export function fingerprintArtifacts(entries, shouldContinue = () => true) {
  const rows = [];
  for(const file of [...new Set(entries)].sort()){
    if(!shouldContinue())break;
    try {if(!path.isAbsolute(file)||!fs.statSync(file).isFile())throw Error();rows.push({path:file,sha256:sha256File(file),status:'OK'});}
    catch{rows.push({path:file,sha256:null,status:'MISSING_OR_NOT_A_FILE'});}
  }
  return rows;
}
/** A process result is not a hardware result; missing/timeout/stale evidence never passes. */
export function evaluateResult(result) {
  if (result.timedOut) return 'TIMEOUT';
  if (result.launchError || result.exitCode === null || result.exitCode === undefined || result.signal) return 'FAIL';
  if (result.exitCode !== 0) return 'FAIL';
  if (result.outputTruncated || result.sourceChanged || result.candidateArtifactChanged || result.missingInputs || result.buildError) return 'FAIL';
  if (result.requiredEvidenceMissing || result.requiredEvidenceFailed) return 'FAIL';
  if (result.completionProof!==undefined && result.completionProof?.status!=='PASS') return 'FAIL';
  return 'PASS';
}
const BASELINE_ID='plugins.decky-update-recovery',PERSISTENT_PARENT_ID='plugins.decky-persistent-lifecycle';
const BASELINE_ENTRY='tools/ymcc_sim/global/decky-update-recovery/run.mjs';
const PERSISTENT_PARENT_ENTRY='tools/ymcc_sim/global/decky-persistent-lifecycle/current-parent-global.mjs';
// This is an evidence reference, never a second execution or a cached PASS.
function qualifiedBaselineReference(row){
 const ref=row?.sharedReference;
 return row?.status==='SHARED_REFERENCE'&&row.id===BASELINE_ID&&typeof row.source==='string'&&slash(row.source)===BASELINE_ENTRY&&
  row.executedThisRun===false&&row.actualPassedThisRun===false&&row.verificationExecuted===true&&
  row.requiredEvidenceMissing===false&&row.requiredEvidenceFailed===false&&Array.isArray(row.structuredEvidence)&&
  Number.isInteger(row.referenceRequiredEvidenceCount)&&row.referenceRequiredEvidenceCount>0&&row.structuredEvidence.length===row.referenceRequiredEvidenceCount&&
  ref?.status==='SHARED_REFERENCE'&&ref.canonicalTestId===BASELINE_ID&&ref.parentId===PERSISTENT_PARENT_ID&&
  ref.originalProducerExecutionsWithinParent===1&&ref.originalProducerExecutionsByThisReference===0&&
  ref.verificationExecuted===true&&ref.cached===false&&typeof ref.originalResult?.path==='string'&&
  /^[a-f0-9]{64}$/.test(ref.originalResult?.sha256??'')&&typeof ref.parentResult?.path==='string'&&
  /^[a-f0-9]{64}$/.test(ref.parentResult?.sha256??'');
}

export function verdictFor({ results, selectedCount, uncoveredCount = 0, requireAll = false }) {
  if (results.some(result => ['FAIL', 'TIMEOUT'].includes(result.status))) return { status: 'FAIL', exitCode: 2 };
  if (selectedCount === 0 || results.length !== selectedCount || results.some(result => result.status !== 'PASS'&&!qualifiedBaselineReference(result))) return { status: 'BLOCKED', exitCode: 10 };
  if (requireAll && uncoveredCount > 0) return { status: 'INCOMPLETE_COVERAGE', exitCode: 10 };
  return { status: 'PASS_SELECTED_SCOPE', exitCode: 0 };
}

export function runProcess(executable, args, { cwd, env, timeoutMs, outputLimit = MAX_OUTPUT, baselineLaunch, boundTimedOutOutput = false } = {}) {
  return new Promise(resolve => {
    const started = Date.now();
    let stdout = '', stderr = '', outputBytes = 0, truncated = false, timedOut = false, launchError = null;
    const decoders = { stdout: new StringDecoder('utf8'), stderr: new StringDecoder('utf8') };
    // Only the exact original baseline caller supplies this recorder. Other calls retain no raw buffers.
    const raw = baselineLaunch ? { stdout: [], stderr: [], observed: {stdout:0,stderr:0} } : null;
    if (baselineLaunch) Object.assign(baselineLaunch, {
      arguments: [...args], cwd, timeoutMs, startedAt: new Date(started).toISOString(),
      startTimeMeaning: 'wall observation immediately before spawn; not OS process birth',
      pid: null, spawnObservedAt: null, birthTimeUtc: null, birthTimeStatus: 'NOT_OBSERVED_BY_NODE_CHILD_PROCESS',
      outputCaptureLimitBytes: outputLimit,
    });
    const finish = (outcome, terminalObservation, finished) => {
      outcome.stdout += decoders.stdout.end();
      outcome.stderr += decoders.stderr.end();
      if (baselineLaunch) {
        Object.assign(baselineLaunch, {
          pid: outcome.pid ?? null, finishedAt: new Date(finished).toISOString(), elapsedMs: outcome.durationMs,
          exitCode: outcome.exitCode, signal: outcome.signal ?? null, error: outcome.launchError ?? null,
          launchError: outcome.launchError ?? null, timedOut: outcome.timedOut === true,
          outputTruncated: outcome.outputTruncated === true, terminalObservation,
          processStarted: baselineLaunch.spawnObservedAt !== null,
        });
        for (const kind of ['stdout','stderr']) {
          try {
            const bytes = Buffer.concat(raw[kind]);
            const file = path.join(baselineLaunch.evidenceDir, 'original.plugins.decky-update-recovery.'+kind+'.bin');
            fs.writeFileSync(file, bytes, {flag:'wx'});
            baselineLaunch[kind] = {path:file,sha256:hash(bytes),bytes:bytes.length,
              observedBytes:raw.observed[kind],complete:bytes.length === raw.observed[kind]};
          } catch (error) {
            baselineLaunch.recordingErrors.push({stage:kind,code:error.code ?? 'RAW_CAPTURE_WRITE_FAILED'});
          }
        }
      }
      resolve(outcome);
    };
    let child;
    try { child = spawn(executable, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) {
      const finished = Date.now();
      finish({exitCode:null,launchError:error.code ?? 'SPAWN_FAILED',durationMs:finished-started,stdout,stderr},'spawn-threw',finished);
      return;
    }
    if (baselineLaunch) child.once('spawn', () => {
      baselineLaunch.pid = child.pid ?? null;
      baselineLaunch.spawnObservedAt = new Date().toISOString();
    });
    const append = (kind, data) => {
      const remaining = Math.max(0, outputLimit - outputBytes);
      outputBytes += data.length;
      if (remaining < data.length) truncated = true;
      const retained = data.subarray(0, remaining);
      if (raw) {
        raw.observed[kind] += data.length;
        if (retained.length) raw[kind].push(Buffer.from(retained));
      }
      const text = decoders[kind].write(retained);
      if (kind === 'stdout') stdout += text; else stderr += text;
    };
    child.stdout.on('data', data => append('stdout', data));
    child.stderr.on('data', data => append('stderr', data));
    let timeoutOutput;
    const timer = setTimeout(() => {
      timedOut = true;
      if (!boundTimedOutOutput) { child.kill(); return; }
      const killRequested = child.exitCode === null && child.signalCode === null && child.pid !== undefined;
      const killAccepted = killRequested ? child.kill() : null;
      // A descendant can keep these streams open after the direct process exits.
      // Abandon only output collection here; `close` still observes the direct process.
      const closedStreams = [child.stdout, child.stderr].filter(stream => !stream.destroyed && !stream.readableEnded);
      timeoutOutput = {closedEarly:closedStreams.length > 0,killRequested,killAccepted,triggerAfterMs:Date.now()-started};
      truncated ||= timeoutOutput.closedEarly;
      for (const stream of closedStreams) stream.destroy();
    }, timeoutMs);
    child.once('error', error => { launchError = error.code ?? 'SPAWN_FAILED'; });
    child.once('close', (exitCode, signal) => {
      clearTimeout(timer);
      const finished = Date.now();
      finish({pid:child.pid ?? null,exitCode,signal,timedOut,launchError,outputTruncated:truncated,
        durationMs:finished-started,stdout,stderr,...(timeoutOutput?{timeoutOutput}:{})},'close-event',finished);
    });
  });
}

function cleanEnvironment(env, caseDir, payloadRoot, scratch) {
  const result = { ...env, YMCC_SIM_GLOBAL_RUN: '1', YMCC_SIM_EVIDENCE_DIR: caseDir };
  // No legacy fixture switch or payload override may silently change this run.
  for (const key of Object.keys(result)) if (/^YMCC_AC\d|^YEMAN_SIM_PAYLOAD_ROOT$|^YEMAN_SIM_|^YMCC_SIM_CASE_DEADLINE_EPOCH_MS$|^YMCC_SIM_GLOBAL_DISPATCH_DEADLINE_MS$/i.test(key)) delete result[key];
  if (payloadRoot) result.YEMAN_SIM_PAYLOAD_ROOT = payloadRoot;
  if (scratch) {
    const overridden = new Set(['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR','NODE_OPTIONS','NODE_V8_COVERAGE','NODE_COMPILE_CACHE','NODE_DISABLE_COMPILE_CACHE']);
    for (const key of Object.keys(result)) if (overridden.has(key.toUpperCase())) delete result[key];
    if (process.env.NODE_V8_COVERAGE) result.NODE_V8_COVERAGE = '';
    Object.assign(result, {TEMP:scratch,TMP:scratch,TMPDIR:scratch,ESBUILD_TEMP_DIR:scratch,NODE_DISABLE_COMPILE_CACHE:'1'});
  }
  return result;
}

/** Product hashes stay repository-relative. Run-local fixture sources may
 * use absolute paths, but both their lexical and resolved targets must remain
 * inside this exact owned case directory. */
function receiptSourcePath(repoRoot, caseDir, entry) {
  if(typeof entry!=='string')throw Error('RECEIPT_SOURCE_INVALID');
  if(!path.isAbsolute(entry))return sourcePath(repoRoot,entry);
  const inside=(root,target)=>{const rel=path.relative(root,target);return rel===''||(!rel.startsWith(`..${path.sep}`)&&rel!=='..'&&!path.isAbsolute(rel));};
  if(!inside(path.resolve(caseDir),path.resolve(entry)))throw Error('RECEIPT_FIXTURE_OUTSIDE_CASE');
  const root=fs.realpathSync(caseDir),actual=fs.realpathSync(entry);
  if(!inside(root,actual))throw Error('RECEIPT_FIXTURE_ESCAPED_CASE');
  return actual;
}
export function checkStructuredEvidence(caseDir, adapter, repoRoot) {
  if (!adapter.resultFiles?.length) return { paths: [], missing: false, failed: false };
  const paths = [], problems = [];
  for (const relative of adapter.resultFiles) {
    const file = path.join(caseDir, relative);
    try {
      if(fs.statSync(file).size>16*1024*1024)throw new Error('RECEIPT_SIZE_LIMIT');
      const raw = fs.readFileSync(file);
      if(raw.length>16*1024*1024)throw new Error('RECEIPT_SIZE_LIMIT');
      const value = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, ''));
      const cases = Array.isArray(value.cases) ? value.cases : null;
      const caseSuccess = item => item && typeof item === 'object' && (item.passed === true || item.pass === true || item.ok === true);
      const affirmative = value.ok === true || value.pass === true || value.passed === true || value.allPassed === true ||
        (/^(PASS|ALL_PASS)$/.test(value.verdict ?? '') || /^(PASS|ALL_PASS)$/.test(value.status ?? '')) || (cases?.length > 0 && cases.every(caseSuccess));
      const failed = !affirmative || value.ok === false || value.pass === false || value.passed === false || value.allPassed === false ||
        value.exitCode > 0 || value.failedCount > 0 || [value.verdict,value.status].some(status => /^(FAIL|CHECK_FAIL|BLOCKED|TIMEOUT|INCOMPLETE|NOT_RUN|NOT_COVERED)(?:_|$)/.test(status ?? '')) ||
        value.fakeGreen === true || (cases !== null && cases.length === 0) || (cases?.some(item => item && typeof item === 'object' && (item.passed === false || item.pass === false || item.ok === false || /^(FAIL|BLOCKED|TIMEOUT|INCOMPLETE|NOT_RUN|NOT_COVERED)(?:_|$)/.test(item.status ?? ''))) ?? false);
      const reported = value.sourceHashes;
      const sourceRows = Array.isArray(reported) ? reported : reported && typeof reported === 'object'
        ? Object.entries(reported).map(([path,sha256])=>({path,sha256})) : [];
      const sourceMismatches=[];
      for(const source of sourceRows) {
        try {
          if(!source || !/^[a-f0-9]{64}$/i.test(source.sha256 ?? '') || sha256File(receiptSourcePath(repoRoot,caseDir,source.path))!==source.sha256.toLowerCase())
            sourceMismatches.push(source?.path ?? 'INVALID_SOURCE_RECEIPT');
        } catch { sourceMismatches.push(source?.path ?? 'SOURCE_OUTSIDE_REPOSITORY_OR_MISSING'); }
      }
      paths.push({ path: file, sha256: hash(raw), failed:failed || sourceMismatches.length>0,
        reportedSourceCount:sourceRows.length, sourceMismatches });
    } catch { problems.push(relative); }
  }
  return { paths, missing: problems.length > 0, missingPaths: problems, failed: paths.some(item => item.failed) };
}
const budgetReason=value=>!Number.isFinite(value)?'PARENT_WALL_BUDGET_INVALID':value<=0?'PARENT_WALL_BUDGET_EXHAUSTED':null;
function isLocalWorkspaceRun(runDir) {
  const relative = path.relative('G:/YeManCC-Work', path.resolve(runDir));
  return process.platform === 'win32' && relative !== '..' && !path.isAbsolute(relative) && !relative.startsWith('..' + path.sep);
}
function validateRunDirectory(runDir) {
  if (typeof runDir !== 'string' || !runDir) throw Error('RUN_DIRECTORY_REQUIRED');
  return evidenceParent(runDir);
}
function createCaseDirectory(runDir, id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,99}$/.test(id)) throw new Error('ADAPTER_ID_INVALID_OR_DUPLICATE');
  runDir = validateRunDirectory(runDir);
  const caseDir = path.join(runDir, 'cases', id);
  const localWorkspace = isLocalWorkspaceRun(runDir);
  evidenceParent(caseDir);
  requireEvidenceFreeSpace(caseDir);
  fs.mkdirSync(path.dirname(caseDir), { recursive: true });
  fs.mkdirSync(caseDir);
  return {caseDir, localWorkspace};
}
export async function executeAdapter(adapter, { repoRoot, runDir, powershell = 'pwsh.exe', payloadRoot, env = process.env, remainingMs } = {}) {
  const artifactLimit=artifactInputLimit(adapter);
  let baselineLaunch = null;
  let bundledScopeClosed=false,bundledClosingError=null;
  const {caseDir, localWorkspace} = createCaseDirectory(runDir, adapter.id);
  const result = {
    id: adapter.id, domain: adapter.domain, kind: adapter.kind, title: adapter.title, scope: adapter.scope, status: 'BLOCKED',
    startedAt: new Date().toISOString(), source: adapter.path, evidenceDir: caseDir,
    claims: { physicalHardwareValidated: false, operatingSystemSleepPerformed: false, installedApplicationExercised: false },
  };
  const remainingBudget=()=>remainingMs?remainingMs():adapter.timeoutMs;
  let scratch, retainScratch = false;
  const finishScratch=()=>{
    if (!scratch) return;
    const owned = scratch;
    scratch = undefined;
    if (retainScratch) {
      result.childScratch = {status:'RETAINED_PROCESS_TERMINATION',path:owned.root};
      return;
    }
    try { owned.remove(); }
    catch (error) {
      result.status = 'FAIL';
      result.childScratch = {status:'CLEANUP_FAILED',path:owned.root,error:String(error.message ?? error).slice(0,500)};
    }
  };
  const notRunBudget=(reason)=>{
    Object.assign(result,{status:'NOT_RUN_BUDGET',reason,executedThisRun:false,actualPassedThisRun:false});
    finishScratch();
    fs.writeFileSync(path.join(caseDir,'result.json'),JSON.stringify(result),{flag:'wx'});
    return result;
  };
  const initialBudgetReason=budgetReason(remainingBudget());
  if(initialBudgetReason)return notRunBudget(initialBudgetReason);
  if (adapter.blockedReason) {
    result.reason = adapter.blockedReason;
    fs.writeFileSync(path.join(caseDir, 'result.json'), JSON.stringify(result), {flag:'wx'});
    return result;
  }
  let sourceBudgetReason;
  const canReadInput=()=>!(sourceBudgetReason=budgetReason(remainingBudget()));
  const inputs = fingerprintInputs(repoRoot, [adapter.path, ...adapter.evidenceInputs, ...(adapter.kind === 'typescript' ? BUNDLED_AUTHORITY_SOURCES : [])],index=>index===0||canReadInput());
  result.sourceInputs = inputs;
  if(sourceBudgetReason){result.sourceInputsIncomplete=true;return notRunBudget(sourceBudgetReason);}
  if(adapter.referenceInputs?.length) {
    result.referenceInputs=fingerprintInputs(repoRoot,adapter.referenceInputs,canReadInput);
    result.referenceClosure='UNVERIFIED_NOT_EXECUTED_BY_THIS_TEST';
    result.claims.referenceSourcesBehaviorVerified=false;
    if(sourceBudgetReason){result.referenceInputsIncomplete=true;return notRunBudget(sourceBudgetReason);}
  }
  if (inputs.some(item => item.status !== 'OK')) {
    result.reason = 'REQUIRED_INPUT_MISSING'; result.missingInputs = true;
    fs.writeFileSync(path.join(caseDir, 'result.json'), JSON.stringify(result), {flag:'wx'});
    return result;
  }
  const inputBudgetReason=budgetReason(remainingBudget());
  if(inputBudgetReason)return notRunBudget(inputBudgetReason);
  if(adapter.artifactInputs?.length){
    let artifactBudgetReason;
    result.candidateArtifacts=fingerprintArtifacts(adapter.artifactInputs,()=>!(artifactBudgetReason=budgetReason(remainingBudget())));
    if(artifactBudgetReason){
      result.candidateArtifactsIncomplete=true;
      return notRunBudget(artifactBudgetReason);
    }
    if(result.candidateArtifacts.some(row=>row.status!=='OK')){
      result.reason='EXPLICIT_CANDIDATE_ARTIFACT_MISSING';result.missingInputs=true;
      fs.writeFileSync(path.join(caseDir,'result.json'),JSON.stringify(result),{flag:'wx'});return result;
    }
  }
  if (adapter.kind === 'powershell' && adapter.scope === 'host-mock' && !payloadRoot) {
    result.reason = 'EXPLICIT_CURRENT_HOST_PAYLOAD_REQUIRED';
    fs.writeFileSync(path.join(caseDir, 'result.json'), JSON.stringify(result), {flag:'wx'});
    return result;
  }
  if(adapter.artifactInputs?.length){
    const reason=budgetReason(remainingBudget());
    if(reason)return notRunBudget(reason);
  }
  try {
    const entry = sourcePath(repoRoot, adapter.path);
    let executable = process.execPath, args = [...adapter.args];
    if (adapter.kind === 'typescript') {
      result.compilerKind = 'typescript-esbuild-bundle';
      verifyBundledImplementation(repoRoot);
      result.bundledToolAuthority = lockBundledNodeTools(repoRoot, {env, limit:MAX_ARTIFACT_INPUTS});
      result.explicitAdapterArtifacts = result.candidateArtifacts ?? [];
      result.candidateArtifacts = bundledArtifacts(result.bundledToolAuthority, result.explicitAdapterArtifacts, [], artifactLimit);
      const reason=budgetReason(remainingBudget());
      if(reason)return notRunBudget(reason);
      const require = createRequire(path.join(repoRoot, 'package.json'));
      const esbuild = require('esbuild');
      const outfile = path.join(caseDir, 'entry.mjs');
      const loadedInputs = new Map(), loadedTools = new Map();
      await esbuild.build({ entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node18', logLevel: 'silent', sourcemap: 'external',
        plugins: [{ name: 'record-exact-source-inputs', setup(build) {
          build.onLoad({ filter: /\.(?:[cm]?js|jsx|tsx?|json)$/ }, async ({ path: inputPath }) => {
            const contents = fs.readFileSync(inputPath);
            const observed = classifyBundledInput(repoRoot, inputPath, contents, result.bundledToolAuthority);
            (observed.role === 'tool' ? loadedTools : loadedInputs).set(observed.row.path, observed.row);
            const extension = path.extname(inputPath).slice(1);
            return { contents: contents.toString('utf8'), resolveDir: path.dirname(inputPath), loader: ['ts','tsx','jsx','json'].includes(extension) ? extension : 'js' };
          });
        } }],
      });
      result.dependencyInputs = [...loadedInputs.values()].sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
      result.toolDependencyInputs = [...loadedTools.values()].sort((a,b) => a.path.localeCompare(b.path));
      result.bundle = { path: outfile, sha256: sha256File(outfile), esbuildVersion: esbuild.version };
      result.bundledOutputs = [outfile, outfile + '.map'].map(file => ({path:file, sha256:sha256File(file), status:'OK'}));
      result.candidateArtifacts = bundledArtifacts(result.bundledToolAuthority, result.explicitAdapterArtifacts, result.bundledOutputs, artifactLimit);
      args.unshift(outfile);
    } else if (adapter.kind === 'node') args.unshift(entry);
    else {
      executable = powershell;
      const helper = sourcePath(repoRoot, 'tools/ymcc_sim/global/host-process.ps1');
      const argumentsPath = path.join(caseDir, 'arguments.json');
      fs.writeFileSync(argumentsPath, JSON.stringify(args.map(arg => arg.replaceAll('{outDir}', caseDir))), {flag:'wx'});
      result.processGuard = { strategy: 'windows-job-kill-on-close-gated-child', helper, sha256: sha256File(helper) };
      args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', helper, '-ScriptPath', entry, '-ArgumentsPath', argumentsPath];
    }
    args = args.map(arg => arg.replaceAll('{outDir}', caseDir));
    const allocationEpochMs=Date.now();
    const remaining=remainingBudget(), reason=budgetReason(remaining);
    if(reason)return notRunBudget(reason);
    let timeoutMs=Math.min(adapter.timeoutMs,remaining);result.executionBudget={originalTimeoutMs:adapter.timeoutMs,effectiveTimeoutMs:timeoutMs};
    if (localWorkspace) scratch = createFixtureCaseScratch(caseDir);
    const caseEnv = cleanEnvironment(env, caseDir, payloadRoot, scratch?.root);
    const childEnv = scratch && adapter.kind === 'powershell' ? fixturePowerShellJobEnvironment(scratch.root, caseEnv) : caseEnv;
    if(adapter.inheritExecutionDeadline===true){
      const deadlineEpochMs=allocationEpochMs+timeoutMs;
      result.executionBudget.deadlineEpochMs=deadlineEpochMs;
      childEnv.YMCC_SIM_CASE_DEADLINE_EPOCH_MS=String(deadlineEpochMs);
    }
    if (adapter.id === 'plugins.decky-update-recovery' && adapter.kind === 'node' &&
        slash(adapter.path) === 'tools/ymcc_sim/global/decky-update-recovery/run.mjs') {
      const {baselineEnvironment} = await import('./decky-persistent-lifecycle/baseline-environment.mjs');
      const tools = result.candidateArtifacts ?? [];
      const program = tools.find(row => path.resolve(row.path).toLowerCase() === path.resolve(executable).toLowerCase())
        ?? fingerprintArtifacts([executable])[0];
      baselineLaunch = {
        schemaVersion:1,kind:'ymcc-original-baseline-launch',id:'original.plugins.decky-update-recovery',adapterId:adapter.id,
        evidenceDir:caseDir,program:{...program,path:path.resolve(executable)},originalBudgetMs:adapter.timeoutMs,
        expectedOriginalBudgetMs:240000,originalBudgetMatchesContract:adapter.timeoutMs===240000,baselineEnvironment:baselineEnvironment(childEnv),
        boundSourceInputs:inputs,sourceInputsAfter:null,toolArtifacts:tools,toolArtifactsAfter:null,
        sourceIdentityScope:'registered adapter entry and evidenceInputs only',
        toolIdentityScope:'registered adapter artifactInputs plus separately bound program; not parent tool scope',
        environmentAlgorithm:'original baselineEnvironment; helper source not separately pinned by this recorder',
        sharingAuthorized:false,sameInvocationQualified:false,parentToolScopeVerified:false,recordingErrors:[],
      };
      // Added selected-only preparation consumes the original shared remainder.
      const launchRemaining=remainingBudget(), launchReason=budgetReason(launchRemaining);
      if(launchReason)return notRunBudget(launchReason);
      timeoutMs=Math.min(adapter.timeoutMs,launchRemaining);
      result.executionBudget.effectiveTimeoutMs=timeoutMs;
    }
    const processObservationStarted = performance.now();
    retainScratch = true;
    const processResult = await runProcess(executable, args, {cwd:repoRoot,env:childEnv,timeoutMs,boundTimedOutOutput:true,
      ...(baselineLaunch ? {baselineLaunch} : {})});
    retainScratch = processResult.timedOut === true || Boolean(processResult.signal) ||
      (processResult.pid != null && !Number.isInteger(processResult.exitCode));
    const { stdout, stderr, ...safeResult } = processResult;
    const phases = result.postLaunchPhaseMs = { processObservation: performance.now()-processObservationStarted };
    let phaseStarted = performance.now();
    Object.assign(result, safeResult);
    fs.writeFileSync(path.join(caseDir, 'stdout.log'), stdout, {flag:'wx'});
    fs.writeFileSync(path.join(caseDir, 'stderr.log'), stderr, {flag:'wx'});
    phases.outputWrite = performance.now()-phaseStarted;
    phaseStarted = performance.now();
    if(result.referenceInputs) {
      result.referenceInputsAfter=fingerprintInputs(repoRoot,result.referenceInputs.map(item=>item.path));
      result.referenceInputChanges=result.referenceInputs.filter((item,index)=>JSON.stringify(item)!==JSON.stringify(result.referenceInputsAfter[index])).map(item=>item.path);
    }
    const after = fingerprintInputs(repoRoot, inputs.map(item => item.path));
    result.sourceChanged = JSON.stringify(inputs) !== JSON.stringify(after);
    if (baselineLaunch) baselineLaunch.sourceInputsAfter = after;
    if (result.dependencyInputs) result.sourceChanged ||= JSON.stringify(result.dependencyInputs) !== JSON.stringify(fingerprintInputs(repoRoot, result.dependencyInputs.map(item => item.path)));
    if(result.candidateArtifacts) {
      const toolsAfter=fingerprintArtifacts(result.candidateArtifacts.map(row=>row.path));
      result.candidateArtifactChanges=result.candidateArtifacts.flatMap((before,index)=>{
        const after=toolsAfter[index];
        return JSON.stringify(before)===JSON.stringify(after)?[]:[{path:before.path,before,after}];
      });
      result.candidateArtifactChanged=result.candidateArtifactChanges.length>0;
      if(baselineLaunch)baselineLaunch.toolArtifactsAfter=toolsAfter;
    } else if(baselineLaunch)baselineLaunch.toolArtifactsAfter=[];
    phases.identityRecheck = performance.now()-phaseStarted;
    phaseStarted = performance.now();
    const consumeEvidence=()=>{
    if(adapter.completionContract!==undefined)result.completionProof=verifyExecutionCompletion({...result,stdout,stderr},adapter.completionContract);
    const evidence = checkStructuredEvidence(caseDir, adapter, repoRoot);
    result.structuredEvidence = evidence.paths;
    result.requiredEvidenceMissing = evidence.missing;
    result.requiredEvidenceFailed = evidence.failed;
    const explicitBlockedExit = Array.isArray(adapter.blockedExitCodes) && adapter.blockedExitCodes.includes(result.exitCode) && !result.sourceChanged && !result.outputTruncated;
    result.status = !result.timedOut && !result.candidateArtifactChanged && ((adapter.kind === 'powershell' && result.exitCode === 10) || explicitBlockedExit) ? 'BLOCKED' : evaluateResult(result);
    };
    if(result.bundledToolAuthority){
      const checked=consumeRunnerBundledReceipt(result,repoRoot,caseDir,consumeEvidence,{limit:artifactLimit});
      bundledScopeClosed=true;bundledClosingError=checked.closingError;
      if(checked.authorityAfter)result.bundledToolAuthorityAfter=checked.authorityAfter;
      const first=checked.receiptError??checked.callbackError;
      if(first){result.status='FAIL';result.buildError=true;result.reason=String(first.message).slice(0,1600);}
      if(checked.status==='PASS')result.bundledToolProof=checked.proof;
    }else consumeEvidence();
    phases.evidenceConsumption = performance.now()-phaseStarted;
  } catch (error) {
    result.status = 'FAIL'; result.buildError = true;
    result.reason = String(error.message ?? error).slice(0, 1600);
  } finally {
    finishScratch();
  }
  if(result.bundledToolAuthority) {
    try {
      if(bundledScopeClosed){if(bundledClosingError)throw Error(bundledClosingError.message);}
      else result.bundledToolAuthorityAfter=verifyBundledToolScope(result.bundledToolAuthority,repoRoot,{limit:MAX_ARTIFACT_INPUTS});
      result.candidateArtifactChanged ||= JSON.stringify(result.bundledToolAuthority)!==JSON.stringify(result.bundledToolAuthorityAfter);
      result.sourceChanged ||= JSON.stringify(inputs)!==JSON.stringify(fingerprintInputs(repoRoot,inputs.map(row=>row.path)));
      if(result.candidateArtifactChanged||result.sourceChanged)result.status='FAIL';
    } catch(error) { result.status='FAIL';result.candidateArtifactChanged=true;result.toolAuthorityError=String(error.message); }
  }
  if (baselineLaunch) {
    try {
      baselineLaunch.programAfter=(baselineLaunch.toolArtifactsAfter ?? []).find(row =>
        path.resolve(row.path).toLowerCase() === path.resolve(baselineLaunch.program.path).toLowerCase())
        ?? fingerprintArtifacts([baselineLaunch.program.path])[0];
      baselineLaunch.sourceUnchanged=typeof result.sourceChanged === 'boolean' ? !result.sourceChanged : null;
      baselineLaunch.toolsUnchanged=baselineLaunch.toolArtifactsAfter === null ? null :
        JSON.stringify(baselineLaunch.toolArtifacts) === JSON.stringify(baselineLaunch.toolArtifactsAfter) &&
        baselineLaunch.program.status === 'OK' && baselineLaunch.programAfter.status === 'OK' &&
        baselineLaunch.program.sha256 === baselineLaunch.programAfter.sha256;
      const originalFile=path.join(caseDir,'decky-update-recovery/result.json');
      const original=result.structuredEvidence?.find(row => row.path === originalFile);
      baselineLaunch.originalResult=original ? {path:original.path,sha256:original.sha256} : null;
      baselineLaunch.adapterStatus=result.status;
      baselineLaunch.requiredEvidenceMissing=result.requiredEvidenceMissing ?? null;
      baselineLaunch.requiredEvidenceFailed=result.requiredEvidenceFailed ?? null;
      baselineLaunch.rawOutputComplete=baselineLaunch.stdout?.complete === true && baselineLaunch.stderr?.complete === true;
      baselineLaunch.recordingComplete=baselineLaunch.recordingErrors.length === 0 &&
        typeof baselineLaunch.finishedAt === 'string' && Boolean(baselineLaunch.stdout && baselineLaunch.stderr) &&
        Array.isArray(baselineLaunch.sourceInputsAfter) && Array.isArray(baselineLaunch.toolArtifactsAfter);
      baselineLaunch.status=baselineLaunch.recordingComplete ? 'RECORDED' : 'INCOMPLETE';
      const file=path.join(caseDir,'original.plugins.decky-update-recovery.json');
      const bytes=Buffer.from(JSON.stringify(baselineLaunch,null,2)+'\n');
      fs.writeFileSync(file,bytes,{flag:'wx'});
      result.baselineLaunchReceipt={path:file,sha256:hash(bytes),bytes:bytes.length,
        recordingComplete:baselineLaunch.recordingComplete,sharingAuthorized:false};
    } catch(error) {
      result.baselineLaunchReceiptError={code:error.code ?? 'BASELINE_LAUNCH_RECEIPT_WRITE_FAILED'};
    }
  }
  result.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(caseDir, 'result.json'), JSON.stringify(result), {flag:'wx'});
  return result;
}

function exactParentBaselinePair(adapters){
 const baseline=adapters.find(row=>row.id===BASELINE_ID),parent=adapters.find(row=>row.id===PERSISTENT_PARENT_ID);
 const exactArgs=(actual,wanted)=>JSON.stringify(actual)===JSON.stringify(wanted);
 return !baseline?.blockedReason&&!parent?.blockedReason&&baseline?.kind==='node'&&slash(baseline.path)===BASELINE_ENTRY&&baseline.timeoutMs===240000&&
  exactArgs(baseline.args,['--evidence-dir','{outDir}/decky-update-recovery'])&&
  parent?.kind==='node'&&slash(parent.path)===PERSISTENT_PARENT_ENTRY&&parent.timeoutMs===480000&&
  exactArgs(parent.args,['--mode','run','--evidence-dir','{outDir}/decky-persistent-lifecycle'])
  ? {baseline,parent}:null;
}
async function referenceParentBaseline(adapter,parentExecution,options,runStartedAt){
 const started=Date.now(),{caseDir}=createCaseDirectory(options.runDir,adapter.id),file=path.join(caseDir,'result.json');
 if(fs.existsSync(file))throw Error('BASELINE_REFERENCE_FRESH_CASE_REQUIRED');
 const result={id:adapter.id,domain:adapter.domain,title:adapter.title,scope:adapter.scope,source:adapter.path,
  evidenceDir:caseDir,startedAt:new Date(started).toISOString(),status:'BLOCKED',executionKind:'SHARED_REFERENCE',
  executedThisRun:false,actualPassedThisRun:false,verificationExecuted:false,originalProducerExecutionsByThisReference:0,
  claims:{physicalHardwareValidated:false,operatingSystemSleepPerformed:false,installedApplicationExercised:false}};
 if(parentExecution?.status!=='PASS'||parentExecution.exitCode!==0){
  result.reason='BASELINE_NOT_RUN_PARENT_NOT_PASS';result.parentStatus=parentExecution?.status??'NOT_RUN';
  if(parentExecution?.status==='NOT_RUN_BUDGET'){result.status='NOT_RUN_BUDGET';result.reason=parentExecution.reason;}
 }else{
  try{
   const reason=options.remainingMs?budgetReason(options.remainingMs()):null;
   if(reason){
    result.status='NOT_RUN_BUDGET';result.reason=reason;
   }else{
   const {verifyCurrentRunParentBaselineReference}=await import('../optimization/release-baseline-reference.mjs');
   const {baselineEnvironment}=await import('./decky-persistent-lifecycle/baseline-environment.mjs');
   const {simulationCorePath}=await import('./release-host-environment.mjs');
   const verificationReason=options.remainingMs?budgetReason(options.remainingMs()):null;
   if(verificationReason){
    result.status='NOT_RUN_BUDGET';result.reason=verificationReason;
   }else{
   result.sharedReference=verifyCurrentRunParentBaselineReference({repoRoot:options.repoRoot,coreRoot:simulationCorePath(),runDir:options.runDir,
    runStartedAt,parentExecution,expectedEnvironment:baselineEnvironment(options.env??process.env)});
   result.verificationExecuted=true;
   // Preserve every original standalone structured receipt requirement at its real producer root.
   const original=result.sharedReference.originalResult,producerCase=path.dirname(path.dirname(original.path));
   const evidence=checkStructuredEvidence(producerCase,adapter,options.repoRoot);
   result.structuredEvidence=evidence.paths;result.requiredEvidenceMissing=evidence.missing;result.requiredEvidenceFailed=evidence.failed;
   result.referenceRequiredEvidenceCount=adapter.resultFiles?.length??0;
   const primary=evidence.paths.find(row=>path.resolve(row.path).toLowerCase()===path.resolve(original.path).toLowerCase());
   if(evidence.missing||evidence.failed||primary?.sha256!==original.sha256)throw Error('BASELINE_REFERENCE_ORIGINAL_STRUCTURED_EVIDENCE_REJECTED');
   result.status='SHARED_REFERENCE';
   if(!qualifiedBaselineReference(result))throw Error('BASELINE_REFERENCE_RESULT_CONTRACT_INVALID');
   const finalReason=options.remainingMs?budgetReason(options.remainingMs()):null;
   if(finalReason){result.status=finalReason==='PARENT_WALL_BUDGET_INVALID'?'FAIL':'TIMEOUT';result.reason=finalReason+'_AFTER_REFERENCE';}
   }
   }
  }catch(error){result.status='FAIL';result.reason='BASELINE_PARENT_REFERENCE_REJECTED:'+String(error.message??error);}
 }
 result.finishedAt=new Date().toISOString();result.durationMs=Date.now()-started;
 fs.writeFileSync(file,JSON.stringify(result)+'\n',{flag:'wx'});return result;
}
function deckyOwnedPair(adapters) {
 const parent=adapters.find(row=>row.id===PERSISTENT_PARENT_ID&&row.kind==='node'&&slash(row.path)===PERSISTENT_PARENT_ENTRY&&
  JSON.stringify(row.args)===JSON.stringify(['--mode','run','--evidence-dir','{outDir}/decky-persistent-lifecycle']));
 const owned=adapters.find(row=>row.id==='plugins.decky-owned-runtime-lifecycle'&&row.kind==='node'&&
  slash(row.path)==='tools/ymcc_sim/global/decky-persistent-lifecycle/owned-run.mjs'&&!row.blockedReason&&
  JSON.stringify(row.args)===JSON.stringify(['--evidence-dir','{outDir}/decky-owned-runtime-lifecycle']));
 return parent&&owned?{parent,owned}:null;
}
export function orderDeckyOwnedAfterParent(adapters,pair=deckyOwnedPair(adapters)) {
 if(!pair)return adapters;
 const {parent,owned}=pair;
 if(adapters.indexOf(parent)<adapters.indexOf(owned))return adapters;
 return adapters.filter(row=>row!==owned).flatMap(row=>row===parent?[row,owned]:[row]);
}

export function deckyOwnedExecutionOptions(adapter,adapters,options) {
 if(adapter.id!=='plugins.decky-owned-runtime-lifecycle')return options;
 return {...options,env:{...(options.env??process.env),YMCC_DECKY_REQUIRE_SAME_RUN_PARENT:adapter===deckyOwnedPair(adapters)?.owned?'1':'0'}};
}

export function deckyOwnedParentNotRun(adapter,adapters,rows){
 const pair=deckyOwnedPair(adapters);
 if(pair?.owned!==adapter)return null;
 const parent=rows.find(row=>row.id===pair.parent.id);
 if(parent?.executedThisRun===true||Number.isInteger(parent?.pid))return null;
 return {id:adapter.id,status:'NOT_RUN_PARENT',reason:'SAME_RUN_PARENT_NOT_EXECUTED',blockedBy:pair.parent.id,
  blockingStatus:parent?.status??null,attemptedThisRun:false,executedThisRun:false,actualPassedThisRun:false,durationMs:0};
}

export async function runAdapters(adapters, options = {}) {
 const runStartedAt=new Date().toISOString();validateAdapters(adapters, options.repoRoot);
 if(adapters.length===0)return [];
 options={...options,runDir:validateRunDirectory(options.runDir)};
 const casesDir=path.join(options.runDir,'cases'),progressFile=path.join(options.runDir,'progress.json');
 evidenceParent(casesDir);
 if(fs.lstatSync(progressFile,{throwIfNoEntry:false}))throw Error('RUN_PROGRESS_ALREADY_EXISTS');
 try{requireEvidenceFreeSpace(casesDir);}
 catch(error){
  if(!isEvidenceSpaceError(error))throw error;
  return adapters.map(adapter=>diskSpaceNotRun(adapter,error));
 }
 fs.mkdirSync(options.runDir,{recursive:true});
 // Claim this run with its existing case container, before dispatch or progress writes.
 fs.mkdirSync(casesDir);
 const pair=exactParentBaselinePair(adapters),ownedPair=deckyOwnedPair(adapters),byId=new Map(),progressById=new Map();
 let progressWritten=false;
 const checkpoint=()=>{
  fs.writeFileSync(progressFile,JSON.stringify({schemaVersion:2,completed:byId.size,total:adapters.length,
   deferredToParent:pair&&!byId.has(BASELINE_ID)?[BASELINE_ID]:[],results:adapters.filter(a=>progressById.has(a.id)).map(a=>progressById.get(a.id))}),
   {flag:progressWritten?'w':'wx'});
  progressWritten=true;
 };
 let budgetCheckpointPending=false,diskStop=null;
 const complete=result=>{
  byId.set(result.id,result);
  const {id,status,durationMs,executedThisRun,actualPassedThisRun}=result;
  progressById.set(id,{id,status,durationMs,executedThisRun,actualPassedThisRun,...(status==='NOT_RUN_DISK_SPACE'?{reason:result.reason}:{receiptPath:`cases/${id}/result.json`})});
  options.onProgress?.({id:result.id,phase:'complete',status:result.status,durationMs:result.durationMs??0});
  if(result.status==='NOT_RUN_BUDGET'||result.status==='NOT_RUN_DISK_SPACE')budgetCheckpointPending=true;
  else{checkpoint();budgetCheckpointPending=false;}
 };
 // The original parent owns its baseline. Preserve other order and return original selection order.
 for(const adapter of orderDeckyOwnedAfterParent(adapters,ownedPair)){
  if(diskStop){if(!byId.has(adapter.id))complete(diskSpaceNotRun(adapter,diskStop));continue;}
  if(pair&&adapter.id===BASELINE_ID){checkpoint();continue;}
  try{
  if(adapter===ownedPair?.owned&&(!options.remainingMs||!budgetReason(options.remainingMs()))){
   const skipped=deckyOwnedParentNotRun(adapter,adapters,[byId.get(ownedPair.parent.id)].filter(Boolean));
   if(skipped){
    const {caseDir:evidenceDir}=createCaseDirectory(options.runDir,adapter.id);
    const result={...skipped,domain:adapter.domain,scope:adapter.scope,source:adapter.path,evidenceDir};
    fs.writeFileSync(path.join(evidenceDir,'result.json'),JSON.stringify(result),{flag:'wx'});
    complete(result);continue;
   }
  }
  options.onProgress?.({id:adapter.id,phase:'start'});
  const executionOptions=deckyOwnedExecutionOptions(adapter,adapters,options);
  const result=await executeAdapter(adapter,executionOptions);complete(result);
  if(pair&&adapter.id===PERSISTENT_PARENT_ID)complete(await referenceParentBaseline(pair.baseline,result,options,runStartedAt));
  }catch(error){
   if(!isEvidenceSpaceError(error))throw error;
   diskStop=error;
   if(!byId.has(adapter.id))complete(diskSpaceNotRun(adapter,error));
   if(pair&&!byId.has(BASELINE_ID))complete(diskSpaceNotRun(pair.baseline,error));
  }
 }
 if(budgetCheckpointPending)checkpoint();
 return adapters.map(adapter=>byId.get(adapter.id));
}

/** Compare equivalent tests only; different profile/source/scope is not a performance regression proof. */
export function compareRuns(before, after) {
  if (!Array.isArray(before.results) || !Array.isArray(after.results) || before.results.length === 0 || after.results.length === 0) throw new Error('COMPARISON_RUN_EVIDENCE_REQUIRED');
  const comparableStatuses = ['PASS','FAIL','TIMEOUT'];
  const nonExecutionStatuses = ['BLOCKED','NOT_RUN','NOT_RUN_BUDGET','NOT_RUN_DISK_SPACE','NOT_RUN_PARENT','SHARED_REFERENCE'];
  for (const run of [before, after]) {
    const ids = new Set();
    for (const item of run.results) {
      if (!item.id || ids.has(item.id) || ![...comparableStatuses,...nonExecutionStatuses].includes(item.status)) throw new Error('COMPARISON_RESULT_INVALID');
      ids.add(item.id);
    }
  }
  const byId = new Map((before.results ?? []).map(item => [item.id, item]));
  const differences = (after.results ?? []).map(current => {
    const previous = byId.get(current.id);
    byId.delete(current.id);
    const equivalent = Boolean(previous && previous.scope === current.scope && previous.source === current.source &&
      comparableStatuses.includes(previous.status) && comparableStatuses.includes(current.status) &&
      previous.executedThisRun !== false && current.executedThisRun !== false);
    return {
      id: current.id, previousStatus: previous?.status ?? 'NOT_RUN', currentStatus: current.status,
      ...(previous?.status==='BLOCKED'?{previousBlockReason:previous.reason??null}:{}),
      ...(current.status==='BLOCKED'?{currentBlockReason:current.reason??null}:{}),
      comparableCase: equivalent, scopeGap: !equivalent, regressed: equivalent && previous.status === 'PASS' && current.status !== 'PASS',
      recovered: equivalent && previous.status !== 'PASS' && current.status === 'PASS',
      sourceChanged: Boolean(previous && JSON.stringify(previous.sourceInputs) !== JSON.stringify(current.sourceInputs)),
      previousEvidence: previous?.evidenceDir ?? null, currentEvidence: current.evidenceDir,
      // Timings are diagnostic, never CPU/power evidence.
      durationDeltaMs: equivalent && Number.isFinite(previous.durationMs) && Number.isFinite(current.durationMs) ? current.durationMs - previous.durationMs : null,
    };
  });
  for (const previous of byId.values()) differences.push({ id: previous.id, previousStatus: previous.status, currentStatus: 'NOT_RUN', comparableCase: false, regressed: false, missingFromCandidate: true, scopeGap: true });
  return { schemaVersion: 1, kind: 'test-result-diff', baselineRunId: before.runId ?? null, candidateRunId: after.runId ?? null, differences, regressions: differences.filter(item => item.regressed).length, scopeGaps: differences.filter(item => item.scopeGap).length, comparisonComplete: differences.every(item => item.comparableCase), performanceImprovementProven: false };
}

export function evidenceParent(requested) {
  if (process.env.GITHUB_ACTIONS === 'true' && process.env.YMCC_RELEASE_HOSTED_ENVIRONMENT === '1') {
    hostedReleaseProfile();
    const core = simulationCorePath();
    const parent = path.resolve(requested ?? path.join(core, 'Evidence', 'GlobalSimulator'));
    const relative = path.relative(core, parent);
    if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
      throw Error('Hosted simulator evidence must be inside the declared core');
    }
    for (let dir = parent;; dir = path.dirname(dir)) {
      const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
      if (stat && (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(dir, fs.realpathSync.native(dir)))) {
        throw Error('Hosted simulator evidence must use ordinary directories');
      }
      if (!path.relative(core, dir)) break;
    }
    return parent;
  }
  const managed=process.env.YMCC_SIM_MANAGED_RUN;
  const parent=displayOwnerDirectory(requested ?? managed ?? defaultEvidenceRoot());
  if(managed){
    const relative=path.relative(managed,parent);
    if(path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep))throw Error('FIXTURE_STORAGE_OUTPUT_ESCAPE');
  }
  return parent;
}

export function requireEvidenceFreeSpace(output) {
  let existing = output;
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) throw Object.assign(Error('BUDGET_EVIDENCE_VOLUME_UNAVAILABLE'), {code:'BUDGET_EVIDENCE_VOLUME_UNAVAILABLE'});
    existing = parent;
  }
  let volume;
  try { volume = fs.statfsSync(existing, { bigint: true }); }
  catch (cause) { throw Object.assign(Error(`BUDGET_EVIDENCE_VOLUME_UNAVAILABLE: ${cause.message}`, {cause}), {code:'BUDGET_EVIDENCE_VOLUME_UNAVAILABLE'}); }
  const { bavail, bsize } = volume;
  const available = bavail * bsize;
  if (bsize <= 0n || available < MIN_RUN_FREE_BYTES) {
    throw Object.assign(Error(`BUDGET_INSUFFICIENT_DISK_SPACE: availableBytes=${available}, minimumBytes=${MIN_RUN_FREE_BYTES}`), {code:'BUDGET_INSUFFICIENT_DISK_SPACE'});
  }
}

export const isEvidenceSpaceError = error => ['BUDGET_INSUFFICIENT_DISK_SPACE','BUDGET_EVIDENCE_VOLUME_UNAVAILABLE'].includes(error?.code);
export const diskSpaceNotRun = (adapter,error) => ({id:adapter.id,domain:adapter.domain,scope:adapter.scope,source:adapter.path,
  status:'NOT_RUN_DISK_SPACE',reason:error.code,detail:error.message,attemptedThisRun:false,executedThisRun:false,actualPassedThisRun:false,durationMs:0});

export function makeRunDirectory(parent) {
  parent = evidenceParent(parent);
  requireEvidenceFreeSpace(parent);
  fs.mkdirSync(parent, { recursive: true });
  evidenceParent(parent);
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomUUID().slice(0, 8)}`;
  const runDir = path.join(parent, runId);
  fs.mkdirSync(runDir);
  return { runId, runDir };
}
export function defaultEvidenceRoot() {
  return path.resolve('G:/YeManCC-Work/Testing/YMCC/Evidence/GlobalSimulator');
}
/** A review queue is not a coverage receipt. Whole-file associations cannot close behavioral gaps. */
export function makeCoverageWorkItems(catalog, results = []) {
  const items = new Map();
  for (const surface of catalog.surfaces ?? []) {
    const key = `${surface.domain}:${surface.path}`;
    if (!items.has(key)) items.set(key, {
      id: `coverage-${hash(key).slice(0, 16)}`, domain: surface.domain, path: surface.path,
      firstLine: surface.line, surfaceCount: 0, uncovered: 0, dynamic: 0, sourceContractOnly: 0,
      adapterIds: new Set(), operations: new Set(), state: 'NEEDS_BEHAVIOR_REVIEW',
    });
    const item = items.get(key);
    item.surfaceCount++;
    if (surface.coverage === 'NOT_COVERED') item.uncovered++;
    if (surface.dynamic) item.dynamic++;
    if (surface.evidenceScopes?.length && surface.evidenceScopes.every(scope => scope === 'source-contract')) item.sourceContractOnly++;
    surface.adapterIds?.forEach(id => item.adapterIds.add(id));
    if (surface.operation && item.operations.size < 12) item.operations.add(surface.operation);
  }
  const list = [...items.values()].map(item => ({ ...item,
    adapterIds: [...item.adapterIds].sort(), operations: [...item.operations],
    failedAdapterIds: results.filter(result => item.adapterIds.has(result.id) && ['FAIL','TIMEOUT'].includes(result.status)).map(result => result.id),
    pendingAdapterIds: results.filter(result => item.adapterIds.has(result.id) && !['PASS','FAIL','TIMEOUT','SHARED_REFERENCE'].includes(result.status)).map(result => result.id),
    referencedAdapterIds: results.filter(result => item.adapterIds.has(result.id) && result.status === 'SHARED_REFERENCE').map(result => result.id),
    reviewPriority: item.domain === 'unclassified' ? 1 : item.dynamic ? 2 : item.uncovered ? 3 : item.sourceContractOnly ? 4 : 5,
    nextAction: item.domain === 'unclassified' ? 'Classify actual capability before claiming coverage.' : item.uncovered ? 'Review existing tests, bind or implement real behavior assertions for the named source.' : item.sourceContractOnly ? 'Add runtime behavior checks; static wiring cannot establish behavior.' : 'Review which operations and branches the associated passing tests actually exercise.',
    nativeBoundaryReviewRequired: /^(capabilities|native|InputHost|FanLab)\//.test(item.path),
  }));
  return { schemaVersion: 1, kind: 'implementation-review-queue-not-test-results',
    fullBehaviorAcceptanceProven: false,
    items: list.sort((a,b) => (a.failedAdapterIds.length ? 0 : a.reviewPriority) - (b.failedAdapterIds.length ? 0 : b.reviewPriority) || b.uncovered - a.uncovered || a.path.localeCompare(b.path)),
  };
}
