// Execute the exact bundle emitted by the existing lifecycle consumer. Native
// replies/clock are the same memory boundary, with optional declared faults.
import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {createHash} from 'node:crypto';
import {createMemoryHost} from './memory-boundary.mjs';
const argv=process.argv.slice(2),opts=Object.fromEntries(Array.from({length:argv.length/2},(_,i)=>[argv[i*2],argv[i*2+1]]));
assert(argv.length%2===0&&opts['--unit-root']&&opts['--out']&&Object.keys(opts).every(k=>['--unit-root','--out','--expected-host-source'].includes(k)),'Use --unit-root CONSUMER_DIR --out FRESH_ABSOLUTE_DIR [--expected-host-source HISTORICAL_HOST_TS]');
const repo=path.resolve(import.meta.dirname,'../../../..'),unit=path.resolve(opts['--unit-root']),out=path.resolve(opts['--out']),sha=b=>createHash('sha256').update(b).digest('hex'),hash=f=>sha(fs.readFileSync(f)),read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const inside=(root,file)=>{const r=path.relative(root,file);return !r||!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep);};assert(path.isAbsolute(opts['--unit-root'])&&path.isAbsolute(opts['--out'])&&!inside(repo,out)&&!fs.existsSync(out)&&out!==path.parse(out).root);
const resultFile=path.join(unit,'result.json'),original=read(resultFile),bundleFile=path.join(unit,'actual-monitor-notice.bundle.js'),bundle=fs.readFileSync(bundleFile,'utf8');assert.equal(original.provenance.toolBinding.status,'VERIFIED');assert.equal(hash(bundleFile),original.provenance.bundleSha256);assert.equal(original.sourceDrift.length,0);assert.equal(original.counts.infrastructureFailures,0);
const sourcePins=Object.entries(original.sourceHashes).map(([relative,sha256])=>{const file=relative==='src/bridge/monitorNoticeHost.ts'&&opts['--expected-host-source']?path.resolve(opts['--expected-host-source']):path.join(repo,relative);assert.equal(hash(file),sha256,'BOUND_SOURCE_CHANGED '+file);return {path:file,sha256};});
const helper=path.join(import.meta.dirname,'memory-boundary.mjs'),entry=path.join(import.meta.dirname,'recovery-selftest.mjs'),pins=[...sourcePins,{path:resultFile,sha256:hash(resultFile)},{path:bundleFile,sha256:hash(bundleFile)},{path:helper,sha256:hash(helper)},{path:entry,sha256:hash(entry)}];fs.mkdirSync(out,{recursive:true});const cases=[];
const frames=e=>e.trace.filter(t=>t.type==='native.request'&&t.cmd==='monitorNotice.frame');
async function run(id,exercise,knownUnacknowledgedCreateGap=false,policy={}){const e=createMemoryHost(bundle,policy),row={id,passed:false};try{await exercise(e,row);row.passed=true;}catch(error){row.error=String(error.stack??error);}row.beforeStop=e.snapshot();e.stop();await e.lateReplies();await e.clock.advance(12000);row.afterProductStop=e.snapshot();if(knownUnacknowledgedCreateGap){row.nativeCleanupAccepted=false;row.knownGapRetained=true;if(row.afterProductStop.remainingOwnedResources.windows!==0){row.fixtureCleanupAfterVerdict=true;e.externalLoss('fixture cleanup only after no-duplicate verdict; native destruction remains unaccepted');}}else if(!Object.values(row.afterProductStop.remainingOwnedResources).every(n=>n===0)){row.passed=false;row.teardownError='OWNED_RESOURCES_NOT_ZERO';}row.traceFile=id+'.json';fs.writeFileSync(path.join(out,row.traceFile),JSON.stringify(e.trace,null,2)+'\n',{flag:'wx'});cases.push(row);}
for(const mode of ['suspend','merged-ready','scoped-hint']){
 let early,seen=0;
 await run('earlier-power-subscriber-cannot-send-an-old-frame-'+mode,async e=>{
  const ready={phase:'ready',generation:1,suspendSerial:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false};
  e.publishPowerSnapshot(ready);await e.ready();assert(e.health('before-boundary').recovered);
  early=()=>e.feedback();
  const next={...ready,suspendSerial:2,publicationRevision:3,observedNotificationSequence:2};
  if(mode==='scoped-hint')e.emit('power.resume-ready',{generation:1,readbackScope:{suspendSerial:2,notificationSequence:2}});
  else e.publishPowerSnapshot(mode==='suspend'?{...next,phase:'suspended',hardwareWritesAllowed:false}:next);
  assert.equal(seen,1,'early subscriber must run before the host');
  assert.equal(frames(e).length,0,'a cached newer boundary must fence frames from the old owner');
  e.publishPowerSnapshot({...next,publicationRevision:4});await e.clock.flush();
  assert(e.health('after-boundary').recovered);e.feedback();assert.equal(frames(e).length,1);
  e.host.update({...e.preferences,popupEnabled:false});e.feedback();assert.equal(frames(e).length,1);
 },false,{beforeHost:state=>{
  if(!early||!(mode==='scoped-hint'?state.scopeReadbackPending:state.publicationRevision===3&&state.suspendSerial===2))return;
  const send=early;early=undefined;++seen;send();
 },beforeHostOptions:{observeSuspendSerial:true}});
}
{
 let duringAbort;
 await run('status-retirement-cannot-resume-over-a-reentrant-newer-hold',async e=>{
  const first={phase:'ready',generation:1,suspendSerial:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false};
  const held={...first,phase:'suspended',generation:2,suspendSerial:2,inputReady:false,hardwareWritesAllowed:false,publicationRevision:4,observedNotificationSequence:3};
  e.publishPowerSnapshot(first);
  e.policy.decide=r=>r.cmd==='monitorNotice.status'?'hold':'success';
  await e.ready();assert.equal(e.count('monitorNotice.status'),1);
  let fired=0;
  duringAbort=()=>{duringAbort=undefined;++fired;e.publishPowerSnapshot(held);};
  e.publishPowerSnapshot({...first,publicationRevision:3,observedNotificationSequence:2});
  await e.clock.flush();
  assert.equal(fired,1);
  assert.equal(e.host.inspect().recovery.powerHeld,true,'a retired Ready callback cannot reopen the newer hold');
  assert.equal(e.host.inspect().recovery.powerGeneration,2);
  assert.equal(e.count('monitorNotice.status'),1);assert.equal(e.count('monitorNotice.create'),0);
  e.policy.decide=undefined;
  e.publishPowerSnapshot({...held,phase:'ready',hardwareWritesAllowed:true,publicationRevision:5,observedNotificationSequence:4});
  await e.clock.flush();assert(e.health('after-current-ready').recovered);
  assert.equal(e.count('monitorNotice.status'),2);assert.equal(e.count('monitorNotice.create'),1);
  await e.lateReplies();assert.equal(e.count('monitorNotice.create'),1);
 },false,{afterAbort:()=>duringAbort?.()});
}
await run('single-status-error-recovers-without-input-and-healthy-state-has-no-poll',async e=>{let left=1;e.policy.decide=r=>r.cmd==='monitorNotice.status'&&left-->0?'error':'success';await e.ready();assert.equal(e.count('monitorNotice.status'),1);await e.clock.advance(249);assert.equal(e.windows.size,0);await e.clock.advance(1);assert(e.health('after-auto-retry').recovered);assert.equal(e.count('monitorNotice.status'),2);const status=e.count('monitorNotice.status'),creates=e.count('monitorNotice.create');await e.clock.advance(30000);assert.equal(e.count('monitorNotice.status'),status);assert.equal(e.count('monitorNotice.create'),creates);assert.equal(e.clock.timers.size,0);assert.equal(frames(e).length,0);});
await run('external-loss-restores-owned-surface-without-feedback',async e=>{await e.ready();const old=e.host.inspect().owner;e.externalLoss();await e.clock.advance(249);assert.equal(e.windows.size,0);await e.clock.advance(1);assert(e.health('restored-without-input').recovered);assert.notEqual(e.host.inspect().owner.nonce,old.nonce);assert.equal(e.count('monitorNotice.create'),2);assert.equal(frames(e).length,0);});
await run('sleep-held-suppresses-input-and-current-commit-restores-health-once',async e=>{await e.ready();e.emit('power.pending',{generation:20});e.emit('power.suspending',{generation:20});e.externalLoss();const marker=e.trace.length;await e.clock.advance(5000);e.feedback();await e.api.presentUpdateReady('0.0.999');assert.equal(e.count('monitorNotice.create',marker),0);assert.equal(frames(e).length,0);e.nextGeneration();e.emit('power.resumed',{generation:21});await e.clock.flush();assert(e.health('current-generation-after-sleep').recovered);const status=e.count('monitorNotice.status');for(const [event,generation]of [['power.resumed',21],['power.pending',20],['power.resumed',20]])e.emit(event,{generation});await e.clock.advance(30000);assert.equal(e.count('monitorNotice.status'),status);assert.equal(e.host.inspect().recovery.powerHeld,false);assert.equal(e.host.inspect().recovery.committedGeneration,21);});
await run('same-and-old-power-generation-cannot-refill-exhausted-budget',async e=>{e.policy.available=false;await e.ready();await e.clock.advance(3000);assert.equal(e.count('monitorNotice.status'),3);e.emit('power.resumed',{generation:10});await e.clock.advance(3000);assert.equal(e.count('monitorNotice.status'),6);for(let i=0;i<20;i++){e.emit('power.resumed',{generation:10});e.emit('power.pending',{generation:9});e.emit('power.resumed',{generation:9});e.feedback();e.host.ready(e.preferences);e.host.update(e.preferences);await e.api.presentUpdateReady('0.0.999');await e.clock.flush();}await e.clock.advance(45000);assert.equal(e.count('monitorNotice.status'),6);assert.equal(e.host.inspect().recovery.attempts,3);assert.equal(e.host.inspect().recovery.scheduled,false);});
await run('only-explicit-off-to-on-refills-exhausted-unavailable-budget',async e=>{e.policy.available=false;await e.ready();await e.clock.advance(3000);assert.equal(e.count('monitorNotice.status'),3);e.host.update({...e.preferences,popupEnabled:false});e.policy.available=true;e.host.update(e.preferences);await e.clock.flush();assert(e.health('explicit-new-on').recovered);assert.equal(e.count('monitorNotice.status'),4);assert.equal(e.host.inspect().recovery.attempts,0);});
await run('feedback-burst-cannot-bypass-three-attempts-or-revive-exhaustion',async e=>{e.policy.decide=r=>r.cmd==='monitorNotice.status'?'error':'success';await e.ready();for(let i=0;i<100;i++){e.feedback();await e.clock.flush();await e.clock.advance(10);}await e.clock.advance(30000);const policy=e.host.inspect().recovery.policy;assert.equal(policy.maxAttempts,3);assert.deepEqual(Array.from(policy.retryDelaysMs),[250,1000]);assert.equal(e.count('monitorNotice.status'),3);assert.equal(e.host.inspect().recovery.attempts,3);assert.equal(e.clock.timers.size,0);assert.equal(frames(e).length,0);});
await run('stop-cancels-recovery-and-retired-timers-cannot-start-work',async e=>{e.policy.decide=r=>r.cmd==='monitorNotice.status'?'error':'success';await e.ready();assert(e.host.inspect().recovery.scheduled);e.stop();e.deliverRetiredTimers();e.deliverRetiredCallbacks();e.host.ready(e.preferences);e.host.update(e.preferences);await e.clock.advance(45000);assert.equal(e.count('monitorNotice.status'),1);assert.equal(e.count('monitorNotice.create'),0);assert.equal(e.clock.timers.size,0);});
await run('off-remains-off-through-retired-recovery-and-new-power-commit',async e=>{e.policy.decide=r=>r.cmd==='monitorNotice.status'?'error':'success';await e.ready();e.host.update({...e.preferences,popupEnabled:false});e.deliverRetiredTimers();e.emit('power.resumed',{generation:77});e.feedback();await e.clock.advance(45000);assert.equal(e.count('monitorNotice.status'),1);assert.equal(e.count('monitorNotice.create'),0);assert.equal(e.host.inspect().enabled,false);assert.equal(e.clock.timers.size,0);});
await run('native-fatal-budget-block-remains-until-explicit-new-on',async e=>{e.policy.available=false;e.policy.recoveryBlocked=true;await e.ready();await e.clock.advance(30000);assert.equal(e.count('monitorNotice.status'),1);assert.equal(e.count('monitorNotice.create'),0);e.policy.available=true;e.policy.recoveryBlocked=false;e.emit('power.resumed',{generation:99});e.feedback();await e.clock.advance(30000);assert.equal(e.count('monitorNotice.status'),1);assert.equal(e.count('monitorNotice.create'),0);e.host.update({...e.preferences,popupEnabled:false});e.host.update(e.preferences);await e.clock.flush();assert(e.health('explicitly-reenabled').recovered);});
await run('ready-after-create-ack-drains-current-presentation-once',async e=>{e.policy.deferReady=true;await e.ready();const owner=e.host.inspect().owner;assert(owner?.id>0&&!owner.ready);const value=e.feedback();await e.clock.flush();assert.equal(frames(e).length,0);e.windows.get(owner.id).ready=true;e.emit('monitorNotice.ready',{id:owner.id,nonce:owner.nonce});await e.clock.flush();assert.equal(frames(e).filter(t=>t.args.frame.feedback.id===value.id).length,1);assert(e.health('late-ready-confirmed').recovered);await e.clock.advance(20000);assert.equal(e.count('monitorNotice.create'),1);});
await run('missing-ready-is-bounded-and-each-known-window-is-closed',async e=>{e.policy.deferReady=true;await e.ready();await e.clock.advance(45000);assert.equal(e.count('monitorNotice.create'),3);assert.equal(e.count('monitorNotice.status'),3);assert.equal(e.windows.size,0);assert.equal(e.host.inspect().owner,null);assert.equal(e.host.inspect().recovery.attempts,3);assert.equal(e.clock.timers.size,0);e.feedback();await e.clock.flush();assert.equal(e.count('monitorNotice.create'),3);});
await run('late-cancelled-ready-deadline-cannot-retire-a-healthy-owner',async e=>{e.policy.deferReady=true;await e.ready();const owner=e.host.inspect().owner;e.windows.get(owner.id).ready=true;e.emit('monitorNotice.ready',{id:owner.id,nonce:owner.nonce});await e.clock.flush();e.deliverRetiredTimers();await e.clock.flush();assert(e.health('after-retired-deadline').recovered);assert.equal(e.count('monitorNotice.create'),1);assert.equal(e.count('monitorNotice.close'),0);});
await run('unacknowledged-create-retired-before-late-reply-and-next-lease-recovers',async(e,row)=>{e.policy.decide=r=>r.cmd==='monitorNotice.create'?'hold':'success';await e.ready();await e.clock.advance(10001);assert.equal(e.count('monitorNotice.create'),1);assert.equal(e.host.inspect().recovery.ambiguousCreate,false);assert.equal(e.host.inspect().cleanup.lastRetirement.resourcesDestroyed,true);assert.equal(e.operations.size,0);assert.equal(e.windows.size,0);e.policy.decide=undefined;await e.lateReplies();assert.equal(e.windows.size,0);assert(e.trace.some(t=>t.type==='native.lease.rejected-create'));await e.clock.advance(250);assert.equal(e.count('monitorNotice.create'),2);assert(e.health('new-lease-after-retirement').recovered);assert.equal(frames(e).length,0);row.originalUnknownCreateGapClosedByModeledNativeLease=true;});
await run('wrong-ready-cannot-reset-attempts-or-grant-owner-health',async e=>{e.policy.deferReady=true;await e.ready();const owner=e.host.inspect().owner;e.emit('monitorNotice.ready',{id:owner.id,nonce:'foreign-nonce'});e.emit('monitorNotice.ready',{id:owner.id+1,nonce:owner.nonce});await e.clock.flush();assert.equal(e.host.inspect().owner.ready,false);assert.equal(e.host.inspect().recovery.attempts,1);assert.equal(e.health('unverified-ready').recovered,false);e.windows.get(owner.id).ready=true;e.emit('monitorNotice.ready',{id:owner.id,nonce:owner.nonce});await e.clock.flush();assert.equal(e.host.inspect().recovery.attempts,0);assert(e.health('verified-ready').recovered);});
await run('enable-after-committed-wake-retries-older-retirement-first',async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(ready);await e.ready();const old=e.host.inspect().owner;assert(old?.ready);
 e.policy.decide=r=>['monitorNotice.close','monitorNotice.retire'].includes(r.cmd)?'error':'success';
 e.host.update({...e.preferences,popupEnabled:false});await e.clock.flush();
 assert.equal(e.host.inspect().recovery.ambiguousCreate,true);assert.equal(e.windows.size,1);
 assert.equal(e.count('monitorNotice.retire'),2);
 e.host.update(e.preferences);await e.clock.advance(1500);
 assert.equal(e.count('monitorNotice.retire'),2,'same-scope enable cannot refund the failed retirement');
 e.host.update({...e.preferences,popupEnabled:false});
 e.policy.decide=undefined;
 e.publishPowerSnapshot({...ready,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:3,observedNotificationSequence:2});
 e.publishPowerSnapshot({...ready,suspendSerial:2,publicationRevision:4,observedNotificationSequence:3});await e.clock.flush();
 assert.equal(e.count('monitorNotice.retire'),2,'OFF must not retry the debt on wake');
 assert.equal(e.count('monitorNotice.create'),1);
 e.host.update(e.preferences);await e.clock.advance(1000);
 assert.equal(e.count('monitorNotice.retire'),3,'enable must resume the exact debt eligible in this scope');
 const retire=e.trace.findIndex(t=>t.type==='native.lease.retired'&&t.leaseId===old.leaseId&&t.nonce===old.nonce);
 const newReserve=e.trace.findLastIndex(t=>t.type==='native.request'&&t.cmd==='monitorNotice.reserve');
 assert(retire>=0&&newReserve>retire,'the old lease must retire before a replacement is reserved');
 assert.equal(e.count('monitorNotice.create'),2);assert.equal(e.windows.size,1);
 assert(e.health('after-enabled-retirement').recovered);assert.equal(frames(e).length,0);
});
await run('power-invalidates-inflight-read-before-current-probe-creates',async e=>{
 e.policy.decide=r=>r.cmd==='monitorNotice.status'?'hold':'success';await e.ready();
 e.emit('power.pending',{generation:1});e.policy.decide=undefined;e.emit('power.resumed',{generation:2});await e.clock.flush();
 assert.equal(e.count('monitorNotice.status'),2);assert.equal(e.count('monitorNotice.create'),1);
 assert(e.health('current-status-before-old-reply').recovered);assert.equal(e.host.inspect().recovery.committedGeneration,2);
 assert.equal(e.operations.size,1);assert.equal(e.snapshot().remainingOwnedResources.pendingIpc,0);
 const current=e.host.inspect().owner;await e.lateReplies();
 assert.deepEqual(e.host.inspect().owner,current);assert.equal(e.count('monitorNotice.status'),2);assert.equal(e.count('monitorNotice.close'),0);
});
await run('surviving-ready-owner-is-checked-after-resume-without-recreation',async e=>{await e.ready();const owner=e.host.inspect().owner;e.emit('power.pending',{generation:1});e.emit('power.resumed',{generation:2});await e.clock.flush();assert.equal(e.count('monitorNotice.status'),2);assert.equal(e.count('monitorNotice.create'),1);assert.equal(e.host.inspect().owner.nonce,owner.nonce);assert(e.health('surviving-resource').recovered);});
await run('same-scope-hold-preserves-last-create-ready-deadline',async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:2,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(ready);e.policy.deferReady=true;await e.ready();
 await e.clock.advance(10000);await e.clock.advance(250);await e.clock.advance(10000);await e.clock.advance(1000);
 assert.equal(e.count('monitorNotice.create'),3);assert.equal(e.windows.size,1);
 const last=e.host.inspect().owner;assert(last&&!last.ready);
 const closes=e.count('monitorNotice.close');
 await e.clock.advance(1000);
 e.publishPowerSnapshot({...ready,phase:'resuming',hardwareWritesAllowed:false,publicationRevision:3,observedNotificationSequence:3});await e.clock.flush();
 assert.equal(e.host.inspect().recovery.readyWaitPending,false);
 await e.clock.advance(1000);
 e.publishPowerSnapshot({...ready,publicationRevision:4,observedNotificationSequence:4});await e.clock.flush();
 await e.clock.advance(7999);assert.equal(e.count('monitorNotice.close'),closes);
 await e.clock.advance(1);assert.equal(e.windows.size,0,'last acknowledged window must retire at its original deadline');
 assert.equal(e.count('monitorNotice.close'),closes+1);assert.equal(e.count('monitorNotice.create'),3);
 e.emit('monitorNotice.ready',{id:last.id,nonce:last.nonce});await e.clock.flush();assert.equal(e.host.inspect().owner,null);
 e.policy.deferReady=false;
 e.publishPowerSnapshot({...ready,suspendSerial:2,publicationRevision:5,observedNotificationSequence:5});await e.clock.flush();
 assert(e.health('next-committed-scope').recovered);assert.equal(e.count('monitorNotice.create'),4);
});
for(const reentrant of [false,true])await run(reentrant?'same-scope-readmission-replaces-inflight-status':'notification-sequence-replaces-only-inflight-status',async e=>{
 await e.ready();const owner=e.host.inspect().owner;
 const ready={phase:'ready',generation:2,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:3,observedNotificationSequence:3,notificationPending:false,suspendSerial:1};
 e.windows.get(owner.id).ready=false;
 e.policy.decide=r=>r.cmd==='monitorNotice.status'?'hold-notice-status':'success';
 e.publishPowerSnapshot(ready);await e.clock.flush();
 assert.equal(e.count('monitorNotice.status'),2);assert.equal(e.host.inspect().recovery.attempts,1);
 const stale=e.trace.findLast(t=>t.type==='native.request'&&t.cmd==='monitorNotice.status');
 e.windows.get(owner.id).ready=true;e.policy.decide=undefined;
 e.publishPowerSnapshot({...ready,publicationRevision:4});await e.clock.flush();
 assert.equal(e.count('monitorNotice.status'),2,'publication revision alone must leave the read alone');
 const current={...ready,publicationRevision:reentrant?6:5,observedNotificationSequence:reentrant?3:4};
 const before=e.api.getSharedPowerLifecycle();
 if(reentrant)e.publishPowerSnapshot({...ready,publicationRevision:5,hardwareWritesAllowed:false});
 else e.publishPowerSnapshot(current);
 await e.clock.flush();
 if(reentrant){
  const after=e.api.getSharedPowerLifecycle();
  assert.equal(after.publicationRevision,6);assert.equal(after.admissionRevision,before.admissionRevision+1);
  assert.equal(after.observedNotificationSequence,before.observedNotificationSequence);
 }
 const replacedBeforeReply=e.count('monitorNotice.status');
 const pendingBeforeReply=e.snapshot().remainingOwnedResources.pendingIpc;
 await e.lateReplies();
 assert.equal(e.trace.find(t=>t.type==='native.response'&&t.requestId===stale.requestId).result.ready,false);
 assert.equal(e.count('monitorNotice.close'),0,'late unhealthy status must not close the surviving owner');
 assert.equal(e.count('monitorNotice.reserve'),1);assert.equal(e.count('monitorNotice.create'),1);
 assert.equal(replacedBeforeReply,3);assert.equal(pendingBeforeReply,0);
 assert.deepEqual(e.host.inspect().owner,owner);assert(e.health('still-healthy-after-stale-status').recovered);
 e.publishPowerSnapshot({...current,publicationRevision:7,observedNotificationSequence:5});
 await e.clock.advance(30000);assert.equal(e.count('monitorNotice.status'),3,'sequence-only changes must not probe an idle healthy owner');
},false,reentrant?{beforeHost:(state,publish)=>{
 if(state.publicationRevision===5&&state.hardwareWritesAllowed===false)publish({...state,publicationRevision:6,hardwareWritesAllowed:true});
}}:{});
for(const sameScope of [false,true])await run(sameScope?'publication-revision-retires-a-reservation-before-it-can-create':'notification-sequence-retires-a-reservation-before-it-can-create',async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(ready);
 e.policy.decide=r=>r.cmd==='monitorNotice.reserve'?'hold':'success';
 await e.ready();
 const original=e.trace.find(t=>t.type==='native.request'&&t.cmd==='monitorNotice.reserve');
 assert(original);assert.equal(e.count('monitorNotice.create'),0);
 const current={...ready,publicationRevision:3,observedNotificationSequence:sameScope?1:2};
 e.publishPowerSnapshot(current);await e.clock.flush();
 assert.equal(e.count('monitorNotice.reserve'),1,'a pending reservation owns its result until it settles');
 e.policy.decide=undefined;await e.lateReplies();
 assert.equal(e.count('monitorNotice.create'),0,'the old reservation must not create under the new notification scope');
 const retire=e.trace.find(t=>t.type==='native.request'&&t.cmd==='monitorNotice.retire');
 const receipt=e.trace.find(t=>t.type==='native.response'&&t.requestId===original.requestId);
 assert.equal(retire?.args.leaseId,receipt?.result.leaseId);
 assert.equal(retire?.args.nonce,original.args.nonce);
 await e.clock.advance(250);
 assert.equal(e.count('monitorNotice.reserve'),2);assert.equal(e.count('monitorNotice.create'),1);
 if(sameScope){
  assert.deepEqual(original.args.powerScope,[1,1,1]);assert.equal(original.args.powerPublicationRevision,2);
  const create=e.trace.find(t=>t.type==='native.request'&&t.cmd==='monitorNotice.create');
  assert.deepEqual(create.args.powerScope,[1,1,1]);assert.equal(create.args.powerPublicationRevision,3);
  e.feedback();await e.clock.flush();
  assert.equal(frames(e).at(-1)?.args.powerPublicationRevision,3);
 }
 assert(e.health('fresh-owner-after-exact-reservation-retirement').recovered);
 assert.notEqual(e.host.inspect().owner.nonce,original.args.nonce);
 e.publishPowerSnapshot({...current,publicationRevision:4});await e.clock.advance(30000);
 assert.equal(e.count('monitorNotice.reserve'),2);assert.equal(e.count('monitorNotice.create'),1);
});
for(const mode of ['recover','supersede-again','off','suspend','unconfirmed'])await run('final-reservation-interrupted-by-public-notice-'+mode,async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 let failures=2;
 e.publishPowerSnapshot(ready);
 e.policy.decide=r=>r.cmd==='monitorNotice.status'&&failures-->0?'error':r.cmd==='monitorNotice.reserve'?'hold':'success';
 await e.ready();await e.clock.advance(250);await e.clock.advance(1000);
 assert.equal(e.count('monitorNotice.status'),3);assert.equal(e.count('monitorNotice.reserve'),1);
 const current={...ready,publicationRevision:3,observedNotificationSequence:2};
 e.publishPowerSnapshot(current);await e.clock.flush();
 assert.equal(e.count('monitorNotice.create'),0);
 if(mode==='off')e.host.update({...e.preferences,popupEnabled:false});
 if(mode==='suspend')e.publishPowerSnapshot({...current,phase:'suspended',hardwareWritesAllowed:false,publicationRevision:4,observedNotificationSequence:3,suspendSerial:2});
 if(mode!=='supersede-again')e.policy.decide=undefined;
 if(mode==='unconfirmed')e.policy.decide=r=>r.cmd==='monitorNotice.retire'?'error':'success';
 await e.lateReplies();
 assert.equal(e.count('monitorNotice.retire'),mode==='unconfirmed'?2:1);assert.equal(e.count('monitorNotice.create'),0);
 await e.clock.advance(3000);
 if(mode==='recover'){
  assert.equal(e.count('monitorNotice.create'),1,'the final attempt must continue after its exact unused reservation is retired');
  const retired=e.trace.findIndex(t=>t.type==='ipc.complete'&&t.cmd==='monitorNotice.retire'&&t.result?.leaseRetired===true);
  const secondReserve=e.trace.findLastIndex(t=>t.type==='native.request'&&t.cmd==='monitorNotice.reserve');
  assert(retired>=0&&retired<secondReserve,'confirmed retirement must precede the replacement');
  assert(e.health('current-owner-after-final-reservation-retirement').recovered);
 }else if(mode==='supersede-again'){
  assert.equal(e.count('monitorNotice.reserve'),2,'one replacement is allowed');
  e.publishPowerSnapshot({...current,publicationRevision:4,observedNotificationSequence:3});await e.clock.flush();
  e.policy.decide=undefined;await e.lateReplies();
  assert.equal(e.count('monitorNotice.retire'),2);
 }
 e.publishPowerSnapshot({...current,publicationRevision:5,observedNotificationSequence:4},{store:mode!=='suspend'});await e.clock.advance(30000);
 assert.equal(e.count('monitorNotice.reserve'),mode==='recover'||mode==='supersede-again'?2:1);
 if(mode==='unconfirmed')e.policy.decide=undefined;
 assert.equal(e.count('monitorNotice.create'),mode==='recover'?1:0);
 const recovery=e.host.inspect().recovery;
 assert.equal(recovery.scheduled,false);assert.equal(recovery.readyWaitPending,false);
 if(mode==='suspend')assert.equal(recovery.powerHeld,true);
 else assert.equal(e.clock.timers.size,0);
});
for(const mode of ['receipt-first','ready-first','off'])await run('final-reservation-crosses-same-scope-hold-'+mode,async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 let failures=2;
 e.publishPowerSnapshot(ready);
 e.policy.decide=r=>r.cmd==='monitorNotice.status'&&failures-->0?'error':r.cmd==='monitorNotice.reserve'?'hold':'success';
 await e.ready();await e.clock.advance(250);await e.clock.advance(1000);
 assert.equal(e.count('monitorNotice.reserve'),1);
 e.publishPowerSnapshot({...ready,notificationPending:true,publicationRevision:3});await e.clock.flush();
 assert.equal(e.host.inspect().recovery.powerHeld,true);
 if(mode==='off')e.host.update({...e.preferences,popupEnabled:false});
 e.policy.decide=undefined;
 if(mode!=='ready-first'){
  await e.lateReplies();
  assert.equal(e.count('monitorNotice.retire'),1);
  assert.equal(e.count('monitorNotice.create'),0);
 }
 const current={...ready,publicationRevision:4};
 e.publishPowerSnapshot(current);await e.clock.flush();
 if(mode==='ready-first'){assert.equal(e.count('monitorNotice.create'),0);await e.lateReplies();}
 await e.clock.advance(3000);
 assert.equal(e.count('monitorNotice.create'),mode==='off'?0:1,'the returned final reservation must allow current Ready to continue once');
 if(mode!=='off')assert(e.health('current-owner-after-same-scope-reauthorization').recovered);
 e.publishPowerSnapshot({...current,publicationRevision:5});await e.clock.advance(30000);
 assert.equal(e.count('monitorNotice.reserve'),mode==='off'?1:2);
});
await run('coalesced-same-generation-ready-retires-old-status-and-probes-once',async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:0};
 let failures=2;
 e.publishPowerSnapshot(ready);e.policy.decide=r=>r.cmd!=='monitorNotice.status'?'success':failures-->0?'error':'hold';
 await e.ready();await e.clock.advance(250);await e.clock.advance(1000);
 assert.equal(e.count('monitorNotice.status'),3);assert.equal(e.host.inspect().recovery.attempts,3);
 const wake={...ready,publicationRevision:3,suspendSerial:1};e.publishPowerSnapshot(wake);
 e.publishPowerSnapshot({...wake,publicationRevision:4});
 e.publishPowerSnapshot({...ready,publicationRevision:5},{store:false});
 await e.clock.flush();
 assert.equal(e.count('monitorNotice.status'),4);assert.equal(e.count('monitorNotice.create'),0);
 assert.equal(e.host.inspect().opening,true);assert.equal(e.host.inspect().recovery.attempts,1);
 assert.equal(e.snapshot().remainingOwnedResources.pendingIpc,1);assert.equal(e.operations.size,2);
 e.policy.decide=undefined;await e.lateReplies();await e.clock.flush();
 const commands=e.trace.filter(t=>t.type==='native.request'&&['monitorNotice.status','monitorNotice.reserve','monitorNotice.create'].includes(t.cmd)).map(t=>t.cmd);
 assert.deepEqual(commands,[...Array(4).fill('monitorNotice.status'),'monitorNotice.reserve','monitorNotice.create']);
 assert(e.health('after-coalesced-current-probe').recovered);
 await e.clock.advance(30000);assert.equal(e.count('monitorNotice.status'),4);assert.equal(e.count('monitorNotice.create'),1);
});
for(const mode of ['success','failed'])await run('wake-exhausted-status-requests-shared-confirmation-'+mode,async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(ready);await e.ready();await e.clock.flush();
 assert(e.health('before-wake').recovered);
 const initialStatus=e.count('monitorNotice.status'),initialCreate=e.count('monitorNotice.create');
 e.publishPowerSnapshot({...ready,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:3,observedNotificationSequence:2});
 let statuses=0;
 e.policy.decide=r=>r.cmd==='monitorNotice.status'&&(++statuses<=3||mode==='failed')?'error':'success';
 e.publishPowerSnapshot({...ready,suspendSerial:2,publicationRevision:4,observedNotificationSequence:3});
 await e.clock.flush();await e.clock.advance(250);await e.clock.advance(1000);await e.clock.flush();
 assert.equal(e.count('monitorNotice.status'),initialStatus+4,'wake must request one shared confirmation without a foreground hint');
 assert.equal(e.count('monitorNotice.create'),initialCreate+Number(mode==='success'));
 if(mode==='success')assert(e.health('recovered-in-background').recovered);
 await e.clock.advance(30000);
 assert.equal(e.count('monitorNotice.status'),initialStatus+4,'exhausted renewal must not poll');
});
for(const mode of ['success','failed','off','later'])await run('confirmed-ready-rechecks-exhausted-read-only-status-'+mode,async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(ready);
 e.policy.decide=r=>r.cmd==='monitorNotice.status'?'error':'success';
 await e.ready();await e.clock.advance(250);await e.clock.advance(1000);
 assert.equal(e.count('monitorNotice.status'),3);assert.equal(e.count('monitorNotice.reserve'),0);
 if(mode==='success')e.policy.decide=undefined;
 if(mode==='off')e.host.update({...e.preferences,popupEnabled:false});
 const readsBeforeHint=e.count('power.lifecycle');
 const traceBeforeHint=e.trace.length;
 e.emitRaw('power.resumed',{generation:1});await e.clock.flush();
 assert.equal(e.count('power.lifecycle'),readsBeforeHint+1);
 assert.deepEqual(e.trace.slice(traceBeforeHint).filter(row=>row.type==='native.power.read').map(row=>row.snapshot),[ready]);
 assert.equal(e.count('monitorNotice.status'),mode==='off'?3:4,'a confirmed current Ready can recheck only the exhausted read');
 assert.equal(e.count('monitorNotice.create'),mode==='success'?1:0);
 if(mode==='later'){
  await e.clock.advance(30000);
  assert.equal(e.count('monitorNotice.status'),4,'no new confirmation means no additional attempt');
  const reads=e.count('power.lifecycle');
  e.policy.decide=undefined;
  e.emit('window.shown');await e.clock.flush();
  assert.equal(e.count('power.lifecycle'),reads+1,'a new shared read must confirm the same scope');
  assert.equal(e.count('monitorNotice.status'),5,'a later confirmed Ready must repair another lost read');
  assert(e.health('after-later-confirmation').recovered);
  e.emit('window.shown');await e.clock.advance(30000);
  assert.equal(e.count('monitorNotice.status'),5);
  assert.equal(e.count('monitorNotice.reserve'),1);assert.equal(e.count('monitorNotice.create'),1);
 }else{
  const priorDecision=e.policy.decide;
  e.policy.decide=r=>r.cmd==='power.lifecycle'?'hold-power-read':priorDecision?.(r);
  const readsBeforePendingHint=e.count('power.lifecycle');
  const traceBeforePendingHint=e.trace.length;
  e.emitRaw('power.resuming',{generation:1});await e.clock.flush();
  assert.equal(e.count('power.lifecycle'),readsBeforePendingHint+1,'the legacy hint may request a current read');
  await e.clock.advance(30000);
  assert.equal(e.trace.slice(traceBeforePendingHint).filter(row=>row.type==='native.power.read').length,0,'held public reads cannot confirm Ready');
  assert.equal(e.count('monitorNotice.status'),mode==='off'?3:4,'a legacy Resuming hint without a confirmed read cannot renew the attempt');
  if(mode==='success')assert(e.health('after-confirmed-status').recovered);
 }
});
for(const mode of ['timeout','off','new-hold','success'])await run('confirmed-ready-during-final-status-'+mode,async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(ready);
 let statuses=0;
 e.policy.decide=r=>r.cmd!=='monitorNotice.status'?'success':++statuses<3?'error':statuses===3?'hold':'success';
 await e.ready();await e.clock.advance(250);await e.clock.advance(1000);
 assert.equal(statuses,3);assert.equal(e.count('monitorNotice.reserve'),0);
 const reads=e.count('power.lifecycle');
 e.emit('window.shown');await e.clock.flush();
 assert.equal(e.count('power.lifecycle'),reads+1,'the shared source must confirm the same scope');
 assert.equal(statuses,3,'confirmation cannot overlap the current status read');
 if(mode==='off')e.host.update({...e.preferences,popupEnabled:false});
 if(mode==='new-hold')e.publishPowerSnapshot({...ready,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:3,observedNotificationSequence:2});
 if(mode==='success')await e.lateReplies();
 await e.clock.advance(3001);
 const recovered=mode==='timeout'||mode==='success';
 assert.equal(statuses,mode==='timeout'?4:3,'only a current final timeout can use the retained confirmation');
 if(recovered)assert(e.health('after-retained-ready').recovered);
 await e.lateReplies();e.emit('window.shown');await e.clock.advance(30000);
 assert.equal(statuses,mode==='timeout'?4:3);assert.equal(e.count('monitorNotice.reserve'),recovered?1:0);assert.equal(e.count('monitorNotice.create'),recovered?1:0);
});
for(const mode of ['timeout','off','new-hold','new-notice','success'])await run('confirmed-ready-before-final-status-'+mode,async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(ready);
 let statuses=0;
 e.policy.decide=r=>r.cmd!=='monitorNotice.status'?'success':++statuses<3?'error':statuses===3&&mode!=='success'?'hold':'success';
 await e.ready();await e.clock.advance(250);
 assert.equal(statuses,2);assert(e.host.inspect().recovery.scheduled);
 const reads=e.count('power.lifecycle');
 e.emit('window.shown');await e.clock.flush();
 assert.equal(e.count('power.lifecycle'),reads+1);
 assert.equal(statuses,2,'confirmation cannot skip the last scheduled read');
 if(mode==='off')e.host.update({...e.preferences,popupEnabled:false});
 if(mode==='new-hold')e.publishPowerSnapshot({...ready,phase:'suspended',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:3,observedNotificationSequence:2});
 if(mode==='new-notice')e.publishPowerSnapshot({...ready,publicationRevision:3,observedNotificationSequence:2});
 await e.clock.advance(4001);
 const recovered=mode==='timeout'||mode==='success';
 const expected=mode==='timeout'?4:mode==='success'||mode==='new-notice'?3:2;
 assert.equal(statuses,expected,'only a current final timeout can consume the queued confirmation');
 if(recovered)assert(e.health('after-queued-confirmation').recovered);
 await e.lateReplies();await e.clock.advance(30000);
 assert.equal(statuses,expected);assert.equal(e.count('monitorNotice.reserve'),Number(recovered));
 assert.equal(e.count('monitorNotice.create'),Number(recovered));
});
await run('exhausted-notice-restarts-on-a-new-committed-suspend-scope',async e=>{
 const original={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(original);
 e.policy.decide=r=>r.cmd==='monitorNotice.status'?'error':'success';
 await e.ready();await e.clock.advance(250);await e.clock.advance(1000);
 assert.equal(e.count('monitorNotice.status'),3);assert.equal(e.host.inspect().recovery.attempts,3);
 e.policy.decide=undefined;
 e.publishPowerSnapshot({...original,publicationRevision:3,observedNotificationSequence:2});await e.clock.flush();
 assert.equal(e.count('monitorNotice.status'),3,'notification alone cannot refund exhausted attempts');
 const next={...original,publicationRevision:4,observedNotificationSequence:3,suspendSerial:2};
 e.publishPowerSnapshot(next);await e.clock.flush();
 assert.equal(e.count('monitorNotice.status'),4,'a real next suspend scope must recover after exhaustion');
 assert.equal(e.count('monitorNotice.create'),1);assert(e.health('fresh-committed-suspend-scope').recovered);
 e.publishPowerSnapshot({...next,publicationRevision:5});
 e.publishPowerSnapshot({...original,publicationRevision:6},{store:false});
 await e.clock.advance(30000);assert.equal(e.count('monitorNotice.status'),4);assert.equal(e.count('monitorNotice.create'),1);
 e.host.update({...e.preferences,popupEnabled:false});await e.clock.flush();
 e.publishPowerSnapshot({...next,publicationRevision:7,observedNotificationSequence:4,suspendSerial:3});await e.clock.flush();
 assert.equal(e.count('monitorNotice.create'),1,'OFF stays OFF across a new committed scope');
});
for(const delivery of ['queued-create','lost-create-reply'])await run('new-ready-retires-pending-create-before-its-deadline-'+delivery,async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(ready);
 e.policy.decide=r=>r.cmd==='monitorNotice.create'?(delivery==='queued-create'?'hold':'hold-notice-create-reply'):'success';
 await e.ready();const original=e.host.inspect().owner;
 assert(original?.leaseId>0&&original.id===0);
 const create=e.trace.find(t=>t.type==='native.request'&&t.cmd==='monitorNotice.create');assert(create);
 e.publishPowerSnapshot({...ready,publicationRevision:3,observedNotificationSequence:2});await e.clock.flush();
 assert.equal(e.count('monitorNotice.retire'),0,'notification-only Ready does not revoke a posted lease');
 assert.equal(e.count('monitorNotice.create'),1);
 e.policy.decide=undefined;
 // The committed Ready can coalesce the new suspend. Native sends no closed event.
 e.publishPowerSnapshot({...ready,suspendSerial:2,publicationRevision:4,observedNotificationSequence:3});
 await e.clock.advance(1000);
 const retired=e.trace.filter(t=>t.type==='native.request'&&t.cmd==='monitorNotice.retire');
 assert.equal(retired.length,1,'new Ready must retire the old Create without waiting for its 10s reply deadline');
 assert.deepEqual(retired[0].args,{leaseId:original.leaseId,nonce:original.nonce});
 const receipt=e.trace.findIndex(t=>t.type==='native.response'&&t.requestId===retired[0].requestId&&t.result?.leaseRetired&&t.result?.resourcesDestroyed&&t.result?.ownedOnly);
 const nextReserve=e.trace.findLastIndex(t=>t.type==='native.request'&&t.cmd==='monitorNotice.reserve');
 assert(receipt>=0&&nextReserve>receipt,'replacement reservation must follow the exact old retirement receipt');
 assert.equal(e.trace.filter(t=>t.type==='native.response'&&t.requestId===create.requestId).length,0);
 assert(e.health('current-notice-before-old-create-deadline').recovered);
 const current=e.host.inspect().owner;assert.notEqual(current.leaseId,original.leaseId);
 await e.lateReplies();await e.clock.advance(30000);
 assert.deepEqual(e.host.inspect().owner,current);
 assert.equal(e.count('monitorNotice.reserve'),2);assert.equal(e.count('monitorNotice.create'),2);assert.equal(frames(e).length,0);
});
for(const mode of ['current-ready','new-hold','off'])await run('sleep-crossed-create-timeout-retires-original-lease-'+mode,async e=>{
 const initial={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 e.publishPowerSnapshot(initial);
 e.policy.decide=r=>r.cmd==='monitorNotice.create'?'hold':'success';
 await e.ready();const original=e.host.inspect().owner;
 assert(original?.leaseId>0&&original.id===0);assert.equal(e.count('monitorNotice.create'),1);
 const suspended={...initial,phase:'suspending',hardwareWritesAllowed:false,suspendSerial:2,publicationRevision:3,observedNotificationSequence:2};
 const ready={...initial,suspendSerial:2,publicationRevision:4,observedNotificationSequence:3};
 e.publishPowerSnapshot(suspended);await e.clock.flush();
 assert.equal(e.count('monitorNotice.reserve'),1,'closed admission must not replace the already-posted create');
 e.policy.decide=r=>mode!=='current-ready'&&r.cmd==='monitorNotice.retire'?'hold':'success';
 await e.clock.advance(10001);
 const retire=e.trace.find(t=>t.type==='native.request'&&t.cmd==='monitorNotice.retire');
 assert(retire,'superseded Create timeout must retire its exact native lease');
 assert.equal(retire.args.leaseId,original.leaseId);assert.equal(retire.args.nonce,original.nonce);
 assert.equal(e.count('monitorNotice.reserve'),1,'old lease retirement still precedes any replacement');
 if(mode!=='current-ready')e.publishPowerSnapshot(ready);
 if(mode==='new-hold')e.publishPowerSnapshot({...suspended,suspendSerial:3,publicationRevision:5,observedNotificationSequence:4});
 if(mode==='off')e.host.update({...e.preferences,popupEnabled:false});
 e.policy.decide=undefined;await e.lateReplies();await e.clock.flush();
 assert.equal(e.windows.size,0,'late old completion must not retain a window');
 assert.equal(e.host.inspect().recovery.ambiguousCreate,false);
 if(mode==='current-ready'){
  e.publishPowerSnapshot(ready);
  await e.clock.advance(250);assert(e.health('after-original-lease-retired').recovered);
 }else{
  e.publishPowerSnapshot({...ready,publicationRevision:6},{store:false});
  await e.clock.advance(2000);assert.equal(e.count('monitorNotice.create'),1,'new hold or OFF blocks replacement');
  e.publishPowerSnapshot({...ready,suspendSerial:3,publicationRevision:7,observedNotificationSequence:5});await e.clock.flush();
  if(mode==='new-hold')assert(e.health('after-next-ready').recovered);
 }
 const expected=mode==='off'?1:2;
 assert.equal(e.count('monitorNotice.reserve'),expected);assert.equal(e.count('monitorNotice.create'),expected);
 if(expected===2)assert.notEqual(e.host.inspect().owner.leaseId,original.leaseId);
 await e.clock.advance(30000);assert.equal(e.count('monitorNotice.create'),expected);assert.equal(frames(e).length,0);
});
for(const mode of ['current-ready','off','newer-hold'])await run('closed-before-create-reply-retires-the-posted-lease-'+mode,async e=>{
 const ready={phase:'ready',generation:1,known:true,inputReady:true,hardwareWritesAllowed:true,publicationRevision:2,observedNotificationSequence:1,notificationPending:false,suspendSerial:1};
 const held={...ready,phase:'suspended',generation:2,inputReady:false,hardwareWritesAllowed:false,publicationRevision:3,observedNotificationSequence:2,suspendSerial:2};
 const wake={...ready,generation:2,publicationRevision:4,observedNotificationSequence:3,suspendSerial:2};
 e.publishPowerSnapshot(ready);
 e.policy.decide=r=>r.cmd==='monitorNotice.create'?'hold-notice-create-reply':'success';
 await e.ready();
 const owner=e.host.inspect().owner;
 assert.equal(owner?.id,0);assert.equal(e.windows.size,1);assert.equal(e.count('monitorNotice.create'),1);
 const operation=[...e.operations.values()].find(r=>r.cmd==='monitorNotice.create');assert(operation);
 e.publishPowerSnapshot(held);e.externalLoss('native owner closed before Create reply',true);
 e.policy.decide=undefined;
 if(mode==='off')e.host.update({...e.preferences,popupEnabled:false});
 if(mode==='newer-hold'){
  e.publishPowerSnapshot({...held,generation:3,publicationRevision:5,observedNotificationSequence:4,suspendSerial:3});
  e.publishPowerSnapshot(wake,{store:false});
 }else e.publishPowerSnapshot(wake);
 // Keep the original success reply withheld even beyond its IPC deadline.
 await e.clock.advance(12000);
 assert.equal(e.host.inspect().recovery.ambiguousCreate,false,'early closed must not leave an unowned Create timeout debt');
 const retired=e.trace.filter(t=>t.type==='native.request'&&t.cmd==='monitorNotice.retire'&&t.args.leaseId===owner.leaseId);
 assert.equal(retired.length,1);assert.equal(retired[0].args.nonce,owner.nonce);
 const receipt=e.trace.find(t=>t.type==='native.response'&&t.requestId===retired[0].requestId);
 assert(receipt?.result?.leaseRetired&&receipt.result.resourcesDestroyed&&receipt.result.ownedOnly);
 assert.equal(e.trace.filter(t=>t.type==='native.response'&&t.requestId===operation.id).length,0,'old Create ACK is still withheld');
 assert.equal(e.count('monitorNotice.create'),mode==='current-ready'?2:1);
 if(mode==='newer-hold'){
  e.publishPowerSnapshot({...wake,generation:3,publicationRevision:6,observedNotificationSequence:5,suspendSerial:3});
  await e.clock.flush();
 }
 if(mode!=='off'){
  const current=e.host.inspect().owner;
  assert(e.health('current-owner-after-early-close').recovered);
  assert.notEqual(current.leaseId,owner.leaseId);
  const replacement=e.trace.findIndex(t=>t.type==='native.lease.reserved'&&t.leaseId===current.leaseId);
  assert(replacement>e.trace.indexOf(receipt),'replacement must follow confirmed retirement of the original lease');
 }
 const before=e.host.inspect().owner;
 await e.lateReplies();await e.clock.advance(30000);
 assert.deepEqual(e.host.inspect().owner,before);
 assert.equal(e.count('monitorNotice.reserve'),mode==='off'?1:2);
 assert.equal(e.count('monitorNotice.create'),mode==='off'?1:2);
 assert.equal(frames(e).length,0);
});
for(const pin of pins)assert.equal(hash(pin.path),pin.sha256,'INPUT_CHANGED_DURING_RECOVERY_CONTROLS '+pin.path);
const result={at:new Date().toISOString(),status:cases.every(c=>c.passed)?'PASS':'FAIL',cases,counts:{cases:cases.length,passed:cases.filter(c=>c.passed).length,failed:cases.filter(c=>!c.passed).length},pins,originalToolBindingVerified:true,exactConsumerBundleRecompiled:false,explicitHistoricalHostControl:!!opts['--expected-host-source'],boundary:{actualUnrewrittenHostAndIpcBundle:true,webviewAndClockMemoryOnly:true,nativeCarrierExecuted:false,realWebView2DestructionRemainsUnverified:true,installedApplicationControlled:false,manualSleepAcceptanceReady:false,wholeGoalComplete:false}};fs.writeFileSync(out+'/result.json',JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({status:result.status,counts:result.counts,failedIds:cases.filter(c=>!c.passed).map(c=>c.id),out}));if(result.status!=='PASS')process.exitCode=1;
