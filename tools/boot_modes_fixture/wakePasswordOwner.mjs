import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {pathToFileURL} from 'node:url';import {spawnSync} from 'node:child_process';
import {bootFixtureChildEnvironment,require} from './harness.mjs';import {extract} from '../fixtures/legion_motion_consumer/extract_main.mjs';import {calibrationToolchainPreamble} from '../fixtures/hc_reviewed_calibration/toolchain.mjs';
function makeFailureApi(fake,replace){
 fake=fake.replace(/\r\n/g,'\n');
 let text=replace(fake,'struct FakePowerApi {',`struct FixturePowerApi {
    int extraFailWriteAt=0;
    FixturePowerApi(const std::function<bool()>& = {}){
        ac=dc=fixtureEnable?0:1;
        if(failureFault=="initial-ac-read")failReadAt=1;
        else if(failureFault=="initial-dc-read")failReadAt=2;
        else if(failureFault=="write-ac")failWriteAt=1;
        else if(failureFault=="write-dc"||failureFault=="rollback-ac"||failureFault=="rollback-dc"||failureFault=="rollback-readback"){
            failWriteAt=2;
            if(failureFault=="rollback-ac")extraFailWriteAt=3;
            if(failureFault=="rollback-dc")extraFailWriteAt=4;
            if(failureFault=="rollback-readback")failReadAt=5;
        }else if(failureFault=="stored-readback")failReadAt=3;
        else if(failureFault=="final-readback")failReadAt=5;
        else if(failureFault=="activation")failActivateAt=1;
        else check(false,"Unknown failure port selection");
    }
    ~FixturePowerApi(){powerResult={{"ac",ac},{"dc",dc},{"reads",reads},{"writes",writes},{"queries",queries},{"activations",activations}};}`);
 text=replace(text,`        if (++reads == failReadAt) return ERROR_FILE_NOT_FOUND;
        value = plugged ? ac : dc; return ERROR_SUCCESS;`,`        const DWORD error=++reads==failReadAt?ERROR_FILE_NOT_FOUND:ERROR_SUCCESS;
        if(error==ERROR_SUCCESS)value=plugged?ac:dc;
        effects.push_back("read"+std::to_string(reads));boundary("read"+std::to_string(reads));return error;`);
 text=replace(text,`        written.emplace_back(plugged, value);
        if (++writes == failWriteAt) return ERROR_ACCESS_DENIED;
        if (ignoreEnabling && value == 1) return ERROR_SUCCESS;
        if (plugged) ac = value; else dc = value;
        return ERROR_SUCCESS;`,`        written.emplace_back(plugged,value);++writes;
        const DWORD error=writes==failWriteAt||writes==extraFailWriteAt?ERROR_ACCESS_DENIED:ERROR_SUCCESS;
        if(error==ERROR_SUCCESS&&!(ignoreEnabling&&value==1)){if(plugged)ac=value;else dc=value;}
        effects.push_back(plugged?"write-ac":"write-dc");boundary("write"+std::to_string(writes));return error;`);
 text=replace(text,'++queries; active = yemanActive; return ERROR_SUCCESS;','++queries; active=yemanActive;effects.push_back("query");boundary("query");return ERROR_SUCCESS;');
 text=replace(text,`        if (++activations == failActivateAt) return ERROR_ACCESS_DENIED;
        return ERROR_SUCCESS;`,`        const DWORD error=++activations==failActivateAt?ERROR_ACCESS_DENIED:ERROR_SUCCESS;
        effects.push_back("reactivate");boundary("activate");return error;`);
 return text;
}

export async function runWakePasswordOwnerNative(out,args=[]){
 const root=process.cwd(),dir=path.join(out,'native-wake-password');fs.mkdirSync(dir);const registry=args.includes('--wake-password-owner-registry'),registryBefore=args.includes('--wake-password-owner-registry-before'),registryNegative=args.includes('--wake-password-owner-registry-negative'),registryIndex=args.indexOf('--wake-password-owner-registry-source'),registryControl=registryBefore||registryNegative,sourceRoot=registryControl?path.resolve(args[registryIndex+1]):root;assert(!registryControl||registry,'Registry control requires registry scope');assert(!(registryBefore&&registryNegative),'Select one registry control');assert(registryControl===(registryIndex>=0),'Registry controls require only their explicit source root');const before=args.includes('--wake-password-owner-before'),mutexOnly=args.includes('--wake-password-owner-mutex-only'),failures=args.includes('--wake-password-owner-failures'),failureNegative=args.includes('--wake-password-owner-failure-negative'),headerIndex=args.indexOf('--wake-password-owner-failure-header');assert(!registry||!before&&!mutexOnly&&!failures&&!failureNegative,'Registry and other wake-password scopes are mutually exclusive');assert(!failures||!before&&!mutexOnly,'Failure scope cannot combine with original or mutex-only');assert(!failureNegative||failures,'Failure negative requires failure scope');assert(failureNegative===(headerIndex>=0),'Failure negative requires only its explicit private header');assert(!(before&&mutexOnly),'Before and mutex-only are mutually exclusive');const selection=registryControl?'registry-control':registry?'registry':failureNegative?'failure-negative':failures?'failures':before?'before':mutexOnly?'mutex':'all';
 const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex'),pin=file=>({path:file,bytes:fs.statSync(file).size,sha256:hash(file)}),write=(name,value)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
 const memory="export const calls=[];export function on(){throw Error('Unexpected wake-password event subscription');}export async function invoke(command,args){if(command!=='power.wakePassword.set')throw Error('Unexpected wake-password API');calls.push(structuredClone(args));return {ok:true};}";
 const built=await require('esbuild').build({stdin:{contents:"export {wakePassword} from './src/bridge/api.ts';export {calls} from 'wake-password-memory';",resolveDir:root,sourcefile:'wake-password-owned-api.ts',loader:'ts'},absWorkingDir:root,bundle:true,platform:'node',format:'esm',write:false,metafile:true,plugins:[{name:'wake-password-api',setup(b){b.onResolve({filter:/^(wake-password-memory|\.\/ipc)$/},()=>({path:'terminal',namespace:'wake-password-owned'}));b.onLoad({filter:/.*/,namespace:'wake-password-owned'},()=>({contents:memory,loader:'ts'}));}}]});
 const module=path.join(dir,'api.mjs');fs.writeFileSync(module,built.outputFiles[0].text,{flag:'wx'});const api=await import(pathToFileURL(module));
 const powerAdmission={expectedPowerGeneration:41,expectedPowerNotificationSequence:8,powerPublicationRevision:17};
 const defaults=JSON.parse(fs.readFileSync(root+'/PowerControl/settings-defaults-v1.json','utf8')),modes=[];
 for(const name of ['global','xbox','steam','xbox-steam']){
  const input=structuredClone(defaults.input);input.revision=7;const context={input,extensions:{bootModes:{schema:1,revision:3,current:name,global:{sleep:{config:{wakePasswordEnabled:false}}}}}};
  const expectedBootContext=structuredClone(context);await api.wakePassword.set(true,{origin:'boot-mode',bootContext:context,powerAdmission});const request=api.calls.at(-1);context.input.revision=999;
  if(!before)assert.deepEqual(request.bootContext,expectedBootContext);assert.equal(request.origin,'boot-mode');modes.push({mode:name,request,expectedBootContext});
 }
 await api.wakePassword.set(false,{powerAdmission});const ordinary=api.calls.at(-1);assert.deepEqual(ordinary,{enabled:false,...powerAdmission});
 if(!before){const count=api.calls.length;await assert.rejects(async()=>api.wakePassword.set(true,{origin:'ordinary',bootContext:modes[0].expectedBootContext,powerAdmission}),/INVALID_BOOT_PREFERENCE_CONTEXT/);for(const unavailable of [null,undefined,{...powerAdmission,expectedPowerNotificationSequence:-1}])await assert.rejects(async()=>api.wakePassword.set(true,{powerAdmission:unavailable}),/电源状态/);assert.equal(api.calls.length,count);}
 let scopedOrdinary;
 if(!before){
  const scoped={...powerAdmission,expectedPowerSuspendSerial:0};
  await api.wakePassword.set(true,{powerAdmission:scoped});scopedOrdinary=api.calls.at(-1);
  assert.deepEqual(scopedOrdinary,{enabled:true,...scoped});
  const count=api.calls.length;
  await assert.rejects(async()=>api.wakePassword.set(true,{powerAdmission:{...scoped,expectedPowerSuspendSerial:-1}}),/电源状态/);
  for(const revision of [undefined,-1,1.5,Number.MAX_SAFE_INTEGER+1])
   await assert.rejects(async()=>api.wakePassword.set(true,{powerAdmission:{...scoped,powerPublicationRevision:revision}}),/电源状态/);
  assert.equal(api.calls.length,count);
 }
 write('api-wire.json',{modes,ordinary,scopedOrdinary,invalidOriginRejected:!before,beforeNativeControlInjectsDroppedContext:before});
 const main=fs.readFileSync(sourceRoot+'/native/main.cpp','utf8'),original=fs.readFileSync(root+'/tools/sleep_wake_password_selftest.cpp','utf8'),headerPath=headerIndex>=0?path.resolve(args[headerIndex+1]):sourceRoot+'/native/sleep_wake_password.h',header=fs.readFileSync(headerPath,'utf8');if(failureNegative){const current=fs.readFileSync(root+'/native/sleep_wake_password.h','utf8'),at=current.indexOf('    auto fail ='),end=current.indexOf('    };',at)+7;assert(at>0&&end>at);const block=current.slice(at,end);assert.equal(block.split('read(api,current)').length,3);assert.equal(block.split('writeIndex(true, before.ac)').length,2);assert.equal(block.split('writeIndex(false, before.dc)').length,2);const changed=block.replaceAll('read(api,current)','read(api)').replace('writeIndex(true, before.ac)','api.write(true, before.ac)').replace('writeIndex(false, before.dc)','api.write(false, before.dc)');assert.equal(header,current.slice(0,at)+changed+current.slice(end),'Negative must be exactly the current rollback owner checks removed');}if(registryNegative){const live=fs.readFileSync(root+'/native/main.cpp','utf8'),liveHeader=fs.readFileSync(root+'/native/sleep_wake_password.h','utf8');assert.equal(header,liveHeader);assert.equal(main,live.replace('ymcc::sleep_wake_password::WindowsPowerApi api(bootOwner);','ymcc::sleep_wake_password::WindowsPowerApi api;'));assert.notEqual(main,live);}if(failures||registry)fs.writeFileSync(dir+'/sleep_wake_password.h',header,{flag:'wx'});
 // Keep PCIe's quoted include on the same wake-password header as the probe.
 if(failures||registry)fs.copyFileSync(root+'/native/yeman_pcie_power_savings.h',dir+'/yeman_pcie_power_savings.h',fs.constants.COPYFILE_EXCL);
 const owner=['ymSettingsBootWriteMatches','mouseModeBootOwnerCheck'].map(name=>extract(main,name).code).join('\n');
 const worker=main.match(/^static json runQueuedWakePassword\(const json& a,[\s\S]*?^\}/m)?.[0];
 let registration,queue='';
 if(worker){
  const binder=main.match(/^static IpcFn bindWakePasswordWrite\([\s\S]*?^\}/m)?.[0];assert(binder&&main.includes('fn=ipc_withIsolationGuard(cmd,bindWakePasswordWrite(args));'));
  queue='#define YMCC_ACTUAL_WAKE_QUEUE\nstatic json runQueuedWakePassword(const json&,const std::function<bool()>&);\n'+binder+'\n';
  registration=worker;
 }else{
  assert(registryControl||before,'Current native fixture requires the queue binder');
  const anchor='    ipc_on("power.wakePassword.set", [](const json& a) -> json {',at=main.indexOf(anchor);assert(at>0&&main.indexOf(anchor,at+anchor.length)<0);const end=main.indexOf('\n    });',at);assert(end>at);registration=main.slice(at,end+'\n    });'.length);
 }
 const originalLock="std::lock_guard<std::mutex> lock(ymcc::sleep_wake_password::transactionMutex);",observedLock="ObservedOwnerLock lock(ymcc::sleep_wake_password::transactionMutex);";assert.equal(registration.split(originalLock).length,2);const instrumentedRegistration=registration.replace(originalLock,observedLock);assert.equal(instrumentedRegistration.replace(observedLock,originalLock),registration);
 const fake=extract(original,'FakePowerApi','struct').code,checkAndGuid=['check','guidText'].map(name=>extract(original,name).code).join('\n');
 const bodyStart=original.indexOf('        std::vector<std::string> cases;'),bodyEnd=original.indexOf('        json live = nullptr;',bodyStart);
 assert(bodyStart>0&&bodyEnd>bodyStart&&original.indexOf('        if (liveReadOnly) {',bodyEnd)>bodyEnd);
 const legacy=original.slice(bodyStart,bodyEnd),legacyCaseCount=(legacy.match(/cases\.push_back\(/g)||[]).length;
 assert(!legacy.includes('WindowsPowerApi'),'Only memory controls may enter the fixture');
 const replace=(source,from,to)=>{assert.equal(source.split(from).length,2,'Wake-password instrumentation anchor '+from);return source.replace(from,to);};
 let observed=replace(fake,'struct FakePowerApi {','struct FixturePowerApi {\n FixturePowerApi(const std::function<bool()>& = {}){ac=dc=fixtureEnable?0:1;}\n ~FixturePowerApi(){powerResult={{"ac",ac},{"dc",dc},{"reads",reads},{"writes",writes},{"queries",queries},{"activations",activations}};}');
 observed=replace(observed,'value = plugged ? ac : dc; return ERROR_SUCCESS;','value = plugged ? ac : dc; boundary("read"+std::to_string(reads));return ERROR_SUCCESS;');
 observed=replace(observed,'if (plugged) ac = value; else dc = value;','if (plugged) ac = value; else dc = value;effects.push_back(plugged?"write-ac":"write-dc");boundary("write"+std::to_string(writes));');
 observed=replace(observed,'++queries; active = yemanActive; return ERROR_SUCCESS;','++queries; active = yemanActive;boundary("query");return ERROR_SUCCESS;');
 observed=replace(observed,'if (++activations == failActivateAt) return ERROR_ACCESS_DENIED;','if (++activations == failActivateAt) return ERROR_ACCESS_DENIED;effects.push_back("reactivate");boundary("activate");');
 if(failures)observed=makeFailureApi(fake,replace);
 let source=fs.readFileSync(root+'/tools/boot_modes_fixture/wakePasswordOwner.cpp.in','utf8').replace('// ORIGINAL_OWNER',owner).replace('// ORIGINAL_CHECK_AND_GUID',checkAndGuid).replace('// ORIGINAL_FAKE_POWER_API',fake).replace('// INSTRUMENTED_FAKE_POWER_API',observed).replace('// ORIGINAL_QUEUE',queue).replace('// ORIGINAL_REGISTRATION',worker?instrumentedRegistration+'\nstatic void registerWakePassword(){ipc_on("power.wakePassword.set",[](const json& args){return bindWakePasswordWrite(args)(args);});}':'static void registerWakePassword(){\n'+instrumentedRegistration+'\n}').replace('// ORIGINAL_LEGACY_CONTROLS',legacy).replace('// ORIGINAL_FAILURE_CASES',failures?fs.readFileSync(root+'/tools/boot_modes_fixture/wakePasswordFailures.cpp.in','utf8'):'');if(registry){const parts=fs.readFileSync(root+'/tools/boot_modes_fixture/wakePasswordRegistry.cpp.in','utf8').split('// REGISTRY_DECLARATIONS_END');assert.equal(parts.length,2);source=replace(source,'#include "sleep_wake_password.h"',parts[0]);source=replace(source,'#define WindowsPowerApi FixturePowerApi','// Actual WindowsPowerApi; only fixed Win32 endpoints are private memory ports.');source=source.replace('// ORIGINAL_REGISTRY_CASES',parts[1]);}else source=source.replace('// ORIGINAL_REGISTRY_CASES','');
 const cpp=path.join(dir,'probe.cpp'),exe=path.join(dir,'probe.exe');fs.writeFileSync(cpp,source,{flag:'wx'});
 const apiInputs=Object.keys(built.metafile.inputs).filter(file=>!file.startsWith('wake-password-owned:')&&file!=='wake-password-owned-api.ts'),inputs=[...new Set(['native/main.cpp','native/sleep_wake_password.h','native/yeman_pcie_power_savings.h','native/settings_baseline.h','native/boot_mode_preferences.h','deps/json/json.hpp','PowerControl/settings-defaults-v1.json','tools/sleep_wake_password_selftest.cpp','tools/boot_modes_fixture/wakePasswordOwner.mjs','tools/boot_modes_fixture/wakePasswordOwner.cpp.in',...(failures?['tools/boot_modes_fixture/wakePasswordFailures.cpp.in',...(failureNegative?[headerPath]:[])]:[]),...(registry?['tools/boot_modes_fixture/wakePasswordRegistry.cpp.in',...(registryControl?[sourceRoot+'/native/main.cpp',headerPath]:[])]:[]),'tools/fixtures/legion_motion_consumer/extract_main.mjs','tools/fixtures/hc_reviewed_calibration/toolchain.mjs',...apiInputs])].map(file=>pin(path.resolve(root,file)));
 write('source-segments.json',{ownerSha256:createHash('sha256').update(owner).digest('hex'),instrumentedHandlerSha256:createHash('sha256').update(instrumentedRegistration).digest('hex'),reversibleLockAdaptation:true,handlerSha256:createHash('sha256').update(registration).digest('hex'),fakeSha256:createHash('sha256').update(fake).digest('hex'),instrumentedFakeSha256:createHash('sha256').update(observed).digest('hex'),legacySha256:createHash('sha256').update(legacy).digest('hex'),legacyCaseCount,headerSha256:createHash('sha256').update(header).digest('hex')});
 const command=path.join(dir,'compile.cmd');fs.writeFileSync(command,(process.env.YMCC_WAKE_PASSWORD_PRECONFIGURED_MSVC==='1'?'@echo off\r\n':calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat'))+'set "CL="\r\nset "_CL_="\r\nset "LINK="\r\nset "_LINK_="\r\ncl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /permissive- /O2 /DNDEBUG '+(process.env.YMCC_WAKE_PASSWORD_PRECONFIGURED_MSVC==='1'?'/MT ':'/MD ')+(registry?'/DYMCC_WAKE_PASSWORD_REGISTRY_CASES ':failures?'/DYMCC_WAKE_PASSWORD_FAILURE_CASES ':'')+'/I"'+root+'/native" /I"'+root+'/deps/json" "'+cpp+'" /Fo"'+dir+'/probe.obj" /Fe"'+exe+'" /sourceDependencies "'+dir+'/dependencies.json" /link ole32.lib\r\nexit /b %errorlevel%\r\n',{flag:'wx'});
 const execute=(label,program,argv,timeout)=>{const start=performance.now(),p=spawnSync(program,argv,{cwd:dir,env:bootFixtureChildEnvironment(dir),windowsHide:true,encoding:'utf8',timeout,maxBuffer:16*1024*1024});for(const stream of ['stdout','stderr'])fs.writeFileSync(path.join(dir,label+'.'+stream+'.raw'),p[stream]??'',{flag:'wx'});write(label+'.process.json',{program,args:argv,cwd:dir,exitCode:p.status,signal:p.signal,error:p.error?.message??null,elapsedMs:performance.now()-start});assert(!p.error&&!p.signal,'Wake-password producer did not complete');return p;};
 write('TASK.json',{originalCase:'Decky and wake password startup writes retain boot origin and failed preference save stays visible',selection,expectedRows:registryControl?1:registry?64:failureNegative?1:failures?5312:before?1:mutexOnly?64:960,expectedControls:registryControl?0:registry?1:failureNegative?1:failures?80:before||mutexOnly?0:6,compileLimitMs:45000,executionLimitMs:12000,inputs,generated:pin(cpp),scope:registry?'Actual WindowsPowerApi and native owner handler; fixed Reg/Power calls intercepted by owned memory endpoints. Actual adapter RAII key/GUID cleanup; no real HKLM or power operations.':failures?'Actual API/native handler/header/owner failure and rollback boundaries; original FakePowerApi extended only as inert error ports. Existing ordinary controls not executed. No Windows power API or real settings.':'Actual API, original native handler/header/owner and original ordinary FakePowerApi tests; memory settings and OS leaves only. No real fixed-plan read or write. Before native explicitly restores dropped context to isolate native defect.'});
 assert.equal(execute('compile','cmd.exe',['/d','/c',command],45000).status,0,'Wake-password original native compilation failed');
 const raw=path.join(dir,'observations.jsonl');fs.closeSync(fs.openSync(raw,'wx'));const execution=execute('execute',exe,[root+'/PowerControl/settings-defaults-v1.json',path.join(dir,'api-wire.json'),selection,raw],12000),actual=JSON.parse(execution.stdout);
 if(registry){if(registryControl){assert.equal(execution.status,1);assert.equal(actual.rows.length,1);assert.equal(actual.controls.length,0);assert.equal(actual.error,'expired registry adapter reached later system call');assert(actual.rows[0].lateEffects.includes('registry-set'));}else{assert.equal(execution.status,0,actual.error);assert.equal(actual.rows.length,64);assert.equal(actual.controls.length,1);assert(actual.rows.every(row=>row.registry.activeKeys===0&&row.registry.activeAllocations===0));}}else if(failures){if(failureNegative){assert.equal(execution.status,1);assert.equal(actual.rows.length,1);assert.equal(actual.controls.length,1);assert.equal(actual.error,'expired wake-password failure path reached later API or preference effect');assert(actual.rows[0].lateEffects.length>0);}else{assert.equal(execution.status,0,actual.error);assert.equal(actual.status,'PASS');assert.equal(actual.rows.length,5312);assert.equal(actual.controls.length,80);const unique=new Set(actual.rows.map(row=>[row.mode,row.enabled,row.fault,row.stage,row.kind].join('|')));assert.equal(unique.size,actual.rows.length);}}else if(before){assert.equal(execution.status,1);assert.equal(actual.rows.length,1);assert.equal(actual.error,'expired wake-password request reached later effect');assert(modes.every(row=>!('bootContext'in row.request)));}
 else{assert.equal(execution.status,0,actual.error);assert.equal(actual.status,'PASS');assert.equal(actual.rows.length,mutexOnly?64:960);assert.equal(actual.controls.length,mutexOnly?0:6);assert.equal(actual.publicRows.length,mutexOnly?0:worker?21:16);for(const row of actual.rows.filter(row=>row.stage==='mutex'))assert(row.contentionCount===1&&row.workerJoined===true);if(!mutexOnly)assert.equal(actual.controls[0].cases.length,legacyCaseCount);}
 for(const row of inputs)assert.equal(hash(row.path),row.sha256,'Wake-password input changed during producer '+row.path);
 const result={status:registryBefore?'EXPECTED_ORIGINAL_REGISTRY_OWNER_FAILURE':registryNegative?'EXPECTED_CURRENT_REGISTRY_BINDING_MUTATION_DETECTED':failureNegative?'EXPECTED_CURRENT_ROLLBACK_GUARD_MUTATION_DETECTED':before?'EXPECTED_ORIGINAL_SEMANTIC_FAILURE':'PASS',selection,actualRows:actual.rows.length,actualControls:actual.controls.length,publicRows:actual.publicRows?.length??0,ordinaryOriginalCases:before||mutexOnly||failures||registry?0:legacyCaseCount,inputs,generated:pin(cpp),apiWire:pin(path.join(dir,'api-wire.json')),actual:pin(path.join(dir,'execute.stdout.raw')),observations:pin(raw),executable:pin(exe),realPowerApiOperations:0,fullNativeMain:'NOT_RUN'};write('RESULT.json',result);return result;
}
