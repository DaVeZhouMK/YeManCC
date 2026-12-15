import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { runFanMutationScenario } from './fixtures/fan_bridge_clock_runner.mjs';

const replies = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const pending = process.argv[3] === '--pending';
const recovered = pending && process.argv[4] ? JSON.parse(readFileSync(process.argv[4],'utf8'))[1] : null;
const readback = recovered ? JSON.parse(readFileSync(join(dirname(process.argv[4]), 'recovered-state.json'), 'utf8')) : null;
const scenario = `
import assert from 'node:assert/strict';
import { http } from './api';
import { HttpFanApiAdapter } from './fanApi';
import { FanHostLifecycle } from './fanHost';
const replies = ${JSON.stringify(replies)};
const recovered = ${JSON.stringify(recovered)};
assert.equal(replies.length, 2);
const adapter = new HttpFanApiAdapter('http://127.0.0.1:1','fixture');
let launches = 0;
const calls = [];
const observed = [];
http.request = async (url, options) => {
  calls.push({url, method:options.method, timeout:options.timeoutMs, at:performance.now()});
  return {...replies[calls.length-1], headers:{}, bodyComplete:true};
};
const handshake = adapter.handshake.bind(adapter);
adapter.handshake = async () => {
  const result = await handshake();
  observed.push(result);
  return result;
};
const life = new FanHostLifecycle({enabled:true, heartbeatIntervalMs:0, adapter,
  launcher:{async start(){launches++;return {pid:7,executable:'fixture'}},async stop(){}}});
const pending = ${pending};
const result = await life.start().catch(error => {
  if (!pending) throw error;
  assert.equal(error.errorCode,'FAN_INITIALIZATION_TIMEOUT');
  assert.equal(error.requestPath,'/api/handshake');
  return null;
});
assert.equal(launches,1);
assert.equal(calls.length,2);
for (const call of calls) {
  assert.equal(call.url,'http://127.0.0.1:1/api/handshake');
  assert.equal(call.method,'POST');
  assert.equal(call.timeout,16000);
}
assert.equal(observed[0].initializationTimedOut,true);
assert.equal(observed[0].supported,false);
assert.equal(observed[1].supported,!pending);
if (pending) assert.equal(observed[1].initializationTimedOut,true);
if (pending) {
  assert.equal(result,null);
  assert.equal(life.state,'stopped');
} else {
  assert.equal(result.allowed,true);
  assert.equal(result.writeReady,false);
}
assert.equal(life.controlReady,false);
assert.equal(life.currentLease,null);
assert(calls[1].at-calls[0].at>=950);
console.log('PASS timeout replay', JSON.stringify({pending,launches,calls,state:life.state,writeReady:life.controlReady}));
if (recovered) {
  replies.push(recovered);
  const next = await life.start();
  assert.equal(next.allowed,true);
  assert.equal(launches,2);
  assert.equal(calls.length,3);
  assert.equal(life.state,'awaiting-control');
  assert.equal(life.controlReady,false);
  assert.equal(life.currentLease,null);
  console.log('PASS explicit restart after timeout');

  let stops=0, adoptions=0;
  calls.length=0;
  const resident = new FanHostLifecycle({enabled:true,heartbeatIntervalMs:0,adapter,
    launcher:{async start(){adoptions++;return {pid:8,adopted:true,executable:'fixture'}},async stop(){stops++}}});
  await assert.rejects(resident.start(),{errorCode:'FAN_INITIALIZATION_TIMEOUT'});
  assert.equal(calls.length,2);
  assert.equal(adoptions,1);
  assert.equal(stops,0);
  assert.equal(resident.controlReady,false);
  assert.equal(resident.currentLease,null);
  assert.equal(resident.phase,'failed');
  assert.equal(resident.startStage,null);
  console.log('PASS resident timeout settles without stopping owner');
  replies.push(${JSON.stringify(readback)});
  const getState = adapter.getState.bind(adapter);
  let parsedState;
  adapter.getState = async (...args) => parsedState = await getState(...args);
  const again=await resident.start();
  assert.equal(again.allowed,true);
  assert.equal(adoptions,2);
  assert.equal(stops,0);
  assert.equal(calls.length,4);
  assert.equal(calls[2].url,'http://127.0.0.1:1/api/handshake');
  assert.equal(calls[3].url,'http://127.0.0.1:1/api/state');
  assert.equal(parsedState?.state,'Stopped');
  assert.equal(parsedState.powerState,'Unknown');
  assert.equal(parsedState.openCalled,false);
  assert.equal(parsedState.openEventsCalled,false);
  assert.equal(resident.state,'awaiting-control');
  assert.equal(resident.controlReady,false);
  assert.equal(resident.currentLease,null);
  console.log('PASS explicit resident readmission',resident.state);
}
`;
const run = await runFanMutationScenario(readFileSync('src/bridge/fanHost.ts','utf8'),scenario,'timeout-replay.ts');
process.stdout.write(run.stdout);
process.stderr.write(run.stderr);
process.exitCode=run.status;
