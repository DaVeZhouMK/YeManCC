import test from 'node:test';import assert from 'node:assert/strict';import {verifyRuntime,verifyLedger} from './provenance.mjs';
import {startupToolchainPreamble,startupToolchainEnvironment} from './toolchain.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {dispatchStartupStep,fingerprintStartupOutputs,publishStartupVerdict,runStartupProcess,runStartupReturn,startupDeadline,startupStepTimeout,verifyStartupFreeSpace} from './run.mjs';
import {getControllerStartupReturnAdapters,PRODUCT_INPUTS} from './adapter.mjs';
test('startup dispatch refuses source drift before launching the next step',t=>{
 const repo=path.resolve('isolated-test-repo');
 const original=fs.readFileSync;
 const files=new Map(PRODUCT_INPUTS.map(relative=>[path.join(repo,relative),Buffer.from(relative)]));
 const sources=PRODUCT_INPUTS.map(relative=>({path:relative,sha256:createHash('sha256').update(files.get(path.join(repo,relative))).digest('hex')}));
 let launched=0;
 t.mock.method(fs,'readFileSync',(file,...args)=>files.has(file)?files.get(file):original(file,...args));
 const input={repo,sources,deadline:performance.now()+5000,label:'record-io',exe:'unused',args:[],options:{timeoutMs:1000}};
 const launch=()=>++launched;
 assert.equal(dispatchStartupStep(input,launch),1);
 for(const relative of ['native/main.cpp','native/msi_crash_recovery_runtime.h']){
  const source=path.join(repo,relative);
  files.set(source,Buffer.from('changed'));
  assert.throws(()=>dispatchStartupStep(input,launch),{message:'STARTUP_SOURCE_CHANGED:'+relative});
  files.set(source,Buffer.from(relative));
 }
 const missing='native/msi_crash_recovery_runtime.h';
 assert.throws(()=>dispatchStartupStep({...input,sources:sources.filter(row=>row.path!==missing)},launch),{message:'STARTUP_SOURCE_CHANGED:'+missing});
 assert.equal(launched,1);
});
import {extractFunction} from './extend-fixture.mjs';
test('startup extraction skips declarations and braced default arguments',()=>{
 const declaration='static bool probe(int value);';
 const definition='static bool probe(int value = int{}) {\r\n return value != 0;\r\n}';
 assert.equal(extractFunction(declaration+'\r\n'+definition,'probe').code,definition);
});
test('startup subprocess timeout is recorded as incomplete execution',{timeout:5000},async()=>{
 const result=await runStartupProcess(process.execPath,['-e','setTimeout(()=>{},2000)'],{timeoutMs:250});
 assert.equal(result.timedOut,true);
 assert.equal(result.timeoutOutput.killRequested,true);
 assert.equal(result.timeoutOutput.killAccepted,true);
});
test('startup stages share one deadline without extending individual limits',async t=>{
 assert.equal(getControllerStartupReturnAdapters()[0].inheritExecutionDeadline,true);
 assert.equal(startupStepTimeout(360000,90000,'first',0),90000);
 assert.equal(startupStepTimeout(360000,150000,'last',359500),500);
 assert.throws(()=>startupStepTimeout(360000,90000,'expired',360000),/STARTUP_BUDGET_EXHAUSTED:expired/);
 assert.equal(startupDeadline(undefined,1000,20),360020);
 assert.equal(startupDeadline('1500',1000,20),520);
 assert.equal(startupDeadline('500000',1000,20),360020);
 assert.throws(()=>startupDeadline('invalid',1000,20),/STARTUP_INVALID_INHERITED_DEADLINE/);
 t.mock.method(Date,'now',()=>1000);
 const prior=process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;
 process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS='1000';
 try{await assert.rejects(runStartupReturn(undefined),/STARTUP_BUDGET_EXHAUSTED:prepare/);}
 finally{if(prior===undefined)delete process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS;else process.env.YMCC_SIM_CASE_DEADLINE_EPOCH_MS=prior;}
 assert.throws(()=>dispatchStartupStep({deadline:0,label:'expired',options:{timeoutMs:1000}},()=>assert.fail('unexpected launch')),/STARTUP_BUDGET_EXHAUSTED:expired/);
 const write=t.mock.method(fs,'writeFileSync',()=>{});
 publishStartupVerdict('unused',{status:'PASS'},performance.now()+10000);
 assert.deepEqual(write.mock.calls[0].arguments,['unused','{\n  "status": "PASS"\n}\n',{flag:'wx'}]);
 assert.throws(()=>publishStartupVerdict('unused',{status:'PASS'},0),/STARTUP_BUDGET_EXHAUSTED:publish-verdict/);
 assert.equal(write.mock.callCount(),1);
 const files=['first-output','second-output'];
 const read=t.mock.method(fs,'readFileSync',file=>Buffer.from(file));
 assert.deepEqual(fingerprintStartupOutputs(files,10,()=>0),files.map(file=>({path:file,sha256:createHash('sha256').update(file).digest('hex')})));
 read.mock.resetCalls();
 const clock=[0,10];
 assert.throws(()=>fingerprintStartupOutputs(files,10,()=>clock.shift()),/STARTUP_BUDGET_EXHAUSTED:output-fingerprint/);
 assert.deepEqual(read.mock.calls.map(call=>call.arguments[0]),['first-output']);
});
test('startup rejects insufficient evidence space before preparing a snapshot',t=>{
 const parent=path.resolve('private-fixture-parent');
 const root=path.join(parent,'missing','run');
 t.mock.method(fs,'existsSync',file=>file===parent);
 let bavail=131071n;
 const stat=t.mock.method(fs,'statfsSync',()=>({bavail,bsize:4096n}));
 assert.throws(()=>verifyStartupFreeSpace(root),/STARTUP_INSUFFICIENT_DISK_SPACE:.*availableBytes=536866816, minimumBytes=536870912/);
 assert.deepEqual(stat.mock.calls[0].arguments,[parent,{bigint:true}]);
 bavail++;
 assert.equal(verifyStartupFreeSpace(root),536870912n);
});
test('failed compilation is never a startup-return semantic negative',()=>{
 for(const code of [1,null,undefined])assert.throws(()=>verifyRuntime(null,{}, {buildExitCode:code,executeExitCode:1,negative:true}),/COMPILE_FAILURE/);
});
test('missing original runtime reports cannot pass via generic nonzero exit',()=>{
 assert.throws(()=>verifyRuntime({tests:75,assertions:374,cases:[]},{tests:75,assertions:374,caseNames:[]},{buildExitCode:0,executeExitCode:1,negative:true}),/ORIGINAL_TEST/);
});
test('ledger rejects missing or duplicate summary-only profile evidence',()=>{
 const line='EXTERNALPAD_LEDGER_SUMMARY passed=13 total=13 assertions=8729 hardwareAccess=false productRun=false filesystem=private-temp-only\n';
 assert.throws(()=>verifyLedger('Build succeeded.','',{exitCode:0}),/TERMINATION_INCOMPLETE/);
 assert.throws(()=>verifyLedger(line,'',{exitCode:0}),/TERMINATION_INCOMPLETE/);
 assert.throws(()=>verifyLedger(line+line+'EXTERNALPAD_LEDGER_PASSED fixture\n','',{exitCode:0}),/ROOTS_REQUIRED/);
});
test('fixed startup compiler recipe binds declared roots and rejects unknown or malformed selections',()=>{
 const fixed={kind:'fixed-startup-return-x64-v1',msvcRoot:'C:/fixture/vc/14.44.35207',sdkRoot:'C:/fixture/sdk',sdkVersion:'10.0.26100.0',windowsRoot:'C:/Windows'};
 const text=startupToolchainPreamble(fixed);
 assert(text.includes('14.44.35207'));assert(text.includes('10.0.26100.0'));assert(text.includes('set "VSLANG=1033"'));
 assert(!text.includes('%PATH%')&&!text.includes('%INCLUDE%')&&!text.includes('%LIB%')&&!text.includes('vcvars')&&!text.includes('call '));
 const environment=startupToolchainEnvironment(fixed,{Path:'C:/unrelated/compiler',include:'C:/unrelated/include',Lib:'C:/unrelated/lib',KEEP:'retained'});
 assert(!Object.values(environment).some(value=>value.includes('unrelated')));assert(environment.PATH.includes('14.44.35207'));assert(environment.COMSPEC.endsWith('System32\\cmd.exe'));assert.equal(environment.KEEP,'retained');assert(!Object.hasOwn(environment,'Path'));
 for(const changed of [{kind:'unreviewed'},{sdkVersion:'latest'},{sdkRoot:'relative'},{msvcRoot:'C:/fixture/"bad'},{windowsRoot:'C:/%ambient%'}])assert.throws(()=>startupToolchainPreamble({...fixed,...changed}));
});
