import assert from 'node:assert/strict';
import {validateBrowserOwnership} from './real-browser-ownership.mjs';

// Original root-only check names in real-webview-root-exit.h and real-webview-selftest.cpp.
export const ROOT_EXIT_CHECK_NAMES=Object.freeze([
 'real notice is ready before main browser exit testing',
 'both resident close messages hide and preserve the live browser and notice',
 'READY without exit intent preserves owners',
 'real page receives the original permission error without an exit',
 'bad shape and witness-consumed message queue no exit or reply',
 'real page receives the correlated success from the original handler on the root thread',
 'actual page request posts one original exit message with the supplied code',
 'original exit message enters cleanup once without retiring the notice',
 'unsignalled cleanup preserves both browser owners',
 'pending local owner preserves both browser owners',
 'READY releases the real main view and destroys root and notice before return',
 'original root destroy closes the real notice controller exactly once',
 'stale lease is rejected and the closed composition reference is released',
 'all production native event hooks and owners released',
 'own explicit browser exits naturally before owned Job cleanup',
]);
// Native HRESULTs are serialized as signed Windows longs; SUCCEEDED includes S_FALSE.
const succeeded=hr=>Number.isInteger(hr)&&hr>=0&&hr<=0x7fffffff;

export function verifyRootExitRuntime(raw,launcher,runtimeRoot){
 assert(raw.status==='PASS'&&launcher.status==='PASS'&&launcher.workerExitCode===0,'REAL_WEBVIEW_ROOT_EXIT_EXECUTION_FAILED');
 assert(launcher.privateDesktop===true&&launcher.desktopSwitched===false&&launcher.normalYmccStarted===false,
  'REAL_WEBVIEW_ROOT_EXIT_PRIVATE_LAUNCH_REQUIRED');
 assert(raw.controllerTestDouble===false&&raw.startedActualCompositionControllers===1&&
  raw.completedActualCompositionControllers===1,'REAL_WEBVIEW_ROOT_EXIT_ACTUAL_CONTROLLER_REQUIRED');
 assert(launcher.privateDesktopClosed===true&&raw.remainingNativeHooks===0&&raw.remainingNativeOwners===0,
  'REAL_WEBVIEW_ROOT_EXIT_RESOURCES_REMAIN');
 assert.equal(raw.browserNaturalExitBeforeJobClose,true,'REAL_WEBVIEW_ROOT_EXIT_NATURAL_BROWSER_EXIT_REQUIRED');
 const cases=raw.cases;
 assert(raw.checks===ROOT_EXIT_CHECK_NAMES.length&&Array.isArray(cases)&&cases.length===ROOT_EXIT_CHECK_NAMES.length&&
  ROOT_EXIT_CHECK_NAMES.every((name,i)=>cases[i]?.name===name&&cases[i].passed===true),'REAL_WEBVIEW_ROOT_EXIT_CASE_MEMBERSHIP');
 const ready=raw.rootReadyReturn;
 assert(ready&&['rootDestroyed','noticeDestroyed','noticeOwnerReleased','carrierEmpty','readyTeardownObserved',
  'viewReleased','controllerReleased','compositionReleased','cleanupHandleReleased','retiredAtReturn'].every(name=>ready[name]===true)&&
  ready.destroyDeliveries===1&&ready.closeViewsCalls===1&&ready.recoveryStops===1&&ready.unexpectedTrayCalls===0&&
  ready.temporaryNoticeClearCalls===1&&ready.temporaryNoticeClearUsedRoot===true&&
  succeeded(ready.mainCloseHr),'REAL_WEBVIEW_ROOT_EXIT_SYNC_RETURN');
 assert(ready.quitObserved===true&&ready.quitCode===73&&ready.latchedExitCode===73,'REAL_WEBVIEW_ROOT_EXIT_QUIT');
 const exchange=raw.rootBrowserExchange;
 assert.equal(exchange?.queuedExitMessages,1,'REAL_WEBVIEW_ROOT_EXIT_MESSAGE_COUNT');
 assert.deepEqual(exchange.receivedReplies,[{id:801,error:'permission denied: app.exit'},{id:803,result:true}],
  'REAL_WEBVIEW_ROOT_EXIT_PAGE_REPLIES');
 const observations=raw.actualControllerCloseObservations;
 const notice=observations?.[0];
 assert(Array.isArray(observations)&&observations.length===1&&notice?.realController===true&&notice.actualCloseCalls===1&&
  succeeded(notice.actualCloseResult)&&notice.forwardingControllersDestroyed===1,'REAL_WEBVIEW_ROOT_EXIT_NOTICE_CONTROLLER_RETURN');
 return validateBrowserOwnership(raw,launcher,runtimeRoot);
}
