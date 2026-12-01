import assert from 'node:assert/strict';
import {validateBrowserOwnership} from './real-browser-ownership.mjs';

// Original root-only check names in real-webview-root-exit.h and real-webview-selftest.cpp.
const rootExitCases=new Set([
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
 const cases=raw.cases;
 assert(raw.checks===rootExitCases.size&&Array.isArray(cases)&&cases.length===rootExitCases.size&&
  new Set(cases.map(c=>c?.name)).size===rootExitCases.size&&
  cases.every(c=>rootExitCases.has(c?.name)&&c.passed===true),'REAL_WEBVIEW_ROOT_EXIT_CASE_MEMBERSHIP');
 const ready=raw.rootReadyReturn;
 assert(ready&&['rootDestroyed','noticeDestroyed','noticeOwnerReleased','carrierEmpty','readyTeardownObserved',
  'viewReleased','controllerReleased','compositionReleased','cleanupHandleReleased','retiredAtReturn'].every(name=>ready[name]===true)&&
  ready.destroyDeliveries===1&&ready.closeViewsCalls===1&&ready.recoveryStops===1&&ready.unexpectedTrayCalls===0&&
  succeeded(ready.mainCloseHr),'REAL_WEBVIEW_ROOT_EXIT_SYNC_RETURN');
 assert(ready.quitObserved===true&&ready.quitCode===73&&ready.latchedExitCode===73,'REAL_WEBVIEW_ROOT_EXIT_QUIT');
 const observations=raw.actualControllerCloseObservations;
 const notice=observations?.[0];
 assert(Array.isArray(observations)&&observations.length===1&&notice?.realController===true&&notice.actualCloseCalls===1&&
  succeeded(notice.actualCloseResult)&&notice.forwardingControllersDestroyed===1,'REAL_WEBVIEW_ROOT_EXIT_NOTICE_CONTROLLER_RETURN');
 return validateBrowserOwnership(raw,launcher,runtimeRoot);
}
