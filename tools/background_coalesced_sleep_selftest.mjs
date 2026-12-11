import fs from 'node:fs';
import assert from 'node:assert/strict';
import {transformSync} from 'esbuild';
import {appPowerResumeSource} from './fixtures/power_resume_app_source.mjs';
const read=p=>fs.readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const app=process.argv[2]?fs.readFileSync(process.argv[2],'utf8'):read('src/App.vue');
const power=read('src/bridge/powerLifecycleState.ts');
const readyBody=power.slice(power.indexOf('export function isUiPowerReady'),power.indexOf('// Public admission')).replace('export ','');
const {source,bindings}=appPowerResumeSource(app);
function make(text){return new Function('ports',transformSync(text,{loader:'ts'}).code);}
const videoReady=make(readyBody+'\nreturn isUiPowerReady;')();
assert.equal(typeof videoReady,'function');
const build=make(`
const isSharedPowerLifecycleAdmitted=(state:any)=>videoReady(state)&&state.hardwareWritesAllowed===true;
const videoReady=ports.videoReady;
const createPowerResumeQueue=()=>({invalidate(){},async run(){}});
${source}`);
const ready={phase:'ready',generation:4,suspendSerial:11,publicationRevision:20,known:true,hardwareWritesAllowed:false};
function fixture(backgroundSource='fixed'){
  const calls=[],timers=[];
  let live=ready;
  const app=build({videoReady,backgroundSource,backgroundApply:source=>calls.push('apply:'+source),sharedSnapshot:()=>live,video:action=>calls.push(action),timer:(id,ms,run)=>{if(ms===250)timers.push({id,run});}});
  const observe=state=>{live=state;app.observe(state);};
  return {observe,advance:state=>{live=state;},calls,timers,flush:app.flushTimers,app};
}
const cases=[];
function row(name,expected,actual){cases.push({name,expected,actual,ok:JSON.stringify(expected)===JSON.stringify(actual)});}
{
 const f=fixture();f.observe(ready);f.observe({...ready,suspendSerial:12});f.observe({...ready,suspendSerial:12,publicationRevision:21});
 row('same generation coalesced physical sleep releases once and arms one timer',[['suspend'],1],[f.calls.slice(),f.timers.length]);
 f.flush();row('new ready resumes only after old media is released',['suspend','resume'],f.calls);
}
{
 const f=fixture();f.observe(ready);f.observe({...ready,generation:5,suspendSerial:12});f.observe({...ready,generation:6,suspendSerial:13});
 row('coalesced successive generations each revoke the previous carrier',[['suspend','suspend'],2],[f.calls.slice(),f.timers.length]);
 f.timers[0]?.run();row('removed timer callback cannot touch the next generation',['suspend','suspend'],f.calls.slice());
 f.flush();row('only the replacement timer resumes',['suspend','suspend','resume'],f.calls);
}
{
 const f=fixture();f.observe(ready);f.observe({...ready,generation:5,suspendSerial:12});
 f.advance({...ready,generation:6,suspendSerial:13});f.flush();
 row('undelivered newer physical scope blocks old resume callback',['suspend'],f.calls);
}
{
 const f=fixture();f.observe(ready);f.observe({...ready,phase:'suspended',suspendSerial:12});f.observe({...ready,suspendSerial:12});f.flush();
 row('ordinary observed sleep still releases once and resumes once',['suspend','resume'],f.calls);
}
{
 const f=fixture();f.observe(ready);f.observe({...ready,scopeReadbackPending:true});f.observe({...ready,publicationRevision:21});f.flush();
 row('scoped readback denial and confirmation retain original behavior',['suspend','resume'],f.calls);
}
{
 const f=fixture();f.observe(ready);f.observe({...ready,hardwareWritesAllowed:true,publicationRevision:21,admissionRevision:8,observedNotificationSequence:10});f.flush();
 row('hardware-only and diagnostic changes do not restart presentation',[[],0],[f.calls,f.timers.length]);
}
{
 const f=fixture('dynamic');const initial={...ready,hardwareWritesAllowed:true,observedNotificationSequence:10};
 f.observe(initial);f.observe({...initial,suspendSerial:12,observedNotificationSequence:13});
 row('combined dynamic and physical retirement only unloads the original once',['suspend','apply:fixed'],f.calls.slice());
}
if (app.includes('let dynamicBackgroundFollowup:')) {
 const f=fixture();const initial={...ready,hardwareWritesAllowed:true,observedNotificationSequence:10,admissionRevision:0};
 const refreshes=()=>f.app.calls.filter(x=>x[0]==='background-refresh').length;
 f.observe(initial);f.app.holdBackgroundFollowup();f.observe({...initial,publicationRevision:21});
 row('metadata-only publication does not replace the follow-up',0,refreshes());
 f.observe({...initial,publicationRevision:22,admissionRevision:1});
 row('coalesced Ready queues a fresh read instead of replaying the old follow-up',1,refreshes());
 f.observe({...initial,publicationRevision:23,admissionRevision:1});
 row('repeated Ready does not replay the retired follow-up',1,refreshes());
}
const ok=cases.every(row=>row.ok);console.log(JSON.stringify({ok,checks:cases.length,cases,bindings},null,2));process.exitCode=ok?0:1;
