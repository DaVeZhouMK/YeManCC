// Actual automatic-worker callback and collector recovery fragment, inert ports.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),argv=process.argv.slice(2),arg=(k,d)=>argv.includes(k)?argv[argv.indexOf(k)+1]:d,explicitOutput=arg('--out',undefined),baseline=arg('--baseline-native',''),negative=argv.includes('--expect-baseline-failure'),hardeningNegative=argv.includes('--expect-recovery-hardening-failure');
const stickyNegative=argv.includes('--expect-sticky-ingress-failure');
const starvationOnly=argv.includes('--starvation-recovery'),sharedPowerOnly=argv.includes('--shared-power'),scopeRearmOnly=argv.includes('--scope-rearm');
assert(!stickyNegative||(sharedPowerOnly&&baseline&&!negative&&!hardeningNegative),'Sticky ingress negative requires the old Native source and --shared-power');
assert([starvationOnly,sharedPowerOnly,scopeRearmOnly].filter(Boolean).length<=1,'Conflicting HWiNFO selection; executed=0');
assert(!((sharedPowerOnly||scopeRearmOnly)&&(negative||hardeningNegative)),'Scoped selection cannot combine default failure expectations; executed=0');
for(let i=0;i<argv.length;++i){const option=argv[i];if(['--out','--baseline-native','--sdk-root'].includes(option)){assert(argv[++i]&&!argv[i].startsWith('--'),'Missing '+option+' value');}else assert(['--expect-sticky-ingress-failure','--expect-baseline-failure','--expect-recovery-hardening-failure','--starvation-recovery','--shared-power','--scope-rearm'].includes(option),'Unknown HWiNFO recovery option: '+option);}
assert(!(starvationOnly&&(negative||hardeningNegative)),'Starvation selection cannot include default-group failure expectations');

const workspace='G:/YeManCC-Work';
function workspaceInput(input){
 const real=fs.realpathSync.native(input), relative=path.relative(workspace,real);
 assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`),`Input must be inside ${workspace}: ${input}`);
 return real;
}
if(baseline)workspaceInput(baseline);
const sdkInput=arg('--sdk-root','');
const sdkRoot=sdkInput?workspaceInput(sdkInput).replaceAll('\\','/'):'';
function runFixture(evidence){
 if(evidence)for(const name of ['native-result.json','verification.json'])assert(!fs.existsSync(path.join(evidence,name)),`Refusing to overwrite existing HWiNFO receipt: ${name}`);
 return withHwinfoFixtureOutput(undefined,'recovery-epoch',(out,env)=>{
for(const key of Object.keys(env))if(/^(CL|_CL_|LINK|_LINK_|LIBPATH|VSCMD_DEBUG)$/i.test(key))delete env[key];
const sources={};
const read=name=>{const file=baseline&&fs.existsSync(path.join(baseline,name))?workspaceInput(path.join(baseline,name)):path.join(root,'native',name);const data=fs.readFileSync(file);sources['native/'+name]=crypto.createHash('sha256').update(data).digest('hex');return data.toString('utf8');};
const frozen=out+'/frozen';fs.mkdirSync(frozen+'/native',{recursive:true});fs.mkdirSync(frozen+'/deps/json',{recursive:true});const seen=new Set();function freeze(name){if(seen.has(name))return;seen.add(name);const text=read(name);fs.writeFileSync(frozen+'/native/'+name,text);for(const m of text.matchAll(/#include\s+"([^"\n]+\.h)"/g))if(fs.existsSync(root+'/native/'+m[1]))freeze(m[1]);}freeze('monitor_hwinfo_manager.h');freeze('monitor_hwinfo_recovery.h');freeze('sleep_power_state.h');freeze('sleep_power_revocation.h');fs.copyFileSync(root+'/deps/json/json.hpp',frozen+'/deps/json/json.hpp');sources['deps/json/json.hpp']=crypto.createHash('sha256').update(fs.readFileSync(root+'/deps/json/json.hpp')).digest('hex');
freeze('monitor_snapshot_contract.h');
const raw=read('main.cpp'),source=raw.replaceAll('\r\n','\n'),part=(a,b,from=0)=>{const i=source.indexOf(a,from),j=source.indexOf(b,i+a.length);assert(i>=0&&j>i,a);return source.slice(i,j);};
let globals=part('static std::atomic<bool> g_monitorHWiNFOManagementPending',source.includes('struct HWiNFOQueuedPower {')?'struct HWiNFOQueuedPower {':'static ymcc::hwinfo::Result nativeHWiNFOManage(');
for(const [name,definition] of Object.entries({g_monitorHWiNFORecoveryGeneration:'static std::atomic<unsigned long long> g_monitorHWiNFORecoveryGeneration{0};',g_monitorHWiNFODemandGeneration:'static std::atomic<unsigned long long> g_monitorHWiNFODemandGeneration{1};',g_monitorHWiNFORecoveryDemandGeneration:'static std::atomic<unsigned long long> g_monitorHWiNFORecoveryDemandGeneration{1};',g_monitorHWiNFORecoveryElevationAllowed:'static std::atomic<bool> g_monitorHWiNFORecoveryElevationAllowed{true};'}))if(!globals.includes(name))globals+='\n'+definition;
const worker=part('static bool monitorLaunchHWiNFORecovery(','\n}\n')+'\n}';
const loop=source.indexOf('static void nativeMonitorLoop() {'),start=source.indexOf('hw.gpuPinned=g_monitorGpuSelection.pinned();',loop)+'hw.gpuPinned=g_monitorGpuSelection.pinned();'.length,end=source.indexOf('        if (hwHealthy) {',start);assert(loop>0&&start>loop&&end>start);const consumer=source.slice(start,end);
const cancellation=part('static bool monitorHWiNFOCancelled(){','\n');
const gateMatch=source.slice(end,end+2400).match(/else if \((g_nativeHWiNFORecoveryArmed[^\r\n]*)\) \{/);assert(gateMatch,'collector recovery admission gate');const admission=gateMatch[1];
const manager=fs.readFileSync(frozen+'/native/monitor_hwinfo_manager.h','utf8').replaceAll('\r\n','\n');const runStart=manager.indexOf('inline Result run('),runEnd=manager.indexOf('\n}\ninline Json asJson',runStart);assert(runStart>=0&&runEnd>runStart);const actualRun=manager.slice(runStart,runEnd+2).replace('inline Result run(','inline Result actualRun(').replace('return monitorSettingsStatus(path);','return inertSettingsStatus(path);').replace('ParentPublicationReader<Operations> reader','FixturePublicationReader<Operations> reader');const transaction=fs.readFileSync(frozen+'/native/monitor_hwinfo_transaction.h','utf8');const launchStart=manager.indexOf('    void launch(const std::wstring&exe'),launchEnd=manager.indexOf('\n    bool exited()',launchStart);assert(launchStart>=0&&launchEnd>launchStart);const actualLaunch=manager.slice(launchStart,launchEnd);
let fixture=fs.readFileSync('tools/monitor_hwinfo_recovery_epoch_selftest.cpp','utf8');sources['tools/monitor_hwinfo_recovery_epoch_selftest.cpp']=crypto.createHash('sha256').update(fixture).digest('hex');sources['tools/monitor_hwinfo_recovery_epoch_selftest.mjs']=crypto.createHash('sha256').update(fs.readFileSync(import.meta.filename)).digest('hex');fixture='#define HW_RUN_HAS_PERMISSION '+Number(actualRun.includes('bool allowElevation'))+'\n#define HW_HAS_ELEVATION_RESULT '+Number(transaction.includes('elevationAttempted'))+'\n#define HW_HAS_POLICY_RECEIPT '+Number(manager.includes('inline int elevatedExitCode('))+'\n#define HW_HAS_SHELL_APARTMENT '+Number(manager.includes('struct ShellApartment'))+'\n'+fixture;const actualManager=part('static ymcc::hwinfo::Result nativeHWiNFOManage(','static bool monitorLaunchHWiNFORecovery(');
const hasQueuedScope=source.includes('struct HWiNFOQueuedPower {');
if(globals.includes('g_monitorHWiNFOCompletedAttempt')){
 const policy=part('static constexpr ULONGLONG kHwInfoRecoveryResumeWaitMs','\n')+'\n'+
   part('enum class HwInfoRecoveryDecision','static void nativeMonitorDeleteOutputs(');
 const health=part('        const unsigned long long producerAgeMs = monitorProducerAgeMs(hw.producerPollTime,','        const auto* selectedGpu=',loop);
 const response=part('        if (hwHealthy) {','        bool ac = true, hasBattery = false;',end);
 fixture='#define HW_DISCOVERY_GATE '+Number(!baseline||admission.includes('hwRecoveryBudget.missingUntil'))+'\n'+fixture;
 fixture=fixture.replace('// ACTUAL_RECOVERY_POLICY',policy)
   .replace('// ACTUAL_RECOVERY_SAMPLE',health+consumer+response);
}
const queuedScope=hasQueuedScope?part('struct HWiNFOQueuedPower {','static ymcc::hwinfo::Result nativeHWiNFOManage('):'';
fixture='#define HW_STICKY_INGRESS '+Number(hasQueuedScope)+'\n#define HW_RECOVERY_ATTEMPT '+Number(globals.includes('g_monitorHWiNFOCompletedAttempt'))+'\n'+fixture;
const readyStart=source.indexOf('static bool monitorSharedPowerReady(){');
const sharedReady=readyStart>=0?source.slice(readyStart,source.indexOf('\n',readyStart)):'static bool monitorSharedPowerReady(){return g_powerLifecycle==PowerLifecycle::Ready;}';
const hasShared=readyStart>=0;
const waitStart=source.indexOf('static bool monitorWaitForSharedPower(');
const waiter=waitStart>=0?part('static bool monitorWaitForSharedPower(','\n}\n')+'\n}':'';
const powerDelivery=source.includes('static void monitorSharedPowerChanged(){')?part('static void monitorSharedPowerChanged(){','\n}\n')+'\n}':'';
fixture='#define HW_READY_DELIVERY_FAULTS '+Number(sharedPowerOnly&&!stickyNegative)+'\n#define HW_SHARED_POWER '+Number(hasShared)+'\n'+fixture;
const scopeStart=source.indexOf('        if(previousCollectionPower.generation'),scopeEnd=source.indexOf('        previousCollectionPower=collectionPower;',scopeStart);assert(scopeStart>=0&&scopeEnd>scopeStart,'Actual collection scope reset block');fixture=fixture.replace('// ACTUAL_COLLECTION_SCOPE',source.slice(scopeStart,scopeEnd));
fixture=fixture.replace('// ACTUAL_SHARED_READY',sharedReady).replace('// ACTUAL_MANAGER',actualManager).replace('// ACTUAL_POWER_WAIT',waiter).replace('// ACTUAL_POWER_DELIVERY',powerDelivery);
fixture=fixture.replace('// ACTUAL_LAUNCH',actualLaunch).replace('// ACTUAL_RUN',actualRun).replace('// ACTUAL_GLOBALS',globals).replace('// ACTUAL_QUEUE_SCOPE',queuedScope).replace('// ACTUAL_WORKER',worker).replace('// ACTUAL_CANCELLATION',cancellation).replace('// ACTUAL_CONSUMER',consumer).replace('// ACTUAL_ADMISSION',admission);fs.writeFileSync(out+'/epoch.cpp',fixture);

if(sdkRoot)for(const directory of [sdkRoot,out])assert(!/["%\r\n]/.test(directory),'Unsupported isolated toolchain path');
const isolated=sdkRoot?(
 ['@echo off',`set "PATH=${sdkRoot}/vc/bin/Hostx64/x64;%SystemRoot%/System32"`,`set "TEMP=${out}"`,`set "TMP=${out}"`,
 `set "INCLUDE=${sdkRoot}/vc/include;${['ucrt','shared','um','winrt','cppwinrt'].map(v=>sdkRoot+'/sdk/Include/10.0.26100.0/'+v).join(';')}"`,
 `set "LIB=${sdkRoot}/vc/lib/x64;${sdkRoot}/sdk/Lib/10.0.26100.0/ucrt/x64;${sdkRoot}/sdk/Lib/10.0.26100.0/um/x64"`].join('\r\n')+'\r\n'):'';
const cmd=(isolated||calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat'))+`cl /nologo /std:c++20 /utf-8 /EHsc /MT /O2 /DUNICODE /D_UNICODE /I"${frozen}/native" /I"${frozen}/deps/json" "${out}/epoch.cpp" /Fo"${out}/epoch.obj" /Fe"${out}/epoch.exe" /sourceDependencies "${out}/dependencies.json" /link advapi32.lib shell32.lib ole32.lib\r\nexit /b %ERRORLEVEL%\r\n`;fs.writeFileSync(out+'/compile.cmd',cmd);const built=spawnSync('cmd.exe',['/d','/s','/c','""'+out+'/compile.cmd""'],{windowsHide:true,windowsVerbatimArguments:true,encoding:'utf8',timeout:60000,cwd:out,env});fs.writeFileSync(out+'/compile.log',(built.stdout??'')+(built.stderr??''));assert.equal(built.status,0,built.stdout+built.stderr);const executed=spawnSync(out+'/epoch.exe',[out+'/native-result.json',...(scopeRearmOnly?['--scope-rearm']:starvationOnly?['--starvation-recovery']:sharedPowerOnly?['--shared-power']:[])],{windowsHide:true,encoding:'utf8',timeout:10000,cwd:out,env});fs.writeFileSync(out+'/run.log',(executed.stdout??'')+(executed.stderr??''));if(executed.error)throw executed.error;const result=JSON.parse(fs.readFileSync(out+'/native-result.json','utf8'));
if(evidence)fs.copyFileSync(out+'/native-result.json',evidence+'/native-result.json',fs.constants.COPYFILE_EXCL);
if(scopeRearmOnly){assert.equal(result.selection,'scope-rearm');assert.deepEqual(result.cases.map(c=>c.name),['same-generation Ready rearms cancelled recovery','owed failure cooldown survives a new notification scope','metadata-only publication does not rearm or reset']);}
if(sharedPowerOnly){assert.equal(result.selection,'shared-power');assert.equal(result.systemPowerQueries,0);assert.equal(result.hardwareWrites,false);assert.equal(result.cases.length,stickyNegative?18:31);}
if(starvationOnly){const table=fixture.match(/static constexpr const char\* kStarvationRecoveryCaseNames\[\] = \{([\s\S]*?)\};/);assert(table,'Missing canonical HWiNFO selection table');const names=[...table[1].matchAll(/"([^"]+)"/g)].map(m=>m[1]);assert.equal(result.selection,'starvation-recovery');assert.deepEqual(result.cases.map(c=>c.name),names);}

if(stickyNegative){assert.equal(executed.status,3);assert.equal(result.error,'');assert.deepEqual(result.cases.filter(c=>!c.ok).map(c=>c.name),[
 'sticky Native revocation retires queued recovery even when all power fields match',
 'sticky revoke after a real worker completion discards its stale retry']);}
else if(hardeningNegative){assert.equal(executed.status,3);assert.equal(result.error,'');for(const name of ['one power generation keeps recovering beyond three failures','every failure including a busy mutex waits at least thirty seconds','OFF then ON retires an already queued HWiNFO worker','cancellation after mutex admission blocks all producer work','cancellation before elevation never launches a privileged child'])assert(result.cases.some(c=>c.name===name&&!c.ok),name);}else if(negative){assert.equal(executed.status,3);assert.equal(result.error,'');for(const name of ['new Ready generation restores recovery admission','old completion cannot delay the new generation','non-ready power phase cancels HWiNFO management'])assert(result.cases.some(c=>c.name===name&&!c.ok),name);}else{assert.equal(executed.status,0,JSON.stringify(result));assert(result.ok);}
const verification={ok:negative||hardeningNegative||stickyNegative?!result.ok:result.ok,baselineExpected:negative||hardeningNegative||stickyNegative,selection:scopeRearmOnly?'scope-rearm':sharedPowerOnly?'shared-power':starvationOnly?'starvation-recovery':'default',cases:result.cases.length,failures:result.cases.filter(c=>!c.ok).map(c=>c.name),sourceHashes:sources,scope:starvationOnly?'Actual production transaction only: six canonical pre-stop recovery scenarios with inert process/IO facts. Default queue/collector group NOT_RUN; no hardware/process/config writes.':'Actual production queue callback, cancellation and collector completion consumer. Queue, clock, lifecycle state and native transaction are inert inputs; no hardware/process/config writes.'};
if(evidence)fs.writeFileSync(evidence+'/verification.json',JSON.stringify(verification,null,2),{flag:'wx'});
console.log(JSON.stringify({ok:true,baselineExpected:negative||hardeningNegative||stickyNegative,selection:scopeRearmOnly?'scope-rearm':sharedPowerOnly?'shared-power':starvationOnly?'starvation-recovery':'default',cases:result.cases.length,failures:result.cases.filter(c=>!c.ok).map(c=>c.name),...(evidence?{out:evidence}:{})}));
 });
}
if(explicitOutput)withHwinfoFixtureOutput(explicitOutput,'recovery-epoch-receipt',runFixture);
else runFixture(null);
