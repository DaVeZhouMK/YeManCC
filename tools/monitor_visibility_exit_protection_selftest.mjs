// Actual shared gamePolicyTarget + actual desktop owner. All clocks/IPC are
// inert; no detector, game, HWND, settings write or hardware call is made.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {withMonitorModelOutput,importMonitorBundle,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd();
// The current policy publishes one authoritative target immediately. Retain
// the original delayed-release suite for explicit historical source checks.
const selector=process.argv[2];
assert(process.argv.length===2 || (process.argv.length===3 && ['--current-only','--legacy-delay'].includes(selector)));
const currentOnly=selector!=='--legacy-delay';
await withMonitorModelOutput(process.env.YMCC_VISIBILITY_OUT,'visibility-exit-protection',async out=>{

const {build,transformSync}=createRequire(root+'/package.json')('esbuild');
const bundled=await build({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/bridge/desktopHudOwner';export * from './src/bridge/monitorHudModel';"},bundle:true,write:false,platform:'node',format:'esm'});const m=await importMonitorBundle(bundled,'visibility-exit-protection');

const A={pid:2077,processCreated:'123456789',path:'C:/Games/Cyberpunk2077.exe',name:'Cyberpunk2077.exe',ts:0},B={pid:8080,processCreated:'987654321',path:'C:/Games/ACE.exe',name:'ACE.exe',ts:0};
const checks=[],flush=async()=>{for(let i=0;i<45;i++)await Promise.resolve();};async function check(name,fn){await fn();checks.push(name);}
async function fixture(initial=A,mode='game-running'){
 let now=0,id=0,raw=initial,strictFailure=false,strictCalls=0,rawSubscriptions=0,policyReads=0,sourceUsers=0,listener,nonce='protected-game-visibility-fixture';const timers=new Map(),rawListeners=new Set(),calls=[],frames=[];
 const setTimer=(fn,ms)=>{timers.set(++id,{fn,at:now+ms});return id;},clearTimer=id=>timers.delete(id);
 function load(file,imports={}){const module={exports:{}};vm.runInNewContext(transformSync(fs.readFileSync(file,'utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,performance:{now:()=>now},queueMicrotask,setTimeout:setTimer,clearTimeout:clearTimer,console,require(name){if(name in imports)return imports[name];throw Error('Unexpected production dependency '+name);}});return module.exports;}
 const hysteresis=load('src/bridge/gamePolicyHysteresis.ts');const policy=load('src/bridge/gamePolicyTarget.ts',{'./gamePolicyHysteresis':hysteresis,'./gamedetect':{
  isGameStatusInitialized:()=>true,isGameStatusCurrent:()=>!strictFailure,
  isGameStatusPowerCurrent:()=>true,getCurrentGame:()=>raw,
  isCurrentGameTarget:v=>!!raw&&raw.pid===v.pid&&raw.processCreated===v.processCreated,
  subscribeGameTargetReadiness:()=>()=>{},
  async observeGameStatusStrict(){throw Error('Unexpected additional observation')},
  subscribeGameStatus(cb){rawSubscriptions++;rawListeners.add(cb);cb(null);return()=>rawListeners.delete(cb);},async refreshGameStatusStrict(){strictCalls++;if(strictFailure)throw Error('transient IPC failure');return raw;}}});
 // The normal resident policy owner initializes this once. HUD only reads it.
 if(currentOnly)assert.equal(hysteresis.GAME_POLICY_RELEASE_DELAY_MS,0);
 policy.subscribePolicyGameStatus(()=>{});await flush();assert(policy.isPolicyGameInitialized());
 const owner=m.createDesktopHudOwner({scope:'global',externalClock:true,target:()=>null,policyGame(){policyReads++;return policy.getPolicyGame();},nonce:()=>nonce,now:()=>now,sample:()=>m.hudFromUniformSnapshot(null,now),acquire(){sourceUsers++;return()=>sourceUsers--;},acquireClock:()=>()=>{},async invoke(command,args){calls.push(command);if(command==='desktopHud.status')return{available:true,id:0};if(command==='desktopHud.create')return{id:7,nonce};if(command==='desktopHud.close')return true;if(command==='desktopHud.frame'){frames.push(structuredClone(args.frame));queueMicrotask(()=>listener(mode==='always'?'desktopHud.painted':'desktopHud.prepared',{id:7,nonce,seq:args.frame.seq,armed:true,visible:mode==='always',visibilityRevision:frames.length}));return true;}throw Error(command);},observe(fn){listener=fn;return()=>listener=null;},setTimer,clearTimer});
 const prefs=m.normalizeMonitorOutput({output:'ymcc',enabled:true,ymcc:{visibility:mode}});assert(await owner.available());const opened=owner.setVisible(true,prefs);await flush();listener('desktopHud.ready',{id:7,nonce});await flush();assert((await opened).confirmed);
 return {owner,frames,policy,calls,timers,get strictCalls(){return strictCalls;},get policyReads(){return policyReads;},get sourceUsers(){return sourceUsers;},get rawSubscriptions(){return rawSubscriptions;},last:()=>frames.at(-1).policyGame,setFailure(value){strictFailure=value;},raw(game){raw=game;for(const cb of rawListeners)cb(game);},async at(time){now=time;for(const [key,t]of [...timers])if(t.at<=now){timers.delete(key);t.fn();}await flush();owner.advance();await flush();},async frame(){now+=1000;owner.advance();await flush();}};
}
if(currentOnly){
 for(const [name,initial,changes] of [
  ['exit',A,[null]],['replacement',A,[B]],['PID reuse',A,[{...A,processCreated:'99999999'}]],
  ['first admission',null,[A]],['rapid changes',A,[null,B,A]],['steady game',A,Array(20).fill(A)]
 ]){
  await check(name+' follows the authoritative game on each pulse',async()=>{
   const h=await fixture(initial);
   try{
    for(const next of [initial,...changes]){
     h.raw(next);await h.frame();
     assert.deepEqual(h.last(),next?{pid:next.pid,processCreated:next.processCreated}:null);
    }
    assert.equal(h.strictCalls,0);assert.equal(h.rawSubscriptions,1);
    assert.equal(h.calls.filter(c=>c==='desktopHud.create').length,1);
    assert.equal(h.sourceUsers,1);
   }finally{await h.owner.dispose()}
   assert.equal(h.sourceUsers,0);assert.equal(h.timers.size,0);
  });
 }
 await check('strict refresh error is observable without creating a second detector',async()=>{
  const h=await fixture();
  try{
   h.setFailure(true);
   await assert.rejects(h.policy.refreshPolicyGameStrict(),/transient IPC failure/);
   h.setFailure(false);h.raw(B);await h.frame();
   assert.equal(h.strictCalls,1);assert.equal(h.last().pid,B.pid);
  }finally{await h.owner.dispose()}
 });
 await check('focused mode drops retired identity on the next frame',async()=>{
  const h=await fixture(A,'game-focused');
  try{assert.equal(h.last().pid,A.pid);h.raw(null);await h.frame();assert.equal(h.last(),null);
   assert.equal(h.frames.at(-1).preferences.ymcc.visibility,'game-focused');
  }finally{await h.owner.dispose()}
 });
await check('always mode defaults to a visible carrier and skips the game-state read entirely',async()=>{const h=await fixture(null,'always');for(let i=0;i<4;i++)await h.frame();assert.equal(h.policyReads,0);assert(h.frames.every(f=>!('policyGame' in f)));assert(h.owner.visible());await h.owner.dispose();});
}else{
await check('HUD reads the resident protected target and creates no additional detection/subscription',async()=>{const h=await fixture();assert.deepEqual(h.last(),{pid:A.pid,processCreated:A.processCreated});for(let i=0;i<20;i++)await h.frame();assert.equal(h.strictCalls,1);assert.equal(h.rawSubscriptions,1);assert.equal(h.calls.filter(c=>c==='desktopHud.create').length,1);assert.equal(h.sourceUsers,1);await h.owner.dispose();});
await check('temporary null recognition remains visible through original 10-second protection and recovery cancels release',async()=>{const h=await fixture();await h.at(1000);h.raw(null);await h.at(10999);assert.equal(h.last().pid,A.pid);h.raw(A);await h.at(22000);assert.equal(h.last().pid,A.pid);assert.equal(h.strictCalls,1);assert.equal(h.timers.size,0);await h.owner.dispose();});
await check('confirmed exit clears the same game state after 10 seconds and successful fresh original confirmation',async()=>{const h=await fixture();await h.at(1000);h.raw(null);await h.at(10999);assert.equal(h.last().pid,A.pid);await h.at(11000);assert.equal(h.policy.getPolicyGame(),null);await h.at(12000);assert.equal(h.last(),null);assert.equal(h.strictCalls,2);await h.owner.dispose();});
await check('failed confirmation cannot masquerade as game exit; original retry recovers without HUD timers',async()=>{const h=await fixture();await h.at(1000);h.raw(null);h.setFailure(true);await h.at(11000);assert.equal(h.last().pid,A.pid);await h.at(12250);await h.at(12251);assert.equal(h.last().pid,A.pid);h.setFailure(false);await h.at(14000);await h.at(14001);await h.at(15001);assert.equal(h.last(),null);assert(h.strictCalls>=3);await h.owner.dispose();});
await check('game replacement remains on prior target until shared protection admits the new target',async()=>{const h=await fixture();await h.at(1000);h.raw(B);await h.at(10999);assert.equal(h.last().pid,A.pid);await h.at(11000);await h.at(12000);assert.equal(h.last().pid,B.pid);assert.equal(h.calls.filter(c=>c==='desktopHud.create').length,1);await h.owner.dispose();});
await check('A-null-B-A recognition fluctuations do not recreate the window or release telemetry demand',async()=>{const h=await fixture();await h.at(1000);h.raw(null);await h.at(4000);h.raw(B);await h.at(8000);h.raw(A);await h.at(16000);assert.equal(h.last().pid,A.pid);assert.equal(h.sourceUsers,1);assert.equal(h.calls.filter(c=>c==='desktopHud.create').length,1);assert.equal(h.strictCalls,1);await h.owner.dispose();});
await check('PID reuse retains and then switches the full protected process identity, not PID alone',async()=>{const h=await fixture();await h.at(1000);const replacement={...A,processCreated:'99999999'};h.raw(replacement);await h.at(9000);assert.equal(h.last().processCreated,A.processCreated);await h.at(11000);await h.at(12000);assert.equal(h.last().processCreated,replacement.processCreated);await h.owner.dispose();});
await check('no-game initialization stays waiting with one HWND, and first real admission is immediate on existing pulse',async()=>{const h=await fixture(null);assert.equal(h.last(),null);await h.at(20000);assert.equal(h.last(),null);h.raw(A);await h.at(21000);assert.equal(h.last().pid,A.pid);assert.equal(h.calls.filter(c=>c==='desktopHud.create').length,1);assert.equal(h.rawSubscriptions,1);await h.owner.dispose();});
await check('always mode defaults to a visible carrier and skips the game-state read entirely',async()=>{const h=await fixture(null,'always');for(let i=0;i<4;i++)await h.frame();assert.equal(h.policyReads,0);assert(h.frames.every(f=>!('policyGame' in f)));assert(h.owner.visible());await h.owner.dispose();});
await check('focused mode transports the same protected identity; native owns existing foreground updates',async()=>{const h=await fixture(A,'game-focused');h.raw(null);await h.at(9000);assert.equal(h.last().pid,A.pid);assert.equal(h.frames.at(-1).preferences.ymcc.visibility,'game-focused');assert.equal(h.rawSubscriptions,1);await h.owner.dispose();});
}
const result={ok:true,passed:checks.length,checks,currentOnly,sharedReleaseDelayMs:currentOnly?0:10000,newHudDetectors:0,newHudSubscriptions:0,newHudTimers:0,scope:currentOnly?'Actual policy facade and desktop HUD owner, injected game detector and virtual pulses': 'Actual production gamePolicyTarget/hysteresis and desktop owner with inert APIs and virtual clock; native parsing/focus separately compiled. No installed-app or physical game validation.'};if(out)fs.writeFileSync(out+'/RESULT.json',monitorReportJson(result),{flag:'wx'});console.log(JSON.stringify(result,null,2));
});
