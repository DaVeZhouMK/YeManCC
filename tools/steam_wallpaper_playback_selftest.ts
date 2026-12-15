import {strict as assert} from 'node:assert';
import {WallpaperPlayers} from '../decky-plugin/src/wallpaperPlayers';
import {WallpaperForeground} from '../decky-plugin/src/wallpaperForeground';
import {randomGameMediaRange,applyGameMediaRange,effectiveGameMediaRange,DEFAULT_GAME_MEDIA_PLAYBACK} from '../src/bridge/gameMediaPlayback';
let checks=0;const check=(ok:any,label:string)=>{checks++;assert.ok(ok,label)};
function checkResumedDocumentFocus(){
 for(const mode of ['resume','persisted','untrusted','hidden','unfocused','initial-pageshow'] as const){
  const view:any=new EventTarget(),doc:any=new EventTarget();let focused=true,forced=0;
  view.closed=false;view.setTimeout=()=>{throw Error('resume must not schedule a focus poll');};
  doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
  const gate=new WallpaperForeground(doc);gate.confirmNative(true);
  gate.subscribe(force=>{if(force&&gate.localAllowed())++forced;});
  try{
   focused=false;view.dispatchEvent(new Event('blur'));
   if(mode!=='initial-pageshow')doc.dispatchEvent(new Event('freeze'));
   focused=mode!=='unfocused';if(mode==='hidden')doc.visibilityState='hidden';
   const pageshow=mode==='persisted'||mode==='initial-pageshow';
   const event=new Event(pageshow?'pageshow':'resume');
   Object.defineProperties(event,{isTrusted:{value:mode!=='untrusted'},persisted:{value:mode==='persisted'}});
   (pageshow?view:doc).dispatchEvent(event);
   const restores=mode==='resume'||mode==='persisted';
   check(forced===(restores?1:0)&&gate.localAllowed()===restores,'trusted return requests fresh proof without a hint or focus edge: '+mode);
   check(!gate.nativeAdmitted&&!gate.allowed(),'page return alone cannot authorize playback: '+mode);
   if(restores){gate.confirmNative(true);check(gate.allowed(),'current native foreground admits the returned document: '+mode);}
  }finally{gate.stop();}
 }
}
checkResumedDocumentFocus();
const repeatedResumeCases=['resume-first','pageshow-first','focus-late'] as const;
for(const mode of repeatedResumeCases){
 const view:any=new EventTarget(),doc:any=new EventTarget();let focused=true,requests=0;
 view.closed=false;view.setTimeout=()=>{throw Error('document return without a hint must not schedule a timer');};
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);gate.confirmNative(true);
 // Model the route's same-card deduplication: a forced event requests fresh
 // proof, as does the first visible observation after visibility was withdrawn.
 let visible=gate.localAllowed();
 gate.subscribe(force=>{const next=gate.localAllowed();if(next&&(force||next!==visible))++requests;visible=next;});
 const dispatch=(type:'resume'|'pagehide'|'pageshow')=>{
  const event=new Event(type);Object.defineProperties(event,{isTrusted:{value:true},persisted:{value:type!=='resume'}});
  (type==='resume'?doc:view).dispatchEvent(event);
 };
 const first=mode==='pageshow-first'?'pageshow':'resume',second=first==='resume'?'pageshow':'resume';
 try{
  dispatch('pagehide');check(!gate.allowed(),'persisted pagehide revokes native playback: '+mode);
  if(mode==='focus-late')focused=false;
  dispatch(first);
  check(requests===Number(mode!=='focus-late')&&!gate.allowed(),'first return still needs current native proof: '+mode);
  focused=true;dispatch(second);
  check(requests===1&&!gate.allowed(),'one recovery request across both return events, including late focus: '+mode);
  gate.confirmNative(true);check(gate.allowed(),'host proof admits the returned page: '+mode);
  dispatch(first);dispatch(second);
  check(requests===1&&gate.allowed(),'repeat return preserves current host proof: '+mode);
  doc.dispatchEvent(new Event('freeze'));
  check(!gate.allowed(),'the next real freeze still revokes native playback: '+mode);
  dispatch(first);check(requests===2&&!gate.allowed(),'a new freeze owns a new recovery request: '+mode);
  gate.confirmNative(true);dispatch(second);
  check(requests===2&&gate.allowed(),'later companion event keeps the new native proof: '+mode);
 }finally{gate.stop();}
}
for(const [first,second] of [['resume','pageshow'],['pageshow','resume'],['resume','visibilitychange'],['pageshow','visibilitychange']]){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=false,requests=0,id=0;
 view.closed=false;view.setTimeout=(run:()=>void)=>{timers.set(++id,run);return id;};
 view.clearTimeout=(key:number)=>timers.delete(key);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 gate.subscribe(force=>{if(force&&gate.localAllowed())requests++;});
 const send=(type:string)=>{
  const event=new Event(type);
  Object.defineProperties(event,{isTrusted:{value:true},persisted:{value:true}});
  (type==='resume'||type==='visibilitychange'?doc:view).dispatchEvent(event);
 };
 try{
  send('pagehide');gate.recheckFromNativeHint(()=>{});send(first);
  const stale=timers.get(id);
  check(!!stale&&requests===0&&!gate.allowed(),'first thaw keeps waiting for local focus: '+first);
  focused=true;send(second);
  check(requests===1&&timers.size===0&&!gate.allowed(),'companion event consumes a focused hint immediately: '+first+' -> '+second);
  gate.confirmNative(true);stale?.();
  check(requests===1&&gate.allowed()&&id===1,'no duplicate request after the old timer: '+first);
 }finally{gate.stop();}
}
const delayedBlurCases=['hidden-blur','frozen-blur','visible-blur'] as const;
for(const mode of delayedBlurCases){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 const receipts:(string|null)[]=[];let focused=true,forced=0,nextId=0;
 view.closed=false;view.setTimeout=(run:()=>void)=>{timers.set(++nextId,run);return nextId;};view.clearTimeout=(key:number)=>timers.delete(key);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);gate.confirmNative(true);
 gate.subscribe(force=>{if(force&&gate.localAllowed())++forced;});
 try{
  if(mode==='hidden-blur'){doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));}
  else if(mode==='frozen-blur')doc.dispatchEvent(new Event('freeze'));
  else focused=false;
  gate.recheckFromNativeHint(veto=>receipts.push(veto));
  const stale=[...timers.values()][0];
  check(timers.size===(mode==='visible-blur'?1:0),'a parked hint schedules nothing behind the cover: '+mode);
  if(mode!=='visible-blur'){
   const count=receipts.length;
   for(let i=0;i<20;i++)view.dispatchEvent(new Event('focus'));
   check(receipts.length===count&&timers.size===0&&!gate.allowed(),
    'parked focus cannot repeat receipts: '+mode+' extra='+ (receipts.length-count));
  }
  focused=true; // CEF may still advertise old focus when dispatching blur.
  view.dispatchEvent(new Event('blur'));
  check(!gate.allowed()&&forced===0&&timers.size===0,'blur does not admit playback or start a timer: '+mode);
  if(mode==='visible-blur'){
   stale?.();check(forced===0&&timers.size===0&&!gate.allowed(),'a visible blur still discards an obsolete native hint');
   continue;
  }
  focused=false;doc.visibilityState='visible';
  const event=new Event(mode==='hidden-blur'?'visibilitychange':'resume');Object.defineProperty(event,'isTrusted',{value:true});doc.dispatchEvent(event);
  check(timers.size===1&&forced===0&&!gate.allowed(),'delayed covered blur must keep one hint for focus settlement: '+mode);
  focused=true;
  const [id,run]=[...timers.entries()][0];timers.delete(id);run();
  check(forced===1&&receipts.filter(veto=>veto===null).length===1&&timers.size===0&&!gate.allowed(),'settled focus requests fresh native proof exactly once: '+mode);
  gate.confirmNative(true);check(gate.allowed(),'only fresh native proof admits the restored document: '+mode);
 }finally{gate.stop();}
}
if(process.argv.includes('--foreground-resume')){
 assert.deepEqual(process.argv.slice(2),['--foreground-resume']);
 console.log(JSON.stringify({ok:true,canonicalId:'plugins.wallpaper-background',selection:'foreground-resume',checks,cases:['resume','persisted','untrusted','hidden','unfocused','initial-pageshow',...repeatedResumeCases,...delayedBlurCases]}));
 process.exit(0);
}
const screensaverHintCases=['hint-during','hint-before','hidden-return','off','no-hint','stopped','focusin-while-covered'] as const;
function checkScreensaverForegroundHint(){
 for(const mode of screensaverHintCases){
  const view:any=new EventTarget(),doc:any=new EventTarget(),root:any={};
  let focused=true,forced=0,nextId=0,notify:(()=>void)|undefined;
  const timers=new Map<number,()=>void>(),receipts:(string|null)[]=[];
  view.closed=false;view.setTimeout=(run:()=>void)=>{timers.set(++nextId,run);return nextId;};view.clearTimeout=(key:number)=>timers.delete(key);
  view.MutationObserver=class{constructor(run:()=>void){notify=run;}observe(){}disconnect(){notify=undefined;}};
  doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;root.ownerDocument=doc;root.firstElementChild=null;
  const gate=new WallpaperForeground(doc);gate.bindNavigation({closest:()=>root} as unknown as Element);gate.confirmNative(true);
  gate.subscribe(force=>{if(force&&gate.localAllowed())++forced;});
  const hint=()=>gate.recheckFromNativeHint(veto=>receipts.push(veto));
  const cover=(id:string|null)=>{root.firstElementChild=id===null?null:{id,hasAttribute:()=>true,nextElementSibling:null};notify?.();};
  try{
   focused=false;view.dispatchEvent(new Event('blur'));
   if(mode==='hint-before')hint();
   const late=[...timers.values()][0];
   cover('ScreensaverPopup');
   if(mode!=='hint-before'&&mode!=='no-hint')hint();
   for(let i=0;i<20&&mode!=='no-hint';i++)hint();
   view.dispatchEvent(new Event('blur'));cover('ScreensaverBrowser');
   check(gate.localVeto()==='screensaver'&&!gate.nativeAdmitted&&timers.size===0&&forced===0,'screensaver retains no timer or playback admission: '+mode);
   if(mode==='off')gate.cancelForegroundRecheck();
   if(mode==='stopped')gate.stop();
   if(mode==='hidden-return'){doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));}
   focused=true;late?.();
   if(mode==='focusin-while-covered')gate.revalidateFocus({isTrusted:true} as Event);
   check(forced===0&&!gate.allowed(),'stale callback cannot start behind a screensaver: '+mode);
   cover(null);
   if(mode==='no-hint'){
    check(gate.localAllowed()&&!gate.nativeAdmitted,'silent saver return restores local focus only');
    gate.confirmNative(true);
    check(gate.allowed(),'silent saver return accepts fresh native proof');
    gate.confirmNative(false);
   }
   if(mode==='hidden-return'){
    check(forced===0&&timers.size===0&&!gate.allowed(),'dismissal while hidden cannot start wallpaper');
    doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));
   }
   const recovers=mode==='hint-during'||mode==='hint-before'||mode==='hidden-return'||mode==='focusin-while-covered';
   check(forced===(recovers?1:0)&&receipts.filter(veto=>veto===null).length===(recovers?1:0)&&timers.size===0&&!gate.allowed(),'parked hint requests fresh native foreground once after screensaver: '+mode);
   if(recovers){gate.confirmNative(true);check(gate.allowed(),'current proof admits the visible document after screensaver: '+mode);}
  }finally{gate.stop();}
 }
}
checkScreensaverForegroundHint();
for(const next of [49,50]){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=false,id=0,restored=0;
 view.closed=false;view.setTimeout=(fn:()=>void)=>{timers.set(++id,fn);return id;};view.clearTimeout=(key:number)=>timers.delete(key);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 const receive=(veto:string|null)=>{if(!veto)++restored;};
 try{
  gate.recheckFromNativeHint(receive,49);
  for(let i=0;i<2;i++){const fn=timers.get(id)!;timers.delete(id);fn();}
  const stale=timers.get(id)!;
  doc.dispatchEvent(new Event('freeze'));
  gate.recheckFromNativeHint(receive,next);
  stale();check(!timers.size&&!restored,'frozen page never schedules a focus check');
  doc.dispatchEvent(new Event('resume'));
  check(timers.size===Number(next!==49),'only a new notification restarts settlement after freeze cancelled the final delay: '+next);
  focused=true;view.dispatchEvent(new Event('focus'));
  check(restored===1&&!timers.size&&!gate.nativeAdmitted,'focus after freeze requires fresh native proof');
 }finally{gate.stop();}
}
for(const mode of ['visibility','freeze']){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=false,next=0,restored=0;
 view.closed=false;view.setTimeout=(fn:()=>void)=>{timers.set(++next,fn);return next;};view.clearTimeout=(id:number)=>timers.delete(id);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 try{
  gate.recheckFromNativeHint(veto=>{if(!veto)++restored;},49);
  for(let i=0;i<32;i++){
   doc.visibilityState='hidden';doc.dispatchEvent(new Event(mode==='freeze'?'freeze':'visibilitychange'));
   check(!timers.size&&!gate.allowed(),mode+' withdrawal cancels the pending check');
   doc.visibilityState='visible';doc.dispatchEvent(new Event(mode==='freeze'?'resume':'visibilitychange'));
  }
  check(next===3&&!timers.size,mode+' churn stays within three delays, observed '+next);
  focused=true;gate.recheckAfterMenuOpen();
  check(restored===1&&!gate.nativeAdmitted,mode+' late menu can still ask for current focus');
 }finally{gate.stop();}
}
for(const during of ['publish','receipt']){
 const view:any=new EventTarget(),doc:any=new EventTarget();
 let focused=true,scheduled=0,received=0;
 view.closed=false;view.setTimeout=()=>++scheduled;view.clearTimeout=()=>{};
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 try{
  gate.confirmNative(true);
  const off=gate.subscribe(()=>{if(during==='publish')off();});
  focused=false;
  gate.recheckFromNativeHint(()=>{++received;if(during==='receipt')off();},55);
  check(!scheduled&&!gate.nativeAdmitted,'no timer after synchronous last unmount during '+during);
  const before=received;focused=true;gate.resumeOnMount();
  check(received===before+1&&!gate.nativeAdmitted,'remount consumes pending hint once after '+during);
 }finally{gate.stop();}
}
{
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let next=0,focused=false,received=0;
 view.closed=false;view.setTimeout=(fn:()=>void)=>{timers.set(++next,fn);return next;};view.clearTimeout=(id:number)=>timers.delete(id);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 try{
  const first=gate.subscribe(()=>{}),second=gate.subscribe(()=>{});
  gate.recheckFromNativeHint(()=>++received,53);
  const stale=timers.get(1)!;
  first();check(timers.size===1,'another mounted surface still needs the current focus check');
  second();check(timers.size===0,'last unmount pauses pending settlement');
  stale();check(received===1&&!timers.size,'late timer cannot emit after unmount');
  focused=true;gate.resumeOnMount();
  check(received===2&&!gate.nativeAdmitted&&!timers.size,'remount observes current focus without granting native admission');
  focused=false;
  const initial=next;
  gate.recheckFromNativeHint(()=>++received,54);
  for(let i=0;i<32;i++){
   const detach=gate.subscribe(()=>{});
   gate.resumeOnMount();detach();
  }
  check(next-initial===3&&!timers.size,'repeated remounts cannot renew the same three focus timers');
  focused=true;const before=received;gate.resumeOnMount();
  check(received===before+1&&!gate.nativeAdmitted,'late focus on mount still requests current admission');
 }finally{gate.stop();}
}
{
 const view:any=new EventTarget(),doc:any=new EventTarget(),receipts:Array<string|null>=[];
 let focused=false,timers=0;
 view.closed=false;view.setTimeout=()=>++timers;view.clearTimeout=()=>{};
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 try{
  gate.parkUntilMount(veto=>receipts.push(veto),49);
  doc.dispatchEvent(new Event('visibilitychange'));view.dispatchEvent(new Event('focus'));
  focused=true;gate.recheckAfterMenuOpen();gate.confirmNative(true);
  check(!timers&&!receipts.length&&!gate.allowed(),'unmounted document keeps the hint dormant across visibility, focus and menu events');
  gate.resumeOnMount();gate.resumeOnMount();
  check(!timers&&receipts.length===1&&receipts[0]===null&&!gate.allowed(),'mount consumes one parked hint without granting playback');
  gate.confirmNative(true);check(gate.allowed(),'fresh native admission restores mounted document');
  gate.parkUntilMount(veto=>receipts.push(veto),50);
  gate.cancelForegroundRecheck();gate.resumeOnMount();
  check(receipts.length===1&&!gate.nativeAdmitted&&!timers,'OFF or disconnect discards the parked hint');
  gate.parkUntilMount(veto=>receipts.push(veto),51);
  gate.parkUntilMount(veto=>receipts.push(veto===null?'latest':veto),52);
  view.dispatchEvent(new Event('blur'));
  gate.resumeOnMount();
  check(receipts.at(-1)==='latest'&&receipts.length===2&&!timers&&!gate.allowed(),'late blur while detached retains only the latest hint for remount');
 }finally{gate.stop();}
}
{
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=true,forced=0,nextId=0;
 const receipts:Array<string|null>=[];
 view.closed=false;view.setTimeout=(run:()=>void)=>{timers.set(++nextId,run);return nextId;};view.clearTimeout=(id:number)=>timers.delete(id);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 gate.subscribe(force=>{if(force)++forced;});
 try{
  // CEF can update hasFocus before delivering an element focusin, without any Window edge.
  focused=false;gate.recheckFromNativeHint(veto=>receipts.push(veto));
  const stale=[...timers.values()][0];
  check(receipts[0]==='document-unfocused'&&timers.size===1&&!gate.allowed(),'late focusin starts with a single waiting foreground hint');
  gate.confirmNative(true);
  check(timers.size===1&&!gate.nativeAdmitted,'an early host confirmation cannot consume the pending hint or admit an unfocused document');
  focused=true;gate.revalidateFocus(new Event('focusin'));
  check(timers.size===1&&forced===0,'synthetic focus cannot consume the foreground hint');
  gate.confirmNative(true);
  check(timers.size===1&&!gate.nativeAdmitted,'a queued host confirmation cannot consume a return hint even if focus has just settled');
  gate.revalidateFocus({isTrusted:true} as Event);
  check(timers.size===0&&forced===1&&receipts.at(-1)===null&&gate.localAllowed()&&!gate.allowed(),'trusted focusin consumes the waiting hint without granting native admission');
  stale?.();for(let i=0;i<50;i++)gate.revalidateFocus({isTrusted:true} as Event);
  check(forced===1&&timers.size===0&&nextId===1&&receipts.filter(veto=>veto===null).length===1,'stale timer and repeated focusin cannot reissue or schedule another hint');
  gate.confirmNative(true);check(gate.allowed(),'only the host can admit the restored page');
 }finally{gate.stop();}
}
const lateFocusCases=['trusted','cancelled','stopped'] as const;
for(const mode of lateFocusCases){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=true,forced=0,nextId=0;
 const receipts:Array<string|null>=[];
 view.closed=false;view.setTimeout=(run:()=>void)=>{timers.set(++nextId,run);return nextId;};view.clearTimeout=(id:number)=>timers.delete(id);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 gate.subscribe(force=>{if(force)++forced;});
 try{
  // The CEF document can lose and regain focus without a window blur/focus pair.
  focused=false;gate.recheckFromNativeHint(veto=>receipts.push(veto));
  for(let i=0;i<3;i++){
   const run=timers.get(nextId);assert.ok(run);timers.delete(nextId);run();
  }
  check(nextId===3&&timers.size===0&&forced===0&&receipts.length===4,'focus settlement stops polling after three timers: '+mode);
  let repaints=0;
  const off=gate.subscribe(()=>{++repaints;});
  for(let i=0;i<20;i++)view.dispatchEvent(new Event('focus'));
  off();
  check(repaints===0&&receipts.length===4&&nextId===3&&!gate.allowed(),
   'unconfirmed window focus after settlement must stay idle: callbacks='+repaints);
  if(mode==='cancelled')gate.cancelForegroundRecheck();
  if(mode==='stopped')gate.stop();
  gate.revalidateFocus({isTrusted:true} as Event);
  focused=true;gate.revalidateFocus(new Event('focusin'));
  check(forced===0&&!gate.allowed(),'unfocused or synthetic event cannot consume expired focus settlement: '+mode);
  for(let i=0;i<30;i++)gate.revalidateFocus({isTrusted:true} as Event);
  const recovers=mode==='trusted';
  check(forced===Number(recovers)&&receipts.filter(veto=>veto===null).length===Number(recovers)&&nextId===3&&timers.size===0&&!gate.allowed(),
   'late trusted focus requests fresh native proof once without polling: '+mode);
  if(recovers){gate.confirmNative(true);check(gate.allowed(),'late trusted focus still needs host approval');}
 }finally{gate.stop();}
}
for(const edge of ['settling','parked','exhausted']){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=false,id=0;
 const receipts:number[]=[];
 view.closed=false;view.setTimeout=(run:()=>void)=>{timers.set(++id,run);return id;};
 view.clearTimeout=(key:number)=>timers.delete(key);
 doc.defaultView=view;doc.visibilityState=edge==='parked'?'hidden':'visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 const hint=(revision:number)=>gate.recheckFromNativeHint(veto=>{if(!veto)receipts.push(revision);},revision);
 const fire=()=>{const run=timers.get(id);assert.ok(run);timers.delete(id);run();};
 try{
  hint(18);const initial=id;hint(19);
  check(id===initial,'a new hint must reuse the original timer or parked state');
  if(edge==='exhausted'){
   fire();fire();fire();hint(19);
   check(id===3&&timers.size===0,'redelivering the latest hint cannot restart expired checks');
  }
  focused=true;
  if(edge==='parked'){doc.visibilityState='visible';doc.dispatchEvent(new Event('visibilitychange'));}
  else if(edge==='settling')fire();
  else view.dispatchEvent(new Event('focus'));
  check(receipts.join(',')==='19'&&!gate.allowed(),'later focus must report the latest hint: '+edge+' received '+receipts);
  gate.confirmNative(true);check(gate.allowed(),'host confirmation is still required: '+edge);
 }finally{gate.stop();}
}
for(const next of [18,19,undefined]){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=false,forced=0,id=0;
 view.closed=false;view.setTimeout=(run:()=>void)=>{timers.set(++id,run);return id;};
 view.clearTimeout=(key:number)=>timers.delete(key);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 gate.subscribe(force=>{if(force)++forced;});
 const hint=(revision?:number)=>gate.recheckFromNativeHint(()=>{},revision);
 try{
  hint(18);
  for(let i=0;i<3;i++){const run=timers.get(id);assert.ok(run);timers.delete(id);run();}
  hint(next);
  check(timers.size===Number(next!==18),'only a distinct or legacy hint can restart exhausted settlement: '+next);
  focused=true;hint(next);
  check(forced===1&&timers.size===0&&!gate.allowed(),'a duplicate can observe late focus but cannot grant playback');
  gate.confirmNative(true);check(gate.allowed(),'fresh native proof still restores playback');
 }finally{gate.stop();}
}
for(const next of [18,19,undefined]){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=false,id=0;
 view.closed=false;view.setTimeout=(run:()=>void)=>{timers.set(++id,run);return id;};
 view.clearTimeout=(key:number)=>timers.delete(key);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 try{
  const detach=gate.subscribe(()=>{});
  gate.recheckFromNativeHint(()=>{},18);
  for(let i=0;i<3;i++){const run=timers.get(id);assert.ok(run);timers.delete(id);run();}
  detach();
  gate.parkUntilMount(()=>{},next);
  check(!timers.size,'detached hint waits for mount: '+next);
  gate.resumeOnMount();
  check(timers.size===Number(next!==18),'fresh detached hint can recover after exhausted settlement: '+next);
  focused=true;view.dispatchEvent(new Event('focus'));
  check(!timers.size&&!gate.nativeAdmitted,'remounted focus still needs fresh host proof: '+next);
 }finally{gate.stop();}
}
const renewedHintCases=['parked','settling','still-hidden','still-unfocused','closed','stopped'] as const;
for(const mode of renewedHintCases){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=false,forced=0,nextId=0;
 const first:Array<string|null>=[],second:Array<string|null>=[];
 view.closed=false;view.setTimeout=(run:()=>void)=>{timers.set(++nextId,run);return nextId;};view.clearTimeout=(id:number)=>timers.delete(id);
 const parked=mode==='parked'||mode==='still-hidden';
 doc.defaultView=view;doc.visibilityState=parked?'hidden':'visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 gate.subscribe(force=>{if(force)++forced;});
 try{
  gate.recheckFromNativeHint(veto=>first.push(veto));
  check(first.length===1&&timers.size===Number(!parked),'initial hint parks or starts its original finite timer: '+mode);
  const stale=[...timers.values()][0],initialTimer=nextId;
  if(mode==='stopped')gate.stop();
  if(mode==='closed')view.closed=true;
  if(mode!=='still-hidden')doc.visibilityState='visible';
  focused=mode!=='still-unfocused';
  // Focus/visibility values can settle without a corresponding DOM event.
  gate.recheckFromNativeHint(veto=>second.push(veto));
  const restores=mode==='parked'||mode==='settling';
  check(forced===Number(restores)&&!gate.allowed(),'new native hint must request fresh proof when the document has settled: '+mode);
  check(first.length===1&&second.length===Number(restores)&&(!restores||second[0]===null),'successful request belongs to the triggering hint: '+mode);
  check(nextId===initialTimer&&timers.size===Number(!restores&&!parked&&mode!=='stopped'),'renewed hint does not extend or restart the original timer: '+mode);
  if(restores){
   stale?.();check(forced===1&&timers.size===0,'superseded timer cannot request twice: '+mode);
   gate.confirmNative(true);check(gate.allowed(),'only fresh native proof starts wallpaper: '+mode);
  }
 }finally{gate.stop();}
 check(timers.size===0,'disposal releases renewed-hint timer: '+mode);
}
for(const mode of ['hidden-return','still-hidden','still-unfocused','frozen','settling','no-hint'] as const){
 const view:any=new EventTarget(),doc:any=new EventTarget(),timers=new Map<number,()=>void>();
 let focused=false,requests=0,nextId=0;
 const receipts:Array<string|null>=[];
 view.closed=false;
 view.setTimeout=(run:()=>void)=>{timers.set(++nextId,run);return nextId;};
 view.clearTimeout=(id:number)=>timers.delete(id);
 doc.defaultView=view;
 doc.visibilityState=mode==='settling'?'visible':'hidden';
 doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);
 gate.subscribe(force=>{if(force)++requests;});
 try{
  if(mode==='frozen')doc.dispatchEvent(new Event('freeze'));
  if(mode!=='no-hint')gate.recheckFromNativeHint(veto=>receipts.push(veto));
  const scheduled=nextId;
  if(mode!=='still-hidden')doc.visibilityState='visible';
  focused=mode!=='still-unfocused';
  // CEF can update visibility and focus without emitting either DOM event.
  for(let i=0;i<20;i++)gate.recheckAfterMenuOpen();
  const resumes=mode==='hidden-return';
  check(requests===Number(resumes)&&!gate.allowed(),'menu opening recovers only a visible focused parked hint: '+mode);
  check(nextId===scheduled&&timers.size===Number(mode==='settling'),'menu opening adds no timer or restart: '+mode);
  check(receipts.filter(veto=>veto===null).length===Number(resumes),'parked hint produces one completion receipt: '+mode);
  if(resumes){gate.confirmNative(true);check(gate.allowed(),'menu recovery requires fresh native proof');}
 }finally{gate.stop();}
}
if(process.argv.includes('--foreground-screensaver')){
 assert.deepEqual(process.argv.slice(2),['--foreground-screensaver']);
 console.log(JSON.stringify({ok:true,canonicalId:'plugins.wallpaper-background',selection:'foreground-screensaver',checks,cases:[...screensaverHintCases,'trusted-focusin-before-window-edge',...lateFocusCases.map(mode=>'late-focus-'+mode),...renewedHintCases.map(mode=>'renewed-hint-'+mode)]}));
 process.exit(0);
}
const a=randomGameMediaRange(120,DEFAULT_GAME_MEDIA_PLAYBACK,()=>0),b=randomGameMediaRange(120,DEFAULT_GAME_MEDIA_PLAYBACK,()=>.5),c=randomGameMediaRange(120,DEFAULT_GAME_MEDIA_PLAYBACK,()=>1);
check(a.start===8&&a.end===120&&a.initialStart===8,'whole video after intro is the playable loop');check(b.initialStart===63.5,'random start spans whole video rather than the first30sec');check(c.initialStart===119,'latest point is near actual end, not duration minus30sec');
for(const duration of [5,20,38,39,60,120,327.233333])for(const start of [0,8,15])for(const length of [30,60])for(const seed of [0,.1,.5,.9,1]){const range=randomGameMediaRange(duration,{start,end:start+length},()=>seed);check(range.initialStart>=range.start&&range.initialStart<range.end,'initial frame remains inside full playable media');check(range.end===duration,'segment setting never caps Steam playback');if(duration>start+1)check(range.start===start&&range.initialStart>=start,'intro is excluded both initially and on loop');}
check(randomGameMediaRange(0,DEFAULT_GAME_MEDIA_PLAYBACK).end===0,'unknown duration does not seek invalid media');check(randomGameMediaRange(120,DEFAULT_GAME_MEDIA_PLAYBACK,()=>NaN).initialStart===8,'invalid random falls back after intro');
const fromStart={...DEFAULT_GAME_MEDIA_PLAYBACK,startMode:'from-start'} as const;
const shortDefault=randomGameMediaRange(10.6,DEFAULT_GAME_MEDIA_PLAYBACK,()=>.5);
check(shortDefault.start===0&&shortDefault.end===10.6&&shortDefault.initialStart>0&&shortDefault.initialStart<shortDefault.end,'short default wallpaper loops the full clip without disabling random initial seek');
check(randomGameMediaRange(16,DEFAULT_GAME_MEDIA_PLAYBACK).start===0&&randomGameMediaRange(16.01,DEFAULT_GAME_MEDIA_PLAYBACK).start===8,'default short clip boundary');
check(randomGameMediaRange(10.6,{start:8,end:0}).start===8&&effectiveGameMediaRange(10.6,{start:3,end:38}).start===3,'non-default trims still apply to short clips');
const beginning=randomGameMediaRange(120,fromStart,()=>{throw Error('from-start must not sample random');});
check(beginning.start===0&&beginning.initialStart===0&&beginning.end===120,'Steam from-start starts at zero and loops the whole clip');
const limited=effectiveGameMediaRange(120,fromStart);
check(limited.start===0&&limited.end===30,'YMCC retains the configured segment length from zero');
const explicitRandom=randomGameMediaRange(120,{...fromStart,startMode:'random'},()=>.5);
check(explicitRandom.start===b.start&&explicitRandom.end===b.end&&explicitRandom.initialStart===b.initialStart,'restoring random restores the saved intro and remains equivalent to legacy');
const chosen=randomGameMediaRange(120,DEFAULT_GAME_MEDIA_PLAYBACK,()=>.5);const video:any={readyState:2,duration:120,currentTime:120};applyGameMediaRange(video,chosen);check(video.currentTime===8,'whole-video loop returns after intro');video.currentTime=110;applyGameMediaRange(video,chosen);check(video.currentTime===110,'video can play beyond first30sec without rewinding');
{
 let position=12,reads=0,endReads=0;
 const writes:number[]=[];
 const node={readyState:2,duration:120,seeking:false,
  get currentTime(){reads++;return position;},set currentTime(value:number){writes.push(value);}
 } as HTMLVideoElement;
 const range={start:8,get end(){endReads++;return 38;}};
 for(let i=0;i<256;i++)applyGameMediaRange(node,range);
 const steadyReads=reads,steadyEndReads=endReads;
 Object.assign(node,{seeking:true});
 for(let i=0;i<100;i++){position=i%2?0:40;applyGameMediaRange(node,range);}
 check(writes.length===0,`pending seek was overwritten ${writes.length} times; steady reads ${steadyReads}, end reads ${steadyEndReads}`);
 check(steadyReads===256&&steadyEndReads===256,'one playback position and one configured end read per update');
 Object.assign(node,{seeking:false});position=38;applyGameMediaRange(node,range);
 check(writes.length===1&&writes[0]===8,'settled current-game playback loops the requested segment');
}
// Execute the production player with inert media nodes. The Edge regression
// separately exercises real decoding and the Surface foreground event chain.
let focused=true,allowed=true,created=0,plays=0;const nodes:any[]=[];
const doc:any={visibilityState:'visible',hasFocus:()=>focused,defaultView:null,createElement:()=>{
 ++created;const listeners=new Map<string,Array<()=>void>>(),attributes=new Map<string,string>();
 const node:any={ownerDocument:doc,style:{},dataset:{},readyState:2,seeking:false,duration:120,currentTime:0,paused:true,parentNode:null,
 setAttribute:(k:string,v:string)=>attributes.set(k,v),removeAttribute:(k:string)=>attributes.delete(k),getAttribute:(k:string)=>attributes.get(k),
 addEventListener:(key:string,fn:()=>void)=>{const list=listeners.get(key)||[];list.push(fn);listeners.set(key,list);},fire:(key:string)=>{for(const fn of listeners.get(key)||[])fn();},
 pause:()=>{node.paused=true;},load:()=>{},remove:()=>{node.parentNode=null;},play:()=>{++plays;node.paused=false;return Promise.resolve();}};
 Object.defineProperty(node,'src',{get:()=>attributes.get('src'),set:(value:string)=>attributes.set('src',value)});nodes.push(node);return node;
}};
const target:any={setAttribute(){},removeAttribute(){},getAttribute(){return null;}},container:any={parentElement:target,appendChild:(node:any)=>node.parentNode=container};
const frame:any={contextSeq:1,appId:'570',entry:{assetId:'fixture',revision:'1',bindingRevision:1,kind:'video',url:'http://fixture/video.mp4'}};
const prepared:Array<{seq:number;src:string}>=[];
const pool=new WallpaperPlayers(doc,()=>{throw Error('background interruption is not an asset failure');},{allowed:()=>allowed,
  preparing:shown=>prepared.push({seq:shown.contextSeq,src:nodes.at(-1).src})});
focused=false;pool.show(container,frame);check(created===0&&plays===0,'unfocused page creates no video or source');
focused=true;doc.visibilityState='hidden';pool.show(container,frame);check(created===0,'hidden page creates no source');
doc.visibilityState='visible';allowed=false;pool.show(container,frame);check(created===0,'blur latch vetoes stale positive document focus');
check(prepared.length===0,'blocked attempts emit no preparing receipts');
allowed=true;pool.show(container,frame);check(created===1&&plays===0,'foreground selects one source without starting decoder before intro/random seek');const old=nodes.at(-1);
pool.show(container,frame);assert.deepEqual(prepared,[{seq:1,src:frame.entry.url}],'preparing receipt follows source assignment and is not repeated for the same decoder');
allowed=false;old.fire('loadedmetadata');check(old.paused&&!old.src&&old.parentNode===null,'late metadata releases source in background');
const count=plays;for(const event of ['loadeddata','canplay','seeked','timeupdate'])old.fire(event);check(plays===count,'late readiness cannot restart background video');
allowed=true;pool.show(container,{...frame,contextSeq:2});check(created===2&&plays===count,'foreground recovery creates one source and waits for metadata');const current=nodes.at(-1);current.fire('loadedmetadata');check(plays===count,'metadata/random seek does not start a discarded intro decoder');current.fire('canplay');check(plays===count+1,'ready selected seek starts playback exactly once');
focused=false;current.fire('timeupdate');check(current.paused&&!current.src,'real focus loss vetoes playback boundary');
focused=true;pool.show(container,{...frame,contextSeq:3});pool.stop();check(nodes.every(n=>!n.src&&n.paused),'stop releases all sources');
const finalPlays=plays;for(const node of nodes)for(const event of ['loadeddata','canplay','seeked'])node.fire(event);await Promise.resolve();check(plays===finalPlays,'disposed events and play completion cannot revive video');

// Rapid navigation reuses one delayed latest selection, never a preload pool.
let selectedClock=1000,selectionId=0;const selectionTimers=new Map<number,{run:()=>void;delay:number}>();
const selectionPool=new WallpaperPlayers(doc,()=>{throw Error('selection must not fail');},{allowed:()=>allowed,now:()=>selectedClock,schedule:((run:()=>void,delay:number)=>{selectionTimers.set(++selectionId,{run,delay});return selectionId;}) as any,cancel:((id:number)=>selectionTimers.delete(id)) as any});
const selectedFrame=(id:number)=>({...frame,contextSeq:id,entry:{...frame.entry,assetId:'choice-'+id,url:'http://fixture/'+id+'.mp4'}});
const selectedStart=created;selectionPool.show(container,selectedFrame(1));check(created===selectedStart+1&&selectionTimers.size===1&&[...selectionTimers.values()][0].delay===15000,'first selected card is immediate with one bounded progress deadline');
selectedClock+=35;selectionPool.show(container,selectedFrame(2));check(created===selectedStart+1&&selectionTimers.size===1&&nodes.at(-1).paused&&!nodes.at(-1).src,'rapid different card stops old source and delays starting a replacement');
const repeatedTimer=selectionId;selectionPool.show(container,{...selectedFrame(2),contextSeq:99});check(selectionId===repeatedTimer&&selectionTimers.size===1,'same pending asset updates its frame without rearming delay');
const obsoleteSelection=[...selectionTimers.values()][0];
for(let i=3;i<=20;i++){selectedClock+=35;selectionPool.show(container,selectedFrame(i));check(selectionTimers.size===1&&created===selectedStart+1,'intermediate navigation creates no source and only one pending timer');}
obsoleteSelection.run();check(selectionTimers.size===1&&created===selectedStart+1,'a superseded queued callback cannot start a later selection early');
const committed=[...selectionTimers.values()][0];check(committed.delay===90,'rapid latest selection settles in ninety milliseconds');selectionTimers.clear();selectedClock+=90;committed.run();check(created===selectedStart+2&&nodes.at(-1).src==='http://fixture/20.mp4','only final selection obtains a video source');
selectedClock+=200;selectionPool.show(container,selectedFrame(21));check(created===selectedStart+3&&selectionTimers.size===1&&[...selectionTimers.values()][0].delay===15000,'ordinary isolated card movement adds no settling delay and owns one progress deadline');
selectedClock+=35;selectionPool.show(container,selectedFrame(22));const cancelled=[...selectionTimers.values()][0];selectionPool.stop();check(selectionTimers.size===0&&nodes.every(n=>!n.src&&n.paused),'background/OFF stop cancels the pending selection and every source');const stoppedCreated=created;cancelled.run();check(created===stoppedCreated,'a cancelled timer callback cannot resurrect a stopped source');
selectionPool.show(container,selectedFrame(23));selectedClock+=35;selectionPool.show(container,selectedFrame(24));const hidden=[...selectionTimers.values()][0];selectionTimers.clear();allowed=false;hidden.run();check(nodes.every(n=>!n.src&&n.paused),'late selection rechecks foreground before assigning src');allowed=true;selectionPool.stop();


// Fault injection executes the shipping player; time is virtual and no installed
// Steam, asset server or decoder is touched. The browser consumer tests real H264.
const faultResults:Array<{name:string;ok:boolean;error?:string}>=[];
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
// Identity/meta come from the TMNT incident and user-supplied real decode probe.
// These inert nodes do not rerun that probe or establish the original error cause.
const tmntIncident={key:'steam-1361510',pid:80708,executable:'TMNT.exe',assetId:'3b507d102803210fd2601475605a7275',bindingRevision:6,bytes:23996804,firstError:'UNKNOWN',metadata:{width:1280,height:720,duration:77},probePositions:[8,38.5,75],frame:{contextSeq:6,appId:'1361510',entry:{assetId:'3b507d102803210fd2601475605a7275',revision:'3b507d102803210fd2601475605a7275',bindingRevision:6,kind:'video',url:'http://127.0.0.1:13140/asset/3b507d102803210fd2601475605a7275.mp4?token='+'a'.repeat(64),playback:{start:8,end:38,fit:'cover'}}}};
type PlayMode='normal'|'pending'|'reject'|'abort'|'throw';
function faultFixture(mode:PlayMode='normal',selectedFrame:any=frame,metadata={duration:120,width:1920,height:1080},composition?:Pick<NonNullable<ConstructorParameters<typeof WallpaperPlayers>[2]>,'observeComposition'|'composited'|'presented'|'recovering'>,acceptFailure?:(value:typeof frame)=>boolean){
 let clock=1000,id=0,admit=true,focus=true,playCount=0,playMode=mode;const timers=new Map<number,{run:()=>void;due:number;delay:number}>(),media:any[]=[],failed:any[]=[],temporaryFailures:boolean[]=[];
 const doc:any={visibilityState:'visible',hasFocus:()=>focus,defaultView:null,createElement:()=>{
  const handlers=new Map<string,Array<()=>void>>(),attrs=new Map<string,string>();
  const node:any={ownerDocument:doc,style:{},dataset:{},duration:metadata.duration,videoWidth:metadata.width,videoHeight:metadata.height,currentTime:0,readyState:0,seeking:false,paused:true,parentNode:null,error:null,rejectPlay:null,
   setAttribute:(k:string,v:string)=>attrs.set(k,v),getAttribute:(k:string)=>attrs.get(k),removeAttribute:(k:string)=>attrs.delete(k),
   addEventListener:(k:string,fn:()=>void)=>{const a=handlers.get(k)||[];a.push(fn);handlers.set(k,a);},fire:(k:string)=>{for(const fn of handlers.get(k)||[])fn();},
   pause:()=>{node.paused=true;},load:()=>{},remove:()=>{node.parentNode=null;},play:()=>{playCount++;if(playMode==='pending')return new Promise((_,reject)=>node.rejectPlay=reject);if(playMode==='throw')throw Error('inert synchronous play refusal');if(playMode==='reject'||playMode==='abort'){const error=Error('inert play refusal');if(playMode==='abort')error.name='AbortError';return Promise.reject(error);}node.paused=false;return Promise.resolve();}};
  Object.defineProperty(node,'src',{get:()=>attrs.get('src'),set:(v:string)=>attrs.set('src',v)});media.push(node);return node;
 }};
 const attrs=new Map<string,string>(),target:any={setAttribute:(k:string,v:string)=>attrs.set(k,v),removeAttribute:(k:string)=>attrs.delete(k),getAttribute:(k:string)=>attrs.get(k)},container:any={parentElement:target,appendChild:(n:any)=>n.parentNode=container};
 const pool=new WallpaperPlayers(doc,(value,temporary)=>{const accepted=acceptFailure?.(value);if(accepted===false)return false;failed.push(value);temporaryFailures.push(temporary===true);return accepted;},{...composition,allowed:()=>admit,now:()=>clock,schedule:((run:()=>void,delay:number)=>{timers.set(++id,{run,delay,due:clock+delay});return id;}) as any,cancel:((id:number)=>timers.delete(id)) as any});
 const advance=async(ms:number)=>{const end=clock+ms;let guard=0;for(;;){const due=[...timers].filter(([,t])=>t.due<=end).sort((a,b)=>a[1].due-b[1].due)[0];if(!due)break;assert.ok(++guard<100,'unbounded deadline loop');clock=due[1].due;timers.delete(due[0]);due[1].run();await flush();}clock=end;await flush();};
 const ready=()=>{const n=media.at(-1);n.readyState=2;n.fire('loadedmetadata');n.fire('canplay');return n;};
 return{pool,timers,media,failed,temporaryFailures,advance,ready,target,container,show:(seq=selectedFrame.contextSeq,key=selectedFrame.entry.assetId)=>pool.show(container,{...selectedFrame,contextSeq:seq,entry:{...selectedFrame.entry,assetId:key}}),plays:()=>playCount,created:()=>media.length,scheduled:()=>id,setPlayMode:(v:PlayMode)=>playMode=v,setAllowed:(v:boolean)=>admit=v,setFocus:(v:boolean)=>focus=v,doc,error:(code:number|null=null)=>{const n=media.at(-1);n.error=code===null?null:{code};n.fire('error');return n;}};
}
async function fault(name:string,run:()=>Promise<void>){try{await run();faultResults.push({name,ok:true});}catch(e){faultResults.push({name,ok:false,error:String(e instanceof Error?e.message:e)});}}
for(const offset of [-.05,.05])for(const moving of [false,true]){
 await fault('initial-seek-landing-'+offset+'-moving-'+moving,async()=>{
  const f=faultFixture();
  try{
   f.show();const node=f.media[0];node.readyState=2;node.fire('loadedmetadata');
   node.currentTime+=offset;node.fire('canplay');await flush();
   check(!node.paused&&node.style.visibility==='visible','accepted seek landing starts playback');
   await f.advance(14000);
   if(moving){node.currentTime+=.25;node.fire('timeupdate');}
   await f.advance(1000);
   check(!!node.src===moving,'only real movement after seek landing renews the first deadline');
   check(f.timers.size===1&&f.failed.length===0,'one watch or local recovery without cache invalidation');
  }finally{f.pool.stop();}
 });
}
for(const stage of ['preparing','recovering'])for(const action of ['stop','blur','switch']){
 await fault('callback-'+stage+'-'+action,async()=>{
  let triggered=false;
  const f=faultFixture('normal',frame,undefined,{[stage]:()=>{
   if(triggered)return;
   triggered=true;
   if(action==='stop')f.pool.stop();
   if(action==='blur')f.setFocus(false);
   if(action==='switch')f.show(55,'other');
  }});
  try{
   f.show();const old=f.media[0];
   if(stage==='recovering'){await f.advance(200);f.error(2);}
   check(triggered&&!old.src&&old.paused,'the callback must retire the old source immediately');
   const switched=action==='switch';
   check(f.timers.size===Number(switched),'only the new selection may own a timer');
   await f.advance(600);
   check(f.created()===(switched?2:1)&&!f.failed.length,'no reopen or failure for retired source');
   if(switched){const n=f.ready();await flush();check(!n.paused&&!!n.src,'new selection plays');}
  }finally{f.pool.stop();}
 });
}
await fault('cold-fallback-blur-during-recovery-notice',async()=>{
 const f=faultFixture('normal',{...frame,entry:{...frame.entry,reducedPlayback:true,recoverOriginal:true}},undefined,{
  recovering:()=>f.setFocus(false)
 });
 try{
  f.show();await f.advance(900);
  check(f.temporaryFailures.length===1&&f.temporaryFailures[0],'one handoff precedes the recovery notice');
  check(!f.media[0].src&&f.timers.size===0,'blur during recovery drops the handoff retry immediately');
 }finally{f.pool.stop();}
});
function compositionSignals(node:any,throws=false){
 let callback:VideoFrameRequestCallback|undefined,requests=0;const cancelled:number[]=[];
 Object.defineProperty(node,'isConnected',{get:()=>!!node.parentNode});
 node.requestVideoFrameCallback=(run:VideoFrameRequestCallback)=>{++requests;if(throws)throw Error('inert frame callback refusal');callback=run;return 0;};
 node.cancelVideoFrameCallback=(id:number)=>cancelled.push(id);
 return {requests:()=>requests,cancelled,pending:()=>callback,deliver:(presentationTime=1025,presentedFrames=3)=>callback?.(1100,{presentationTime,presentedFrames} as VideoFrameCallbackMetadata)};
}
for(const signal of ['none','waiting','stalled'])for(const edge of ['moving','frozen','pending']){
 await fault('late-first-play-'+signal+'-'+edge,async()=>{
  const f=faultFixture('pending');
  try{
   f.show();const n=f.ready();
   if(signal!=='none')n.fire(signal);
   await f.advance(signal==='none'?14999:2499);
   if(edge!=='pending'){n.paused=false;n.fire('playing');}
   await f.advance(1);
   check(!!n.src===(edge!=='pending'),'only an unconfirmed play expires immediately at the initial deadline');
   if(edge==='pending')return;
   check(f.timers.size===1&&f.created()===1,'late reveal keeps one decoder and one watch');
   await f.advance(500);
   if(edge==='moving'){n.currentTime+=.4;n.fire('timeupdate');}
   for(let i=0;i<20;i++){n.fire('playing');f.show();}
   await f.advance(1999);
   check(!!n.src===(edge==='moving'),'repeated playing events cannot prolong a frozen first frame');
  }finally{f.pool.stop();}
 });
}
await fault('pending-play-keeps-native-background-until-confirmed-on-current-video',async()=>{
 for(const signal of ['playing','resolved']){
  const reports:number[]=[];
  const f=faultFixture('normal',frame,undefined,{presented:value=>reports.push(value.contextSeq),observeComposition:()=>true,composited:()=>{}});
  try{
   f.show();const n=f.media[0],s=compositionSignals(n);
   let finish!:()=>void,calls=0;
   n.play=()=>{calls++;n.paused=false;return new Promise<void>(resolve=>{finish=resolve;});};
   f.ready();const watch=[...f.timers.keys()][0];
   for(let i=0;i<40;i++){f.show(frame.contextSeq+1);n.fire('canplay');}
   await f.advance(1200);
   check(calls===1&&f.timers.size===1&&f.timers.has(watch),'ready storm cannot add a play or a watch');
   check(!reports.length&&!s.requests()&&n.style.visibility==='hidden'&&!f.target.getAttribute('data-ymcc-wallpaper-ready'),'pending play must not hide the Steam background or claim presentation');
   if(signal==='playing')n.fire('playing');else finish();
   await flush();
   check(n.style.visibility==='visible'&&f.target.getAttribute('data-ymcc-wallpaper-ready')==='true','current playback confirmation reveals the video');
   finish();n.fire('playing');await flush();
   check(reports.length===1&&reports[0]===frame.contextSeq+1&&s.requests()===1&&calls===1,'only one reveal and compositor registration for the current context');
  }finally{f.pool.stop();}
 }
});
await fault('paused-seek-waits-through-repeated-surface-show',async()=>{
 for(const allowed of [true,false]){
  const f=faultFixture();
  try{
   f.show();const n=f.ready();await flush();
   n.seeking=true;n.fire('seeking');n.pause();n.fire('pause');
   const scheduled=f.scheduled();
   for(let i=0;i<32;i++)f.show();
   check(f.plays()===1&&n.paused,'show waits for a paused seek');
   check(f.created()===1&&f.scheduled()===scheduled,'show reuses its decoder and existing watch');
   f.setAllowed(allowed);n.seeking=false;n.fire('seeked');n.fire('canplay');await flush();
   check(f.plays()===(allowed?2:1)&&n.paused!==allowed,'only eligible surface resumes once');
   check(f.failed.length===0&&f.timers.size===Number(allowed),'no extra recovery or hidden timer');
  }finally{f.pool.stop();}
 }
});
await fault('current-play-confirmation-survives-a-transient-seek-buffer-or-detach',async()=>{
 for(const edge of ['seek','buffer','detach']){
  let reports=0;
  const f=faultFixture('normal',frame,undefined,{presented:()=>{++reports;}});
  try{
   f.show();const n=f.ready();
   if(edge==='seek')n.seeking=true;
   if(edge==='buffer')n.readyState=1;
   if(edge==='detach')n.isConnected=false;
   await flush();
   check(!reports&&!f.target.getAttribute('data-ymcc-wallpaper-ready'),'a confirmed play must still wait for a usable surface: '+edge);
   if(edge==='seek'){n.seeking=false;n.fire('seeked');}
   if(edge==='buffer'){n.readyState=2;n.fire('canplay');}
   if(edge==='detach'){n.isConnected=true;f.show();}
   check(reports===1&&f.target.getAttribute('data-ymcc-wallpaper-ready')==='true','confirmation should reach the recovered surface: '+edge);
   check(f.plays()===1&&f.created()===1&&f.timers.size===1,'recovery needs no additional play, timer or decoder');
  }finally{f.pool.stop();}
 }
 for(const edge of ['seek','buffer','detach','moved']){
  let reports=0;
  const f=faultFixture('normal',frame,undefined,{presented:()=>{++reports;}});
  try{
   f.show();const n=f.ready();
   if(edge==='seek')n.seeking=true;
   if(edge==='buffer')n.readyState=1;
   if(edge==='detach')n.isConnected=false;
   if(edge==='moved')n.parentNode={};
   await flush();
   n.currentTime=n.currentTime>40?20:60;n.fire('timeupdate');
   check(!reports&&n.style.visibility==='hidden','progress cannot bypass a missing surface: '+edge);
   n.seeking=false;n.readyState=2;n.isConnected=true;n.parentNode=f.container;
   n.currentTime+=.25;n.fire('timeupdate');
   check(reports===1&&n.style.visibility==='visible'&&f.target.getAttribute('data-ymcc-wallpaper-ready')==='true','only progress followed a deferred reveal: '+edge);
   for(let i=0;i<32;++i){n.currentTime+=.05;n.fire('timeupdate');}
   check(reports===1&&f.plays()===1&&f.created()===1&&f.scheduled()===1,'one presentation and the original watch only: '+edge);
  }finally{f.pool.stop();}
 }
});
await fault('hidden-media-progress-does-not-renew-unconfirmed-presentation',async()=>{
 for(const state of ['pending','detached','buffering','paused-after-confirmation']){
  let reports=0;
  const f=faultFixture(state==='pending'?'pending':'normal',frame,undefined,{presented:()=>{++reports;}});
  try{
   f.show();const n=f.ready();
   if(state==='pending')n.paused=false;
   else if(state==='buffering')n.readyState=1;
   else n.isConnected=false;
   await flush();
   if(state==='paused-after-confirmation'){n.paused=true;n.fire('pause');n.paused=false;n.isConnected=true;}
   for(let i=0;i<4;i++){await f.advance(500);n.currentTime=20+i;n.fire('timeupdate');}
   check(!reports&&n.style.visibility==='hidden'&&f.scheduled()<3,'unconfirmed progress is not presentation: '+state);
   await f.advance(state==='paused-after-confirmation'?500:13000);
   check(!n.src&&!reports&&!f.failed.length&&f.timers.size===1&&[...f.timers.values()][0].delay===500,'hidden progress cannot keep the decoder forever: '+state);
   f.setPlayMode('normal');await f.advance(500);f.ready();await flush();
   check(reports===1&&f.created()===2&&f.timers.size===1,'existing local reopen recovers once: '+state);
  }finally{f.pool.stop();}
 }
});
await fault('confirmed-play-survives-late-rejection',async()=>{
 for(const edge of ['playing','paused','error','blur']){
  const f=faultFixture('pending');
  try{
   f.show();const n=f.ready();n.paused=false;n.fire('playing');await flush();
   check(n.style.visibility==='visible','real playing event confirms the video');
   const timer=[...f.timers.keys()][0];
   if(edge==='paused')n.paused=true;
   if(edge==='error')n.error={code:3};
   if(edge==='blur')f.setFocus(false);
   n.rejectPlay(Object.assign(Error('late interruption'),{name:'AbortError'}));await flush();
   if(edge==='playing'){
    check(!!n.src&&!n.paused&&f.created()===1,'late rejection cannot unload confirmed playback');
    check(f.timers.size===1&&f.timers.has(timer)&&!f.failed.length,'keep the existing watch without retries');
   }else check(!n.src&&n.paused,'inactive or failed video is released: '+edge);
  }finally{f.pool.stop();}
 }
});
await fault('rejected-play-never-claims-presentation-or-hides-steam',async()=>{
 for(const mode of ['reject','abort','throw'] as const){
  let reports=0;
  const f=faultFixture(mode,frame,undefined,{presented:()=>{++reports;}});
  try{
   f.show();const n=f.ready();await flush();
   check(!reports&&!n.src&&!f.target.getAttribute('data-ymcc-wallpaper-ready'),'failed play must not claim a ready video: '+mode);
   check(f.timers.size===1&&[...f.timers.values()][0].delay===500&&!f.failed.length,'existing retry remains the sole recovery');
  }finally{f.pool.stop();}
 }
});
await fault('late-play-confirmation-cannot-reveal-retired-or-unfocused-decoder',async()=>{
 for(const edge of ['replace','stop','blur','off','hidden']){
  let finish!:()=>void,reports=0;
  const f=faultFixture('normal',frame,undefined,{presented:()=>{++reports;}});
  try{
   f.show();const n=f.media[0];
   n.play=()=>{n.paused=false;return new Promise<void>(resolve=>{finish=resolve;});};
   f.ready();await f.advance(200);
   if(edge==='replace')f.show(frame.contextSeq+1,'other');
   if(edge==='stop')f.pool.stop();
   if(edge==='blur')f.setFocus(false);
   if(edge==='off')f.setAllowed(false);
   if(edge==='hidden')f.doc.visibilityState='hidden';
   finish();await flush();n.fire('playing');
   check(!reports&&!n.src&&!f.target.getAttribute('data-ymcc-wallpaper-ready'),'late play cannot reveal after '+edge);
   check(f.timers.size===(edge==='replace'?1:0),'only a successor can still own a watch after '+edge);
  }finally{f.pool.stop();}
 }
});
for(const edge of ['fresh','stale','blur','budget']){
 await fault('recovery-compositor-second-chance-'+edge,async()=>{
  const reports:number[]=[];
  const observer={retryStaleComposition:true,observeComposition:(renewed:boolean)=>!renewed||edge!=='budget',
   composited:(_:unknown,detail:{sinceRevealMs:number})=>reports.push(detail.sinceRevealMs)};
  const f=faultFixture('normal',frame,undefined,observer);
  try{
   f.show();const s=compositionSignals(f.media[0]);f.ready();await flush();
   const timer=[...f.timers.keys()][0];
   await f.advance(10);s.deliver(999);
   check(!reports.length&&s.requests()===(edge==='budget'?1:2),'only an eligible recovery renews a stale frame');
   if(edge==='blur')f.setFocus(false);
   s.deliver(edge==='stale'?1009:1025);s.deliver(1050);
   check(JSON.stringify(reports)===(edge==='fresh'?'[25]':'[]'),'only a new current submission counts from the first reveal');
   check(s.requests()<=2&&f.timers.size===1&&f.timers.has(timer),'no extra watch or third callback');
  }finally{f.pool.stop();}
 });
}
await fault('video-compositor-accepts-clock-roundoff-but-not-a-stale-frame',async()=>{
 const registeredAt=1390.30000000075;
 for(const [presentationTime,expected] of [[1390.3,true],[registeredAt-.002,false],[NaN,false]] as const){
  const reports:number[]=[];
  const f=faultFixture('normal',frame,undefined,{observeComposition:()=>true,composited:(_,detail)=>reports.push(detail.sinceRevealMs)});try{
   await f.advance(registeredAt-1000);f.show();const s=compositionSignals(f.media[0]);f.ready();await flush();
   const timer=[...f.timers.keys()][0];
   s.deliver(presentationTime);s.deliver(registeredAt+10);
   check(reports.length===Number(expected)&&(!expected||Object.is(reports[0],0)),'only the current clock-rounded submission logs at zero latency: '+presentationTime);
   check(s.requests()===1&&f.timers.size===1&&f.timers.has(timer),'timestamp handling neither rearms the observer nor adds a timer');
  }finally{f.pool.stop();}
 }
});
await fault('video-compositor-observation-is-one-shot-without-a-new-watch',async()=>{
 const reports:any[]=[];let allowed=0;
 const f=faultFixture('normal',frame,undefined,{observeComposition:()=>++allowed===1,composited:(shown,detail)=>reports.push({appId:shown.appId,seq:shown.contextSeq,...detail})});try{
  f.show();const s=compositionSignals(f.media[0]);const n=f.ready();await flush();
  check(allowed===1&&s.requests()===1&&reports.length===0&&!n.paused,'reveal is not composition and never waits for the callback to play');
  const timer=[...f.timers.keys()][0];for(let i=0;i<200;i++){n.fire('canplay');n.fire('timeupdate');f.show();}
  check(allowed===1&&s.requests()===1&&f.timers.size===1&&f.timers.has(timer),'ready/event/render storm adds neither registrations nor watches');
  s.deliver();s.deliver(1050,4);
  check(reports.length===1&&reports[0].sinceRevealMs===25&&reports[0].presentedFrames===3&&reports[0].appId===frame.appId&&reports[0].seq===frame.contextSeq,'only the first submission for the captured selection is logged');
  f.pool.stop();check(s.cancelled.length===0&&f.timers.size===0,'delivered observer is not pending after shutdown');
  f.show();const exhausted=compositionSignals(f.media.at(-1));check(!f.ready().paused&&exhausted.requests()===0,'observation budget exhausted still allows playback');
 }finally{f.pool.stop();}
});
await fault('video-compositor-callback-cannot-escape-owner-or-off',async()=>{
 for(const edge of ['off','focus','context','replacement','recovery','stale-submission']){
  let reports=0;const f=faultFixture('normal',frame,undefined,{observeComposition:()=>true,composited:()=>{++reports;}});try{
   f.show();const s=compositionSignals(f.media[0]);const n=f.ready();await flush();
   if(edge==='off')f.pool.stop();else if(edge==='focus')f.setFocus(false);else if(edge==='context')f.show(frame.contextSeq+1);else if(edge==='replacement')f.show(frame.contextSeq+1,'replacement');else if(edge==='recovery')f.error(2);
   s.deliver(edge==='stale-submission'?999:1025);
   check(reports===0,'late or pre-reveal frame must not log: '+edge);
   if(edge==='off'||edge==='replacement'||edge==='recovery')check(s.cancelled.length===1&&s.cancelled[0]===0&&!n.src&&n.paused,'pending id (including zero) is cancelled with decoder release: '+edge);
  }finally{f.pool.stop();}
 }
});
await fault('video-compositor-reissue-keeps-one-current-receipt',async()=>{
 for(const edge of ['current','second-reissue','replay','timestamp','gate-closed','stop'] as const){
  const reports:any[]=[],attempts:boolean[]=[];
  const f=faultFixture('normal',frame,undefined,{observeComposition:(renewed=false)=>{attempts.push(renewed);return edge!=='gate-closed'||!renewed;},composited:(shown,detail)=>reports.push({seq:shown.contextSeq,...detail})});
  try{
   f.show();const signal=compositionSignals(f.media[0]);const node=f.ready();await flush();const old=signal.pending()!;
   const timer=[...f.timers.keys()][0];await f.advance(30);
   for(let seq=frame.contextSeq+1;seq<=frame.contextSeq+40;seq++)f.show(seq);
   check(signal.requests()===1&&reports.length===0,'reissue storm waits for the one outstanding observation');
   signal.deliver(1025);
   check(signal.requests()===(edge==='gate-closed'?1:2)&&reports.length===0,`obsolete presentation is discarded; at most one renewal is offered: ${edge}, actual=${signal.requests()}`);
   check(attempts.join(',')==='false,true','renewal consumes its own diagnostic gate');
   if(edge==='second-reissue')f.show(frame.contextSeq+41);
   if(edge==='replay')old(1100,{presentationTime:1050,presentedFrames:3} as VideoFrameCallbackMetadata);
   if(edge==='stop')f.pool.stop();
   signal.deliver(edge==='timestamp'?1029:1050);signal.deliver(1060);
   const wanted=edge==='current'||edge==='replay';
   check(reports.length===Number(wanted)&&(!wanted||reports[0].seq===frame.contextSeq+40&&reports[0].sinceRevealMs===50),'only a fresh compositor submission can confirm the latest sequence: '+edge);
   check(f.created()===1&&(edge==='stop'?f.timers.size===0&&!node.src&&signal.cancelled.join(',')==='0':f.timers.size===1&&f.timers.has(timer)&&!node.paused),'observation leaves the decoder, recovery deadline and teardown contract unchanged');
  }finally{f.pool.stop();}
 }
});
await fault('video-compositor-observation-refusal-never-changes-playback',async()=>{
 for(const edge of ['unsupported','missing-cancel','registration-throws','sink-throws']){
  let allowed=0;const f=faultFixture('normal',frame,undefined,{observeComposition:()=>{++allowed;return true;},composited:()=>{throw Error('inert sink refusal');}});try{
   f.show();const n=f.media[0];const s=edge==='unsupported'?null:compositionSignals(n,edge==='registration-throws');if(edge==='missing-cancel')delete n.cancelVideoFrameCallback;
   f.ready();await flush();s?.deliver();await flush();
   check(!n.paused&&!!n.src&&f.failed.length===0&&f.timers.size===1,'optional diagnostic cannot change media outcome: '+edge);
   check(allowed===Number(edge==='registration-throws'||edge==='sink-throws'),'unsupported browsers do not spend the installation budget: '+edge);
  }finally{f.pool.stop();}
 }
});
await fault('no-metadata-hang-reopens-locally-with-bounded-budget',async()=>{const f=faultFixture();try{
 f.show();const old=f.media[0];await f.advance(15000);check(!old.src&&old.paused,'load deadline must release a silent hung source');check(f.failed.length===0&&f.timers.size===1,'one local retry precedes asset failure');await f.advance(500);check(f.created()===2,'first load hang retries once locally');
 await f.advance(15000+2000+15000);check(f.created()===3&&f.failed.length===0&&f.timers.size===1,'persistent metadata hang must not declare a shared asset corrupt');const timer=[...f.timers.keys()][0];for(let i=0;i<100;i++)f.show(i+2);check(f.created()===3&&f.failed.length===0&&[...f.timers.keys()][0]===timer&&[...f.timers.values()][0].delay===60000,'unrelated rerenders cannot refill quick retries or rearm the one minute retry');
 }finally{f.pool.stop();}});
await fault('post-ready-silent-freeze-releases-decoder-and-recovers',async()=>{const f=faultFixture();try{f.show();const old=f.ready();await flush();old.currentTime=70;old.fire('timeupdate');await f.advance(15000);check(!old.src,'no-progress deadline must release a silently frozen decoder');await f.advance(500);const next=f.ready();check(Math.abs(next.currentTime-70)<.1,'local reopen preserves confirmed playback position');await flush();check(!next.paused&&!!next.src&&f.failed.length===0,'transient freeze recovers before invalidating cache');}finally{f.pool.stop();}
 const slow=faultFixture();try{
  slow.show();const pending=[...slow.timers.keys()][0];await slow.advance(14999);
  const n=slow.ready();check(slow.timers.size===1&&slow.timers.has(pending)&&slow.plays()===1,'first ready reuses the outstanding load watch');
  await slow.advance(1);check(!!n.src&&slow.timers.size===1&&slow.created()===1,'cold deadline reopens a video that just became ready');
  await slow.advance(14998);check(!!n.src&&slow.failed.length===0,'first ready gets the original playback progress window');
  n.fire('loadeddata');n.fire('canplay');n.fire('seeked');await slow.advance(1);
  check(!n.src&&slow.timers.size===1&&[...slow.timers.values()][0].delay===500&&slow.failed.length===0,'duplicate readiness cannot extend the actual no-progress deadline');
  await slow.advance(500);check(slow.created()===2,'confirmed post-ready freeze still reopens exactly once');
 }finally{slow.pool.stop();}
 const readyMarker='data-ymcc-wallpaper-ready';
 const outcomes=[];
 for(const boundary of ['detached-error','detached-stop','reparented-error'] as const){
  const f=faultFixture(),other=faultFixture();try{
   f.show();const n=f.ready();await flush();
   check(f.target.getAttribute(readyMarker)==='true','only a revealed video suppresses the native background');
   if(boundary==='reparented-error'){
    f.container.parentElement=other.target;f.show();
    check(other.target.getAttribute(readyMarker)==='true'&&f.created()===1&&f.plays()===1,'same selected decoder follows the reparented surface');
   }
   const originalBeforeRelease=f.target.getAttribute(readyMarker)==='true';
   f.container.parentElement=null;
   if(boundary==='detached-stop')f.pool.stop();else f.error(2);
   for(const event of ['loadeddata','seeked','canplay','error'])n.fire(event);
   await flush();
   check(!n.src&&n.paused&&f.failed.length===0&&f.timers.size===(boundary==='detached-stop'?0:1),'release keeps the original source and retry policy');
   outcomes.push({boundary,originalBeforeRelease,originalAfterRelease:f.target.getAttribute(readyMarker)==='true',replacementAfterRelease:other.target.getAttribute(readyMarker)==='true'});
  }finally{f.pool.stop();other.pool.stop();}
 }
 for(const row of outcomes){
  check(row.boundary!=='reparented-error'||!row.originalBeforeRelease,'moving the same video restores the former card background: '+JSON.stringify(outcomes));
  check(!row.originalAfterRelease&&!row.replacementAfterRelease,'release restores the exact previous background even after detachment: '+JSON.stringify(outcomes));
 }
});
// Win5 2026-11-17: RE2 shortcut 3219175393, cached 720p/51,378,432 bytes.
// The same context had ready records at 9,738 / 18,115 / 26,843ms, but
// no interruption reason. Inject browser stall signals, not a guessed cause.
await fault('win5-post-ready-waiting-confirms-stall-without-fifteen-second-wait',async()=>{const f=faultFixture();try{
 f.show();const old=f.ready();await flush();old.currentTime=70;old.fire('timeupdate');await f.advance(1000);old.fire('waiting');
 check(f.timers.size===1&&[...f.timers.values()][0].delay===2500,'waiting replaces the ordinary watch with one short confirmation');
 await f.advance(2499);check(!!old.src,'short buffering gets time to recover without tearing down video');await f.advance(1);check(!old.src&&old.paused&&f.failed.length===0,'confirmed no-progress stall releases only the local decoder');
 await f.advance(500);const next=f.ready();check(f.created()===2&&Math.abs(next.currentTime-70)<.1&&!next.paused,'local recovery retains position after a three-second event-to-reopen budget');
 }finally{f.pool.stop();}});
let mixedStallWatch:{pairs:number;timerReplacementsBeforeCheck:number;decoderRestartsBeforeCheck:number;localRetryMs:number}|undefined;
await fault('win5-stall-storm-keeps-original-confirmation-deadline',async()=>{const f=faultFixture();try{
 f.show();const n=f.ready();await flush();n.fire('stalled');const timer=[...f.timers.keys()][0];await f.advance(2000);for(let i=0;i<200;i++){n.fire('waiting');n.fire('stalled');}
 check(f.timers.size===1&&[...f.timers.keys()][0]===timer,'event storms neither multiply nor postpone the confirmation');await f.advance(500);check(!n.src&&f.failed.length===0,'original confirmation still expires under repeated stall signals');
 }finally{f.pool.stop();}
 const mixed=faultFixture();try{
  mixed.show();const n=mixed.ready();await flush();n.currentTime=40;n.fire('timeupdate');n.fire('stalled');
  const original=[...mixed.timers.keys()][0],before=mixed.scheduled(),pairs=200;
  for(let i=1;i<=pairs;i++){await mixed.advance(10);n.currentTime=40+i*.04;n.fire('timeupdate');n.fire(i%2?'waiting':'stalled');}
  const timerReplacementsBeforeCheck=mixed.scheduled()-before,decoderRestartsBeforeCheck=mixed.created()-1;
  check(timerReplacementsBeforeCheck===0&&mixed.timers.size===1&&mixed.timers.has(original),'progress/stall pairs replaced existing earlier timer '+timerReplacementsBeforeCheck+' times');
  check(decoderRestartsBeforeCheck===0&&!!n.src,'mixed event storm never replaces the active decoder');
  await mixed.advance(500);check(!!n.src&&mixed.timers.size===1,'an earlier wake rechecks the latest interruption without a premature reopen');
  await mixed.advance(1999);check(!!n.src,'latest real interruption still has one millisecond to recover');
  await mixed.advance(1);const localRetryMs=[...mixed.timers.values()][0]?.delay;
  check(!n.src&&mixed.failed.length===0&&mixed.timers.size===1&&localRetryMs===500,'actual no-progress window still releases and schedules the original retry');
  await mixed.advance(500);check(mixed.created()===2,'confirmed interruption reopens exactly once');
  mixedStallWatch={pairs,timerReplacementsBeforeCheck,decoderRestartsBeforeCheck,localRetryMs};
 }finally{mixed.pool.stop();}
 check(mixed.timers.size===0,'retiring the player leaves no timer');
});
await fault('win5-short-recovery-retains-the-existing-transient-retry-budget',async()=>{const f=faultFixture();try{
 f.show();for(let attempt=0;attempt<3;attempt++){const n=f.ready();await flush();n.fire('waiting');await f.advance(2500);check(!n.src&&f.failed.length===0&&f.timers.size===1,'warm stall releases one decoder without invalidating cached bytes');if(attempt<2)await f.advance([500,2000][attempt]);}
 const timer=[...f.timers.keys()][0];check([...f.timers.values()][0].delay===60000,'repeated short recoveries retain the existing slow cooldown');for(let i=0;i<50;i++)f.show(100+i);check([...f.timers.keys()][0]===timer,'same-asset renders cannot bypass or postpone exhausted retry budget');await f.advance(60000);check(f.created()===4&&f.failed.length===0,'one selected-foreground reopen occurs after the slow cooldown');
 }finally{f.pool.stop();}});
await fault('win5-buffering-with-real-progress-does-not-reopen',async()=>{for(const delivered of [true,false]){const f=faultFixture();try{
 f.show();const n=f.ready();await flush();n.currentTime=40;n.fire('timeupdate');n.fire('stalled');const timer=[...f.timers.keys()][0];await f.advance(1000);n.currentTime=41;if(delivered)n.fire('timeupdate');
 check([...f.timers.keys()][0]===timer,'progress records state without allocating another timer');await f.advance(1500);check(f.created()===1&&!!n.src&&!n.paused&&f.failed.length===0,'actual progress cancels suspicion even without a timeupdate event');check(f.timers.size===1,'healthy playback returns to one slow watch');
 }finally{f.pool.stop();}}});
await fault('win5-playing-signal-alone-cannot-conceal-a-real-freeze',async()=>{const f=faultFixture();try{
 f.show();const n=f.ready();await flush();n.fire('waiting');await f.advance(2000);n.fire('playing');await f.advance(500);check(!n.src&&f.failed.length===0,'only media position progress clears the short stall confirmation');
 }finally{f.pool.stop();}});
await fault('win5-late-stall-signal-never-postpones-an-earlier-watch',async()=>{const f=faultFixture();try{
 f.show();const n=f.ready();await flush();await f.advance(14000);n.fire('waiting');await f.advance(999);check(!!n.src,'earlier progress deadline still grants its remaining interval');await f.advance(1);check(!n.src&&f.timers.size===1&&[...f.timers.values()][0].delay===500,'late stall signal cannot extend the pre-existing recovery deadline');
 }finally{f.pool.stop();}});
await fault('win5-initial-metadata-and-random-seek-keep-cold-load-budget',async()=>{const f=faultFixture();try{
 f.show();const n=f.media[0],timer=[...f.timers.keys()][0];for(const event of ['waiting','stalled','pause'])n.fire(event);n.readyState=2;n.fire('loadedmetadata');n.seeking=true;for(const event of ['waiting','stalled','pause'])n.fire(event);
 check(f.timers.size===1&&[...f.timers.keys()][0]===timer&&[...f.timers.values()][0].delay===15000,'loading metadata and initial random seek never use the warm-playback deadline');
 }finally{f.pool.stop();}});
await fault('win5-short-stall-cancelled-by-background-and-new-selection',async()=>{for(const cause of ['hidden','off','blur','selection'] as const){const f=faultFixture();try{
 f.show();const n=f.ready();await flush();n.fire('waiting');const late=[...f.timers.values()][0].run;
 if(cause==='hidden'){f.doc.visibilityState='hidden';f.show();}else if(cause==='off'){f.setAllowed(false);f.pool.stop();}else if(cause==='blur'){f.setFocus(false);f.show();}else {f.show(9,'replacement');await f.advance(100);}
 const created=f.created(),timer=[...f.timers.keys()][0];late();await f.advance(3000);check(f.created()===created&&f.failed.length===0,'old short deadline cannot revive retired playback: '+cause);
 if(cause==='selection')check(f.timers.size===1&&[...f.timers.keys()][0]===timer,'retired stall cannot steal replacement progress watch');else check(f.timers.size===0&&f.media.every(n=>!n.src&&n.paused),'background/OFF owns no decoder or confirmation timer');
 }finally{f.pool.stop();}}});
await fault('never-settled-play-is-bounded-and-old-events-inert',async()=>{const f=faultFixture('pending');try{f.show();const old=f.ready();for(let i=0;i<200;i++)old.fire('canplay');check(f.plays()===1,'pending play never multiplies under ready storm');await f.advance(15000+500);check(f.created()===2&&!old.src,'never-settled play cannot pin a source forever');const count=f.created();for(const ev of ['error','loadedmetadata','canplay','timeupdate'])old.fire(ev);check(f.created()===count&&f.failed.length===0,'old events cannot corrupt replacement');}finally{f.pool.stop();}});
await fault('error-and-play-refusal-storms-share-one-retry',async()=>{for(const mode of ['normal','reject'] as const){const f=faultFixture(mode);try{f.show();const n=f.ready();if(mode==='normal')for(let i=0;i<200;i++)n.fire('error');await flush();check(!n.src&&f.timers.size===1,'explicit failure leaves one retry and zero live old source');await f.advance(500);check(f.created()===2,'repeated errors do not enqueue multiple reloads');}finally{f.pool.stop();}}});
await fault('healthy-progress-keeps-single-low-rate-watch-and-reclaims-budget',async()=>{const f=faultFixture();try{f.show();const n=f.ready();await flush();for(let i=0;i<8;i++){n.currentTime=20+i;n.fire('timeupdate');await f.advance(5000);check(f.created()===1&&f.failed.length===0,'real playback progress must not cause reload');check(f.timers.size<=1,'progress updates do not create per-frame timer fanout');}check(f.plays()===1,'healthy updates never repeat play');}finally{f.pool.stop();}check(f.timers.size===0,'stop removes the progress deadline');});
await fault('background-off-and-late-deadline-cannot-revive-media',async()=>{for(const cause of ['off','hidden','blur'] as const){const f=faultFixture();try{f.show();const n=f.ready();n.fire('error');check(f.timers.size===1,'failure has one owned retry before withdrawal');const late=[...f.timers.values()][0].run;const count=f.created();if(cause==='off'){f.setAllowed(false);f.pool.stop();}else if(cause==='hidden')f.doc.visibilityState='hidden';else f.setFocus(false);await f.advance(30000);late();await flush();check(f.created()===count&&f.failed.length===0&&f.timers.size===0,'withdrawn or cancelled retry stays silent');check(f.media.every(n=>!n.src&&n.paused),'withdrawal leaves no active decoder');}finally{f.pool.stop();}}});
await fault('new-selection-revokes-old-recovery-and-updates-error-context',async()=>{const f=faultFixture();try{f.show();const n=f.ready();n.fire('error');const late=[...f.timers.values()][0]?.run;await f.advance(200);f.show(2,'new-asset');late?.();check(f.media.at(-1).src&&f.failed.length===0,'old retry cannot replace a new selected source');f.show(99,'new-asset');f.error(3);await f.advance(500);f.error(3);await f.advance(2000);f.error(3);check(f.failed.length===1&&f.failed[0].contextSeq===99,'terminal decode failure correlates the latest authenticated context');}finally{f.pool.stop();}});

await fault('queued-progress-deadline-is-single-use-even-on-same-slot',async()=>{const f=faultFixture();try{f.show();const n=f.ready();await flush();const late=[...f.timers.values()][0].run;n.currentTime=30;n.fire('timeupdate');await f.advance(5000);n.currentTime=35;n.fire('timeupdate');await f.advance(10000);check(f.timers.size===1,'healthy deadline rearms exactly once');const timer=[...f.timers.keys()][0];late();check(f.timers.size===1&&[...f.timers.keys()][0]===timer,'already queued old callback cannot erase the new deadline');}finally{f.pool.stop();}});
await fault('real-sustained-playback-restores-only-the-local-retry-budget',async()=>{const f=faultFixture();try{
 f.show();f.ready().fire('error');await f.advance(500);f.ready().fire('error');await f.advance(2000);const n=f.ready();await flush();
 for(let i=0;i<8;i++){n.currentTime=20+i;n.fire('timeupdate');await f.advance(5000);}const count=f.created();n.fire('error');await f.advance(500);check(f.created()===count+1&&f.failed.length===0,'only sustained real progress replenishes local retry attempts');
 }finally{f.pool.stop();}});

// All transient cases share this original consumer, inert media and virtual clock.
const transientCauses=['no-metadata','silent-freeze','seek-hang','pending-play','reject-play','abort-play','throw-play','error-without-mediaerror','media-aborted-1','media-network-2','media-source-rejected-4'] as const;
for(const cause of transientCauses)await fault('tmnt-transient-'+cause+'-never-invalidates-shared-asset',async()=>{
 const mode:PlayMode=cause==='pending-play'?'pending':cause==='reject-play'?'reject':cause==='abort-play'?'abort':cause==='throw-play'?'throw':'normal';
 const f=faultFixture(mode,tmntIncident.frame,tmntIncident.metadata);try{
  f.show();for(let attempt=0;attempt<3;attempt++){
   const n=f.media.at(-1);if(cause!=='no-metadata'&&cause!=='media-source-rejected-4')f.ready();
   if(cause==='seek-hang')n.seeking=true;
   if(['no-metadata','silent-freeze','seek-hang','pending-play'].includes(cause))await f.advance(15000);
   else if(cause.startsWith('media-')||cause==='error-without-mediaerror')f.error(cause==='media-aborted-1'?1:cause==='media-network-2'?2:cause==='media-source-rejected-4'?4:null);
   await flush();check(f.failed.length===0,tmntIncident.key+' '+cause+' must never report shared corruption after attempt '+attempt);
   check(f.timers.size===1&&f.media.every(n=>!n.src&&n.paused),'each transient interruption releases its decoder and keeps exactly one retry');
   if(attempt<2){check([...f.timers.values()][0].delay===[500,2000][attempt],'two original quick retry delays remain unchanged');await f.advance([500,2000][attempt]);}
  }
  const timer=[...f.timers.keys()][0];check([...f.timers.values()][0].delay===60000,'exhausted transient budget owns one sixty second retry');
  for(let i=0;i<100;i++)f.show(100+i);check([...f.timers.keys()][0]===timer&&f.created()===3,'same game/context updates do not bypass or postpone cooldown');
  f.setPlayMode('normal');await f.advance(59999);check(f.created()===3&&f.timers.size===1,'no reopen before the sixty second deadline');
  await f.advance(1);check(f.created()===4&&f.timers.size===1,'exactly one reopen occurs at sixty seconds');const n=f.ready();await flush();
  check(n.videoWidth===1280&&n.videoHeight===720&&n.duration===77&&!n.paused&&!!n.src,'TMNT metadata fixture can resume playing after a transient interruption');
  for(const position of tmntIncident.probePositions){n.currentTime=position;n.fire('timeupdate');check(n.currentTime===position,'full-video loop retains the supplied TMNT probe position');}
  check(f.failed.length===0,'successful later playback leaves shared invalidation callback untouched');
 }finally{f.pool.stop();}check(f.timers.size===0&&f.media.every(n=>!n.src&&n.paused),'transient fixture stop owns no timer or decoder');
});
await fault('tmnt-source-rejected-backoff-cannot-resurrect-in-background',async()=>{
 const f=faultFixture('normal',tmntIncident.frame,tmntIncident.metadata);try{
  f.show();f.error(4);await f.advance(500);f.error(4);await f.advance(2000);f.error(4);
  check(f.failed.length===0&&f.timers.size===1&&[...f.timers.values()][0].delay===60000,'source rejection owns one local backoff, not shared invalidation');
  const late=[...f.timers.values()][0].run;f.setAllowed(false);f.pool.stop();late();await f.advance(60000);
  check(f.timers.size===0&&f.created()===3&&f.media.every(n=>!n.src&&n.paused),'hidden route cancels backoff and even a queued callback cannot reopen the video');
 }finally{f.pool.stop();}
});
await fault('generated-source-rejection-requests-original-after-bounded-reopens',async()=>{
 const generated={...frame,entry:{...frame.entry,assetId:'generated',reducedPlayback:true}};
 const f=faultFixture('normal',generated);try{
  f.show();f.error(4);await f.advance(500);f.error(4);await f.advance(2000);f.error(4);
  check(f.failed.length===1&&f.failed[0].entry.assetId==='generated'&&f.timers.size===0&&!f.temporaryFailures[0],'legacy host uses the existing failure report');
  check(f.media.every(n=>!n.src&&n.paused),'failed generated source retains no decoder');
  f.show(2,'original');await f.advance(200);const next=f.ready();
  check(!!next.src&&!next.paused&&f.media.filter(n=>!!n.src).length===1,'original can resume on the same selection with one decoder');
 }finally{f.pool.stop();}
});
await fault('cold-generated-read-failure-requests-original-without-reopening',async()=>{
 const generated={...frame,entry:{...frame.entry,assetId:'generated',reducedPlayback:true,recoverOriginal:true}};
 const original={...frame,entry:{...frame.entry,assetId:'original',url:'http://fixture/original.webm'}};
 for(const code of [2,4]){
  const f=faultFixture('normal',generated);try{
   f.show();const old=f.error(code);for(let i=0;i<40;i++)old.fire('error');
   check(f.failed.length===1&&f.temporaryFailures[0]&&f.failed[0].entry.assetId==='generated','cold read failure reports one temporary fallback immediately');
   check(f.created()===1&&!old.src&&old.paused&&f.timers.size===1,'cold read failure releases the decoder and waits for the original without scheduling a reopen');
   const retry=[...f.timers.values()][0];f.show();await f.advance(1999);check(f.created()===1&&f.failed.length===1,'repeated temporary-failure context cannot restart the derivative or send early');
   f.pool.show(f.container,{...original,contextSeq:generated.contextSeq});const next=f.ready();await flush();
   await f.advance(1);retry.run();check(f.failed.length===1,'the original cancels a pending or already queued retry');
   check(next.src===original.entry.url&&!next.paused&&f.media.filter(n=>!!n.src).length===1,'same context plays the original with one decoder');
  }finally{f.pool.stop();}
 }
 for(const edge of ['hidden','blur','off'] as const){
  const f=faultFixture('normal',generated);try{
   f.show();if(edge==='hidden')f.doc.visibilityState='hidden';else if(edge==='blur')f.setFocus(false);else f.setAllowed(false);
   const n=f.error(4);check(!n.src&&n.paused&&f.failed.length===0&&f.timers.size===0,'cold read failure cannot request the original after '+edge);
  }finally{f.pool.stop();}
 }
});
await fault('win5-141921-buffered-seek-still-requires-original',async()=>{
 const generated={...frame,appId:'4167791958',contextSeq:18,entry:{...frame.entry,assetId:'generated',reducedPlayback:true,recoverOriginal:true}};
 const recovery:any[]=[],f=faultFixture('normal',generated,undefined,{recovering:(_,detail)=>recovery.push(detail)});
 try{
  f.show();const old=f.media[0];let reads=0;
  const range={length:1,start:()=>0,end:()=>old.duration};
  for(const key of ['buffered','seekable'])Object.defineProperty(old,key,{get(){++reads;return range;}});
  await f.advance(12);old.networkState=1;old.readyState=1;old.seeking=true;old.fire('loadedmetadata');
  await f.advance(887);
  check(reads===0&&!!old.src&&!f.failed.length,'no range sampling before the original deadline');
  await f.advance(1);
  const state=recovery[0]?.startupMediaState;
  check(reads===2&&state?.networkState===1&&state.seeking&&state.bufferedAtTarget&&state.seekableAtTarget,'idle network and buffered bytes do not establish completed seek');
  check(!old.src&&f.temporaryFailures.length===1&&f.temporaryFailures[0],'release and hand off once without quarantining the asset');
  await f.advance(14);
  f.pool.show(f.container,{...generated,entry:{...frame.entry,assetId:'original',url:'http://fixture/original.mp4'}});
  const original=f.ready();await flush();
  old.seeking=false;old.readyState=4;old.fire('seeked');old.fire('playing');
  check(original.style.visibility==='visible'&&!original.paused&&f.media.filter(n=>!!n.src).length===1&&f.plays()===1,'late derivative events leave only the original playing');
 }finally{f.pool.stop();}
});
await fault('win5-baseball-slow-generated-start-requests-one-temporary-original',async()=>{
 const generated={...frame,appId:'4128400',entry:{...frame.entry,assetId:'generated',reducedPlayback:true,recoverOriginal:true}};
 const original={...frame,appId:generated.appId,entry:{...frame.entry,assetId:'original',url:'http://fixture/original.mp4'}};
 for(const phase of ['metadata','seek','frame'] as const){
  const recovery:any[]=[],f=faultFixture('normal',generated,undefined,{recovering:(_frame,detail)=>recovery.push(detail)});
  try{
   f.show();const old=f.media[0];
    let rangeReads=0,rangeStarts=0;
    old.networkState=2;
    old.load=()=>{old.networkState=0;old.seeking=false;};
    const ranges=(values:number[][])=>()=>{
     if(!old.src)throw Error('media ranges are not readable after source release');
     ++rangeReads;
     return {length:values.length,start:(i:number)=>{++rangeStarts;return values[i][0];},end:(i:number)=>values[i][1]};
    };
   if(phase!=='metadata'){await f.advance(140);old.seeking=true;old.readyState=1;old.fire('loadedmetadata');}
   if(phase==='frame'){await f.advance(140);old.seeking=false;old.fire('seeked');}
    const target=old.currentTime;
    Object.defineProperties(old,{
     seekable:{get:ranges(phase==='frame'?Array.from({length:9},(_,i)=>[target+2+i*2,target+3+i*2]):[[0,target+1]])},
     buffered:{get:ranges(phase==='frame'?[[target-.25,target+.25]]:[[target+1,target+2]])},
    });
   await f.advance(899-(phase==='metadata'?0:phase==='seek'?140:280));
   check(!!old.src&&f.failed.length===0&&f.timers.size===1,'cold watchdog waits until the deadline: '+phase);
    check(rangeReads===0,'normal startup does not inspect media ranges: '+phase);
   await f.advance(1);
   check(!old.src&&old.paused&&f.created()===1&&f.timers.size===1&&f.temporaryFailures.length===1&&f.temporaryFailures[0],'slow derivative retires before the one temporary handoff: '+phase);
   check(recovery[0]?.reason==='derivative-startup-timeout'&&recovery[0]?.prepareMs===900&&recovery[0]?.metadataMs===(phase==='metadata'?null:140)&&recovery[0]?.seekedMs===(phase==='frame'?280:null),'one bounded receipt identifies the last completed stage: '+phase);
   check(recovery[0]?.seekTargetS===(phase==='metadata'?null:Math.round(old.currentTime*1000)/1000),'a sampled target is logged only after metadata: '+phase);
    const state=recovery[0]?.startupMediaState;
    check(recovery.length===1&&state?.networkState===2&&state?.seeking===(phase==='seek')&&old.networkState===0,'cold timeout records media state before releasing the source: '+phase);
    check(!Object.hasOwn(recovery[0],'fallbackReportSent'),'unspecified callback result is not claimed as a transmission: '+phase);
    check(state?.seekableAtTarget===(phase==='seek'?true:null)&&state?.bufferedAtTarget===(phase==='metadata'?null:phase==='frame'),'bounded range evidence distinguishes known misses from unknown: '+phase);
    check(rangeReads===(phase==='metadata'?0:2)&&rangeStarts===(phase==='metadata'?0:phase==='seek'?2:9),'inspect at most eight entries per range, once at timeout: '+phase);
   old.readyState=2;old.fire('canplay');old.fire('seeked');f.show();
   check(f.plays()===0&&f.created()===1&&f.failed.length===1,'late old readiness and the same frame cannot reopen a retired derivative');
   f.pool.show(f.container,original);const next=f.ready();await flush();
   check(next.src===original.entry.url&&!next.paused&&f.media.filter(n=>!!n.src).length===1,'original opens in the same selection with one source');
  }finally{f.pool.stop();}
 }
 for(const accepted of [true,false]){
  const recovery:any[]=[],attempts:number[]=[];
  const f=faultFixture('normal',generated,undefined,{recovering:(_frame,detail)=>recovery.push(detail)},value=>{attempts.push(value.contextSeq);return accepted;});
  try{
   f.show();await f.advance(900);
   check(recovery.length===1&&recovery[0]?.fallbackReportSent===accepted,'cold timeout receipt carries the original local send result: '+accepted);
    const delay=accepted?2000:500;
    f.show();await f.advance(delay-1);
    check(attempts.length===1&&f.created()===1&&f.timers.size===1,'the fallback window waits without reopening the derivative: '+accepted);
    await f.advance(1);await f.advance(60000);
    check(attempts.join(',')===[generated.contextSeq,generated.contextSeq].join(',')&&f.created()===1&&f.timers.size===0,'one exact temporary retry, then idle even without an answer: '+accepted);
    // The host can discard the old handoff as the visible context advances.
    if(accepted){
     const nextSeq=generated.contextSeq+1;
     const legacy={...generated,contextSeq:nextSeq,entry:{...generated.entry,recoverOriginal:undefined}};
     f.pool.show(f.container,legacy);
     check(attempts.length===2,'a newer frame without original recovery cannot request a handoff');
     for(let i=0;i<30;i++){f.show(nextSeq);f.show(generated.contextSeq);}
     check(attempts.join(',')===[generated.contextSeq,generated.contextSeq,nextSeq].join(','),'fresh exact derivative renews the handoff once');
     check(f.created()===1&&f.timers.size===1,'renewing the handoff owns one response window and no decoder');
     f.pool.show(f.container,{...original,contextSeq:nextSeq});
     const n=f.ready();await flush();
     check(n.src===original.entry.url&&!n.paused&&f.media.filter(node=>!!node.src).length===1,'the original plays when the renewed handoff is answered');
    }
  }finally{f.pool.stop();}
 }
  for(const edge of ['hidden','blur','off','stop','new-seq'] as const){
   const f=faultFixture('normal',generated,undefined,undefined,()=>true);
   try{
    f.show();await f.advance(900);const timer=[...f.timers.values()][0];
    check(f.failed.length===1&&timer?.delay===2000,'one retry armed before '+edge);
    if(edge==='hidden')f.doc.visibilityState='hidden';
    else if(edge==='blur')f.setFocus(false);
    else if(edge==='off')f.setAllowed(false);
    else if(edge==='stop')f.pool.stop();
    else f.show(generated.contextSeq+1);
    if(edge==='stop'||edge==='new-seq')timer.run();else await f.advance(2000);
    check(f.failed.length===(edge==='new-seq'?2:1)&&f.created()===1,'retired callback cannot report or reopen the old selection: '+edge);
    check(f.timers.size===(edge==='new-seq'?1:0),'only the fresh selected sequence can retain a timer: '+edge);
   }finally{f.pool.stop();}
  }
 });
 await fault('ready-derivative-wins-at-deadline-and-keeps-normal-progress-watch',async()=>{
 for(const variant of ['derivative','original','legacy-derivative'] as const)for(const queued of [false,true]){
  const timeout=variant==='derivative'?900:15000;
  const selected=variant==='original'?frame:{...frame,entry:{...frame.entry,reducedPlayback:true,recoverOriginal:variant==='derivative'}};
  const timings:any[]=[],recoveries:any[]=[],f=faultFixture('normal',selected,undefined,{presented:(_frame,detail)=>timings.push(detail),recovering:(_frame,detail)=>recoveries.push(detail)});
  try{
   f.show();const n=f.media[0];await f.advance(175);n.readyState=1;n.fire('loadedmetadata');n.seeking=true;
   await f.advance(timeout-176);n.seeking=false;n.readyState=2;if(!queued){n.fire('seeked');await flush();}await f.advance(1);
   check(f.failed.length===0&&recoveries.length===0&&f.created()===1&&f.plays()===1&&!n.paused&&!!n.src&&f.timers.size===1,'already prepared variant is not replaced: '+variant+' queued='+queued);
   check(timings[0]?.prepareMs===(queued?timeout:timeout-1)&&timings[0]?.metadataMs===175&&timings[0]?.seekedMs===(queued?null:timeout-1),'ready receipt is measured from the same decoder');
   check(timings[0]?.seekTargetS===Math.round(n.currentTime*1000)/1000,'first ready receipt identifies the exact sampled seek');
   check([...f.timers.values()][0].delay===(variant!=='derivative'&&!queued?14999:15000),'only the normal progress watch survives reveal');
  }finally{f.pool.stop();}
 }
 for(const veto of ['missing-data','pending-seek','media-error','unfocused'] as const){
  const recoveries:any[]=[],f=faultFixture('normal',frame,undefined,{recovering:(_frame,detail)=>recoveries.push(detail)});
  try{
   f.show();const n=f.media[0];n.fire('loadedmetadata');n.readyState=veto==='missing-data'?1:2;n.seeking=veto==='pending-seek';
   if(veto==='media-error')n.error={code:3};
   if(veto==='unfocused')f.setFocus(false);
   await f.advance(15000);
   check(f.plays()===0&&f.created()===1&&!n.src&&f.failed.length===0,'the deadline cannot reveal an unready or inadmissible decoder: '+veto);
   check(veto==='unfocused'?recoveries.length===0&&f.timers.size===0:recoveries.length===1&&f.timers.size===1&&[...f.timers.values()][0].delay===500,'only an admitted stall keeps the original retry: '+veto);
  }finally{f.pool.stop();}
 }
});
await fault('cold-deadline-cannot-fallback-offscreen-or-on-legacy-host',async()=>{
 const generated={...frame,entry:{...frame.entry,reducedPlayback:true,recoverOriginal:true}};
 for(const edge of ['hidden','blur','off','switch'] as const){
  const f=faultFixture('normal',generated);try{
   f.show();const old=f.media[0];await f.advance(875);
   if(edge==='hidden')f.doc.visibilityState='hidden';else if(edge==='blur')f.setFocus(false);else if(edge==='off')f.setAllowed(false);else f.show(2,'new');
   await f.advance(25);check(!old.src&&f.failed.length===0,'retired selection never asks for the original: '+edge);
  }finally{f.pool.stop();}
 }
 for(const entry of [frame.entry,{...frame.entry,reducedPlayback:true}]){
  const f=faultFixture('normal',{...frame,entry});try{f.show();await f.advance(900);check(f.failed.length===0&&[...f.timers.values()][0].delay===15000,'original and legacy hosts keep their existing startup watch');}finally{f.pool.stop();}
 }
});
for(const cause of ['original-timeout','reduced-timeout','network-error','settled']){
 await fault('reopen-position-'+cause,async()=>{
  const reduced=cause==='reduced-timeout';
  const f=faultFixture('normal',reduced?{...frame,entry:{...frame.entry,reducedPlayback:true,recoverOriginal:true}}:frame);
  try{
   f.show();const n=f.ready();await flush();
   n.currentTime=30;n.fire('timeupdate');n.currentTime=42;n.fire('timeupdate');
   n.seeking=true;n.currentTime=89;n.fire('seeking');
   if(cause==='settled'){n.seeking=false;n.fire('seeked');}
   if(cause.endsWith('timeout'))await f.advance(reduced?5000:15000);
   else f.error(2);
   check(!n.src&&f.timers.size===1,'a failed seek releases one decoder');
   await f.advance(500);const next=f.ready();await flush();
   check(next.currentTime===(cause==='settled'?89:42),'reopen ignores unconfirmed seek destination: '+next.currentTime);
   check(f.created()===2&&!next.paused&&!f.failed.length,'only one local retry, no asset invalidation');
  }finally{f.pool.stop();}
 });
}
await fault('warm-generated-seek-hang-requests-one-temporary-original',async()=>{
 const f=faultFixture('normal',{...frame,entry:{...frame.entry,reducedPlayback:true,recoverOriginal:true}});
 try{
  f.show();let n=f.ready();await flush();n.seeking=true;n.fire('seeking');
  await f.advance(1000);n.seeking=false;n.currentTime+=1;n.fire('timeupdate');
  await f.advance(4000);check(!!n.src&&!f.failed.length,'completed seek does not reopen');
  n.seeking=true;n.fire('seeking');await f.advance(4999);
  check(!!n.src&&f.timers.size===1,'warm seek retains one bounded watchdog');
  await f.advance(1);check(!n.src&&f.timers.size===1,'stalled seek releases its decoder');
  await f.advance(500);n=f.error(4);
   check(f.temporaryFailures.length===1&&f.temporaryFailures[0]&&!n.src&&f.timers.size===1,'reopen refusal requests the transient original and retains one retry window');
 }finally{f.pool.stop();}
});
await fault('tmnt-current-mediaerror-3-reports-once-with-latest-tuple',async()=>{
 const f=faultFixture('normal',tmntIncident.frame,tmntIncident.metadata);try{
  f.show();for(let attempt=0;attempt<3;attempt++){f.ready();if(attempt===2)f.show(99);const n=f.error(3);for(let i=0;i<100;i++)n.fire('error');await flush();if(attempt<2){check(f.failed.length===0&&f.timers.size===1,'hard media errors also get both local reopen attempts');await f.advance([500,2000][attempt]);}}
  check(f.failed.length===1&&f.timers.size===0,'current decode error reports exactly once after both local retries');
  const value=f.failed[0];check(value.appId==='1361510'&&value.contextSeq===99&&value.entry.assetId===tmntIncident.assetId&&value.entry.bindingRevision===6,'hard failure preserves the latest context and exact asset/binding CAS tuple');
  for(let i=0;i<100;i++){f.show(100+i);for(const n of f.media)n.fire('error');}check(f.failed.length===1&&f.created()===3,'same terminal hard-error tuple never reports twice');
  await f.advance(200);f.show(300,'another-asset');await f.advance(200);f.show(301);check(f.created()===5&&!!f.media.at(-1).src,'leaving and later reselecting the same game can open it again');
 }finally{f.pool.stop();}
});
await fault('terminal-decode-during-revalidation-reports-on-fresh-same-binding-only',async()=>{
 for(const outcome of ['same-binding','changed-binding','changed-app','off'] as const){
  let acceptedSeq=1;const attempts:number[]=[];
  const f=faultFixture('normal',frame,undefined,undefined,value=>{attempts.push(value.contextSeq);return value.contextSeq===acceptedSeq;});
  try{
   f.show();f.error(3);await f.advance(500);f.error(3);await f.advance(2000);f.ready();await flush();
   acceptedSeq=2;const old=f.error(3);
   for(let i=0;i<30;i++){f.show(1);old.fire('error');}
   check(attempts.join(',')==='1'&&f.failed.length===0&&f.timers.size===0&&f.media.every(n=>!n.src&&n.paused),'stale failure leaves native fallback without reopening or resending');
   if(outcome==='off'){f.setAllowed(false);f.pool.stop();}
   if(outcome==='changed-binding'||outcome==='changed-app'){
    const replacement={...frame,contextSeq:2,appId:outcome==='changed-app'?'1091500':frame.appId,entry:{...frame.entry,bindingRevision:outcome==='changed-binding'?2:1}};
    f.pool.show(f.container,replacement);
   }else f.show(2);
   if(outcome==='same-binding'){
    for(let i=0;i<30;i++)f.show(2+i);
    check(attempts.join(',')==='1,2'&&f.failed[0]?.contextSeq===2&&f.failed[0]?.entry.bindingRevision===1,'only the renewed exact binding receives the deferred terminal report');
    check(f.created()===3&&f.timers.size===0,'the deferred report opens no decoder or timer');
   }else check(attempts.join(',')==='1'&&f.failed.length===0,'superseded or disabled selection cannot report a deferred failure: '+outcome);
  }finally{f.pool.stop();}
 }
});
await fault('transient-cooldown-repeats-at-one-minute-without-refilling-fast-budget',async()=>{
 const f=faultFixture('normal',tmntIncident.frame,tmntIncident.metadata);try{
  f.show();for(let i=0;i<3;i++){f.error(2);if(i<2)await f.advance([500,2000][i]);}
  for(let i=0;i<3;i++){check(f.timers.size===1&&[...f.timers.values()][0].delay===60000,'only one low frequency timer survives each unsuccessful attempt');await f.advance(60000);f.ready();f.error(2);}
  check(f.created()===6&&f.failed.length===0,'repeated foreground retries do not regrant the quick budget or invalidate media');
 }finally{f.pool.stop();}
});
await fault('cooldown-requires-thirty-seconds-of-real-progress-to-reset-fast-budget',async()=>{
 const f=faultFixture();try{
  f.show();for(let i=0;i<3;i++){f.error(2);if(i<2)await f.advance([500,2000][i]);}await f.advance(60000);let n=f.ready();await flush();n.currentTime=10;n.fire('timeupdate');
  for(let i=1;i<=5;i++){await f.advance(5000);n.currentTime=10+i;n.fire('timeupdate');}await f.advance(4999);n.currentTime=16;n.fire('timeupdate');f.error(2);
  check([...f.timers.values()][0].delay===60000&&f.failed.length===0,'29.999 seconds of observed progress cannot refill quick retries');
  await f.advance(60000);n=f.ready();await flush();n.currentTime=10;n.fire('timeupdate');
  const created=f.created();
  for(let i=1;i<=6;i++){
   await f.advance(3500);n.fire('waiting');await f.advance(1500);n.currentTime=10+i;n.fire('timeupdate');
   check(f.created()===created&&!!n.src&&f.timers.size===1,'short recovered stalls keep the current decoder and one watch');
  }
  f.error(2);check(f.timers.size===1&&f.failed.length===0,'transient error retains one retry');
  const delayAfterStalls=[...f.timers.values()][0].delay;
  assert.equal(delayAfterStalls,60000,'short interruptions cannot refill quick retries from pre-stall time; actual delay '+delayAfterStalls+'ms');
  await f.advance(60000);n=f.ready();await flush();n.currentTime=10;n.fire('timeupdate');for(let i=1;i<=6;i++){await f.advance(5000);n.currentTime=10+i;n.fire('timeupdate');}
  f.error(2);check(f.timers.size===1&&[...f.timers.values()][0].delay===500&&f.failed.length===0,'thirty seconds of real progress alone restores the first quick retry');
 }finally{f.pool.stop();}
});
await fault('cooldown-hidden-off-blur-stop-and-new-selection-revoke-queued-callbacks',async()=>{
 for(const cause of ['hidden','off','blur','stop','selection'] as const){const f=faultFixture();try{
  f.show();for(let i=0;i<3;i++){f.error(2);if(i<2)await f.advance([500,2000][i]);}const late=[...f.timers.values()][0].run;
  if(cause==='hidden'){f.doc.visibilityState='hidden';f.show();}else if(cause==='off'){f.setAllowed(false);f.pool.stop();}else if(cause==='blur'){f.setFocus(false);f.show();}else if(cause==='stop')f.pool.stop();else f.show(50,'replacement');
  const created=f.created(),timer=[...f.timers.keys()][0];late();await flush();check(f.created()===created&&f.failed.length===0,'cancelled cooldown cannot reopen the preceding selection: '+cause);
  if(cause==='selection')check(f.timers.size===1&&[...f.timers.keys()][0]===timer,'old cooldown cannot erase or replace new selection deadline');else check(f.timers.size===0&&f.media.every(n=>!n.src&&n.paused),'withdrawn foreground ownership immediately has zero media/timers');
  f.pool.stop();await f.advance(120000);late();check(f.created()===created&&f.timers.size===0&&f.failed.length===0,'stopped owner stays dormant beyond old cooldown deadline');
 }finally{f.pool.stop();}}
});
await fault('late-play-rejection-and-old-hard-mediaerror-cannot-poison-current-tuple',async()=>{
 const f=faultFixture('pending');try{
  f.show();const old=f.ready();await flush();await f.advance(15500);const n=f.ready();await flush();const timer=[...f.timers.keys()][0];old.error={code:3};old.rejectPlay(Error('late old play rejection'));for(const event of ['error','loadedmetadata','canplay','seeked','timeupdate'])old.fire(event);await flush();
  check(f.media.at(-1)===n&&!!n.src&&f.failed.length===0&&f.timers.size===1&&[...f.timers.keys()][0]===timer,'retired node events and rejected promise cannot fail the new decoder or steal its timer');
 }finally{f.pool.stop();}
});
await fault('normal-end-loops-and-seeking-without-mediaerror-never-declares-corruption',async()=>{
 const f=faultFixture('normal',tmntIncident.frame,tmntIncident.metadata);try{f.show();const n=f.ready();await flush();n.currentTime=77;n.fire('ended');n.fire('timeupdate');check(n.currentTime===8&&f.failed.length===0,'normal full-video end returns to intro boundary without a failure');n.seeking=true;await f.advance(15000);check(f.failed.length===0&&f.timers.size===1&&[...f.timers.values()][0].delay===500,'seek timeout is only a local retry');}finally{f.pool.stop();}
});
await fault('steady-loop-reads-position-once-and-honors-duration-changes',async()=>{
 const f=faultFixture('normal',tmntIncident.frame,tmntIncident.metadata);
 const stringify=JSON.stringify,assetUrl=tmntIncident.frame.entry.url;
  let selections=0,styles=0;
 JSON.stringify=(value:unknown,...rest:unknown[])=>{
  if(Array.isArray(value)&&value[4]===assetUrl)++selections;
   if(Array.isArray(value)&&value.length===3&&value[0]==='cover'&&typeof value[1]==='string'&&typeof value[2]==='string')++styles;
  return Reflect.apply(stringify,JSON,[value,...rest]);
 };
 try{
  f.show();const n=f.ready();await flush();let position=50,reads=0;const writes:number[]=[];
   check(n.style.objectFit==='cover'&&n.style.opacity==='0.64'&&n.style.filter==='none','initial appearance reaches the selected decoder');
   const initialKeys=selections,initialStyles=styles,originalWatch=[...f.timers.keys()][0],styleWrites:string[]=[];
   n.style=new Proxy(n.style,{set:(target:any,property,value)=>{if(['objectFit','opacity','filter'].includes(String(property)))styleWrites.push(String(property));return Reflect.set(target,property,value);}});
  for(let i=0;i<256;i++)f.show(7+i);
   const renderKeys=selections-initialKeys,renderStyles=styles-initialStyles;
  check(f.created()===1&&f.plays()===1&&f.timers.has(originalWatch),'same-video offers preserve the active decoder and progress deadline');
   check(!styleWrites.length,'same appearance offers do not write video CSS');
  Object.defineProperty(n,'currentTime',{get:()=>{++reads;return position;},set:(value:number)=>{writes.push(value);position=value;}});
  const watch=f.scheduled();
  for(let i=0;i<256;i++){position=50+i*.04;n.fire('timeupdate');}
  const steadyReads=reads;
  check(!writes.length&&f.created()===1&&f.scheduled()===watch,'steady progress does not seek, restart or rearm');
  n.duration=52;n.fire('timeupdate');
  check(writes.length===1&&position===8,'a shorter finite duration still updates the loop end');
  n.duration=Number.NaN;position=3;n.fire('timeupdate');n.fire('timeupdate');
  check(writes.length===1&&position===3,'temporarily unknown duration cannot reuse the old loop boundary');
  n.duration=7;position=7;n.fire('timeupdate');
  check(writes.length===2&&position===0,'a clip shorter than its intro still loops from zero');
  n.duration=77;position=77;n.fire('timeupdate');
  check(writes.length===3&&position===8&&f.created()===1&&!f.failed.length,'restored duration restores the original intro on the same decoder');
  check(steadyReads===256,`steady loop used ${steadyReads} position reads for 256 updates`);
  const beforeRetry=selections;f.error(2);await f.advance(500);const retried=f.ready();await flush();
  const retryKeys=selections-beforeRetry;
  check(!n.src&&retried.src===assetUrl&&f.created()===2&&f.plays()===2&&f.timers.size===1,'local recovery still opens the exact selected asset once');
  check(initialKeys===1&&renderKeys===256&&retryKeys===0,`media key serializations: initial ${initialKeys}, 256 offers ${renderKeys}, retry ${retryKeys}`);
   check(retried.style.objectFit==='cover'&&retried.style.opacity==='0.64'&&retried.style.filter==='none','replacement decoder applies the current appearance');
   const edited={...tmntIncident.frame,contextSeq:300,opacity:.4,blur:7};
   const retryWatch=[...f.timers.keys()][0];
   f.pool.show(f.container,edited);
   check(retried.style.opacity==='0.4'&&retried.style.filter==='blur(7px)'&&f.created()===2&&f.timers.has(retryWatch),'appearance-only updates keep the decoder and original watch');
   f.pool.show(f.container,{...edited,contextSeq:301,opacity:undefined,blur:0});
   check(retried.style.opacity==='0.64'&&retried.style.filter==='none'&&f.created()===2&&f.timers.has(retryWatch),'resetting appearance applies the defaults without reopening');
   check(initialStyles===0&&renderStyles===0,`appearance serializations: initial ${initialStyles}, 256 offers ${renderStyles}`);
 }finally{JSON.stringify=stringify;f.pool.stop();}
});
await fault('queued-timeupdate-does-not-seek-a-preparing-or-seeking-video',async()=>{
 const f=faultFixture('normal',tmntIncident.frame,tmntIncident.metadata);
 try{
  f.show();const n=f.media[0];let position=0;const seekWrites:number[]=[];
  Object.defineProperty(n,'currentTime',{get:()=>position,set:(value:number)=>{position=value;seekWrites.push(value);}});
  const watch=f.scheduled();
  // HAVE_METADATA can be visible before the owned loadedmetadata callback.
  n.readyState=1;n.fire('timeupdate');
  const beforeMetadata=seekWrites.length;
  n.fire('loadedmetadata');const target=seekWrites.at(-1)!;
  // A queued event can see the old position while the selected seek is in flight.
  position=0;n.seeking=true;for(let i=0;i<200;i++)n.fire('timeupdate');
  const duringStartup=seekWrites.length-beforeMetadata;
  check(f.plays()===0&&f.scheduled()===watch,'queued updates neither reveal a preparing video nor replace its startup watch');
  position=target;n.readyState=2;n.seeking=false;n.fire('seeked');await flush();
  check(f.plays()===1&&!n.paused&&!!n.src,'the original selected seek still reveals and starts the decoder');
  position=0;n.seeking=true;for(let i=0;i<200;i++)n.fire('timeupdate');
  const duringPlayback=seekWrites.length-beforeMetadata-duringStartup;
  position=77;n.seeking=false;n.fire('timeupdate');
  check(position===8&&seekWrites.at(-1)===8&&f.created()===1&&!f.failed.length,'settled playback still loops at the intro boundary without replacing the decoder');
  check(beforeMetadata===0&&duringStartup===1&&duringPlayback===0,
    `expected only the owned seek before loop correction, got pre-metadata=${beforeMetadata}, startup=${duringStartup}, warm-seeking=${duringPlayback}`);
 }finally{f.pool.stop();}
});

check(faultResults.every(x=>x.ok),'player fault cases failed: '+JSON.stringify(faultResults.filter(x=>!x.ok)));
// The shared document owner survives route teardown without creating timers.
class TrackedEvents extends EventTarget {
 registrations=new Map<string,Set<any>>();
 addEventListener(name:string,listener:any,options?:any){const entries=this.registrations.get(name)||new Set();entries.add(listener);this.registrations.set(name,entries);super.addEventListener(name,listener,options);}
 removeEventListener(name:string,listener:any,options?:any){this.registrations.get(name)?.delete(listener);super.removeEventListener(name,listener,options);}
 count(){return [...this.registrations.values()].reduce((n,s)=>n+s.size,0);}
}
const win:any=new TrackedEvents();win.closed=false;
const pageDoc:any=new TrackedEvents();pageDoc.defaultView=win;pageDoc.visibilityState='visible';pageDoc.hasFocus=()=>true;
const foreground=new WallpaperForeground(pageDoc);let updates=0;let detach=foreground.subscribe(()=>updates++);
check(!foreground.allowed(),'visible DOM focus without current native proof must stay denied');check(foreground.localAllowed(),'local DOM focus may request native proof');foreground.confirmNative(true);check(foreground.allowed(),'current native Big Picture proof admits the visible page');const registrations=win.count()+pageDoc.count();
let focusReads=0;pageDoc.hasFocus=()=>{focusReads++;return true;};
check(foreground.localVeto()===null&&foreground.nativeAdmitted&&focusReads===1,'visibility decision and native proof share a single document focus read');
pageDoc.hasFocus=()=>false;check(foreground.localVeto()==='document-unfocused'&&!foreground.allowed(),'focused window with no document focus retains the local veto');pageDoc.hasFocus=()=>true;
detach();win.dispatchEvent(new Event('blur'));detach=foreground.subscribe(()=>updates++);check(!foreground.allowed(),'new route subscription preserves a blur recorded with no routes');
check(foreground.localVeto()==='window-blurred'&&!foreground.nativeAdmitted,'window blur has a separate reason and revokes native admission');
win.dispatchEvent(new Event('focus'));check(!foreground.allowed(),'window focus alone cannot restore a retired native proof');foreground.confirmNative(true);check(foreground.allowed(),'fresh native proof restores document admission');
pageDoc.dispatchEvent(new Event('freeze'));detach();detach=foreground.subscribe(()=>updates++);check(!foreground.allowed(),'remount cannot erase a document freeze');
check(foreground.localVeto()==='document-suspended','a frozen document reports suspension');
win.dispatchEvent(new Event('focus'));check(!foreground.allowed(),'window focus does not thaw a frozen document');pageDoc.dispatchEvent(new Event('resume'));check(!foreground.allowed(),'resume requires a new native proof');foreground.confirmNative(true);check(foreground.allowed(),'new native proof restores the foreground route');
for(let i=0;i<100;i++){detach();detach=foreground.subscribe(()=>updates++);}check(win.count()+pageDoc.count()===registrations,'one event owner survives repeated route subscriptions');
pageDoc.visibilityState='hidden';pageDoc.dispatchEvent(new Event('visibilitychange'));check(!foreground.allowed(),'hidden document remains blocked with a focused snapshot');pageDoc.visibilityState='visible';pageDoc.dispatchEvent(new Event('visibilitychange'));check(!foreground.allowed(),'visible document cannot reuse hidden-page proof');foreground.confirmNative(true);check(foreground.allowed(),'visible foreground document recovers with current native proof');
pageDoc.visibilityState='hidden';check(foreground.localVeto()==='document-hidden','document hidden is distinct from an unconfirmed native proof');pageDoc.visibilityState='visible';
win.dispatchEvent(new Event('pagehide'));detach();win.dispatchEvent(new Event('pageshow'));check(!foreground.allowed(),'page transition cannot restore an expired proof');foreground.confirmNative(true);check(foreground.allowed(),'current native proof resumes after page transition');
win.dispatchEvent(new Event('blur'));foreground.revalidateFocus(new Event('focusin'));check(!foreground.allowed(),'synthetic controller focus cannot override background blur');
pageDoc.hasFocus=()=>false;foreground.revalidateFocus({isTrusted:true} as Event);check(!foreground.allowed(),'trusted DOM selection without document focus stays paused');
pageDoc.hasFocus=()=>true;foreground.revalidateFocus({isTrusted:true} as Event);check(!foreground.allowed(),'trusted DOM selection cannot grant actual native foreground');foreground.confirmNative(true);check(foreground.allowed(),'fresh native proof recovers the selected route');
win.dispatchEvent(new Event('blur'));pageDoc.visibilityState='hidden';foreground.revalidateFocus({isTrusted:true} as Event);check(!foreground.allowed(),'trusted focus cannot activate a hidden document');
pageDoc.visibilityState='visible';pageDoc.dispatchEvent(new Event('freeze'));foreground.revalidateFocus({isTrusted:true} as Event);check(!foreground.allowed(),'trusted focus cannot thaw a frozen document');pageDoc.dispatchEvent(new Event('resume'));foreground.revalidateFocus({isTrusted:true} as Event);check(!foreground.allowed(),'trusted resumed selection still requires native proof');foreground.confirmNative(true);check(foreground.allowed(),'current native proof recovers after document resume');
const stableUpdates=updates;for(let n=0;n<100;n++)foreground.confirmNative(true);check(updates===stableUpdates,'stable native foreground does not republish or restart player');foreground.confirmNative(false);check(!foreground.allowed(),'native blur vetoes stale affirmative document focus');foreground.confirmNative(true);
const last=updates;foreground.stop();foreground.stop();win.dispatchEvent(new Event('focus'));pageDoc.dispatchEvent(new Event('resume'));check(updates===last&&!foreground.allowed(),'stopped event owner cannot publish or authorize playback');check(win.count()+pageDoc.count()===0,'disposal unregisters all document and window callbacks');
for(const mode of ['exhausted','hidden','frozen','off','stopped','new-blur','delayed-blur'] as const){
 const view:any=new TrackedEvents(),doc:any=new TrackedEvents();
 let focused=mode==='new-blur'||mode==='delayed-blur',forced=0,notifications=0,id=0;const timers=new Map<number,{run:()=>void;ms:number}>(),receipts:(string|null)[]=[];
 view.closed=false;view.setTimeout=(run:()=>void,ms:number)=>{timers.set(++id,{run,ms});return id;};view.clearTimeout=(key:number)=>timers.delete(key);
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const gate=new WallpaperForeground(doc);gate.subscribe(force=>{++notifications;if(force)++forced;});
 focused=false;
 const hint=()=>gate.recheckFromNativeHint(veto=>receipts.push(veto));
 const fire=()=>{const [key,timer]=[...timers][0];timers.delete(key);timer.run();};
 try{
  hint();const late=[...timers.values()][0];for(let n=0;n<20;n++)hint();
  check(timers.size===1&&receipts.length===1,'duplicate hints share one document timer: '+mode);
  if(mode==='exhausted'){
   for(const delay of [250,500,1250]){
    const [key,timer]=[...timers][0];
    const priorReceipts=receipts.length;
    for(let n=0;n<20;n++)view.dispatchEvent(new Event('focus'));
    check(timers.get(key)===timer&&receipts.length===priorReceipts&&!gate.allowed(),
      'unconfirmed focus must not restart the '+delay+'ms check or repeat its receipt: timers='+id+', receipts='+receipts.length);
    for(let n=0;n<20;n++)view.dispatchEvent(new Event('blur'));
    check(timers.size===1&&timers.get(key)===timer&&timer.ms===delay,'duplicate blur neither re-arms nor cancels the finite foreground settlement deadline');fire();
   }
   check(timers.size===0&&forced===0&&!gate.allowed(),'unfocused expiry leaves no poll, request, or native admission');
   check(notifications===0,'60 duplicate blur events do not publish unchanged foreground state');
   gate.confirmNative(true);
   check(timers.size===0&&!gate.nativeAdmitted&&!gate.allowed(),'early proof after expiry cannot replace the parked hint or restart its timer');
   gate.cancelForegroundRecheck();
   gate.confirmNative(true);
   check(gate.nativeAdmitted&&!gate.allowed(),'fresh native proof does not bypass the local blur veto');
   const previous=notifications;
   view.dispatchEvent(new Event('blur'));view.dispatchEvent(new Event('blur'));
   check(notifications===previous+1&&!gate.nativeAdmitted,'blur revokes native proof once even when local focus was already lost');
   continue;
  }
  if(mode==='hidden'){doc.visibilityState='hidden';doc.dispatchEvent(new Event('visibilitychange'));}
  if(mode==='frozen'){doc.dispatchEvent(new Event('freeze'));hint();}
  if(mode==='off')gate.cancelForegroundRecheck();
  if(mode==='stopped')gate.stop();
  if(mode==='new-blur'){
   focused=true;view.dispatchEvent(new Event('blur'));
   focused=false;view.dispatchEvent(new Event('blur'));
   check(notifications===1,'a new blur still publishes immediately, but repeating it does not');
  }
  if(mode==='delayed-blur'){
   const [key,timer]=[...timers][0];
   view.dispatchEvent(new Event('blur'));view.dispatchEvent(new Event('blur'));
   check(notifications===1&&timers.size===1&&timers.get(key)===timer,'blur after document focus loss revokes the local state without discarding or rearming the pending return hint');
   gate.confirmNative(true);
   check(!gate.nativeAdmitted&&forced===0,'an early host reply cannot authorize playback during delayed-blur settlement');
   focused=true;fire();
   check(timers.size===0&&forced===1&&!gate.allowed()&&receipts.at(-1)===null,'settled focus consumes the original hint once and requests fresh proof');
   late.run();check(forced===1,'a stale timer cannot repeat the recovery request');
   gate.confirmNative(true);check(gate.allowed(),'fresh native proof admits settled delayed-blur playback');
   continue;
  }
  focused=true;late.run();
  check(timers.size===0&&forced===0&&!gate.allowed(),'stale callback does no work after a foreground veto or cancellation: '+mode);
  doc.visibilityState='visible';doc.dispatchEvent(new Event(mode==='frozen'?'resume':'visibilitychange'));
  const recover=mode==='hidden'||mode==='frozen';
  check(forced===(recover?1:0)&&!gate.allowed()&&timers.size===0,'only a pending hint on a live returning document requests fresh proof: '+mode);
  if(recover){gate.confirmNative(true);check(gate.allowed(),'fresh native proof admits the recovered document');}
 }finally{gate.stop();}
}
for(const mode of ['restore','expire','off'] as const){
 const view:any=new TrackedEvents(),doc:any=new TrackedEvents();
 let focused=false,forced=0,id=0,mutation=()=>{};
 const timers=new Map<number,{run:()=>void;ms:number}>();
 view.closed=false;view.setTimeout=(run:()=>void,ms:number)=>{timers.set(++id,{run,ms});return id;};view.clearTimeout=(key:number)=>timers.delete(key);
 view.MutationObserver=class{constructor(fn:()=>void){mutation=fn;}observe(){}disconnect(){}};
 doc.defaultView=view;doc.visibilityState='visible';doc.hasFocus=()=>focused;
 const root={ownerDocument:doc,firstElementChild:null as any};
 const cover=(covered:boolean)=>{root.firstElementChild=covered?{id:'ScreensaverPopup',hasAttribute:()=>true}:null;mutation();};
 const gate=new WallpaperForeground(doc);gate.subscribe(force=>{if(force)++forced;});
 const fire=()=>{const [key,timer]=[...timers][0];timers.delete(key);timer.run();};
 try{
  gate.bindNavigation({closest:()=>root} as any);
  gate.recheckFromNativeHint(()=>{});
  for(let i=0;i<3;i++)fire();
  cover(true);
  check(timers.size===0&&forced===0,'covered document stays idle after settlement expired');
  let coveredUpdates=0;
  const off=gate.subscribe(()=>{coveredUpdates++;});
  for(let i=0;i<20;i++)view.dispatchEvent(new Event('focus'));
  off();
  check(coveredUpdates===0&&!gate.allowed(),'screensaver focus cannot republish a covered route');
  cover(false);
  check(timers.size===1&&forced===0&&!gate.allowed(),'saver exit gets one bounded settlement window for a retained hint');
  if(mode==='restore'){
   focused=true;fire();
   check(timers.size===0&&forced===1&&!gate.allowed(),'silent focus settlement restores a request, not admission');
   gate.confirmNative(true);check(gate.allowed(),'fresh native proof admits after saver exit');
  }else if(mode==='off'){
   const late=[...timers.values()][0].run;
   gate.cancelForegroundRecheck();focused=true;late();cover(true);cover(false);
   check(timers.size===0&&forced===0&&!gate.allowed(),'OFF cancels the uncovered window and a stale callback cannot revive it');
  }else{
   for(let i=0;i<3;i++)fire();
   cover(true);cover(false);
   check(timers.size===0&&forced===0&&!gate.allowed(),'another saver cycle cannot refill the same hint budget');
  }
 }finally{gate.stop();}
}
console.log(JSON.stringify({ok:true,canonicalId:'plugins.wallpaper-background',checks,incident:tmntIncident,faultCases:faultResults,mixedStallWatch,scope:'production full-video range, foreground guard and bounded player fault recovery with virtual time/inert media events; no network or Steam'}));
