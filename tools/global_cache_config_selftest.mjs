// Global cache/config invariants. No fan/input feature operations; all I/O is memory-only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const chartsOnly=process.argv.includes('--charts-storm-only'),gameCustomOnly=process.argv.includes('--game-custom-only');
const updaterOnly=process.argv.includes('--updater-only');
assert([chartsOnly,gameCustomOnly,updaterOnly].filter(Boolean).length<=1,'Choose one existing config scope');
const updaterInitializationCase='updater initialization is coalesced and retries after IPC failure';
const root=process.cwd(),require=createRequire(path.join(root,'package.json'));
const {build}=require('esbuild');
const chartSource=chartsOnly&&process.env.YMCC_CHARTS_SOURCE?path.resolve(process.env.YMCC_CHARTS_SOURCE):path.join(root,'src/bridge/steamCharts.ts');
let chartSourceBytes;
function readChartSource(){
 return chartSourceBytes ??= fs.readFileSync(chartSource);
}
function esbuildExecutable(){
 const override=process.env.ESBUILD_BINARY_PATH;
 if(override && override!=='/usr/bin/esbuild' && fs.existsSync(override))return path.resolve(override);
 const entry=require.resolve('esbuild');
 const platform=`@esbuild/${process.platform}-${process.arch}`;
 const binary=process.platform==='win32'?'esbuild.exe':'bin/esbuild';
 try{return createRequire(entry).resolve(`${platform}/${binary}`)}catch(error){
  const downloaded=path.join(path.dirname(entry),`downloaded-${platform.replace('/','-')}-${path.basename(binary)}`);
  if(fs.existsSync(downloaded))return downloaded;
  throw error;
 }
}
const fixtureRecords=[];
const fixtureTimers = new Set();
function fixtureTimeout(callback, delay, ...args) {
 const handle = setTimeout(() => {
  fixtureTimers.delete(handle);
  callback(...args);
 }, delay);
 fixtureTimers.add(handle);
 return handle;
}
function fixtureInterval(callback, delay, ...args) {
 const handle = setInterval(callback, delay, ...args);
 fixtureTimers.add(handle);
 return handle;
}
function clearFixtureTimer(handle) {
 fixtureTimers.delete(handle);
 clearTimeout(handle);
}
const apiSource=fs.readFileSync(path.join(root,'src/bridge/api.ts'),'utf8');
const apiNames=[...apiSource.matchAll(/export (?:const|function) (\w+)/g)].map(m=>m[1]);
const fakeApi=apiNames.map(name=>['fs','settingsStore'].includes(name)?'':`export const ${name}=new Proxy({}, {get:(_target,key)=>(...args)=>{const fn=globalThis.__fixture.services[${JSON.stringify(name)}]?.[key];if(fn)return fn(...args);throw Error('Forbidden native operation: ${name}.'+String(key))}});`).join('\n')+String.raw`
const fx=globalThis.__fixture;
function requireLosslessScope(scope){
 if(JSON.stringify(scope)!=='[61,0,1]')throw Error('unexpected fixture power scope');
}
export const fs={
 exists:async p=>fx.existsHook?fx.existsHook(p):fx.files.has(p)||fx.dirs.has(p),
 readTextFile:async (p,n,options)=>{await Promise.resolve();fx.reads.push(p);if(fx.readHook)return fx.readHook(p,n,options);if(!fx.files.has(p))throw Error('missing fixture');const raw=fx.files.get(p);const bytes=typeof raw==='string'?new TextEncoder().encode(raw):raw;if(fx.charts&&n&&bytes.byteLength>n)throw Error('FILE_READ_LIMIT_EXCEEDED');return typeof raw==='string'?raw:new TextDecoder('utf-8',{fatal:true}).decode(raw)},
 stat:async p=>{fx.statReads.push(p);if(fx.statHook)return fx.statHook(p);if(fx.dirs.has(p))return {size:0,modified:1,isDir:true,isFile:false};if(!fx.files.has(p))throw Error('Not found: '+p);const raw=fx.files.get(p);return {size:typeof raw==='string'?new TextEncoder().encode(raw).byteLength:raw.byteLength,modified:fx.fileTimes.get(p)||1,isDir:false,isFile:true}},
 mkdir:async p=>{if(fx.mkdirHook)return fx.mkdirHook(p);fx.dirs.add(p);return true},
 remove:async p=>fx.files.delete(p),
 readDir:async p=>{if(fx.services.fs?.readDir)return fx.services.fs.readDir(p);if(!fx.charts)return [];if(!fx.dirs.has(p))throw Error('Not found: '+p);const prefix=p+'\\',names=new Map();for(const [file,isDir]of [...[...fx.files.keys()].map(v=>[v,false]),...[...fx.dirs].map(v=>[v,true])])if(file.startsWith(prefix)&&!file.slice(prefix.length).includes('\\'))names.set(file.slice(prefix.length),{name:file.slice(prefix.length),isDir,isFile:!isDir});return [...names.values()]},
 writeTextFile:async(p,s)=>{fx.files.set(p,s);fx.writes.push({path:p,content:s});return true},
 gameCustomWriteCurrent:async()=>({ticket:fx.writeTicket,state:fx.writeState,remainingMs:fx.writeState==='reserved'?8000:0}),
 gameCustomWriteTicket:async()=>{
  if(fx.writeState==='reserved'||fx.writeState==='running')return 0;
  fx.writeState='reserved';
  return ++fx.writeTicket;
 },
 gameCustomWriteStatus:async ticket=>({ticket,state:ticket===fx.writeTicket?fx.writeState:'unknown'}),
 losslessSettingsWriteCurrent:async scope=>{
  requireLosslessScope(scope);
  const {writeTicket,writeState}=fx.losslessWrite;
  return {ticket:writeTicket,state:writeState,remainingMs:0};
 },
 losslessSettingsWriteTicket:async scope=>{
  requireLosslessScope(scope);
  const owner=fx.losslessWrite;
  if(owner.writeState==='running'||owner.writeState==='reserved')return 0;
  owner.writeState='reserved';
  return ++owner.writeTicket;
 },
 losslessSettingsWriteStatus:async ticket=>({ticket,state:ticket===fx.losslessWrite.writeTicket?fx.losslessWrite.writeState:'unknown'}),
 writeTextFileAtomic:async(p,s,_timeout,options)=>{
  const lossless=options?.losslessSettingsWriteTicket!==undefined;
  const ticket=lossless?options.losslessSettingsWriteTicket:options?.gameCustomWriteTicket;
  const owner=lossless?fx.losslessWrite:fx;
  if(lossless)requireLosslessScope(options.powerScope);
  if(ticket!==undefined){
   if(ticket!==owner.writeTicket||owner.writeState!=='reserved')throw Error('fixture write ticket is not reserved');
   owner.writeState='running';
  }
  try{
   if(fx.atomicHook&&(await fx.atomicHook(p,s))===false)throw Error('atomic false receipt');
   fx.files.set(p,s);
   fx.writes.push({path:p,content:s});
   if(ticket!==undefined)owner.writeState='committed';
  }catch(error){
   if(ticket!==undefined)owner.writeState='failed';
   throw error;
  }
 },
 rename:async(a,b)=>{if(fx.renameHook){const result=await fx.renameHook(a,b);if(result!==undefined)return result;}if(!fx.files.has(a)){if(!fx.charts)return false;throw Error('rename source missing');}fx.files.set(b,fx.files.get(a));fx.files.delete(a);fx.renames.push({from:a,to:b});return true;},
};
function object(v){return v!==null&&typeof v==='object'&&!Array.isArray(v)}
function delta(current,base,next){
 if(JSON.stringify(base)===JSON.stringify(next))return current;
 if(!object(next)||(!object(base)&&base!==null))return next;
 const result=object(current)?current:{};
 if(object(base))for(const k of Object.keys(base))if(!(k in next))delete result[k];
 for(const k of Object.keys(next))if(!object(base)||!(k in base)||JSON.stringify(base[k])!==JSON.stringify(next[k]))result[k]=delta(result[k],object(base)&&k in base?base[k]:null,next[k]);
 return result;
}
function fill(current,next){for(const k of Object.keys(next)){if(!(k in current))current[k]=next[k];else if(object(current[k])&&object(next[k]))fill(current[k],next[k])}return current}
export const settingsStore={read:async(p,known)=>{
 await Promise.resolve();fx.stats++;const current=fx.files.get(p);const stamp=current===undefined?'missing':current;
 if(known!==null&&known===stamp&&stamp!=='missing')return {stamp,unchanged:true};
 try{return {stamp,unchanged:false,content:await fs.readTextFile(p)}}catch(e){if(fx.files.has(p))throw Error('读取配置文件失败：'+e.message);return {stamp:'missing',unchanged:false,content:''}}
},write:async(p,s,metadata)=>{
 fx.writes.push({path:p,content:s,metadata});if(fx.failWrite)return false;
 if(fx.commitHook)await fx.commitHook(p);
 const incoming=JSON.parse(s);let old;try{old=JSON.parse(fx.files.get(p)||'{}')}catch{old={}};
 const next=metadata ? (metadata.initialize?fill(structuredClone(old),incoming):delta(structuredClone(old),metadata.baseline,incoming)) : incoming;
 // Mirror the currently inspected native document writer's owner protections.
 for(const k of ['domainLogs','steamDeckMouse'])if(k in old)next[k]=old[k];
 if(old.input&&(old.input.revision??-1)>(next.input?.revision??-1))next.input=old.input;
 fx.files.set(p,JSON.stringify(next));return metadata?{ok:true,content:JSON.stringify(next)}:true;
}};
`;
async function fixture(imports, initialIpc = {}, { virtualCharts = false } = {}){
 const result=await build({stdin:{contents:imports,resolveDir:root,loader:'ts'},bundle:true,external:['vue'],format:'cjs',platform:'node',write:false,metafile:true,alias:{'@':path.join(root,'src')},plugins:[{name:'strict-memory-api',setup(b){b.onLoad({filter:/steamCharts\.ts$/},()=>({contents:readChartSource().toString('utf8'),loader:'ts',resolveDir:path.join(root,'src/bridge')}));b.onLoad({filter:/api\.ts$/},()=>({contents:fakeApi,loader:'ts'}));b.onLoad({filter:/ipc\.ts$/},()=>({contents:`export class IpcRemoteError extends Error {};export class IpcPostError extends Error {};export class IpcTimeoutError extends Error { constructor(command){super("IPC command timed out: "+command);this.command=command;this.code="IPC_TIMEOUT";} };export const isNativeRuntime=false;export const invoke=async(c,a)=>{const f=globalThis.__fixture.ipc[c];if(!f)throw Error('Forbidden fixture IPC '+c);return f(a)};export const on=()=>()=>{};export const notify=()=>{};`,loader:'ts'}));}}]});
 const data={charts:virtualCharts,existsHook:null,dirs:new Set(),fileTimes:new Map(),statReads:[],statHook:null,mkdirHook:null,renameHook:null,stats:0,commitHook:null,atomicHook:null,ipc:gameCustomOnly?{'power.lifecycle':async()=>({phase:'suspended',known:true,generation:1,publicationRevision:1,observedNotificationSequence:1,notificationPending:false,hardwareWritesAllowed:false,inputReady:false})}:initialIpc,files:new Map(),reads:[],writes:[],renames:[],failWrite:false,readHook:null,services:{},writeTicket:0,writeState:'unknown',losslessWrite:{writeTicket:0,writeState:'unknown'}};
 const local=new Map(),events=[];const module={exports:{}};
 const clock={now:Date.now(),next:0,timers:new Map()};
 const timer=(fn,ms=0)=>{const id=++clock.next;clock.timers.set(id,{at:clock.now+ms,fn});return id};
 class ClockDate extends Date {constructor(...args){super(...(args.length?args:[clock.now]))}static now(){return clock.now}}
 const advance=async ms=>{const until=clock.now+ms;for(let i=0;i<512;++i){await ticks();const due=[...clock.timers].filter(([,v])=>v.at<=until).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;clock.now=Math.max(clock.now,due[1].at);clock.timers.delete(due[0]);due[1].fn();}clock.now=until;await ticks()};
 const context={btoa,Audio:class{addEventListener(){}removeAttribute(){}load(){}pause(){}play(){return Promise.resolve()}},module,exports:module.exports,require,console,process:{env:{NODE_ENV:'production'},platform:'win32',version:process.version},structuredClone,TextEncoder,TextDecoder,AbortController,URL,performance,queueMicrotask,setTimeout:fixtureTimeout,clearTimeout:clearFixtureTimer,setInterval:fixtureInterval,clearInterval:clearFixtureTimer,__fixture:data,
 document:{visibilityState:'visible',addEventListener(){},removeEventListener(){},querySelector(){return null}},
 window:{location:{hash:'#/schedule'},addEventListener(){},removeEventListener(){},dispatchEvent(e){events.push(e);return true},setTimeout:fixtureTimeout,clearTimeout:clearFixtureTimer},
 CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail}},
 localStorage:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,String(v)),removeItem:k=>local.delete(k)},
 };
 if(gameCustomOnly){delete context.window;delete context.document;} // Data-only original config scope has no mounted UI/TDP startup owner.
 if(virtualCharts)Object.assign(context,{Date:ClockDate,setTimeout:timer,clearTimeout:id=>clock.timers.delete(id)});

 vm.runInNewContext(result.outputFiles[0].text,context,{filename:'memory-only-global-config.cjs'});
 const bundle=result.outputFiles[0].text;
 fixtureRecords.push({inputs:Object.keys(result.metafile.inputs),bundleSha256:createHash('sha256').update(bundle).digest('hex'),data});
 if(chartsOnly&&process.env.YMCC_GLOBAL_CONFIG_REPORT){const dir=path.join(path.dirname(process.env.YMCC_GLOBAL_CONFIG_REPORT),'bundles');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,String(fixtureRecords.length)+'.cjs'),bundle);}
 if(gameCustomOnly&&process.env.YMCC_GLOBAL_CONFIG_REPORT){const dir=path.join(path.dirname(process.env.YMCC_GLOBAL_CONFIG_REPORT),'bundles');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,String(fixtureRecords.length)+'.cjs'),bundle,{flag:'wx'});fs.writeFileSync(path.join(dir,String(fixtureRecords.length)+'.metafile.json'),JSON.stringify(result.metafile,null,2),{flag:'wx'});}
 const repo=module.exports.repo;
 const initial=repo?.normalizeSettings({tdp:{tdpMax:37,fpsLimit:75,float:{target:120,profile:'none',tdpStrategy:'none'}}});
 if(repo)data.files.set(repo.SETTINGS_FILE,JSON.stringify(initial));
 return {...module.exports,data,initial,events,advance,clock,compiled:{inputs:Object.keys(result.metafile.inputs),sha256:createHash('sha256').update(result.outputFiles[0].text).digest('hex')}};
}
const base=`export * as repo from './src/bridge/settingsRepository';`;
const cases=[];
const readyFixtureIpc = () => ({'power.lifecycle': async () => ({phase:'ready',known:true,inputReady:true,hardwareWritesAllowed:true,
 generation:61,suspendSerial:0,publicationRevision:1,observedNotificationSequence:1,notificationPending:false})});
async function withFixtureReady(f, run) {
 let release;
 try {
  await new Promise((resolve, reject) => {
   const deadline = fixtureTimeout(() => reject(new Error('Fixture Ready readback timed out')), 1000);
   release = f.power.onSharedPowerLifecycle(state => {
    if (!f.power.isSharedPowerLifecycleAdmitted(state)) return;
    clearFixtureTimer(deadline);
    resolve();
   });
  });
  return await run();
 } finally {
  release?.();
 }
}
async function check(name,run){if(updaterOnly&&name!==updaterInitializationCase)return;if(gameCustomOnly&&!/game-custom/i.test(name))return;if(chartsOnly&&!/chart/i.test(name))return;try{await run();cases.push({name,ok:true});console.log('PASS '+name)}catch(e){cases.push({name,ok:false,error:e.message});console.log('FAIL '+name+': '+e.message)}finally{for(const timer of fixtureTimers)clearFixtureTimer(timer)}}
const ticks=async()=>{for(let i=0;i<12;i++)await Promise.resolve()};
await check('coalesced initial settings readers own different snapshots',async()=>{
 const f=await fixture(base);const [a,b]=await Promise.all([f.repo.loadSettings(),f.repo.loadSettings()]);
 a.tdp.tdpMax=199;assert.equal(b.tdp.tdpMax,37,'another reader received the same mutable initial-load object');
});
await check('native background changes survive a later unrelated UI save',async()=>{
 const f=await fixture(base);await f.repo.loadSettings();const disk=JSON.parse(f.data.files.get(f.repo.SETTINGS_FILE));
 disk.background.asset={file:'native-new.png',enabled:true};f.data.files.set(f.repo.SETTINGS_FILE,JSON.stringify(disk));
 await f.repo.saveSettingsSection('ui',{theme:'red-black'});
 assert.equal(JSON.parse(f.data.files.get(f.repo.SETTINGS_FILE)).background.asset.file,'native-new.png','stale full-document write erased a native change');
});
await check('settings reads observe external persisted updates',async()=>{
 const f=await fixture(base);await f.repo.loadSettings();const disk=JSON.parse(f.data.files.get(f.repo.SETTINGS_FILE));disk.sleep.externalMarker=42;
 f.data.files.set(f.repo.SETTINGS_FILE,JSON.stringify(disk));const loaded=await f.repo.readSettingsSection('sleep');
 assert.equal(loaded.externalMarker,42,'the shared cache never invalidated');
});
await check('changing settings directories isolates an in-flight old load',async()=>{
 const f=await fixture(base);const oldPath=f.repo.SETTINGS_FILE;let release;
 f.data.readHook=async p=>{if(p===oldPath)return new Promise(r=>{release=r});if(!f.data.files.has(p))throw Error('missing fixture');return f.data.files.get(p)};
 const oldLoad=f.repo.loadSettings();await ticks();assert.equal(typeof release,'function');
 f.repo.setSettingsDirectory('Q:\\CONFIG-B');const nextPath=f.repo.SETTINGS_FILE;const next=f.repo.normalizeSettings({tdp:{tdpMax:91}});f.data.files.set(nextPath,JSON.stringify(next));
 const newLoad=f.repo.loadSettings();release(JSON.stringify(f.initial));await oldLoad.catch(()=>{});
 assert.equal((await newLoad).tdp.tdpMax,91,'the new directory reused the previous directory load/cache');
});
await check('queued old-directory writes cannot be redirected into a new directory',async()=>{
 const f=await fixture(base);await f.repo.loadSettings();const old=f.repo.SETTINGS_FILE;
 const pending=f.repo.saveSettingsSection('sleep',{oldDirectoryOnly:true});f.repo.setSettingsDirectory('Q:\\CONFIG-B');
 const next=f.repo.SETTINGS_FILE;f.data.files.set(next,JSON.stringify(f.initial));await pending.catch(()=>{});
 assert.equal(JSON.parse(f.data.files.get(next)).sleep.oldDirectoryOnly,undefined,'old request wrote into the newly selected directory');
 assert.notEqual(old,next);
});
await check('existing unreadable settings are not renamed or overwritten',async()=>{
 const f=await fixture(base);const file=f.repo.SETTINGS_FILE,before=f.data.files.get(file);
 f.data.readHook=async p=>{if(p===file)throw Error('simulated sharing violation');throw Error('missing fixture')};
 await assert.rejects(f.repo.loadSettings({requireReady:true}),/读取配置文件失败/);assert.equal(f.data.files.get(file),before);assert.equal(f.data.writes.length,0);assert.equal(f.data.renames.length,0);
});
await check('UI setter captures the submitted patch before waiting in its own queue',async()=>{
 const f=await fixture(base+`export * as ui from './src/bridge/uiSettings';`);await f.ui.loadUiSettings();
 const patch={backgroundOpacity:0.3};const pending=f.ui.setUiSettings(patch);patch.backgroundOpacity=0.7;await pending;
 assert.equal(JSON.parse(f.data.files.get(f.repo.SETTINGS_FILE)).ui.backgroundOpacity,0.3,'UI queue captured a later mutation rather than the submitted value');
});
await check('saving a TDP maximum does not restore an obsolete float target',async()=>{
 const f=await fixture(base+`export * as yeman from './src/bridge/yeman';`);await f.yeman.readTdp('ac');
 await f.repo.saveSettingsSection('tdp',{float:{target:75,profile:'bal',tdpStrategy:'small'}});
 await f.yeman.saveTdp('ac',44);const persisted=JSON.parse(f.data.files.get(f.repo.SETTINGS_FILE));
 assert.equal(persisted.tdp.tdpMax,44);assert.equal(persisted.tdp.float.target,75,'TDP control cache wrote its old whole section over the new float target');
});
await check('saving game-custom data never replaces a valid backup with corrupt main data',async()=>{
 const f=await fixture(base+`export * as schedule from './src/bridge/performanceSchedule';`);
 const dir=path.win32.dirname(f.repo.SETTINGS_FILE),main=dir+'\\game-custom.json',backup=main+'.bak';
 const good=JSON.stringify({version:1,entries:{'fixture.exe':{enabled:true,displayName:'kept'}}});f.data.files.set(main,'{broken');f.data.files.set(backup,good);
 await f.schedule.saveGameCustomConfig({version:1,entries:{}});
 assert.equal(f.data.files.get(backup),good,'corrupt main content overwrote the recoverable standalone backup');
});
await check('a temporarily unreadable game-custom main file is not treated as an empty config',async()=>{
 const f=await fixture(base+`export * as schedule from './src/bridge/performanceSchedule';`);
 const main=path.win32.dirname(f.repo.SETTINGS_FILE)+'\\game-custom.json';f.data.files.set(main,JSON.stringify({version:1,entries:{'fixture.exe':{enabled:true}}}));
 f.data.readHook=async p=>{if(p===main)throw Error('simulated sharing violation');if(!f.data.files.has(p))throw Error('missing fixture');return f.data.files.get(p)};
 await assert.rejects(f.schedule.loadGameCustomConfig('ensure',{requireReady:true}),/read|读取|sharing/i);
});
async function losslessFixture(localAppDataEnvironment = async () => 'Q:\\LocalData') {
 const f = await fixture(base + `export * as quick from './src/bridge/quickapp';
  export * as power from './src/bridge/powerLifecycleState';`, readyFixtureIpc());
 f.data.services.paths = { localAppDataEnvironment };
 f.data.services.losslessRuntime = { detect: async () => ({known:true,running:false}) };
 f.data.services.steamInformation = { installationRoots: async () => [] };
 return f;
}
await check('a rejected LOCALAPPDATA lookup is retried instead of permanently cached',async()=>{
 let attempts=0;const localData=path.win32.normalize('Q:/LocalData');
 const f=await losslessFixture(async()=>{if(++attempts===1)throw Error('first-localdata-failure');return localData;});
 f.data.files.set(path.win32.join(localData,'Lossless Scaling','Settings.xml'),'<Settings>\n  <GameProfiles>\n  </GameProfiles>\n</Settings>');
 await withFixtureReady(f, () => assert.rejects(f.quick.ensureLsProfile('Q:/fixture.exe'),/first-localdata-failure/));
 await withFixtureReady(f, () => f.quick.ensureLsProfile('Q:/fixture.exe'));assert.equal(attempts,2);
});
const online=(name='network',start=100)=>({status:200,body:JSON.stringify({top_sellers:{items:Array.from({length:5},(_,i)=>({id:start+i,name:name+'-'+i,large_capsule_image:'https://fixture.invalid/img.png'}))}})});
const chartFile=f=>[...f.data.files.keys()].find(p=>p.endsWith('\\SteamCharts\\steam.json'));
const configureOnline=(f,name='network',start=100)=>{f.data.services.http={request:async()=>online(name,start)}};
function seedChart(f){
 const source=readChartSource().toString('utf8').match(/const STEAM_FEATURED_URL = '([^']+)'/)[1];
 const dir=f.repo?path.win32.dirname(f.repo.SETTINGS_FILE):'Q:\\ChartsFixture\\PowerControl';f.data.dirs.add(dir);f.data.dirs.add(dir+'\\SteamCharts');f.data.services.app={powerControlDir:async()=>dir};
 const items=Array.from({length:5},(_,i)=>({rank:i+1,appId:i+1,name:'cached-'+i,url:'https://store.steampowered.com/app/'+(i+1),imageUrl:'https://fixture.invalid/image.png',fallbackImageUrl:'https://fixture.invalid/fallback.png'}));
 f.data.files.set(dir+'\\SteamCharts\\steam.json',JSON.stringify({schemaVersion:2,mode:'steam',source,refreshedAt:new Date().toISOString(),period:'fixture',items}));
}
await check('concurrent Steam chart readers cannot mutate each others item records',async()=>{
 const f=await chartFixture();
 const [a,b]=await Promise.all([f.charts.loadSteamCharts('steam'),f.charts.loadSteamCharts('steam')]);
 a.items[0].name='caller-mutation';assert.equal(b.items[0].name,'cached-0','coalesced chart callers share mutable item records');
});
await check('forced chart refresh does not silently reuse an in-flight ordinary cache hit',async()=>{
 const f=await chartFixture();let requests=0;
 f.data.services.http={request:async()=>{requests++;return {status:200,body:JSON.stringify({top_sellers:{items:Array.from({length:5},(_,i)=>({id:i+1,name:'online-'+i,large_capsule_image:'https://fixture.invalid/image.png',small_capsule_image:'https://fixture.invalid/fallback.png'}))}})}}};
 const ordinary=f.charts.loadSteamCharts('steam');const forced=f.charts.loadSteamCharts('steam',true);await ordinary;
 const result=await forced;assert.equal(result.fromCache,false,'manual refresh reused an ordinary cache-only request');assert.equal(requests,1);
});

await check('native changes made between read and commit survive and enter cache',async()=>{
 const f=await fixture(base);await f.repo.loadSettings();f.data.commitHook=async p=>{f.data.commitHook=null;const d=JSON.parse(f.data.files.get(p));d.background.concurrent='native';d.tdp.float.target=66;d.future={opaque:'kept'};d.fan.opaqueSentinel='fan';d.input.nativeUnknown='input';f.data.files.set(p,JSON.stringify(d))};
 await f.repo.saveSettingsSection('ui',{theme:'cyberpunk'});const d=await f.repo.loadSettings();assert.equal(d.background.concurrent,'native');assert.equal(d.tdp.float.target,66);assert.equal(d.fan.opaqueSentinel,'fan');assert.equal(d.input.nativeUnknown,'input');assert.equal(d.future.opaque,'kept');
});
await check('unchanged explicit reads validate metadata without repeated JSON/file reads',async()=>{
 const f=await fixture(base);await f.repo.loadSettings();const reads=f.data.reads.length;
 for(let i=0;i<40;i++)await f.repo.loadSettings();assert.equal(f.data.reads.length,reads);assert.equal(f.data.stats,41);
});
await check('failed saves do not advance cache and the queue remains live',async()=>{
 const f=await fixture(base);await f.repo.loadSettings();f.data.failWrite=true;
 await assert.rejects(f.repo.saveSettingsSection('tdp',{tdpMax:99}),/写入失败/);assert.equal((await f.repo.loadSettings()).tdp.tdpMax,37);
 f.data.failWrite=false;await f.repo.saveSettingsSection('tdp',{tdpMax:42});assert.equal((await f.repo.loadSettings()).tdp.tdpMax,42);
});
await check('failed initial migration remains retryable and cannot publish defaults as durable',async()=>{
 const f=await fixture(base);f.data.files.delete(f.repo.SETTINGS_FILE);f.data.failWrite=true;await assert.rejects(f.repo.loadSettings({requireReady:true}),/写入失败/);assert.equal(f.data.files.has(f.repo.SETTINGS_FILE),false);
 f.data.failWrite=false;await f.repo.loadSettings();assert.equal(f.data.files.has(f.repo.SETTINGS_FILE),true);
});
await check('unreadable backup does not archive a corrupt main or manufacture empty settings',async()=>{
 const f=await fixture(base);f.data.files.set(f.repo.SETTINGS_FILE,'{broken');f.data.files.set(f.repo.SETTINGS_BACKUP_FILE,JSON.stringify(f.initial));f.data.readHook=async p=>{if(p===f.repo.SETTINGS_BACKUP_FILE)throw Error('sharing denied');if(!f.data.files.has(p))throw Error('missing');return f.data.files.get(p)};
 await assert.rejects(f.repo.loadSettings({requireReady:true}),/读取/);assert.equal(f.data.files.get(f.repo.SETTINGS_FILE),'{broken');assert.equal(f.data.renames.length,0);assert.equal(f.data.writes.length,0);
});
await check('UI partial save does not replay unrelated stale UI fields',async()=>{
 const f=await fixture(base+`export * as ui from './src/bridge/uiSettings';`);await f.ui.loadUiSettings();const d=JSON.parse(f.data.files.get(f.repo.SETTINGS_FILE));d.ui.backgroundBlur=17;d.ui.future={opaque:true};f.data.files.set(f.repo.SETTINGS_FILE,JSON.stringify(d));await f.ui.setUiSettings({backgroundOpacity:0.31});
 const result=JSON.parse(f.data.files.get(f.repo.SETTINGS_FILE));assert.equal(result.ui.backgroundBlur,17);assert.equal(result.ui.future.opaque,true);
});
await check('UI reads report runtime fallback and retry after read errors',async()=>{
 const f=await fixture(base+`export * as ui from './src/bridge/uiSettings';`);await f.ui.loadUiSettings();f.repo.clearSettingsCache();f.data.readHook=async()=>{throw Error('sharing denied')};await f.ui.loadUiSettings();assert.equal(f.repo.getSettingsRecoveryState().reason,'read-failed');
 f.data.readHook=null;await f.ui.loadUiSettings();assert.equal(f.ui.getUiSettings().theme,'blue-black');
});
await check('CPU profiles observe newer persisted profiles and retry after runtime fallback',async()=>{
 const f=await fixture(base+`export * as cpu from './src/bridge/cpuProfiles';`);await f.cpu.loadCpuProfiles();const d=JSON.parse(f.data.files.get(f.repo.SETTINGS_FILE));d.cpu.active='extreme';d.cpu.profiles={balanced:{acFreq:3333}};f.data.files.set(f.repo.SETTINGS_FILE,JSON.stringify(d));const c=await f.cpu.loadCpuProfiles();assert.equal(c.active,'extreme');assert.equal(c.profiles.balanced.acFreq,3333);
 f.repo.clearSettingsCache();f.data.readHook=async()=>{throw Error('sharing denied')};await f.cpu.loadCpuProfiles();assert.equal(f.repo.getSettingsRecoveryState().reason,'read-failed');f.data.readHook=null;assert.equal((await f.cpu.loadCpuProfiles()).active,'extreme');
});
await check('retired CPU autostart saves preserve the entire settings document without IO',async()=>{
 const f=await fixture(base+`export * as startup from './src/bridge/autostart';`);const original=f.data.files.get(f.repo.SETTINGS_FILE);
 await Promise.all([f.startup.writeCcdAutostart(true,2),f.startup.writeUvAutostart(true,'safe','amd')]);
 assert.equal(f.data.files.get(f.repo.SETTINGS_FILE),original);assert.equal(f.data.writes.length,0);
});
await check('autofloat queued writes capture distinct submitted states',async()=>{
 const f=await fixture(base+`export * as auto from './src/bridge/autofloat';`);
 await Promise.all([f.auto.setFloatTarget(80),f.auto.setFloatTarget(90)]);
 const writes=f.data.writes.filter(w=>w.metadata&&!w.metadata.initialize).map(w=>JSON.parse(w.content).tdp.float.target);assert.deepEqual(writes,[80,90]);
});
await check('game-custom cold read and save cannot finish in reversed durable order',async()=>{
 const f=await fixture(base+`export * as schedule from './src/bridge/performanceSchedule';`);const main=path.win32.dirname(f.repo.SETTINGS_FILE)+'\\game-custom.json';f.data.files.set(main,JSON.stringify({version:1,entries:{'old.exe':{enabled:true}}}));
 const cold=f.schedule.loadGameCustomConfig(),save=f.schedule.saveGameCustomConfig({version:1,entries:{'new.exe':{enabled:true}}});await cold;await save;assert.equal(f.schedule.getGameCustomConfig().entries['old.exe'],undefined);assert.equal(f.schedule.getGameCustomConfig().entries['new.exe'].enabled,true);
});
await check('game-custom save failure does not publish cache or changed events',async()=>{
 const f=await fixture(base+`export * as schedule from './src/bridge/performanceSchedule';`);const main=path.win32.dirname(f.repo.SETTINGS_FILE)+'\\game-custom.json';const original=JSON.stringify({version:1,entries:{'old.exe':{enabled:true}}});f.data.files.set(main,original);await f.schedule.loadGameCustomConfig();let events=0;f.schedule.onGameCustomConfigChanged(()=>events++);f.data.atomicHook=async p=>{if(p===main)throw Error('atomic denied')};await assert.rejects(f.schedule.saveGameCustomConfig({version:1,entries:{}}),/atomic denied/);assert.equal(events,0);assert.equal(f.data.files.get(main),original);assert.equal(f.schedule.getGameCustomConfig().entries['old.exe'].enabled,true);
});
await check('game-custom backup failure prevents main change and a later save succeeds',async()=>{
 const f=await fixture(base+`export * as schedule from './src/bridge/performanceSchedule';`);const main=path.win32.dirname(f.repo.SETTINGS_FILE)+'\\game-custom.json';const original=JSON.stringify({version:1,entries:{'old.exe':{enabled:true}}});f.data.files.set(main,original);f.data.atomicHook=async p=>{if(p===main+'.bak')throw Error('backup denied')};await assert.rejects(f.schedule.saveGameCustomConfig({version:1,entries:{}}),/backup denied/);assert.equal(f.data.files.get(main),original);f.data.atomicHook=null;await f.schedule.saveGameCustomConfig({version:1,entries:{}});assert.equal(Object.keys(JSON.parse(f.data.files.get(main)).entries).length,0);
});
await check('retained game-custom unknown fields survive but deleted entries do not resurrect',async()=>{
 const f=await fixture(base+`export * as schedule from './src/bridge/performanceSchedule';`);const main=path.win32.dirname(f.repo.SETTINGS_FILE)+'\\game-custom.json';f.data.files.set(main,JSON.stringify({version:1,future:{opaque:true},entries:{'keep.exe':{future:'kept',ac:{future:'nested'}},'delete.exe':{enabled:true}}}));await f.schedule.saveGameCustomConfig({version:1,entries:{'keep.exe':{enabled:false}}});const d=JSON.parse(f.data.files.get(main));assert.equal(d.future.opaque,true);assert.equal(d.entries['keep.exe'].future,'kept');assert.equal(d.entries['keep.exe'].ac.future,'nested');assert.equal(d.entries['delete.exe'],undefined);
});
await check('CPU lock failed save leaves synchronous cache on durable state',async()=>{
 const f=await fixture(base+`export * as lock from './src/bridge/cpulock';`);await f.lock.loadCpuLock();const original=f.lock.getCpuLock();f.data.failWrite=true;await assert.rejects(f.lock.setCpuLock('ac',{freq:2222},false),/写入失败/);assert.deepEqual(f.lock.getCpuLock(),original);f.data.failWrite=false;await f.lock.setCpuLock('ac',{freq:2222},false);assert.equal(f.lock.getCpuLock('ac').freq,2222);
});
await check('CPU lock queued patch capture and independent AC/DC saves are isolated',async()=>{
 const f=await fixture(base+`export * as lock from './src/bridge/cpulock';`);await f.lock.loadCpuLock();const v={freq:2222};const a=f.lock.setCpuLock('ac',v,false);v.freq=4444;const b=f.lock.setCpuLock('dc',{freq:1111},false);await Promise.all([a,b]);assert.equal(f.lock.getCpuLock('ac').freq,2222);assert.equal(f.lock.getCpuLock('dc').freq,1111);
});
await check('Lossless Scaling concurrent profile saves retain both profiles',async()=>{
 const f=await losslessFixture();const file=path.win32.normalize('Q:/LocalData/Lossless Scaling/Settings.xml');f.data.files.set(file,'<Settings>\n  <GameProfiles>\n  </GameProfiles>\n</Settings>');await withFixtureReady(f, () => Promise.all([f.quick.ensureLsProfile('Q:/a.exe'),f.quick.ensureLsProfile('Q:/b.exe')]));assert.match(f.data.files.get(file),/a\.exe/);assert.match(f.data.files.get(file),/b\.exe/);
});
await check('Lossless Scaling rejects corrupt XML before touching a valid backup',async()=>{
 const f=await losslessFixture();const file=path.win32.normalize('Q:/LocalData/Lossless Scaling/Settings.xml');f.data.files.set(file,'<broken>');f.data.files.set(file+'.ymccbak','known-good');await withFixtureReady(f, () => assert.rejects(f.quick.ensureLsProfile('Q:/a.exe'),/格式/));assert.equal(f.data.files.get(file),'<broken>');assert.equal(f.data.files.get(file+'.ymccbak'),'known-good');
});
await check('Lossless Scaling backup failure prevents a main replacement',async()=>{
 const f=await losslessFixture();const file=path.win32.normalize('Q:/LocalData/Lossless Scaling/Settings.xml'),original='<Settings>\n  <GameProfiles>\n  </GameProfiles>\n</Settings>';f.data.files.set(file,original);f.data.atomicHook=async p=>{if(p.endsWith('.ymccbak'))throw Error('backup denied')};await withFixtureReady(f, () => assert.rejects(f.quick.ensureLsProfile('Q:/a.exe'),/backup denied/));assert.equal(f.data.files.get(file),original);
});
await check('forced chart online fixture actually parses fresh records',async()=>{
 const f=await chartFixture();f.data.services.http={request:async()=>({status:200,body:JSON.stringify({top_sellers:{items:Array.from({length:5},(_,i)=>({id:100+i,name:'online-'+i,large_capsule_image:'https://fixture.invalid/image.png'}))}})})};const result=await f.charts.loadSteamCharts('steam',true);assert.equal(result.fromCache,false);assert.equal(result.items[0].appId,100);assert.equal(result.items[0].name,'online-0');
});
await check(updaterInitializationCase,async()=>{
 const f=await fixture(base+`export * as updater from './src/bridge/updateManager';`);
 f.data.ipc['power.lifecycle']=async()=>({phase:'ready',known:true,inputReady:true,hardwareWritesAllowed:true,
  generation:61,suspendSerial:0,publicationRevision:1,observedNotificationSequence:1,notificationPending:false});
 let attempts=0;
 f.data.ipc['app.updateState']=async()=>{
  if(++attempts===1)throw Error('transient');
  return {phase:'installing',stage:'install',version:'99.0.0',sha256:'A'.repeat(64),installerActive:false};
 };
 assert.deepEqual(await Promise.all([f.updater.ensureUpdateManager(),f.updater.ensureUpdateManager()]),[false,false]);
 assert.equal(attempts,1);
 assert.equal(await f.updater.ensureUpdateManager(),true);
 assert.equal(attempts,2);
 assert.equal(f.updater.updateSnapshot.phase,'interrupted');
});
await check('coalesced game-detection callers own separate mutable records',async()=>{
 const f = await fixture(base + `export * as game from './src/bridge/gamedetect';
  export * as power from './src/bridge/powerLifecycleState';`, readyFixtureIpc());
 let reads = 0;
 f.data.ipc['game.detect'] = async args => {
  assert.equal(args.expectedPowerGeneration, 61);
  assert.equal(args.expectedPowerNotificationSequence, 1);
  reads++;
  return {pid:42,processCreated:'12345',name:'fixture.exe',title:'fixture'};
 };
 await withFixtureReady(f, async () => {
  const [first, second] = await Promise.all([f.game.detectGame(),f.game.detectGame()]);
  assert.equal(reads, 1);
  first.title = 'poison';
  assert.equal(second.title, 'fixture');
 });
});

await check('module-level UI queue cannot redirect an old submission after directory switch',async()=>{
 const f=await fixture(base+`export * as ui from './src/bridge/uiSettings';`);await f.ui.loadUiSettings();const pending=f.ui.setUiSettings({theme:'red-black'});f.repo.setSettingsDirectory('Q:\\NEXT-CONFIG');f.data.files.set(f.repo.SETTINGS_FILE,JSON.stringify(f.repo.normalizeSettings({ui:{theme:'cyberpunk'}})));await assert.rejects(pending,/目录已切换/);assert.equal(JSON.parse(f.data.files.get(f.repo.SETTINGS_FILE)).ui.theme,'cyberpunk');
});
await check('cache clear cancels a same-directory obsolete in-flight read',async()=>{
 const f=await fixture(base);let release;const file=f.repo.SETTINGS_FILE;f.data.readHook=async p=>{if(p===file)return new Promise(r=>release=r);throw Error('missing')};const old=f.repo.loadSettings();await ticks();f.repo.clearSettingsCache();f.data.readHook=null;const d=JSON.parse(f.data.files.get(file));d.tdp.tdpMax=71;f.data.files.set(file,JSON.stringify(d));const fresh=f.repo.loadSettings();release(JSON.stringify(f.initial));await assert.rejects(old,/目录已切换/);assert.equal((await fresh).tdp.tdpMax,71);
});
await check('tray application failure is visible and restores durable preference',async()=>{
 const f=await fixture(base+`export * as resident from './src/bridge/trayResident';`);f.data.services.tray={setResident:async()=>{throw Error('apply denied')}};await assert.rejects(f.resident.setTrayResident(true),/apply denied/);assert.equal((await f.repo.readSettingsSection('tray')).resident,false);f.data.services.tray.setResident=async()=>true;await f.resident.setTrayResident(true);assert.equal((await f.repo.readSettingsSection('tray')).resident,true);
});
await check('music initialization retries and volume persistence failure is visible',async()=>{
 const f=await fixture(base+`export * as music from './src/bridge/music'; export * as power from './src/bridge/powerLifecycleState';`, readyFixtureIpc());
 let attempts=0;
 const writes=[];
 f.data.services.music={
  get:async()=>{if(++attempts===1)throw Error('get denied');return {volume:0.4,mode:'random'}},
  setVolume:async(requested, wire)=>{writes.push({requested, wire});throw Error('volume denied')},
 };
 await withFixtureReady(f, async()=>{
  await f.music.initMusic();
  await f.music.initMusic();
  assert.equal(attempts,2);
  assert.equal(f.music.volume.value,0.4);
  const permit=f.music.captureMusicWritePower();
  assert.ok(permit?.current());
  assert.equal(await f.music.persistVolume(0.4,permit),false);
  assert.equal(writes.length,1);
  assert.equal(writes[0].requested,0.4);
  assert.equal(writes[0].wire,permit.wire);
  assert.match(f.music.error.value,/音量保存失败.*volume denied/);
 });
});
await check('unreadable suspended-state file is retained without issuing resume',async()=>{
 const f=await fixture(base+`export * as gameproc from './src/bridge/gameproc';`);const file='C:\\SOFT\\YeMan\\PowerControl\\Sleep\\quickapp_suspended.json';f.data.files.set(file,'saved-process-identity');f.data.readHook=async()=>{throw Error('sharing denied')};const result=await f.gameproc.resumeGame();assert.equal(result.ok,false);assert.equal(f.data.files.get(file),'saved-process-identity');
});
async function trainerFixture() {
 const ipc = readyFixtureIpc();
 const f = await fixture(base+`export * as trainer from './src/bridge/gameTrainer'; export * as power from './src/bridge/powerLifecycleState';`, ipc);
 f.data.services.powerLifecycle={get:ipc['power.lifecycle']};
 f.data.services.app={powerControlDir:async()=> 'Q:\\PowerControl',dataDir:async()=> 'Q:\\Data'};
 f.data.files.set('Q:\\PowerControl\\YeManTrainerPrepare.ps1','fixture');
 return f;
}
await check('trainer pending write failure prevents launch of a worker with stale results',async()=>{
 const f=await trainerFixture();
 let workers=0;
 let pendingWrites=0;
 f.data.services.shell={hidden:async()=>{workers++;return {ok:true,pid:42}}};
 f.data.atomicHook=async(p,bytes)=>{
  assert.match(p,/\\requests\\[^\\]+\.json$/);
  assert.equal(JSON.parse(bytes).state,'queued');
  pendingWrites++;
  throw Error('pending denied');
 };
 await withFixtureReady(f,()=>assert.rejects(f.trainer.prepareGameTrainer('fixture'),/pending denied/));
 assert.equal(pendingWrites,1);
 assert.equal(workers,0);
});
await check('concurrent same-title trainer preparation shares one request and cleans its result',async()=>{
 const f=await trainerFixture();
 const paths=[];
 f.data.services.shell={hidden:async(_program,args)=>{
  const p=args[args.indexOf('-ResultPath')+1];
  const requestId=args[args.indexOf('-RequestId')+1];
  const pending=JSON.parse(f.data.files.get(p));
  assert.equal(pending.requestId,requestId);
  assert.equal(pending.gameName,'fixture');
  assert.equal(pending.state,'queued');
  paths.push(p);
  f.data.files.set(p,JSON.stringify({...pending,state:'unavailable'}));
  return {ok:true,pid:42};
 }};
 await withFixtureReady(f,async()=>{
  const first=f.trainer.prepareGameTrainer('fixture');
  const second=f.trainer.prepareGameTrainer('fixture');
  assert.equal(first,second);
  assert.equal((await first).state,'unavailable');
 });
 assert.equal(paths.length,1);
 assert.equal(f.data.files.has(paths[0]),false);
});

await check('unreadable legacy TDP number aborts migration instead of persisting defaults',async()=>{
 const f=await fixture(base);f.data.files.delete(f.repo.SETTINGS_FILE);const legacy=path.win32.dirname(f.repo.SETTINGS_FILE)+'\\tdp.txt';f.data.files.set(legacy,'44');f.data.readHook=async p=>{if(p===legacy)throw Error('legacy sharing denied');if(!f.data.files.has(p))throw Error('missing');return f.data.files.get(p)};await assert.rejects(f.repo.loadSettings({requireReady:true}),/读取配置文件失败/);assert.equal(f.data.files.has(f.repo.SETTINGS_FILE),false);assert.equal(f.data.files.get(legacy),'44');
});
await check('unreadable remembered power configuration does not run system power commands',async()=>{
 const f=await fixture(base+`export * as yeman from './src/bridge/yeman'; export * as power from './src/bridge/powerLifecycleState';`, readyFixtureIpc());
 const commands=[];
 f.data.services.shell=new Proxy({}, {get:(_target,method)=>(...args)=>{
  commands.push({method,args});
  throw Error('Unexpected system power command');
 }});
 const reads=[];
 f.data.readHook=async(p,_limit,options)=>{
  reads.push({p,options});
  throw Error('sharing denied');
 };
 await withFixtureReady(f, ()=>assert.rejects(f.yeman.reconcileRememberedPowerScheme(),/读取配置文件失败.*sharing denied/));
 assert.equal(reads.length,1);
 assert.equal(reads[0].p,f.repo.SETTINGS_FILE);
 assert.equal(JSON.stringify(reads[0].options.powerScope),'[61,0,1]');
 assert.equal(commands.length,0);
 assert.equal(f.data.writes.length,0);
});


async function settled(f,p){let value,error,done=false;p.then(v=>{value=v;done=true},e=>{error=e;done=true});for(let i=0;i<32&&!done;++i){await ticks();if(!done)await f.advance(1000)}assert.ok(done,'charts consumer remained pending after bounded virtual deadline');if(error)throw error;return value}
async function chartFixture(){const f=await fixture("export * as charts from './src/bridge/steamCharts';", {}, { virtualCharts: true });seedChart(f);configureOnline(f);return f}
await check('charts storm 64 readers merge one disk snapshot with independent records',async()=>{const f=await chartFixture();let n=0;f.data.services.http={request:async()=>{n++;return online()}};const values=await Promise.all(Array.from({length:64},()=>f.charts.loadSteamCharts('steam')));values[0].items[0].name='mutation';assert.equal(values[63].items[0].name,'cached-0');assert.equal(f.data.reads.filter(p=>p===chartFile(f)).length,1);assert.equal(n,0)});
await check('charts storm no-cache offline returns empty usable state',async()=>{const f=await chartFixture();f.data.files.delete(chartFile(f));f.data.services.http={request:async()=>{throw Error('fake-offline')}};const r=await settled(f,f.charts.loadSteamCharts('steam'));assert.equal(r.items.length,0);assert.equal(r.stale,true);assert.equal(r.cachePersisted,false);assert.ok(r.error)});
await check('charts storm fresh network survives failed cache write then explicit retry',async()=>{const f=await chartFixture();const file=chartFile(f),old=f.data.files.get(file);f.data.atomicHook=async()=>{throw Error('fake-write-denied')};let r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.items[0].name,'network-0');assert.equal(r.fromCache,false);assert.equal(r.cachePersisted,false);assert.ok(r.error);assert.equal(f.data.files.get(file),old);f.data.atomicHook=null;r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.cachePersisted,true);assert.equal(JSON.parse(f.data.files.get(file)).items[0].name,'network-0')});
await check('charts storm root failure never binds C default and retries after recovery',async()=>{const f=await chartFixture();let calls=0;f.data.services.app.powerControlDir=async()=>{calls++;if(calls===1)throw Error('location-denied');return 'Q:\\ChartsFixture\\PowerControl'};let r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.items[0].name,'network-0');assert.equal(r.cachePersisted,false);assert.equal(f.data.writes.length,0);r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.cachePersisted,true);assert.ok(calls>=2);assert.ok(f.data.writes.every(w=>w.path.startsWith('Q:')))});
await check('charts storm invalid roots never write or create fallback',async()=>{for(const dir of ['','relative','C:\\','Q:\\ok\\..\\escape','Q:\\bad:ads','\\\\server\\share']){const f=await chartFixture();f.data.services.app.powerControlDir=async()=>dir;const r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.items[0].name,'network-0');assert.equal(r.cachePersisted,false);assert.equal(f.data.writes.length,0)}});
await check('charts storm duplicate ranks app ids and far future dates never consumed',async()=>{for(const kind of ['rank','appId','future']){const f=await chartFixture(),file=chartFile(f);const raw=JSON.parse(f.data.files.get(file));if(kind==='future')raw.refreshedAt='2099-01-01T00:00:00Z';else raw.items[1][kind]=raw.items[0][kind];f.data.files.set(file,JSON.stringify(raw));const r=await settled(f,f.charts.loadSteamCharts('steam'));assert.equal(r.fromCache,false);assert.equal(r.items[0].name,'network-0')}});
await check('charts storm future schema original stays byte-exact and unconsumed',async()=>{const f=await chartFixture(),file=chartFile(f);const raw=JSON.parse(f.data.files.get(file));raw.schemaVersion=99;raw.future={keep:7};const bytes=JSON.stringify(raw);f.data.files.set(file,bytes);const r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.fromCache,false);assert.equal(r.cachePersisted,false);assert.equal(f.data.files.get(file),bytes);assert.equal(f.data.renames.length,0)});
await check('charts storm corrupt and oversize originals renamed as raw bytes before rebuilding',async()=>{for(const raw of ['{',new Uint8Array(2*1024*1024+1).fill(255)]){const f=await chartFixture(),file=chartFile(f);f.data.files.set(file,raw);const r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.cachePersisted,true);const kept=f.data.renames.find(v=>v.from===file);assert.ok(kept,'bad raw original not retained');assert.deepEqual(f.data.files.get(kept.to),raw);assert.equal(JSON.parse(f.data.files.get(file)).items[0].name,'network-0')}});
await check('charts storm refused read is unknown and never renamed or overwritten',async()=>{const f=await chartFixture(),file=chartFile(f),raw=f.data.files.get(file);f.data.readHook=async p=>{if(p===file)throw Error('ACCESS_DENIED');return f.data.files.get(p)};const r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.items[0].name,'network-0');assert.equal(r.cachePersisted,false);assert.equal(f.data.files.get(file),raw);assert.equal(f.data.renames.length,0)});
await check('charts storm hanging read releases active load and old continuation cannot write',async()=>{const f=await chartFixture(),file=chartFile(f),old=f.data.files.get(file);let release;f.data.readHook=p=>p===file?new Promise(resolve=>{release=resolve}):Promise.resolve(f.data.files.get(p));const first=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(first.items[0].name,'network-0');f.data.readHook=null;configureOnline(f,'retry',200);const second=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(second.items[0].name,'retry-0');assert.equal(second.cachePersisted,true);release(old);await ticks();assert.equal(JSON.parse(f.data.files.get(file)).items[0].name,'retry-0')});
await check('charts storm timed out HTTP cannot late write and next force succeeds',async()=>{const f=await chartFixture(),file=chartFile(f);let release;f.data.services.http={request:()=>new Promise(resolve=>{release=resolve})};const first=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(first.items[0].name,'cached-0');configureOnline(f,'newer',200);const next=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(next.cachePersisted,true);release(online('late-old',300));await ticks();assert.equal(JSON.parse(f.data.files.get(file)).items[0].name,'newer-0')});
await check('charts storm hanging location and write are bounded and explicitly retriable',async()=>{for(const kind of ['location','write']){const f=await chartFixture();let release;if(kind==='location')f.data.services.app.powerControlDir=()=>new Promise(resolve=>{release=resolve});else f.data.atomicHook=()=>new Promise(resolve=>{release=resolve});const first=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(first.items[0].name,'network-0');assert.equal(first.cachePersisted,false);if(kind==='location')f.data.services.app.powerControlDir=async()=> 'Q:\\ChartsFixture\\PowerControl';else f.data.atomicHook=null;configureOnline(f,'retried',200);const next=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(next.items[0].name,'retried-0');assert.equal(next.cachePersisted,true);release(kind==='location'?'Q:\\ChartsFixture\\PowerControl':undefined);await ticks();assert.equal(JSON.parse(f.data.files.get(chartFile(f))).items[0].name,'retried-0')}});
await check('charts storm another writer changed snapshot cannot be claimed persisted',async()=>{const f=await chartFixture(),file=chartFile(f);let external;f.data.services.http={request:async()=>{external=JSON.parse(f.data.files.get(file));external.items[0].name='external-writer';external=JSON.stringify(external);f.data.files.set(file,external);return online()}};const r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.items[0].name,'network-0');assert.equal(r.cachePersisted,false);assert.equal(f.data.files.get(file),external)});
await check('charts storm bad rename receipt does not report durable cache success',async()=>{const f=await chartFixture(),file=chartFile(f),old=f.data.files.get(file);f.data.renameHook=async()=>false;const r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.items[0].name,'network-0');assert.equal(r.cachePersisted,false);assert.equal(f.data.files.get(file),old)});


await check('charts storm 64 forced callers behind ordinary cache share one HTTP refresh',async()=>{const f=await chartFixture();let n=0;f.data.services.http={request:async()=>{n++;return online()}};const ordinary=f.charts.loadSteamCharts('steam');const pending=Array.from({length:64},()=>f.charts.loadSteamCharts('steam',true));assert.equal((await ordinary).fromCache,true);const values=await Promise.all(pending);assert.equal(n,1);assert.equal(values[0].fromCache,false);values[0].items[0].name='mutated';assert.equal(values[63].items[0].name,'network-0')});
await check('charts storm cache stat and mkdir failures never fake persisted success',async()=>{for(const type of ['stat','mkdir','exists']){const f=await chartFixture();if(type==='stat')f.data.statHook=async()=>({size:0,modified:1,isDir:'yes',isFile:false});if(type==='mkdir'){f.data.dirs.delete('Q:\\ChartsFixture\\PowerControl\\SteamCharts');f.data.mkdirHook=async()=>false}if(type==='exists')f.data.existsHook=async()=>null;const r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.items[0].name,'network-0');assert.equal(r.cachePersisted,false);assert.ok(r.error)}});
await check('charts storm failed raw backup leaves original and can explicitly retry',async()=>{const f=await chartFixture(),file=chartFile(f);f.data.files.set(file,'');f.data.renameHook=async()=>{throw Error('fake-rename-denied')};let r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.cachePersisted,false);assert.equal(f.data.files.get(file),'');f.data.renameHook=null;r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.cachePersisted,true);const old=f.data.renames.find(x=>x.from===file);assert.ok(old);assert.equal(f.data.files.get(old.to),'')});
await check('charts storm pending canonical rename is bounded and fences later internal commits',async()=>{const f=await chartFixture();let release;f.data.renameHook=()=>new Promise(resolve=>{release=resolve});const first=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(first.cachePersisted,false);configureOnline(f,'newer',200);const second=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(second.items[0].name,'newer-0');assert.equal(second.cachePersisted,false);f.data.renameHook=null;release(undefined);await ticks();configureOnline(f,'final',300);const final=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(final.cachePersisted,true);assert.equal(JSON.parse(f.data.files.get(chartFile(f))).items[0].name,'final-0')});
await check('charts storm SteamDeck ranks hydrate only complete unique identities',async()=>{for(const bad of [false,true]){const f=await chartFixture();const ranks=Array.from({length:20},(_,i)=>({rank:i+1,appid:i+1000}));if(bad)ranks[1].rank=1;let requests=0;f.data.services.http={request:async url=>{requests++;if(url.includes('GetMostPlayed'))return {status:200,body:JSON.stringify({response:{ranks}})};return {status:200,body:JSON.stringify(Object.fromEntries(ranks.map(x=>[x.appid,{success:true,data:{name:'deck-'+x.appid,header_image:'https://fixture.invalid/img.png'}}])))}}};const r=await settled(f,f.charts.loadSteamCharts('steamdeck',true));assert.equal(r.items.length,bad?0:20);assert.equal(r.cachePersisted,!bad);if(!bad)assert.equal(requests,2)}});
await check('charts storm oversize HTTP and cache timestamp retain trusted old or empty result',async()=>{const f=await chartFixture();f.data.services.http={request:async()=>({status:200,body:' '.repeat(8*1024*1024+1)})};const r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.items[0].name,'cached-0');assert.equal(r.stale,true);assert.ok(r.error)});


await check('charts storm malformed HTTP status cannot become persisted ranking',async()=>{for(const status of [undefined,'200',NaN]){const f=await chartFixture();f.data.services.http={request:async()=>({...online(),status})};const r=await settled(f,f.charts.loadSteamCharts('steam',true));assert.equal(r.items[0].name,'cached-0');assert.equal(r.fromCache,true);assert.ok(r.error);assert.equal(f.data.writes.length,0)}});

const report={selection:updaterOnly?'updater-only':gameCustomOnly?'game-custom-only':chartsOnly?'charts-storm-only':'all-original',scope:chartsOnly?'SteamCharts original consumer only; memory VM APIs and fake HTTP':'global config/cache only; no fan/input feature changes; memory-only IPC',passed:cases.filter(c=>c.ok).length,failed:cases.filter(c=>!c.ok).length,cases};
if(chartsOnly){const pin=p=>({path:p,sha256:createHash('sha256').update(fs.readFileSync(p)).digest('hex')});report.sourceIdentity={chart:{path:chartSource,sha256:createHash('sha256').update(readChartSource()).digest('hex')},harness:pin(path.join(root,'tools/global_cache_config_selftest.mjs')),http:pin(path.join(root,'src/bridge/steamHttp.ts')),apiDeclaration:pin(path.join(root,'src/bridge/api.ts')),fakeApiSha256:createHash('sha256').update(fakeApi).digest('hex'),tools:[process.execPath,require.resolve('esbuild'),esbuildExecutable()].map(pin)};report.fixtures=fixtureRecords.map((x,i)=>({ordinal:i+1,bundleSha256:x.bundleSha256,inputs:x.inputs,reads:x.data.reads,statReads:x.data.statReads,writes:x.data.writes.map(w=>({path:w.path,sha256:createHash('sha256').update(w.content).digest('hex')})),renames:x.data.renames,files:[...x.data.files].map(([p,v])=>({path:p,sha256:createHash('sha256').update(v).digest('hex')}))}));report.forbiddenOperations={realFs:0,network:0,native:0,steam:0,processActions:0,settingsAssertions:0};}
console.log(JSON.stringify(report,null,2));if(process.env.YMCC_GLOBAL_CONFIG_REPORT)fs.writeFileSync(process.env.YMCC_GLOBAL_CONFIG_REPORT,JSON.stringify(report,null,2)+'\n');
if(report.failed)process.exitCode=1;







