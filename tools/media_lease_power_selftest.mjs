import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileFunction} from 'node:vm';
import {transformSync} from 'esbuild';

const [output,...extra]=process.argv.slice(2);
assert.equal(extra.length,0,'Expected at most one handler output argument');
const text=fs.readFileSync(new URL('../src/bridge/sharedGameMedia.ts',import.meta.url),'utf8');
if(output){
 assert.ok(output==='--emit-native-handlers'||!output.startsWith('--'),'Unknown handler output option');
 const native=fs.readFileSync(new URL('../native/main.cpp',import.meta.url),'utf8');
 const handlers=['begin','claim','cancel','finish','fail'].map(command=>{
  const matches=[...native.matchAll(new RegExp(`^    ipc_on\\("gameMedia\\.${command}", (\\[\\]\\(const json& a\\) -> json \\{[\\s\\S]*?^    \\})\\);`,'gm'))];
  assert.equal(matches.length,1,command);
  return `static const auto ${command}Lease=${matches[0][1]};`;
 });
 const rendered=handlers.join('\n')+'\n';
 if(output==='--emit-native-handlers'){
  process.stdout.write(rendered);
  process.exitCode=0;
 }else{
  const repo=path.resolve(fileURLToPath(new URL('..',import.meta.url)));
  const sourceRoot=path.dirname(repo),mainline=path.dirname(sourceRoot);
  const workspace=path.basename(sourceRoot)==='YeManCC-source'&&path.basename(mainline)==='Mainline'
   ?path.dirname(mainline):repo;
  const destination=path.resolve(output),parent=path.dirname(destination);
  function inside(root,target){
   const rel=path.relative(root,target);
   return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
  }
  assert.ok(inside(workspace,parent),'Handler output must stay inside the workspace');
  const realWorkspace=fs.realpathSync(workspace),realParent=fs.realpathSync(parent);
  assert.ok(inside(realWorkspace,realParent),'Handler output parent resolves outside the workspace');
  assert.equal(path.basename(destination),'media_lease_handlers.inc','Expected media_lease_handlers.inc output filename');
  fs.writeFileSync(path.join(realParent,path.basename(destination)),rendered,{flag:'wx'});
 }
}
if(output!=='--emit-native-handlers'){
const start=text.indexOf('  private async prepare(');
const end=text.indexOf('  private async drain(',start);
assert(start>=0&&end>start);
const {code}=transformSync('class Owner {'+text.slice(start,end)+'}',{loader:'ts'});
const make=compileFunction(code+'\nreturn new Owner();',['steamMediaDemandCurrent','steamMediaDemandFields','sharedPowerOperationKey','getSharedPowerLifecycle','IpcRemoteError']);
const lease={key:'steam-570',taskId:'original-job',bindingRevision:1,acquired:true,taskSlots:['dynamic']};
for(const [late,acquired,lost] of [['begin',true],['begin',false],['install',true],['begin',true,true],['claim',true,true],['install',true,true]]){
 let live=true,reply;
 const calls=[],powerWork=new AbortController();
 const owner=make(()=>true,()=>({}),()=>live?'old':'new',()=>({}),class RemoteError extends Error{});
 Object.assign(owner,{workAllowed:()=>true,workCurrent:()=>live,powerWork,plan:async source=>({source}),changed:()=>assert.fail('retired UI publication')});
 owner.port={enabled:()=>true,candidates:async()=>({name:'Fixture',urls:['fixture.mp4']}),invoke:async(command,args,options)=>{
  calls.push({command,args,options});
  if(command==='gameMedia.'+late)return new Promise((resolve,reject)=>{reply=lost?reject:resolve;});
  if(command==='gameMedia.begin')return lease;
  if(command==='gameMedia.claim')return true;
  assert.equal(command,'gameMedia.cancel');
 }};
 const pending=owner.prepare({target:{appId:570},consumer:'ymcc',powerScope:[4,5,6],powerKey:'old'});
 await new Promise(resolve=>setImmediate(resolve));
 if(!lost){live=false;powerWork.abort();}
 const revision=late==='install'?2:1;
 reply(lost?Error('fixture lost reply'):{...lease,acquired,bindingRevision:revision});
 await assert.rejects(pending,lost?/media-lease-receipt-unknown/:/wallpaper-power-paused/);
 const mutations=calls.filter(c=>c.command!=='gameMedia.cancel');
 assert(mutations.every(c=>c.options?.signal===undefined&&JSON.stringify(c.args.powerScope)==='[4,5,6]'));
 const cleanup=calls.filter(c=>c.command==='gameMedia.cancel');
 assert.equal(cleanup.length,acquired?1:0);
 if(acquired)assert.deepEqual(cleanup[0].args,lost?{appId:570,rendererLeaseId:calls[0].args.rendererLeaseId}:{key:lease.key,taskId:lease.taskId,bindingRevision:revision});
}
for(const [command,message,lost] of [['finish','power policy write scope expired',false],['fail','media-power-superseded',false],['fail','local failure receipt timeout',true]]){
 const calls=[];
 class RemoteError extends Error{}
 const owner=make(()=>true,()=>({}),()=> 'old',()=>({}),RemoteError);
 Object.assign(owner,{workAllowed:()=>true,workCurrent:()=>true,powerWork:new AbortController(),changed:()=>assert.fail('rejected settlement published'),armRetry:()=>assert.fail('rejected settlement retried')});
 owner.port={enabled:()=>true,candidates:async()=>{if(command==='fail')throw Error('candidate failure');return {name:'Fixture',urls:[]};},invoke:async(name,args)=>{
  calls.push({name,args});
  if(name==='gameMedia.begin')return lease;
  if(name==='gameMedia.claim')return true;
  if(name==='gameMedia.'+command)throw lost?Error(message):new RemoteError(message);
  assert.equal(name,'gameMedia.cancel');
 }};
 await assert.rejects(owner.prepare({target:{appId:570},consumer:'ymcc',powerScope:[4,5,6],powerKey:'old'}),lost?/media-lease-receipt-unknown/:new RegExp(message));
 assert.deepEqual(calls.map(c=>c.name),['gameMedia.begin','gameMedia.claim','gameMedia.'+command,'gameMedia.cancel']);
 assert.deepEqual(calls[2].args.powerScope,[4,5,6]);
 assert.deepEqual(calls[3].args,lost?{appId:570,rendererLeaseId:calls[0].args.rendererLeaseId}:{key:lease.key,taskId:lease.taskId,bindingRevision:lease.bindingRevision});
}
for(const command of ['finish','fail'])for(const retire of [false,true]){
 const calls=[],effects=[],powerWork=new AbortController();
 let key='old',deliver;
 const owner=make(()=>true,()=>({}),()=>key,()=>({}),class RemoteError extends Error{});
 const result={...lease,leaseUntil:0,retryAt:command==='fail'?7000:0};
 Object.assign(owner,{workAllowed:()=>true,workCurrent:()=>true,powerWork,
  changed:(...args)=>effects.push(['changed',...args]),armRetry:(...args)=>effects.push(['retry',...args]),
  lookup:async()=>{effects.push(['lookup']);return result;}});
 owner.port={enabled:()=>true,candidates:async()=>{
  if(command==='fail')throw Error('candidate failure');
  return {name:'Fixture',urls:[]};
 },invoke:async(name,args,options)=>{
  calls.push({name,args,options});
  if(name==='gameMedia.begin')return lease;
  if(name==='gameMedia.claim')return true;
  if(name==='gameMedia.'+command)return new Promise(resolve=>{deliver=resolve;});
  assert.equal(name,'gameMedia.cancel');
  assert.deepEqual(args,{key:lease.key,taskId:lease.taskId,bindingRevision:lease.bindingRevision});
 }};
 const pending=owner.prepare({target:{appId:570},consumer:'ymcc',powerScope:[4,5,6],powerKey:'old'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(calls.map(c=>c.name),['gameMedia.begin','gameMedia.claim','gameMedia.'+command]);
 assert.deepEqual(calls[2].args.powerScope,[4,5,6]);
 assert.equal(calls[2].options?.signal,undefined);
 assert.deepEqual(effects,[]);
 if(retire){key='new';powerWork.abort();}
 deliver(result);
 if(retire){
  await assert.rejects(pending,/wallpaper-power-paused/);
  assert.deepEqual(effects,[]);
  assert.deepEqual(calls.slice(3).map(c=>c.name),command==='finish'?['gameMedia.cancel']:[]);
 }else{
  assert.equal(await pending,result);
  assert.deepEqual(effects,[...(command==='fail'?[['retry',7000]]:[]),['changed','asset',lease.key],['lookup']]);
  assert.equal(calls.length,3);
 }
}
console.log('MEDIA_LEASE_POWER_OK cases=13 ports=memory');
}
