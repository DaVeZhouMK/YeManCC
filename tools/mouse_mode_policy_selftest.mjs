import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
import {calibrationToolchainPreamble,withMotionOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
const args=process.argv.slice(2),positional=[];let selected=null,mainSource=null;
for(let i=0;i<args.length;++i){
 if(args[i]==='--selected'){assert.equal(selected,null,'Duplicate selection');selected=args[++i];assert.ok(['release-retry','mode-save','shortcut-modes','isolation-stop','external-owner','desktop-speed','joy-speed','application-copy-boundary'].includes(selected),'Unknown mouse policy selection');}
 else if(args[i]==='--main-source'){assert.equal(mainSource,null,'Duplicate main source');assert.ok(args[i+1]&&!args[i+1].startsWith('--'),'Missing main source');mainSource=path.resolve(args[++i]);}
 else {assert.ok(!args[i].startsWith('--'),'Unknown mouse policy option: '+args[i]);positional.push(args[i]);}
}
assert(positional.length<=1,'Expected at most one evidence directory');
const root=path.resolve(import.meta.dirname,'..');
await withMotionOutput(path.resolve(root,'../../..'),positional[0],async out=>{
const resultPath=path.join(out,'mouse-policy-result.json');
assert.equal(path.relative(out,fs.realpathSync(out)),'','Evidence directory must resolve to itself');
assert.equal(fs.lstatSync(resultPath,{throwIfNoEntry:false}),undefined,'Existing mouse policy receipt');
const inputs=[mainSource||'native/main.cpp','native/game_application_catalog.h','native/game_library_blacklist_entries.h','native/mouse_mode_application_rules.h','tools/fixtures/legion_motion_consumer/extract_main.mjs','native/mouse_mode_policy.h','native/mouse_mode_foreground.h','native/mouse_mode_foreground_rules.h','native/sleep_power_state.h','tools/mouse_mode_policy_selftest.cpp','deps/json/json.hpp'];const hash=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');const hashes=Object.fromEntries(inputs.map(f=>[f,hash(path.resolve(root,f))]));
const inherited=process.env.YMCC_MOUSE_FIXTURE_INHERIT_TOOLCHAIN==='1';
const prefix=inherited?'@echo off\r\n':calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat');const results=[];
const variants=selected==='mode-save'?['Checked','Optimized','ignore-mode-save-failure','ignore-mode-save-conflict']:selected?['Checked','Optimized','release-retry-disabled','release-retry-no-backoff','release-retry-no-context-check','stale-off-publication']:['Checked','Optimized','desktop-guard-removed','old-shell-class-filter','stale-off-publication','old-desktop-only','category-guards-removed'];
for(const variant of selected==='desktop-speed'?['Checked','Optimized','desktop-still-debounced']:selected==='joy-speed'?['Checked','Optimized','joy-still-debounced']:selected==='isolation-stop'||selected==='external-owner'||selected==='shortcut-modes'||selected==='application-copy-boundary'?['Checked','Optimized']:variants){
 // Variant logs are evidence; the compiler tree always has a fresh owner.
 const evidence=path.join(out,variant);fs.mkdirSync(evidence);
 const evidenceRoot=fs.realpathSync(out);
 const dir=fs.mkdtempSync(path.join(evidenceRoot,'.mouse-policy-build-'));
 try {
 const replaceOnce=(text,before,after)=>{assert.equal(text.split(before).length,2,'Missing or ambiguous mutation anchor: '+variant);return text.replace(before,after);};
 let header=fs.readFileSync(path.join(root,'native/mouse_mode_policy.h'),'utf8');
 const mutate=(before,after)=>{header=replaceOnce(header,before,after);};
 if(variant==='desktop-guard-removed')mutate('if(!c.window)return {false,"unknown","foreground_unconfirmed"};','if(!c.window)return {true,"desktop","foreground_unconfirmed"};');
 if(variant==='stale-off-publication')mutate('if(backendEpoch.load()!=expectedEpoch)return 0;','/* removed readback epoch fence */');
 if(variant==='old-desktop-only')mutate('if(c.identityKnown&&!c.foregroundImage.empty())return {true,"desktop","non_game_foreground"};','/* old desktop-only admission */');
 if(variant==='category-guards-removed'){
  mutate('if(c.emulator)return {false,"emulator","emulator_foreground"};','');
  mutate('if(c.gameLibrary)return {false,"game-library","game_library_foreground"};','');
 }
 if(variant==='desktop-still-debounced'||variant==='joy-still-debounced'){
  const anchor='   const auto revisionCurrent=';
  const condition=variant==='desktop-still-debounced'?'context.desktopOnly':'!context.desktopOnly';
  mutate(anchor,'   if(d.on&&m!=Mode::Off&&'+condition+'){std::unique_lock lock(mx);if(cv.wait_for(lock,std::chrono::milliseconds(180),[&]{return stopping.load()||revision.load()!=rev||!focusFresh();})){first=true;continue;}}\n'+anchor);
 }
 if(variant==='release-retry-disabled')mutate('if(!refresh&&!first&&!focusRetry&&context==previous&&m==priorMode&&!releasePending&&!migrationPending)','if(!refresh&&!first&&!focusRetry&&context==previous&&m==priorMode&&!migrationPending)');
 if(variant==='release-retry-no-backoff')mutate('if(releasePending&&retryNow()<releaseDue)','if(false)');
 if(variant==='release-retry-no-context-check')mutate('if(!current()||backendEpoch.load()!=readEpoch)','if(backendEpoch.load()!=readEpoch)');
 fs.writeFileSync(path.join(dir,'mouse_mode_policy.h'),header);
 let rules=fs.readFileSync(path.join(root,'native/mouse_mode_foreground_rules.h'),'utf8');
 if(variant==='old-shell-class-filter'){
  rules=replaceOnce(rules,'inline bool desktopSurface(std::wstring_view image,std::wstring_view windows,std::wstring_view) {',
   'inline bool desktopSurface(std::wstring_view image,std::wstring_view windows,std::wstring_view windowClass) {');
  rules=replaceOnce(rules,'return classifyDesktopSurface(image,windows)!=DesktopSurface::Other;',
   'const auto surface=classifyDesktopSurface(image,windows); if(surface==DesktopSurface::Explorer)return windowClass==L"Progman"||windowClass==L"Shell_TrayWnd"; return surface!=DesktopSurface::Other;');
 }
 fs.writeFileSync(path.join(dir,'mouse_mode_foreground_rules.h'),rules);
 const main=fs.readFileSync(mainSource||path.join(root,'native/main.cpp'),'utf8');
 if(selected==='isolation-stop'){
  const hook=extract(main,'mousePolicyForegroundEvent').code;
  assert.match(hook,/if\(request&&ymcc::mousePolicy::exclusiveProviderStopping\(request->input\.load\(std::memory_order_acquire\)\)\)\s*g_mousePolicy\.desktopProviderAvailable\(\);[^\n]*\n\s*else g_mousePolicy\.foregroundChanged\(\);/);
 }
 fs.writeFileSync(path.join(dir,'mouse_mode_application_consumer.inc'),['mousePolicyWakeConfirmedGame','mouseModeObserveForeground'].map(name=>extract(main,name).code).join('\n'));
 const mouseHoldThreshold=main.match(/^static constexpr std::uint64_t kLegacyMouseHoldThresholdMs = \d+;/m);
 assert.ok(mouseHoldThreshold,'Missing native mouse hold threshold');
 let policy=[mouseHoldThreshold[0],...['mouseModeRequestExpired','mousePolicySavedModeValid','mousePolicySaveMode','mousePolicySet','mousePolicySetDirect','mousePolicyAdvance','toggleMouseMode','mouseModeNextShortcutAttempt','mouseModeReportLegacyRouteBlocked','mouseModeReportLegacyHoldReset','mouseModeSubmitShortcut','gamepadSerialSubmitCurrentPower','nativeYmccShortcutSubmit','gamepadResetNativeState','resetParentShortcutStateForCustomSteamLibrary'].map(name=>extract(main,name).code)].join('\n');
 const mutatePolicy=(before,after)=>{assert.equal(policy.split(before).length,2,'Missing mode mutation: '+variant);policy=policy.replace(before,after);};
 if(variant==='ignore-mode-save-failure')mutatePolicy('if(committed||unchanged)return','if(!conflict)return');
 if(variant==='ignore-mode-save-conflict')mutatePolicy('||(expected&&observed!=*expected)','');
 fs.writeFileSync(path.join(dir,'mouse_policy_set_consumer.inc'),policy);
 const holdStart=main.indexOf('    static bool mouseChordPreviouslySampled=false;');
 const holdTail=main.slice(holdStart).search(/^    \{\r?\n        UiCostGamepadSpan uiInputCost/m);
 const holdEnd=holdTail<0?-1:holdStart+holdTail;
 assert.ok(holdStart>=0&&holdEnd>holdStart,'Missing actual legacy hold branch');
 fs.writeFileSync(path.join(dir,'mouse_legacy_hold_consumer.inc'),main.slice(holdStart,holdEnd));
 const sliderStart=main.indexOf('struct ShortcutSliderHold {');
 const sliderEnd='static ShortcutSliderHold s_tdpSliderHold, s_brightnessSliderHold;';
 const sliderStop=main.indexOf(sliderEnd,sliderStart);
 assert.ok(sliderStart>=0&&sliderStop>sliderStart,'Missing slider hold declarations');
 fs.writeFileSync(path.join(dir,'mouse_slider_hold.inc'),main.slice(sliderStart,sliderStop+sliderEnd.length));
 fs.writeFileSync(path.join(dir,'mouse_auto_rules_consumer.inc'),['mouseConfigPowerExpired','mouseAutoRulesParse','mouseAutoRulesSnapshot','mouseAutoRulesSet'].map(name=>extract(main,name).code).join('\n'));
 fs.copyFileSync(path.join(root,'native/mouse_mode_application_rules.h'),path.join(dir,'mouse_mode_application_rules.h'));
 const runtime=inherited?(variant==='Checked'?'/MTd':'/MT'):(variant==='Checked'?'/MDd':'/MD');
 const cmd=prefix+'set "CL="\r\nset "_CL_="\r\ncl /nologo /std:c++20 /utf-8 /EHsc /W4 '+(variant==='Checked'?'/Od /RTC1':'/O2')+' '+runtime+' /I"'+dir+'" /I"'+root+'/native" /I"'+root+'/deps/json" "'+root+'/tools/mouse_mode_policy_selftest.cpp" /Fo"'+dir+'/test.obj" /Fe"'+dir+'/test.exe"\r\nexit /b %errorlevel%\r\n';fs.writeFileSync(path.join(dir,'compile.cmd'),cmd);
 const build=spawnSync('cmd.exe',['/d','/c',path.join(dir,'compile.cmd')],{cwd:dir,env:{...process.env,TEMP:dir,TMP:dir,TMPDIR:dir},encoding:'utf8',windowsHide:true,timeout:60000});fs.writeFileSync(path.join(evidence,'build.log'),build.stdout+'\n'+build.stderr,{flag:'wx'});assert.equal(build.status,0,'Policy compilation failed: '+dir);
 const scenario=variant==='stale-off-publication'?'readback-epoch-fence':variant==='release-retry-no-context-check'?'current-context-and-mode':'stable-game-provider-recovers';
 const selection=selected==='mode-save'||selected==='desktop-speed'||selected==='joy-speed'||selected==='application-copy-boundary'?selected:selected?(variant==='Checked'||variant==='Optimized'?selected:'release-retry:'+scenario):null;
 const runArgs=selection?['--selected',selection]:[];
 const run=spawnSync(path.join(dir,'test.exe'),runArgs,{cwd:dir,env:{...process.env,TEMP:dir,TMP:dir,TMPDIR:dir},encoding:'utf8',windowsHide:true,timeout:25000});fs.writeFileSync(path.join(evidence,'execution.log'),run.stdout+'\n'+run.stderr,{flag:'wx'});const report=JSON.parse(run.stdout);
 const rejection=selected?{'release-retry-disabled':'release-retry-stable-game-recovers-without-context-change','release-retry-no-backoff':'release-retry-never-runs-before-backoff','release-retry-no-context-check':'release-retry-reobserves-before-off-dispatch','stale-off-publication':'release-retry-old-result-cannot-overwrite-new-readback-epoch'}:{'desktop-guard-removed':'null-foreground-never-desktop','old-shell-class-filter':'logged-explorer-popup-remains-desktop','stale-off-publication':'inflight-retained-off-must-not-overwrite-new-readback','old-desktop-only':'ordinary-browser-with-no-game-enables','category-guards-removed':'shared-emulator-profile-blocked-before-game-threshold'};
 const expectedRejection=variant==='desktop-still-debounced'?'desktop-speed-prepare-must-not-debounce':variant==='joy-still-debounced'?'joy-speed-start-must-not-debounce':selected==='mode-save'?{'ignore-mode-save-failure':'failed-mode-write-cannot-confirm','ignore-mode-save-conflict':'conflict-returns-observed-disk-mode-without-confirming'}[variant]:rejection[variant];
 if(expectedRejection){assert.equal(run.status,1);assert.equal(report.error,expectedRejection);}else {assert.equal(run.status,0,JSON.stringify(report));assert.equal(report.status,'PASS');if(selection)assert.equal(report.selection,selection);}
 results.push({variant,selection,expectedRejection:!!expectedRejection,...report});
 } finally {
  const resolved=fs.realpathSync(dir);
  assert.equal(resolved,dir,'Build directory identity changed');
  assert.equal(path.dirname(resolved),evidenceRoot,'Build directory escaped evidence root');
  assert.ok(path.basename(resolved).startsWith('.mouse-policy-build-'),'Build directory owner mismatch');
  const retired=fs.readdirSync(resolved,{withFileTypes:true}).filter(entry=>entry.isFile()).map(entry=>{
   const file=path.join(resolved,entry.name);return {name:entry.name,bytes:fs.statSync(file).size,sha256:hash(file)};
  });
  fs.writeFileSync(path.join(evidence,'retired-build-files.json'),JSON.stringify(retired,null,2),{flag:'wx'});
  fs.rmSync(resolved,{recursive:true,maxRetries:3,retryDelay:100});
 }
}
for(const [f,h]of Object.entries(hashes))assert.equal(hash(path.resolve(root,f)),h,'Input changed: '+f);
fs.writeFileSync(resultPath,JSON.stringify({status:'PASS',selection:selected,sourceHashes:hashes,results},null,2),{flag:'wx'});console.log(JSON.stringify({status:'PASS',selection:selected,results},null,2));
});
