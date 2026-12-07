import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../src/components/SteamMonitorSettings.vue', import.meta.url), 'utf8');
const body = source.slice(source.indexOf('const props='), source.indexOf('</script>'));
const script = ts.transpile(body + '\nglobalThis.view={change,values,available};');
const flush = () => new Promise(resolve => setImmediate(resolve));
const ready = (generation) => ({generation});
const state = (position) => ({ok:true,available:true,position,detail:1,scale:1,saturation:1,opacity:1});
const calls = [];
let power = ready(1), mount, activate, deactivate, unmount, powerNotice, steamNotice;
const request = (op, patch) => new Promise(resolve => calls.push({op,patch,resolve}));
const context = vm.createContext({ref:value=>({value}),reactive:value=>value,defineProps:()=>({}),withDefaults:value=>value,
  onMounted:fn=>{mount=fn;},onActivated:fn=>{activate=fn;},onDeactivated:fn=>{deactivate=fn;},onUnmounted:fn=>{unmount=fn;},
  getSharedPowerLifecycle:()=>power,sharedPowerOperationKey:value=>value?.generation.toString(),
  onSharedPowerLifecycle:fn=>{powerNotice=fn;return ()=>{powerNotice=undefined;};},
  on:(_name,fn)=>{steamNotice=fn;return ()=>{steamNotice=undefined;};},
  steamSettings:{get:()=>request('get'),set:patch=>request('set',patch)},steamMonitorMessage:()=>''});
vm.runInContext(script,context);
const {change,values,available} = context.view;
mount();activate();
assert.deepEqual(calls.map(c=>c.op),['get']);
calls[0].resolve(state(1));await flush();
const oldWrite=change({position:4});
await change({detail:3});
power=null;powerNotice();
assert.equal(available.value,false);
power=ready(2);powerNotice();
steamNotice({monitor:state(5)});
assert.deepEqual(calls.map(c=>c.op),['get','set']);
calls[1].resolve(state(4));await oldWrite;
assert.equal(available.value,false,'old receipt cannot re-enable controls');
assert.deepEqual(calls.map(c=>c.op),['get','set','get'],'only authoritative readback follows Ready');
calls[2].resolve(state(1));await flush();
assert.equal(values.position,1);assert.equal(values.detail,1);
const leavingWrite=change({position:2});
await change({detail:4});
deactivate();activate();
calls[3].resolve(state(2));await leavingWrite;
assert.deepEqual(calls.map(c=>c.op),['get','set','get','set','get']);
unmount();calls[4].resolve(state(5));await flush();
assert.equal(available.value,false);assert.equal(powerNotice,undefined);assert.equal(steamNotice,undefined);
console.log('Steam monitor UI power: suspend and view retirement passed');
