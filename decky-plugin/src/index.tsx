/** @jsx localizedElement */
import { localizedElement, uiText, useDeckyLanguage, setDeckyLanguage } from './language';
// 野蛮系统控制台: one passive mirror. No Python/main.py or own settings.
import { MirrorClient, type Bootstrap, type ClientState, type Choice, type MirrorSnapshot, type MirrorCommand, type MirrorField, type MirrorPerformanceIntentView } from './mirrorClient';
import { DECKY_GYRO_CHOICES, DECKY_GYRO_CONTROLS, gyroControlEnabled } from '../../src/bridge/deckyInputOptions';
import {losslessProgramLabel,losslessToggleLabel} from '../../src/bridge/losslessProgramState';
import { FRAME_RATE_CEILINGS } from '../../src/bridge/frameRateModel';
import { AnchoredDropdown } from './AnchoredDropdown';
import { FanChoiceDebounce, FAN_CHOICES } from './fanChoiceDebounce';
import {PerformanceIntentQueue} from './performanceIntentQueue';
import {performancePatchAllowed,normalizeSliderValue} from './performanceModel';
import {PerformanceControls} from './PerformanceControls';
import {GameProfileControls} from './GameProfileControls';
import { observeSteamRunning } from './steamRunningContext';
import { installConsoleTab } from './qamPlacement';
import { useQuickAccessVisible, routerHook } from '@decky/api';
import { installSteamHudProbe } from './steamHudProbe';
import { installSteamMonitorHud } from './steamMonitorHud';
import {installSteamWallpaper} from './steamWallpaper';
// Official Decky owns its store, plugin install and catalog/update API.
// YMCC consumes the public plugin API and adds only its own product/update bridge.
import {installLoaderUpdateRow,MenuSettings,DisplaySettings,MenuPage} from './deckyLoaderUpdate';
declare const __YMCC_HUD_PROBE_BUILD__: boolean;
declare const __YMCC_DECKY_BUILD_ID__: string;
declare const __YMCC_DECKY_PANEL_STYLE__: string;
declare const SP_REACT: any;
declare const SP_REACTDOM: any;
declare const DFL: any;
declare global { interface Window { __YMCC_DECKY_MIRROR__?: Bootstrap; __YMCC_DECKY_FRONTEND__?: {buildId:string;active:boolean;connectionReady?:boolean;connectionVerified?:boolean;connectionChecking?:boolean;connectionState?:string;qamReady?:boolean;qamPanelState?:string}; } }
// Import evaluation may finish after the public Loader timeout. Acquire owners
// only when Decky actually invokes its plugin factory, so an abandoned module
// cannot leave a socket, timer, tab or ready receipt without onDismount ownership.
export default function createYmccPlugin() {
const React = SP_REACT;
const panelStyle=typeof __YMCC_DECKY_PANEL_STYLE__==='string'?__YMCC_DECKY_PANEL_STYLE__:'grouped';
const { PanelSection, PanelSectionRow, SliderField, DropdownItem, ToggleField, ButtonItem } = DFL;
// A missing Decky focus export must not abort React's entire panel commit.
// Keep native focus when available. Only local HTML controls use click/Enter.
const fallbackFocus=DFL.Focusable?undefined:React.forwardRef?.((props:any,ref:any)=>{
  const {onActivate,onCancel,focusable,preferredFocus,'flow-children':flow,...dom}=props;
  if(onCancel)dom.onKeyDown=(event:any)=>{
    if(!event.defaultPrevented&&event.key==='Escape')onCancel(event);
  };
  if(!onActivate)return <div {...dom} ref={ref}/>;
  return <button {...dom} type="button" ref={ref} disabled={focusable===false||props['aria-disabled']===true}
    onClick={onActivate}/>;
});
if (typeof useQuickAccessVisible !== 'function') throw new Error('YMCC QAM 可见性需要 Decky API 2；未启动镜像连接');
if (!SliderField || !DropdownItem || !ToggleField) throw new Error('YMCC 需要 Steam 原生调节控件；未启动镜像连接');
let dismounted=false;
const client = new MirrorClient({ languageChanged:setDeckyLanguage, bootstrap: () => window.__YMCC_DECKY_MIRROR__, socket: url => new WebSocket(url),
  connectionCheckCompleted:()=>{
    if(!dismounted&&window.__YMCC_DECKY_FRONTEND__===frontendReceipt)
      window.dispatchEvent(new Event('ymcc-decky-connection-result'));
  },
  transportDisconnected:facts=>{try{window.console.info('[YMCC:DeckyClient] '+JSON.stringify({schema:1,stage:'mirror-disconnect',...facts}));}catch{}},
  nativeSnapshotObserved:facts=>{try{window.console.info('[YMCC:DeckyClient] '+JSON.stringify({schema:1,stage:'mirror-native-snapshot',...facts}));}catch{}},
  tdpActionSettled:facts=>{try{window.console.info('[YMCC:DeckyClient] '+JSON.stringify({schema:1,stage:'tdp-action-settled',...facts}));}catch{}},
  schedule: (action, delay) => setTimeout(action, delay), cancel: handle => clearTimeout(handle), clientId: crypto.randomUUID(),buildId:typeof __YMCC_DECKY_BUILD_ID__==='string'?__YMCC_DECKY_BUILD_ID__:undefined,steam:() => observeSteamRunning(DFL.Router) });
// Keep the authenticated link while loaded; hidden QAM requests no business snapshots.
client.setPassiveDemand('connection',true);
const mountHealth:{missing?:()=>boolean;unmounted?:()=>boolean;reconcileMain?:()=>void}={};
const {disposeMonitorHud,disposeWallpaper,disposeLoaderUpdate}=(()=>{
  const initialized:Array<()=>void>=[];
  try{
    const disposeMonitorHud=typeof __YMCC_HUD_PROBE_BUILD__ !== 'undefined' && __YMCC_HUD_PROBE_BUILD__?null
      :installSteamMonitorHud({host:window,react:React,reactDom:typeof SP_REACTDOM==='undefined'?undefined:SP_REACTDOM,ui:DFL,routerHook,client});
    if(disposeMonitorHud)initialized.push(disposeMonitorHud);
    const disposeWallpaper=typeof __YMCC_HUD_PROBE_BUILD__ !== 'undefined' && __YMCC_HUD_PROBE_BUILD__?null
      :installSteamWallpaper({host:window,react:React,reactDom:typeof SP_REACTDOM==='undefined'?undefined:SP_REACTDOM,ui:DFL,routerHook,client,mountHealth});
    if(disposeWallpaper)initialized.push(disposeWallpaper);
    const disposeLoaderUpdate=typeof __YMCC_HUD_PROBE_BUILD__ !== 'undefined' && __YMCC_HUD_PROBE_BUILD__?null
      :installLoaderUpdateRow({host:window,ui:DFL,reactDom:typeof SP_REACTDOM==='undefined'?undefined:SP_REACTDOM,routerHook,client});
    return {disposeMonitorHud,disposeWallpaper,disposeLoaderUpdate};
  }catch(error){
    // A rejected module has no onDismount callback. Return the owners already
    // acquired, including the entry's shared transport, before preserving error.
    for(const dispose of initialized.reverse()){try{dispose();}catch{}}
    try{client.dispose('plugin-initialization-failed');}catch{}
    throw error;
  }
})();
let disposeHudProbe:ReturnType<typeof installSteamHudProbe>|undefined;
// Views own gestures/subscriptions, the plugin owns accepted commands. Detached
// queues survive QAM unmount and are reused on reentry, then release all demand.
type ContentIntents={performance:PerformanceIntentQueue<MirrorPerformanceIntentView>;fan:FanChoiceDebounce;attached:boolean;hide:()=>void;detach:()=>void;dispose:()=>void};
const activeContentIntents=new Set<ContentIntents>();
const samePerformanceSource=(a:MirrorPerformanceIntentView,b:MirrorPerformanceIntentView)=>a.runId===b.runId&&a.generation===b.generation&&a.performancePowerRevision===b.performancePowerRevision&&a.game?.identity===b.game?.identity&&a.performance?.sourceRevision===b.performance?.sourceRevision&&a.performance?.side===b.performance?.side&&a.performance?.scope===b.performance?.scope&&a.performance?.mode===b.performance?.mode;
function createContentIntents():ContentIntents {
  const detached=[...activeContentIntents].find(intents=>!intents.attached);
  if(detached){detached.attached=true;return detached;}

const fanChoice = new FanChoiceDebounce({state:()=>client.fanIntentState(),send:choice=>client.mutate('fan.setChoice',{choice:choice.value},choice.snapshot),schedule:(action,delay)=>setTimeout(action,delay),cancel:handle=>clearTimeout(handle)});
const performanceChoice=new PerformanceIntentQueue<MirrorPerformanceIntentView>({confirmOnSnapshot:true,detachedViews:client.detachedPerformanceViews,current:client.createPerformanceQueueReader?.()??(()=>client.performanceIntentSnapshot()),
  sameSource:samePerformanceSource,
  allowed:(patch,s)=>!client.isBusy()&&!!s.performance&&s.actions?.performance===true&&performancePatchAllowed(patch,s.performance),value:(key,s)=>s.performance?.controls.find(c=>c.key===key)?.value,
  send:intent=>client.mutate('performance.setControls',{patch:intent.patch},intent.view),schedule:(action,delay)=>setTimeout(action,delay),cancel:handle=>clearTimeout(handle)});
  const owner={};let disposed=false;
  const intents:ContentIntents={performance:performanceChoice,fan:fanChoice,attached:true,
    hide:()=>{performanceChoice.end();fanChoice.end();},
    detach:()=>{intents.attached=false;intents.hide();sync();},
    dispose:()=>{if(disposed)return;disposed=true;activeContentIntents.delete(intents);stopPerformanceState();stopFanState();stopPerformance();stopFan();performanceChoice.dispose();fanChoice.dispose();client.setIntentPending(owner,false);}};
  const hasWork=()=>performanceChoice.hasWork()||fanChoice.hasWork();
  const sync=()=>{
    if(disposed)return;
    const active=hasWork();
    client.setIntentPending(owner,active);
    if(!intents.attached&&!active)intents.dispose();
  };
  const stopPerformance=performanceChoice.subscribe(sync),stopFan=fanChoice.subscribe(sync);
  const stopPerformanceState=client.subscribePerformanceIntent(view=>performanceChoice.observe(view),()=>performanceChoice.hasWork());
  const stopFanState=client.subscribeFanIntent(next=>fanChoice.observe(next),()=>fanChoice.hasWork());
  activeContentIntents.add(intents);
  return intents;
}
const bootstrapListener = () => {
  client.bootstrapChanged();
  mountHealth.reconcileMain?.();
};
const qamConnectionListener=(event?:Event&{ymccMainMenu?:boolean})=>{
  // v4 can publish a successor before the previous onDismount runs.
  if(dismounted||window.__YMCC_DECKY_FRONTEND__!==frontendReceipt)return;
  void client.checkConnectionOnOpen().catch(()=>false);
  if(event?.ymccMainMenu!==false)placement?.opened?.();
};
// Recover a missed initial native notification even when no sidebar, wallpaper
// or updater owns transport yet. The existing observation lease reads only the
// native property and shares the client's original capped local retry. It ends
// on any defined binding, including OFF/invalid, and never grants a socket.
// Existing consumers decide transport authority from the current native data.
let stopBootstrapConnection:(()=>void)|undefined,stopBootstrapWait:(()=>void)|undefined;
function startBootstrapReconcile(){
  stopBootstrapConnection=client.subscribe(state=>{
    if(!state.connected)return;
    const nativeBinding=window.__YMCC_DECKY_MIRROR__;
    if(nativeBinding&&nativeBinding.revoked!==true)window.dispatchEvent(new Event('ymcc-decky-bootstrap'));
  },{connectionOnly:true});
  if(window.__YMCC_DECKY_MIRROR__==null)stopBootstrapWait=client.waitForBootstrap({},()=>{
    if(window.__YMCC_DECKY_MIRROR__!=null)window.dispatchEvent(new Event('ymcc-decky-bootstrap'));
  });
}
const directContent = <Content />;
// Steam centers QAM SVG icons with native dimensions/margins; a text span skips that rule.
// Keep the Y outline centered in its viewBox and leave the tab height to Steam.
const consoleIcon = <svg ref={(node:SVGSVGElement|null)=>{if(node)placement?.mounted?.(node);}} aria-label="野蛮系统控制台" role="img" viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
  <style>{'[role="tablist"][aria-orientation="vertical"] > #quickaccess_tab_100019 { order: -1; }'}</style>
  <path d="M4.5 4H8L12 10.5L16 4H19.5L13.5 13.25V20H10.5V13.25Z" />
</svg>;
let placement:ReturnType<typeof installConsoleTab>|undefined;
let directConsoleInstalled=false;
let qamCommitSerial=0;
const committedQamPanels=new Map<object,{serial:number;runId:string;readyReceipt:number|undefined;root:Element}>();
const fieldLabels: Record<string, string> = { padPersona: '虚拟手柄', gyroEnabled: '陀螺仪', gyroPreset: '陀螺仪预设', speedFactor: '游戏变速', losslessScaling: 'LosslessScaling 插帧' };
const labelStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px', width: '100%', fontSize: '12px', lineHeight: '16px' };
const smallLabel = (label: string) => <span className="ymcc-field-label">{label}</span>;
const touchpadLabels:Record<string,string>={layout:'触摸板',singleMode:'触摸板映射',standaloneSpecialMode:'专用按键',specialMask:'专用按键',rearMask:'背部按键'};
function menuField(snapshot:MirrorSnapshot|undefined|null,key:string):MirrorField|undefined {
  if(key.startsWith('gyro.')){
    const name=key.slice(5),tuning=snapshot?.global?.tuning;
    const control=DECKY_GYRO_CONTROLS[name];
    if(!tuning||!control||typeof tuning.values[name]!=='string')return;
    const fields=snapshot?.game?.fields??snapshot?.global?.fields;
    return {value:tuning.values[name],choices:'choices' in control?control.choices:[],
      supported:fields?.gyroPreset?.supported===true&&fields.gyroPreset.value===tuning.preset&&
        fields.gyroEnabled?.value==='on'&&snapshot?.virtualController?.locked!==true&&gyroControlEnabled(name,tuning.values)};
  }
  if(key==='speedFactor')return snapshot?.game?.fields.speedFactor;
  if(key.startsWith('performance.')){const control=snapshot?.performance?.controls.find(c=>c.key===key.slice(12));return control?.kind==='choice'?{value:control.value,choices:control.choices,supported:snapshot?.performance?.enabled===true&&control.enabled}:undefined;}
  if(key.startsWith('touchpad.'))return snapshot?.touchpads?.fields[key.slice(9)];
  if(key==='acCeiling'||key==='dcCeiling'){
    const side=key==='acCeiling'?'ac':'dc',setting=snapshot?.frames?.pair[side];
    return setting?{value:String(setting.ceiling),choices:FRAME_RATE_CEILINGS.map(value=>({data:String(value),label:value===0?'不锁帧':`${value} FPS`})),supported:!!snapshot?.actions?.frames,inherited:!!snapshot?.game&&!snapshot.frames?.dedicated}:undefined;
  }
  return (snapshot?.game?.fields??snapshot?.global?.fields)?.[key];
}
function menuCommand(key:string,snapshot?:MirrorSnapshot|null):MirrorCommand {return key.startsWith('performance.')?'performance.setControls':key.startsWith('touchpad.')?'touchpad.setField':key==='acCeiling'||key==='dcCeiling'?'frame.setField':snapshot?.game?'game.setField':'global.setField';}
function menuAllowed(snapshot:MirrorSnapshot|null|undefined,command:MirrorCommand) {return command==='performance.setControls'?snapshot?.actions?.performance:command==='touchpad.setField'?snapshot?.actions?.touchpads:command==='frame.setField'?snapshot?.actions?.frames:command==='global.setField'?snapshot?.actions?.global:snapshot?.actions?.game;}
function sameFrameSource(a:MirrorSnapshot|null|undefined,b:MirrorSnapshot|null|undefined){
  return !!a&&!!b&&a.runId===b.runId&&a.generation===b.generation&&a.game?.identity===b.game?.identity&&a.powerSource===b.powerSource&&JSON.stringify(a.frames)===JSON.stringify(b.frames);
}
function sameInputMenuSource(a:MirrorSnapshot,b:MirrorSnapshot,key:string){
  return a.runId===b.runId && a.generation===b.generation && a.game?.identity===b.game?.identity && a.powerSource===b.powerSource
    && menuCommand(key,a)===menuCommand(key,b) && menuAllowed(b,menuCommand(key,b))===true
    && b.virtualController?.locked!==true
    && a.game?.fields.profile?.sourceRevision===b.game?.fields.profile?.sourceRevision
    && ['padPersona','gyroEnabled','gyroPreset'].every(field=>JSON.stringify(menuField(a,field))===JSON.stringify(menuField(b,field)))
    && menuField(b,key)?.supported===true;
}
// A menu owns a target, not the whole sidebar publication revision. Monitor,
// audio and unrelated controls may refresh while the user is choosing a value.
function sameMenuSource(a:MirrorSnapshot,b:MirrorSnapshot,key:string):boolean {
  if(a.runId!==b.runId||a.generation!==b.generation||a.game?.identity!==b.game?.identity||a.powerSource!==b.powerSource||menuCommand(key,a)!==menuCommand(key,b)||!menuAllowed(b,menuCommand(key,b))||menuField(b,key)?.supported!==true)return false;
  if(key==='acCeiling'||key==='dcCeiling')return sameFrameSource(a,b);
  if(key.startsWith('gyro.'))return sameInputMenuSource(a,b,key)&&
    a.performancePowerRevision===b.performancePowerRevision&&a.global?.tuning?.revision===b.global?.tuning?.revision&&a.global?.tuning?.preset===b.global?.tuning?.preset&&
    JSON.stringify(a.global?.tuning?.values)===JSON.stringify(b.global?.tuning?.values);
  if(key==='padPersona'||key==='gyroPreset')return sameInputMenuSource(a,b,key);
  if(key.startsWith('touchpad.'))return JSON.stringify(a.touchpads)===JSON.stringify(b.touchpads);
  if(a.game?.fields.profile?.sourceRevision!==b.game?.fields.profile?.sourceRevision)return false;
  if(key.startsWith('performance.'))return a.performancePowerRevision===b.performancePowerRevision&&a.performance?.side===b.performance?.side&&a.performance?.scope===b.performance?.scope&&a.performance?.mode===b.performance?.mode&&
    JSON.stringify(a.performance?.controls.find(c=>c.key===key.slice(12)))===JSON.stringify(b.performance?.controls.find(c=>c.key===key.slice(12)))&&
    JSON.stringify(a.performance?.controls.find(c=>c.key==='powerScheme'))===JSON.stringify(b.performance?.controls.find(c=>c.key==='powerScheme'));
  return JSON.stringify(menuField(a,key))===JSON.stringify(menuField(b,key));
}
function Content({qamVisibility,gear=false,controller=false,nativeOrder}:{gear?:boolean;controller?:boolean;nativeOrder?:any;qamVisibility?:{read():boolean;reconcile(observed:boolean):void}}={}) {
  useDeckyLanguage();
  const intentsRef=React.useRef(null) as {current:ContentIntents|null};
  if(!intentsRef.current)intentsRef.current=createContentIntents();
  const intents=intentsRef.current;
  const performanceChoice=intents.performance,fanChoice=intents.fan;
  const observedVisible = useQuickAccessVisible();
  // The native gear is projected only for the active, visible Steam page.
  // Its Decky visibility context belongs to the Y registration, not this tab.
  const visible = qamVisibility?.read()??(gear || observedVisible);
  React.useLayoutEffect(()=>{
    if(qamVisibility&&observedVisible!==visible)qamVisibility.reconcile(observedVisible);
  },[qamVisibility,observedVisible,visible]);
  const [state, setState] = React.useState(():ClientState => visible ? client.snapshot('panel-mount') : {connected:false,snapshot:null,notice:'',busy:false});
  const [performancePending, setPerformancePending] = React.useState(() => performanceChoice.snapshot());
  const [frameDraft, setFrameDraft] = React.useState(null as number|null);
  const frameStart=React.useRef(null) as {current:MirrorSnapshot|null};
  const [fanPending, setFanPending] = React.useState(() => fanChoice.snapshot());
  // Steam can recreate a QAM page without restarting this loaded module.
  // A hidden/unmounted page must lose its callback authority, including a late
  // native slider release that would otherwise end the replacement page's drag.
  const sidebarRoot=React.useRef(null),tdpEntryElement=React.useRef(null),tdpEntryNav=React.useRef(null);
  const performancePage = React.useRef({visible,focusClaimed:false});
  if(performancePage.current.visible!==visible){performancePage.current.visible=false;performancePage.current={visible,focusClaimed:false};}
  const performancePageToken=performancePage.current;
  const ownsPerformanceInteraction=()=>performancePage.current===performancePageToken&&performancePageToken.visible;
  // A slow first read must not steal focus after the user has already navigated.
  // Listen only in this QAM document, for this opening; no input is synthesized.
  React.useEffect(()=>{
    if(!visible)return;
    const doc=sidebarRoot.current?.ownerDocument;
    if(!doc?.addEventListener)return;
    const claim=()=>{performancePageToken.focusClaimed=true;};
    const events=['pointerdown','keydown','vgp_onbuttondown'];
    for(const event of events)doc.addEventListener(event,claim,true);
    return()=>{for(const event of events)doc.removeEventListener(event,claim,true);};
  },[performancePageToken]);
  const [toggleEpoch,setToggleEpoch]=React.useState({}) as [Record<string,number>,(update:(value:Record<string,number>)=>Record<string,number>)=>void];
  const rollbackFocus=React.useRef(null) as {current:string|null};
  React.useEffect(()=>{const key=rollbackFocus.current;rollbackFocus.current=null;if(!key||!visible||typeof document==='undefined')return;const label=uiText(key==='fan'?'风扇控制':fieldLabels[key]);const node=Array.from(document.querySelectorAll(controller?'.ymcc-controller-panel [role=checkbox]':'.ymcc-decky-sidebar [role=checkbox]')).find(e=>document.getElementById(e.getAttribute('aria-labelledby')??'')?.innerText===label) as HTMLElement|undefined;node?.focus();},[toggleEpoch,visible]);
  const toggleKey=(field:string)=>`${field}:${state.snapshot?.runId??''}:${field==='fan'?'':state.snapshot?.game?.identity??''}:${toggleEpoch[field]??0}`;
  const [menuActive, setMenuActive] = React.useState(false);
  const menu = React.useRef(null) as { current: null | { snapshot: MirrorSnapshot; field: string; selecting: boolean; timer: ReturnType<typeof setTimeout> | null } };
  const sessionVisible = visible || menuActive;
  const visibilityOwner=React.useRef({});
  // Background intent queues own their subscriptions. A retained hidden view
  // needs neither their snapshots nor another wire read on re-entry. Subscribe
  // before paint so the first visible frame uses the current client state.
  React.useLayoutEffect(() => {
    if(!sessionVisible){
      // The client can retire business data after this view unsubscribes.
      setState((current:ClientState)=>current.snapshot?{...current,snapshot:null}:current);
      return;
    }
    return client.subscribe((next: ClientState) => {
      const owned=menu.current, current=next.snapshot;
      if(owned && !owned.selecting){
        // Keep the detached opening snapshot as the comparison baseline.
        // selectMenu rechecks the live state and submits its current revision.
        if(!next.connected||next.busy||!current?.ready||!sameMenuSource(owned.snapshot,current,owned.field)){
          if(owned.timer)clearTimeout(owned.timer); menu.current=null; setMenuActive(false);
        }
      }
      setState(next);
    },{initialPanelState:state,skipProbeStatus:true,onProgramRepaint:patch=>setState((current:ClientState)=>{
      const view=current.snapshot;
      if(!current.connected||!view?.ready||view.runId!==patch.runId||view.generation!==patch.generation||
         view.revision!==patch.revision||current.qamReadyReceipt!==patch.qamReadyReceipt)return current;
      return {...current,snapshot:{...view,losslessProgram:patch.program}};
    })});
  }, [sessionVisible]);
  React.useEffect(() => performanceChoice.subscribe(() => setPerformancePending(performanceChoice.snapshot())), []);
  React.useEffect(() => fanChoice.subscribe(() => setFanPending(fanChoice.snapshot())), []);
  React.useEffect(() => { if (!visible) { intents.hide(); const owned=menu.current;
    if(owned && !owned.selecting){if(owned.timer)clearTimeout(owned.timer);menu.current=null;setMenuActive(false);}
  } }, [visible]);
  React.useEffect(() => { client.setVisible(sessionVisible,visibilityOwner.current); return () => client.setVisible(false,visibilityOwner.current); }, [sessionVisible]);
  React.useEffect(() => () => { performancePage.current.visible=false; performancePage.current={visible:false,focusClaimed:true}; if (menu.current?.timer) clearTimeout(menu.current.timer); menu.current = null; intents.detach(); }, []);
  const snapshot = (state as ClientState).snapshot;
  // SliderField can deliver a release from an old power view after a new
  // drag has started on the same mounted page. Ignore ordinary repaints.
  const committedSlider=React.useRef(state) as {current:ClientState};
  const ownsSliderSource=()=>{
    const current=committedSlider.current;
    return !!snapshot&&!!current.snapshot&&state.qamReadyReceipt===current.qamReadyReceipt&&
      samePerformanceSource(snapshot,current.snapshot);
  };
  React.useLayoutEffect(()=>{
    if(!ownsSliderSource()&&!performanceChoice.hasWork())performanceChoice.end();
    committedSlider.current=state;
  },[state]);
  React.useLayoutEffect(()=>{
    if(visible&&sidebarRoot.current)placement?.mounted?.(sidebarRoot.current);
  },[visible]);
  const panelRun=window.__YMCC_DECKY_MIRROR__?.runId;
  const panelNativeReady=state.connected===true&&snapshot?.ready===true&&snapshot.runId===panelRun&&snapshot.provenance?.kind==='ymcc-native';
  const panelReadyReceipt=panelNativeReady?state.qamReadyReceipt:undefined;
  // Observe a React commit, not a render attempt or a matching transport.
  // Do not force layout or infer whether Steam presented the popup on screen.
  React.useLayoutEffect(()=>{
    const root=sidebarRoot.current;
    if(dismounted||!visible||!panelRun||root?.isConnected!==true)return;
    const owner=visibilityOwner.current;
    committedQamPanels.set(owner,{serial:++qamCommitSerial,runId:panelRun,readyReceipt:panelReadyReceipt,root});
    placement?.committed?.();
    const binding=window.__YMCC_DECKY_MIRROR__;
    if(binding?.runId===panelRun&&panelReadyReceipt!==undefined)client.observeQamCommit(binding,panelReadyReceipt);
    return()=>{committedQamPanels.delete(owner);};
  },[visible,panelRun,panelReadyReceipt]);
  React.useEffect(()=>{if(!visible){frameStart.current=null;setFrameDraft(null);}else if(!sameFrameSource(frameStart.current,snapshot))setFrameDraft(null);},[snapshot?.revision,snapshot?.powerSource,snapshot?.game?.identity,visible]);
  const disabled = !visible || menuActive || !state.connected || !snapshot?.ready || state.busy;
  const entryTdp=snapshot?.performance?.controls.find(control=>control.key==='tdp'&&control.kind==='slider');
  const canFocusTdp=!controller&&!gear&&!disabled&&snapshot?.actions?.performance===true&&snapshot.performance?.enabled===true&&entryTdp?.enabled===true&&entryTdp.kind==='slider'&&entryTdp.min<entryTdp.max;
  React.useEffect(()=>{
    if(!canFocusTdp||performancePageToken.focusClaimed||!performancePageToken.visible)return;
    const element=tdpEntryElement.current,host=element?.ownerDocument?.defaultView;
    if(typeof host?.requestAnimationFrame!=='function'||typeof host?.cancelAnimationFrame!=='function')return;
    let active=true;
    const focusEntry=()=>{
      if(!active||!ownsPerformanceInteraction()||performancePageToken.focusClaimed||menu.current)return;
      const node=tdpEntryNav.current;
      // Other tabs can remain mounted. Only our actually displayed TDP owns
      // entry focus; a native ref disappearing during reload grants nothing.
      if(!element.isConnected||!element.getClientRects().length)return;
      const bounds=element.getBoundingClientRect(),style=host.getComputedStyle(element);
      if(bounds.width<=0||bounds.height<=0||style.visibility==='hidden'||style.visibility==='collapse')return;
      const doc=element.ownerDocument;
      const fromTab=()=>doc.activeElement?.id==='quickaccess_tab_100019'&&doc.activeElement.getAttribute('aria-selected')==='true';
      // Reopening a retained Steam popup can leave the selected, visible
      // console with focus on BODY. Reuse this opening's one guarded pass.
      const restored=()=>doc.visibilityState==='hidden'&&
        (doc.activeElement===doc.body||sidebarRoot.current?.contains(doc.activeElement))&&
        doc.getElementById('quickaccess_tab_100019')?.getAttribute('aria-selected')==='true';
      if(typeof node?.TakeFocus!=='function'&&!fromTab()&&!restored())return;
      performancePageToken.focusClaimed=true;
      try{node?.TakeFocus?.();}catch{/* v4 may not expose the navigation ref. */}
      if(fromTab()||(restored()&&!element.contains(doc.activeElement)))element.querySelector('[role="slider"]:not([aria-disabled="true"])')?.focus({preventScroll:true});
    };
    // Steam can show the QAM texture while Chromium suspends this document's frames.
    // Steam restores a remembered child on reopen, too. Wait once for its
    // navigation pass, respecting any user input claimed during this opening.
    const doc=element.ownerDocument;
    if(doc.visibilityState==='hidden'&&typeof window.setTimeout==='function'){
      const timer=window.setTimeout(()=>{
        const tab=doc.getElementById('quickaccess_tab_100019');
        if(tab?.getAttribute('aria-selected')!=='true'||(doc.activeElement!==tab&&doc.activeElement!==doc.body&&
           !sidebarRoot.current?.contains(doc.activeElement)))return;
        focusEntry();
      },180);
      return()=>{active=false;window.clearTimeout(timer);};
    }
    const frame=host.requestAnimationFrame(focusEntry);
    return()=>{active=false;host.cancelAnimationFrame(frame);};
  },[performancePageToken,canFocusTdp,snapshot?.performance?.sourceRevision]);
  // Fan intent goes to its own power-aware owner even while shared recovery waits.
  const fanDisabled = !visible || menuActive || !!performancePending || !state.connected || state.busy || snapshot?.actions?.fan !== true || snapshot.fan.canToggle !== true;
  const apply = (command: MirrorCommand, args: Record<string, unknown>, control?:string) => {
    if (!ownsPerformanceInteraction() || disabled || performanceChoice.hasWork() || fanChoice.hasWork() || !snapshot) return;
    performanceChoice.cancel(); fanChoice.cancel();
    void client.mutate(command, args, snapshot).catch(() => {
      if(!ownsPerformanceInteraction() || !control || client.snapshot().snapshot?.runId!==snapshot.runId)return;
      if(typeof document!=='undefined'){const e=document.activeElement,label=uiText(control==='fan'?'风扇控制':fieldLabels[control]);if(e?.getAttribute('role')==='checkbox'&&document.getElementById(e.getAttribute('aria-labelledby')??'')?.innerText===label)rollbackFocus.current=control;}
      // Steam ToggleField owns an optimistic internal value. A rejected action may leave the checked prop unchanged; recreate ONLY this control from confirmed state, never resend.
      setToggleEpoch(value=>({...value,[control]:(value[control]??0)+1}));
    });
  };
  const cancelMenu = (expected=menu.current) => {
    if (!ownsPerformanceInteraction() || !expected || menu.current!==expected || expected.selecting) return;
    if (menu.current?.timer) clearTimeout(menu.current.timer);
    menu.current = null; setMenuActive(false);
  };
  const openMenu = (fieldName: string, show: () => void) => {
    const current = client.snapshot(), field = menuField(current.snapshot,fieldName);
    if (!ownsPerformanceInteraction() || !visible || menu.current || current.busy || !current.connected || !current.snapshot?.ready || !menuAllowed(current.snapshot,menuCommand(fieldName,current.snapshot)) || !field?.supported) return false;
    if(fanChoice.hasWork()||performanceChoice.hasWork()&&(!fieldName.startsWith('performance.')||fieldName==='performance.powerScheme'))return false;
    if (['padPersona','gyroPreset'].includes(fieldName)&&current.snapshot.virtualController?.locked)return false;
    if (fieldName === 'gyroPreset' && menuField(current.snapshot,'gyroEnabled')?.value !== 'on') return false;
    performancePageToken.focusClaimed=true;
    // MirrorClient.snapshot() already detaches this view from the live client.
    menu.current = { snapshot: current.snapshot, field: fieldName, selecting: false, timer: null };
    const owned = menu.current;
    owned.timer = setTimeout(() => { if (menu.current === owned && !owned.selecting) cancelMenu(); }, 45000);
    setMenuActive(true);
    try { show(); } catch (error) { cancelMenu(); throw error; }
    // Steam ToggleMenu calls ShowMenu itself unless this hook explicitly returns false.
    return false;
  };
  const selectMenu = (fieldName: string, option: { data: string }, owned=menu.current) => {
    const field = menuField(owned?.snapshot,fieldName);
    if (!ownsPerformanceInteraction() || !owned || owned!==menu.current || owned.field !== fieldName || owned.selecting || !field || !field.choices.some(choice => choice.data === option?.data && !choice.disabled)) return;
    const current=client.snapshot();
    if(!current.connected||current.busy||!current.snapshot?.ready||!sameMenuSource(owned.snapshot,current.snapshot,fieldName)){cancelMenu(owned);return;}
    owned.snapshot=current.snapshot;
    const retryUncapped=(fieldName==='acCeiling'||fieldName==='dcCeiling') && field.value==='0';
    if (fieldName!=='padPersona' && !retryUncapped && (!fieldName.startsWith('performance.')||fieldName==='performance.powerScheme') && option.data === field.value && !field.inherited) { cancelMenu(); return; }
    if(fanChoice.hasWork()||performanceChoice.hasWork()&&(!fieldName.startsWith('performance.')||fieldName==='performance.powerScheme'))return;
    if(fieldName.startsWith('performance.')){
      const key=fieldName.slice(12);
      if(key!=='powerScheme'){performanceChoice.choose(key,option.data,owned.snapshot);cancelMenu(owned);return;}
    }
    owned.selecting = true;
    if (owned.timer) { clearTimeout(owned.timer); owned.timer = null; }
    const args=fieldName.startsWith('performance.')?{patch:{[fieldName.slice(12)]:option.data}}:{ field: fieldName.startsWith('touchpad.')?fieldName.slice(9):fieldName, value: option.data };
    if(fieldName==='performance.powerScheme')performanceChoice.cancel();
    void client.mutate(menuCommand(fieldName,owned.snapshot), args, owned.snapshot).catch(() => {}).finally(() => {
      if (menu.current === owned) { menu.current = null; setMenuActive(false); }
    });
  };
  const losslessData=menuField(snapshot,'losslessScaling');
  const losslessNext=losslessData?.nextValue??(losslessData?.value==='on'?'off':'on');
  const losslessProgram=state.connected&&snapshot?.ready?snapshot.losslessProgram:undefined;
  const side=snapshot?.powerSource;
  const frameSetting=side?snapshot?.frames?.pair[side]:undefined;
  const frameLabel=side==='ac'?'锁帧率 AC':'锁帧率 DC';
  const frameBlocked=disabled||!!performancePending||!!fanPending||!snapshot?.actions?.frames||!frameSetting||!side;
  const unavailable=(text:string)=><PanelSectionRow><div className="ymcc-decky-unavailable">{text}</div></PanelSectionRow>;
  const heading=(title:string)=><PanelSectionRow><div className="ymcc-section-heading">{title}</div></PanelSectionRow>;
  // Label presentation is keyed by stable enum data, including older hosts whose
  // strings were corrupted during an export. Values and support gates stay live.
  const choiceLabels=(key:string,choices:Choice[])=>choices.map(o=>key==='gyroPreset'?{...o,label:DECKY_GYRO_CHOICES.find(c=>c.data===o.data)?.label??o.label}:key==='speedFactor'&&/^(0\.5|0\.8|1|1\.2|1\.5|2|4|8)$/.test(o.data)?{...o,label:o.data+'×'}:o);
  const renderDropdown=(key:string,label:string)=>{
    const speed = key === 'speedFactor';
    const data = speed && (!state.connected || !snapshot?.ready) ? undefined : menuField(snapshot,key);
    if (!data) {
      const noGame = state.connected && snapshot?.ready && !snapshot.game;
      const value = speed ? (noGame ? 'off' : 'unknown') : 'unavailable';
      const text = speed ? (noGame ? '未启用加速' : '状态待确认') : '暂无游戏';
      return <PanelSectionRow key={key}><AnchoredDropdown fallbackFocus={fallbackFocus} label={smallLabel(label)} selectedOption={value} rgOptions={[{data:value,label:text}]} opened={false} disabled={true} onMenuWillOpen={()=>false} onCancel={()=>{}} onChange={()=>{}}/></PanelSectionRow>;
    }
    // Older hosts used '1' for both idle and live 1×. Never infer a session from it.
    const speedLabel = speed && typeof data.displayLabel === 'string' && data.displayLabel.length <= 64 ? data.displayLabel : undefined;
    const selectedLabel = speed ? speedLabel || (data.value === 'off' ? '未启用加速' : data.value === '1' || data.value === 'unknown' ? '状态待确认' : undefined) : undefined;
    const owned=menu.current?.field===key?menu.current:null;
    const speedWaiting=speed && owned?.selecting;
    return <PanelSectionRow key={key}><AnchoredDropdown fallbackFocus={fallbackFocus} label={smallLabel(speedWaiting ? '游戏变速 · 等待确认' : label)} selectedOption={data.value} selectedLabel={selectedLabel} rgOptions={speedLabel ? data.choices : choiceLabels(key,data.choices)}
      opened={menuActive && !!owned && !owned.selecting} disabled={!!owned?.selecting || !!performancePending || !!fanPending || key==='padPersona'&&snapshot?.virtualController?.locked===true || (disabled && !owned)||!data.supported || !menuAllowed(snapshot,menuCommand(key,snapshot)) || key==='gyroPreset'&&menuField(snapshot,'gyroEnabled')?.value!=='on'}
      onMenuWillOpen={(show:()=>void)=>openMenu(key,show)} onCancel={()=>cancelMenu(owned)} onChange={(option:{data:string})=>selectMenu(key,option,owned)}/>
      {key==='padPersona'&&snapshot?.virtualController&&<div className="ymcc-controller-status" role="status" title={snapshot.virtualController.detail}>{snapshot.virtualController.text}</div>}
    </PanelSectionRow>;
  };
  const performanceMenuOwner=menu.current?.field.startsWith('performance.')?menu.current:null;
  const performanceMenus={field:performanceMenuOwner?.field.slice(12)??null,selecting:performanceMenuOwner?.selecting===true,
    open:(key:string)=>openMenu('performance.'+key,()=>{}),
    cancel:()=>cancelMenu(performanceMenuOwner),select:(key:string,value:string)=>selectMenu('performance.'+key,{data:value},performanceMenuOwner)};
  const actionDisabled=disabled||!!performancePending||!!fanPending;
  const panelCss=<style>{`:is(.ymcc-decky-sidebar,.ymcc-controller-panel){--ymcc-edge:rgba(171,194,215,.14);--ymcc-muted:#8e9dad;color:#dce5ec;}
.ymcc-field-label{font-size:12px;line-height:1.35;}
.ymcc-controller-panel .ymcc-section-heading{color:#a9ccee;font-size:12px;margin:10px 0 3px}
.ymcc-controller-panel .ymcc-controller-feedback{font-size:11px;line-height:16px;color:var(--ymcc-muted);padding:3px 0}
.ymcc-controller-panel .ymcc-performance-label{flex-wrap:wrap;row-gap:0}
.ymcc-controller-status{margin:3px 0 5px;color:var(--ymcc-muted);font-size:11px;line-height:1.4;}
.ymcc-section-heading{display:flex;align-items:center;gap:10px;width:100%;margin:12px 0 5px;color:#91a8bb;font-size:11px;font-weight:600;letter-spacing:.6px;line-height:18px;}
.ymcc-section-heading:after{content:'';height:1px;flex:1;background:var(--ymcc-edge);}
:is(.ymcc-decky-sidebar,.ymcc-controller-panel) .ymcc-decky-slider{padding-top:5px!important;padding-bottom:5px!important;}
.ymcc-decky-slider [role=slider] > .SliderControl + div > div > div{width:2px!important;height:6px!important;}
.ymcc-anchored-dropdown{width:100%;min-width:0;}
.ymcc-anchored-dropdown>div:first-child{display:grid!important;grid-template-columns:88px minmax(0,1fr);column-gap:10px;width:100%;min-width:0;box-sizing:border-box;padding-top:5px!important;padding-bottom:5px!important;}
.ymcc-anchored-dropdown [id$="_Label"]{font-size:12px!important;line-height:18px!important;}
.ymcc-anchored-dropdown>div:first-child>div{min-width:0;width:auto!important;padding-left:0!important;padding-right:0!important;}
.ymcc-anchored-dropdown>div:first-child>div:last-child>div,.ymcc-anchored-dropdown>div:first-child>div:last-child>div>div{width:100%!important;min-width:0;box-sizing:border-box;}
:is(.ymcc-decky-sidebar,.ymcc-controller-panel) [role=combobox]{width:100%!important;min-width:0;min-height:32px!important;height:auto!important;box-sizing:border-box;margin:0!important;padding:7px 10px!important;border-radius:7px!important;font-size:12px!important;line-height:18px!important;box-shadow:none;}
:is(.ymcc-decky-sidebar,.ymcc-controller-panel) [role=combobox]:focus,:is(.ymcc-decky-sidebar,.ymcc-controller-panel) [role=combobox].gpfocus{outline:2px solid #93cafa;outline-offset:1px;}
:is(.ymcc-decky-sidebar,.ymcc-controller-panel) [role=combobox] span{font-size:12px!important;}
:is(.ymcc-decky-sidebar,.ymcc-controller-panel) [role=combobox] svg{width:13px;height:13px;flex-shrink:0;opacity:.7;}
.ymcc-anchored-options{margin:3px 0 7px auto;width:calc(100% - 98px);box-sizing:border-box;max-height:238px;overflow-y:auto;background:#1a2530;border:1px solid #42586b;border-radius:7px;}
.ymcc-anchored-option{box-sizing:border-box;overflow-wrap:anywhere;padding:9px 11px;min-height:32px;font-size:12px;line-height:16px;cursor:pointer;}
.ymcc-anchored-option[aria-selected=true]{color:#86c8ff;background:rgba(45,136,210,.12);}
.ymcc-anchored-option[aria-disabled=true]{opacity:.45;cursor:default;}
.ymcc-anchored-option:focus,.ymcc-anchored-option.gpfocus{background:#34546c;color:#fff;outline:2px solid #93cafa;outline-offset:-2px;}
.ymcc-anchored-cancel{border-top:1px solid var(--ymcc-edge);color:var(--ymcc-muted);}
.ymcc-performance-context{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:var(--ymcc-muted);padding:0 0 6px;line-height:16px;}
.ymcc-performance-status{min-height:16px;white-space:nowrap;text-align:right;color:#9ecbef;font-size:10px;}
.ymcc-performance-label{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;font-size:12px;line-height:18px;}
.ymcc-performance-label>span:last-child{font-variant-numeric:tabular-nums;color:#8dcaff;font-weight:600;white-space:nowrap;}
.ymcc-performance-mode{display:flex;gap:4px;width:100%;margin:3px 0 7px;padding:3px;box-sizing:border-box;border-radius:7px;background:rgba(255,255,255,.045);}
.ymcc-performance-mode>[role=button]{flex:1;text-align:center;padding:7px 4px;border-radius:5px;color:#a0aebb;font-size:12px;line-height:18px;}
.ymcc-performance-mode>[aria-pressed=true]{background:#2b4d68;color:#d9efff;}
.ymcc-performance-mode>[role=button]:focus,.ymcc-performance-mode>.gpfocus{outline:2px solid #93cafa;outline-offset:-2px;}
.ymcc-performance-mode>[aria-disabled=true]{opacity:.45;}
.ymcc-bias-directions{display:flex;justify-content:space-between;margin:-2px 10px 4px;font-size:11px;line-height:18px;color:#8e9dad;}
.ymcc-profile-header{margin:2px 0 10px;padding:9px 10px;border:1px solid rgba(141,202,255,.22);border-radius:7px;background:rgba(43,77,104,.16);}
.ymcc-profile-title{display:flex;align-items:center;gap:7px;min-width:0;}.ymcc-profile-title>strong{font-size:12px;color:#8dcaff;white-space:nowrap;}
.ymcc-profile-game{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;}
.ymcc-profile-action{flex:none;padding:5px 7px;border-radius:5px;background:#2b4d68;color:#d9efff;font-size:11px;line-height:17px;white-space:nowrap;cursor:pointer;}
.ymcc-profile-action:focus,.ymcc-profile-action.gpfocus{outline:2px solid #93cafa;outline-offset:1px;}
.ymcc-profile-action[aria-disabled=true]{opacity:.4;cursor:default;}
.ymcc-profile-hint{margin-top:6px;font-size:10px;line-height:16px;color:#8e9dad;}
.ymcc-profile-confirm{margin-top:8px;padding-top:8px;border-top:1px solid rgba(171,194,215,.14);font-size:11px;line-height:18px;}
.ymcc-profile-confirm-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:7px;}
.ymcc-performance-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px;align-items:start;}
.ymcc-performance-pair>div{min-width:0;}
.ymcc-performance-pair .ymcc-anchored-dropdown>div:first-child{display:flex!important;flex-direction:column;gap:5px;align-items:stretch;}
.ymcc-performance-pair .ymcc-anchored-options{width:100%;}
.ymcc-performance-pair label{font-size:11px!important;}
.ymcc-fan-labels{display:flex;justify-content:space-between;width:100%;font-size:10px;line-height:16px;gap:4px;color:var(--ymcc-muted);}
.ymcc-fan-labels [data-selected=true]{color:#8dcaff;}
.ymcc-control-gap{height:5px;}
.ymcc-trainer-field{display:grid!important;grid-template-columns:88px minmax(0,1fr);gap:10px;padding-top:5px!important;padding-bottom:5px!important;width:100%;min-width:0;max-width:100%;box-sizing:border-box;}
.ymcc-trainer-field>div{min-width:0;width:auto!important;padding-left:0!important;padding-right:0!important;}
.ymcc-trainer-field>div:last-child>div,.ymcc-trainer-field>div:last-child>div>div{width:100%;min-width:0;max-width:100%;box-sizing:border-box;}
:is(:is(.ymcc-decky-sidebar,.ymcc-controller-panel),.ymcc-menu-surface) .ymcc-trainer-button{width:100%!important;min-width:0!important;max-width:100%;min-height:32px;height:auto;box-sizing:border-box!important;margin:0!important;padding:7px 10px!important;border-radius:7px;font-size:12px!important;line-height:18px!important;white-space:normal;overflow-wrap:anywhere;}
.ymcc-decky-unavailable{font-size:11px;color:var(--ymcc-muted);padding:3px 0;line-height:16px;}
:is(.ymcc-decky-sidebar,.ymcc-controller-panel) .ymcc-decky-notice,.ymcc-pending-notice{font-size:11px;line-height:16px;overflow-wrap:anywhere;padding:4px 0;color:#9ecbef;}
.ymcc-panel-minimal [role=combobox]{padding:6px 9px!important;background:rgba(255,255,255,.025)!important;border:1px solid #354250!important;border-radius:4px!important;}
.ymcc-panel-minimal [role=combobox]:focus,.ymcc-panel-minimal [role=combobox].gpfocus{background:#24435b!important;color:#eff8ff!important;}
.ymcc-panel-minimal .ymcc-section-heading{font-weight:500;letter-spacing:0;margin-top:9px;color:#8399aa;}
.ymcc-panel-minimal .ymcc-section-heading:after{opacity:.5;}
.ymcc-panel-minimal .ymcc-performance-mode{background:transparent;border:1px solid #354250;padding:2px;border-radius:5px;}
.ymcc-panel-minimal .ymcc-performance-mode>[aria-pressed=true]{background:#263f53;}
.ymcc-panel-minimal .ymcc-performance-label>span:last-child{color:#dce6ee;}
.ymcc-panel-minimal .ymcc-anchored-dropdown>div:first-child{padding-top:3px!important;padding-bottom:3px!important;}
.ymcc-panel-minimal .ymcc-fan-labels [data-selected=true]{color:#dce6ee;}
`}</style>;
  const profile=!state.connected||!snapshot?.ready ? <PanelSectionRow>
        <div className="ymcc-profile-header" role="status">
          <div className="ymcc-profile-title"><strong>{state.connected?'等待控制数据':'未连接 YMCC'}</strong></div>
          <div className="ymcc-profile-hint">{state.connected?(snapshot?.notice||'正在读取控制状态…'):'请确认 YMCC 主程序已运行，连接后将自动刷新。'}</div>
        </div>
      </PanelSectionRow> : <GameProfileControls gear={gear} fallbackFocus={fallbackFocus} snapshot={snapshot} disabled={disabled} pending={!!performancePending||!!fanPending||frameDraft!==null} change={(value,owned)=>{if(ownsPerformanceInteraction()&&!disabled&&!performancePending&&!fanPending&&frameDraft===null)void client.mutate('game.setField',{field:'profile',value},owned).catch(()=>{});}}/>;
  // A gamepad step or drag only edits a local draft. A completed gesture
  // commits once against the input revision where that gesture started.
  type GyroDrag={key:string;tick:number;source:MirrorSnapshot};
  const gyroDrag=React.useRef(null) as {current:GyroDrag|null};
  const [gyroDraft,setGyroDraft]=React.useState(null as GyroDrag|null);
  React.useLayoutEffect(()=>{
    const drag=gyroDrag.current;
    if(drag&&(!visible||menuActive||!state.connected||state.busy||!snapshot?.ready||!sameMenuSource(drag.source,snapshot,drag.key))){
      gyroDrag.current=null;setGyroDraft(null);
    }
  },[visible,menuActive,state.connected,state.busy,snapshot]);
  const gyroControl=(name:string)=>{
    const key='gyro.'+name,control=DECKY_GYRO_CONTROLS[name],data=menuField(snapshot,key);
    if(!data||!snapshot)return null;
    if('choices' in control)return renderDropdown(key,control.label);
    const {min,max,scale,unit}=control;
    const locked=actionDisabled||!data.supported||!menuAllowed(snapshot,menuCommand(key,snapshot));
    const tick=gyroDraft?.key===key?gyroDraft.tick:Math.round(Number(data.value)*scale);
    const display=tick/scale;
    const text=name==='aimingSightsMultiplier'
      ?Math.round(display*100)+'%（'+(display===1?'不变速':display<1?'变慢':'加速')+'）'
      :display.toFixed(scale===1?0:1)+(unit??'');
    const own=()=>{
      const view=committedSlider.current.snapshot;
      return !locked&&ownsPerformanceInteraction()&&!menu.current&&view?.generation===snapshot.generation&&
        view.runId===snapshot.runId&&view.game?.identity===snapshot.game?.identity&&
        view.performancePowerRevision===snapshot.performancePowerRevision&&view.global?.tuning?.revision===snapshot.global?.tuning?.revision;
    };
    return <PanelSectionRow key={key}><SliderField className="ymcc-decky-slider" layout="below" bottomSeparator="none"
      label={<span className="ymcc-performance-label"><span>{control.label}</span><span>{text}</span></span>}
      min={min*scale} max={max*scale} step={1} validValues="steps" minimumDpadGranularity={1}
      showValue={false} editableValue={false} value={tick} disabled={locked}
      onChange={(raw:number)=>{
        if(!own()||!Number.isInteger(raw)||raw<min*scale||raw>max*scale)return;
        const start=gyroDrag.current;
        const drag={key,tick:raw,source:start?.key===key?start.source:snapshot};
        gyroDrag.current=drag;setGyroDraft(drag);
      }}
      onChangeComplete={(raw:number)=>{
        const drag=gyroDrag.current;
        if(!own()||!drag||drag.key!==key||drag.source.global?.tuning?.revision!==snapshot.global?.tuning?.revision)return;
        gyroDrag.current=null;setGyroDraft(null);
        const current=client.snapshot(),latest=current.snapshot;
        if(!current.connected||current.busy||!latest?.ready||raw!==drag.tick||
          !sameMenuSource(drag.source,latest,key)||String(raw/scale)===data.value)return;
        void client.mutate(menuCommand(key,latest),{field:key,value:String(raw/scale)},latest).catch(()=>{});
      }}/></PanelSectionRow>;
  };
  const controllerFields=()=><>
      {heading('手柄')}
      {renderDropdown('padPersona','虚拟手柄')}
      {visible&&snapshot&&client.sendControls&&window.crypto?.randomUUID&&MenuPage&&
        <MenuPage key={[snapshot.runId,snapshot.generation,snapshot.performancePowerRevision,snapshot.game?.identity].join(':')} kind="rumbleMenu" host={window}
          ui={DFL} client={client} disabled={actionDisabled||snapshot.virtualController?.locked===true}/>}
      {heading('陀螺仪设置')}
      {(() => {const data=menuField(snapshot,'gyroEnabled'),command=menuCommand('gyroEnabled',snapshot),allowed=menuAllowed(snapshot,command);return <PanelSectionRow><ToggleField key={toggleKey('gyroEnabled')} label={smallLabel('陀螺仪')} checked={data?.value==='on'} bottomSeparator="none" disabled={actionDisabled||!allowed||!data?.supported||!['on','off'].includes(data?.value??'')} onChange={(enabled:boolean)=>{if(allowed&&data?.supported&&typeof enabled==='boolean'&&enabled!==(data.value==='on'))apply(command,{field:'gyroEnabled',value:enabled?'on':'off'},'gyroEnabled');}} /></PanelSectionRow>;})()}
      {state.connected&&snapshot?.ready&&menuField(snapshot,'padPersona')?.value==='disabled'&&
        menuField(snapshot,'padPersona')?.supported===true&&!snapshot.virtualController?.locked&&
        <PanelSectionRow><div className="ymcc-controller-feedback" role="status">请先开启虚拟手柄</div></PanelSectionRow>}
      {renderDropdown('gyroPreset','陀螺仪预设')}
      {menuField(snapshot,'gyroEnabled')?.value==='on'&&(
        menuField(snapshot,'gyroPreset')?.value==='steam'
         ?<PanelSectionRow><div className="ymcc-controller-feedback">触发方式和体感输出由 Steam 管理</div></PanelSectionRow>
         :snapshot?.global?.tuning&&<>
          {heading('输入')}
          {gyroControl('motionMode')}
          {snapshot.global.tuning.values.motionMode!=='on'&&gyroControl('motionTrigger')}
          {gyroControl('aimingSightsTrigger')}
          {gyroControl('aimingSightsMultiplier')}
          {gyroControl('motionInput')}
          {gyroControl('velocityMode')}
          {snapshot.global.tuning.values.velocityMode==='velocity'&&gyroControl('velocityScale')}
          {snapshot.global.tuning.values.motionInput==='joystick-steering'&&<>
            {heading('赛车倾斜')}
            {gyroControl('steeringMaxAngle')}
            {gyroControl('steeringPower')}
            {gyroControl('steeringDeadzone')}
          </>}
          {heading('输出')}
          {gyroControl('outputStick')}
          {gyroControl('gyroWeight')}
         </>)}
  </>;
  // A controller panel is never a ready witness or a TDP focus target for Y.
  if(controller)return <div className={"ymcc-controller-panel ymcc-panel-"+panelStyle}>
    {panelCss}
    <PanelSection>
      {visible&&nativeOrder}
      {!state.connected||!snapshot?.ready?profile:controllerFields()}
      {state.notice&&<PanelSectionRow><div role="status" className="ymcc-decky-notice">{state.notice}</div></PanelSectionRow>}
    </PanelSection>
  </div>;
  if(gear){
    const display=visible&&state.connected&&snapshot?.ready&&client.sendControls&&window.crypto?.randomUUID&&DisplaySettings&&
        <DisplaySettings key={snapshot.runId+':'+snapshot.generation} client={client} ui={DFL} host={window}
          Dropdown={AnchoredDropdown} fallbackFocus={fallbackFocus} disabled={actionDisabled||frameDraft!==null}/>;
    const trainer=<PanelSectionRow>{ButtonItem ? <ButtonItem label={smallLabel('修改器')} layout="inline" bottomSeparator="none"
        fieldClassName="ymcc-trainer-field" className="ymcc-trainer-button" childrenContainerWidth="max" highlightOnFocus={false}
        disabled={actionDisabled||!snapshot?.game||!snapshot?.actions?.game||!snapshot?.trainer?.available||snapshot.trainer.pending===true}
        onClick={()=>{if(snapshot?.game&&snapshot?.actions?.game&&snapshot?.trainer?.available&&!snapshot.trainer.pending)apply('game.setField',{field:'trainer',value:'open'});}}>
        {snapshot?.trainer?.pending?'启动中…':'打开修改器'}
      </ButtonItem> : <div className="ymcc-decky-unavailable">修改器</div>}</PanelSectionRow>;
    const lossless=<DFL.DialogButton className="gear-heading"
      disabled={actionDisabled||!snapshot?.game||!snapshot.actions?.game||!losslessData?.supported}
      aria-label={losslessToggleLabel(losslessNext)}
      onClick={()=>{if(snapshot?.game&&snapshot.actions?.game&&losslessData?.supported)
        apply('game.setField',{field:'losslessScaling',value:losslessNext},'losslessScaling')}}>
      <span className="gear-line"><span aria-hidden="true" style={{width:7,height:7,borderRadius:'50%',background:!losslessProgram?.known?'#d6a34c':losslessProgram.running?'#4cc38a':'#c4c4c4'}}/>
        <span title={losslessProgramLabel(losslessProgram)}>小黄鸭插帧</span>
        <span className="gear-action">{state.busy?'处理中…':losslessNext==='off'?'关闭':'启用'}</span>
      </span>
    </DFL.DialogButton>;
    const notice=<><PanelSectionRow><div role="status" className="ymcc-decky-notice" style={{minHeight:24,boxSizing:'border-box'}}>{state.notice&&state.notice!==snapshot?.notice?state.notice:'\u00a0'}</div></PanelSectionRow>
      {!!snapshot?.trainer?.notice&&<PanelSectionRow><div role="status" className="ymcc-decky-notice">{snapshot.trainer.notice}</div></PanelSectionRow>}</>;
    return <>{panelCss}
      {state.connected&&snapshot?.ready?<MenuPage key={JSON.stringify([snapshot.runId,snapshot.generation,snapshot.game?.identity])}
        host={window} ui={DFL} client={client} kind="quick" identity={snapshot.game?.identity??''}
        Dropdown={AnchoredDropdown} fallbackFocus={fallbackFocus} disabled={actionDisabled}
        slots={{profile,display,trainer,speed:renderDropdown('speedFactor','游戏变速'),lossless,notice}}/>:
        <PanelSection>{profile}{renderDropdown('speedFactor','游戏变速')}{notice}
          <MenuSettings host={window} ui={DFL} client={client}/>
        </PanelSection>}
    </>;
  }
  return <div ref={sidebarRoot} className={"ymcc-decky-sidebar ymcc-panel-"+panelStyle}>
    {panelCss}
    <PanelSection>
      {profile}
      {heading('性能调度')}
      {/* YMCC requires a standalone power-scheme transaction; do not batch it with delayed slider edits. */}
      {snapshot?.performance ? <PerformanceControls fallbackFocus={fallbackFocus} menus={performanceMenus} entryElementRef={tdpEntryElement} entryNavRef={tdpEntryNav} begin={()=>{if(!ownsSliderSource())return;if(ownsPerformanceInteraction())performanceChoice.begin();}} end={()=>{if(!ownsSliderSource())return;if(ownsPerformanceInteraction())performanceChoice.end();}} view={snapshot.performance} disabled={disabled||!snapshot.actions?.performance} draft={performancePending?.patch??{}} status={performancePending?.phase==='confirming'?'等待状态确认…':performancePending?.phase==='applying'?'正在应用…':performancePending?'松开后 2 秒应用':''} change={(field,value)=>{if(!ownsSliderSource())return;if(ownsPerformanceInteraction()&&!disabled&&snapshot){fanChoice.cancel();if(field==='powerScheme'){if(performanceChoice.hasWork())return;void client.mutate('performance.setControls',{patch:{powerScheme:value}},snapshot).catch(()=>{});}else performanceChoice.choose(field,value,snapshot);}}}/> : unavailable('性能调度待读取')}
      
      {heading('画面与散热')}
      {frameSetting && side && <PanelSectionRow><SliderField className="ymcc-decky-slider" label={<span className="ymcc-performance-label"><span>{frameLabel}</span><span>{frameSetting.fps===0?'不锁帧':`${frameDraft??frameSetting.fps} FPS`}</span></span>}
        layout="below" bottomSeparator="none" value={frameDraft??frameSetting.fps} min={frameSetting.fps===0?0:15} max={frameSetting.ceiling||15} step={1}
        validValues="steps" minimumDpadGranularity={1} notchCount={Math.min(5,(frameSetting.ceiling||15)-14)} notchTicksVisible={true} showValue={false} editableValue={false} disabled={frameBlocked||frameSetting.fps===0}
        onChangeStart={()=>{if(ownsPerformanceInteraction()&&!frameBlocked&&snapshot)frameStart.current=structuredClone(snapshot);}}
        onChange={(value:number)=>{const next=normalizeSliderValue(value,15,frameSetting.ceiling,1);if(ownsPerformanceInteraction()&&!frameBlocked&&frameSetting.fps!==0&&next!==null){frameStart.current??=structuredClone(snapshot!);setFrameDraft(next);}}}
        onChangeComplete={(value:number)=>{
          if(!ownsPerformanceInteraction())return;
          const current=client.snapshot(),expected=frameStart.current;frameStart.current=null;setFrameDraft(null);
          const next=value===frameSetting.fps ? value : normalizeSliderValue(value,15,frameSetting.ceiling,1),latest=current.snapshot;
          if(!ownsPerformanceInteraction()||frameBlocked||current.busy||!current.connected||!latest?.ready||!latest.actions?.frames||!sameFrameSource(expected,latest)||frameSetting.fps===0||next===null)return;
          performanceChoice.cancel();fanChoice.cancel();
          void client.mutate('frame.setField',{field:side+'Fps',value:String(next)},latest).catch(()=>{});
        }}/></PanelSectionRow>}
      {frameSetting && side && renderDropdown(side+'Ceiling','锁帧上限')}
      {(!frameSetting||!side)&&unavailable('锁帧状态待读取')}
      <PanelSectionRow><div className="ymcc-control-gap" /></PanelSectionRow>
      <PanelSectionRow><div className="ymcc-fan-control">
        <SliderField className="ymcc-decky-slider" label={smallLabel('风扇控制')} layout="below" bottomSeparator="none"
          value={Math.max(0,FAN_CHOICES.findIndex(o=>o.data===(fanPending?.value??(snapshot?.fan.enabled?snapshot.fan.preset:'off'))))}
          min={0} max={3} step={1} validValues="steps" minimumDpadGranularity={1} notchCount={4} notchTicksVisible={true} showValue={false} editableValue={false}
          disabled={fanDisabled}
          onChangeStart={()=>{if(ownsPerformanceInteraction()&&!fanDisabled)fanChoice.begin();}} onChangeComplete={()=>{if(ownsPerformanceInteraction())fanChoice.end();}}
          onChange={(raw:number)=>{const value=normalizeSliderValue(raw,0,3,1);if(ownsPerformanceInteraction()&&value!==null&&!fanDisabled&&snapshot&&Number.isSafeInteger(value)&&value>=0&&value<4){performanceChoice.cancel();fanChoice.choose(FAN_CHOICES[value].data,snapshot);}}}/>
        <div className="ymcc-fan-labels">{FAN_CHOICES.map(o=><span key={o.data} data-selected={o.data===(fanPending?.value??(snapshot?.fan.enabled?snapshot.fan.preset:'off'))}>{o.label}</span>)}</div>
        {!fanPending&&snapshot?.fan.pending&&<div role="status" className="ymcc-decky-notice">等待 YMCC 风扇真实信号</div>}
      </div></PanelSectionRow>
      {!placement?.controllerActive&&controllerFields()}
      {heading('屏幕触控')}
      {snapshot?.touchpads && Object.entries(touchpadLabels).map(([field,label])=>{
        const layout=snapshot.touchpads!.fields.layout?.value;
        const standalone=snapshot.touchpads!.fields.standaloneSpecialMode;
        if(field==='specialMask'&&standalone||field==='standaloneSpecialMode'&&!standalone)return null;
        if(field==='singleMode'&&layout!=='single')return null;
        return renderDropdown('touchpad.'+field,label);
      })}

      <PanelSectionRow><div role="status" className="ymcc-decky-notice" style={{minHeight:24,boxSizing:'border-box'}}>{state.notice&&state.notice!==snapshot?.notice?state.notice:'\u00a0'}</div></PanelSectionRow>
    </PanelSection>
  </div>;
}
// Steam can reload its shared page before Loader calls onDismount. Remove only our
// own tab/array receipts and connection while the old context is still alive.
const pagehideListener=()=>dismount('plugin-pagehide');
function dismount(source:'plugin-disposed'|'plugin-pagehide'|'plugin-initialization-failed'='plugin-disposed') {
  if (dismounted) return;
  dismounted = true;
  // Independent owners must all release, even when a stale Steam surface fails.
  // Fixed stage names give one bounded diagnostic per failure, without raw errors.
  const cleanup=(stage:string,release:()=>void)=>{try{release();}catch{try{window.console?.warn?.('[YMCC:Decky] cleanup-failed:'+stage);}catch{}}};
  cleanup('bootstrap-wait',()=>stopBootstrapWait?.());
  cleanup('bootstrap-connection',()=>stopBootstrapConnection?.());
  cleanup('pagehide-listener',()=>window.removeEventListener('pagehide',pagehideListener));
  cleanup('frontend-receipt',()=>{if(window.__YMCC_DECKY_FRONTEND__===frontendReceipt)delete window.__YMCC_DECKY_FRONTEND__;});
  cleanup('bootstrap-listener',()=>window.removeEventListener('ymcc-decky-bootstrap',bootstrapListener));
  cleanup('connection-listener',()=>window.removeEventListener('ymcc-decky-connection-check',qamConnectionListener));
  cleanup('loader-update',()=>disposeLoaderUpdate?.());
  cleanup('wallpaper',()=>disposeWallpaper?.());
  cleanup('monitor-hud',()=>disposeMonitorHud?.());
  cleanup('hud-probe',()=>disposeHudProbe?.());
  committedQamPanels.clear();
  for(const intents of activeContentIntents)cleanup('content-intents',()=>intents.dispose());
  activeContentIntents.clear();
  cleanup('client',()=>client.dispose(source));
  cleanup('placement',()=>placement?.dispose());
}
const frontendReceipt=Object.freeze({buildId:__YMCC_DECKY_BUILD_ID__,active:true,
  get homeMountMissing(){return !dismounted&&mountHealth.missing?.()===true;},
  get connectionReady(){return !dismounted && client.connectionReady(window.__YMCC_DECKY_MIRROR__?.runId);},
  get connectionVerified(){return !dismounted && client.connectionVerified(window.__YMCC_DECKY_MIRROR__?.runId);},
  get connectionChecking(){return !dismounted && client.connectionChecking(window.__YMCC_DECKY_MIRROR__?.runId);},
  get connectionState(){return dismounted?'module-dismounted':client.connectionDiagnostic(window.__YMCC_DECKY_MIRROR__?.runId);},
  get qamReady(){return !dismounted && (!directConsoleInstalled || (placement?.active===true&&!placement.panelMissing));},
  get qamCommitSerial(){return qamCommitSerial;},
  // Only one currently visible, newly committed root may answer a press.
  // No layout read. A React commit alone cannot prove pixel presentation.
  qamCommitAfter(serial:number){
    if(committedQamPanels.size!==1||!Number.isSafeInteger(serial)||serial<0)return 'unobserved';
    for(const panel of committedQamPanels.values())if(panel.serial>serial)return this.qamPanelState;
    return 'unobserved';
  },
  get qamPanelState(){
    const binding=window.__YMCC_DECKY_MIRROR__;
    if(dismounted||!binding?.runId||binding.revoked===true)return 'unobserved';
    let committed=false;
    for(const panel of committedQamPanels.values())if(panel.runId===binding.runId&&panel.root.isConnected===true){
      if(client.isCurrentQamReadyReceipt(binding,panel.readyReceipt))return 'native-ready-commit';
      committed=true;
    }
    return committed?'committed':'unobserved';
  }});
try {
  if(typeof __YMCC_HUD_PROBE_BUILD__ !== 'undefined' && __YMCC_HUD_PROBE_BUILD__)
    disposeHudProbe=installSteamHudProbe({host:window,react:React,reactDom:typeof SP_REACTDOM==='undefined'?undefined:SP_REACTDOM,ui:DFL,routerHook});
  window.addEventListener('ymcc-decky-bootstrap',bootstrapListener);
  window.addEventListener('ymcc-decky-connection-check',qamConnectionListener);
  startBootstrapReconcile();
  const GamepadIcon=DFL.IconsModule?.Controller??DFL.IconsModule?.GenericGamepad;
  const padIcon=GamepadIcon?<GamepadIcon aria-label="手柄与陀螺仪"/>:
    <svg aria-label="手柄与陀螺仪" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M7 6h10c3 0 4 4 5 11q-1 5-6-2H8q-5 7-6 2C3 10 4 6 7 6ZM5 11h6M8 8v6M15 12h2M17 9h2"/>
    </svg>;
  placement=installConsoleTab(DFL,window,directContent,consoleIcon,React.cloneElement,
    panel=><><Content gear/>{panel}</>,()=>mountHealth.unmounted?.()===true,frontendReceipt,
    panel=><MenuPage host={window} ui={DFL} client={client} kind="monitorMenu" nativePanel={panel}
      Dropdown={AnchoredDropdown} fallbackFocus={fallbackFocus}/>,
    {controller:{icon:padIcon,content:<Content controller/>},
     soundtrack:panel=><MenuPage host={window} ui={DFL} client={client} kind="musicMenu" nativePanel={panel}
       Dropdown={AnchoredDropdown} fallbackFocus={fallbackFocus}/>});
  directConsoleInstalled=placement.active;
  const plugin={alwaysRender:true,name:'野蛮系统控制台',titleView:<></>,content:directConsoleInstalled?null:directContent,
    icon:consoleIcon,onDismount:()=>dismount()};
  window.addEventListener('pagehide',pagehideListener);
  Object.defineProperty(window,'__YMCC_DECKY_FRONTEND__',{value:frontendReceipt,configurable:true});
  // The overlay may have received both official patches first. Check the
  // retained main window on install or a late bootstrap, never by polling.
  mountHealth.reconcileMain=placement.reconcileMain;
  mountHealth.reconcileMain?.();
  window.dispatchEvent(new Event('ymcc-decky-frontend-ready'));
  return plugin;
}catch(error){
  // Loader cannot call onDismount when the factory throws.
  dismount('plugin-initialization-failed');
  throw error;
}
}
