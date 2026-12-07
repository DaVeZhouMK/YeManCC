import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {transformSync} from 'esbuild';import path from 'node:path';import{createHash}from'node:crypto';

const selected=process.argv.includes('--journal-config'),arg=name=>{const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1]},out=selected?arg('--out'):process.argv[2],caseFilter=arg('--case-filter'),sourceOverride=arg('--source');
if(selected&&(!out||!path.isAbsolute(out)))throw Error('journal-config requires an explicit owned output file');if(sourceOverride&&(!selected||!path.resolve(sourceOverride).startsWith(path.dirname(path.resolve(out))+path.sep)))throw Error('Private source must be inside the owned output directory');
const sourcePath=sourceOverride||'src/bridge/steamAppearanceDraft.ts',pin=p=>({path:path.resolve(p),sha256:createHash('sha256').update(fs.readFileSync(p)).digest('hex')}),inputPaths=[sourcePath,'tools/steam_appearance_draft_selftest.mjs','node_modules/esbuild/lib/main.js',process.env.ESBUILD_BINARY_PATH||'node_modules/@esbuild/win32-x64/esbuild.exe'],inputs=inputPaths.map(pin),started=performance.now();

const names=['Art Hero','Centered Game Text','Darken Unfocused Games','Mini Carousel','NEX-85 Keyboard','Round','YMCC Game Details'];const module={exports:{}};
const code=transformSync(fs.readFileSync(sourcePath,'utf8'),{loader:'ts',format:'cjs'}).code;
vm.runInNewContext(code,{module,exports:module.exports,require:()=>({STEAM_APPEARANCE_THEMES:names.map(name=>({name})),steamAppearance:{}}),Date,setTimeout,clearTimeout,Error,Number,Object,JSON,Infinity});
const {createAppearanceDraft}=module.exports;const cases=[],failures=[],skipped=[];async function flush(){for(let i=0;i<25;i++)await Promise.resolve()};async function check(name,fn){if(caseFilter&&!name.includes(caseFilter)){skipped.push(name);return;}try{await fn();cases.push(name)}catch(error){if(!selected)throw error;failures.push({name,error:error.stack||String(error)})}};
function fixture(storage=new Map()){
 let now=0,id=0,revision=1;const timers=new Map(),calls={read:0,apply:[],refresh:0,reset:0,active:0,maxActive:0};let applyRelease=null,fail=false,savedUnconfirmed=false,hold=false;
 let actual={targetId:'a'.repeat(16),revision:'1'.padStart(64,'0'),linked:true,backendReady:true,backendProcessCount:2,steamRunning:true,configuredMatchesBackend:true,note:'',packAvailable:true,packPrepared:false,packOwned:false,themes:names.map(name=>({name,installed:true,configured:true,backendEnabled:true,parameterCount:3,error:''}))};
 const deps={read:async()=>{calls.read++;return structuredClone(actual)},apply:async(s,states)=>{calls.active++;calls.maxActive=Math.max(calls.maxActive,calls.active);calls.apply.push({...states});if(hold)await new Promise(r=>applyRelease=r);calls.active--;if(fail)throw Error('fixture failure');for(const [name,value]of Object.entries(states)){actual.themes.find(r=>r.name===name).configured=value;actual.themes.find(r=>r.name===name).backendEnabled=value};actual.revision=(++revision).toString(16).padStart(64,'0');return {ok:!savedUnconfirmed,saved:true,snapshot:structuredClone(actual),message:savedUnconfirmed?'saved; backend unconfirmed':'saved'}},refresh:async()=>{calls.refresh++;return {ok:true,snapshot:structuredClone(actual),message:'refreshed'}},reset:async()=>{calls.reset++;for(const row of actual.themes)row.configured=true;return{ok:true,snapshot:structuredClone(actual),message:'reset'}},now:()=>now,later:(fn,ms)=>{const n=++id;timers.set(n,{fn,due:now+ms});return n},cancel:n=>timers.delete(n),storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)}};
 deps.submitDraft=async(id,intent,mode,onCurrent)=>{
  const current=await deps.read();onCurrent(current);
  if(!id||current.targetId?.toLowerCase()!==id)throw Error(mode==='preferences'?'主题目录已变化，未补写旧全局偏好':'加载器主题目录已改变，未跨目录提交旧选择');
  const patch=Object.fromEntries(Object.entries(intent).filter(([name,value])=>current.themes.find(row=>row.name===name)?.configured!==value));
  if(mode==='selection'&&Object.keys(patch).length)return deps.apply(current,patch);
  return deps.rememberPreferences?deps.rememberPreferences(current,intent):{ok:true,saved:true,snapshot:current};
 };
 const q=createAppearanceDraft(deps);
 return{q,deps,calls,timers,storage,get actual(){return actual},setTarget(id){actual.targetId=id},setFail(v){fail=v},setHold(v){hold=v},setSavedUnconfirmed(v){savedUnconfirmed=v},release(){const r=applyRelease;applyRelease=null;r?.()},async advance(ms){now+=ms;for(let i=0;i<40;i++){const next=[...timers].find(([,t])=>t.due<=now);if(!next)break;timers.delete(next[0]);next[1].fn();await flush()}await flush()},async init(){await q.read();await flush()}};
}
if(!selected){
for(const [scenario,expected] of [['pre-dispatch',1],['late click',2],['partial',2],['legacy',2],['unconfirmed',2],['new directory',2],['new Steam session',2],['new switch intent',2]]){
 await check('Repeated manual Refresh: '+scenario,async()=>{
  const f=fixture();Object.assign(f.actual,{steamPid:42,steamBirth:'100',packPrepared:true});await f.init();
  let dispatch,finish;const dispatched=new Promise(r=>dispatch=r),result=new Promise(r=>finish=r);
  const receipt=()=>({ok:true,saved:true,renderConfirmed:true,renderContextsComplete:true,snapshot:structuredClone(f.actual)});
  f.deps.refresh=async onDispatch=>{if(++f.calls.refresh===1){await dispatched;onDispatch?.();return result;}onDispatch?.();return receipt();};
  const receipts=[];
  const first=f.q.flush(true,()=>receipts.push('initial'));
  if(scenario==='late click'){dispatch();await flush();}
  for(let i=0;i<10;i++)void f.q.flush(true,()=>receipts.push(i));
  if(scenario==='new switch intent'){f.q.set({Round:false});void f.q.flush();}
  if(scenario==='new directory')f.setTarget('b'.repeat(16));
  if(scenario==='new Steam session')f.actual.steamBirth='101';
  dispatch();await flush();
  const reply=receipt();
  if(scenario==='partial')reply.renderContextsComplete=false;
  if(scenario==='legacy')delete reply.renderContextsComplete;
  if(scenario==='unconfirmed')Object.assign(reply,{ok:false,renderConfirmed:false});
  finish(reply);await first;await f.advance(60000);
  assert.equal(f.calls.refresh,expected);assert.equal(f.calls.apply.length,scenario==='new switch intent'?1:0);assert.equal(f.timers.size,0);
  assert.deepEqual(receipts,['new directory','new Steam session','new switch intent'].includes(scenario)?[]:[9]);
  if(scenario==='pre-dispatch'){await f.q.flush();assert.equal(f.calls.refresh,2,'A new click after completion must still reapply');}
 });
}
const f=fixture();await f.init();
await check('view initialization only reads and never replays startup/apply',()=>{assert.equal(f.calls.apply.length,0);assert.equal(f.calls.refresh,0);assert.equal(f.timers.size,0)});
f.q.set({'Round':false});await check('one click changes the draft immediately without waiting or locking',()=>{assert.equal(f.q.getState().changes.Round,false);assert.equal(f.q.getState().locked,false);assert.equal(f.calls.apply.length,0)});
await f.advance(1500);f.q.set({'Mini Carousel':false});await f.advance(1500);await check('a later click resets the complete three-second debounce',()=>assert.equal(f.calls.apply.length,0));await f.advance(1500);
await check('rapid different switches are submitted in one final batch',()=>{assert.equal(f.calls.apply.length,1);assert.deepEqual(f.calls.apply[0],{'Mini Carousel':false,'Round':false});assert.equal(f.q.getState().pendingCount,0)});
f.q.set({'Round':true});f.q.set({'Round':false});await f.advance(3000);await check('toggle back before deadline produces no redundant write',()=>assert.equal(f.calls.apply.length,1));
f.q.set({'Round':true});await f.q.flush();await flush();await check('explicit apply flushes immediately then refreshes once',()=>{assert.equal(f.calls.apply.length,2);assert.equal(f.calls.refresh,1);assert.equal(f.q.getState().pendingCount,0)});
f.setHold(true);f.q.set({'Round':false});await f.advance(3000);f.q.set({'Round':true,'Art Hero':false});await check('clicks remain responsive while the old batch is in flight',()=>{assert.equal(f.q.getState().changes.Round,true);assert.equal(f.q.getState().changes['Art Hero'],false);assert.equal(f.q.getState().locked,false)});await f.advance(3000);await check('one writer only even after next deadline expires',()=>{assert.equal(f.calls.maxActive,1);assert.equal(f.calls.apply.length,3)});f.setHold(false);f.release();await flush();await f.advance(0);
await check('old completion never erases newer intent for the same switch',()=>{assert.equal(f.actual.themes.find(t=>t.name==='Round').configured,true);assert.equal(f.actual.themes.find(t=>t.name==='Art Hero').configured,false);assert.equal(f.calls.maxActive,1);assert.equal(f.q.getState().pendingCount,0)});
f.setFail(true);f.q.set({'Round':false});await f.advance(3000);const failures=f.calls.apply.length;await f.advance(60000);await check('unsaved failure retains selection without an automatic retry loop',()=>{assert.equal(f.q.getState().phase,'error');assert.equal(f.q.getState().changes.Round,false);assert.equal(f.calls.apply.length,failures);assert.equal(f.q.getState().locked,false)});f.setFail(false);await f.q.flush();await flush();await check('manual retry saves retained choices',()=>assert.equal(f.q.getState().pendingCount,0));
f.setSavedUnconfirmed(true);f.q.set({'Round':true});await f.advance(3000);await check('saved-but-unconfirmed result is not reported as successful live application',()=>{assert.equal(f.q.getState().phase,'saved-unconfirmed');assert.equal(f.q.getState().pendingCount,0)});f.setSavedUnconfirmed(false);
f.q.set({'Round':false});const stop=f.q.subscribe(()=>{});stop();await f.advance(3000);await check('closing/unmounting the editor does not lose the final queued click',()=>assert.equal(f.actual.themes.find(t=>t.name==='Round').configured,false));
f.q.set({'Round':true});const calls=f.calls.apply.length;await f.q.reset('preset');await f.advance(3000);await check('explicit reset cancels unsent draft and does not reapply it later',()=>{assert.equal(f.calls.reset,1);assert.equal(f.calls.apply.length,calls);assert.equal(f.q.getState().pendingCount,0)});
const g=fixture();await g.init();g.q.set({'Round':false});const newer=fixture(g.storage);await newer.init();await newer.advance(30000);
await check('YMCC restart restores pending display but never replays timers or operations',()=>{assert.equal(newer.q.getState().phase,'restored');assert.equal(newer.q.getState().changes.Round,false);assert.equal(newer.calls.apply.length,0);assert.equal(newer.calls.refresh,0);assert.equal(newer.timers.size,0)});await newer.q.flush();await flush();await check('restored journal requires a new explicit apply',()=>assert.equal(newer.actual.themes.find(t=>t.name==='Round').configured,false));
const h=fixture();await h.init();h.q.set({'Round':false});h.setTarget('b'.repeat(16));await h.advance(3000);await check('a different backend target never receives the old pending selection',()=>{assert.equal(h.calls.apply.length,0);assert.equal(h.q.getState().phase,'error');assert(h.storage.has('YMCC.steamAppearanceDraft.v1:'+'a'.repeat(16)))});h.q.set({'Mini Carousel':false});await h.advance(3000);await check('new explicit selections work after a directory change without a locked UI',()=>assert.equal(h.actual.themes.find(t=>t.name==='Mini Carousel').configured,false));
const x=fixture();await x.init();x.q.set({'Round':false});x.actual.themes.find(t=>t.name==='Mini Carousel').configured=false;await x.advance(3000);await check('fresh baseline preserves external changes to untouched switches',()=>{assert.deepEqual(x.calls.apply[0],{Round:false});assert.equal(x.actual.themes.find(t=>t.name==='Mini Carousel').configured,false)});
await check('all local timers exhaust after work and no idle polling remains',()=>{assert.equal(x.timers.size,0);assert.equal(f.timers.size,0)});
const absent=fixture();await absent.init();const normalApply=absent.deps.apply;absent.deps.apply=async(...args)=>{const result=await normalApply(...args);delete result.snapshot;return result};absent.q.set({Round:false});await absent.advance(3000);await absent.advance(60000);
await check('missing acknowledgement snapshot preserves draft and stops automatic retries',()=>{assert.equal(absent.q.getState().phase,'error');assert.equal(absent.q.getState().changes.Round,false);assert.equal(absent.calls.apply.length,1);assert.equal(absent.timers.size,0)});absent.deps.apply=normalApply;await absent.q.flush(false);await check('manual verification can clear a saved draft without another write',()=>{assert.equal(absent.q.getState().pendingCount,0);assert.equal(absent.calls.apply.length,1)});
const mismatch=fixture();await mismatch.init();mismatch.deps.apply=async()=>({ok:true,saved:true,snapshot:structuredClone(mismatch.actual)});mismatch.q.set({Round:false});await mismatch.advance(3000);await mismatch.advance(60000);
await check('acknowledgement with wrong flags retains intent and exhausts finite timers',()=>{assert.equal(mismatch.q.getState().phase,'error');assert.equal(mismatch.q.getState().changes.Round,false);assert.equal(mismatch.timers.size,0)});
await check('ordinary global preference failure stays visible after the theme owner saved without replay',async()=>{
 const f=fixture();await f.init();const apply=f.deps.apply;
 f.deps.apply=async(...args)=>({...await apply(...args),preferenceSaved:false,preferenceReason:'开机全局外观偏好未保存',message:'开机全局外观偏好未保存'});
 f.q.set({Round:false});await f.advance(3000);await f.advance(60000);
 assert.equal(f.q.getState().phase,'saved-unconfirmed');assert.equal(f.q.getState().pendingCount,0);assert.match(f.q.getState().message,/开机全局外观偏好未保存/);assert.equal(f.calls.apply.length,1);assert.equal(f.timers.size,0);
 await f.q.read();assert.equal(f.q.getState().phase,'saved-unconfirmed');assert.match(f.q.getState().message,/开机全局外观偏好未保存/);
 await f.q.flush(true);assert.equal(f.q.getState().phase,'saved-unconfirmed');assert.match(f.q.getState().message,/开机全局外观偏好未保存/);assert.equal(f.calls.apply.length,1);
});
await check('same saved choice repairs only the ordinary preference with no duplicate theme application',async()=>{
 const f=fixture();await f.init();let remembers=0;
 f.deps.rememberPreferences=async(snapshot,states)=>{remembers++;assert.equal(states.Round,false);return {ok:true,saved:true,preferenceSaved:true,snapshot,message:'preference repaired'};};
 f.q.set({Round:false});f.actual.themes.find(row=>row.name==='Round').configured=false;await f.advance(3000);
 assert.equal(remembers,1);assert.equal(f.calls.apply.length,0);assert.equal(f.q.getState().pendingCount,0);assert.equal(f.q.getState().phase,'idle');assert.equal(f.timers.size,0);
});
await check('an unrelated successful preference cannot erase a failed choice; explicit retry repairs without another theme write',async()=>{
 const f=fixture();await f.init();const apply=f.deps.apply;let remembers=0;
 f.deps.rememberPreferences=async(snapshot,states)=>{remembers++;assert.deepEqual(JSON.parse(JSON.stringify(states)),{Round:false});return {ok:true,saved:true,preferenceSaved:true,snapshot};};
 f.deps.apply=async(...args)=>({...await apply(...args),preferenceSaved:false,message:'开机全局外观偏好未保存'});
 f.q.set({Round:false});await f.advance(3000);await f.advance(60000);assert.equal(remembers,0);
 f.deps.apply=async(...args)=>({...await apply(...args),preferenceSaved:true});
 f.q.set({'Art Hero':false});await f.advance(3000);assert.equal(f.q.getState().phase,'saved-unconfirmed');assert.match(f.q.getState().message,/开机全局外观偏好未保存/);assert.equal(remembers,0);
 await f.q.flush(false);assert.equal(remembers,1);assert.equal(f.calls.apply.length,2);assert.equal(f.q.getState().phase,'idle');assert.equal(f.timers.size,0);
});
await check('a click during preference-only repair keeps its own three-second deadline',async()=>{
 const f=fixture();await f.init();const apply=f.deps.apply;
 f.deps.apply=async(...args)=>({...await apply(...args),preferenceSaved:false,message:'preference denied'});
 f.q.set({Round:false});await f.advance(3000);
 let release;f.deps.rememberPreferences=snapshot=>new Promise(resolve=>release=()=>resolve({ok:true,saved:true,preferenceSaved:true,snapshot}));
 const repair=f.q.flush(false);await flush();assert.equal(typeof release,'function');
 f.deps.apply=apply;f.q.set({'Art Hero':false});release();await repair;
 assert.equal(f.q.getState().phase,'pending');assert.equal(f.calls.apply.length,1);
 await f.advance(2999);assert.equal(f.calls.apply.length,1);
 await f.advance(1);assert.equal(f.calls.apply.length,2);assert.equal(f.q.getState().pendingCount,0);
});
await check('ordinary preference retry cannot replay a former theme value over a newer external change',async()=>{
 const f=fixture();await f.init();const apply=f.deps.apply;let remembers=0;
 f.deps.apply=async(...args)=>({...await apply(...args),preferenceSaved:false,message:'开机全局外观偏好未保存'});
 f.q.set({Round:false});await f.advance(3000);f.actual.themes.find(row=>row.name==='Round').configured=true;
 f.deps.rememberPreferences=async(snapshot,states)=>{remembers++;assert.equal(states.Round,false);assert.equal(snapshot.themes.find(row=>row.name==='Round').configured,true);return {ok:false,saved:true,preferenceSaved:false,snapshot,message:'外观保存回执与本次选择不符'};};
 await f.q.flush(false);assert.equal(remembers,1);assert.equal(f.calls.apply.length,1);assert.equal(f.actual.themes.find(row=>row.name==='Round').configured,true);assert.equal(f.q.getState().phase,'saved-unconfirmed');assert.equal(f.timers.size,0);
});
for(const bad of ['{invalid',JSON.stringify({version:1,targetId:'a'.repeat(16),states:{Round:'false'}}),JSON.stringify({version:1,targetId:'a'.repeat(16),states:{Other:true}})]){const malformed=fixture(new Map([['YMCC.steamAppearanceDraft.v1:'+'a'.repeat(16),bad]]));await malformed.init();await malformed.advance(60000);assert.equal(malformed.q.getState().pendingCount,0);assert.equal(malformed.calls.apply.length,0);assert.equal(malformed.timers.size,0)}
await check('corrupt or unknown journal values never replay an operation',()=>{});
const slowReset=fixture();await slowReset.init();slowReset.setHold(true);slowReset.setFail(true);slowReset.q.set({Round:false});await slowReset.advance(3000);const resetting=slowReset.q.reset('preset');await flush();await check('reset waits for an in-flight writer and temporarily locks only reset',()=>{assert.equal(slowReset.calls.reset,0);assert.equal(slowReset.q.getState().locked,true)});slowReset.release();await resetting;await slowReset.advance(60000);await check('reset supersedes a failing older batch without resurrecting its draft',()=>{assert.equal(slowReset.q.getState().locked,false);assert.equal(slowReset.q.getState().phase,'idle');assert.equal(slowReset.calls.reset,1);assert.equal(slowReset.q.getState().pendingCount,0);assert.equal(slowReset.timers.size,0)});
const observationOnly=fixture();let observationIdles=0;observationOnly.deps.idle=async()=>{observationIdles++;return {ok:true}};await observationOnly.init();await observationOnly.advance(65000);await observationOnly.q.read();await observationOnly.advance(65000);await check('mount and repeated passive reads do not schedule CSS cleanup or replay any operation',()=>{assert.equal(observationIdles,0);assert.equal(observationOnly.calls.apply.length,0);assert.equal(observationOnly.calls.refresh,0);assert.equal(observationOnly.timers.size,0)});
const idled = fixture(); let idleCalls = 0;
idled.deps.idle = async snapshot => { idleCalls++; idled.actual.backendReady=false; idled.actual.backendProcessCount=0; idled.actual.configuredMatchesBackend=false; idled.actual.backendIdle=true; return {ok:true,snapshot:structuredClone(idled.actual),message:'CSS idle'}; };
await idled.init(); await idled.q.flush(); await idled.advance(119999);
await check('an explicit reapply never schedules resident CSS termination',()=>assert.equal(idleCalls,0));
await idled.advance(1); await idled.advance(60000);
await check('resident CSS keeps its live backend and exhausts all draft timers',()=>{assert.equal(idleCalls,0);assert.equal(idled.q.getState().snapshot.backendReady,true);assert.equal(idled.timers.size,0)});
const changed = fixture(); let changedIdle=0;
changed.deps.idle=async()=>{changedIdle++;return {ok:true,snapshot:structuredClone(changed.actual)}};
await changed.init(); changed.q.set({Round:false}); await changed.advance(2999);
await check('editing never starts cleanup during the last-click debounce and does not start work before the last-click debounce',()=>{assert.equal(changedIdle,0);assert.equal(changed.calls.apply.length,0)});
await changed.advance(1); await changed.advance(119999); assert.equal(changedIdle,0); await changed.advance(1);
await check('the last successful batch retains resident CSS and switches stay unlocked',()=>{assert.equal(changed.calls.apply.length,1);assert.equal(changedIdle,0);assert.equal(changed.q.getState().locked,false)});
const unconfirmedIdle=fixture();let skippedIdle=0;
unconfirmedIdle.deps.idle=async()=>{skippedIdle++;return {ok:true}};unconfirmedIdle.actual.configuredMatchesBackend=false;
await unconfirmedIdle.init();await unconfirmedIdle.advance(60000);
await check('unconfirmed backend is never closed',()=>{assert.equal(skippedIdle,0);assert.equal(unconfirmedIdle.timers.size,0)});
const idleFailure=fixture();let idleAttempts=0;
idleFailure.deps.idle=async()=>{idleAttempts++;throw Error('owner changed')};await idleFailure.init();await idleFailure.q.flush();await idleFailure.advance(60000);await idleFailure.advance(60000);
await check('obsolete idle callback is never invoked after a successful save',()=>{assert.equal(idleAttempts,0);assert.equal(idleFailure.q.getState().phase,'idle');assert.equal(idleFailure.timers.size,0)});
const idleRace=fixture();let releaseIdle;idleRace.deps.idle=()=>new Promise(r=>releaseIdle=r);
await idleRace.init();await idleRace.q.flush();await idleRace.advance(120000);idleRace.q.set({Round:false});await idleRace.advance(3000);
await check('resident backend permits a new batch without waiting for an idle operation',()=>{assert.equal(idleRace.actual.themes.find(row=>row.name==='Round').configured,false);assert.equal(idleRace.calls.apply.length,1);assert.equal(idleRace.q.getState().locked,false)});
assert.equal(releaseIdle,undefined);await flush();
await check('there is no late idle completion that can erase a newer click',()=>{assert.equal(idleRace.calls.apply.length,1);assert.equal(idleRace.actual.themes.find(t=>t.name==='Round').configured,false)});
const resetMissing=fixture();await resetMissing.init();resetMissing.actual.themes[0].configured=false;resetMissing.deps.reset=async()=>({ok:true,saved:true});const resetReads=resetMissing.calls.read;await resetMissing.q.reset('preset');
await check('reset without a snapshot performs one read and updates displayed flags',()=>{assert.equal(resetMissing.calls.read,resetReads+1);assert.equal(resetMissing.q.getState().snapshot.themes[0].configured,false)});
const resetUnreadable=fixture();await resetUnreadable.init();resetUnreadable.deps.reset=async()=>({ok:true,saved:true});resetUnreadable.deps.read=async()=>{throw Error('reset reread unavailable')};await resetUnreadable.q.reset('preset');
await check('unverifiable reset cannot retain old flags as confirmed data',()=>{assert.equal(resetUnreadable.q.getState().phase,'error');assert.equal(resetUnreadable.q.getState().snapshot,null)});
const resetCleanup=fixture();let resetIdles=0;resetCleanup.deps.idle=async()=>{resetIdles++;return {ok:true,snapshot:{...structuredClone(resetCleanup.actual),backendReady:false,backendIdle:true,backendProcessCount:0}}};await resetCleanup.init();await resetCleanup.q.reset('preset');await resetCleanup.advance(120000);
await check('successful reset keeps the resident CSS process',()=>assert.equal(resetIdles,0));
await check('reset waiting for an old save retains the target shown at confirmation',async()=>{
 const f=fixture();Object.assign(f.actual,{controlProtocol:2,presetScopeProtocol:1});await f.init();f.setHold(true);
 let observed;f.deps.reset=async(_mode,value)=>{observed=value;return{ok:false,saved:true,message:'已保存，目录未确认'}};
 f.q.set({Round:false});await f.advance(3000);const resetting=f.q.reset('preset');await flush();assert.equal(observed,undefined);
 f.setTarget('b'.repeat(16));const readCount=f.calls.read;f.release();await resetting;
 assert.equal(observed.targetId,'a'.repeat(16));assert.equal(observed.presetScopeProtocol,1);
 assert.equal(f.q.getState().snapshot,null);assert.equal(f.q.getState().phase,'saved-unconfirmed');assert.match(f.q.getState().message,/已保存/);
 assert.equal(f.calls.read,readCount);assert.equal(f.timers.size,0);
});

const repair=fixture();let repairCalls=0,finishRepair;
repair.actual.packOwned=true;repair.actual.configuredMatchesBackend=false;
repair.deps.reconcileExisting=()=>{repairCalls++;return new Promise(resolve=>finishRepair=resolve)};
const repairRead=repair.q.read();await flush();repair.q.set({Round:false});await repair.advance(3000);
await check('automatic reconciliation preserves responsive switches and one writer',()=>{assert.equal(repairCalls,1);assert.equal(repair.q.getState().changes.Round,false);assert.equal(repair.calls.apply.length,0);assert.equal(repair.q.getState().locked,false)});
finishRepair({ok:true,snapshot:structuredClone(repair.actual)});await repairRead;await repair.advance(0);
await check('a click during reconciliation is saved once after repair completion',()=>{assert.equal(repair.calls.apply.length,1);assert.equal(repair.actual.themes.find(row=>row.name==='Round').configured,false)});
for(const edge of ['same scope','repair failed','new directory','new Steam lifetime','Steam stopped','reset supersedes','no click']){
 await check('reapply queued during automatic reconciliation: '+edge,async()=>{
  const f=fixture();Object.assign(f.actual,{packOwned:true,steamPid:43,steamBirth:'100'});await f.init();
  f.actual.configuredMatchesBackend=false;
  let complete,fail;
  f.deps.reconcileExisting=()=>new Promise((resolve,reject)=>{complete=resolve;fail=reject});
  const observing=f.q.read();await flush();assert.equal(f.q.getState().saving,true);
  const click=edge==='no click'?[]:[f.q.flush(),f.q.flush()];await flush();
  assert.equal(f.calls.refresh,0,'No overlapping reconciliation and Refresh');
  const reset=edge==='reset supersedes'?f.q.reset('preset'):null;
  const next=structuredClone(f.actual);next.configuredMatchesBackend=true;
  if(edge==='new directory')next.targetId='b'.repeat(16);
  if(edge==='new Steam lifetime')next.steamBirth='101';
  if(edge==='Steam stopped')Object.assign(next,{steamRunning:false,steamPid:0,steamBirth:'0'});
  if(edge==='repair failed')fail(Error('fixture reconciliation unconfirmed'));
  else complete({ok:true,snapshot:next});
  await observing;await Promise.all(click);await reset;await flush();
  const eligible=edge==='same scope'||edge==='repair failed';
  assert.equal(f.calls.refresh,Number(eligible),'Only a current explicit intent should be dispatched after repair');
  assert.equal(f.calls.read,2,'No additional draft-level status read');
  assert.equal(f.calls.apply.length,0);assert.equal(f.calls.reset,Number(edge==='reset supersedes'));
  assert.equal(f.q.getState().saving,false);assert.equal(f.timers.size,0);
 });
}
const repairFailure=fixture();repairFailure.actual.packOwned=true;repairFailure.actual.configuredMatchesBackend=false;repairFailure.deps.reconcileExisting=async()=>{throw Error('ambiguous repair')};await repairFailure.init();
await check('failed reconciliation preserves the observed configuration without a retry timer',()=>{assert.equal(repairFailure.q.getState().phase,'saved-unconfirmed');assert(repairFailure.q.getState().snapshot);assert.equal(repairFailure.timers.size,0)});
const oldJournal=fixture(new Map([['YMCC.steamAppearanceDraft.v1:'+'a'.repeat(16),JSON.stringify({version:1,targetId:'a'.repeat(16),states:{Round:false,'Game Cover Reflections':true}})]]));await oldJournal.init();await oldJournal.advance(60000);
await check('retired reflection journal entry is discarded while other choices remain display-only',()=>{assert.deepEqual({...oldJournal.q.getState().changes},{Round:false});assert.equal(oldJournal.calls.apply.length,0);assert.equal(oldJournal.timers.size,0);assert.equal(JSON.parse([...oldJournal.storage.values()][0]).states['Game Cover Reflections'],undefined)});
}

await check('publication: draft-only updates reuse the confirmed snapshot until a new receipt',async()=>{
 const f=fixture();await f.init();const states=[];const stop=f.q.subscribe(state=>states.push(state));
 const first=states[0];f.q.set({Round:false});f.q.set({'Mini Carousel':false});
 assert.equal(states.length,3);assert.equal(new Set(states.map(state=>state.snapshot)).size,1,'draft updates must not copy the confirmed snapshot or its seven rows');
 assert.equal(first.snapshot.themes.find(row=>row.name==='Round').configured,true);
 assert.equal(states[1].changes.Round,false);assert.equal(states[1].changes['Mini Carousel'],undefined);assert.equal(states[2].pendingCount,2);
 assert.equal(f.calls.apply.length,0);await f.advance(2999);assert.equal(f.calls.apply.length,0);await f.advance(1);
 const last=states.at(-1);assert.notEqual(last.snapshot,first.snapshot);assert.equal(last.pendingCount,0);
 assert.equal(last.snapshot.themes.find(row=>row.name==='Round').configured,false);assert.deepEqual(f.calls.apply,[{Round:false,'Mini Carousel':false}]);
 stop();
});

await check('publication: shared snapshots are read-only and exclude unused legacy render plans',async()=>{
 const f=fixture();const raw=f.actual;raw.themes.at(-1).renderPlan={protocol:4,files:[],variables:[]};f.deps.read=async()=>raw;
 await f.init();let first,second;const stopFirst=f.q.subscribe(state=>first=state);const stopSecond=f.q.subscribe(state=>second=state);
 assert.equal(f.q.getViewState().snapshot,first.snapshot);assert.equal(first.snapshot,second.snapshot);
 assert(Object.isFrozen(first.snapshot));assert(Object.isFrozen(first.snapshot.themes));assert(first.snapshot.themes.every(Object.isFrozen));
 assert.equal(first.snapshot.themes.at(-1).renderPlan,undefined);assert.equal(f.q.getState().snapshot.themes.at(-1).renderPlan.protocol,4);
 assert.equal(Reflect.set(first.snapshot,'backendReady',false),false);assert.equal(Reflect.set(first.snapshot.themes[0],'configured',false),false);
 const detached=f.q.getState();detached.snapshot.themes[0].configured=false;raw.themes[0].configured=false;
 assert.equal(second.snapshot.themes[0].configured,true);assert.equal(f.q.getState().snapshot.themes[0].configured,true);
 await f.q.read();assert.equal(second.snapshot.themes[0].configured,false);stopFirst();stopSecond();
});

await check('publication: failed status clears the view and a same-revision replacement uses fresh data',async()=>{
 const f=fixture();await f.init();let last;const stop=f.q.subscribe(state=>last=state);const first=last.snapshot;
 const read=f.deps.read;f.deps.read=async()=>{throw Error('fixture status unavailable')};await f.q.read();
 assert.equal(last.phase,'error');assert.equal(last.snapshot,null);assert.equal(f.q.getViewState().snapshot,null);
 f.deps.read=read;f.setTarget('b'.repeat(16));await f.q.read();
 assert.equal(last.snapshot.revision,first.revision);assert.notEqual(last.snapshot,first);assert.equal(last.snapshot.targetId,'b'.repeat(16));
 stop();
});

if(selected){
const id='a'.repeat(16),key='YMCC.steamAppearanceDraft.v1:'+id,age=7*24*60*60*1000;
const journal=(states={Round:false},extra={})=>JSON.stringify({version:1,targetId:id,states,savedAt:0,...extra});
const idle=f=>{assert.equal(f.calls.apply.length,0);assert.equal(f.calls.refresh,0);assert.equal(f.calls.reset,0);assert.equal(f.timers.size,0)};
await check('journal-config: malformed types UTF duplicate depth and size default inactive without deleting bytes',async()=>{
 const raws=['','{','null','[]',journal({Round:'false'}),journal({Round:null}),journal({Round:[]}),journal({}, {savedAt:'0'}),journal({}, {savedAt:-1}),journal({}, {targetId:42}),'{"version":1,"targetId":"'+id+'","states":{"Round":true,"Roun\\u0064":false}}',journal({Round:false},{unknown:'\ud800'}),' '.repeat(65537),'{"version":1,"n":NaN}',journal({Round:false},{unknown:JSON.parse('['.repeat(18)+'0'+']'.repeat(18))})];
 for(const raw of raws){const f=fixture(new Map([[key,raw]]));await f.init();assert.equal(f.q.getState().pendingCount,0,'accepted '+raw.slice(0,90));assert.equal(f.storage.get(key),raw);idle(f);}
});
await check('journal-config: valid BOM UTF unknowns and legacy display survive write and readback',async()=>{
 const f=fixture(new Map([[key,'\uFEFF'+journal({Round:false,FutureTheme:true},{extension:{label:'主题😀'}})]]));await f.init();assert.equal(f.q.getState().phase,'restored');idle(f);f.q.set({'Mini Carousel':false});const doc=JSON.parse(f.storage.get(key));assert.equal(doc.extension.label,'主题😀');assert.equal(doc.states.FutureTheme,true);const next=fixture(f.storage);await next.init();assert.equal(next.q.getState().changes.Round,false);assert.equal(next.q.getState().changes['Mini Carousel'],false);idle(next);
 const legacy=fixture(new Map([[key,JSON.stringify({version:1,targetId:id,states:{Round:false}})]]));await legacy.init();assert.equal(legacy.q.getState().phase,'restored');idle(legacy);
});
await check('journal-config: future journal never gains write or removal permission',async()=>{
 for(const extra of [{version:2},{schemaVersion:2}]){const raw=journal({Round:false},extra),f=fixture(new Map([[key,raw]]));await f.init();assert.equal(f.q.getState().pendingCount,0);f.q.set({Round:false});assert.equal(f.storage.get(key),raw);assert.equal(f.q.getState().journalStatus,'future');assert.equal(f.storage.has(key+'.rejected'),false);}
});
await check('journal-config: expired future timestamps reject and exact age boundary stays display only',async()=>{
 for(const [savedAt,accepted]of[[age,true],[age-1,false],[2*age+1,false]]){const raw=journal({Round:false},{savedAt}),f=fixture(new Map([[key,raw]]));f.deps.now=()=>2*age;await f.init();assert.equal(f.q.getState().pendingCount,accepted?1:0);assert.equal(f.storage.get(key),raw);idle(f);}
});
await check('journal-config: read denial does not become absence or permanently suppress explicit retry',async()=>{
 const f=fixture(new Map([[key,journal()]])),read=f.deps.storage.getItem;let denied=true,reads=0;f.deps.storage.getItem=k=>{reads++;if(denied)throw Error('owned storage read denied');return read(k)};await f.init();assert.equal(f.q.getState().pendingCount,0);const n=reads;await f.advance(60000);assert.equal(reads,n);idle(f);denied=false;await f.q.read();assert.equal(f.q.getState().phase,'restored');assert.equal(f.q.getState().changes.Round,false);idle(f);
});
await check('journal-config: set failure or unconfirmed readback retains intent and permits explicit save retry',async()=>{
 const f=fixture();await f.init();const set=f.deps.storage.setItem;let refused=true;f.deps.storage.setItem=(k,v)=>{if(refused)throw Error('owned quota refusal');return set(k,v)};f.q.set({Round:false});assert.equal(f.q.getState().journalStatus,'unavailable');assert.equal(f.q.getState().changes.Round,false);assert.equal(f.storage.has(key),false);refused=false;f.q.set({Round:false});assert.equal(f.q.getState().journalStatus,'saved');const next=fixture(f.storage);await next.init();assert.equal(next.q.getState().phase,'restored');idle(next);
 const unconfirmed=fixture();await unconfirmed.init();unconfirmed.deps.storage.setItem=(k,v)=>unconfirmed.storage.set(k,journal({}, {version:2}));unconfirmed.q.set({Round:false});assert.notEqual(unconfirmed.q.getState().journalStatus,'saved');assert.equal(unconfirmed.q.getState().changes.Round,false);
});
await check('journal-config: corrupt preimage is archived before repair and archival quota failure is retryable',async()=>{
 const raw='{bad original',f=fixture(new Map([[key,raw]]));await f.init();const set=f.deps.storage.setItem;let denied=true;f.deps.storage.setItem=(k,v)=>{if(denied&&k.endsWith('.rejected'))throw Error('archive quota');return set(k,v)};f.q.set({Round:false});assert.equal(f.storage.get(key),raw);assert.equal(f.q.getState().changes.Round,false);denied=false;f.q.set({Round:false});assert.equal(f.storage.get(key+'.rejected'),raw);assert.equal(JSON.parse(f.storage.get(key)).states.Round,false);assert.equal(f.q.getState().journalStatus,'saved');const next=fixture(f.storage);await next.init();assert.equal(next.q.getState().phase,'restored');idle(next);
});
await check('journal-config: remove failure is visible without faking CSS failure or retry polling',async()=>{
 const f=fixture();await f.init();const remove=f.deps.storage.removeItem;f.q.set({Round:false});f.deps.storage.removeItem=()=>{throw Error('owned removal denial')};await f.q.flush(false);await flush();assert.equal(f.q.getState().pendingCount,0);assert.equal(f.q.getState().snapshot.themes.find(x=>x.name==='Round').configured,false);assert.equal(f.q.getState().journalStatus,'unavailable');const reads=f.calls.read;await f.advance(60000);assert.equal(f.calls.read,reads);f.deps.storage.removeItem=remove;f.q.set({Round:false});assert.equal(f.storage.has(key),false);assert.equal(f.q.getState().journalStatus,'saved');
});
await check('journal-config: concurrent journals retain untouched choices and late writer cannot erase replacement',async()=>{
 const shared=new Map(),a=fixture(shared),b=fixture(shared);await a.init();await b.init();a.setHold(true);a.q.set({Round:false});const old=a.q.flush(false);await flush();b.q.set({'Mini Carousel':false});const latest=shared.get(key);assert.equal(JSON.parse(latest).states.Round,false);assert.equal(JSON.parse(latest).states['Mini Carousel'],false);a.release();await old;await flush();assert.equal(shared.get(key),latest);assert.equal(a.q.getState().journalStatus,'conflict');assert.equal(b.q.getState().changes.Round,undefined);assert.equal(b.calls.apply.length,0);
});
await check('journal-config: target changes isolate drafts and unknown identity never schedules an operation',async()=>{
 const f=fixture();await f.init();f.q.set({Round:false});const original=f.storage.get(key);f.setTarget('b'.repeat(16));await f.q.flush(false);assert.equal(f.calls.apply.length,0);assert.equal(f.storage.get(key),original);f.setTarget(id);await f.q.read();assert.equal(f.q.getState().changes.Round,false);idle(f);
 for(const bad of ['',null,'../x',42]){const x=fixture();x.setTarget(bad);await x.init();x.q.set({Round:false});await x.advance(60000);assert.equal(x.q.getState().pendingCount,0);assert.equal(x.storage.size,0);assert.equal(x.calls.apply.length,0);assert.equal(x.calls.refresh,0);assert.equal(x.timers.size,0);}
});

await check('journal-config: browser storage getter recovers after denied module initialization and later reads',async()=>{
 const f=fixture(),map=new Map([[key,JSON.stringify({version:1,targetId:id,states:{Round:false}})]]);let denied=true,gets=0;const window={};Object.defineProperty(window,'localStorage',{get(){gets++;if(denied)throw Error('fake SecurityError');return{getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}}});
 const m={exports:{}};vm.runInNewContext(code,{module:m,exports:m.exports,require:()=>({STEAM_APPEARANCE_THEMES:names.map(name=>({name})),steamAppearance:f.deps}),window,Date,setTimeout(){throw Error('restored journal must not arm timers')},clearTimeout(){},Error,Number,Object,JSON,Infinity});const q=m.exports.steamAppearanceDraft;await q.read();assert.equal(q.getState().pendingCount,0);assert.equal(q.getState().journalStatus,'unavailable');denied=false;await q.read();assert.equal(q.getState().changes.Round,false);assert.equal(q.getState().phase,'restored');assert(gets>=2);idle(f);
 const fresh=fixture();await fresh.init();fresh.storage.set(key,journal({'Mini Carousel':false}));await fresh.q.read();assert.equal(fresh.q.getState().changes['Mini Carousel'],false);idle(fresh);
});
await check('journal-config: oversized multibyte and occupied archive never authorize destructive repair',async()=>{
 for(const raw of [journal({Round:false},{unknown:'界'.repeat(22000)}),journal({Round:false},{version:2,unknown:'x'.repeat(65536)})]){const f=fixture(new Map([[key,raw]]));await f.init();assert.equal(f.q.getState().pendingCount,0);f.q.set({Round:false});assert.equal(f.storage.get(key),raw);assert.notEqual(f.q.getState().journalStatus,'saved');}
 const f=fixture(new Map([[key,'{bad'],[key+'.rejected','older exact original']]));await f.init();f.q.set({Round:false});assert.equal(f.storage.get(key),'{bad');assert.equal(f.storage.get(key+'.rejected'),'older exact original');assert.equal(f.q.getState().journalStatus,'unavailable');
});

await check('journal-config: late backend read cannot rebind target or resurrect a replaced journal',async()=>{
 const f=fixture();await f.init();let release;f.deps.read=()=>new Promise(r=>release=r);const old=f.q.read();await flush();f.q.set({Round:false});const raw=journal({'Mini Carousel':false},{extension:'external'});f.storage.set(key,raw);release({...structuredClone(f.actual),targetId:'b'.repeat(16)});await old;assert.equal(f.q.getState().snapshot.targetId,id);assert.equal(f.q.getState().changes.Round,false);assert.equal(f.storage.get(key),raw);assert.equal(f.calls.apply.length,0);
});
}

const record={ok:!failures.length,passed:cases.length,failed:failures.length,cases,failures,skipped,selected:selected?'journal-config':'original',caseFilter,inputs,sourceDrift:inputPaths.map(pin).filter((x,i)=>x.sha256!==inputs[i].sha256),node:{...pin(process.execPath),version:process.version},elapsedMs:performance.now()-started,realSteamOperations:0,realCssOperations:0,boundary:'Actual TS createAppearanceDraft; original inert SteamAppearance port, fakeStorage and clock only; no real WebView/localStorage/Steam/CSS'};if(out){const directory=path.dirname(path.resolve(out));if(!fs.existsSync(directory))fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(out,JSON.stringify(record,null,2),{flag:'wx'});}console.log(JSON.stringify(record,null,2));if(failures.length||record.sourceDrift.length)process.exitCode=1;
