import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {spawnSync} from 'node:child_process';import {pathToFileURL} from 'node:url';
import {compileManaged,remainingStageTimeout} from './compile-managed.mjs';import {runHostSupplementalProbe} from './host-supplemental-probe.mjs';import {runNativePowerProbe} from './native-power-probe.mjs';import {verifyAndRecordRequestTimeline} from './timeline.mjs';import {need,hash,read,verifyMode,projectFaultSource} from './contract.mjs';
import {summarizeActualCoverage} from '../fan-failed-read-identity-consumer/contract.mjs';
const workerDeadline=Number(process.env.YMCC_FAN_WORKER_DEADLINE_MS),stageTimeout=cap=>remainingStageTimeout(cap,workerDeadline);
stageTimeout(1);
const scope=process.env.YMCC_FAN_EXPLICIT_OFF_SCOPE;
need(scope==='full'||scope==='allowed-pair','EXPLICIT_CHAIN_WORKER_SCOPE');
const allowedPair=scope==='allowed-pair';
const root=path.resolve(process.argv[2]),inputRoot=path.join(root,'input-sources'),module='tools/ymcc_sim/global/fan-explicit-off-host-chain-consumer',leaf=path.join(inputRoot,module),spec=read(path.join(leaf,'spec.json')),tool=read(path.join(leaf,'toolchain-inputs.json')),write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
const fixtureText=fs.readFileSync(path.join(inputRoot,spec.originalManaged),'utf8');need(JSON.stringify(fixtureText.split(/\r?\n/).filter(row=>row.trim().startsWith('Check(')))===JSON.stringify(spec.originalManagedStaticCheckStatements),'ORIGINAL_CSHARP_CHECK_STATEMENTS_CHANGED');
need(hash(path.join(inputRoot,spec.originalTs))===spec.originalTsSha256&&hash(path.join(inputRoot,spec.originalManaged))===spec.originalManagedSha256,'ORIGINAL_TS_OR_CSHARP_BYTES_CHANGED');
const nodeModules=path.join(inputRoot,'node_modules');fs.mkdirSync(nodeModules);const vuePackage=path.dirname(tool.files.find(row=>row.path.endsWith(path.join('vue','package.json')))?.path??'');
const frozenNodeProfile=read(path.join(inputRoot,'tools/ymcc_sim/global/fan-pending-acquisition-consumer/toolchain-inputs.json'));fs.symlinkSync(frozenNodeProfile.vuePackageRoot,path.join(nodeModules,'vue'),'junction');
const req=createRequire(path.join(inputRoot,'package.json')),compiler=req(tool.esbuildModule),pins=new Set(tool.files.map(row=>fs.realpathSync(row.path))),sourceFiles=read(path.join(root,'input-snapshot.json')).sources.map(row=>fs.realpathSync(path.join(inputRoot,row.path))),allowed=new Set([...pins,...sourceFiles]);
const bundles={};
try{
 for(const fault of [false,true]){
  const directory=path.join(root,fault?'typescript-private-fault':'typescript-original');fs.mkdirSync(directory);
  const actual=new Map();let mutationCount=0;
  const options={entryPoints:[path.join(inputRoot,spec.originalTs)],absWorkingDir:inputRoot,bundle:true,write:false,format:'esm',platform:'node',target:'node22',alias:{'@':path.join(inputRoot,'src')},logLevel:'silent',plugins:[{name:'actual-original-ts-and-single-source-fault',setup(build){build.onLoad({filter:/\.(?:[cm]?[jt]sx?|json)$/},args=>{
   const file=fs.realpathSync(args.path);need(allowed.has(file),'UNREVIEWED_TS_COMPILER_BYTES:'+file);let bytes=fs.readFileSync(file);const isFault=fault&&file===fs.realpathSync(path.join(inputRoot,spec.fault.source));
   if(isFault){bytes=projectFaultSource(spec.fault,bytes);mutationCount++;fs.writeFileSync(path.join(directory,'actual-private-fault-source.ts'),bytes);}
   actual.set(file,{path:file,sha256:importHash(bytes),privateFault:isFault});return{contents:bytes,loader:/\.json$/.test(file)?'json':/\.[cm]?tsx?$/.test(file)?'ts':'js',resolveDir:path.dirname(file)};
  });}}]};
  const metadata=await compiler.build({...options,metafile:true}),plain=await compiler.build({...options,metafile:false});need(Buffer.from(metadata.outputFiles[0].contents).equals(Buffer.from(plain.outputFiles[0].contents)),'METADATA_PROGRAM_BYTES_DIFFER');
  write(path.join(directory,'actual-source-byte-loads.json'),[...actual.values()]);write(path.join(directory,'metafile.json'),metadata.metafile);write(path.join(directory,'compiler-closure-check.json'),{expectedInputs:spec.actualOriginalTsCompilerInputs,actualInputs:actual.size,expectedMutationLoads:fault?2:0,actualMutationLoads:mutationCount});
  need(actual.size===spec.actualOriginalTsCompilerInputs&&mutationCount===(fault?2:0),'ACTUAL_TS_SOURCE_CLOSURE_OR_SINGLE_FAULT');
  const bundle=path.join(directory,'program.mjs');fs.writeFileSync(bundle,metadata.outputFiles[0].contents);fs.writeFileSync(path.join(directory,'metadata-disabled-unexecuted.mjs'),plain.outputFiles[0].contents);bundles[fault?'fault':'positive']={bundle,directory,sha256:hash(bundle),actualCompilerInputs:actual.size};
 }
}finally{compiler.stop();}
const managed=compileManaged({inputRoot,moduleRelative:module,root,stageTimeout}),payload=path.dirname(managed.programs.find(row=>row.project==='Harness').dll),host=path.join(payload,'YeManFanHost.dll'),hostHash=hash(host),runner=path.join(payload,'FanRepeatedSleepIntentSelfTest.dll'),guard=path.join(leaf,'RuntimeGuard.mjs'),results=[];
for(const selected of [...spec.modes.filter(row=>!allowedPair||row.mode==='allowed').map(row=>({mode:row.mode,fault:false})),{mode:'allowed',fault:true}]){
 const {mode,fault}=selected,directory=path.join(root,fault?'fault-allowed':'positive-'+mode);fs.mkdirSync(directory);for(const sub of ['temp','local-appdata','node','node/v8'])fs.mkdirSync(path.join(directory,sub),{recursive:true});
 const bundle=bundles[fault?'fault':'positive'].bundle,env={...process.env,LOCALAPPDATA:path.join(directory,'local-appdata'),TEMP:path.join(directory,'temp'),TMP:path.join(directory,'temp'),B0_CHAIN_GUARD_ROOT:directory,B0_CHAIN_PAYLOAD_ROOT:payload,B0_CHAIN_HOST_SHA256:hostHash,B0_CHAIN_NODE_EVIDENCE:path.join(directory,'node'),NODE_V8_COVERAGE:path.join(directory,'node/v8'),NODE_OPTIONS:'--import='+pathToFileURL(guard).href};delete env.NODE_PATH;
 const startedAt=new Date().toISOString(),child=spawnSync(tool.dotnet,[runner,directory,host,tool.node,bundle,mode],{cwd:directory,env,windowsHide:true,encoding:'utf8',timeout:stageTimeout(50000),maxBuffer:4*1024*1024});
 fs.writeFileSync(path.join(directory,'managed.stdout.log'),child.stdout??'');fs.writeFileSync(path.join(directory,'managed.stderr.log'),child.stderr??'');
 const execution={startedAt,endedAt:new Date().toISOString(),exitCode:child.status,error:child.error?.code??null,signal:child.signal,naturalExit:child.status!==null&&!child.error&&!child.signal,executable:tool.dotnet,runner,runnerSha256:hash(runner),host,hostSha256:hostHash,hostUnchanged:hash(host)===hostHash,bundle,bundleSha256:hash(bundle),nodeGuard:guard,nodeGuardSha256:hash(guard)};write(path.join(directory,'owned-managed-execution.json'),execution);
 need(!child.error&&!child.signal&&child.status!==null,'ORIGINAL_MANAGED_NOT_NATURAL');const original=read(path.join(directory,'result.json')),boundary=read(path.join(directory,'managed-runtime-boundary.json')),node=read(path.join(directory,'node/node-runtime-boundary.json'));
 need(node.originalProgramOutput&&node.originalProgramOutput.stderrBase64==='','ORIGINAL_NODE_OUTPUT_BYTES_NOT_CAPTURED');const raw=Buffer.from(node.originalProgramOutput.stdoutBase64,'base64');need(importHash(raw)===node.originalProgramOutput.stdoutSha256,'ORIGINAL_NODE_RAW_STDOUT_IDENTITY');fs.writeFileSync(path.join(directory,'node/original-stdout-raw.log'),raw);const output=JSON.parse(raw.toString('utf8').trim());write(path.join(directory,'node/original-ts-report.json'),output);
 const coverageFiles=fs.readdirSync(path.join(directory,'node/v8')).filter(name=>name.endsWith('.json'));need(coverageFiles.length===1,'EXACT_ONE_ORIGINAL_NODE_COVERAGE');const coverage=read(path.join(directory,'node/v8',coverageFiles[0])),program=coverage.result.find(row=>row.url===pathToFileURL(bundle).href);need(program,'ACTUAL_ORIGINAL_PROGRAM_COVERAGE_MISSING');const summary=summarizeActualCoverage(program,fs.readFileSync(bundle,'utf8'));need(summary.invokeFunctions.every(row=>row.count===0)&&summary.findExactFunctions.every(row=>row.count===0),'NATIVE_IPC_OR_PROCESS_LOOKUP_EXECUTED');summary.realHttpShimExpected=true;write(path.join(directory,'actual-program-coverage-summary.json'),summary);
 const verified=verifyMode({managed:original,boundary,node,originalOutput:output,execution},spec,{mode,fault,hostSha256:hostHash});
 verifyAndRecordRequestTimeline(output,node,{mode,fault},timelineValidation=>{
  write(path.join(directory,'request-timeline-validation.json'),timelineValidation);
  results.push({...verified,evidenceDir:directory,coverage:summary,timelineValidation});write(path.join(root,'partial-original-mode-results.json'),results);
 });
 console.log(JSON.stringify({mode,fault,checks:verified.checks,failedChecks:verified.failedChecks.length,naturalManagedExit:verified.naturalManagedExit,naturalNodeExit:verified.naturalNodeExit}));
}
if(allowedPair){
 write(path.join(root,'worker-result.json'),{schemaVersion:1,status:'PASS_ALLOWED_PAIR',positiveModes:results.filter(row=>!row.fault),negative:results.find(row=>row.fault),positiveManagedChecks:results.filter(row=>!row.fault).reduce((sum,row)=>sum+row.checks,0),nativePowerEvidence:'NOT_RUN',hostSupplementalEvidence:'NOT_RUN',managedCompilerLedger:path.join(root,'managed-direct-payload/compile-result.json'),fullProductAcceptance:false,physicalAcceptance:false});
 process.exit(0);
}
const nativePowerEvidence=await runNativePowerProbe({inputRoot,moduleRelative:module,root,stageTimeout});
const hostSupplementalEvidence=await runHostSupplementalProbe({inputRoot,moduleRelative:module,root,managed,stageTimeout});
const result={schemaVersion:1,status:'PASS',passed:true,nativePowerEvidence,hostSupplementalEvidence,reviewedTsUnchanged:true,historicalOriginalTsSha256:spec.historicalOriginalTsSha256,originalTsUnchanged:spec.originalTsSha256===spec.historicalOriginalTsSha256,originalManagedCheckStatementsUnchanged:true,originalPs1NotExecuted:true,positiveModes:results.filter(row=>!row.fault),negative:results.find(row=>row.fault),mandatoryOriginalModes:4,additionalOriginalTsMode:'empty-apply',positiveManagedChecks:results.filter(row=>!row.fault).reduce((sum,row)=>sum+row.checks,0),bundles,managedCompile:managed.programs,managedCompilerLedger:path.join(root,'managed-direct-payload/compile-result.json'),sourceFaults:1,exactOriginalFaultChecks:1,originalHarnessOtherChecksInFault:81,protocolFixtureNotPhysicalProof:true,productChangesDuringExecution:0,productFixSources:['src/bridge/fanHost.ts'],physicalAcceptance:false,fullGoalComplete:false};write(path.join(root,'worker-result.json'),result);
function importHash(bytes){return req('node:crypto').createHash('sha256').update(bytes).digest('hex');}
