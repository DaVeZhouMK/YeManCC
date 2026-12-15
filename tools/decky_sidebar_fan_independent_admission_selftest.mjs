// Fan-only admission: actual client/relay/action/original owner, inert device IO.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {root,task} from './fixtures/decky_task_paths.mjs';
import {load} from './fixtures/decky_game_memory_store.mjs';
import {createMirrorHostFixture} from './fixtures/decky_mirror_host_fixture.mjs';
const require=createRequire(path.join(root,'package.json')),{build}=require('esbuild');
const out=path.join(task,'Build/fan-independent-admission.cjs');
await build({entryPoints:[path.join(root,'tools/decky_sidebar_fan_fixture.ts')],outfile:out,bundle:true,platform:'node',format:'cjs',alias:{'@':path.join(root,'src')},logLevel:'warning'});
const {createOriginalFanFixture}=require(out);
const pre=process.env.YMCC_FAN_ADMISSION_PREIMAGE;
const source=name=>fs.readFileSync(pre&&fs.existsSync(path.join(pre,name))?path.join(pre,name):path.join(root,name),'utf8');
const steam=load(source('decky-plugin/src/steamRunningContext.ts'));
const gameSteam=load(source('src/bridge/gameSteamContextModel.ts'));
const {MirrorClient}=load(source('decky-plugin/src/mirrorClient.ts'),{'./steamRunningContext':steam,'../../src/bridge/gameSteamContextModel':gameSteam});
const {ReadOnlyMirrorRelay}=load(source('src/bridge/deckyMirrorRelay.ts'),{'../../decky-plugin/src/steamRunningContext':steam},{AbortController});
const {createFanMirrorActions}=load(source('src/bridge/deckyFanActions.ts'));
const {FanChoiceDebounce}=load(source('decky-plugin/src/fanChoiceDebounce.ts'));
const results=[];const flush=async()=>{for(let i=0;i<400;i++)await Promise.resolve();await new Promise(r=>setImmediate(r));for(let i=0;i<400;i++)await Promise.resolve();};
async function check(name,run){try{await run();results.push({name,ok:true});console.log('PASS '+name);}catch(error){results.push({name,ok:false,error:String(error)});console.error('FAIL '+name+': '+error);}}
async function fixture(options={}){
 const fan=createOriginalFanFixture(options),api=fan.featureBindings,shared={generation:1,phase:'resuming',hardwareWritesAllowed:false},displays=[];
 const actions=createFanMirrorActions({owner:fan.lifecycle,enabled:()=>api.fanControlActive.value,currentPreset:api.getFanSelectedPreset,curve:api.getFanPresetCurve,save:api.saveFanCurve,updateActive:api.setFanControlActive,updateDuty:api.setFanNavigationDuty,power:async()=>shared,featureAllowed:()=>true,uiBusy:()=>false,display:d=>displays.push(d)});
 const runId='f'.repeat(32),peer={connection:'1',runId},listeners=new Map(),timers=new Map(),wire=[],replies=[];let next=0;
 const schedule=(fn,ms)=>{timers.set(++next,{fn,ms});return next;},cancel=id=>timers.delete(id);
 let authoritative={generation:1,ready:false,game:null,actions:{fan:true,game:false,global:true},fan:{supported:false,canToggle:true,enabled:false,preset:'balanced',choices:[{data:'soft',label:'soft'},{data:'balanced',label:'balanced'},{data:'aggressive',label:'aggressive'}]}};
 const socket={addEventListener:(n,fn)=>listeners.set(n,fn),emit:(n,v)=>listeners.get(n)?.({data:typeof v==='string'?v:JSON.stringify(v)}),send:text=>{const request=JSON.parse(text);wire.push(request);void relay.request({...peer,request}).catch(e=>replies.push({error:String(e)}));},close:()=>listeners.get('close')?.()};
 const relay=new ReadOnlyMirrorRelay({read:async()=>({...authoritative,fan:{...authoritative.fan,enabled:api.fanControlActive.value,preset:api.getFanSelectedPreset()}}),observe:()=>()=>{},schedule,cancel,reply:async(_,v)=>{replies.push(v);socket.emit('message',v);return true;},execute:(cmd,args,c)=>actions.request(cmd,args,c)});
 relay.connected(peer);
 const client=new MirrorClient({bootstrap:()=>({runId,endpoint:'ws://127.0.0.1:12345/mirror',token:'INERT-ONLY'}),socket:()=>socket,clientId:'fan-admission',schedule,cancel});client.setVisible(true);socket.emit('open');await flush();
 return {fan,actions,api,shared,client,relay,socket,peer,wire,replies,displays,timers,
  async pull(){relay.invalidate();client.requestSnapshot(socket,runId);await flush();return client.snapshot().snapshot;},
  setSnapshot:v=>Object.assign(authoritative,v),
  async mutate(cmd,args,expected){const p=client.mutate(cmd,args,expected);p.catch(()=>{});await flush();return p;},
  async stop(){actions.stop();client.dispose();relay.dispose();await fan.close();timers.clear();}};
}
await check('shared resuming cannot block first explicit ON from actual original owner',async()=>{const f=await fixture();try{assert.equal(f.client.snapshot().snapshot.ready,false);await f.mutate('fan.setEnabled',{enabled:true});await flush();assert(f.fan.stats().calls.includes('enable'));assert.equal(f.fan.stats().calls.filter(x=>x==='handshake').length,1);assert.equal(f.fan.stats().calls.filter(x=>x==='acquire').length,1);}finally{await f.stop();}});
await check('combined cold choice saves then applies once despite shared suspended',async()=>{const f=await fixture();try{f.shared.phase='suspended';await f.mutate('fan.setChoice',{choice:'aggressive'});await flush();assert.equal(f.fan.stats().preset,'aggressive');assert.equal(f.fan.stats().saveCount,1);assert.equal(f.fan.stats().calls.filter(x=>x==='enable').length,1);}finally{await f.stop();}});
await check('shared-not-ready preset adjustment and OFF use the same lease owner',async()=>{const f=await fixture();try{await f.mutate('fan.setEnabled',{enabled:true});await flush();const lease=f.fan.stats().lease.leaseId;f.setSnapshot({fan:{...f.client.snapshot().snapshot.fan,supported:true}});
 // A generic refresh cannot grant permission while the shared read backs off.
 const before=[...f.timers.keys()];
 const deferred=await f.pull();
 assert.equal(deferred.ready,false);assert.equal(deferred.fan.canToggle,false);
 assert.equal(deferred.actions.fan,false);
 await assert.rejects(()=>f.mutate('fan.setPreset',{preset:'soft'}));
 assert.equal(f.fan.stats().lease.leaseId,lease);
 // The actual host forwards a change to supported through this separate path.
 f.relay.invalidateFresh(false,'fan');await flush();
 const fresh=f.client.snapshot().snapshot;
 assert.equal(fresh.ready,false);assert.equal(fresh.fan.supported,true);assert.equal(fresh.actions.fan,true);
 assert.deepEqual([...f.timers.keys()],before,'fan readiness must not extend the shared deadline');
 await f.mutate('fan.setPreset',{preset:'soft'});await flush();assert.equal(f.fan.stats().lease.leaseId,lease);assert(f.fan.stats().calls.includes('preset'));await f.mutate('fan.setChoice',{choice:'off'});await flush();assert.equal(f.fan.stats().lease,null);assert.equal(f.fan.stats().active,false);}finally{await f.stop();}});
for(const phase of ['suspending','suspended','resuming'])await check('real Fan native '+phase+' still prevents all control writes',async()=>{const f=await fixture({nativePower:{generation:1,phase,hardwareWritesAllowed:false,inputReady:false,resumeReady:phase==='resuming',hibernateAvailable:true}});try{const ack=await f.mutate('fan.setEnabled',{enabled:true});await flush();assert.equal(ack.applied,false);const writes=f.fan.stats().calls.filter(x=>['open','events','acquire','enable','preset'].includes(x));assert.deepEqual(writes,[]);assert.equal(f.fan.stats().active,true);assert.equal(f.client.snapshot().busy,false);f.fan.setNativePower({phase:'ready',hardwareWritesAllowed:true,resumeReady:true});await new Promise(r=>setTimeout(r,850));await flush();await f.mutate('fan.setEnabled',{enabled:true});await flush();assert(f.fan.stats().calls.includes('enable'),JSON.stringify({stats:f.fan.stats(),state:f.fan.lifecycle.state,recovery:f.fan.lifecycle.recoveryActive,displays:f.displays}));assert.equal(f.fan.stats().calls.filter(x=>x==='acquire').length,1);}finally{await f.stop();}});
await check('slow ON followed by explicit OFF cancels late fixture activation',async()=>{let resolve;const wait=new Promise(r=>resolve=r),f=await fixture({startWait:wait});try{await f.mutate('fan.setChoice',{choice:'soft'});await f.mutate('fan.setChoice',{choice:'off'});resolve();await flush();assert.equal(f.fan.stats().active,false);assert(!f.fan.stats().calls.includes('enable'));}finally{resolve();await f.stop();}});
await check('shared generation change still invalidates the accepted mirror context',async()=>{const f=await fixture();try{f.shared.generation=2;await assert.rejects(()=>f.mutate('fan.setEnabled',{enabled:true}));assert.deepEqual(f.fan.stats().calls,[]);}finally{await f.stop();}});
await check('non-Fan mutation remains rejected under shared-not-ready',async()=>{const f=await fixture();try{await assert.rejects(()=>f.mutate('global.setField',{field:'gyroEnabled',value:'on'}));assert.deepEqual(f.fan.stats().calls,[]);}finally{await f.stop();}});
for(const revoked of ['actions','toggle'])await check('shared-not-ready admission requires explicit Fan '+revoked+' authority',async()=>{const f=await fixture();try{if(revoked==='actions')f.setSnapshot({actions:{fan:false,game:false}});else f.setSnapshot({fan:{...f.client.snapshot().snapshot.fan,canToggle:false}});await f.pull();await assert.rejects(()=>f.mutate('fan.setEnabled',{enabled:true}));assert.deepEqual(f.fan.stats().calls,[]);}finally{await f.stop();}});
await check('stale revision and wrong peer cannot invoke original owner',async()=>{const f=await fixture();try{const before=f.client.snapshot().snapshot;await f.pull();await assert.rejects(()=>f.mutate('fan.setEnabled',{enabled:true},before));const snap=f.client.snapshot().snapshot;await f.relay.request({connection:'2',runId:f.peer.runId,request:{command:'fan.setEnabled',args:{enabled:true},runId:snap.runId,generation:snap.generation,revision:snap.revision,id:'foreign:1',clientId:'foreign',sequence:1}});assert.deepEqual(f.fan.stats().calls,[]);}finally{await f.stop();}});
await check('authoritative relay rejects stale packet generation and revision independently',async()=>{const f=await fixture();try{const s=f.client.snapshot().snapshot;for(const [i,patch]of [{generation:s.generation+1},{revision:s.revision+1}].entries()){const id='stale:'+i;await f.relay.request({...f.peer,request:{command:'fan.setEnabled',args:{enabled:true},runId:s.runId,generation:s.generation,revision:s.revision,...patch,id,clientId:'stale',sequence:i+1}});assert.equal(f.replies.find(r=>r.id===id)?.ok,false);}assert.deepEqual(f.fan.stats().calls,[]);}finally{await f.stop();}});
await check('direct packet dedup executes exactly one original activation',async()=>{const f=await fixture();try{const s=f.client.snapshot().snapshot,packet={...f.peer,request:{command:'fan.setEnabled',args:{enabled:true},runId:s.runId,generation:s.generation,revision:s.revision,id:'manual:1',clientId:'manual',sequence:1}};await f.relay.request(packet);await f.relay.request(packet);await flush();assert.equal(f.fan.stats().calls.filter(x=>x==='enable').length,1);const replies=f.replies.filter(r=>r.id==='manual:1');assert.equal(replies.length,2);assert.equal(replies[0].ok,true);assert.deepEqual(replies[0],replies[1]);}finally{await f.stop();}});
await check('real three-second scheduler retains Fan choice when shared readiness changes',async()=>{let fn;const state={connected:true,busy:false,snapshot:{runId:'f'.repeat(32),generation:1,revision:1,ready:true,actions:{fan:true},fan:{enabled:false,preset:'balanced',canToggle:true,choices:[{data:'soft',label:'soft'}]}}},sent=[];const scheduler=new FanChoiceDebounce({state:()=>state,send:async c=>sent.push(c),schedule:f=>{fn=f;return 1;},cancel:()=>{fn=null;}});scheduler.choose('soft',state.snapshot);state.snapshot.ready=false;scheduler.observe(state);assert(fn);fn();assert.equal(sent.length,1);scheduler.dispose();});
await check('actual production MirrorHost snapshot and independent original owner complete one ON',async()=>{const fan=createOriginalFanFixture(),runId='f'.repeat(32),peer={connection:'1',runId},listeners=new Map();let host;const socket={addEventListener:(n,fn)=>listeners.set(n,fn),emit:(n,v)=>listeners.get(n)?.({data:typeof v==='string'?v:JSON.stringify(v)}),send:t=>host.emit('deckySidebar.mirrorRequest',{...peer,request:JSON.parse(t)}),close:()=>listeners.get('close')?.()};host=await createMirrorHostFixture({fanOwner:fan,invoke:async(cmd,args)=>{if(cmd==='deckySidebar.mirrorAttach')return {connected:false};if(cmd==='deckySidebar.mirrorReply'){socket.emit('message',args.message);return true;}if(cmd==='input.shortcutRuntime.clear')return true;throw Error('Unexpected fixture IPC '+cmd);}});host.state.game=null;host.state.power.phase='resuming';host.state.power.hardwareWritesAllowed=false;host.ready();const client=new MirrorClient({bootstrap:()=>({runId,endpoint:'ws://127.0.0.1:12345/mirror',token:'INERT-ONLY'}),socket:()=>socket,clientId:'actual-host',schedule:()=>1,cancel:()=>{}});try{client.setVisible(true);socket.emit('open');await flush();assert.equal(client.snapshot().snapshot.ready,false);assert.equal(client.snapshot().snapshot.fan.canToggle,true);const p=client.mutate('fan.setEnabled',{enabled:true});p.catch(()=>{});await flush();await p;await flush();assert.equal(fan.stats().calls.filter(x=>x==='enable').length,1);
 const lease=fan.stats().lease.leaseId;
 assert.equal(client.snapshot().snapshot.ready,false);
 await client.mutate('fan.setPreset',{preset:'soft'});await flush();
 assert.equal(fan.stats().lease.leaseId,lease);
 assert(fan.stats().calls.includes('preset'));
 await client.mutate('fan.setChoice',{choice:'off'});await flush();
 assert.equal(fan.stats().lease,null);assert.equal(fan.stats().active,false);
 assert.equal(fan.stats().calls.filter(x=>x==='enable').length,1);
 }finally{client.dispose();host.stop();await fan.close();}});
const report={status:results.every(r=>r.ok)?'passed':'failed',cases:results.length,results,actualProductionClientRelayActionsAndFanOwner:true,inertAdapter:true,realFanHostLaunched:false,physicalHardwareWrites:0,physicalWakeVerified:false};fs.writeFileSync(path.join(task,'validation/FAN-INDEPENDENT-ADMISSION.json'),JSON.stringify(report,null,2));if(report.status!=='passed')process.exitCode=1;
