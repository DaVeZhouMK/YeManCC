// Real toggle/profile/identity owners, memory-only files, IPC and processes.
import assert from 'node:assert/strict';
import {createOriginalLosslessMemoryOwner} from './fixtures/decky_lossless_memory_owner.mjs';

const local='C:\\SOFT\\Lossless.Scaling\\LosslessScaling.exe',root='S:\\Steam';
const steam=root+'\\steamapps\\common\\Lossless Scaling\\LosslessScaling.exe';
const game='C:\\Games\\Game.exe';
async function run(name,{choice='auto',expected=local,withProfile=true,fail='',reject=false,older=false,missing=false,change=false,offline=false,reset=false}={}){
 const store=new Map(),calls=[],scaling=[],seeds=[];
 let newer=false;
 const f=createOriginalLosslessMemoryOwner({withProfile,expectedExe:expected,
  localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v)},
  initialization({api,files,setNextExe}){
   files.set(local,'');if(!missing)files.set(steam,'');
   files.set(root+'\\steamapps\\appmanifest_993090.acf','"appid" "993090" "StateFlags" "4" "installdir" "Lossless Scaling"');
   api.steamInformation={installationRoots:async()=>{if(offline)throw Error('offline');return [root]}};
   const rt=api.losslessRuntime,start=rt.ensureRunning,scale=rt.ensureScaling;
   if(reset){
    const stop=rt.resetFailed;
    rt.resetFailed=async request=>{
     const result=await stop(request);
     assert.equal(result.failureResetClosed,true);
     setNextExe(local);
     return result;
    };
   }
   rt.fileVersion=async exe=>{
    if(change&&newer&&exe===steam)f.owner.captureLsFileChoice().save('ymcc');
    return exe===local?[3,3,0,1]:[3,3,0,newer&&!older?2:0];
   };
   rt.supportsLsfg4=async exe=>{seeds.push(exe);return true};
   rt.ensureRunning=async exe=>{
    calls.push(exe);
    if(exe===steam&&fail){
     if(fail==='timeout')throw Error('IPC timeout');
     return {ok:false,started:fail==='started-identity-unconfirmed',reused:false,pid:0,reason:fail};
    }
    return start(exe);
   };
   rt.ensureScaling=async request=>{scaling.push(request.exe);return scale(request)};
  }});
 f.owner.captureLsFileChoice().save(choice);
 if(choice==='auto')assert.match(await f.owner.losslessVersionLabel(()=>{}),/YMCC 3\.3\.0\.1/);
 newer=true; // selection must not use the version shown when the panel opened
 if(reset)f.failActivations(1,true);
 const toggle=f.owner.setLosslessScalingEnabled(game,true);
 if(reject){
  await assert.rejects(toggle,/文件选择|启动请求失败|IPC timeout/);
  assert.deepEqual(calls,fail?[steam]:[]);
  assert.deepEqual(scaling,[]);
  assert.equal(f.stats().memoryProfileWrites,0);
 }else{
  const result=await toggle;
  assert.equal(result.confirmed,true);
  if(reset||fail)assert.match(result.notice,/本次已改用 YMCC/);
  assert.deepEqual(calls,fail||reset?[steam,local]:[expected]);
  assert.deepEqual(scaling,reset?[steam,local]:[expected]);
  if(withProfile)assert.equal(f.stats().profileXmlUnchanged,true);
  else assert.deepEqual(seeds,[expected]);
  assert.equal(f.owner.captureLsFileChoice().value,choice);
 }
 console.log('PASS',name);
}
await run('auto compares again on enable',{expected:steam});
await run('new profile uses launch file',{expected:steam,withProfile:false});
await run('confirmed Steam scaling timeout reset retries YMCC once',{expected:steam,reset:true});
await run('manual YMCC',{choice:'ymcc'});
await run('manual Steam even when older',{choice:'steam',expected:steam,older:true});
await run('manual absent Steam does not create profile',{choice:'steam',missing:true,withProfile:false,reject:true});
await run('auto Steam detection error',{offline:true});
for(const fail of ['invalid-executable','create-process-failed'])await run('fallback '+fail,{fail});
for(const fail of ['timeout','other-instance-present','launch-busy','started-identity-unconfirmed'])
 await run('never double start '+fail,{fail,reject:true});
await run('manual does not fall back',{choice:'steam',fail:'create-process-failed',reject:true});
await run('choice changed during read',{change:true,reject:true,withProfile:false});

// Explicit full reset archives the current executable choice and its legacy
// fallback as a pair. A reset of just the main settings is not a full reset.
{
 const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
 const compiled=await compileSettingsConsumer(process.cwd());
 const current='ymcc.lossless.fileChoice.v1',legacy='ymcc.lossless.autoUpgrade.v1';
 const other='ymcc.lossless.unrelated',restore='ymcc.menu.brightness.restore.v1:ac';
 for(const mode of ['current','legacy','both','repair','unconfirmed','peer']){
  const localStorage={[other]:'keep',[restore]:'47',getItem(k){return this[k]??null;},removeItem(k){delete this[k];}};
  if(mode!=='legacy')localStorage[current]='steam';
  if(mode!=='current')localStorage[legacy]='0';
  const read=()=>createOriginalLosslessMemoryOwner({localStorage}).owner.captureLsFileChoice().value;
  const prior=read();
  assert.equal(prior,mode==='legacy'?'ymcc':'steam');
  const full=mode!=='repair',powerScope=[7,3,19];
  let sent;
  const f=createSettingsFixture(compiled,undefined,undefined,{localStorage,resetSettings:async args=>{
   sent=args.localPreferences;
   f.seed(f.state.file,args.defaults);
   if(mode==='peer')localStorage[current]='ymcc';
   const suffix='.before-user-reset-42-1000-1';
   const backups=[args.path+suffix];
   if(full&&mode!=='unconfirmed')backups.push(args.path+'.ui'+suffix);
   return {ok:true,allSettingsReset:full,protectedDataRecovered:!full,backupReady:true,backups};
  }});
  await f.repo.loadSettings({requireReady:true});
  const receipt=full?await f.repo.resetAllUserSettings({current:()=>true,wire:{powerScope,powerPublicationRevision:11}},()=>true):
   await f.repo.resetApplicationSettings(()=>powerScope);
  const reset=full&&mode!=='unconfirmed';
  assert.equal(read(),mode==='peer'?'ymcc':reset?'auto':prior,'executable after '+mode);
  if(full){
   assert.equal(receipt.localReady,reset&&mode!=='peer');
   assert.deepEqual({...sent},{...(mode==='legacy'?{}:{[current]:'steam'}),...(mode==='current'?{}:{[legacy]:'0'})});
  }
  assert.equal(localStorage[legacy],reset||mode==='current'?undefined:'0');
  assert.equal(localStorage[other],'keep');
  assert.equal(localStorage[restore],'47');
  console.log('PASS executable choice reset '+mode);
 }
}
