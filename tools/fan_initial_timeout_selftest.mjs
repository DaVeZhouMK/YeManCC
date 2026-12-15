import { readFileSync } from 'node:fs';
import { runFanMutationScenario } from './fixtures/fan_bridge_clock_runner.mjs';

const scenario = `
import assert from 'node:assert/strict';
import { FanHostLifecycle } from './fanHost';
const timeout = { ok:true, supported:false, protocolVersion:2, hostMode:'real-hc-unavailable',
  initializationTimedOut:true, hardwareCapable:false, hardwareWritesEnabled:false, hardwareWritesObserved:false };
for (const [name,first,count] of [
  ['recover',timeout,2], ['twice',timeout,2], ['sleep',timeout,1],
  ['unsupported',{...timeout,initializationTimedOut:false},1],
  ['legacy',{...timeout,initializationTimedOut:undefined},1],
  ['fault',{...timeout,hostMode:'real-hc-fault-locked'},1],
  ['observed',{...timeout,hardwareWritesObserved:true},1],
  ['protocol',{...timeout,protocolVersion:99},1],
]) {
  let launches=0, calls=0;
  const life = new FanHostLifecycle({enabled:true, heartbeatIntervalMs:0,
    launcher:{async start(){launches++;return {pid:7,executable:'x'}},async stop(){}},
    adapter:{setSessionToken(){},async handshake(){
      calls++;
      if(name==='sleep') setTimeout(()=>life.observePowerBoundary('suspending',0),20);
      if(calls===1 || name==='twice') return first;
      return {ok:true,supported:true,fanRoute:'ProfileCurve',fanRouteWriteReady:true};
    }}
  });
  const result=await life.start().then(g=>g.allowed,()=>false);
  assert.equal(launches,1,name);
  assert.equal(calls,count,name);
  assert.equal(result,name==='recover',name);
  console.log('PASS',name);
}
for (const name of ['recover','twice','sleep','close','replace','unsupported']) {
  let calls=0, writes=0, launches=0;
  const ready={ok:true,supported:true,fanRoute:'ProfileCurve',fanRouteWriteReady:true};
  const state=()=>({state:'Ready',powerState:'On',controlAccepting:true,openCalled:true,
    openEventsCalled:true,hardwareWritesEnabled:true,lease:{leaseId:'test',generation:1}});
  const adapter={
    async handshake(){return ready}, async open(){return state()},async openEvents(){return state()},
    async getState(){return state()},async acquireControl(){return state().lease},
    async enable(){writes++;return state()},async applyPreset(){writes++;return state()},
    async suspend(){return {...state(),state:'Suspended'}},
    async restoreOem(){return {...state(),oemRestoreConfirmed:true}},
    async releaseControl(){return {...state(),lease:null}},
    async close(){return {...state(),state:'Stopped',oemRestoreConfirmed:true,hardwareWritesEnabled:false}},
    async shutdown(){}
  };
  const life=new FanHostLifecycle({enabled:true,heartbeatIntervalMs:0,adapter,
    launcher:{async start(){launches++;return {pid:7,executable:'x'}},async stop(){}}});
  await life.start();
  await life.applyPreset('balanced',[0,40,70,100].map(tempC=>({tempC,dutyPercent:tempC})));
  life.setPowerGeneration(1);
  await life.suspend();
  life.observePowerBoundary('resuming',1);
  life.observePowerBoundary('resume-ready',1);
  life.writeReady=false; // Model a resident process without a current handshake.
  writes=0;
  adapter.handshake=async()=>{
    calls++;
    if(name==='unsupported') return {...timeout,initializationTimedOut:false};
    if(calls>1 && name!=='twice') return ready;
    if(name==='sleep') setTimeout(()=>life.observePowerBoundary('suspending',1),20);
    if(name==='close') setTimeout(()=>void life.close().catch(()=>{}),20);
    if(name==='replace') setTimeout(()=>life.process={...life.process},20);
    return timeout;
  };
  const result=await life.resume().then(()=>true,()=>false);
  assert.equal(calls,['recover','twice'].includes(name)?2:1,name);
  assert.equal(writes,name==='recover'?1:0,name);
  assert.equal(launches,1,name);
  if(name==='recover')assert.equal(result,true);
  await life.close().catch(()=>{});
  console.log('PASS wake',name);
}
`;
const run=await runFanMutationScenario(readFileSync('src/bridge/fanHost.ts','utf8'),scenario,'initial-timeout.ts');
process.stdout.write(run.stdout);
process.stderr.write(run.stderr);
process.exitCode=run.status;
