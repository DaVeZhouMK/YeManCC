import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import path from'node:path';
import{REPO,FIXTURE,MODULE,sourceFiles,toolchain,read,checkPlan,generateEndpoint,identityFault,exactJobClass,verifyJobReceipt}from'../../../fixtures/battery_native_host_roundtrip/contract.mjs';
import{getBatteryNativeHostRoundtripConsumerAdapters}from'./adapter.mjs';
import{bootFixtureChildEnvironment,createFixtureCaseScratch}from'../../../boot_modes_fixture/harness.mjs';
test('all 14 original positive/error cases plus exact original-assertion source fault are mandatory',()=>{const p=read(path.join(REPO,FIXTURE,'cases.json'));checkPlan(p);for(const mutated of[{...p,positiveCases:13},{...p,cases:p.cases.slice(0,-1)},{...p,cases:p.cases.map((r,i)=>i===14?{...r,expectedExit:0}:r)}])assert.throws(()=>checkPlan(mutated));});
test('current complete Host request block preserves actual hello/protocol/dispatch and excludes Main/Serve',()=>{const source=fs.readFileSync(path.join(REPO,'native/BatteryHost/Program.cs'),'utf8'),r=generateEndpoint(source);assert.ok(r.text.includes(r.chunk));assert.ok(!r.text.includes('static int Main')&&!r.text.includes('Task Serve'));assert.throws(()=>generateEndpoint(source.replace('RuntimeContract.Validate(root)','/* missing actual validation */')));});
test('identity fault changes only current matchingHost and refuses a missing current contract field',()=>{const source=fs.readFileSync(path.join(REPO,'native/battery_charge_client.h'),'utf8'),r=identityFault(source);assert.equal(source.replace(r.before,r.after),r.source);assert.ok(r.source.includes('private semantic fault'));assert.throws(()=>identityFault(source.replace('kHostProtocol&&hello.value','differentField&&hello.value')));});
test('exact existing owned Job class is reused; lost class cannot become an unowned child',()=>{const source=fs.readFileSync(path.join(REPO,'tools/ymcc_sim/global/host-process.ps1'),'utf8'),r=exactJobClass(source);assert.ok(source.includes(r)&&r.includes('AssignProcessToJobObject')&&r.includes('0x00002000'));assert.throws(()=>exactJobClass(source.replace('public sealed class YmccGlobalOwnedJob','different class')));});
test('descriptor declares all current source members and complete pinned tools under 1024',()=>{const[r]=getBatteryNativeHostRoundtripConsumerAdapters();assert.equal(r.id,'battery.native-host-roundtrip-consumer');assert.ok(r.evidenceInputs.includes('native/BatteryHostTests/Program.cs')&&r.evidenceInputs.includes('native/BatteryHostTests/InProcessFixture.cs')&&r.evidenceInputs.includes('native/battery_charge_client.h')&&r.evidenceInputs.includes('tools/battery_charge_transport_selftest.cpp')); assert.equal(r.artifactInputs.length,toolchain().files.length);assert.ok(r.artifactInputs.length<=1024&&r.artifactInputs.length>800);assert.equal(new Set(r.evidenceInputs).size,r.evidenceInputs.length);assert.ok(sourceFiles().every(p=>fs.existsSync(path.join(REPO,p))));});
test('reusable new sources contain no previous D workspace or generated historical imports',()=>{for(const relative of sourceFiles().filter(p=>p.startsWith(MODULE+'/')||p.startsWith(FIXTURE+'/'))){if(!/\.(mjs|cs|cpp|hpp)$/.test(relative))continue;const text=fs.readFileSync(path.join(REPO,relative),'utf8');assert.ok(!/D:[/\\].*(?:Codex|work)/i.test(text),'historical workspace import '+relative);}});

test('independent executor instances preserve each actual command PID and exit row',async t=>{
 const {executor}=await import('../../../fixtures/battery_native_host_roundtrip/execute.mjs');
 const scratch=createFixtureCaseScratch('G:/YeManCC-Work/Testing/YMCC/Workspace'),{root}=scratch;
 t.after(()=>scratch.remove());
 const env=bootFixtureChildEnvironment(root);
 for(const label of ['first-owner','second-owner']){
  const script='process.stdout.write(JSON.stringify({label:process.argv[1],temp:process.env.TEMP}))';
  executor(root,[])(label,process.execPath,['-e',script,label],{env});
 }
 for(const label of ['first-owner','second-owner']){
  const r=read(path.join(root,'processes',label+'.json'));
  assert.equal(r.exitCode,0);assert.equal(r.natural,true);assert.ok(r.pid>0);
  assert.deepEqual(read(r.stdout),{label,temp:root});
 }
 assert.ok(!fs.existsSync(path.join(root,'process-ledger.json')));
});

test('owned Job receipt rejects missing/wrong-case/forced/unfinished children',()=>{const scope={nonce:'case-token',root:path.resolve('owned-case')},ok={status:'PASS',nonce:scope.nonce,root:scope.root,workerPid:123,workerExitCode:0,natural:true,forcedTermination:false,jobAssignedBeforeGate:true};assert.equal(verifyJobReceipt(ok,scope),ok);for(const r of[null,{...ok,nonce:'different'},{...ok,workerExitCode:null},{...ok,forcedTermination:true},{...ok,jobAssignedBeforeGate:false}])assert.throws(()=>verifyJobReceipt(r,scope));});
