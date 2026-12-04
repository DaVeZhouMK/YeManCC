import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';

const [out,source=path.join(import.meta.dirname,'../native/main.cpp')]=process.argv.slice(2);
assert.ok(out,'Expected generated include path');
const text=fs.readFileSync(source,'utf8');
const functions=['inputHostBeginBuildPersona','inputHostEndBuildPersona','inputHostSetBoundPersona','inputHostClearBoundPersona',
  'desktopMouseSetCursorDemand','desktopMouseRecordRouteFact','desktopMouseNoteForeground',
  'U2W','ascii_lower','hex_value','url_decode_path','sgBaseName','sgNamePatternMatches','sgNameExcludedBy','nativeIsConfiguredGameExe',
  'desktopMouseFocusBoundary','desktopMouseBoundary','mousePolicyWakeConfirmedGame','nativeValveStoreObservation','desktopMousePhysicalFrame',
  'desktopMouseRetireExcludedXbox','desktopMouseObserveXboxIdentity','desktopMouseXboxSampleBinding','desktopMouseOfferInput','desktopMouseDisarm',
  'desktopMouseDeckPower','desktopMouseDeckCurrent','desktopMousePauseForFocus','desktopMouseFocusCanResume','desktopMouseResumePointer',
  'desktopMouseGameClear','desktopMouseSteamAppId','desktopMouseSteamGameLaunch','desktopMouseShellOpenLaunchPath','desktopMouseBeforeExecutableLaunch',
  'desktopMouseFinishExecutableLaunch','desktopMouseWithExecutableLaunch','desktopMouseSteamCliGameLaunch','desktopMouseWithSteamGameLaunch',
  'desktopMouseWantsStartupWindowFact','desktopMouseGameStartupHint','desktopMouseOfferAutomaticGame','desktopMouseSourceKnownAbsent','desktopMouseReadDeckState','desktopMouseRefreshDeckProof','desktopMouseRefreshGameProof','desktopMouseForegroundCurrent','desktopMouseFocusCurrent','desktopMouseAuthorityCurrent','desktopMouseCurrent','desktopMouseCanBridgeFocus','desktopMouseObserveFocusVerdict','desktopMouseFocusGap','desktopMouseRebindFocus','desktopMouseWindowPermitted','desktopMouseShellChromeRoot',
  'desktopMouseSourceCurrent','desktopMouseCursorVisibility','desktopMousePrepareCursorWake','desktopMousePopup','desktopMouseDispatchPendingFocus','desktopMouseDispatch',
  'desktopMouseSilenceRemainingMs','desktopMouseActiveRemainingMs','desktopMouseDeadline','desktopMousePump'];
const definitions=functions.map(name=>extract(text,name));
const cursor=text.match(/^enum class DesktopCursor \{[^\r\n]+\};/m);
assert.ok(cursor,'Missing production cursor visibility type');
const launchIntent=text.match(/^enum class DesktopMouseLaunchIntent \{[^\r\n]+\};/m);
assert.ok(launchIntent,'Missing production launch intent type');
const observation=extract(text,'DesktopCursorObservation','struct');
const launchHandler=text.match(/ipc_on\("shell\.execute",[\s\S]+?\n    \}\);/)?.[0];
assert.match(launchHandler??'',/desktopMouseWithExecutableLaunch\(executable,\[&\]\(\) -> INT_PTR \{\s*return isDirectSteamShellTarget\(program\)[\s\S]+?shellExecute\(/);
assert.match(launchHandler??'',/const auto hint=a\.find\("gameLaunch"\);\s*const auto intent=hint!=a\.end\(\)&&hint->is_boolean\(\)&&hint->get<bool>\(\)\?\s*DesktopMouseLaunchIntent::GameExecutable:DesktopMouseLaunchIntent::Unspecified;[\s\S]*?\},intent\);/);
const src=path.join(path.dirname(source),'../src');
assert.match(fs.readFileSync(path.join(src,'bridge/api.ts'),'utf8'),/executeGame:\s*\(program: string\)\s*=>\s*invoke<boolean>\('shell\.execute',\s*\{ program, args: \[\], gameLaunch: true \}\)/);
for(const file of ['views/QuickAppView.vue','components/GameQuickActions.vue']){
  assert.match(fs.readFileSync(path.join(src,file),'utf8'),/await shell\.executeGame\(gamePath\);/);
}
const openHandler=text.match(/ipc_on\("shell\.open",[\s\S]+?\n    \}\);/)?.[0];
assert.match(openHandler??'',/is_allowed_shell_target\(target\)[\s\S]*?dispatchGenericSteamShell\([\s\S]*?desktopMouseWithExecutableLaunch\(desktopMouseShellOpenLaunchPath\(target\),\[&\]\{\s*return [^;]*shellExecute\([^;]*wideTarget\.c_str\(\)/);
assert.match(extract(text,'dispatchGenericSteamShell').code,/if\(!dispatch\|\|!current\(\)\)throw[^;]*;\s*const auto result=desktopMouseWithSteamGameLaunch\(file\?file:L"",\[&\]\{\s*return [^;]*shellExecute\(window,verb,file,parameters,directory,show\)\);\s*\},parameters\);/);
assert.match(text,/g_desktopMouseActiveProfile=g_desktopMouseProfile;\s*g_desktopMouseStickInterest\.store\(ymcc::desktopMouse::stickInterest\(g_desktopMouseActiveProfile\),std::memory_order_relaxed\);[\s\S]*?g_desktopMouseFeedSession\.fetch_add\(1,std::memory_order_release\);\s*g_desktopMouseFeeding\.store\(true,std::memory_order_release\);/);
const sampler=extract(text,'gamepadReadStateUnlocked').code;
assert.match(sampler,/DWORD canonicalRc = ymccXInputGetState14\(i, &s\);[\s\S]*?g_xinputPads\[i\] = s\.Gamepad;[\s\S]*?const auto desktopBindingBefore=desktopSession\?\s*desktopMouseXboxSampleBinding\(i,diagnosticReadIdentity,diagnosticReadPower\):0;[\s\S]*?feedbackIdentityRetry=xinputFeedbackIdentityProbe\(i,true,[\s\S]*?if\(desktopSession&&desktopBindingBefore!=desktopMouseXboxSampleBinding\(i,diagnosticReadIdentity,diagnosticReadPower\)\)\s*desktopUnboundXboxSamples\|=slotBit;/);
assert.match(sampler,/desktopMouseOfferInput\(admittedMask,live&&inputSource=="msi-dinput",pad,msiCanonicalReadProof,\s*probeNow,diagnosticReadPowerKnown,diagnosticReadPower,diagnosticReadTopology,diagnosticReadIdentity,desktopSession,desktopUnboundXboxSamples\);/);
const foreground=extract(text,'mouseModeObserveForeground').code;
assert.match(foreground,/std::uint64_t deckToken=0;[\s\S]*?g_desktopMouseDeckProof\.state\(GetTickCount64\(\),desktopMouseDeckPower\(desktopPower\),&deckToken\)[\s\S]*?context\.desktopDeckToken=deckToken;/);
const inventory=fs.readFileSync(path.join(path.dirname(source),'game_process_inventory.h'),'utf8');
const revoke=extract(inventory,'invalidateIfCurrent');
definitions.unshift({...revoke,code:`namespace ymcc::gameInventory {\n${revoke.code}\n}`});
fs.writeFileSync(out,[cursor[0],launchIntent[0],observation.code,...definitions.map(fn=>fn.code)].join('\n'),{flag:'wx'});
console.log(JSON.stringify([observation,...definitions].map(({symbol,sha256})=>({symbol,sha256}))));
