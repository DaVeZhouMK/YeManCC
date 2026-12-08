// Global desktop scope regression; inert IPC only, never proof of visible native pixels.
import fs from 'node:fs';import path from 'node:path';import {build} from 'esbuild';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
const out=path.resolve(process.env.YMCC_MONITOR_GLOBAL_TEST_OUT||'../../../Build/Tasks/YMCC-Steam-HUD-Probe/global-desktop-20261011/tests');fs.mkdirSync(out,{recursive:true});
const b=await build({stdin:{resolveDir:process.cwd(),loader:'ts',contents:`export * from './src/bridge/desktopHudOwner';export * from './src/bridge/monitorHudCarrierRouter';export * from './src/bridge/monitorOutputCoordinator';export * from './src/bridge/monitorHudModel';`},bundle:true,platform:'node',format:'esm',write:false});const file=path.join(out,'production-global-under-test.mjs');fs.writeFileSync(file,b.outputFiles[0].text);const m=await import(pathToFileURL(file));
let passed=0;const check=(name,fn)=>{fn();passed++;console.log('PASS '+name)};const prefs=m.normalizeMonitorOutput({output:'ymcc',enabled:true});
let listener,users=0,gameReads=0,nativeCalls=[],nonce='global-desktop-session-0001',timers=new Map(),id=0;
const owner=m.createDesktopHudOwner({scope:'global',target(){gameReads++;throw Error('global scope cannot ask game identity')},nonce:()=>nonce,now:()=>Date.now(),sample:()=>({source:'ymcc-uniform',stale:false,collectedAt:Date.now(),values:{fps:null,cpuTemp:52},coreUsage:[],coreClocks:[],frameTimes:[]}),acquire(){users++;return ()=>users--},observe(fn){listener=fn;return()=>{}},setTimer(fn,ms){const n=++id;timers.set(n,setTimeout(fn,ms));return n},clearTimer(n){clearTimeout(timers.get(n));timers.delete(n)},async invoke(command,args){nativeCalls.push([command,args]);if(command==='desktopHud.status')return {available:true,id:0,createRevision:1};if(command==='desktopHud.create'){queueMicrotask(()=>listener('desktopHud.ready',{id:1,nonce}));return {id:1,nonce}}if(command==='desktopHud.frame'){queueMicrotask(()=>listener('desktopHud.painted',{id:1,nonce,seq:args.frame.seq}));return true}if(command==='desktopHud.close')return true;throw Error(command)}});
assert(await owner.available());const shown=await owner.setVisible(true,prefs);
check('global owner opens without any game identity',()=>{assert(shown.confirmed);assert.equal(gameReads,0);assert.equal(users,1);assert.equal(owner.state(),'shown');assert.deepEqual(nativeCalls.find(([c])=>c==='desktopHud.create')[1],{scope:'global',nonce,createRevision:1});assert.equal(owner.inspect().owned.target,null)});
check('global frame retains real-source admission and no placeholder game PID',()=>{const frame=nativeCalls.find(([c])=>c==='desktopHud.frame')[1].frame;assert.equal(frame.data.source,'ymcc-uniform');assert(!('target' in frame));assert(!('pid' in nativeCalls.find(([c])=>c==='desktopHud.create')[1]))});
assert((await owner.setVisible(false,prefs)).confirmed);check('global off closes exact ownership and releases data demand',()=>{assert.equal(users,0);assert.equal(owner.state(),'hidden');assert.equal(timers.size,0)});await owner.dispose();
let steamCalls=0,desktopCalls=[];const steam={available(){steamCalls++;throw Error('Steam unavailable')},visible(){steamCalls++;return true},state(){steamCalls++;return 'unknown'},async setVisible(){steamCalls++;throw Error('Steam unavailable')}};
const desktop={available:()=>true,visible:()=>true,state:()=> 'shown',async setVisible(show){desktopCalls.push(show);return {confirmed:true}}};
const router=m.createHudCarrierRouter(steam,desktop,'desktop-global');assert(await router.available());assert((await router.setVisible(true,prefs)).confirmed);
check('desktop policy never needs Steam availability, hidden ACK, state or game',()=>{assert.equal(steamCalls,0);assert.equal(router.active(),'desktop');assert.equal(router.state(),'shown');assert(router.visible());assert.deepEqual(desktopCalls,[false,true])});
assert((await router.setVisible(false,prefs)).confirmed);check('desktop global policy can close with Steam entirely unreachable',()=>{assert.equal(steamCalls,0);assert.equal(router.active(),null)});
for(const enabled of [true,false]){
 const calls=[];const coordinator=m.createMonitorOutputCoordinator({async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true,ymccOwned:true}},async ensureRtss(){calls.push('rtss-backend')},async setSteam(){throw Error('global must never mutate Steam')},async setRtss(show){calls.push('rtss:'+show);return {confirmed:true}},async setYmcc(show){calls.push('ymcc:'+show);return {confirmed:true}}});
 const result=await coordinator.apply({...prefs,enabled});
 check('global '+(enabled?'on':'off')+' bypasses Steam and does not start the RTSS backend',()=>{assert(result.ok);assert.equal(result.applied,enabled?'ymcc':'off');assert.deepEqual(calls,enabled?['ymcc:false','ymcc:true','rtss:false']:['ymcc:false','rtss:false'])});
}
{
 const calls=[];const coordinator=m.createMonitorOutputCoordinator({async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true,ymccOwned:true}},async ensureRtss(){calls.push('rtss-backend')},async setSteam(){throw Error('global must not mutate Steam')},async setRtss(show){calls.push('rtss:'+show);return {confirmed:true}},async setYmcc(){throw Error('desktop close unconfirmed')}});
 const result=await coordinator.apply({...prefs,enabled:false});
 check('global off still closes RTSS OSD when the desktop close is unconfirmed',()=>{assert(!result.ok);assert.equal(result.phase,'hide-ymcc');assert(result.reason.includes('RTSS 游戏 OSD 已关闭'));assert.deepEqual(calls,['rtss:false'])});
}
for (const ymccConfirmed of [true,false]) {
 const calls=[];
 const coordinator=m.createMonitorOutputCoordinator({
  async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true}},
  async ensureRtss(){calls.push('start RTSS')},
  async setSteam(){calls.push('Steam')},
  async setYmcc(show){calls.push(['ymcc',show]);if(!ymccConfirmed)throw Error('');return {confirmed:true}},
  async setRtss(show){calls.push(['rtss',show]);throw Error('RTSS 注入黑名单未写入')},
 });
 const result=await coordinator.apply({...prefs,enabled:false});
 check(`Global OFF with unconfirmed RTSS cleanup preserves full diagnostics (YMCC ACK=${ymccConfirmed})`,()=>{
  assert.deepEqual(calls,[['ymcc',false],['rtss',false]]);
  assert.equal(result.ok,false);
  assert.equal(result.applied,'unknown');
  assert.equal(result.confirmedOff,ymccConfirmed?'ymcc':undefined);
  assert.equal(result.phase,ymccConfirmed?'hide-rtss':'hide-ymcc');
  assert.match(result.reason,/RTSS 注入黑名单未写入/);
 });
}
{
 let shown=false, starts=0;
 const coordinator=m.createMonitorOutputCoordinator({async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true,ymccOwned:true}},async ensureRtss(){++starts},async setSteam(){throw Error('Steam must not be called')},async setRtss(){assert(shown);throw Error('OSD hide unconfirmed')},async setYmcc(value){shown=value;return {confirmed:true}}});
 const result=await coordinator.apply(prefs);
 check('OSD acknowledgement failure neither starts RTSS nor vetoes desktop visibility',()=>{assert(result.ok);assert.equal(result.applied,'ymcc');assert(shown);assert.equal(starts,0);assert(result.reason.includes('OSD hide unconfirmed'))});
}
{
 const calls=[];
 const coordinator=m.createMonitorOutputCoordinator({async capabilities(){return {steam:false,ymcc:false}},async ensureRtss(){calls.push('start')},async setSteam(){throw Error('RTSS must not mutate Steam')},async setRtss(show){calls.push(show?'show':'hide');return {confirmed:true}},async setYmcc(){throw Error('Unexpected YMCC HUD')}});
 const result=await coordinator.apply({...prefs,output:'rtss'});
 check('explicit RTSS monitoring still starts the backend and displays its OSD',()=>{assert(result.ok);assert.equal(result.applied,'rtss');assert.deepEqual(calls,['start','show'])});
}
{
 const now=100000, fps={ts:now,pid:7,processCreated:'99',fps:120,fpsObservedAt:now,fpsValidUntil:now+5000,fpsPollPeriodMs:0,fpsSource:'rtss',frametime:8,frameTimeSource:'rtss-current-frame',frameTimeTs:now,frameTimes:[8,9]};
 const snapshot={top:null,fps,collectedAt:now,hwDown:false};
 const rtss=m.hudFromUniformSnapshot(snapshot,now);
 const hw=m.hudFromUniformSnapshot({...snapshot,fps:{...fps,fpsSource:'hwinfo-presented',fpsPollPeriodMs:1000}},now);
 check('YMCC HUD rejects RTSS FPS and frame history but preserves hardware FPS',()=>{assert.equal(rtss.values.fps,undefined);assert.equal(rtss.values.frametime,null);assert.deepEqual(rtss.frameTimes,[]);assert.equal(hw.values.fps,120);assert.equal(hw.values.frametime,null);assert.deepEqual(hw.frameTimes,[])});
}
const text=fs.readFileSync('src/bridge/monitorHudHost.ts','utf8');check('production host uses global scope and passively reads protected game policy without detection or Steam selection',()=>{assert(text.includes("scope:'global',target:()=>null"));assert(text.includes("},desktop,'desktop-global')"));assert(text.includes('policyGame:getPolicyGame'));assert(!text.includes('detectPolicyGame'));assert(!text.includes('subscribeGameStatus'));assert(!text.includes('game.detect'));assert(!text.includes('deckySidebar.get'));assert(!text.includes('subscribePolicyGameStatus'))});
console.log('global desktop regression: '+passed+' cases passed; actualNativeWindow=false');fs.writeFileSync(path.join(out,'summary.json'),JSON.stringify({passed,actualNativeWindow:false,physicalMousePassVerified:false,scope:'actual owner/router/coordinator; inert native IPC'},null,2));
