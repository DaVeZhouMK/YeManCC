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
function setup(visible=true,storage=new Map()){
 let listener,dispose,next=0;
 const timers=new Map(),pending=[];
 let save;const api={ref:value=>({value}),watch(target,fn){save=()=>fn(target.value)},onBeforeUnmount:f=>dispose=f,isUiVisible:()=>visible,
 onUiVisibilityChange:f=>{listener=f;f({visible});return ()=>listener=null},
 invoke:(cmd,args)=>new Promise(resolve=>pending.push({resolve,cmd,args}))};
 const context={localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},exports:{},require:()=>api,setTimeout(f,ms){assert.equal(ms,3000);timers.set(++next,f);return next},clearTimeout:i=>timers.delete(i)};
 vm.runInNewContext(code,context);
 return {pending,timers,onlyAc:vm.runInNewContext("onlyAc",context),scope:vm.runInNewContext("scope",context),save,request:context.request,show(v){visible=v;listener?.({visible})},dispose,
 async answer(result=ok){pending.shift().resolve(result);await new Promise(r=>setImmediate(r))},
 tick(){assert.equal(timers.size,1);const [id,f]=timers.entries().next().value;timers.delete(id);f()}};
}
const storage=new Map();
const pref=setup(true,storage);
assert.equal(pref.scope.value.permanent,false);
pref.scope.value.permanent=true;pref.save();pref.dispose();
const reload=setup(true,storage);
assert.equal(reload.scope.value.permanent,true);
assert.deepEqual(reload.pending.map(p=>p.cmd),['debugSession.state']);
await reload.answer({enabled:false});
void reload.request('open');await reload.answer({enabled:false,reason:'cancelled'});
assert.equal(reload.scope.value.permanent,true);
void reload.request('close');await reload.answer({enabled:false});
reload.save();reload.dispose();
const revoked=setup(true,storage);assert.equal(revoked.scope.value.permanent,false);revoked.dispose();
console.log('PASS remembered selection, no implicit open, cancellation and explicit revoke');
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

for(const [supported,explicitBoth] of [[true,false],[true,true],[false,false]]){
 const v=setup();
 const receipt={enabled:true,wake:{...wake,acOnlySupported:supported}};
 await v.answer(receipt);
 assert.equal(v.onlyAc.value,true);
 if(explicitBoth)v.onlyAc.value=false;
 void v.request('wakeEnable');
 assert.equal(v.pending.length,1);
 assert.equal(v.pending[0].cmd,'debugSession.wakeEnable');
 assert.equal(JSON.stringify(v.pending[0].args),supported&&!explicitBoth?'{"acOnly":true}':'{}');
 await v.answer({...receipt,reason:'cancelled'});
 assert.equal(v.pending.length,0);
 v.dispose();
}
console.log('PASS AC-only wake default, explicit legacy choice, older native compatibility');
