import {auditLifecycleAcceptance,applyLifecycleVerdict,readLifecycleExecutionReceipts} from './capability-lifecycle/index.mjs';
import {parseCapabilities, assertCapabilityMode, selectCapabilities} from './capability-lifecycle/select-capabilities.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { configureCandidateAdapters, validateCommonHidSelection } from './candidate-options.mjs';
import { sourcePath, sha256File, executeAdapter, runAdapters, validateAdapters, verdictFor, compareRuns, makeRunDirectory, defaultEvidenceRoot, makeCoverageWorkItems } from './runner.mjs';
import { simulationCorePath } from './release-host-environment.mjs';

function isCandidateFile(file) {
  try { return fs.statSync(file).isFile(); } catch { return false; }
}

function catalogCoreBlocked(runDir, options, resolveCore = simulationCorePath) {
  // Decky adapters resolve this same core during module evaluation.
  try { resolveCore(); return false; }
  catch (error) {
    const environment = { schemaVersion: 1, status: 'BLOCKED', reason: 'SIMULATION_CORE_INVALID',
      detail: error.message, noTestsExecuted: true, requestedTests: options.tests, fullProductAcceptance: false };
    fs.writeFileSync(path.join(runDir, 'environment-blocked.json'), JSON.stringify(environment, null, 2));
    console.log('YMCC_SIM_ENVIRONMENT_BLOCKED ' + JSON.stringify(environment));
    return true;
  }
}

const deckyPlanPayloads = ['PowerControl/decky/LICENSE.decky-loader', 'PowerControl/decky/PluginLoader_noconsole.exe'];

export function planAdapter(item, { mode, payloadRoot }, repoRoot) {
  const reason = item.blockedReason || (item.kind === 'powershell' && item.scope === 'host-mock' && !payloadRoot
    ? 'EXPLICIT_CURRENT_HOST_PAYLOAD_REQUIRED' : null);
  if (!reason && item.id === 'fan.parent-exit-contract' && payloadRoot) {
    const missing = (item.artifactInputs ?? []).filter(file => !isCandidateFile(file));
    if (missing.length) return { ...item, blockedReason: 'EXPLICIT_CANDIDATE_ARTIFACT_MISSING', missingCandidateArtifacts: missing, runnableHere: false };
  }
  if (!reason && mode === 'plan' && item.id === 'plugins.decky-persistent-lifecycle') {
    // These two declared payloads can be absent from a source-only snapshot.
    const missingRequiredInputs = deckyPlanPayloads.filter(file => item.evidenceInputs.includes(file)).filter(file => {
      try { return !isCandidateFile(sourcePath(repoRoot, file)); } catch { return true; }
    });
    if (missingRequiredInputs.length) return { ...item, blockedReason: 'REQUIRED_INPUT_MISSING', missingRequiredInputs, runnableHere: false };
  }
  return { ...item, ...(reason ? { blockedReason: reason } : {}), runnableHere: !reason };
}

export function missingCatalogTools(resolve=specifier=>import.meta.resolve(specifier)){
  const missing=[];
  for(const specifier of ['typescript','vue/compiler-sfc']){
    try{resolve(specifier);}catch(error){if(error.code==='ERR_MODULE_NOT_FOUND'||error.code==='MODULE_NOT_FOUND')missing.push(specifier);else throw error;}
  }
  return missing;
}

export function parseArgs(args) {
  const options = { mode: 'inventory', profile: 'desktop', domains: [], tests: [], receipts: [], requireAll: false };
  const allowed = new Set(['mode','profile','domain','test','capability','out-dir','payload-root','powershell','log-path','baseline','candidate','log-root','archive','python','receipt','complete-host-contract','runtime-root','shared-runtime-root','lighting-payload-root','expected-helper-sha256','hc-profile','hc-version','legacy-host-root','fan-tool-load-plan','fan-tool-load-plan-sha256','monitor-field-log-input','common-hid-runtime-case','MainFile','HeaderRoot']);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if(arg==='--frozen-controller-joint'){if(options.frozenControllerJoint)throw Error('DUPLICATE_ARGUMENT:frozen-controller-joint');options.frozenControllerJoint=true;continue;}
    if(arg==='--joint-triage'){if(options.jointTriage)throw Error('DUPLICATE_ARGUMENT:joint-triage');options.jointTriage=true;continue;}
    if(arg==='--single-case'){if(options.singleCase)throw Error('DUPLICATE_ARGUMENT:single-case');options.singleCase=true;continue;}
    if(arg==='--common-hid-runtime-only'){if(options.commonHidRuntimeOnly)throw Error('DUPLICATE_ARGUMENT:common-hid-runtime-only');options.commonHidRuntimeOnly=true;continue;}
    if (arg === '--require-all') { options.requireAll = true; continue; }
    if (arg === '--audit-registered') { if(options.auditRegistered)throw Error('DUPLICATE_ARGUMENT:audit-registered');options.auditRegistered=true;continue; }
    if (arg === '--help') { options.help = true; continue; }
    if (!arg.startsWith('--') || !allowed.has(arg.slice(2)) || !args[i + 1] || args[i + 1].startsWith('--')) throw new Error(`INVALID_ARGUMENT:${arg}`);
    const value = args[++i], name = arg.slice(2);
    if (name === 'capability') options.capabilities = parseCapabilities([...(options.capabilities ?? []), value]);
    else if (name === 'domain') options.domains.push(...value.split(',').filter(Boolean));
    else if (name === 'receipt') options.receipts.push(value);
    else if (name === 'test') options.tests.push(...value.split(',').filter(Boolean));
    else {
      const key = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (options._seen?.has(key)) throw new Error(`DUPLICATE_ARGUMENT:${name}`);
      options._seen ??= new Set(); options._seen.add(key); options[key] = value;
    }
  }
  if (!['inventory','plan','run','replay','compare','corpus','replay-plan','log-check','signal-check','audit'].includes(options.mode)) throw new Error('INVALID_MODE');
  if (!['desktop','full','sleep'].includes(options.profile)) throw new Error('INVALID_PROFILE');
  if(options.auditRegistered&&options.mode!=='audit')throw Error('AUDIT_REGISTERED_REQUIRES_AUDIT_MODE');
  if (options.monitorFieldLogInput && !['log-check','replay-plan'].includes(options.mode)) throw Error('MONITOR_FIELD_INPUT_REQUIRES_LOG_MODE');
  if (options.capabilities) assertCapabilityMode(options.mode);
  if(options.frozenControllerJoint && (!['plan','run'].includes(options.mode) || options.profile!=='desktop' ||
    options.capabilities || options.domains.length || options.commonHidRuntimeOnly || !options.outDir ||
    !options.tests.includes('controller.coordinator-lifecycle') || new Set(options.tests).size!==options.tests.length))throw Error('FROZEN_CONTROLLER_JOINT_REQUIRES_EXPLICIT_DESKTOP_SELECTION');
  if(options.jointTriage&&(!options.frozenControllerJoint||options.requireAll||![...deckyJointPair].every(id=>options.tests.includes(id))))
    throw Error('JOINT_TRIAGE_REQUIRES_FROZEN_DECKY_PAIR_WITHOUT_REQUIRE_ALL');
  if(options.singleCase&&(options.mode!=='run'||options.profile!=='desktop'||options.tests.length!==1||options.requireAll||options.frozenControllerJoint||
    options.capabilities||options.domains.length||options.commonHidRuntimeOnly||options.receipts.length))throw Error('SINGLE_CASE_REQUIRES_EXACT_DESKTOP_RUN');
  validateCommonHidSelection(options);
  delete options._seen;
  return options;
}
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const trustedCliRoot=path.resolve(import.meta.dirname,'../../..');
function sameRepo(a,b){return path.relative(a,b)==='';}
const parentCore=path.resolve(trustedCliRoot,'../../../Testing/YMCC');
const deckyJointPair=new Set(['plugins.decky-persistent-lifecycle','plugins.decky-owned-runtime-lifecycle']);
function ownedEvidenceChild(root,file){
  const relative=path.relative(root,file);
  return relative!==''&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith('..'+path.sep);
}
export function frozenJointEvidencePlan({selected,runDir,localCore}){
  if(!ownedEvidenceChild(path.join(parentCore,'Evidence'),runDir))throw Error('FROZEN_CONTROLLER_JOINT_REQUIRES_CORE_EVIDENCE');
  const decky=selected.filter(row=>deckyJointPair.has(row.id));
  if(decky.length!==0&&decky.length!==deckyJointPair.size)throw Error('FROZEN_CONTROLLER_JOINT_REQUIRES_DECKY_PAIR');
  if(!decky.length)return {main:runDir};
  if(!ownedEvidenceChild(path.join(parentCore,'Workspace'),localCore))throw Error('FROZEN_CONTROLLER_JOINT_REQUIRES_LOCAL_CORE');
  return {main:runDir,decky:path.join(localCore,'Evidence',path.basename(runDir))};
}
async function frozenJointContext(repoRoot){
  if(!sameRepo(repoRoot,trustedCliRoot))throw Error('FROZEN_CONTROLLER_JOINT_REQUIRES_TRUSTED_CLI');
  const {configuredCurrent29Lifecycle,getControllerCoordinatorLifecycleAdapters}=await import('./controller-coordinator-lifecycle/adapter.mjs');
  const registration=configuredCurrent29Lifecycle();
  if(!registration?.manifestSha)throw Error('FROZEN_CONTROLLER_JOINT_REQUIRES_EXPLICIT_FROZEN_DECLARATION');
  const [controller]=getControllerCoordinatorLifecycleAdapters();
  if(controller.blockedReason||controller.args[2]!=='--frozen29-preparations'||controller.args[3]!==registration.input.path||
    controller.args[5]!==registration.input.sha256||controller.args[7]!==registration.manifestSha)throw Error('FROZEN_CONTROLLER_JOINT_DECLARATION_CHANGED');
  const {verifyCapturedSourceSnapshotParallel}=await import('./source-snapshot.mjs');
  const manifestFile=path.join(registration.source,'.ymcc-source-snapshot','manifest.json');
  const verify=async()=>{
    const proof=await verifyCapturedSourceSnapshotParallel({repoRoot:trustedCliRoot,manifestFile,expectedManifestSha256:registration.manifestSha});
    if(proof.status!=='FROZEN_SOURCE_VERIFIED'||proof.creationStatus!=='PASS'||proof.snapshotIntegrityVerified!==true||
      !sameRepo(proof.snapshotRoot,registration.source))throw Error('FROZEN_CONTROLLER_JOINT_CAPTURE_CHANGED');
    return {manifestFile,manifestSha256:proof.manifestSha256,verifiedFiles:proof.copyVerifiedFiles};
  };
  return {controller,registration,verify,sourceBefore:await verify()};
}
export async function runFrozenJointAdapters(selected, options, joint, evidence, {execute=executeAdapter,run=runAdapters}={}){
  const controller=selected.find(row=>row.id===joint.controller.id);
  if(!controller||JSON.stringify(controller)!==JSON.stringify(joint.controller))throw Error('FROZEN_CONTROLLER_JOINT_EXECUTION_ROUTE_CHANGED');
  const decky=selected.filter(row=>deckyJointPair.has(row.id)), remaining=selected.filter(row=>row!==controller&&!deckyJointPair.has(row.id));
  if(evidence.decky){
    const parent=path.dirname(evidence.decky);
    if(!sameRepo(fs.realpathSync.native(parent),parent))throw Error('FROZEN_CONTROLLER_JOINT_DECKY_EVIDENCE_REDIRECTED');
    if(!options.jointTriage)fs.mkdirSync(evidence.decky);
  }
  options.onProgress({id:controller.id,phase:'start'});
  const handoff=await execute(controller,{...options,repoRoot:trustedCliRoot,
    env:{...process.env,YMCC_SIM_CORE_ROOT:parentCore}});
  options.onProgress({id:controller.id,phase:'complete',status:handoff.status,durationMs:handoff.durationMs??0});
  const results=await run(remaining,options);
  const cause=options.jointTriage&&[handoff,...results].find(row=>row.status==='FAIL'||row.status==='TIMEOUT');
  // Both original Decky registrations see the same case parent and receipt epoch.
  if(evidence.decky&&options.jointTriage&&!cause)fs.mkdirSync(evidence.decky);
  const deckyResults=cause?decky.map(row=>({id:row.id,domain:row.domain,scope:row.scope,source:row.path,
    status:'NOT_RUN',reason:'JOINT_TRIAGE_PRIOR_NONPASS',stoppedAfter:{id:cause.id,status:cause.status},executedThisRun:false,actualPassedThisRun:false,durationMs:0})):
    decky.length?await run(decky,{...options,runDir:evidence.decky}):[];
  if(cause)for(const row of deckyResults)options.onProgress({id:row.id,phase:'complete',status:row.status,durationMs:0});
  const byId=new Map([[handoff.id,handoff],...[...results,...deckyResults].map(result=>[result.id,result])]);
  return selected.map(row=>byId.get(row.id));
}
const tableCell = text => String(text ?? '').replaceAll('|', '\\|').replace(/[\r\n]/g, ' ');
const notRun = row => ['NOT_RUN','NOT_RUN_BUDGET','NOT_RUN_PARENT'].includes(row.status);
const actualPass = row => row.status === 'PASS' && row.executedThisRun !== false && row.actualPassedThisRun !== false;
export function applyJointTriageVerdict(verdict, jointTriage) {
  return jointTriage && verdict.exitCode === 0 ? {status:'JOINT_TRIAGE_ONLY_NOT_ACCEPTANCE',exitCode:10} : verdict;
}
export function writeReport(run, outDir) {
  const results = run.results ?? [];
  const singleCase = run.coverageInventoryStatus === 'NOT_RUN_EXPLICIT_SINGLE_CASE';
  const surfaces = run.catalog?.surfaces ?? [];
  const missing = surfaces.filter(item => item.coverage === 'NOT_COVERED');
  const lines = [
    '# YMCC 全局模拟测试', '',
    `运行标识：${run.runId} · ${run.mode} / ${run.profile}`, '',
    `本轮结论：**${run.verdict.status}**。记录 ${results.length} 项，${results.filter(actualPass).length} 项本轮通过，${results.filter(notRun).length} 项未运行。`, '',
    '本报告分别记录执行结果、源码入口关联和实机验收；注册了测试不表示该文件的每个分支或原生接口已经验证。', '',
    singleCase ? '未执行全局源码覆盖与能力归属盘点；本轮结论仅适用于指定测试。' : `自动发现 ${surfaces.length} 个功能入口，其中 ${missing.length} 个尚未关联测试。当前通过仅适用于报告内实际执行的测试范围。`, '',
    '## 各功能结果', '',
    '| 功能 | 结果数 | 本轮通过 | 失败/超时 | 阻塞 | 未运行 | 入口未关联测试 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  const domains = new Set([...surfaces.map(item => item.domain), ...results.map(item => item.domain)]);
  for (const domain of [...domains].sort()) {
    const list = results.filter(item => item.domain === domain);
    lines.push(`| ${tableCell(domain)} | ${list.length} | ${list.filter(actualPass).length} | ${list.filter(item => ['FAIL','TIMEOUT'].includes(item.status)).length} | ${list.filter(item => item.status === 'BLOCKED').length} | ${list.filter(notRun).length} | ${singleCase ? '未盘点' : missing.filter(item => item.domain === domain).length} |`);
  }
  lines.push('', '## 测试结果', '', '| 测试 | 类型 | 结果 | 证据或原因 |', '| --- | --- | --- | --- |');
  for (const result of results) {
    const detail = result.stoppedAfter ? `${result.reason}: ${result.stoppedAfter.id} (${result.stoppedAfter.status})` : result.evidenceDir ?? result.reason;
    lines.push(`| ${tableCell(result.id)} | ${tableCell(result.scope)} | ${tableCell(result.status)} | ${tableCell(detail)} |`);
  }
  if(run.lifecycleAcceptance)lines.push('', '## 退出销毁与持续类恢复', '',
    '生命周期验收：'+run.lifecycleAcceptance.status+'；已声明功能 '+run.lifecycleAcceptance.summary.declaredFeatures+'，通过 '+run.lifecycleAcceptance.summary.passed+'，未判定的测试入口 '+run.lifecycleAcceptance.summary.unclassifiedAdapters+'。',
    '退出须证明自有资源清零、挂起关闭可有界销毁、晚到回调不能复活；持续类须证明睡眠和暂时故障后当前代次健康，显式关闭及重试上限优先。缺失分类或运行证据不代表通过，详见 lifecycle-acceptance.json。');
  lines.push('', '## 范围与限制', '',
    '- behavioral-mock：执行真实产品逻辑，外部依赖由已有测试夹具替代。',
    '- source-contract：检查源码或接口约定；不算运行行为验收。',
    '- host-mock：仅自建风扇 Host 模拟；不代表 EC/OEM、风扇转速或真实睡眠。',
    '- 本入口不执行真实系统睡眠、不写硬件、不操控安装版或其他用户程序。已有专用应用测试需单独绑定身份运行。',
    ...(singleCase ? [] : ['- 未关联测试的入口完整列在 catalog.json；新增入口也会进入清单。未知归类和动态调用保留为待核对。',
      '- coverage-work-items.json 按功能与源码文件生成后续执行队列，保留失败、动态入口、静态检查和行为审查缺口。']),
    '- 本轮不证明整机所有功能已通过，不证明 CPU 或功耗改善。',
    '- full 或 require-all 模式下覆盖缺口会使总结果为 INCOMPLETE_COVERAGE，不能作为全功能验收放行。',
    '', '## 后续执行', '',
    singleCase ? '优先处理 result.json 中 FAIL / TIMEOUT / BLOCKED。全局覆盖请另行盘点。' : '优先处理 result.json 中 FAIL / TIMEOUT / BLOCKED，再处理 catalog.json 的 NOT_COVERED。修改后重跑相关测试，并用 compare 模式保留修复前后的差异。',
  );
  fs.writeFileSync(path.join(outDir, 'report.md'), lines.join('\n'));
}

export async function main(args = process.argv.slice(2), { repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..'), dispatchDeadlineEpochMs } = {}) {
  const entryStarted = performance.now();
  const options = parseArgs(args);
  if (options.help) {
    console.log('Scoped regression: --mode run --test ID --single-case runs one desktop test without global inventory. Incompatible with full acceptance.');
    console.log('Frozen joint diagnostics: --joint-triage requires an explicit Decky pair and cannot be used with --require-all.');
    console.log('YMCC global simulator: --mode inventory|plan|run|replay|compare|corpus|replay-plan|log-check|signal-check|audit --profile desktop|full|sleep [--domain fan,input] [--test id] [--capability fan,motion (repeatable; inventory/plan/run only)] [--out-dir PATH] [--frozen-controller-joint] [--payload-root CURRENT_HOST_DIRECTORY] [--runtime-root DIR --shared-runtime-root DIR] [--lighting-payload-root DIR --expected-helper-sha256 REVIEWED_SHA256] [--hc-profile PROFILE_NAME --hc-version LABEL] [--legacy-host-root PINNED_OLD_HOST_DIRECTORY] [--powershell PWSH] [--log-path FILE] [--baseline result.json --candidate result.json] [--log-root DIR --archive ZIP --python PYTHON] [--monitor-field-log-input BOUNDED_INLINE_JSON (log-check/replay-plan only)] [--receipt RUN_RESULT_JSON (repeatable)] [--audit-registered] [--require-all]');
    return 0;
  }
  const { runId, runDir } = makeRunDirectory(options.outDir ? path.resolve(options.outDir) : defaultEvidenceRoot());
  console.log(`YMCC_SIM_RUN ${runId}\nEVIDENCE ${runDir}`);
  const joint=options.frozenControllerJoint?await frozenJointContext(repoRoot):null;
  if(joint)repoRoot=joint.registration.source;
  const frozenImport=relative=>import(pathToFileURL(sourcePath(repoRoot,'tools/ymcc_sim/global/'+relative)).href);
  if (options.mode === 'audit') {
    if(!options.receipts.length)throw new Error('AUDIT_REQUIRES_RECEIPTS');
    if (catalogCoreBlocked(runDir, options)) return 10;
    const {auditReceipts,auditRegisteredScope}=await import('./receipt-audit.mjs');
    let report=auditReceipts(options.receipts,{repoRoot});
    if(options.auditRegistered||options.requireAll||options.profile==='full'){
      const [normal,sleep,extra]=await Promise.all([import('./adapters.mjs'),import('./sleep.mjs'),import('./extra-adapters.mjs')]);
      // Missing cases need registration identities, not unrelated tool scans.
      // A supplied/selected case and every declared lifecycle capability still
      // use their actual descriptor factory and the original validation.
      configureCandidateAdapters([],options);
      const auditReceiptIds=report.cases.map(row=>row.id);
      const selectedIds=options.tests.length?[...new Set([...options.tests,...auditReceiptIds])]:undefined;
      const rows=[...normal.getAdapters(repoRoot,{selectedIds}),...sleep.getSleepAdapters(repoRoot,{selectedIds}),...extra.getExtraAdapters(repoRoot,{selectedIds,auditReceiptIds})];
      const registered=rows.map(row=>row.registrationIdentityOnly?row:validateAdapters(configureCandidateAdapters([row],options),repoRoot)[0]);
      report=auditRegisteredScope(report,registered,{profile:options.profile,domains:options.domains,tests:options.tests});
      const lifecycleSelected=registered.filter(item=>item.profiles.includes(options.profile)&&(!options.domains.length||options.domains.includes(item.domain))&&(!options.tests.length||options.tests.includes(item.id)));
      const preciseSourceAudit=options.tests.length>0&&lifecycleSelected.length>0&&lifecycleSelected.every(item=>item.scope==='source-contract'&&item.lifecycleContract===undefined);
      report.lifecycleAcceptance=auditLifecycleAcceptance({repoRoot,adapters:lifecycleSelected,results:report.status==='CURRENT_RECEIPTS_VALID'?readLifecycleExecutionReceipts(options.receipts):[],requireAll:options.requireAll||!options.tests.length||!preciseSourceAudit});
      if(preciseSourceAudit){
        report.lifecycleAcceptance.meaning+=' Exact source-contract receipt scope only; lifecycle behavior is unverified.';
        report.diagnostics.push({code:'EXPLICIT_SOURCE_CONTRACT_LIFECYCLE_UNVERIFIED'});
      }
      if(options.requireAll&&report.status==='CURRENT_RECEIPTS_VALID'){
        report.status='INCOMPLETE_ACCEPTANCE';report.diagnostics.push({code:'AUDIT_DOES_NOT_EXECUTE_MISSING_TESTS'});
      }else if(report.status==='CURRENT_RECEIPTS_VALID'&&!preciseSourceAudit&&report.lifecycleAcceptance.status!=='PASS')report.status=report.lifecycleAcceptance.status==='FAIL'?'FAIL':'INCOMPLETE_LIFECYCLE_ACCEPTANCE';
    }else{
      // Receipt-only compatibility is limited to unclassified legacy scopes;
      // declared capabilities may never bypass their lifecycle contract.
      const {getExtraAdapters}=await import('./extra-adapters.mjs');
      const ids=report.cases.map(row=>row.id),declared=getExtraAdapters(repoRoot,{selectedIds:ids,auditReceiptIds:ids}).filter(row=>row.lifecycleContract!==undefined);
      if(declared.length){report.lifecycleAcceptance=auditLifecycleAcceptance({repoRoot,adapters:declared,results:report.status==='CURRENT_RECEIPTS_VALID'?readLifecycleExecutionReceipts(options.receipts):[],requireAll:true});if(report.status==='CURRENT_RECEIPTS_VALID'&&report.lifecycleAcceptance.status!=='PASS')report.status=report.lifecycleAcceptance.status==='FAIL'?'FAIL':'INCOMPLETE_LIFECYCLE_ACCEPTANCE';}
    }
    fs.writeFileSync(path.join(runDir,'receipt-audit.json'),JSON.stringify(report,null,2));
    console.log(`RECEIPT_AUDIT ${report.status}; current=${report.summary?.currentPass??0}; rerun=${report.needsRerun?.length??0}\nRESULT ${path.join(runDir,'receipt-audit.json')}`);
    return report.status==='CURRENT_RECEIPTS_VALID'?0:report.status==='FAIL'?2:10;
  }
  if (options.mode === 'compare') {
    if (!options.baseline || !options.candidate) throw new Error('COMPARE_REQUIRES_BASELINE_AND_CANDIDATE');
    const difference = compareRuns(readJson(options.baseline), readJson(options.candidate));
    difference.inputs = [options.baseline, options.candidate].map(file => ({ path: path.resolve(file), sha256: sha256File(file) }));
    fs.writeFileSync(path.join(runDir, 'diff.json'), JSON.stringify(difference, null, 2));
    console.log(`DIFF regressions=${difference.regressions} notRerun=${difference.scopeGaps} complete=${difference.comparisonComplete}`);
    return difference.regressions ? 2 : !difference.comparisonComplete ? 10 : 0;
  }
  if (options.mode === 'corpus' || options.mode === 'replay-plan') {
    const { indexLogCorpus, buildLogReplayPlan } = await import('./log-corpus.mjs');
    if (options.mode === 'corpus' && !options.logRoot) throw new Error('CORPUS_REQUIRES_LOG_ROOT');
    if (options.mode === 'replay-plan' && !options.archive) throw new Error('REPLAY_PLAN_REQUIRES_ARCHIVE');
    const evidence = options.mode === 'corpus'
      ? await indexLogCorpus(path.resolve(options.logRoot), { pythonPath: options.python })
      : await buildLogReplayPlan(path.resolve(options.archive), { pythonPath: options.python, domains: options.domains });
    if (options.monitorFieldLogInput) {
      const {readMonitorFieldLogFeedback} = await import('./monitor-notice-lifecycle/field-log-feedback.mjs');
      evidence.monitorFieldLogFeedback = readMonitorFieldLogFeedback({inputPath: options.monitorFieldLogInput, sourceArchive: evidence.sourceArchive});
      fs.writeFileSync(path.join(runDir, 'monitor-field-feedback.json'), JSON.stringify(evidence.monitorFieldLogFeedback, null, 2));
      if (['REJECTED','DIFFERENCE'].includes(evidence.monitorFieldLogFeedback.status)) evidence.status = 'FAIL';
    }
    fs.writeFileSync(path.join(runDir, options.mode === 'corpus' ? 'log-corpus.json' : 'log-replay-plan.json'), JSON.stringify(evidence, null, 2));
    console.log(`LOG_EVIDENCE ${evidence.status ?? 'RECORDED'} (no commands or hardware actions executed)`);
    return evidence.status === 'FAIL' ? 2 : options.mode === 'replay-plan' ? 12 : evidence.status === 'INCOMPLETE' || evidence.status === 'BLOCKED' ? 10 : 0;
  }
  if (options.mode === 'signal-check') {
    if (!options.archive) throw new Error('SIGNAL_CHECK_REQUIRES_ARCHIVE');
    const [{ buildLogReplayPlan }, { replaySignals }] = await Promise.all([import('./log-corpus.mjs'), import('./signal-replay.mjs')]);
    const domains = options.domains.length ? options.domains : ['fan', 'input'];
    if (domains.some(domain => !['fan','input','performance'].includes(domain))) throw new Error('INVALID_SIGNAL_DOMAIN');
    const plan = await buildLogReplayPlan(path.resolve(options.archive), {pythonPath:options.python, domains});
    fs.writeFileSync(path.join(runDir,'log-replay-plan.json'), JSON.stringify(plan,null,2));
    const evidence = await replaySignals({repoRoot, plan, domains, workDir:path.join(runDir,'consumer-work')});
    evidence.runId=runId;
    fs.writeFileSync(path.join(runDir,'signal-result.json'), JSON.stringify(evidence,null,2));
    console.log(`SIGNAL_CONSUMPTION ${evidence.status}\nRESULT ${path.join(runDir,'signal-result.json')}`);
    return evidence.status==='PASS' ? 0 : evidence.status==='FAIL' || plan.status==='FAIL' ? 2 : 10;
  }
  if (options.mode === 'replay') {
    const sleep=await import('./sleep.mjs');
    if (!options.logPath) throw new Error('REPLAY_REQUIRES_LOG_PATH');
    const replay = await sleep.replaySleepLog(path.resolve(options.logPath));
    fs.writeFileSync(path.join(runDir, 'sleep-replay.json'), JSON.stringify(replay, null, 2));
    console.log(`SLEEP_REPLAY ${replay.status ?? replay.verdict ?? 'RECORDED'} (observation only; no OS sleep)`);
    return replay.status === 'FAIL' || replay.ok === false ? 2 : replay.status === 'INCOMPLETE' || replay.status === 'NOT_COVERED' ? 10 : 0;
  }
  const missingCatalogDependencies=options.singleCase?[]:missingCatalogTools();
  if(missingCatalogDependencies.length){
    const environment={schemaVersion:1,status:'BLOCKED',reason:'CATALOG_ENVIRONMENT_DEPENDENCIES_MISSING',missingDependencies:missingCatalogDependencies,noTestsExecuted:true,requestedTests:options.tests,fullProductAcceptance:false};
    fs.writeFileSync(path.join(runDir,'environment-blocked.json'),JSON.stringify(environment,null,2));
    console.log('YMCC_SIM_ENVIRONMENT_BLOCKED '+JSON.stringify(environment));return 10;
  }
  const resolveCore=joint?(await frozenImport('release-host-environment.mjs')).simulationCorePath:simulationCorePath;
  if (!options.commonHidRuntimeOnly && catalogCoreBlocked(runDir, options, resolveCore)) return 10;
  const [{ getAdapters }, sleep] = joint
    ? await Promise.all(['adapters.mjs','sleep.mjs'].map(frozenImport))
    : await Promise.all([import('./adapters.mjs'), import('./sleep.mjs')]);
  const selectedIds=!options.capabilities&&options.tests.length&&['run','plan','audit'].includes(options.mode)?options.tests:undefined;
  const identityOnly=['plan','inventory'].includes(options.mode);
  const registered=options.commonHidRuntimeOnly
    ? (await import('./controller-catalog/adapter.mjs')).getControllerCatalogAdapters(repoRoot).filter(adapter=>options.tests.includes(adapter.id))
    : [...getAdapters(repoRoot,{identityOnly,selectedIds}),...sleep.getSleepAdapters(repoRoot,{identityOnly,selectedIds}),...(await (joint?frozenImport('extra-adapters.mjs'):import('./extra-adapters.mjs'))).getExtraAdapters(repoRoot,{selectedIds})];
  if(joint){
    const controllerIndex=registered.findIndex(item=>item.id===joint.controller.id);
    if(controllerIndex===-1)throw Error('FROZEN_CONTROLLER_JOINT_ORIGINAL_REGISTRATION_MISSING');
    registered[controllerIndex]=joint.controller;
  }
  const configure=joint?(await frozenImport('candidate-options.mjs')).configureCandidateAdapters:configureCandidateAdapters;
  const adapters = validateAdapters(configure(registered,options,repoRoot), repoRoot);
  let logPlan = null;
  if (options.mode === 'log-check') {
    if (!options.archive) throw new Error('LOG_CHECK_REQUIRES_ARCHIVE');
    const { buildLogReplayPlan } = await import('./log-corpus.mjs');
    logPlan = await buildLogReplayPlan(path.resolve(options.archive), { pythonPath: options.python, domains: options.domains });
    if (options.monitorFieldLogInput) {
      const {readMonitorFieldLogFeedback} = await import('./monitor-notice-lifecycle/field-log-feedback.mjs');
      logPlan.monitorFieldLogFeedback = readMonitorFieldLogFeedback({inputPath: options.monitorFieldLogInput, sourceArchive: logPlan.sourceArchive});
      fs.writeFileSync(path.join(runDir, 'monitor-field-feedback.json'), JSON.stringify(logPlan.monitorFieldLogFeedback, null, 2));
      if (logPlan.monitorFieldLogFeedback.status === 'REJECTED') logPlan.status = 'FAIL';
    }
    fs.writeFileSync(path.join(runDir, 'log-replay-plan.json'), JSON.stringify(logPlan, null, 2));
    if (logPlan.status === 'FAIL' || logPlan.status === 'BLOCKED') {
      console.log(`LOG_CHECK ${logPlan.status}; no recipes executed`);
      return logPlan.status === 'FAIL' ? 2 : 10;
    }
    // A plan chooses only registered recipes; it cannot inject commands or arbitrary paths.
    options.tests = [...new Set(logPlan.recommendedAdapterIds ?? [])];
    options.profile = 'full';
    options.domains = [];
    if (options.tests.length === 0) {
      fs.writeFileSync(path.join(runDir, 'log-check.json'), JSON.stringify({ status: 'BLOCKED', reason: 'NO_SUPPORTED_REPLAY_RECIPE', eventsObserved: logPlan.events?.length ?? 0, executed: false }, null, 2));
      console.log('LOG_CHECK BLOCKED: no supported replay recipe');
      return 10;
    }
  }
  const unknownDomains = options.domains.filter(domain => !adapters.some(item => item.domain === domain));
  const unknownTests = options.tests.filter(id => !adapters.some(item => item.id === id));
  if (unknownDomains.length || unknownTests.length) throw new Error(`UNKNOWN_SELECTION:${[...unknownDomains,...unknownTests].join(',')}`);
  let capabilitySelection = null;
  if (options.capabilities) {
    try {
      capabilitySelection = selectCapabilities({repoRoot, adapters, capabilities: options.capabilities, mode: options.mode, profile: options.profile, domains: options.domains, tests: options.tests});
    } catch (error) {
      if (error.selection) fs.writeFileSync(path.join(runDir, 'capability-selection.json'), JSON.stringify(error.selection, null, 2));
      throw error;
    }
    fs.writeFileSync(path.join(runDir, 'capability-selection.json'), JSON.stringify(capabilitySelection, null, 2));
  }
  const selected = adapters.filter(item => (!capabilitySelection || capabilitySelection.selectedIds.includes(item.id)) && item.profiles.includes(options.profile) && (!options.domains.length || options.domains.includes(item.domain)) && (!options.tests.length || options.tests.includes(item.id)));
  if(options.singleCase&&selected.length!==1)throw Error('SINGLE_CASE_PROFILE_EXCLUDES_TEST:'+options.tests[0]);
  const jointEvidence=joint?frozenJointEvidencePlan({selected,runDir,localCore:resolveCore()}):null;
  const coverageInventoryStatus=options.singleCase?'NOT_RUN_EXPLICIT_SINGLE_CASE':undefined;
  let catalog=null,ownershipCatalog=null;
  if(!options.singleCase){
    const [{buildCatalog},ownership]=await Promise.all(joint
      ? ['catalog.mjs','capability-lifecycle/ownership-catalog.mjs'].map(frozenImport)
      : [import('./catalog.mjs'),import('./capability-lifecycle/ownership-catalog.mjs')]);
    const sourceCatalog=await buildCatalog({repoRoot,adapters});
    ownershipCatalog=ownership.getOwnershipInventory({repoRoot,adapters});
    catalog={...sourceCatalog,ownershipCatalog};
    fs.writeFileSync(path.join(runDir,'catalog.json'),JSON.stringify(catalog,null,2));
  }
  const planStarted = performance.now();
  const plan = selected.map(item => planAdapter(item, options, repoRoot));
  const frozenControllerJoint=joint?{candidateRoot:repoRoot,controllerFixtureRoot:trustedCliRoot,controllerDeclaration:joint.registration.input,sourceBefore:joint.sourceBefore,evidence:jointEvidence,
    ...(options.jointTriage?{triage:true,deckyPolicy:'NOT_RUN_AFTER_PRIOR_FAIL_OR_TIMEOUT'}:{})}:undefined;
  fs.writeFileSync(path.join(runDir, 'plan.json'), JSON.stringify({ schemaVersion: 1, profile: options.profile, adapters: plan, ownershipCatalog, coverageInventoryStatus, frozenControllerJoint, ...(capabilitySelection ? {capabilitySelection} : {}), noTestsExecuted: true }, null, 2));
  const run = {
    schemaVersion: 1, tool: 'ymcc_sim-global', runId, mode: options.mode, profile: options.profile,
    startedAt: new Date().toISOString(), repoRoot, nodeVersion: process.version,
    plannedTests: selected.length, results: [], catalog, ownershipCatalog, coverageInventoryStatus, frozenControllerJoint,
    ...(capabilitySelection ? {capabilitySelection} : {}),
    candidateInputs: Object.fromEntries(['payloadRoot','completeHostContract','runtimeRoot','sharedRuntimeRoot','lightingPayloadRoot','expectedHelperSha256','hcProfile','hcVersion','legacyHostRoot','fanToolLoadPlan','fanToolLoadPlanSha256'].filter(key => options[key] !== undefined).map(key => [key, options[key]])),
    hostPayload: options.payloadRoot ? { root: path.resolve(options.payloadRoot), binaries: ['YeManFanHost.exe','YeManFanHost.dll','YeManFanBackend.dll','Microsoft.Windows.SDK.NET.dll','WinRT.Runtime.dll'].map(name => { const file = path.join(options.payloadRoot, name); return { name, sha256: isCandidateFile(file) ? sha256File(file) : null }; }) } : null,
    safetyScope: { realSleepPerformed: false, hardwareWritesPerformed: false, installedApplicationMutated: false },
    coverageMeaning: options.singleCase ? 'selected-test-only-global-coverage-not-inventoried' : 'source-entry-association-only-not-complete-behavioral-validation',
    fullProductAcceptance: false,
  };
  const planReady = performance.now();
  let adapterExecutionMs = null;
  if (options.mode === 'run' || options.mode === 'log-check') {
    const rawDeadline=process.env.YMCC_SIM_GLOBAL_DISPATCH_DEADLINE_MS;
    const deadline=dispatchDeadlineEpochMs??(rawDeadline===undefined?null:/^[1-9]\d*$/.test(rawDeadline)?Number(rawDeadline):NaN);
    if(deadline!==null&&(!Number.isSafeInteger(deadline)||deadline<=0))throw Error('GLOBAL_DISPATCH_DEADLINE_INVALID');
    const remainingMs=deadline===null?undefined:()=>deadline-Date.now();
    if(deadline!==null)run.dispatchDeadlineEpochMs=deadline;
    const executionOptions={repoRoot, runDir, powershell: options.powershell ?? 'pwsh.exe', payloadRoot: options.payloadRoot, jointTriage:options.jointTriage===true,
      remainingMs,
      onProgress: item => console.log(item.phase === 'start' ? `RUN ${item.id}` : `${item.status} ${item.id} (${item.durationMs} ms)`),
    };
    const executionStarted = performance.now();
    run.results=await (joint?runFrozenJointAdapters(selected,executionOptions,joint,jointEvidence):runAdapters(selected,executionOptions));
    adapterExecutionMs = performance.now() - executionStarted;
    if(joint){
      try{if(remainingMs&&remainingMs()<=0)throw Error('NOT_RUN_BUDGET');frozenControllerJoint.sourceAfter=await joint.verify();}
      catch(error){frozenControllerJoint.sourceAfterError=error.message;}
    }
    const selectedSurfaces = catalog?.surfaces.filter(item => !options.domains.length || options.domains.includes(item.domain));
    const uncoveredCount = selectedSurfaces ? selectedSurfaces.filter(item => item.coverage === 'NOT_COVERED' || item.domain === 'unclassified').length : null;
    run.verdict = verdictFor({ results: run.results, selectedCount: selected.length, uncoveredCount, requireAll: options.mode !== 'log-check' && (options.requireAll || options.profile === 'full') });
    run.coverageGaps = uncoveredCount;
    run.lifecycleAcceptance = auditLifecycleAcceptance({repoRoot,adapters:selected,results:run.results,requireAll:options.requireAll||options.profile==='full'});
    fs.writeFileSync(path.join(runDir,'lifecycle-acceptance.json'),JSON.stringify(run.lifecycleAcceptance,null,2));
    run.verdict = applyLifecycleVerdict(run.verdict,run.lifecycleAcceptance,{requireAll:options.requireAll||options.profile==='full'});
    run.verdict = applyJointTriageVerdict(run.verdict,options.jointTriage);
    if(joint&&!frozenControllerJoint.sourceAfter&&run.verdict.exitCode!==2)run.verdict={status:'FROZEN_CONTROLLER_JOINT_SOURCE_INCOMPLETE',exitCode:10};
    if (logPlan) {
      run.logDriven = { sourceArchive: logPlan.sourceArchive, planStatus: logPlan.status, observedEvents: logPlan.events?.length ?? 0, executedRecipeIds: selected.map(item => item.id), exactEventTimelineReplayed: false };
      if (logPlan.monitorFieldLogFeedback) {
        run.logDriven.monitorFieldLogFeedback = logPlan.monitorFieldLogFeedback;
        const {applyMonitorFieldFeedbackVerdict} = await import('./monitor-notice-lifecycle/field-log-feedback.mjs');
        run.verdict = applyMonitorFieldFeedbackVerdict(run.verdict, logPlan.monitorFieldLogFeedback);
      }
      if (run.verdict.exitCode === 0 && logPlan.status !== 'READY') run.verdict = { status: 'RECIPES_PASS_LOG_EVIDENCE_INCOMPLETE', exitCode: 10 };
    }
  } else run.verdict = { status: options.mode === 'plan' ? 'PLAN_ONLY_NOT_EXECUTED' : 'INVENTORY_ONLY_NOT_EXECUTED', exitCode: options.mode === 'plan' ? 12 : 0 };
  if(catalog)fs.writeFileSync(path.join(runDir, 'coverage-work-items.json'), JSON.stringify(makeCoverageWorkItems(catalog, run.results), null, 2));
  run.finishedAt = new Date().toISOString();
  const beforeResultWriteMs = performance.now() - entryStarted;
  run.phaseTiming = {prePlanMs:planStarted-entryStarted, planMs:planReady-planStarted, adapterExecutionMs,
    postPlanNonExecutionMs:Math.max(0,beforeResultWriteMs-(planReady-entryStarted)-(adapterExecutionMs??0)), beforeResultWriteMs};
  fs.writeFileSync(path.join(runDir, 'result.json'), JSON.stringify(run, null, 2));
  writeReport(run, runDir);
  console.log(`VERDICT ${run.verdict.status}\nRESULT ${path.join(runDir, 'result.json')}`);
  return run.verdict.exitCode;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(code => { process.exitCode = code; }).catch(error => { console.error(`YMCC_SIM_ERROR ${error.message}`); process.exitCode = 3; });
}
