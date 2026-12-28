import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import vm from 'node:vm';
// Offline test: only the pinned Valve method is evaluated. No Steam process,
// controller, network, sleep, or game is touched. Pass the verified source index.
const defaultProfiles = [
  {
    "channel": "stable",
    "version": "1788652215",
    "bundleSha256": "f9606b111203c9140dcdd6fc016a0ee00e4c8406aeb786187c42873f08d071fb",
    "methodLength": 998,
    "methodFnv1a32": 2265414143,
    "packageSha256": "791e7069a239ffb07366193b17ed93fe9c3b6e131fd766c505e3a7029e9c5f57"
  },
  {
    "channel": "publicbeta",
    "version": "1791856936",
    "bundleSha256": "e2123c10531bed1855dbaa4366e688d3acb32319c9a9695a70c64d62e24e7db7",
    "methodLength": 1038,
    "methodFnv1a32": 4095097876,
    "packageSha256": "012f3d0a5799278e0e404e568f20df1f0d37d50556f4562f46fc4f8dcea3bf8a"
  }
];
// The original two-profile default stays unchanged. New source coverage is explicit.
const scopeProfileAt=process.argv.indexOf('--scope-profile');
const scopeProfile=scopeProfileAt<0?'':process.argv[scopeProfileAt+1];
assert(scopeProfileAt<0||['valve-win64-1794424036','valve-win64-1797451042','valve-win64-1797911173'].includes(scopeProfile),'unknown or empty scope profile');
const expectScopeRejected=process.argv.includes('--expect-scope-rejected');
assert(!expectScopeRejected||(scopeProfile&& !process.argv.includes('--expect-beta-rejected')),'source rejection control requires the explicit new profile');
// Local Dec 21 build: same two methods, not the same bundle. Do not
// substitute its digest for the earlier manifest-verified package.
const installedDecember=scopeProfile==='valve-win64-1797911173';
const december=installedDecember||scopeProfile==='valve-win64-1797451042';
const profiles=installedDecember?[{channel:'stable',version:'1797911173',scopeVersion:'1797451042',
  bundleSha256:'507db07fded9662e992e7329aa06e4a1ae1a8d2f7c2b4ac98c5ee01831460e43',methodLength:932,methodFnv1a32:47543343}]:
  december?[{channel:'stable',version:'1797451042',bundleSha256:'3478474b3bea5268fa431b36c25e0413620f718a33a7a20bf860484fa3dcf737',methodLength:932,methodFnv1a32:47543343,packageSha256:'64894033048111ee15022721076ef5d8f8c36c494c6b6ed80dac0cd71712eaff'}]:
  scopeProfile?[{channel:'stable',version:'1794424036',bundleSha256:'4b818cd371388e06c66fe8c0bb592b7dfd4a6fb55eb56844d1b360b64aec3046',methodLength:1043,methodFnv1a32:3939488289,packageSha256:'c4ef0ef15369de9076657e67af5b218d95d71402ed3f92a1b3d096fb06a7b69b'}]:defaultProfiles;
const arg = name => process.argv[process.argv.indexOf(name) + 1];
// Optional cross-boundary run using the actual serialized request sent to the
// offline Steam transport by sleep_steam_only_selftest.py. Never fill a field.
let nativeWake,manualOrders;
if(process.argv.includes('--native-wake-log')){
  assert(december&&!expectScopeRejected,'a native wake replay requires the December profile');
  const log=fs.readFileSync(arg('--native-wake-log'),'utf8').split(/\r?\n/);
  const tag='WIN5_WAKE_REQUEST ',requests=log.filter(line=>line.startsWith(tag));
  assert.equal(requests.length,1);
  assert(log.some(line=>line.startsWith('PASS Win5 wake 12523239 '))&&log.includes('nativeReturn 0'));
  nativeWake=JSON.parse(requests[0].slice(tag.length));
  assert.equal(nativeWake.operation,'sleep.reconcile');
  assert.equal(nativeWake.contactProof.power,'12523239');
  const orders=log.filter(line=>line.startsWith('WIN5_MANUAL_ORDER ')).map(line=>line.replace(/\r$/,''));
  if(orders.length){
    assert.deepEqual(orders,['WIN5_MANUAL_ORDER 17218 0','WIN5_MANUAL_ORDER 17218 1']);
    manualOrders=orders.map(line=>Number(line.split(' ')[1]));
  }
}
const pinnedLocal=process.argv.includes('--pinned-december-bundle');
assert(!installedDecember||pinnedLocal,'the local December profile needs an explicit pinned bundle');
assert(!pinnedLocal||december&&!process.argv.includes('--source-index')&&!expectScopeRejected,'ambiguous bundle selection');
assert(pinnedLocal||process.argv.includes('--source-index'), 'pass --source-index pointing to the manifest-verified Valve source index');
const index = pinnedLocal?null:JSON.parse(fs.readFileSync(arg('--source-index'), 'utf8'));
const expectBetaRejected = process.argv.includes('--expect-beta-rejected');
const source = fs.readFileSync('native/steam_live.js', 'utf8');
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const fnv = text => { let value = 2166136261; for (let i=0;i<text.length;i++) value=Math.imul(value^text.charCodeAt(i),16777619)>>>0;return value; };
function extractMethod(text,marker='ScopeRunningApps(){') {
  const start=text.indexOf(marker);
  assert(start>=0 && text.indexOf(marker,start+1)<0,'unique Valve method required: '+marker);
  let depth=0,quote=null,escape=false;
  for(let i=start+marker.length-1;i<text.length;i++) {
    const c=text[i];
    if(quote){if(escape)escape=false;else if(c==='\\')escape=true;else if(c===quote)quote=null;continue;}
    if(c==='"'||c==="'"||c==='`'){quote=c;continue;}
    if(c==='{')depth++;else if(c==='}'&&--depth===0)return text.slice(start,i+1);
  }
  throw Error('unclosed Valve method');
}
// Replay the gamepad library action, with no desktop or Steam transport.
// Only the already hash-checked December bundle can enter this test.
function gamepadActions(profile,bundle,method){
  const funcs=['vU(e,t,n)','TWn(e,t)','SU(e,t,n,r,i)','AWn(e,t)','kWn(e,t,n,r)']
    .map(signature=>extractMethod(bundle,'function '+signature+'{')).join('\n');
  const setRunning=extractMethod(bundle,'SetRunningApp(e){');
  const actions=bundle.match(/var ff=`Play`,[^;]+?Of=`ResumeGameInProgress`/g);
  assert.equal(actions?.length,1);
  for(const [kind,status,another,overlays] of [
    [1,4,false,1],[0x40000000,4,false,1],[0x40000000,11,false,1],
    [0x40000000,11,false,0],[0x40000000,11,true,1],[0x40000000,1,false,1]
  ]) {
    const f=fixture(profile,method,{local:status,rawRunning:another?[945360]:[]});
    const id=f.target.appid,stats={raise:0,navigate:0,focus:0,launch:0};
    if(another)f.apps[1]={appid:945360,local_per_client_data:{display_status:4}};
    const local=f.target.local_per_client_data;
    const card={...f.target,app_type:kind,gameid:'fixture',
      BIsAppBlocked:()=>false,BIsSteamVR:()=>false,GetGameID:()=>'fixture',
      GetPerClientData:()=>local,BIsPerClientDataLocal:r=>r===local};
    const win={IsGamepadUIWindow:()=>true,IsGamepadUIOverlayWindow:()=>false,IsAnyVRWindow:()=>false};
    Object.assign(f.scope.WindowStore,{GetWindowInstanceFromWindow:()=>win,GetOverlayInstances:app=>{
      assert.equal(app,id);
      return overlays?[{NavigateToRunningApp(){++stats.navigate}}]:[];
    }});
    f.scope.m_WindowStore.SetFocusedAppWindowID=app=>{assert.equal(app,id);++stats.focus};
    f.scope.IsGamepadUIWindowActive=()=>true;
    const ctx={$:f.scope,Ct:()=>({IN_GAMESCOPE:false}),I5:{CurrentSceneAppID:0},
      wl:0x40000000,El:8192,Dl:2048,Cl:65536,rn:assert,
      un:(list,app)=>{const i=list.indexOf(app);if(i>=0)list.splice(i,1)},
      lj:{BHasRecentlyLaunched:()=>false,MarkAppAsRecentlyLaunched(){}},
      SteamClient:{Apps:{RaiseWindowForGame(){++stats.raise},RunGame(){++stats.launch}}}};
    const api=vm.runInNewContext(actions[0]+';'+funcs+';({vU,SU,'+setRunning+'})',ctx,{timeout:1000});
    f.scope.SetRunningApp=api.SetRunningApp;
    f.scope.ScopeRunningApps();
    const listed=()=>f.scope.m_runningAppIDs.includes(id);
    const initial=listed();
    assert.equal(initial,status===4||status===1);
    const action=api.vU(win,card,'local');
    assert.equal(action,status===4?'ResumeGameInProgress':status===11?'Play':'Cancel');
    // Exercise Resume even on a stopped card. A different running game
    // can make this temporarily change the order without restoring status.
    api.SU('ResumeGameInProgress',card,'local',100,win)();
    const temporary=listed();
    assert.equal(temporary,initial||another);
    assert.deepEqual(stats,{raise:overlays,navigate:overlays,focus:1,launch:0});
    f.scope.ScopeRunningApps();
    const afterRescope=listed();
    assert.equal(afterRescope,initial);
    assert.equal(f.scope.m_runningAppIDs.includes(945360),another);
    assert.equal(card.local_per_client_data.display_status,status);
    if(action==='Play'){
      api.SU(action,card,'local',100,win)();
      assert.equal(stats.launch,1);
    }
    rows.push({case:'gamepad-action',kind,status,another,overlays,action,initial,temporary,
      afterRescope,runGameMockCalls:stats.launch,actualBackendVerified:false});
  }
}
const rows=[];
function fixture(profile,method,options={}) {
  const {rawRunning=[],drift=false,tamper=false}=options,local=('local' in options)?options.local:4;
  let account=42;const stats={calls:0,retired:[]};
  const target=Object.freeze({appid:-1895035161,display_name:'original shortcut',local_per_client_data:Object.freeze({display_status:local}),selected_per_client_data:Object.freeze({display_status:4})});
  const stopped=Object.freeze({appid:945360,local_per_client_data:Object.freeze({display_status:11})});
  const apps=[target,stopped];
  const enumRoot={Ul:{Fi:4,Vv:1}},desktop={VE:413080},client={s5U:769},appStore={tw:{allApps:apps}};
  const platform={rf:()=>false},log={Debug(){},IsDebugEnabled:()=>false};
  const mobx={h5(fn){stats.calls++;if(drift)account=43;fn();},HO:value=>value};
  const globals=profile.version==='1794424036'?{G:enumRoot,at:desktop,r:client,Lt:appStore,ie:platform,Qi:log,ot:mobx}:profile.channel==='stable'?{ze:enumRoot,Ve:desktop,m:client,J:appStore,y:platform,wt:log,n:mobx}:{ce:enumRoot,F:desktop,l:client,ke:appStore,I:platform,Di:log,e:mobx};
  if(december)Object.assign(globals,{yn:()=>false,M9:log,m9:appStore.tw,Ot:mobx.h5,Ft:mobx.HO});
  const actual=tamper?method.replace('ScopeRunningApps - App ','ScopeRunningApps ? App '):method;
  assert(!tamper||actual!==method);
  const scope=vm.runInNewContext('({'+actual+'})',globals,{timeout:1000});
  Object.assign(scope,{m_runningAppIDs:[...rawRunning],m_remoteClientStreams:[],m_WindowStore:{BHasAppWindow:()=>true,OnAppNoLongerRunning:id=>stats.retired.push(id)},WindowStore:{GetAppWindowIDs:()=>[]}});
  assert.equal(Function.prototype.toString.call(scope.ScopeRunningApps),actual);
  const window={settingsStore:{m_CMInterface:{steamid:{GetAccountID:()=>account}}},appStore:{m_mapApps:new Map(apps.map(o=>[o.appid,o]))},SteamUIStore:scope};
  const SteamClient={};
  const fn=vm.runInNewContext(source,{window,SteamClient,performance:options.clock??performance,setTimeout,clearTimeout,console},{timeout:1000});
  return {fn,scope,stats,target,window,SteamClient,apps,request:{operation:'sleep.reconcile',account:42,appids:[2399932135]}};
}
for(const profile of profiles) {
  const item=index?.find(row=>row.channel===profile.channel&&row.version===profile.version);
  if(!pinnedLocal)assert(item?.verifiedAgainstOfficialManifest&&item.sha256===profile.packageSha256,'official package provenance mismatch');
  const file=pinnedLocal?arg('--pinned-december-bundle'):item.sources.find(row=>row.symbols?.ScopeRunningApps).path;
  const raw=fs.readFileSync(file);assert.equal(sha256(raw),profile.bundleSha256,'pinned Valve source changed');
  const bundle=raw.toString('utf8'),method=extractMethod(bundle);
  const update=december?extractMethod(bundle,'UpdateAppOverview(e){'):null;
  assert.equal(method.length,profile.methodLength);assert.equal(fnv(method),profile.methodFnv1a32);
  if(installedDecember){assert.equal(update.length,1110);assert.equal(fnv(update),3951810306);}
  if(expectScopeRejected){
    const f=fixture(profile,method,{local:4,rawRunning:[945360]}),r=await f.fn(f.request);
    assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-rescope-schema-changed');assert.equal(f.stats.calls,0);
    rows.push({channel:profile.channel,case:'exact-new-official-body-before-adaptation',result:'rejected-with-zero-writes',reason:r.reason,contract:r.rescopeContract});continue;
  }
  for(const local of [4,1]) {
    const f=fixture(profile,method,{local,rawRunning:[945360]});const r=await f.fn(f.request);
    if(expectBetaRejected&&profile.channel==='publicbeta') {
      assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-rescope-schema-changed');assert.equal(f.stats.calls,0);
      rows.push({channel:profile.channel,case:'real-running-'+local,result:'baseline-beta-rejected',reason:r.reason});continue;
    }
    assert(r.ok&&r.mutated&&r.runtimeAccepted&&!r.healthVerified);assert.equal(f.stats.calls,1);
    assert.deepEqual([...f.scope.m_runningAppIDs],[-1895035161]);assert.equal(f.target.local_per_client_data.display_status,local);
    assert.equal(r.gameInput,'unknown');if(!expectBetaRejected)assert.equal(r.rescopeContract.profile,'valve-win64-'+(profile.scopeVersion??profile.version));
    const again=await f.fn(f.request);assert(again.ok&&!again.mutated);assert.equal(f.stats.calls,1);
    rows.push({channel:profile.channel,case:'real-running-'+local,result:'one-native-rescope-then-noop',contract:r.rescopeContract});
  }
  for(const local of [11,0,null,undefined]) {
    const f=fixture(profile,method,{local});const r=await f.fn(f.request);
    assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-backend-not-running');assert.equal(f.stats.calls,0);assert.equal(f.scope.m_runningAppIDs.length,0);
    rows.push({channel:profile.channel,case:'non-running-'+String(local),result:'rejected-with-zero-writes'});
  }
  {
    const f=fixture(profile,method,{tamper:true});const r=await f.fn(f.request);
    assert(!r.ok&&!r.mutated);assert.equal(r.reason,'steam-rescope-schema-changed');assert.equal(f.stats.calls,0);
    rows.push({channel:profile.channel,case:'same-length-unapproved-body',result:'rejected-with-zero-writes'});
  }
  if(!expectBetaRejected) {
    const f=fixture(profile,method,{drift:true});const r=await f.fn(f.request);
    assert(!r.ok&&r.mutated);assert.equal(r.reason,'steam-account-changed');assert.equal(f.stats.calls,1);
    rows.push({channel:profile.channel,case:'account-changed-during-native-call',result:'not-accepted'});
  }
  if(december)gamepadActions(profile,bundle,method);
  if(december){
    // The callback supplies bytes. The real pinned update loop receives a
    // separately specified decoded row to let the store disagree with the wire.
    const u=n=>n<128?[n]:[(n%128)+128,...u(Math.floor(n/128))];
    const msg=(key,arr)=>[...u(key*8+2),...u(arr.length),...arr];
    const local=(status,id)=>msg(43,[...(id===undefined?[]:[8,...u(id)]),24,status]);
    const app=2399932135,game='10307630032478011392';
    const row=(clients,id=app,full=game)=>msg(1,[8,...u(id),56,...u(0x40000000),...msg(41,[...Buffer.from(full)]),...clients]);
    const stopped=row(local(11)),running=row(local(4,0)),other=row(local(4),730);
    for(const [kind,first,last,expected,stored] of [
      ['no-target',other,[],'no-target-row',null],
      ['local-stopped',[],stopped,'local-11',11],
      ['local-starting',[],row(local(1)),'local-1',1],
      ['earlier-packet',running,other,'local-4',4],
      ['store-missed',[],running,'local-4',null],
      ['remote-only',[],row(local(4,2)),'no-local',null],
      ['remote-first',[],row([...local(4,2),...local(11,0)]),'local-11',11],
      ['different-game',[],row(local(4),app,'730'),'unknown',null],
      ['duplicate',stopped,running,'unknown',4],
      ['too-large',Array(16385).fill(0).flatMap(()=>[24,1]),stopped,'unknown',11],
      ['removed',running,[16,...u(app)],'unknown',null],
      ['truncated',[],[10,128,127],'unknown',null]
    ]){
      const f=fixture(profile,method,{local:11}),store=f.window.appStore,key=f.target.appid;
      f.scope.GetShowingLockScreen=()=>false;
      store.m_bIsInitialized=true;
      class Card{
        BHasObservables(){return false;}
        GetPreservedState(){return null;}
        GetStoreTags(){return [];}
        InitFromProto(r){
          Object.assign(this,f.target,{gameid:game,app_type:0x40000000,local_per_client_data:{display_status:r.status}});
          f.apps[0]=this;
        }
      }
      const start=new Card();start.InitFromProto({status:11});store.m_mapApps.set(key,start);
      const packets=new Map(),notices={OnAppOverviewChange(){}};
      let calls=0,updates=0;
      store.UpdateAppOverview=vm.runInNewContext('({'+update+'})',{
        cVt:{deserializeBinary:b=>{++updates;return packets.get(b)}},s9:{Debug(){}},ou:notices,E7:notices,d9:Card,iva:Card,$:f.scope
      },{timeout:1000}).UpdateAppOverview;
      f.SteamClient.Apps={RegisterForAppOverviewChanges(callback){
        ++calls;
        for(const [chunk,done] of [[first,false],[last,true]]){
          const bytes=Uint8Array.from([...chunk,24,1,32,Number(done)]);
          const status=kind==='earlier-packet'?!done?stored:null:done?stored:null;
          packets.set(bytes,{full_update:()=>true,update_complete:()=>done,removed_appid:()=>[],
            app_overview:()=>status===null?[]:[{appid:()=>key,status}]});
          callback(bytes);
        }
      }};
      const r=await f.fn({...f.request,contactRecovery:true,
        contactProof:{connected:true,appid:app,pid:5376,created:'134422276444060487',power:'185689'},
        sleepSessionProcess:{pid:4000,created:'134361500000000000',root:'fixture'}});
      assert.equal(r.rescopeContract?.overviewRefresh,'complete',kind);
      assert.equal(r.rescopeContract.overviewTarget,expected,kind);
      assert.equal(r.ok,stored===4,kind);
      assert.equal(calls,1);assert.equal(updates,2);
      rows.push({case:'target-'+kind,wire:expected,accepted:r.ok,calls,updates,realSteam:false});
    }
  }
  // 16:10 Win5. The actual game and host survive a CM login while Steam's
  // backing overview changes. Never use the UI-only repair as the oracle.
  if(december)for(const variant of ['wake-overlap','wake-spaced','wake-stopped','wake-natural','wake-launching','wake-manual',
    'manual-gap-before','manual-gap-stopped','manual-gap-late','ui-only','relogin-stopped','relogin-late','relogin-lost-again','relogin-launching','relogin-launch-aborted','relogin-launch-complete']){
    let elapsed=46,backend=4,windows=[0],sends=0;
    const f=fixture(profile,method,{rawRunning:[-1895035161],clock:{now:()=>elapsed}});
    const store=f.window.appStore;
    const key=f.target.appid,gameid='10307630032478011392';
    f.scope.WindowStore.GetAppWindowIDs=()=>windows;
    f.scope.GetShowingLockScreen=()=>false;
    store.m_bIsInitialized=true;
    // The binary decoder, backing records and observable store are doubles.
    // The pinned client's own update loop decides when to replace the card,
    // when to rescope it, and which packet terminates a replay.
    let partials=0,completed=0,replaced=0;
    class Overview {
      BHasObservables(){return false;}
      BHasNonObservableChange(){return true;}
      BHasObservableChange(){return true;}
      GetPreservedState(){return null;}
      GetStoreTags(){return [];}
      InitFromProto(row){
        ++replaced;
        Object.assign(this,f.target,{gameid,app_type:0x40000000,local_per_client_data:{display_status:row.status}});
        f.apps[0]=this;
      }
    }
    const packet=(status,full=false,done=true)=>({
      full_update:()=>full,update_complete:()=>done,removed_appid:()=>[],
      app_overview:()=>status===null?[]:[{appid:()=>key,status}]
    });
    const notices={OnAppOverviewChange(){}};
    store.UpdateAppOverview=vm.runInNewContext('({'+update+'})',{
      cVt:{deserializeBinary:p=>p},s9:{Debug(){}},ou:notices,E7:notices,d9:Overview,iva:Overview,$:f.scope
    },{timeout:1000}).UpdateAppOverview;
    assert.equal(Function.prototype.toString.call(store.UpdateAppOverview),update);
    const original=new Overview();
    original.InitFromProto({status:4});store.m_mapApps.set(key,original);
    const notify=status=>assert.equal(store.UpdateAppOverview(packet(status)),true);
    f.SteamClient.Apps={RegisterForAppOverviewChanges(callback){
      ++sends;
      callback(packet(null,true,false));++partials;
      callback(packet(backend,true,true));++completed;
    }};
    const request=nativeWake?structuredClone(nativeWake):{...f.request,contactRecovery:true,
      contactProof:{connected:true,appid:f.request.appids[0],pid:5376,created:'134422276444060487',power:'185689'},
      sleepSessionProcess:{pid:4000,created:'134361500000000000',root:'fixture'}};
    const observe=async()=>{
      const r=await f.fn({operation:'sleep.inspect',account:request.account,appids:request.appids});
      assert(r.ok&&!r.mutated&&r.overviews.length===1);
      const o=r.overviews[0];
      assert.equal(o.gameidString,gameid);
      assert.equal(o.localDisplayStatus,store.m_mapApps.get(key).local_per_client_data.display_status);
      return o.localDisplayStatus===4&&o.localRunning&&o.inRunningList;
    };
    assert(await observe());
    elapsed=6312;windows=[];
    if(variant!=='ui-only')backend=11;
    notify(11);
    assert(!await observe());
    if(variant.startsWith('manual-gap-')){
      // Field ordering; the two manual response payloads are simulated.
      // They restart the shared coalescing window even if still stopped.
      const late=variant==='manual-gap-late',prior=variant==='manual-gap-before';
      for(const at of [8553,10048,12038]){
        elapsed=at;
        const r=await f.fn(at===8553?request:{...request,manualCardRefresh:true,steamButtonRefresh:at===12038});
        assert(!r.ok&&r.mutated&&r.rescopeContract?.overviewRefresh==='complete'&&r.contactRecovery.proofAccepted&&
          r.after.overviews[0].localDisplayStatus===11&&r.after.overviews[0].inRunningList===false);
      }
      if(late||prior)backend=4;
      elapsed=prior?14171:manualOrders?.[Number(late)]??17218;
      const r=await f.fn(request);
      assert.equal(r.rescopeContract?.overviewRefresh,prior?'coalesced':'complete');
      assert.equal(r.ok,late);
      assert.equal(sends,prior?3:4);
      const lateReads=[];
      for(const ms of [18750,20281,21812,23765,25281]){elapsed=ms;lateReads.push(await observe());}
      assert(lateReads.every(ok=>ok===late));
      rows.push({channel:profile.channel,case:'win5-075209-'+variant,sends,lateReads,automatic:r.rescopeContract.overviewRefresh,
        nativeIntervalUsed:!prior&&!!manualOrders,actualOverviewUpdate:true,protobufMocked:true,actualBackendVerified:false});
      continue;
    }
    if(variant.startsWith('wake-')){
      // Same two automatic owners, no simulated button except the manual case.
      // Steam's real store receives a late backend change only on a fresh replay.
      const first=await f.fn(request);
      assert(!first.ok&&first.rescopeContract?.overviewRefresh==='complete'&&sends===1);
      elapsed=6912;
      if(variant==='wake-overlap'){
        const early=await f.fn(request);
        assert(!early.ok&&!early.mutated&&early.rescopeContract?.overviewRefresh==='coalesced');
      }
      if(variant==='wake-manual'){
        backend=4;
        assert((await f.fn({...request,manualCardRefresh:true})).ok);
      }
      elapsed=11000;
      if(variant!=='wake-stopped')backend=variant==='wake-launching'?1:4;
      if(variant==='wake-natural')notify(backend);
      elapsed=12312;
      if(variant!=='wake-overlap'&&!await observe()){
        const late=await f.fn(request);
        assert.equal(late.rescopeContract?.overviewRefresh,'complete');
        assert.equal(late.ok,variant==='wake-spaced');
      }
      const lateReads=[];
      for(const at of [13812,15312,16812,18312,19812]){elapsed=at;lateReads.push(await observe());}
      const stable=['wake-spaced','wake-natural','wake-manual'].includes(variant);
      assert(lateReads.every(ok=>ok===stable));
      assert.equal(sends,['wake-overlap','wake-natural'].includes(variant)?1:2);
      rows.push({channel:profile.channel,case:'win5-010152-'+variant,sends,lateReads,
        actualOverviewUpdate:true,protobufMocked:true,actualBackendVerified:false});
      continue;
    }
    const responses=[];
    for(const at of [6312,6664,9120,9938,12069,12615,12826,13028,16376,18560,18919]){
      elapsed=at;
      if(variant.startsWith('relogin-launch')&&at===12069)backend=1;
      if(variant==='relogin-launch-aborted'&&at===16376){backend=11;notify(11);}
      if(variant==='relogin-launch-complete'&&at===18560){backend=4;notify(4);}
      if(variant==='relogin-late'&&at===18560)backend=4;
      if(variant==='relogin-lost-again'&&at===12069)backend=4;
      if(variant==='relogin-lost-again'&&at===16376){backend=11;notify(11);}
      const r=await f.fn(at===6312?request:{...request,manualCardRefresh:true});
      assert.equal(r.ok,await observe());
      assert.equal(r.ok,backend===4);
      assert.equal(r.contactRecovery.accepted,r.ok);
      responses.push(r.rescopeContract?.overviewRefresh??'already-current');
    }
    const lateReads=[];
    for(const at of [23515,25046,26593,28125,29671]){
      elapsed=at;windows=[0];lateReads.push(await observe());
    }
    const stable=lateReads.every(Boolean);
    assert.equal(stable,['ui-only','relogin-late','relogin-launch-complete'].includes(variant));
    if(variant==='relogin-stopped')assert.equal(sends,4);
    if(variant==='ui-only')assert.equal(sends,1);
    assert(completed===sends&&partials===sends&&replaced>=sends+2);
    rows.push({channel:profile.channel,case:'win5-161035-'+variant,sends,responses,lateReads,
      actualOverviewUpdate:true,protobufMocked:true,partials,completed,replaced,
      result:stable?'running-and-listed':'still-disconnected',actualBackendVerified:false});
  }
  if(december)for(const variant of ['complete','still-stopped','scope-required','busy','late','changed-account',
    'changed-card','changed-store','other-running','lock','bad-proof','schema','unknown','throw','partial',
    'portable-replay','portable-stopped','portable-no-rescope','portable-auto','portable-qam','portable-home',
    'portable-missing','portable-no-api','portable-wrong-game','portable-no-power','portable-unrelated','manual-after-auto','manual-storm','manual-overlap','manual-after-timeout','manual-steam-priority','manual-steam-overlap']){
    let elapsed=3328;
    const manual=variant.startsWith('manual-');
    const portable=variant.startsWith('portable-');
    const f=fixture(profile,method,{local:11,tamper:variant==='schema'||portable,rawRunning:['other-running','portable-unrelated'].includes(variant)?[945360]:[],
      clock:manual?{now:()=>elapsed}:undefined});
    const store=f.window.appStore,card={...f.target,gameid:'10307630032478011392',app_type:0x40000000,
      local_per_client_data:{display_status:variant==='unknown'?null:11}};
    f.apps[0]=card;store.m_mapApps.set(card.appid,card);
    let sends=0,updates=0,late;
    f.scope.GetShowingLockScreen=()=>variant==='lock';
    store.m_bIsInitialized=true;
    store.UpdateAppOverview=status=>{
      ++updates;
      if(status===null)return false;
      card.local_per_client_data.display_status=status;
      if(variant==='changed-card')card.gameid='730';
      if(variant==='changed-account')f.window.settingsStore.m_CMInterface.steamid={GetAccountID:()=>42};
      if(variant==='portable-missing')f.scope.m_runningAppIDs=[card.appid]; // Model a renamed Valve consumer.
      else if(status===4&&variant!=='scope-required'&&variant!=='portable-no-rescope')f.scope.ScopeRunningApps();
      return true;
    };
    f.SteamClient.Apps={RegisterForAppOverviewChanges(callback){
      ++sends;
      if(variant==='throw')throw Error('unavailable');
      if(variant==='changed-store')f.window.appStore={};
      if(manual){
        if(sends===1&&['manual-overlap','manual-after-timeout','manual-steam-overlap'].includes(variant)){late=callback;return;}
        callback(sends===1||variant==='manual-storm'&&sends===2?11:4);
        return;
      }
      if(variant==='late'&&sends===1){late=callback;return;}
      if(variant==='late')late(11);
      if(variant==='partial')callback(null);
      callback(['still-stopped','busy','portable-stopped'].includes(variant)?11:4);
    }};
    const request=nativeWake?structuredClone(nativeWake):{...f.request,contactRecovery:true,
      contactProof:{connected:true,appid:f.request.appids[0],pid:11220,created:'134422236685536348',power:'12523239'},
      sleepSessionProcess:{pid:10876,created:'134422108294958220',root:'fixture'}};
    if(variant==='portable-qam'||variant==='portable-home')request.manualCardRefresh=true;
    if(variant==='portable-home')request.steamButtonRefresh=true;
    if(variant==='portable-missing')delete f.scope.ScopeRunningApps;
    if(variant==='portable-no-api')delete f.SteamClient.Apps.RegisterForAppOverviewChanges;
    if(variant==='portable-wrong-game')card.gameid='730';
    if(variant==='portable-no-power')delete request.contactProof.power;
    if(variant==='schema')store.m_bIsInitialized=false;
    if(variant==='bad-proof')request.contactProof.connected=false;
    if(manual){
      const press={...request,manualCardRefresh:true};
      if(variant.startsWith('manual-steam-')){
        const home={...press,steamButtonRefresh:true};
        const first=f.fn(press);
        if(variant==='manual-steam-overlap'){
          const concurrent=await f.fn(home);
          assert(!concurrent.ok&&!concurrent.mutated&&sends===1);
          late(11);
        }
        assert(!(await first).ok);
        elapsed+=2125;
        const result=await f.fn(home);
        assert.equal(sends,2,'Steam button after QAM must reach the original overview provider');
        assert(result.ok&&result.contactRecovery.accepted&&result.after.overviews[0].inRunningList);
        rows.push({channel:profile.channel,case:'win5-'+variant,sends,updates,result:result.reason});
        continue;
      }
      const first=f.fn(request);
      if(variant==='manual-overlap'){
        const concurrent=await f.fn(press);
        assert(!concurrent.ok&&!concurrent.mutated&&sends===1);
        late(11);
      }
      const auto=await first;
      assert(!auto.ok&&sends===1&&!f.stats.calls);
      if(variant==='manual-after-timeout')assert.equal(auto.rescopeContract.overviewRefresh,'timeout');
      elapsed+=2400;
      const automaticAgain=await f.fn(request);
      assert(!automaticAgain.ok&&!automaticAgain.mutated&&sends===1);
      let result=await f.fn(press);
      assert.equal(sends,2,'first manual press after automatic loss must reach Steam');
      if(variant==='manual-storm'){
        assert(!result.ok);
        for(const ms of [1,200,500,900,2000,3000,4900,4999]){
          elapsed=3328+2400+ms;
          const repeat=await f.fn(press);
          assert(!repeat.ok&&!repeat.mutated&&sends===2&&!f.stats.calls);
        }
        elapsed++;
        result=await f.fn(press);
        assert.equal(sends,3);
      }
      if(late)late(11);
      assert(result.ok&&result.contactRecovery.accepted&&result.after.overviews[0].inRunningList&&
        card.local_per_client_data.display_status===4&&f.stats.calls===1);
      rows.push({channel:profile.channel,case:'win5-'+variant,sends,updates,scopeCalls:f.stats.calls,result:result.reason});
      continue;
    }
    const r=await f.fn(request);
    const inert=['other-running','lock','bad-proof','schema','unknown','portable-no-api',
      'portable-wrong-game','portable-no-power','portable-unrelated'].includes(variant);
    assert.equal(sends,inert?0:1,variant);
    assert.equal(r.ok,['complete','scope-required','partial','portable-replay','portable-auto','portable-qam','portable-home','portable-missing'].includes(variant),variant);
    if(portable&&!inert){
      assert.equal(r.rescopeContract.overviewRefresh,'complete');
      assert.equal(f.stats.calls,r.ok&&variant!=='portable-missing'?1:0,variant);
    }
    if(r.ok)assert(r.runtimeAccepted&&f.stats.calls===(variant==='portable-missing'?0:1)&&r.contactRecovery.accepted&&r.after.overviews[0].inRunningList);
    if(inert)assert(!r.mutated&&!f.stats.calls);
    if(variant==='busy'){
      const second=await f.fn(request);
      assert(!second.ok&&!second.mutated&&sends===1&&!f.stats.calls);
    }
    if(variant==='late'){
      assert.equal(r.rescopeContract.overviewRefresh,'timeout');
      request.contactProof.power='12523240';
      const next=await f.fn(request);
      assert(next.ok&&sends===2&&updates===1&&f.stats.calls===1);
    }
    rows.push({channel:profile.channel,case:'win5-'+variant,sends,updates,scopeCalls:f.stats.calls,result:r.reason});
  }
}
const receipt={mode:expectBetaRejected?'before':'after',cases:rows.length,actualValveMethods:true,productionScript:true,osAndSteamTransportMocked:true,gameInputVerified:false,continueButtonVerified:false,rows};
if(nativeWake)receipt.nativeWake={power:nativeWake.contactProof.power,operation:nativeWake.operation,
  cases:rows.filter(row=>row.case.startsWith('win5-')).length};
if(process.argv.includes('--output'))fs.writeFileSync(arg('--output'),JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt,null,2));
