import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {observeUiPowerBuilds} from './fixtures/ui_power_build_receipt.mjs';
const root=path.resolve(import.meta.dirname,'..');
const arg=process.argv.indexOf('--out-dir'),out=arg>=0?path.resolve(process.argv[arg+1]):null;
const scopeArg=process.argv.indexOf('--scope');
if(scopeArg>=0){
 const args=process.argv.slice(2);
 assert(args.length===4&&args.filter(x=>x==='--scope').length===1&&args.filter(x=>x==='--out-dir').length===1&&out&&
  process.argv[scopeArg+1]==='monitor-notice-recovery','Expected --scope monitor-notice-recovery --out-dir <new directory>');
 const {runMonitorNoticeRecovery}=await import('./fixtures/ui_power_transport_notice.mjs');
 process.exitCode=await runMonitorNoticeRecovery(root,out);
}else{
const {build,receipt}=observeUiPowerBuilds(root);
const inside=(dir,file)=>{const rel=path.relative(dir,file);return rel!==''&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);};
const nodeToolsRoot=path.resolve(root,'../../../Testing/YMCC/Workspace/NodeTools/node_modules');
const consumedExternal=new Map();
const externalEvidencePlugin={name:'ui-power-external-compiler-evidence',setup(builder){
 builder.onLoad({filter:/.*/,namespace:'file'},args=>{
  const file=fs.realpathSync(args.path);
  if(inside(root,file))return;
  assert(inside(nodeToolsRoot,file)&&/\.(?:mjs|cjs|js)$/i.test(file),'UI_POWER_UNOWNED_COMPILER_INPUT:'+file);
  const bytes=fs.readFileSync(file);
  if(consumedExternal.has(file))assert(bytes.equals(consumedExternal.get(file)),'UI_POWER_EXTERNAL_INPUT_DRIFT');
  consumedExternal.set(file,bytes);
  return {contents:bytes,loader:'js',resolveDir:path.dirname(args.path)};
 });
}};
const compiled=(await build({stdin:{contents:"import * as life from './src/bridge/uiLifecycle';import {powerLifecycle} from './src/bridge/api';import {getSharedPowerLifecycle,onSharedPowerLifecycle} from './src/bridge/powerLifecycleState';export {life,powerLifecycle,getSharedPowerLifecycle,onSharedPowerLifecycle};",resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'browser',format:'cjs',metafile:true,plugins:[externalEvidencePlugin],define:{'process.env.NODE_ENV':'"production"'}}));
const flush=async()=>{for(let i=0;i<35;i++)await Promise.resolve();};
const ready=generation=>({known:true,phase:'ready',generation,publicationRevision:generation*10+1,inputReady:true,hardwareWritesAllowed:true});
let activeFixture=null;
async function fixture(){
 assert.equal(activeFixture,null);
 const window=new EventTarget(),document=new EventTarget();document.visibilityState='visible';const sent=[],held=[],timers=new Map();let nextTimer=0,receiver;
 const wire={state:ready(1),hold:false,deliver:data=>{assert.ok(receiver);receiver({data});},async release(){assert.ok(held.length);held.shift()();await flush();}};
 window.chrome={webview:{addEventListener(name,fn){assert.equal(name,'message');assert.equal(receiver,undefined);receiver=fn;},postMessage(message){assert.equal(message.cmd,'power.lifecycle','UI issued a control instead of a read');sent.push(structuredClone(message));const result=structuredClone(wire.state),reply=()=>wire.deliver({id:message.id,result});if(wire.hold){wire.hold=false;held.push(reply);}else reply();}}};
 const context=vm.createContext({window,document,CustomEvent,AbortController,console,queueMicrotask,structuredClone,module:{exports:{}},setTimeout:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id)});
 vm.runInContext(compiled.outputFiles[0].text,context);const {life,powerLifecycle,getSharedPowerLifecycle,onSharedPowerLifecycle}=context.module.exports;
 let legacyCalls=0;
 const reader=life.startUiPowerReconciliation(()=>{legacyCalls++;throw Error('Obsolete UI power reader must not run');});
 const event=async(name,data={})=>{wire.deliver({event:name,data});await flush();};
 const suspend=async generation=>{
  wire.state={...ready(generation),phase:'suspended',publicationRevision:generation*10,inputReady:false,hardwareWritesAllowed:false};
  await event('power.suspending',{generation});assert.equal(life.isUiVisible(),false);assert.equal(life.getUiVisibilityState().powerGeneration,generation);
 };
 const fire=async ms=>{assert.deepEqual([...timers.values()].map(t=>t.ms),[ms]);const [id,timer]=timers.entries().next().value;timers.delete(id);timer.fn();await flush();};
 const hintWithBackoff=async(name,ms)=>{const count=sent.length;await event(name);assert.equal(sent.length,count,'a hint cannot bypass the shared retry timer');await fire(ms);assert.equal(sent.length,count+1,'the armed timer starts exactly one read');};
 const cleanup=async()=>{reader.stop();while(held.length)await wire.release();await flush();assert.equal(timers.size,0,'no pending IPC timeout or shared retry survives disposal');assert.equal(legacyCalls,0);};
 const visibility=async state=>{document.visibilityState=state;document.dispatchEvent(new Event('visibilitychange'));await flush();};
 activeFixture={window,wire,life,powerLifecycle,getSharedPowerLifecycle,onSharedPowerLifecycle,reader,event,suspend,fire,hintWithBackoff,sent,held,timers,cleanup,visibility};
 await flush();return activeFixture;
}
const checks=[];
async function test(name,fn){
 const errors=[];
 try{await fn();}catch(error){errors.push(error);}
 if(activeFixture){const value=activeFixture;activeFixture=null;try{await value.cleanup();}catch(error){errors.push(error);}}
 if(errors.length===1)throw errors[0];
 if(errors.length>1)throw new AggregateError(errors,name+' failed both behavior and cleanup');
 checks.push(name);console.log('PASS '+name);
}
async function holdReady(f,generation){f.wire.state=ready(generation);f.wire.hold=true;await f.hintWithBackoff('window.shown',1000);assert.equal(f.held.length,1);assert.deepEqual([...f.timers.values()].map(t=>t.ms),[3000]);}
await test('actual api and ipc deliver native power snapshots and lifecycle events',async()=>{
 const f=await fixture();assert.equal(f.sent.length,1);assert.equal(f.life.getUiVisibilityState().powerGeneration,1);
 assert.deepEqual(await f.powerLifecycle.get(),ready(1));assert.equal(f.sent.length,2);
 await f.suspend(2);f.wire.state=ready(2);await f.hintWithBackoff('window.shown',1000);assert.equal(f.life.isUiVisible(),true);assert.equal(f.timers.size,0);
});
await test('WebView recovering retires the pending read; only its replacement can reopen the UI',async()=>{
 const f=await fixture();await f.suspend(2);await holdReady(f,2);
 const retired=f.sent.at(-1).id,count=f.sent.length;
 f.wire.hold=true;
 await f.event('webview.recovering',{reason:'fixture-renderer-recovery'});
 assert.equal(f.sent.length,count+1);assert.notEqual(f.sent.at(-1).id,retired);
 assert.equal(f.held.length,2);assert.deepEqual([...f.timers.values()].map(t=>t.ms),[3000]);
 assert.equal(f.life.isUiVisible(),false);
 await f.wire.release();assert.equal(f.life.isUiVisible(),false,'late Ready from the retired IPC must not reopen the UI');
 await f.wire.release();assert.equal(f.life.isUiVisible(),true);assert.equal(f.timers.size,0);
});
await test('untagged recovery cannot cancel or fan out after tagged WebView recovery',async()=>{
 const f=await fixture();await f.suspend(2);await holdReady(f,2);
 let delivered=0;f.window.addEventListener('ipc:webview.recovering',()=>{++delivered;});
 const count=f.sent.length;f.wire.hold=true;
 await f.event('webview.recovering',{generation:14});
 assert.equal(f.sent.length,count+1);assert.equal(f.held.length,2);assert.equal(delivered,1);
 for(const detail of [{generation:13},{generation:14},{reason:'untagged'},{generation:0}])await f.event('webview.recovering',detail);
 assert.equal(delivered,1,'obsolete recovery must not reach DOM subscribers');
 assert.equal(f.sent.length,count+1,'obsolete recovery must not replace the current read');
 await f.wire.release();assert.equal(f.life.isUiVisible(),false);
 await f.wire.release();assert.equal(f.life.isUiVisible(),true);assert.equal(f.timers.size,0);
});
await test('actual IPC timeout stays closed and next existing edge retries the read',async()=>{
 const f=await fixture();await f.suspend(2);await holdReady(f,2);await f.fire(3000);
 assert.equal(f.life.isUiVisible(),false);await f.hintWithBackoff('window.focus',2000);assert.equal(f.life.isUiVisible(),true);await f.wire.release();assert.equal(f.life.isUiVisible(),true);
});
await test('late reply through actual message dispatcher cannot release next sleep',async()=>{
 const f=await fixture();await f.suspend(2);await holdReady(f,2);await f.suspend(3);await f.wire.release();
 assert.equal(f.life.isUiVisible(),false);assert.equal(f.life.getUiVisibilityState().powerGeneration,3);f.wire.state=ready(3);await f.hintWithBackoff('window.shown',2000);assert.equal(f.life.isUiVisible(),true);assert.equal(f.life.getUiVisibilityState().powerGeneration,3);
});
await test('untagged native resumed cannot fabricate Ready or native input admission',async()=>{
 const f=await fixture();await f.suspend(2);await f.hintWithBackoff('power.resumed',1000);assert.equal(f.life.isUiVisible(),false);
 const displayOnly={...ready(2),inputReady:false,hardwareWritesAllowed:false};f.wire.state=displayOnly;
 await f.hintWithBackoff('power.resumed',2000);assert.equal(f.life.isUiVisible(),true,'confirmed system Ready can display the UI');
 assert.equal(f.getSharedPowerLifecycle().inputReady,false);assert.equal(f.getSharedPowerLifecycle().hardwareWritesAllowed,false);
 f.wire.state=ready(2);await f.hintWithBackoff('power.resumed',5000);assert.equal(f.getSharedPowerLifecycle().inputReady,true);assert.equal(f.getSharedPowerLifecycle().hardwareWritesAllowed,true);
});
await test('root disposal invalidates held IPC result and prevents subsequent native reads',async()=>{
 const f=await fixture();await f.suspend(2);await holdReady(f,2);f.reader.stop();await f.wire.release();assert.equal(f.life.isUiVisible(),false);
 const count=f.sent.length;await f.event('window.shown');await f.event('window.focus');assert.equal(f.sent.length,count);assert.equal(f.timers.size,0);
});
await test('document-only visibility return repairs a missed suspend behind cached Ready',async()=>{
 const f=await fixture();await f.visibility('hidden');assert.equal(f.sent.length,1);
 f.wire.state={...ready(2),phase:'suspended',inputReady:false,hardwareWritesAllowed:false};
 await f.visibility('visible');
 assert.equal(f.sent.length,2,'the visible edge must recheck stale cached Ready');
 assert.equal(f.life.isUiVisible(),false);assert.equal(f.getSharedPowerLifecycle().hardwareWritesAllowed,false);
 f.wire.state=ready(2);await f.hintWithBackoff('window.shown',1000);assert.equal(f.life.isUiVisible(),true);
 await f.visibility('hidden');await f.event('power.lifecycleChanged',ready(3));
 const settled=f.sent.length;await f.visibility('visible');await f.visibility('visible');
 assert.equal(f.sent.length,settled+1,'one visible-edge read covers later missed cycles; duplicate visible events do not add reads');
 assert.equal(f.life.getUiVisibilityState().powerGeneration,3);
});
await test('replacing a hidden presentation owner cannot settle the visible read from cached Ready',async()=>{
 const f=await fixture();const keep=f.onSharedPowerLifecycle(()=>{});let replacement;
 try{
  await f.visibility('hidden');
  // Replacement initially reads while hidden; that old in-flight reply must
  // not discharge the separate requirement to reconcile on reappearance.
  f.wire.hold=true;
  replacement=f.life.startUiPowerReconciliation();await flush();
  assert.equal(f.held.length,1);
  f.wire.state={...ready(2),phase:'suspended',inputReady:false,hardwareWritesAllowed:false};
  await f.visibility('visible');await f.wire.release();
  assert.equal(f.life.isUiVisible(),false,'cached Ready must not suppress the visible edge read');
  assert.equal(f.life.getUiVisibilityState().powerGeneration,2);
 }finally{replacement?.stop();keep();}
});
await test('reentrant presentation replacement owns the only remaining power subscription',async()=>{
 const f=await fixture();const keep=f.onSharedPowerLifecycle(()=>{});let winner,outer;
 f.reader.stop();
 const unlisten=f.life.onUiVisibilityChange((state,source)=>{
  if(source==='power'&&!state.visible&&!winner)winner=f.life.startUiPowerReconciliation();
 });
 try{
  const denied={...ready(2),phase:'suspended',inputReady:false,hardwareWritesAllowed:false};
  f.wire.state=denied;await f.event('power.lifecycleChanged',denied);
  assert.equal(f.life.isUiVisible(),true);
  outer=f.life.startUiPowerReconciliation();await flush();
  assert.ok(winner);
  winner.stop();keep();
  const count=f.sent.length;
  await f.event('window.shown');
  assert.equal(f.sent.length,count,'stopping the replacement must release the last power reader');
  assert.equal(f.timers.size,0);
 }finally{unlisten();winner?.stop();outer?.stop();keep();}
});
const shaBytes=bytes=>createHash('sha256').update(bytes).digest('hex');
const hashes={},externalCompilerInputs=[];let externalEvidenceDir;
for(const entry of Object.keys(compiled.metafile.inputs).filter(file=>file!=='<stdin>')){
 const resolved=fs.realpathSync(path.resolve(root,entry));
 if(inside(root,resolved)){hashes[path.relative(root,resolved)]=shaBytes(fs.readFileSync(resolved));continue;}
 const bytes=consumedExternal.get(resolved);
 assert(bytes,'UI_POWER_EXTERNAL_COMPILER_READ_MISSING:'+resolved);
 const sha256=shaBytes(bytes);
 const pin={path:resolved,sha256,bytes:bytes.length};
 if(out){
  if(!externalEvidenceDir){fs.mkdirSync(out,{recursive:true});externalEvidenceDir=path.join(out,'compiler-input-evidence');fs.mkdirSync(externalEvidenceDir);}
  const snapshot=path.join(externalEvidenceDir,`${sha256}.bin`);
  if(!Object.hasOwn(hashes,snapshot))fs.writeFileSync(snapshot,bytes,{flag:'wx'});
  hashes[snapshot]=sha256;pin.snapshot=snapshot;
 }
 externalCompilerInputs.push(pin);
}
assert.equal(externalCompilerInputs.length,consumedExternal.size,'UI_POWER_EXTERNAL_GRAPH_MISMATCH');
for(const pin of externalCompilerInputs)assert.equal(shaBytes(fs.readFileSync(pin.path)),pin.sha256,'UI_POWER_EXTERNAL_INPUT_DRIFT');
const result={pass:true,scope:'Production uiLifecycle + api + ipc, inert WebView message boundary only; no installed application or hardware',cases:checks.length,checks,sourceHashes:hashes,externalCompilerInputs,observedBuilds:receipt()};
if(out){fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'ui-power-transport.json'),JSON.stringify(result,null,2),{flag:'wx'});}console.log(JSON.stringify(result));
}
