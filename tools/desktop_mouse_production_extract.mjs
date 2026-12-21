import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { extract } from './fixtures/legion_motion_consumer/extract_main.mjs';

const [out,source=path.join(import.meta.dirname,'../native/main.cpp')]=process.argv.slice(2);
assert.ok(out,'Expected generated include path');
const text=fs.readFileSync(source,'utf8');
const gameProof=['desktopMouseGameProofRemaining','desktopMouseGameClear','desktopMouseGameProofRenewed'];
const gameRefresh=['desktopMouseSourceKnownAbsent','desktopMouseRefreshGameProof'];
const deckProof=['desktopMouseDeckPower','desktopMouseDeckCurrent'];
const inventory=fs.readFileSync(path.join(path.dirname(source),'game_process_inventory.h'),'utf8');
const revoke=extract(inventory,'invalidateIfCurrent');
const inventoryDefinition={...revoke,code:`namespace ymcc::gameInventory {\n${revoke.code}\n}`};
if(process.argv.includes('--game-proof-only')){
  fs.writeFileSync(out,[inventoryDefinition.code,...[...gameProof,...gameRefresh].map(name=>extract(text,name).code)].join('\n')+'\n',{flag:'wx'});
  console.log(createHash('sha256').update(text).digest('hex'));
  process.exit(0);
}
if(process.argv.includes('--deck-proof-only')){
  fs.writeFileSync(out,[...deckProof,'desktopMouseRefreshDeckProof'].map(name=>extract(text,name).code).join('\n')+'\n',{flag:'wx'});
  console.log(createHash('sha256').update(text).digest('hex'));
  process.exit(0);
}
const functions=['sgBaseName','sgNamePatternMatches','sgNameExcludedBy','nativeIsConfiguredGameExe',
  'desktopMouseSetCursorDemand','desktopMouseRecordRouteFact','desktopMouseRecordMoveSubmission',
  'desktopMouseFseChanged','desktopMouseFocusBoundary','desktopMouseNoteForeground','desktopMouseBoundary','desktopMouseVirtualOwnerChanged','desktopMouseUpdateVirtualOwnerLocked',
  'inputHostBeginBuildPersona','inputHostEndBuildPersona','inputHostSetBoundPersona','inputHostClearBoundPersona',
  'revokeSharedPowerMirrors','desktopMouseXboxSampleBinding','nativeDesktopMouseSameRoute','desktopMouseChooseXbox','desktopMousePhysicalFrame','desktopMouseOfferInput','desktopMouseDisarm','desktopMouseStopAndReturn',
  ...deckProof,'desktopMouseRefreshDeckProof','desktopMouseFocusCanResume','desktopMouseResumePointer',
  ...gameProof,'mousePolicyWakeConfirmedGame','nativeValveStoreObservation','desktopMouseBeforeExecutableLaunch','desktopMouseFinishExecutableLaunch','desktopMouseWithExecutableLaunch',
  'desktopMouseWantsStartupWindowFact','desktopMouseGameStartupHint',...gameRefresh,
  'desktopMouseForegroundCurrent','desktopMouseFocusCurrent','desktopMouseYmccPresentation','desktopMouseYmccForeground',
  'desktopMouseAuthorityCurrent','desktopMouseCurrent','desktopMouseRetainExclusiveFeed','desktopMouseCanBridgeFocus',
  'desktopMouseObserveFocusVerdict','desktopMouseRebindFocus','desktopMouseWindowPermitted','desktopMouseShellChromeRoot',
  'desktopMouseSourceCurrent','desktopMouseNoteDisplayRelit','desktopMouseCursorVisibility','desktopMousePrepareCursorWake',
  'desktopMousePopup','desktopMouseDispatchPendingFocus','desktopMouseDispatch','desktopMouseActivationCurrent','desktopMousePrimeCursor','desktopMouseDispatchUnbound',
  'desktopMouseSilenceRemainingMs','desktopMouseDeadline','desktopMouseRetireUnselectedLeaseLocked','desktopMouseRetireUnselectedLease','desktopMousePump'];
const definitions=functions.map(name=>extract(text,name));
const frameDeclaration=text.match(/^static void desktopMousePhysicalFrame\([^\r\n]+\) noexcept;$/m);
assert.ok(frameDeclaration,'Expected the sampler forward declaration');
const cursor=text.match(/^enum class DesktopCursor \{[^\r\n]+\};/m);
assert.ok(cursor,'Missing production cursor visibility type');
const launchIntent=text.match(/^enum class DesktopMouseLaunchIntent \{[^\r\n]+\};/m);
assert.ok(launchIntent,'Missing production launch intent type');
const launchHandler=text.match(/ipc_on\("shell\.execute",[\s\S]+?\n    \}\);/)?.[0];
if (!/^ipc_on\("shell\.execute",\s*\[executeShellProgram\][\s\S]*?return executeShellProgram\(a,nullptr\);[\s\S]*?return executeShellProgram\(a,&power\);/.test(launchHandler??'')) {
  assert.match(launchHandler??'',/^ipc_on\("shell\.execute",\s*\[executeShellProgram\]\(const json& a\) -> json \{\s*if\(a\.contains\("bootContext"\)\)return false;\s*return executeShellProgram\(a,nullptr\);\s*\}\);$/);
  assert.match(text,/g_scopedShellExecute=executeShellProgram;/);
  const typedShell=extract(text,'bindScopedShellExecute').code;
  assert.match(typedShell,/!args\.contains\("powerScope"\) \|\| !args\.contains\("powerPublicationRevision"\) \|\|\s*args\.contains\("bootContext"\) != boot/);
  assert.match(typedShell,/permit=std::make_shared<const PowerPolicyWriteScope>\(args\)/);
  assert.match(typedShell,/if \(!g_scopedShellExecute \|\| !permit->publicationCurrent\(\)\)\s*throw PowerWriteAdmissionRejected\([^;]*\);\s*return g_scopedShellExecute\(workerArgs,permit\.get\(\)\);/);
  assert.match(text,/if\(cmd=="shell\.executeScoped"\|\|bootShellExecute\)\{\s*try\{fn=ipc_withIsolationGuard\(cmd,bindScopedShellExecute\(args,bootShellExecute\)\);\}/);
}
const shellExecutors=[...text.matchAll(/^    const auto executeShellProgram = \[\]\(const json& a, const PowerPolicyWriteScope\* power\) -> json \{[\s\S]*?\r?\n    \};$/gm)];
assert.equal(shellExecutors.length,1,'Expected one shared shell executor');
// The owner-only pinned shortcut guard is nested inside the launch fence.
// Match that exact scope, not an arbitrary brace or a dispatch after the fence.
const launchGuard = /std::vector<ymcc::steamlinks::File> commonPins;\s*if\(owner\) \{\s*const ymcc::steamlinks::Store links\(POWER_CONTROL_DIR\);\s*const bool admitted=a\.contains\("commonStartup"\)\s*\? links\.pinStartup\(a\.at\("commonStartup"\),executable,commonPins\)\s*:\s*links\.pinLibraryStartup\(executable,commonPins\);\s*if\(!admitted\|\|!bootCurrent\(\)\)throw std::runtime_error\("COMMON_STARTUP_SELECTION_CHANGED"\);\s*\}/;
const executor=shellExecutors[0][0];
if(executor.includes('commonPins'))assert.match(executor,launchGuard);
assert.match(executor.replace(launchGuard,''),/desktopMouseWithExecutableLaunch\(executable,\[&\]\(\) -> INT_PTR \{[^{}]*?return isDirectSteamShellTarget\(program\)\s*\? dispatchGenericSteamShell\([^;]*?\s*:\s*\(INT_PTR\)ymcc::processEfficiency::shellExecute\([^;]*?\);\s*\},intent\)/);
definitions.unshift(inventoryDefinition,extract(text,'DesktopCursorObservation','struct'));
const inputRead=extract(text,'gamepadReadStateUnlocked').code;
const samplerSession=[...inputRead.matchAll(/^    const auto desktopSession = g_desktopMouseFeeding[^\r\n]+\r?\n        \? g_desktopMouseFeedSession[^\r\n]+;$/gm)];
const samplerOffer=[...inputRead.matchAll(/^    if\(desktopSession&&g_desktopMouseFeeding[^\r\n]+\r?\n        desktopMouseOfferInput\([^\r\n]+\r?\n            [^\r\n]+,desktopSession,desktopUnboundXboxSamples,externalPriority,live&&!deckVirtual&&deckRead\.tick\?&deckRead:nullptr\);$/gm)];
assert.equal(samplerSession.length,1,'Expected one desktop mouse feed session capture');
assert.equal(samplerOffer.length,1,'Expected one desktop mouse sample offer with the unbound slot mask');
const samplerSource=[];
if (/\bmsiInputSource\b/.test(samplerOffer[0][0])) {
  const sourcePredicates=[...inputRead.matchAll(/^    const bool msiInputSource = inputSource == "msi-dinput"sv;$/gm)];
  assert.equal(sourcePredicates.length,1,'Expected one production MSI input-source predicate');
  samplerSource.push('    using namespace std::string_view_literals;',sourcePredicates[0][0]);
}
const sampler=`static void desktopMouseSampleCostBoundary(DWORD admittedMask,bool live,std::string_view inputSource,
    const XINPUT_GAMEPAD& pad,const MsiCanonicalReadProof& msiCanonicalReadProof,ULONGLONG probeNow,
    bool diagnosticReadPowerKnown,std::uint64_t diagnosticReadPower,unsigned diagnosticReadTopology,unsigned diagnosticReadIdentity,
    DWORD desktopUnboundXboxSamples=0,bool externalPriority=false,bool deckVirtual=false,
    const ymcc::neptune_source::Sample& deckRead={}) {
${[...samplerSource,samplerSession[0][0],samplerOffer[0][0]].join('\n')}
}`;
definitions.push({symbol:'gamepadReadStateUnlocked:desktop-mouse-boundaries',code:sampler,
  sha256:createHash('sha256').update(sampler).digest('hex')});
fs.writeFileSync(out,[cursor[0],launchIntent[0],frameDeclaration[0],...definitions.map(fn=>fn.code)].join('\n'),{flag:'wx'});
console.log(JSON.stringify(definitions.map(({symbol,sha256})=>({symbol,sha256}))));
