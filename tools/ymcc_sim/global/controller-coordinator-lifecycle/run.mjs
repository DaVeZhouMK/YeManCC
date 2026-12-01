import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import{fileURLToPath}from'node:url';
let contracts,sources,artifacts,REPO,runProcess,LIFECYCLE_VERSION,assertR3Native,verifyCompilerLedgers,verifyR3NormalReturn,verifyR3Tuple,currentPreparedProfileActive,executeCurrentPreparedLifecycle,configuredCurrent29Lifecycle;
const current29Cli=process.argv.length===8&&process.argv[2]==='--evidence-dir'&&process.argv[4]==='--current29-preparations'&&process.argv[6]==='--declaration-sha256';
const frozen29Cli=process.argv.length===10&&process.argv[2]==='--evidence-dir'&&process.argv[4]==='--frozen29-preparations'&&process.argv[6]==='--declaration-sha256'&&process.argv[8]==='--manifest-sha256';
// Optional CLI cases must not load the unrelated full-suite prerequisite data.
// Ordinary CLI/imported execute retains exactly the original dependency set.
const optionalCli=process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)&&!(process.argv.length===4&&process.argv[2]==='--evidence-dir');
if(!optionalCli){
  ({contracts,sources,artifacts,REPO,configuredCurrent29Lifecycle}=await import('./adapter.mjs'));({runProcess}=await import('../runner.mjs'));
  ({LIFECYCLE_VERSION,assertR3Native,verifyCompilerLedgers,verifyR3NormalReturn,verifyR3Tuple}=await import('../controller-coordinator-pipe/r3-contract.mjs'));
  ({currentPreparedProfileActive}=await import('../controller-coordinator-pipe/r3-current-prepared.mjs'));
  ({executeCurrentPreparedLifecycle}=await import('../controller-coordinator-pipe/r3-current-run.mjs'));
}
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),need=(v,m)=>{if(!v)throw Error(m);},read=p=>JSON.parse(fs.readFileSync(p)),write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2));
function walk(root){return fs.readdirSync(root,{withFileTypes:true}).flatMap(e=>{need(!e.isSymbolicLink(),'OUTPUT_LINK');const p=path.join(root,e.name);return e.isDirectory()?walk(p):[p];});}
function verify(cs){for(const c of cs){assertR3Native(c.value);need(c.value.mode==='lifecycle','R3_LIFECYCLE_MANIFEST_REQUIRED');verifyCompilerLedgers(c.value,null);need(hash(c.manifest)===c.pin.sha256,'STALE_NATIVE_MANIFEST');need(c.value.status==='BUILT'&&c.value.fixtureNormalMainExecuted===false&&c.value.deviceIo===false,'NATIVE_BOUNDARY');for(const r of c.value.sources)need(hash(path.join(REPO,r.path))===r.sha256,'STALE_NATIVE_SOURCE:'+r.path);for(const r of c.value.generated)need(hash(r.path)===r.sha256,'STALE_NATIVE_GENERATED:'+r.path);}}
export async function execute(root,{prepared=current29Cli||frozen29Cli?{input:{path:process.argv[5],sha256:process.argv[7]},...(frozen29Cli?{manifestSha:process.argv[9]}:{})}:configuredCurrent29Lifecycle()}={}){
 if(prepared){
  if(prepared.manifestSha!==undefined){
   const {observeRegisteredFrozen29Lifecycle}=await import('./frozen29.mjs');
   return observeRegisteredFrozen29Lifecycle(path.resolve(import.meta.dirname,'../../../..'),prepared.input,root,prepared.manifestSha);
  }
  const {observeRegisteredCurrent29Lifecycle}=await import('../controller-coordinator-pipe/r3-terminal22-qualified-observe.mjs');
  return observeRegisteredCurrent29Lifecycle(prepared.input.path,root,prepared.input.sha256);
 }
 return executeLegacy(root);
}
async function executeLegacy(root){if(currentPreparedProfileActive(REPO))return executeCurrentPreparedLifecycle(root,REPO);root=path.resolve(root);need(!fs.existsSync(root),'FRESH_EVIDENCE');fs.mkdirSync(root,{recursive:true});const processLedger=[],steps=[];try{const cs=contracts();verify(cs);for(const mutation of ['rollback-switch-return-rearm','rollback-switch-fault-owner'])need(cs.filter(c=>c.value.mutation===mutation).length===1,'SWITCH_SEMANTIC_NEGATIVE_REQUIRED:'+mutation);const sourceHashes=sources().map(p=>({path:p,sha256:hash(path.join(REPO,p))})),artifactHashes=artifacts().map(p=>({path:p,sha256:hash(p)}));
for(const c of cs){for(const mode of (c.value.expectedNegative?(c.value.mutation.startsWith('rollback-switch-')?['switch-recovery']:c.value.mutation==='rollback-recovery-inheritance'?['recovery-protection']:['start-protection']):['entry','mutation1','mutation2','rollback','queued-exception','queued-exception-common','healthy-log-exception','start-protection','recovery-protection','record-read','switch-recovery','tuple-protection'])){const dir=path.join(root,(c.value.expectedNegative?'negative-'+c.value.mutation+'-':'positive-')+mode);fs.mkdirSync(dir);const p=await runProcess(c.value.exe,[dir,mode],{cwd:dir,env:{...process.env,YEMAN_POWER_CONTROL_DIR:dir},timeoutMs:45000});fs.writeFileSync(path.join(dir,'stdout.log'),p.stdout);fs.writeFileSync(path.join(dir,'stderr.log'),p.stderr);const {stdout,stderr,...terminal}=p;processLedger.push({exe:c.value.exe,args:[dir,mode],...terminal});write(path.join(root,'process-ledger.json'),{steps:processLedger});need(!p.timedOut&&!p.launchError&&!p.signal&&!p.outputTruncated,'PROCESS_INCOMPLETE:'+mode);need(fs.existsSync(path.join(dir,'fixture-result.json')),p.exitCode===2?'R3_REQUIRED_NATIVE_SCENARIO_NOT_COMPILED:'+mode:'R3_NATIVE_RESULT_MISSING:'+mode);const r=read(path.join(dir,'fixture-result.json'));need(r.forbiddenIo===0&&r.fullTranslationUnit&&r.normalProductMainExecuted===false,'DEVICE_IO_OR_WRONG_ENTRY');if(c.value.expectedNegative)need(p.exitCode===1&&r.status==='FAIL'&&r.failures.some(x=>x.assertion===(c.value.mutation==='rollback-switch-return-rearm'?'verified late cleanup queues only the continuation of the already charged recovery':c.value.mutation==='rollback-switch-fault-owner'?'one current frame fault has exactly one serialized Stop owner':c.value.mutation==='rollback-recovery-inheritance'?'single real return refresh restores requested operational target':'actual durable request locks before consumer runs')),'ADMISSION_NEGATIVE_NOT_DETECTED');else if(mode.startsWith('mutation')||mode==='entry'){const n=mode==='entry'?0:mode==='mutation1'?1:2,txt=fs.readFileSync(path.join(dir,'msi-start-order-entry-selftest-m'+n+'.txt'),'utf8'),rows=[...txt.matchAll(/^(PASS|FAIL) (.+)$/gm)];need(rows.length===56,'ORIGINAL_ORDER_CASES_MISSING');need(n?p.exitCode===1&&r.status==='FAIL'&&rows.some(x=>x[1]==='FAIL'&&x[2].trim()===(n===1?'Entry-B-ensure-after-stop':'Entry-A-armed-at-admit')):p.exitCode===0&&r.status==='PASS'&&rows.every(x=>x[1]==='PASS'),'ORIGINAL_ORDER_ASSERTIONS');r.originalOrderChecks=56;}else need(p.exitCode===0&&r.status==='PASS'&&r.failures.length===0&&r.checks>0,'COORDINATOR_CASE_FAILED:'+mode);if(mode==='switch-recovery'&&!c.value.expectedNegative)verifyR3NormalReturn(r);if(mode==='tuple-protection'&&!c.value.expectedNegative)verifyR3Tuple(r);steps.push({mode,expectedNegative:c.value.expectedNegative||mode.startsWith('mutation'),mutation:c.value.mutation??null,exitCode:p.exitCode,checks:r.checks,originalOrderChecks:r.originalOrderChecks,result:r,path:dir});}}
verify(cs);need(sourceHashes.every(x=>hash(path.join(REPO,x.path))===x.sha256)&&artifactHashes.every(x=>hash(x.path)===x.sha256),'SOURCE_OR_PREREQ_CHANGED');const generated=steps.flatMap(s=>walk(s.path).map(p=>({path:p,sha256:hash(p)})));const actualCompilerInputs=cs.flatMap(c=>[...c.value.compilerInputs,...c.value.compilerIncludes]);const result={schemaVersion:1,actualCompilerInputs,lifecycleVersion:LIFECYCLE_VERSION,status:'PASS',passed:true,sourceHashes:[...sourceHashes,...generated],prerequisiteArtifacts:artifactHashes,steps,boundary:{fullNativeCoordinatorExecuted:true,requestIpcExecuted:true,sourceBoundPrecompiledFixture:true,compilerExecutedInAdapter:false,sdkRealIo:false,normalProductMainExecuted:false,physicalReturnAccepted:false,osSleep:false}};write(path.join(root,'result.json'),result);return result;}catch(error){write(path.join(root,'result.json'),{schemaVersion:1,status:'FAIL',passed:false,lifecycleVersion:LIFECYCLE_VERSION,error:error.message,steps,processLedger,compilationFailureCountedAsNegative:false,normalProductMainExecuted:false,hardwareIo:false});throw error;}}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(current29Cli||frozen29Cli||process.argv.length===4&&process.argv[2]==='--evidence-dir'){
      const r=await execute(process.argv[3]);
      if(r.steps)console.log(JSON.stringify({status:r.status,scenarios:r.steps.length,fullNativeCoordinatorExecuted:true}));
    }else if(process.argv.slice(2).some((value,index,args)=>value==='--case'&&args[index+1]==='onex-diagnostic-tls-startup')){
      const args=process.argv.slice(2),values={};need(args.length===8,'ONEX_TLS_EXACT_FOUR_OPTIONS_REQUIRED');
      for(let i=0;i<args.length;i+=2){const key=args[i];need(['--case','--evidence-dir','--tool-plan','--deadline-epoch-ms'].includes(key)&&!Object.hasOwn(values,key)&&args[i+1],'ONEX_TLS_UNKNOWN_DUPLICATE_OR_MISSING_OPTION');values[key]=args[i+1];}
      const {executeOneXTls}=await import('./onex-tls.mjs');
      const r=await executeOneXTls({repo:path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..'),root:values['--evidence-dir'],toolPlan:values['--tool-plan'],deadlineEpochMs:Number(values['--deadline-epoch-ms'])});
      console.log(JSON.stringify(r));
    }else{
      const {parseSupplementalArgs,planSupplemental,executeSupplemental}=await import('./supplemental.mjs');
      const options=parseSupplementalArgs(process.argv.slice(2));
      const r=options.plan?planSupplemental(options.caseName):await executeSupplemental({...options,entrySource:fileURLToPath(import.meta.url)});
      console.log(JSON.stringify(r));
    }
  }catch(e){console.error(e.stack??e.message);process.exitCode=1;}
}
