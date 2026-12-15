// Real api.ts + ipc.ts + repository startup boundary. All native requests are
// denied except memory-only settings/FS fixtures; no product/hardware is started.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import{createRequire}from'node:module';
const root=process.cwd(),require=createRequire(path.join(root,'package.json')),{build}=require('esbuild');
const savePorts={
 './gamedetect':'export const isGameStatusCurrent=()=>true,isCurrentGameTarget=()=>false,subscribeGameTargetReadiness=()=>()=>{};',
 './gamePolicyTarget':'export const getPolicyGame=()=>null,gamePolicyKey=()=>"",isPolicyGameInitialized=()=>true;',
 './powerSource':'export const powerSourceMode={value:"ac"};',
 './yeman':'export const detectPerformanceTemplate=()=>{throw Error("unexpected template probe")},detectPowerModeReliable=()=>null,reconcileRtssFrameLimit=()=>{throw Error("unexpected native dispatch")};',
 './performanceSchedule':'export const loadGameCustomConfig=()=>{throw Error("unexpected game read")};',
 './autofloat':'export const getFloatInfo=()=>({enabled:false}),setFloatTarget=()=>{},setFloatRtssLinked=()=>{};',
 './deckyGameActions':'export const gameMirrorIdentity=()=>"";',
};
const compiled=await build({stdin:{contents:`export * as repo from './src/bridge/settingsRepository';export { StartupWorkBarrier } from './src/robust/startupReadiness';export {saveGlobalFrameRate,onFrameRatesChanged} from './src/bridge/frameRateLimits';export {createFrameMirrorActions} from './src/bridge/deckyFrameActions';`,resolveDir:root,loader:'ts'},bundle:true,write:false,format:'cjs',platform:'browser',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'frame-save-fixture-ports',setup(build){
 build.onResolve({filter:/^\.\//},args=>{
  if (Object.hasOwn(savePorts,args.path)&&/[/\\](frameRateLimits|deckyFrameActions)\.ts$/.test(args.importer))return {path:args.path,namespace:'frame-save-port'};
 });
 build.onLoad({filter:/.*/,namespace:'frame-save-port'},args=>({contents:savePorts[args.path],loader:'js'}));
}}]});
const key=p=>String(p).replaceAll('/','\\').replace(/\\+$/,'').toLowerCase();
async function fixture(dir='G:\\fixture-override\\PowerControl'){
 const fx={dir,file:dir+'\\yeman-settings.json',calls:[],files:new Map(),locationHook:null,readFailure:false,backupReadFailure:false,beforeReadReply:null,beforeWrite:null,afterWrite:null,rejectArchive:false,writes:[]};let receiver;
 const stampFor=p=>fx.files.has(p)?'present:'+fx.files.get(p):'missing';
 const documentAt=p=>{try{const value=JSON.parse(fx.files.get(p));return value&&!Array.isArray(value)&&typeof value==='object'?value:null}catch{return null}};
 const supported=doc=>doc&&(!Object.hasOwn(doc,'schemaVersion')||doc.schemaVersion===0||doc.schemaVersion===1);
 const refuse=reason=>({ok:false,reason,content:''});
 // Model small-document startup recovery, not native locking, merging or file I/O.
 function storeWrite(args,main,backup){
  fx.beforeWrite?.(args);
  const pre=args.readPreimage;
  if(pre&&(pre.main!==stampFor(main)||(Object.hasOwn(pre,'backup')&&pre.backup!==stampFor(backup))))
   return refuse('read-preimage-changed');
  if(!documentAt(main)){
   const saved=documentAt(backup);
   if(!pre||!Object.hasOwn(pre,'backup')||!args.baseline||
      (saved?(!supported(saved)||args.initialize!==false):args.initialize!==true))return refuse('write-failed');
   const damaged=(saved?[main]:[main,backup]).filter(p=>fx.files.has(p));
   if(damaged.length&&fx.rejectArchive)return refuse('write-failed');
   for(const p of damaged)fx.files.set(p+(saved?'.corrupt-native-fixture':'.before-auto-recovery-fixture'),fx.files.get(p));
  }
  fx.files.set(main,args.content);fx.writes.push(args);
  return args.baseline?{ok:true,content:args.content}:true;
 }
 const reply=(id,value,error)=>receiver({data:error?{id,error:String(error.message||error)}:{id,result:value}});
 const webview={addEventListener(type,fn){assert.equal(type,'message');receiver=fn},postMessage(message){fx.calls.push(message);queueMicrotask(async()=>{try{
  const{cmd,args,id}=message;const p=key(args.path),main=key(fx.file),backup=main+'.bak';let value;
  if(cmd==='settings.location')value=fx.locationHook?await fx.locationHook():{directory:fx.dir,file:fx.file,backup:fx.file+'.bak'};
  else if(cmd==='settings.read'){
   if(p!==main&&p!==backup)throw Error('Invalid unified settings path');
   if(fx.readFailure||(p===backup&&fx.backupReadFailure))throw Error('fixture read I/O failure');
   const stamp=stampFor(p),unchanged=stamp!=='missing'&&stamp===args.stamp;
   value={stamp,unchanged,content:unchanged?'':fx.files.get(p)??''};
   if(fx.beforeReadReply)await fx.beforeReadReply();
  }else if(cmd==='settings.write'){
   if(p!==main)throw Error('Invalid unified settings path');
   value=storeWrite(args,main,backup);
   if(fx.afterWrite)await fx.afterWrite();
  }else if(cmd==='fs.exists')value=fx.files.has(p);
  else if(cmd==='fs.readTextFile'){if(!fx.files.has(p))throw Error('missing fixture');value=fx.files.get(p)}
  else throw Error('Forbidden native request '+cmd);
  reply(id,value);
 }catch(e){reply(message.id,null,e)}})}};
 fx.fullCopies=0;
 fx.encodedTexts=[];
 const copy=value=>{if(value?.schemaVersion&&value.input&&value.tdp&&value.performanceSchedule)fx.fullCopies++;return structuredClone(value);};
 const module={exports:{}},context={module,exports:module.exports,console,setTimeout,clearTimeout,queueMicrotask,structuredClone:copy,TextEncoder:class extends TextEncoder{encode(text){fx.encodedTexts.push(text);return super.encode(text)}},TextDecoder,window:{chrome:{webview},dispatchEvent(){return true},addEventListener(){},removeEventListener(){}},CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail}},document:{},process:{env:{NODE_ENV:'production'}}};
 vm.runInNewContext(compiled.outputFiles[0].text,context,{filename:'actual-settings-ipc-startup.cjs'});
 const repo=module.exports.repo,initial=repo.normalizeSettings({tdp:{tdpMax:37},performanceSchedule:{enabled:false},input:{revision:12},future:{preserve:true}});fx.files.set(key(fx.file),JSON.stringify(initial));return{fx,repo,initial,Barrier:module.exports.StartupWorkBarrier,frame:module.exports};
}
const selected=new Set();for(let i=2;i<process.argv.length;i+=2){const name=process.argv[i+1];assert(process.argv[i]==='--case'&&name&&!selected.has(name),'Use --case with a unique exact name');selected.add(name);}
const cases=[];async function check(name,fn){if(selected.size&&!selected.has(name))return;try{await fn();cases.push({name,ok:true});console.log('PASS '+name)}catch(e){cases.push({name,ok:false,error:e.message});console.log('FAIL '+name+': '+e.message)}}
const ticks=async()=>{for(let i=0;i<15;i++)await Promise.resolve()};
await check('Decky global frames reject a stale repository read and preserve a submitted write',async()=>{
 const {fx,repo,frame,initial}=await fixture();
 initial.rtss.templateDefaults=false;
 fx.files.set(key(fx.file),JSON.stringify(initial));
 await repo.loadSettings({requireReady:true});
 const pair=initial.rtss.frameRates;
 let allowed=true,reads=0,applies=0,releases=0;
 const published=[],off=frame.onFrameRatesChanged(value=>published.push(value.ac.fps));
 const action=frame.createFrameMirrorActions({allowed:()=>allowed,game:()=>null,side:()=> 'ac',
  power:async()=>({generation:1,phase:'ready',hardwareWritesAllowed:true}),acquire:()=>()=>{releases++;},
  read:async()=>({pair,config:{entries:{}},game:null,source:'lease'}),
  saveGlobal:(side,value,verify,expected)=>frame.saveGlobalFrameRate(side,value,undefined,verify,expected),
  apply:async()=>{applies++;return true;}});
 const run=()=>action.execute({field:'acFps',value:'90'},{generation:1,controlAdmission:{frames:'lease'},checkpoint(){}});
 try{
  fx.beforeReadReply=()=>{if(++reads===2)allowed=false;};
  await assert.rejects(run(),/FRAME_MIRROR_TARGET_CHANGED/);
  assert.equal(reads,2);assert.equal(fx.calls.filter(call=>call.cmd==='settings.write').length,0);
  assert.deepEqual(published,[]);assert.equal(applies,0);
  allowed=true;reads=0;
  const concurrent=structuredClone(initial);
  concurrent.rtss.frameRates.ac={fps:105,lastFps:105,ceiling:120};
  fx.beforeReadReply=()=>{if(++reads===1)fx.files.set(key(fx.file),JSON.stringify(concurrent));};
  await assert.rejects(run(),/FRAME_MIRROR_SOURCE_CHANGED/);
  assert.equal(reads,2);assert.equal(fx.writes.length,0);
  assert.equal(JSON.parse(fx.files.get(key(fx.file))).rtss.frameRates.ac.fps,105);
  assert.deepEqual(published,[]);assert.equal(applies,0);
  const otherSide=structuredClone(initial);
  otherSide.rtss.frameRates.dc={fps:45,lastFps:45,ceiling:60};
  fx.files.set(key(fx.file),JSON.stringify(otherSide));
  allowed=true;fx.beforeReadReply=null;fx.afterWrite=()=>{allowed=false;};
  const committed=await run();
  assert.equal(committed.saved,true);assert.equal(committed.applied,false);assert.equal(committed.pending,true);
  assert.equal(fx.writes.length,1);assert.equal(JSON.parse(fx.files.get(key(fx.file))).rtss.frameRates.ac.fps,90);
  assert.equal(JSON.parse(fx.files.get(key(fx.file))).rtss.frameRates.dc.fps,45);
  assert.deepEqual(published,[90]);assert.equal(applies,0);assert.equal(releases,3);
 }finally{off();}
});
await check('Section save checks the latest document before writing',async()=>{
 const {fx,repo}=await fixture();
 const seen=[];
 const first=repo.saveSettingsSection('rtss',{frameRates:{ac:{fps:130},dc:{fps:45}},templateDefaults:false});
 const second=repo.saveSettingsSection('rtss',{frameRates:{ac:{fps:90}}},undefined,{},current=>{
  seen.push(current?.rtss.frameRates?.ac?.fps);
  if(current)throw Error('superseded');
 });
 await Promise.all([first,assert.rejects(second,/superseded/)]);
 assert.deepEqual(seen,[undefined,130]);
 assert.equal(fx.writes.length,1);
 assert.equal((await repo.readSettingsSection('rtss')).frameRates.ac.fps,130);
});
await check('settings size guard avoids encoding ordinary JSON but checks the exact UTF-8 boundary',async()=>{
 const {fx,repo,initial}=await fixture(), file=key(fx.file), max=4*1024*1024;
 const ordinary=JSON.stringify(initial);
 assert.equal((await repo.loadSettings({requireReady:true})).input.revision,12);
 assert.ok(!fx.encodedTexts.includes(ordinary));
 initial.future.payload='\u{1f600}\ud800';
 const spare=max-Buffer.byteLength(JSON.stringify(initial));
 initial.future.payload+='\u4e2d'.repeat(Math.floor(spare/3))+'a'.repeat(spare%3);
 const limit=JSON.stringify(initial);
 assert.equal(Buffer.byteLength(limit),max);
 fx.files.set(file,limit);
 assert.equal((await repo.loadSettings({requireReady:true})).input.revision,12);
 assert.ok(fx.encodedTexts.includes(limit));
 const writes=fx.writes.length;
 for(const oversized of [limit+' ',ordinary+' '.repeat(max)]){
  fx.files.set(file,oversized);
  await assert.rejects(repo.loadSettings({requireReady:true}));
  assert.equal(fx.files.get(file),oversized);
 }
 assert.equal(fx.writes.length,writes);
 assert.ok(fx.encodedTexts.includes(limit+' '));
 assert.ok(!fx.encodedTexts.includes(ordinary+' '.repeat(max)));
});
await check('explicit settings reload rejects runtime fallback without another read',async()=>{
 const {fx,repo,initial}=await fixture();
 assert.equal((await repo.loadSettings({requireReady:true})).input.revision,12);
 fx.readFailure=true;
 const start=fx.calls.length;
 const [runtime,strict]=await Promise.allSettled([repo.loadSettings(),repo.loadSettings({requireReady:true})]);
 assert.equal(runtime.status,'fulfilled');assert.equal(runtime.value.input.revision,12);
 assert.equal(strict.status,'rejected');assert(strict.reason.message.includes('fixture read I/O failure'));
 assert.equal(repo.getSettingsRecoveryState().status,'runtime-fallback');
 assert.equal(fx.calls.slice(start).filter(call=>call.cmd==='settings.read').length,1);
 fx.readFailure=false;
 fx.files.set(key(fx.file),JSON.stringify({...initial,input:{...initial.input,revision:13}}));
 assert.equal((await repo.loadSettings({requireReady:true})).input.revision,13);
 assert.equal(repo.getSettingsRecoveryState().status,'ready');assert.equal(fx.writes.length,0);
});
await check('native override startup resolves real wire location before schedule readiness',async()=>{const f=await fixture();const barrier=new f.Barrier();await barrier.track(()=>f.repo.readSettingsSection('performanceSchedule'));assert.equal(await barrier.settle(),true);assert.equal(key(f.repo.SETTINGS_FILE),key(f.fx.file));assert.equal(f.fx.calls[0].cmd,'settings.location');assert.equal(f.fx.writes.length,0);assert(!f.fx.calls.some(c=>c.args.path?.startsWith('C:\\SOFT')))});
await check('default installed directory still loads without rewriting healthy settings',async()=>{const f=await fixture('C:\\SOFT\\YeMan\\PowerControl');assert.equal((await f.repo.loadSettings()).tdp.tdpMax,37);assert.equal(f.fx.calls[0].cmd,'settings.location');assert.equal(f.fx.writes.length,0)});
await check('first queued save uses discovered directory, not submission-time default alias',async()=>{const f=await fixture();await f.repo.saveSettingsSection('ui',{theme:'red-black'});assert.equal(key(f.fx.writes[0].path),key(f.fx.file));assert.equal(JSON.parse(f.fx.files.get(key(f.fx.file))).tdp.tdpMax,37);assert.equal(JSON.parse(f.fx.files.get(key(f.fx.file))).future.preserve,true)});
await check('initial shared CAS uses canonical directory before raw disk revision read',async()=>{const f=await fixture();const input=f.initial.input;const result=await f.repo.compareAndSwapInputSettings(input.revision,{...input,revision:input.revision+1});assert.equal(result.ok,true);assert(f.fx.calls.filter(c=>c.cmd==='fs.readTextFile').every(c=>key(c.args.path)===key(f.fx.file)))});
await check('failed location discovery does not read/write defaults and can retry',async()=>{const f=await fixture();let n=0;f.fx.locationHook=()=>{if(++n===1)throw Error('location I/O unavailable');return{directory:f.fx.dir,file:f.fx.file}};await assert.rejects(f.repo.loadSettings({requireReady:true}),/location I\/O/);assert(f.fx.calls.every(c=>c.cmd==='settings.location'));assert.equal((await f.repo.loadSettings({requireReady:true})).tdp.tdpMax,37);assert.equal(n,2)});
await check('malformed or mismatched native location blocks file access',async()=>{for(const value of [{directory:'relative',file:'relative\\yeman-settings.json'},{directory:'G:\\allowed',file:'G:\\other\\yeman-settings.json'}]){const f=await fixture();f.fx.locationHook=()=>value;await assert.rejects(f.repo.loadSettings({requireReady:true}),/配置位置|settings location/i);assert(f.fx.calls.every(c=>c.cmd==='settings.location'))}});
await check('post-commit radial refresh does not join an older settings sample',async()=>{
 const {fx,repo,initial}=await fixture();
 initial.radialMenu={...initial.radialMenu,enabled:true};
 fx.files.set(key(fx.file),JSON.stringify(initial));
 await repo.loadSettings();
 fx.calls.length=0;
 let release, sampled;
 const hasSample=new Promise(resolve=>{sampled=resolve;});
 fx.beforeReadReply=()=>new Promise(resolve=>{release=resolve;sampled();});
 const older=repo.loadSettings();
 await hasSample;
 fx.beforeReadReply=null;
 fx.files.set(key(fx.file),JSON.stringify({...initial,radialMenu:{...initial.radialMenu,enabled:false}}));
 const refresh=repo.loadSettings({afterPendingRead:true});
 assert.equal(fx.calls.filter(call=>call.cmd==='settings.read').length,1);
 release();
 assert.equal((await older).radialMenu.enabled,true);
 assert.equal((await refresh).radialMenu.enabled,false);
 assert.equal(fx.calls.filter(call=>call.cmd==='settings.read').length,2);
 assert.equal(fx.writes.length,0);
});
await check('coalesced cold readers share discovery but own independent snapshots',async()=>{
 const {fx,repo}=await fixture();
 const [a,b]=await Promise.all([repo.loadSettings(),repo.loadSettings()]);a.tdp.tdpMax=199;assert.equal(b.tdp.tdpMax,37);assert.equal(fx.calls.filter(c=>c.cmd==='settings.location').length,1);
 const measures=[];
 for(const timing of ['overlap','after-settlement'])for(const validate of [false,true]){
  const from=fx.calls.length,copies=fx.fullCopies;
  const first=repo.loadSettings();if(timing==='after-settlement')await first;
  const second=validate?repo.validateSettingsRead():repo.loadSettings();
  const [snapshot,validation]=await Promise.all([first,second]);assert.equal(snapshot.tdp.tdpMax,37);
  if(validate)assert.equal(validation,undefined);
  const nativeReads=fx.calls.slice(from).filter(c=>c.cmd==='settings.read').length,fullCopies=fx.fullCopies-copies;
  assert.equal(nativeReads,timing==='overlap'?1:2);assert.equal(fullCopies,validate?1:2);
  measures.push({timing,validate,nativeReads,fullCopies});
 }
 assert.equal(fx.writes.length,0);console.log(JSON.stringify({settingsReadValidation:measures}));
 const readsFrom=fx.calls.length,copiesFrom=fx.fullCopies;
 const [displaySchedule,validation,rtss]=await Promise.all([
  repo.loadSettings(),repo.validateSettingsRead(),repo.readSettingsSection('rtss'),
 ]);
 const input=await repo.readSettingsSection('input');
 const displayReads={nativeReads:fx.calls.slice(readsFrom).filter(c=>c.cmd==='settings.read').length,fullCopies:fx.fullCopies-copiesFrom};
 console.log(JSON.stringify({settingsSectionDisplayReads:displayReads}));
 assert.equal(validation,undefined);
 assert.deepEqual(rtss,displaySchedule.rtss);
 assert.deepEqual(input,displaySchedule.input);
 assert.equal(displayReads.nativeReads,2,'overlapping schedule/validation/RTSS share one native validation; later input is fresh');
 assert.equal(displayReads.fullCopies,1,'only the explicit whole-document reader may copy all settings');
 rtss.frameRates.ac.fps=42;
 input.ownership.frontendIsolationEnabled=!displaySchedule.input.ownership.frontendIsolationEnabled;
 const [rtssAgain,inputAgain]=await Promise.all([repo.readSettingsSection('rtss'),repo.readSettingsSection('input')]);
 assert.deepEqual(rtssAgain,displaySchedule.rtss);
 assert.deepEqual(inputAgain,displaySchedule.input);
 const changed=structuredClone(displaySchedule);
 changed.rtss.frameRates.ac.fps=rtss.frameRates.ac.fps;
 fx.files.set(key(fx.file),JSON.stringify(changed));
 assert.equal((await repo.readSettingsSection('rtss')).frameRates.ac.fps,42);
 fx.readFailure=true;
 const fallback=await repo.readSettingsSection('rtss');
 assert.equal(repo.getSettingsRecoveryState().reason,'read-failed');
 assert.equal(fallback.frameRates.ac.fps,42);
 fallback.frameRates.ac.fps=51;
 assert.equal((await repo.readSettingsSection('rtss')).frameRates.ac.fps,42);
 fx.readFailure=false;
 assert.equal(fx.writes.length,0);
 const cold=await fixture();let discovers=0;
 cold.fx.locationHook=()=>{if(++discovers===1)throw Error('fixture location unavailable');return {directory:cold.fx.dir,file:cold.fx.file};};
 await assert.rejects(cold.repo.validateSettingsRead(),/fixture location unavailable/);assert(cold.fx.calls.every(c=>c.cmd==='settings.location'));
 assert.equal(await cold.repo.validateSettingsRead(),undefined);assert.equal(key(cold.repo.SETTINGS_FILE),key(cold.fx.file));
 const future=JSON.stringify({...cold.initial,schemaVersion:99});cold.fx.files.set(key(cold.fx.file),future);
 await cold.repo.validateSettingsRead();assert.equal(cold.repo.getSettingsRecoveryState().reason,'unsupported');
 assert.equal(cold.fx.files.get(key(cold.fx.file)),future);assert.equal(cold.fx.writes.length,0);
 const switched=await fixture();let release;
 switched.fx.locationHook=()=>new Promise(resolve=>{release=resolve;});
 const pending=switched.repo.validateSettingsRead();await ticks();assert.equal(typeof release,'function');
 switched.repo.setSettingsDirectory('Q:/manual-fixture');release({directory:switched.fx.dir,file:switched.fx.file});
 await assert.rejects(pending);assert(switched.fx.calls.every(c=>c.cmd==='settings.location'));
});
await check('explicit directory switch cancels late initial discovery',async()=>{const f=await fixture();let release;const original={directory:f.fx.dir,file:f.fx.file};f.fx.locationHook=()=>new Promise(r=>{release=r});const p=f.repo.loadSettings();await ticks();assert.equal(typeof release,'function');f.repo.setSettingsDirectory('Q:\\manual-fixture');f.fx.dir='Q:\\manual-fixture';f.fx.file=f.fx.dir+'\\yeman-settings.json';f.fx.files.set(key(f.fx.file),JSON.stringify(f.initial));release(original);await assert.rejects(p,/目录已切换|旧请求已取消/);assert.equal((await f.repo.loadSettings()).tdp.tdpMax,37);assert.equal(key(f.repo.SETTINGS_FILE),key(f.fx.file))});
await check('post-discovery file I/O failure never falls back to a different root',async()=>{const f=await fixture();f.fx.readFailure=true;await assert.rejects(f.repo.loadSettings({requireReady:true}),/I\/O/);assert.equal(f.fx.writes.length,0);f.fx.readFailure=false;assert.equal((await f.repo.loadSettings({requireReady:true})).tdp.tdpMax,37);assert.equal(f.fx.calls.filter(c=>c.cmd==='settings.location').length,1)});
await check('initial discovery keeps queued module generation valid',async()=>{const f=await fixture();const generation=f.repo.getSettingsGeneration();await f.repo.saveSettingsSection('sleep',{keep:true},generation);assert.equal(f.repo.getSettingsGeneration(),generation);assert.equal(f.fx.writes.length,1)});
await check('replacement and mutator queues both bind canonical path before first write',async()=>{for(const op of ['replace','update']){const f=await fixture();if(op==='replace')await f.repo.replaceSettingsSection('sleep',{onlyOwned:true});else await f.repo.updateSettings(s=>{s.sleep.onlyOwned=true});assert.equal(key(f.fx.writes[0].path),key(f.fx.file))}});
await check('explicit isolated adapters never discover or overwrite native directory',async()=>{const f=await fixture();f.repo.setSettingsDirectory(f.fx.dir);await f.repo.loadSettings();assert.equal(f.fx.calls.filter(c=>c.cmd==='settings.location').length,0)});
await check('legacy schema 0 migrates without losing unrelated/protected settings',async()=>{const f=await fixture();const old={...f.initial,schemaVersion:0};f.fx.files.set(key(f.fx.file),JSON.stringify(old));const loaded=await f.repo.loadSettings();assert.equal(loaded.schemaVersion,1);assert.equal(loaded.future.preserve,true);assert.equal(loaded.input.revision,12);assert.equal(f.fx.writes.length,1)});
await check('unsupported schema is retained and never silently downgraded or cleared',async()=>{const f=await fixture();const raw=JSON.stringify({...f.initial,schemaVersion:99});f.fx.files.set(key(f.fx.file),raw);await assert.rejects(f.repo.loadSettings({requireReady:true}),/配置版本 99/);assert.equal(f.fx.writes.length,0);assert.equal(f.fx.files.get(key(f.fx.file)),raw)});

const recoveryMain='{broken-main',recoveryBackup='{broken-backup';
async function recoveryFixture(primary,backup){
 const f=await fixture(),main=key(f.fx.file),bak=main+'.bak';
 f.fx.files.clear();
 if(primary!==undefined)f.fx.files.set(main,primary);
 if(backup!==undefined)f.fx.files.set(bak,backup);
 return {...f,main,bak};
}
function assertRecoveryWrite({fx,main,bak},initialize,expectedKeys){
 assert.deepEqual(fx.calls.filter(c=>c.cmd==='settings.read'||c.cmd==='settings.write'||c.cmd==='fs.rename').map(c=>[c.cmd,key(c.args.path)]),
  [['settings.read',main],['settings.read',bak],['settings.write',main]]);
 assert.equal(fx.writes.length,1);
 assert.equal(fx.writes[0].initialize,initialize);
 assert.deepEqual(Object.keys(fx.writes[0].readPreimage).sort(),['backup','main']);
 assert.deepEqual([...fx.files.keys()].sort(),expectedKeys.sort());
}
function assertRecoveryUnchanged(f,expected,attempts=0){
 assert.equal(f.fx.writes.length,0);
 assert.equal(f.fx.calls.filter(c=>c.cmd==='settings.write').length,attempts);
 assert(!f.fx.calls.some(c=>c.cmd==='fs.rename'));
 assert.deepEqual(f.fx.files,expected);
}
await check('corrupt or empty main is archived before automatic initialization',async()=>{
 for(const raw of ['{broken','','[]']){
  const f=await recoveryFixture(raw),archive=f.main+'.before-auto-recovery-fixture';
  assert.equal((await f.repo.loadSettings({requireReady:true})).schemaVersion,1);
  assertRecoveryWrite(f,true,[f.main,archive]);
  assert.equal(f.fx.files.get(archive),raw);
 }
});
await check('both damaged sources are preserved before automatic initialization',async()=>{
 const f=await recoveryFixture(recoveryMain,recoveryBackup),suffix='.before-auto-recovery-fixture';
 await f.repo.loadSettings({requireReady:true});
 assertRecoveryWrite(f,true,[f.main,f.bak,f.main+suffix,f.bak+suffix]);
 assert.equal(f.fx.files.get(f.main+suffix),recoveryMain);
 assert.equal(f.fx.files.get(f.bak+suffix),recoveryBackup);
 assert.equal(f.fx.files.get(f.bak),recoveryBackup);
});
await check('unsupported backup schema is not used or archived even if main is corrupt',async()=>{
 const f=await recoveryFixture(recoveryMain,JSON.stringify({schemaVersion:99}));
 const expected=new Map(f.fx.files);
 await assert.rejects(f.repo.loadSettings({requireReady:true}),/配置版本 99/);
 assertRecoveryUnchanged(f,expected);
});
await check('missing main preserves a corrupt backup during automatic initialization',async()=>{
 const f=await recoveryFixture(undefined,recoveryBackup),archive=f.bak+'.before-auto-recovery-fixture';
 await f.repo.loadSettings({requireReady:true});
 assertRecoveryWrite(f,true,[f.main,f.bak,archive]);
 assert.equal(f.fx.files.get(f.bak),recoveryBackup);
 assert.equal(f.fx.files.get(archive),recoveryBackup);
});
await check('genuine first-run absence can still initialize defaults automatically',async()=>{
 const f=await recoveryFixture();
 assert.equal((await f.repo.loadSettings({requireReady:true})).schemaVersion,1);
 assertRecoveryWrite(f,true,[f.main]);
 assert.equal(f.fx.writes[0].readPreimage.main,'missing');
 assert.equal(f.fx.writes[0].readPreimage.backup,'missing');
});
await check('compatible backup can restore protected and unknown data while archiving corrupt main',async()=>{
 const f=await recoveryFixture(recoveryMain),raw=JSON.stringify(f.initial),archive=f.main+'.corrupt-native-fixture';
 f.fx.files.set(f.bak,raw);
 const loaded=await f.repo.loadSettings({requireReady:true});
 assert.equal(loaded.tdp.tdpMax,37);
 assert.equal(loaded.input.revision,12);
 assert.equal(loaded.future.preserve,true);
 assertRecoveryWrite(f,false,[f.main,f.bak,archive]);
 assert.equal(f.fx.files.get(archive),recoveryMain);
 assert.equal(f.fx.files.get(f.bak),raw);
});
await check('backup I/O failure does not authorize startup recovery',async()=>{
 const f=await recoveryFixture(recoveryMain,recoveryBackup),expected=new Map(f.fx.files);
 f.fx.backupReadFailure=true;
 await assert.rejects(f.repo.loadSettings({requireReady:true}),/I\/O/);
 assertRecoveryUnchanged(f,expected);
});
await check('archive refusal leaves strict startup unready and original bytes unchanged',async()=>{
 const f=await recoveryFixture(recoveryMain,recoveryBackup),expected=new Map(f.fx.files);
 f.fx.rejectArchive=true;
 await assert.rejects(f.repo.loadSettings({requireReady:true}),/统一配置写入失败/);
 assert.equal(f.repo.getSettingsRecoveryState().status,'runtime-fallback');
 assertRecoveryUnchanged(f,expected,1);
});
await check('recovery rejects changed main or backup preimage and retries from fresh bytes',async()=>{
 for(const member of ['main','bak']){
  const f=await recoveryFixture(recoveryMain),raw=JSON.stringify(f.initial);
  f.fx.files.set(f.bak,raw);
  const newer=JSON.stringify({...f.initial,input:{...f.initial.input,revision:13}});
  const expected=new Map(f.fx.files);
  expected.set(f[member],newer);
  f.fx.beforeWrite=()=>{f.fx.files.set(f[member],newer);f.fx.beforeWrite=null};
  await assert.rejects(f.repo.loadSettings({requireReady:true}),/自动迁移或恢复前已变化/);
  assertRecoveryUnchanged(f,expected,1);
  const received=await f.repo.loadSettings({requireReady:true});
  assert.equal(received.input.revision,13);
  assert.equal(f.fx.writes.length,member==='main'?0:1);
  assert.equal(f.fx.files.get(f.bak),member==='main'?raw:newer);
 }
});
await check('unknown non-numeric or fractional schema is not silently downgraded',async()=>{for(const schemaVersion of ['future',1.5,-1,null,'1']){const f=await fixture();const raw=JSON.stringify({...f.initial,schemaVersion});f.fx.files.set(key(f.fx.file),raw);await assert.rejects(f.repo.loadSettings({requireReady:true}),/配置版本/);assert.equal(f.fx.writes.length,0);assert.equal(f.fx.files.get(key(f.fx.file)),raw)}});
await check('shared CAS refuses an unsupported root schema rather than bypassing startup guard',async()=>{const f=await fixture();const raw=JSON.stringify({...f.initial,schemaVersion:99});f.fx.files.set(key(f.fx.file),raw);const result=await f.repo.compareAndSwapInputSettings(f.initial.input.revision,f.initial.input);assert.equal(result.ok,false);assert.equal(result.reason,'write-failed');assert.equal(f.fx.writes.length,0);assert.equal(f.fx.files.get(key(f.fx.file)),raw)});
assert(cases.length>0&&[...selected].every(name=>cases.some(c=>c.name===name)),'Unknown settings startup case');
const report={passed:cases.filter(c=>c.ok).length,failed:cases.filter(c=>!c.ok).length,cases,apiAndIpcMocked:false,nativeServicesMemoryOnly:true,realSettingsWritten:false,hardwareOperations:false};console.log(JSON.stringify(report,null,2));if(process.env.YMCC_STARTUP_PATH_REPORT)fs.writeFileSync(process.env.YMCC_STARTUP_PATH_REPORT,JSON.stringify(report,null,2)+'\n');if(report.failed)process.exitCode=1;
