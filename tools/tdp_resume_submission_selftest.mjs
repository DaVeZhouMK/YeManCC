import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = readFileSync(new URL('../src/bridge/yeman.ts', import.meta.url), 'utf8');
const start = source.indexOf('export async function resumeTdpDaemonAfterWake(');
const end = source.indexOf('export async function setTdp(', start);
assert(start >= 0 && end > start);
const core = stripTypeScriptTypes(source.slice(start, end).replace('export async function','async function'));
const make = new Function('ports', `
  let tdpDaemonEpoch = 1, tdpLifecycleEpoch = 1, tdpDaemonUp = true, tdpDaemonNeedsResume = true;
  let tdpResumePending = null, tdpDaemonResumeSubmission = null;
  const tdpRuntimeStore = {get:()=>({mode:'ac'})};
  const beginTdpObservation = () => ({emit(){}, state:{}, context:{}});
  const {getSharedPowerLifecycle, tdpPublication, tdpPublicationCurrent, getTdpExecutionCapability,
    readTdpLifecycle, isSharedPowerLifecycleAdmitted, tdpDaemonAlive, ensureTdpDaemon, tdpDaemon} = ports;
  const tdpErrorText = error => error.message;
  ${core}
  return {
    resume: () => resumeTdpDaemonObservedCore(true, {emit(){}, context:{}}),
    resumeShared: () => resumeTdpDaemonAfterWake(true),
    readmit: () => ++tdpLifecycleEpoch,
    newDaemonSession: () => ++tdpDaemonEpoch,
  };
`);

for (const kind of ['timeout', 'negative-receipt', 'explicit-before-dispatch']) {
  let state = {generation:5, suspendSerial:7, sequence:9, revision:11};
  let receipt = null, resumes = 0, pings = 0;
  const power = s => ({scope:[s.generation,s.suspendSerial,s.sequence], publication:s.revision});
  const ok = () => ({ok:true,rc:0,result:{reinitialized:true,resumeGeneration:state.generation,resumeSuspendSerial:state.suspendSerial}});
  const fixture = make({
    getSharedPowerLifecycle:()=>state, readTdpLifecycle:async()=>state, tdpPublication:power,
    tdpPublicationCurrent: p => p.publication === state.revision,
    getTdpExecutionCapability:async()=>({selected:false}), isSharedPowerLifecycleAdmitted:()=>true,
    tdpDaemonAlive:async()=>true, ensureTdpDaemon:async()=>assert.fail('cannot restart a submitted resume'),
    tdpDaemon:{async request(op){
      if(op==='ping'){++pings;return receipt;}
      assert.equal(op,'resume');
      if(++resumes>1)return ok();
      if(kind==='explicit-before-dispatch')throw Error('TDP daemon request retired before dispatch (submitted=false)');
      if(kind==='timeout')throw Error('transport timed out');
      return {ok:false,rc:6,result:{reinitialized:false}};
    }},
  });
  assert.equal(await fixture.resume(),false);
  state = {...state,sequence:10,revision:12}; fixture.readmit();
  if(kind==='explicit-before-dispatch'){
    assert.equal(await fixture.resume(),true);
    assert.equal(resumes,2);
  } else {
    assert.equal(await fixture.resume(),false,'a retry must query, not resubmit');
    assert.equal(resumes,1);
    assert.equal(pings,2);
    receipt=ok();
    assert.equal(await fixture.resume(),true,'late completion can still be recovered');
    assert.equal(resumes,1);
    state={...state,suspendSerial:8,revision:13}; fixture.readmit();
    assert.equal(await fixture.resume(),true);
    assert.equal(resumes,2,'next suspend permits its own resume');
  }
  fixture.newDaemonSession();
  assert.equal(await fixture.resume(),true);
  assert.equal(resumes,3,'replacement session permits its own resume');
}
for (const hold of ['liveness', 'submitted-resume']) {
  let state = {generation:5, suspendSerial:7, sequence:9, revision:11};
  let liveness = 0, resumes = 0, receiptReads = 0, oldSettled = false;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const receipt = {ok:true,rc:0,result:{reinitialized:true,resumeGeneration:5,resumeSuspendSerial:7}};
  const fixture = make({
    getSharedPowerLifecycle:()=>state, readTdpLifecycle:async()=>state,
    tdpPublication:s=>({scope:[s.generation,s.suspendSerial,s.sequence],publication:s.revision}),
    tdpPublicationCurrent:p=>p.publication===state.revision,
    getTdpExecutionCapability:async()=>({selected:false}), isSharedPowerLifecycleAdmitted:()=>true,
    async tdpDaemonAlive(){ if (++liveness === 1 && hold === 'liveness') await pending; return true; },
    ensureTdpDaemon:async()=>assert.fail('the existing helper remains alive'),
    tdpDaemon:{async request(op,args){
      if(op==='ping'){ ++receiptReads; return receipt; }
      assert.equal(op,'resume'); ++resumes;
      assert.equal(args.powerPublicationRevision, hold==='liveness'?12:11);
      if(hold==='submitted-resume') await pending;
      return receipt;
    }},
  });
  const drain = () => new Promise(setImmediate);
  const old = fixture.resumeShared().then(result=>{oldSettled=true;return result});
  try {
    await drain();
    assert.equal(liveness,1);
    assert.equal(resumes,hold==='liveness'?0:1);
    state={...state,revision:12};
    let nextResult;
    const next=fixture.resumeShared().then(result=>{nextResult=result;return result});
    await drain();
    assert.equal(nextResult,true,'new publication must complete independently of the old wait');
    assert.equal(oldSettled,false);
    assert.equal(resumes,1,'one resume request per actual suspend');
    assert.equal(receiptReads,hold==='liveness'?0:1);
    release();
    assert.equal(await old,false);
    assert.equal(await next,true);
  } finally { release(); }
}
console.log('TDP wake submissions: 5 scenarios passed');

// Execute the real save queue and dispatch prelude. Reaching begin() marks
// entry to the hardware lane, whose platform operations remain out of scope.
const segment=(from,to)=>{const a=source.indexOf(from), b=source.indexOf(to,a+1);assert(a>=0&&b>a);return source.slice(a,b);};
const queueCore=stripTypeScriptTypes(segment('async function mutateControlConfig(', 'export async function readTdp(').replaceAll('export ',''));
const writePrelude=stripTypeScriptTypes(segment('async function setTdpObservedCore(', '  const receipt = tdpRuntimeStore.begin(mode, w);')+'  ports.begin(); return true;\n}');
const makeWrite = new Function('ports', `
  let controlConfigWrite=Promise.resolve(),tdpDaemonEpoch=1,tdpLifecycleEpoch=1,tdpDaemonStop=null;
  const TDP_MIN=2,TDP_MAX=200;
  const {getSharedPowerLifecycle,tdpPublication,tdpPublicationCurrent,saveSettingsSection}=ports;
  const getSettingsGeneration=()=>1,clampTdp=w=>w,assertTdpCommandWatts=()=>{};
  const getTdpExecutionCapability=async()=>({ready:true});
  const resolveTdpTarget=w=>({intentW:w,effectiveW:w});
  class TdpRequestSupersededError extends Error {}
  ${queueCore}
  ${writePrelude}
  return w => setTdpObservedCore('ac',w,{apply:true},{context:{},emit(){},emitLifecycle(){}});
`);
for (const when of ['queue','ack']) {
  let publication=11, beginCount=0;
  const requests=[];
  const write=makeWrite({
    getSharedPowerLifecycle:()=>publication,tdpPublication:n=>({scope:[5,7,9],publication:n}),
    tdpPublicationCurrent:p=>p.publication===publication,
    begin(){++beginCount;},
    async saveSettingsSection(section,patch,generation,_opts,check,wire){
      assert.equal(section,'tdp');assert.equal(generation,1);
      const hold=when==='queue'&&patch.tdpMax===40 || when==='ack';
      requests.push({watts:patch.tdpMax,wire});
      if (hold) await new Promise(resolve=>{requests.at(-1).release=resolve;});
      if (when==='queue'&&check) check();
    },
  });
  const old=write(40);
  await new Promise(setImmediate);
  assert.equal(requests.length,1);
  const queued=when==='queue'?write(45):null;
  await new Promise(setImmediate);
  ++publication;
  requests[0].release();
  assert.equal(await old,false,'retired save must not enter the hardware lane');
  if(queued) assert.equal(await queued,false);
  assert.deepEqual(requests.map(row=>[row.watts,row.wire]),[[40,{powerScope:[5,7,9],powerPublicationRevision:11}]]);
  assert.equal(beginCount,0);
}
{
  const calls=[];
  const write=makeWrite({
    getSharedPowerLifecycle:()=>11,tdpPublication:n=>({scope:[5,7,9],publication:n}),
    tdpPublicationCurrent:p=>p.publication===11,
    begin(){calls.push('hardware');},
    async saveSettingsSection(section,patch,generation,_opts,check,wire){
      check();
      assert.deepEqual([section,patch,generation,wire],['tdp',{tdpMax:45},1,
        {powerScope:[5,7,9],powerPublicationRevision:11}]);
      calls.push('preferences');
    },
  });
  assert.equal(await write(45),true);
  assert.deepEqual(calls,['preferences','hardware']);
}
console.log('TDP save and wake admission: 3 scenarios passed');
