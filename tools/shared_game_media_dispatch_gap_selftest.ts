import assert from 'node:assert/strict';
import {SharedGameMedia} from '../src/bridge/sharedGameMedia';

import {beginSharedPowerLifecycleReadback,onSharedPowerLifecycle} from '../src/bridge/powerLifecycleState';
const stopPower=onSharedPowerLifecycle(()=>{});
beginSharedPowerLifecycleReadback()({phase:'ready',generation:1,suspendSerial:0,observedNotificationSequence:1,publicationRevision:1,known:true,notificationPending:false,hardwareWritesAllowed:true});
const row={appId:570,name:'Game',verified:true};
const tick=()=>new Promise<void>(resolve=>setImmediate(resolve));
for(const mode of ['automatic','manual','abort','power','disabled','stop'] as const){
  let enabled=true,id=0;
  const timers=new Map<number,{fire:()=>void,delay:number}>();
  const posts:Array<Record<string,unknown>>=[];
  const scan=new AbortController();
  const owner=new SharedGameMedia({
    workAllowed:()=>true,backgroundEnabled:()=>enabled,installed:async()=>[],
    schedule:((fire:()=>void,delay:number)=>{timers.set(++id,{fire,delay});return id;}) as unknown as typeof setTimeout,
    cancel:((handle:number)=>timers.delete(handle)) as unknown as typeof clearTimeout,
    invoke:(async(command:string,args:Record<string,unknown>)=>{
      if(command==='gameMedia.inventory')return [row];
      assert.equal(command,'gameMedia.background');posts.push(args);
    }) as never,
  });
  const pending=owner.supplement(true,mode==='manual',mode==='manual'?'manual-1':'',8,scan.signal);
  await tick();
  if(mode==='manual'){
    assert.equal(timers.size,0);
    assert.equal(posts.length,1);
    assert.equal(posts[0].inventoryRequestId,'manual-1');
  }else{
    assert.equal(posts.length,0);
    assert.equal(timers.size,1);
    const timer=[...timers.values()][0];
    assert.equal(timer.delay,64);
    if(mode==='abort')scan.abort();
    if(mode==='power'){owner.sharedPowerChanged(false,true);owner.sharedPowerChanged(true,true);}
    if(mode==='stop')owner.stop();
    if(mode==='disabled')enabled=false;
    if(mode==='automatic'||mode==='disabled')timer.fire();
    assert.equal(timers.size,0);
  }
  await pending;
  assert.equal(posts.length,mode==='automatic'||mode==='manual'?1:0);
  if(posts.length){assert.deepEqual(posts[0].powerScope,[1,0,1]);assert.equal(posts[0].replyStatus,false);assert.equal((posts[0].targets as typeof row[])[0].appId,row.appId);}
  owner.stop();
  console.log(`PASS ${mode}`);
}
stopPower();
