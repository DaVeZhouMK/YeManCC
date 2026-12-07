import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = readFileSync(new URL('../src/bridge/yeman.ts', import.meta.url), 'utf8');
const start = source.indexOf('async function resumeTdpDaemonObservedCore(');
const end = source.indexOf('export async function setTdp(', start);
assert(start >= 0 && end > start);
const core = stripTypeScriptTypes(source.slice(start, end));
const make = new Function('ports', `
  let tdpDaemonEpoch = 1, tdpLifecycleEpoch = 1, tdpDaemonUp = true, tdpDaemonNeedsResume = true;
  let tdpDaemonResumeSubmission = null;
  const {getSharedPowerLifecycle, tdpPublication, tdpPublicationCurrent, getTdpExecutionCapability,
    readTdpLifecycle, isSharedPowerLifecycleAdmitted, tdpDaemonAlive, ensureTdpDaemon, tdpDaemon} = ports;
  const tdpErrorText = error => error.message;
  ${core}
  return {
    resume: () => resumeTdpDaemonObservedCore(true, {emit(){}, context:{}}),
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
console.log('TDP wake submissions: 3 scenarios passed');
