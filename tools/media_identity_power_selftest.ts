import {strict as assert} from 'node:assert';

type Message={id:number;cmd:string;args:{powerScope?:number[]}};
const receiver=new EventTarget();
const posted:Message[]=[];
let deliver!:(event:{data:unknown})=>void;
const state=(seq:number,pending=false)=>({phase:'ready' as const,generation:7,suspendSerial:3,
  observedNotificationSequence:seq,publicationRevision:seq+100,known:true,hardwareWritesAllowed:!pending,notificationPending:pending});
let latest=state(12);
Object.assign(receiver,{chrome:{webview:{
  addEventListener(_type:string,fn:typeof deliver){deliver=fn;},
  postMessage(message:Message){
    if(message.cmd==='power.lifecycle')queueMicrotask(()=>deliver({data:{id:message.id,result:latest}}));
    else if(message.cmd==='gameMedia.identity')posted.push(message);
  },
}}});
(globalThis as any).window=receiver;
const {beginSharedPowerLifecycleReadback,getSharedPowerLifecycle,onSharedPowerLifecycle}=await import('../src/bridge/powerLifecycleState');
const {resolveSteamWallpaperIdentity:read}=await import('../src/bridge/steamMediaSource');
const game={path:'G:/YeManCC-Work/Synthetic/Game.exe',title:'Fixture Game'} as Parameters<typeof read>[0];
const publish=(seq:number,pending=false)=>{latest=state(seq,pending);beginSharedPowerLifecycleReadback()(latest);};
const reply=(i:number,result:unknown)=>deliver({data:{id:posted[i].id,result}});
const fail=(i:number,error:string)=>deliver({data:{id:posted[i].id,error}});
const hit={verified:true,appId:555,name:'Verified Fixture'};
let checks=0;
const eq=(actual:unknown,expected:unknown)=>{assert.deepEqual(actual,expected);++checks;};
const reject=async(promise:Promise<unknown>,reason:RegExp)=>{await assert.rejects(promise,reason);++checks;};
const release=onSharedPowerLifecycle(()=>{});
try{
  publish(12);
  eq(getSharedPowerLifecycle()?.observedNotificationSequence,12);
  const old=read(game),oldJoined=read(game);
  eq(posted.length,1);
  publish(13);
  const oldRefused=Promise.allSettled([old,oldJoined]);
  reply(0,hit);
  eq((await oldRefused).map(outcome=>outcome.status==='rejected'?outcome.reason.message:'accepted'),['media-power-transition','media-power-transition']);
  eq(posted[0].args.powerScope,[7,3,12]);
  const overlapping=read(game);
  publish(14);
  const fresh=read(game),freshJoined=read(game);
  eq(posted.length,3);
  const stale=reject(overlapping,/media-power-transition/);
  reply(2,hit);reply(1,{});
  await stale;
  eq([(await fresh).appId,(await freshJoined).appId],[555,555]);
  eq(posted[2].args.powerScope,[7,3,14]);
  const refused=reject(read(game),/media-power-transition/);fail(3,'media-power-transition');await refused;
  const miss=read(game);reply(4,{});eq((await miss).appId,0);
  const ordinaryError=read(game);fail(5,'optional cache unavailable');eq((await ordinaryError).appId,0);
  const controller=new AbortController();const canceled=reject(read(game,controller.signal),/abort/i);
  controller.abort();await canceled;
  publish(15,true);
  await reject(read(game),/media-power-transition/);
  eq(posted.length,7);
  console.log(`PASS ${checks} checks`);
}finally{release();}
