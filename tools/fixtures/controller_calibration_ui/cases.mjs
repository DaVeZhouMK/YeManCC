import assert from 'node:assert/strict';
import {runtime,controllerAck,controllerResult} from './extract.mjs';
const permutations=a=>a.length?a.flatMap((x,i)=>permutations(a.filter((_,j)=>j!==i)).map(t=>[x,...t])):[[]];
export async function suite(binding,beforeBinding){
  const results=[];let checks=0;
  const check=(v,m)=>{++checks;assert(v,m);};
  const equal=(a,b,m)=>{++checks;assert.deepEqual(a,b,m);};
  const test=async(name,run)=>{const from=checks;try{await run();results.push({name,checks:checks-from,failures:0});}catch(e){if(e.code!=='ERR_ASSERTION')throw e;results.push({name,checks:checks-from,failures:1,message:e.message});}};
  const ack=async(r,p,id=11,index=0)=>{r.requests[index].resolve(controllerAck(id));await p;};
  const terminal=(r,x=1.25)=>{equal(r.state().calibrating,false,'Controller terminal must stay idle');equal(r.state().result?.offsetX,x,'matching result data');equal(r.state().error,'');equal(r.state().status,'already-calibrated');equal(r.timers.size,0);};
  const native=()=>{
    const wire={powerScope:[7,2,4],powerPublicationRevision:8};
    const power={wire,live:true,confirmations:[],capture:()=>power.live?{wire,current:()=>power.live}:null,
      confirm(permit,signal){this.confirmations.push({permit,signal});return this.confirmation??Promise.resolve(true);}};
    return {r:runtime(binding,power),power,wire};
  };
  await test('native-receipt-and-provider-fences',async()=>{
    for(const provider of ['controller','windows']){
      const {r,power,wire}=native(),pending=r.start();
      equal(r.requests[0].payload,wire);
      const result={...controllerResult(),provider,...wire};
      const expired=[{powerScope:[7,2,5]},{powerScope:[7,2]},{powerPublicationRevision:7},{powerScope:null}];
      for(const overrides of expired)r.emitResult({...result,...overrides});
      r.requests[0].resolve({...controllerAck(),provider});await pending;
      equal(r.state().calibrating,true);
      for(const overrides of expired)r.emitResult({...result,...overrides});
      await r.drain();equal(power.confirmations.length,1);equal(r.state().calibrating,true);
      r.emitStatus({provider,...wire,requestId:11,status:'already-calibrated'});
      r.emitResult(result);await r.drain();terminal(r);equal(power.confirmations.length,3);
    }
  });
  await test('native-late-confirmation-retired',async()=>{
    const {r,power,wire}=native();
    const p=r.start();await ack(r,p);
    let confirm;
    power.confirmation=new Promise(resolve=>{confirm=resolve;});
    r.emitResult({...controllerResult(),...wire});
    const drain=r.drain();await Promise.resolve();
    const checkSignal=power.confirmations.at(-1).signal;
    check(checkSignal&&!checkSignal.aborted);
    r.retire();check(checkSignal.aborted);
    power.confirmation=null;
    const next=r.start();await ack(r,next,12,1);confirm(true);await drain;
    equal(r.state().result,null);equal(r.state().calibrating,true);
    r.emitResult({...controllerResult(12),...wire});await r.drain();terminal(r,2.5);
  });
  await test('native-missing-and-rejected-power',async()=>{
    const {r,power,wire}=native();
    power.live=false;await r.start();equal(r.requests.length,0);
    power.live=true;power.confirmation=Promise.resolve(false);
    const pending=r.start();r.emitResult({...controllerResult(),...wire});
    await ack(r,pending);equal(r.state().result,null);equal(r.state().calibrating,false);
    equal(r.timers.size,0);
  });
  await test('result-before-ack',async()=>{for(const saved of [true,false]){const r=runtime(binding),p=r.start();r.emitResult(controllerResult(11,saved));equal(r.state().result,null,'do not apply uncorrelated early data');equal(r.timers.size,0);await ack(r,p);equal(r.state().calibrating,false);equal(r.timers.size,0);if(saved)terminal(r);else{equal(r.state().result,null);equal(r.state().error,'未达到确认可信，未保存');}}});
  await test('ack-before-result',async()=>{const r=runtime(binding),p=r.start();await ack(r,p);equal(r.state().calibrating,true);equal([...r.timers.values()].map(t=>t.delay),[10000]);r.emitResult(controllerResult());terminal(r);});
  await test('all-request-result-status-orderings',async()=>{for(const order of permutations(['ack','result','requestStatus','completeStatus'])){const r=runtime(binding),p=r.start();for(const event of order){if(event==='ack')await ack(r,p);if(event==='result')r.emitResult(controllerResult());if(event==='requestStatus')r.emitStatus({provider:'controller',requestId:11,status:'calibrating',trusted:false});if(event==='completeStatus')r.emitStatus({provider:'controller',requestId:11,status:'already-calibrated',trusted:true});}terminal(r);}});
  await test('replaced-request-old-result',async()=>{for(const saved of [true,false]){const r=runtime(binding),a=r.start();await ack(r,a,11);await r.start();equal(r.requests.length,1,'no second request while calibrating');r.retire();const b=r.start();await ack(r,b,12,1);const state=r.state();r.emitResult(controllerResult(11,saved));equal(r.state(),state,'old result cannot finish a known new request');equal(r.timers.size,1);r.emitResult(controllerResult(12));terminal(r,2.5);r.emitResult(controllerResult(11,saved));terminal(r,2.5);}});
  await test('replacement-and-early-events',async()=>{for(const order of [[11,12],[12,11]]){const r=runtime(binding),a=r.start();await r.start();equal(r.requests.length,1,'no second request before ACK');r.retire();const b=r.start();for(const id of order)r.emitResult(controllerResult(id));r.emitStatus({provider:'controller',requestId:11,status:'uncalibrated'});r.emitStatus({provider:'controller',status:'already-calibrated'});await ack(r,b,12,1);terminal(r,2.5);await ack(r,a,11);terminal(r,2.5);}});
  await test('active-status-id-and-query-fences',async()=>{const r=runtime(binding),p=r.start();await ack(r,p,12);for(const status of ['already-calibrated','uncalibrated','waiting-still'])for(const id of [undefined,11]){const state=r.state();r.emitStatus({provider:'controller',requestId:id,status,trusted:true});equal(r.state(),state,'old/no-ID terminal status must not finish active request');equal(r.timers.size,1);}r.statusQueries[0].resolve({provider:'controller',status:'already-calibrated',trusted:true});await Promise.resolve();await Promise.resolve();equal(r.state().calibrating,true,'initial late query cannot clear active busy');check(r.state().status!=='already-calibrated');r.emitStatus({provider:'controller',requestId:12,status:'already-calibrated',trusted:true});equal(r.state().calibrating,false);equal(r.timers.size,0);r.emitResult(controllerResult(12));terminal(r,2.5);r.emitStatus({provider:'controller',requestId:12,status:'calibrating'});terminal(r,2.5);});
  await test('idle-no-id-restore-status',async()=>{const r=runtime(binding);r.emitStatus({provider:'controller',status:'already-calibrated',trusted:true});equal(r.state().status,'already-calibrated');r.emitStatus({provider:'controller',status:'uncalibrated'});equal(r.state().status,'uncalibrated');const p=r.start();await ack(r,p);r.emitResult(controllerResult());terminal(r);r.emitStatus({provider:'controller',status:'uncalibrated'});equal(r.state().status,'uncalibrated');equal(r.state().calibrating,false);r.emitStatus({provider:'controller',status:'calibrating'});equal(r.state().calibrating,false,'completed request rejects stale no-ID calibrating');r.emitStatus({provider:'controller',status:'already-calibrated',trusted:true});equal(r.state().status,'already-calibrated','idle terminal restore remains usable');});
  await test('late-no-id-query-after-completion',async()=>{for(const completion of ['result','terminal-status']){const r=runtime(binding),p=r.start();await ack(r,p);const sampledWhileBusy={provider:'controller',status:'calibrating',trusted:false};equal(r.state().calibrating,true);if(completion==='result')r.emitResult(controllerResult());else r.emitStatus({provider:'controller',requestId:11,status:'already-calibrated',trusted:true});const completed=r.state();equal(completed.calibrating,false);r.statusQueries[0].resolve(sampledWhileBusy);await Promise.resolve();await Promise.resolve();equal(r.state(),completed,'late query sampled while busy cannot reopen completed request');equal(r.timers.size,0);r.emitStatus(sampledWhileBusy);equal(r.state(),completed,'no-ID late event also cannot reopen completed request');r.emitStatus({provider:'controller',status:'uncalibrated'});equal(r.state().status,'uncalibrated','idle restore terminal is accepted');equal(r.state().calibrating,false);}const idle=runtime(binding);idle.emitStatus({provider:'controller',status:'calibrating'});equal(idle.state().calibrating,true,'initial idle restore without completed request remains available');});
  await test('terminal-status-before-ack',async()=>{const r=runtime(binding),p=r.start();r.emitStatus({provider:'controller',requestId:11,status:'already-calibrated',trusted:true});await ack(r,p);equal(r.state().calibrating,false);equal(r.timers.size,0);r.emitResult(controllerResult());terminal(r);});
  await test('result-id-validation-and-duplicates',async()=>{const r=runtime(binding),p=r.start();await ack(r,p);for(const requestId of [undefined,null,0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'0','01','not-id','18446744073709551616']){const state=r.state();r.emitResult({...controllerResult(),requestId});equal(r.state(),state,'invalid result ID rejected');}r.emitResult(controllerResult('11'));terminal(r,2.5);r.emitResult({...controllerResult(11),offset:{x:999,y:0,z:0}});terminal(r,2.5);});
  await test('uint64-correlation-precision',async()=>{for(const id of [Number.MAX_SAFE_INTEGER,'18446744073709551615']){const r=runtime(binding),p=r.start();r.emitResult(controllerResult(String(id)));await ack(r,p,id);terminal(r,2.5);}for(const id of [0,undefined,Number.MAX_SAFE_INTEGER+1,'18446744073709551616']){const r=runtime(binding),p=r.start();r.requests[0].resolve({...controllerAck(),requestId:id});await p;equal(r.state().calibrating,false);equal(r.timers.size,0);check(r.state().error.includes('标识无效'));}});
  await test('controller-watchdog-current-only',async()=>{const r=runtime(binding),a=r.start();await ack(r,a);const old=[...r.timers.values()][0];r.retire();equal(r.timers.size,0);const b=r.start();old.callback();equal(r.state().error,'','old watchdog cannot error new request');await ack(r,b,12,1);const current=[...r.timers.keys()][0];r.fireTimer(current);equal(r.state().calibrating,false);equal(r.state().error,'校准超时，请重试');r.emitResult(controllerResult(12));terminal(r,2.5);});
  await test('controller-invalid-ack-and-rejection',async()=>{const r=runtime(binding),p=r.start();r.requests[0].resolve({...controllerAck(),ok:false,reason:'in-progress'});await p;equal(r.state().error,'in-progress');equal(r.state().calibrating,false);equal(r.timers.size,0);const old=runtime(binding),a=old.start();old.retire();const b=old.start();await ack(old,b,12,1);old.requests[0].reject(new Error('old-failed'));await a;equal(old.state().calibrating,true);equal(old.state().error,'');});
  await test('locked-and-actual-unmount',async()=>{const r=runtime(binding);r.lock(true);await r.start();equal(r.requests.length,0);r.lock(false);const p=r.start();r.emitResult(controllerResult());r.dispose();const published=r.diagnostics.length;await ack(r,p);equal(r.diagnostics.length,published,'stale ACK after unmount cannot publish');equal(r.state().calibrating,false);equal(r.state().result,null);equal(r.timers.size,0);const active=runtime(binding),a=active.start();await ack(active,a);active.dispose();equal(active.timers.size,0);active.emitResult(controllerResult());equal(active.state().result,null);});
  await test('windows-scoped-result-and-provider',async()=>{
    for(const order of ['result-first','ack-first'])for(const kind of ['saved','unsaved','auto'])for(const pollWindowMs of [undefined,5000,15000]){
      const windows=runtime(binding),pending=windows.start();
      const result={...controllerResult(11,kind==='saved'),provider:'windows',source:kind==='auto'?'auto':'manual'};
      windows.emitResult(controllerResult(11));
      if(order==='result-first')windows.emitResult(result);
      windows.requests[0].resolve({...controllerAck(),provider:'windows',pollWindowMs});
      await pending;
      if(order==='ack-first'){
        equal(windows.state().calibrating,true,'different provider must not complete Windows');
        equal([...windows.timers.values()].map(t=>t.delay),[(pollWindowMs||5000)+5000]);
        windows.emitResult(result);
      }
      equal(windows.state().calibrating,false);
      equal(windows.timers.size,0);
      if(kind==='saved')terminal(windows);
      else{
        equal(windows.state().result,null);
        equal(windows.state().error,kind==='auto'?'':'未达到确认可信，未保存');
      }
    }
  });
  await test('legacy-provider-comparison',async()=>{
    for(const provider of [undefined,'windows','serial-usb-imu'])for(const order of ['result-first','ack-first'])for(const kind of ['saved','unsaved','auto'])for(const windowMs of [undefined,5000,15000]){
      const rows=[];for(const source of [beforeBinding,binding]){const r=runtime(source),p=r.start(),result={ok:kind==='saved',saved:kind==='saved',source:kind==='auto'?'auto':'manual',confidence:kind==='saved'?0.995:0.5,offset:{x:1,y:2,z:3}};const response={ok:true,provider,pollWindowMs:windowMs};if(order==='result-first')r.emitResult(result);r.requests[0].resolve(response);await p;if(order==='ack-first')r.emitResult(result);rows.push({state:r.state(),timers:[...r.timers.values()].map(t=>t.delay),diagnostics:r.diagnostics});}
      if(provider==='windows'){
        equal(rows[1].state.calibrating,false,'Windows ACK without ID rejected');
        equal(rows[1].timers.length,0);
        if(order==='result-first')check(rows[1].state.error.includes('标识无效'));
      }else equal(JSON.parse(JSON.stringify(rows[1])),JSON.parse(JSON.stringify(rows[0])),'unscoped providers must match exact before code');
    }
    for(const fail of ['nack','reject','timeout','status-query']){const rows=[];for(const source of [beforeBinding,binding]){const r=runtime(source),p=r.start();if(fail==='nack')r.requests[0].resolve({ok:false,reason:'denied'});else if(fail==='reject')r.requests[0].reject(new Error('offline'));else r.requests[0].resolve({ok:true});await p;if(fail==='timeout')r.fireTimer([...r.timers.keys()][0]);if(fail==='status-query'){r.statusQueries[0].resolve({status:'already-calibrated',trusted:true});await Promise.resolve();await Promise.resolve();}rows.push({state:r.state(),timers:[...r.timers.values()].map(t=>t.delay),diagnostics:r.diagnostics});}if(fail==='status-query'){
      equal(rows[0].state.status,'already-calibrated','historical late status reproduction');
      equal(rows[1].state.status,'uncalibrated','stale initial query must not complete a new request');
      equal(rows[1].state.calibrating,true);
      equal(rows[1].timers,[10000]);
    }else equal(JSON.parse(JSON.stringify(rows[1])),JSON.parse(JSON.stringify(rows[0])),fail);}
  });
  return {scenarios:results.length,checks,failures:results.reduce((n,r)=>n+r.failures,0),results};
}
