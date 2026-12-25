// Dedicated inert renderer: no App, gamepad, acquisition, or settings imports.
import { presentationText } from './locale/status';
import { invoke, on, isNativeRuntime } from './bridge/ipc';
import { createMonitorNoticeCard, updateMonitorNoticeSlider } from './bridge/monitorNoticeCard';
import { createMonitorNoticeState, noticeAppearance } from './bridge/monitorShortcutNotice';
import type { ShortcutActionFeedback } from './bridge/shortcutActionFeedback';
import { createHudLayoutLane } from './bridge/monitorHudLayoutLane';
import { validHudViewport, type HudViewport } from './bridge/monitorOutputViewport';
import { placeNotice, type NoticeRect } from './bridge/monitorNoticePlacement';
import './styles/tokens.css';
import './styles/monitorHudOutput.css';
const args=new URLSearchParams(location.search),hudId=Number(args.get('hudId')),nonce=args.get('nonce')??'';
const trusted=isNativeRuntime&&Number.isSafeInteger(hudId)&&hudId>0&&/^[a-zA-Z0-9-]{16,80}$/.test(nonce);
const root=document.getElementById('notice')!,identity={hudId,nonce};
let disposed=false,seq=0,viewport:HudViewport|undefined,occupied:NoticeRect[]=[],raf=0;
let appearance=noticeAppearance(null), sliderUpdatedInPlace=false;
const state=createMonitorNoticeState({now:Date.now,setTimer:(fn,ms)=>setTimeout(fn,ms),clearTimer:id=>clearTimeout(id as ReturnType<typeof setTimeout>),changed:receipt=>{
 const en=document.documentElement.lang==='ja'?'ja':document.documentElement.lang==='en';
 const value=receipt&&en ? {...receipt,title:presentationText(receipt.title,en),message:presentationText(receipt.message,en),
   ...(receipt.value ? {value:{...receipt.value,text:presentationText(receipt.value.text,en)}} : {})} : receipt;
 const existing=root.firstElementChild as HTMLElement|null;
 sliderUpdatedInPlace=!!(value&&existing&&updateMonitorNoticeSlider(existing,value));
 if(sliderUpdatedInPlace)return;
 if(value)root.replaceChildren(createMonitorNoticeCard(value,appearance.opacity));
 else{root.replaceChildren();root.style.visibility='hidden';}
}});
const close=()=>{if(trusted)void invoke('desktopHud.close',identity,{timeoutMs:2000}).catch(()=>{});};
const lane=createHudLayoutLane({sequence:()=>seq,send:layout=>invoke<boolean>('desktopHud.layout',{...identity,...layout},{timeoutMs:2000}),failure:()=>{state.clear();close();}});
function schedule(){if(disposed||raf)return;raf=requestAnimationFrame(()=>{raf=0;state.check();if(!viewport)return;const node=root.firstElementChild as HTMLElement|null;if(!node)return;const width=node.offsetWidth,height=node.offsetHeight,a=viewport.workArea??{left:0,top:0,width:viewport.width,height:viewport.height};const p=placeNotice({width:a.width,height:a.height},{width,height},occupied.map(r=>({...r,x:r.x-a.left,y:r.y-a.top})),node.hasAttribute('data-mouse-mode-notice')?{x:a.width-width-20,y:a.height-height-16}:{x:(a.width-width)/2,y:a.height*.8-height/2});root.style.visibility=p?'visible':'hidden';if(p){root.style.left=a.left+p.x+'px';root.style.top=a.top+p.y+'px';}lane.request({width,height,position:1});});}
function acceptViewport(raw:unknown){if(!validHudViewport(raw))return;viewport=raw;lane.invalidate();schedule();}
const offViewport=on<HudViewport&{id:number}>('desktopHud.viewport',value=>{if(value.id===hudId)acceptViewport(value);});
const offHide=on('monitorNotice.hide',()=>state.clear());
interface NoticeFrame {lang?:string;type:string;protocol:number;hudId:number;nonce:string;seq:number;expiresAt:number;feedback:ShortcutActionFeedback;appearance:unknown;occupied?:NoticeRect[];reuseLayout?:boolean;}
const offFrame=on<NoticeFrame>('monitorNotice.frame',raw=>{
 if(!trusted||disposed||raw?.type!=='monitor-notice'||raw.protocol!==1||raw.hudId!==hudId||raw.nonce!==nonce||!Number.isSafeInteger(raw.seq)||raw.seq<=seq||raw.expiresAt!==raw.feedback?.expiresAtUnixMs)return;
 document.documentElement.lang=raw.lang==='ja'?'ja':raw.lang==='en'?'en':'zh-CN';
 appearance=noticeAppearance(raw.appearance);document.documentElement.dataset.theme=appearance.theme;
 (root.firstElementChild as HTMLElement|null)?.style.setProperty('--notice-opacity',String(appearance.opacity));
 occupied=Array.isArray(raw.occupied)?raw.occupied.slice(0,8).filter((r:NoticeRect)=>r&&[r.x,r.y,r.width,r.height].every(Number.isFinite)&&r.width>0&&r.height>0):[];
 sliderUpdatedInPlace=false;
 if(state.accept(raw.feedback)||state.inspect().current?.id===raw.feedback?.id){
  seq=raw.seq;
  // ResizeObserver and desktopHud.viewport still handle real geometry changes.
  if(!sliderUpdatedInPlace||raw.reuseLayout!==true){
   lane.invalidate();
   schedule();
  }
 }
});
const observer=new ResizeObserver(schedule);observer.observe(root);
const visibility=()=>{state.check();schedule();};document.addEventListener('visibilitychange',visibility);
function dispose(){if(disposed)return;disposed=true;if(raf)cancelAnimationFrame(raf);raf=0;offFrame();offViewport();offHide();observer.disconnect();document.removeEventListener('visibilitychange',visibility);lane.dispose();state.dispose();}
window.addEventListener('pagehide',dispose,{once:true});
root.style.position='absolute';root.style.visibility='hidden';root.style.pointerEvents='none';
if(trusted)void invoke<HudViewport&{id:number}>('desktopHud.ready',identity,{timeoutMs:5000}).then(value=>{if(value.id!==hudId)throw Error('Invalid notice viewport');acceptViewport(value);}).catch(close);
