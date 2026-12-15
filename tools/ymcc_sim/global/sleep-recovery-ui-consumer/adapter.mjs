import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {displayOwnerDirectory} from '../../../boot_modes_fixture/harness.mjs';
export const MODULE='tools/ymcc_sim/global/sleep-recovery-ui-consumer';
export const SHARED='tools/ymcc_sim/global/fan-monitor-browser-consumer';
export const CASE_ID='sleep.recovery-ui-consumer';
export const REPO=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..');
export const PORTABLE_ROOT='YMCC_SLEEP_UI_TOOL_ROOT';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
export function moduleSources(){return ['adapter.mjs','run.mjs','worker.mjs','worker.ps1','observe.cjs','contract.mjs','cleanup.mjs','contract.test.mjs','spec.json','boundary.json','README.md','fixture-maintenance.json','fixtures/prior-script.mjs.txt','fixtures/prior-original.stderr.log','fixtures/prior-ui-observation.json','fixtures/prior-boundary-observation.json','fixtures/dom-result.json','fixtures/actual-panel.png','fixtures/actual-page.png'].map(name=>MODULE+'/'+name).concat('tools/boot_modes_fixture/harness.mjs');}
export function reviewedSleepUiSourceIssue(repo,spec,boundary){
 const original={path:spec.original,sha256:spec.originalSha256};
 if(boundary.original?.path!==original.path||boundary.original.sha256!==original.sha256)return 'SLEEP_UI_ORIGINAL_PIN_CONFLICT';
 const verified=new Map();
 for(const row of [original,...boundary.reviewedSources]){
  try{
   if(!verified.has(row.path))verified.set(row.path,createHash('sha256').update(fs.readFileSync(path.join(repo,row.path))).digest('hex'));
  }catch(error){if(error.code==='ENOENT')return 'SLEEP_UI_REVIEWED_SOURCE_MISSING: '+row.path;throw error;}
  if(verified.get(row.path)!==row.sha256)return 'SLEEP_UI_REVIEWED_SOURCE_CHANGED: '+row.path;
 }
 return null;
}
export function portableBrowserFiles(root){
 const rows=[];let bytes=0;
 function visit(dir){
  for(const item of fs.readdirSync(dir,{withFileTypes:true})){
   const file=path.join(dir,item.name);
   if(item.isDirectory()){displayOwnerDirectory(file);visit(file);continue;}
   const stat=fs.lstatSync(file);
   if(!stat.isFile()||stat.nlink!==1||path.relative(file,fs.realpathSync.native(file))||rows.length>=290||(bytes+=stat.size)>500*1024*1024)throw Error('SLEEP_UI_PORTABLE_BROWSER_FILE: '+file);
   rows.push({path:file,name:path.relative(root,file).replaceAll('\\','/'),sha256:sha(fs.readFileSync(file))});
  }
 }
 visit(displayOwnerDirectory(root));
 rows.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
 if(rows.length!==290||sha(rows.map(row=>row.name+' '+row.sha256).join('\n'))!=='1734a734a4656a15d44fadfe19048f5063f102216aa15e8c8889322b3c3ffa0e')throw Error('SLEEP_UI_PORTABLE_BROWSER_TREE');
 return rows.map(({name,...row})=>row);
}
function portableToolchain(repo,old,location){
 if(!path.isAbsolute(location))throw Error('SLEEP_UI_PORTABLE_ABSOLUTE_ROOT');
 const root=displayOwnerDirectory(location),bundledPackagesRoot=displayOwnerDirectory(path.join(root,'node_modules')),browserRoot=displayOwnerDirectory(path.join(root,'chrome-headless-shell-win64'));
 const browserExecutable=path.join(browserRoot,'chrome-headless-shell.exe'),powershellExecutable=path.resolve(repo,'../../../Environment/Toolchains/PowerShell/7.4.6/pwsh.exe');
 const playwrightRoot=displayOwnerDirectory(path.join(bundledPackagesRoot,'playwright')),playwrightCoreRoot=displayOwnerDirectory(path.join(bundledPackagesRoot,'playwright-core'));
 const files=old.files.flatMap(row=>{
  const file=path.normalize(row.path),same=(a,b)=>path.normalize(a).toLowerCase()===path.normalize(b).toLowerCase();
  if(same(file,old.powershellExecutable)||file.toLowerCase().startsWith(path.normalize(old.browserRoot).toLowerCase()+path.sep))return [];
  for(const [before,after] of [[old.playwrightRoot,playwrightRoot],[old.playwrightCoreRoot,playwrightCoreRoot]]){
   const prefix=path.normalize(before)+path.sep;
   if(file.toLowerCase().startsWith(prefix.toLowerCase()))return [{...row,path:path.join(after,file.slice(prefix.length))}];
  }
  return [{...row,path:file}];
 });
 files.push({path:powershellExecutable,sha256:'ea5596296a0b6f1261c84c7edee40f27879aefc63f005ed541c440b73e382503'},...portableBrowserFiles(browserRoot));
 for(const row of files){displayOwnerDirectory(path.dirname(row.path));if(!fs.lstatSync(row.path).isFile()||path.relative(row.path,fs.realpathSync.native(row.path)))throw Error('SLEEP_UI_PORTABLE_INPUT_TYPE: '+row.path);}
 return {...old,files,browserRoot,browserVersionRoot:browserRoot,browserVersion:'151.0.7922.34',browserExecutable,powershellExecutable,bundledPackagesRoot,playwrightRoot,playwrightCoreRoot,runtimeReadRoots:[path.dirname(old.nodeExecutable),old.repoPackagesRoot,bundledPackagesRoot,browserRoot]};
}
export function resolveSleepUiProfile(repo=REPO,location=process.env[PORTABLE_ROOT]){
 const old=read(path.join(repo,MODULE,'spec.json')),tool=read(path.join(repo,SHARED,'toolchain-inputs.json')),boundary=read(path.join(repo,MODULE,'boundary.json'));
 if(!location)return {spec:old,tool,boundary,portable:false};
 const candidate=old.currentCandidate;
 if(candidate?.admission!=='REVIEWED_SOURCE_ONLY')throw Error('SLEEP_UI_PORTABLE_SOURCE_CONTRACT');
 const spec={...old,...candidate,sources:[...Object.keys(candidate.sourceSha256),...old.sources.filter(file=>file.startsWith('tools/ymcc_sim/'))]};
 delete spec.currentCandidate;
 const reviewed={original:{path:candidate.original,sha256:candidate.originalSha256},reviewedSources:Object.entries(candidate.sourceSha256).map(([path,sha256])=>({path,sha256}))};
 return {spec,tool:portableToolchain(repo,tool,location),boundary:reviewed,portable:true};
}
export function getSleepRecoveryUiAdapters(repo=REPO,{location=process.env[PORTABLE_ROOT],profile}={}){
 let blockedReason;
 try{profile??=resolveSleepUiProfile(repo,location);}catch(error){if(!location)throw error;blockedReason=error.message;profile=resolveSleepUiProfile(repo,'');}
 const {spec,tool,boundary,portable}=profile;
 blockedReason??=reviewedSleepUiSourceIssue(repo,spec,boundary);
 return [{id:CASE_ID,domain:'sleep',title:'Standalone automatic sleep recovery Vue settings/status consumer and stale reply fault detection',kind:'node',path:MODULE+'/run.mjs',args:['--evidence-dir','{outDir}/sleep-ui'],timeoutMs:120000,profiles:['desktop','full'],scope:'behavioral-mock',resultFiles:['sleep-ui/result.json'],evidenceInputs:[...new Set([...moduleSources(),SHARED+'/fixture-contract.mjs',...spec.sources])],artifactInputs:tool.files.map(row=>row.path),...(portable?{cacheAcceptance:false}:{}),...(blockedReason?{blockedReason}:{}),boundary:`Unchanged original${spec.expectedCaseNames?.length??22} standalone component UI cases (current Settings does not mount recovery UI), exact native memory terminals and real Vue/TS consumers; owned headless browser/private profile/random loopback, actual page errors and natural closure. No native recovery/Steam/OS sleep/installed or physical input acceptance.`}];
}
