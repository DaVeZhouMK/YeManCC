import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import ts from 'typescript';
import * as vue from 'vue';

const source = 'src/bridge/settingsSnapshot.ts';
const root = fileURLToPath(new URL('../', import.meta.url));
const [ref, mode] = process.argv.slice(2);
assert(ref && (!mode || mode === '--bench'), 'Pass the baseline commit, optionally followed by --bench');
function compile(text) {
  const {outputText} = ts.transpileModule(text, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}});
  const exports = {};
  new Function('require','exports',outputText)(name => {assert.equal(name,'vue'); return vue;},exports);
  return exports.snapshotSettingsData;
}
const old = compile(execFileSync('git',['show',`${ref}:${source}`],{cwd:root,encoding:'utf8'}));
const next = compile(readFileSync(new URL(`../${source}`,import.meta.url),'utf8'));
const contract = JSON.parse(readFileSync(new URL('../PowerControl/settings-baseline.json',import.meta.url),'utf8'));
const defaults = JSON.parse(readFileSync(new URL(`../PowerControl/${contract.defaultsFile}`,import.meta.url),'utf8'));
const sparse = new Array(8);
sparse[3] = undefined;
const shared = vue.reactive({ value:1 });
const circular = Object.create(null);
circular.self = circular;
circular.shared = shared;
const specialKeys = JSON.parse('{"__proto__":{"safe":true},"constructor":1,"hasOwnProperty":2}');
const specialArray = Object.assign(sparse,{extra:shared});
const crossRealm = vm.runInNewContext('({nested:{keep:true}, list:[1,,3]})');
const cases = [defaults, ...Object.values(defaults), vue.reactive(defaults), {first:shared,second:shared}, circular,
  specialKeys,specialArray,crossRealm,new Map([['one',new Date(1234)]]),new Uint8Array([0,1,255]),undefined,null];
for (const value of cases) assert.deepStrictEqual(next(value),old(value));
const copies = next({first:shared,second:shared,circular,specialKeys,specialArray});
assert.equal(copies.first,copies.second);
assert.equal(copies.circular,copies.circular.self);
assert.equal(copies.first,copies.circular.shared);
assert.equal(copies.first,copies.specialArray.extra);
assert.equal(copies.specialArray.length,8);
assert(!Object.hasOwn(copies.specialArray,2) && Object.hasOwn(copies.specialArray,3));
assert.equal(Object.getPrototypeOf(copies.specialKeys),Object.prototype);
assert.equal(Object.prototype.safe,undefined);
assert.deepEqual(copies.specialKeys.__proto__,{safe:true});
copies.first.value = 2;
assert.equal(shared.value,1);
for (const value of [() => 1, {problem:Symbol('not-cloneable')}]) {
  assert.throws(() => old(value),{name:'DataCloneError'});
  assert.throws(() => next(value),{name:'DataCloneError'});
}
console.log(`PASS ${cases.length} baseline comparisons plus identity and rejection checks`);

if (mode === '--bench') {
  const count = 3000;
  function timed(fn) {
    const before = process.cpuUsage();
    for (let i=0;i<count;i++) fn(defaults);
    const {user,system} = process.cpuUsage(before);
    return user+system;
  }
  timed(old); timed(next);
  const pairs = Array.from({length:11},(_,i) => {
    if (i%2) {const candidate=timed(next); return {baseline:timed(old),candidate};}
    const baseline=timed(old); return {baseline,candidate:timed(next)};
  });
  const ratios = pairs.map(x=>x.candidate/x.baseline).sort((a,b)=>a-b);
  console.log(JSON.stringify({scope:'Node process CPU, frozen default document snapshot only',operationsPerArm:count,pairs,
    medianRatio:ratios[5],candidateWins:ratios.filter(x=>x<1).length}));
}
