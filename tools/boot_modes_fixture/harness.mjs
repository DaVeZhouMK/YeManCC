import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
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
export function outputDirectory(args){
 const index=args.indexOf('--out-dir'),dir=index>=0?args[index+1]:args[0];
 if(!dir||dir.startsWith('--')||index!==args.lastIndexOf('--out-dir'))throw Error('An evidence directory is required: --out-dir <directory>');
 const out=displayOwnerDirectory(dir);
 fs.mkdirSync(out,{recursive:true});
 return out;
}
// Only this run owns the returned leaf. Evidence and provider-owned roots are never removed here.
export function createBootFileScratch(){return createBootScratch('boot-file-ui-');}
export function createBootStartupScratch(){return createBootScratch('boot-native-startup-');}
function createBootScratch(prefix){
 const parent=displayOwnerDirectory('G:/YeManCC-Work/Temp');
 const root=fs.mkdtempSync(path.join(parent,prefix));
 const created=fs.lstatSync(root,{bigint:true});
 function inspect(dir){
  for(const name of fs.readdirSync(dir)){
   const file=path.join(dir,name),entry=fs.lstatSync(file);
   if(entry.isSymbolicLink()||(!entry.isDirectory()&&(!entry.isFile()||entry.nlink!==1))||path.relative(file,fs.realpathSync.native(file)))throw Error('Unexpected boot file scratch entry: '+file);
   if(entry.isDirectory())inspect(file);
  }
 }
 return {root,remove(){
  const resolved=displayOwnerDirectory(root),current=fs.lstatSync(resolved,{bigint:true});
  if(path.relative(parent,path.dirname(resolved))||current.dev!==created.dev||current.ino!==created.ino||current.birthtimeNs!==created.birthtimeNs)throw Error('Refusing to remove replaced boot file scratch: '+root);
  inspect(resolved);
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
 return {...env,TEMP:temp,TMP:temp,TMPDIR:temp,ESBUILD_TEMP_DIR:temp,NODE_DISABLE_COMPILE_CACHE:'1'};
}
let bootBrowserLaunching=false;
export async function launchBootBrowser(loadChromium,{executablePath}={}){
 if(bootBrowserLaunching)throw Error('Concurrent boot browser launch would share temp state');
 if(process.env.SELENIUM_REMOTE_URL)throw Error('Boot browser fixture requires a local browser');
 const scratch=createBootScratch('boot-browser-');
 const keys=['TEMP','TMP','TMPDIR'];
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 let browser;
 bootBrowserLaunching=true;
 try{
  // Playwright allocates its profile from the driver process temp; env below covers the child.
  for(const key of keys)process.env[key]=scratch.root;
  browser=await loadChromium().launch({...executablePath?{executablePath}:{channel:'msedge'},headless:true,env:bootFixtureChildEnvironment(scratch.root),downloadsPath:scratch.root,tracesDir:scratch.root});
 }catch(error){
  try{scratch.remove();}catch(cleanup){throw new AggregateError([error,cleanup],'Browser launch and scratch cleanup failed: '+scratch.root);}
  throw error;
 }finally{
  for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];}
  bootBrowserLaunching=false;
 }
 return {browser,async close(){
  // Failed close leaves the directory in place rather than deleting from a live browser.
  try{await browser.close();}catch(error){throw new Error('Browser close failed; retained scratch: '+scratch.root,{cause:error});}
  scratch.remove();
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
// Use the existing final report as an exclusive reservation, not an extra lock file.
// Old partial output and interrupted runs are evidence, never resume targets.
export function reserveBootFixtureReport(directory,name,label,report,artifacts,{screenshots=false}={}){
 const out=displayOwnerDirectory(directory),file=path.join(out,name);
 const occupied=()=>Error(label+' requires fresh evidence: '+out);
 if(artifacts.some(leaf=>fs.lstatSync(path.join(out,leaf),{throwIfNoEntry:false}))||
    (screenshots&&fs.readdirSync(out).some(leaf=>/\.png$/i.test(leaf))))throw occupied();
 try{fs.writeFileSync(file,JSON.stringify({...report,status:'INCOMPLETE',pass:false})+'\n',{flag:'wx'});}
 catch(error){if(error.code!=='EEXIST')throw error;throw occupied();}
 return file;
}
export function writeBootFixtureFile(directory,name,content){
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
export async function runtimeBundle(out,options={}){
 if((options.bootModesSource||options.bootModeModelSource||options.settingsSources)&&options.reuseCompiled)throw Error('Original source substitution cannot reuse another compiled runtime');
 if(options.inMemory&&(options.diskSettingsPort||options.reuseCompiled))throw Error('In-memory runtime cannot use the disk settings or compiled reuse ports');
 const file=options.inMemory?null:bootFixtureOutputFile(out,'boot-runtime.mjs'),key=options.reuseCompiled&&options.diskSettingsPort?file+'|'+options.diskSettingsPort:'';
 const cached=key&&compiledRuntimes.get(key);
 if(cached){
  for(const [input,sha] of Object.entries(cached.sourceHashes))if(hash(path.resolve(repo,input))!==sha)throw Error('Runtime source changed during isolated file round '+input);
  if(hash(file)!==cached.bundleHash)throw Error('Compiled runtime changed during isolated file round');
  // Only compilation is reused. Every scene gets a fresh ESM instance and
  // fresh memory owners; disk state and all assertions still execute.
  return {...await import(pathToFileURL(file).href+'?instance='+(++runtimeInstance)),inputs:cached.inputs,mockedModules:cached.mockedModules};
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
 const result=await require('esbuild').build({stdin:{contents:`export * as inputReceipts from './src/bridge/inputApplicationReceipt.ts';export * as model from './src/bridge/bootModeModel.ts'; export * as boot from './src/bridge/bootModes.ts';export * as desktopStartup from './src/bridge/desktopModeStartup.ts';export * as gameBarStartup from './src/bridge/gameBarControllerStartup.ts';export * as ports from './tools/boot_modes_fixture/runtimePorts.ts';export * as shortcuts from './src/bridge/controllerShortcutRules.ts';${options.actualDisplayPlatform?"export * as platform from './src/bridge/bootModePlatform.ts';export {display as realDisplay} from './src/bridge/api.ts';":''}${options.diskSettingsPort?"export * as repository from './src/bridge/settingsRepository.ts';":''}`,resolveDir:repo,sourcefile:'boot-runtime-entry.ts',loader:'ts'},absWorkingDir:repo,bundle:true,platform:'node',format:'esm',write:false,metafile:true,alias:{'@':path.join(repo,'src'),'vue':require.resolve('vue/dist/vue.runtime.esm-bundler.js')},define:{'process.env.NODE_ENV':'"production"','__VUE_OPTIONS_API__':'true','__VUE_PROD_DEVTOOLS__':'false','__VUE_PROD_HYDRATION_MISMATCH_DETAILS__':'false'},plugins:[{name:'boot-memory-native-boundary',setup(build){if(sourceOverride)build.onLoad({filter:/bootModes\.ts$/},args=>({contents:fs.readFileSync(sourceOverride.path,'utf8'),loader:'ts',resolveDir:path.dirname(args.path)}));if(modelSourceOverride)build.onLoad({filter:/bootModeModel\.ts$/},args=>({contents:fs.readFileSync(modelSourceOverride.path,'utf8'),loader:'ts',resolveDir:path.dirname(args.path)}));for(const source of settingsSourceOverrides)build.onLoad({filter:new RegExp('[/\\\\]'+source.name+'\\.ts$')},args=>({contents:fs.readFileSync(source.path,'utf8'),loader:'ts',resolveDir:path.dirname(args.path)}));build.onResolve({filter:/.*/},args=>{const name=args.path.split('/').at(-1).replace(/\.ts$/,'');if(options.actualDisplayPlatform&&name==='powerLifecycleState'&&args.importer.replaceAll('\\','/').endsWith('/src/bridge/api.ts'))return {path:ports};if(options.actualDisplayPlatform&&args.path==='./src/bridge/api.ts')return {path:path.join(repo,'src/bridge/api.ts')};if(options.diskSettingsPort&&name==='api'&&args.importer.replaceAll('\\','/').endsWith('/src/bridge/settingsRepository.ts'))return {path:options.diskSettingsPort};if(native.has(name)&&(args.path.startsWith('./')||args.path.startsWith('@/bridge/')))return {path:ports};});}}]});
 if(file)writeBootFixtureFile(out,'boot-runtime.mjs',result.outputFiles[0].text);
 const inputs=[...new Set([...evidenceInputs(result.metafile),'package.json',...(sourceOverride?[path.relative(repo,sourceOverride.path)]:[]),...(modelSourceOverride?[path.relative(repo,modelSourceOverride.path)]:[]),...settingsSourceOverrides.map(source=>path.relative(repo,source.path))])].sort(),mockedModules=[...native].sort();
 if(key)compiledRuntimes.set(key,{sourceHashes:fingerprints(Object.keys(result.metafile.inputs).filter(input=>!input.startsWith('boot-')&&!input.startsWith('<'))),bundleHash:hash(file),inputs,mockedModules});
 const url=file?pathToFileURL(file).href+'?instance=':'data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64')+'#instance=';
 return {...await import(url+(++runtimeInstance)),inputs,mockedModules,sourceOverride,modelSourceOverride,settingsSourceOverrides};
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
