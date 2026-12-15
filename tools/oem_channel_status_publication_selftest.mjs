import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {parse} from 'vue/compiler-sfc';
const read=f=>fs.readFileSync(new URL(`../${f}`,import.meta.url),'utf8');
function selected(text,names){
  const ast=ts.createSourceFile('extracted.ts',text,ts.ScriptTarget.Latest,true);
  const nodes=ast.statements.filter(n=>ts.isFunctionDeclaration(n)&&names.includes(n.name?.text));
  assert.equal(nodes.length,names.length,'exact functions');
  return nodes.map(n=>n.getText(ast).replace(/^export /,'')).join('\n');
}
const page=parse(read('src/views/ButtonMappingView.vue')).descriptor.scriptSetup.content;
const helpers=selected(read('src/bridge/powerLifecycleState.ts'),['isSharedPowerLifecycleAdmitted','sharedPowerWriteScope',
  'formatPowerOperationKey','sharedPowerOperationKey','captureSharedPowerPublicationPermit','isUiPowerReady','confirmSharedPowerPublication']);
const port=selected(page,['retireChannelRead','repairPhysicalChannelRead','readPhysicalChannelCapabilities']);
const ready=(publicationRevision=11)=>({known:true,phase:'ready',generation:4,suspendSerial:2,observedNotificationSequence:9,
  hardwareWritesAllowed:true,notificationPending:false,publicationRevision});
const good={supported:true,keys:[{backIndex:1,captureImplemented:true}]};
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
function fixture(){
  let power=ready(),nativePower,visible=true,reconciles=0;
  const calls=[], confirmations=[];
  let pendingConfirmation;
  const invoke=(command,args,options)=>{
    if(command==='power.lifecycle'){
      const fact=nativePower??power;
      confirmations.push({publication:fact.publicationRevision, signal:options.signal});
      const held=pendingConfirmation;
      pendingConfirmation=undefined;
      if(held){held.started.resolve();return held.receipt.promise;}
      return Promise.resolve(fact);
    }
    const terminal=Promise.withResolvers();calls.push({command,args,options,...terminal});return terminal.promise;
  };
  const runtime=new Function('getSharedPowerLifecycle','invoke','isUiVisible','requestSharedPowerLifecycleReconcile',ts.transpile(`
    let channelPower=getSharedPowerLifecycle(),channelPowerReady=true,channelStatusMounted=true,controllerActive=true,channelRead=null;
    let channelReadFailed=false,channelRepairSpent=false;
    const isNativeRuntime=true;
    const beginSharedPowerLifecycleReadback=()=>()=>{};
    const oemUsage={value:null},physicalBackButtons={value:null},physicalBackButtonsCaptured={value:null};
    const normalizeOemInputUsage = x => x?.kind === 'status' ? x : null;
    const normalizeOemKeysSnapshot = x => x;
    ${helpers}
    ${port}
    return { read:readPhysicalChannelCapabilities, retire:retireChannelRead, usage:oemUsage, count:physicalBackButtons,
      observe:value=>{channelPower=value;channelPowerReady=isUiPowerReady(value)}, catalog:(x)=>x,
      fail:()=>channelReadFailed };
  `, {target:ts.ScriptTarget.ES2022}))( ()=>power,invoke,()=>visible,()=>{++reconciles;});
  return {...runtime,calls,confirmations,holdConfirmation:()=>pendingConfirmation={started:Promise.withResolvers(),receipt:Promise.withResolvers()},advanceNative:()=>{nativePower=ready(12);},publish:p=>{power=p;runtime.observe(p);},hide:()=>{visible=false;},reconciles:()=>reconciles};
}
const cases=[];
async function test(name,run){await run(fixture());cases.push(name);}
await test('publication-only rollover cannot adopt late native usage',async f=>{
  const work=f.read(),old=f.calls[0];assert(old);f.publish(ready(12));old.resolve({kind:'status',...good});await work;
  assert.equal(f.usage.value,null,'stale OEM runtime usage crossed publication');assert.equal(f.count.value,null);
  const fresh=f.read(),call=f.calls.at(-1);assert.deepEqual(call.args,{powerScope:[4,2,9],powerPublicationRevision:12});
  call.resolve({kind:'status',...good});await fresh;assert.equal(f.count.value,1);
});
await test('expired status cannot start fallback catalog',async f=>{
  const work=f.read();f.publish(ready(12));f.calls[0].resolve(null);await flush();
  assert.equal(f.calls.length,1,'stale status cannot start its fallback in a new publication');await work;
});
await test('fallback catalog remains bound to the original status read',async f=>{
  const work=f.read();f.calls[0].resolve(null);await flush();const fallback=f.calls[1];assert.equal(fallback.command,'oem.keys.get');
  assert.deepEqual(fallback.args,{powerScope:[4,2,9],powerPublicationRevision:11});
  f.publish(ready(12));fallback.resolve(good);await work;assert.equal(f.count.value,null);
});
await test('retired read failure does not spend reconciliation in successor',async f=>{
  const work=f.read();f.publish(ready(12));f.calls[0].reject(Error('expired'));await work;
  assert.equal(f.reconciles(),0);assert.equal(f.fail(),false);
});
await test('hidden presentation cannot request or adopt live OEM usage',async f=>{
  const work=f.read();f.hide();f.calls[0].resolve({kind:'status',...good});await work;
  assert.equal(f.count.value,null);await f.read();assert.equal(f.calls.length,1);
});
await test('publication without hardware admission cannot start live read',async f=>{
  f.publish({...ready(12),hardwareWritesAllowed:false});await f.read();assert.equal(f.calls.length,0);
});
await test('Native denial does not fall back to reporting the static catalog as live',async f=>{
  const work=f.read();f.calls[0].resolve({ok:false,reason:'oem-status-power-transition'});await work;
  assert.equal(f.calls.length,1);assert.equal(f.count.value,null);assert.equal(f.reconciles(),1);
});
await test('OEM key observations belong to the original Ready publication', async () => {
  const source = selected(read('src/bridge/controllerFeatureStatus.ts'), ['oemObservationCurrent']);
  const current = new Function(ts.transpile(`${helpers}\n${source}\nreturn oemObservationCurrent;`))();
  const edge = {familyId:'gpd',route:'gpd-hid',inputReceiptPowerScope:[4,2,9],inputReceiptPowerPublicationRevision:11};
  assert.equal(current(edge, ready()), true);
  assert.equal(current(edge, ready(12)), false, 'an old key observation cannot update the current preview');
  assert.equal(current(edge, {...ready(),publicationAdmissionReused:true}), false);
  assert.equal(current({...edge,inputReceiptPowerPublicationRevision:12}, ready(12)), true);
  assert.equal(current(edge, {...ready(),suspendSerial:3}), false);
  assert.equal(current(edge, {...ready(),notificationPending:true}), false);
  assert.equal(current({...edge,inputReceiptPowerPublicationRevision:undefined}, ready()), true);
  assert.equal(current({...edge,inputReceiptPowerPublicationRevision:undefined}, {...ready(),publicationAdmissionReused:true}), false);
});
await test('an unseen power edge suppresses live usage',async f=>{
  const work=f.read();f.advanceNative();f.calls[0].resolve({kind:'status',...good});await work;
  assert.equal(f.usage.value,null);assert.equal(f.count.value,null);
});
await test('an unseen power edge stops catalog fallback or its result',async f=>{
  const work=f.read();f.advanceNative();f.calls[0].resolve(null);await flush();
  assert.equal(f.calls.length,1);await work;
});
await test('an unseen edge after catalog submission suppresses its result',async f=>{
  const work=f.read();f.calls[0].resolve(null);await flush();
  assert.equal(f.calls[1].command,'oem.keys.get');f.advanceNative();f.calls[1].resolve(good);await work;
  const signal=f.calls[0].options.signal;
  assert.equal(f.calls[1].options.signal,signal);
  assert.deepEqual(f.confirmations,[{publication:11,signal},{publication:12,signal}]);
  assert.equal(f.count.value,null);
});
await test('retiring an OEM read aborts its pending power confirmation',async f=>{
  const held=f.holdConfirmation();
  const old=f.read();
  f.calls[0].resolve({kind:'status',...good});
  await Promise.race([held.started.promise,old.then(()=>assert.fail('missing power confirmation'))]);
  const signal=f.calls[0].options.signal;
  assert.equal(f.confirmations[0].signal,signal);
  assert.equal(signal.aborted,false);
  f.retire();
  assert.equal(signal.aborted,true);
  held.receipt.resolve(ready());
  await old;
  assert.equal(f.usage.value,null);
  assert.equal(f.count.value,null);
  assert.equal(f.reconciles(),0);
  const fresh=f.read();
  assert.notEqual(f.calls[1].options.signal,signal);
  f.calls[1].resolve({kind:'status',...good});
  await fresh;
  assert.equal(f.count.value,1);
});
console.log(JSON.stringify({ok:true,cases,realDevices:0},null,2));
