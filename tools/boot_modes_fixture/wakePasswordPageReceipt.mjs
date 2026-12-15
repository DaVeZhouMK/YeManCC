import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import path from 'node:path';
const {transformSync}=createRequire(path.resolve('package.json'))('esbuild');
const src=readFileSync(process.argv[2]??'src/views/SleepGuardView.vue');
const selected=src.toString().match(/^async function onWakePassword\([^]*?^}/m)?.[0];
assert(selected);
const js=transformSync(`${selected}\napi=onWakePassword`,{loader:'ts'}).code;
const ref=value=>({value});
const ready=(key='a',publicationRevision=17)=>({key,publicationRevision});
const ok={ok:true,known:true,enabled:true,mixed:false,ac:1,dc:1,win32Error:0};
const off={...ok,enabled:false,ac:0,dc:0};
function rig(previous=false){
 let resolve,reject,cues=0,visible=true,power=ready();
 const calls=[];
 const state={staticWakeViewActive:true,busy:ref(false),wakePasswordOn:ref(previous),wakePasswordUnconfirmed:ref(null),wakePasswordApplyPending:ref(null),
  wakePasswordMixed:ref(null),staticWakeFeedbackEpoch:0,wakePasswordRevision:0,wakePasswordWriting:false,wakePasswordPairObserved:false,msg:ref(''),
  getSharedPowerLifecycle:()=>power,sharedPowerWriteScope:p=>p?[1,0,1]:null,staticWakeReadbackKey:p=>p?.key,
  ownsSleepProtectionFeedback:()=>visible,
  wakePassword:{set:(value,options)=>{calls.push([value,options.powerAdmission.powerPublicationRevision]);return new Promise((a,b)=>{resolve=a;reject=b;});}}};
 runInNewContext(js,state);
 return {state,calls,cues:()=>cues,perform:v=>state.api(v,()=>{cues++;}),
  change:(key,pub)=>{power=key?ready(key,pub):null;},hide:()=>{visible=false;},show:()=>{visible=true;},
  reply:value=>resolve(value),lost:()=>reject(Error('lost'))};
}
const cases=[];
async function test(name,run){try{await run();cases.push({name,pass:true});}catch(e){cases.push({name,pass:false,error:String(e)});}}
await test('Current visible exact pair confirms once',async()=>{
 const v=rig();const pending=v.perform(true);v.reply(ok);await pending;
 assert.equal(v.state.wakePasswordOn.value,true);assert.equal(v.cues(),1);assert.deepEqual(v.calls,[[true,17]]);
});
await test('Same Ready key with changed publication cannot adopt a reply',async()=>{
 const v=rig();const pending=v.perform(true);v.change('a',18);v.reply(ok);await pending;
 assert.equal(v.state.wakePasswordOn.value,false);assert.equal(v.cues(),0);assert.equal(v.state.wakePasswordUnconfirmed.value,true);
 assert.deepEqual(v.calls,[[true,17]]);
});
await test('New scope drops old confirmation, retains uncertainty, never replays',async()=>{
 const v=rig(true);const pending=v.perform(false);v.change(null);v.reply(off);await pending;v.change('b',20);
 assert.equal(v.state.wakePasswordOn.value,true);assert.equal(v.cues(),0);assert.equal(v.state.wakePasswordUnconfirmed.value,false);
 assert.deepEqual(v.calls,[[false,17]]);
 const fresh=v.perform(false);v.reply(off);await fresh;assert.equal(v.state.wakePasswordOn.value,false);assert.equal(v.state.wakePasswordUnconfirmed.value,null);
 assert.deepEqual(v.calls,[[false,17],[false,20]]);assert.equal(v.cues(),1);
});
await test('Still-current write while hidden adopts validated state silently',async()=>{
 const v=rig();const pending=v.perform(true);v.hide();v.reply(ok);await pending;v.show();
 assert.equal(v.state.wakePasswordOn.value,true);assert.equal(v.cues(),0);assert.equal(v.state.wakePasswordUnconfirmed.value,null);
});
await test('Lost or malformed receipt leaves uncertainty; known pair resolves it',async()=>{
 const v=rig();let p=v.perform(true);v.lost();await p;assert.equal(v.state.wakePasswordUnconfirmed.value,true);assert.equal(v.cues(),0);
 p=v.perform(true);v.reply(null);await p;assert.equal(v.state.wakePasswordUnconfirmed.value,true);assert.equal(v.cues(),0);
 p=v.perform(true);v.reply({...off,ok:false,win32Error:5});await p;assert.equal(v.state.wakePasswordUnconfirmed.value,null);assert.equal(v.state.wakePasswordOn.value,false);
 assert.equal(v.cues(),0);assert.equal(v.calls.length,3);
});
await test('After an ambiguous enable, the user can explicitly choose OFF without first enabling it',async()=>{
 const v=rig();let p=v.perform(true);v.lost();await p;
 p=v.perform(false);assert.deepEqual(v.calls,[[true,17],[false,17]]);v.reply(off);await p;
 assert.equal(v.state.wakePasswordOn.value,false);assert.equal(v.state.wakePasswordUnconfirmed.value,null);
});
await test('Saved indexes without activation have no success cue and allow same-value retry',async()=>{
 const v=rig();let p=v.perform(true);v.reply({...ok,reactivationError:5});await p;
 assert.equal(v.state.wakePasswordOn.value,true);assert.equal(v.cues(),0);
 assert.equal(v.state.wakePasswordApplyPending.value,true);assert.equal(v.state.wakePasswordUnconfirmed.value,null);
 v.change('b',20);assert.deepEqual(v.calls,[[true,17]]);
 p=v.perform(true);assert.deepEqual(v.calls,[[true,17],[true,20]]);v.reply(ok);await p;
 assert.equal(v.state.wakePasswordApplyPending.value,null);assert.equal(v.cues(),1);
});
await test('A retired activation reply does not install a saved-apply retry for the new generation',async()=>{
 const v=rig(true);const p=v.perform(false);v.change('b',20);v.reply({...off,reactivationError:5});await p;
 assert.equal(v.state.wakePasswordOn.value,true);assert.equal(v.state.wakePasswordApplyPending.value,null);
 assert.equal(v.state.wakePasswordUnconfirmed.value,false);assert.equal(v.cues(),0);assert.deepEqual(v.calls,[[false,17]]);
});
await test('A newer observed pair invalidates an older saved-apply retry for different indexes',async()=>{
 const v=rig();let p=v.perform(true);v.reply({...ok,reactivationError:5});await p;
 p=v.perform(false);v.reply({...off,ok:false,win32Error:5});await p;
 assert.equal(v.state.wakePasswordOn.value,false);assert.equal(v.state.wakePasswordApplyPending.value,null);
 await v.perform(false);assert.deepEqual(v.calls,[[true,17],[false,17]]);assert.equal(v.cues(),0);
});
const result={pass:cases.every(c=>c.pass),pageSha256:createHash('sha256').update(src).digest('hex'),realWindowsWrites:0,cases};
console.log(JSON.stringify(result,null,2));process.exitCode=result.pass?0:1;
