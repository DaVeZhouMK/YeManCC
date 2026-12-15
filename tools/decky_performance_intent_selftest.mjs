import assert from 'node:assert/strict';
import fs from 'node:fs';import vm from 'node:vm';import path from 'node:path';import {createRequire} from 'node:module';
const root = path.resolve(import.meta.dirname, '..');
const artifactRoot=process.env.YMCC_DECKY_ARTIFACT_ROOT;
let receiptPath;
if(artifactRoot!==undefined){
 assert(artifactRoot.trim(),'Performance queue artifact root must not be blank');
 receiptPath=path.resolve(artifactRoot,'validation','PERFORMANCE-INTENT-QUEUE.json');
 assert(!fs.lstatSync(receiptPath,{throwIfNoEntry:false}),'Performance queue receipt already exists');
}
const {transformSync}=createRequire(path.join(root,'package.json'))('esbuild'),module={exports:{}};
vm.runInNewContext(transformSync(fs.readFileSync(process.env.YMCC_PERFORMANCE_QUEUE_SOURCE_OVERRIDE||path.join(root,'decky-plugin/src/performanceIntentQueue.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,structuredClone});
const {PerformanceIntentQueue}=module.exports;const cases=[];const flush=()=>new Promise(r=>setImmediate(r));
function fixture({confirm=false}={}){
 let now=0,next=0,outcome=null;const timers=new Map(),sent=[];
 let view={session:'a',game:'game-a',generation:1,side:'ac',mode:'auto',scope:'global',source:'a',receipt:1,ready:true,busy:false,values:{watts:15,bias:50}};
 const queue=new PerformanceIntentQueue({confirmOnSnapshot:confirm,current:()=>view,sameSource:(a,b)=>['session','game','generation','side','mode','scope','source'].every(k=>a[k]===b[k]),allowed:(patch,v)=>v.ready&&!v.busy&&Object.entries(patch).every(([k,x])=>k==='watts'&&Number.isInteger(x)&&x>=5&&x<=30||k==='bias'&&Number.isInteger(x)&&x>=0&&x<=100),value:(k,v)=>v.values[k],send:intent=>{sent.push(structuredClone(intent));return outcome??Promise.resolve();},schedule:(action,delay)=>{const id=++next;timers.set(id,{action,due:now+delay});return id;},cancel:id=>timers.delete(id)});
 const advance=ms=>{now+=ms;for(const[id,t]of[...timers])if(t.due<=now){timers.delete(id);t.action();}};
 return{queue,timers,sent,advance,defer(){let resolve,reject;outcome=new Promise((r,j)=>{resolve=r;reject=j;});return{resolve,reject};},view:()=>view,set:v=>{view=v;},change:patch=>{view={...view,...patch};}};
}
async function check(name,fn){try{await fn();cases.push(name);}catch(error){throw new Error(name+": "+error.message,{cause:error});}}
await check('3000 slider steps collapse into one trailing write and no more than one timer',async()=>{const f=fixture();for(let n=0;n<3000;n++){f.queue.choose('watts',5+n%26,f.view());assert.equal(f.timers.size,5+n%26===15?0:1);f.advance(1);}f.advance(1998);assert.equal(f.sent.length,0);f.advance(1);await flush();assert.equal(f.sent.length,1);assert.equal(f.sent[0].patch.watts,5+2999%26);assert.equal(f.timers.size,0);});
await check('edits to two fields share one commit rather than dropping the earlier field',async()=>{const f=fixture();f.queue.choose('watts',20,f.view());f.queue.choose('bias',60,f.view());f.advance(2000);await flush();assert.deepEqual(f.sent[0].patch,{watts:20,bias:60});});
await check('returning one field to its saved value retains the other edited field',async()=>{const f=fixture();f.queue.choose('watts',20,f.view());f.queue.choose('bias',60,f.view());f.queue.choose('watts',15,f.view());f.advance(2000);await flush();assert.deepEqual(f.sent[0].patch,{bias:60});});
await check('returning all edits to saved values cancels the write and timer',async()=>{const f=fixture();f.queue.choose('watts',20,f.view());f.queue.choose('watts',15,f.view());assert.equal(f.timers.size,0);f.advance(60000);assert.equal(f.sent.length,0);});
for(const key of ['session','game','generation','side','mode','scope','source'])await check('pending edit is canceled when '+key+' changes',async()=>{const f=fixture();f.queue.choose('watts',20,f.view());f.change({[key]:key==='generation'?2:'changed'});f.queue.observe();f.advance(60000);assert.equal(f.timers.size,0);assert.equal(f.sent.length,0);});
await check('unrelated receipt updates retain the deadline and send against the fresh receipt',async()=>{const f=fixture();f.queue.choose('watts',20,f.view());f.advance(1000);f.change({receipt:2});f.queue.observe();f.advance(1000);await flush();assert.equal(f.sent[0].view.receipt,2);});
for(const patch of [{ready:false},{busy:true}])await check('unavailable or busy state cancels pending changes '+JSON.stringify(patch),async()=>{const f=fixture();f.queue.choose('watts',20,f.view());f.change(patch);f.queue.observe();f.advance(60000);assert.equal(f.sent.length,0);assert.equal(f.timers.size,0);});
await check('invalid bounds, unknown keys and nonfinite values schedule no timer',()=>{const f=fixture();for(const[k,x]of[['watts',0],['watts',Infinity],['bias',101],['__proto__',20],['unknown',1]])f.queue.choose(k,x,f.view());assert.equal(f.timers.size,0);});
await check('disposed queue leaves no timer or writes',()=>{const f=fixture();f.queue.choose('watts',20,f.view());f.queue.dispose();f.advance(60000);assert.equal(f.timers.size,0);assert.equal(f.sent.length,0);});
await check('a queued callback already dispatched before cancellation cannot write after source changes',()=>{const f=fixture();f.queue.choose('watts',20,f.view());const stale=[...f.timers.values()][0].action;f.change({side:'dc'});f.queue.observe();stale();assert.equal(f.sent.length,0);assert.equal(f.timers.size,0);});
await check('disposed queue cannot accept new writes or subscriptions',()=>{const f=fixture();f.queue.dispose();f.queue.choose('watts',20,f.view());assert.equal(f.timers.size,0);assert.equal(f.queue.snapshot(),null);});
await check('a render subscriber exception does not block the admitted send',async()=>{const f=fixture();f.queue.subscribe(()=>{throw Error('inert render failure');});f.queue.choose('watts',20,f.view());f.advance(2000);await flush();assert.equal(f.sent.length,1);assert.equal(f.timers.size,0);});

await check('displayed TDP stays at the chosen value throughout a delayed native reply',async()=>{const f=fixture(),done=f.defer();f.queue.choose('watts',25,f.view());
 const display=f.queue.snapshot();assert.deepEqual(Object.keys(display).sort(),['patch','phase']);display.patch.watts=29;
 f.advance(2000);assert.equal(f.sent.length,1);assert.equal(f.sent[0].patch.watts,25,'mutating the display copy cannot change the queued write');assert.equal(f.queue.snapshot()?.patch.watts,25);assert.equal(f.queue.snapshot()?.phase,'applying');f.change({busy:true});f.queue.observe(f.view());assert.equal(f.queue.snapshot()?.patch.watts,25);f.change({busy:false,values:{watts:25,bias:50}});done.resolve();await flush();assert.equal(f.queue.snapshot(),null);assert.equal(f.timers.size,0);});
await check('failed native reply rolls the draft back once and never replays the write',async()=>{const f=fixture(),done=f.defer(),display=[];f.queue.subscribe(()=>display.push(f.queue.snapshot()?.patch.watts??f.view().values.watts));f.queue.choose('watts',25,f.view());f.advance(2000);assert.equal(f.queue.snapshot()?.patch.watts,25);done.reject(Error('memory-only rejected write'));await flush();assert.equal(f.queue.snapshot(),null);f.advance(60000);assert.equal(f.sent.length,1);assert.deepEqual(display.filter((v,i)=>i===0||v!==display[i-1]),[25,15]);});
await check('busy reply observation keeps the draft but cannot admit another simultaneous write',async()=>{const f=fixture(),done=f.defer();f.queue.choose('watts',25,f.view());f.advance(2000);f.queue.choose('watts',26,f.view());f.advance(10000);assert.equal(f.sent.length,1);assert.equal(f.queue.snapshot()?.patch.watts,25);done.resolve();await flush();assert.equal(f.timers.size,0);});
for(const key of ['session','game','generation','side','mode','scope','source'])await check('an applying draft disappears immediately on '+key+' change and late replies cannot restore it',async()=>{const f=fixture(),done=f.defer();f.queue.choose('watts',25,f.view());f.advance(2000);f.change({[key]:key==='generation'?2:'changed'});f.queue.observe(f.view());assert.equal(f.queue.snapshot(),null);done.resolve();await flush();assert.equal(f.queue.snapshot(),null);assert.equal(f.sent.length,1);});
await check('disconnect while applying clears the displayed draft before a late response',async()=>{const f=fixture(),done=f.defer();f.queue.choose('watts',25,f.view());f.advance(2000);f.queue.observe(null);assert.equal(f.queue.snapshot(),null);done.resolve();await flush();assert.equal(f.queue.snapshot(),null);});
await check('a cancellation during the applying notification prevents dispatch',()=>{const f=fixture();f.queue.subscribe(()=>{if(f.queue.snapshot()?.phase==='applying')f.queue.cancel();});f.queue.choose('watts',25,f.view());f.advance(2000);assert.equal(f.sent.length,0);assert.equal(f.queue.snapshot(),null);});

await check('success receipt before readback keeps the chosen TDP until the fresh snapshot confirms it',async()=>{const f=fixture({confirm:true}),done=f.defer();f.queue.choose('watts',25,f.view());f.advance(2000);done.resolve();await flush();assert.equal(f.queue.snapshot()?.patch.watts,25);assert.equal(f.queue.snapshot()?.phase,'confirming');f.change({receipt:2});f.queue.observe();assert.equal(f.queue.snapshot()?.patch.watts,25);f.change({receipt:3,values:{watts:25,bias:50}});f.queue.observe();assert.equal(f.queue.snapshot(),null);assert.equal(f.timers.size,0);assert.equal(f.sent.length,1);});
await check('missing readback expires one bounded display wait without resending the setting',async()=>{const f=fixture({confirm:true}),done=f.defer();f.queue.choose('watts',25,f.view());f.advance(2000);done.resolve();await flush();assert.equal(f.queue.snapshot()?.phase,'confirming');f.advance(4999);assert.equal(f.queue.snapshot()?.patch.watts,25);f.advance(1);assert.equal(f.queue.snapshot(),null);assert.equal(f.timers.size,0);f.advance(60000);assert.equal(f.sent.length,1);});
await check('closing while awaiting a post-reply snapshot cancels the bounded wait',async()=>{const f=fixture({confirm:true}),done=f.defer();f.queue.choose('watts',25,f.view());f.advance(2000);done.resolve();await flush();assert.equal(f.timers.size,1);f.queue.cancel();assert.equal(f.queue.snapshot(),null);assert.equal(f.timers.size,0);});

for(const outcome of ['resolve','reject'])await check('a cancelled page '+outcome+' cannot clear the replacement page applying draft',async()=>{
 const f=fixture({confirm:true}),old=f.defer();f.queue.choose('watts',25,f.view());f.advance(2000);f.queue.cancel();const fresh=f.defer();f.queue.choose('watts',24,f.view());f.advance(2000);outcome==='resolve'?old.resolve():old.reject(Error('late old-page failure'));await flush();assert.equal(f.queue.snapshot()?.patch.watts,24);assert.equal(f.queue.snapshot()?.phase,'applying');fresh.resolve();await flush();f.change({values:{watts:24,bias:50}});f.queue.observe();assert.equal(f.queue.snapshot(),null);assert.equal(f.sent.length,2);assert.equal(f.timers.size,0);
});
await check('a dispatched old-page readback expiry cannot clear a replacement confirmation wait',async()=>{
 const f=fixture({confirm:true}),old=f.defer();f.queue.choose('watts',25,f.view());f.advance(2000);old.resolve();await flush();const stale=[...f.timers.values()][0].action;f.queue.cancel();const fresh=f.defer();f.queue.choose('watts',24,f.view());f.advance(2000);fresh.resolve();await flush();stale();assert.equal(f.queue.snapshot()?.patch.watts,24);assert.equal(f.queue.snapshot()?.phase,'confirming');assert.equal(f.timers.size,1);f.change({values:{watts:24,bias:50}});f.queue.observe();assert.equal(f.queue.snapshot(),null);assert.equal(f.timers.size,0);assert.equal(f.sent.length,2);
});

const report={status:'passed',cases:cases.length,results:cases,realHardwareWrites:0,virtualTimers:true};
if(receiptPath){
 fs.mkdirSync(path.dirname(receiptPath),{recursive:true});
 fs.writeFileSync(receiptPath,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({status:report.status,cases:report.cases}));
}else{
 console.log(JSON.stringify(report));
}
