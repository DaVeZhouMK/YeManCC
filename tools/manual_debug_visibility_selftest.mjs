import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {compileScript,parse} from 'vue/compiler-sfc';
import vm from 'node:vm';
const filename='src/components/ManualDebugSettings.vue';
const {descriptor,errors}=parse(readFileSync(filename,'utf8'),{filename});
assert.deepEqual(errors,[]);
compileScript(descriptor,{id:'debug',inlineTemplate:true});
const code=ts.transpileModule(descriptor.scriptSetup.content,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const wake={enabled:false,armed:false,restorePending:false};
const ok={enabled:true,wake};
function setup(visible=true){
 let listener,dispose,next=0;
 const timers=new Map(),pending=[];
 const api={ref:value=>({value}),watch(){},onBeforeUnmount:f=>dispose=f,isUiVisible:()=>visible,
 onUiVisibilityChange:f=>{listener=f;f({visible});return ()=>listener=null},
 invoke:cmd=>new Promise(resolve=>pending.push({resolve,cmd}))};
 const context={exports:{},require:()=>api,setTimeout(f,ms){assert.equal(ms,3000);timers.set(++next,f);return next},clearTimeout:i=>timers.delete(i)};
 vm.runInNewContext(code,context);
 return {pending,timers,request:context.request,show(v){visible=v;listener?.({visible})},dispose,
 async answer(result=ok){pending.shift().resolve(result);await new Promise(r=>setImmediate(r))},
 tick(){assert.equal(timers.size,1);const [id,f]=timers.entries().next().value;timers.delete(id);f()}};
}
const a=setup();
await a.answer();a.tick();a.show(false);await a.answer();assert.equal(a.timers.size,0);
a.show(true);a.show(true);assert.equal(a.pending.length,1);await a.answer();
a.show(false);assert.equal(a.timers.size,0);a.show(true);a.dispose();await a.answer();assert.equal(a.timers.size,0);
for(const w of [undefined,{...wake,armed:true},{...wake,restorePending:true},{...wake,enabled:true},{}]){
 const b=setup(false);await b.answer({enabled:true,wake:w});b.tick();assert.equal(b.pending[0].cmd,'debugSession.state');b.dispose();
}
const c=setup(false);await c.answer();assert.equal(c.timers.size,0);c.show(true);await c.answer();
void c.request('close');c.show(false);c.show(true);assert.equal(c.pending.length,1);await c.answer({enabled:false});assert.equal(c.timers.size,0);
const d=setup();await d.answer();d.show(false);d.dispose();d.show(true);assert.equal(d.pending.length,0);
console.log('PASS SFC, visible, hidden, pending, wake, restore, unknown, close, disposal');
