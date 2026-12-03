import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';

const [out,source=path.join(import.meta.dirname,'../native/main.cpp')]=process.argv.slice(2);
assert.ok(out,'Expected generated include path');
const text=fs.readFileSync(source,'utf8');
const functions=['inputHostBeginBuildPersona','inputHostEndBuildPersona','inputHostSetBoundPersona','inputHostClearBoundPersona',
  'desktopMouseSetCursorDemand','desktopMouseRecordRouteFact',
  'sgBaseName','sgNamePatternMatches','sgNameExcludedBy','nativeIsConfiguredGameExe',
  'desktopMouseFocusBoundary','desktopMouseBoundary','nativeValveStoreObservation','desktopMousePhysicalFrame',
  'desktopMouseRetireExcludedXbox','desktopMouseObserveXboxIdentity','desktopMouseOfferInput','desktopMouseDisarm',
  'desktopMouseDeckPower','desktopMousePauseForFocus','desktopMouseFocusCanResume','desktopMouseResumePointer',
  'desktopMouseGameClear','desktopMouseBeforeExecutableLaunch','desktopMouseFinishExecutableLaunch','desktopMouseWithExecutableLaunch',
  'desktopMouseWantsStartupWindowFact','desktopMouseGameStartupHint','desktopMouseOfferAutomaticGame','desktopMouseSourceKnownAbsent','desktopMouseReadDeckState','desktopMouseRefreshDeckProof','desktopMouseRefreshGameProof','desktopMouseForegroundCurrent','desktopMouseCurrent','desktopMouseFocusGap','desktopMouseRebindFocus','desktopMouseWindowPermitted','desktopMouseShellChromeRoot',
  'desktopMouseSourceCurrent','desktopMouseCursorVisibility','desktopMouseWakeCursor','desktopMousePopup','desktopMouseDispatch',
  'desktopMouseSilenceRemainingMs','desktopMouseActiveRemainingMs','desktopMouseDeadline','desktopMousePump'];
const definitions=functions.map(name=>extract(text,name));
const cursor=text.match(/^enum class DesktopCursor \{[^\r\n]+\};/m);
assert.ok(cursor,'Missing production cursor visibility type');
const observation=extract(text,'DesktopCursorObservation','struct');
const launchHandler=text.match(/ipc_on\("shell\.execute",[\s\S]+?\n    \}\);/)?.[0];
assert.match(launchHandler??'',/desktopMouseWithExecutableLaunch\(executable,\[&\]\(\) -> INT_PTR \{\s*return isDirectSteamShellTarget\(program\)[\s\S]+?shellExecute\(/);
const inventory=fs.readFileSync(path.join(path.dirname(source),'game_process_inventory.h'),'utf8');
const revoke=extract(inventory,'invalidateIfCurrent');
definitions.unshift({...revoke,code:`namespace ymcc::gameInventory {\n${revoke.code}\n}`});
fs.writeFileSync(out,[cursor[0],observation.code,...definitions.map(fn=>fn.code)].join('\n'),{flag:'wx'});
console.log(JSON.stringify([observation,...definitions].map(({symbol,sha256})=>({symbol,sha256}))));
