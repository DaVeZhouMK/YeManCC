import assert from 'node:assert/strict';
import {GameHaptics,GAME_HAPTIC_PATTERNS,type HapticPad}from '../src/gyroSimulation/haptics';
let count=0;async function test(name:string,fn:()=>Promise<void>|void){await fn();count++;console.log('PASS '+name);}
const tick=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
const ready={known:true,phase:'ready' as const,generation:2,suspendSerial:1,observedNotificationSequence:4,publicationRevision:8,hardwareWritesAllowed:true};
await test('Both games expose distinct finite vibration patterns',()=>{for(const name of ['shot','hit','reload','collision','landing','skid']as const){const p=GAME_HAPTIC_PATTERNS[name];assert.ok(p.strength>0&&p.strength<=1&&p.durationMs>0&&p.durationMs<=250);}assert.ok(GAME_HAPTIC_PATTERNS.collision.strength>GAME_HAPTIC_PATTERNS.skid.strength);});
await test('H5 routes actual dual-motor effects to the selected controller and resets on stop',async()=>{let time=0,resets=0;const effects:unknown[]=[];const pad:HapticPad={connected:true,vibrationActuator:{playEffect:async(type,args)=>{effects.push({type,args});return'complete';},reset:async()=>{resets++;}}};const h=new GameHaptics({native:false,invoke:async()=>{throw Error('H5 must not call native hardware');},pad:()=>pad,now:()=>time});h.pulse('shot');assert.equal(effects.length,0);await h.start();for(const event of ['shot','collision','collision']as const){time+=300;h.pulse(event);await tick();}assert.equal(effects.length,3);assert.ok(h.receipts.every(r=>r.accepted));h.stop();await tick();assert.equal(resets,1);time+=300;h.pulse('reload');assert.equal(effects.length,3);});
await test('Native dispatch includes the original power ticket and only finite positive pulses',async()=>{let time=0;const calls:{cmd:string;args:Record<string,unknown>}[]=[];const h=new GameHaptics({native:true,pad:()=>null,now:()=>time,power:()=>ready,invoke:async(cmd,args={})=>{calls.push({cmd,args});return cmd==='gamepad.feedbackCapabilities'?{vibrationAvailable:true}:{ok:true};}});await h.start();h.pulse('reload');await tick();time+=300;h.pulse('collision');await tick();h.stop();await tick();assert.deepEqual(calls.map(c=>c.cmd),['gamepad.feedbackCapabilities','gamepad.vibrate','gamepad.vibrate']);for(const {args} of calls.slice(1)){assert.ok(Number(args.durationMs)<=250&&Number(args.strength)>0);assert.deepEqual(args.powerScope,[2,1,4]);assert.equal(args.powerPublicationRevision,8);assert.equal(args.feedbackSource,'gyro-preview');}});
await test('Unsupported native or browser devices produce no vibration writes',async()=>{const calls:string[]=[];const n=new GameHaptics({native:true,pad:()=>null,now:()=>0,power:()=>ready,invoke:async cmd=>{calls.push(cmd);return{vibrationAvailable:false};}});await n.start();n.pulse('shot');await tick();assert.deepEqual(calls,['gamepad.feedbackCapabilities']);assert.equal(n.status,'unavailable');const b=new GameHaptics({native:false,pad:()=>null,now:()=>0,invoke:async()=>{throw Error('bad fallback');}});await b.start();b.pulse('reload');assert.equal(b.receipts.length,0);});
await test('Pulse rate is bounded and source disconnect prevents further effects',async()=>{let time=0,calls=0;const pad:HapticPad={connected:true,vibrationActuator:{playEffect:async()=>{calls++;return'complete';}}};const h=new GameHaptics({native:false,pad:()=>pad,now:()=>time,invoke:async()=>({})});await h.start();for(let i=0;i<40;i++){h.pulse('shot');await tick();time+=5;}assert.ok(calls<=4);pad.connected=false;time+=200;h.pulse('collision');assert.equal(h.status,'unavailable');const total=calls;h.dispose();time+=1000;h.pulse('landing');assert.equal(calls,total);});
await test('Preview owns only one shared power subscription and releases it on stop',async()=>{let opens=0,closes=0;const h=new GameHaptics({native:true,pad:()=>null,now:()=>0,power:()=>ready,observePower:()=>{opens++;return()=>{closes++;};},invoke:async()=>({vibrationAvailable:true})});await h.start();await h.start();h.stop();await h.start();h.dispose();h.stop();assert.deepEqual([opens,closes],[2,2]);});
await test('A pending capability check cannot re-enable vibration after the game closes',async()=>{let resolveCaps:(value:unknown)=>void=()=>{},writes=0;const pending=new Promise(resolve=>{resolveCaps=resolve;});const h=new GameHaptics({native:true,pad:()=>null,now:()=>0,power:()=>ready,invoke:async cmd=>{if(cmd==='gamepad.feedbackCapabilities')return pending;writes++;return{ok:true};}});const start=h.start();await tick();h.dispose();resolveCaps({vibrationAvailable:true});await start;h.pulse('collision');assert.equal(writes,0);});
await test('Synchronous browser errors and native rejection never break the game loop',async()=>{const h=new GameHaptics({native:false,now:()=>0,pad:()=>({connected:true,vibrationActuator:{playEffect:()=>{throw Error('not supported');}}}),invoke:async()=>({})});await h.start();assert.doesNotThrow(()=>h.pulse('collision'));await tick();assert.equal(h.status,'unavailable');const n=new GameHaptics({native:true,pad:()=>null,now:()=>0,power:()=>ready,invoke:async cmd=>{if(cmd==='gamepad.feedbackCapabilities')return{vibrationAvailable:true};throw Error('device lost');}});await n.start();n.pulse('shot');await tick();assert.equal(n.status,'unavailable');n.stop();await tick();});
await test('Late native receipt never emits an unowned zero after exit',async()=>{
 const calls:Record<string,unknown>[]=[];
 let resolvePulse!:(value:unknown)=>void;
 const pending=new Promise(resolve=>{resolvePulse=resolve;});
 const power={known:true,phase:'ready' as const,generation:2,suspendSerial:1,observedNotificationSequence:4,publicationRevision:8,hardwareWritesAllowed:true};
 const dependencies={native:true,pad:()=>null,now:()=>0,power:()=>power,invoke:async(cmd:string,args:Record<string,unknown>={})=>{
  if(cmd==='gamepad.feedbackCapabilities')return{vibrationAvailable:true};calls.push(args);return args.strength?pending:{ok:true};
 }};
 const h=new GameHaptics(dependencies);await h.start();h.pulse('shot');h.stop();resolvePulse({ok:true});await tick();
 assert.deepEqual(calls.map(x=>x.strength),[34]);
 assert.equal(h.receipts[0].accepted,false);
});
await test('Sleep denies writes, and late receipts do not renew admission or replay',async()=>{
 let power:ReturnType<NonNullable<import('../src/gyroSimulation/haptics').HapticDependencies['power']>>=null, now=0;
 const calls:Record<string,unknown>[]=[];
 let reconciles=0;
 let resolvePulse!:(value:unknown)=>void, changed!:()=>void;
 const h=new GameHaptics({native:true,pad:()=>null,now:()=>now,power:()=>power,observePower:cb=>{changed=cb;return()=>{};},reconcilePower:()=>{reconciles++;},invoke:async(cmd,args={})=>{
  if(cmd==='gamepad.feedbackCapabilities')return{vibrationAvailable:true};calls.push(args);return new Promise(resolve=>{resolvePulse=resolve;});
 }});
 await h.start();h.pulse('shot');assert.equal(calls.length,0);
 power={...ready};changed();await tick();h.pulse('shot');assert.equal(calls.length,1);
 power={...ready,phase:'suspended',publicationRevision:9,hardwareWritesAllowed:false};changed();now+=500;h.pulse('collision');
 resolvePulse({ok:true});await tick();assert.equal(h.receipts[0].accepted,false);assert.equal(calls.length,1);
 power={...ready,generation:3,suspendSerial:2,publicationRevision:10};changed();await tick();assert.equal(calls.length,1);
 h.pulse('collision');assert.equal(calls.length,2);assert.equal(calls[1].powerPublicationRevision,10);
 resolvePulse({ok:true});await tick();assert.equal(h.receipts[1].accepted,true);
 // Native observes the next sleep edge before the shared Ready changes.
 now+=500;h.pulse('shot');assert.equal(calls.length,3);
 resolvePulse({ok:false,attempted:false,reason:'power-transition'});await tick();
 assert.equal(reconciles,1,'request shared reconciliation after a Native power refusal');
 now+=10000;power={...power,admissionRevision:1};changed();h.pulse('shot');await tick();
 assert.equal(calls.length,3,'a delayed notice must not reopen the refused publication');
 h.stop();await h.start();h.pulse('shot');await tick();
 assert.equal(calls.length,3,'restarting the same preview must retain the refusal');
 power={...power,publicationRevision:11};changed();await tick();
 assert.equal(calls.length,3,'shared Ready must not replay skipped pulses');
 h.pulse('collision');assert.equal(calls.length,4);assert.equal(calls[3].powerPublicationRevision,11);
 resolvePulse({ok:true});await tick();assert.equal(h.receipts.at(-1)?.accepted,true);
});
await test('Late capability reply cannot overwrite fresh Ready or replay a skipped pulse',async()=>{
 let power={...ready}, changed!:()=>void;
 const reads:{args:Record<string,unknown>;resolve:(value:unknown)=>void}[]=[];
 const writes:Record<string,unknown>[]=[];
 const h=new GameHaptics({native:true,pad:()=>null,now:()=>500,power:()=>power,
  observePower:cb=>{changed=cb;return()=>{};},invoke:async(cmd,args={})=>{
   if(cmd==='gamepad.feedbackCapabilities')return new Promise(resolve=>reads.push({args,resolve}));
   writes.push(args);return{ok:true};
  }});
 const start=h.start();await tick();assert.equal(reads.length,1);
 power={...ready,publicationRevision:9};changed();changed();await tick();
 assert.deepEqual(reads.map(r=>r.args.powerPublicationRevision),[8,9]);
 h.pulse('shot');assert.equal(writes.length,0);
 reads[1].resolve({vibrationAvailable:true});await tick();
 reads[0].resolve({vibrationAvailable:false});await start;assert.equal(h.status,'ready');assert.equal(writes.length,0);
 h.pulse('shot');await tick();assert.equal(writes.length,1);assert.equal(writes[0].powerPublicationRevision,9);
 h.dispose();
});
console.log(`Game haptics selftest: ${count}/${count} passed`);
