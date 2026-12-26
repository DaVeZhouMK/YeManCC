// Consumer contract and release gate tests. No Loader, Steam or installation is executed.
// Upgrade this test when public CONSUMER APIs change, never by restoring binary patches.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import vm from 'node:vm';import zlib from 'node:zlib';import {createRequire} from 'node:module';
import {ROOT,loadLock,verifyLocal,verifyExecutable,verifyLatest,validateLock,releaseAsset,identityHeader,compareVersions,sha256} from './decky-loader-contract.mjs';
import {deckyApiPlugins} from './decky_sidebar_decky_api_build.mjs';import {monitorHudVuePlugin} from './monitor_hud_vue_build.mjs';
import {verifyPublicationWorkflow} from './decky-loader-workflow-check.mjs';
const artifactRoot=process.argv[2]??process.env.YMCC_DECKY_ARTIFACT_ROOT;
let receiptPath;
if(artifactRoot!==undefined){
 assert(artifactRoot.trim(),'Decky Loader artifact root must not be blank');
 receiptPath=path.resolve(artifactRoot,'OFFICIAL-LOADER-CONSUMER.json');
 assert(!fs.lstatSync(receiptPath,{throwIfNoEntry:false}),'Decky Loader receipt already exists');
}
const rows=[],check=async(name,fn)=>{try{await fn();rows.push({name,passed:true});}catch(e){rows.push({name,passed:false,error:e.stack});}};
const lock=loadLock(),bytes=fs.readFileSync(path.join(ROOT,'PowerControl/decky',lock.installedName)),clone=()=>structuredClone(lock);
const release={tag_name:lock.version,draft:false,prerelease:false,published_at:lock.publishedAt,html_url:`https://github.com/${lock.repository}/releases/tag/${lock.version}`,assets:[{...lock.asset,digest:'sha256:'+lock.asset.sha256,browser_download_url:lock.asset.url,url:lock.asset.apiUrl}]};
await check('real bundled Loader exactly matches unmodified official identity',()=>{assert.equal(verifyLocal().modified,false);assert.equal(sha256(bytes),lock.asset.sha256);});
await check('real bundled Loader is x64 GUI PE without a console',()=>{const r=verifyExecutable(bytes,lock);assert(r.windowsX64);assert.equal(r.console,false);});
await check('generated native header is derived solely from official lock',()=>assert.equal(fs.readFileSync(path.join(ROOT,'native/decky_loader_identity.h'),'utf8'),identityHeader(lock)));
await check('current official release and commit pass publish policy',()=>assert(verifyLatest(lock,release,{sha:lock.sourceCommit}).passed));
for(const [name,mutate] of [
 ['fork repository',l=>l.repository='other/fork'],['patched artifact label',l=>l.byteIdentical=false],['old patch contract',l=>l.loaderPatches=1],['custom updater binary',l=>l.windowsUpdate='new-updater-exe'],['unrecognized schema',l=>l.schemaVersion=2],['wrong local executable name',l=>l.installedName='other.exe'],['missing source commit',l=>delete l.sourceCommit],['foreign license source',l=>l.license.url='https://evil.test/LICENSE'],['wrong platform asset',l=>l.asset.name='PluginLoader'],['foreign asset API',l=>l.asset.apiUrl='https://evil.test/asset'],['foreign download host',l=>l.asset.url='https://evil.test/asset'],['missing official digest',l=>delete l.asset.sha256],['oversized artifact',l=>l.asset.size=101*1024*1024]
])await check(name+' is rejected',()=>{const l=clone();mutate(l);assert.throws(()=>validateLock(l));});
for(const [name,mutate] of [['draft',r=>r.draft=true],['prerelease',r=>r.prerelease=true],['missing Windows package',r=>r.assets=[]],['duplicate Windows package',r=>r.assets.push(r.assets[0])],['missing official digest',r=>delete r.assets[0].digest],['foreign release origin',r=>r.html_url='https://evil.test/releases']])await check('official metadata '+name+' blocks admission',()=>{const r=structuredClone(release);mutate(r);assert.throws(()=>releaseAsset(r));});
await check('newer stable blocks publishing the old bundled Loader',()=>{const r=structuredClone(release);r.tag_name='v99.0.0';r.html_url=`https://github.com/${lock.repository}/releases/tag/v99.0.0`;r.assets[0].browser_download_url=`https://github.com/${lock.repository}/releases/download/v99.0.0/${lock.asset.name}`;assert.throws(()=>verifyLatest(lock,r,{sha:lock.sourceCommit}),/UPGRADE_REQUIRED/);});
await check('reuploaded same-version asset blocks publication',()=>{const r=structuredClone(release);r.assets[0].digest='sha256:'+'f'.repeat(64);assert.throws(()=>verifyLatest(lock,r,{sha:lock.sourceCommit}),/UPSTREAM_ASSET_REPLACED/);});
await check('moved upstream source tag blocks publication',()=>assert.throws(()=>verifyLatest(lock,release,{sha:'f'.repeat(40)}),/UPSTREAM_TAG_CHANGED/));
await check('partial download never passes verification',()=>assert.throws(()=>verifyExecutable(bytes.subarray(0,bytes.length-1),lock),/ASSET_BYTES_CHANGED/));
await check('same-size altered EXE never passes verification',()=>{const b=Buffer.from(bytes);b[100]^=1;assert.throws(()=>verifyExecutable(b,lock),/ASSET_BYTES_CHANGED/);});
await check('hash-consistent non-PE cannot pass platform admission',()=>{const b=Buffer.alloc(bytes.length),l=clone();l.asset.sha256=sha256(b);assert.throws(()=>verifyExecutable(b,l),/NOT_WINDOWS_PE/);});
await check('hash-consistent wrong architecture is rejected',()=>{const b=Buffer.from(bytes),l=clone();b.writeUInt16LE(0xaa64,b.readUInt32LE(60)+4);l.asset.sha256=sha256(b);assert.throws(()=>verifyExecutable(b,l),/WINDOWS_X64_REQUIRED/);});
await check('hash-consistent console build is rejected',()=>{const b=Buffer.from(bytes),l=clone();b.writeUInt16LE(3,b.readUInt32LE(60)+24+68);l.asset.sha256=sha256(b);assert.throws(()=>verifyExecutable(b,l),/NOCONSOLE_SUBSYSTEM_REQUIRED/);});
await check('strict stable version comparison is numeric',()=>{assert.equal(compareVersions('v3.10.0','v3.9.0'),1);assert.equal(compareVersions('v3.3.0','v3.3.0'),0);assert.throws(()=>compareVersions('v3.3.0-pre1','v3.3.0'));});
// Read the official executable's CArchive, rather than substituting an invented frontend.
const magic=Buffer.from([77,69,73,12,11,10,11,14]),cookie=bytes.lastIndexOf(magic);assert(cookie>0&&cookie+88===bytes.length);
const archiveStart=bytes.length-bytes.readUInt32BE(cookie+8),tableStart=archiveStart+bytes.readUInt32BE(cookie+12),tableEnd=tableStart+bytes.readUInt32BE(cookie+16),entries=[];
for(let pos=tableStart;pos<tableEnd;){const n=bytes.readUInt32BE(pos);assert(n>=19&&pos+n<=tableEnd);entries.push({name:bytes.subarray(pos+18,pos+n).toString('utf8').replace(/\0+$/,''),offset:bytes.readUInt32BE(pos+4),size:bytes.readUInt32BE(pos+8),compressed:!!bytes[pos+16]});pos+=n;}
// Same UTF-16 budget as the native consumer; an upstream filename increase
// needs review before shipping, not a patched public Loader or OS policy change.
await check('actual official onefile paths fit the owned extraction budget',()=>{
 const tempSource=fs.readFileSync(path.join(ROOT,'native/decky_sidebar_temp.h'),'utf8');
 const max=Number(tempSource.match(/maxRunPathUnits=(\d+)/)?.[1]);
 const reserve=Number(tempSource.match(/extractionReserveUnits=(\d+)/)?.[1]);
 assert.equal(max,190);assert.equal(reserve,68);assert(max+reserve<260);
 assert(entries.every(e=>!path.win32.isAbsolute(e.name)&&!e.name.split(/[\\/]/).includes('..')));
 assert(Math.max(...entries.map(e=>e.name.length))+12<=reserve,'Review increased official onefile extraction paths');
});
const unpack=e=>{const b=bytes.subarray(archiveStart+e.offset,archiveStart+e.offset+e.size);return e.compressed?zlib.inflateSync(b):b;};
const bootEntry=entries.find(e=>e.name.replaceAll('\\','/')==='decky_loader/static/index.js');assert(bootEntry);
const boot=unpack(bootEntry).toString('utf8');
await check('actual official packaged frontend retains the reviewed fatal boundary and lifecycle contract',()=>{
 const sources=entries.filter(e=>e.name.replaceAll('\\','/').startsWith('decky_loader/static/')&&e.name.endsWith('.js')).map(e=>unpack(e).toString('utf8'));
 const core=sources.find(s=>s.includes('deckyErrorBoundary'));assert(core,'Review upstream fatal boundary before enabling automatic close');
 for(const field of ['likely-occured-msg','Error Reference:','Decky Version:','Component Stack:','className: classes.panelHeader, children: "Trace"','the Decky frontend'])assert(core.includes(field),'Review changed upstream error DOM: '+field);
 for(const method of ['dismountAll() {','deinit() {'])assert(sources.some(s=>s.includes(method)),'Review changed upstream lifecycle: '+method);
});
await check('official packaged version metadata matches lock',()=>assert(entries.some(e=>e.name.replaceAll('\\','/').startsWith('decky_loader-'+lock.version.slice(1)+'.dist-info/'))));
await check('official package retains upstream boot without YMCC fork policies',()=>{assert(!boot.includes('__YMCC_DECKY_INJECTION_POLICY__'));assert(!boot.includes('__YMCC_DECKY_BOOT_PROMISE__'));assert(boot.includes('127.0.0.1:1337/auth/token'));});
for(const mode of ['BeforeLogin','StageOne'])await check('real official boot consumes Steam init '+mode+' and public globals',async()=>{
 // Run the shipped v4 entry without Steam's legacy Webpack globals. Stub
 // only the imported modules and transport, not index.js or its resolver.
 const calls=[],host={App:{[mode==='BeforeLogin'?'BFinishedInitBeforeLogin':'BFinishedInitStageOne']:()=>true}};
 const react={Component(){},PureComponent(){},useLayoutEffect(){}},dom={createPortal(){},createRoot(){}},jsx={jsx(){},jsxs(){}};
 const scope={},probe={},ui={};
 class Router{
  async connect(){calls.push('connect');}
  callable(method){
   assert.equal(method,'instrumentation/resolve_scope');
   return async id=>{
    const {scopedObjects,scopes}=host._deckyModuleResolverInternals;
    assert.equal(scopedObjects.get(id),probe);
    scopes.set(id,scope);
   };
  }
 }
 const modules={
  async initModules(resolve){assert.equal(await resolve(probe,'fixture'),scope);},
  findModule(match){return [react,dom,jsx].find(match);}
 };
 const imports=new Map([
  ['./chunk-DJlyoGBC.js',{WSRouter:Router}],['./chunk-LT4clTk1.js',{r:modules}],
  ['./chunk-oGKd7sVH.js',ui],['./chunk-DEnZkdRW.js',{Z:{}}]
 ]);
 const fakeImport=async url=>{
  assert(imports.has(url)&&entries.some(e=>e.name.replaceAll('\\','/')==='decky_loader/static/'+url.slice(2)),'review v4 boot import '+url);
  calls.push(url);return imports.get(url);
 };
 const context=vm.createContext({window:host,console:{debug(){},time(){},timeEnd(){}},setTimeout:()=>{throw Error('unexpected startup timer');},fetch:async url=>{calls.push(url);return{text:async()=> 'inert-auth'};},__import:fakeImport});
 for(const key of ['DeckyBackend','deckyAuthToken'])Object.defineProperty(context,key,{get:()=>host[key],set:v=>{host[key]=v;},configurable:true});
 const promise=vm.runInContext(boot.replaceAll('import(','__import('),context,{timeout:1000});await promise;assert(calls.includes('connect'));assert.equal(host.deckyAuthToken,'inert-auth');assert(host.DeckyBackend instanceof Router);
 assert.deepEqual(calls,['http://127.0.0.1:1337/auth/token','./chunk-DJlyoGBC.js','connect',...Array.from(imports.keys()).slice(1)]);
 assert.equal(host.DFLModules,modules);assert.equal(host.DFL,ui);
 assert.equal(host.SP_REACT,react);assert.equal(host.SP_REACTDOM,dom);assert.equal(host.SP_JSX,jsx);
 assert.equal(host._deckyModuleResolverInternals.scopes.size,0);
 assert.equal(host._deckyModuleResolverInternals.scopedObjects.size,0);
});
const require=createRequire(path.join(ROOT,'package.json')),{build}=require('esbuild');
const result=await build({absWorkingDir:ROOT,entryPoints:['decky-plugin/src/index.tsx'],bundle:true,minify:true,write:false,metafile:true,platform:'browser',format:'esm',target:'es2020',jsxFactory:'SP_REACT.createElement',jsxFragment:'SP_REACT.Fragment',define:{__YMCC_DECKY_PANEL_STYLE__:JSON.stringify('grouped'),__YMCC_HUD_PROBE_BUILD__:'false',__YMCC_DECKY_BUILD_ID__:JSON.stringify('0'.repeat(64))},plugins:[...deckyApiPlugins(),monitorHudVuePlugin(ROOT)]});
const inputs=Object.keys(result.metafile.inputs),bundle=Buffer.from(result.outputFiles[0].contents).toString('utf8');
await check('actual consumer build does not replace the official store',()=>{for(const file of ['deckyStore.tsx','deckyStoreRuntime.ts','deckyLegacyStore.ts'])assert(!inputs.some(p=>p.endsWith('/'+file)),file);assert(!bundle.includes('__YMCC_DECKY_STORE__'));});
await check('actual consumer retains YMCC controls and update bridge',()=>{assert(inputs.some(p=>p.endsWith('mirrorClient.ts')));assert(inputs.some(p=>p.endsWith('deckyUpdaterClient.ts')));assert(!bundle.includes('updater/do_update'));assert(!bundle.includes('updater/check_for_updates'));assert(!bundle.includes('Decky 自身更新'));assert(bundle.replace(/\\u([0-9a-f]{4})/gi,(_,h)=>String.fromCharCode(parseInt(h,16))).includes('Decky 随 YMCC 一起更新'));});
await check('consumer updater no longer overrides upstream capability state',()=>{const s=fs.readFileSync(path.join(ROOT,'decky-plugin/src/deckyLoaderUpdate.tsx'),'utf8').split('export function installLoaderUpdateRow')[1];assert(!s.includes('setVersionInfo'));assert(!s.includes('updatable:false'));assert(s.includes('supportsOfficialUpdaterConsumer('));});
await check('native runtime owns safety without modifying upstream boot',()=>{const s=fs.readFileSync(path.join(ROOT,'native/decky_sidebar_runtime.h'),'utf8');assert(s.includes('LoaderCrashBudget'));assert(s.includes('CREATE_NO_WINDOW')||fs.readFileSync(path.join(ROOT,'native/decky_sidebar_launch.h'),'utf8').includes('CREATE_NO_WINDOW'));});
const workflows=path.join(ROOT,'.github/workflows');
const readComposite=()=>fs.readFileSync(path.join(ROOT,'.github/actions/release-build/action.yml'),'utf8');
const checkWorkflow=(file,options)=>verifyPublicationWorkflow(fs.readFileSync(path.join(workflows,file),'utf8'),{file,readComposite,...options});
await check('GitHub publish cannot run before live official stable gate',()=>assert(checkWorkflow('release.yml',{formal:true})>0));
await check('all local release stages execute official-byte identity check',()=>{const s=fs.readFileSync(path.join(ROOT,'tools/decky_update_release_gate.ps1'),'utf8');assert(s.includes("Invoke-Required 'official-loader-identity'"));assert(s.includes('decky_loader_official_selftest'));assert(s.indexOf("Invoke-Required 'official-loader-identity'")<s.indexOf("if($Stage -eq 'Build'){"));});
await check('upgrade source describes its public commands and forbids binary forks',()=>{const s=fs.readFileSync(path.join(ROOT,'tools/decky-loader-upgrade.ps1'),'utf8');for(const word of ['.SYNOPSIS','.EXAMPLE','Prepare','Apply','ReleaseGate','does not patch/fork','No new runtime EXE'])assert(s.includes(word));assert(!s.includes('patch-decky-loader.py'));});
await check('every GitHub application publication workflow requires the official gate',()=>{
 for(const file of fs.readdirSync(workflows).filter(name=>/\.ya?ml$/.test(name)&&name!=='release.yml'))checkWorkflow(file,{expectPublication:file==='release-recovery-034.yml'});
});
await check('generated identity remains LF-stable on Windows Git checkout',()=>assert(fs.readFileSync(path.join(ROOT,'.gitattributes'),'utf8').includes('native/decky_loader_identity.h text eol=lf')));
for(const denied of [true,false])await check('actual version-bump source '+(denied?'keeps all versions unchanged on failed gate':'checks the gate before any version writes'),()=>{
 const trace=[],logs=[],source=fs.readFileSync(path.join(ROOT,'scripts/bump-version.mjs'),'utf8').replace(/^import .*;\r?$/gm,'').replaceAll('import.meta.url',JSON.stringify('file:///bump-version.mjs'));
 const context={fileURLToPath:()=>path.join(ROOT,'scripts/bump-version.mjs'),dirname:path.dirname,resolve:path.resolve,readFileSync:()=>JSON.stringify({version:'0.0.35'}),writeFileSync:file=>trace.push('write:'+path.basename(file)),execFileSync:(file,args)=>{if(args.includes('ReleaseGate')){trace.push('gate');if(denied)throw Error('inert required gate failure');}else trace.push('generate');},process:{argv:['node','bump-version.mjs','0.0.36'],platform:process.platform,execPath:process.execPath,env:{SystemRoot:'C:/Windows'},exit:code=>{throw Object.assign(new Error('fixture-exit'),{exitCode:code});}},console:{log:(...v)=>logs.push(v.join(' ')),error:(...v)=>logs.push(v.join(' '))}};
 let stopped=null;try{vm.runInNewContext(source,context,{timeout:1000});}catch(e){stopped=e;}
 if(denied){assert.equal(stopped?.exitCode,1);assert.deepEqual(trace,['gate']);assert(!logs.some(v=>v.includes('git tag')));}else{assert.equal(stopped,null);assert.deepEqual(trace,['gate','write:version.json','write:package.json','generate']);}
});
const report={status:rows.every(r=>r.passed)?'passed':'failed',cases:rows.length,results:rows,officialVersion:lock.version,officialSha256:lock.asset.sha256,archiveEntries:entries.length,consumerBytes:result.outputFiles[0].contents.length,loaderExecuted:false,steamActions:0,installations:0,newRuntimeExecutables:0};
const text=JSON.stringify(report,null,2);
if(receiptPath){
 fs.mkdirSync(path.dirname(receiptPath),{recursive:true});
 fs.writeFileSync(receiptPath,text+'\n',{flag:'wx'});
 console.log(JSON.stringify({status:report.status,cases:rows.length,failed:rows.filter(r=>!r.passed)}));
}else{
 console.log(text);
}
if(report.status!=='passed')process.exitCode=1;
