import path from 'node:path';
import {createRequire} from 'node:module';
import {strict as assert} from 'node:assert';

if(process.argv.length!==2)throw Error('This fixture emits its receipt on stdout only');
const project=path.resolve(import.meta.dirname,'..');
const {build}=createRequire(project+'/package.json')('esbuild');
const source=path.join(project,'src/bridge/steamMediaSource.ts');
const imports=specifier=>specifier.replaceAll('\\','/');
const {outputFiles}=await build({entryPoints:[source],bundle:true,write:false,platform:'node',format:'esm',
 alias:{'@':path.join(project,'src')},banner:{js:`import {createRequire as fixtureRequire} from 'node:module';const require=fixtureRequire(${JSON.stringify(project+'/package.json')});`},
 plugins:[{name:'identity-ports',setup(build){
  build.onResolve({filter:/^\.\/(ipc|powerLifecycleState)$/},args=>imports(args.importer)===imports(source)?{path:args.path,namespace:'identity-fixture'}:null);
  build.onLoad({filter:/.*/,namespace:'identity-fixture'},args=>({contents:args.path==='./ipc'
    ?'export let isNativeRuntime=false;globalThis.__MEDIA_IDENTITY_FIXTURE__.setNative=value=>isNativeRuntime=value;export const invoke=(...args)=>globalThis.__MEDIA_IDENTITY_FIXTURE__.invoke(...args);export const IpcRemoteError=globalThis.__MEDIA_IDENTITY_FIXTURE__.IpcRemoteError;'
    :`export {sharedPowerWriteScope,sharedPowerOperationKey} from ${JSON.stringify(imports(path.join(project,'src/bridge/powerLifecycleState.ts')))};export const getSharedPowerLifecycle=()=>globalThis.__MEDIA_IDENTITY_FIXTURE__.power;`,loader:'js',resolveDir:project}));
 }}]});
class IpcRemoteError extends Error{}
const state=globalThis.__MEDIA_IDENTITY_FIXTURE__={power:null,IpcRemoteError,invoke:undefined};
const api=await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`);
let checks=0;
const same=(a,b,label)=>{checks++;assert.deepEqual(a,b,label);};
const rejects=async(promise,matcher)=>{checks++;await assert.rejects(promise,matcher);};
const game={pid:123,processCreated:'birth',path:'G:/Games/game.exe',title:'Dota 2',name:'Dota 2'};
const verified={appId:570,name:'Dota 2',verified:true};
let calls=[];
state.invoke=async(command,args)=>{calls.push({command,args});return {appId:570,verified:false};};
let target=await api.resolveSteamWallpaperIdentity(game);
same(target.appId,0,'an unverified numeric/title hint never grants a canonical ID');
same(target.executable,game.path,'exact file remains queued target');
same(calls.map(row=>row.command),['gameMedia.identity'],'one local read');
calls=[];state.invoke=async(command,args)=>{calls.push({command,args});return verified;};
target=await api.resolveSteamWallpaperIdentity(game);
same([target.appId,target.verified],[570,true],'verified persistent file identity reused');
same(calls.map(row=>row.command),['gameMedia.identity'],'no bind/write on local resolution');
const held=()=>{let finish;const promise=new Promise(resolve=>finish=resolve);return {finish,promise};};
const initial=held();calls=[];state.invoke=async(command,args)=>{calls.push({command,args});return initial.promise;};
const a=api.resolveSteamWallpaperIdentity(game),b=api.resolveSteamWallpaperIdentity({...game,path:'g:/games/GAME.EXE'});
initial.finish(verified);const [first,second]=await Promise.all([a,b]);
same(calls.length,1,'concurrent consumers share local identity read');same(first.appId,second.appId,'one confirmed result');
state.invoke=async()=>{throw Error('local cache unavailable');};
same((await api.resolveSteamWallpaperIdentity(game)).appId,0,'ordinary cache error still leaves file unresolved');
const ready={generation:7,suspendSerial:2,observedNotificationSequence:3,admissionRevision:10,phase:'ready',hardwareWritesAllowed:true};
const options=[];const pending=[];
state.setNative(true);
let unscopedCalls=0;
state.invoke=async()=>{++unscopedCalls;return verified;};
await rejects(api.resolveSteamWallpaperIdentity(game),{message:'media-power-transition'});
same(unscopedCalls,0,'Native startup cannot send an unscoped read');
state.power={...ready,scopeReadbackPending:true};
await rejects(api.resolveSteamWallpaperIdentity(game),{message:'media-power-transition'});
same(unscopedCalls,0,'Native readback pending cannot send a read');
state.power=ready;
state.invoke=(command,args,optionsArg)=>{options.push({command,args,optionsArg});const next=held();pending.push(next);return next.promise;};
const stale=rejects(api.resolveSteamWallpaperIdentity(game),{name:'Error',message:'media-power-transition'});
state.power={...ready,admissionRevision:11};
const fresh=api.resolveSteamWallpaperIdentity(game),joined=api.resolveSteamWallpaperIdentity(game);
same(pending.length,2,'renderer withdrawal with unchanged wire scope splits flights, successor still coalesces');
same(options.map(x=>x.args.powerScope),[[7,2,3],[7,2,3]],'both reads carry exact native scope');
pending[0].finish(verified);await stale;
const afterStale=api.resolveSteamWallpaperIdentity(game);
same(pending.length,2,'retired completion cannot erase the current flight');
pending[1].finish({...verified,appId:571});
same((await Promise.all([fresh,joined,afterStale])).map(value=>value.appId),[571,571,571],'only fresh identity is published');
const interrupted=rejects(api.resolveSteamWallpaperIdentity(game),{message:'media-power-transition'});
state.power={...ready,admissionRevision:11,scopeReadbackPending:true};
pending[2].finish(verified);await interrupted;
state.power={...ready,phase:'suspending',hardwareWritesAllowed:false};
await rejects(api.resolveSteamWallpaperIdentity(game),{message:'media-power-transition'});
same(pending.length,3,'denied public state submits no IPC');
state.power=ready;
state.invoke=async()=>{throw new IpcRemoteError('media-power-transition');};
await rejects(api.resolveSteamWallpaperIdentity(game),{message:'media-power-transition'});
const controller=new AbortController();const abort=held();state.invoke=()=>abort.promise;
const cancelled=rejects(api.resolveSteamWallpaperIdentity(game,controller.signal),{name:'AbortError'});
controller.abort();abort.finish(verified);await cancelled;
const result={ok:true,checks,scope:'production identity resolver and power-scope helpers; injected IPC and public state; no worker or persistent bind',diskBundles:0};
console.log(JSON.stringify(result));
