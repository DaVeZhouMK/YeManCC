import fs from'node:fs';import path from'node:path';import{createRequire}from'node:module';import{strict as assert}from'node:assert';
const dcPower=process.argv.includes('--dc-power'),editorCover=process.argv.includes('--editor-cover');
if(editorCover&&(!process.argv.includes('--app-player')||dcPower))throw Error('editor cover requires only original app-player group');
if(dcPower&&process.argv.includes('--app-player'))throw Error('select only one directed group');
for(let i=3;i<process.argv.length;i++){if(process.argv[i]==='--app-source'){if(!process.argv[++i])throw Error('--app-source requires a path');}else if(!['--app-player','--dc-power','--editor-cover'].includes(process.argv[i]))throw Error('unknown selection: '+process.argv[i]);}
const project=path.resolve(import.meta.dirname,'..'),out=process.argv[2];if(!out)throw Error('output directory required');const require=createRequire(project+'/package.json'),{build}=require('esbuild');
function sharedBindingHelpers(){
 const ts=require('typescript'),file=project+'/src/bridge/sharedGameMedia.ts';
 const source=ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true);
 const functions=['hasWallpaperBinding','gameMediaPairComplete'].map(name=>{
  const fn=source.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text===name);
  assert(fn,name);return fn.getText(source);
 });
 return require('esbuild').transformSync(functions.join('\n'),{loader:'ts'}).code;
}
const bindingMock=sharedBindingHelpers();

// Extend the original consumer with the actual App.vue playback handlers. Only
// DOM/media/clock/IPC boundaries are inert; the handler bodies and template
// error binding come from the selected production source, including negatives.
if(dcPower||process.argv.includes('--app-player')){
 const ts=require('typescript'),crypto=require('node:crypto');fs.mkdirSync(out,{recursive:true});
 const at=process.argv.indexOf('--app-source'),appPath=at>=0?path.resolve(process.argv[at+1]):project+'/src/App.vue';
 const app=fs.readFileSync(appPath,'utf8'),script=app.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)?.[1];assert.ok(script,'App script missing');
 const tree=ts.createSourceFile('App.ts',script,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS),names=new Set(['reconcileBackgroundVideo','onBackgroundVideoError','onBackgroundVideoMediaError','scheduleSharedBackgroundRetry','onBackgroundVideoPlaying','clearBackgroundRetry','suspendBackgroundVideo','dynamicBackgroundAllowed','cancelFactoryVideoStart']);
 const originalFallback=tree.statements.some(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='recoverDynamicBackgroundOriginal');
 if(originalFallback)names.add('recoverDynamicBackgroundOriginal');
 if(tree.statements.some(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='currentBackgroundVideoEvent'))names.add('currentBackgroundVideoEvent');
 const windowVisibility=!dcPower&&!editorCover;
 if(windowVisibility)names.add('resumeAfterBackgroundHold');
 if(windowVisibility)for(const name of ['pauseBackgroundVideoForWindow','onBackgroundVisibilityChange','onBackgroundWindowHidden','onBackgroundWindowShown','shouldSuspendBackgroundVideo','resumeBackgroundVideo','onBackgroundVideoLoaded','onBackgroundVideoTimeUpdate','onBackgroundVideoCanPlay','onBackgroundVideoPause'])names.add(name);
 if(tree.statements.some(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='backgroundVideoShouldPlay'))names.add('backgroundVideoShouldPlay');
 const factoryGate=tree.statements.some(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='onBackgroundWindowActivation');
 if(factoryGate)for(const name of ['backgroundVideoPlaybackEligible','onBackgroundWindowActivation'])names.add(name);
 const windowFocusGate=tree.statements.some(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='onBackgroundFocusChanged');
 if(windowFocusGate)names.add('onBackgroundFocusChanged');
 names.add('samePausePosition');
 names.add('cancelDynamicPauseTimer');
 if(editorCover)for(const name of ['acquireControllerEditorBackgroundHold','resumeAfterBackgroundHold','onBackgroundVideoPause','onBackgroundVideoCanPlay'])names.add(name);
 if(dcPower)for(const name of ['destroyHls','invalidateBackgroundMedia','isHlsUrl','isVideoPlaybackBlockedByPower','setupBackgroundVideo','shouldSuspendBackgroundVideo','reconcileBackgroundLifecycle','resumeBackgroundVideo','onBackgroundWindowShown','scheduleBackgroundVideoResume','onBackgroundVideoPause','onBackgroundVideoCanPlay'])names.add(name);
 for(const name of names)assert.ok(tree.statements.some(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name),'production App function missing: '+name);
 const bodies=tree.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.has(n.name?.text)).map(n=>n.getText(tree)).join('\n');
 const binding=app.match(/@error="([^"]+)"/)?.[1];assert.ok(binding,'real video error binding missing');
 const visibilityApi=windowVisibility?',visibility:onBackgroundVisibilityChange,shown:onBackgroundWindowShown,hidden:onBackgroundWindowHidden,loaded:onBackgroundVideoLoaded,canPlay:onBackgroundVideoCanPlay,time:onBackgroundVideoTimeUpdate,pause:onBackgroundVideoPause':'';
 let startupForeground='';
 ts.forEachChild(tree,function find(node){
  if(ts.isIfStatement(node)&&node.expression.getText(tree)==='initialWindowState'&&ts.isBlock(node.thenStatement)){
   const seed=node.thenStatement.statements.filter(n=>ts.isIfStatement(n)&&n.getText(tree).includes('decorativeWindowForeground.value = initialWindowState.foreground'));
   if(seed.length===1)startupForeground=seed[0].getText(tree);
  }
  ts.forEachChild(node,find);
 });
 const preview=windowVisibility&&tree.statements.find(n=>ts.isExpressionStatement(n)&&ts.isCallExpression(n.expression)&&
  n.expression.expression.getText(tree)==='provide'&&n.expression.arguments[0]?.getText(tree)==='videoPreviewBackgroundHoldKey');
 const applyBody=windowVisibility?tree.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='applyBackgroundState').getText(tree):'';
 const previewApi=windowVisibility?',apply:('+applyBody+'),preview:'+preview.expression.arguments[1].getText(tree):'';
 const activationApi=previewApi+(factoryGate?',activation:onBackgroundWindowActivation':'')+(windowFocusGate?',focus:onBackgroundFocusChanged':'')+(startupForeground?',seedForeground:(initialWindowState,initialVisibilityRevision=nativeWindowVisibilityRevision)=>{'+startupForeground+'}':'');
 const make=new Function('env',ts.transpileModule('with(env){'+bodies+';return {error:(event)=>('+binding+')(event),play:reconcileBackgroundVideo,playing:onBackgroundVideoPlaying,clear:clearBackgroundRetry,suspend:suspendBackgroundVideo,allowed:dynamicBackgroundAllowed'+(editorCover?',hold:acquireControllerEditorBackgroundHold,pause:onBackgroundVideoPause,canPlay:onBackgroundVideoCanPlay':'')+(dcPower?',setup:setupBackgroundVideo,lifecycle:reconcileBackgroundLifecycle,resume:resumeBackgroundVideo,shown:onBackgroundWindowShown,scheduleResume:scheduleBackgroundVideoResume,pause:onBackgroundVideoPause,canPlay:onBackgroundVideoCanPlay,retry:scheduleSharedBackgroundRetry,epoch:()=>backgroundMediaEpoch,hls:()=>hlsInstance':'')+visibilityApi+activationApi+'};}',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText);
 const captured={key:'steam-1361510',assetId:'3b507d102803210fd2601475605a7275',bindingRevision:6,kind:'video'};
 const reports=[],tests=[];const dcRuntime=dcPower?await createDcPowerRuntime(out):null;let checks=0;const same=(a,b,m)=>{checks++;assert.deepEqual(a,b,m);};
 function fixture(options={}){let id=0;const timers=new Map(),reports=[],events=[],calls=[],ticks=[],hls=[];const ref=value=>({value});
  if(dcPower)dcRuntime.reset();
  const video={error:null,readyState:4,paused:true,ended:false,currentTime:8,src:'https://game-media.localhost/video/'+captured.assetId+'.mp4',pause(){this.paused=true;calls.push('pause');},getAttribute(k){return k==='src'&&this.src?this.src:null;},removeAttribute(k){if(k==='src'){this.src='';calls.push('remove:src');}},load(){this.error=null;calls.push('load');},play(){this.paused=false;calls.push('play');return Promise.resolve();}};
  const env={backgroundEditorPaused:ref(false),backgroundEditorHolds:new Set(),backgroundEditorPauseRevision:0,backgroundPresentationDisposed:false,wallpaperPowerPaused:ref(false),backgroundVideo:ref(video),backgroundKind:ref('video'),backgroundSource:ref('dynamic'),backgroundUrl:ref(video.src),backgroundVideoSuspended:ref(false),documentVisible:ref(true),nativeWindowVisible:ref(true),lowBatteryStatic:ref(false),videoDesired:ref(false),backgroundVideoGeneration:ref(1),backgroundMediaEpoch:1,backgroundRetryTimer:null,backgroundRetryUntil:0,sharedBackgroundRetryIdentity:'',sharedBackgroundRetryAttempts:0,activeDynamicMediaAsset:{...captured},backgroundFallbackUrls:ref([]),backgroundFallbackIndex:ref(0),dynamicBackgroundActive:ref(true),enabled:true,powerBlocked:false,activeDynamicFailurePermit:{current:()=>env.failurePermitCurrent,wire:{powerPublicationRevision:21}},failurePermitCurrent:true,failurePermits:[],sharedGameMedia:{playbackFailed(e,_demand,permit){reports.push({...e});env.failurePermits.push(permit);return Promise.resolve();}},getDynamicBackgroundConfig:()=>({enabled:env.enabled}),isVideoPlaybackBlockedByPower:()=>env.powerBlocked,invalidateBackgroundMedia:()=>++env.backgroundMediaEpoch,shouldSkipVideoReconcile:(a,b,playing)=>a===b&&(b?playing:!playing),isHlsUrl:()=>false,nextTick:async fn=>fn?.(),setupBackgroundVideo:async()=>{calls.push('setup');env.backgroundVideo.value.src=env.backgroundUrl.value;env.backgroundVideo.value.readyState=4;},scheduleBackgroundRetry:()=>calls.push('fixed-retry'),window:{setTimeout(fn,ms){timers.set(++id,{fn,ms});return id;},clearTimeout(n){timers.delete(n);},dispatchEvent(e){events.push(e);}},console:{warn(){}},CustomEvent:globalThis.CustomEvent};
  env.backgroundPlayAttempt=0;
  video.dataset={get backgroundGeneration(){return String(env.backgroundVideoGeneration.value);}};
  if(dcPower){
   Object.defineProperty(env.wallpaperPowerPaused,'value',{get:()=>dcRuntime.api.wallpaperPowerBlocked()});
   Object.assign(env,{backgroundVideoAutoPause:ref(false),videoPowerState:ref('desktop'),hlsInstance:null,resumeVideoTimer:null,isUiPowerReady:dcRuntime.api.isUiPowerReady,shouldSkipVideoReconcile:dcRuntime.api.shouldSkipVideoReconcile,getSharedPowerLifecycle:dcRuntime.api.getSharedPowerLifecycle});
   if(options.hls){env.backgroundUrl.value='https://fixture/TMNT.m3u8';video.src=env.backgroundUrl.value;}
   video.canPlayType=()=>'';
   class MediaHls {
    static Events={MEDIA_ATTACHED:'attached',ERROR:'error'};static isSupported(){return true;}
    constructor(){this.handlers=new Map();hls.push(this);calls.push('hls:create');}
    on(name,fn){this.handlers.set(name,fn);}emit(name,data){this.handlers.get(name)?.(name,data);}
    attachMedia(element){this.video=element;calls.push('hls:attach');this.emit('attached');}
    loadSource(url){calls.push('hls:loadSource');this.video.src=url;this.video.readyState=4;}
    destroy(){calls.push('hls:destroy');}
   }
   env.window.Hls=MediaHls;
   env.currentBackgroundHls=()=>options.loadHls?undefined:env.window.Hls;
   env.loadBackgroundHls=async()=>options.loadHls?options.loadHls(MediaHls):MediaHls;
   if(options.deferTicks)env.nextTick=fn=>new Promise(resolve=>ticks.push(resolve)).then(()=>fn?.());
  }
  video.hasAttribute=k=>video.getAttribute(k)!==null;
  Object.assign(env,{nativeWindowVisibilityRevision:0,undervoltWindowVisible:ref(true),playingWallpaperPreviews:0,softwareWebViewRendering:false,factoryBackgroundVideo:ref(false),factoryBackgroundPoster:ref(undefined),factoryVideoStartTimer:null,factoryWindowForeground:null,backgroundWindowActivation:null,decorativeWindowForeground:ref(null),
   backgroundFocusProbe:null,backgroundFocusDeferred:false,startupBackgroundFocus:null,backgroundPauseRepair:null,dynamicPauseTimer:null,deferredBackgroundRecovery:null,windowApi:{getState:async()=>null},
   document:{visibilityState:'visible',hasFocus:()=>true},queueSharedBackgroundRefresh(){},setNativeWindowVisible(){},stopDynamicBackgroundWatch(){},requestVideoPowerCheck(){},
   dynamicOriginalFallback:null,dynamicBackgroundGeneration:1,sharedMediaDirty:false,currentGame:{pid:12345,processCreated:'134372974230246308'},
   getCurrentGame:()=>env.currentGame,isCurrentGameTarget:target=>target===env.currentGame,sharedMediaRevisions:{outdated:()=>!!env.staleBinding}});
  const api=make(env);return {api,env,video,timers,reports,calls,ticks,hls,source(mode){return dcRuntime.source(mode);},async drain(){for(let n=0;n<48;n++){for(const resolve of ticks.splice(0))resolve();await Promise.resolve();}assert.equal(ticks.length,0,'bounded nextTick drain');},async fire(){const [id,t]=[...timers][0]||[];assert.ok(t,'missing owned retry');timers.delete(id);t.fn();for(let i=0;i<8;i++)await Promise.resolve();}};
 }
 async function run(name,fn){tests.push({name,fn});}
 if(windowVisibility&&startupForeground)for(const active of [true,false])await run('Focus changed during initial window read '+active,async()=>{
  const f=fixture();let reads=0;
  f.env.backgroundPlayback={value:null};
  f.env.backgroundKind.value='image';
  f.env.document.hasFocus=()=>active;
  f.env.windowApi.getState=async()=>{++reads;return {visible:true,minimized:false,foreground:active};};
  f.api.focus({type:active?'focus':'blur'});
  f.api.seedForeground({visible:true,minimized:false,foreground:!active});
  await f.drain();
  same(reads,0,'poster does not query the window');
  f.env.backgroundKind.value='video';
  f.api.loaded();f.api.canPlay();await f.drain();
  same(f.video.paused,!active,'late snapshot cannot suppress or authorize playback');
  same(reads,1,'one native check for a conflicting startup edge');
  same(f.timers.size,0,'no polling');
 });
 if(windowVisibility&&startupForeground)await run('Startup native foreground is shared by decorations and dynamic playback',async()=>{
  const f=fixture();
  f.api.seedForeground({foreground:false});
  await f.api.play();
  same(f.video.paused,true,'an inactive initial window cannot play even when DOM has focus');
  same(f.calls,[],'inactive startup does not start the decoder');
  f.api.activation({detail:{active:true}});await f.drain();
  same(f.video.paused,false,'native activation starts playback');
  f.api.seedForeground({foreground:false});await f.api.play();
  same(f.video.paused,false,'a late initial state cannot override activation');
  f.api.activation({detail:{active:false}});await f.drain();
  same(f.video.paused,true,'native deactivation pauses playback');
  const oldHost=fixture();oldHost.api.seedForeground({});await oldHost.api.play();
  same(oldHost.video.paused,false,'old hosts fall back to DOM focus until native state is known');
 });
 if(windowVisibility)for(const foreground of [true,false])await run('Stale startup foreground '+foreground+' cannot override a newer show',async()=>{
  const f=fixture(),revision=f.env.nativeWindowVisibilityRevision;
  f.env.document.hasFocus=()=>!foreground;
  f.api.shown();
  f.api.seedForeground({foreground},revision);
  await f.drain();await f.api.play();
  same(f.env.decorativeWindowForeground.value,null,'a superseded startup snapshot cannot set native activation');
  same(f.video.paused,foreground,'use current focus until a native activation arrives');
  f.api.activation({detail:{active:foreground}});await f.drain();
  same(f.video.paused,!foreground,'a current native event still wins');
 });
 if(windowVisibility)for(const stage of ['detached','replacing','current'])await run('Window media event ownership: '+stage,async()=>{
  const f=fixture(),live=stage==='current';
  const event={target:stage==='detached'?{}:f.video};
  if(stage==='replacing')f.video.dataset={backgroundGeneration:'0'};
  let ranges=0;
  f.env.backgroundPlayback={value:{start:8,end:38}};
  f.env.applyGameMediaRange=()=>{ranges++;};
  f.api.time(event);f.api.loaded(event);f.api.canPlay(event);await f.drain();
  same(ranges,live?2:0,'only the current element can apply a loop range');
  same(f.calls.filter(v=>v==='play').length,live?1:0,'only current readiness may start playback');
  f.env.videoDesired.value=true;f.video.paused=true;f.api.pause(event);
  same(f.timers.size,live?1:0,'only current pause may schedule recovery');
 });
 if(windowVisibility)for(const drift of [0,0.001])await run('Readiness cannot bypass stalled frame pause recovery'+(drift?' with clock drift':''),async()=>{
  const f=fixture();f.env.backgroundPlayback={value:null};
  await f.api.play();f.calls.length=0;
  for(let i=0;i<12;i++){
   f.video.currentTime+=drift;
   f.video.paused=true;f.api.pause({target:f.video});
   f.api.canPlay();f.api.loaded();await f.drain();
   if(f.timers.size){await f.fire();await f.drain();}
  }
  same(f.calls.filter(c=>c==='play').length,2,'readiness shares the same restart budget');
  same(f.timers.size,0,'no timer after exhaustion');
  f.video.currentTime+=1;f.api.canPlay();await f.drain();
  same(f.video.paused,false,'readiness after progress can restart playback');
 });
 if(windowVisibility)await run('Repeated pause at a stalled dynamic frame stays bounded',async()=>{
  const f=fixture();await f.api.play();f.calls.length=0;
  for(let i=0;i<12;i++){
   f.video.paused=true;f.api.pause({target:f.video});
   if(f.timers.size){await f.fire();await f.drain();}
  }
  same(f.calls.filter(c=>c==='play').length,2,'two automatic restarts at a stuck frame');
  same(f.timers.size,0,'stalled playback cannot leave a polling timer');
  f.api.activation({detail:{active:false}});await f.drain();
  f.api.activation({detail:{active:true}});await f.drain();
  same(f.video.paused,false,'refocus can start the stalled video');
  f.video.paused=true;f.api.pause({target:f.video});
  same(f.timers.size,1,'refocus restores recovery even at the same frame');
  await f.fire();await f.drain();
  same(f.video.paused,false,'same frame recovers after refocus');
  f.video.currentTime+=1;f.video.paused=true;f.api.pause({target:f.video});
  await f.fire();await f.drain();
  same(f.video.paused,false,'new progress permits a later repair');
 });
 if(windowVisibility)for(const advanced of [false,true])await run('Stalled sidebar spontaneous playback '+advanced,async()=>{
  const f=fixture();await f.api.play();
  for(let i=0;i<3;i++){
   f.video.paused=true;f.api.pause({target:f.video});
   if(f.timers.size){await f.fire();await f.drain();}
  }
  same(f.video.paused,true,'same frame exhausted');
  f.calls.length=0;
  f.video.paused=false;f.api.playing({target:f.video});
  if(advanced)f.video.currentTime+=1;
  f.video.paused=true;f.api.pause({target:f.video});
  same(f.timers.size,Number(advanced),'only real progress allows a new pause repair');
  if(advanced){await f.fire();await f.drain();}
  same(f.video.paused,!advanced,'advanced playback can recover without refocus');
  same(f.calls.filter(c=>c==='play').length,Number(advanced),'one restart, no stalled replay');
 });
 if(windowVisibility)for(const refocus of [true,false])await run('Stalled sidebar same-turn reactivation '+refocus,async()=>{
  const f=fixture(),activate=active=>f.api.activation({detail:{active}});
  activate(true);await f.drain();
  for(let i=0;i<3;i++){
   f.video.paused=true;f.api.pause({target:f.video});
   if(f.timers.size){await f.fire();await f.drain();}
  }
  same(f.video.paused,true,'same frame exhausted');
  f.calls.length=0;
  if(refocus)activate(false);
  for(let i=0;i<8;i++)activate(true);
  await f.drain();
  same(f.video.paused,!refocus,'only a real foreground transition restores playback');
  same(f.calls.filter(c=>c==='play').length,Number(refocus),'one restart per transition');
  same(f.timers.size,0,'no recurring work');
 });
 if(windowVisibility)for(const mode of ['resumed','replaced','current','self-resumed'])await run('Queued pause recovery: '+mode,async()=>{
  const f=fixture();await f.api.play();f.calls.length=0;
  if(mode!=='resumed')f.video.paused=true;
  f.api.pause({target:f.video});
  if(mode==='resumed'){
   same(f.env.videoDesired.value,true,'late pause cannot reset playback intent');
   same(f.timers.size,0,'no timer for an advancing video');return;
  }
  same(f.timers.size,1,'current pause schedules recovery');
  if(mode==='self-resumed')f.video.paused=false;
  if(mode==='replaced'){
   f.env.backgroundMediaEpoch++;
   f.env.backgroundVideo.value={...f.video};
  }
  await f.fire();await f.drain();
  same(f.calls,mode==='current'?['play']:[],'only the paused selection can be restarted');
  same(f.timers.size,0,'no recurring pause repair');
  if(mode==='self-resumed'){
   same(f.env.videoDesired.value,true,'self-resume preserves future pause recovery');
   f.video.paused=true;f.api.pause({target:f.video});await f.fire();await f.drain();
   same(f.calls,['play'],'next real pause restarts once');
  }
 });
 if(windowVisibility)for(const mode of ['game','internal','timeout'])await run('Pause during pending blur confirmation: '+mode,async()=>{
  const f=fixture();let reads=0,release;
  f.env.windowApi.getState=()=>{++reads;return new Promise(resolve=>release=resolve);};
  f.api.activation({detail:{active:true}});await f.drain();f.calls.length=0;
  f.env.document.hasFocus=()=>false;f.api.focus({type:'blur'});await f.drain();
  f.video.paused=true;f.api.pause({target:f.video});
  f.api.canPlay({target:f.video});await f.drain();
  same(f.video.paused,true,'readiness must wait for the pending window check');
  same(f.timers.size,0,'pause while awaiting foreground needs no retry timer');
  same(reads,1,'reuse the first window check');
  release(mode==='timeout'?null:{visible:true,minimized:false,foreground:mode==='internal'});
  await f.drain();
  same(f.calls.filter(c=>c==='play').length,mode==='internal'?1:0,'only confirmed foreground restarts');
 });
 if(windowVisibility)for(const mode of ['game','internal','timeout'])await run('Blur while pause retry is pending: '+mode,async()=>{
  const f=fixture();let reads=0,release;
  f.env.windowApi.getState=()=>{++reads;return new Promise(resolve=>release=resolve);};
  f.api.activation({detail:{active:true}});await f.drain();f.calls.length=0;
  f.video.paused=true;f.api.pause({target:f.video});
  const late=[...f.timers.values()][0].fn;
  f.env.document.hasFocus=()=>false;f.api.focus({type:'blur'});await f.drain();
  late();await f.drain();
  same(f.video.paused,true,'old recovery cannot start video during blur');
  same(f.timers.size,0,'pending pause timer cancelled');
  same(reads,1,'single window confirmation');
  release(mode==='timeout'?null:{visible:true,minimized:false,foreground:mode==='internal'});
  await f.drain();
  same(f.calls.filter(c=>c==='play').length,mode==='internal'?1:0,'only verified internal focus can restart');
 });
 if(windowVisibility)for(const mode of ['preview','playing','hidden','inactive'])await run('Cancel redundant pause wake: '+mode,async()=>{
  const f=fixture();await f.api.play();f.calls.length=0;
  f.video.paused=true;f.api.pause({target:f.video});
  same(f.timers.size,1,'one recovery pending');
  const late=[...f.timers.values()][0].fn;
  let release;
  if(mode==='preview')release=f.api.preview();
  if(mode==='playing'){f.video.paused=false;f.api.playing({target:f.video});}
  if(mode==='hidden')f.api.hidden();
  if(mode==='inactive')f.api.activation({detail:{active:false}});
  await f.drain();
  same(f.timers.size,0,'obsolete timer removed');
  late();await f.drain();
  same(f.calls.filter(c=>c==='play').length,0,'stale wake is inert');
  if(release){release();await f.drain();same(f.video.paused,false,'preview release resumes');}
  if(mode==='playing')same(f.env.videoDesired.value,true,'self-resume restores playback intent');
 });
 if(windowVisibility)await run('Self-resumed video canplay before playing avoids duplicate play',async()=>{
  const f=fixture();await f.api.play();f.calls.length=0;
  f.video.paused=true;f.api.pause({target:f.video});
  same(f.timers.size,1,'pause schedules one recovery');
  f.video.paused=false;f.api.canPlay({target:f.video});await f.drain();
  same(f.calls.filter(c=>c==='play').length,0,'already running video needs no play request');
  same(f.timers.size,0,'recovery wake cancelled');
  same(f.env.videoDesired.value,true,'intent reflects actual playback');
  f.api.playing({target:f.video});await f.drain();
  same(f.calls.filter(c=>c==='play').length,0,'later playing event remains passive');
 });
 if(windowVisibility)for(const active of [true,false])await run('Covered error waits for preview foreground confirmation '+active,async()=>{
  const f=fixture();let confirm;
  f.env.windowApi.getState=()=>new Promise(resolve=>confirm=resolve);
  f.api.activation({detail:{active:true}});await f.drain();
  const release=f.api.preview();
  f.video.error={code:3};f.api.error({target:f.video});
  f.env.document.hasFocus=()=>false;f.api.focus({type:'blur'});
  release();await f.drain();
  same(f.timers.size,0,'no media repair while awaiting focus');
  confirm({visible:true,minimized:false,foreground:active});await f.drain();
  same(f.timers.size,Number(active),'only confirmed foreground starts local recovery');
  same(f.reports,[],'covered error is not a shared asset failure');
  if(!active){f.api.activation({detail:{active:true}});await f.drain();}
  await f.fire();await f.drain();
  same(f.video.src,f.env.backgroundUrl.value,'foreground recovery restores the selected video');
  same(f.video.paused,false,'foreground recovery resumes playback');
  same(f.reports,[],'deferred recovery stays local');
 });
 if(windowVisibility)for(const mode of ['healthy','retry','same','inactive'])await run('Same video URL binding refresh: '+mode,async()=>{
  const f=fixture(),url=f.video.src;
  Object.assign(f.env,{backgroundPlayback:{value:null},activeDynamicMediaKey:captured.key,
   appliedBackgroundIdentity:JSON.stringify(['dynamic',true,'video',url,[]]),isFailedDynamicVariant:()=>false});
  await f.api.play();
  if(mode!=='healthy'){f.video.error={code:2};f.api.error({target:f.video});}
  const old=f.env.backgroundRetryTimer;
  if(mode==='inactive'){f.api.activation({detail:{active:false}});await f.drain();}
  const state={enabled:true,kind:'video',url,mediaKey:captured.key,mediaAssetId:captured.assetId,
   mediaBindingRevision:captured.bindingRevision+Number(mode!=='same')};
  f.api.apply(state,'dynamic');f.api.apply(state,'dynamic');await f.drain();
  if(mode==='inactive'){
   same(f.timers.size,0,'no background retry after rebinding');
   same(f.video.src,'','no background source load');
   f.api.activation({detail:{active:true}});await f.drain();
  }
  same(f.timers.size,Number(mode!=='healthy'),'only broken sources own one timer');
  if(mode==='same')same(f.env.backgroundRetryTimer,old,'matching refresh keeps original deadline');
  if(mode!=='healthy'){await f.fire();await f.drain();}
  same(f.video.src,url,'selected URL is attached');
  same(f.video.paused,false,'current binding plays');
  same(f.calls.filter(c=>c==='setup').length,Number(mode!=='healthy'),'no duplicate setup');
  if(mode!=='same')same(f.env.activeDynamicFailurePermit,null,'old mutation permit is retired');
 });
 if(windowVisibility)for(const code of [2,4])await run('Inactive retry cannot chain another load '+code,async()=>{
  const f=fixture();await f.api.play();
  f.video.error={code};f.api.error({target:f.video});
  f.api.activation({detail:{active:false}});await f.drain();await f.fire();await f.drain();
  f.calls.length=0;
  f.video.error={code};f.video.readyState=0;f.api.error({target:f.video});
  same(f.timers.size,0,'no chained retry while inactive');
  same(f.calls,[],'no background reload');
  for(let i=0;i<4;i++)f.api.activation({detail:{active:true}});
  await f.drain();same(f.timers.size,1,'one foreground retry');
  same([...f.timers.values()][0].ms,2000,'preserve backoff');
  await f.fire();await f.drain();
  same(f.video.paused,false,'foreground retry resumes playback');
  same(f.reports,[],'read failure stays local');
 });
 if(windowVisibility)for(const mode of ['game','internal','refocused'])await run('Preview blur before release: '+mode,async()=>{
  const f=fixture();let reads=0,confirm;
  f.env.windowApi.getState=()=>{++reads;return new Promise(resolve=>confirm=resolve);};
  f.api.activation({detail:{active:true}});await f.drain();
  const release=f.api.preview();f.calls.length=0;
  f.env.document.hasFocus=()=>false;f.api.focus({type:'blur'});await f.drain();
  same(reads,0,'no window query while covered');
  if(mode==='refocused'){f.env.document.hasFocus=()=>true;f.api.focus({type:'focus'});}
  release();await f.drain();
  same(f.video.paused,mode!=='refocused','unresolved blur blocks preview release');
  same(reads,mode==='refocused'?0:1,'only check unresolved focus after release');
  if(confirm)confirm({visible:true,minimized:false,foreground:mode==='internal'});
  await f.drain();
  same(f.video.paused,mode==='game','only foreground video resumes');
  same(f.timers.size,0,'no polling');
 });
 if(windowVisibility)await run('Final preview release restores a stalled background once',async()=>{
  const f=fixture();await f.api.play();
  for(let i=0;i<3;i++){
   f.video.paused=true;f.api.pause({target:f.video});
   if(f.timers.size){await f.fire();await f.drain();}
  }
  same(f.video.paused,true,'same frame recovery exhausted');
  f.calls.length=0;
  const first=f.api.preview(),second=f.api.preview();
  first();first();await f.drain();
  same(f.video.paused,true,'another preview still owns playback');
  second();second();await f.drain();
  same(f.calls.filter(c=>c==='play').length,1,'last release restarts once');
  same(f.video.paused,false,'same frame can recover after preview');
  same(f.timers.size,0,'no timer needed');
 });
 if(windowVisibility)await run('Opening and closing preview retires the interrupted background play',async()=>{
  const f=fixture(),first=Promise.withResolvers();
  const play=f.video.play;
  f.video.play=function(){this.play=play;this.paused=false;return first.promise;};
  const pending=f.api.play();await f.drain();
  const release=f.api.preview();
  same(f.video.paused,true,'preview pauses the main video');
  first.reject(Error('interrupted by preview'));
  release();
  await pending;await f.drain();
  same(f.timers.size,0,'obsolete rejection cannot arm media retry');
  same(f.video.paused,false,'main video resumes after preview');
  same(f.reports,[],'interruption does not quarantine media');
 });
 if(windowVisibility)for(const type of ['seeked','canplay'])for(const reset of [true,false])await run('Sidebar readiness during source withdrawal '+type+' reset='+reset,async()=>{
  const f=fixture();
  // WebView2 resets readiness on load. Also inject a stale readyState to
  // verify that source ownership stands independently of decoder state.
  if(reset)f.video.load=function(){this.readyState=0;this.error=null;f.calls.push('load');};
  f.api.canPlay({target:f.video,type});
  f.api.error({target:f.video});
  const pending=[...f.timers.keys()];
  same(f.video.src,'','recovery withdrew the source');
  same(f.video.readyState,reset?0:4,'explicit decoder reset behavior');
  same(pending.length,1,'one retry was scheduled');
  await f.drain();
  same(f.calls.filter(c=>c==='play'),[],'retired source cannot play before the selected retry');
  same([...f.timers.keys()],pending,'recovery retains its original wait');
 });
 if(windowVisibility)for(const type of ['loadedmetadata','seeked','canplay'])await run('Sidebar readiness before game replacement '+type,async()=>{
  const f=fixture(),old=f.video;
  f.env.backgroundPlayback={value:null};
  const ready=type==='loadedmetadata'?f.api.loaded:f.api.canPlay;
  ready({target:old,type});
  f.env.backgroundMediaEpoch++;
  f.env.backgroundVideoGeneration.value++;
  const replacement={...old,paused:true,play(){f.calls.push('new-play');this.paused=false;return Promise.resolve();}};
  f.env.backgroundVideo.value=replacement;
  await f.drain();
  same(f.calls,[],'queued readiness belongs only to the old game');
  f.api.canPlay({target:replacement,type:'canplay'});await f.drain();
  same(f.calls,['new-play'],'current video starts on its own readiness');
 });
 if(windowVisibility)for(const mode of ['ready','inactive','playing','replaced'])await run('Sidebar paused seek '+mode,async()=>{
  const f=fixture(),event={target:f.video,type:'seeked'};
  if(mode==='playing'){await f.api.play();f.calls.length=0;}
  f.video.seeking=true;
  f.api.canPlay({target:f.video,type:'canplay'});await f.drain();
  same(f.calls,[],'seek in progress must not start another play');
  same(f.timers.size,0,'waiting for seek is event driven');
  if(mode==='inactive')f.api.activation({detail:{active:false}});
  if(mode==='replaced')f.video.dataset={backgroundGeneration:'0'};
  f.video.seeking=false;
  f.api.canPlay(event);await f.drain();
  same(f.calls.filter(c=>c==='play').length,Number(mode==='ready'),'only current eligible paused node restarts');
  if(mode==='ready'){
   f.api.canPlay({target:f.video,type:'canplay'});await f.drain();
   same(f.calls,['play'],'later readiness shares the same start');
  }
  assert.match(app,/@seeked="onBackgroundVideoCanPlay"/);
 });
 if(windowVisibility)for(const late of [true,false])await run('AbortError before sidebar pause event '+late,async()=>{
  const f=fixture(),url=f.video.src,play=f.video.play;
  f.video.play=async function(){this.play=play;this.paused=true;throw Object.assign(Error('interrupted'),{name:'AbortError'});};
  await f.api.play();await f.drain();
  same(f.video.src,url,'paused decoder retains the ready source');
  same([...f.timers.values()].map(t=>t.ms),[100],'only a same-node pause recovery');
  const timer=f.env.dynamicPauseTimer;
  if(late)f.api.pause({target:f.video});
  same([...f.timers.keys()],[timer],'late pause does not replace the timer');
  await f.fire();await f.drain();
  same(f.video.paused,false,'same decoder resumes even without a pause event');
  same(f.calls,['play'],'no reload or extra play');
 });
 if(windowVisibility)for(const mode of ['stall','inactive','hidden','not-ready'])await run('Abort-first pause recovery guard '+mode,async()=>{
  const f=fixture(),url=f.video.src;
  let attempts=0;
  f.video.play=async function(){attempts++;this.paused=true;throw Object.assign(Error('interrupted'),{name:'AbortError'});};
  if(mode==='not-ready')f.video.readyState=1;
  await f.api.play();await f.drain();
  if(mode==='not-ready'){
   same(f.video.src,'','metadata alone does not prove the decoder has data');
   same([...f.timers.values()].map(t=>t.ms),[500],'normal local recovery retained');
   return;
  }
  if(mode==='inactive')f.api.activation({detail:{active:false}});
  if(mode==='hidden')f.api.hidden();
  await f.drain();
  if(mode==='stall'){
   for(let i=0;i<2;i++){await f.fire();await f.drain();}
   f.api.canPlay({target:f.video});await f.drain();
   same(f.video.src,url,'no source churn on repeated interruptions');
  }
  same(attempts,mode==='stall'?3:1,'two repairs at most and none after withdrawal');
  same(f.timers.size,0,'no idle timer');
  same(f.reports,[],'no shared failure report');
 });
 if(windowVisibility)await run('Pause followed by AbortError keeps the original decoder',async()=>{
  const f=fixture(),first=Promise.withResolvers(),url=f.video.src,play=f.video.play;
  f.video.play=function(){this.play=play;this.paused=false;return first.promise;};
  const pending=f.api.play();await f.drain();
  f.video.paused=true;f.api.pause({target:f.video});
  const original=f.env.dynamicPauseTimer;
  first.reject(Object.assign(Error('interrupted'),{name:'AbortError'}));await pending;await f.drain();
  same(f.video.src,url,'no source stripping on a known pause');
  same([...f.timers.keys()],[original],'only the original pause timer remains');
  await f.fire();await f.drain();
  same(f.video.paused,false,'same node resumes');
  same(f.calls,['play'],'no load or setup');
 });
 if(windowVisibility)for(const confirmed of [true,false])await run('Late rejection after same-node playback '+confirmed,async()=>{
  const f=fixture(),first=Promise.withResolvers(),url=f.video.src;
  f.video.play=function(){this.paused=false;return first.promise;};
  const pending=f.api.play();await f.drain();
  if(confirmed)f.api.playing({target:f.video});
  first.reject(Object.assign(Error('interrupted'),{name:'AbortError'}));await pending;await f.drain();
  same(f.timers.size,Number(!confirmed),'only unconfirmed playback needs local recovery');
  same(f.video.src,confirmed?url:'','confirmed playing video keeps its source');
  same(f.video.paused,!confirmed,'confirmed playback survives old rejection');
  same(f.reports,[],'rejection cannot quarantine shared media');
 });
 if(windowVisibility)await run('A late play rejection cannot retire a refocused game video',async()=>{
  const f=fixture(),first=Promise.withResolvers();
  const play=f.video.play;
  f.video.play=function(){this.play=play;this.paused=false;return first.promise;};
  const pending=f.api.play();await f.drain();
  f.api.activation({detail:{active:false}});await f.drain();
  same(f.video.paused,true,'foreground loss pauses the first request');
  f.api.activation({detail:{active:true}});await f.drain();
  same(f.video.paused,false,'the same video has resumed');
  first.reject(Error('interrupted by pause'));await pending;await f.drain();
  same(f.env.videoDesired.value,true,'the replacement play still owns the intent');
  same(f.video.paused,false,'the replacement remains playing');
  same(f.timers.size,0,'no unnecessary retry');
  same(f.reports,[],'no asset failure for the interrupted request');
 });
 if(windowVisibility)await run('Repeated media readiness keeps the current play request',async()=>{
  const f=fixture();let finish;
  f.env.backgroundPlayback={value:null};
  f.video.play=function(){this.paused=false;f.calls.push('play');return new Promise(resolve=>{finish=resolve;});};
  f.video.readyState=1;
  f.api.loaded();await f.drain();
  same(f.calls,['play'],'metadata starts a single request');
  f.video.readyState=4;
  for(let n=0;n<3;n++){f.api.canPlay();await f.drain();}
  same(f.calls,['play'],'canplay does not repeat an already advancing request');
  finish();await f.drain();f.api.loaded();await f.drain();
  same(f.calls,['play'],'a later metadata edge also keeps the request');
  f.video.paused=true;f.api.canPlay();await f.drain();
  same(f.calls,['play','play'],'a real pause still permits a new request');
  finish();await f.drain();
 });
 if(windowVisibility)for(const playing of [false,true])for(const mode of ['timeout','empty'])await run('Sidebar metadata blur without a window receipt: '+mode+(playing?' while playing':''),async()=>{
  const f=fixture();let reads=0;
  f.env.windowApi.getState=async()=>{++reads;if(mode==='timeout')throw Error('fixture timeout');return null;};
  f.video.readyState=playing?4:0;
  f.api.activation({detail:{active:true}});await f.drain();
  same(f.video.paused,!playing,'initial playback state');
  f.env.document.hasFocus=()=>false;f.api.focus({type:'blur'});await f.drain();
  if(playing)same(f.video.paused,true,'unconfirmed blur stops background playback');
  f.video.readyState=4;
  for(let i=0;i<4;i++){f.api.canPlay();await f.drain();}
  same(f.video.paused,true,'missing receipt cannot release an unfocused start');
  same(reads,1,'no retry from media events');
  f.env.document.hasFocus=()=>true;f.api.focus({type:'focus'});await f.drain();
  same(f.video.paused,false,'refocus restores the confirmed active window');
  same(f.timers.size,0,'no polling');
 });
 if(windowVisibility)for(const mode of ['game','internal','refocus'])await run('Sidebar blur before video metadata: '+mode,async()=>{
  const f=fixture();let reads=0,release;
  f.env.windowApi.getState=()=>{++reads;return new Promise(resolve=>release=resolve);};
  f.video.readyState=0;
  f.api.activation({detail:{active:true}});await f.drain();
  f.env.document.hasFocus=()=>false;f.api.focus({type:'blur'});
  f.video.readyState=4;f.api.canPlay();await f.drain();
  same(f.video.paused,true,'no background start while checking the window');
  same(reads,1,'single window query');
  if(mode==='refocus'){f.env.document.hasFocus=()=>true;f.api.focus({type:'focus'});await f.drain();}
  release({visible:true,minimized:false,foreground:mode==='internal'});await f.drain();
  same(f.video.paused,mode==='game','only the current foreground can start a late video');
  same(f.timers.size,0,'no polling');
 });
 if(windowVisibility)for(const mode of ['hidden','inactive','refocused'])await run('Sidebar synchronous blur superseded: '+mode,async()=>{
  const f=fixture();let reads=0;
  f.env.windowApi.getState=async()=>{++reads;return null;};
  f.api.activation({detail:{active:true}});await f.drain();
  f.env.document.hasFocus=()=>false;f.api.focus({type:'blur'});
  if(mode==='hidden')f.api.hidden();
  if(mode==='inactive')f.api.activation({detail:{active:false}});
  if(mode==='refocused'){f.env.document.hasFocus=()=>true;f.api.focus({type:'focus'});}
  await f.drain();
  same(reads,0,'superseded blur never sends native query');
  same(f.video.paused,mode!=='refocused','latest event owns playback');
  same(f.timers.size,0,'no polling');
 });
 if(windowVisibility)for(const mode of ['game','internal','refocused'])await run('Dynamic sidebar missed native blur: '+mode,async()=>{
  const f=fixture();let reads=0,release;
  f.env.windowApi.getState=()=>{++reads;return new Promise(resolve=>release=resolve);};
  f.api.activation({detail:{active:true}});await f.drain();
  same(f.video.paused,false,'video playing before focus loss');
  f.env.document.hasFocus=()=>false;
  for(let i=0;i<16;i++)f.api.focus({type:'blur'});
  await f.drain();
  same(reads,1,'one confirmation for a blur burst');
  if(mode==='refocused'){f.env.document.hasFocus=()=>true;f.api.focus({type:'focus'});}
  release({visible:true,minimized:false,foreground:mode==='internal'});await f.drain();
  same(f.video.paused,mode==='game','only a current native loss pauses playback');
  same(f.timers.size,0,'no background polling');
 });
 if(windowVisibility)for(const mode of ['game','internal','refocused'])await run('Sidebar blur while still on poster: '+mode,async()=>{
  const f=fixture();let reads=0,release;
  f.env.backgroundPlayback={value:null};
  f.env.backgroundKind.value='image';
  f.env.windowApi.getState=()=>{++reads;return new Promise(resolve=>release=resolve);};
  f.api.activation({detail:{active:true}});
  f.env.document.hasFocus=()=>false;f.api.focus({type:'blur'});await f.drain();
  same(reads,0,'no native query for poster');
  if(mode==='refocused'){f.env.document.hasFocus=()=>true;f.api.focus({type:'focus'});}
  f.env.backgroundKind.value='video';
  f.api.loaded();f.api.canPlay();await f.drain();
  same(f.video.paused,mode!=='refocused','late start waits for the current foreground');
  same(reads,mode==='refocused'?0:1,'only unresolved blur needs a read');
  if(release)release({visible:true,minimized:false,foreground:mode==='internal'});
  await f.drain();
  same(f.video.paused,mode==='game','only active windows play');
  same(f.timers.size,0,'no polling');
 });
 if(windowVisibility)for(const mode of ['active','denied','blur'])await run('Late sidebar video after focus: '+mode,async()=>{
  const f=fixture();let reads=0;
  f.env.backgroundPlayback={value:null};
  f.env.windowApi.getState=async()=>{++reads;return {visible:true,minimized:false,foreground:mode==='active'};};
  f.env.backgroundKind.value='image';
  f.api.activation({detail:{active:false}});f.api.focus({type:'focus'});await f.drain();
  same(reads,0,'no query while still showing poster');
  if(mode==='blur')f.api.focus({type:'blur'});
  f.env.backgroundKind.value='video';
  for(let i=0;i<4;i++){f.api.loaded();f.api.canPlay();await f.drain();}
  same(reads,mode==='blur'?0:1,'one deferred check only while focus is current');
  same(f.video.paused,mode!=='active','only confirmed active resumes');
  same(f.timers.size,0,'no polling while waiting for video');
 });
 if(windowVisibility)for(const mode of ['focus','show','inactive','hidden','denied','suspend','power'])await run('Dynamic sidebar foreground repair: '+mode,async()=>{
  const f=fixture();let reads=0,release;
  f.env.softwareWebViewRendering=true;
  f.env.windowApi.getState=()=>{++reads;return new Promise(resolve=>release=resolve);};
  f.api.activation({detail:{active:false}});await f.drain();
  if(mode==='show'){
   f.env.nativeWindowVisible.value=false;f.api.focus({type:'focus'});await f.drain();
   same(reads,0,'no query while hidden');f.api.shown();
  }
  if(mode!=='show')for(let i=0;i<16;i++)f.api.focus({type:'focus'});
  await f.drain();
  same(reads,1,'one native confirmation for conflicting visibility');
  same(f.video.paused,true,'no playback from DOM alone');
  if(mode==='inactive')f.api.activation({detail:{active:false}});
  if(mode==='hidden')f.api.hidden();
  if(mode==='suspend')f.api.suspend();
  if(mode==='power')f.env.powerBlocked=true;
  release({visible:true,minimized:false,foreground:mode!=='denied'});await f.drain();
  if(mode==='suspend'||mode==='power')same(f.env.decorativeWindowForeground.value,false,'old reply cannot grant foreground across power retirement');
  same(f.video.paused,!['show','focus'].includes(mode),'only current confirmed foreground can resume');
  same(f.timers.size,0,'no polling timer');
 });
 if(windowFocusGate&&windowVisibility)await run('Visible custom and dynamic wallpapers follow activation without releasing playback',async()=>{
  for(const source of ['fixed','dynamic']){
   const f=fixture(),active=value=>f.api.activation({detail:{active:value}});
   f.env.backgroundSource.value=source;
   const url=f.video.src;
   await f.api.play();same(f.video.paused,false,source+' starts with legacy focus');
   f.env.document.hasFocus=()=>false;f.api.focus();await f.drain();same(f.video.paused,true,source+' pauses on legacy blur');
   active(true);await f.drain();same(f.video.paused,false,source+' follows native activation');
   active(false);await f.drain();same(f.video.paused,true,source+' pauses on native deactivation');
   f.env.document.hasFocus=()=>true;f.api.focus();await f.drain();same(f.video.paused,true,source+' DOM focus cannot override native deactivation');
   active('true');await f.drain();same(f.video.paused,true,source+' ignores malformed activation');
   same(f.video.src,url,source+' retains the source');same(f.video.currentTime,8,source+' retains the playback position');
   active(true);await f.drain();same(f.video.paused,false,source+' resumes after native activation');
   f.api.hidden();active(true);await f.drain();same(f.video.paused,true,source+' activation cannot start a hidden video');
  }
  const f=fixture();await f.api.play();f.video.error={code:2};f.api.error({target:f.video});
  f.api.activation({detail:{active:false}});await f.drain();await f.fire();await f.drain();
  same(f.video.src,f.env.backgroundUrl.value,'an outstanding recovery may reattach the selected source');
  same(f.video.paused,true,'the recovered source stays paused while inactive');
  f.api.activation({detail:{active:true}});await f.drain();same(f.video.paused,false,'a recovered source resumes on activation');
 });
 if(factoryGate&&windowVisibility)await run('Factory video follows native foreground and rejects a late foreground grant',async()=>{
  const f=fixture(),foreground=active=>f.api.activation({detail:{active}});
  f.env.backgroundSource.value='fixed';f.env.factoryBackgroundVideo.value=true;
  f.env.factoryBackgroundPoster.value='poster';f.video.src='';
  const showState=foreground=>({visible:true,minimized:false,foreground});
  const drain=async()=>{for(let n=0;n<12;n++)await Promise.resolve();};
  let resolveState;
  f.env.windowApi={getState:async()=>showState(false)};
  await f.api.play();await f.fire();same(f.video.src,'','DOM focus alone cannot attach factory video');
  same(f.timers.size,0,'no retries when another window owns foreground');
  f.env.windowApi.getState=()=>new Promise(resolve=>{resolveState=resolve;});
  foreground(true);await drain();await f.fire();assert.equal(typeof resolveState,'function');
  foreground(false);resolveState(showState(true));await drain();
  same(f.video.src,'','late reply cannot start the video after deactivation');
  f.env.windowApi.getState=async()=>showState(true);foreground(true);await drain();await f.fire();
  same(f.video.src,f.env.backgroundUrl.value,'verified foreground attaches the video');
  same(f.video.paused,false,'video plays in foreground');
  foreground(false);await drain();same(f.video.paused,true,'native blur pauses playback');
  foreground(true);await drain();same([...f.timers.values()][0]?.ms,0,'resume reuses the existing source');
  await f.fire();same(f.video.paused,false,'native foreground resumes playback');
 });
 if(factoryGate&&windowVisibility)await run('Software WebView keeps the built-in poster without scheduling a video start',async()=>{
  const f=fixture();f.env.softwareWebViewRendering=true;
  f.env.backgroundSource.value='fixed';f.env.factoryBackgroundVideo.value=true;
  f.env.factoryBackgroundPoster.value='poster';f.video.src='';f.video.readyState=0;
  f.env.windowApi={getState:async()=>{assert.fail('no extra native foreground query');}};
  await f.api.play();f.api.activation({detail:{active:true}});f.api.focus?.();f.api.canPlay();await f.drain();
  same(f.video.src,'','factory source remains unassigned');
  same(f.video.paused,true,'no decoder start');
  same(f.timers.size,0,'no delayed foreground probe');
 });
 if(factoryGate&&windowVisibility)await run('Software WebView still plays explicit and dynamic videos',async()=>{
  for(const source of ['fixed','dynamic']){
   const f=fixture();f.env.softwareWebViewRendering=true;f.env.backgroundSource.value=source;
   f.api.activation({detail:{active:true}});await f.drain();
   same(f.video.paused,false,source+' video plays');
  }
 });
 await run('captured TMNT stale error must not poison current shared asset',()=>{const f=fixture();f.api.error({target:{error:{code:3}}});same(f.reports,[],'detached error cannot report the current TMNT asset');same(f.env.backgroundMediaEpoch,1,'detached error cannot invalidate current decoder');});
 for(const code of [1,2])await run('TMNT media interruption code '+code+' retains valid cached video',()=>{const f=fixture();f.video.error={code};f.api.error({target:f.video});same(f.reports,[],'interruption is not shared corruption');same(f.timers.size,1,'one selected recovery timer');same([...f.timers.values()][0].ms,500,'first foreground retry is prompt and owned');same(f.video.paused,true,'interrupted decoder paused');same(f.video.src,'','interrupted decoder releases source');});
 await run('play AbortError cannot persistently exclude TMNT from either consumer',async()=>{const f=fixture();f.video.play=()=>Promise.reject(Object.assign(Error('play interrupted'),{name:'AbortError'}));await f.api.play();same(f.reports,[],'play promise rejection is not proof of bad bytes');same(f.timers.size,1,'one recovery owned by current selection');});
 await run('all plain play rejections remain local',async()=>{const f=fixture();f.video.play=()=>Promise.reject(Error('renderer lost'));await f.api.play();same(f.reports,[],'plain rejection cannot mutate shared cache');same(f.timers.size,1,'rejection waits for recovery');});
 await run('retired decoder cannot quarantine shared cache under a newer Ready publication',()=>{const f=fixture();f.env.failurePermitCurrent=false;f.video.error={code:3};f.api.error({target:f.video});same(f.reports,[],'retired decoder cannot submit the cache mutation');same(f.timers.size,1,'presentation still uses one local retry');});
 await run('current confirmed media error 3 still reports exact CAS identity',()=>{const f=fixture();f.video.error={code:3};f.api.error({target:f.video});same(f.reports,[captured],'actual decode error retains quarantine path');same(f.env.failurePermits,[f.env.activeDynamicFailurePermit],'report uses the original decoder permit');f.api.error({target:f.video});same(f.reports.length,1,'duplicate event never reports twice');});
 if(windowVisibility){
  function coldReduced(){const f=fixture(),requests=[],applied=[];let reply;
   f.env.getSharedPowerLifecycle??=()=>({phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:1});
   Object.assign(f.env.activeDynamicMediaAsset,{...f.env.currentGame,reducedPlayback:true});
   f.env.readDynamicBackgroundOriginal=(...args)=>{requests.push(args);return new Promise(resolve=>reply=resolve);};
   f.env.applyBackgroundState=(...args)=>applied.push(args);
   return {...f,requests,applied,captureReply:()=>reply,reply:state=>reply?.(state)};
  }
  const original={enabled:true,kind:'video',url:'https://game-media.localhost/video/original.webm'};
  for(const inactive of [false,true])await run('New binding during original query, inactive '+inactive,async()=>{
   const f=coldReduced(),url=f.video.src;
   Object.assign(f.env,{backgroundPlayback:{value:null},activeDynamicMediaKey:captured.key,
    appliedBackgroundIdentity:JSON.stringify(['dynamic',true,'video',url,[]]),isFailedDynamicVariant:()=>false});
   f.video.readyState=0;f.video.error={code:4};f.api.error({target:f.video});
   same(f.requests.length,1,'old original pending');
   const old=f.captureReply();
   if(inactive){f.api.activation({detail:{active:false}});await f.drain();}
   const state={...f.env.currentGame,enabled:true,kind:'video',url,mediaKey:captured.key,mediaAssetId:captured.assetId,
    mediaReducedPlayback:true,mediaBindingRevision:captured.bindingRevision+1};
   f.api.apply(state,'dynamic');await f.drain();
   if(inactive){
    same(f.requests.length,1,'no read while inactive');
    f.api.activation({detail:{active:true}});await f.drain();
   }
   same(f.requests.length,2,'one replacement query');
   same(f.requests[1][1].bindingRevision,state.mediaBindingRevision,'new binding owns retry');
   old({...original,url:'https://game-media.localhost/video/stale.webm'});await f.drain();
   same(f.applied,[],'late original cannot override new binding');
   same(f.timers.size,0,'no competing retry');
   f.reply(original);await f.drain();
   same(f.applied,[[original,'dynamic']],'replacement can present');
  });
  for(const mode of ['focus-first','release-first','during-preview','decode-changed'])await run('Reduced recovery across preview: '+mode,async()=>{
   const f=coldReduced(),activate=active=>f.api.activation({detail:{active}});
   activate(false);await f.drain();
   const fail=code=>{f.video.readyState=0;f.video.error={code};f.api.error({target:f.video});};
   if(mode!=='during-preview')fail(4);
   const release=f.api.preview();
   if(mode==='during-preview')fail(4);
   if(mode==='decode-changed')fail(3);
   if(mode!=='release-first')activate(true);
   await f.drain();
   same(f.requests.length,0,'preview blocks original reads');
   same(f.timers.size,0,'preview blocks retries');
   release();await f.drain();
   if(mode==='release-first'){
    same(f.requests.length,0,'still inactive after preview');
    same(f.timers.size,0,'still no background retry');
    activate(true);await f.drain();
   }
   const local=mode==='during-preview'||mode==='decode-changed';
   same(f.requests.length,Number(!local),'retain only the earlier read error');
   same(f.timers.size,Number(local),'no competing retry');
   if(!local){
    f.reply(original);await f.drain();
    same(f.applied,[[original,'dynamic']],'original applied once');
   }
   same(f.reports,[],'never quarantine a covered error');
  });
  for(const valid of [true,false])await run('Inactive reduced read resumes with game identity '+valid,async()=>{
   const f=coldReduced();
   f.api.activation({detail:{active:false}});await f.drain();
   f.video.readyState=0;f.video.error={code:4};f.api.error({target:f.video});
   same(f.timers.size,0,'no inactive timer');same(f.requests.length,0,'no inactive read');
   if(!valid)f.env.currentGame=null;
   f.api.activation({detail:{active:true}});await f.drain();
   same(f.requests.length,Number(valid),'only a verified game can read the original');
   same(f.timers.size,Number(!valid),'local retry when game identity is unavailable');
   same(f.reports,[],'no shared failure');
  });
  for(const code of [2,4])await run('30 FPS load error '+code+' falls back once without cache edit',async()=>{
   const f=coldReduced();f.video.readyState=0;
   for(let n=0;n<6;n++){f.video.error={code};f.api.error({target:f.video});}
   same(f.requests,[[f.env.currentGame,{key:captured.key,assetId:captured.assetId,bindingRevision:captured.bindingRevision,...f.env.currentGame}]],'one local read for the exact failed derivative');
   same(f.reports,[],'a load error cannot reject the shared file');same(f.timers.size,0,'no timer while resolving original');
   f.reply(original);await f.drain();same(f.applied,[[original,'dynamic']],'the original is applied on reply');
   same(f.env.dynamicOriginalFallback.assetId,captured.assetId,'ordinary same-selection refresh carries the bypass');
  });
  for(const boundary of ['hidden','off','sleep','other-game','new-binding'])await run('30 FPS original read stays retired after '+boundary,async()=>{
   const f=coldReduced();f.video.error={code:4};f.api.error({target:f.video});same(f.requests.length,1,'read began before withdrawal');
   if(boundary==='hidden'){f.env.documentVisible.value=false;f.api.suspend();}
   if(boundary==='off')f.env.enabled=false;
   if(boundary==='sleep'){f.env.dynamicBackgroundGeneration++;f.api.suspend();}
   if(boundary==='other-game')f.env.currentGame={...f.env.currentGame,processCreated:'134372974230246310'};
   if(boundary==='new-binding')f.env.staleBinding=true;
   f.reply(original);await f.drain();same(f.applied,[],'no stale original can replace the current surface');same(f.reports,[],'no persistent cache effect');
   if(boundary==='hidden'||boundary==='sleep')same(f.env.dynamicOriginalFallback,null,'new visibility scope may use the derivative again');
  });
  for(const during of [false,true])await run('Original query crossing preview, reply during hold '+during,async()=>{
   const f=coldReduced();
   f.video.readyState=0;f.video.error={code:4};f.api.error({target:f.video});
   same(f.requests.length,1,'original read started');
   const release=f.api.preview();
   if(during){f.reply(original);await f.drain();}
   same(f.applied,[],'no presentation during preview');
   release();await f.drain();
   same(f.timers.size,0,'no competing local reload');
   same(f.requests.length,during?2:1,'only replace a discarded reply');
   f.reply(original);await f.drain();
   same(f.applied,[[original,'dynamic']],'current original wins once');
   same(f.reports,[],'no shared cache change');
  });
  for(const edge of ['blurred','pending','retry'])await run('Original recovery on foreground return: '+edge,async()=>{
   const f=coldReduced();
   f.video.readyState=0;f.video.error={code:4};f.api.error({target:f.video});
   if(edge==='retry'){f.reply(null);await f.drain();}
   f.api.activation({detail:{active:false}});await f.drain();
   if(edge==='blurred'){f.reply(original);await f.drain();}
   same(f.applied,[],'no background presentation');
   for(let i=0;i<12;i++)f.api.activation({detail:{active:true}});
   await f.drain();
   same(f.requests.length,edge==='blurred'?2:1,'only the dropped read is replaced');
   if(edge==='retry'){same(f.timers.size,1,'keep the existing local retry');return;}
   f.reply(original);await f.drain();
   same(f.applied,[[original,'dynamic']],'one original resumes in foreground');
   same(f.reports,[],'no cache mutation');
  });
  await run('missing original returns to the existing local retry',async()=>{
   const f=coldReduced();f.video.error={code:4};f.api.error({target:f.video});f.reply(null);await f.drain();
   same(f.requests.length,1,'one attempt');same(f.env.dynamicOriginalFallback,null,'unavailable fallback is not sticky');
   same(f.reports,[],'no cache edit on exhaustion');same([...f.timers.values()].map(t=>t.ms),[500],'original recovery delay stays bounded');
  });
 }
 await run('Retired node cannot report a decode failure for the next asset before Vue flush',async()=>{
  const f=fixture();
  f.video.dataset={backgroundGeneration:'1'};
  f.env.backgroundVideoGeneration.value=2;
  f.env.activeDynamicMediaAsset={...captured,assetId:'next',bindingRevision:8};
  f.video.error={code:3};f.api.error({target:f.video});
  same(f.reports,[],'an obsolete element cannot quarantine the replacement');
  same(f.env.activeDynamicMediaAsset.assetId,'next','replacement remains selected');
 });
 await run('Retired playing event cannot cancel a new retry before Vue flush',async()=>{
  const f=fixture();
  f.video.error={code:2};f.api.error({target:f.video});
  same(f.timers.size,1,'current retry exists');
  f.video.dataset={backgroundGeneration:'0'};
  f.api.playing({target:f.video});
  same(f.timers.size,1,'obsolete playing event cannot retire the current retry');
 });
 await run('TMNT source rejected before decode keeps the shared video eligible',async()=>{const f=fixture(),source=f.video.src;
  for(const ms of [500,2000,60000]){
   f.video.readyState=0;f.video.error={code:4};f.api.error({target:f.video});
   same(f.reports,[],'source rejection cannot report shared corruption');same(f.env.activeDynamicMediaAsset,captured,'same cached binding stays selected');
   same([...f.timers.values()].map(t=>t.ms),[ms],'one selected retry uses the original backoff');same(f.video.src,'','failed decoder releases source');
   if(ms<60000){const generation=f.env.backgroundVideoGeneration.value;await f.fire();
    if(dcPower){
     same(f.env.backgroundVideoGeneration.value,generation+1,'one keyed video remount is requested');
     same(f.env.backgroundUrl.value,source,'remount retains the same cached source');
     const compiler=require.resolve('vue/compiler-sfc');
     const {parse}=require(compiler),{baseParse,NodeTypes}=createRequire(compiler)('@vue/compiler-dom');
     const template=baseParse(parse(app).descriptor.template.content);
     const root=template.children.find(n=>n.type===NodeTypes.ELEMENT);
     const video=root?.children.find(n=>n.type===NodeTypes.ELEMENT&&n.tag==='video'&&n.props.some(p=>p.type===NodeTypes.ATTRIBUTE&&p.name==='ref'&&p.value?.content==='backgroundVideo'));
     const srcBinding=video?.props.find(p=>p.type===NodeTypes.DIRECTIVE&&p.name==='bind'&&p.arg?.content==='src')?.exp?.content;
     assert.ok(srcBinding,'actual Vue background source binding missing');
     const resolveSrc=new Function('backgroundUrl','factoryBackgroundPoster','isHlsUrl','return ('+srcBinding+')');
     same(resolveSrc(source,undefined,url=>url.endsWith('.m3u8')),source,'actual Vue remount binds the same cached non-HLS URL');
    }else same(f.video.src,source,'retry opens only the same cached source');
   }
  }
  const late=[...f.timers.values()][0].fn, generation=f.env.backgroundVideoGeneration.value;
  f.env.documentVisible.value=false;f.api.suspend();late();f.video.error={code:4};f.api.error({target:f.video});await f.drain();
  same(f.env.backgroundVideoGeneration.value,generation,'hidden retry does not remount the decoder');same(f.timers.size,0,'hidden route has no retry owner');
  same(f.video.src,'','hidden route keeps source released');same(f.reports,[],'hidden error cannot poison the shared asset');
 });
 await run('error storm coalesces to one recovery',()=>{const f=fixture();for(let n=0;n<100;n++){f.video.error={code:2};f.api.error({target:f.video});}same(f.timers.size,1,'no timer per error event');same(f.reports.length,0,'storm cannot quarantine healthy bytes');});
 await run('two fast retries then a single slow retry without poisoning cache',async()=>{const f=fixture();for(const ms of [500,2000,60000,60000]){f.video.error={code:2};f.api.error({target:f.video});same(f.timers.size,1,'one retry per selected decoder');same([...f.timers.values()][0].ms,ms,'fast budget is bounded then backs off');await f.fire();}same(f.reports.length,0,'persistent interruption never globally excludes the file');});
 await run('foreground recovery reopens only selected cached video',async()=>{const f=fixture();f.video.error={code:2};f.api.error({target:f.video});await f.fire();same(f.env.backgroundVideoGeneration.value,2,'one decoder remount');same(f.calls.filter(x=>x==='setup').length,1,'one selected source setup');same(f.calls.filter(x=>x==='play').length,1,'current source plays after recovery');same(f.reports.length,0,'no download or global invalidation');});
 for(const boundary of ['hidden','off','power','other-game','new-binding'])await run('recovery withdrawn at '+boundary,async()=>{const f=fixture();f.video.error={code:2};f.api.error({target:f.video});if(boundary==='hidden')f.env.documentVisible.value=false;if(boundary==='off')f.env.enabled=false;if(boundary==='power')f.env.powerBlocked=true;if(boundary==='other-game'){f.env.backgroundMediaEpoch++;f.env.activeDynamicMediaAsset={...captured,key:'steam-1091500',assetId:'control'};}if(boundary==='new-binding')f.env.activeDynamicMediaAsset={...captured,bindingRevision:7};await f.fire();same(f.env.backgroundVideoGeneration.value,1,'withdrawn retry cannot mount decoder');same(f.calls.filter(x=>x==='setup').length,0,'withdrawn retry cannot attach source');same(f.reports.length,0,'withdrawal cannot mutate cache');same(f.timers.size,0,'no background heartbeat');});
 await run('suspension cancels retry and queued stale callback stays silent',async()=>{const f=fixture();f.video.error={code:2};f.api.error({target:f.video});const late=[...f.timers.values()][0].fn;f.api.suspend();same(f.timers.size,0,'visibility lifecycle cancels timer');late();for(let n=0;n<4;n++)await Promise.resolve();same(f.env.backgroundVideoGeneration.value,1,'cancelled callback cannot revive source');});
 if(windowVisibility)for(const mode of ['inactive','power'])await run('Late playing after sidebar withdrawal: '+mode,async()=>{
  const f=fixture();await f.api.play();
  if(mode==='inactive')f.api.activation({detail:{active:false}});
  else {f.env.powerBlocked=true;await f.api.play();}
  await f.drain();
  same(f.video.paused,true,'withdrawal paused video');
  let notices=0;
  f.env.window.dispatchEvent=e=>{if(e.type==='dynamic-background:progress'&&e.detail)notices++;};
  f.video.paused=false;f.api.playing({target:f.video});await f.drain();
  same(f.video.paused,true,'late playback stopped');
  same(notices,0,'no false playing report');
  same(f.timers.size,0,'no retry while withdrawn');
 });
 await run('detached playing event cannot cancel current recovery',()=>{
  const f=fixture();f.video.error={code:2};f.api.error({target:f.video});
  f.api.playing({target:{}});same(f.timers.size,1,'old playing receipt cannot cancel current retry');
  let progress=0;
  f.env.window.dispatchEvent=event=>{if(event.type==='dynamic-background:progress')progress++;};
  for(const state of [{paused:true,error:null},{paused:false,error:{code:2}},{paused:false,error:null,ended:true}]){
   Object.assign(f.video,state);f.api.playing({target:f.video});
   same(f.timers.size,1,'queued playing must preserve the retry: '+JSON.stringify(state));
   same(progress,0,'no false playback progress');
  }
  f.video.ended=false;f.api.playing({target:f.video});
  same(f.timers.size,0,'current actual playback clears retry');
  same(progress,1,'actual playback reports progress');
 });
 await run('a late rejected old play cannot corrupt a new selection',async()=>{const f=fixture();let reject;f.video.play=()=>new Promise((_,r)=>reject=r);const pending=f.api.play();await Promise.resolve();f.env.backgroundMediaEpoch++;f.env.backgroundVideo.value={...f.video};f.env.activeDynamicMediaAsset={...captured,bindingRevision:7};reject(Error('late old error'));await pending;same(f.reports,[],'old promise has no write permission');same(f.timers.size,0,'old promise creates no retry');});
 if(dcPower)await registerDcPowerCases({run,fixture,same,runtime:dcRuntime,out});

 if(windowVisibility){
  await run('Window: same-tick restore replaces only the still-mounted stripped node',async()=>{
   const f=fixture();
   await f.api.play();
   f.api.hidden();same(f.video.src,'','suspension unloaded the dynamic source');
   const generation=f.env.backgroundVideoGeneration.value;
   f.api.shown();f.api.shown();
   same(f.env.backgroundVideoGeneration.value,generation+1,'one new Vue key even when v-if batches the visibility edges');
   await f.drain();
   same(f.calls.filter(c=>c==='setup').length,1,'only one restore attaches a source');
   f.api.hidden();f.env.backgroundVideo.value=null;f.api.shown();
   same(f.env.backgroundVideoGeneration.value,generation+1,'an already unmounted node needs no key change');
   await f.drain();
  });
  for(const backgroundSource of ['fixed','dynamic'])for(const surface of ['document','native'])await run(`Window: ${surface} hide and restore for ${backgroundSource} video`,async()=>{
   const f=fixture(),source=f.video.src,isDynamic=backgroundSource==='dynamic';
   f.env.backgroundSource.value=backgroundSource;
   await f.api.play();same(f.video.paused,false,'visible playback is running');
   f.calls.length=0;
   if(surface==='document'){f.env.document.visibilityState='hidden';f.api.visibility();}else f.api.hidden();
   same(f.video.paused,true,'hidden window stops playback');
   same(f.env.backgroundVideoSuspended.value,isDynamic,'only hidden dynamic media suspends the element');
   same(f.video.src,isDynamic?'':source,'dynamic releases its source and fixed retains its source');
   same(f.calls,isDynamic?['pause','remove:src','load']:['pause'],'hidden media work is bounded');
   same(f.env.backgroundMediaEpoch,isDynamic?2:1,'only a released source revokes old media callbacks');
   same(f.timers.size,0,'hidden has no recovery timer');
   if(surface==='native'){
    f.api.visibility();await f.drain();
    same(f.video.paused,true,'visible Chromium document cannot reopen a native-hidden window');
    same(f.video.src,isDynamic?'':source,'no source change while the native window remains hidden');
   }
   if(surface==='document'){f.env.document.visibilityState='visible';f.api.visibility();}else f.api.shown();
   await f.drain();
   same(f.video.src,source,'the same selection returns');
   same(f.video.paused,false,'visible playback resumes');
   same(f.env.backgroundVideoSuspended.value,false,'no stale suspension after restore');
   same(f.calls.filter(c=>c==='setup').length,isDynamic?1:0,'only a released source needs setup');
   same(f.reports,[],'normal hide and restore never quarantine the asset');
  });
 }

 if(editorCover){
  await run('Editor: hidden decode error keeps shared bytes eligible until local reopen',async()=>{const f=fixture();const source=f.video.src,release=f.api.hold();f.video.error={code:3};f.api.error({target:f.video});same(f.reports,[],'covered decoder cannot quarantine a shared asset');same(f.timers.size,0,'covered decoder cannot schedule work');same(f.video.src,source,'covered editor retains its frame and source');release();await f.drain();same(f.timers.size,1,'reopening schedules one local recovery');same(f.reports,[],'covered decode error never becomes a shared error on release');await f.fire();same(f.video.src,source,'local recovery reopens exactly the same asset');same(f.env.backgroundVideoGeneration.value,2,'one recovery only');same(f.video.paused,false,'same video can play again');f.video.error={code:3};f.api.error({target:f.video});same(f.reports,[captured],'a new foreground decode error still publishes the exact CAS identity');});
  await run('Editor: queued shared recovery does not remount until cover is released',async()=>{const f=fixture();const source=f.video.src;f.video.error={code:2};f.api.error({target:f.video});const late=[...f.timers.values()][0].fn;const release=f.api.hold();same(f.timers.size,0,'covered editor has no shared recovery timer');late();await f.drain();same(f.env.backgroundVideoGeneration.value,1,'old queued timer cannot mount under the cover');same(f.calls.filter(x=>x==='setup').length,0,'no decoder setup under the cover');release();await f.drain();same(f.timers.size,1,'opening the window again re-arms one local recovery');await f.fire();same(f.video.src,source,'reopens the selected cache only');same(f.env.backgroundVideoGeneration.value,2,'no duplicate remount');same(f.reports,[],'no cache write');});
  await run('Editor: held retry does not re-arm after selection changes',async()=>{const f=fixture();f.video.error={code:2};f.api.error({target:f.video});const release=f.api.hold(),replacement='https://game-media.localhost/video/other.mp4';f.env.backgroundMediaEpoch++;f.env.activeDynamicMediaAsset={key:'steam-570',assetId:'other',bindingRevision:7,kind:'video'};f.env.backgroundUrl.value=replacement;f.video.src=replacement;release();await f.drain();same(f.timers.size,0,'new source has no inherited retry');same(f.video.src,replacement,'release preserves the replacement');same(f.video.paused,false,'replacement follows normal playback');same(f.reports,[],'no write to the current or previous cache');});
  await run('Editor: pause keeps the current frame and source without recovery',async()=>{const f=fixture();await f.api.play();f.calls.length=0;const url=f.video.src,release=f.api.hold();same(f.video.paused,true,'covered video pauses immediately');same(f.video.currentTime,8,'last frame retained');same(f.video.src,url,'source retained');same(f.env.backgroundMediaEpoch,1,'no media invalidation');await f.api.play();f.api.canPlay();await f.drain();same(f.calls,['pause'],'metadata and canplay cannot restart covered playback');same(f.timers.size,0,'no retry/recovery timer');same(f.reports,[],'no cache mutation');release();await f.drain();same(f.video.paused,false,'last cover release resumes via original playback consumer');release();await f.drain();same(f.calls,['pause','play'],'release is idempotent');});
  await run('Editor: overlapping local holds release only the final owner',async()=>{const f=fixture();await f.api.play();f.calls.length=0;const a=f.api.hold(),b=f.api.hold();same(f.calls,['pause'],'first owner alone pauses');a();a();await f.drain();same(f.video.paused,true,'other owner still covers video');same(f.env.backgroundEditorHolds.size,1,'duplicate release cannot revoke other owner');b();await f.drain();same(f.calls,['pause','play'],'one resume after final owner');});
  await run('Editor: late rejected play after reopening cannot fault new playback',async()=>{const f=fixture();let reject;f.video.play=function(){f.calls.push('deferred-play');return new Promise((_,r)=>reject=r)};const old=f.api.play();await Promise.resolve();const release=f.api.hold();f.video.play=function(){this.paused=false;f.calls.push('play');return Promise.resolve()};release();await f.drain();same(f.env.videoDesired.value,true,'new visible playback started');reject(Object.assign(Error('paused by covered editor'),{name:'AbortError'}));await old;same(f.env.videoDesired.value,true,'old rejection cannot erase current desired playback');same(f.timers.size,0,'old interruption cannot create recovery');same(f.reports,[],'old interruption cannot quarantine media');});
  await run('Editor: late successful play cannot escape an active cover',async()=>{const f=fixture();let finish;f.video.play=function(){return new Promise(resolve=>finish=()=>{this.paused=false;resolve()})};const old=f.api.play();await Promise.resolve();f.api.hold();finish();await old;same(f.video.paused,true,'promise completion rechecks current cover');same(f.timers.size,0,'no restart timer');same(f.reports,[],'no recovery');});
  await run('Editor: releasing cover preserves every original playback gate',async()=>{for(const gate of ['document','native','battery','power','dynamic','kind','url','disposed']){const f=fixture();await f.api.play();f.calls.length=0;const release=f.api.hold();if(gate==='document')f.env.documentVisible.value=false;else if(gate==='native')f.env.nativeWindowVisible.value=false;else if(gate==='battery')f.env.lowBatteryStatic.value=true;else if(gate==='power')f.env.powerBlocked=true;else if(gate==='dynamic')f.env.enabled=false;else if(gate==='kind')f.env.backgroundKind.value='image';else if(gate==='url')f.env.backgroundUrl.value='';else f.env.backgroundPresentationDisposed=true;release();await f.drain();same(f.video.paused,true,gate+' blocks playback');same(f.calls.filter(x=>x==='play').length,0,gate+' cannot grant playback');same(f.timers.size,0,gate+' creates no recovery');}});
  await run('Editor: queued pause repair and fixed media obey local cover',async()=>{const f=fixture();f.env.backgroundSource.value='fixed';f.env.enabled=false;await f.api.play();same(f.video.paused,false,'fixed media uses original independent selection');f.video.paused=true;f.api.pause();same(f.timers.size,1,'original pause reconciliation queued');const release=f.api.hold();await f.fire();same(f.video.paused,true,'old timer cannot restart covered video');same(f.timers.size,0,'no second repair loop');release();await f.drain();same(f.video.paused,false,'fixed media resumes on last release');});
 }
 const legacyCritical=new Set([
  'captured TMNT stale error must not poison current shared asset',
  'TMNT media interruption code 1 retains valid cached video',
  'TMNT media interruption code 2 retains valid cached video',
  'play AbortError cannot persistently exclude TMNT from either consumer',
  'all plain play rejections remain local',
  'current confirmed media error 3 still reports exact CAS identity',
  'TMNT source rejected before decode keeps the shared video eligible',
  'a late rejected old play cannot corrupt a new selection',
 ]);
 const selected=tests.filter(test=>editorCover?test.name.startsWith('Editor: '):!test.name.startsWith('Editor: ')&&(!dcPower||legacyCritical.has(test.name)||test.name.startsWith('DC: ')));
 if(dcPower)assert.equal(selected.filter(test=>legacyCritical.has(test.name)).length,legacyCritical.size,'all original critical assertions selected');
 assert.ok(selected.length,'empty selection');
 const start=new Date().toISOString();
 for(const {name,fn} of selected){try{await fn();reports.push({name,group:dcPower?'dc-power':'app-player',ok:true});console.log('PASS '+name);}catch(error){reports.push({name,group:dcPower?'dc-power':'app-player',ok:false,error:String(error),stack:error.stack});console.log('FAIL '+name+': '+error.message);if(dcPower||editorCover)break;}}
 const end=new Date().toISOString();
 const selection=dcPower||editorCover?{group:editorCover?'editor-cover':'dc-power',expected:selected.map(test=>test.name),executed:reports.map(test=>test.name),notRun:selected.slice(reports.length).map(test=>test.name),legacyCritical:[...legacyCritical],defaultGroupExecuted:false}:undefined;
 if((dcPower||editorCover)&&reports.every(test=>test.ok))assert.deepEqual(selection.executed,selection.expected,'exact directed case set');
 const summary={ok:reports.length===selected.length&&reports.every(x=>x.ok),checks,cases:reports.length,reports,selection,start,end,runtime:dcRuntime?.identity,source:{path:appPath,sha256:crypto.createHash('sha256').update(app).digest('hex')},capturedFixture:captured,scope:'production App.vue function bodies plus actual error binding; inert DOM/clock/IPC, no installed WebView or original failure causality claim'};fs.writeFileSync(out+(dcPower?'/dc-power-results.json':'/app-player-results.json'),JSON.stringify(summary,null,2));console.log(JSON.stringify({ok:summary.ok,cases:summary.cases,checks}));process.exit(summary.ok?0:1);
}

fs.mkdirSync(out,{recursive:true});
const mocks={
 './ipc':`export class IpcRemoteError extends Error{};export const invoke=(...args)=>args[0]==='power.lifecycle'?Promise.resolve({known:true,phase:'ready',generation:1,suspendSerial:0,hardwareWritesAllowed:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:0}):globalThis.__OWN_BACKGROUND_FIXTURE__.invoke(...args);export const on=()=>()=>{};`,
 './powerSource':`export const powerSourceMode={value:'ac'};`,
 './uiSettings':`export const getUiSetting=()=>false;
 export const refreshUiScopedSwitch=()=>{throw Error('unexpected setting refresh');};
 export const setUiScopedSwitch=()=>{throw Error('unexpected setting write');};`,
 './sharedGameMedia':bindingMock+`export const sharedGameMedia={lookup:(...args)=>globalThis.__OWN_BACKGROUND_FIXTURE__.lookup(...args),ensure:(...args)=>globalThis.__OWN_BACKGROUND_FIXTURE__.ensure(...args)};`,
 './steamMediaSource':`export const getDynamicBackgroundConfig=()=>({enabled:globalThis.__OWN_BACKGROUND_FIXTURE__.enabled});export const resolveSteamWallpaperIdentity=(...args)=>globalThis.__OWN_BACKGROUND_FIXTURE__.identify(...args);export const cleanGameTitle=s=>s;export const normalizeGameTitle=s=>s;export const scoreSteamTitle=()=>1;export const stripLaunchModeSuffix=s=>s;export const setDynamicBackgroundEnabled=async()=>{};`
};
const result=await build({stdin:{contents:`export * from './dynamicBackground';export {onSharedPowerLifecycle} from './powerLifecycleState';`,resolveDir:project+'/src/bridge',sourcefile:'own-background-entry.ts'},bundle:true,platform:'node',format:'esm',write:false,metafile:true,plugins:[{name:'owner-transport-only',setup(build){build.onResolve({filter:/^\.\/(ipc|sharedGameMedia|steamMediaSource|powerSource|uiSettings)$/},args=>({path:args.path,namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[args.path],loader:'js'}));}}]});
const file=out+'/own-background-production-test.mjs';fs.writeFileSync(file,result.outputFiles[0].text);const api=await import('file:///'+file.replaceAll('\\','/'));let cases=0,checks=0;const reports=[];const same=(a,b,label)=>{checks++;assert.deepEqual(a,b,label);};
const game={pid:12345,path:'G:/Games/Fixture/game.exe',title:'Fixture',name:'Fixture',processCreated:'134372974230246308'};const cached={key:'steam-570',appId:570,name:'Fixture',ready:true,bindingRevision:4,url:'http://fixture/asset.mp4',localUrl:'https://game-media.localhost/video/asset.mp4',asset:{id:'asset',kind:'video'},playback:{start:8,end:38,fit:'cover'}};
function fixture(options={}){
 const calls=[],events=[];let prepared;
 const state={enabled:true,
  async lookup(args){calls.push({command:'lookup',args});options.beforeLookup?.();return options.lookup?options.lookup(args):options.cached?.ready===false&&prepared?prepared:options.cached??cached;},
  async ensure(target,...args){calls.push({command:'ensure',target,args});prepared=options.prepare?await options.prepare():cached;return prepared;},
  async identify(){calls.push({command:'identify'});if(options.identityFailure)throw Error('offline');return options.identity||{appId:570,name:'Fixture',executable:game.path,verified:true};},
  async invoke(command,args){calls.push({command,args});if(command==='game.detect')return typeof options.detect==='function'?options.detect(args):options.detect===undefined?game:options.detect;if(command==='gameMedia.legacy')return options.legacy||{ready:false};throw Error(command);}};
 globalThis.__OWN_BACKGROUND_FIXTURE__=state;globalThis.window={dispatchEvent(event){events.push(event);}};return {state,calls,events};
}
async function run(name,test){await test();cases++;reports.push(name);console.log('PASS '+name);}
// App.vue retains a shared power subscription while wallpaper validates the target.
globalThis.window=new EventTarget();
let acceptPower;
const ready=new Promise(resolve=>{acceptPower=resolve;});
const releasePower=api.onSharedPowerLifecycle(s=>{if(s.known&&s.phase==='ready')acceptPower();});
try {
await ready;
await run('WebView-only cached video does not require a loopback URL',async()=>{
 const control=fixture();
 same((await api.refreshDynamicBackground(game))?.state.url,cached.localUrl,'HTTP-bearing control passes the real process gate');
 same(control.calls.filter(c=>c.command==='game.detect').length,1,'control rechecks the game through the native boundary');
 console.log('CONTROL HTTP-bearing entry passes exact-game validation');
 const f=fixture({cached:{...cached,url:undefined}});
 const refreshed=await api.refreshDynamicBackground(game);
 same(refreshed?.state.url,cached.localUrl,'refresh accepts the actual local file without HTTP');
 same(f.calls.filter(c=>c.command==='game.detect').length,1,'local entry passes the same exact-process recheck');
 same(f.events.length,1,'loaded event for the local source');
 const snapshot=await api.getDynamicBackgroundState();
 same(snapshot.url,cached.localUrl,'snapshot accepts the actual local file without HTTP');
 const reads=f.calls.filter(c=>c.command==='lookup');
 same(reads.length,2,'refresh and snapshot each look up the cached target');
 same(reads.every(c=>c.args.localWallpaperDelivery===true),true,'both current-game lookups select local delivery explicitly');
});
await run('blank WebView URL does not mask a usable compatibility URL',async()=>{const f=fixture({cached:{...cached,localUrl:'  '}});const refreshed=await api.refreshDynamicBackground(game);same(refreshed?.state.url,cached.url,'refresh falls back to the nonempty compatibility URL');same((await api.getDynamicBackgroundState()).url,cached.url,'snapshot uses the same compatibility rule');same(f.events.length,1,'one actual render event');});
await run('deleted or URL-less entries are never displayed by the local route',async()=>{for(const entry of [{...cached,deleted:true,url:undefined},{...cached,url:undefined,localUrl:'  '},{...cached,url:undefined,localUrl:42}]){const f=fixture({cached:entry,prepare:()=>entry});same(await api.refreshDynamicBackground(game),null,'invalid or deleted refresh stays closed');same(await api.getDynamicBackgroundState(),{enabled:false,url:''},'invalid or deleted snapshot stays closed');same(f.events.length,0,'no load event for unusable bytes');}});
await run('cache hits do not wait for network or missing-counterpart preparation',async()=>{let finish;const pending=new Promise(resolve=>finish=resolve);const f=fixture({prepare:()=>pending});const value=await api.refreshDynamicBackground(game);same(value.state.url,cached.localUrl,'native virtual host preferred for same physical file');same(value.state.mediaAssetId,'asset','shared asset identity retained');same(f.calls.some(c=>c.command==='identify'),false,'cache hit skips identification');same(f.calls.filter(c=>c.command==='game.detect').length,1,'exact process recheck');same(f.calls.filter(c=>c.command==='game.detect').every(c=>!c.args?.pid),true,'renderer validation never re-elects an old PID');same(value.state.playback,cached.playback,'same playback preferences');finish(cached);});
await run('a reused PID cannot reuse the old game media',async()=>{const f=fixture({detect:{...game,processCreated:'134372974230246309'}});same(await api.refreshDynamicBackground(game),null,'birth mismatch rejected');same(f.events.length,0,'no stale render event');});
await run('missing process birth never asks for cached media',async()=>{const f=fixture();await assert.rejects(()=>api.refreshDynamicBackground({...game,processCreated:''}),/进程身份/);checks++;same(f.calls.length,0,'no owner access without process identity');});
await run('complete current-game wall media skips the redundant preparation lookup',async()=>{
 const complete={...cached,staticReady:true,dynamicReady:true,asset:{...cached.asset,reducedPlayback:true}};
 for(const [entry,prepares] of [[complete,false],[{...complete,staticReady:false},true],
   [{...complete,staticReady:false,deletedSlots:{static:true}},false],
   [{...complete,staticReady:false,manualSlots:{static:true}},false],
   [{...complete,staticReady:false,staticUnavailableUntil:Date.now()+60000},false],
   [{...complete,staticReady:false,staticUnavailableUntil:Date.now()-1},true],
   [{...complete,staticReady:false,deletedSlots:{static:true},refreshRequested:true},true],
   [{...complete,dynamicReady:undefined},true],[{...complete,refreshRequested:true},true],
   [{...complete,currentGameWallpaperFallback:true},false]]){
  const f=fixture({cached:entry});const result=await api.refreshDynamicBackground(game);
  same(result?.state.url,cached.localUrl,'display the same cache asset');
  same(result?.state.mediaReducedPlayback,true,'keep the selected 30 FPS file');
  same(f.calls.map(c=>c.command),prepares?['lookup','ensure','game.detect']:['lookup','game.detect'],'skip only a confirmed pair or an already read-only fallback');
  same(f.events.length,1,'exactly one loaded event');
 }
});
await run('disabled own background does no media work',async()=>{const f=fixture();f.state.enabled=false;same(await api.refreshDynamicBackground(game),null,'own switch respected');same(f.calls.length,0,'disabled has no cache/network/identity IPC');same(await api.getDynamicBackgroundState(),{enabled:false,url:''},'read state respects switch');});
await run('missing cache joins owner and retains exact original PID',async()=>{const f=fixture({cached:{key:'exe-fixture',ready:false}});const value=await api.refreshDynamicBackground(game);same(f.calls.filter(c=>c.command==='identify').length,1,'one owner identity lookup');same(f.calls.filter(c=>c.command==='ensure').length,1,'one paired preparation');same(value.state.pid,game.pid,'original target PID');same(value.state.processCreated,game.processCreated,'original target birth');same(f.calls.find(c=>c.command==='ensure').args,['ymcc',true,true],'own background joins same paired queue');});
await run('an exact current-game legacy hit is shown before complement work',async()=>{const f=fixture({cached:{key:'exe-fixture',ready:false},legacy:{...cached,url:undefined}});const value=await api.refreshDynamicBackground(game);same(value.state.mediaKey,cached.key,'migrated asset reused');same(value.state.url,cached.localUrl,'legacy local URL needs no loopback');const calls=f.calls.filter(c=>c.command==='gameMedia.legacy');same(calls.length,1,'single native guarded migration request');same(calls[0].args.localWallpaperDelivery,true,'legacy migration explicitly selects local delivery');same(calls[0].args.powerScope,[1,0,0],'background migration carries the original scope');same('powerPublicationRevision' in calls[0].args,false,'metadata-only republish does not retire an automatic request');});
await run('manual enable migration keeps the original publication on the wire',async()=>{const f=fixture({cached:{key:'exe-fixture',ready:false},legacy:{...cached,url:undefined}});await api.refreshDynamicBackground(game,undefined,()=>true);const calls=f.calls.filter(c=>c.command==='gameMedia.legacy');same(calls.length,1,'one manual migration');same(calls[0].args.powerScope,[1,0,0],'manual migration carries scope');same(calls[0].args.powerPublicationRevision,1,'manual migration binds publication');});
await run('manual local cache stays usable when optional identity lookup is offline',async()=>{const f=fixture({cached:{...cached,appId:0},identityFailure:true});const value=await api.refreshDynamicBackground(game);same(value.state.mediaAssetId,'asset','local manual video still displayed');same(f.events.length,1,'cache output delivered despite metadata outage');});
await run('snapshot returns the same shared file for the exact current game',async()=>{fixture();const value=await api.getDynamicBackgroundState();same(value.mediaKey,cached.key,'canonical identity');same(value.url,cached.localUrl,'same native mapping');same(value.pid,game.pid,'original process identity retained');});
await run('snapshot without a current admitted game releases dynamic output',async()=>{const f=fixture({detect:null});same(await api.getDynamicBackgroundState(),{enabled:false,url:''},'no game no output');same(f.calls.filter(c=>c.command==='lookup').length,0,'no cache lookup for absent game');});
await run('overlapping refreshes share one exact-process result and render event',async()=>{let finish;const pending=new Promise(resolve=>finish=resolve);const f=fixture({cached:{key:'exe-fixture',ready:false},prepare:()=>pending});const a=api.refreshDynamicBackground(game),b=api.refreshDynamicBackground({...game,path:'g:/games/fixture/GAME.EXE'});finish(cached);const [first,second]=await Promise.all([a,b]);same(first.state.url,second.state.url,'same completed source');same(f.calls.filter(c=>c.command==='ensure').length,1,'one full refresh flow');same(f.calls.filter(c=>c.command==='game.detect').length,1,'one post-read process check');same(f.events.length,1,'one loaded event prevents decode bursts');});
await run('a new process birth never shares an older in-flight refresh',async()=>{let finish;const pending=new Promise(resolve=>finish=resolve),fresh={...game,processCreated:'134372974230246309'};const f=fixture({cached:{key:'exe-fixture',ready:false},prepare:()=>pending,detect:fresh});const a=api.refreshDynamicBackground(game),b=api.refreshDynamicBackground(fresh);finish(cached);const [old,current]=await Promise.all([a,b]);same(old,null,'old original birth rejected');same(current.state.processCreated,'134372974230246309','new instance gets its own admission');same(f.calls.filter(c=>c.command==='ensure').length,2,'different births never share renderer validation');});
await run('an unresolved file uses the prepared confirmed AppID in output',async()=>{const f=fixture({cached:{key:'exe-fixture',ready:false},identity:{appId:0,name:'Fixture',executable:game.path,verified:false}});const value=await api.refreshDynamicBackground(game);same(f.calls.some(c=>c.command==='gameMedia.legacy'),false,'unverified file never authorizes old-cache migration');same(f.calls.find(c=>c.command==='ensure').target.appId,0,'shared queue owns verification');same(value.state.appId,570,'resolved shared entry supplies AppID');});
await run('snapshot rechecks process identity after the cache read',async()=>{let reads=0;fixture({detect:()=>++reads===1?game:{...game,processCreated:'134372974230246310'}});same(await api.getDynamicBackgroundState(),{enabled:false,url:''},'process replacement during lookup never renders old cached output');});
await run('renderer ignores the raw asset returned by preparation',async()=>{
 let reads=0;
 const pending={key:cached.key,bindingRevision:4,ready:false,dynamicReady:true,wallpaper30Limited:true};
 const f=fixture({lookup:()=>++reads===1?{ready:false}:pending,prepare:()=>cached});
 same(await api.refreshDynamicBackground(game),null,'wait for approved asset');
 same(f.events.map(e=>[e.type,e.detail]),[['dynamic-background:waiting-for-playback',{key:cached.key,pid:game.pid,processCreated:game.processCreated}]],'retain the exact waiting binding, not a render event');
 same(f.calls.filter(c=>c.command==='lookup').map(c=>c.args.wallpaperPlayback),[true,true],'both reads request playback');
});
await run('newly published executable alias uses the authoritative no-AppID read after ensure',async()=>{
 const derived={...cached,asset:{...cached.asset,id:'verified-720p30',reducedPlayback:true}};
 let prepared=false;
 const f=fixture({identity:{appId:0,name:'Fixture',executable:game.path,verified:false},lookup:args=>{
  if(prepared&&args.currentGameWallpaper&&!( 'appId' in args))return derived;
  return {key:'exe-fixture',ready:false};
 },prepare:()=>{prepared=true;return cached;}});
 const result=await api.refreshDynamicBackground(game);
 same(result?.state.mediaAssetId,derived.asset.id,'alias selects the verified derivative, not raw ensure output');
 same(f.calls.filter(c=>c.command==='lookup').map(c=>[c.args.currentGameWallpaper,'appId' in c.args]),[[true,false],[true,false]],'both exact reads preserve alias fallback');
 same(f.calls.filter(c=>c.command==='ensure').length,1,'only the original prepare demand');
});
const failedVariant={key:cached.key,assetId:'verified-720p30',bindingRevision:cached.bindingRevision,pid:game.pid,processCreated:game.processCreated};
const variant={...cached,asset:{...cached.asset,id:failedVariant.assetId,reducedPlayback:true}};
await run('cold derivative failure resolves the exact original without download or event',async()=>{
 const f=fixture({lookup:()=>cached});const value=await api.readDynamicBackgroundOriginal(game,failedVariant);
 same(value?.url,cached.localUrl,'original local URL');same(value?.playback,cached.playback,'same wallpaper range');
 same(f.calls.map(c=>c.command),['lookup','game.detect'],'only cache read and native process check');
 same(f.calls[0].args,{key:cached.key,localWallpaperDelivery:true,wallpaperPlayback:true,wallpaperPlaybackFallback:{assetId:failedVariant.assetId,bindingRevision:cached.bindingRevision}},'uses the existing scoped native protocol');
 same(f.events,[],'only the current player owns the application of fallback');
});
await run('source fallback will not accept a different binding, a derivative, or a reused PID',async()=>{
 for(const entry of [variant,{...cached,key:'steam-other'},{...cached,bindingRevision:5},{...cached,deleted:true}]){
  const f=fixture({lookup:()=>entry});same(await api.readDynamicBackgroundOriginal(game,failedVariant),null,'not the exact playable original');
  same(f.calls.map(c=>c.command),['lookup'],'no promotion or preparation');
 }
 const replaced={...game,processCreated:'134372974230246310'};
 const f=fixture({detect:replaced});same(await api.readDynamicBackgroundOriginal(game,failedVariant),null,'old process no longer admitted');
 same(await api.readDynamicBackgroundOriginal(replaced,failedVariant),null,'new process cannot carry an old fallback ticket');same(f.calls.length,2,'old process only made one cache/valve attempt');
});
await run('same-process refresh keeps original but a new process defaults to 30 FPS',async()=>{
 const f=fixture({lookup:args=>args.wallpaperPlaybackFallback?cached:variant});
 same((await api.refreshDynamicBackground(game,failedVariant))?.state.mediaAssetId,cached.asset.id,'failed variant remains bypassed');
 const next={...game,processCreated:'134372974230246310'};
 const fresh=fixture({detect:next,lookup:args=>args.wallpaperPlaybackFallback?cached:variant});
 same((await api.refreshDynamicBackground(next,failedVariant))?.state.mediaAssetId,variant.asset.id,'new game process retries the optimized video');
 same(f.calls[0].args.wallpaperPlaybackFallback.assetId,failedVariant.assetId,'exact bypass on refresh');
 same(fresh.calls[0].args.wallpaperPlaybackFallback,undefined,'no bypass carried to successor');
});
const summary={ok:true,cases,checks,reports,scope:'production dynamicBackground.ts, gamedetect.ts and power lifecycle; synthetic IPC/media/identity plus AC and settings boundaries; verifies admission and shared-cache flow, not installed WebView rendering'};fs.writeFileSync(out+'/own-background-results.json',JSON.stringify(summary,null,2));console.log(JSON.stringify(summary));
} finally { releasePower(); }

// Bundle real source policy, process validation, revision fence and TDP store.
// Only settings storage, IPC/identity/media and visibility are boundary ports.
async function createDcPowerRuntime(directory,{withoutPowerKey=false}={}) {
 const crypto=require('node:crypto'),{pathToFileURL}=require('node:url');
 const state={enabled:true,pauseOnBattery:true,transport:null,nativeListeners:new Map(),power:{known:true,phase:'ready',generation:1,suspendSerial:0,hardwareWritesAllowed:true,notificationPending:false,publicationRevision:1,observedNotificationSequence:1}};
 globalThis.__OWN_BACKGROUND_DC__=state;
 globalThis.window=new EventTarget();
 const port='globalThis.__OWN_BACKGROUND_DC__';
 const mocks={
  './ipc':`export class IpcRemoteError extends Error{};export const invoke=async(command,...args)=>command==='power.lifecycle'?{...${port}.power}:${port}.transport.invoke(command,...args);export const on=(name,listener)=>{const listeners=${port}.nativeListeners;listeners.set(name,listener);return()=>listeners.delete(name);};`,
  './sharedGameMedia':bindingMock+`export const sharedGameMedia={lookup:(...args)=>${port}.transport.lookup(...args),ensure:(...args)=>${port}.transport.ensure(...args)};`,
  './steamMediaSource':`export const getDynamicBackgroundConfig=()=>({enabled:${port}.enabled});export const resolveSteamWallpaperIdentity=(...args)=>${port}.transport.identify(...args);export const cleanGameTitle=s=>s;export const normalizeGameTitle=s=>s;export const scoreSteamTitle=()=>1;export const stripLaunchModeSuffix=s=>s;export const setDynamicBackgroundEnabled=async()=>{};`,
  './uiSettings':`export const getUiSetting=key=>{if(key!=='steamWallpaperPauseOnBattery')throw Error('unexpected setting read: '+key);return ${port}.pauseOnBattery;};export const setUiScopedSwitch=(...args)=>${port}.writePreference(...args);export const refreshUiScopedSwitch=(...args)=>${port}.readPreference(...args);`,
  './yeman':`export const detectPowerModeReliable=()=>{throw Error('unexpected performance/hardware power probe');};`,
  './uiLifecycle':`export const isUiVisible=()=>true;export const isUiPowerReady=state=>!!state&&state.known!==false&&state.phase==='ready'&&state.notificationPending!==true;export const onUiVisibilityChange=()=>()=>{};`,
 };
 const sourcePath=project+'/src/bridge/dynamicBackground.ts';
 const input=fs.readFileSync(sourcePath,'utf8');
 const keyAnchor='JSON.stringify([acdc,sleep.generation,sleep.suspendSerial,sleep.observedNotificationSequence,game.pid';
 if(withoutPowerKey)assert.equal(input.split(keyAnchor).length,2,'power-key negative requires exactly one production key');
 const result=await build({absWorkingDir:project,stdin:{contents:`export {refreshDynamicBackground,getDynamicBackgroundState} from './src/bridge/dynamicBackground';export * from './src/bridge/wallpaperPowerPolicy';export {onPowerSourceNotification,powerSourceMode,powerSourceBatteryPresent,readPowerSourceMode,startForegroundPowerSourceRefresh} from './src/bridge/powerSource';export {watch} from 'vue';export {captureSharedPowerPublicationPermit,onSharedPowerLifecycle,getSharedPowerLifecycle,isUiPowerReady,isSharedPowerLifecycleAdmitted,requestSharedPowerLifecycleReconcile} from './src/bridge/powerLifecycleState';export {tdpRuntimeStore} from './src/bridge/tdpRuntimeState';export {shouldSkipVideoReconcile} from './src/bridge/backgroundPolicy';`,resolveDir:project,sourcefile:'own-background-dc-entry.ts'},bundle:true,platform:'node',format:'esm',write:false,metafile:true,plugins:[{name:'dc-boundary-ports',setup(builder){
  builder.onResolve({filter:/^\.\/(?:bridge\/)?(ipc|sharedGameMedia|steamMediaSource|uiSettings|yeman|uiLifecycle)$/},args=>({path:'./'+args.path.split('/').at(-1),namespace:'dc-port'}));
  builder.onLoad({filter:/.*/,namespace:'dc-port'},args=>({contents:mocks[args.path],loader:'js'}));
  if(withoutPowerKey)builder.onLoad({filter:/[\\/]dynamicBackground\.ts$/},()=>({contents:input.replace(keyAnchor,keyAnchor.replace('[acdc,','[')),loader:'ts',resolveDir:path.dirname(sourcePath)}));
 }}]});
 const file=path.resolve(directory,withoutPowerKey?'dc-power-key-negative.mjs':'dc-power-production.mjs');
 fs.writeFileSync(file,result.outputFiles[0].text);
 const api=await import(pathToFileURL(file).href);
 const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const sources=Object.keys(result.metafile.inputs).filter(file=>!file.startsWith('dc-port:')&&file!=='own-background-dc-entry.ts').map(file=>path.resolve(project,file));
 const identity={bundle:{path:file,sha256:sha(file)},sources:sources.map(file=>({path:file,sha256:sha(file)})),boundaryMocks:mocks,mutation:withoutPowerKey?'remove captured AC/DC revision from production in-flight key':null};
 let revision=0;
 function source(mode,event='power.sourceChanged'){
  // Only native receipts can change a known physical source.
  const stop=state.nativeListeners.has(event)?null:api.startForegroundPowerSourceRefresh(()=>{});
  try{
   if(!api.getSharedPowerLifecycle())state.nativeListeners.get('power.lifecycleChanged')(state.power);
   state.nativeListeners.get(event)({known:true,ac:mode==='ac',generation:state.power.generation,revision:++revision});
   assert.equal(api.powerSourceMode.value,mode,'production source accepted the physical power receipt');
   return api.captureWallpaperPower();
  }finally{stop?.();}
 }
 function reset(){state.enabled=true;state.pauseOnBattery=true;source('ac');}
 reset();return {api,state,identity,reset,source};
}

async function registerDcPowerCases({run,fixture,same,runtime,out}) {
 const {api,state}=runtime;
 const microtasks=async()=>{for(let i=0;i<32;i++)await Promise.resolve();};
 const deferred=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
 const count=(f,command)=>f.calls.filter(call=>call.command===command).length;
 const game={pid:12345,path:'G:/Games/Fixture/game.exe',title:'Fixture',name:'Fixture',processCreated:'134372974230246308'};
 const cached={key:'steam-570',appId:570,name:'Fixture',ready:true,bindingRevision:4,identityVerified:true,url:'http://fixture/asset.mp4',localUrl:'https://game-media.localhost/video/asset.mp4',asset:{id:'asset',kind:'video'}};
 const missing={key:'exe-fixture',ready:false};
 const identity={appId:570,name:'Fixture',executable:game.path,verified:true};
 function mediaFixture(options={}) {
  runtime.reset();const calls=[],events=[];
  state.transport={
   lookup(args){calls.push({command:'lookup',args});return options.lookup?.(count({calls},'lookup'))??Promise.resolve(cached);},
   identify(){calls.push({command:'identify'});return options.identify?.()??Promise.resolve(identity);},
   ensure(target,...args){calls.push({command:'ensure',target,args});return options.ensure?.(count({calls},'ensure'))??Promise.resolve(cached);},
   invoke(command,args){calls.push({command,args});if(command==='game.detect')return options.detect?.()??Promise.resolve(game);if(command==='gameMedia.legacy')return options.legacy?.()??Promise.resolve(missing);throw Error('unexpected IPC '+command);},
  };
  window.dispatchEvent=event=>{events.push({type:event.type,detail:event.detail});return true;};
  return {calls,events};
 }
 const source=runtime.source;
 async function reached(f,command){await microtasks();same(count(f,command),1,'old flow reached the selected '+command+' boundary');}
 async function withMountedPower(current,work){
  // App keeps the shared power owner alive across strict process validation.
  const stop=current.api.onSharedPowerLifecycle(()=>{});
  try{
   await microtasks();
   assert.ok(current.api.isSharedPowerLifecycleAdmitted(current.api.getSharedPowerLifecycle()),'fixture has a real admitted ready receipt before lookup');
   return await work();
  }finally{stop();}
 }

 await run('DC: physical source gate ignores requested performance profile',async()=>{
  const f=fixture();const acEpoch=api.captureWallpaperPower();
  const dcProfile=api.tdpRuntimeStore.begin('dc',12);
  same(dcProfile.requestedMode,'dc','real TDP store records the selected DC profile');
  same(api.powerSourceMode.value,'ac','profile selection leaves physical source AC');
  same(f.api.allowed(),true,'DC performance profile on AC does not pause wallpaper');
  same(api.captureWallpaperPower(),acEpoch,'profile selection cannot advance wallpaper power epoch');
  source('dc');const acProfile=api.tdpRuntimeStore.begin('ac',25);
  same(acProfile.requestedMode,'ac','real TDP store records the selected AC profile');
  same(api.powerSourceMode.value,'dc','AC performance profile cannot change physical DC');
  same(f.api.allowed(),false,'physical DC closes the real App effective helper');
  same(api.wallpaperPowerReason(),'wallpaper-on-battery','DC is identified by source');
  f.api.lifecycle();await f.api.play();same(f.video.src,'','DC releases current source');same(f.calls.includes('play'),false,'no play on physical DC');
  state.pauseOnBattery=false;same(api.wallpaperPowerBlocked(),false,'opt-out preserves original DC playback policy');
  state.pauseOnBattery=true;const unknown=new api.WallpaperPowerPolicy();unknown.update(true,null);
  same(unknown.blocked,true,'opt-in unknown source fails closed');same(unknown.reason,'wallpaper-power-unknown','unknown is not an invented DC receipt');
 });

 await run('DC: native source event drives policy without another hardware reader',()=>{
  runtime.reset();let foregroundReceipts=0;
  const stop=api.startForegroundPowerSourceRefresh(()=>foregroundReceipts++);
  const changes=[];const unsubscribe=api.subscribeWallpaperPowerChanged(blocked=>changes.push(blocked));
  try{
   source('dc');source('dc');
   same(api.wallpaperPowerBlocked(),true,'actual native source binding feeds the production policy');
   const dcEpoch=api.captureWallpaperPower();source('dc','power.sourceHeartbeat');
   same(api.captureWallpaperPower(),dcEpoch,'repeated native DC does not create another epoch');
   source('ac');
   same(changes,[true,false],'production subscriber coalesces repeated source events');
   same(foregroundReceipts,0,'no foreground repair or performance read was requested');
  }finally{unsubscribe();stop();}
  same(state.nativeListeners.size,0,'owned native listeners released');
 });

 await run('DC: retired wallpaper write is recovered without a Steam page',async()=>{
  runtime.reset();
  state.pauseOnBattery=false;
  const previousPower=state.power;
  const stopSource=api.startForegroundPowerSourceRefresh(()=>{});
  const stop=api.startWallpaperBatteryPreferenceRecovery();
  const changes=[],reads=[];let writes=0,finishWrite;
  const unsubscribe=api.subscribeWallpaperPowerChanged(value=>changes.push(value));
  const publish=patch=>{state.power={...state.power,...patch};state.nativeListeners.get('power.lifecycleChanged')(state.power);};
  try{
   await microtasks();source('dc');
   same(api.wallpaperPowerBlocked(),false,'opted out on DC before editing');
   state.writePreference=(key,value,permit)=>{
    same([key,value,permit.current()],['steamWallpaperPauseOnBattery',writes===0,true],'write owns original publication');++writes;
    return new Promise(resolve=>{finishWrite=resolve;});
   };
   state.readPreference=(key,permit)=>new Promise(resolve=>reads.push({key,permit,resolve}));
   const {captureSharedPowerPublicationPermit}=api;
   const setting=api.setWallpaperBatteryPreference(true,captureSharedPowerPublicationPermit());
   same(api.wallpaperPowerBlocked(),true,'DC work is blocked while a write can have committed');
   source('ac');same(api.wallpaperPowerBlocked(),false,'AC is not blocked by battery preference uncertainty');
   source('dc');
   publish({phase:'suspending',generation:2,suspendSerial:1,hardwareWritesAllowed:false,publicationRevision:2,observedNotificationSequence:2});
   publish({phase:'ready',hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:3});
   same(reads.length,0,'Ready does not overtake the outstanding settings write');
   finishWrite(true);same(await setting,undefined,'retired write does not publish success');await microtasks();
   same(reads.length,1,'App recovered after old reply without a page');
   same(api.wallpaperPowerBlocked(),true,'fresh readback still pending');
   publish({publicationRevision:4,observedNotificationSequence:4});
   reads[0].resolve(false);await microtasks();
   same([reads.length,api.wallpaperPowerBlocked()],[2,true],'retired readback keeps DC closed and hands off to current Ready');
   state.pauseOnBattery=true;reads[1].resolve(true);await microtasks();
   source('dc');
   same([writes,api.wallpaperPowerBlocked()],[1,true],'durable enabled value blocks DC without write replay');
   const disable=api.setWallpaperBatteryPreference(false,captureSharedPowerPublicationPermit());
   same(api.wallpaperPowerBlocked(),true,'DC stays closed until the disabling receipt');
   state.pauseOnBattery=false;
   finishWrite(false);same(await disable,false,'current disabled write settles normally');
   same([writes,reads.length,api.wallpaperPowerBlocked()],[2,2,false],'confirmed OFF releases DC without an extra recovery read');
  }finally{unsubscribe();stop();stopSource();delete state.writePreference;delete state.readPreference;state.power=previousPower;state.pauseOnBattery=true;}
  same(state.nativeListeners.size,0,'application recovery releases its lifecycle subscription');
 });

 await run('DC: real suspension destroys HLS and clears retry before decoder release',async()=>{
  const f=fixture({hls:true});await f.api.setup();f.api.retry('fixture interruption');f.env.backgroundRetryUntil=12345;
  same(f.timers.size,1,'real retry owner seeded');same(f.api.hls(),f.hls[0],'real setup owns the boundary HLS instance');
  const epoch=f.api.epoch();f.calls.length=0;f.source('dc');f.api.lifecycle();
  same(f.calls,['hls:destroy','pause','remove:src','load'],'revocation destroys HLS before pause/remove/load');
  same(f.api.epoch(),epoch+1,'real invalidation advances media epoch');same(f.api.hls(),null,'HLS owner released');
  same(f.env.backgroundRetryTimer,null,'retry owner cleared');same(f.env.backgroundRetryUntil,0,'retry deadline cleared');same(f.timers.size,0,'owned timer removed');
  same(f.env.videoDesired.value,false,'pause handler sees withdrawn intent');same(f.env.backgroundVideoSuspended.value,true,'suspended before abort callbacks');
  same(f.video.paused,true,'decoder paused');same(f.video.src,'','media source removed');same(f.reports,[],'DC is not corruption');
 });

 await run('HLS script finishing after source change or DC never attaches to the old video',async()=>{
  for(const revoke of ['source','power']){
   const loaded=deferred();let ctor;
   const f=fixture({hls:true,loadHls:cls=>{ctor=cls;return loaded.promise.then(()=>ctor);}});
   const pending=f.api.setup();await microtasks();assert.ok(ctor,'script load is pending');
   if(revoke==='source'){f.env.backgroundUrl.value='fixture.mp4';await f.api.setup();}
   else {f.source('dc');f.api.lifecycle();}
   loaded.resolve();await pending;
   same(f.hls.length,0,'revoked request cannot construct or attach HLS');
   same(f.reports,[],'revocation never quarantines a media asset');
  }
 });

 await run('HLS runtime load failure is local and preserves a shared asset',async()=>{
  const f=fixture({hls:true,loadHls:async()=>undefined});f.video.error={code:3};
  await f.api.setup();same(f.reports,[],'loader failure is not a shared decoder error');
  same(f.hls.length,0,'unavailable runtime never attaches');same(f.timers.size,1,'existing local recovery owns retries');
 });

 await run('DC: repeated suspension and old timer HLS error playing cannot revive media',async()=>{
  const f=fixture({hls:true});await f.api.setup();f.api.retry('old retry');
  const lateRetry=[...f.timers.values()][0].fn,oldHls=f.hls[0];f.source('dc');f.api.lifecycle();
  for(let n=0;n<20;n++){f.source('dc');f.api.suspend();}
  lateRetry();oldHls.emit('attached');oldHls.emit('error',{fatal:true});
  for(const code of [1,2,3,4]){f.video.error={code};f.api.error({target:f.video});f.api.error({target:{error:{code}}});}
  f.api.playing({target:f.video});f.api.pause();f.api.canPlay();await f.api.play();await f.drain();
  same(f.hls.length,1,'old callbacks cannot create HLS');same(f.calls.filter(call=>call==='hls:loadSource').length,1,'stale attachment cannot reload HLS source');
  same(f.calls.includes('play'),false,'no old event plays on DC');same(f.video.src,'','source remains detached');same(f.video.paused,true,'source remains paused');
  same(f.timers.size,0,'no timer resurrection');same(f.reports,[],'old error never quarantines shared TMNT asset');
 });

 await run('DC: an already queued retry nextTick cannot attach after unplug',async()=>{
  const f=fixture({hls:true,deferTicks:true});f.api.retry('queued retry');
  const timer=[...f.timers.entries()][0];f.timers.delete(timer[0]);timer[1].fn();same(f.ticks.length,1,'actual retry reached nextTick');
  f.source('dc');f.api.lifecycle();await f.drain();
  same(f.hls.length,0,'queued retry cannot set up HLS on DC');same(f.calls.includes('play'),false,'queued retry cannot play');same(f.timers.size,0,'no replacement timer');same(f.video.src,'','queued callback leaves src removed');
 });

 await run('DC: AC resume queued before a second unplug cannot attach or play',async()=>{
  const f=fixture({hls:true,deferTicks:true});f.source('dc');f.api.lifecycle();
  f.source('ac');f.api.lifecycle();same(f.ticks.length,1,'real resume queued');f.source('dc');f.api.lifecycle();await f.drain();
  same(f.hls.length,0,'withdrawn resume cannot attach HLS');same(f.calls.includes('play'),false,'withdrawn resume cannot play');same(f.video.src,'','withdrawn source remains detached');
 });

 for(const outcome of ['resolve','reject'])await run('DC: late play '+outcome+' after unplug is fenced',async()=>{
  const f=fixture(),play=deferred();let rejectPlay;
  f.video.play=()=>{f.calls.push('play:pending');return new Promise((resolve,reject)=>{rejectPlay=reject;play.promise.then(()=>{f.video.paused=false;resolve();});});};
  const pending=f.api.play();await microtasks();same(f.calls.includes('play:pending'),true,'actual play promise is in flight');
  f.source('dc');f.api.lifecycle();if(outcome==='resolve')play.resolve();else rejectPlay(Error('old play rejection'));
  await pending;await f.drain();same(f.video.paused,true,'late promise leaves decoder paused');same(f.video.src,'','late promise cannot reattach src');same(f.timers.size,0,'late promise cannot queue recovery');same(f.reports,[],'late promise cannot quarantine cache');
 });

 for(const denial of [
  {phase:'suspending'}, {phase:'suspended'}, {phase:'resuming',resumeReady:true},
  {known:false}, {notificationPending:true}, {scopeReadbackPending:true},
 ])await run('DC: window show waits for shared presentation Ready: '+JSON.stringify(denial),async()=>{
  const f=fixture({hls:true,deferTicks:true});
  const ready={known:true,phase:'ready',generation:1,hardwareWritesAllowed:false};
  let shared={...ready,...denial};f.env.getSharedPowerLifecycle=()=>shared;
  // Drive the actual media release used by the App shared-lifecycle consumer.
  f.api.suspend();f.calls.length=0;f.env.nativeWindowVisible.value=false;
  f.api.shown();await f.drain();
  same(f.calls,[],'a window show must neither load nor play before shared Ready');
  same(f.env.backgroundVideoSuspended.value,true,'no visible-window bypass');
  shared=ready;f.api.scheduleResume();
  same([...f.timers.values()].map(t=>t.ms),[250],'one existing media resume timer');
  await f.fire();await f.drain();
  same(f.hls.length,1,'presentation Ready may reattach without hardware-write permission');
  same(f.calls.filter(c=>c==='play').length,1,'current Ready plays once');
  same(f.timers.size,0,'no additional timers');
 });

 await run('DC: revoked presentation Ready fences an already queued video nextTick',async()=>{
  const f=fixture({hls:true,deferTicks:true});
  let shared={known:true,phase:'ready',generation:1,hardwareWritesAllowed:false};
  f.env.getSharedPowerLifecycle=()=>shared;f.api.suspend();f.calls.length=0;
  f.api.shown();same(f.ticks.length,1,'real show handler queued a resume');
  shared={...shared,notificationPending:true};
  await f.drain();
  same(f.hls.length,0,'late nextTick does not attach after synchronous shared revocation');
  same(f.calls,[],'late nextTick neither loads nor plays before the subscriber runs');
 });

 for(const hls of [false,true])await run('DC: prior wallpaper resume cannot consume a later shared Ready ('+(hls?'HLS':'MP4')+')',async()=>{
  const f=fixture({hls,deferTicks:true});
  const ready=generation=>({known:true,phase:'ready',generation,hardwareWritesAllowed:false});
  let shared=ready(1);f.env.getSharedPowerLifecycle=()=>shared;
  f.api.suspend();f.api.shown();
  same(f.ticks.length,1,'prior show queued a video resume');
  const oldTick=f.ticks.shift();
  shared={...ready(2),phase:'suspending'};f.api.suspend();
  shared=ready(2);f.api.shown();
  same(f.ticks.length,1,'the new scope queued its own video resume');
  const currentTick=f.ticks.shift(),epoch=f.api.epoch();
  f.calls.length=0;oldTick();await microtasks();
  same(f.calls,[],'only the later resume may load the current media element');
  same(f.api.epoch(),epoch,'the retired callback cannot start a competing setup');
  same(f.ticks.length,0,'the retired callback queues no further work');
  currentTick();await f.drain();
  same(f.calls.filter(c=>c===(hls?'hls:loadSource':'load')).length,1,'the current callback loads the current source once');
  same(f.calls.filter(c=>c==='play').length,1,'current background video plays once');
 });

 await run('DC: cold app media remains eligible before the first shared snapshot',async()=>{
  const f=fixture({hls:true});f.env.getSharedPowerLifecycle=()=>null;
  await f.api.setup();await f.api.play();await f.drain();
  same(f.hls.length,1,'no snapshot at cold startup does not represent suspend');
  same(f.calls.filter(c=>c==='play').length,1,'first shared snapshot is not required for startup media');
 });

 await run('DC: restored AC resumes real HLS playback only with the original switch ON',async()=>{
  const f=fixture({hls:true,deferTicks:true});f.source('dc');f.api.lifecycle();f.source('ac');f.api.lifecycle();await f.drain();
  same(f.api.allowed(),true,'real effective helper reopens on AC');same(f.env.backgroundVideoSuspended.value,false,'real resume clears suspension');
  same(f.hls.length,1,'one new decoder on AC');same(f.calls.filter(call=>call==='play').length,1,'real reconcile plays current source');same(f.video.paused,false,'current decoder is playing');same(f.video.src,f.env.backgroundUrl.value,'current HLS source restored');
  f.source('dc');f.api.lifecycle();state.enabled=false;f.env.enabled=false;const before=f.calls.filter(call=>call==='play').length;
  f.source('ac');f.api.lifecycle();await f.drain();same(f.api.allowed(),false,'saved original OFF remains closed after AC');same(f.calls.filter(call=>call==='play').length,before,'AC never overrides original OFF');same(f.reports,[],'source transitions never quarantine cache');
 });

 // Observe actual calls rather than outer Promise identity: async functions
 // wrap adopted promises. The old finally runs while the new lookup is pending.
 async function epochRace(current=runtime) {
  const {api:currentApi,state:currentState,source:change}=current;
  const oldRead=deferred(),newRead=deferred();let f;
  if(currentApi===api)f=mediaFixture({lookup:n=>n===1?oldRead.promise:newRead.promise});
  else{
   current.reset();
   const calls=[],events=[];f={calls,events};
   currentState.transport={lookup(args){calls.push({command:'lookup',args});return count(f,'lookup')===1?oldRead.promise:newRead.promise;},identify(){calls.push({command:'identify'});return Promise.resolve(identity);},ensure(){calls.push({command:'ensure'});return Promise.resolve(cached);},invoke(command){calls.push({command});if(command==='game.detect')return Promise.resolve(game);if(command==='gameMedia.legacy')return Promise.resolve(missing);throw Error(command);}};
   window.dispatchEvent=event=>{events.push({type:event.type,detail:event.detail});return true;};
  }
  return withMountedPower(current,async()=>{
  const firstEpoch=currentApi.captureWallpaperPower(),old=currentApi.refreshDynamicBackground(game);
  change('dc');const blocked=await currentApi.refreshDynamicBackground(game),blockedCalls=count(f,'lookup');
  const newEpoch=change('ac'),fresh=currentApi.refreshDynamicBackground({...game,path:'g:/games/fixture/GAME.EXE'}),newCalls=count(f,'lookup');
  // Without epoch admission this image would request legacy and ensure work.
  oldRead.resolve({...cached,dynamicReady:false,asset:{id:'old-image',kind:'image'}});const oldValue=await old;await microtasks();
  const afterOld={calls:f.calls.map(call=>call.command),loaded:f.events.filter(event=>event.type==='dynamic-background:loaded').length};
  const joined=currentApi.refreshDynamicBackground(game),joinedCalls=count(f,'lookup');
  newRead.resolve(cached);const [freshValue,joinedValue]=await Promise.all([fresh,joined]);await microtasks();
  return {f,firstEpoch,newEpoch,blocked,blockedCalls,newCalls,oldValue,afterOld,joinedCalls,freshValue,joinedValue};
  });
 }
 function checkEpochRace(result) {
  const {f}=result;
  same(result.blocked,null,'physical DC admits no refresh');same(result.blockedCalls,1,'blocked request starts no lookup');
  same(result.newEpoch>result.firstEpoch,true,'AC restoration has a new power epoch');same(result.newCalls,2,'new AC lookup must not reuse old unresolved Promise');
  same(result.oldValue,null,'old lookup cannot render after AC returns');same(result.afterOld,{calls:['lookup','lookup'],loaded:0},'old reply cannot start legacy ensure identity or loaded');
  same(result.joinedCalls,2,'old finally cannot delete current epoch in-flight owner');same(result.freshValue?.state.url,cached.localUrl,'new epoch renders fresh source');same(result.joinedValue?.state.url,cached.localUrl,'current epoch duplicate joins fresh result');
  same(count(f,'ensure'),1,'one complement for current epoch');same(count(f,'gameMedia.legacy'),0,'stale image never launches legacy migration');same(f.events.filter(event=>event.type==='dynamic-background:loaded').length,1,'one current loaded event');
 }
 await run('DC: same-game AC DC AC isolates in-flight key and old finally owner',async()=>checkEpochRace(await epochRace()));

 for(const phase of ['identify','gameMedia.legacy','ensure'])await run('DC: late '+phase+' reply cannot start new legacy ensure or loaded',()=>withMountedPower(runtime,async()=>{
  const pending=deferred();let lookup=0;
  const f=mediaFixture({lookup:()=>Promise.resolve(++lookup===1?missing:cached),identify:()=>phase==='identify'?pending.promise:Promise.resolve({...identity,verified:phase!=='ensure'}),legacy:()=>pending.promise,ensure:n=>phase==='ensure'&&n===1?pending.promise:Promise.resolve(cached)});
  const old=api.refreshDynamicBackground(game);await reached(f,phase);source('dc');const before=f.calls.map(call=>call.command);
  pending.resolve(phase==='identify'?identity:cached);same(await old,null,'reply from revoked power epoch is dropped');await microtasks();
  same(f.calls.map(call=>call.command),before,'late reply cannot initiate another transport stage');same(f.events,[],'late reply cannot dispatch loaded');
  source('ac');const fresh=await api.refreshDynamicBackground(game);same(fresh?.state.url,cached.localUrl,'fresh AC request still works');same(f.events.filter(event=>event.type==='dynamic-background:loaded').length,1,'only current AC result is delivered');
 }));

 await run('DC: process-validation reply arriving after unplug cannot dispatch loaded',()=>withMountedPower(runtime,async()=>{
  const pending=deferred();const f=mediaFixture({detect:()=>pending.promise});
  const old=api.refreshDynamicBackground(game);await reached(f,'game.detect');source('dc');
  const before=f.calls.map(call=>call.command);pending.resolve(game);same(await old,null,'late exact-game validation cannot override power gate');
  same(f.calls.map(call=>call.command),before,'no new complement work after validation');same(f.events,[],'no loaded event while DC');
 }));

 await run('DC: deleting production power epoch key is rejected by the same race assertion',async()=>{
  const negative=await createDcPowerRuntime(out,{withoutPowerKey:true});
  const result=await epochRace(negative);same(result.newCalls,1,'control reproduces old-epoch Promise reuse');
  assert.throws(()=>checkEpochRace(result),/new AC lookup must not reuse old unresolved Promise/);
  runtime.identity.negative=negative.identity;globalThis.__OWN_BACKGROUND_DC__=state;
 });

 for(const mode of ['ready','nested','hint'])await run(mode==='nested'?'DC: same-scope readmission retires the dynamic wallpaper lookup':mode==='hint'?'DC: a scope hint retires the wallpaper lookup before matching Ready':'DC: a newer Ready observation retires an in-flight dynamic wallpaper lookup',async()=>{
  const nested=mode==='nested';
  const priorPower=state.power,oldReply=deferred();
  const f=mediaFixture({lookup:n=>n===1?oldReply.promise:Promise.resolve(cached)});
  state.power={...priorPower,suspendSerial:7,observedNotificationSequence:20};
  const send=patch=>{state.power={...state.power,...patch};state.nativeListeners.get('power.lifecycleChanged')({...state.power});};
  const offPeer=nested?api.onSharedPowerLifecycle(power=>{
   if(power.publicationRevision===3&&power.hardwareWritesAllowed===false)send({publicationRevision:4,hardwareWritesAllowed:true});
  }):()=>{};
  try{await withMountedPower(runtime,async()=>{
   let retired=false;
   const old=api.refreshDynamicBackground(game).then(result=>{retired=true;return result;});
   try{
    await reached(f,'lookup');
    send({publicationRevision:2});await microtasks();
    same(retired,false,'revision-only Ready leaves its lookup in flight');
    const before=api.getSharedPowerLifecycle();
    if(mode==='hint')state.nativeListeners.get('power.resumed')({generation:priorPower.generation,readbackScope:{suspendSerial:8,notificationSequence:21}});
    else send(nested?{publicationRevision:3,hardwareWritesAllowed:false}:{publicationRevision:3,observedNotificationSequence:21});
    await microtasks();
    if(nested){const after=api.getSharedPowerLifecycle();same(after.admissionRevision,before.admissionRevision+1,'local admission advanced');same(after.observedNotificationSequence,before.observedNotificationSequence,'native scope did not advance');}
    same(retired,true,'a new notification scope retires the old lookup before its reply');
    same(await old,null,'retired lookup has no wallpaper');
    if(mode==='hint'){
     same(api.getSharedPowerLifecycle().scopeReadbackPending,true,'the old Ready has no authority while the new scope is pending');
     same(await api.refreshDynamicBackground(game),null,'the hint alone cannot start a new wallpaper lookup');
     same(count(f,'lookup'),1,'no lookup starts before matching Ready');
     send({publicationRevision:3,suspendSerial:8,observedNotificationSequence:21});
     await microtasks();
    }
    same((await api.refreshDynamicBackground(game))?.state.mediaAssetId,cached.asset.id,'fresh Ready can load the same game independently');
    same(count(f,'lookup'),2,'only the current lookup is added');
    oldReply.resolve({...cached,asset:{...cached.asset,id:'old'}});await microtasks();
    same(f.events.map(e=>[e.type,e.detail.mediaAssetId]),[['dynamic-background:loaded',cached.asset.id]],'only the new scope publishes');
   }finally{oldReply.resolve(cached);await old;}
  });}finally{offPeer();state.power=priorPower;}
 });
 await run('DC: same-scope Ready readback repairs a missed foreground source receipt',async()=>{
  const priorPower=state.power,priorTransport=state.transport;
  let generation=priorPower.generation;
  for(const outcome of ['failed','in-flight','confirmed','stopped','suspended','recheck-in-flight']){
   ++generation;
   state.power={...priorPower,generation,suspendSerial:20,publicationRevision:50,observedNotificationSequence:50};
   const reads=[],published=[];
   state.transport={invoke(command,args){
    assert.equal(command,'power.sourceSnapshot');assert.deepEqual(args,{refresh:true});
    const read=deferred();reads.push(read);return read.promise;
   }};
   const stop=api.startForegroundPowerSourceRefresh(mode=>published.push(mode));
   const dc={known:true,acLine:0,generation,revision:1,batteryKnown:true,hasBattery:true};
   const unknown={known:false,acLine:255,generation,revision:0};
   try{
    state.nativeListeners.get('power.lifecycleChanged')(state.power);
    await microtasks();same(reads.length,1,'one initial foreground source read');
    if(outcome==='failed'){reads[0].resolve(unknown);await microtasks();}
    for(let i=0;i<2;i++){api.requestSharedPowerLifecycleReconcile('dc-readback-fixture');await microtasks();}
    if(outcome!=='failed')same(reads.length,1,'a public recheck cannot overlap the existing read');
    if(outcome==='stopped')stop();
    if(outcome==='suspended'){
     state.power={...state.power,phase:'suspended',suspendSerial:21,publicationRevision:51,observedNotificationSequence:51,hardwareWritesAllowed:false};
     state.nativeListeners.get('power.lifecycleChanged')(state.power);
    }
    if(outcome!=='failed')reads[0].resolve(outcome==='confirmed'?dc:unknown);
    await microtasks();
    const repair=outcome==='failed'||outcome==='in-flight'||outcome==='recheck-in-flight';
    same(reads.length,repair?2:1,`one read after the confirmed public recheck: ${outcome}`);
    if(outcome==='recheck-in-flight'){
     api.requestSharedPowerLifecycleReconcile('dc-repair-in-flight');await microtasks();
     reads[1].resolve(unknown);await microtasks();
     same(reads.length,2,'confirmation during a repair cannot chain another repair');
     same(published,[],'a failed repair publishes no power source');
     api.requestSharedPowerLifecycleReconcile('dc-repair-after-settlement');await microtasks();
     same(reads.length,3,'a separate Ready confirmation after settlement can repair the unknown source');
     reads[2].resolve(dc);
    }else if(repair)reads[1].resolve(dc);
    await microtasks();same(published,repair||outcome==='confirmed'?['dc']:[],'only the current source publishes');
    if(repair){api.requestSharedPowerLifecycleReconcile('dc-known-fixture');await microtasks();same(reads.length,outcome==='recheck-in-flight'?3:2,'known source does not read again');}
   }finally{
    stop();for(const read of reads)read.resolve({});await microtasks();
    state.power=priorPower;state.transport=priorTransport;same(state.nativeListeners.size,0,'all subscriptions returned');
   }
  }
 });
 await run('DC: same-generation Ready retires a held foreground power source read',async()=>{
  runtime.reset();const priorPower=state.power,priorTransport=state.transport;
  state.power={...priorPower,suspendSerial:7};
  const old=deferred(),fresh=deferred(),reads=[],published=[];
  state.transport={invoke(command,args,options){
   assert.equal(command,'power.sourceSnapshot');reads.push({args,timeout:options.timeoutMs,signal:options.signal});
   return reads.length===1?old.promise:fresh.promise;
  }};
  const stop=api.startForegroundPowerSourceRefresh(mode=>published.push(mode));
  const send=patch=>{state.power={...state.power,...patch};state.nativeListeners.get('power.lifecycleChanged')({...state.power});};
  try{
   await microtasks();assert.equal(reads.length,1,'first public Ready requests the initial foreground snapshot');
   send({publicationRevision:2,suspendSerial:8});await microtasks();
   assert.equal(reads.length,2,'coalesced Ready starts one new read while the old transport is still held');
   assert.equal(reads[0].signal.aborted,true,'coalesced Ready cancels the old read');
   assert.equal(reads[1].signal.aborted,false,'the new read remains live');
   assert.deepEqual(reads.map(({args,timeout})=>({args,timeout})),[{args:{refresh:true},timeout:2000},{args:{refresh:true},timeout:2000}]);
   fresh.resolve({known:true,acLine:0,generation:1,revision:101,batteryKnown:true,hasBattery:true});await microtasks();
   assert.equal(api.powerSourceMode.value,'dc');assert.deepEqual(published,['dc']);
   old.resolve({known:true,acLine:1,generation:1,revision:102,batteryKnown:true,hasBattery:true});await microtasks();
   assert.equal(api.powerSourceMode.value,'dc');assert.deepEqual(published,['dc'],'late pre-suspend AC cannot replace current DC even with a higher source revision');
   send({publicationRevision:3,inputReady:true});send({publicationRevision:4,suspendSerial:7});await microtasks();
   assert.equal(reads.length,2,'duplicate and stale Ready do not request another sample');
  }finally{
   stop();old.resolve({});fresh.resolve({});await microtasks();state.power=priorPower;state.transport=priorTransport;
   assert.equal(state.nativeListeners.size,0,'power and AC/DC subscriptions returned');
  }
 });
 for(const reentrant of [false,true])await run(reentrant?'DC: nested same-scope Ready retires the revoked AC/DC read':'DC: a later same-scope Ready cancels only the old source read and wakes its callers',async()=>{
  const priorPower=state.power,priorTransport=state.transport;
  state.power={...priorPower,publicationRevision:1,suspendSerial:10,observedNotificationSequence:20};
  const reads=[],published=[];
  state.transport={invoke(command,args,{signal,timeoutMs}){
   assert.equal(command,'power.sourceSnapshot');assert.equal(timeoutMs,2000);
   return new Promise((resolve,reject)=>{
    const read={args,aborted:false,resolve:r=>{signal.removeEventListener('abort',abort);resolve(r);}};
    function abort(){read.aborted=true;reject(Error('IPC request retired'));}
    signal.addEventListener('abort',abort,{once:true});reads.push(read);
   });
  }};
  const send=patch=>{state.power={...state.power,...patch};state.nativeListeners.get('power.lifecycleChanged')({...state.power});};
  const offPeer=reentrant?api.onSharedPowerLifecycle(power=>{
   if(power.publicationRevision===4&&!power.hardwareWritesAllowed)send({publicationRevision:5,hardwareWritesAllowed:true});
  }):()=>{};
  const stop=api.startForegroundPowerSourceRefresh(mode=>published.push(mode));
  const fact=(acLine,revision)=>({known:true,acLine,generation:1,revision:revision+(reentrant?10:0),batteryKnown:true,hasBattery:true});
  let pending;
  try{
   await microtasks();assert.equal(reads.length,1);reads[0].resolve(fact(1,1000));await microtasks();
   assert.deepEqual(published,['ac'],'the initial receipt must be newer than the previous case');
   send({publicationRevision:2,suspendSerial:11});await microtasks();assert.equal(reads.length,2);
   let received;pending=api.readPowerSourceMode().then(mode=>{received=mode;});
   send({publicationRevision:2});await microtasks();
   assert.equal(reads[1].aborted,false,'identical Ready keeps its read');assert.equal(reads.length,2);
   send({publicationRevision:3});await microtasks();
   assert.equal(reads[1].aborted,true,'a newer Ready replaces a pending source read');
   assert.equal(reads.length,3);assert.deepEqual(reads[2].args,{refresh:true});
   const before=api.getSharedPowerLifecycle();
   send(reentrant?{publicationRevision:4,hardwareWritesAllowed:false}:{publicationRevision:4,observedNotificationSequence:21});await microtasks();
   if(reentrant){const after=api.getSharedPowerLifecycle();assert.equal(after.publicationRevision,5);assert.equal(after.admissionRevision,before.admissionRevision+1);assert.equal(after.observedNotificationSequence,before.observedNotificationSequence);}
   assert.equal(reads[2].aborted,true,'same-generation merged Ready retires the prior IPC');
   assert.equal(reads.length,4,'only one successor starts before the held old reply');
   assert.deepEqual(reads[3].args,{refresh:true});
   reads[3].resolve(fact(0,1002));await microtasks();
   assert.equal(received,'dc','existing callers can use the fresh source without falling back to AC');
   reads[2].resolve(fact(1,1003));reads[1].resolve(fact(1,1001));await microtasks();
   assert.equal(api.powerSourceMode.value,'dc');assert.deepEqual(published,['ac','dc']);
   send({publicationRevision:6,observedNotificationSequence:22});await microtasks();
   assert.equal(reads.length,4,'a confirmed source and no live read need no extra snapshot');
  }finally{
   stop();offPeer();for(const read of reads)read.resolve({});await pending;await microtasks();
   state.power=priorPower;state.transport=priorTransport;
   assert.equal(state.nativeListeners.size,0);
  }
 });
 await run('DC: a newer scope hint fences old receipts while the cached phase is still Ready',async()=>{
  const priorPower=state.power,priorTransport=state.transport;
  state.power={...priorPower,suspendSerial:12,publicationRevision:1,observedNotificationSequence:30};
  const old=deferred(),fresh=deferred(),reads=[],published=[];
  state.transport={invoke(command,args,{signal}){
   assert.equal(command,'power.sourceSnapshot');reads.push(signal);
   return reads.length===1?old.promise:fresh.promise;
  }};
  const stop=api.startForegroundPowerSourceRefresh(mode=>published.push(mode));
  const send=(event,value)=>state.nativeListeners.get(event)(value);
  const fact=(acLine,revision)=>({known:true,acLine,generation:1,revision});
  try{
   await microtasks();same(reads.length,1,'one initial read');
   send('power.resumed',{generation:1,readbackScope:{suspendSerial:13,notificationSequence:31}});
   await microtasks();
   same(api.getSharedPowerLifecycle().phase,'ready','the cached phase remains available to the UI');
   same(api.getSharedPowerLifecycle().scopeReadbackPending,true,'public readback is still pending');
   same(reads[0].aborted,true,'public scope retires the old AC/DC read');
   old.resolve(fact(1,1100));
   for(const event of ['power.sourceChanged','power.acChanged','power.sourceHeartbeat'])send(event,fact(1,1101));
   await microtasks();
   same(api.powerSourceMode.value,null,'old AC/DC receipts cannot fill the suspended source');
   same(published,[],'no restore is requested while the newer scope is unverified');
   state.power={...state.power,suspendSerial:13,publicationRevision:2,observedNotificationSequence:31,hardwareWritesAllowed:false};
   send('power.lifecycleChanged',state.power);
   await microtasks();same(reads.length,2,'matching Ready starts one replacement read without device permission');
   fresh.resolve(fact(0,1102));await microtasks();
   same(api.powerSourceMode.value,'dc','only the matching observation updates the mode');
   same(published,['dc'],'exactly one current AC/DC callback');
  }finally{
   stop();old.resolve({});fresh.resolve({});await microtasks();
   state.power=priorPower;state.transport=priorTransport;
   assert.equal(state.nativeListeners.size,0);
  }
 });
 await run('DC: synchronous battery publication cannot restore a retired power scope',async()=>{
  const priorPower=state.power,priorTransport=state.transport;
  state.power={...priorPower,generation:2,suspendSerial:40,publicationRevision:500,observedNotificationSequence:500};
  const reads=[],published=[];
  state.transport={invoke(command,args,{signal}){
   assert.equal(command,'power.sourceSnapshot');
   return new Promise((resolve,reject)=>{
    const onAbort=()=>reject(Error('IPC request retired'));
    signal.addEventListener('abort',onAbort,{once:true});
    reads.push({signal,resolve:value=>{signal.removeEventListener('abort',onAbort);resolve(value);}});
   });
  }};
  const stop=api.startForegroundPowerSourceRefresh(mode=>published.push(mode));
  const publish=patch=>{state.power={...state.power,...patch};state.nativeListeners.get('power.lifecycleChanged')(state.power);};
  let nested=0;
  const stopWatch=api.watch(api.powerSourceBatteryPresent,value=>{
   if(value!==true||nested)return;
   ++nested;
   publish({generation:3,suspendSerial:41,publicationRevision:501,observedNotificationSequence:501,phase:'suspending',hardwareWritesAllowed:false});
  },{flush:'sync'});
  try{
   await microtasks();same(reads.length,1,'original foreground read is outstanding');
   state.nativeListeners.get('power.sourceHeartbeat')({known:true,ac:false,generation:2,revision:1300,batteryKnown:true,hasBattery:true});
   await microtasks();
   same(nested,1,'real reactive callback delivers sleep before the old heartbeat finishes');
   same(api.getSharedPowerLifecycle().phase,'suspending','new suspend is from the same public owner');
   same(reads[0].signal.aborted,true,'suspend releases the old foreground IPC');
   same(api.powerSourceMode.value,null,'superseded heartbeat must leave AC/DC unknown during suspend');
   same(api.tdpRuntimeStore.get().mode,null,'old heartbeat must leave TDP source unknown');
   same(published,[],'old heartbeat must not request foreground restore');
   publish({publicationRevision:502,observedNotificationSequence:502,phase:'ready',hardwareWritesAllowed:true});
   await microtasks();same(reads.length,2,'one current read after Ready');
   reads[1].resolve({known:true,acLine:0,generation:3,revision:1,batteryKnown:true,hasBattery:true});await microtasks();
   reads[0].resolve({known:true,acLine:1,generation:2,revision:1301});await microtasks();
   same(api.powerSourceMode.value,'dc','current scope accepts its own observation');
   same(published,['dc'],'replacement observation publishes once and late reply is inert');
  }finally{
   stopWatch();stop();for(const read of reads)read.resolve({});await microtasks();
   state.power=priorPower;state.transport=priorTransport;
   same(state.nativeListeners.size,0,'all subscriptions returned');
  }
 });
 for(const merged of [false,true])await run(`DC: old source receipts cannot enter during ${merged?'merged Ready':'Suspend'} fanout`,async()=>{
  const priorPower=state.power,priorTransport=state.transport,generation=merged?43:41;
  state.power={...priorPower,generation,suspendSerial:80,publicationRevision:700,observedNotificationSequence:700};
  const reads=[],published=[],immediate=[],settled=[];
  const fact=(revision,ac)=>({known:true,ac,generation,revision,batteryKnown:true,hasBattery:true});
  state.transport={invoke(command){assert.equal(command,'power.sourceSnapshot');reads.push(command);return Promise.resolve(fact(1800+reads.length,reads.length===1));}};
  const publish=patch=>{state.power={...state.power,...patch};state.nativeListeners.get('power.lifecycleChanged')(state.power);};
  const send=(name,value)=>state.nativeListeners.get(name)(value);
  let injected=0;
  const earlier=api.onSharedPowerLifecycle(power=>{
   if(power.suspendSerial!==81||injected)return;
   ++injected;
   send('power.sourceChanged',fact(1805,false));
   send('power.acChanged',fact(1805,false));
   send('power.sourceHeartbeat',fact(1805,false));
  },{observeSuspendSerial:true});
  const stop=api.startForegroundPowerSourceRefresh(mode=>published.push(mode));
  const offImmediate=api.onPowerSourceNotification('immediate',mode=>immediate.push(mode));
  const offSettled=api.onPowerSourceNotification('settled',mode=>settled.push(mode));
  try{
   await microtasks();same(api.powerSourceMode.value,'ac','original public scope has one confirmed AC read');
   publish({suspendSerial:81,publicationRevision:701,observedNotificationSequence:701,phase:merged?'ready':'suspending',hardwareWritesAllowed:merged});
   same(injected,1,'old source delivery occurs inside the preceding shared subscriber');
   same([published,immediate,settled],[['ac'],[],[]],'the old AC/DC receipt must not start a restore inside a newer public fanout');
   if(!merged){
    same(api.powerSourceMode.value,null,'Suspend clears the old mode');
    publish({publicationRevision:702,observedNotificationSequence:702,phase:'ready',hardwareWritesAllowed:true});
   }
   await microtasks();same(reads.length,2,'the current public Ready schedules one fresh source read');
   same(api.powerSourceMode.value,'dc','current Ready can still reconcile its DC source');
   same(published,['ac','dc'],'recovery publishes only the one new foreground result');
   send('power.sourceChanged',fact(1806,true));send('power.acChanged',fact(1806,true));
   same([immediate,settled],[['ac'],['ac']],'a current physical source transition still reaches both consumers');
  }finally{
   offSettled();offImmediate();stop();earlier();await microtasks();
   state.power=priorPower;state.transport=priorTransport;
   same(state.nativeListeners.size,0,'all source and public subscriptions returned');
  }
 });
 await run('DC: source receipts cannot get ahead of the shared sleep owner',async()=>{
  const priorPower=state.power,priorTransport=state.transport;
  state.power={...priorPower,generation:30,suspendSerial:70,publicationRevision:600,observedNotificationSequence:600};
  const reads=[],published=[],immediate=[],settled=[];
  state.transport={invoke(command,args,{signal}){
   assert.equal(command,'power.sourceSnapshot');
   return new Promise((resolve,reject)=>{
    const abort=()=>reject(Error('IPC request retired'));
    signal.addEventListener('abort',abort,{once:true});
    reads.push({signal,resolve:value=>{signal.removeEventListener('abort',abort);resolve(value);}});
   });
  }};
  const stop=api.startForegroundPowerSourceRefresh(mode=>published.push(mode));
  const publish=patch=>{state.power={...state.power,...patch};state.nativeListeners.get('power.lifecycleChanged')(state.power);};
  const fact=(generation,revision,ac)=>({known:true,ac,generation,revision,batteryKnown:true,hasBattery:true});
  const send=(name,value)=>state.nativeListeners.get(name)(value);
  const offImmediate=api.onPowerSourceNotification('immediate',mode=>immediate.push(mode));
  const offSettled=api.onPowerSourceNotification('settled',mode=>settled.push(mode));
  try{
   await microtasks();same(reads.length,1,'original foreground query is held');
   send('power.sourceHeartbeat',fact(32,1420,false));
   send('power.sourceChanged',fact(32,1421,true));
   send('power.acChanged',fact(32,1421,true));
   publish({generation:31,suspendSerial:71,publicationRevision:601,observedNotificationSequence:601,phase:'suspending',hardwareWritesAllowed:false});
   await microtasks();
   same(api.getSharedPowerLifecycle().phase,'suspending','the public owner accepted the suspend');
   same(reads[0].signal.aborted,true,'the public suspend retires the old read despite ahead source data');
   same(api.powerSourceMode.value,null,'unconfirmed source generation cannot populate AC or DC');
   same([published,immediate,settled],[[],[],[]],'source-only receipts do not launch foreground, immediate, or settled work');
   send('power.sourceHeartbeat',fact(32,1422,false));
   same(api.powerSourceMode.value,null,'source heartbeat cannot reopen a public suspend');
   publish({generation:32,suspendSerial:72,publicationRevision:602,observedNotificationSequence:602,phase:'ready',hardwareWritesAllowed:true});
   await microtasks();same(reads.length,2,'confirmed Ready starts the successor before any old reply');
   reads[1].resolve(fact(32,1423,false));await microtasks();
   reads[0].resolve(fact(32,1424,true));await microtasks();
   same(api.powerSourceMode.value,'dc','late old AC cannot overwrite the matching Ready observation');
   same([published,immediate,settled],[['dc'],[],[]],'only the current foreground receipt is used');
   publish({suspendSerial:73,publicationRevision:603,observedNotificationSequence:603});await microtasks();
   same(reads.length,3,'same-generation new boundary asks for a new source read');
   reads[2].resolve(fact(33,1425,true));await microtasks();
   same(api.powerSourceMode.value,null,'an IPC reply in a future generation is also withheld');
   same(published,['dc'],'a future reply cannot invoke the foreground consumer');
   publish({generation:33,suspendSerial:74,publicationRevision:604,observedNotificationSequence:604});await microtasks();
   same(reads.length,4,'Ready repairs the source after the unmatched IPC reply');
   reads[3].resolve(fact(33,1425,true));await microtasks();
   same(api.powerSourceMode.value,'ac','the same revision is usable in its confirmed generation');
   same(published,['dc','ac'],'exactly one current callback for each recovered source');
  }finally{
   offSettled();offImmediate();stop();for(const read of reads)read.resolve({});await microtasks();
   state.power=priorPower;state.transport=priorTransport;
   same(state.nativeListeners.size,0,'all subscriptions returned');
  }
 });
}
