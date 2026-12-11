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
  'formatPowerOperationKey','sharedPowerOperationKey','captureSharedPowerPublicationPermit','isUiPowerReady']);
const port=selected(page,['retireChannelRead','repairPhysicalChannelRead','readPhysicalChannelCapabilities']);
const ready=(publicationRevision=11)=>({known:true,phase:'ready',generation:4,suspendSerial:2,observedNotificationSequence:9,
  hardwareWritesAllowed:true,notificationPending:false,publicationRevision});
const good={supported:true,keys:[{backIndex:1,captureImplemented:true}]};
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
function fixture(){
  let power=ready(),visible=true,reconciles=0;
  const calls=[];
  const invoke=(command,args,options)=>{const terminal=Promise.withResolvers();calls.push({command,args,options,...terminal});return terminal.promise;};
  const runtime=new Function('getSharedPowerLifecycle','invoke','isUiVisible','requestSharedPowerLifecycleReconcile',ts.transpile(`
    let channelPower=getSharedPowerLifecycle(),channelPowerReady=true,channelStatusMounted=true,controllerActive=true,channelRead=null;
    let channelReadFailed=false,channelRepairSpent=false;
    const isNativeRuntime=true;
    const oemUsage={value:null},physicalBackButtons={value:null},physicalBackButtonsCaptured={value:null};
    const normalizeOemInputUsage = x => x?.kind === 'status' ? x : null;
    const normalizeOemKeysSnapshot = x => x;
    ${helpers}
    ${port}
    return { read:readPhysicalChannelCapabilities, retire:retireChannelRead, usage:oemUsage, count:physicalBackButtons,
      observe:value=>{channelPower=value;channelPowerReady=isUiPowerReady(value)}, catalog:(x)=>x,
      fail:()=>channelReadFailed };
  `, {target:ts.ScriptTarget.ES2022}))( ()=>power,invoke,()=>visible,()=>{++reconciles;});
  return {...runtime,calls,publish:p=>{power=p;runtime.observe(p);},hide:()=>{visible=false;},reconciles:()=>reconciles};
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
console.log(JSON.stringify({ok:true,cases,realDevices:0},null,2));
