// Acceptance-only hooks expose the actual native state adapter and visual renderers.
import {acceptMouseModeState as acceptMouse,mouseModeState as mouseState} from '@/bridge/mouseModeState';
import {mountMonitorHud as mountMouseHud} from '@/bridge/monitorHudRenderer';
import {normalizeMonitorOutput as mouseHudPreferences} from '@/bridge/monitorHudModel';
let acceptanceHud:ReturnType<typeof mountMouseHud>|null=null;
let acceptancePreferences=mouseHudPreferences({ymccTemplate:'B'});
const acceptanceData={source:'fixture' as const,stale:false,values:{fps:60,cpuPower:18.2,cpuTemp:65},coreUsage:[],coreClocks:[],frameTimes:[]};
(window as any).__mouseProduction={
 accept(value:any){acceptMouse(value);window.dispatchEvent(new CustomEvent('gp:mouse-mode',{detail:value}));},
 observeOnly(value:any){acceptMouse(value);},
 state(){return mouseState.value;},
 hud(){const host=document.createElement('div');host.id='mouse-acceptance-hud';Object.assign(host.style,{position:'fixed',inset:'0',background:'#102737',width:innerWidth+'px',height:innerHeight+'px',zIndex:'999999'});document.body.append(host);const p=acceptancePreferences;acceptanceHud=mountMouseHud(host,{preferences:p,viewport:{width:innerWidth,height:innerHeight,workArea:{left:0,top:0,width:innerWidth,height:innerHeight-42}},data:acceptanceData});},
};
import {createMonitorNoticeCard} from '@/bridge/monitorNoticeCard';
(window as any).__mouseProduction.notice=(feedback:any)=>{const n=createMonitorNoticeCard(feedback,.9);Object.assign(n.style,{position:'fixed',left:'24px',top:'200px',zIndex:'1000000'});document.body.append(n);};
window.addEventListener('gp:mouse-mode',(event:any)=>acceptMouse(event.detail));
