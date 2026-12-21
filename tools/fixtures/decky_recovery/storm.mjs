// Replay the reduced Win5 sequences through the real shared power source, Host and Client.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {wakeChainTests} from '../../decky_wake_chain_selftest.mjs';
const groups=JSON.parse(fs.readFileSync(new URL('./win5.json',import.meta.url)));
const cases = [null,...groups];
const results=[];
for(const records of cases){
 const storm={now:0,async run({f,client,bootstrap,sockets,timers,ownerWrites,publishPower,flush,check,peer,allowWrites}){
   if(records){
    let serial=0;
    for(const {generation,codes,elapsed} of records){
     const gen=177+generation;
     check(codes.includes(4),'suspend receipt');
     f.state.power={...f.state.power,generation:gen,phase:'suspended',hardwareWritesAllowed:false,
       suspendSerial:++serial,observedNotificationSequence:f.state.power.observedNotificationSequence+codes.length};
     publishPower();await flush();
     check(client.snapshot().snapshot?.ready===false,'close controls');
     const stale=structuredClone(f.state.power),old=peer(),packet=this.last;
     old.close();await flush();check(!client.snapshot().connected,'old peer gone');
     for(const code of codes)for(let i=0;i<20;i++)f.emit(code===4?'power.pending':'power.resuming',{generation:gen});
     this.now+=elapsed;f.advanceSharedPower(elapsed);await flush();
     check(client.snapshot().snapshot===null,'closed during transition');
     f.state.power={...f.state.power,phase:'ready',hardwareWritesAllowed:true};
     publishPower();await flush();
     check(timers.size===1,'exactly one retry');
     const [[id,retry]]=[...timers];
     this.now+=retry.delay;timers.delete(id);retry.fn();await flush();
     check(peer()!==old,'new peer');peer().open();await flush();
     old.receive('message',packet);
     for(let i=0;i<100;i++)f.emit('power.lifecycleChanged',stale);
     await flush();
     const view=client.snapshot().snapshot;
     check(view?.ready&&view.generation===gen,'current peer and generation');
    }
    check(!ownerWrites.length&&!timers.size&&sockets.length===records.length+1,'no residue');
    return {cycles:serial,connections:sockets.length};
   }
   client.setPassiveDemand('connection',true);
   let staleState=structuredClone(f.state.power),last=176,serial=0,seq=0;
   const spans=[94,437,1578,5219,7500,28265,171032,202969];
   const results=[];
   for(let cycle=0;cycle<24;cycle++){
    const fresh=cycle%3!==2;
    const oldGeneration=last,gen=fresh?++last:last;
    const oldReceipt=client.snapshot().qamReadyReceipt;
    const oldPacket=this.last;
    const prev=structuredClone(f.state.power);
    const stale=client.mutate('performance.setControls',{patch:{tdp:25}}).then(()=>true,()=>false);
    const request=peer().sent.at(-1);check(request.command==='performance.setControls','submitted');
    f.state.power={...f.state.power,known:true,generation:gen,suspendSerial:++serial,observedNotificationSequence:++seq,phase:'suspended',hardwareWritesAllowed:false};
    publishPower();await flush();
    const stop=structuredClone(f.state.power);
    check(client.snapshot().snapshot?.ready===false&&!client.snapshot().qamReadyReceipt,'closed before stale');
    this.now+=spans[cycle%spans.length];f.advanceSharedPower(spans[cycle%spans.length]);
    for(let j=0;j<100;j++){
      f.emit('power.lifecycleChanged',prev);f.emit('power.resumed',{generation:oldGeneration});
      f.emit('power.lifecycleChanged',staleState);
    }
    peer().receive('message',oldPacket);
    await flush()
    check(client.snapshot().snapshot?.ready===false&&!client.snapshot().qamReadyReceipt,'stale ready during suspend '+cycle)
    check(!client.isCurrentQamReadyReceipt(bootstrap,oldReceipt),'stale receipt');
    f.state.power={...f.state.power,phase:'resuming',observedNotificationSequence:++seq};publishPower();await flush();
    for(let i=0;i<100;i++)void client.checkConnectionOnOpen();
    await flush()
    check(!client.snapshot().snapshot?.ready&&!client.snapshot().qamReadyReceipt,'old control still denied')
    peer().forward(request);await flush()
    check(!(await stale)&&!ownerWrites.length,'expired or refused stale request')
    f.state.power={...f.state.power,phase:'ready',observedNotificationSequence:++seq,hardwareWritesAllowed:true};
    publishPower();await flush()
    staleState=stop
    for(let j=0;j<100;j++)f.emit('power.lifecycleChanged',stop);
    await flush()
    for(let i=0;i<100;i++)void client.checkConnectionOnOpen();
    await flush()
    const next=client.snapshot()
    check(next.snapshot?.generation===gen&&next.snapshot.ready,'ready '+cycle)
    check(client.connectionVerified(bootstrap.runId),'new probe verified')
    check(next.qamReadyReceipt!==oldReceipt&&client.isCurrentQamReadyReceipt(bootstrap,next.qamReadyReceipt),'new receipt')
    check(!ownerWrites.length&&!next.busy&&timers.size===0,'no timers')
    results.push({cycle,serial,gen,oldGeneration,ms:spans[cycle%spans.length],receipt:next.qamReadyReceipt})
   }
   allowWrites()
   const manual=client.mutate('performance.setControls',{patch:{tdp:23}});await flush()
   check((await manual).applied&&ownerWrites.length===1&&ownerWrites[0].tdp===23,'manual fresh only');
   client.dispose()
   check(!timers.size&&sockets.length===1,'no residue');
   return {cycles:results.length,connections:sockets.length,ownerWrites};
 }};
 results.push(await wakeChainTests(process.cwd(),null,{storm}));
}
assert.deepEqual(results.map(x=>x.cycles),[24,8,6]);
console.log(JSON.stringify({passed:true,results}));
