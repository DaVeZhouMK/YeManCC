import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
const slots={
 vue:`export function watch(){return ()=>{}}`,
 '@/bridge/uiSettings':`const s=globalThis.__radialConfig;export const getUiSetting=()=>s.cache;export const uiSettingsLoaded=()=>true;export const setUiSettings=p=>s.write(p.radialTestingEnabled);export const setUiScopedSwitch=(_k,v,p)=>s.write(v,p);export const refreshUiScopedSwitch=(_k,p,signal)=>s.read(p,signal);`,
 '@/bridge/powerLifecycleState':`const s=globalThis.__radialConfig;export const captureSharedPowerPublicationPermit=()=>s.capture();export const onSharedPowerLifecycle=fn=>s.subscribe(fn);`,
 '@/bridge/ipc':`export const isNativeRuntime=true;export const invoke=(cmd,args)=>globalThis.__radialConfig.invoke(cmd,args);`,
 './host':`export const startRadialHost=()=>({stop(){}});`,
 './availability':`export const RADIAL_USER_AVAILABLE=true;`,
 './testingState':`export const radialTestingEnabled={value:false};`,
};
const bundled=await build({stdin:{contents:`export * from './src/radial/testing';export * from './src/radial/testingState';`,resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'cjs',plugins:[{name:'memory-ports',setup(b){
 b.onResolve({filter:/.*/},a=>{let p=a.path;if(p.endsWith('/testingState'))p='./testingState';if(Object.hasOwn(slots,p))return {path:p,namespace:'memory'};});
 b.onLoad({filter:/.*/,namespace:'memory'},a=>({contents:slots[a.path]}));
}}]});
const defer=()=>{let resolve;const task=new Promise(r=>resolve=r);return {resolve,task};};
const flush=async()=>{for(let i=0;i<50;i++)await Promise.resolve();};
function fixture(initial=false){
 const listeners=new Set();let ready=true,rev=3,seq=1;
 const s={cache:initial,disk:initial,writes:[],reads:[],requests:[], ipcHook:null,writeHook:null,readHook:null,
  capture(){const r=rev,q=seq;return ready?{operationKey:`7:2:${q}:0`,wire:{powerScope:[7,2,q],powerPublicationRevision:r},current:()=>ready&&r===rev}:null;},
  signal(allow,next=true){ready=allow;rev++;if(next)seq++;for(const l of [...listeners])l();},
  subscribe(fn){listeners.add(fn);fn();return ()=>listeners.delete(fn);},
  async write(value,p){s.writes.push({value,p});s.disk=value;await s.writeHook?.();if(p&&!p.current())throw Error('fixture retired after commit');s.cache=value;return value;},
  async read(p,signal){
   assert.ok(p.current());s.reads.push(p.wire);
   const value=s.disk;
   const read=s.readHook?.(signal);
   if(signal&&read){
    signal.throwIfAborted();
    let rejectRead;
    const onAbort=()=>rejectRead(signal.reason);
    const retired=new Promise((_,reject)=>{rejectRead=reject});
    signal.addEventListener('abort',onAbort,{once:true});
    try{await Promise.race([read,retired]);}finally{signal.removeEventListener('abort',onAbort);}
   }else await read;
   assert.ok(p.current());
   return s.cache=value;
  },
  async invoke(cmd,args){assert.equal(cmd,'radial.testing.configure');s.requests.push(structuredClone(args));await s.ipcHook?.(args);return {ok:true,enabled:args.enabled};},
 };
 const window=new EventTarget();globalThis.window=window;globalThis.__radialConfig=s;
 const m={exports:{}};new Function('require','module','exports',bundled.outputFiles[0].text)(createRequire(import.meta.url),m,m.exports);
 return {s,api:m.exports,listeners};
}
{
 const {s,api}=fixture();s.signal(false);
 await api.setRadialTestingPreference(true).catch(()=>{});
 assert.equal(s.writes.length,0,'denied settings gesture must not save ON');
 assert.equal(s.requests.length,0,'denied settings gesture must not arm Native');
 assert.equal(api.radialTestingEnabled.value,false);
 console.log('PASS denied gesture: no settings or runtime work');
}
{
 const {s,api}=fixture();const owner=api.startRadialTestingHost({currentRoute:{value:{path:'/settings'}}});await flush();
 try{
  const finish=defer();s.writeHook=()=>finish.task;
  const action=api.setRadialTestingPreference(true);const result=action.catch(()=>false);await flush();
  s.signal(false);finish.resolve();await result;await flush();
  assert.equal(s.writes.length,1);assert.equal(s.cache,false);assert.equal(s.disk,true);
  assert.equal(s.requests.filter(a=>a.enabled).length,0);assert.equal(s.reads.length,0);
  s.signal(true);await flush();assert.equal(s.reads.length,1);assert.equal(s.writes.length,1);
  const ons=s.requests.filter(a=>a.enabled);assert.equal(ons.length,1);assert.deepEqual(ons[0],{enabled:true,...s.capture().wire});
  assert.equal(api.radialTestingEnabled.value,true);
  console.log('PASS committed retired write: new Ready reads persisted ON without replay');
 }finally{owner.stop();await flush();}
}
{
 const {s,api,listeners}=fixture(true);const first=defer();let count=0;
 s.ipcHook=a=>a.enabled&&++count===1?first.task:undefined;
 const owner=api.startRadialTestingHost({currentRoute:{value:{path:'/settings'}}});await flush();
 assert.equal(s.requests.filter(a=>a.enabled).length,1);
 s.signal(false);s.signal(true);await flush();
 assert.equal(api.radialTestingEnabled.value,false,'pending ON must not start the host');
 assert.equal(s.requests.filter(a=>a.enabled).length,1,'new Ready waits for the submitted Native configure');
 first.resolve();await flush();assert.equal(api.radialTestingEnabled.value,true);
 assert.equal(s.requests.filter(a=>a.enabled).length,2);
 s.signal(true,false);await flush();assert.equal(s.requests.filter(a=>a.enabled).length,2,'metadata does not rearm healthy session');
 owner.stop();await flush();assert.equal(listeners.size,0);assert.deepEqual(s.requests.at(-1),{enabled:false});
 console.log('PASS late enable receipt; new Ready retries once; cleanup remains available');
}
{
 const {s,api}=fixture(true);
 const owner=api.startRadialTestingHost({currentRoute:{value:{path:'/settings'}}});await flush();
 try{
  assert.equal(api.radialTestingEnabled.value,true);
  const hold=defer();s.writeHook=()=>hold.task;
  const off=api.setRadialTestingPreference(false).catch(()=>false);await flush();
  s.signal(false);hold.resolve();await off;await flush();
  assert.deepEqual(s.requests.map(a=>a.enabled),[true]);
  s.signal(true);await flush();
  assert.deepEqual(s.requests.map(a=>a.enabled),[true,false]);
  assert.deepEqual(s.requests.at(-1),{enabled:false,...s.capture().wire});
  assert.equal(api.radialTestingEnabled.value,false);assert.equal(s.writes.length,1);assert.equal(s.reads.length,1);
  console.log('PASS committed retired OFF: wake reconciles once without re-enabling');
 }finally{owner.stop();await flush();}
}
{
 const {s,api,listeners}=fixture(true);
 const hold=defer();s.ipcHook=a=>a.enabled?hold.task:undefined;
 const owner=api.startRadialTestingHost({currentRoute:{value:{path:'/settings'}}});await flush();
 owner.stop();s.signal(false);s.signal(true);hold.resolve();await flush();
 assert.equal(api.radialTestingEnabled.value,false);assert.equal(listeners.size,0);
 assert.equal(s.requests.length,2);assert.deepEqual(s.requests.at(-1),{enabled:false});
 console.log('PASS owner close retires late enable and keeps teardown ordered');
}

{
 const {s,api}=fixture();
 const owner=api.startRadialTestingHost({currentRoute:{value:{path:'/settings'}}});await flush();
 const saved=defer(),read=defer();
 try{
  s.writeHook=()=>saved.task;
  const action=api.setRadialTestingPreference(true).catch(()=>false);await flush();
  s.signal(false);saved.resolve();await action;
  let oldSignal;
  s.readHook=signal=>{if(s.reads.length===1){oldSignal=signal;return read.task;}};
  s.signal(true);await flush();
  assert.equal(s.reads.length,1);
  s.signal(true,false);await flush();
  assert.equal(s.reads.length,2,'new Ready must read before the old preference reply');
  assert.equal(oldSignal.aborted,true);
  assert.equal(s.requests.filter(a=>a.enabled).length,1);
  assert.equal(api.radialTestingEnabled.value,true);
  read.resolve();await flush();
  assert.equal(s.writes.length,1);
  assert.deepEqual(s.requests.at(-1),{enabled:true,...s.capture().wire});
  console.log('PASS replacement Ready retires the old preference read');
 }finally{read.resolve();owner.stop();await flush();}
}
