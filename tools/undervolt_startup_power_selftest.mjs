import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import {build} from 'esbuild';

const bundle=await build({stdin:{contents:`import * as uv from './src/bridge/undervoltRuntime';globalThis.uv=uv;`,resolveDir:path.resolve(import.meta.dirname,'..')},bundle:true,write:false,format:'iife',plugins:[{name:'isolated-startup-ports',setup(b){
 const ports={
  vue:'export const shallowReactive=x=>x,readonly=x=>x,computed=f=>({get value(){return f()}}),inject=()=>null,onActivated=()=>{},onDeactivated=()=>{},onMounted=()=>{},ref=x=>({value:x}),watch=()=>()=>{};',
  ipc:'export const invoke=(...a)=>host.invoke(...a),on=(...a)=>host.on(...a);',
  cpuctl:'export const probeUndervolt=()=>host.probe(),setUndervolt=(...a)=>host.write(...a);',
 };
 b.onResolve({filter:/^vue$|^\.\/(ipc|cpuctl)$/},a=>({path:a.path.split('/').at(-1),namespace:'ports'}));
 b.onLoad({filter:/.*/,namespace:'ports'},a=>({contents:ports[a.path]}));
}}]});
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const ready={phase:'ready',known:true,generation:4,suspendSerial:7,observedNotificationSequence:11,publicationRevision:19,hardwareWritesAllowed:true,notificationPending:false};
const newer={...ready,suspendSerial:8,observedNotificationSequence:13,publicationRevision:21};
const identity={vendor:'amd',family:'fixture'};
const capability={supported:true,available:true,offset:{min:-60,max:0,step:1},vendor:'amd',unit:'co_step',scope:{kind:'amd_all_core',planes:[]},identity};
const preference={enabled:true,value:-4,vendor:'amd',unit:'co_step',identity};
function fixture(options={}){
 const listeners=new Map(),projectionEntered=deferred(),probeEntered=deferred(),writeEntered=deferred();
 const h={fact:ready,writes:[],projectionEntered,probeEntered,writeEntered,
  on(name,fn){listeners.set(name,fn);return()=>listeners.delete(name);},
  publish(fact){this.fact=fact;listeners.get('power.lifecycleChanged')?.(structuredClone(fact));},
  async invoke(cmd){
   if(cmd==='power.lifecycle'){projectionEntered.resolve();await options.power?.promise;return structuredClone(this.fact);}
   assert.equal(cmd,'cpu.undervolt.state');
   return {ok:true,pending:!!options.pending,remaining:options.pending?22:0,stage:options.pending?'pending':'idle',token:1,excluded:false,saved:preference,candidate:preference};
  },
  async probe(){probeEntered.resolve();await options.probe?.promise;return capability;},
  async write(value,probe,scope){this.writes.push({value,scope:Array.from(scope)});writeEntered.resolve();await options.reply?.promise;return {receipt:{fixture:true},accepted:true,applicationState:'unknown'};},
 };
 const context={host:h,AbortController,setTimeout,clearTimeout,queueMicrotask,console};context.window=context;
 vm.runInNewContext(bundle.outputFiles[0].text,context);h.uv=context.uv;
 h.start=context.uv.startUndervoltRuntime();return h;
}
async function run(name,options,test){const h=fixture(options);try{await test(h);console.log('PASS '+name);}finally{h.uv.stopUndervoltRuntime();}}
await run('saved startup uses the original Ready scope',{},async h=>{
 await h.start;assert.deepEqual(h.writes,[{value:-4,scope:[4,7,11]}]);assert.equal(h.uv.undervoltState.enabled,true);
});
const power=deferred();
await run('no startup hardware write before the first projection',{power},async h=>{
 await h.projectionEntered.promise;await flush();assert.deepEqual(h.writes,[]);
 power.resolve();await h.start;assert.deepEqual(h.writes,[{value:-4,scope:[4,7,11]}]);
});
const probe=deferred();
await run('new Ready during probe cannot renew startup intent',{probe},async h=>{
 await h.probeEntered.promise;h.publish(newer);probe.resolve();await h.start;await flush();assert.deepEqual(h.writes,[]);
});
const reply=deferred();
await run('late hardware receipt cannot publish old startup success',{reply},async h=>{
 await h.writeEntered.promise;h.publish(newer);reply.resolve();await h.start;await flush();
 assert.deepEqual(h.writes,[{value:-4,scope:[4,7,11]}]);assert.equal(h.uv.undervoltState.receipt,null);assert.equal(h.uv.undervoltState.enabled,false);
});
await run('existing pending trial rejoins without replay',{pending:true},async h=>{
 await h.start;assert.equal(h.uv.undervoltState.pending,true);assert.deepEqual(h.writes,[]);
});
