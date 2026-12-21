import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {strict as assert} from 'node:assert';
import {startSteamWallpaperHost,resolveWallpaperTarget,steamWallpaperForegroundAllowed} from '../src/bridge/steamWallpaperHost';
import {SharedGameMedia,type GameMediaEntry,type SteamMediaDemand} from '../src/bridge/sharedGameMedia';
import type {MirrorPeer} from '../src/bridge/deckyMirrorRelay';
import {IpcPostError,IpcRemoteError,IpcTimeoutError} from '../src/bridge/ipc';
import {subscribeGameMediaResume} from '../src/bridge/gameMediaPreparationPolicy';
import {beginSharedPowerLifecycleReadback,createSharedPowerLifecycleSource,getSharedPowerLifecycle,onSharedPowerLifecycle} from '../src/bridge/powerLifecycleState';
import {MirrorClient} from '../decky-plugin/src/mirrorClient';
const caseArgs=process.argv.filter(arg=>arg.startsWith('--case='));
assert.ok(caseArgs.length<=1&&(!caseArgs.length||caseArgs[0].length>7&&!process.argv.includes('--stability-recovery')),'one nonempty exact case without recovery mode');
const exactCase=caseArgs.length?caseArgs[0].slice(7):null;
const stabilityRecoveryOnly=process.argv.includes('--stability-recovery');const stabilityRecoveryRows:Array<{name:string;ok:boolean;error?:string}>=[];
let cases=0,checks=0;const same=(a:unknown,b:unknown,label:string)=>{checks++;assert.deepEqual(a,b,label);};
const settle=()=>new Promise<void>(resolve=>setImmediate(resolve));
const entry=(id=570,revision=1):GameMediaEntry=>({key:'steam-'+id,appId:id,bindingRevision:revision,status:'ready',ready:true,asset:{id:'asset-'+id,revision:String(revision),kind:'video',extension:'mp4',mime:'video/mp4',bytes:120},url:'http://fixture/'+id,playback:{start:8,end:38,fit:'cover'}});
const pairedEntry=(id=570,revision=1):GameMediaEntry=>({...entry(id,revision),staticReady:true,dynamicReady:true});
const nativeProof=(extra:any={})=>({source:'native-steam-bigpicture-foreground',known:true,foreground:true,current:true,mode:'bigpicture',pid:77,birth:'12345',window:'789',ownerEpoch:'focus-1',revision:1,reason:'verified',...extra});
function fixture(options:{automaticPreparationEnabled?:()=>boolean;retryWhen?:SharedGameMedia["retryWhen"];now?:()=>number;foreground?:unknown;foregroundRead?: (signal?:AbortSignal)=>Promise<unknown>;startReady?:boolean;startAttached?:boolean;lookup?:(target:any)=>Promise<GameMediaEntry>;ensure?:(target:any,demand?:SteamMediaDemand)=>Promise<GameMediaEntry>;shortcut?:any;shortcutRead?:()=>Promise<any>;nativePower?:boolean;readPower?:typeof getSharedPowerLifecycle;playbackFailed?:SharedGameMedia['playbackFailed'];reply?:(message:any,options:any)=>Promise<boolean>}={},
 shared?:ReturnType<typeof createSharedPowerLifecycleSource>){
 const start=(ports:Parameters<typeof startSteamWallpaperHost>[0])=>startSteamWallpaperHost({...ports,
  ...(options.now?{now:options.now}:{}),
  media:{...ports.media!,automaticPreparationEnabled:options.automaticPreparationEnabled,
   retryWhen:options.retryWhen??(at=>{calls.push({command:'retryWhen',at});})},
  ...(options.readPower?{readPower:options.readPower}:{}),...(shared?{
  onPower:(listener,onReadyRecheck)=>shared.onSharedPowerLifecycle(listener,{observeSuspendSerial:true,observeNotificationSequence:true,observePublicationRevision:true,onReadyRecheck}),
  readPower:options.readPower??shared.getSharedPowerLifecycle,
 }:{})});
 let foregroundChanged:(value:unknown)=>void=()=>{};
 let extension:any,changed:(reason:string,key?:string)=>void=()=>{},resumed:(event:{generation?:number})=>void=()=>{},enabled=true;let opacity=.64;let current=entry();
 let timerId=0,deliveryClock=0;const timers=new Map<number,{fn:()=>void;ms:number;at:number}>();const frames:any[]=[],calls:any[]=[],failures:any[]=[];const peer:MirrorPeer={connection:'1',runId:'a'.repeat(32)};
 const host=start({...({deliveryNow:()=>deliveryClock,schedule:(fn:()=>void,ms:number)=>{timers.set(++timerId,{fn,ms,at:deliveryClock+ms});return timerId;},cancel:(id:number)=>timers.delete(id)} as any),...(!options.nativePower?{onResume:(handler:(event:{generation?:number})=>void)=>{resumed=handler;return()=>{resumed=()=>{};};}}:{}),readForeground:async(signal?:AbortSignal)=>{calls.push({command:'foreground-read'});return options.foregroundRead?options.foregroundRead(signal):options.foreground===undefined?nativeProof():options.foreground;},onForeground:handler=>{foregroundChanged=handler;return()=>{foregroundChanged=()=>{};};},enabled:()=>enabled,inventory:()=>{calls.push({command:'inventory'});},appearance:()=>({opacity,blur:0}),register:(value:any)=>{extension=value;return()=>extension=null;},invoke:(async(command:string,args:any,invokeOptions:any)=>{calls.push({command,args,options:invokeOptions});if(command==='deckySidebar.mirrorReply'){frames.push(args.message);return options.reply?options.reply(args.message,invokeOptions):true;}if(command==='gameMedia.shortcut')return options.shortcutRead?options.shortcutRead():options.shortcut||{executable:'G:/Games/local.exe',name:'Local Game',shortcutAppId:'4131894616',steamAccount:'17'};throw Error(command);}) as any,media:{selectSteamTarget:target=>{calls.push({command:'selectSteamTarget',target});},lookup:async (target,demand)=>{calls.push({command:'lookup',target,demand});return options.lookup?options.lookup(target):{...current};},ensure:async (target,_consumer,_priority,_complete,demand)=>{calls.push({command:'ensure',target,demand});return options.ensure?options.ensure(target,demand):{...current};},subscribe:fn=>{changed=fn;return()=>{changed=()=>{};};},playbackFailed:async (value,demand,permit)=>{failures.push(value);return options.playbackFailed?options.playbackFailed(value,demand,permit):{...current};}}});
 const context=(id='570',seq=1,visible=true,other={})=>extension.request({...peer,...other,request:{command:'wallpaper.context',runId:peer.runId,contextSeq:seq,appId:id,name:'Fixture',visible,...(other as any).request}});
 if(options.startReady!==false)host.ready();if(options.startAttached!==false)extension.connected(peer);
 return {host,frames,calls,failures,context,peer,timers,foreground:(value:unknown)=>foregroundChanged(value),fire:async()=>{const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];assert.ok(next,'missing wallpaper delivery recovery timer');timers.delete(next[0]);deliveryClock=next[1].at;next[1].fn();await settle();},resume:(generation:number)=>resumed({generation}),status:(args:any)=>extension.request({...peer,request:{command:'wallpaper.status',runId:peer.runId,...args}}),change:(reason='asset',key?:string)=>changed(reason,key),connect:(value=peer)=>extension.connected(value),enable:(value:boolean)=>{enabled=value;},appearance:(value:number)=>{opacity=value;},setEntry:(value:GameMediaEntry)=>{current=value;},output:()=>frames.filter(f=>f.type==='wallpaper'&&f.contextSeq>0)};
}
async function run(name:string,fn:()=>Promise<void>){if(exactCase!==null&&name!==exactCase)return;if(stabilityRecoveryOnly&&!name.startsWith('R18 recovery:'))return;if(!stabilityRecoveryOnly){await fn();cases++;console.log('PASS '+name);return;}try{await fn();stabilityRecoveryRows.push({name,ok:true});console.log('PASS '+name);}catch(error){stabilityRecoveryRows.push({name,ok:false,error:String(error instanceof Error?error.message:error)});console.log('FAIL '+name);}cases++;}
await run('replacement wallpaper host recovers its first withdrawn Ready context without a new edge',async()=>{
 for(const mode of ['ready','ready-late','power-late','disabled','native-veto','visible-first','without-ready','superseded-peer'] as const){
  const previous=(globalThis as any).window;
  if(mode==='power-late')(globalThis as any).window=new EventTarget();
  const f=fixture({startReady:mode!=='ready-late'&&mode!=='superseded-peer',nativePower:mode==='power-late',foreground:nativeProof({revision:17,foreground:mode!=='native-veto'})});
  const hints=()=>f.frames.filter(m=>m.type==='wallpaper-foreground-hint');
  const reads=()=>f.calls.filter(c=>c.command==='foreground-read').length;
  const media=()=>f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length;
  try{
   if(mode==='disabled')f.enable(false);
   if(mode==='superseded-peer')f.connect({...f.peer,connection:'obsolete'});
   f.context('570',1,mode==='visible-first',{...(mode==='superseded-peer'?{connection:'obsolete'}:{}),request:{requestReady:mode!=='without-ready'}});
   if(mode==='superseded-peer'){f.connect();f.host.ready();}
   if(mode==='ready-late'||mode==='power-late'){await settle();same(reads(),0,`${mode}: no read before admission`);}
   if(mode==='ready-late')f.host.ready();
   if(mode==='power-late')window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{phase:'ready',generation:1,known:true,hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:1,publicationRevision:1}}));
   await settle();
   const shouldProbe=['ready','ready-late','power-late','native-veto'].includes(mode);
   const shouldPrompt=shouldProbe&&mode!=='native-veto';
   same(reads(),shouldProbe||mode==='visible-first'?1:0,`${mode}: only one relevant foreground check`);
   same(hints().map(m=>m.hintRevision),shouldPrompt?[17]:[],`${mode}: only a current foreground prompts`);
   if(mode==='visible-first')continue;
   same(media(),0,`${mode}: withdrawn context reads no media`);
   for(let seq=2;seq<=12;seq++)f.context('570',seq,false,{...(mode==='superseded-peer'?{connection:'obsolete'}:{}),request:{requestReady:true}});
   await settle();same(reads(),shouldProbe?1:0,`${mode}: repeated hidden handshakes cannot re-arm`);
   same(f.timers.size,0,`${mode}: no resident recheck timer`);
   if(shouldPrompt){f.context('570',13,true);await settle();same(f.output().at(-1)?.entry?.assetId,'asset-570',`${mode}: fresh visible context recovers playback`);}
  }finally{f.host.stop();(globalThis as any).window=previous;}
 }
 for(const invalidation of ['peer','native-veto','disabled'] as const){
  let release!:(proof:unknown)=>void;
  const f=fixture({foregroundRead:()=>new Promise(resolve=>{release=resolve;})});
  try{
   f.context('570',1,false,{request:{requestReady:true}});await settle();
   same(f.calls.filter(c=>c.command==='foreground-read').length,1,`${invalidation}: pending check started`);
   if(invalidation==='peer')f.connect({...f.peer,connection:'replacement'});
   if(invalidation==='native-veto')f.foreground(nativeProof({revision:18,foreground:false}));
   if(invalidation==='disabled'){f.enable(false);f.change('settings');}
   release(nativeProof({revision:17}));await settle();
   same(f.frames.filter(m=>m.type==='wallpaper-foreground-hint').length,0,`${invalidation}: stale proof does not prompt either page`);
   same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,`${invalidation}: no stale media work`);
   same(f.timers.size,0,`${invalidation}: no stale timer`);
  }finally{f.host.stop();}
 }
});
await run('Win5 retains the foreground edge that precedes Web power admission',async()=>{
 for(const mode of ['positive','replaced','saved-off'] as const){
  const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
  let revision=0;
  const power=(generation:number,admitted:boolean)=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
   phase:admitted?'ready':'suspending',generation,known:true,hardwareWritesAllowed:admitted,notificationPending:false,
   observedNotificationSequence:++revision,publicationRevision:revision,
  }}));
  const f=fixture({nativePower:true,foreground:nativeProof({revision:8})});
  const work=()=>f.calls.filter(c=>['foreground-read','lookup','ensure','inventory'].includes(c.command)).length;
  const hints=()=>f.frames.filter(msg=>msg.type==='wallpaper-foreground-hint');
  try{
   power(1,true);await settle();f.context();await settle();
   power(2,false);await settle();f.context('570',2,false);await settle();
   const before=work();
   f.foreground(nativeProof({revision:8}));
   if(mode==='replaced')f.foreground(nativeProof({revision:9,foreground:false,reason:'overlay'}));
   if(mode==='saved-off'){f.enable(false);f.change('settings');}
   await settle();same(hints().length,0,'no foreground prompt before committed power readiness');
   power(2,true);await settle();same(work(),before,'wake without a fresh route context does no media work');
   same(hints().length,mode==='positive'?1:0,'only the current positive edge prompts a recheck after readiness');
   if(mode==='positive'){
    f.foreground(nativeProof({revision:8}));power(2,true);await settle();
    same(hints().length,1,'same foreground revision and duplicate Ready stay idle');
    f.context('570',3,true);await settle();same(f.output().at(-1).entry?.assetId,'asset-570','a fresh context and proof recover the original card');
   }
  }finally{f.host.stop();(globalThis as any).window=previous;}
 }
 for(const order of ['power-first','bridge-first','host-ready-late','peer-late','blur','off','new-suspend','peer-replaced','no-edge'] as const){
  const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
  let revision=0;
  const power=(generation:number,admitted:boolean)=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
   phase:admitted?'ready':'suspending',generation,known:true,hardwareWritesAllowed:admitted,notificationPending:false,
   suspendSerial:generation,observedNotificationSequence:++revision,publicationRevision:revision,
  }}));
  const edge=nativeProof({ownerEpoch:'wake-before-bridge',revision:8});
  const f=fixture({nativePower:true,startReady:order==='peer-late',startAttached:order==='host-ready-late',foreground:edge});
  const hints=()=>f.frames.filter(msg=>msg.type==='wallpaper-foreground-hint');
  const work=()=>f.calls.filter(c=>['foreground-read','lookup','ensure','inventory'].includes(c.command)).map(c=>c.command);
  const expectHint=['power-first','bridge-first','host-ready-late','peer-late'].includes(order);
  try{
   power(2,false);await settle();
   if(order!=='no-edge')f.foreground(edge);
   if(order==='blur')f.foreground(nativeProof({ownerEpoch:'blur',revision:9,foreground:false}));
   if(order==='off'){f.enable(false);f.change('settings');}
   if(order==='new-suspend')power(3,false);
   if(order==='bridge-first'||order==='peer-replaced'){
    f.connect();f.host.ready();
    if(order==='peer-replaced')f.connect({connection:'2',runId:'b'.repeat(32),connectionRevision:2});
   }
   await settle();same([hints().length,work(),f.timers.size],[0,[],0],'closed power gate stays idle: '+order);
   power(order==='new-suspend'?3:2,true);await settle();
   if(order!=='bridge-first'&&order!=='peer-replaced'){
    same([hints().length,work(),f.timers.size],[0,[],0],'incomplete bridge stays idle after power Ready: '+order);
    if(order!=='host-ready-late')f.connect();
    if(order!=='peer-late')f.host.ready();
   }
   await settle();same([hints().length,work(),f.timers.size],[expectHint?1:0,[],0],'ordered wake preserves only a current hint: '+order);
   if(!expectHint)continue;
   same(hints()[0],{type:'wallpaper-foreground-hint',runId:f.peer.runId,hintRevision:8},'hint carries only a diagnostic revision: '+order);
   for(let i=0;i<20;i++)f.foreground(edge);
   f.connect();f.host.ready();power(2,true);await settle();
   same([hints().length,work(),f.timers.size],[1,[],0],'duplicates remain idle: '+order);
   f.context('570',1,true,{request:{requestReady:true}});await settle();
   same(work(),['foreground-read','inventory','lookup','ensure'],'fresh visible context uses current native proof: '+order);
   same(f.output().at(-1)?.entry?.assetId,'asset-570','original wallpaper recovers: '+order);
  }finally{f.host.stop();(globalThis as any).window=previous;}
 }
});
// These cases exercise native foreground admission, separately from the old
// player DOM-focus checks. No native reader defaults to an affirmative proof.
await run('Win5 native foreground before or after visible wallpaper selection',async()=>{
 for(const order of ['foreground-first','selection-first','pending-read','hidden','peer-lost']){
  const denied=nativeProof({foreground:false,reason:'minimized'});
  const allowed=nativeProof({revision:2});
  let proof=denied,release!:(value:unknown)=>void;
  const held=new Promise(resolve=>{release=resolve;});
  const f=fixture({foregroundRead:async()=>order==='pending-read'?held:proof});
  const work=()=>f.calls.filter(c=>c.command==='lookup').length;
  try{
   if(order==='foreground-first'){proof=allowed;f.foreground(allowed);await settle();}
   f.context('945360',1,true);f.setEntry(entry(945360));await settle();
   if(order!=='foreground-first'){
    same(work(),0,order+' no media before admission');
    if(order!=='pending-read')same(f.output().at(-1)?.status,'steam-not-foreground',order+' local surface alone cannot grant playback');
    if(order==='hidden')f.context('945360',2,false);
    if(order==='peer-lost')f.connect({...f.peer,connected:false});
    proof=allowed;f.foreground(allowed);await settle();
   }
   release(denied);await settle();
   for(let i=0;i<32;i++)f.foreground(allowed);
   await settle();
   const live=order!=='hidden'&&order!=='peer-lost';
   same(work(),Number(live),order+' one read for a visible foreground');
   same(f.output().filter(m=>m.entry).map(m=>m.appId),live?['945360']:[],order+' current game delivery only');
   same(f.timers.size,0,order+' settles without polling');
  }finally{release(denied);f.host.stop();}
 }
});
await run('native foreground unknown/minimized/overlay/desktop never starts media queries',async()=>{
 for(const proof of [null,nativeProof({known:false}),nativeProof({foreground:false,reason:'minimized'}),nativeProof({foreground:false,reason:'overlay'}),nativeProof({mode:'desktop'}),nativeProof({current:false}),nativeProof({source:'process-exists'}),nativeProof({window:'0'}),nativeProof({birth:'0'}),nativeProof({ownerEpoch:''})]){const f=fixture({foreground:proof});try{f.context();await settle();await settle();same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'unproved actual Big Picture foreground performs no media work');same(f.output().some(x=>x.entry),false,'unknown never returns a playable entry');}finally{f.host.stop();}}
});
await run('stable native foreground grants one query and repeating proof stays inert',async()=>{const f=fixture();try{f.context();await settle();await settle();same(f.calls.filter(c=>c.command==='lookup').length,1,'first current foreground owns one lookup');for(let n=0;n<100;n++)f.foreground(nativeProof());await settle();same(f.calls.filter(c=>c.command==='lookup').length,1,'same foreground proof cannot restart reads');const demand=f.calls.find(c=>c.command==='lookup').demand;same([demand.demandConsumer,demand.demandEpoch,demand.demandRevision],['steam','focus-1',1],'exact captured foreground ticket reaches native media');}finally{f.host.stop();}});
await run('native blur revokes pending media and recovery reads current selection only once',async()=>{let release!:(v:GameMediaEntry)=>void;const f=fixture({lookup:()=>new Promise(r=>release=r)});try{f.context();await settle();f.foreground(nativeProof({foreground:false,ownerEpoch:'focus-2',revision:2}));release(entry());await settle();same(f.calls.filter(c=>c.command==='ensure').length,0,'blurred lookup cannot enter preparation');same(f.output().some(x=>x.entry),false,'late old lookup cannot deliver video');f.foreground(nativeProof());await settle();same(f.calls.filter(c=>c.command==='lookup').length,1,'retired native epoch cannot restart reads');f.setEntry(entry(570,2));f.foreground(nativeProof({ownerEpoch:'focus-3',revision:3}));await settle();same(f.calls.filter(c=>c.command==='lookup').length,2,'current focus restores once');release(entry(570,2));await settle();same(f.output().at(-1).entry.bindingRevision,2,'restored output uses current asset');}finally{f.host.stop();}});
await run('hidden page and user OFF cannot be revived by native foreground',async()=>{const f=fixture();try{f.context('570',1,false);await settle();same(f.calls.filter(c=>['foreground-read','lookup','ensure'].includes(c.command)).length,0,'native foreground alone is no page demand');f.foreground(nativeProof());await settle();same(f.calls.filter(c=>c.command==='lookup').length,0,'native events cannot create page demand');f.context('570',2,true);await settle();await settle();f.enable(false);f.change('settings');const before=f.calls.filter(c=>c.command==='lookup').length;f.foreground(nativeProof({ownerEpoch:'focus-4',revision:4}));await settle();same(f.calls.filter(c=>c.command==='lookup').length,before,'OFF stays withdrawn');same(f.output().at(-1).enabled,false,'OFF remains authoritative');}finally{f.host.stop();}});
await run('Win5 wake rebound asks a withdrawn or reconnected renderer for a fresh context',async()=>{
 // The old transport may disappear after it queued the native prompt while
 // CEF still has no visible context. No second foreground event is promised.
 const proofAfterHandoff=nativeProof({ownerEpoch:'rebound-after-wake',revision:4});
 const replacement={connection:'2',runId:'b'.repeat(32),connectionRevision:2};
 const latest={connection:'3',runId:'c'.repeat(32),connectionRevision:3};
 const hintPeers=(f:ReturnType<typeof fixture>)=>f.calls.filter(c=>c.args?.message?.type==='wallpaper-foreground-hint').map(c=>c.args.connection);
 const lookupWork=(f:ReturnType<typeof fixture>)=>f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command));
 const replace=(f:ReturnType<typeof fixture>)=>{f.connect({...f.peer,connected:false});f.connect(replacement);};
 {
  const f=fixture({foregroundRead:async()=>proofAfterHandoff});
  try{
   f.context('570',1,false);f.foreground(proofAfterHandoff);await settle();
   same(hintPeers(f),['1'],'the old peer queued the hint');
   replace(f);f.context('570',2,false,{...replacement,request:{requestReady:true,runId:replacement.runId}});await settle();
   same(f.frames.some(frame=>frame.type==='wallpaper-ready'&&frame.runId===replacement.runId&&frame.contextSeq===2&&frame.enabled===true),true,'replacement Ready belongs to the withdrawn context');
   same(hintPeers(f),['1','2'],'replacement receives a fresh prompt without a second native foreground event');
   same(f.calls.filter(c=>c.command==='foreground-read').length,1,'only one fresh observation before the replacement prompt');
   same([lookupWork(f).length,f.timers.size],[0,0],'replacement prompt never authorizes media or starts polling');
   f.context('570',3,true,{...replacement,request:{requestReady:true,runId:replacement.runId}});await settle();await settle();
   same(f.output().at(-1)?.entry?.kind,'video','a fresh visible context still owns playback');
   same(f.calls.filter(c=>c.command==='foreground-read').length,2,'only the new visible context reads the native media authority');
  }finally{f.host.stop();}
 }
 for(const outcome of ['accepted','refused','exception'] as const){
  let complete:(()=>void)|undefined;
  const f=fixture({foregroundRead:async()=>proofAfterHandoff,reply:async message=>{
   if(message.type!=='wallpaper-foreground-hint'||message.runId!==f.peer.runId)return true;
   return new Promise<boolean>((resolve,reject)=>{complete=()=>outcome==='exception'?reject(Error('old reply lost')):resolve(outcome==='accepted');});
  }});
  try{
   f.context('570',1,false);f.foreground(proofAfterHandoff);await settle();
   same([hintPeers(f),typeof complete],[['1'],'function'],'old prompt dispatched without a reply: '+outcome);
   replace(f);await settle();
   same(hintPeers(f),['1','2'],'replacement gets a fresh prompt before the old IPC settles: '+outcome);
   same(f.calls.filter(c=>c.command==='foreground-read').length,1,'one fresh native observation for the replacement: '+outcome);
   complete!();await settle();
   same([hintPeers(f),lookupWork(f).length,f.timers.size],[['1','2'],0,0],'old response cannot retry or start media: '+outcome);
   f.connect({...replacement,connected:false});f.connect(latest);await settle();
   same([hintPeers(f),f.calls.filter(c=>c.command==='foreground-read').length],[['1','2'],1],'late old response cannot arm a second replacement: '+outcome);
  }finally{complete?.();f.host.stop();}
 }
 const raced=nativeProof({known:false,foreground:false,current:false,mode:'unknown',pid:0,birth:'0',window:'0',reason:'foreground-changed-during-read'});
 for(const outcome of ['timeout','post-error','persistent','retry-raced','native-error','new-peer','new-notice','power','OFF'] as const){
  let reads=0,finishRetry:((proof:unknown)=>void)|undefined;
  const f=fixture({foregroundRead:async()=>{
   if(++reads===1){
    if(outcome==='post-error')throw new IpcPostError('could not post');
    if(outcome==='native-error')throw new IpcRemoteError('native command failed');
    throw new IpcTimeoutError('gameMedia.steamForeground');
   }
   if(outcome==='persistent')throw new IpcTimeoutError('gameMedia.steamForeground');
   if(outcome==='retry-raced')return raced;
   return reads===2?new Promise(r=>{finishRetry=r;}):proofAfterHandoff;
  }});
  try{
   f.context('570',1,false);f.foreground(proofAfterHandoff);await settle();
   replace(f);await settle();
   if(outcome==='new-peer'){f.connect({...replacement,connected:false});f.connect(latest);}
   if(outcome==='new-notice')f.foreground(nativeProof({foreground:false,ownerEpoch:'newer-veto',revision:5}));
   if(outcome==='power')f.resume(28518849);
   if(outcome==='OFF'){f.enable(false);f.change('settings');}
   finishRetry?.(proofAfterHandoff);await settle();
   const recovered=outcome==='timeout'||outcome==='post-error';
   same(hintPeers(f),recovered?['1','2']:['1'],'replacement retries a lost native foreground transport: '+outcome);
   same([reads,lookupWork(f).length,f.timers.size],[outcome==='native-error'?1:2,0,0],'one read retry total, no media work or timer: '+outcome);
   if(recovered){
    f.context('570',2,true,{...replacement,request:{requestReady:true,runId:replacement.runId}});await settle();await settle();
    same([reads,f.output().at(-1)?.entry?.kind],[3,'video'],'the replacement still needs a fresh visible proof: '+outcome);
   }
  }finally{finishRetry?.(raced);f.host.stop();}
 }
 for(const outcome of ['recover','repeat-race','second-transport-failure','first-denied','power','OFF','new-peer','new-notice'] as const){
  let reads=0,finishRetry:((proof:unknown)=>void)|undefined;
  const f=fixture({foregroundRead:async()=>{
   ++reads;
   if(reads===1)return outcome==='first-denied'?nativeProof({foreground:false}):raced;
   if(outcome==='second-transport-failure')throw Error('retry transport refused');
   return new Promise(r=>{finishRetry=r;});
  }});
  try{
   f.context('570',1,false);f.foreground(proofAfterHandoff);await settle();
   replace(f);await settle();
   if(outcome==='power')f.resume(28518849);
   if(outcome==='OFF'){f.enable(false);f.change('settings');}
   if(outcome==='new-peer')f.connect(latest);
   if(outcome==='new-notice')f.foreground(nativeProof({foreground:false,ownerEpoch:'newer-veto',revision:5}));
   finishRetry?.(outcome==='repeat-race'?raced:proofAfterHandoff);await settle();
   same(hintPeers(f),outcome==='recover'?['1','2']:['1'],'replacement still recovers when the first native read raced: '+outcome);
   same([reads,lookupWork(f).length,f.timers.size],[outcome==='first-denied'?1:2,0,0],'one race retry does not grant media or start a timer: '+outcome);
  }finally{finishRetry?.(raced);f.host.stop();}
 }
 for(const veto of ['native-denial','OFF','power','new-peer','new-notice','fresh-visible','stop','repeat-peer'] as const){
  let resolve!:(value:unknown)=>void;
  let reads=0;
  const f=fixture({foregroundRead:()=>++reads===1?new Promise(r=>resolve=r):Promise.resolve(proofAfterHandoff)});
  try{
   f.context('570',1,false);f.foreground(proofAfterHandoff);await settle();
   replace(f);await settle();same(reads,1,'replacement owns one fresh confirmation: '+veto);
   if(veto==='OFF'){f.enable(false);f.change('settings');}
   if(veto==='power')f.resume(28518849);
   if(veto==='new-peer')f.connect(latest);
   if(veto==='new-notice')f.foreground(nativeProof({foreground:false,ownerEpoch:'newer-veto',revision:5}));
   if(veto==='fresh-visible')f.context('570',2,true,{...replacement,request:{requestReady:true,runId:replacement.runId}});
   if(veto==='stop')f.host.stop();
   resolve(veto==='native-denial'?nativeProof({foreground:false,ownerEpoch:'native-denial',revision:5}):proofAfterHandoff);await settle();await settle();
   if(veto==='repeat-peer'){
    same(hintPeers(f),['1','2'],'replacement got the rechecked prompt before another disconnect');
    f.connect({...replacement,connected:false});f.connect(latest);await settle();
    same([hintPeers(f),reads],[['1','2'],1],'a reissued prompt cannot rearm the next replacement');
   }else same(hintPeers(f),['1'],'late confirmation cannot wake a newer or ineligible renderer: '+veto);
   if(veto==='fresh-visible')same(f.output().at(-1)?.entry?.kind,'video','explicit visibility does not wait for the older read');
   else same(lookupWork(f).length,0,'no media work from rebind alone: '+veto);
   same(f.timers.size,0,'no residual timer: '+veto);
  }finally{if(veto!=='stop')f.host.stop();}
 }
 for(const reconnected of [false,true]){
  let snapshot=nativeProof({foreground:false,ownerEpoch:'game',revision:3});
  const f=fixture({foregroundRead:async()=>snapshot});const hints=()=>f.frames.filter(m=>m.type==='wallpaper-foreground-hint');
  try{
   if(!reconnected)f.context('3171764784',1,false);
   f.resume(28518848);await settle();
   f.foreground(snapshot);await settle();same(hints().length,0,'wake in the game sends no hint');
   snapshot=nativeProof({ownerEpoch:'rebound',revision:4});
   for(let i=0;i<30;i++)f.foreground(snapshot);
   await settle();same(hints(),[{type:'wallpaper-foreground-hint',runId:f.peer.runId,hintRevision:snapshot.revision}],'one current peer prompt with no playback authority');
   same(f.calls.filter(c=>['foreground-read','lookup','ensure','inventory'].includes(c.command)).length,0,'a native hint alone cannot read or prepare media');
   same(f.timers.size,0,'stable foreground prompt has no retry timer');
   f.context('3171764784',2,true,{request:{requestReady:true}});await settle();await settle();
   const reads=f.calls.filter(c=>c.command==='lookup');same(reads.length,1,'fresh visible context reads once');
   same(reads[0].demand.demandRevision,4,'media authority still comes from a fresh native proof');
   same(f.output().at(-1)?.entry?.kind,'video','same selection can play after the handshake');
  }finally{f.host.stop();}
 }
 for(const invalidation of ['blur','off','peer','stop']){
  const f=fixture();try{
   f.context('3171764784',1,false);await settle();
   f.foreground(nativeProof({ownerEpoch:'return',revision:5}));
   if(invalidation==='blur')f.foreground(nativeProof({foreground:false,ownerEpoch:'blur',revision:6}));
   if(invalidation==='off'){f.enable(false);f.change('settings');}
   if(invalidation==='peer')f.connect({connection:'2',runId:'b'.repeat(32)});
   if(invalidation==='stop')f.host.stop();
   await settle();same(f.frames.some(m=>m.type==='wallpaper-foreground-hint'),false,'queued hint cancelled by '+invalidation);
  }finally{f.host.stop();}
 }
 for(const outcome of ['accepted','refused','exception','blur','off','peer','power','visible','stop'] as const){
  let attempts=0;
  const proof=nativeProof({ownerEpoch:'return',revision:7});
  const f=fixture({foreground:proof,reply:async message=>{
   if(message.type!=='wallpaper-foreground-hint')return true;
   ++attempts;if(attempts===1&&outcome==='exception')throw Error('lost hint reply');
   return attempts>1&&outcome!=='refused';
  }});
  const work=()=>f.calls.filter(c=>['foreground-read','lookup','ensure','inventory'].includes(c.command)).length;
  try{
   f.context('3171764784',1,false);await settle();
   f.foreground(proof);await settle();
   const retry=[...f.timers.values()][0];
   same([attempts,f.timers.size,retry?.ms],[1,1,250],'first refusal owns one bounded foreground hint retry: '+outcome);
   for(let i=0;i<30;i++)f.foreground(proof);
   await settle();same([attempts,f.timers.size],[1,1],'duplicate native facts do not amplify retries: '+outcome);
   const retryLive=['accepted','refused','exception'].includes(outcome);
   if(retryLive){await f.fire();}
   else{
    if(outcome==='blur')f.foreground(nativeProof({foreground:false,ownerEpoch:'blur',revision:8}));
    if(outcome==='off'){f.enable(false);f.change('settings');}
    if(outcome==='peer')f.connect({connection:'2',runId:'b'.repeat(32)});
    if(outcome==='power')f.resume(2);
    if(outcome==='visible')f.context('3171764784',2,true);
    if(outcome==='stop')f.host.stop();
    await settle();retry.fn();await settle();
   }
   same([attempts,f.timers.size],[retryLive?2:1,0],'retry is finite and withdrawn with its owner: '+outcome);
   if(outcome!=='visible')same(work(),0,'hint retry cannot read or prepare media: '+outcome);
   if(outcome==='accepted'||outcome==='exception'){
    f.context('3171764784',2,true,{request:{requestReady:true}});await settle();
    same(f.output().at(-1)?.entry?.kind,'video','recovered hint can lead to a fresh proved context');
   }
  }finally{f.host.stop();}
 }
 for(const ordering of ['before-ready','before-attach','before-both','late-blur','peer-replaced','power-changed','user-off','no-edge','stale-at-read'] as const){
  const startAttached=ordering==='before-ready'||ordering==='peer-replaced'||ordering==='power-changed'||ordering==='user-off';
  const startReady=ordering==='before-attach'||ordering==='late-blur';
  const edge=nativeProof({ownerEpoch:'return',revision:8});
  let snapshot=edge;
  const f=fixture({startAttached,startReady,foregroundRead:async()=>snapshot});
  const hints=()=>f.frames.filter(m=>m.type==='wallpaper-foreground-hint');
  const work=()=>f.calls.filter(c=>['foreground-read','lookup','ensure','inventory'].includes(c.command));
  const rebound=['before-ready','before-attach','before-both','stale-at-read'].includes(ordering);
  try{
   if(startAttached)f.context('570',1,false);
   if(ordering!=='no-edge')f.foreground(edge);
   await settle();same([hints().length,work().length,f.timers.size],[0,0,0],'incomplete bridge stays idle: '+ordering);
   if(ordering==='late-blur'){
    f.foreground(nativeProof({ownerEpoch:'blur',revision:9,foreground:false}));f.foreground(edge);
   }
   if(ordering==='peer-replaced')f.connect({connection:'2',runId:'b'.repeat(32),connectionRevision:2});
   if(ordering==='power-changed')f.resume(2);
   if(ordering==='user-off'){f.enable(false);f.change('settings');}
   if(!startAttached)f.connect();
   if(!startReady)f.host.ready();
   await settle();
   same([hints().length,work().length,f.timers.size],[rebound?1:0,0,0],'only a current pre-admission edge asks the renderer to recheck: '+ordering);
   if(!rebound)continue;
   same(hints()[0],{type:'wallpaper-foreground-hint',runId:f.peer.runId,hintRevision:8},'rebound sends a prompt, not a playback grant');
   f.host.ready();f.connect();for(let i=0;i<20;i++)f.foreground(edge);
   await settle();same([hints().length,work().length,f.timers.size],[1,0,0],'same Ready, attach and foreground revision do not repeat work: '+ordering);
   if(ordering==='stale-at-read')snapshot=nativeProof({ownerEpoch:'blur',revision:9,foreground:false});
   f.context('570',2,true,{request:{requestReady:true}});await settle();same(work().map(c=>c.command),ordering==='stale-at-read'?['foreground-read']:['foreground-read','inventory','lookup','ensure'],'the fresh proof, not the deferred hint, admits media: '+ordering);
   same(f.output().at(-1)?.entry?.kind??null,ordering==='stale-at-read'?null:'video','a stale foreground edge cannot start playback: '+ordering);
  }finally{f.host.stop();}
 }
});
await run('late initial foreground read cannot replace a newer native veto',async()=>{let release!:(value:unknown)=>void;const f=fixture({foregroundRead:()=>new Promise(r=>release=r)});try{f.context();await settle();f.foreground(nativeProof({foreground:false,ownerEpoch:'native-veto',revision:2}));release(nativeProof());await settle();same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'old affirmative RPC receipt cannot bypass newer native blur');for(let n=0;n<100;n++)f.change('asset');await settle();same(f.calls.filter(c=>['lookup','ensure'].includes(c.command)).length,0,'background asset storms remain metadata-idle');}finally{f.host.stop();}});
await run('native epoch history cannot revive an old low-revision proof',async()=>{const f=fixture();try{f.context();await settle();const baseline=f.calls.filter(c=>c.command==='lookup').length;for(let n=2;n<25;n++)f.foreground(nativeProof({foreground:false,ownerEpoch:'retired-'+n,revision:n}));f.foreground(nativeProof());await settle();same(f.calls.filter(c=>c.command==='lookup').length,baseline,'history eviction cannot grant a stale low revision');f.foreground(nativeProof({ownerEpoch:'fresh-current',revision:25}));await settle();same(f.calls.filter(c=>c.command==='lookup').length,baseline+1,'fresh positive revision owns one recovery');}finally{f.host.stop();}});
await run('unknown foreground transport failure stays deny without heartbeat',async()=>{const f=fixture({foregroundRead:async()=>{throw Error('native owner unavailable');}});try{f.context();await settle();await settle();same(f.calls.filter(c=>['lookup','ensure'].includes(c.command)).length,0,'unavailable backend never grants a fallback permission');same(f.timers.size,1,'transport failure owns one finite repair, never a permanent proof poll');}finally{f.host.stop();}});
await run('native media refusal withdraws proof instead of repeating preparation',async()=>{
 const inactive=(reason?:string)=>({key:'steam-570',bindingRevision:1,status:'consumer-inactive',ready:false,reason});
 const rejected=inactive('media-steam-foreground-inactive');
 const list=(f:ReturnType<typeof fixture>,command:string)=>f.calls.filter(c=>c.command===command);
 for(const mode of ['untyped','power','fresh','same','repeat','hidden','peer','blur','reader-failure','ensure'] as const){
  let reads=0,lookups=0,release!:(value:unknown)=>void;
  const f=fixture({foregroundRead:async()=>{
   if(++reads===1)return nativeProof();
   if(['hidden','peer','blur'].includes(mode))return new Promise(r=>release=r);
   if(mode==='reader-failure')throw Error('failed foreground transport');
   return mode==='same'?nativeProof():nativeProof({ownerEpoch:'focus-2',revision:2});
  },lookup:async()=>{
   ++lookups;
   if(mode==='ensure')return {key:'steam-570',bindingRevision:1,status:'missing',ready:false};
   if(mode==='untyped')return inactive();
   if(mode==='power')return inactive('wallpaper-on-battery');
   return mode==='fresh'&&lookups>1?{...entry(570,2),staticReady:true,dynamicReady:true}:rejected;
  },ensure:async()=>rejected});
  try{
   f.context();await settle();
   if(mode==='untyped'||mode==='power'){
    same([reads,lookups,list(f,'ensure').length],[1,1,0],mode+' refusal remains an authoritative deny without extra work');
   }else{
    same(reads,2,mode+' refusal takes one bounded native reading without an event');
   }
   if(mode==='fresh'){
    same(list(f,'lookup').map(call=>call.demand.demandRevision),[1,2],'only a newer native proof reopens the media read');
    same(f.output().at(-1).entry?.bindingRevision,2,'same connection resumes playback without a WinEvent');
   }else if(mode==='same'||mode==='reader-failure'||mode==='repeat'||mode==='ensure'){
    const rejectedProof=mode==='repeat'||mode==='ensure'?nativeProof({ownerEpoch:'focus-2',revision:2}):nativeProof();
    same(lookups,mode==='repeat'||mode==='ensure'?2:1,'same proof, transport failure and a second refusal cannot create a lookup loop');
    for(let n=0;n<32;n++){f.foreground(rejectedProof);f.change('asset');f.context('570',n+2);}
    await settle();
    same([reads,lookups],[2,mode==='repeat'||mode==='ensure'?2:1],'duplicate proof, asset and card events cannot refill the refusal budget');
    same(f.output().at(-1).foreground,false,'denied proof remains non-playing');
    if(mode==='same'){
     f.context('570',34,false);await settle();f.context('730',35,true);await settle();
     same([reads,lookups],[3,1],'reopening reads proof once, not media on a refused revision');
     const reply=f.output().at(-1);
     same([reply?.contextSeq,reply?.appId,reply?.foreground,reply?.entry],[35,'730',false,null],'the current visible card still gets a refusal receipt instead of timing out');
    }
   }else if(mode==='hidden'||mode==='peer'||mode==='blur'){
    if(mode==='hidden')f.context('570',2,false);
    if(mode==='peer')f.connect({connection:'2',runId:'b'.repeat(32)});
    if(mode==='blur')f.foreground(nativeProof({foreground:false,current:false,ownerEpoch:'focus-3',revision:3}));
    release(nativeProof({ownerEpoch:'focus-2',revision:2}));await settle();
    same(lookups,1,'late reread cannot resurrect the withdrawn owner: '+mode);
   }else same(f.output().at(-1).foreground,false,'native refusal withdraws player permission');
   same(f.timers.size,0,mode+' must not leave any polling or retry timer');
  }finally{f.host.stop();release?.(null);await settle();}
 }
});
// Execute the shipping App readiness statements around a deliberately held
// unrelated startup tail. Host/media are production with inert IO; this is
// source-extracted startup ordering, not a full Vue/native boot acceptance.
const appStartup=readFileSync(resolve('src/App.vue'),'utf8').replace(/\r\n/g,'\n');
const settingsAt=appStartup.indexOf('  await loadUiSettings();');
const settingsEnd=appStartup.indexOf('  backgroundOpacity.value =',settingsAt);
const tailStatement=appStartup.split('\n').find(line=>line.includes('deckyMirrorHost?.ready();')&&line.includes('monitorHudHost?.ready();'));
assert.ok(settingsAt>=0&&settingsEnd>settingsAt&&tailStatement,'shipping App readiness boundaries changed');
const runShippingReady=new Function('env','return (async()=>{const {loadUiSettings,steamWallpaperHost,deckyMirrorHost,monitorHudHost,startBackgroundUpdate,aiFanMockActive,aiCpuIsolated}=env;'+appStartup.slice(settingsAt,settingsEnd)+'await env.tail;'+tailStatement+'})()') as (env:any)=>Promise<void>;
const deferred=()=>{let resolve!:(value?:unknown)=>void,reject!:(error:Error)=>void;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
for(const mode of ['normal','user-off','fan-isolated','cpu-isolated','settings-failed','stopped-before-settings'])await run('App wallpaper readiness follows persisted settings without waiting for unrelated tail: '+mode,async()=>{
 const f=fixture({startReady:false}),settings=deferred(),tail=deferred();let controls=0,hud=0,updates=0;if(mode==='user-off')f.enable(false);f.context();
 const completion=runShippingReady({loadUiSettings:()=>settings.promise,tail:tail.promise,steamWallpaperHost:f.host,deckyMirrorHost:{ready:()=>controls++},monitorHudHost:{ready:()=>hud++},startBackgroundUpdate:()=>{updates++;},aiFanMockActive:mode==='fan-isolated',aiCpuIsolated:mode==='cpu-isolated'});
 const handled=completion.then(()=>({ok:true}),error=>({ok:false,error}));
 try{await settle();same(f.frames.some(frame=>frame.type==='wallpaper-ready'&&frame.enabled),false,'unloaded settings cannot authorize wallpaper');same(controls+hud+updates,0,'other hosts retain original tail gate');
  if(mode==='settings-failed'){settings.reject(Error('inert settings IO failure'));same((await handled).ok,false,'settings error remains an initialization failure');same(f.frames.some(frame=>frame.type==='wallpaper-ready'&&frame.enabled),false,'failed settings never allow default-on playback');return;}
  if(mode==='stopped-before-settings')f.host.stop();settings.resolve();await settle();await settle();
  const allowed=mode==='normal';same(f.frames.some(frame=>frame.type==='wallpaper-ready'&&frame.enabled),allowed,'persisted settings ready must release wallpaper before unrelated initialization');
  same(f.output().some(frame=>frame.entry?.assetId==='asset-570'),allowed,'cached media is delivered before unrelated tail only when authorized');same(controls+hud+updates,0,'wallpaper startup cannot authorize control/HUD/update hosts early');
  tail.resolve();same((await handled).ok,true,'original tail can finish normally');const isolated=mode==='fan-isolated'||mode==='cpu-isolated';same(controls+hud+updates,isolated?0:3,'original non-wallpaper readiness guards retained');
 }finally{tail.resolve();f.host.stop();}
});
await run('cached output is immediate and identical completion is not sent twice',async()=>{
 const f=fixture(),confirmed={...f.peer,connectionRevision:1,revision:1};
 try{
  f.connect(confirmed);f.context();await settle();
  same(f.output().length,1,'one delivery');same(f.output()[0].entry.assetId,'asset-570','cached source');same(f.calls.filter(c=>c.command==='ensure').length,1,'shared owner complements cache');
  const admitted=f.calls.find(c=>c.command==='lookup')!.demand,frames=f.frames.length,calls=f.calls.length;
  for(let revision=2;revision<=33;revision++)f.connect({...confirmed,revision});
  await settle();
  same(admitted.current(),true,'authenticated same-transport attach must not revoke the current wallpaper demand');
  same(f.frames.length,frames,'duplicate confirmation does not reannounce wallpaper');
  same(f.calls.length,calls,'duplicate confirmation does not clear selection or reread media');
  same(f.timers.size,0,'healthy reattach does not arm retry');
  f.context('570',1,true);await settle();
  same(f.calls.length,calls,'same-transport observation cannot reopen an old selection sequence');
  f.setEntry(entry(570,2));f.change('asset','steam-570');await settle();
  same(f.output().at(-1).entry.revision,'2','asset change still reaches the same selection without another context');
  f.connect({...confirmed,connected:false,connectionRevision:2});await settle();
  same(admitted.current(),false,'real disconnect still revokes wallpaper demand');
 }finally{f.host.stop();}
});
await run('unrelated asset notifications do not resolve or publish current game',async()=>{const f=fixture();try{f.setEntry(pairedEntry());f.context();await settle();same(f.output().at(-1).entry.assetId,'asset-570','complete pair is displayed');const count=f.calls.length;f.change('asset','steam-99');await settle();same(f.calls.length,count,'unrelated key does not refresh the selected pair');f.change('retry');await settle();same(f.calls.length,count,'a background retry does not refresh the complete pair');}finally{f.host.stop();}});
await run('shortcut EXE cache is displayed and missing pair uses shared identification queue',async()=>{const f=fixture();f.context('4131894616');await settle();same(f.output()[0].entry.assetId,'asset-570','same cached output reused');same(f.calls.find(c=>c.command==='ensure').target.appId,0,'unknown shortcut keeps file identity');same(f.calls.find(c=>c.command==='ensure').target.executable,'G:/Games/local.exe','exact file passed to shared queue');same(f.calls.find(c=>c.command==='ensure').target.catalogSource,'steam-shortcut','active selection retains added-Steam source');same(f.calls.find(c=>c.command==='ensure').target.steamAccount,'17','active selection retains current account');same(f.calls.find(c=>c.command==='ensure').target.shortcutAppId,'4131894616','active selection retains shortcut ID');same(f.calls.filter(c=>c.command==='gameMedia.identify').length,0,'render host performs no competing identity lookup');f.setEntry(entry(570,2));f.change('asset','steam-570');await settle();same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,1,'same context reuses active-account resolution');same(f.output().at(-1).entry.revision,'2','selected cache revision republished');f.context('4131894616',2);await settle();same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,2,'new context rechecks account mapping');f.host.stop();});
await run('confirmed file alias reuses a warm canonical asset on the selected shortcut',async()=>{
 let current:any={key:'exe-old',bindingRevision:0,status:'missing',ready:false};
 const f=fixture({lookup:async()=>current,ensure:async()=>current});
 try{
  f.context('4131894616');await settle();same(f.output().at(-1).entry,null,'selected unresolved file has no output');
  current=entry(570,3);f.change('asset','exe-old');await settle();
  same(f.output().at(-1).entry.assetId,'asset-570','targeted previous-key notification reuses cached canonical output');
  same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,1,'no extra current-account scan for the alias publication');
 }finally{f.host.stop();}

 const firstAfterRebind=deferred();let reads=0,shortcuts=0;
 const rebound=fixture({shortcutRead:async()=>({executable:`G:/Games/account-${++shortcuts}.exe`,steamAccount:String(shortcuts)}),
  lookup:async()=>{switch(++reads){case 1:return pairedEntry(570);case 2:return firstAfterRebind.promise as Promise<GameMediaEntry>;default:return pairedEntry(730,3);}}});
 try{
  rebound.context('4131894616');await settle();
  same(rebound.output().at(-1).entry.assetId,'asset-570','the original proof established a canonical key');
  rebound.foreground(nativeProof({ownerEpoch:'focus-2',revision:2}));await settle();
  same([shortcuts,reads],[2,2],'a new proof retargets the same visible shortcut');
  for(let n=0;n<8;n++)rebound.change('asset','steam-730');
  await settle();same(reads,2,'the new canonical notification coalesces while its read is pending');
  firstAfterRebind.resolve(pairedEntry(730,2));await settle();
  same(rebound.output().map(msg=>msg.entry?.revision),['1','3'],'old alias must not swallow a newer canonical asset notification');
  same([shortcuts,reads],[2,3],'one trailing read and no repeated shortcut lookup');
  rebound.change('asset','steam-570');await settle();
  same([reads,rebound.timers.size],[3,0],'bound canonical key filters the older asset without polling');
 }finally{rebound.host.stop();firstAfterRebind.resolve(pairedEntry(730,2));await settle();}
});
await run('hidden route clears media without identity or preparation work',async()=>{const f=fixture();f.context('4131894616',1,false);await settle();same(f.output().at(-1).entry,null,'paused output');same(f.calls.some(c=>['lookup','ensure','gameMedia.shortcut'].includes(c.command)),false,'no hidden media reads');f.host.stop();});
await run('inventory commit rechecks the visible shortcut and retires old wallpaper work',async()=>{
  const shortcut='2149811888',wrong=4455590,old=deferred(),identity=deferred();
  let verified=true;
  const still={...pairedEntry(0,1),key:'exe-pokopia',asset:{...entry(0).asset!,id:'pokopia-still',kind:'image' as const}};
  const f=fixture({shortcutRead:async()=>{
    if(!verified)await identity.promise;
    return {executable:'G:/Games/pokopia.exe',appId:verified?wrong:0,verified,shortcutAppId:shortcut,steamAccount:'17'};
  },
    lookup:async target=>target.executable?(target.appId===wrong?{...entry(wrong),staticReady:false}:still):pairedEntry(target.appId),
    ensure:async()=>old.promise as Promise<GameMediaEntry>});
  try{
    f.context(shortcut);await settle();
    same(f.output().at(-1).entry.assetId,'asset-'+wrong,'wrong video already published on the selected shortcut');
    same(f.calls.filter(c=>c.command==='ensure').length,1,'old work still in flight');
    verified=false;f.change('inventory-commit');await settle();
    same(f.output().at(-1).entry,null,'the old video is revoked even while the updated shortcut identity is pending');
    same(f.calls.filter(c=>c.command==='selectSteamTarget').at(-1).target,null,'pending identity cannot retain the old target priority');
    old.resolve(pairedEntry(wrong,2));await settle();
    same(f.output().at(-1).entry,null,'late old video cannot reopen the wallpaper while identity is pending');
    same(f.calls.filter(c=>c.command==='selectSteamTarget').at(-1).target,null,'old completion cannot reclaim foreground priority');
    identity.resolve();await settle();
    same(f.output().at(-1).entry.assetId,'pokopia-still','the local image replaces the old video without waiting for preparation');
    same(f.calls.filter(c=>c.command==='selectSteamTarget').at(-1).target.appId,0,'only the resolved local shortcut owns foreground priority');
    same(f.output().map(frame=>frame.entry?.assetId),['asset-'+wrong,undefined,'pokopia-still'],'only current identity can publish after revocation');
    f.context(String(wrong),2);await settle();
    const reads=f.calls.length;f.change('inventory-commit');await settle();
    same(f.calls.length,reads,'an ordinary Steam title does not re-read for a library inventory notice');
    same(f.output().at(-1).entry.assetId,'asset-'+wrong,'the actual owner still plays its original video');
  }finally{identity.resolve();old.resolve(pairedEntry(wrong,2));f.host.stop();}
});
await run('old context or another connection cannot replace selected output',async()=>{const f=fixture();f.context('570',3);await settle();const count=f.calls.length;f.context('1091500',2);f.context('1091500',4,true,{connection:'999'});f.context('1091500',4,true,{runId:'b'.repeat(32)});await settle();same(f.calls.length,count,'stale and foreign requests ignored');f.host.stop();});
await run('changing game fences an earlier asynchronous lookup',async()=>{let resolve!:(entry:GameMediaEntry)=>void;const pending=new Promise<GameMediaEntry>(yes=>resolve=yes);const f=fixture({lookup:async target=>target.appId===570?pending:entry(1091500),ensure:async target=>entry(target.appId)});f.context('570',1);await settle();f.context('1091500',2);await settle();resolve(entry());await settle();same(f.output().some(frame=>frame.appId==='570'),false,'no late old-game output');same(f.output().at(-1).appId,'1091500','new game remains selected');f.host.stop();});
await run('published playback derivative is adopted on reselection without a mid-play replacement',async()=>{
 const original=pairedEntry();
 const reduced:GameMediaEntry={...original,asset:{...original.asset!,id:'derived-720p30',revision:'derived',reducedPlayback:true},url:'http://fixture/derived-720p30'};
 let available=original;
 const f=fixture({lookup:async target=>target.appId===570?available:pairedEntry(target.appId)});
 try{
  f.context('570',1);await settle();
  same(f.output().at(-1).entry.assetId,original.asset!.id,'original is ready before conversion');
  const before=f.output().length;
  available=reduced;
  f.change('wallpaper-playback',original.key);
  await settle();
  same(f.output().length,before,'derivative publication keeps current playback');
  same(f.timers.size,0,'publication does not require a playback timer');
  f.context('730',2);await settle();
  f.context('570',3);await settle();
  const frame=f.output().at(-1);
  same([frame.contextSeq,frame.entry.assetId,frame.entry.reducedPlayback,frame.entry.bindingRevision],[3,'derived-720p30',true,original.bindingRevision],'reselection delivers the new source without changing its editor binding');
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.target.appId),[570,730,570],'reselection reads the current store once');
 }finally{f.host.stop();}
});
await run('same selection adopts the first verified derivative with or without a poster',async()=>{
 for(const poster of [false,true]){
  const base=pairedEntry();
  const reduced:GameMediaEntry={...base,asset:{...base.asset!,id:'derived-720p30',revision:'derived',reducedPlayback:true},url:'http://fixture/derived-720p30'};
  let available:GameMediaEntry={...base,wallpaper30Limited:true,ready:poster,asset:poster?{...base.asset!,id:'poster',kind:'image'}:undefined,url:poster?'http://fixture/poster':undefined};
  const f=fixture({lookup:async()=>available});
  try{
   f.context();await settle();
   same(f.output().at(-1).entry?.assetId??null,poster?'poster':null,'original 60 FPS is not exposed');
   f.change('wallpaper-playback','steam-730');await settle();
   same(f.calls.filter(c=>c.command==='lookup').length,1,'unrelated video does not read the selection');
   available=reduced;
   f.change('wallpaper-playback',base.key);await settle();
   const frame=f.output().at(-1);
   same([frame.contextSeq,frame.entry?.assetId,frame.entry?.reducedPlayback],[1,'derived-720p30',true],'same context becomes playable');
   same(f.calls.filter(c=>c.command==='lookup').length,2,'one authoritative read on publication');
   same(f.calls.filter(c=>c.command==='ensure').length,0,'cached pair does not redownload');
   same(f.timers.size,0,'no polling');
  }finally{f.host.stop();}
 }
});
await run('YMCC switch off clears media and prevents preparation',async()=>{const f=fixture();f.context();await settle();f.enable(false);f.change('settings');await settle();const count=f.calls.filter(c=>c.command==='ensure').length;same(f.output().at(-1).entry,null,'off releases frame');f.context('1091500',2);await settle();same(f.calls.filter(c=>c.command==='ensure').length,count,'off never prepares');same(f.frames.filter(c=>c.type==='wallpaper-ready').at(-1).enabled,false,'switch signal delivered');f.host.stop();});
await run('shortcut playback failure preserves the original selection behind a resolved media key',async()=>{
 const executable='G:/Games/pkp.exe',shortcutAppId='2149811888',racing=pairedEntry(4455590);
 for(const appId of [0,4455590]){
  const f=fixture({shortcut:{executable,shortcutAppId,steamAccount:'17',appId,verified:appId>0},lookup:async()=>racing});
  try{
   f.context(shortcutAppId);await settle();
   same(f.output().at(-1).entry.assetId,racing.asset!.id,'fixture simulates an already delivered aliased video');
   f.status({contextSeq:1,appId:shortcutAppId,assetId:racing.asset!.id,bindingRevision:racing.bindingRevision,status:'playback-failed',shortcutTarget:{executable:'ignored',appId:1}});
   await settle();
   same(f.failures.map(x=>[x.key,x.shortcutTarget]),[[racing.key,{appId,executable}]],'the report carries the host-owned shortcut identity, not renderer fields');
  }finally{f.host.stop();}
 }
});
await run('playback failure requires the exact delivered revision and selection',async()=>{
 const valid={contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:1,status:'playback-failed'};
 const video=fixture();try{
  video.context();await settle();video.status({...valid,bindingRevision:0});video.status({...valid,appId:'99'});same(video.failures.length,0,'stale failure ignored');
  video.status(valid);video.status(valid);await settle();same(video.failures.length,1,'one exact failure accepted');
 }finally{video.host.stop();}
 const image=fixture({playbackFailed:async()=>{throw Error('unexpected image mutation');}});try{
  const base=entry();image.setEntry({...base,staticReady:true,dynamicReady:true,asset:{...base.asset!,kind:'image',extension:'jpg',mime:'image/jpeg'}});
  image.context();await settle();same(image.output().at(-1).entry.kind,'image','legacy report is for a delivered image');
  const calls=image.calls.length,frames=image.output().length;
  image.status(valid);image.status({...valid,kind:'video'});await settle();
  same(image.failures.length,0,'legacy image failure must not invalidate shared media');
  same(image.output().length,frames,'image failure does not clear or republish the frame');
  same(image.calls.length,calls,'image failure starts no cache or preparation work');
  same(image.timers.size,0,'image failure starts no retry');
 }finally{image.host.stop();}
 // Steam may keep the previous frame visible while the same app requests
 // a new context. Its queued error must not gain the new context's authority.
 for(const status of ['playback-failed','playback-interrupted'] as const){
  const original=pairedEntry(),reduced:GameMediaEntry={...original,asset:{...original.asset!,id:'delayed-derivative',reducedPlayback:true}};
  let reads=0,release!:(value:GameMediaEntry)=>void;
  const f=fixture({lookup:async target=>{
   if(target.wallpaperPlaybackFallback)return original;
   return ++reads===2?new Promise<GameMediaEntry>(resolve=>release=resolve):reduced;
  }});
  const old={...valid,status,assetId:reduced.asset.id};
  const work=()=>[f.calls.length,f.output().length,f.failures.length,f.timers.size];
  try{
   f.context();await settle();same(f.output().at(-1).entry.assetId,old.assetId,'old frame was available to the renderer');
   f.context('570',2);await settle();same(reads,2,'same-app replacement is waiting on its own lookup');
   const before=work();f.status(old);await settle();
   same(work(),before,'previous context '+status+' must not write, replace a frame, or begin fallback work');
   release(reduced);await settle();
   same([f.output().at(-1).contextSeq,f.output().at(-1).entry.assetId],[2,old.assetId],'replacement may still deliver that same asset');
   f.status({...old,contextSeq:2});await settle();
   if(status==='playback-failed')same([f.failures.length,f.output().at(-1).status],[1,status],'exact current failure still reaches the media owner');
   else same([f.failures.length,f.output().at(-1).entry.assetId],[0,original.asset!.id],'exact current interruption still switches to the original');
  }finally{f.host.stop();}
 }
});
await run('foreground hint followed by a same-card refresh keeps the recovered original once',async()=>{
 // Win5, Dec 18: 974 ms to blur, 5501 ms to the prompt, then a new seek ~2390 ms later.
 for(const mode of ['trace','last-ms','expired','overall-expired','clock-reset','new-binding','failed','other-card','hidden','new-proof','peer','sleep','pending'] as const){
  let now=10000,revision=350,replaced=false;
  const original=pairedEntry(),reduced={...original,asset:{...original.asset!,id:'small',reducedPlayback:true}};
  const held=deferred();let originals=0;
  const sample=fixture({now:()=>now,foregroundRead:async()=>nativeProof({revision}),lookup:async target=>{
   if(target.appId!==570)return pairedEntry(target.appId);
   if(replaced)return {...reduced,bindingRevision:2,asset:{...reduced.asset,id:'replacement'}};
   if(!target.wallpaperPlaybackFallback)return reduced;
   if(++originals===2&&mode==='pending')return await held.promise as GameMediaEntry;
   return original;
  }});
  const reads=()=>sample.calls.filter(c=>c.command==='lookup');
  const report={appId:'570',bindingRevision:1};
  try{
   sample.context();await settle();
   sample.status({...report,contextSeq:1,assetId:'small',status:'playback-interrupted'});await settle();
   now+=974;sample.context('570',2,false);await settle();
   now=mode==='overall-expired'?29000:15501;
   sample.foreground(nativeProof({revision:++revision}));await settle();
   same(sample.frames.at(-1).type,'wallpaper-foreground-hint','only a prompt during withdrawal');
   same(reads().length,2,'a prompt never reads media');
   sample.context('570',3);await settle();
   if(mode!=='pending')same(sample.output().at(-1).entry.assetId,original.asset!.id,'freshly verified return');
   now+=mode==='last-ms'?2999:mode==='expired'?3000:mode==='overall-expired'?1000:mode==='clock-reset'?-1:2390;
   if(mode==='failed')sample.status({...report,contextSeq:3,assetId:original.asset!.id,status:'playback-failed'});
   if(mode==='new-binding')replaced=true;
   if(mode==='hidden')sample.context('570',4,false);
   if(mode==='other-card')sample.context('730',4);
   if(mode==='new-proof')sample.foreground(nativeProof({revision:++revision}));
   const nextPeer={connection:'2',runId:'b'.repeat(32)};
   const sender=mode==='peer'?{...nextPeer,request:{runId:nextPeer.runId}}:{};
   if(mode==='peer')sample.connect(nextPeer);
   if(mode==='sleep')sample.resume(1);
   await settle();
   const before=reads().length;
   sample.context('570',5,true,sender);await settle();
   same(reads().length,before+1,'one normal read per context: '+mode);
   const keep=['trace','last-ms','pending'].includes(mode);
   same(reads().at(-1).target.wallpaperPlaybackFallback,keep||replaced?{assetId:'small',bindingRevision:1}:undefined,'scoped recovery: '+mode);
   same(sample.output().at(-1).entry.assetId,keep?original.asset!.id:replaced?'replacement':'small','current binding wins: '+mode);
   held.resolve(original);await settle();
   same(sample.output().at(-1).contextSeq,5,'retired lookup cannot publish');
   sample.context('570',6,true,sender);await settle();
   same(reads().at(-1).target.wallpaperPlaybackFallback,undefined,'refresh cannot extend the window: '+mode);
   same([sample.calls.filter(c=>c.command==='ensure').length,sample.timers.size,sample.failures.length],[0,0,mode==='failed'?1:0],'no extra preparation, timer or failure report: '+mode);
  }finally{held.resolve(original);sample.host.stop();}
 }
});
 await run('slow derivative handoff is a single scoped lookup and does not change the next selection',async()=>{
  const original=pairedEntry(),reduced:GameMediaEntry={...original,asset:{...original.asset!,id:'derived-720p30',reducedPlayback:true},url:'http://fixture/derived-720p30'};
  const nextProof=deferred();let holdProof=false;
  const f=fixture({foregroundRead:async()=>holdProof?nextProof.promise:nativeProof(),lookup:async target=>target.wallpaperPlaybackFallback?original:reduced});
  const recovery={contextSeq:1,appId:'570',assetId:reduced.asset!.id,bindingRevision:original.bindingRevision,status:'playback-interrupted'};
  const lookups=()=>f.calls.filter(c=>c.command==='lookup');
  try{
   f.context();await settle();
   same(f.output().at(-1).entry.recoverOriginal,true,'current host advertises original recovery only for the delivered derivative');
   same(f.output().at(-1).fallbackFromAssetId,undefined,'normal derivative has no fallback receipt');
   f.status({...recovery,contextSeq:0});f.status({...recovery,bindingRevision:0});await settle();
   same(lookups().length,1,'stale startup timeout cannot trigger a read');
   f.status(recovery);f.status(recovery);await settle();
   same(lookups().length,2,'one immediate fallback read for the exact bound derivative');
   same(lookups().at(-1)?.target.wallpaperPlaybackFallback,{assetId:reduced.asset!.id,bindingRevision:original.bindingRevision},'bypass is scoped to the exact cached derivative');
   same([f.output().at(-1).contextSeq,f.output().at(-1).entry.assetId],[1,original.asset!.id],'original returns without changing the selection');
   same(f.output().at(-1).fallbackFromAssetId,reduced.asset!.id,'original offer names the exact failed derivative');
   same([f.failures.length,f.calls.filter(c=>c.command==='ensure').length,f.timers.size],[0,0,0],'no cache invalidation, preparation, or new host timer');
   f.context('570',2,false);await settle();
   same(lookups().length,2,'hidden same-card context does not read media');
   holdProof=true;
   f.context('570',3);await settle();
   same(lookups().length,2,'same-card return cannot read video with the old foreground proof');
   nextProof.resolve(nativeProof());await settle();
   same([f.output().at(-1).contextSeq,f.output().at(-1).entry.assetId],[3,original.asset!.id],'same-card return can reuse the original after a fresh proof');
   same(f.output().at(-1).fallbackFromAssetId,undefined,'fresh context does not retain the old fallback receipt');
   f.context('570',4);await settle();
   same(f.output().at(-1).entry.assetId,reduced.asset!.id,'reuse is one-shot and does not renew the fallback');
  }finally{f.host.stop();}
  for(const mode of ['same-card','expired','other-card'] as const){
   const realNow=Date.now;let now=10000,originalReads=0;Date.now=()=>now;
   const held=deferred();
   const sample=fixture({lookup:async target=>{
    if(target.appId!==570)return pairedEntry(target.appId);
    if(!target.wallpaperPlaybackFallback)return reduced;
    if(++originalReads===2)return await held.promise as GameMediaEntry;
    return original;
   }});
   try{
    sample.context();await settle();sample.status(recovery);await settle();
    sample.context('570',2,false);await settle();now+=5000;
    sample.context('570',3);await settle();
    same(originalReads,2,'visible return started the original lookup: '+mode);
    now+=mode==='expired'?15000:4;
    sample.context(mode==='other-card'?'730':'570',4);await settle();
    const expected=mode==='same-card'?original.asset!.id:mode==='expired'?reduced.asset!.id:pairedEntry(730).asset!.id;
    same([sample.output().at(-1).contextSeq,sample.output().at(-1).entry.assetId],[4,expected],'only a live same-card reissue inherits the incomplete original lookup hint: '+mode);
    const count=sample.output().length;held.resolve(original);await settle();
    same(sample.output().length,count,'retired revisit cannot publish: '+mode);
    sample.context('570',5);await settle();
    same(sample.output().at(-1).entry.assetId,reduced.asset!.id,'completed or retired revisit cannot renew the hint: '+mode);
    same([sample.timers.size,sample.failures.length],[0,0],'reissue adds no timer or writes: '+mode);
   }finally{sample.host.stop();held.resolve(original);Date.now=realNow;}
  }
  // A same-card route reissue can beat the original-video lookup. The old
  // publication must not speak for the new context, but its exact hint can.
  for(const mode of ['pending-same-card','pending-new-binding','pending-expired','pending-other-card','pending-hidden','pending-new-peer'] as const){
   const savedNow=Date.now;let now=10000,fallbackReads=0;Date.now=()=>now;
   const held=deferred(),nextPeer={connection:'2',runId:'b'.repeat(32)};
   const replacement={...reduced,bindingRevision:original.bindingRevision+1,asset:{...reduced.asset!,id:'new-derivative'}};
   const sample=fixture({lookup:async target=>{
    if(target.appId!==570)return pairedEntry(target.appId);
    if(target.wallpaperPlaybackFallback&&++fallbackReads===1)return await held.promise as GameMediaEntry;
    if(mode==='pending-new-binding'&&now>10000)return replacement;
    return target.wallpaperPlaybackFallback?original:reduced;
   }});
   const reads=()=>sample.calls.filter(c=>c.command==='lookup');
   const carried=mode==='pending-same-card'||mode==='pending-new-binding';
   try{
    sample.context();await settle();sample.status(recovery);await settle();
    same([fallbackReads,reads().length],[1,2],'original read is still pending before the route reissue: '+mode);
    now+=mode==='pending-expired'?3000:700;
    if(mode==='pending-hidden'){sample.context('570',2,false);await settle();}
    if(mode==='pending-new-peer'){sample.connect(nextPeer);await settle();}
    if(mode==='pending-other-card'){sample.context('730',2);await settle();}
    const before=reads().length;
    sample.context('570',3,true,mode==='pending-new-peer'?{...nextPeer,request:{runId:nextPeer.runId}}:{});await settle();
    same(reads().length-before,1,'reissued selection does one current lookup: '+mode);
    same(reads().at(-1)?.target.wallpaperPlaybackFallback,carried?{assetId:reduced.asset!.id,bindingRevision:original.bindingRevision}:undefined,'only a live same-card reissue carries the pending exact hint: '+mode);
    same([sample.output().at(-1)?.contextSeq,sample.output().at(-1)?.entry?.assetId],[3,mode==='pending-same-card'?original.asset!.id:mode==='pending-new-binding'?replacement.asset.id:reduced.asset!.id],'new selection uses the current native result: '+mode);
    const output=sample.output().length;
    held.resolve(original);await settle();sample.status(recovery);await settle();
    same([sample.output().length,reads().length,sample.failures.length,sample.timers.size],[output,before+1,0,0],'retired read and stale report cannot publish, write, or retry: '+mode);
    sample.context('570',4,true,mode==='pending-new-peer'?{...nextPeer,request:{runId:nextPeer.runId}}:{});await settle();
    same(reads().at(-1)?.target.wallpaperPlaybackFallback,undefined,'the pending carry does not refill its one-shot allowance: '+mode);
   }finally{held.resolve(original);try{sample.host.stop();}finally{Date.now=savedNow;}}
  }
  // A failed lookup does not tell us that the inherited derivative ID changed.
  for(const mode of ['recovered','binding-changed','missing','hidden','off'] as const){
   const savedNow=Date.now;let now=10000,reads=0;Date.now=()=>now;
   const hint={assetId:reduced.asset!.id,bindingRevision:original.bindingRevision};
   const next={...reduced,bindingRevision:original.bindingRevision+1,asset:{...reduced.asset!,id:'current-derivative'}};
   const sample=fixture({lookup:async target=>{
    ++reads;
    if(reads===3)throw new IpcTimeoutError('gameMedia.resolve');
    if(reads===4&&mode==='binding-changed')return next;
    if(reads===4&&mode==='missing')return {...original,ready:false,deleted:true};
    return target.wallpaperPlaybackFallback?original:reduced;
   }});
   const hints=()=>sample.calls.filter(c=>c.command==='lookup').map(c=>c.target.wallpaperPlaybackFallback);
   try{
    sample.context();await settle();sample.status(recovery);await settle();
    now+=700;sample.context('570',2);await settle();
    const waiting=[...sample.timers.values()][0];
    same([hints(),sample.timers.size,waiting?.ms],[ [undefined,hint,hint],1,20000],'temporary failure owns only the original slow read retry: '+mode);
    now+=20000;
    if(mode==='hidden'||mode==='off'){
     if(mode==='hidden')sample.context('570',3,false);
     else{sample.enable(false);sample.change('settings');}
     await settle();waiting.fn();await settle();
     same([reads,sample.timers.size,sample.output().at(-1)?.entry],[3,0,null],'withdrawal cancels the inherited lookup and its retry: '+mode);
    }else{
     await sample.fire();
     same([hints().at(-1),reads,sample.timers.size],[hint,4,0],'the current retry must still carry the exact original hint: '+mode);
     same(sample.output().at(-1)?.entry?.assetId,mode==='binding-changed'?next.asset.id:mode==='missing'?undefined:original.asset!.id,'only the current lookup can supply playable media: '+mode);
     waiting.fn();await settle();same(reads,4,'a spent retry cannot issue another read');
     // A conclusive incompatible reply retires the hint in this context.
     if(mode!=='recovered'){
      sample.change('asset');await settle();
      same(hints().at(-1),undefined,'a confirmed incompatible result retires the inherited hint: '+mode);
     }
     sample.context('570',3);await settle();same(hints().at(-1),undefined,'the next selection cannot inherit an expired hint: '+mode);
    }
    same([sample.failures.length,sample.calls.filter(c=>c.command==='ensure').length],[0,0],'read retry cannot invalidate media or prepare a replacement: '+mode);
   }finally{try{sample.host.stop();}finally{Date.now=savedNow;}}
  }
  // Native can rebuild a missing derivative without editing the original binding.
  for(const order of ['replaced-during-fallback','replaced-after-original'] as const){
   const replacement={...reduced,asset:{...reduced.asset!,id:'rebuilt-720p30'},url:'http://fixture/rebuilt-720p30'};
   let active=reduced;
   const sample=fixture({lookup:async target=>{
    const failedId=target.wallpaperPlaybackFallback?.assetId;
    if(failedId===recovery.assetId&&order==='replaced-during-fallback')active=replacement;
    return failedId===active.asset!.id?original:active;
   }});
   const reads=()=>sample.calls.filter(c=>c.command==='lookup');
   try{
    sample.context();await settle();sample.status(recovery);await settle();
    if(order==='replaced-after-original'){
     same(sample.output().at(-1).entry.assetId,original.asset!.id,'first fallback reached the original');
     active=replacement;sample.change('asset');await settle();
    }
    same([sample.output().at(-1).contextSeq,sample.output().at(-1).entry.assetId],[1,replacement.asset.id],'native replaces the derivative under the same binding: '+order);
    same(sample.output().at(-1).fallbackFromAssetId,undefined,'replacement is not an original fallback');
    const next={...recovery,assetId:replacement.asset.id};
    const before=reads().length;
    sample.status(recovery);await settle();
    same(reads().length,before,'late report for the replaced derivative is ignored');
    sample.status(next);sample.status(next);await settle();
    same(reads().length,before+1,'replacement can recover with exactly one lookup: '+order);
    same(reads().at(-1)?.target.wallpaperPlaybackFallback,{assetId:replacement.asset.id,bindingRevision:original.bindingRevision},'the fallback proof names the replacement');
    same([sample.output().at(-1).entry.assetId,sample.failures.length,sample.timers.size],[original.asset!.id,0,0],'replacement falls back with no cache mutation or timer');
    same(sample.output().at(-1).fallbackFromAssetId,replacement.asset.id,'replacement fallback identifies only the current derivative');
   }finally{sample.host.stop();}
  }
  // Win5 10:11:09-11: Home to Detail reissued the same card within 774 ms.
  // The 01:52:17-19 trace instead has one intervening card before the return.
  for(const mode of ['same-visible','same-expired','quick','field-return','near-expiry','expired','hidden','same-hidden-field','same-hidden-expired','same-hidden-native-denial','new-binding','another-card','original-failed','original-unavailable'] as const){
   const realNow=Date.now;let now=10000,attempt=0;Date.now=()=>now;
   const other=pairedEntry(99),updated=pairedEntry(570,2);
   const sample=fixture({lookup:async target=>{
    if(target.appId!==570)return other;
    if(mode==='new-binding'&&attempt>0)return {...reduced,bindingRevision:updated.bindingRevision};
    if(!target.wallpaperPlaybackFallback)return reduced;
    if(mode==='original-unavailable')return {...original,ready:false};
    return original;
   }});
   const reads=()=>sample.calls.filter(c=>c.command==='lookup');
   try{
    sample.context();await settle();sample.status(recovery);await settle();
    if(mode==='original-failed'){
     sample.status({...recovery,assetId:original.asset!.id,status:'playback-failed'});await settle();
    }
    now+=300;
    if(mode==='hidden'||mode.startsWith('same-hidden')){sample.context('570',2,false);await settle();}
    if(mode==='same-hidden-native-denial'){sample.foreground(nativeProof({foreground:false,reason:'minimized'}));await settle();}
    if(!mode.startsWith('same-')){sample.context('99',3);await settle();}
    if(mode==='another-card'){sample.context('100',4);await settle();}
    now+=mode==='expired'||mode==='same-expired'||mode==='same-hidden-expired'?19700:mode==='near-expiry'?19699:mode==='field-return'||mode==='same-hidden-field'?16700:mode==='same-visible'?474:1700;
    ++attempt;
    const readCount=reads().length;
    sample.context('570',5);await settle();
    same(reads().length-readCount,1,'return performs just one lookup: '+mode);
    const keptOriginal=mode==='same-visible'||mode==='quick'||mode==='field-return'||mode==='near-expiry'||mode==='same-hidden-field';
    const used=keptOriginal||mode==='new-binding';
    same(reads().at(-1)?.target.wallpaperPlaybackFallback,used?{assetId:reduced.asset!.id,bindingRevision:original.bindingRevision}:undefined,'only exact quick return is eligible: '+mode);
    same(sample.output().at(-1).entry.assetId,keptOriginal?original.asset!.id:reduced.asset!.id,'valid native original result or current derivative: '+mode);
    same(sample.output().at(-1).fallbackFromAssetId,undefined,'revisit has no new playback-interrupted request: '+mode);
    if(mode==='same-visible'){
     const readCount=reads().length;
     sample.status({...recovery,contextSeq:1});await settle();
     same(reads().length,readCount,'late report for the old context cannot rearm the carry');
     sample.context('570',6);await settle();
     same(reads().at(-1)?.target.wallpaperPlaybackFallback,undefined,'one same-card reissue cannot refill the bypass');
     same(sample.output().at(-1).entry.assetId,reduced.asset!.id,'the next independent request still prefers the derivative');
    }else if(keptOriginal||mode==='new-binding'){
     sample.context('99',6);await settle();sample.context('570',7);await settle();
     same(reads().at(-1)?.target.wallpaperPlaybackFallback,undefined,'one quick return cannot refill the bypass: '+mode);
    }
    same(sample.timers.size,0,'return adds no timer: '+mode);
    same(sample.failures.length,mode==='original-failed'?1:0,'temporary fallback never writes failure state: '+mode);
   }finally{try{sample.host.stop();}finally{Date.now=realNow;}}
  }
 });
await run('appearance changes update same asset without duplicate ready announcement',async()=>{
 const gate=deferred();let hold=false,asset=pairedEntry(570,1);
 const f=fixture({lookup:async()=>hold?gate.promise as Promise<GameMediaEntry>:asset});
 const mediaCalls=()=>f.calls.filter(c=>['lookup','ensure','inventory','foreground-read','gameMedia.shortcut'].includes(c.command)).length;
 try{
  f.context();await settle();const ready=f.frames.filter(m=>m.type==='wallpaper-ready').length;
  const before=mediaCalls(),beforeFrames=f.output().length;
  const stringify=JSON.stringify;
  let bodyEncodes=0,wireEncodes=0;
  JSON.stringify=((value:unknown,...args:any[])=>{
   const message=value as {type?:string;entry?:{assetId?:string};stateOwner?:string}|null;
   if(message?.type==='wallpaper'&&message.entry?.assetId==='asset-570'){
    if(message.stateOwner)++wireEncodes;else ++bodyEncodes;
   }
   return Reflect.apply(stringify,JSON,[value,...args]);
  }) as typeof JSON.stringify;
  try{for(let i=0;i<24;i++){f.appearance(i===23?.4:(i+1)/100);f.change('settings');await settle();}}
  finally{JSON.stringify=stringify;}
  const frameEncodes={bodyEncodes,wireEncodes,frames:f.output().length-beforeFrames};
  console.log('WALLPAPER_FRAME_ENCODINGS '+JSON.stringify(frameEncodes));
  same(frameEncodes,{bodyEncodes:0,wireEncodes:24,frames:24},'each sent frame computes one full envelope signature');
  const latest=f.output().at(-1),styleMediaCalls=mediaCalls()-before;
  console.log('WALLPAPER_APPEARANCE_WORK '+JSON.stringify({updates:24,styleMediaCalls,revision:latest.entry.revision}));
  same([latest.opacity,latest.entry.revision],[.4,'1'],'appearance republished with the original asset');
  same(f.frames.filter(m=>m.type==='wallpaper-ready').length,ready,'ready only sent on transition');
  same(styleMediaCalls,0,'style-only changes do not access the media owner');
  hold=true;f.change('asset','steam-570');await settle();
  const started=mediaCalls();f.appearance(.7);f.change('settings');await settle();
  same([mediaCalls(),f.output().at(-1).opacity,f.output().at(-1).entry.revision],[started,.7,'1'],'current frame can repaint while a real cache read is in flight');
  asset=pairedEntry(570,2);hold=false;gate.resolve(asset);await settle();
  same([mediaCalls(),f.output().at(-1).opacity,f.output().at(-1).entry.revision],[started,.7,'2'],'real publication settles once with latest appearance');
  f.context('570',2,false);await settle();const hidden=mediaCalls();f.appearance(.6);f.change('settings');await settle();
  same([mediaCalls(),f.output().at(-1).entry],[hidden,null],'style cannot revive a hidden asset');
  f.context('570',3,true);await settle();const visible=mediaCalls();f.enable(false);f.appearance(.3);f.change('settings');await settle();
  same([mediaCalls(),f.output().at(-1).enabled,f.output().at(-1).entry],[visible,false,null],'combined OFF and appearance update revokes the frame');
  f.enable(true);f.change('settings');await settle();same([f.output().at(-1).entry.revision,f.output().at(-1).opacity],['2',.3],'ON still uses fresh foreground and media proof');
  same(f.timers.size,0,'appearance never owns a timer');
 }finally{f.host.stop();gate.resolve(asset);await settle();}
});
await run('shortcut IDs and unavailable mapping never fall back to title guesses',async()=>{const calls:any[]=[];const call=(async(command:string,args:any)=>{calls.push({command,args});return {};}) as any;same(await resolveWallpaperTarget('0','game',call),null,'zero rejected');same(await resolveWallpaperTarget('18446744073709551616','game',call),null,'overflow rejected');same(await resolveWallpaperTarget('4131894616','game',call),null,'unknown shortcut unresolved');same(calls.length,1,'only real VDF lookup');
 let mapping:any={};const f=fixture({shortcutRead:async()=>mapping});
 try{
  f.context('4131894616');await settle();await settle();
  same(f.output().at(-1).entry,null,'unavailable shortcut remains unguessed');
  same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,1,'one initial real mapping lookup');
  same(f.timers.size,0,'missing mapping adds no polling');
  mapping={executable:'G:/Games/local.exe',name:'Local Game',shortcutAppId:'4131894616',steamAccount:'17'};
  f.change('asset');await settle();await settle();
  same(f.output().at(-1)?.entry?.assetId,'asset-570','existing media notification recovers the same selected shortcut');
  same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,2,'one fresh mapping after observed source change');
  for(let n=0;n<1000;n++)f.change('asset');await settle();await settle();
  same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,2,'successful mapping stays cached through 1000 notifications');
  same(f.timers.size,0,'recovered mapping has no polling');
 }finally{f.host.stop();}
});
await run('card selection does not rescan inventory; return from hidden or reconnect does',async()=>{
 const f=fixture();const count=(command:string)=>f.calls.filter(call=>call.command===command).length;
 try{
  f.context('570',1);await settle();const initial=count('inventory');
  f.context('1091500',2);await settle();same(count('inventory'),initial,'card changes do not enumerate the library');
  f.context('1091500',3,false);f.context('1091500',4,true);await settle();same(count('inventory'),initial+1,'visible return refreshes known shortcuts');
  const foregroundReads=count('foreground-read');
  f.connect();f.context('1091500',1);await settle();
  same([count('inventory'),count('foreground-read')],[initial+1,foregroundReads],'duplicate attach keeps current context and ignores an old sequence');
  const peer={...f.peer,connection:'2',connectionRevision:2};
  f.connect(peer);await settle();same(count('inventory'),initial+1,'reconnect without a visible context does no scan');
  same(count('foreground-read'),foregroundReads,'reconnect without visibility does not request foreground');
  f.context('1091500',1,true,peer);await settle();
  same(count('inventory'),initial+2,'new visible peer context rechecks current inventory');
  same(count('foreground-read'),foregroundReads+1,'new visible peer requests foreground without a passive native event');
 }finally{f.host.stop();}
});
await run('unrelated UI settings do not query selected media',async()=>{const f=fixture();f.context();await settle();const count=f.calls.length;f.change('settings');f.change('settings');await settle();same(f.calls.length,count,'unchanged wallpaper settings do no native reads');f.host.stop();});

await run('selected shortcut reads existing launcher wallpaper without preparing it',async()=>{
 const id='4131894616',exe='G:/Games/local.exe';
 const video={...entry(106),currentGameWallpaperFallback:true as const,dynamicReady:true};
 const missing={key:'exe-fixture',bindingRevision:0,status:'missing',ready:false};
 let failures=0;
 const f=fixture({lookup:async target=>target.currentGameWallpaper===true&&target.executable===exe&&!("appId" in target)?video:
  missing,ensure:async()=>missing,playbackFailed:async()=>{if(++failures===1)throw Error('fixture failure transport');return video;}});
 try{
  f.context(id);await settle();
  same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,1,'the selected shortcut must be read through the current Steam account');
  same(f.output().at(-1)?.entry?.assetId,video.asset!.id,'selected shortcut must reuse the existing launcher video');
  same(f.output().at(-1).appId,id,'the Decky frame keeps the selected shortcut ID');
  same(f.calls.filter(c=>c.command==='ensure').length,0,'a read-only display fallback cannot prepare more media');
  same(f.calls.filter(c=>c.command==='lookup').length,1,'the fallback does not need a second resolve call');
  same(f.calls.filter(c=>c.command==='selectSteamTarget').at(-1).target.appId,0,'display reuse never promotes the unresolved shortcut');
  const demand=f.calls.find(c=>c.command==='lookup').demand;
  same([demand.demandConsumer,demand.current()],['steam',true],'the fallback still needs native foreground demand');
  f.status({contextSeq:1,appId:id,assetId:video.asset!.id,bindingRevision:video.bindingRevision,status:'playback-failed'});await settle();
  same(f.timers.size,1,'unacknowledged decoder failure schedules one recheck');await f.fire();
  same(f.failures.map(v=>[v.key,v.assetId,v.bindingRevision]),[[video.key,video.asset!.id,video.bindingRevision],[video.key,video.asset!.id,video.bindingRevision]],'retry checks and reports the same canonical asset revision');
  f.context(id,2,false);await settle();const reads=f.calls.filter(c=>c.command==='lookup').length;
  f.change('asset','steam-106');await settle();
  same(demand.current(),false,'hiding revokes the original foreground demand');
  same(f.calls.filter(c=>c.command==='lookup').length,reads,'hidden shortcut cannot use the fallback');
 }finally{f.host.stop();}
 const known=fixture({shortcut:{executable:exe,appId:106,verified:true},lookup:async()=>({...entry(106),staticReady:true,dynamicReady:true})});
 try{known.context(id);await settle();const target=known.calls.find(c=>c.command==='lookup').target;
  same([target.appId,target.currentGameWallpaper],[106,undefined],'verified shortcut keeps its explicit AppID');
  same(known.output().at(-1)?.entry?.assetId,'asset-106','verified shortcut still returns normal media');
 }finally{known.host.stop();}
 const absent=fixture({lookup:async()=>missing,ensure:async()=>missing});
 try{absent.context(id);await settle();const prepared=absent.calls.filter(c=>c.command==='ensure');
  same(prepared.map(c=>[c.target.appId,c.target.executable,c.target.currentGameWallpaper]),[[0,exe,undefined]],'missing video retains original serial admission using the real shortcut target');
 }finally{absent.host.stop();}
});

await run('new selection and hidden route withdraw the previous interactive preparation priority',async()=>{
 const f=fixture();f.context('570',1);await settle();same(f.calls.filter(c=>c.command==='selectSteamTarget').at(-1).target.appId,570,'confirmed current target owns foreground quota');f.context('1091500',2);same(f.calls.filter(c=>c.command==='selectSteamTarget').at(-1).target,null,'old target is downgraded before asynchronous identity');await settle();same(f.calls.filter(c=>c.command==='selectSteamTarget').at(-1).target.appId,1091500,'new confirmed target promoted');f.context('1091500',3,false);await settle();same(f.calls.filter(c=>c.command==='selectSteamTarget').at(-1).target,null,'hidden route relinquishes foreground quota');f.host.stop();
});
await run('reenabling resumes the selected game without another card movement',async()=>{const f=fixture();f.context();await settle();f.enable(false);f.change('settings');await settle();const before=f.calls.filter(c=>c.command==='lookup').length;f.enable(true);f.change('settings');await settle();same(f.frames.filter(c=>c.type==='wallpaper-ready').at(-1).enabled,true,'ON announced');same(f.output().at(-1).entry.assetId,'asset-570','current cached selection restored');same(f.calls.filter(c=>c.command==='lookup').length,before+1,'same selected context is refreshed once');f.host.stop();});
await run('OFF fences an in-flight download completion and remains idle',async()=>{let complete!:(entry:GameMediaEntry)=>void;const pending=new Promise<GameMediaEntry>(resolve=>{complete=resolve;});const f=fixture({ensure:()=>pending});f.context();await settle();f.enable(false);f.change('settings');await settle();const frameCount=f.output().length;complete(entry(570,2));await settle();same(f.output().length,frameCount,'late completion cannot resurrect playback');same(f.output().at(-1).enabled,false,'OFF stays authoritative');const reads=f.calls.filter(c=>['lookup','ensure'].includes(c.command)).length;f.change('asset','steam-570');f.context('1091500',2);await settle();same(f.calls.filter(c=>['lookup','ensure'].includes(c.command)).length,reads,'asset changes and new cards do not read media while OFF');f.host.stop();});


await run('committed wake waits for fresh visible context then republishes the cache',async()=>{
 const f=fixture();f.context('4131894616',1);await settle();const before=f.calls.filter(c=>c.command==='gameMedia.shortcut').length,beforeFrames=f.output().length;f.resume(2);await settle();same(f.output().length,beforeFrames+1,'wake clears old displayed selection');same(f.output().at(-1).entry,null,'wake cannot trust pre-sleep visibility');same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,before,'wake handshake alone does not read account data');f.context('4131894616',2,true);await settle();same(f.frames.filter(c=>c.type==='wallpaper-ready'&&c.resumeGeneration!==undefined).at(-1).resumeGeneration,2,'committed native wake signalled');same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,before+1,'active Steam account is revalidated after wake');same(f.output().at(-1).entry.assetId,'asset-570','cached current wallpaper returns');const count=f.calls.length;for(const generation of [2,1,0,NaN])f.resume(generation);await settle();same(f.calls.length,count,'duplicate old and invalid wake generations are inert');f.host.stop();f.resume(3);await settle();same(f.calls.length,count+1,'stop only relinquishes selected preparation; wake callback removed');
});
await run('saved OFF survives committed wake without media or enable requests',async()=>{
 const f=fixture();f.context();await settle();f.enable(false);f.change('settings');await settle();const count=f.calls.length;f.resume(2);f.resume(3);await settle();same(f.calls.length,count,'OFF wake has no IPC or media work');same(f.frames.filter(c=>c.type==='wallpaper-ready').at(-1).enabled,false,'OFF cannot be overridden by recovery');f.host.stop();
});
await run('resume fences pre-sleep asynchronous completion and new connection still requires current context',async()=>{
 let finish!:(entry:GameMediaEntry)=>void;let reads=0;const pending=new Promise<GameMediaEntry>(resolve=>finish=resolve);const f=fixture({lookup:async()=>++reads===1?pending:entry(570,2),ensure:async()=>entry(570,2)});f.context();await settle();f.resume(2);await settle();same(reads,1,'no second read before fresh post-wake visibility');f.context('570',2);await settle();finish(entry(570,1));await settle();same(f.output().at(-1).entry.revision,'2','old pre-sleep revision cannot overwrite wake output');f.connect({...f.peer,connectionRevision:2});const before=f.output().length;f.resume(3);await settle();same(f.output().length,before,'new peer cannot reuse another connection selection');f.context('1091500',1);await settle();same(f.output().at(-1).appId,'1091500','new authenticated peer selection restores playback');f.host.stop();
});

await run('wallpaper delivery retires an old Ready send before the power callback arrives',async()=>{
 for(const stage of ['queued','retry','late-receipt','same-scope','sequence-only'] as const){
  const ready={phase:'ready' as const,generation:19,suspendSerial:1,observedNotificationSequence:21,publicationRevision:21,known:true,hardwareWritesAllowed:true};
  let current:NonNullable<ReturnType<typeof getSharedPowerLifecycle>>=ready;
  const listeners=new Map<string,(x:any)=>void>();
  const shared=createSharedPowerLifecycleSource({read:async()=>({...current}),listen(name,fn){listeners.set(name,fn);return()=>{listeners.delete(name);};}});
  const publish=()=>listeners.get('power.lifecycleChanged')?.({...current});
  let finish:((accepted:boolean)=>void)|undefined;
  const f=fixture({nativePower:true,readPower:()=>current,reply:async message=>{
   if(message.type!=='wallpaper-ready'||!message.enabled)return true;
   if(stage==='late-receipt')return new Promise(resolve=>{finish=resolve;});
   return stage!=='retry'||f.frames.filter(m=>m.type==='wallpaper-ready'&&m.enabled).length>1;
  }},shared);
  const positives=()=>f.frames.filter(m=>m.type==='wallpaper-ready'&&m.enabled).length;
  try{
   publish();
   if(stage==='retry'||stage==='late-receipt'){await settle();same(positives(),1,'old transport attempted once while Ready');}
   current=stage==='same-scope'?{...ready,publicationRevision:22}:stage==='sequence-only'?{...ready,observedNotificationSequence:22,publicationRevision:22}:{...ready,generation:20,suspendSerial:2,observedNotificationSequence:22,publicationRevision:22};
   if(stage==='retry')await f.fire();
   if(stage==='late-receipt'){assert.ok(finish);finish(false);}
   await settle();
   same(positives(),stage==='queued'||stage==='sequence-only'?0:1,stage+': an old positive write cannot cross the live Ready boundary');
   same(f.timers.size,0,stage+': no retired retry remains');
   if(stage==='sequence-only'){
    publish();await settle();
    same(f.frames.filter(m=>m.type==='wallpaper-ready'&&m.enabled).map(m=>m.requestContext),[true],'successor Ready requests fresh visibility after retiring the old packet');
    const wire=f.calls.find(c=>c.command==='deckySidebar.mirrorReply'&&c.args.message.type==='wallpaper-ready'&&c.args.message.enabled).args;
    same([wire.powerScope,wire.powerPublicationRevision],[[19,1,22],22],'fresh Ready carries its current Native stamp');
    same('powerScope' in wire.message,false,'power stamp is IPC metadata, not a Steam payload field');
    same(f.calls.filter(c=>c.command==='lookup').length,0,'no media read before fresh visibility');
    f.context();await settle();same(f.output().at(-1)?.entry?.assetId,'asset-570','fresh visibility can deliver a current frame');
   }else if(stage!=='same-scope'){
    current={...current,phase:'suspending',hardwareWritesAllowed:false,publicationRevision:23};publish();await settle();
    same(f.frames.filter(m=>m.type==='wallpaper-ready').at(-1)?.enabled,false,'revocation still delivers without Ready');
    const off=f.calls.filter(c=>c.command==='deckySidebar.mirrorReply'&&c.args.message.type==='wallpaper-ready').at(-1).args;
    same(Object.keys(off).sort(),['connection','message'],'revocation has no Native power dependency');
   }
  }finally{f.host.stop();finish?.(false);}
 }
});

await run('late power Ready cannot mask wallpaper OFF behind the initial settings snapshot',async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:91,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const f=fixture({nativePower:true},shared);
 try{
  await settle();f.context();await settle();
  same(!!f.output().at(-1)?.entry,true,'visible media after late power admission');
  const ready=()=>f.frames.filter(frame=>frame.type==='wallpaper-ready').at(-1)?.enabled;
  same(ready(),true,'power recovery announced ON');
  f.enable(false);f.change('settings');await settle();
  same(ready(),false,'first OFF after delayed power admission reaches the decoder');
  same(f.output().at(-1)?.entry,null,'OFF clears the delivered frame');
  same(f.calls.filter(c=>c.command==='selectSteamTarget').at(-1)?.target,null,'OFF releases media selection');
 }finally{f.host.stop();}
});
await run('settings notifications during sleep preserve resume and the next OFF transition',async()=>{
 const ready={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 let current:NonNullable<ReturnType<typeof getSharedPowerLifecycle>>=ready;
 const listeners=new Map<string,(x:any)=>void>();
 const shared=createSharedPowerLifecycleSource({read:async()=>({...current}),listen(name,fn){listeners.set(name,fn);return()=>{listeners.delete(name);};}});
 const publish=()=>listeners.get('power.lifecycleChanged')?.({...current});
 // Read back the same admission revision emitted by the shared lifecycle.
 const f=fixture({nativePower:true},shared);
 const mediaReads=()=>f.calls.filter(c=>['lookup','ensure','foreground-read'].includes(c.command)).length;
 try{
  await settle();f.context();await settle();
  same(!!f.output().at(-1)?.entry,true,'initial visible video');
  current={...ready,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:5,observedNotificationSequence:8,publicationRevision:13};
  publish();await settle();
  const before=mediaReads();
  f.appearance(.45);f.change('settings');await settle();
  same(mediaReads(),before,'style update while suspended cannot start media');
  current={...ready,suspendSerial:5,observedNotificationSequence:9,publicationRevision:14};
  publish();await settle();f.context('570',2);await settle();
  same(f.output().at(-1)?.opacity,.45,'effective appearance survives resume');
  const playing=mediaReads();
  f.change('settings');await settle();
  same(mediaReads(),playing,'duplicate settings do not read media again');
  f.enable(false);f.change('settings');await settle();
  same(f.output().at(-1)?.enabled,false,'OFF after resume clears video');
  const count=f.frames.length;
  for(let i=0;i<32;++i)f.change('settings');
  await settle();
  same([mediaReads(),f.frames.length],[playing,count],'duplicate OFF sends nothing and does not look up media');
  f.enable(true);f.change('settings');await settle();
  f.context('570',3);await settle();
  same(!!f.output().at(-1)?.entry,true,'explicit re-enable restores video with fresh context');
  current={...ready,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:6,observedNotificationSequence:10,publicationRevision:15};
  publish();await settle();
  f.enable(false);f.change('settings');await settle();
  const disabledReads=mediaReads(),disabledFrames=f.frames.length;
  current={...ready,suspendSerial:6,observedNotificationSequence:11,publicationRevision:16};
  publish();await settle();
  same([mediaReads(),f.frames.length],[disabledReads,disabledFrames],'OFF during sleep stays idle on wake');
  f.enable(true);f.change('settings');await settle();
  same(f.frames.filter(frame=>frame.type==='wallpaper-ready').at(-1)?.enabled,true,'new ON reaches the page');
  same(mediaReads(),disabledReads,'ON waits for new visible context');
  f.context('570',4);await settle();
  same(!!f.output().at(-1)?.entry,true,'fresh selection restores video after OFF during sleep');
 }finally{f.host.stop();}
});
await run('visible wallpaper confirms foreground edges after publication reuse',async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:91,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let proof=nativeProof({foreground:false,revision:17});
 const f=fixture({nativePower:true,foregroundRead:async()=>proof},shared);
 try{
  await settle();
  same(shared.getSharedPowerLifecycle()?.publicationAdmissionReused,true,'remount admits the same Native publication');
  f.context();await settle();
  const lookups=()=>f.calls.filter(c=>c.command==='lookup').length;
  const reads=()=>f.calls.filter(c=>c.command==='foreground-read').length;
  const before=reads();
  const delayed=nativeProof({revision:18});
  f.foreground(delayed);f.foreground(delayed);await settle();
  same(lookups(),0,'a queued foreground push cannot start media lookup');
  same(reads(),before+1,'duplicate pushes produce one current foreground read');
  f.foreground(delayed);await settle();
  same(reads(),before+1,'a repeated revision cannot trigger another read after settlement');
  proof=nativeProof({revision:19});f.foreground(proof);await settle();
  same(reads(),before+2,'a new edge obtains current foreground proof');
  same(lookups(),1,'current foreground proof starts playback for the visible card');
 }finally{f.host.stop();}
});
await run('hidden mixed foreground failures never rank a notification above native proof',async()=>{
 for(const order of ['race-timeout','timeout-race','race-race']){
  const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
  const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
  const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
  let reads=0;
  const failures=order.split('-'),live=nativeProof({revision:3});
  const f=fixture({nativePower:true,foregroundRead:async()=>{
   const result=failures[reads++];
   if(result==='timeout')throw new IpcTimeoutError('gameMedia.steamForeground');
   if(result==='race')return nativeProof({known:false,foreground:false,current:false,mode:'unknown',pid:0,birth:'0',window:'0',reason:'foreground-changed-during-read'});
   return live;
  }},shared);
  try{
   await settle();f.context('945360',1,false);await settle();
   const old=nativeProof({revision:99,ownerEpoch:'old-99'});
   f.foreground(old);await settle();f.foreground(old);await settle();
   same(reads,2,order+' bounded recovery, no duplicate');
   f.foreground(live);await settle();
   same(f.frames.filter(m=>m.type==='wallpaper-foreground-hint').map(m=>m.hintRevision),[3],order+' fresh edge still works');
   same(reads,3,order+' one live confirmation');
   same(f.timers.size,0,order+' no idle timer');
  }finally{f.host.stop();}
 }
});
await run('hidden foreground checks survive a peer change and in-flight notices',async()=>{
 for(const edge of ['replace','intervening','switch-off','show'] as const){
  const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
  const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
  const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
  const old=nativeProof({revision:99,ownerEpoch:'prior'}),
   second=nativeProof({revision:80,ownerEpoch:'prior-second'}),live=nativeProof({revision:3});
  let reads=0,release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  const f=fixture({nativePower:true,foregroundRead:async()=>{
   const n=++reads;
   if(n===3)await held;
   if(n<=4)throw new IpcTimeoutError('gameMedia.steamForeground');
   return live;
  }},shared);
  try{
   await settle();f.context('570',1,false);await settle();
   f.foreground(old);await settle();f.foreground(second);await settle();
   same(reads,3,'second confirmation is pending');
   if(edge==='replace')f.connect({connection:'2',runId:'b'.repeat(32)});
   if(edge==='intervening')f.foreground(live);
   if(edge==='switch-off'){f.enable(false);f.change('settings');}
   if(edge==='show')f.context('570',2,true);
   release();await settle();await settle();
   if(edge==='replace'){f.foreground(old);await settle();}
   if(edge==='show')await f.fire();
   same(f.frames.filter(m=>m.type==='wallpaper-foreground-hint').map(m=>m.hintRevision),
    edge==='replace'||edge==='intervening'?[3]:[],edge+' prompts only on a fresh native confirmation');
   same(f.calls.filter(c=>c.command==='lookup').length,Number(edge==='show'),edge+' only the visible page may read media');
   same(f.timers.size,0,edge+' no leftover timer');
  }finally{release();f.host.stop();}
 }
});
await run('hidden live foreground survives two delayed owner timeouts',async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let reads=0,offline=true;
 const live=nativeProof({revision:3});
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  ++reads;if(offline)throw new IpcTimeoutError('gameMedia.steamForeground');return live;
 }},shared);
 try{
  await settle();f.context('945360',1,false);await settle();
  const start=reads;
  const stale=[nativeProof({revision:99,ownerEpoch:'old-99'}),nativeProof({revision:80,ownerEpoch:'old-80'})];
  for(const hint of stale){f.foreground(hint);await settle();}
  same(reads-start,4,'two failed notifications with one bounded retry each');
  const other=nativeProof({revision:80,ownerEpoch:'other-80'});
  f.foreground(other);await settle();
  same(reads-start,6,'another owner can independently confirm an equal revision');
  stale.push(other);
  offline=false;
  for(let i=0;i<32;i++){f.foreground(stale[i%stale.length]);await settle();}
  same(reads-start,6,'duplicates from all owners stay quiet');
  f.foreground(live);await settle();
  same(f.frames.filter(m=>m.type==='wallpaper-foreground-hint').map(m=>m.hintRevision),[3],'lower live revision prompts the inactive page once');
  same(reads-start,7,'single confirmation of the new edge');
  same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'no hidden media work');
  same(f.timers.size,0,'no idle polling');
 }finally{f.host.stop();}
});
for(const recovered of [true,false])await run('hidden stale hint timeout allows a live foreground confirmation '+recovered,async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let offline=false,reads=0;
 const live=nativeProof({revision:3});
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  ++reads;
  if(offline)throw new IpcTimeoutError('gameMedia.steamForeground');
  return live;
 }},shared);
 try{
  await settle();f.context('570',1,false);await settle();
  const start=reads,old=nativeProof({revision:99,ownerEpoch:'old-99'});
  offline=true;f.foreground(old);await settle();
  f.foreground(old);await settle();
  same(reads,start+2,'one retry and no replay of old hint');
  offline=!recovered;
  for(let i=0;i<32;i++)f.foreground(live);
  await settle();
  same(f.frames.filter(m=>m.type==='wallpaper-foreground-hint').map(m=>m.hintRevision),recovered?[3]:[],'only a live read restores hidden page');
  if(!recovered){f.foreground(old);await settle();f.foreground(live);await settle();}
  same(reads,start+(recovered?3:4),'duplicate notifications cannot restart failed checks');
  same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'no hidden media work');
 }finally{f.host.stop();}
});
for(const active of [false,true])await run('hidden reused stale hint preserves the next foreground edge '+active,async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let proof=nativeProof({foreground:false,current:false,revision:1});
 const f=fixture({nativePower:true,foregroundRead:async()=>proof},shared);
 try{
  await settle();f.context('570',1,false);await settle();
  const reads=()=>f.calls.filter(c=>c.command==='foreground-read').length;
  const hints=()=>f.frames.filter(m=>m.type==='wallpaper-foreground-hint').map(m=>m.hintRevision);
  const start=reads(),old=nativeProof({revision:99,ownerEpoch:'old-99'});
  proof=nativeProof({revision:2,foreground:active,current:active});
  f.foreground(old);await settle();
  f.foreground(old);await settle();
  same(reads(),start+1,'the stale hint is confirmed only once');
  same(hints(),active?[2]:[],'only the live read may prompt');
  proof=nativeProof({revision:3,foreground:!active,current:!active});
  f.foreground(proof);await settle();
  same(reads(),start+2,'lower live revision still gets a confirmation');
  same(hints(),active?[2]:[3],'only a confirmed foreground prompts');
  if(active)same(f.timers.size,0,'blur cancels pending prompt');
  same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'no hidden media work');
 }finally{f.host.stop();}
});
await run('hidden wallpaper confirms reused foreground hints without poisoning native revisions',async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let proof=nativeProof({foreground:false,revision:17});
 let releaseRead:((value:unknown)=>void)|undefined,holdNext=false;
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  if(holdNext){holdNext=false;return new Promise(resolve=>releaseRead=resolve);}
  return proof;
 }},shared);
 try{
  await settle();
  same(shared.getSharedPowerLifecycle()?.publicationAdmissionReused,true,'remount admits the same Native publication');
  f.context('570',1,false);await settle();
  const reads=()=>f.calls.filter(c=>c.command==='foreground-read').length;
  const hints=()=>f.frames.filter(frame=>frame.type==='wallpaper-foreground-hint').map(frame=>frame.hintRevision);
  const before=reads();
  const old=nativeProof({revision:99});
  f.foreground(old);f.foreground(old);await settle();
  same(hints(),[],'a queued proof cannot prompt a hidden page after readmission');
  same(reads(),before+1,'duplicate pending hints coalesce');
  f.foreground(old);await settle();
  same(reads(),before+1,'the settled hint is not replayed');
  holdNext=true;f.foreground(nativeProof({revision:100}));
  proof=nativeProof({revision:101});f.foreground(proof);await settle();
  same(reads(),before+2,'a newer hint waits behind the active read');
  assert.ok(releaseRead);releaseRead(nativeProof({foreground:false,revision:100}));await settle();
  same(reads(),before+3,'one fresh read covers the overtaking hint');
  same(hints(),[101],'only a current Native read can prompt the hidden page');
  holdNext=true;f.foreground(nativeProof({revision:102}));
  proof=nativeProof({foreground:false,current:false,revision:134});
  for(let revision=103;revision<=134;revision++)f.foreground({...proof,revision});
  await settle();
  same(reads(),before+4,'hidden burst joins the pending foreground read');
  releaseRead(nativeProof({revision:102}));await settle();await settle();
  same(reads(),before+5,'one follow-up confirms the final blur');
  same(hints(),[101],'an overtaken positive must not prompt the hidden page');
  proof=nativeProof({revision:135});f.foreground(proof);await settle();
  same(hints(),[101,135],'a later confirmed foreground still prompts the page');
  same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'a hidden hint never authorizes media');
 }finally{f.host.stop();}
});
for(const active of [false,true])await run('visible reused foreground coalesces a burst before reading media'+(active?' while active':''),async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let release:((v:unknown)=>void)|undefined,reads=0;
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  if(++reads===1)return new Promise(resolve=>release=resolve);
  return nativeProof({foreground:active,current:active,revision:33,ownerEpoch:'focus-33'});
 }},shared);
 try{
  await settle();f.context('570',1,true);await settle();
  assert.ok(release);
  for(let revision=2;revision<=33;revision++)f.foreground(nativeProof({revision}));
  same(reads,1,'burst shares the pending check');
  release(nativeProof({revision:1}));await settle();await settle();
  const media=f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).map(c=>c.command);
  console.log('VISIBLE_FOREGROUND_BURST',JSON.stringify({active,reads,media}));
  same(reads,2,'one confirmation covers all newer notices');
  if(active){
   same(media.filter(c=>c==='inventory').length,1,'only the confirmed foreground starts inventory');
   same(f.calls.filter(c=>c.command==='lookup').map(c=>c.demand.demandRevision),[33],'only current selection reads media');
  }else same(media,[],'overtaken proof must not initiate media work');
 }finally{f.host.stop();}
});
for(const visible of [true,false])await run('blur during stale high hint confirmation visible='+visible,async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 const blur=nativeProof({revision:3,current:false,foreground:false});
 let reads=0,hold=false,release!:(proof:unknown)=>void;
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  ++reads;
  if(hold)return new Promise(resolve=>release=resolve);
  return reads===1&&visible?nativeProof({revision:1}):blur;
 }},shared);
 try{
  await settle();f.context('570',1,visible);await settle();
  const start=reads;hold=true;
  f.foreground(nativeProof({revision:99,ownerEpoch:'old-99'}));await settle();
  for(let i=0;i<32;i++)f.foreground(blur);
  same(reads,start+1,'no parallel reads');
  hold=false;release(nativeProof({revision:2}));await settle();await settle();
  same(reads,start+2,'one confirmation covers the intervening blur burst');
  same(f.calls.filter(c=>c.command==='lookup').length,visible?1:0,'no media from the stale reply');
  same(f.frames.filter(m=>m.type==='wallpaper-foreground-hint').length,0,'no stale prompt');
  if(visible)same(f.output().at(-1).foreground,false,'withdrawn');
  same(f.timers.size,0,'no extra timers');
 }finally{f.host.stop();}
});
await run('visible foreground ignores interleaved retired owner hints',async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:93,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let proof=nativeProof(),reads=0;
 const f=fixture({nativePower:true,foregroundRead:async()=>{++reads;return proof;}},shared);
 try{
  await settle();f.context();await settle();
  const old=[nativeProof({revision:99,ownerEpoch:'old-a'}),nativeProof({revision:99,ownerEpoch:'old-b'})];
  for(const notice of old){f.foreground(notice);await settle();}
  same(reads,3,'initial observation plus one confirmation per distinct owner');
  for(let i=0;i<32;++i){f.foreground(old[i%2]);await settle();}
  same(reads,3,'duplicate delayed notices never start another read');
  proof=nativeProof({revision:2,foreground:false,current:false});
  f.foreground(proof);await settle();
  same(f.output().at(-1)?.foreground,false,'blur revokes the current frame');
  proof=nativeProof({revision:3});f.foreground(proof);await settle();
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.demand.demandRevision),[1,3],'one playback per live foreground');
  same([reads,f.timers.size],[5,0],'no idle work');
 }finally{f.host.stop();}
});
await run('visible reused stale high hint cannot mask the next real blur',async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let proof=nativeProof({revision:1}),reads=0;
 const f=fixture({nativePower:true,foregroundRead:async()=>{++reads;return proof;}},shared);
 try{
  await settle();f.context('570',1,true);await settle();
  const old=nativeProof({revision:99,ownerEpoch:'old-99'});
  f.foreground(old);await settle();
  f.foreground(old);await settle();
  same(reads,2,'confirmed stale hint stays deduplicated');
  proof=nativeProof({revision:2,foreground:false,current:false});
  f.foreground(proof);await settle();
  same(f.output().at(-1).foreground,false,'current blur survives the stale hint');
  proof=nativeProof({revision:3});
  f.foreground(proof);await settle();
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.demand.demandRevision),[1,3],'current focus restores playback once');
  same([reads,f.timers.size],[4,0],'no polling');
 }finally{f.host.stop();}
});
await run('idle preparation refresh keeps policy changes without phantom demand',async()=>{
 const owner=new SharedGameMedia({workAllowed:()=>true,enabled:()=>true});
 const events:string[]=[];
 const off=owner.subscribe(reason=>events.push(reason));
 try{
  owner.reconcilePreparation();
  owner.sharedPowerChanged(true,false);
  owner.setPreparationState({backgroundBlocked:true});
  owner.setPreparationState({backgroundBlocked:false});
  await settle();
  same(events.filter(e=>e==='policy').length,2,'both policy changes delivered');
  same(events.filter(e=>e==='demand').length,0,'idle refresh has no demand work');
 }finally{off();}
});
await run('empty Steam selection queue does not broadcast phantom demand',async()=>{
 const owner=new SharedGameMedia({workAllowed:()=>true,enabled:()=>true});
 const events:string[]=[];
 const off=owner.subscribe(reason=>events.push(reason));
 try{
  for(let i=0;i<8;i++)owner.selectSteamTarget({appId:570,name:'Test',verified:true});
  owner.selectSteamTarget(null);
  await settle();
  same(events,[],'empty queue has no demand change or lookup invalidation');
 }finally{off();}
});
await run('same Steam window still releases shortcut priority before revalidation',async()=>{
 const f=fixture({foreground:nativeProof()});
 try{
  f.context('4131894616',1,true);await settle();
  const start=f.calls.length;
  f.foreground(nativeProof({revision:2,ownerEpoch:'focus-2'}));await settle();
  const changes=f.calls.slice(start).filter(c=>['selectSteamTarget','gameMedia.shortcut'].includes(c.command));
  same(changes.map(c=>c.command),['selectSteamTarget','gameMedia.shortcut','selectSteamTarget'],'shortcut must be revalidated before reprioritizing');
  same(changes[0].target,null,'old shortcut loses priority immediately');
  same(changes[2].target.shortcutAppId,'4131894616','resolved shortcut regains priority');
 }finally{f.host.stop();}
});
await run('same Steam foreground window renews demand without repeated inventory hints',async()=>{
 const f=fixture({foreground:nativeProof()});
 const count=()=>f.calls.filter(c=>c.command==='inventory').length;
 try{
  f.context('570',1,true);await settle();
  const cleared=()=>f.calls.filter(c=>c.command==='selectSteamTarget'&&c.target===null).length;
  const initialClears=cleared();
  for(let revision=2;revision<=9;revision++){
   f.foreground(nativeProof({revision,ownerEpoch:'focus-'+revision}));await settle();
  }
  same(f.calls.filter(c=>c.command==='lookup').at(-1)?.demand.demandRevision,9,'selected media uses latest ticket');
  same(count(),1,'one inventory hint while continuously visible');
  same(cleared()-initialClears,0,'direct game keeps queue priority across ticket renewals');
  f.foreground(nativeProof({revision:10,ownerEpoch:'focus-10',window:'790'}));await settle();
  same(cleared()-initialClears,1,'replacement window clears old queue priority');
  same(count(),2,'replacement window requires inventory');
  f.foreground(nativeProof({revision:11,ownerEpoch:'focus-11',window:'790',foreground:false,current:false}));await settle();
  f.foreground(nativeProof({revision:12,ownerEpoch:'focus-12',window:'790'}));await settle();
  same(count(),3,'return after blur requires inventory');
 }finally{f.host.stop();}
});
await run('visible reused foreground timeout retires the active ticket before retry',async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let reads=0;
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  if(++reads===2)throw Error('fixture transport timeout');
  return nativeProof({revision:reads,ownerEpoch:'focus-'+reads});
 }},shared);
 try{
  await settle();f.context('570',1,true);await settle();
  const first=f.calls.find(c=>c.command==='lookup').demand;
  same(first.current(),true,'initial visible ticket');
  f.foreground(nativeProof({revision:2}));await settle();
  same(reads,2,'one recheck');
  same(first.current(),false,'unavailable recheck revokes the old demand');
  same(f.output().at(-1).foreground,false,'unavailable reply cannot claim foreground');
  same(f.output().at(-1).entry,null,'video withdrawn');
  same([...f.timers.values()].map(t=>t.ms),[1000],'one original retry');
  await f.fire();await settle();
  same(reads,3,'one fresh confirmation');
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.demand.demandRevision),[1,3],'new ticket alone restores media');
  same(f.timers.size,0,'dormant after success');
 }finally{f.host.stop();}
});
await run('visible reused foreground can recover after exhausted revision races',async()=>{
 for(const outcome of ['ready','blur','unavailable'] as const){
  const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
  const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
  const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
  let reads=0;
  const f=fixture({nativePower:true,foregroundRead:async()=>{
   if(++reads<=4||outcome==='unavailable')return nativeProof({known:false,foreground:false,current:false,mode:'unknown',pid:0,birth:'0',window:'0',reason:'foreground-changed-during-read'});
   return nativeProof({revision:4,current:outcome==='ready',foreground:outcome==='ready'});
  }},shared);
  try{
   await settle();f.context();await settle();
   const old=nativeProof({revision:99,ownerEpoch:'old-99'});
   f.foreground(old);
   for(const delay of [1000,5000,20000]){
    same([...f.timers.values()].map(t=>t.ms),[delay],'reuse existing bounded retries');
    await f.fire();
   }
   f.foreground(old);await settle();
   same([reads,f.timers.size],[4,0],'no polling after exhaustion');
   const fresh=nativeProof({revision:4});
   for(let i=0;i<32;i++)f.foreground(fresh);
   await settle();
   same([reads,f.timers.size],[5,0],'one confirmation for a new event after revision races');
   same(f.calls.filter(c=>c.command==='lookup').length,Number(outcome==='ready'),'only a fresh positive read authorizes media');
   if(outcome==='unavailable'){
    for(let i=5;i<37;i++)f.foreground(nativeProof({revision:i}));
    await settle();same([reads,f.timers.size],[5,0],'failed recovery cannot restart itself');
   }
  }finally{f.host.stop();}
 }
});
for(const stale of [false,true])for(const recovered of [true,false])await run('visible reused foreground exhausted transport gets one new hint check '+recovered+(stale?' after stale notice':''),async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let reads=0;
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  if(++reads<=4||!recovered)throw Error('fixture transport offline');
  return nativeProof({revision:36,ownerEpoch:'focus-36'});
 }},shared);
 try{
  await settle();f.context('570',1,true);await settle();
  const old=nativeProof({revision:99,ownerEpoch:'old-99'});
  if(stale)f.foreground(old);
  for(const delay of [1000,5000,20000]){
   same([...f.timers.values()].map(t=>t.ms),[delay],'original bounded delay');
   await f.fire();await settle();
  }
  same(reads,4,'automatic budget exhausted');
  if(stale){f.foreground(old);await settle();same(reads,4,'old duplicate does not spend recovery');}
  f.foreground(nativeProof({foreground:false,current:false,revision:2}));await settle();
  same(reads,4,'blur does not replenish transport');
  for(let revision=3;revision<=34;revision++)f.foreground(nativeProof({revision}));
  await settle();await settle();
  same(reads,5,'one fresh foreground check after exhaustion');
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.demand.demandRevision),recovered?[36]:[],'current proof alone selects media');
  if(!recovered)for(let revision=35;revision<=66;revision++)f.foreground(nativeProof({revision}));
  await settle();
  same(reads,5,'failed one-shot cannot loop');
  same(f.timers.size,0,'no new retry timers');
 }finally{f.host.stop();}
});
for(const outcome of ['recovered','offline','blur'])await run('foreground edge during last automatic timeout '+outcome,async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let reads=0,fail!:(e:Error)=>void;
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  if(++reads===4)return new Promise((_,reject)=>fail=reject);
  if(reads<=3||outcome==='offline')throw new IpcTimeoutError('gameMedia.steamForeground');
  return nativeProof({revision:35});
 }},shared);
 try{
  await settle();f.context('570',1,true);await settle();
  for(let i=0;i<3;i++){await f.fire();await settle();}
  for(let revision=2;revision<=33;revision++)f.foreground(nativeProof({revision}));
  if(outcome==='blur')f.foreground(nativeProof({revision:34,foreground:false,current:false}));
  same(reads,4,'no parallel reads');
  fail(new IpcTimeoutError('gameMedia.steamForeground'));await settle();await settle();
  if(outcome==='offline'){f.foreground(nativeProof({revision:36}));await settle();}
  same(reads,outcome==='blur'?4:5,'use at most one recovery read for the pending edge');
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.demand.demandRevision),outcome==='recovered'?[35]:[],'only confirmed media');
  same(f.timers.size,0,'no added retry timers');
 }finally{f.host.stop();}
});
for(const active of [true,false,'overtaken'] as const)await run('exhausted foreground confirms an overtaken recovery once '+active,async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let reads=0;
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  if(++reads<=4)throw Error('fixture transport offline');
  if(reads===5)return nativeProof({revision:5,ownerEpoch:'focus-5'});
  if(active==='overtaken'&&reads===6){
   for(let revision=38;revision<=69;revision++)f.foreground(nativeProof({revision,ownerEpoch:'focus-'+revision}));
  }
  return nativeProof({foreground:!!active,current:!!active,revision:37,ownerEpoch:'focus-37'});
 }},shared);
 try{
  await settle();f.context('570',1,true);await settle();
  for(let i=0;i<3;i++){await f.fire();await settle();}
  same(reads,4,'original automatic retries exhausted');
  for(let revision=5;revision<=37;revision++)f.foreground(nativeProof({revision,ownerEpoch:'focus-'+revision}));
  await settle();await settle();
  same(reads,6,'one confirmation for all hints overtaking the recovery');
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.demand.demandRevision),active===true?[37]:[],'only latest proof can start playback');
  same(f.timers.size,0,'no timer refill');
 }finally{f.host.stop();}
});
for(const active of [false,true])await run('visible reused playing blur duplicates share one check '+active,async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let reads=0,lookups=0,release!:(v:unknown)=>void;
 const f=fixture({nativePower:true,foregroundRead:async()=>++reads===1?nativeProof({revision:1}):new Promise(resolve=>release=resolve),
  lookup:async()=>pairedEntry(570,++lookups)},shared);
 try{
  await settle();f.context('570',1,true);await settle();
  same(f.output().at(-1).entry?.bindingRevision,1,'active before blur');
  const start=f.output().length;
  const blur=nativeProof({foreground:false,current:false,revision:2,ownerEpoch:'focus-2'});
  for(let i=0;i<32;i++)f.foreground(blur);
  await settle();
  same(f.output().slice(start).map(m=>[m.foreground,m.entry]),[[false,null]],'withdraw once while pending');
  release(active?nativeProof({revision:3,ownerEpoch:'focus-3'}):blur);await settle();
  f.foreground(blur);await settle();
  same([reads,lookups,f.timers.size],[2,active?2:1,0],'duplicates do not restart checks or media');
  same(f.output().at(-1).entry?.bindingRevision,active?2:undefined,'only fresh foreground restores playback');
  same(f.output().slice(start).filter(m=>!m.entry).length,1,'one withdrawal per blur');
 }finally{f.host.stop();}
});
for(const stale of [false,true])await run('visible reused blur holds back an in-flight media reply until confirmation'+(stale?' behind stale hint':''),async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:92,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 const shared=createSharedPowerLifecycleSource({read:async()=>power,listen:()=>()=>{}});
 const off=shared.onSharedPowerLifecycle(()=>{});await settle();off();
 let reads=0,lookups=0,releaseMedia!:(v:GameMediaEntry)=>void,releaseProof!:(v:unknown)=>void;
 const f=fixture({nativePower:true,foregroundRead:async()=>{
  if(++reads===2)return new Promise(resolve=>releaseProof=resolve);
  return nativeProof({revision:reads,ownerEpoch:'focus-'+reads});
 },lookup:async()=>++lookups===1?new Promise<GameMediaEntry>(resolve=>releaseMedia=resolve):pairedEntry(570,2)},shared);
 try{
  await settle();f.context('570',1,true);await settle();
  const blur=nativeProof({foreground:false,current:false,revision:2,ownerEpoch:'focus-2'});
  if(stale){f.foreground(nativeProof({revision:99,ownerEpoch:'old-99'}));await settle();}
  f.foreground(blur);await settle();
  same(reads,2,'one in-flight blur confirmation');
  releaseMedia(pairedEntry(570,1));await settle();
  same(f.output().filter(m=>m.entry).length,0,'no late video after a newer blur notice');
  releaseProof(blur);await settle();
  same(f.output().at(-1).foreground,false,'blur stays withdrawn');
  f.foreground(nativeProof({revision:3,ownerEpoch:'focus-3'}));await settle();
  same(f.output().at(-1).entry?.bindingRevision,2,'confirmed foreground restores only current media');
  same([reads,lookups,f.timers.size],[3,2,0],'one read per edge with no retry');
 }finally{f.host.stop();}
});
await run('deferred foreground notice waits for confirmation on reused Ready',async()=>{
 const power={known:true,phase:'ready' as const,hardwareWritesAllowed:true,notificationPending:false,generation:93,suspendSerial:4,observedNotificationSequence:7,publicationRevision:12};
 let hold=false,releasePower:((value:typeof power)=>void)|undefined;
 const shared=createSharedPowerLifecycleSource({read:async()=>hold?new Promise(resolve=>releasePower=resolve):power,listen:()=>()=>{}});
 const other=shared.onSharedPowerLifecycle(()=>{});await settle();other();hold=true;
 const f=fixture({nativePower:true,foreground:nativeProof({foreground:false,revision:18})},shared);
 try{
  await settle();assert.ok(releasePower);
  f.foreground(nativeProof({revision:99}));await settle();
  releasePower(power);await settle();
  same(shared.getSharedPowerLifecycle()?.publicationAdmissionReused,true,'deferred Ready reuses the Native publication');
  same(f.frames.filter(x=>x.type==='wallpaper-foreground-hint').length,0,'queued old foreground cannot prompt on reused Ready');
  same(f.calls.filter(c=>c.command==='foreground-read').length,1,'deferred edge requests a current read instead');
  f.context();await settle();
  same(f.timers.size,0,'old hinted revision cannot veto a legitimate lower read revision');
 }finally{f.host.stop();}
});
await run('same-scope nested Ready retires wallpaper demand over public IPC',async()=>{
 const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
 let revision=0,nested=0;
 const publish=(admitted:boolean)=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
  phase:'ready',generation:9,known:true,hardwareWritesAllowed:admitted,notificationPending:false,
  suspendSerial:1,observedNotificationSequence:21,publicationRevision:++revision,
 }}));
 const offNested=onSharedPowerLifecycle(state=>{if(state.hardwareWritesAllowed===false){++nested;publish(true);}});
 const f=fixture({nativePower:true});
 const work=()=>f.calls.filter(c=>['foreground-read','lookup','ensure'].includes(c.command)).length;
 const readyRequests=()=>f.frames.filter(x=>x.type==='wallpaper-ready'&&x.requestContext).length;
 try{
  publish(true);f.context();await settle();
  const demand=f.calls.find(c=>c.command==='lookup').demand;
  const oldRevision=getSharedPowerLifecycle()?.admissionRevision??0;
  const before=work(),requests=readyRequests();
  same(demand.current(),true,'initial demand owns the current admission');
  publish(false);
  same(nested,1,'earlier subscriber restores Ready inside the denial fanout');
  same(getSharedPowerLifecycle()?.admissionRevision,oldRevision+1,'shared source retains the missed revocation');
  same(demand.current(),false,'a skipped denial still invalidates the previous demand');
  await settle();
  same(readyRequests(),requests+1,'successor Ready asks for fresh page visibility once');
  same(f.output().at(-1).entry,null,'successor Ready clears the previously delivered frame');
  same(work(),before,'new Ready does not perform foreground or media work on its own');
  publish(true);f.context('570',1,true);await settle();
  same(readyRequests(),requests+1,'duplicate observations do not request visibility again');
  same(work(),before,'old page context cannot restart the decoder');
  f.context('570',2,true);await settle();
  same(f.output().at(-1).entry.assetId,'asset-570','new page visibility restores playback');
  same(f.timers.size,0,'the completed transition leaves no extra timer');
 }finally{f.host.stop();offNested();(globalThis as any).window=previous;}
});

await run('actual IPC committed power event reaches production host and is detached on teardown',async()=>{
 const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
 const fact=(generation:number,publicationRevision:number,extra:any={})=>({phase:'ready',generation,known:true,hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:publicationRevision,publicationRevision,...extra});
 const emit=(state:any)=>{(globalThis as any).__F2_SHARED_POWER_CURRENT__=state;window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:state}));};
 const f=fixture({nativePower:true});
 try{
  f.context();same(f.calls.filter(c=>c.command==='lookup').length,0,'default host cannot play before a complete shared Ready');
  emit(fact(4,1));await settle();same(f.frames.filter(c=>c.type==='wallpaper-ready').at(-1).enabled,true,'actual public Ready reaches default host');
  same(f.output().at(-1).entry,null,'Ready alone requires a fresh page context');
  f.context('570',2,true);await settle();same(f.output().at(-1).entry.assetId,'asset-570','actual shared admission permits fresh page demand');
  const before=f.calls.length;
  emit(fact(4,2));emit(fact(4,2));await settle();same(f.calls.length,before,'healthy duplicate and metadata-only Ready are idle');
  f.host.stop();const count=f.calls.length;emit(fact(5,3));await settle();same(f.calls.length,count,'public listener detached on stop');
 }finally{f.host.stop();(globalThis as any).window=previous;}
});

await run('coalesced same-generation suspend scope revokes wallpaper over public IPC',async()=>{
 const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
 let revision=0,ordinary=0;
 const publish=(suspendSerial?:number)=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
  phase:'ready',generation:9,known:true,hardwareWritesAllowed:true,notificationPending:false,
  observedNotificationSequence:++revision,publicationRevision:revision,...(suspendSerial===undefined?{}:{suspendSerial}),
 }}));
 const nested=onSharedPowerLifecycle(state=>{if(state.suspendSerial===2)publish(3);},{observeSuspendSerial:true});
 const offOrdinary=onSharedPowerLifecycle(()=>{++ordinary;});
 const observed:Array<number|undefined>=[];
 const offObserved=onSharedPowerLifecycle(state=>observed.push(state.suspendSerial),{observeSuspendSerial:true});
 const f=fixture({nativePower:true});
 const count=(command:string)=>f.calls.filter(c=>c.command===command).length;
 try{
  publish(1);await settle();f.context();await settle();
  const demand=f.calls.find(c=>c.command==='lookup').demand;
  same(demand.current(),true,'initial visible demand is current');
  const before=[count('foreground-read'),count('lookup'),count('ensure')];
  const normal=ordinary;
  publish(2);
  same(demand.current(),false,'coalesced Ready revokes old demand synchronously');
  same(observed,[1,3],'nested delivery skips the superseded scope and delivers the current one once');
  await settle();
  same(f.output().at(-1).entry,null,'coalesced Ready clears the decoder');
  same(f.frames.filter(x=>x.type==='wallpaper-ready'&&x.requestContext).length,2,'initial and coalesced Ready both request fresh visibility');
  same([count('foreground-read'),count('lookup'),count('ensure')],before,'Ready alone performs no read');
  f.context('570',1,true);await settle();
  same([count('foreground-read'),count('lookup'),count('ensure')],before,'old context cannot restore playback');
  f.context('570',2,true);await settle();
  same(f.output().at(-1).entry.assetId,'asset-570','fresh context restores playback');
  same(count('foreground-read'),before[0]+1,'fresh context reads foreground once');
  same(count('lookup'),before[1]+1,'fresh context reads media once');
  const current=f.calls.filter(c=>c.command==='lookup').at(-1).demand;
  const stable=f.calls.length;
  publish(3);
  const currentRevision=getSharedPowerLifecycle()?.publicationRevision;
  same(currentRevision,revision,'a complete current Ready advances the publication watermark');
  publish();publish(2);await settle();
  same(getSharedPowerLifecycle()?.suspendSerial,3,'duplicates, old envelopes and absent metadata cannot rewind the scope');
  same(getSharedPowerLifecycle()?.publicationRevision,currentRevision,'incomplete and out-of-order Ready cannot advance ordering watermarks');
  same(current.current(),true,'current demand survives repeated and old facts');
  same(f.calls.length,stable,'repeated and old facts cause no playback replay');
  same(ordinary,normal,'ordinary subscribers do not replay on suspend-scope metadata');
 }finally{f.host.stop();offObserved();offOrdinary();nested();(globalThis as any).window=previous;}
});

await run('coalesced notification retires in-flight wallpaper without replaying healthy playback',async()=>{
 for(const held of ['foreground','cache'] as const){
  const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
  let read=0,lookup=0,releaseForeground!:(value:unknown)=>void,releaseCache!:(value:GameMediaEntry)=>void;
  let firstSignal:AbortSignal|undefined;
  const f=fixture({nativePower:true,
   foregroundRead:async signal=>++read===1&&held==='foreground'?new Promise(resolve=>{releaseForeground=resolve;firstSignal=signal;}):nativeProof(),
   lookup:async()=>++lookup===1&&held==='cache'?new Promise(resolve=>releaseCache=resolve):pairedEntry(570,2)});
  const publish=(sequence:number,revision:number)=>{
   const value={phase:'ready',generation:9,known:true,hardwareWritesAllowed:true,notificationPending:false,
    suspendSerial:1,observedNotificationSequence:sequence,publicationRevision:revision};
   (globalThis as any).__F2_SHARED_POWER_CURRENT__=value;
   window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:value}));
  };
  try{
   publish(21,1);await settle();f.context('570',1);await settle();
   same([read,lookup],held==='foreground'?[1,0]:[1,1],'original visible context owns one held read');
   // A revision-only duplicate must not retire a read that still owns its scope.
   const before=f.calls.length;publish(21,2);await settle();same(f.calls.length,before,'revision-only publication is inert');
   publish(22,2);await settle();
   if(held==='foreground')same(firstSignal?.aborted,true,'superseded visible IPC is canceled before its reply');
   if(held==='foreground')releaseForeground(nativeProof());else releaseCache(pairedEntry(570,1));
   await settle();
   same(f.output().filter(packet=>packet.entry!==null).length,0,'retired reply cannot publish an old frame');
   same([read,lookup],held==='foreground'?[1,0]:[1,1],'scope change alone requests visibility without IO');
   same(f.frames.filter(x=>x.type==='wallpaper-ready'&&x.requestContext).length,2,'current scope asks for fresh visibility');
   f.context('570',1);await settle();same(read,1,'old context cannot restart the retired request');
   f.context('570',2);await settle();same([read,lookup],held==='foreground'?[2,1]:[2,2],'fresh context performs one current read');
   same(f.output().at(-1).entry.revision,'2','only the fresh frame returns');
   const healthy=f.calls.length;publish(23,3);await settle();
   same(f.calls.length,healthy,'a settled healthy frame is not replayed by scope metadata alone');
  }finally{f.host.stop();(globalThis as any).window=previous;}
 }
});

await run('coalesced power scope retires a withdrawn wallpaper foreground read',async()=>{
 for(const mode of ['coalesced','suspend','off'] as const){
 const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
 const pending:Array<(value:unknown)=>void>=[],signals:Array<AbortSignal|undefined>=[];
 const f=fixture({nativePower:true,foregroundRead:signal=>new Promise(resolve=>{pending.push(resolve);signals.push(signal);})});
 const publish=(sequence:number,admitted=true,serial=1)=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
  phase:admitted?'ready':'suspending',generation:9,known:true,hardwareWritesAllowed:admitted,notificationPending:false,
  suspendSerial:serial,observedNotificationSequence:sequence,publicationRevision:sequence,
 }}));
 const hints=()=>f.frames.filter(packet=>packet.type==='wallpaper-foreground-hint').map(packet=>packet.hintRevision);
 try{
  publish(21);f.context('570',1,false,{request:{requestReady:true}});await settle();
  same(pending.length,1,'the first withdrawn context owns one read');
  const serial=mode==='coalesced'?1:2;
  if(mode!=='coalesced'){
   publish(22,false,serial);await settle();
   same(pending.length,1,'no recheck while suspended');
   if(mode==='off'){f.enable(false);f.change('settings');f.enable(true);f.change('settings');}
  }
  publish(23,true,serial);await settle();
  same(signals[0]?.aborted,true,'old hidden IPC is canceled before its reply');
  if(mode!=='off')same(signals[1]?.aborted,false,'replacement request has its own live signal');
  pending[0](nativeProof({revision:17}));await settle();
  same(hints(),[],'the retired foreground read cannot prompt the retained page');
  const expected=mode==='off'?1:2;
  same(pending.length,expected,'only uncanceled work continues in the current Ready scope');
  pending[1]?.(nativeProof({revision:18}));await settle();
  publish(24,true,serial);await settle();
  same(hints(),mode==='off'?[]:[18],'only the current foreground proof can prompt');
  same(pending.length,expected,'settled hidden work does not restart on unrelated publications');
  same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'the prompt grants no media work without visibility');
  same(f.timers.size,0,'the recheck retains no timer');
 }finally{f.host.stop();for(const resolve of pending)resolve(null);(globalThis as any).window=previous;}
 }
});

await run('a fresh admitted notice can recover an exhausted hidden transport read once',async()=>{
 for(const mode of ['recover','persistent','off','veto'] as const){
  const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
  let reads=0;
  const f=fixture({nativePower:true,foregroundRead:async()=>{
   ++reads;
   if(mode==='veto')return nativeProof({foreground:false});
   if(reads<=2||mode==='persistent')throw new IpcTimeoutError('gameMedia.steamForeground');
   return nativeProof({revision:18});
  }});
  const publish=(sequence:number)=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
   phase:'ready',generation:9,known:true,hardwareWritesAllowed:true,notificationPending:false,
   suspendSerial:1,observedNotificationSequence:sequence,publicationRevision:sequence,
  }}));
  try{
   publish(21);f.context('570',1,false,{request:{requestReady:true}});await settle();
   const initial=mode==='veto'?1:2;
   same(reads,initial,'the original read budget remains unchanged');
   if(mode==='off'){f.enable(false);f.change('settings');f.enable(true);f.change('settings');}
   publish(21);await settle();same(reads,initial,'duplicate Ready does not add a read');
   publish(22);await settle();publish(23);await settle();
   same(reads,mode==='off'||mode==='veto'?initial:3,'a newer Ready continues only the exhausted transport once');
   same(f.frames.filter(frame=>frame.type==='wallpaper-foreground-hint').map(frame=>frame.hintRevision),mode==='recover'?[18]:[],'only current proof can prompt the page');
   same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'a hidden page still cannot start media work');
   same(f.timers.size,0,'there is no polling after the read');
  }finally{f.host.stop();(globalThis as any).window=previous;}
 }
});
await run('shortcut lookup waits for the live shared scope',async()=>{
 const fact={phase:'ready' as const,generation:9,known:true,hardwareWritesAllowed:true,
  notificationPending:false,suspendSerial:1,observedNotificationSequence:21,publicationRevision:21};
 const shared=createSharedPowerLifecycleSource({read:async()=>({...fact}),listen(){return()=>{};}});
 let pending=false;
 const f=fixture({nativePower:true,readPower:()=>{
  const live=shared.getSharedPowerLifecycle();
  return pending&&live?{...live,scopeReadbackPending:true}:live;
 }},shared);
 try{
  await settle();pending=true;f.context('4131894616',1,true);await settle();
  same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,0,'live readback barrier is checked before account lookup');
  pending=false;f.context('4131894616',2,true);await settle();
  same(f.calls.filter(c=>c.command==='gameMedia.shortcut').map(c=>c.args.powerScope),[[9,1,21]],'fresh context reads with its own scope');
 }finally{f.host.stop();}
});
await run('shortcut wire keeps its original notification sequence across a held read',async()=>{
 let fact={phase:'ready',generation:9,known:true,hardwareWritesAllowed:true,notificationPending:false,
  suspendSerial:1,observedNotificationSequence:21,publicationRevision:21};
 const listeners=new Map<string,(value:unknown)=>void>();
 const shared=createSharedPowerLifecycleSource({read:async()=>({...fact}),listen(name,fn){listeners.set(name,fn);return()=>{listeners.delete(name);};}});
 let release!:(row:any)=>void;let reads=0;
 const fresh={executable:'G:/Games/current.exe',name:'Current shortcut',shortcutAppId:'4131894616',steamAccount:'17'};
 const f=fixture({nativePower:true,shortcutRead:async()=>++reads===1?new Promise(resolve=>{release=resolve;}):fresh},shared);
 try{
  await settle();f.context('4131894616',1,true);await settle();
  same(f.calls.filter(c=>c.command==='gameMedia.shortcut').map(c=>c.args.powerScope),[[9,1,21]],'first selection supplies its original Ready stamp');
  fact={...fact,observedNotificationSequence:22,publicationRevision:22};
  listeners.get('power.lifecycleChanged')?.({...fact});await settle();
  same(f.calls.find(c=>c.command==='gameMedia.shortcut').options.signal?.aborted,true,'shared notification retires the held shortcut transport immediately');
  release({...fresh,executable:'G:/Games/retired.exe'});await settle();
  same(f.calls.filter(c=>c.command==='lookup').length,0,'retired shortcut reply cannot query playback');
  f.context('4131894616',2,true);await settle();
  same(f.calls.filter(c=>c.command==='gameMedia.shortcut').map(c=>c.args.powerScope),[[9,1,21],[9,1,22]],'fresh context stamps its successor notification');
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.target.executable),['G:/Games/current.exe'],'only the new account lookup reaches playback');
 }finally{f.host.stop();}
});
await run('replacing a card retires only the old shortcut wait',async()=>{
 const held=deferred();let reads=0;
 const f=fixture({shortcutRead:async()=>++reads===1?held.promise:{executable:'G:/Games/latest.exe'}});
 try{
  f.context('4131894616',1,true);await settle();
  f.context('4131894617',2,true);await settle();
  const calls=f.calls.filter(c=>c.command==='gameMedia.shortcut');
  same(calls.map(c=>c.options.signal?.aborted),[true,false],'the successor owns a separate wait');
  held.resolve({executable:'G:/Games/retired.exe'});await settle();
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.target.executable),['G:/Games/latest.exe'],'late old account mapping cannot reach playback');
 }finally{held.resolve(null);f.host.stop();}
});
await run('same-scope confirmed Ready resumes an exhausted hidden read',async()=>{
 for(const mode of ['recover','off','suspend','veto'] as const){
  let fact={phase:'ready',generation:9,known:true,hardwareWritesAllowed:true,notificationPending:false,
   suspendSerial:1,observedNotificationSequence:21,publicationRevision:21};
  const listeners=new Map<string,(value:unknown)=>void>();
  const shared=createSharedPowerLifecycleSource({read:async()=>({...fact}),listen(name,fn){listeners.set(name,fn);return()=>{listeners.delete(name);};}});
  let reads=0;
  const f=fixture({nativePower:true,foregroundRead:async()=>{
   ++reads;
   if(mode==='veto')return nativeProof({foreground:false});
   if(reads<=3)throw new IpcTimeoutError('gameMedia.steamForeground');
   return nativeProof({revision:18});
  }},shared);
  const recheck=async()=>{shared.requestSharedPowerLifecycleReconcile('fixture-same-scope-ready');await settle();};
  try{
   await settle();f.context('570',1,false,{request:{requestReady:true}});await settle();
   const initial=mode==='veto'?1:2;
   same(reads,initial,'initial hidden-read budget');
   if(mode==='off'){f.enable(false);f.change('settings');f.enable(true);f.change('settings');}
   if(mode==='suspend')fact={...fact,phase:'suspending',hardwareWritesAllowed:false,suspendSerial:2,observedNotificationSequence:22,publicationRevision:22};
   else listeners.get('power.lifecycleChanged')?.({...fact});
   await settle();same(reads,initial,'a duplicate push or denied boundary does not recheck');
   await recheck();same(reads,mode==='recover'?3:initial,'confirmed Ready rechecks only current unresolved transport');
   await settle();same(reads,mode==='recover'?3:initial,'failed recheck does not poll');
   await recheck();await recheck();same(reads,mode==='recover'?4:initial,'later confirmation continues only until settled');
   same(f.frames.filter(frame=>frame.type==='wallpaper-foreground-hint').map(frame=>frame.hintRevision),mode==='recover'?[18]:[],'only current foreground proof prompts once');
   same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'hidden context cannot start media work');
   same(f.timers.size,0,'no resident timer');
  }finally{f.host.stop();}
  same(listeners.size,0,'final owner releases the shared source');
 }
});
await run('same-scope Ready confirmation survives an in-flight hidden read',async()=>{
 for(const outcome of ['failure','success','off','suspend'] as const){
  let fact={phase:'ready',generation:9,known:true,hardwareWritesAllowed:true,notificationPending:false,
   suspendSerial:1,observedNotificationSequence:21,publicationRevision:21};
  const shared=createSharedPowerLifecycleSource({read:async()=>({...fact}),listen(){return()=>{};}});
  let reads=0,finish!:(value:unknown)=>void,fail!:(error:Error)=>void;
  const f=fixture({nativePower:true,foregroundRead:async()=>{
   if(++reads===1)throw new IpcTimeoutError('gameMedia.steamForeground');
   if(reads===2)return new Promise((resolve,reject)=>{finish=resolve;fail=reject;});
   return nativeProof({revision:18});
  }},shared);
  const recheck=async()=>{shared.requestSharedPowerLifecycleReconcile('fixture-in-flight-ready');await settle();};
  try{
   await settle();f.context('570',1,false,{request:{requestReady:true}});await settle();
   same(reads,2,'last initial read is in flight');
   await recheck();await recheck();same(reads,2,'confirmations do not start a parallel read');
   if(outcome==='off'){f.enable(false);f.change('settings');}
   if(outcome==='suspend'){
    fact={...fact,phase:'suspending',hardwareWritesAllowed:false,suspendSerial:2,observedNotificationSequence:22,publicationRevision:22};
    await recheck();
   }
   if(outcome==='success')finish(nativeProof({revision:18}));
   else fail(new IpcTimeoutError('gameMedia.steamForeground'));
   await settle();
   same(reads,outcome==='failure'?3:2,'only a failed current read consumes the held confirmation');
   same(f.frames.filter(frame=>frame.type==='wallpaper-foreground-hint').map(frame=>frame.hintRevision),
    outcome==='failure'||outcome==='success'?[18]:[],'only a current proof prompts');
   same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'hidden context cannot start media work');
   same(f.timers.size,0,'no resident timer');
  }finally{f.host.stop();}
 }
});
await run('two quick power cycles retire older foreground replies',async()=>{
 for(const mode of ['current','blur','hidden','off']){
  const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
  let revision=0,reads=0;
  const power=(serial:number,ready:boolean)=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
   phase:ready?'ready':'suspending',generation:serial,known:true,hardwareWritesAllowed:ready,notificationPending:false,
   suspendSerial:serial,observedNotificationSequence:++revision,publicationRevision:revision,
  }}));
  const held=[deferred(),deferred()];
  const f=fixture({nativePower:true,foregroundRead:async()=>{
   const index=reads++;
   return index<2?held[index].promise:nativeProof({revision:4,foreground:mode!=='blur',current:mode!=='blur'});
  },lookup:async target=>entry(target.appId),ensure:async target=>entry(target.appId)});
  try{
   power(1,true);f.context('570',1);await settle();
   power(2,false);power(2,true);f.context('730',2);await settle();
   power(3,false);power(3,true);
   if(mode==='off'){f.enable(false);f.change('settings');}
   f.context('945360',3,mode!=='hidden');await settle();
   const before=f.frames.length;
   held[1].resolve(nativeProof({revision:99}));held[0].resolve(nativeProof({revision:100}));await settle();
   same(reads,mode==='current'||mode==='blur'?3:2,mode+' bounded reads for current contexts');
   same(f.frames.length,before,mode+' old proof cannot reach new page');
   same(f.output().filter(m=>m.entry).map(m=>m.appId),mode==='current'?['945360']:[],mode+' only current admitted card');
   same(f.timers.size,0,mode+' no timer remains');
  }finally{for(const pending of held)pending.resolve(null);f.host.stop();(globalThis as any).window=previous;}
 }
});
await run('an exhausted hidden transport read follows the next committed sleep scope once',async()=>{
 for(const mode of ['merged','split','off','timeout'] as const){
  const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
  let reads=0;
  const f=fixture({nativePower:true,foregroundRead:async()=>{
   if(++reads<=2||mode==='timeout'&&reads===3)throw new IpcTimeoutError('gameMedia.steamForeground');
   return nativeProof({revision:19});
  }});
  const power=(sequence:number,serial:number,ready=true,revision=sequence)=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
   phase:ready?'ready':'suspending',generation:9,known:true,hardwareWritesAllowed:ready,notificationPending:false,
   suspendSerial:serial,observedNotificationSequence:sequence,publicationRevision:revision,
  }}));
  try{
   power(21,1);f.context('570',1,false,{request:{requestReady:true}});await settle();
   same(reads,2,'initial foreground observation used both transport attempts');
   if(mode!=='merged'){
    power(22,2,false);await settle();same(reads,2,'the sleep boundary alone does not run the read');
   }
   if(mode==='off'){f.enable(false);f.change('settings');}
   power(22,2,true,23);await settle();
   same(reads,mode==='off'?2:3,'the next committed sleep scope resumes the exhausted transport once: '+mode);
   power(22,2,true,23);power(24,2);await settle();
   same(reads,mode==='off'?2:3,'duplicate and later same-scope Ready cannot renew the one-shot retry');
   same(f.frames.filter(frame=>frame.type==='wallpaper-foreground-hint').map(frame=>frame.hintRevision),mode==='off'||mode==='timeout'?[]:[19],'only the current Native foreground proof can prompt the page');
   if(mode==='timeout'){
    power(25,3,false);await settle();same(reads,3,'a later suspend does not read foreground');
    power(25,3,true,26);await settle();
    same(reads,4,'the next sleep can recover a foreground read whose previous recovery timed out');
    same(f.frames.filter(frame=>frame.type==='wallpaper-foreground-hint').map(frame=>frame.hintRevision),[19],'only the new scope may prompt the page');
   }
   same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'hidden context cannot start media work');
   same(f.timers.size,0,'no polling survives recovery');
  }finally{f.host.stop();(globalThis as any).window=previous;}
 }
});
await run('an in-flight hidden recovery follows the next sleep cycle once',async()=>{
 for(const mode of ['suspend','merged','hint','same-scope-hint','off','timeout','readmission','readmission-off'] as const){
  const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
  let reads=0;const held=deferred();
  const f=fixture({nativePower:true,foregroundRead:async()=>{
   if(++reads<=2)throw new IpcTimeoutError('gameMedia.steamForeground');
   if(reads===3)return held.promise;
   if(mode==='timeout')throw new IpcTimeoutError('gameMedia.steamForeground');
   return nativeProof({revision:19});
  }});
  const publish=(sequence:number,serial:number,admitted=true)=>window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
   phase:admitted?'ready':'suspending',generation:9,known:true,hardwareWritesAllowed:admitted,notificationPending:false,
   suspendSerial:serial,observedNotificationSequence:sequence,publicationRevision:sequence,
  }}));
  try{
   publish(21,1);f.context('570',1,false,{request:{requestReady:true}});await settle();
   publish(22,1);await settle();same(reads,3,'the one-shot read is pending');
   const readmission=mode==='readmission'||mode==='readmission-off';
   const serial=mode==='same-scope-hint'||readmission?1:2;
   const canContinue=mode!=='off'&&mode!=='same-scope-hint'&&mode!=='readmission-off';
   if(mode==='hint'||mode==='same-scope-hint'){
    window.dispatchEvent(new CustomEvent('ipc:power.resumed',{detail:{generation:9,readbackScope:{suspendSerial:serial,notificationSequence:24}}}));
    await settle();same(reads,3,'an unconfirmed hint does not start a new read');
   }else if(readmission){
    const before=getSharedPowerLifecycle()?.admissionRevision??0;
    window.dispatchEvent(new CustomEvent('ipc:power.lifecycleChanged',{detail:{
     phase:'ready',generation:9,known:true,hardwareWritesAllowed:false,notificationPending:false,
     suspendSerial:1,observedNotificationSequence:23,publicationRevision:23,
    }}));
    await settle();
    same(getSharedPowerLifecycle()?.admissionRevision,before+1,'public source observes the same-serial revocation');
    same(reads,3,'revocation does not issue an admitted read');
   }else if(mode!=='merged'){publish(23,2,false);await settle();same(reads,3,'no read while suspended');}
   if(mode==='off'||mode==='readmission-off'){f.enable(false);f.change('settings');}
   publish(24,serial);await settle();
   same(reads,canContinue?4:3,'only the current sleep cycle resumes the outstanding read');
   held.resolve(nativeProof({revision:18}));await settle();publish(25,serial);await settle();
   same(f.frames.filter(frame=>frame.type==='wallpaper-foreground-hint').map(frame=>frame.hintRevision),
    !canContinue||mode==='timeout'?[]:[19],'only the current receipt can prompt');
   same(reads,canContinue?4:3,'duplicates or transport timeout do not re-arm the single recovery');
   same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'the hidden context cannot initiate media work');
   same(f.timers.size,0,'no polling is retained');
  }finally{f.host.stop();held.resolve(null);(globalThis as any).window=previous;}
 }
});
await run('actual S0 IPC Ready restores wallpaper only after fresh visibility and current generation',async()=>{
 const previous=(globalThis as any).window;(globalThis as any).window=new EventTarget();
 const emit=(name:string,data:any)=>window.dispatchEvent(new CustomEvent('ipc:'+name,{detail:data}));
 let revision=0,holdLookup=false,releaseLookup!:(v:GameMediaEntry)=>void,holdReply=false,releaseReply!:(v:boolean)=>void;
 const fact=(generation:number,extra:any={})=>({phase:'ready',generation,known:true,hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:++revision,publicationRevision:revision,...extra});
 const publish=(state:any)=>{(globalThis as any).__F2_SHARED_POWER_CURRENT__=state;emit('power.lifecycleChanged',state);};
 const f=fixture({nativePower:true,lookup:async()=>holdLookup?new Promise(r=>releaseLookup=r):entry(),reply:async message=>holdReply&&message.type==='wallpaper'&&message.entry?new Promise(r=>releaseReply=r):true});
 const resumes:number[]=[];const offResume=subscribeGameMediaResume(event=>resumes.push(event.generation!));
 try{
  publish(fact(1));await settle();f.context();await settle();
  same(f.output().at(-1).entry.assetId,'asset-570','initial complete shared Ready is required');
  const firstDemand=f.calls.find(c=>c.command==='lookup').demand;
  const reads=f.calls.filter(c=>c.command==='lookup').length;
  emit('power.suspending',{generation:2});publish(fact(2,{phase:'suspending',hardwareWritesAllowed:false}));
  same(firstDemand.current(),false,'public nonadmitted fact synchronously revokes captured demand');
  await settle();same(f.output().at(-1).entry,null,'suspend delivers decoder revocation');
  same(f.frames.filter(c=>c.type==='wallpaper-ready').at(-1).enabled,false,'effective playback Ready is disabled while saved setting remains ON');
  const receipt=process.env.YMCC_MEDIA_READY_NATIVE_RECEIPT?JSON.parse(readFileSync(process.env.YMCC_MEDIA_READY_NATIVE_RECEIPT,'utf8')):null;
  const ready=receipt?.nativeReady||{event:'gameMedia.resume-ready',data:{generation:2,source:'sleep-intent-canceled'}};
  emit(ready.event,ready.data);publish(fact(2));await settle();
  same(f.output().at(-1).entry,null,'S0 Ready invalidates pre-sleep visibility');
  same(f.calls.filter(c=>c.command==='lookup').length,reads,'Ready alone performs no media/account IO');
  same(f.frames.filter(c=>c.type==='wallpaper-ready').at(-1).resumeGeneration,undefined,'public recovery uses ordinary Ready, not a synthetic generation');
  f.context('570',2,true);await settle();same(f.output().at(-1).entry.assetId,'asset-570','fresh visibility restores cached wallpaper');
  let count=f.calls.length;emit('power.resumed',{generation:2});emit(ready.event,ready.data);publish(fact(2));await settle();
  same(f.calls.length,count,'two Ready paths and healthy same-generation publication stay idle');
  const pending=fact(2,{hardwareWritesAllowed:false,notificationPending:true});
  const demand=f.calls.filter(c=>c.command==='lookup').at(-1).demand;
  publish(pending);same(demand.current(),false,'same-generation pending synchronously clears native ticket');
  const beforeRevoke=f.frames.length;await settle();
  same(f.frames.slice(beforeRevoke).some(x=>x.type==='wallpaper'&&x.entry===null&&x.foreground===false),true,'pending delivers a decoder revoke');
  count=f.calls.filter(c=>['foreground-read','lookup','ensure'].includes(c.command)).length;
  f.foreground(nativeProof());f.change('retry');f.context('570',3,true);await settle();
  same(f.calls.filter(c=>['foreground-read','lookup','ensure'].includes(c.command)).length,count,'old proof retry and page request cannot override pending');
  const resumesBefore=resumes.length;publish(fact(2));await settle();
  same(resumes.length,resumesBefore+1,'media Ready adapter recognizes same-generation admitted correction');
  same(f.calls.filter(c=>['foreground-read','lookup','ensure'].includes(c.command)).length,count,'same-generation recovery waits for new visible context');
  same(f.frames.filter(c=>c.type==='wallpaper-ready').at(-1).enabled,true,'same-generation Ready requests page visibility by restoring effective admission');
  same(f.frames.filter(c=>c.type==='wallpaper-ready').at(-1).requestContext,true,'same-generation recovery explicitly requests visibility when OFF was not delivered');
  f.context('570',4,true);await settle();same(f.output().at(-1).entry.assetId,'asset-570','same-generation recovery accepts only new page visibility');
  for(const extra of [{known:false},{hardwareWritesAllowed:undefined},{hardwareWritesAllowed:false}]){
    const captured=f.calls.filter(c=>c.command==='lookup').at(-1).demand;
    publish(fact(2,extra));same(captured.current(),false,'unknown or missing/false hardware admission never grants current');
    await settle();count=f.calls.filter(c=>c.command==='lookup').length;
    publish(fact(2));await settle();same(f.calls.filter(c=>c.command==='lookup').length,count,'each admitted correction waits for page proof');
    f.context('570',5+revision,true);await settle();
  }
  holdLookup=true;f.context('570',100,true);await settle();
  const priorEnsures=f.calls.filter(c=>c.command==='ensure').length;
  publish(fact(2,{notificationPending:true,hardwareWritesAllowed:false}));await settle();const frameCount=f.frames.length;
  releaseLookup(entry(570,99));await settle();
  same(f.frames.slice(frameCount).some(x=>x.entry),false,'pre-pending asynchronous lookup cannot revive a frame');
  same(f.calls.filter(c=>c.command==='ensure').length,priorEnsures,'pre-pending lookup cannot enter preparation');
  holdLookup=false;publish(fact(2));await settle();holdReply=true;f.context('570',101,true);await settle();
  assert.equal(typeof releaseReply,'function','a real delivery promise is held');
  publish(fact(2,{notificationPending:true,hardwareWritesAllowed:false}));await settle();
  same(f.output().at(-1).entry,null,'revoke bypasses the old hung delivery slot');
  const afterRevoke=f.frames.length;releaseReply(false);await settle();
  same(f.frames.slice(afterRevoke).some(x=>x.entry),false,'old delivery refusal cannot resurrect its frame');
  same(f.timers.size,0,'retired delivery cannot arm retry after pending');
  holdReply=false;publish(fact(2));await settle();f.context('570',102,true);await settle();
  const stableCalls=f.calls.length,stableResumes=resumes.length;
  for(let n=0;n<20;n++)publish(fact(2));await settle();
  same(f.calls.length,stableCalls,'metadata-only publication storm stays idle');
  same(resumes.length,stableResumes,'media adapter does not replay healthy Ready');
  emit('power.suspending',{generation:3});publish(fact(3,{phase:'suspending',hardwareWritesAllowed:false}));await settle();
  const suspended=f.calls.length;emit(ready.event,ready.data);publish({...fact(2),publicationRevision:1});await settle();
  same(f.calls.length,suspended,'old S0 Ready cannot reset current output');
  f.enable(false);f.change('settings');const off=f.calls.length;emit('gameMedia.resume-ready',{generation:3});publish(fact(3));await settle();
  same(f.calls.length,off,'S0 event preserves explicit wallpaper OFF');
  offResume();f.host.stop();const stopped=f.calls.length;emit('gameMedia.resume-ready',{generation:4});publish(fact(4));await settle();
  same(f.calls.length,stopped,'all Ready listeners detached after stop');
 }finally{offResume();f.host.stop();(globalThis as any).window=previous;}
});


await run('rejected native wallpaper frame retries without reading media again',async()=>{
 let rejected=false;const f=fixture({reply:async msg=>{if(msg.type==='wallpaper'&&msg.entry&&!rejected){rejected=true;return false;}return true;}});try{f.context();await settle();const reads=f.calls.filter(c=>c.command==='lookup'||c.command==='ensure').length;same(f.timers.size,1,'native false receipt retains one bounded delivery retry');same([...f.timers.values()][0].ms,250,'transient refused delivery gets one short recovery before gradual backoff');await f.fire();same(f.output().filter(x=>x.entry?.assetId==='asset-570').length,2,'unchanged frame is retried after explicit refusal');same(f.calls.filter(c=>c.command==='lookup'||c.command==='ensure').length,reads,'retry reuses the outgoing frame, no media or inventory refresh');same(f.timers.size,0,'successful recovery is dormant');same(f.calls.filter(c=>c.command==='deckySidebar.mirrorReply').every(c=>c.options?.timeoutMs===5000),true,'delivery IPC has a bounded wait');}finally{f.host.stop();}
});
await run('new wallpaper selection retires an old visible frame retry before media settles',async()=>{
 for(const delayed of [false,true]){
  let releaseOld!:(ack:boolean)=>void,releaseLookup!:(value:GameMediaEntry)=>void;
  let lookups=0;
  const f=fixture({lookup:async()=>++lookups===1?entry():new Promise(resolve=>releaseLookup=resolve),reply:async msg=>{
   if(msg.type!=='wallpaper'||msg.contextSeq!==1||!msg.entry)return true;
   return delayed?new Promise(resolve=>releaseOld=resolve):false;
  }});
  try{
   f.context();await settle();same(f.timers.size,delayed?0:1,'old frame is held or waiting for retry');
   const oldTimer=[...f.timers.values()][0]?.fn;
   f.context('1091500',2);await settle();same(typeof releaseLookup,'function','new selection lookup remains pending');
   releaseOld?.(false);oldTimer?.();await settle();
   same(f.timers.size,0,'superseded visible frame must not keep a retry alive while the new read waits');
   same(f.output().filter(msg=>msg.contextSeq===1&&msg.entry).length,1,'only the original old frame was sent');
   same(f.frames.filter(msg=>msg.contextSeq===2&&msg.type==='wallpaper-context-accepted').length,1,'new context receipt is not suppressed');
   same(f.output().some(msg=>msg.contextSeq===2&&!!msg.entry),false,'queued context receipt cannot publish a playable frame during the pending media read');
   const current=entry(1091500);f.setEntry(current);releaseLookup(current);await settle();
   same(f.output().filter(msg=>msg.contextSeq===2&&msg.entry).map(msg=>msg.appId),['1091500'],'current selection still delivers its frame');
   same(lookups,2,'retry retirement causes no extra reads');
   f.context('1091500',3,false);await settle();same(f.output().at(-1)?.entry,null,'a later revocation still reaches the page');
  }finally{f.host.stop();releaseOld?.(false);releaseLookup?.(entry(1091500));await settle();}
 }
});
await run('shared connection with no visible wallpaper performs no library scans',async()=>{
 const f=fixture();try{same(f.calls.filter(c=>c.command==='inventory').length,0,'HUD-only connection cannot scan a wallpaper library');f.context('570',1,false);await settle();same(f.calls.filter(c=>c.command==='inventory').length,0,'hidden context has no scan');f.context('570',2,true);await settle();same(f.calls.filter(c=>c.command==='inventory').length,1,'actual foreground context scans once');}finally{f.host.stop();}
});

await run('stopped wallpaper owner never sends a queued microtask',async()=>{
 const f=fixture();f.host.stop();await settle();same(f.frames.length,0,'stop before the first reply microtask revokes that send');same(f.timers.size,0,'stopped owner has no retry timer');
});
await run('slow frame delivery keeps only newest hidden intent',async()=>{
 const blocked:string[]=[];
 for(const delayed of ['frame','receipt'] as const){
  let release!:(ok:boolean)=>void;
  const f=fixture({reply:async msg=>{
   if(msg.contextSeq===1&&(delayed==='frame'?msg.type==='wallpaper'&&msg.entry:msg.type==='wallpaper-context-accepted'))
    return new Promise<boolean>(resolve=>release=resolve);
   return true;
  }});
  try{
   f.context();await settle();same(typeof release,'function','chosen delivery is still waiting: '+delayed);
   if(delayed==='receipt'&&!f.output().some(x=>x.contextSeq===1&&x.entry))blocked.push('receipt blocked first frame');
   f.context('1091500',2);await settle();
   if(delayed==='frame'&&!f.frames.some(x=>x.type==='wallpaper-context-accepted'&&x.contextSeq===2))blocked.push('frame blocked current receipt');
   if(delayed==='frame')same(f.output().filter(x=>x.entry).length,1,'one frame in flight, newer game remains coalesced');
   f.context('1091500',3,false);await settle();
   if(delayed==='receipt'&&f.output().at(-1)?.contextSeq!==3)blocked.push('receipt blocked revocation');
   release(false);await settle();
   same(f.output().at(-1)?.contextSeq,3,'only latest hidden context remains after the old return');
   same(f.output().at(-1)?.entry,null,'old failure cannot resurrect a visible source');
   same(f.timers.size,0,'superseded failure is not retried');
  }finally{f.host.stop();release?.(false);await settle();}
 }
 same(blocked,[],'receipt and frame must not wait for each other');
});
await run('late refusal from old connection cannot arm retry for new peer',async()=>{
 let release!:(ok:boolean)=>void;let once=false;const f=fixture({reply:async msg=>{if(msg.type==='wallpaper'&&msg.entry&&!once){once=true;return new Promise<boolean>(resolve=>release=resolve);}return true;}});try{f.context();await settle();f.connect({connection:'2',runId:f.peer.runId});f.context('1091500',1,true,{connection:'2'});await settle();const before=f.frames.length;release(false);await settle();same(f.frames.length,before,'old connection return sends nothing');same(f.timers.size,0,'old refusal cannot start a timer in new connection');same(f.output().at(-1).appId,'1091500','new peer remains selected');}finally{f.host.stop();}
});
await run('wake retires a posted wallpaper reply wait without replaying the frame',async()=>{
 const held=deferred();let signal:AbortSignal|undefined,offered=false;
 const f=fixture({reply:async(msg,options)=>{
  if(msg.type==='wallpaper'&&msg.entry&&!offered){offered=true;signal=options.signal;return held.promise;}
  return true;
 }});
 try{
  f.context('570',1,true);await settle();same(offered,true,'old frame reached the transport');
  f.resume(2);await settle();
  same(signal?.aborted,true,'wake releases the retired transport wait');
  same(f.output().at(-1)?.entry,null,'revocation does not wait for the old receipt');
  held.resolve(false);await settle();
  same(f.output().filter(msg=>msg.entry).length,1,'late refusal cannot resend the old frame');
  same(f.timers.size,0,'late refusal cannot create a retry');
 }finally{f.host.stop();held.resolve(false);}
});
await run('shared suspend retires the transport while metadata keeps it alive',async()=>{
 let fact={phase:'ready',generation:9,known:true,hardwareWritesAllowed:true,notificationPending:false,
  suspendSerial:1,observedNotificationSequence:21,publicationRevision:21};
 const listeners=new Map<string,(value:unknown)=>void>();
 const shared=createSharedPowerLifecycleSource({read:async()=>({...fact}),listen(name,fn){listeners.set(name,fn);return()=>{listeners.delete(name);};}});
 const update=async(patch:Partial<typeof fact>)=>{
  fact={...fact,...patch};listeners.get('power.lifecycleChanged')?.({...fact});await settle();
 };
 const held=deferred();let signal:AbortSignal|undefined;
 const f=fixture({nativePower:true,reply:async(msg,options)=>{
  if(msg.type==='wallpaper'&&msg.entry&&!signal){signal=options.signal;return held.promise;}
  return true;
 }},shared);
 try{
  await settle();f.context('570',1,true);await settle();
  same(signal?.aborted,false,'admitted frame is waiting on a local receipt');
  await update({publicationRevision:22});
  same(signal?.aborted,false,'same-range metadata does not abort a valid frame');
  await update({phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,observedNotificationSequence:22,publicationRevision:23});
  same(signal?.aborted,true,'shared suspend aborts the old IPC wait');
  same(f.output().at(-1)?.enabled,false,'OFF is sent despite the old reply remaining held');
  await update({phase:'ready',hardwareWritesAllowed:true,publicationRevision:24});
  held.resolve(false);await settle();
  same(f.output().filter(msg=>msg.entry).map(msg=>msg.contextSeq),[1],'Ready does not replay old playback');
  f.context('570',2,true);await settle();
  same(f.output().filter(msg=>msg.entry).map(msg=>msg.contextSeq),[1,2],'fresh visibility gets a fresh frame');
  same(f.timers.size,0,'late refusal does not own a timer');
 }finally{f.host.stop();held.resolve(false);}
});
await run('retiring foreground proof aborts a posted hint wait',async()=>{
 for(const cause of ['sleep','visible','peer','stop'] as const){
  let fact={phase:'ready',generation:9,known:true,hardwareWritesAllowed:true,notificationPending:false,
   suspendSerial:1,observedNotificationSequence:21,publicationRevision:21};
  const listeners=new Map<string,(value:unknown)=>void>();
  const shared=createSharedPowerLifecycleSource({read:async()=>({...fact}),listen(name,fn){listeners.set(name,fn);return()=>{listeners.delete(name);};}});
  const held=deferred();let hintOptions:any;
  const proof=nativeProof({revision:7});
  const f=fixture({nativePower:true,foreground:proof,reply:async(message,options)=>{
   if(message.type==='wallpaper-foreground-hint'&&!hintOptions){hintOptions=options;return held.promise;}
   return true;
  }},shared);
  try{
   await settle();f.context('570',1,false);await settle();f.foreground(proof);await settle();
   same(hintOptions?.timeoutMs,5000,'hint was posted and is waiting: '+cause);
   if(cause==='sleep'){
    fact={...fact,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,observedNotificationSequence:22,publicationRevision:22};
    listeners.get('power.lifecycleChanged')?.({...fact});
   }
   if(cause==='visible')f.context('570',2,true);
   if(cause==='peer')f.connect({connection:'2',runId:'b'.repeat(32)});
   if(cause==='stop')f.host.stop();
   await settle();
   same(hintOptions.signal?.aborted,true,'old local IPC wait retired: '+cause);
   const count=f.frames.length;
   held.resolve(false);await settle();
   same(f.frames.length,count,'late refusal cannot send again: '+cause);
   same(f.timers.size,0,'late refusal does not schedule retry: '+cause);
   if(cause==='peer')same(f.calls.filter(c=>c.command==='foreground-read').length,1,'replacement rechecks foreground even though the original wait ended');
  }finally{f.host.stop();held.resolve(false);}
 }
});
await run('ready refusal repairs handshake but hidden channel stays free of scans',async()=>{
 let once=false;const f=fixture({reply:async msg=>{if(msg.type==='wallpaper-ready'&&!once){once=true;return false;}return true;}});try{await settle();same(f.timers.size,1,'failed ready also retains one retry');await f.fire();same(f.frames.filter(m=>m.type==='wallpaper-ready').length,2,'same ON handshake is retried');same(f.timers.size,0,'healthy ready removes timer');same(f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length,0,'handshake retry has no media reads or scan');}finally{f.host.stop();}
});

await run('missing shortcut consumes one media change received during identification',async()=>{
 for(const repaired of [true,false]){
  const pending=deferred(),second=deferred(),target={executable:'G:/Games/local.exe',steamAccount:'17',shortcutAppId:'4131894616'};
  let reads=0;
  const f=fixture({shortcutRead:async()=>++reads===1?pending.promise:second.promise,lookup:async()=>pairedEntry(570,3)});
  try{
   f.context('4131894616');await settle();
   for(let i=0;i<8;i++)f.change('asset','steam-570');
   same(reads,1,'notifications wait for the first identity result');
   pending.resolve({});await settle();
   same(reads,2,'one trailing check after an empty answer');
   for(let i=0;i<8;i++)f.change('wallpaper-playback','steam-570');
   second.resolve(repaired?target:{});await settle();
   same(reads,2,'notifications during the recheck cannot chain another identity read');
   same(f.output().at(-1).entry?.bindingRevision??f.output().at(-1).status,
    repaired?3:'shortcut-target-missing','publish only the rechecked mapping');
   same(f.calls.filter(c=>c.command==='lookup').length,Number(repaired),'only mapped games read media');
   same(f.timers.size,0,'no polling for an absent shortcut');
  }finally{pending.resolve({});second.resolve({});f.host.stop();}
 }
});
await run('media updates during shortcut identification do not restart the identity read',async()=>{
 for(const timeout of [true,false]){
  const pending=deferred(),target={executable:'G:/Games/local.exe',steamAccount:'17',shortcutAppId:'4131894616'};
  let reads=0,revision=1;
  const f=fixture({shortcutRead:async()=>++reads===1?pending.promise:target,lookup:async()=>pairedEntry(570,revision)});
  try{
   f.context('4131894616');await settle();
   for(let i=0;i<8;i++)f.change(i%2?'asset':'wallpaper-playback','steam-570');
   revision=3;
   if(timeout)pending.reject(new IpcTimeoutError('gameMedia.shortcut'));else pending.resolve(target);
   await settle();
   same(reads,1,'no immediate shortcut re-read');
   if(timeout){
    same(f.output().at(-1).status,'shortcut-read-timeout','current failure remains visible');
    same([...f.timers.values()].map(t=>t.ms),[20000],'only one slow retry');
    await f.fire();
   }
   same(f.output().at(-1).entry.bindingRevision,3,'subsequent media read sees latest revision');
   same(f.calls.filter(c=>c.command==='lookup').length,1,'only one media read');
   same(f.timers.size,0,'idle after recovery');
  }finally{pending.resolve(target);f.host.stop();}
 }
});
await run('shortcut transport outage keeps one deadline across media notifications',async()=>{
 for(const mode of ['switch','inventory','deadline']){
  let reads=0;
  const f=fixture({shortcutRead:async()=>{
   if(++reads===1)throw new IpcTimeoutError('gameMedia.shortcut');
   return {executable:'G:/Games/local.exe',steamAccount:'17',shortcutAppId:'4131894616'};
  },lookup:async target=>pairedEntry(target.appId||570)});
  try{
   f.context('4131894616');await settle();
   const old=[...f.timers.values()][0];
   same(old?.ms,20000,'shortcut timeout owns a slow retry');
   for(let i=0;i<8;i++){
    f.change(i%2?'asset':'wallpaper-playback','steam-730');await settle();
   }
   same(reads,1,'media changes cannot bypass a shortcut transport outage');
   same([...f.timers.values()][0],old,'retain original deadline');
   if(mode==='switch')f.context('730',2);
   else if(mode==='inventory')f.change('inventory-commit');
   else await f.fire();
   await settle();
   old.fn();await settle();
   same(reads,mode==='switch'?1:2,'a retired timer cannot reopen the old shortcut');
   same(f.output().at(-1).appId,mode==='switch'?'730':'4131894616','only the current game presents');
   same(f.timers.size,0,'successful or superseded selection is idle');
  }finally{f.host.stop();}
 }
});
await run('unmanaged script card is display-only and never schedules a download',async()=>{
 for(const verified of [true,false]){
  const f=fixture({shortcutRead:async()=>({appId:1091500,verified,executable:'G:/Game/Cyberpunk/bin/Cyberpunk2077.exe',localDisplayOnly:true,shortcutAppId:'4131894616',steamAccount:'17'})});
  try{
   f.context('4131894616');await settle();
   same(f.calls.filter(c=>c.command==='lookup').length,verified?1:0,'only verified target reaches the shared cache');
   same(f.calls.filter(c=>c.command==='ensure').length,0,'no preparation from an unmanaged launcher');
   same(f.output().at(-1).entry?.assetId,verified?'asset-570':undefined,'cold card receives an existing frame only');
  }finally{f.host.stop();}
 }
});
await run('temporary shortcut read failure retries only while foreground',async()=>{
 for(const failure of [new IpcRemoteError('media-steam-account-unconfirmed'),new IpcTimeoutError('gameMedia.shortcut')]){
  let attempts=0;const f=fixture({shortcutRead:async()=>{if(++attempts===1)throw failure;return {executable:'G:/Games/local.exe',steamAccount:'17',shortcutAppId:'4131894616'};}});
  try{
   f.context('4131894616');await settle();
   same(f.timers.size,1,'failed current identity read retains one slow retry');
   const empty=f.output().at(-1);
   same([empty.status,empty.entry,empty.contextSeq],[failure instanceof IpcTimeoutError?'shortcut-read-timeout':'shortcut-read-unavailable',null,1],'lookup failures get bounded diagnostics without raw IPC text or a guessed source');
   const scans=f.calls.filter(c=>c.command==='inventory').length;await f.fire();
   same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,2,'actual current-account read is retried');
   same(f.calls.filter(c=>c.command==='gameMedia.shortcut').every(c=>c.options?.timeoutMs===5000),true,'shortcut reads cannot stay pending forever');
   same(f.output().at(-1).entry.assetId,'asset-570','recovered file reuses the verified cache');
   same(f.calls.filter(c=>c.command==='inventory').length,scans,'mapping retry does not enumerate the library');
   same(f.timers.size,0,'mapping success leaves no resident retry');
  }finally{f.host.stop();}
 }
 const absent=fixture({shortcutRead:async()=>({})});
 try{
  absent.context('4131894616');await settle();const empty=absent.output().at(-1);
  same([empty.status,empty.entry,empty.contextSeq],['shortcut-target-missing',null,1],'missing identity is not a missing asset or an IPC failure');
  same(absent.calls.filter(c=>['lookup','ensure'].includes(c.command)).length,0,'no media work without a target');
  same(absent.timers.size,0,'a successful empty lookup does not schedule a retry');
 }finally{absent.host.stop();}
});
await run('hiding or disabling cancels failed identity recovery',async()=>{
 const f=fixture({shortcutRead:async()=>{throw Error('unavailable');}});try{f.context('4131894616');await settle();same(f.timers.size,1,'visible failure scheduled once');f.context('4131894616',2,false);same(f.timers.size,0,'hidden context removes lookup timer');f.context('4131894616',3,true);await settle();same(f.timers.size,1,'new visible request can retry');f.enable(false);f.change('settings');same(f.timers.size,0,'saved OFF cancels identity recovery');}finally{f.host.stop();}same(f.timers.size,0,'stop leaves no timer');
});

await run('shared retry cannot lose the selected deadline at registration',async()=>{
 for(const initial of [true,false]){
  const deadline=Date.now()+60000;
  let now=initial?deadline-1:deadline-2001,reads=0;
  const timers=new Map<number,()=>void>();
  const queue=new SharedGameMedia({workAllowed:()=>true,enabled:()=>true,now:()=>now,
   schedule:(fn,ms)=>{timers.set(ms,fn);return ms;},cancel:id=>timers.delete(Number(id))});
  if(!initial)queue.retryWhen(deadline-1);
  const f=fixture({now:()=>now,retryWhen:(...args)=>{
   if(now===deadline-1)now=deadline;
   return queue.retryWhen(...args);
  },lookup:async()=>++reads===1?{key:'steam-570',bindingRevision:1,appId:570,status:'pending',ready:false,leaseUntil:deadline}:pairedEntry(570,4)});
  const off=queue.subscribe(reason=>f.change(reason));
  try{
   f.context();await settle();
   if(!initial){
    same([...timers.keys()],[2000],'earlier game owns the shared deadline');
    now=deadline-1;
    const fire=[...timers.values()][0];timers.clear();fire();await settle();
   }
   same([...timers.keys()],[1000],'crossing registration retains the shared minimum delay');
   now+=1000;
   const recover=[...timers.values()][0];timers.clear();recover();await settle();
   same(reads,2,'crossing the deadline still delivers one new lookup');
   same(f.output().at(-1).entry?.bindingRevision,4,'the selected wallpaper recovers');
   same(timers.size,0,'successful recovery leaves no shared timer');
  }finally{off();f.host.stop();queue.stop();}
 }
});
await run('preparation deadline shares a current lookup but asset changes still refresh',async()=>{
 for(const change of ['retry','asset'] as const){
  const fresh=deferred();let reads=0;
  const deadline=Date.now()+60000;
  let now=deadline-1;
  const f=fixture({now:()=>now,lookup:async()=>{
   if(++reads===1)return {key:'steam-570',bindingRevision:1,appId:570,status:'pending',ready:false,leaseUntil:deadline} as GameMediaEntry;
   return reads===2?fresh.promise as Promise<GameMediaEntry>:pairedEntry(570,5);
  }});
  try{
   f.context();await settle();
   f.change('retry');await settle();
   same(reads,1,'an earlier shared deadline cannot force an early cache read');
   same(f.calls.filter(c=>c.command==='retryWhen').map(c=>c.at),[deadline,deadline],'retain the selected deadline');
   if(change==='retry')now=deadline;
   f.change(change,'steam-570');await settle();
   same(reads,2,'deadline or real asset change starts one lookup');
   f.change(change,'steam-570');await settle();
   fresh.resolve(pairedEntry(570,4));await settle();
   same(reads,change==='retry'?2:3,'only a real change supersedes the pending result');
   same(f.output().at(-1).entry.revision,change==='retry'?'4':'5','newest required result reaches Steam');
   same(f.calls.filter(c=>c.command==='ensure').length,0,'no preparation for a complete pair');
  }finally{f.host.stop();fresh.resolve(pairedEntry());await settle();}
 }
});
await run('foreground withdrawal only refunds an unspent automatic retry',async()=>{
 for(const spent of [false,true]){
  let reads=0;
  const f=fixture({lookup:async()=>{++reads;return entry();},
   ensure:async()=>{throw new IpcPostError('not sent');}});
  try{
   f.context();await settle();
   const retired=[...f.timers.values()][0];
   if(spent)await f.fire();
   f.foreground(nativeProof({revision:2,foreground:false,current:false}));await settle();
   same(f.timers.size,0,'no retry survives blur');
   f.foreground(nativeProof({revision:3}));await settle();
   retired.fn();await settle();
   same(reads,spent?3:2,'old callback cannot read after focus returns');
   same([...f.timers.values()].map(t=>t.ms),spent?[]:[20000],'only the cancelled attempt is available');
   if(!spent)await f.fire();
   same([reads,f.timers.size],[3,0],'persistent outage stays bounded');
  }finally{f.host.stop();}
 }
});
await run('cancelled unsent complement does not consume the next retry',async()=>{
 for(const persistent of [false,true]){
  let enabled=true,reads=0;
  const f=fixture({automaticPreparationEnabled:()=>enabled,
   lookup:async()=>++reads===3&&!persistent?pairedEntry(570,4):entry(),
   ensure:async()=>{throw new IpcPostError('not sent');}});
  try{
   f.context();await settle();
   const retired=[...f.timers.values()][0];
   enabled=false;f.change('settings');await settle();
   enabled=true;f.change('settings');await settle();
   retired.fn();await settle();
   same(reads,2,'old callback cannot race the re-enabled selection');
   same([...f.timers.values()].map(t=>t.ms),[20000],'one unused retry survives cancellation');
   await f.fire();
   same([reads,f.timers.size],[3,0],'a consumed retry cannot loop');
   same(f.output().at(-1).entry.bindingRevision,persistent?1:4,'keep current cache until recovery');
  }finally{f.host.stop();}
 }
});
await run('download OFF retires only an unsent automatic complement',async()=>{
 for(const mode of ['post','timeout','cache']){
  let enabled=true,reads=0;
  const f=fixture({automaticPreparationEnabled:()=>enabled,lookup:async()=>{
   if(++reads>1)return pairedEntry(570,4);
   if(mode==='cache')throw new IpcPostError('local read failed');
   return entry();
  },ensure:async()=>{throw mode==='timeout'?new IpcTimeoutError('gameMedia.background'):new IpcPostError('not sent');}});
  try{
   f.context();await settle();
   const old=[...f.timers.values()][0];
   same(old?.ms,20000,'original slow recovery pending');
   enabled=false;f.change('settings');await settle();
   same(f.timers.size,Number(mode!=='post'),'retain uncertain admission and cache retries only');
   if(mode==='post'){old.fn();f.change('retry');await settle();}
   else await f.fire();
   same(reads,mode==='post'?1:2,'no stale automatic work after OFF');
   enabled=true;f.change('settings');await settle();
   same([reads,f.output().at(-1).entry.bindingRevision,f.timers.size],[2,4,0],'current binding recovered once');
  }finally{f.host.stop();}
 }
});
await run('shared wakes respect complement transport backoff until a real asset change',async()=>{
 for(const changed of [false,true]){
  let reads=0,preparations=0;
  const f=fixture({lookup:async()=>++reads===1?entry():pairedEntry(570,4),
   ensure:async()=>{++preparations;throw new IpcTimeoutError('gameMedia.background');}});
  try{
   f.context();await settle();
   const deadline=[...f.timers.values()][0];
   same(deadline?.ms,20000,'lost admission owns the slow retry');
   for(let i=0;i<8;i++){f.change('retry');await settle();}
   same(reads,1,'unrelated wakes cannot bypass the transport backoff');
   same([...f.timers.values()][0],deadline,'preserve the original deadline');
   if(changed){f.change('asset','steam-570');await settle();deadline.fn();await settle();}
   else await f.fire();
   same([reads,preparations,f.timers.size],[2,1,0],'one fresh cache check without duplicate submission');
   same(f.output().at(-1).entry.bindingRevision,4,'updated wallpaper reaches Steam');
  }finally{f.host.stop();}
 }
});
await run('shared retry cannot supersede an in-flight complement',async()=>{
 for(const mode of ['ready','timeout','changed']){
  let reads=0;
  const pending=deferred();
  const f=fixture({lookup:async()=>++reads===1?entry():pairedEntry(570,5),
   ensure:async()=>pending.promise as Promise<GameMediaEntry>});
  try{
   f.context();await settle();
   same(f.calls.filter(c=>c.command==='ensure').length,1,'one complement pending');
   for(let i=0;i<8;i++)f.change('retry');
   if(mode==='changed')f.change('asset','steam-570');
   if(mode==='timeout')pending.reject(new IpcTimeoutError('gameMedia.background'));
   else pending.resolve(pairedEntry(570,4));
   await settle();
   same(reads,mode==='changed'?2:1,'only an asset update warrants an immediate trailing read');
   if(mode==='timeout'){
    same([...f.timers.values()].map(t=>t.ms),[20000],'transport loss keeps the slow retry');
    await f.fire();
   }
   same(f.output().at(-1).entry.bindingRevision,mode==='ready'?4:5,'latest valid binding reaches Steam');
   same([f.calls.filter(c=>c.command==='ensure').length,f.timers.size],[1,0],'no second preparation or orphaned timer');
  }finally{pending.resolve(pairedEntry());f.host.stop();}
 }
});
await run('a complement that discovers a lease retains the selected deadline',async()=>{
 for(const status of ['pending','error']){
  const deadline=100000;
  let now=deadline-1000,reads=0;
  const f=fixture({now:()=>now,lookup:async()=>++reads===1?entry():pairedEntry(570,3),
   ensure:async()=>({...entry(570,2),status,...(status==='pending'?{leaseUntil:deadline}:{retryAt:deadline})})});
  try{
   f.context();await settle();
   const deadlines=()=>f.calls.filter(c=>c.command==='retryWhen').map(c=>c.at);
   same(deadlines(),[deadline],'complement owns a shared deadline: '+status);
   f.change('retry');await settle();
   same(reads,1,'another game cannot force early lookup');
   same(deadlines(),[deadline,deadline],'earlier wake preserves the deadline');
   now=deadline;f.change('retry');await settle();
   same(f.output().at(-1).entry.bindingRevision,3,'ready pair replaces partial media');
   f.change('retry');await settle();
   same([reads,f.calls.filter(c=>c.command==='ensure').length,f.timers.size],[2,1,0],'no extra preparation or private timer');
  }finally{f.host.stop();}
 }
});
await run('turning off downloads after scheduling only preserves active leases',async()=>{
 for(const pending of [false,true]){
  let enabled=true,now=1000,reads=0;
  const f=fixture({now:()=>now,automaticPreparationEnabled:()=>enabled,lookup:async()=>{
   if(++reads>1)return pairedEntry(570,3);
   return pending?{...entry(),status:'pending',leaseUntil:5000}:{...entry(),status:'error',retryAt:5000};
  }});
  try{
   f.context();await settle();
   enabled=false;f.change('settings');await settle();
   f.change('retry');await settle();
   same(f.calls.filter(c=>c.command==='retryWhen').length,pending?2:1,'only the active lease can rearm after OFF');
   now=5000;f.change('retry');await settle();
   same(reads,pending?2:1,'old errors cannot wake the disabled selection');
   enabled=true;f.change('settings');await settle();
   same(reads,2,'re-enable resumes the parked selection once');
   same(f.output().at(-1).entry.bindingRevision,3,'new binding visible');
   same(f.calls.filter(c=>c.command==='ensure').length,0,'no download required');
  }finally{f.host.stop();}
 }
});
await run('disabled shortcut retains its exact local read but ignores unrelated retries',async()=>{
 for(const mode of ['partial','error','pending']){
  let enabled=false,now=1000,reads=0;
  const f=fixture({now:()=>now,automaticPreparationEnabled:()=>enabled,
   lookup:async()=>++reads===1?entry():pairedEntry(570,3),
   ensure:async()=>mode==='pending'?{...entry(),status:'pending',leaseUntil:5000}:
    mode==='error'?{...entry(),status:'error',retryAt:5000}:entry()});
  try{
   f.context('4131894616');await settle();
   same(f.calls.find(c=>c.command==='ensure')?.target.appId,0,'retain exact shortcut read');
   same(f.calls.filter(c=>c.command==='retryWhen').length,Number(mode==='pending'),'only a live lease needs a wake');
   now=5000;
   for(let i=0;i<4;i++){f.change('retry');await settle();}
   same(reads,mode==='pending'?2:1,'unrelated wakes do not repeat an incomplete shortcut read');
   enabled=true;f.change('settings');await settle();
   same([reads,f.output().at(-1).entry.bindingRevision],[2,3],'resume exactly once when required');
   same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,1,'same card keeps its identity');
  }finally{f.host.stop();}
 }
});
await run('disabled automatic downloads park retries until the setting returns',async()=>{
 for(const mode of ['error','partial','healthy','pending']){
  let enabled=false,now=1000,reads=0;
  const f=fixture({now:()=>now,automaticPreparationEnabled:()=>enabled,lookup:async()=>{
   if(++reads>1||mode==='healthy')return pairedEntry(570,3);
   if(mode==='pending')return {...entry(),status:'pending',leaseUntil:5000};
   return mode==='error'?{...entry(),status:'error',retryAt:5000}:entry();
  }});
  try{
   f.context();await settle();
   same(f.calls.filter(c=>c.command==='retryWhen').length,Number(mode==='pending'),'only active leases retain a wake');
   now=5000;f.change('retry');await settle();
   same(reads,mode==='pending'?2:1,'disabled download errors stay idle');
   enabled=true;f.change('settings');await settle();
   f.change('settings');await settle();
   same(reads,mode==='healthy'?1:2,'re-enable only revisits parked incomplete media once');
   same(f.output().at(-1).entry.bindingRevision,3,'current cache visible');
   same(f.calls.filter(c=>c.command==='ensure').length,0,'no duplicate preparation');
  }finally{f.host.stop();}
 }
});
await run('local URL recovery survives disabled automatic downloads',async()=>{
 for(const mode of ['updated','empty','healthy']){
  let reads=0;
  const f=fixture({automaticPreparationEnabled:()=>false,lookup:async()=>{
   ++reads;
   if(mode==='healthy')return entry(570,2);
   return mode==='updated'&&reads>1?pairedEntry(570,3):{...entry(570,2),url:''};
  }});
  try{
   f.context();await settle();
   same(reads,mode==='healthy'?1:2,'only an explicit URL refusal needs a local recheck');
   same(f.output().at(-1).entry?.bindingRevision??f.output().at(-1).status,
    mode==='healthy'?2:mode==='updated'?3:'media-url-unavailable','honor current local binding');
   f.change('retry');await settle();
   same(reads,mode==='healthy'?1:2,'no preparation retry while disabled');
   same([f.calls.filter(c=>c.command==='ensure').length,f.timers.size],[0,0],'no preparation or timer');
  }finally{f.host.stop();}
 }
});
await run('preparation backoff does not block a local URL recheck',async()=>{
 for(const mode of ['pending','error','still-empty']){
  let reads=0,now=1000;
  const refused={...entry(570,2),url:'',status:mode==='error'?'error':'pending',leaseUntil:5000,retryAt:5000};
  const f=fixture({now:()=>now,lookup:async()=>++reads===1||mode==='still-empty'&&now<5000?refused:pairedEntry(570,3)});
  try{
   f.context();await settle();
   same(reads,2,'one local recheck during backoff');
   same(f.output().at(-1).entry?.bindingRevision??f.output().at(-1).status,
     mode==='still-empty'?'media-url-unavailable':3,'only a newer usable URL restores the wallpaper');
   f.change('retry');await settle();
   same(reads,2,'earlier shared wake cannot repeat a URL check');
   now=5000;f.change('retry');await settle();
   same(reads,mode==='still-empty'?3:2,'only unresolved media needs the deadline');
   same(f.output().at(-1).entry.bindingRevision,3,'ready media presented');
   same([f.calls.filter(c=>c.command==='ensure').length,f.timers.size],[0,0],'no download or private timer');
  }finally{f.host.stop();}
 }
});
await run('URL recheck keeps the image until the video lease expires',async()=>{
 let now=1000,reads=0;
 const image:GameMediaEntry={...entry(570,2),status:'pending',staticReady:true,leaseUntil:5000,
  asset:{id:'image-570',revision:'2',kind:'image',extension:'jpg',mime:'image/jpeg',bytes:120}};
 const f=fixture({now:()=>now,lookup:async()=>{
  if(++reads===1)return {...pairedEntry(),url:''};
  return reads===2?image:pairedEntry(570,3);
 }});
 try{
  f.context();await settle();
  same(f.output().at(-1).entry.kind,'image','newer image remains displayed during preparation');
  same(f.calls.filter(c=>c.command==='retryWhen').map(c=>c.at),[5000],'rechecked lease uses shared deadline');
  f.change('retry');await settle();
  same(reads,2,'early wake cannot discard the image');
  now=5000;f.change('retry');await settle();
  same([reads,f.output().at(-1).entry.kind],[3,'video'],'one due read restores video');
  same([f.calls.filter(c=>c.command==='ensure').length,f.timers.size],[0,0],'no duplicate download or timer');
 }finally{f.host.stop();}
});
await run('a late complement cannot downgrade the same cache binding',async()=>{
 for(const mode of ['old','new','different-key']){
  const pending=deferred();
  const f=fixture({lookup:async()=>entry(570,4),ensure:async()=>pending.promise as Promise<GameMediaEntry>});
  try{
   f.context();await settle();
   same(f.output().at(-1).entry.bindingRevision,4,'new cached binding is visible');
   const before=f.output().length;
   pending.resolve(pairedEntry(mode==='different-key'?730:570,mode==='new'?5:3));await settle();
   same(f.output().length,before+Number(mode!=='old'),'compare revisions only within the same key');
   same(f.output().at(-1).entry.bindingRevision,mode==='new'?5:mode==='old'?4:3,'correct binding stays visible');
   same(f.timers.size,0,'no extra retry');
  }finally{pending.resolve(pairedEntry());f.host.stop();}
 }
});
await run('slow retry joins a newer selected cache read without invalidating it',async()=>{
 for(const fails of [false,true]){
  const fresh=deferred();let reads=0;
  const f=fixture({lookup:async()=>{
   if(++reads===1)throw Error('initial cache outage');
   return reads===2?fresh.promise as Promise<GameMediaEntry>:pairedEntry(570,5);
  }});
  try{
   f.context();await settle();
   same([...f.timers.values()].map(t=>t.ms),[20000],'outage owns one slow retry');
   f.change('asset','steam-570');await settle();
   same(reads,2,'fresh lookup already started');
   await f.fire();
   if(fails)fresh.reject(Error('still unavailable'));else fresh.resolve(pairedEntry(570,4));
   await settle();
   same(reads,2,'timer must not discard the active read and immediately re-read');
   if(fails){
    same([...f.timers.values()].map(t=>t.ms),[20000],'another failure retains slow recovery');
    await f.fire();
   }
   same(f.output().at(-1).entry.revision,fails?'5':'4','current result reaches Steam');
   same(f.timers.size,0,'success retires all retry work');
  }finally{f.host.stop();fresh.resolve(pairedEntry());await settle();}
 }
});
await run('temporary cache read failure does not submit a download and recovers',async()=>{
 for(const failure of [Error('cache-host-unavailable'),new IpcTimeoutError('gameMedia.resolve')]){
  let reads=0;const f=fixture({lookup:async()=>{if(++reads===1)throw failure;return pairedEntry();}});
  try{
   f.context();await settle();const empty=f.output().at(-1);
   same([empty.status,empty.entry,empty.contextSeq,empty.foreground],[failure instanceof IpcTimeoutError?'media-read-timeout':'media-read-unavailable',null,1,true],'a read failure has a fixed diagnostic distinct from a missing asset');
   same(f.calls.filter(c=>c.command==='ensure').length,0,'read outage must not submit a preparation job');
   same([...f.timers.values()].map(t=>t.ms),[20000],'one slow selected cache recovery at the existing interval');
   await f.fire();same([f.output().at(-1).entry.assetId,f.output().at(-1).status],['asset-570','ready'],'healthy cache is reused on recovery');
   same(f.timers.size,0,'healthy cache cancels the recovery timer');
  }finally{f.host.stop();}
 }
 const missing=fixture({lookup:async()=>({key:'steam-570',bindingRevision:0,status:'missing',ready:false,deleted:true})});
 try{missing.context();await settle();same([missing.output().at(-1).status,missing.output().at(-1).entry,missing.timers.size],['missing',null,0],'a successful read reporting no asset is not a read failure');}
 finally{missing.host.stop();}

 let reopenedReads=0;
 const reopened=fixture({lookup:async()=>{if(++reopenedReads<=2)throw Error('cache-host-unavailable');return pairedEntry();}});
 try{
  reopened.context();await settle();
  const old=[...reopened.timers.values()][0];assert.ok(old,'failed cache read arms a selection retry');
  reopened.enable(false);reopened.change('settings');await settle();
  same(reopened.timers.size,0,'OFF cancels the old selection retry');
  reopened.enable(true);reopened.change('settings');await settle();
  const next=[...reopened.timers.values()][0];
  same([reopenedReads,reopened.timers.size,next?.ms],[2,1,20000],'ON owns one fresh retry for the same selection');
  old.fn();await settle();
  same(reopenedReads,2,'retired selection callback cannot read the reopened cache early');
  same([...reopened.timers.values()],[next],'retired selection callback leaves the new timer alone');
  await reopened.fire();
  same([reopenedReads,reopened.output().at(-1).entry?.assetId,reopened.timers.size],[3,'asset-570',0],'current retry recovers once and goes idle');
  next.fn();await settle();
  same(reopenedReads,3,'consumed selection retry cannot read twice');
  same(reopened.calls.filter(c=>c.command==='ensure').length,0,'recovery of cached media does not submit a download');
 }finally{reopened.host.stop();}
});
await run('repeated refusals retain one timer and OFF supersedes stale video',async()=>{
 const f=fixture({reply:async msg=>{if(msg.type==='wallpaper'&&msg.entry)throw Error('lost-receipt');return true;}});try{f.context();await settle();const reads=f.calls.filter(c=>c.command==='lookup'||c.command==='ensure').length;for(let n=0;n<5;n++){same(f.timers.size,1,'one retry despite repeated throw');await f.fire();}same(f.calls.filter(c=>c.command==='lookup'||c.command==='ensure').length,reads,'five delivery retries never repeat cache work');f.enable(false);f.change('settings');await settle();same(f.timers.size,0,'OFF acknowledgement cancels obsolete source retry');same(f.output().at(-1).enabled,false,'only OFF remains as latest output');}finally{f.host.stop();}
 // Same selection, real updated binding each time. During a refused reply
 // only the value should change, not the delivery deadline or attempt budget.
 const held=deferred();let recovered=false;
 const live=fixture({reply:async msg=>{
  if(msg.type!=='wallpaper'||!msg.entry||msg.appId!=='570'||recovered)return true;
  if(msg.entry.bindingRevision===1)return await held.promise as boolean;
  return false;
 }});
 const videoReplies=()=>live.output().filter(msg=>msg.appId==='570'&&msg.entry);
 try{
  live.context();await settle();same(videoReplies().length,1,'one first frame in flight');
  live.setEntry(entry(570,2));live.change('asset','steam-570');await settle();
  held.resolve(false);await settle();const afterRefusal=videoReplies().length;
  const deadline=[...live.timers][0];
  for(let i=3;i<=10;i++){live.setEntry(entry(570,i));live.change('asset','steam-570');await settle();}
  const reads=live.calls.filter(x=>x.command==='lookup'||x.command==='ensure').length;
  const result={afterRefusal,extraAttempts:videoReplies().length-afterRefusal,sameTimer:live.timers.get(deadline?.[0])===deadline?.[1],delays:[...live.timers.values()].map(t=>t.ms)};
  console.log(JSON.stringify({wallpaperDeliveryBackoff:result}));
  same(result,{afterRefusal:1,extraAttempts:0,sameTimer:true,delays:[250]},'same-selection frames retain the original backoff');
  recovered=true;await live.fire();
  same(videoReplies().map(x=>x.entry.bindingRevision),[1,10],'recovery sends latest frame and does not replay old bindings');
  same(live.calls.filter(x=>x.command==='lookup'||x.command==='ensure').length,reads,'delivery retry does not look up media again');
  same(live.timers.size,0,'successful latest frame parks recovery');
  recovered=false;live.setEntry(entry(570,11));live.change('asset','steam-570');await settle();same(live.timers.size,1,'another real refusal arms one retry');
  live.setEntry(entry(730,12));live.context('730',2,true);await settle();
  same([live.output().at(-1).appId,live.output().at(-1).entry.bindingRevision],['730',12],'a new selection bypasses an old frame retry');
  same(live.timers.size,0,'new selection supersedes the old retry');
 }finally{held.resolve(false);live.host.stop();await settle();}
});

await run('explicit ready replay preserves saved intent without extra scans',async()=>{
 const f=fixture();try{f.context();await settle();const ready=f.frames.filter(x=>x.type==='wallpaper-ready').length,scans=f.calls.filter(x=>x.command==='inventory').length;f.context('570',2,true,{request:{command:'wallpaper.context',contextSeq:2,appId:'570',visible:true,requestReady:true}});await settle();same(f.frames.filter(x=>x.type==='wallpaper-ready').length,ready+1,'saved readiness is explicitly replayed');same(f.frames.filter(x=>x.type==='wallpaper-ready').at(-1).contextSeq,2,'readiness replay identifies the fresh request across host recreation');same(typeof f.frames.filter(x=>x.type==='wallpaper-ready').at(-1).stateOwner,'string','local state revision has an owner scope');same(f.output().at(-1).stateOwner,f.frames.filter(x=>x.type==='wallpaper-ready').at(-1).stateOwner,'frame and readiness refer to the same wallpaper owner');same(f.calls.filter(x=>x.command==='inventory').length,scans,'ready replay never enumerates inventory again');f.enable(false);f.change('settings');await settle();f.context('570',3,true,{request:{command:'wallpaper.context',contextSeq:3,appId:'570',visible:true,requestReady:true}});await settle();same(f.frames.filter(x=>x.type==='wallpaper-ready').at(-1).enabled,false,'replay preserves saved OFF');}finally{f.host.stop();}
});

await run('OFF before send microtask suppresses obsolete ON entirely',async()=>{
 const f=fixture();try{f.enable(false);f.change('settings');await settle();same(f.frames.some(x=>x.type==='wallpaper-ready'&&x.enabled===true),false,'superseded ON never reaches native send');same(f.frames.filter(x=>x.type==='wallpaper-ready').at(-1).enabled,false,'latest OFF remains authoritative');same(f.timers.size,0,'supersession does not become a failed-delivery retry');}finally{f.host.stop();}
});

await run('background publication burst leaves wallpaper owner completely dormant',async()=>{
 const f=fixture();try{f.context();await settle();f.context('570',2,false);await settle();const calls=f.calls.length;for(let n=0;n<100;n++)f.change('asset','steam-'+n);await settle();same(f.calls.length,calls,'background asset publications cause no reply, selection walk, cache read or scan');same(f.timers.size,0,'background publications create no timer');}finally{f.host.stop();}
});
await run('wake ready refusal recovers quickly and still requires fresh visibility',async()=>{
 let refused=false;const f=fixture({reply:async message=>{if(message.type==='wallpaper-ready'&&message.resumeGeneration===2&&!refused){refused=true;return false;}return true;}});
 try{f.context();await settle();f.resume(2);await settle();const reads=f.calls.filter(x=>x.command==='lookup'||x.command==='ensure').length;
 same(f.timers.size,1,'one failed wake readiness owns recovery');same([...f.timers.values()][0].ms,250,'committed wake does not wait twenty seconds after one refusal');
 await f.fire();same(f.frames.filter(x=>x.type==='wallpaper-ready'&&x.resumeGeneration===2).length,2,'same authenticated wake state is redelivered');same(f.calls.filter(x=>x.command==='lookup'||x.command==='ensure').length,reads,'wake delivery retry does not read media');same(f.timers.size,0,'successful wake delivery is idle');
 f.context('570',2);await settle();same(f.output().at(-1).entry.assetId,'asset-570','fresh visible post-wake context reaches cached video');
 }finally{f.host.stop();}
});
await run('persistent passive refusal backs off without rescan and OFF cancels it',async()=>{
 const f=fixture({reply:async message=>message.enabled!==true});
 try{f.context();await settle();const reads=f.calls.filter(x=>x.command==='lookup'||x.command==='ensure'||x.command==='inventory').length;
 for(const delay of [250,1000,3000,10000,20000,20000]){same(f.timers.size,1,'only one timer owns both latest-value lanes');same([...f.timers.values()][0].ms,delay,'persistent failure uses the capped gradual backoff');await f.fire();}
 same(f.calls.filter(x=>x.command==='lookup'||x.command==='ensure'||x.command==='inventory').length,reads,'six retries do not repeat discovery or media work');
 f.enable(false);f.change('settings');await settle();same(f.timers.size,0,'authoritative OFF acknowledgements cancel passive retry');same(f.output().at(-1).enabled,false,'stale failed ON cannot replace OFF');
 }finally{f.host.stop();}
 for(const empty of [false,true]){
 const cache=deferred();let refusedReceipt=false;
 const oldEntry=empty?{...pairedEntry(),url:''}:pairedEntry();
 const live=fixture({lookup:async target=>target.appId===570?oldEntry:cache.promise as Promise<GameMediaEntry>,reply:async message=>{
  if(message.type==='wallpaper'&&message.contextSeq===1)return false;
  if(message.type==='wallpaper-context-accepted'&&message.contextSeq===2&&!refusedReceipt){refusedReceipt=true;return false;}
  return true;
 }});
 try{
  live.context();await settle();
  same(live.output().at(-1)?.entry===null,empty,'old publication is the expected video or empty result');
  for(const delay of [250,1000,3000,10000]){same([...live.timers.values()].map(t=>t.ms),[delay],'old frame reaches the original backoff');await live.fire();}
  const oldFrames=()=>live.output().filter(x=>x.contextSeq===1).length;
  const sends=oldFrames();same([...live.timers.values()].map(t=>t.ms),[20000],'stale media is at the slowest retry');
  live.context('1091500',2);await settle();
  same(refusedReceipt,true,'new selection receipt was sent and refused once');
  same([...live.timers.values()].map(t=>t.ms),[250],'new receipt deadline cannot inherit the old frame delay');
  await live.fire();
  same(live.frames.filter(x=>x.type==='wallpaper-context-accepted'&&x.contextSeq===2).length,2,'only the new receipt retries at 250ms');
  same(oldFrames(),sends,'fast receipt retry does not wake old media debt early');
  same(live.timers.size,0,'new selection retires the old frame deadline rather than keeping it after the fast receipt');
  live.context('1091500',3,false);await settle();same(live.timers.size,0,'authoritative withdrawal removes old debt and its timer');
 }finally{live.host.stop();cache.resolve(pairedEntry());await settle();}
 }
});
await run('late passive retry callback after teardown remains silent',async()=>{
 const f=fixture({reply:async()=>false});f.context();await settle();const late=[...f.timers.values()][0].fn;f.host.stop();const sent=f.frames.length;late();await settle();same(f.frames.length,sent,'late callback cannot send after owner stop');same(f.timers.size,0,'late callback cannot recreate recovery timer');
 const outcomes=[];
 for(const replacePeer of [true,false]){
  let attempts=0;const live=fixture({reply:async message=>!(message.type==='wallpaper'&&message.entry&&++attempts<=2)});
  try{
   live.context();await settle();same(live.timers.size,1,'first refusal owns one retry');
   const [retiredId,retired]=[...live.timers][0];
   const peer=replacePeer?{connection:'2',runId:'b'.repeat(32)}:live.peer;
   if(replacePeer)live.connect(peer);
   live.setEntry(entry(730,2));live.context('730',2,true,{...peer,request:{runId:peer.runId}});await settle();
   same(attempts,2,'replacement frame was attempted and refused');
   same(live.timers.has(retiredId),false,'obsolete timer is cancelled');
   same(live.timers.size,1,'current refusal owns one fresh retry');
   const [currentId,current]=[...live.timers][0];
   live.setEntry(entry(730,3));live.change('asset','steam-730');await settle();
   same(attempts,2,'latest frame waits for the current retry');
   same(live.timers.get(currentId)===current,true,'replacement frame keeps its retry deadline');
   const reads=()=>live.calls.filter(c=>c.command==='lookup'||c.command==='ensure'||c.command==='inventory').length;
   const beforeReads=reads();
   retired.fn();await settle();
   const earlyAttempts=attempts-2;
   const sameDeadline=live.timers.get(currentId)===current;
   await live.fire();
   outcomes.push({replacePeer,earlyAttempts,sameDeadline,timedAttempts:attempts-2-earlyAttempts,
    revisions:live.output().filter(x=>x.entry).map(x=>x.entry.bindingRevision),extraReads:reads()-beforeReads,remainingTimers:live.timers.size});
  }finally{live.host.stop();}
 }
 console.log(JSON.stringify({wallpaperRetryOwnership:outcomes}));
 same(outcomes,[true,false].map(replacePeer=>({replacePeer,earlyAttempts:0,sameDeadline:true,timedAttempts:1,
  revisions:[1,2,3],extraReads:0,remainingTimers:0})),'cancelled callbacks cannot spend either replacement retry');
});
// Repeated same-shortcut account changes interleaved with committed wake,
// rejected ready delivery, pending old-account reads and replaced peers.
await run('12 account and peer replacements fence old reads wake retries and reconnect callbacks',async()=>{
 const waiting:Array<{target:any;promise:Promise<unknown>;resolve:(value?:unknown)=>void;reject:(error:Error)=>void}>=[];
 let account='17',refuseGeneration=0,refused=false;
 const f=fixture({shortcutRead:async()=>({executable:'G:/Games/local.exe',steamAccount:account,shortcutAppId:'4131894616'}),
  lookup:target=>{const wait={target,...deferred()};waiting.push(wait);return wait.promise as Promise<GameMediaEntry>;},
  reply:async message=>{if(message.type==='wallpaper-ready'&&message.resumeGeneration===refuseGeneration&&!refused){refused=true;return false;}return true;}});
 const context=(peer:any,seq:number)=>f.context('4131894616',seq,true,{connection:peer.connection,runId:peer.runId,request:{runId:peer.runId}});
 let peer={...f.peer};
 try{
  await settle();
  for(let cycle=0;cycle<12;cycle++){
   context(peer,cycle*2+2);await settle();const pending=waiting.at(-1)!;
   same(pending.target.steamAccount,account,'pending mapping belongs to the current account');
   refuseGeneration=cycle+2;refused=false;f.resume(refuseGeneration);await settle();
   same(f.timers.size,1,'one refused committed wake owns one bounded delivery retry');
   const late=[...f.timers.values()].map(t=>t.fn),old={...peer};
   account=String(18+cycle);peer={connection:String(cycle+2),runId:(cycle+2).toString(16).padStart(32,'0')};
   f.connect(peer);await settle();const frames=f.frames.length,reads=waiting.length;
   context(old,9999);f.resume(cycle+1);for(const callback of late)callback();
   pending.resolve(entry(570,cycle+100));await settle();
   same(f.frames.length,frames,'retired callback cannot publish into the replacement peer');
   same(waiting.length,reads,'old peer and old wake cannot issue another account read');
   same(f.timers.size,0,'peer replacement cancels the old delivery retry');
   context(peer,1);await settle();const current=waiting.at(-1)!;
   same(current.target.steamAccount,account,'same shortcut is resolved again for the new active account');
   f.setEntry(entry(570,cycle+2));current.resolve(entry(570,cycle+2));await settle();
   same(f.output().at(-1).entry.revision,String(cycle+2),'only current peer mapping reaches wallpaper');
   same(f.timers.size,0,'healthy replacement leaves no retry or polling');
  }
 }finally{f.host.stop();}
 same(f.timers.size,0,'all twelve lifecycles return their timers');
});

await run('failed playback report revalidates current cache before a bounded retry',async()=>{
 let count=0;const f=fixture({playbackFailed:async()=>{if(++count===1)throw Error('inert media IPC unavailable');return entry(570,2);}});
 try{f.context();await settle();const scans=f.calls.filter(c=>c.command==='inventory').length;f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:1,status:'playback-failed'});await settle();
  same(f.timers.size,1,'lost failure report must own one recovery deadline');same([...f.timers.values()][0].ms,1000,'first report recheck is bounded and prompt');
  const reads=f.calls.filter(c=>c.command==='lookup').length;await f.fire();same(f.calls.filter(c=>c.command==='lookup').length,reads+1,'retry must first read the current cache tuple');same(f.failures.length,2,'unchanged ready revision proves the old write did not commit and permits one retry');same(f.timers.size,0,'accepted retry is dormant');same(f.calls.filter(c=>c.command==='inventory').length,scans,'failure handoff never repeats library discovery');
 }finally{f.host.stop();}
});
await run('lost committed failure receipt is read back without repeating mutation',async()=>{
 const invalid={...entry(570,2),ready:false,dynamicReady:false,status:'error'};const f=fixture({playbackFailed:async()=>{f.setEntry(invalid);throw Error('inert ACK lost after commit');}});
 try{f.context();await settle();f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:1,status:'playback-failed'});await settle();same(f.timers.size,1,'unconfirmed result schedules one status read');await f.fire();same(f.failures.length,1,'new native revision must never replay the old mutation');same(f.output().at(-1).entry,null,'readback publishes invalidated cache truth');same(f.timers.size,0,'readback success stops recovery');}finally{f.host.stop();}
});
await run('failure handoff backoff is finite and keeps failed ready asset quarantined',async()=>{
 const f=fixture({playbackFailed:async()=>{throw Error('inert persistent media IPC failure');}});
 try{f.context();await settle();f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:1,status:'playback-failed'});await settle();
  for(const delay of [1000,5000,20000]){same(f.timers.size,1,'one recovery timer despite error storm');same([...f.timers.values()][0].ms,delay,'bounded handoff backoff');for(let i=0;i<100;i++)f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:1,status:'playback-failed'});await f.fire();}
  same(f.failures.length,4,'original write plus at most three revalidated attempts');same(f.timers.size,0,'exhaustion leaves no resident polling');for(let i=0;i<10;i++)f.change('asset','steam-570');await settle();same(f.timers.size,0,'unrelated asset signals cannot replenish failed report budget');same(f.output().at(-1).entry,null,'known failed tuple remains static while write handoff is unavailable');
 }finally{f.host.stop();}
});
await run('cache drift and hidden OFF peer wake revoke pending failure handoff',async()=>{
 for(const cause of ['new-cache','hidden','off','peer','wake','stop'] as const){const f=fixture({playbackFailed:async()=>{throw Error('inert report unavailable');}});
  try{f.context();await settle();f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:1,status:'playback-failed'});await settle();const late=[...f.timers.values()][0]?.fn;assert.ok(late,'expected owned recovery timer');
   if(cause==='new-cache'){f.setEntry(entry(570,3));f.change('asset','steam-570');}else if(cause==='hidden')f.context('570',2,false);else if(cause==='off'){f.enable(false);f.change('settings');}else if(cause==='peer')f.connect({connection:'2',runId:f.peer.runId});else if(cause==='wake')f.resume(2);else f.host.stop();
   await settle();const before=f.calls.length;late();await settle();same(f.failures.length,1,'revoked '+cause+' cannot repeat old failure mutation');same(f.calls.length,before,'late '+cause+' recovery callback is silent');same(f.timers.size,0,'revoked '+cause+' cancels timer');
  }finally{f.host.stop();}
 }
});

await run('failure handoff cannot borrow a newer shared power publication',async()=>{
 for(const stage of ['before-status','appearance','timer','lookup','ack','unchanged'] as const){
  const initial={phase:'ready' as const,generation:19,suspendSerial:1,observedNotificationSequence:21,publicationRevision:21,known:true,hardwareWritesAllowed:true};
  let current={...initial};
  const listeners=new Map<string,(value:any)=>void>();
  const shared=createSharedPowerLifecycleSource({read:async()=>({...current}),listen(name,fn){listeners.set(name,fn);return()=>{listeners.delete(name);};}});
  const publish=()=>listeners.get('power.lifecycleChanged')?.({...current});
  const advance=()=>{current={...initial,publicationRevision:22};};
  let holdLookup=false,finishLookup:((value:GameMediaEntry)=>void)|undefined,loseAck:(()=>void)|undefined;
  let writes=0;
  const permits:unknown[]=[];
  const status=(bindingRevision=1,contextSeq=1)=>({contextSeq,appId:'570',assetId:'asset-570',bindingRevision,status:'playback-failed'});
  const f=fixture({nativePower:true,readPower:()=>current,
   lookup:async()=>holdLookup?new Promise(resolve=>{finishLookup=resolve;}):entry(),
   playbackFailed:async(_entry,_demand,permit)=>{
    permits.push(permit?.wire.powerPublicationRevision);
    if(++writes>1)return entry();
    if(stage==='ack')return new Promise((_resolve,reject)=>{loseAck=()=>reject(Error('lost ACK'));});
    throw Error('lost ACK');
   },
  },shared);
  try{
   publish();await settle();f.context();await settle();
   same(f.output().at(-1).entry.bindingRevision,1,'first delivery owns revision 21');
   const beforeStatus=stage==='before-status'||stage==='appearance';
   if(beforeStatus)advance();
   if(stage==='appearance'){publish();f.appearance(.42);f.change('settings');await settle();same(f.output().at(-1).opacity,.42,'same report tuple was repainted');}
   f.status(status());await settle();
   if(beforeStatus)same(writes,0,'old delivered frame cannot borrow revision 22');
   else if(stage==='ack'){
    assert.ok(loseAck);advance();loseAck();await settle();
   }else if(stage==='timer'){
    same(f.timers.size,1,'lost ACK armed retry');
    const queued=[...f.timers.values()][0].fn;
    advance();publish();await settle();queued();await settle();
   }else if(stage==='lookup'){
    holdLookup=true;await f.fire();assert.ok(finishLookup);
    advance();holdLookup=false;finishLookup(entry());await settle();
   }else{
    await f.fire();
   }
   same(writes,beforeStatus?0:stage==='unchanged'?2:1,stage+' write count');
   same(permits,beforeStatus?[]:stage==='unchanged'?[21,21]:[21],stage+' uses the original wire publication');
   same(f.timers.size,0,stage+' leaves no obsolete retry');
   if(stage!=='unchanged'){
    publish();await settle();f.context('570',2);await settle();
    same(f.output().at(-1).entry.bindingRevision,1,'fresh context can deliver under new publication');
    const before=writes;f.status(status(1,2));await settle();
    same(writes,before+1,'new publication owns a new failure');
    same(permits.at(-1),22,'new context sends the new wire publication');
   }
  }finally{f.host.stop();}
 }
});
await run('interrupted wallpaper cannot use a retired shared power publication',async()=>{
 for(const stage of ['late-status','held-lookup','current'] as const){
  const initial={phase:'ready' as const,generation:19,suspendSerial:1,observedNotificationSequence:21,publicationRevision:21,known:true,hardwareWritesAllowed:true};
  let current={...initial},fallbackReads=0;
  const listeners=new Map<string,(value:any)=>void>();
  const shared=createSharedPowerLifecycleSource({read:async()=>({...current}),listen(name,fn){listeners.set(name,fn);return()=>{listeners.delete(name);};}});
  const publish=()=>listeners.get('power.lifecycleChanged')?.({...current});
  const advance=()=>{current={...initial,publicationRevision:22};};
  const original=pairedEntry(),reduced={...original,asset:{...original.asset!,id:'interrupted-derivative',reducedPlayback:true as const}};
  let releaseLookup!:(value:GameMediaEntry)=>void;
  const held=new Promise<GameMediaEntry>(resolve=>{releaseLookup=resolve;});
  const f=fixture({nativePower:true,readPower:()=>current,lookup:async target=>{
   if(!target.wallpaperPlaybackFallback)return reduced;
   ++fallbackReads;
   return stage==='held-lookup'&&fallbackReads===1?held:original;
  }},shared);
  const report=(contextSeq:number)=>f.status({contextSeq,appId:'570',assetId:reduced.asset.id,bindingRevision:reduced.bindingRevision,status:'playback-interrupted'});
  try{
   publish();await settle();f.context();await settle();
   same(f.output().at(-1).entry.assetId,reduced.asset.id,'initial derivative');
   const before=f.output().length;
   if(stage==='late-status')advance();
   report(1);await settle();
   if(stage==='late-status')same(fallbackReads,0,'retired status cannot start a fallback lookup');
   if(stage==='held-lookup'){
    same(fallbackReads,1,'current status starts its own lookup');
    advance();releaseLookup(original);await settle();
   }
   if(stage==='current')same(f.output().at(-1).entry.assetId,original.asset!.id,'current interruption selects original');
   else{
    same(f.output().length,before,'retired interruption cannot replace the frame');
    publish();await settle();f.context('570',2);await settle();
    same(f.output().at(-1).entry.assetId,reduced.asset.id,'retired fallback cannot carry into a new context');
    report(2);await settle();
    same(f.output().at(-1).entry.assetId,original.asset!.id,'fresh interruption selects original');
   }
   same(f.failures.length,0,'interruption leaves the shared media binding intact');
  }finally{releaseLookup(original);f.host.stop();}
 }
});
await run('queued failure callback cannot bypass a rearmed recovery deadline',async()=>{
 const f=fixture({playbackFailed:async()=>{throw Error('inert report refused');}});try{f.context();await settle();f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:1,status:'playback-failed'});await settle();const late=[...f.timers.values()][0].fn;await f.fire();same([...f.timers.values()][0].ms,5000,'second retry preserves backoff');const calls=f.calls.length;late();await settle();same(f.calls.length,calls,'same queued callback cannot reread or repeat mutation');same(f.failures.length,2,'old callback cannot consume another attempt');same(f.timers.size,1,'old callback cannot orphan the new timer');}finally{f.host.stop();}
});
await run('changed cache during pending failure verification wins before any write',async()=>{
 let waiting=false,release!:(entry:GameMediaEntry)=>void;const f=fixture({lookup:async()=>waiting?new Promise(resolve=>release=resolve):entry(),playbackFailed:async()=>{throw Error('inert report refused');}});
 try{f.context();await settle();f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:1,status:'playback-failed'});await settle();waiting=true;await f.fire();f.context('1091500',2,false);release(entry());await settle();same(f.failures.length,1,'late exact-looking old cache read cannot authorize a write for another context');same(f.timers.size,0,'late verification does not revive timers');}finally{f.host.stop();}
});
await run('unavailable cache rechecks never authorize failure writes',async()=>{
 let unavailable=false;const f=fixture({lookup:async()=>{if(unavailable)throw Error('inert cache unavailable');return entry();},playbackFailed:async()=>{throw Error('inert original ACK lost');}});
 try{f.context();await settle();f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:1,status:'playback-failed'});await settle();unavailable=true;for(let i=0;i<3;i++)await f.fire();same(f.failures.length,1,'failed read is never proof the original write did not commit');same(f.timers.size,0,'unavailable status exhausts the same finite budget');}finally{f.host.stop();}
});
// Hold real Promises across normal event-loop turns. These tests never replay
// a cancelled timer; f.fire() consumes only the currently owned one-shot timer.
await run('unexposed wallpaper clears the old frame and cannot own playback failure',async()=>{
 for(const source of ['lookup','ensure']){
  const pending=deferred();let cached=source==='lookup'?pairedEntry():entry();
  const f=fixture({lookup:async()=>cached,ensure:async()=>pending.promise as Promise<GameMediaEntry>});
  try{
   f.context();await settle();same(f.output().at(-1).entry.revision,'1',source+' initially shows valid wallpaper');
   const refused={...pairedEntry(570,2),url:''};
   if(source==='lookup'){cached=refused;f.change('asset','steam-570');}else pending.resolve(refused);
   await settle();const cleared=f.output().at(-1);
   same([cleared.enabled,cleared.foreground,cleared.contextSeq,cleared.appId],[true,true,1,'570'],'clearing frame retains current presentation owner');
   same(cleared.entry,null,source+' uses a clearing frame, not invalid media');
   same(cleared.status,'media-url-unavailable','delivery refusal is not a playback failure');
   for(const bindingRevision of [1,2])f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision,status:'playback-failed'});
   await settle();same(f.failures.length,0,'neither previous nor unexposed binding admits failure');
   same(f.timers.size,0,'no retry timer for missing URL');
   const previousLookups=f.calls.filter(c=>c.command==='lookup').length;
   cached=pairedEntry(570,3);f.change('asset','steam-570');await settle();
   same(f.calls.filter(c=>c.command==='lookup').length,previousLookups+1,'real publication performs exactly one lookup');
   same(f.output().at(-1).entry.bindingRevision,3,'fresh publication restores playback');
   f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:3,status:'playback-failed'});await settle();
   same(f.failures.map(v=>v.bindingRevision),[3],'fresh exposed binding still owns playback failure');
   same(f.calls.filter(c=>c.command==='ensure').length,source==='ensure'?1:0,'no new preparation for already paired media');
  }finally{f.host.stop();pending.resolve(pairedEntry());await settle();}
 }
 for(const source of ['lookup','ensure']){
  let reads=0;
  const refused={...pairedEntry(570,2),url:''};
  const f=fixture({lookup:async()=>++reads===1?(source==='lookup'?refused:entry()):pairedEntry(570,3),ensure:async()=>refused});
  try{
   f.context();await settle();
   same(f.frames.filter(m=>m.type==='wallpaper-context-accepted').length,1,'selection already acknowledged');
   same(f.output().map(m=>m.entry?.bindingRevision??m.status),[...(source==='ensure'?[1]:[]),'media-url-unavailable',3],source+': newer binding recovered without a change notice');
   same([reads,f.calls.filter(c=>c.command==='ensure').length,f.calls.filter(c=>c.command==='foreground-read').length,f.timers.size],[2,source==='ensure'?1:0,1,0],'only the selected read is repeated once');
   f.status({contextSeq:1,appId:'570',assetId:'asset-570',bindingRevision:2,status:'playback-failed'});
   await settle();same(f.failures.length,0,'the superseded binding still cannot own failure');
  }finally{f.host.stop();}
 }
 for(const outcome of ['recovered','post','still-empty','hidden']){
  let reads=0;
  const refused={...pairedEntry(570,2),url:''};
  const f=fixture({lookup:async()=>{
   if(++reads===2)throw outcome==='post'?new IpcPostError('post failed'):new IpcTimeoutError('gameMedia.resolve');
   return reads===1||outcome==='still-empty'?refused:pairedEntry(570,3);
  }});
  try{
   f.context();await settle();
   same([reads,f.output().at(-1).status],[2,'media-url-unavailable'],'no immediate read loop');
   same([...f.timers.values()].map(t=>t.ms),[20000],'lost URL recheck gets a slow selected read');
   if(outcome==='hidden'){f.context('570',2,false);await settle();}
   else await f.fire();
   same([reads,f.timers.size],[outcome==='hidden'?2:3,0],'no repeated timer for an empty URL or hidden game');
   if(outcome==='recovered'||outcome==='post')same(f.output().at(-1).entry.bindingRevision,3,'new URL restored without a notification');
   same([f.failures.length,f.calls.filter(c=>c.command==='ensure').length],[0,0],'no asset rejection or download');
  }finally{f.host.stop();}
 }
 for(const outcome of ['older','same','other-key','permanent','rejected','off','withdrawn','foreground','replacement','peer','resume','dirty','stop']){
  let reads=0;const held=deferred(),refused={...pairedEntry(570,2),url:''};
  const f=fixture({lookup:async target=>target.appId!==570?pairedEntry(target.appId):++reads===1?refused:
   reads===2?held.promise as Promise<GameMediaEntry>:outcome==='dirty'?pairedEntry(570,4):refused});
  try{
   f.context();await settle();
   same([reads,f.output().at(-1).status],[2,'media-url-unavailable'],outcome+': refusal clears before the fresh read settles');
   if(outcome==='off'){f.enable(false);f.change('settings');}
   if(outcome==='withdrawn')f.context('570',2,false);
   if(outcome==='foreground')f.foreground(nativeProof({revision:2,foreground:false}));
   if(outcome==='replacement')f.context('730',2);
   if(outcome==='peer')f.connect({...f.peer,connection:'2'});
   if(outcome==='resume')f.resume(2);
   if(outcome==='stop')f.host.stop();
   if(outcome==='dirty')for(let i=0;i<32;i++)f.change('asset','steam-570');
   await settle();const before=f.output().length;
   if(outcome==='rejected')held.reject(Error('local read failed'));
   else held.resolve(outcome==='older'?pairedEntry():outcome==='same'?pairedEntry(570,2):
    outcome==='other-key'?pairedEntry(730,3):outcome==='permanent'?refused:pairedEntry(570,3));
   await settle();
   same(f.output().slice(before).map(m=>m.entry?.bindingRevision),outcome==='dirty'?[4]:[],outcome+': no stale frame or authority');
   if(outcome==='permanent'){f.change('asset','steam-570');await settle();}
   same([reads,f.timers.size,f.failures.length],[['dirty','permanent'].includes(outcome)?3:2,0,0],outcome+': only one fresh read per refusal, no recurring timer');
  }finally{held.resolve(refused);if(outcome!=='stop')f.host.stop();await settle();}
 }
 for(const kind of ['shortcut','shortcut-rebound','no-url-field']){
  let reads=0;
  const f=fixture({lookup:async()=>++reads===1?{...pairedEntry(),url:kind==='no-url-field'?undefined:''}:
   pairedEntry(kind==='shortcut-rebound'?730:570,2)});
  try{
   f.context('4131894616');await settle();
   const lookups=f.calls.filter(c=>c.command==='lookup');
   same(f.calls.filter(c=>c.command==='gameMedia.shortcut').length,1,'no extra Steam shortcut read');
   same(lookups.length,kind==='no-url-field'?1:2,'only explicit native refusal triggers one recheck');
   same(lookups.every(c=>c.target.currentGameWallpaper===true&&c.target.executable==='G:/Games/local.exe'&&c.demand===lookups[0].demand),true,'same selected projection and foreground ticket');
   same(f.output().at(-1).entry?.bindingRevision,kind==='shortcut'?2:undefined,'shortcut cannot accept a remapped key');
  }finally{f.host.stop();}
 }
});
await run('complement transport refusal does not revoke a current cached frame',async()=>{
 for(const outcome of ['timeout','unexposed','off','replacement']){
  const pending=deferred();let attempts=0;
  const f=fixture({lookup:async target=>target.appId===570?entry():pairedEntry(target.appId),ensure:async()=>{++attempts;return pending.promise as Promise<GameMediaEntry>;}});
  try{
   f.context();await settle();
   same(f.output().at(-1).entry.assetId,'asset-570','the approved cached video is exposed before complement');
   same(attempts,1,'one held complement request');
   if(outcome==='off'){f.enable(false);f.change('settings');}
   if(outcome==='replacement')f.context('730',2,true);
   await settle();const published=f.output().length;
   if(outcome==='unexposed')pending.resolve({...pairedEntry(570,2),url:''});
   else pending.reject(Error('fixture complement transport timeout'));
   await settle();const selected=f.output().at(-1);
   if(outcome==='unexposed')same([selected.entry,selected.status],[null,'media-url-unavailable'],'explicit unavailable delivery still clears the old video');
   else{
    same(f.output().length,published,'rejected complement emits no replacement frame: '+outcome);
    same([selected.entry?.assetId,selected.enabled,selected.contextSeq],outcome==='off'?[undefined,false,1]:outcome==='replacement'?['asset-730',true,2]:['asset-570',true,1],'a rejected request cannot revoke or revive another selection');
   }
   same(f.timers.size,0,'no new retry scheduler for optional preparation');
   same(f.failures.length,0,'optional preparation failure is not decode failure');
  }finally{pending.resolve(pairedEntry());f.host.stop();await settle();}
 }
});
await run('first wallpaper lookup ignores only proven unrelated asset work',async()=>{
 for(const mode of ['other','selected','unkeyed','unresolved-shortcut']){
  const head=deferred(),tail=deferred();let reads=0;
  const f=fixture({lookup:async()=>++reads===1?head.promise as Promise<GameMediaEntry>:tail.promise as Promise<GameMediaEntry>});
  try{
   f.context(mode==='unresolved-shortcut'?'4131894616':'570');await settle();
   same(reads,1,'first lookup has started');
   for(let i=0;i<32;i++)f.change(i%2?'wallpaper-playback':'asset',mode==='unkeyed'?undefined:mode==='selected'?'steam-570':'steam-730');
   head.resolve(pairedEntry());await settle();
   const first={reads,frames:f.output().filter(frame=>frame.entry).length};
   console.log('WALLPAPER_INITIAL_LOOKUP '+JSON.stringify({mode,...first}));
   same(first,mode==='other'?{reads:1,frames:1}:{reads:2,frames:0},'only the unrelated keyed burst preserves the first result');
   tail.resolve(pairedEntry(570,2));await settle();
   same(f.output().at(-1).entry.revision,mode==='other'?'1':'2','current selection receives exactly the eligible result');
   same(f.calls.filter(c=>c.command==='ensure').length,0,'a complete pair needs no preparation');
  }finally{f.host.stop();head.resolve(pairedEntry());tail.resolve(pairedEntry());await settle();}
 }
});
await run('32 cross-task same-key changes coalesce into one fresh trailing lookup',async()=>{
 const head=deferred(),tail=deferred();let reads=0,pending=0,peakPending=0,latest=pairedEntry();
 const f=fixture({lookup:async()=>{++reads;++pending;peakPending=Math.max(peakPending,pending);try{return await((reads===1?head.promise:tail.promise) as Promise<GameMediaEntry>);}finally{--pending;}}});
 try{
  f.context();await settle();same(reads,1,'initial selected lookup is pending');
  for(let n=0;n<32;n++){latest=pairedEntry(570,n+2);f.change('asset','steam-570');await settle();}
  same(reads,1,'32 notifications cannot submit 32 obsolete native reads');same(f.output().length,0,'dirty pending result is not a fresh cache');
  head.resolve(entry());await settle();same(reads,2,'one trailing lookup reads the current cache');
  const waiting={frames:f.output().length,ensures:f.calls.filter(c=>c.command==='ensure').length};
  console.log('WALLPAPER_OBSOLETE_LOOKUP '+JSON.stringify(waiting));
  same(waiting,{frames:0,ensures:0},'a dirty lookup must not publish or start preparation while the trailing read is pending');
  tail.resolve(latest);await settle();same(f.output().at(-1).entry.revision,'33','asset changes between initial and trailing reads survive');same(f.output().length,1,'only current cache is published');
  same(peakPending,1,'same context never owns two pending lookups');same(pending,0,'both initial and trailing lookup actually settled');
  console.log('WALLPAPER_STORM_METRICS '+JSON.stringify({notifications:32,lookupsDuringNotifications:1,totalLookups:reads,trailingLookups:reads-1,peakPendingLookups:peakPending,pendingLookupsAtEnd:pending,finalAssetRevision:f.output().at(-1).entry.revision}));
  same(f.calls.filter(c=>c.command==='ensure').length,0,'complete fresh cache needs no preparation');same(f.calls.filter(c=>c.command==='inventory').length,1,'notifications do not rescan');same(f.timers.size,0,'coalescing has no timer');
 }finally{f.host.stop();head.resolve(pairedEntry());tail.resolve(latest);await settle();}
});
await run('32 cross-task changes during ensure revalidate before any further preparation',async()=>{
 const preparing=deferred(),tail=deferred();let cached=entry(),reads=0,prepares=0;
 const f=fixture({lookup:async()=>++reads===1?cached:tail.promise as Promise<GameMediaEntry>,ensure:async()=>{prepares++;return preparing.promise as Promise<GameMediaEntry>;}});
 try{
  f.context();await settle();same(reads,1,'initial cache read completed');same(prepares,1,'one original ensure is pending');
  for(let n=0;n<32;n++){cached=pairedEntry(570,n+2);f.change('asset','steam-570');await settle();}
  same(reads,1,'ensure owns the same publication chain');same(prepares,1,'notifications do not repeat an unconfirmed preparation');
  preparing.resolve(entry(570,2));await settle();same(reads,2,'ensure settlement is followed by a real fresh lookup');
  const waiting=f.output().map(message=>message.entry?.revision);
  console.log('WALLPAPER_OBSOLETE_ENSURE '+JSON.stringify({revisions:waiting,ensures:prepares}));
  same(waiting,['1'],'keep the last verified asset while the trailing read is pending');
  tail.resolve(cached);await settle();same(prepares,1,'fresh complete cache prevents another ensure');same(f.output().at(-1).entry.revision,'33','stale ensure result cannot stand in for current cache');same(f.timers.size,0,'no polling or new deadline');
 }finally{f.host.stop();preparing.resolve(entry());tail.resolve(cached);await settle();}
});
await run('a new context bypasses an old hung lookup and its dirty tail',async()=>{
 const old=deferred();let reads=0;
 const f=fixture({lookup:async target=>{reads++;return target.appId===570?old.promise as Promise<GameMediaEntry>:pairedEntry(target.appId,7);}});
 try{
  f.context();await settle();for(let n=0;n<8;n++){f.change('asset','steam-570');await settle();}
  f.context('1091500',2);await settle();same(reads,2,'new selection reads without awaiting the old lookup');same(f.output().at(-1).appId,'1091500','new selected game is displayed while old read is hung');
  const calls=f.calls.length;old.resolve(pairedEntry(570,99));await settle();same(f.calls.length,calls,'old settlement cannot run its dirty tail');same(f.output().at(-1).entry.revision,'7','old cache cannot overwrite new context');same(f.timers.size,0,'revoked tail is dormant');
 }finally{f.host.stop();old.resolve(pairedEntry());await settle();}
 for(const stage of ['asset','foreground','settings'] as const){
 const pending=deferred(),proof=deferred();let holdForeground=false;
 const nextSeq=stage==='foreground'?3:2;
 const timers=new Map<number,{run:()=>void;ms:number}>();let seq=0,socketCount=0,closed=false,hudSent=0,ackPresented=0;
 const events=new Map<string,(event?:any)=>void>();
 const receive=(message:any)=>events.get('message')?.({data:JSON.stringify({...message,runId:live.peer.runId})});
 const live=fixture({startReady:stage!=='settings',foregroundRead:async()=>holdForeground?proof.promise:nativeProof(),lookup:async target=>target.appId===570?pairedEntry():pending.promise as Promise<GameMediaEntry>,reply:async message=>{
  if(message.type==='wallpaper-context-accepted'){
   receive({...message,appId:'999'});receive({...message,contextSeq:1});
   same([...timers.values()].map(t=>t.ms),[10000],'wrong app or stale selection cannot certify the current lease');
  }
  receive(message);return true;
 }});
 const socket={readyState:1,addEventListener:(name:string,fn:(event?:any)=>void)=>events.set(name,fn),close:()=>{closed=true;socket.readyState=3;events.get('close')?.();},send:(wire:string)=>{
  const request=JSON.parse(wire);
  if(request.command==='wallpaper.context')live.context(request.appId,request.contextSeq,request.visible,{request});
  else if(request.command==='hud.status')hudSent++;
 }};
 const mirror=new MirrorClient({clientId:'wallpaper-host-test',bootstrap:()=>({endpoint:'ws://127.0.0.1:12345/mirror',token:'TEST-ONLY',runId:live.peer.runId,wallpaperProtocol:1,hudProtocol:1}),socket:()=>{socketCount++;return socket as unknown as WebSocket;},schedule:((run:()=>void,ms:number)=>{timers.set(++seq,{run,ms});return seq;}) as any,cancel:((id:number)=>timers.delete(id)) as any});
 const off=mirror.subscribeExtra(message=>{if((message as any)?.type==='wallpaper-context-accepted')ackPresented++;});
 try{
  mirror.setPassiveDemand('wallpaper',true);mirror.setPassiveDemand('hud',true);events.get('open')?.();
  same(mirror.sendWallpaper('wallpaper.context',{contextSeq:1,appId:'570',visible:true,requestReady:true}),true,'established request accepted');await settle();
  if(stage==='settings')same(live.frames.filter(m=>m.type==='wallpaper-ready').at(-1)?.enabled,false,'unloaded settings cannot enable wallpaper');
  else same(live.output().at(-1)?.entry?.assetId,'asset-570','initial media proved on the shared connection');
  if(stage==='foreground'){
   holdForeground=true;
   same(mirror.sendWallpaper('wallpaper.context',{contextSeq:2,appId:'570',visible:false}),true,'a hidden route withdraws its foreground proof');await settle();
  }
  same(mirror.sendWallpaper('wallpaper.context',{contextSeq:nextSeq,appId:'1091500',visible:true}),true,'changed card is sent');await settle();
  const expiry=[...timers].find(([,t])=>t.ms===10000);if(expiry){timers.delete(expiry[0]);expiry[1].run();}
  const waiting={closed,socketCount,hudAvailable:mirror.sendHud('hud.status',{}),foregroundReads:live.calls.filter(c=>c.command==='foreground-read').length,pendingLookup:live.calls.filter(c=>c.command==='lookup').length,acks:live.frames.filter(f=>f.type==='wallpaper-context-accepted').map(f=>[f.contextSeq,f.appId,f.foreground]),newFrames:live.output().filter(f=>f.contextSeq===nextSeq).length};
  console.log('WALLPAPER_SLOW_CARD '+JSON.stringify({stage,...waiting}));
  same(waiting,{closed:false,socketCount:1,hudAvailable:true,foregroundReads:stage==='settings'?0:stage==='foreground'?2:1,pendingLookup:stage==='settings'?0:stage==='foreground'?1:2,acks:[[nextSeq,'1091500',stage==='asset']],newFrames:0},'a slow wallpaper dependency must not close the shared socket or authorize a frame');
  same(ackPresented,0,'transport acknowledgement never reaches a render consumer');same(hudSent,1,'HUD still works before media resolves');
  if(stage==='settings'){
   same(live.calls.filter(c=>['inventory','gameMedia.shortcut','ensure'].includes(c.command)).length,0,'waiting for settings has no media side effects');
   live.host.ready();await settle();
   same(live.calls.filter(c=>c.command==='lookup').map(c=>c.target.appId),[1091500],'ready only reads the latest retained card');
  }
  proof.resolve(nativeProof());await settle();
  pending.resolve(pairedEntry(1091500,7));await settle();same(live.output().at(-1).entry.assetId,'asset-1091500','slow current selection still publishes when ready');
  same(timers.size,0,'the recovered selection leaves no connection retry or deadline');
 }finally{off();mirror.dispose();live.host.stop();proof.resolve(null);pending.resolve(pairedEntry(1091500));await settle();}
 same(timers.size,0,'client disposal owns all deadlines');
 }
});
await run('a rejected trailing lookup retains only the original slow recovery deadline',async()=>{
 const head=deferred(),tail=deferred();let reads=0;
 const f=fixture({lookup:async()=>++reads===1?head.promise as Promise<GameMediaEntry>:reads===2?tail.promise as Promise<GameMediaEntry>:pairedEntry(570,4)});
 try{
  f.context();await settle();f.change('asset','steam-570');await settle();head.resolve(pairedEntry());await settle();same(reads,2,'one trailing lookup has actually started');
  tail.reject(Error('inert trailing cache receipt refused'));await settle();same(reads,2,'rejection does not spin another lookup');same(f.output().at(-1).entry,null,'unavailable current cache is not replaced with old pending cache');same(f.calls.filter(c=>c.command==='ensure').length,0,'read failure never authorizes preparation');same([...f.timers.values()].map(t=>t.ms),[20000],'original selected-cache retry remains bounded');
  await f.fire();same(reads,3,'existing slow retry can read fresh cache');same(f.output().at(-1).entry.revision,'4','recovered current cache is published');same(f.timers.size,0,'successful recovery is idle');
 }finally{f.host.stop();head.resolve(pairedEntry());tail.resolve(pairedEntry());await settle();}
});
await run('real notifications during a trailing read retain one further fresh tail',async()=>{
 const head=deferred(),tail=deferred();let reads=0,latest=pairedEntry(570,2);
 const f=fixture({lookup:async()=>++reads===1?head.promise as Promise<GameMediaEntry>:reads===2?tail.promise as Promise<GameMediaEntry>:latest});
 try{
  f.context();await settle();f.change('asset','steam-570');await settle();head.resolve(pairedEntry());await settle();same(reads,2,'first dirty event starts the trailing read');
  for(let n=0;n<32;n++){latest=pairedEntry(570,n+3);f.change('asset','steam-570');await settle();}
  same(reads,2,'trailing read also coalesces cross-task notifications');tail.resolve(pairedEntry(570,2));await settle();same(reads,3,'new real events own exactly one further fresh read');same(f.output().length,1,'both obsolete results remain fenced');same(f.output().at(-1).entry.revision,'34','newest changed asset wins');same(f.timers.size,0,'nothing repeats without another real event');await settle();same(reads,3,'idle completion does not invent another tail');
 }finally{f.host.stop();head.resolve(pairedEntry());tail.resolve(pairedEntry());await settle();}
});
for(const cause of ['off','hidden','peer','resume','stop'] as const)await run('dirty publication cancellation synchronously revokes pending lookup and ensure: '+cause,async()=>{
 for(const stage of ['lookup','ensure'] as const){
  const pending=deferred();const f=fixture({lookup:async()=>stage==='lookup'?pending.promise as Promise<GameMediaEntry>:entry(),ensure:async()=>pending.promise as Promise<GameMediaEntry>});
  try{
   f.context();await settle();for(let n=0;n<8;n++){f.change('asset','steam-570');await settle();}
   if(cause==='off'){f.enable(false);f.change('settings');}else if(cause==='hidden')f.context('570',2,false);else if(cause==='peer')f.connect({connection:'2',runId:'b'.repeat(32)});else if(cause==='resume')f.resume(2);else f.host.stop();
   await settle();const io=()=>f.calls.filter(c=>c.command!=='selectSteamTarget').length,before=io(),frames=f.output().length;
   for(let n=0;n<32;n++){f.change('asset','steam-570');f.change('settings');await settle();}
   same(io(),before,'revoked '+stage+' notifications perform zero native/media IO');pending.resolve(pairedEntry(570,99));await settle();same(io(),before,'revoked '+stage+' settlement cannot start a tail');same(f.output().length,frames,'revoked '+stage+' settlement cannot publish');same(f.timers.size,0,'revoked '+stage+' has no timer');
  }finally{f.host.stop();pending.resolve(pairedEntry());await settle();}
 }
});
await run('OFF then ON in the same context bypasses either kind of old pending publication',async()=>{
 for(const stage of ['lookup','ensure'] as const){
  const pending=deferred();let old=true,reads=0,prepares=0;
  const f=fixture({lookup:async()=>{reads++;return old&&stage==='lookup'?pending.promise as Promise<GameMediaEntry>:old?entry():pairedEntry(570,5);},ensure:async()=>{prepares++;return pending.promise as Promise<GameMediaEntry>;}});
  try{
   f.context();await settle();f.change('asset','steam-570');await settle();f.enable(false);f.change('settings');await settle();same(f.output().at(-1).enabled,false,'OFF is immediate while '+stage+' is hung');
   old=false;f.enable(true);f.change('settings');await settle();same(reads,2,'new ON begins a fresh cache read without awaiting old '+stage);same(f.output().at(-1).entry.revision,'5','new ON displays current cache');same(prepares,stage==='ensure'?1:0,'new ON does not replay pending preparation');
   const calls=f.calls.length;pending.resolve(pairedEntry(570,99));await settle();same(f.calls.length,calls,'old '+stage+' completion cannot create a new tail');same(f.output().at(-1).entry.revision,'5','new ON remains authoritative');same(f.timers.size,0,'new ON is idle');
  }finally{f.host.stop();pending.resolve(pairedEntry());await settle();}
 }
});

// Match Authority::observe's exact negative reply when a native revision
// changes between opening its ticket and committing its foreground proof.
const racedForeground=nativeProof({known:false,foreground:false,current:false,mode:'unknown',pid:0,birth:'0',window:'0',reason:'foreground-changed-during-read'});
await run('R18 recovery: foreground transport failure retries same live demand without a native event',async()=>{
 for(const mode of ['timeout','revision-race','revision-race-then-blur']){
  let reads=0;
  const f=fixture({foregroundRead:async()=>{
   if(++reads===1){if(mode==='timeout')throw Error('one native timeout');return racedForeground;}
   return nativeProof();
  },lookup:async target=>entry(target.appId),ensure:async target=>entry(target.appId)});
  try{
   f.context();await settle();
   same(f.calls.filter(c=>['lookup','ensure'].includes(c.command)).length,0,'failed proof never grants media: '+mode);
   same(f.timers.size,1,'one bounded proof repair belongs to visible demand: '+mode);
   same([...f.timers.values()][0].ms,1000,'first repair is delayed');
   if(mode!=='timeout'){
    const race='foreground-changed-during-read';
    same(f.output().at(-1).status,race,'a raced read is labeled separately from a transport timeout');
    f.context('730',2,true);await settle();
    same([reads,f.output().at(-1).contextSeq,f.output().at(-1).status],[1,2,race],'card change acknowledges latest selection without refilling the race budget');
   }
   if(mode==='revision-race-then-blur'){
    const late=[...f.timers.values()][0].fn;
    f.foreground(nativeProof({foreground:false,current:false,ownerEpoch:'blur',revision:2}));await settle();late();await settle();
    same([reads,f.timers.size,f.calls.filter(c=>c.command==='lookup').length],[1,0,0],'authoritative blur wins over queued repair');continue;
   }
   await f.fire();same(reads,2,'same peer retries actual reader without another WinEvent');
   same(f.calls.filter(c=>c.command==='lookup').map(c=>c.target.appId),[mode==='timeout'?570:730],'only the latest card is read after repair');
   same(f.output().at(-1).entry.assetId,mode==='timeout'?'asset-570':'asset-730','current proof recovers current selection');
   same(f.timers.size,0,'successful foreground leaves no proof poll');
  }finally{f.host.stop();}
 }
 const proof=nativeProof({ownerEpoch:'focus-2',revision:2});
 const notice={...racedForeground,ownerEpoch:proof.ownerEpoch,revision:proof.revision};
 const queryCount=(f:ReturnType<typeof fixture>)=>f.calls.filter(c=>c.command==='foreground-read').length;
 const mediaCount=(f:ReturnType<typeof fixture>)=>f.calls.filter(c=>['lookup','ensure','inventory'].includes(c.command)).length;
 {
  const initial=deferred();let reads=0;
  const f=fixture({foregroundRead:()=>++reads===1?initial.promise:Promise.resolve(proof),lookup:async target=>entry(target.appId),ensure:async target=>entry(target.appId)});
  try{
   f.context();await settle();f.foreground(notice);f.context('730',2);await settle();
   same([queryCount(f),mediaCount(f),f.output().at(-1).status],[1,0,'foreground-changed-during-read'],'raced notice keeps the current read alive and acknowledges the latest card');
   initial.resolve(nativeProof());await settle();
   same([mediaCount(f),[...f.timers.values()].map(t=>t.ms)],[0,[1000]],'a pre-notice proof cannot authorize media; original retry repairs the race');
   for(let n=0;n<32;n++)f.foreground(notice);await settle();
   same([queryCount(f),f.timers.size],[1,1],'raced notice burst cannot refill or interrupt the scheduled retry');
   await f.fire();
   same([queryCount(f),f.output().at(-1).entry.assetId,f.timers.size],[2,'asset-730',0],'same peer recovers only the latest card from confirmed proof');
  }finally{f.host.stop();initial.resolve(null);}
 }
 {
  const newer=deferred();let reads=0;
  const f=fixture({foregroundRead:()=>++reads===1?Promise.resolve(nativeProof()):newer.promise});
  try{
   f.context();await settle();const before=f.frames.length,media=mediaCount(f);
   for(let n=0;n<32;n++)f.foreground(racedForeground);await settle();
   same([queryCount(f),mediaCount(f),f.frames.length],[1,media,before],'read race at an already confirmed revision neither stops video nor reads again');
   f.foreground(notice);await settle();
   same([queryCount(f),mediaCount(f),f.output().at(-1).entry,f.output().at(-1).foreground],[2,media,null,false],'a newer unconfirmed revision retires the old frame and starts one proof read');
   for(let n=0;n<32;n++)f.foreground(notice);await settle();
   same([queryCount(f),f.timers.size],[2,0],'raced notification burst shares one in-flight read');
   f.foreground(nativeProof({foreground:false,current:false,ownerEpoch:'focus-3',revision:3}));
   newer.resolve(proof);await settle();
   same([queryCount(f),mediaCount(f),f.output().at(-1).entry,f.timers.size],[2,media,null,0],'a real newer blur retires the raced proof and any recovery');
  }finally{f.host.stop();newer.resolve(null);}
 }
});
await run('R18 recovery: repeated transport failure exhausts a finite budget without an asset-event loop',async()=>{
 let reads=0,seq=1,release!:()=>void;
 const f=fixture({foregroundRead:async()=>{if(++reads===2)await new Promise<void>(resolve=>release=resolve);throw Error('reader offline');}});
 const move=()=>{for(let n=0;n<32;n++){f.change('asset');f.context(n%2?'730':'570',++seq);}};
 try{
  f.context();await settle();
  for(const delay of [1000,5000,20000]){
   same(f.timers.size,1,'only one repair timer');const [id,queued]=[...f.timers][0];same(queued.ms,delay,'bounded original recovery delays');
   const before=reads;move();await settle();same(reads,before,'visible card changes cannot bypass backoff');same(f.timers.get(id),queued,'keeps the original timeout and owner');
   const ack=f.output().at(-1);
   same([ack?.contextSeq,ack?.appId,ack?.enabled,ack?.foreground,ack?.entry,ack?.status],
    [seq,'730',true,false,null,'foreground-transport-unavailable'],'latest card must get a non-playing reply during proof backoff');
   await f.fire();same(reads,before+1,'one actual read at one retry');
   if(delay===1000){move();await settle();same(reads,2,'card changes share the in-flight retry');release();await settle();}
  }
  same(reads,4,'initial plus three repairs only');same(f.timers.size,0,'exhausted demand stops retry timers');
  move();move();await settle();same(reads,4,'card and asset notifications cannot restart exhausted transport');
  const exhausted=f.output().at(-1);
  same([exhausted?.contextSeq,exhausted?.appId,exhausted?.foreground,exhausted?.entry],
   [seq,'730',false,null],'exhausted proof still acknowledges the latest selection');
  const sent=f.frames.length;for(let n=0;n<32;n++)f.change('asset');await settle();
  same(f.frames.length,sent,'unchanged unavailable replies are not republished');
  same(f.calls.filter(c=>['lookup','ensure'].includes(c.command)).length,0,'exhaustion never authorizes media');
  f.context('730',++seq,false);f.context('730',++seq,true);await settle();
  same(reads,5,'actual return to visible owns a fresh read');same([...f.timers.values()][0].ms,1000,'new visible interval has its own budget');
 }finally{f.host.stop();}
});
await run('R18 recovery: authoritative false or unknown never schedules transport repair',async()=>{for(const proof of [null,nativeProof({foreground:false}),nativeProof({known:false,current:false})]){const f=fixture({foreground:proof});try{f.context();await settle();for(let n=0;n<32;n++)f.change('asset');await settle();same(f.timers.size,0,'actual native veto is not a transport fault');same(f.calls.filter(c=>c.command==='foreground-read').length,1,'no recurring native veto reads');same(f.calls.filter(c=>['lookup','ensure'].includes(c.command)).length,0,'native veto stays denied');}finally{f.host.stop();}}});
for(const cause of ['off','hidden','peer','power','stop'] as const)await run('R18 recovery: queued proof repair is cancelled by '+cause,async()=>{let reads=0;const f=fixture({foregroundRead:async()=>{if(++reads===1)throw Error('one failure');return nativeProof();}});try{f.context();await settle();const late=[...f.timers.values()][0]?.fn;assert.ok(late,'failed reader needs an owned repair');if(cause==='off'){f.enable(false);f.change('settings');}else if(cause==='hidden')f.context('570',2,false);else if(cause==='peer')f.connect({connection:'2',runId:'b'.repeat(32)});else if(cause==='power')f.resume(2);else f.host.stop();await settle();const count=f.calls.length;late();await settle();same(f.calls.length,count,'late repair cannot read a withdrawn owner');same(f.timers.size,0,'withdrawal cancels the repair');}finally{f.host.stop();}});
await run('R18 recovery: a new context owns recovery and a queued old context stays inert',async()=>{
 let reads=0;const f=fixture({foregroundRead:async()=>{if(++reads===1)throw Error('first context fails');return nativeProof();}});
 try{
  f.context();await settle();const retry=[...f.timers.values()][0]?.fn;assert.ok(retry,'visible peer owns one timer');
  f.context('730',2,true);await settle();same(reads,1,'visible selection carries the existing foreground retry');
  same(f.calls.filter(c=>c.command==='lookup').length,0,'new card waits for proof');
  await f.fire();same(f.output().at(-1).appId,'730','one retry grants proof only to the latest visible selection');
  same(f.calls.filter(c=>c.command==='lookup').map(c=>c.target.appId),[730],'the old card is never read');
  const count=f.calls.length;retry();await settle();same(f.calls.length,count,'consumed callback cannot replace current output');
  same(f.timers.size,0,'new success leaves no scheduled read');
 }finally{f.host.stop();}
});
await run('R18 recovery: late repaired proof cannot grant playback after native blur',async()=>{let reads=0,release!:(v:any)=>void;const f=fixture({foregroundRead:async()=>{if(++reads===1)throw Error('first read failed');return new Promise(r=>release=r);}});try{f.context();await settle();await f.fire();f.foreground(nativeProof({foreground:false,current:false,ownerEpoch:'blur-new',revision:2}));release(nativeProof());await settle();same(f.calls.filter(c=>['lookup','ensure'].includes(c.command)).length,0,'old positive transport receipt cannot override new native blur');same(f.timers.size,0,'native veto cancels repair work');}finally{f.host.stop();}});
await run('R18 recovery: retry notifications route only current native-ticket Steam selection',async()=>{const f=fixture();try{f.context();await settle();const before=f.calls.filter(c=>c.command==='ensure').length;f.change('retry');await settle();same(f.calls.filter(c=>c.command==='ensure').length,before+1,'current owner receives one retry');const attempt=f.calls.filter(c=>c.command==='ensure').at(-1);same(attempt.target.appId,570,'retry uses selected game');same([attempt.demand.demandConsumer,attempt.demand.demandEpoch,attempt.demand.demandRevision],['steam','focus-1',1],'retry retains actual current native proof');f.foreground(nativeProof({foreground:false,current:false,ownerEpoch:'blur',revision:2}));const queries=()=>f.calls.filter(c=>['lookup','ensure','foreground-read'].includes(c.command)).length;const count=queries();f.change('retry');await settle();same(queries(),count,'blurred selection cannot retry');f.enable(false);f.change('settings');const off=queries();f.change('retry');await settle();same(queries(),off,'OFF cannot retry');}finally{f.host.stop();}});
await run('R18 recovery: pending foreground read follows only the latest visible selection',async()=>{
 for(const outcome of ['proof','failure','hidden','off','peer','power'] as const){
  const attempts:ReturnType<typeof deferred>[]=[];
  const f=fixture({foregroundRead:()=>{const work=deferred();attempts.push(work);return work.promise;}});
  try{
   f.context('570',1);await settle();
   for(let seq=2;seq<=64;seq++)f.context(String(1000+seq),seq);
   same(attempts.length,1,'visible selection storm must share exactly one pending foreground read');
   same(f.calls.filter(c=>c.command==='lookup'||c.command==='ensure'||c.command==='inventory').length,0,'no media work before proof');
   if(outcome==='proof'){
    attempts[0].resolve(nativeProof());await settle();
    same(f.calls.filter(c=>c.command==='lookup').map(c=>c.target.appId),[1064],'proof runs the latest selection only');
    same([f.output().at(-1).contextSeq,f.output().at(-1).appId],[64,'1064'],'only the latest context receives the proof result');
    same(f.timers.size,0,'success owns no repair timer');
   }else if(outcome==='failure'){
    attempts[0].reject(Error('held foreground read failed'));await settle();
    const failure=f.output().at(-1);
    same([failure.contextSeq,failure.appId,failure.status],[64,'1064','foreground-transport-unavailable'],'failure acknowledges the latest context');
    same([...f.timers.values()].map(t=>t.ms),[1000],'failure retains one original retry');
    await f.fire();same(attempts.length,2,'retry starts only after original delay');
    attempts[1].resolve(nativeProof());await settle();
    same(f.calls.filter(c=>c.command==='lookup').map(c=>c.target.appId),[1064],'repaired proof still reads latest media only');
   }else{
    if(outcome==='hidden')f.context('1064',65,false);
    if(outcome==='off'){f.enable(false);f.change('settings');}
    if(outcome==='peer')f.connect({connection:'2',runId:'b'.repeat(32)});
    if(outcome==='power')f.resume(2);
    await settle();const before=f.frames.length;
    attempts[0].resolve(nativeProof());await settle();
    same(f.frames.length,before,'withdrawal retires the reused proof: '+outcome);
    same(f.calls.filter(c=>c.command==='lookup'||c.command==='ensure').length,0,'retired proof cannot read media: '+outcome);
    same(f.timers.size,0,'retired proof cannot start a retry: '+outcome);
   }
  }finally{f.host.stop();for(const attempt of attempts)attempt.resolve(null);await settle();}
 }
});
await run('visible Steam selection recovers a lost automatic admission without replaying a completed job',async()=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'window');
 Object.assign(globalThis,{window:new EventTarget()});
 const off=onSharedPowerLifecycle(()=>{});
 try{
  beginSharedPowerLifecycleReadback()({phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:1,publicationRevision:1,known:true,notificationPending:false,hardwareWritesAllowed:true});
  for(const mode of ['post','timeout','completed','leased','persistent','denied','changed','disabled']){
   const submissions:any[]=[];
   const missing:GameMediaEntry={key:'steam-570',bindingRevision:1,appId:570,status:'missing',ready:false};
   const read=async(target:any)=>{
    if(target.appId===730)return pairedEntry(730);
    if(submissions.length&&mode==='completed')return pairedEntry(570,2);
    if(submissions.length&&mode==='leased')return {...missing,status:'pending',leaseUntil:Date.now()+60000};
    return missing;
   };
   const owner=new SharedGameMedia({workAllowed:()=>true,enabled:()=>true,backgroundEnabled:()=>true,
    invoke:(async(command:string,args:any)=>{
     if(command==='gameMedia.resolve')return read(args);
     assert.equal(command,'gameMedia.background');
     submissions.push(args);
     if(mode==='denied')throw new IpcRemoteError('media-power-transition');
     if(mode==='persistent'||submissions.length===1){
      if(mode==='post')throw new IpcPostError('post failed');
      throw new IpcTimeoutError(command);
     }
     return {};
    }) as any});
   const f=fixture({lookup:read,ensure:(target,demand)=>owner.ensure(target,'steam',true,true,demand)});
   try{
    f.context();await settle();
    same(submissions.length,1,'first submission reached native admission: '+mode);
    same([...f.timers.values()].map(t=>t.ms),mode==='denied'?[]:[20000],'only an uncertain transport gets one slow retry: '+mode);
    if(mode==='denied')continue;
    if(mode==='changed'||mode==='disabled'){
     const old=[...f.timers.values()][0];
     if(mode==='changed')f.context('730',2);else{f.enable(false);f.change('settings');}
     await settle();old.fn();await settle();
    }else await f.fire();
    const retry=['post','timeout','persistent'].includes(mode);
    same([submissions.length,f.timers.size],[retry?2:1,0],'fresh lookup gates one admission, never a polling loop: '+mode);
    if(mode==='completed')same(f.output().at(-1).entry?.assetId,'asset-570','lost completion is displayed without re-enqueue');
    for(const args of submissions)same([args.targets.length,args.targets[0].appId,args.demandConsumer,args.manual],[1,570,'steam',undefined],'automatic scope only');
   }finally{f.host.stop();owner.stop();}
  }
 }finally{off();if(previous)Object.defineProperty(globalThis,'window',previous);else Reflect.deleteProperty(globalThis,'window');}
});
if(exactCase!==null)assert.equal(cases,1,'exact case must select one original case');
const stabilityOk=!stabilityRecoveryOnly||stabilityRecoveryRows.length>0&&stabilityRecoveryRows.every(x=>x.ok);if(!stabilityOk)process.exitCode=1;
console.log(JSON.stringify({ok:stabilityOk,selection:exactCase??(stabilityRecoveryOnly?'stability-recovery':'default'),stabilityRecoveryRows,cases,checks,scope:'production Steam wallpaper host; injected IPC/media ports, no installed Steam mutation'}));
