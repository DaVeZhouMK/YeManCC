import { spatialNavigationRect } from './spatial';

// Isolated H5 acceptance adapter. The production implementation above is unchanged.
const auditOptions = {router: {currentRoute: {value: previewAuditRoute}, push: (route: string) => window.__navigate(route)} } as any;
function previewAuditRoute() { return {path: window.location.pathname}; }
let auditArrival = {path: '/schedule'};
const auditRouter = { get value() {
 const path = (window as any).__currentAuditRoute?.() || '/schedule';
 if (auditArrival.path !== path) auditArrival = {path};
 return auditArrival;
} };
auditOptions.router.currentRoute = auditRouter;
(window as any).__overlaySessionAudit=()=>({overlay:overlayPresentationActive,session:overlayPresentationSession,summon:summonActive,owner:inputOwnerRuntime.snapshot()});
(window as any).__gamepadAudit = {
 focusables, moveFocus, rect: spatialNavigationRect,
 startNative:()=>startGamepad((window as any).__settingsNoticeRoute?.router
   ? {router:(window as any).__settingsNoticeRoute.router} : auditOptions),
 nativeCommand:(action:NativeUiAction)=>window.dispatchEvent(new CustomEvent('ipc:gamepad.ui-input',{detail:{action}})),
 command: (action: NativeUiAction) => dispatchNativeUiAction(auditOptions, action),
 browserStart: (held: boolean, previouslyHeld: boolean, modified=false) => handleBrowserStartRelease(auditOptions,held,previouslyHeld,modified),
 editing: () => Boolean(sliderEditMode),
 reset: () => { sliderEditMode = null; },
 focus: focusGamepadElement,
};
