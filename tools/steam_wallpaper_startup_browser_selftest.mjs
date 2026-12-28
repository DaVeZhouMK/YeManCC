import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';

const root=path.resolve(import.meta.dirname,'..'),out=process.argv[2],onlyScenario=process.argv[3];
const selectedArgs=process.argv.slice(4),waitIndex=selectedArgs.indexOf('--native-binding-wait');
const freezeHomeHolder=selectedArgs.includes('--freeze-home-holder');
if(freezeHomeHolder&&(onlyScenario!=='normal-home-delayed-holder'||selectedArgs.length!==2||!selectedArgs.includes('--single-viewport')))throw Error('WALLPAPER_FREEZE_HOME_HOLDER_SCOPE');
const blurHomeHolder=selectedArgs.includes('--blur-home-holder');
if(blurHomeHolder&&(onlyScenario!=='normal-home-delayed-holder'||selectedArgs.length!==2||!selectedArgs.includes('--single-viewport')))throw Error('WALLPAPER_BLUR_HOME_HOLDER_SCOPE');
const documentRetirement=selectedArgs.includes('--document-retirement');
if(documentRetirement&&(onlyScenario!=='remount-on-shared-socket'||selectedArgs.length!==2||!selectedArgs.includes('--single-viewport')))throw Error('WALLPAPER_DOCUMENT_RETIREMENT_SCOPE');
const teardownFlags=selectedArgs.filter(arg=>arg.startsWith('--teardown-variant='));
if(teardownFlags.length>1)throw Error('WALLPAPER_TEARDOWN_VARIANT_DUPLICATE');
if(selectedArgs.includes('--teardown-variant'))throw Error('WALLPAPER_TEARDOWN_VARIANT_EMPTY');
const teardownVariant=teardownFlags.length?teardownFlags[0].slice('--teardown-variant='.length):null;
if(teardownVariant!==null&&!['normal','router-failure'].includes(teardownVariant))throw Error('WALLPAPER_TEARDOWN_VARIANT_UNKNOWN_OR_EMPTY');
const bindingWaitVariant=waitIndex<0?null:selectedArgs[waitIndex+1]||'normal';
const hudTeardownFlags=selectedArgs.filter(arg=>arg.startsWith('--hud-module-teardown='));
if(hudTeardownFlags.length>1)throw Error('HUD_MODULE_TEARDOWN_DUPLICATE');
if(selectedArgs.includes('--hud-module-teardown'))throw Error('HUD_MODULE_TEARDOWN_EMPTY');
const hudTeardownVariant=hudTeardownFlags.length?hudTeardownFlags[0].slice('--hud-module-teardown='.length):null;
if(hudTeardownVariant!==null&&!['router-failure','normal'].includes(hudTeardownVariant))throw Error('HUD_MODULE_TEARDOWN_UNKNOWN_OR_EMPTY');
const hudOnlyAt=selectedArgs.indexOf('--hud-only-bootstrap'),hudOnlyVariant=hudOnlyAt<0?null:selectedArgs[hudOnlyAt+1]||'normal';
const hudStartupFlags=selectedArgs.filter(arg=>arg.startsWith('--hud-startup-variant='));
if(hudStartupFlags.length>1)throw Error('HUD_STARTUP_VARIANT_DUPLICATE');
if(selectedArgs.includes('--hud-startup-variant'))throw Error('HUD_STARTUP_VARIANT_EMPTY');
const hudStartupVariant=hudStartupFlags.length?hudStartupFlags[0].slice('--hud-startup-variant='.length):null;
const realSiblingStartup=selectedArgs.includes('--real-sibling-startup');
if(selectedArgs.filter(arg=>arg==='--real-sibling-startup').length>1)throw Error('REAL_SIBLING_STARTUP_DUPLICATE');
const siblingStartupVariants=['wallpaper-first-patch','wallpaper-second-patch','wallpaper-second-patch-committed','wallpaper-global','wallpaper-global-committed','updater-global-committed','normal'];
if(realSiblingStartup&&!siblingStartupVariants.includes(hudStartupVariant)||!realSiblingStartup&&siblingStartupVariants.slice(0,-1).includes(hudStartupVariant))throw Error('REAL_SIBLING_STARTUP_SCOPE');
if(hudStartupVariant!==null&&![...siblingStartupVariants,'before-registration','after-registration','diagnostic-publication','wallpaper-error','updater-error'].includes(hudStartupVariant))throw Error('HUD_STARTUP_VARIANT_UNKNOWN_OR_EMPTY');
if(hudOnlyVariant&&!['normal','off','invalid','revoked','dispose','already-defined','already-revoked'].includes(hudOnlyVariant))throw Error('Known explicit HUD-only bootstrap selector required');
const bootstrapConsumers=selectedArgs.includes('--bootstrap-consumers')||!!hudOnlyVariant,entryOverrideIndex=selectedArgs.indexOf('--entry-source'),entrySourceOverride=entryOverrideIndex<0?null:path.resolve(selectedArgs[entryOverrideIndex+1]||'');
if((bootstrapConsumers&&(bindingWaitVariant!=='normal'||onlyScenario!=='cold-connected-later'))||(entrySourceOverride&&!bootstrapConsumers))throw Error('Bootstrap consumers/entry fault selection requires original cold-connected-later normal binding-wait');
if(hudTeardownVariant&&(hudOnlyVariant!=='already-defined'||onlyScenario!=='cold-connected-later'||bindingWaitVariant!=='normal'||teardownVariant||!selectedArgs.includes('--single-viewport')))throw Error('HUD_MODULE_TEARDOWN_SCOPE');
if(hudStartupVariant&&(hudOnlyVariant!=='already-defined'||onlyScenario!=='cold-connected-later'||bindingWaitVariant!=='normal'||teardownVariant||hudTeardownVariant||!selectedArgs.includes('--single-viewport')))throw Error('HUD_STARTUP_VARIANT_SCOPE');
const overrideIndex=selectedArgs.indexOf('--wallpaper-source'),wallpaperSourceOverride=overrideIndex<0?null:path.resolve(selectedArgs[overrideIndex+1]||'');
if(teardownVariant&&(onlyScenario!=='late-home-no-route-remount'||bindingWaitVariant||bootstrapConsumers||!selectedArgs.includes('--single-viewport')))throw Error('WALLPAPER_TEARDOWN_VARIANT_SCOPE');
if(wallpaperSourceOverride&&!bindingWaitVariant&&!teardownVariant&&!(['normal-home-delayed-holder','late-home-silent-router'].includes(onlyScenario)&&selectedArgs.includes('--single-viewport')))throw Error('Wallpaper source fault selection requires an explicit original scenario variant');
if(bindingWaitVariant&&(!['normal','hidden','dispose','off','invalid','revoked'].includes(bindingWaitVariant)||onlyScenario!=='cold-connected-later'))throw Error('Native binding wait requires the original cold-connected-later scenario and one known variant');
const viewports=bindingWaitVariant||selectedArgs.includes('--single-viewport')?[{width:1280,height:800}]:[{width:1280,height:800},{width:1920,height:1200},{width:1920,height:1080},{width:3840,height:2160}];
if(!out)throw Error('validation directory required (react.js and react-dom.js)');
const scenarios=['shared-connected','cold-connected-later','legacy-cold-no-ready','send-once-fails','hidden-then-visible','remount-on-shared-socket','dispose-while-mounted','late-home-no-route-remount','late-home-native-selection','late-home-delayed-native-root','late-home-silent-router','late-home-orphan','late-nonhome-idle','normal-home-delayed-holder','detail-ignores-home-holder','pending-ready-dedupe','screensaver-obscures-visible-main','screensaver-keeps-main-focus','home-qam-same-foreground'];
const wakeScenario='win5-wake-no-dom-focus';
if(onlyScenario&&!scenarios.includes(onlyScenario)&&onlyScenario!==wakeScenario)throw Error('Unknown wallpaper scenario: '+onlyScenario);
const wakeFlags=selectedArgs.filter(arg=>arg==='--wake-variant'||arg.startsWith('--wake-variant='));
const wakeVariant=wakeFlags[0]?.slice('--wake-variant='.length);
if(wakeFlags.length&&(wakeFlags.length!==1||onlyScenario!==wakeScenario||!['power-ready-first-frame','power-ready-held-play','slow-focus','late-blur','late-trusted-focus','late-menu-open','parked-menu-open','hidden-notice','hint-before-freeze','hint-before-freeze-host-off','hint-before-persisted-pagehide','parked-frozen-blur','parked-hidden-blur','trace-budget','context-reissued','composition-reissued','route-left','selection-replaced','fallback-receipt','fallback-range-stall','renewed-hint','isolated-context-timeout','context-timeout-reordered-probe','context-timeout-older-probe','context-timeout-withdrawn','context-timeout-superseded','shortcut-empty'].includes(wakeVariant)))throw Error('WALLPAPER_WAKE_VARIANT_UNKNOWN_OR_OUT_OF_SCOPE');
if(wakeVariant==='fallback-range-stall'&&!selectedArgs.includes('--single-viewport'))throw Error('WALLPAPER_RANGE_STALL_VIEWPORT_SCOPE');
const focusVideo=selectedArgs.includes('--focused-card-video');
if(focusVideo&&(onlyScenario!=='normal-home-delayed-holder'||selectedArgs.filter(arg=>arg==='--focused-card-video').length!==1))
 throw Error('WALLPAPER_FOCUSED_VIDEO_SCOPE');
const saverVideo=selectedArgs.includes('--saver-video');
if(saverVideo&&(onlyScenario!=='screensaver-keeps-main-focus'||selectedArgs.filter(arg=>arg==='--saver-video').length!==1))
 throw Error('WALLPAPER_SAVER_VIDEO_SCOPE');
const shared=selectedArgs.filter(arg=>arg.startsWith('--decky-shared=')||arg.startsWith('--decky-copies='));
const copies=shared[0]?.startsWith('--decky-copies=')===true;
const compact=shared.length!==0;
if(compact){
 assert(shared.length===1&&onlyScenario===wakeScenario&&wakeVariant&&selectedArgs.length===3&&
    selectedArgs.includes('--single-viewport'),'Decky shared assets require an isolated wake variant');
 const allowedWake=['power-ready-first-frame','power-ready-held-play','hint-before-freeze',
   'hint-before-freeze-host-off','late-menu-open','context-timeout-reordered-probe',
   'context-timeout-older-probe','context-timeout-withdrawn','context-timeout-superseded',
   'isolated-context-timeout','selection-replaced','late-trusted-focus'];
 const testing=path.resolve(root,'../../../Testing/YMCC');
 const parent=path.relative(testing,path.dirname(out)).split(path.sep).join('/');
 assert(allowedWake.includes(wakeVariant)&&path.isAbsolute(out)&&path.basename(out)==='wp-'+wakeVariant&&
   (/^Evidence\/DeckyRecovery\/D4-\d{8}-\d{6}-[a-f0-9]{8}$/.test(parent)||
    /^Workspace\/scratch-[a-zA-Z0-9]{6}$/.test(parent)),'DECKY_WALLPAPER_OUTPUT_SCOPE');
 const {withBrowserFixtureOutput}=await import('./fixtures/browser_fixture_output.mjs');
 await withBrowserFixtureOutput(null,async()=>runWallpaper());
}else await runWallpaper();

async function runWallpaper(){
const assets=new Map();
let session,sharedSources;
if(compact){
 const {displayOwnerDirectory}=await import('./boot_modes_fixture/harness.mjs');
 const {resolveHwinfoInput}=await import('./fixtures/hwinfo_fixture_output.mjs');
 const base=displayOwnerDirectory(shared[0].slice(shared[0].indexOf('=')+1));
 displayOwnerDirectory(out);
 if(!copies)sharedSources=displayOwnerDirectory(path.join(path.dirname(out),'wallpaper-tested-source'));
 assert(path.isAbsolute(out)&&fs.statSync(out).isDirectory()&&fs.readdirSync(out).length===0,'Expected fresh Decky output');
 const pins=JSON.parse(fs.readFileSync(path.join(root,'tools/fixtures/decky_recovery/inputs.json'),'utf8'));
 for(const name of ['react.js','react-dom.js','wake-fixture.mp4']){
  const file=resolveHwinfoInput(path.join(base,name));
  assert(fs.statSync(file).size<=4*1024**2,'Oversized wallpaper input');
  const bytes=fs.readFileSync(file);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),pins[name],'Wallpaper input changed: '+name);
  assets.set(name,bytes);
 }
}
const inputBytes=name=>compact?assets.get(name):fs.readFileSync(path.join(out,name));
const wakeFixture=onlyScenario===wakeScenario||focusVideo||saverVideo?inputBytes('wake-fixture.mp4'):null;
if(!compact)fs.mkdirSync(out,{recursive:true});
const {build}=createRequire(root+'/package.json')('esbuild');
const testedSources=[];
let providerExpression='',listenerExpression='',entryText='',reconcileExpression='',dismountExpression='',consumerStartupExpression='',reconcileFactory='';
const entrySource=entrySourceOverride||path.join(root,'decky-plugin/src/index.tsx');
if(bindingWaitVariant){
 const ts=createRequire(root+'/package.json')('typescript');entryText=fs.readFileSync(entrySource,'utf8');
 const tree=ts.createSourceFile('index.tsx',entryText,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const factory=tree.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='createYmccPlugin'&&node.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)&&node.modifiers?.some(m=>m.kind===ts.SyntaxKind.DefaultKeyword));
 const entryStatements=factory?.body?.statements??tree.statements,declarations=entryStatements.filter(ts.isVariableStatement).flatMap(node=>[...node.declarationList.declarations]);
 const declaration=declarations.find(node=>node.name.getText(tree)==='client');assert(declaration&&ts.isNewExpression(declaration.initializer)&&declaration.initializer.expression.getText(tree)==='MirrorClient');
 const provider=declaration.initializer.arguments[0].properties.find(node=>ts.isPropertyAssignment(node)&&node.name.getText(tree)==='bootstrap');assert(provider&&ts.isArrowFunction(provider.initializer));providerExpression=provider.initializer.getText(tree);
 const listener=declarations.find(node=>node.name.getText(tree)==='bootstrapListener');assert(listener&&ts.isArrowFunction(listener.initializer));listenerExpression=listener.initializer.getText(tree);
 if(hudStartupVariant){
  const names=['disposeMonitorHud','disposeWallpaper','disposeLoaderUpdate'];
  const bindings=node=>ts.isIdentifier(node)?[node.text]:ts.isObjectBindingPattern(node)?node.elements.map(part=>part.name.getText(tree)):[];
  const setup=entryStatements.filter(node=>ts.isVariableStatement(node)&&node.declarationList.declarations.some(part=>bindings(part.name).some(name=>names.includes(name))));
  assert([1,3].includes(setup.length)&&names.every(name=>setup.some(node=>node.declarationList.declarations.some(part=>bindings(part.name).includes(name)))),'exact original consumer initializer declarations');
  const demand=entryStatements.filter(node=>ts.isExpressionStatement(node)&&node.expression.getText(tree)==="client.setPassiveDemand('connection',true)");assert.equal(demand.length,1,'original entry connection demand');
  consumerStartupExpression=[demand[0],...setup].map(node=>node.getText(tree)).join(String.fromCharCode(10));
 }
 if(bootstrapConsumers){
  const start=entryStatements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='startBootstrapReconcile');
  const legacy=declarations.find(node=>node.name.getText(tree)==='stopBootstrapReconcile');
  assert(start||legacy?.initializer,'actual original bootstrap observation initializer');
  reconcileExpression=start?.getText(tree)??legacy.initializer.getText(tree);
  reconcileFactory=start?'let stopBootstrapConnection,stopBootstrapWait;'+reconcileExpression+';startBootstrapReconcile();return {stopBootstrapConnection,stopBootstrapWait};':'return {stopBootstrapReconcile:('+reconcileExpression+')};';
  const dismount=entryStatements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='dismount');assert(dismount,'actual entry unload function');dismountExpression=dismount.getText(tree);
 }
 const snapshot=path.join(out,'tested-source/decky-plugin/src/index.tsx');fs.mkdirSync(path.dirname(snapshot),{recursive:true});fs.writeFileSync(snapshot,entryText);testedSources.push({path:path.join(root,'decky-plugin/src/index.tsx'),actualSource:entrySource,snapshot,sha256:createHash('sha256').update(entryText).digest('hex')});
}
const pinSources={name:'wallpaper-exact-tested-sources',setup(builder){builder.onLoad({filter:bootstrapConsumers?/\.(?:tsx?|m?js|json|vue|png|svg)$/:/\.tsx?$/},args=>{
 const actualSource=wallpaperSourceOverride&&args.path===path.join(root,'decky-plugin/src/steamWallpaper.tsx')?wallpaperSourceOverride:args.path;const bytes=fs.readFileSync(actualSource),relative=path.relative(root,args.path),saved=sharedSources?path.join(sharedSources,createHash("sha256").update(args.path).digest("hex")):relative.startsWith('..')||path.isAbsolute(relative)?path.join(out,'tested-source/external',createHash('sha256').update(args.path).digest('hex'),path.basename(args.path)):path.join(out,'tested-source',relative);
 fs.mkdirSync(path.dirname(saved),{recursive:true});
 if(sharedSources){
  // A path has one immutable source generation per suite, even across variants.
  const stat=fs.lstatSync(saved,{throwIfNoEntry:false});
  if(!stat)fs.writeFileSync(saved,bytes,{flag:'wx'});
  else assert(stat.isFile()&&stat.nlink===1&&stat.size===bytes.length&&fs.readFileSync(saved).equals(bytes),
    'DECKY_WALLPAPER_SOURCE_DRIFT: '+args.path);
 }else fs.writeFileSync(saved,bytes);
 testedSources.push({path:args.path,actualSource,snapshot:saved,sha256:createHash('sha256').update(bytes).digest('hex')});
 if(bootstrapConsumers&&/\.(vue|png|svg)$/.test(args.path))return;
 return{contents:bytes.toString('utf8'),loader:args.path.endsWith('.tsx')?'tsx':args.path.endsWith('.ts')?'ts':args.path.endsWith('.json')?'json':'js',resolveDir:path.dirname(args.path)};
});}};
const startupExport=hudStartupVariant?"export {installLoaderUpdateRow} from './decky-plugin/src/deckyLoaderUpdate';export function actualConsumerStartup({client,React,DFL,routerHook,window,SP_REACTDOM,installSteamMonitorHud,installSteamWallpaper,installLoaderUpdateRow,mountHealth={}}){"+consumerStartupExpression+";return {disposeMonitorHud,disposeWallpaper,disposeLoaderUpdate};}":'';
const consumerExports=bootstrapConsumers?startupExport+"export {installSteamMonitorHud} from './decky-plugin/src/steamMonitorHud';export {DeckyUpdaterClient} from './decky-plugin/src/deckyUpdaterClient';export function actualInstallReconcile(client){"+reconcileFactory+"}export function actualDismountFactory({client,stopBootstrapReconcile,stopBootstrapConnection,stopBootstrapWait,bootstrapListener,disposeMonitorHud,disposeWallpaper,disposeLoaderUpdate,placement}){let dismounted=false;const frontendReceipt={},disposeHudProbe=null,activeContentIntents=new Set(),committedQamPanels=new Map(),pagehideListener=null,qamConnectionListener=null;"+dismountExpression+";return dismount;}":'';
const consumerPlugins=bootstrapConsumers?[(await import('./monitor_hud_vue_build.mjs')).monitorHudVuePlugin(root)]:[];
const retirementExports=documentRetirement?"export {installWallpaperRouteFallback} from './decky-plugin/src/wallpaperRouteFallback';":'';
const bundleBuild=await build({write:!compact,metafile:bootstrapConsumers||!!teardownVariant,stdin:{contents:consumerExports+retirementExports+"export {installSteamWallpaper} from './decky-plugin/src/steamWallpaper';export {MirrorClient} from './decky-plugin/src/mirrorClient';"+(bindingWaitVariant?"export const actualBootstrap="+providerExpression+";export const actualBootstrapListener=(client,mountHealth={})=>("+listenerExpression+");":""),resolveDir:root,loader:'ts'},bundle:true,platform:'browser',format:'iife',globalName:'WallpaperStartup',plugins:[pinSources,...consumerPlugins],outfile:out+'/wallpaper-startup-bundle.js'});
if(bootstrapConsumers||teardownVariant){const actualInputPaths=Object.keys(bundleBuild.metafile.inputs).filter(p=>p!=='<stdin>').map(p=>path.resolve(root,p));for(const p of actualInputPaths)assert(testedSources.some(row=>path.resolve(row.path)===p),'actual compiled input must have an exact snapshot: '+p);const drift=testedSources.filter(row=>createHash('sha256').update(fs.readFileSync(row.actualSource||row.path)).digest('hex')!==row.sha256);assert.deepEqual(drift,[],'no source drift during actual bundle compilation');fs.writeFileSync(path.join(out,'BUNDLE-INPUTS.json'),JSON.stringify({actualInputPaths,testedSources,metafile:bundleBuild.metafile},null,2)+String.fromCharCode(10));}
let browser;
if(compact){
 assets.set('wallpaper-startup-bundle.js',Buffer.from(bundleBuild.outputFiles[0].contents));
 if(copies)for(const [leaf,bytes] of assets)fs.writeFileSync(path.join(out,leaf),bytes,{flag:'wx'});
 const {fixtureBrowserExecutable}=await import('./fixtures/hwinfo_fixture_output.mjs');
 const {launchBootBrowser}=await import('./boot_modes_fixture/harness.mjs');
 const {chromium}=createRequire(import.meta.url)('playwright');
 session=await launchBootBrowser(()=>chromium,process.env.YMCC_UI_BROWSER_EXE?{executablePath:fixtureBrowserExecutable(process.env.YMCC_UI_BROWSER_EXE)}:{channel:'msedge'});
 browser=session.browser;
}else{
const {chromium}=createRequire('C:/Users/DaVe/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/package.json')('playwright');
browser=await chromium.launch({headless:true,executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
}
const fixturePage='<!doctype html><style>html,body,#root{height:100%;margin:0}.native-detail,.native-home,.native-home-root{position:absolute;inset:0}.native-images{position:absolute;inset:0;background:red}</style><div id="root"></div>';
const results=[],errors=[],lifecycleResults=[];let checks=0;
const check=(value,label)=>{checks++;assert.ok(value,label)};
let rangeMedia;
try{
 if(wakeVariant==='fallback-range-stall'){
  const {wakeRangeServer}=await import('./steam_wallpaper_wake_browser_case.mjs');
  rangeMedia=await wakeRangeServer(path.join(out,'wake-range-input.json'),fixturePage);
 }
 for(const viewport of viewports){
  for(const scenario of onlyScenario?[onlyScenario]:scenarios){
   if(onlyScenario&&scenario!==onlyScenario)continue;
   const page=await browser.newPage({viewport});page.on('pageerror',e=>errors.push(e.message));
   await page.route('http://127.0.0.1:13140/**',route=>new URL(route.request().url()).pathname.startsWith('/asset/')?route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64')}):route.fulfill({contentType:'text/html',body:'<!doctype html><style>html,body,#root{height:100%;margin:0}.native-detail,.native-home,.native-home-root{position:absolute;inset:0}.native-images{position:absolute;inset:0;background:red}</style><div id="root"></div>'}));
   if(wakeFixture)await page.route(/\/asset\/wake-fixture\.mp4\?/,route=>{
    const size=wakeFixture.length,match=/^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range||'');
    const first=Number(match?.[1]||0),last=Math.min(Number(match?.[2]||size-1),size-1);
    if(first>last)return route.fulfill({status:416,headers:{'content-range':`bytes */${size}`}});
    return route.fulfill({status:match?206:200,contentType:'video/mp4',headers:{'accept-ranges':'bytes',
     ...(match?{'content-range':`bytes ${first}-${last}/${size}`}:{})},body:wakeFixture.subarray(first,last+1)});
   });
   await page.goto(rangeMedia?.pageUrl??'http://127.0.0.1:13140/');for(const file of ['react.js','react-dom.js','wallpaper-startup-bundle.js']){if(realSiblingStartup&&file==='wallpaper-startup-bundle.js')await page.evaluate(()=>{window.SP_REACT=window.React;window.SP_REACTDOM=window.ReactDOM;});await page.addScriptTag(compact?{content:inputBytes(file).toString('utf8')}:{path:path.join(out,file)});}
   await page.evaluate(({scenario,bindingWaitVariant,bootstrapConsumers,hudOnlyVariant,teardownVariant,hudTeardownVariant,hudStartupVariant,realSiblingStartup,documentRetirement})=>{
    // Instrument only this isolated document. Forward every browser operation;
    // count actual live owners rather than inferring cleanup from DOM absence.
    const trackedTypes=new Set(['visibilitychange','freeze','resume','blur','focus','pagehide','pageshow','focusin','ymcc-decky-bootstrap']);
    const historyListeners=new Set();
    const eventRecords=[],activeMutations=new Set(),activeIntersections=new Set();let mutationCallbacks=0,intersectionCallbacks=0;
    const add=EventTarget.prototype.addEventListener,remove=EventTarget.prototype.removeEventListener;
    const eligible=(target,type)=>trackedTypes.has(type)&&(target===window||target===document||target?.hasAttribute?.('data-ymcc-wallpaper-route'));
    const capture=options=>typeof options==='boolean'?options:options?.capture===true;
    EventTarget.prototype.addEventListener=function(type,listener,options){if(listener&&eligible(this,type)&&!eventRecords.some(x=>x.target===this&&x.type===type&&x.listener===listener&&x.capture===capture(options)))eventRecords.push({target:this,type,listener,capture:capture(options)});return add.call(this,type,listener,options)};
    EventTarget.prototype.removeEventListener=function(type,listener,options){const at=eventRecords.findIndex(x=>x.target===this&&x.type===type&&x.listener===listener&&x.capture===capture(options));if(at>=0)eventRecords.splice(at,1);return remove.call(this,type,listener,options)};
    const NativeMutation=window.MutationObserver,NativeIntersection=window.IntersectionObserver;
    window.MutationObserver=class extends NativeMutation{constructor(callback){super((...args)=>{mutationCallbacks++;callback(...args)})}observe(...args){activeMutations.add(this);return super.observe(...args)}disconnect(){activeMutations.delete(this);return super.disconnect()}};
    window.IntersectionObserver=class extends NativeIntersection{constructor(callback,options){super((...args)=>{intersectionCallbacks++;callback(...args)},options)}observe(...args){activeIntersections.add(this);return super.observe(...args)}disconnect(){activeIntersections.delete(this);return super.disconnect()}};
    const resources=()=>({listeners:eventRecords.length,historyListeners:historyListeners.size,mutationObservers:activeMutations.size,intersectionObservers:activeIntersections.size,mutationCallbacks,intersectionCallbacks});
    if(bootstrapConsumers)Object.defineProperty(navigator,'onLine',{value:false,configurable:true});
    if(scenario==='screensaver-obscures-visible-main')Object.defineProperty(document,'hasFocus',{value:()=>false,configurable:true});
    const bootstrap={...(bootstrapConsumers?{updaterProtocol:1}:{}),endpoint:'ws://127.0.0.1:18181/mirror',token:'a'.repeat(64),runId:'startup-proof',hudProtocol:1,wallpaperProtocol:1};if(bindingWaitVariant&&!['already-defined','already-revoked'].includes(hudOnlyVariant))delete window.__YMCC_DECKY_MIRROR__;else window.__YMCC_DECKY_MIRROR__=hudOnlyVariant==='already-revoked'?{...bootstrap,revoked:true}:bootstrap;
    const timers=new Set(),scheduled=[],scheduleTrace=[],socketHistory=[];let sockets=0,bootstrapEvents=0;const countBootstrap=()=>bootstrapEvents++;if(bootstrapConsumers)window.addEventListener('ymcc-decky-bootstrap',countBootstrap);
    let failedOnce=false;
    class Socket{
     constructor(){if(bootstrapConsumers)this.binding={...window.__YMCC_DECKY_MIRROR__};if(bindingWaitVariant||(scenario==='send-once-fails'&&sockets>1))queueMicrotask(()=>this.emit('open'));}
     // The fake authenticated native host defaults to current foreground proof, as steamWallpaperHost.reply does.
     nativeForeground=true;holdReplies=scenario==='pending-ready-dedupe';
     listeners=new Map();sent=[];closed=false;wallpaperEnabled=true;stateRevision=1;allowReady=!!bindingWaitVariant||!['cold-connected-later','legacy-cold-no-ready'].includes(scenario);failNext=scenario==='send-once-fails'&&!failedOnce;
     addEventListener(type,fn){this.listeners.set(type,fn)}close(){this.closed=true;}
     send(text){const m=JSON.parse(text);if(hudStartupVariant&&m.command==='snapshot'&&m.subscribe!==false)queueMicrotask(()=>this.emit('message',{data:JSON.stringify({type:'snapshot',runId:this.binding.runId,probeId:m.probeId,snapshot:{runId:this.binding.runId,generation:1,revision:1,ready:false,provenance:{kind:'ymcc-native',pid:4242},game:null,fan:{supported:false,enabled:false,preset:'auto',choices:[]}}})}));if(bootstrapConsumers&&m.command==='updater.status'&&m.subscribe)queueMicrotask(()=>this.emit('message',{data:JSON.stringify({type:'ymcc-updater',runId:this.binding.runId,view:{protocol:1,revision:1,hostVersion:'0.0.37',phase:'available',targetVersion:'0.0.38',targetHash:'b'.repeat(64),percent:null,canCheck:true,canDownload:true,canInstall:false,gameRunning:false,message:''}})}));if(m.command==='wallpaper.context'&&this.failNext){this.failNext=false;failedOnce=true;throw Error('one interrupted send');}this.sent.push(m);if(m.command==='wallpaper.context'&&this.holdReplies)return;if(m.command==='wallpaper.context'&&m.requestReady&&this.allowReady)queueMicrotask(()=>this.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:(bootstrapConsumers?this.binding:bootstrap).runId,enabled:this.wallpaperEnabled,stateRevision:this.stateRevision,contextSeq:m.contextSeq})}));if(m.command==='wallpaper.context')queueMicrotask(()=>this.emit('message',{data:JSON.stringify({type:'wallpaper',runId:(bootstrapConsumers?this.binding:bootstrap).runId,enabled:this.wallpaperEnabled,...(scenario==='legacy-cold-no-ready'?{}:{stateRevision:this.stateRevision}),contextSeq:m.contextSeq,appId:m.appId,entry:m.visible&&this.wallpaperEnabled?{assetId:'fixture',revision:'1',bindingRevision:1,kind:'image',url:'http://127.0.0.1:13140/asset/fixture.png?token='+(bootstrapConsumers?this.binding:bootstrap).token}:null})}));}
     emit(type,event={}){if(type==='message'&&typeof event.data==='string'){const packet=JSON.parse(event.data);if(packet.type==='wallpaper'||packet.type==='wallpaper-ready'){if(!Object.prototype.hasOwnProperty.call(packet,'foreground'))packet.foreground=this.nativeForeground;if(scenario==='shared-connected'&&!Object.prototype.hasOwnProperty.call(packet,'stateOwner'))packet.stateOwner='fixture-wallpaper-owner';event={...event,data:JSON.stringify(packet)};}}this.listeners.get(type)?.(event)}
    }
    let socket;const client=new WallpaperStartup.MirrorClient({bootstrap:bindingWaitVariant?WallpaperStartup.actualBootstrap:(()=>bootstrap),socket:()=>{sockets++;socket=new Socket();socketHistory.push(socket);return socket},schedule:(fn,delay)=>{if(bindingWaitVariant)scheduled.push(fn);const record={delay,at:performance.now(),fired:null,canceled:null};if(bindingWaitVariant)scheduleTrace.push(record);const t=setTimeout(()=>{timers.delete(t);record.fired=performance.now();fn()},delay);record.timer=t;timers.add(t);return t},cancel:t=>{timers.delete(t);const record=scheduleTrace.find(row=>row.timer===t);if(record)record.canceled=performance.now();clearTimeout(t)},clientId:'wallpaper-startup-proof'});
    // The real HUD owns a passive connection even when the sidebar is closed.
    if(!bindingWaitVariant){client.setPassiveDemand('hud',true);if(scenario!=='cold-connected-later')socket.emit('open');}
    const lateHome=scenario.startsWith('late-home-'),lateNonhome=scenario==='late-nonhome-idle',normalHome=scenario==='normal-home-delayed-holder',detailScope=scenario==='detail-ignores-home-holder',homeQam=scenario==='home-qam-same-foreground',homePage=lateHome||normalHome||homeQam||realSiblingStartup,globalCarrier=lateHome||lateNonhome,nativeSelection=scenario==='late-home-native-selection'||normalHome||homeQam||detailScope;
    const globalComponents=new Map();const globalElement=document.createElement('div');globalElement.id='decky-globals';document.body.appendChild(globalElement);
    const globalRoot=ReactDOM.createRoot(globalElement);let renderedGlobals=[];const renderGlobals=()=>{if(renderedGlobals.length!==globalComponents.size)renderedGlobals=[...globalComponents].map(([key,Component])=>React.createElement(Component,{key}));globalRoot.render(React.createElement(React.Fragment,null,...renderedGlobals))};
    if(scenario==='screensaver-keeps-main-focus'||homeQam){
     Object.defineProperty(document,'hasFocus',{value:()=>true,configurable:true});
     const root=document.getElementById('root'),parent=document.createElement('div');
     parent.id='MainNavMenu-Rest';parent.style.height='100%';root.replaceWith(parent);parent.append(root);
    }
    let reactRoot=ReactDOM.createRoot(document.getElementById('root'));
    let nativeAppId='730',nativeGeneration=0,nativeHolderReady=!normalHome,rerenderNative=()=>{};
    const NativeImages=({appid,previousAppid,preloadAppid})=>React.createElement('div',{className:'native-home-images native-images'});
    const Original=()=>{
     const [,update]=React.useState(0);rerenderNative=()=>update(n=>n+1);
     const holder=nativeHolderReady?React.createElement(NativeImages,{key:nativeGeneration,appid:nativeAppId,previousAppid:'945360',preloadAppid:'999'}):null;
     return React.createElement('div',{className:homePage?'native-home-root':lateNonhome?'native-other':'native-detail'},homePage?React.createElement('div',{className:'native-home'},nativeSelection?holder:React.createElement('div',{className:'native-home-images native-images'})):React.createElement('div',{className:'native-images'}),detailScope?React.createElement('div',{className:'native-home'},holder):null,React.createElement('button',{'data-appid':nativeSelection?undefined:'730',className:nativeSelection?undefined:'gpfocus'},'CS2'));
    };
    if(normalHome)ReactDOM.flushSync(()=>globalRoot.render(React.createElement('div',{'data-outside-home':true,className:'native-home'},React.createElement(NativeImages,{appid:'945360',previousAppid:'570',preloadAppid:'999'}))));
    // Steam has already rendered this cached page. addPatch below registers a
    // patch but deliberately never asks this existing page root to render again.
    const orphanTest=scenario==='late-home-orphan',silentRouter=orphanTest||scenario==='late-home-silent-router';
    if((globalCarrier||realSiblingStartup)&&scenario!=='late-home-delayed-native-root'&&!silentRouter)ReactDOM.flushSync(()=>reactRoot.render(React.createElement(Original)));
    const nativeHistory={listen(listener){historyListeners.add(listener);return()=>historyListeners.delete(listener)}};
    const nativeWindow={m_BrowserWindow:window,m_locationPathname:silentRouter?undefined:homePage?'/library/home':lateNonhome?'/library/collections':'/library/app/730',m_history:silentRouter?undefined:nativeHistory};
    const patches=new Map(),logs=[];const host={get __YMCC_DECKY_MIRROR__(){return bindingWaitVariant?window.__YMCC_DECKY_MIRROR__:bootstrap},addEventListener:(...args)=>window.addEventListener(...args),removeEventListener:(...args)=>window.removeEventListener(...args),console:{info:value=>logs.push(value)},...(bootstrapConsumers?{setTimeout:window.setTimeout.bind(window),clearTimeout:window.clearTimeout.bind(window)}:{})};
    // Explicit module teardown control uses the same production discovery and
    // real React root, with inert Full-mode exports and no native game/popup.
    const hudCarrierControl=!!hudTeardownVariant||!!hudStartupVariant;
    const hudModeContext=hudCarrierControl?React.createContext(1):null;
    const hudStore={CompositionStateStore:{m_Instance:{IsGamepadUIOverlayWindow:()=>false}}};
    const hudFlags=Object.fromEntries(['NotFocusable','TransparentParentWindow','ForceBrowserVisible','NoTaskbarIcon','NoWindowShadow','NoRoundedCorners','Hidden','ApplyBrowserScaleToDimensions','IgnoreSteamDisplayScale','DisableDPIScale','NoScalePosition','NoScaleSize'].map((key,i)=>[key,1<<i]));
    const hudKinds={Notification:1,Tooltip:2,StandaloneContextMenu:4};
    function hudFlagFactory(kind){return kind===hudKinds.Notification?hudFlags.NotFocusable|hudFlags.TransparentParentWindow|hudFlags.ForceBrowserVisible:0;}
    function hudNativeHook(){const params={bNoInitialShow:true,bNoFocusOnShow:true},api={SetHideOnClose(){},Close(){}};api.SetHideOnClose;api.Close();throw Error('No native popup is permitted in the inert HUD teardown control');}
    function hudComposition(){hudStore.AddMinimumCompositionStateRequest;hudStore.ChangeMinimumCompositionStateRequest;hudStore.RemoveMinimumCompositionStateRequest;}
    function hudGetter(){return hudStore.CompositionStateStore;}
    function hudUseMode(){return React.useContext(hudModeContext);}
    const hudUi=hudCarrierControl?{modules:new Map([[1,{hudComposition}],[2,{hudGetter,hudUseMode,modes:{Full:1,Overlay:4,Headless:0}}],[3,{hudNativeHook}],[4,{hudFlagFactory,hudFlags,hudKinds}]]),EUIComposition:{Notification:1}}:{modules:new Map(),EUIComposition:{Notification:1}};
    let startupFault=hudStartupVariant;
    const hudRouter=hudCarrierControl?{addGlobalComponent(name,Component){if(startupFault==='before-registration')throw Error('inert HUD failure before registration');if(name==='YMCCSteamWallpaperRouteFallback'&&startupFault==='wallpaper-global')throw Error('inert wallpaper global registration failure');globalComponents.set(name,Component);renderedGlobals=[];renderGlobals();if(startupFault==='after-registration')throw Error('inert HUD failure after registration');if(name==='YMCCSteamWallpaperRouteFallback'&&startupFault==='wallpaper-global-committed')throw Error('inert wallpaper global committed registration failure');if(name==='YMCC.DeckyLoaderUpdate'&&startupFault==='updater-global-committed')throw Error('inert updater global committed registration failure');},removeGlobalComponent(name){if(window.startup?.hudRemovalFault)throw Error('inert HUD global removal failure');globalComponents.delete(name);renderedGlobals=[];renderGlobals();}}:{addGlobalComponent(){},removeGlobalComponent(){}};
    if(hudCarrierControl){host.crypto=window.crypto;host.g_PopupManager={GetPopups:()=>[]};}
    if(realSiblingStartup){
     host.document=document;host.location=window.location;
     host.DeckyPluginLoader={deckyState:{publicState:()=>({isLoaderUpdating:false,versionInfo:{current:'v3.3.1'}})}};
     hudUi.findSP=()=>window;hudUi.Router={WindowStore:{GamepadUIMainWindowInstance:nativeWindow}};
     hudUi.modules.set('wallpaper-home',{RecentGamesBackgroundContainer:'native-home',RecentGamesBackgroundImages:'native-home-images',RecentGamesContainer:'native-home-root'});
     hudUi.modules.set('wallpaper-detail',{HeaderBackgroundImage:'native-detail',ImgSrc:'native-images',TopCapsule:'top-capsule'});
     hudUi.gamepadDialogClasses={Field:'native-field'};hudUi.Field='div';
     hudRouter.addPatch=(path,patch)=>{if(startupFault==='wallpaper-first-patch'||path==='/library/app/:appid'&&startupFault==='wallpaper-second-patch')throw Error('inert wallpaper route registration failure');patches.set(path,patch);if(path==='/library/app/:appid'&&startupFault==='wallpaper-second-patch-committed')throw Error('inert wallpaper route committed registration failure');return patch;};
     hudRouter.removePatch=(path,patch)=>{if(patches.get(path)===patch)patches.delete(path);};
    }
    const installHud=()=>WallpaperStartup.installSteamMonitorHud({host,react:React,reactDom:ReactDOM,ui:hudUi,routerHook:hudRouter,client});
    if(hudStartupVariant){
     const hudHost=new Proxy(host,{defineProperty(target,key,descriptor){if(key==='__YMCC_STEAM_MONITOR_HUD__'&&startupFault==='diagnostic-publication')throw Error('inert HUD diagnostic publication failure');return Reflect.defineProperty(target,key,descriptor);}});
     const calls=[],releases=[];let setup=null,initialError=null,replacement=null,replacementClient=null;
     const invoke=owner=>WallpaperStartup.actualConsumerStartup({client:owner,React,DFL:hudUi,routerHook:hudRouter,window:hudHost,SP_REACTDOM:ReactDOM,
      installSteamMonitorHud:deps=>{calls.push('hud');return WallpaperStartup.installSteamMonitorHud(deps);},
      installSteamWallpaper:deps=>{calls.push('wallpaper');if(realSiblingStartup)return WallpaperStartup.installSteamWallpaper(deps);if(startupFault==='wallpaper-error')throw Error('inert wallpaper startup failure');return()=>releases.push('wallpaper');},
      installLoaderUpdateRow:deps=>{calls.push('updater');if(realSiblingStartup)return WallpaperStartup.installLoaderUpdateRow(deps);if(startupFault==='updater-error')throw Error('inert updater startup failure');return()=>releases.push('updater');}});
     const baseline=resources();try{setup=invoke(client);}catch(error){initialError=String(error?.message??error);}
     window.startup={client,timers,resources,globalComponents,calls,releases,baseline,initialError,get sockets(){return sockets},observe(){return{error:initialError,disposed:client.disposed,connected:client.snapshot().connected,demands:[...client.passiveConsumers],extra:client.extraListeners.size,connection:client.connectionListeners.size,activeSockets:socketHistory.filter(s=>!s.closed).length,timers:timers.size,globals:globalComponents.size,patches:patches.size,images:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length,diagnosticPresent:!!hudHost.__YMCC_STEAM_MONITOR_HUD__,roots:hudHost.__YMCC_STEAM_MONITOR_HUD__?.inspect().roots??null,resources:resources(),calls:[...calls],releases:[...releases]};},late(){ReactDOM.flushSync(()=>globalRoot.render(null));renderedGlobals=[];ReactDOM.flushSync(renderGlobals);for(let i=0;i<32;i++)window.dispatchEvent(new Event('ymcc-decky-bootstrap'));},retry(){startupFault=null;replacementClient=new WallpaperStartup.MirrorClient({bootstrap:WallpaperStartup.actualBootstrap,socket:()=>{sockets++;socket=new Socket();socketHistory.push(socket);return socket},schedule:(fn,delay)=>{const id=setTimeout(()=>{timers.delete(id);fn()},delay);timers.add(id);return id},cancel:id=>{timers.delete(id);clearTimeout(id)},clientId:'startup-replacement-proof'});replacement=invoke(replacementClient);},replacementState(){return{connected:replacementClient?.snapshot().connected,hud:hudHost.__YMCC_STEAM_MONITOR_HUD__?.inspect(),oldDisposed:client.disposed,oldDemands:[...client.passiveConsumers],patches:patches.size,globals:globalComponents.size,images:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length,activeSockets:socketHistory.filter(s=>!s.closed).length,timers:timers.size};},close(){for(const item of [replacement,setup]){item?.disposeLoaderUpdate?.();item?.disposeWallpaper?.();item?.disposeMonitorHud?.();}replacementClient?.dispose();client.dispose();if(bootstrapConsumers)window.removeEventListener('ymcc-decky-bootstrap',countBootstrap);globalRoot.unmount();globalElement.remove();reactRoot.unmount();}};
     return;
    }
    const disposeHud=bootstrapConsumers?installHud():null;
    const updater=bootstrapConsumers?new WallpaperStartup.DeckyUpdaterClient(client,'bootstrap-consumer-proof'):null;if(!hudOnlyVariant)updater?.open();
    const dispose=hudOnlyVariant?(()=>{}):WallpaperStartup.installSteamWallpaper({mountHealth:orphanTest?(window.health={}):undefined,host,react:React,reactDom:ReactDOM,ui:{findSP:()=>window,Router:{WindowStore:{GamepadUIMainWindowInstance:nativeWindow}},modules:new Map([['detail',{HeaderBackgroundImage:'native-detail',ImgSrc:'native-images',TopCapsule:'top-capsule'}],...(globalCarrier||normalHome||homeQam||detailScope||documentRetirement?[['home',{RecentGamesBackgroundContainer:'native-home',RecentGamesBackgroundImages:'native-home-images',RecentGamesContainer:'native-home-root'}]]:[])])},routerHook:{addPatch(p,f){patches.set(p,f);return f},removePatch(p){patches.delete(p)},...(globalCarrier?{addGlobalComponent(name,Component){globalComponents.set(name,Component);renderGlobals()},removeGlobalComponent(name){if(window.startup?.teardownFault)throw Error('inert wallpaper global removal failure');globalComponents.delete(name);renderGlobals()}}:{})},client});
    let bootstrapHandler=null;if(bindingWaitVariant){bootstrapHandler=WallpaperStartup.actualBootstrapListener(client);window.addEventListener('ymcc-decky-bootstrap',bootstrapHandler);}
     const reconcile=bootstrapConsumers?WallpaperStartup.actualInstallReconcile(client):{};
     const stopReconcile=()=>{reconcile.stopBootstrapWait?.();reconcile.stopBootstrapConnection?.();reconcile.stopBootstrapReconcile?.();};
     let placementsDisposed=0;const dismount=bootstrapConsumers?WallpaperStartup.actualDismountFactory({client,...reconcile,bootstrapListener:bootstrapHandler,disposeMonitorHud:disposeHud,disposeWallpaper:dispose,disposeLoaderUpdate:()=>updater.close(),placement:{dispose(){placementsDisposed++;}}}):null;
    // The host announces readiness once per connection. A late Surface missed it.
    if(!['cold-connected-later','legacy-cold-no-ready','pending-ready-dedupe'].includes(scenario))socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:bootstrap.runId,enabled:true})});
    if(scenario==='hidden-then-visible'){
     Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
     const send=client.sendWallpaper;client.hiddenAttempts=0;
     client.sendWallpaper=function(command,...args){if(command==='wallpaper.context')client.hiddenAttempts++;return send.call(this,command,...args);};
    }
    const mount=(appId='730')=>{const props=homePage||appId===null?{}:{match:{params:{appid:appId}}};const route=patches.get(homePage?'/library/home':'/library/app/:appid')({children:React.createElement(Original,props)});reactRoot.render(route.children);};
    if(!globalCarrier&&!hudOnlyVariant)mount(detailScope?null:'730');window.startup={hudControl:{host,installHud,disposeHud,get diagnostic(){return host.__YMCC_STEAM_MONITOR_HUD__}},remountGlobals(){ReactDOM.flushSync(()=>globalRoot.render(null));renderedGlobals=[];ReactDOM.flushSync(renderGlobals);},client,scheduled,scheduleTrace,updater,socketHistory,dismount,stopReconcile,hudStatus(){return host.__YMCC_STEAM_MONITOR_HUD__?.inspect()??null},get bootstrapEvents(){return bootstrapEvents},get placementsDisposed(){return placementsDisposed},provideBinding(kind='normal'){window.__YMCC_DECKY_MIRROR__=kind==='off'?{...bootstrap,wallpaperProtocol:undefined,...(hudOnlyVariant?{hudProtocol:undefined}:{})}:kind==='invalid'?{...bootstrap,endpoint:'ws://example.com:18181/mirror'}:kind==='revoked'?{...bootstrap,revoked:true}:bootstrap;},get socket(){return socket},logs,timers,patches,resources,globalComponents,navigate(path){nativeWindow.m_locationPathname=path;for(const listener of historyListeners)listener({pathname:path},'PUSH')},mountNative(){reactRoot.render(React.createElement(Original))},changeNativeSelection(appId,replace){nativeAppId=appId;if(replace)nativeGeneration++;rerenderNative()},showNativeHolder(){nativeHolderReady=true;rerenderNative()},disposeGlobals(){if(bootstrapConsumers)window.removeEventListener('ymcc-decky-bootstrap',countBootstrap);if(bootstrapHandler)window.removeEventListener('ymcc-decky-bootstrap',bootstrapHandler);globalRoot.unmount();globalElement.remove()},get sockets(){return sockets},mount,dispose,unmount(){reactRoot.unmount();reactRoot=ReactDOM.createRoot(document.getElementById('root'))}};
    if(orphanTest){
      host.__TABS_HOOK_INSTANCE={qamState:{publicState:()=>({})}};
      Object.assign(host,{Event,dispatchEvent:window.dispatchEvent.bind(window)});
      nativeWindow.IsAnyVRWindow=()=>false;
      nativeWindow.IsOverlayWindow=()=>false;
      nativeWindow.MenuStore={GetOpenSideMenu:()=>startup.menu??0};
      startup.signal=()=>window.dispatchEvent(new Event('ymcc-decky-connection-check'));
      startup.dropCarrier=()=>ReactDOM.flushSync(()=>globalRoot.render(null));
    }
    if(silentRouter)startup.publishRouteSilently=path=>{nativeWindow.m_locationPathname=path;nativeWindow.m_history=nativeHistory;};
   },{scenario,bindingWaitVariant,bootstrapConsumers,hudOnlyVariant,teardownVariant,hudTeardownVariant,hudStartupVariant,realSiblingStartup,documentRetirement});
   if(scenario===wakeScenario){
    const {wakeForegroundCase}=await import('./steam_wallpaper_wake_browser_case.mjs');
    results.push({viewport,scenario,variant:wakeVariant,...await wakeForegroundCase(page,check,wakeVariant,rangeMedia,path.join(out,`CONTEXT-REISSUE-${viewport.width}x${viewport.height}.json`))});
    await page.evaluate(()=>{startup.unmount();startup.dispose();startup.disposeGlobals();startup.client.dispose()});
    await page.close();continue;
   }
   if(scenario==='home-qam-same-foreground'){
    const image='[data-ymcc-wallpaper-surface] img';
    const ready=()=>page.waitForFunction(selector=>document.querySelector(selector)?.naturalWidth>0,image,{timeout:3000});
    const sample=()=>page.evaluate(selector=>({
     sameSurface:!!startup.firstImage&&startup.firstImage===document.querySelector(selector),
     contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').map(({appId,visible})=>({appId,visible})),
     losses:startup.logs.filter(line=>line.includes('"stage":"background"')).map(line=>JSON.parse(line.slice(line.indexOf('{')))),
     focusChecks:startup.logs.filter(line=>line.includes('foreground-recovery-recheck')).map(line=>JSON.parse(line.slice(line.indexOf('{')))),
     timers:startup.timers.size,
    }),image);
    await ready();
    await page.evaluate(selector=>{startup.firstImage=document.querySelector(selector);},image);
    const before=await sample();
    await page.evaluate(()=>{
     const qam=document.createElement('div');qam.id='QuickAccess';qam.setAttribute('data-react-nav-root','true');
     const tab=document.createElement('button');qam.append(tab);document.getElementById('MainNavMenu-Rest').append(qam);tab.focus();
    });
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const open=await sample();
    check(open.sameSurface&&open.contexts.length===before.contexts.length&&open.losses.length===0&&open.timers===0,'in-document Quick Access focus keeps the foreground Home wallpaper without duplicate work');
    // A window blur must still win even while document.hasFocus() is stale.
    await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    await page.waitForFunction(selector=>!document.querySelector(selector),image,{timeout:3000});
    const blurred=await sample();
    check(blurred.contexts.length===open.contexts.length+1&&blurred.contexts.at(-1)?.visible===false&&blurred.timers===0,'window blur withdraws exactly once even while Quick Access is open');
    check(blurred.losses.length===1&&blurred.losses[0].veto==='window-blurred'&&blurred.losses[0].page==='/library/home','Home blur has its own bounded reason');
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await ready();
    const restored=await sample();
    check(restored.contexts.length===blurred.contexts.length+1&&restored.contexts.at(-1)?.appId==='730'&&restored.contexts.at(-1)?.visible===true&&restored.timers===0,'foreground return restores the same card once with Quick Access still open');
    await page.evaluate(()=>{document.getElementById('QuickAccess').remove();Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
    await page.waitForFunction(selector=>!document.querySelector(selector),image,{timeout:3000});
    const hidden=await sample();
    check(hidden.contexts.length===restored.contexts.length+1&&hidden.contexts.at(-1)?.visible===false&&hidden.losses.length===2&&hidden.losses.at(-1)?.veto==='document-hidden'&&hidden.timers===0,'document hide independently withdraws the restored wallpaper');
    await page.evaluate(()=>{
     Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
     document.dispatchEvent(new Event('visibilitychange'));
    });
    await ready();
    const beforeSilentLoss=await sample();
    await page.evaluate(()=>{
     Object.defineProperty(document,'hasFocus',{value:()=>false,configurable:true});
     startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-foreground-hint',runId:'startup-proof',hintRevision:5410})});
    });
    const silentLoss=await sample();
    check(silentLoss.contexts.length===beforeSilentLoss.contexts.length+1&&silentLoss.contexts.at(-1)?.visible===false&&silentLoss.losses.at(-1)?.veto==='document-unfocused','a native hint must withdraw cached wallpaper when CEF silently loses focus');
    await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    const delayedBlur=await sample();
    check(delayedBlur.contexts.length===silentLoss.contexts.length,'a delayed blur confirming the known loss sends no duplicate context');
    await page.evaluate(()=>Object.defineProperty(document,'hasFocus',{value:()=>true,configurable:true}));
    await ready();
    const silentReturn=await sample();
    check(silentReturn.contexts.length===silentLoss.contexts.length+1&&silentReturn.contexts.at(-1)?.visible===true&&
     silentReturn.focusChecks.filter(row=>row.hintRevision===5410&&row.veto===null&&row.settled===true).length===1,
     'existing hint settlement survives a delayed blur and restores once without a Window focus event');
    results.push({viewport,scenario,before,open,blurred,restored,hidden,beforeSilentLoss,silentLoss,delayedBlur,silentReturn});
    await page.evaluate(()=>{startup.unmount();startup.dispose();startup.disposeGlobals();startup.client.dispose()});await page.close();continue;
   }
   if(scenario==='screensaver-keeps-main-focus'){
    const id='[data-ymcc-wallpaper-surface] img';
    await page.waitForFunction(selector=>document.querySelector(selector)?.naturalWidth>0,id,{timeout:3000});
    const sample=()=>page.evaluate(selector=>({focus:document.hasFocus(),visible:document.visibilityState,media:document.querySelectorAll(selector).length,contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').map(m=>({appId:m.appId,visible:m.visible})),timers:startup.timers.size}),id);
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const cover=(name,location)=>page.evaluate(({name,location})=>{
     const marker=document.createElement('div');marker.id=name;marker.setAttribute('data-react-nav-root','true');
     document.querySelector(location).append(marker);
    },{name,location});
    const remove=name=>page.evaluate(name=>document.getElementById(name)?.remove(),name);
    const before=await sample();
    await cover('ScreensaverPopup','#root');await settle();
    check((await sample()).media===1,'a nested, non-native lookalike does not revoke wallpaper');
    await remove('ScreensaverPopup');
    await cover('ScreensaverPopup','#MainNavMenu-Rest');await settle();
    const covered=await sample();
    check(covered.focus&&covered.visible==='visible'&&covered.media===0&&covered.contexts.at(-1)?.visible===false&&covered.timers===0,'a native screensaver releases wallpaper even when the Steam document keeps focus');
    check(covered.contexts.length===before.contexts.length+1,'opening the screensaver sends exactly one withdrawal');
    check(await page.evaluate(()=>startup.logs.filter(line=>line.includes('"stage":"background"')&&line.includes('"veto":"screensaver"')).length===1),'native screensaver loss reports a single distinct reason');
    await page.evaluate(()=>{const marker=document.getElementById('ScreensaverPopup'),replacement=marker.cloneNode();replacement.id='ScreensaverBrowser';marker.replaceWith(replacement);});await settle();
    check((await sample()).media===0&&(await sample()).contexts.length===covered.contexts.length,'replacing one native screensaver with another does not restart media');
    await remove('ScreensaverBrowser');
    await page.waitForFunction(selector=>document.querySelector(selector)?.naturalWidth>0,id,{timeout:3000});
    const restored=await sample();
    check(restored.focus&&restored.media===1&&restored.contexts.at(-1)?.appId==='730'&&restored.contexts.at(-1)?.visible===true&&restored.timers===0,'removing the screensaver restores the same selection without a focus event or polling');
    await cover('ScreensaverPopup','#MainNavMenu-Rest');await settle();
    await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
    const blurred=await sample();
    check(blurred.focus&&blurred.media===0&&blurred.contexts.length===restored.contexts.length+1,'covered window blur withdraws only once');
    await remove('ScreensaverPopup');await settle();
    const returned=await sample();
    check(returned.contexts.length===blurred.contexts.length+1&&returned.contexts.at(-1)?.visible===true,'saver dismissal observes silent document refocus and sends one visible context');
    await page.waitForFunction(selector=>document.querySelector(selector)?.naturalWidth>0,id,{timeout:3000});
    check((await sample()).timers===0,'silent refocus leaves no timer');
    let videoProof;
    if(saverVideo){
     const offer=seq=>page.evaluate(seq=>{
      const socket=startup.socket;
      socket.holdReplies=true;
      const last=socket.sent.filter(m=>m.command==='wallpaper.context').at(-1);
      if(!last.visible||last.appId!=='730')throw Error('missing visible game selection');
      socket.emit('message',{data:JSON.stringify({
       type:'wallpaper',runId:'startup-proof',enabled:true,foreground:true,stateRevision:socket.stateRevision,
       contextSeq:seq??last.contextSeq,appId:last.appId,entry:{assetId:'wake-fixture',revision:'1',bindingRevision:1,kind:'video',
        url:'http://127.0.0.1:13140/asset/wake-fixture.mp4?token='+window.__YMCC_DECKY_MIRROR__.token}
      })});
      return last.contextSeq;
     },seq);
     const playing=async()=>{
      const node=await page.waitForFunction(()=>{
       const active=[...document.querySelectorAll('[data-ymcc-wallpaper-surface] video')].filter(v=>!v.paused);
       const v=active[0];
       return active.length===1&&v.videoWidth&&v.closest('[data-ymcc-wallpaper-ready]')&&getComputedStyle(v).visibility!=='hidden'&&v;
      },null,{timeout:6000});
      const frames=await node.evaluate(v=>new Promise((resolve,reject)=>{
       const timer=setTimeout(()=>reject(Error('no advancing wallpaper frames')),4000);
       const read=(_,f)=>{
        if(!first)first=f;
        if(f.presentedFrames>first.presentedFrames&&f.mediaTime>first.mediaTime){
         clearTimeout(timer);resolve([first.mediaTime,f.mediaTime]);
        }else v.requestVideoFrameCallback(read);
       };
       let first;v.requestVideoFrameCallback(read);
      }));
      return {node,frames};
     };
     const seq=await offer(),initial=await playing();
     const rejectForeign=async(type,appId)=>{
      await page.evaluate(({type,appId,seq})=>startup.socket.emit('message',{data:JSON.stringify({
       type,appId,contextSeq:seq,runId:'startup-proof',enabled:false,foreground:false,
       stateRevision:startup.socket.stateRevision+1,entry:null
      })}),{type,appId,seq});
      await settle();
      check(await initial.node.evaluate(v=>v.isConnected&&!v.paused&&!!v.getAttribute('src')),
       'foreign '+type+' cannot withdraw the playing selection: '+String(appId));
     };
     await rejectForeign('wallpaper-ready','945360');
     await rejectForeign('wallpaper','945360');
     await rejectForeign('wallpaper','');
     await rejectForeign('wallpaper-ready',null);
     await cover('ScreensaverBrowser','#MainNavMenu-Rest');await settle();
     await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
     const released=v=>v.paused&&!v.getAttribute('src');
     check(await initial.node.evaluate(released),'saver releases the previous video source');
     const hidden=await sample();
     await remove('ScreensaverBrowser');await settle();
     check((await sample()).contexts.length===hidden.contexts.length+1,'video return requests one fresh context');
     await offer(seq);await settle();
     check(await page.evaluate(()=>![...document.querySelectorAll('[data-ymcc-wallpaper-surface] video')].some(v=>!v.paused||v.getAttribute('src'))),'stale pre-saver reply cannot reload media');
     const next=await offer(),resumed=await playing();
     check(next>seq&&await initial.node.evaluate(released),'fresh video frames leave the old player stopped');
     videoProof={seq,next,initialFrames:initial.frames,resumedFrames:resumed.frames};
     await initial.node.dispose();await resumed.node.dispose();
    }
    const observerCount=await page.evaluate(()=>startup.resources().mutationObservers);
    await page.evaluate(()=>startup.dispose());await settle();
    check(await page.evaluate(before=>startup.resources().mutationObservers<before,observerCount),'plugin retirement releases its screensaver observer');
    results.push({viewport,scenario,before,covered,restored,blurred,returned,videoProof});
    await page.evaluate(()=>{startup.unmount();startup.disposeGlobals();startup.client.dispose()});await page.close();continue;
   }
   if(scenario==='screensaver-obscures-visible-main'){
    await page.waitForFunction(()=>startup.logs.some(line=>line.includes('"stage":"route-mounted"')),null,{timeout:3000});
    const sample=()=>page.evaluate(()=>({focused:document.hasFocus(),visibility:document.visibilityState,images:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length,contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').map(m=>({appId:m.appId,visible:m.visible})),timers:startup.timers.size}));
    const pending=await sample();
    check(!pending.focused&&pending.visibility==='visible'&&pending.images===0&&pending.contexts.length===0&&pending.timers===0,'a visible main route obscured by the Steam screensaver has no media demand');
    await page.evaluate(()=>{Object.defineProperty(document,'hasFocus',{value:()=>true,configurable:true});window.dispatchEvent(new Event('focus'));});
    await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    const admitted=await sample();
    check(admitted.focused&&admitted.images===1&&admitted.timers===0&&admitted.contexts.filter(m=>m.visible).every(m=>m.appId==='730'),'the same selection renders after main focus and native proof return');
    await page.evaluate(()=>{Object.defineProperty(document,'hasFocus',{value:()=>false,configurable:true});window.dispatchEvent(new Event('blur'));});
    await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] img'));
    const blurred=await sample();
    check(!blurred.focused&&blurred.images===0&&blurred.contexts.at(-1)?.visible===false&&blurred.timers===0,'return to the screensaver withdraws demand and retires media');
    results.push({viewport,scenario,pending,admitted,blurred});
    await page.evaluate(()=>{startup.unmount();startup.dispose();startup.disposeGlobals();startup.client.dispose()});await page.close();continue;
   }
   if(hudStartupVariant){
    const checkpoints=[],checksBefore=checks;let failure=null;
    try{
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
     if(realSiblingStartup&&hudStartupVariant==='normal')await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:2500});
     const probe=await page.evaluate(()=>startup.observe());checkpoints.push({stage:'after-initializer',...probe});
     fs.writeFileSync(path.join(out,'HUD-STARTUP-PROBE.json'),JSON.stringify({scenario,viewport,hudStartupVariant,realSiblingStartup,probe,baseline:await page.evaluate(()=>startup.baseline),browserVersion:browser.version(),fixtureSha256:createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex'),actualEntryConsumerStartup:consumerStartupExpression,scope:'Exact entry initializer statements + real HUD/MirrorClient/React, inert Full-mode capability exports; wallpaper/updater factories are inert collaborators. No live Steam/native popup or physical sleep/CPU acceptance'},null,2)+String.fromCharCode(10),{flag:'wx'});
     if(hudStartupVariant==='normal'){
      check(probe.error===null&&!probe.disposed&&probe.connected&&probe.diagnosticPresent&&probe.roots===1&&probe.activeSockets===1,'successful original consumer startup retains its live HUD and single shared connection');
      check(JSON.stringify(probe.calls)===JSON.stringify(['hud','wallpaper','updater'])&&probe.releases.length===0,'successful consumer startup initializes each sibling once without rollback');
      if(realSiblingStartup)check(probe.patches===2&&probe.globals===3&&probe.images===1&&probe.resources.mutationObservers>0,'real three-consumer startup owns its two routes, three globals and one visible wallpaper image');
     }else{
      const messages={'before-registration':'inert HUD failure before registration','after-registration':'inert HUD failure after registration','diagnostic-publication':'inert HUD diagnostic publication failure','wallpaper-error':'inert wallpaper startup failure','updater-error':'inert updater startup failure','wallpaper-first-patch':'inert wallpaper route registration failure','wallpaper-second-patch':'inert wallpaper route registration failure','wallpaper-second-patch-committed':'inert wallpaper route committed registration failure','wallpaper-global':'inert wallpaper global registration failure','wallpaper-global-committed':'inert wallpaper global committed registration failure','updater-global-committed':'inert updater global committed registration failure'};
      check(probe.error===messages[hudStartupVariant],'entry preserves the original failing initializer error');
      check(probe.disposed&&!probe.connected&&probe.activeSockets===0&&probe.timers===0&&probe.demands.length===0,'failed entry initialization must release its original shared connection and demand');
      if(realSiblingStartup)check(probe.patches===0&&probe.resources.listeners===await page.evaluate(()=>startup.baseline.listeners)&&probe.resources.mutationObservers===0&&probe.resources.intersectionObservers===0,'partial sibling startup must return route patches and foreground observers');
      check(!probe.diagnosticPresent&&probe.globals===0&&probe.extra===0&&probe.connection===0,'failed HUD or sibling startup must release partial HUD registration and subscriptions');
      check(probe.resources.listeners===await page.evaluate(()=>startup.baseline.listeners),'failed startup returns all module event listeners');
      check(JSON.stringify(probe.releases)===JSON.stringify(hudStartupVariant==='updater-error'?['wallpaper']:[]),'entry rolls back only successfully initialized sibling owners');
      await page.evaluate(()=>startup.late());await page.waitForTimeout(50);const late=await page.evaluate(()=>startup.observe());checkpoints.push({stage:'late-old-root-and-bootstrap',...late});
      check(late.extra===0&&late.connection===0&&late.demands.length===0&&late.activeSockets===0&&late.timers===0&&!late.diagnosticPresent,'failed initializer old roots and 32 late bootstrap events cannot reacquire work');
      await page.evaluate(()=>startup.retry());await page.waitForFunction(real=>startup.replacementState().connected&&startup.replacementState().hud?.roots===1&&(!real||document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0),realSiblingStartup,{timeout:2500});
      const recovered=await page.evaluate(()=>startup.replacementState());checkpoints.push({stage:'new-module-initialization',...recovered});
      check(recovered.oldDisposed&&recovered.oldDemands.length===0&&recovered.activeSockets===1&&recovered.timers===0&&recovered.hud.registered,'a fresh module initializes after the fault clears without a duplicate old connection');
      if(realSiblingStartup)check(recovered.patches===2&&recovered.globals===3&&recovered.images===1,'a fresh real three-consumer module paints its wallpaper after a partial startup failure');
     }
    }catch(error){failure=String(error);}
    finally{await page.evaluate(()=>startup.close());}
    const final=await page.evaluate(()=>startup.observe());checkpoints.push({stage:'all-test-owners-released',...final});
    if(final.activeSockets!==0||final.timers!==0||final.extra!==0||final.connection!==0||final.diagnosticPresent||final.globals!==0||realSiblingStartup&&(final.patches!==0||final.resources.listeners!==0||final.resources.mutationObservers!==0||final.resources.intersectionObservers!==0)||errors.length)failure=failure||'startup resources or browser errors remained';
    const report={status:failure?'FAIL':'PASS',scenario,viewport,hudStartupVariant,realSiblingStartup,checks:checks-checksBefore,failure,checkpoints,errors,entrySource,entrySha256:createHash('sha256').update(entryText).digest('hex'),actualEntryConsumerStartup:consumerStartupExpression,scope:'Production entry initializer + real HUD/MirrorClient/React; inert sibling factories and Steam capability exports; no native popup or live Steam acceptance'};
    fs.writeFileSync(path.join(out,'HUD-STARTUP-RESULTS.json'),JSON.stringify(report,null,2)+String.fromCharCode(10),{flag:'wx'});
    check(!failure,'actual original HUD/entry startup rollback: '+failure);lifecycleResults.push(report);results.push({viewport,scenario,hudStartupVariant,checks:report.checks});await page.close();continue;
   }
   if(hudOnlyVariant){
    const checkpoints=[],checksBefore=checks;
    const observe=()=>page.evaluate(()=>({sockets:startup.sockets,activeSockets:startup.socketHistory.filter(s=>!s.closed).length,timers:startup.timers.size,connected:startup.client.snapshot().connected,hud:startup.hudStatus(),events:startup.bootstrapEvents,requests:startup.socketHistory.flatMap(s=>s.sent).filter(m=>m.command==='updater.request').length,images:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length}));
    const sample=async label=>{await page.waitForTimeout(40);const state=await observe();checkpoints.push({label,...state});return state;};let failure=null;
    try{
     const initial=await sample('pure-hud-no-sidebar-wallpaper-or-updater');await page.evaluate(()=>startup.initialWaitCallbacks=[...startup.scheduled]);
     if(hudOnlyVariant==='already-defined'){
      check(initial.connected&&initial.sockets===1&&initial.hud?.protocol===true&&initial.timers===0&&initial.events===1,'initial valid native binding adds no observation retry');
     }else if(hudOnlyVariant==='already-revoked'){
      check(!initial.connected&&initial.sockets===0&&initial.timers===0&&initial.events===0,'initial explicit native revocation adds no wait or socket');
     }else{
      check(!initial.connected&&initial.sockets===0&&initial.timers===1&&initial.events===0,'pure HUD missing native binding owns one shared observation retry without socket authority');
      if(hudOnlyVariant==='dispose'){
       // Test owner retains the client object without any feature transport
       // demand; release the entry's actual observer independently of dispose.
       await page.evaluate(()=>{startup.realClientDispose=startup.client.dispose.bind(startup.client);startup.client.dispose=()=>{};startup.dismount();startup.dismount();});const retired=await sample('entry-unloaded-before-binding');check(retired.hud===null&&retired.timers===0&&retired.sockets===0,'actual entry unload cancels its sole missing-binding observation owner');
      }
      await page.evaluate(kind=>startup.provideBinding(kind),hudOnlyVariant);await page.waitForTimeout(500);const available=await sample('late-native-binding-with-original-notification-missed');
      if(hudOnlyVariant==='normal')check(available.connected&&available.sockets===1&&available.activeSockets===1&&available.hud?.protocol===true&&available.events===2&&available.timers===0,'HUD alone restores from native availability without another consumer or external bootstrap event');
      else check(available.sockets===0&&!available.connected&&available.timers===0&&available.images===0,'defined OFF invalid revoked binding or disposed entry grants no automatic transport');
      await page.evaluate(()=>{for(const callback of startup.initialWaitCallbacks)callback();});const late=await sample('retired-observation-callbacks-delivered');check(late.sockets===available.sockets&&late.events===available.events&&late.timers===0&&late.requests===0,'retired shared-observation callbacks cannot duplicate bootstrap, transport or actions');
      if(hudOnlyVariant!=='dispose'){
       await page.evaluate(()=>{startup.provideBinding('normal');window.dispatchEvent(new Event('ymcc-decky-bootstrap'));});await page.waitForFunction(()=>startup.client.snapshot().connected,null,{timeout:2500});const control=await sample('fresh-valid-original-event-positive-control');check(control.sockets===1&&control.hud?.protocol===true&&control.timers===0,'fresh valid original native event can activate the current HUD after a defined refusal');
      }
     }
     const beforeNoise=await sample('stable-before-ready-noise');await page.evaluate(()=>{for(let n=0;n<32;n++){startup.socket?.emit('open');startup.socket?.emit('message',{data:JSON.stringify({type:'hud-ready',protocol:1,runId:window.__YMCC_DECKY_MIRROR__?.runId})});}});const afterNoise=await sample('duplicate-open-and-hud-ready');check(afterNoise.events===beforeNoise.events&&afterNoise.sockets===beforeNoise.sockets&&afterNoise.timers===0&&afterNoise.requests===0,'HUD ready/open noise adds no observation polling, bootstrap or mutation');
     if(hudTeardownVariant){
      const before=await page.evaluate(()=>{startup.stopReconcile();startup.client.setPassiveDemand('hud-teardown-control',true);startup.oldHudDiagnostic=startup.hudControl.diagnostic;return{hud:startup.oldHudDiagnostic.inspect(),extra:startup.client.extraListeners.size,connection:startup.client.connectionListeners.size,shared:startup.client.snapshot().connected};});
      check(before.hud.capable&&before.hud.registered&&before.hud.roots===1&&before.hud.children===0&&before.shared,'teardown exercises the capable production HUD root without a native popup');
      await page.evaluate(fault=>{startup.hudRemovalFault=fault;try{startup.hudControl.disposeHud()}catch(error){startup.hudTeardownError=String(error?.message??error)}startup.hudControl.disposeHud();},hudTeardownVariant==='router-failure');
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const observeModule=()=>page.evaluate(()=>({error:startup.hudTeardownError,diagnosticPresent:!!startup.hudControl.diagnostic,retiredHud:startup.oldHudDiagnostic.inspect(),hudDemand:startup.client.passiveConsumers.has('hud'),sharedDemand:startup.client.passiveConsumers.has('hud-teardown-control'),connected:startup.client.snapshot().connected,extra:startup.client.extraListeners.size,connection:startup.client.connectionListeners.size,timers:startup.timers.size,globals:startup.globalComponents.size,resources:startup.resources()}));
      const probe=await observeModule();
      fs.writeFileSync(path.join(out,'HUD-MODULE-TEARDOWN-PROBE.json'),JSON.stringify({scenario,viewport,hudTeardownVariant,before,probe,browserVersion:browser.version(),fixtureSha256:createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex'),scope:'Actual production HUD module/MirrorClient and real React root with inert capability exports; no native popup, live Steam, physical sleep or CPU benefit acceptance'},null,2)+String.fromCharCode(10),{flag:'wx'});
      check(hudTeardownVariant==='router-failure'?probe.error==='inert HUD global removal failure':probe.error===undefined,'HUD module returns the original router error only for the injected failure');
      check(!probe.diagnosticPresent&&!probe.hudDemand&&probe.retiredHud.roots===0&&probe.retiredHud.children===0,'HUD route removal failure must not strand local demand or the ownership marker');
      check(probe.extra===0&&probe.connection===0&&probe.timers===0&&probe.connected&&probe.sharedDemand,'HUD unsubscribe releases only its own observers and retains the shared transport');
      check(probe.globals===(hudTeardownVariant==='router-failure'?1:0),'failed external Steam registry removal remains observable');
      await page.evaluate(()=>{startup.remountGlobals();for(let i=0;i<32;i++){window.dispatchEvent(new Event('ymcc-decky-bootstrap'));startup.socket.emit('message',{data:JSON.stringify({type:'hud-ready',protocol:1,runId:window.__YMCC_DECKY_MIRROR__.runId})});}});
      await page.waitForTimeout(50);const late=await observeModule();
      check(!late.diagnosticPresent&&!late.hudDemand&&late.retiredHud.roots===0&&late.extra===0&&late.connection===0&&late.timers===0&&late.connected,'retained old React root and late callbacks cannot reacquire a disposed HUD owner');
      await page.evaluate(()=>{startup.hudRemovalFault=false;startup.replacementHudStop=startup.hudControl.installHud();});
      await page.waitForFunction(()=>startup.hudControl.diagnostic?.inspect().roots===1,null,{timeout:2500});
      const replacement=await page.evaluate(()=>({different:startup.hudControl.diagnostic!==startup.oldHudDiagnostic,hud:startup.hudControl.diagnostic.inspect(),demand:startup.client.passiveConsumers.has('hud'),connected:startup.client.snapshot().connected}));
      check(replacement.different&&replacement.hud.registered&&replacement.hud.capable&&replacement.demand&&replacement.connected,'the next module can acquire its local marker and current shared connection');
      await page.evaluate(()=>{startup.replacementHudStop();startup.replacementHudStop();});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const released=await observeModule();check(!released.diagnosticPresent&&!released.hudDemand&&released.globals===0&&released.extra===0&&released.connection===0&&released.timers===0&&released.connected,'replacement normal disposal releases its owners and preserves the independent transport owner');
      lifecycleResults.push({scenario,viewport,hudTeardownVariant,before,probe,late,replacement,released});
     }
    }catch(error){failure=String(error);}
    finally{await page.evaluate(()=>{startup.replacementHudStop?.();startup.dismount();if(startup.realClientDispose)startup.realClientDispose();startup.disposeGlobals();});}
    const final=await sample('all-original-and-test-owners-released');if(final.activeSockets!==0||final.timers!==0||final.images!==0||final.hud!==null||errors.length)failure=failure||'HUD-only resources remained or browser exception';
    const report={status:failure?'FAIL':'PASS',scenario,viewport,hudOnlyVariant,hudTeardownVariant,checks:checks-checksBefore,failure,checkpoints,errors,entrySource,entrySha256:createHash('sha256').update(entryText).digest('hex'),actualEntryInitializer:reconcileExpression,actualEntryDismount:dismountExpression,scope:'Actual HUD installer protocol + original entry initializer/dismount/MirrorClient with no sidebar, wallpaper or updater transport demand. Deterministic local binding, socket and callback scheduling. No native popup rendering or installed/physical recovery acceptance.'};fs.writeFileSync(path.join(out,'hud-only-bootstrap-results.json'),JSON.stringify(report,null,2)+String.fromCharCode(10));check(!failure,'actual original HUD-only bootstrap recovery: '+failure);lifecycleResults.push(report);results.push({viewport,scenario,hudOnlyVariant,checks:report.checks});await page.close();continue;
   }
   if(bootstrapConsumers){
    const checkpoints=[],checksBefore=checks;
    const observe=()=>page.evaluate(()=>({sockets:startup.sockets,activeSockets:startup.socketHistory.filter(s=>!s.closed).length,timers:startup.timers.size,connected:startup.client.snapshot().connected,images:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length,hud:startup.hudStatus(),updater:startup.updater.snapshot(),events:startup.bootstrapEvents,requests:startup.socketHistory.flatMap(s=>s.sent).filter(m=>m.command==='updater.request').length,statusReads:startup.socketHistory.flatMap(s=>s.sent).filter(m=>m.command==='updater.status'&&m.subscribe).length,contexts:startup.socketHistory.flatMap(s=>s.sent).filter(m=>m.command==='wallpaper.context').length,placementsDisposed:startup.placementsDisposed,offline:!navigator.onLine}));
    const sample=async label=>{await page.waitForTimeout(35);const state=await observe();checkpoints.push({label,...state});return state;};let failure=null;
    try{
     const initial=await sample('missing-native-binding-offline');check(!initial.connected&&initial.sockets===0&&initial.timers===1&&initial.offline,'absent local binding owns one original retry while browser is offline');
     await page.evaluate(()=>startup.provideBinding());await page.waitForFunction(()=>startup.client.snapshot().connected&&document.querySelector('[data-ymcc-wallpaper-surface] img'),null,{timeout:2500});
     const recovered=await sample('late-native-binding-without-event');check(recovered.hud?.protocol===true,'actual HUD installer synchronizes protocol after missed native event');check(recovered.sockets===1&&recovered.activeSockets===1&&recovered.timers===0&&recovered.events===2,'one native availability edge and one connection edge reconcile original subscribers exactly once each');check(recovered.updater.connected&&recovered.updater.supported&&recovered.updater.view?.targetVersion==='0.0.38'&&recovered.statusReads===1,'actual updater reads current supported state once through shared recovered transport');
     await page.evaluate(()=>{startup.client.setVisible(true);const runId=window.__YMCC_DECKY_MIRROR__.runId;for(let revision=1;revision<=32;revision++)startup.socket.emit('message',{data:JSON.stringify({type:'snapshot',runId,snapshot:{runId,generation:1,revision,ready:true,game:null,fan:{supported:false,enabled:false,preset:'',choices:[]}}})});startup.snapshotStormRevision=startup.client.snapshot().snapshot?.revision;startup.client.setVisible(false);});const snapshots=await sample('actual-business-snapshot-storm');check(await page.evaluate(()=>startup.snapshotStormRevision===32)&&snapshots.events===recovered.events&&snapshots.timers===0,'32 accepted business snapshots do not dispatch extra bootstrap events');
     await page.evaluate(()=>{for(let n=0;n<32;n++){startup.socket.emit('open');startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:window.__YMCC_DECKY_MIRROR__.runId,enabled:true})});}});const duplicates=await sample('duplicate-transport-and-ready-events');check(duplicates.events===recovered.events&&duplicates.sockets===1&&duplicates.statusReads===1&&duplicates.timers===0,'duplicate open/ready events do not create bootstrap or updater read storms');
     await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'));document.dispatchEvent(new Event('freeze'));});const hidden=await sample('hidden-frozen-route-shared-consumers');check(hidden.images===0&&hidden.connected&&hidden.activeSockets===1&&hidden.events===recovered.events,'hidden route releases media while current HUD/updater transport stays owned');
     await page.evaluate(()=>{window.dispatchEvent(new Event('offline'));document.dispatchEvent(new Event('resume'));window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});document.dispatchEvent(new Event('visibilitychange'));});await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img'),null,{timeout:2500});const resumed=await sample('visible-resume-pageshow-offline');check(resumed.events===recovered.events&&resumed.sockets===1&&resumed.statusReads===1&&resumed.timers===0,'renderer wake events restore selected media without reconnect or updater status storm');
     await page.evaluate(()=>{startup.uncertain=startup.updater.request('download',startup.updater.snapshot().view).then(()=>({resolved:true}),error=>({rejected:true,message:error.message}));startup.oldSocket=startup.socket;startup.oldCallbacks=[...startup.scheduled];startup.oldSocket.close();startup.oldSocket.emit('close');});const lost=await sample('transport-lost-unconfirmed-request');check(!lost.connected&&lost.updater.view===null&&!lost.updater.pending&&lost.requests===1,'lost transport retires unconfirmed updater action and stale view');
     await page.waitForFunction(()=>startup.client.snapshot().connected&&startup.sockets===2,null,{timeout:3000});const reconnected=await sample('same-binding-reconnect');check(reconnected.events===3&&reconnected.activeSockets===1&&reconnected.timers===0&&reconnected.requests===1&&reconnected.statusReads===2,'same binding reconnects once and reads status without action replay');check(await page.evaluate(async()=>!!(await startup.uncertain).rejected),'uncertain update rejects instead of being replayed');
     await page.evaluate(()=>{window.__YMCC_DECKY_MIRROR__={...window.__YMCC_DECKY_MIRROR__,runId:'next-verified-native-session',token:'c'.repeat(64)};window.dispatchEvent(new Event('ymcc-decky-bootstrap'));});await page.waitForFunction(()=>startup.client.snapshot().connected&&startup.sockets===3,null,{timeout:2500});const changed=await sample('new-native-session-and-token');check(changed.events===5&&changed.requests===1&&changed.activeSockets===1&&changed.statusReads===3,'new native session retires prior socket, reconciles once and does not replay old mutation');
     await page.evaluate(()=>{startup.oldSocket.emit('open');startup.oldSocket.emit('message',{data:JSON.stringify({type:'ymcc-updater',runId:'startup-proof',view:{}})});for(const callback of startup.oldCallbacks)callback();window.dispatchEvent(new Event('offline'));});const late=await sample('retired-socket-and-timer-callbacks-offline');check(late.events===changed.events&&late.requests===1&&late.sockets===3&&late.timers===0&&late.updater.view?.targetVersion==='0.0.38','retired callbacks cannot replace current state or reconnect ownership');
     await page.evaluate(()=>{startup.savedBinding=window.__YMCC_DECKY_MIRROR__;window.__YMCC_DECKY_MIRROR__={...startup.savedBinding,revoked:true};window.dispatchEvent(new Event('ymcc-decky-bootstrap'));});const revoked=await sample('explicit-native-revocation');check(!revoked.connected&&revoked.activeSockets===0&&revoked.images===0&&revoked.updater.view===null&&revoked.timers===0,'explicit native OFF cancels transport/media/status without restart');
     await page.evaluate(()=>{for(const callback of startup.scheduled)callback();startup.socket.emit('open');});const revokedLate=await sample('late-callbacks-after-native-off');check(revokedLate.sockets===3&&!revokedLate.connected&&revokedLate.timers===0,'retired callbacks cannot bypass explicit OFF');
     await page.evaluate(()=>{window.__YMCC_DECKY_MIRROR__={...startup.savedBinding,endpoint:'ws://example.com:18181/mirror'};window.dispatchEvent(new Event('ymcc-decky-bootstrap'));});const invalid=await sample('invalid-nonloopback-native-binding');check(invalid.sockets===3&&!invalid.connected&&invalid.activeSockets===0&&invalid.images===0,'reconciliation cannot authorize a nonloopback binding');
     await page.evaluate(()=>{window.__YMCC_DECKY_MIRROR__=startup.savedBinding;window.dispatchEvent(new Event('ymcc-decky-bootstrap'));});await page.waitForFunction(()=>startup.client.snapshot().connected&&startup.sockets===4,null,{timeout:2500});const enabled=await sample('fresh-explicit-native-grant');check(enabled.events===invalid.events+2&&enabled.timers===0&&enabled.requests===1&&enabled.statusReads===4,'fresh native grant recovers current state without old request replay');
     // Keep a test-owned transport alive to expose entry unsubscribe defects
     // that the final client.dispose would otherwise mask. The actual entry
     // body runs unchanged; the real client disposal runs in finally below.
     await page.evaluate(()=>{startup.client.setPassiveDemand('test-owned-remaining-client',true);startup.realClientDispose=startup.client.dispose.bind(startup.client);startup.client.dispose=()=>{};startup.dismount();startup.dismount();});const disposed=await sample('actual-entry-dismount-with-test-owned-client');check(disposed.hud===null&&disposed.images===0&&disposed.placementsDisposed===1&&!disposed.updater.connected,'actual idempotent entry dismount releases consumer owners');
     await page.evaluate(()=>{startup.socket.close();startup.socket.emit('close');});await page.waitForFunction(()=>startup.sockets===5&&startup.client.snapshot().connected,null,{timeout:3000});const afterUnload=await sample('test-owned-reconnect-after-entry-unload');check(afterUnload.events===disposed.events&&afterUnload.requests===1&&afterUnload.statusReads===disposed.statusReads&&afterUnload.images===0&&afterUnload.hud===null,'entry unsubscribe prevents bootstrap/consumer work after unload with another transport owner');
    }catch(error){failure=String(error);}
    finally{await page.evaluate(()=>{startup.stopReconcile();startup.dismount();if(startup.realClientDispose)startup.realClientDispose();else startup.client.dispose();startup.unmount();startup.disposeGlobals();});}
    const final=await sample('all-test-owned-resources-released');if(final.activeSockets!==0||final.timers!==0||final.images!==0||errors.length)failure=failure||'test-owned resources or browser exception remained';
    const report={status:failure?'FAIL':'PASS',scenario,viewport,checks:checks-checksBefore,failure,checkpoints,errors,entrySource,entrySha256:createHash('sha256').update(entryText).digest('hex'),actualEntryInitializer:reconcileExpression,actualEntryDismount:dismountExpression,scope:'Actual HUD installer/protocol, updater client, wallpaper/client and entry initializer/dismount. Deterministic socket/native binding interleavings and browser offline state. No native popup rendering, Steam login/updates, physical S3/S0 or real network reconfiguration acceptance.'};fs.writeFileSync(path.join(out,'bootstrap-consumers-results.json'),JSON.stringify(report,null,2)+String.fromCharCode(10));check(!failure,'actual original bootstrap consumers recovery: '+failure);lifecycleResults.push(report);results.push({viewport,scenario,bootstrapConsumers,checks:report.checks});await page.close();continue;
   }
   if(bindingWaitVariant){
    const observe=()=>page.evaluate(()=>({sockets:startup.sockets,timers:startup.timers.size,connected:startup.client.snapshot().connected,routeRoots:document.querySelectorAll('[data-ymcc-wallpaper-route]').length,images:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length,hasNativeBinding:!!window.__YMCC_DECKY_MIRROR__,contexts:startup.socket?.sent.filter(m=>m.command==='wallpaper.context').length??0,focus:document.hasFocus(),visibility:document.visibilityState,clock:performance.now(),schedule:startup.scheduleTrace.map(({delay,at,fired,canceled})=>({delay,at,fired,canceled})),logs:[...startup.logs],packets:startup.socket?.sent.map(({command,contextSeq,visible,requestReady,appId})=>({command,contextSeq,visible,requestReady,appId}))??[]}));
    await page.waitForTimeout(100);const initial=await observe();
    await page.evaluate(()=>{startup.oldWaitingCallbacks=[...startup.scheduled];});
    if(bindingWaitVariant==='hidden'){await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(40);}
    if(bindingWaitVariant==='dispose'){await page.evaluate(()=>startup.dispose());await page.waitForTimeout(40);}
    const withdrawn=await observe();await page.evaluate(kind=>startup.provideBinding(kind),bindingWaitVariant);
    await page.waitForTimeout(700);const afterBinding=await observe();
    await page.evaluate(()=>{for(const callback of startup.oldWaitingCallbacks)callback();});await page.waitForTimeout(30);const afterLate=await observe();
    let positiveControlError=null;
    if(bindingWaitVariant==='normal')await page.evaluate(()=>window.dispatchEvent(new Event('ymcc-decky-bootstrap')));
    else if(bindingWaitVariant==='hidden')await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
    else if(bindingWaitVariant==='off'||bindingWaitVariant==='invalid'||bindingWaitVariant==='revoked')await page.evaluate(()=>{startup.provideBinding('normal');window.dispatchEvent(new Event('ymcc-decky-bootstrap'));});
    else await page.evaluate(()=>window.dispatchEvent(new Event('ymcc-decky-bootstrap')));
    if(bindingWaitVariant!=='dispose')try{await page.waitForFunction(()=>startup.client.snapshot().connected&&document.querySelector('[data-ymcc-wallpaper-surface] img'),null,{timeout:2500});}catch(error){positiveControlError=String(error);}
    else await page.waitForTimeout(80);
    const control=await observe();
    const foregroundChecks=[];
    if(bindingWaitVariant==='normal'&&control.connected&&control.images===1){
     for(const proof of ['missing','false','true']){
      await page.evaluate(proof=>{const socket=startup.socket;socket.nativeForeground=proof==='missing'?undefined:proof==='true';const m=socket.sent.filter(message=>message.command==='wallpaper.context').at(-1);socket.emit('message',{data:JSON.stringify({type:'wallpaper',runId:'startup-proof',enabled:true,stateRevision:socket.stateRevision,contextSeq:m.contextSeq,appId:m.appId,entry:{assetId:'fixture',revision:'1',bindingRevision:1,kind:'image',url:'http://127.0.0.1:13140/asset/fixture.png?token='+window.__YMCC_DECKY_MIRROR__.token}})});},proof);
      let error=null;try{await page.waitForFunction(allowed=>!!document.querySelector('[data-ymcc-wallpaper-surface] img')===allowed,proof==='true',{timeout:2500});}catch(caught){error=String(caught);}
      foregroundChecks.push({proof,error,observation:await observe()});
     }
    }
    let passed=initial.routeRoots===1&&initial.sockets===0&&initial.timers===1&&errors.length===0;
    if(bindingWaitVariant==='normal')passed=passed&&afterBinding.connected&&afterBinding.images===1&&afterBinding.timers===0&&afterBinding.sockets===1&&afterLate.sockets===1&&control.sockets===1;
    else passed=passed&&afterBinding.sockets===0&&afterBinding.images===0&&afterBinding.timers===0&&afterLate.sockets===0&&afterLate.timers===0;
    if(bindingWaitVariant==='dispose')passed=passed&&control.sockets===0&&control.images===0&&control.timers===0;
    else passed=passed&&!positiveControlError&&control.connected&&control.images===1&&control.timers===0&&control.sockets===1;
    await page.evaluate(()=>{startup.unmount();startup.dispose();startup.disposeGlobals();startup.client.dispose()});await page.waitForTimeout(30);const disposed=await observe();passed=passed&&disposed.timers===0&&disposed.images===0;
    if(bindingWaitVariant==='normal')passed=passed&&foregroundChecks.length===3&&foregroundChecks.every(row=>!row.error&&row.observation.images===(row.proof==='true'?1:0));
    const bindingReport={foregroundChecks,status:passed?'PASS':'FAIL',variant:bindingWaitVariant,scenario,viewport,initial,withdrawn,afterBinding,afterLate,control,disposed,positiveControlError,errors,provider:{expression:providerExpression,listener:listenerExpression,entrySha256:createHash('sha256').update(entryText).digest('hex')},scope:'Actual React/Edge production consumer + client and actual entry provider/listener; deterministic Steam route/socket. No installed Steam or physicalsleep acceptance.'};
    fs.writeFileSync(path.join(out,'binding-wait-results.json'),JSON.stringify(bindingReport,null,2)+'\n');
    check(passed,'native binding wait restores or releases the actual mounted wallpaper: '+bindingWaitVariant);
    lifecycleResults.push(bindingReport);results.push({viewport,scenario,bindingWaitVariant,sockets:control.sockets,surfaces:control.images,timers:control.timers});await page.close();continue;
   }
   if(scenario==='late-home-delayed-native-root'){
    await page.waitForTimeout(30);
    check(await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length===0),'empty cached Home has no fabricated selection');
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'));startup.mountNative();});
    await page.waitForFunction(()=>document.querySelector('.native-home-root'),null,{timeout:3000});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const hiddenHome=await page.evaluate(()=>({fallbacks:document.querySelectorAll('[data-ymcc-wallpaper-fallback-route]').length,observers:startup.resources().mutationObservers,visibleContexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context'&&m.visible).length}));
    fs.writeFileSync(path.join(out,`HIDDEN-NATIVE-ROOT-${viewport.width}x${viewport.height}.json`),JSON.stringify(hiddenHome,null,2),{flag:'wx'});
    check(hiddenHome.fallbacks===0&&hiddenHome.observers===0&&hiddenHome.visibleContexts===0,'hidden late Home insertion does not mount or observe a fallback');
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});document.dispatchEvent(new Event('visibilitychange'));});
    await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-fallback-route]')&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    await page.evaluate(()=>startup.unmount());
    await page.waitForFunction(()=>!document.querySelector('.native-home-root')&&!document.querySelector('[data-ymcc-wallpaper-fallback-route]'),null,{timeout:3000});
    const firstRoot=await page.evaluate(async()=>{
     const settle=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
     const root=document.getElementById('root'),candidate=document.createElement('div');
     candidate.innerHTML='<div class="native-home"><div class="native-home-images"></div></div><button class="gpfocus" data-appid="730">CS2</button>';
     const readHomes=document.getElementsByClassName,readRoutes=document.querySelectorAll;
     let homeScans=0,routeScans=0;
     const sent=startup.socket.sent.length,observers=startup.resources().mutationObservers;
     document.getElementsByClassName=function(name){if(name==='native-home-root')homeScans++;return readHomes.call(this,name);};
     document.querySelectorAll=function(selector){if(selector==='[data-ymcc-wallpaper-route]')routeScans++;return readRoutes.call(this,selector);};
     try{
      for(let n=0;n<40;n++){const leaf=document.createElement('span');root.append(leaf);leaf.remove();root.classList.toggle('fixture-churn');await Promise.resolve();}
     }finally{document.getElementsByClassName=readHomes;document.querySelectorAll=readRoutes;}
     const waiting={homeScans,routeScans,visibleContexts:startup.socket.sent.slice(sent).filter(m=>m.command==='wallpaper.context'&&m.visible).length};
     root.append(candidate);await settle();
     const mountedEarly=!!candidate.querySelector('[data-ymcc-wallpaper-fallback-route]');
     candidate.classList.add('native-home-root');await settle();
     const mountedByClass=!!candidate.querySelector('[data-ymcc-wallpaper-fallback-route]');
     const last=startup.socket.sent.at(-1),visibleAfterClass=startup.socket.sent.slice(sent).filter(m=>m.command==='wallpaper.context'&&m.visible);
     candidate.remove();await settle();
     return {waiting,mountedEarly,mountedByClass,appIds:visibleAfterClass.map(m=>m.appId),lastApp:last?.appId??null,remainingObservers:startup.resources().mutationObservers,observers};
    });
    fs.writeFileSync(path.join(out,`FIRST-HOME-ROOT-${viewport.width}x${viewport.height}.json`),JSON.stringify(firstRoot,null,2),{flag:'wx'});
    check(firstRoot.waiting.homeScans===0&&firstRoot.waiting.routeScans===0&&firstRoot.waiting.visibleContexts===0&&!firstRoot.mountedEarly&&firstRoot.mountedByClass&&firstRoot.appIds.length===1&&firstRoot.appIds[0]==='730'&&firstRoot.remainingObservers===firstRoot.observers,'first Home root must recover on class assignment without broad scans on unrelated churn: '+JSON.stringify(firstRoot));
    const cached=await page.evaluate(async()=>{
     const shell=document.createElement('div');shell.id='fixture-cached-home';shell.style.display='none';
     shell.innerHTML='<div class="native-home-root"><div class="native-home"><div class="native-home-images"></div></div><button class="gpfocus" data-appid="570">Dota</button></div>';
     const before=startup.socket.sent.length;
     document.getElementById('root').append(shell);
     const unrelated=document.createElement('i');document.body.append(unrelated);await Promise.resolve();
     const observerCount=startup.resources().mutationObservers,callbacks=startup.resources().mutationCallbacks;
     for(let i=0;i<40;i++){unrelated.style.opacity=i%2?'1':'0';await Promise.resolve();}
     const churn=startup.resources().mutationCallbacks-callbacks;
     const readHomes=document.getElementsByClassName,readRoutes=document.querySelectorAll;
     let homeScans=0,routeScans=0;
     document.getElementsByClassName=function(name){if(name==='native-home-root')homeScans++;return readHomes.call(this,name);};
     document.querySelectorAll=function(selector){if(selector==='[data-ymcc-wallpaper-route]')routeScans++;return readRoutes.call(this,selector);};
     try{
      for(let i=0;i<40;i++){const leaf=document.createElement('span');unrelated.append(leaf);await Promise.resolve();leaf.remove();await Promise.resolve();}
     }finally{document.getElementsByClassName=readHomes;document.querySelectorAll=readRoutes;}
     unrelated.remove();await Promise.resolve();
     const isolated=!shell.querySelector('[data-ymcc-wallpaper-fallback-route]')&&
      !startup.socket.sent.slice(before).some(m=>m.command==='wallpaper.context'&&m.visible);
     // No mount, navigation, focus, document visibility edge or new hint.
     shell.style.display='';
     return {isolated,churn,homeScans,routeScans,observerCount,before};
    });
    const reappeared=await page.waitForFunction(()=>document.querySelector('#fixture-cached-home [data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:1800}).then(()=>true,error=>{if(error.name==='TimeoutError')return false;throw error;});
    const visibleContexts=await page.evaluate(before=>startup.socket.sent.slice(before).filter(m=>m.command==='wallpaper.context'&&m.visible).map(m=>m.appId),cached.before);
    const cachedResult={...cached,reappeared,visibleContexts};
    fs.writeFileSync(path.join(out,`CSS-CACHED-HOME-${viewport.width}x${viewport.height}.json`),JSON.stringify(cachedResult,null,2),{flag:'wx'});
    check(cached.isolated&&cached.churn===0&&reappeared&&visibleContexts.join(',')==='570','cached Home resumes on an ancestor-only CSS change without unrelated style callbacks: '+JSON.stringify(cachedResult));
    check(cached.homeScans===0&&cached.routeScans===0,'unrelated child changes must not rescan cached Home or routes: '+JSON.stringify(cachedResult));
    await page.evaluate(()=>document.getElementById('fixture-cached-home').remove());
    await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-fallback-route]'));
    // Two Steam route branches can stay mounted while CSS swaps the visible one.
    await page.evaluate(()=>{
     document.getElementById('root').style.display='none';
     const shell=document.createElement('div');shell.id='fixture-home-sibling';
     shell.innerHTML='<div class="native-home-root"><div class="native-home"><div class="native-home-images"></div></div><button class="gpfocus" data-appid="570">Dota</button></div>';
     document.body.append(shell);startup.mount();
    });
    await page.waitForFunction(()=>document.querySelector('#root [data-ymcc-wallpaper-route]')&&document.querySelector('#fixture-home-sibling [data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    await page.evaluate(()=>{document.getElementById('root').style.display='';});
    const normalRevealed=await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-fallback-route]')&&document.querySelector('#root [data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:1800}).then(()=>true,error=>{if(error.name==='TimeoutError')return false;throw error;});
    const beforeHide=await page.evaluate(()=>startup.socket.sent.length);
    await page.evaluate(()=>{document.getElementById('root').style.display='none';});
    const fallbackRestored=await page.waitForFunction(before=>document.querySelector('#fixture-home-sibling [data-ymcc-wallpaper-surface] img')?.naturalWidth>0&&startup.socket.sent.slice(before).some(m=>m.command==='wallpaper.context'&&m.visible&&m.appId==='570'),beforeHide,{timeout:1800}).then(()=>true,error=>{if(error.name==='TimeoutError')return false;throw error;});
    const handoff=await page.evaluate(before=>({recoveredApps:startup.socket.sent.slice(before).filter(m=>m.command==='wallpaper.context'&&m.visible).map(m=>m.appId),sockets:startup.sockets,
     activeSurfaces:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length}),beforeHide);
    const cssHandoff={normalRevealed,fallbackRestored,...handoff};
    fs.writeFileSync(path.join(out,`CSS-HOME-HANDOFF-${viewport.width}x${viewport.height}.json`),JSON.stringify(cssHandoff,null,2),{flag:'wx'});
    check(normalRevealed&&fallbackRestored&&handoff.recoveredApps.join(',')==='570'&&handoff.activeSurfaces===1&&handoff.sockets===1,'cached normal and fallback Home exchange ownership on CSS-only changes: '+JSON.stringify(cssHandoff));
    await page.evaluate(()=>{startup.unmount();document.getElementById('fixture-home-sibling').remove();document.getElementById('root').style.display='';});
    await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-fallback-route]'));
    // Keep the original positive: a visible Home appearing without another
    // visibility or navigation event is still discovered by its DOM observer.
    await page.evaluate(()=>startup.mountNative());
   }
   if(scenario==='late-nonhome-idle'){
    await page.waitForTimeout(60);
    await page.evaluate(()=>{const own=document.createElement('div');own.id='unrelated-live-content';document.body.appendChild(own)});
    await page.waitForTimeout(30);
    const idle=await page.evaluate(async()=>{
     const original=document.querySelectorAll;let scans=0;
     document.querySelectorAll=function(selector){if(selector==='.native-home-root'||selector==='[data-ymcc-wallpaper-route]')scans++;return original.call(this,selector)};
     const before=startup.resources();
     try{for(let i=0;i<24;i++){const item=document.createElement('span');document.getElementById('unrelated-live-content').appendChild(item);await new Promise(r=>setTimeout(r,0));item.remove();await new Promise(r=>setTimeout(r,0))}}finally{document.querySelectorAll=original}
     return{scans,before,after:startup.resources(),contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').length,globals:startup.globalComponents.size};
    });
    fs.writeFileSync(path.join(out,'nonhome-idle-observation.json'),JSON.stringify({viewport,scenario,...idle},null,2));
    check(idle.contexts===0,'non-home page cannot invent a wallpaper selection or intent');
    check(idle.globals===1,'public late carrier remains registered on a non-home page');
    check(idle.scans===0,'unrelated non-home subtree mutations cause zero wallpaper whole-document scans');
    await page.evaluate(()=>{startup.dispose();startup.unmount();startup.disposeGlobals();startup.client.dispose()});
    results.push({viewport,scenario,idle});await page.close();continue;
   }
   if(scenario==='late-home-orphan'){
    await page.waitForFunction(()=>startup.client.snapshot().connected&&document.querySelector('#decky-globals span'));
    await page.evaluate(()=>startup.mountNative());
    await page.locator('.native-home-root').waitFor();
    await page.evaluate(()=>{
      startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-foreground-hint',runId:'startup-proof',hintRevision:1})});
      startup.publishRouteSilently('/library/home');
      startup.menu=2;startup.signal();
    });
    await page.waitForFunction(()=>document.querySelector('.native-home [data-ymcc-wallpaper-surface]'),null,{timeout:3000});
    check(await page.evaluate(()=>!health.missing()),'menu rediscovers silent Home without escalating');
    await page.evaluate(()=>{startup.dropCarrier();startup.menu=0;startup.signal()});
    check(await page.evaluate(()=>!health.missing()),'Home gets time to remount');
    // Win5 has an authenticated transport and no mounted surface. The shared
    // context can be unfocused. One hint or its own settlement is insufficient.
    await page.evaluate(()=>{
      startup.mainChecks=0;
      health.reconcileMain=()=>startup.mainChecks++;
      startup.coldHint=revision=>startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-foreground-hint',runId:'startup-proof',hintRevision:revision})});
      startup.coldHint(74);
    });
    check(await page.evaluate(()=>!health.unmounted()),'single hint is insufficient');
    await page.waitForTimeout(1900);
    check(await page.evaluate(()=>health.missing()),'focused orphan Home degrades after grace');
    check(await page.evaluate(()=>{startup.coldHint(74);return !health.unmounted()}),'duplicate hint cannot count twice');
    check(await page.evaluate(()=>startup.mainChecks===0),'no main repair on first or duplicate hint');
    check(await page.evaluate(()=>{startup.coldHint(84);return health.unmounted()}),'two independent missed Home hints');
    check(await page.evaluate(()=>{startup.coldHint(85);startup.coldHint(86);return startup.mainChecks===1}),'one main check per confirmed absence');
    check(await page.evaluate(()=>{startup.publishRouteSilently('/library/collections');const cold=health.unmounted();startup.publishRouteSilently('/library/home');return !cold&&!health.unmounted()}),'retired route invalidates cold observations');
    for(const veto of ['menu','focus','hidden','screensaver','route','run']){
      check(await page.evaluate(veto=>{
        const saver=document.createElement('div');saver.id='ScreensaverPopup';
        if(veto==='menu')startup.menu=2;
        if(veto==='focus')Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});
        if(veto==='hidden')Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
        if(veto==='screensaver')document.body.appendChild(saver);
        if(veto==='route')startup.publishRouteSilently('/library/collections');
        if(veto==='run')window.__YMCC_DECKY_MIRROR__.runId='replacement';
        const missing=health.missing();
        saver.remove();delete document.hasFocus;delete document.visibilityState;
        startup.menu=0;startup.publishRouteSilently('/library/home');window.__YMCC_DECKY_MIRROR__.runId='startup-proof';
        startup.signal();return !missing&&!health.missing();
      },veto),'orphan veto '+veto);
      await page.waitForTimeout(1850);
      check(await page.evaluate(()=>health.missing()),'fresh observation after '+veto);
    }
    await page.evaluate(()=>{startup.unmount();startup.dispose();startup.disposeGlobals();startup.client.dispose()});
    results.push({viewport,scenario});await page.close();continue;
   }
   if(scenario==='late-home-silent-router'){
    await page.waitForFunction(()=>startup.client.snapshot().connected&&document.querySelector('#decky-globals span'));
    await page.evaluate(()=>{startup.mountNative();startup.hint=revision=>startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-foreground-hint',runId:'startup-proof',hintRevision:revision})});});
    await page.locator('.native-home-root').waitFor();
    await page.evaluate(()=>startup.hint(1));
    check(await page.locator('[data-ymcc-wallpaper-fallback-route]').count()===0,'foreground hint with an unknown route cannot adopt cached Home');
    await page.evaluate(()=>{startup.publishRouteSilently('/library/collections');startup.hint(2);});
    check(await page.locator('[data-ymcc-wallpaper-fallback-route]').count()===0,'foreground hint outside Home cannot adopt cached Home');
    await page.evaluate(()=>startup.publishRouteSilently('/library/home'));
    check(await page.locator('[data-ymcc-wallpaper-fallback-route]').count()===0,'Steam did not notify the plugin or remount the cached Home');
    await page.evaluate(()=>startup.hint(3));
    try{await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-fallback-route]')&&document.querySelector('.native-home [data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});}
    catch(error){
      const state=await page.evaluate(()=>({logs:startup.logs,contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context'),resources:startup.resources(),focus:document.hasFocus(),visible:document.visibilityState}));
      fs.writeFileSync(path.join(out,`SILENT-HOME-FAIL-${viewport.width}x${viewport.height}.json`),JSON.stringify(state,null,2));throw error;
    }
    const repeated=await page.evaluate(async()=>{
      const read=document.getElementsByClassName;let scans=0;const initial=startup.socket.sent.length;
      document.getElementsByClassName=function(name){if(name==='native-home-root')scans++;return read.call(this,name);};
      try{for(let i=0;i<20;i++)startup.hint(i+4);await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));}
      finally{document.getElementsByClassName=read;}
      return {scans,extraContexts:startup.socket.sent.slice(initial).filter(m=>m.command==='wallpaper.context').length,history:startup.resources().historyListeners};
    });
    check(repeated.scans===0&&repeated.extraContexts===0&&repeated.history===1,'mounted Home uses one history listener and performs no extra scans or requests on foreground hints');
   }
   if(!scenario.startsWith('late-home-'))await page.locator('[data-ymcc-wallpaper-route]').waitFor();
   if(scenario==='pending-ready-dedupe'){
     await page.waitForFunction(()=>startup.socket.sent.some(m=>m.command==='wallpaper.context'&&m.requestReady),null,{timeout:3000});
     const storm=await page.evaluate(()=>{
      const contexts=()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context');
      const before=contexts().length,button=document.querySelector('button');
      for(let i=0;i<24;i++)button.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));
      return{before,after:contexts().length,lastSeq:contexts().at(-1).contextSeq};
     });
     fs.writeFileSync(path.join(out,`pending-ready-${viewport.width}x${viewport.height}.json`),JSON.stringify({viewport,scenario,storm},null,2));
     check(storm.after===storm.before,'identical focus burst sends no extra context while native ready is pending');
     // Event-driven spacing: this does not add a timer to the product.
     await page.waitForTimeout(1050);
     const retry=await page.evaluate(()=>{const before=startup.socket.sent.filter(m=>m.command==='wallpaper.context').length;document.querySelector('button').dispatchEvent(new FocusEvent('focusin',{bubbles:true}));return{before,after:startup.socket.sent.filter(m=>m.command==='wallpaper.context').length}});
     check(retry.after===retry.before+1,'a later event can retry an unacknowledged ready once');
     await page.evaluate(()=>startup.mount('570'));
     await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='570',null,{timeout:3000});
     check(await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1).requestReady===true),'different game stays immediate while native ready is pending');
     await page.evaluate(()=>{const last=startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1);startup.socket.holdReplies=false;startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,stateRevision:1,contextSeq:last.contextSeq})})});
     await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='570'&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
     fs.writeFileSync(path.join(out,`pending-ready-${viewport.width}x${viewport.height}.json`),JSON.stringify({viewport,scenario,storm,retry,differentGameConfirmed:'570'},null,2));
     // Return to the common fixture selection without weakening its assertions.
     await page.evaluate(()=>startup.mount('730'));
     await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='730'&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
   }
   if(scenario==='cold-connected-later'){await page.evaluate(()=>startup.socket.emit('open'));await page.waitForTimeout(80);check(await page.locator('[data-ymcc-wallpaper-surface]').count()===0,'versioned cold frames wait for current native ready');await page.evaluate(()=>{startup.socket.allowReady=true;startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true})});});}
   if(scenario==='send-once-fails')await page.locator('button').focus();
   if(scenario==='hidden-then-visible'){
    await page.waitForFunction(()=>startup.logs.some(line=>line.includes('"stage":"route-mounted"')),null,{timeout:3000});
    const hiddenAttempts=await page.evaluate(()=>{
     for(let i=0;i<32;i++)document.dispatchEvent(new Event('visibilitychange'));
     return startup.client.hiddenAttempts;
    });
    check(hiddenAttempts===0,'withdrawn wallpaper skips duplicate hidden contexts, attempts='+hiddenAttempts);
    check(await page.evaluate(()=>startup.logs.filter(line=>line.includes('"reason":"no-visible-demand"')).length===1),'initially hidden route records one local pause');
    check(await page.locator('[data-ymcc-wallpaper-surface]').count()===0,'hidden document does not paint');
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});document.dispatchEvent(new Event('visibilitychange'))});
   }
   if(scenario==='normal-home-delayed-holder'||scenario==='detail-ignores-home-holder'){
    await page.waitForTimeout(60);
    check(await page.evaluate(()=>!document.activeElement?.closest('[data-ymcc-wallpaper-route]')&&!document.querySelector('.gpfocus')),'scope test starts without card focus');
    check(await page.evaluate(()=>!startup.socket.sent.some(m=>m.command==='wallpaper.context')&&!document.querySelector('[data-ymcc-wallpaper-surface]')),'missing Home holder and detail route cannot borrow another Home selection');
    if(scenario==='normal-home-delayed-holder'){
     check(await page.locator('[data-outside-home] .native-home-images').count()===1,'unrelated Home holder exists outside this route scope');
     await page.evaluate(()=>{startup.socket.wallpaperEnabled=false;startup.socket.stateRevision=2;startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:false,stateRevision:2})});Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'));startup.showNativeHolder()});
     await page.waitForTimeout(60);check(await page.locator('[data-ymcc-wallpaper-surface]').count()===0,'delayed holder cannot start hidden or OFF Home media');
     await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});document.dispatchEvent(new Event('visibilitychange'))});
     await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='730',null,{timeout:3000});
     check(await page.locator('[data-ymcc-wallpaper-surface]').count()===0,'normal Home discovers its holder without overriding native OFF');
     await page.evaluate(()=>{startup.socket.wallpaperEnabled=true;startup.socket.stateRevision=3;startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,stateRevision:3})})});
    }else{
     check(await page.locator('[data-ymcc-wallpaper-route] .native-home-images').count()===1,'detail negative includes a Home holder inside its own scope');
     await page.evaluate(()=>startup.changeNativeSelection('570',true));await page.waitForTimeout(40);
     check(await page.evaluate(()=>!startup.socket.sent.some(m=>m.command==='wallpaper.context')),'detail ignores Home holder replacement before confirmed detail selection');
     await page.evaluate(()=>startup.mount('730'));
    }
   }
   await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000}).catch(async error=>{fs.writeFileSync(path.join(out,'startup-failed-scenario.json'),JSON.stringify({viewport,scenario,state:await page.evaluate(()=>({client:startup.client.snapshot(),sent:startup.socket.sent,logs:startup.logs,focus:document.hasFocus(),visibility:document.visibilityState,html:document.getElementById('root').innerHTML}))},null,2));throw error;});
   if(scenario==='remount-on-shared-socket'){
    await page.evaluate(()=>startup.unmount());check(await page.evaluate(()=>startup.client.snapshot().connected),'HUD keeps socket alive when wallpaper unmounts');
    await page.evaluate(()=>startup.mount());await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    const baseline=await page.evaluate(()=>startup.resources());const samples=[];
    check(baseline.listeners>0&&baseline.mutationObservers>0&&baseline.intersectionObservers>0,'live route instrumentation observes real owners before cleanup');
    for(let turn=0;turn<12;turn++){
     await page.evaluate(()=>startup.unmount());
     const unmounted=await page.evaluate(()=>startup.resources());
     check(unmounted.mutationObservers===0&&unmounted.intersectionObservers===0,'route unmount disconnects both real observer types');
     await page.evaluate(()=>startup.mount());await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
     const current=await page.evaluate(()=>startup.resources());samples.push({turn,unmounted,current});
     check(current.listeners===baseline.listeners&&current.mutationObservers===baseline.mutationObservers&&current.intersectionObservers===baseline.intersectionObservers,'repeated route mount retains one listener/observer owner set');
    }
    if(documentRetirement){
     const gap=await page.evaluate(()=>{
      ReactDOM.flushSync(()=>startup.unmount());
      const descriptor=Object.getOwnPropertyDescriptor(document,'hasFocus');
      const start=startup.socket.sent.length,schedule=window.setTimeout,delays=[];
      try{
       window.setTimeout=function(fn,delay,...args){
        if([250,500,1250].includes(delay))delays.push(delay);
        return schedule.call(this,fn,delay,...args);
       };
       Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});
       window.dispatchEvent(new Event('blur'));
       startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-foreground-hint',runId:'startup-proof',hintRevision:5399})});
       return {start,delays};
      }finally{
       window.setTimeout=schedule;
       if(descriptor)Object.defineProperty(document,'hasFocus',descriptor);else delete document.hasFocus;
       ReactDOM.flushSync(()=>startup.mount('570'));
      }
     });
     await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
     const restored=await page.evaluate(start=>startup.socket.sent.slice(start).filter(m=>m.command==='wallpaper.context'&&m.visible).map(m=>m.appId),gap.start);
     check(JSON.stringify(restored)==='["570"]','mount after route gap requests only the current game');
     check(!gap.delays.length,'detached route scheduled focus delays before remount: '+JSON.stringify(gap.delays));
     await page.evaluate(()=>{ReactDOM.flushSync(()=>startup.unmount());ReactDOM.flushSync(()=>startup.mount());});
     await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
     await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
     await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] img'),null,{timeout:3000});
     await page.evaluate(()=>{startup.unmount();startup.mount();});
     await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-route]'),null,{timeout:3000});
     check(await page.locator('[data-ymcc-wallpaper-surface] img').count()===0,'same-document remount while suspended does not restore playback');
     await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
     await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
     const retired=await page.evaluate(async()=>{
      const frame=document.createElement('iframe');
      const replace=()=>new Promise(resolve=>{frame.addEventListener('load',resolve,{once:true});frame.srcdoc='<div id="wallpaper-frame"></div>';});
      const initial=replace();document.body.append(frame);await initial;
      const results=[];
      const requests=()=>startup.socket.sent.filter(message=>message.command==='wallpaper.context').map(message=>({appId:message.appId,visible:message.visible}));
       try{for(let turn=0;turn<5;turn++){
       const doc=frame.contentDocument,view=frame.contentWindow;
       const active=new Map(),mutations=new Set(),hide=[];
       const NativeObserver=view.MutationObserver;
       view.MutationObserver=class extends NativeObserver{
        observe(...args){super.observe(...args);mutations.add(this);}
        disconnect(){super.disconnect();mutations.delete(this);}
       };
        view.addEventListener('pagehide',event=>hide.push({trusted:event.isTrusted,persisted:event.persisted}));
       for(const [target,types] of [[doc,['visibilitychange','freeze','resume','focusin']],[view,['blur','focus','pagehide','pageshow']]]){
        const add=target.addEventListener,remove=target.removeEventListener;
        for(const type of types)active.set(type,new Set());
        target.addEventListener=function(type,listener,...args){active.get(type)?.add(listener);return add.call(this,type,listener,...args);};
        target.removeEventListener=function(type,listener,...args){active.get(type)?.delete(listener);return remove.call(this,type,listener,...args);};
       }
       const count=()=>[...active.values()].reduce((total,listeners)=>total+listeners.size,0);
       const root=ReactDOM.createRoot(doc.getElementById('wallpaper-frame'));
        if(turn>=3){
         let Global,historyListener=null;
         const warm=turn===4,history={listen(listener){historyListener=listener;return()=>{historyListener=null;};}};
         const release=WallpaperStartup.installWallpaperRouteFallback({host:view,react:React,reactDom:ReactDOM,
          ui:{findSP:()=>view,Router:{WindowStore:{GamepadUIMainWindowInstance:{m_locationPathname:'/library/home',m_history:history}}}},
          routerHook:{addGlobalComponent(_name,Component){Global=Component;},removeGlobalComponent(){Global=null;}},
          homeRootClass:'native-home-root',Surface:()=>null,isDisposed:()=>false,trace:()=>{}});
         ReactDOM.flushSync(()=>root.render(React.createElement(React.Fragment,null,
          warm?React.createElement('div',{className:'native-home-root'}):null,React.createElement(Global))));
         for(let n=0;warm&&!doc.querySelector('[data-ymcc-wallpaper-fallback-route]')&&n<12;n++)await new Promise(resolve=>setTimeout(resolve,16));
         const read=()=>({listeners:count(),observers:mutations.size,history:!!historyListener,portal:!!doc.querySelector('[data-ymcc-wallpaper-fallback-route]')});
         const mounted=read();
         view.dispatchEvent(new view.PageTransitionEvent('pagehide',{persisted:true}));
         view.dispatchEvent(new view.PageTransitionEvent('pagehide',{persisted:false}));
         const suspended=read();
         await replace();
         const retired=read();
         root.unmount();release();
         results.push({fallback:true,warm,mounted,suspended,retired,afterLateUnmount:count(),hide,replaced:frame.contentDocument!==doc});
         continue;
        }
       const home=turn===2,earlyUnmount=turn===0,props={match:{params:{appid:'570'}}};
       const children=home?React.createElement('div',{className:'native-home-root'},React.createElement('div',{className:'native-home'},React.createElement('div',{className:'native-home-images native-images','data-appid':'570'}))):React.createElement('div',props,React.createElement('div',{className:'native-detail'},React.createElement('div',{className:'native-images'})));
       const route=startup.patches.get(home?'/library/home':'/library/app/:appid')({children});
       const before=requests(),backgroundFocused=doc.hasFocus(),mainFocused=document.hasFocus();
       ReactDOM.flushSync(()=>root.render(route.children));
       const mounted=count(),mountedObservers=mutations.size;
       const during=requests();
       let foregroundRecovery,unmountRequests=[];
       if(earlyUnmount){
        root.unmount();
        unmountRequests=requests().slice(during.length);
        // The old document is still live but no longer has a wallpaper surface.
        const schedule=view.setTimeout;
        const timers=[];
        view.setTimeout=function(fn,delay,...args){
         if(delay===250||delay===500||delay===1250)timers.push(delay);
         return schedule.call(this,fn,delay,...args);
        };
        try{
         window.dispatchEvent(new Event('blur'));
         const beforeHint=requests().length,logs=startup.logs.length;
         startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-foreground-hint',runId:'startup-proof',hintRevision:5400})});
         foregroundRecovery={timers,requests:requests().slice(beforeHint),receipts:startup.logs.slice(logs).filter(row=>row.includes('foreground-recovery-recheck')&&row.includes('"hintRevision":5400')).map(row=>JSON.parse(row.slice(row.indexOf('{')))),sockets:startup.sockets};
         foregroundRecovery.timers=timers.slice();
         const focused=Object.getOwnPropertyDescriptor(document,'hasFocus');
         try{
          Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false});
          window.dispatchEvent(new Event('blur'));
          const start=startup.logs.length,prior=timers.length;
          startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-foreground-hint',runId:'startup-proof',hintRevision:5401})});
          foregroundRecovery.backgroundTimers=timers.slice(prior);
          foregroundRecovery.unfocused=startup.logs.slice(start).filter(row=>row.includes('foreground-recovery-recheck')&&row.includes('"hintRevision":5401')&&row.includes('document-unfocused')).length;
         }finally{
          if(focused)Object.defineProperty(document,'hasFocus',focused);else delete document.hasFocus;
          window.dispatchEvent(new Event('focus'));
         }
        }finally{view.setTimeout=schedule;}
       }
       const beforeRetirement=requests().length;
       const beforeReplace=count();
       await replace();
       const afterReplace=count(),afterReplaceObservers=mutations.size;
       if(!earlyUnmount)root.unmount();
       results.push({home,earlyUnmount,mounted,mountedObservers,beforeReplace,afterReplace,afterReplaceObservers,afterLateUnmount:count(),replaced:frame.contentDocument!==doc,hide,mainFocused,backgroundFocused,previousRequest:before.at(-1),mountRequests:during.slice(before.length),retirementRequests:unmountRequests.concat(requests().slice(earlyUnmount?beforeRetirement:during.length)),foregroundRecovery});
      }}finally{frame.remove();}
      return results;
     });
     fs.writeFileSync(path.join(out,`DOCUMENT-RETIREMENT-${viewport.width}x${viewport.height}.json`),JSON.stringify(retired,null,2),{flag:'wx'});
      const routes=retired.filter(row=>!row.fallback),fallbacks=retired.filter(row=>row.fallback);
      const recovery=routes[0]?.foregroundRecovery;
      check(recovery?.sockets===1&&JSON.stringify(recovery.requests)===JSON.stringify([{appId:'730',visible:true}])&&recovery.receipts.some(row=>row.veto===null),'current mounted document sends exactly one foreground recovery request');
      check(recovery.timers.length===0&&recovery.receipts.length===1,'A handled hint must not schedule focus settlement in a document with no mounted wallpaper');
      check(recovery.unfocused===1&&recovery.backgroundTimers.length===0,'only the mounted document should settle focus when both documents are blurred');
      check(recovery.receipts[0].hintDocuments===2&&recovery.receipts[0].hintMountedDocuments===1,'foreground trace separates live documents from mounted surfaces');
      check(routes.length===3&&routes.every(row=>row.mounted===8&&row.beforeReplace===(row.earlyUnmount?7:8)&&row.mountedObservers===0&&row.replaced&&row.hide.length===1&&row.hide[0].trusted&&!row.hide[0].persisted),'browser replaces three unfocused route documents with no selection observers, two before React cleanup');
      check(routes.every(row=>row.afterReplace===0&&row.afterReplaceObservers===0&&row.afterLateUnmount===0),'terminal pagehide retires route listeners and observations even before React unmount');
      check(routes.every(row=>row.mainFocused&&!row.backgroundFocused&&row.previousRequest?.appId==='730'&&row.previousRequest.visible===true&&row.mountRequests.length===0&&row.retirementRequests.length===0),'a background route cannot replace the visible main selection or send context at retirement');
      check(fallbacks.length===2&&fallbacks.every(row=>row.mounted.listeners>=4&&row.mounted.observers===1&&row.mounted.history&&row.mounted.portal===row.warm&&row.replaced),'cold and warm fallback documents start with real DOM and history owners');
      check(fallbacks.every(row=>JSON.stringify(row.mounted)===JSON.stringify(row.suspended)),'temporary or synthetic pagehide does not retire fallback owners');
      check(fallbacks.every(row=>row.hide.filter(event=>event.trusted&&!event.persisted).length===1&&row.retired.listeners===0&&row.retired.observers===0&&!row.retired.history&&row.afterLateUnmount===0),'terminal pagehide retires fallback observers and DOM/history listeners before React unmount');
     check(await page.evaluate(()=>startup.client.snapshot().connected&&startup.sockets===1),'document retirement leaves the main wallpaper and shared HUD transport connected');
    }
    lifecycleResults.push({viewport,scenario,baseline,samples});
   }
   if(scenario.startsWith('late-home-')){
    if(scenario==='late-home-native-selection'){
     await page.evaluate(()=>startup.changeNativeSelection('570',true));
     await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='570',null,{timeout:3000}).catch(()=>{});
     const replaced=await page.evaluate(()=>({contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').map(m=>({appId:m.appId,visible:m.visible})),surfaces:document.querySelectorAll('[data-ymcc-wallpaper-surface]').length,resources:startup.resources()}));
     fs.writeFileSync(path.join(out,'native-holder-replacement.json'),JSON.stringify({viewport,scenario,replaced},null,2));
     check(replaced.contexts.at(-1)?.appId==='570'&&replaced.contexts.at(-1)?.visible,'replaced native background holder publishes its current game without focus or route remount');
     await page.evaluate(()=>startup.changeNativeSelection('730',true));
     await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='730'&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    }
    const before=await page.evaluate(()=>({globals:startup.globalComponents.size,contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').length}));
    check(before.globals===1,'late cached home uses one registered public Decky global component');
    check(await page.locator('[data-ymcc-wallpaper-surface]').count()===1,'late home mounts without navigating or rerendering the cached native route');
    check(await page.evaluate(()=>startup.resources().historyListeners===1),'late carrier owns one public history subscription');
    await page.evaluate(()=>startup.navigate('/library/collections'));
    await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] img'));
    check(await page.evaluate(()=>startup.client.snapshot().connected),'leaving Home revokes the cached fallback without closing the shared connection');
    await page.evaluate(()=>startup.navigate('/library/home'));
    await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    check(await page.locator('[data-ymcc-wallpaper-surface]').count()===1,'public history return to cached Home reattaches without a focus or route render');
    // Native OFF is authoritative even while the global carrier stays installed.
    await page.evaluate(()=>{startup.socket.wallpaperEnabled=false;startup.socket.stateRevision=2;startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:false,stateRevision:2})})});
    await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] img'));
    await page.evaluate(()=>{const request=startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1);startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper',runId:'startup-proof',enabled:true,stateRevision:1,contextSeq:request.contextSeq,appId:request.appId,entry:{assetId:'fixture',revision:'1',bindingRevision:1,kind:'image',url:'http://127.0.0.1:13140/asset/fixture.png?token='+'a'.repeat(64)}})})});
    await page.waitForTimeout(40);
    check(await page.locator('[data-ymcc-wallpaper-surface] img').count()===0,'stale ON frame cannot revive the late global carrier after native OFF');
    check(await page.evaluate(()=>startup.globalComponents.size===1&&startup.client.snapshot().connected),'OFF retains one public carrier and the shared HUD connection');
    await page.evaluate(()=>{startup.socket.wallpaperEnabled=true;startup.socket.stateRevision=3;startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,stateRevision:3})})});
    await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'))});
    await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] img'));
    check(await page.evaluate(()=>startup.client.snapshot().connected),'hidden late home releases media and retains shared HUD transport');
    if(scenario==='late-home-no-route-remount'){
     const hiddenWork=await page.evaluate(async()=>{
      const originalHomes=document.getElementsByClassName,originalRoutes=document.querySelectorAll,originalStyle=window.getComputedStyle;
      const before=startup.resources(),sent=startup.socket.sent.length;
      let homeScans=0,routeScans=0,styleReads=0;
      document.getElementsByClassName=function(name){if(name==='native-home-root')homeScans++;return originalHomes.call(this,name);};
      document.querySelectorAll=function(selector){if(selector==='[data-ymcc-wallpaper-route]')routeScans++;return originalRoutes.call(this,selector);};
      window.getComputedStyle=function(...args){styleReads++;return originalStyle.apply(this,args);};
      try{for(let n=0;n<40;n++){
       const node=document.createElement('span');document.body.append(node);node.remove();await Promise.resolve();
      }}finally{document.getElementsByClassName=originalHomes;document.querySelectorAll=originalRoutes;window.getComputedStyle=originalStyle;}
      return{homeScans,routeScans,styleReads,callbacks:startup.resources().mutationCallbacks-before.mutationCallbacks,visibleContexts:startup.socket.sent.slice(sent).filter(m=>m.command==='wallpaper.context'&&m.visible).length};
     });
     fs.writeFileSync(path.join(out,`HIDDEN-FALLBACK-WORK-${viewport.width}x${viewport.height}.json`),JSON.stringify(hiddenWork,null,2),{flag:'wx'});
     check(hiddenWork.homeScans===0&&hiddenWork.routeScans===0&&hiddenWork.styleReads===0&&hiddenWork.callbacks===0&&hiddenWork.visibleContexts===0,'hidden cached Home stops fallback discovery during 40 unrelated DOM batches');
    }
    await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});document.dispatchEvent(new Event('visibilitychange'))});
    await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    // A later legitimate route render must hand over rather than duplicate the
    // background. Keep the same connection and native ON intent throughout.
    if(scenario==='late-home-native-selection')check(await page.evaluate(()=>!document.querySelector('.gpfocus')&&!document.activeElement?.closest('[data-ymcc-wallpaper-fallback-route]')),'native fallback hands off without card focus or route appid');
    await page.evaluate(()=>startup.mount());
    await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-fallback-route]')&&document.querySelector('[data-ymcc-wallpaper-route] [data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    await page.waitForTimeout(60);
    check(await page.locator('[data-ymcc-wallpaper-surface]').count()===1,'late home bridge yields to a normal patched route without a second surface');
    lifecycleResults.push({viewport,scenario,before,after:await page.evaluate(()=>({contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').map(m=>({appId:m.appId,visible:m.visible})),resources:startup.resources(),fallbacks:document.querySelectorAll('[data-ymcc-wallpaper-fallback-route]').length,surfaces:document.querySelectorAll('[data-ymcc-wallpaper-surface]').length}))});
   }
   if(scenario==='late-home-native-selection'||scenario==='normal-home-delayed-holder'){
    await page.evaluate(()=>startup.changeNativeSelection('570',true));
    await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='570'&&document.querySelector('[data-ymcc-wallpaper-route] [data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    check(await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').every(m=>m.appId==='730'||m.appId==='570')&&document.querySelectorAll('[data-ymcc-wallpaper-surface]').length===1),'normal Home observes current holder with one owner, excluding previous/preload and outside scope');
    await page.evaluate(()=>startup.changeNativeSelection('730',true));
    await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='730'&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    if(scenario==='normal-home-delayed-holder'){
     const stable=await page.evaluate(async()=>{
      const holder=document.querySelector('[data-ymcc-wallpaper-route] .native-home-images');
      if(!holder||!document.hasFocus())throw Error('visible Home holder required');
      const art=document.createElement('span');holder.append(art);await Promise.resolve();
      const query=Element.prototype.querySelector,before=startup.resources(),sent=startup.socket.sent.length;
      const counts={holder:0,background:0};
      Element.prototype.querySelector=function(selector){if(selector==='.native-home-images')counts.holder++;if(selector==='.native-home')counts.background++;return query.call(this,selector);};
      try{for(let n=0;n<40;n++){
       if(n%2)art.setAttribute('src',String(n));else holder.classList.toggle('fixture-visible-churn');
       await Promise.resolve();
      }}finally{Element.prototype.querySelector=query;art.remove();}
      return{...counts,callbacks:startup.resources().mutationCallbacks-before.mutationCallbacks,
       sends:startup.socket.sent.slice(sent).filter(m=>m.command==='wallpaper.context').length};
     });
     fs.writeFileSync(path.join(out,`VISIBLE-HOLDER-WORK-${viewport.width}x${viewport.height}.json`),JSON.stringify(stable,null,2),{flag:'wx'});
     check(stable.callbacks===40&&stable.sends===0,'40 visible attribute batches preserve the current context');
     const changed=await page.evaluate(async()=>{
      const selector='[data-ymcc-wallpaper-route] .native-home-images',holder=document.querySelector(selector);
      const count=()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context'),before=count().length;
      const preload=document.createElement('span');holder.append(preload);await Promise.resolve();
      const query=Element.prototype.querySelector;let preloadLookups=0;
      Element.prototype.querySelector=function(value){if(value==='.native-home-images')++preloadLookups;return query.call(this,value);};
      try{preload.setAttribute('data-appid','570');await Promise.resolve();}
      finally{Element.prototype.querySelector=query;}
      const preloadRequests=count().length-before;
      // Steam can reuse the holder and change only its explicit selection.
      holder.setAttribute('data-appid','570');
      await Promise.resolve();
      const requests=count().slice(before).map(({appId,visible})=>({appId,visible}));
      const reused=holder===document.querySelector(selector);
      holder.removeAttribute('data-appid');
      preload.remove();
      return{reused,requests,preloadLookups,preloadRequests};
     });
     fs.writeFileSync(path.join(out,`VISIBLE-HOLDER-SELECTION-${viewport.width}x${viewport.height}.json`),JSON.stringify(changed,null,2),{flag:'wx'});
     check(changed.reused&&changed.requests.length===1&&changed.requests[0].appId==='570'&&changed.requests[0].visible,'in-place Home selection still reports the current app once');
     check(changed.preloadLookups===0&&changed.preloadRequests===0,'descendant appid changes do not reread or select the Home holder');
     await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='730'&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
     const identityChanges=await page.evaluate(async()=>{
      const holder=document.querySelector('[data-ymcc-wallpaper-route] .native-home-images');
      const count=()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context'&&m.visible);
      const art=document.createElement('span');holder.append(art);await Promise.resolve();
      const before=count().length;
      holder.setAttribute('data-appid','570');art.setAttribute('src','changed-art');await Promise.resolve();
      const source=count().slice(before).map(m=>m.appId);
      const whileReplacing=count().length;
      holder.classList.remove('native-home-images');art.classList.add('native-home-images');art.setAttribute('data-appid','730');await Promise.resolve();
      const moved=count().slice(whileReplacing).map(m=>m.appId);
      holder.removeAttribute('data-appid');holder.classList.add('native-home-images');art.remove();
      return{source,moved};
     });
     check(identityChanges.source.join(',')==='570'&&identityChanges.moved.join(',')==='730','source changes still reread selection; class replacement rebinds and selects once: '+JSON.stringify(identityChanges));
     const reusedCard=await page.evaluate(async()=>{
      const route=document.querySelector('[data-ymcc-wallpaper-route] .native-home-root');
      const card=document.createElement('button');
      card.dataset.appid='4455590';card.textContent='Gran Turismo 7';route.append(card);
      const socket=startup.socket,contexts=()=>socket.sent.filter(m=>m.command==='wallpaper.context'&&m.visible);
      const rendered=()=>!!document.querySelector('[data-ymcc-wallpaper-surface] img');
      const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      try{
       card.focus();await settle();
       const original=contexts().at(-1),before=contexts().length,hadImage=rendered();
       socket.holdReplies=true;
       card.dataset.appid='2149811888';card.textContent='PokÃ©mon Pokopia PC';
       await settle();
       const sent=contexts().slice(before).map(m=>m.appId),cleared=!rendered();
       socket.emit('message',{data:JSON.stringify({type:'wallpaper',runId:'startup-proof',enabled:true,stateRevision:1,
        contextSeq:original.contextSeq,appId:original.appId,entry:{assetId:'fixture',revision:'1',bindingRevision:1,
        kind:'image',url:'http://127.0.0.1:13140/asset/fixture.png?token='+window.__YMCC_DECKY_MIRROR__.token}})});
       await settle();
       return {original:original.appId,hadImage,focusHeld:document.activeElement===card,sent,cleared,lateRejected:!rendered()};
      }finally{socket.holdReplies=false;card.remove();}
     });
     fs.writeFileSync(path.join(out,'REUSED-FOCUS-'+viewport.width+'x'+viewport.height+'.json'),JSON.stringify(reusedCard,null,2),{flag:'wx'});
     check(reusedCard.original==='4455590'&&reusedCard.hadImage&&reusedCard.focusHeld&&
      reusedCard.sent.join(',')==='2149811888'&&reusedCard.cleared&&reusedCard.lateRejected,
      'reused focused game card must retire the old wallpaper before a delayed reply: '+JSON.stringify(reusedCard));
     const splitChange=await page.evaluate(async()=>{
      const route=document.querySelector('[data-ymcc-wallpaper-route] .native-home-root');
      const card=document.createElement('button'),other=document.createElement('button');
      card.dataset.appid='4455590';other.dataset.appid='570';route.append(card,other);
      const rows=()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context');
      const shown=()=>!!document.querySelector('[data-ymcc-wallpaper-surface] img');
      const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      try{
       card.focus();await settle();
       const before=rows().length,hadImage=shown();
       card.removeAttribute('data-appid');await settle();
       const blank=!shown(),withdrawn=rows().slice(before).map(({appId,visible})=>[appId,visible]);
       const holder=route.querySelector('.native-home-images');
       holder.classList.toggle('fixture-recycle');await settle();
       const stillBlank=!shown(),after=rows().length;
       card.dataset.appid='2149811888';await settle();
       const restored=rows().slice(after).map(({appId,visible})=>[appId,visible]),visibleAgain=shown();
       other.focus();await settle();const moved=rows().length;
       card.dataset.appid='730';await settle();
       return {hadImage,blank,withdrawn,stillBlank,restored,visibleAgain,ignoredOld:rows().length===moved&&rows().at(-1)?.appId==='570'};
      }finally{card.remove();other.remove();}
     });
     fs.writeFileSync(path.join(out,'FOCUS-GAP-'+viewport.width+'x'+viewport.height+'.json'),JSON.stringify(splitChange,null,2),{flag:'wx'});
     check(splitChange.hadImage&&splitChange.blank&&splitChange.stillBlank&&
      JSON.stringify(splitChange.withdrawn)==='[["4455590",false]]'&&JSON.stringify(splitChange.restored)==='[["2149811888",true]]'&&
      splitChange.visibleAgain&&splitChange.ignoredOld,'split focused card replacement must withdraw until identity is known: '+JSON.stringify(splitChange));
     const nested=await page.evaluate(async()=>{
      const route=document.querySelector('[data-ymcc-wallpaper-route] .native-home-root');
      const card=document.createElement('div'),action=document.createElement('button');
      card.dataset.appid='4455590';card.append(action);route.append(card);
      // A reused child may still carry the previous React commit.
      action.__reactFiber$fixture={memoizedProps:{overview:{appid:4455590,display_name:'Gran Turismo 7'}}};
      const rows=()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context'&&m.visible);
      try{
       action.focus();await Promise.resolve();
       const from=rows().at(-1)?.appId,before=rows().length;
       card.dataset.appid='2149811888';await Promise.resolve();
       action.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));await Promise.resolve();
       return {from,focusHeld:document.activeElement===action,requests:rows().slice(before).map(m=>[m.appId,m.name])};
      }finally{card.remove();}
     });
     fs.writeFileSync(path.join(out,'NESTED-CARD-'+viewport.width+'x'+viewport.height+'.json'),JSON.stringify(nested,null,2),{flag:'wx'});
     check(nested.focusHeld&&nested.from==='4455590'&&nested.requests.length===1&&nested.requests[0][0]==='2149811888'&&
       nested.requests[0][1]!=='Gran Turismo 7','focused child must not restore an old React selection: '+JSON.stringify(nested));
     if(focusVideo){
      const result=await page.evaluate(async()=>{
       const card=document.createElement('button'),socket=startup.socket;
       const proto=HTMLVideoElement.prototype,request=proto.requestVideoFrameCallback;
       const attempts=new Map();
       let hold=false,releaseFrame;
       const focusDescriptor=Object.getOwnPropertyDescriptor(document,'hasFocus');
       const restoreFocus=()=>{
        if(focusDescriptor)Object.defineProperty(document,'hasFocus',focusDescriptor);
        else delete document.hasFocus;
       };
       proto.requestVideoFrameCallback=function(callback){
        const n=(attempts.get(this)||0)+1;
        attempts.set(this,n);
        return request.call(this,(now,meta)=>{
         if(hold){releaseFrame=()=>callback(now,meta);return;}
         callback(now,n===1?{...meta,presentationTime:-1}:meta);
        });
       };
       const rows=()=>socket.sent.filter(m=>m.command==='wallpaper.context'&&m.visible);
       const video=()=>document.querySelector('[data-ymcc-wallpaper-surface] video');
       const offer=({appId,contextSeq},bindingRevision=1)=>socket.emit('message',{data:JSON.stringify({
        type:'wallpaper',runId:'startup-proof',enabled:true,foreground:true,stateRevision:socket.stateRevision,contextSeq,appId,
        entry:{assetId:'wake-fixture',revision:'1',bindingRevision,kind:'video',
          url:'http://127.0.0.1:13140/asset/wake-fixture.mp4?token='+window.__YMCC_DECKY_MIRROR__.token}
       })});
       const playing=async()=>{
        const until=performance.now()+6000;
        while(performance.now()<until){
         const node=video();
         if(node&&!node.paused&&!node.seeking&&node.videoWidth>0&&node.closest('[data-ymcc-wallpaper-ready]')&&
            getComputedStyle(node).visibility!=='hidden'&&node.getVideoPlaybackQuality().totalVideoFrames>1)return node;
         await new Promise(resolve=>setTimeout(resolve,30));
        }
        throw Error('no playing focused video: '+JSON.stringify({appId:rows().at(-1)?.appId,ready:video()?.readyState,paused:video()?.paused}));
       };
       card.dataset.appid='4455590';document.querySelector('[data-ymcc-wallpaper-route] .native-home-root').append(card);
       socket.holdReplies=true;
       try{
        card.focus();
        const first=rows().at(-1);offer(first);
        const prior=await playing(),frames=prior.getVideoPlaybackQuality().totalVideoFrames;
        const submissions=()=>startup.logs.filter(line=>line.includes('video-compositor-submit')&&line.includes(first.appId));
        const deadline=performance.now()+2000;
        while(!submissions().length&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,30));
        const beforeSwitch=attempts.get(prior);
        const count=rows().length;
        card.dataset.appid='2149811888';
        await Promise.resolve();
        const next=rows().at(-1),released=prior.paused&&!prior.isConnected&&!prior.hasAttribute('src');
        offer(first);
        await new Promise(resolve=>setTimeout(resolve,500));
        const stayedEmpty=!video();
        hold=true;
        offer(next);
        const active=await playing();
        const activeFrames=active.getVideoPlaybackQuality().totalVideoFrames,requests=rows().length-count;
        const until=performance.now()+2000;
        while(!releaseFrame&&performance.now()<until)await new Promise(resolve=>setTimeout(resolve,30));
        if(!releaseFrame)throw Error('second video did not produce a frame');
        Object.defineProperty(document,'hasFocus',{value:()=>false,configurable:true});
        window.dispatchEvent(new Event('blur'));
        await Promise.resolve();
        releaseFrame();
        await new Promise(resolve=>setTimeout(resolve,150));
        const blur={paused:active.paused,attempts:attempts.get(active),
         reports:startup.logs.filter(line=>line.includes('video-compositor-submit')&&line.includes(next.appId)).length};
        hold=false;
        const priorCount=rows().length;
        restoreFocus();window.dispatchEvent(new Event('focus'));
        const resumedDeadline=performance.now()+2000;
        while(rows().length===priorCount&&performance.now()<resumedDeadline)await new Promise(resolve=>setTimeout(resolve,30));
        const resumed=rows().at(-1);
        offer(next);
        await new Promise(resolve=>setTimeout(resolve,120));
        const stalePaused=!video()||video().paused;
        offer(resumed);
        const current=await playing(),start=current.getVideoPlaybackQuality().totalVideoFrames;
        await new Promise(resolve=>setTimeout(resolve,350));
        const refocus={stalePaused,requests:rows().length-priorCount,appId:resumed.appId,
         newer:resumed.contextSeq>next.contextSeq,start,end:current.getVideoPlaybackQuality().totalVideoFrames,
         playing:[...document.querySelectorAll('[data-ymcc-wallpaper-surface] video')].filter(v=>!v.paused).length,
         oldPaused:active===current||active.paused};
        const media=HTMLMediaElement.prototype,nativePlay=media.play;
        let rebound,rejectPlay,binding,playCalls=0;
        media.play=function(){
         if(this===current||!(this instanceof HTMLVideoElement))return nativePlay.call(this);
         if(++playCalls>1)return nativePlay.call(this);
         return nativePlay.call(this).then(()=>new Promise((_,reject)=>{rejectPlay=reject;}));
        };
        try{
         offer(resumed,2);
         const changedUntil=performance.now()+2000;
         while(video()===current&&performance.now()<changedUntil)await new Promise(resolve=>setTimeout(resolve,30));
         rebound=await playing();
         if(!rejectPlay)throw Error('new binding did not start native playback');
         rejectPlay(new DOMException('late playback interruption','AbortError'));
         await Promise.resolve();
         const before=rebound.getVideoPlaybackQuality().totalVideoFrames;
         for(let i=0;i<8;i++)offer(resumed,2);
         await new Promise(resolve=>setTimeout(resolve,750));
         binding={replaced:rebound!==current,released:current.paused&&!current.isConnected&&!current.hasAttribute('src'),
          stable:video()===rebound,playCalls,before,after:rebound.getVideoPlaybackQuality().totalVideoFrames,
          players:document.querySelectorAll('[data-ymcc-wallpaper-surface] video').length};
        }finally{media.play=nativePlay;}
        return {from:first.appId,to:next.appId,advanced:next.contextSeq>first.contextSeq,requests,blur,refocus,binding,
          beforeSwitch,afterSwitch:attempts.get(prior),submissions:submissions().length,
          frames,released,stayedEmpty,fresh:active!==prior,activeFrames};
       }finally{restoreFocus();proto.requestVideoFrameCallback=request;socket.holdReplies=false;card.remove();}
      });
      fs.writeFileSync(path.join(out,'FOCUS-VIDEO-'+viewport.width+'x'+viewport.height+'.json'),JSON.stringify(result,null,2),{flag:'wx'});
      check(result.from==='4455590'&&result.to==='2149811888'&&result.requests===1&&result.advanced,
        'focused video changes owner exactly once');
      check(result.released&&result.stayedEmpty&&result.fresh,'late video cannot reclaim the reused card: '+JSON.stringify(result));
      check(result.beforeSwitch===2&&result.afterSwitch===2&&result.submissions===1,
        'one stale callback renews once, only a fresh submission counts: '+JSON.stringify(result));
      check(result.blur.paused&&result.blur.attempts===1&&!result.blur.reports,
        'late compositor callback cannot renew or report after blur: '+JSON.stringify(result));
      const refocus=result.refocus;
      check(refocus.newer&&refocus.appId===result.to&&refocus.requests===1&&refocus.stalePaused,
        'only one new foreground context can resume the current card: '+JSON.stringify(refocus));
      check(refocus.playing===1&&refocus.oldPaused&&refocus.end>refocus.start,
        'one foreground video continues to advance: '+JSON.stringify(refocus));
      const binding=result.binding;
      check(binding.replaced&&binding.released&&binding.players===1,'only the current binding owns a player: '+JSON.stringify(binding));
      check(binding.stable&&binding.after>binding.before,'duplicate bindings keep playback advancing: '+JSON.stringify(binding));
      check(binding.playCalls===1,'no replay across the late rejection and retry interval');
     }
    }
    // Churn an inactive Home holder, replace it, then require the first
    // visible request to carry the replacement's current (not previous) AppID.
    await page.evaluate(()=>startup.changeNativeSelection('570',true));
    await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='570'&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    const park=freezeHomeHolder?'freeze':blurHomeHolder?'blur':'hidden';
    await page.evaluate(park=>{
     if(park==='freeze')document.dispatchEvent(new Event('freeze'));
     else if(park==='blur'){Object.defineProperty(document,'hasFocus',{value:()=>false,configurable:true});window.dispatchEvent(new Event('blur'));}
     else{Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});document.dispatchEvent(new Event('visibilitychange'));}
    },park);
    await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface]'));
    const hidden=await page.evaluate(async()=>{
     const holder=document.querySelector('[data-ymcc-wallpaper-route] .native-home-images');
     if(!holder)throw Error('existing Home holder required');
     const query=Element.prototype.querySelector,style=window.getComputedStyle,before=startup.resources(),sent=startup.socket.sent.length;
     let lookups=0,styleReads=0;
     Element.prototype.querySelector=function(selector){if(selector==='.native-home-images'||selector==='.native-home')lookups++;return query.call(this,selector);};
     window.getComputedStyle=function(...args){styleReads++;return style.apply(this,args);};
     try{for(let n=0;n<40;n++){holder.classList.toggle('fixture-hidden-churn');await Promise.resolve();}}
     finally{Element.prototype.querySelector=query;window.getComputedStyle=style;}
     return{lookups,styleReads,callbacks:startup.resources().mutationCallbacks-before.mutationCallbacks,sends:startup.socket.sent.length-sent,visibility:document.visibilityState,focused:document.hasFocus()};
    });
    fs.writeFileSync(path.join(out,`HIDDEN-HOLDER-WORK-${scenario}-${viewport.width}x${viewport.height}.json`),JSON.stringify(hidden,null,2),{flag:'wx'});
    check(hidden.callbacks===0&&hidden.lookups===0&&hidden.styleReads===0&&hidden.sends===0,'hidden holder produces no observer work during 40 mutation batches: '+JSON.stringify(hidden));
    if(freezeHomeHolder)check(hidden.visibility==='visible','freeze parks selection without a hidden document');
    if(blurHomeHolder)check(hidden.visibility==='visible'&&!hidden.focused,'blur parks selection while CEF still reports a visible document');
    await page.evaluate(()=>{window.fixturePreviousHolder=document.querySelector('[data-ymcc-wallpaper-route] .native-home-images');startup.changeNativeSelection('730',true);});
    await page.waitForFunction(()=>!window.fixturePreviousHolder.isConnected);
    const firstVisible=await page.evaluate(park=>{
     const sent=startup.socket.sent.length;
     if(park==='freeze')document.dispatchEvent(new Event('resume'));
     else if(park==='blur'){delete document.hasFocus;window.dispatchEvent(new Event('focus'));}
     else{Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});document.dispatchEvent(new Event('visibilitychange'));}
     return sent;
    },park);
    await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='730'&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    check(await page.evaluate(sent=>{const requests=startup.socket.sent.slice(sent).filter(m=>m.command==='wallpaper.context'&&m.visible);return requests.length===1&&requests[0].appId==='730';},firstVisible),'unhide publishes only the latest selection once, reusing the existing session');
     await page.evaluate(()=>startup.changeNativeSelection('570',true));
     await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='570'&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0);
     await page.evaluate(()=>{const route=document.querySelector('[data-ymcc-wallpaper-route]');route.style.display='none';});
     await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-surface] img'));
     const cssHidden=await page.evaluate(async()=>{
      const holder=document.querySelector('[data-ymcc-wallpaper-route] .native-home-images');
      if(!holder||document.visibilityState==='hidden'||!document.hasFocus())throw Error('foreground document with hidden route required');
      const query=Element.prototype.querySelector,style=window.getComputedStyle,before=startup.resources(),sent=startup.socket.sent.length;
      let lookups=0,styleReads=0;
      Element.prototype.querySelector=function(selector){if(selector==='.native-home-images'||selector==='.native-home')lookups++;return query.call(this,selector);};
      window.getComputedStyle=function(...args){styleReads++;return style.apply(this,args);};
      try{for(let n=0;n<40;n++){holder.classList.toggle('fixture-css-hidden-churn');await Promise.resolve();}}
      finally{Element.prototype.querySelector=query;window.getComputedStyle=style;}
      return{lookups,styleReads,callbacks:startup.resources().mutationCallbacks-before.mutationCallbacks,sends:startup.socket.sent.slice(sent).filter(m=>m.command==='wallpaper.context'&&m.visible).length};
     });
     fs.writeFileSync(path.join(out,`CSS-HIDDEN-WORK-${scenario}-${viewport.width}x${viewport.height}.json`),JSON.stringify(cssHidden,null,2),{flag:'wx'});
     check(cssHidden.callbacks===40&&cssHidden.lookups===0&&cssHidden.sends===0,'CSS-hidden Home skips holder lookup and visible sends');
     const beforeReplacement=await page.evaluate(()=>{
      const socket=startup.socket,request=socket.sent.filter(m=>m.command==='wallpaper.context').at(-1);
      // A cleared or unavailable asset can leave an enabled route without a portal.
      socket.emit('message',{data:JSON.stringify({type:'wallpaper',runId:'startup-proof',enabled:true,stateRevision:socket.stateRevision,contextSeq:request.contextSeq,appId:request.appId,entry:null})});
      return socket.sent.length;
     });
     await page.evaluate(()=>{window.fixturePreviousHolder=document.querySelector('[data-ymcc-wallpaper-route] .native-home-images');startup.changeNativeSelection('730',true);});
     await page.waitForFunction(()=>!window.fixturePreviousHolder.isConnected);
     const socketCountBeforeReturn=await page.evaluate(()=>{
      const types=['focus','focusin','visibilitychange'],events=[],record=event=>events.push(event.type);
      for(const type of types)window.addEventListener(type,record,true);
      window.fixtureFinishReturn=()=>{for(const type of types)window.removeEventListener(type,record,true);return events;};
      document.querySelector('[data-ymcc-wallpaper-route]').style.display='';return startup.sockets;
     });
     const returned=await page.waitForFunction(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').at(-1)?.appId==='730'&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000}).then(()=>true,error=>{if(error.name==='TimeoutError')return false;throw error;});
     const reentry=await page.evaluate(sent=>{
      const events=window.fixtureFinishReturn();delete window.fixtureFinishReturn;
      return{events,requests:startup.socket.sent.slice(sent).filter(m=>m.command==='wallpaper.context'&&m.visible).map(({appId,visible})=>({appId,visible})),
       images:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length,sockets:startup.sockets,documentFocused:document.hasFocus()};
     },beforeReplacement);
     fs.writeFileSync(path.join(out,`CSS-REENTRY-${scenario}-${viewport.width}x${viewport.height}.json`),JSON.stringify({returned,...reentry},null,2),{flag:'wx'});
     check(reentry.documentFocused&&reentry.events.length===0,'CSS return has no focus or document visibility event');
     check(returned&&reentry.requests.length===1&&reentry.requests[0].appId==='730'&&reentry.images===1&&reentry.sockets===socketCountBeforeReturn,'visible Home recovers its latest holder once on viewport return without focus');
     if(scenario==='normal-home-delayed-holder'){
      const parked=await page.evaluate(async()=>{
       const ancestor=document.getElementById('root');startup.unmount();ancestor.style.display='none';
       const sent=startup.socket.sent.length;
       ReactDOM.flushSync(()=>startup.mount());
       await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
       const route=ancestor.querySelector('[data-ymcc-wallpaper-route]'),holder=route?.querySelector('.native-home-images');
       const noise=document.querySelector('[data-outside-home]'),before=startup.resources();
       for(let n=0;n<40;n++){noise.style.opacity=n%2?'0.9':'1';await Promise.resolve();}
       const events=[],record=e=>events.push(e.type),types=['focus','focusin','visibilitychange'];
       for(const type of types)window.addEventListener(type,record,true);
       window.fixtureFinishColdReturn=()=>{for(const type of types)window.removeEventListener(type,record,true);return events;};
       return {sent,holder:!!holder,documentFocused:document.hasFocus(),hidden:getComputedStyle(ancestor).display==='none',
        visibleContexts:startup.socket.sent.slice(sent).filter(m=>m.command==='wallpaper.context'&&m.visible).length,
        media:ancestor.querySelectorAll('[data-ymcc-wallpaper-surface]').length,
        viewports:before.intersectionObservers,noiseCallbacks:startup.resources().mutationCallbacks-before.mutationCallbacks,sockets:startup.sockets};
      });
      check(parked.holder&&parked.documentFocused&&parked.hidden&&parked.visibleContexts===0&&parked.media===0&&parked.viewports===0&&parked.noiseCallbacks===0,
       'cold parked Home has a holder but no viewport owner, requests or unrelated mutation work');
      await page.evaluate(()=>{document.getElementById('root').style.display='';});
      const resumed=await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-route] [data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000}).then(()=>true,error=>{if(error.name==='TimeoutError')return false;throw error;});
      const current=await page.evaluate(sent=>({events:window.fixtureFinishColdReturn(),
       requests:startup.socket.sent.slice(sent).filter(m=>m.command==='wallpaper.context'&&m.visible).map(m=>m.appId),
       sockets:startup.sockets,timers:startup.timers.size,images:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length}),parked.sent);
      fs.writeFileSync(path.join(out,`CSS-COLD-HOME-${viewport.width}x${viewport.height}.json`),JSON.stringify({parked,resumed,current},null,2),{flag:'wx'});
      check(current.events.length===0&&current.sockets===parked.sockets,'cold CSS Home return has no input, document visibility edge or reconnect');
      check(resumed&&current.requests.join(',')==='730'&&current.images===1&&current.timers===0,'cold CSS Home regains its latest wallpaper once');
     }
   }
   if(scenario==='shared-connected'){
    const startupRequests=await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').map(({appId,contextSeq,visible,requestReady})=>({appId,contextSeq,visible,requestReady})));
    fs.writeFileSync(path.join(out,`CORRELATED-READY-${viewport.width}x${viewport.height}.json`),JSON.stringify(startupRequests,null,2),{flag:'wx'});
    check(startupRequests.length===1&&startupRequests[0].visible&&startupRequests[0].requestReady,'correlated ON gets the current wallpaper without asking again');
    const stable=await page.evaluate(()=>{
     const socket=startup.socket,rows=()=>socket.sent.filter(m=>m.command==='wallpaper.context');
     const before=rows().length,{contextSeq}=rows().at(-1),original=React.createElement;
     const image=document.querySelector('[data-ymcc-wallpaper-surface] img');
     let renders=0;
     React.createElement=function(type,props,...args){if(type==='span'&&props?.ref&&props.style?.display==='none')renders++;return original.call(this,type,props,...args);};
     try{
      for(let i=0;i<6;i++)ReactDOM.flushSync(()=>socket.emit('message',{data:JSON.stringify({
       type:'wallpaper-ready',runId:'startup-proof',enabled:true,stateRevision:1,contextSeq
      })}));
     }finally{React.createElement=original;}
     return {renders,extraContexts:rows().length-before,sameImage:!!image&&image===document.querySelector('[data-ymcc-wallpaper-surface] img')};
    });
    fs.writeFileSync(path.join(out,`ON-RECEIPTS-${viewport.width}x${viewport.height}.json`),JSON.stringify(stable),{flag:'wx'});
    check(stable.sameImage&&stable.renders===0&&stable.extraContexts===0,'unchanged ON confirmations preserve the current surface without rerenders or new contexts');
    const explicit=await page.evaluate(()=>{
     const socket=startup.socket,rows=()=>socket.sent.filter(m=>m.command==='wallpaper.context');const before=rows().length,{contextSeq,appId}=rows().at(-1);
     socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,stateRevision:1,contextSeq,requestContext:true})});
     return {sends:rows().length-before,appId,lastAppId:rows().at(-1).appId};
    });
    check(explicit.sends===1&&explicit.appId===explicit.lastAppId,'an explicit host request still sends the current context once');
    const off=await page.evaluate(()=>{
     const socket=startup.socket,emit=packet=>socket.emit('message',{data:JSON.stringify({runId:'startup-proof',enabled:false,foreground:false,stateRevision:2,...packet})});
     socket.wallpaperEnabled=false;socket.nativeForeground=false;socket.stateRevision=2;socket.holdReplies=true;
     const count=()=>socket.sent.filter(m=>m.command==='wallpaper.context').length;
     const original=React.createElement;let renders=0;
     React.createElement=function(type,props,...args){if(type==='span'&&props?.ref&&props.style?.display==='none')renders++;return original.call(this,type,props,...args);};
     try{
      ReactDOM.flushSync(()=>emit({type:'wallpaper-ready'}));
      const cleared=!document.querySelector('[data-ymcc-wallpaper-surface] img');
      const contexts=count(),transitionRenders=renders;
      renders=0;
      for(let i=0;i<6;i++){
       const {contextSeq,appId}=socket.sent.filter(m=>m.command==='wallpaper.context').at(-1);
       ReactDOM.flushSync(()=>emit({type:'wallpaper-ready',contextSeq}));
       ReactDOM.flushSync(()=>emit({type:'wallpaper',contextSeq,appId,entry:null}));
      }
      return{cleared,transitionRenders,renders,extraContexts:count()-contexts,stillOff:!document.querySelector('[data-ymcc-wallpaper-surface] img')};
     }finally{React.createElement=original;}
    });
    fs.writeFileSync(path.join(out,`OFF-RECEIPTS-${viewport.width}x${viewport.height}.json`),JSON.stringify(off,null,2),{flag:'wx'});
    check(off.cleared&&off.stillOff,'authoritative OFF removes wallpaper and repeated confirmations keep it off');
    check(off.transitionRenders>0,'surface counter observes the actual ON to OFF transition');
    check(off.renders===0&&off.extraContexts===0,'duplicate OFF confirmations or empty frames do not rerender or resend context');
    await page.evaluate(()=>{
     const socket=startup.socket;socket.holdReplies=false;socket.wallpaperEnabled=true;socket.nativeForeground=true;socket.stateRevision=3;
     socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,stateRevision:3})});
    });
    await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    check(await page.evaluate(()=>startup.sockets===1&&startup.timers.size===0),'new ON restores decoded wallpaper using the existing transport');
   }
   const state=await page.evaluate(()=>({connected:startup.client.snapshot().connected,sockets:startup.sockets,contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context'),surfaces:document.querySelectorAll('[data-ymcc-wallpaper-surface]').length,timers:startup.timers.size,logs:startup.logs}));
   const expectedSockets=scenario==='send-once-fails'?2:1;
    check(state.connected,'transport connected');check(state.sockets===expectedSockets,'wallpaper reuses the shared socket, reconnecting once after the injected send failure');check(state.contexts.at(-1)?.appId==='730'&&state.contexts.at(-1)?.visible,'selected cached game reaches host');check(state.surfaces===1,'one background surface');check(state.timers===0,'no retry polling after successful context');check(!state.logs.some(line=>/token|\/asset\/|http:|ws:/.test(line)),'diagnostics contain no credential or URL');check(state.logs.some(line=>line.includes('background-found')),'surface stage logged');
   if(scenario==='shared-connected'){
    const background=await page.evaluate(async()=>{
     const route=document.querySelector('[data-ymcc-wallpaper-route]'),original=route.querySelector('.native-detail');
     const parent=original.parentElement,after=original.nextSibling,slot=document.createElement('div'),replacement=document.createElement('div');
     replacement.className=original.className;
     const selector='[data-ymcc-wallpaper-surface] img',image=original.querySelector(selector);
     const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
     const sent= startup.socket.sent.length;
     parent.append(slot);await settle();slot.append(original);await settle();
     const samePortal=original.querySelector(selector)===image;
     original.replaceWith(replacement);await settle();
     const replaced=!!replacement.querySelector(selector)&&!original.querySelector(selector);
     replacement.remove();slot.remove();parent.insertBefore(original,after);await settle();
     original.remove();await settle();
     const missing=!route.querySelector(selector);
     const proto=window.MutationObserver.prototype,observe=proto.observe;
     const waiting=()=>startup.logs.filter(line=>line.includes('"stage":"background-waiting"')).length;
      const before=waiting();let observeCalls=0,unrelatedScans=0;
      const query=Element.prototype.querySelector;
     proto.observe=function(node,options){if(node===route&&options?.subtree===true)observeCalls++;return observe.call(this,node,options);};
      Element.prototype.querySelector=function(css){if(this===route&&css==='.native-detail')unrelatedScans++;return query.call(this,css);};
      try{for(let i=0;i<24;i++){const leaf=document.createElement('i');route.append(leaf);leaf.remove();route.classList.toggle('fixture-churn');await Promise.resolve();}}
      finally{proto.observe=observe;Element.prototype.querySelector=query;}
     const newWaitingLogs=waiting()-before;
     parent.insertBefore(original,after);await settle();
      const restored=!!original.querySelector(selector);
      // Steam can reuse its DOM and transfer the background class without inserting a new node.
      const classOnly=document.createElement('div');parent.append(classOnly);await settle();
      original.classList.remove('native-detail');await settle();
      const classLossDetached=original.isConnected&&!original.querySelector(selector)&&!route.querySelector(selector);
      classOnly.classList.add('native-detail');await settle();
      const classOnlyRestored=!!classOnly.querySelector(selector)&&!original.querySelector(selector);
      return {samePortal,replaced,missing,observeCalls,newWaitingLogs,restored,unrelatedScans,classLossDetached,classOnlyRestored,sends:startup.socket.sent.length-sent};
    });
    fs.writeFileSync(path.join(out,`BACKGROUND-OWNERSHIP-${viewport.width}x${viewport.height}.json`),JSON.stringify(background,null,2),{flag:'wx'});
    check(background.samePortal&&background.replaced,'moving the same background preserves its portal and watches its new parent for replacement');
    check(background.missing&&background.restored&&background.sends===0,'missing then replaced background recovers without new mirror traffic');
    check(background.observeCalls===0&&background.newWaitingLogs===0,'waiting for a missing background does not re-register or re-log on unrelated DOM churn');
     check(background.unrelatedScans===0&&background.classLossDetached&&background.classOnlyRestored,'unrelated DOM churn must not scan the route, and a class-only background handover must recover: '+JSON.stringify(background));
   }
   const sent=state.contexts.length;await page.locator('button').focus();await page.waitForTimeout(80);check(await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length)===sent,'same selected game does not resend after success');
   await page.evaluate(()=>startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,resumeGeneration:2})}));
   await page.waitForFunction(sent=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length>sent&&document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,sent,{timeout:3000});
   let resumedCount=await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length);
   check(resumedCount===sent+1,'authenticated committed wake requests current selection once through real shared transport');
   await page.evaluate(()=>{for(const generation of [2,1])startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,resumeGeneration:generation})});});
   await page.waitForTimeout(30);check(await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length)===resumedCount,'old and duplicate resume does not replay context');
   check(await page.evaluate(expected=>startup.sockets===expected&&startup.timers.size===0,expectedSockets),'wake reuses the recovered socket and leaves zero retry timers');
   if(scenario==='hidden-then-visible'){
    const handoff=await page.evaluate(async()=>{
     const {socket,client}=startup,rows=()=>socket.sent.filter(m=>m.command==='wallpaper.context');
     const hello=(owner,stateRevision)=>socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,stateOwner:owner,stateRevision,foreground:false})});
     const visibility=value=>{Object.defineProperty(document,'visibilityState',{value,configurable:true});document.dispatchEvent(new Event('visibilitychange'));};
     const start=rows().length;
     socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,stateOwner:'first-host',foreground:true})});
     visibility('hidden');await Promise.resolve();
     hello('missing-revision');
     const prior=rows().length-start;
     for(let i=0;i<32;i++){hello('replacement-host',1);visibility('hidden');}
     const hidden=rows().slice(start).map(m=>[m.visible,m.requestReady]);
     const demand=client.passiveConsumers.has('wallpaper');
     visibility('visible');
     return {hidden,demand,prior};
    });
    check(!handoff.demand&&handoff.hidden.every(([visible])=>!visible),'replacement hello keeps wallpaper withdrawn');
    check(handoff.prior===1,'missing revision cannot prompt a hidden request');
    check(handoff.hidden.length===2&&handoff.hidden[1][1]===true,'one withdrawal and one host check '+JSON.stringify(handoff));
    await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    const returned=await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context'));
    check(returned.at(-1).visible&&returned.at(-1).appId==='730','re-entry restores the selected card');
    await page.evaluate(()=>{
     Object.defineProperty(document,'visibilityState',{value:'hidden',configurable:true});
     document.dispatchEvent(new Event('visibilitychange'));
     for(const id of ['570','1091500'])ReactDOM.flushSync(()=>startup.mount(id));
     Object.defineProperty(document,'visibilityState',{value:'visible',configurable:true});
     document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    const switched=await page.evaluate(start=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').slice(start).map(m=>[m.visible,m.appId]),returned.length);
    check(JSON.stringify(switched)==='[[false,"730"],[true,"1091500"]]','hidden selection changes request only the final game '+JSON.stringify(switched));
    resumedCount=returned.length+switched.length;
   }
   if(scenario==='dispose-while-mounted'||scenario.startsWith('late-home-')){
    const before=await page.evaluate(()=>({resources:startup.resources(),contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').length}));
    check(before.resources.listeners>0&&before.resources.mutationObservers>0&&before.resources.intersectionObservers>0,'dispose starts with a live instrumented wallpaper route');
    if(teardownVariant){
     await page.evaluate(fault=>{startup.teardownFault=fault;try{startup.dispose()}catch(error){startup.teardownError=String(error?.message??error);}startup.dispose();},teardownVariant==='router-failure');
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
     const probe=await page.evaluate(()=>({error:startup.teardownError,resources:startup.resources(),patches:startup.patches.size,globalComponents:startup.globalComponents.size,surfaces:document.querySelectorAll('[data-ymcc-wallpaper-surface]').length,timers:startup.timers.size,wallpaperDemand:startup.client.passiveConsumers.has('wallpaper'),extraListeners:startup.client.extraListeners.size,connectionListeners:startup.client.connectionListeners.size,connected:startup.client.snapshot().connected}));
     fs.writeFileSync(path.join(out,'TEARDOWN-PROBE.json'),JSON.stringify({scenario,viewport,teardownVariant,before,probe,browserVersion:browser.version(),fixtureSha256:createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex'),runtimeScripts:['react.js','react-dom.js'].map(name=>({name,sha256:createHash('sha256').update(inputBytes(name)).digest('hex')})),scope:'Original late Home cleanup consumer with real React/Edge and simulated current native foreground receipt; image only, no live Steam or video decode acceptance'},null,2)+'\n',{flag:'wx'});
     check(teardownVariant==='router-failure'?probe.error==='inert wallpaper global removal failure':probe.error===undefined,'original router error is preserved only for the injected failure');
     check(probe.patches===0&&probe.surfaces===0&&!probe.wallpaperDemand&&probe.extraListeners===0&&probe.connectionListeners===0,'router failure must not strand local wallpaper owners');
     check(probe.resources.listeners===0&&probe.resources.historyListeners===0&&probe.resources.mutationObservers===0&&probe.resources.intersectionObservers===0,'router failure must not strand local wallpaper observations');
    }else await page.evaluate(()=>{startup.dispose();startup.dispose()});
    await page.waitForFunction(()=>!document.querySelector('[data-ymcc-wallpaper-route]'));
    const disposed=await page.evaluate(()=>({resources:startup.resources(),patches:startup.patches.size,globalComponents:startup.globalComponents.size,surfaces:document.querySelectorAll('[data-ymcc-wallpaper-surface]').length,timers:startup.timers.size,contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').length}));
    check(disposed.patches===0&&disposed.surfaces===0&&disposed.globalComponents===(teardownVariant==='router-failure'?1:0),teardownVariant==='router-failure'?'faulted dispose removes local patches/portals while the failed Steam registry removal stays observable':'mounted dispose removes route patches, public globals and portals');
    check(disposed.resources.listeners===0&&disposed.resources.historyListeners===0&&disposed.resources.mutationObservers===0&&disposed.resources.intersectionObservers===0,'mounted dispose removes all tracked DOM/history listeners and observers');
    check(disposed.timers===0&&await page.evaluate(()=>startup.client.snapshot().connected),'wallpaper disposal leaves shared HUD socket and no retry timer');
    await page.evaluate(()=>{for(const type of ['focus','blur','pagehide','pageshow','ymcc-decky-bootstrap'])window.dispatchEvent(new Event(type));for(const type of ['visibilitychange','freeze','resume','focusin'])document.dispatchEvent(new Event(type));const node=document.createElement('span');document.getElementById('root').append(node);node.remove();startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'startup-proof',enabled:true,resumeGeneration:3})})});
    await page.waitForTimeout(40);
    const late=await page.evaluate(()=>({resources:startup.resources(),contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').length,surfaces:document.querySelectorAll('[data-ymcc-wallpaper-surface]').length}));
    check(late.contexts===disposed.contexts&&late.surfaces===0,'late foreground/bootstrap/transport events cannot revive disposed wallpaper');
    check(late.resources.mutationCallbacks===disposed.resources.mutationCallbacks&&late.resources.intersectionCallbacks===disposed.resources.intersectionCallbacks,'disconnected observers perform zero work after disposal');
    lifecycleResults.push({viewport,scenario,before,disposed,late});
    results.push({viewport,scenario,sockets:state.sockets,contexts:sent,surfaces:state.surfaces,timers:state.timers});
    await page.evaluate(()=>{startup.unmount();startup.disposeGlobals();startup.client.dispose()});await page.close();continue;
   }
   if(scenario==='shared-connected'){
    const outage=await page.evaluate(()=>{
     const {client,socket}=startup,original=client.sendWallpaper;let attempts=0;
     // Keep the disconnect and the offline interaction in the same document
     // task, before the existing retry timer can open a replacement socket.
     ReactDOM.flushSync(()=>socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'foreign-run',enabled:true,resumeGeneration:9})}));
     const disconnected=!client.snapshot().connected&&!document.querySelector('[data-ymcc-wallpaper-surface]');
     const originalContexts=socket.sent.filter(m=>m.command==='wallpaper.context').length;
     client.sendWallpaper=function(command,data){if(command==='wallpaper.context')attempts++;return original.call(this,command,data);};
     const burst=()=>{const button=document.querySelector('button');
      for(let i=0;i<24;i++)button.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));};
     try{
      const before=socket.sent.length;burst();const first=attempts;
      for(const id of ['570','1091500'])ReactDOM.flushSync(()=>startup.mount(id));
      const afterSwitch=attempts;burst();
      return {disconnected,originalContexts,first,afterSwitch,repeatedAfterSwitch:attempts-afterSwitch,wire:socket.sent.length-before,
       sockets:startup.sockets,timers:startup.timers.size,images:document.querySelectorAll('[data-ymcc-wallpaper-surface] img').length};
     }finally{client.sendWallpaper=original;}
    });
    fs.writeFileSync(path.join(out,`OFFLINE-FOCUS-${viewport.width}x${viewport.height}.json`),JSON.stringify(outage,null,2),{flag:'wx'});
    check(outage.disconnected&&outage.originalContexts===resumedCount,'foreign-session wake closes connection without replaying requests');
    check(outage.first===0&&outage.afterSwitch===0&&outage.repeatedAfterSwitch===0,'offline selection tracking does not attempt to send or rebuild wallpaper context');
    check(outage.wire===0&&outage.sockets===1&&outage.timers===1&&outage.images===0,'offline focus retains only the shared reconnect timer and no media');
    await page.waitForFunction(()=>startup.sockets===2,null,{timeout:3000});
    await page.evaluate(()=>startup.socket.emit('open'));
    await page.waitForFunction(()=>document.querySelector('[data-ymcc-wallpaper-surface] img')?.naturalWidth>0,null,{timeout:3000});
    const restored=await page.evaluate(()=>({contexts:startup.socket.sent.filter(m=>m.command==='wallpaper.context').map(({appId,visible,requestReady})=>({appId,visible,requestReady})),timers:startup.timers.size}));
    fs.writeFileSync(path.join(out,`OFFLINE-RESTORED-${viewport.width}x${viewport.height}.json`),JSON.stringify(restored,null,2),{flag:'wx'});
    check(restored.contexts.length===1&&restored.contexts[0].appId==='1091500'&&restored.contexts[0].visible&&restored.contexts[0].requestReady&&restored.timers===0,'reconnect reports only the latest selected game and restores its wallpaper');
   }else{
    await page.evaluate(()=>startup.socket.emit('message',{data:JSON.stringify({type:'wallpaper-ready',runId:'foreign-run',enabled:true,resumeGeneration:9})}));
    await page.waitForFunction(()=>!startup.client.snapshot().connected&&!document.querySelector('[data-ymcc-wallpaper-surface]'));
    check(await page.evaluate(()=>startup.socket.sent.filter(m=>m.command==='wallpaper.context').length)===resumedCount,'foreign-session wake closes connection without replaying requests');
   }

   results.push({viewport,scenario,sockets:state.sockets,contexts:sent,surfaces:state.surfaces,timers:state.timers});
   await page.evaluate(()=>{startup.unmount();startup.dispose();startup.disposeGlobals();startup.client.dispose()});await page.close();
  }
 }
 check(results.length===(onlyScenario?1:scenarios.length)*viewports.length,'all requested viewport/scenario pairs executed');check(errors.length===0,'no browser exceptions');fs.writeFileSync(out+'/wallpaper-startup-results.json',JSON.stringify({ok:true,checks,results,lifecycleResults,errors,testedSources,scenarioSelection:onlyScenario||'all',bindingWaitVariant,viewports,bootstrapConsumers,hudOnlyVariant,teardownVariant,hudTeardownVariant,hudStartupVariant,realSiblingStartup,documentRetirement,sourceOverrides:{wallpaper:wallpaperSourceOverride,entry:entrySourceOverride},fixtureSha256:createHash('sha256').update(fs.readFileSync(new URL(import.meta.url))).digest('hex'),runtimeScripts:['react.js','react-dom.js'].map(name=>({name,sha256:createHash('sha256').update(inputBytes(name)).digest('hex')})),browserVersion:browser.version(),bundleSha256:createHash('sha256').update(inputBytes('wallpaper-startup-bundle.js')).digest('hex'),sharedInputs:compact&&!copies,retainedInputs:copies,wakeInputSha256:compact?createHash('sha256').update(wakeFixture).digest('hex'):undefined,scope:compact?'Offline Decky wake replay with pinned inputs and Chromium; no live Steam.':'Production wallpaper consumer and MirrorClient with React18/Edge; deterministic transport/Steam route fixtures. No live Steam mutation.'},null,2));console.log('WALLPAPER_STARTUP_BROWSER_OK '+checks+' checks / '+results.length+' cases');
}finally{try{if(session)await session.close();else await browser.close();}finally{await rangeMedia?.close();}}


}
