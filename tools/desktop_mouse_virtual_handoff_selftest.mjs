import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {extract} from './fixtures/legion_motion_consumer/extract_main.mjs';
import {calibrationToolchainPreamble} from './fixtures/hc_reviewed_calibration/toolchain.mjs';
import {desktopMouseFixtureEnv,pinMouseBuild} from './fixtures/desktop_mouse_fixture_output.mjs';
import {withTrackedMotionOutput} from './fixtures/hc_reviewed_calibration/toolchain.mjs';

const root=path.resolve(import.meta.dirname,'..');
await withTrackedMotionOutput(path.resolve(root,'../../..'),process.argv[2],(out,_keep,spawnSync)=>runFixture(out,spawnSync));

function runFixture(out,spawnSync){
const main=fs.readFileSync(path.join(root,'native/main.cpp'),'utf8');
const isolation=fs.readFileSync(path.join(root,'native/msi_native_foreground_isolation_runtime.h'),'utf8');
const steamLight=fs.readFileSync(path.join(root,'native/steam_light_gamepad_runtime.h'),'utf8');
const steamLightState=steamLight.match(/^struct SteamLightGamepadLeaseState \{[\s\S]*?^static constexpr ULONGLONG kSteamLightGamepadRenewalMs = \d+;/m)?.[0];
assert.ok(steamLightState,'Expected the production light lease and intent state');
const steamLightUi=[steamLightState,...['steamLightGamepadRequireFallback','steamLightGamepadFallbackRequired',
    'steamLightGamepadEndIsolation',...(steamLight.includes('static void steamLightGamepadRetireInactiveLease(')?['steamLightGamepadRetireInactiveLease']:[]),
    'steamLightGamepadUiChanged'].map(name=>extract(steamLight,name).code)].join('\n');
const lightTicketBegin=extract(main,'focusLightIsolationBegin').code;
const lightTicketAdmission=[...(lightTicketBegin.includes('msiNativeForegroundPublishLightTicket(')?
    [extract(isolation,'msiNativeForegroundPublishLightTicket').code]:[]),lightTicketBegin].join('\n');
const lightPresentationQualification=extract(main,'focusLightNoGameQualified').code
    .replace('focusLightNoGameQualified(', 'actualFocusLightNoGameQualified(');
const sampler=fs.readFileSync(process.argv[3]??path.join(root,'native/main.cpp'),'utf8');
const discoveryInterval=main.match(/^static constexpr ULONGLONG kXInputSlotDiscoveryIntervalMs\s*=\s*\d+;/m)?.[0];
assert.ok(discoveryInterval,'Expected the production discovery interval');
const candidateType=main.match(/^struct NativeDesktopMouseCandidate \{[\s\S]*?^\};/m)?.[0];
assert.ok(candidateType,'Expected the production desktop mouse candidate type');
if(sampler.includes('kColdTimeout')){
    assert.match(sampler,/\bif\(canonicalRc==ERROR_DEVICE_NOT_CONNECTED\)disconnectedMask\|=1u<<i;\s*if\(!known\)continue;/);
    assert.match(sampler,/diagnosticReadIdentity,disconnectedMask(?:,discoveryPass)?\};\s*nativeDesktopMouseObserveXinput\(g_inputHostFallbackXinputRead,admittedMask\);/);
}
if(sampler.includes('sample.discoveryPass'))
    assert.match(sampler,/diagnosticReadIdentity,disconnectedMask,discoveryPass\};\s*nativeDesktopMouseObserveXinput\(g_inputHostFallbackXinputRead,admittedMask\);/);
const requestGuard=fs.readFileSync(process.argv[4]??path.join(root,'native/main.cpp'),'utf8');
const background=fs.readFileSync(path.join(root,'native/background_controller_ui_runtime.h'),'utf8');
const fseCache=background.slice(background.indexOf('static constexpr ULONGLONG fseCacheMs='),background.indexOf('static bool eligible()'));
assert.match(fseCache,/static bool queryFseActive/);
const consumer=[discoveryInterval,
    // This fixture has no classic Ally board. Keep the production port-cycle selector.
    'static bool nativeAllyClassicRoot(const std::string&){return false;}',
    'static bool nativeAllyClassicInternal(const std::string&,const std::vector<std::wstring>&){return false;}',
    extract(isolation,'nativeRogCycleRoot').code,
    ...['ascii_lower','inputHostLifecycleWorkIsCleanup','inputHostDeferForDesktopMouse',
  'inputHostDesktopMouseStopped','mousePolicyRelease','desktopMouseStopAndReturn','focusLightFallbackMatches',
  'desktopMouseRetireUnselectedLeaseLocked','desktopMouseRetireUnselectedLease',
  'desktopMouseJoyLaunchAllowed','desktopMouseJoyStartPending',
  'desktopMouseGameProofRemaining','desktopMouseGameClear','nativeDesktopMouseClaimOutput',
  'externalPriorityNativeMouseReoffer','nativeDesktopMouseColdFocusCurrent','nativeDesktopMouseCommitVisibility','desktopMouseRetainExclusiveFeed',
  'desktopMouseGameProofRenewed','nativeValveStoreObservation'].map(name=>extract(main,name).code)]
  .concat([extract(requestGuard,'nativeDesktopMouseRequestMatches').code.replace('nativeDesktopMouseRequestMatches(', 'testNativeDesktopMouseRequestMatches(')])
  .concat([extract(main,'nativeDesktopMouseCandidate').code,
    extract(main,'nativeDesktopMouseReturnReconnectCurrent').code,
    extract(main,'nativeDesktopMouseOfferReturnReconnect').code,
    extract(main,'nativeDesktopMouseStartupRetryCurrent').code,
    extract(main,'nativeDesktopMouseColdHandoffCurrent').code,
    extract(main,'nativeDesktopMouseFseRetryEpoch').code,
    extract(sampler,'nativeDesktopMouseObserveXinput').code,
    extract(main,'nativeDesktopMouseStartCandidate').code.replace('nativeDesktopMouseStartCandidate(', 'testStartCandidate(')])
  .concat([steamLightUi,lightTicketAdmission,lightPresentationQualification,extract(main,'focusEndIsolationOnUi').code,
    extract(main,'sgBaseName').code,extract(main,'focusSummonExcludesSteamLight').code])
  .concat(['nativeDesktopMousePlanContains','nativeDesktopMouseExactXusbRoot','nativeDesktopMouseLateRefreshCurrent',
    'nativeDesktopMouseLateRefreshAdmitted','nativeForegroundRefreshLocked','nativeDesktopMouseNewLeafLocked','nativeDesktopMouseFilterStackFailure',
    'nativeDesktopMouseRequestCurrent','nativeDesktopMouseVisibilityFailureLocked','nativeDesktopMouseQueueLateLeafLocked','nativeDesktopMouseCompleteRefreshLocked',
    'nativeDesktopMouseRecheckTopologyLocked','nativeDesktopMouseWakeRefreshProof',
    'nativeDesktopMouseScheduleMissingSourceRetryLocked','nativeDesktopMouseRetryMissingSourceLocked','msiNativeForegroundLightOwnsFirstChoice',
    'msiNativeForegroundWaitForLightDecision','msiNativeForegroundResumeAfterLightDecision']
    .map(name=>extract(isolation,name).code.replace(/^(static bool )nativeDesktopMouseRequestCurrent(?=\()/,'$1actualDesktopMouseRequestCurrent'))).join('\n');
const refreshDispatch=extract(isolation,'msiNativeForegroundHandleWork').code;
const physicalReturn=[extract(isolation,'nativeDesktopMouseSetRequest').code,
  extract(isolation,'nativeDesktopMouseEndVisibilityLocked').code,
  extract(isolation,'nativeDesktopMouseBeginVisibilityLocked').code,
  extract(main,'nativeDesktopMouseFail').code,extract(main,'nativeDesktopMouseReturn').code,
  ...['msiNativeForegroundSummonTerminalVeto','msiNativeForegroundSummonHandoffLocked'].filter(name=>isolation.includes(name+'(')).map(name=>extract(isolation,name).code),
  extract(isolation,'nativeDesktopMouseReofferAfterReturn').code,
  extract(isolation,'nativeDesktopMouseCompletedReturnFlags').code,
  extract(isolation,'msiNativeForegroundRestoreLocked').code]
  .join('\n').replaceAll('msiNativeForegroundRestoreLocked(', 'applyPhysicalReturn(')
  .replaceAll('nativeDesktopMouseReturn(', 'queuePhysicalReturn(');
assert.match(refreshDispatch,/s\.attemptedEdge==facts\.edge\s*&&\s*\(!desktop \|\| s\.desktopMouse!=desktop \|\| !g_msiNativeForegroundSourceRetryNeeded \|\|\s*!nativeDesktopMouseRetryMissingSourceLocked\(\*desktop,GetTickCount64\(\)\)\)/);
assert.match(refreshDispatch,/if\(candidates\.empty\(\)\)\{\s*if\(s\.desktopMouse\)nativeDesktopMouseScheduleMissingSourceRetryLocked\(/);
const refresh=extract(isolation,'nativeForegroundRefreshLocked').code;
const exactRootAdmission=refreshDispatch.indexOf('if(s.desktopMouse && !msiMouse && !rogMouse && !nativeDesktopMouseExactXusbRoot(s.root,s.xusbTargets))');
const clawAdmission=refreshDispatch.indexOf('if(msiMouse && (otherGameCurrent || !msiNativeCompositeRoute(s.root,xusb,s.desktopMouse->route)))');
const allyAdmission=refreshDispatch.indexOf('if(rogMouse && (!s.nativeRootPortCycle || !sourceDiscoveryComplete.value_or(false) || !mainCurrent ||');
assert.match(refreshDispatch,/otherGameCurrent \|\| !nativeRogDesktopRoute\(s.root,xusb,s.desktopMouse->route,source.deviceInstanceId\)\)\)\{\s*msiNativeForegroundReceipt\("deferred","rog-desktop-game-route-unverified"\);return;/);
assert.match(extract(isolation,'nativeRogDesktopRoute').code,/nativeForegroundCurrentXusbTargetAdmitted\(root,item\)[\s\S]*_wcsicmp\(item.interfacePath.c_str\(\),route.c_str\(\)\)==0/);
assert.ok(clawAdmission>0 && allyAdmission>clawAdmission && exactRootAdmission>allyAdmission && exactRootAdmission<refreshDispatch.indexOf('msiNativeForegroundDurableHide('));
const exactRootRefresh=refresh.indexOf('if(xusbCount!=1 || !nativeDesktopMouseExactXusbRoot(lease.root,lease.xusbTargets))return 2;');
assert.ok(exactRootRefresh>refresh.indexOf('if(lease.desktopMouse && !restoring)') &&
  exactRootRefresh<refresh.indexOf('lease.refreshSeriesActive=true;lease.cycleForRestore=restoring;'));
assert.equal(refreshDispatch.match(/!nativeDesktopMouseCompleteRefreshLocked\(\)/g)?.length,2);
assert.match(refreshDispatch,/else if\(s.desktopRefreshProofDeadline \|\|\s*\(\(s.profile==ymcc::nativeForeground::Profile::Msi \|\| s.nativeRootPortCycle\) && s.desktopMouse && s.cycleAccepted &&\s*!s.cycleForRestore && !g_nativeDesktopMouseRefreshed.load\(std::memory_order_acquire\)\)\)\{\s*if\(nativeDesktopMouseCompleteRefreshLocked\(\)\)/);
const apply=extract(main,'mouseModeApplyState').code;
assert.match(apply,/const bool guardJoyStop=!enabled&&backend=="joyxoff";\s*const auto stopped = ymcc::mouseProcess::set\(JOYXOFF_EXE,false,&ymcc::processEfficiency::createProcess,\s*nullptr,guardJoyStop\?&stillValid:nullptr\);\s*if \(std::string_view\(stopped\.reason\)==ymcc::mouseProcess::StopDeferred\) return requestRetired\(\);/);
const withdrawal=apply.match(/\n    const bool targetChanged = mouseModeSteamDeckBlocked\(\);[\s\S]*?\n    }\r?\n    auto state = mouseModeStateLocked\(\);\s*if\(reconcileJoyLaunch\)state\["joyLaunchSubmitted"\]=true;\s*if\(reconcileDesktopStart\)state\["exclusiveFeedStarted"\]=true;/)?.[0];
assert.ok(withdrawal,'Expected production post-enable withdrawal and receipt');
assert.match(apply,/const bool stopBuiltinOnly=!enabled&&backend=="ymcc"&&!g_desktopMouseOwnsJoyHandoff;/);
const builtinStop=apply.indexOf('if(stopBuiltinOnly&&!desktopMouseStopAndReturn(true))');
assert.ok(builtinStop>apply.indexOf('||!requestCurrent())')&&builtinStop<apply.indexOf('if(!retireLegacyGamebarMouse('));
assert.match(extract(main,'nativeDesktopMouseReleaseForExit').code,
  /mousePolicyJoinForExit\(\);[\s\S]*std::lock_guard lock\(g_mouseModeMx\);\s*released=desktopMouseStopAndReturn\(false\);/);
assert.match(apply,/const bool exclusive=backend=="ymcc"&&nativeDesktopMouseSupported\(\);/);
assert.match(apply,/const bool prepare=enabled&&exclusive&&exclusiveState!=2;/);
assert.match(apply,/else if\(!\(exclusiveFeedUnchanged=desktopMouseRetainExclusiveFeed\(exclusiveClaim\)\)\)\{[\s\S]*?desktopMouseDisarm\(\)/);
assert.match(apply,/g_desktopMouseFeedBootProfileEpoch=bootProfileEpoch;\s*g_desktopMouseFeeding.store\(true/);
assert.match(extract(main,'mousePolicySet').code,/if\(bootContext\)g_desktopMouseBootProfileEpoch.fetch_add\(1,std::memory_order_release\);/);
assert.match(apply,/if\(!targetChanged&&!virtualChanged&&exclusiveFeedUnchanged&&desktopMouseRetainExclusiveFeed\(exclusiveClaim\)\)\{[^}]*\["exclusiveFeedUnchanged"\]=true;/);
assert.equal(apply.includes('next->reader='),false);
const joyStart=apply.slice(apply.indexOf('if (backend == "joyxoff") {'),apply.indexOf('auto context=mouseModeObserveForeground();'));
assert.match(joyStart,/if\(!joy\.running&&!desktopMouseJoyLaunchAllowed\(\)\)return desktopMouseJoyStartPending\(\);/);
assert.match(joyStart,/mouseProcess::set\(JOYXOFF_EXE, true,\s*&ymcc::processEfficiency::createProcess,&desktopMouseJoyLaunchAllowed,&stillValid\)/);
assert.match(joyStart,/if\(std::string_view\(started\.reason\)==ymcc::mouseProcess::LaunchRetired\)return requestRetired\(\);/);
assert.match(joyStart,/if\(std::string_view\(started\.reason\)==ymcc::mouseProcess::LaunchDeferred\)return desktopMouseJoyStartPending\(\);/);
assert.match(joyStart,/joyLaunchSubmitted=started\.launchSubmitted;\s*if\(!started\.ok&&!joyLaunchSubmitted\)\{[^}]*state\["mutated"\]=false;\s*return state;\s*\}\s*if\(!started\.ok\)joyStartError=started\.reason;/);
assert.doesNotMatch(joyStart,/nativeDesktopMouse(?:SetRequest|BeginVisibility)/);
assert.match(extract(main,'mousePolicyStart').code,/if\(backend=="ymcc"&&nativeDesktopMouseSupported\(\)\)/);
assert.ok(refreshDispatch.includes('!s.active && !desktop && facts.uiOwned && msiNativeForegroundWaitForLightDecision()'));
const lastAdmission=refreshDispatch.indexOf('!s.desktopMouse && msiNativeForegroundWaitForLightDecision()');
assert.ok(lastAdmission>0 && lastAdmission<refreshDispatch.indexOf('msiNativeForegroundDurableHide('));
const coldFocusAdmission=refreshDispatch.indexOf('!nativeDesktopMouseBeginVisibilityLocked(');
assert.ok(coldFocusAdmission>refreshDispatch.indexOf('msiNativeForegroundDurableHide(') &&
  coldFocusAdmission<refreshDispatch.indexOf('msiNativeForegroundCloak(true)') &&
  coldFocusAdmission<refreshDispatch.indexOf('msiNativeForegroundBeforeHideDispatch('));
const returnScope=extract(isolation,'msiNativeForegroundRestoreLocked').code;
assert.match(returnScope,/if\(!msiNativeForegroundDurableReturn\(returned\)\)\{[^}]*return false;\s*\}\s*s\.configurationReturned=true;[\s\S]*?nativeDesktopMouseEndVisibilityLocked\(\*s\.desktopMouse\)/);
const unissuedReturn=returnScope.indexOf('"desktop-visibility-not-issued"');
assert.ok(unissuedReturn>returnScope.indexOf('msiNativeForegroundDurableReturn(') &&
  unissuedReturn<returnScope.indexOf('nativeForegroundRefreshLocked(true,exitOwner,&planBlocker)'));
assert.ok(returnScope.includes('msiNativeForegroundReceipt("restore-refresh-unverified",reason,planBlocker)'));
assert.ok(returnScope.includes('g_desktopRefreshProofDue.store(0,std::memory_order_release)'));
assert.match(extract(main,'mouseModeApplyState').code,/next->focus=focus;[\s\S]*nativeDesktopMouseRequestMatches\(\*next\)[\s\S]*nativeDesktopMouseSetRequest\(std::move\(next\)\)/);
assert.ok(extract(main,'focusLightRecheckOnUi').code.includes('msiNativeForegroundResumeAfterLightDecision()'));
const observe=extract(main,'mouseModeObserveForeground').code;
const startCandidate=extract(main,'nativeDesktopMouseStartCandidate').code;
assert.match(observe,/if\(enabled&&!desktopOnly&&exclusiveSupported\)\s*context\.joyVisibilityEpoch=g_nativeDesktopMouseVisibilityEpoch\.load\(std::memory_order_seq_cst\)/);
const summon=observe.match(/^[ \t]*const bool summon=enabled&&[^;]+;/m)?.[0];
assert.ok(summon,'Expected the production non-activating overlay observation');
const presentation=[extract(main,'desktopMouseYmccPresentation').code,
  extract(main,'desktopMouseSummonHidden').code,
  extract(main,'desktopMouseDesktopReturn').code,
  extract(main,'desktopMousePresentationChanged').code,
  `static bool observedSummon(bool enabled,bool desktopOnly){ (void)desktopOnly; ${summon} return summon; }`].join('\n');
const surface=fs.readFileSync(path.join(root,'native/game_overlay_surface.h'),'utf8');
assert.match(surface,/if\(returnBinding->originalUiInput&&!active\)desktopMousePresentationChanged\(\);/);
const overlay=extract(main,'gameOverlayTryBegin').code;
const shortcut=extract(main,'nativeYmccShortcutSummon').code;
assert.match(shortcut,/bringToFront\(g_hwnd, maximizeWindow, outsideSteamFse(?:,\s*(presentationCurrent|guarded) \? &current : nullptr, \1 \? &committed : nullptr)?\)/,
    'ordinary shortcut summon must apply the same Steam-light scope as the floating presentation');
assert.match(overlay,/rogFse=rog&&fse;\s*if\(!enabled\)return GameOverlayAttempt::Ordinary;/);
assert.match(overlay,/focusClearSession\(\);[\s\S]*?focusSummonExcludesSteamLight\(target,rogFse\);[\s\S]*?if\(!focusPrepareSummonSession\(&mouseSummonTicket,outsideSteamFse\)\)\{focusEndIsolationOnUi\(\);/);
assert.match(shortcut,/if \((presentationCurrent|guarded) && !current\(\)\) return false;\s*g_pendingSummonTarget = target;\s*bool rogFse=false;\s*const auto overlayAttempt=gameOverlayTryBegin\(target,maximizeWindow,rogFse,\1 \? &current : nullptr\);[\s\S]*?if \(\1 && !current\(\)\) \{\s*if \(generation == g_summonGeneration\) g_pendingSummonTarget = \{\};\s*return false;\s*\}\s*if\(!gameOverlaySurfacePrepareMainShow\(\)\)[\s\S]*?focusSummonExcludesSteamLight\(target,rogFse\)[\s\S]*?!outsideSteamFse && focusLightNoGameQualified/,
    'shortcut must forward the presentation check and preserve fallback ordering and Steam-light scope');
assert.match(overlay,/if\(presentationCurrent&&!\(\*presentationCurrent\)\(\)\)return refuse\("presentation-revoked-before-overlay-setup"\);[\s\S]*?focusClearSession\(\);[\s\S]*?gameOverlaySurfaceShow\(target,b,false,releaseOriginal,maximizeWindow,presentationCurrent\)/,
    'overlay must reject a revoked presentation before isolation setup and forward the check to show');
const ordinarySummon=extract(main,'bringToFront').code;
assert.match(ordinarySummon,/focusPrepareSummonSession\(&mouseSummonTicket, outsideSteamFse\)[\s\S]*?showWindowAnimated\([^;]*?committed, mouseSummonTicket\);/,
    'ordinary summon forwards both its Steam-light scope and its own presentation ticket');
assert.match(extract(main,'focusPrepareSummonSession').code,
    /if \(sequence != g_focusSessionSequence\) return false;[\s\S]*?g_focusIsolationNonSteamFse\.store\(\*outsideSteamFse,[^;]*;\s*const auto lightTicketSerial = focusLightIsolationBegin\(\);/);
assert.match(overlay,/if\(samePresentation&&g_gameOverlay\.snapshot\(\)==presentation\)\s*desktopMouseSummonHidden\(mouseSummonTicket,presentation->carrier\);/);
assert.match(surface,/try\{if\(ended\)ended\(\);\}catch[\s\S]*?if\(returnBinding->originalUiInput&&!active\)desktopMousePresentationChanged\(\);/);
assert.match(surface,/if\(begun && !observation && IsWindowVisible\(display\)\) \{\s*if\(returnBinding->originalUiInput\)desktopMousePresentationChanged\(\);/);
assert.match(observe,/exclusiveDesktop=enabled&&desktopOnly&&exclusiveSupported;/);
assert.match(observe,/const bool desktopScoped=desktopOnly;/);
assert.doesNotMatch(observe,/compatibilityDesktop|\.gameRunning\s*=|\.desktopProofWaitUntil\s*=/);
assert.match(extract(main,'mousePolicyForegroundEvent').code,/else g_mousePolicy\.foregroundChanged\(\);/);
const identity=main.match(/^struct DesktopMouseFocusIdentity \{[\s\S]*?^\};/m)?.[0];
assert.ok(identity);
const identitySource=process.argv[5]?fs.readFileSync(process.argv[5],'utf8'):main;
const identityConsumer=extract(identitySource,'desktopMouseObserveIdentity').code;
const focusVerdict=extract(main,'desktopMouseObserveFocusVerdict').code;
const gamePublisher=['mousePolicyWakeConfirmedGame','nativeValveStoreObservation'].map(name=>extract(main,name).code).join('\n');
assert.match(observe,/const bool async=enabled&&/);
assert.match(observe,/!automatic&&async&&context\.identityKnown&&!context\.ymcc&&desktopMouseFocusCurrent\(context\)/);
assert.match(observe,/const auto executable=autoOverrideName\(image\);\s*context\.gameLibrary=nativeMouseLibrarySurface\(context,executable\)\|\|manualMouseGameLibraryName\(executable\);\s*if\(context\.gameLibrary\)context\.applicationCategory="game-library";\s*if\(desktopOnly\)applyAutoOverrideName\(context,executable,!image\.empty\(\),g_mouseAutoRules\.load\(std::memory_order_acquire\)->overrides\);/);
assert.doesNotMatch(extract(main,'desktopMouseAuthorityCurrent').code,/GameProof|desktopInventory|identityKnown/);
const mousePump=extract(main,'desktopMousePump').code;
assert.match(mousePump,/if\(desktopMouseRetireUnselectedLease\(\)\)return;\s*if\(!g_desktopMouseFeeding\.load/);
assert.match(mousePump,/desktopMouseDispatchUnbound\(e,frame\)/);
assert.match(apply,/backend=="joyxoff"\?desktopMouseRetireUnselectedLeaseLocked\(\):std::nullopt;\s*if\(!\(retired\?\*retired:desktopMouseDisarm\(\)\)\)/);
const dispatch=extract(main,'inputHostRunQueuedLifecycleWork').code;
const gate=dispatch.match(/(const bool prioritySuspended=[^;]+;)\s*if \(([^{}]+)\) \{\s*if\(reason\.rfind\("runtime-transport-recovery:/);
assert.ok(gate,'Check the actual external priority suppression before lifecycle dispatch');
assert.match(dispatch,/else if \(reason == "msi-native-foreground"\) \{\s*if\(!prioritySuspended\)inputHostRetryColdOffOnNativeForeground\([^;]+;\s*msiNativeForegroundHandleWork\(/);
const loanDispatch=[extract(isolation,'externalPriorityDesktopMouseLoanCurrent').code,
  extract(isolation,'nativeDesktopMouseAcknowledgeColdReturnLocked').code,
  extract(fs.readFileSync(path.join(root,'native/external_controller_priority_runtime.h'),'utf8'),'externalPriorityRevokeDesktopMouseLoan').code,
  extract(main,'externalPriorityMouseForegroundWork').code,
  'static bool testSuppress(const std::string& reason){'+gate[1]+'return '+gate[2]+';}'].join('\n');
assert.ok(dispatch.indexOf('inputHostDeferForDesktopMouse(reason,queuedReason,moduleReplay?sleepRepairPower:nullptr)')>0);
assert.ok(dispatch.indexOf('inputHostDeferForDesktopMouse(reason,queuedReason,moduleReplay?sleepRepairPower:nullptr)')<dispatch.indexOf('inputHostStart()'));
const preamble=calibrationToolchainPreamble('C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat');
const results={};
const shared=path.join(out,'shared');
fs.mkdirSync(shared);
fs.writeFileSync(path.join(shared,'mouse_fse_cache.inc'),fseCache);
assert.match(extract(main,'mousePolicyStart').code,/mouseFseChanged\.store\(desktopMouseFseChanged,[^;]+;\s*g_mousePolicy\.start/);
assert.match(extract(main,'mousePolicyJoinForExit').code,/mouseFseChanged\.store\(nullptr,[^;]+;\s*g_mousePolicy\.stop/);
fs.writeFileSync(path.join(shared,'mouse_fse_edge.inc'),extract(main,'desktopMouseFseChanged').code);
fs.writeFileSync(path.join(shared,'desktop_mouse_loan_dispatch.inc'),loanDispatch);
// focusEndIsolationOnUi also withdraws the Sony foreground demand. Bind
// the actual atomic withdrawal without importing its device worker.
const sonyForeground=fs.readFileSync(path.join(root,'native/sony_dual_foreground.h'),'utf8');
const sonyWithdrawal=sonyForeground.match(/namespace ymcc::sonydual::foreground \{[\s\S]*?inline void withdraw\(\) noexcept \{[^}]*\}/)?.[0];
assert.ok(sonyWithdrawal,'Expected Sony foreground withdrawal');
fs.writeFileSync(path.join(shared,'desktop_mouse_virtual_handoff_consumer.inc'),sonyWithdrawal+'\n}\n'+consumer);
fs.writeFileSync(path.join(shared,'desktop_mouse_physical_return.inc'),physicalReturn);
fs.writeFileSync(path.join(shared,'desktop_mouse_stale_enable.inc'),withdrawal);
fs.writeFileSync(path.join(shared,'desktop_mouse_focus_identity_type.inc'),identity);
fs.writeFileSync(path.join(shared,'desktop_mouse_candidate_type.inc'),candidateType);
fs.writeFileSync(path.join(shared,'desktop_mouse_focus_identity_consumer.inc'),identityConsumer);
fs.writeFileSync(path.join(shared,'desktop_mouse_focus_verdict.inc'),focusVerdict);
fs.writeFileSync(path.join(shared,'desktop_mouse_foreground_consumer.inc'),
(extract(main,'nativeDesktopMouseFseRetryEpoch').code+'\n'+startCandidate)
.replaceAll('nativeDesktopMouseFseRetryEpoch(', 'testFocusFseRetryEpoch(')+'\n'+
extract(isolation,'externalPriorityOwnsNativeInput').code+'\n'+observe);
fs.writeFileSync(path.join(shared,'desktop_mouse_game_publisher.inc'),gamePublisher);
fs.writeFileSync(path.join(shared,'desktop_mouse_presentation_consumer.inc'),presentation);
for(const [variant,flags] of [['Checked','/Od /RTC1 /MDd'],['Optimized','/O2 /MD']]){
  const dir=path.join(out,variant);fs.mkdirSync(dir,{recursive:true});
  const cmd=path.join(dir,'compile.cmd'),exe=path.join(dir,'test.exe');
  fs.writeFileSync(cmd,preamble+`cl /nologo /std:c++20 /utf-8 /EHsc /W4 ${flags} /I"${shared}" /I"${root}/native" /I"${root}/deps/json" "${root}/tools/desktop_mouse_virtual_handoff_selftest.cpp" /Fo"${dir}/test.obj" /Fe"${exe}"\r\nexit /b %errorlevel%\r\n`);
  const env=desktopMouseFixtureEnv(dir);
  const build=spawnSync('cmd.exe',['/d','/c',cmd],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:90000});
  fs.writeFileSync(path.join(dir,'compile.log'),(build.stdout??'')+(build.stderr??''));
  assert.equal(build.status,0,(build.stdout??'')+(build.stderr??''));
  const retire=pinMouseBuild(dir);
  const run=spawnSync(exe,[],{cwd:dir,env,encoding:'utf8',windowsHide:true,timeout:30000});
  assert.equal(run.status,0,run.stderr);
  results[variant]=JSON.parse(run.stdout);
  assert.equal(results[variant].status,'PASS');
  retire();
}
fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(results,null,2));
console.log(JSON.stringify(results));
}
