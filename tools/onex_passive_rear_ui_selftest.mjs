import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import ts from 'typescript';

const moduleUrl = new URL('../src/bridge/controllerDeviceDiagram.ts', import.meta.url);
const {outputText} = ts.transpileModule(fs.readFileSync(moduleUrl,'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true}
});
const ui = {};
new Function('exports','require',outputText)(ui,createRequire(moduleUrl));
const catalog = {supported: true, keys: ['turbo','keyboard','home','l4','r4'].map((keyId,i) =>
  ({keyId,label:keyId,backIndex:i>2?i-2:0,captureImplemented:true}))};
const frames = JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
assert.equal(frames.length,336);
let checks = 0;
for(const persona of ['xbox','steamdeck','ps5']) {
  const {controls} = ui.CONTROLLER_DIAGRAMS[persona];
  for(const [code,mask] of [['leftThumb',64],['rightThumb',128]]) {
    const control = controls.find(c=>c.code===code);
    assert.ok(control,persona+' '+code);
    for(const [time,bits,buttons] of frames) {
      const state = ui.diagramControlState(control,buttons,[],[],[],catalog);
      assert.equal(state.live, Boolean(bits & mask),[time,bits,persona,code].join(' '));
      checks++;
    }
  }
}
console.log('PASS diagramControlState L3/R3 checks='+checks);
