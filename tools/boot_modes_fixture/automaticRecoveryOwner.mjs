import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';import {spawnSync} from 'node:child_process';
import {bootFixtureChildEnvironment,require} from './harness.mjs';import {extract} from '../fixtures/legion_motion_consumer/extract_main.mjs';import {calibrationToolchainPreamble} from '../fixtures/hc_reviewed_calibration/toolchain.mjs';
export async function runAutomaticRecoveryOwnerNative(out,args=[]){
 const root=process.cwd(),dir=path.join(out,'native-automatic-recovery');fs.mkdirSync(dir);const before=args.includes('--automatic-recovery-owner-before'),selection=before?'before':'all',sourceIndex=args.indexOf('--automatic-recovery-owner-source');
 assert(before===(sourceIndex>=0),'Explicit original source root is required only for before scope');const sourceRoot=before?path.resolve(args[sourceIndex+1]):root;
 const worker=args.includes("--automatic-recovery-owner-worker"),transport=args.includes("--automatic-recovery-owner-transport");assert(!(worker&&before)&&!(transport&&(worker||before)),"Choose one actual automatic recovery scope");
 const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),pin=file=>({path:file,bytes:fs.statSync(file).size,sha256:hash(fs.readFileSync(file))}),write=(name,value)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
 const bridgePath=sourceRoot+'/src/bridge/sleepRecovery.ts',mainPath=sourceRoot+'/native/main.cpp',autoPath=sourceRoot+'/native/sleep_recovery_auto.h';
 const bridge=fs.readFileSync(bridgePath,'utf8'),ts=require('typescript'),ast=ts.createSourceFile('actual-bridge.ts',bridge,ts.ScriptTarget.Latest,true),declarations=ast.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='setAutomaticSleepRecovery');assert.equal(declarations.length,1);const actualBridge=declarations[0].getText(ast);
 const memory = `
   export const calls = [];
   export const isNativeRuntime = true;
   let replyGate;
   export function holdNextSaveReply() {
     let release;
     replyGate = new Promise(resolve => { release = resolve; });
     return release;
   }
   export async function invoke(command, args) {
     if (command !== 'sleepRecovery.autoSet') throw Error('Unexpected automatic recovery bridge call');
     calls.push(structuredClone(args));
     const pendingReply = replyGate;
     replyGate = undefined;
     await pendingReply;
     return {ok: true};
   }
 `;
 const built = await require('esbuild').build({
   stdin: {
     contents: `export * from 'automatic-recovery-production'; export {calls, holdNextSaveReply} from 'automatic-recovery-memory';`,
     resolveDir: root,
     sourcefile: 'automatic-recovery-owned-bridge.ts',
     loader: 'ts',
   },
   absWorkingDir: root, bundle: true, platform: 'node', format: 'esm', write: false, metafile: true,
   plugins: [{name: 'automatic-recovery-api', setup(build) {
     build.onResolve({filter: /^automatic-recovery-production$/}, () => ({path: 'bridge', namespace: 'automatic-recovery-owned'}));
     build.onResolve({filter: /^(automatic-recovery-memory|\.\/ipc)$/}, args =>
       args.path === 'automatic-recovery-memory' || (args.namespace === 'automatic-recovery-owned' && args.importer === 'bridge')
         ? {path: 'terminal', namespace: 'automatic-recovery-owned'} : null);
     build.onLoad({filter: /^bridge$/, namespace: 'automatic-recovery-owned'}, () =>
       ({contents: bridge, loader: 'ts', resolveDir: path.join(root, 'src', 'bridge')}));
     build.onLoad({filter: /^terminal$/, namespace: 'automatic-recovery-owned'}, () => ({contents: memory, loader: 'js'}));
   }}],
 });
 const api = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
 const defaults = JSON.parse(fs.readFileSync(root+'/PowerControl/settings-defaults-v1.json','utf8'));
 const modes = [];
 for(const name of ['global','xbox','steam','xbox-steam']){
  const input=structuredClone(defaults.input);input.revision=7;const context={input,extensions:{bootModes:{schema:1,revision:3,current:name,global:{sleep:{config:{autoWakeRecovery:false}}}}}};
  const expectedBootContext=structuredClone(context);await api.setAutomaticSleepRecovery(true,{origin:'boot-mode',bootContext:context});const request=api.calls.at(-1);context.input.revision=999;if(!before)assert.deepEqual(request.bootContext,expectedBootContext);assert.equal(request.origin,'boot-mode');modes.push({mode:name,request,expectedBootContext});
 }
 await api.setAutomaticSleepRecovery(false,{}, {current:()=>true,wire:{powerScope:[1,1,1],powerPublicationRevision:1}});const ordinary=api.calls.at(-1);assert(!('bootContext'in ordinary)&&!('origin'in ordinary));
 if(!before){const count=api.calls.length;await assert.rejects(()=>api.setAutomaticSleepRecovery(true,{origin:'ordinary',bootContext:modes[0].expectedBootContext}),/INVALID_BOOT_PREFERENCE_CONTEXT/);assert.equal(api.calls.length,count);}else assert(modes.every(row=>!('bootContext'in row.request)));
 if (!before) {
   const wire = {powerScope: [1, 1, 1], powerPublicationRevision: 1};
   assert.deepEqual(ordinary, {enabled: false, ...wire});
   const callCount = api.calls.length;
   await assert.rejects(() => api.setAutomaticSleepRecovery(true, {}, {current: () => false, wire}), /电源状态已改变/);
   assert.equal(api.calls.length, callCount);
   const release = api.holdNextSaveReply();
   const save = api.setAutomaticSleepRecovery(true, {}, {current: () => true, wire});
   try {
     assert(api.getPendingAutomaticSleepRecoverySave());
     await assert.rejects(() => api.setAutomaticSleepRecovery(false, {}, {current: () => true, wire}), /正在保存/);
     assert.equal(api.calls.length, callCount + 1);
   } finally {
     release();
     await save;
   }
   assert.equal(api.getPendingAutomaticSleepRecoverySave(), undefined);
 }
 write('api-wire.json',{modes,ordinary,invalidOriginRejected:!before,beforeNativeControlInjectsDroppedContext:before});
 if(transport){const cutoffIndex=args.indexOf('--automatic-recovery-cutoff'),runCutoffEpochMs=cutoffIndex<0?undefined:Number(args[cutoffIndex+1]);const {runAutomaticRecoveryTransport}=await import('./automaticRecoveryTransport.mjs');return await runAutomaticRecoveryTransport({root,dir,actualBridge,runCutoffEpochMs,compileOnly:args.includes('--automatic-recovery-owner-transport-compile-only'),apiInputs:Object.keys(built.metafile.inputs).filter(file=>!file.startsWith('automatic-recovery-owned:')&&file!=='automatic-recovery-owned-bridge.ts')});}
 if(worker){const {runAutomaticRecoveryWorker}=await import('./automaticRecoveryWorker.mjs');return await runAutomaticRecoveryWorker({root,dir,actualBridge,apiInputs:Object.keys(built.metafile.inputs).filter(file=>!file.startsWith('automatic-recovery-owned:')&&file!=='automatic-recovery-owned-bridge.ts')});}
 const main=fs.readFileSync(mainPath,'utf8'),automatic=fs.readFileSync(autoPath,'utf8'),owner=['ymSettingsBootWriteMatches','mouseModeBootOwnerCheck'].map(name=>extract(main,name).code).join('\n'),state=extract(automatic,'State','struct').code;
 const anchor='    ipc_on("sleepRecovery.autoSet", [](const json& a) -> json {',at=main.indexOf(anchor),end=main.indexOf('\n    });',at);assert(at>0&&end>at&&main.indexOf(anchor,at+anchor.length)<0);const registration=main.slice(at,end+'\n    });'.length);
 const originals=Object.fromEntries(['reportPath','get','notify','set'].map(name=>[name,extract(automatic,name).code]));
 const replace=(text,from,to)=>{assert.equal(text.split(from).length,2,'Unique instrumentation anchor '+from);const observed=text.replace(from,to);assert.equal(observed.replace(to,from),text);return observed;};
 const observedGet=replace(originals.get,'static json get(','static json actualGet(');
 let observedSet=before?replace(originals.set,'std::lock_guard<std::mutex> serial(setMx);','std::lock_guard<std::timed_mutex> serial(setMx);'):replace(originals.set,'std::unique_lock<std::timed_mutex> serial(setMx,std::defer_lock);','ObservedSerialLock serial(setMx,std::defer_lock);');
 observedSet=replace(observedSet,'std::lock_guard<std::mutex> lock(mx);','ObservedStateLock lock(mx);');
 const source=fs.readFileSync(root+'/tools/boot_modes_fixture/automaticRecoveryOwner.cpp.in','utf8').replace('// SERIAL_MUTEX','static std::timed_mutex setMx;').replace('// ORIGINAL_STATE',state).replace('// ORIGINAL_REPORT_PATH',originals.reportPath).replace('// ORIGINAL_GET',observedGet).replace('// ORIGINAL_NOTIFY',originals.notify).replace('// ORIGINAL_SET',observedSet).replace('// ORIGINAL_OWNER',owner).replace('// ORIGINAL_REGISTRATION','static void registerAutomaticRecovery(){\n'+registration+'\n}');
 const cpp=path.join(dir,'probe.cpp'),exe=path.join(dir,'probe.exe');fs.writeFileSync(cpp,source,{flag:'wx'});write('source-segments.json',{ownerSha256:hash(owner),stateSha256:hash(state),handlerSha256:hash(registration),actualBridgeSha256:hash(actualBridge),originals:Object.fromEntries(Object.entries(originals).map(([name,text])=>[name,{sha256:hash(text),text}])),observedGetSha256:hash(observedGet),observedSetSha256:hash(observedSet),reversibleLockAndGetNameAdaptations:true});
 const apiInputs=Object.keys(built.metafile.inputs).filter(file=>!file.startsWith('automatic-recovery-owned:')&&file!=='automatic-recovery-owned-bridge.ts'),inputs=[...new Set([mainPath,bridgePath,autoPath,...['native/settings_baseline.h','native/boot_mode_preferences.h','native/sleep_steam_settle.h','native/sleep_steam_input_context.h','native/sleep_recovery_diagnostics.h','native/sleep_wake_admission.h','native/sleep_power_state.h','deps/json/json.hpp','PowerControl/settings-defaults-v1.json','tools/boot_modes_fixture/automaticRecoveryOwner.mjs','tools/boot_modes_fixture/automaticRecoveryOwner.cpp.in','tools/fixtures/legion_motion_consumer/extract_main.mjs','tools/fixtures/hc_reviewed_calibration/toolchain.mjs',...apiInputs].map(file=>path.resolve(root,file))])].map(pin);
 const command=path.join(dir,'compile.cmd');fs.writeFileSync(command,calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat')+'set "CL="\r\nset "_CL_="\r\nset "LINK="\r\nset "_LINK_="\r\ncl.exe /nologo /std:c++20 /EHsc /utf-8 /W4 /permissive- /O2 /DNDEBUG /MD /I"'+root+'/native" /I"'+root+'/deps/json" "'+cpp+'" /Fo"'+dir+'/probe.obj" /Fe"'+exe+'" /sourceDependencies "'+dir+'/dependencies.json"\r\nexit /b %errorlevel%\r\n',{flag:'wx'});
 const execute=(label,program,argv,timeout)=>{const start=performance.now(),p=spawnSync(program,argv,{cwd:dir,env:bootFixtureChildEnvironment(dir),windowsHide:true,encoding:'utf8',timeout,maxBuffer:16*1024*1024});for(const stream of ['stdout','stderr'])fs.writeFileSync(path.join(dir,label+'.'+stream+'.raw'),p[stream]??'',{flag:'wx'});write(label+'.process.json',{program,args:argv,cwd:dir,exitCode:p.status,signal:p.signal,error:p.error?.message??null,elapsedMs:performance.now()-start});assert(!p.error&&!p.signal,'Automatic recovery producer did not complete');return p;};
 write('TASK.json',{originalCase:'Decky and wake password startup writes retain boot origin and failed preference save stays visible',selection,expectedRows:before?1:640,expectedControls:before?0:11,compileLimitMs:45000,executionLimitMs:12000,inputs,generated:pin(cpp),scope:'Actual bridge module and native autoSet/state/get/notify/set/owner. Locked memory settings and inert IPC/log/work-poke terminals. No worker/recovery/Steam/OS operation.'});
 assert.equal(execute('compile','cmd.exe',['/d','/c',command],45000).status,0,'Automatic recovery original native compilation failed');const raw=path.join(dir,'observations.jsonl');fs.closeSync(fs.openSync(raw,'wx'));const execution=execute('execute',exe,[root+'/PowerControl/settings-defaults-v1.json',path.join(dir,'api-wire.json'),selection,raw],12000),actual=JSON.parse(execution.stdout);
 if(before){assert.equal(execution.status,1);assert.equal(actual.rows.length,1);assert.equal(actual.error,'expired automatic recovery reached later publication');}
 else{assert.equal(execution.status,0,actual.error);assert.equal(actual.status,'PASS');assert.equal(actual.rows.length,640);assert.equal(actual.controls.length,11);for(const row of actual.rows.filter(row=>row.stage.endsWith('-wait')))assert(row.workerJoined&&(row.stage==='serial-wait'?row.serialContentions===1:row.stateContentions===1));}
 for(const row of inputs)assert.equal(pin(row.path).sha256,row.sha256,'Automatic recovery source changed during producer '+row.path);
 const result={status:before?'EXPECTED_ORIGINAL_SEMANTIC_FAILURE':'PASS',selection,actualRows:actual.rows.length,actualControls:actual.controls.length,inputs,generated:pin(cpp),apiWire:pin(path.join(dir,'api-wire.json')),actual:pin(path.join(dir,'execute.stdout.raw')),observations:pin(raw),executable:pin(exe),realRecoverySteamOrSleepOperations:0,fullNativeMain:'NOT_RUN'};write('RESULT.json',result);return result;
}
