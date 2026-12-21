import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export async function buildProductPreview({sourceRoot=process.env.YMCC_UI_SOURCE_ROOT||'',memoryOnly=false,includeLibraryEntry=process.env.YMCC_UI_INCLUDE_LIBRARY_ENTRY==='1',log=console.log}={}) {
const formal=Boolean(process.env.YMCC_UI_TOOL_HELPER_URL||process.env.YMCC_SIM_GLOBAL_RUN==='1');
if(memoryOnly&&formal)throw Error('UI_MEMORY_PREVIEW_IS_NOT_A_FORMAL_BUILD');
const task=path.resolve(import.meta.dirname),src=path.resolve(sourceRoot),require=createRequire(path.join(src,'package.json'));const {build}=require('esbuild'),{parse,compileScript,compileStyle}=require('vue/compiler-sfc');
const piniaEntry=process.env.YMCC_UI_TOOL_HELPER_URL? (await import(process.env.YMCC_UI_TOOL_HELPER_URL)).resolveUiToolPackage({name:'pinia',repoRoot:src}):require.resolve('pinia');
const scheduleProduction=fs.readFileSync(path.join(src,'src/bridge/performanceSchedule.ts'),'utf8');
const schedulePureStart=scheduleProduction.indexOf('export function continuousControlsFromSchedule('),schedulePureEnd=scheduleProduction.indexOf('export function continuousControlsForEntry(',schedulePureStart);
if(schedulePureStart<0||schedulePureEnd<0)throw Error('Production schedule conversion boundary missing');
const schedule=fs.readFileSync(path.join(task,'scheduleFixture.ts'),'utf8')+'\n'+scheduleProduction.slice(schedulePureStart,schedulePureEnd);
const routes=[['/schedule','性能调度','gauge'],['/fan','风扇控制','fan'],['/button-mapping','控制器','gamepad'],['/touch-mouse','触控鼠标','mouse-solid'],['/gyro-motion','陀螺仪','rotate'],['/steam','Steam大屏','steam'],['/power','开机启动','startup'],['/sleep','睡眠优化','sleep'],['/rtss','监控','rtss'],['/radial','触摸轮盘 · 测试','quick'],['/settings','设置','settings'],['/quick','快捷应用','quick']].map(([path,title,icon])=>({path,title,icon,...(path==='/radial'?{testing:'radial'}:{})}));
const legacyMocks={gamedetect:"export const detectedGameName=g=>g?.name?.replace('.exe','')||'';",virtualTargetPolicyState:"import {ref} from 'vue';export const useVirtualTargetPolicy=()=>ref(null);export const currentVirtualTargetPolicy=()=>null;",virtualTargetPolicy:"export const virtualTargetOptions=items=>items;export const virtualTargetSelectionError=()=>null;export const requireVirtualTargetAllowed=()=>{};export const STEAM_DECK_SELF_OUTPUT_MESSAGE='';",settingsRepository:"export const getSettingsGeneration=()=>1;",gameproc:"export const closeJoyxoffIfRunning=async()=>false;",performanceSchedule:schedule,powerSource:"import {ref} from 'vue';export const powerSourceMode=ref('ac');export const powerSourceBatteryPresent=ref(true);export const readPowerSourceMode=async()=>powerSourceMode.value;export const refreshPowerSourceSnapshot=async()=>{};",gamePolicyTarget:"export const subscribePolicyGameStatus=()=>()=>{};",frameRateLimits:"export * from '@/bridge/frameRateModel';export const onFrameRatesChanged=()=>()=>{};",'vue-router':"export const useRouter=()=>({push:()=>{}});export const useRoute=()=>({path:'/schedule'});",router:'export const ROUTES='+JSON.stringify(routes),api:"export const app={exit:async()=>{}};export const shell={open:async()=>{}};export const windowApi={minimize:async()=>{}};",fanHost:"export const fanHostLifecycle={close:async()=>{}};",residentNavigation:"export const residentNavigationRoutes=routes=>routes;",fanFeature:"export const fanNavigationLevel=null;"};
const mocks={sleepRecovery:fs.readFileSync(path.join(task,'sleepRecoveryFixture.ts'),'utf8'),monitorOutput:fs.readFileSync(path.join(task,'monitorFixture.ts'),'utf8'),performanceSchedule:schedule,frameRateLimits:legacyMocks.frameRateLimits,powerSource:legacyMocks.powerSource,gamePolicyTarget:fs.readFileSync(path.join(task,'policyFixture.ts'),'utf8'),
 router:'export const ROUTES='+JSON.stringify(routes),
 'vue-router':`import {h} from 'vue';import {previewRoute,navigate} from '${task.replaceAll('\\','/')}/previewState.ts';
 ${process.env.YMCC_UI_INCLUDE_NOTICE_ROUTER==='1'?`
 import {createRouter,createMemoryHistory,isNavigationFailure as failed} from ${JSON.stringify(require.resolve('vue-router/dist/vue-router.mjs').replaceAll('\\','/'))};
 const params=new URLSearchParams(location.search);
 const start=params.get('route');
 const guarded=start==='/sleep'||(start==='/schedule'&&params.get('uvActions')==='1');
 const router=guarded ? createRouter({history:createMemoryHistory(),routes:${JSON.stringify(routes.map(r=>r.path))}.map(path=>({path,component:{}}))}) : null;
 if(router){
  router.afterEach((to,from,failure)=>{if(!failure)navigate(to.fullPath);});
  router.beforeEach(to=>{
   if(!result.guard&&start==='/schedule'&&to.path!=='/settings')return;
   result.attempts.push(to.fullPath);
   const guard=result.guard;result.guard=null;return guard?.(to);
  });
  const result={ready:router.push(start),router,attempts:[],guard:null};window.__settingsNoticeRoute=result;
 }
 `:'const router=null,failed=()=>false;'}
 export const useRoute=()=>previewRoute;export const useRouter=()=>router??{currentRoute:{value:previewRoute},push:navigate,replace:navigate};export const onBeforeRouteLeave=()=>{};
 export function isNavigationFailure(value){if(router)return failed(value);if(value!==undefined)throw Error('UI_PREVIEW_UNSUPPORTED_ROUTER_RESULT');return false;}
 export const RouterLink={props:['to'],setup(p,{slots}){return()=>h('a',{href:'#',onClick:e=>{e.preventDefault();navigate(p.to)}},slots.default?.())}};`,
 ipc:fs.readFileSync(path.join(task,'memoryIpc.ts'),'utf8'),
 calibrationFeedbackFixture:fs.readFileSync(path.join(task,'calibrationFeedbackFixture.ts'),'utf8')};
mocks.powerSource += 'export const onPowerSourceNotification=()=>()=>{};';
const fanStatusAuditHook=fs.readFileSync(path.join(task,'fanStatusAudit-hook.inc.ts'),'utf8');
const componentStyles=new Map(),sourceHashes={};sourceHashes[path.join(task,'fanStatusAudit-hook.inc.ts')]=createHash('sha256').update(fanStatusAuditHook).digest('hex');const bundled=await build({entryPoints:[path.join(task,'entry.ts')],absWorkingDir:src,bundle:true,write:false,outfile:path.join(task,'site/product.js'),metafile:true,platform:'browser',format:'iife',loader:{'.svg':'dataurl','.png':'dataurl','.jpg':'dataurl','.webp':'dataurl','.woff2':'dataurl'},alias:{'@':path.join(src,'src'),'vue':require.resolve('vue/dist/vue.runtime.esm-bundler.js'),'pinia':piniaEntry},define:{'process.env.NODE_ENV':'"production"','import.meta.env.DEV':'false'},plugins:[{name:'isolated-integrated-console',setup(builder){
builder.onLoad({filter:/lossless-default\.xml$/,namespace:'file'},args=>{
 if(args.suffix!=='?raw'||path.resolve(args.path)!==path.join(src,'src/assets/apps/lossless-default.xml'))return;
 const contents=fs.readFileSync(args.path);
 sourceHashes[args.path]=createHash('sha256').update(contents).digest('hex');
 return {contents,loader:'text'};
});
builder.onResolve({filter:/.*/},args=>{if(args.path==='@/bridge/yeman'&&args.importer.endsWith('SleepGuardView.vue'))return{path:'sleep-page',namespace:'fixture'};const name=args.path==='@/gamepad/engine'?'gamepadEngine':args.path==='vue-router'?args.path:args.path.split('/').pop().replace(/\.ts$/,'');if(name in mocks&&(args.path.includes('bridge/')||args.path.startsWith('./')||args.path==='vue-router'||args.path==='@/router'||args.path==='@/gamepad/engine'))return{path:name,namespace:'fixture'};});builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='sleep-page'?fs.readFileSync(path.join(task,'sleepPageFixture.ts'),'utf8'):mocks[args.path],loader:'ts',resolveDir:src}));builder.onLoad({filter:/[\\/]gamepad[\\/]engine\.ts$/},args=>({contents:fs.readFileSync(args.path,'utf8')+'\n'+fs.readFileSync(path.join(task,'engineAudit.ts'),'utf8'),loader:'ts',resolveDir:path.dirname(args.path)}));builder.onLoad({filter:/fanFeature\.ts$/},args=>({contents:fs.readFileSync(args.path,'utf8').replace('export const FAN_FORCE_PREVIEW = false','export const FAN_FORCE_PREVIEW = true'),loader:'ts',resolveDir:path.dirname(args.path)}));builder.onLoad({filter:/\.vue$/},args=>{const override=path.join(task,'Overrides',path.relative(src,args.path));let source=fs.readFileSync(fs.existsSync(override)?override:args.path,'utf8').replace(/^\ufeff/,'');
if(args.path.endsWith('FanView.vue')){const fanParsed=parse(source,{filename:args.path}),setup=fanParsed.descriptor.scriptSetup;if(fanParsed.errors.length||!setup||!setup.content.includes('const statusLabel = computed'))throw Error('FAN_STATUS_TEST_SFC_BOUNDARY_CHANGED');const offset=setup.loc.end.offset;source=source.slice(0,offset)+'\n'+fanStatusAuditHook+'\n'+source.slice(offset);}
if(args.path.endsWith('GyroMotionView.vue'))source=source.replace('</script>',`Object.defineProperty(window,'__gyroSettingsAudit',{configurable:true,get:()=>({loaded:loaded.value,busy:busy.value,preset:preset.value,activePreset:activePreset.value,saveRequested:pendingSave!==null,saveTimer:saveTimer!==null,loadGeneration,status:status.value,editor:inputEditor.value?{inputRevision:inputEditor.value.input.revision,ownerEpoch:inputEditor.value.ownerEpoch,target:inputEditor.value.target,profile:!!inputEditor.value.profile}:null})});
</script>`);
if(args.path.endsWith('GyroSimulationWindow.vue')){source=source.replace('</script>',`Object.defineProperty(window,'__gyroGameAudit',{configurable:true,get:()=>({scene:scene.value,playing:playing.value,frameId:frame,framePending:frame!==null&&frame!==0,lastFrameAt:last,modelStatus:modelStatus.value,renderer:range3d?.inspect(),range:structuredClone(range),motorcycle:structuredClone(motorcycle),haptics:{status:haptics.status,receipts:structuredClone(haptics.receipts)}})});window.__motorcyclePreview={patch:value=>Object.assign(motorcycle,value)};
</script>`);}
// H5 uses example measurements through the component's existing previewOnly input.
if(args.path.endsWith('MonitorOutputView.vue'))source=source.replace('overview-only','overview-only preview-only');
if(args.path.endsWith('SteamView.vue')&&!includeLibraryEntry){source=source.replace(/<section class="card custom-library-entry-card"[\s\S]*?<\/section>/,'');}
const {descriptor,errors}=parse(source,{filename:args.path});if(errors.length)throw Error(errors.join('\n'));const id='data-v-'+createHash('sha256').update(args.path).digest('hex').slice(0,8),component=compileScript(descriptor,{id,inlineTemplate:true});const blocks=descriptor.styles.map(s=>{const result=compileStyle({source:s.content,filename:args.path,id,scoped:s.scoped});if(result.errors.length)throw Error(result.errors.join('\n'));return result.code;});componentStyles.set(path.relative(src,args.path),blocks);sourceHashes[args.path.startsWith(src+path.sep)?path.relative(src,args.path):path.resolve(args.path)]=createHash('sha256').update(fs.readFileSync(args.path)).digest('hex');return {contents:component.content.replace('export default','const _component=')+'\n_component.__scopeId='+JSON.stringify(id)+';export default _component;',loader:'ts',resolveDir:path.dirname(args.path)};});}}]});
// The plugin callback order is concurrent, not the bundle's input order.
const jsOutput=Object.values(bundled.metafile.outputs).find(output=>output.entryPoint);
if(!jsOutput)throw Error('UI_PREVIEW_ENTRY_OUTPUT_MISSING');
const linkedComponents=Object.keys(jsOutput.inputs).map(file=>path.relative(src,path.resolve(src,file))).filter(file=>componentStyles.has(file));
const compiled=[...new Set([...linkedComponents,...[...componentStyles.keys()].sort()])];
const styles=compiled.flatMap(file=>componentStyles.get(file));
const css=['tokens.css','gamepad.css'].map(f=>fs.readFileSync(path.join(src,'src/styles',f),'utf8')).join('\n')+'\n'+styles.join('\n')+'\n'+fs.readFileSync(path.join(task,'app-shell.css'),'utf8')+'\n'+fs.readFileSync(path.join(task,'shell.css'),'utf8')+'\n'+fs.readFileSync(path.join(src,'src/styles/integratedConsole.css'),'utf8')+'\n'+fs.readFileSync(path.join(task,'console.css'),'utf8')+'\n'+fs.readFileSync(path.join(task,'proposals.css'),'utf8')+'\n'+bundled.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n');
const assets={
 '/product.js':bundled.outputFiles.find(f=>f.path.endsWith('.js'))?.text||bundled.outputFiles[0].text,
 '/product.css':css,
 '/product.html':'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>YMCC · 一体控制台全局预览</title><link rel="stylesheet" href="/product.css"><div id="app"></div><script src="/product.js"></script></html>',
};
const dependencyFiles=Object.keys(bundled.metafile.inputs).map(file=>path.resolve(src,file)).filter(file=>(file.startsWith(path.join(src,'src')+path.sep)||file===path.join(src,'PowerControl/GameTitlePolicy.json')||file===path.join(src,'decky-plugin/src/performanceModel.ts'))&&fs.existsSync(file));
for(const file of [...dependencyFiles,...['tokens.css','gamepad.css','integratedConsole.css'].map(name=>path.join(src,'src/styles',name))])sourceHashes[path.relative(src,file)]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
sourceHashes['src'+path.sep+'App.vue']=createHash('sha256').update(fs.readFileSync(path.join(src,'src/App.vue'))).digest('hex');
const gyroAssets=fs.readdirSync(path.join(src,'public/gyro-simulation'),{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath||e.path,e.name));
for(const file of gyroAssets)sourceHashes[path.relative(src,file)]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
sourceHashes['src/bridge/performanceSchedule.ts']=createHash('sha256').update(scheduleProduction).digest('hex');
const wallpaperVideo=path.join(src,'public/boot-modes/mode-01-global.mp4');
sourceHashes[path.relative(src,wallpaperVideo)]=createHash('sha256').update(fs.readFileSync(wallpaperVideo)).digest('hex');
const receipt={pass:true,builtAt:new Date().toISOString(),hardwareBoundary:'memory-only',components:compiled,sourceHashes,excluded:['decky-plugin runtime (shared performanceModel source included)','CustomSteamLibrary'],shell:{width:580,height:780,boost:1.3,monitorWidth:900}};
log('Global console H5 compiled: '+compiled.length+' real Vue components');
if(memoryOnly)return {assets,receipt};

for(const [url,contents] of Object.entries(assets))fs.writeFileSync(path.join(task,'site',url.slice(1)),contents);
fs.writeFileSync(path.join(task,'build-result.json'),JSON.stringify(receipt,null,2));

fs.mkdirSync(path.join(task,'site/settings-preview'),{recursive:true});
fs.copyFileSync(wallpaperVideo,path.join(task,'site/settings-preview/SteamDeck.mp4'));
fs.cpSync(path.join(src,'public/gyro-simulation'),path.join(task,'site/gyro-simulation'),{recursive:true});

// Performance TS is compiled from production Vue/modules; no legacy iframe assets.

// Formal Run-Ui supplies this context; standalone H5 previews do not produce guarded formal evidence.
if(formal){
 if(!process.env.YMCC_UI_TOOL_HELPER_URL||!process.env.YMCC_UI_TOOL_MANIFEST)throw Error('UI_TOOL_STAGE_CONTEXT_REQUIRED');
 const guard=await import(process.env.YMCC_UI_TOOL_HELPER_URL);
 guard.observeUiNodeStage({stage:'build',requireCache:require.cache,bundleInputs:Object.keys(bundled.metafile.inputs),sourceRoot:src,evidenceRoot:task});
}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)await buildProductPreview();
