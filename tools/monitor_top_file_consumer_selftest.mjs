// Real TopMonitor JSON -> legacy file transport -> production HUD model.
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {importMonitorBundle,withMonitorModelOutput,monitorMemoryTemp} from './fixtures/hwinfo_fixture_output.mjs';
import {archiveEnvironment,archivePowerShell} from './fixtures/fixture_failure_budget.mjs';

const root=process.cwd();
// Let the producer release its independent storage lock before the consumer starts.
const lines=execFileSync(archivePowerShell,['-NoProfile','-NonInteractive','-File',
  'tools/monitor_top_temperature_selftest.ps1','-EmitPackets'],{
  env:archiveEnvironment(monitorMemoryTemp()),encoding:'utf8',windowsHide:true,timeout:30000,
}).split(/\r?\n/);
await withMonitorModelOutput(undefined,'top-file',async ()=>{

const {build}=createRequire(path.join(root,'package.json'))('esbuild');
const sources=['monitorData','monitorHudModel','monitorHudFreshness','monitorTopProjection','monitorSnapshotSignals','desktopHudProtocol','monitorHudProtocol'];
const mocks={
  './ipc':'export const isNativeRuntime=false;export const invoke=()=>{throw Error("Unexpected IPC")};export const on=()=>()=>{};',
  './api':'export const fs={};export const windowApi={};',
  './monitorAppliedTdp':'export const advanceMonitorTdpDisplay=()=>{};export const subscribeMonitorTdpState=()=>()=>{};'
};
const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:sources.map(n=>'export * from '+JSON.stringify('./src/bridge/'+n+'.ts')+';').join('\n')},bundle:true,platform:'node',format:'esm',write:false,alias:{'@':path.join(root,'src')},plugins:[{name:'no-io',setup(b){
  b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);
  b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'ts'}));
}}]});
const m=await importMonitorBundle(bundle,'top-file');

const noIO=()=>{throw Error('Unexpected timer')};
let count=0;
for(const line of lines.filter(value=>value.startsWith('PACKET '))){
  const [,stamp,raw]=line.match(/^PACKET (\d+) (.+)$/);
  const at=Number(stamp), packet=JSON.parse(raw);
  const hub=m.createMonitorDataHub({
    now:()=>at,invoke:async()=>{throw Error('unknown:monitor.snapshot')},
    readTextFile:async file=>file.endsWith('topmon.json')?raw:null,setTimer:noIO,clearTimer(){}
  });
  const view=await hub.read();
  assert.equal(hub.transport(),'files');
  assert(view?.top);
  const model=now=>m.hudFromUniformSnapshot(view,now,null,false);
  const live=model(at);
  assert.equal(live.values.cpuTemp,packet.hwDown?undefined:65);
  assert.equal(live.values.cpuPower,packet.hwDown?undefined:34);
  assert.equal(live.values.cpuUsage,packet.cpuUsageValid?packet.cpuUsage:null);
  if(!packet.hwDown){
    const end=packet.ts+packet.hwLifetimeMs;
    assert.equal(live.freshUntil.hardware,end);
    assert.equal(model(end-1).values.cpuTemp,65);
    assert.equal(model(end).values.cpuTemp,undefined);
    assert.equal(model(end).values.cpuPower,undefined);
  }
  assert.equal(model(at+6000).values.cpuUsage,null);
  count++;
}
assert.equal(count,11);
console.log('PASS',count,'TopMonitor packets through file transport and HUD');
});
