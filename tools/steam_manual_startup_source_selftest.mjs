import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
import vm from 'node:vm';import {createRequire} from 'node:module';
import {preparePerformanceEvidence} from './fixtures/performance_entry_evidence.mjs';
const args=process.argv.slice(2),migrationOnly=args.includes('--migration-only');
const outputs=args.filter(arg=>arg!=='--migration-only');
assert(args.length===outputs.length+Number(migrationOnly)&&outputs.length<=1&&outputs.every(arg=>!arg.startsWith('--')||arg==='--stdout-only'),
  'Expected [evidence directory | --stdout-only] [--migration-only]');
const out=outputs[0]==='--stdout-only'?undefined:outputs[0];
const writeEvidence=preparePerformanceEvidence(out,'source-admission.json',{allowExisting:true,createParents:true});
const snapshot=path.resolve(import.meta.dirname,'../native'),main=fs.readFileSync(path.join(snapshot,'main.cpp'),'utf8'),guard=fs.readFileSync(path.join(snapshot,'steam_cssloader_guard.h'),'utf8'),runtime=fs.readFileSync(path.join(snapshot,'decky_sidebar_runtime.h'),'utf8'),policy=fs.readFileSync(path.join(snapshot,'steam_link_admission.h'),'utf8');const cases=[];function check(name,value){assert(value,name);cases.push(name)}
const migrationTail=main.split('publishSharedPowerLifecycle("steam-cursor-start" );')[1]?.split('// 手柄反馈通道')[0]??'';
check('normal startup migration binds the current sleep publication and RTSS logon cannot run it',
  (main.match(/steamlaunch::Startup\(POWER_CONTROL_DIR\)\.migrate\(/g)||[]).length===1&&
  /if\(!rtssLogon\)\{[\s\S]*captureSharedPowerLifecycle\(power\)[\s\S]*observeSharedPowerRevocation\(power\)[\s\S]*steamlaunch::Startup\(POWER_CONTROL_DIR\)\.migrate\([\s\S]*powerPublicationCurrent\(&readSharedSystemPower,power\)/.test(migrationTail));
if(migrationOnly){console.log(cases.join('\n'));process.exit(0);}
check('startup admission is ephemeral and derives YMCC birth without configuration IO',policy.includes('currentProcessCreated()')&&policy.includes('GetProcessTimes(GetCurrentProcess()')&&!/WriteFile|WriteText|RegSet|CreateProcess|ShellExecute/.test(policy));
check('saved appearance flags are not an admission source',!policy.replace(/\/\/[^\n]*/g, '').includes('enabled')&&!policy.replace(/\/\/[^\n]*/g, '').includes('linked')&&!policy.includes('config_USER'));
const mode=main.slice(main.indexOf('ipc_on_manual_steam("steam.uiMode.set"'),main.indexOf('ipc_on("steamAppearance.guardStatus"'));
check('only accepted explicit bigpicture mode request grants an existing Steam session',(main.match(/g_steamLinkAdmission\.manual\(/g)||[]).length===1&&mode.includes('args.value("mode", std::string{}) == "bigpicture" && g_steamLinkAdmission.manual(session)')&&mode.includes('args.value("pid", uint64_t{0}) == session.pid')&&mode.includes('args.value("birth", std::string{}) == std::to_string(session.created)'));
check('desktop request records a veto rather than admitting linked startup',mode.includes('g_steamLinkAdmission.desktop(session)')&&policy.includes('identity(steam, desktop_)'));
const observer=main.slice(main.indexOf('static void steamSettingsObserverStart()'),main.indexOf('\nstatic ',main.indexOf('static void steamSettingsObserverStart()')+1));
check('YMCC startup CSS checks the existing backend and delegates only CSS use, never a Steam launch',observer.includes('return ymcc::steamcss::probeBackend();')&&observer.includes('g_steamCssUse.confirmAndIdle(session, startBackend, renewForMode, nullptr, &power)')&&!/launchSteam|ShellExecute|SetUIMode/.test(observer));
check('waiting-manual CSS enters event-only wait with no repeated spawn checks',guard.includes('result.phase == "waiting-steam-ui") budget.pause()')&&guard.includes('result.phase != "waiting-manual-steam"'));
check('only explicit Steam mode action renews manual CSS recovery',(main.match(/g_steamCssGuard\.requestManualRecovery\(/g)||[]).length===1&&mode.includes('g_steamCssGuard.requestManualRecovery()'));
const published=observer.match(/modeObserver\.cssBigPicturePublished = \[\][\s\S]*?\n    \};/)?.[0];
const use=observer.match(/cssGuard\.confirmIdle =[\s\S]*?(?=    cssGuard\.ensure =)/)?.[0];
check('document publication accepts only verified currently running Big Picture and hands off to CSS',published&&published.includes('appearanceModeReady(session, state)')&&published.includes('session == g_steamSettingsObserver.sessionSnapshot()')&&published.includes('g_steamCssGuard.observeMode(session, sample, stable)'));
check('automatic CSS use must recheck current Steam identity and mode before applying',use&&use.includes('sameSession(session, current)')&&use.indexOf('appearanceModeReady')>=0&&use.indexOf('appearanceModeReady')<use.indexOf('g_steamCssUse.confirmAndIdle'));
check('theme handoff and guard cannot issue a Steam mode command, foreground action or document rebuild',!/(?:dispatchClientCommand|dispatchRecoveryMode|launchSteam|ShellExecute|SetUIMode|SetForegroundWindow|RestartJSContext|rebuild-ui-document|reopen-bigpicture|steam:\/\/)/i.test(published+use+guard));
if(process.argv[3]==='--css-only'){
 const record={ok:true,passed:cases.length,cases,scope:'CSS startup, shared document notice and guard only; no Steam or loader actions'};
 fs.writeFileSync(path.join(out,'source-admission-css.json'),JSON.stringify(record,null,2));
 console.log(JSON.stringify({ok:true,passed:cases.length,scope:'css-only'}));
 process.exit(0);
}
const startup=runtime.indexOf('if(enabled && known && steam && !process && config_.launchAdmission)');
const initialRead=runtime.indexOf('if(!sampledAdmission)readAdmission();'),preparation=runtime.indexOf('if(enabled && known && !process && !context && !retainedFrontend'),launchBranch=runtime.indexOf('if(!beginPending(intent))continue;failure=runLaunchPreflight(intent);');
check('sidebar admission happens before any preparation or bootstrap injection',startup>0&&startup<initialRead&&initialRead<preparation&&preparation<launchBranch&&runtime.includes('if(preparationRan){readAdmission();if(enabled&&known&&steam&&!process&&!launchAllowed(intent))continue;}'));
const admissionStart=main.indexOf('    config.launchAdmission='),admissionEnd=main.indexOf('    config.scopedConnectionHealth=',admissionStart);
assert(admissionStart>=0&&admissionEnd>admissionStart,'missing Decky launch admission');
const sidebarAdmission=main.slice(admissionStart,admissionEnd);
const desktopPark=sidebarAdmission.match(/if\(state\.value\("known",false\)&&state\.value\("running",false\)&&mode=="desktop"\)\{\s*ymcc::deckysidebar::LaunchAdmission refusal\{false,"steam-bigpicture-required",false,"desktop"\};\s*refusal\.modeSteamPid=session\.pid;refusal\.modeSteamBirth=session\.created;refusal\.modePowerGeneration=power;\s*return refusal;\s*\}/);
const accountRead=sidebarAdmission.indexOf('const auto account=ymcc::deckysession::resolve(session,state);');
const accountRefusal=sidebarAdmission.indexOf('if(!account.value)');
const loadedRefusal=sidebarAdmission.indexOf('return {false, "decky-context-already-loaded", false};');
const reuseEvidence=sidebarAdmission.indexOf('ready.bindingScope=');
check('sidebar verifies actual bigpicture mode and parks confirmed desktop before account proof',desktopPark&&desktopPark.index<accountRead&&accountRead<accountRefusal&&accountRefusal<loadedRefusal&&sidebarAdmission.includes('if(loaded->get<bool>())'));
check('binding reuse evidence follows the existing loaded-context veto',loadedRefusal>=0&&loadedRefusal<reuseEvidence&&sidebarAdmission.includes('if(current==session&&power==currentPowerGeneration())'));
const admissionRefresh=runtime.slice(runtime.indexOf('bool requestLaunchAdmissionRefresh('),runtime.indexOf('bool requestConnectionCheck('));
check('late Steam UI event only notifies a deferred, retained or in-flight admission',observer.includes('g_deckySidebarRuntime.requestLaunchAdmissionRefresh()')&&observer.includes('g_exitRequested.load()')&&admissionRefresh.includes('if(state_.phase!="waiting-manual-steam"){')&&admissionRefresh.includes('if(state_.phase!="starting"||!state_.reason.empty())return false;')&&admissionRefresh.includes('auto expected=FinalAdmissionWake::reading;')&&admissionRefresh.includes('finalAdmissionWake_.compare_exchange_strong(expected,FinalAdmissionWake::queued)')&&admissionRefresh.includes('state_.phase=="frontend-attached"&&state_.reason=="retained-frontend-connected"')&&admissionRefresh.includes('retainedAdmissionRefreshRequested_=true;')&&!admissionRefresh.includes('config_.launchAdmission('));
const preparedWake=admissionRefresh.match(/else if\(state_\.phase=="starting"&&state_\.reason=="steam-ui-state-pending"&&\s*\(state_\.admissionDetail=="shared-mode-pending"\|\|state_\.admissionDetail=="live-busy"\)\)\{([^{}]*)\}/);
check('prepared binding mode wake cannot open a new launch intent',preparedWake&&preparedWake[1].replace(/\/\/[^\n]*/g,'').trim()==='');
check('retained admission runs on its owner and requires fresh context plus existing permission',runtime.includes('if(retainedAdmissionRequested&&admission.allowed&&!admission.bindingOnly)')&&runtime.includes('intent_==intent&&!state_.pid')&&runtime.includes('state_.phase=="frontend-attached"&&state_.reason=="retained-frontend-connected"')&&runtime.indexOf('if(enabled && known && steam && !process && config_.launchAdmission)')<runtime.indexOf('if(retainedAdmissionRequested&&admission.allowed&&!admission.bindingOnly)'));
check('no new periodic Steam observation is introduced',!policy.includes('Sleep(')&&!policy.includes('SetTimer')&&runtime.includes('WaitForMultipleObjects')&&guard.includes('WaitForMultipleObjects'));

const cssEnsure=main.slice(main.indexOf('cssGuard.ensure ='),main.indexOf('cssGuard.readMode ='));
check('production CSS gate allows current Big Picture independently of Decky startup grants',cssEnsure.includes('appearanceModeReady(current, g_steamModeObserver.snapshot(current, power))')&&!cssEnsure.includes('g_steamLinkAdmission')&&cssEnsure.indexOf('appearanceModeReady')<cssEnsure.indexOf('probeBackend()')&&cssEnsure.includes('waiting-steam-ui'));
const cssConfirm=main.slice(main.indexOf('cssGuard.confirmIdle ='),main.indexOf('cssGuard.ensure ='));
check('production automatic helper rechecks current Steam identity and mode at its final boundary',cssConfirm.includes('sameSession(session, current)')&&cssConfirm.includes('appearanceModeReady')&&cssConfirm.indexOf('appearanceModeReady')<cssConfirm.indexOf('g_steamCssUse.confirmAndIdle'));
check('Decky restoration uses ON and exact current Big Picture without granting Steam startup authority',sidebarAdmission.includes('!g_deckySidebarRuntime.snapshot().enabled')&&sidebarAdmission.includes('PowerLifecycle::Ready')&&sidebarAdmission.includes('ymcc::deckysession::bigPicture(session,state)')&&!sidebarAdmission.includes('g_steamLinkAdmission.allows')&&!sidebarAdmission.includes('ymcc-startup-observation-only')&&!/launchSteam|ShellExecute|SetUIMode/.test(sidebarAdmission));
const modeChanged=observer.slice(observer.indexOf('modeObserver.changedWithTrigger ='),observer.indexOf('modeObserver.settled ='));
const seeded=modeChanged.indexOf('g_steamLinkAdmission.observeMode(session, mode, state.value("modeEpoch",std::string{}))');
check('verified mode seeds Decky admission before the admission wake',seeded>=0&&seeded<modeChanged.indexOf('g_deckySidebarRuntime.requestLaunchAdmissionRefresh'));
check('changed mode sends only desktop to CSS; Big Picture uses its separate publication',/if \(mode == "desktop"\)\s*\{\s*try\s*\{\s*g_steamCssGuard\.observeMode\(session, \{ymcc::steamcss::UiMode::Desktop,/.test(modeChanged)&&(modeChanged.match(/g_steamCssGuard\.observeMode\(/g)||[]).length===1&&observer.includes('modeObserver.cssBigPicturePublished ='));
check('CEF epoch changes alone cannot grant an entry',policy.includes('lastMode_ == Mode::Desktop || steamui::laterModeEntry(lastEpoch_, epoch)'));

const uiNative=fs.readFileSync(path.join(snapshot,'steam_ui_mode.h'),'utf8'),uiBridge=fs.readFileSync(path.resolve(import.meta.dirname,'../src/bridge/steamUi.ts'),'utf8'),view=fs.readFileSync(path.resolve(import.meta.dirname,'../src/views/SteamView.vue'),'utf8');
const nativeSet=uiNative.slice(uiNative.indexOf('inline Json set('),uiNative.indexOf('inline bool dispatchRecoveryMode('));
const nativeIntent=nativeSet.match(/if \(!args\.is_object\(\) \|\| !args\.contains\("userInitiated"\) \|\| !args\["userInitiated"\]\.is_boolean\(\) \|\| !args\["userInitiated"\]\.get<bool>\(\)\)\s*throw std::runtime_error\("Steam UI switch requires an explicit user action"\);/);
const identityRead=nativeSet.indexOf('observer.identitySnapshot()');
check('native mode command requires an explicit boolean manual intent before session or shell access',nativeIntent&&nativeIntent.index<identityRead&&identityRead<nativeSet.indexOf('dispatchClientCommandOwned('));
check('typed bridge refuses unmarked automatic mode changes without compatibility fallback',uiBridge.includes('intent?.userInitiated !== true')&&uiBridge.includes('userInitiated: true }')&&!uiBridge.includes('switchMode(state, mode)'));
const require=createRequire(new URL('../package.json',import.meta.url)), ts=require('typescript');
function steamViewRouting(source){
 const script=source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)?.[1];assert(script);
 const tree=ts.createSourceFile('SteamView.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
 assert.equal(tree.parseDiagnostics.length,0);
 const names=['switchSteamMode','toggleSteamPower','launch'];
 const [switcher,click,launch]=names.map(name=>{
  const declarations=tree.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name&&node.body);
  assert.equal(declarations.length,1);return declarations[0];
 });
 const serviceCalls=[],switchRefs=[],clickRefs=[];
 function scan(node){
  if(ts.isPropertyAccessExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='steamUi'&&node.name.text==='switchMode')serviceCalls.push(node);
  if(ts.isIdentifier(node)&&node.text==='switchSteamMode'&&node!==switcher.name)switchRefs.push(node);
  if(ts.isIdentifier(node)&&node.text==='toggleSteamPower'&&node!==click.name)clickRefs.push(node);
  ts.forEachChild(node,scan);
 }
 const within=(node,owner)=>node.getStart(tree)>=owner.body.getStart(tree)&&node.end<=owner.body.end;
 scan(tree);
 const call=serviceCalls[0]?.parent,intent=call?.arguments?.[2],handler=switchRefs[0];
 const guarded=handler&&ts.isCallExpression(handler.parent)&&handler.parent.expression===handler&&within(handler,click);
 const manual=intent&&ts.isObjectLiteralExpression(intent)&&intent.properties.some(p=>ts.isPropertyAssignment(p)&&
  ts.isIdentifier(p.name)&&p.name.text==='userInitiated'&&p.initializer.kind===ts.SyntaxKind.TrueKeyword);
 return {valid:serviceCalls.length===1&&ts.isCallExpression(call)&&call.expression===serviceCalls[0]&&within(call,switcher)&&
  !!manual&&switchRefs.length===1&&guarded&&clickRefs.length===0&&/@click="toggleSteamPower"/.test(source),
  launch:launch.getText(tree),functions:[switcher,click].map(node=>node.getText(tree)).join('\n')};
}
const uiRoute=steamViewRouting(view);
check('only the explicit Steam power click reaches the single manual-marked mode service',uiRoute.valid);
check('launch confirmation never sends a delayed mode correction',!view.includes('switchLaunchedSteamToBigPicture')&&!uiRoute.launch.includes('switchMode('));
check('source guard detects a missing manual flag and a second automatic caller',
 !steamViewRouting(view.replace('steamUi.switchMode(state, target, { userInitiated: true','steamUi.switchMode(state, target, { userInitiated: false')).valid&&
 !steamViewRouting(view.replace('</script>','\nfunction automaticModeProbe(){ switchSteamMode(); }\n</script>')).valid);
const js=ts.transpileModule(uiRoute.functions+'\nmodule.exports={toggleSteamPower};',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
async function clickMode({running=true,mode='desktop',birth='old',revoke=false,submit=true}={}){
 const events=[],module={exports:{}},busy={value:false};
 const original={known:true,running:true,pid:13,birth:'old',mode:'desktop'};
 const fresh={...original,mode,birth};
 const context={module,busy,running:{value:running},steamUiState:{value:original},steamPendingTarget:{value:null},steamChecking:{value:false},
  steamPowerIntent:0,steamReadEpoch:0,steamObservationEpoch:0,steamEventTimer:null,steamPowerPending:false,steamActive:true,
  stopSteamConfirmation(){},captureSteamButtonFeedback:()=>()=>events.push('feedback'),isUiVisible:()=>true,
  async launch(){events.push('launch')},async detectSteamState(){if(revoke)context.steamPowerIntent++;return fresh;},
  acceptSteamState(){},showNotice(){},finishSteamPower(){busy.value=false;},confirmSteamState(){events.push('confirm');},
  steamUi:{async switchMode(state,target,options){assert.equal(state,fresh);assert.equal(options.userInitiated,true);
   events.push(target);if(submit)options.onSubmitted();}},
 };
 vm.runInNewContext(js,context);await module.exports.toggleSteamPower({});return events;
}
assert.deepEqual(await clickMode(),['bigpicture','feedback','confirm']);
assert.deepEqual(await clickMode({submit:false}),['bigpicture','confirm']);
check('the running click carries manual intent and only submission fires its feedback',true);
assert.deepEqual(await clickMode({running:false}),['launch']);
assert.deepEqual(await clickMode({mode:'bigpicture'}),[]);
assert.deepEqual(await clickMode({birth:'other'}),[]);
assert.deepEqual(await clickMode({revoke:true}),[]);
check('the stopped click only launches; already-completed mode, changed birth and retired intent never switch',true);
const library=fs.readFileSync(path.join(snapshot,'custom-steam-library/workspace_host.cpp'),'utf8'),libraryUi=fs.readFileSync(path.resolve(import.meta.dirname,'../CustomSteamLibrary/workspace-ui/app.js'),'utf8');
check('library success and failure have no Steam relaunch or bigpicture branch',!library.includes('restartSteamBigPicture')&&!library.includes('L" -bigpicture"')&&!library.includes('steam://open/gamepadui'));
check('library frontend does not request an implicit Steam restart',!libraryUi.includes('restartSteamBigPicture')&&!libraryUi.includes('自动重启 Steam 大屏'));
const launchCore=fs.readFileSync(path.join(snapshot,'steam_native_launch.h'),'utf8'),launchWindows=fs.readFileSync(path.join(snapshot,'steam_native_launch_windows.h'),'utf8'),launchBridge=fs.readFileSync(path.resolve(import.meta.dirname,'../src/bridge/yeman.ts'),'utf8');
check('manual Steam bridge never invokes a legacy launcher',!launchBridge.includes('YeManSteam.vbs')&&!launchBridge.includes('YeManSteam.bat')&&launchBridge.includes("'steam.ui.launch', selectedExecutable === undefined ? { userInitiated: true } : { userInitiated: true, selectedExecutable }"));
check('boot preference preserves the advanced-start BAT contract',launchWindows.includes('command=L\"\\\"\"+(pathfs::path(powerControl)/L\"YeManSteam.bat\").wstring()+L\"\\\"\"')&&launchBridge.includes("'steam.startup.set', { enabled: on, ...(repairCommand ? { repairCommand: true } : {})")&&!launchBridge.includes('STEAM_EARLYSTART_CONTENT'));
const legacyLogonCall=main.indexOf('steamlaunch::refuseLegacyLogonCommand');
check('retired logon command exits before ordinary app and device startup',legacyLogonCall>=0&&legacyLogonCall<main.indexOf('int hwinfoExit=0;')&&!main.includes('steamlaunch::tryLogonCommand'));
const manualShellStart=launchWindows.indexOf('    bool spawnSteamShell('),manualShellEnd=launchWindows.indexOf('    bool spawnManualSteam(',manualShellStart),manualShell=launchWindows.slice(manualShellStart,manualShellEnd),automaticWindows=launchWindows.slice(0,manualShellStart)+launchWindows.slice(manualShellEnd);
const shellDispatch=manualShell.indexOf('ShellExecuteExW(&request)'),manualArgs=manualShell.indexOf('if(!manualSteamArgumentsAllowed(arguments))return false;'),fallbackAllowed=manualShell.indexOf('if(!manualSteamFallbackAllowed(executable))return false;');
check('native cold start has no observer or script fallback; shell dispatch stays manual-only',manualShellStart>0&&manualShellEnd>manualShellStart&&!/(?:Sleep\(|SetTimer|ShellExecute|wscript|cscript|powershell|CreateJobObject|AssignProcessToJobObject)/.test(automaticWindows)&&!/(?:Sleep\(|SetTimer|wscript|cscript|powershell|CreateJobObject|AssignProcessToJobObject)/.test(manualShell)&&manualArgs>=0&&manualArgs<fallbackAllowed&&fallbackAllowed<shellDispatch&&(launchWindows.match(/ShellExecuteExW\(/g)||[]).length===1&&launchCore.includes('return value.empty()||value==startupArguments;')&&/origin==Origin::Manual\s*\? io\.spawnManualSteam\(executable,selectedExecutable\.empty\(\)\?startupArguments:L""\)\s*:\s*io\.spawn\(/.test(launchCore)&&launchCore.includes('now-state.dispatchedAt<40000'));
const consume=launchCore.indexOf('state.bootConsumed=true;'),saveAfterConsume=launchCore.indexOf('if(!receipt.saveLedger(state))',consume),firstPresence=launchCore.indexOf('io.snapshot(');
check('logon request is consumed before Steam IO and cannot replay on restart',launchCore.indexOf('if(state.bootConsumed)')>=0&&launchCore.indexOf('if(state.bootConsumed)')<consume&&consume<saveAfterConsume&&saveAfterConsume<firstPresence&&launchWindows.includes('FlushFileBuffers(receipt_)'));
const record={ok:true,passed:cases.length,cases,scope:'Current mainline source, startup admission/dispatch ordering checks; no real Steam or loader actions'};writeEvidence?.(record);console.log(JSON.stringify({ok:true,passed:cases.length},null,2));
