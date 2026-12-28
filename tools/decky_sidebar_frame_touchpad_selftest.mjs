// Exact production host, relay, original stores and adapters; memory-only IO.
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';
import {root,load,seed,profile,main,fixture as memoryStoreFixture,functions,gamePolicyKey} from './fixtures/decky_game_memory_store.mjs';
import {createHash} from 'node:crypto';
if (process.argv.includes('--queued-save-only')) {
  // Reuse the complete original memory store and the actual current action.
  // The two hooks below pause only external settings/atomic-ACK boundaries.
  const model=load(fs.readFileSync(path.join(root,'src/bridge/frameRateModel.ts'),'utf8'));
  const identity=load(functions('src/bridge/deckyGameActions.ts',['gameMirrorIdentity']),{}, {gamePolicyKey}).gameMirrorIdentity;
  const {createFrameMirrorActions}=load(fs.readFileSync(path.join(root,'src/bridge/deckyFrameActions.ts'),'utf8'),{'./frameRateModel':model,'./deckyGameActions':{gameMirrorIdentity:identity}});
  const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
  const selected=[];
  for(const kind of ['different-game','aba-lease','pending-only','same-live-target','committed-then-revoked','same-game-source-changed','other-game-source-changed']) {
    const state={game:{name:'game.exe',path:'C:\\Games\\game.exe',pid:10,processCreated:'100',identityGeneration:1},allowed:true};
    const sourceChanged=kind.endsWith('-source-changed');
    let armed=false,powerReads=0,applies=0,released=0,running,timer,observed,replacement;
    const entered=deferred(),gate=deferred(),initial=seed();
    const pair=()=>model.frameRatePair({ac:{fps:120,ceiling:120,lastFps:120},dc:{fps:60,ceiling:60,lastFps:60}});
    initial.rtss['game.exe']=model.dedicatedFrameRateRecord(pair());
    const memory=memoryStoreFixture(initial,{
      generation:()=>1,game:()=>state.game,
      loadSettings:async()=>{if(armed){armed=false;entered.resolve();await gate.promise;}},
      afterWrite:async target=>{if(kind==='committed-then-revoked'&&target===main){entered.resolve();await gate.promise;}},
    });
    const checks=[];
    const verify=(label,condition)=>{checks.push({label,passed:condition});assert(condition,label);};
    try {
      await memory.store.loadGameCustomConfig();
      const before=structuredClone(memory.raw()),beforeWrites=memory.stats().fakeWrites;
      const action=createFrameMirrorActions({
        allowed:()=>state.allowed,game:()=>state.game,side:()=> 'ac',
        power:async()=>{if(++powerReads===2&&kind!=='same-live-target'&&kind!=='committed-then-revoked')armed=true;return {generation:9,phase:'ready',hardwareWritesAllowed:true};},
        acquire:()=>()=>{released++;},
        read:async()=>{
          const config=await memory.store.loadGameCustomConfig();
          return {pair:model.dedicatedFrameRatePair(config.rtss['game.exe'],pair()),global:pair(),config,schedule:{enabled:true},game:state.game,dedicated:true,source:JSON.stringify(config)};
        },
        key:gamePolicyKey,label:()=> 'Game',gyro:async()=>{throw Error('FPS-only action cannot use gyro');},
        save:memory.store.saveGameCustomConfig,saveGlobal:async()=>{throw Error('Dedicated action cannot create global config');},
        apply:async current=>{if(!current())return false;applies++;return true;},
      });
      const context={generation:9,gameIdentity:identity(state.game),controlAdmission:{frames:JSON.stringify(memory.store.getGameCustomConfig())},checkpoint:()=>{}};
      running=action.execute({field:'acFps',value:'90'},context).then(value=>({ok:true,value}),error=>({ok:false,error:String(error)}));
      if(kind!=='same-live-target') {
        try{await Promise.race([entered.promise,running.then(()=>{throw Error('QUEUED_SAVE_BOUNDARY_NOT_REACHED');}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('QUEUED_SAVE_BOUNDARY_NOT_REACHED')),1200);})]);}finally{clearTimeout(timer);}
        if(kind==='different-game')state.game={name:'other.exe',path:'C:\\Games\\other.exe',pid:20,processCreated:'200',identityGeneration:2};
        else if(kind==='aba-lease')state.game={...state.game,identityGeneration:3};
        else if(sourceChanged){
          const key=kind.startsWith('same-game')?'game.exe':'other.exe';
          replacement=structuredClone(before);
          replacement.rtss[key]={...replacement.rtss[key],acFps:105,acCeiling:120,acLastFps:105};
          memory.documents.set(main,JSON.stringify(replacement));
        } else state.allowed=false;
        gate.resolve();
      }
      const outcome=await running,unchanged=JSON.stringify(before)===JSON.stringify(memory.raw());
      observed={outcome,unchanged,beforeWrites,afterWrites:memory.stats().fakeWrites,applies,released,raw:memory.raw(),pendingDeadlineTimers:memory.stats().pendingDeadlineTimers};
      if(kind==='same-live-target') {
        verify('stable save succeeds and confirms application',outcome.ok===true&&outcome.value.saved===true&&outcome.value.applied===true);
        verify('stable dedicated cap committed',memory.raw().rtss['game.exe'].acFps===90);
        verify('stable applies once',applies===1);
      } else if(kind==='committed-then-revoked') {
        verify('accepted atomic data stays committed',memory.raw().rtss['game.exe'].acFps===90);
        verify('accepted atomic data publishes in original store cache',memory.store.getGameCustomConfig().rtss['game.exe']?.acFps===90);
        verify('committed revoked request reports saved and pending',outcome.ok===true&&outcome.value.saved===true&&outcome.value.pending===true&&outcome.value.applied===false);
        verify('revoked request does not apply',applies===0);
      } else if(sourceChanged) {
        verify('edited document stays unchanged by the old request',JSON.stringify(memory.raw())===JSON.stringify(replacement));
        verify('stale save reports a source conflict',outcome.ok===false&&outcome.error.includes('FRAME_MIRROR_SOURCE_CHANGED'));
        verify('stale save performs no fake write',memory.stats().fakeWrites===beforeWrites);
        verify('stale save does not apply',applies===0);
      } else {
        verify('queued revoked save rejects for actual target cancellation',outcome.ok===false&&outcome.error.includes('FRAME_MIRROR_TARGET_CHANGED'));
        verify('queued revoked save leaves durable data untouched',unchanged);
        verify('queued revoked save performs no fake write',memory.stats().fakeWrites===beforeWrites);
        verify('queued revoked save does not apply',applies===0);
      }
      verify('original acquisition released exactly once',released===1);
      verify('original store deadline timers returned',memory.stats().pendingDeadlineTimers===0);
      if(sourceChanged){
        const config=await memory.store.loadGameCustomConfig();
        const fresh=await action.execute({field:'acFps',value:'95'},{...context,controlAdmission:{frames:JSON.stringify(config)}});
        verify('fresh request saves and applies once',fresh.saved&&fresh.applied&&applies===1&&released===2);
        verify('fresh request retains the other game',memory.raw().rtss['other.exe'].acFps===replacement.rtss['other.exe'].acFps);
        verify('fresh request commits requested frame rate',memory.raw().rtss['game.exe'].acFps===95);
        verify('fresh save retires all store timers',memory.stats().pendingDeadlineTimers===0);
      }
      selected.push({case:kind,status:'PASS',checks,observed});
    } catch(error) {
      selected.push({case:kind,status:'FAIL',checks,observed,error:{name:error.name,message:error.message,stack:error.stack}});
    } finally {
      clearTimeout(timer);gate.resolve();if(running)await running;
    }
  }
  const sourceBindings=['src/bridge/deckyFrameActions.ts','src/bridge/performanceSchedule.ts','src/bridge/frameRateModel.ts','src/bridge/deckyGameActions.ts','tools/fixtures/decky_game_memory_store.mjs'].map(file=>({file,sha256:createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')}));
  const result={suite:'decky_sidebar_frame_touchpad_selftest',selection:'queued-save',option:'--queued-save-only',selected:selected.length,passed:selected.filter(row=>row.status==='PASS').length,failed:selected.filter(row=>row.status==='FAIL').length,cases:selected,sourceBindings,actualCurrentFrameAction:true,actualCompleteOriginalStore:true,fullOriginalSuiteExecuted:false,hostRelayTopologyExecuted:false,identityClosureComplete:false,realConfigWrites:0,hardwareWrites:0};
  if(process.argv.includes('--stdout'))console.log(JSON.stringify(selected.filter(row=>row.status==='FAIL')));
  else {
    const {validation,writeValidation}=await import('./fixtures/decky_task_paths.mjs');
    writeValidation(path.join(validation,'FRAME-QUEUED-SAVE.json'),JSON.stringify(result,null,2)+'\n');
  }
  console.log(JSON.stringify({suite:result.suite,selection:result.selection,passed:result.passed,failed:result.failed}));
  if(result.failed)process.exitCode=1;

} else {
const {createMirrorHostFixture}=await import('./fixtures/decky_mirror_host_fixture.mjs');
const runId='d'.repeat(32),peer={connection:'1',runId},cases=[];let sequence=0;
const args=process.argv.slice(2).filter(arg=>arg!=='--stdout');
const requestedCases=new Set();for(let i=0;i<args.length;i+=2){const name=args[i+1];assert(args[i]==='--case'&&name&&!requestedCases.has(name),'Use unique exact --case names');requestedCases.add(name);}const notRun=[];
const flush=async()=>{for(let i=0;i<200;i++)await Promise.resolve();};const stripLegacyProfile=(value)=>{const copy=JSON.parse(JSON.stringify(value));for(const key of ['acMode','dcMode','corePolicyEnabled','corePolicyMode','hyperThreadPolicyEnabled','hyperThreadPolicy','tdpMax','cpuPreset','coreMode','fpsTarget','cpuTarget','tdpStrategy'])delete copy[key];return copy;};
async function fixture(initial,options={}){const f=await createMirrorHostFixture({initial,scopedAudioPower:true,...options});f.ready();f.read=async()=>{f.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'snapshot',runId}});await flush();return f.replies.at(-1).message.snapshot;};f.edit=async(command,field,value,expected)=>{const s=expected??await f.read(),n=++sequence;f.emit('deckySidebar.mirrorRequest',{...peer,request:{command,runId,clientId:'newcontrols',id:'newcontrols:'+n,sequence:n,generation:s.generation,revision:s.revision,identity:command==='frame.setField'?s.game?.identity??'':undefined,args:{field,value}}});await flush();return f.replies.findLast(r=>r.message.id==='newcontrols:'+n)?.message;};return f;}
async function check(name,fn){if(requestedCases.size&&!requestedCases.has(name)){notRun.push(name);return;}await fn();cases.push(name);}
await check('ordered mirror mutation refuses incomplete Ready and accepts a fresh action',async()=>{
 let direct;
 const f=await fixture(undefined,{readHooks:{power:()=>direct}});
 try{
  f.state.power={...f.state.power,known:true,suspendSerial:2,observedNotificationSequence:3,publicationRevision:4};
  f.powerChanged();await flush();
  const before=await f.read();assert.equal(f.getSharedPower()?.publicationRevision,4);assert(before.actions.frames);
  direct={...f.state.power,publicationRevision:undefined};
  const refused=await f.edit('frame.setField','acFps','90',before);
  assert.equal(refused?.ok,false,'cached Ready cannot validate an incomplete mutation receipt');
  assert.equal(f.counts.globalFrameSaves,0);assert.equal(f.counts.frameApplies,0);
  direct=undefined;
  const fresh=await f.edit('frame.setField','acFps','90');
  assert.equal(fresh?.result?.applied,true,JSON.stringify(fresh));
  assert.equal(f.counts.globalFrameSaves,1);assert.equal(f.counts.frameApplies,1);
 }finally{f.stop();}
});
await check('FPS snapshot reads independent pair rather than performance-combination legacy 60/30',async()=>{const f=await fixture(),s=await f.read();assert.equal(s.frames.pair.ac.fps,120);assert.equal(s.frames.pair.dc.fps,60);assert.equal(s.frames.dedicated,false);assert.equal(s.actions.frames,true);assert.equal(f.counts.frameApplies,0);assert.equal(f.counts.saves,0);assert.ok(!JSON.stringify(s).includes('controlAdmission'));f.stop();});
await check('first FPS edit in global scope saves original global rates without creating an EXE profile',async()=>{const f=await fixture(),before=structuredClone(f.state.schedule);const r=await f.edit('frame.setField','acFps','90');assert.equal(r.ok,true);assert.equal(r.result.saved,true);assert.equal(r.result.applied,true);assert.equal(f.counts.frameApplies,1);assert.equal(f.counts.globalFrameSaves,1);assert.equal(f.memory.raw().entries['game.exe'],undefined);assert.equal(f.memory.raw().rtss['game.exe'],undefined);assert.equal(f.state.globalFrames.ac.fps,90);assert.equal(f.state.globalFrames.dc.fps,60);assert.deepEqual(f.state.schedule,before);assert.equal((await f.read()).frames.dedicated,false);assert.equal(f.counts.touchpadSaves,0);f.stop();});
for(const scope of ['global','dedicated'])for(const side of ['ac','dc'])await check(scope+' '+side+' slider minimum15 FPS reaches the original owner and confirmed mirror',async()=>{
 const initial=scope==='dedicated'?seed():undefined;
 if(initial){initial.entries['game.exe']=profile();initial.rtss['game.exe']={enabled:true,acFps:90,dcFps:60,acCeiling:120,dcCeiling:60};}
 const f=await fixture(initial);f.state.powerSource=side;f.powerChanged();
 const before=await f.read(),opposite=side==='ac'?'dc':'ac',otherFps=before.frames.pair[opposite].fps,entries=structuredClone(f.memory.view().entries);
 try{const r=await f.edit('frame.setField',side+'Fps','15',before);assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.result.saved,true);assert.equal(r.result.applied,true);const confirmed=await f.read();assert.equal(confirmed.frames.pair[side].fps,15);assert.equal(confirmed.frames.pair[opposite].fps,otherFps);assert.equal(confirmed.frames.dedicated,scope==='dedicated');assert.deepEqual(structuredClone(f.memory.view().entries),entries,'FPS minimum may not import or alter profile/performance/input');assert.equal(f.counts.frameApplies,1);if(scope==='global'){assert.equal(f.state.globalFrames[side].fps,15);assert.equal(f.counts.globalFrameSaves,1);assert.equal(f.memory.raw().entries['game.exe'],undefined);}else assert.equal(f.memory.raw().rtss['game.exe'][side+'Fps'],15);}finally{f.stop();}
});
await check('FPS lower-bound repair retains disabled, below-minimum and above-ceiling rejection',async()=>{
 const f=await fixture();try{for(const value of ['14','0','-1','20.5','121','015']){const r=await f.edit('frame.setField','acFps',value);assert.equal(r.ok,false,'invalid '+value);}await f.edit('frame.setField','acCeiling','0');const before=f.counts.globalFrameSaves;assert.equal((await f.edit('frame.setField','acFps','15')).ok,false,'disabled cap cannot be enabled by slider');assert.equal(f.counts.globalFrameSaves,before);assert.equal(f.state.globalFrames.ac.fps,0);}finally{f.stop();}
});
await check('existing RTSS record and opaque EXE snapshots are preserved when FPS changes',async()=>{const data=seed();data.entries['game.exe']={...profile(),padPersona:'elite',gyroOverride:'racing',gyroPreset:'racing'};data.rtss['game.exe']={enabled:true,acFps:90,dcFps:35,acCeiling:120,dcCeiling:60};const f=await fixture(data),before=stripLegacyProfile(f.memory.view().entries['game.exe']);assert.equal((await f.edit('frame.setField','acFps','100')).ok,true);const raw=f.memory.raw();assert.deepEqual(stripLegacyProfile(raw.entries['game.exe']),before);assert.equal(raw.rtss['game.exe'].dcFps,35);assert.equal(raw.rtss['other.exe'].acFps,50);assert.equal(raw.rtss['other.exe'].dcFps,30);f.stop();});
await check('AC/DC power source displays one editable side; old side command rejected with zero saves',async()=>{const f=await fixture();f.state.powerSource='dc';f.powerChanged();const s=await f.read();assert.equal((await f.edit('frame.setField','acFps','90',s)).ok,false);assert.equal(f.counts.saves,0);assert.equal((await f.edit('frame.setField','dcFps','45')).ok,true);assert.equal(f.state.globalFrames.dc.fps,45);assert.equal(f.state.globalFrames.ac.fps,120);f.stop();});
await check('no-game global frame edit keeps DC and all EXE data untouched',async()=>{const f=await fixture();f.state.game=null;f.gameChanged();const s=await f.read();assert.equal(s.actions.game,false);assert.equal(s.actions.frames,true);assert.equal((await f.edit('frame.setField','acFps','95')).ok,true);assert.equal(f.counts.globalFrameSaves,1);assert.equal(f.counts.saves,0);assert.deepEqual(f.memory.raw().entries,{});assert.equal(f.state.globalFrames.dc.fps,60);assert.equal((await f.read()).frames.pair.ac.fps,95);f.stop();});
await check('unlimited ceiling preserves remembered FPS, and enable ceiling follows the original clamp semantics',async()=>{const f=await fixture();await f.edit('frame.setField','acFps','95');await f.edit('frame.setField','acCeiling','0');let s=await f.read();assert.equal(s.frames.pair.ac.fps,0);assert.equal(s.frames.pair.ac.lastFps,95);assert.equal((await f.edit('frame.setField','acFps','80')).ok,false);await f.edit('frame.setField','acCeiling','60');s=await f.read();assert.equal(s.frames.pair.ac.fps,60);assert.equal(s.frames.pair.ac.ceiling,60);assert.equal(s.frames.pair.dc.fps,60);f.stop();
 for(const scope of ['global','dedicated'])for(const side of ['ac','dc']){
  const initial=scope==='dedicated'?seed():undefined;
  if(initial){initial.entries['game.exe']=profile();initial.rtss['game.exe']={enabled:true,acFps:30,dcFps:30,acCeiling:30,dcCeiling:30};}
  const f=await fixture(initial);f.state.powerSource=side;f.powerChanged();
  try{
   const opposite=side==='ac'?'dc':'ac',before=await f.read();
   const entries=JSON.parse(JSON.stringify(f.memory.view().entries)),schedule=structuredClone(f.state.schedule),other=structuredClone(before.frames.pair[opposite]);
   const writesBefore=f.counts.frameApplies;
   for(const ceiling of [30,60,0,120,30]){
    const old=await f.read(),expectedLast=ceiling||old.frames.pair[side].fps||old.frames.pair[side].lastFps;
    const globalSaves=f.counts.globalFrameSaves,saves=f.counts.saves,applies=f.counts.frameApplies;
    const changed=ceiling!==old.frames.pair[side].ceiling||ceiling!==old.frames.pair[side].fps;
    let reply=await f.edit('frame.setField',side+'Ceiling',String(ceiling),old);
    if(!reply){const id='newcontrols:'+sequence;await new Promise(setImmediate);reply=f.replies.findLast(row=>row.message.id===id)?.message;}
    assert(reply,'Missing reply for '+scope+' '+side+' ceiling='+ceiling+' '+JSON.stringify({counts:f.counts,recent:f.replies.slice(-3)}));
    assert.equal(reply.ok,true,JSON.stringify(reply));
    const current=await f.read();
    assert.deepEqual(current.frames.pair[side],{fps:ceiling,ceiling,lastFps:expectedLast},scope+' '+side+' selected ceiling becomes actual target');
    assert.deepEqual(current.frames.pair[opposite],other);
    assert.equal(reply.result.saved,changed);assert.equal(reply.result.applied,true);
    assert.equal(f.counts.frameApplies,applies+1,'Every admitted ceiling request dispatches; only changes save');
    assert.equal(f.counts.globalFrameSaves,globalSaves+Number(changed&&scope==='global'));
    assert.equal(f.counts.saves,saves+Number(changed&&scope==='dedicated'));
   }
   assert.deepEqual(f.memory.raw().entries,entries,'FPS cannot rewrite performance/input profile');
   assert.deepEqual(f.state.schedule,schedule,'FPS cannot rewrite TDP schedule');
   const stale=await f.read();await f.edit('frame.setField',side+'Ceiling','60',stale);
   const count=f.counts.frameApplies;assert.equal((await f.edit('frame.setField',side+'Ceiling','120',stale)).ok,false,'Old source cannot restore another cap');assert.equal(f.counts.frameApplies,count);
   assert(f.counts.frameApplies>writesBefore);
  }finally{f.stop();}
 }
 const model=load(fs.readFileSync(path.join(root,'src/bridge/frameRateModel.ts'),'utf8'));
 const identity=load(functions('src/bridge/deckyGameActions.ts',['gameMirrorIdentity']),{}, {gamePolicyKey}).gameMirrorIdentity;
 const {createFrameMirrorActions}=load(fs.readFileSync(path.join(root,'src/bridge/deckyFrameActions.ts'),'utf8'),{'./frameRateModel':model,'./deckyGameActions':{gameMirrorIdentity:identity}});
 const game={name:'game.exe',path:'C:/Games/game.exe',pid:10,processCreated:'100',identityGeneration:1};
 const pair=model.frameRatePair({ac:{fps:30,ceiling:30,lastFps:30},dc:{fps:30,ceiling:30,lastFps:30}}),config=seed();
 let rejectedSaves=0,applies=0,releases=0;
 const action=createFrameMirrorActions({allowed:()=>true,game:()=>game,side:()=> 'ac',power:async()=>({generation:9,phase:'ready',hardwareWritesAllowed:true}),
  acquire:()=>()=>{releases++;},read:async()=>({pair,global:pair,config,schedule:{enabled:true},game,dedicated:true,source:'save-rejection'}),key:gamePolicyKey,label:()=> 'Game',gyro:async()=>{throw Error('Unexpected gyro read');},
  save:async()=>{rejectedSaves++;throw Error('Injected save-owner rejection');},saveGlobal:async()=>{throw Error('Unexpected global save');},apply:async()=>{applies++;return true;}});
 await assert.rejects(action.execute({field:'acCeiling',value:'60'},{generation:9,gameIdentity:identity(game),controlAdmission:{frames:'save-rejection'},checkpoint:()=>{}}),/Injected save-owner rejection/);
 assert.equal(rejectedSaves,1);assert.equal(applies,0,'A rejected original save cannot reach limiter');assert.equal(releases,1,'Save rejection releases the original owner');
});
await check('invalid/unsupported frame values fail before save or original RTSS owner',async()=>{const f=await fixture();for(const [field,value]of [['acFps','NaN'],['acFps','14'],['acFps','301'],['acFps','90.1'],['acFps','090'],['acCeiling','46'],['exe','x']])assert.equal((await f.edit('frame.setField',field,value)).ok,false);assert.equal(f.counts.saves,0);assert.equal(f.counts.frameApplies,0);f.stop();});
await check('FPS save is truthful when original limiter application fails: saved pending, not applied',async()=>{const f=await fixture();f.state.frameApplyResult=false;const r=await f.edit('frame.setField','acFps','90');assert.equal(r.result.saved,true);assert.equal(r.result.applied,false);assert.equal(r.result.pending,true);assert.equal(f.state.globalFrames.ac.fps,90);f.stop();});
await check('frame private source races reject silent RTSS/global changes after snapshot',async()=>{for(const mode of ['rtss','global']){const f=await fixture(),s=await f.read();if(mode==='rtss'){const raw=f.memory.raw();raw.rtss['game.exe']={enabled:true,acFps:80,dcFps:45};f.memory.documents.set(main,JSON.stringify(raw));}else f.state.globalFrames.ac.fps=100;assert.equal((await f.edit('frame.setField','acFps','90',s)).ok,false);assert.equal(f.counts.saves,0);assert.equal(f.counts.frameApplies,0);f.stop();}});
await check('frame target identity/shared lock/power generation gates reject before mutation',async()=>{for(const mode of ['identity','lock','power','generation']){const f=await fixture(),s=await f.read();let release;if(mode==='identity')f.state.game.processCreated='reuse';if(mode==='lock')release=f.memory.lock.tryAcquireQuickAction('original-frame-editor');if(mode==='power')f.state.power.phase='pending';if(mode==='generation')f.state.power.generation++;assert.equal((await f.edit('frame.setField','acFps','90',s)).ok,false);assert.equal(f.counts.saves,0);release?.();f.stop();}});
await check('touchpad snapshot contains four global primary dropdowns plus original conditional mappings',async()=>{const f=await fixture(),s=await f.read();for(const field of ['layout','summonPosition','specialMask','rearMask'])assert.ok(s.touchpads.fields[field]);assert.equal(s.touchpads.persona,'steamdeck');assert.equal(s.touchpads.fields.layout.value,'dual');assert.equal(s.touchpads.fields.leftMode.choices[0].data,'steamdeck');assert.equal(f.counts.touchpadSaves,0);f.stop();});
await check('global touchpad changes never create EXE records, even while confirmed game is present',async()=>{const f=await fixture();const r=await f.edit('touchpad.setField','layout','single');assert.equal(r.ok,true);assert.equal(f.state.touchpads.enabled,true);assert.equal(f.state.touchpads.layout,'single');assert.deepEqual(f.memory.raw().entries,{});assert.deepEqual(f.memory.raw().rtss,{});assert.equal(f.counts.saves,0);assert.equal(f.counts.globalFrameSaves,0);assert.equal((await f.read()).touchpads.fields.singleMode.supported,true);f.stop();});
await check('summon/special/rear dropdowns preserve original mask and enabled linkage',async()=>{const f=await fixture();for(const [field,value]of [['summonPosition','same'],['specialMask','1'],['rearMask','10']])assert.equal((await f.edit('touchpad.setField',field,value)).ok,true);assert.equal(f.state.touchpads.summonEnabled,true);assert.equal(f.state.touchpads.specialEnabled,true);assert.equal(f.state.touchpads.rearEnabled,true);assert.equal(f.state.touchpads.rearMask,10);await f.edit('touchpad.setField','rearMask','0');assert.equal(f.state.touchpads.rearEnabled,false);assert.equal(f.state.touchpads.scale,100);assert.equal(f.state.touchpads.transparency,80);f.stop();});
await check('touchpads available with no confirmed game, independent of disabled game actions',async()=>{const f=await fixture();f.state.game=null;f.gameChanged();const s=await f.read();assert.equal(s.actions.touchpads,true);assert.equal(s.actions.game,false);assert.equal((await f.edit('touchpad.setField','summonPosition','same')).ok,true);assert.equal(f.counts.touchpadSaves,1);assert.equal(f.counts.saves,0);f.stop();});
await check('touchpads use global persona, not current dedicated input override',async()=>{const data=seed();data.entries['game.exe']={...profile(),padPersona:'elite',gyroOverride:'off'};const f=await fixture(data);assert.equal((await f.read()).touchpads.persona,'steamdeck');await f.edit('touchpad.setField','rearMask','5');assert.equal(f.state.touchpads.persona,'steamdeck');assert.equal(f.memory.raw().entries['game.exe'].padPersona,'elite');assert.equal(f.counts.saves,0);f.stop();});
await check('global persona switch and silent touch configuration source races reject old menu',async()=>{for(const mode of ['persona','config']){const f=await fixture(),s=await f.read();if(mode==='persona')f.state.input.outputTarget.persona='elite';else f.state.touchpads.scale=150;assert.equal((await f.edit('touchpad.setField','rearMask','5',s)).ok,false);assert.equal(f.counts.touchpadSaves,0);f.stop();}});
await check('PS/native mapping disabled when host unavailable; entering layout falls back exactly as original page',async()=>{const f=await fixture();f.state.input.outputTarget={persona:'dualsense-edge',buttonMappingEnabled:true};Object.assign(f.state.touchpads,{layout:'off',singleMode:'dualsense',leftMode:'dualsense',rightMode:'dualsense',ps5Available:false});const s=await f.read();assert.equal(s.touchpads.fields.leftMode.choices.find(o=>o.data==='dualsense').disabled,true);assert.equal((await f.edit('touchpad.setField','layout','dual')).ok,true);assert.equal(f.state.touchpads.leftMode,'wasd');assert.equal(f.state.touchpads.rightMode,'mouse');assert.equal((await f.edit('touchpad.setField','leftMode','dualsense')).ok,false);f.stop();});
await check('touchpad layout-off/single rejects hidden left-right and invalid invented mask values',async()=>{const f=await fixture();await f.edit('touchpad.setField','layout','single');for(const[field,value]of [['leftMode','wasd'],['rearMask','11'],['specialMask','99'],['singleMode','steamdeck'],['exe','game.exe']])assert.equal((await f.edit('touchpad.setField',field,value)).ok,false);assert.equal(f.counts.touchpadSaves,1);f.stop();});
await check('touchpad source ignores volatile counters but includes durable config and capability gates',async()=>{const f=await fixture(),s=await f.read();Object.assign(f.state.touchpads,{events:888,repaints:999,visible:true});assert.equal((await f.edit('touchpad.setField','rearMask','5',s)).ok,true);f.stop();});
await check('touchpad original owner failed save is not reported applied and does not write EXE data',async()=>{const f=await fixture(),originalPosition=f.state.touchpads.summonPosition;f.state.touchError=true;const r=await f.edit('touchpad.setField','summonPosition','same');assert.equal(r.ok,false);assert.equal(f.state.touchpads.summonPosition,originalPosition);assert.equal(f.counts.saves,0);assert.equal(f.memory.lock.isQuickActionBusy(),false);f.stop();});
await check('global touchpads remain editable under dedicated-input and original quick-action locks without writing the EXE profile',async()=>{
  for(const withGame of [true,false]){
    const data=seed();data.entries['game.exe']={...profile(),padPersona:'elite',gyroOverride:'racing',gyroPreset:'racing'};
    const f=await fixture(data);
    f.setControllerFrame({virtualOutput:{state:'starting',requestedPersona:'elite',startProtection:{locked:true,requestId:81,phase:'pending',persona:'elite',remainingMs:30000,elapsedMs:0,maxMs:30000,settleMs:10000}}});
    if(!withGame){f.state.game=null;f.gameChanged();}
    const before=structuredClone(f.memory.raw()),input=structuredClone(f.state.input),release=f.memory.lock.tryAcquireQuickAction('original-dedicated-profile');
    try{
      assert.equal(typeof release,'function');const s=await f.read();assert.equal(s.actions.global,false);assert.equal(s.actions.touchpads,true);
      for(const [field,value] of [['layout','single'],['summonPosition','same'],['specialMask','1'],['rearMask','5']]){
        assert.equal((await f.edit('touchpad.setField',field,value)).ok,true);assert.equal(f.memory.lock.isQuickActionBusy(),true);
      }
      assert.equal(f.counts.touchpadSaves,4);assert.equal(f.counts.saves,0);assert.equal(f.counts.inputSaves,0);
      assert.deepEqual(f.memory.raw(),before);assert.deepEqual(f.state.input,input);assert.equal(f.state.touchpads.persona,'steamdeck');
    }finally{release?.();f.stop();}
    assert.equal(f.memory.lock.isQuickActionBusy(),false);
  }
});
await check('pending power still protects global touchpad saves without adding timers or retries',async()=>{
  const f=await fixture(),s=await f.read();f.state.power.phase='pending';
  assert.equal((await f.edit('touchpad.setField','summonPosition','same',s)).ok,false);assert.equal(f.counts.touchpadSaves,0);
  assert.equal(f.memory.lock.isQuickActionBusy(),false);f.stop();
});
let screenOriginalModule;const screenOriginal=()=>screenOriginalModule??=load(fs.readFileSync(path.join(root,'src/bridge/screenTouchpads.ts'),'utf8'),{
  './ipc':{isNativeRuntime:false},
  './powerLifecycleState':{getSharedPowerLifecycle:()=>{throw Error('Use the explicit mirror touchpad fixture port');}},
  './screenTouchpadDefaults':load(fs.readFileSync(path.join(root,'src/bridge/screenTouchpadDefaults.ts'),'utf8')),
  './bootModeGlobalPreferences':{captureBootPreferenceWrite:()=>{throw Error('Unexpected boot preference write');}},
});
await check('an in-flight touchpad save never takes or releases the YMCC cross-view quick-action lock',async()=>{
  const adapter=load(fs.readFileSync(path.join(root,'src/bridge/deckyTouchpadActions.ts'),'utf8'),{'./screenTouchpads':screenOriginal()});
  const lock=load(fs.readFileSync(path.join(root,'src/bridge/quickActionLock.ts'),'utf8'));
  const state={...screenOriginal().screenTouchpadDefaults('disabled'),ok:true,available:true,persona:'disabled'};
  const fields=adapter.touchpadMirrorFields('disabled',false,state),source=adapter.touchpadMirrorSource('disabled',false,state);
  let finishSave,entered=false;const pendingSave=new Promise(resolve=>{finishSave=resolve;});
  const actions=adapter.createTouchpadMirrorActions({allowed:()=>true,read:async()=>({persona:'disabled',virtualEnabled:false,state,fields,source}),
    capturePower:()=>({wire:{powerScope:[1,0,0],powerPublicationRevision:1},current:()=>true}),
    power:async()=>({generation:1,suspendSerial:0,observedNotificationSequence:0,publicationRevision:1,known:true,phase:'ready',hardwareWritesAllowed:true}),
    acquire:lock.tryAcquireQuickAction,set:async patch=>{entered=true;await pendingSave;return {...state,...patch};}});
  const saving=actions.execute({field:'summonPosition',value:'same'},{generation:1,revision:1,controlAdmission:{touchpads:source},checkpoint:()=>{}});
  await flush();assert.equal(entered,true);assert.equal(lock.isQuickActionBusy(),false);
  const release=lock.tryAcquireQuickAction('YMCC-dedicated-editor');assert.equal(typeof release,'function');
  try{finishSave();assert.equal((await saving).saved,true);assert.equal(lock.isQuickActionBusy(),true);}finally{release();}
  assert.equal(lock.isQuickActionBusy(),false);
});
async function standaloneFixture(initialMode=screenOriginal().screenTouchpadDefaults('disabled').standaloneSpecialMode){const f=await fixture();f.state.input.outputTarget={persona:'disabled',buttonMappingEnabled:false};f.state.touchpads={...screenOriginal().screenTouchpadDefaults('disabled'),standaloneSpecialMode:initialMode,ok:true,available:true,visible:false,persona:'disabled',steamDeckAvailable:false,ps5Available:false};return f;}
await check('disabled global persona exposes original independent-key modes without enabling virtual touch mapping',async()=>{const f=await standaloneFixture(),s=await f.read();assert.equal(s.touchpads.fields.standaloneSpecialMode.supported,true);assert.deepEqual(s.touchpads.fields.standaloneSpecialMode.choices.map(o=>o.data),['off','steamdeck','ps5']);assert.equal(s.touchpads.fields.specialMask.supported,false);assert.equal(s.touchpads.fields.rearMask.supported,false);for(const key of ['leftMode','rightMode','singleMode'])assert.ok(!s.touchpads.fields[key].choices.some(o=>o.data==='steamdeck'||o.data==='dualsense'));assert.equal(f.counts.touchpadSaves,0);f.stop();});
await check('independent Steam/PS pairs save only standaloneSpecialMode through original global owner',async()=>{const f=await standaloneFixture('off');Object.assign(f.state.touchpads,{enabled:true,layout:'dual',leftMode:'wasd',rightMode:'mouse',singleMode:'arrows'});const original=structuredClone(f.state.touchpads),input=structuredClone(f.state.input);for(const value of ['steamdeck','ps5','off']){assert.equal((await f.edit('touchpad.setField','standaloneSpecialMode',value)).ok,true);assert.deepEqual({...f.state.touchpads,standaloneSpecialMode:original.standaloneSpecialMode},original);}assert.equal(f.counts.touchpadSaves,3);assert.deepEqual(f.state.input,input);assert.equal(f.counts.inputSaves,0);assert.equal(f.counts.saves,0);assert.equal(f.counts.frameApplies,0);f.stop();});
await check('independent functional keys remain global with no confirmed game',async()=>{const f=await standaloneFixture();f.state.game=null;f.gameChanged();assert.equal((await f.edit('touchpad.setField','standaloneSpecialMode','steamdeck')).ok,true);assert.equal(f.counts.saves,0);assert.deepEqual(f.memory.raw().entries,{});f.stop();});
await check('virtual persona retains original special masks and rejects standalone writes',async()=>{const f=await fixture(),s=await f.read();assert.equal(s.touchpads.fields.standaloneSpecialMode,undefined);assert.equal((await f.edit('touchpad.setField','standaloneSpecialMode','steamdeck')).ok,false);assert.equal(f.counts.touchpadSaves,0);assert.equal((await f.edit('touchpad.setField','specialMask','1')).ok,true);f.stop();});
await check('independent mode config races invalidate old source but runtime status counters do not',async()=>{const f=await standaloneFixture(),s=await f.read();f.state.touchpads.standaloneSpecialMode='ps5';assert.equal((await f.edit('touchpad.setField','summonPosition','same',s)).ok,false);assert.equal(f.counts.touchpadSaves,0);const fresh=await f.read();Object.assign(f.state.touchpads,{standaloneSpecialStatus:'idle',standaloneSpecialRequests:12,standaloneSpecialCompleted:11});assert.equal((await f.edit('touchpad.setField','standaloneSpecialMode','steamdeck',fresh)).ok,true);f.stop();});
await check('invalid or absent backend independent-key mode never creates a virtual-mask workaround',async()=>{const f=await standaloneFixture();assert.equal((await f.edit('touchpad.setField','standaloneSpecialMode','microphone')).ok,false);assert.equal(f.counts.touchpadSaves,0);f.stop();for(const mode of [undefined,'microphone']){const missing=await standaloneFixture();if(mode===undefined)delete missing.state.touchpads.standaloneSpecialMode;else missing.state.touchpads.standaloneSpecialMode=mode;const s=await missing.read();assert.equal(s.touchpads.fields.standaloneSpecialMode.supported,false);assert.equal((await missing.edit('touchpad.setField','standaloneSpecialMode','steamdeck',s)).ok,false);assert.equal(missing.counts.touchpadSaves,0);assert.equal(missing.state.touchpads.specialMask,0);assert.equal(missing.state.input.outputTarget.buttonMappingEnabled,false);missing.stop();}});

await check('exact production client accepts all eight touchpad fields and relays independent save to the original host',async()=>{
  const steamContext=load(fs.readFileSync(path.join(root,'decky-plugin/src/steamRunningContext.ts'),'utf8'));
  const {MirrorClient}=load(fs.readFileSync(path.join(root,'decky-plugin/src/mirrorClient.ts'),'utf8'),{
    './steamRunningContext':steamContext,
    './performanceModel':load(fs.readFileSync(path.join(root,'decky-plugin/src/performanceModel.ts'),'utf8')),
    '../../src/bridge/gameSteamContextModel':load(fs.readFileSync(path.join(root,'src/bridge/gameSteamContextModel.ts'),'utf8')),
  });
  const f=await standaloneFixture(),snapshot=await f.read(),timers=new Map(),listeners=new Map();let id=0;
  const socket={sent:[],addEventListener:(event,callback)=>listeners.set(event,callback),send:body=>socket.sent.push(JSON.parse(body)),close:()=>listeners.get('close')?.()};
  const client=new MirrorClient({bootstrap:()=>({runId,endpoint:'ws://127.0.0.1:12345/mirror',token:'INERT-TEST-ONLY'}),socket:()=>socket,
    schedule:(action,delay)=>{timers.set(++id,{action,delay});return id;},cancel:id=>timers.delete(id),clientId:'standalone-client'});
  client.setVisible(true);listeners.get('open')();listeners.get('message')({data:JSON.stringify({type:'snapshot',runId,snapshot})});
  assert.equal(client.snapshot().connected,true);assert.equal(Object.keys(client.snapshot().snapshot.touchpads.fields).length,8);
  const save=client.mutate('touchpad.setField',{field:'standaloneSpecialMode',value:'ps5'},client.snapshot().snapshot),request=socket.sent.at(-1);
  assert.equal(request.command,'touchpad.setField');assert.deepEqual(request.args,{field:'standaloneSpecialMode',value:'ps5'});assert.equal(request.identity,undefined);
  f.emit('deckySidebar.mirrorRequest',{...peer,request});await flush();const reply=f.replies.findLast(r=>r.message.id===request.id).message;
  assert.equal(reply.ok,true);listeners.get('message')({data:JSON.stringify(reply)});await save;
  assert.equal(f.state.touchpads.standaloneSpecialMode,'ps5');assert.equal(f.counts.touchpadSaves,1);assert.equal(f.counts.saves,0);assert.equal(f.counts.inputSaves,0);assert.equal(timers.size,0);
  // The existing eight-field protocol bound is unchanged; a ninth field still fails closed.
  const excessive=structuredClone(snapshot);excessive.revision++;excessive.touchpads.fields.extra={...excessive.touchpads.fields.layout};
  listeners.get('message')({data:JSON.stringify({type:'snapshot',runId,snapshot:excessive})});assert.equal(client.snapshot().connected,false);
  client.dispose();f.stop();
});

await check('an FPS-only edit in an active legacy dedicated profile cannot also remember persona/gyro or performance fields',async()=>{
 const initial=seed();initial.entries['game.exe'].padPersona='follow';initial.entries['game.exe'].gyroOverride='follow';delete initial.entries['game.exe'].gyroPreset;
 const f=await fixture(initial),before=structuredClone(f.memory.view().entries),r=await f.edit('frame.setField','acFps','45');assert.equal(r.ok,true,JSON.stringify(r));assert.deepEqual(structuredClone(f.memory.view().entries),before,'FPS intent must not freeze unrelated inherited input');assert.equal(f.memory.view().rtss['game.exe'].acFps,45);assert.equal(f.counts.inputSaves,0);assert.equal(f.counts.frameApplies,1);f.stop();
});


await check('a committed FPS edit cannot dispatch an old apply across a new power generation',async()=>{
 let owner;const f=await fixture(undefined,{readHooks:{frameCommit:async()=>{owner.state.power.generation++;owner.powerChanged();}}});owner=f;
 const r=await f.edit('frame.setField','acFps','90');assert.equal(r.ok,true);assert.equal(r.result.saved,true);assert.equal(r.result.applied,false);assert.equal(r.result.pending,true);assert.equal(f.state.globalFrames.ac.fps,90);assert.equal(f.counts.globalFrameSaves,1);assert.equal(f.counts.frameApplies,0);f.stop();
});
await check('Decky FPS keeps its original publication from relay refresh through RTSS acknowledgement',async()=>{
 for(const stage of ['refresh','apply','current']){
   let armed=false,owner,entered,release;
   const atBoundary=new Promise(resolve=>{entered=resolve;});
   const hold=new Promise(resolve=>{release=resolve;});
   const f=await fixture(undefined,{readHooks:{
     frames:async()=>{if(stage==='refresh'&&armed){armed=false;entered();await hold;}},
     frameApply:async()=>{if(stage==='apply'){entered();await hold;}return true;},
   }});owner=f;
   try{
     const snapshot=await f.read();
     if(stage==='refresh'){armed=true;f.scheduleChanged();}
     const completion=f.edit('frame.setField','acFps','90',snapshot);
     if(stage!=='current'){
       await Promise.race([atBoundary,completion.then(()=>{throw Error('FPS boundary not reached: '+stage);})]);
       owner.state.power={...owner.state.power,publicationRevision:owner.state.power.publicationRevision+1};
       owner.powerChanged();release();
     }
     await completion;
     await flush();
     const result=f.replies.findLast(row=>row.message.id==='newcontrols:'+sequence)?.message;
     if(stage==='refresh'){
       assert.equal(result?.ok,false,'original relay publication retired before the write');
       assert.equal(f.counts.globalFrameSaves,0);
       assert.equal(f.counts.frameApplies,0);
     }else{
       assert.equal(result?.result?.saved,true);
       assert.equal(result.result.applied,stage==='current','late RTSS success cannot confirm the old request');
       assert.equal(result.result.pending,stage!=='current');
       assert.equal(f.counts.globalFrameSaves,1);
       assert.equal(f.counts.frameApplies,1);
     }
   }finally{release();f.stop();}
 }
});
await check('a queued global FPS save cannot borrow a later Ready publication',async()=>{
 let owner,permit;const f=await fixture(undefined,{readHooks:{frameBeforeCommit:async power=>{
   permit=power;owner.state.power.publicationRevision++;owner.powerChanged();
 }}});owner=f;
 try{const before=structuredClone(f.state.globalFrames);const r=await f.edit('frame.setField','acFps','90');
   assert.equal(r?.ok,false);assert.equal(permit?.powerPublicationRevision,1);
   assert.deepEqual(structuredClone(f.state.globalFrames),before);assert.equal(f.counts.globalFrameSaves,0);assert.equal(f.counts.frameApplies,0);
 }finally{f.stop();}
});
await check('dedicated FPS save carries its original publication through the atomic write',async()=>{
 const f=await fixture(seed());
 try{
   const r=await f.edit('frame.setField','acFps','45');assert.equal(r?.result?.applied,true,JSON.stringify(r));
   const writes=f.memory.calls.filter(([verb])=>verb==='write');assert(writes.length>0);
   for(const [, , options] of writes){
     assert.equal(options.requireExactPowerPublication,true);
     assert.equal(options.powerPublicationRevision,1);
     assert.deepEqual(structuredClone(options.powerScope),[f.state.power.generation,0,0]);
   }
 }finally{f.stop();}
});

for(const feature of ['touchpad','monitor'])await check('Decky '+feature+' retains its publication through relay dispatch',async()=>{
 let armed=false,advanced=false,f;
 const args=feature==='monitor'?{enabled:false}:{field:'layout',value:'off'};
 const command=feature==='monitor'?'monitor.setEnabled':'touchpad.setField';
 f=await fixture(undefined,{readHooks:{relayClone:value=>{
   if(armed&&JSON.stringify(value)===JSON.stringify(args)){
     armed=false;advanced=true;
     f.state.power={...f.state.power,publicationRevision:f.state.power.publicationRevision+1};
     f.emit('power.lifecycleChanged',structuredClone(f.state.power));
   }
   return structuredClone(value);
 }}});
 try{
   const send=async view=>{
     const id='sleep-publication:'+ ++sequence;
     f.emit('deckySidebar.mirrorRequest',{...peer,request:{command,runId,clientId:'sleep-publication',id,sequence,
       generation:view.generation,revision:view.revision,args}});
     await flush();
     return f.replies.findLast(row=>row.message.id===id)?.message;
   };
   const snapshot=await f.read();armed=true;
   const retired=await send(snapshot);
   assert(advanced,'publication advanced at the relay-to-owner dispatch boundary');
   assert.equal(f.getSharedPower()?.publicationRevision,f.state.power.publicationRevision);
   const saves=()=>feature==='monitor'?f.counts.monitorSaves:f.counts.touchpadSaves;
   assert.equal(retired?.ok,false,'the old request must retire before saving');
   assert.equal(saves(),0);
   assert.equal((await send(await f.read()))?.result?.applied,true,'a fresh user request can apply');
   assert.equal(saves(),1);
 }finally{f.stop();}
});
await check('Decky monitor retains the saved preference when its display acknowledgement arrives late',async()=>{
 const f=await fixture();
 let finish;
 try{
   const applied=[];
   f.state.monitorApplyHook=prefs=>{
    applied.push(prefs.enabled);
    return applied.length===1?new Promise(resolve=>{finish=resolve;}):Promise.resolve({ok:true,applied:'off',phase:'done'});
   };
   const snapshot=await f.read(),id='monitor-late:'+ ++sequence;
   f.emit('deckySidebar.mirrorRequest',{...peer,request:{command:'monitor.setEnabled',runId,clientId:'monitor-late',id,sequence,
     generation:snapshot.generation,revision:snapshot.revision,args:{enabled:false}}});
   await flush();
   assert.equal(f.state.monitor.enabled,false);
   assert.equal(f.counts.monitorSaves,1);
   assert.equal(f.counts.monitorApplies,1);
   assert.equal(typeof finish,'function');
   f.state.power={...f.state.power,publicationRevision:f.state.power.publicationRevision+1};
   f.emit('power.lifecycleChanged',structuredClone(f.state.power));
   assert.equal(f.getSharedPower()?.publicationRevision,f.state.power.publicationRevision);
   finish({ok:true,applied:'off',phase:'done'});await flush();
   const reply=f.replies.findLast(row=>row.message.id===id)?.message;
   assert.equal(reply?.result?.saved,true);
   assert.equal(reply.result.applied,false);
   assert.equal(reply.result.pending,true);
   // The current power owner re-applies the saved OFF once after the
   // late ACK. It must neither save again nor replay ON.
   assert.equal(f.counts.monitorSaves,1);
   assert.deepEqual(applied,[false,false]);
   assert.equal(f.counts.monitorApplies,2);
   f.state.power.publicationRevision++;
   f.emit('power.lifecycleChanged',structuredClone(f.state.power));await flush();
   assert.equal(f.counts.monitorApplies,2);
 }finally{finish?.({ok:false});f.stop();}
});
await check('Decky touchpad write refuses a superseded exact Ready publication',async()=>{
 let owner,wire;const f=await fixture(undefined,{readHooks:{touchpadBeforeSave:permit=>{
   wire=structuredClone(permit?.wire);owner.state.power.publicationRevision++;owner.powerChanged();
 }}});owner=f;
 try{
   const r=await f.edit('touchpad.setField','layout','off');
   assert.equal(r?.ok,false);assert.equal(f.counts.touchpadSaves,0);
   assert.deepEqual(wire,{powerScope:[f.state.power.generation,0,0],powerPublicationRevision:1});
 }finally{f.stop();}
});
await check('Decky touchpad late committed receipt does not claim application',async()=>{
 let owner;const f=await fixture(undefined,{readHooks:{touchpadAfterSave:()=>{
   owner.state.power.publicationRevision++;owner.powerChanged();
 }}});owner=f;
 try{
   const r=await f.edit('touchpad.setField','layout','off');
   assert.equal(r?.result?.saved,true);assert.equal(r.result.applied,false);assert.equal(r.result.pending,true);
   assert.equal(f.counts.touchpadSaves,1);assert.equal(f.state.touchpads.layout,'off');
 }finally{f.stop();}
});
await check('touchpad sender does not replace the supplied Ready permit',async()=>{
 const sent=[];
 const owner=load(fs.readFileSync(path.join(root,'src/bridge/screenTouchpads.ts'),'utf8'),{
   './ipc':{isNativeRuntime:true,invoke:async(command,args)=>{sent.push([command,structuredClone(args)]);return {ok:false,settingsSaved:true};}},
   './powerLifecycleState':{getSharedPowerLifecycle:()=>{throw Error('Original permit must not be replaced');}},
   './screenTouchpadDefaults':screenOriginal(), './bootModeGlobalPreferences':{},
 });
 const wire={powerScope:[7,2,9],powerPublicationRevision:12};let current=true;
 const permit={wire,current:()=>current};
 assert.equal((await owner.screenTouchpadsSet({summonPosition:'same'},'steamdeck',permit)).settingsSaved,true);
 current=false;
 await assert.rejects(owner.screenTouchpadsSet({summonPosition:'same'},'steamdeck',permit),/电源状态已变化/);
 assert.deepEqual(sent,[['screenTouchpads.set',{persona:'steamdeck',config:{summonPosition:'same',summonPlacementVersion:1},...wire}]]);
});
for(const boundary of ['touchpadBeforeSave','touchpadAfterSave']){
 await check('touchpad stale permit across two complete suspend cycles: '+boundary,async()=>{
  let owner,invoked=0;
  const f=await fixture(undefined,{readHooks:{[boundary]:()=>{
   ++invoked;
   const p=owner.state.power;
   for(let cycle=0;cycle<2;cycle++)for(const ready of [false,true]){
    if(!ready)++p.suspendSerial;
    ++p.observedNotificationSequence;++p.publicationRevision;
    p.phase=ready?'ready':'suspended';p.hardwareWritesAllowed=ready;
    owner.powerChanged();
   }
  }}});
  owner=f;
  try{
   const initial=structuredClone(f.state.touchpads);
   const r=await f.edit('touchpad.setField','layout','off');
   assert.equal(invoked,1);assert.equal(f.state.power.phase,'ready');
   if(boundary==='touchpadBeforeSave'){
    assert.equal(r?.ok,false);assert.equal(f.counts.touchpadSaves,0);
    assert.deepEqual(f.state.touchpads,initial);
   }else{
    assert.equal(r?.result?.saved,true);assert.equal(r.result.applied,false);
    assert.equal(r.result.pending,true);assert.equal(f.counts.touchpadSaves,1);
    assert.equal(f.state.touchpads.layout,'off');
   }
  }finally{f.stop();}
 });
}
assert(!requestedCases.size||cases.length===requestedCases.size,'Unknown original frame case selection');
if(!process.argv.includes('--stdout')){
  const {validation,writeValidation}=await import('./fixtures/decky_task_paths.mjs');
  writeValidation(path.join(validation,'MAINLINE23-FRAME-TOUCHPAD.json'),JSON.stringify({selection:[...requestedCases],notRun,fullOriginalSuiteExecuted:!requestedCases.size,cases:cases.length,results:cases,productionHostRelayAdapters:true,originalStore:true,independentFrameModel:true,touchpadsGlobalOnly:true,realConfigWrites:0,hardwareWrites:0},null,2));
}
console.log('Frame/touchpad '+(requestedCases.size?'SELECTED ':'')+'PASS '+cases.length);

}
