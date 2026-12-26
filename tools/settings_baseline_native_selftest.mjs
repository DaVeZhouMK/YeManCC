// Reproducible isolated current-native configuration baseline consumer.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync, execFile } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import {pathToFileURL} from 'node:url';
import {pinBaselineBuild} from './fixtures/baseline_build_storage.mjs';
import {fixtureOutputDirectory} from './boot_modes_fixture/harness.mjs';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(), evidence=process.env.YMCC_BASELINE_EVIDENCE;
const retention=process.env.YMCC_BASELINE_KEEP_EXE;
if(retention!==undefined&&retention!=='1')throw Error('Use YMCC_BASELINE_KEEP_EXE=1 with explicit output');
const keepExe=retention==='1';
const virtualStartWriteFailure=process.argv.includes('--virtual-start-write-failure');
const quickAppList=process.argv.includes('--quick-app-list');
if(quickAppList&&process.argv.length!==3)throw Error('quick-app-list requires its own exclusive scope');
const fanPreset=process.argv.includes('--fan-preset');
const fanBootCas=process.argv.includes('--fan-boot-cas');
if(fanBootCas&&process.argv.length!==3)throw Error('fan-boot-cas requires its own exclusive scope');
const wallpaperPositionCas=process.argv.includes('--wallpaper-position-cas');
if(wallpaperPositionCas&&process.argv.length!==3)throw Error('wallpaper-position-cas requires its own exclusive scope');
const keyFeedbackCas=process.argv.includes('--key-feedback-cas');
if(keyFeedbackCas&&process.argv.length!==3)throw Error('key-feedback-cas requires its own exclusive scope');
if(fanPreset&&process.argv.length!==3)throw Error('fan-preset requires its own exclusive scope');
const controllerLighting=process.argv.includes('--controller-lighting');
if(controllerLighting&&process.argv.length!==3)throw Error('controller-lighting requires its own exclusive scope');
const monitorUnderlay=process.argv.includes('--monitor-underlay');
const monitorEditor=process.argv.includes('--monitor-editor');
if(monitorEditor&&process.argv.length!==3)throw Error('monitor-editor requires its own exclusive scope');
if(monitorUnderlay&&process.argv.length!==3)throw Error('monitor-underlay requires its own exclusive scope');
if(virtualStartWriteFailure&&process.argv.length!==3)throw Error('virtual-start-write-failure requires its own exclusive scope');
const inputRuntimePower=process.argv.includes('--input-runtime-power');
const upgradeBoundaries=process.argv.includes('--upgrade-boundaries');
const {calibrationToolchainPreamble}=await import(pathToFileURL(path.join(root,'tools/fixtures/hc_reviewed_calibration/toolchain.mjs')).href);
const serialConfigOnly=process.argv.includes('--serial-config'),sourceMainCandidate=process.argv.includes('--source-main');
const cleanupOnly=process.argv.includes('--cleanup-history'),sectionCacheOnly=process.argv.includes('--section-cache'),caseAt=process.argv.indexOf('--case');
if(serialConfigOnly&&(cleanupOnly||sectionCacheOnly))throw Error('serial-config requires its own exclusive scope');
if(cleanupOnly&&sectionCacheOnly)throw Error('section-cache and cleanup-history scopes are exclusive');
const candidateAt=process.argv.indexOf('--section-cache-candidate');
if(candidateAt>=0&&(!sectionCacheOnly||!process.argv[candidateAt+1]||process.argv[candidateAt+1].startsWith('--')))throw Error('section-cache-candidate requires explicit --section-cache and a file');
if(upgradeBoundaries&&(cleanupOnly||sectionCacheOnly||serialConfigOnly||sourceMainCandidate))throw Error('upgrade-boundaries requires its own exclusive scope');
if(inputRuntimePower&&[cleanupOnly,sectionCacheOnly,serialConfigOnly,upgradeBoundaries,sourceMainCandidate].some(Boolean))throw Error('input-runtime-power requires exclusive scope');
if(caseAt>=0&&(!(cleanupOnly||upgradeBoundaries||inputRuntimePower)||!process.argv[caseAt+1]))throw Error('Exact case requires explicit original scope');
const selectedCase=caseAt>=0?process.argv[caseAt+1]:null;
async function runBaseline(evidence,monitorTools,execute=spawnSync){
if(!evidence)throw Error('Set YMCC_BASELINE_EVIDENCE to an owned isolated evidence directory');
const out=fixtureOutputDirectory(evidence), sourceRoot=path.resolve(root);
if(out===sourceRoot||out.toLowerCase().startsWith(path.join(sourceRoot,'PowerControl').toLowerCase()+path.sep))throw Error('Evidence directory cannot overwrite configuration sources');
const setup=monitorTools?.cl||process.env.YMCC_BASELINE_ENV_CMD||'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat';
if(!fs.existsSync(setup)||/["%\r\n]/.test(setup))throw Error('Invalid explicit compiler environment');
for(const value of [root,out])if(/["%\r\n]/.test(value))throw Error('Unsupported shell path');
// Preparation reserves the generated source exclusively and refuses nonempty evidence.
await import('./settings_baseline_native_prepare.mjs');
const runtimeTemp=path.join(out,'runtime-temp');fs.mkdirSync(runtimeTemp);
const processEnvironment=Object.fromEntries(Object.entries(process.env).filter(([key])=>!['TEMP','TMP','TMPDIR','YMCC_BASELINE_EVIDENCE'].includes(key.toUpperCase())));
Object.assign(processEnvironment,{TEMP:runtimeTemp,TMP:runtimeTemp,TMPDIR:runtimeTemp,YMCC_BASELINE_EVIDENCE:out});
if(monitorTools){
 const override=new Set(['path','include','lib','libpath','cl','_cl_','link','_link_']);
 for(const key of Object.keys(processEnvironment))if(override.has(key.toLowerCase()))delete processEnvironment[key];
 Object.assign(processEnvironment,{PATH:[monitorTools.bin,path.join(process.env.SystemRoot||'C:/Windows','System32')].join(';'),
  INCLUDE:monitorTools.includes.join(';'),LIB:monitorTools.libraries.join(';')});
}
const runRecorded=(name,program,args,options)=>{
  const startedAtUtc=new Date().toISOString(),started=performance.now();
  const value=execute(program,args,{...options,env:processEnvironment});
  fs.writeFileSync(path.join(out,name+'-process.json'),JSON.stringify({program,args,cwd:options.cwd,startedAtUtc,endedAtUtc:new Date().toISOString(),elapsedMs:performance.now()-started,pid:value.pid??null,exitCode:value.status,signal:value.signal??null,error:value.error?.message??null,budgetMs:options.timeout,temporaryEnvironment:{TEMP:runtimeTemp,TMP:runtimeTemp,TMPDIR:runtimeTemp}},null,2)+'\n');
  return value;
};
const inputs=JSON.parse(fs.readFileSync(path.join(out,'native-source-inputs.json'),'utf8'));
const before=fs.readFileSync(path.join(out,'settings-baseline-native.cpp'));
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');

const environmentInputs=(monitorTools?[setup,path.join(monitorTools.bin,'link.exe')]:[setup,path.join(root,'tools/fixtures/hc_reviewed_calibration/toolchain.mjs')]).map(file=>({path:path.resolve(file),sha256:sha(fs.readFileSync(file))}));
const verifyInputs=()=>{
 for(const input of [...inputs,...environmentInputs])if(sha(fs.readFileSync(path.isAbsolute(input.path)?input.path:path.join(root,input.path)))!==input.sha256)throw Error('NATIVE_BASELINE_INPUT_CHANGED '+input.path);
 if(sha(fs.readFileSync(path.join(out,'settings-baseline-native.cpp')))!==sha(before))throw Error('NATIVE_BASELINE_GENERATED_INPUT_CHANGED');
};
// Explicit private candidates must retain the bytes selected by prepare, both
// before compilation and after execution, including an expected semantic FAIL.
verifyInputs();
let commandPreamble='', built;
const source=path.join(out,'settings-baseline-native.cpp'), executable=path.join(out,'settings-baseline-native.exe');
const compileOptions={cwd:out,encoding:'utf8',timeout:120000,windowsHide:true};
if(monitorTools){
 built=runRecorded('compile',setup,['/nologo','/EHsc','/std:c++20','/utf-8','/O1','/sourceDependencies',
  path.join(out,'source-dependencies.json'),`/I${path.join(root,'native')}`,`/I${path.join(root,'deps/json')}`,
  source,`/Fe:${executable}`,`/Fo:${path.join(out,'settings-baseline-native.obj')}`],compileOptions);
}else{
 commandPreamble=process.env.YMCC_BASELINE_ENV_CMD?`@echo off\r\ncall "${setup}" >nul\r\nif errorlevel 1 exit /b 1\r\n`:calibrationToolchainPreamble(setup);
 const command=`${commandPreamble}cl /nologo /EHsc /std:c++20 /utf-8 /O1 /sourceDependencies "${path.join(out,'source-dependencies.json')}" /I"${path.join(root,'native')}" /I"${path.join(root,'deps/json')}" "${source}" /Fe:"${executable}" /Fo:"${path.join(out,'settings-baseline-native.obj')}"\r\nexit /b %errorlevel%\r\n`;
 const driver=path.join(out,'compile.cmd');fs.writeFileSync(driver,command);
 built=runRecorded('compile',process.env.ComSpec||'cmd.exe',['/d','/c',driver],compileOptions);
}
const diagnostics=(built.stdout||'')+(built.stderr||'');
fs.writeFileSync(path.join(out,'compile.log'),diagnostics);
if(built.status!==0)throw Error('NATIVE_BASELINE_COMPILE_FAILED '+(built.error?.message||built.status)+(monitorTools?'\n'+diagnostics.slice(-3500):''));
const artifacts=pinBaselineBuild(out);
artifacts.releaseObject();
verifyInputs();
const nativeArgs=[path.join(root,'PowerControl/settings-defaults-v1.json')];
if(keyFeedbackCas){
 const owned=path.join(out,'owned'),file=path.join(owned,'key-feedback-test.json'),backup=file+'.bak';
 fs.mkdirSync(owned);
 const mutex=crypto.randomBytes(16).toString('hex');
 const policy={sound:true,volume:40,soundIntensity:1,vibration:false,intensity:1};
 const seed={schemaVersion:1,ui:{keyFeedback:{...policy,future:{keep:true}},opaque:9},gamepad:{feedback:{vibrationStrength:37}}};
 const snapshot=()=>[file,backup].map(name=>fs.readFileSync(name,'utf8'));
 const set=value=>{
  fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));
  fs.writeFileSync(backup,'  '+JSON.stringify(seed)+'\n');
 };
 const assert=(value,message)=>{if(!value)throw Error(message);};
 const program=path.join(out,'settings-baseline-native.exe'),cases=[];
 const run=request=>new Promise((resolve,reject)=>{
  const child=execFile(program,[...nativeArgs,'--key-feedback-cas',owned,mutex,JSON.stringify(request)],
   {cwd:out,env:processEnvironment,windowsHide:true,timeout:10000},(error,stdout,stderr)=>{
    if(error)return reject(new Error(stderr||error.message));
    try{const row=JSON.parse(stdout);assert(row.pid===child.pid,'writer PID mismatch');resolve(row);}catch(error){reject(error);}
   });
 });
 const power={powerScope:[7,3,19],powerPublicationRevision:11};
 const request=(channel,level,expected=policy)=>({channel,level,expected,...power});
 const unchanged=async(name,call,status)=>{
  const before=snapshot(),row=await run(call);
  assert(row.receipt.status===status&&JSON.stringify(snapshot())===JSON.stringify(before),name);
  cases.push({name,...row});
  return row.receipt;
 };
 const disk=()=>JSON.parse(snapshot()[0]);
 set(seed);
 await unchanged('missing key feedback power scope never writes', {channel:'sound',level:2,expected:policy}, 'invalid-request');
 await unchanged('superseded key feedback publication never writes', {...request('sound',2),powerPublicationRevision:10}, 'power-superseded');
 await unchanged('key feedback retires before backup replacement', {...request('sound',2),fixtureRetireOnFlush:1}, 'power-superseded');
 const beforeMain=fs.readFileSync(file,'utf8');
 const retired=await run({...request('vibration',2),fixtureRetireOnFlush:2});
 assert(retired.receipt.status==='power-superseded'&&fs.readFileSync(file,'utf8')===beforeMain,'key feedback retires before main replacement');
 cases.push({name:'key feedback retires before main replacement',...retired});
 const same=await Promise.all([run(request('sound',0)),run(request('sound',2))]);
 assert(new Set(same.map(row=>row.pid)).size===2,'distinct writers required');
 const win=same.find(row=>row.receipt.status==='changed'),loss=same.find(row=>row.receipt.status==='conflict');
 assert(win&&loss&&win.receipt.policy.soundIntensity===disk().ui.keyFeedback.soundIntensity&&
  loss.receipt.policy.soundIntensity===win.receipt.policy.soundIntensity,'same channel must have exactly one winner');
 cases.push({name:'same channel contention',writers:same});

 set(seed);
 const separate=await Promise.all([run(request('sound',2)),run(request('vibration',0))]);
 const saved=disk();
 assert(new Set(separate.map(row=>row.pid)).size===2&&separate.every(row=>row.receipt.status==='changed'), 'independent channels may merge');
 assert(saved.ui.keyFeedback.soundIntensity===2&&saved.ui.keyFeedback.vibration===true&&saved.ui.keyFeedback.intensity===0&&
  saved.ui.keyFeedback.future.keep&&saved.ui.opaque===9&&saved.gamepad.feedback.vibrationStrength===37,'must preserve the rest of the document');
 cases.push({name:'independent channel contention',writers:separate});
 await unchanged('stale shutdown does not touch main or backup',request('sound',-1),'conflict');
 await unchanged('already settled tier does not touch main or backup',request('sound',2,{...policy,soundIntensity:2}),'unchanged');

 set({...seed,ui:{...seed.ui,keyFeedback:{...seed.ui.keyFeedback,volume:0}}});
 const zero=await unchanged('new zero gain is not a valid baseline for a stale write',request('sound',2),'conflict');
 assert(zero.policy.volume===0,'conflict reports actual zero gain');
 const enable=await run(request('sound',1,{...policy,volume:0}));
 assert(enable.receipt.status==='changed'&&enable.receipt.policy.volume===100&&disk().ui.keyFeedback.volume===100,'explicit tier restores confirmed zero gain');
 cases.push({name:'explicit enable from confirmed zero',...enable});

 set({schemaVersion:1,ui:{keyFeedback:{future:4}}});
 const omitted=await run(request('vibration',2,{...policy,volume:100}));
 assert(omitted.receipt.status==='changed'&&disk().ui.keyFeedback.future===4&&!Object.hasOwn(disk().ui.keyFeedback,'sound'),'legacy omissions use defaults without materializing other keys');
 cases.push({name:'legacy omissions',...omitted});
 await unchanged('reject invalid channel',request('global',1),'invalid-request');
 await unchanged('reject invalid level',request('sound',3),'invalid-request');
 await unchanged('reject malformed baseline',request('sound',1,{...policy,volume:'40'}),'invalid-request');
 set({...seed,ui:{...seed.ui,keyFeedback:{...seed.ui.keyFeedback,volume:'40'}}});
 await unchanged('malformed stored field never written over',request('sound',2),'unavailable');
 set('{broken');
 await unchanged('broken main is not silently recovered by a tier change',request('sound',2),'unavailable');
 verifyInputs();
 fs.writeFileSync(path.join(out,'key-feedback-cas-result.json'),JSON.stringify({status:'PASS',cases,installedSettingsWritten:false,
  generatedConsumerSha256:sha(before),executableSha256:artifacts.executableSha256,...artifacts.retire(keepExe)},null,2),{flag:'wx'});
 console.log(`PASS native key feedback CAS: ${cases.length} cases`);
 return;
}
if(wallpaperPositionCas){
 const owned=path.join(out,'owned'),file=path.join(owned,'wallpaper-position-test.json'),backup=file+'.bak';
 fs.mkdirSync(owned);
 const mutex=crypto.randomBytes(16).toString('hex');
 const seed={schemaVersion:1,ui:{backgroundPositionX:50,backgroundPositionY:50,opaque:9},extensions:{unrelated:{keep:true}}};
 const snapshot=()=>[fs.readFileSync(file,'utf8'),fs.readFileSync(backup,'utf8')];
 const set=value=>{fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));fs.writeFileSync(backup,JSON.stringify(seed));};
 const assert=(value,message)=>{if(!value)throw Error(message);};
 const program=path.join(out,'settings-baseline-native.exe'),cases=[];
 const run=request=>new Promise((resolve,reject)=>{
  const args=[...nativeArgs,'--wallpaper-position-cas',owned,mutex,JSON.stringify(request)];
  const child=execFile(program,args,{cwd:out,env:processEnvironment,windowsHide:true,timeout:10000},(error,stdout,stderr)=>{
   if(error)return reject(new Error(stderr||error.message));
   try{const row=JSON.parse(stdout);assert(row.pid===child.pid,'writer PID mismatch');resolve(row);}catch(error){reject(error);}
  });
 });
 const expected={x:50,y:50},position={x:59.3,y:50};
 const power={powerScope:[7,3,19],powerPublicationRevision:11},request={expected,position,...power};
 const peer={...seed,ui:{...seed.ui,backgroundPositionY:65,opaque:10}};
 set(peer);
 const legacy=await run({legacy:true,before:seed,next:{...seed,ui:{...seed.ui,backgroundPositionX:59.3}}});
 const legacyDisk=JSON.parse(snapshot()[0]);
 assert(legacy.receipt.status==='changed'&&legacyDisk.ui.backgroundPositionX===59.3&&legacyDisk.ui.backgroundPositionY===65,'legacy writer did not produce the mixed coordinate pair');
 cases.push({name:'legacy generic writer creates a mixed coordinate pair',legacy,legacyDisk});
 async function rejectCase(name,doc,request,status,verify=()=>true){
  set(doc);const raw=snapshot(),row=await run(request);
  assert(row.receipt.status===status&&verify(row.receipt)&&JSON.stringify(snapshot())===JSON.stringify(raw),name+' changed files or returned the wrong receipt');
  cases.push({name,...row});
 }
 await rejectCase('the other axis changed',peer,request,'conflict',r=>r.position.x===50&&r.position.y===65);
 await rejectCase('peer already chose identical coordinates',{...seed,ui:{...seed.ui,backgroundPositionX:59.3}},request,'conflict',r=>r.position.x===59.3&&r.position.y===50);
 await rejectCase('same value',seed,{...request,position:expected},'invalid-request');
 await rejectCase('excess precision',seed,{...request,position:{x:23.456,y:32}},'invalid-request');
 await rejectCase('missing publication',seed,{expected,position,powerScope:power.powerScope},'invalid-request');
 await rejectCase('old publication',seed,{...request,powerPublicationRevision:10},'power-superseded');
 await rejectCase('retired before backup replace',seed,{...request,fixtureRetireOnFlush:1},'power-superseded');
 await rejectCase('retired before main replace',seed,{...request,fixtureRetireOnFlush:2},'power-superseded');
 await rejectCase('invalid persisted coordinate',{...seed,ui:{...seed.ui,backgroundPositionY:'50'}},request,'unavailable');
 await rejectCase('unsupported primary',{...seed,schemaVersion:2},request,'unavailable');
 await rejectCase('damaged primary','{',request,'unavailable');
 const sibling={...seed,ui:{...seed.ui,opaque:11}};
 set(sibling);const raw=snapshot()[0];
 const rows=await Promise.all([run(request),run({...request,position:{x:50,y:88.4}})]);
 const winner=rows.find(row=>row.receipt.status==='changed'),loser=rows.find(row=>row.receipt.status==='conflict');
 const [mainRaw,backupRaw]=snapshot(),committed=JSON.parse(mainRaw);
 assert(winner&&loser&&winner.pid!==loser.pid&&backupRaw===raw,'competing writers did not keep one winner and one preimage backup');
 assert(JSON.stringify(winner.receipt.position)===JSON.stringify(loser.receipt.position)&&
   committed.ui.backgroundPositionX===winner.receipt.position.x&&committed.ui.backgroundPositionY===winner.receipt.position.y&&
   committed.ui.opaque===11&&committed.extensions.unrelated.keep===true,'lost the accepted position or unrelated settings');
 cases.push({name:'two independent Win32 writers use one mutex',rows});
 set({schemaVersion:1,ui:{opaque:12}});
 const migrated=await run(request);
 assert(migrated.receipt.status==='changed'&&JSON.parse(snapshot()[0]).ui.opaque===12,'legacy missing coordinates did not accept the centered baseline');
 cases.push({name:'missing legacy coordinates use the center',...migrated});
 const tuningStart=cases.length;
 const opacity={channel:'opacity',expected:64,value:72,...power};
 const blur={channel:'blur',expected:0,value:8,...power};
 await rejectCase('tuning rejects old publication',seed,{...opacity,powerPublicationRevision:10},'power-superseded');
 await rejectCase('tuning rejects out of range opacity',seed,{...opacity,value:81},'invalid-request');
 await rejectCase('tuning rejects unrelated field',seed,{...opacity,channel:'theme'},'invalid-request');
 await rejectCase('tuning loses same field CAS',{...seed,ui:{...seed.ui,backgroundOpacity:0.66}},opacity,'conflict',r=>r.value===66);
 await rejectCase('tuning retires before backup replacement',seed,{...opacity,fixtureRetireOnFlush:1},'power-superseded');
 await rejectCase('tuning retires before main replacement',seed,{...opacity,fixtureRetireOnFlush:2},'power-superseded');
 set(seed);
 const tuningRows=await Promise.all([run(opacity),run(blur)]),tuningDisk=JSON.parse(snapshot()[0]);
 assert(tuningRows.every(row=>row.receipt.status==='changed')&&tuningRows[0].pid!==tuningRows[1].pid&&
   tuningDisk.ui.backgroundOpacity===0.72&&tuningDisk.ui.backgroundBlur===8&&tuningDisk.ui.opaque===9&&
   tuningDisk.ui.backgroundPositionX===50&&tuningDisk.extensions.unrelated.keep===true,'unrelated tuning writes or settings lost');
 cases.push({name:'both tuning fields commit independently',rows:tuningRows});
 verifyInputs();
 fs.writeFileSync(path.join(out,'wallpaper-position-cas-result.json'),JSON.stringify({status:'PASS',cases,installedSettingsWritten:false,
   positionCases:tuningStart,tuningCases:cases.length-tuningStart,generatedConsumerSha256:sha(before),executableSha256:artifacts.executableSha256,...artifacts.retire(keepExe)},null,2),{flag:'wx'});
 console.log(`PASS native wallpaper position CAS: ${tuningStart} cases; tuning CAS: ${cases.length-tuningStart} cases`);
 return;
}
if(quickAppList)nativeArgs.push('--quick-app-list',path.join(out,'quick-app-list-owned'));
if(fanPreset)nativeArgs.push('--fan-preset',path.join(out,'fan-preset-owned'));
if(fanBootCas){
 const owned=path.join(out,'fan-boot-owned'),file=path.join(owned,'fan-startup-test.json'),backup=file+'.bak';
 fs.mkdirSync(owned);
 const mutex=crypto.randomBytes(16).toString('hex');
 const seed={schemaVersion:1,startupDesired:{fanControl:false,steamOverlayOnBoot:true},extensions:{unrelated:{keep:true}}};
 const raw=value=>typeof value==='string'?value:JSON.stringify(value);
 const snapshot=()=>[file,backup].map(p=>fs.existsSync(p)?fs.readFileSync(p,'utf8'):null);
 const set=value=>{fs.writeFileSync(file,raw(value));fs.writeFileSync(backup,raw(seed));};
 const assert=(value,message)=>{if(!value)throw Error(message);};
 const run=(expected,enabled)=>new Promise((resolve,reject)=>{
  execFile(path.join(out,'settings-baseline-native.exe'),[...nativeArgs,'--fan-boot-cas',owned,mutex,expected,enabled],{cwd:out,env:processEnvironment,windowsHide:true,timeout:10000},(error,stdout,stderr)=>{
   if(error)return reject(new Error(stderr||error.message));
   try{resolve(JSON.parse(stdout));}catch(error){reject(error);}
  });
 });
 const cases=[];
 async function rejectCase(name,doc,expected,enabled,status){
  set(doc);const before=snapshot(),receipt=await run(expected,enabled);
  assert(receipt.status===status&&JSON.stringify(snapshot())===JSON.stringify(before),name+' changed files or sent a wrong receipt');
  cases.push({name,receipt});
 }
 await rejectCase('same value',seed,'false','false','invalid-request');
 await rejectCase('invalid expected',seed,'0','true','invalid-request');
 await rejectCase('malformed preference',{...seed,startupDesired:{fanControl:'true'}},'false','true','unavailable');
 await rejectCase('malformed section',{...seed,startupDesired:null},'false','true','unavailable');
 await rejectCase('future schema',{...seed,schemaVersion:2},'false','true','unavailable');
 await rejectCase('damaged primary','{','false','true','unavailable');
 set(seed);
 const pair=await Promise.all([run('false','true'),run('false','true')]);
 assert(pair.every(reply=>reply.enabled===true)&&pair.map(reply=>reply.status).sort().join() === 'changed,conflict','two competing writers did not have exactly one owner');
 const saved=JSON.parse(snapshot()[0]);
 assert(JSON.stringify(saved.startupDesired)===JSON.stringify({fanControl:true,steamOverlayOnBoot:true})&&saved.extensions.unrelated.keep===true,'lost unrelated settings');
 assert(JSON.parse(snapshot()[1]).startupDesired.fanControl===false,'the conflict rotated the preimage backup');
 cases.push({name:'two independent Win32 processes share the lock',receipts:pair});
 const off=await run('true','false');
 assert(off.status==='changed'&&off.enabled===false&&JSON.parse(snapshot()[0]).startupDesired.fanControl===false,'fresh reverse request failed');
 cases.push({name:'current reverse transition',receipt:off});
 set({schemaVersion:1,startupDesired:{steamOverlayOnBoot:true}});
 const legacy=await run('false','true');
 assert(legacy.status==='changed'&&legacy.enabled===true&&JSON.parse(snapshot()[0]).startupDesired.steamOverlayOnBoot===true,'legacy absence did not behave as OFF');
 cases.push({name:'legacy missing field',receipt:legacy});
 verifyInputs();
 fs.writeFileSync(path.join(out,'fan-boot-cas-result.json'),JSON.stringify({status:'PASS',cases,installedSettingsWritten:false,...artifacts.retire(keepExe)},null,2),{flag:'wx'});
 console.log(`PASS native fan boot CAS: ${cases.length} cases`);
 return;
}
if(controllerLighting)nativeArgs.push('--controller-lighting',path.join(out,'controller-lighting-owned'));
if(monitorUnderlay)nativeArgs.push('--monitor-underlay',path.join(out,'monitor-underlay-owned'));
if(monitorEditor)nativeArgs.push('--monitor-editor');
if(virtualStartWriteFailure)nativeArgs.push('--virtual-start-write-failure');
if(inputRuntimePower)nativeArgs.push('--input-runtime-power',...(selectedCase?[selectedCase]:[]));
if(upgradeBoundaries)nativeArgs.push('--upgrade-boundaries',path.join(out,'upgrade-boundaries-owned'),...(selectedCase?[selectedCase]:[]));
if(cleanupOnly)nativeArgs.push('--cleanup-history',path.join(out,'cleanup-history-owned'),...(selectedCase?[selectedCase]:[]));
if(sectionCacheOnly)nativeArgs.push('--section-cache',path.join(out,'section-cache-owned'));
if(serialConfigOnly)nativeArgs.push('--serial-config',path.join(out,'serial-config-owned'));
fs.writeFileSync(path.join(out,'native-execution-identity.json'),JSON.stringify({generatedConsumerSha256:crypto.createHash('sha256').update(before).digest('hex'),executableSha256:artifacts.executableSha256,args:nativeArgs,scope:monitorEditor?'monitor-editor':monitorUnderlay?'monitor-underlay':controllerLighting?'controller-lighting':fanPreset?'fan-preset':quickAppList?'quick-app-list':virtualStartWriteFailure?'virtual-start-write-failure':inputRuntimePower?'input-runtime-power':upgradeBoundaries?'upgrade-boundaries-real-win32-io':serialConfigOnly?'serial-config-storage':sectionCacheOnly?'section-cache-real-win32-io':cleanupOnly?'cleanup-history-only':'original-default'},null,2)+'\n');
const ran=runRecorded('native',path.join(out,'settings-baseline-native.exe'),nativeArgs,{cwd:out,encoding:'utf8',timeout:60000,windowsHide:true});
const nativeDiagnostics=(ran.stdout||'')+(ran.stderr||'');
fs.writeFileSync(path.join(out,'result.log'),nativeDiagnostics);
if(sectionCacheOnly||sourceMainCandidate||serialConfigOnly||virtualStartWriteFailure)verifyInputs();
if(ran.status!==0)throw Error('NATIVE_BASELINE_RUN_FAILED '+(ran.error?.message||ran.status)+(monitorTools?'\n'+nativeDiagnostics.slice(-3500):''));
if(!sectionCacheOnly&&!sourceMainCandidate&&!serialConfigOnly&&!virtualStartWriteFailure)verifyInputs();
const result=JSON.parse(ran.stdout.trim().split(/\r?\n/).at(-1));
if(quickAppList&&(result.status!=='PASS'||result.scope!=='quick-app-list'||result.realIoWriters!==2||result.installedSettingsWritten!==false))throw Error('NATIVE_QUICK_APP_LIST_SCOPE_MISMATCH');
if(fanPreset&&(result.status!=='PASS'||result.scope!=='fan-preset'||result.fanHandlerCases!==5||result.fanRealIoWriters!==2||result.installedSettingsWritten!==false))throw Error('NATIVE_FAN_PRESET_SCOPE_MISMATCH');
if(controllerLighting&&(result.status!=='PASS'||result.scope!=='controller-lighting'||result.handlerCases!==15||result.realIoWriters!==2||result.installedSettingsWritten!==false))throw Error('NATIVE_CONTROLLER_LIGHTING_SCOPE_MISMATCH');
if(monitorUnderlay&&(result.status!=='PASS'||result.scope!=='monitor-underlay'||result.handlerCases!==38||result.realIoWriters!==2||result.installedSettingsWritten!==false))throw Error('NATIVE_MONITOR_UNDERLAY_SCOPE_MISMATCH');
if(monitorEditor){
 const requiredCases=['passive gamepad disabled before commit','passive gamepad locked before commit',
  'passive gamepad full position preimage changed','passive gamepad position preserves unrelated appearance',
  'passive gamepad inherits bank lock through timing mirror','passive gamepad explicit mirror unlock',
  'timing repair after a live change','timing repair after a mode change',
  'timing repair with unrelated change','timing-only boot repair'];
 if(result.status!=='PASS'||result.scope!=='monitor-editor'||result.oldHandlerCrossedTemplate!==true||
    result.cases?.length!==33||new Set(result.cases).size!==33||requiredCases.some(name=>!result.cases.includes(name))||
    result.installedSettingsWritten!==false)throw Error('NATIVE_MONITOR_EDITOR_SCOPE_MISMATCH');
 const {isDeepStrictEqual:equal}=await import('node:util');
 const initial=JSON.parse(fs.readFileSync(nativeArgs[0],'utf8'));
 const style={radius:7,gap:8,dataPreset:'minimal',dataPresetVersion:1};
 initial.rtss.monitorOutput={output:'ymcc',ymccCarrier:'desktop',ymccTemplate:'B',ymccTemplateRevision:20,
  ymcc:style,ymccTemplates:{B:style},gamepadStatusEnabled:true,gamepadStatusPosition:{x:.2,y:.3,revision:7}};
 const seed=JSON.stringify(initial), ownedPairs=[];
 const preparePair=name=>{
  const owned=path.join(out,name);fs.mkdirSync(owned);
  const before=path.join(owned,'before.json'),main=path.join(owned,'yeman-settings.json');
  const pair={owned,before,main,backup:main+'.bak',mutexId:crypto.randomBytes(16).toString('hex')};
  ownedPairs.push(pair);
  for(const file of [before,main])fs.writeFileSync(file,seed,{flag:'wx'});
  return pair;
 };
 const launch=(pair,mode)=>new Promise((resolve,reject)=>{
  const args=[nativeArgs[0],'--monitor-editor-file',pair.owned,String(mode),pair.mutexId];
  const child=execFile(path.join(out,'settings-baseline-native.exe'),args,{cwd:out,env:processEnvironment,windowsHide:true,timeout:30000},(error,stdout,stderr)=>{
   if(error)return reject(Error(`NATIVE_MONITOR_EDITOR_PROCESS_FAILED ${mode}: ${stderr||error.message}`));
   try{
    const row=JSON.parse(stdout);
    if(row.pid!==child.pid||row.mutexId!==pair.mutexId||row.mode!==String(mode))throw Error('NATIVE_MONITOR_EDITOR_WRITER_IDENTITY '+mode);
    resolve(row);
   }catch(error){reject(error);}
  });
 });
 const assertFiles=pair=>{
  if(fs.readFileSync(pair.before,'utf8')!==seed||
     !equal(fs.readdirSync(pair.owned).sort(),['before.json','yeman-settings.json','yeman-settings.json.bak']))
   throw Error('NATIVE_MONITOR_EDITOR_PRIVATE_FILE_SET_CHANGED');
 };
 try{
  const radius=preparePair('owned');
  const outcomes=await Promise.allSettled([launch(radius,11),launch(radius,17)]);
  for(const outcome of outcomes)if(outcome.status==='rejected')throw outcome.reason;
  const rows=outcomes.map(outcome=>outcome.value), winners=rows.filter(row=>row.ok), losers=rows.filter(row=>row.conflict);
  const disk=JSON.parse(fs.readFileSync(radius.main,'utf8')), winner=winners[0], loser=losers[0];
  if(winners.length!==1||losers.length!==1||winner.pid===loser.pid||
     !equal(winner.document,loser.document)||!equal(disk,winner.document)||
     disk.rtss.monitorOutput.ymcc.radius!==winner.proposedRadius||disk.rtss.monitorOutput.ymccTemplates.B.radius!==winner.proposedRadius||
     fs.readFileSync(radius.backup,'utf8')!==seed)throw Error('NATIVE_MONITOR_EDITOR_CROSS_PROCESS_SCOPE_MISMATCH');
  assertFiles(radius);
  const receipt=({document,...row})=>row;
  result.realIoProcesses=rows.map(receipt);
  result.orderedRealIoPairs=[];
  for(const [mode,edit,conflict] of [
   ['peer-disable',m=>{m.gamepadStatusEnabled=false;},true],
   ['peer-lock',m=>{m.ymcc.dragLocked=true;},true],
   ['peer-y',m=>{m.gamepadStatusPosition.y=.6;},true],
   ['peer-gap',m=>{m.ymcc.gap=11;},false]
  ]){
   const pair=preparePair('owned-editor-'+mode), expected=JSON.parse(seed);
   edit(expected.rtss.monitorOutput);
   const peer=await launch(pair,mode);
   const priorMain=fs.readFileSync(pair.main),priorBackup=fs.readFileSync(pair.backup);
   if(peer.ok!==true||peer.conflict!==false||!equal(peer.document,expected)||
      !equal(JSON.parse(priorMain),expected)||!priorBackup.equals(Buffer.from(seed)))
    throw Error('NATIVE_MONITOR_EDITOR_PEER_COMMIT '+mode);
   assertFiles(pair);
   // Start the stale writer only after the peer exited and its bytes were observed.
   const stale=await launch(pair,'position'), finalMain=fs.readFileSync(pair.main), finalBackup=fs.readFileSync(pair.backup);
   if(!conflict)expected.rtss.monitorOutput.gamepadStatusPosition={x:.4,y:.3,revision:8};
   if(peer.pid===stale.pid||stale.conflict!==conflict||stale.ok!==!conflict||
      !equal(stale.document,expected)||!equal(JSON.parse(finalMain),expected)||
      !finalBackup.equals(conflict?priorBackup:priorMain)||(conflict&&!finalMain.equals(priorMain)))
    throw Error('NATIVE_MONITOR_EDITOR_STALE_POSITION '+mode+' '+JSON.stringify(receipt(stale)));
   assertFiles(pair);
   result.orderedRealIoPairs.push({peer:receipt(peer),stale:receipt(stale),mainUnchanged:finalMain.equals(priorMain),backupUnchanged:finalBackup.equals(priorBackup)});
  }
 }finally{
  for(const {owned,before,main,backup} of ownedPairs){
   for(const file of [before,main,backup]){
    const info=fs.lstatSync(file,{throwIfNoEntry:false});
    if(info?.isFile())fs.unlinkSync(file);
   }
   // Remove only our known files. Unexpected entries must remain visible as a failure.
   fs.rmdirSync(owned);
  }
 }
 result.orderedRealIoOwnedDirectoriesRemoved=ownedPairs.every(({owned})=>!fs.existsSync(owned));
 verifyInputs();
}
if(virtualStartWriteFailure){
 const rows=result.caseRecords;
 if(result.status!=='PASS'||result.scope!=='virtual-start-write-failure'||result.cases!==1||!Array.isArray(rows)||rows.length!==1||rows[0].name!=='admitted-write-failure-and-explicit-retry'||rows[0].pass!==true||!Number.isInteger(rows[0].assertions)||rows[0].assertions<1||result.installedSettingsWritten!==false||result.hardwareValidated!==false)throw Error('NATIVE_VIRTUAL_START_WRITE_FAILURE_SCOPE_MISMATCH');
}
if(upgradeBoundaries){
 const fixture=fs.readFileSync(path.join(root,'tools/fixtures/settings_baseline_native.cpp'),'utf8');
 const declaration=fixture.match(/const std::vector<std::string> names=\{([^\n]+)\};/);
 if(!declaration)throw Error('Upgrade boundary fixture selection missing');
 const names=selectedCase?[selectedCase]:[...declaration[1].matchAll(/"([^"\\]+)"/g)].map(match=>match[1]);
 if(result.status!=='PASS'||result.scope!=='upgrade-boundaries-real-win32-io'||!names.length||result.cases!==names.length||!Array.isArray(result.caseRecords)||result.caseRecords.length!==names.length||result.caseRecords.some((row,index)=>row.name!==names[index]||row.pass!==true||row.assertions<1)||result.ownedIoRemoved!==true||result.installedSettingsWritten!==false)throw Error('NATIVE_UPGRADE_BOUNDARIES_SCOPE_MISMATCH');
}
if(sectionCacheOnly){
 const selection=JSON.parse(fs.readFileSync(path.join(out,'source-segments.json'),'utf8')).sectionCache;
 const expectedCases=selection.startupSha256?9:8;
 if(result.status!=='PASS'||result.memorySectionStubUsed!==false||result.scope!=='section-cache-real-win32-io'||result.consumerNamespace!=='settingsIoFixture'||result.actualProductionSection!==true||result.cases!==expectedCases||result.caseRecords?.length!==expectedCases||result.caseRecords.some(row=>row.pass!==true||row.assertions<1)||result.ownedIoRemoved!==true)throw Error('NATIVE_SECTION_CACHE_SCOPE_MISMATCH');
}
if(serialConfigOnly){
 const selected=JSON.parse(fs.readFileSync(path.join(out,'source-segments.json'),'utf8')).serialConfigSelection;
 const actual=result.caseRecords;
 if(result.status!=='PASS'||result.scope!=='serial-config-storage'||!selected||!Array.isArray(actual)||result.cases!==selected.names.length||actual.length!==selected.names.length||new Set(actual.map(row=>row.name)).size!==actual.length||actual.some((row,index)=>row.name!==selected.names[index]||row.pass!==true||!Number.isInteger(row.assertions)||row.assertions<1)||result.ownedIoRemoved!==true||result.installedSettingsWritten!==false||result.hardwareValidated!==false)throw Error('NATIVE_SERIAL_CONFIG_SCOPE_MISMATCH');
}
result.inputIdentity='UNCHANGED';result.generatedConsumerSha256=sha(before);result.compilerEnvironment={path:setup,sha256:sha(fs.readFileSync(setup)),selection:monitorTools?'workspace-msvc-sdk':process.env.YMCC_BASELINE_ENV_CMD?'explicit-override':'complete-installed-sdk',preambleSha256:sha(Buffer.from(commandPreamble)),inputs:environmentInputs};
result.sourceSegmentsExtracted=JSON.parse(fs.readFileSync(path.join(out,'source-segments.json'),'utf8'));result.admissionAndFilesystem=virtualStartWriteFailure?'production guard, settings handler and writer; owned memory storage and explicit external ports':'production bodies; inert memory transactions and host callbacks plus isolated owned Win32 files and locks';
if(result.sourceSegmentsExtracted.cleanupUpgradePort)result.upgradeRecoveryBoundary={
 route:'verified-marked-running-build',policyNamespace:'ymcc::deckyupgrade::running',
 protectedInstallationIO:'DECLARED_MEMORY_PORT',imageDigest:'DECLARED_READ_ONLY_PORT',privilegedAclPositive:'NOT_EXERCISED',
 versionMacro:'APP_VER_STR (test version string only)',
 originalSettingsPair:'EXTRACTED_WIN32_IO_GUARD_FLUSH_REPLACE_READBACK',
 extendedOriginalCaseExecuted:Array.isArray(result.caseRecords)&&result.caseRecords.some(row=>row.name==='cleanup pair-commit fallback and duplicate'),
 purePolicyInput:result.sourceSegmentsExtracted.cleanupUpgradePort.purePolicy,
 purePolicyTransitiveInputs:result.sourceSegmentsExtracted.cleanupUpgradePort.purePolicyTransitive
};
if(result.status==='PASS')Object.assign(result,artifacts.retire(keepExe));
if(monitorEditor||monitorUnderlay)return result;
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify(result));
}

const workspace=path.resolve('G:/YeManCC-Work');
 function plain(target,directory){
  const rel=path.relative(workspace,target);
  if(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))throw Error('Monitor editor paths must stay inside G:/YeManCC-Work');
  for(let p=target;;p=path.dirname(p)){
   const stat=fs.lstatSync(p);
   if(!(directory?stat.isDirectory():stat.isFile())||stat.isSymbolicLink()||path.relative(p,fs.realpathSync.native(p)))
    throw Error('Redirected monitor editor path or wrong file type: '+p);
   if(!path.relative(workspace,p))break;
   directory=true;
  }
 }
async function workspaceTools(){
 const {workspaceMsvcRoot}=await import('./fixtures/monitor_workspace_msvc.mjs');
 plain(root,true);
 const tool=workspaceMsvcRoot(), bin=path.join(tool,'vc/bin/Hostx64/x64'), cl=path.join(bin,'cl.exe');
 const sdk=path.join(tool,'sdk'), version='10.0.26100.0';
 const includes=[path.join(tool,'vc/include'),...['ucrt','shared','um','winrt'].map(name=>path.join(sdk,'Include',version,name))];
 const libraries=[path.join(tool,'vc/lib/x64'),...['ucrt','um'].map(name=>path.join(sdk,'Lib',version,name,'x64'))];
 for(const dir of [...includes,...libraries])plain(dir,true);
 plain(cl,false);plain(path.join(bin,'link.exe'),false);
 return {bin,cl,includes,libraries};
}
// Monitor editor publishes only a compact receipt, not the settings pair.
async function runMonitorSettingsScope(){
 const {trackChild}=await import('./fixtures/monitor_native_publication.mjs');
 const {bin,cl,includes,libraries}=await workspaceTools();
 const report=evidence?fixtureOutputDirectory(evidence):null;
 if(monitorUnderlay&&report){
  const result=await runBaseline(report,{bin,cl,includes,libraries});
  fs.writeFileSync(path.join(report,'result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify(result));
  return;
 }
 const child=trackChild();
 let result,reclaimed,slot;
 await withHwinfoFixtureOutput(null,'settings-monitor',async work=>{
 slot=work;
 process.env.YMCC_BASELINE_EVIDENCE=work;
 try{result=await runBaseline(work,{bin,cl,includes,libraries},child.run);}
 finally{
  if(evidence===undefined)delete process.env.YMCC_BASELINE_EVIDENCE;
  else process.env.YMCC_BASELINE_EVIDENCE=evidence;
  plain(work,true);
  const allowed=new Set(['settings-baseline-native.cpp','settings-baseline-native.exe','settings-baseline-native.obj',
   'source-segments.json','native-source-inputs.json','compile-process.json','compile.log','source-dependencies.json',
   'linked-artifacts.json','native-execution-identity.json','native-process.json','result.log']);
  const entries=fs.readdirSync(work).map(name=>{
   const target=path.join(work,name), runtime=name==='runtime-temp';
   if(!runtime&&!allowed.has(name))throw Error('Unexpected monitor editor scratch entry: '+name);
   plain(target,runtime);
   if(runtime&&fs.readdirSync(target).length)throw Error('Unexpected monitor editor runtime temporary files');
   return {target,runtime};
  });
  reclaimed={files:0,bytes:0,residual:false};
  for(const {target,runtime} of entries)if(!runtime){reclaimed.bytes+=fs.statSync(target).size;++reclaimed.files;}
 }
 },{retainScratch:child.pending,logCleanup:line=>{
  if(!result&&reclaimed&&line.startsWith('YMCC_FIXTURE_CLEANUP_OK: ')){
   reclaimed.residual=fs.existsSync(slot);
   console.error('MONITOR_EDITOR_FAILED_SCRATCH_RECLAIMED '+JSON.stringify(reclaimed));
  }
 }});
 reclaimed.residual=fs.existsSync(slot);
 result.scratchReclaimed=reclaimed;
 if(report){
  plain(fixtureOutputDirectory(report),true);
  fs.writeFileSync(path.join(report,'result.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 }
 console.log(JSON.stringify(result));
}
if(keepExe&&(!evidence||monitorEditor))throw Error('Keeping the EXE requires full explicit native evidence');
async function runSelected(){
 if(monitorEditor||monitorUnderlay)return runMonitorSettingsScope();
 const tools=process.env.YMCC_BASELINE_ENV_CMD?null:await workspaceTools();
 return runBaseline(evidence,tools);
}
if(process.argv.includes('--baseline-scratch')){
 if(process.argv.length!==3||evidence!==undefined||keepExe||process.env.YMCC_BASELINE_ENV_CMD)
  throw Error('baseline-scratch requires the original default cases, workspace tools and no retained output');
 await withHwinfoFixtureOutput(null,'native-scratch',async(directory,_env,measure)=>{
  const out=path.join(directory,'baseline');
  fs.mkdirSync(out);
  process.env.YMCC_BASELINE_EVIDENCE=out;
  try{
   await runBaseline(out,await workspaceTools());
   const result=JSON.parse(fs.readFileSync(path.join(out,'result.json'),'utf8'));
   const lines=fs.readFileSync(path.join(out,'result.log'),'utf8').split(/\r?\n/);
   const resets=lines.filter(line=>/^PASS (full reset fences|explicit full reset archives)/.test(line));
   const linked=JSON.parse(fs.readFileSync(path.join(out,'linked-artifacts.json'),'utf8'));
   const retired=(receipt,pin,ext)=>{
    const file=path.join(out,'settings-baseline-native.'+ext);
    return receipt?.path===file&&pin?.path===file&&Number.isSafeInteger(pin.bytes)&&pin.bytes>0&&
      receipt.bytes===pin.bytes&&receipt.sha256===pin.sha256&&/^[0-9a-f]{64}$/.test(pin.sha256)&&
      !fs.lstatSync(file,{throwIfNoEntry:false});
   };
   if(linked.stage!=='linked'||!retired(result.removedObject,linked.object,'obj')||
      !retired(result.executable,linked.executable,'exe'))throw Error('Unconfirmed linked baseline artifact retirement');
   if(result.status!=='PASS'||result.installedSettingsWritten!==false||result.executable?.retained!==false||
      !result.ioChecks||resets.length!==2)throw Error('Unconfirmed isolated baseline reset or cleanup');
   console.log(JSON.stringify({cases:result.cases,ioChecks:result.ioChecks,resets,retiredObjectBytes:linked.object.bytes,retiredExecutableBytes:linked.executable.bytes}));
  }finally{
   delete process.env.YMCC_BASELINE_EVIDENCE;
   measure(out);
  }
 });
}else if(evidence){
 const out=fixtureOutputDirectory(evidence);
 if((monitorEditor||monitorUnderlay)&&fs.lstatSync(out,{throwIfNoEntry:false}))throw Error('Monitor editor evidence directory must be new');
 await withHwinfoFixtureOutput(out,'baseline-native',runSelected);
}else{
 if(!monitorEditor&&!monitorUnderlay)throw Error('Set YMCC_BASELINE_EVIDENCE to an owned isolated evidence directory');
 await runSelected();
}
