import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const root=path.resolve(import.meta.dirname,'..'),out=process.argv[2],churn=process.argv.includes('--churn'),activation=process.argv.includes('--activation'),backgroundBefore=process.argv.includes('--background-before'),remountBefore=process.argv.includes('--remount-before'),powerProbe=process.argv.includes('--power'),hostChain=process.argv.includes('--host-chain'),staticFallback=process.argv.includes('--static-fallback'),nativeForeground=process.argv.includes('--native-foreground'),backgroundIdle=process.argv.includes('--background-idle'),stallRecovery=process.argv.includes('--stall-recovery'),before=process.argv.includes('--before'),wakeBefore=process.argv.includes('--wake-before');if(!out)throw Error('evidence directory required');fs.mkdirSync(out,{recursive:true});const {build}=createRequire(root+'/package.json')('esbuild'),{chromium}=createRequire(process.env.YMCC_TEST_DEPENDENCIES?path.join(process.env.YMCC_TEST_DEPENDENCIES,'package.json'):'C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/package.json')('playwright');
const knownFlags=new Set(['--4k','--churn','--activation','--background-before','--remount-before','--power','--host-chain','--before','--wake-before','--offline-wan','--static-fallback','--native-foreground','--background-idle','--stall-recovery','--composition','--terminal-revalidation','--owner-wake-handoff','--shortcut-identity','--shortcut-no-local-art']);for(const flag of process.argv.slice(3))if(!knownFlags.has(flag))throw Error('Unknown visibility fixture flag: '+flag);
const shortcutIdentity=process.argv.includes('--shortcut-identity');
const shortcutWithoutArt=process.argv.includes('--shortcut-no-local-art');
const ffPlayback=process.env.YMCC_WALLPAPER_FIXTURE_FF_PLAYBACK==='1';
if(ffPlayback&&(!hostChain||!process.argv.includes('--offline-wan')||process.argv.slice(3).some(flag=>!['--host-chain','--offline-wan'].includes(flag))))throw Error('FF playback requires isolated host-chain mode');
if(shortcutWithoutArt&&!shortcutIdentity)throw Error('--shortcut-no-local-art requires --shortcut-identity');
if(shortcutIdentity&&(!hostChain||process.argv.slice(3).some(flag=>!['--shortcut-identity','--shortcut-no-local-art','--host-chain','--offline-wan'].includes(flag))))throw Error('--shortcut-identity requires --host-chain and excludes other scenes');
const ownerWakeHandoff=process.argv.includes('--owner-wake-handoff');
if(ownerWakeHandoff&&(!hostChain||!activation||process.argv.slice(3).some(flag=>!['--owner-wake-handoff','--host-chain','--activation','--offline-wan'].includes(flag))))throw Error('--owner-wake-handoff requires --host-chain --activation and excludes other scenes');
const observeComposition=process.argv.includes('--composition');
if(observeComposition&&(!hostChain||!nativeForeground))throw Error('--composition requires --host-chain --native-foreground');
if(backgroundIdle&&(!hostChain||process.argv.slice(3).some(flag=>!['--background-idle','--host-chain','--offline-wan','--4k'].includes(flag))))throw Error('--background-idle requires --host-chain and excludes other scene selectors');
const terminalRevalidation=process.argv.includes('--terminal-revalidation');
if(terminalRevalidation&&!stallRecovery)throw Error('--terminal-revalidation requires --stall-recovery');
if(stallRecovery&&(!hostChain||process.argv.slice(3).some(flag=>!['--stall-recovery','--host-chain','--offline-wan','--terminal-revalidation'].includes(flag))))throw Error('--stall-recovery requires --host-chain and excludes other scene selectors');
const bundled=await build({metafile:backgroundIdle,...(hostChain?{stdin:{contents:"export {installSteamWallpaper} from './decky-plugin/src/steamWallpaper';export {startSteamWallpaperHost} from './src/bridge/steamWallpaperHost';",resolveDir:root,loader:'ts'}}:{entryPoints:[root+'/decky-plugin/src/steamWallpaper.tsx']}),bundle:true,platform:'browser',format:'iife',globalName:'YMCCWallpaper',outfile:out+((backgroundBefore||remountBefore)?'/visibility-before-plugin.js':'/visibility-plugin.js'),plugins:(before||wakeBefore||backgroundBefore||remountBefore)?[{name:'before',setup(api){api.onLoad({filter:(backgroundBefore||remountBefore)?/decky-plugin[\\/]src[\\/](steamWallpaper\.tsx|wallpaperPlayers\.ts)$/:/decky-plugin[\\/]src[\\/]steamWallpaper\.tsx$/},args=>({contents:fs.readFileSync((backgroundBefore||remountBefore)?path.join(out,'before',path.relative(root,args.path)):out+'/before/decky-plugin/src/steamWallpaper.tsx','utf8'),loader:args.path.endsWith('.tsx')?'tsx':'ts'}));}}]:[]});
const sourceInputs=()=>Object.keys(bundled.metafile?.inputs||{}).filter(file=>file!=='<stdin>').map(file=>({file,sha256:createHash('sha256').update(fs.readFileSync(path.resolve(root,file))).digest('hex')}));
const data=process.env.YMCC_WALLPAPER_FIXTURE_DATA_ROOT||'D:/YeMan/CustomSteamLibrary/data',mediaKey=process.env.YMCC_WALLPAPER_FIXTURE_MEDIA_KEY||'steam-1091500';if(!/^steam-[1-9][0-9]*$/.test(mediaKey))throw Error('fixture media key invalid');const mediaDocument=fs.readFileSync(data+'/config/game-media.json'),j=JSON.parse(mediaDocument),asset=j.entries[mediaKey]?.assets?.dynamic;if(!asset)throw Error('fixture dynamic asset missing');const file=path.join(data,'artwork/video',asset.id+'.'+asset.extension),size=fs.statSync(file).size;const {createHash}=await import('node:crypto');const mediaFixture={key:mediaKey,assetId:asset.id,bytes:size,sha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),indexSha256:createHash('sha256').update(mediaDocument).digest('hex'),routingScope:'original synthetic route identity preserved; selected real cached media supplied independently'};fs.writeFileSync(out+'/media-fixture.json',JSON.stringify(mediaFixture,null,2));
const mediaRequests=[];const staticPending=new Map();let staticRequests=0;let assetRequests=0,servedBytes=0;const requestsByPath=new Map();const server=http.createServer((req,res)=>{
 if(shortcutIdentity&&req.url.startsWith('/asset/0123456789abcdef0123456789abcdef.png?')){
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH1sAAAAASUVORK5CYII=','base64');
  res.writeHead(200,{'Content-Type':'image/png','Content-Length':image.length}).end(image);return;
 }
 if(staticFallback&&req.url.startsWith('/asset/fixture-static-')){staticRequests++;staticPending.set(new URL(req.url,'http://fixture').pathname,res);return;}if(req.url==='/'){res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><style>html,body{margin:0;background:#18202d}.native-home{position:absolute;inset:0}.native-images{position:absolute;inset:0}button{position:relative;z-index:2}</style><div id="root"></div>');return;}assetRequests++;if(backgroundIdle)mediaRequests.push({at:performance.now(),path:req.url.split('?')[0],range:req.headers.range||null});requestsByPath.set(req.url,(requestsByPath.get(req.url)||0)+1);const range=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range||'');const a=range?Number(range[1]):0,b=range?.[2]?Math.min(size-1,Number(range[2])):size-1;if(a>b||a>=size){res.writeHead(416).end();return;}res.writeHead(range?206:200,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':b-a+1,...(range?{'Content-Range':`bytes ${a}-${b}/${size}`}:{})});const stream=fs.createReadStream(file,{start:a,end:b});stream.on('data',chunk=>servedBytes+=chunk.length);res.on('close',()=>stream.destroy());stream.pipe(res);});await new Promise(r=>server.listen(0,'127.0.0.1',r));
if(ffPlayback&&mediaKey!=='steam-3259780')throw Error('FF playback requires the FF fixture entry');
const offlineWAN=process.argv.includes('--offline-wan');let blockedExternalRequests=0,loopbackRequests=0;
const browserConsole=[];const browser=await chromium.launch({channel:'msedge',headless:true}),page=await browser.newPage({viewport:process.argv.includes('--4k')?{width:3840,height:2160}:{width:1280,height:720}}),errors=[];page.on('pageerror',e=>errors.push(String(e)));page.on('console',message=>{if(browserConsole.length<160)browserConsole.push(message.text());});if(wakeBefore)page.setDefaultTimeout(5000);if(backgroundIdle)page.setDefaultTimeout(4500);let checks=0;const check=(value,label)=>{checks++;assert.ok(value,label)};
// Simulate lost WAN while keeping the authenticated loopback/media path.
if(offlineWAN)await page.route('**/*',route=>{
 const url=new URL(route.request().url());
 if(url.hostname==='127.0.0.1'&&url.port===String(server.address().port)){loopbackRequests++;return route.continue();}
 blockedExternalRequests++;return route.abort('internetdisconnected');
});
await (async()=>{try{await page.goto('http://127.0.0.1:'+server.address().port+'/');if(offlineWAN){check(await page.evaluate(async()=>{try{await fetch('https://ymcc-offline-fixture.invalid/');return false;}catch{return true;}}),'offline WAN control actually refuses an external request');check(blockedExternalRequests===1,'WAN refusal is enforced by browser interception');}for(const name of ['react.js','react-dom.js'])await page.addScriptTag({path:path.join(process.env.YMCC_WALLPAPER_FIXTURE_REACT_DIR||path.join(root,'../../..','Build/Tasks/YMCC-Decky-SharedWallpaper-20261017/implementation/performance-r72-20261019'),name)});await page.addScriptTag({path:out+((backgroundBefore||remountBefore)?'/visibility-before-plugin.js':'/visibility-plugin.js')});await page.evaluate(({port,hostChain,shortcutIdentity,compositionMediaId})=>{
 const nativeMessages=[];const nativeCounters={lookups:0,ensures:0,inventories:0,replies:0,foregroundReads:0};let nativeHost=null,nativeExtension=null,nativeResume=()=>{},nativeChanged=()=>{},lastNativeReady=null,nativeForegroundChanged=()=>{},dropNativeReplies=false,droppedNativeReplies=0;let foregroundProof={source:'native-steam-bigpicture-foreground',known:true,foreground:true,current:true,mode:'bigpicture',pid:77,birth:'12345',window:'789',ownerEpoch:'native-focus-1',revision:1,reason:'fixture native boundary'};const peer={connection:'1',runId:'a'.repeat(32)};const patches=new Map(),nodes=[];let rawExtra=()=>{},extra=message=>rawExtra({...message,foreground:message.foreground??true}),connection=()=>{},connected=true,passive=false,active='1091500',playbackAllowed=true,mediaToken='a';const create=document.createElement.bind(document);document.createElement=(tag,...args)=>{const node=create(tag,...args);if(tag==='video'){nodes.push(node);node.dataset.auditCreatedAt=String(performance.now());node.addEventListener('loadedmetadata',()=>node.dataset.auditMetadataAt=String(performance.now()));node.addEventListener('playing',()=>{if(!node.dataset.auditPlayingAt)node.dataset.auditPlayingAt=String(performance.now());});}return node;};const entry=(id)=>({assetId:'real-'+id,revision:'1',bindingRevision:1,kind:'video',url:'http://127.0.0.1:'+port+'/asset/real-'+id+'.mp4?token='+mediaToken.repeat(64),playback:{start:8,end:38,fit:'cover'}});window.__YMCC_DECKY_MIRROR__={wallpaperProtocol:1,wallpaperPrefetchProtocol:1};const sent=[];const dispose=YMCCWallpaper.installSteamWallpaper({host:window,react:React,reactDom:ReactDOM,routerHook:{addPatch:(p,f)=>{patches.set(p,f);return f;},removePatch:p=>patches.delete(p)},ui:{modules:new Map([['home',{RecentGamesBackgroundContainer:'native-home',RecentGamesBackgroundImages:'native-images'}]])},client:{subscribeExtra(fn){rawExtra=fn;return()=>{}},subscribe(fn){connection=fn;return()=>{connection=()=>{};}},setPassiveDemand(key,value){if(key==='wallpaper')passive=value;},sendWallpaper(command,args){sent.push({command,...args,accepted:connected&&passive});if(!connected||!passive)return false;if(hostChain){nativeExtension.request({...peer,request:{command,...args}});return true;}if(command==='wallpaper.context'&&args.visible&&playbackAllowed){active=args.appId;queueMicrotask(()=>extra({type:'wallpaper',enabled:true,contextSeq:args.contextSeq,appId:active,entry:entry(active)}));}if(command==='wallpaper.neighbors')queueMicrotask(()=>extra({type:'wallpaper-prewarm',contextSeq:args.contextSeq,appId:active,entries:[{appId:'570',entry:entry('570')}]}));return true;}}});
 const shortcut='2149811888',wrong=4455590,repaired=730;
 let boundApp=wrong,finishOld,noLocalArt=false;
 const missingLocalArt=()=>({key:'exe-pokopia',status:'missing',bindingRevision:0,ready:false});
 const localImage=()=>({key:'exe-pokopia',bindingRevision:0,status:'ready',ready:true,staticReady:true,manualSlots:{dynamic:true},asset:{id:'0123456789abcdef0123456789abcdef',revision:'1',kind:'image'},url:'http://127.0.0.1:'+port+'/asset/0123456789abcdef0123456789abcdef.png?token='+mediaToken.repeat(64)});
 const videoEntry=appId=>{const selected=entry(String(appId)),id=compositionMediaId||selected.assetId;
  return {key:'steam-'+appId,appId,bindingRevision:1,status:'ready',ready:true,staticReady:true,dynamicReady:true,asset:{id,revision:'1',kind:'video'},url:selected.url.replace('/asset/'+selected.assetId+'.mp4','/asset/'+id+'.mp4'),playback:selected.playback};};
 const startNative=()=>{nativeHost=YMCCWallpaper.startSteamWallpaperHost({enabled:()=>playbackAllowed,readForeground:async()=>{nativeCounters.foregroundReads++;return {...foregroundProof};},onForeground:handler=>{nativeForegroundChanged=handler;return()=>{nativeForegroundChanged=()=>{};};},inventory:()=>nativeCounters.inventories++,appearance:()=>({opacity:.64,blur:0}),onResume:handler=>{nativeResume=handler;return()=>{nativeResume=()=>{};}},register:value=>{nativeExtension=value;return()=>{nativeExtension=null;}},invoke:async(command,args)=>{
  if(shortcutIdentity&&command==='gameMedia.shortcut'&&args.gameId===shortcut)return {appId:boundApp,verified:boundApp>0,executable:'G:/Fixture/pokopia.exe',shortcutAppId:shortcut,steamAccount:'17'};
  if(command!=='deckySidebar.mirrorReply')throw Error('unexpected native host fixture IPC '+command);nativeCounters.replies++;nativeMessages.push({...args.message,entry:args.message.entry?{assetId:args.message.entry.assetId}:null});if(args.message.type==='wallpaper-ready')lastNativeReady=args.message;if(!connected)return false;queueMicrotask(()=>{if(connected&&!dropNativeReplies)extra(args.message);else if(connected)droppedNativeReplies++;});return true;
 },media:{selectSteamTarget(){},lookup:async target=>{
  nativeCounters.lookups++;
  if(shortcutIdentity&&target.executable){
   if(!target.appId)return noLocalArt?missingLocalArt():localImage();
   if(target.appId===wrong)return {...videoEntry(wrong),staticReady:false};
  }
  return videoEntry(target.appId);
 },ensure:async target=>{
  nativeCounters.ensures++;
  if(shortcutIdentity&&target.executable){
   if(target.appId===wrong)return new Promise(resolve=>{finishOld=()=>resolve(videoEntry(wrong));});
   if(!target.appId)return noLocalArt?missingLocalArt():localImage();
  }
  throw Error('cache-only host chain must not prepare');
 },subscribe:handler=>{nativeChanged=handler;return()=>{nativeChanged=()=>{};}},playbackFailed:async()=>({})}});nativeHost.ready();nativeExtension.connected(peer);};if(hostChain)startNative();
 const Original=()=>React.createElement('main',null,React.createElement('div',{className:'native-home'},React.createElement('div',{className:'native-images'})),React.createElement('div',{style:{display:'flex'}},...(shortcutIdentity?[shortcut,String(wrong)]:['1091500','570']).map(id=>React.createElement('button',{'data-appid':id,key:id},id))));const reactRoot=ReactDOM.createRoot(document.getElementById('root'));reactRoot.render(patches.get('/library/home')({children:React.createElement(Original)}).children);extra({type:'wallpaper-ready',enabled:true});window.visibilityTest={nodes,sent,nativeCounters,nativeMessages,dropNativeReplies:value=>{dropNativeReplies=value;},droppedNativeReplies:()=>droppedNativeReplies,setNativeForeground:proof=>{foregroundProof={...proof};nativeForegroundChanged(foregroundProof);},receive:message=>extra(message),restartHost:()=>{nativeHost.stop();startNative();},lastNativeReady:()=>lastNativeReady,setting:value=>{playbackAllowed=value;nativeChanged('settings');},wake:generation=>nativeResume({generation}),dispose:()=>{dispose();nativeHost?.stop();},reactRoot,mount:appId=>reactRoot.render(patches.get('/library/home')({children:React.createElement(Original,{match:{params:{appid:appId}}})}).children),connection:state=>{connected=state.connected;if(hostChain)nativeExtension.connected({...peer,connected});connection(state);},extra:message=>{if(message.type==='wallpaper-ready')playbackAllowed=message.enabled===true;extra(message);},rotateMediaToken:value=>mediaToken=value,sourceNodes:()=>nodes.filter(n=>n.hasAttribute('src')).length};
 if(shortcutIdentity){
  window.shortcutTest={commit:(clear,withoutArt)=>{boundApp=clear?0:repaired;noLocalArt=withoutArt===true;nativeChanged('inventory-commit');},finishOld:()=>finishOld?.(),hasOld:()=>!!finishOld};
 }
 },{port:server.address().port,hostChain,shortcutIdentity,compositionMediaId:observeComposition||ffPlayback?asset.id:null});
 const initialId=ffPlayback?'3259780':shortcutIdentity?'2149811888':'1091500';
 if(ffPlayback){
  await page.locator('[data-appid="1091500"]').evaluate((button,id)=>{button.dataset.appid=id;button.textContent=id;},initialId);
 }
 await page.locator(`[data-appid="${initialId}"]`).focus();await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');check(await page.locator('video').evaluate(v=>!v.paused),'real selected video plays in visible Steam background');const initialTiming=await page.locator('video').evaluate(v=>({createdAt:Number(v.dataset.auditCreatedAt),metadataAt:Number(v.dataset.auditMetadataAt),playingAt:Number(v.dataset.auditPlayingAt),width:v.videoWidth,height:v.videoHeight,preload:v.preload}));fs.writeFileSync(out+'/initial-selection-timing.json',JSON.stringify({...initialTiming,metadataMs:initialTiming.metadataAt-initialTiming.createdAt,playingMs:initialTiming.playingAt-initialTiming.createdAt,scope:'Local isolated Edge source creation to media events; excludes real YMCC/Decky startup or OS focus'},null,2));await page.waitForTimeout(250);check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'selected video is the only source; no prediction');

 if(ffPlayback){
  const played=await page.locator('video').evaluate(async video=>{
   const frame=()=>new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('Timed out observing FF video frames')),5000);
    video.requestVideoFrameCallback((_,info)=>{clearTimeout(timeout);resolve({time:info.mediaTime,count:info.presentedFrames});});
   });
   const first=await frame(),next=await frame();
   const rect=video.getBoundingClientRect(),style=getComputedStyle(video);
   window.ffTestVideo=video;
   return {first,next,width:video.videoWidth,height:video.videoHeight,renderable:video.checkVisibility({opacityProperty:true,visibilityProperty:true})&&rect.width>0&&rect.height>0&&style.display!=='none',path:new URL(video.currentSrc).pathname};
  });
  const reply=await page.evaluate(()=>visibilityTest.nativeMessages.filter(m=>m.type==='wallpaper'&&m.contextSeq>0).at(-1));
  check(reply?.appId===initialId&&reply.entry?.assetId===asset.id&&played.path===`/asset/${asset.id}.mp4`,'FF app ID and the exact downloaded asset reach the player');
  check(played.renderable&&played.width===1280&&played.height===720&&played.next.time>played.first.time&&played.next.count>played.first.count,'FF presents advancing 720p video frames');
  await page.evaluate(()=>visibilityTest.setting(false));
  await page.waitForFunction(()=>ffTestVideo.paused&&!ffTestVideo.hasAttribute('src')&&visibilityTest.sourceNodes()===0);
  check(errors.length===0,'FF playback and disable complete without browser exceptions');
  const result={ok:true,checks,appId:initialId,assetId:asset.id,assetSha256:createHash('sha256').update(fs.readFileSync(file)).digest('hex'),played,
   sourceReleased:true,scope:'Product TS host and Decky player with exact cached FF bytes, injected Native IPC, and offline isolated Edge; not live Steam or packed JS'};
  fs.writeFileSync(out+'/ff-wallpaper-results.json',JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));return;
 }

 if(shortcutIdentity){
  await page.waitForFunction(()=>shortcutTest.hasOld());
  const read=()=>page.evaluate(()=>({frames:visibilityTest.nativeMessages.filter(m=>m.type==='wallpaper'&&m.contextSeq>0).map(m=>({appId:m.appId,assetId:m.entry?.assetId??null})),sources:visibilityTest.sourceNodes()}));
  const beforeClear=await read();
  check(beforeClear.frames.at(-1).appId===initialId&&beforeClear.frames.at(-1).assetId==='real-4455590','wrong owner is actively playing under the shortcut context');
  if(shortcutWithoutArt)await page.waitForFunction(()=>getComputedStyle(document.querySelector('.native-images')).opacity==='0');
  await page.evaluate(withoutArt=>{window.oldShortcutVideo=document.querySelector('video');shortcutTest.commit(true,withoutArt);},shortcutWithoutArt);
  await page.waitForFunction(()=>oldShortcutVideo.paused&&!oldShortcutVideo.hasAttribute('src')&&visibilityTest.sourceNodes()===0);
  const waitClearedBackground=()=>page.waitForFunction(withoutArt=>{
   const img=document.querySelector('[data-ymcc-wallpaper-surface] img');
   if(withoutArt){
    const reply=visibilityTest.nativeMessages.findLast(m=>m.type==='wallpaper'&&m.contextSeq>0);
    return reply?.appId==='2149811888'&&reply.status==='missing'&&reply.entry===null&&!img&&visibilityTest.sourceNodes()===0&&getComputedStyle(document.querySelector('.native-images')).opacity==='1';
   }
   return img?.complete&&img.naturalWidth>0&&img.currentSrc.includes('/asset/0123456789abcdef0123456789abcdef.png?')&&visibilityTest.sourceNodes()===0;
  },shortcutWithoutArt);
  await waitClearedBackground();
  const cleared=await read();
  const clearedAssetId=shortcutWithoutArt?null:'0123456789abcdef0123456789abcdef';
  check(cleared.frames.at(-1).appId===initialId&&cleared.frames.at(-1).assetId===clearedAssetId&&cleared.sources===0,shortcutWithoutArt?'missing local art restores native Steam background before the old task settles':'the shortcut decodes its own static image before the old task settles');
  await page.evaluate(async()=>{shortcutTest.finishOld();await new Promise(resolve=>setTimeout(resolve,0));});
  const afterLate=await read();
  check(JSON.stringify(afterLate)===JSON.stringify(cleared),'the late result cannot republish or reopen the wrong video');
  await page.evaluate(()=>shortcutTest.commit(false));
  const waitVideo=id=>page.waitForFunction(id=>{const video=document.querySelector('video');return video?.dataset.ymccPrepared==='true'&&!video.paused&&video.currentSrc.includes('/real-'+id+'.mp4');},id);
  await waitVideo(730);
  const rebound=await read();
  check(rebound.frames.at(-1).appId===initialId&&rebound.frames.at(-1).assetId==='real-730'&&rebound.sources===1,'a freshly verified binding restores dynamic playback on the same shortcut');
  await page.locator('[data-appid="4455590"]').focus();await waitVideo(4455590);
  const original=await read();
  check(original.frames.at(-1).appId==='4455590'&&original.frames.at(-1).assetId==='real-4455590'&&original.sources===1,'the original Steam game still plays its own video');
  const racingContext=await page.evaluate(()=>visibilityTest.sent.findLast(m=>m.command==='wallpaper.context'&&m.visible));
  await page.evaluate(withoutArt=>shortcutTest.commit(true,withoutArt),shortcutWithoutArt);
  await page.locator('[data-appid="2149811888"]').focus();await waitClearedBackground();
  const returned=await read();
  check(returned.frames.at(-1).appId===initialId&&returned.frames.at(-1).assetId===clearedAssetId&&returned.sources===0,shortcutWithoutArt?'returning from GT restores only the native Steam background':'returning from GT restores only Pokopia static art');
  const afterStale=await page.evaluate(async old=>{
   const current=visibilityTest.sent.findLast(m=>m.command==='wallpaper.context'&&m.visible);
   const entry={assetId:'real-4455590',revision:'1',bindingRevision:1,kind:'video',url:location.origin+'/asset/real-4455590.mp4?token='+'a'.repeat(64)};
   visibilityTest.receive({type:'wallpaper',enabled:true,contextSeq:old.contextSeq,appId:current.appId,entry});
   visibilityTest.receive({type:'wallpaper',enabled:true,contextSeq:current.contextSeq,appId:old.appId,entry});
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   return {oldSeq:old.contextSeq,currentSeq:current.contextSeq,appId:current.appId,sources:visibilityTest.sourceNodes(),image:document.querySelector('[data-ymcc-wallpaper-surface] img')?.currentSrc,nativeOpacity:getComputedStyle(document.querySelector('.native-images')).opacity};
  },racingContext);
  check(afterStale.currentSeq>afterStale.oldSeq&&afterStale.appId===initialId&&afterStale.sources===0&&(shortcutWithoutArt?!afterStale.image&&afterStale.nativeOpacity==='1':afterStale.image?.includes('/asset/0123456789abcdef0123456789abcdef.png?')),'retired sequence or foreign AppID cannot replace the current background');
  check(errors.length===0,'no browser exceptions');
  const staticTrace=browserConsole.filter(line=>line.startsWith('[YMCC:Wallpaper] ')).map(line=>JSON.parse(line.slice('[YMCC:Wallpaper] '.length))).filter(record=>record.stage==='image-decoded');
  if(shortcutWithoutArt)check(!staticTrace.some(record=>record.appId===initialId),'the missing shortcut never decodes a replacement image');
  else check(staticTrace.some(record=>record.appId===initialId&&record.seq===afterStale.currentSeq&&record.mediaId==='0123456789abcdef0123456789abcdef'&&record.bindingRevision===0),'the decoded image receipt identifies the current shortcut and binding');
  check(staticTrace.every(record=>Object.keys(record).every(key=>['stage','ordinal','appId','seq','kind','mediaId','bindingRevision','sinceInstallMs'].includes(key))),'static receipts contain no URL, token, or local path');
  const result={ok:true,shortcutWithoutArt,checks,beforeClear,cleared,afterLate,rebound,original,returned,afterStale,staticTrace,errors,scope:'Production host and Decky player in isolated Edge using injected shortcut/media responses and real cached H264, not live Steam or Native Store'};
  fs.writeFileSync(out+'/shortcut-identity-results.json',JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));return;
 }

 if(terminalRevalidation){
  // Real video/React, with only the decode failure and frame delivery order injected.
  const armed=await page.evaluate(()=>{
   window.decodeFault=()=>{const video=document.querySelector('video');Object.defineProperty(video,'error',{configurable:true,value:{code:3}});video.dispatchEvent(new Event('error'));};
   const v=document.querySelector('video');return {initialSrc:v.src,initialSeq:visibilityTest.sent.filter(m=>m.command==='wallpaper.context'&&m.visible).at(-1).contextSeq};
  });
  for(let i=0;i<2;i++){
   await page.evaluate(()=>{window.previousDecodeNode=document.querySelector('video');decodeFault();});
   await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&v!==previousDecodeNode&&v.dataset.ymccPrepared==='true'&&!v.paused;},null,{timeout:6500});
   check(await page.evaluate(()=>!previousDecodeNode.hasAttribute('src')&&visibilityTest.sourceNodes()===1),'each original local retry releases the previous decoder');
  }
  const renewed=await page.evaluate(()=>{
   window.terminalDecodeNode=document.querySelector('video');
   visibilityTest.dropNativeReplies(true);visibilityTest.receive({type:'wallpaper-ready',enabled:true,requestContext:true});
   return visibilityTest.sent.filter(m=>m.command==='wallpaper.context'&&m.visible).at(-1).contextSeq;
  });
  check(renewed>armed.initialSeq,'same-route Ready recheck starts a new sequence');
  await page.waitForFunction(seq=>visibilityTest.nativeMessages.some(m=>m.type==='wallpaper'&&m.contextSeq===seq&&m.entry),renewed,{timeout:5000});
  check(await page.evaluate(()=>document.querySelector('video')===terminalDecodeNode),'old decoder is retained until the renewed frame arrives');
  await page.evaluate(()=>decodeFault());
  const waiting=await page.evaluate(()=>({sources:visibilityTest.sourceNodes(),decoders:visibilityTest.nodes.length,statuses:visibilityTest.sent.filter(m=>m.command==='wallpaper.status').length,nativeVisible:!document.querySelector('.native-home').hasAttribute('data-ymcc-wallpaper-ready')}));
  check(waiting.sources===0&&waiting.statuses===0&&waiting.nativeVisible,'stale terminal failure releases the decoder but sends no stale write');
  await page.evaluate(({seq,url})=>{
   const fresh=visibilityTest.nativeMessages.findLast(m=>m.type==='wallpaper'&&m.contextSeq===seq&&m.entry);
   visibilityTest.dropNativeReplies(false);
   visibilityTest.receive({...fresh,entry:{...fresh.entry,revision:'1',bindingRevision:1,kind:'video',url,playback:{start:8,end:38,fit:'cover'}}});
  },{seq:renewed,url:armed.initialSrc});
  await page.waitForFunction(seq=>visibilityTest.nativeMessages.some(m=>m.type==='wallpaper'&&m.contextSeq===seq&&m.status==='playback-failed'),renewed,{timeout:5000});
  await page.evaluate(()=>{for(let i=0;i<30;i++)terminalDecodeNode.dispatchEvent(new Event('error'));});
  const settled=await page.evaluate(()=>({statuses:visibilityTest.sent.filter(m=>m.command==='wallpaper.status').map(({contextSeq,appId,assetId,bindingRevision,status})=>({contextSeq,appId,assetId,bindingRevision,status})),sources:visibilityTest.sourceNodes(),decoders:visibilityTest.nodes.length}));
  assert.deepEqual(settled.statuses,[{contextSeq:renewed,appId:'1091500',assetId:'real-1091500',bindingRevision:1,status:'playback-failed'}]);
  check(settled.sources===0&&settled.decoders===waiting.decoders&&waiting.decoders===3,'one current status is accepted without starting another decoder');
  await page.evaluate(()=>{visibilityTest.dispose();visibilityTest.reactRoot.unmount();});
  check(errors.length===0,'terminal recovery handoff produces no browser exception');
  const result={ok:true,case:'terminal-decode-during-revalidation-reports-on-fresh-same-binding-only',checks,initialSeq:armed.initialSeq,renewed,waiting,settled,errors,offlineWAN,blockedExternalRequests,scope:'Isolated Edge/React with real cached video; induced code 3 and held host reply; no installed Steam or native Store mutation.'};
  fs.writeFileSync(out+'/terminal-revalidation-results.json',JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));return;
 }
 if(stallRecovery){
  // Actual H264, production Host/Surface/Players. An induced pause proves the
  // new recovery boundary, not the unknown cause of Win5's original freeze.
  await page.evaluate(()=>{for(let i=0;i<110;i++)visibilityTest.extra({type:'wallpaper-ready',enabled:true});});
  const records=()=>browserConsole.filter(l=>l.startsWith('[YMCC:Wallpaper] ')).map(l=>JSON.parse(l.slice('[YMCC:Wallpaper] '.length)));
  check(records().some(x=>x.stage==='trace-limit'),'ordinary route history is exhausted before the late playback interruption');
  const paused=await page.evaluate(()=>{const video=document.querySelector('video');window.stalledVideo=video;const value={position:video.currentTime,frames:video.getVideoPlaybackQuality().totalVideoFrames,at:performance.now()};video.pause();return value;});
  await page.waitForTimeout(300);check(await page.evaluate(()=>stalledVideo.hasAttribute('src')&&stalledVideo.paused),'brief pause retains the original source during confirmation');
  await page.waitForFunction(()=>document.querySelector('video')!==stalledVideo&&document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused&&!document.querySelector('video').seeking,null,{timeout:6500});
  const resumed=await page.locator('video').evaluate(video=>({position:video.currentTime,frames:video.getVideoPlaybackQuality().totalVideoFrames,at:performance.now()}));
  const recovery=records().find(x=>x.stage==='video-recovery');
  check(!!recovery&&recovery.reason==='pause'&&recovery.retryDelayMs===500,'late recovery records the browser signal and local retry after ordinary history is full');
  check(resumed.at-paused.at<6500&&Math.abs(resumed.position-paused.position)<2,'selected video resumes near confirmed position within the short recovery budget');
  check(await page.evaluate(()=>!stalledVideo.hasAttribute('src')&&stalledVideo.paused&&visibilityTest.sourceNodes()===1),'recovery releases the retired decoder and retains one selected source');
  await page.waitForTimeout(350);const progress=await page.locator('video').evaluate(video=>({position:video.currentTime,frames:video.getVideoPlaybackQuality().totalVideoFrames}));
  check(progress.position>resumed.position&&progress.frames>resumed.frames,'replacement really advances media time and decoded frames');
  check(await page.evaluate(()=>visibilityTest.nativeCounters.ensures===0),'a local interruption does not download or invalidate shared media');
  const videoRecoveryReceipts=()=>records().filter(x=>x.stage==='video-recovery-ready');
  check(videoRecoveryReceipts().length===0,'local decoder retry is not a power recovery');
  await page.evaluate(()=>{window.beforeRecoveryWake=document.querySelector('video');visibilityTest.wake(100);});
  await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&v!==beforeRecoveryWake&&v.dataset.ymccPrepared==='true'&&!v.paused;},null,{timeout:5000});
  const wakeReceipt=videoRecoveryReceipts()[0];
  check(videoRecoveryReceipts().length===1&&wakeReceipt?.cause==='power-ready'&&wakeReceipt.revealAfterMs>=0,'a late power recovery records one current decoder reveal after ordinary history fills');
  await page.evaluate(()=>{const message=visibilityTest.nativeMessages.findLast(m=>m.type==='wallpaper-ready'&&m.resumeGeneration===100);for(let i=0;i<40;i++)visibilityTest.receive(message);});
  check(videoRecoveryReceipts().length===1,'repeated wake hints emit no new reveal proof');
  // The current power protocol uses Ready/requestContext instead of generation.
  for(const cancel of [false,true]){
   await page.evaluate(cancel=>{
    window.beforeRecoveryWake=document.querySelector('video');
    const {stateOwner,stateRevision}=visibilityTest.lastNativeReady();
    const sequence=()=>visibilityTest.sent.findLast(m=>m.command==='wallpaper.context'&&m.visible).contextSeq;
    if(cancel)visibilityTest.dropNativeReplies(true);
    visibilityTest.receive({type:'wallpaper-ready',enabled:true,foreground:false,requestContext:true,stateOwner,stateRevision,contextSeq:sequence()});
    if(cancel){
     visibilityTest.receive({type:'wallpaper',enabled:false,foreground:false,stateOwner,stateRevision,contextSeq:sequence(),entry:null});
     visibilityTest.dropNativeReplies(false);
     visibilityTest.receive({type:'wallpaper-ready',enabled:true,foreground:false,stateOwner,stateRevision});
    }
   },cancel);
   await page.waitForFunction(()=>{const v=document.querySelector('video');return v&&v!==beforeRecoveryWake&&v.dataset.ymccPrepared==='true'&&!v.paused;},null,{timeout:5000});
   check(videoRecoveryReceipts().length===2,cancel?'OFF before reveal retires the sample; the following ON does not report recovery':'current power Ready records one fresh video reveal');
  }
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===1&&visibilityTest.nativeCounters.ensures===0),'power recovery uses a single decoder and reuses cached media');
  await page.evaluate(()=>visibilityTest.dispose());await page.waitForTimeout(100);
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===0&&visibilityTest.nodes.every(n=>n.paused&&!n.hasAttribute('src'))),'dispose releases every old and replacement source');
  check(errors.length===0,'no browser exception during late recovery');
  fs.writeFileSync(out+'/stall-recovery-results.json',JSON.stringify({ok:true,checks,paused,resumed,progress,eventToPlaybackMs:resumed.at-paused.at,recovery,wakeReceipts:videoRecoveryReceipts(),mediaFixture,errors,scope:'Production Host/Surface/Players with real cached H264 in isolated Edge. Browser pause, legacy wake and injected current-power IPC; no Win5 freeze cause, real Steam performance or power proof.'},null,2),{flag:'wx'});
  console.log('WALLPAPER_STALL_RECOVERY_OK '+checks);return;
 }

 if(backgroundIdle){
  // Exact scene selector in the original consumer. Keep real HTMLVideoElements,
  // including removed nodes: pause-call counters cannot prove decoder inactivity.
  const selectedScenes=['window-blur','document-hidden','native-minimized','native-foreground-false','wallpaper-off','lost-peer','document-freeze','pagehide'];
  const inputsBefore=sourceInputs();
  const result={ok:false,selector:'--background-idle',selectedScenes,cases:[],inputsBefore,mediaFixture,checks:0,errors,scope:'Production Host/Surface/Players and real cached H264 in isolated Edge. Local/native/peer boundaries injected; no installed Steam control, physical minimize, battery or watts acceptance.'};
  const save=()=>{result.checks=checks;fs.writeFileSync(out+'/background-idle-results.json',JSON.stringify(result,null,2));};save();
  const snapshot=()=>page.evaluate(()=>({at:performance.now(),sources:visibilityTest.sourceNodes(),nodes:visibilityTest.nodes.map((v,index)=>({index,connected:v.isConnected,totalVideoFrames:v.getVideoPlaybackQuality().totalVideoFrames,currentTime:v.currentTime,paused:v.paused,seeking:v.seeking,readyState:v.readyState,networkState:v.networkState,hasSrc:v.hasAttribute('src'),currentSrc:v.currentSrc?'present':'',sourceNodes:v.querySelectorAll('source[src]').length,activeAnimations:v.getAnimations().filter(a=>a.playState==='running'||a.playState==='pending').length})),counters:{...visibilityTest.nativeCounters},contexts:visibilityTest.sent.filter(m=>m.command==='wallpaper.context').length,droppedNativeReplies:visibilityTest.droppedNativeReplies()}));
  // Chromium retains currentSrc as historical selection after load() enters NETWORK_EMPTY.
  // Observe it, but require detached source, HAVE_NOTHING/NETWORK_EMPTY and real frame/time inactivity.
  const stopped=state=>state.sources===0&&state.nodes.every(v=>v.paused&&!v.seeking&&!v.hasSrc&&v.sourceNodes===0&&v.readyState===0&&v.networkState===0&&v.activeAnimations===0);
  const unchanged=(a,b)=>a.nodes.length===b.nodes.length&&a.nodes.every((v,i)=>v.totalVideoFrames===b.nodes[i].totalVideoFrames&&v.currentTime===b.nodes[i].currentTime);
  let revision=10;
  const proof=async foreground=>page.evaluate(({foreground,revision})=>visibilityTest.setNativeForeground({source:'native-steam-bigpicture-foreground',known:true,foreground,current:true,mode:'bigpicture',pid:77,birth:'12345',window:'789',ownerEpoch:'background-idle',revision,reason:foreground?'current foreground return':'background denial'}),{foreground,revision:++revision});
  for(const name of selectedScenes){
   await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused);
   const record={name,before:await snapshot()};result.cases.push(record);save();
   const retiredReady=await page.evaluate(()=>visibilityTest.lastNativeReady());
   await page.evaluate(name=>{
    window.idleVideo=document.querySelector('video');
    if(['window-blur','document-hidden','document-freeze','pagehide'].includes(name))visibilityTest.dropNativeReplies(true);
    if(name==='window-blur')window.dispatchEvent(new Event('blur'));
    else if(name==='document-hidden'){window.idleVisibilityDescriptor=Object.getOwnPropertyDescriptor(document,'visibilityState');Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));}
    else if(name==='wallpaper-off')visibilityTest.setting(false);
    else if(name==='lost-peer')visibilityTest.connection({connected:false});
    else if(name==='document-freeze')document.dispatchEvent(new Event('freeze'));
    else if(name==='pagehide')window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
   },name);
   // Local edges are checked before the native denial, so a native event cannot
   // conceal a broken local gate. Minimize is the actual native-proof boundary.
   if(!name.startsWith('native-')){record.localImmediate=await snapshot();save();check(record.localImmediate.sources===0&&record.localImmediate.nodes.every(v=>v.paused&&!v.hasSrc),'background-idle '+name+': local stop releases actual sources');}
   await proof(false);await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);
   await page.waitForTimeout(120);
   record.idleBefore=await snapshot();record.networkBefore={requests:assetRequests,bytes:servedBytes};save();
   await page.evaluate(ready=>{
    visibilityTest.receive(ready);
    for(const event of ['loadedmetadata','loadeddata','canplay','seeked','timeupdate'])idleVideo.dispatchEvent(new Event(event));
    document.querySelector('[data-appid="570"]').dispatchEvent(new FocusEvent('focusin',{bubbles:true}));
   },retiredReady);
   await page.waitForTimeout(900);
   record.idleAfter=await snapshot();record.networkAfter={requests:assetRequests,bytes:servedBytes};save();
   check(stopped(record.idleBefore)&&stopped(record.idleAfter),'background-idle '+name+': paused, empty source/load state, no seek or entrance animation');
   check(unchanged(record.idleBefore,record.idleAfter),'background-idle '+name+': real frame counters and media time stay still');
   check(record.networkBefore.requests===record.networkAfter.requests&&record.networkBefore.bytes===record.networkAfter.bytes,'background-idle '+name+': no Range requests or bytes during idle');
   check(['lookups','ensures','inventories'].every(key=>record.idleBefore.counters[key]===record.idleAfter.counters[key]),'background-idle '+name+': host does no media lookup, preparation or inventory during idle');
   await page.evaluate(name=>{
    visibilityTest.dropNativeReplies(false);
    if(name==='window-blur')window.dispatchEvent(new Event('focus'));
    else if(name==='document-hidden'){if(idleVisibilityDescriptor)Object.defineProperty(document,'visibilityState',idleVisibilityDescriptor);else delete document.visibilityState;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));}
    else if(name==='wallpaper-off')visibilityTest.setting(true);
    else if(name==='lost-peer')visibilityTest.connection({connected:true});
    else if(name==='document-freeze')document.dispatchEvent(new Event('resume'));
    else if(name==='pagehide')window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
   },name);
   await page.evaluate(ready=>visibilityTest.receive(ready),retiredReady);await page.waitForTimeout(120);
   record.beforeCurrentProof=await snapshot();save();
   check(stopped(record.beforeCurrentProof),'background-idle '+name+': local restore and cached ready cannot replace current foreground proof');
   const resumeStarted=performance.now();await proof(true);
   await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused&&!document.querySelector('video').seeking);
   record.resumeMs=performance.now()-resumeStarted;record.resumedBefore=await snapshot();await page.waitForTimeout(350);record.resumedAfter=await snapshot();save();
   const live=record.resumedAfter.nodes.filter(v=>v.hasSrc),old=record.resumedBefore.nodes.find(v=>v.index===live[0]?.index);
   check(record.resumedAfter.sources===1&&live.length===1&&!live[0].paused&&live[0].totalVideoFrames>old.totalVideoFrames&&live[0].currentTime>old.currentTime,'background-idle '+name+': current proof resumes one real advancing decoder');
  }
  const live=await page.evaluate(()=>{window.disposedIdleVideo=document.querySelector('video');visibilityTest.dispose();return !!disposedIdleVideo;});
  await page.evaluate(()=>visibilityTest.reactRoot.unmount());await page.waitForTimeout(120);
  result.disposedBefore=await snapshot();const requestsAtDispose=assetRequests;
  await page.evaluate(()=>{for(const event of ['canplay','seeked','timeupdate'])disposedIdleVideo.dispatchEvent(new Event(event));document.dispatchEvent(new Event('resume'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
  await page.waitForTimeout(200);result.disposedAfter=await snapshot();result.mediaRequests=mediaRequests;result.inputsAfter=sourceInputs();save();
  check(live&&stopped(result.disposedBefore)&&stopped(result.disposedAfter)&&unchanged(result.disposedBefore,result.disposedAfter)&&assetRequests===requestsAtDispose,'background-idle dispose: no decoder, source or late revival');
  check(JSON.stringify(result.inputsBefore)===JSON.stringify(result.inputsAfter),'background-idle source identities did not change during the run');
  check(result.cases.length===selectedScenes.length&&result.cases.every((item,index)=>item.name===selectedScenes[index]),'background-idle executes exactly the selected eight scenes');
  check(errors.length===0,'background-idle produces no browser exceptions');result.ok=true;save();console.log(JSON.stringify({ok:result.ok,checks,cases:result.cases.map(x=>({name:x.name,resumeMs:x.resumeMs})),result:out+'/background-idle-results.json'}));return;
 }
 if(nativeForeground){
  if(!hostChain)throw Error('--native-foreground requires --host-chain');
  const wallRecords=()=>browserConsole.filter(l=>l.startsWith('[YMCC:Wallpaper] ')).map(l=>JSON.parse(l.slice('[YMCC:Wallpaper] '.length)));
  const submissions=()=>wallRecords().filter(r=>r.stage==='video-compositor-submit');
  const confirmSubmission=async(previous)=>{
   if(submissions().length===previous)await page.waitForEvent('console',{predicate:m=>m.text().startsWith('[YMCC:Wallpaper] ')&&m.text().includes('"stage":"video-compositor-submit"'),timeout:5000});
   const current=submissions(),r=current.at(-1),ready=wallRecords().find(x=>x.stage==='video-ready'&&x.appId===r?.appId&&x.seq===r?.seq);
   check(current.length===previous+1&&r.ordinal===previous+1,'one real compositor submission receipt for this decoder');
   check(r.appId==='1091500'&&ready&&r.sinceInstallMs>=ready.sinceInstallMs&&Number.isInteger(r.sinceRevealMs)&&r.sinceRevealMs>=0&&Number.isSafeInteger(r.presentedFrames)&&r.presentedFrames>0,'submission follows reveal for the selected app and context');
   check(!Object.keys(r).some(k=>/url|token|asset/i.test(k)),'submission receipt lacks source or credentials');
   const accepted=wallRecords().find(x=>x.stage==='frame'&&x.appId===r.appId&&x.seq===r.seq&&x.kind==='video');
   check([accepted,ready,r].every(x=>x?.mediaId===asset.id&&x.bindingRevision===1),'acceptance, reveal and actual compositor submission identify the same cache item and binding');
   check(![accepted,ready,r].some(x=>JSON.stringify(x).includes('token=')||JSON.stringify(x).includes('127.0.0.1')),'receipts do not expose the playback URL or credentials');
  };
  if(observeComposition)await confirmSubmission(0);
  const initial=await page.evaluate(()=>({counters:{...visibilityTest.nativeCounters},contexts:visibilityTest.sent.filter(x=>x.command==='wallpaper.context').length}));
  await page.evaluate(()=>{for(let n=0;n<100;n++)visibilityTest.setNativeForeground({source:'native-steam-bigpicture-foreground',known:true,foreground:true,current:true,mode:'bigpicture',pid:77,birth:'12345',window:'789',ownerEpoch:'native-focus-1',revision:1});});
  await page.waitForTimeout(120);check(await page.evaluate(n=>visibilityTest.nativeCounters.lookups===n,initial.counters.lookups),'stable verified native foreground does not requery or restart');
  const states=[{known:true,foreground:false,current:true,mode:'bigpicture',reason:'minimized'},{known:true,foreground:false,current:true,mode:'bigpicture',reason:'overlay'},{known:true,foreground:true,current:true,mode:'desktop',reason:'desktop Steam'},{known:false,foreground:true,current:true,mode:'unknown',reason:'unknown'},{known:true,foreground:true,current:false,mode:'bigpicture',reason:'stale'}];
  for(let index=0;index<states.length;index++){
   const beforeDenial=observeComposition?submissions().length:0;
   await page.evaluate(({state,index})=>{window.beforeNativeBlur=document.querySelector('video');visibilityTest.setNativeForeground({source:'native-steam-bigpicture-foreground',pid:77,birth:'12345',window:'789',ownerEpoch:'denied-'+index,revision:index*2+2,...state});},{state:states[index],index});
   await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);check(await page.evaluate(()=>!beforeNativeBlur||beforeNativeBlur.paused&&!beforeNativeBlur.hasAttribute('src')),'native denial releases the existing real decoder');
   const blocked=await page.evaluate(()=>({...visibilityTest.nativeCounters}));await page.waitForTimeout(100);const steady=await page.evaluate(()=>({...visibilityTest.nativeCounters}));check(steady.lookups===blocked.lookups&&steady.ensures===blocked.ensures,'native denial has no media query or preparation');
   if(observeComposition)check(submissions().length===beforeDenial,'native denial admits no additional compositor receipt');
   await page.evaluate(index=>visibilityTest.setNativeForeground({source:'native-steam-bigpicture-foreground',known:true,foreground:true,current:true,mode:'bigpicture',pid:77,birth:'12345',window:'789',ownerEpoch:'restored-'+index,revision:index*2+3}),index);
   try{await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true',{},{timeout:5000});}catch(error){fs.writeFileSync(out+'/native-foreground-failure.json',JSON.stringify({index,browserConsole,state:await page.evaluate(()=>({counters:visibilityTest.nativeCounters,sent:visibilityTest.sent.slice(-15),sources:visibilityTest.sourceNodes(),body:document.body.innerHTML.slice(-2500)}))},null,2));throw error;}check(await page.locator('video').evaluate(v=>!v.paused),'restored native foreground plays current real cache');check(await page.evaluate(n=>visibilityTest.nativeCounters.lookups===n+1,blocked.lookups),'one foreground return performs one current media read');
   if(observeComposition)await confirmSubmission(beforeDenial);
  }
  const beforeOff=observeComposition?submissions().length:0;
  await page.evaluate(()=>visibilityTest.setting(false));await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);const off=await page.evaluate(()=>({...visibilityTest.nativeCounters}));await page.evaluate(()=>visibilityTest.setNativeForeground({source:'native-steam-bigpicture-foreground',known:true,foreground:true,current:true,mode:'bigpicture',pid:77,birth:'12345',window:'789',ownerEpoch:'off-cannot-revive',revision:99}));await page.waitForTimeout(100);check(await page.evaluate(n=>visibilityTest.sourceNodes()===0&&visibilityTest.nativeCounters.lookups===n,off.lookups),'native focus never revives user OFF');
  if(observeComposition)check(submissions().length===beforeOff,'user OFF does not admit additional compositor receipts');
  await page.evaluate(()=>visibilityTest.dispose());const result={ok:true,checks,errors,...(observeComposition?{compositorSubmissions:submissions()}:{}),scope:'production Host/Surface/Players in isolated Edge with real cached H264; native proof/IPC boundary injected, no OS-window classifier or installed Steam acceptance'};fs.writeFileSync(out+'/native-foreground-results.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));return;
 }
 if(staticFallback){
  // Use the actual Surface with controlled media output. This branch verifies
  // browser decode/events, not native Store/download mutation or live Steam.
  const staticStart=checks;
  assert(!hostChain,'static fallback uses explicit output frames, without a native host fixture');
  const sendImage=async(id,revision)=>{
   const pathname='/asset/fixture-static-'+id+'.png';
   await page.evaluate(({id,revision,pathname})=>{const context=visibilityTest.sent.filter(m=>m.command==='wallpaper.context'&&m.visible).at(-1);visibilityTest.receive({type:'wallpaper',enabled:true,contextSeq:context.contextSeq,appId:context.appId,entry:{assetId:'fixture-static-'+id,revision:String(revision),bindingRevision:revision,kind:'image',url:location.origin+pathname+'?token='+'a'.repeat(64)}});},{id,revision,pathname});
   await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img'));
   const deadline=Date.now()+5000;while(!staticPending.has(pathname)&&Date.now()<deadline)await new Promise(r=>setTimeout(r,10));assert(staticPending.has(pathname),'controlled image request arrived');return pathname;
  };
  const releaseImage=(pathname,status=200)=>{const response=staticPending.get(pathname);assert(response,'missing held image response');staticPending.delete(pathname);response.writeHead(status,{'Content-Type':'image/png','Cache-Control':'no-store'}).end(status===200?Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'):undefined);};
  const visibleNative=()=>page.locator('.native-images').evaluate(n=>getComputedStyle(n).opacity==='1');
  const statuses=()=>page.evaluate(()=>visibilityTest.sent.filter(m=>m.command==='wallpaper.status'&&m.status==='playback-failed'));
  await page.evaluate(()=>window.retiredWallpaperVideo=document.querySelector('video'));
  let pathname=await sendImage('failed',2);
  await page.waitForFunction(()=>retiredWallpaperVideo.paused&&!retiredWallpaperVideo.hasAttribute('src')&&visibilityTest.sourceNodes()===0);
  check(await page.evaluate(()=>retiredWallpaperVideo.paused&&visibilityTest.sourceNodes()===0),'static replacement releases the old video while the replacement image is still loading');
  await page.waitForTimeout(450);
  check(await visibleNative(),'pending static fallback keeps Steam native background visible');
  check(await page.locator('img').evaluate(n=>!n.complete),'held image has not decoded before readiness assertion');
  await page.evaluate(()=>window.failedStaticImage=document.querySelector('[data-ymcc-wallpaper-surface] img'));releaseImage(pathname,404);
  await page.waitForFunction(()=>failedStaticImage.complete&&failedStaticImage.naturalWidth===0);
  await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] img'));
  check(await visibleNative(),'actual static HTTP404 restores native background');
  check((await statuses()).length===0,'static HTTP404 must not report shared corruption');
  const requestsAfterError=staticRequests;
  await page.waitForTimeout(400);
  check(staticRequests===requestsAfterError&&await visibleNative(),'failed static request does not start a retry or blank the native background');
  const beforeStorm=(await statuses()).length;await page.evaluate(()=>{for(let i=0;i<20;i++){failedStaticImage.dispatchEvent(new Event('load'));failedStaticImage.dispatchEvent(new Event('error'));}});
  check((await statuses()).length===beforeStorm&&await visibleNative(),'detached failed-image event storm cannot repeat writes or hide fallback');
  pathname=await sendImage('failed',2);releaseImage(pathname);
  await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth===1&&document.querySelector('.native-home').getAttribute('data-ymcc-wallpaper-ready')==='true');
  check((await statuses()).length===0&&staticRequests===requestsAfterError+1&&!await visibleNative(),'the exact same asset and binding decode after a fresh frame');
  pathname=await sendImage('first',3);check(await visibleNative(),'replacement image remains native until actual decode');releaseImage(pathname);
  await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth===1&&document.querySelector('.native-home').getAttribute('data-ymcc-wallpaper-ready')==='true');
check(await page.locator('.native-images').evaluate(n=>getComputedStyle(n).opacity==='0'),'decoded replacement image takes over the background');
  await page.evaluate(()=>window.previousStaticImage=document.querySelector('[data-ymcc-wallpaper-surface] img'));
  pathname=await sendImage('second',4);check(await visibleNative(),'switching images removes preceding readiness before new decode');
  await page.evaluate(()=>{for(let i=0;i<20;i++){previousStaticImage.dispatchEvent(new Event('load'));previousStaticImage.dispatchEvent(new Event('error'));}});
  check(await visibleNative()&&(await statuses()).length===beforeStorm,'old decoded-image load/error events cannot authorize new output or invalidate replacement');
  releaseImage(pathname);await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth===1&&document.querySelector('.native-home').getAttribute('data-ymcc-wallpaper-ready')==='true');
check(await page.locator('.native-images').evaluate(n=>getComputedStyle(n).opacity==='0'),'second actual static decode restores current image output');
  pathname=await sendImage('off',5);await page.evaluate(()=>{window.offStaticImage=document.querySelector('[data-ymcc-wallpaper-surface] img');visibilityTest.extra({type:'wallpaper-ready',enabled:false});});releaseImage(pathname);
  await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] img'));
  await page.evaluate(()=>{offStaticImage.dispatchEvent(new Event('load'));offStaticImage.dispatchEvent(new Event('error'));});
  check(await visibleNative()&&(await statuses()).length===beforeStorm,'OFF revokes pending static load and its late callbacks');
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'static fallback and OFF leave no video source alive');
  await page.evaluate(()=>visibilityTest.extra({type:'wallpaper-ready',enabled:true}));await page.locator('[data-appid="570"]').focus();await page.locator('[data-appid="1091500"]').focus();
  await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused);
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'video resumes after static failures and OFF without neighbor sources');
  fs.writeFileSync(out+'/static-fallback.json',JSON.stringify({ok:true,checks:checks-staticStart,staticRequests,statuses:await statuses(),scope:'Actual React Surface and image HTTP/decode, explicit controlled output; no native mutation'},null,2));
 }

check(await page.locator('.native-images').evaluate(n=>getComputedStyle(n).transitionDuration==='0.42s'),'shipping Surface crossfades the native static image over420ms');check(await page.locator('video').evaluate(v=>v.dataset.ymccEntrance==='fade'),'shipping Surface uses selected01 fade');await page.evaluate(()=>visibilityTest.extra({type:'wallpaper-prewarm',contextSeq:1,appId:'1091500',entries:[{appId:'570',entry:{assetId:'old',revision:'1',bindingRevision:1,kind:'video',url:location.origin+'/asset/old.mp4?token='+'a'.repeat(64)}}]}));await page.waitForTimeout(600);check(await page.evaluate(()=>visibilityTest.sourceNodes()===1&&!visibilityTest.sent.some(m=>m.command==='wallpaper.neighbors')),'old prewarm message creates no candidate or outgoing neighbor request');check(await page.locator('video').evaluate(v=>v.getAnimations().length===0),'entry animation completes without a persistent compositor effect');

 if(churn){
  const before=await page.evaluate(()=>({nodes:visibilityTest.nodes.length,contexts:visibilityTest.sent.filter(m=>m.command==='wallpaper.context').length}));const bytesBefore=servedBytes,requestsBefore=assetRequests;
  await page.evaluate(async()=>{for(let i=1;i<=12;i++){document.querySelector('[data-appid="'+(i%2?'570':'1091500')+'"]').focus();await new Promise(r=>setTimeout(r,30));}});
  await page.waitForFunction(()=>document.querySelector('video')?.src.includes('real-1091500')&&document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused);
  const after=await page.evaluate(()=>({nodes:visibilityTest.nodes.length,contexts:visibilityTest.sent.filter(m=>m.command==='wallpaper.context').length,sources:visibilityTest.sourceNodes()}));
  const result={before,after,created:after.nodes-before.nodes,bytesRead:servedBytes-bytesBefore,requests:assetRequests-requestsBefore,scope:'Actual Surface/host/player with 12 rapid trusted card focus changes, not standalone scheduler'};fs.writeFileSync(out+'/rapid-selection.json',JSON.stringify(result,null,2));
  check(after.contexts-before.contexts>=12,'rapid focus exercise reaches actual selection reports');check(result.created<=4,'rapid Surface selection coalesces intermediate source creation');check(after.sources===1,'rapid navigation leaves exactly the final selected source');
 }
 const verifyOwnerWakeHandoff=async()=>{
  await page.evaluate(()=>{window.beforeOwnerWake=document.querySelector('video');visibilityTest.wake(50);});
  await page.waitForFunction(()=>document.querySelector('video')!==beforeOwnerWake&&document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused);
  const known=await page.evaluate(()=>{
   const prior=visibilityTest.nativeMessages.findLast(m=>m.type==='wallpaper-ready'&&m.resumeGeneration===50);
   const visible=()=>visibilityTest.sent.filter(m=>m.command==='wallpaper.context'&&m.visible);
   const before=visible().length;
   window.oldWallpaperWake=prior;window.oldWallpaperVideo=document.querySelector('video');
   visibilityTest.dropNativeReplies(true);visibilityTest.rotateMediaToken('b');visibilityTest.restartHost();visibilityTest.wake(1);
   return {owner:prior.stateOwner,generation:prior.resumeGeneration,visibleCount:before,dropped:visibilityTest.droppedNativeReplies()};
  });
  await page.waitForFunction(()=>visibilityTest.nativeMessages.some(m=>m.type==='wallpaper-ready'&&m.resumeGeneration===1&&m.stateOwner!==oldWallpaperWake.stateOwner));
  const edge=await page.evaluate(()=>{
   const next=visibilityTest.nativeMessages.findLast(m=>m.type==='wallpaper-ready'&&m.resumeGeneration===1);
   const dropped=visibilityTest.droppedNativeReplies();visibilityTest.dropNativeReplies(false);
   visibilityTest.receive(next);
   return {owner:next.stateOwner,generation:next.resumeGeneration,dropped,visible:visibilityTest.sent.filter(m=>m.command==='wallpaper.context'&&m.visible).slice(-2)};
  });
  check(edge.owner!==known.owner&&edge.generation===1&&known.generation===50&&edge.dropped>known.dropped,'new real Host wake is the first reply delivered after replacement');
  const requested=edge.visible.filter(m=>m.requestReady).at(-1);
  const count=await page.evaluate(()=>visibilityTest.sent.filter(m=>m.command==='wallpaper.context'&&m.visible).length);
  check(count===known.visibleCount+1&&requested?.accepted===true,'lower owner generation must trigger exactly one fresh acceptance request: '+JSON.stringify({before:known.visibleCount,after:count,oldGeneration:known.generation,newGeneration:edge.generation}));
  const seq=requested.contextSeq;
  await page.waitForFunction(({owner,seq})=>{const video=document.querySelector('video');return visibilityTest.nativeMessages.some(m=>m.type==='wallpaper-ready'&&m.stateOwner===owner&&m.contextSeq===seq)&&video&&video!==oldWallpaperVideo&&new URL(video.src).searchParams.get('token')==='b'.repeat(64)&&video.dataset.ymccPrepared==='true'&&!video.paused;},{owner:edge.owner,seq});
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===1&&visibilityTest.nativeCounters.ensures===0),'correlated new owner resumes one cached decoder');
  await page.evaluate(()=>{visibilityTest.setting(false);});await page.waitForFunction(owner=>visibilityTest.sourceNodes()===0&&visibilityTest.lastNativeReady()?.stateOwner===owner&&visibilityTest.lastNativeReady()?.enabled===false,edge.owner);
  const offCount=await page.evaluate(()=>visibilityTest.sent.filter(m=>m.command==='wallpaper.context'&&m.visible).length);
  await page.evaluate(()=>visibilityTest.receive(oldWallpaperWake));
  await page.waitForTimeout(75);
  const afterStale=await page.evaluate(()=>({sources:visibilityTest.sourceNodes(),visibleCount:visibilityTest.sent.filter(m=>m.command==='wallpaper.context'&&m.visible).length}));
  check(afterStale.sources===0&&afterStale.visibleCount===offCount,'late old owner wake must not revive saved OFF or send another request: '+JSON.stringify({offCount,afterStale}));
  check(errors.length===0,'handoff and OFF raise no browser errors');
  return {case:'current-host-replaced-first-legacy-wake-hint',known,edge:{owner:edge.owner,generation:edge.generation,dropped:edge.dropped},newVisibleRequests:count-known.visibleCount,seq,afterStale,offCount,checks,offlineWAN,blockedExternalRequests,errors};
 };
 if(ownerWakeHandoff){
  const result={ok:true,...await verifyOwnerWakeHandoff(),scope:'Isolated Edge with real Host/Surface, legacy resume adapter, same loopback session and real cached H264; first Host replies withheld'};
  fs.writeFileSync(out+'/owner-wake-handoff-results.json',JSON.stringify(result,null,2),{flag:'wx'});console.log(JSON.stringify(result));return;
 }
 if(activation){
  // CEF/controller focus can return without a second window-focus event.
  await page.evaluate(()=>{window.activationFocus=Object.getOwnPropertyDescriptor(document,'hasFocus');Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});window.dispatchEvent(new Event('blur'));});
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'activation: blur releases the selected source');
  await page.evaluate(()=>{document.querySelector('[data-appid="570"]').focus();});await page.waitForTimeout(80);
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'activation: background controller selection cannot grant OS focus');
  await page.evaluate(()=>{Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});document.querySelector('[data-appid="1091500"]').focus();});
  await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true',{},{timeout:3500});
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'activation: focused controller event recovers after a missing window-focus edge');
  await page.evaluate(()=>{if(activationFocus)Object.defineProperty(document,'hasFocus',activationFocus);else delete document.hasFocus;});
  if(hostChain){
   for(let n=0;n<4;n++){await page.evaluate(()=>visibilityTest.setting(false));await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);await page.evaluate(()=>visibilityTest.setting(true));await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');}
   const prior=await page.evaluate(()=>visibilityTest.lastNativeReady());
   check(prior.stateRevision>1,'activation: old owner has an advanced setting revision');
   await page.evaluate(()=>{window.priorWallpaperReady=visibilityTest.lastNativeReady();visibilityTest.restartHost();});
   await page.waitForTimeout(100);await page.locator('[data-appid="570"]').focus();
   await page.waitForFunction(()=>document.querySelector('video')?.src.includes('real-570')&&document.querySelector('video')?.dataset.ymccPrepared==='true',{},{timeout:3500});
   check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'activation: recreated YMCC wallpaper host recovers on the same socket');
   await page.evaluate(()=>visibilityTest.setting(false));await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);
   await page.evaluate(()=>visibilityTest.restartHost());await page.waitForTimeout(100);
   check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'activation: owner recreation preserves saved OFF');
   await page.evaluate(()=>visibilityTest.receive(priorWallpaperReady));await page.waitForTimeout(100);
   check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'activation: a late ON from the retired host cannot undo saved OFF');
   await page.evaluate(()=>visibilityTest.setting(true));await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true',{},{timeout:3500});
   check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'activation: ON remains usable after OFF and owner recreation');
   const restartStorm=[];
   for(let cycle=0;cycle<12;cycle++){
    const previous=await page.evaluate(()=>visibilityTest.lastNativeReady());
    await page.evaluate(()=>visibilityTest.setting(false));await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);
    await page.evaluate(previous=>{
     visibilityTest.connection({connected:false});
     // First recreated owner exits before its queued ready callback runs.
     visibilityTest.restartHost();visibilityTest.restartHost();
     visibilityTest.connection({connected:true});visibilityTest.receive(previous);
    },previous);
    await page.waitForTimeout(30);
    check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'restart storm '+cycle+': saved OFF fences retired ON and queued old owners');
    await page.evaluate(()=>visibilityTest.setting(true));
    await page.locator('[data-appid="'+(cycle%2?'1091500':'570')+'"]').focus();
    await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused,{},{timeout:3500});
    const beforeWake=await page.evaluate(()=>{window.stormVideo=document.querySelector('video');return visibilityTest.lastNativeReady();});
    await page.evaluate(generation=>visibilityTest.wake(generation),cycle+2);
    await page.waitForFunction(()=>document.querySelector('video')!==stormVideo&&document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused,{},{timeout:3500});
    await page.evaluate(previous=>visibilityTest.receive(previous),beforeWake);
    const current=await page.evaluate(()=>({sources:visibilityTest.sourceNodes(),decoded:document.querySelector('video')?.getVideoPlaybackQuality().totalVideoFrames,owner:visibilityTest.lastNativeReady()?.stateOwner,ensures:visibilityTest.nativeCounters.ensures}));
    check(current.sources===1&&current.decoded>0,'restart storm '+cycle+': current owner resumes one actual video decoder');
    check(current.owner!==previous.stateOwner,'restart storm '+cycle+': fresh owner replaces retired host');
    check(current.ensures===0,'restart storm '+cycle+': recovery reuses local cache without network preparation');
    restartStorm.push({cycle,...current});
   }
   fs.writeFileSync(out+'/restart-storm.json',JSON.stringify({cycles:restartStorm,scope:'Production wallpaper Surface Host and video player in isolated Edge; local cache and injected native IPC; no real Steam sleep/account mutation'},null,2));
   await page.locator('[data-appid="1091500"]').focus();await page.waitForFunction(()=>document.querySelector('video')?.src.includes('real-1091500')&&document.querySelector('video')?.dataset.ymccPrepared==='true');

  }else{
   await page.evaluate(()=>{visibilityTest.connection({connected:false});visibilityTest.connection({connected:true});});
   await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true',{},{timeout:3500});
   check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'activation: matching legacy frame can complete cold reconnect without a new ready push');
  }
  await page.locator('[data-appid="1091500"]').focus();await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');
 }
 // A native watch-storm rebind can arrive while this player has already
 // queued a local decoder reopen. Exercise the actual Surface/Host boundary,
 // not just the player and connection handlers in isolation.
 if(hostChain&&!before&&!wakeBefore&&!backgroundBefore&&!remountBefore){
  const handoffs=[];
  for(const [attempt,delay,newToken] of [[1,500,'c'],[2,2000,'d']]){
   if(attempt===2){await page.evaluate(()=>{window.firstRetryVideo=document.querySelector('video');firstRetryVideo.dispatchEvent(new Event('error'));});await page.waitForFunction(()=>document.querySelector('video')!==firstRetryVideo&&document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused);}
   const revoked=await page.evaluate(({delay,newToken})=>{
    const old=document.querySelector('video'),oldUrl=old.src,oldReady=visibilityTest.lastNativeReady();
    const previousSetTimeout=window.setTimeout;let late=null;
    window.setTimeout=function(run,ms,...args){if(ms===delay)late=()=>run(...args);return previousSetTimeout.call(this,run,ms,...args);};
    window.rebindOldVideo=old;old.pause();old.play=()=>new Promise((resolve,reject)=>{window.rebindOldPlayReject=reject;});old.dispatchEvent(new Event('canplay'));old.dispatchEvent(new Event('error'));
    window.setTimeout=previousSetTimeout;window.rebindLateTimer=late;window.rebindOldReady=oldReady;
    visibilityTest.connection({connected:false});
    const withdrawn={sources:visibilityTest.sourceNodes(),paused:old.paused,hasSrc:old.hasAttribute('src'),pendingPlay:typeof rebindOldPlayReject==='function',pendingReopen:typeof late==='function'};
    visibilityTest.rotateMediaToken(newToken);visibilityTest.restartHost();visibilityTest.connection({connected:true});
    return{delay,oldUrl,withdrawn};
   },{delay,newToken});
   check(revoked.withdrawn.pendingReopen&&revoked.withdrawn.pendingPlay,'rebind overlap '+attempt+': real local reopen and unresolved play exist before disconnect');
   check(revoked.withdrawn.sources===0&&revoked.withdrawn.paused&&!revoked.withdrawn.hasSrc,'rebind overlap '+attempt+': connection=false synchronously revokes the old real source');
   await page.waitForFunction(token=>document.querySelector('video')?.src.includes('token='+token.repeat(64))&&document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused,newToken);
   const oldPath=new URL(revoked.oldUrl).pathname+new URL(revoked.oldUrl).search,oldRequests=requestsByPath.get(oldPath)||0;
   await page.evaluate(()=>{rebindLateTimer();rebindOldPlayReject(Error('late old play rejection'));for(const event of ['loadedmetadata','canplay','seeked','timeupdate','error'])rebindOldVideo.dispatchEvent(new Event(event));visibilityTest.receive(rebindOldReady);});
   await page.waitForTimeout(delay+100);
   const current=await page.evaluate(token=>({sources:visibilityTest.sourceNodes(),currentToken:document.querySelector('video')?.src.includes('token='+token.repeat(64)),prepared:document.querySelector('video')?.dataset.ymccPrepared==='true',playing:document.querySelector('video')?.paused===false,frames:document.querySelector('video')?.getVideoPlaybackQuality().totalVideoFrames,oldReleased:rebindOldVideo.paused&&!rebindOldVideo.hasAttribute('src'),ensures:visibilityTest.nativeCounters.ensures}),newToken);
   check((requestsByPath.get(oldPath)||0)===oldRequests,'rebind overlap '+attempt+': late callback makes no new old-signature HTTP request');
   check(current.sources===1&&current.currentToken&&current.prepared&&current.playing&&current.frames>0,'rebind overlap '+attempt+': only the current host token resumes real H264');
   check(current.oldReleased&&current.ensures===0,'rebind overlap '+attempt+': old promise/events cannot restore old source or trigger preparation');
   handoffs.push({attempt,revoked,current,oldRequestsAfterRebind:oldRequests,oldRequestsAfterLateCallbacks:requestsByPath.get(oldPath)||0});
  }
  fs.writeFileSync(out+'/player-rebind-overlap.json',JSON.stringify({ok:true,handoffs,scope:'Actual Surface/Host/H264 with500/2000ms local reopen pending, connection withdrawal, new host/token and manual late callback/old play promise/media/Ready delivery; no real Steam account change'},null,2));
 }

 // Window blur is an admission veto even if CEF's hasFocus snapshot lags.
 // Exercise synchronous stop inside the event stack, not just the next render.
 if(!before&&!wakeBefore){
  const browserCDP=powerProbe?await browser.newBrowserCDPSession():null;
  const processCpu=async()=>browserCDP?Object.fromEntries((await browserCDP.send('SystemInfo.getProcessInfo')).processInfo.map(p=>[p.id,p])):{};
  const observe=()=>page.evaluate(()=>({sources:visibilityTest.sourceNodes(),playing:visibilityTest.nodes.filter(n=>n.hasAttribute('src')&&!n.paused).length,frames:visibilityTest.nodes.reduce((n,v)=>n+v.getVideoPlaybackQuality().totalVideoFrames,0)}));
  const measure=async()=>{const a=await processCpu(),start=performance.now(),before=await observe();await page.waitForTimeout(2500);const b=await processCpu(),after=await observe(),seconds=(performance.now()-start)/1000;let cpuSeconds=0;for(const[id,p]of Object.entries(b))if(a[id]&&a[id].type===p.type)cpuSeconds+=Math.max(0,p.cpuTime-a[id].cpuTime);return {seconds,oneCoreCpuPct:cpuSeconds/seconds*100,before,after};};
  const foreground=powerProbe?await measure():null;
  const immediate=await page.evaluate(()=>{
   window.backgroundVideo=document.querySelector('video');window.focusDescriptor=Object.getOwnPropertyDescriptor(document,'hasFocus');Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});
   window.dispatchEvent(new Event('blur'));
   return {sources:visibilityTest.sourceNodes(),paused:backgroundVideo.paused,hasSrc:backgroundVideo.hasAttribute('src'),contexts:visibilityTest.sent.length};
  });
  await page.waitForTimeout(350);
  const nativeBefore=hostChain?await page.evaluate(()=>({...visibilityTest.nativeCounters})):null;const requestCount=assetRequests,bytesBefore=servedBytes,background=powerProbe?await measure():null;
  const backgroundResult={source:{bytes:size},immediate,foreground,background,hostChain,nativeBefore,nativeAfter:hostChain?await page.evaluate(()=>({...visibilityTest.nativeCounters})):null,requestsDuringBackground:assetRequests-requestCount,bytesDuringBackground:servedBytes-bytesBefore,scope:'Own isolated Edge and real cached video; CPU time and decoded frames, not Steam CEF watts'};
  fs.writeFileSync(out+'/background-'+(backgroundBefore?'before':remountBefore?'remount-before':'after')+(process.argv.includes('--4k')?'-4k':'')+'.json',JSON.stringify(backgroundResult,null,2));
  if(backgroundBefore){check(immediate.sources>0&&!immediate.paused,'baseline reproduces background playback under stale focus');console.log(JSON.stringify(backgroundResult));return;}
  check(immediate.sources===0&&immediate.paused&&!immediate.hasSrc,'window blur synchronously releases video even with stale hasFocus=true');
  if(!remountBefore)check(await page.evaluate(()=>visibilityTest.sent.filter(m=>m.command==='wallpaper.context'&&m.accepted).at(-1)?.visible===false),'background visibility reaches host before wallpaper passive demand closes');
  if(hostChain){const nativeAfter=await page.evaluate(()=>({...visibilityTest.nativeCounters}));check(nativeAfter.lookups===nativeBefore.lookups&&nativeAfter.ensures===nativeBefore.ensures&&nativeAfter.inventories===nativeBefore.inventories,'actual host performs no media reads, preparation or inventory work during background wait');}
  if(powerProbe){check(background.before.sources===0&&background.after.sources===0&&background.after.playing===0,'background has no source or playing decoder');check(background.after.frames===background.before.frames,'background decodes no new video frames');check(backgroundResult.requestsDuringBackground===0,'background generates no video HTTP requests');}
  if(hostChain){const before=await page.evaluate(()=>({...visibilityTest.nativeCounters}));await page.evaluate(()=>visibilityTest.wake(1));await page.waitForTimeout(100);const after=await page.evaluate(()=>({...visibilityTest.nativeCounters}));check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'actual host wake cannot start a background source');check(after.lookups===before.lookups&&after.ensures===before.ensures&&after.inventories===before.inventories,'actual host wake performs no read or scan before fresh foreground proof');}
  await page.evaluate(()=>{
   document.querySelector('[data-appid="570"]').dispatchEvent(new FocusEvent('focusin',{bubbles:true}));
   const latest=visibilityTest.sent.filter(m=>m.command==='wallpaper.context').at(-1);visibilityTest.extra({type:'wallpaper',enabled:true,contextSeq:latest.contextSeq,appId:latest.appId,entry:{assetId:'late',revision:'1',bindingRevision:1,kind:'video',url:location.origin+'/asset/late.mp4?token='+'a'.repeat(64)}});
   for(const event of ['canplay','loadeddata','seeked','timeupdate'])backgroundVideo.dispatchEvent(new Event(event));
  });
  await page.waitForTimeout(100);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'background card focus, late frame and readiness cannot revive decoder');
  await page.evaluate(()=>{if(focusDescriptor)Object.defineProperty(document,'hasFocus',focusDescriptor);else delete document.hasFocus;window.dispatchEvent(new Event('focus'));});
  await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video').paused);
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'foreground return restarts only the selected cached source');
  await page.evaluate(()=>{const v=document.querySelector('video');window.visibilityDescriptor=Object.getOwnPropertyDescriptor(document,'visibilityState');Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'hidden'});document.dispatchEvent(new Event('visibilitychange'));window.hiddenImmediate={sources:visibilityTest.sourceNodes(),paused:v.paused,hasSrc:v.hasAttribute('src')};});
  check(await page.evaluate(()=>hiddenImmediate.sources===0&&hiddenImmediate.paused&&!hiddenImmediate.hasSrc),'visibility hidden synchronously detaches video source');
  await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));document.querySelector('[data-appid="1091500"]').dispatchEvent(new FocusEvent('focusin',{bubbles:true}));});await page.waitForTimeout(80);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'focus while minimized never resumes video');
  await page.evaluate(()=>{if(visibilityDescriptor)Object.defineProperty(document,'visibilityState',visibilityDescriptor);else delete document.visibilityState;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));});await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');
  await page.evaluate(()=>{window.dispatchEvent(new Event('blur'));visibilityTest.extra({type:'wallpaper-ready',enabled:false});window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(80);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'OFF set while background remains OFF after foreground return');await page.evaluate(()=>visibilityTest.extra({type:'wallpaper-ready',enabled:true}));await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');
  for(let n=0;n<4;n++){await page.evaluate(()=>{window.dispatchEvent(new Event('blur'));document.dispatchEvent(new Event('resume'));});await page.waitForTimeout(30);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'lifecycle resume alone cannot override a background blur');await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'rapid foreground cycles retain one decoder');}
 }
 if(!before&&!wakeBefore){
  await page.evaluate(()=>{window.remountFocusDescriptor=Object.getOwnPropertyDescriptor(document,'hasFocus');Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>true});window.dispatchEvent(new Event('blur'));visibilityTest.mount('570');});await page.waitForTimeout(250);
  const rebuilt=await page.evaluate(()=>({sources:visibilityTest.sourceNodes(),latest:visibilityTest.sent.filter(m=>m.command==='wallpaper.context').at(-1)}));fs.writeFileSync(out+'/remount-'+(remountBefore?'before':'after')+'.json',JSON.stringify(rebuilt,null,2));
  if(remountBefore){check(rebuilt.sources>0,'old component-local latch must reproduce background remount playback');console.log(JSON.stringify({confirmedGap:true,...rebuilt}));return;}
  check(rebuilt.sources===0&&rebuilt.latest?.visible===false,'remount preserves window blur across components');
  await page.evaluate(()=>{visibilityTest.connection({connected:false});visibilityTest.extra({type:'wallpaper-ready',enabled:true,resumeGeneration:50});visibilityTest.connection({connected:true});visibilityTest.extra({type:'wallpaper-ready',enabled:true,resumeGeneration:1});});await page.waitForTimeout(100);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'background reconnect and native resume cannot override the window veto');
  const quiet=await page.evaluate(()=>visibilityTest.sent.length);await page.waitForTimeout(250);check(await page.evaluate(n=>visibilityTest.sent.length===n,quiet),'background reconnect settles without repeated context work');
  await page.evaluate(()=>{if(remountFocusDescriptor)Object.defineProperty(document,'hasFocus',remountFocusDescriptor);else delete document.hasFocus;window.dispatchEvent(new Event('focus'));});await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'foreground after reconnect restores one selected source');
  const routeStart=await page.evaluate(()=>visibilityTest.sent.length);await page.evaluate(()=>visibilityTest.mount('570'));await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');const routeHandoff=await page.evaluate(start=>visibilityTest.sent.slice(start).filter(m=>m.command==='wallpaper.context'&&m.accepted).map(m=>m.visible),routeStart);check(routeHandoff[0]===false&&routeHandoff.at(-1)===true,'route teardown reaches host before demand removal and next foreground route');
  await page.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.focusReturnDescriptor=Object.getOwnPropertyDescriptor(document,'hasFocus');Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(50);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'focus event waits for actual positive document focus');
  await page.evaluate(()=>{if(focusReturnDescriptor)Object.defineProperty(document,'hasFocus',focusReturnDescriptor);else delete document.hasFocus;document.querySelector('[data-appid="570"]').dispatchEvent(new FocusEvent('focusin',{bubbles:true}));});await page.waitForTimeout(180);check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'later actual card focus recovers a delayed positive foreground snapshot');
  await page.evaluate(()=>{document.dispatchEvent(new Event('freeze'));visibilityTest.mount('1091500');});await page.waitForTimeout(180);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'remount preserves frozen document state');await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(60);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'window focus cannot override a document freeze');await page.evaluate(()=>document.dispatchEvent(new Event('resume')));await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');
 }
 if(!before&&!wakeBefore){
  const stale=await page.evaluate(()=>{const latest=visibilityTest.sent.filter(m=>m.command==='wallpaper.context').at(-1),v=document.querySelector('video');return {type:'wallpaper',enabled:true,contextSeq:latest.contextSeq,appId:latest.appId,entry:{assetId:'real-'+latest.appId,revision:'1',bindingRevision:1,kind:'video',url:v.src,playback:{start:8,end:38,fit:'cover'}}};});
  await page.evaluate(msg=>visibilityTest.extra({...msg,enabled:false,entry:null}),stale);await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);await page.evaluate(msg=>visibilityTest.extra(msg),stale);await page.waitForTimeout(180);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'late same-context video frame cannot override an OFF output');
  await page.evaluate(()=>visibilityTest.extra({type:'wallpaper-ready',enabled:true}));await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'only a fresh authoritative ON handshake restores the source');
  if(hostChain){const old=await page.evaluate(()=>visibilityTest.lastNativeReady());await page.evaluate(()=>visibilityTest.setting(false));await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);await page.evaluate(msg=>visibilityTest.extra(msg),old);await page.waitForTimeout(100);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'older authoritative state revision cannot re-enable OFF');await page.evaluate(()=>visibilityTest.setting(true));await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');}

 }
 if(!before){
  await page.evaluate(()=>{window.disabledVideo=document.querySelector('video');visibilityTest.extra({type:'wallpaper-ready',enabled:false});});
  await page.waitForFunction(()=>visibilityTest.sourceNodes()===0&&!document.querySelector('[data-ymcc-wallpaper-surface]'));
  check(await page.evaluate(()=>disabledVideo.paused&&!disabledVideo.hasAttribute('src')),'OFF pauses and releases the actual video source');
  check(await page.locator('.native-home').evaluate(n=>!n.hasAttribute('data-ymcc-wallpaper-ready')&&!n.hasAttribute('data-ymcc-wallpaper-target')),'OFF restores native static background without leftover overrides');
  await page.locator('[data-appid="570"]').focus();await page.waitForTimeout(100);
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'changing games while OFF does not create a decoder');
  await page.evaluate(()=>visibilityTest.extra({type:'wallpaper-ready',enabled:true}));
  await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');
  check(await page.locator('video').evaluate(n=>!n.paused),'ON resumes the selected game without another card movement');
  await page.locator('[data-appid="1091500"]').focus();await page.waitForFunction(()=>document.querySelector('video')?.src.includes('real-1091500')&&document.querySelector('video')?.dataset.ymccPrepared==='true');
 }

 if(!before){
 for(let cycle=0;cycle<3;cycle++){
  await page.evaluate(()=>{window.sleepVideo=document.querySelector('video');document.dispatchEvent(new Event('freeze'));});
  await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);
  check(await page.evaluate(()=>sleepVideo.paused&&!sleepVideo.hasAttribute('src')),'freeze releases decoder cycle '+cycle);
  await page.evaluate(()=>document.dispatchEvent(new Event('resume')));
  await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video')?.paused);
  check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'resume restores only current video without focus change cycle '+cycle);
 }
 await page.evaluate(()=>{window.pageHiddenVideo=document.querySelector('video');window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));});
 await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);
 check(await page.evaluate(()=>pageHiddenVideo.paused),'bfcache pagehide stops playback immediately');
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
 await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true'&&!document.querySelector('video')?.paused);
 check(await page.evaluate(()=>visibilityTest.sourceNodes()===1),'persisted pageshow restores selected cached wallpaper');
 await page.evaluate(()=>{window.beforeNativeWake=document.querySelector('video');visibilityTest.extra({type:'wallpaper-ready',enabled:true,resumeGeneration:2});});
 await page.waitForFunction(()=>document.querySelector('video')!==beforeNativeWake&&document.querySelector('video')?.dataset.ymccPrepared==='true');
 check(await page.evaluate(()=>beforeNativeWake.paused&&!beforeNativeWake.hasAttribute('src')),'committed wake rebuilds decoder even without a visibility event');
 const wakeContexts=await page.evaluate(()=>visibilityTest.sent.length);
 await page.evaluate(()=>{visibilityTest.extra({type:'wallpaper-ready',enabled:true,resumeGeneration:2});visibilityTest.extra({type:'wallpaper-ready',enabled:true,resumeGeneration:1});});
 await page.waitForTimeout(50);
 check(await page.evaluate(()=>visibilityTest.sent.length)===wakeContexts,'duplicate and old wake signals do no work');
 await page.evaluate(()=>{visibilityTest.extra({type:'wallpaper-ready',enabled:false});document.dispatchEvent(new Event('freeze'));document.dispatchEvent(new Event('resume'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});
 await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);
 check(await page.locator('video').count()===0,'OFF survives freeze resume and bfcache without video creation');await page.evaluate(()=>{visibilityTest.extra({type:'wallpaper-ready',enabled:true,resumeGeneration:1});visibilityTest.extra({type:'wallpaper-ready',enabled:true,resumeGeneration:2});});await page.waitForTimeout(180);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'stale or duplicate native wake handshake cannot override saved OFF');
 await page.evaluate(()=>visibilityTest.extra({type:'wallpaper-ready',enabled:true}));
 await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');

 await page.evaluate(()=>{const latest=[...visibilityTest.sent].reverse().find(value=>value.command==='wallpaper.context');window.beforeTokenRefresh=document.querySelector('video');visibilityTest.extra({type:'wallpaper',enabled:true,contextSeq:latest.contextSeq,appId:latest.appId,entry:{assetId:'real-'+latest.appId,revision:'1',bindingRevision:1,kind:'video',url:location.origin+'/asset/real-'+latest.appId+'.mp4?token='+'b'.repeat(64),playback:{start:8,end:38,fit:'cover'}}});});
 await page.waitForFunction(()=>document.querySelector('video')!==beforeTokenRefresh&&document.querySelector('video')?.dataset.ymccPrepared==='true');
 check(await page.locator('video').evaluate(node=>node.src.includes('token='+'b'.repeat(64))),'refreshed asset URL replaces old source even with identical asset revision');
 }
 const beforeHide=await page.locator('video').evaluate(v=>{window.previousVideo=v;return {time:v.currentTime,frames:v.getVideoPlaybackQuality().totalVideoFrames}});await page.locator('.native-home').evaluate(n=>n.style.transform='translateY(200vh)');await page.waitForTimeout(500);const hidden=await page.evaluate(()=>({nodes:visibilityTest.sourceNodes(),paused:previousVideo.paused,hasSrc:previousVideo.hasAttribute('src'),frames:previousVideo.getVideoPlaybackQuality().totalVideoFrames,time:previousVideo.currentTime}));if(before){fs.writeFileSync(out+'/visibility-before.json',JSON.stringify({beforeHide,hidden,confirmedGap:hidden.nodes>0&&!hidden.paused},null,2));console.log(JSON.stringify({beforeHide,hidden}));return;}check(hidden.nodes===0&&hidden.paused&&!hidden.hasSrc,'offscreen background stops selected and predictive decoders');check(await page.locator('[data-ymcc-wallpaper-surface]').count()===0,'offscreen background removes portal');const sent=await page.evaluate(()=>visibilityTest.sent.length);await page.waitForTimeout(700);check(await page.evaluate(n=>visibilityTest.sent.length===n,sent),'offscreen wait adds no context or neighbor polling');
 await page.locator('.native-home').evaluate(n=>n.style.transform='');await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');check(await page.locator('video').evaluate(v=>!v.paused),'returning background resumes the same cached selection');check(await page.evaluate(()=>visibilityTest.sent.filter(m=>m.command==='wallpaper.context').at(-1).appId==='1091500'),'offscreen return preserves exact selected game');
 await page.locator('.native-home').evaluate(n=>n.style.display='none');await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'CSS hidden cached route releases every decoder');await page.locator('.native-home').evaluate(n=>n.style.display='');await page.waitForFunction(()=>document.querySelector('video')?.dataset.ymccPrepared==='true');check(await page.locator('video').evaluate(v=>!v.paused),'CSS route restore self recovers without timer');
 if(hostChain){const before=await page.evaluate(()=>{window.chainWakeVideo=document.querySelector('video');return {...visibilityTest.nativeCounters};});await page.evaluate(()=>visibilityTest.wake(100));await page.waitForFunction(()=>document.querySelector('video')!==chainWakeVideo&&document.querySelector('video')?.dataset.ymccPrepared==='true');const after=await page.evaluate(()=>({...visibilityTest.nativeCounters}));check(after.lookups===before.lookups+1&&after.ensures===before.ensures,'native committed wake obtains one fresh renderer context and reuses its cache');}
 await page.evaluate(()=>visibilityTest.dispose());await page.waitForFunction(()=>visibilityTest.sourceNodes()===0);check(await page.evaluate(()=>visibilityTest.sourceNodes()===0),'unload releases selected and predicted source');await page.evaluate(()=>visibilityTest.reactRoot.unmount());const afterDispose=await page.evaluate(()=>visibilityTest.sent.length);await page.evaluate(()=>{document.dispatchEvent(new Event('freeze'));document.dispatchEvent(new Event('resume'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});check(await page.evaluate(()=>visibilityTest.sent.length)===afterDispose,'disposed lifecycle listeners cannot revive playback');check(errors.length===0,'visibility transitions produce no browser exceptions');const result={ok:true,offlineWAN,blockedExternalRequests,loopbackRequests,checks,beforeHide,hidden,errors,hostChain,nativeCounters:hostChain?await page.evaluate(()=>({...visibilityTest.nativeCounters})):null,scope:'actual production Surface and WallpaperPlayers, React18 and real cached H264 in isolated Edge; offscreen/display-none/reappear/unload; no live Steam mutation or watt claim'};fs.writeFileSync(out+(process.argv.includes('--4k')?'/visibility-after-4k.json':'/visibility-after.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));}catch(error){fs.writeFileSync(out+'/browser-failure.json',JSON.stringify({error:String(error),browserConsole,state:await page.evaluate(()=>({counters:window.visibilityTest?.nativeCounters,messages:window.visibilityTest?.nativeMessages?.slice(-20),sent:window.visibilityTest?.sent?.slice(-35),sources:window.visibilityTest?.sourceNodes(),videos:[...document.querySelectorAll('video')].map(v=>({ready:v.readyState,paused:v.paused,error:v.error?.message})),visibility:document.visibilityState,focused:document.hasFocus()})).catch(()=>null)},null,2));throw error;}finally{for(const response of staticPending.values())if(!response.writableEnded)response.end();staticPending.clear();await browser.close();await new Promise(r=>server.close(r));}})();
