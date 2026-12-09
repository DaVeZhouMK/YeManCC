import {strict as assert} from 'node:assert';

const posted:Array<{id:number;cmd:string;args:Record<string,unknown>}>=[];
let deliver!:(event:{data:unknown})=>void;
const win=Object.assign(new EventTarget(),{chrome:{webview:{
  addEventListener(_type:string,fn:typeof deliver){deliver=fn;},
  postMessage(message:typeof posted[number]){posted.push(message);},
}}});
Object.assign(globalThis,{window:win,document:Object.assign(new EventTarget(),{visibilityState:'visible',createElement:()=>({content:{}})})});
const {SharedGameMedia}=await import('../src/bridge/sharedGameMedia');
const {beginSharedPowerLifecycleReadback}=await import('../src/bridge/powerLifecycleState');
const {isNativeRuntime}=await import('../src/bridge/ipc');
assert.equal(isNativeRuntime,true);
const owner=new SharedGameMedia({workAllowed:()=>true});
const reads=()=>posted.filter(row=>row.cmd==='gameMedia.resolve');
const publish=(seq:number,pending=false)=>beginSharedPowerLifecycleReadback()({phase:'ready',known:true,
  generation:8,suspendSerial:2,observedNotificationSequence:seq,publicationRevision:100+seq,
  hardwareWritesAllowed:!pending,notificationPending:pending});
const reply=(id:number,revision:number)=>deliver({data:{id,result:{key:'steam-12',status:'ready',bindingRevision:revision}}});
try{
  const cold=owner.lookup({appId:12});
  if(reads().length)reply(reads()[0].id,1);
  const refused=assert.rejects(cold,/media-lookup-power-revoked/);
  assert.equal(reads().length,0,'Native startup must not post an unscoped resolve');
  await refused;
  publish(12);
  const old=owner.lookup({appId:12}),joined=owner.lookup({appId:12});
  const retired=Promise.all([assert.rejects(old,/media-lookup-power-revoked/),assert.rejects(joined,/media-lookup-power-revoked/)]);
  assert.equal(reads().length,1);
  assert.deepEqual(reads()[0].args.powerScope,[8,2,12]);
  publish(13,true);
  await assert.rejects(owner.lookup({appId:12}),/media-lookup-power-revoked/);
  assert.equal(reads().length,1);
  publish(14);
  const fresh=owner.lookup({appId:12});
  assert.equal(reads().length,2);
  assert.deepEqual(reads()[1].args.powerScope,[8,2,14]);
  reply(reads()[0].id,1);
  reply(reads()[1].id,2);
  await retired;
  assert.equal((await fresh).bindingRevision,2);
  console.log('PASS native cold start, pending, retired overlapping reads, and fresh Ready');
}finally{owner.stop();}
