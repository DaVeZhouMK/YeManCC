import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import ts from 'typescript';
import { parse } from 'vue/compiler-sfc';

const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');
const component = parse(read('src/components/GameRecognitionControl.vue')).descriptor.scriptSetup.content;
const power = read('src/bridge/powerLifecycleState.ts');
function functions(text, names) {
  const ast = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true);
  return names.map(name => {
    const node = ast.statements.find(n => ts.isFunctionDeclaration(n) && n.name?.text === name);
    assert(node, name);
    return node.getText(ast).replace(/^export /, '');
  }).join('\n');
}
const source = transformSync(`
  ${functions(power, ['isSharedPowerLifecycleAdmitted', 'sharedPowerWriteScope', 'sharedPowerOperationKey'])}
  ${functions(component, ['summonEventPower', 'beginSummonIdentification', 'onSummonRegistrationResult', 'cancelSummonIdentification', 'onSummonPowerChanged'])}
  globalThis.owner = {beginSummonIdentification,onSummonRegistrationResult,onSummonPowerChanged};
`, { loader: 'ts' }).code;
const ready = (generation = 1, suspendSerial = 4, observedNotificationSequence = 9, publicationRevision = 1, admissionRevision = 1) =>
  ({phase:'ready',hardwareWritesAllowed:true,generation,suspendSerial,observedNotificationSequence,publicationRevision,admissionRevision});
const event = (generation, scope = [1, 4, 9], extra = {}) =>
  ({valid:true,pid:21,processCreated:'12345',summonGeneration:generation,powerScope:scope,...extra});
function fixture() {
  let state = ready(), timerId = 0;
  const calls = [], timers = new Map(), applied = [];
  const box = {
    summonIdentifyTimer:null,summonIdentifySequence:0,activeSummonPid:0,activeSummonGeneration:0,lastSummonGeneration:0,
    activeSummonPower:undefined,activeSummonCreated:undefined,blockedSummonPid:0,refreshAfterIdentification:false,
    summonCandidate:{value:null},gameIdentifying:{value:false},gameRuleMenu:{value:null},statusMsg:{value:''},errMsg:{value:''},
    getSharedPowerLifecycle:()=>state,syncGame:value=>applied.push(value),
    setTimeout(fn, delay) { assert.equal(delay, 2000); timers.set(++timerId, fn); return timerId; },
    clearTimeout:id=>timers.delete(id),
    refreshSummonedGameStatus(pid, owner) {
      assert(owner.current());
      return new Promise((resolve,reject)=>calls.push({pid,owner,resolve,reject}));
    },
  };
  vm.runInNewContext(source, box);
  return {box,calls,applied,timers,start:box.owner.beginSummonIdentification,receipt:box.owner.onSummonRegistrationResult,
    change(value) { state=value;box.owner.onSummonPowerChanged(); },
    runTimer() { assert.equal(timers.size,1); const [id,fn]=timers.entries().next().value;timers.delete(id);return fn(); }};
}
const cases = [];
async function check(name, test) { await test(fixture()); cases.push(name); }

await check('late, absent and malformed Native scope cannot start a timer', f=>{
  f.change(ready(2,5,10));
  f.start(event(1)); f.start(event(2, undefined, {powerScope:undefined})); f.start(event(3,[2,5,'10']));
  assert.equal(f.timers.size,0);
});
await check('Ready-to-Ready replacement cancels delayed dispatch and old receipt', f=>{
  f.start(event(1)); const oldTimer=[...f.timers.values()][0];
  f.receipt(event(1)); assert(f.box.summonCandidate.value);
  f.change(ready(2,5,10));
  f.receipt(event(1)); oldTimer();
  assert.equal(f.timers.size,0); assert.equal(f.calls.length,0); assert.equal(f.box.summonCandidate.value,null);
});
await check('in-flight recognition cannot apply after same-generation notification advances', async f=>{
  f.start(event(1)); const pending=f.runTimer();
  f.change(ready(1,4,10)); f.calls[0].resolve({pid:21,processCreated:'12345'}); await pending;
  assert.equal(f.calls[0].owner.current(),false); assert.equal(f.applied.length,0);
});
await check('publication-only update preserves current recognition and original identity', async f=>{
  f.start(event(1)); f.change(ready(1,4,9,2)); const pending=f.runTimer();
  const {pid,owner,resolve}=f.calls[0]; assert.equal(pid,21); assert.equal(owner.generation,1); assert.equal(owner.processCreated,'12345');
  resolve({pid,processCreated:owner.processCreated}); await pending;
  assert.equal(f.applied.length,1);
});
await check('new summon of same PID retires older work and rejects mismatched receipts', async f=>{
  f.start(event(1)); const pending=f.runTimer(); f.start(event(2,[1,4,9],{processCreated:'12346'}));
  f.start(event(1)); f.receipt(event(1)); f.receipt(event(2));
  assert.equal(f.box.summonCandidate.value,null); assert.equal(f.box.activeSummonGeneration,2);
  f.calls[0].resolve({pid:21,processCreated:'12345'}); await pending;
  assert.equal(f.applied.length,0);
  f.receipt(event(2,[1,4,9],{processCreated:'12346'})); assert.equal(f.box.summonCandidate.value.processCreated,'12346');
});
await check('current light-no-game cancels previous work and never starts recognition', f=>{
  f.start(event(1)); f.start(event(2,[1,4,9],{isolationMode:'light-no-game'}));
  assert.equal(f.timers.size,0); assert.equal(f.calls.length,0); assert.equal(f.box.gameIdentifying.value,false);
});
await check('same-scope local admission revocation cancels timer; no replay on Ready', f=>{
  f.start(event(1)); f.change(ready(1,4,9,2,2));
  assert.equal(f.timers.size,0); assert.equal(f.calls.length,0);
});
await check('failed recognition does not apply a cached target', async f=>{
  f.start(event(1)); const pending=f.runTimer(); f.calls[0].reject(new Error('retired')); await pending;
  assert.equal(f.applied.length,0); assert.equal(f.box.gameIdentifying.value,false);
});
console.log(JSON.stringify({status:'PASS',cases},null,2));
