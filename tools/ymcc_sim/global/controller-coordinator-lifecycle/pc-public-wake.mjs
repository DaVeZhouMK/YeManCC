import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readPcReturn} from '../../../fixtures/input_coordinator_lifecycle/pc_return_receipt.mjs';
import {rawProgramLauncherDeclaration,startOwnedRawProducer,verifyRawProducerBudget} from '../decky-persistent-lifecycle/raw-owned-producer.mjs';

const self=fileURLToPath(import.meta.url), here=path.dirname(self), repo=path.resolve(here,'../../../..');
const entry=path.join(repo,'tools/input_coordinator_lifecycle_selftest.mjs');
const verifier=fileURLToPath(new URL('../../../fixtures/input_coordinator_lifecycle/pc_return_receipt.mjs',import.meta.url));
const host=path.resolve(here,'../host-process.ps1');
const helper=path.resolve(here,'../decky-persistent-lifecycle/raw-owned-producer.mjs');
const suite='lifecycle-directed', selectedCase='wake-dead-host:PC:public-ready';
const expectedCase='WAKE/PC/wake-dead-host-public-ready-real-managed-pipe';
const compileCap=300_000, runtimeCap=68_000, runtimeCleanup=6_800;
const key=file=>path.resolve(file).toLowerCase();
const save=(file,data)=>fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx'});
function capture(file){
  assert(path.isAbsolute(file)&&fs.lstatSync(file).isFile()&&key(fs.realpathSync.native(file))===key(file),'PC_PUBLIC_WAKE_PLAIN_FILE_REQUIRED:'+file);
  const bytes=fs.readFileSync(file);
  return {bytes,pin:{path:file,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}};
}
const pin=file=>capture(file).pin;
function check(row){
  const actual=pin(row.path);
  assert(actual.sha256===row.sha256&&(row.bytes===undefined||row.bytes===actual.bytes),'PC_PUBLIC_WAKE_INPUT_DRIFT:'+row.path);
  return actual;
}
function unique(rows){
  const pins=new Map();
  for(const row of rows){
    const prior=pins.get(key(row.path));
    assert(!prior||prior.sha256===row.sha256,'PC_PUBLIC_WAKE_CONFLICTING_PINS:'+row.path);
    pins.set(key(row.path),row);
  }
  return [...pins.values()];
}

export async function executePcPublicWake(argv=process.argv.slice(2)){
  const began=Date.now(), inherited=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;
  const deadline=Number(inherited), parentBudgetMs=deadline-began;
  assert(/^[1-9]\d*$/.test(inherited??'')&&Number.isSafeInteger(deadline)&&parentBudgetMs>0,'PC_PUBLIC_WAKE_INHERITED_DEADLINE_REQUIRED');
  assert(argv.length===10&&argv[0]==='--out','PC_PUBLIC_WAKE_EXACT_ARGUMENTS_REQUIRED');
  const flags=new Map();
  for(let i=0;i<argv.length;i+=2){
    const flag=argv[i];
    assert(['--out','--suite','--case','--managed-dll','--dotnet'].includes(flag)&&!flags.has(flag),'PC_PUBLIC_WAKE_INVALID_OPTION:'+flag);
    flags.set(flag,argv[i+1]);
  }
  assert(flags.get('--suite')===suite&&flags.get('--case')===selectedCase,'PC_PUBLIC_WAKE_EXACT_SELECTION_REQUIRED');
  for(const flag of ['--out','--managed-dll','--dotnet'])
    assert(path.isAbsolute(flags.get(flag))&&!/[\0\r\n"%!^]/.test(flags.get(flag)),'PC_PUBLIC_WAKE_UNSAFE_PATH:'+flag);
  const out=path.resolve(flags.get('--out')), dll=path.resolve(flags.get('--managed-dll')), dotnet=path.resolve(flags.get('--dotnet'));
  assert(!/[\r\n"%!^]/.test(repo)&&path.extname(dll).toLowerCase()==='.dll','PC_PUBLIC_WAKE_INVALID_RECIPE_INPUT');
  const parent=path.dirname(out);
  assert(fs.statSync(parent).isDirectory()&&key(fs.realpathSync.native(parent))===key(parent)&&!fs.existsSync(out),'PC_PUBLIC_WAKE_FRESH_OUTPUT_REQUIRED');
  function remaining(reserve=0){
    const left=deadline-Date.now()-reserve;
    assert(left>0,'PC_PUBLIC_WAKE_DEADLINE_EXHAUSTED');
    return left;
  }

  // RawProgram persists its environment; bind only the fixture/toolchain controls.
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>
    /^(SystemRoot|windir|ComSpec|Path|PATHEXT|SystemDrive|ProgramFiles(?:\(x86\))?|ProgramW6432|ProgramData|CommonProgramFiles(?:\(x86\))?|TEMP|TMP|LOCALAPPDATA|USERPROFILE|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(name)));
  assert(process.env.SystemRoot&&path.isAbsolute(process.env.SystemRoot),'PC_PUBLIC_WAKE_SYSTEM_ROOT_REQUIRED');
  const cmd=path.join(process.env.SystemRoot,'System32','cmd.exe');
  const launcher=rawProgramLauncherDeclaration({YMCC_SIM_RAW_PROGRAM_PWSH:process.env.YMCC_SIM_RAW_PROGRAM_PWSH??
    'G:/YeManCC-Work/Environment/Toolchains/PowerShell/7.4.6/pwsh.exe'});
  const sources=[self,entry,verifier,helper,host].map(pin);
  const managed=[dll,path.join(path.dirname(dll),'fixture-manifest.json'),dll.replace(/\.dll$/i,'.deps.json'),
    dll.replace(/\.dll$/i,'.runtimeconfig.json'),dotnet].map(pin);
  const tools=unique([...launcher.files.map(pin),pin(process.execPath),pin(cmd),...managed]);
  const birth=spawnSync(launcher.program,['-NoLogo','-NoProfile','-NonInteractive','-Command',
    `([Diagnostics.Process]::GetProcessById(${process.pid})).StartTime.ToUniversalTime().Ticks.ToString()`],
  {cwd:repo,env,encoding:'utf8',windowsHide:true,timeout:Math.min(5000,remaining(runtimeCleanup))});
  assert(birth.status===0&&!birth.error&&!birth.signal&&/^\d{17,20}$/.test(birth.stdout.trim()),'PC_PUBLIC_WAKE_OWNER_BIRTH_REQUIRED');

  // Prepare creates --out itself; preserve its Job receipt in a fresh sibling.
  const evidence=path.join(parent,path.basename(out)+'.pc-public-wake-owned');
  fs.mkdirSync(evidence);
  async function owned(name,{program,args,cwd=repo,environment=env,capMs=parentBudgetMs,cleanupReserveMs=5000,inputs=sources,artifacts=tools}){
    for(const row of [...inputs,...artifacts]){remaining(cleanupReserveMs);check(row);}
    const allocatedAtEpochMs=Date.now(), parentRemainingBeforeMs=deadline-allocatedAtEpochMs;
    const allocatedBudgetMs=Math.min(capMs,parentRemainingBeforeMs);
    assert(allocatedBudgetMs>cleanupReserveMs,'PC_PUBLIC_WAKE_STAGE_BUDGET_EXHAUSTED:'+name);
    const proof=await startOwnedRawProducer({id:`${selectedCase}:${name}`,program,args,cwd,env:environment,host,
      powershell:launcher.program,ownerStartTicks:birth.stdout.trim(),directory:path.join(evidence,name),
      stdoutPath:path.join(evidence,name+'.stdout.log'),stderrPath:path.join(evidence,name+'.stderr.log'),
      deadlineEpochMs:allocatedAtEpochMs+allocatedBudgetMs,allocatedAtEpochMs,parentStartedAtEpochMs:began,parentBudgetMs,
      cleanupReserveMs,sourceInputs:inputs,toolArtifacts:artifacts,originalBudgetMs:capMs,parentRemainingBeforeMs}).wait();
    const receipt=path.join(evidence,name+'.process.json');
    save(receipt,proof);
    assert(proof.exitCode===0&&!proof.error&&!proof.timedOut&&proof.rawExecution?.completion?.kind==='NATURAL','PC_PUBLIC_WAKE_OWNED_STAGE_FAILED:'+name);
    verifyRawProducerBudget({...proof,boundSourceInputs:inputs,toolArtifacts:artifacts},capMs,parentBudgetMs);
    remaining();
    return pin(receipt);
  }

  const prepareProcess=await owned('prepare',{program:process.execPath,args:[entry,'--out',out,'--suite',suite,
    '--case',selectedCase,'--managed-dll',dll,'--dotnet',dotnet,'--prepare-only']});
  const preparedFile=capture(path.join(out,'PREPARE.json')), prepared=JSON.parse(preparedFile.bytes);
  const prepareOnlyResult=capture(path.join(out,'PREPARE-ONLY-RESULT.json')), summary=JSON.parse(prepareOnlyResult.bytes);
  assert(prepared.schemaVersion===1&&prepared.status==='PREPARED_NOT_COMPILED'&&prepared.out===out&&
    prepared.selectedCase===selectedCase&&prepared.compilerInvocations===0&&prepared.businessExecutions===0&&
    Array.isArray(prepared.sourceChanges)&&prepared.sourceChanges.length===0&&summary.status===prepared.status,'PC_PUBLIC_WAKE_PREPARE_RECEIPT_REQUIRED');
  assert.deepEqual(summary.preparation,preparedFile.pin);
  assert.deepEqual(prepared.selection,{suite,expectedCases:[expectedCase]});
  assert.equal(prepared.originalCompileTimeoutMs,compileCap);
  assert.equal(prepared.originalModeTimeoutMs,runtimeCap);
  const runtimeRoot=path.join(out,'full-pipe-core'), exe=path.join(out,'CoordinatorFixture.exe');
  const runtimeEnv={YEMAN_POWER_CONTROL_DIR:runtimeRoot,YMCC_FIXTURE_DOTNET:dotnet,
    LOCALAPPDATA:path.join(runtimeRoot,'local'),TEMP:path.join(runtimeRoot,'temp'),TMP:path.join(runtimeRoot,'temp')};
  const runtimeArgs=[runtimeRoot,'full-pipe-core','case:'+selectedCase,dll];
  assert.equal(prepared.runtimeRoot,runtimeRoot);
  assert.deepEqual(prepared.nativeLaunch,{executable:exe,arguments:runtimeArgs,cwd:runtimeRoot,
    environment:runtimeEnv,timeoutMs:runtimeCap,cleanupReserveMs:runtimeCleanup});
  assert.equal(prepared.buildRecipe.path,path.join(out,'build.cmd'));
  assert.deepEqual(prepared.managedArtifacts,managed);
  const inputs=unique([...sources,preparedFile.pin,prepareOnlyResult.pin,prepared.buildRecipe,prepared.sourceManifest,
    prepared.expandedSource,...prepared.generated,...prepared.sourceCopies.flatMap(row=>
      [row.original,row.snapshot].map(file=>({path:file,sha256:row.sha256,bytes:row.bytes})))].map(row=>{
    remaining(runtimeCleanup);return check(row);
  }));
  assert(!fs.existsSync(exe),'PC_PUBLIC_WAKE_FRESH_FIXTURE_REQUIRED');
  const buildProcess=await owned('build',{program:cmd,args:['/d','/v:off','/c','build.cmd'],cwd:out,capMs:compileCap,inputs});

  fs.mkdirSync(runtimeRoot);
  fs.mkdirSync(runtimeEnv.LOCALAPPDATA);
  fs.mkdirSync(runtimeEnv.TEMP);
  const runtimeTools=unique([...tools,pin(exe)]);
  const nativeProcess=await owned('native',{program:exe,args:runtimeArgs,cwd:runtimeRoot,capMs:runtimeCap,cleanupReserveMs:runtimeCleanup,
    inputs,artifacts:runtimeTools,environment:{...env,...runtimeEnv,DOTNET_ROOT:path.dirname(dotnet),DOTNET_MULTILEVEL_LOOKUP:'0',
      DOTNET_CLI_HOME:runtimeRoot,DOTNET_CLI_TELEMETRY_OPTOUT:'1'}});
  const fixture=capture(path.join(runtimeRoot,'fixture-result.json'));
  const pcReturn=readPcReturn(runtimeRoot,JSON.parse(fixture.bytes));
  assert.equal(pcReturn.durable.passed,true,'PC_PUBLIC_WAKE_DURABLE_RECEIPT_REJECTED:'+JSON.stringify(pcReturn.durable.checks));
  for(const row of [...inputs,...runtimeTools,fixture.pin,pcReturn.record]){remaining();check(row);}
  remaining();
  const result={schemaVersion:1,status:'PASS',passed:true,canonicalTestId:'controller.coordinator-lifecycle',suite,selectedCase,
    deadlineEpochMs:deadline,preparation:preparedFile.pin,prepareProcess,buildProcess,nativeProcess,
    fixtureResult:fixture.pin,pcReturn,defaultCoordinatorDispatched:false,hardwareIo:false,cacheAcceptance:false,fullProductAcceptance:false};
  save(path.join(out,'RESULT.json'),result);
  return result;
}

if(process.argv[1]&&key(process.argv[1])===key(self)){
  try{console.log(JSON.stringify(await executePcPublicWake()));}
  catch(error){console.error(error.stack??String(error));process.exitCode=1;}
}
