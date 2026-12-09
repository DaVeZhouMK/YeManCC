// Production consumer/model replay. No game process, network or hardware acquisition.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';import {createServer} from 'node:http';
import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {withHwinfoFixtureOutput} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),workspace='G:/YeManCC-Work',args=process.argv.slice(2);
const browserMode=args[0]==='--browser'&&args.length===3;
assert(browserMode||args[0]==='--model-only'&&args.length===1,
  'Use --model-only or --browser <workspace Playwright entry> <workspace Chromium executable>');
assert(!process.env.YMCC_GAME_LOGO_OUT,'YMCC_GAME_LOGO_OUT is retired; this fixture uses self-cleaning scratch');
assert(!process.env.ESBUILD_BINARY_PATH,'Unset ESBUILD_BINARY_PATH for this fixture');
function workspaceFile(file){
  const physical=fs.realpathSync.native(path.resolve(file)),relative=path.relative(workspace,physical);
  assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&fs.statSync(physical).isFile(),
    'Game-logo fixture dependency must resolve inside the workspace');
  return physical;
}
const [playwright,executablePath]=browserMode?args.slice(1).map(workspaceFile):[];
await withHwinfoFixtureOutput(null,'game-logo',async(out,env)=>{
const req=createRequire(path.join(root,'package.json')),esbuild=workspaceFile(req.resolve('esbuild'));
const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:workspaceFile(createRequire(esbuild).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));
Object.assign(process.env,scoped);let stop;
try {
const {build,stop:stopBuild}=req(esbuild);stop=stopBuild;
const bundle=await build({stdin:{contents:"export * from './src/bridge/gameLogoConsumer.ts';export * from './src/bridge/monitorHudSampleSource.ts';export * from './src/bridge/monitorHudModel.ts';",resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'node',format:'esm',alias:{'@':path.join(root,'src')}});
const model=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64')),checks=[];
const drain=async()=>{for(let i=0;i<12;i++)await Promise.resolve()};
// Real converter with controllable browser boundaries and no real files.
const [converterBundle]=(await build({entryPoints:['src/bridge/monitorHudUnderlayImport.ts'],bundle:true,write:false,format:'cjs'})).outputFiles;
function rasterFixture(){
  const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
  const header=deferred(),decode=deferred(),module={exports:{}};
  const calls={read:0,decode:0,canvas:0,close:0};
  const png=Uint8Array.of(137,80,78,71,13,10,26,10).buffer;
  const file={size:12,slice(){return {arrayBuffer(){calls.read++;return header.promise;}};}};
  const bitmap={width:1,height:1,close(){calls.close++;}};
  const pixels={data:Uint8ClampedArray.of(255,0,0,128)};
  const ctx={drawImage(){},getImageData:()=>pixels,putImageData(){}};
  const raster='data:image/webp;base64,AAAA';
  vm.runInNewContext(converterBundle.text,{module,createImageBitmap(){calls.decode++;return decode.promise;},
    document:{createElement(){calls.canvas++;return {getContext:()=>ctx,toDataURL:()=>raster};}}});
  return {prepare:module.exports.prepareHudUnderlayFile,file,bitmap,header,decode,png,calls,pixels,raster};
}
for(const edge of ['initial denial','late header','late header rejection','late bitmap','late bitmap rejection','current header rejection','current bitmap rejection','current bitmap','legacy bitmap']){
  const f=rasterFixture();let current=edge!=='initial denial';
  const job=edge==='legacy bitmap'?f.prepare(f.file):f.prepare(f.file,()=>current);
  if(edge==='initial denial'){
    assert.equal(await job,null);assert.deepEqual(f.calls,{read:0,decode:0,canvas:0,close:0});
  }else if(edge.includes('header')){
    current=edge.startsWith('current');
    if(edge.endsWith('rejection')) f.header.reject(Error('header failed'));else f.header.resolve(f.png);
    if(current) await assert.rejects(job,/header failed/);else assert.equal(await job,null);
    assert.deepEqual(f.calls,{read:1,decode:0,canvas:0,close:0});
  }else{
    f.header.resolve(f.png);await drain();assert.equal(f.calls.decode,1);
    current=!edge.startsWith('late');
    const failed=edge.endsWith('rejection');
    if(failed) f.decode.reject(Error('decoder failed'));else f.decode.resolve(f.bitmap);
    if(failed&&current) await assert.rejects(job,/无法读取/);
    else assert.equal(await job,current?f.raster:null);
    assert.deepEqual(f.calls,{read:1,decode:1,canvas:current&&!failed?2:0,close:failed?0:1});
    if(current&&!failed) assert.deepEqual([...f.pixels.data],[54,54,54,128]);
  }
  checks.push(`real raster converter: ${edge}`);
}
const testPower={current:()=>({key:'fixture',powerScope:[1,0,0],powerPublicationRevision:1}),subscribe:()=>()=>{}};
const game=(pid=2077,name='Cyberpunk2077')=>({pid,processCreated:'123456'+pid,path:'D:\\Games\\'+name+'\\'+name+'.exe',name,title:name,ts:1000});
function harness(){let listener,reads=0,prepares=0,subscriptions=0,releases=0,now=1000;const readsPending=[];const owner=model.createGameLogoConsumer({power:testPower,now:()=>now,subscribeGame(cb){subscriptions++;listener=cb;cb(null);return()=>{releases++}},read(exe){reads++;return new Promise(resolve=>readsPending.push({exe,resolve}))},async prepare(raw){prepares++;return 'prepared:'+raw}});return {owner,readsPending,emit:g=>listener(g),time:t=>now=t,stats:()=>({reads,prepares,subscriptions,releases})}}
let h=harness(),one=[],two=[];const off1=h.owner.subscribe(image=>one.push(image)),off2=h.owner.subscribe(image=>two.push(image));assert.equal(h.stats().subscriptions,1);h.emit(game());h.emit({...game(),ts:9999,title:'another title'});assert.equal(h.stats().reads,1);h.readsPending.shift().resolve({image:'logo-a',revision:'a'});await drain();assert.equal(one.at(-1),'prepared:logo-a');assert.equal(two.at(-1),'prepared:logo-a');checks.push('two consumers share one recognition subscription/read/conversion; title and heartbeat do not reread');
h.emit(game(8,'Other'));assert.equal(one.at(-1),'');h.emit(game(9,'Third'));assert.equal(h.stats().reads,2);h.readsPending.shift().resolve({image:'stale-b',revision:'b'});await drain();assert.equal(h.stats().reads,3);assert(!one.includes('prepared:stale-b'));h.readsPending.shift().resolve({image:'logo-c',revision:'c'});await drain();assert.equal(one.at(-1),'prepared:logo-c');checks.push('latest target wins; one concurrent request; old game cannot overwrite current image');
h.emit(game());await drain();assert.equal(h.stats().reads,3);assert.equal(one.at(-1),'prepared:logo-a');h.owner.invalidate();assert.equal(one.at(-1),'');h.readsPending.shift().resolve(null);await drain();assert.equal(one.at(-1),'');assert.equal(h.stats().reads,4);checks.push('return-to-library invalidates positives and missing slots; no logo means empty');
const history=one.length;off1();h.emit(game(30,'Later'));assert.equal(one.length,history);off2();h.readsPending.shift().resolve({image:'late',revision:'late'});await drain();assert.equal(h.stats().releases,1);assert.equal(h.stats().prepares,2);checks.push('last consumer releases recognition; inactive completion never decodes or publishes');
h=harness();let image='';let off=h.owner.subscribe(v=>image=v);for(const invalid of [{...game(),path:'https://example/game.exe'},{...game(),path:'game.exe'},{...game(),processCreated:'0'},null])h.emit(invalid);assert.equal(h.stats().reads,0);h.emit(game());off();h.readsPending.shift().resolve({image:'ignored',revision:'a'});await drain();assert.equal(image,'');checks.push('missing/untrusted identities do not trigger reads; pending requests lose ownership on close');
for(const preset of ['none','tifa','ac8-pink','custom','game-logo']){const prefs=model.normalizeMonitorOutput({ymcc:{underlayPreset:preset,underlayImage:'data:image/png;base64,AAAA'}});assert.equal(prefs.ymcc.underlayPreset,preset);assert.equal(prefs.ymcc.underlay,preset);const saved=JSON.parse(JSON.stringify(prefs));assert(!JSON.stringify(saved).includes('gameLogo'));assert.equal(model.normalizeMonitorOutput(saved).ymcc.underlayPreset,preset)}checks.push('selection persists with prior image choices; runtime logo is absent from serialized preferences');
const data=model.makeHudFixture(),a={...data,gameLogo:'data:image/png;base64,AAAA'},b={...data,gameLogo:'data:image/png;base64,BBBB'};assert(!model.sameHudData(a,b));assert(model.sameHudData(a,{...a}));assert.equal(model.boundedHudData(a).gameLogo,a.gameLogo);for(const bad of ['https://example/logo.png','file:///D:/logo.png','data:image/svg+xml;base64,AAAA','data:image/png;base64,'+'A'.repeat(45001)])assert.equal(model.boundedHudData({...data,gameLogo:bad}).gameLogo,'');checks.push('wire bounds reject remote/file/SVG/oversize images; logo-only changes trigger paint');
let logoListener,logoSubscribe=0,logoRelease=0;const source=model.createHudSampleSource({now:()=>1000,subscribeSnapshot(){return()=>{}},subscribeTdp(){return()=>{}},readOnce:async()=>null,acquire:()=>()=>{},subscribeGameLogo(cb){logoSubscribe++;logoListener=cb;cb('data:image/png;base64,AAAA');return()=>logoRelease++}});const release=source.acquire();for(let i=0;i<200;i++)source.sample();assert.equal(logoSubscribe,0);source.setGameLogoEnabled(true);assert.equal(logoSubscribe,1);for(let i=0;i<200;i++)assert.equal(source.sample().gameLogo,'data:image/png;base64,AAAA');source.setGameLogoEnabled(false);assert.equal(logoRelease,1);assert.equal(source.sample().gameLogo,undefined);source.setGameLogoEnabled(true);release();assert.equal(logoRelease,2);checks.push('200 sensor samples cause zero asset reads; subscription exists only for enabled game LOGO and active output');
// Retained listeners must not receive an older game's result after a first
// listener synchronously advances recognition (the preview and HUD share it).
const reentrantFailures=[];
{
  const view=harness(),later=[];
  const removeEarly=view.owner.subscribe(value=>{
    if(value==='prepared:old-target')view.emit(game(81,'NewTarget'));
  });
  const removeLater=view.owner.subscribe(value=>later.push(value));
  const hud=model.createHudSampleSource({now:()=>1000,subscribeSnapshot:()=>()=>{},subscribeTdp:()=>()=>{},
    readOnce:async()=>null,acquire:()=>()=>{},subscribeGameLogo:view.owner.subscribe});
  hud.setGameLogoEnabled(true);const removeHud=hud.acquire();
  view.emit(game(80,'OldTarget'));view.readsPending.shift().resolve({image:'old-target',revision:'old'});await drain();
  assert.equal(view.stats().reads,2);assert.equal(view.readsPending.length,1);
  if(later.includes('prepared:old-target')||hud.sample().gameLogo!==undefined)reentrantFailures.push('old target delivered to later consumer after successor reset');
  view.readsPending.shift().resolve({image:'new-target',revision:'new'});await drain();
  assert.equal(later.at(-1),'prepared:new-target');assert.equal(hud.sample().gameLogo,'prepared:new-target');
  removeEarly();removeLater();removeHud();
  assert.equal(view.stats().releases,1);
}
{
  const view=harness(),later=[];let removeLater;
  const listener=value=>later.push(value);
  const removeEarly=view.owner.subscribe(value=>{
    if(value==='prepared:shared-logo'){removeLater();removeLater=view.owner.subscribe(listener);}
  });
  removeLater=view.owner.subscribe(listener);
  view.emit(game(82,'SameCallback'));view.readsPending.shift().resolve({image:'shared-logo',revision:'shared'});await drain();
  if(later.filter(value=>value==='prepared:shared-logo').length!==1)reentrantFailures.push('retired slot hit after same callback resubscribed');
  assert.equal(view.stats().subscriptions,1);assert.equal(view.stats().reads,1);
  removeEarly();removeLater();assert.equal(view.stats().releases,1);
}
assert.deepEqual(reentrantFailures,[]);
checks.push('nested target switch invalidates old dispatch; retired slots never publish into same-function successor');
// Deferred production consumer, with a controllable stand-in for the sole power reader.
const explicitPowerRejection = new Error('explicit media power rejection');
function sleepHarness(initial) {
  let permit=initial, notify, gameListener, disposed=0;
  const reads=[], rasters=[], images=[];
  const owner=model.createGameLogoConsumer({now:()=>1000,
    power:{current:()=>permit,subscribe(cb){notify=cb;return()=>{disposed++;notify=undefined;}}},
    subscribeGame(cb){gameListener=cb;return()=>{gameListener=undefined;};},
    read(path,origin){return new Promise((resolve,reject)=>reads.push({path,origin,resolve,reject}));},
    retryReadOnPublicationRetirement:error=>error===explicitPowerRejection,
    prepare(raw,current){return new Promise(resolve=>rasters.push({raw,current,resolve}));}});
  return {reads,rasters,images,owner,off:owner.subscribe(i=>images.push(i)),emit:(g=game())=>gameListener(g),
    power(next,deliver=true){permit=next;if(deliver)notify?.();},disposed:()=>disposed};
}
const ready=(serial,sequence,local=0,revision=12)=>({key:`1:${serial}:${sequence}:${local}`,powerScope:[1,serial,sequence],powerPublicationRevision:revision});
const raw=(image)=>({image,revision:image});
const powerFailures=[];
for(const [name,test] of Object.entries({
  async 'unknown does not start a read; Ready uses its exact permit'(){
    const x=sleepHarness(null);x.emit();assert.equal(x.reads.length,0);
    const permit=ready(2,4);x.power(permit);assert.equal(x.reads.length,1);assert.deepEqual(x.reads[0].origin,permit);x.off();
    assert.equal(x.disposed(),1);x.reads[0].resolve(raw('after-release'));await drain();assert.equal(x.rasters.length,0);
  },
  async 'read from coalesced Ready-to-Ready never decodes under successor'(){
    const x=sleepHarness(ready(2,4));x.emit();x.power(ready(3,5));assert.equal(x.reads.length,1);
    x.reads[0].resolve(raw('stale'));await drain();assert.equal(x.rasters.length,0);assert.equal(x.reads.length,2);
    x.reads[1].resolve(raw('fresh'));await drain();x.rasters[0].resolve('fresh-image');await drain();assert.equal(x.images.at(-1),'fresh-image');x.off();
  },
  async 'same tuple with intervening local revocation never publishes old raster'(){
    const x=sleepHarness(ready(2,4));x.emit();x.reads[0].resolve(raw('old'));await drain();
    assert.equal(x.rasters[0].current(),true);
    x.power(ready(2,4,1),false); // getter leads this consumer's callback
    assert.equal(x.rasters[0].current(),false);assert.equal(x.reads.length,1);
    x.rasters[0].resolve('old-image');await drain();assert(!x.images.includes('old-image'));assert.equal(x.reads.length,2);x.off();
  },
  async 'scope retirement clears display and positive cache; metadata is not a new scope'(){
    const x=sleepHarness(ready(2,4));x.emit();x.reads[0].resolve(raw('old'));await drain();
    x.rasters[0].resolve('old-image');await drain();assert.equal(x.images.at(-1),'old-image');
    x.power(ready(2,4,0,13));assert.equal(x.images.at(-1),'old-image');assert.equal(x.reads.length,1);
    x.power(null);assert.equal(x.images.at(-1),'');x.emit(game(17,'Other'));x.emit();assert.equal(x.reads.length,1);
    x.power(ready(2,5));assert.equal(x.reads.length,2);assert.equal(x.images.at(-1),'');x.off();
  },
  async 'denied conversion cannot cache a negative or start another read'(){
    const x=sleepHarness(ready(2,4));x.emit();x.reads[0].resolve(raw('old'));await drain();
    x.power(null);assert.equal(x.rasters[0].current(),false);
    x.rasters[0].resolve(null);await drain();assert.equal(x.reads.length,1);
    x.power(ready(2,4,1));assert.equal(x.reads.length,2);x.off();
  },
  async 'explicit power rejection after same-scope publication movement retries once with the fresh proof'(){
    const x=sleepHarness(ready(2,4));x.emit();x.power(ready(2,4,0,13));
    assert.equal(x.reads.length,1);x.reads[0].reject(explicitPowerRejection);await drain();
    assert.equal(x.reads.length,2);assert.deepEqual(x.reads[1].origin,ready(2,4,0,13));
    x.reads[1].resolve(raw('replacement'));await drain();x.rasters[0].resolve('replacement-image');await drain();
    assert.equal(x.images.at(-1),'replacement-image');x.off();
  },
  async 'retry never spins even if another publication supersedes the second dispatch'(){
    const x=sleepHarness(ready(2,4));x.emit();x.power(ready(2,4,0,13),false);
    x.reads[0].reject(explicitPowerRejection);await drain();assert.equal(x.reads.length,2);
    x.power(ready(2,4,0,14),false);x.reads[1].reject(explicitPowerRejection);await drain();
    assert.equal(x.reads.length,2);assert.deepEqual(x.images,['']);x.off();
  },
  async 'timeouts, equally numbered power rejections and successful reads do not replay'(){
    for (const [error,advanced] of [[new Error('IPC command timed out'),true],[explicitPowerRejection,false],[null,true]]) {
      const x=sleepHarness(ready(2,4));x.emit();if(advanced)x.power(ready(2,4,0,13));
      if(error)x.reads[0].reject(error);else x.reads[0].resolve(null);
      await drain();assert.equal(x.reads.length,1);x.off();
    }
  },
  async 'a target switch retires the old read and starts only the current target'(){
    const x=sleepHarness(ready(2,4));x.emit();x.power(ready(2,4,0,13));x.emit(game(8,'Other'));
    x.reads[0].reject(explicitPowerRejection);await drain();
    assert.equal(x.reads.length,2);assert.equal(x.reads[1].path,game(8,'Other').path);x.off();
  },
  async 'late reconciliation cannot leak a retired logo to a new subscriber'(){
    const x=sleepHarness(ready(2,4));x.emit();x.reads[0].resolve(raw('old'));await drain();
    x.rasters[0].resolve('old-image');await drain();x.power(null,false);
    const next=[];const end=x.owner.subscribe(v=>next.push(v));assert.deepEqual(next,['']);end();x.off();
  },
})) {try {await test();checks.push(name);}catch(error){powerFailures.push({name,error:String(error)});}}
assert.deepEqual(powerFailures,[]);
// Exercise the actual IPC error classifier: a lookalike error is not a Native receipt.
const adapterPort={};globalThis.__ymccLogoAdapterPort=adapterPort;
try{
  const ports={
    './ipc':`export {IpcRemoteError} from './ipc.ts';export const isNativeRuntime=true;export const invoke=(...args)=>globalThis.__ymccLogoAdapterPort.invoke(...args);`,
    './gamedetect':`export const subscribeGameStatus=cb=>{const p=globalThis.__ymccLogoAdapterPort;p.game=cb;return()=>{delete p.game;};};`,
    './powerLifecycleState':`export {sharedPowerOperationKey,sharedPowerWriteScope} from './powerLifecycleState.ts';export const getSharedPowerLifecycle=()=>globalThis.__ymccLogoAdapterPort.snapshot;export const onSharedPowerLifecycle=cb=>{const p=globalThis.__ymccLogoAdapterPort;p.notify=cb;return()=>{delete p.notify;};};`,
    './monitorHudUnderlayImport':`export async function prepareHudUnderlayFile(){throw Error('null result must not reach raster preparation');}`,
  };
  const adapter=await build({stdin:{contents:`export {subscribeMonitorGameLogo} from './src/bridge/monitorGameLogo.ts';export {IpcRemoteError} from './src/bridge/ipc.ts';`,resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'node',format:'esm',plugins:[{name:'logo-adapter-ipc-ports',setup(b){
    b.onResolve({filter:/^\.\//},a=>a.importer.endsWith('monitorGameLogo.ts')&&Object.hasOwn(ports,a.path)?{path:a.path,namespace:'logo-adapter-test'}:undefined);
    b.onLoad({filter:/.*/,namespace:'logo-adapter-test'},a=>({contents:ports[a.path],resolveDir:path.join(root,'src/bridge')}));
  }}]});
  const {subscribeMonitorGameLogo,IpcRemoteError}=await import('data:text/javascript;base64,'+Buffer.from(adapter.outputFiles[0].text).toString('base64'));
  for(const [error,retry] of [[new IpcRemoteError('media-power-transition'),true],[new Error('media-power-transition'),false]]){
    adapterPort.snapshot={phase:'ready',known:true,hardwareWritesAllowed:true,generation:1,suspendSerial:2,observedNotificationSequence:4,publicationRevision:12};
    const reads=[];adapterPort.invoke=(cmd,args,options)=>new Promise((resolve,reject)=>reads.push({cmd,args,options,resolve,reject}));
    const end=subscribeMonitorGameLogo(()=>{});
    try{
      adapterPort.game(game());assert.equal(reads.length,1);assert.equal(reads[0].args.powerPublicationRevision,12);
      adapterPort.snapshot={...adapterPort.snapshot,publicationRevision:13};adapterPort.notify();
      assert.equal(reads.length,1);reads[0].reject(error);await drain();assert.equal(reads.length,retry?2:1);
      if(retry){
        assert.equal(reads[1].cmd,'customSteamLibrary.gameLogo');
        assert.deepEqual(reads[1].args,{executable:game().path,powerScope:[1,2,4],powerPublicationRevision:13});
        assert.deepEqual(reads[1].options,{timeoutMs:10000});reads[1].resolve(null);await drain();
      }
      checks.push(retry?'renderer adapter retries only the explicit Native power rejection':'renderer adapter rejects lookalike transport error');
    }finally{end();}
  }
}finally{delete globalThis.__ymccLogoAdapterPort;}
if(!browserMode){console.log(JSON.stringify({ok:true,modelChecks:checks.length,browser:'NOT_RUN'}));return;}
// Use a fixed synthetic raster; never probe the installed game or asset cache.
const original='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const contents=String.raw`import {mountMonitorHud} from './src/bridge/monitorHudRenderer.ts';import {makeHudFixture,normalizeMonitorOutput,HUD_LAYOUTS} from './src/bridge/monitorHudModel.ts';import {prepareHudUnderlayFile} from './src/bridge/monitorHudUnderlayImport.ts';
let prefs=normalizeMonitorOutput(),fixture=makeHudFixture(),renderer=null;window.__layouts=HUD_LAYOUTS.map(x=>x.value);
window.__prepare=async raw=>{const binary=atob(raw.slice(raw.indexOf(',')+1)),bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));const image=await prepareHudUnderlayFile(new File([bytes],'logo.png'));fixture={...fixture,gameLogo:image};return image};
window.__set=async(layout,opacity=.25)=>{renderer?.dispose();prefs=normalizeMonitorOutput({ymcc:{layout,scale:1.4,underlayPreset:'game-logo',underlayOpacity:opacity}});renderer=mountMonitorHud(document.querySelector('#hud'),{preferences:prefs,data:fixture});};
window.__image=value=>renderer.update(prefs,{...fixture,gameLogo:value});window.__shape=()=>{const panel=document.querySelector('[data-monitor-hud]'),image=panel.querySelector('.hud-image-underlay'),rect=panel.getBoundingClientRect();return{width:rect.width,height:rect.height,images:panel.querySelectorAll('.hud-image-underlay').length,source:image?.getAttribute('src'),opacity:image?getComputedStyle(image).opacity:null}};`;
const built=await build({stdin:{contents,resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'browser',format:'iife',alias:{'@':path.join(root,'src')},plugins:[monitorHudVuePlugin(root)]});
const html='<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#253041}#hud{width:1920px}</style><div id="hud"></div><script>'+built.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script>';
const server=createServer((_,res)=>{res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html)});const {chromium}=req(playwright);let browser,ok=false;const errors=[],layouts=[];
try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});browser=await chromium.launchPersistentContext(path.join(out,'profile'),{headless:true,executablePath,viewport:{width:1920,height:1080},env:{...env,USERPROFILE:out,HOME:out,APPDATA:out,LOCALAPPDATA:out,PLAYWRIGHT_BROWSERS_PATH:out},args:['--disable-breakpad','--disable-background-networking','--disk-cache-dir='+path.join(out,'disk-cache')]});const page=await browser.newPage();page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.__prepare);const image=await page.evaluate(raw=>window.__prepare(raw),original);assert(image.length<=45000);assert(image.startsWith('data:image/webp;base64,'));fs.writeFileSync(path.join(out,'PREVIEW-LOGO.txt'),image);
for(const layout of await page.evaluate(()=>window.__layouts)){await page.evaluate(l=>window.__set(l),layout);await page.waitForTimeout(40);const before=await page.evaluate(()=>window.__shape());assert.equal(before.images,1);assert.equal(before.source,image);assert.equal(before.opacity,'0.25');await page.evaluate(()=>window.__image(''));await page.waitForTimeout(30);const absent=await page.evaluate(()=>window.__shape());assert.equal(absent.images,0);assert(Math.abs(before.width-absent.width)<.1);assert(Math.abs(before.height-absent.height)<.1);await page.evaluate(image=>window.__image(image),image);await page.waitForTimeout(30);const returned=await page.evaluate(()=>window.__shape());assert.equal(returned.images,1);assert.equal(before.width,returned.width);layouts.push({layout,width:before.width,height:before.height});}
await page.evaluate(()=>window.__set('capsule',.5));await page.waitForTimeout(70);assert.equal((await page.evaluate(()=>window.__shape())).opacity,'0.5');await page.locator('[data-monitor-hud]').screenshot({path:path.join(out,'cyberpunk-logo-preview.png')});checks.push('actual image alpha trim/grayscale/WebP normalization; 13 layouts keep size through show/hide and opacity changes');assert.deepEqual(errors,[]);ok=true;
}finally{try{await browser?.close();}finally{if(server.listening)await new Promise(r=>server.close(r));}fs.writeFileSync(path.join(out,'GAME-LOGO-RESULT.json'),JSON.stringify({ok,checks,layouts,errors,usedRealLocalLogo:false,scope:'Shared consumer plus production model, raster converter and Vue renderer. Native read-only cache audited separately; no live game or installed HUD acceptance.'},null,2));}
console.log(JSON.stringify({ok,checks:checks.length,layouts:layouts.length,out}));
}finally{
  try{await stop?.();}finally{
    for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
}
});
