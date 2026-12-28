import fs from 'node:fs';
import {AsyncLocalStorage} from 'node:async_hooks';
import path from 'node:path';
import nodeModule,{createRequire} from 'node:module';
import {createHash,randomInt,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
export const repo=path.resolve(import.meta.dirname,'../..');
export const require=createRequire(path.join(repo,'package.json'));
export const fixture=path.join(repo,'tools/boot_modes_fixture');
export const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export function evidenceInputs(metafile){return Object.keys(metafile.inputs).filter(p=>!p.startsWith('boot-')&&!p.startsWith('<')&&!p.includes('node_modules')).map(p=>path.isAbsolute(p)?path.relative(repo,p):p).map(p=>p.replaceAll('\\','/')).sort();}
export const fingerprints=inputs=>Object.fromEntries(inputs.map(p=>[p,hash(path.join(repo,p))]));
export function displayOwnerDirectory(destination){
 if(process.platform!=='win32')throw Error('Fixture evidence output requires the Windows G: workspace');
 const workspace=path.resolve('G:/YeManCC-Work');
 // Check the original spelling before resolve can hide unsafe components.
 const driveAbsolute=/^[a-z]:[\\/]/i.test(destination);
 const parts=(driveAbsolute?destination.slice(3):destination).split(/[\\/]/);
 if((!driveAbsolute&&/^[\\/]/.test(destination))||parts.some(part=>part!=='.'&&(
  /[<>:"|?*%\x00-\x1f]|[. ]$/.test(part)||/^(?:CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³]|CONIN\$|CONOUT\$) *(?:\.|$)/i.test(part)
 )))throw Error('Invalid fixture evidence directory');
 const out=path.resolve(destination),relative=path.relative(workspace,out);
 if(!relative||path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep))throw Error('Fixture evidence directory must be inside G:/YeManCC-Work');
 // Inspect existing ancestors before creating anything; never descend through a junction.
 let current=workspace;
 for(const part of ['',...relative.split(path.sep)]){
  if(part)current=path.join(current,part);
  const entry=fs.lstatSync(current,{throwIfNoEntry:false});
  if(!entry){if(!part)throw Error('Fixture workspace is missing');break;}
  if(!entry.isDirectory()||entry.isSymbolicLink()||path.relative(current,fs.realpathSync.native(current)))throw Error('Fixture output must use ordinary directories');
 }
 return out;
}
const simRoot=path.resolve('G:/YeManCC-Work/Testing/YMCC/Evidence/Build/Sim');
function isOutputChild(parent,out){
 const rel=path.relative(parent,out);
 return !!rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
}
export function fixtureOutputDirectory(dir){
 const out=displayOwnerDirectory(dir);
 const parents=process.env.YMCC_SIM_MANAGED_RUN?[fixtureScratchParent()]:[path.join(simRoot,'Runs'),path.join(simRoot,'Temp')];
 if(!parents.some(parent=>isOutputChild(parent,out)))throw Error('FIXTURE_STORAGE_OUTPUT_ESCAPE: use a child of '+parents.join(' or '));
 return out;
}
export function requestedBootOutput(args){
 const index=args.indexOf('--out-dir'),dir=index>=0?args[index+1]:args[0];
 if(!dir||dir.startsWith('--')||index!==args.lastIndexOf('--out-dir'))throw Error('An evidence directory is required: --out-dir <directory>');
 return fixtureOutputDirectory(dir);
}
export function outputDirectory(args){
 const out=requestedBootOutput(args);
 fs.mkdirSync(out,{recursive:true});
 return displayOwnerDirectory(out);
}
// Only this run owns the returned leaf. Evidence and provider-owned roots are never removed here.
export function createBootFileScratch(){return createBootScratch('boot-file-ui-');}
export function createFixtureCaseScratch(caseDir){return createBootScratch('scratch-',caseDir);}
export function createBootStartupScratch(){return createBootScratch('boot-native-startup-');}
export function fixtureScratchParent(){
 const managed=process.env.YMCC_SIM_MANAGED_RUN;
 if(managed){
  const run=displayOwnerDirectory(managed);
  if(!path.isAbsolute(managed)||path.relative(path.join(simRoot,'Runs'),path.dirname(run))||
     !fs.lstatSync(run,{throwIfNoEntry:false})?.isDirectory())throw Error('FIXTURE_STORAGE_INVALID_RUN');
  return run;
 }
 const parent=displayOwnerDirectory(path.join(simRoot,'Temp'));
 fs.mkdirSync(parent,{recursive:true});
 return displayOwnerDirectory(parent);
}
function createBootScratch(prefix,directory=fixtureScratchParent()){
 const parent=displayOwnerDirectory(directory);
 const root=fs.mkdtempSync(path.join(parent,prefix));
 const created=fs.lstatSync(root,{bigint:true});
 function inspect(dir){
  for(const name of fs.readdirSync(dir)){
   const file=path.join(dir,name),entry=fs.lstatSync(file);
   if(entry.isSymbolicLink()||(!entry.isDirectory()&&(!entry.isFile()||entry.nlink!==1))||path.relative(file,fs.realpathSync.native(file)))throw Error('Unexpected boot file scratch entry: '+file);
   if(entry.isDirectory())inspect(file);
  }
 }
 return {root,remove(beforeRemove){
  const resolved=displayOwnerDirectory(root),current=fs.lstatSync(resolved,{bigint:true});
  if(path.relative(parent,path.dirname(resolved))||current.dev!==created.dev||current.ino!==created.ino||current.birthtimeNs!==created.birthtimeNs)throw Error('Refusing to remove replaced boot file scratch: '+root);
  inspect(resolved);
  if(typeof beforeRemove==='function')beforeRemove(resolved);
  fs.rmSync(resolved,{recursive:true});
 }};
}
export function bootFixtureChildEnvironment(directory,inherited=process.env){
 const temp=displayOwnerDirectory(directory);
 if(!fs.lstatSync(temp,{throwIfNoEntry:false})?.isDirectory())throw Error('Fixture child temp must already exist');
 // Windows environment keys are case-insensitive. Do not pass aliases that
 // can override output arguments or send cache/coverage to another volume.
 const overridden=new Set(['TEMP','TMP','TMPDIR','ESBUILD_TEMP_DIR','NODE_OPTIONS','NODE_V8_COVERAGE','NODE_COMPILE_CACHE','NODE_DISABLE_COMPILE_CACHE','CL','_CL_','LINK','_LINK_']);
 const env=Object.fromEntries(Object.entries(inherited).filter(([name])=>!overridden.has(name.toUpperCase())));
 // Node reinjects active parent coverage when its key is absent from a spawn environment.
 if(process.env.NODE_V8_COVERAGE)env.NODE_V8_COVERAGE='';
 return {...env,TEMP:temp,TMP:temp,TMPDIR:temp,ESBUILD_TEMP_DIR:temp,NODE_DISABLE_COMPILE_CACHE:'1'};
}
export function fixturePowerShellJobEnvironment(directory,inherited=process.env){
 const overridden=new Set(['NODE_PATH','PSMODULEANALYSISCACHEPATH','POWERSHELL_TELEMETRY_OPTOUT']);
 const env=bootFixtureChildEnvironment(directory,Object.fromEntries(Object.entries(inherited).filter(([name])=>!overridden.has(name.toUpperCase()))));
 return {...env,PSModuleAnalysisCachePath:path.join(env.TEMP,'ps-module-analysis-cache'),POWERSHELL_TELEMETRY_OPTOUT:'1'};
}
let bootBrowserLaunching=false;
export function workspaceChromium(){
 const workspace=path.resolve(repo,'../../..');
 const sources=process.env.YMCC_UI_BROWSER_MODULE_DIR?[process.env.YMCC_UI_BROWSER_MODULE_DIR]:[
  path.join(workspace,'Testing/YMCC/Workspace/NodeTools/node_modules'),
  path.join(workspace,'Testing/YMCC/Workspace/SleepBrowserDependency-20261213-015450-972/node_modules'),
  path.join(workspace,'Testing/YMCC/Evidence/PowerPageLaunch-20261207/browser-deps/node_modules')
 ];
 for(const dir of sources){
  const location=path.resolve(dir,'playwright');
  if(!fs.existsSync(location))continue;
  const packageRoot=displayOwnerDirectory(fs.realpathSync.native(location));
  const driver=fs.realpathSync.native(require.resolve(packageRoot));
  if(!isOutputChild(packageRoot,driver))throw Error('Browser driver outside workspace package');
  return require(driver).chromium;
 }
 throw Error('Set YMCC_UI_BROWSER_MODULE_DIR to the workspace Playwright node_modules directory');
}
const browserScratchOwner=new AsyncLocalStorage();
export async function withBootBrowserScratch(root,verify,run,onSettled,beforeLaunch,afterClose){
 const owner={root:fixtureOutputDirectory(root),verify,beforeLaunch,afterClose,active:true,pending:new Set()};
 try{
  const result=await browserScratchOwner.run(owner,run);
  if(owner.pending.size)throw Error('Browser fixture has unfinished sessions; profile retained');
  if(owner.breach)throw owner.breach;
  return result;
 }
 finally{owner.active=false;if(!owner.pending.size)onSettled?.();}
}
async function removeBrowserScratch(scratch){
 // Windows can briefly hold profile files after close. Recheck ownership on every attempt.
 for(const delay of [50,150,300,0]){
  try{return scratch.remove();}
  catch(error){
   if(!delay||!['EBUSY','EPERM','EACCES','ENOTEMPTY'].includes(error.code))throw error;
   await new Promise(resolve=>setTimeout(resolve,delay));
  }
 }
}
export async function launchBootBrowser(loadChromium,{executablePath,channel='msedge'}={}){
 if(bootBrowserLaunching)throw Error('Concurrent boot browser launch would share temp state');
 if(process.env.SELENIUM_REMOTE_URL)throw Error('Boot browser fixture requires a local browser');
 const owner=browserScratchOwner.getStore();
 if(owner){
  if(!owner.active)throw Error('Browser fixture owner retired');
  owner.verify();
  if(owner.breach)throw owner.breach;
  owner.beforeLaunch?.();
 }
 const scratch=createBootScratch('boot-browser-',owner?.root);
 owner?.pending.add(scratch);
 const keys=['TEMP','TMP','TMPDIR'];
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 let browser;
 bootBrowserLaunching=true;
 try{
  // Playwright allocates its profile from the driver process temp; env below covers the child.
  for(const key of keys)process.env[key]=scratch.root;
  // Keep Chromium diagnostics with the owned profile, not beside a shared
  // headless_shell.exe. Do not enable extra logging for ordinary runs.
  const env=bootFixtureChildEnvironment(scratch.root);
  for(const key of Object.keys(env))if(key.toUpperCase()==='CHROME_LOG_FILE')delete env[key];
  const log=path.join(scratch.root,'chromium-debug.log');
  env.CHROME_LOG_FILE=log;
  browser=await loadChromium().launch({...executablePath?{executablePath}:{channel},
   headless:true,env,args:['--log-file='+log],downloadsPath:scratch.root,tracesDir:scratch.root});
 }catch(error){
  try{await removeBrowserScratch(scratch);owner?.pending.delete(scratch);}catch(cleanup){throw new AggregateError([error,cleanup],'Browser launch and scratch cleanup failed: '+scratch.root);}
  throw error;
 }finally{
  for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}
  bootBrowserLaunching=false;
 }
 return {browser,async close(){
  // Failed close leaves the directory in place rather than deleting from a live browser.
  try{await browser.close();}catch(error){throw new Error('Browser close failed; retained scratch: '+scratch.root,{cause:error});}
  // Only a confirmed close and a complete, safe second scan permit
  // retiring an over-budget profile. Keep the breach fatal to this run.
  if(owner?.afterClose){
   const breach=owner.afterClose();
   if(breach)owner.breach??=breach;
  }else owner?.verify();
  await removeBrowserScratch(scratch);
  owner?.pending.delete(scratch);
  if(owner?.breach)throw owner.breach;
 }};
}
export function bootFixtureOutputFile(directory,name){
 const parent=displayOwnerDirectory(directory);
 if(typeof name!=='string'||!/^[a-z0-9_-][a-z0-9_.-]*$/i.test(name)||name.endsWith('.')||/^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)/i.test(name))throw Error('Fixture output name must be an ordinary single leaf');
 const file=path.join(parent,name);
 // Inspect the parent separately: the leaf is allowed to be a regular file.
 const entry=fs.lstatSync(file,{throwIfNoEntry:false});
 if(entry&&(!entry.isFile()||entry.isSymbolicLink()||entry.nlink!==1||path.relative(file,fs.realpathSync.native(file))))throw Error('Fixture refuses redirected or shared output file: '+file);
 return file;
}
const maxPublishedBytes=16*1024*1024;
function checkPublicationSize(name,content){
 const bytes=Buffer.byteLength(content);
 if(bytes>maxPublishedBytes)throw Error('FIXTURE_STORAGE_FILE_BYTES: '+name+' '+bytes+' > '+maxPublishedBytes);
}
// Use the existing final report as an exclusive reservation, not an extra lock file.
// Old partial output and interrupted runs are evidence, never resume targets.
export function reserveBootFixtureReport(directory,name,label,report,artifacts,{screenshots=false}={}){
 const out=displayOwnerDirectory(directory),file=path.join(out,name);
 const occupied=()=>Error(label+' requires fresh evidence: '+out);
 if(artifacts.some(leaf=>fs.lstatSync(path.join(out,leaf),{throwIfNoEntry:false}))||
    (screenshots&&fs.readdirSync(out).some(leaf=>/\.png$/i.test(leaf))))throw occupied();
 const ticket=JSON.stringify({...report,status:'INCOMPLETE',pass:false})+'\n';
 checkPublicationSize(name,ticket);
 try{fs.writeFileSync(file,ticket,{flag:'wx'});}
 catch(error){if(error.code!=='EEXIST')throw error;throw occupied();}
 return file;
}
export function writeBootFixtureFile(directory,name,content){
 checkPublicationSize(name,content);
 const file=bootFixtureOutputFile(directory,name),stage=path.join(path.dirname(file),'.boot-write-'+randomUUID());
 const fd=fs.openSync(stage,'wx');
 let published=false;
 try{
  try{fs.writeFileSync(fd,content);}finally{fs.closeSync(fd);}
  bootFixtureOutputFile(directory,name);
  // Replace the directory entry, not the object an existing alias points to.
  fs.renameSync(stage,file);published=true;
 }finally{if(!published)fs.unlinkSync(stage);}
 return file;
}
export async function captureBootFixturePng(page,directory,name,{animations}={}){
 if(typeof name!=='string'||!/\.png$/i.test(name))throw Error('PNG fixture evidence requires a .png leaf');
 bootFixtureOutputFile(directory,name);
 // Do not hand Playwright a writable path. Recheck the path in the atomic
 // publisher after the asynchronous capture, including shared-file refusal.
 const bytes=await page.screenshot({type:'png',...(animations===undefined?{}:{animations})});
 return writeBootFixtureFile(directory,name,bytes);
}
const compiledRuntimes=new Map();let runtimeInstance=0;
function runtimeIdentity(file){
 const entry=fs.lstatSync(file,{bigint:true});
 if(!entry.isFile()||entry.nlink!==1n)throw Error('Shared or redirected boot runtime');
 return [entry.dev,entry.ino,entry.birthtimeNs,entry.size,entry.mtimeNs,entry.ctimeNs].join(':');
}
// Without a sourceURL, each stack frame embeds the complete base64 bundle.
let reusableLoader;
export function importBootMemoryModule(name,contents,reusable=false){
 if(!/^[a-z0-9-]+$/.test(name))throw Error('Invalid boot memory module name');
 const sha=createHash('sha256').update(contents).digest('hex');
 const label=Buffer.from('\n//# sourceURL=ymcc-fixture://'+name+'/'+sha+'.mjs\n');
 // The startup suite creates hundreds of independent owners. A distinct
 // base64 URL per import pins the entire bundle in the ESM cache key.
 // Keep the same bytes and fresh ESM evaluation, with a short one-use URL.
 if(name==='boot-runtime'&&typeof nodeModule.registerHooks==='function'){
  const url='ymcc-fixture://'+name+'/'+sha+'.mjs?instance='+randomUUID();
  const source=Buffer.concat([contents,label]).toString('utf8');
  const hook=nodeModule.registerHooks({
   resolve(specifier,context,next){
    return specifier===url?{url,shortCircuit:true}:next(specifier,context);
   },
   load(request,context,next){
    return request===url?{format:'module',source,shortCircuit:true}:next(request,context);
   }
  });
  return import(url).finally(()=>hook.deregister());
 }
 // Workspace Node 22.14 has asynchronous loader hooks but no registerHooks.
 // Register one closed-over source for the repeated, fingerprinted runtime.
 // Other bundles must not reuse the first source or add a chain of loaders.
 if(reusable&&name==='boot-runtime'&&typeof nodeModule.register==='function'){
  if(!reusableLoader){
   const prefix='ymcc-fixture://boot-runtime/'+sha+'/'+randomUUID()+'?instance=';
   const loader=`
    let prefix,source;
    export function initialize(data){({prefix,source}=data);}
    export function resolve(id,ctx,next){
     return id.startsWith(prefix)?{url:id,shortCircuit:true}:next(id,ctx);
    }
    export function load(url,ctx,next){
     return url.startsWith(prefix)?{format:'module',source,shortCircuit:true}:next(url,ctx);
    }`;
   nodeModule.register('data:text/javascript;base64,'+Buffer.from(loader).toString('base64'),
     {data:{prefix,source:Buffer.concat([contents,label]).toString('utf8')}});
   reusableLoader={prefix,sha};
  }
  if(reusableLoader.sha===sha)return import(reusableLoader.prefix+(++runtimeInstance));
 }
 const encoded=Buffer.concat([contents,label]).toString('base64');
 return import('data:text/javascript;base64,'+encoded+'#instance='+(++runtimeInstance));
}
export async function runtimeBundle(out,options={}){
 if((options.bootModesSource||options.bootModeModelSource||options.settingsSources)&&options.reuseCompiled)throw Error('Original source substitution cannot reuse another compiled runtime');
 if(options.inMemory&&options.diskSettingsPort)throw Error('In-memory runtime cannot use disk settings');
 if(options.disposable&&(!options.reuseCompiled||options.inMemory||options.diskSettingsPort||options.actualDisplayPlatform))throw Error('Only the ordinary disk runtime may be disposable');
 const file=options.inMemory?null:bootFixtureOutputFile(out,'boot-runtime.mjs');
 const key=options.reuseCompiled?JSON.stringify([file??(out===undefined&&options.inMemory?null:fixtureOutputDirectory(out)),!!options.inMemory,options.diskSettingsPort??null,!!options.actualDisplayPlatform]):'';
 const cached=key&&compiledRuntimes.get(key);
 if(cached){
  for(const [input,sha] of Object.entries(cached.sourceHashes))if(hash(path.resolve(repo,input))!==sha)throw Error('Runtime source changed during isolated file round '+input);
  if(file&&hash(file)!==cached.bundleHash)throw Error('Compiled runtime changed during isolated file round');
  // Only compilation is reused. Every scene gets a fresh ESM instance and
  // fresh memory owners; disk state and all assertions still execute.
  const instance=file?await import(pathToFileURL(file).href+'?instance='+(++runtimeInstance))
   :await importBootMemoryModule('boot-runtime',cached.bytes,true);
  return {...instance,inputs:[...cached.inputs],mockedModules:[...cached.mockedModules],
   sourceOverride:null,modelSourceOverride:null,settingsSourceOverrides:[]};
 }
 const ports=path.join(fixture,'runtimePorts.ts');
 const sourceOverride=options.bootModesSource?{path:path.resolve(options.bootModesSource),sha256:hash(path.resolve(options.bootModesSource)),
  role:'Explicit original source body at the production module path; existing native memory aliases preserved'}:null;
 const modelSourceOverride=options.bootModeModelSource?{path:path.resolve(options.bootModeModelSource),sha256:hash(path.resolve(options.bootModeModelSource)),
  role:'Explicit original model body at the production module path; current dependencies and original assertions preserved'}:null;
 const settingsSourceOverrides=Object.entries(options.settingsSources??{}).map(([name,file])=>{if(!['settingsRepository','bootModeGlobalPreferences'].includes(name))throw Error('Unknown settings source substitution');const source=path.resolve(file);return {name,path:source,sha256:hash(source)};});
 const native=new Set(['settingsRepository','performanceSchedule','monitorOutput','screenTouchpads','gameproc','batteryCharge','steamUi','steamAppearance','uiSettings','theme','trayResident','api','fanFeature','fanHost','sleepRecovery','gamePolicyTarget','gamedetect','quickapp','yeman','ipc','bootModePlatform','deckySidebar']);
 if(options.diskSettingsPort)native.delete('settingsRepository');
 if(options.actualDisplayPlatform)native.delete('bootModePlatform');
 // Match the actual H5's production Vue runtime. Bundling Vue's Node entry
 // duplicates both builds and the unused template compiler in every fresh
 // scene; isolation needs fresh product state, not a fresh Babel parser.
 const result=await require('esbuild').build({stdin:{contents:`export { radioRequest } from './src/bridge/gameMenuTools.ts';export * as inputReceipts from './src/bridge/inputApplicationReceipt.ts';export * as model from './src/bridge/bootModeModel.ts'; export * as boot from './src/bridge/bootModes.ts';export * as desktopStartup from './src/bridge/desktopModeStartup.ts';export * as gameBarStartup from './src/bridge/gameBarControllerStartup.ts';export * as ports from './tools/boot_modes_fixture/runtimePorts.ts';export * as shortcuts from './src/bridge/controllerShortcutRules.ts';${options.actualDisplayPlatform?"export * as platform from './src/bridge/bootModePlatform.ts';export {display as realDisplay} from './src/bridge/api.ts';":''}${options.diskSettingsPort?"export * as repository from './src/bridge/settingsRepository.ts';":''}`,resolveDir:repo,sourcefile:'boot-runtime-entry.ts',loader:'ts'},absWorkingDir:repo,bundle:true,platform:'node',format:'esm',write:false,metafile:true,alias:{'@':path.join(repo,'src'),'vue':require.resolve('vue/dist/vue.runtime.esm-bundler.js')},define:{'process.env.NODE_ENV':'"production"','__VUE_OPTIONS_API__':'true','__VUE_PROD_DEVTOOLS__':'false','__VUE_PROD_HYDRATION_MISMATCH_DETAILS__':'false'},plugins:[{name:'boot-memory-native-boundary',setup(build){if(sourceOverride)build.onLoad({filter:/bootModes\.ts$/},args=>({contents:fs.readFileSync(sourceOverride.path,'utf8'),loader:'ts',resolveDir:path.dirname(args.path)}));if(modelSourceOverride)build.onLoad({filter:/bootModeModel\.ts$/},args=>({contents:fs.readFileSync(modelSourceOverride.path,'utf8'),loader:'ts',resolveDir:path.dirname(args.path)}));for(const source of settingsSourceOverrides)build.onLoad({filter:new RegExp('[/\\\\]'+source.name+'\\.ts$')},args=>({contents:fs.readFileSync(source.path,'utf8'),loader:'ts',resolveDir:path.dirname(args.path)}));build.onResolve({filter:/.*/},args=>{const name=args.path.split('/').at(-1).replace(/\.ts$/,'');if(options.actualDisplayPlatform&&name==='powerLifecycleState'&&args.importer.replaceAll('\\','/').endsWith('/src/bridge/api.ts'))return {path:ports};if(options.actualDisplayPlatform&&args.path==='./src/bridge/api.ts')return {path:path.join(repo,'src/bridge/api.ts')};if(options.diskSettingsPort&&name==='api'&&args.importer.replaceAll('\\','/').endsWith('/src/bridge/settingsRepository.ts'))return {path:options.diskSettingsPort};if(native.has(name)&&(args.path.startsWith('./')||args.path.startsWith('@/bridge/')))return {path:ports};});}}]});
 let releaseRuntime;
 if(options.disposable){
  const bytes=result.outputFiles[0].contents;
  checkPublicationSize('boot-runtime.mjs',bytes);
  const owned=bootFixtureOutputFile(fixtureOutputDirectory(out),'boot-runtime.mjs');
  const fd=fs.openSync(owned,'wx');
  let created;
  try{
   fs.writeFileSync(fd,bytes);
   created=fs.fstatSync(fd,{bigint:true});
  }finally{fs.closeSync(fd);}
  const actual=fs.lstatSync(owned,{bigint:true});
  if(created.ino!==actual.ino||created.birthtimeNs!==actual.birthtimeNs)throw Error('Boot runtime replaced during publication');
  const identity=runtimeIdentity(owned),sha=createHash('sha256').update(bytes).digest('hex');
  if(hash(owned)!==sha)throw Error('Boot runtime publication changed');
  releaseRuntime=()=>{
   const current=bootFixtureOutputFile(fixtureOutputDirectory(out),'boot-runtime.mjs');
   if(current!==owned||runtimeIdentity(current)!==identity||hash(current)!==sha||runtimeIdentity(current)!==identity){
    throw Error('Refusing to remove replaced boot runtime');
   }
   fs.unlinkSync(current);
   compiledRuntimes.delete(key);
  };
 }else if(file)writeBootFixtureFile(out,'boot-runtime.mjs',result.outputFiles[0].text);
 const inputs=[...new Set([...evidenceInputs(result.metafile),'package.json',...(sourceOverride?[path.relative(repo,sourceOverride.path)]:[]),...(modelSourceOverride?[path.relative(repo,modelSourceOverride.path)]:[]),...settingsSourceOverrides.map(source=>path.relative(repo,source.path))])].sort(),mockedModules=[...native].sort();
 if(key){
  const sources=Object.keys(result.metafile.inputs).filter(input=>!input.startsWith('boot-')&&!input.startsWith('<'));
  compiledRuntimes.set(key,{sourceHashes:fingerprints([...sources,'package.json','tools/boot_modes_fixture/harness.mjs']),
   ...(file?{bundleHash:hash(file)}:{bytes:Buffer.from(result.outputFiles[0].contents)}),
   inputs:[...inputs],mockedModules:[...mockedModules]});
 }
 const instance=file?await import(pathToFileURL(file).href+'?instance='+(++runtimeInstance))
  :await importBootMemoryModule('boot-runtime',result.outputFiles[0].contents);
 return {...instance,inputs,mockedModules,sourceOverride,modelSourceOverride,settingsSourceOverrides,...(releaseRuntime?{releaseRuntime}:{})};
}


// Explicit high loopback ports avoid browser-blocked service ports when Windows
// has a customized ephemeral range. At most 32 binds, with no protection bypass.
export async function listenBootFixture(server){
 for(let attempt=0;attempt<32;attempt++){
  try{await new Promise((resolve,reject)=>{const failed=error=>{server.removeListener('listening',ready);reject(error);};const ready=()=>{server.removeListener('error',failed);resolve();};server.once('error',failed);server.once('listening',ready);server.listen(randomInt(49152,65536),'127.0.0.1');});return;}
  catch(error){if(!['EADDRINUSE','EACCES'].includes(error.code))throw error;}
 }
 throw Error('No available isolated high loopback port');
}
