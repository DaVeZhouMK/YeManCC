// Server-side admission must be private and tied to the exact public revision.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import {root,load} from './fixtures/decky_game_memory_store.mjs';
const steam=load(fs.readFileSync(path.join(root,'decky-plugin/src/steamRunningContext.ts'),'utf8'));const {ReadOnlyMirrorRelay}=load(fs.readFileSync(path.join(root,'src/bridge/deckyMirrorRelay.ts'),'utf8'),{'../../decky-plugin/src/steamRunningContext':steam},{AbortController});
const runId='a'.repeat(32),peer={connection:'1',runId,connected:true};const flush=async()=>{for(let i=0;i<80;i++)await Promise.resolve();},defer=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
function fixture(){const state={admission:{entry:'private-original-entry',schedule:'private-original-schedule'},frameSource:'original-frames',frameValue:'60',captures:[],replies:[]};let override;
 const relay=new ReadOnlyMirrorRelay({read:async()=>({gameAdmission:state.admission,controlAdmission:{frames:state.frameSource},generation:1,ready:true,actions:{game:true,fan:false,frames:true},game:{label:'Game',identity:'fixture-game',fields:{}},frames:{fields:{acFps:state.frameValue}},fan:{supported:false,enabled:false,preset:'',choices:[]}}),observe:()=>()=>{},reply:async(_c,message)=>{state.replies.push(message);return true;},execute:async(command,args,context)=>{state.captures.push({command,args,context});if(override)return override(context);return {saved:true,applied:false,notice:'original save admitted'};}});
 const open=()=>relay.request({...peer,request:{command:'snapshot',runId}});const packet=(sequence=1,more={})=>({...peer,request:{command:'game.setField',runId,id:'private:'+sequence,clientId:'private',sequence,generation:1,revision:1,identity:'fixture-game',args:{field:'acMode',value:'performance'},...more}});
 return {relay,state,open,packet,setExecute:value=>override=value};}
const cases=[];async function check(name,fn){await fn();cases.push(name);}
await check('private admission is absent from JSON reply/public snapshot, not a client-visible profile copy',async()=>{const f=fixture();await f.open();const snapshot=f.state.replies[0].snapshot;assert.ok(!Object.hasOwn(snapshot,'gameAdmission'));assert.ok(!JSON.stringify(f.state.replies).includes('private-original'));assert.equal(snapshot.game.identity,'fixture-game');f.relay.dispose();});
await check('accepted public revision passes its private admission to action only',async()=>{const f=fixture();await f.open();await f.relay.request(f.packet());const context=f.state.captures[0].context;assert.equal(context.gameAdmission.entry,'private-original-entry');assert.equal(context.gameAdmission.schedule,'private-original-schedule');assert.equal(context.gameIdentity,'fixture-game');assert.ok(!JSON.stringify(f.state.replies).includes('private-original'));f.relay.dispose();});
await check('provider mutation after snapshot cannot change the private copy associated with that revision',async()=>{const f=fixture();await f.open();f.state.admission.entry='mutated-provider-reference';await f.relay.request(f.packet());assert.equal(f.state.captures[0].context.gameAdmission.entry,'private-original-entry');f.relay.dispose();});
await check('client cannot inject or renew server admission through packet/argument extras',async()=>{const f=fixture();await f.open();for(const packet of [f.packet(1,{gameAdmission:{entry:'injected',schedule:'injected'}}),f.packet(2,{args:{field:'acMode',value:'performance',gameAdmission:{entry:'injected'}}})])await f.relay.request(packet);assert.equal(f.state.captures.length,0);assert.ok(f.state.replies.filter(message=>message.type==='reply').every(message=>message.ok===false));f.relay.dispose();});
await check('new source read binds new private admission to new revision; old request cannot borrow it',async()=>{const f=fixture();await f.open();f.state.admission={entry:'new-private',schedule:'new-preset'};f.relay.invalidate();await flush();assert.equal(f.state.replies.filter(message=>message.type==='snapshot').at(-1).snapshot.revision,2);await f.relay.request(f.packet());assert.equal(f.state.captures.length,0);await f.relay.request(f.packet(2,{revision:2}));assert.equal(f.state.captures[0].context.gameAdmission.entry,'new-private');f.relay.dispose();});
await check('source changes while an accepted action is pending cannot renew its captured private data',async()=>{const f=fixture(),gate=defer();f.setExecute(async context=>{await gate.promise;assert.equal(context.gameAdmission.entry,'private-original-entry');return {saved:false,applied:false,notice:'checked original captured source'};});await f.open();const action=f.relay.request(f.packet());await flush();f.state.admission={entry:'later-source',schedule:'later-presets'};f.relay.invalidate();gate.resolve();await action;await flush();assert.equal(f.state.captures.length,1);f.relay.dispose();});
await check('source conflict yields specific no-save/refresh/no-retry message, not a fake hardware outcome',async()=>{const f=fixture();f.setExecute(async()=>{throw new Error('GAME_MIRROR_SOURCE_CHANGED');});await f.open();await f.relay.request(f.packet());const reply=f.state.replies.find(message=>message.type==='reply');assert.equal(reply.ok,false);assert.match(reply.error,/未保存.*更新.*不自动重试/);assert.equal(reply.result,undefined);f.relay.dispose();});
await check('deduplicated source-conflict receipt does not retry a changed file or reacquire business owner',async()=>{const f=fixture();f.setExecute(async()=>{throw new Error('GAME_MIRROR_SOURCE_CHANGED');});await f.open();const packet=f.packet();await f.relay.request(packet);await flush();f.state.admission={entry:'new',schedule:'new'};await f.relay.request(packet);assert.equal(f.state.captures.length,1);assert.equal(f.state.replies.filter(message=>message.type==='reply').length,2);f.relay.dispose();});
await check('frame source conflict refreshes the sidebar and replays only the no-save receipt',async()=>{
  const f=fixture();
  try {
    await f.open();
    f.setExecute(async()=>{
      f.state.frameSource='new-frames';
      f.state.frameValue='105';
      throw new Error('FRAME_MIRROR_SOURCE_CHANGED');
    });
    const packet=f.packet(1,{command:'frame.setField',args:{field:'acFps',value:'80'}});
    await f.relay.request(packet);
    assert.equal(f.state.captures[0]?.command,'frame.setField');
    assert.equal(f.state.captures[0].context.controlAdmission.frames,'original-frames');
    const reply=f.state.replies.find(message=>message.type==='reply');
    assert.equal(reply.ok,false);
    assert.ok(!Object.hasOwn(reply,'result'));
    assert.match(reply.error,/未保存，请查看更新后的侧栏再选择，不自动重试/);
    await flush();
    const refreshed=f.state.replies.filter(message=>message.type==='snapshot').at(-1).snapshot;
    assert.equal(refreshed.revision,2);
    assert.equal(refreshed.frames.fields.acFps,'105');
    await f.relay.request(packet);
    assert.equal(f.state.captures.length,1);
    assert.deepEqual(f.state.replies.filter(message=>message.type==='reply'),[reply,reply]);
  } finally {f.relay.dispose();}
});
await check('reopening retires old slider revisions but preserves completed receipts',async()=>{
  const f=fixture();
  const frame={command:'frame.setField',args:{field:'acFps',value:'80'}};
  const latest=()=>f.state.replies.findLast(message=>message.type==='snapshot').snapshot.revision;
  const receipt=()=>f.state.replies.findLast(message=>message.type==='reply');
  try {
    await f.open();
    f.relay.invalidate();await flush();
    assert.equal(latest(),2);
    const accepted=f.packet(1,frame);
    await f.relay.request(accepted);
    assert.equal(receipt().ok,true,'Same-source refresh within one panel demand remains compatible');
    const before=receipt();
    assert.equal(f.state.captures.length,1);
    await flush();
    const retiredRevision=latest();
    await f.relay.request({...peer,request:{command:'snapshot',runId,subscribe:false}});
    await f.open();
    assert.ok(latest()>retiredRevision);
    await f.relay.request(f.packet(2,{...frame,revision:retiredRevision}));
    assert.equal(receipt().ok,false,'A slider from closed panel demand must be refreshed');
    assert.equal(f.state.captures.length,1);
    await f.relay.request(accepted);
    assert.deepEqual(receipt(),before);
    assert.equal(f.state.captures.length,1);
    const pending=f.relay.request(f.packet(3,{...frame,revision:latest()}));
    const pause=f.relay.request({...peer,request:{command:'snapshot',runId,subscribe:false}});
    await Promise.all([pending,pause]);
    assert.equal(receipt().ok,false,'A pause during admission must retire a mutation not yet executing');
    assert.equal(f.state.captures.length,1);
    await f.relay.request(f.packet(4,{...frame,revision:latest()}));
    assert.equal(receipt().ok,false,'New work is refused while the panel is paused');
    assert.equal(f.state.captures.length,1);
    await f.open();
    const queued=f.relay.request(f.packet(5,{...frame,revision:latest()}));
    // Let the cached-read continuation register the receipt, then pause
    // before the execution microtask can enter the action owner.
    await Promise.resolve();
    assert.equal(f.relay.mutationBusy,true);
    assert.equal(f.state.captures.length,1);
    await f.relay.request({...peer,request:{command:'snapshot',runId,subscribe:false}});
    await queued;
    assert.equal(receipt().ok,false);
    assert.equal(f.state.captures.length,1);
    await f.open();
    const entered=defer(),finish=defer();
    f.setExecute(async context=>{
      entered.resolve();await finish.promise;context.checkpoint();
      return {saved:true,applied:false,notice:'Previously started operation settled'};
    });
    const executing=f.relay.request(f.packet(6,{...frame,revision:latest()}));
    await Promise.race([entered.promise,executing.then(()=>assert.fail('Fresh request did not enter execution'))]);
    try {
      await f.relay.request({...peer,request:{command:'snapshot',runId,subscribe:false}});
    } finally {finish.resolve();await executing;}
    assert.equal(receipt().ok,true);
    assert.equal(f.state.captures.length,2);
  } finally {f.relay.dispose();}
});
const record={project:'YMCC Decky 侧边栏',stage:'Implementation11',cases:cases.length,results:cases,exactProductionRelay:true,privateAdmissionOnWire:false,publicClientSchemaChanged:false,businessFiles:0,hardware:0};
if(process.argv.includes('--stdout'))console.log(JSON.stringify(record,null,2));
else {
  const {validation}=await import('./fixtures/decky_task_paths.mjs');
  fs.writeFileSync(path.join(validation,'PRIVATE-ADMISSION-IMPLEMENTATION11.json'),JSON.stringify(record,null,2));
  console.log(`Server-private admission checks passed: ${cases.length}`);
}
