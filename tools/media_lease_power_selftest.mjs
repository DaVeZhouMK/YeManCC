import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compileFunction} from 'node:vm';
import {transformSync} from 'esbuild';

const [output,...extra]=process.argv.slice(2);
assert.equal(extra.length,0,'Expected at most one handler output argument');
const rendererBefore=process.env.YMCC_MEDIA_LEASE_TEST_RENDERER_BEFORE;
const text=fs.readFileSync(rendererBefore||new URL('../src/bridge/sharedGameMedia.ts',import.meta.url),'utf8');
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
for(const command of ['finish','fail'])for(const retire of [false,'renderer','native']){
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
 if(retire==='renderer'){key='new';powerWork.abort();}
 deliver(retire==='native'?{...result,preparationRetired:true}:result);
 if(retire){
  await assert.rejects(pending,retire==='native'?/media-power-transition/:/wallpaper-power-paused/);
  assert.deepEqual(effects,[]);
  assert.deepEqual(calls.slice(3).map(c=>c.name),command==='finish'?['gameMedia.cancel']:[]);
 }else{
  assert.equal(await pending,result);
  assert.deepEqual(effects,[...(command==='fail'?[['retry',7000]]:[]),['changed','asset',lease.key],['lookup']]);
  assert.equal(calls.length,3);
 }
}
for(const mode of ['committed-after-retirement','native-denial-before-renderer','readback-pending','fresh']){
 const calls=[],effects=[];
 let key=mode==='fresh'?'new':'old',pending=false;
 class RemoteError extends Error{}
 const owner=make(()=>true,()=>({}),()=>key,()=>({scopeReadbackPending:pending}),RemoteError);
 const original={...lease,key:'file-test',taskSlots:['dynamic']};
 const bound={...original,key:'steam-570',bindingRevision:2};
 const result={key:bound.key};
 const scope=mode==='fresh'?[7,8,9]:[4,5,6];
 Object.assign(owner,{workAllowed:()=>true,workCurrent:()=>true,powerWork:new AbortController(),
  changed:(...args)=>effects.push(['changed',...args]),armRetry:()=>assert.fail('power denial scheduled retry'),
  lookup:async()=>{effects.push(['lookup']);return result;}});
 owner.port={enabled:()=>true,candidates:async()=>{effects.push(['metadata']);return {urls:[]};},invoke:async(command,args)=>{
  calls.push({command,args});
  if(command==='gameMedia.begin')return original;
  if(command==='gameMedia.claim')return true;
  if(command==='gameMedia.identify')return {verified:true,appId:570};
  if(command==='gameMedia.bind'){
   if(mode==='native-denial-before-renderer')throw new RemoteError('media-power-transition');
   if(mode==='committed-after-retirement')key='new';
   if(mode==='readback-pending')pending=true;
   return bound;
  }
  if(command==='gameMedia.cancel')return true;
  if(command==='gameMedia.finish')return result;
  assert.fail(`unexpected settlement ${command}`);
 }};
 const job=owner.prepare({target:{appId:0,executable:'fixture.exe'},consumer:'ymcc',powerScope:scope,powerKey:key});
 const base=['begin','claim','identify','bind'].map(name=>'gameMedia.'+name);
 if(mode==='fresh'){
  assert.equal(await job,result);
  assert.deepEqual(calls.map(c=>c.command),[...base,'gameMedia.finish']);
  assert.equal(calls.at(-1).args.bindingRevision,bound.bindingRevision);
  assert.deepEqual(effects,[['metadata'],['changed','asset',bound.key],['lookup']]);
 }else{
  await assert.rejects(job,mode==='native-denial-before-renderer'?/media-power-transition/:/wallpaper-power-paused/);
  assert.deepEqual(calls.map(c=>c.command),[...base,'gameMedia.cancel']);
  const exact=mode==='native-denial-before-renderer'?original:bound;
  assert.deepEqual(calls.at(-1).args,{key:exact.key,taskId:exact.taskId,bindingRevision:exact.bindingRevision});
  assert.deepEqual(effects,[]);
 }
 assert(calls.filter(c=>c.command!=='gameMedia.cancel').every(c=>JSON.stringify(c.args.powerScope)===JSON.stringify(scope)));
}
for(const mode of ['retired-poster','retired-video','native-denial','fallback']){
 const calls=[],effects=[];
 class RemoteError extends Error{}
 const owner=make(()=>true,()=>({}),()=> 'old',()=>({}),RemoteError);
 const poster=mode==='retired-poster';
 const original={...lease,taskSlots:poster?['static','dynamic']:['dynamic']};
 const committed={...original,bindingRevision:2};
 const sources=['first.mp4','second.webm'];
 Object.assign(owner,{workAllowed:()=>true,workCurrent:()=>true,powerWork:new AbortController(),
  plan:async source=>{effects.push(['plan',source]);return {source};},
  changed:(...args)=>effects.push(['changed',...args]),armRetry:()=>assert.fail('install retirement scheduled retry'),
  lookup:async()=>{effects.push(['lookup']);return committed;}});
 owner.port={enabled:()=>true,candidates:async()=>({poster:poster?'poster.jpg':undefined,urls:sources}),invoke:async(command,args)=>{
  calls.push({command,args});
  if(command==='gameMedia.begin')return original;
  if(command==='gameMedia.claim'||command==='gameMedia.cancel'||command==='gameMedia.finish')return true;
  if(command==='gameMedia.install'){
   if(mode==='native-denial')throw new RemoteError('media-power-transition');
   if(mode!=='fallback')return {...committed,preparationRetired:true};
   if(args.source===sources[0])throw new RemoteError('media-download-failed');
   return committed;
  }
  assert.fail(`unexpected settlement ${command}`);
 }};
 const job=owner.prepare({target:{appId:570},consumer:'ymcc',powerScope:[4,5,6],powerKey:'old'});
 if(mode==='fallback'){
  assert.equal(await job,committed);
  assert.deepEqual(calls.map(c=>c.command),['gameMedia.begin','gameMedia.claim','gameMedia.install','gameMedia.install','gameMedia.finish']);
  assert.equal(calls.at(-1).args.bindingRevision,2);
  assert.deepEqual(effects,[['plan',sources[0]],['plan',sources[1]],['changed','asset',lease.key],['changed','asset',lease.key],['lookup']]);
 }else{
  await assert.rejects(job,/media-power-transition/);
  assert.deepEqual(calls.map(c=>c.command),['gameMedia.begin','gameMedia.claim','gameMedia.install','gameMedia.cancel']);
  assert.deepEqual(calls.at(-1).args,{key:lease.key,taskId:lease.taskId,bindingRevision:mode==='native-denial'?1:2});
  assert.deepEqual(effects,poster?[]:[['plan',sources[0]]]);
 }
}
for(const mode of ['legacy-committed-retired','legacy-native-denied','legacy-current']){
 const calls=[],effects=[];
 class RemoteError extends Error{}
 const owner=make(()=>true,()=>({}),()=> 'old',()=>({}),RemoteError);
 const migrated={...lease,bindingRevision:2,dynamicReady:true,taskSlots:[]};
 Object.assign(owner,{workAllowed:()=>true,workCurrent:()=>true,powerWork:new AbortController(),
  changed:(...args)=>effects.push(args),armRetry:()=>assert.fail('retired legacy cooled down'),
  lookup:async()=>{effects.push(['lookup']);return migrated;}});
 owner.port={enabled:()=>true,candidates:async()=>assert.fail('legacy returned to network candidates'),invoke:async(command,args)=>{
  calls.push({command,args});
  if(command==='gameMedia.begin')return lease;
  if(command==='gameMedia.claim'||command==='gameMedia.finish'||command==='gameMedia.cancel')return true;
  if(command==='gameMedia.legacy'){
   if(mode==='legacy-native-denied')throw new RemoteError('media-power-superseded');
   return mode==='legacy-current'?migrated:{...migrated,preparationRetired:true};
  }
  assert.fail(command);
 }};
 const pending=owner.prepare({target:{appId:570,legacyTarget:{pid:10,processCreated:'birth'}},consumer:'ymcc',powerScope:[4,5,6],powerKey:'old'});
 if(mode==='legacy-current'){
  assert.equal(await pending,migrated);
  assert.deepEqual(effects,[['asset',lease.key],['lookup']]);
 }else{
  await assert.rejects(pending,/media-power-(?:transition|superseded)/);
  assert.deepEqual(effects,[]);
  assert.deepEqual(calls.at(-1).args,{key:lease.key,taskId:lease.taskId,bindingRevision:mode==='legacy-native-denied'?1:2});
 }
 assert.deepEqual(calls.map(c=>c.command),['gameMedia.begin','gameMedia.claim','gameMedia.legacy',mode==='legacy-current'?'gameMedia.finish':'gameMedia.cancel']);
 if(mode==='legacy-current')assert.equal(calls.at(-1).args.bindingRevision,2);
}
for(const revision of [undefined,20]){
 const calls=[];
 class RemoteError extends Error{}
 const owner=make(()=>true,()=>({}),()=> 'old',()=>({}),RemoteError);
 const work=new AbortController();
 Object.assign(owner,{workAllowed:()=>true,workCurrent:()=>true,powerWork:work,
  changed:()=>assert.fail('retired identify published'),armRetry:()=>assert.fail('retired identify entered cooldown'),
  lookup:async()=>assert.fail('retired identify attempted lookup')});
 owner.port={enabled:()=>true,invoke:async(command,args,options)=>{
  calls.push({command,args,options});
  if(command==='gameMedia.begin')return lease;
  if(command==='gameMedia.claim'||command==='gameMedia.cancel')return true;
  if(command==='gameMedia.identify')throw new RemoteError('media-power-transition');
  assert.fail(command);
 }};
 await assert.rejects(owner.prepare({target:{appId:0,executable:'fixture.exe'},consumer:'ymcc',powerScope:[4,5,6],powerKey:'old',powerPublicationRevision:revision}),/media-power-transition/);
 assert.deepEqual(calls.map(c=>c.command),['gameMedia.begin','gameMedia.claim','gameMedia.identify','gameMedia.cancel']);
 assert.deepEqual(calls[2].args,{executable:'fixture.exe',powerScope:[4,5,6],...(revision===undefined?{}:{powerPublicationRevision:revision})});
 assert.equal(calls[2].options.signal,work.signal);
 assert.deepEqual(calls[3].args,{key:lease.key,taskId:lease.taskId,bindingRevision:lease.bindingRevision});
}
const planStart=text.indexOf('  private async plan(');
assert(planStart>=0&&planStart<start);
const networkCode=transformSync('class Owner {'+text.slice(planStart,end)+'}',{loader:'ts'}).code;
const makeNetwork=compileFunction(networkCode+'\nreturn new Owner();',['steamMediaDemandCurrent','steamMediaDemandFields','sharedPowerOperationKey','getSharedPowerLifecycle','IpcRemoteError','normalizeSteamMediaUrl','parseHlsAsset']);
for(const retire of ['metadata','playlist',null]){
 const calls=[],requests=[],powerWork=new AbortController();
 let release,key='old';
 const master='https://video.steamstatic.com/master.m3u8',variant='https://video.steamstatic.com/variant.m3u8';
 const owner=makeNetwork(()=>true,()=>({}),()=>key,()=>({}),class RemoteError extends Error{},url=>url,
  (_body,url)=>url===master?{variant}:{segments:['https://video.steamstatic.com/chunk.ts']});
 Object.assign(owner,{workAllowed:()=>true,workCurrent:()=>true,powerWork,changed:()=>{},lookup:async()=>lease});
 owner.port={enabled:()=>true,
  candidates:async(_target,network)=>{
   requests.push(['metadata',network]);
   if(retire==='metadata')await new Promise(resolve=>release=resolve);
   return {name:'Fixture',urls:[master]};
  },request:async(url,network)=>{
   requests.push([url,network]);
   if(retire==='playlist')await new Promise(resolve=>release=resolve);
   return {body:'fixture'};
  },invoke:async(command)=>{
   calls.push(command);
   if(command==='gameMedia.claim')return true;
   return lease;
  }};
 const pending=owner.prepare({target:{appId:570},consumer:'ymcc',powerScope:[4,5,6],powerKey:'old'});
 if(retire){
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(typeof release,'function');
  key='new';powerWork.abort();release();
  await assert.rejects(pending,/wallpaper-power-paused/);
  assert.deepEqual(calls,['gameMedia.begin','gameMedia.claim','gameMedia.cancel']);
 }else{
  await pending;
  assert.deepEqual(calls,['gameMedia.begin','gameMedia.claim','gameMedia.install','gameMedia.finish']);
 }
 assert.deepEqual(requests.map(([url])=>url),retire==='metadata'?['metadata']:retire==='playlist'?['metadata',master]:['metadata',master,variant]);
 for(const [,network] of requests){assert.deepEqual(network.powerScope,[4,5,6]);assert.equal(network.signal,powerWork.signal);}
}
console.log('MEDIA_LEASE_POWER_OK cases=31 ports=memory');
}
