import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import {performance} from 'node:perf_hooks';

// Let Edge issue real media Range requests; only the selected payload is held.
export async function wakeRangeServer(inputPath,pageHtml){
 const input=JSON.parse(fs.readFileSync(inputPath,'utf8'));
 const files=new Map(),receipts=[];
 for(const role of ['derivative','original']){
  const pin=input[role],stat=fs.statSync(pin.path);
  if(!stat.isFile()||stat.size!==pin.bytes||pin.bytes>100*1024*1024)throw Error('Invalid range fixture file size');
  const body=fs.readFileSync(pin.path);
  if(createHash('sha256').update(body).digest('hex')!==pin.sha256)throw Error('Range fixture hash mismatch');
  files.set(role,body);
 }
 const {targetSec,durationSec,blockFrom,blockUntil,originalStartSec=targetSec,cachePolicy='native'}=input;
 if(![targetSec,durationSec].every(Number.isFinite)||targetSec<=8||targetSec>=durationSec-1||
    !Number.isFinite(originalStartSec)||originalStartSec<8||originalStartSec>=durationSec-1||
    !['native','no-store'].includes(cachePolicy)||
    !Number.isSafeInteger(blockFrom)||!Number.isSafeInteger(blockUntil)||blockFrom<=4*1024*1024||blockUntil<=blockFrom||blockUntil>=input.derivative.bytes)
  throw Error('Invalid range fixture seek oracle');
 const cacheControl=cachePolicy==='native'?'private, max-age=31536000, immutable':'no-store';
 let writeCount=0;
 const maxWriteStamps=8192;
 const token='a'.repeat(64),routePrefix='/asset/',suffix=`.mp4?token=${token}`;
 const server=http.createServer((req,res)=>{
  if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'content-type':'text/html'}).end(pageHtml);return;}
  const role=req.url.startsWith(routePrefix)&&req.url.endsWith(suffix)?req.url.slice(routePrefix.length,-suffix.length):null;
  const body=files.get(role);
  if(req.method!=='GET'||!body){res.writeHead(404).end();return;}
  const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||''),from=Number(range?.[1]||0),to=Math.min(Number(range?.[2]||body.length-1),body.length-1);
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from>to||from>=body.length){res.writeHead(416,{'content-range':`bytes */${body.length}`}).end();return;}
  const heldAt=role==='derivative'&&from<blockUntil&&to>=blockFrom?Math.max(from,blockFrom):null;
  const entry={role,from,to,heldAt,offeredBytes:0,requestedAtMs:performance.now(),writes:[],closed:false};receipts.push(entry);
  res.on('close',()=>{entry.closed=true;entry.closedAtMs=performance.now();entry.finished=res.writableFinished;});
  res.writeHead(range?206:200,{'content-type':'video/mp4','content-length':to-from+1,'accept-ranges':'bytes',
   ...(range?{'content-range':`bytes ${from}-${to}/${body.length}`} : {}),'cache-control':cacheControl,'x-content-type-options':'nosniff',connection:'close'});
  res.flushHeaders();
  let next=from;const stop=heldAt??to+1;
  const pump=()=>{
   while(!res.destroyed&&next<stop){
    const after=Math.min(stop,next+65536),bytes=after-next,atMs=performance.now();
    const canWrite=res.write(body.subarray(next,after));
    if(++writeCount<=maxWriteStamps)entry.writes.push([atMs,bytes]);
    entry.offeredBytes+=bytes;next=after;if(!canWrite){res.once('drain',pump);return;}
   }
   if(!res.destroyed&&heldAt===null)res.end();
  };
  pump();
 });
 const close=()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const pageUrl=`http://127.0.0.1:${server.address().port}/`,base=pageUrl+'asset/';
 return {pageUrl,urls:{derivative:base+'derivative'+suffix,original:base+'original'+suffix},targetSec,durationSec,originalStartSec,cacheControl,receipts,close,
  timingOverflow:()=>writeCount>maxWriteStamps};
}

// Bracket the renderer clock through the same Playwright connection. Events
// inside the translation interval cannot be attributed to either side.
async function rendererClockBounds(page){
 let best;
 for(let i=0;i<4;i++){
  const before=performance.now(),renderer=await page.evaluate(()=>performance.now()),after=performance.now();
  const sample={lower:before-renderer,upper:after-renderer};
  if(!best||sample.upper-sample.lower<best.upper-best.lower)best=sample;
 }
 return best;
}
function rangeTotalsAtFrame(receipts,frame,before,after){
 const earliestMs=frame.presentationTime+Math.min(before.lower,after.lower);
 const latestMs=frame.presentationTime+Math.max(before.upper,after.upper);
 const phase=at=>at<earliestMs?'before':at>latestMs?'after':'boundary';
 const totals={};
 for(const {role,requestedAtMs,writes,closedAtMs,finished} of receipts){
  const lane=totals[role]??=Object.fromEntries(['before','boundary','after'].map(name=>[name,{requests:0,offeredBytes:0,cancelled:0,completed:0}]));
  ++lane[phase(requestedAtMs)].requests;
  for(const [at,bytes] of writes)lane[phase(at)].offeredBytes+=bytes;
  if(closedAtMs!==undefined)++lane[phase(closedAtMs)][finished?'completed':'cancelled'];
 }
 return {mediaTime:frame.mediaTime,rendererPresentationMs:frame.presentationTime,earliestMs,latestMs,clockBounds:{before,after},totals};
}

// Replays the Win5 foreground return without a CEF focus or input event.
export async function wakeForegroundCase(page,check,variant,rangeMedia,contextReceiptPath){
 const compositionReissued=variant==='composition-reissued';
 const routeLeft=variant==='route-left';
 const selectionReplaced=variant==='selection-replaced';
 await page.evaluate(holdFirst=>{
  const original=HTMLVideoElement.prototype.requestVideoFrameCallback;
  window.fixtureFrameCallbacks=[];
  if(typeof original!=='function')return;
  HTMLVideoElement.prototype.requestVideoFrameCallback=function(callback){
   const row={registeredAt:performance.now()};
   window.fixtureFrameCallbacks.push(row);
   const held=holdFirst&&window.fixtureFrameCallbacks.length===1;
   return original.call(this,(at,metadata)=>{
    Object.assign(row,{callbackAt:at,presentationTime:metadata.presentationTime,mediaTime:metadata.mediaTime,presentedFrames:metadata.presentedFrames,isConnected:this.isConnected});
    if(held){window.fixtureHeldVideo=this;window.fixtureContinueFirstFrame=()=>callback(at,metadata);return;}
    return callback(at,metadata);
   });
  };
 },compositionReissued||routeLeft||selectionReplaced);
 const rangeClockBefore=rangeMedia?await rendererClockBounds(page):null;
 const sample=()=>page.evaluate(()=>({
  contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context'),
  demands:[...startup.client.passiveConsumers],timers:startup.timers.size,
  video:document.querySelectorAll('[data-ymcc-wallpaper-surface] video').length,
  receipts:startup.logs.filter(l=>l.includes('foreground-recovery-')).map(l=>JSON.parse(l.slice(l.indexOf('{'))))
 }));
 const renewedHint=variant==='renewed-hint';
 const lateTrustedFocus=variant==='late-trusted-focus';
 const parkedMenuOpen=variant==='parked-menu-open';
 const hintRevision=variant==='hidden-notice'?undefined:renewedHint?19:18;
 const traceBudget=variant==='trace-budget';
 const contextReissued=variant==='context-reissued';
 const withdrawnTimeout=variant==='context-timeout-withdrawn';
 const supersededTimeout=variant==='context-timeout-superseded';
 const reorderedProbe=variant==='context-timeout-reordered-probe';
 const isolatedTimeout=variant==='isolated-context-timeout'||reorderedProbe||withdrawnTimeout||supersededTimeout;
 const olderProbe=variant==='context-timeout-older-probe';
 const startProbe=()=>page.evaluate(()=>{
  const {client,socket}=startup;
  client.setVisible(true);
  const pending=client.testConnection();
  const request=socket.sent.at(-1);
  if(request?.command!=='snapshot'||!request.probeId)throw Error('Missing current native probe');
  startup.wallpaperTestProbe={socket,pending,request};
 });
 const answerProbe=()=>page.evaluate(async reordered=>{
  const {socket,pending,request}=startup.wallpaperTestProbe,runId='startup-proof';
  try{
   const snapshot={runId,generation:1,revision:1,ready:true,provenance:{kind:'ymcc-native',pid:4242},game:null,fan:{supported:false,enabled:false,preset:'auto',choices:[]}};
   if(reordered)socket.emit('message',{data:JSON.stringify({type:'snapshot',runId,snapshot:{...snapshot,revision:2}})});
   socket.emit('message',{data:JSON.stringify({type:'snapshot',runId,probeId:request.probeId,snapshot})});
   return {result:await pending,afterContext:socket.sent.indexOf(request)>socket.sent.findLastIndex(m=>m.command==='wallpaper.context'),
    ...(reordered?{displayRevision:startup.client.snapshot().snapshot?.revision}:{})};
  }finally{startup.client.setVisible(false);delete startup.wallpaperTestProbe;}
 },reorderedProbe);
 const videoStages=sample=>sample.receipts.filter(row=>row.stage.startsWith('foreground-recovery-video-'));
 const fallbackReceipt=variant==='fallback-receipt'||!!rangeMedia;
 const networkFailures=[];
 if(rangeMedia)page.on('requestfailed',request=>{
  const url=new URL(request.url());
  if(url.origin===new URL(rangeMedia.pageUrl).origin&&networkFailures.length<12)networkFailures.push({path:url.pathname,error:request.failure()?.errorText});
 });
 if(variant==='fallback-receipt')await page.route(url=>url.pathname==='/asset/wake-derivative.mp4',route=>route.fulfill({status:404}));
 const lateBlur=variant==='late-blur';
 const persistedHide=variant==='hint-before-persisted-pagehide';
 const revokedWhileFrozen=variant==='hint-before-freeze-host-off';
 const lateFreeze=variant==='hint-before-freeze'||revokedWhileFrozen;
 const parkedFrozen=variant==='parked-frozen-blur',parkedBlur=parkedFrozen||variant==='parked-hidden-blur';
 const emitHint=(revision=hintRevision)=>page.evaluate(hintRevision=>startup.socket.emit('message',{
  data:JSON.stringify({type:'wallpaper-foreground-hint',runId:'startup-proof',hintRevision})
 }),revision);
 if(variant==='power-ready-first-frame')await page.evaluate(()=>{
  // Queue real layout observations so one callback can span both directions.
  const Original=window.IntersectionObserver;
  window.IntersectionObserver=class extends Original{
   constructor(callback,options){
    super((entries,observer)=>{
     const gate=window.viewportGate;
     if(!gate||!entries.every(entry=>entry.target===gate.target))return callback(entries,observer);
     gate.entries.push(...entries);
     gate.flush=()=>callback(gate.entries.splice(0),observer);
    },options);
   }
  };
  window.restoreViewportObserver=()=>{window.IntersectionObserver=Original;delete window.viewportGate;delete window.restoreViewportObserver;};
 });
 await page.evaluate(()=>startup.mount('3171764784'));
 await page.waitForFunction(()=>startup.socket.sent.some(m=>m.visible&&m.appId==='3171764784')&&
  document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:4000});
 const holdPlay=variant==='power-ready-held-play';
 if(variant==='power-ready-first-frame'||holdPlay){
  if(holdPlay)await page.evaluate(()=>{
   const original=HTMLMediaElement.prototype.play;
   window.playGate={calls:0};
   HTMLMediaElement.prototype.play=function(...args){
    if(!this.closest('[data-ymcc-wallpaper-surface]'))return original.apply(this,args);
    ++window.playGate.calls;
    return new Promise(resolve=>{
     window.playGate.release=()=>{
      HTMLMediaElement.prototype.play=original;
      resolve(original.apply(this,args));
     };
    });
   };
  });
  const context=await page.evaluate(()=>{
   const socket=startup.socket;
   socket.holdReplies=true;
   socket.nativeForeground=false;
   socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,
    foreground:false,stateRevision:2,requestContext:true})});
   return socket.sent.filter(m=>m.command==='wallpaper.context').at(-1);
  });
  check(context?.visible&&context.appId==='3171764784','power Ready requests the current visible card');
  await page.evaluate(({contextSeq,appId})=>startup.socket.emit('message',{data:JSON.stringify({
   type:'wallpaper',runId:'startup-proof',enabled:true,foreground:true,stateRevision:2,contextSeq,appId,
   entry:{assetId:'wake-fixture',revision:'1',bindingRevision:1,kind:'video',
    url:'http://127.0.0.1:13140/asset/wake-fixture.mp4?token='+'a'.repeat(64)}
  })}),context);
  let held;
  if(holdPlay){
   await page.waitForFunction(()=>window.playGate.calls>0,null,{timeout:6000});
   // Allow the real CSS transition to finish while the first play is still held.
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('.native-detail .native-images')).opacity==='1',null,{timeout:2000});
   held=await page.evaluate(()=>{
    const video=document.querySelector('[data-ymcc-wallpaper-surface] video');
    const target=video.closest('[data-ymcc-wallpaper-target]');
    return {calls:window.playGate.calls,prepared:video.dataset.ymccPrepared,visibility:getComputedStyle(video).visibility,
      nativeOpacity:getComputedStyle(target.querySelector('.native-images')).opacity,
      ready:target.hasAttribute('data-ymcc-wallpaper-ready'),reports:startup.logs.filter(l=>l.includes('video-ready')||l.includes('video-recovery-ready')||l.includes('video-compositor-submit')).length};
   });
   check(held.calls===1&&held.prepared==='true'&&held.visibility==='hidden'&&!held.ready&&held.nativeOpacity==='1'&&!held.reports,
    'held playback leaves native background visible without false presentation receipts: '+JSON.stringify(held));
   await page.evaluate(()=>window.playGate.release());
  }
  await page.waitForFunction(()=>startup.logs.some(l=>l.includes('video-compositor-submit')),null,{timeout:6000});
  if(holdPlay){
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('.native-detail .native-images')).opacity==='0',null,{timeout:2000});
   check(await page.evaluate(()=>{
    const node=document.querySelector('[data-ymcc-wallpaper-surface] video');
    return !node.paused&&getComputedStyle(node).visibility==='visible'&&!!node.closest('[data-ymcc-wallpaper-ready="true"]');
   }),'native background yields only after real video playback starts');
  }
  const receipts=await page.evaluate(()=>startup.logs.filter(l=>l.includes('video-recovery-')||l.includes('video-preparing')).map(l=>JSON.parse(l.slice(l.indexOf('{')))));
  const revealed=receipts.filter(r=>r.stage==='video-recovery-ready');
  const firstFrame=receipts.filter(r=>r.stage==='video-recovery-first-frame');
  const preparing=receipts.filter(r=>r.stage==='video-preparing'&&r.seq===context.contextSeq);
  check(preparing.length===1&&preparing[0].appId===context.appId,'power Ready records one preparation for the current request');
  check(revealed.length===1&&revealed[0].seq===context.contextSeq,'power Ready records a correlated reveal');
  check(firstFrame.length===1&&firstFrame[0].seq===context.contextSeq&&firstFrame[0].presentedFrames>=1&&
   firstFrame[0].appId===context.appId&&firstFrame[0].submissionAfterMs>=revealed[0].revealAfterMs,
   'power Ready records one correlated compositor submission');
  check(receipts.indexOf(preparing[0])<receipts.indexOf(revealed[0])&&receipts.indexOf(revealed[0])<receipts.indexOf(firstFrame[0]),
   'current request records preparation, reveal, then compositor submission');
  let viewportBatches;
  if(variant==='power-ready-first-frame'){
   await page.evaluate(()=>{
    const video=document.querySelector('[data-ymcc-wallpaper-surface] video');
    window.viewportGate={video,target:video.closest('[data-ymcc-wallpaper-target]'),entries:[]};
   });
   const batch=async states=>{
    for(const [index,visible] of states.entries()){
     await page.evaluate(show=>{window.viewportGate.target.style.transform=show?'':'translateY(200vh)';},visible);
     await page.waitForFunction(n=>window.viewportGate.entries.length>n,index,{timeout:2500});
    }
    return page.evaluate(async()=>{
     const {target,video,entries,flush}=window.viewportGate;
     const observed=entries.map(e=>e.isIntersecting&&e.intersectionRect.height>0&&e.intersectionRect.width>0);
     flush();
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     const node=target.querySelector('video');
     return {observed,same:node===video,playing:!!node&&!node.paused,video:!!node,oldReleased:video.paused&&!video.hasAttribute('src'),
      preparations:startup.logs.filter(l=>l.includes('video-preparing')).length,ready:target.hasAttribute('data-ymcc-wallpaper-ready')};
    });
   };
   try{
    const returned=await batch([false,true]),hidden=await batch([false]),parked=await batch([true,false]);
    viewportBatches={returned,hidden,parked};
    const detail=JSON.stringify(viewportBatches);
    check(JSON.stringify([returned.observed,hidden.observed,parked.observed])==='[[false,true],[false],[true,false]]','real viewport edge order: '+detail);
    check(returned.same&&returned.playing&&returned.ready&&!returned.oldReleased,'ending visible keeps the playing decoder: '+detail);
    check(!hidden.video&&!hidden.ready&&hidden.oldReleased,'leaving the viewport releases playback: '+detail);
    check(!parked.video&&!parked.ready&&parked.preparations===returned.preparations,'ending hidden never restarts a decoder: '+detail);
    await batch([true]);
    await page.waitForFunction(()=>window.viewportGate.target.querySelector('video')?.paused===false&&
      window.viewportGate.target.hasAttribute('data-ymcc-wallpaper-ready'),null,{timeout:4000});
    viewportBatches.resumed=await page.evaluate(()=>({
     count:window.viewportGate.target.querySelectorAll('video').length,
     fresh:window.viewportGate.target.querySelector('video')!==window.viewportGate.video,
     preparations:startup.logs.filter(l=>l.includes('video-preparing')).length
    }));
    check(viewportBatches.resumed.fresh&&viewportBatches.resumed.count===1&&viewportBatches.resumed.preparations===parked.preparations+1,
     'returning to the viewport starts exactly one current decoder: '+JSON.stringify(viewportBatches));
    const loseOutput=videoOnly=>page.evaluate(async videoOnly=>{
     const {target}=window.viewportGate;
     const output=target.querySelector('[data-ymcc-wallpaper-surface]'),node=output.querySelector('video');
     const contexts=()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length;
     const before=contexts();
     (videoOnly?node:output).remove();
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     const frames=node.isConnected&&!node.paused?await new Promise(resolve=>{
      const timer=setTimeout(()=>{node.cancelVideoFrameCallback(id);resolve(0);},750);
      const id=node.requestVideoFrameCallback((_,metadata)=>{clearTimeout(timer);resolve(metadata.presentedFrames);});
     }):0;
     return {same:output.querySelector('video')===node&&output.parentNode===target,connected:node.isConnected,playing:!node.paused,
      ready:target.hasAttribute('data-ymcc-wallpaper-ready'),count:target.querySelectorAll('video').length,frames,
      preparations:startup.logs.filter(l=>l.includes('video-preparing')).length,extraContexts:contexts()-before};
    },videoOnly);
    viewportBatches.surfaceLoss=await loseOutput(false);
    const surfaceLoss=viewportBatches.surfaceLoss;
    check(surfaceLoss.same&&surfaceLoss.connected&&surfaceLoss.playing&&surfaceLoss.frames>0&&surfaceLoss.ready&&surfaceLoss.count===1&&
     surfaceLoss.preparations===viewportBatches.resumed.preparations&&!surfaceLoss.extraContexts,
     'a removed wallpaper output must recover on the same background without another context or decoder: '+JSON.stringify(surfaceLoss));
    const repeatLoss=videoOnly=>page.evaluate(async videoOnly=>{
     const {target}=window.viewportGate;
     const output=target.querySelector('[data-ymcc-wallpaper-surface]'),node=output.querySelector('video');
     (videoOnly?node:output).remove();
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     return {released:node.paused&&!node.hasAttribute('src'),connected:output.isConnected,
      ready:target.hasAttribute('data-ymcc-wallpaper-ready'),native:getComputedStyle(target.querySelector('.native-images')).opacity,
      preparations:startup.logs.filter(l=>l.includes('video-preparing')).length};
    },videoOnly);
    viewportBatches.repeatedLoss=await repeatLoss(false);
    const repeated=viewportBatches.repeatedLoss;
    check(repeated.released&&!repeated.connected&&!repeated.ready&&repeated.native==='1'&&
     repeated.preparations===surfaceLoss.preparations,'repeated output removal releases playback and exposes native art: '+JSON.stringify(repeated));
    const offerBurst=()=>page.evaluate(async()=>{
     const {target}=window.viewportGate;
     const count=()=>startup.logs.filter(l=>l.includes('video-preparing')).length;
     const before=count();
     for(let i=0;i<8;++i){
      startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',
       enabled:true,foreground:true,stateRevision:2})});
      await new Promise(resolve=>requestAnimationFrame(resolve));
     }
     return {preparations:count()-before,videos:target.querySelectorAll('video').length,
      ready:target.hasAttribute('data-ymcc-wallpaper-ready')};
    });
    viewportBatches.afterBurst=await offerBurst();
    await batch([false]);
    await batch([true]);
    await page.waitForFunction(()=>window.viewportGate.target.querySelector('video')?.paused===false&&
      window.viewportGate.target.hasAttribute('data-ymcc-wallpaper-ready'),null,{timeout:4000});
    viewportBatches.unrelated=await page.evaluate(async()=>{
     const {target}=window.viewportGate;
     const output=target.querySelector('[data-ymcc-wallpaper-surface]'),node=output.querySelector('video');
     const contexts=()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length;
     const before=contexts();
     const foreign=document.createElement('video');
     for(let i=0;i<40;++i){output.appendChild(foreign);foreign.remove();await Promise.resolve();}
     return {same:output.querySelector('video')===node,playing:!node.paused,other:foreign.isConnected,
      extraContexts:contexts()-before,ready:target.hasAttribute('data-ymcc-wallpaper-ready')};
    });
    const unrelated=viewportBatches.unrelated;
    check(unrelated.same&&unrelated.playing&&!unrelated.other&&!unrelated.extraContexts&&unrelated.ready,
     'unrelated child removals cannot reclaim another video or interrupt the current decoder');
    viewportBatches.nodeLoss=await loseOutput(true);
    const {afterBurst,nodeLoss}=viewportBatches;
    check(nodeLoss.same&&nodeLoss.connected&&nodeLoss.playing&&nodeLoss.frames>0&&nodeLoss.ready&&
     nodeLoss.count===1&&!nodeLoss.extraContexts,'video-only loss must recover exact node: '+JSON.stringify({nodeLoss,afterBurst}));
    check(!afterBurst.preparations&&!afterBurst.videos&&!afterBurst.ready,
     'unchanged Ready cannot immediately undo the removal guard: '+JSON.stringify(afterBurst));
    check(await page.evaluate(before=>window.viewportGate.target.querySelectorAll('video').length===1&&
     startup.logs.filter(l=>l.includes('video-preparing')).length===before+1,repeated.preparations),
     'a fresh viewport restores exactly one player after an output removal burst');
    viewportBatches.secondNodeLoss=await repeatLoss(true);
    const second=viewportBatches.secondNodeLoss;
    check(second.released&&!second.ready&&second.native==='1',
     'repeated video removal releases the exact decoder and restores the native image: '+JSON.stringify(second));
    const afterNodeBurst=viewportBatches.afterNodeBurst=await offerBurst();
    check(!afterNodeBurst.preparations&&!afterNodeBurst.videos&&!afterNodeBurst.ready,
     'video-only removal guard also survives duplicate Ready messages');
    viewportBatches.newBackground=await page.evaluate(async()=>{
     const {target}=window.viewportGate;
     const next=document.createElement('div'),art=document.createElement('div');
     next.className='native-detail';art.className='native-images';next.appendChild(art);
     target.classList.remove('native-detail');target.parentElement.appendChild(next);
     window.viewportGate.next=next;
     const until=performance.now()+2500;
     while(performance.now()<until&&!(next.querySelector('video')?.paused===false&&next.hasAttribute('data-ymcc-wallpaper-ready')))
      await new Promise(resolve=>requestAnimationFrame(resolve));
     return {count:next.querySelectorAll('video').length,old:target.querySelectorAll('video').length,
      ready:next.hasAttribute('data-ymcc-wallpaper-ready'),playing:next.querySelector('video')?.paused===false};
    });
    const replacement=viewportBatches.newBackground;
    check(replacement.count===1&&!replacement.old&&replacement.ready&&replacement.playing,
     'the previous removal burst cannot suppress a replacement Steam background: '+JSON.stringify(replacement));
    viewportBatches.offAtLoss=await page.evaluate(async()=>{
     const {next}=window.viewportGate;
     const node=next.querySelector('video');
     const count=()=>startup.logs.filter(l=>l.includes('video-preparing')).length;
     const before=count();
     node.remove();
     startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',
       enabled:false,foreground:false,stateRevision:3})});
     await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     return {released:node.paused&&!node.hasAttribute('src'),ready:next.hasAttribute('data-ymcc-wallpaper-ready'),
      count:next.querySelectorAll('video').length,preparations:count()-before};
    });
    const off=viewportBatches.offAtLoss;
    check(off.released&&!off.ready&&!off.count&&!off.preparations,'synchronous OFF fences late removal delivery');
   }finally{await page.evaluate(()=>window.restoreViewportObserver());}
  }
  return {receipts,...(held?{held}:{}),...(viewportBatches?{viewportBatches}:{})};
 }
 await page.evaluate(lateTrustedFocus=>{
  const socket=startup.socket;socket.wallpaperEnabled=false;socket.nativeForeground=false;socket.stateRevision=2;
  socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:false,stateRevision:2})});
  window.fixtureFocused=false;Object.defineProperty(document,'hasFocus',{value:()=>window.fixtureFocused,configurable:true});
  if(lateTrustedFocus){
   Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
   document.dispatchEvent(new Event('visibilitychange'));
  }else window.dispatchEvent(new Event('blur'));
 },lateTrustedFocus);
 const blurred=await sample();
 check(!blurred.demands.includes('wallpaper')&&blurred.demands.includes('hud'),'sleep and blur withdraw wallpaper without retiring the shared socket');
 const setVisibility=visibility=>page.evaluate(visibility=>{
  Object.defineProperty(document,'visibilityState',{value:visibility,configurable:true});
  document.dispatchEvent(new Event('visibilitychange'));
 },visibility);
 await page.evaluate(()=>{startup.socket.holdReplies=true;});
 if(parkedFrozen)await page.evaluate(()=>document.dispatchEvent(new Event('freeze')));
 else if(!lateTrustedFocus)await setVisibility('hidden');
 if(traceBudget){
  await page.evaluate(()=>{
   const socket=startup.socket;
   const emit=value=>socket.emit('message',{data:JSON.stringify({runId:'startup-proof',...value})});
   for(let hintRevision=100;hintRevision<140;++hintRevision){
    emit({type:'wallpaper-foreground-hint',hintRevision});
    emit({type:'wallpaper-ready',enabled:false,stateRevision:2});
   }
  });
  const flooded=await sample();
  check(flooded.receipts.some(row=>row.stage.endsWith('trace-limit'))&&flooded.receipts.length<=32&&
   flooded.contexts.length===blurred.contexts.length&&flooded.video===0&&flooded.timers===0,'hidden hint storm reaches the trace cap without waking playback or starting timers');
 }
 if(lateBlur||parkedBlur){
  // The Window focus edge can precede the CEF document's focus state.
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
 }
 const firstRevision=revokedWhileFrozen?17:renewedHint?18:hintRevision;
 await emitHint(firstRevision);
 const hidden=await sample();
 check(hidden.contexts.length===blurred.contexts.length&&hidden.video===0&&hidden.timers===0&&
  (traceBudget||hidden.receipts.at(-1)?.veto===(parkedFrozen?'document-suspended':'document-hidden')&&hidden.receipts.at(-1)?.hintRevision===firstRevision),'hidden or frozen renderer parks a current or legacy hint without starting work');
 if(renewedHint){
  await emitHint(firstRevision);
  const covered=await sample();
  check(covered.contexts.length===hidden.contexts.length&&covered.receipts.length===hidden.receipts.length&&covered.timers===0&&covered.video===0,
   'a second hint while hidden does not start, postpone or duplicate recovery');
  await page.evaluate(()=>{
   window.fixtureFocused=true;
   Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
  });
  const settled=await sample();
  check(settled.contexts.length===hidden.contexts.length&&settled.timers===0&&settled.video===0,'focus values alone cannot start the parked route');
  await emitHint();
  const triggered=await sample();
  const deadlineSeq=await page.evaluate(()=>startup.client.wallpaperDeadline?.seq);
  check(triggered.contexts.length===hidden.contexts.length+1&&triggered.timers===1&&triggered.contexts.at(-1)?.contextSeq===deadlineSeq&&triggered.video===0&&
   triggered.receipts.some(row=>row.stage==='foreground-recovery-recheck'&&row.hintRevision===hintRevision&&row.veto===null),
   'renewed native hint requests current foreground without a DOM event, retaining only the response deadline: '+JSON.stringify({triggered,deadlineSeq}));
 }else if(parkedMenuOpen){
  await page.evaluate(()=>window.dispatchEvent(new Event('ymcc-decky-connection-check')));
  const stillHidden=await sample();
  check(stillHidden.contexts.length===hidden.contexts.length&&stillHidden.receipts.length===hidden.receipts.length&&
   stillHidden.timers===0&&stillHidden.video===0,'menu opening while hidden leaves the parked hint untouched');
  await page.evaluate(()=>{
   window.fixtureFocused=true;
   Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
  });
  const restored=await sample();
  check(restored.contexts.length===hidden.contexts.length&&restored.timers===0&&restored.video===0,
   'silently restored document waits for the menu event');
  await page.evaluate(()=>{
   for(let i=0;i<20;i++)window.dispatchEvent(new Event('ymcc-decky-connection-check'));
  });
  const triggered=await sample();
  check(triggered.contexts.length===hidden.contexts.length+1&&triggered.timers===1&&triggered.video===0&&
   triggered.receipts.filter(row=>row.stage==='foreground-recovery-recheck'&&row.hintRevision===hintRevision&&row.veto===null).length===1,
   'one parked hint requests fresh native proof and leaves only the existing response deadline');
 }else if(lateFreeze||persistedHide){
  await page.evaluate(persisted=>{if(persisted)window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));else document.dispatchEvent(new Event('freeze'));},persistedHide);
  await setVisibility('visible');
  const suspended=await sample();
  check(suspended.contexts.length===blurred.contexts.length&&suspended.video===0&&suspended.timers===0&&
   suspended.receipts.at(-1)?.veto==='document-suspended'&&suspended.receipts.at(-1)?.hintRevision===firstRevision,
   (persistedHide?'persisted pagehide':'late freeze')+' keeps the original hint parked without starting media: '+JSON.stringify(suspended.receipts));
  if(revokedWhileFrozen)await page.evaluate(()=>{
   startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:false,stateRevision:3})});
  });
  await page.evaluate(persisted=>{if(persisted)window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));else document.dispatchEvent(new Event('resume'));},persistedHide);
  if(revokedWhileFrozen){
   await page.evaluate(()=>{window.fixtureFocused=true;});
   await page.waitForTimeout(350); // The retained hint would settle at the first 250 ms step.
   const revoked=await sample();
   check(revoked.contexts.length===blurred.contexts.length&&revoked.video===0&&revoked.timers===0&&
    revoked.receipts.length===suspended.receipts.length,'authenticated OFF revokes the parked hint across resume');
   await page.evaluate(()=>{window.fixtureFocused=false;});
   await emitHint();
  }
 }else if(parkedBlur){
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  const parked=await sample();
  check(parked.contexts.length===blurred.contexts.length&&parked.video===0&&parked.timers===0,
   'late blur cannot start work while the hint is parked');
  if(parkedFrozen)await page.evaluate(()=>document.dispatchEvent(new Event('resume')));
  else await setVisibility('visible');
  // No second native hint, window focus, user input, or route change.
 }else if(variant==='hidden-notice'||traceBudget){
  // The only native notice arrived before CEF became visible.
  await page.evaluate(()=>{window.fixtureFocused=true;});
  await setVisibility('visible');
 }else{
  await setVisibility('visible');await emitHint();
 }
 const waiting=await sample();
 if(variant!=='hidden-notice'&&!traceBudget&&!renewedHint&&!parkedMenuOpen){
  check(waiting.contexts.length===blurred.contexts.length&&waiting.video===0&&
   waiting.receipts.at(-1)?.veto==='document-unfocused'&&waiting.receipts.at(-1)?.hintRevision===18,
   'native hint waits for CEF focus and reports the same revision: '+JSON.stringify(waiting.receipts));
  if(variant==='slow-focus'){
   await page.waitForFunction(()=>startup.logs.some(l=>l.includes('foreground-recovery-recheck')&&l.includes('"settled":true')),null,{timeout:1500});
   await page.evaluate(()=>{for(let n=0;n<20;n++)window.dispatchEvent(new Event('blur'));});
   const stillBlurred=await sample();
   check(stillBlurred.contexts.length===blurred.contexts.length&&stillBlurred.video===0,
    'repeated already-blurred events do not request playback while CEF remains unfocused');
  }
  if(lateBlur){
   await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
   const stillBlurred=await sample();
   check(stillBlurred.contexts.length===blurred.contexts.length&&stillBlurred.video===0,
    'the delayed blur cannot request playback while CEF remains unfocused');
  }
  if(variant==='late-menu-open'){
   await page.waitForFunction(()=>startup.logs.filter(l=>l.includes('foreground-recovery-recheck')&&l.includes('document-unfocused')).length===4,null,{timeout:3500});
   const expired=await sample();
   await page.evaluate(()=>{for(let i=0;i<20;i++)window.dispatchEvent(new Event('ymcc-decky-connection-check'));});
   const refused=await sample();
   check(refused.contexts.length===expired.contexts.length&&refused.receipts.length===expired.receipts.length&&!refused.video,
    'menu observations cannot rearm the exhausted hint or bypass missing document focus');
   await page.evaluate(()=>{
    window.fixtureFocused=true;
    for(let i=0;i<20;i++)window.dispatchEvent(new Event('ymcc-decky-connection-check'));
   });
  }else if(lateTrustedFocus){
   await page.waitForFunction(()=>startup.timers.size===0&&startup.logs.filter(l=>l.includes('foreground-recovery-recheck')&&l.includes('document-unfocused')).length===4,null,{timeout:3500});
   const expired=await sample();
   check(expired.contexts.length===blurred.contexts.length&&!expired.video&&expired.timers===0,'expired focus settlement leaves no background polling');
   const edges=await page.evaluate(()=>{
    const events=[];const focus=e=>events.push({type:e.type,trusted:e.isTrusted});
    const button=document.querySelector('.native-detail button');
    window.fixtureFocused=true;
    window.addEventListener('focus',focus);button.addEventListener('focusin',focus);
    try{button.focus();return events;}finally{window.removeEventListener('focus',focus);button.removeEventListener('focusin',focus);}
   });
   check(edges.length===1&&edges[0].type==='focusin'&&edges[0].trusted,'Chromium delivered only a trusted element focusin');
   const triggered=await sample();
   check(triggered.receipts.some(row=>row.stage==='foreground-recovery-context'&&row.hintRevision===hintRevision&&row.sent),
    'late trusted focus keeps the original hint correlated to the visible request');
  }else{
   if(olderProbe)await startProbe();
   await page.evaluate(()=>{window.fixtureFocused=true;}); // No focus, remount, or input event.
  }
 }
 await page.waitForFunction(count=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length>count,
  blurred.contexts.length,{timeout:2000}).catch(async error=>{
  if(!lateBlur)throw error;
  const state=await sample();
  throw new Error('Delayed blur did not settle the foreground hint: '+JSON.stringify({contexts:state.contexts.length,receipts:state.receipts}),{cause:error});
 });
 const asked=await sample(),request=asked.contexts.at(-1);
 check(asked.contexts.length===blurred.contexts.length+1&&request?.appId==='3171764784'&&
  request.visible&&request.requestReady,'focus settlement requests the same card and fresh Ready after sleep OFF');
 check(asked.video===0,'the hint cannot grant playback while waiting for host proof');
 let concurrentProof;
 if(contextReissued){
  await startProbe();
  concurrentProof=await answerProbe();
  const stillWaiting=await sample();
  check(concurrentProof.result.pid===4242&&concurrentProof.afterContext&&stillWaiting.timers===1&&
   stillWaiting.contexts.length===asked.contexts.length&&stillWaiting.video===0&&videoStages(stillWaiting).length===0,
   'a successful Decky probe proves the shared link but does not grant wallpaper playback or settle its request');
 }
 if(olderProbe){
  const probe=await answerProbe();
  const pending=await sample();
  check(probe.result.pid===4242&&!probe.afterContext&&pending.timers===1&&!pending.video&&pending.contexts.length===asked.contexts.length,
   'a successful probe issued before the current context does not settle its wallpaper deadline');
  await page.evaluate(()=>{
   const socket=startup.socket,close=socket.close.bind(socket);
   socket.close=(code,...args)=>{socket.fixtureCloseCode=code;close(code,...args);};
  });
  await page.waitForFunction(()=>startup.socketHistory[0].closed,null,{timeout:12000});
  const ended=await page.evaluate(()=>({code:startup.socketHistory[0].fixtureCloseCode,
   contexts:startup.socketHistory[0].sent.filter(m=>m.command==='wallpaper.context'),
   connected:startup.client.snapshot().connected,video:document.querySelectorAll('[data-ymcc-wallpaper-surface] video').length}));
  check(ended.code===4002&&!ended.connected&&!ended.video&&ended.contexts.length===asked.contexts.length,
   'stale proof preserves the original 4002 recovery and never resubmits or plays the wallpaper');
  return {asked,probe,ended};
 }
 if(persistedHide){
  await page.evaluate(()=>document.dispatchEvent(new Event('resume')));
  const companion=await sample();
  check(companion.contexts.length===asked.contexts.length&&companion.timers===asked.timers&&companion.video===0,
   'the companion resume neither supersedes the in-flight context nor grants playback');
 }
 const answer=(foreground,result='normal')=>page.evaluate(({foreground,result,repeatVideo,rangeUrls,rangeTarget,rangeDuration,originalStartSec})=>{
  const socket=startup.socket,{contextSeq,appId}=socket.sent.filter(m=>m.command==='wallpaper.context').at(-1);
  const send=value=>socket.emit('message',{data:JSON.stringify({runId:'startup-proof',stateOwner:'wake-host',stateRevision:foreground?4:3,enabled:true,contextSeq,foreground,...value})});
  if(result==='normal'||result==='derivative')send({type:'wallpaper-ready'});
  const entry={assetId:'wake-fixture',revision:'1',bindingRevision:1,kind:'video',url:'http://127.0.0.1:13140/asset/wake-fixture.mp4?token='+'a'.repeat(64)};
  if(result==='derivative')Object.assign(entry,{assetId:'wake-derivative',url:entry.url.replace('wake-fixture.mp4','wake-derivative.mp4'),reducedPlayback:true,recoverOriginal:true});
  if(rangeUrls&&foreground){
   entry.url=result==='derivative'?rangeUrls.derivative:rangeUrls.original;
   entry.playback={start:8,end:38,fit:'cover'};
   const startSec=result==='derivative'?rangeTarget:originalStartSec;
   Math.random=()=>((startSec-8)/(rangeDuration-1-8));
  }
   if(result==='invalid')entry.url='not-a-wallpaper-url';
   const packet={type:'wallpaper',appId,...(result==='shortcut-empty'?{status:'shortcut-target-missing',entry:null}:foreground?{entry}:{status:'steam-not-foreground',entry:null}),
    ...(result==='original'||result==='old-original'?{fallbackFromAssetId:'wake-derivative'}:{}),...(result==='old-original'?{contextSeq:contextSeq-1}:{})};
   send(packet);if(result==='normal'&&repeatVideo&&foreground)send(packet);
  },{foreground,result,repeatVideo:contextReissued,rangeUrls:rangeMedia?.urls,rangeTarget:rangeMedia?.targetSec,rangeDuration:rangeMedia?.durationSec,originalStartSec:rangeMedia?.originalStartSec});
 let denied,isolatedRetry,shortcutEmpty;
 if(!isolatedTimeout){
  await answer(false);
  denied=await sample();
  check(denied.video===0&&(!renewedHint||denied.timers===0)&&(traceBudget||denied.receipts.at(-1)?.status==='steam-not-foreground'),'denied fresh proof cannot play');
 }
 if(variant==='shortcut-empty'){
  await answer(true,'shortcut-empty');
  shortcutEmpty=await sample();
  const receipt=shortcutEmpty.receipts.at(-1);
  check(receipt?.stage==='foreground-recovery-frame-empty'&&receipt.status==='shortcut-target-missing'&&
   receipt.seq===request.contextSeq&&receipt.hintRevision===hintRevision,'shortcut absence survives the client and keeps the request correlation');
  check(shortcutEmpty.video===0&&shortcutEmpty.timers===0&&shortcutEmpty.contexts.length===asked.contexts.length&&
   await page.evaluate(()=>startup.socketHistory.length===1&&!startup.socket.closed),'empty reply settles without decoding, retrying or replacing the shared socket');
 }
 let playbackRequest=request;
 if(isolatedTimeout){
  await startProbe();
  const probe=await answerProbe();
  if(reorderedProbe)check(probe.displayRevision===2&&probe.result.revision===1,
   'late correlated probe proves the same native target without rolling back a newer snapshot');
  const pending=await sample();
  check(probe.result.pid===4242&&probe.afterContext&&pending.contexts.length===asked.contexts.length&&pending.timers===1&&!pending.video,
   'current-socket native proof neither admits playback nor retries ahead of the original deadline');
  if(withdrawnTimeout){
   await page.evaluate(()=>{window.fixtureFocused=false;window.dispatchEvent(new Event('blur'));});
   const withdrawn=await sample(),last=withdrawn.contexts.at(-1);
   check(withdrawn.contexts.length===asked.contexts.length+1&&last.visible===false&&last.contextSeq>request.contextSeq&&
    withdrawn.timers===0&&withdrawn.video===0,'leaving the page withdraws the current context and cancels its deadline');
   await answer(true,'old-original');
   // Observe beyond the real ten-second deadline, without advancing a fixture clock.
   await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,10250)));
   const settled=await sample();
   const connection=await page.evaluate(()=>({sockets:startup.sockets,closed:startup.socketHistory[0].closed,connected:startup.client.snapshot().connected}));
   check(settled.contexts.length===withdrawn.contexts.length&&settled.timers===0&&settled.video===0&&
    connection.sockets===1&&!connection.closed&&connection.connected,'late response and retired deadline cannot play, resend or disconnect the shared socket');
   return {asked,probe,withdrawn,settled,connection};
  }
  if(supersededTimeout){
   await page.evaluate(()=>startup.mount('570'));
   await page.waitForFunction(()=>startup.socket.sent.some(m=>m.command==='wallpaper.context'&&m.visible&&m.appId==='570'),null,{timeout:2000});
   const replacement=(await sample()).contexts.at(-1);
   const stillPending=await page.evaluate(({appId,contextSeq})=>{
    const {socket,client}=startup,runId='startup-proof';
    const send=value=>socket.emit('message',{data:JSON.stringify({runId,stateOwner:'wake-host',stateRevision:3,enabled:true,foreground:true,appId,contextSeq,...value})});
    send({type:'wallpaper-ready'});
    send({type:'wallpaper',entry:{assetId:'old-card',revision:'1',bindingRevision:1,kind:'video',url:'http://127.0.0.1:13140/asset/wake-fixture.mp4?token='+'a'.repeat(64)}});
    return client.wallpaperDeadline?.seq;
   },request);
   check(replacement.contextSeq>request.contextSeq&&stillPending===replacement.contextSeq&&!(await sample()).video,
    'late Ready and video from the old card cannot play or settle the replacement deadline');
   await answer(true);
   await page.waitForFunction(()=>window.fixtureFrameCallbacks.some(row=>row.isConnected&&row.presentedFrames>0),null,{timeout:4000});
   const playing=await sample();
   await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,10250)));
   const settled=await sample();
   const connection=await page.evaluate(()=>({sockets:startup.sockets,closed:startup.socketHistory[0].closed,connected:startup.client.snapshot().connected}));
   check(playing.video===1&&settled.video===1&&settled.contexts.length===playing.contexts.length&&settled.timers===0&&
    connection.sockets===1&&!connection.closed&&connection.connected,'replacement decoded on the original socket and remained playing after the old deadline');
   return {asked,probe,replacement,playing,settled,connection};
  }
  await page.waitForFunction(count=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length>count||startup.socketHistory[0].closed,
   asked.contexts.length,{timeout:12000});
  const retry=await sample();playbackRequest=retry.contexts.at(-1);
  isolatedRetry=await page.evaluate(()=>({sockets:startup.sockets,closed:startup.socketHistory[0].closed,
   pendingSeq:startup.client.wallpaperDeadline?.seq,probes:startup.socket.sent.filter(m=>m.command==='snapshot'&&m.probeId).length}));
  check(retry.contexts.length===asked.contexts.length+1&&playbackRequest.visible&&playbackRequest.requestReady&&
   playbackRequest.appId===request.appId&&playbackRequest.contextSeq>request.contextSeq&&retry.timers===1&&!retry.video&&
   isolatedRetry.sockets===1&&!isolatedRetry.closed&&isolatedRetry.pendingSeq===playbackRequest.contextSeq&&isolatedRetry.probes===1,
   'isolated expiry resubmits the current visible card exactly once on the same socket, without a new probe or playback admission');
  await answer(true,'old-original');
  const stale=await sample();
  check(!stale.video&&stale.timers===1&&stale.contexts.length===retry.contexts.length,'the late original reply cannot admit playback or cancel the retry deadline');
 }
 if(contextReissued){
  // The live host can ask for the current context while foreground proof settles.
  await page.evaluate(()=>startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',stateOwner:'wake-host',stateRevision:3,enabled:true,foreground:false,requestContext:true})}));
  const retry=await sample();playbackRequest=retry.contexts.at(-1);
  check(retry.contexts.length===asked.contexts.length+1&&playbackRequest.visible&&playbackRequest.appId===request.appId&&playbackRequest.contextSeq>request.contextSeq,'host reissues the same card on a new context');
  await answer(true,'old-original');
  check((await sample()).video===0,'the obsolete context cannot start playback');
  await answer(false);
  await answer(true,'invalid');
  const rejected=await sample();
  check(rejected.video===0&&videoStages(rejected).length===0,'denied, obsolete and invalid video replies cannot claim acceptance or reveal');
 }
 let fallback,rangeRecovery;
 if(fallbackReceipt){
  const outcomes=()=>page.evaluate(()=>startup.logs.filter(l=>l.includes('video-fallback-')).map(l=>JSON.parse(l.slice(l.indexOf('{')))));
  await answer(true,'derivative');
  await page.waitForFunction(()=>startup.socket.sent.some(m=>m.command==='wallpaper.status'),null,{timeout:3000}).catch(async cause=>{
   if(!rangeMedia)throw cause;
   const state=await page.evaluate(()=>({logs:startup.logs.slice(-15),video:[...document.querySelectorAll('video')].map(node=>({readyState:node.readyState,seeking:node.seeking,position:node.currentTime}))}));
   throw Error(JSON.stringify({state,ranges:rangeMedia.receipts,networkFailures}),{cause});
  });
  const statuses=await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.status'));
  check(statuses.length===1&&statuses[0].status==='playback-interrupted'&&statuses[0].contextSeq===request.contextSeq&&statuses[0].assetId==='wake-derivative','failed derivative sends one exact temporary report');
  if(rangeMedia){
   rangeRecovery=await page.evaluate(()=>startup.logs.filter(l=>l.includes('derivative-startup-timeout')).map(l=>JSON.parse(l.slice(l.indexOf('{')))).at(-1));
   check(rangeRecovery?.seq===request.contextSeq&&rangeRecovery.metadataMs!==null&&rangeRecovery.seekedMs===null&&
    rangeRecovery.startupMediaState?.seeking===true&&rangeRecovery.startupMediaState?.bufferedAtTarget===false&&
    Math.abs(rangeRecovery.seekTargetS-rangeMedia.targetSec)<.1,'the current decoder actually stalls after metadata at the requested deep seek: '+JSON.stringify({rangeRecovery,ranges:rangeMedia.receipts,networkFailures}));
   check(rangeMedia.receipts.some(row=>row.role==='derivative'&&row.from===row.heldAt&&row.offeredBytes===0),
    'the deep HTTP range was held without target bytes, not failed with a media error');
  }else{
   // Accept the first socket send but drop the handoff before YMCC can act.
   await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.status').length===2,null,{timeout:4500});
   const attempts=await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.status'));
   check(JSON.stringify(attempts[0])===JSON.stringify(attempts[1]),'the still-visible card retries the exact handoff without a new selection');
  }
  await answer(true,'old-original');
  check((await outcomes()).length===0,'stale original offer cannot attribute a fallback');
  await answer(true,'original');
  await page.waitForFunction(()=>window.fixtureFrameCallbacks.some(row=>row.isConnected&&row.presentedFrames>0),null,{timeout:4000});
  if(rangeMedia)check(rangeMedia.receipts.filter(row=>row.role==='derivative').every(row=>row.closed)&&
   rangeMedia.receipts.some(row=>row.role==='original'&&row.offeredBytes>0),
   'the old HTTP range closes and the original supplies real bytes before recovery completes');
  fallback=await outcomes();
  check(fallback.length===2&&fallback[0].stage==='video-fallback-original'&&fallback[1].stage==='video-fallback-first-frame'&&
   fallback.every(row=>row.seq===request.contextSeq&&row.appId===request.appId)&&fallback[1].presentedFrames>0&&fallback[1].sinceRequestMs>=fallback[0].sinceRequestMs,
   'original offer and actual compositor receipt correlate to one current fallback');
  await answer(true,'original');
  check((await outcomes()).length===2,'duplicate original offer cannot repeat diagnostics');
 }else await answer(true);
 if(routeLeft||selectionReplaced){
  await page.waitForFunction(()=>window.fixtureContinueFirstFrame,null,{timeout:4000});
  const pending=await sample();
  check(pending.video===1&&videoStages(pending).at(-1)?.stage==='foreground-recovery-video-revealed'&&
   !pending.receipts.some(row=>row.stage==='foreground-recovery-first-frame'),'video is revealed but the compositor receipt is pending');
  if(routeLeft)await page.evaluate(()=>{window.fixtureFocused=false;window.dispatchEvent(new Event('blur'));});
  else await page.evaluate(()=>startup.mount('570'));
  await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] video'));
  if(selectionReplaced)await page.waitForFunction(()=>startup.socket.sent.some(m=>m.command==='wallpaper.context'&&m.visible&&m.appId==='570'));
  await page.evaluate(()=>window.fixtureContinueFirstFrame());
  const released=await sample();
  const last=released.contexts.at(-1);
  const deadline=selectionReplaced?await page.evaluate(()=>{
   const waiting=startup.client.wallpaperDeadline;
   return waiting&&{seq:waiting.seq,appId:waiting.appId,ownsTimer:startup.timers.has(waiting.timer)};
  }):null;
  check(released.video===0&&(routeLeft
   ?released.timers===0&&released.contexts.length===asked.contexts.length+1&&last?.visible===false
   :released.timers===1&&last?.visible===true&&last.appId==='570'&&last.contextSeq>request.contextSeq&&
    deadline?.seq===last.contextSeq&&deadline.appId===last.appId&&deadline.ownsTimer),
   'route transition retires the old decoder and timer; only an unanswered new context owns a deadline: '+JSON.stringify({video:released.video,timers:released.timers,deadline,contexts:released.contexts.slice(asked.contexts.length),receipts:released.receipts.slice(-5)}));
  const ended=released.receipts.filter(row=>row.stage==='foreground-recovery-ended');
  check(ended.length===1&&ended[0].reason===(routeLeft?'route-inactive':'selection-replaced')&&ended[0].seq===request.contextSeq&&ended[0].hintRevision===hintRevision&&
   !released.receipts.some(row=>row.stage==='foreground-recovery-first-frame'),
   'abandoned request logs its original sequence once; late composition is ignored: '+JSON.stringify(released.receipts));
  let replacement;
  if(selectionReplaced){
   await answer(true);
   await page.waitForFunction(()=>window.fixtureFrameCallbacks[1]?.presentedFrames>0,null,{timeout:4000});
   replacement=await sample();
   check(replacement.video===1&&replacement.timers===0&&replacement.contexts.length===released.contexts.length&&
    !replacement.receipts.some(row=>row.stage==='foreground-recovery-first-frame')&&await page.evaluate(()=>startup.sockets)===1,
    'replacement decodes on the original socket without claiming the old recovery');
  }
  return {blurred,hidden,waiting,asked,denied,pending,released,...(replacement?{replacement,deadline}:{})};
 }
 let compositionHandoff;
 if(compositionReissued){
  await page.waitForFunction(()=>window.fixtureContinueFirstFrame,null,{timeout:4000});
  const first=await page.evaluate(()=>{
   const socket=startup.socket;
   socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',stateOwner:'wake-host',stateRevision:4,enabled:true,foreground:true,requestContext:true})});
   return {pending:window.fixtureFrameCallbacks.length,element:window.fixtureHeldVideo?.isConnected};
  });
  const requested=await sample();playbackRequest=requested.contexts.at(-1);
  check(first.pending===1&&first.element&&requested.contexts.length===asked.contexts.length+1&&playbackRequest.contextSeq>request.contextSeq&&playbackRequest.appId===request.appId&&playbackRequest.visible,'ready reissues the same retained decoder selection');
  await answer(true);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const handoff=await page.evaluate(()=>{
   const node=document.querySelector('[data-ymcc-wallpaper-surface] video');
   window.fixtureContinueFirstFrame();
   return {sameVideo:node===window.fixtureHeldVideo,requests:window.fixtureFrameCallbacks.length,firstFrameClaimed:startup.logs.some(l=>l.includes('foreground-recovery-first-frame'))};
  });
  check(handoff.sameVideo&&handoff.requests===2&&!handoff.firstFrameClaimed,'old compositor callback is rejected and renews exactly one observation on the same decoder');
  await page.waitForFunction(()=>window.fixtureFrameCallbacks[1]?.presentedFrames>0,null,{timeout:3000});
  compositionHandoff=await page.evaluate(()=>({frames:window.fixtureFrameCallbacks,videoMatches:document.querySelector('[data-ymcc-wallpaper-surface] video')===window.fixtureHeldVideo}));
  check(compositionHandoff.videoMatches&&compositionHandoff.frames.length===2&&compositionHandoff.frames[1].presentationTime>=compositionHandoff.frames[1].registeredAt-.001,'a fresh real frame is submitted after the current observation starts');
 }
 await page.waitForFunction(budget=>budget?window.fixtureFrameCallbacks.some(row=>row.isConnected&&row.presentedFrames>0):startup.logs.some(l=>l.includes('foreground-recovery-first-frame')),traceBudget,{timeout:4000}).catch(async error=>{
  const details=await page.evaluate(()=>({logs:startup.logs.slice(-30),packets:startup.socket.sent.slice(-8),composition:window.fixtureFrameCallbacks,media:[...document.querySelectorAll('video')].map(v=>({state:v.readyState,error:v.error?.code,time:v.currentTime,width:v.videoWidth,paused:v.paused}))}));
  throw new Error(JSON.stringify(details),{cause:error});
 });
 const restored=await sample();
 check(restored.video===1&&restored.contexts.length===asked.contexts.length+(contextReissued||compositionReissued||isolatedTimeout?1:0)&&restored.timers===0,'both foreground gates produce one decoder with no extra request');
 if(isolatedTimeout){
  isolatedRetry.frame=await page.evaluate(()=>window.fixtureFrameCallbacks.find(row=>row.isConnected&&row.presentedFrames>0));
  check(Number.isFinite(isolatedRetry.frame?.presentationTime)&&Number.isFinite(isolatedRetry.frame?.mediaTime),
   'the admitted retry produced a decoded frame on the current video element');
 }
 const renewedFrame=renewedHint?await page.evaluate(()=>window.fixtureFrameCallbacks.find(row=>row.isConnected&&row.presentedFrames>0)):null;
 if(renewedHint)check(Number.isFinite(renewedFrame?.presentationTime)&&Number.isFinite(renewedFrame?.mediaTime),'a current video element submitted a decoded frame');
 let repeatedReturn;
 if(persistedHide){
  const played=await page.evaluate(()=>{
   const node=document.querySelector('[data-ymcc-wallpaper-surface] video');
   window.fixtureRestoredVideo=node;
   const before=node?.currentTime;
   document.dispatchEvent(new Event('resume'));
   window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
   return before;
  });
  const after=await sample();
  check(after.contexts.length===restored.contexts.length&&after.video===1&&after.timers===0,'duplicate return cannot issue a new request or drop the admitted video');
  await page.waitForFunction(before=>{
   const node=document.querySelector('[data-ymcc-wallpaper-surface] video');
   return node&&node===window.fixtureRestoredVideo&&!node.paused&&node.currentTime>before;
  },played,{timeout:2000});
  repeatedReturn=await page.evaluate(before=>{
   const node=document.querySelector('[data-ymcc-wallpaper-surface] video');
   return {sameVideo:node===window.fixtureRestoredVideo,before,after:node?.currentTime,paused:node?.paused};
  },played);
  check(repeatedReturn.sameVideo&&repeatedReturn.after>repeatedReturn.before&&!repeatedReturn.paused,'the same decoder keeps playing across both return events');
 }
 const wakeStages=compositionReissued||isolatedTimeout?['foreground-recovery-context','foreground-recovery-first-frame']:['foreground-recovery-context','foreground-recovery-frame-empty','foreground-recovery-first-frame'];
 const correlated=wakeStages.map(stage=>restored.receipts.find(row=>row.stage===stage&&row.seq===playbackRequest.contextSeq));
 if(contextReissued||parkedMenuOpen){
  const stages=videoStages(restored);
  if(contextReissued)fs.writeFileSync(contextReceiptPath,JSON.stringify({hintRevision,initialSeq:request.contextSeq,finalSeq:playbackRequest.contextSeq,concurrentProof,correlated,videoStages:stages,receipts:restored.receipts},null,2),{flag:'wx'});
  check(stages.map(row=>row.stage).join(',')==='foreground-recovery-video-accepted,foreground-recovery-video-preparing,foreground-recovery-video-revealed'&&
   stages.every(row=>row.seq===playbackRequest.contextSeq&&row.hintRevision===hintRevision)&&
   stages[0].sinceHintMs<=stages[1].sinceHintMs&&stages[1].sinceHintMs<=stages[2].sinceHintMs&&stages[2].sinceHintMs<=correlated.at(-1)?.sinceHintMs&&
   restored.receipts.indexOf(stages[2])<restored.receipts.indexOf(correlated.at(-1)),
   'the current hint records one acceptance, one source preparation and one reveal before compositor submission');
 }
 check(correlated.every(row=>row&&row.hintRevision===hintRevision&&
  (hintRevision!==undefined||!Object.hasOwn(row,'hintRevision')))&&correlated[0].sent===true,
  'context, veto and first frame carry the same diagnostic hint revision without inventing one for legacy messages');
 if(compositionHandoff){
  const submissions=restored.receipts.filter(row=>row.stage==='foreground-recovery-first-frame');
  check(submissions.length===1&&submissions[0].seq===playbackRequest.contextSeq,'only the newest sequence receives a recovery frame receipt');
  fs.writeFileSync(contextReceiptPath,JSON.stringify({hintRevision,initialSeq:request.contextSeq,finalSeq:playbackRequest.contextSeq,correlated,compositionHandoff},null,2),{flag:'wx'});
 }
 await page.evaluate(()=>{window.fixtureFocused=false;window.dispatchEvent(new Event('blur'));});
 await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] video'));
 const released=await sample();
 check(released.video===0&&released.contexts.at(-1)?.visible===false&&released.timers===0,'next blur tears down the decoder and leaves no mirror timer');
 let rangeAtFrame;
 if(rangeMedia){
  check(await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.status').length)===1,
   'the active range fallback succeeded without a repeated command');
  const frame=await page.evaluate(()=>window.fixtureFrameCallbacks.find(row=>row.isConnected&&row.presentedFrames>0));
  check(Number.isFinite(frame?.presentationTime)&&Math.abs(frame.mediaTime-rangeMedia.originalStartSec)<.3,
   'composition reports the requested original start, not an earlier metadata frame: '+JSON.stringify(frame));
  const after=await rendererClockBounds(page);
  rangeAtFrame={cacheControl:rangeMedia.cacheControl,...rangeTotalsAtFrame(rangeMedia.receipts,frame,rangeClockBefore,after)};
  check(!rangeMedia.timingOverflow()&&rangeAtFrame.totals.original?.before.requests>0&&rangeAtFrame.totals.original.before.offeredBytes>0,
   'the bounded Range trace places original input before the first presented frame');
 }
 let later;
 if(traceBudget){
  await setVisibility('hidden');
  await page.evaluate(()=>{
   const now=performance.now.bind(performance);
   Object.defineProperty(performance,'now',{configurable:true,value:()=>now()+301000});
  });
  await emitHint(201);
  later=await sample();
  const resumedProbe=later.receipts.at(-1);
  check(resumedProbe?.hintRevision===201&&resumedProbe.veto==='document-hidden'&&resumedProbe.ordinal===1&&
   later.contexts.length===released.contexts.length&&later.video===0&&later.timers===0,'a later hint renews bounded diagnostic capacity without starting work');
 }
 return {blurred,hidden,waiting,asked,denied,restored,released,...(later?{later}:{}),...(fallback?{fallback}:{}),...(shortcutEmpty?{shortcutEmpty}:{}),
  ...(isolatedRetry?{isolatedRetry,initialSeq:request.contextSeq,finalSeq:playbackRequest.contextSeq,correlated}:{}),
  ...(renewedHint?{renewedFrame}:{}),...(repeatedReturn?{repeatedReturn}:{}),
  ...(rangeMedia?{rangeRecovery,rangeAtFrame,ranges:rangeMedia.receipts}:{})};
}
