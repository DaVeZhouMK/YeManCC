import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const src=fs.readFileSync(new URL('../src/bridge/gameTrainerAuto.ts',import.meta.url),'utf8').replace(/^import .*\n/gm,'');
const js=ts.transpile(src,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
const flush=async()=>{for(let i=0;i<25;i++)await Promise.resolve();};
function fixture(){
 let disk=true,cache=true,ready=true,rev=1,reads=0,prepares=0,refreshes=0;let lifecycle,game;
 const timers=new Map();let seq=0;
 const win=new EventTarget(), target={pid:12,processCreated:'55',path:'G:/game.exe'};const holds=[];
 const permit=()=>{const n=rev;return ready?{current:()=>ready&&rev===n}:null;};
 const ctx={exports:{},Date:{now:()=>100000},window:win,AbortController,localStorage:{getItem:()=>null,setItem(){},removeItem(){}},
  setTimeout:(fn,delay)=>{timers.set(++seq,{fn,delay});return seq;},clearTimeout:n=>timers.delete(n),
  getSettingsGeneration:()=>1,getUiSetting:()=>cache,uiSettingsLoaded:()=>true,loadUiSettings:async()=>{},
  captureSharedPowerPublicationPermit:permit,refreshUiScopedSwitch:async (key,p)=>{
   assert.equal(key,'trainerAutoPrepare');assert(p.current());reads++;const value=disk;
   const hold=holds.shift();if(hold)await hold;
   if(p.current()&&cache!==value){cache=value;win.dispatchEvent(new Event('ui-settings:changed'));}return value;
  },
  onSharedPowerLifecycle:()=>()=>{},
  subscribeTrainerLifecycle:(invalidate,admit,recheck)=>{lifecycle={invalidate,admit,recheck};if(ready)admit();return()=>{};},
  startGameTrainerRecovery:()=>()=>{},subscribePolicyGameStatus:cb=>{game=cb;return()=>{};},
  subscribeGameTargetReadiness:()=>()=>{},subscribeGameTrainerState:()=>()=>{},detectedGameName:()=> 'fixture',
  isGameStatusCurrent:()=>true,isCurrentGameTarget:()=>true,canAutoPrepareTrainer:()=>true,trainerTaskKey:()=> 'fixture',
  getReadyGameTrainer:()=>false,cancelAutomaticTrainerPreparations:()=>{},readGameTrainerCatalogDueAt:async()=>0,
  prepareGameTrainer:async()=>{prepares++;return {state:'ready'};},refreshGameTrainerData:async()=>{refreshes++;return {};},
 };
 vm.runInNewContext(js,ctx);const stop=ctx.exports.startGameTrainerAutoPrepare();game(target);
 return {stop,holds,timers,setDisk:v=>{disk=v;},counts:()=>[reads,prepares,refreshes],
  suspend:()=>{ready=false;rev++;lifecycle.invalidate('ipc:power.suspending');},resume:()=>{ready=true;rev++;lifecycle.admit();},
  async runTimers(){for(const [id,t] of [...timers]){if(!timers.delete(id))continue;await t.fn();}await flush();},
 };
}
{
 const f=fixture();await flush();f.suspend();f.setDisk(false);f.resume();await flush();
 assert.equal(f.timers.size,0,'fresh Ready must not arm downloads from cached ON after committed OFF');
 assert.deepEqual(f.counts(),[2,0,0]);f.stop();console.log('PASS durably disabled during sleep never rearms');
}
{
 const f=fixture();await flush();f.suspend();f.setDisk(true);
 let resumeRead;f.holds.push(new Promise(resolve=>{resumeRead=resolve;}));f.resume();await flush();
 assert.equal(f.timers.size,0,'preparation and catalog both wait for confirmed preference');
 f.suspend();f.setDisk(false);f.resume();await flush();assert.equal(f.timers.size,0);
 resumeRead();await flush();assert.equal(f.timers.size,0);assert.deepEqual(f.counts(),[3,0,0]);f.stop();
 console.log('PASS delayed old ON read cannot reopen either timer');
}
{
 const f=fixture();await flush();f.suspend();
 let release;f.holds.push(new Promise(resolve=>{release=resolve;}));f.resume();await flush();
 f.suspend();f.setDisk(false);f.resume();await flush();
 try{assert.equal(f.counts()[0],3,'new Ready must start its own preference read before the retired read settles');}
 finally{release();await flush();f.stop();}
 console.log('PASS successor Ready bypasses a held retired preference read');
}
const {parse}=await import('vue/compiler-sfc');
const menu=parse(fs.readFileSync(new URL('../src/components/GameTrainerMenu.vue',import.meta.url),'utf8')).descriptor.scriptSetup.content;
const ast=ts.createSourceFile('GameTrainerMenu.ts',menu,ts.ScriptTarget.Latest,true);
const authorities=new Set(['readAutoPreference','onAutoPreferenceChanged','toggleAuto']);
const menuCode=ts.transpile(ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&authorities.has(n.name?.text)).map(n=>n.getText(ast)).join('\n'),{target:ts.ScriptTarget.ES2022});
function menuFixture(){
 const ref=value=>({value});let rev=1,ready=true,disk=true,writes=0,cues=0,reads=0,finish;
 const events=[];
 const ctx={closed:false,trainerReady:true,autoPreferenceEpoch:0,autoPreferenceReady:ref(true),autoEnabled:ref(true),saving:ref(false),
  ownsPanel:()=>true,emit:(_name,event)=>events.push(event),getUiSetting:()=>disk,
  captureSharedPowerPublicationPermit:()=>{const n=rev;return ready?{current:()=>ready&&n===rev}:null;},
  feedbackOnChange:async(_e,_cue,value,read,apply)=>{await apply();if(read()===value)cues++;},
  setUiScopedSwitch:async(key,value,permit)=>{assert.equal(key,'trainerAutoPrepare');assert(permit.current());writes++;disk=value;return new Promise((resolve,reject)=>{finish=error=>error?reject(error):resolve(value);});},
  refreshUiScopedSwitch:async(key,permit)=>{assert.equal(key,'trainerAutoPrepare');assert(permit.current());reads++;return disk;},
 };
 const {toggleAuto,readAutoPreference}=vm.runInNewContext(menuCode+'\n({toggleAuto,readAutoPreference})',ctx);
 return {ctx,events,toggle:()=>toggleAuto({}),finish:error=>finish(error),setReady:value=>{rev++;ready=value;ctx.trainerReady=value;if(!value){ctx.autoPreferenceEpoch++;ctx.autoPreferenceReady.value=false;}else readAutoPreference();},counts:()=>[writes,reads,cues]};
}
{
 const f=menuFixture();f.setReady(false);await f.toggle();assert.deepEqual(f.counts(),[0,0,0]);
 console.log('PASS menu does not write on denied Ready');
}
{
 const f=menuFixture();const p=f.toggle();f.finish();await p;assert.equal(f.ctx.autoEnabled.value,false);assert.equal(f.events.length,1);assert.deepEqual(f.counts(),[1,0,1]);
 console.log('PASS menu cues only the current write');
}
for(const error of [undefined,Error('retired write error')]){
 const f=menuFixture();const p=f.toggle();f.setReady(false);f.setReady(true);f.finish(error);await p;await flush();
 assert.equal(f.ctx.autoEnabled.value,false);assert.equal(f.events.length,0);assert.deepEqual(f.counts(),[1,1,0]);
 console.log('PASS menu fresh read, no stale '+(error?'failure':'success')+' cue');
}
{
 const names=new Set(['readCeAvailability','retireTrainerReadiness','recheckTrainerReadiness','admitTrainerReadiness']);
 const code=ts.transpile(ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.has(n.name?.text)).map(n=>n.getText(ast)).join('\n'),{target:ts.ScriptTarget.ES2022});
 const probes=[];let revision=1,admitted=false;
 const ctx={closed:false,trainerReady:false,autoPreferenceEpoch:0,autoPreferenceReady:{value:false},ceProbeEpoch:-1,ceScanAvailable:{value:false},
  readAutoPreference(){},position(){},nextTick:async()=>{},
  captureSharedPowerPublicationPermit:()=>{const original=revision;return admitted?{current:()=>admitted&&revision===original}:null;},
  isGameValueScanAvailable:()=>{const result=Promise.withResolvers();probes.push(result);return result.promise;},
 };
 const handler=vm.runInNewContext(code+'\n({retireTrainerReadiness,recheckTrainerReadiness,admitTrainerReadiness})',ctx);
 handler.recheckTrainerReadiness();assert.equal(probes.length,0);
 admitted=true;handler.admitTrainerReadiness();handler.recheckTrainerReadiness();assert.equal(probes.length,1);
 probes[0].resolve(true);await flush();assert.equal(ctx.ceScanAvailable.value,true);
 admitted=false;revision++;handler.retireTrainerReadiness();assert.equal(ctx.ceScanAvailable.value,false);
 admitted=true;revision++;handler.admitTrainerReadiness();assert.equal(probes.length,2);
 admitted=false;revision++;handler.retireTrainerReadiness();
 admitted=true;revision++;handler.admitTrainerReadiness();assert.equal(probes.length,3);
 probes[2].resolve(false);probes[1].resolve(true);await flush();
 assert.equal(ctx.ceScanAvailable.value,false);assert.equal(probes.length,3);
 console.log('PASS menu hides suspended capability and rejects a late prior-Ready result');
}
const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
const bw=await compileSettingsConsumer(process.cwd(),{uiSettings:true});
const defaults=JSON.parse(fs.readFileSync(new URL('../PowerControl/settings-defaults-v1.json',import.meta.url),'utf8'));
const f=createSettingsFixture(bw,defaults);await f.ui.loadUiSettings();
assert.equal(f.ui.getUiSetting('trainerAutoPrepare'),true);
let rev=9,finish;
const permit=()=>{const n=rev;return {operationKey:'2:1:1:0',current:()=>n===rev,wire:{powerScope:[2,1,1],powerPublicationRevision:n}};};
const submitted=new Promise(signal=>{f.state.beforeWrite=args=>new Promise(resolve=>{finish=resolve;signal(args);});});
const writeStart=f.state.writes.length;
const write=assert.rejects(f.ui.setUiScopedSwitch('trainerAutoPrepare',false,permit()),/SUPERSEDED/);
const args=await submitted;assert.deepEqual(Array.from(args.powerScope),[2,1,1]);assert.equal(args.powerPublicationRevision,9);
rev++;
const cancelledController=new AbortController();
const cancelled=assert.rejects(f.ui.refreshUiScopedSwitch('trainerAutoPrepare',permit(),cancelledController.signal),/RETIRED/);
cancelledController.abort();
let delivered=false;
const read=f.ui.refreshUiScopedSwitch('trainerAutoPrepare',permit());
void read.then(()=>{delivered=true;});await flush();
assert.equal(delivered,false,'canceling a queued read cannot release its predecessor write');
finish();await write;await cancelled;
assert.equal(await read,false);assert.equal(f.ui.getUiSetting('trainerAutoPrepare'),false);assert.equal(f.document().ui.trainerAutoPrepare,false);assert.equal(f.state.writes.length,writeStart+1);
console.log('PASS production settings queue and IPC readback waits behind ambiguous OFF');

{
 let block=false,release,entered;
 const started=new Promise(resolve=>{entered=resolve;});
 const f=createSettingsFixture(bw,defaults,undefined,{afterExists:async()=>{
  if(block){block=false;entered();await new Promise(resolve=>{release=resolve;});}
 }});
 await f.ui.loadUiSettings();block=true;
 let revision=30,settled=false;
 const permit=()=>{const captured=revision;return {current:()=>revision===captured,operationKey:'2:1:1:0',wire:{powerScope:[2,1,1],powerPublicationRevision:captured}};};
 const controller=new AbortController();
 const old=f.ui.refreshUiScopedSwitch('trainerAutoPrepare',permit(),controller.signal).then(()=>{settled=true;},()=>{settled=true;});
 await started;revision++;controller.abort();await flush();
 const before=f.state.writes.length;
 let successorValue;
 const successor=f.ui.refreshUiScopedSwitch('trainerAutoPrepare',permit()).then(value=>{successorValue=value;});
 try{
  for(let n=0;n<8;n++)await flush();
  assert.equal(settled,true,'production read wait must release without waiting for its stale native reply');
  assert.equal(successorValue,true,'successor read must finish before the old native reply');
 }finally{release();await Promise.all([old,successor]);}
 assert.equal(f.ui.getUiSetting('trainerAutoPrepare'),true);
 assert.equal(f.state.writes.length,before,'read retirement cannot replay any setting write');
 console.log('PASS production readonly queue retires independently without replaying a write');
}
