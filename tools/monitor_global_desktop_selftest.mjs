// Global desktop scope regression; inert IPC only, never proof of visible native pixels.
import fs from 'node:fs';import path from 'node:path';import {build} from 'esbuild';import assert from 'node:assert/strict';
import {withMonitorModelOutput,importMonitorBundle,monitorReportJson} from './fixtures/hwinfo_fixture_output.mjs';
const currentOnly=process.argv[2]==='--current-only';
assert.equal(process.argv.length,currentOnly?3:2);
await withMonitorModelOutput(process.env.YMCC_MONITOR_GLOBAL_TEST_OUT,'global-desktop',async out=>{

const b=await build({stdin:{resolveDir:process.cwd(),loader:'ts',contents:`export * from './src/bridge/desktopHudOwner';export * from './src/bridge/monitorHudCarrierRouter';export * from './src/bridge/monitorOutputCoordinator';export * from './src/bridge/monitorHudModel';export * from './src/bridge/rtssOsdIntent';`},bundle:true,platform:'node',format:'esm',write:false});const m=await importMonitorBundle(b,'global-desktop');

let passed=0;const check=(name,fn)=>{fn();passed++;console.log('PASS '+name)};const prefs=m.normalizeMonitorOutput({output:'ymcc',enabled:true});
let listener,users=0,gameReads=0,nativeCalls=[],nonce='global-desktop-session-0001',timers=new Map(),id=0;
let createRevisionPower=52;
const owner=m.createDesktopHudOwner({captureCreatePower(){const powerPublicationRevision=createRevisionPower;return powerPublicationRevision?{wire:{powerScope:[10,11,12],powerPublicationRevision},current:()=>powerPublicationRevision===createRevisionPower}:null;},scope:'global',target(){gameReads++;throw Error('global scope cannot ask game identity')},nonce:()=>nonce,now:()=>Date.now(),sample:()=>({source:'ymcc-uniform',stale:false,collectedAt:Date.now(),values:{fps:null,cpuTemp:52},coreUsage:[],coreClocks:[],frameTimes:[]}),acquire(){users++;return ()=>users--},observe(fn){listener=fn;return()=>{}},setTimer(fn,ms){const n=++id;timers.set(n,setTimeout(fn,ms));return n},clearTimer(n){clearTimeout(timers.get(n));timers.delete(n)},async invoke(command,args){nativeCalls.push([command,args]);if(command==='desktopHud.status')return {available:true,id:0,createRevision:1,createIdle:true,hiddenConfirmed:true};if(command==='desktopHud.create'){queueMicrotask(()=>listener('desktopHud.ready',{id:1,nonce}));return {id:1,nonce}}if(command==='desktopHud.frame'){queueMicrotask(()=>listener('desktopHud.painted',{id:1,nonce,seq:args.frame.seq}));return true}if(command==='desktopHud.close')return true;throw Error(command)}});
assert(await owner.available());
const latePower=await owner.setVisible(true,prefs,async()=>{++createRevisionPower;return true;});
check('global HUD rejects an old create across a publication change',()=>{assert(!latePower.confirmed);assert(!nativeCalls.some(([c])=>c==='desktopHud.create'));});
createRevisionPower=0;
const unavailablePower=await owner.setVisible(true,prefs);
check('global HUD cannot create without the shared permit',()=>{assert(!unavailablePower.confirmed);assert(!nativeCalls.some(([c])=>c==='desktopHud.create'));});
createRevisionPower=54;
const shown=await owner.setVisible(true,prefs);
check('global owner opens without any game identity',()=>{assert(shown.confirmed);assert.equal(gameReads,0);assert.equal(users,1);assert.equal(owner.state(),'shown');assert.deepEqual(nativeCalls.find(([c])=>c==='desktopHud.create')[1],{scope:'global',nonce,createRevision:1,powerScope:[10,11,12],powerPublicationRevision:54});assert.equal(owner.inspect().owned.target,null)});
check('global frame retains real-source admission and no placeholder game PID',()=>{const frame=nativeCalls.find(([c])=>c==='desktopHud.frame')[1].frame;assert.equal(frame.data.source,'ymcc-uniform');assert(!('target' in frame));assert(!('pid' in nativeCalls.find(([c])=>c==='desktopHud.create')[1]))});
assert((await owner.setVisible(false,prefs)).confirmed);check('global off closes exact ownership and releases data demand',()=>{assert.equal(users,0);assert.equal(owner.state(),'hidden');assert.equal(timers.size,0)});await owner.dispose();
let steamCalls=0,desktopCalls=[];const steam={available(){steamCalls++;throw Error('Steam unavailable')},visible(){steamCalls++;return true},state(){steamCalls++;return 'unknown'},async setVisible(){steamCalls++;throw Error('Steam unavailable')}};
let desktopVisible=false;
const desktop={available:()=>true,visible:()=>desktopVisible,state:()=>desktopVisible?'shown':'hidden',async setVisible(show){desktopCalls.push(show);desktopVisible=show;return {confirmed:true}}};
const router=m.createHudCarrierRouter(steam,desktop,'desktop-global');assert(await router.available());assert((await router.setVisible(true,prefs)).confirmed);
check('desktop policy never needs Steam availability, hidden ACK, state or game',()=>{assert.equal(steamCalls,0);assert.equal(router.active(),'desktop');assert.equal(router.state(),'shown');assert(router.visible());assert.deepEqual(desktopCalls,[false,true])});
assert((await router.setVisible(false,prefs)).confirmed);check('desktop global policy can close with Steam entirely unreachable',()=>{assert.equal(steamCalls,0);assert.equal(router.active(),null)});
for(const enabled of [true,false]){
 const calls=[];const coordinator=m.createMonitorOutputCoordinator({async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true,ymccOwned:true}},async ensureRtss(){calls.push('rtss-backend')},async setSteam(){throw Error('global must never mutate Steam')},async setRtss(show){calls.push('rtss:'+show);return {confirmed:true}},async setYmcc(show){calls.push('ymcc:'+show);return {confirmed:true}}});
 const result=await coordinator.apply({...prefs,enabled});
 check('global '+(enabled?'on':'off')+' does not touch unowned Steam or RTSS output',()=>{assert(result.ok);assert.equal(result.applied,enabled?'ymcc':'off');assert.deepEqual(calls,enabled?['ymcc:false','ymcc:true']:['ymcc:false'])});
}
{
 const calls=[];const coordinator=m.createMonitorOutputCoordinator({async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true,ymccOwned:true}},async ensureRtss(){calls.push('rtss-backend')},async setSteam(){throw Error('global must not mutate Steam')},async setRtss(show){calls.push('rtss:'+show);return {confirmed:true}},async setYmcc(){throw Error('desktop close unconfirmed')}});
 coordinator.rememberRtssOutput();
 const result=await coordinator.apply({...prefs,enabled:false});
 await new Promise(resolve=>setImmediate(resolve));
 check('failed desktop OFF stays unconfirmed while previously selected RTSS OSD retires separately',()=>{assert(!result.ok);assert.equal(result.phase,'hide-ymcc');assert.match(result.reason,/desktop close unconfirmed/);assert.deepEqual(calls,['rtss:false'])});
}
for (const ymccConfirmed of [true,false]) {
 const calls=[],diagnostics=[];
 const coordinator=m.createMonitorOutputCoordinator({
  async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true}},
  async ensureRtss(){calls.push('start RTSS')},
  async setSteam(){calls.push('Steam')},
  async setYmcc(show){calls.push(['ymcc',show]);if(!ymccConfirmed)throw Error('');return {confirmed:true}},
  async setRtss(show){calls.push(['rtss',show]);throw Error('RTSS 注入黑名单未写入')},
  reportRtssRetirementFailure(reason){diagnostics.push(reason)},
 });
 coordinator.rememberRtssOutput();
 const result=await coordinator.apply({...prefs,enabled:false});
 await new Promise(resolve=>setImmediate(resolve));
 check(`Global OFF reports actual desktop state and separately logs retirement failure (YMCC ACK=${ymccConfirmed})`,()=>{
  assert.deepEqual(calls,[['ymcc',false],['rtss',false]]);
  assert.equal(result.ok,ymccConfirmed);
  assert.equal(result.applied,ymccConfirmed?'off':'unknown');
  assert.equal(result.phase,ymccConfirmed?'done':'hide-ymcc');
  assert.deepEqual(diagnostics,['RTSS 注入黑名单未写入']);
 });
}
{
 let shown=false, starts=0;
 const diagnostics=[];
 const coordinator=m.createMonitorOutputCoordinator({async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true,ymccOwned:true}},async ensureRtss(){++starts},async setSteam(){throw Error('Steam must not be called')},async setRtss(){assert(shown);throw Error('OSD hide unconfirmed')},async setYmcc(value){shown=value;return {confirmed:true}},reportRtssRetirementFailure(reason){diagnostics.push(reason)}});
 coordinator.rememberRtssOutput();
 const result=await coordinator.apply(prefs);
 await new Promise(resolve=>setImmediate(resolve));
 check('OSD acknowledgement failure neither starts RTSS nor vetoes desktop visibility',()=>{assert(result.ok);assert.equal(result.applied,'ymcc');assert(shown);assert.equal(starts,0);assert.deepEqual(diagnostics,['OSD hide unconfirmed'])});
}
if(currentOnly){
 for(const closeConfirmed of [true,false]){
 const calls=[];
 const coordinator=m.createMonitorOutputCoordinator({
  async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true}},
  async ensureRtss(){calls.push('unexpected backend')},
  async setSteam(){calls.push('unexpected Steam')},
  async setRtss(show){calls.push(['rtss',show]);return {confirmed:true}},
  async setYmcc(show,value){calls.push(['ymcc',show,value.ymcc.layout]);return {confirmed:show||closeConfirmed}}
 });
 const migrated=await coordinator.apply({...prefs,output:'rtss'});
 check('old RTSS preference selects classic desktop after close ACK='+closeConfirmed,()=>{
  if(!closeConfirmed){
   assert.equal(migrated.ok,false);assert.equal(migrated.phase,'hide-ymcc');
   assert.deepEqual(calls,[['ymcc',false,'rtssClassic']]);return;
  }
  assert.equal(migrated.applied,'ymcc');assert(migrated.ok);
  assert.deepEqual(calls,[['ymcc',false,'rtssClassic'],['ymcc',true,'rtssClassic']]);
 });
 }
}else{
{
 const calls=[];
 const coordinator=m.createMonitorOutputCoordinator({async capabilities(){return {steam:false,ymcc:false}},async ensureRtss(){calls.push('start')},async setSteam(){throw Error('RTSS must not mutate Steam')},async setRtss(show){calls.push(show?'show':'hide');return {confirmed:true}},async setYmcc(){throw Error('Unexpected YMCC HUD')}});
 const result=await coordinator.apply({...prefs,output:'rtss'});
 check('explicit RTSS monitoring still starts the backend and displays its OSD',()=>{assert(result.ok);assert.equal(result.applied,'rtss');assert.deepEqual(calls,['start','show'])});
}
{
 const turn=()=>new Promise(resolve=>setImmediate(resolve));
 const calls=[],diagnostics=[];let osd=false,hideMode='fail',admitted=true;
 const coordinator=m.createMonitorOutputCoordinator({
  async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true}},async ensureRtss(){},
  async setSteam(){throw Error('Unexpected Steam call')},async setYmcc(){return {confirmed:true}},
  async setRtss(show,_prefs,current){
   if(show){m.beginRtssOsdEnable();osd=true;return {confirmed:false,reason:'partial show'};}
   calls.push('hide-attempt');
   if(hideMode==='expire')admitted=false;
   if(current&&!await current())throw Error('retired request');
   if(hideMode==='fail')return {confirmed:false,reason:'hide not confirmed'};
   osd=false;calls.push('hidden');return {confirmed:true};
  },reportRtssRetirementFailure(reason){diagnostics.push(reason)},
 });
 const rtss={...prefs,output:'rtss'},off={...prefs,enabled:false};
 const partial=await coordinator.apply(rtss);
 const on=await coordinator.apply(prefs);await turn();
 const first=await coordinator.apply(off,async()=>admitted);await turn();
 hideMode='expire';await coordinator.apply(prefs,async()=>admitted);await turn();
 hideMode='ok';await coordinator.apply(off);await turn();
 await coordinator.apply(prefs);await turn();
 check('partial show and failed or expired hide retain debt until an actual hide ACK',()=>{
  assert(!partial.ok&&on.ok&&first.ok);assert(!osd);
  assert.deepEqual(calls,['hide-attempt','hide-attempt','hide-attempt','hide-attempt','hidden']);
  assert.deepEqual(diagnostics,['hide not confirmed','hide not confirmed','retired request']);
 });
 await coordinator.apply(rtss);
 hideMode='fail';await coordinator.apply(prefs);await turn();
 const attempts=calls.length;
 m.beginRtssOsdEnable();osd=true;
 await coordinator.apply(off);await turn();
 check('standalone enable also retires old unconfirmed debt, with no retry against the newer OSD',()=>{
  assert(osd);assert.equal(calls.length,attempts);
 });
}
}
{
 for(const boundary of ['ready','hold','new-osd','old-hide-confirmed']){
  const turn=()=>new Promise(resolve=>setImmediate(resolve));
  let revision=1,release,hidden=false;
  const attempts=[];
  const current=()=>{
   const publication=revision;
   const permit={wire:{powerScope:[publication,publication,publication],powerPublicationRevision:publication},current:()=>revision===publication};
   return Object.assign(async()=>permit.current(),{startupPower:permit});
  };
  const coordinator=m.createMonitorOutputCoordinator({
   async capabilities(){return {steam:false,ymcc:true,ymccGlobal:true};},
   async ensureRtss(){throw Error('unexpected backend start');},
   async setSteam(){throw Error('unexpected Steam write');},
   async setYmcc(){return {confirmed:true};},
   async setRtss(show,_prefs,permit){
    assert.equal(show,false);
    const publication=permit.startupPower.wire.powerPublicationRevision;
    attempts.push(publication);
    if(publication===1){
     await new Promise(resolve=>{release=resolve;});
     if(boundary==='old-hide-confirmed'){hidden=true;return {confirmed:true};}
    }
    if(!await permit())return {confirmed:false};
    hidden=true;return {confirmed:true};
   },
  });
  coordinator.rememberRtssOutput();
  assert((await coordinator.apply(prefs,current())).ok);
  assert.equal(typeof release,'function');
  revision=2;
  assert((await coordinator.apply(prefs,current())).ok);
  revision=3;
  assert((await coordinator.apply(prefs,current())).ok);
  assert.deepEqual(attempts,[1]);
  if(boundary==='new-osd')m.beginRtssOsdEnable();
  if(boundary==='hold')revision=4;
  release();await turn();
  check(`late RTSS retirement hands cleanup to current Ready only (${boundary})`,()=>{
   assert.deepEqual(attempts,boundary==='ready'?[1,3]:[1]);
   assert.equal(hidden,boundary==='ready'||boundary==='old-hide-confirmed');
  });
 }
}
{
 const now=100000, fps={ts:now,pid:7,processCreated:'99',fps:120,fpsObservedAt:now,fpsValidUntil:now+5000,fpsPollPeriodMs:0,fpsSource:'rtss',frametime:8,frameTimeSource:'rtss-current-frame',frameTimeTs:now,frameTimes:[8,9]};
 const snapshot={top:null,fps,collectedAt:now,hwDown:false};
 const rtss=m.hudFromUniformSnapshot(snapshot,now);
 const hw=m.hudFromUniformSnapshot({...snapshot,fps:{...fps,fpsSource:'hwinfo-presented',fpsPollPeriodMs:1000}},now);
 check('YMCC HUD rejects RTSS FPS and frame history but preserves hardware FPS',()=>{assert.equal(rtss.values.fps,undefined);assert.equal(rtss.values.frametime,null);assert.deepEqual(rtss.frameTimes,[]);assert.equal(hw.values.fps,120);assert.equal(hw.values.frametime,null);assert.deepEqual(hw.frameTimes,[])});
}
const text=fs.readFileSync('src/bridge/monitorHudHost.ts','utf8');check('production host uses global scope and passively reads protected game policy without detection or Steam selection',()=>{assert(text.includes("scope:'global',target:()=>null"));assert(text.includes("},desktop,'desktop-global')"));assert(text.includes('policyGame:getPolicyGame'));assert(!text.includes('detectPolicyGame'));assert(!text.includes('subscribeGameStatus'));assert(!text.includes('game.detect'));assert(!text.includes('deckySidebar.get'));assert(!text.includes('subscribePolicyGameStatus'))});
console.log('global desktop regression: '+passed+' cases passed; actualNativeWindow=false');if(out)fs.writeFileSync(path.join(out,'summary.json'),monitorReportJson({currentOnly,passed,actualNativeWindow:false,physicalMousePassVerified:false,scope:'actual owner/router/coordinator; inert native IPC'}),{flag:'wx'});
});
