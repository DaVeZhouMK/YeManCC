import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {parse} from 'vue/compiler-sfc';
import vm from 'node:vm';
const app=parse(fs.readFileSync(new URL('../src/views/SettingsView.vue',import.meta.url),'utf8')).descriptor.scriptSetup.content;
const ast=ts.createSourceFile('SettingsView.ts',app,ts.ScriptTarget.Latest,true);
const names=new Set(['onWindowPlacementChange','reconcileWindowPlacementPreference','canEditWindowPlacement']);
const code=ts.transpile(ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.has(n.name?.text)).map(n=>n.getText(ast)).join('\n'),{target:ts.ScriptTarget.ES2022});
function fixture(initialReady=true){
 let ready=initialReady,rev=1,writes=0,reads=0,cues=0,disk='right',finishWrite,holdRead=false,finishRead;
 const ref=value=>({value});
 const ctx={windowPlacement:ref('right'),windowPlacementBusy:ref(false),windowPlacementNeedsReadback:false,
  errMsg:ref(''),settingsFeedbackEpoch:0,settingsActive:ref(true),settingsSection:ref('appearance'),visible:true,
  isUiVisible:()=>ctx.visible,getUiSetting:()=>disk,
  captureSharedPowerPublicationPermit:()=>{const original=rev;return ready?{current:()=>ready&&rev===original}:null;},
  feedbackOnChange:async(_e,_cue,value,read,apply)=>{await apply();if(read()===value)cues++;},
  setUiSettings:async patch=>{writes++;disk=patch.windowPlacement;},
  setUiWindowPlacement:async (side,permit)=>{assert(permit.current());writes++;disk=side;return new Promise((resolve,reject)=>{finishWrite=error=>error?reject(error):resolve(disk);});},
  refreshUiWindowPlacement:async permit=>{assert(permit.current());reads++;return holdRead?new Promise(resolve=>{finishRead=resolve;}):disk;},
 };
 const handler=vm.runInNewContext(code+'\n({change:onWindowPlacementChange,reconcile:typeof reconcileWindowPlacementPreference===\'function\'?reconcileWindowPlacementPreference:()=>{}})',ctx);
 return {ctx,change:side=>handler.change({},side),reconcile:handler.reconcile,setReady:value=>{ready=value;rev++;},finish:error=>finishWrite(error),holdRead:()=>{holdRead=true;},releaseRead:side=>{holdRead=false;finishRead(side);},counts:()=>[writes,reads,cues]};
}
{
 const f=fixture(false); await f.change('left');assert.deepEqual(f.counts(),[0,0,0],'denied power must not dispatch placement preference');
 console.log('PASS placement preference denied');
}
const flush=async()=>{for(let i=0;i<15;i++)await Promise.resolve();};
{
 const f=fixture(); const save=f.change('left');await f.change('right');f.finish();await save;
 assert.equal(f.ctx.windowPlacement.value,'left');assert.deepEqual(f.counts(),[1,0,1]);
 console.log('PASS current placement receipt publishes one cue');
}
for(const error of [undefined,Error('ambiguous storage receipt')]) {
 const f=fixture();const save=f.change('left');f.setReady(false);f.reconcile();f.finish(error);await save;
 assert.equal(f.ctx.windowPlacement.value,'right');assert.equal(f.ctx.errMsg.value,'');assert.deepEqual(f.counts(),[1,0,0]);
 f.setReady(true);f.reconcile();await flush();
 assert.equal(f.ctx.windowPlacement.value,'left');assert.deepEqual(f.counts(),[1,1,0]);
 console.log('PASS retired '+(error?'error':'success')+' only reconciles persisted side at fresh Ready');
}
{
 const f=fixture();const save=f.change('left');f.setReady(false);f.setReady(true);f.reconcile();f.finish();await save;await flush();
 assert.equal(f.ctx.windowPlacement.value,'left');assert.deepEqual(f.counts(),[1,1,0]);
 console.log('PASS Ready preceding stale settlement still reads once');
}
{
 const f=fixture();const save=f.change('left');f.ctx.visible=false;f.ctx.settingsFeedbackEpoch++;f.finish();await save;
 assert.deepEqual(f.counts(),[1,0,0]);
 console.log('PASS hidden presentation cannot acknowledge current write');
}
{
 const f=fixture();const save=f.change('left');f.setReady(false);f.finish();await save;
 f.holdRead();f.setReady(true);f.reconcile();await flush();assert.deepEqual(f.counts(),[1,1,0]);
 f.setReady(false);f.setReady(true);f.reconcile();f.releaseRead('right');await flush();
 assert.equal(f.ctx.windowPlacement.value,'left');assert.deepEqual(f.counts(),[1,2,0]);
 console.log('PASS overtaken readback only publishes the successor Ready side');
}
const {compileSettingsConsumer,createSettingsFixture}=await import('./fixtures/settings_baseline.mjs');
const bw=await compileSettingsConsumer(process.cwd(),{uiSettings:true});
const defaults=JSON.parse(fs.readFileSync(new URL('../PowerControl/settings-defaults-v1.json',import.meta.url),'utf8'));
const f=createSettingsFixture(bw,{...defaults,ui:{...defaults.ui,windowPlacement:'right',videoBatteryPause:false}});
await f.ui.loadUiSettings();
let rev=8;
const permit=()=>{const n=rev;return {operationKey:'4:2:1:0',current:()=>n===rev,wire:{powerScope:[4,2,1],powerPublicationRevision:n}};};
let committed;
const submitted=new Promise(signal=>{f.state.beforeWrite=args=>new Promise(resolve=>{committed=resolve;signal(args);});});
const writeStart=f.state.writes.length;
const failure=assert.rejects(f.ui.setUiWindowPlacement('left',permit()),/SUPERSEDED/);
const args=await submitted;
assert.deepEqual(Array.from(args.powerScope),[4,2,1]);assert.equal(args.powerPublicationRevision,8);
rev++;committed();await failure;
assert.equal(f.document().ui.windowPlacement,'left');assert.equal(f.ui.getUiSetting('windowPlacement'),'right');
assert.equal(await f.ui.refreshUiWindowPlacement(permit()),'left');assert.equal(f.ui.getUiSetting('windowPlacement'),'left');
assert.equal(f.document().ui.videoBatteryPause,false);assert.equal(f.state.writes.length,writeStart+1);
console.log('PASS production settings repository and IPC envelope with in-memory terminal');
