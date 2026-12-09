import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createBootFileScratch,bootFixtureChildEnvironment,displayOwnerDirectory,repo} from './boot_modes_fixture/harness.mjs';
const root=process.cwd();
if(path.relative(repo,root)||path.relative('G:/YeManCC-Work/Mainline/YeManCC-source/YeManCC',root))throw Error('Run from the sole workspace mainline');
const args=process.argv.slice(2),waitOnly=args.includes('--wait-only');
const destinations=args.filter(arg=>arg!=='--wait-only');
if(destinations.length>1||args.length!==destinations.length+Number(waitOnly)||destinations.some(arg=>!arg||arg.startsWith('-')))
    throw Error('usage: node tools/steam_game_link_wait_policy_selftest.mjs [new-evidence-dir] [--wait-only]');
const destination=destinations.length?displayOwnerDirectory(destinations[0]):null;
if(destination){
    if(fs.lstatSync(destination,{throwIfNoEntry:false}))throw Error('GameLink output must be a fresh directory');
    if(!fs.existsSync(path.dirname(destination)))throw Error('GameLink output parent must already exist');
}

function run(out){
const env=bootFixtureChildEnvironment(out);
for(const name of Object.keys(env))if(['LIBPATH','VSCMD_DEBUG','VSCMD_SKIP_SENDTELEMETRY','VCTIPDISABLED'].includes(name.toUpperCase()))delete env[name];
Object.assign(env,{VSCMD_SKIP_SENDTELEMETRY:'1',VCTIPDISABLED:'1'});
const runs=[];
function execute(stage,dir,script){
    const proc=spawnSync('cmd.exe',['/d','/c',path.join(dir,script)],{cwd:dir,env,encoding:'utf8',windowsHide:true,maxBuffer:256*1024});
    runs.push({stage,status:proc.status,signal:proc.signal,error:proc.error?.message??null,stdout:proc.stdout??'',stderr:proc.stderr??''});
    return proc;
}
const sha=name=>crypto.createHash('sha256').update(fs.readFileSync(path.resolve(root,name))).digest('hex');
const tests=['steam_game_link_wait_policy_selftest'];
if(!waitOnly)tests.push('steam_game_link_state_selftest');
const inputs=['native/steam_game_link_runtime.h','native/steam_game_link_state.h','native/steam_game_link_wait_policy.h','native/steam_game_link_log_watch.h',...tests.map(t=>'tools/'+t+'.cpp'),'tools/boot_modes_fixture/harness.mjs','tools/steam_game_link_wait_policy_selftest.mjs'].map(name=>({path:path.join(root,name),sha256:sha(name)}));
const file='native/steam_game_link_runtime.h',src=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const section=(a,b)=>{const p=src.indexOf(a),q=src.indexOf(b,p);if(p<0||q<0)throw Error('production section missing '+a);return src.slice(p,q);};
const waitConsumer=section('        HANDLE waits[5]','    }catch(...){').replace('break;','return false;')+'\nreturn true;\n';
fs.writeFileSync(path.join(out,'runtime_wait.inc'),waitConsumer);
fs.writeFileSync(path.join(out,'runtime_directory.inc'),section('        if(waitPolicy.directoryReady(now))','        revokedOriginals.erase'));
fs.writeFileSync(path.join(out,'runtime_observe.inc'),'return '+section('if(state.active()&&(','            forceObserve=false;').replace(/^if\(/,'').replace(/\)\{\s*$/,'')+';\n');
const retirement=section('            if(!s.active){currentRecordPre=', '        }\n        HANDLE waits[5]');
const successor='pending=e.enabled;idleDue=e.tick;';
if(!retirement.includes(successor))throw Error('Missing production successor scheduling');
fs.writeFileSync(path.join(out,'runtime_link_retirement.inc'),retirement);
const startupScopeInit=section('    std::optional<std::array<unsigned long long,2>> startupCaptureScope;', '    unsigned long long startupCapturePower');
const startupScope=section('        // The window hook may already have retained evidence in the first scope.', '        // Coalesce only after a directory signal.');
const startupWatch=section('                if(observed.pid&&observed.created&&!observed.root.empty()&&observed.root!=watchedRoot){','                if(startupCapturePending&&');
const startupIncludes={
    'runtime_startup_scope_init.inc':startupScopeInit,
    'runtime_startup_scope.inc':startupScope,
    'runtime_startup_watch.inc':startupWatch,
};
for(const [name,body] of Object.entries(startupIncludes))fs.writeFileSync(path.join(out,name),body);
const idleDiscovery=section('static void discoverIdleGame(', 'static void run(');
fs.writeFileSync(path.join(out,'runtime_idle_discovery.inc'),idleDiscovery);
const hintNotify=section('static void steamGameLinkNotify(bool windowHint){','static void steamGameLinkShutdown(){');
const observationSubmit=section('static bool steamGameLinkSubmitObservation(', 'static void steamGameLinkStart(){');
const observationDrain=section('static void drainObservation(', 'struct ObservationScope');
const wakeIncludes={'runtime_hint_notify.inc':hintNotify,'runtime_observation_submit.inc':observationSubmit,'runtime_observation_drain.inc':observationDrain};
for(const [name,body] of Object.entries(wakeIncludes))fs.writeFileSync(path.join(out,name),body);
const baseIncludes=['runtime_wait.inc','runtime_directory.inc','runtime_observe.inc','runtime_link_retirement.inc','runtime_idle_discovery.inc',...Object.keys(startupIncludes),...Object.keys(wakeIncludes)];
const vc='C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat';
const commands=['@echo off',`call "${vc}" >nul`,'if errorlevel 1 exit /b 1'];
const sdk='C:/Program Files (x86)/Windows Kits/10';
for(const t of tests){commands.push(`cl /nologo /std:c++17 /EHsc /utf-8 /W4 /I"${sdk}/Include/10.0.26100.0/um" /I"${sdk}/Include/10.0.26100.0/shared" /I"${sdk}/Include/10.0.26100.0/ucrt" /I"${out}" "${path.join(root,'tools',t+'.cpp')}" /Fo"${path.join(out,t+'.obj')}" /Fe"${path.join(out,t+'.exe')}" /link /LIBPATH:"${sdk}/Lib/10.0.26100.0/um/x64" /LIBPATH:"${sdk}/Lib/10.0.26100.0/ucrt/x64"`,'if errorlevel 1 exit /b 1',`"${path.join(out,t+'.exe')}"`,'if errorlevel 1 exit /b 1');}
fs.writeFileSync(path.join(out,'run-tests.cmd'),commands.join('\r\n')+'\r\n');
const p=execute('positive',out,'run-tests.cmd');
if(p.status!==0)return {status:1,positiveStatus:p.status,negativeControls:'not-run-after-positive-failure',tests,inputs,runs};
const negativeDir=path.join(out,'negative-console-urgent');fs.mkdirSync(negativeDir,{recursive:true});
for(const name of baseIncludes.filter(name=>name!=='runtime_directory.inc'))fs.copyFileSync(path.join(out,name),path.join(negativeDir,name));
const directoryConsumer=fs.readFileSync(path.join(out,'runtime_directory.inc'),'utf8');
if(!directoryConsumer.includes('else if(consoleChanged)waitPolicy.backgroundChanged(now);'))throw Error('Missing production console background dispatch');
fs.writeFileSync(path.join(negativeDir,'runtime_directory.inc'),directoryConsumer.replace('else if(consoleChanged)waitPolicy.backgroundChanged(now);','else if(consoleChanged)waitPolicy.relevantChanged(now);'));
const negativeCommands=[...commands.slice(0,3),commands[3].replaceAll(out,negativeDir),'if errorlevel 1 exit /b 2',`"${path.join(negativeDir,'steam_game_link_wait_policy_selftest.exe')}"`,'exit /b %errorlevel%'];
fs.writeFileSync(path.join(negativeDir,'run-negative.cmd'),negativeCommands.join('\r\n')+'\r\n');
const negative=execute('negative-console-urgent',negativeDir,'run-negative.cmd');
const negativeLog=(negative.stdout||'')+(negative.stderr||'');
const negativeDetected=negative.status===1&&negativeLog.includes('FAIL console-only read interval at least 10s');
const droppedDir=path.join(out,'negative-drop-successor');fs.mkdirSync(droppedDir,{recursive:true});
for(const name of baseIncludes.filter(name=>name!=='runtime_link_retirement.inc'))fs.copyFileSync(path.join(out,name),path.join(droppedDir,name));
fs.writeFileSync(path.join(droppedDir,'runtime_link_retirement.inc'),retirement.replace(successor,'pending=false;'));
const droppedCommands=[...commands.slice(0,3),commands[3].replaceAll(out,droppedDir),'if errorlevel 1 exit /b 2',`"${path.join(droppedDir,'steam_game_link_wait_policy_selftest.exe')}" --retirement-only`,'exit /b %errorlevel%'];
fs.writeFileSync(path.join(droppedDir,'run-negative.cmd'),droppedCommands.join('\r\n')+'\r\n');
const dropped=execute('negative-drop-successor',droppedDir,'run-negative.cmd');
const droppedLog=(dropped.stdout||'')+(dropped.stderr||'');
const droppedDetected=dropped.status===1&&droppedLog.includes('FAIL retirement must preserve one discovery without another hint');
function excerptControl(name,file,source,from,to,mode,expected){
    const dir=path.join(out,name);fs.mkdirSync(dir,{recursive:true});
    for(const include of baseIncludes)fs.copyFileSync(path.join(out,include),path.join(dir,include));
    if(!source.includes(from))throw Error('Missing control source '+name);
    fs.writeFileSync(path.join(dir,file),source.replace(from,to));
    const run=[...commands.slice(0,3),commands[3].replaceAll(out,dir),'if errorlevel 1 exit /b 2',
        `"${path.join(dir,'steam_game_link_wait_policy_selftest.exe')}" ${mode}`,'exit /b %errorlevel%'];
    fs.writeFileSync(path.join(dir,'run-negative.cmd'),run.join('\r\n')+'\r\n');
    const result=execute(name,dir,'run-negative.cmd');
    const log=(result.stdout||'')+(result.stderr||'');
    const detected=result.status===1&&log.includes('FAIL '+expected);
    return {status:result.status,detected};
}
const negativeInitialScope=excerptControl('negative-first-scope-retire','runtime_startup_scope.inc',startupScope,
    'if(startupCaptureScope&&captureScope!=*startupCaptureScope)', 'if(!startupCaptureScope||captureScope!=*startupCaptureScope)',
    '--startup-only','first startup scope does not retire early window evidence');
const negativeInitialWatch=excerptControl('negative-first-watch-retire','runtime_startup_watch.inc',startupWatch,
    'if(directory.handle())closeDirectory();','closeDirectory();','--startup-only','first watch enrollment does not retire early window evidence');
const negativeIdleWindow=excerptControl('negative-immediate-idle-window','runtime_wait.inc',waitConsumer,
    'if(pendingHints==waitpolicy::Window&&','if(false&&pendingHints==waitpolicy::Window&&',
    '--idle-window-only','qualified idle window storm allows one audit and forwards all hints');
const negativeIdleDiscovery=excerptControl('negative-ungated-idle-discovery','runtime_idle_discovery.inc',idleDiscovery,
    'qualifiedEmpty||!nativeValveReadCachedSelection(&targetHint,&selectionRefusal)',
    'qualifiedEmpty||(!nativeValveReadCachedSelection(&targetHint,&selectionRefusal)&&false)',
    '--idle-discovery-only','no selected target skips Steam round trip without proving absence');
const negativeHintRetry=excerptControl('negative-hint-no-retry','runtime_hint_notify.inc',hintNotify,
    'if(!pending||!c->hintWakeSucceeded)','if(!pending)',
    '--hint-wake-only','duplicate retries a failed wake');
const recoveryHint='if(gameChanged||consoleChanged||connection)steamOriginalRecoveryObserveHint();';
const negativeLateCapture=excerptControl('negative-capture-after-recovery-hint','runtime_directory.inc',directoryConsumer.replace(recoveryHint,''),
    'if(gameChanged){',`${recoveryHint}\n                    if(gameChanged){`,
    '', 'short-lived launch is pinned before recovery hint even with an active link');
const status=p.status===0&&negativeDetected&&droppedDetected&&negativeInitialScope.detected&&negativeInitialWatch.detected&&negativeIdleWindow.detected&&negativeIdleDiscovery.detected&&negativeHintRetry.detected&&negativeLateCapture.detected?0:1;
const inputsUnchanged=inputs.every(input=>sha(input.path)===input.sha256);
return {status:inputsUnchanged?status:1,positiveStatus:p.status,tests,negativeConsoleUrgent:{status:negative.status,detected:negativeDetected},negativeDropSuccessor:{status:dropped.status,detected:droppedDetected},negativeInitialScope,negativeInitialWatch,negativeIdleWindow,negativeIdleDiscovery,negativeHintRetry,negativeLateCapture,inputs,inputsUnchanged,runs,method:'Production notify/observation queue/wait/directory/predicate/link retirement/startup enrollment and idle discovery excerpts; virtual clock and scripted interleaving, fault-injected SetEvent with real Windows event handles on success. No application/Steam/game/sleep run.'};
}

const scratch=createBootFileScratch();let result;
try{result=run(scratch.root);}
finally{scratch.remove();console.error('YMCC_FIXTURE_CLEANUP_OK: '+scratch.root);}
const raw=JSON.stringify(result,null,2)+'\n';
if(destination){
    // Reserve only at final publication; a concurrent result is never replaced.
    displayOwnerDirectory(destination);
    fs.mkdirSync(destination);
    displayOwnerDirectory(destination);
    fs.writeFileSync(path.join(destination,'results.json'),raw,{flag:'wx'});
}
console.log(JSON.stringify(result));
process.exitCode=result.status;
