import fs from'node:fs';import path from'node:path';import{createRequire}from'node:module';
const project=path.resolve(import.meta.dirname,'..'), workspace=path.resolve(project,'../../..');
const mode=process.argv[2],sharedSteam=mode==='--shared-steam-inventory',admission=mode==='--current-game-admission',installationFlight=mode==='--installation-flight';
const directed=sharedSteam||admission||installationFlight;
const requestedOut=process.argv[directed?3:2],requestedBefore=process.argv[directed?4:3];
if((mode?.startsWith('--')&&!directed)||process.argv.length>(sharedSteam?6:installationFlight?4:directed?5:4))throw Error('Invalid inventory fixture arguments');
const before=requestedBefore&&workspacePath(requestedBefore,true);
const inventoryBundle='inventory-'+(before?'before':'after')+'.mjs';
const outputs=installationFlight?['installation-flight-results.json']:sharedSteam?['shared-steam-inventory.mjs','bundle-inputs.json','shared-steam-inventory-results.json']:admission?['current-game-admission.mjs','current-game-admission-results.json']:[inventoryBundle,'inventory-results.json'];
const out=requestedOut&&workspacePath(requestedOut);
if(out){
 fs.mkdirSync(out,{recursive:true});workspacePath(out);
 for(const name of outputs)if(fs.lstatSync(path.join(out,name),{throwIfNoEntry:false}))throw Error('Fixture output already exists: '+name);
}
function workspacePath(value,file=false){
 const supplied=value.replace(/\\/g,'/');
 const body=supplied.replace(/^[a-zA-Z]:\//,'');
 if(supplied.startsWith('//')||/[:<>"|?*\x00-\x1f]/.test(body)||body.split('/').some(part=>part==='..'||/[. ]$/.test(part)&&part!=='.'||/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])(?:\.|$)/i.test(part)))throw Error('Unsafe fixture path');
 const full=path.resolve(value),rel=path.relative(workspace,full);
 if(!rel||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))throw Error('Fixture path must be inside the workspace');
 for(let current=full;;current=path.dirname(current)){
  const entry=fs.lstatSync(current,{throwIfNoEntry:false});
  if(entry&&(entry.isSymbolicLink()||!(file&&current===full?entry.isFile():entry.isDirectory())||path.relative(current,fs.realpathSync.native(current))))throw Error('Fixture path cannot be redirected');
  if(!path.relative(workspace,current))break;
 }
 if(file&&!fs.existsSync(full))throw Error('Fixture preimage does not exist');
 return full;
}
function exportFile(name,data){if(out){workspacePath(out);fs.writeFileSync(path.join(out,name),data,{flag:'wx'});}}
function useBundle(name,bundle){
 const files=bundle.outputFiles;
 if(files.length!==1)throw Error('Expected one fixture bundle');
 exportFile(name,files[0].contents);
 return 'data:text/javascript;base64,'+Buffer.from(files[0].contents).toString('base64');
}
const{build}=createRequire(project+'/package.json')('esbuild');const powerAdmissionFunction=fs.readFileSync(project+'/src/bridge/powerLifecycleState.ts','utf8').match(/export function isSharedPowerLifecycleAdmitted[\s\S]*?\n}/)?.[0];if(!powerAdmissionFunction)throw Error('Public admission function unavailable');let calls=0;globalThis.__inventoryFixture={entries:[],files:{}};
const powerHelpers=[powerAdmissionFunction,...['formatPowerOperationKey','sharedPowerWriteScope','sharedPowerOperationKey','captureSharedPowerPublicationPermit','sharedPowerPublicationKey'].map(name=>{
 const body=fs.readFileSync(project+'/src/bridge/powerLifecycleState.ts','utf8').match(new RegExp('^(?:export )?function '+name+'\\([\\s\\S]*?\\n}','m'))?.[0];if(!body)throw Error('Missing production power helper: '+name);return body;
})].join('\n');
if(installationFlight){const {installationFlightCases}=await import('./fixtures/steam_installation_consumer_flight.mjs');const record=await installationFlightCases(project);exportFile('installation-flight-results.json',JSON.stringify(record,null,2)+'\n');createRequire(project+'/package.json')('esbuild').stop();console.log(JSON.stringify(record));if(!record.pass)process.exitCode=1;}else if(sharedSteam){await sharedSteamInventoryProbe();}else if(admission){await currentGameAdmissionProbe();}else{
const moduleFile=out&&path.join(out,inventoryBundle);
const bundled=await build({entryPoints:[project+'/src/bridge/steamMediaSource.ts'],bundle:true,platform:'node',format:'esm',outfile:moduleFile,write:false,plugins:[{name:'local-files-and-identity-only',setup(api){if(before)api.onLoad({filter:/steamMediaSource\.ts$/},()=>({contents:fs.readFileSync(before,'utf8'),loader:'ts',resolveDir:project+'/src/bridge'}));api.onResolve({filter:/^\.\/(api|ipc|steamHttp|uiSettings|powerLifecycleState)$/},args=>args.importer.endsWith('steamMediaSource.ts')?{path:args.path,namespace:'inventory-ports'}:null);api.onLoad({filter:/.*/,namespace:'inventory-ports'},args=>({loader:'ts',resolveDir:project+'/src/bridge',contents:args.path==='./powerLifecycleState'?powerHelpers+`;export const getSharedPowerLifecycle=()=>({phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:1,known:true,hardwareWritesAllowed:true,notificationPending:false});`:args.path==='./api'?`import {createSteamInstallationReader} from './steamInstallationFacts.ts';export const steamInformation={installationRoots:createSteamInstallationReader((...args)=>globalThis.__inventoryInvoke(...args))};export const registry={read:async()=>{globalThis.__inventoryPrivateReads++;throw Error('Private registry forbidden');}};export const fs={readDir:async()=>globalThis.__inventoryFixture.entries,readTextFile:async path=>path.endsWith('libraryfolders.vdf')?'':globalThis.__inventoryFixture.files[path.split('\\\\').at(-1)]};`:args.path==='./ipc'?`export const isNativeRuntime=true;export const invoke=(...args)=>globalThis.__inventoryInvoke(...args);export class IpcRemoteError extends Error{}`:args.path==='./uiSettings'?`export const getUiSetting=()=>false,setUiSettings=async()=>{};`:`export const requestSteamHttp=()=>{throw Error('network forbidden in local inventory')},requestSteamJson=requestSteamHttp;`}));}}]});
const api=await import(useBundle(inventoryBundle,bundled));globalThis.__inventoryPrivateReads=0;const sharedCalls=[];globalThis.__inventoryInvoke=async(command,args)=>{sharedCalls.push({command,args});if(command==='steamInformation.get')return globalThis.__inventoryFixture.sourceFacts??{available:true,version:1,requested:1,installations:[{path:'C:/FixtureSteam',source:'hkcu-steam-path',error:0}]};calls++;return{}};
let checks=0;const results=[];
const cases=[
 ['valid','570','570','Dota 2',true],['filename-mismatch','999','570','Game',false],['overflow','4294967296','4294967296','Game',false],['scientific-id','570','5.7e2','Game',false],['missing-folder','570','570','',false],['parent-folder','570','570','../Other',false],['nested-parent','570','570','Game/../Other',false],['absolute-folder','570','570','C:/Other',false],['rooted-folder','570','570','/Other',false],['dot-folder','570','570','./Other',false],['unicode-folder','570','570','游戏 文件夹',true],['nested-folder','570','570','Group/Game',true],['dots-in-name','570','570','Game..2',true],['infinite-priority','570','570','Game',true,'Infinity'],['negative-priority','570','570','Game',true,'-5'],['future-priority','570','570','Game',true,'999999999999'],
];
for(const[name,fileId,id,dir,expected,played='100']of cases){
 const file=`appmanifest_${fileId}.acf`;globalThis.__inventoryFixture={entries:[{name:file,isFile:true}],files:{[file]:`"AppState" { "appid" "${id}" "name" "Fixture" "installdir" "${dir}" "LastPlayed" "${played}" }`}};
 try{const values=await api.installedSteamWallpaperTargets();checks++;if((values.length===1)!==expected)throw Error('manifest identity/path admission differs from expected');if(expected){checks++;if(!Number.isFinite(values[0].lastPlayed)||values[0].lastPlayed<0||values[0].lastPlayed>Date.now())throw Error('priority timestamp is not bounded and finite');}results.push({name,ok:true});}catch(error){results.push({name,ok:false,error:error.message});}
}
for(const [name,sourceFacts,expected]of [
 ['unavailable',{available:false},false],['wrong-version',{available:true,version:2,requested:1,installations:[{path:'C:/FixtureSteam',error:0}]},false],
 ['wrong-mask',{available:true,version:1,requested:7,installations:[{path:'C:/FixtureSteam',error:0}]},false],
 ['null-installations',{available:true,version:1,requested:1,installations:null},false],
 ['denied-row',{available:true,version:1,requested:1,installations:[{path:'C:/FixtureSteam',error:5}]},false],
 ['nonabsolute-row',{available:true,version:1,requested:1,installations:[{path:'../FixtureSteam',error:0}]},false],
 ['zero-error-string',{available:true,version:1,requested:1,installations:[{path:'C:/FixtureSteam',error:'0'}]},false],
 ['same-installation-case-only',{available:true,version:1,requested:1,installations:[{path:'C:/FixtureSteam',error:0},{path:'c:/fixturesteam/',error:0}]},true],
 ]){
  globalThis.__inventoryFixture={sourceFacts,entries:[{name:'appmanifest_570.acf',isFile:true}],files:{'appmanifest_570.acf':'"AppState" { "appid" "570" "name" "Fixture" "installdir" "Game" }'}};
  const unavailable=['unavailable','wrong-version','wrong-mask','null-installations'].includes(name);
  let ok=false,error;try{const rows=await api.installedSteamWallpaperTargets();ok=!unavailable&&rows.length===Number(expected);}catch(e){ok=unavailable&&e.message==='Steam installation inventory unavailable';if(!ok)error=e.message;}
  checks++;results.push({name:'shared-installation-'+name,ok,error});
 }
 checks++;results.push({name:'shared-installation-never-reads-private-registry',ok:globalThis.__inventoryPrivateReads===0});
 checks++;results.push({name:'shared-installation-never-requests-presence',ok:sharedCalls.length>0&&sharedCalls.every(call=>call.command==='steamInformation.get'&&call.args.mask===1)});
 const timeout=Object.assign(Error('fixture directory response timed out'),{code:'IPC_TIMEOUT'});
 globalThis.__inventoryFixture={get entries(){throw timeout;},files:{}};
 let incomplete=false;try{await api.installedSteamWallpaperTargets(new AbortController().signal);}catch(error){incomplete=error===timeout;}
 checks++;results.push({name:'inventory-timeout-is-not-an-empty-complete-scan',ok:incomplete});
 for(const id of[570,2147483648,4294967296,Number.MAX_SAFE_INTEGER]){globalThis.__inventoryInvoke=async()=>({verified:true,appId:id,name:'cached game'});try{const target=await api.resolveSteamWallpaperIdentity({path:'C:/Game/game.exe',name:'same title'});checks++;if((target.appId>0)!==(id<=0x7fffffff))throw Error('cached identity outside Steam AppID range');results.push({name:'cache-id-'+id,ok:true});}catch(error){results.push({name:'cache-id-'+id,ok:false,error:error.message});}}
checks++;results.push({name:'inventory-never-uses-remote-worker',ok:calls===0});
const report={ok:results.every(v=>v.ok),cases:results.length,checks,results,scope:'production inventory and local identity, injected local files/registry/IPC only; network forbidden'};exportFile('inventory-results.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));if(!report.ok)process.exitCode=1;

}

async function currentGameAdmissionProbe(){
 const {strict:assert}=await import('node:assert');const fixtureSymbol='__currentGameMediaAdmissionFixture';
 const moduleFile=out&&path.resolve(out,'current-game-admission.mjs');
 const bundled=await build({entryPoints:[project+'/src/bridge/sharedGameMedia.ts'],bundle:true,platform:'node',format:'esm',outfile:moduleFile,write:false,plugins:[{name:'current-game-owned-ports',setup(api){
  if(before)api.onLoad({filter:/sharedGameMedia\.ts$/},()=>({contents:fs.readFileSync(before,'utf8'),loader:'ts',resolveDir:project+'/src/bridge'}));
  api.onResolve({filter:/^\.\/(gameMediaDownloads|ipc|gamePolicyTarget|gameMediaPreparationPolicy|uiSettings|requestSteamHttp|steamHttp|steamMediaPlaylist|steamMediaSource|steamUi|powerLifecycleState)$/},args=>args.importer.replaceAll('\\','/').endsWith('/sharedGameMedia.ts')?{path:args.path,namespace:'owned-admission-ports'}:null);
  api.onLoad({filter:/.*/,namespace:'owned-admission-ports'},args=>{const ref=`globalThis.${fixtureSymbol}`;let code='';
   if(args.path==='./gameMediaDownloads')code=`export const backgroundDownloadEnabled=()=>${ref}.enabled;export const gameMediaDownloads={state:{},start:()=>()=>{},policy:()=>{},subscribe:()=>()=>{},watchCompleted:()=>()=>{},recheck:async()=>{}};`;
   else if(args.path==='./ipc')code=`export class IpcPostError extends Error {}; export class IpcTimeoutError extends Error {}; export class IpcRemoteError extends Error {}; export let isNativeRuntime=true; ${ref}SetMode(value=>{isNativeRuntime=value;}); export const invoke=(...args)=>${ref}.invoke(...args),on=(name,fn)=>{const entries=${ref}.events.get(name)||new Set();${ref}.events.set(name,entries);entries.add(fn);return()=>entries.delete(fn);};`;
   else if(args.path==='./gamePolicyTarget')code=`export const subscribePolicyGameStatus=fn=>{${ref}.game=value=>{${ref}.currentGame=value;fn(value);};return()=>{${ref}.game=null;}},refreshPolicyGameStrict=async()=>{const f=${ref};if(f.confirmations)return new Promise((resolve,reject)=>f.confirmations.push(Object.assign(resolve,{reject})));return f.currentGame;};export const isPolicyGameCurrent=()=>${ref}.gameCurrent===true,getPolicyGame=()=>${ref}.currentGame,subscribePolicyGameReadiness=fn=>{${ref}.readiness=fn;fn(isPolicyGameCurrent());return()=>{${ref}.readiness=null;}};`;
   else if(args.path==='./gameMediaPreparationPolicy')code=`export class GameMediaPreparationPolicy{constructor(){}game(value){${ref}.gameGates.push(value)}request(){}demand(){}suspend(){}resume(){}notificationAdvanced(){}stop(){}}export const subscribeGameMediaResume=(fn,on)=>on('power.resumed',fn);`;
   else if(args.path==='./uiSettings')code=`export const getUiSetting=()=>false,setUiScopedSwitch=async()=>{throw Error('unexpected preference write');},refreshUiScopedSwitch=async()=>{throw Error('unexpected preference read');},uiSettingsLoaded=()=>${ref}.loaded;`;
   else if(args.path==='./steamMediaSource')code=`export const resolveSteamWallpaperIdentity=(game,signal)=>${ref}.resolve(game,signal),installedSteamWallpaperTargets=async()=>[],steamWallpaperCandidates=async()=>{throw Error('network forbidden')},normalizeSteamMediaUrl=value=>value;`;
   else if(args.path==='./steamHttp')code=`export const requestSteamHttp=async()=>{throw Error('network forbidden')};`;
   else if(args.path==='./steamUi')code=`export const steamUi={read:async()=>({known:false,running:false,mode:'unknown',pid:0,birth:'0',reason:'not-selected'}),subscribe:()=>()=>{}};`;
   else if(args.path==='./powerLifecycleState')code=powerHelpers+`;export const getSharedPowerLifecycle=()=>${ref}.powerSnapshot??null;export const onSharedPowerLifecycle=fn=>{${ref}.lifecycle=state=>{${ref}.powerSnapshot=state;fn(state);};${ref}.lifecycle({phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:1,known:true,hardwareWritesAllowed:true,notificationPending:false});return()=>{${ref}.lifecycle=null;}};`;
   else code=`export const parseHlsAsset=()=>{throw Error('network forbidden')};`;
   return{loader:'ts',contents:code};
  });
 }}]});
 let setNativeMode;globalThis[fixtureSymbol+'SetMode']=setter=>{setNativeMode=setter;};
 const module=await import(useBundle('current-game-admission.mjs',bundled));delete globalThis[fixtureSymbol+'SetMode'];let checks=0;const cases=[];const check=(ok,label)=>{checks++;assert.ok(ok,label);};const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
 const game=(id=1,extra={})=>({pid:id,processCreated:'birth-'+id,path:'G:/Games/'+id+'.exe',name:'Game '+id,title:'Game '+id,identityGeneration:id,source:'memory',...extra});
 const saved={window:globalThis.window,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout,now:Date.now};
 let clock=100000,timerId=0;const timers=new Map();globalThis.window=new EventTarget();globalThis.setTimeout=(fn,delay)=>{timers.set(++timerId,{fn,delay});return timerId;};globalThis.clearTimeout=id=>timers.delete(id);Date.now=()=>clock;
 function fixture(){
  const f={enabled:true,loaded:true,events:new Map(),gameGates:[],queries:[],submissions:[],game:null,logicalReads:0,coalesce:false,resolve(value,signal){f.logicalReads++;if(f.coalesce&&!signal){const prior=f.queries.find(q=>!q.signal&&q.game.path.toLowerCase()===value.path.toLowerCase());if(prior)return prior.promise;}let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});f.queries.push({promise,signal,game:{...value},resolve:target=>resolve(target||{appId:value.pid,name:value.name,executable:value.path,verified:true}),reject});return promise;},invoke:async(command,args)=>{if(command==='gameMedia.watch')return true;if(command==='gameMedia.snapshot')return {entries:{},aliases:{}};if(command==='gameMedia.background'){f.submissions.push(structuredClone(args));return {};}throw Error('unexpected '+command);},emit(name){if(name==='power.suspending'||name==='power.resumed'){const ready=name==='power.resumed';f.lifecycle?.({phase:ready?'ready':'suspending',generation:2,suspendSerial:1,observedNotificationSequence:2,known:true,hardwareWritesAllowed:ready,notificationPending:!ready});}for(const fn of f.events.get(name)||[])fn({});},settings(){window.dispatchEvent(new Event('ui-settings:changed'));}};
  globalThis[fixtureSymbol]=f;f.stop=module.startSharedGameMedia();return f;
 }
 async function run(name,fn){let f;const start=checks;try{clock=100000;f=fixture();await flush();await fn(f);cases.push({name,ok:true,checks:checks-start,work:{logicalReads:f.logicalReads,localRequests:f.queries.length,nativeEnrollments:f.submissions.length}});}catch(error){cases.push({name,ok:false,error:String(error?.message||error),checks:checks-start,work:f?{logicalReads:f.logicalReads,localRequests:f.queries.length,nativeEnrollments:f.submissions.length}:null});}finally{f?.stop();await flush();timers.clear();}}
 try{
  await run('game-switch-rejects-late-old-identification',async f=>{f.game(game(1));f.game(game(2));f.queries[0].resolve();await flush();check(f.submissions.length===0,'old target cannot enter queue after current target changed');f.queries[1].resolve();await flush();check(f.submissions.length===1&&f.submissions[0].targets[0].appId===2,'current target enters exactly once');});
  await run('game-exit-rejects-late-identification',async f=>{f.game(game());f.game(null);f.queries[0].resolve();await flush();check(f.submissions.length===0,'exited game never re-enters by old callback');check(f.gameGates.at(-1)===false,'exit policy still updates synchronously');});
  await run('saved-off-rejects-late-identification',async f=>{f.game(game());f.enabled=false;f.settings();f.queries[0].resolve();await flush();check(f.submissions.length===0,'saved OFF owns late callback');});
  await run('off-on-handoff-does-not-revive-old-request',async f=>{f.game(game());f.enabled=false;f.settings();f.enabled=true;f.settings();check(f.queries.length===2,'ON makes a fresh local read for the current game');f.queries[0].resolve();await flush();check(f.submissions.length===0,'prior enabled epoch stays retired');f.queries[1].resolve();await flush();check(f.submissions.length===1,'new enabled epoch may submit current target');});
  await run('aba-selection-owns-only-new-a',async f=>{f.game(game(1));f.game(game(2));f.game(game(1));f.queries[0].resolve();f.queries[1].resolve();await flush();check(f.submissions.length===0,'old A and B cannot steal new A selection');f.queries[2].resolve();await flush();check(f.submissions.length===1&&f.submissions[0].targets[0].appId===1,'latest A remains eligible');});
  await run('repeated-title-updates-do-not-repeat-background-io',async f=>{f.coalesce=true;f.game(game());for(let n=0;n<50;n++)f.game(game(1,{title:'Frame '+n,name:'Window '+n}));f.queries[0].resolve();await flush();check(f.submissions.length===1,'same owned identity has one native enrollment even when resolver shares its pending read');check(f.logicalReads===1,'stable identity invokes resolver only once');for(let n=0;n<30;n++)f.game(game(1,{title:'More '+n}));await flush();check(f.queries.length===1,'healthy stable selection does not reread on title changes');});
  await run('pid-reuse-and-identity-generation-trigger-fresh-read',async f=>{f.game(game());f.queries[0].resolve();await flush();f.game(game(1,{processCreated:'new-birth'}));check(f.queries.length===2,'new birth is a distinct identity');f.queries[1].resolve();await flush();f.game(game(1,{processCreated:'new-birth',identityGeneration:99}));check(f.queries.length===3,'new authority identity revision stays distinct');f.queries[2].resolve();await flush();check(f.submissions.length===3,'each actual identity transition is preserved');});
  await run('played-at-is-observation-time',async f=>{clock=123000;f.game(game());clock=456000;f.queries[0].resolve();await flush();check(f.submissions[0].targets[0].lastPlayed===123000,'slow resolution must not fabricate later play recency');});
  await run('suspend-retires-old-admission-and-resume-rereads',async f=>{f.game(game());f.emit('power.suspending');f.queries[0].resolve();await flush();check(f.submissions.length===0,'suspended old identity cannot admit');f.emit('power.resumed');await flush();check(f.queries.length===2,'resume requests one current fresh identity after authoritative refresh');f.queries[1].resolve();await flush();check(f.submissions.length===1,'resumed owner may enroll');check(JSON.stringify(f.submissions[0].powerScope)==='[2,1,2]','resumed enrollment carries the confirmed native scope');});
  for(const merged of [false,true])await run(merged?'coalesced-ready-does-not-join-old-executable-read':'resume-does-not-join-old-executable-read',async f=>{
   f.coalesce=true;f.game(game());const old=f.queries[0];
   const ready={phase:'ready',generation:merged?1:2,suspendSerial:1,observedNotificationSequence:2,known:true,hardwareWritesAllowed:true,notificationPending:false};
   if(!merged){f.lifecycle({...ready,phase:'suspending',hardwareWritesAllowed:false,notificationPending:true});await flush();check(f.submissions.length===0,'suspending cannot enroll the old executable');}
   f.lifecycle(ready);await flush();
   check(f.queries.length===2,'a new Ready must start an independent identity read before the old executable read returns');
   check(old.signal?.aborted,'the previous scope releases its identity IPC wait');
   f.queries[1].resolve();await flush();check(f.submissions.length===1,'current Ready enrolls the game before the old reply');
   old.resolve({appId:99,name:'Stale',executable:old.game.path,verified:true});f.lifecycle(ready);await flush();
   check(f.submissions.length===1&&f.submissions[0].targets[0].appId===1&&f.queries.length===2,'the late old reply and repeated Ready cannot enroll or retry');
  });
  const admittedNotice=observedNotificationSequence=>({phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence,known:true,hardwareWritesAllowed:true,notificationPending:false});
  await run('identity-to-enrollment-rechecks-public-scope-before-owner-callback',async f=>{
   for(const edit of [{admissionRevision:1},{scopeReadbackPending:true},{observedNotificationSequence:2}]){
    const initial={...admittedNotice(1),admissionRevision:0};f.powerSnapshot=initial;
    f.game(game(f.queries.length+1));const old=f.queries.at(-1),count=f.submissions.length;
    // Advance only the public read port. Do not let the owner callback cancel
    // this read; the handoff to the native queue must itself reject it.
    f.powerSnapshot={...initial,...edit};old.resolve();await flush();
    check(!old.signal.aborted&&f.submissions.length===count,'successful old identity did not enroll under a changed public scope');
   }
   const fresh={...admittedNotice(7),admissionRevision:4};f.powerSnapshot=fresh;
   f.game(game(20));f.queries.at(-1).resolve();await flush();
   check(f.submissions.length===1&&f.submissions[0].targets[0].appId===20,'fresh verified selection enrolls once');
   check(JSON.stringify(f.submissions[0].powerScope)==='[1,0,7]','renderer sends the captured wire scope to Native');
  });
  await run('cold-cache-reply-cannot-be-delivered-in-a-known-blocked-power-period',async f=>{
   const held=[];
   const owner=new module.SharedGameMedia({workAllowed:()=>true,invoke:(command,args,options)=>{
    if(command!=='gameMedia.resolve')throw Error('unexpected '+command);
    return new Promise(resolve=>held.push({args,options,resolve}));
   }});
   try{
    const target={appId:570,name:'fixture',verified:true},reply={key:'steam-570',bindingRevision:1,status:'ready',ready:true};
    f.powerSnapshot=null;
    check(await owner.lookup(target).then(()=>false,error=>error.message==='media-lookup-power-revoked')&&held.length===0,'Native cold lookup without a power scope sends no IPC');
    setNativeMode(false);
    const cold=owner.lookup(target).then(()=>null,error=>error?.message);
    f.powerSnapshot={...admittedNotice(1),hardwareWritesAllowed:false,scopeReadbackPending:true};
    held[0].resolve(reply);
    check(await cold==='media-lookup-power-revoked'&&!held[0].options.signal.aborted,'known denial before the owner callback cannot receive the cold cached reply');
    check(await owner.lookup(target).then(()=>false,()=>true)&&held.length===1,'pending snapshot rejects a repeat without IPC');
    f.powerSnapshot=admittedNotice(2);
    const current=owner.lookup(target);held[1].resolve(reply);
    check((await current).ready===true&&JSON.stringify(held[1].args.powerScope)==='[1,0,2]','fresh Ready obtains a fresh scoped reply');
   }finally{setNativeMode(true);owner.stop();}
  });
  await run('playback-failure-edit-obeys-public-admission-through-receipt',async f=>{
   const held=[],changes=[];
   const owner=new module.SharedGameMedia({workAllowed:()=>true,invoke:(command,args)=>{
    if(command!=='gameMedia.edit')throw Error('unexpected '+command);
    return new Promise(resolve=>held.push({args,resolve}));
   }});
   const off=owner.subscribe(reason=>changes.push(reason));
   try{
    const entry={key:'steam-570',assetId:'asset',bindingRevision:4},reply={...entry,bindingRevision:5,status:'error',retryAt:Date.now()+500};
    for(const state of [null,{...admittedNotice(1),scopeReadbackPending:true}]){
     f.powerSnapshot=state;
     const refused=owner.playbackFailed(entry).then(()=>false,()=>true);
     check(held.length===0,'unconfirmed power must not send a known-rejected native edit');
     check(await refused,'unconfirmed power does not acknowledge failure');
    }
    f.powerSnapshot={...admittedNotice(2),publicationRevision:20};
    const retired=owner.playbackFailed(entry).then(()=>null,error=>error?.message);
    check(held.length===1,'confirmed Ready dispatches one edit');
    check(JSON.stringify(held[0].args.powerScope)==='[1,0,2]'&&held[0].args.powerPublicationRevision===20,
     'posted edit carries its exact native scope and publication');
    f.powerSnapshot={...f.powerSnapshot,scopeReadbackPending:true};
    held[0].resolve(reply);
    check(await retired==='wallpaper-power-paused'&&changes.length===0,'retired receipt does not publish an edit');
    check(![...timers.values()].some(timer=>timer.delay===500),'retired receipt does not schedule cache retry');
    f.powerSnapshot={...admittedNotice(3),publicationRevision:21};
    const superseded=owner.playbackFailed(entry).then(()=>null,error=>error?.message);
    check(held.length===2&&held[1].args.powerPublicationRevision===21,'first edit on the new scope owns publication 21');
    f.powerSnapshot={...f.powerSnapshot,publicationRevision:22};
    held[1].resolve(reply);
    check(await superseded==='wallpaper-power-paused'&&changes.length===0,'a newer publication in the same scope suppresses the old receipt');
    check(![...timers.values()].some(timer=>timer.delay===500),'superseded publication cannot schedule cache retry');
    const fresh=owner.playbackFailed(entry);
    check(held.length===3&&JSON.stringify(held[2].args.powerScope)==='[1,0,3]'&&held[2].args.powerPublicationRevision===22,
     'fresh edit uses the current publication and the same native scope');
    held[2].resolve({...reply,retryAt:0});
    check((await fresh).bindingRevision===5&&changes.join()==='asset','fresh edit preserves native CAS result and one notification');
   }finally{off();owner.stop();}
  });
  await run('cold-media-read-does-not-borrow-native-ready-for-enrollment',async f=>{
   const calls=[];
   const owner=new module.SharedGameMedia({workAllowed:()=>true,backgroundEnabled:()=>true,invoke:async(command,args)=>{
    calls.push({command,args});return {key:'steam-570',bindingRevision:1,status:'missing'};
   }});
   try{
    f.powerSnapshot=null;
    check(await owner.ensure({appId:570,name:'target',verified:true},'library').then(()=>false,error=>error.message==='media-lookup-power-revoked')&&calls.length===0,'Native cold consumer denies scopeless read and enrollment');
    setNativeMode(false);
    check((await owner.ensure({appId:570,name:'target',verified:true},'library')).status==='missing','cold consumer can retain the local read result');
    check(calls.length===1&&calls[0].command==='gameMedia.resolve','cold renderer cannot submit a scopeless enrollment');
   }finally{setNativeMode(true);owner.stop();}
  });
  await run('automatic-inventory-enrollment-requires-owned-public-scope',async f=>{
   const calls=[];
   const owner=new module.SharedGameMedia({workAllowed:()=>true,backgroundEnabled:()=>true,installed:async()=>[],invoke:async(command,args)=>{
    calls.push({command,args});
    if(command==='gameMedia.inventory')return [{appId:570,name:'target',verified:true}];
    if(command==='gameMedia.background')return {};
    throw Error('unexpected '+command);
   }});
   const step=async(readback)=>{
    await flush();const timer=[...timers.values()].find(value=>value.delay===64);
    check(!!timer,'automatic inventory retains the 64ms separation');
    if(readback)f.powerSnapshot={...f.powerSnapshot,scopeReadbackPending:true};
    timer.fn();
   };
   try{
    const initial={...admittedNotice(3),admissionRevision:0};
    f.powerSnapshot=initial;
    const retired=owner.supplement(false);await step(true);await retired;
    check(calls.length===1&&calls[0].command==='gameMedia.inventory','pending scope after inventory prevents automatic enqueue before the owner callback');
    f.powerSnapshot=null;await owner.supplement(false);
    f.powerSnapshot={...initial,scopeReadbackPending:true};await owner.supplement(false);
    check(calls.length===1,'cold and pending readback do not start new inventory work');
    f.powerSnapshot={...initial,admissionRevision:1};
    const current=owner.supplement(false);await step(false);await current;
    check(calls.map(call=>call.command).join(',')==='gameMedia.inventory,gameMedia.inventory,gameMedia.background','current explicit scan is the only queue submission');
    check(JSON.stringify(calls[1].args.powerScope)==='[1,0,3]'&&JSON.stringify(calls[2].args.powerScope)==='[1,0,3]','read and enqueue carry the original wire scope');
   }finally{owner.stop();}
  });
  await run('snapshot-batch-rechecks-power-before-timer-enrollment',async f=>{
   const held=new Map(),posts=[];
   const owner=new module.SharedGameMedia({workAllowed:()=>true,backgroundEnabled:()=>true,invoke:(command,args)=>{
    if(command==='gameMedia.resolve')return new Promise(resolve=>held.set(args.appId,()=>resolve({key:'steam-'+args.appId,bindingRevision:1,status:'missing'})));
    if(command==='gameMedia.background'){posts.push(args);return Promise.resolve({});}
    throw Error('unexpected '+command);
   }});
   try{
    for(const [index,edit] of [{admissionRevision:1},{scopeReadbackPending:true},{observedNotificationSequence:4},{}].entries()){
     const first=index*2+1,second=first+1,initial={...admittedNotice(3),admissionRevision:0};
     f.powerSnapshot=initial;
     let completed=0;
     const selection=new AbortController();
     owner.restoreSnapshot([first,second].map(appId=>({target:{appId,name:'target',verified:true},consumer:'library',current:()=>true})),selection.signal,()=>completed++);
     held.get(first)();await flush();
     const timer=[...timers].find(([,value])=>value.delay===40);
     check(!!timer,'first resolved target reaches the real batch timer');
     const count=posts.length;
     f.powerSnapshot={...initial,...edit};timer[1].fn();await flush();
     check(posts.length===count+(index===3?1:0),'timer posts only work owned by the public scope at dispatch');
     if(index===3)check(JSON.stringify(posts.at(-1).powerScope)==='[1,0,3]','current batch sends its original wire scope');
     selection.abort();held.get(second)();await flush();
     check(completed===1,'batch retires without duplicate completion');
    }
   }finally{owner.stop();}
  });
  await run('native-enrollment-flight-does-not-cross-same-wire-readmission',async f=>{
   const posts=[],target={appId:570,name:'target',verified:true};
   const owner=new module.SharedGameMedia({workAllowed:()=>true,backgroundEnabled:()=>true,invoke:(command,args)=>{
    if(command==='gameMedia.resolve')return Promise.resolve({key:'steam-570',bindingRevision:1,status:'missing'});
    if(command==='gameMedia.background')return new Promise(resolve=>posts.push({args,resolve}));
    throw Error('unexpected '+command);
   }});
   try{
    const initial={...admittedNotice(4),admissionRevision:0};f.powerSnapshot=initial;
    const old=owner.ensure(target,'library');await flush();
    check(posts.length===1,'old enrollment is in flight');
    f.powerSnapshot={...initial,admissionRevision:1};
    const fresh=owner.ensure(target,'library');await flush();
    check(posts.length===2,'same wire scope with a new admission revision gets independent enrollment');
    check(posts.every(p=>JSON.stringify(p.args.powerScope)==='[1,0,4]'),'both requests send the same original wire scope');
    posts[0].resolve({});await old;
    const joined=owner.ensure(target,'library');await flush();
    check(posts.length===2,'settling old work cannot evict the successor flight');
    posts[1].resolve({});await Promise.all([fresh,joined]);
   }finally{owner.stop();for(const post of posts)post.resolve({});}
  });
  await run('same-scope-readmission-replaces-held-game-identity',async f=>{
   clock=123000;f.game(game());const old=f.queries[0];
   f.lifecycle({...admittedNotice(1),publicationRevision:2});await flush();
   check(f.queries.length===1&&!old.signal.aborted,'publication alone preserves the identity read');
   clock=456000;const ready={...admittedNotice(1),publicationRevision:4,admissionRevision:1};
   f.lifecycle(ready);await flush();
   check(old.signal.aborted&&f.queries.length===2,'same Native scope with a new admission revision replaces the old identity read');
   old.resolve({appId:99,executable:old.game.path,verified:true});await flush();
   check(f.submissions.length===0,'the old reply cannot enroll media');
   f.queries[1].resolve();await flush();f.lifecycle(ready);await flush();
   check(f.submissions.length===1&&f.submissions[0].targets[0].appId===1&&f.submissions[0].targets[0].lastPlayed===123000&&f.queries.length===2,'current identity enrolls once with the original play observation');
   f.lifecycle({...ready,publicationRevision:6,admissionRevision:2});await flush();
   check(f.queries.length===2&&f.submissions.length===1,'a later readmission does not replay a settled enrollment');
  });
  await run('new-sequence-reconfirms-held-game-before-enrollment',async f=>{
   clock=123000;f.game(game());const old=f.queries[0];f.confirmations=[];
   clock=456000;f.lifecycle(admittedNotice(2));await flush();
   old.resolve({appId:99,name:'Stale',executable:old.game.path,verified:true});await flush();
   check(f.submissions.length===0,'the previous sequence cannot enroll while game authority for the new sequence is pending');
   check(old.signal?.aborted&&f.confirmations.length===1&&f.queries.length===1,'one current game confirmation replaces the obsolete identity wait');
   f.confirmations[0](game());await flush();check(f.queries.length===2,'confirmed game may request its current identity');
   f.queries[1].resolve();await flush();
   check(f.submissions.length===1&&f.submissions[0].targets[0].appId===1&&f.submissions[0].targets[0].lastPlayed===123000,'continuing the same game preserves the initial play observation time');
   f.lifecycle(admittedNotice(2));f.lifecycle(admittedNotice(1));f.lifecycle(admittedNotice(3));await flush();
   check(f.confirmations.length===1&&f.queries.length===2&&f.submissions.length===1,'duplicate, older and healthy newer notices do not request or enroll again');
  });
  for(const terminal of ['exited','off'])await run(`new-sequence-respects-${terminal}-while-confirming-game`,async f=>{
   f.game(game());const old=f.queries[0];f.confirmations=[];
   f.lifecycle(admittedNotice(2));f.lifecycle(admittedNotice(3));await flush();
   if(terminal==='off'){f.enabled=false;f.settings();}
   old.resolve();await flush();check(f.submissions.length===0,'obsolete identity cannot enroll during the newer confirmation');
   check(f.confirmations.length===2,'consecutive notifications replace only the pending game confirmation');
   f.confirmations[0](game());await flush();check(f.queries.length===1,'late game confirmation cannot start a new identity lookup');
   f.confirmations[1](terminal==='exited'?null:game());await flush();
   check(f.queries.length===1&&f.submissions.length===0,'no current game or OFF remains idle');
  });
  await run('failed-confirmation-resumes-on-same-game-readiness',async f=>{
   clock=123000;f.game(game());const old=f.queries[0];f.confirmations=[];
   clock=234000;f.lifecycle(admittedNotice(2));await flush();
   f.confirmations[0].reject(Error('current game read temporarily unavailable'));old.resolve();await flush();
   check(f.submissions.length===0&&f.queries.length===1,'failed confirmation cannot release the previous identity');
   clock=345000;f.gameCurrent=true;f.readiness?.(true);await flush();
   check(f.queries.length===2,'public game readiness must continue the same game without a selection change or another wake');
   f.queries[1].resolve();f.readiness?.(true);await flush();
   check(f.submissions.length===1&&f.submissions[0].targets[0].lastPlayed===123000&&f.queries.length===2,'readiness continues the same observation only once');
  });
  await run('resume-does-not-reenroll-a-game-that-exited-during-sleep',async f=>{f.game(game());f.emit('power.suspending');f.queries[0].resolve();await flush();f.currentGame=null;f.confirmations=[];f.emit('power.resumed');await flush();check(f.confirmations.length===1,'admitted resume asks the detector to refresh even when the game exited');f.confirmations[0](null);await flush();check(f.queries.length===1&&f.submissions.length===0,'fresh authoritative empty target wins over retained pre-sleep game');});
  await run('unloaded-settings-do-not-admit',async f=>{f.loaded=false;f.settings();f.game(game());check(f.queries.length===0,'unloaded intent cannot start identification');f.loaded=true;window.dispatchEvent(new Event('ui-settings:loaded'));check(f.queries.length===1,'loaded enabled intent reconciles current game');});
  await run('stop-ignores-already-issued-read',async f=>{f.game(game());f.stop();f.queries[0].resolve();await flush();check(f.submissions.length===0,'stop never revives accepted read callback');});
  await run('unverified-and-rejected-local-reads-never-start-network',async f=>{f.game(game());f.queries[0].resolve({appId:1,verified:false});await flush();check(f.submissions.length===0,'unverified result remains nonadmitted');f.game(game(2));f.queries[1].reject(Error('local unavailable'));await flush();check(f.submissions.length===0,'read failure never submits guessed target');});
  await run('case-only-path-and-setting-noise-remain-idle',async f=>{f.game(game());f.queries[0].resolve();await flush();f.game(game(1,{path:'g:/games/1.EXE'}));for(let n=0;n<50;n++)f.settings();await flush();check(f.queries.length===1&&f.submissions.length===1,'same identity and unchanged enabled intent cause no additional IPC');check([...timers.values()].every(t=>t.delay>=30000),'no extra background polling introduced');});
 }finally{globalThis.window=saved.window;globalThis.setTimeout=saved.setTimeout;globalThis.clearTimeout=saved.clearTimeout;Date.now=saved.now;delete globalThis[fixtureSymbol];}
 const result={ok:cases.every(c=>c.ok),cases:cases.length,checks,results:cases,scope:'actual bundled startSharedGameMedia ownership, injected event/settings/identity/native ports; no installed app or network'};exportFile('current-game-admission-results.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;
}

async function sharedSteamInventoryProbe(){
 const {strict:assert}=await import('node:assert');
 const selected=process.argv[5],symbol='__sharedSteamMediaInventoryFixture',moduleFile=out&&path.resolve(out,'shared-steam-inventory.mjs');
 if(process.argv.length>6||selected!==undefined&&!selected.trim())throw Error('Invalid shared Steam inventory selection');
 const bundled=await build({stdin:{contents:"export * from './src/bridge/sharedGameMedia.ts';export {steamUi} from './src/bridge/steamUi.ts';export {startForegroundPowerSourceRefresh,powerSourceMode} from './src/bridge/powerSource.ts';",resolveDir:project,loader:'ts'},bundle:true,platform:'node',format:'esm',outfile:moduleFile,write:false,metafile:!!moduleFile,plugins:[{name:'shared-steam-inventory-owned-ports',setup(api){
  api.onResolve({filter:/^\.\/(ipc|uiLifecycle|powerLifecycleState)$/},args=>args.importer.replaceAll('\\','/').endsWith('/powerSource.ts')?{path:args.path,namespace:'power-source-ports'}:null);
  api.onLoad({filter:/.*/,namespace:'power-source-ports'},args=>{
   const ref=`globalThis.${symbol}`;
   const contents={
    './ipc':`export class IpcRemoteError extends Error {}; export const invoke=(...a)=>${ref}.invoke(...a),on=(...a)=>${ref}.on(...a);`,
    './uiLifecycle':powerAdmissionFunction+`;export const isUiPowerReady=isSharedPowerLifecycleAdmitted,isUiVisible=()=>false,onUiVisibilityChange=()=>()=>{};`,
    './powerLifecycleState':`export const getSharedPowerLifecycle=()=>${ref}.powerScope,onSharedPowerLifecycle=fn=>{fn(${ref}.powerScope);return()=>{};};`,
   }[args.path];
   return {contents,loader:'ts'};
  });
  if(before)api.onLoad({filter:/sharedGameMedia\.ts$/},()=>({contents:fs.readFileSync(before,'utf8'),loader:'ts',resolveDir:project+'/src/bridge'}));
  api.onResolve({filter:/^\.\/(gameMediaDownloads|ipc|gamePolicyTarget|gameMediaPreparationPolicy|uiSettings|steamHttp|steamMediaPlaylist|steamMediaSource|powerLifecycleState|wallpaperPowerPolicy|yeman)$/},args=>{
   const source=args.importer.replaceAll('\\','/');return source.endsWith('/sharedGameMedia.ts')||source.endsWith('/steamUi.ts')?{path:args.path,namespace:'shared-steam-inventory-ports'}:null;
  });
  api.onLoad({filter:/.*/,namespace:'shared-steam-inventory-ports'},args=>{
   const ref=`globalThis.${symbol}`;let contents;
   if(args.path==='./ipc')contents=`export class IpcPostError extends Error {} export class IpcTimeoutError extends Error {} export class IpcRemoteError extends Error {} ${ref}.IpcRemoteError=IpcRemoteError; export const isNativeRuntime=true,invoke=(...a)=>${ref}.invoke(...a),on=(name,fn,includeDispatch)=>${ref}.on(name,fn,includeDispatch);`;
   else if(args.path==='./gameMediaDownloads')contents=`export const backgroundDownloadEnabled=()=>${ref}.enabled;export const gameMediaDownloads={get state(){return ${ref}.downloadState;},start:()=>()=>{},policy:reason=>${ref}.preparationReasons?.push(reason),subscribe:fn=>{${ref}.downloadListeners.add(fn);return()=>${ref}.downloadListeners.delete(fn);},watchCompleted:()=>()=>{},recheck:async()=>{}};`;
   else if(args.path==='./gamePolicyTarget')contents='export const subscribePolicyGameStatus=()=>()=>{},refreshPolicyGameStrict=async()=>null,isPolicyGameCurrent=()=>false,getPolicyGame=()=>null,subscribePolicyGameReadiness=()=>()=>{};';
   else if(args.path==='./gameMediaPreparationPolicy')contents=`import {GameMediaPreparationPolicy as ActualPolicy} from './src/bridge/gameMediaPreparationPolicy.ts';export class GameMediaPreparationPolicy{constructor(ports){if(${ref}.preparationReads)return new ActualPolicy(ports);}game(){}request(){}demand(){}suspend(){}resume(){}notificationAdvanced(){}readyRechecked(){}stop(){}}`;
   else if(args.path==='./uiSettings')contents=`export const getUiSetting=()=>true,setUiScopedSwitch=async()=>{throw Error('unexpected preference write');},refreshUiScopedSwitch=async()=>{throw Error('unexpected preference read');},uiSettingsLoaded=()=>${ref}.loaded;`;
   else if(args.path==='./steamMediaSource')contents=`export const installedSteamWallpaperTargets=async()=>{${ref}.installed++;if(${ref}.failInstalled)throw Error('unavailable');return[];},resolveSteamWallpaperIdentity=async()=>{throw Error('not selected');},steamWallpaperCandidates=async()=>{throw Error('network forbidden');},normalizeSteamMediaUrl=v=>v;`;
   else if(args.path==='./powerLifecycleState')contents=powerHelpers+`;export const getSharedPowerLifecycle=()=>${ref}.powerSnapshot??null;export const onSharedPowerLifecycle=(fn,options)=>{const initial={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:21,known:true,hardwareWritesAllowed:true,notificationPending:false};${ref}.lifecycle=state=>{${ref}.powerSnapshot=state;fn(state);};${ref}.observeSuspendSerial=options?.observeSuspendSerial===true;${ref}.publishNotice=state=>{if(options?.observeNotificationSequence!==true)return;const current=${ref}.powerSnapshot;if(current?.observedNotificationSequence!==undefined&&state.observedNotificationSequence!==undefined&&state.observedNotificationSequence<current.observedNotificationSequence){fn(state);return;} ${ref}.lifecycle(state);};${ref}.confirmReady=(state=initial)=>options?.onReadyRecheck?.(state);${ref}.lifecycle(initial);return()=>{${ref}.lifecycle=${ref}.publishNotice=null;${ref}.confirmReady=()=>{};}};`;
   else if(args.path==='./wallpaperPowerPolicy')contents=`export const wallpaperPowerBlocked=()=>${ref}.blocked,wallpaperPowerReason=()=>'wallpaper-on-battery',subscribeWallpaperPowerChanged=fn=>{${ref}.powerChanged=fn;return()=>{${ref}.powerChanged=null;}},captureWallpaperPower=()=>${ref}.powerEpoch,wallpaperPowerCurrent=epoch=>epoch===${ref}.powerEpoch;`;
   else if(args.path==='./yeman')contents='export const steamRunning=async()=>{throw Error("Private/legacy running read forbidden");};';
   else contents='export const requestSteamHttp=async()=>{throw Error("network forbidden");},parseHlsAsset=()=>{throw Error("network forbidden");};';
   return{contents,loader:'ts',resolveDir:project};
  });
 }}]});
 exportFile('bundle-inputs.json',JSON.stringify(bundled.metafile,null,2));
 const moduleUrl=useBundle('shared-steam-inventory.mjs',bundled);
 const saved={window:globalThis.window,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout,now:Date.now,performance:globalThis.performance};
 let clock=100000,timerId=0,checks=0,fixtureId=0;const timers=new Map(),rows=[],fallbackGap=5000;
 globalThis.window=new EventTarget();globalThis.setTimeout=(fn,delay)=>{const id=++timerId;timers.set(id,{fn,at:clock+delay,delay});return id;};globalThis.clearTimeout=id=>timers.delete(id);Date.now=()=>clock;
 globalThis.performance={now:()=>clock};
 const flush=async()=>{for(let i=0;i<24;i++)await Promise.resolve();};
 const advance=async delta=>{clock+=delta;for(let n=0;n<16;n++){await flush();const due=[...timers].filter(([,t])=>t.at<=clock);if(!due.length)return;for(const[id,t]of due)if(timers.delete(id))t.fn();}throw Error('Unbounded timer replay');};
 const state=(extra={})=>({known:true,running:true,mode:'bigpicture',pid:400,birth:'12345',reason:'shared',observedAccount:17,modeEpoch:'document-a:1',...extra});
 const check=(ok,label)=>{checks++;assert.ok(ok,label);};
 const origins=(f,bits)=>{checks++;assert.deepEqual(f.inventoryArgs.at(-1),{originMask:bits,...([f.powerSnapshot.generation,f.powerSnapshot.suspendSerial,f.powerSnapshot.observedNotificationSequence].every(Number.isSafeInteger)?{powerScope:[f.powerSnapshot.generation,f.powerSnapshot.suspendSerial,f.powerSnapshot.observedNotificationSequence]}:{})},'inventory preserves origin and original scope when known');};
 async function fixture(beforeBoot,setup){
  const f={enabled:true,loaded:true,blocked:false,powerEpoch:1,installed:0,inventories:0,inventoryArgs:[],holdInventory:false,inventoryFlights:[],holdSnapshot:false,snapshots:[],submissions:[],events:new Map(),reads:[],hold:false,state:state(),lifecycle:null,powerChanged:null,downloadState:{},downloadListeners:new Set(),
   on(name,fn,includeDispatch){const list=f.events.get(name)||new Set(),listener=event=>includeDispatch?fn(event.detail,event):fn(event.detail);f.events.set(name,list);list.add(listener);return()=>list.delete(listener);},
    emit(detail={}){const event=new CustomEvent('ipc:steam.uiStateChanged',{detail});for(const fn of f.events.get('steam.uiStateChanged')||[])fn(event);},
   inventoryNotice(){const event=new CustomEvent('ipc:gameMedia.inventoryChanged',{detail:{}});for(const fn of f.events.get('gameMedia.inventoryChanged')||[])fn(event);},
   snapshotNotice(){const event=new CustomEvent('ipc:gameMedia.changed',{detail:{}});for(const fn of f.events.get('gameMedia.changed')||[])fn(event);},
   manualRequest(id){f.downloadState={manualUntil:clock+30000,inventoryRequestId:id};for(const fn of f.downloadListeners)fn();},
   invoke:async(command,args,options)=>{
    if(command==='steam.uiState'){check(JSON.stringify(args)==='{}','shared UI reads must remain automatic/cache-only');const r={args,options,live:false};f.reads.push(r);if(f.hold)return new Promise((resolve,reject)=>{
     const signal=options?.signal;
     const clear=()=>{r.live=false;signal?.removeEventListener('abort',abort);};
     const abort=()=>{clear();reject(Error('IPC request retired: steam.uiState'));};
     r.live=true;r.resolve=value=>{clear();resolve(value);};r.reject=error=>{clear();reject(error);};
     if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});
    });return structuredClone(f.state);}
    if(command==='gameMedia.inventory'){f.inventories++;f.inventoryArgs.push(structuredClone(args));if(f.retireInventory)throw new f.IpcRemoteError('media-power-transition');if(f.holdInventory)return new Promise(resolve=>{f.inventoryFlights.push({resolve,signal:options?.signal});f.releaseInventory=()=>resolve([]);});return[];}
    if(command==='gameMedia.snapshot'){const r={signal:options?.signal,args:structuredClone(args)};f.snapshots.push(r);if(f.holdSnapshot)return new Promise((resolve,reject)=>{r.resolve=resolve;r.reject=reject;});return{entries:{},aliases:{}};}
    if(command==='gameMedia.preparationPolicy'&&f.preparationReads)return new Promise((resolve,reject)=>f.preparationReads.push({resolve,reject,args:structuredClone(args),signal:options?.signal}));
    if(command==='gameMedia.background'){f.submissions.push(structuredClone(args));if(f.holdInventorySubmit)return new Promise((resolve,reject)=>{f.inventorySubmit={resolve,reject,signal:options?.signal};});return{};}
    if(command==='gameMedia.watch'){
     if(args.maintenanceWatchTicket){
      const flight={args:structuredClone(args),signal:options?.signal};f.maintenanceCalls.push(flight);
      if(f.holdMaintenance)return new Promise(resolve=>{flight.resolve=resolve;});
      return true;
     }
     f.watchCalls.push(args.enabled);
     f.watchArgs.push(structuredClone(args));
     if(args.enabled&&f.watchFailures>0){f.watchFailures--;throw Error('media watch request or reply lost');}
     if(args.enabled&&f.holdWatch)return new Promise((resolve,reject)=>{
      const abort=()=>reject(Error('media watch request retired'));
      options?.signal?.addEventListener('abort',abort,{once:true});
      f.watchReply=value=>{options?.signal?.removeEventListener('abort',abort);resolve(value);};
      f.watchRequestOptions=options;
     });
     return args.enabled?{watchTicket:'23'}:true;
    }
    throw Error('Forbidden native command '+command);
   }};
  f.watchCalls=[];f.watchArgs=[];f.maintenanceCalls=[];f.watchFailures=0;setup?.(f);
  globalThis[symbol]=f;const module=await import(moduleUrl+'#fixture='+(++fixtureId));
  f.startPowerSource=state=>{f.powerScope=state;f.sourceMode=module.powerSourceMode;return module.startForegroundPowerSourceRefresh(()=>{});};
  f.stop=module.startSharedGameMedia();f.displayHint=()=>module.sharedGameMedia.changed('inventory');f.subscribeMedia=fn=>module.sharedGameMedia.subscribe(fn);f.steamUi=module.steamUi;await flush();beforeBoot?.(f);await advance(30000);await advance(250);return f;
 }
 const definitions=[
  ['shared-source-without-decky',async f=>{check(f.events.get('steam.uiStateChanged')?.size===1,'wallpaper inventory must subscribe to common Steam source');check(!f.events.has('deckySidebar.updated'),'Steam inventory must not depend on Decky status');check(f.reads.length===1&&f.installed===1&&f.inventories===1,'initial shared snapshot and original startup scan are coalesced');}],
  ...[false,true].map(initiallyEnabled=>['startup-passive-hints-off-'+initiallyEnabled,async f=>{
   check(f.idleTimers===0,'OFF retained '+f.idleTimers+' startup inventory timers');
   check(!f.inventories&&!f.installed,'OFF stays idle');
   f.manualRequest('explicit-after-off');await advance(250);
   check(f.inventories===1&&f.installed===1,'manual request after OFF still runs');
   check(f.submissions.at(-1)?.inventoryRequestId==='explicit-after-off','manual submission retains id');
  },f=>{
   if(initiallyEnabled){
    f.enabled=false;window.dispatchEvent(new Event('ui-settings:changed'));
   }
   for(let i=0;i<32;i++){f.displayHint();f.inventoryNotice();}
   f.idleTimers=[...timers.values()].filter(t=>t.delay===30000).length;
  },f=>{f.enabled=initiallyEnabled;}]),
  ['startup-manual-survives-automatic-off',async f=>{
   check(f.inventories===1&&f.installed===1,'one startup manual scan');
   check(f.submissions.at(-1)?.inventoryRequestId==='early-explicit','manual startup ID retained');
  },f=>{
   f.manualRequest('early-explicit');f.downloadState.manualUntil=clock+60000;
   f.enabled=false;window.dispatchEvent(new Event('ui-settings:changed'));
  }],
  ['disable-retires-delayed-passive-inventory',async f=>{
   const count=f.inventories;
   f.displayHint();f.inventoryNotice();
   check(timers.size===1,'one trailing scan is waiting');
   f.enabled=false;window.dispatchEvent(new Event('ui-settings:changed'));
   check(timers.size===0,'OFF cancels a trailing scan before its deadline');
   await advance(12000);
   check(f.inventories===count,'no delayed inventory while OFF');
   f.enabled=true;window.dispatchEvent(new Event('ui-settings:changed'));await advance(250);
   check(f.inventories===count+1,'ON starts one fresh inventory');
   check((f.inventoryArgs.at(-1).originMask&3)===0,'retired page and library hints do not leak into the next scan');
  }],
  ['disabled-downloads-skip-startup-ac-scan',async f=>{
   check(f.acTimers===0,'AC scheduled '+f.acTimers+' startup inventory timers while automatic downloads were OFF');
   check(!f.inventories&&!f.installed,'no startup inventory when downloads are OFF');
  },f=>{
   f.blocked=true;f.powerEpoch++;f.powerChanged(true);
   const before=timerId;
   f.blocked=false;f.powerEpoch++;f.powerChanged(false);
   f.acTimers=[...timers].filter(([id,t])=>id>before&&t.delay===30000).length;
  },f=>{f.enabled=false;}],
  ['disabled-downloads-skip-ac-inventory-timer',async f=>{
   const oldReads=f.reads.length,oldScans=f.inventories;
   f.blocked=true;f.powerEpoch++;f.powerChanged(true);await flush();
   const before=timerId;
   f.blocked=false;f.powerEpoch++;f.powerChanged(false);await flush();
   check(f.reads.length===oldReads&&f.inventories===oldScans,'OFF skips AC Steam and inventory reads');
   check(timerId===before,'OFF should skip AC timers, saw '+JSON.stringify([...timers].filter(([id])=>id>before).map(([,t])=>t.delay)));
   f.manualRequest('ac-explicit');await advance(250);
   check(f.inventories===oldScans+1,'explicit manual inventory remains available');
  },undefined,f=>{f.enabled=false;}],
  ['boot-retains-all-inventory-origins',async f=>{check(f.inventories===1&&f.installed===1,'startup and pre-boot hints issue exactly one full read');origins(f,1|2|8|32);},f=>{f.inventoryNotice();f.displayHint();}],
  ['passive-notices-retain-one-full-trailing-scan',async f=>{const count=f.inventories,installed=f.installed;
   for(const gap of [2000,3000,4000]){await advance(gap);f.inventoryNotice();f.displayHint();await advance(0);}
   check(f.inventories===count&&f.installed===installed,'spaced passive notices must not each rescan');check(timers.size===1,'one pending passive scan');
   await advance(749);check(f.inventories===count,'deadline is not early');await advance(1);
   check(f.inventories===count+1&&f.installed===installed+1,'one trailing scan retains the full request');
   origins(f,1|2);
   await advance(60000);check(f.inventories===count+1&&timers.size===0,'no idle polling');}],
  ['manual-inventory-bypasses-passive-delay',async f=>{const count=f.inventories,installed=f.installed;
   f.inventoryNotice();await advance(0);check(f.inventories===count,'passive request waits');f.manualRequest('manual-fixture');await flush();await advance(0);
   check(f.inventories===count+1&&f.installed===installed+1,'a manual request lifts the gap and keeps the full scan');
   origins(f,1|4);
   check(f.submissions.at(-1)?.inventoryRequestId==='manual-fixture','manual readiness uses exact native ID');
   check(JSON.stringify(f.submissions.at(-1)?.powerScope)==='[1,0,21]','manual scan sends the original shared scope');
   await advance(60000);check(f.inventories===count+1&&timers.size===0,'manual scan consumes the pending hint');}],
  ...[false,true].map(merged=>[merged?'manual-inventory-after-merged-ready':'manual-inventory-after-suspend',async f=>{
   const initial=f.inventories,posts=f.submissions.length;
   f.holdInventory=true;f.manualRequest('manual-recovery');await advance(0);
   check(f.inventories===initial+1,'manual inventory is in flight');
   const old=f.inventoryFlights.at(-1);
   const ready={phase:'ready',generation:1,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   if(!merged)f.lifecycle({...ready,phase:'suspended',hardwareWritesAllowed:false,notificationPending:true});
   f.holdInventory=false;f.lifecycle(ready);await advance(0);
   check(old.signal.aborted,'the new public range retires the old inventory read');
   check(f.inventories===initial+2,'current Ready restarts the original manual inventory without Steam');
   check(f.submissions.length===posts+1&&f.submissions.at(-1)?.inventoryRequestId==='manual-recovery','only the replacement confirms the original batch');
   old.resolve([]);f.lifecycle(ready);await advance(0);
   check(f.submissions.length===posts+1,'late old return and duplicate Ready cannot confirm again');
   f.downloadState.inventoryReadyId='manual-recovery';
   f.lifecycle({...ready,suspendSerial:2,observedNotificationSequence:23});await advance(0);
   check(f.inventories===initial+2,'already confirmed batch is not scanned on another wake');
  },undefined,f=>{f.enabled=false;f.state=state({running:false,mode:'unknown',pid:0,birth:'0'});}]),
  ...['withdrawn','replaced','confirmed','expired'].map(reason=>[`wake-inventory-${reason}-before-read-returns`,async f=>{
   const posts=f.submissions.length;
   const ready={phase:'ready',generation:1,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.lifecycle({...ready,phase:'suspended',hardwareWritesAllowed:false,notificationPending:true});
   f.manualRequest('old-batch');f.holdInventory=true;f.lifecycle(ready);await advance(0);
   const old=f.inventoryFlights.at(-1);check(old&&!old.signal.aborted,'Ready starts the pending inventory read');
   if(reason==='replaced')f.manualRequest('new-batch');
   else if(reason==='confirmed'){f.downloadState.inventoryReadyId='old-batch';for(const fn of f.downloadListeners)fn();}
   else if(reason==='expired')await advance(30001);
   else {f.downloadState.manualUntil=0;for(const fn of f.downloadListeners)fn();}
   old.resolve([{appId:570,name:'Old target',verified:true}]);await advance(0);
   check(f.submissions.length===posts,'obsolete inventory cannot submit targets or confirm after its read returns');
   f.holdInventory=false;
   if(reason==='replaced')f.inventoryFlights.at(-1).resolve([]);else f.manualRequest('new-batch');
   await advance(0);
   check(f.submissions.length===posts+1&&f.submissions.at(-1)?.inventoryRequestId==='new-batch','a new explicit batch can still complete');
  },undefined,f=>{f.enabled=false;f.state=state({running:false,mode:'unknown',pid:0,birth:'0'});}]),
  ['wake-partial-inventory-binds-targets-without-confirming',async f=>{
   const posts=f.submissions.length;
   const ready={phase:'ready',generation:1,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.lifecycle({...ready,phase:'suspended',hardwareWritesAllowed:false,notificationPending:true});
   f.failInstalled=true;f.holdInventory=true;f.manualRequest('partial-batch');f.lifecycle(ready);await advance(0);
   f.inventoryFlights.at(-1).resolve([{appId:570,name:'Available target',verified:true}]);await advance(0);
   const partial=f.submissions.at(-1);
   check(f.submissions.length===posts+1&&partial.targets[0]?.appId===570,'available targets survive the other inventory read failing');
   check(partial.inventoryBatchId==='partial-batch'&&!('inventoryRequestId' in partial),'partial targets bind the batch without confirming it');
   check(JSON.stringify(partial.powerScope)==='[1,1,22]','partial scan sends the same scoped admission');
  },undefined,f=>{f.enabled=false;f.state=state({running:false,mode:'unknown',pid:0,birth:'0'});}],
  ...['publication','notice'].map(kind=>[`manual-inventory-repairs-retired-${kind}`,async f=>{
   const posts=f.submissions.length,reads=f.inventories;
   const initial=f.powerSnapshot;
   const next={...initial,publicationRevision:7,...(kind==='notice'?{observedNotificationSequence:22}:{})};
   f.retireInventory=kind==='publication';f.holdInventory=kind==='notice';
   f.manualRequest('wake-inventory');await advance(0);
   check(f.inventories===reads+1&&f.submissions.length===posts,'original batch remains pending after its first read');
   f.retireInventory=false;f.holdInventory=false;
   f.lifecycle(next);await advance(0);
   if(kind==='notice'){
    const old=f.inventoryFlights.at(-1);
    check(old.signal.aborted&&f.inventories===reads+2,'advanced notice replaces the held manual read before it settles');
    old.resolve([]);await advance(0);
   }
   check(f.inventories===reads+2&&f.submissions.length===posts+1,'new Ready repairs the existing manual batch exactly once');
   check(f.submissions.at(-1)?.inventoryRequestId==='wake-inventory','replacement uses the original request identity');
   f.lifecycle({...next,publicationRevision:8,observedNotificationSequence:23});await advance(0);
   check(f.inventories===reads+2&&f.submissions.length===posts+1,'a submitted batch stays deduplicated on the next Ready');
  },f=>f.lifecycle({...f.powerSnapshot,publicationRevision:6}),f=>{f.enabled=false;f.state=state({running:false,mode:'unknown',pid:0,birth:'0'});}]),
  ['advanced-notice-keeps-submitted-manual-inventory',async f=>{
   const reads=f.inventories,posts=f.submissions.length;
   f.holdInventorySubmit=true;f.manualRequest('submitted-batch');await advance(0);
   check(f.inventorySubmit&&f.submissions.length===posts+1,'original batch has reached submission');
   const submit=f.inventorySubmit;
   f.lifecycle({...f.powerSnapshot,publicationRevision:7,observedNotificationSequence:22});await advance(0);
   check(!submit.signal.aborted&&f.inventories===reads+1&&f.submissions.length===posts+1,'advanced notice does not replay a batch with a pending submit reply');
   submit.resolve({});await advance(0);
   check(f.submissions.length===posts+1,'late submit reply leaves exactly one submission');
  },f=>f.lifecycle({...f.powerSnapshot,publicationRevision:6}),f=>{f.enabled=false;f.state=state({running:false,mode:'unknown',pid:0,birth:'0'});}],
  ['native-power-retirement-is-not-a-partial-inventory',async f=>{
   const posts=f.submissions.length,reads=f.inventories;
   f.retireInventory=true;f.manualRequest('retired-native-read');await advance(0);
   check(f.inventories===reads+1&&f.submissions.length===posts,'Native retirement must not submit installed partial or confirm a batch');
   f.retireInventory=false;f.manualRequest('new-native-read');await advance(0);
   check(f.submissions.length===posts+1&&f.submissions.at(-1)?.inventoryRequestId==='new-native-read','fresh explicit read can confirm normally');
  },undefined,f=>{f.enabled=false;f.state=state({running:false,mode:'unknown',pid:0,birth:'0'});}],
  ...['refused','partial','replaced'].map(kind=>['dc-submit-preserves-recovery-'+kind,async f=>{
   const posts=f.submissions.length;
   f.failInstalled=f.holdInventory=kind==='partial';f.holdInventorySubmit=true;
   f.manualRequest('original');await advance(0);
   if(kind==='partial'){
    f.holdInventory=false;
    f.inventoryFlights.at(-1).resolve([{appId:570,name:'Available target',verified:true}]);await advance(0);
   }
   const submit=f.inventorySubmit;
   check(submit&&f.submissions.at(-1)?.[kind==='partial'?'inventoryBatchId':'inventoryRequestId']==='original','original submission kind');
   f.blocked=true;f.powerEpoch++;f.powerChanged(true);await flush();
   f.failInstalled=false;f.holdInventorySubmit=false;
   f.blocked=false;f.powerEpoch++;f.powerChanged(false);await advance(250);
   if(kind==='replaced')f.manualRequest('replacement');
   if(kind==='refused')submit.reject(Error('media-power-transition'));else submit.resolve(null);
   await advance(250);await advance(250);
   check(f.submissions.length===posts+2,'one successor is still owed');
   check(f.submissions.at(-1)?.inventoryRequestId===(kind==='replaced'?'replacement':'original'),'only current complete batch is confirmed');
  },undefined,f=>{f.enabled=false;}]),
  ['dc-preserves-already-submitted-manual-inventory',async f=>{
   const reads=f.inventories,posts=f.submissions.length;
   f.holdInventorySubmit=true;f.manualRequest('dc-submitted');await advance(0);
   const submit=f.inventorySubmit;
   check(submit&&f.submissions.length===posts+1,'manual inventory submitted');
   f.blocked=true;f.powerEpoch++;f.powerChanged(true);await flush();
   f.blocked=false;f.powerEpoch++;f.powerChanged(false);await advance(250);
   check(!submit.signal.aborted&&f.inventories===reads+1,'already submitted batch remains owned');
   f.holdInventorySubmit=false;submit.resolve({});await advance(250);
   check(f.submissions.length===posts+1,'AC cannot resubmit the same batch before status publication');
  },undefined,f=>{f.enabled=false;}],
  ['dc-retires-manual-read-before-ac-recovery',async f=>{
   const posts=f.submissions.length,reads=f.inventories;
   f.holdInventory=true;f.manualRequest('dc-interrupted');await advance(0);
   const old=f.inventoryFlights.at(-1);
   check(old&&!old.signal.aborted,'original manual read active');
   f.blocked=true;f.powerEpoch++;f.powerChanged(true);await flush();
   check(old.signal.aborted,'DC retires pre-submit inventory read');
   f.holdInventory=false;f.blocked=false;f.powerEpoch++;f.powerChanged(false);await advance(250);
   check(f.inventories===reads+2,'AC does not wait for the stale reply');
   check(f.submissions.length===posts+1&&f.submissions.at(-1)?.inventoryRequestId==='dc-interrupted','one current confirmation');
   old.resolve([]);await advance(10000);
   check(f.submissions.length===posts+1&&f.inventories===reads+2,'late reply cannot duplicate the recovery');
  },undefined,f=>{f.enabled=false;}],
  ['pending-passive-inventory-does-not-run-on-dc',async f=>{const count=f.inventories;f.displayHint();await advance(0);check(timers.size===1,'one passive timer');
   f.blocked=true;f.powerEpoch++;f.powerChanged(true);
   check(timers.size===0,'DC cancels the pending timer immediately');
   await advance(10000);
   check(f.inventories===count&&timers.size===0,'pending passive work cannot read during power withdrawal');
   f.blocked=false;f.powerEpoch++;f.powerChanged(false);await advance(0);
   check(f.inventories===count+1,'power recovery performs the existing read');origins(f,16);}],
  ['origins-arriving-during-read-stay-with-successor',async f=>{const count=f.inventories,installed=f.installed;
   f.holdInventory=true;f.state=state({mode:'desktop'});f.emit();await flush();await advance(250);
   check(f.inventories===count+1&&f.installed===installed,'mode change starts the existing local-only read');origins(f,256);
   f.inventoryNotice();f.displayHint();await advance(500);check(f.inventories===count+1,'no parallel read for new origins');origins(f,256);
   f.holdInventory=false;f.releaseInventory();await flush();await advance(9500);
   check(f.inventories===count+2&&f.installed===installed+1,'one trailing full read retains hints');origins(f,1|2);}],
  ['stable-source-coalesces-event-burst',async f=>{const count=f.inventories,installed=f.installed,start=f.reads.length;f.hold=true;for(let n=0;n<1000;n++)f.emit();check(f.reads.length===start+1,'only one shared read is in flight per burst');f.reads.at(-1).resolve(f.state);await flush();await advance(fallbackGap-1);check(f.reads.length===start+1,'successor waits for the original shared read deadline');await advance(1);check(f.reads.length===start+2,'one bounded successor covers events during read');f.reads.at(-1).resolve(f.state);await flush();await advance(500);check(f.inventories===count&&f.installed===installed,'stable shared facts must not rescan media or native manifests');}],
  ['account-change-without-process-change',async f=>{const count=f.inventories,installed=f.installed;f.state=state({observedAccount:18});f.emit();await flush();await advance(250);check(f.inventories===count+1&&f.installed===installed,'current UI account change refreshes only account media inventory');origins(f,64);}],
  ['same-pid-new-birth-refreshes-installed',async f=>{const count=f.inventories,installed=f.installed;f.state=state({birth:'67890'});f.emit();await flush();await advance(0);check(f.inventories===count+1&&f.installed===installed+1,'new Steam process identity refreshes native inventory');origins(f,32);}],
  ['late-source-read-cannot-scan-old-account',async f=>{const count=f.inventories;f.hold=true;f.emit();const old=f.reads.at(-1);f.emit();old.resolve(state({observedAccount:99}));await flush();await advance(fallbackGap);check(f.inventories===count,'superseded shared response must not scan inventory');f.reads.at(-1).resolve(state({observedAccount:18}));await flush();await advance(250);check(f.inventories===count+1,'latest shared response alone refreshes inventory');}],
   ['unknown-recovers-from-next-shared-signal',async f=>{
    const count=f.inventories,installed=f.installed;
    const unknown=state({mode:'unknown',reason:'shared-mode-pending'});
    const publish=(extra={})=>f.emit({mediaStateV1:state({reason:'published-media-notice',...extra})});
    f.state=unknown;f.emit();await flush();await advance(250);
    check(f.inventories===count,'Unknown cannot authorize a replacement account inventory');
    f.state=state();f.emit();await flush();await advance(fallbackGap-250);await advance(250);
    check(f.inventories===count,'same-context revalidation must not start a second inventory inside the passive gap');
    await advance(4499);check(f.inventories===count,'same-context refresh does not run before the passive deadline');
    await advance(1);
    check(f.inventories===count+1&&f.installed===installed,'same identity still refreshes on the public source event without an installed-game rescan');origins(f,512);
    await advance(250);
    // Replay the Win5 five-second cadence using the two public notice forms.
    for(let n=0;n<8;n++){
     f.state=unknown;f.emit();await flush();publish();
     if(n===7)f.displayHint();
     await advance(250);await advance(fallbackGap-250);
    }
    assert.equal(f.inventories-count-1,4,'eight same-context confirmations coalesce into four local scans');checks++;
    origins(f,2|512);
    await advance(64); // Settle the final automatic inventory admission.
    check(f.installed===installed&&timers.size===0,'settling same-context inventory leaves no installed scan or idle timer');
    f.state=unknown;f.emit();await flush();publish();publish({observedAccount:18});await advance(250);
    check(f.inventories===count+6&&f.installed===installed,'a real account change lifts a pending same-context delay');origins(f,64|512);
   }],
  ['document-reentry-refreshes-local-only',async f=>{const count=f.inventories,installed=f.installed;f.state=state({modeEpoch:'document-b:1'});f.emit();await flush();await advance(250);check(f.inventories===count+1&&f.installed===installed,'new verified UI document refreshes local inventory only');origins(f,128);}],
  ['coalesced-ready-retires-inventory-and-snapshot',async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.holdInventory=f.holdSnapshot=true;f.state=state({mode:'desktop'});f.emit();f.snapshotNotice();await flush();await advance(250);
   const oldInventory=f.inventoryFlights.at(-1),oldSnapshot=f.snapshots.at(-1),beforeReads=f.reads.length,beforeSubmissions=f.submissions.length;
   const changes=[];const record=e=>changes.push(e.detail);window.addEventListener('game-media:changed',record);
   try{
    f.lifecycle(ready);await flush();await advance(250);
    check(f.reads.length===beforeReads+1,'Ready with a new suspend serial revalidates Steam once');
    check(f.observeSuspendSerial&&oldInventory.signal?.aborted&&oldSnapshot.signal?.aborted,'public scope retires both old requests');
    const currentInventory=f.inventoryFlights.at(-1),currentSnapshot=f.snapshots.at(-1);
    check(currentInventory!==oldInventory&&currentSnapshot!==oldSnapshot,'fresh inventory and snapshot start while old reads are still held');
    oldInventory.resolve([{appId:999,name:'stale',verified:true}]);oldSnapshot.resolve({entries:{stale:{key:'old',bindingRevision:1}},aliases:{}});
    await flush();check(f.submissions.length===beforeSubmissions&&changes.length===0,'late old results cannot submit or publish');
    currentInventory.resolve([{appId:570,name:'current',verified:true}]);currentSnapshot.resolve({entries:{fresh:{key:'fresh',bindingRevision:1}},aliases:{}});
    await advance(0);await advance(63);
    check(f.submissions.length===beforeSubmissions,'fresh automatic inventory waits for the admission window');
    await advance(1);check(f.submissions.length===beforeSubmissions+1&&f.submissions.at(-1).targets[0].appId===570&&changes.length===1&&changes[0].key==='fresh','fresh results complete exactly once');
    const stable=[f.reads.length,f.inventories,f.snapshots.length];f.lifecycle(ready);f.lifecycle({...ready,suspendSerial:0});await advance(60000);
    check(stable.join() === [f.reads.length,f.inventories,f.snapshots.length].join(),'duplicate or old serial cannot replay work');
   }finally{window.removeEventListener('game-media:changed',record);}
  }],
  ['snapshot-publication-rechecks-public-scope-before-owner-callback',async f=>{
   f.holdSnapshot=true;
   const changes=[],listener=e=>changes.push(e.detail.key);
   window.addEventListener('game-media:changed',listener);
   try{
    const original={...f.powerSnapshot},first=f.snapshots.length;
    f.snapshotNotice();await flush();const old=f.snapshots.at(-1);
    check(f.snapshots.length===first+1&&JSON.stringify(old.args.powerScope)==='[1,0,21]','snapshot dispatch carries the observed streaming scope');
    f.powerSnapshot={...original,admissionRevision:1};
    old.resolve({entries:{old:{key:'old',bindingRevision:1,ready:true}},aliases:{'old-alias':'old'}});await flush();
    check(!old.signal.aborted&&changes.length===0,'same-wire readmission before owner callback rejects old aliases and entries');
    f.powerSnapshot={...original,scopeReadbackPending:true};
    f.snapshotNotice();await flush();
    check(f.snapshots.length===first+1,'pending public readback does not post a snapshot');
    f.powerSnapshot={...original,admissionRevision:2,observedNotificationSequence:22};
    f.snapshotNotice();await flush();const fresh=f.snapshots.at(-1);
    check(fresh!==old&&JSON.stringify(fresh.args.powerScope)==='[1,0,22]','new explicit observation owns a fresh snapshot');
    const advanceScope=e=>{if(e.detail.key==='fresh')f.powerSnapshot={...f.powerSnapshot,scopeReadbackPending:true};};
    window.addEventListener('game-media:changed',advanceScope);
    try{fresh.resolve({entries:{fresh:{key:'fresh',bindingRevision:1},staleTail:{key:'stale-tail',bindingRevision:1}},aliases:{}});await flush();}
    finally{window.removeEventListener('game-media:changed',advanceScope);}
    check(changes.join(',')==='fresh','public withdrawal during first publication stops the remaining entries');
   }finally{window.removeEventListener('game-media:changed',listener);}
  }],
  ['same-scope-ready-replaces-held-media-snapshot',async f=>{
   f.holdSnapshot=true;
   const changes=[],record=e=>changes.push(e.detail.key);
   window.addEventListener('game-media:changed',record);
   try{
    f.lifecycle({...f.powerSnapshot,publicationRevision:21});
    f.snapshotNotice();await flush();
    const old=f.snapshots.at(-1),count=f.snapshots.length,watches=f.watchCalls.length;
    const ready={...f.powerSnapshot,publicationRevision:22};
    f.lifecycle(ready);await flush();
    const current=f.snapshots.at(-1);
    check(f.snapshots.length===count+1&&old.signal.aborted,'current Ready must read before the old snapshot returns');
    f.lifecycle(ready);await flush();
    check(f.snapshots.length===count+1&&f.watchCalls.length===watches,'duplicate Ready must preserve the current read and watch');
    current.resolve({entries:{fresh:{key:'fresh',bindingRevision:1}},aliases:{}});await flush();
    old.resolve({entries:{stale:{key:'stale',bindingRevision:2}},aliases:{'stale-alias':'stale'}});await flush();
    check(changes.join(',')==='fresh','retired snapshot must not publish stale aliases or media');
   }finally{window.removeEventListener('game-media:changed',record);}
  }],
  ['reentrant-ready-survives-old-suspend-cleanup',async f=>{
   const ready={phase:'ready',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.holdInventory=f.holdSnapshot=true;f.snapshotNotice();await flush();
   const old=f.snapshots.at(-1),changes=[];
   const record=e=>changes.push(e.detail.key);
   window.addEventListener('game-media:changed',record);
   try{
    old.signal.addEventListener('abort',()=>f.lifecycle(ready),{once:true});
    f.lifecycle({...ready,phase:'suspending',hardwareWritesAllowed:false});await flush();await advance(250);
    const current=f.snapshots.at(-1),inventory=f.inventoryFlights.at(-1);
    check(old.signal.aborted&&current!==old&&!current.signal.aborted,'new Ready retains its snapshot after old suspend cleanup');
    check(inventory&&!inventory.signal.aborted,'new Ready retains its inventory scan after old suspend cleanup');
    old.resolve({entries:{old:{key:'old',bindingRevision:1}},aliases:{}});
    current.resolve({entries:{fresh:{key:'fresh',bindingRevision:1}},aliases:{}});
    inventory.resolve([]);await flush();
    check(changes.join()==='fresh','only the current snapshot publishes');
   }finally{window.removeEventListener('game-media:changed',record);}
  }],
  ['reentrant-suspend-stops-old-snapshot-publication',async f=>{
   const sleep={phase:'suspended',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:false,notificationPending:true};
   f.holdSnapshot=true;f.snapshotNotice();await flush();
   const old=f.snapshots.at(-1),changes=[];
   const record=e=>{changes.push(e.detail.key);if(e.detail.key==='first')f.lifecycle(sleep);};
   window.addEventListener('game-media:changed',record);
   try{
    old.resolve({entries:{first:{key:'first',bindingRevision:1},second:{key:'second',bindingRevision:1}}});await flush();
    check(old.signal.aborted&&changes.join()==='first','reentrant suspend retires the unread tail of the old snapshot');
    f.lifecycle({...sleep,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:23});await flush();
    const next=f.snapshots.at(-1);check(next!==old,'new Ready reads a fresh snapshot');
    next.resolve({entries:{second:{key:'second',bindingRevision:1}}});await flush();
    check(changes.join()==='first,second','the current owner publishes the previously retired row once');
   }finally{window.removeEventListener('game-media:changed',record);}
  }],
  ['reentrant-suspend-stops-old-alias-publication',async f=>{
   const sleep={phase:'suspended',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:false,notificationPending:true};
   f.holdSnapshot=true;f.snapshotNotice();await flush();
   const old=f.snapshots.at(-1),changes=[];
   const record=e=>{changes.push(e.detail.key);if(e.detail.key==='alias-first')f.lifecycle(sleep);};
   window.addEventListener('game-media:changed',record);
   try{
    const snapshot={aliases:{'alias-first':'first','alias-second':'second'},entries:{second:{key:'second',bindingRevision:1}}};
    old.resolve(snapshot);await flush();
    check(old.signal.aborted&&changes.join()==='alias-first','retired snapshot stops before the next alias or asset');
    f.lifecycle({...sleep,phase:'ready',hardwareWritesAllowed:true,notificationPending:false,observedNotificationSequence:23});await flush();
    const next=f.snapshots.at(-1);check(next!==old,'current scope reads its own snapshot');
    next.resolve(snapshot);await flush();
    check(changes.join()==='alias-first,alias-second,second','the current snapshot delivers only the unpublished alias and asset');
   }finally{window.removeEventListener('game-media:changed',record);}
  }],
  ['notification-advance-retires-held-media-snapshot',async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.holdSnapshot=true;f.snapshotNotice();await flush();
   const held=f.snapshots.at(-1),reads=f.snapshots.length,steam=f.reads.length,watches=f.watchCalls.length;
   const changes=[];const record=e=>changes.push(e.detail.key);window.addEventListener('game-media:changed',record);
   try{
    f.publishNotice(ready);await flush();
    held.resolve({entries:{old:{key:'retired',bindingRevision:1}},aliases:{}});await flush();
    check(changes.length===0,'a pre-notification snapshot may not publish a stale asset change');
    check(held.signal?.aborted&&f.snapshots.length===reads+1,'the current scope owns one replacement without waiting for the old read');
    const replacement=f.snapshots.at(-1);
    check(JSON.stringify(held.args.powerScope)==='[1,0,21]'&&JSON.stringify(replacement.args.powerScope)==='[1,0,22]','queued snapshot carries its own notification sequence on the wire');
    f.publishNotice(ready);f.publishNotice({...ready,observedNotificationSequence:21});await flush();
    check(!replacement.signal.aborted&&f.snapshots.length===reads+1,'duplicate and older notices cannot replace the new read');
    replacement.resolve({entries:{current:{key:'current',bindingRevision:2}},aliases:{}});await flush();
    check(changes.join() === 'current','only the new scope may publish its asset change');
    f.publishNotice({...ready,observedNotificationSequence:23});await advance(60000);
    check(f.snapshots.length===reads+1&&f.reads.length===steam&&f.watchCalls.length===watches,'a healthy notice schedules no snapshot, Steam scan or watcher registration');
   }finally{window.removeEventListener('game-media:changed',record);}
  }],
  ['ready-recheck-repairs-failed-media-snapshot',async f=>{
   const ready={phase:'ready',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   const sleep={...ready,phase:'suspended',hardwareWritesAllowed:false,notificationPending:true};
   f.holdSnapshot=true;f.lifecycle(sleep);f.lifecycle(ready);await flush();
   const held=f.snapshots.at(-1),reads=f.snapshots.length;
   held.reject(Error('wake snapshot reply lost'));await flush();
   f.publishNotice(ready);f.confirmReady({...ready,observedNotificationSequence:21});await advance(60000);
   check(f.snapshots.length===reads,'duplicates, stale confirmations and time alone do not retry');
   const writes=f.submissions.length;
   f.confirmReady(ready);f.confirmReady(ready);await flush();
   check(f.snapshots.length===reads+1,'same-scope accepted read repairs the lost snapshot once');
   const changes=[],record=e=>changes.push(e.detail.key);
   window.addEventListener('game-media:changed',record);
   try{
    f.snapshots.at(-1).resolve({entries:{restored:{key:'restored',bindingRevision:1}},aliases:{}});await flush();
    f.confirmReady(ready);await advance(60000);
    check(changes.join()==='restored','the repaired snapshot publishes the current asset once');
    check(f.snapshots.length===reads+1&&f.submissions.length===writes,'success clears the repair without replaying writes');
   }finally{window.removeEventListener('game-media:changed',record);}
  },undefined,f=>{f.enabled=false;}],
  ['new-ready-notification-repairs-failed-media-snapshot',async f=>{
   const ready={phase:'ready',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.holdSnapshot=true;f.lifecycle({...ready,phase:'suspended',hardwareWritesAllowed:false,notificationPending:true});
   f.lifecycle(ready);await flush();
   const reads=f.snapshots.length,writes=f.submissions.length;
   f.snapshots.at(-1).reject(Error('wake snapshot reply lost'));await flush();
   f.publishNotice(ready);await flush();
   check(f.snapshots.length===reads,'duplicate Ready does not retry a failed snapshot');
   const current={...ready,observedNotificationSequence:23};
   f.publishNotice(current);await flush();
   check(f.snapshots.length===reads+1,'a higher Ready notification sequence must recover the failed snapshot');
   const changes=[],record=e=>changes.push(e.detail.key);
   window.addEventListener('game-media:changed',record);
   try{
    f.snapshots.at(-1).resolve({entries:{restored:{key:'restored',bindingRevision:1}},aliases:{}});await flush();
    f.publishNotice(ready);f.publishNotice(current);f.publishNotice({...current,observedNotificationSequence:24});await advance(60000);
    check(changes.join()==='restored'&&f.snapshots.length===reads+1&&f.submissions.length===writes,'confirmed snapshot stays idle and recovery does not replay writes');
   }finally{window.removeEventListener('game-media:changed',record);}
  },undefined,f=>{f.enabled=false;}],
  ['ready-recheck-in-flight-media-snapshot-is-bounded',async f=>{
   f.holdSnapshot=true;f.snapshotNotice();await flush();
   const held=f.snapshots.at(-1),reads=f.snapshots.length;
   f.confirmReady();f.confirmReady();await flush();
   check(f.snapshots.length===reads,'confirmation coalesces with a pending snapshot');
   held.reject(Error('snapshot failed after confirmation'));await flush();
   check(f.snapshots.length===reads+1,'in-flight confirmation is retained across the failure');
   f.confirmReady();f.confirmReady();await flush();
   check(f.snapshots.length===reads+1,'confirmations cannot overlap an active repair');
   f.snapshots.at(-1).reject(Error('repair also failed'));await flush();await advance(60000);
   check(f.snapshots.length===reads+1,'a failed repair does not poll or replay in-flight confirmations');
   const writes=f.submissions.length;
   f.confirmReady();f.confirmReady();await flush();
   check(f.snapshots.length===reads+2,'a later public confirmation must recover a previously failed repair');
   f.snapshots.at(-1).resolve({entries:{recovered:{key:'recovered',bindingRevision:1}},aliases:{}});await flush();
   f.confirmReady();await advance(60000);
   check(f.snapshots.length===reads+2&&f.submissions.length===writes,'a successful repair clears the debt without replaying writes');
   const next={phase:'ready',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.lifecycle(next);const retired=f.snapshots.at(-1);f.confirmReady(next);
   f.lifecycle({...next,phase:'suspended',hardwareWritesAllowed:false,notificationPending:true});
   retired.reject(Error('retired snapshot'));await advance(60000);
   check(retired.signal?.aborted&&f.snapshots.length===reads+3,'suspend cancels the held confirmation before the old reply');
  }],
  ['preparation-observer-suspend-keeps-current-download-policy',async f=>{
   const ready={phase:'ready',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   const reads=f.preparationReads,reasons=f.preparationReasons;
   check(reads.length===1,'initial Ready owns one capacity read');
   let suspended=false;
   const off=f.subscribeMedia(reason=>{
    if(reason!=='policy'||suspended)return;
    suspended=true;f.lifecycle({...ready,phase:'suspended',notificationPending:true,hardwareWritesAllowed:false});
   });
   try{
    const before=reasons.length;
    reads[0].resolve({blockedReason:'media-disk-space-low'});await flush();
    check(suspended,'the old capacity projection must synchronously deliver Suspend');
    check(reasons.slice(before).join()==='media-power-transition','old capacity callback overwrote the suspension policy');
    await advance(5000);
    check(reads.length===1,'suspended owner must not start another capacity read');
    f.lifecycle(ready);await advance(250);
    check(reads.length===2,'current Ready must start one fresh capacity read');
    reads[1].resolve({blockedReason:'media-disk-space-low'});await flush();
    check(reasons.at(-1)==='media-disk-space-low','current Ready can apply confirmed capacity');
   }finally{off();}
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['preparation-publication-turnover-replaces-inflight-read',async f=>{
   const reads=f.preparationReads,reasons=f.preparationReasons;
   const before=reasons.length,old=reads[0];
   check(reads.length===1,'initial Ready owns one capacity read');
   const next={...f.powerSnapshot,publicationRevision:7};
   f.lifecycle(next);await advance(250);
   check(old.signal.aborted&&reads.length===2,'new Ready retires the old read and posts a successor before its reply');
   check(reads[1].args.powerPublicationRevision===7,'successor carries current Ready publication on the wire');
   old.resolve({blockedReason:'media-disk-space-low'});await flush();
   check(reasons.length===before,'late reply cannot publish old capacity');
   reads[1].resolve({blockedReason:'media-cache-budget-full'});await flush();
   check(reasons.slice(before).join()==='media-cache-budget-full','successor alone updates capacity');
   f.lifecycle({...next,publicationRevision:8});await advance(1000);
   check(reads.length===2,'settled capacity does not reread on publication churn');
  },f=>f.lifecycle({...f.powerSnapshot,publicationRevision:6}),f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['preparation-reply-rechecks-public-scope-before-owner-callback',async f=>{
   const reads=f.preparationReads,reasons=f.preparationReasons;
   const initial={...f.powerSnapshot};
   check(reads.length===1,'initial Ready posts a capacity read');
   const before=reasons.length,next={...initial,observedNotificationSequence:22};
   f.powerSnapshot=next;
   reads[0].resolve({blockedReason:'media-disk-space-low'});await flush();
   check(!reads[0].signal.aborted&&reasons.length===before,'superseded reply cannot project capacity before the owner callback');
   f.publishNotice(next);await advance(250);
   check(reads.length===2,'current notice starts one successor capacity read');
   const last={...next,observedNotificationSequence:23};
   const off=f.subscribeMedia(reason=>{if(reason==='policy')f.powerSnapshot=last;});
   try{reads[1].resolve({blockedReason:'media-cache-budget-full'});await flush();}finally{off();}
   check(reasons.length===before,'withdrawal while notifying preparation listeners blocks download policy forwarding');
   f.publishNotice(last);await advance(250);
   check(reads.length===3,'later admitted notice replaces the interrupted projection');
   reads[2].resolve({blockedReason:'media-disk-space-low'});await flush();
   check(reasons.slice(before).join()==='media-disk-space-low','fresh result alone reaches the download policy');
   await advance(60000);check(reads.length===3,'no new idle retry loop');
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['notification-advance-recovers-exhausted-preparation-read',async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   const reads=f.preparationReads,reasons=f.preparationReasons;
   check(reads.length===1,'initial Ready owns one capacity read');
   reads[0].reject(Error('first capacity read failed'));await flush();await advance(250);
   check(reads.length===2,'original Ready still owns one retry');
   reads[1].reject(Error('second capacity read failed'));await flush();await advance(60000);
   check(reads.length===2&&reasons.at(-1)==='capacity-unavailable','an idle failed read stays denied without polling');
   f.publishNotice({...ready,observedNotificationSequence:21});await advance(250);
   check(reads.length===2,'a duplicate observation cannot renew the exhausted read');
   f.publishNotice(ready);await advance(250);
   check(reads.length===3,'a newer admitted observation must replace the exhausted capacity read');
   reads[2].resolve({blockedReason:'media-disk-space-low'});await flush();
   check(reasons.at(-1)==='media-disk-space-low','only fresh capacity evidence replaces the unknown policy');
   f.publishNotice({...ready,observedNotificationSequence:23});await advance(60000);
   check(reads.length===3,'a confirmed capacity result stays idle across subsequent notices');
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['confirmed-ready-repairs-exhausted-preparation-once',async f=>{
   const reads=f.preparationReads,reasons=f.preparationReasons;
   reads[0].reject(Error('first capacity read failed'));await flush();await advance(250);
   reads[1].reject(Error('second capacity read failed'));await flush();
   f.confirmReady();f.confirmReady();await advance(250);
   check(reads.length===3,'same-scope confirmed Ready must repair exhausted capacity once');
   f.confirmReady();await advance(1000);
   check(reads.length===3&&!reads[2].signal.aborted,'confirmation during repair cannot overlap the active read');
   reads[2].reject(Error('confirmed repair failed'));await flush();
   await advance(60000);
   check(reads.length===3&&reasons.at(-1)==='capacity-unavailable','failed confirmation does not start polling or consume an earlier duplicate');
   f.confirmReady();f.confirmReady();await advance(250);
   check(reads.length===4,'a later public confirmation must continue the failed capacity read once');
   reads[3].resolve({blockedReason:'media-disk-space-low'});await flush();
   f.confirmReady();await advance(60000);
   check(reads.length===4&&reasons.at(-1)==='media-disk-space-low','current capacity settles once and clears the retry debt');
   f.lifecycle({phase:'suspended',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:false});
   f.confirmReady();await advance(1000);
   check(reads.length===4&&reasons.at(-1)==='media-power-transition','retired Ready cannot revive suspended capacity');
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['new-notice-retires-capacity-repair-confirmation',async f=>{
   const reads=f.preparationReads,reasons=f.preparationReasons;
   const next={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   reads[0].reject(Error('first read failed'));await flush();await advance(250);
   reads[1].reject(Error('wake retry failed'));await flush();
   f.confirmReady();await advance(250);
   check(reads.length===3,'old scope started a confirmed repair');
   f.publishNotice(next);await advance(250);
   check(reads[2].signal.aborted&&reads.length===4,'new receipt replaces the old repair');
   f.confirmReady();f.confirmReady(next);f.confirmReady(next);
   reads[2].resolve({});await flush();
   reads[3].reject(Error('replacement read failed'));await flush();await advance(250);
   check(reads.length===5,'current Ready confirmation survives failure of the replacement read');
   reads[4].resolve({blockedReason:'media-disk-space-low'});await flush();await advance(60000);
   check(reads.length===5&&reasons.at(-1)==='media-disk-space-low'&&timers.size===0,'the new repair settles once with no polling');
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['confirmed-ready-before-first-capacity-reply',async f=>{
   const reads=f.preparationReads,reasons=f.preparationReasons;
   f.confirmReady();f.confirmReady();await advance(1000);
   check(reads.length===1&&!reads[0].signal.aborted,'confirmation must not overlap or retire the first read');
   reads[0].reject(Error('first capacity read failed'));await flush();await advance(250);
   check(reads.length===2,'the original wake retry keeps its slot');
   reads[1].reject(Error('final capacity read failed'));await flush();await advance(250);
   check(reads.length===3,'one confirmation during the first read survives both read failures');
   reads[2].resolve({blockedReason:'media-disk-space-low'});await flush();await advance(60000);
   check(reads.length===3&&reasons.at(-1)==='media-disk-space-low','the confirmed read settles once without polling or bypassing capacity');
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['confirmed-ready-before-successful-first-capacity-reply',async f=>{
   const reads=f.preparationReads,reasons=f.preparationReasons;
   f.confirmReady();reads[0].resolve({blockedReason:'media-disk-space-low'});await flush();await advance(60000);
   check(reads.length===1&&reasons.at(-1)==='media-disk-space-low','success clears the retained confirmation without another read');
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['confirmed-ready-before-final-capacity-reply',async f=>{
   const reads=f.preparationReads,reasons=f.preparationReasons;
   reads[0].reject(Error('first capacity read failed'));await flush();await advance(250);
   check(reads.length===2,'final wake capacity read is in flight');
   f.confirmReady();f.confirmReady();await advance(1000);
   check(reads.length===2&&!reads[1].signal.aborted,'confirmation must not overlap or retire the final read');
   reads[1].reject(Error('final capacity reply was lost'));await flush();await advance(250);
   check(reads.length===3,'retain early same-scope confirmation for one failed-read continuation');
   reads[2].resolve({blockedReason:'media-disk-space-low'});await flush();
   f.confirmReady();await advance(60000);
   check(reads.length===3&&reasons.at(-1)==='media-disk-space-low','confirmed capacity settles once without polling or relaxing storage admission');
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['new-suspend-cancels-exhausted-preparation-readmission',async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   const reads=f.preparationReads,reasons=f.preparationReasons;
   reads[0].reject(Error('first capacity read failed'));await flush();await advance(250);
   reads[1].reject(Error('second capacity read failed'));await flush();
   f.publishNotice(ready);
   f.lifecycle({...ready,phase:'suspended',generation:2,suspendSerial:1,observedNotificationSequence:23,hardwareWritesAllowed:false});
   f.publishNotice(ready);await advance(60000);
   check(reads.length===2&&reasons.at(-1)==='media-power-transition','new suspend cancels queued readmission and old Ready cannot revive it');
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['notification-advance-retires-held-preparation-read',async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   const reads=f.preparationReads,reasons=f.preparationReasons;
   check(reads.length===1&&reasons.at(-1)==='capacity-unavailable','original wake started one unresolved capacity read');
   const old=reads[0],before=reasons.length;
   f.publishNotice(ready);await advance(250);
   old.resolve({});await flush();
   check(reasons.length===before,'a pre-notification capacity reply must not release the current policy');
   check(old.signal?.aborted&&reads.length===2,'the current scope must replace the read without waiting');
   const current=reads[1];
   f.publishNotice(ready);f.publishNotice({...ready,observedNotificationSequence:21});await advance(250);
   check(!current.signal.aborted&&reads.length===2,'duplicate or older notices cannot retire the replacement');
   current.reject(Error('current wake read failed'));await flush();await advance(250);
   check(reads.length===3,'retirement must preserve the original wake-read retry');
   reads[2].resolve({blockedReason:'media-disk-space-low'});await flush();
   check(reasons.at(-1)==='media-disk-space-low','only current capacity may change admission');
   f.publishNotice({...ready,observedNotificationSequence:23});await advance(60000);
   check(reads.length===3&&timers.size===0,'a healthy notification must not start a capacity read or polling');
   const stopSource=f.startPowerSource({...ready,observedNotificationSequence:23});
   const source=(notice,revision,ac,name='power.sourceChanged')=>{for(const fn of f.events.get(name)||[])fn(new CustomEvent('ipc:'+name,{detail:{known:true,ac,generation:1,suspendSerial:0,observedNotificationSequence:notice,revision}}));};
   try{
    source(22,4,false);await advance(250);
    check(f.sourceMode.value===null&&reads.length===3,'an old AC/DC receipt must not trigger a capacity read');
    source(23,5,true);await advance(250);
    check(f.sourceMode.value==='ac'&&reads.length===4,'a current AC/DC receipt triggers one capacity read');
    reads[3].resolve({blockedReason:'media-disk-space-low'});await flush();
    source(23,5,true);await advance(250);
    check(reads.length===4,'repeated current AC/DC receipt does not read twice');
    source(22,6,false,'power.sourceHeartbeat');await advance(250);
    check(f.sourceMode.value==='ac'&&reads.length===4,'an old heartbeat cannot restart capacity reads');
    source(23,6,false,'power.sourceHeartbeat');await advance(250);
    check(f.sourceMode.value==='dc'&&reads.length===5,'an admitted heartbeat continues a missed AC/DC change');
    reads[4].resolve({blockedReason:'media-disk-space-low'});await flush();
    source(23,6,false,'power.sourceHeartbeat');source(23,6,false);await advance(250);
    check(reads.length===5,'heartbeat, duplicate and delayed original share one capacity read');
    for(const fn of f.events.get('gameMedia.preparationPolicyChanged')||[])fn(new CustomEvent('policy'));
    await advance(250);check(reads.length===6,'the original event still starts a capacity read');
    f.stop();check(reads[5].signal.aborted&&timers.size===0,'stop returns the owned capacity wait and timers');
    source(23,7,true,'power.sourceHeartbeat');await advance(250);
    check(f.sourceMode.value==='ac'&&reads.length===6,'stopped media cannot read on a later admitted heartbeat');
    const stopped=reasons.length;reads[5].resolve({});await flush();
    check(reasons.length===stopped&&timers.size===0,'late completion after stop cannot apply policy');
   }finally{stopSource();}
  },undefined,f=>{f.preparationReads=[];f.preparationReasons=[];}],
  ['notification-advance-retires-held-steam-account-read',async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   const start=f.reads.length,scans=f.inventories,snapshots=f.snapshots.length;
   f.hold=true;f.emit();const held=f.reads.at(-1);
   try{
    f.publishNotice(ready);await flush();
    held.resolve(state({observedAccount:99}));await flush();await advance(250);
    check(f.inventories===scans,'the retired Steam account may not schedule an inventory scan');
    check(held.options.signal?.aborted&&f.reads.length===start+1,'retirement releases the old wait and does not bypass the read gap');
    await advance(fallbackGap-250);
    check(f.reads.length===start+2,'the current public scope replaces only the held Steam read');
    const current=f.reads.at(-1);
    f.publishNotice(ready);f.publishNotice({...ready,observedNotificationSequence:21});await flush();
    check(current.live&&f.reads.length===start+2,'duplicate and late public notices leave the replacement read alone');
    current.resolve(state({observedAccount:18}));await flush();await advance(250);
    check(f.inventories===scans+1,'the current confirmed account may scan once');origins(f,64);
    f.publishNotice({...ready,observedNotificationSequence:23});await advance(60000);
    check(f.reads.length===start+2&&f.inventories===scans+1&&f.snapshots.length===snapshots,'a newer healthy notice does not replay account, inventory, or snapshot work');
   }finally{held.resolve(state());for(const r of f.reads.slice(start+1))r.resolve?.(state());}
  }],
  ['stale-steam-source-cannot-start-inventory-before-owner-callback',async f=>{
   const reads=f.reads.length,scans=f.inventories,next={...f.powerSnapshot,observedNotificationSequence:22};
   f.hold=true;f.emit();const old=f.reads.at(-1);
   try{
    f.powerSnapshot=next;old.resolve(state({observedAccount:99}));await flush();await advance(250);
    check(!old.options.signal?.aborted&&f.inventories===scans,'old Steam account does not borrow a newer inventory scope');
    check(f.reads.length===reads+1,'old receipt itself cannot force a replacement');
    f.publishNotice(next);await flush();
    check(f.reads.length===reads+1,'admitted callback preserves the Steam read gap');
    await advance(fallbackGap-250);check(f.reads.length===reads+2,'current callback repairs a read that already settled');
    const current=f.reads.at(-1);
    current.resolve(state({observedAccount:18}));await flush();await advance(250);
    check(f.inventories===scans+1,'only the fresh Steam account can trigger one inventory scan');
    origins(f,64);
    f.publishNotice({...next,observedNotificationSequence:23});await advance(60000);
    check(f.reads.length===reads+2&&f.inventories===scans+1,'healthy later notice retains the idle boundary');
   }finally{for(const read of f.reads.slice(reads))read.resolve?.(state());}
  }],
  ['stale-steam-source-error-does-not-invalidate-the-current-context',async f=>{
   const reads=f.reads.length,scans=f.inventories,next={...f.powerSnapshot,observedNotificationSequence:22};
   f.hold=true;f.emit();const old=f.reads.at(-1);
   try{
    f.powerSnapshot=next;old.reject(Error('old Steam read timed out'));await flush();
    f.publishNotice(next);await advance(fallbackGap);
    check(f.reads.length===reads+2,'current callback replaces the old failed source read once');
    f.reads.at(-1).resolve(state());await advance(60000);
    check(f.inventories===scans&&f.reads.length===reads+2,'old error cannot invalidate the unchanged account or trigger a spurious scan');
   }finally{for(const read of f.reads.slice(reads))read.resolve?.(state());}
  }],
  ['coalesced-ready-replaces-held-steam-read',async f=>{
   const count=f.inventories,start=f.reads.length;
   const ready={phase:'ready',generation:1,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.hold=true;f.emit();const old=f.reads.at(-1);
   try{
    check(f.reads.length===start+1,'first Steam read is held');
    f.lifecycle(ready);await flush();
    check(f.reads.length===start+2,'current Ready must obtain a new Steam read before the old reply or timeout');
    const current=f.reads.at(-1);check(current!==old,'current Steam read must own a distinct request');
    check(old.options.signal?.aborted&&old.live===false,'last media reader must release the original transport wait');
    old.resolve(state({observedAccount:99}));await flush();await advance(250);
    check(f.inventories===count,'old Steam account cannot schedule a scan');
    current.resolve(state());await flush();await advance(250);
    check(f.inventories===count+1,'current Steam context alone restores inventory');origins(f,16|512);
    f.lifecycle(ready);await advance(60000);
    check(f.reads.length===start+2&&f.inventories===count+1&&timers.size===0,'duplicate Ready leaves no extra read, scan, or timer');
   }finally{old.resolve(state());for(const r of f.reads.slice(start+1))r.resolve?.(state());}
  }],
  ['retired-media-reader-does-not-abort-peer-steam-read',async f=>{
   const count=f.inventories,start=f.reads.length,peer=[];
   const off=f.steamUi.subscribe(()=>{void f.steamUi.read({automatic:true}).then(value=>peer.push(value.observedAccount),()=>peer.push('aborted'));});
   f.hold=true;f.emit();const old=f.reads.at(-1);
   try{
    check(f.reads.length===start+1,'two observers of one Steam notice share one read');
    const paused={phase:'suspending',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:false,notificationPending:true};
    f.lifecycle(paused);await flush();
    check(old.live&&!old.options.signal.aborted&&f.reads.length===start+1,'media retirement preserves the shared transport while the peer still waits');
    f.lifecycle({...paused,phase:'ready',hardwareWritesAllowed:true,notificationPending:false});await flush();
    check(f.reads.length===start+2,'current media read cannot wait for another observer to finish');
    f.reads.at(-1).resolve(state());await flush();await advance(250);
    check(f.inventories===count+1&&peer.length===0,'current scan settles independently of the shared old request');
    old.resolve(state({observedAccount:99}));await flush();await advance(5000);
    check(peer.length===1&&peer[0]===99&&!old.live&&f.inventories===count+1,'only the original peer receives its old reply');
   }finally{off();old.resolve(state());for(const r of f.reads.slice(start+1))r.resolve?.(state());}
  }],
  ...['error','unknown','stopped','success','superseded'].map(outcome=>[`steam-wake-read-${outcome}`,async f=>{
   const ready={phase:'ready',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   const asleep={...ready,phase:'suspended',hardwareWritesAllowed:false};
   const before=f.reads.length,count=f.inventories;
   f.hold=true;f.lifecycle(asleep);f.lifecycle(ready);await flush();
   check(f.reads.length===before+1,'wake starts one automatic Steam read');
   const first=f.reads.at(-1);
   if(outcome==='unknown'||outcome==='success')f.confirmReady(ready);
   if(outcome==='unknown')first.resolve(state({known:false,mode:'unknown'}));
   else if(outcome==='stopped')first.resolve(state({mode:'stopped',running:false,pid:0,birth:'0'}));
   else if(outcome==='success')first.resolve(f.state);
   else first.reject(Error('Steam wake read failed'));
   await flush();f.confirmReady({...ready,observedNotificationSequence:21});await advance(250);
   check(f.reads.length===before+1,'old confirmation and early timer cannot start another read');
   if(outcome!=='unknown')f.confirmReady(ready);
   if(outcome==='superseded')f.lifecycle({...asleep,generation:3,suspendSerial:2,observedNotificationSequence:23});
   await advance(fallbackGap-251);
   check(f.reads.length===before+1,'shared read deadline is preserved');
   await advance(1);
   const repair=outcome==='error'||outcome==='unknown';
   check(f.reads.length===before+1+Number(repair),'only a transient failure in the current wake receives a confirmation-backed read');
   if(outcome==='unknown')f.reads.at(-1).reject(Error('Steam still unavailable'));
   else if(repair)f.reads.at(-1).resolve(f.state);
   await flush();await advance(250);f.confirmReady(ready);await advance(60000);
   check(f.reads.length===before+1+Number(repair),'no polling or repeated repair on the same confirmation');
   check(f.inventories===count+Number(outcome==='error'||outcome==='success'),'only a verified Steam session scans the inventory');
  }]),
  ['sleep-retires-pending-shared-response',async f=>{const count=f.inventories;f.hold=true;f.emit();const old=f.reads.at(-1);f.lifecycle({phase:'suspending',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true});old.resolve(state({observedAccount:99}));await flush();f.emit();check(f.reads.at(-1)===old,'suspend performs no new shared reads');await advance(1000);check(f.inventories===count,'suspended pending response cannot scan');f.hold=false;f.lifecycle({phase:'ready',generation:2,suspendSerial:1,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false});await flush();await advance(250);check(f.inventories===count+1,'committed Ready revalidates same Steam identity');const stable=f.inventories;f.hold=true;f.emit();await advance(fallbackGap-250);const waiting=f.reads.at(-1);f.lifecycle({phase:'ready',generation:2,suspendSerial:1,observedNotificationSequence:23,known:true,hardwareWritesAllowed:true,notificationPending:true});waiting.resolve(state({observedAccount:99}));await flush();await advance(250);check(f.inventories===stable,'same-generation pending authority rejects old source reply');f.hold=false;f.lifecycle({phase:'ready',generation:2,suspendSerial:1,observedNotificationSequence:23,known:true,hardwareWritesAllowed:true,notificationPending:false});await flush();await advance(250);check(f.inventories===stable+1,'same-generation admitted correction restores shared source read');}],
  ['off-and-dc-reject-pending-shared-response',async f=>{const count=f.inventories;f.hold=true;f.emit();const old=f.reads.at(-1);f.enabled=false;window.dispatchEvent(new Event('ui-settings:changed'));old.resolve(state({observedAccount:99}));await flush();const readCount=f.reads.length;for(let n=0;n<20;n++)f.emit();await advance(1000);check(f.reads.length===readCount&&f.inventories===count,'OFF performs no source reads or scans');f.enabled=true;f.blocked=true;f.powerEpoch++;f.powerChanged(true);window.dispatchEvent(new Event('ui-settings:changed'));f.emit();await flush();check(f.reads.length===readCount&&f.inventories===count,'physical DC pause performs no source reads or scans');f.hold=false;f.blocked=false;f.powerEpoch++;f.powerChanged(false);await flush();await advance(250);check(f.reads.length===readCount+1&&f.inventories===count+1,'power recovery reconciles through shared source');}],
  ['media-watch-maintenance-uses-current-publication-only',async f=>{
   check(f.watchArgs.length===2,'one initial passive attempt and one retry');
   assert.deepEqual(f.watchArgs,[{enabled:true,reportWatchTicket:true},{enabled:true,reportWatchTicket:true}]);
   checks++;assert.deepEqual(f.maintenanceCalls.map(call=>call.args),[{maintenanceWatchTicket:'23',powerScope:[1,0,21],powerPublicationRevision:6}]);
   f.stop();await flush();
   assert.deepEqual(f.watchArgs.at(-1),{enabled:false});
  },f=>f.lifecycle({...f.powerSnapshot,publicationRevision:6}),f=>{f.watchFailures=1;}],
  ['confirmed-passive-watch-reconciles-maintenance-after-ready',async f=>{
   check(f.watchCalls.length===1&&f.maintenanceCalls.length===0,'passive receipt without a publication does not clean');
   const initial={...f.powerSnapshot,publicationRevision:6};
   f.lifecycle(initial);f.confirmReady(initial);await flush();
   check(f.watchCalls.length===1&&f.maintenanceCalls.length===1,'Ready starts maintenance without another registration');
   const old=f.maintenanceCalls[0];
   f.lifecycle({...initial,phase:'suspending',suspendSerial:1,hardwareWritesAllowed:false,notificationPending:true,admissionRevision:1,publicationRevision:7});
   check(old.signal.aborted&&f.maintenanceCalls.length===1,'Suspend aborts the old renderer waiter');
   const resumed={...initial,generation:2,suspendSerial:1,observedNotificationSequence:22,admissionRevision:1,publicationRevision:8};
   f.lifecycle(resumed);f.confirmReady(resumed);await flush();
   check(f.maintenanceCalls.length===2&&f.watchCalls.length===1,'resume uses the same passive intent and a new permit');
   checks++;assert.deepEqual(f.maintenanceCalls[1].args,{maintenanceWatchTicket:'23',powerScope:[2,1,22],powerPublicationRevision:8});
   old.resolve(true);await flush();f.maintenanceCalls[1].resolve(false);await flush();
   f.confirmReady(resumed);await flush();
   check(f.maintenanceCalls.length===2,'old success cannot consume new work; duplicate Ready cannot spin');
   const advanced={...resumed,publicationRevision:9};f.lifecycle(advanced);await flush();
   check(f.maintenanceCalls.length===3,'new publication gets one repair after denied maintenance');
   f.maintenanceCalls[2].resolve(true);await flush();f.lifecycle({...advanced,publicationRevision:10});await flush();
   check(f.maintenanceCalls.length===3,'completed maintenance is not repeated on publication churn');
   f.stop();await flush();check(f.watchCalls.join(',')==='true,false','shutdown releases the active watch once');
  },undefined,f=>{f.holdMaintenance=true;}],
  ['current-orphan-cleanup-rechecks-capacity-once',async f=>{
   const reads=f.preparationReads,reasons=f.preparationReasons;
   check(reads.length===1&&f.maintenanceCalls.length===1,'capacity read and held maintenance start independently');
   reads[0].resolve({blockedReason:'media-cache-budget-full'});await flush();
   check(reasons.at(-1)==='media-cache-budget-full','quota pressure reaches the download policy');
   const old=f.maintenanceCalls[0];
   f.lifecycle({...f.powerSnapshot,publicationRevision:7});await flush();
   old.resolve(true);await flush();await advance(250);
   check(reads.length===1&&f.maintenanceCalls.length===2,'retired publication cannot refresh capacity or consume the current cleanup');
   f.maintenanceCalls[1].resolve(true);await flush();await advance(250);
   check(reads.length===2,'current cleanup receipt promptly starts a fresh capacity read');
   reads[1].resolve({});await flush();await advance(1000);
   check(!reasons.at(-1)&&reads.length===2,'fresh capacity clears the queue pause without extra reads');
  },f=>f.lifecycle({...f.powerSnapshot,publicationRevision:6}),f=>{f.holdMaintenance=true;f.preparationReads=[];f.preparationReasons=[];}],
  ...['media-cache-budget-full','media-cache-budget-unknown'].map((blockedReason,index)=>[
  index===0?'retained-capacity-work-retries-completed-maintenance-on-same-ready':'retained-unknown-cache-capacity-retries-completed-maintenance',async f=>{
   const reads=f.preparationReads;
   check(f.maintenanceCalls.length===1,'initial sweep completed');
   reads.at(-1).resolve({blockedReason});await flush();
   for(let n=0;n<4&&f.maintenanceCalls.length===1;n++){
    await advance(20250);
    if(f.maintenanceCalls.length===1)reads.at(-1).resolve({blockedReason});
    await flush();
   }
   checks++;assert.deepEqual(f.maintenanceCalls.map(call=>call.args),[
    {maintenanceWatchTicket:'23',powerScope:[1,0,21],powerPublicationRevision:6},
    {maintenanceWatchTicket:'23',capacityRetry:true,powerScope:[1,0,21],powerPublicationRevision:6}]);
   reads.at(-1).resolve({});await flush();f.downloadState.remaining=0;for(const fn of f.downloadListeners)fn();
   await advance(65000);
   check(f.maintenanceCalls.length===2,'no additional sweep after queue drain');
  },f=>f.lifecycle({...f.powerSnapshot,publicationRevision:6}),f=>{f.preparationReads=[];f.downloadState={remaining:2};}]),
  ['media-watch-recovers-only-after-current-ready',async f=>{
   check(f.watchCalls.join(',')==='true','no replacement registration while suspended');
   const ready={phase:'ready',generation:1,suspendSerial:1,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.lifecycle(ready);await advance(1000);
   check(f.watchCalls.join(',')==='true,true','current Ready replaces exactly one lost registration');
   f.lifecycle({...ready,suspendSerial:0});f.lifecycle(ready);f.lifecycle({...ready,suspendSerial:2});await advance(60000);
   check(f.watchCalls.join(',')==='true,true','an acknowledged passive watcher survives duplicate, old and new Ready');
   f.stop();f.stop();await flush();check(f.watchCalls.join(',')==='true,true,false','stop sends exactly one release');
  },f=>f.lifecycle({phase:'suspending',generation:1,suspendSerial:1,known:true,hardwareWritesAllowed:false,notificationPending:true}),f=>{f.watchFailures=1;}],
  ['media-watch-retry-is-bounded-without-a-second-fact',async f=>{
   check(f.watchCalls.join(',')==='true,true','two failures exhaust the current initial registration and its retry');
   const ready={phase:'ready',generation:1,suspendSerial:0,known:true,hardwareWritesAllowed:true,notificationPending:false};
   f.lifecycle(ready);await advance(60000);check(f.watchCalls.length===2,'no retry loop or same-scope budget refund');
   f.lifecycle({...ready,suspendSerial:1});await advance(0);await advance(250);
   check(f.watchCalls.join(',')==='true,true,true','a newer coalesced Ready can repair the observation');
   await advance(64);await advance(60000);check(timers.size===0,'healthy idle retains no timer');
  },undefined,f=>{f.watchFailures=2;}],
  ['media-watch-new-observation-recovers-exhausted-registration',async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   check(f.watchCalls.join(',')==='true,true','initial registration budget is exhausted');
   f.publishNotice({...ready,observedNotificationSequence:21});await advance(1000);
   check(f.watchCalls.length===2,'duplicate receipt cannot refund the consumed retry');
   f.publishNotice(ready);await advance(1000);
   check(f.watchCalls.join(',')==='true,true,true','new admitted observation must recover an unconfirmed watcher');
   f.publishNotice(ready);f.publishNotice({...ready,observedNotificationSequence:23});await advance(60000);
   check(f.watchCalls.length===3&&timers.size===0,'confirmed watcher stays idle');
   f.stop();await flush();check(f.watchCalls.join(',')==='true,true,true,false','stop releases the recovered watcher once');
  },undefined,f=>{f.watchFailures=2;}],
  ['media-watch-confirmed-ready-repairs-exhausted-registration-once',async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   check(f.watchCalls.length===2,'initial registration budget is exhausted');
   f.confirmReady();f.confirmReady();await advance(499);
   check(f.watchCalls.length===2,'confirmation preserves the existing backoff');
   await advance(1);
   check(f.watchCalls.length===3,'same-scope confirmation must repair an exhausted registration');
   f.confirmReady();await advance(1000);
   check(f.watchCalls.length===3,'duplicate confirmation cannot renew a failed repair');
   f.publishNotice(ready);f.confirmReady(ready);await advance(500);
   check(f.watchCalls.length===4,'a new notice and its confirmation share one repair');
   f.confirmReady(ready);await advance(1000);
   check(f.watchCalls.length===4,'failed notice repair cannot be repeated by confirming it');
   f.lifecycle({...ready,phase:'suspended',observedNotificationSequence:23,hardwareWritesAllowed:false,notificationPending:true});
   f.confirmReady(ready);await advance(1000);
   check(f.watchCalls.length===4,'retired confirmation cannot register during sleep');
  },undefined,f=>{f.watchFailures=4;}],
  ...['failure','success','suspend'].map(outcome=>[`media-watch-inflight-notice-${outcome}`,async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,known:true,hardwareWritesAllowed:true,notificationPending:false};
   check(f.watchCalls.length===2&&f.watchReply,'last allotted registration is still pending');
   const reply=f.watchReply,signal=f.watchRequestOptions.signal;
   f.publishNotice(ready);f.publishNotice(ready);f.publishNotice({...ready,observedNotificationSequence:23});
   await advance(500);check(f.watchCalls.length===2&&!signal.aborted,'new notices must not overlap the outstanding registration');
   if(outcome==='suspend')f.lifecycle({...ready,phase:'suspended',observedNotificationSequence:24,hardwareWritesAllowed:false,notificationPending:true});
   f.holdWatch=false;reply(outcome==='success');await flush();await advance(499);
   check(f.watchCalls.length===2,'repair preserves the original backoff');
   await advance(1);await advance(60000);
   check(f.watchCalls.length===(outcome==='failure'?3:2),'only a current failed registration should consume the queued repair');
  },f=>{f.holdWatch=true;},f=>{f.watchFailures=1;}]),
  ...[false,true].map(noticeOnDenial=>[`media-watch-new-ready-after-denial-${noticeOnDenial?'same':'advanced'}-sequence`,async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:21,admissionRevision:0,known:true,hardwareWritesAllowed:true,notificationPending:false};
   check(f.watchCalls.length===2,'registration attempts before sleep are exhausted');
   f.lifecycle({...ready,admissionRevision:1,observedNotificationSequence:noticeOnDenial?22:21,notificationPending:true,hardwareWritesAllowed:false});
   await advance(1000);check(f.watchCalls.length===2,'pending power cannot register a watcher');
   const recovered={...ready,admissionRevision:1,observedNotificationSequence:22};
   f.lifecycle(recovered);await advance(499);check(f.watchCalls.length===2,'readmission preserves the existing repair backoff');
   await advance(1);check(f.watchCalls.length===3,'the new admitted notification must rearm the exhausted watcher once');
   f.lifecycle(recovered);await advance(60000);
   check(f.watchCalls.length===3,'duplicate Ready must not rearm a healthy watcher');
   f.stop();await flush();check(f.watchCalls.join(',')==='true,true,true,false'&&timers.size===0,'stop releases the resumed watcher once and clears media timers');
  },undefined,f=>{f.watchFailures=2;}]),
  ['media-watch-denial-cancels-queued-observation-repair',async f=>{
   const ready={phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:22,admissionRevision:0,known:true,hardwareWritesAllowed:true,notificationPending:false};
   check(f.watchCalls.length===2,'initial watcher budget is exhausted');
   f.publishNotice(ready);await advance(250);
   check(f.watchCalls.length===2,'observation repair is still in its original backoff');
   f.lifecycle({...ready,admissionRevision:1,notificationPending:true,hardwareWritesAllowed:false});
   await advance(500);
   f.lifecycle({...ready,admissionRevision:1});await advance(1000);
   check(f.watchCalls.length===2,'same-stamp Ready must not resurrect the canceled observation repair');
   f.publishNotice({...ready,admissionRevision:1,observedNotificationSequence:23});await advance(500);
   check(f.watchCalls.length===3,'a strictly newer admitted observation can repair once');
  },undefined,f=>{f.watchFailures=2;}],
  ['media-watch-stop-retires-inflight-ack',async f=>{
   check(f.watchCalls.join(',')==='true'&&f.watchRequestOptions?.timeoutMs===3000,'only one bounded registration while the acknowledgement is held');
   const signal=f.watchRequestOptions.signal;f.stop();f.watchReply(true);await advance(60000);
   check(signal.aborted&&f.watchCalls.join(',')==='true,false','released waiter and ignored the late acknowledgement');
   check(timers.size===0,'stop leaves no watcher retry timer');
  },undefined,f=>{f.holdWatch=true;}],
  ['media-watch-new-ready-retires-older-ack',async f=>{
   const old=f.watchRequestOptions?.signal,late=f.watchReply;
   const ready={phase:'ready',generation:1,suspendSerial:1,known:true,hardwareWritesAllowed:true,notificationPending:false};
   check(f.watchCalls.join(',')==='true'&&old&&!old.aborted,'previous registration must still be waiting');
   f.holdWatch=false;
   f.lifecycle(ready);await flush();
   check(old.aborted&&f.watchCalls.join(',')==='true,true','new Ready must register once before the previous acknowledgement comes back');
   late(true);f.lifecycle(ready);f.lifecycle({...ready,suspendSerial:0});await advance(1000);
   check(f.watchCalls.join(',')==='true,true','late acknowledgement and duplicate / old Ready must not register again');
   f.stop();f.stop();await advance(60000);
   check(f.watchCalls.join(',')==='true,true,false'&&timers.size===0,'release returns one watcher demand and leaves no timer');
  },undefined,f=>{f.holdWatch=true;}],
  ['stop-unsubscribes-and-stays-idle',async f=>{const count=f.inventories;f.hold=true;f.emit();const pending=f.reads.at(-1);f.stop();pending.resolve(state({observedAccount:99}));await flush();await advance(60000);check(f.events.get('steam.uiStateChanged')?.size===0,'stop releases common source subscription');check(f.inventories===count&&timers.size===0,'stopped consumer leaves no scan or timer');}]
 ];
 try{
  if(selected!==undefined&&!definitions.some(([id])=>id===selected))throw Error('Unknown shared Steam inventory case');
  for(const[name,body,beforeBoot,setup]of definitions){if(selected!==undefined&&selected!==name)continue;let f;const start=checks;
   try{clock=100000;f=await fixture(beforeBoot,setup);await body(f);rows.push({name,ok:true,checks:checks-start,sharedReads:f.reads.length,inventories:f.inventories,installedScans:f.installed,inventoryArgs:f.inventoryArgs,watchCalls:f.watchCalls.slice()});}
   catch(error){rows.push({name,ok:false,checks:checks-start,error:String(error?.message||error)});}
   finally{f?.stop();await flush();timers.clear();}
  }
 }finally{globalThis.window=saved.window;globalThis.setTimeout=saved.setTimeout;globalThis.clearTimeout=saved.clearTimeout;globalThis.performance=saved.performance;Date.now=saved.now;delete globalThis[symbol];}
 const result={ok:rows.length>0&&rows.every(row=>row.ok),selection:selected??'shared-steam-inventory',cases:rows.length,checks,results:rows,scope:'actual sharedGameMedia coordinator and public steamUi facade; deterministic native facts, power/lifecycle/event/timer ports; no real Steam, downloads or CPU sampling'};
 exportFile('shared-steam-inventory-results.json',JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;
}
