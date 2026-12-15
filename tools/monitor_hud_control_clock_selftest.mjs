// Production control deadlines with the scheduler suppressed; one explicitly
// invoked obsolete callback checks the power fence.
// Native calls/events and unified source are inert. No desktop/game/CPU access.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {monitorMemoryTemp,importMonitorBundle} from './fixtures/hwinfo_fixture_output.mjs';
const root=process.cwd(),workspace='G:/YeManCC-Work';
assert(!process.env.YMCC_HUD_CONTROL_CLOCK_OUT,'YMCC_HUD_CONTROL_CLOCK_OUT is retired; this fixture uses self-cleaning scratch');
assert(!process.env.ESBUILD_BINARY_PATH,'Unset ESBUILD_BINARY_PATH for this fixture');
function workspaceFile(file){
 const physical=fs.realpathSync.native(file),relative=path.relative(workspace,physical);
 assert(relative&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`)&&fs.statSync(physical).isFile(),'Dependency must resolve inside the workspace');
 return physical;
}
await (async out=>{
const req=createRequire(path.join(root,'package.json')),esbuild=workspaceFile(req.resolve('esbuild'));
const scoped={TEMP:out,TMP:out,TMPDIR:out,ESBUILD_BINARY_PATH:workspaceFile(createRequire(esbuild).resolve(`@esbuild/win32-${process.arch}/esbuild.exe`))};
const previous=Object.fromEntries(Object.keys(scoped).map(key=>[key,process.env[key]]));
Object.assign(process.env,scoped);let stop;
try {
const {build,stop:stopBuild}=req(esbuild);stop=stopBuild;
const b=await build({stdin:{resolveDir:root,loader:'ts',contents:"export * from './src/bridge/monitorHudClock.ts';export * from './src/bridge/steamHudRelay.ts';export * from './src/bridge/desktopHudOwner.ts';export * from './src/bridge/monitorHudCarrierRouter.ts';export * from './src/bridge/monitorHudSampleSource.ts';export * from './src/bridge/monitorHudModel.ts'"},bundle:true,format:'esm',platform:'node',write:false});
const m=await importMonitorBundle(b,'hud-control-clock');const cases=[];
const check=(name,f)=>{f();cases.push(name)},flush=async()=>{for(let i=0;i<40;i++)await Promise.resolve();};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
function clockHarness(options={}) {
 let now=10000,nextNonce=0,nextTimer=0,pulses=0,liveKey=null;const timers=new Map(),calls=[],failures=[];
 const owner=m.createHudClock({confirmPowerPublication:options.confirmPowerPublication,now:()=>now,publicationRevision:()=>options.revision??1,currentPowerKey:()=>liveKey,nonce:()=> 'native-control-clock-'+String(++nextNonce).padStart(8,'0'),
  setTimer:(fn,ms)=>{timers.set(++nextTimer,{fn,ms});return nextTimer},clearTimer:id=>timers.delete(id),
  invoke:async(command,args)=>{calls.push([command,{...args}]);if(command==='monitor.hudPulse.set'&&args.enabled){if(options.start)return options.start.promise;return options.failStart!==true;}if(command==='monitor.hudPulse.ack'){if(options.ack)return options.ack.promise;return options.failAck!==true;}return true;},
  pulse:(snapshot,current)=>{pulses++;options.pulse?.(snapshot,current)},failed:reason=>{failures.push(reason);options.failed?.(reason)}});
 const clock={...owner,setPower(scope,key){liveKey=key;owner.setPower(scope,key);}};
 if(!options.held)clock.setPower([1,0,1],'initial');
 return {clock,calls,timers,failures,setLiveKey:key=>liveKey=key,setAckFailure:value=>options.failAck=value,now:()=>now,pulses:()=>pulses,setNow:n=>now=n,
  async tick(ms=1000){now+=ms;const nonce=clock.inspect().nonce;const accepted=clock.accept({nonce,snapshot:null});await flush();return accepted;}};
}
{
 const h=clockHarness(),release=h.clock.acquire();await flush();
 const old=h.clock.inspect().nonce;
 h.setLiveKey('next'); // Shared owner moved before this clock's listener runs.
 assert.equal(h.clock.accept({nonce:old,snapshot:{fps:'old'}}),false);
 assert.equal(h.clock.accept({nonce:old,snapshot:null,expired:true}),false);
 check('Old nonce cannot publish, renew or fail after the shared getter retires its scope',()=>{
  assert.equal(h.pulses(),0);assert.equal(h.failures.length,0);assert(!h.calls.some(([c])=>c==='monitor.hudPulse.ack'));
 });
 h.clock.setPower([2,1,2],'next');await flush();
 check('Successor Ready admits its own nonce after rejecting the retired pulse',()=>{
  assert.notEqual(h.clock.inspect().nonce,old);assert(h.clock.accept({nonce:h.clock.inspect().nonce,snapshot:null}));
 });
 release();
}
{
 const h=clockHarness({pulse(_snapshot,current){assert(current());h.setLiveKey(null);assert(!current());}});
 const release=h.clock.acquire();await flush();
 assert(await h.tick());
 check('Revocation inside pulse delivery suppresses renewal',()=>{
  assert.equal(h.pulses(),1);assert(!h.calls.some(([c])=>c==='monitor.hudPulse.ack'));
 });
 release();
}
{
 const start=deferred(),h=clockHarness({start}),release=h.clock.acquire();
 const timeout=[...h.timers.values()][0];h.setLiveKey(null);timeout.fn();start.resolve(true);await flush();
 check('A retired startup timeout cannot fail the new scope and a late enable is revoked',()=>{
  assert.equal(h.failures.length,0);assert(!h.clock.inspect().enabled);assert(h.calls.some(([,a])=>a.enabled===false));
 });
 h.clock.setPower(null,null);assert.equal(h.timers.size,0);release();
}
{
 const start=deferred(),options={start},h=clockHarness(options),release=h.clock.acquire();
 const old=h.clock.inspect().nonce;
 options.revision=2;delete options.start;start.resolve(false);await flush();
 check('Explicit startup refusal after a new publication retries once in the same admitted operation',()=>{
  const enables=h.calls.filter(([,a])=>a.enabled===true).map(([,a])=>a.powerPublicationRevision);
  assert.deepEqual(enables,[1,2]);assert.notEqual(h.clock.inspect().nonce,old);
  assert(h.clock.inspect().enabled);assert.equal(h.failures.length,0);assert.equal(h.timers.size,0);
 });
 options.revision=3;assert(await h.tick());
 check('A live HUD pulse does not re-enable on publication-only changes',()=>{
  assert.equal(h.calls.filter(([,a])=>a.enabled===true).length,2);
 });release();
}
{
 const start=deferred(),options={start},h=clockHarness(options),release=h.clock.acquire();
 options.revision=2;h.setLiveKey(null);start.resolve(false);await flush();
 check('Sleep admission loss forbids retry even with a newer publication',()=>{
  assert.equal(h.calls.filter(([,a])=>a.enabled===true).length,1);assert.equal(h.failures.length,0);
 });release();
}
{
 const start=deferred(),options={start},h=clockHarness(options),release=h.clock.acquire();
 options.revision=2;h.setNow(h.now()+3000);start.resolve(false);await flush();
 check('Explicit refusal after the original startup deadline cannot rearm',()=>{
  assert.equal(h.calls.filter(([,a])=>a.enabled===true).length,1);assert(h.clock.inspect().failed);
 });release();
}
{
 const first=deferred(),second=deferred(),options={start:first},h=clockHarness(options),release=h.clock.acquire();
 h.setNow(h.now()+2200);options.revision=2;options.start=second;first.resolve(false);await flush();
 check('The replacement enable gets only the remaining startup budget',()=>{
  assert.deepEqual([...h.timers.values()].map(t=>t.ms),[800]);
 });
 options.revision=3;second.resolve(false);await flush();
 check('Repeated publication churn cannot trigger a third enable',()=>{
  assert.deepEqual(h.calls.filter(([,a])=>a.enabled===true).map(([,a])=>a.powerPublicationRevision),[1,2]);
  assert.equal(h.failures.length,1);assert.equal(h.timers.size,0);
 });release();
}
{
 const start=deferred(),options={start},h=clockHarness(options),release=h.clock.acquire();
 options.revision=2;start.reject(new Error('missing transport receipt'));await flush();
 check('An ambiguous startup result cannot grant a new enable',()=>{
  assert.equal(h.calls.filter(([,a])=>a.enabled===true).length,1);assert.equal(h.failures.length,1);
 });release();
}
for(const delivery of ['broadcast','readback']){
 const confirmation=deferred();let signal,reads=0;
 const options={failStart:true,confirmPowerPublication(value){
  signal=value;++reads;
  value.addEventListener('abort',confirmation.resolve,{once:true});
  return confirmation.promise;
 }};
 const h=clockHarness(options),release=h.clock.acquire();await flush();
 assert.equal(reads,1);
 h.clock.observeReadyPublication();
 assert.equal(signal.aborted,false);
 h.setNow(h.now()+500);
 options.revision=2;
 options.failStart=false;
 if(delivery==='broadcast')h.clock.observeReadyPublication();
 else confirmation.resolve();
 await flush();
 check(`A newer Ready ${delivery} unblocks an older refused HUD enable`,()=>{
  assert.equal(signal.aborted,delivery==='broadcast');
  assert.deepEqual(h.calls.filter(([,args])=>args.enabled===true).map(([,args])=>args.powerPublicationRevision),[1,2]);
  assert.equal(reads,1);
  assert.equal(h.failures.length,0);
  assert.equal(h.clock.inspect().enabled,true);
 });
 confirmation.resolve();await flush();
 assert.equal(h.calls.filter(([,args])=>args.enabled===true).length,2);
 release();
}
{
 const confirmation=deferred();let signal,reads=0;
 const options={failStart:true,confirmPowerPublication(value){signal=value;++reads;return confirmation.promise;}};
 const h=clockHarness(options),release=h.clock.acquire();await flush();
 assert.equal(reads,1);assert.equal(signal.aborted,false);
 h.setNow(h.now()+3000);[...h.timers.values()][0].fn();
 options.revision=2;confirmation.resolve();await flush();
 check('A refused clock enable cancels its Ready read at the original deadline',()=>{
  assert.equal(signal.aborted,true);assert.equal(h.failures.length,1);
  assert.equal(h.calls.filter(([,args])=>args.enabled===true).length,1);
 });release();
}
{
 const confirmation=deferred();let signal;
 const options={failStart:true,confirmPowerPublication(value){signal=value;return confirmation.promise;}};
 const h=clockHarness(options),release=h.clock.acquire();await flush();
 h.clock.setPower(null,null);
 options.revision=2;confirmation.resolve();await flush();
 check('A successor sleep cancels the Ready read and rejects its late completion',()=>{
  assert.equal(signal.aborted,true);assert.equal(h.failures.length,0);assert.equal(h.timers.size,0);
  assert.equal(h.calls.filter(([,args])=>args.enabled===true).length,1);
 });release();
}
{
 const confirmation=deferred();let signal;
 const options={failStart:true,confirmPowerPublication(value){signal=value;return confirmation.promise;}};
 const h=clockHarness(options),release=h.clock.acquire();await flush();
 assert(await h.tick());assert.equal(signal.aborted,true);
 options.revision=2;confirmation.resolve();await flush();
 check('A timely native pulse retires the Ready confirmation without replacing its proven nonce',()=>{
  assert(h.clock.inspect().enabled);assert.equal(h.failures.length,0);assert.equal(h.timers.size,0);
  assert.equal(h.calls.filter(([,args])=>args.enabled===true).length,1);
 });release();
}
{
 let reads=0;
 const h=clockHarness({failStart:true,async confirmPowerPublication(){++reads;}}),release=h.clock.acquire();await flush();
 check('A confirmed unchanged publication settles the refusal without re-enabling the clock',()=>{
  assert.equal(reads,1);assert.equal(h.failures.length,1);
  assert.equal(h.calls.filter(([,args])=>args.enabled===true).length,1);
 });release();
}
{
 const h=clockHarness(),a=h.clock.acquire(),b=h.clock.acquire();await flush();
 check('Sample and pending-control leases share ONE native clock enable',()=>{assert.equal(h.clock.inspect().users,2);assert.equal(h.calls.filter(([c,a])=>a.enabled===true).length,1)});
 a();a();check('First/idempotent release cannot disable the other clock consumer',()=>{assert.equal(h.clock.inspect().users,1);assert(!h.calls.some(([c,a])=>a.enabled===false))});
 await h.tick();b();check('Last lease clears native clock, ACK/fallback state and rejects old ticks',()=>{assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0);assert.equal(h.calls.filter(([c,a])=>a.enabled===false).length,1);assert(!h.clock.accept({nonce:'native-control-clock-00000001',snapshot:null}))});
 h.clock.dispose();assert.throws(()=>h.clock.acquire());
}
{
 const start=deferred(),h=clockHarness({start}),release=h.clock.acquire();await flush();await h.tick();
 check('Nonce-bound tick proves a running clock when enable receipt is missing',()=>{assert(h.clock.inspect().enabled);assert.equal(h.failures.length,0)});
 release();start.resolve(true);await flush();check('Late enable receipt for released clock is explicitly revoked, not adopted',()=>{assert.equal(h.clock.inspect().users,0);assert(h.calls.filter(([c,a])=>a.enabled===false).length>=2);assert.equal(h.timers.size,0)});
}
{
 const start=deferred(),h=clockHarness({start}),old=h.clock.acquire(),oldNonce=h.clock.inspect().nonce;old();const live=h.clock.acquire(),liveNonce=h.clock.inspect().nonce;
 start.resolve(true);await flush();check('Old-generation enable/disable receipts cannot replace the new nonce',()=>{assert.notEqual(oldNonce,liveNonce);assert.equal(h.clock.inspect().nonce,liveNonce);assert(!h.clock.accept({nonce:oldNonce,snapshot:null}))});live();
}
{
 const h=clockHarness({failStart:true}),release=h.clock.acquire();await flush();
 check('Native enable failure fails once and cannot silently join a failed generation',()=>{assert.equal(h.failures.length,1);assert(h.clock.inspect().failed);assert.throws(()=>h.clock.acquire());assert.equal(h.timers.size,0)});release();
}
{
 const start=deferred(),h=clockHarness({start}),release=h.clock.acquire();await flush();assert(!await h.tick(3000));
 check('First native tick cannot revive startup beyond its deadline with browser timers suppressed',()=>{assert(h.clock.inspect().failed);assert.equal(h.failures.length,1)});release();start.resolve(true);await flush();
}
{
 const ack=deferred(),h=clockHarness({ack}),release=h.clock.acquire();await flush();await h.tick();await h.tick();await h.tick();assert(!await h.tick());
 check('Missing native ACK expires from native events, with at most one outstanding ACK',()=>{assert.equal(h.calls.filter(([c])=>c==='monitor.hudPulse.ack').length,1);assert.equal(h.failures.length,1);assert(h.clock.inspect().failed);assert.equal(h.timers.size,0)});
 ack.resolve(true);await flush();check('Late ACK cannot revive a failed clock',()=>assert(h.clock.inspect().failed));release();
}
{
 // Deliver successful replies first, without running the corresponding timers or another pulse.
 const observations=[];
 for(const stage of ['start','renew']){
  const pending=deferred(),h=clockHarness(stage==='start'?{start:pending}:{ack:pending}),release=h.clock.acquire();
  await flush();if(stage==='renew') assert(await h.tick());
  h.setNow(h.now()+3000);pending.resolve(true);await flush();
  const failed=h.clock.inspect().failed,timers=h.timers.size,disable=h.calls.filter(([c,a])=>c==='monitor.hudPulse.set'&&a.enabled===false).length;
  const pulses=h.pulses(),accepted=await h.tick(1);
  observations.push({stage,failed,timers,disable,accepted,extraPulses:h.pulses()-pulses});release();
 }
 check('Receipts delivered at the deadline cannot activate or renew the clock with browser timers suspended',()=>{
  assert.deepEqual(observations,['start','renew'].map(stage=>({stage,failed:true,timers:0,disable:1,accepted:false,extraPulses:0})));
 });
}
{
 const ack=deferred(),h=clockHarness({ack}),release=h.clock.acquire();await flush();assert(await h.tick());
 h.setNow(h.now()+2999);ack.resolve(true);await flush();
 check('A renewal received just before its deadline still permits the next pulse',()=>{assert(!h.clock.inspect().failed);assert.equal(h.timers.size,0)});
 assert(await h.tick(1));release();
}
{
 const start=deferred(),h=clockHarness({start}),release=h.clock.acquire();await flush();assert(await h.tick(1000));
 h.setNow(h.now()+2001);start.resolve(true);await flush();
 check('Late enable receipt does not revoke an already proven timely native pulse',()=>{assert(h.clock.inspect().enabled);assert(!h.clock.inspect().failed)});
 release();
}
{
 const h=clockHarness({failAck:true}),release=h.clock.acquire();await flush();await h.tick();check('Negative renewal reply fails the clock without requiring a browser timer',()=>assert.equal(h.failures.length,1));release();
}
{
 const h=clockHarness(),release=h.clock.acquire();await flush();const nonce=h.clock.inspect().nonce;
 check('Native terminal lease receipt fails only its own clock without a browser callback',()=>{assert.equal(h.clock.accept({nonce,snapshot:null,expired:true}),false);assert.equal(h.failures.length,1);assert(h.clock.inspect().failed)});
 h.clock.accept({nonce,snapshot:null,expired:true});check('Repeated terminal receipt cannot multiply failure callbacks',()=>assert.equal(h.failures.length,1));release();
 const replacement=h.clock.acquire();await flush();check('Old expiry cannot revoke a new lease generation',()=>{assert.equal(h.clock.accept({nonce,snapshot:null,expired:true}),false);assert(h.clock.inspect().enabled);assert(!h.clock.inspect().failed)});replacement();h.clock.dispose();
}
{
 const h=clockHarness({held:true}),drop=h.clock.acquire();await flush();
 check('Parked logical owners do not arm Native before first Ready',()=>{assert.equal(h.calls.length,0);assert.equal(h.clock.inspect().users,1);});
 h.clock.setPower([1,0,1],'first');await flush();const old=h.clock.inspect().nonce;
 h.clock.setPower([1,0,2],'notice-advanced');await flush();
 check('Merged Ready and a notice advance replace old transport without losing logical owners',()=>{
  assert.notEqual(h.clock.inspect().nonce,old);assert.equal(h.clock.inspect().users,1);
  assert(!h.clock.accept({nonce:old,snapshot:null,expired:true}));assert.equal(h.failures.length,0);
 });
 h.clock.setPower(null,null);drop();const starts=h.calls.filter(([c,a])=>a.enabled===true).length;
 h.clock.setPower([2,1,3],'wake');await flush();
 check('Last logical release during sleep prevents wake from rearming',()=>{assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0);assert.equal(h.calls.filter(([c,a])=>a.enabled===true).length,starts);});
}
if(!process.argv.includes('--pulse-only')){
{
 const now = 1700000000000;
 const subscriptions = [], reads = [], active = new Set();
 let rejectHardware = false;
 const software = {top:false, fps:false};
 const thermal = {top:true, fps:false};
 const tdp = {mode:'ac',status:'applied',watts:30,proof:'write-ack',revision:1,confirmedAt:now};
 const frame = tempC => ({schema:1, available:true, session:1, generation:1, seq:1,
   hwDown:false, top:{ts:now, tempC, cpuTempValid:true}});
 const source=m.createHudSampleSource({
   now:()=>now,
   subscribeSnapshot(push) {
     const subscription = {push, closed:false};
     subscriptions.push(subscription);
     return ()=>{subscription.closed=true;};
   },
   subscribeTdp(push) {push(tdp); return ()=>{};},
   readOnce() {const read=deferred(); reads.push(read); return read.promise;},
   acquire(need) {
     if (rejectHardware && need.top) throw Error('Hardware lease rejected');
     active.add(need);
     return ()=>active.delete(need);
   },
 });
 source.setDemand(software);
 const closeDesktop = source.acquire(), closeSteam = source.acquire();
 check('Clock and applied TDP share an output without touching the hardware snapshot',()=>{
   assert.equal(active.size,1);
   assert.equal(subscriptions.length,0);
   assert.equal(reads.length,0);
   assert.equal(source.sample().values.tdpLimit,30);
   assert.equal(typeof source.sample().values.clock,'string');
 });
 rejectHardware = true;
 check('Failed hardware activation retires its snapshot subscription and keeps software output',()=>{
   assert.throws(()=>source.setDemand(thermal), /Hardware lease rejected/);
   assert.equal(subscriptions.length,1);
   assert.equal(subscriptions[0].closed,true);
   assert.equal(reads.length,0);
   assert.equal(active.size,1);
   assert.equal(source.sample().values.tdpLimit,30);
 });
 rejectHardware = false;
 source.setDemand(thermal);
 subscriptions[1].push(frame(62));
 check('Selecting temperature opens one shared reader and displays an admitted value',()=>{
   assert.equal(reads.length,1);
   assert.equal(active.size,1);
   assert.equal(source.sample().values.cpuTemp,62);
 });
 source.setDemand(software);
 source.setDemand(thermal);
 subscriptions[1].push(frame(41));
 reads[0].resolve(frame(42));
 await flush();
 check('Old subscription callbacks and reads cannot seed a newly selected hardware channel',()=>{
   assert.equal(subscriptions[1].closed,true);
   assert.equal(reads.length,2);
   assert.equal(source.sample().values.cpuTemp,undefined);
   assert.equal(source.sample().values.tdpLimit,30);
 });
 subscriptions[2].push(frame(63));
 reads[1].resolve(frame(43));
 await flush();
 check('Current publish wins over its pending startup read and closes with the last carrier',()=>{
   assert.equal(source.sample().values.cpuTemp,63);
   closeDesktop();
   assert.equal(subscriptions[2].closed,false);
   closeSteam();
   assert.equal(subscriptions[2].closed,true);
   assert.equal(active.size,0);
 });
}

const game={appId:1091500,gameId:'1091500',browserGameId:'1091500',overlayTitle:'SP Overlay: 77/88/3',overlayPid:77,overlayBrowserId:88,ownerBrowserId:99,overlayBrowserType:3,overlayNativeAppId:1091500};
const peer={connection:'1',runId:'a'.repeat(32),connected:true};
function relayHarness(options={}) {
 let relay,demands=0,reads=0,samples=0;const frames=[];
 const h=clockHarness({pulse:()=>relay.advance(),failed:reason=>relay.clockUnavailable(reason),...options});
 const source=m.createHudSampleSource({now:h.now,subscribeSnapshot:()=>()=>{},subscribeTdp:()=>()=>{},readOnce:async()=>{reads++;return null},acquire:()=>{demands++;const release=h.clock.acquire();return()=>{demands--;release()}}});
 relay=m.createSteamHudRelay({externalClock:true,acquireClock:h.clock.acquire,now:h.now,session:()=> 'native-control-steam-000001',sample:()=>{samples++;return source.sample()},acquire:source.acquire,
  reply:async(c,f)=>{if(f.type==='hud')frames.push(f);return true},setTimer:(fn,ms)=>{const id=Symbol();h.timers.set(id,{fn,ms});return id},clearTimer:id=>h.timers.delete(id)});
 relay.connected(peer);relay.request({...peer,request:{command:'hud.status',runId:peer.runId,status:{capable:true,game,shown:options.previouslyShown===true,hiddenConfirmed:options.previouslyShown!==true,session:null,operation:0,reason:''}}});
 const ack=(frame,shown,hiddenConfirmed=!shown)=>relay.request({...peer,request:{command:'hud.ack',runId:peer.runId,ok:true,status:{capable:true,game,shown,hiddenConfirmed,session:frame.session,operation:frame.operation,reason:''}}});
 return {...h,relay,frames,ack,demands:()=>demands,reads:()=>reads,samples:()=>samples};
}
{
 const h=relayHarness({previouslyShown:true}),p=h.relay.setVisible(false,m.normalizeMonitorOutput());await flush();
 check('Hide-only Steam operation owns a native clock WITHOUT a sample/hardware lease',()=>{assert.equal(h.demands(),0);assert.equal(h.reads(),0);assert.equal(h.clock.inspect().users,1)});
 for(let i=0;i<12;i++)await h.tick();assert(!(await p).confirmed);
 check('Steam hide deadline expires with every browser callback suppressed and retains unknown state',()=>{assert(!h.relay.inspect().pending);assert.equal(h.relay.state(),'unknown');assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0);assert(h.frames.every(f=>!f.show))});h.relay.dispose();
}
{
 const h=relayHarness(),p=h.relay.setVisible(true,m.normalizeMonitorOutput());await flush();const first=h.frames[0];
 check('Show control and data share native tick; no second unified sensor demand is created',()=>{assert.equal(h.clock.inspect().users,2);assert.equal(h.demands(),1);assert.equal(h.reads(),1);assert.equal(h.calls.filter(([c,a])=>a.enabled===true).length,1)});
 for(let i=0;i<12;i++)await h.tick();assert(!(await p).confirmed);h.ack(first,true);
 check('Missing Steam show ACK revokes intent/data; late show ACK cannot claim visibility',()=>{assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,0);assert(!h.relay.inspect().confirmed);assert.equal(h.relay.state(),'unknown');assert.equal(h.frames.at(-1).show,false);assert.equal(h.timers.size,0)});h.relay.dispose();
}
{
 const h=relayHarness(),p=h.relay.setVisible(true,m.normalizeMonitorOutput());await flush();h.ack(h.frames[0],true);assert((await p).confirmed);
 check('Successful show releases only control clock while the single data lease keeps ticking',()=>{assert.equal(h.clock.inspect().users,1);assert.equal(h.demands(),1);assert.equal(h.timers.size,0)});
 const hiding=h.relay.setVisible(false,m.normalizeMonitorOutput());await flush();h.ack(h.frames.at(-1),false);assert((await hiding).confirmed);
 check('Confirmed Steam hide cleans the last clock and sample consumer',()=>{assert.equal(h.clock.inspect().users,0);assert.equal(h.demands(),0);assert.equal(h.timers.size,0)});h.relay.dispose();
}
{
 const h=relayHarness({previouslyShown:true});let desktopShows=0;const desktop={available:()=>true,visible:()=>false,setVisible:async show=>{if(show)desktopShows++;return {confirmed:true}}};
 const router=m.createHudCarrierRouter(h.relay,desktop),p=router.setVisible(true,m.normalizeMonitorOutput());await flush();for(let i=0;i<12;i++)await h.tick();assert(!(await p).confirmed);
 check('Unconfirmed Steam hide deadline cannot enable another carrier',()=>assert.equal(desktopShows,0));h.relay.dispose();
}
{
 const h=relayHarness({failStart:true}),p=h.relay.setVisible(true,m.normalizeMonitorOutput());await flush();assert(!(await p).confirmed);
 check('Clock enable failure fails a show promptly and releases data/control leases',()=>{assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0);assert(!h.relay.inspect().pending)});h.relay.dispose();
}
{
 const h=relayHarness(),p=h.relay.setVisible(true,m.normalizeMonitorOutput());await flush();h.relay.connected({...peer,connected:false});assert(!(await p).confirmed);
 check('Disconnect frees both pending control and data clock references',()=>{assert.equal(h.clock.inspect().users,0);assert.equal(h.demands(),0);assert.equal(h.timers.size,0)});h.relay.dispose();
}
for(const show of [true,false]){
 for(const elapsed of [11999,12000]){
  const h=relayHarness({previouslyShown:!show}),start=h.now();
  const p=h.relay.setVisible(show,m.normalizeMonitorOutput());await flush();const frame=h.frames.at(-1);
  h.setNow(start+elapsed);h.ack(frame,show);await flush();
  check(`Steam ${show?'show':'hide'} ACK at ${elapsed} ms respects absolute deadline without a timer`,()=>assert(!h.relay.inspect().pending));
  check(`Steam ${show?'show':'hide'} result at ${elapsed} ms matches its deadline`,()=>assert.equal(h.relay.state(),elapsed<12000?(show?'shown':'hidden'):'unknown'));
  assert.equal((await p).confirmed,elapsed<12000);
  if(elapsed===12000){
   h.ack(frame,false);h.ack(h.frames.at(-1),false);
   check(`Expired Steam ${show?'show':'hide'} ACKs cannot prove cleanup; independent status still can`,()=>{
    assert.equal(h.relay.state(),'unknown');assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0);
    h.relay.request({...peer,request:{command:'hud.status',runId:peer.runId,status:{capable:true,game,shown:false,hiddenConfirmed:true,session:null,operation:0,reason:''}}});
    assert.equal(h.relay.state(),'hidden');
   });
  }
  h.relay.dispose();
 }
}
{
 const h=relayHarness({previouslyShown:true}),gate=deferred(),start=h.now();let hold=false;
 const p=h.relay.setVisible(false,m.normalizeMonitorOutput(),()=>hold?gate.promise:true);await flush();
 hold=true;h.setNow(start+11999);h.ack(h.frames.at(-1),false);h.setNow(start+12000);gate.resolve(true);await flush();
 check('Steam hide ACK crossing deadline during async ownership check is rejected',()=>{assert(!h.relay.inspect().pending);assert.equal(h.relay.state(),'unknown')});
 assert(!(await p).confirmed);h.relay.dispose();
}
{
 const h=relayHarness(),gate=deferred(),start=h.now();let checks=0;
 const p=h.relay.setVisible(true,m.normalizeMonitorOutput(),()=>++checks===1?true:gate.promise);await flush();
 assert.equal(h.frames.length,0);h.setNow(start+12000);gate.resolve(true);await flush();
 check('Steam publish crossing deadline during async ownership check sends only revocation',()=>{
  assert(!h.relay.inspect().pending);assert.equal(h.demands(),0);assert.equal(h.samples(),0);assert.deepEqual(h.frames.map(f=>f.show),[false]);
 });
 assert(!(await p).confirmed);h.relay.dispose();
}
{
 const h=relayHarness({previouslyShown:true}),start=h.now();
 const first=h.relay.setVisible(false,m.normalizeMonitorOutput());await flush();const old=h.frames.at(-1);
 h.setNow(start+12000);h.relay.advance();assert(!(await first).confirmed);
 const retry=h.relay.setVisible(false,m.normalizeMonitorOutput());await flush();const fresh=h.frames.at(-1);
 h.ack(old,false);assert(h.relay.inspect().pending);h.ack(fresh,false);
 check('A fresh Steam hide can still confirm after the previous operation expired',()=>{assert.notEqual(old.operation,fresh.operation);assert.equal(h.relay.state(),'hidden')});
 assert((await retry).confirmed);h.relay.dispose();
}
{
 const h=relayHarness({previouslyShown:true}),start=h.now(),gate=deferred();let hold=false;
 const p=h.relay.setVisible(false,m.normalizeMonitorOutput(),()=>hold?gate.promise:true);await flush();
 hold=true;h.setNow(start+11999);h.relay.noteSteamPresence(false);h.setNow(start+12000);gate.resolve(true);await flush();
 check('Independent Steam absence proves hidden but cannot make a timed-out request succeed',()=>{assert(!h.relay.inspect().pending);assert.equal(h.relay.state(),'hidden');assert.equal(h.clock.inspect().users,0)});
 assert(!(await p).confirmed);h.relay.dispose();
}
for(const revived of [true,null]){
 const h=relayHarness({previouslyShown:true}),gate=deferred(),start=h.now();let hold=false,desktopShows=0;
 const desktop={available:()=>true,visible:()=>false,setVisible:async show=>{if(show)desktopShows++;return {confirmed:true}}};
 // Steam is not eligible as the destination, but its old popup still requires closure.
 const router=m.createHudCarrierRouter({...h.relay,available:()=>false},desktop);
 const p=router.setVisible(true,m.normalizeMonitorOutput(),()=>hold?gate.promise:true);await flush();
 assert(h.relay.inspect().pending);hold=true;h.relay.noteSteamPresence(false);h.relay.noteSteamPresence(revived);gate.resolve(true);await flush();
 check(`Old absence must not authorize desktop after Steam presence becomes ${revived}`,()=>{
  assert.equal(desktopShows,0,'retired Steam absence opened the desktop carrier');assert(h.relay.inspect().pending);assert.equal(h.relay.state(),'unknown');
 });
 h.setNow(start+12000);h.relay.advance();assert(!(await p).confirmed);assert.equal(desktopShows,0);h.relay.dispose();
}
{
 const h=relayHarness({previouslyShown:true}),old=deferred(),fresh=deferred();const gates=[];
 const p=h.relay.setVisible(false,m.normalizeMonitorOutput(),()=>gates.shift()??true);await flush();
 gates.push(old.promise,fresh.promise);h.relay.noteSteamPresence(false);h.relay.noteSteamPresence(true);h.relay.noteSteamPresence(false);
 old.resolve(false);await flush();
 check('A first Steam absence result cannot settle a second absence after revival',()=>assert(h.relay.inspect().pending));
 fresh.resolve(true);await flush();
 check('The current Steam absence can still prove closure before deadline',()=>{assert.equal(h.relay.state(),'hidden');assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0)});
 assert((await p).confirmed);h.relay.dispose();
}
for(const reopening of [true,false]){
 const h=relayHarness(),desktopGate=deferred();let holdDesktop=false,desktopShows=0;
 const desktop={available:()=>true,visible:()=>desktopShows>0,setVisible:async show=>{
  if(show){desktopShows++;return {confirmed:true}}return holdDesktop?desktopGate.promise:{confirmed:true};
 }};
 const router=m.createHudCarrierRouter(h.relay,desktop,'desktop-global');
 const opening=router.setVisible(true,m.normalizeMonitorOutput({ymccCarrier:'steam-preferred'}));await flush();
 h.ack(h.frames.at(-1),false);await flush();h.ack(h.frames.at(-1),true);assert((await opening).confirmed);assert.equal(router.active(),'steam');
 // The desktop hide is still pending after Steam has returned a good hide ACK.
 holdDesktop=true;
 const handoff=router.setVisible(true,m.normalizeMonitorOutput());await flush();h.ack(h.frames.at(-1),false);await flush();
 assert.equal(h.relay.state(),'hidden');
 if(reopening){h.relay.noteSteamPresence(false);h.relay.noteSteamPresence(true);assert.equal(h.relay.state(),'unknown');}
 desktopGate.resolve({confirmed:true});const ack=await handoff;
 check(`Desktop handoff requires Steam closure to remain current (${reopening?'lost':'held'})`,()=>{
  assert.equal(desktopShows,reopening?0:1);assert.equal(ack.confirmed,!reopening);
  if(reopening){assert.equal(router.state(),'unknown');assert.equal(router.active(),null);}
 });
 h.relay.dispose();
}
{
 const gate=deferred();let steamState='hidden',holdDesktop=false;
 const steam={available:()=>true,visible:()=>steamState!=='hidden',state:()=>steamState,setVisible:async show=>{steamState=show?'shown':'hidden';return {confirmed:true}}};
 const desktop={available:()=>true,visible:()=>false,setVisible:async()=>holdDesktop?gate.promise:{confirmed:true}};
 const router=m.createHudCarrierRouter(steam,desktop,'desktop-global'),prefs=m.normalizeMonitorOutput({ymccCarrier:'steam-preferred'});
 assert((await router.setVisible(true,prefs)).confirmed);holdDesktop=true;
 const closed=router.setVisible(false,prefs);await flush();assert.equal(steamState,'hidden');steamState='unknown';gate.resolve({confirmed:true});
 const ack=await closed;
 check('Close-all cannot confirm old carrier closure lost while the other hide is pending',()=>{assert(!ack.confirmed);assert.equal(router.state(),'unknown')});
}
for(const closureLost of [true,false]){
 const gate=deferred();let steamState='hidden',availabilityReads=0,desktopShows=0;
 const steam={available:()=>true,visible:()=>steamState!=='hidden',state:()=>steamState,setVisible:async show=>{steamState=show?'unknown':'hidden';return {confirmed:!show}}};
 const desktop={available:()=>{availabilityReads++;return gate.promise},visible:()=>false,setVisible:async show=>{if(show)desktopShows++;return {confirmed:true}}};
 const router=m.createHudCarrierRouter(steam,desktop,'desktop-global');
 const opened=router.setVisible(true,m.normalizeMonitorOutput({ymccCarrier:'steam-preferred'}));await flush();
 assert.equal(availabilityReads,1);assert.equal(steamState,'hidden');if(closureLost)steamState='unknown';gate.resolve(true);
 const ack=await opened;check(`Desktop fallback respects prior closure during availability wait (${closureLost?'lost':'held'})`,()=>{
  assert.equal(ack.confirmed,!closureLost);assert.equal(desktopShows,closureLost?0:1);
  if(closureLost)assert.equal(router.state(),'unknown');else assert.equal(router.active(),'desktop');
 });
}
{
 let steamCalls=0;const steam={available:()=>{steamCalls++;return true},visible:()=>true,state:()=>'unknown',setVisible:async()=>{steamCalls++;return {confirmed:false}}};
 const desktop={available:()=>true,visible:()=>false,setVisible:async()=>({confirmed:true})};
 const router=m.createHudCarrierRouter(steam,desktop,'desktop-global');
 const ack=await router.setVisible(true,m.normalizeMonitorOutput());check('Untouched Steam cannot veto the default desktop carrier',()=>{assert(ack.confirmed);assert.equal(steamCalls,0)});
}
function desktopHarness(options={}) {
 let owner,listener,demands=0;const nativeCalls=[];
 const h=clockHarness({pulse:()=>owner.advance(),failed:reason=>owner.clockUnavailable(reason),failStart:options.failStart});
 owner=m.createDesktopHudOwner({externalClock:true,acquireClock:h.clock.acquire,now:h.now,target:()=>({pid:100,processCreated:'123456789'}),nonce:()=> 'native-control-desktop-000001',sample:()=>m.hudFromUniformSnapshot(null,h.now()),acquire:()=>{demands++;const release=h.clock.acquire();return()=>{demands--;release()};},
  changed:()=>options.changed?.(owner),observe:cb=>{listener=cb;return()=>{listener=null}},setTimer:(fn,ms)=>{const id=Symbol();h.timers.set(id,{fn,ms});return id},clearTimer:id=>h.timers.delete(id),
  invoke:async(command,args)=>{nativeCalls.push([command,args]);if(command==='desktopHud.status')return options.status?.promise??{available:true,id:0};if(command==='desktopHud.create'){if(options.create)return options.create.promise;if(options.ready)listener('desktopHud.ready',{id:7,nonce:args.nonce});return {id:7,nonce:args.nonce};}if(command==='desktopHud.frame'){if(options.painted)queueMicrotask(()=>listener?.('desktopHud.painted',{id:7,nonce:args.nonce,seq:args.frame.seq}));return true;}if(command==='desktopHud.close')return options.close?.promise??true;throw Error('Unexpected '+command);}});
 return {...h,owner,nativeCalls,demands:()=>demands,send:(name,args={})=>listener?.(name,{id:7,nonce:'native-control-desktop-000001',...args})};
}
{
 const h=desktopHarness();assert(await h.owner.available());const p=h.owner.setVisible(true,m.normalizeMonitorOutput());await flush();
 check('Desktop create/ready handshake holds clock before it can acquire monitoring data',()=>{assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,1);assert(h.owner.inspect().opening)});
 for(let i=0;i<12;i++)await h.tick();assert(!(await p).confirmed);
 check('Missing desktop ready expires and closes exact native object with no browser timer',()=>{assert(h.nativeCalls.some(([c,a])=>c==='desktopHud.close'&&a.hudId===7));assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0);assert.equal(h.owner.state(),'hidden')});await h.owner.dispose();
}
{
 const create=deferred(),h=desktopHarness({create});assert(await h.owner.available());const p=h.owner.setVisible(true,m.normalizeMonitorOutput());await flush();for(let i=0;i<5;i++)await h.tick();assert(!(await p).confirmed);
 check('Missing native create RPC expires separately and retains in-flight creation uncertainty',()=>{assert(h.owner.inspect().creating);assert.equal(h.owner.state(),'unknown');assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,0)});
 create.resolve({id:23,nonce:'native-control-desktop-000001'});await flush();
 check('Late create receipt after native-clock timeout is reclaimed by exact id/nonce',()=>{assert(h.nativeCalls.some(([c,a])=>c==='desktopHud.close'&&a.hudId===23&&a.nonce==='native-control-desktop-000001'));assert.equal(h.owner.state(),'hidden');assert(!h.owner.inspect().creating);assert.equal(h.timers.size,0)});await h.owner.dispose();
}
{
 const close=deferred(),h=desktopHarness({ready:true,painted:true,close});assert(await h.owner.available());assert((await h.owner.setVisible(true,m.normalizeMonitorOutput())).confirmed);
 const p=h.owner.setVisible(false,m.normalizeMonitorOutput());await flush();const framesBeforeClose=h.nativeCalls.filter(([c])=>c==='desktopHud.frame').length;for(let i=0;i<5;i++)await h.tick();assert(!(await p).confirmed);h.send('desktopHud.painted',{seq:1});
 check('A closing desktop cannot renew frames or accept a late painted event',()=>{assert.equal(h.nativeCalls.filter(([c])=>c==='desktopHud.frame').length,framesBeforeClose);assert.equal(h.owner.state(),'unknown')});
 check('Missing desktop close RPC expires without allowing false hidden/other output',()=>{assert.equal(h.owner.state(),'unknown');assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0)});
 close.resolve(true);await flush();check('A retired close RPC cannot clear prior uncertainty',()=>assert.equal(h.owner.state(),'unknown'));
 h.send('desktopHud.closed',{id:8});assert.equal(h.owner.state(),'unknown');
 h.send('desktopHud.closed');check('Exact native closed event can safely clear prior uncertainty',()=>assert.equal(h.owner.state(),'hidden'));await h.owner.dispose();
}
{
 const status=deferred(),h=desktopHarness({status}),p=h.owner.available();await flush();for(let i=0;i<5;i++)await h.tick();assert.equal(await p,false);
 check('Missing native availability RPC also has a native-driven deadline without sensor acquisition',()=>{assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,0);assert.equal(h.owner.state(),'unknown');assert.equal(h.timers.size,0)});status.resolve({available:true,id:0});await flush();await h.owner.dispose();
}
{
 const h=desktopHarness({ready:true,painted:true});assert(await h.owner.available());assert((await h.owner.setVisible(true,m.normalizeMonitorOutput())).confirmed);
 for(let i=0;i<5;i++)await h.tick();
 check('Steady desktop frame ACKs do not multiply native clocks or leave control timers behind',()=>{assert.equal(h.demands(),1);assert.equal(h.clock.inspect().users,1);assert.equal(h.timers.size,0);assert.equal(h.owner.inspect().pendingCalls,0)});await h.owner.dispose();
 check('Owner disposal frees the final data/control clock references',()=>{assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0)});
}
{
 let invalidations=0;const h=desktopHarness({failStart:true,changed:owner=>{invalidations++;void owner.available();}});
 assert.equal(await h.owner.available(),false);await flush();
 check('Unavailable native clock does not self-invalidate availability into a retry/CPU loop',()=>{assert.equal(invalidations,0);assert.equal(h.calls.filter(([c,a])=>a.enabled===true).length,1);assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0)});await h.owner.dispose();
}
{
 const h=desktopHarness({ready:true,painted:true});assert(await h.owner.available());assert((await h.owner.setVisible(true,m.normalizeMonitorOutput())).confirmed);
 h.setAckFailure(true);await h.tick();
 check('Native clock renewal failure revokes steady desktop data and reclaims its exact window',()=>{assert.equal(h.demands(),0);assert.equal(h.clock.inspect().users,0);assert.equal(h.timers.size,0);assert.equal(h.owner.state(),'hidden');assert(h.nativeCalls.some(([c,a])=>c==='desktopHud.close'&&a.hudId===7))});await h.owner.dispose();
}
}
const host=fs.readFileSync('src/bridge/monitorHudHost.ts','utf8');
check('Host separates hardware demand from shared clock and retains late desktop IPC replies',()=>{assert(host.includes('acquireClock:clock.acquire'));assert(host.includes('source.users()>0'));assert(!host.includes('clockNonce'));assert(!/invoke:\(cmd,args\)=>invoke\(cmd,args as Record<string,unknown>,\{timeoutMs:5000\}\)/.test(host))});
let wakeIpc;
{
 const bundle=await build({stdin:{resolveDir:root,loader:'ts',contents:"export {createHudClock} from './src/bridge/monitorHudClock.ts';export {invoke,setLogSink} from './src/bridge/ipc.ts'"},bundle:true,format:'esm',platform:'node',write:false});
 const sent=[],log=[],timers=new Map(),failures=[];let receive,t=10000,id=0,wireNonce=0;
 const originalWindow=globalThis.window;
 globalThis.window={chrome:{webview:{postMessage:msg=>sent.push(msg),addEventListener:(type,fn)=>{assert.equal(type,'message');receive=fn;}}}};
 try{
  const wire=await importMonitorBundle(bundle,'hud-clock-wire');
  wire.setLogSink(entry=>log.push(entry));
  let liveKey='initial';
  const clock=wire.createHudClock({now:()=>t,publicationRevision:()=>3,currentPowerKey:()=>liveKey,nonce:()=> 'native-ipc-clock-'+String(++wireNonce).padStart(6,'0'),invoke:(cmd,args,signal)=>wire.invoke(cmd,args,signal?{signal}:undefined),
   setTimer:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clearTimer:key=>timers.delete(key),pulse:()=>{},failed:reason=>failures.push(reason)});
  clock.setPower([1,0,1],'initial');
  const release=clock.acquire();
  const respond=(msg,result)=>receive({data:{id:msg.id,result}});
  respond(sent.at(-1),true);await flush();
  const nonce=clock.inspect().nonce;
  const ackMessages=()=>sent.filter(x=>x.cmd==='monitor.hudPulse.ack');
  for(let i=0;i<300;i++){
   const count=ackMessages().length;t+=200;clock.accept({nonce,snapshot:null});
   if(ackMessages().length>count)respond(sent.at(-1),true);
   await flush();assert.equal(timers.size,0);
  }
  const healthy=ackMessages().length;
  assert.equal(healthy,60,'normal 200 ms pulses still acknowledge only once a second');
  const obsolete=[];
  for(let i=0;i<48;i++){
   const old=clock.inspect().nonce;t+=1000;clock.accept({nonce:old,snapshot:null});obsolete.push(sent.at(-1));
   assert.equal(obsolete.at(-1).cmd,'monitor.hudPulse.ack');
   liveKey=null;clock.setPower(null,null);assert.equal(clock.inspect().users,1);assert.equal(timers.size,0);
   assert(!clock.accept({nonce:old,snapshot:null}));
   const scope=[2+i,1,i+2];liveKey='ready-'+i;clock.setPower(scope,liveKey);
   const start=sent.at(-1);assert.notEqual(start.args.nonce,old);assert.deepEqual(start.args.powerScope,scope);assert.equal(start.args.powerPublicationRevision,3);
   clock.setPower(scope,'ready-'+i);assert.equal(sent.at(-1),start);
   respond(start,true);await flush();assert.equal(timers.size,0);
  }
  const canceled=()=>log.filter(x=>x.cmd==='monitor.hudPulse.ack'&&!x.ok&&x.error==='IPC request retired').length;
  assert.equal(canceled(),48,'production IPC must retire each replaced request before its reply');
  const entries=log.length;
  for(const msg of obsolete.reverse())respond(msg,false);
  await flush();assert.equal(log.length,entries,'late old IDs have been removed from the production bridge');assert.equal(failures.length,0);
  t+=1000;clock.accept({nonce:clock.inspect().nonce,snapshot:null});const inFlight=sent.at(-1);release();await flush();
  assert.equal(canceled(),49);assert.equal(timers.size,0);assert.equal(clock.inspect().users,0);
  const stoppedEntries=log.length;respond(inFlight,true);await flush();assert.equal(log.length,stoppedEntries);assert.equal(failures.length,0);
  for(const msg of sent.filter(x=>x.cmd==='monitor.hudPulse.set'&&!x.args.enabled))respond(msg,true);
  wakeIpc={healthyPulses:300,healthyAcks:healthy,wakeStorm:48,canceledAcks:canceled(),lateRepliesIgnored:obsolete.length+1,timersAfterStop:timers.size};
  check('Actual IPC rotates the transport at each power boundary and drops retired ACK IDs',()=>{});
 }finally{if(originalWindow===undefined)delete globalThis.window;else globalThis.window=originalWindow;}
}
const report={passed:cases.length,cases,wakeIpc,browserTimerCallbacksExecuted:1,cpuMeasured:false,hardwareTouched:false,actualNativeWindow:false,gameValidation:false,scope:process.argv.includes('--pulse-only')?'Production refcount clock and real IPC receiver on an inert WebView port; no carriers or hardware.':'Production refcount clock, relay/desktop/router/sample and separate real IPC receiver on an inert WebView port. Does not prove real minimized main-WebView, game mouse passthrough, or installation.'};
console.log('YMCC_HUD_CONTROL_CLOCK_RESULT '+JSON.stringify(report));
} finally {
 try { stop?.(); } finally {
  for(const [key,value] of Object.entries(previous))value===undefined?delete process.env[key]:process.env[key]=value;
 }
}
})(monitorMemoryTemp());
