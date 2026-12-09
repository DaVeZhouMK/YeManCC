import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';import {fileURLToPath,pathToFileURL} from 'node:url';
const here=path.dirname(fileURLToPath(import.meta.url)),sha=v=>createHash('sha256').update(v).digest('hex'),check=(ok,reason)=>{if(!ok)throw Error(reason);};
const inside=(base,file)=>{const rel=path.relative(base,file);return rel!==''&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};
export async function prepareRtssProcessNative({repoRoot,ownedRoot,outputDir,headerFile,mainPlanFile}={}){
 repoRoot=fs.realpathSync(repoRoot);ownedRoot=fs.realpathSync(ownedRoot);headerFile=fs.realpathSync(headerFile||path.join(repoRoot,'native/rtss_process_runtime.h'));const out=path.resolve(outputDir);check(inside(ownedRoot,out)&&!inside(repoRoot,out)&&!fs.existsSync(out),'NEW_OWNED_OUTPUT_REQUIRED');
 const plan=mainPlanFile?JSON.parse(fs.readFileSync(mainPlanFile,'utf8')):null;
 const mainFile=path.join(repoRoot,'native/main.cpp'),main=fs.readFileSync(mainFile,'utf8');let newBlock;
 if(plan){const block=plan.main.hunks.find(h=>h.label==='new name-to-instance read and fixed held-instance RTSS affinity endpoints');check(block,'PRIVATE_RPC_HUNK_REQUIRED');newBlock=block.after.slice(0,block.after.length-block.before.length);}
 else {const a=main.indexOf('    ipc_on("proc.identities"'),z=main.indexOf('    // Exact executable lookup used by Fan Host startup recovery.',a);check(a>=0&&z>a,'ACTUAL_RPC_BLOCK_REQUIRED');newBlock=main.slice(a,z);}
 const a=main.indexOf('static std::string W2U('),z=main.indexOf('// 控制台子进程',a);check(a>=0&&z>a,'ACTUAL_UTF_HELPERS_REQUIRED');const helpers=main.slice(a,z);
 const nativeRoot=path.dirname(path.dirname(headerFile));check(headerFile===path.join(nativeRoot,'native/rtss_process_runtime.h'),'EXPECTED_HEADER_RELATIVE_LAYOUT');
 let queue='';
 if(!plan){
  const slice=(start,end,from=0)=>{const a=main.indexOf(start,from),b=main.indexOf(end,a+1);check(a>=0&&b>a,'RTSS_QUEUE_SOURCE_REQUIRED '+start);return main.slice(a,b);};
  const branch=slice('            if(cmd=="rtss.setAffinityExact"||cmd=="rtss.findRegisteredInstall"){','            if(cmd=="fxsound.getState"');
  queue='#define YMCC_RTSS_QUEUE_FIXTURE 1\n'+slice('struct PowerWriteAdmissionRejected','struct HardwareWriteLease')+
   slice('static ULONGLONG nativeProcessCreatedFromHandle(HANDLE process) {','static std::wstring nativeCustomExeStem')+
   slice('class PowerPolicyWriteScope','static PowerPolicyWriteScope requireMediaReadPermit')+
   slice('static IpcFn bindRtssInstallDiscovery','static void ipc_on(')+
   '\nstatic IpcFn receiveRtss(const std::string& cmd,const json& args){\n  IpcFn fn; json resp; int targetChildId=0;\n'+
   '  const auto ipc_post_json=[](int,const json& result){throw std::runtime_error(result.at("error").get<std::string>());};\n'+
   slice('        const bool exitIdentity=','        if (exitIdentity||scopedShell||ipc_cmd_async(cmd))')+
   '  [&]{\n'+branch+'  }();\n  return fn;\n}\n';
 }
 const template=path.join(here,'rtss_process_native.cpp'),fixture=fs.readFileSync(template),handlers=helpers+queue+'\nstatic void registerHandlers(){\n'+newBlock+'\n}\n';
 const {calibrationToolchainPreamble}=await import(pathToFileURL(path.join(repoRoot,'tools/fixtures/hc_reviewed_calibration/toolchain.mjs')));
 const batch=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+`set "VSLANG=1033"\r\ncl /nologo /std:c++20 /utf-8 /EHsc /MT /Od /showIncludes /I"${nativeRoot}" /I"${repoRoot}" /I"${path.join(repoRoot,'native')}" fixture.cpp /Fofixture.obj /Fefixture.exe\r\nexit /b %errorlevel%\r\n`;
 fs.mkdirSync(out);fs.writeFileSync(path.join(out,'fixture.cpp'),fixture);fs.writeFileSync(path.join(out,'handlers.inc'),handlers);fs.writeFileSync(path.join(out,'compile.cmd'),batch);
 const files=[headerFile,template,fileURLToPath(import.meta.url),...(mainPlanFile?[mainPlanFile]:[]),...['native/process_inventory.h','native/monitor_identity.h','native/fxsound_recovery_policy.h','tools/fixtures/process_inventory_ports.h','deps/json/json.hpp','tools/fixtures/hc_reviewed_calibration/toolchain.mjs'].map(f=>path.join(repoRoot,f)),...['fixture.cpp','handlers.inc','compile.cmd'].map(f=>path.join(out,f))];const pins=files.map(file=>({file,bytes:fs.statSync(file).size,sha256:sha(fs.readFileSync(file))}));
 const result={schemaVersion:1,status:'PREPARED_NOT_EXECUTED',repoRoot,out,pins,actualHeaderFile:headerFile,actualHeaderSha256:sha(fs.readFileSync(headerFile)),actualRpcCodeSha256:sha(Buffer.from(newBlock)),mainCapture:{file:mainFile,sha256:sha(Buffer.from(main)),scope:'Captured exact UTF helper text and private exact RPC hunk; no actual queue/mainTU runtime in fixture'},commands:[{stage:'compile',exe:process.env.ComSpec||'C:/Windows/System32/cmd.exe',args:['/d','/c',path.join(out,'compile.cmd')]},{stage:'native',exe:path.join(out,'fixture.exe'),args:[]}],realProcessOrAffinityOperations:false};fs.writeFileSync(path.join(out,'prepare.json'),JSON.stringify(result,null,2)+'\n');return result;
}
export async function runRtssProcessNative(prepared,{ownerJob,runProcess}={}){
 check((ownerJob?.scopeLimitMs??ownerJob?.budgetMs)===20000&&ownerJob.budgetMs<=20000&&typeof ownerJob.remainingMs==='function','ORIGINAL_20S_OWNER_REQUIRED');const results=[];
 for(const cmd of prepared.commands){const result=await runProcess(cmd.exe,cmd.args,{cwd:prepared.out,env:process.env,timeoutMs:ownerJob.remainingMs()});fs.writeFileSync(path.join(prepared.out,cmd.stage+'.stdout.log'),result.stdout||'');fs.writeFileSync(path.join(prepared.out,cmd.stage+'.stderr.log'),result.stderr||'');fs.writeFileSync(path.join(prepared.out,cmd.stage+'.process.json'),JSON.stringify(result,null,2)+'\n');results.push({stage:cmd.stage,...result});check(!result.timedOut&&!result.launchError&&!result.outputTruncated&&result.exitCode===0,'RTSS_NATIVE_'+cmd.stage+'_FAILED');}
 for(const pin of prepared.pins)check(sha(fs.readFileSync(pin.file))===pin.sha256,'ACTUAL_RUNTIME_DRIFT '+pin.file);
 const body=JSON.parse(fs.readFileSync(path.join(prepared.out,'native.stdout.log'),'utf8'));check(body.passed&&body.actualRuntimeHeader&&body.actualRpcHandlers&&!body.realProcessOrAffinityOperations,'ACTUAL_NATIVE_RESULT_REQUIRED');
 const result={schemaVersion:1,status:'PASS_SELECTED_RTSS_NATIVE',body,results,pins:prepared.pins,fullProductTU:false,actualQueueCaptureRuntime:'NOT_RUN_STATIC_REVIEW_ONLY',realProcessOrAffinityOperations:false,sourceClosureComplete:false};fs.writeFileSync(path.join(prepared.out,'result.json'),JSON.stringify(result,null,2)+'\n');return result;
}
export async function rtssProcessNativeCli(argv){
 const values={};const keys={'--owned-root':'ownedRoot','--out':'outputDir','--header-source':'headerFile','--main-plan':'mainPlanFile','--budget-context':'budgetContext','--budget-nonce':'budgetNonce'};
 for(let i=0;i<argv.length;i++){if(argv[i]==='--rtss-process-native-only')continue;const key=keys[argv[i]];check(key&&argv[i+1]!==undefined,'UNEXPECTED_RTSS_NATIVE_ARGUMENT');values[key]=argv[++i];}
 const repoRoot=fs.realpathSync(process.cwd());check(values.ownedRoot&&values.budgetContext&&values.budgetNonce,'INHERITED_BUDGET_CONTEXT_REQUIRED');
 const {readBudgetWorker}=await import(pathToFileURL(path.join(repoRoot,'tools/ymcc_sim/optimization/execution-budget.mjs')));const ownerJob=readBudgetWorker(values.budgetContext,values.budgetNonce,{repoRoot,coreRoot:values.ownedRoot});
 const {runProcess}=await import(pathToFileURL(path.join(repoRoot,'tools/ymcc_sim/global/runner.mjs')));const prepared=await prepareRtssProcessNative({repoRoot,...values});const result=await runRtssProcessNative(prepared,{ownerJob,runProcess});console.log(JSON.stringify({status:result.status,out:prepared.out}));
}
