import assert from 'node:assert/strict';
import { build } from 'esbuild';
import vm from 'node:vm';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const root = path.resolve(import.meta.dirname, '..');
const mocks = {
  api: `const f=globalThis.fixture;
    export const app={powerControlDir:async()=> f.readPowerControlDir ? f.readPowerControlDir() : 'R:/Backend',dataDir:async()=> 'R:/Cache',exeDir:async()=> 'R:/YMCC'};
    export const powerLifecycle={get:async()=>({...f.power})};
    export const fs={exists:async()=>true,mkdir:async(p,_t,w)=>{f.makes.push(w);return true},
      readTextFile:async p=>f.files.get(p),writeTextFileAtomic:async(p,v,_t,w)=>{f.writes.push({p,w});f.files.set(p,v)},
      remove:async p=>{await f.onRemove?.(p);return f.files.delete(p)}};
    export const shell={hidden:(p,a,_t,_r,w)=>f.hidden(p,a,w)};`,
  ipc: `const f=globalThis.fixture;
    export const invoke=async cmd=>{if(cmd!=='power.lifecycle')throw Error(cmd);return {...f.power}};
    export const on=(n,cb)=>{if(!f.events.has(n))f.events.set(n,new Set());f.events.get(n).add(cb);return()=>f.events.get(n).delete(cb)};`,
  gamedetect: `export const cleanGameTitle=s=>s.trim();export const detectedGameName=g=>g?.name||'';
    export const isGameStatusCurrent=()=>true;export const isCurrentGameTarget=g=>g===globalThis.fixture.game;
    export const subscribeGameTargetReadiness=()=>()=>{};`,
  gamePolicyTarget: `export const subscribePolicyGameStatus=fn=>{fn(globalThis.fixture.game);return()=>{}}`,
  gameTrainerRecovery: `export const startGameTrainerRecovery=()=>()=>{}`,
  uiSettings: `export const getUiSetting=()=>true;export const refreshUiScopedSwitch=async (...args)=>globalThis.fixture.readPreference?.(...args)??true;`,
  settingsRepository: `export const getSettingsGeneration=()=>globalThis.fixture.settingsGeneration??0`,
  frontendDiagnostics: `export const reportFrontendError=()=>{}`,
};
const bundle = await build({
  stdin:{contents:`export * from './src/bridge/gameTrainer';export * from './src/bridge/powerLifecycleState';export * from './src/bridge/gameTrainerAuto';`,resolveDir:root},
  bundle:true,write:false,platform:'node',format:'cjs',
  plugins:[{name:'trainer-inert-boundaries',setup(b){
    b.onLoad({filter:/(api|ipc|gamedetect|gamePolicyTarget|gameTrainerRecovery|uiSettings|settingsRepository|frontendDiagnostics)\.ts$/},a=>
      ({contents:mocks[path.basename(a.path,'.ts')],loader:'ts'}));
  }}],
});
const wire = revision => ({powerScope:[5,2,7],powerPublicationRevision:revision});
const arg = (a,name) => a[a.indexOf(name)+1];
const clone = structuredClone;
const drain = async () => { for(let i=0;i<100;i++)await Promise.resolve(); };
function load({ready=true,clock=false}={}) {
  const f={events:new Map(),files:new Map(),launches:[],makes:[],writes:[],
    power:{phase:'ready',generation:5,suspendSerial:2,known:true,hardwareWritesAllowed:ready,
      inputReady:ready,notificationPending:false,publicationRevision:10,observedNotificationSequence:7}};
  f.publish = patch => {
    Object.assign(f.power,patch);
    for(const fn of f.events.get('power.lifecycleChanged')??[]) fn({...f.power});
  };
  f.reply = (a,fields={}) => {
    const p=arg(a,'-ResultPath');
    f.files.set(p,JSON.stringify({...JSON.parse(f.files.get(p)),state:'unavailable',...fields}));
    return {ok:true};
  };
  f.hidden = async (p,a,w) => {
    assert.equal(p,'powershell.exe');
    f.launches.push(clone(w));
    return f.onLaunch ? f.onLaunch(a) : f.reply(a);
  };
  const module={exports:{}},timers=new Map();let time=1_800_000_000_000,id=0;
  class Clock extends Date { static now(){return time;} }
  if(clock)f.game={name:'Fixture Game',path:'R:/Games/Game.exe',pid:12,processCreated:'14'};
  const clockGlobals=clock?{Date:Clock,setTimeout:(fn,delay)=>{timers.set(++id,{fn,at:time+delay});return id;},clearTimeout:key=>timers.delete(key)}:{};
  f.timerCount = () => timers.size;
  f.runTimer = async delay => {
    const timer=[...timers].find(([,entry])=>entry.at===time+delay);
    assert.ok(timer,`expected timer ${delay}; remaining: ${[...timers.values()].map(x=>x.at-time)}`);
    timers.delete(timer[0]);time+=delay;timer[1].fn();await drain();
  };
  vm.runInNewContext(bundle.outputFiles[0].text,{module,exports:module.exports,fixture:f,window:{addEventListener(){},removeEventListener(){}},
    localStorage:{getItem:()=>null,setItem(){},removeItem(){}},console,AbortController,structuredClone,queueMicrotask,setTimeout,clearTimeout,...clockGlobals});
  const t=module.exports;
  const stop=t.onSharedPowerLifecycle(()=>{});
  f.publish({});
  return {f,t,stop};
}

{
  const {f,t,stop}=load({ready:false});
  try {
    await assert.rejects(t.prepareGameTrainer('not ready'),{name:'GameTrainerCancelledError'});
    await assert.rejects(t.refreshGameTrainerData(),{name:'GameTrainerCancelledError'});
    assert.deepEqual([f.makes.length,f.writes.length,f.launches.length],[0,0,0]);
  } finally {stop();}
  console.log('PASS cold deny does not queue task or create requests');
}
{
  const {f,t,stop}=load();
  try {
    const old=t.prepareGameTrainer('old');
    const rejected=assert.rejects(old,{name:'GameTrainerCancelledError'});
    f.publish({publicationRevision:11});
    await rejected;
    assert.deepEqual([f.makes.length,f.writes.length,f.launches.length],[0,0,0]);
    assert.equal((await t.prepareGameTrainer('fresh')).state,'unavailable');
    assert.deepEqual(clone(f.makes),[wire(11)]);
    assert.deepEqual(f.launches,[wire(11)]);
    assert.deepEqual(clone(f.writes[0].w),{...wire(11),requireExactPowerPublication:true});
  } finally {stop();}
  console.log('PASS old queued work cannot borrow newer Ready; fresh write and start carry original scope');
}
{
  const {f,t,stop}=load();
  try {
    const entered=Promise.withResolvers(),release=Promise.withResolvers();
    f.onLaunch=async a=>{entered.resolve(a);await release.promise;return f.reply(a);};
    const old=t.refreshGameTrainerData();
    const rejected=assert.rejects(old,{name:'GameTrainerCancelledError'});
    const args=await entered.promise;
    f.publish({publicationRevision:11});
    await drain();
    assert.equal(f.files.get(arg(args,'-ResultPath')+'.cancel'),'cancel','do not wait for the held launch reply');
    release.resolve();
    await rejected;
    assert.equal(f.files.get(arg(args,'-ResultPath')+'.cancel'),'cancel');
    assert.deepEqual(f.launches,[wire(10)]);
    f.onLaunch=undefined;
    assert.equal((await t.refreshGameTrainerData()).state,'unavailable');
    assert.deepEqual(f.launches,[wire(10),wire(11)]);
  } finally {stop();}
  console.log('PASS late catalog reply is retired and its owned request can still be cancelled');
}
{
  const {f,t,stop}=load();
  try {
    const entered=Promise.withResolvers(),release=Promise.withResolvers();
    f.onLaunch=async a=>{entered.resolve(a);await release.promise;return f.reply(a,{ok:true,pid:42,pending:false});};
    const old=t.openGameTrainerManager();
    const rejected=assert.rejects(old,{name:'GameTrainerCancelledError'});
    const args=await entered.promise;
    f.publish({publicationRevision:11});
    release.resolve();
    await rejected;
    assert.equal(f.files.get(arg(args,'-ResultPath')+'.cancel'),'cancel');
    f.onLaunch=async a=>f.reply(a,{ok:true,pid:43,pending:false});
    assert.equal(await t.openGameTrainerManager(),true);
    assert.deepEqual(f.launches,[wire(10),wire(11)]);
  } finally {stop();}
  console.log('PASS retired manager launch cannot confirm its late receipt; a fresh click can');
}
{
  const {f,t,stop}=load();
  try {
    const entered=Promise.withResolvers(),release=Promise.withResolvers();
    f.onRemove=p=>{if(!p.endsWith('.cancel')){entered.resolve();return release.promise;}};
    const old=t.refreshGameTrainerData();
    const rejected=assert.rejects(old,{name:'GameTrainerCancelledError'});
    await entered.promise;
    f.publish({publicationRevision:11});
    release.resolve();
    await rejected;
    assert.deepEqual(f.launches,[wire(10)]);
  } finally {stop();}
  console.log('PASS cleanup cannot publish a completed catalog receipt under newer Ready');
}
{
  const {f,t,stop}=load({clock:true});
  const held=Promise.withResolvers();
  let directoryReads=0;
  f.readPowerControlDir=()=>++directoryReads===1 ? held.promise : 'R:/Backend';
  const stopAuto=t.startGameTrainerAutoPrepare();
  try {
    await drain();
    await f.runTimer(30000);
    assert.equal(directoryReads,1);
    f.publish({publicationRevision:11});
    await f.runTimer(2500);
    assert.equal(directoryReads,2);
    assert.ok(f.launches.some(receipt=>receipt.powerPublicationRevision===11));
    assert.ok(f.launches.every(receipt=>receipt.powerPublicationRevision===11));
    const launches=f.launches.length;
    held.resolve('R:/Backend');await drain();
    assert.equal(f.launches.length,launches);
  } finally {held.resolve('R:/Backend');stopAuto();stop();await drain();}
  console.log('PASS automatic catalog retires a held hint on publication-only advance');
}
{
  const {f,t,stop}=load({clock:true});
  const held=Promise.withResolvers(),reads=[];
  f.readPreference=async (key,permit,signal)=>{
    assert.equal(key,'trainerAutoPrepare');
    reads.push({revision:permit.wire.powerPublicationRevision,signal});
    return reads.length===1 ? held.promise : false;
  };
  const stopAuto=t.startGameTrainerAutoPrepare();
  try {
    await drain();
    assert.deepEqual(reads.map(read=>read.revision),[10]);
    f.publish({publicationRevision:11});await drain();
    assert.deepEqual(reads.map(read=>read.revision),[10,11],'the successor must check the durable preference before the old reply');
    assert.equal(reads[0].signal.aborted,true);
    held.resolve(true);await drain();
    assert.equal(f.timerCount(),0);
    assert.deepEqual(f.launches,[],'the retired ON cannot rearm either automatic task');
    assert.deepEqual(reads.map(read=>read.revision),[10,11]);
  } finally {held.resolve(true);stopAuto();stop();await drain();}
  console.log('PASS automatic preference replaces a held read on publication-only advance');
}

{
  const {f,t,stop}=load({clock:true});
  const stopAuto=t.startGameTrainerAutoPrepare();
  try {
    const entered=Promise.withResolvers(),release=Promise.withResolvers();
    f.onLaunch=async a=>{assert.equal(arg(a,'-Mode'),'RefreshData');entered.resolve();await release.promise;return f.reply(a);};
    await drain();
    await f.runTimer(30000);
    await entered.promise;
    f.publish({publicationRevision:11});
    release.resolve();await drain();
    f.onLaunch=async a=>{assert.equal(arg(a,'-Mode'),'RefreshData');return f.reply(a);};
    await f.runTimer(2500);
    assert.deepEqual(f.launches,[wire(10),wire(11)]);
  } finally {stopAuto();stop();}
  console.log('PASS automatic catalog does not convert publication retirement to six-hour backoff');
}
{
  const {f,t,stop}=load({clock:true});
  const stopAuto=t.startGameTrainerAutoPrepare();
  try {
    const entered=Promise.withResolvers(),release=Promise.withResolvers();
    f.onLaunch=async a=>{assert.equal(arg(a,'-GameName'),f.game.name);entered.resolve();await release.promise;return f.reply(a);};
    await drain();
    await f.runTimer(2500);
    await entered.promise;
    f.publish({publicationRevision:11});
    release.resolve();await drain();
    f.onLaunch=async a=>{assert.equal(arg(a,'-GameName'),f.game.name);return f.reply(a);};
    await f.runTimer(2500);
    assert.deepEqual(f.launches,[wire(10),wire(11)]);
  } finally {stopAuto();stop();}
  console.log('PASS automatic preparation releases the old power reservation without backoff');
}
{
  const {f,t,stop}=load();
  try {
    const powerPermit=t.captureSharedPowerPublicationPermit();
    assert.ok(powerPermit?.current());
    f.publish({publicationRevision:11});
    await assert.rejects(t.prepareGameTrainer('old',{automatic:true,powerPermit}),{name:'GameTrainerCancelledError'});
    await assert.rejects(t.refreshGameTrainerData(powerPermit),{name:'GameTrainerCancelledError'});
    await assert.rejects(t.openOrSearchGameTrainer('old',undefined,'R:/Game.exe',{powerPermit}),{name:'GameTrainerCancelledError'});
    await assert.rejects(t.launchReadyGameTrainer('old','R:/Game.exe',{powerPermit,isTargetCurrent:async()=>true}),{name:'GameTrainerCancelledError'});
    assert.deepEqual([f.makes.length,f.writes.length,f.launches.length],[0,0,0]);
  } finally {stop();}
  console.log('PASS trainer bridge cannot replace an explicitly retired caller permit');
}
{
  const {f,t,stop}=load();
  const original = t.captureSharedPowerPublicationPermit();
  let advances = 0;
  const off = t.subscribeGameTrainerState(() => {
    if (advances++ === 0) f.publish({publicationRevision:11});
  });
  try {
    f.settingsGeneration = 1;
    await assert.rejects(t.refreshGameTrainerData(original), {name:'GameTrainerCancelledError'});
    assert.equal(advances, 1);
    assert.deepEqual([f.makes.length,f.writes.length,f.launches.length], [0,0,0]);
    const current = t.captureSharedPowerPublicationPermit();
    assert.equal((await t.refreshGameTrainerData(current)).state, 'unavailable');
    assert.deepEqual(f.launches, [wire(11)]);
  } finally { off(); stop(); }
  console.log('PASS settings source retirement cannot restamp a catalog request onto newer Ready');
}
{
  const require=createRequire(path.join(root,'package.json')),ts=require('typescript');
  const component=require('vue/compiler-sfc').parse(fs.readFileSync(path.join(root,'src/components/GameQuickActions.vue'),'utf8')).descriptor;
  const ast=ts.createSourceFile('GameQuickActions.ts',component.scriptSetup.content,ts.ScriptTarget.Latest,true);
  const handler=ast.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='runTrainer');
  assert.ok(handler);
  const code=ts.transpileModule(handler.getText(ast)+'\nrunTrainer;', {compilerOptions:{target:ts.ScriptTarget.ESNext}}).outputText;
  for(const transition of ['preflight-publication','receipt-publication','receipt-panel-closed','current']){
    const target={pid:42,path:'R:/Game.exe',processCreated:'birth'}, panel={value:true}, busy={value:false};
    const preflight=Promise.withResolvers(),owner=Promise.withResolvers(),messages=[];
    let admitted=true,calls=0,released=0,confirmed=0,progress;
    const powerPermit={current:()=>admitted};
    const run=vm.runInNewContext(code,{trainerBusy:busy,trainerMenuOpen:panel,trainerCancelRequested:{value:false},
      trainerOperationTarget:null,props:{open:true},taskViewSessionEpoch:1,targetEpoch:1,disposed:false,
      captureSharedPowerPublicationPermit:()=>powerPermit,tryAcquireQuickAction:()=>()=>released++,status:m=>messages.push(m),
      ensureTarget:()=>preflight.promise,isActionTargetCurrent:t=>t===target,detectedGameName:()=> 'Game',
      openOrSearchGameTrainer:(_name,report,_path,options)=>{assert.equal(options.powerPermit,powerPermit);progress=report;calls++;return owner.promise;},
    });
    const request=run(()=>confirmed++);
    assert.equal(busy.value,true);
    if(transition==='preflight-publication')admitted=false;
    preflight.resolve(target);
    await drain();
    if(transition==='receipt-publication')admitted=false;
    if(transition==='receipt-panel-closed')panel.value=false;
    progress?.({message:'new progress'});
    owner.resolve({action:'opened',launchConfirmed:true,notice:'new receipt'});
    await request;
    assert.equal(calls,transition==='preflight-publication'?0:1);
    assert.equal(confirmed,transition==='current'?1:0);
    assert.equal(messages.length,transition==='current'?3:1);
    assert.equal(released,1);assert.equal(busy.value,false);
  }
  console.log('PASS actual trainer UI rejects old preflight, progress and success while releasing its lock');
}
