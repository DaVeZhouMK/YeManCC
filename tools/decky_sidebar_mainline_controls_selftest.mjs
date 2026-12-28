// Latest mainline projection + intent adapter + shared bank patcher, with memory IO.
import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {root,validation,writeValidation} from './fixtures/decky_task_paths.mjs';
const {transformSync}=createRequire(path.join(root,'package.json'))('esbuild');
function load(file,modules={}){const module={exports:{}};vm.runInNewContext(transformSync(fs.readFileSync(path.join(root,file),'utf8'),{loader:'ts',format:'cjs'}).code,{module,exports:module.exports,structuredClone,require:n=>{assert(Object.hasOwn(modules,n),'Unexpected import '+n);return modules[n];}});return module.exports;}
const controls=load('src/bridge/performanceControls.ts'),model=load('decky-plugin/src/performanceModel.ts'),adapter=load('src/bridge/deckyPerformanceActions.ts',{'./performanceControls':controls,'../../decky-plugin/src/performanceModel':model});
const shared=load('src/bridge/powerLifecycleState.ts',{'./ipc':{}});
function fixture({side='ac',mode='auto',scope='global',hybrid=true}={}){
 const banks=controls.normalizeContinuousControls({ac:{tdp:20,tdpCeiling:35,mode},dc:{tdp:10,tdpCeiling:20,mode}});
 const snapshot={identity:{scope,side,exe:scope==='dedicated'?'game.exe':'',pid:scope==='dedicated'?123:0,processCreated:'birth',generation:4,revision:'saved-1'},controls:banks,side,bank:banks[side],hardwareMinimum:5,hardwareMaximum:35,hybrid,smtAvailable:true,hyperThreadMode:'default',configured:true};
 const power={phase:'ready',hardwareWritesAllowed:true,known:true,generation:4,suspendSerial:0,observedNotificationSequence:1,publicationRevision:1},hooks={};
 let updates=0,releases=0,submitted;
 const settlements=[];
 const actions=adapter.createPerformanceMirrorActions({allowed:()=>true,read:async()=>{hooks.read?.();return structuredClone(snapshot);},power:async()=>({...power}),acquire:()=>()=>{releases++;},update:async(identity,patch,admit,permit)=>{
  assert.equal(identity.side,snapshot.side);hooks.beforeUpdate?.();admit?.();submitted=permit?.wire;updates++;
  snapshot.controls[snapshot.side]=controls.patchContinuousBank(snapshot.bank,patch,snapshot.side);snapshot.bank=snapshot.controls[snapshot.side];
  return {...structuredClone(snapshot),tdpWriteReceipt:hooks.afterUpdate?.(patch)};
 },reportTdpSettled:async detail=>{settlements.push(detail);}});
 const context=()=>({generation:4,performancePowerPermit:shared.captureSharedPowerPublicationPermit(()=>power),checkpoint(){},controlAdmission:{performance:adapter.performanceMirrorSource(snapshot)}});
 return {view:()=>adapter.performanceMirrorView(snapshot,'1'),state:()=>snapshot,counts:()=>({updates,releases}),power,hooks,submitted:()=>submitted,execute:(patch,c=context())=>actions.execute({patch},c),context,settlements};
}
const cases=[];async function check(name,fn){await fn();cases.push(name);}
await check('automatic controls follow the current continuous mainline schema and retain shared core vocabulary',()=>{const f=fixture(),v=f.view();assert.equal(v.enabled,true);assert.deepEqual(Array.from(v.controls,c=>c.key),['tdp','mode','bias','saving','floatProtection','coreHigh','coreLow','coreSplit','hyperThreadMode']);assert.equal(v.controls.find(c=>c.key==='tdp').max,35);assert.deepEqual(Array.from(v.controls.find(c=>c.key==='coreHigh').choices,c=>c.data),Array.from(controls.CONTROL_CORE_OPTIONS,c=>c.value));assert(!v.controls.some(c=>/acMode|dcMode|tdpCeiling/.test(c.key)));});
for(const scope of ['global','dedicated'])for(const side of ['ac','dc'])await check('CPU guard mirrors only the current YMCC auto bank: '+scope+'/'+side,async()=>{
 const f=fixture({scope,side}),other=side==='ac'?'dc':'ac',original=JSON.stringify(f.state().controls[other]);
 const toggle=()=>f.view().controls.find(c=>c.key==='floatProtection');
 assert.equal(toggle().value,true);assert.equal(toggle().enabled,true);
 delete f.state().bank.auto.floatProtection;assert.equal(toggle().value,true);
 assert.equal(JSON.stringify(adapter.performanceMirrorPatch({floatProtection:true},f.view())),JSON.stringify({auto:{floatProtection:true}}));
 for(const enabled of [false,true,false]){
  const before=f.counts().updates;
  const reply=await f.execute({floatProtection:enabled});
  assert.equal(reply.saved,true);assert.equal(f.counts().updates,before+1);assert.equal(f.counts().releases,before+1);
  assert.equal(toggle().value,enabled);assert.equal(f.state().bank.auto.floatProtection,enabled);
  assert.equal(controls.normalizeContinuousControls(JSON.parse(JSON.stringify(f.state().controls)))[side].auto.floatProtection,enabled);
  assert.equal(JSON.stringify(f.state().controls[other]),original);assert.equal(f.settlements.length,0);
 }
});
await check('CPU guard cannot be newly enabled without headroom, but an existing preference can be turned off',async()=>{
 const f=fixture(),bank=f.state().bank;bank.auto.bias=0;bank.auto.floatProtection=false;
 assert.equal(controls.floatProtectionAvailable(bank),false);
 assert.equal(f.view().controls.find(c=>c.key==='floatProtection').enabled,false);
 await assert.rejects(f.execute({floatProtection:true}));assert.equal(f.counts().updates,0);
 bank.auto.floatProtection=true;
 assert.equal(f.view().controls.find(c=>c.key==='floatProtection').enabled,true);
 await f.execute({floatProtection:false});assert.equal(f.counts().updates,1);assert(!f.state().bank.auto.floatProtection);
});
await check('CPU guard rejects manual, invalid, stale profile and power requests before owner update',async()=>{
 const manual=fixture({mode:'manual'});await assert.rejects(manual.execute({floatProtection:true}));assert.equal(manual.counts().updates,0);
 const f=fixture();for(const value of [1,'true',null])await assert.rejects(f.execute({floatProtection:value}));
 const stale=f.context();f.state().identity.revision='saved-2';await assert.rejects(f.execute({floatProtection:true},stale),/SOURCE_CHANGED/);
 const prior=f.context();f.power.publicationRevision++;await assert.rejects(f.execute({floatProtection:true},prior),/POWER_NOT_READY/);
 assert.equal(f.counts().updates,0);
});
await check('manual mode exposes current frequency, unlimited, turbo, core and SMT controls',()=>{const f=fixture({mode:'manual',scope:'dedicated'}),v=f.view();assert.deepEqual(Array.from(v.controls,c=>c.key),['tdp','mode','powerScheme','frequencyMHz','aggressiveness','unlimited','turbo','coreMode','hyperThreadMode']);assert.equal(v.scope,'game');assert.equal(v.controls.find(c=>c.key==='hyperThreadMode').enabled,true);});
await check('one AC intent passes the real adapter and shared patcher while preserving the remembered DC bank',async()=>{const f=fixture(),dc=JSON.stringify(f.state().controls.dc);await f.execute({tdp:25,bias:65});assert.equal(f.state().bank.tdp,25);assert.equal(f.state().bank.auto.bias,65);assert.equal(JSON.stringify(f.state().controls.dc),dc);assert.equal(f.counts().updates,1);assert.equal(f.counts().releases,1);});
for(const scope of ['global','dedicated'])for(const mode of ['auto','manual'])for(const side of ['ac','dc'])await check('TDP selected value and original cap are isolated: '+scope+'/'+mode+'/'+side,async()=>{
 const f=fixture({scope,mode,side}),other=side==='ac'?'dc':'ac',unchanged=JSON.stringify(f.state().controls[other]);
 const maximum=f.view().controls.find(c=>c.key==='tdp').max;
 for(const watts of [Math.min(30,maximum),10,maximum]){const count=f.counts().updates;const reply=await f.execute({tdp:watts});assert.equal(f.state().bank.tdp,watts);assert.equal(f.state().bank.tdpCeiling,side==='ac'?35:20);assert.equal(f.counts().updates,count+1);assert.equal(reply.saved,true);assert.equal(reply.applied,false,'No hardware receipt cannot claim applied');assert.equal(reply.pending,true);assert.equal(JSON.stringify(f.state().controls[other]),unchanged);}
 const count=f.counts().updates;for(const patch of [{tdp:maximum+1},{tdpCeiling:maximum+1},{inactiveDcTdp:12},{tdp:NaN}])await assert.rejects(f.execute(patch));assert.equal(f.counts().updates,count);
});
await check('a DC intent preserves AC settings',async()=>{const f=fixture({side:'dc'}),ac=JSON.stringify(f.state().controls.ac);await f.execute({tdp:15});assert.equal(f.state().bank.tdp,15);assert.equal(JSON.stringify(f.state().controls.ac),ac);});
await check('manual frequency and turbo route to the original nested bank fields',async()=>{const f=fixture({mode:'manual'});await f.execute({frequencyMHz:4200,turbo:false});assert.equal(f.state().bank.manual.frequencyMHz,4200);assert.equal(f.state().bank.manual.turbo,false);});
await check('changing the owning config after admission rejects a slider intent before any update',async()=>{const f=fixture(),c=f.context();f.state().bank.tdp=21;f.state().identity.revision='saved-2';await assert.rejects(f.execute({tdp:25},c),/SOURCE_CHANGED/);assert.equal(f.counts().updates,0);assert.equal(f.counts().releases,1);});
await check('power recovery and generation changes reject old intents without writes',async()=>{for(const change of [{phase:'resuming'},{generation:5},{hardwareWritesAllowed:false}]){const f=fixture();Object.assign(f.power,change);await assert.rejects(f.execute({tdp:25}),/POWER_NOT_READY/);assert.equal(f.counts().updates,0);}});
await check('publication-only changes retire an intent during read or at the original owner boundary',async()=>{
 for(const stage of ['read','beforeUpdate']){const f=fixture();f.hooks[stage]=()=>{f.power.publicationRevision++;};
  await assert.rejects(f.execute({tdp:25}),/POWER_NOT_READY/);assert.equal(f.counts().updates,0);
  delete f.hooks[stage];await f.execute({tdp:25});assert.equal(f.counts().updates,1);assert.equal(f.submitted().powerPublicationRevision,2);
 }
});
await check('a retired receipt cannot acknowledge a previously completed Decky edit',async()=>{
 for(const patch of [{tdp:25},{bias:65}]){
  const f=fixture();
  f.hooks.afterUpdate=()=>{
   f.power.publicationRevision++;
   return patch.tdp===undefined?undefined:{ok:true,proof:'write-ack',requested:25,accepted:25};
  };
  // The bank has already committed. Its old hardware ACK cannot
  // authorize an applied result after the publication changes.
  const result=await f.execute(patch);
  assert.equal(result.saved,true);
  assert.equal(result.applied,false);
  assert.equal(result.pending,true);
  assert.deepEqual(f.counts(),{updates:1,releases:1});
  if(patch.tdp!==undefined){
   assert.equal(f.state().bank.tdp,25);
   assert.equal(f.settlements.length,1);
   assert.equal(f.settlements[0].outcome,'write-ack');
   assert.equal(f.settlements[0].generation,4);
  }else{
   assert.equal(f.state().bank.auto.bias,65);
   assert.equal(f.settlements.length,0);
  }
 }
});
await check('unsupported hybrid cores and out-of-range slider values never reach the owner',async()=>{const f=fixture({hybrid:false});assert.equal(f.view().controls.find(c=>c.key==='coreHigh').enabled,false);for(const patch of [{coreHigh:'littleOnly'},{tdp:36},{bias:53},{unknown:1}]){await assert.rejects(f.execute(patch));assert.equal(f.counts().updates,0);}});
for(const side of ['ac','dc'])for(const scope of ['global','dedicated']){
 await check('two missed suspend cycles invalidate the original '+scope+' '+side+' performance permit',async()=>{
  for(const boundary of ['read','beforeUpdate','afterUpdate']){
   const f=fixture({scope,side});
   const old=f.context(),target=side==='ac'?25:15,other=side==='ac'?'dc':'ac';
   const prior=structuredClone(f.state().controls);
   const committed=boundary==='afterUpdate';
   f.hooks[boundary]=()=>{
    // Ready before and after; the in-flight request did not see either suspension.
    f.power.suspendSerial+=2;f.power.observedNotificationSequence+=4;f.power.publicationRevision+=4;
    return {ok:true,proof:'write-ack',requested:target,accepted:target};
   };
   if(committed){
    const reply=await f.execute({tdp:target},old);
    assert.equal(reply.saved,true);assert.equal(reply.applied,false);assert.equal(reply.pending,true);
    assert.equal(f.state().bank.tdp,target);
    assert.equal(f.settlements.length,1);assert.equal(f.settlements[0].outcome,'write-ack');
   }else{
    await assert.rejects(f.execute({tdp:target},old),/POWER_NOT_READY/);
    assert.deepEqual(structuredClone(f.state().controls),prior);
    assert.equal(f.settlements.length,0);
   }
   delete f.hooks[boundary];
   await assert.rejects(f.execute({tdp:target},old),/POWER_NOT_READY/);
   assert.deepEqual(f.counts(),{updates:Number(committed),releases:1});
   f.hooks.afterUpdate=()=>({ok:true,proof:'write-ack',requested:target+1,accepted:target+1});
   const fresh=await f.execute({tdp:target+1});
   assert.equal(fresh.applied,true);
   assert.deepEqual(Array.from(f.submitted().powerScope),[4,2,5]);
   assert.equal(f.submitted().powerPublicationRevision,5);
   assert.deepEqual(f.counts(),{updates:Number(committed)+1,releases:2});
   assert.equal(f.settlements.length,Number(committed)+1);
   assert.deepEqual(structuredClone(f.state().controls[other]),prior[other]);
  }
 });
}
writeValidation(path.join(validation,'MAINLINE-CONTROLS-COMPATIBILITY.json'),JSON.stringify({status:'passed',cases:cases.length,results:cases,productionProjection:true,productionIntentAdapter:true,productionBankPatcher:true,physicalHardwareWrites:0},null,2)+'\n');console.log('Mainline control compatibility PASS '+cases.length);
