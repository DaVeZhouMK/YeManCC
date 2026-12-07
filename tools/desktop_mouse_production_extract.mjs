import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';

const [out,source=path.join(import.meta.dirname,'../native/main.cpp')]=process.argv.slice(2);
assert.ok(out,'Expected generated include path');
const text=fs.readFileSync(source,'utf8');
const functions=['sgBaseName','sgNamePatternMatches','sgNameExcludedBy','nativeIsConfiguredGameExe',
  'desktopMouseFocusBoundary','desktopMouseBoundary','desktopMouseVirtualOwnerChanged','desktopMouseUpdateVirtualOwnerLocked',
  'inputHostBeginBuildPersona','inputHostEndBuildPersona','inputHostSetBoundPersona','inputHostClearBoundPersona',
  'revokeSharedPowerMirrors','nativeValveStoreObservation','desktopMousePhysicalFrame','desktopMouseOfferInput','desktopMouseDisarm',
  'desktopMousePauseForFocus','desktopMouseResumePointer',
  'desktopMouseGameClear','desktopMouseBeforeExecutableLaunch','desktopMouseFinishExecutableLaunch','desktopMouseWithExecutableLaunch',
  'desktopMouseWantsStartupWindowFact','desktopMouseGameStartupHint','desktopMouseSourceKnownAbsent','desktopMouseRefreshGameProof','desktopMouseForegroundCurrent','desktopMouseCurrent','desktopMouseWindowPermitted','desktopMouseMenuApproach',
  'desktopMouseSourceCurrent','desktopMouseCursorVisibility','desktopMouseWakeCursor','desktopMousePopup','desktopMouseDispatch',
  'desktopMouseSilenceRemainingMs','desktopMouseActiveRemainingMs','desktopMouseDeadline','desktopMousePump'];
const definitions=functions.map(name=>extract(text,name));
const cursor=text.match(/^enum class DesktopCursor \{[^\r\n]+\};/m);
assert.ok(cursor,'Missing production cursor visibility type');
const launchHandler=text.match(/ipc_on\("shell\.execute",[\s\S]+?\n    \}\);/)?.[0];
assert.match(launchHandler??'',/desktopMouseWithExecutableLaunch\(executable,\[&\]\(\) -> INT_PTR \{\s*return isDirectSteamShellTarget\(program\)[\s\S]+?shellExecute\(/);
const inventory=fs.readFileSync(path.join(path.dirname(source),'game_process_inventory.h'),'utf8');
const revoke=extract(inventory,'invalidateIfCurrent');
definitions.unshift({...revoke,code:`namespace ymcc::gameInventory {\n${revoke.code}\n}`});
const inputRead=extract(text,'gamepadReadStateUnlocked').code;
const samplerParts=[...inputRead.matchAll(/^    const auto desktopSession = g_desktopMouseFeeding[^\r\n]+\r?\n        \? g_desktopMouseFeedSession[^\r\n]+;$/gm),
  ...inputRead.matchAll(/^    if\(desktopSession&&g_desktopMouseFeeding[^\r\n]+\r?\n        desktopMouseOfferInput\([^\r\n]+\r?\n            [^\r\n]+,desktopSession\);$/gm)];
assert.equal(samplerParts.length,2,'Expected the two production input-read boundaries');
const sampler=`static void desktopMouseSampleCostBoundary(DWORD admittedMask,bool live,const std::string& inputSource,
    const XINPUT_GAMEPAD& pad,const MsiCanonicalReadProof& msiCanonicalReadProof,ULONGLONG probeNow,
    bool diagnosticReadPowerKnown,std::uint64_t diagnosticReadPower,unsigned diagnosticReadTopology,unsigned diagnosticReadIdentity) {
${samplerParts.map(match=>match[0]).join('\n')}
}`;
definitions.push({symbol:'gamepadReadStateUnlocked:desktop-mouse-boundaries',code:sampler,
  sha256:createHash('sha256').update(sampler).digest('hex')});
fs.writeFileSync(out,[cursor[0],...definitions.map(fn=>fn.code)].join('\n'),{flag:'wx'});
console.log(JSON.stringify(definitions.map(({symbol,sha256})=>({symbol,sha256}))));
