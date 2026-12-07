import {createServer} from 'node:http';import {execFile} from 'node:child_process';import {promisify} from 'node:util';import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';
const root=process.argv[2],run=promisify(execFile),sockets=new Set(),rows=[],requests=new Map();
const sharedPowerOnly=process.argv[3]==='--shared-power-only',receiptBoundaryOnly=process.argv[3]==='--receipt-boundary-only';if(process.argv.length>4||(process.argv[3]&&!sharedPowerOnly&&!receiptBoundaryOnly))throw Error('Invalid Fan HTTP selection');
const receipt={ok:true,state:{state:'Ready',protocolVersion:'2',hardwareWritesEnabled:true,openCalled:true,openEventsCalled:true,lease:{leaseId:'fixture-lease-0001',generation:1},leaseGeneration:1}};
const server=createServer((req,res)=>{const kind=new URL(req.url,'http://localhost').searchParams.get('kind');requests.set(kind,(requests.get(kind)??0)+1);if(['missing-headers','null-headers','empty-headers'].includes(kind)){assert.equal(req.headers['x-yeman-fan-session'],undefined);res.writeHead(401);res.end(JSON.stringify({ok:false,error:{code:'AUTH_UNAUTHORIZED'}}));return;}assert.equal(req.headers['x-yeman-fan-session'],'fixture-session');const payload=req.url.startsWith('/api/heartbeat')?{ok:true,lease:{leaseId:'fixture-lease-0001',generation:1,expiresAt:1700000015000}}:kind==='large'?{...receipt,padding:'x'.repeat(8192)}:receipt;const b=JSON.stringify(payload);
 if(kind==='partial'||kind==='partial-close'||kind==='partial-denied'){res.writeHead(kind==='partial-denied'?401:200,{'Content-Length':Buffer.byteLength(b)+40});res.write(b);setTimeout(()=>res.destroy(),35).unref();return;}
 if(['partial-conflict','untyped-conflict','public-conflict','lease-conflict'].includes(kind)){
  const code=kind==='lease-conflict'?'LEASE_INVALID':'FAN_PUBLIC_POWER_SUPERSEDED';
  const body=JSON.stringify(kind==='untyped-conflict'?{ok:false}:{ok:false,error:{code}});
  res.writeHead(409,{'Content-Length':Buffer.byteLength(body)+(kind==='partial-conflict'?40:0)});
  if(kind==='partial-conflict'){res.write(body);setTimeout(()=>res.destroy(),35).unref();}else res.end(body);
  return;
 }
 if(kind==='partial-chunked'){res.writeHead(200);res.write(b);setTimeout(()=>res.destroy(),35).unref();return;}
 if(kind==='chunked'){res.writeHead(200);res.write(b.slice(0,10));res.end(b.slice(10));return;}
 if(kind==='slow-body'||kind==='cancel-body'||kind==='shared-revoke-body'){res.writeHead(200);res.write('{');const timer=setInterval(()=>{if(!res.destroyed)res.write(' ');},35);res.on('close',()=>clearInterval(timer));return;}
 if(kind==='denied'){res.writeHead(401);res.end(JSON.stringify({ok:false,error:{code:'AUTH_UNAUTHORIZED'}}));return;}
 if(kind==='unicode'){res.end(JSON.stringify({...receipt,note:'微星风扇确认'}));return;}
 if(kind==='head'){res.writeHead(200,{'Content-Length':100});res.end();return;}
 if(kind==='shared-lease-replacement'){res.end(JSON.stringify({ok:true,lease:{leaseId:'fixture-lease-0002',generation:2,expiresAt:1700000015000}}));return;}
 if(kind.startsWith('shared-sealed-lease')){
  const header=req.headers['x-ymcc-shared-power'];assert.equal(typeof header,'string');
  const seen=sealedHeaders.get(kind);if(!seen)sealedHeaders.set(kind,header);
  if(!seen||seen===header){
   const error={code:'FAN_PUBLIC_POWER_SUPERSEDED'};
   if(kind!=='shared-sealed-lease-generic')error.details={offerFinalized:true};
   const body=JSON.stringify({ok:false,error});
   if(kind==='shared-sealed-lease-partial'){
    res.writeHead(409,{'Content-Length':Buffer.byteLength(body)+40});res.write(body);
    setTimeout(()=>res.destroy(),35).unref();return;
   }
   res.writeHead(409);res.end(body);return;
  }
  res.end(JSON.stringify({ok:true,lease:{leaseId:'fixture-lease-0002',generation:2,expiresAt:1700000015000}}));return;
 }
 if(kind.startsWith('shared-returned-lease')&&requests.get(kind)===2){res.end(JSON.stringify({ok:true,lease:{leaseId:'fixture-lease-0002',generation:2,expiresAt:1700000015000}}));return;}
 res.end(b);
});server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const sealedHeaders=new Map();let failure='';async function test(kind,mode,check){const {stdout}=await run(path.join(root,'fixture.exe'),[String(server.address().port),kind,mode],{windowsHide:true,timeout:2200,maxBuffer:1<<20});const j=JSON.parse(stdout);rows.push({kind,mode,...j});check(j);}
try{
 if(!sharedPowerOnly&&!receiptBoundaryOnly){
 await test('normal','post',r=>{assert.equal(r.status,200);assert.equal(r.armed,1);assert.equal(r.activityAccepted,1);});
 await test('partial','post',r=>{assert(r.threw||r.bodyComplete===false,'parseable truncated reply was accepted');assert.equal(r.armed,0);assert.equal(r.activityAccepted,0);assert.equal(r.displayObserved,0);});
 await test('chunked','post',r=>{assert.equal(r.status,200);assert.notEqual(r.bodyComplete,false);assert.equal(r.armed,1);});
 await test('partial-chunked','post',r=>{assert(r.threw||r.bodyComplete===false,'unterminated chunks were accepted');assert.equal(r.armed,0);assert.equal(r.activityAccepted,0);assert.equal(r.displayObserved,0);});
 await test('partial-close','close',r=>{assert(r.threw||r.bodyComplete===false);assert.equal(r.disarmed,1,'explicit lifecycle close still disarms backup renewal');assert.equal(r.activityAccepted,0);});
 await test('denied','post',r=>{assert.equal(r.status,401);assert.equal(r.authRejected,1);assert.equal(r.armed,0);});
 await test('head','head',r=>{assert.equal(r.status,200);assert.notEqual(r.bodyComplete,false);assert.equal(r.body,'');});
 await test('partial','get',r=>{assert.equal(r.bodyComplete,false);assert.equal(r.activityAccepted,0);assert.equal(r.displayObserved,0);});
 await test('partial-denied','post',r=>{assert.equal(r.status,401);assert.equal(r.bodyComplete,false);assert.equal(r.authRejected,1);assert.equal(r.activityAccepted,0);});
 for(const kind of ['partial-conflict','untyped-conflict','public-conflict','lease-conflict'])await test(kind,'acquire',r=>{
  assert.equal(r.status,409);assert.equal(r.bodyComplete,kind!=='partial-conflict');assert.equal(r.armed,0);
  assert.equal(requests.get(kind),1);
 });
 await test('slow-body','post',r=>{assert.equal(r.bodyComplete,false);assert(r.elapsed>=450&&r.elapsed<1100);assert.equal(r.armed,0);assert.equal(r.displayObserved,0);});
 await test('cancel-body','post',r=>{assert.equal(r.bodyComplete,false);assert(r.elapsed<500);assert.equal(r.armed,0);});
 await test('unicode','post',r=>{assert.equal(r.bodyComplete,true);assert.match(r.body,/微星/);assert.equal(r.headerConversions,1);});
 await test('normal','nonfan',r=>{assert.equal(r.status,200);assert.equal(r.bodyComplete,undefined);assert.equal(r.displayObserved,0);assert.equal(r.headerConversions,1);});
 await test('partial','nonfan',r=>{assert.equal(r.status,200);assert.equal(r.bodyComplete,undefined);assert.equal(r.displayObserved,0);});

 await test('normal','heartbeat',r=>{assert.equal(r.status,200);assert.equal(r.armed,1);assert.equal(r.headerAliasReads,1,'request headers still copied');assert.equal(r.inputUnchanged,true);});
 await test('normal','repeat',r=>{assert.equal(r.calls,3);assert.equal(r.headerAliasReads,3);assert.equal(r.responseBodyMoves,3,'response body still copied');assert.equal(r.responseHeaderMoves,3,'response headers still copied');assert.equal(r.inputUnchanged,true);assert.equal(r.armed,3);});
 for(const kind of ['missing-headers','null-headers','empty-headers'])await test(kind,'post',r=>{assert.equal(r.status,401);assert.equal(r.authRejected,1);assert.equal(r.armed,0);assert.equal(r.inputUnchanged,true);});
 await test('invalid-header','post',r=>{assert.equal(r.threw,true);assert.match(r.error,/Invalid HTTP header/);assert.equal(r.armed,0);assert.equal(r.inputUnchanged,true);});
 await test('large','post',r=>{assert.equal(r.status,200);assert.equal(r.bodyComplete,true);assert.equal(JSON.parse(r.body).padding.length,8192);assert.equal(r.responseBodyMoves,1);assert.equal(r.responseHeaderMoves,1);assert.equal(r.inputUnchanged,true);});

 }
 if(!receiptBoundaryOnly){
 for(const [endpoint,mode] of [['acquire','acquire'],['enable','post']]){
  const old=`receiver-async-write-retired-${endpoint}`,fresh=`receiver-async-write-current-${endpoint}`;
  await test(old,mode,r=>{assert.match(r.error,/POWER_RESUMING/);assert.equal(requests.get(old)??0,0);assert.equal(r.armed,0);});
  await test(fresh,mode,r=>{assert.equal(r.status,200);assert.equal(requests.get(fresh),1);});
 }
 for(const kind of ['shared-pending-post','shared-unknown-post','shared-queue-serial','shared-queue-sequence','shared-missing-receipt'])await test(kind,'post',r=>{assert.equal(r.threw,true,'unadmitted current power reached HTTP transport: '+kind);assert.match(r.error,/POWER_RESUMING/);assert.equal(requests.get(kind)??0,0,'retired request reached loopback server');assert.equal(r.armed,0);});
 await test('shared-publication-post','post',r=>{assert.equal(r.status,200);assert.equal(r.armed,1);assert.equal(requests.get('shared-publication-post'),1);});
 await test('shared-lease-replacement','acquire',r=>{assert.equal(r.status,200);assert.equal(r.nextStatus,200,r.nextError);assert.equal(r.armed,2);assert.equal(requests.get('shared-lease-replacement'),2);});
 await test('shared-returned-lease','acquire',r=>{assert.equal(r.status,200);assert.equal(r.settled,true);assert.equal(r.oldCurrent,false);assert.equal(r.nextStatus,200,r.nextError);assert.equal(r.newScope,true);assert.match(r.oldHeartbeatError??'',/FAN_PUBLIC_POWER/);assert.equal(r.armed,2);assert.equal(requests.get('shared-returned-lease'),2);});
 await test('shared-returned-lease-new-suspend','acquire',r=>{assert.equal(r.status,200);assert.equal(r.settled,true);assert.equal(r.oldCurrent,false);assert.match(r.nextError??'',/POWER_RESUMING/);assert.equal(r.newScope,false);assert.equal(r.armed,1);assert.equal(requests.get('shared-returned-lease-new-suspend'),1);});
 await test('shared-sealed-lease-generic','acquire',r=>{assert.equal(r.status,409);assert.equal(r.oldCurrent,true);assert.equal(r.nextStatus,409,r.nextError);assert.equal(r.armed,0);assert.equal(requests.get('shared-sealed-lease-generic'),2);});
 await test('shared-sealed-lease-partial','acquire',r=>{assert.equal(r.status,409);assert.equal(r.bodyComplete,false);assert.equal(r.oldCurrent,true);assert.equal(r.nextStatus,409,r.nextError);assert.equal(r.armed,0);assert.equal(requests.get('shared-sealed-lease-partial'),2);});
 await test('shared-sealed-lease','acquire',r=>{assert.equal(r.status,409);assert.equal(r.nextStatus,200,r.nextError);assert.equal(r.oldCurrent,false);assert.equal(r.settlementUnconfirmed,true);assert.equal(r.armed,1);assert.equal(requests.get('shared-sealed-lease'),2);});
 await test('shared-unknown-get','get',r=>{assert.equal(r.status,200);assert.equal(requests.get('shared-unknown-get'),1);});
 await test('shared-unknown-close','close',r=>{assert.equal(r.status,200);assert.equal(r.disarmed,1);assert.equal(requests.get('shared-unknown-close'),1);});
 await test('shared-revoke-body','post',r=>{assert(r.threw||r.bodyComplete===false);assert(r.elapsed<500,'shared cancellation did not reach existing WinHTTP observer');assert.equal(r.armed,0);assert.equal(r.activityAccepted,0);assert.equal(requests.get('shared-revoke-body'),1,'uncertain POST must not replay');});
 }
 if(!sharedPowerOnly){
 for(const kind of ['receiver-unknown-async-spoof','receiver-unknown-sync-spoof','receiver-async-queue'])await test(kind,'post',r=>{assert.match(r.error,/POWER_RESUMING/);assert.equal(requests.get(kind)??0,0);assert.equal(r.armed,0);});
 for(const kind of ['receiver-async-ready','receiver-sync-ready'])await test(kind,'post',r=>{assert.equal(r.status,200);assert.equal(r.armed,1);assert.equal(requests.get(kind),1);});
 await test('shared-revoke-after-body','post',r=>{assert.equal(r.bodyComplete,false,'retired body reached receipt observer');assert.equal(r.body,'');assert.equal(r.armed,0);assert.equal(r.activityAccepted,0);assert.equal(r.displayObserved,0);assert.equal(requests.get('shared-revoke-after-body'),1);});
 }
}catch(e){failure=e.stack??String(e);}finally{for(const s of sockets)s.destroy();await new Promise(r=>server.close(r));}
const result={ok:!failure,checks:rows.length,rows,failure,selection:sharedPowerOnly?'shared-power-only':receiptBoundaryOnly?'receipt-boundary-only':'all',requests:Object.fromEntries(requests),scope:'extracted actual native reg_http/crackHttpUrl/observer; real WinHTTP; fake downstream activity/display/identity/auth sink; no HC/device/CPU benchmark'};fs.writeFileSync(path.join(root,'results.json'),JSON.stringify(result,null,2));console.log(JSON.stringify({ok:result.ok,checks:result.checks,failure},null,2));process.exitCode=failure?1:0;
